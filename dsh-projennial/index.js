/**
 * dsh-projennial —— DeepSeek Harness 插件入口（Node 侧，桌面实例的「全界面客户端」）。
 *
 * 做的事：
 *   1. 从 ~/.projectmonitor/instance.json（PM_INSTANCE_FILE / 插件配置 instanceFile 可覆盖）
 *      发现正在运行的 Projennial 桌面版或 CLI 实例；
 *   2. 通过 dsh 的 webServer 服务注册 /pm 路由 —— iframe 包装页直接承载桌面实例的完整界面。
 *      选 iframe 而非路径反代：Projennial 前端用根绝对路径 fetch('/api/...')，
 *      独立源承载前端可一行不改（与上一版内嵌服务同思路）；
 *   3. 把「当前 DSH 默认模型」做成 127.0.0.1 回环小桥（lib/inspireAi.js）：
 *      桌面实例的灵感归类还能用 DSH 当前模型，不必另配 API Key；
 *   4. 插件卸载（dispose）时只注销路由 / 关桥，绝不关桌面实例。
 *
 * 关键约定：
 *   - **唯一写者 = 桌面版 / CLI 实例**。插件不启动内嵌服务，也不写自己的数据目录；
 *     找不到实例时 /pm 给明确兜底页（不会偷偷启动第二个年轮）。
 *   - 每次 /pm 请求重新读 instance.json + /api/health：桌面版重启换端口后自动跟上。
 *   - 不声明插件级 inject：ctx.webServer 缺失时降级为只打日志，不影响 dsh 其它功能；
 *   - 任何异常都不冒泡拖垮整个 profile。
 */

import { homedir } from 'node:os';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createInspirationAi } from './lib/inspireAi.js';

export const name = 'dsh-projennial';
// webServer 是 web profile 的核心服务，声明它是安全的；运行时空值守卫仍保留。
export const inject = ['webServer'];

/**
 * Cordis 配置 schema（Standard Schema v1）。
 *
 * 客户端模式只需要 instanceFile（可选）：默认 ~/.projectmonitor/instance.json。
 * 旧版内嵌服务的 dataDir / port 已不再生效；仍接受并忽略（不让旧配置把 dsh 整棵树卡死）。
 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-projennial',
    validate(value) {
      const input = (value && typeof value === 'object' && !Array.isArray(value)) ? value : {};
      const issues = [];
      const out = { instanceFile: '', ignoredLegacy: [] };

      if (input.instanceFile === undefined || input.instanceFile === null) {
        out.instanceFile = '';
      } else if (typeof input.instanceFile !== 'string') {
        issues.push({ message: 'instanceFile 必须是字符串', path: ['instanceFile'] });
      } else {
        out.instanceFile = input.instanceFile.trim();
      }

      if (input.dataDir !== undefined) {
        if (typeof input.dataDir !== 'string') issues.push({ message: 'dataDir 必须是字符串', path: ['dataDir'] });
        else out.ignoredLegacy.push('dataDir');
      }
      if (input.port !== undefined) {
        const n = Number(input.port);
        if (!Number.isInteger(n) || n < 0 || n > 65535) {
          issues.push({ message: 'port 必须是 0-65535 的整数（旧版内嵌服务的端口；客户端模式已忽略）', path: ['port'] });
        } else {
          out.ignoredLegacy.push('port');
        }
      }

      for (const k of Object.keys(input)) {
        if (k !== 'instanceFile' && k !== 'dataDir' && k !== 'port') {
          issues.push({ message: '未知配置项 ' + k + '（本插件只认 instanceFile）', path: [k] });
        }
      }
      return issues.length ? { issues } : { value: out };
    }
  }
};

const BAR_H = 30;
/** 健康探测超时：宁可走兜底页，也不能让 /pm/ 挂住 */
const PROBE_TIMEOUT_MS = 1500;
/** 请求打到 /pm 时，若服务还在启动，最多为它等多久再决定渲染什么 */
const START_WAIT_MS = 4000;

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const SHELL_CSS = `
  :root{color-scheme:dark}
  html,body{margin:0;height:100%;background:#102e27;color:#d9e0d3;
    font:13px/1.5 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
  a{color:#e2ae58}
  .bar{height:${BAR_H}px;display:flex;align-items:center;gap:8px;padding:0 10px;box-sizing:border-box;
    background:#0c241e;border-bottom:1px solid rgba(244,236,216,.12);user-select:none}
  .brandmark{display:block;flex:none;border-radius:5px}
  .dot{width:6px;height:6px;border-radius:50%;background:#a9c685;flex:none}
  .dot.bad{background:#e0856c}
  .dot.wait{background:#e2ae58}
  .name{font-family:Georgia,"Noto Serif SC","Songti SC","SimSun",serif;font-weight:600;font-size:13.5px;letter-spacing:.02em;color:#f4ecd8}
  .name .cn{font-family:"Noto Serif SC","Songti SC","SimSun",serif;font-size:12px;font-weight:600;letter-spacing:.12em;color:#a9c685;margin-left:3px}
  .ver{color:#8aa091}
  .sp{flex:1}
  .open{color:#e2ae58;text-decoration:none;padding:3px 9px;border:1px solid rgba(226,174,88,.38);border-radius:6px}
  .open:hover{background:rgba(226,174,88,.14)}
  iframe{border:0;width:100%;height:calc(100vh - ${BAR_H}px);display:block;background:#102e27}
  .page{padding:32px;max-width:720px}
  h1{font-family:Georgia,"Noto Serif SC","Songti SC","SimSun",serif;font-size:19px;font-weight:600;margin:0 0 6px;color:#f4ecd8}
  .sub{color:#b9c9bb;margin:0 0 18px}
  .row{margin:10px 0;display:flex;gap:10px;align-items:baseline}
  .k{color:#8aa091;min-width:74px;flex:none}
  code{background:rgba(244,236,216,.07);border:1px solid rgba(244,236,216,.14);border-radius:5px;padding:1px 6px;
    font-family:ui-monospace,Consolas,monospace;font-size:12px;word-break:break-all}
  .actions{margin-top:22px;display:flex;gap:10px}
  .btn{display:inline-block;padding:6px 14px;border-radius:7px;border:1px solid rgba(244,236,216,.18);
    background:rgba(244,236,216,.06);color:#f4ecd8;cursor:pointer;text-decoration:none;font-size:13px}
  .btn:hover{background:rgba(244,236,216,.11)}
  .btn.primary{background:#d9a953;border-color:#d9a953;color:#102e27;font-weight:600}
  .btn.primary:hover{background:#e2ae58}
  .hint{color:#8aa091;font-size:12px;margin-top:20px;line-height:1.7}
`;

/** 品牌标记（内联 SVG，服务未启动的兜底页也能显示）：一枚由年轮长成的 p */
const BRAND_MARK = `<svg class="brandmark" width="19" height="19" viewBox="0 0 512 512" aria-hidden="true">
  <rect width="512" height="512" rx="116" fill="#123C32"/>
  <g fill="none"><circle cx="264.4" cy="249" r="128.3" stroke="#F4ECD8" stroke-width="23.5"/>
  <circle cx="264.4" cy="249" r="83.3" stroke="#A9C685" stroke-width="19.7"/>
  <circle cx="264.4" cy="249" r="44.9" stroke="#D9A953" stroke-width="16.5"/></g>
  <circle cx="264.4" cy="249" r="16.5" fill="#F4ECD8"/>
  <path d="M128.5 122V398" fill="none" stroke="#F4ECD8" stroke-width="41" stroke-linecap="round"/>
</svg>`;

/**
 * 包装页：顶栏（状态 + 版本 + 新标签打开）+ 全高 iframe
 * `embed` 为真时省掉顶栏 —— 给 DSH 客户端插件的侧栏抽屉用：
 * 抽屉自己已经有一条带刷新/全屏/关闭的操作栏，再嵌一条就是两条杠。
 */
function wrapHtml(url, version, embed) {
  const bar = `
<div class="bar">
  ${BRAND_MARK}
  <span class="dot" title="桌面实例正常"></span>
  <span class="name">Projennial<span class="cn">年轮</span></span><span class="ver">${esc(version)}</span>
  <span class="sp"></span>
  <a class="open" href="${esc(url)}" target="_blank" rel="noopener">在新标签页打开 ↗</a>
</div>`;
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>Projennial · 年轮 ${esc(version)} — 项目的长期照料者</title>
${url ? `<link rel="icon" href="${esc(url)}/icon.svg">` : ''}
<style>${SHELL_CSS}${embed ? 'iframe{height:100vh!important}' : ''}</style>
</head>
<body>
${embed ? '' : bar}
<iframe src="${esc(url)}" title="Projennial · 年轮 完整界面" allow="clipboard-write"></iframe>
</body>
</html>
`;
}

/**
 * 兜底页：桌面实例未运行 / 无响应 / 远程访问时说明原因与下一步。
 * 绝不渲染一个注定打不开的 iframe 或一页空白。
 */
function fallbackHtml(opts) {
  const o = opts || {};
  const title = o.title || 'Projennial · 年轮';
  const reason = o.reason || '';
  const url = o.url || '';
  const dataDir = o.dataDir || '';
  const version = o.version || '';
  const instanceFile = o.instanceFile || '';
  const remote = !!o.remote;
  const autoRetry = !!o.autoRetry;

  const direct = url && !remote
    ? '<div class="row"><span class="k">实例地址</span><span><a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(url) + '</a></span></div>'
    : '';
  const actions = remote
    ? ''
    : '<div class="actions"><a class="btn primary" href="">重试</a>'
      + (url ? '<a class="btn" href="' + esc(url) + '" target="_blank" rel="noopener">直接打开桌面实例 ↗</a>' : '')
      + '</div>';
  const hint = o.hint !== undefined
    ? o.hint
    : '排查入口：<a href="/pm/info" target="_blank" rel="noopener">/pm/info</a> 返回客户端与桌面实例的实时状态 JSON。';
  const rows = [];
  if (instanceFile) rows.push('<div class="row"><span class="k">实例发现文件</span><span><code>' + esc(instanceFile) + '</code></span></div>');
  if (dataDir) rows.push('<div class="row"><span class="k">数据目录</span><span><code>' + esc(dataDir) + '</code></span></div>');
  if (version) rows.push('<div class="row"><span class="k">版本</span><span><code>v' + esc(version) + '</code></span></div>');

  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head><meta charset="utf-8"><title>Projennial · 年轮</title>',
    url && !remote ? '<link rel="icon" href="' + esc(url) + '/icon.svg">' : '',
    autoRetry ? '<meta http-equiv="refresh" content="2">' : '',
    '<style>' + SHELL_CSS + '</style>',
    '</head>',
    '<body>',
    '<div class="bar">',
    '  ' + BRAND_MARK,
    '  <span class="dot ' + (autoRetry ? 'wait' : 'bad') + '"></span>',
    '  <span class="name">Projennial<span class="cn">年轮</span></span>',
    '  <span class="ver">' + (autoRetry ? '等待桌面实例' : '桌面实例不可用') + '</span>',
    '</div>',
    '<div class="page">',
    '  <h1>' + esc(title) + '</h1>',
    '  <p class="sub">' + esc(reason) + '</p>',
    '  ' + direct,
    rows.join(''),
    '  ' + actions,
    '  <div class="hint">' + hint + '</div>',
    '</div>',
    '</body>',
    '</html>',
    ''
  ].join('\n');
}

function isRemoteClient(req) {
  const ra = req && req.socket && req.socket.remoteAddress;
  if (!ra) return false;
  return !/^(::1$|::ffff:127\.|127\.)/.test(String(ra));
}

/** 探测内嵌服务健康；任何异常都收敛成 {ok:false, reason}，绝不抛 */
function probeHealth(url, timeoutMs = PROBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let settled = false;
    const fin = (v) => { if (!settled) { settled = true; resolve(v); } };
    let req;
    try {
      req = http.get(url + '/api/health', (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { body += c; if (body.length > 16384) { try { req.destroy(); } catch (e) { } } });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(body); } catch (e) { }
          const ok = res.statusCode === 200 && !!(json && json.ok);
          fin({
            ok,
            status: res.statusCode,
            reason: ok ? '' : `健康检查返回 HTTP ${res.statusCode}`,
            data: (json && json.data) || null
          });
        });
      });
    } catch (e) { return fin({ ok: false, reason: String((e && e.message) || e) }); }
    req.setTimeout(timeoutMs, () => {
      try { req.destroy(); } catch (e) { }
      fin({ ok: false, reason: `健康检查超时（>${timeoutMs}ms）` });
    });
    req.on('error', (e) => fin({ ok: false, reason: String((e && e.message) || e) }));
  });
}

function log(ctx, level, msg) {
  const l = ctx && ctx.logger;
  try {
    if (l && typeof l[level] === 'function') l[level](msg);
    else console.log(msg);
  } catch (e) { /* 日志失败不影响功能 */ }
}

function sendHtml(res, html) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}

const DEFAULT_INSTANCE_FILE = path.join(homedir(), '.projectmonitor', 'instance.json');
const BRIDGE_BASENAME = 'dsh-inspiration-bridge.json';

function bridgeFilePath(instanceFile) {
  return process.env.PM_DSH_BRIDGE_FILE || path.join(path.dirname(instanceFile), BRIDGE_BASENAME);
}

function resolveInstanceFile(cfg) {
  const c = cfg && cfg.instanceFile ? String(cfg.instanceFile).trim() : '';
  if (c) return c;
  const env = String(process.env.PM_INSTANCE_FILE || '').trim();
  if (env) return env;
  return DEFAULT_INSTANCE_FILE;
}

function isLoopbackHost(hostname) {
  const h = String(hostname || '').replace(/^\[|\]$/g, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

/** 读桌面实例发现文件（与 server/lib/instance.js 同一契约）。永不抛。 */
function readInstanceRecord(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (e) {
    const code = e && e.code;
    return { ok: false, code: code === 'ENOENT' ? 'missing' : 'read',
      error: code === 'ENOENT' ? ('未找到实例发现文件：' + file) : ('读取实例发现文件失败：' + String((e && e.message) || e)) };
  }
  let obj = null;
  try { obj = JSON.parse(raw); } catch (e) { obj = null; }
  if (!obj || typeof obj !== 'object') return { ok: false, code: 'invalid', error: '实例发现文件不是合法 JSON：' + file };
  const port = Number(obj.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, code: 'invalid', error: '实例发现文件的 port 不合法：' + file };
  let u;
  try { u = new URL(obj.url ? String(obj.url) : ('http://127.0.0.1:' + port)); }
  catch (e) { return { ok: false, code: 'invalid', error: '实例发现文件的 url 不合法：' + file }; }
  if (u.protocol !== 'http:' || !isLoopbackHost(u.hostname)) {
    return { ok: false, code: 'invalid', error: '实例发现文件的 url 必须是本机回环 http 地址：' + file };
  }
  let finalUrl = u.origin;
  if (!u.port) {
    try { finalUrl = new URL('http://' + u.hostname + ':' + port).origin; } catch (e) { /* 保留原值 */ }
  }
  return { ok: true, url: finalUrl, port: Number(new URL(finalUrl).port || port), pid: Number(obj.pid) || 0 };
}

async function getClientSnapshot(instanceFile) {
  const rec = readInstanceRecord(instanceFile);
  if (!rec.ok) {
    return { phase: 'disconnected', healthy: false, error: rec.error || ('未找到实例：' + instanceFile),
      instanceFile, url: '', port: 0, pid: 0, version: '', dataDir: '' };
  }
  const h = await probeHealth(rec.url);
  if (!h.ok) {
    return { phase: 'unhealthy', healthy: false,
      error: '桌面实例无响应（' + rec.url + '）：' + (h.reason || '健康检查未通过'),
      instanceFile, url: rec.url, port: rec.port, pid: rec.pid, version: '', dataDir: '' };
  }
  const d = (h && h.data) || {};
  return { phase: 'ready', healthy: true, error: '', instanceFile,
    url: rec.url, port: rec.port, pid: rec.pid,
    version: String(d.version || ''), dataDir: String(d.dataDir || '') };
}

function infoPayload(snap, bridgeInfo) {
  return {
    ok: snap.phase === 'ready',
    phase: snap.phase,
    healthy: !!snap.healthy,
    error: snap.error || '',
    version: snap.version || '',
    url: snap.url || '',
    port: snap.port || 0,
    pid: snap.pid || 0,
    baseDir: snap.dataDir || '',
    dataDir: snap.dataDir || '',
    dataDirSource: '桌面实例',
    instanceFile: snap.instanceFile || '',
    mode: 'desktop-client',
    inspirationBridge: bridgeInfo || { phase: 'starting' }
  };
}

/**
 * 在 127.0.0.1 起一个只接受随机 token 的小 HTTP 桥，让桌面实例用 DSH 当前默认模型。
 * 描述写到 <instanceFile 同目录>/dsh-inspiration-bridge.json（0600）。
 * 失败（无权限等）返回 null，不阻止插件其余功能。
 */
function startInspirationBridge(ctx, instanceFile) {
  const ai = createInspirationAi(ctx);
  const token = crypto.randomBytes(24).toString('hex');
  const file = bridgeFilePath(instanceFile);

  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };

    const srv = http.createServer((req, res) => {
      const send = (status, payload) => {
        try {
          res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(payload));
        } catch (e) { }
      };
      Promise.resolve().then(async () => {
        if (String(req.headers['x-projennial-bridge-token'] || '') !== token) {
          send(403, { ok: false, error: 'forbidden' });
          return;
        }
        const u = new URL(req.url || '/', 'http://127.0.0.1');
        if (req.method === 'GET' && u.pathname === '/info') {
          send(200, { ok: true, data: ai.info() });
          return;
        }
        if (req.method === 'POST' && u.pathname === '/generate') {
          const chunks = [];
          let size = 0;
          for await (const c of req) {
            size += c.length;
            if (size > 256 * 1024) { send(413, { ok: false, error: 'prompt too large' }); return; }
            chunks.push(c);
          }
          let body = null;
          try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { body = null; }
          if (!body || typeof body.prompt !== 'string') { send(400, { ok: false, error: 'prompt required' }); return; }
          const result = await ai.generate(body.prompt);
          send(200, { ok: true, data: result });
          return;
        }
        send(404, { ok: false, error: 'not found' });
      }).catch((e) => { try { send(500, { ok: false, error: String((e && e.message) || e) }); } catch (e2) { } });
    });

    srv.once('error', (e) => { log(ctx, 'warn', '[projennial] DSH 模型桥启动失败：' + String((e && e.message) || e)); done(null); });
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      const url = 'http://127.0.0.1:' + port;
      const desc = { version: 1, kind: 'dsh-inspiration-bridge', url, token, pid: process.pid, startedAt: new Date().toISOString() };
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = file + '.' + process.pid + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(desc, null, 2) + '\n', { mode: 0o600 });
        fs.renameSync(tmp, file);
      } catch (e) {
        try { srv.close(); } catch (e2) { }
        log(ctx, 'warn', '[projennial] 写入 DSH 模型桥描述失败：' + String((e && e.message) || e));
        done(null);
        return;
      }
      const info = ai.info();
      done({
        url, token, info,
        close: () => new Promise((res) => {
          try {
            const cur = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (cur && cur.token === token) fs.unlinkSync(file);
          } catch (e) { }
          try { srv.close(() => res()); } catch (e) { res(); }
          const t = setTimeout(res, 1000); if (t && t.unref) t.unref();
        })
      });
    });
  });
}

export function apply(ctx, config) {
  ctx.effect(() => {
    const cfg = config || {};
    const instanceFile = resolveInstanceFile(cfg);
    if (cfg.ignoredLegacy && cfg.ignoredLegacy.length) {
      log(ctx, 'warn', '[projennial] 已忽略旧版内嵌服务配置：' + cfg.ignoredLegacy.join(', ') + '（客户端模式使用桌面实例）');
    }

    const bridgeState = { phase: 'starting', url: '', error: '', available: false, provider: '', model: '', reason: '' };
    let bridgeHandle = null;

    const bridgeStarted = (async () => {
      try {
        const h = await startInspirationBridge(ctx, instanceFile);
        if (h) {
          bridgeHandle = h;
          bridgeState.phase = 'ready';
          bridgeState.url = h.url;
          bridgeState.available = !!(h.info && h.info.available);
          bridgeState.provider = (h.info && h.info.provider) || '';
          bridgeState.model = (h.info && h.info.model) || '';
          bridgeState.reason = (h.info && h.info.reason) || '';
          log(ctx, 'info', '[projennial] DSH 模型桥已就绪：' + h.url);
        } else {
          bridgeState.phase = 'failed';
          bridgeState.error = 'DSH 模型桥启动失败';
        }
      } catch (e) {
        bridgeState.phase = 'failed';
        bridgeState.error = String((e && e.message) || e);
        log(ctx, 'warn', '[projennial] DSH 模型桥初始化失败：' + bridgeState.error);
      }
    })();

    const hasWebServer = !!(ctx.webServer && typeof ctx.webServer.register === 'function');
    let disposeRoute = null;

    if (hasWebServer) {
      disposeRoute = ctx.webServer.register({
        kind: 'prefix',
        path: '/pm',
        handler: async (req, res) => {
          try {
            const url = new URL(req.url, 'http://localhost');
            const snap = await getClientSnapshot(instanceFile);

            if (url.pathname === '/pm/info' || url.pathname === '/pm/info/') {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
              res.end(JSON.stringify(infoPayload(snap, bridgeState), null, 2));
              return;
            }

            if (snap.phase !== 'ready') {
              const gone = snap.phase === 'disconnected';
              sendHtml(res, fallbackHtml({
                title: gone ? '等待 Projennial · 年轮 桌面版' : 'Projennial · 年轮 桌面实例无响应',
                reason: snap.error,
                url: snap.url,
                dataDir: snap.dataDir,
                version: snap.version,
                instanceFile: snap.instanceFile,
                autoRetry: true,
                hint: gone
                  ? '请先打开 Projennial 桌面版（或在本机启动 CLI 实例：<code>node server/server.js --no-browser</code>）。本页每 2 秒自动重试；客户端不再内嵌服务、也不会另写一份数据。排查入口：<a href="/pm/info" target="_blank" rel="noopener">/pm/info</a>。'
                  : '桌面实例可能已退出或换了端口；重新打开桌面版后点「重试」。本页每 2 秒自动重试。排查入口：<a href="/pm/info" target="_blank" rel="noopener">/pm/info</a>。'
              }));
              return;
            }

            if (isRemoteClient(req)) {
              sendHtml(res, fallbackHtml({
                title: 'Projennial · 年轮 只能在 DSH 所在的那台电脑上打开',
                reason: '桌面实例只监听回环地址（' + snap.url + '），你当前是从另一台设备访问 DSH 的，那台设备上的 127.0.0.1 并不是这台电脑。',
                url: snap.url, dataDir: snap.dataDir, version: snap.version,
                instanceFile: snap.instanceFile, remote: true,
                hint: '怎么办：在运行 dsh 的这台电脑上打开 <code>http://127.0.0.1</code> 对应端口的 <code>/pm/</code>；或者直接用桌面版 / 局域网版 Projennial · 年轮（它们各自带访问控制）。<br>不建议把桌面实例直接暴露到局域网 —— 它没有访问口令。'
              }));
              return;
            }

            sendHtml(res, wrapHtml(snap.url, snap.version, url.searchParams.get('embed') === '1'));
          } catch (e) {
            try {
              sendHtml(res, fallbackHtml({
                title: 'Projennial · 年轮 客户端出错',
                reason: String((e && e.message) || e),
                instanceFile
              }));
            } catch (e2) { }
          }
        }
      });
      log(ctx, 'info', '[projennial] 已在 dsh Web UI 注册 /pm 路由（桌面实例客户端；发现文件：' + instanceFile + '）');
    } else {
      log(ctx, 'warn', '[projennial] dsh 无 webServer 服务，未注册 /pm 路由');
    }

    // 启动时给一条日志：连上了哪台桌面实例 / 还是待启动。
    (async () => {
      try {
        const s = await getClientSnapshot(instanceFile);
        if (s.phase === 'ready') log(ctx, 'info', '[projennial] 桌面实例客户端就绪：' + s.url + '（数据目录：' + s.dataDir + '）');
        else log(ctx, 'warn', '[projennial] 尚未连接桌面实例：' + (s.error || ''));
      } catch (e) { /* 不影响 */ }
    })();

    return async () => {
      try { if (typeof disposeRoute === 'function') disposeRoute(); } catch (e) { }
      try { await bridgeStarted; } catch (e) { }
      try { if (bridgeHandle) await bridgeHandle.close(); } catch (e) { }
    };
  }, 'projennial: desktop instance client');
}

/**
 * 定点验证通道（非对外契约）。
 */
export const _internals = {
  wrapHtml, fallbackHtml, probeHealth, BAR_H, PROBE_TIMEOUT_MS,
  readInstanceRecord, getClientSnapshot, infoPayload,
  resolveInstanceFile, bridgeFilePath
};
