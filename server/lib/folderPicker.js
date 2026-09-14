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
 * 安全边界（重要，路由层必须一起遵守）：
 *   1. 只对本机 loopback 请求开放。否则局域网里任何人点一下，
 *      都会在机主屏幕上弹出一个窗口 —— 那是骚扰，也可能是钓鱼的起手式。
 *   2. 只弹「选择目录」，不接受任何自由文本命令、不接受命令行参数拼接。
 *   3. 无交互桌面（Windows 服务 / 无 GUI 会话）时立即返回 supported:false，
 *      绝不挂住一个永远不会有人点的模态窗口。
 *   4. 同一时刻只允许一个选择器在弹，第二次调用直接返回 busy。
 *
 * 实现要点（每条都是踩出来的，改动前先读）：
 *   - **必须用异步 spawn**：同步 spawnSync 会冻结 Node 事件循环，把「跑在同一
 *     进程里的服务」一起冻死 → 浏览器请求全超时，日志里一句异常都没有。
 *   - **结果走文件，不走 stdout**：本机实测 PowerShell 的 stdout 经常收不到
 *     （编码 / 管道 / 宿主差异）。写临时文件再读，稳定。
 *   - **脚本用 -EncodedCommand 传**：脚本里有换行、引号、中文、反引号，
 *     走命令行参数会被各层 shell 来回转义。Base64(UTF-16LE) 一次到位。
 *   - **-STA 必须加**：Windows Forms 的模态对话框需要单线程单元。
 *   - **超时按进程树杀**：child.kill 只杀外壳，PowerShell 的子进程会继续
 *     持有句柄 → close 事件永不触发 → 请求永远挂着。
 *   - **写文件用 .NET 的 UTF8Encoding($false)**：Windows PowerShell 5.1 的
 *     `-Encoding UTF8` 会带 BOM，读回来第一行就多个 \uFEFF。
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
 * @param {{platform?:string, disabledByEnv?:boolean}} env
 * @returns {{ok:boolean, reason:string, message:string}}
 *   reason: 'ok' | 'platform' | 'disabled'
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
  if (platform !== 'win32') {
    return {
      ok: false, reason: 'platform',
      message: '当前系统（' + platform + '）暂不支持由服务端唤起系统文件夹选择器，请手动粘贴路径。'
    };
  }
  return { ok: true, reason: 'ok', message: '' };
}

function isSupported() {
  return evaluateSupport({
    platform: process.platform,
    disabledByEnv: process.env.PM_NO_NATIVE_PICKER === '1'
  });
}

// ---------------- PowerShell 脚本 ----------------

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

  const t0 = Date.now();
  const outFile = path.join(os.tmpdir(),
    'pm-pick-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.txt');
  const timeoutMs = clampInt(o.timeoutMs, 1000, 3600000, 300000);
  let timedOut = false;

  try {
    const script = buildScript({ outFile, title: o.title, defaultPath: o.defaultPath });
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
    inFlight = false;
    try { fs.unlinkSync(outFile); } catch (e) { }
  }
}

module.exports = {
  pickFolder,
  isSupported,
  evaluateSupport,
  isLoopback,
  // 暴露给测试与排查用
  _internals: { buildScript, psQuote, clampInt, killTree, resolvePsExe, resetInFlight: () => { inFlight = false; } }
};
