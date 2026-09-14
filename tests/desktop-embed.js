#!/usr/bin/env node
/**
 * desktop-embed.js —— 验证「桌面壳嵌入式调用」契约。
 *
 * 与 api-test.js 的区别：api-test.js 假设已有一个外部启动的服务在 8787 上；
 * 本脚本不依赖任何外部服务，直接 createServer()，专门验证**打包后才暴露**的问题：
 *
 *   1. 只读 asar 场景：所有写入都必须落在注入的 baseDir，而不是代码目录
 *   2. 端口冲突：port:0 应拿到系统分配的真实端口，且两个实例可并存
 *   3. 示例项目指向的目录必须真实存在（打包后 rootDir 在 asar 内，扫描会失败）
 *   4. config.local.json 必须写在可写目录
 *   5. close() 必须真正释放端口（否则退出后残留监听）
 *
 * 用法：node tests/desktop-embed.js
 */

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createServer } = require('../server/server');

let pass = 0, fail = 0;

function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '  ' + extra : '')); }
}

function section(t) { console.log('\n\u2500\u2500 ' + t + ' \u2500\u2500'); }

function mkTmp(tag) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-embed-' + tag + '-'));
  return d;
}

function rmrf(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { } }

/** 极简 HTTP 请求；连接失败时返回 { error } 而不是抛异常 */
function req(url, opts = {}) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ error: 'bad url' }); }
    const body = opts.body ? JSON.stringify(opts.body) : null;
    const r = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      method: opts.method || 'GET',
      headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}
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

async function main() {
  console.log('ProjectMonitor 桌面嵌入契约测试');

  // ============================================================
  section('1. 冷启动（模拟打包后的只读代码目录）');
  const baseA = mkTmp('a');
  const sampleA = mkTmp('sample');
  const logsA = [];

  const instA = await createServer({
    baseDir: baseA,
    port: 0,
    quiet: true,
    noBrowser: true,
    sampleDir: sampleA,
    onLog: (l) => logsA.push(l)
  });

  ok('port:0 拿到系统分配的真实端口', Number.isInteger(instA.port) && instA.port > 0, 'port=' + instA.port);
  ok('返回的 url 与端口一致', instA.url === `http://127.0.0.1:${instA.port}`, instA.url);

  const health = await req(instA.url + '/api/health');
  ok('GET /api/health 返回 200', health.status === 200, 'status=' + health.status);
  ok('health 版本号为 1.6.2', health.json && health.json.data && health.json.data.version === '1.6.2');

  // ============================================================
  section('2. 可写目录注入（asar 只读的关键验证）');
  const dataDirA = path.join(baseA, 'data');
  ok('CSV 落在 baseDir/data', fs.existsSync(dataDirA));
  const csvs = fs.existsSync(dataDirA) ? fs.readdirSync(dataDirA).filter(f => f.endsWith('.csv')) : [];
  // CSV 是惰性创建：冷启动只会有 seedDemo 写过的两张表，其余在首次写入时出现
  ok('冷启动按需建表（projects + tasks 已落地）',
    csvs.includes('projects.csv') && csvs.includes('tasks.csv'),
    csvs.join(',') || '（空）');
  ok('日志落在 baseDir/logs', fs.existsSync(path.join(baseA, 'logs', 'server.log')));
  ok('onLog 回调被触发（quiet 模式仍可收日志）', logsA.length > 0, logsA.length + ' 行');

  // ============================================================
  section('3. 示例项目路径必须真实存在');
  const proj = await req(instA.url + '/api/projects');
  const items = (proj.json && proj.json.data && (proj.json.data.items || proj.json.data)) || [];
  const seeded = Array.isArray(items) ? items : [];
  ok('已写入示例项目', seeded.length > 0, seeded.length + ' 个');
  const allUnderSample = seeded.every(p => String(p.folder_path || '').startsWith(sampleA));
  ok('示例项目均指向注入的 sampleDir（非 asar 内路径）', allUnderSample,
    seeded[0] ? seeded[0].folder_path : '');

  // ============================================================
  section('4. config.local.json 写在可写目录');
  // 同时提交敏感键与普通键：前者只能进 config.local.json，后者必须进 settings.csv
  const save = await req(instA.url + '/api/settings', {
    method: 'POST',
    body: { api_key: 'sk-test-embed-key', scan_interval_min: 45 }
  });
  ok('POST /api/settings 成功', save.status === 200, 'status=' + save.status);
  const localCfg = path.join(baseA, 'config.local.json');
  ok('config.local.json 落在 baseDir', fs.existsSync(localCfg));
  let cfgObj = {};
  try { cfgObj = JSON.parse(fs.readFileSync(localCfg, 'utf8')); } catch (e) { }
  ok('apiKey 已写入且内容正确', cfgObj.apiKey === 'sk-test-embed-key');
  const csvs2 = fs.readdirSync(dataDirA).filter(f => f.endsWith('.csv'));
  ok('普通设置项写入 settings.csv（按需建表）', csvs2.includes('settings.csv'), csvs2.join(','));
  let settingsRaw = '';
  try { settingsRaw = fs.readFileSync(path.join(dataDirA, 'settings.csv'), 'utf8'); } catch (e) { }
  ok('敏感密钥未泄漏进 settings.csv', !settingsRaw.includes('sk-test-embed-key'));
  ok('普通设置项值已落盘', settingsRaw.includes('scan_interval_min'));

  // ============================================================
  section('5. 双实例并存（端口 0 免冲突）');
  const baseB = mkTmp('b');
  const instB = await createServer({
    baseDir: baseB, port: 0, quiet: true, noBrowser: true, sampleDir: baseB
  });
  ok('第二个实例拿到不同端口', instB.port !== instA.port, `${instA.port} vs ${instB.port}`);
  const healthB = await req(instB.url + '/api/health');
  ok('第二个实例可正常服务', healthB.status === 200);
  const isoB = await req(instB.url + '/api/projects');
  const itemsB = (isoB.json && isoB.json.data && (isoB.json.data.items || isoB.json.data)) || [];
  ok('两个实例数据目录互相隔离', (itemsB[0] || {}).folder_path !== (seeded[0] || {}).folder_path);

  // ============================================================
  section('6. close() 释放端口');
  await instA.close();
  await new Promise(r => setTimeout(r, 300));
  const after = await req(instA.url + '/api/health');
  ok('关闭后端口不再响应', !!after.error, after.error || '仍可连接');

  // 回归：close() 内部先 end 日志流再写收尾日志，曾抛 ERR_STREAM_WRITE_AFTER_END 直接崩进程
  let threw = null;
  try { await instA.close(); } catch (e) { threw = String(e && e.message || e); }
  ok('重复 close() 不抛异常（写后关闭回归）', !threw, threw || '');

  await instB.close();
  rmrf(baseA); rmrf(baseB); rmrf(sampleA);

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
