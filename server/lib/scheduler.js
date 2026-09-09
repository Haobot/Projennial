/**
 * scheduler.js —— 定时调度器
 *
 * 定时器 A：自动扫描，每 scan.intervalMin 分钟一次
 * 定时器 B：夜间窗口调度，每 5 分钟检查一次
 *           命中条件：night.enabled && 当前时间在窗口内 && 距上次执行 >= night.intervalMin
 *           一轮流程：扫描启用项目 → 选任务 → 并发派发 → 记 night_runs
 *
 * 另提供 runNightCycle(trigger) 供「立即模拟夜间执行」按钮调用，不受窗口限制。
 */

const { nowStr, toInt, toBool, inTimeWindow, mapLimit } = require('./util');

const CHECK_INTERVAL_MS = 5 * 60 * 1000; // 夜间窗口检查频率

class Scheduler {
  /**
   * @param {Object} ctx { store, config, getProjects, getTasks, scanAllFn, dispatchFn, buildPromptFn, log }
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.timers = [];
    this.lastNightRun = 0;
    this.running = false;      // 夜间轮次是否进行中（防重入）
    this.lastTick = null;
  }

  start() {
    const cfg = this.ctx.config || {};
    const scanMin = Math.max(1, toInt(cfg.scan && cfg.scan.intervalMin, 30));
    this.timers.push(setInterval(() => this.scanTick(), scanMin * 60 * 1000));
    this.timers.push(setInterval(() => this.nightTick(), CHECK_INTERVAL_MS));
    this.log(`调度器已启动：自动扫描每 ${scanMin} 分钟；夜间检查每 ${CHECK_INTERVAL_MS / 60000} 分钟`);
    // 启动后 10 秒做一次扫描（若开启）
    if (toBool(cfg.scan && cfg.scan.enabled)) {
      setTimeout(() => this.scanTick(), 10 * 1000);
    }
  }

  stop() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.log('调度器已停止');
  }

  log(msg) {
    // 不加时间戳：外层 app.log 已统一添加
    if (this.ctx.log) this.ctx.log(msg); else console.log(msg);
  }

  /** 定时扫描 */
  async scanTick() {
    try {
      const cfg = this.ctx.config || {};
      if (!toBool(cfg.scan && cfg.scan.enabled)) return;
      const projects = (await this.ctx.getProjects()).filter(p => toBool(p.scan_enabled) && p.status !== 'archived');
      if (!projects.length) return;
      this.log(`自动扫描开始，共 ${projects.length} 个项目`);
      await this.ctx.scanAllFn(projects, 'auto', 3);
      this.log('自动扫描完成');
    } catch (e) {
      this.log('自动扫描出错：' + String((e && e.message) || e));
    }
  }

  /** 夜间窗口检查 */
  async nightTick() {
    try {
      const cfg = this.ctx.config || {};
      const night = cfg.night || {};
      if (!toBool(night.enabled)) return;
      if (!inTimeWindow(night.start, night.end)) return;
      const intervalMs = Math.max(5, toInt(night.intervalMin, 60)) * 60 * 1000;
      if (Date.now() - this.lastNightRun < intervalMs) return;
      await this.runNightCycle('night');
    } catch (e) {
      this.log('夜间调度出错：' + String((e && e.message) || e));
    }
  }

  /**
   * 执行一轮夜间流程
   * @param {string} trigger night | simulate
   */
  async runNightCycle(trigger = 'simulate') {
    if (this.running) return { ok: false, error: '上一轮尚未结束，请稍候' };
    this.running = true;
    this.lastNightRun = Date.now();

    const cfg = this.ctx.config || {};
    const night = cfg.night || {};
    const startedAt = nowStr();
    const record = {
      id: '',
      started_at: startedAt,
      finished_at: '',
      trigger,
      scanned_projects: 0,
      executed_tasks: 0,
      succeeded: 0,
      failed: 0,
      task_ids: '',
      summary: ''
    };

    try {
      // 1. 扫描启用项目
      const projects = (await this.ctx.getProjects()).filter(p => toBool(p.scan_enabled) && p.status !== 'archived');
      let scanned = 0;
      if (projects.length) {
        const res = await this.ctx.scanAllFn(projects, trigger === 'night' ? 'night' : 'manual', 3);
        scanned = res.filter(r => r.ok).length;
      }
      record.scanned_projects = scanned;

      // 2. 选任务：todo/doing，非 demo，按 P0→P1→P2、due 升序
      const allTasks = await this.ctx.getTasks();
      const today = nowStr().slice(0, 10);
      const cand = allTasks
        .filter(t => (t.status === 'todo' || t.status === 'doing') && String(t.is_demo || '') !== '1')
        .sort((a, b) => {
          const pa = ['P0', 'P1', 'P2'].indexOf(a.priority), pb = ['P0', 'P1', 'P2'].indexOf(b.priority);
          const oa = pa < 0 ? 9 : pa, ob = pb < 0 ? 9 : pb;
          if (oa !== ob) return oa - ob;
          const da = a.due || '9999-12-31', db = b.due || '9999-12-31';
          if (da !== db) return da < db ? -1 : 1;
          return 0;
        });

      const limit = Math.max(1, toInt(night.maxParallel, 2)) * 3; // 每轮最多处理并发数的 3 倍
      const picked = cand.slice(0, limit);

      // 3. 并发派发
      const ids = [];
      let ok = 0, fail = 0;
      await mapLimit(picked, Math.max(1, toInt(night.maxParallel, 2)), async (task) => {
        ids.push(task.id);
        try {
          const project = (await this.ctx.getProjects()).find(p => p.id === task.project_id);
          if (!project) { fail++; return; }
          const style = task.type === 'bug' ? 'review' : (task.type === 'research' ? 'implement' : 'continue');
          const built = this.ctx.buildPromptFn(task, project, style);
          const res = await this.ctx.dispatchFn({
            channel: task.dispatch_channel || night.channel || 'manual',
            prompt: built.prompt,
            cwd: project.folder_path,
            project, task,
            timeoutMin: toInt(night.taskTimeoutMin, 20)
          });
          await this.ctx.store.update('tasks', r => r.id === task.id, {
            last_run_at: nowStr(),
            last_result: (res.ok ? '[成功] ' : '[失败] ') + String(res.output || res.error || '').slice(0, 3000),
            run_count: toInt(task.run_count) + 1,
            status: res.ok && task.status === 'todo' ? 'doing' : task.status
          });
          if (res.ok) ok++; else fail++;
        } catch (e) {
          fail++;
        }
      });

      record.executed_tasks = picked.length;
      record.succeeded = ok;
      record.failed = fail;
      record.task_ids = ids.join(',');
      record.finished_at = nowStr();
      record.summary = picked.length === 0
        ? `扫描了 ${scanned} 个项目，没有待执行的任务。`
        : `扫描 ${scanned} 个项目，派发 ${picked.length} 个任务：成功 ${ok}、失败 ${fail}。${fail > 0 ? '失败任务请检查派发通道配置。' : ''}`;

      await this.ctx.store.append('night_runs', [record]);
      this.log(`夜间轮次完成（${trigger}）：${record.summary}`);
      return { ok: true, record };
    } catch (e) {
      record.finished_at = nowStr();
      record.summary = '执行异常：' + String((e && e.message) || e);
      try { await this.ctx.store.append('night_runs', [record]); } catch (e2) { }
      this.log('夜间轮次异常：' + record.summary);
      return { ok: false, record, error: record.summary };
    } finally {
      this.running = false;
    }
  }
}

module.exports = { Scheduler };
