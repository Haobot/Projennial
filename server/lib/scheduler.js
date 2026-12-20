/**
 * scheduler.js —— 定时调度器
 *
 * 定时器 A：自动扫描，每 scan.intervalMin 分钟一次
 * 定时器 B：夜间窗口调度，每 5 分钟检查一次
 *           命中条件：night.enabled && 当前时间在窗口内 && 距上次执行 >= night.intervalMin
 *           一轮流程：扫描启用项目 → 选任务 → 并发派发 → 记 night_runs
 *
 * 另提供 runNightCycle(trigger) 供「立即执行」按钮调用，不受窗口限制。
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
    this.timers.push({ kind: 'interval', handle: setInterval(() => this.scanTick(), scanMin * 60 * 1000) });
    this.timers.push({ kind: 'interval', handle: setInterval(() => this.nightTick(), CHECK_INTERVAL_MS) });
    // 规则漂移定时检测（v1.9）：0 = 关闭。只读重算，drift/missing 逐条打日志告警。
    const ruleMin = toInt(cfg.rulesync && cfg.rulesync.checkIntervalMin, 30);
    if (ruleMin > 0) {
      this.timers.push({ kind: 'interval', handle: setInterval(() => this.ruleCheckTick(), ruleMin * 60 * 1000) });
    }
    // 记忆分发漂移定时检测（M12.4）：0 = 关闭。只读重算目标哈希，不改任何工具文件。
    const memoryMin = toInt(cfg.memory && cfg.memory.scanIntervalMin, 60);
    if (memoryMin > 0) {
      this.timers.push({ kind: 'interval', handle: setInterval(() => this.memoryCheckTick(), memoryMin * 60 * 1000) });
    }
    this.log('调度器已启动：自动扫描每 ' + scanMin + ' 分钟；夜间检查每 ' + (CHECK_INTERVAL_MS / 60000) + ' 分钟；规则漂移检测' +
      (ruleMin > 0 ? '每 ' + ruleMin + ' 分钟' : '已关闭') + '；记忆漂移检测' + (memoryMin > 0 ? '每 ' + memoryMin + ' 分钟' : '已关闭'));

    // 启动后 10 秒做一次扫描（若开启）。必须登记进 this.timers：从前它没登记，
    // stop() 清不到 —— 关停调度器之后的 10 秒内还会照样跑一轮扫描，
    // 对一个「已停止」的调度器来说，那是一次计划外的写盘。
    if (toBool(cfg.scan && cfg.scan.enabled)) {
      this.timers.push({ kind: 'timeout', handle: setTimeout(() => this.scanTick(), 10 * 1000) });
    }
  }

  stop() {
    for (const t of this.timers) {
      if (t.kind === 'timeout') clearTimeout(t.handle);
      else clearInterval(t.handle);
    }
    this.timers = [];
    this.log('调度器已停止');
  }

  log(msg) {
    // 不加时间戳：外层 app.log 已统一添加
    if (this.ctx.log) this.ctx.log(msg); else console.log(msg);
  }

  /**
   * 汇总一次批量扫描的逐项结果并写日志，返回成功/失败统计。
   *
   * ⚠️ scanner.scanAll 不抛异常 —— 它把每个项目的失败收在 results[].error 里。
   * 早期这里写的是 `await this.ctx.scanAllFn(...)` 然后直接丢弃返回值、只打一句
   * "自动扫描完成"，于是**逐项失败全部静默**：2026-09-14 那次 scans.csv 连续 9 次
   * （约 4 小时）写盘失败，日志里一句都没有，靠人工对比 mtime 才发现。
   *
   * 判据：凡是「批量任务 → 逐项 try/catch → 汇总」的结构，汇总处必须把失败项打到日志。
   * 调用方应把 okCount 当作"真的扫描成功"的数量，不要用入参项目数糊过去。
   *
   * @param {string} label   日志前缀，如「自动扫描完成」
   * @param {Object[]} projects 本轮请求扫描的项目
   * @param {*} results      scanAllFn 的返回值（正常情况下是 { id, name, ok, error }[]）
   * @returns {{total:number, okCount:number, failed:Object[], missing:number}}
   */
  reportScanResults(label, projects, results) {
    const total = Array.isArray(projects) ? projects.length : 0;

    // 接线坏掉（返回 undefined / 抛过异常被吞）也要吭声，不能装作扫完了
    if (!Array.isArray(results)) {
      this.log(`${label}：调度没拿到扫描结果（返回 ${results === null ? 'null' : typeof results}），请检查 scanAllFn 接线`);
      return { total, okCount: 0, failed: [], missing: total };
    }

    const list = results.filter(Boolean);
    const okCount = list.filter(x => x.ok === true).length;
    const failed = list.filter(x => x.ok === false);
    const missing = Math.max(0, total - list.length);

    this.log(`${label}：成功 ${okCount}、失败 ${failed.length}${missing ? `、未返回 ${missing}` : ''}（共 ${total}）`);
    for (const f of failed) {
      const who = f.name || f.id || '(未命名项目)';
      this.log(`  扫描失败 · ${who}：${f.error || '未知错误'}`);
    }
    return { total, okCount, failed, missing };
  }

  /** 定时扫描 */
  async scanTick() {
    try {
      const cfg = this.ctx.config || {};
      if (!toBool(cfg.scan && cfg.scan.enabled)) return;
      const projects = (await this.ctx.getProjects()).filter(p => toBool(p.scan_enabled) && p.status !== 'archived');
      if (!projects.length) return;
      this.log(`自动扫描开始，共 ${projects.length} 个项目`);
      const results = await this.ctx.scanAllFn(projects, 'auto', 3);
      this.reportScanResults('自动扫描完成', projects, results);
    } catch (e) {
      this.log('自动扫描出错：' + String((e && e.message) || e));
    }
  }

  /** 规则漂移定时检测：与 reportScanResults 同一条纪律——逐项结果必须汇总进日志 */
  async ruleCheckTick() {
    try {
      if (typeof this.ctx.checkRulesFn !== 'function') return;
      const r = await this.ctx.checkRulesFn();
      const items = (r && r.items) || [];
      if (!items.length) return;
      const counts = { 'in-sync': 0, drift: 0, missing: 0, unmatched: 0, pending: 0, error: 0 };
      const alerts = [];
      for (const it of items) {
        for (const res of it.results || []) {
          counts[res.status] = (counts[res.status] || 0) + 1;
          if (res.status === 'drift' || res.status === 'missing' || res.status === 'error') {
            alerts.push(`  规则${res.status === 'drift' ? '漂移' : res.status === 'missing' ? '缺失' : '检测失败'} · ${it.name} [${res.target}]：${res.error || '目标内容与最近一次同步不一致，可在「规则同步」页重新覆盖'}`);
          }
        }
      }
      const total = items.reduce((n, it) => n + (it.results || []).length, 0);
      this.log(`规则漂移检测完成（共 ${total} 个目标）：一致 ${counts['in-sync'] || 0}、漂移 ${counts.drift || 0}、缺失 ${counts.missing || 0}、未匹配 ${counts.unmatched || 0}、未同步 ${counts.pending || 0}、出错 ${counts.error || 0}`);
      for (const a of alerts) this.log(a);
    } catch (e) {
      this.log('规则漂移检测出错：' + String((e && e.message) || e));
    }
  }

  /** 记忆分发漂移定时检测（M12.4）：只读重算目标内容哈希，不回写工具文件 */
  async memoryCheckTick() {
    try {
      if (typeof this.ctx.checkMemoryFn !== 'function') return;
      const r = await this.ctx.checkMemoryFn();
      const items = (r && r.items) || [];
      if (!items.length) return;
      const counts = { 'in-sync': 0, drift: 0, missing: 0, unmatched: 0, pending: 0, error: 0 };
      const alerts = [];
      for (const it of items) {
        counts[it.status] = (counts[it.status] || 0) + 1;
        if (it.status === 'drift' || it.status === 'missing' || it.status === 'error') {
          const label = it.status === 'drift' ? '漂移' : it.status === 'missing' ? '缺失' : '检测失败';
          alerts.push('  记忆分发' + label + ' · ' + it.itemTitle + ' [' + it.target + ']：目标内容与最近一次同步不一致，可在「记忆中心」重新分发');
        }
      }
      this.log('记忆分发漂移检测完成（共 ' + items.length + ' 个目标）：一致 ' + (counts['in-sync'] || 0) +
        '、漂移 ' + (counts.drift || 0) + '、缺失 ' + (counts.missing || 0) + '、未匹配 ' + (counts.unmatched || 0) +
        '、未同步 ' + (counts.pending || 0) + '、出错 ' + (counts.error || 0));
      for (const a of alerts) this.log(a);
    } catch (e) {
      this.log('记忆分发漂移检测出错：' + String((e && e.message) || e));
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
      analyzed_projects: 0,
      task_ids: '',
      summary: ''
    };

    try {
      // 1. 扫描启用项目
      const projects = (await this.ctx.getProjects()).filter(p => toBool(p.scan_enabled) && p.status !== 'archived');
      let scanned = 0;
      if (projects.length) {
        const res = await this.ctx.scanAllFn(projects, trigger === 'night' ? 'night' : 'manual', 3);
        // 同一处判据：夜间轮次也会吞掉逐项失败，这里一并报出来
        scanned = this.reportScanResults(`夜间轮次扫描（${trigger}）`, projects, res).okCount;
      }
      record.scanned_projects = scanned;

      // 1.5 夜间项目分析：每晚对每个项目做一次结构化评估（软件/功能/安全/效率/指标）。
      //      只分析「今天还没分析过」的项目，避免同一晚多轮次重复烧钱；
      //      manual 通道只生成提示词、不产生结果，直接跳过。
      let analyzed = 0;
      if (toBool(night.analyzeEnabled) && (night.channel || 'manual') !== 'manual') {
        if (typeof this.ctx.analyzeFn !== 'function') {
          this.log('夜间项目分析：analyzeFn 未接线，本轮跳过');
        } else {
          const today = nowStr().slice(0, 10);
          const lastByProject = {};
          for (const a of await this.ctx.store.read('analyses')) {
            const prev = lastByProject[a.project_id];
            if (!prev || String(a.updated_at).localeCompare(String(prev)) > 0) lastByProject[a.project_id] = String(a.updated_at || '');
          }
          const toAnalyze = projects.filter(p => String(lastByProject[p.id] || '').slice(0, 10) !== today);
          if (toAnalyze.length) {
            this.log(`夜间项目分析开始：${toAnalyze.length} 个项目待分析`);
            const res = await this.ctx.analyzeFn(toAnalyze, night.channel);
            const list = Array.isArray(res) ? res.filter(Boolean) : [];
            analyzed = list.filter(x => x.ok === true).length;
            const failed = list.filter(x => x.ok !== true);
            this.log(`夜间项目分析完成：成功 ${analyzed}、失败 ${failed.length}（共 ${toAnalyze.length}）`);
            for (const f of failed) this.log(`  分析失败 · ${f.name || f.id || '(未命名项目)'}：${f.error || '未知错误'}`);
          }
        }
      }
      record.analyzed_projects = analyzed;

      // 2. 选任务：todo/doing，按 P0→P1→P2、due 升序
      //    手动「立即执行」(simulate) 包含示例任务；自动夜间轮次(night)仍跳过示例，避免半夜自动跑示例。
      const allTasks = await this.ctx.getTasks();
      const today = nowStr().slice(0, 10);
      const includeDemo = trigger !== 'night';
      const cand = allTasks
        .filter(t => (t.status === 'todo' || t.status === 'doing') && (includeDemo || String(t.is_demo || '') !== '1'))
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
          if (!project) {
            fail++;
            // 与 reportScanResults 同一条判据：批量任务 → 逐项 try/catch → 汇总，
            // 汇总处必须把失败项打到日志。night_runs 里只有一个失败数字，
            // 不打日志就查不到「是哪个任务、为什么失败」。
            this.log(`  派发失败 · ${task.title}：关联项目不存在（${task.project_id || '未关联'}）`);
            return;
          }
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
          if (res.ok) ok++;
          else {
            fail++;
            this.log(`  派发失败 · ${task.title}：${String(res.error || '（派发返回失败，无错误信息）').slice(0, 300)}`);
          }
        } catch (e) {
          fail++;
          this.log(`  派发失败 · ${task.title}：${String((e && e.message) || e).slice(0, 300)}`);
        }
      });

      record.executed_tasks = picked.length;
      record.succeeded = ok;
      record.failed = fail;
      record.task_ids = ids.join(',');
      record.finished_at = nowStr();
      const analyzePart = analyzed > 0 ? `，项目分析 ${analyzed} 个` : '';
      record.summary = picked.length === 0
        ? `扫描了 ${scanned} 个项目${analyzePart}，没有待执行的任务。`
        : `扫描 ${scanned} 个项目${analyzePart}，派发 ${picked.length} 个任务：成功 ${ok}、失败 ${fail}。${fail > 0 ? '失败任务请检查派发通道配置。' : ''}`;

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
