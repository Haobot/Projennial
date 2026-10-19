#!/usr/bin/env node
'use strict';
/**
 * peer-test.js —— 跨机协作（LAN Peer）MVP 端到端测试
 *
 * 覆盖：配对、发消息、收件箱/已读、HMAC 鉴权与防重放、离线排队与重启补发、
 *       本机 REST 状态、MCP stdio 发现与工具调用。
 * 纯 Node 内置模块；两个 createServer 实例同进程 + 临时 baseDir + 临时 identity/peers 文件。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { createServer } = require('../server/server');

let passed = 0;
const failures = [];

function ok(name, cond, extra) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failures.push(name + (extra ? ' :: ' + extra : '')); console.log('FAIL  ' + name + (extra ? ' :: ' + extra : '')); }
}
async function check(name, fn) {
  try { const v = await fn(); ok(name, v === undefined ? true : !!v); }
  catch (e) { failures.push(name + ' :: ' + String((e && e.message) || e)); console.log('FAIL  ' + name + ' :: ' + String((e && e.message) || e)); }
}
function tmpDir(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
async function req(base, method, p, body, headers) {
  const opts = { method, headers: Object.assign({}, headers || {}) };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const r = await fetch(base + p, opts);
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = { raw: text }; }
  return { status: r.status, body: data, text: text };
}
async function waitFor(fn, timeoutMs, intervalMs) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > (timeoutMs || 20000)) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, intervalMs || 200));
  }
}
function findEventId(x) {
  if (typeof x === 'string' && x.indexOf('evt_') === 0) return x;
  if (Array.isArray(x)) { for (const y of x) { const h = findEventId(y); if (h) return h; } }
  if (x && typeof x === 'object') { for (const k of Object.keys(x)) { const h = findEventId(x[k]); if (h) return h; } }
  return '';
}
function findAllEventIds(x, acc) {
  const out = acc || [];
  if (typeof x === 'string') { if (x.indexOf('evt_') === 0) out.push(x); return out; }
  if (Array.isArray(x)) { for (const y of x) findAllEventIds(y, out); return out; }
  if (x && typeof x === 'object') { for (const k of Object.keys(x)) findAllEventIds(x[k], out); }
  return out;
}
function countOccurrences(hay, needle) {
  let n = 0; let i = 0;
  for (;;) { const p = hay.indexOf(needle, i); if (p < 0) break; n++; i = p + needle.length; }
  return n;
}

async function startInstance(dir, tag) {
  const inst = await createServer({
    port: 0,
    baseDir: dir,
    noBrowser: true,
    quiet: true,
    registerInstance: true,
    peerIdentityFile: path.join(dir, 'identity.json'),
    peerPeersFile: path.join(dir, 'peers.json')
  });
  const peersFile = path.join(dir, 'peers.json');
  let nodeId = '';
  try { nodeId = JSON.parse(fs.readFileSync(path.join(dir, 'identity.json'), 'utf8')).nodeId || ''; } catch (e) { }
  return { dir: dir, inst: inst, url: inst.url, peersFile: peersFile, nodeId: nodeId, tag: tag };
}
function peerSecret(peersFile, peerNodeId) {
  const obj = JSON.parse(fs.readFileSync(peersFile, 'utf8'));
  const p = (obj.peers || []).find((x) => x.nodeId === peerNodeId);
  return p ? p.secret : '';
}
function signedHeaders(secretB64, auth, opts) {
  const nonce = crypto.randomBytes(8).toString('hex');
  const signature = auth.signRequest(secretB64, {
    method: opts.method,
    pathWithQuery: opts.pathWithQuery,
    fromNodeId: opts.fromNodeId,
    toNodeId: opts.toNodeId,
    ts: opts.ts,
    nonce: nonce,
    bodyBuf: Buffer.alloc(0)
  });
  return {
    'X-PM-From': opts.fromNodeId,
    'X-PM-Timestamp': String(opts.ts),
    'X-PM-Nonce': nonce,
    'X-PM-Signature': signature
  };
}

async function main() {
  // 两个实例同进程：用临时 PM_INSTANCE_FILE，避免污染真实 ~/.projectmonitor/instance.json
  process.env.PM_INSTANCE_FILE = path.join(tmpDir('pm-peer-inst-'), 'instance.json');
  const A = await startInstance(tmpDir('pm-peer-A-'), 'A');
  const B = await startInstance(tmpDir('pm-peer-B-'), 'B');
  const aPeerPort = await getFreePort();
  const bPeerPort = await getFreePort();
  const auth = require('../server/lib/peer/auth');

  await check('A 健康检查', async () => (await req(A.url, 'GET', '/api/health')).body.ok === true);
  await check('B 健康检查', async () => (await req(B.url, 'GET', '/api/health')).body.ok === true);

  await check('A 启用协作（peer 端口 ' + aPeerPort + '）', async () => {
    const r = await req(A.url, 'POST', '/api/peer/enable', { enabled: true, port: aPeerPort });
    const s = await req(A.url, 'GET', '/api/peer/status');
    return r.body.ok === true && s.body.ok === true && s.body.data.listening === true && s.body.data.port === aPeerPort;
  });
  await check('B 启用协作（peer 端口 ' + bPeerPort + '）', async () => {
    const r = await req(B.url, 'POST', '/api/peer/enable', { enabled: true, port: bPeerPort });
    const s = await req(B.url, 'GET', '/api/peer/status');
    return r.body.ok === true && s.body.ok === true && s.body.data.listening === true && s.body.data.port === bPeerPort;
  });

  let code = '';
  await check('A 生成配对码', async () => {
    const r = await req(A.url, 'POST', '/api/peer/pair/start', {});
    code = r.body && r.body.data && r.body.data.code;
    return r.body.ok === true && typeof code === 'string' && code.length === 6;
  });
  await check('B 加入配对', async () => {
    const r = await req(B.url, 'POST', '/api/peer/pair/join', { address: '127.0.0.1:' + aPeerPort, code: code });
    return r.body.ok === true;
  });

  let aNodeId = '';
  let bNodeId = '';
  await check('双端 peer 列表各 1 条且 nodeId 对齐', async () => {
    await waitFor(async () => {
      const sa = await req(A.url, 'GET', '/api/peer/status');
      const sb = await req(B.url, 'GET', '/api/peer/status');
      aNodeId = sa.body.data.node.nodeId;
      bNodeId = sb.body.data.node.nodeId;
      return sa.body.data.peers.length === 1 && sb.body.data.peers.length === 1
        && sa.body.data.peers[0].nodeId === bNodeId && sb.body.data.peers[0].nodeId === aNodeId;
    }, 10000);
    return true;
  });

  await check('配对后 identity/peers 文件落盘', () => {
    const a = JSON.parse(fs.readFileSync(A.peersFile, 'utf8'));
    const b = JSON.parse(fs.readFileSync(B.peersFile, 'utf8'));
    const pa = a.peers.find((x) => x.nodeId === bNodeId);
    const pb = b.peers.find((x) => x.nodeId === aNodeId);
    return pa && pb && typeof pa.secret === 'string' && pa.secret.length > 20 && pa.fingerprint && pa.fingerprint === pb.fingerprint;
  });

  await check('A→B 发送 note 并送达', async () => {
    const r = await req(A.url, 'POST', '/api/peer/messages', { peer: bNodeId, text: 'hello-from-A-001' });
    const ev = r.body && r.body.data;
    const id = findEventId(ev);
    await waitFor(async () => {
      const inbox = await req(B.url, 'GET', '/api/peer/inbox');
      const msgs = (inbox.body.data && inbox.body.data.messages) || [];
      return msgs.filter((m) => String(m.preview || '').indexOf('hello-from-A-001') >= 0).length === 1;
    }, 15000);
    await waitFor(async () => {
      const st = await req(A.url, 'GET', '/api/peer/status');
      const p = st.body.data.peers[0];
      return p && p.queued === 0;
    }, 15000);
    return !!id;
  });

  await check('B 收件箱未读 → 标记已读', async () => {
    const inbox = await req(B.url, 'GET', '/api/peer/inbox?unreadOnly=1');
    const msgs = (inbox.body.data && inbox.body.data.messages) || [];
    const id = (msgs[0] && msgs[0].eventId) || findEventId(inbox.body.data);
    if (!id) return false;
    const rr = await req(B.url, 'POST', '/api/peer/messages/' + id + '/read', {});
    const again = await req(B.url, 'GET', '/api/peer/inbox?unreadOnly=1');
    return rr.body.ok === true && !JSON.stringify(again.body).includes('hello-from-A-001');
  });

  let offlineNoteIds = [];
  await check('B 离线时 A 连发 2 条进入队列', async () => {
    await B.inst.close();
    for (const t of ['offline-note-1', 'offline-note-2']) {
      const r = await req(A.url, 'POST', '/api/peer/messages', { peer: bNodeId, text: t });
      if (!r.body.ok) return false;
      offlineNoteIds.push(findEventId(r.body.data));
    }
    await waitFor(async () => {
      const st = await req(A.url, 'GET', '/api/peer/status');
      const p = st.body.data.peers[0];
      return p && p.queued >= 2;
    }, 10000);
    return true;
  });

  await check('B 重启后 2 条全部补发且不重复', async () => {
    const B2 = await startInstance(B.dir, 'B2');
    await waitFor(async () => {
      const st = await req(B2.url, 'GET', '/api/peer/status');
      return st.body.ok === true && st.body.data.listening === true;
    }, 15000);
    await waitFor(async () => {
      const inbox = await req(B2.url, 'GET', '/api/peer/inbox');
      const msgs = (inbox.body.data && inbox.body.data.messages) || [];
      const c = (t) => msgs.filter((m) => String(m.preview || '').indexOf(t) >= 0).length;
      return c('offline-note-1') === 1 && c('offline-note-2') === 1;
    }, 40000);
    await waitFor(async () => {
      const st = await req(A.url, 'GET', '/api/peer/status');
      const p = st.body.data.peers[0];
      return p && p.queued === 0;
    }, 20000);
    B.inst = B2.inst; B.url = B2.url; B.nodeId = B2.nodeId;
    return true;
  });

  await check('Peer 端口只暴露 /peer/v1/*', async () => {
    const r = await req('http://127.0.0.1:' + bPeerPort, 'GET', '/api/health');
    return r.status === 404;
  });
  await check('无签名请求被拒 401', async () => {
    const r = await req('http://127.0.0.1:' + bPeerPort, 'GET', '/peer/v1/ping');
    return r.status === 401;
  });
  await check('合法 HMAC ping 通过 / 重放被拒', async () => {
    const secret = peerSecret(A.peersFile, bNodeId);
    if (!secret) return false;
    const ts = Date.now();
    const headers = signedHeaders(secret, auth, {
      method: 'GET', pathWithQuery: '/peer/v1/ping', fromNodeId: aNodeId, toNodeId: bNodeId, ts: ts
    });
    const r1 = await req('http://127.0.0.1:' + bPeerPort, 'GET', '/peer/v1/ping', undefined, headers);
    const r2 = await req('http://127.0.0.1:' + bPeerPort, 'GET', '/peer/v1/ping', undefined, headers);
    return r1.status === 200 && r2.status === 401;
  });
  await check('篡改签名被拒 401', async () => {
    const secret = peerSecret(A.peersFile, bNodeId);
    const ts = Date.now();
    const headers = signedHeaders(secret, auth, {
      method: 'GET', pathWithQuery: '/peer/v1/ping', fromNodeId: aNodeId, toNodeId: bNodeId, ts: ts
    });
    headers['X-PM-Signature'] = headers['X-PM-Signature'].slice(0, -2) + 'ff';
    const r = await req('http://127.0.0.1:' + bPeerPort, 'GET', '/peer/v1/ping', undefined, headers);
    return r.status === 401;
  });
  await check('过期时间戳被拒 401', async () => {
    const secret = peerSecret(A.peersFile, bNodeId);
    const headers = signedHeaders(secret, auth, {
      method: 'GET', pathWithQuery: '/peer/v1/ping', fromNodeId: aNodeId, toNodeId: bNodeId, ts: Date.now() - 10 * 60 * 1000
    });
    const r = await req('http://127.0.0.1:' + bPeerPort, 'GET', '/peer/v1/ping', undefined, headers);
    return r.status === 401;
  });

  await check('A 重启后 peer 关系保留', async () => {
    await A.inst.close();
    const A2 = await startInstance(A.dir, 'A2');
    const st = await req(A2.url, 'GET', '/api/peer/status');
    const good = st.body.ok === true && st.body.data.peers.length === 1 && st.body.data.peers[0].nodeId === bNodeId;
    A.inst = A2.inst; A.url = A2.url; A.nodeId = A2.nodeId;
    return good;
  });

  await check('MCP stdio：initialize / tools/list / pm_peer_status', async () => {
    const mcpPath = path.join(__dirname, '..', 'server', 'mcp', 'peer-mcp.js');
    if (!fs.existsSync(mcpPath)) throw new Error('server/mcp/peer-mcp.js 不存在');
    const instFile = path.join(A.dir, 'mcp-instance.json');
    const mainPort = A.inst.port;
    fs.writeFileSync(instFile, JSON.stringify({ pid: process.pid, port: mainPort, url: 'http://127.0.0.1:' + mainPort, startedAt: new Date().toISOString() }), 'utf8');
    const child = spawn(process.execPath, [mcpPath], { env: Object.assign({}, process.env, { PM_INSTANCE_FILE: instFile }), stdio: ['pipe', 'pipe', 'pipe'] });
    const pending = new Map();
    let buf = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      for (;;) {
        const idx = buf.indexOf(String.fromCharCode(10));
        if (idx < 0) break;
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let msg = null; try { msg = JSON.parse(line); } catch (e) { continue; }
        if (msg && msg.id !== undefined && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      }
    });
    let seq = 1;
    function rpc(method, params) {
      const id = seq++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('MCP 超时: ' + method)), 8000);
        pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: id, method: method, params: params || {} }) + String.fromCharCode(10));
      });
    }
    try {
      const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'peer-test', version: '0' } });
      if (!init.result || !init.result.serverInfo) throw new Error('initialize 无 serverInfo');
      const list = await rpc('tools/list', {});
      const names = (list.result.tools || []).map((t) => t.name);
      const call = await rpc('tools/call', { name: 'pm_peer_status', arguments: {} });
      const text = call.result && call.result.content && call.result.content[0] && call.result.content[0].text || '';
      let parsed = null; try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
      return names.indexOf('pm_peer_status') >= 0 && names.length >= 7 && call.result.isError !== true && parsed && (parsed.ok === true || parsed.data);
    } finally {
      try { child.kill('SIGKILL'); } catch (e) { }
    }
  });

  try { await A.inst.close(); } catch (e) { }
  try { await B.inst.close(); } catch (e) { }
  try { fs.rmSync(A.dir, { recursive: true, force: true }); } catch (e) { }
  try { fs.rmSync(B.dir, { recursive: true, force: true }); } catch (e) { }

  console.log('');
  console.log('跨机协作 MVP 测试：' + passed + ' PASS / ' + failures.length + ' FAIL');
  if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1); }
  process.exit(0);
}

main().catch((e) => { console.error('测试脚本异常：' + String((e && e.stack) || e)); process.exit(1); });
