#!/usr/bin/env node
/**
 * tests/harness-connection.js —— 已连接 Harness 工具配置 / 默认与临时选择执行 / 插件联动回归。
 *
 * 覆盖：
 *  1. /api/harness 汇总本机 CLI 与插件连接，/api/harness/config 持久化默认工具与启用/命令配置；
 *  2. todo 派发：未传 channel 时使用默认 Harness；显式 harness 临时切换；停用工具被拒绝；
 *  3. 未安装 CLI 的插件型 Harness：任务队列 → 插件领取 → 回执 → 任务写入会话 ID；
 *  4. 三宿主 MCP 插件启动时向实例注册连接（PROJENNIAL_HOST）；
 *  5. web/app.js 静态契约：设置页配置控件 + todo 主按钮/小三角菜单/按 Harness 派发。
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createServer } = require('../server/server');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }
function mkTmp(tag) { return fs.mkdtempSync(path.join(os.tmpdir(), 'pm-harness-' + tag + '-')); }
function rmrf(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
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
    r.setTimeout(15000, () => { r.destroy(); resolve({ error: 'timeout' }); });
    if (body) r.write(body);
    r.end();
  });
}

async function main() {
  const base = mkTmp('api');
  let inst = null;
  try {
    inst = await createServer({ baseDir: base, port: 0, noBrowser: true, quiet: true });
    const origin = inst.url;

    section('1. Harness 列表与配置持久化');
    let r = await req(origin + '/api/harness');
    ok('GET /api/harness 成功且带 connected 字段', r.json && r.json.ok && Array.isArray(r.json.data.items) && r.json.data.items.every(x => 'connected' in x && 'isDefault' in x && 'enabled' in x), r.json && r.json.error);
    r = await req(origin + '/api/harness/config', { method: 'POST', body: {
      default: 'claude',
      tools: { claude: { enabled: true, cmd: 'claude -p --custom' }, codex: { enabled: false, cmd: '' } }
    } });
    ok('POST /api/harness/config 保存成功', r.json && r.json.ok && r.json.data.default === 'claude' && r.json.data.tools.codex.enabled === false, JSON.stringify(r.json && r.json.data));
    r = await req(origin + '/api/harness');
    const claude = r.json.data.items.find(x => x.id === 'claude');
    const codex = r.json.data.items.find(x => x.id === 'codex');
    ok('列表回显默认工具与工具配置', claude && claude.isDefault === true && claude.configuredCommand === 'claude -p --custom' && codex && codex.enabled === false, JSON.stringify({ c: claude && claude.configuredCommand, d: claude && claude.isDefault, e: codex && codex.enabled }));
    r = await req(origin + '/api/settings');
    ok('配置写入 settings（harness_default / harness_config）', r.json.data.harness_default === 'claude' && /claude -p --custom/.test(r.json.data.harness_config || ''), JSON.stringify({ d: r.json.data.harness_default }));
    r = await req(origin + '/api/harness/config', { method: 'POST', body: { default: 'no-such-harness' } });
    ok('未知默认工具被拒绝', r.json && r.json.ok === false, r.json && r.json.error);

    section('2. 默认 Harness 与三角切换执行');
    const tasks = (await req(origin + '/api/tasks')).json.data;
    const task = tasks.find(t => t.status === 'todo') || tasks[0];
    r = await req(origin + '/api/tasks/' + task.id + '/dispatch', { method: 'POST', body: { harness: 'codex', style: 'continue' } });
    ok('已停用的 Harness 被拒绝执行', r.json && r.json.ok && r.json.data.result.ok === false && /停用/.test(r.json.data.result.error || ''), JSON.stringify(r.json && r.json.data && r.json.data.result));

    const fakeOut = path.join(base, 'fake-other.js');
    fs.writeFileSync(fakeOut, "let p='';process.stdin.on('data',c=>p+=c);process.stdin.on('end',()=>{process.stdout.write(JSON.stringify({ok:true,session_id:'sess_selected-4242',output:'selected harness ran'})+'\\n');});setTimeout(()=>{process.stdout.write(JSON.stringify({ok:true,session_id:'sess_selected-4242',output:'selected harness ran'})+'\\n');process.exit(0)},250);", 'utf8');
    const fakeCli = '"' + process.execPath + '" "' + path.join(__dirname, 'fixtures', 'fake-harness.js') + '"';
    const selectedCli = '"' + process.execPath + '" "' + fakeOut + '"';
    r = await req(origin + '/api/harness/config', { method: 'POST', body: {
      default: 'claude',
      tools: { claude: { enabled: true, cmd: fakeCli }, qwen: { enabled: true, cmd: selectedCli }, codex: { enabled: false, cmd: '' } }
    } });
    ok('保存假 CLI 模板', r.json && r.json.ok);
    r = await req(origin + '/api/tasks/' + task.id + '/dispatch', { method: 'POST', body: { style: 'continue' } });
    ok('未传 channel/harness 时使用默认工具 claude', r.json && r.json.ok && r.json.data.result.ok === true && r.json.data.result.harness === 'claude' && r.json.data.result.sessionId === 'sess_pmtest-0001', JSON.stringify(r.json && r.json.data && r.json.data.result).slice(0, 300));
    r = await req(origin + '/api/tasks/' + task.id + '/dispatch', { method: 'POST', body: { style: 'continue', harness: 'qwen' } });
    ok('显式指定 qwen 时用该工具执行（不改变默认）', r.json && r.json.ok && r.json.data.result.ok === true && r.json.data.result.harness === 'qwen' && r.json.data.result.sessionId === 'sess_selected-4242', JSON.stringify(r.json && r.json.data && r.json.data.result).slice(0, 300));
    r = await req(origin + '/api/harness');
    ok('临时切换未改变默认工具', r.json.data.default === 'claude' && r.json.data.items.find(x => x.id === 'claude').isDefault === true);

    section('3. 未安装 CLI 的插件型 Harness 执行');
    const reg = await req(origin + '/api/harness/connect', { method: 'POST', body: {
      id: 'fakeagent', name: 'Fake Agent', plugin: 'fake-agent-plugin', version: '9.9.9', pid: process.pid,
      capabilities: { execute: true, mode: 'poll', context: true }
    } });
    ok('插件注册连接成功', reg.json && reg.json.ok && reg.json.data.connected === true, JSON.stringify(reg.json));
    r = await req(origin + '/api/harness');
    let fa = r.json.data.items.find(x => x.id === 'fakeagent');
    ok('未安装 CLI 的插件型工具出现在已连接列表', !!fa && fa.connected === true && fa.installed === false && fa.pluginConnected === true && fa.plugin && fa.plugin.execute === true, JSON.stringify(fa && { c: fa.connected, i: fa.installed, p: fa.plugin }));
    r = await req(origin + '/api/harness/config', { method: 'POST', body: { default: 'fakeagent' } });
    ok('可将插件型 Harness 设为默认', r.json && r.json.ok && r.json.data.default === 'fakeagent');
    const dispatchP = req(origin + '/api/tasks/' + task.id + '/dispatch', { method: 'POST', body: { style: 'continue' } });
    let job = null;
    for (let i = 0; i < 60; i++) {
      const nr = await req(origin + '/api/harness/jobs/next?harness=fakeagent');
      if (nr.json && nr.json.ok && nr.json.data.job) { job = nr.json.data.job; break; }
      await sleep(50);
    }
    ok('插件轮询领取到任务且带提示词/项目目录', !!job && /任务标题/.test(job.payload.prompt) && typeof job.payload.cwd === 'string' && job.payload.taskId === task.id, JSON.stringify(job && { id: job.id, titleLen: job.payload.taskTitle.length }));
    if (job) {
      const cr = await req(origin + '/api/harness/jobs/' + job.id + '/complete', { method: 'POST', body: { ok: true, output: 'fake plugin executed', sessionId: 'sess_fakeplugin-7777' } });
      ok('插件回执成功', cr.json && cr.json.ok && cr.json.data.completed === true, JSON.stringify(cr.json));
    }
    const dr = await dispatchP;
    ok('默认插件型 Harness 无需 CLI 即执行成功并回写会话', dr.json && dr.json.ok && dr.json.data.result.ok === true && dr.json.data.result.channel === 'plugin' && dr.json.data.result.harness === 'fakeagent' && dr.json.data.result.sessionId === 'sess_fakeplugin-7777' && dr.json.data.task.session_id === 'sess_fakeplugin-7777', JSON.stringify(dr.json && dr.json.data && dr.json.data.result).slice(0, 320));
    const dis = await req(origin + '/api/harness/disconnect', { method: 'POST', body: { id: 'fakeagent', pid: process.pid } });
    ok('插件断开连接成功', dis.json && dis.json.ok && dis.json.data.removed === 1);

    section('4. 三宿主 MCP 插件注册连接');
    const instFile = path.join(base, 'instance.json');
    fs.writeFileSync(instFile, JSON.stringify({ pid: process.pid, port: inst.port, url: origin, startedAt: new Date().toISOString() }), 'utf8');
    const pluginServer = path.join(ROOT, 'host-plugins', 'plugins', 'projennial', 'mcp', 'server.js');
    const child = spawn(process.execPath, [pluginServer], {
      env: Object.assign({}, process.env, { PM_INSTANCE_FILE: instFile, PROJENNIAL_HOST: 'kimi-code' }),
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let connected = false;
    for (let i = 0; i < 40; i++) {
      const hr = await req(origin + '/api/harness');
      const kimi = hr.json && hr.json.data.items.find(x => x.id === 'kimi');
      if (kimi && kimi.pluginConnected) { connected = true; break; }
      await sleep(100);
    }
    ok('宿主插件启动后向客户端注册为已连接 Harness', connected);
    try { child.stdin.end(); } catch (e) { }
    try { child.kill(); } catch (e) { }
  } finally { if (inst) await inst.close(); rmrf(base); }

  section('5. 前端静态契约');
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8');
  ok('设置页有默认 Harness 选择与保存按钮', app.includes('id="set_harness_default"') && app.includes('id="btnSaveHarness"') && app.includes('/api/harness/config'));
  ok('设置页可配置每个工具的启用状态与命令模板', app.includes('harnessEn_') && app.includes('harnessCmd_'));
  ok('todo 执行面板有小三角菜单与按 Harness 执行入口', app.includes('id="btnHarnessMenu"') && app.includes('▾') && app.includes('data-harness-run') && app.includes('body.harness = harnessId'));
  ok('主按钮使用默认 Harness / 旧通道回退仍保留', app.includes('configuredDefaultHarness()') && app.includes("if (!inDsh)") && app.includes('id="chSelect"'));
  const dshIdx = fs.readFileSync(path.join(ROOT, 'dsh-projennial', 'index.js'), 'utf8');
  const dshClient = fs.readFileSync(path.join(ROOT, 'dsh-projennial', 'lib', 'client.js'), 'utf8');
  const hostMcp = fs.readFileSync(path.join(ROOT, 'host-plugins', 'plugins', 'projennial', 'mcp', 'server.js'), 'utf8');
  ok('DSH 插件宿主注册连接并提供任务代理', dshIdx.includes('/api/harness/connect') && dshIdx.includes('/pm/harness-job/next') && dshIdx.includes('/pm/harness-job/complete') && dshIdx.includes("capabilities: { execute: true"));
  ok('DSH 插件客户端轮询任务并回执（wakeDshTask 联动）', dshClient.includes('function pollHarnessJob') && dshClient.includes('/pm/harness-job/next') && dshClient.includes('/pm/harness-job/complete') && dshClient.includes('wakeDshTask(ctx'));
  ok('三宿主 MCP 插件通过 PROJENNIAL_HOST 注册连接', hostMcp.includes('PROJENNIAL_HOST') && hostMcp.includes('/api/harness/connect') && hostMcp.includes('/api/harness/disconnect'));

  console.log('\n' + '='.repeat(46));
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  console.log('='.repeat(46));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error('测试异常：', e); process.exit(1); });
