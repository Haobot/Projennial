#!/usr/bin/env node
/**
 * dsh-plugin-smoke.js —— dsh 插件契约冒烟测试（无需安装 dsh、无需 GUI）。
 *
 * 与 desktop-embed.js 同思路：不依赖外部服务，用假 ctx 加载真实插件入口，
 * 钉住那些"打包/安装后才暴露"的点：
 *
 *   1. vendor 一致性：插件包内嵌的 server/、web/、config.default.json
 *      必须与仓库源头逐字节一致（改了源头忘了跑 tools/sync-dsh-plugin.js 会在这里红）
 *   2. apply(ctx) 后 effect 被注册，内嵌服务真实启动（port:0 拿到端口）
 *   3. /pm 包装页返回 HTML，iframe 指向内嵌服务真实 URL
 *   4. /pm/info 返回 JSON 直连地址
 *   5. dispose（插件卸载）后：路由被注销、内嵌服务真正关闭（端口不再响应）
 *   6. 无 webServer 服务时优雅降级（只打印 URL，不抛异常）
 *
 * 用法：node tests/dsh-plugin-smoke.js
 */

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_DIR = path.join(ROOT, 'dsh-plugin-projectmonitor');

let pass = 0, fail = 0;

function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  ' + extra : '')); }
}

function section(t) { console.log('\n── ' + t + ' ──'); }

function mkTmp(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pm-dsh-' + tag + '-'));
}

function rmrf(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { } }

function hashTree(dir, rel = '') {
  const out = {};
  const abs = path.join(dir, rel);
  if (fs.statSync(abs).isFile()) {
    out[rel] = crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex');
    return out;
  }
  for (const f of fs.readdirSync(abs)) {
    const r = rel ? rel + '/' + f : f;
    const st = fs.statSync(path.join(abs, f));
    if (st.isDirectory()) Object.assign(out, hashTree(dir, r));
    else out[r] = crypto.createHash('sha1').update(fs.readFileSync(path.join(abs, f))).digest('hex');
  }
  return out;
}

function req(url, opts = {}) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ error: 'bad url' }); }
    const r = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      method: opts.method || 'GET'
    }, (res) => {
      let buf = '';
      res.on('data', (c) => buf += c);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch (e) { }
        resolve({ status: res.statusCode, json, raw: buf });
      });
    });
    r.on('error', (e) => resolve({ error: e.code || e.message }));
    r.setTimeout(8000, () => { r.destroy(); resolve({ error: 'timeout' }); });
    r.end();
  });
}

/** 造一个假 Cordis ctx：effect 立即执行并记录 dispose，webServer.register 记录路由 */
function makeCtx() {
  const ctx = {
    _effectDispose: null,
    _registered: null,
    _routeDisposed: false,
    _logs: [],
    effect(fn, label) {
      this._effectLabel = label;
      this._effectDispose = fn();
    },
    logger: {
      info: (m) => ctx._logs.push(['info', m]),
      warn: (m) => ctx._logs.push(['warn', m]),
    },
    webServer: {
      register(opts) {
        ctx._registered = opts;
        return () => { ctx._routeDisposed = true; };
      }
    }
  };
  return ctx;
}

/** 直接调用插件注册的 /pm 路由 handler（模拟 dsh webServer 把请求转给它） */
function callRoute(ctx, pathname) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      headers: {},
      writeHead(status, headers) { this.statusCode = status; Object.assign(this.headers, headers); },
      end(body) {
        let json = null;
        try { json = JSON.parse(body); } catch (e) { }
        resolve({ status: this.statusCode, headers: this.headers, body: String(body || ''), json });
      }
    };
    ctx._registered.handler({ url: pathname }, res);
  });
}

async function main() {
  console.log('ProjectMonitor dsh 插件契约冒烟测试');

  // ============================================================
  section('1. vendor 一致性（插件副本 vs 仓库源头）');
  const syncPairs = [
    ['server', 'pm/server'],
    ['web', 'pm/web'],
    ['config.default.json', 'pm/config.default.json'],
  ];
  let syncOk = true;
  for (const [srcRel, dstRel] of syncPairs) {
    const src = path.join(ROOT, srcRel);
    const dst = path.join(PLUGIN_DIR, dstRel);
    if (!fs.existsSync(dst)) { ok('副本存在：' + dstRel, false, '缺失'); syncOk = false; continue; }
    const hSrc = hashTree(src);
    const hDst = hashTree(dst);
    const diff = Object.keys(hSrc).filter(k => hSrc[k] !== hDst[k]);
    const extra = Object.keys(hDst).filter(k => !(k in hSrc));
    ok('逐字节一致：' + dstRel, diff.length === 0 && extra.length === 0,
      diff.concat(extra).slice(0, 3).join(',') || (Object.keys(hSrc).length + ' 个文件'));
    if (diff.length || extra.length) syncOk = false;
  }
  if (!syncOk) console.log('  → 请先运行：node tools/sync-dsh-plugin.js');

  // ============================================================
  section('2. 加载插件并启动（假 ctx，真实内嵌服务）');
  const plugin = await import(require('node:url').pathToFileURL(path.join(PLUGIN_DIR, 'index.js')).href);
  ok('导出 name', typeof plugin.name === 'string' && plugin.name.length > 0, plugin.name);
  ok('导出 apply 函数', typeof plugin.apply === 'function');

  const baseDir = mkTmp('a');
  process.env.DSH_PM_DATA_DIR = baseDir;
  const ctx = makeCtx();
  let applyThrew = null;
  try { plugin.apply(ctx); } catch (e) { applyThrew = e; }
  ok('apply(ctx) 不抛异常', !applyThrew, applyThrew && String(applyThrew.message));

  // 等 effect 里的异步启动完成（通过日志判断）
  let waited = 0;
  while (!ctx._registered && waited < 5000) { await new Promise(r => setTimeout(r, 50)); waited += 50; }
  ok('effect 被注册并执行', typeof ctx._effectDispose === 'function', ctx._effectLabel);
  ok('webServer.register 被调用（prefix=/pm）',
    !!ctx._registered && ctx._registered.kind === 'prefix' && ctx._registered.path === '/pm');

  const info = await callRoute(ctx, '/pm/info');
  ok('/pm/info 返回 200 JSON', info.status === 200 && info.body.includes('"url"'));
  const innerUrl = info.json && info.json.url;
  ok('info.url 是 127.0.0.1 真实地址', /^http:\/\/127\.0\.0\.1:\d+$/.test(innerUrl || ''), innerUrl);
  ok('数据目录为注入的 DSH_PM_DATA_DIR', info.json && info.json.baseDir === baseDir);

  const wrap = await callRoute(ctx, '/pm/');
  ok('/pm/ 包装页含指向内嵌服务的 iframe', wrap.status === 200 && wrap.body.includes('iframe src="' + innerUrl + '"'));

  const health = await req(innerUrl + '/api/health');
  ok('内嵌服务 /api/health 可达', health.status === 200);
  ok('CSV 落在注入数据目录', fs.existsSync(path.join(baseDir, 'data', 'projects.csv')));

  // ============================================================
  section('3. dispose：路由注销 + 服务关闭');
  const disposeResult = ctx._effectDispose();
  ok('dispose 返回值存在（promise）', disposeResult && typeof disposeResult.then === 'function');
  await disposeResult;
  await new Promise(r => setTimeout(r, 300));
  ok('路由被注销', ctx._routeDisposed === true);
  const after = await req(innerUrl + '/api/health');
  ok('关闭后端口不再响应', !!after.error, after.error || '仍可连接');
  ok('启动日志已写入（onLog → ctx.logger）', ctx._logs.length > 0, ctx._logs.length + ' 条');

  // ============================================================
  section('4. 无 webServer 服务时优雅降级');
  const baseDir2 = mkTmp('b');
  process.env.DSH_PM_DATA_DIR = baseDir2;
  const ctx2 = makeCtx();
  ctx2.webServer = undefined;
  let apply2Threw = null;
  try { plugin.apply(ctx2); } catch (e) { apply2Threw = e; }
  ok('apply 不抛异常', !apply2Threw);
  waited = 0;
  while (!ctx2._logs.some(l => l[0] === 'warn' && l[1].includes('服务地址')) && waited < 5000) {
    await new Promise(r => setTimeout(r, 50)); waited += 50;
  }
  const warnLog = ctx2._logs.find(l => l[0] === 'warn');
  ok('打出降级 warn 日志', !!warnLog, warnLog ? warnLog[1] : '无');
  ok('未注册任何路由', ctx2._registered === null);
  await ctx2._effectDispose();

  rmrf(baseDir); rmrf(baseDir2);

  // ============================================================
  console.log('\n' + '='.repeat(46));
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  console.log('='.repeat(46));
  process.exit(fail ? 1 : 0);
}

main().catch(e => {
  console.error('\n测试异常中断：', e);
  process.exit(1);
});
