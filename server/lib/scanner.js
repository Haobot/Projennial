/**
 * scanner.js —— 项目扫描引擎（严格只读）
 *
 * 对单个项目执行：
 *   1. 路径有效性检查
 *   2. 目录遍历：文件数、代码行数、最近修改文件
 *   3. git 信息：分支、最近提交、脏文件数、领先/落后
 *   4. 健康度计算（0-100）
 *   5. 生成人话结论（对比上次扫描）
 *   6. 落库：scans.csv 追加快照 + projects.csv 回写
 *
 * 安全红线：本文件任何代码都不得写入被扫描项目的目录。
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const git = require('./git');
const { nowStr, toInt, toBool, safeJson, trunc, daysBetween, fmtDateTime } = require('./util');

const DEFAULT_EXCLUDE = ['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', '.venv', 'venv', '.idea', '.vscode', 'coverage', '.cache', 'target', 'bin', 'obj', '.gradle', 'vendor'];

/**
 * 遍历目录统计文件（广度优先，带上限保护）
 * @returns {Promise<{fileCount:number, codeLines:number, recent:Array, truncated:boolean}>}
 */
async function walk(dir, opts = {}) {
  const maxFiles = opts.maxFiles || 20000;
  const maxDepth = opts.maxDepth || 8;
  const exclude = new Set((opts.exclude || DEFAULT_EXCLUDE).map(s => String(s).trim()).filter(Boolean));
  const codeExt = new Set((opts.codeExtensions || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean));

  const recent = [];   // {path, mtime}
  let fileCount = 0, codeLines = 0, truncated = false;

  const queue = [{ p: dir, d: 0 }];
  while (queue.length) {
    const { p, d } = queue.shift();
    if (d > maxDepth) continue;
    let entries;
    try { entries = await fsp.readdir(p, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      if (fileCount >= maxFiles) { truncated = true; break; }
      const name = ent.name;
      if (d === 0 && exclude.has(name)) continue;
      if (name.startsWith('.') && exclude.has(name)) continue;
      const full = path.join(p, name);
      if (ent.isDirectory()) {
        if (exclude.has(name)) continue;
        queue.push({ p: full, d: d + 1 });
      } else if (ent.isFile()) {
        fileCount++;
        let st = null;
        try { st = await fsp.stat(full); } catch (e) { st = null; }
        if (st) {
          recent.push({ path: full, mtime: st.mtimeMs, size: st.size });
          const ext = path.extname(name).slice(1).toLowerCase();
          if (codeExt.has(ext) && st.size < 2 * 1024 * 1024) {
            try {
              const buf = await fsp.readFile(full);
              const s = buf.toString('utf8');
              let n = 0;
              for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) n++;
              codeLines += n + 1;
            } catch (e) { /* 读不动就跳过 */ }
          }
        }
      }
    }
    if (truncated) break;
  }

  recent.sort((a, b) => b.mtime - a.mtime);
  return { fileCount, codeLines, recent: recent.slice(0, 5), truncated };
}

/**
 * 计算健康度
 * @param {Object} ctx {pathValid, lastCommitAt, isGit, dirtyTotal, behind, overdueCount, blockedCount}
 * @returns {{score:number,label:string,reasons:string[]}}
 */
function calcHealth(ctx) {
  const reasons = [];
  if (!ctx.pathValid) {
    return { score: 0, label: '停滞', reasons: ['项目路径不存在或无法访问'] };
  }
  let score = 100;

  // 提交新鲜度
  const days = ctx.lastCommitAt ? daysBetween(new Date(), ctx.lastCommitAt) : null;
  if (days === null || days > 21) { score -= 40; reasons.push(days === null ? '无提交记录' : `超过 ${days} 天无提交`); }
  else if (days > 7) { score -= 20; reasons.push(`已 ${days} 天无提交`); }
  else if (days > 3) { score -= 8; reasons.push(`已 ${days} 天无提交`); }

  // 任务情况
  if (ctx.blockedCount > 0) { score -= 20; reasons.push(`有 ${ctx.blockedCount} 个阻塞任务`); }
  if (ctx.overdueCount > 0) { score -= Math.min(20, 15 + (ctx.overdueCount - 1) * 3); reasons.push(`有 ${ctx.overdueCount} 个逾期任务`); }

  // 工作区
  if (ctx.dirtyTotal > 20) { score -= 10; reasons.push(`工作区有 ${ctx.dirtyTotal} 个未提交文件`); }
  else if (ctx.dirtyTotal > 5) { score -= 5; reasons.push(`工作区有 ${ctx.dirtyTotal} 个未提交文件`); }

  if (ctx.behind > 5) { score -= 5; reasons.push(`落后远端 ${ctx.behind} 个提交`); }
  if (!ctx.isGit) { score -= 5; reasons.push('不是 git 仓库，无法追踪进展'); }

  score = Math.max(0, Math.min(100, score));
  let label = '健康';
  if (score >= 80) label = '健康';
  else if (score >= 60) label = '一般';
  else if (score >= 40) label = '需关注';
  else label = '停滞';
  if (!reasons.length) reasons.push('近期有提交，工作区干净，无逾期任务');
  return { score, label, reasons };
}

/**
 * 生成人话结论
 */
function buildSummary(cur, prev, health) {
  const parts = [];
  if (!cur.pathValid) return '路径无效，无法扫描。请检查文件夹是否已被移动或删除。';

  if (prev) {
    const deltaFiles = cur.fileCount - toInt(prev.file_count);
    const deltaLines = cur.codeLines - toInt(prev.code_lines);
    if (deltaFiles !== 0 || deltaLines !== 0) {
      const sign = (n) => (n > 0 ? '+' + n : String(n));
      parts.push(`文件数 ${sign(deltaFiles)}、代码行 ${sign(deltaLines)}`);
    } else {
      parts.push('代码规模无变化');
    }
    if (cur.lastCommitHash && prev.last_commit_hash && cur.lastCommitHash !== prev.last_commit_hash) {
      parts.push(`新增提交 ${trunc(cur.lastCommitMsg, 40)}`);
    }
    if (cur.recentFiles && cur.recentFiles.length) {
      const top = cur.recentFiles[0];
      parts.push(`最近改动集中在 ${path.basename(top.path)}`);
    }
  } else {
    parts.push(`首次扫描：共 ${cur.fileCount} 个文件、约 ${cur.codeLines} 行代码`);
    if (cur.lastCommitMsg) parts.push(`最近提交「${trunc(cur.lastCommitMsg, 40)}」`);
  }

  if (cur.isGit) {
    if (cur.dirtyTotal === 0) parts.push('工作区干净');
    else parts.push(`有 ${cur.dirtyTotal} 个文件未提交`);
    if (cur.behind > 0) parts.push(`落后远端 ${cur.behind} 个提交`);
    if (cur.ahead > 0) parts.push(`领先远端 ${cur.ahead} 个提交`);
  } else {
    parts.push('非 git 仓库');
  }
  parts.push(`健康度 ${health.score}（${health.label}）`);
  return parts.join('；') + '。';
}

/**
 * 扫描单个项目
 * @param {Object} project  projects.csv 中的一行
 * @param {Object} ctx      { store, config, tasksOf }
 * @param {string} trigger  manual | auto | night
 * @returns {Promise<Object>} 扫描结果
 */
async function scanProject(project, ctx, trigger = 'manual') {
  const started = Date.now();
  const cfg = (ctx.config && ctx.config.scan) || {};
  const exclude = String(cfg.exclude || DEFAULT_EXCLUDE.join(',')).split(',').map(s => s.trim()).filter(Boolean);
  const dir = project.folder_path;

  const result = {
    project_id: project.id,
    scanned_at: nowStr(),
    trigger,
    file_count: 0,
    code_lines: 0,
    new_changes: 0,
    branch: '',
    last_commit_hash: '',
    last_commit_at: '',
    last_commit_msg: '',
    dirty_count: 0,
    ahead: 0,
    behind: 0,
    is_git: 0,
    path_valid: 0,
    health: 0,
    health_label: '停滞',
    summary: '',
    recent_files: [],
    duration_ms: 0
  };

  // 1. 路径有效性
  let pathValid = false;
  try {
    const st = await fsp.stat(dir);
    pathValid = st.isDirectory();
  } catch (e) { pathValid = false; }
  result.path_valid = pathValid ? 1 : 0;

  if (!pathValid) {
    result.summary = '路径无效，无法扫描。请检查文件夹是否已被移动或删除。';
    result.health = 0;
    result.health_label = '停滞';
    result.duration_ms = Date.now() - started;
    await persist(project, result, ctx);
    return result;
  }

  // 2. 目录遍历
  let walkRes = { fileCount: 0, codeLines: 0, recent: [], truncated: false };
  try {
    walkRes = await walk(dir, {
      maxFiles: cfg.maxFiles || 20000,
      maxDepth: cfg.maxDepth || 8,
      exclude,
      codeExtensions: (ctx.config && ctx.config.codeExtensions) || ''
    });
  } catch (e) { /* 忽略，保留默认值 */ }
  result.file_count = walkRes.fileCount;
  result.code_lines = walkRes.codeLines;
  result.recent_files = walkRes.recent.map(r => ({
    path: r.path,
    mtime: fmtDateTime(new Date(r.mtime)),
    size: r.size
  }));

  // 3. git 信息
  const isGit = await git.isRepo(dir);
  result.is_git = isGit ? 1 : 0;
  let dirtyTotal = 0;
  if (isGit) {
    const [br, lc, stt, ab] = await Promise.all([
      git.branch(dir), git.lastCommit(dir), git.status(dir), git.aheadBehind(dir)
    ]);
    result.branch = br || '';
    if (lc) {
      result.last_commit_hash = lc.hash;
      result.last_commit_at = lc.date;
      result.last_commit_msg = lc.message;
    }
    if (stt) {
      dirtyTotal = stt.staged + stt.dirty + stt.untracked;
      result.dirty_count = dirtyTotal;
    }
    if (ab) { result.ahead = ab.ahead; result.behind = ab.behind; }
  }

  // 4. 任务情况 → 健康度
  const tasks = (ctx.tasksOf ? ctx.tasksOf(project.id) : []) || [];
  const today = nowStr().slice(0, 10);
  const overdueCount = tasks.filter(t => t.status !== 'done' && t.due && t.due < today).length;
  const blockedCount = tasks.filter(t => t.status === 'blocked').length;

  const health = calcHealth({
    pathValid: true,
    lastCommitAt: result.last_commit_at,
    isGit,
    dirtyTotal,
    behind: result.behind,
    overdueCount,
    blockedCount
  });
  result.health = health.score;
  result.health_label = health.label;
  result.health_reasons = health.reasons;

  // 5. 对比上次快照 + 生成结论
  const prev = ctx.lastScanOf ? ctx.lastScanOf(project.id) : null;
  if (prev) {
    const dFiles = result.file_count - toInt(prev.file_count);
    result.new_changes = Math.max(0, dFiles);
  }
  result.summary = buildSummary(result, prev, health);
  result.duration_ms = Date.now() - started;

  // 6. 提交记录入库（增量）
  if (isGit && ctx.ingestCommits) {
    try { await ctx.ingestCommits(project, 200); } catch (e) { /* 不影响扫描主流程 */ }
  }

  // 7. 落库
  await persist(project, result, ctx);
  return result;
}

/** 落库：写 scans 快照 + 回写 projects */
async function persist(project, result, ctx) {
  if (ctx.store) {
    await ctx.store.append('scans', [{
      id: '',
      project_id: result.project_id,
      scanned_at: result.scanned_at,
      trigger: result.trigger,
      file_count: result.file_count,
      code_lines: result.code_lines,
      new_changes: result.new_changes,
      branch: result.branch,
      last_commit_hash: result.last_commit_hash,
      dirty_count: result.dirty_count,
      ahead: result.ahead,
      behind: result.behind,
      health: result.health,
      summary: result.summary,
      duration_ms: result.duration_ms
    }]);

    await ctx.store.update('projects',
      r => r.id === project.id,
      {
        health: result.health,
        health_label: result.health_label,
        auto_summary: result.summary,
        last_scan_at: result.scanned_at,
        last_commit_at: result.last_commit_at,
        last_commit_msg: result.last_commit_msg,
        branch: result.branch,
        dirty_count: result.dirty_count,
        ahead: result.ahead,
        behind: result.behind,
        file_count: result.file_count,
        code_lines: result.code_lines,
        last_modified_files: JSON.stringify(result.recent_files || []),
        is_git: result.is_git,
        path_valid: result.path_valid
      });
  }
}

/**
 * 批量扫描
 * @param {Object[]} projects
 * @param {Object} ctx
 * @param {string} trigger
 * @param {number} concurrency
 */
async function scanAll(projects, ctx, trigger = 'manual', concurrency = 3) {
  const results = [];
  let i = 0;
  const runners = new Array(Math.min(concurrency, Math.max(1, projects.length))).fill(0).map(async () => {
    while (true) {
      const cur = i++;
      if (cur >= projects.length) break;
      const p = projects[cur];
      try {
        const r = await scanProject(p, ctx, trigger);
        results.push({ id: p.id, name: p.name, ok: true, result: r });
      } catch (e) {
        results.push({ id: p.id, name: p.name, ok: false, error: String(e && e.message || e) });
      }
    }
  });
  await Promise.all(runners);
  return results;
}

module.exports = { scanProject, scanAll, calcHealth, walk, buildSummary, DEFAULT_EXCLUDE };
