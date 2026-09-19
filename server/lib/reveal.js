'use strict';
/**
 * server/lib/reveal.js —— 用系统文件管理器打开一个目录
 *
 * 为什么需要它：
 *   浏览器页面拿不到本机文件系统的操作能力，「打开 data 目录」这种请求只能由
 *   跑在用户电脑上的服务代劳。桌面版有 Electron 的 shell.openPath，浏览器/LAN 访问
 *   没有这条通道，于是走本机服务。
 *
 * 安全边界（与 folderPicker.js 同一套，路由层必须一起遵守）：
 *   1. **只对本机 loopback 请求开放**。否则局域网里任何人点一下，
 *      机主屏幕上就会弹出一个资源管理器窗口。
 *   2. **只接受服务自己解析出的路径**，绝不接受来自请求体的路径 ——
 *      否则等于给外部开了一个「任意目录打开器」。
 *   3. 测试通道 `PM_REVEAL_FAKE`：设了它只回报不真开，
 *      否则跑一次接口测试会在用户屏幕上刷出一堆窗口（folderPicker 踩过同款坑）。
 *
 * 实现要点：
 *   - spawn 用 **argv 数组**、不拼 shell 字符串，路径里的空格/中文/引号都不会被解释；
 *   - detached + stdio:'ignore' + unref：不阻塞服务，也不留悬挂的子进程句柄；
 *   - explorer.exe 无论成功失败都返回退出码 1，所以**不看退出码**，只看 spawn 是否抛错。
 */

const cp = require('child_process');

/** 当前平台有没有可用的文件管理器命令 */
function isSupported() {
  if (process.env.PM_REVEAL_FAKE) return { ok: true, reason: 'ok', message: '', fake: true };
  if (process.platform === 'win32') return { ok: true, reason: 'ok', message: '', fake: false };
  if (process.platform === 'darwin') return { ok: true, reason: 'ok', message: '', fake: false };
  if (process.platform === 'linux') return { ok: true, reason: 'ok', message: '', fake: false };
  return { ok: false, reason: 'platform', message: '当前系统不支持自动打开目录，请手动打开数据目录', fake: false };
}

/**
 * 用系统文件管理器打开 dir
 * @param {string} dir 绝对路径（调用方负责只传服务自己解析出的路径）
 * @returns {{ok:boolean, opened?:boolean, fake?:boolean, path?:string, reason?:string, message?:string}}
 */
function revealFolder(dir) {
  const p = String(dir || '');
  if (!p) return { ok: false, reason: 'no-path', message: '没有可打开的目录' };

  // 测试通道：只回报，不真的弹窗口
  if (process.env.PM_REVEAL_FAKE) return { ok: true, opened: true, fake: true, path: p };

  const sup = isSupported();
  if (!sup.ok) return { ok: false, reason: sup.reason, message: sup.message + '：' + p };

  const cmd = process.platform === 'win32' ? 'explorer'
    : (process.platform === 'darwin' ? 'open' : 'xdg-open');
  try {
    const child = cp.spawn(cmd, [p], { detached: true, stdio: 'ignore' });
    // 命令不存在 / 权限不足：spawn 的失败是异步事件，必须挂 error 才不会被当成未捕获异常
    child.on('error', () => { });
    child.unref();
  } catch (e) {
    return { ok: false, reason: 'spawn-failed', message: String((e && e.message) || e) };
  }
  return { ok: true, opened: true, fake: false, path: p };
}

module.exports = { revealFolder, isSupported };
