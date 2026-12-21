#!/usr/bin/env node
/**
 * tests/feedback-admin-page.js —— 反馈管理台静态页面 + 路由 smoke（零依赖，不连真实 CloudBase）
 *
 * 验证：/admin/feedback 由本地服务提供、页面资源可读、脚本调用的管理 API 路径齐全，
 * 且原有的用户反馈视图有进入管理台的入口。真正的交互 e2e 用浏览器临时脚本验证。
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const failures = [];
function check(name, cond, detail) { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; failures.push(name); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); } }
(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-fbadmin-page-'));
  for (const d of ['memory', 'rulesync']) fs.mkdirSync(path.join(base, d), { recursive: true });
  process.env.PM_BASE_DIR = base;
  process.env.PM_MEMORY_HOME = path.join(base, 'memory');
  process.env.PM_RULESYNC_HOME = path.join(base, 'rulesync');
  process.env.PM_IDENTITY_FILE = path.join(base, 'identity.json');
  process.env.PM_PEERS_FILE = path.join(base, 'peers.json');
  const htmlFile = fs.readFileSync(path.join(ROOT, 'web', 'feedback-admin.html'), 'utf8');
  const jsFile = fs.readFileSync(path.join(ROOT, 'web', 'feedback-admin.js'), 'utf8');
  const cssFile = fs.readFileSync(path.join(ROOT, 'web', 'feedback-admin.css'), 'utf8');
  check('管理台 HTML 含标题与主要交互容器', htmlFile.includes('反馈管理台') && ['faStats', 'faSearch', 'faList', 'faDrawer', 'faConfirm'].every((id) => htmlFile.includes('id="' + id + '"')));
  check('管理台 JS 含三个本地管理代理端点', ['/api/feedback/admin/list', '/api/feedback/admin/update', '/api/feedback/admin/delete'].every((u) => jsFile.includes(u)));
  check('管理台 JS 没有把管理口令写进前端', !/FEEDBACK_ADMIN_TOKEN\s*[:=]\s*['"]/.test(jsFile + htmlFile));
  check('管理台 CSS 使用年轮主题变量并定义抽屉', cssFile.includes('var(--accent)') && cssFile.includes('.fba-drawer'));
  check('反馈视图有进入管理台入口，且不再写「不会上传到外部服务」', /href=\"\/admin\/feedback\"/.test(fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8')) && !fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8').includes('不会上传到外部服务'));
  const { createServer } = require('../server/server.js');
  let srv = null;
  try {
    srv = await createServer({ baseDir: base, port: 0, host: '127.0.0.1', noBrowser: true, quiet: true });
    const u = 'http://127.0.0.1:' + srv.port;
    const r = await fetch(u + '/admin/feedback');
    const body = await r.text();
    check('GET /admin/feedback → 200 且返回管理台 HTML', r.status === 200 && body.includes('<title>反馈管理台') && body.includes('/feedback-admin.js'));
    const r2 = await fetch(u + '/feedback-admin.js');
    check('GET /feedback-admin.js → 200', r2.status === 200 && (await r2.text()).includes('admin/list'));
    const r3 = await fetch(u + '/feedback-admin.css');
    check('GET /feedback-admin.css → 200', r3.status === 200 && (await r3.text()).includes('.fba-drawer'));
  } finally { if (srv) await srv.close(); try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) { } }
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (failures.length) console.log('失败：\n  - ' + failures.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
