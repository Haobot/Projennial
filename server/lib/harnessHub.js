/**
 * harnessHub.js —— 已连接 Harness 工具的注册表、配置解析与插件任务队列。
 *
 * 「已连接」有两条来源：
 *   1. 本机已安装、可被探测到的 AI 编码 CLI（harness.js detectAll）；
 *   2. 宿主里的年轮插件通过 POST /api/harness/connect 注册的连接（带心跳）。
 *
 * 插件执行采用「拉取任务」协议，不要求本机安装对应的 agent CLI：
 *   - 客户端在 /api/tasks/:id/dispatch 指定（或默认）某个 Harness；
 *   - 服务端把任务挂到该 Harness 的待执行队列；
 *   - 插件轮询 GET /api/harness/jobs/next，执行后 POST /api/harness/jobs/:id/complete 回执。
 *
 * 连接与任务都只保存在内存中：连接由插件心跳续期，任务在完成后立即清理。
 */

'use strict';

const { HARNESS_DEFS } = require('./harness');

const CONNECTION_TTL_MS = 90 * 1000;
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

const connections = new Map(); // key -> { id, name, plugin, version, pid, capabilities, lastSeen, startedAt }
const jobs = new Map();        // id -> { id, harness, payload, status, createdAt, startedAt, resolve, timer }
let jobSeq = 0;

function knownIds() {
  return new Set(HARNESS_DEFS.map((d) => d.id));
}

function cleanId(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return ID_RE.test(s) ? s : '';
}

function cleanCapabilities(input) {
  const c = input && typeof input === 'object' ? input : {};
  return {
    execute: !!c.execute,
    mode: String(c.mode || (c.execute ? 'poll' : '')).slice(0, 40),
    context: c.context === undefined ? true : !!c.context
  };
}

/** 清掉超时未续期的插件连接。 */
function pruneConnections(now) {
  const t = now || Date.now();
  for (const [key, rec] of connections) {
    if (t - rec.lastSeen > CONNECTION_TTL_MS) connections.delete(key);
  }
}

function publicConnection(rec) {
  return {
    id: rec.id,
    name: rec.name || '',
    plugin: rec.plugin || '',
    version: rec.version || '',
    pid: rec.pid || 0,
    capabilities: Object.assign({}, rec.capabilities || {}),
    connected: true,
    lastSeen: rec.lastSeen,
    startedAt: rec.startedAt
  };
}

/** 插件注册 / 心跳：同一 (id, pid) 覆盖更新。 */
function registerConnection(body) {
  const b = body && typeof body === 'object' ? body : {};
  const id = cleanId(b.id || b.harness);
  if (!id) throw new Error('Harness id 不合法');
  const now = Date.now();
  pruneConnections(now);
  const pid = Number.isInteger(Number(b.pid)) && Number(b.pid) >= 0 ? Number(b.pid) : 0;
  const key = id + ':' + pid;
  const prev = connections.get(key);
  const rec = {
    id,
    name: String(b.name || (prev && prev.name) || id).slice(0, 80),
    plugin: String(b.plugin || (prev && prev.plugin) || '').slice(0, 80),
    version: String(b.version || (prev && prev.version) || '').slice(0, 40),
    pid,
    capabilities: cleanCapabilities(b.capabilities || (prev && prev.capabilities)),
    startedAt: (prev && prev.startedAt) || now,
    lastSeen: now
  };
  connections.set(key, rec);
  return publicConnection(rec);
}

function disconnectConnection(body) {
  const b = body && typeof body === 'object' ? body : {};
  const id = cleanId(b.id || b.harness);
  if (!id) return 0;
  const hasPid = b.pid !== undefined && b.pid !== null && b.pid !== '';
  const pid = hasPid ? Number(b.pid) : null;
  let removed = 0;
  for (const [key, rec] of connections) {
    if (rec.id !== id) continue;
    if (hasPid && rec.pid !== pid) continue;
    connections.delete(key);
    removed++;
  }
  return removed;
}

function listConnections() {
  pruneConnections();
  return Array.from(connections.values()).map(publicConnection);
}

function connectionsFor(id) {
  return listConnections().filter((c) => c.id === id);
}

/** 汇总某个 Harness 的插件连接信息（供 /api/harness 展示）。 */
function pluginSummary(id) {
  const list = connectionsFor(id);
  if (!list.length) return null;
  const first = list[0];
  return {
    connected: true,
    displayName: first.name || '',
    name: first.plugin || first.name || 'Projennial 插件',
    version: first.version || '',
    count: list.length,
    execute: list.some((c) => !!(c.capabilities && c.capabilities.execute)),
    mode: (list.find((c) => c.capabilities && c.capabilities.execute) || {}).capabilities
      ? (list.find((c) => c.capabilities && c.capabilities.execute).capabilities.mode || '')
      : '',
    pid: first.pid || 0,
    lastSeen: Math.max.apply(null, list.map((c) => c.lastSeen || 0))
  };
}

function pluginConnected(id) {
  return connectionsFor(id).length > 0;
}

function pluginExecutable(id) {
  return connectionsFor(id).some((c) => !!(c.capabilities && c.capabilities.execute));
}

// ---------------- 设置解析 -------------

/** 读取持久化配置：{ default: harnessId, tools: { [id]: { enabled, cmd } } }。 */
function readConfig(settings) {
  const s = settings && typeof settings === 'object' ? settings : {};
  const out = { default: cleanId(s.harness_default), tools: {} };
  let parsed = null;
  try { parsed = JSON.parse(String(s.harness_config || '')); } catch (e) { parsed = null; }
  const rawTools = parsed && typeof parsed === 'object' && parsed.tools && typeof parsed.tools === 'object' ? parsed.tools : {};
  for (const [rawId, raw] of Object.entries(rawTools)) {
    const id = cleanId(rawId);
    if (!id || !raw || typeof raw !== 'object') continue;
    const tool = {};
    if (raw.enabled !== undefined) tool.enabled = raw.enabled !== false && raw.enabled !== '0' && raw.enabled !== 'false';
    if (raw.cmd !== undefined) tool.cmd = String(raw.cmd || '').trim().slice(0, 2000);
    out.tools[id] = tool;
  }
  return out;
}

/** 把 patch 合并到现有配置，返回规范化配置与需要保存的设置字段。 */
function applyConfigPatch(settings, patch) {
  const b = patch && typeof patch === 'object' ? patch : {};
  const cur = readConfig(settings);
  const def = Object.prototype.hasOwnProperty.call(b, 'default') ? cleanId(b.default) : cur.default;
  const tools = Object.assign({}, cur.tools);
  if (b.tools && typeof b.tools === 'object') {
    for (const [rawId, raw] of Object.entries(b.tools)) {
      const id = cleanId(rawId);
      if (!id || !raw || typeof raw !== 'object') continue;
      const next = Object.assign({}, tools[id] || {});
      if (raw.enabled !== undefined) next.enabled = raw.enabled !== false && raw.enabled !== '0' && raw.enabled !== 'false';
      if (raw.cmd !== undefined) next.cmd = String(raw.cmd || '').trim().slice(0, 2000);
      tools[id] = next;
    }
  }
  return {
    config: { default: def, tools },
    settingsPatch: {
      harness_default: def,
      harness_config: JSON.stringify({ tools })
    }
  };
}

// ---------------- 插件执行任务队列 ----------------

function cleanPayload(input) {
  const p = input && typeof input === 'object' ? input : {};
  return {
    prompt: String(p.prompt == null ? '' : p.prompt),
    cwd: String(p.cwd == null ? '' : p.cwd),
    taskId: String(p.taskId == null ? '' : p.taskId),
    taskTitle: String(p.taskTitle == null ? '' : p.taskTitle).slice(0, 240),
    projectName: String(p.projectName == null ? '' : p.projectName).slice(0, 240),
    sessionId: String(p.sessionId == null ? '' : p.sessionId),
    style: String(p.style == null ? '' : p.style)
  };
}

function pruneJobs() {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.status === 'done' && now - job.createdAt > 5 * 60 * 1000) {
      if (job.timer) clearTimeout(job.timer);
      jobs.delete(id);
    }
  }
}

/**
 * 给插件型 Harness 排一个执行任务。
 * 返回 { id, promise }：promise 在插件 complete 或 waitJob 超时后由调用方处理。
 */
function enqueueJob(harnessId, payload) {
  pruneJobs();
  const id = 'hjob-' + Date.now().toString(36) + '-' + (++jobSeq).toString(36);
  let resolvePromise;
  const promise = new Promise((resolve) => { resolvePromise = resolve; });
  const job = {
    id,
    harness: cleanId(harnessId),
    payload: cleanPayload(payload),
    status: 'pending',
    createdAt: Date.now(),
    startedAt: 0,
    resolve: resolvePromise,
    timer: null
  };
  jobs.set(id, job);
  return { id, promise };
}

/** 取出该 Harness 最早的一条待执行任务并标记 running；没有则返回 null。 */
function nextJob(harnessId) {
  const id = cleanId(harnessId);
  if (!id) return null;
  const list = Array.from(jobs.values())
    .filter((j) => j.harness === id && j.status === 'pending')
    .sort((a, b) => a.createdAt - b.createdAt);
  const job = list[0];
  if (!job) return null;
  job.status = 'running';
  job.startedAt = Date.now();
  return { id: job.id, harness: job.harness, createdAt: job.createdAt, payload: Object.assign({}, job.payload) };
}

/** 插件回执执行结果；未知任务返回 false。 */
function completeJob(jobId, result) {
  const job = jobs.get(String(jobId || ''));
  if (!job) return false;
  const r = result && typeof result === 'object' ? result : {};
  const out = {
    ok: !!r.ok,
    output: String(r.output == null ? '' : r.output),
    error: String(r.error == null ? '' : r.error),
    sessionId: String(r.sessionId == null ? '' : r.sessionId),
    workspaceId: String(r.workspaceId == null ? '' : r.workspaceId),
    workspacePath: String(r.workspacePath == null ? '' : r.workspacePath),
    workspaceTitle: String(r.workspaceTitle == null ? '' : r.workspaceTitle),
    reusedSession: !!r.reusedSession,
    alreadyRunning: !!r.alreadyRunning
  };
  job.status = 'done';
  if (job.timer) clearTimeout(job.timer);
  job.resolve(out);
  // 保留一小会儿便于重复 complete 幂等，之后由 pruneJobs 清理
  return true;
}

/** 等待插件回执；ms 内未完成返回 null（任务保留，调用方可 cancelJob）。 */
function waitJob(job, ms) {
  if (!job || !job.promise) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; resolve(null); } }, Math.max(1, ms || 5000));
    if (timer.unref) timer.unref();
    job.promise.then((r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    }, () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, output: '', error: '插件执行失败', sessionId: '' });
    });
  });
}

function cancelJob(jobId) {
  const job = jobs.get(String(jobId || ''));
  if (!job) return false;
  job.status = 'done';
  if (job.timer) clearTimeout(job.timer);
  jobs.delete(job.id);
  return true;
}

function pendingJobCount() {
  pruneJobs();
  let n = 0;
  for (const job of jobs.values()) if (job.status === 'pending') n++;
  return n;
}

/** 测试用：清空所有连接与任务。 */
function resetForTests() {
  for (const job of jobs.values()) if (job.timer) clearTimeout(job.timer);
  jobs.clear();
  connections.clear();
  jobSeq = 0;
}

module.exports = {
  CONNECTION_TTL_MS,
  cleanId,
  knownIds,
  registerConnection,
  disconnectConnection,
  listConnections,
  connectionsFor,
  pluginSummary,
  pluginConnected,
  pluginExecutable,
  readConfig,
  applyConfigPatch,
  enqueueJob,
  nextJob,
  completeJob,
  waitJob,
  cancelJob,
  pendingJobCount,
  resetForTests
};
