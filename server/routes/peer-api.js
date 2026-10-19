/**
 * routes/peer-api.js —— 本机 /api/peer/* REST（契约 §4）
 *
 * 只服务本机回环请求：跨机链路走独立的 Peer 端口（/peer/v1/*，HMAC 签名），
 * 这些接口是 UI / CLI / MCP 的统一入口，内部全部委托 app.peer（PeerLink）。
 *
 * 响应沿用现有约定：{ ok:true, data } / { ok:false, error }。
 */
'use strict';

const { toInt } = require('../lib/util');

const MAX_BODY_BYTES = 1024 * 1024;

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function ok(res, data) { json(res, 200, { ok: true, data: data === undefined ? null : data }); }

function fail(res, msg, code) { json(res, code || 400, { ok: false, error: msg }); }

function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const fin = (fn, arg) => { if (done) return; done = true; fn(arg); };
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { fin(reject, new Error('请求体过大')); try { req.destroy(); } catch (e) { } return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return fin(resolve, {});
      try { fin(resolve, JSON.parse(raw)); }
      catch (e) { fin(reject, new Error('请求体不是合法 JSON')); }
    });
    req.on('error', (e) => fin(reject, e));
  });
}

/** 是否本机回环来源（与 server.js isLoopbackIp 同义） */
function isLoopback(remote) {
  const s = String(remote || '');
  if (!s) return false;
  if (s === '::1' || s === '127.0.0.1' || s === 'localhost') return true;
  const ip = s.replace(/^::ffff:/i, '');
  return ip === '127.0.0.1' || ip.startsWith('127.');
}

/** 布尔参数：true/1/'1'/'true'/'on'/'yes' 为真 */
function isTrue(v) {
  return v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

function str(v) { return v === undefined || v === null ? '' : String(v); }

function decodeSeg(seg) {
  return seg.map((s) => { try { return decodeURIComponent(s); } catch (e) { return s; } });
}

/**
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @param {object} app      主服务 app（app.peer 由 PeerLink 装配）
 * @param {URL} urlObj
 * @param {string} [pathname] 已解码路径
 */
async function handle(req, res, app, urlObj, pathname) {
  const method = String(req.method || 'GET').toUpperCase();
  let p = pathname;
  if (!p) {
    try { p = decodeURIComponent(urlObj.pathname || '/'); } catch (e) { p = urlObj.pathname || '/'; }
  }

  // 仅本机回环：这些接口可发消息/解除配对，不能暴露给局域网页面
  const remote = (req.socket && req.socket.remoteAddress) || '';
  if (!isLoopback(remote)) return fail(res, '跨机协作接口仅限本机访问', 403);

  const peer = app && app.peer;
  if (!peer || typeof peer.status !== 'function') {
    return fail(res, '跨机协作未初始化（dsh 内嵌副本不支持，请在桌面版/CLI 中操作）', 503);
  }

  const seg = decodeSeg(p.split('/').filter(Boolean)); // ['api','peer',...]
  try {
    // ---------------- 状态 / 开关 ----------------
    if (p === '/api/peer/status' && method === 'GET') {
      try { await peer.refresh(); } catch (e) { /* 缓存刷新失败仍返回当前状态 */ }
      return ok(res, peer.status());
    }

    if (p === '/api/peer/enable' && method === 'POST') {
      const b = await readBody(req);
      const data = await peer.setEnabled(isTrue(b.enabled), { port: b.port, name: b.name });
      return ok(res, data);
    }

    // ---------------- 配对 ----------------
    if (p === '/api/peer/pair/start' && method === 'POST') {
      return ok(res, await peer.startPairing());
    }

    if (p === '/api/peer/pair/join' && method === 'POST') {
      const b = await readBody(req);
      if (!str(b.address).trim() || !str(b.code).trim()) return fail(res, 'address 与 code 必填', 400);
      return ok(res, await peer.joinPairing(str(b.address), str(b.code)));
    }

    if (p === '/api/peer/pair/cancel' && method === 'POST') {
      const data = typeof peer.cancelPairing === 'function' ? peer.cancelPairing() : { cancelled: true };
      return ok(res, data);
    }

    // ---------------- peer 管理 ----------------
    if (seg.length === 4 && seg[0] === 'api' && seg[1] === 'peer' && seg[2] === 'peers' && method === 'DELETE') {
      return ok(res, await peer.revokePeer(seg[3]));
    }

    // ---------------- 收件箱 / 消息 ----------------
    if (p === '/api/peer/inbox' && method === 'GET') {
      const q = urlObj.searchParams;
      return ok(res, await peer.listInbox({
        peer: q.get('peer') || undefined,
        unreadOnly: isTrue(q.get('unreadOnly') || q.get('unread')),
        kind: q.get('kind') || undefined,
        limit: toInt(q.get('limit'), 50)
      }));
    }

    if (seg.length === 4 && seg[0] === 'api' && seg[1] === 'peer' && seg[2] === 'messages' && method === 'GET') {
      return ok(res, await peer.getEvent(seg[3]));
    }

    if (seg.length === 5 && seg[0] === 'api' && seg[1] === 'peer' && seg[2] === 'messages' && seg[4] === 'read' && method === 'POST') {
      return ok(res, await peer.markRead(seg[3]));
    }

    if (p === '/api/peer/messages' && method === 'POST') {
      const b = await readBody(req);
      if (!str(b.peer).trim()) return fail(res, 'peer 必填', 400);
      if (!str(b.text).trim()) return fail(res, 'text 不能为空', 400);
      return ok(res, await peer.send({
        peer: str(b.peer),
        kind: str(b.kind) || 'note',
        text: str(b.text),
        projectUid: str(b.projectUid),
        threadId: str(b.threadId),
        replyTo: str(b.replyTo)
      }));
    }

    // ---------------- 交接 ----------------
    if (p === '/api/peer/handoff' && method === 'POST') {
      const b = await readBody(req);
      if (!str(b.peer).trim()) return fail(res, 'peer 必填', 400);
      if (!str(b.title).trim()) return fail(res, 'title 必填', 400);
      if (!str(b.instructions).trim()) return fail(res, 'instructions 必填', 400);
      return ok(res, await peer.createHandoff({
        peer: str(b.peer),
        title: str(b.title),
        instructions: str(b.instructions),
        projectUid: str(b.projectUid),
        projectName: str(b.projectName),
        acceptance: b.acceptance,
        constraints: b.constraints,
        deliverables: b.deliverables,
        autoDispatch: isTrue(b.autoDispatch)
      }));
    }

    if (seg.length === 5 && seg[0] === 'api' && seg[1] === 'peer' && seg[2] === 'handoff' && seg[4] === 'reply' && method === 'POST') {
      const b = await readBody(req);
      return ok(res, await peer.replyHandoff(seg[3], {
        status: str(b.status),
        summary: str(b.summary),
        commits: b.commits,
        evidence: b.evidence,
        blockers: b.blockers
      }));
    }

    // ---------------- 同步 / MCP 配置 ----------------
    if (p === '/api/peer/sync' && method === 'POST') {
      const b = await readBody(req);
      return ok(res, await peer.syncNow(str(b.peer) || undefined));
    }

    if (p === '/api/peer/mcp-config' && method === 'GET') {
      return ok(res, peer.mcpConfig());
    }

    return fail(res, '接口不存在：' + method + ' ' + p, 404);
  } catch (e) {
    const code = (e && (e.statusCode || e.status)) || 400;
    return fail(res, String((e && e.message) || e), code);
  }
}

module.exports = { handle };
