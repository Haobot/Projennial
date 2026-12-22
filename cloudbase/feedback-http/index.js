/**
 * Projennial · 年轮 — CloudBase HTTP 云函数：用户反馈收件箱（v2.1）
 *
 * 这是「公网集中收集」的后端：把插件 / 网页控制台提交的反馈写进 CloudBase 云数据库的 feedback 集合。
 * 由 CloudBase 的 HTTP 云函数承载：必须监听 9000，入口脚本是 scf_bootstrap（exec node index.js）。
 *
 * 路由（HTTP 网关把 URL 原样交给函数）：
 *   POST /feedback 或 /api/feedback （或网关根路径 /）  body { content, source? } → { ok:true, data:{id,content,source,created_at} }
 *   GET  /feedback/list （Authorization: Bearer <FEEDBACK_ADMIN_TOKEN>） → { ok:true, data:{items,total} }
 *   GET  /admin → 开发者反馈管理台（静态登录页；所有数据仍需 Bearer 口令）
 *   GET  /admin/admin.{css,js} · /admin/admin-theme.css · /admin/admin-icon.svg → 管理台静态资源
 *   GET  /health → { ok:true, data:{service,time} }
 *
 * 环境变量：
 *   CLOUDBASE_APIKEY        CloudBase 服务端 API Key（HTTP 云函数 / CloudRun 都必须显式配置；控制台「API Key 设置」会注入）
 *   TCB_ENV                 CloudBase 环境 ID（云函数运行环境自动注入；也可在环境变量里显式设置）
 *   FEEDBACK_ADMIN_TOKEN    管理列表口令（不设置则 /feedback/list 不可用，看列表请用 CloudBase 控制台数据库）
 *   FEEDBACK_COLLECTION     集合名，默认 feedback
 *
 * 说明：反馈匿名提交、无需登录；管理列表只有带口令的请求可读，公开接口只有写入。
 * 数据库集合 feedback 的权限请设为「仅管理端可读写」(或所有用户不可读写)——函数用服务端 API Key 读写。
 */
'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAX_CONTENT = 2000;
const MAX_BODY_BYTES = 32 * 1024;
const MAX_LIST_LIMIT = 500;
const DEFAULT_COLLECTION = 'feedback';
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX = 20;
const ADMIN_STATUSES = ['new', 'doing', 'done', 'ignored'];
const ADMIN_PRIORITIES = ['p0', 'p1', 'p2', 'p3'];
const MAX_ADMIN_NOTE = 4000;
const MAX_TAGS = 12;
const MAX_ADMIN_BATCH = 100;

// 公开托管的管理台静态壳：页面本身只有登录框；数据全部走 /feedback/admin/* 的 Bearer 鉴权。
const ADMIN_ASSETS = {
  '/admin': ['admin.html', 'text/html; charset=utf-8'],
  '/admin/admin.css': ['admin.css', 'text/css; charset=utf-8'],
  '/admin/admin-theme.css': ['admin-theme.css', 'text/css; charset=utf-8'],
  '/admin/admin.js': ['admin.js', 'application/javascript; charset=utf-8'],
  '/admin/admin-icon.svg': ['admin-icon.svg', 'image/svg+xml']
};
const ADMIN_SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};

const COMMON_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '600',
  'Cache-Control': 'no-store'
};

/** JSON 响应（CORS 全开：写接口是公开匿名接口，没有 Cookie / 凭据） */
function json(res, status, payload, extraHeaders) {
  if (res.headersSent) return;
  res.writeHead(status, Object.assign({}, COMMON_HEADERS, { 'Content-Type': 'application/json; charset=utf-8' }, extraHeaders || {}));
  res.end(JSON.stringify(payload));
}

/** 北京时间 YYYY-MM-DD HH:mm:ss（与本地版 feedback.csv 的 created_at 一致；中国无夏令时） */
function cnTime(d) {
  const x = new Date(d.getTime() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return x.getUTCFullYear() + '-' + p(x.getUTCMonth() + 1) + '-' + p(x.getUTCDate()) + ' ' +
    p(x.getUTCHours()) + ':' + p(x.getUTCMinutes()) + ':' + p(x.getUTCSeconds());
}

/** 读取 JSON 请求体（限 32 KB，非法 JSON → 400） */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        done = true;
        reject(Object.assign(new Error('请求体过大'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      let parsed;
      try { parsed = JSON.parse(raw); } catch (e) {
        return reject(Object.assign(new Error('请求体不是合法 JSON'), { statusCode: 400 }));
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return reject(Object.assign(new Error('请求体必须是 JSON 对象'), { statusCode: 400 }));
      }
      resolve(parsed);
    });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
  });
}

function timingSafeEqualText(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

function isListPath(p) { return p === '/list' || p === '/feedback/list' || p === '/api/feedback/list' || p === '/feedback/admin/list'; }
function isSubmitPath(p) { return p === '/' || p === '/feedback' || p === '/api/feedback' || p.endsWith('/feedback'); }
function isAdminActionPath(p) { return p === '/feedback/admin/update' || p === '/feedback/admin/delete'; }

function firstDoc(r) {
  if (!r) return null;
  if (Array.isArray(r.data)) return r.data[0] || null;
  return r.data && typeof r.data === 'object' ? r.data : null;
}

/** 后台返回时补齐默认值：老记录没有 status / priority / admin_note / tags。 */
function normalizeAdminItem(x) {
  const rec = x || {};
  return {
    id: String(rec._id || rec.id || ''),
    content: String(rec.content || ''),
    source: rec.source === 'dsh' ? 'dsh' : 'web',
    created_at: String(rec.created_at || ''),
    created_at_ms: Number(rec.created_at_ms) || 0,
    status: ADMIN_STATUSES.includes(rec.status) ? rec.status : 'new',
    priority: ADMIN_PRIORITIES.includes(rec.priority) ? rec.priority : '',
    admin_note: String(rec.admin_note || ''),
    tags: Array.isArray(rec.tags) ? rec.tags.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim()).slice(0, MAX_TAGS) : [],
    updated_at: String(rec.updated_at || ''),
    updated_at_ms: Number(rec.updated_at_ms) || 0
  };
}

/** 只接受后台可改字段（不碰 content / source / created_at），并校验取值。 */
function normalizeAdminPatch(body, at) {
  const patch = {};
  if (Object.prototype.hasOwnProperty.call(body, 'status')) {
    if (!ADMIN_STATUSES.includes(body.status)) return { error: 'status 不合法（new / doing / done / ignored）' };
    patch.status = body.status;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'priority')) {
    if (body.priority !== '' && !ADMIN_PRIORITIES.includes(body.priority)) return { error: 'priority 不合法（p0 / p1 / p2 / p3 / 空字符串）' };
    patch.priority = body.priority;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'admin_note')) {
    if (body.admin_note !== null && body.admin_note !== undefined && typeof body.admin_note !== 'string') return { error: 'admin_note 必须是字符串' };
    const note = String(body.admin_note == null ? '' : body.admin_note).trim();
    if (note.length > MAX_ADMIN_NOTE) return { error: 'admin_note 不能超过 ' + MAX_ADMIN_NOTE + ' 个字符' };
    patch.admin_note = note;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'tags')) {
    if (body.tags !== null && body.tags !== undefined && !Array.isArray(body.tags)) return { error: 'tags 必须是字符串数组' };
    const tags = [];
    for (const raw of (body.tags || [])) {
      if (typeof raw !== 'string') return { error: 'tags 必须是字符串数组' };
      const t = raw.trim();
      if (!t) continue;
      if (t.length > 24) return { error: '单个 tag 不能超过 24 个字符' };
      if (!tags.includes(t)) tags.push(t);
    }
    if (tags.length > MAX_TAGS) return { error: 'tags 最多 ' + MAX_TAGS + ' 个' };
    patch.tags = tags;
  }
  if (!Object.keys(patch).length) return { error: '没有可更新的字段（status / priority / admin_note / tags）' };
  patch.updated_at = cnTime(at);
  patch.updated_at_ms = at.getTime();
  return { patch };
}

/**
 * 创建请求处理器（测试可注入 db / now / adminToken；生产用环境变量）。
 * @param {object} [options]
 * @param {object} [options.db]          假数据库（单测）；不传则懒加载 @cloudbase/js-sdk
 * @param {string} [options.adminToken]  管理列表口令；不传读取 FEEDBACK_ADMIN_TOKEN
 * @param {string} [options.collection]  集合名，默认 feedback
 * @param {function} [options.now]       取当前时间（单测）；默认 () => new Date()
 * @param {number} [options.rateMax]     每 IP 每窗口最多提交数；默认 20，0 关闭
 * @param {number} [options.rateWindowMs]
 */
function createHandler(options) {
  const opts = options || {};
  const collectionName = String(opts.collection || process.env.FEEDBACK_COLLECTION || DEFAULT_COLLECTION);
  const adminToken = opts.adminToken !== undefined ? String(opts.adminToken || '') : String(process.env.FEEDBACK_ADMIN_TOKEN || '');
  const now = typeof opts.now === 'function' ? opts.now : () => new Date();
  const rateMax = opts.rateMax !== undefined ? Number(opts.rateMax) : RATE_MAX;
  const rateWindowMs = opts.rateWindowMs !== undefined ? Number(opts.rateWindowMs) : RATE_WINDOW_MS;
  const hits = new Map();
  let db = opts.db || null;

  function getDb() {
    if (db) return db;
    const cloudbase = require('@cloudbase/js-sdk');
    const env = String(opts.env || process.env.TCB_ENV || process.env.TCB_ENV_ID || process.env.CLOUDBASE_ENV_ID || '').trim();
    const accessKey = String(opts.accessKey || process.env.CLOUDBASE_APIKEY || '').trim();
    if (!env) throw new Error('缺少 CloudBase 环境 ID：请在环境变量里设置 TCB_ENV');
    // 实测：CloudRun 云托管与 HTTP 云函数都不会自动带可用凭证（MISSING_CREDENTIALS）；
    // 需在控制台「API Key 设置」启用并选择服务端 API Key，平台注入 CLOUDBASE_APIKEY，显式传给 SDK。
    const initOpts = { env };
    if (accessKey) initOpts.accessKey = accessKey;
    db = cloudbase.init(initOpts).database();
    return db;
  }

  function clientIp(req) {
    const xf = String((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim();
    if (xf) return xf;
    return (req.socket && req.socket.remoteAddress) || 'unknown';
  }

  function allowRate(ip) {
    if (!rateMax || !(rateWindowMs > 0)) return true;
    const t = Date.now();
    const list = (hits.get(ip) || []).filter((x) => t - x < rateWindowMs);
    if (list.length >= rateMax) { hits.set(ip, list); return false; }
    list.push(t);
    hits.set(ip, list);
    return true;
  }

  function isAdmin(req) {
    const h = String((req.headers && req.headers.authorization) || '');
    const m = /^Bearer\s+(.+)$/i.exec(h);
    return !!m && timingSafeEqualText(m[1].trim(), adminToken);
  }

  function handleError(res, e, where) {
    console.error('[projennial-feedback] ' + where + ': ' + String((e && e.stack) || e));
    return json(res, 500, { ok: false, error: '反馈服务暂时不可用，请稍后重试' });
  }

  return async function handler(req, res) {
    let url;
    try { url = new URL(req.url || '/', 'http://localhost'); } catch (e) {
      return json(res, 400, { ok: false, error: '非法请求地址' });
    }
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const method = String(req.method || 'GET').toUpperCase();

    if (method === 'OPTIONS') { res.writeHead(204, COMMON_HEADERS); res.end(); return; }

    // 健康检查
    if (method === 'GET' && (pathname === '/health' || pathname === '/')) {
      return json(res, 200, { ok: true, data: { service: 'projennial-feedback', time: cnTime(new Date()) } });
    }

    // 公开的开发者反馈管理台：只返回静态壳；登录与所有数据读写都依赖 Bearer 管理口令。
    if (method === 'GET' && ADMIN_ASSETS[pathname]) {
      const asset = ADMIN_ASSETS[pathname];
      try {
        const body = fs.readFileSync(path.join(__dirname, asset[0]));
        res.writeHead(200, Object.assign({}, ADMIN_SECURITY_HEADERS, { 'Content-Type': asset[1] }));
        res.end(body);
      } catch (e) {
        console.error('[projennial-feedback] admin-asset: ' + String((e && e.stack) || e));
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
      }
      return;
    }

    // 管理接口统一鉴权：未配置口令 → 视为不存在（404）；口令错 → 401。
    if (isListPath(pathname) || isAdminActionPath(pathname)) {
      if (!adminToken) return json(res, 404, { ok: false, error: '接口不存在：' + pathname });
      if (!isAdmin(req)) return json(res, 401, { ok: false, error: '需要管理员口令' }, { 'WWW-Authenticate': 'Bearer' });
    }

    // 管理列表（含后台需要的 status / priority / admin_note / tags）
    if (isListPath(pathname)) {
      if (method !== 'GET') return json(res, 405, { ok: false, error: '不支持的请求方法' }, { Allow: 'GET, OPTIONS' });
      try {
        let limit = parseInt(url.searchParams.get('limit') || '', 10);
        if (!Number.isFinite(limit) || limit <= 0) limit = 100;
        limit = Math.min(MAX_LIST_LIMIT, limit);
        const r = await getDb().collection(collectionName).orderBy('created_at_ms', 'desc').limit(limit).get();
        const rows = Array.isArray(r && r.data) ? r.data : [];
        const items = rows.map(normalizeAdminItem);
        return json(res, 200, { ok: true, data: { items, total: items.length } });
      } catch (e) { return handleError(res, e, 'list'); }
    }

    // 后台：更新状态 / 优先级 / 内部备注 / 标签（只允许白名单字段）
    if (pathname === '/feedback/admin/update') {
      if (method !== 'POST') return json(res, 405, { ok: false, error: '不支持的请求方法' }, { Allow: 'POST, OPTIONS' });
      let body;
      try { body = await readJsonBody(req); } catch (e) { return json(res, e.statusCode || 400, { ok: false, error: e.message || '请求体无效' }); }
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!id) return json(res, 400, { ok: false, error: '缺少反馈 id' });
      const at = now();
      const np = normalizeAdminPatch(body, at);
      if (np.error) return json(res, 400, { ok: false, error: np.error });
      try {
        const col = getDb().collection(collectionName);
        const before = firstDoc(await col.doc(id).get());
        if (!before) return json(res, 404, { ok: false, error: '反馈不存在' });
        await col.doc(id).update(np.patch);
        const after = firstDoc(await col.doc(id).get()) || Object.assign({}, before, np.patch);
        return json(res, 200, { ok: true, data: normalizeAdminItem(after) });
      } catch (e) { return handleError(res, e, 'admin-update'); }
    }

    // 后台：批量删除反馈（ids 最多 100 个；不存在的 id 不计入 deleted）
    if (pathname === '/feedback/admin/delete') {
      if (method !== 'POST') return json(res, 405, { ok: false, error: '不支持的请求方法' }, { Allow: 'POST, OPTIONS' });
      let body;
      try { body = await readJsonBody(req); } catch (e) { return json(res, e.statusCode || 400, { ok: false, error: e.message || '请求体无效' }); }
      const raw = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : []);
      const ids = Array.from(new Set(raw.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())));
      if (!ids.length) return json(res, 400, { ok: false, error: '缺少要删除的反馈 id' });
      if (ids.length > MAX_ADMIN_BATCH) return json(res, 400, { ok: false, error: '一次最多删除 ' + MAX_ADMIN_BATCH + ' 条' });
      try {
        const col = getDb().collection(collectionName);
        let deleted = 0;
        const failed = [];
        for (const id of ids) {
          try {
            const rr = await col.doc(id).remove();
            const n = Number(rr && rr.deleted);
            deleted += Number.isFinite(n) ? n : 1;
          } catch (e) { failed.push(id); }
        }
        return json(res, 200, { ok: true, data: { requested: ids.length, deleted, failed } });
      } catch (e) { return handleError(res, e, 'admin-delete'); }
    }

    // 提交反馈（公开、匿名）
    if (isSubmitPath(pathname)) {
      if (method !== 'POST') return json(res, 405, { ok: false, error: '不支持的请求方法' }, { Allow: 'POST, OPTIONS' });
      if (!allowRate(clientIp(req))) return json(res, 429, { ok: false, error: '提交过于频繁，请稍后再试' });

      let body;
      try { body = await readJsonBody(req); } catch (e) {
        return json(res, e.statusCode || 400, { ok: false, error: e.message || '请求体无效' });
      }
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      if (!content) return json(res, 400, { ok: false, error: '反馈内容不能为空' });
      if (content.length > MAX_CONTENT) return json(res, 400, { ok: false, error: '反馈内容不能超过 ' + MAX_CONTENT + ' 个字符' });
      const source = body.source === 'dsh' ? 'dsh' : 'web';
      const at = now();
      const doc = { content, source, created_at: cnTime(at), created_at_ms: at.getTime(), schema: 1 };
      try {
        const added = await getDb().collection(collectionName).add(doc);
        const id = String((added && (added.id || added._id)) || '');
        return json(res, 200, { ok: true, data: { id, content, source, created_at: doc.created_at } });
      } catch (e) { return handleError(res, e, 'add'); }
    }

    return json(res, 404, { ok: false, error: '接口不存在：' + pathname });
  };
}

function startServer(options) {
  const server = http.createServer(createHandler(options));
  // CloudRun 用 PORT（平台注入） / Dockerfile 里设 FEEDBACK_PORT=80；HTTP 云函数固定 9000。
  const port = Number(process.env.FEEDBACK_PORT || process.env.PORT || 9000);
  server.listen(port, '0.0.0.0', () => {
    console.log('[projennial-feedback] HTTP listening on 0.0.0.0:' + port);
  });
  return server;
}

if (require.main === module) startServer();

module.exports = { createHandler, startServer, cnTime, MAX_CONTENT };
