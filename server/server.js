#!/usr/bin/env node
/**
 * server.js —— Projennial · 年轮本地服务
 *
 * 零第三方依赖：仅使用 Node 内置模块。
 *
 * 两种用法：
 *
 *   1) 命令行（开发/局域网）：
 *        node server/server.js                默认 127.0.0.1:8787
 *        node server/server.js --port 9000    指定端口
 *        node server/server.js --lan          监听 0.0.0.0 + 口令保护
 *        node server/server.js --no-browser   不自动开浏览器
 *
 *   2) 嵌入式（桌面壳 Electron）：
 *        const { createServer } = require('./server/server');
 *        const inst = await createServer({
 *          port: 0,                                  // 0 = 由系统分配空闲端口
 *          baseDir: app.getPath('userData'),         // data/backups/logs 落在这里
 *          quiet: true, noBrowser: true
 *        });
 *        // inst.url / inst.port / inst.app / await inst.close()
 *
 * 为什么把入口拆成 createServer：
 *   打包后代码在只读的 app.asar 内，任何写入（CSV、备份、日志、config.local.json）
 *   都会失败，必须由外部注入可写目录。同时端口交给系统分配，彻底避免端口冲突。
 */

const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const { URL } = require('url');
const os = require('os');
const crypto = require('crypto');

const { Store } = require('./lib/store');
const git = require('./lib/git');
const scanner = require('./lib/scanner');
const promptLib = require('./lib/prompt');
const dispatcher = require('./lib/dispatcher');
const { Scheduler } = require('./lib/scheduler');
const rulesync = require('./lib/rulesync');
const memorylib = require('./lib/memorylib');
const memorysync = require('./lib/memorysync');
const instance = require('./lib/instance');
const access = require('./lib/access');
const { PeerLink } = require('./lib/peer/link');
const api = require('./routes/api');
const taskArchive = require('./lib/taskArchive');
const updateCheck = require('./lib/updateCheck');
const { nowStr, toInt, fmtDate, mapLimit } = require('./lib/util');

const VERSION = '2.0.1';

/** 只读资源根：web/、config.default.json 打包含在 asar 内，只能读不能写 */
const ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT, 'web');

/** 默认端口；传 0 表示由系统分配空闲端口 */
const DEFAULT_PORT = 8787;

// ---------------- 主题清单（与 web/theme.css 保持一致）----------------
const THEMES = [
  { id: 'perennial', name: '年轮', desc: '深松绿 · 燕麦纸 · 赭金', dark: true, color: '#D9A953' },
  { id: 'oled', name: '纯黑', desc: 'OLED 夜间省电', dark: true, color: '#7C5CFF' },
  { id: 'eyecare', name: '护眼', desc: '长时间阅读', dark: true, color: '#6FB98F' },
  { id: 'cyber', name: '赛博朋克', desc: '霓虹个性', dark: true, color: '#FF2E88' },
  { id: 'midnight', name: '深空蓝', desc: '通用深色', dark: true, color: '#3B82F6' },
  { id: 'light', name: '极简浅色', desc: '白天/投屏', dark: false, color: '#2563EB' },
  { id: 'sepia', name: '纸质暖色', desc: '暖光阅读', dark: false, color: '#A16207' }
];

const LAN_LOGIN_PATH = '/api/lan-login';
const LAN_COOKIE = 'pm_lan';
const ASSET_EXT = new Set(['.css', '.js', '.png', '.svg', '.ico', '.jpg', '.jpeg', '.gif', '.woff2', '.webmanifest']);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  // 少了这条，manifest 会以 application/octet-stream 下发，
  // 严格的浏览器直接忽略它 →「添加到主屏幕」失效（PWA 是本项目的既有能力）
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

// ---------------- 纯函数工具 ----------------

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

function isAllowedOrigin(origin, host) {
  if (!origin) return false;
  try {
    const h = new URL(origin).hostname;
    if (h === '127.0.0.1' || h === 'localhost') return true;
    if (/^192\.168\./.test(h) || /^10\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
    return !!host && h === host;
  } catch (e) { return false; }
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
    // 已入库的提交直接跳过。
    // ⚠️ 这里曾是死代码：seen 建了却从没用过，200 条无条件 push、再对前 30 条逐个跑
    // git commitStat（每条一个 `git show --numstat` 子进程），最后靠 append 的 dedupeKey
    // 把重复挡掉 —— 功能对，但**每轮扫描每项目白跑 30 次 git 子进程**（30 个项目 ≈ 900 次
    // spawn，而且是顺序跑的）。跳过后入库结果与原来逐条一致：
    //   · 新提交总在 git log 头部 → 依旧落在「前 30 条抓统计」的窗口内；
    //   · 老提交本来就会被 dedupeKey 丢掉，不更新任何字段。
    if (seen.has(c.hash)) continue;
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
    // 只为最近 30 条抓变更统计，避免大量 git 调用拖慢扫描；
    // 并发 4 路（mapLimit 保持下标顺序，fresh 顺序不受完成顺序影响）：
    // 首次大导入时 30 个 git 子进程顺序跑是最慢的一步，4 路并行约省 3/4 等待时间。
    const head = fresh.slice(0, 30);
    const stats = await mapLimit(head, 4, (c) => git.commitStat(project.folder_path, c.hash));
    for (let i = 0; i < head.length; i++) {
      const st = stats[i] || { files: 0, insertions: 0, deletions: 0 };
      head[i].files_changed = st.files;
      head[i].insertions = st.insertions;
      head[i].deletions = st.deletions;
    }
    // dedupeKey: id 即 project_id + hash，避免并发场景下重复入库
    const added = await store.append('commits', fresh, { dedupeKey: 'id' });
    return added;
  }
  return 0;
}

// ---------------- 创建服务 ----------------

/**
 * @param {object} opts
 * @param {number} [opts.port=8787]        0 = 系统分配空闲端口
 * @param {string} [opts.host]             默认 127.0.0.1；lan 模式强制 0.0.0.0
 * @param {boolean} [opts.lan=false]       局域网模式（含口令保护）
 * @param {boolean} [opts.noBrowser=false] 不自动打开浏览器
 * @param {boolean} [opts.quiet=false]     不往 stdout 打印（桌面壳用）
 * @param {string} [opts.baseDir]          可写根目录；data/backups/logs 由它派生（默认项目根）
 * @param {string} [opts.dataDir]          CSV 数据目录（覆盖 baseDir 派生值）
 * @param {string} [opts.backupDir]        备份目录
 * @param {string} [opts.logDir]           日志目录
 * @param {string} [opts.configDir]        config.local.json 所在目录（默认同 baseDir）
 * @param {string} [opts.sampleDir]        示例项目指向的目录（默认项目根）
 * @param {string} [opts.memoryHome]      记忆盘点 HOME 重定向（默认 PM_MEMORY_HOME / 用户目录；测试专用）
 * @param {function} [opts.onLog]          日志回调，每行调用一次
 * @param {function} [opts.workspaceResolver] DSH 插件注入：folder_path → DSH 工作区；独立运行时为 null
 * @param {string} [opts.peerIdentityFile] 跨机协作身份文件（测试注入；默认 PM_IDENTITY_FILE / ~/.projectmonitor/identity.json）
 * @param {string} [opts.peerPeersFile]    跨机协作配对文件（测试注入；默认 PM_PEERS_FILE / ~/.projectmonitor/peers.json）
 * @param {boolean} [opts.registerInstance] 是否注册为本机常驻实例（写 instance.json、允许 Peer 自动监听）；默认 false（dsh 内嵌副本安全默认）
 * @returns {Promise<{server, port, host, url, app, close, peer}>}
 */
async function createServer(opts = {}) {
  // ---- 可写目录解析 ----
  const baseDir = opts.baseDir || ROOT;
  const DATA_DIR = opts.dataDir || path.join(baseDir, 'data');
  const BACKUP_DIR = opts.backupDir || path.join(baseDir, 'backups');
  const LOG_DIR = opts.logDir || path.join(baseDir, 'logs');
  const CONFIG_DIR = opts.configDir || baseDir;
  const SAMPLE_DIR = opts.sampleDir || ROOT;
  const CONFIG_LOCAL = path.join(CONFIG_DIR, 'config.local.json');

  for (const d of [DATA_DIR, BACKUP_DIR, LOG_DIR, CONFIG_DIR]) {
    try { fs.mkdirSync(d, { recursive: true }); } catch (e) { }
  }

  // ---- 运行参数 ----
  const WANT_PORT = Number.isInteger(opts.port) && opts.port >= 0 ? opts.port : DEFAULT_PORT;
  const LAN_MODE = !!opts.lan;
  const NO_BROWSER = !!opts.noBrowser;
  const HOST = String(opts.host || (LAN_MODE ? '0.0.0.0' : '127.0.0.1')).trim() || '127.0.0.1';

  // ---- 日志 ----
  let logStream = null;
  try {
    logStream = fs.createWriteStream(path.join(LOG_DIR, 'server.log'), { flags: 'a' });
    // 日志流自身出错（磁盘满、句柄失效）不能拖垮服务；吞掉即可
    logStream.on('error', () => { logStream = null; });
  } catch (e) { logStream = null; }

  function log(msg) {
    const line = `[${nowStr()}] ${msg}`;
    if (!opts.quiet) { try { console.log(line); } catch (e) { } }
    // writable 判断必须有：close() 会先 end() 流再写最后一行，
    // 不判断就会抛 ERR_STREAM_WRITE_AFTER_END 把进程带崩。
    if (logStream && logStream.writable) {
      try { logStream.write(line + '\n'); } catch (e) { }
    }
    if (typeof opts.onLog === 'function') { try { opts.onLog(line); } catch (e) { } }
  }

  // ---- 局域网口令 ----
  let LAN_TOKEN = '';
  function loadLanToken() {
    let cfg = {};
    try { cfg = JSON.parse(fs.readFileSync(CONFIG_LOCAL, 'utf8')); } catch (e) { cfg = {}; }
    if (cfg.lanToken && String(cfg.lanToken).length >= 4) return String(cfg.lanToken);
    const t = crypto.randomBytes(4).toString('hex').toUpperCase();
    cfg.lanToken = t;
    try { fs.writeFileSync(CONFIG_LOCAL, JSON.stringify(cfg, null, 2), 'utf8'); } catch (e) { }
    return t;
  }
  if (LAN_MODE) LAN_TOKEN = loadLanToken();

  function isLanAuthorized(req) {
    if (!LAN_TOKEN) return true;
    const ck = parseCookies(req.headers.cookie);
    const want = crypto.createHash('sha256').update(LAN_TOKEN).digest('hex');
    return ck[LAN_COOKIE] === want;
  }

  // ---- 配置 ----
  async function loadConfig() {
    let def = {};
    try { def = JSON.parse(await fsp.readFile(path.join(ROOT, 'config.default.json'), 'utf8')); } catch (e) { }
    let local = {};
    try { local = JSON.parse(await fsp.readFile(CONFIG_LOCAL, 'utf8')); } catch (e) { }
    const cfg = Object.assign({}, def, { local });
    cfg.version = VERSION;
    return cfg;
  }

  // ---- 主流程 ----
  const config = await loadConfig();
  const store = new Store(DATA_DIR, BACKUP_DIR);
  await access.ensureSeedRoles(store);

  const app = {
    rootDir: ROOT,
    dataDir: DATA_DIR,
    backupDir: BACKUP_DIR,
    logDir: LOG_DIR,
    configDir: CONFIG_DIR,
    sampleDir: SAMPLE_DIR,
    version: VERSION,
    lanMode: LAN_MODE,
    isLanAuthorized: isLanAuthorized,
    updateChecker: updateCheck.createUpdateChecker({ current: VERSION }),
    store,
    config,
    configLocal: config.local || {},
    // 规则同步的 HOME 重定向（默认 undefined → rulesync 内部按 PM_RULESYNC_HOME / os.homedir() 解析）
    ruleSyncHome: opts.ruleSyncHome || undefined,
    // 记忆盘点的 HOME 重定向（默认 undefined -> memory 内部按 PM_MEMORY_HOME / os.homedir() 解析）
    memoryHome: opts.memoryHome || undefined,
    // 由 DSH 插件注入：直接使用当前 DSH 默认模型解析灵感；独立运行时为 null，走已有 api/cli 通道
    inspirationAi: opts.inspirationAi || null,
    // 由 DSH 插件注入：把项目 folder_path 映射到 DSH 工作区；独立运行时为 null（不能唤醒 DSH 任务窗口）
    workspaceResolver: typeof opts.workspaceResolver === 'function' ? opts.workspaceResolver : null,
    themes: THEMES,
    lanToken: LAN_TOKEN,
    port: 0,
    url: '',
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
    dispatchFn: async (opts2) => dispatcher.dispatch(Object.assign({
      config, configLocal: app.configLocal,
      apiKey: (app.configLocal || {}).apiKey
    }, opts2)),
    scanAllFn: (projects, trigger, cc) => app.withCtx(ctx => scanner.scanAll(projects, ctx, trigger, cc)),
    analyzeFn: (projects, channel) => api.analyzeAll(app, projects, channel),
    // 规则漂移检测（只读重算）：调度器定时调用，drift/missing 逐条打日志告警
    checkRulesFn: () => rulesync.checkAll({
      store, dataDir: DATA_DIR, homeDir: app.ruleSyncHome,
      getProjects: () => store.read('projects'), log
    }),
    // 记忆分发漂移检测（只读重算，M12.4）：调度器定时调用，drift/missing/error 逐条打日志
    checkMemoryFn: async () => {
      const items = await memorylib.listItemsFull(store, DATA_DIR);
      if (!items.length) return { items: [] };
      const ctx = { homeDir: app.memoryHome || undefined, dataDir: DATA_DIR, projects: await store.read('projects') };
      return memorysync.check(store, items, ctx, {});
    }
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
  const recovered = await api.recoverStaleInspirations(store);
  if (recovered) log(`已收尾 ${recovered} 条上次中断的灵感解析记录`);
  const recoveredMeetings = await api.recoverStaleMeetings(store);
  if (recoveredMeetings) log(`已收尾 ${recoveredMeetings} 条上次中断的会议纪要提炼记录`);
  const archivedTasks = await taskArchive.archiveStaleTasks(store).catch((e) => {
    log(`自动归档过期任务失败：${String((e && e.message) || e)}`);
    return 0;
  });
  if (archivedTasks) log(`已自动归档 ${archivedTasks} 条完成满 3 天的任务`);

  // 首次启动导入规则库种子（规则同步 v1.9）：正文以本机蓝本为准，蓝本缺失用内置兜底
  const ruleSeed = await rulesync.ensureSeeded(store, DATA_DIR);
  if (ruleSeed === 'blueprint') log(`规则库已初始化：从本机蓝本导入首条规则「${rulesync.SEED_RULE.name}」`);
  else if (ruleSeed === 'fallback') log(`规则库已初始化：未找到本机蓝本，使用内置正文导入「${rulesync.SEED_RULE.name}」`);

  // 启动调度器
  app.scheduler = new Scheduler({
    store,
    config,
    getProjects: () => store.read('projects'),
    getTasks: () => store.read('tasks'),
    scanAllFn: (projects, trigger, cc) => app.withCtx(ctx => scanner.scanAll(projects, ctx, trigger, cc)),
    dispatchFn: (o) => app.dispatchFn(o),
    buildPromptFn: (task, project, style) => buildPromptSync(task, project, style),
    analyzeFn: (projects, channel) => app.analyzeFn(projects, channel),
    log
  });
  app.refreshSettingsCache = refreshSettingsCache;
  app.scheduler.start();

  // ---------------- 跨机协作（LAN Peer）----------------
  // 独立监听 0.0.0.0:<peerPort>（默认 8788；0 = 系统分配），与主服务互不影响。
  // 内嵌副本（dsh 插件）registerInstance=false：即使 settings.peer_enabled=1 也不自动监听。
  try {
    app.peer = new PeerLink({
      app,
      dataDir: DATA_DIR,
      identityFile: opts.peerIdentityFile || undefined,
      peersFile: opts.peerPeersFile || undefined,
      log,
      registerInstance: opts.registerInstance === true
    });
  } catch (e) {
    app.peer = null;
    log('[peer] 跨机协作初始化失败（不影响主服务）：' + String((e && e.message) || e));
  }
  if (app.peer) {
    try { await app.peer.start(); } catch (e) {
      log('[peer] 跨机协作启动失败（不影响主服务）：' + String((e && e.message) || e));
    }
  }

  // ---------------- HTTP 服务 ----------------
  let boundPort = 0;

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
      const urlObj = new URL(req.url, `http://${host || '127.0.0.1'}:${boundPort || DEFAULT_PORT}`);
      const pathname = urlObj.pathname || '/';

      // CORS：仅允许本机 / 同网段页面
      const origin = req.headers.origin || '';
      res.setHeader('Access-Control-Allow-Origin', isAllowedOrigin(origin, host) ? origin : `http://127.0.0.1:${boundPort || DEFAULT_PORT}`);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

      // 局域网访问口令校验（仅 --lan 模式生效）
      // 团队账号登录接口放行（成员可用自己的用户名/密码登录，无需知道机主 LAN 口令）；
      // 携带成员会话 cookie 的请求也交给 api 层校验身份，不再要求 LAN 口令。
      const isAuthPath = pathname === '/api/auth/login' || pathname === '/api/auth/logout' || pathname === '/api/auth/me';
      const hasUserCookie = !!parseCookies(req.headers.cookie)['pm_user'];
      if (LAN_MODE && !isLoopbackIp(req.socket.remoteAddress) && pathname !== LAN_LOGIN_PATH) {
        if (!isLanAuthorized(req) && !isAuthPath && !hasUserCookie) {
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
        // 静态资源（图片/脚本/字体/manifest）不存在 → 直接 404。
        // 拿 index.html 顶上会让浏览器把一坨 HTML 当图片/脚本解析（控制台一片红），
        // PWA manifest 也会因此解析失败；前端是查询串路由（?view=xxx），不需要按路径兜底。
        if (ASSET_EXT.has(path.extname(file).toLowerCase())) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
          return;
        }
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

  // Node ≥ 18 默认 requestTimeout = 300s，会把长评估 / 长派发请求（最长可到 20 分钟）掐断，
  // 而子进程里的 dispatch 仍在跑——表现为「评估失败」却查不到原因。关闭它，超时由派发层自己管。
  // （曾在每个请求的处理函数里赋值；挪到这里只设一次，语义不变——requestTimeout 是
  //   server 级属性，在请求到达时读取，启动时设置即可覆盖整个生命周期。）
  server.requestTimeout = 0;

  // ---- 端口绑定 ----
  if (WANT_PORT === 0) {
    // 系统分配空闲端口（桌面壳首选：彻底避免冲突）
    boundPort = await new Promise((resolve, reject) => {
      const onErr = (err) => reject(err);
      server.once('error', onErr);
      server.listen(0, HOST, () => {
        server.removeListener('error', onErr);
        resolve(server.address().port);
      });
    });
  } else {
    // 指定端口：被占用时自动 +1 重试
    let ok = false;
    const maxTry = 5;
    for (let i = 0; i < maxTry; i++) {
      const p = WANT_PORT + i;
      const bound = await new Promise((resolve) => {
        const onErr = () => resolve(false);
        server.once('error', onErr);
        server.listen(p, HOST, () => { server.removeListener('error', onErr); resolve(true); });
      });
      if (bound) { boundPort = p; ok = true; break; }
    }
    if (!ok) {
      log(`端口 ${WANT_PORT}-${WANT_PORT + maxTry - 1} 均被占用，启动失败`);
      throw new Error(`端口 ${WANT_PORT} 起 ${maxTry} 个均被占用`);
    }
  }

  const url = `http://127.0.0.1:${boundPort}`;
  app.port = boundPort;
  app.url = url;

  log('============================================');
  log(`Projennial · 年轮 v${VERSION} 已启动`);
  log(`访问地址：${url}`);
  if (LAN_MODE) {
    log(`监听地址：${HOST}（局域网模式）`);
    log(`局域网访问口令：${LAN_TOKEN}  →  手机首次打开时输入一次即可`);
    const lans = lanAddresses();
    if (lans.length) lans.forEach((a) => log(`手机/平板访问：http://${a}:${boundPort}`));
    else log('未检测到局域网 IP，请确认已连接 WiFi/网线');
    log('提示：手机浏览器打开后使用「添加到主屏幕」，即可像 App 一样全屏使用');
  }
  log(`数据目录：${DATA_DIR}`);
  log(`日志目录：${LOG_DIR}`);
  log('============================================');

  // ---- 实例发现文件（~/.projectmonitor/instance.json）----
  // 只有桌面版/CLI（registerInstance=true）才注册；dsh 内嵌副本不写，避免同机双实例互相抢写。
  let instanceRegistered = false;
  if (opts.registerInstance === true) {
    try {
      const r = instance.register({ pid: process.pid, port: boundPort, url });
      if (r && r.registered === false) {
        const ex = r.existing || {};
        log(`[instance] 已有 PM 实例（pid=${ex.pid}，port=${ex.port}）在运行，本实例不覆盖实例发现文件`);
      } else {
        instanceRegistered = true;
        log('[instance] 已注册实例发现文件：' + instance.file());
      }
    } catch (e) {
      log('[instance] 写实例发现文件失败（不影响服务）：' + String((e && e.message) || e));
    }
  }

  if (!NO_BROWSER) {
    try {
      const cmd = process.platform === 'win32' ? 'explorer' : (process.platform === 'darwin' ? 'open' : 'xdg-open');
      spawn(cmd, [url], { detached: true, stdio: 'ignore' }).unref();
    } catch (e) { }
  }

  /** 优雅退出：停调度 → 关服务 → 关日志流 */
  async function close() {
    log('正在停止服务…');
    try { if (app.scheduler) app.scheduler.stop(); } catch (e) { }
    // 先停 PeerLink（独立监听端口 + 同步定时器），再关主服务
    try { if (app.peer) await app.peer.stop(); } catch (e) { }
    if (instanceRegistered) {
      try { instance.unregister(process.pid); } catch (e) { }
    }
    await new Promise((resolve) => {
      let done = false;
      const fin = () => { if (!done) { done = true; resolve(); } };
      try { server.close(fin); } catch (e) { fin(); }
      setTimeout(fin, 3000);
    });
    try { if (logStream) logStream.end(); } catch (e) { }
    log('已停止');
  }

  return { server, port: boundPort, host: HOST, url, app, close, peer: app.peer };
}

// ---------------- CLI 入口 ----------------

async function main() {
  const argv = process.argv.slice(2);
  function argVal(name, def) {
    const i = argv.indexOf('--' + name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
  }
  const lanMode = argv.includes('--lan') || argv.includes('--expose');
  const inst = await createServer({
    port: toInt(argVal('port', DEFAULT_PORT), DEFAULT_PORT),
    host: (argVal('host', '') || '').trim() || undefined,
    lan: lanMode,
    noBrowser: argv.includes('--no-browser'),
    // CLI 是「本机常驻数据写者」：注册 instance.json，并允许 Peer 自动监听
    registerInstance: true
  });

  // 优雅退出
  const shutdown = async () => {
    await inst.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('uncaughtException', (e) => inst.app.log('未捕获异常：' + String((e && e.stack) || e)));
  process.on('unhandledRejection', (e) => inst.app.log('未处理拒绝：' + String((e && e.stack) || e)));
}

if (require.main === module) {
  main().catch(e => {
    console.error('启动失败：', e);
    process.exit(1);
  });
}

module.exports = { createServer, VERSION, ROOT };
