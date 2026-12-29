/**
 * scanner.js —— 项目扫描引擎（严格只读）
 *
 * 对单个项目执行：
 *   1. 路径有效性检查
 *   2. 目录遍历：文件数、代码行数、最近修改文件（排除 node_modules 等目录名，以及 *.tmp 临时产物）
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
 * 扫描器自带的「非项目内容」后缀规则（与 scan.exclude 名字白名单相互独立）。
 *
 * 为什么需要它：store.js 的原子写会在数据目录留下中间文件 `<表名>.csv.<pid>.tmp`
 * （tmp → fsync → rename，见 store.js 的 persist 路径）。而 Projennial 自己
 * 也在被监控的清单里，于是这些 tmp 会被当成项目文件扫进去：
 *   · 结论里出现「最近改动集中在 scans.csv.39024.tmp」这种噪声；
 *   · file_count 被「恰好落在写入瞬间的那次 tmp」污染，两次扫描之间凭空多出假增量。
 * 名字白名单拦不住它 —— tmp 的文件名带 pid，是动态的，只能按后缀匹配。
 */
const DEFAULT_EXCLUDE_PATTERNS = ['\\.tmp$'];

/**
 * 单个目录内并行做 stat / 读文件的分块大小。
 * 64 是本机实测的收益饱和点（9600 文件：16→85ms、64→80ms、256→73ms），
 * 再大只增加在途 I/O、几乎不再提速；再小则 4 条线程池喂不饱。
 */
const FILE_CHUNK = 64;

/**
 * 遍历目录统计文件（广度优先，带上限保护）
 * @param {string} dir
 * @param {Object} [opts] { maxFiles, maxDepth, exclude, codeExtensions, excludePatterns }
 *        excludePatterns 为正则源字符串数组，默认 DEFAULT_EXCLUDE_PATTERNS
 * @returns {Promise<{fileCount:number, codeLines:number, recent:Array, truncated:boolean}>}
 */
async function walk(dir, opts = {}) {
  const maxFiles = opts.maxFiles || 20000;
  const maxDepth = opts.maxDepth || 8;
  const exclude = new Set((opts.exclude || DEFAULT_EXCLUDE).map(s => String(s).trim()).filter(Boolean));
  const codeExt = new Set((opts.codeExtensions || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
  // 后缀规则：写坏了也只是一条规则失效，不能让整个扫描崩掉 → 逐个 try 建正则
  const patternRes = (opts.excludePatterns || DEFAULT_EXCLUDE_PATTERNS)
    .map(s => { try { return new RegExp(String(s), 'i'); } catch (e) { return null; } })
    .filter(Boolean);
  const isPatternExcluded = (name) => patternRes.some(re => re.test(name));

  // 只保留「最近改动的前 5 个」：不攒全量再排序，而是边走边维护一个有序的 5 元素小数组。
  // 结果与「全部 push → sort((a,b)=>b.mtime-a.mtime) → slice(0,5)」逐项一致：
  //   插入位置取第一个 mtime 严格更小的元素之前 —— mtime 相等时后来者排在已见者之后，
  //   正对应 Array#sort 的稳定性（V8 的 sort 是稳定排序）。
  // 收益是内存从 O(文件数) 降到 O(5)，也不再为每个文件造一个对象：
  //   9600 文件的树原来要攒 9600 个对象再整体排一次序。
  const recent = [];   // {path, mtime, size}，按 mtime 降序，最多 5 条
  let fileCount = 0, codeLines = 0, truncated = false;
  const files = [];    // 当前目录收集到的文件（readdir 顺序），随后分块并行处理（用完清空）

  /**
   * 单个文件：stat（拿 mtime/size）+ 命中代码后缀则读出来数换行。
   * 失败一律降级：stat 失败 → 不进 recent、不计行；读失败 → 只是不计行。
   * @returns {Promise<{cand:Object|null, lines:number}>}
   */
  const processFile = async (full) => {
    let st = null;
    try { st = await fsp.stat(full); } catch (e) { st = null; }
    if (!st) return { cand: null, lines: 0 };
    const cand = { path: full, mtime: st.mtimeMs, size: st.size };
    // path.extname 只看最后一段之后的后缀，用完整路径与用文件名等价
    const ext = path.extname(full).slice(1).toLowerCase();
    if (!codeExt.has(ext) || st.size >= 2 * 1024 * 1024) return { cand, lines: 0 };
    try {
      const buf = await fsp.readFile(full);
      // 数换行直接扫 Buffer 的 0x0A 字节，不再解码成字符串：
      // UTF-8 的多字节序列（续字节 0x80-0xBF）里永远不含 0x0A，而任意输入中的 0x0A
      // 解码后必然是 U+000A —— 与「toString('utf8') 后逐字符比 charCode===10」逐字节等价，
      // 却省掉了整串解码与逐字符 JS 循环。
      let n = 0;
      for (let i = 0; i < buf.length; i++) if (buf[i] === 10) n++;
      return { cand, lines: n + 1 };
    } catch (e) { return { cand, lines: 0 }; }  // 读不动就跳过
  };

  // BFS 队列用下标推进，不用 shift()：shift 每次都把剩余元素整体前移（O(n)），
  // 目录一多整趟遍历就是 O(n²)。walk 是扫描热路径，每个项目每轮都会跑一遍。
  const queue = [{ p: dir, d: 0 }];
  for (let head = 0; head < queue.length; head++) {
    const { p, d } = queue[head];
    if (d > maxDepth) continue;
    let entries;
    try { entries = await fsp.readdir(p, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      if (fileCount >= maxFiles) { truncated = true; break; }
      const name = ent.name;
      // 后缀规则优先：命中即整项跳过（目录 / 文件都算）。
      // 放在名字白名单之前，是为了保证用户自定义 scan.exclude 覆盖掉默认名单时，
      // *.tmp 这条仍然生效 —— 它属于「服务自身产物」，不是项目内容。
      if (isPatternExcluded(name)) continue;
      if (d === 0 && exclude.has(name)) continue;
      if (name.startsWith('.') && exclude.has(name)) continue;
      const full = path.join(p, name);
      if (ent.isDirectory()) {
        if (exclude.has(name)) continue;
        queue.push({ p: full, d: d + 1 });
      } else if (ent.isFile()) {
        fileCount++;
        // 只登记、不立刻 stat/读文件：先按 readdir 顺序把该目录的文件收集完
        //（过滤与 maxFiles 判定必须保持严格串行，这是遍历语义的一部分），
        // 再分块并行做 I/O —— 见下方 FILE_CHUNK 注释。
        files.push(full);
      }
    }

    // 分块并行 stat + 读文件统计行数。
    // 为什么并行：Node 的 fs 走 libuv 线程池（默认 4 线程），逐个 await 等于
    // 每次只排一个请求、4 条线程全闲着。本机基准（9600 文件的树）：串行 stat+读 ≈ 350ms，
    // 分块并行 ≈ 80ms（约 4.4 倍，正好对上 4 线程池）。
    // 为什么分块（而不是整目录一次 Promise.all）：限制在途请求数，
    // 避免超大目录瞬间打出上万个 I/O 请求；64 是实测收益饱和点（16→85ms、64→80ms、256→73ms）。
    // 结果按下标顺序回填 —— 与串行逐个处理完全同序，recent 的并列稳定性不受影响。
    for (let i = 0; i < files.length; i += FILE_CHUNK) {
      const part = files.slice(i, i + FILE_CHUNK);
      const rs = await Promise.all(part.map(processFile));
      for (const r of rs) {
        if (r.cand) {
          // 维护有序 top-5（语义见函数开头注释）：只在「还没满」或「比第 5 名新」时才动数组
          if (recent.length < 5 || r.cand.mtime > recent[recent.length - 1].mtime) {
            let j = recent.length;
            while (j > 0 && recent[j - 1].mtime < r.cand.mtime) j--;
            recent.splice(j, 0, r.cand);
            if (recent.length > 5) recent.pop();
          }
        }
        codeLines += r.lines;
      }
    }
    files.length = 0;

    // ⚠️ 必须在处理完本目录已收集的文件之后再退场：触发 truncated 时，
    // 断点之前的文件在原实现里已经 stat/读过了，先 break 会把它们的行数与 recent 丢掉。
    if (truncated) break;
  }

  // recent 在遍历过程中已按 mtime 降序维护好，这里不再排序
  return { fileCount, codeLines, recent, truncated };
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
 * 取路径最后一段：同时认 `/` 与 `\\`。
 * 不能直接用 path.basename —— 它按当前平台的分隔符切，Windows 路径在 macOS/Linux 上
 * 会整串落进结论（「最近改动集中在 C:\\p\\server\\scanner.js」）。
 * 结论与数据都可能来自跨平台迁移的记录，两种分隔符都认才稳。
 */
function baseNameOf(p) {
  const s = String(p === undefined || p === null ? '' : p);
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i >= 0 ? s.slice(i + 1) : s;
}

/**
 * 生成人话结论
 *
 * ⚠️ 字段名必须与 scanProject 产出的 result 对象一致（CSV 同形：path_valid /
 * file_count / code_lines / is_git / dirty_count / last_commit_* / recent_files）。
 * 历史版本这里写的是 pathValid / fileCount / dirtyTotal 等驼峰名，而 result 用的是
 * 下划线名 —— 结果 `!cur.pathValid` 恒为真，**每一次扫描的结论都被写成"路径无效"**，
 * 而同一条记录里的文件数/分支/健康度却是对的。这类"字段名对不上"的错误不会抛异常，
 * 只会静默产出一份自相矛盾的数据，所以这里同时兼容两种写法并优先取下划线名。
 *
 * @param {Object} cur    本次扫描结果（scanProject 的 result）
 * @param {Object|null} prev 上次扫描快照（scans.csv 行，下划线字段）
 * @param {{score:number,label:string}} health
 */
function buildSummary(cur, prev, health) {
  const parts = [];
  const pick = (a, b) => (cur[a] !== undefined ? cur[a] : cur[b]);
  const validRaw = pick('path_valid', 'pathValid');
  const valid = validRaw === true || String(validRaw) === '1' || toInt(validRaw, 0) === 1;
  if (!valid) return '路径无效，无法扫描。请检查文件夹是否已被移动或删除。';

  const fileCount = toInt(pick('file_count', 'fileCount'), 0);
  const codeLines = toInt(pick('code_lines', 'codeLines'), 0);
  const isGit = toInt(pick('is_git', 'isGit'), 0) === 1;
  const dirtyTotal = toInt(pick('dirty_count', 'dirtyTotal'), 0);
  const ahead = toInt(pick('ahead'), 0);
  const behind = toInt(pick('behind'), 0);
  const commitMsg = pick('last_commit_msg', 'lastCommitMsg') || '';
  const commitHash = pick('last_commit_hash', 'lastCommitHash') || '';
  const recent = pick('recent_files', 'recentFiles') || [];

  if (prev) {
    const deltaFiles = fileCount - toInt(prev.file_count);
    const deltaLines = codeLines - toInt(prev.code_lines);
    if (deltaFiles !== 0 || deltaLines !== 0) {
      const sign = (n) => (n > 0 ? '+' + n : String(n));
      parts.push(`文件数 ${sign(deltaFiles)}、代码行 ${sign(deltaLines)}`);
    } else {
      parts.push('代码规模无变化');
    }
    if (commitHash && prev.last_commit_hash && commitHash !== prev.last_commit_hash) {
      parts.push(`新增提交 ${trunc(commitMsg, 40)}`);
    }
    if (recent.length && recent[0] && recent[0].path) {
      parts.push(`最近改动集中在 ${baseNameOf(recent[0].path)}`);
    }
  } else {
    parts.push(`首次扫描：共 ${fileCount} 个文件、约 ${codeLines} 行代码`);
    if (commitMsg) parts.push(`最近提交「${trunc(commitMsg, 40)}」`);
  }

  if (isGit) {
    if (dirtyTotal === 0) parts.push('工作区干净');
    else parts.push(`有 ${dirtyTotal} 个文件未提交`);
    if (behind > 0) parts.push(`落后远端 ${behind} 个提交`);
    if (ahead > 0) parts.push(`领先远端 ${ahead} 个提交`);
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
  const overdueCount = tasks.filter(t => t.status !== 'done' && t.status !== 'archived' && t.due && t.due < today).length;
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

module.exports = { scanProject, scanAll, calcHealth, walk, buildSummary, DEFAULT_EXCLUDE, DEFAULT_EXCLUDE_PATTERNS };
