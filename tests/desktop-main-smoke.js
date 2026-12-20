#!/usr/bin/env node
/**
 * tests/desktop-main-smoke.js —— 桌面主进程「无 GUI 冒烟」
 *
 * 为什么需要它：
 *   desktop/main.js 里的 createWindow / createTray / refreshTrayMenu 只在真实 GUI
 *   环境才会被调用，纯 Node 测试跑不到，`node --check` 也只查语法不查未定义变量。
 *   结果是一个 `ReferenceError: ICON_ICO is not defined` 能一路通过全部测试、
 *   打进安装包，直到用户双击那一刻才炸（弹框截图见项目记忆）。
 *
 * 做法：给 require('electron') 注入一个假实现，然后在纯 Node 里把 main.js
 *   完整加载并触发 bootstrap，把 GUI 调用路径全部走一遍。
 *   任何未定义标识符都会变成一次 onFatal → dialog.showErrorBox，被这里捕获。
 *
 * 覆盖两类场景：
 *   1) 主实例：完整 bootstrap（窗口 / 托盘 / 菜单回调全部走一遍）
 *   2) 次级实例（PM_SMOKE_SECONDARY=1，子进程）：单实例锁被挡下的路径，
 *      验证它不会留下 .starting 标记污染下一次启动
 *
 * 用法：node tests/desktop-main-smoke.js
 */

const Module = require('module');
const path = require('path');
const fs = require('fs');
const os = require('os');

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log(`  ✗ ${name}${detail ? ' → ' + detail : ''}`); }
}
function section(t) { console.log(`\n── ${t} ──`); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function waitFor(fn, timeoutMs, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    let v = false;
    try { v = fn(); } catch (e) { }
    if (v) return true;
    await sleep(50);
  }
  console.log(`    （等待超时：${label}）`);
  return false;
}

// ============================================================
// 沙箱目录：主进程的一切写入都落在系统 temp，不碰真实 userData
// ============================================================
// 次级实例场景（单实例锁被挡下）必须以**子进程**方式跑：主进程模块有模块级状态，
// 同一进程里没法既当主实例又当次级实例。父进程用 PM_SMOKE_SECONDARY=1 拉起子进程，
// 并通过 PM_SMOKE_TMP 指定沙箱目录（此时子进程不自行清理，交由父进程收尾）。
const SECONDARY = process.env.PM_SMOKE_SECONDARY === '1';
/** 登录项静默启动场景（仅 macOS）：模拟系统以「登录项」拉起本应用 */
const LOGIN_ITEM = process.env.PM_SMOKE_LOGIN_ITEM === '1';
const EXTERNAL_TMP = !!process.env.PM_SMOKE_TMP;

const TMP = EXTERNAL_TMP ? process.env.PM_SMOKE_TMP : fs.mkdtempSync(path.join(os.tmpdir(), 'pm-main-smoke-'));

// 测试隔离：实例发现文件与跨机身份文件一律落在沙箱，绝不碰真实 ~/.projectmonitor
process.env.PM_HOME = path.join(TMP, 'pm-home');
process.env.PM_INSTANCE_FILE = path.join(TMP, 'instance.json');
const USER_DATA = path.join(TMP, 'userData');
const DOCS = path.join(TMP, 'documents');
const LOG_FILE = path.join(USER_DATA, 'logs', 'desktop.log');
fs.mkdirSync(USER_DATA, { recursive: true });
fs.mkdirSync(DOCS, { recursive: true });

// 更名回归：旧版 ProjectMonitor 的 userData 位于 %APPDATA%\ProjectMonitor，
// 现在产品名是 Projennial —— 首次启动应把旧数据复制到新 userData（旧目录保留）。
// fakeApp 的 appData 返回 TMP，legacy 就是 TMP\ProjectMonitor，正好落在沙箱里。
const LEGACY_USERDATA = path.join(TMP, 'ProjectMonitor');
fs.mkdirSync(path.join(LEGACY_USERDATA, 'data'), { recursive: true });
fs.writeFileSync(path.join(LEGACY_USERDATA, 'data', 'legacy-probe.csv'), 'id,name\n1,旧数据\n', 'utf8');
fs.writeFileSync(path.join(LEGACY_USERDATA, 'legacy-config.json'), '{"from":"ProjectMonitor"}', 'utf8');

const captured = {
  fatal: [],          // onFatal 触发的 dialog.showErrorBox
  windows: [],
  trays: [],
  menus: [],          // 托盘菜单模板（Tray.setContextMenu 时记录）
  appMenus: [],       // macOS 应用菜单模板（Menu.setApplicationMenu 时记录）
  switches: [],
  externalOpened: [],
  pathsOpened: [],
  quitCount: 0,
  exitCode: null,
  messages: [],
  ipcHandlers: {},      // ipcMain.handle 注册的通道
  openDialogs: [],      // showOpenDialog 收到的参数
  openDialogReply: null,// 下一条 showOpenDialog 的返回值（用来测「用户真的选了」）
  msgReply: null,       // showMessageBox 的 response：数字=按钮下标，'last'=最后一个，null=0
  bridges: {},          // contextBridge.exposeInMainWorld 暴露出去的对象
  balloons: [],         // Windows 托盘气泡（tray.displayBalloon）
  notifications: [],    // macOS 系统通知
  notificationsShown: 0,
  dockIcon: null,
  aboutPanel: null,
  aboutShown: 0,
  focusCount: 0,
  setPaths: [],
  loginItemState: {}    // 覆盖 getLoginItemSettings 返回值（登录项场景用）
};

// ============================================================
// 假 Electron
// ============================================================
class FakeWebContents {
  constructor() { this._h = {}; this._windowOpenHandler = null; }
  on(ev, cb) { (this._h[ev] = this._h[ev] || []).push(cb); return this; }
  setWindowOpenHandler(fn) { this._windowOpenHandler = fn; }
  emit(ev, ...a) { (this._h[ev] || []).forEach(cb => cb(...a)); }
}

class FakeBrowserWindow {
  constructor(opts) {
    this.opts = opts || {};
    this.webContents = new FakeWebContents();
    this._h = {};
    this._destroyed = false;
    this._visible = false;
    this._url = '';
    FakeBrowserWindow.instances.push(this);
  }
  loadURL(url) { this._url = url; return Promise.resolve(); }
  once(ev, cb) { (this._h[ev] = this._h[ev] || []).push(cb); return this; }
  on(ev, cb) { (this._h[ev] = this._h[ev] || []).push(cb); return this; }
  emit(ev, ...a) { (this._h[ev] || []).forEach(cb => cb(...a)); }
  maximize() { this._maximized = true; }
  show() { this._visible = true; }
  focus() { }
  hide() { this._visible = false; }
  isDestroyed() { return this._destroyed; }
  isMinimized() { return false; }
  isMaximized() { return !!this._maximized; }
  restore() { }
  getBounds() { return { width: 1320, height: 880, x: 0, y: 0 }; }
  getNormalBounds() { return this.getBounds(); }
}
FakeBrowserWindow.instances = [];

class FakeTray {
  constructor(img) {
    if (!img) throw new Error('Tray 需要 image');
    this.img = img;
    this._h = {};
    FakeTray.instances.push(this);
  }
  setToolTip() { }
  on(ev, cb) { (this._h[ev] = this._h[ev] || []).push(cb); return this; }
  setContextMenu(menu) {
    this.menu = menu;
    // 在「真正挂上去」的时刻记录，避免 Menu.buildFromTemplate 的其他用途（应用菜单）混进来
    captured.menus.push((menu && menu._template) || []);
  }
  displayBalloon(o) { captured.balloons.push(o); }
}
FakeTray.instances = [];

/** 假 Notification：记录「有没有真的弹系统通知」 */
class FakeNotification {
  constructor(opts) {
    this.opts = opts || {};
    this.shown = false;
    captured.notifications.push(this.opts);
  }
  static isSupported() { return true; }
  show() { this.shown = true; captured.notificationsShown++; }
}

const fakeNativeImage = {
  createFromPath(p) {
    return {
      _path: p,
      _template: false,
      _reps: [],
      isEmpty: () => false,
      resize: () => ({ isEmpty: () => false }),
      setTemplateImage(v) { this._template = !!v; },
      addRepresentation(r) { this._reps.push(r); }
    };
  }
};

const fakeMenu = {
  buildFromTemplate(template) {
    return { _template: template };
  },
  setApplicationMenu(menu) {
    captured.appMenus.push((menu && menu._template) || []);
  }
};

const fakeShell = {
  openExternal(u) { captured.externalOpened.push(u); return Promise.resolve(); },
  openPath(p) { captured.pathsOpened.push(p); return Promise.resolve(''); }
};

/** 假 ipcRenderer：记录 invoke 调用，用来验证 preload 是否真的转发了 */
const fakeIpcRenderer = {
  invoked: [],
  invoke(channel, ...args) {
    fakeIpcRenderer.invoked.push([channel].concat(args));
    return Promise.resolve({ canceled: true, path: '' });
  }
};

const fakeDialog = {
  showErrorBox(title, content) { captured.fatal.push({ title, content }); },
  showMessageBox(opts) {
    captured.messages.push(opts);
    // 默认选第 0 个按钮（沿用既有用例的假设）；需要时用 msgReply 指定按钮下标，
    // 'last' 表示「最后一个按钮」（通常就是「稍后」，用来避免顺手重启服务）。
    const n = Array.isArray(opts && opts.buttons) ? opts.buttons.length : 1;
    let response = 0;
    if (captured.msgReply === 'last') response = Math.max(0, n - 1);
    else if (typeof captured.msgReply === 'number') response = captured.msgReply;
    return Promise.resolve({ response, checkboxChecked: false });
  },
  // 真实 API 有两种调用形态：showOpenDialog(opts) 与 showOpenDialog(win, opts)
  showOpenDialog(a, b) {
    const opts = b || a;
    captured.messages.push(opts);
    captured.openDialogs.push(opts);
    if (captured.openDialogReply) return Promise.resolve(captured.openDialogReply);
    return Promise.resolve({ canceled: true, filePaths: [] });
  }
};

// ipcMain：主进程新增的「弹系统文件夹选择框」通道（供页面经 preload 调用）
const fakeIpcMain = {
  handlers: {},
  handle(channel, fn) { this.handlers[channel] = fn; }
};

const fakeApp = {
  isPackaged: true,
  _h: {},
  commandLine: { appendSwitch(s) { captured.switches.push(s); } },
  getPath(name) {
    if (name === 'userData') return USER_DATA;
    if (name === 'documents') return DOCS;
    return TMP;
  },
  setPath(name, p) { captured.setPaths.push([name, p]); },
  getVersion() { return '1.9.0'; },
  setAppUserModelId() { },
  requestSingleInstanceLock() { return !SECONDARY; },
  on(ev, cb) { (this._h[ev] = this._h[ev] || []).push(cb); return this; },
  whenReady() { return Promise.resolve(); },
  quit() { captured.quitCount++; },
  exit(code) { captured.exitCode = code; },
  disableHardwareAcceleration() { },
  focus() { captured.focusCount++; },
  setAboutPanelOptions(o) { captured.aboutPanel = o; },
  showAboutPanel() { captured.aboutShown++; },
  getLoginItemSettings() {
    return Object.assign({ openAtLogin: false, wasOpenedAtLogin: LOGIN_ITEM }, captured.loginItemState);
  },
  setLoginItemSettings(s) { captured.loginItem = s; },
  dock: { setIcon(p) { captured.dockIcon = p; } },
  emit(ev, ...a) { (this._h[ev] || []).forEach(cb => cb(...a)); }
};

const mockElectron = {
  app: fakeApp,
  BrowserWindow: FakeBrowserWindow,
  Tray: FakeTray,
  Menu: fakeMenu,
  nativeImage: fakeNativeImage,
  shell: fakeShell,
  dialog: fakeDialog,
  ipcMain: fakeIpcMain,
  Notification: FakeNotification,
  clipboard: { writeText() { } }
};

// 把 require('electron') 劫持到上面的假实现
const MOCK_ID = 'pm-electron-mock';
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return MOCK_ID;
  return origResolve.call(this, request, ...rest);
};
require.cache[MOCK_ID] = {
  id: MOCK_ID, filename: MOCK_ID, loaded: true, exports: mockElectron, children: [], paths: []
};

// ============================================================
// 主流程
// ============================================================
(async () => {
  if (SECONDARY) return secondaryFlow();
  if (LOGIN_ITEM) return loginItemFlow();

  console.log('\nProjennial 桌面主进程冒烟测试（无 GUI）');
  console.log('沙箱目录：' + TMP);

  section('1. 加载 desktop/main.js');

  let loadError = null;
  try {
    require(path.join(__dirname, '..', 'desktop', 'main.js'));
  } catch (e) {
    loadError = e;
  }
  ok('main.js 可被加载（顶层无异常）', !loadError, loadError && String(loadError.message || loadError));

  if (loadError) {
    console.log('\n主进程顶层就崩了，后续检查跳过。');
    report();
    return;
  }

  section('2. bootstrap 完整跑通');

  // bootstrap 结束的标志：日志里出现「托盘：」之后的那几行
  const bootFinished = await waitFor(
    () => fs.existsSync(LOG_FILE) && /(窗口已显示|窗口保持隐藏)/.test(fs.readFileSync(LOG_FILE, 'utf8')),
    15000,
    'bootstrap 完成'
  );

  const logText = fs.existsSync(LOG_FILE) ? fs.readFileSync(LOG_FILE, 'utf8') : '';

  ok('bootstrap 跑到收尾（窗口已显示 / 保持隐藏）', bootFinished,
    '日志尾部：' + logText.trim().split('\n').slice(-3).join(' | '));
  ok('bootstrap 期间没有触发 onFatal 弹框', captured.fatal.length === 0,
    captured.fatal.map(f => f.content.split('\n')[0]).join(' ; '));
  ok('日志没有「未捕获异常」', !/未捕获异常|未处理拒绝/.test(logText));
  ok('首次启动从旧版 userData 复制 CSV 到新目录（不丢升级前数据）',
    fs.existsSync(path.join(USER_DATA, 'data', 'legacy-probe.csv'))
    && fs.readFileSync(path.join(USER_DATA, 'data', 'legacy-probe.csv'), 'utf8').includes('旧数据'),
    path.join(USER_DATA, 'data', 'legacy-probe.csv'));
  ok('旧版其他配置也随目录复制（legacy-config.json）', fs.existsSync(path.join(USER_DATA, 'legacy-config.json')));
  ok('迁移完成后写入一次性标记，旧目录保留可回退',
    fs.existsSync(path.join(USER_DATA, '.legacy-userdata-migrated')) && fs.existsSync(LEGACY_USERDATA));

  section('3. 窗口与图标');
  const win = FakeBrowserWindow.instances[0];
  ok('BrowserWindow 已被创建', !!win);
  if (win) {
    ok('窗口 icon 选项已解析出真实路径',
      typeof win.opts.icon !== 'undefined' && typeof win.opts.icon !== 'string' && !!win.opts.icon._path,
      'icon=' + JSON.stringify(win.opts.icon && win.opts.icon._path || win.opts.icon));
    // Windows 用 .ico；macOS 用 .png（.icns 由应用包提供，BrowserWindow 的 icon 选项在 mac 上不生效）
    const expectIcon = process.platform === 'darwin' ? /icon-256\.png$/ : /icon\.ico$/;
    ok('icon 指向构建目录/资源目录下的真实图标文件（非 asar 内路径）',
      !!win.opts.icon && typeof win.opts.icon._path === 'string' && expectIcon.test(win.opts.icon._path)
      && fs.existsSync(win.opts.icon._path),
      win.opts.icon && win.opts.icon._path);
    ok('loadURL 指向内嵌服务地址', /^http:\/\/127\.0\.0\.1:\d+/.test(win._url || ''), win._url);
    if (process.platform === 'darwin') {
      // macOS 无边框标题栏（红绿灯悬浮在侧栏顶部），页面由 preload 加 .pm-mac 让其位
      ok('macOS 窗口使用 hiddenInset 标题栏', win.opts.titleBarStyle === 'hiddenInset', JSON.stringify(win.opts.titleBarStyle));
      ok('macOS 红绿灯位置已指定', !!win.opts.trafficLightPosition && typeof win.opts.trafficLightPosition.x === 'number' && typeof win.opts.trafficLightPosition.y === 'number', JSON.stringify(win.opts.trafficLightPosition));
      ok('macOS 不再需要 autoHideMenuBar', win.opts.autoHideMenuBar === false);
    } else if (process.platform === 'win32') {
      ok('Windows 仍是标准标题栏 + autoHideMenuBar', win.opts.titleBarStyle === undefined && win.opts.autoHideMenuBar === true);
    }
  }

  section('4. 托盘与菜单');
  ok('Tray 已被创建', FakeTray.instances.length === 1, '实际 ' + FakeTray.instances.length);
  const tray = FakeTray.instances[0];
  ok('托盘已挂上右键菜单', !!(tray && tray.menu));
  if (process.platform === 'darwin') {
    ok('macOS 托盘用模板图 trayTemplate.png', /trayTemplate\.png$/.test(String((tray && tray.img && tray.img._path) || '')), tray && tray.img && tray.img._path);
    ok('macOS 托盘图已 setTemplateImage(true)（亮/暗菜单栏自适应）', !!(tray && tray.img && tray.img._template === true));
    ok('macOS 托盘带 @2x 高清表示', !!(tray && tray.img && Array.isArray(tray.img._reps) && tray.img._reps.some(r => r.scaleFactor === 2)));
  } else if (process.platform === 'win32') {
    ok('Windows 托盘用 tray.ico', /tray\.ico$/.test(String((tray && tray.img && tray.img._path) || '')), tray && tray.img && tray.img._path);
  }

  // 关窗 = 收进托盘（保住夜间调度），首次收进时要提示用户；macOS 用系统通知、Windows 用气泡
  {
    let prevented = false;
    win.emit('close', { preventDefault() { prevented = true; } });
    ok('有托盘时关闭窗口被拦下（进程不退出）', prevented === true);
    ok('关闭后窗口已隐藏', win._visible === false);
    if (process.platform === 'darwin') {
      ok('macOS 首次收进托盘弹出系统通知', captured.notificationsShown === 1
        && /仍在后台运行/.test(String((captured.notifications[0] && captured.notifications[0].title) || '')),
        JSON.stringify(captured.notifications));
    } else if (process.platform === 'win32') {
      ok('Windows 首次收进托盘弹出气泡提示', captured.balloons.length === 1
        && /仍在后台运行/.test(String((captured.balloons[0] && captured.balloons[0].title) || '')),
        JSON.stringify(captured.balloons));
    }
    const trayNow = captured.menus[captured.menus.length - 1] || [];
    const openItem = trayNow.find(i => String(i.label || '') === '打开主界面');
    let openErr = null;
    try { openItem && openItem.click(); } catch (e) { openErr = e; }
    ok('从托盘菜单「打开主界面」能唤回窗口', !openErr && win._visible === true, openErr && String(openErr.message));
  }

  const tpl = captured.menus[captured.menus.length - 1] || [];
  ok('菜单项数量 ≥ 10', tpl.length >= 10, '实际 ' + tpl.length);
  const labelTexts = tpl.map(i => String(i.label || ''));
  ok('菜单标签中不含 undefined', !labelTexts.some(t => /undefined|NaN/.test(t)),
    labelTexts.filter(t => /undefined|NaN/.test(t)).join(' ; '));
  ok('菜单含「退出」项', labelTexts.some(t => t.includes('退出')));
  ok('菜单含「局域网访问」项', labelTexts.some(t => t.includes('局域网访问')));

  if (process.platform === 'darwin') {
    section('4b. macOS 应用菜单（菜单栏）');
    // macOS 没有「托盘右键菜单」这一说：菜单栏是应用的一部分。没有自定义应用菜单时
    // 用户找不到「打开主界面 / 导入旧数据 / 重启服务」，只能看着 Electron 默认项。
    ok('Menu.setApplicationMenu 已调用', captured.appMenus.length > 0, '次数 ' + captured.appMenus.length);
    const appTpl = captured.appMenus[captured.appMenus.length - 1] || [];
    const appLabels = appTpl.map(i => String(i.label || ''));
    ok('应用菜单含 文件 / 服务 / 编辑 / 视图 / 窗口',
      ['文件', '服务', '编辑', '视图', '窗口'].every(l => appLabels.includes(l)), appLabels.join(' | '));
    ok('应用菜单标签中不含 undefined / NaN', !appLabels.some(t => /undefined|NaN/.test(t)), appLabels.join(' | '));
    ok('应用菜单使用系统标准 role（编辑/视图/窗口）',
      appTpl.some(i => i.role === 'editMenu') && appTpl.some(i => i.role === 'viewMenu') && appTpl.some(i => i.role === 'windowMenu'));

    const appMenu = appTpl.find(i => String(i.label || '') === 'Projennial · 年轮');
    ok('应用菜单有「Projennial · 年轮」子菜单（关于 / 隐藏 / 退出）', !!appMenu, appLabels.join(' | '));
    const fileMenu = appTpl.find(i => String(i.label || '') === '文件');
    ok('文件菜单含 打开主界面 / 导入旧数据 / 重启服务',
      !!fileMenu && ['打开主界面', '导入旧数据', '重启服务'].every(k => fileMenu.submenu.some(i => String(i.label || '').includes(k))),
      fileMenu && fileMenu.submenu.map(i => String(i.label || '')).join(' | '));
    const svcMenu = appTpl.find(i => String(i.label || '') === '服务');
    ok('服务菜单含局域网访问 + 开机自动启动（checkbox）',
      !!svcMenu && ['局域网访问', '开机自动启动'].every(k => svcMenu.submenu.some(i => String(i.label || '').includes(k) && i.type === 'checkbox')));

    // 点「关于」不应抛错：走 app.setAboutPanelOptions + showAboutPanel
    const aboutItem = appMenu && appMenu.submenu.find(i => String(i.label || '').includes('关于'));
    let aboutErr = null;
    try { aboutItem && aboutItem.click(); } catch (e) { aboutErr = e; }
    ok('「关于 Projennial · 年轮」回调可执行', !aboutErr, aboutErr && String(aboutErr.message));
    ok('关于面板收到应用名与版本', !!captured.aboutPanel && captured.aboutPanel.applicationName === 'Projennial · 年轮'
      && !!captured.aboutPanel.applicationVersion, JSON.stringify(captured.aboutPanel));

    // 点「打开主界面」不应抛错（窗口此时可见/隐藏都行）
    const openWinItem = fileMenu && fileMenu.submenu.find(i => String(i.label || '') === '打开主界面');
    let openWinErr = null;
    try { openWinItem && openWinItem.click(); } catch (e) { openWinErr = e; }
    ok('「打开主界面」回调可执行', !openWinErr, openWinErr && String(openWinErr.message));
  }

  section('5. preload / IPC 通道（文件夹选择框）');
  // 页面是 http://127.0.0.1:<端口> 的普通网页，拿不到 Electron 能力。
  // 要弹系统「选择文件夹」对话框，必须经 preload 开一条受控 IPC —— 这条链路
  // 任何一环断掉（preload 没进包、通道名对不上、白名单漏了 preload.js），
  // 用户看到的就是「点了选择目录没反应」，且不报错。
  const PRELOAD = path.join(__dirname, '..', 'desktop', 'preload.js');

  ok('窗口 webPreferences 指定了 preload',
    !!win && !!win.opts.webPreferences && !!win.opts.webPreferences.preload,
    JSON.stringify(win && win.opts.webPreferences));
  ok('preload 指向 desktop/preload.js',
    !!win && !!win.opts.webPreferences && /preload\.js$/.test(String(win.opts.webPreferences.preload || '')),
    win && win.opts.webPreferences && win.opts.webPreferences.preload);
  ok('preload 文件真实存在', fs.existsSync(PRELOAD), PRELOAD);
  ok('contextIsolation 开启且未放开 nodeIntegration',
    !!win && win.opts.webPreferences && win.opts.webPreferences.contextIsolation === true
    && win.opts.webPreferences.nodeIntegration !== true,
    JSON.stringify(win && win.opts.webPreferences));

  ok('ipcMain 已注册 pm:pick-directory 通道',
    typeof fakeIpcMain.handlers['pm:pick-directory'] === 'function',
    '已注册：' + Object.keys(fakeIpcMain.handlers).join(', '));

  // 真正调一次（mock 的 showOpenDialog 返回「用户取消」）
  try {
    const r = await fakeIpcMain.handlers['pm:pick-directory']({}, '');
    ok('pick-directory 用户取消时返回 {canceled:true}',
      !!r && r.canceled === true && r.path === '', JSON.stringify(r));
  } catch (e) {
    ok('pick-directory 用户取消时返回 {canceled:true}', false, String(e.message));
  }

  // preload 的安全约束：只暴露 pickDirectory，绝不把 ipcRenderer 本身交出去
  if (fs.existsSync(PRELOAD)) {
    const pp = fs.readFileSync(PRELOAD, 'utf8');
    ok('preload 通过 contextBridge 暴露 pmDesktop', /exposeInMainWorld\(\s*['"]pmDesktop['"]/.test(pp));
    ok('preload 未把 ipcRenderer 直接暴露给页面',
      !/exposeInMainWorld\(\s*['"](?:ipcRenderer|electron|require)['"]/.test(pp));
    ok('preload 暴露了 pickDirectory 方法', /pickDirectory/.test(pp));
    // macOS 无边框标题栏：preload 只给 <html> 加 .pm-mac 类（不暴露任何能力）
    ok('preload 在 macOS 上给页面加 .pm-mac 标记',
      /pm-mac/.test(pp) && /process\.platform === 'darwin'/.test(pp));
  }

  // 前端据 .pm-mac 给红绿灯让位并划出拖拽区；类名/属性写错的话窗口会「红绿灯压住品牌区 / 拖不动」
  {
    const css = fs.readFileSync(path.join(__dirname, '..', 'web', 'theme.css'), 'utf8');
    ok('theme.css 提供 .pm-mac 标题栏让位与拖拽区',
      /\.pm-mac \.sidebar/.test(css) && /-webkit-app-region: drag/.test(css) && /padding-top: 46px/.test(css));
  }

  // 打包回归：files 白名单漏掉 preload.js 时，打包后 preload 不在 asar 内，
  // 页面拿不到 pmDesktop —— 功能静默失效。这条断言专门守这个。
  {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    const patterns = (pkg.build && pkg.build.files) || [];
    const matches = (pattern) => {
      if (String(pattern).startsWith('!')) return false;
      const p = String(pattern).replace(/\\/g, '/');
      if (p.includes('**')) return 'desktop/preload.js'.startsWith(p.split('**')[0]);
      return p === 'desktop/preload.js';
    };
    ok('package.json files 白名单覆盖 desktop/preload.js',
      patterns.some(matches),
      '当前白名单：' + patterns.filter(p => !String(p).startsWith('!')).join(', '));
  }

  // 但白名单只是「声明」，真正会伤到用户的是「文件有没有真的进 asar」。
  // 两者可能不一致：被后面的 ! 排除规则吃掉、文件改名、或构建用了旧配置 ——
  // 结果都是打包后 preload 不存在，页面拿不到 pmDesktop，点「选择目录」静默无反应。
  // 所以这里直接开箱检查构建产物（无产物时跳过，不让没构建的环境误红）。
  // ⚠️ asar 的条目在 Windows 下是反斜杠（\desktop\preload.js），比较前必须归一化，
  //    否则会写出「恒为假」的断言 —— 看着红了，其实测的是路径分隔符。
  {
    // 产物路径随平台/架构不同：Windows = dist/win-unpacked；macOS = dist/mac-arm64 或 dist/mac
    const ASAR_CANDIDATES = [
      path.join(__dirname, '..', 'dist', 'win-unpacked', 'resources', 'app.asar'),
      path.join(__dirname, '..', 'dist', 'mac-arm64', 'Projennial.app', 'Contents', 'Resources', 'app.asar'),
      path.join(__dirname, '..', 'dist', 'mac', 'Projennial.app', 'Contents', 'Resources', 'app.asar'),
      path.join(__dirname, '..', 'dist', 'mac-universal', 'Projennial.app', 'Contents', 'Resources', 'app.asar')
    ];
    const ASAR = ASAR_CANDIDATES.find(p => fs.existsSync(p)) || ASAR_CANDIDATES[0];
    let entries = null;
    if (fs.existsSync(ASAR)) {
      try {
        entries = require('@electron/asar').listPackage(ASAR).map(p => String(p).replace(/\\/g, '/'));
      } catch (e) { entries = null; }
    }
    if (entries) {
      const has = (rel) => entries.some(p => p === '/' + rel || p === rel);
      const built = new Date(fs.statSync(ASAR).mtime).toLocaleString('zh-CN', { hour12: false });
      ok('打包产物 app.asar 内确实含 desktop/preload.js', has('desktop/preload.js'),
        '条目 ' + entries.length + ' 个，构建于 ' + built + '，' + ASAR);
      ok('（防恒真自检）该匹配对不存在的条目返回 false', !has('desktop/__absent__.js'));
      ok('打包产物未夹带 data / backups / logs / config.local / docs / tests',
        !entries.some(p => /\/(data|backups|logs)(\/|$)/.test(p) || /config\.local/.test(p)
          || /^\/docs(\/|$)/.test(p) || /^\/tests(\/|$)/.test(p)),
        entries.filter(p => /\/(data|backups|logs)(\/|$)|config\.local|^\/docs|^\/tests/.test(p)).join(', ') || '无');
    } else {
      console.log('  · 跳过 asar 产物检查（' + (fs.existsSync(ASAR) ? '读取失败' : '尚无构建产物') + '）');
    }
  }

  // ---------- 5b. macOS 打包配置与图标资产 ----------
  // 这几项错了不会让开发模式发现：只有 electron-builder 真打 mac 包时才炸/出白图标。
  {
    const root = path.join(__dirname, '..');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const mac = pkg.build && pkg.build.mac;

    ok('package.json 声明了 build.mac', !!mac);
    ok('build.mac 目标含 dmg（可直接分发的安装镜像）',
      !!mac && Array.isArray(mac.target) && mac.target.some(t => t.target === 'dmg'),
      mac && JSON.stringify(mac.target));
    ok('build.mac 图标为 desktop/build/icon.icns 且文件存在',
      !!mac && !!mac.icon && fs.existsSync(path.join(root, mac.icon)), mac && mac.icon);
    const icnsPath = mac && mac.icon ? path.join(root, mac.icon) : '';
    if (icnsPath && fs.existsSync(icnsPath)) {
      const head = fs.readFileSync(icnsPath).subarray(0, 4).toString('latin1');
      ok('icon.icns 文件头为 icns（不是改后缀的 png）', head === 'icns', head);
    }
    ok('mac 产物名带版本与架构', !!mac && /Projennial-\$\{version\}-\$\{arch\}/.test(mac.artifactName || ''), mac && mac.artifactName);
    ok('mac 提供 entitlements（将来正式签名/公证要用）',
      !!mac && !!mac.entitlements && fs.existsSync(path.join(root, mac.entitlements)), mac && mac.entitlements);
    ok('mac 声明了 Developer Tools 分类', !!mac && mac.category === 'public.app-category.developer-tools', mac && mac.category);

    const res = (pkg.build && pkg.build.extraResources) || [];
    ok('extraResources 含 mac 菜单栏模板图 trayTemplate.png / @2x.png',
      res.some(r => /trayTemplate\.png$/.test(String(r.from || ''))) && res.some(r => /trayTemplate@2x\.png$/.test(String(r.from || ''))),
      res.map(r => r.from).join(' | '));

    const pngDims = (p) => { const b = fs.readFileSync(p); return b.readUInt32BE(16) + 'x' + b.readUInt32BE(20); };
    const t16 = path.join(root, 'desktop', 'build', 'trayTemplate.png');
    const t32 = path.join(root, 'desktop', 'build', 'trayTemplate@2x.png');
    ok('trayTemplate.png 是 16x16', fs.existsSync(t16) && pngDims(t16) === '16x16', fs.existsSync(t16) ? pngDims(t16) : '文件缺失');
    ok('trayTemplate@2x.png 是 32x32', fs.existsSync(t32) && pngDims(t32) === '32x32', fs.existsSync(t32) ? pngDims(t32) : '文件缺失');
    ok('mac 构建脚本 dist:mac 存在', !!(pkg.scripts && /electron-builder --mac/.test(pkg.scripts['dist:mac'] || '')), pkg.scripts && pkg.scripts['dist:mac']);
  }

  section('6. 菜单交互全部走一遍（覆盖 GUI 回调）');
  function findItem(kw) { return tpl.find(i => String(i.label || '').includes(kw)); }

  // 打开数据目录 / 日志
  try { findItem('打开数据目录').click(); } catch (e) { ok('「打开数据目录」回调不抛错', false, String(e.message)); }
  try { findItem('打开日志文件').click(); } catch (e) { ok('「打开日志文件」回调不抛错', false, String(e.message)); }
  ok('shell.openPath 收到目录路径', captured.pathsOpened.length >= 2, captured.pathsOpened.join(' ; '));

  // 导入旧数据（mock 里用户取消）
  try { await findItem('导入旧数据').click(); } catch (e) { ok('「导入旧数据」回调不抛错', false, String(e.message)); }

  // 开机自启
  try { await findItem('开机自动启动').click({ checked: true }); } catch (e) { ok('「开机自动启动」回调不抛错', false, String(e.message)); }
  ok('setLoginItemSettings 被调用', !!captured.loginItem, JSON.stringify(captured.loginItem));
  if (process.platform === 'darwin') {
    // macOS 通过系统登录项（SMAppService）实现，没有 Windows 的 path / args 参数
    ok('macOS 开机自启走系统登录项（不带 Windows 的 args/path）',
      !!captured.loginItem && captured.loginItem.openAtLogin === true && captured.loginItem.args === undefined,
      JSON.stringify(captured.loginItem));
  }

  // 在浏览器中打开
  try { findItem('在浏览器中打开').click(); } catch (e) { /* addr 为空时 enabled=false，允许不动作 */ }

  // 重启服务
  try { await findItem('重启服务').click(); } catch (e) { ok('「重启服务」回调不抛错', false, String(e.message)); }

  // 局域网开关（会重启服务 + 生成口令 + 弹说明）
  try { await findItem('局域网访问').click({ checked: true }); } catch (e) { ok('「局域网访问」回调不抛错', false, String(e.message)); }
  const lanMsg = captured.messages.find(m => String(m.title || '').includes('局域网'));
  ok('开启局域网后弹出了说明框', !!lanMsg, JSON.stringify(captured.messages.map(m => m.title)));

  const tpl2 = captured.menus[captured.menus.length - 1] || [];
  const lanLabel = tpl2.map(i => String(i.label || '')).find(t => t.includes('口令：'));
  ok('局域网开启后菜单显示口令与地址', !!lanLabel, lanLabel || '（未找到含「口令：」的菜单项）');

  // 复制手机访问地址
  try { await findItem('复制手机访问地址').click(); } catch (e) { ok('「复制手机访问地址」回调不抛错', false, String(e.message)); }

  ok('全程未触发 onFatal', captured.fatal.length === 0,
    captured.fatal.map(f => f.content.split('\n')[0]).join(' ; '));

  section('6b. 导入旧数据：先备份、备份不成即中止（回归）');
  // 「导入」是覆盖写。原先既不备份、复制失败也静默跳过 —— 点错目录就把桌面版
  // 自己攒的数据盖没且无从追查。这一节盯四件事：
  //   A) 备份失败时必须**一个字节都不改**（宁可什么都不做）
  //   B) 正常导入必须留下「导入前」内容的快照，且「打开备份目录」按钮真的能用
  //   C) 目标目录为空时不产生空备份目录
  //
  // 探针文件用 zz_ 前缀：**内嵌服务只读写它自己那几张表**（projects/tasks/…），
  // 拿它不认得的文件名当探针，断言才不会被服务自身的写盘干扰
  // （第一版用 projects.csv 作探针，就被服务按自己的表结构重写掉了 → 假红）。
  const DATA_DIR = path.join(USER_DATA, 'data');
  const BACKUP_ROOT = path.join(USER_DATA, 'import-backups');
  const SRC_DIR = path.join(TMP, 'legacy-data');
  const P_EXIST = 'zz_probe_existing.csv';   // 两侧都有：考的是覆盖前有没有留档
  const P_NEW = 'zz_probe_new.csv';          // 只在源侧有：考的是备份不该包含它
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(SRC_DIR, { recursive: true });
  const readLog = () => (fs.existsSync(LOG_FILE) ? fs.readFileSync(LOG_FILE, 'utf8') : '');
  const listBackups = () => { try { return fs.readdirSync(BACKUP_ROOT); } catch (e) { return []; } };
  const rd = (p) => fs.readFileSync(p, 'utf8');

  // ---- 场景 A：备份失败 → 必须原样不动 ----
  fs.writeFileSync(path.join(DATA_DIR, P_EXIST), '导入前A\n');
  fs.writeFileSync(path.join(SRC_DIR, P_EXIST), '导入后B\n');
  // 用一个同名「文件」挡住备份目录，制造可复现的备份失败（比改权限可靠、跨平台一致）
  try { fs.rmSync(BACKUP_ROOT, { recursive: true, force: true }); } catch (e) { }
  fs.writeFileSync(BACKUP_ROOT, 'blocker');

  const msgA = captured.messages.length;
  captured.openDialogReply = { canceled: false, filePaths: [SRC_DIR] };
  captured.msgReply = 'last';   // 选「稍后」，别顺手重启服务干扰后续断言
  try { await findItem('导入旧数据').click(); } catch (e) { ok('备份失败路径不抛错', false, String(e.message)); }
  captured.openDialogReply = null;
  captured.msgReply = null;

  ok('备份失败时弹出「导入已中止」',
    captured.messages.slice(msgA).some(m => String(m.title || '').includes('已中止')),
    JSON.stringify(captured.messages.slice(msgA).map(m => m.title)));
  ok('备份失败时目标数据一个字节都没动',
    rd(path.join(DATA_DIR, P_EXIST)) === '导入前A\n',
    JSON.stringify(rd(path.join(DATA_DIR, P_EXIST))));
  ok('备份失败已写进日志（不静默）', /导入前备份失败/.test(readLog()),
    readLog().trim().split('\n').slice(-2).join(' | '));

  // ---- 场景 B：正常导入 → 留下「导入前」的快照，且「打开备份目录」按钮可用 ----
  if (fs.existsSync(BACKUP_ROOT) && !fs.statSync(BACKUP_ROOT).isDirectory()) fs.rmSync(BACKUP_ROOT, { force: true });
  fs.writeFileSync(path.join(SRC_DIR, P_NEW), '只在源侧\n');
  const msgB = captured.messages.length;
  const openedBefore = captured.pathsOpened.length;
  captured.openDialogReply = { canceled: false, filePaths: [SRC_DIR] };
  captured.msgReply = 1;        // 点「打开备份目录」
  try { await findItem('导入旧数据').click(); } catch (e) { ok('正常导入不抛错', false, String(e.message)); }
  captured.openDialogReply = null;
  captured.msgReply = null;

  const snaps = listBackups();
  const snapDir = snaps.length ? path.join(BACKUP_ROOT, snaps[snaps.length - 1]) : '';
  ok('导入前生成了备份目录', snaps.length >= 1, JSON.stringify(snaps));
  ok('备份里存的是「导入前」的内容（这才叫可回退）',
    !!snapDir && fs.existsSync(path.join(snapDir, P_EXIST)) && rd(path.join(snapDir, P_EXIST)) === '导入前A\n',
    snapDir && fs.existsSync(path.join(snapDir, P_EXIST)) ? JSON.stringify(rd(path.join(snapDir, P_EXIST))) : '（无备份文件）');
  ok('备份里不含只在源侧存在的文件',
    !!snapDir && !fs.existsSync(path.join(snapDir, P_NEW)),
    snapDir ? '备份内容：' + fs.readdirSync(snapDir).join(', ') : '（无备份目录）');
  ok('（恒真自检）不存在的备份文件必须判为不存在',
    !!snapDir && !fs.existsSync(path.join(snapDir, '绝不可能存在-' + Date.now() + '.csv')));
  ok('导入后目标数据已更新',
    rd(path.join(DATA_DIR, P_EXIST)) === '导入后B\n' && fs.existsSync(path.join(DATA_DIR, P_NEW)),
    JSON.stringify(rd(path.join(DATA_DIR, P_EXIST))));
  ok('结果弹窗标注了备份位置',
    !!snapDir && captured.messages.slice(msgB).some(m => String(m.detail || '').includes(snapDir)),
    JSON.stringify(captured.messages.slice(msgB).map(m => m.detail)));
  ok('点「打开备份目录」真的把备份目录打开了',
    !!snapDir && captured.pathsOpened.slice(openedBefore).includes(snapDir),
    JSON.stringify(captured.pathsOpened.slice(openedBefore)));
  ok('导入汇总写进日志（成功 2、失败 0）', /成功 2、失败 0/.test(readLog()),
    readLog().trim().split('\n').slice(-1).join(''));

  // ---- 场景 C：目标目录为空 → 无需备份，也不留空备份目录 ----
  // 目标目录被内嵌服务占着，永远不可能真的「为空」——把整个目录挪走、换一个空目录，
  // 测完再挪回来。msgReply='last' 保证这期间不会重启服务（否则服务会往空目录回写）。
  const HOLD = path.join(TMP, 'data-hold');
  try { fs.rmSync(HOLD, { recursive: true, force: true }); } catch (e) { }
  fs.renameSync(DATA_DIR, HOLD);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const snapsBefore = listBackups().length;
  const msgC = captured.messages.length;
  captured.openDialogReply = { canceled: false, filePaths: [SRC_DIR] };
  captured.msgReply = 'last';
  try { await findItem('导入旧数据').click(); } catch (e) { ok('空目录导入不抛错', false, String(e.message)); }
  captured.openDialogReply = null;
  captured.msgReply = null;
  ok('目标目录为空时不产生空备份目录', listBackups().length === snapsBefore,
    snapsBefore + ' → ' + listBackups().length);
  ok('结果弹窗说明「目标目录原本为空，无需备份」',
    captured.messages.slice(msgC).some(m => /原本为空/.test(String(m.detail || ''))),
    JSON.stringify(captured.messages.slice(msgC).map(m => m.detail)));
  // 还原：把真正在用的数据目录挪回去
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (e) { }
  fs.renameSync(HOLD, DATA_DIR);
  ok('（自检）场景 C 结束后数据目录已还原', fs.existsSync(path.join(DATA_DIR, P_EXIST)));

  section('7. 生命周期');
  ok('启动开关包含 disable-gpu-sandbox', captured.switches.includes('disable-gpu-sandbox'),
    captured.switches.join(' ; '));

  if (process.platform === 'darwin') {
    section('7a. macOS Dock 激活（activate）');
    // macOS 的「关窗」是隐藏窗口、应用留在 Dock：点 Dock 图标应由 activate 把窗口唤回。
    // 少了这个 handler，用户会遇到「窗口藏起来后再也点不出来，只能退出重开」。
    const activateH = (fakeApp._h['activate'] || []);
    ok('注册了 app.on("activate")', activateH.length === 1, '数量 ' + activateH.length);
    win.hide();
    ok('（前置）窗口已隐藏', win._visible === false);
    fakeApp.emit('activate');
    await sleep(50);
    ok('Dock 激活会把隐藏的窗口唤回', win._visible === true);
    ok('激活路径未触发 onFatal', captured.fatal.length === 0);

    // 窗口被异常销毁（渲染进程崩溃 / 页面脚本 window.close()）后，Dock 激活必须能把窗口重建出来，
    // 否则用户会遇到「窗口再也点不出来，只能退出重开」。
    win._destroyed = true;
    fakeApp.emit('activate');
    await sleep(80);
    const win2 = FakeBrowserWindow.instances[1];
    ok('窗口被销毁后 activate 会重建窗口', !!win2, '窗口数 ' + FakeBrowserWindow.instances.length);
    ok('重建的窗口加载内嵌服务地址', !!win2 && /^http:\/\/127\.0\.0\.1:\d+/.test(win2._url || ''), win2 && win2._url);
    ok('重建的窗口已显示', !!win2 && win2._visible === true);
    ok('重建行为写进了日志', /重建窗口/.test(fs.readFileSync(LOG_FILE, 'utf8')));
  }

  // 触发 before-quit，验证服务能被优雅关闭
  fakeApp.emit('before-quit', { preventDefault() { } });
  const closed = await waitFor(() => captured.quitCount > 0, 8000, 'before-quit 收尾');
  ok('before-quit 异步收尾后会真正 quit', closed, 'quitCount=' + captured.quitCount);

  section('7. 次级实例不得污染 .starting 标记（回归）');
  // 反面案例：writeMarker() 原先写在单实例锁检查**之前**，于是每次多余的
  // 「双击」都会留下一个永远清不掉的「未完成」标记（次级实例走不到 clearMarker
  // 就退出了），下一次启动读到它就无端降级成软件渲染 —— 而且每双击一次续一次期，
  // 用户从此再也回不到 GPU 渲染。实测日志里「自动降级」出现了 18 次。
  // 这条断言必须在锁检查之前就抓住它，所以单独起一个子进程当「次级实例」。
  const SUB_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-main-smoke-sub-'));
  const sub = require('child_process').spawnSync(
    process.execPath,
    [path.join(__dirname, 'desktop-main-smoke.js')],
    {
      env: Object.assign({}, process.env, { PM_SMOKE_SECONDARY: '1', PM_SMOKE_TMP: SUB_TMP }),
      encoding: 'utf8',
      timeout: 60000
    }
  );
  const subOut = String(sub.stdout || '') + String(sub.stderr || '');
  const subMarker = path.join(SUB_TMP, 'userData', '.starting');

  ok('次级实例子进程正常退出', sub.status === 0,
    'status=' + sub.status + '｜' + subOut.trim().split('\n').slice(-4).join(' | '));
  ok('次级实例日志记录了「单实例锁获取失败」', /单实例锁获取失败/.test(subOut),
    subOut.trim().split('\n').slice(-3).join(' | '));
  ok('次级实例未留下 .starting 标记', !fs.existsSync(subMarker),
    fs.existsSync(subMarker) ? '残留内容：' + fs.readFileSync(subMarker, 'utf8') : '');
  try { fs.rmSync(SUB_TMP, { recursive: true, force: true }); } catch (e) { }

  section('7b. macOS 登录项静默启动（不弹窗、托盘/服务照常起）');
  if (process.platform === 'darwin') {
    // 登录项启动时系统不会带 --hidden：主进程只能靠 getLoginItemSettings().wasOpenedAtLogin
    // 判断。这一段用子进程模拟「系统以登录项拉起」，验证窗口不显示且点 Dock 能唤回。
    const LOGIN_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-main-smoke-login-'));
    const subLogin = require('child_process').spawnSync(
      process.execPath,
      [path.join(__dirname, 'desktop-main-smoke.js')],
      {
        env: Object.assign({}, process.env, { PM_SMOKE_LOGIN_ITEM: '1', PM_SMOKE_TMP: LOGIN_TMP }),
        encoding: 'utf8',
        timeout: 60000
      }
    );
    const outLogin = String(subLogin.stdout || '') + String(subLogin.stderr || '');
    ok('登录项子进程正常退出', subLogin.status === 0,
      'status=' + subLogin.status + '｜' + outLogin.trim().split('\n').slice(-4).join(' | '));
    ok('登录项子进程断言全绿（0 失败）', /通过 \d+ 项，失败 0 项/.test(outLogin),
      outLogin.trim().split('\n').slice(-6).join(' | '));
    try { fs.rmSync(LOGIN_TMP, { recursive: true, force: true }); } catch (e) { }
  } else {
    console.log('  · 跳过（该行为仅 macOS 有）');
  }

  report();
})();

/**
 * 登录项静默启动场景（-- PM_SMOKE_LOGIN_ITEM=1，仅 macOS）
 * 假 electron 的 getLoginItemSettings().wasOpenedAtLogin 返回 true，
 * 模拟「系统以登录项拉起应用」：应当照常起服务/托盘，但窗口保持隐藏、不抢焦点。
 */
async function loginItemFlow() {
  console.log('\n[登录项静默启动场景] PM_SMOKE_LOGIN_ITEM=1，沙箱：' + TMP);
  let loadError = null;
  try {
    require(path.join(__dirname, '..', 'desktop', 'main.js'));
  } catch (e) {
    loadError = e;
  }
  ok('main.js 可被加载（顶层无异常）', !loadError, loadError && String(loadError.message || loadError));

  const bootFinished = await waitFor(
    () => fs.existsSync(LOG_FILE) && /(窗口已显示|窗口保持隐藏)/.test(fs.readFileSync(LOG_FILE, 'utf8')),
    15000,
    'bootstrap 完成'
  );
  const logText = fs.existsSync(LOG_FILE) ? fs.readFileSync(LOG_FILE, 'utf8') : '';
  ok('bootstrap 跑到收尾', bootFinished, logText.trim().split('\n').slice(-3).join(' | '));
  ok('识别出「从登录项启动」', /从登录项启动/.test(logText));
  ok('静默驻留：日志记录窗口保持隐藏', /静默启动.*窗口保持隐藏/.test(logText), logText.trim().split('\n').slice(-2).join(' | '));
  ok('静默启动不会显示窗口（日志无「窗口已显示」）', !/窗口已显示/.test(logText));

  const win = FakeBrowserWindow.instances[0];
  ok('窗口仍已创建（只是不显示）', !!win);
  ok('窗口 visible=false', !!win && win._visible === false);
  ok('托盘照常创建（夜间调度/菜单栏驻留不受影响）', FakeTray.instances.length === 1);
  ok('应用菜单照常设置', captured.appMenus.length > 0);
  ok('全程无 onFatal', captured.fatal.length === 0, captured.fatal.map(f => f.content.split('\n')[0]).join(' ; '));

  // 用户点 Dock 图标：bootstrap 已收尾，activate 应把窗口唤回
  fakeApp.emit('activate');
  await sleep(50);
  ok('登录项启动后点 Dock 仍能唤回窗口', !!win && win._visible === true);

  report();
}

/** 次级实例（单实例锁被挡下）场景：只验证「不污染状态」这一件事 */
async function secondaryFlow() {
  console.log('\n[次级实例场景] PM_SMOKE_SECONDARY=1，沙箱：' + TMP);
  let loadError = null;
  try {
    require(path.join(__dirname, '..', 'desktop', 'main.js'));
  } catch (e) {
    loadError = e;
  }
  ok('main.js 可被加载（顶层无异常）', !loadError, loadError && String(loadError.message || loadError));
  await sleep(300);   // 给 app.quit() 的收尾留出时间

  const logText = fs.existsSync(LOG_FILE) ? fs.readFileSync(LOG_FILE, 'utf8') : '';
  ok('日志记录了「单实例锁获取失败」', /单实例锁获取失败/.test(logText),
    logText.trim().split('\n').slice(-3).join(' | '));

  const marker = path.join(USER_DATA, '.starting');
  ok('次级实例未写 .starting 标记', !fs.existsSync(marker),
    fs.existsSync(marker) ? '残留内容：' + fs.readFileSync(marker, 'utf8') : '');

  ok('次级实例未创建任何窗口', FakeBrowserWindow.instances.length === 0,
    '创建了 ' + FakeBrowserWindow.instances.length + ' 个');
  ok('次级实例未创建托盘', FakeTray.instances.length === 0);

  report();
}

function report() {
  console.log('\n==============================================');
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  if (fail && failures.length) {
    console.log('\n失败明细：');
    failures.forEach(f => console.log('  - ' + f));
  }
  console.log('==============================================\n');

  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { }
  process.exit(fail ? 1 : 0);
}
