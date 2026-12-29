#!/usr/bin/env node
'use strict';

/**
 * Projennial · 年轮 —— 三宿主共享 MCP server（stdio、零第三方依赖）
 *
 * 形态：瘦客户端。
 *   - 通过 ~/.projectmonitor/instance.json（PM_INSTANCE_FILE 可覆盖）发现本机
 *     常驻的 Projennial 实例（桌面版 / CLI）；
 *   - 所有读写都走该实例的 127.0.0.1 REST API，插件自己绝不写 CSV、也绝不起第二个实例；
 *   - 年轮没在跑时，工具返回 isError + 启动指引，而不是静默空数据。
 *
 * 协议：手写 MCP stdio（JSON-RPC 2.0，一行一条）。stdout 只走协议 JSON，
 * 日志一律 stderr。与 server/mcp/peer-mcp.js 保持一致的那套实现约定。
 *
 * 这个文件是三宿主共用的核心：Kimi Code / ZCode / WorkBuddy 只差 manifest。
 */

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER_NAME = 'projennial';
const SERVER_VERSION = '0.1.0';
const DEFAULT_TIMEOUT_MS = 20000;
const INSPIRATION_TIMEOUT_MS = 180000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const PLUGIN_ROOT = path.resolve(__dirname, '..');

class BridgeError extends Error {
  constructor(code, message, hint) {
    super(message);
    this.name = 'BridgeError';
    this.code = code || 'bridge';
    this.hint = hint || '';
  }
}

class UserError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserError';
  }
}

function log(msg) {
  try { console.error('[projennial] ' + String(msg)); } catch (e) { }
}

// ---------------- 实例发现（与 server/lib/instance.js 同一契约） ----------------

function instanceFile() {
  return process.env.PM_INSTANCE_FILE
    || path.join(os.homedir(), '.projectmonitor', 'instance.json');
}

function normalizeInstance(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const port = Number(obj.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  let url;
  try { url = new URL(obj.url || ('http://127.0.0.1:' + port)); } catch (e) { return null; }
  if (url.protocol !== 'http:') return null;
  const host = String(url.hostname || '').replace(/^\[|\]$/g, '');
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') return null;
  return { pid: Number(obj.pid) || 0, port: port, origin: url.protocol + '//' + url.host };
}

function getInstance() {
  let raw;
  try { raw = fs.readFileSync(instanceFile(), 'utf8'); }
  catch (e) { throw new BridgeError('no-instance', '未找到年轮实例发现文件'); }
  let obj = null;
  try { obj = JSON.parse(raw); } catch (e) { obj = null; }
  const inst = normalizeInstance(obj);
  if (!inst) throw new BridgeError('bad-instance', '年轮实例发现文件内容不合法');
  return inst;
}

// ---------------- 本机 HTTP（永远只打 127.0.0.1 / localhost 的 http） ----------------

function apiRequest(method, apiPath, body, timeoutMs) {
  const inst = getInstance();
  const timeout = timeoutMs || DEFAULT_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    let settled = false;
    function finish(fn, val) {
      if (settled) return;
      settled = true;
      fn(val);
    }

    let u;
    try { u = new URL(apiPath, inst.origin); } catch (e) {
      return finish(reject, new BridgeError('bad-path', '非法 API 路径：' + String(apiPath)));
    }

    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = { Accept: 'application/json' };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }

    const req = http.request({
      hostname: u.hostname.replace(/^\[|\]$/g, ''),
      port: u.port || inst.port,
      path: u.pathname + u.search,
      method: method,
      headers: headers
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_RESPONSE_BYTES) {
          req.destroy();
          finish(reject, new BridgeError('too-large', '年轮响应过大（超过 8MB）'));
          return;
        }
        chunks.push(c);
      });
      res.on('error', (e) => finish(reject, new BridgeError('unreachable', '读取年轮响应失败：' + String((e && e.message) || e))));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
        if (res.statusCode >= 200 && res.statusCode < 300 && parsed && parsed.ok === true) {
          return finish(resolve, parsed.data);
        }
        const msg = parsed && parsed.error ? String(parsed.error) : ('HTTP ' + res.statusCode + ' ' + raw.slice(0, 200));
        const hint = res.statusCode === 503
          ? '提示：灵感归类等 AI 能力需要先在年轮「设置 → 派发通道」里配置 api 或 cli 通道。'
          : '';
        finish(reject, new BridgeError('api', '年轮返回错误：' + msg, hint));
      });
    });

    req.setTimeout(timeout, () => {
      req.destroy();
      finish(reject, new BridgeError('timeout', '调用年轮超时（' + Math.round(timeout / 1000) + ' 秒）'));
    });
    req.on('error', (e) => {
      finish(reject, new BridgeError('unreachable', '无法连接年轮实例 ' + inst.origin + '：' + String((e && (e.code || e.message)) || e),
        '请确认 Projennial 正在运行；实例发现文件可能已过期（重启年轮会刷新它）。'));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

// ---------------- 向年轮实例注册「已连接的 Harness 插件」 ----------------
// 插件被宿主加载后带心跳上报，客户端「设置 → Harness 工具」即可看到对应 Harness 已连接，
// 与 DSH 插件（dsh-projennial）使用同一份连接协议。
const HOST_HARNESS_MAP = {
  'kimi-code': { id: 'kimi', name: 'Kimi Code' },
  'zcode': { id: 'zcode', name: 'Zcode' },
  'workbuddy': { id: 'codebuddy', name: 'CodeBuddy Code' }
};

function startPresenceRegistration() {
  const host = String(process.env.PROJENNIAL_HOST || '').trim();
  const cur = HOST_HARNESS_MAP[host];
  if (!cur) return null;
  const payload = {
    id: cur.id, name: cur.name, plugin: 'projennial-host-plugin', version: SERVER_VERSION,
    pid: process.pid, capabilities: { execute: false, context: true }
  };
  let alive = true;
  const beat = () => {
    if (!alive) return;
    try {
      const p = apiRequest('POST', '/api/harness/connect', payload, 3000);
      if (p && typeof p.catch === 'function') p.catch(() => { });
    } catch (e) { /* 年轮实例未启动：等下一次心跳 */ }
  };
  beat();
  const timer = setInterval(beat, 30000);
  if (timer && typeof timer.unref === 'function') timer.unref();
  return () => {
    if (!alive) return;
    alive = false;
    clearInterval(timer);
    try {
      const p = apiRequest('POST', '/api/harness/disconnect', { id: cur.id, pid: process.pid }, 1500);
      if (p && typeof p.catch === 'function') p.catch(() => { });
    } catch (e) { }
  };
}

function bridgeErrorText(e) {
  if (e instanceof BridgeError) {
    if (e.code === 'no-instance' || e.code === 'bad-instance') {
      return [
        'Projennial · 年轮 本地实例未运行。',
        '实例发现文件：' + instanceFile(),
        '请先打开 Projennial 桌面版，或在年轮仓库运行：node server/server.js --no-browser',
        '（本插件是瘦客户端，不会启动第二个实例去写 CSV。）'
      ].join('\n');
    }
    if (e.code === 'unreachable') {
      return e.message + '\n' + (e.hint || '请确认 Projennial 正在运行。');
    }
    return e.message + (e.hint ? '\n' + e.hint : '');
  }
  if (e instanceof UserError) return e.message;
  return '工具执行出错：' + String((e && e.message) || e);
}

// ---------------- 小工具 ----------------

function str(v) { return v === undefined || v === null ? '' : String(v); }
function short(v, n) {
  const s = str(v);
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
function clampInt(v, def, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, Math.floor(n)));
}
function truthy(v) { return v === true || v === 1 || v === '1' || v === 'true'; }
function getQuery(params) {
  const sp = new URLSearchParams();
  for (const k of Object.keys(params || {})) {
    const v = params[k];
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? '?' + s : '';
}

function normPath(p) {
  let s = path.resolve(String(p || ''));
  try { s = fs.realpathSync(s); } catch (e) { }
  if (process.platform === 'win32' || process.platform === 'darwin') s = s.toLowerCase();
  return s.replace(/[\\/]+$/, '');
}

function findProjectByPath(projects, candidate) {
  let target;
  try { target = normPath(candidate); } catch (e) { return null; }
  if (!target) return null;
  let best = null;
  let bestLen = -1;
  for (const p of projects) {
    if (!p.folder_path) continue;
    let f;
    try { f = normPath(p.folder_path); } catch (e) { continue; }
    if (target === f || target.startsWith(f + path.sep)) {
      if (f.length > bestLen) { best = p; bestLen = f.length; }
    }
  }
  return best;
}

function projectLines(projects) {
  return (projects || []).slice(0, 30).map((p) => '- ' + (p.name || '(未命名)') + ' [' + p.id + '] ' + (p.folder_path || '')).join('\n');
}

function findByProjectName(projects, name) {
  const q = String(name || '').trim().toLowerCase();
  if (!q) return null;
  const exact = projects.filter((p) => String(p.name || '').toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw new UserError('项目名匹配到多个项目：\n' + projectLines(exact) + '\n请改用 project_id。');
  }
  const partial = projects.filter((p) => String(p.name || '').toLowerCase().includes(q));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) {
    throw new UserError('项目名匹配到多个项目：\n' + projectLines(partial) + '\n请改用 project_id。');
  }
  return null;
}

function candidateCwds() {
  const out = [];
  const keys = ['ZCODE_PROJECT_DIR', 'CODEBUDDY_PROJECT_DIR', 'CLAUDE_PROJECT_DIR', 'PWD'];
  for (const k of keys) {
    const v = process.env[k];
    if (v) out.push(v);
  }
  try {
    const cwd = process.cwd();
    if (cwd && normPath(cwd) !== normPath(PLUGIN_ROOT)) out.push(cwd);
  } catch (e) { }
  const seen = new Set();
  const uniq = [];
  for (const c of out) {
    const n = normPath(c);
    if (!seen.has(n)) { seen.add(n); uniq.push(c); }
  }
  return uniq;
}

function hasProjectRef(args) {
  return !!(args && (args.project_id || args.path || args.name));
}

/** 解析 args 里的项目引用（project_id / path / name / 当前工作目录）→ 返回 { id, name }。 */
async function resolveProjectRef(args) {
  args = args || {};
  if (args.project_id) return { id: String(args.project_id) };

  let projects = await apiRequest('GET', '/api/projects');
  if (args.path) {
    const m = findProjectByPath(projects, args.path);
    if (m) return { id: m.id, name: m.name || '' };
    throw new UserError('这个路径没有登记在年轮：' + String(args.path) + '\n已登记项目：\n' + projectLines(projects) + '\n可用 project_id 指定项目。');
  }
  if (args.name) {
    const m = findByProjectName(projects, args.name);
    if (m) return { id: m.id, name: m.name || '' };
    throw new UserError('年轮里找不到名称匹配「' + String(args.name) + '」的项目。\n已登记项目：\n' + projectLines(projects));
  }

  for (const c of candidateCwds()) {
    const m = findProjectByPath(projects, c);
    if (m) return { id: m.id, name: m.name || '' };
  }
  throw new UserError([
    '没指定项目，且当前工作目录没有登记在年轮里。',
    '请传 project_id，或传 path（例如当前工作目录）。',
    candidateCwds().length ? ('试过的路径：' + candidateCwds().join('；')) : '',
    '已登记项目：',
    projectLines(projects)
  ].filter(Boolean).join('\n'));
}

/** 可选的项目引用：有就解析，没有返回 null。 */
async function maybeResolveProjectRef(args) {
  if (!hasProjectRef(args)) return null;
  return resolveProjectRef(args);
}

function validateProjectIdArgument(projectId) {
  const s = String(projectId || '').trim();
  if (!s) throw new UserError('缺少 project_id。');
  if (!/^[0-9a-fA-F]{32}$/.test(s)) {
    // 允许其它 id 形态（兼容测试数据），但不为空即可。
  }
  return s;
}

// ---------------- 响应/映射辅助 ----------------

const TASK_STATUS_RANK = { doing: 0, blocked: 1, todo: 2, done: 3 };

function sortTasks(tasks) {
  return (tasks || []).slice().sort((a, b) => {
    const ra = TASK_STATUS_RANK[a.status] === undefined ? 9 : TASK_STATUS_RANK[a.status];
    const rb = TASK_STATUS_RANK[b.status] === undefined ? 9 : TASK_STATUS_RANK[b.status];
    if (ra !== rb) return ra - rb;
    const pa = String(a.priority || 'P9'), pb = String(b.priority || 'P9');
    if (pa !== pb) return pa.localeCompare(pb);
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
}

function summarizeProject(p) {
  return {
    id: p.id || '',
    name: p.name || '',
    folder_path: p.folder_path || '',
    repo_url: p.repo_url || '',
    status: p.status || '',
    priority: p.priority || '',
    health: Number(p.health) || 0,
    health_label: p.health_label || '',
    goal: p.goal || '',
    next_action: p.next_action || '',
    auto_summary: p.auto_summary || '',
    category: p.category || '',
    tags: p.tags || '',
    branch: p.branch || '',
    last_scan_at: p.last_scan_at || '',
    last_commit_at: p.last_commit_at || '',
    last_commit_msg: p.last_commit_msg || '',
    dirty_count: Number(p.dirty_count) || 0,
    ahead: Number(p.ahead) || 0,
    behind: Number(p.behind) || 0,
    file_count: Number(p.file_count) || 0,
    code_lines: Number(p.code_lines) || 0,
    recent_files: Array.isArray(p.recent_files) ? p.recent_files : (Array.isArray(p.last_modified_files) ? p.last_modified_files : [])
  };
}

function summarizeTask(t) {
  return {
    id: t.id || '',
    project_id: t.project_id || '',
    project_name: t.project_name || '',
    title: t.title || '',
    status: t.status || '',
    priority: t.priority || '',
    type: t.type || '',
    due: t.due || '',
    goal: t.goal || '',
    acceptance: t.acceptance || '',
    overdue: t.overdue === undefined ? undefined : (truthy(t.overdue) || Number(t.overdue) === 1),
    run_count: Number(t.run_count) || 0,
    last_result: t.last_result || '',
    session_id: t.session_id || '',
    created_at: t.created_at || '',
    updated_at: t.updated_at || ''
  };
}

function taskLine(t) {
  return '- [' + (t.priority || '-') + ' · ' + (t.status || '-') + '] ' + (t.title || '') + ' [' + t.id + ']'
    + (t.due ? ' · 到期 ' + t.due : '')
    + (t.overdue ? ' · 已逾期' : '');
}

function projectLine(p) {
  const health = Number(p.health) || 0;
  return '- ' + (p.name || '(未命名)') + ' [' + p.id + '] · '
    + (p.status || '-') + '/' + (p.priority || '-')
    + ' · 健康 ' + health + (p.health_label ? ' ' + p.health_label : '')
    + (p.goal ? ' · 目标：' + short(p.goal, 100) : '')
    + (p.next_action ? ' · 下一步：' + short(p.next_action, 100) : '');
}

function escapeMd(s) { return String(s || '').replace(/\|/g, '\\|'); }

// ---------------- 工具实现 ----------------

async function toolStatus() {
  const inst = getInstance();
  const health = await apiRequest('GET', '/api/health');
  let bootstrap = null;
  try { bootstrap = await apiRequest('GET', '/api/bootstrap'); } catch (e) { bootstrap = null; }
  const counts = bootstrap && bootstrap.counts ? bootstrap.counts : null;
  const data = {
    connected: true,
    url: inst.origin,
    version: (health && health.version) || '',
    node: (health && health.node) || '',
    dataDir: (health && health.dataDir) || '',
    hasProjects: bootstrap ? !!bootstrap.hasProjects : null,
    counts: counts
  };
  const lines = ['Projennial · 年轮 已连接：' + inst.origin];
  if (data.version) lines.push('版本：' + data.version);
  if (data.dataDir) lines.push('数据目录：' + data.dataDir);
  if (counts) {
    lines.push('记录：项目 ' + (counts.projects || 0) + ' · 任务 ' + (counts.tasks || 0)
      + ' · 提交 ' + (counts.commits || 0) + ' · 扫描 ' + (counts.scans || 0));
  }
  if (bootstrap && bootstrap.hasProjects === false) lines.push('（年轮里还没有登记项目。）');
  return { text: lines.join('\n'), data: data };
}

async function toolProjects(args) {
  args = args || {};
  const query = str(args.query).trim().toLowerCase();
  const status = str(args.status).trim();
  const limit = clampInt(args.limit, 20, 1, 50);

  let rows = await apiRequest('GET', '/api/projects');
  if (!Array.isArray(rows)) rows = [];

  let list = rows;
  if (status) list = list.filter((p) => String(p.status || '') === status);
  if (query) {
    list = list.filter((p) => [p.name, p.goal, p.next_action, p.tags, p.category, p.folder_path, p.auto_summary]
      .join(' ').toLowerCase().includes(query));
  }

  const matched = list.length;
  const picked = list.slice(0, limit).map(summarizeProject);
  const data = { total: rows.length, matched: matched, returned: picked.length, projects: picked };

  if (!picked.length) {
    return { text: '没有匹配的项目（年轮里共 ' + rows.length + ' 个项目）。', data: data };
  }
  const lines = ['年轮里共 ' + rows.length + ' 个项目，匹配 ' + matched + ' 个，显示 ' + picked.length + ' 个：'];
  for (const p of picked) lines.push(projectLine(p));
  return { text: lines.join('\n'), data: data };
}

async function toolProjectGet(args) {
  args = args || {};
  const includeDone = truthy(args.include_done);
  const commitLimit = clampInt(args.commit_limit, 5, 0, 20);
  const ref = await resolveProjectRef(args);
  const detail = await apiRequest('GET', '/api/projects/' + encodeURIComponent(ref.id));
  const p = detail && detail.project ? detail.project : null;
  if (!p) throw new UserError('年轮里找不到项目：' + ref.id);

  const allTasks = Array.isArray(detail.tasks) ? detail.tasks : [];
  const visible = sortTasks(includeDone ? allTasks : allTasks.filter((t) => t.status !== 'done'));
  const tasks = visible.slice(0, 80).map(summarizeTask);
  const commits = (Array.isArray(detail.commits) ? detail.commits : []).slice(0, commitLimit).map((c) => ({
    short_hash: c.short_hash || c.hash || '',
    date: c.date || '',
    message: c.message || '',
    author: c.author || ''
  }));
  const scans = Array.isArray(detail.scans) ? detail.scans : [];
  const lastScan = scans.length ? {
    scanned_at: scans[0].scanned_at || '',
    trigger: scans[0].trigger || '',
    health: Number(scans[0].health) || 0,
    summary: scans[0].summary || ''
  } : null;

  const project = summarizeProject(p);
  const data = {
    project: project,
    last_scan: lastScan,
    tasks: tasks,
    task_counts: {
      total: allTasks.length,
      open: allTasks.filter((t) => t.status !== 'done').length,
      shown: tasks.length
    },
    commits: commits
  };

  const lines = [];
  lines.push('项目：' + (p.name || '(未命名)') + ' [' + p.id + ']');
  lines.push('路径：' + (p.folder_path || '（未填）'));
  lines.push('状态：' + (p.status || '-') + ' · 优先级 ' + (p.priority || '-') + ' · 健康 ' + (Number(p.health) || 0)
    + (p.health_label ? ' ' + p.health_label : ''));
  lines.push('目标：' + (p.goal || '（未填）'));
  lines.push('下一步：' + (p.next_action || '（未填）'));
  if (p.auto_summary) lines.push('最近扫描结论：' + short(p.auto_summary, 500));
  if (lastScan && lastScan.summary) lines.push('最近一次扫描（' + (lastScan.scanned_at || '') + '）：' + short(lastScan.summary, 500));
  lines.push('');
  lines.push('待办（' + data.task_counts.open + ' 条未完成，显示 ' + tasks.length + ' 条）：');
  if (!tasks.length) lines.push('（没有未完成任务。）');
  for (const t of tasks) lines.push(taskLine(t));
  if (commitLimit > 0) {
    lines.push('');
    lines.push('最近提交：');
    if (!commits.length) lines.push('（暂无提交记录。）');
    for (const c of commits) lines.push('- ' + (c.short_hash || '') + ' ' + (c.date || '') + ' ' + (c.message || '') + (c.author ? ' — ' + c.author : ''));
  }
  return { text: lines.join('\n'), data: data };
}

async function toolTasks(args) {
  args = args || {};
  const limit = clampInt(args.limit, 30, 1, 100);
  const status = str(args.status).trim();
  const ref = await maybeResolveProjectRef(args);
  let rows = await apiRequest('GET', '/api/tasks');
  if (!Array.isArray(rows)) rows = [];
  let list = rows;
  if (ref) list = list.filter((t) => String(t.project_id) === String(ref.id));
  if (status) list = list.filter((t) => String(t.status || '') === status);
  list = sortTasks(list);
  const total = list.length;
  const tasks = list.slice(0, limit).map(summarizeTask);
  const data = { total: total, returned: tasks.length, tasks: tasks };
  const lines = [];
  if (ref) lines.push('项目：' + ref.name + ' [' + ref.id + ']');
  lines.push('任务 ' + total + ' 条，显示 ' + tasks.length + ' 条：');
  for (const t of tasks) lines.push(taskLine(t) + (t.goal ? ' — ' + short(t.goal, 100) : ''));
  if (!tasks.length) lines.push('（没有符合条件的任务。）');
  return { text: lines.join('\n'), data: data };
}

async function toolTaskCreate(args) {
  args = args || {};
  const title = str(args.title).trim();
  if (!title) throw new UserError('缺少 title（任务标题）。');
  const ref = await resolveProjectRef(args);

  const body = { project_id: ref.id, title: title };
  if (args.goal !== undefined) body.goal = str(args.goal);
  if (args.acceptance !== undefined) body.acceptance = str(args.acceptance);
  if (args.due !== undefined) body.due = str(args.due);
  if (args.priority !== undefined) {
    if (['P0', 'P1', 'P2'].indexOf(String(args.priority)) < 0) throw new UserError('priority 只能是 P0 / P1 / P2。');
    body.priority = String(args.priority);
  }
  if (args.type !== undefined) {
    if (['requirement', 'bug', 'refactor', 'research', 'other'].indexOf(String(args.type)) < 0) {
      throw new UserError('type 只能是 requirement / bug / refactor / research / other。');
    }
    body.type = String(args.type);
  }

  const task = await apiRequest('POST', '/api/tasks', body);
  const d = summarizeTask(task);
  return {
    text: '已在年轮创建任务：' + d.title + '（id ' + d.id + '，' + d.status + ' · ' + d.priority + ' · ' + d.type + '）',
    data: d
  };
}

async function toolTaskUpdate(args) {
  args = args || {};
  const id = str(args.task_id).trim();
  if (!id) throw new UserError('缺少 task_id。');
  const patch = {};
  if (args.title !== undefined) patch.title = str(args.title);
  if (args.goal !== undefined) patch.goal = str(args.goal);
  if (args.acceptance !== undefined) patch.acceptance = str(args.acceptance);
  if (args.due !== undefined) patch.due = str(args.due);
  if (args.priority !== undefined) {
    if (['P0', 'P1', 'P2'].indexOf(String(args.priority)) < 0) throw new UserError('priority 只能是 P0 / P1 / P2。');
    patch.priority = String(args.priority);
  }
  if (args.status !== undefined) {
    if (['todo', 'doing', 'done', 'blocked'].indexOf(String(args.status)) < 0) throw new UserError('status 只能是 todo / doing / done / blocked。');
    patch.status = String(args.status);
  }
  if (args.type !== undefined) {
    if (['requirement', 'bug', 'refactor', 'research', 'other'].indexOf(String(args.type)) < 0) {
      throw new UserError('type 只能是 requirement / bug / refactor / research / other。');
    }
    patch.type = String(args.type);
  }
  if (!Object.keys(patch).length) throw new UserError('至少提供 title/goal/acceptance/due/priority/status/type 中的一个要修改的字段。');

  const task = await apiRequest('PUT', '/api/tasks/' + encodeURIComponent(id), patch);
  const d = summarizeTask(task);
  return { text: '已更新年轮任务：' + d.title + '（' + d.status + ' · ' + d.priority + '）', data: d };
}

async function toolInspirationAdd(args) {
  args = args || {};
  const text = str(args.text).trim();
  if (!text) throw new UserError('缺少 text（灵感原文）。');

  const body = { text: text };
  if (hasProjectRef(args)) {
    const ref = await resolveProjectRef(args);
    body.project_id = ref.id;
  }

  const out = await apiRequest('POST', '/api/inspirations', body, INSPIRATION_TIMEOUT_MS);
  const record = out && out.record ? out.record : {};
  const items = Array.isArray(out && out.items) ? out.items : [];
  const data = {
    inspiration: {
      id: record.id || '', status: record.status || '', summary: record.summary || '',
      raw_text: record.raw_text || '', created_at: record.created_at || '', error: record.error || ''
    },
    items: items.map((it) => ({
      id: it.id || '', kind: it.kind || '', project_id: it.project_id || '',
      title: it.title || '', detail: it.detail || '', priority: it.priority || '',
      task_type: it.task_type || '', acceptance: it.acceptance || '',
      target_id: it.target_id || '', reason: it.reason || ''
    }))
  };
  const lines = ['已写入年轮灵感（' + (record.id || '') + '），状态：' + (record.status || '')];
  if (record.summary) lines.push('总览：' + record.summary);
  for (const it of data.items) {
    lines.push('- ' + it.kind + ' → ' + it.title + (it.target_id ? '（目标 ' + it.target_id + '）' : '')
      + (it.priority ? ' · ' + it.priority : ''));
  }
  if (!data.items.length) lines.push('（没有生成归类条目。）');
  return { text: lines.join('\n'), data: data };
}

async function toolInspirations(args) {
  args = args || {};
  const limit = clampInt(args.limit, 10, 1, 50);
  const ref = await maybeResolveProjectRef(args);
  const qs = getQuery({ limit: limit, project_id: ref ? ref.id : '' });
  const out = await apiRequest('GET', '/api/inspirations' + qs);
  const records = Array.isArray(out && out.records) ? out.records : [];
  const data = {
    records: records.map((r) => ({
      id: r.id || '', raw_text: short(r.raw_text, 500), status: r.status || '', summary: r.summary || '',
      created_at: r.created_at || '', error: r.error || '',
      items: (Array.isArray(r.items) ? r.items : []).map((it) => ({
        id: it.id || '', kind: it.kind || '', project_id: it.project_id || '', project_name: it.project_name || '',
        title: it.title || '', target_id: it.target_id || '', target_exists: it.target_exists,
        target_status: it.target_status || '', priority: it.priority || ''
      }))
    }))
  };
  const lines = ['最近的年轮灵感（' + records.length + ' 条）：'];
  for (const r of data.records) {
    lines.push('- [' + r.status + '] ' + (r.created_at || '') + ' · ' + short(r.raw_text, 100) + (r.summary ? ' → ' + short(r.summary, 120) : ''));
  }
  if (!records.length) lines.push('（没有灵感记录。）');
  return { text: lines.join('\n'), data: data };
}

async function toolNotes(args) {
  args = args || {};
  const limit = clampInt(args.limit, 20, 1, 100);
  const ref = await maybeResolveProjectRef(args);
  const qs = getQuery({ project_id: ref ? ref.id : '' });
  let rows = await apiRequest('GET', '/api/notes' + qs);
  if (!Array.isArray(rows)) rows = [];
  rows = rows.slice(0, limit).map((n) => ({
    id: n.id || '', project_id: n.project_id || '', project_name: n.project_name || '',
    title: n.title || '', content: n.content || '', created_at: n.created_at || ''
  }));
  const data = { returned: rows.length, notes: rows };
  const lines = ['年轮项目备注（' + rows.length + ' 条）：'];
  for (const n of rows) lines.push('- ' + n.title + ' [' + n.id + '] — ' + short(n.content, 200));
  if (!rows.length) lines.push('（没有备注。）');
  return { text: lines.join('\n'), data: data };
}

async function toolCommits(args) {
  args = args || {};
  const limit = clampInt(args.limit, 10, 1, 50);
  const q = str(args.query).trim();
  const ref = await maybeResolveProjectRef(args);
  const qs = getQuery({ q: q, project_id: ref ? ref.id : '', limit: limit });
  const out = await apiRequest('GET', '/api/commits' + qs);
  const items = (out && Array.isArray(out.items) ? out.items : []).map((c) => ({
    short_hash: c.short_hash || c.hash || '', hash: c.hash || '', date: c.date || '',
    message: c.message || '', author: c.author || '', project_id: c.project_id || '', project_name: c.project_name || ''
  }));
  const data = { total: out && out.total ? out.total : items.length, returned: items.length, items: items };
  const lines = ['提交检索：共 ' + data.total + ' 条，显示 ' + items.length + ' 条：'];
  for (const c of items) lines.push('- ' + c.short_hash + ' ' + c.date + ' ' + c.message + (c.author ? ' — ' + c.author : ''));
  if (!items.length) lines.push('（没有匹配的提交。）');
  return { text: lines.join('\n'), data: data };
}

async function toolQueue(args) {
  args = args || {};
  const ref = await maybeResolveProjectRef(args);
  const qs = getQuery({ project_id: ref ? ref.id : '' });
  let rows = await apiRequest('GET', '/api/queue' + qs);
  if (!Array.isArray(rows)) rows = [];
  const items = rows.map((q) => ({
    id: q.id || '', project_id: q.project_id || '', title: q.title || '', description: q.description || '',
    status: q.status || '', priority: q.priority || '', complexity: Number(q.complexity) || 0,
    depends_on: q.depends_on || '', ai_summary: q.ai_summary || '',
    dev_prompt: short(q.dev_prompt, 800), sort_order: Number(q.sort_order) || 0
  }));
  const data = { total: items.length, items: items };
  const lines = ['目标队列（' + items.length + ' 项）：'];
  for (const q of items) lines.push('- [' + (q.status || '-') + '] ' + q.title + ' [' + q.id + ']'
    + (q.priority ? ' · ' + q.priority : '') + (q.complexity ? ' · 复杂度 ' + q.complexity : ''));
  if (!items.length) lines.push('（目标队列为空。）');
  return { text: lines.join('\n'), data: data };
}

async function toolMemorySearch(args) {
  args = args || {};
  const query = str(args.query).trim().toLowerCase();
  const limit = clampInt(args.limit, 8, 1, 30);
  const projectId = str(args.project_id).trim();
  const lib = await apiRequest('GET', '/api/memory/library');
  let items = (lib && Array.isArray(lib.items)) ? lib.items : [];
  items = items.filter((x) => String(x.enabled) !== '0');
  if (projectId) items = items.filter((x) => String(x.project_id || '') === projectId);

  let picked = [];
  if (query) {
    const candidates = items.slice(0, 60);
    for (const item of candidates) {
      const meta = [item.title, item.description, item.tags, item.slug].join(' ').toLowerCase();
      let body = '';
      let hit = meta.includes(query);
      if (!hit) {
        try {
          const full = await apiRequest('GET', '/api/memory/library/' + encodeURIComponent(item.id));
          body = (full && full.body) || '';
          hit = String(body).toLowerCase().includes(query);
        } catch (e) { hit = false; }
      }
      if (hit) {
        if (!body) {
          try {
            const full = await apiRequest('GET', '/api/memory/library/' + encodeURIComponent(item.id));
            body = (full && full.body) || '';
          } catch (e) { body = ''; }
        }
        picked.push({ item: item, body: body });
        if (picked.length >= limit) break;
      }
    }
  } else {
    picked = items.slice(0, limit).map((item) => ({ item: item, body: '' }));
  }

  const data = {
    query: query,
    returned: picked.length,
    items: picked.map(({ item, body }) => ({
      id: item.id || '', title: item.title || '', description: item.description || '',
      kind: item.kind || '', scope: item.scope || '', project_id: item.project_id || '',
      tags: item.tags || '', updated_at: item.updated_at || '',
      snippet: body ? short(String(body).replace(/\s+/g, ' ').trim(), 500) : ''
    }))
  };
  const lines = [];
  if (query) lines.push('年轮记忆库搜索「' + query + '」：命中 ' + picked.length + ' 条');
  else lines.push('年轮记忆库最近条目（' + picked.length + ' 条）：');
  for (const it of data.items) lines.push('- ' + it.title + ' [' + it.id + '] ' + (it.kind ? '(' + it.kind + ') ' : '') + (it.description ? '— ' + short(it.description, 120) : ''));
  if (!picked.length) lines.push('（没有匹配的记忆条目。）');
  return { text: lines.join('\n'), data: data };
}

// ---------------- 工具清单 ----------------

const TOOLS = [
  {
    name: 'projennial_status',
    description: '检查 Projennial · 年轮 本地实例是否在运行，返回版本、数据目录与记录数量。开始使用年轮工具前先调用它。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: toolStatus
  },
  {
    name: 'projennial_projects',
    description: '列出年轮里登记的项目（可按关键词 / 状态过滤），每条含目标、下一步、健康度和最近扫描结论。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '按名称、目标、下一步、标签、分类或路径过滤（不区分大小写）' },
        status: { type: 'string', enum: ['active', 'paused', 'archived'], description: '按项目状态过滤' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20, description: '最多返回多少个项目' }
      },
      additionalProperties: false
    },
    run: toolProjects
  },
  {
    name: 'projennial_project_get',
    description: '读取一个项目的年轮简报：目标、下一步、健康度、最近扫描、未完成任务和最近提交。可传 project_id 或 path（当前工作目录）；不传时按环境里的工作目录匹配。',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: '项目 id（32 位十六进制）' },
        path: { type: 'string', description: '项目目录或其中子目录的绝对路径（按 folder_path 最长前缀匹配）' },
        name: { type: 'string', description: '项目名称（唯一匹配时可用）' },
        include_done: { type: 'boolean', default: false, description: '是否也返回已完成的任务' },
        commit_limit: { type: 'integer', minimum: 0, maximum: 20, default: 5, description: '返回最近多少条提交' }
      },
      additionalProperties: false
    },
    run: toolProjectGet
  },
  {
    name: 'projennial_tasks',
    description: '列出年轮任务（可按项目、状态过滤）。不传项目时返回全部项目的任务。',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string' },
        path: { type: 'string' },
        name: { type: 'string' },
        status: { type: 'string', enum: ['todo', 'doing', 'done', 'blocked'] },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 }
      },
      additionalProperties: false
    },
    run: toolTasks
  },
  {
    name: 'projennial_task_create',
    description: '在年轮里给项目创建一条任务（需求 / Bug / 重构 / 调研 / 其它）。默认 priority=P1、status=todo。',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string' },
        path: { type: 'string' },
        name: { type: 'string' },
        title: { type: 'string', description: '任务标题（必填）' },
        goal: { type: 'string', description: '目标描述' },
        acceptance: { type: 'string', description: '验收标准' },
        priority: { type: 'string', enum: ['P0', 'P1', 'P2'], default: 'P1' },
        type: { type: 'string', enum: ['requirement', 'bug', 'refactor', 'research', 'other'], default: 'requirement' },
        due: { type: 'string', description: '到期日 YYYY-MM-DD，可空' }
      },
      required: ['title'],
      additionalProperties: false
    },
    run: toolTaskCreate
  },
  {
    name: 'projennial_task_update',
    description: '更新年轮任务：标题、状态（todo/doing/done/blocked）、优先级、目标、验收标准、到期日、类型。只需传要修改的字段。',
    inputSchema: {
      type: 'object',
      properties: {
        task_id: { type: 'string', description: '任务 id（必填）' },
        title: { type: 'string' },
        status: { type: 'string', enum: ['todo', 'doing', 'done', 'blocked'] },
        priority: { type: 'string', enum: ['P0', 'P1', 'P2'] },
        type: { type: 'string', enum: ['requirement', 'bug', 'refactor', 'research', 'other'] },
        goal: { type: 'string' },
        acceptance: { type: 'string' },
        due: { type: 'string' }
      },
      required: ['task_id'],
      additionalProperties: false
    },
    run: toolTaskUpdate
  },
  {
    name: 'projennial_inspiration_add',
    description: '把一段灵感原文交给年轮：年轮会用已配置的 AI 通道自动归类到项目，并生成 Bug / ToDo 任务或项目备注。必须已配置年轮的 AI 归类通道。',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '灵感原文（必填，可以是 Bug 现象、功能想法、优化方向或零散备注）' },
        project_id: { type: 'string', description: '可选：指定归属项目' },
        path: { type: 'string' },
        name: { type: 'string' }
      },
      required: ['text'],
      additionalProperties: false
    },
    run: toolInspirationAdd
  },
  {
    name: 'projennial_inspirations',
    description: '查看年轮最近的灵感捕捉记录（可限定项目），含归类条目与状态。',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string' },
        path: { type: 'string' },
        name: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 }
      },
      additionalProperties: false
    },
    run: toolInspirations
  },
  {
    name: 'projennial_notes',
    description: '查看年轮项目的备注（project_notes），可限定项目。',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string' },
        path: { type: 'string' },
        name: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 }
      },
      additionalProperties: false
    },
    run: toolNotes
  },
  {
    name: 'projennial_commits',
    description: '检索年轮已收录的提交记录（关键词 / 项目），返回短 hash、日期、消息和作者。',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string' },
        path: { type: 'string' },
        name: { type: 'string' },
        query: { type: 'string', description: '关键词（匹配提交消息、正文或 hash）' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 }
      },
      additionalProperties: false
    },
    run: toolCommits
  },
  {
    name: 'projennial_queue',
    description: '查看年轮的目标队列（feature_queue）：已评估的功能想法、优先级、复杂度、依赖和开发提示词。',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string' },
        path: { type: 'string' },
        name: { type: 'string' }
      },
      additionalProperties: false
    },
    run: toolQueue
  },
  {
    name: 'projennial_memory_search',
    description: '搜索年轮统一记忆库：先匹配标题 / 摘要 / 标签，再查最近 60 条启用条目的正文。可限定 project_id。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '关键词（不区分大小写）' },
        project_id: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 30, default: 8 }
      },
      additionalProperties: false
    },
    run: toolMemorySearch
  }
];

// ---------------- MCP stdio 协议 ----------------

const INSTRUCTIONS = [
  'Projennial · 年轮：本机的项目长期照料平台（目标、下一步、任务、灵感、记忆）。',
  '开始前先调用 projennial_status 确认实例在线，再用 projennial_project_get（可传 path=当前工作目录）读项目简报。',
  '写操作（创建/更新任务、写灵感）只在用户明确要求时做，并把返回的 id 如实告知用户。',
  '如果提示实例未运行，不要重试；告诉用户打开 Projennial 桌面版或运行 node server/server.js --no-browser。'
].join('\n');

function send(msg) {
  try { process.stdout.write(JSON.stringify(msg) + '\n'); } catch (e) { log('写 stdout 失败：' + e); }
}
function sendResult(id, result) { send({ jsonrpc: '2.0', id: id, result: result }); }
function sendError(id, code, message, data) {
  const err = { code: code, message: message };
  if (data !== undefined) err.data = data;
  send({ jsonrpc: '2.0', id: id, error: err });
}

function toolToWire(t) {
  return { name: t.name, description: t.description, inputSchema: t.inputSchema };
}

async function handleMessage(msg) {
  if (msg.id === undefined || msg.id === null) return;

  if (msg.method === 'initialize') {
    const requested = msg.params && typeof msg.params.protocolVersion === 'string'
      ? msg.params.protocolVersion : '2024-11-05';
    return sendResult(msg.id, {
      protocolVersion: requested,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      instructions: INSTRUCTIONS
    });
  }

  if (msg.method === 'ping') return sendResult(msg.id, {});

  if (msg.method === 'tools/list') {
    return sendResult(msg.id, { tools: TOOLS.map(toolToWire) });
  }

  if (msg.method === 'tools/call') {
    const name = msg.params && msg.params.name;
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) return sendError(msg.id, -32602, '未知工具：' + String(name));
    const args = (msg.params && msg.params.arguments) || {};
    try {
      const r = await tool.run(args);
      const result = { content: [{ type: 'text', text: r.text }] };
      if (r.data !== undefined) result.structuredContent = r.data;
      return sendResult(msg.id, result);
    } catch (e) {
      if (!(e instanceof BridgeError) && !(e instanceof UserError)) log('工具异常：' + String((e && e.stack) || e));
      return sendResult(msg.id, {
        content: [{ type: 'text', text: bridgeErrorText(e) }],
        isError: true
      });
    }
  }

  return sendError(msg.id, -32601, '未实现的方法：' + String(msg.method));
}

async function handleLine(line) {
  let msg = null;
  try { msg = JSON.parse(line); } catch (e) { sendError(null, -32700, 'JSON 解析失败'); return; }
  if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') return;
  try { await handleMessage(msg); }
  catch (e) {
    if (msg.id !== undefined && msg.id !== null) sendError(msg.id, -32603, '内部错误：' + String((e && e.message) || e));
  }
}

function startStdio() {
  const stopPresence = startPresenceRegistration();
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    if (buf.length > 32 * 1024 * 1024) { buf = ''; sendError(null, -32700, '输入过大'); return; }
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) handleLine(line);
    }
  });
  process.stdin.on('end', () => {
    if (buf.trim()) handleLine(buf.trim());
    if (stopPresence) stopPresence();
  });
  process.stdin.resume();
}

if (require.main === module) {
  process.on('uncaughtException', (e) => log('uncaughtException: ' + String((e && e.stack) || e)));
  process.on('unhandledRejection', (e) => log('unhandledRejection: ' + String((e && e.stack) || e)));
  startStdio();
}

module.exports = { TOOLS, SERVER_NAME, SERVER_VERSION };
