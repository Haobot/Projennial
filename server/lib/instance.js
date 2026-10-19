/**
 * instance.js —— 实例发现文件（instance.json）
 *
 * 「独立实例 + 瘦插件」架构的地基（见 docs/07-ZCode插件与实例发现.md）：
 * ProjectMonitor 只由一个常驻实例（桌面版 / CLI）持有数据与写权，
 * 各开发工具的插件（ZCode、未来的其他宿主）通过这份文件发现它、连上它。
 *
 * 文件位置固定、与 baseDir 无关（发现方不可能知道对方的 baseDir）：
 *   ~/.projectmonitor/instance.json
 * 内容：{ pid, port, url, startedAt }，原子写入（tmp + rename）。
 *
 * 语义：
 *   - register：已有记录且 pid 仍存活 → 不覆盖（先到先得，保证发现方目标稳定，
 *     也顺带提示多实例并发写风险）；记录缺失 / pid 已死 / 文件损坏 → 覆盖写入（自愈）
 *   - unregister：只删自己的记录（pid 匹配才删），后启动的实例退出时不会误删别人
 *
 * 环境变量 PM_INSTANCE_FILE 覆盖路径 —— 仅供测试隔离使用，
 * 正式场景（桌面版 / CLI / ZCode 插件）必须用同一条默认路径才能互相发现。
 */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

/** 实例发现文件路径（每次现读环境变量，测试里 spawn 子进程前改 env 即可生效） */
function file() {
  return process.env.PM_INSTANCE_FILE
    || path.join(os.homedir(), '.projectmonitor', 'instance.json');
}

/** pid 是否存活。signal 0 只探测不发送；EPERM 说明进程存在但属于别人，也算活 */
function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { return !!(e && e.code === 'EPERM'); }
}

/**
 * 读取实例记录；文件不存在 / JSON 损坏 / 字段不合法 一律返回 null（视为无记录）。
 * 不在此处判断 pid 存活 —— 由调用方决定「记录存在但进程已死」时的语义。
 */
function read() {
  let raw;
  try { raw = fs.readFileSync(file(), 'utf8'); } catch (e) { return null; }
  let obj = null;
  try { obj = JSON.parse(raw); } catch (e) { return null; }
  if (!obj || typeof obj !== 'object'
    || !Number.isInteger(obj.pid) || obj.pid <= 0
    || !Number.isInteger(obj.port) || obj.port < 1 || obj.port > 65535) return null;
  return obj;
}

/**
 * 注册本实例。返回 { registered: true } 或 { registered: false, existing }。
 * 写入失败（如 home 只读）抛错 —— 由调用方决定降级方式，绝不能拖垮服务启动。
 */
function register(rec) {
  const cur = read();
  if (cur && cur.pid !== rec.pid && isPidAlive(cur.pid)) {
    return { registered: false, existing: cur };
  }
  const payload = {
    pid: rec.pid,
    port: rec.port,
    url: rec.url || ('http://127.0.0.1:' + rec.port),
    startedAt: new Date().toISOString()
  };
  const f = file();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n');
  fs.renameSync(tmp, f);
  return { registered: true };
}

/** 注销：只有文件里记录的是自己（pid 相同）才删除 */
function unregister(pid) {
  const cur = read();
  if (!cur || cur.pid !== pid) return false;
  try { fs.unlinkSync(file()); return true; } catch (e) { return false; }
}

module.exports = { file, isPidAlive, read, register, unregister };
