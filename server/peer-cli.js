#!/usr/bin/env node
/**
 * peer-cli.js —— ProjectMonitor 跨机协作命令行（零依赖，降级/无 UI 入口）
 *
 * 形态：瘦客户端，与 MCP server 同一套「实例发现 → 本机 REST」约定：
 *   读 ~/.projectmonitor/instance.json（PM_INSTANCE_FILE 可覆盖）→ 找到本机常驻 PM 实例
 *   → 调 /api/peer/* 本机回环 REST。数据与写权永远只在常驻实例那一份。
 *
 * 用法（全部命令都支持 --json 输出原始 JSON）：
 *   node server/peer-cli.js status
 *   node server/peer-cli.js enable [--port N] [--name 名称]
 *   node server/peer-cli.js disable
 *   node server/peer-cli.js pair-start
 *   node server/peer-cli.js pair-join <host:port> <6位配对码>
 *   node server/peer-cli.js peers
 *   node server/peer-cli.js revoke <nodeId>
 *   node server/peer-cli.js inbox [--unread] [--peer X] [--kind K] [--limit N]
 *   node server/peer-cli.js get <eventId>
 *   node server/peer-cli.js send <peer> <文本...>
 *   node server/peer-cli.js handoff <peer> <标题> <执行说明...> [选项]
 *   node server/peer-cli.js reply <eventId> <done|blocked|failed> <摘要...> [选项]
 *   node server/peer-cli.js sync [peer]
 *   node server/peer-cli.js mcp-config [--format yaml|json]
 *
 * 未运行时给出明确指引、退出码 1；用法错误退出码 2；成功 0。
 */

'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLI_NAME = 'projectmonitor-peer-cli';
const HTTP_TIMEOUT_MS = 15000;
const HEALTH_TIMEOUT_MS = 2000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

// ---------------- 实例发现（与 server/mcp/peer-mcp.js、ZCode 连接器同一约定） ----------------

function instanceFile() {
  return process.env.PM_INSTANCE_FILE
    || path.join(os.homedir(), '.projectmonitor', 'instance.json');
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { return !!(e && e.code === 'EPERM'); }
}

function readInstance() {
  let raw;
  try { raw = fs.readFileSync(instanceFile(), 'utf8'); } catch (e) { return null; }
  let obj = null;
  try { obj = JSON.parse(raw); } catch (e) { return null; }
  if (!obj || typeof obj !== 'object'
    || !Number.isInteger(obj.pid) || obj.pid <= 0
    || !Number.isInteger(obj.port) || obj.port < 1 || obj.port > 65535) return null;
  return obj;
}

// ---------------- 本机 HTTP ----------------

function httpRequest(opts) {
  const method = (opts.method || 'GET').toUpperCase();
  const bodyBuf = opts.body === undefined ? null : Buffer.from(JSON.stringify(opts.body), 'utf8');
  const timeoutMs = opts.timeoutMs || HTTP_TIMEOUT_MS;
  return new Promise((resolve) => {
    let settled = false;
    const fin = (v) => { if (!settled) { settled = true; resolve(v); } };
    const headers = { Accept: 'application/json' };
    if (bodyBuf) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      headers['Content-Length'] = String(bodyBuf.length);
    }
    let req;
    try {
      req = http.request({ host: '127.0.0.1', port: opts.port, path: opts.path, method, headers, timeout: timeoutMs }, (res) => {
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { buf += c; if (buf.length > MAX_RESPONSE_BYTES) { try { req.destroy(); } catch (e) { } } });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(buf); } catch (e) { }
          fin({ status: res.statusCode, json });
        });
      });
    } catch (e) { return fin({ error: String((e && e.message) || e) }); }
    req.on('timeout', () => { try { req.destroy(); } catch (e) { } fin({ error: '本机请求超时（' + timeoutMs + 'ms）' }); });
    req.on('error', (e) => fin({ error: String((e && e.message) || e) }));
    if (bodyBuf) { try { req.write(bodyBuf); } catch (e) { } }
    try { req.end(); } catch (e) { }
  });
}

async function discover() {
  const rec = readInstance();
  if (!rec) return { ok: false, phase: 'no-record', detail: '未找到实例记录（' + instanceFile() + '）' };
  if (!isPidAlive(rec.pid)) {
    return { ok: false, phase: 'dead', detail: '记录指向的进程 pid ' + rec.pid + ' 已退出（残留记录待下次启动自愈）' };
  }
  const r = await httpRequest({ method: 'GET', port: rec.port, path: '/api/health', timeoutMs: HEALTH_TIMEOUT_MS });
  if (r.error || r.status !== 200 || !(r.json && r.json.ok)) {
    return { ok: false, phase: 'unhealthy', detail: r.error ? ('健康检查失败：' + r.error) : ('健康检查返回 HTTP ' + r.status) };
  }
  return { ok: true, port: rec.port, info: r.json.data };
}

/** 未运行指引（stderr） */
function printNotRunning(run) {
  const why = {
    'no-record': '本机没有正在运行的 ProjectMonitor 实例（也没有实例记录）',
    'dead': '上一次运行的 ProjectMonitor 已经退出了',
    'unhealthy': '实例进程在，但服务无响应：' + (run.detail || '')
  }[run.phase] || run.detail || '原因未知';
  err('ProjectMonitor 未运行 —— ' + why + '。');
  err('启动方式（任选其一）：');
  err('  1. 打开桌面版 ProjectMonitor（托盘常驻，推荐）；');
  err('  2. 在 ProjectMonitor 仓库执行：node server/server.js --no-browser');
  err('实例发现文件：' + instanceFile());
  err('启动后重试本命令。');
}

const out = (s) => { try { process.stdout.write(String(s) + '\n'); } catch (e) { } };
const err = (s) => { try { process.stderr.write(String(s) + '\n'); } catch (e) { } };

/**
 * 调本机 REST；返回 {ok:true,data} 或 {ok:false,error,status}。
 * 未运行时给指引（phase !== 'call'）。
 */
async function callApi(method, apiPath, body) {
  const run = await discover();
  if (!run.ok) return { ok: false, notRunning: run, error: 'ProjectMonitor 未运行' };
  const r = await httpRequest({ method, port: run.port, path: apiPath, body });
  if (r.error) return { ok: false, error: '调用本机 ProjectMonitor 失败：' + r.error };
  if (r.json && r.json.ok === true) return { ok: true, data: r.json.data === undefined ? null : r.json.data };
  let msg = (r.json && (r.json.error || r.json.msg)) || ('HTTP ' + r.status);
  if (r.status === 404) msg += '（本机 PM 可能不支持跨机协作，或尚未开启 peer；先执行 node server/peer-cli.js enable）';
  return { ok: false, error: 'ProjectMonitor 返回错误：' + msg, status: r.status };
}

/** 统一处理失败：未运行给指引；否则打印错误。返回是否已处理 */
function fail(r, exitCode) {
  if (r.notRunning) { printNotRunning(r.notRunning); process.exitCode = 1; return true; }
  err(r.error || '调用失败');
  process.exitCode = exitCode || 1;
  return true;
}

// ---------------- 参数解析 ----------------

const VALUE_FLAGS = new Set([
  'port', 'name', 'format', 'limit', 'peer', 'kind', 'project-uid', 'project-name',
  'acceptance', 'constraints', 'deliverables', 'commits', 'evidence', 'blockers', 'reply-to'
]);
const BOOL_FLAGS = new Set(['json', 'unread', 'auto-dispatch', 'help']);

function parseArgv(argv) {
  const flags = {};
  const pos = [];
  let onlyPos = false;
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (onlyPos) { pos.push(a); continue; }
    if (a === '--') { onlyPos = true; continue; }
    if (a === '-h') { flags.help = true; continue; }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (BOOL_FLAGS.has(key)) { flags[key] = true; continue; }
      if (VALUE_FLAGS.has(key)) {
        const v = argv[i + 1];
        if (v === undefined || String(v).startsWith('--')) return { error: '参数 --' + key + ' 缺少取值' };
        flags[key] = String(v); i++; continue;
      }
      return { error: '未知参数：' + a };
    }
    pos.push(a);
  }
  return { flags, pos };
}

function splitList(v) {
  if (!v) return undefined;
  const arr = String(v).split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  return arr.length ? arr : undefined;
}

function parseEvidence(v) {
  if (!v) return { value: undefined };
  try {
    const o = JSON.parse(v);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return { error: '--evidence 必须是 JSON 对象' };
    return { value: o };
  } catch (e) { return { error: '--evidence 不是合法 JSON：' + String((e && e.message) || e) }; }
}

// ---------------- 渲染工具 ----------------

function fmtPeerLine(p, idx) {
  const dot = p.online ? '●' : '○';
  const state = p.online ? '在线' : '离线';
  const bits = [dot + ' ' + (p.name || '未命名') + '（' + (p.nodeId || '?') + '）', state];
  if (p.unread) bits.push('未读 ' + p.unread);
  if (p.queued) bits.push('待发 ' + p.queued);
  if (p.lastOkAt) bits.push('最近同步 ' + p.lastOkAt);
  if (p.fingerprint) bits.push('指纹 ' + p.fingerprint);
  if (p.lastError) bits.push('最近错误 ' + p.lastError);
  return '  ' + (idx + 1) + '. ' + bits.join(' · ');
}

function msgSummary(m) {
  const p = (m && m.payload) || {};
  if (p.title) return String(p.title);
  if (p.text) return String(p.text).replace(/\s+/g, ' ').slice(0, 80);
  if (p.summary) return String(p.summary).replace(/\s+/g, ' ').slice(0, 80);
  if (p.status) return '状态 ' + p.status;
  return '(无摘要)';
}

function msgFrom(m) {
  return (m && (m.fromName || m.peerName || m.from)) || '?';
}

function msgId(m) {
  return (m && (m.id || m.eventId)) || '?';
}

/** 从 {event,promptMarkdown,read} 或裸 event 中取 event */
function unwrapEvent(data) {
  if (data && data.event && typeof data.event === 'object') return data.event;
  return data || {};
}

function printEventDetail(data) {
  const ev = unwrapEvent(data);
  out('事件：' + (ev.id || '?'));
  out('  类型：' + (ev.kind || '?') + '   时间：' + (ev.ts || '?'));
  out('  来自：' + (ev.from || '?') + '   发给：' + (ev.to || '?'));
  if (ev.project_uid) out('  项目：' + ev.project_uid);
  if (ev.thread_id) out('  线程：' + ev.thread_id);
  if (ev.reply_to) out('  回复：' + ev.reply_to);
  if (data && data.read !== undefined) out('  已读：' + (data.read ? '是' : '否'));
  if (data && data.promptMarkdown) {
    out('');
    out('—— 渲染后的交接提示词 ——');
    out(''); 
    out(String(data.promptMarkdown));
  }
  const payload = ev.payload || {};
  if (Object.keys(payload).length) {
    out('');
    out('—— payload ——');
    out(JSON.stringify(payload, null, 2));
  }
}

// ---------------- 命令实现 ----------------

async function cmdStatus(flags) {
  const r = await callApi('GET', '/api/peer/status');
  if (!r.ok) return fail(r);
  const d = r.data || {};
  if (flags.json) { out(JSON.stringify(d, null, 2)); return; }
  const node = d.node || {};
  out('ProjectMonitor 跨机协作');
  out('  开关：' + (d.enabled ? '已开启' : '已关闭'));
  if (node.nodeId) out('  本机：' + (node.name || '?') + '（' + node.nodeId + '，' + (node.platform || '?') + '）');
  if (d.port) out('  监听：0.0.0.0:' + d.port + (d.listening ? '（运行中）' : '（未监听）'));
  if (d.reason) out('  说明：' + d.reason);
  const peers = Array.isArray(d.peers) ? d.peers : [];
  out('  对端：' + peers.length + ' 个');
  peers.forEach((p, i) => out(fmtPeerLine(p, i)));
  if (!d.enabled) out('\n提示：执行 node server/peer-cli.js enable 开启跨机协作。');
  else if (!peers.length) out('\n提示：尚未配对。先在本机 pair-start 生成配对码，再到另一台电脑 pair-join；反之亦然。');
}

async function cmdEnable(flags) {
  const body = { enabled: true };
  if (flags.port !== undefined) {
    const n = parseInt(flags.port, 10);
    if (!Number.isInteger(n) || n < 0 || n > 65535) { err('--port 必须是 0~65535 的整数（0 = 系统分配）'); process.exitCode = 2; return; }
    body.port = n;
  }
  if (flags.name !== undefined) body.name = String(flags.name).trim();
  const r = await callApi('POST', '/api/peer/enable', body);
  if (!r.ok) return fail(r);
  if (flags.json) { out(JSON.stringify(r.data, null, 2)); return; }
  out('已开启跨机协作。');
  if (r.data && r.data.port) out('Peer 监听端口：' + r.data.port);
  out('下一步：node server/peer-cli.js pair-start 生成配对码，另一台电脑 pair-join。');
}

async function cmdDisable(flags) {
  const r = await callApi('POST', '/api/peer/enable', { enabled: false });
  if (!r.ok) return fail(r);
  if (flags.json) { out(JSON.stringify(r.data, null, 2)); return; }
  out('已关闭跨机协作（Peer 端口停止监听，已配对信息保留）。');
}

async function cmdPairStart(flags) {
  const r = await callApi('POST', '/api/peer/pair/start', {});
  if (!r.ok) return fail(r);
  const d = r.data || {};
  if (flags.json) { out(JSON.stringify(d, null, 2)); return; }
  const code = d.code || '?';
  const port = d.port || '';
  const idShort = String(d.nodeId || '').slice(0, 8);
  out('配对码已生成（' + (d.expiresAt ? '有效期至 ' + d.expiresAt : '默认 5 分钟有效') + '）');
  const addrs = Array.isArray(d.addresses) ? d.addresses : [];
  const lines = [];
  for (const a of addrs) {
    let host = '';
    let p = port;
    if (typeof a === 'string') {
      if (/^[^:]+:\d+$/.test(a)) { lines.push(a); continue; }
      host = a;
    } else if (a && typeof a === 'object') {
      host = a.address || a.host || a.ip || '';
      p = a.port || port;
    }
    if (host) lines.push(host + (p ? ':' + p : ''));
  }
  if (!lines.length && port) lines.push('<本机局域网 IP>:' + port);
  for (const addr of lines) out('  PM-PAIR 1 ' + addr + ' ' + code + ' ' + (idShort || '?'));
  out('');
  out('在另一台电脑执行：');
  out('  node server/peer-cli.js pair-join ' + (lines[0] || '<地址>:<端口>') + ' ' + code);
  if (d.name) out('（本机名称：' + d.name + '，配对后请核对对方指纹）');
}

async function cmdPairJoin(flags, pos) {
  const address = (pos[0] || '').trim();
  const code = (pos[1] || '').trim();
  if (!address || !code) { err('用法：pair-join <host:port> <6位配对码>'); process.exitCode = 2; return; }
  if (!/^\d{6}$/.test(code)) { err('配对码必须是 6 位数字'); process.exitCode = 2; return; }
  const r = await callApi('POST', '/api/peer/pair/join', { address, code });
  if (!r.ok) return fail(r);
  if (flags.json) { out(JSON.stringify(r.data, null, 2)); return; }
  const peer = (r.data && r.data.peer) || r.data || {};
  out('配对成功：' + (peer.name || '对端') + '（' + (peer.nodeId || '?') + '）');
  if (peer.fingerprint) out('  指纹：' + peer.fingerprint + ' —— 请与对方屏幕上显示的指纹核对一致。');
  out('现在可以收发：node server/peer-cli.js inbox');
}

async function cmdPeers(flags) {
  const st = await callApi('GET', '/api/peer/status');
  if (!st.ok) return fail(st);
  const d = st.data || {};
  const peers = Array.isArray(d.peers) ? d.peers : [];
  if (flags.json) { out(JSON.stringify(peers, null, 2)); return; }
  if (!peers.length) {
    out('尚未配对任何对端。');
    out('本机：node server/peer-cli.js pair-start 生成配对码；对端：pair-join <本机地址:端口> <码>。');
    return;
  }
  out('已配对对端 ' + peers.length + ' 个：');
  peers.forEach((p, i) => out(fmtPeerLine(p, i)));
}

async function cmdRevoke(flags, pos) {
  const nodeId = (pos[0] || '').trim();
  if (!nodeId) { err('用法：revoke <nodeId>'); process.exitCode = 2; return; }
  const r = await callApi('DELETE', '/api/peer/peers/' + encodeURIComponent(nodeId));
  if (!r.ok) return fail(r);
  if (flags.json) { out(JSON.stringify(r.data, null, 2)); return; }
  out('已撤销对端：' + nodeId + '（双方将停止同步，历史消息保留）');
}

async function cmdInbox(flags) {
  const q = [];
  if (flags.unread) q.push('unreadOnly=1');
  if (flags.peer) q.push('peer=' + encodeURIComponent(flags.peer));
  if (flags.kind) q.push('kind=' + encodeURIComponent(flags.kind));
  if (flags.limit !== undefined) {
    const n = parseInt(flags.limit, 10);
    if (!Number.isInteger(n) || n < 1 || n > 200) { err('--limit 必须是 1~200 的整数'); process.exitCode = 2; return; }
    q.push('limit=' + n);
  }
  const r = await callApi('GET', '/api/peer/inbox' + (q.length ? '?' + q.join('&') : ''));
  if (!r.ok) return fail(r);
  const d = r.data || {};
  const messages = Array.isArray(d.messages) ? d.messages : (Array.isArray(d) ? d : []);
  if (flags.json) { out(JSON.stringify(d, null, 2)); return; }
  if (!messages.length) { out(flags.unread ? '没有未读消息。' : '收件箱为空。'); return; }
  out('收件箱 ' + messages.length + ' 条' + (d.unread !== undefined ? '（未读 ' + d.unread + '）' : '') + '：');
  for (const m of messages) {
    const unread = m && (m.read === false || m.unread === true);
    out((unread ? '● ' : '  ') + (m.ts || m.createdAt || '?') + '  [' + (m.kind || '?') + ']  ' + msgFrom(m) + '  ' + msgSummary(m));
    out('    id=' + msgId(m) + '  （node server/peer-cli.js get ' + msgId(m) + ' 看全文）');
  }
}

async function cmdGet(flags, pos) {
  const eventId = (pos[0] || '').trim();
  if (!eventId) { err('用法：get <eventId>'); process.exitCode = 2; return; }
  const r = await callApi('GET', '/api/peer/messages/' + encodeURIComponent(eventId));
  if (!r.ok) return fail(r);
  if (flags.json) { out(JSON.stringify(r.data, null, 2)); return; }
  printEventDetail(r.data);
}

async function cmdSend(flags, pos) {
  const peer = (pos[0] || '').trim();
  const text = pos.slice(1).join(' ').trim();
  if (!peer || !text) { err('用法：send <peer> <文本...>'); process.exitCode = 2; return; }
  const body = { peer, text };
  if (flags['project-uid']) body.projectUid = flags['project-uid'];
  if (flags['reply-to']) body.replyTo = flags['reply-to'];
  const r = await callApi('POST', '/api/peer/messages', body);
  if (!r.ok) return fail(r);
  if (flags.json) { out(JSON.stringify(r.data, null, 2)); return; }
  const d = r.data || {};
  out('消息已入队：' + ((d.event && d.event.id) || d.id || '?'));
  if (d.queued || d.pending) out('对端暂时离线，已写入本机 outbox，恢复后自动补发。');
  else out('已写入本机 outbox，PeerLink 会自动同步。');
}

async function cmdHandoff(flags, pos) {
  const peer = (pos[0] || '').trim();
  const title = (pos[1] || '').trim();
  const instructions = pos.slice(2).join(' ').trim();
  if (!peer || !title || !instructions) {
    err('用法：handoff <peer> <标题> <执行说明...> [--project-uid X] [--project-name X] [--acceptance a,b] [--constraints a,b] [--deliverables a,b] [--auto-dispatch]');
    process.exitCode = 2; return;
  }
  const body = { peer, title, instructions };
  if (flags['project-uid']) body.projectUid = flags['project-uid'];
  if (flags['project-name']) body.projectName = flags['project-name'];
  for (const key of ['acceptance', 'constraints', 'deliverables']) {
    const arr = splitList(flags[key]);
    if (arr) body[key] = arr;
  }
  if (flags['auto-dispatch']) body.autoDispatch = true;
  const r = await callApi('POST', '/api/peer/handoff', body);
  if (!r.ok) return fail(r);
  if (flags.json) { out(JSON.stringify(r.data, null, 2)); return; }
  const d = r.data || {};
  out('交接已创建：' + ((d.event && d.event.id) || d.id || '?'));
  if (d.promptPreview) {
    out('');
    out('—— 对端将看到的提示词预览 ——');
    out(String(d.promptPreview));
  } else {
    out('对端 Agent 会读到完整交接包；执行完成后会收到 handoff.result 回执。');
  }
}

async function cmdReply(flags, pos) {
  const eventId = (pos[0] || '').trim();
  const status = (pos[1] || '').trim();
  const summary = pos.slice(2).join(' ').trim();
  if (!eventId || !status || !summary) {
    err('用法：reply <eventId> <done|blocked|failed> <摘要...> [--commits a,b] [--evidence JSON] [--blockers a,b]');
    process.exitCode = 2; return;
  }
  if (!['done', 'blocked', 'failed'].includes(status)) { err('状态必须是 done / blocked / failed'); process.exitCode = 2; return; }
  const body = { status, summary };
  const commits = splitList(flags.commits);
  if (commits) body.commits = commits;
  const blockers = splitList(flags.blockers);
  if (blockers) body.blockers = blockers;
  const ev = parseEvidence(flags.evidence);
  if (ev.error) { err(ev.error); process.exitCode = 2; return; }
  if (ev.value) body.evidence = ev.value;
  const r = await callApi('POST', '/api/peer/handoff/' + encodeURIComponent(eventId) + '/reply', body);
  if (!r.ok) return fail(r);
  if (flags.json) { out(JSON.stringify(r.data, null, 2)); return; }
  const d = r.data || {};
  out('回执已入队：' + ((d.event && d.event.id) || d.id || '?') + '（status=' + status + '）');
}

async function cmdSync(flags, pos) {
  const peer = (pos[0] || flags.peer || '').trim();
  const body = peer ? { peer } : {};
  const r = await callApi('POST', '/api/peer/sync', body);
  if (!r.ok) return fail(r);
  if (flags.json) { out(JSON.stringify(r.data, null, 2)); return; }
  out('同步完成。');
  if (r.data && typeof r.data === 'object') {
    out(JSON.stringify(r.data, null, 2));
  }
}

function yamlQuote(s) {
  const t = String(s);
  // 首字符避开 YAML 保留指示符（@、*、&、! 等），否则必须加引号
  if (/^[A-Za-z0-9_].*$/.test(t) && /^[A-Za-z0-9_./@-]+$/.test(t)) return t;
  return JSON.stringify(t);
}

/** 路径是否是可读的普通文件（桌面实例可能返回 asar 内路径，外部 node 无法直接执行） */
function isUsableServerPath(p) {
  try { return fs.statSync(String(p || '')).isFile(); } catch (e) { return false; }
}

/** 是否看起来是 node 可执行文件（排除桌面版 PM 的 Electron 主程序路径） */
function looksLikeNode(p) {
  return /(^|[\\/])node(\.exe)?$/i.test(String(p || ''));
}

/**
 * 组装 MCP 配置。优先用运行中 PM 的 mcpConfig()，但做两层兜底：
 *   - serverPath 不可读（例如桌面版返回的是 asar 内路径）→ 用本 CLI 所在仓库的 server/mcp/peer-mcp.js；
 *   - nodePath 不是 node（桌面版 PM 的 process.execPath 是 Electron 主程序）→ 用本 CLI 的 node 绝对路径。
 * 这样无论 PM 是 CLI 实例还是桌面版实例，生成的配置都能被 DSH 直接拉起。
 */
function buildMcpConfig(data) {
  const localServerPath = path.resolve(__dirname, 'mcp', 'peer-mcp.js');
  const localNodePath = process.execPath;
  const rmServer = data && isUsableServerPath(data.serverPath) ? data.serverPath : localServerPath;
  let nodePath;
  if (data && looksLikeNode(data.nodePath)) nodePath = data.nodePath;
  else if (localNodePath && looksLikeNode(localNodePath)) nodePath = localNodePath;
  else nodePath = (data && data.nodePath) || localNodePath || 'node';
  const serverPath = rmServer;
  const instancePath = (data && data.instanceFile) || instanceFile();
  const entry = {
    id: 'mcp-projectmonitor-peer',
    name: '@deepseek-ai/dsh-mcp-client',
    config: {
      serverName: 'projectmonitor',
      transport: 'stdio',
      command: nodePath,
      args: [serverPath],
      env: { PM_INSTANCE_FILE: instancePath },
      toolCallTimeoutMs: 30000
    }
  };
  return { serverPath, instanceFile: instancePath, nodePath, entry, localFallback: !!data && (rmServer !== data.serverPath || nodePath !== data.nodePath) };
}

function renderMcpYaml(cfg) {
  const c = cfg.entry.config;
  const lines = [
    '# ProjectMonitor 跨机协作 MCP（projectmonitor-peer）',
    '# 把下面条目追加到 DSH profile 的 cordis.patch.yml 顶层数组末尾：',
    '#   ~/.dsh/profiles/web/cordis.patch.yml（desktop 版为 ~/.dsh/profiles/desktop/cordis.patch.yml）',
    '# 然后重启 dsh。工具会以 mcp__projectmonitor__pm_peer_status 等名字出现。',
    '- insert:',
    '    - id: ' + yamlQuote(cfg.entry.id),
    '      name: ' + yamlQuote(cfg.entry.name),
    '      config:',
    '        serverName: ' + yamlQuote(c.serverName),
    '        transport: stdio',
    '        command: ' + yamlQuote(c.command),
    '        args:',
    '          - ' + yamlQuote(c.args[0]),
    '        env:',
    '          PM_INSTANCE_FILE: ' + yamlQuote(c.env.PM_INSTANCE_FILE),
    '        toolCallTimeoutMs: ' + c.toolCallTimeoutMs
  ];
  return lines.join('\n');
}

async function cmdMcpConfig(flags) {
  const format = (flags.format || 'yaml').toLowerCase();
  if (!['yaml', 'json'].includes(format)) { err('--format 只支持 yaml 或 json'); process.exitCode = 2; return; }
  // 优先问运行中的 PM（拿到它真实的 serverPath/instanceFile/nodePath）；未运行则本地推导，
  // 这仍是有用的 —— 配置可以先写好，PM 启动后 DSH 重连即可。
  let data = null;
  const r = await callApi('GET', '/api/peer/mcp-config');
  if (r.ok) data = r.data;
  else if (!r.notRunning) err('（未能从 PM 读取 mcp-config：' + (r.error || '未知错误') + '，改用本地路径生成）');
  else err('（PM 未运行，使用本地路径生成配置；启动 PM 后可用 node server/peer-cli.js mcp-config 复核）');
  const cfg = buildMcpConfig(data);
  if (cfg.localFallback) {
    err('（运行中的 PM 返回的 server/node 路径不可直接用于外部 node（可能是桌面版实例），已改用本 CLI 所在仓库的路径）');
  }
  if (!fs.existsSync(cfg.serverPath)) {
    err('警告：找不到 MCP server 文件：' + cfg.serverPath);
  }
  if (format === 'json') {
    out(JSON.stringify([{ insert: [cfg.entry] }], null, 2));
    return;
  }
  out(renderMcpYaml(cfg));
}

// ---------------- 用法 ----------------

function usage() {
  const lines = [
    'ProjectMonitor 跨机协作 CLI（projectmonitor-peer-cli）',
    '',
    '用法：node server/peer-cli.js <命令> [参数] [--json]',
    '',
    '命令：',
    '  status                         查看开关/本机节点/对端在线与未读',
    '  enable [--port N] [--name 名]   开启跨机协作（0 = 系统分配端口）',
    '  disable                        关闭跨机协作（保留配对信息）',
    '  pair-start                     生成 6 位配对码和 PM-PAIR 配对串',
    '  pair-join <host:port> <code>   用对方的配对串加入配对',
    '  peers                          列出已配对对端',
    '  revoke <nodeId>                撤销某个对端',
    '  inbox [--unread] [--peer X] [--kind K] [--limit N]',
    '                                 查看跨机收件箱',
    '  get <eventId>                  读取单条消息全文（含渲染后的交接提示词）',
    '  send <peer> <文本...>          发 note 消息',
    '  handoff <peer> <标题> <说明...> 创建交接请求',
    '        可选：--project-uid X --project-name X --acceptance a,b',
    '              --constraints a,b --deliverables a,b --auto-dispatch',
    '  reply <eventId> <status> <摘要...>',
    '        可选：--commits a,b --evidence \'{"tests":"passed"}\' --blockers a,b',
    '  sync [peer]                    立即同步（不传 peer = 全部）',
    '  mcp-config [--format yaml|json] 输出 DSH cordis.patch.yml 接入片段',
    '',
    '通用：--json 输出原始 JSON（脚本/Agent 用）；--help 显示本帮助。',
    '实例发现：PM_INSTANCE_FILE 或 ~/.projectmonitor/instance.json（PM 必须是桌面版/CLI 常驻实例）。'
  ];
  out(lines.join('\n'));
}

// ---------------- 入口 ----------------

async function main(argv) {
  const parsed = parseArgv(argv);
  if (parsed.error) { err(parsed.error); usage(); process.exitCode = 2; return; }
  const { flags, pos } = parsed;
  const cmd = (pos.shift() || '').trim();
  if (!cmd || flags.help || cmd === 'help') { usage(); return; }

  switch (cmd) {
    case 'status': return cmdStatus(flags);
    case 'enable': return cmdEnable(flags);
    case 'disable': return cmdDisable(flags);
    case 'pair-start': return cmdPairStart(flags);
    case 'pair-join': return cmdPairJoin(flags, pos);
    case 'peers': return cmdPeers(flags);
    case 'revoke': return cmdRevoke(flags, pos);
    case 'inbox': return cmdInbox(flags);
    case 'get': return cmdGet(flags, pos);
    case 'send': return cmdSend(flags, pos);
    case 'handoff': return cmdHandoff(flags, pos);
    case 'reply': return cmdReply(flags, pos);
    case 'sync': return cmdSync(flags, pos);
    case 'mcp-config': return cmdMcpConfig(flags);
    default:
      err('未知命令：' + cmd);
      usage();
      process.exitCode = 2;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => {
    err('执行失败：' + String((e && e.message) || e));
    process.exitCode = 1;
  });
}

module.exports = { main, buildMcpConfig, renderMcpYaml, instanceFile, discover };
