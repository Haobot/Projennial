/**
 * paths.js —— 身份 / 配对文件与 peer 数据目录（LAN Peer MVP，契约 §3）
 *
 * 职责：
 *  1. 解析身份文件（PM_IDENTITY_FILE 或 ~/.projectmonitor/identity.json）与
 *     配对文件（PM_PEERS_FILE 或 ~/.projectmonitor/peers.json）；
 *  2. 首次启动自动生成 nodeId（nd_ + 16hex），文件损坏时自愈重建；
 *  3. 所有 JSON 写盘走「临时文件 → fsync → 原子 rename」且权限 0600，
 *     避免掉电/被杀进程留下半截文件，也避免同机其他用户读到配对 PSK。
 *
 * 实现说明：契约里的 ensureIdentity(name?) 等函数额外接受可选末位 file 参数，
 * 用于 PeerLink 构造参数（identityFile/peersFile）注入；不传则走 env/默认路径。
 * 可选参数只做加法，不改变契约定义的默认行为。
 *
 * 零第三方依赖。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { nowStr } = require('../util');

/** nodeId 规范：nd_ + 16 位小写 hex（契约 §2） */
const NODE_ID_RE = /^nd_[0-9a-f]{16}$/;

/** 目录名安全：nodeId/peerId 会拼进路径，必须挡住 ../ 与分隔符 */
const SAFE_PEER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const FILE_MODE = 0o600;

/**
 * ProjectMonitor 用户主目录（身份/配对文件的默认父目录）。
 * 允许 PM_HOME 覆盖（测试/多实例隔离用），默认 ~/.projectmonitor。
 */
function homeDir() {
  const override = String(process.env.PM_HOME || '').trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), '.projectmonitor');
}

/** 身份文件路径：PM_IDENTITY_FILE 优先，否则 <homeDir>/identity.json */
function identityFile() {
  const env = String(process.env.PM_IDENTITY_FILE || '').trim();
  return env ? path.resolve(env) : path.join(homeDir(), 'identity.json');
}

/** 配对文件路径：PM_PEERS_FILE 优先，否则 <homeDir>/peers.json */
function peersFile() {
  const env = String(process.env.PM_PEERS_FILE || '').trim();
  return env ? path.resolve(env) : path.join(homeDir(), 'peers.json');
}

/**
 * 读 JSON 文件；不存在/损坏/不可读时返回 def，绝不抛错。
 * 损坏时往 stderr 打一行 [peer] 警告（不写日志文件：本模块拿不到注入的 log()，
 * 且此时通常还没有 app 日志设施；上层致命错误会另行记录）。
 */
function readJsonFile(file, def) {
  const target = String(file || '');
  if (!target) return def;
  let text = '';
  try {
    text = fs.readFileSync(target, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return def;
    console.error('[peer] 读取 ' + target + ' 失败：' + String((e && e.message) || e) + '，按默认值处理');
    return def;
  }
  try {
    const obj = JSON.parse(text);
    return obj === undefined || obj === null ? def : obj;
  } catch (e) {
    console.error('[peer] ' + target + ' 内容损坏（' + String((e && e.message) || e) + '），按默认值处理（下次写入会自动重建）');
    return def;
  }
}

/**
 * 原子写 JSON：同目录临时文件 → 写 → fsync → chmod 0600 → rename。
 * rename 在同一文件系统内是原子的：读者要么看到旧文件，要么看到完整新文件。
 */
function writeJsonAtomic(file, obj) {
  const target = String(file || '');
  if (!target) throw new Error('writeJsonAtomic 需要文件路径');
  const dir = path.dirname(target);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* 已存在/无权限：交给下面的写操作报错 */ }

  const json = JSON.stringify(obj, null, 2) + '\n';
  const tmp = target + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'w', FILE_MODE);
    fs.writeFileSync(fd, json, 'utf8');
    try { fs.fchmodSync(fd, FILE_MODE); } catch (e) { /* Windows 无 POSIX 权限，忽略 */ }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, target);
  } catch (e) {
    if (fd !== null) { try { fs.closeSync(fd); } catch (e2) { } }
    try { fs.unlinkSync(tmp); } catch (e2) { }
    throw e;
  }
  // 目录项也落盘（best-effort；部分平台不允许以文件方式打开目录，失败忽略）
  try {
    const dfd = fs.openSync(dir, 'r');
    try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
  } catch (e) { }
}

function isValidIdentity(o) {
  return !!o && typeof o === 'object' && !Array.isArray(o) &&
    o.v === 1 &&
    typeof o.nodeId === 'string' && NODE_ID_RE.test(o.nodeId) &&
    typeof o.name === 'string' &&
    typeof o.platform === 'string';
}

/**
 * 读身份文件；不存在或内容不合法返回 null（下次 ensureIdentity 会重建）。
 * @param {string} [file] 覆盖 identityFile()
 */
function readIdentity(file) {
  const target = file || identityFile();
  const obj = readJsonFile(target, null);
  if (!obj) return null;
  if (!isValidIdentity(obj)) {
    console.error('[peer] 身份文件结构不合法，将在下次 ensureIdentity 时重建：' + target);
    return null;
  }
  return obj;
}

/**
 * 确保身份存在：合法则复用，否则生成并原子写入。
 * name 显式传入且与现有值不同时更新（对应设置页改显示名）。
 *
 * @param {string} [name] 显示名；缺省 os.hostname()
 * @param {string} [file] 覆盖 identityFile()
 * @returns {{v:1,nodeId:string,name:string,platform:string,createdAt:string}}
 */
function ensureIdentity(name, file) {
  const target = file || identityFile();
  const existing = readIdentity(target);
  const nextName = name === undefined || name === null ? '' : String(name).trim();
  if (existing) {
    if (nextName && nextName !== existing.name) {
      const updated = Object.assign({}, existing, { name: nextName });
      writeJsonAtomic(target, updated);
      return updated;
    }
    return existing;
  }
  const identity = {
    v: 1,
    nodeId: 'nd_' + crypto.randomBytes(8).toString('hex'),
    name: nextName || String(os.hostname() || '').trim() || 'unknown',
    platform: process.platform,
    createdAt: nowStr()
  };
  writeJsonAtomic(target, identity);
  return identity;
}

/** 规范化单个 peer 记录：补齐契约 §3 的默认字段，未知扩展字段原样保留 */
function normalizePeer(p) {
  // 对象展开而非 Object.assign：JSON 里的 __proto__ 会作为普通数据属性复制，不会改写原型链
  const out = { ...p };
  out.nodeId = String(p.nodeId);
  out.name = typeof p.name === 'string' ? p.name : '';
  out.platform = typeof p.platform === 'string' ? p.platform : '';
  out.urls = Array.isArray(p.urls) ? p.urls.filter(u => typeof u === 'string') : [];
  out.secret = typeof p.secret === 'string' ? p.secret : '';
  out.fingerprint = typeof p.fingerprint === 'string' ? p.fingerprint : '';
  out.pairedAt = typeof p.pairedAt === 'string' ? p.pairedAt : '';
  out.lastOkAt = typeof p.lastOkAt === 'string' ? p.lastOkAt : '';
  out.protocol = Number.isInteger(p.protocol) ? p.protocol : 1;
  return out;
}

/**
 * 读配对列表；文件缺失/损坏/结构异常一律返回空列表（自愈由下一次写完成）。
 * @param {string} [file] 覆盖 peersFile()
 * @returns {{v:1, peers:object[]}}
 */
function readPeers(file) {
  const target = file || peersFile();
  const obj = readJsonFile(target, null);
  if (!obj) return { v: 1, peers: [] };
  if (typeof obj !== 'object' || Array.isArray(obj) || !Array.isArray(obj.peers)) {
    console.error('[peer] 配对文件结构异常，按空列表处理：' + target);
    return { v: 1, peers: [] };
  }
  const byId = new Map();
  for (const p of obj.peers) {
    if (!p || typeof p !== 'object' || typeof p.nodeId !== 'string' || !p.nodeId) continue;
    // 重复 nodeId 以最后一条为准（JSON 追加/手工编辑都可能产生重复）
    byId.set(p.nodeId, normalizePeer(p));
  }
  return { v: 1, peers: Array.from(byId.values()) };
}

/**
 * 整表写配对列表（原子写 + 0600）。
 * @param {{v?:number, peers:object[]}} obj
 * @param {string} [file] 覆盖 peersFile()
 */
function writePeers(obj, file) {
  const target = file || peersFile();
  const list = obj && Array.isArray(obj.peers) ? obj.peers : [];
  const peers = list
    .filter(p => p && typeof p === 'object' && typeof p.nodeId === 'string' && p.nodeId)
    .map(normalizePeer);
  const out = { v: 1, peers };
  writeJsonAtomic(target, out);
  return out;
}

/** @returns {object|null} 按 nodeId 查 peer */
function findPeer(nodeId, file) {
  const id = String(nodeId || '');
  if (!id) return null;
  const list = readPeers(file).peers;
  for (const p of list) if (p.nodeId === id) return p;
  return null;
}

/** 新增或更新一个 peer（按 nodeId），返回写入后的记录 */
function upsertPeer(peer, file) {
  if (!peer || typeof peer !== 'object' || typeof peer.nodeId !== 'string' || !peer.nodeId) {
    throw new Error('upsertPeer 需要带 nodeId 的 peer 对象');
  }
  const data = readPeers(file);
  const record = normalizePeer(peer);
  const idx = data.peers.findIndex(p => p.nodeId === record.nodeId);
  if (idx >= 0) data.peers[idx] = record; else data.peers.push(record);
  writePeers(data, file);
  return record;
}

/** 删除 peer；返回是否真的删掉了（文件缺失/不存在均 false） */
function removePeer(nodeId, file) {
  const id = String(nodeId || '');
  if (!id) return false;
  const data = readPeers(file);
  const next = data.peers.filter(p => p.nodeId !== id);
  if (next.length === data.peers.length) return false;
  writePeers({ v: 1, peers: next }, file);
  return true;
}

/**
 * 单个 peer 的事件目录：<baseDir>/peer/<peerId>/
 * peerId 直接当目录名，必须先过安全检查，禁止 ../ 之类越界。
 */
function peerDataDir(baseDir, peerId) {
  const base = String(baseDir || '').trim();
  if (!base) throw new Error('peerDataDir 需要 baseDir');
  const id = String(peerId || '');
  if (!SAFE_PEER_ID_RE.test(id)) throw new Error('非法 peerId（只允许字母数字下划线横线）：' + id);
  return path.join(path.resolve(base), 'peer', id);
}

module.exports = {
  NODE_ID_RE,
  homeDir,
  identityFile,
  peersFile,
  ensureIdentity,
  readIdentity,
  readPeers,
  writePeers,
  findPeer,
  upsertPeer,
  removePeer,
  peerDataDir,
  readJsonFile,
  writeJsonAtomic
};
