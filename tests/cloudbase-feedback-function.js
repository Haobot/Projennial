#!/usr/bin/env node
/**
 * tests/cloudbase-feedback-function.js —— CloudBase HTTP 云函数单测（零依赖、不连真实 CloudBase）
 *
 * 用 Node 内置 http 起一个临时服务 + 注入「假云数据库」，覆盖：
 *   - POST 提交 / 去空白 / 来源 / created_at 北京时间 / 路径别名
 *   - 空 / 非字符串 / 超 2000 字 / 非法 JSON → 400，不写入
 *   - 405 / 404 / CORS 预检
 *   - 管理列表口令（缺失 / 错 / 对）、按时间倒序、limit
 *   - 单实例 IP 限流 429、DB 异常 500
 *
 * 用法：node tests/cloudbase-feedback-function.js
 */
'use strict';

const http = require('node:http');
const path = require('node:path');
const { createHandler, cnTime } = require(path.join(__dirname, '..', 'cloudbase', 'feedback-http', 'index.js'));

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}

function makeFakeDb() {
  const rows = [];
  const state = { failAdd: false, addCalls: 0 };
  let seq = 0;
  const db = {
    collection(name) {
      const api = {
        add(doc) {
          state.addCalls++;
          if (state.failAdd) return Promise.reject(new Error('fake db down'));
          const id = 'fb' + (++seq);
          rows.push(Object.assign({ _id: id }, doc));
          return Promise.resolve({ id });
        },
        orderBy(field, dir) { api._field = field; api._dir = dir; return api; },
        limit(n) { api._limit = n; return api; },
        get() {
          let list = rows.slice();
          if (api._field) list.sort((a, b) => api._dir === 'desc' ? (b[api._field] - a[api._field]) : (a[api._field] - b[api._field]));
          return Promise.resolve({ data: list.slice(0, api._limit || 1000) });
        },
        doc(id) {
          return {
            get() {
              const row = rows.find((r) => r._id === id);
              return Promise.resolve({ data: row ? [row] : [] });
            },
            update(patch) {
              const row = rows.find((r) => r._id === id);
              if (!row) return Promise.reject(new Error('doc not found'));
              Object.assign(row, patch);
              return Promise.resolve({ updated: 1 });
            },
            remove() {
              const i = rows.findIndex((r) => r._id === id);
              if (i < 0) return Promise.resolve({ deleted: 0 });
              rows.splice(i, 1);
              return Promise.resolve({ deleted: 1 });
            }
          };
        }
      };
      return api;
    }
  };
  return { db, rows, state };
}

function request(port, method, urlPath, body, headers) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port, path: urlPath, method,
      headers: Object.assign(data === null ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }, headers || {})
    }, (res) => {
      let d = '';
      res.on('data', (c) => d += c);
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(d); } catch (e) { }
        resolve({ status: res.statusCode, headers: res.headers, text: d, body: j });
      });
    });
    req.on('error', reject);
    if (data !== null) req.write(data);
    req.end();
  });
}

function listen(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer(handler);
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

(async () => {
  console.log('\n── CloudBase HTTP 云函数：用户反馈 ──');

  check('cnTime 按北京时间格式化（UTC 10:00 → 18:00）', cnTime(new Date(Date.UTC(2026, 11, 21, 10, 0, 0))) === '2026-12-21 18:00:00', cnTime(new Date(Date.UTC(2026, 11, 21, 10, 0, 0))));

  const fake = makeFakeDb();
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 11, 21, 10, 0, 0) + tick++ * 1000);
  const handler = createHandler({ db: fake.db, adminToken: 's3cret-token', now, rateMax: 1000 });
  const a = await listen(handler);
  const port = a.port;
  let r;

  r = await request(port, 'GET', '/health');
  check('GET /health → 200 且返回服务名', r.status === 200 && r.body.ok === true && r.body.data.service === 'projennial-feedback', r.text.slice(0, 120));
  r = await request(port, 'GET', '/');
  check('GET / 也返回健康检查（CloudRun HTTP 探针）', r.status === 200 && r.body.ok === true && r.body.data.service === 'projennial-feedback', r.text.slice(0, 120));

  // 公开托管的开发者反馈管理台：静态壳只有登录框；数据仍必须 Bearer 管理口令（见下方 401 测试）。
  r = await request(port, 'GET', '/admin');
  check('GET /admin → 200 管理台登录页（公开可读的只有登录壳）', r.status === 200 && r.text.includes('开发者入口') && r.text.includes('id="faToken"') && r.text.includes('/admin/admin.js') && !r.text.includes('href="/?view=feedback"'), r.text.slice(0, 200));
  check('管理台页有 noindex / CSP / 禁止 iframe 安全头', r.headers['x-robots-tag'] === 'noindex, nofollow' && /frame-ancestors 'none'/.test(r.headers['content-security-policy'] || '') && r.headers['x-frame-options'] === 'DENY' && r.headers['cache-control'] === 'no-store', JSON.stringify(r.headers).slice(0, 300));
  r = await request(port, 'GET', '/admin/admin.js');
  check('GET /admin/admin.js → 200：同源管理 API + sessionStorage 口令门，不含旧本地代理 /api 路径', r.status === 200 && r.text.includes('/feedback/admin/list') && r.text.includes('/feedback/admin/update') && r.text.includes('/feedback/admin/delete') && r.text.includes('sessionStorage') && !r.text.includes('/api/feedback/admin'), r.text.slice(0, 200));
  r = await request(port, 'GET', '/admin/admin-theme.css');
  check('GET /admin/admin-theme.css → 200 且有主题变量', r.status === 200 && r.text.includes('--bg-base'), r.text.slice(0, 120));
  r = await request(port, 'GET', '/admin/admin.css');
  check('GET /admin/admin.css → 200 且有登录门样式', r.status === 200 && r.text.includes('.fba-login'), r.text.slice(0, 120));
  r = await request(port, 'GET', '/admin/admin-icon.svg');
  check('GET /admin/admin-icon.svg → 200', r.status === 200 && r.text.includes('<svg'), r.text.slice(0, 100));

  r = await request(port, 'OPTIONS', '/feedback');
  check('OPTIONS 预检 → 204 且 CORS 头齐全', r.status === 204 && r.headers['access-control-allow-origin'] === '*' && /POST/.test(r.headers['access-control-allow-methods'] || '') && /Authorization/.test(r.headers['access-control-allow-headers'] || ''), JSON.stringify(r.headers).slice(0, 200));

  r = await request(port, 'POST', '/feedback', { content: '  建议增加一个导出按钮  ' });
  check('POST /feedback 成功：trim 内容、source 默认 web、返回 created_at', r.status === 200 && r.body.ok === true && r.body.data.content === '建议增加一个导出按钮' && r.body.data.source === 'web' && r.body.data.created_at === '2026-12-21 18:00:00' && !!r.body.data.id, r.text.slice(0, 240));
  check('写入云数据库 feedback：content/source/created_at_ms', fake.rows.length === 1 && fake.rows[0].content === '建议增加一个导出按钮' && fake.rows[0].created_at_ms === Date.UTC(2026, 11, 21, 10, 0, 0), JSON.stringify(fake.rows[0]).slice(0, 200));

  r = await request(port, 'POST', '/api/feedback', { content: '来自 DSH 的建议', source: 'dsh' });
  check('POST /api/feedback 别名可用，source=dsh 被保留', r.status === 200 && r.body.ok === true && r.body.data.source === 'dsh', r.text.slice(0, 200));

  r = await request(port, 'POST', '/', { content: '网关根路径也能提交' });
  check('POST / 根路径（HTTP 网关常见配置）也能提交', r.status === 200 && r.body.ok === true && fake.rows.length === 3, r.text.slice(0, 200));

  const beforeInvalid = fake.rows.length;
  r = await request(port, 'POST', '/feedback', { content: '   ' });
  check('空白内容 400「反馈内容不能为空」且不写入', r.status === 400 && r.body.ok === false && r.body.error === '反馈内容不能为空' && fake.rows.length === beforeInvalid, r.text.slice(0, 200));

  r = await request(port, 'POST', '/feedback', { content: 123 });
  check('非字符串 content 400 且不写入', r.status === 400 && r.body.ok === false && fake.rows.length === beforeInvalid, r.text.slice(0, 200));

  r = await request(port, 'POST', '/feedback', { content: 'x'.repeat(2001) });
  check('超过 2000 字 400 并说明上限', r.status === 400 && /2000/.test(r.body.error || '') && fake.rows.length === beforeInvalid, r.text.slice(0, 200));

  r = await request(port, 'POST', '/feedback', '{bad json');
  check('非法 JSON 400「请求体不是合法 JSON」', r.status === 400 && r.body.error === '请求体不是合法 JSON' && fake.rows.length === beforeInvalid, r.text.slice(0, 200));

  r = await request(port, 'GET', '/feedback');
  check('GET /feedback 405（提交接口只收 POST）', r.status === 405 && r.body.ok === false && /POST/.test(r.headers.allow || ''), r.text.slice(0, 200));

  r = await request(port, 'GET', '/no-such-route');
  check('未知路径 404', r.status === 404 && r.body.ok === false, r.text.slice(0, 200));

  r = await request(port, 'GET', '/feedback/list');
  check('管理列表不带口令 401', r.status === 401 && r.body.ok === false, r.text.slice(0, 200));
  r = await request(port, 'GET', '/feedback/list', undefined, { Authorization: 'Bearer wrong' });
  check('管理列表口令错误 401', r.status === 401 && r.body.ok === false, r.text.slice(0, 200));
  r = await request(port, 'GET', '/feedback/list', undefined, { Authorization: 'Bearer s3cret-token' });
  check('管理列表带对令牌 200：按时间倒序、含时间和内容', r.status === 200 && r.body.ok === true && r.body.data.total === 3 && r.body.data.items[0].content === '网关根路径也能提交' && r.body.data.items[2].content === '建议增加一个导出按钮' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(r.body.data.items[0].created_at), r.text.slice(0, 300));
  r = await request(port, 'GET', '/feedback/list?limit=1', undefined, { Authorization: 'Bearer s3cret-token' });
  check('管理列表 ?limit=1 生效', r.status === 200 && r.body.data.items.length === 1 && r.body.data.items[0].content === '网关根路径也能提交', r.text.slice(0, 200));

  // 管理后台：字段默认值 / 更新 / 校验 / 删除（共用上面的假数据库与管理员口令）
  const AUTH = { Authorization: 'Bearer s3cret-token' };
  r = await request(port, 'GET', '/feedback/admin/list', undefined, AUTH);
  check('admin/list 返回后台字段默认值（status=new / priority 空 / tags=[] / admin_note 空）',
    r.status === 200 && r.body.ok === true && r.body.data.total === 3 &&
    r.body.data.items.every((x) => x.status === 'new' && x.priority === '' && x.admin_note === '' && Array.isArray(x.tags) && x.tags.length === 0), r.text.slice(0, 300));

  r = await request(port, 'POST', '/feedback/admin/update', { id: 'fb1', status: 'doing' });
  check('admin/update 不带管理员口令 → 401', r.status === 401 && r.body.ok === false, r.text.slice(0, 200));

  r = await request(port, 'POST', '/feedback/admin/update', { id: 'fb1', status: 'doing', priority: 'p1', admin_note: '  已复现，准备排期  ', tags: [' 导出 ', '导出', ' UI '] }, AUTH);
  check('admin/update 更新 status / priority / admin_note / tags 并 trim、去重',
    r.status === 200 && r.body.ok === true && r.body.data.status === 'doing' && r.body.data.priority === 'p1' &&
    r.body.data.admin_note === '已复现，准备排期' && JSON.stringify(r.body.data.tags) === JSON.stringify(['导出', 'UI']) && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(String(r.body.data.updated_at)), r.text.slice(0, 400));
  check('admin/update 已写进假数据库（status=doing）', fake.rows.find((x) => x._id === 'fb1').status === 'doing', JSON.stringify(fake.rows[0]).slice(0, 200));

  r = await request(port, 'POST', '/feedback/admin/update', { id: 'fb1', content: 'hacked', created_at: 'x', status: 'done' }, AUTH);
  const fb1After = fake.rows.find((x) => x._id === 'fb1');
  check('admin/update 只改白名单字段（content / created_at 不变）',
    r.status === 200 && fb1After.content === '建议增加一个导出按钮' && fb1After.created_at === '2026-12-21 18:00:00' && fb1After.status === 'done', JSON.stringify(fb1After).slice(0, 300));

  r = await request(port, 'POST', '/feedback/admin/update', { id: 'fb1', status: 'bogus' }, AUTH);
  check('admin/update 非法 status → 400', r.status === 400 && r.body.ok === false, r.text.slice(0, 200));
  r = await request(port, 'POST', '/feedback/admin/update', { id: 'fb1', priority: 'urgent' }, AUTH);
  check('admin/update 非法 priority → 400', r.status === 400 && r.body.ok === false, r.text.slice(0, 200));
  r = await request(port, 'POST', '/feedback/admin/update', { id: 'fb1' }, AUTH);
  check('admin/update 没有可更新字段 → 400', r.status === 400 && r.body.ok === false, r.text.slice(0, 200));
  r = await request(port, 'POST', '/feedback/admin/update', { status: 'doing' }, AUTH);
  check('admin/update 缺 id → 400', r.status === 400 && r.body.ok === false, r.text.slice(0, 200));
  r = await request(port, 'POST', '/feedback/admin/update', { id: 'not-exist', status: 'doing' }, AUTH);
  check('admin/update 不存在的反馈 → 404', r.status === 404 && r.body.ok === false, r.text.slice(0, 200));

  r = await request(port, 'POST', '/feedback/admin/delete', { ids: ['fb1'] });
  check('admin/delete 不带管理员口令 → 401', r.status === 401 && r.body.ok === false, r.text.slice(0, 200));
  r = await request(port, 'POST', '/feedback/admin/delete', { ids: [] }, AUTH);
  check('admin/delete 缺 ids → 400', r.status === 400 && r.body.ok === false, r.text.slice(0, 200));
  r = await request(port, 'POST', '/feedback/admin/delete', { ids: ['fb1'] }, AUTH);
  check('admin/delete 单条 → 200 deleted=1 且从假 DB 删掉', r.status === 200 && r.body.ok === true && r.body.data.deleted === 1 && !fake.rows.some((x) => x._id === 'fb1'), r.text.slice(0, 200));
  r = await request(port, 'POST', '/feedback/admin/delete', { ids: ['fb2', 'fb3', 'not-exist'] }, AUTH);
  check('admin/delete 批量 → 200 且实际删除 2 条、不存在的 id 不计入', r.status === 200 && r.body.ok === true && r.body.data.deleted === 2 && fake.rows.length === 0, r.text.slice(0, 200));
  r = await request(port, 'GET', '/feedback/admin/list', undefined, AUTH);
  check('管理员列表在删除后为空（total=0）', r.status === 200 && r.body.data.total === 0, r.text.slice(0, 200));

  // 没有配置管理口令时，管理列表应视为不存在（404），不泄露接口
  const noAdminFake = makeFakeDb();
  const noAdmin = await listen(createHandler({ db: noAdminFake.db, adminToken: '' }));
  r = await request(noAdmin.port, 'GET', '/feedback/list', undefined, { Authorization: 'Bearer anything' });
  check('未设 FEEDBACK_ADMIN_TOKEN 时 /feedback/list 返回 404', r.status === 404, r.text.slice(0, 200));
  r = await request(noAdmin.port, 'POST', '/feedback/admin/update', { id: 'fb1', status: 'doing' }, { Authorization: 'Bearer anything' });
  check('未设 FEEDBACK_ADMIN_TOKEN 时 /feedback/admin/update 也 404', r.status === 404, r.text.slice(0, 200));
  await new Promise((res) => noAdmin.srv.close(res));

  // 单实例 IP 限流：每窗口 2 条 → 第 3 条 429
  const rlFake = makeFakeDb();
  const rl = await listen(createHandler({ db: rlFake.db, adminToken: '', rateMax: 2, rateWindowMs: 60000, now }));
  r = await request(rl.port, 'POST', '/feedback', { content: '限流 1' });
  const ok1 = r.status === 200;
  r = await request(rl.port, 'POST', '/feedback', { content: '限流 2' });
  const ok2 = r.status === 200;
  r = await request(rl.port, 'POST', '/feedback', { content: '限流 3' });
  check('单实例 IP 限流：第 3 条 429「提交过于频繁」且不写入', ok1 && ok2 && r.status === 429 && /频繁/.test(r.body.error || '') && rlFake.rows.length === 2, r.text.slice(0, 200));
  await new Promise((res) => rl.srv.close(res));

  // 数据库异常 → 500（不泄露内部错误）
  fake.state.failAdd = true;
  r = await request(port, 'POST', '/feedback', { content: '这条会失败' });
  check('数据库写入异常 → 500 + 笼统错误，不泄露堆栈', r.status === 500 && r.body.ok === false && typeof r.body.error === 'string' && r.body.error.indexOf('fake db down') < 0, r.text.slice(0, 200));
  fake.state.failAdd = false;

  await new Promise((res) => a.srv.close(res));

  console.log('\n==============================================');
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  console.log('==============================================');
  if (failures.length) console.log('失败：\n  - ' + failures.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('HARNESS_FAILED', e); process.exit(2); });
