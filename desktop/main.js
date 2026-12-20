/**
 * desktop/main.js —— Projennial · 年轮桌面壳（Electron 主进程）
 *
 * 设计要点：
 *  1. 进程内直起服务：本项目的 Node 服务零第三方依赖，因此可以 require 成模块，
 *     不需要 child_process 起子进程 —— 没有僵尸进程、没有 PID 管理、没有端口冲突。
 *  2. 可写目录注入：打包后代码在只读的 app.asar 内，data/backups/logs/config.local.json
 *     全部落到 app.getPath('userData')。
 *  3. 端口由系统分配：传 port:0，拿到真实端口再 loadURL，彻底告别 8788/8789 重试。
 *  4. 托盘常驻：关窗口不退进程，保证 scheduler 的夜间调度照常触发。
 *  5. 前端零改动：web/ 通过 http://127.0.0.1:<port> 加载，API 相对路径原样可用。
 */

const { app, BrowserWindow, Tray, Menu, nativeImage, shell, dialog, ipcMain, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');

const { createServer } = require('../server/server');

const APP_ID = 'com.haobot.projennial';
const LEGACY_USERDATA_NAME = 'ProjectMonitor';
const BUILD_DIR = path.join(__dirname, 'build');
const HIDDEN_FLAG = '--hidden';

const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';

/**
 * 平台图标：
 *  - Windows：窗口/托盘都用 .ico
 *  - macOS：应用包图标由 .icns 提供（electron-builder 打进去）；开发模式用 PNG 设 Dock 图标；
 *           菜单栏图标必须是「模板图」——纯黑图形 + alpha，系统按亮/暗菜单栏自动反色。
 */
const APP_ICON = IS_MAC ? 'icon-256.png' : 'icon.ico';
const TRAY_ICON = IS_MAC ? 'trayTemplate.png' : 'tray.ico';

/**
 * 验收/多开隔离：PM_USER_DATA_DIR 显式指定 userData 目录。
 * 必须在任何 app.getPath('userData') 之前执行 —— 模块加载期就要算 .starting 标记路径。
 * 用途：真实 GUI 冒烟测试不污染用户正在使用的数据；也便于同时跑两个独立数据目录。
 */
if (process.env.PM_USER_DATA_DIR && typeof app.setPath === 'function') {
  try { app.setPath('userData', path.resolve(process.env.PM_USER_DATA_DIR)); } catch (e) { }
}

/**
 * 图标路径解析。
 * 打包后 asar 内的图片用 nativeImage.createFromPath 读不稳（原生层不走 asar 虚拟文件系统），
 * 因此用 extraResources 把图标复制到 resources/ 外部，优先从这里读。
 */
function resolveIcon(name) {
  const candidates = [
    path.join(process.resourcesPath || '', name),
    path.join(BUILD_DIR, name)
  ];
  for (const p of candidates) {
    try { if (p && fs.existsSync(p)) return p; } catch (e) { }
  }
  return candidates[candidates.length - 1];
}

let mainWindow = null;
let tray = null;
let serverInst = null;
let quitting = false;
let shuttingDown = false;
let lanEnabled = false;
let trayBalloonShown = false;
/** 是否以「静默驻留」方式启动（--hidden / macOS 从登录项启动）：不抢焦点、不显示窗口 */
let startHidden = process.argv.includes(HIDDEN_FLAG);
/** bootstrap 是否收尾 —— macOS 的 activate 可能在启动期就触发，不能把静默启动的窗口顶出来 */
let bootComplete = false;

app.setAppUserModelId(APP_ID);

// ============================================================
// 从旧版 ProjectMonitor 迁移本地数据（一次性，只复制不删除）
// 产品更名后 Electron 默认 userData 从 %APPDATA%\ProjectMonitor 变为
// %APPDATA%\Projennial。首次新启动时若新目录还没有 CSV 数据、旧目录存在，
// 就把旧目录整体复制过来，让升级后的项目 / 任务 / 设置不丢。
// 只在旧目录存在且新目录无业务数据时执行；旧目录原样保留，可回退。
// ============================================================
function migrateLegacyUserData() {
  try {
    const userData = app.getPath('userData');
    const appData = app.getPath('appData');
    if (!userData || !appData) return;
    const legacy = path.join(appData, LEGACY_USERDATA_NAME);
    if (path.resolve(legacy).toLowerCase() === path.resolve(userData).toLowerCase()) return;
    if (!fs.existsSync(legacy)) return;
    const marker = path.join(userData, '.legacy-userdata-migrated');
    if (fs.existsSync(marker)) return;
    let hasNewCsv = false;
    try { hasNewCsv = fs.readdirSync(path.join(userData, 'data')).some(f => /\.csv$/i.test(f)); } catch (e) { }
    fs.mkdirSync(userData, { recursive: true });
    if (!hasNewCsv) {
      fs.cpSync(legacy, userData, { recursive: true, force: false, errorOnExist: false });
      // 旧进程可能留下未完成的启动标记；不要让它把新版本误判成上次崩溃
      try { fs.rmSync(path.join(userData, '.starting'), { force: true }); } catch (e) { }
    }
    fs.writeFileSync(marker, JSON.stringify({ from: legacy, at: new Date().toISOString(), skipped: hasNewCsv }), 'utf8');
    logDesk('旧版数据目录检查：' + legacy + ' → ' + userData + (hasNewCsv ? '（新目录已有数据，未覆盖）' : '（已复制）'));
  } catch (e) {
    logDesk('旧版数据目录迁移失败（不影响启动，可手动用「导入旧数据…」）: ' + String((e && e.stack) || e));
  }
}
migrateLegacyUserData();

// ============================================================
// 诊断日志
// 打包后是 GUI 程序、没有控制台，启动期异常会「静默消失」——查不到任何线索。
// 因此把关键节点与所有异常都落到 userData/logs/desktop.log。
// ============================================================
function logDesk(msg) {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'desktop.log'),
      '[' + new Date().toISOString() + '] ' + msg + '\n', 'utf8');
  } catch (e) { }
}

process.on('uncaughtException', (e) => {
  logDesk('未捕获异常: ' + String((e && e.stack) || e));
});
process.on('unhandledRejection', (e) => {
  logDesk('未处理拒绝: ' + String((e && e.stack) || e));
});

// ============================================================
// 平台辅助
// ============================================================

/** 读取「开机自动启动」状态；出错一律当未开启（菜单勾选状态不能因此崩掉） */
function getOpenAtLogin() {
  try { return !!app.getLoginItemSettings().openAtLogin; } catch (e) { return false; }
}

/**
 * 加载托盘图标。
 * macOS 用模板图（纯黑 + alpha，系统自动适配亮/暗菜单栏），并显式补 @2x 表示 ——
 * nativeImage 从文件加载不会自动跨 asar 找高分辨率图，Retina 下会糊。
 * Windows 沿用 .ico 并缩到 16x16（与原实现一致）。
 */
function loadTrayIcon() {
  let img = nativeImage.createFromPath(resolveIcon(TRAY_ICON));
  if (!img || img.isEmpty()) return img;
  if (IS_MAC) {
    try { if (typeof img.setTemplateImage === 'function') img.setTemplateImage(true); } catch (e) { }
    // nativeImage 从文件加载会自动带上同名 @2x 表示（实测 scaleFactors=[1,2]）；
    // 只有当它没带时才手动补，避免重复添加同一个表示。
    try {
      const factors = typeof img.getScaleFactors === 'function' ? img.getScaleFactors() : [];
      const hiPath = resolveIcon('trayTemplate@2x.png');
      if (!factors.includes(2) && fs.existsSync(hiPath) && typeof img.addRepresentation === 'function') {
        img.addRepresentation({ scaleFactor: 2, buffer: fs.readFileSync(hiPath) });
      }
    } catch (e) { }
  } else if (IS_WIN) {
    img = img.resize({ width: 16, height: 16 });
  }
  return img;
}

/** 关于面板（macOS 菜单栏「关于」） */
function showAboutPanel() {
  try {
    app.setAboutPanelOptions({
      applicationName: 'Projennial · 年轮',
      applicationVersion: app.getVersion(),
      version: app.getVersion(),
      copyright: 'Copyright © 2026 Harry',
      credits: 'Projennial · 年轮 —— 给 AI 时代写出来的项目做长期照料的平台'
    });
    app.showAboutPanel();
  } catch (e) { logDesk('showAboutPanel 失败: ' + String((e && e.message) || e)); }
}

/**
 * macOS 应用菜单。
 * 为什么必须有：macOS 没有「系统托盘菜单」这一说 —— 菜单栏是应用的一部分；
 * 没有自定义菜单时只有 Electron 默认项，用户找不到「打开主界面 / 导入旧数据 / 重启服务」。
 * Windows/Linux 不设置应用菜单（继续用托盘右键菜单 + autoHideMenuBar）。
 *
 * 每次调用都重建（服务端口、局域网开关、开机自启状态会变），Menu 重建成本极低。
 */
function refreshAppMenu() {
  if (!IS_MAC) return;
  const addr = serverInst ? serverInst.url : '';
  const template = [
    {
      label: 'Projennial · 年轮',
      submenu: [
        { label: '关于 Projennial · 年轮', click: showAboutPanel },
        { type: 'separator' },
        { role: 'hide', label: '隐藏 Projennial · 年轮' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: '退出 Projennial · 年轮' }
      ]
    },
    {
      label: '文件',
      submenu: [
        { label: '打开主界面', accelerator: 'CmdOrCtrl+Shift+O', click: revealWindow },
        { label: '在浏览器中打开', enabled: !!addr, click: () => addr && shell.openExternal(addr) },
        { type: 'separator' },
        { label: '导入旧数据…', click: importLegacyData },
        { label: '打开数据目录', click: () => openPath(app.getPath('userData')) },
        { label: '打开日志文件', click: () => openPath(path.join(app.getPath('userData'), 'logs')) },
        { label: '打开导入备份目录', click: () => openPath(importBackupRoot()) },
        { type: 'separator' },
        { label: '重启服务', click: () => restartServer() }
      ]
    },
    {
      label: '服务',
      submenu: [
        {
          label: '局域网访问（手机 / 平板）',
          type: 'checkbox',
          checked: lanEnabled,
          click: (item) => toggleLan(item.checked)
        },
        {
          label: '开机自动启动',
          type: 'checkbox',
          checked: getOpenAtLogin(),
          click: (item) => setAutoStart(item.checked)
        }
      ]
    },
    { label: '编辑', role: 'editMenu' },
    { label: '视图', role: 'viewMenu' },
    { label: '窗口', role: 'windowMenu' }
  ];
  try {
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } catch (e) {
    logDesk('构建应用菜单失败: ' + String((e && e.stack) || e));
  }
}

// ============================================================
// GPU 兼容性（必须在 app ready 之前执行）
//
// 有些环境里 Chromium 的 GPU 进程起不来 —— 虚拟机 / 远程桌面 / 显卡驱动异常 /
// 无交互式桌面会话 / 进程沙箱受限。此时 Electron 直接 FATAL，JS 层完全捕不到。
// 用户看到的现象是「双击图标没反应」：进程在，窗口永远不出现，日志也没有异常。
// 实测报错：
//   FATAL:content\browser\gpu\gpu_data_manager_impl_private.cc:417]
//   GPU process isn't usable. Goodbye.
//
// 本机实测的参数矩阵：
//   默认                        → FATAL，起不来
//   --disable-gpu               → 仍然 FATAL（关硬件加速解决不了）
//   --disable-gpu-sandbox       → 正常 ★
//   --in-process-gpu            → 正常
//   --disable-gpu --no-sandbox  → 正常
//
// 所以【默认就关掉 GPU 进程沙箱】：GPU 照常使用、渲染性能不受影响，只是去掉
// 沙箱这一层，却能让一整类「双击没反应」直接消失。渲染进程沙箱保持开启。
// ============================================================
try { app.commandLine.appendSwitch('disable-gpu-sandbox'); } catch (e) { }

// 二级兜底：显式要求，或上次启动没走完（.starting 标记还在）→ 彻底软件渲染。
// 这一层覆盖「连 GPU 都不可用」的极端环境。
const START_MARKER = (() => {
  try { return path.join(app.getPath('userData'), '.starting'); } catch (e) { return ''; }
})();

function readMarker() {
  try { return JSON.parse(fs.readFileSync(START_MARKER, 'utf8')); } catch (e) { return null; }
}
function writeMarker(o) {
  if (!START_MARKER) return;
  try { fs.writeFileSync(START_MARKER, JSON.stringify(o), 'utf8'); } catch (e) { }
}
function clearMarker() {
  if (!START_MARKER) return;
  try { fs.unlinkSync(START_MARKER); } catch (e) { }
}

const prevMarker = START_MARKER ? readMarker() : null;
// PROJENNIAL_DISABLE_GPU 为当前变量名；PM_DISABLE_GPU 作为旧版兼容别名继续接受
const explicitNoGpu = process.argv.includes('--disable-gpu')
  || process.env.PROJENNIAL_DISABLE_GPU === '1'
  || process.env.PM_DISABLE_GPU === '1';
const softwareMode = explicitNoGpu || !!prevMarker;

if (softwareMode) {
  try { app.disableHardwareAcceleration(); } catch (e) { }
}

/** 当前生效的渲染模式描述，用于日志 */
function modeLabel() {
  if (explicitNoGpu) return '软件渲染（显式指定）';
  if (softwareMode) return '软件渲染（上次启动未完成，自动降级）';
  return '默认（GPU 沙箱已关闭）';
}

// ============================================================
// 单实例锁：第二次双击应聚焦已有窗口，而不是再起一个服务
// ============================================================
logDesk('模块加载完成；渲染模式=' + modeLabel() + '；即将检查单实例锁');
if (!app.requestSingleInstanceLock()) {
  // 已有实例在跑：直接退出，由那个实例去聚焦窗口
  logDesk('单实例锁获取失败（已有实例在运行），本进程退出');
  app.quit();
} else {
  logDesk('单实例锁已获得');
  // 标记只能由「真正会去启动窗口的进程」写。
  // 反面教材：原先这行在锁检查**之前**，于是每次多余的「双击」都会留下一个
  // 永远清不掉的未完成标记（次级实例走不到 clearMarker 就退出了），下一次启动
  // 读到它就无端降级成软件渲染 —— 而且每双击一次就续一次期，用户再也回不到
  // GPU 渲染。实测日志里「自动降级」出现了 18 次。移到锁之后，次级实例不再污染。
  writeMarker({
    startedAt: new Date().toISOString(),
    softwareMode,
    previousAttempt: prevMarker ? prevMarker.startedAt : null
  });
  app.on('second-instance', () => {
    logDesk('收到 second-instance，聚焦已有窗口');
    revealWindow();
  });
  app.whenReady().then(bootstrap).catch(onFatal);
}

// macOS：点 Dock 图标 / 从 Finder 再次打开时唤回窗口。
// 必须等 bootstrap 收尾（bootComplete）后才允许显示 —— 否则「登录项静默启动」
// 会被启动期的 activate 直接顶出窗口来。
if (IS_MAC) {
  app.on('activate', () => {
    logDesk('activate：Dock / Finder 激活');
    if (!bootComplete) return;
    revealWindow();
  });
}

// ============================================================
// 窗口状态记忆
// ============================================================
function windowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState() {
  const def = { width: 1320, height: 880, x: undefined, y: undefined, maximized: false };
  try {
    const raw = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'));
    if (raw && typeof raw === 'object') return Object.assign(def, raw);
  } catch (e) { }
  return def;
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const b = mainWindow.getNormalBounds ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    const data = {
      width: b.width, height: b.height, x: b.x, y: b.y,
      maximized: mainWindow.isMaximized()
    };
    fs.writeFileSync(windowStateFile(), JSON.stringify(data, null, 2), 'utf8');
  } catch (e) { }
}

// ============================================================
// 启动流程
// ============================================================
async function bootstrap() {
  // macOS 从「登录项」启动时系统不会带 --hidden，用系统标志补齐「静默驻留」语义
  if (IS_MAC) {
    try {
      const li = typeof app.getLoginItemSettings === 'function' ? app.getLoginItemSettings() : null;
      if (li && li.wasOpenedAtLogin) {
        startHidden = true;
        logDesk('检测到从登录项启动，按静默驻留处理');
      }
    } catch (e) { }
  }

  logDesk('bootstrap 开始；平台=' + process.platform + '/' + process.arch +
    '；userData=' + app.getPath('userData') +
    '；渲染模式=' + modeLabel() + '；argv=' + JSON.stringify(process.argv.slice(1)));
  const baseDir = app.getPath('userData');
  try { fs.mkdirSync(baseDir, { recursive: true }); } catch (e) { }

  await startServer({ lan: lanEnabled });
  logDesk('内嵌服务已启动：' + serverInst.url);

  registerIpc();
  logDesk('IPC 已注册：pm:pick-directory');

  // 开发模式（electron .）没有应用包图标，手动补 Dock 图标；打包后由 .icns 提供
  if (IS_MAC && !app.isPackaged && app.dock && typeof app.dock.setIcon === 'function') {
    try { app.dock.setIcon(resolveIcon('icon-256.png')); } catch (e) { }
  }

  createWindow();
  logDesk('主窗口已创建');

  // 托盘失败不影响主流程，但要把「关窗即退出」的降级行为接上
  createTray();
  logDesk('托盘：' + (tray ? '已创建' : '不可用（关窗将直接退出）'));

  // macOS 的菜单栏属于应用本身：创建托盘后把应用菜单一并装好（Windows/Linux 不设）
  refreshAppMenu();
  logDesk('应用菜单：' + (IS_MAC ? '已设置（macOS 菜单栏）' : '未使用（Windows/Linux 使用托盘菜单）'));

  bootComplete = true;
  if (startHidden) {
    // 开机自启：静默驻留，不抢焦点
    logDesk('静默启动（' + (process.argv.includes(HIDDEN_FLAG) ? '--hidden' : 'macOS 登录项') + '），窗口保持隐藏');
  } else {
    revealWindow();
    logDesk('窗口已显示');
  }
}

/** 启动（或重启）内嵌服务。lan=true 时开局域网模式并生成口令。 */
async function startServer(opts = {}) {
  if (serverInst) {
    try { await serverInst.close(); } catch (e) { }
    serverInst = null;
  }
  const cfg = {
    baseDir: app.getPath('userData'),
    port: 0,              // 系统分配空闲端口
    lan: !!opts.lan,
    noBrowser: true,      // 由桌面壳自己决定怎么展示
    quiet: true,          // 不往 stdout 刷日志（已写日志文件）
    sampleDir: app.getPath('documents'),
    // 桌面版是「数据写者」，启动时写全局实例发现文件，供 MCP/CLI 等本机工具发现
    // （dsh 内嵌副本不传此参数，默认 false，不会抢走 instance.json）
    registerInstance: true
  };
  serverInst = await createServer(cfg);
  lanEnabled = !!opts.lan;
  return serverInst;
}

// ============================================================
// IPC：把「弹系统文件夹选择框」这一件事交给主进程
//
// 页面（渲染进程）拿不到 Electron 能力，只能经由 preload 暴露的
// pmDesktop.pickDirectory 调到这里。只此一个通道，不做通用转发。
// ============================================================
function registerIpc() {
  ipcMain.handle('pm:pick-directory', async (_e, defaultPath) => {
    const win = (mainWindow && !mainWindow.isDestroyed()) ? mainWindow : null;
    const opts = {
      title: '选择要扫描的总目录',
      properties: ['openDirectory', 'dontAddToRecent']
    };
    const dp = defaultPath ? String(defaultPath) : '';
    if (dp) {
      // 带上输入框里已有的路径当初始目录，二次使用更省事
      try { if (fs.statSync(dp).isDirectory()) opts.defaultPath = dp; } catch (e) { }
    }
    try {
      // 有主窗口就挂成它的子对话框（模态、居中、不会被窗口挡住）
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (r.canceled || !r.filePaths || !r.filePaths.length) return { canceled: true, path: '' };
      return { canceled: false, path: r.filePaths[0] };
    } catch (e) {
      // 选择框自身出错不弹错误框打断用户：记日志，让前端回退到手动输入
      logDesk('pick-directory 失败: ' + String((e && e.stack) || e));
      return { canceled: true, path: '', error: String((e && e.message) || e) };
    }
  });
}

// ============================================================
// 主窗口
// ============================================================
function createWindow() {
  const st = loadWindowState();

  const windowOpts = {
    width: st.width,
    height: st.height,
    x: st.x,
    y: st.y,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#102E27',
    title: 'Projennial · 年轮',
    icon: nativeImage.createFromPath(resolveIcon(APP_ICON)),
    autoHideMenuBar: !IS_MAC,
    webPreferences: {
      // 前端是纯静态页面，不需要 Node 能力。
      // 唯一需要主进程代劳的是「弹系统文件夹选择框」，走 preload 白名单式暴露
      // 的 pmDesktop.pickDirectory —— 不开放 ipcRenderer，也不放开 nodeIntegration。
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  };

  if (IS_MAC) {
    // 无边框标题栏：红绿灯（关闭/最小化/缩放）悬浮在左侧栏顶部，
    // 页面由 preload 加 .pm-mac 类、theme.css 据此给侧栏让位并划出拖拽区。
    windowOpts.titleBarStyle = 'hiddenInset';
    windowOpts.trafficLightPosition = { x: 18, y: 22 };
  }

  mainWindow = new BrowserWindow(windowOpts);

  if (st.maximized) mainWindow.maximize();

  mainWindow.loadURL(serverInst.url);

  mainWindow.once('ready-to-show', () => {
    // 走到这里说明启动链路完整（服务起来了、页面渲染出来了）→ 清掉崩溃标记
    clearMarker();
    logDesk('ready-to-show：启动成功；渲染模式=' + modeLabel());
    if (!startHidden) mainWindow.show();
  });

  // 加载失败时给出可读的错误页，而不是白屏
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    if (code === -3) return; // 主动中断，忽略
    const html = `<!doctype html><meta charset="utf-8">
      <body style="font-family:system-ui;background:#102e27;color:#f4ecd8;padding:48px;line-height:1.7">
      <h2 style="font-weight:500">Projennial · 年轮 — 界面加载失败</h2>
      <p>本地服务地址：${serverInst ? serverInst.url : '（未启动）'}</p>
      <p>错误：${desc}（代码 ${code}）</p>
      <p>可尝试：托盘菜单 →「重启服务」。若反复失败，请查看数据目录下的 logs/server.log。</p>
      </body>`;
    mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  });

  // 外链一律交给系统浏览器，不在应用窗口里打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // 关窗 = 收进托盘（保住夜间调度）；托盘不可用时才真退出
  mainWindow.on('close', (e) => {
    saveWindowState();
    if (!quitting && tray) {
      e.preventDefault();
      mainWindow.hide();
      logDesk('关闭窗口：收进' + (IS_MAC ? '菜单栏' : '托盘') + '（进程与夜间调度继续运行）');
      notifyToTrayOnce();
    }
  });

  mainWindow.on('closed', () => {
    logDesk('主窗口已销毁（可从 Dock / 菜单栏「打开主界面」重建）');
    mainWindow = null;
  });
}

function revealWindow() {
  // 主窗口可能被异常销毁（渲染进程崩溃、页面脚本调用 window.close()、系统强制关窗）。
  // 桌面壳的设计是「关窗 = 藏起来」，所以托盘 / Dock / 应用菜单的唤回必须能把窗口重建出来，
  // 否则用户会遇到「窗口再也点不出来，只能退出重开」。
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (!serverInst) return;
    logDesk('主窗口不存在（已销毁），重建窗口');
    try { createWindow(); } catch (e) {
      logDesk('重建主窗口失败: ' + String((e && e.stack) || e));
      return;
    }
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  // macOS 上从 Dock/菜单唤回窗口时，仅 show+focus 不一定能把整个应用带到前台
  if (IS_MAC) { try { app.focus({ steal: true }); } catch (e) { } }
}

function notifyToTrayOnce() {
  if (trayBalloonShown || !tray) return;
  trayBalloonShown = true;
  const title = 'Projennial · 年轮 仍在后台运行';
  const content = IS_MAC
    ? '窗口已收起，夜间调度不受影响。点菜单栏图标或 Dock 图标可重新打开。'
    : '窗口已收起，夜间调度不受影响。双击托盘图标可重新打开。';
  try {
    if (IS_MAC) {
      // macOS 没有 displayBalloon；走系统通知中心（用户可在系统设置里关掉）
      if (typeof Notification !== 'function') return;
      if (typeof Notification.isSupported === 'function' && !Notification.isSupported()) return;
      new Notification({ title, body: content, silent: true }).show();
    } else {
      tray.displayBalloon({ title, content });
    }
  } catch (e) { }
}

// ============================================================
// 托盘
// ============================================================
function createTray() {
  const img = loadTrayIcon();
  if (!img || img.isEmpty()) return; // 图标缺失就放弃托盘，改由 close 直接退出

  try {
    tray = new Tray(img);
  } catch (e) {
    tray = null;
    return;
  }

  tray.setToolTip('Projennial · 年轮');
  // macOS 的菜单栏图标没有「双击」语义：单击即弹菜单（setContextMenu 后由系统接管）。
  // Windows 保留双击唤回窗口的习惯。
  if (!IS_MAC) tray.on('double-click', revealWindow);
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray) return;
  const lanIp = firstLanIp();
  const addr = serverInst ? serverInst.url : '';

  const menu = Menu.buildFromTemplate([
    { label: '打开主界面', click: revealWindow },
    { label: '在浏览器中打开', enabled: !!addr, click: () => addr && shell.openExternal(addr) },
    { type: 'separator' },
    {
      label: '局域网访问（手机 / 平板）',
      type: 'checkbox',
      checked: lanEnabled,
      click: (item) => toggleLan(item.checked)
    },
    {
      label: lanEnabled && serverInst
        ? `  口令：${serverInst.app.lanToken}   地址：http://${lanIp || '本机IP'}:${serverInst.port}`
        : '  （开启后手机同 WiFi 可访问）',
      enabled: false
    },
    {
      label: '  复制手机访问地址与口令',
      enabled: lanEnabled,
      click: copyLanInfo
    },
    { type: 'separator' },
    {
      label: '开机自动启动',
      type: 'checkbox',
      checked: getOpenAtLogin(),
      click: (item) => setAutoStart(item.checked)
    },
    { type: 'separator' },
    { label: '打开数据目录', click: () => openPath(app.getPath('userData')) },
    { label: '打开日志文件', click: () => openPath(path.join(app.getPath('userData'), 'logs')) },
    { label: '打开导入备份目录', click: () => openPath(importBackupRoot()) },
    { label: '导入旧数据…', click: importLegacyData },
    { label: '重启服务', click: () => restartServer() },
    { type: 'separator' },
    {
      label: '退出', click: async () => {
        quitting = true;
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(menu);
  // macOS 菜单栏是应用级菜单，服务状态/勾选状态同类变化时一起刷新
  refreshAppMenu();
}

function firstLanIp() {
  try {
    const os = require('os');
    const ifaces = os.networkInterfaces();
    for (const name of Object.keys(ifaces || {})) {
      for (const ni of ifaces[name] || []) {
        if (ni.family === 'IPv4' && !ni.internal && !/^169\.254\./.test(ni.address)) return ni.address;
      }
    }
  } catch (e) { }
  return '';
}

function openPath(p) {
  try { fs.mkdirSync(p, { recursive: true }); } catch (e) { }
  shell.openPath(p);
}

// ============================================================
// 切换与操作
// ============================================================
async function toggleLan(on) {
  try {
    await startServer({ lan: on });
    if (mainWindow && !mainWindow.isDestroyed()) await mainWindow.loadURL(serverInst.url);
    refreshTrayMenu();
    if (on) {
      dialog.showMessageBox({
        type: 'info',
        title: '局域网访问已开启',
        message: '手机 / 平板同 WiFi 即可访问',
        detail: `地址：http://${firstLanIp() || '本机IP'}:${serverInst.port}\n口令：${serverInst.app.lanToken}\n\n在手机浏览器打开后选「添加到主屏幕」，即可像 App 一样使用。`,
        buttons: ['知道了']
      });
    }
  } catch (e) {
    dialog.showErrorBox('切换局域网模式失败', String(e && e.message || e));
  }
}

/** 局域网模式下把「地址 + 口令」写进剪贴板，方便发到手机 */
async function copyLanInfo() {
  if (!lanEnabled || !serverInst) return;
  const { clipboard } = require('electron');
  const ip = firstLanIp();
  clipboard.writeText(
    `Projennial · 年轮 手机访问\n地址：http://${ip || '本机IP'}:${serverInst.port}\n口令：${serverInst.app.lanToken}`
  );
  dialog.showMessageBox({
    type: 'info',
    title: '已复制',
    message: '访问信息已复制到剪贴板',
    detail: `http://${ip || '本机IP'}:${serverInst.port}\n口令 ${serverInst.app.lanToken}`,
    buttons: ['知道了']
  });
}

function setAutoStart(on) {
  try {
    if (IS_MAC) {
      // macOS 13+ 走系统登录项（SMAppService）：不支持自定义 args，
      // 因此开机后靠 getLoginItemSettings().wasOpenedAtLogin 判断并静默驻留。
      // 注意：应用需要放在 /Applications（或用户应用目录）里，登录项才会稳定生效。
      app.setLoginItemSettings({ openAtLogin: !!on });
    } else {
      // 打包后 execPath 就是本应用；开发模式下要显式把工程目录作为参数传给 electron.exe
      const args = app.isPackaged
        ? [HIDDEN_FLAG]
        : [path.resolve(__dirname, '..'), HIDDEN_FLAG];
      app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath, args });
    }
    refreshTrayMenu();
    if (on) {
      dialog.showMessageBox({
        type: 'info',
        title: '已设置开机自启',
        message: '下次开机会在后台静默启动',
        detail: IS_MAC
          ? '将以菜单栏图标驻留，不弹窗口，夜间调度可正常触发。\n如未生效，请先把 Projennial 拖到「应用程序」目录再打开。'
          : '将以托盘方式驻留，不弹窗口，夜间调度可正常触发。',
        buttons: ['知道了']
      });
    }
  } catch (e) {
    dialog.showErrorBox('设置开机自启失败', String(e && e.message || e));
  }
}

async function restartServer() {
  try {
    await startServer({ lan: lanEnabled });
    if (mainWindow && !mainWindow.isDestroyed()) await mainWindow.loadURL(serverInst.url);
    refreshTrayMenu();
  } catch (e) {
    dialog.showErrorBox('重启服务失败', String(e && e.message || e));
  }
}

// ============================================================
// 导入旧数据
//
// 「导入」是**覆盖写**：同名 CSV 直接被 copyFile 盖掉。原先既不备份、复制失败也
// 只是静默跳过 —— 一旦点错目录，桌面版自己攒的数据就被盖没，且事后无从追查。
// 现在两条保证：
//   ① 备份先行：先把目标目录整体快照并**逐个校验字节数**，校验不过就中止导入，
//      目标目录保持原样（宁可什么都不做，也不做不可回退的覆盖）。
//   ② 复制后同样校验；失败项逐条写日志并显示在结果弹窗，不再静默吞掉。
//
// 备份落在 userData/import-backups/<时间戳>/，**刻意与服务的 backups/ 分开** ——
// 后者按「<表名>-<时间戳>.csv」前缀做保留策略清理，混在一起迟早互相误伤。
// ============================================================
const IMPORT_BACKUP_DIRNAME = 'import-backups';

function stampCompact(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function importBackupRoot() {
  return path.join(app.getPath('userData'), IMPORT_BACKUP_DIRNAME);
}

function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

/** 取一个尚不存在的备份子目录：同一秒内连点两次也不会互相覆盖 */
function uniqueBackupDir() {
  const base = stampCompact();
  let dir = path.join(importBackupRoot(), base);
  for (let i = 2; fs.existsSync(dir); i++) dir = path.join(importBackupRoot(), `${base}-${i}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * 把 destDir 下的 *.csv 整体快照一份。
 * @returns {null|{dir:string, files:string[], bytes:number}} 目标目录没有 CSV 时返回 null（首次导入无需备份）
 * @throws  备份或校验失败时抛错 —— 调用方**必须中止导入**
 */
function backupDataDir(destDir) {
  let entries = [];
  try { entries = fs.readdirSync(destDir); } catch (e) { return null; } // 目录还不存在 = 空
  const files = entries.filter(f => f.toLowerCase().endsWith('.csv'));
  if (!files.length) return null;

  const dir = uniqueBackupDir();
  let bytes = 0;
  try {
    for (const f of files) {
      const src = path.join(destDir, f);
      const dst = path.join(dir, f);
      fs.copyFileSync(src, dst);
      const a = fs.statSync(src).size;
      const b = fs.statSync(dst).size;
      if (a !== b) throw new Error(`备份校验失败：${f}（源 ${a} 字节，备份 ${b} 字节）`);
      bytes += b;
    }
  } catch (e) {
    // 半截备份比没有备份更危险 —— 它会被误当成"可以回退的存档"，直接删掉
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e2) { }
    throw e;
  }
  return { dir, files, bytes };
}

/**
 * 导入旧数据：从用户选的目录里找出 *.csv 复制进 userData/data。
 * 兼容两种选法 —— 直接选 data 目录，或选它的上一级。
 */
async function importLegacyData() {
  const r = await dialog.showOpenDialog({
    title: '选择含旧数据的目录（data 或其上一级）',
    properties: ['openDirectory']
  });
  if (r.canceled || !r.filePaths.length) return;

  const picked = r.filePaths[0];
  const srcDir = fs.existsSync(path.join(picked, 'data')) ? path.join(picked, 'data') : picked;
  let files = [];
  try {
    files = (await fsp.readdir(srcDir)).filter(f => f.toLowerCase().endsWith('.csv'));
  } catch (e) { files = []; }

  if (!files.length) {
    dialog.showMessageBox({
      type: 'warning',
      message: '该目录下没有找到 CSV 数据文件',
      detail: `已检查：${srcDir}`,
      buttons: ['知道了']
    });
    return;
  }

  const destDir = path.join(app.getPath('userData'), 'data');
  try { fs.mkdirSync(destDir, { recursive: true }); } catch (e) { }

  // ① 备份先行：不成功就什么都不改
  let backup = null;
  try {
    backup = backupDataDir(destDir);
  } catch (e) {
    const msg = String((e && e.message) || e);
    logDesk(`导入旧数据：已中止（导入前备份失败，未改动任何数据）—— ${msg}`);
    dialog.showMessageBox({
      type: 'error',
      title: '导入已中止',
      message: '导入前的备份失败，为避免覆盖后无法回退，本次没有改动任何数据',
      detail: `${msg}\n\n目标目录：${destDir}`,
      buttons: ['知道了']
    });
    return;
  }

  // ② 复制：逐条校验，失败项收进 failed，绝不静默吞掉
  const copied = [];
  const failed = [];
  for (const f of files) {
    const src = path.join(srcDir, f);
    const dst = path.join(destDir, f);
    try {
      await fsp.copyFile(src, dst);
      const a = fs.statSync(src).size;
      const b = fs.statSync(dst).size;
      if (a !== b) throw new Error(`校验不一致（源 ${a} 字节，落地 ${b} 字节）`);
      copied.push(f);
    } catch (e) {
      failed.push({ file: f, reason: String((e && e.message) || e) });
    }
  }

  // ③ 汇总必须落日志 —— 否则失败项不查日志就永远看不见
  logDesk('导入旧数据：源 ' + srcDir + ' → 目标 ' + destDir +
    '；成功 ' + copied.length + '、失败 ' + failed.length + '（共 ' + files.length + '）' +
    (backup
      ? '；导入前已备份 ' + backup.files.length + ' 个文件 / ' + fmtBytes(backup.bytes) + ' → ' + backup.dir
      : '；目标目录原本为空、无需备份'));
  if (failed.length) {
    logDesk('导入失败明细：' + failed.map(x => x.file + '（' + x.reason + '）').join('；'));
  }

  const detail = [];
  detail.push('源目录：' + srcDir);
  detail.push('目标目录：' + destDir);
  detail.push('');
  if (backup) {
    detail.push('导入前备份：' + backup.files.length + ' 个文件 / ' + fmtBytes(backup.bytes));
    detail.push('  ' + backup.dir);
  } else {
    detail.push('导入前备份：目标目录原本为空，无需备份');
  }
  if (failed.length) {
    detail.push('');
    detail.push('⚠ 有 ' + failed.length + ' 个文件未能导入：');
    failed.slice(0, 5).forEach(x => detail.push('  ' + x.file + ' —— ' + x.reason));
    if (failed.length > 5) detail.push('  …另有 ' + (failed.length - 5) + ' 个，详见日志');
  }
  detail.push('');
  detail.push('需要重启服务后生效。');

  const buttons = ['立即重启'];
  if (backup) buttons.push('打开备份目录');
  buttons.push('稍后');

  const ret = await dialog.showMessageBox({
    type: failed.length ? 'warning' : 'info',
    title: failed.length ? '导入完成（有失败项）' : '导入完成',
    message: '已复制 ' + copied.length + ' 个数据文件' +
      (failed.length ? '，' + failed.length + ' 个失败' : ''),
    detail: detail.join('\n'),
    buttons
  });
  if (ret.response === 0) await restartServer();
  else if (backup && ret.response === buttons.indexOf('打开备份目录')) openPath(backup.dir);
}

// ============================================================
// 生命周期
// ============================================================
app.on('window-all-closed', () => {
  // 常驻托盘：不退出。托盘不可用时退化为退出。
  if (!tray) {
    quitting = true;
    app.quit();
  }
});

app.on('before-quit', (e) => {
  quitting = true;
  if (!serverInst || shuttingDown) return;
  // Electron 不会 await 异步的 before-quit 处理器，必须拦下这次退出，
  // 等 CSV 落盘、调度器停止、日志流关闭之后再真正 quit()。
  e.preventDefault();
  shuttingDown = true;
  Promise.resolve()
    .then(() => serverInst.close())
    .catch(() => { })
    .finally(() => { serverInst = null; app.quit(); });
});

function onFatal(e) {
  // 必须先落盘再弹窗。两个理由：
  //  1. dialog.showErrorBox 是同步阻塞调用，它自己出问题就什么都留不下；
  //  2. 排查时只看「日志停在哪一步」会误导 —— 曾把 createWindow 抛的
  //     ReferenceError 误判成「环境起不了窗口」，因为弹窗这一步没写日志。
  logDesk('启动失败（onFatal）: ' + String((e && e.stack) || e));
  try {
    dialog.showErrorBox('Projennial · 年轮 启动失败', String((e && e.stack) || e));
  } catch (e2) { }
  app.exit(1);
}
