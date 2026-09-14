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
const EXTERNAL_TMP = !!process.env.PM_SMOKE_TMP;

const TMP = EXTERNAL_TMP ? process.env.PM_SMOKE_TMP : fs.mkdtempSync(path.join(os.tmpdir(), 'pm-main-smoke-'));
const USER_DATA = path.join(TMP, 'userData');
const DOCS = path.join(TMP, 'documents');
const LOG_FILE = path.join(USER_DATA, 'logs', 'desktop.log');
fs.mkdirSync(USER_DATA, { recursive: true });
fs.mkdirSync(DOCS, { recursive: true });

const captured = {
  fatal: [],          // onFatal 触发的 dialog.showErrorBox
  windows: [],
  trays: [],
  menus: [],
  switches: [],
  externalOpened: [],
  pathsOpened: [],
  quitCount: 0,
  exitCode: null,
  messages: [],
  ipcHandlers: {},      // ipcMain.handle 注册的通道
  openDialogs: [],      // showOpenDialog 收到的参数
  openDialogReply: null,// 下一条 showOpenDialog 的返回值（用来测「用户真的选了」）
  bridges: {}           // contextBridge.exposeInMainWorld 暴露出去的对象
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
  setContextMenu(menu) { this.menu = menu; }
  displayBalloon() { }
}
FakeTray.instances = [];

const fakeNativeImage = {
  createFromPath(p) {
    return {
      _path: p,
      isEmpty: () => false,
      resize: () => ({ isEmpty: () => false })
    };
  }
};

const fakeMenu = {
  buildFromTemplate(template) {
    captured.menus.push(template);
    return { _template: template };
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
    return Promise.resolve({ response: 0, checkboxChecked: false });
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
  setAppUserModelId() { },
  requestSingleInstanceLock() { return !SECONDARY; },
  on(ev, cb) { (this._h[ev] = this._h[ev] || []).push(cb); return this; },
  whenReady() { return Promise.resolve(); },
  quit() { captured.quitCount++; },
  exit(code) { captured.exitCode = code; },
  disableHardwareAcceleration() { },
  getLoginItemSettings() { return { openAtLogin: false }; },
  setLoginItemSettings(s) { captured.loginItem = s; },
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

  console.log('\nProjectMonitor 桌面主进程冒烟测试（无 GUI）');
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

  section('3. 窗口与图标');
  const win = FakeBrowserWindow.instances[0];
  ok('BrowserWindow 已被创建', !!win);
  if (win) {
    ok('窗口 icon 选项已解析出真实路径',
      typeof win.opts.icon !== 'undefined' && typeof win.opts.icon !== 'string' && !!win.opts.icon._path,
      'icon=' + JSON.stringify(win.opts.icon && win.opts.icon._path || win.opts.icon));
    ok('icon 指向 resources 下的 icon.ico（非 asar 内路径）',
      !!win.opts.icon && typeof win.opts.icon._path === 'string' && /icon\.ico$/.test(win.opts.icon._path),
      win.opts.icon && win.opts.icon._path);
    ok('loadURL 指向内嵌服务地址', /^http:\/\/127\.0\.0\.1:\d+/.test(win._url || ''), win._url);
  }

  section('4. 托盘与菜单');
  ok('Tray 已被创建', FakeTray.instances.length === 1, '实际 ' + FakeTray.instances.length);
  const tray = FakeTray.instances[0];
  ok('托盘已挂上右键菜单', !!(tray && tray.menu));

  const tpl = captured.menus[captured.menus.length - 1] || [];
  ok('菜单项数量 ≥ 10', tpl.length >= 10, '实际 ' + tpl.length);
  const labelTexts = tpl.map(i => String(i.label || ''));
  ok('菜单标签中不含 undefined', !labelTexts.some(t => /undefined|NaN/.test(t)),
    labelTexts.filter(t => /undefined|NaN/.test(t)).join(' ; '));
  ok('菜单含「退出」项', labelTexts.some(t => t.includes('退出')));
  ok('菜单含「局域网访问」项', labelTexts.some(t => t.includes('局域网访问')));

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

  section('7. 生命周期');
  ok('启动开关包含 disable-gpu-sandbox', captured.switches.includes('disable-gpu-sandbox'),
    captured.switches.join(' ; '));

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

  report();
})();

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
