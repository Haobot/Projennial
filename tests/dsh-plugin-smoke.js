#!/usr/bin/env node
/**
 * tests/dsh-plugin-smoke.js —— dsh 插件契约冒烟测试（无需安装 dsh、无需 GUI）。
 *
 * 客户端模式（feat/dsh-desktop-client）后钉住：
 *   1. vendor 一致性：dsh-projennial/pm 与仓库源头（供 icon 等附属资源）逐字节一致
 *   2. 插件从 instance.json 发现桌面实例 → /pm 包装页 iframe 指向桌面 URL、/pm/info 有效
 *   3. 未找到实例 → 兜底页不白屏；实例出现 / 消失 / 端口失效 → 下一次请求立即跟上
 *   4. 插件不启动内嵌服务、不写自己的数据目录；dispose 后只注销路由，不关桌面实例
 *   5. DSH 模型桥：插件在 127.0.0.1 发一个带 token 的桥，桌面实例 /api/inspirations
 *      的灵感归类继续用 DSH 当前模型（fake ctx 的 llm/defaultModel）
 *   6. 渲染纯函数：转义 / 探测超时；远程访问不嵌一个必然打不开的 iframe
 *   7. 新 Config schema（instanceFile；旧 dataDir/port 兼容忽略）
 *   8. 客户端半侧静态契约、展示元信息（沿用上一版断言）
 *
 * 用法：node tests/dsh-plugin-smoke.js
 */

'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createServer } = require('../server/server.js');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_DIR = path.join(ROOT, 'dsh-projennial');

let pass = 0, fail = 0;

function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }
function mkTmp(tag) { return fs.mkdtempSync(path.join(os.tmpdir(), 'pm-dsh-' + tag + '-')); }
function rmrf(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { } }
function exists(p) { try { return fs.existsSync(p); } catch (e) { return false; } }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
async function waitFor(fn, timeoutMs, stepMs) {
  const limit = Date.now() + (timeoutMs || 5000);
  while (Date.now() < limit) { try { const v = await fn(); if (v) return v; } catch (e) { } await sleep(stepMs || 50); }
  return null;
}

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
    const headers = Object.assign({}, opts.headers || {});
    if (body) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(body); }
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      method: opts.method || 'GET', headers }, (res) => {
      let buf = '';
      res.on('data', (c) => buf += c);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch (e) { }
        resolve({ status: res.statusCode, json, raw: buf });
      });
    });
    r.on('error', (e) => resolve({ error: e.code || e.message }));
    r.setTimeout(opts.timeoutMs || 8000, () => { r.destroy(); resolve({ error: 'timeout' }); });
    if (body) r.write(body);
    r.end();
  });
}

/** 假 Cordis ctx：effect 立即执行并记录 dispose，webServer.register 记录路由；llm 供模型桥用。 */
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
    effect(fn, label) { this._effectLabel = label; this._effectDispose = fn(); },
    logger: { info: (m) => ctx._logs.push(['info', m]), warn: (m) => ctx._logs.push(['warn', m]) },
    webServer: { register(opts) { ctx._registered = opts; return () => { ctx._routeDisposed = true; }; } }
  };
  return ctx;
}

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
    ctx._registered.handler(Object.assign({ url: pathname, method: 'GET', headers: {}, socket: {} }, extraReq || {}), res);
  });
}

async function main() {
  console.log('Projennial dsh 插件契约冒烟测试（桌面实例客户端模式）');

  const origUpdateCheckEnv = process.env.PM_DSH_UPDATE_CHECK;
  process.env.PM_DSH_UPDATE_CHECK = '0'; // 默认离线；第 8 节单独 stub fetch 验证更新检查

  // ============================================================
  section('1. vendor 一致性（插件副本 vs 仓库源头）');
  const syncPairs = [['server', 'pm/server'], ['web', 'pm/web'], ['config.default.json', 'pm/config.default.json']];
  let syncOk = true;
  for (const [srcRel, dstRel] of syncPairs) {
    const src = path.join(ROOT, srcRel);
    const dst = path.join(PLUGIN_DIR, dstRel);
    if (!fs.existsSync(dst)) { ok('副本存在：' + dstRel, false, '缺失'); syncOk = false; continue; }
    const hSrc = hashTree(src), hDst = hashTree(dst);
    const diff = Object.keys(hSrc).filter(k => hSrc[k] !== hDst[k]);
    const extra = Object.keys(hDst).filter(k => !(k in hSrc));
    ok('逐字节一致：' + dstRel, diff.length === 0 && extra.length === 0, diff.concat(extra).slice(0, 3).join(',') || (Object.keys(hSrc).length + ' 个文件'));
    if (diff.length || extra.length) syncOk = false;
  }
  if (!syncOk) console.log('  → 请先运行：node tools/sync-dsh-plugin.js');

  // ============================================================
  section('2. 桌面实例客户端：发现实例 → /pm → /pm/info');
  const plugin = await import(require('node:url').pathToFileURL(path.join(PLUGIN_DIR, 'index.js')).href);
  ok('导出 name / apply / Config / _internals', typeof plugin.name === 'string' && typeof plugin.apply === 'function' && !!plugin.Config && !!plugin._internals);
  const pluginSrc = fs.readFileSync(path.join(PLUGIN_DIR, 'index.js'), 'utf8');
  ok('不再向内嵌 createServer / createWorkspaceResolver 接线', !pluginSrc.includes('createWorkspaceResolver') && !pluginSrc.includes("require('./pm/server/server.js')"));
  ok('插件源码有桌面实例发现 + 模型桥', pluginSrc.includes('instance.json') && pluginSrc.includes('createInspirationAi') && pluginSrc.includes('dsh-inspiration-bridge.json'));

  const origInstanceEnv = process.env.PM_INSTANCE_FILE;
  const origBridgeEnv = process.env.PM_DSH_BRIDGE_FILE;
  const origDataEnv = process.env.DSH_PROJENNIAL_DATA_DIR;
  delete process.env.PM_DSH_BRIDGE_FILE;

  const instDir = mkTmp('desktop');
  const instFile = path.join(instDir, 'instance.json');
  process.env.PM_INSTANCE_FILE = instFile;
  const inst = await createServer({
    port: 0, baseDir: instDir, noBrowser: true, quiet: true, registerInstance: true,
    peerIdentityFile: path.join(instDir, 'identity.json'), peerPeersFile: path.join(instDir, 'peers.json')
  });
  ok('（前置）隔离桌面实例已启动并注册 instance.json', exists(instFile) && JSON.parse(fs.readFileSync(instFile, 'utf8')).port === inst.port, inst.url);

  const projRes = await req(inst.url + '/api/projects', { method: 'POST', body: {
    name: 'DSH 客户端测试项目', folder_path: instDir, goal: '验证客户端模式', next_action: '把测试跑绿', priority: 'P0', status: 'active'
  } });
  const projectId = projRes.json && projRes.json.data && projRes.json.data.id;
  ok('（前置）隔离实例创建项目', projRes.status === 200 && !!projectId, projectId || '');

  const legacyDummy = path.join(instDir, 'legacy-should-not-create');
  process.env.DSH_PROJENNIAL_DATA_DIR = legacyDummy;
  const ctx = makeCtx();
  plugin.apply(ctx);
  ok('apply(ctx) 同步注册 /pm prefix 路由', !!ctx._registered && ctx._registered.kind === 'prefix' && ctx._registered.path === '/pm');
  ok('不再使用旧内嵌数据目录（DSH_PROJENNIAL_DATA_DIR）', !exists(legacyDummy));

  let info = null;
  const infoOk = await waitFor(async () => {
    const r = await callRoute(ctx, '/pm/info');
    return r.json && r.json.phase === 'ready' ? r : null;
  }, 5000, 50);
  info = infoOk || await callRoute(ctx, '/pm/info');
  ok('/pm/info phase=ready / healthy=true / ok=true', !!info.json && info.json.phase === 'ready' && info.json.healthy === true && info.json.ok === true);
  ok('/pm/info 的 url 就是桌面实例 URL', info.json && info.json.url === inst.url, info.json && info.json.url);
  ok('/pm/info 的 dataDir 来自桌面 /api/health', info.json && info.json.dataDir === inst.app.dataDir, info.json && info.json.dataDir);
  ok('/pm/info 标 mode=desktop-client 与 instanceFile', info.json && info.json.mode === 'desktop-client' && info.json.instanceFile === instFile);
  ok('/pm/info 有 version', !!(info.json && info.json.version));
  const pluginVersionFromPkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'package.json'), 'utf8')).version;
  const uc0 = info.json && info.json.updateCheck;
  ok('/pm/info 有 pluginVersion（= 插件包版本）', !!info.json && info.json.pluginVersion === pluginVersionFromPkg, info.json && info.json.pluginVersion);
  ok('/pm/info 有 downloadUrl / npmUrl（断联提示与更新提示用）', !!info.json && info.json.downloadUrl === 'https://dl.davenger.cloud/projennial/' && info.json.npmUrl === 'https://www.npmjs.com/package/dsh-projennial');
  ok('/pm/info 的 updateCheck 含 client / plugin 的 current / latest / available',
    !!uc0 && !!uc0.client && !!uc0.plugin && typeof uc0.client.available === 'boolean' && typeof uc0.plugin.available === 'boolean'
      && uc0.client.current === info.json.version && uc0.plugin.current === pluginVersionFromPkg);
  ok('没取到最新版时不误报有更新', !!uc0 && uc0.client.available === false && uc0.plugin.available === false);

  const wrap = await callRoute(ctx, '/pm/');
  ok('/pm/ 包装页 iframe 指向桌面实例而不是本地新服务', wrap.status === 200 && wrap.body.includes('iframe src="' + inst.url + '"'));
  ok('/pm/ 的 iframe 委托 clipboard-write', /<iframe\b[^>]*\ballow="clipboard-write"/.test(wrap.body));
  ok('/pm/ 顶栏含「在新标签页打开」且指向桌面实例', wrap.body.includes('在新标签页打开') && wrap.body.includes('href="' + inst.url + '"'));
  ok('/pm/ 顶栏有连通桌面客户端的 SVG 图标 + 明确文字',
    /class="conn ok" role="status"[\s\S]*?<svg[\s\S]*?已连接桌面客户端/.test(wrap.body) && wrap.body.includes('v' + info.json.version));
  const embed = await callRoute(ctx, '/pm/?embed=1');
  ok('?embed=1 省掉顶栏但仍嵌 iframe', embed.body.indexOf('class="bar"') < 0 && embed.body.includes('iframe src="' + inst.url + '"'));
  ok('?embed=1 时 iframe 撑满高度', embed.body.includes('iframe{height:100vh'));

  // 远程访问：桌面实例只监听回环，远程浏览器里的 127.0.0.1 不是这台电脑
  const remotePage = await callRoute(ctx, '/pm/', { socket: { remoteAddress: '192.168.3.50' } });
  ok('远程访问 → 不嵌 iframe、写明只能在宿主机打开', remotePage.status === 200 && !remotePage.body.includes('iframe src=') && remotePage.body.includes('只能在 DSH 所在的那台电脑上打开'));
  ok('远程访问 → 提醒不要暴露到局域网、不显示重试/直连按钮', remotePage.body.includes('没有访问口令') && !remotePage.body.includes('>重试<'));
  ok('远程访问 → 不误报「未连接桌面客户端」，也不出现客户端下载块', remotePage.body.includes('仅限宿主机访问') && !remotePage.body.includes('data-pm-conn-block="download"'));
  ok('远程访问 → /pm/info 仍如实报 healthy（服务端视角）', (await callRoute(ctx, '/pm/info')).json.healthy === true);

  // ============================================================
  section('3. DSH 模型桥：桌面实例的灵感 AI 继续用当前 DSH 默认模型');
  const bridgeFile = path.join(instDir, 'dsh-inspiration-bridge.json');
  const bridgeReady = await waitFor(() => exists(bridgeFile), 5000, 50);
  ok('模型桥描述文件已写入 instance 同目录', !!bridgeReady, bridgeFile);
  let desc = null;
  try { desc = JSON.parse(fs.readFileSync(bridgeFile, 'utf8')); } catch (e) { }
  ok('桥描述是回环 url + 非空 token + pid', !!(desc && /^http:\/\/127\.0\.0\.1:\d+$/.test(desc.url || '') && typeof desc.token === 'string' && desc.token.length >= 16 && desc.pid === process.pid), desc && desc.url);

  const aiInfoRes = await req(inst.url + '/api/inspirations?limit=1');
  const aiInfo = aiInfoRes.json && aiInfoRes.json.data && aiInfoRes.json.data.ai;
  ok('桌面 /api/inspirations 的 ai 现在来自 DSH 默认模型',
    !!aiInfo && aiInfo.available === true && aiInfo.channel === 'dsh' && aiInfo.provider === 'fake-provider' && aiInfo.model === 'fake-model',
    JSON.stringify(aiInfo));

  const inspRes = await req(inst.url + '/api/inspirations', { method: 'POST', body: {
    text: 'DSH 客户端模式：把这条灵感归类成一条备注', project_id: projectId
  } });
  ok('经 DSH 模型桥提交灵感并归档成功', inspRes.status === 200 && inspRes.json && inspRes.json.ok === true
    && inspRes.json.data.record.status === 'done' && inspRes.json.data.record.channel === 'dsh'
    && inspRes.json.data.record.model === 'fake-model' && inspRes.json.data.items.length === 1,
    JSON.stringify(inspRes.json).slice(0, 220));
  ok('模型桥调用使用当前 DSH 选择、不传 tools、只带文本消息',
    ctx._aiCalls.length === 1 && ctx._aiCalls[0].provider === 'fake-provider' && ctx._aiCalls[0].model === 'fake-model'
    && !('tools' in ctx._aiCalls[0]) && ctx._aiCalls[0].messages[0].content[0].type === 'text');
  const notesRes = await req(inst.url + '/api/notes');
  ok('灵感归类生成的备注已落入桌面实例数据', notesRes.json && notesRes.json.ok && notesRes.json.data.some(n => n.title === '插件桥接备注'));
  ok('/pm/info 的 inspirationBridge 显示 ready/available', (await callRoute(ctx, '/pm/info')).json.inspirationBridge.phase === 'ready');

  // ============================================================
  section('4. dispose：只注销路由 / 关桥，不关桌面实例');
  const disposeResult = ctx._effectDispose();
  ok('dispose 返回 promise', disposeResult && typeof disposeResult.then === 'function');
  await disposeResult;
  await sleep(200);
  ok('路由被注销', ctx._routeDisposed === true);
  ok('桥描述文件被清理', !exists(bridgeFile));
  const afterBridge = await req(desc.url + '/info', { headers: { 'x-projennial-bridge-token': desc.token } });
  ok('模型桥端口关闭', !!afterBridge.error, afterBridge.error || '仍可连接');
  const healthAfter = await req(inst.url + '/api/health');
  ok('桌面实例仍然存活（插件不关它）', healthAfter.status === 200);
  const aiAfter = await req(inst.url + '/api/inspirations?limit=1');
  ok('桥断开后灵感 AI 回退到原设置（manual 不可用）', aiAfter.json && aiAfter.json.data.ai.available === false && aiAfter.json.data.ai.channel === 'manual');

  // ============================================================
  section('5. 找不到实例：兜底页不白屏；实例出现/端口失效会动态跟上');
  const noInstDir = mkTmp('noinst');
  const noInstFile = path.join(noInstDir, 'instance.json');
  process.env.PM_INSTANCE_FILE = noInstFile;
  const ctxNo = makeCtx();
  plugin.apply(ctxNo);
  const nInfo = await callRoute(ctxNo, '/pm/info');
  ok('无实例时 phase=disconnected / healthy=false / ok=false', nInfo.json && nInfo.json.phase === 'disconnected' && nInfo.json.healthy === false && nInfo.json.ok === false);
  ok('无实例时 error 指明实例发现文件', !!(nInfo.json && /未找到实例发现文件/.test(nInfo.json.error) && nInfo.json.error.includes(noInstFile)));
  const nPage = await callRoute(ctxNo, '/pm/');
  ok('无实例 /pm/ 返回 200 兜底页（不是空白 iframe）', nPage.status === 200 && !nPage.body.includes('iframe src='));
  ok('兜底页写「等待桌面版」+ 2s 自动重试 + 重试链接', nPage.body.includes('等待 Projennial') && nPage.body.includes('http-equiv="refresh"') && nPage.body.includes('>重试<'));
  ok('兜底页有 /pm/info 排查入口', nPage.body.includes('/pm/info'));
  ok('断联兜底页：有未连接图标 + 明确文字「未连接桌面客户端」', nPage.body.includes('class="conn bad"') && nPage.body.includes('未连接桌面客户端'));
  ok('断联兜底页：有下载页链接 / 下载按钮 / 打开客户端步骤', nPage.body.includes('https://dl.davenger.cloud/projennial/') && nPage.body.includes('下载 Projennial 桌面客户端') && nPage.body.includes('打开客户端并保持运行'));
  ok('断联兜底页：写明必须配合桌面客户端、不能单独工作', nPage.body.includes('不能单独工作'));

  // 桌面实例「之后启动」：手工把一份有效的 instance.json 放进发现路径
  fs.writeFileSync(noInstFile, JSON.stringify({ pid: process.pid, port: inst.port, url: inst.url, startedAt: new Date().toISOString() }), 'utf8');
  const nInfo2 = await callRoute(ctxNo, '/pm/info');
  ok('实例文件出现后，同一 ctx 无需重启即变成 ready', nInfo2.json && nInfo2.json.phase === 'ready' && nInfo2.json.url === inst.url);
  const nPage2 = await callRoute(ctxNo, '/pm/');
  ok('随后 /pm/ 嵌上了桌面实例', nPage2.body.includes('iframe src="' + inst.url + '"'));

  // 端口失效：instance.json 还在但指向死端口
  fs.writeFileSync(noInstFile, JSON.stringify({ pid: process.pid, port: 1, url: 'http://127.0.0.1:1' }), 'utf8');
  const nInfo3 = await callRoute(ctxNo, '/pm/info');
  ok('实例无响应 → phase=unhealthy / healthy=false', nInfo3.json && nInfo3.json.phase === 'unhealthy' && nInfo3.json.healthy === false, nInfo3.json && nInfo3.json.phase);
  const nPage3 = await callRoute(ctxNo, '/pm/');
  ok('无响应兜底页写「桌面实例无响应」且无 iframe', nPage3.body.includes('桌面实例无响应') && !nPage3.body.includes('iframe src='));
  ok('无响应兜底页同样提供客户端下载与打开提示', nPage3.body.includes('data-pm-conn-block="download"') && nPage3.body.includes('https://dl.davenger.cloud/projennial/'));

  // 非回环地址的 instance 文件必须被拒绝，绝不能把桌面 API 暴露到公网
  fs.writeFileSync(noInstFile, JSON.stringify({ pid: process.pid, port: 80, url: 'http://example.com:80' }), 'utf8');
  const nInfo4 = await callRoute(ctxNo, '/pm/info');
  ok('instance url 非回环 → 拒绝为 disconnected', nInfo4.json && nInfo4.json.phase === 'disconnected' && /回环/.test(nInfo4.json.error || ''), nInfo4.json && nInfo4.json.error);
  await ctxNo._effectDispose();

  // ============================================================
  section('6. Config schema（instanceFile；旧 dataDir/port 兼容忽略）');
  const std = plugin.Config && plugin.Config['~standard'];
  ok('export Config 是 standard-schema 形状', !!std && std.version === 1 && typeof std.validate === 'function');
  const v0 = std.validate(undefined);
  ok('无配置默认 instanceFile 空串', !v0.issues && v0.value.instanceFile === '' && Array.isArray(v0.value.ignoredLegacy));
  const v1 = std.validate({ instanceFile: '  /tmp/x.json  ' });
  ok('instanceFile 去空白', !v1.issues && v1.value.instanceFile === '/tmp/x.json', JSON.stringify(v1.value));
  const v2 = std.validate({ dataDir: ' D:\\pm ', port: '8790' });
  ok('旧 dataDir/port 仍被接受（兼容旧 profile，不弄挂 dsh），但标为需要忽略', !v2.issues && v2.value.ignoredLegacy.includes('dataDir') && v2.value.ignoredLegacy.includes('port'), JSON.stringify(v2.value));
  const v3 = std.validate({ port: 99999 });
  ok('旧 port 越界仍报字段路径', !!v3.issues && v3.issues[0].path[0] === 'port');
  const v4 = std.validate({ datDir: 'typo' });
  ok('拼错的键被拒（不静默失效）', !!v4.issues && /datDir/.test(v4.issues[0].message));
  const v5 = std.validate({ instanceFile: 123 });
  ok('instanceFile 非字符串被拒', !!v5.issues);

  // 配置里的 instanceFile 真正用于发现（env 指向别处时仍连上配置的那个）
  const cfgTmp = mkTmp('cfg'); process.env.PM_INSTANCE_FILE = path.join(cfgTmp, 'none.json');
  const ctxCfg = makeCtx();
  plugin.apply(ctxCfg, { instanceFile: instFile });
  const cInfo = await callRoute(ctxCfg, '/pm/info');
  ok('配置下的 instanceFile 生效（压过 env）', cInfo.json && cInfo.json.phase === 'ready' && cInfo.json.url === inst.url, cInfo.json && cInfo.json.url);
  ok('旧的 dataDir 被忽略，没有创建假目录', !exists(path.join(cfgTmp, 'data')));
  await ctxCfg._effectDispose();
  process.env.PM_INSTANCE_FILE = instFile;

  // ============================================================
  section('7. 渲染纯函数与探测');
  const it = plugin._internals;
  ok('_internals 导出 wrapHtml/fallbackHtml/probeHealth', !!it && typeof it.wrapHtml === 'function' && typeof it.fallbackHtml === 'function' && typeof it.probeHealth === 'function');
  const wrap2 = it.wrapHtml('http://127.0.0.1:9999', '9.9.9');
  ok('wrapHtml 顶栏/新标签/版本/favicon 正常', wrap2.includes('在新标签页打开') && wrap2.includes('href="http://127.0.0.1:9999"') && wrap2.includes('9.9.9') && wrap2.includes('http://127.0.0.1:9999/icon.svg'));
  const hostile = it.fallbackHtml({ title: '<script>alert(1)</script>', reason: '路径 <img src=x onerror=alert(2)> "引号"', url: 'http://127.0.0.1:1/?a="b"', dataDir: 'C:\\x&y', version: '1.0', instanceFile: '<b>i</b>' });
  ok('兜底页转义 title/reason/url/dataDir/instanceFile', !hostile.includes('<script>alert(1)') && hostile.includes('&lt;script&gt;') && !hostile.includes('<img src=x') && !hostile.includes('href="http://127.0.0.1:1/?a="b""') && hostile.includes('C:\\x&amp;y'));
  const t0 = Date.now();
  const dead = await it.probeHealth('http://127.0.0.1:1', 800);
  ok('probeHealth 死端口 → ok:false 且不挂死', dead.ok === false && !!dead.reason && (Date.now() - t0) < 2000);
  const invalidRec = it.readInstanceRecord(path.join(instDir, 'no-such-file.json'));
  ok('readInstanceRecord 缺文件 → ok:false', invalidRec.ok === false);
  const rec = it.readInstanceRecord(instFile);
  ok('readInstanceRecord 读有效 instance', rec.ok === true && rec.url === inst.url && rec.port === inst.port);

  // ============================================================
  section('8. 连通状态 / 下载提示 / 更新提示（纯函数 + stub fetch）');
  const beforeUpdate = Object.assign({}, it.updateState);
  ok('_internals 导出更新检查助手', typeof it.updateSummary === 'function' && typeof it.isNewerVersion === 'function'
    && typeof it.runUpdateCheck === 'function' && !!it.updateState);
  ok('isNewerVersion 只对更高版本为 true',
    it.isNewerVersion('2.0.2', '2.0.1') === true && it.isNewerVersion('2.0.1', '2.0.1') === false
      && it.isNewerVersion('1.0.0', '2.0.1') === false && it.isNewerVersion('lol', '2.0.1') === false);

  it.updateState.latestClient = '9.9.9';
  it.updateState.latestPlugin = '9.9.9';
  it.updateState.checkedAt = Date.now();
  it.updateState.error = '';
  const uc2 = it.updateSummary({ version: '2.0.1' });
  ok('updateSummary 能识别客户端 / 插件都有更新', uc2.client.available === true && uc2.plugin.available === true);
  const wrapUpd = it.wrapHtml('http://127.0.0.1:9999', '2.0.1', false, uc2);
  ok('包装页更新提示：客户端新版本 + 下载链接', wrapUpd.includes('桌面客户端有新版本 v9.9.9') && wrapUpd.includes('https://dl.davenger.cloud/projennial/'));
  ok('包装页更新提示：DSH 插件新版本 + 更新链接', wrapUpd.includes('DSH 插件有新版本 9.9.9') && wrapUpd.includes('https://www.npmjs.com/package/dsh-projennial'));
  const fbUpd = it.fallbackHtml({ title: 'Projennial · 年轮 等待客户端', reason: '测试', updateCheck: uc2 });
  ok('兜底页也提示更新 + 最新客户端版本', fbUpd.includes('有新版本') && fbUpd.includes('最新桌面客户端版本：v9.9.9'));
  Object.assign(it.updateState, beforeUpdate);

  const seenUrls = [];
  const origFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    seenUrls.push(u);
    if (u === 'https://dl.davenger.cloud/projennial/') return { ok: true, status: 200, text: async () => '<script type="application/ld+json">{"softwareVersion":"3.3.3"}</script>' };
    if (u === 'https://registry.npmjs.org/dsh-projennial/latest') return { ok: true, status: 200, text: async () => JSON.stringify({ version: '4.4.4' }) };
    throw new Error('unexpected fetch: ' + u);
  };
  try {
    await it.runUpdateCheck();
    const uc3 = it.updateSummary({ version: '2.0.1' });
    ok('runUpdateCheck 从下载页 JSON-LD 与 npm registry 取到最新版',
      it.updateState.latestClient === '3.3.3' && it.updateState.latestPlugin === '4.4.4' && !!it.updateState.checkedAt);
    ok('runUpdateCheck 后 updateSummary 报 client / plugin 都有更新', uc3.client.available === true && uc3.plugin.available === true);
    ok('runUpdateCheck 访问了两个数据源', seenUrls.includes('https://dl.davenger.cloud/projennial/') && seenUrls.includes('https://registry.npmjs.org/dsh-projennial/latest'));
    const ip3 = it.infoPayload({ phase: 'ready', healthy: true, version: '2.0.1', instanceFile: '', url: '', dataDir: '' }, { phase: 'ready' });
    ok('infoPayload 的 updateCheck 反映刚检查到的最新版', ip3.updateCheck.client.available === true && ip3.updateCheck.plugin.available === true);
  } finally {
    global.fetch = origFetch;
    Object.assign(it.updateState, beforeUpdate);
  }


  // ============================================================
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

  // 连通状态 / 客户端下载 / 更新提示（DSH 抽屉里的“年轮插件页面”）
  ok('抽屉有连通状态条：连接图标 + 已连接/未连接明确文字',
    clientSrc.includes('function connectionBar') && clientSrc.includes('已连接 Projennial 桌面客户端')
      && clientSrc.includes('未连接 Projennial 桌面客户端') && clientSrc.includes("className: 'pm-connbar '"));
  ok('断联状态条给客户端下载链接 + 打开提示',
    clientSrc.includes('请下载并打开 Projennial 桌面客户端') && clientSrc.includes('下载客户端 ↗')
      && clientSrc.includes('https://dl.davenger.cloud/projennial/'));
  ok('/pm/info 的 updateCheck 驱动更新提示条（客户端 / 插件）',
    clientSrc.includes('function updateBar') && clientSrc.includes('updateCheck')
      && clientSrc.includes('桌面客户端有新版本 v') && clientSrc.includes('DSH 插件有新版本 '));
  ok('更新提示接下载 / npm 链接',
    clientSrc.includes('去下载更新 ↗') && clientSrc.includes('查看更新 ↗')
      && clientSrc.includes('https://www.npmjs.com/package/dsh-projennial'));
  ok('客户端状态由常驻 /pm/info 轮询刷新（打开抽屉时立即刷新）',
    clientSrc.includes('setInterval(tick, 20000)') && clientSrc.includes('probeInfo()')
      && clientSrc.includes('data-pm-conn'));

  // DSH 抽屉里用 ?embed=1 的包装已经在上面的客户端模式段落里验证过（指向桌面实例、无顶栏）。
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
  ok('中文插件页描述写明须配合桌面客户端 + 下载网址',
    !!metaLocales.zh && metaLocales.zh.meta.description.includes('需配合 Projennial 桌面客户端使用')
      && metaLocales.zh.meta.description.includes('https://dl.davenger.cloud/projennial/') && metaLocales.zh.meta.description.includes('不能单独工作'));
  ok('英文插件页描述写明须配合桌面客户端 + 下载网址',
    !!metaLocales.en && metaLocales.en.meta.description.includes('Requires the Projennial desktop client')
      && metaLocales.en.meta.description.includes('https://dl.davenger.cloud/projennial/') && metaLocales.en.meta.description.includes('cannot work on its own'));

  ok('files 白名单包含 docs/（meta.detail 与预览图要发布）',
    Array.isArray(pkg.files) && pkg.files.indexOf('docs') >= 0);
  ok('engines.dsh 声明兼容当前 DSH 0.4.0-rc.1（不再限制在 0.3）',
    !!(pkg.engines && pkg.engines.dsh === '^0.4.0-rc.1'), String(pkg.engines && pkg.engines.dsh));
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


  // ============================================================
  // cleanup：关闭主实例，恢复环境
  try { await inst.close(); } catch (e) { }
  ok('桌面实例关闭后 instance.json 已注销', !exists(instFile));
  rmrf(instDir); rmrf(noInstDir); rmrf(cfgTmp);
  if (origInstanceEnv === undefined) delete process.env.PM_INSTANCE_FILE; else process.env.PM_INSTANCE_FILE = origInstanceEnv;
  if (origBridgeEnv === undefined) delete process.env.PM_DSH_BRIDGE_FILE; else process.env.PM_DSH_BRIDGE_FILE = origBridgeEnv;
  if (origDataEnv === undefined) delete process.env.DSH_PROJENNIAL_DATA_DIR; else process.env.DSH_PROJENNIAL_DATA_DIR = origDataEnv;
  if (origUpdateCheckEnv === undefined) delete process.env.PM_DSH_UPDATE_CHECK; else process.env.PM_DSH_UPDATE_CHECK = origUpdateCheckEnv;

  console.log('\n' + '='.repeat(46));
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  console.log('='.repeat(46));
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error('\n测试异常中断：', e); process.exit(1); });
