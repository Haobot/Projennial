'use strict';
/**
 * server/lib/folderPicker.js —— 唤起操作系统的「选择文件夹」对话框
 *
 * 为什么需要它：
 *   桌面版（Electron）有 IPC 通道，能直接调 dialog.showOpenDialog。
 *   但用浏览器 / 手机访问服务时**没有这条通道** —— 前端拿不到本机文件系统的
 *   绝对路径（<input webkitdirectory> 只给相对路径，对「扫描总目录」没用）。
 *   于是由本机服务代劳：它就跑在用户电脑上，弹原生对话框最直接。
 *
 * 平台实现（三平台覆盖。v1.6 初版只有 Windows，macOS/Linux 上 evaluateSupport 直接
 * 判 supported:false —— bootstrap 下发 cap.pickFolder.ok=false，前端据此把「浏览…」
 * 按钮灰掉，用户只看到一个不解释原因的禁用按钮）：
 *   - win32  → PowerShell + Windows Forms FolderBrowserDialog（结果写临时文件）
 *   - darwin → osascript -e 'choose folder'（结果走 stdout，返回 POSIX 路径）
 *   - linux  → zenity --file-selection --directory，或 kdialog --getexistingdirectory
 *
 * 安全边界（重要，路由层必须一起遵守）：
 *   1. 只对本机 loopback 请求开放。否则局域网里任何人点一下，
 *      都会在机主屏幕上弹出一个窗口 —— 那是骚扰，也可能是钓鱼的起手式。
 *   2. 只弹「选择目录」，不接受任何自由文本命令、不接受命令行参数拼接；
 *      外部输入只能作为**带引号的字符串字面量**进入脚本，并逐平台转义。
 *   3. 无交互桌面（Windows 服务 / 无 GUI 会话）时立即返回 supported:false 与明确原因，
 *      绝不挂住一个永远不会有人点的模态窗口。
 *   4. 同一时刻只允许一个选择器在弹，第二次调用直接返回 busy。
 *
 * 实现要点（每条都是踩出来的，改动前先读）：
 *   - **必须用异步 spawn**：同步 spawnSync 会冻结 Node 事件循环，把「跑在同一
 *     进程里的服务」一起冻死 → 浏览器请求全超时，日志里一句异常都没有。
 *   - **Windows 结果走文件，不走 stdout**：本机实测 PowerShell 的 stdout 经常收不到
 *     （编码 / 管道 / 宿主差异）。写临时文件再读，稳定。
 *     osascript 与 zenity/kdialog 没这个毛病，结果直接读 stdout。
 *   - **Windows 脚本用 -EncodedCommand 传**：脚本里有换行、引号、中文、反引号，
 *     走命令行参数会被各层 shell 来回转义。Base64(UTF-16LE) 一次到位。
 *   - **-STA 必须加**：Windows Forms 的模态对话框需要单线程单元。
 *   - **超时按进程树杀**：child.kill 只杀外壳，PowerShell 的子进程会继续
 *     持有句柄 → close 事件永不触发 → 请求永远挂着。
 *   - **写文件用 .NET 的 UTF8Encoding($false)**：Windows PowerShell 5.1 的
 *     `-Encoding UTF8` 会带 BOM，读回来第一行就多个 \uFEFF。
 *   - **macOS 的「取消」是错误不是退出码 0**：用户点取消/Esc，osascript 以退出码 1
 *     结束、stderr 写着 `User canceled. (-128)` —— 必须当 canceled 处理，
 *     否则用户只是取消了一下，却会看到一条红色报错。
 *   - **osascript 返回的 POSIX 路径带尾斜杠**（/Users/me/Work/）：回填前要摘掉，
 *     否则下游拼路径会得到 //。
 *   - **PM_PICKER_FAKE 测试桩与平台无关**：桩只回报、不真弹窗。它必须排在平台判断
 *     **之前** —— 否则非 Windows 上整套接口测试会全部卡死在 supported 这一关。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

/** 同一时刻只允许一个选择器在弹 */
let inFlight = false;

// ---------------- 小工具 ----------------

/** PowerShell 单引号字符串转义：内部的单引号要双写 */
function psQuote(s) {
  return "'" + String(s === undefined || s === null ? '' : s).replace(/'/g, "''") + "'";
}

/**
 * AppleScript 字符串字面量转义：反斜杠与双引号要转义，
 * 控制字符（换行/制表等）直接剔除 —— 否则外部输入里一个 \n 就能把脚本截断成两段。
 */
function asQuote(s) {
  const raw = String(s === undefined || s === null ? '' : s).replace(/[\"]/g, (c) => '\\' + c);
  return '"' + raw.replace(/[\x00-\x1f]/g, ' ') + '"';
}
// 注意：上面的替换先转义 \ 和 "，再剔除控制字符（此时反斜杠已成双份，不会误伤）。
// 单独拆成两步写，是为了让「剔除控制字符」不会把刚加进去的转义反斜杠吃掉。

function clampInt(v, min, max, def) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return n < min ? min : (n > max ? max : n);
}

/** 本机回环判断，与 server.js 的 isLoopbackIp 同义（那边未导出，这里复制一份以免改动核心文件） */
function isLoopback(ip) {
  if (!ip) return false;
  const s = String(ip);
  return s === '127.0.0.1' || s === '::1' || s === '::ffff:127.0.0.1' || s === 'localhost';
}

/** 规整 POSIX 路径：去掉 osascript / zenity 带来的尾斜杠（根目录与空串除外） */
function normPosixPath(p) {
  const s = String(p === undefined || p === null ? '' : p).trim();
  if (!s) return '';
  return s.length > 1 ? s.replace(/\/+$/, '') : s;
}

/** 定位 Windows PowerShell 可执行文件；找不到就交给 PATH */
function resolvePsExe() {
  const candidates = [];
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  candidates.push(path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'));
  candidates.push(path.join(root, 'Sysnative', 'WindowsPowerShell', 'v1.0', 'powershell.exe')); // 32 位进程访问 64 位
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch (e) { }
  }
  return 'powershell.exe';
}

/** 按进程树杀：只杀外壳的话，PowerShell 的子进程会让 close 永不触发 */
function killTree(pid) {
  if (!pid) return;
  if (process.platform !== 'win32') {
    try { process.kill(pid, 'SIGKILL'); } catch (e) { }
    return;
  }
  try {
    // 不 await、不 execFileSync —— 保持异步，别阻塞事件循环
    const c = cp.spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    c.on('error', () => { });
  } catch (e) { }
}

// ---------------- 能力判断（纯函数，便于测试覆盖所有分支） ----------------

/**
 * 找 Linux 图形化选目录命令：先 zenity 后 kdialog。
 * @param {string} [pathEnv] 注入 PATH 便于测试；默认取 process.env.PATH
 * @returns {{name:string, cmd:string}|null}
 */
function findLinuxHelper(pathEnv) {
  const raw = pathEnv !== undefined ? String(pathEnv || '') : String(process.env.PATH || '');
  const dirs = raw.split(path.delimiter).filter(Boolean);
  for (const name of ['zenity', 'kdialog']) {
    for (const d of dirs) {
      const cand = path.join(d, name);
      try { if (fs.existsSync(cand)) return { name, cmd: cand }; } catch (e) { }
    }
  }
  return null;
}

/**
 * @param {{platform?:string, disabledByEnv?:boolean, hasHelper?:boolean}} env
 * @returns {{ok:boolean, reason:string, message:string}}
 *   reason: 'ok' | 'platform' | 'disabled'
 *   hasHelper 只对 linux 生效（本机是否装了 zenity/kdialog），不传则现场探测 PATH。
 */
function evaluateSupport(env) {
  const e = env || {};
  const platform = e.platform || process.platform;
  if (e.disabledByEnv) {
    return {
      ok: false, reason: 'disabled',
      message: '已通过环境变量关闭系统目录选择器（PM_NO_NATIVE_PICKER=1），请手动粘贴路径。'
    };
  }
  if (platform === 'win32') {
    // PowerShell + FolderBrowserDialog
    return { ok: true, reason: 'ok', message: '' };
  }
  if (platform === 'darwin') {
    // osascript + choose folder：macOS 自带 /usr/bin/osascript，无需额外安装
    return { ok: true, reason: 'ok', message: '' };
  }
  if (platform === 'linux') {
    const has = e.hasHelper !== undefined ? !!e.hasHelper : !!findLinuxHelper();
    if (has) return { ok: true, reason: 'ok', message: '' };
    return {
      ok: false, reason: 'platform',
      message: '当前系统未找到 zenity 或 kdialog，无法由服务端唤起系统文件夹选择器（可安装 zenity，或手动粘贴路径）。'
    };
  }
  return {
    ok: false, reason: 'platform',
    message: '当前系统（' + platform + '）暂不支持由服务端唤起系统文件夹选择器，请手动粘贴路径。'
  };
}

function isSupported() {
  // 测试桩必须排在平台判断之前：PM_PICKER_FAKE 只回报、不真弹窗、不动系统，
  // 让它吃平台判断只会白白拖垮非 Windows 上的整套接口测试。
  if (process.env.PM_PICKER_FAKE) return { ok: true, reason: 'ok', message: '', fake: true };
  return evaluateSupport({
    platform: process.platform,
    disabledByEnv: process.env.PM_NO_NATIVE_PICKER === '1'
  });
}

// ---------------- Windows：PowerShell 脚本 ----------------

/**
 * 生成选择器脚本。
 * 结果文件内容格式：首行是状态标记（OK / CANCEL / NOINTERACTIVE / ERR），
 * OK 时第二行起是所选路径。
 */
function buildScript(opts) {
  const out = psQuote(opts.outFile);
  const title = psQuote(opts.title || '选择要扫描的总目录');
  const init = psQuote(opts.defaultPath || '');
  return [
    "$ErrorActionPreference = 'Stop'",
    '$out = ' + out,
    'function Write-Result([string]$text) {',
    '  [System.IO.File]::WriteAllText($out, $text, (New-Object System.Text.UTF8Encoding($false)))',
    '}',
    'try {',
    '  Add-Type -AssemblyName System.Windows.Forms | Out-Null',
    '  if (-not [System.Windows.Forms.SystemInformation]::UserInteractive) {',
    '    Write-Result "NOINTERACTIVE"; exit 3',
    '  }',
    '  $dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
    '  $dlg.Description = ' + title,
    '  $dlg.ShowNewFolderButton = $true',
    '  $init = ' + init,
    "  if ($init -ne '' -and (Test-Path -LiteralPath $init)) { $dlg.SelectedPath = $init }",
    '  $r = $dlg.ShowDialog()',
    '  if ($r -eq [System.Windows.Forms.DialogResult]::OK) {',
    '    Write-Result ("OK`n" + $dlg.SelectedPath)',
    '  } else {',
    '    Write-Result "CANCEL"',
    '  }',
    '} catch {',
    '  Write-Result ("ERR`n" + $_.Exception.Message)',
    '  exit 1',
    '}'
  ].join('\n');
}

// ---------------- macOS：osascript ----------------

/**
 * 生成 osascript 脚本：弹系统「选择目录」窗口，把所选目录以 POSIX 路径返回。
 * 外部输入只作为**带引号的字符串字面量**进入脚本（asQuote 转义），
 * 绝不进入命令位置 —— 这里没有任何「执行外部命令」的语句。
 */
function buildOsascript(opts) {
  let line = 'set _picked to choose folder with prompt ' + asQuote(opts.title || '选择要扫描的总目录');
  const init = opts.defaultPath ? String(opts.defaultPath) : '';
  if (init) line += ' default location (POSIX file ' + asQuote(init) + ')';
  return [line, 'return POSIX path of _picked'].join('\n');
}

// ---------------- Linux：zenity / kdialog ----------------

/**
 * 生成 zenity / kdialog 的 argv 数组（不拼 shell 字符串，路径里的空格与引号都不会被解释）。
 * @returns {{cmd:string, args:string[]}|null} 没有可用命令时返回 null
 */
function buildLinuxCmd(opts) {
  const helper = opts && opts.helper ? opts.helper : findLinuxHelper();
  if (!helper) return null;
  const title = (opts && opts.title) || '选择要扫描的总目录';
  const init = (opts && opts.defaultPath) ? String(opts.defaultPath) : '';
  if (helper.name === 'zenity') {
    const args = ['--file-selection', '--directory', '--title=' + title];
    // zenity 认「以 / 结尾才是目录」
    if (init) args.push('--filename=' + (init.endsWith('/') ? init : init + '/'));
    return { cmd: helper.cmd, args };
  }
  // kdialog：--getexistingdirectory <起始目录> [--title <标题>]
  const args = ['--getexistingdirectory'];
  args.push(init || '/');
  args.push('--title', title);
  return { cmd: helper.cmd, args };
}

// ---------------- 三个平台的实际唤起 ----------------

/** 初始目录只有确实是目录才带过去（各平台的对话框对非法初始目录表现不一） */
function resolveInitDir(p) {
  const cand = p ? String(p) : '';
  if (!cand) return '';
  // 控制字符（换行等）会让 AppleScript 字面量失效，直接放弃带初始目录
  if (/[\x00-\x1f]/.test(cand)) return '';
  try { return fs.statSync(cand).isDirectory() ? cand : ''; } catch (e) { return ''; }
}

/** Windows：PowerShell + FolderBrowserDialog，结果写临时文件 */
async function pickWithPowerShell(o) {
  const t0 = Date.now();
  const outFile = path.join(os.tmpdir(),
    'pm-pick-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.txt');
  const timeoutMs = clampInt(o.timeoutMs, 1000, 3600000, 300000);
  let timedOut = false;

  try {
    const script = buildScript({ outFile, title: o.title, defaultPath: resolveInitDir(o.defaultPath) });
    const b64 = Buffer.from(script, 'utf16le').toString('base64');

    const child = cp.spawn(resolvePsExe(), [
      '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', b64
    ], { stdio: 'ignore', windowsHide: true });

    const killer = setTimeout(() => { timedOut = true; killTree(child.pid); }, timeoutMs);
    const exitCode = await new Promise((resolve) => {
      child.on('error', () => resolve(-1));
      child.on('close', (code) => resolve(code === null ? -1 : code));
    });
    clearTimeout(killer);

    let raw = '';
    try { raw = fs.readFileSync(outFile, 'utf8'); } catch (e) { raw = ''; }
    raw = raw.replace(/^\uFEFF/, ''); // 保险：万一还是带了 BOM

    const nl = raw.indexOf('\n');
    const tag = (nl >= 0 ? raw.slice(0, nl) : raw).trim();
    const rest = (nl >= 0 ? raw.slice(nl + 1) : '').trim();
    const durationMs = Date.now() - t0;

    if (timedOut) {
      return {
        supported: true, canceled: true, path: '', reason: 'timeout', durationMs,
        message: '等待选择超时（' + Math.round(timeoutMs / 1000) + ' 秒），已关闭选择窗口。'
      };
    }
    if (tag === 'OK' && rest) {
      return { supported: true, canceled: false, path: rest, reason: 'ok', message: '', durationMs };
    }
    if (tag === 'CANCEL') {
      return { supported: true, canceled: true, path: '', reason: 'canceled', message: '', durationMs };
    }
    if (tag === 'NOINTERACTIVE' || exitCode === 3) {
      return {
        supported: false, canceled: false, path: '', reason: 'no-interactive', durationMs,
        message: '当前会话没有可交互的桌面，无法弹出系统窗口，请手动粘贴路径。'
      };
    }
    return {
      supported: true, canceled: true, path: '', reason: 'error', durationMs,
      message: rest || ('系统对话框未能打开（PowerShell 退出码 ' + exitCode + '）')
    };
  } catch (e) {
    return {
      supported: true, canceled: true, path: '', reason: 'error',
      message: String((e && e.message) || e), durationMs: Date.now() - t0
    };
  } finally {
    try { fs.unlinkSync(outFile); } catch (e) { }
  }
}

/** macOS：osascript choose folder，结果走 stdout */
async function pickWithOsascript(o) {
  const t0 = Date.now();
  const timeoutMs = clampInt(o.timeoutMs, 1000, 3600000, 300000);
  const script = buildOsascript({ title: o.title, defaultPath: resolveInitDir(o.defaultPath) });
  let timedOut = false;
  let out = '';
  let errOut = '';

  try {
    const child = cp.spawn('/usr/bin/osascript', ['-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
    if (child.stdout) { child.stdout.setEncoding('utf8'); child.stdout.on('data', (d) => { out += d; }); }
    if (child.stderr) { child.stderr.setEncoding('utf8'); child.stderr.on('data', (d) => { errOut += d; }); }

    const killer = setTimeout(() => { timedOut = true; killTree(child.pid); }, timeoutMs);
    const exitCode = await new Promise((resolve) => {
      child.on('error', () => resolve(-1));
      child.on('close', (code) => resolve(code === null ? -1 : code));
    });
    clearTimeout(killer);

    const durationMs = Date.now() - t0;
    if (timedOut) {
      return {
        supported: true, canceled: true, path: '', reason: 'timeout', durationMs,
        message: '等待选择超时（' + Math.round(timeoutMs / 1000) + ' 秒），已关闭选择窗口。'
      };
    }
    const picked = normPosixPath(out);
    if (exitCode === 0 && picked) {
      return { supported: true, canceled: false, path: picked, reason: 'ok', message: '', durationMs };
    }
    // 用户点取消/Esc：osascript 以退出码 1 结束，stderr 写着 User canceled. (-128)
    if (/user canceled|\(-128\)/i.test(errOut)) {
      return { supported: true, canceled: true, path: '', reason: 'canceled', message: '', durationMs };
    }
    if (exitCode === -1 && !errOut) {
      // spawn 都没成功（osascript 不存在 / 无 GUI 会话），原因要如实转给前端
      return {
        supported: false, canceled: false, path: '', reason: 'no-interactive', durationMs,
        message: '当前会话唤不起系统文件夹选择窗口（可能没有登录图形界面），请手动粘贴路径。'
      };
    }
    return {
      supported: true, canceled: true, path: '', reason: 'error', durationMs,
      message: (errOut.trim() || out.trim() || ('osascript 退出码 ' + exitCode))
    };
  } catch (e) {
    return {
      supported: true, canceled: true, path: '', reason: 'error',
      message: String((e && e.message) || e), durationMs: Date.now() - t0
    };
  }
}

/** Linux：zenity / kdialog，结果走 stdout */
async function pickWithLinuxHelper(o) {
  const t0 = Date.now();
  const timeoutMs = clampInt(o.timeoutMs, 1000, 3600000, 300000);
  const cmdSpec = buildLinuxCmd({ title: o.title, defaultPath: resolveInitDir(o.defaultPath) });
  if (!cmdSpec) {
    return {
      supported: false, canceled: false, path: '', reason: 'platform', durationMs: 0,
      message: '当前系统未找到 zenity 或 kdialog，无法由服务端唤起系统文件夹选择器（可安装 zenity，或手动粘贴路径）。'
    };
  }
  let timedOut = false;
  let out = '';
  let errOut = '';

  try {
    const child = cp.spawn(cmdSpec.cmd, cmdSpec.args, { stdio: ['ignore', 'pipe', 'pipe'] });
    if (child.stdout) { child.stdout.setEncoding('utf8'); child.stdout.on('data', (d) => { out += d; }); }
    if (child.stderr) { child.stderr.setEncoding('utf8'); child.stderr.on('data', (d) => { errOut += d; }); }

    const killer = setTimeout(() => { timedOut = true; killTree(child.pid); }, timeoutMs);
    const exitCode = await new Promise((resolve) => {
      child.on('error', () => resolve(-1));
      child.on('close', (code) => resolve(code === null ? -1 : code));
    });
    clearTimeout(killer);

    const durationMs = Date.now() - t0;
    if (timedOut) {
      return {
        supported: true, canceled: true, path: '', reason: 'timeout', durationMs,
        message: '等待选择超时（' + Math.round(timeoutMs / 1000) + ' 秒），已关闭选择窗口。'
      };
    }
    const picked = normPosixPath(out);
    if (exitCode === 0 && picked) {
      return { supported: true, canceled: false, path: picked, reason: 'ok', message: '', durationMs };
    }
    // 取消：非 0 退出且没有任何输出、也没有 stderr（打不开 display 之类会写 stderr → 走 error 分支）
    if (!picked && !errOut.trim()) {
      return { supported: true, canceled: true, path: '', reason: 'canceled', message: '', durationMs };
    }
    return {
      supported: true, canceled: true, path: '', reason: 'error', durationMs,
      message: (errOut.trim() || out.trim() || (cmdSpec.cmd + ' 退出码 ' + exitCode))
    };
  } catch (e) {
    return {
      supported: true, canceled: true, path: '', reason: 'error',
      message: String((e && e.message) || e), durationMs: Date.now() - t0
    };
  }
}

// ---------------- 主函数 ----------------

/**
 * 弹一次系统文件夹选择器。
 * 永不抛异常 —— 一切异常都转成 { canceled/reason/message } 的结构，方便前端统一处理。
 *
 * @param {{title?:string, defaultPath?:string, timeoutMs?:number}} [opts]
 * @returns {Promise<{supported:boolean,canceled:boolean,path:string,reason:string,message:string,durationMs:number,fake?:boolean}>}
 */
async function pickFolder(opts) {
  const o = opts || {};
  const sup = isSupported();
  if (!sup.ok) {
    return { supported: false, canceled: false, path: '', reason: sup.reason, message: sup.message, durationMs: 0 };
  }

  // 测试通道：设了 PM_PICKER_FAKE 就直接返回它，不真弹窗口。
  // 这是唯一能让「弹窗 → 回填 → 导入」这条链路被自动化验证的办法。
  // 与平台无关（isSupported 已让桩模式在任何平台都报 ok）。
  const fake = process.env.PM_PICKER_FAKE;
  if (fake) {
    const canceled = fake === '__CANCEL__';
    return {
      supported: true, canceled, path: canceled ? '' : fake,
      reason: canceled ? 'canceled' : 'fake', message: '', durationMs: 0, fake: true
    };
  }

  if (inFlight) {
    return {
      supported: true, canceled: true, path: '', reason: 'busy',
      message: '已经有一个选择窗口在等待操作，请先在屏幕上完成它。', durationMs: 0
    };
  }
  inFlight = true;
  try {
    const platform = process.platform;
    if (platform === 'win32') return await pickWithPowerShell(o);
    if (platform === 'darwin') return await pickWithOsascript(o);
    if (platform === 'linux') return await pickWithLinuxHelper(o);
    return {
      supported: false, canceled: false, path: '', reason: 'platform', durationMs: 0,
      message: '当前系统（' + platform + '）暂不支持由服务端唤起系统文件夹选择器，请手动粘贴路径。'
    };
  } finally {
    inFlight = false;
  }
}

module.exports = {
  pickFolder,
  isSupported,
  evaluateSupport,
  isLoopback,
  // 暴露给测试与排查用
  _internals: {
    buildScript, buildOsascript, buildLinuxCmd, psQuote, asQuote, normPosixPath,
    findLinuxHelper, resolveInitDir, clampInt, killTree, resolvePsExe,
    resetInFlight: () => { inFlight = false; }
  }
};
