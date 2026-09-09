#!/usr/bin/env node
/**
 * server.js —— ProjectMonitor 本地服务入口
 *
 * 零第三方依赖：仅使用 Node 内置模块。
 * 只监听 127.0.0.1，不对外暴露。
 *
 * 用法：
 *   node server/server.js            启动（默认 8787）
 *   node server/server.js --port 9000 指定端口
 *   node server/server.js --no-browser 不自动打开浏览器
 */

const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const { URL } = require('url');
const os = require('os');

const { Store } = require('./lib/store');
const git = require('./lib/git');
const scanner = require('./lib/scanner');
const promptLib = require('./lib/prompt');
const dispatcher = require('./lib/dispatcher');
const { Scheduler } = require('./lib/scheduler');
const api = require('./routes/api');
const { nowStr, toInt, fmtDate } = require('./lib/util');

const VERSION = '1.0.0';
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const BACKUP_DIR = path.join(ROOT, 'backups');
const LOG_DIR = path.join(ROOT, 'logs');
const WEB_DIR = path.join(ROOT, 'web');

// ---------------- 参数 ----------------
const argv = process.argv.slice(2);
function argVal(name, def) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
}
const WANT_PORT = toInt(argVal('port', 8787), 8787);
const NO_BROWSER = argv.includes('--no-browser');
// 局域网模式：--lan 或 --host 0.0.0.0。开启后手机/平板同 WiFi 可访问。
const LAN_MODE = argv.includes('--lan') || argv.includes('--expose');
const HOST = (argVal('host', '') || (LAN_MODE ? '0.0.0.0' : '127.0.0.1')).trim() || (LAN_MODE ? '0.0.0.0' : '127.0.0.1');

/** 收集本机局域网 IPv4 地址（仅用于启动提示） */
function lanAddresses() {
  const out = [];
  try {
    const ifaces = os.networkInterfaces();
    for (const name of Object.keys(ifaces || {})) {
      for (const ni of ifaces[name] || []) {
        // 排除回环与 APIPA（169.254.*，虚拟网卡/未获取到 DHCP 时的无效地址）
        if (ni.family === 'IPv4' && !ni.internal && !/^169\.254\./.test(ni.address)) out.push(ni.address);
      }
    }
  } catch (e) { }
  return out;
}

// ---------------- 局域网访问口令 ----------------
// 说明：--lan 会把控制台暴露到整个 WiFi 网段，任何连上同一网络的设备都能看到
// 项目路径、提交记录，并能触发扫描与任务派发。因此强制启用一次性口令保护。
const crypto = require('crypto');
const LAN_LOGIN_PATH = '/api/lan-login';
const LAN_COOKIE = 'pm_lan';
const ASSET_EXT = new Set(['.css', '.js', '.png', '.svg', '.ico', '.jpg', '.jpeg', '.gif', '.woff2', '.webmanifest']);
let LAN_TOKEN = '';

function loadLanToken() {
  const cfgPath = path.join(ROOT, 'config.local.json');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch (e) { cfg = {}; }
  if (cfg.lanToken && String(cfg.lanToken).length >= 4) return String(cfg.lanToken);
  const t = crypto.randomBytes(4).toString('hex').toUpperCase();
  cfg.lanToken = t;
  try { fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8'); } catch (e) { }
  return t;
}
if (LAN_MODE) LAN_TOKEN = loadLanToken();

function isLoopbackIp(ip) {
  if (!ip) return false;
  const s = String(ip);
  return s === '127.0.0.1' || s === '::1' || s === '::ffff:127.0.0.1' || s === 'localhost';
}

function parseCookies(str) {
  const out = {};
  for (const kv of String(str || '').split(';')) {
    const i = kv.indexOf('=');
    if (i > 0) out[kv.slice(0, i).trim()] = decodeURIComponent(kv.slice(i + 1).trim());
  }
  return out;
}

function isLanAuthorized(req) {
  if (!LAN_TOKEN) return true;
  const ck = parseCookies(req.headers.cookie);
  const want = crypto.createHash('sha256').update(LAN_TOKEN).digest('hex');
  return ck[LAN_COOKIE] === want;
}

function isAllowedOrigin(origin, host) {
  if (!origin) return false;
  try {
    const h = new URL(origin).hostname;
    if (h === '127.0.0.1' || h === 'localhost') return true;
    if (/^192\.168\./.test(h) || /^10\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
    return !!host && h === host;
  } catch (e) { return false; }
}

// ---------------- 日志 ----------------
fs.mkdirSync(LOG_DIR, { recursive: true });
const logStream = fs.createWriteStream(path.join(LOG_DIR, 'server.log'), { flags: 'a' });
function log(msg) {
  const line = `[${nowStr()}] ${msg}`;
  console.log(line);
  try { logStream.write(line + '\n'); } catch (e) { }
}

// ---------------- 配置 ----------------
async function loadConfig() {
  let def = {};
  try { def = JSON.parse(await fsp.readFile(path.join(ROOT, 'config.default.json'), 'utf8')); } catch (e) { }
  let local = {};
  try { local = JSON.parse(await fsp.readFile(path.join(ROOT, 'config.local.json'), 'utf8')); } catch (e) { }
  const cfg = Object.assign({}, def, { local });
  cfg.version = VERSION;
  return cfg;
}

// ---------------- 主题清单（与 web/theme.css 保持一致）----------------
const THEMES = [
  { id: 'oled', name: '纯黑', desc: 'OLED 夜间省电', dark: true, color: '#7C5CFF' },
  { id: 'eyecare', name: '护眼', desc: '长时间阅读', dark: true, color: '#6FB98F' },
  { id: 'cyber', name: '赛博朋克', desc: '霓虹个性', dark: true, color: '#FF2E88' },
  { id: 'midnight', name: '深空蓝', desc: '通用深色', dark: true, color: '#3B82F6' },
  { id: 'light', name: '极简浅色', desc: '白天/投屏', dark: false, color: '#2563EB' },
  { id: 'sepia', name: '纸质暖色', desc: '暖光阅读', dark: false, color: '#A16207' }
];

// ---------------- 主流程 ----------------
async function main() {
  const config = await loadConfig();
  const store = new Store(DATA_DIR, BACKUP_DIR);

  const app = {
    rootDir: ROOT,
    version: VERSION,
    store,
    config,
    configLocal: config.local || {},
    themes: THEMES,
    log,
    scheduler: null,
    /**
     * 构造 scanner 需要的上下文并执行 fn
     * ctx: { store, config, tasksOf, lastScanOf, ingestCommits }
     */
    async withCtx(fn) {
      const [tasks, scans] = await Promise.all([store.read('tasks'), store.read('scans')]);
      const lastScanMap = {};
      for (const s of scans) lastScanMap[s.project_id] = s; // 顺序写入，最后一个即最新
      const ctx = {
        store,
        config,
        tasksOf: (pid) => tasks.filter(t => t.project_id === pid),
        lastScanOf: (pid) => lastScanMap[pid] || null,
        ingestCommits: async (project, limit) => ingestCommits(store, project, limit)
      };
      return fn(ctx);
    },
    getProjects: () => store.read('projects'),
    getTasks: () => store.read('tasks'),
    buildPromptFn: (task, project, style) => buildPromptSync(task, project, style),
    dispatchFn: async (opts) => dispatcher.dispatch(Object.assign({
      config, configLocal: app.configLocal,
      apiKey: (app.configLocal || {}).apiKey
    }, opts)),
    scanAllFn: (projects, trigger, cc) => app.withCtx(ctx => scanner.scanAll(projects, ctx, trigger, cc))
  };

  // 提示词同步版本（scheduler 需要同步调用）
  let settingsCache = null;
  async function refreshSettingsCache() { settingsCache = await api.getSettings(app); }
  function buildPromptSync(task, project, style) {
    return promptLib.buildPrompt(task, project, style, settingsCache || {});
  }

  // 初始化设置
  await refreshSettingsCache();
  await api.syncConfig(app);

  // 首次启动写入示例数据
  const seeded = await api.seedDemo(app);
  if (seeded) log('已写入示例数据（4 个示例项目 + 5 条示例任务），可在设置页一键清空');

  // 启动调度器
  app.scheduler = new Scheduler({
    store,
    config,
    getProjects: () => store.read('projects'),
    getTasks: () => store.read('tasks'),
    scanAllFn: (projects, trigger, cc) => app.withCtx(ctx => scanner.scanAll(projects, ctx, trigger, cc)),
    dispatchFn: (opts) => app.dispatchFn(opts),
    buildPromptFn: (task, project, style) => buildPromptSync(task, project, style),
    log
  });
  app.refreshSettingsCache = refreshSettingsCache;
  app.scheduler.start();

  // ---------------- HTTP 服务 ----------------
  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.png': 'image/png',
    '.woff2': 'font/woff2'
  };

  /** 局域网口令登录：POST {token} → 下发 HttpOnly cookie */
  async function handleLanLogin(req, res) {
    if (!LAN_MODE) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, data: { ok: true, required: false } }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, data: { ok: isLanAuthorized(req), required: true } }));
      return;
    }
    let body = '';
    try { for await (const c of req) body += c; } catch (e) { }
    let token = '';
    try { token = String((JSON.parse(body || '{}').token) || '').trim().toUpperCase(); } catch (e) { }
    if (token && token === LAN_TOKEN) {
      const hv = crypto.createHash('sha256').update(LAN_TOKEN).digest('hex');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': `${LAN_COOKIE}=${hv}; Path=/; Max-Age=${60 * 60 * 24 * 30}; HttpOnly; SameSite=Lax`
      });
      res.end(JSON.stringify({ ok: true, data: { ok: true } }));
    } else {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: '口令不正确' }));
    }
  }

  const server = http.createServer(async (req, res) => {
    const t0 = Date.now();
    try {
      const host = (req.headers.host || '').split(':')[0];
      const urlObj = new URL(req.url, `http://${host || '127.0.0.1'}:${WANT_PORT}`);
      const pathname = urlObj.pathname || '/';

      // CORS：仅允许本机 / 同网段页面
      const origin = req.headers.origin || '';
      res.setHeader('Access-Control-Allow-Origin', isAllowedOrigin(origin, host) ? origin : `http://127.0.0.1:${WANT_PORT}`);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

      // 局域网访问口令校验（仅 --lan 模式生效）
      if (LAN_MODE && !isLoopbackIp(req.socket.remoteAddress) && pathname !== LAN_LOGIN_PATH) {
        if (!isLanAuthorized(req)) {
          const ext0 = path.extname(pathname).toLowerCase();
          const isApi = pathname.startsWith('/api/');
          const isAsset = ASSET_EXT.has(ext0);
          // 页面外壳（无扩展名 / .html）：放行，交给前端弹口令框
          // 静态资源（css/js/图片/manifest）：放行，否则页面渲染不出来
          // 其余（含全部 API）：401，前端收到后弹输入框
          if (!isAsset && (isApi || (ext0 !== '' && ext0 !== '.html'))) {
            res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, needToken: true, error: '需要局域网访问口令' }));
            return;
          }
          if (!ext0 || ext0 === '.html') {
            const html = await fsp.readFile(path.join(WEB_DIR, 'index.html'), 'utf8');
            res.writeHead(200, { 'Content-Type': MIME['.html'] });
            res.end(html);
            return;
          }
        }
      }

      if (pathname === LAN_LOGIN_PATH) {
        await handleLanLogin(req, res);
        return;
      }

      if (pathname.startsWith('/api/')) {
        await api.handle(req, res, app, urlObj);
        log(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - t0}ms`);
        return;
      }

      // 静态文件
      let rel = pathname === '/' ? '/index.html' : pathname;
      if (rel.includes('..')) { res.writeHead(403); res.end('Forbidden'); return; }
      const file = path.join(WEB_DIR, rel.replace(/^\/+/, ''));
      if (!file.startsWith(WEB_DIR)) { res.writeHead(403); res.end('Forbidden'); return; }
      let st = null;
      try { st = await fsp.stat(file); } catch (e) { st = null; }
      if (!st || !st.isFile()) {
        // SPA 兜底
        try {
          const html = await fsp.readFile(path.join(WEB_DIR, 'index.html'), 'utf8');
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(html);
        } catch (e2) { res.writeHead(404); res.end('Not Found'); }
        return;
      }
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache'
      });
      const buf = await fsp.readFile(file);
      res.end(buf);
      log(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - t0}ms`);
    } catch (e) {
      log(`请求异常：${String((e && e.message) || e)}`);
      try { res.writeHead(500); res.end('Internal Server Error'); } catch (e2) { }
    }
  });

  // 端口占用自动 +1
  let port = WANT_PORT;
  const maxTry = 5;
  for (let i = 0; i < maxTry; i++) {
    const p = WANT_PORT + i;
    const okBind = await new Promise((resolve) => {
      const onErr = (err) => {
        if (err.code === 'EADDRINUSE') resolve(false);
        else resolve(false);
      };
      server.once('error', onErr);
      server.listen(p, HOST, () => { server.removeListener('error', onErr); resolve(true); });
    });
    if (okBind) { port = p; break; }
    if (i === maxTry - 1) {
      log(`端口 ${WANT_PORT}-${WANT_PORT + maxTry - 1} 均被占用，启动失败`);
      process.exit(1);
    }
  }

  const url = `http://127.0.0.1:${port}`;
  log('============================================');
  log(`ProjectMonitor v${VERSION} 已启动`);
  log(`访问地址：${url}`);
  if (LAN_MODE) {
    log(`监听地址：${HOST}（局域网模式）`);
    log(`局域网访问口令：${LAN_TOKEN}  →  手机首次打开时输入一次即可`);
    const lans = lanAddresses();
    if (lans.length) lans.forEach((a) => log(`手机/平板访问：http://${a}:${port}`));
    else log('未检测到局域网 IP，请确认已连接 WiFi/网线');
    log('提示：手机浏览器打开后使用「添加到主屏幕」，即可像 App 一样全屏使用');
  }
  log(`数据目录：${DATA_DIR}`);
  log(`日志目录：${LOG_DIR}`);
  log('============================================');

  if (!NO_BROWSER) {
    try {
      const cmd = process.platform === 'win32' ? 'explorer' : (process.platform === 'darwin' ? 'open' : 'xdg-open');
      spawn(cmd, [url], { detached: true, stdio: 'ignore' }).unref();
    } catch (e) { }
  }

  // 优雅退出
  const shutdown = () => {
    log('正在停止服务…');
    try { app.scheduler.stop(); } catch (e) { }
    server.close(() => { log('已停止'); process.exit(0); });
    setTimeout(() => process.exit(0), 3000);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('uncaughtException', (e) => log('未捕获异常：' + String((e && e.stack) || e)));
  process.on('unhandledRejection', (e) => log('未处理拒绝：' + String((e && e.stack) || e)));
}

/**
 * 提交记录增量入库
 */
async function ingestCommits(store, project, limit = 200) {
  if (!project.folder_path) return 0;
  const isGit = await git.isRepo(project.folder_path);
  if (!isGit) return 0;
  const list = await git.log(project.folder_path, limit);
  if (!list.length) return 0;
  const exist = await store.read('commits');
  const seen = new Set(exist.filter(c => c.project_id === project.id).map(c => c.hash));
  const fresh = [];
  for (const c of list) {
    const id = project.id + '_' + c.hash;  // 稳定 id：按 project + hash
    fresh.push({
      id,
      project_id: project.id,
      hash: c.hash,
      short_hash: c.shortHash,
      author: c.author,
      email: c.email,
      date: c.date,
      message: c.message,
      body: '',
      files_changed: 0,
      insertions: 0,
      deletions: 0,
      created_at: nowStr()
    });
  }
  if (fresh.length) {
    // 只为最近 30 条抓变更统计，避免大量 git 调用拖慢扫描
    for (let i = 0; i < Math.min(30, fresh.length); i++) {
      const st = await git.commitStat(project.folder_path, fresh[i].hash);
      fresh[i].files_changed = st.files;
      fresh[i].insertions = st.insertions;
      fresh[i].deletions = st.deletions;
    }
    // dedupeKey: id 即 project_id + hash，避免并发场景下重复入库
    const added = await store.append('commits', fresh, { dedupeKey: 'id' });
    return added;
  }
  return 0;
}

main().catch(e => {
  console.error('启动失败：', e);
  process.exit(1);
});
