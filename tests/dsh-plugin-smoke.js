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
const PLUGIN_DIR = path.join(ROOT, 'dsh-projennial');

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
    const body = opts.body !== undefined ? JSON.stringify(opts.body) : null;
    const headers = {};
    if (body) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(body); }
    const r = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      method: opts.method || 'GET', headers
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
    if (body) r.write(body);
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
    _aiCalls: [],
    _aiSelection: { provider: 'fake-provider', model: 'fake-model' },
    get(name) {
      if (name === 'llm') return {
        stream(options) {
          ctx._aiCalls.push(options);
          return (async function* () {
            const txt = options.messages && options.messages[0] && options.messages[0].content && options.messages[0].content[0]
              ? String(options.messages[0].content[0].text || '') : '';
            const m = txt.match(/project_id=([0-9a-f]{32})/);
            const payload = { summary: '插件桥接测试', items: [
              { project_id: m ? m[1] : '', kind: 'note', title: '插件桥接备注', detail: '来自假 DSH LLM', priority: '', task_type: '', acceptance: '', reason: '桥接验证' }
            ] };
            yield { type: 'text-delta', text: '```json\n' + JSON.stringify(payload) + '\n```' };
            yield { type: 'finish', reason: { kind: 'stop' } };
          })();
        }
      };
      if (name === 'agentDefaultModel') return { currentSelection: () => ctx._aiSelection };
      return undefined;
    },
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
function callRoute(ctx, pathname, extraReq) {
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
    ctx._registered.handler(Object.assign({ url: pathname }, extraReq || {}), res);
  });
}

async function main() {
  console.log('Projennial dsh 插件契约冒烟测试');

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
  process.env.DSH_PROJENNIAL_DATA_DIR = baseDir;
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
  ok('数据目录为注入的 DSH_PROJENNIAL_DATA_DIR', info.json && info.json.baseDir === baseDir);

  const wrap = await callRoute(ctx, '/pm/');
  ok('/pm/ 包装页含指向内嵌服务的 iframe', wrap.status === 200 && wrap.body.includes('iframe src="' + innerUrl + '"'));
  // 内嵌服务与 DSH 跨源：iframe 必须显式委托 clipboard-write，否则「复制提示词」会被 Permissions Policy 拒绝
  ok('/pm/ 包装页的 iframe 委托 clipboard-write', /<iframe\b[^>]*\ballow="clipboard-write"/.test(wrap.body));

  const health = await req(innerUrl + '/api/health');
  ok('内嵌服务 /api/health 可达', health.status === 200);
  ok('CSV 落在注入数据目录', fs.existsSync(path.join(baseDir, 'data', 'projects.csv')));

  // 插件入口 → createServer({ inspirationAi }) → 当前 DSH 默认模型（假 ctx 的 llm/defaultModel）
  const aiInfo = await req(innerUrl + '/api/inspirations');
  ok('灵感 AI 状态来自 DSH 当前默认模型',
    aiInfo.status === 200 && aiInfo.json && aiInfo.json.data.ai.available === true
    && aiInfo.json.data.ai.channel === 'dsh' && aiInfo.json.data.ai.provider === 'fake-provider' && aiInfo.json.data.ai.model === 'fake-model',
    JSON.stringify((aiInfo.json && aiInfo.json.data && aiInfo.json.data.ai) || aiInfo));
  const aiRes = await req(innerUrl + '/api/inspirations', { method: 'POST', body: { text: '插件桥接测试：记录一条备注' } });
  ok('经插件桥提交灵感并解析归档成功',
    aiRes.status === 200 && aiRes.json && aiRes.json.ok && aiRes.json.data.record.status === 'done'
    && aiRes.json.data.record.channel === 'dsh' && aiRes.json.data.record.model === 'fake-model' && aiRes.json.data.items.length === 1,
    JSON.stringify(aiRes.json).slice(0, 220));
  ok('插件桥请求使用当前选择、不传 tools 且只带文本消息',
    ctx._aiCalls.length === 1 && ctx._aiCalls[0].provider === 'fake-provider' && ctx._aiCalls[0].model === 'fake-model'
    && !('tools' in ctx._aiCalls[0]) && ctx._aiCalls[0].messages[0].content[0].type === 'text');
  const aiNotes = await req(innerUrl + '/api/notes');
  ok('插件桥提交的备注已写入项目备注列表',
    aiNotes.status === 200 && aiNotes.json && aiNotes.json.ok && aiNotes.json.data.some(n => n.title === '插件桥接备注'));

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
  process.env.DSH_PROJENNIAL_DATA_DIR = baseDir2;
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

  // ============================================================
  section('5. 兜底页：内嵌服务起不来时 /pm 不白屏（真失败，不是假 ctx）');
  // 伪造一个必然失败的启动：把数据目录挂在一个「文件」下面，
  // Store 构造里的 mkdirSync 会 ENOTDIR → createServer 拒绝 → phase=failed。
  // 这条走的是真实启动路径，能证明「路由先注册、服务后启动」确实成立。
  const blockRoot = mkTmp('block');
  const blocker = path.join(blockRoot, 'iam-a-file');
  fs.writeFileSync(blocker, 'x');
  process.env.DSH_PROJENNIAL_DATA_DIR = path.join(blocker, 'data');
  const ctx3 = makeCtx();
  let apply3Threw = null;
  try { plugin.apply(ctx3); } catch (e) { apply3Threw = e; }
  ok('启动失败时 apply 也不抛异常（异常不冒泡拖垮 profile）', !apply3Threw, apply3Threw && String(apply3Threw.message));

  let waited3 = 0;
  while (!ctx3._registered && waited3 < 5000) { await new Promise(r => setTimeout(r, 50)); waited3 += 50; }
  ok('启动失败也注册了 /pm 路由（所以能看到兜底页而不是 dsh 的 404）',
    !!ctx3._registered && ctx3._registered.path === '/pm');

  // 等 phase 落定到 failed
  let info3 = null, waited3b = 0;
  while (waited3b < 8000) {
    info3 = await callRoute(ctx3, '/pm/info');
    if (info3.json && info3.json.phase === 'failed') break;
    await new Promise(r => setTimeout(r, 100)); waited3b += 100;
  }
  ok('/pm/info 报 phase=failed', !!info3.json && info3.json.phase === 'failed', info3.json && info3.json.phase);
  ok('/pm/info 带上失败原因', !!(info3.json && info3.json.error), info3.json && String(info3.json.error).slice(0, 120));
  ok('/pm/info 的 ok=false', info3.json && info3.json.ok === false);
  ok('失败时 healthy=false', info3.json && info3.json.healthy === false);

  const fb = await callRoute(ctx3, '/pm/');
  ok('/pm/ 仍返回 200 兜底页（不是 404、不是空白 iframe）', fb.status === 200 && !fb.body.includes('iframe src='));
  ok('兜底页写明「启动失败」并带原因', fb.body.includes('启动失败') && fb.body.includes('iam-a-file'));
  ok('兜底页给出排查入口 /pm/info', fb.body.includes('/pm/info'));
  ok('兜底页有「重试」按钮', fb.body.includes('重试'));
  await ctx3._effectDispose();
  rmrf(blockRoot);

  // ============================================================
  section('6. 渲染纯函数：转义、直连出口、探测超时（_internals 定点验证）');
  const it = plugin._internals;
  ok('导出 _internals 供定点验证', !!it && typeof it.wrapHtml === 'function' && typeof it.fallbackHtml === 'function');

  const wrap2 = it.wrapHtml('http://127.0.0.1:9999', '9.9.9');
  ok('包装页含「在新标签页打开」且指向内嵌服务',
    wrap2.includes('在新标签页打开') && wrap2.includes('href="http://127.0.0.1:9999"') && wrap2.includes('target="_blank"'));
  ok('包装页顶栏带版本', wrap2.includes('9.9.9'));
  // 自带 favicon：否则浏览器会向 dsh 外壳要 /favicon.ico 拿到 404，控制台一直有一条红
  ok('包装页自带 favicon 指向内嵌服务', wrap2.includes('rel="icon" href="http://127.0.0.1:9999/icon.svg"'));

  // 错误信息可能夹带路径/引号/标签 —— 必须转义，否则兜底页自己成了注入点
  const hostile = it.fallbackHtml({
    title: '<script>alert(1)</script>',
    reason: '路径 <img src=x onerror=alert(2)> "引号"',
    url: 'http://127.0.0.1:1/?a="b"',
    baseDir: 'C:\\x&y',
    version: '1.0'
  });
  ok('兜底页转义 title 里的标签', !hostile.includes('<script>alert(1)') && hostile.includes('&lt;script&gt;'));
  ok('兜底页转义 reason 里的标签', !hostile.includes('<img src=x') && hostile.includes('&lt;img'));
  ok('兜底页转义属性里的引号', !hostile.includes('href="http://127.0.0.1:1/?a="b""'));
  ok('兜底页转义 baseDir 里的 &', hostile.includes('C:\\x&amp;y'));

  // 探测必须收敛：没人监听 → ok:false 且给原因，绝不抛、绝不挂死
  const t0 = Date.now();
  const dead = await it.probeHealth('http://127.0.0.1:1', 800);
  ok('probeHealth 对死端口返回 ok:false 且带原因', dead.ok === false && !!dead.reason, dead.reason);
  ok('probeHealth 不挂死（<2s）', Date.now() - t0 < 2000, (Date.now() - t0) + 'ms');

  // ============================================================
  section('7. 远程访问：别给一个注定打不开的 iframe');
  // 内嵌服务只监听宿主回环地址。远程浏览器的 127.0.0.1 指的是它自己，
  // 而服务端健康探测却一定是好的 —— 只看探测结果就会渲染一个坏掉的 iframe。
  const baseDir3 = mkTmp('c');
  process.env.DSH_PROJENNIAL_DATA_DIR = baseDir3;
  const ctx4 = makeCtx();
  plugin.apply(ctx4);
  let waited4 = 0;
  while (!ctx4._registered && waited4 < 5000) { await new Promise(r => setTimeout(r, 50)); waited4 += 50; }
  let info4 = null, w4 = 0;
  while (w4 < 8000) {
    info4 = await callRoute(ctx4, '/pm/info');
    if (info4.json && info4.json.phase === 'ready') break;
    await new Promise(r => setTimeout(r, 100)); w4 += 100;
  }
  ok('（前置）服务已就绪', !!info4.json && info4.json.phase === 'ready', info4.json && info4.json.phase);

  for (const [addr, label] of [['127.0.0.1', 'IPv4 回环'], ['::1', 'IPv6 回环'], ['::ffff:127.0.0.1', 'IPv4-mapped 回环']]) {
    const p = await callRoute(ctx4, '/pm/', { socket: { remoteAddress: addr } });
    ok(label + '访问 → 正常嵌 iframe', p.status === 200 && p.body.includes('iframe src='), addr);
  }
  const remotePage = await callRoute(ctx4, '/pm/', { socket: { remoteAddress: '192.168.3.50' } });
  ok('远程访问 → 不嵌 iframe', remotePage.status === 200 && !remotePage.body.includes('iframe src='));
  ok('远程访问 → 写明只能在宿主机打开', remotePage.body.includes('只能在 DSH 所在的那台电脑上打开'));
  ok('远程访问 → 不显示无意义的重试/直连按钮',
    !remotePage.body.includes('>重试<') && !remotePage.body.includes('直接打开内嵌服务'));
  ok('远程访问 → 提醒不要暴露到局域网', remotePage.body.includes('没有访问口令'));
  ok('远程访问 → /pm/info 仍如实报 healthy（服务端视角没坏）',
    (await callRoute(ctx4, '/pm/info')).json.healthy === true);
  await ctx4._effectDispose();
  rmrf(baseDir3);

  // ============================================================
  section('8. Cordis 配置 schema（Standard Schema v1）与优先级');
  const std = plugin.Config && plugin.Config['~standard'];
  ok('导出 Config 且是 standard-schema 形状', !!std && typeof std.validate === 'function');
  ok('声明 version=1 与 vendor', !!std && std.version === 1 && typeof std.vendor === 'string',
    std && (std.version + ' / ' + std.vendor));

  const vres = std.validate({ dataDir: ' D:\\pm  ', port: '8790' });
  ok('validate 不同步返回 Promise（cordis 不支持异步校验）', !(vres && typeof vres.then === 'function'));
  ok('接受合法配置：去空白 + 接受数字字符串',
    !vres.issues && vres.value.dataDir === 'D:\\pm' && vres.value.port === 8790, JSON.stringify(vres.value));

  const empty = std.validate(undefined);
  ok('无配置时填默认值（dataDir 空串 / port 0）',
    !empty.issues && empty.value.dataDir === '' && empty.value.port === 0, JSON.stringify(empty.value));

  const bad1 = std.validate({ port: 99999 });
  ok('越界 port 被拒且带字段路径', !!bad1.issues && bad1.issues[0].path[0] === 'port', JSON.stringify(bad1.issues));
  const bad2 = std.validate({ datDir: 'typo' });
  ok('拼错的键被拒（不静默失效）', !!bad2.issues && /datDir/.test(bad2.issues[0].message), JSON.stringify(bad2.issues));
  const bad3 = std.validate({ dataDir: 123 });
  ok('dataDir 非字符串被拒', !!bad3.issues, JSON.stringify(bad3.issues));

  // 配置要真的被 apply 用上，并且压过环境变量（此处 env 仍指向上面的 baseDir）
  const baseDir5 = mkTmp('cfg');
  process.env.DSH_PROJENNIAL_DATA_DIR = baseDir;
  const ctx5 = makeCtx();
  plugin.apply(ctx5, { dataDir: baseDir5, port: 0 });
  let w5 = 0, info5 = null;
  while (!ctx5._registered && w5 < 5000) { await new Promise(r => setTimeout(r, 50)); w5 += 50; }
  let w5b = 0;
  while (w5b < 8000) {
    info5 = await callRoute(ctx5, '/pm/info');
    if (info5.json && info5.json.phase === 'ready') break;
    await new Promise(r => setTimeout(r, 100)); w5b += 100;
  }
  ok('配置里的 dataDir 生效（压过 DSH_PROJENNIAL_DATA_DIR）',
    !!info5.json && info5.json.baseDir === baseDir5, info5.json && info5.json.baseDir);
  ok('回传数据目录来源为「插件配置」', !!info5.json && info5.json.dataDirSource === '插件配置',
    info5.json && info5.json.dataDirSource);
  ok('CSV 落在配置指定的目录', fs.existsSync(path.join(baseDir5, 'data', 'projects.csv')));
  await ctx5._effectDispose();
  rmrf(baseDir5);

  // 从旧版 ProjectMonitor 升级：旧的 DSH_PM_DATA_DIR 仍应被接受（优先级低于新变量）
  {
    const legacyEnvDir = mkTmp('legacyenv');
    const savedNew = process.env.DSH_PROJENNIAL_DATA_DIR;
    const savedOld = process.env.DSH_PM_DATA_DIR;
    delete process.env.DSH_PROJENNIAL_DATA_DIR;
    process.env.DSH_PM_DATA_DIR = legacyEnvDir;
    const ctx6 = makeCtx();
    plugin.apply(ctx6);
    let w6 = 0, info6 = null;
    while (!ctx6._registered && w6 < 5000) { await new Promise(r => setTimeout(r, 50)); w6 += 50; }
    let w6b = 0;
    while (w6b < 8000) {
      info6 = await callRoute(ctx6, '/pm/info');
      if (info6.json && info6.json.phase === 'ready') break;
      await new Promise(r => setTimeout(r, 100)); w6b += 100;
    }
    ok('旧环境变量 DSH_PM_DATA_DIR 仍兼容', !!info6.json && info6.json.baseDir === legacyEnvDir, info6.json && info6.json.baseDir);
    ok('旧环境变量来源标注「旧版兼容」', !!info6.json && /旧版兼容/.test(info6.json.dataDirSource || ''), info6.json && info6.json.dataDirSource);
    await ctx6._effectDispose();
    rmrf(legacyEnvDir);
    if (savedNew === undefined) delete process.env.DSH_PROJENNIAL_DATA_DIR; else process.env.DSH_PROJENNIAL_DATA_DIR = savedNew;
    if (savedOld === undefined) delete process.env.DSH_PM_DATA_DIR; else process.env.DSH_PM_DATA_DIR = savedOld;
  }

  // ============================================================
  section('9. 客户端半侧（侧栏入口 + 滑出抽屉）的静态契约');
  // 这一段钉的是「手写客户端 bundle」最容易踩死、又最难在服务端发现的三件事：
  //   ① package.json 没声明 exports["./client"] → DSH 根本发现不了它；
  //   ② dsh.client.inject（DSH 0.3）是客户端**包依赖边**，只能写真实包名；
  //      Cordis 的**服务注入**写在客户端模块导出的 inject（这里必须是 'slots'）——
  //      两者写反的表现是 pending / 不激活（0.1.x 实测踩过）；
  //   ③ bundle 里 require 了外壳没播种的模块 → 加载即崩。
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'package.json'), 'utf8'));
  const clientRel = pkg.exports && pkg.exports['./client'];
  ok('package.json 声明 exports["./client"]', typeof clientRel === 'string', String(clientRel));
  ok('dsh.client.platform 为 web', pkg.dsh && pkg.dsh.client && pkg.dsh.client.platform === 'web');
  ok('dsh.client.inject 声明插槽所属客户端包（DSH 0.3 的包依赖边语义）',
    !!(pkg.dsh && pkg.dsh.client && Array.isArray(pkg.dsh.client.inject)
      && pkg.dsh.client.inject.indexOf('@deepseek-ai/dsh-client-ui-sidebar') >= 0
      && pkg.dsh.client.inject.indexOf('@deepseek-ai/dsh-client-ui-layout') >= 0
      && pkg.dsh.client.inject.indexOf('slots') < 0),
    JSON.stringify(pkg.dsh && pkg.dsh.client && pkg.dsh.client.inject));
  ok('files 白名单包含 lib/（漏了就不进包）',
    Array.isArray(pkg.files) && pkg.files.indexOf('lib/') >= 0, JSON.stringify(pkg.files));

  const clientPath = path.join(PLUGIN_DIR, String(clientRel || 'lib/client.js').replace(/^\.\//, ''));
  ok('客户端 bundle 存在', fs.existsSync(clientPath), clientRel);
  let clientSrc = '';
  try { clientSrc = fs.readFileSync(clientPath, 'utf8'); } catch (e2) { }
  ok('bundle 走惰性 CJS factory 契约（window.__ModuleLoader__.load）',
    clientSrc.indexOf('window.__ModuleLoader__.load(') >= 0 && clientSrc.indexOf('factory:') >= 0);
  ok('bundle 注册的 id 与包名一致',
    clientSrc.indexOf("id: '" + pkg.name + "'") >= 0);
  ok('客户端模块导出的 inject 用服务名 slots（Cordis 服务注入仍走这里）',
    clientSrc.indexOf("const inject = ['slots']") >= 0);

  // 只允许 base 里播种的模块；多 require 一个就可能在浏览器里直接崩
  const ALLOWED = ['react', 'react/jsx-runtime'];
  const reqs = [];
  const reReq = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let mm;
  while ((mm = reReq.exec(clientSrc)) !== null) if (reqs.indexOf(mm[1]) < 0) reqs.push(mm[1]);
  const badReqs = reqs.filter((x) => ALLOWED.indexOf(x) < 0);
  ok('bundle 只 require 外壳统一播种的模块', badReqs.length === 0,
    badReqs.length ? ('越界: ' + badReqs.join(', ')) : reqs.join(', '));

  ok('注册进 sidebar.footer.action（侧栏底部动作位）',
    clientSrc.indexOf("'sidebar.footer.action'") >= 0);
  ok('抽屉注册进 shell.overlay（框架级浮层，不是 portal 到 body）',
    clientSrc.indexOf("'shell.overlay'") >= 0 && clientSrc.indexOf('createPortal') < 0);
  ok('列表插槽的条目都带了必需的 id',
    (clientSrc.match(/name: '(sidebar\.footer\.action|shell\.overlay)', id: '/g) || []).length === 2);

  // 抽屉头部图标化 + 点外部折叠 + 右缘拉杆（用户明确要的三条交互契约）
  ok('头部操作按钮走 IconBtn（不再用文字按钮）',
    clientSrc.indexOf('h(IconBtn,') >= 0 && clientSrc.indexOf("className: 'pm-btn'") < 0);
  const icons = ['refresh', 'external', 'expand', 'shrink', 'close', 'pull'];
  ok('图标定义齐全（刷新/新标签/全屏/还原/关闭/拉杆）',
    icons.every((k) => clientSrc.indexOf(k + ": '") >= 0),
    icons.filter((k) => clientSrc.indexOf(k + ": '") < 0).join(',') || 'all');
  ok('图标按钮保留 title/aria（没有文字也能悬停提示 + 读屏）',
    clientSrc.indexOf("'aria-label': props.title") >= 0 && clientSrc.indexOf('title: props.title') >= 0);
  ok('点抽屉外部折叠（document mousedown 捕获阶段）',
    clientSrc.indexOf("document.addEventListener('mousedown', onDown, true)") >= 0);
  ok('外部点击排除抽屉/侧栏入口/拉杆自身（否则开了立刻被关掉）',
    clientSrc.indexOf("closest('.pm-drawer')") >= 0 && clientSrc.indexOf("closest('.pm-entry')") >= 0
      && clientSrc.indexOf("closest('.pm-handle')") >= 0);
  ok('折叠态渲染右缘拉杆 .pm-handle', clientSrc.indexOf("className: 'pm-handle'") >= 0);
  const flatCss = clientSrc.replace(/\s+/g, '');
  ok('拉杆固定贴右缘且竖直居中', flatCss.indexOf('.pm-handle{position:fixed;right:0;top:50%') >= 0);
  ok('拉杆自己声明 pointer-events:auto（shell.overlay 默认点击穿透）',
    clientSrc.indexOf('.pm-handle{') >= 0 && clientSrc.indexOf('pointer-events:auto') >= 0);

  // Windows 桌面版的标题栏是 .frame::before 上一条 -webkit-app-region:drag 的几何区域，
  // Electron 不看 z-index：悬浮抽屉若从 top:0 起，顶栏「锁定」等按钮的点击会被拖动区吞掉。
  ok('悬浮抽屉从标题栏下方开始（top 用 --dsh-frame-top-clearance，普通网页为 0）',
    flatCss.indexOf('.pm-drawer{position:fixed;top:var(--dsh-frame-top-clearance,0px);') >= 0);
  ok('抽屉/嵌顶面板都声明 -webkit-app-region:no-drag（顶栏按钮可点）',
    /\.pm-drawer\{[^}]*-webkit-app-region:no-drag/.test(flatCss)
      && /\.pm-dock\{[^}]*-webkit-app-region:no-drag/.test(flatCss));

  // 拖动左缘调宽：必须用 pointer capture。只用 document 的 mousemove/mouseup 时，
  // 指针滑进抽屉里的 iframe 后事件被 iframe 的文档吃掉，收不到 mouseup 的拖拽会话
  // 结束不了 —— 松开按键后再往左移，抽屉会继续变宽。
  ok('调宽手柄走 pointer capture（不再挂 document 的 mousemove/mouseup）',
    clientSrc.indexOf('setPointerCapture(e.pointerId)') >= 0
      && clientSrc.indexOf('releasePointerCapture(d.pointerId)') >= 0
      && clientSrc.indexOf("document.addEventListener('mousemove'") < 0
      && clientSrc.indexOf("document.addEventListener('mouseup'") < 0);
  ok('调宽手柄绑定 pointerdown/move/up/cancel/lostpointercapture',
    ['onPointerDown: onGripDown', 'onPointerMove: onGripMove', 'onPointerUp: onGripUp',
      'onPointerCancel: onGripUp', 'onLostPointerCapture: onGripUp']
      .every((x) => clientSrc.indexOf(x) >= 0));
  ok('关抽屉/卸载时清理拖拽会话（endDrag 幂等收尾）',
    clientSrc.indexOf('if (!s.open) endDrag();') >= 0
      && clientSrc.indexOf('() => () => endDrag()') >= 0);
  ok('抽屉内嵌 iframe 也声明 allow="clipboard-write"（否则跨源 iframe 写不了剪贴板）',
    clientSrc.indexOf("allow: 'clipboard-write'") >= 0 && clientSrc.indexOf("className: 'pm-frame'") >= 0);

  // 自动隐藏的「保持显示」闸门（数据丢失修复）：必须同时满足「光标确实离开」+「没有输入文字」
  ok('内页通过 pm:drawer-hold 上报保持状态（焦点 / 指针 / 文字）',
    clientSrc.indexOf("data.type === 'pm:drawer-hold'") >= 0
      && clientSrc.indexOf('hold: { focus: false, pointer: false, text: false }') >= 0);
  ok('自动隐藏前检查 hold：焦点 / 指针 / 文字任一为真都不隐藏',
    clientSrc.indexOf('if (h.focus || h.pointer || h.text) return true;') >= 0
      && clientSrc.indexOf('if (held()) { arm(); return; }') >= 0);
  ok('自动隐藏 effect 依赖 hold 与 nonce（保持状态变化 / 重载内页会重新计时）',
    clientSrc.indexOf('}, [s.mode, s.open, s.hold, s.nonce]);') >= 0);
  ok('关闭或重载内页后清空旧 hold（等新内页重新上报）',
    clientSrc.indexOf('setState({ hold: { focus: false, pointer: false, text: false } });') >= 0);
  ok('自动隐藏提示文案说明新条件（光标离开且无输入）',
    clientSrc.indexOf('光标离开且无输入时自动隐藏') >= 0);

  // 用户反馈入口：抽屉顶栏的反馈按钮 → postMessage 通知内嵌页切到反馈视图
  ok('抽屉顶栏有「反馈建议」按钮（IconBtn + feedback 图标）',
    clientSrc.indexOf("icon: 'feedback'") >= 0 && clientSrc.indexOf("L('反馈建议', 'Send feedback')") >= 0);
  ok('点击反馈按钮只向 bridgeInnerWin 发送 pm:open-feedback',
    clientSrc.indexOf("type: 'pm:open-feedback'") >= 0
      && clientSrc.indexOf('bridgeInnerWin.postMessage') >= 0
      && clientSrc.indexOf('if (!bridgeInnerWin) return false;') >= 0);

  // 抽屉内嵌用 ?embed=1：宿主侧必须真的省掉那条顶栏，否则抽屉里会有两条杠
  const ctx6 = makeCtx();
  process.env.DSH_PROJENNIAL_DATA_DIR = mkTmp('emb');
  plugin.apply(ctx6);
  let w6 = 0;
  while (!ctx6._registered && w6 < 5000) { await new Promise(r => setTimeout(r, 50)); w6 += 50; }
  let w6b = 0, info6 = null;
  while (w6b < 8000) {
    info6 = await callRoute(ctx6, '/pm/info');
    if (info6.json && info6.json.phase === 'ready') break;
    await new Promise(r => setTimeout(r, 100)); w6b += 100;
  }
  const plain = await callRoute(ctx6, '/pm/');
  const embed = await callRoute(ctx6, '/pm/?embed=1');
  ok('普通 /pm/ 带顶栏', plain.body.indexOf('class="bar"') >= 0 && plain.body.indexOf('在新标签页打开') >= 0);
  ok('?embed=1 省掉顶栏但仍嵌 iframe',
    embed.body.indexOf('class="bar"') < 0 && embed.body.indexOf('iframe src=') >= 0);
  ok('?embed=1 时 iframe 仍带 allow="clipboard-write"', /<iframe\b[^>]*\ballow="clipboard-write"/.test(embed.body));
  ok('?embed=1 时 iframe 撑满高度',
    embed.body.indexOf('iframe{height:100vh') >= 0);
  await ctx6._effectDispose();

  // ============================================================
  section('10. DSH 插件页展示元信息（名称 + 图标）');
  ok('package.json 的包名是 dsh-projennial', pkg.name === 'dsh-projennial', String(pkg.name));
  // DSH 从 locale/*.json 的 meta 读取标题/描述，从 package.json.icon 读图标；
  // 缺失时会退回包名 dsh-projennial 和默认插画。这里钉死这两项展示契约。
  ok('package.json 的 icon 指向 /pm 年轮 p 品牌图标 pm/web/icon.svg',
    pkg.icon === './pm/web/icon.svg', String(pkg.icon));
  ok('package.json 导出 locale 字典（DSH 通过 ./locale/en.json 发现）',
    !!pkg.exports && pkg.exports['./locale/*.json'] === './locale/*.json');
  ok('files 白名单包含 locale/*.json（打包后元信息不丢）',
    Array.isArray(pkg.files) && pkg.files.indexOf('locale/*.json') >= 0);
  const metaLocales = {};
  for (const lang of ['en', 'zh']) {
    let obj = null;
    try { obj = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locale', lang + '.json'), 'utf8')); } catch (e3) { }
    metaLocales[lang] = obj;
    ok(lang + ' locale 是有效 JSON 且有 meta.title / meta.description',
      !!(obj && obj.meta && typeof obj.meta.title === 'string' && obj.meta.title.trim()
        && typeof obj.meta.description === 'string' && obj.meta.description.trim()),
      obj && obj.meta && obj.meta.title);
  }
  ok('中文插件名用品牌双语名 Projennial · 年轮',
    metaLocales.zh && metaLocales.zh.meta && metaLocales.zh.meta.title === 'Projennial · 年轮',
    metaLocales.zh && metaLocales.zh.meta && metaLocales.zh.meta.title);
  ok('英文插件名用国际品牌名 Projennial',
    metaLocales.en && metaLocales.en.meta && metaLocales.en.meta.title === 'Projennial',
    metaLocales.en && metaLocales.en.meta && metaLocales.en.meta.title);

  ok('files 白名单包含 docs/（meta.detail 与预览图要发布）',
    Array.isArray(pkg.files) && pkg.files.indexOf('docs') >= 0);
  const detailImages = {};
  for (const lang of ['en', 'zh']) {
    const detail = metaLocales[lang] && metaLocales[lang].meta && metaLocales[lang].meta.detail;
    ok(lang + ' locale 的 meta.detail 指向包内 docs/ 的 Markdown',
      typeof detail === 'string' && detail.startsWith('docs/') && /\.md$/i.test(detail), String(detail));
    let detailText = '';
    try { detailText = fs.readFileSync(path.join(PLUGIN_DIR, detail), 'utf8'); } catch (e3) { }
    const detailLines = detailText.split(/\r?\n/).filter(l => l.trim());
    ok(lang + ' 详情文档恰好一行 Markdown 图片',
      detailLines.length === 1 && /^!\[[^\]]+\]\([^)]+\)$/.test(detailLines[0].trim()), detailLines[0]);
    const m = detailLines[0] && detailLines[0].match(/^!\[[^\]]+\]\(([^)\s]+)\)$/);
    const imgFile = m ? path.join(PLUGIN_DIR, path.dirname(detail), m[1]) : '';
    let img = null;
    try { img = imgFile ? fs.readFileSync(imgFile) : null; } catch (e3) { }
    detailImages[lang] = img;
    ok(lang + ' 预览图存在、为 640×300 PNG 且在 1 MiB 内',
      !!img && img.length <= 1024 * 1024 && img.slice(1, 4).toString() === 'PNG'
        && img.readUInt32BE(16) === 640 && img.readUInt32BE(20) === 300,
      img ? img.length + ' bytes' : String(imgFile));
  }
  ok('中英文预览图是各自独立的本地化图片',
    !!detailImages.en && !!detailImages.zh && !detailImages.en.equals(detailImages.zh));

  let iconBuf = null;
  try { iconBuf = fs.readFileSync(path.join(PLUGIN_DIR, String(pkg.icon || '').replace(/^\.\//, ''))); } catch (e3) { }
  ok('展示图标文件存在且在 DSH 的 256 KiB 限制内', !!iconBuf && iconBuf.length <= 256 * 1024,
    iconBuf && (iconBuf.length + ' bytes'));
  const iconSvg = iconBuf ? iconBuf.toString('utf8') : '';
  ok('展示图标是有效、自包含的 SVG（无脚本/外链/样式等）',
    /^<svg\b/.test(iconSvg.trim()) && /viewBox="/.test(iconSvg)
      && !/<script\b|<style\b|<image\b|<foreignObject\b|<text\b|\son\w+\s*=/.test(iconSvg));
  let webIconBuf = null;
  try { webIconBuf = fs.readFileSync(path.join(ROOT, 'web', 'icon.svg')); } catch (e3) { }
  ok('展示图标与 /pm 年轮 p 品牌图标同源（逐字节一致）',
    !!iconBuf && !!webIconBuf && iconBuf.equals(webIconBuf));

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
