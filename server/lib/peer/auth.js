/**
 * auth.js —— 跨机请求的 HMAC 签名 / 校验（LAN Peer MVP，契约 §3）
 *
 * 设计要点：
 *  1. 方向子密钥：双方共享同一个 PSK（配对时推导，不传输），但用 HKDF 按
 *     "from->to" 方向派生两把不同的 HMAC key。这样 A→B 的签名在 B→A 方向
 *     无效，抓包重放/反射攻击不能拿对方的签名冒充自己。
 *  2. 签名覆盖方法、路径+查询串、发送方、时间戳、nonce、请求体哈希；
 *     用 crypto.timingSafeEqual 比较，避免逐字节比较的时序侧信道。
 *  3. 时间窗默认 5 分钟（容忍两端时钟偏差），nonce 缓存窗口与之一致；
 *     本模块不做网络 IO，纯函数 + 两个小状态容器，便于单测。
 *
 * canonical = METHOD + LF + pathWithQuery + LF + fromNodeId + LF + ts + LF + nonce + LF + sha256hex(bodyBuf)
 *
 * 零第三方依赖。
 */

const crypto = require('crypto');

/** HKDF 固定 salt：协议版本隔离，以后换协议只需改这里 */
const HKDF_SALT = Buffer.from('pm-peer-v1', 'utf8');

/** 默认时间窗 5 分钟（契约 §3） */
const DEFAULT_WINDOW_MS = 5 * 60 * 1000;

/** nonce 格式：8~128 位 URL 安全字符（调用方一般用 24 位 hex） */
const NONCE_RE = /^[A-Za-z0-9_-]{8,128}$/;

/** HMAC-SHA256 hex 固定 64 位 */
const SIG_RE = /^[0-9a-f]{64}$/;

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** 把请求体统一成 Buffer：undefined/null → 空体；string → utf8；Buffer 原样 */
function toBodyBuf(bodyBuf) {
  if (bodyBuf === undefined || bodyBuf === null) return Buffer.alloc(0);
  if (Buffer.isBuffer(bodyBuf)) return bodyBuf;
  if (bodyBuf instanceof Uint8Array) return Buffer.from(bodyBuf);
  return Buffer.from(String(bodyBuf), 'utf8');
}

/**
 * 由共享 PSK 派生出方向子密钥。
 * @param {string} secretB64 配对时得到的 PSK（base64）
 * @param {string} fromNodeId 发送方 nodeId
 * @param {string} toNodeId   接收方 nodeId
 * @returns {Buffer} 32 字节 HMAC key
 */
function deriveKey(secretB64, fromNodeId, toNodeId) {
  const secret = Buffer.from(String(secretB64 || ''), 'base64');
  if (!secret.length) throw new Error('peer secret 为空或不是合法 base64');
  if (!fromNodeId || !toNodeId) throw new Error('派生方向子密钥需要 fromNodeId 与 toNodeId');
  const info = Buffer.from(String(fromNodeId) + '->' + String(toNodeId), 'utf8');
  const okm = crypto.hkdfSync('sha256', secret, HKDF_SALT, info, 32);
  return Buffer.from(okm);
}

/**
 * 生成待签名规范串（契约 §3 逐字节定义，改动即破坏兼容）。
 * @param {object} o {method, pathWithQuery, fromNodeId, ts, nonce, bodyBuf}
 * @returns {string}
 */
function canonicalString(o = {}) {
  const src = o || {};
  const method = String(src.method || '').toUpperCase();
  return [
    method,
    String(src.pathWithQuery || ''),
    String(src.fromNodeId || ''),
    String(src.ts === undefined || src.ts === null ? '' : src.ts),
    String(src.nonce || ''),
    sha256Hex(toBodyBuf(src.bodyBuf))
  ].join('\n');
}

/** HMAC-SHA256(key, canonical) → hex；key 可为 Buffer 或 utf8 字符串 */
function sign(key, canonical) {
  const k = Buffer.isBuffer(key) ? key : Buffer.from(String(key || ''), 'utf8');
  return crypto.createHmac('sha256', k).update(String(canonical || ''), 'utf8').digest('hex');
}

/** 常量时间比较两个 hex 串（长度/编码非法一律 false，不抛错） */
function timingSafeEqualHex(a, b) {
  const x = String(a || '').toLowerCase();
  const y = String(b || '').toLowerCase();
  if (!SIG_RE.test(x) || !SIG_RE.test(y)) return false;
  const ba = Buffer.from(x, 'hex');
  const bb = Buffer.from(y, 'hex');
  if (ba.length !== bb.length) return false;
  try {
    return crypto.timingSafeEqual(ba, bb);
  } catch (e) {
    return false;
  }
}

/**
 * 计算本机发出请求的签名。
 * ts/nonce 建议由调用方生成并原样放进请求（本函数只在缺省时补默认值，
 * 但补出来的值调用方拿不到，会导致对端验签失败 —— 所以正式调用请显式传）。
 *
 * @param {string} secretB64 共享 PSK（base64）
 * @param {object} opts {method, pathWithQuery, fromNodeId, toNodeId, ts?, nonce?, bodyBuf?}
 * @returns {string} HMAC-SHA256 hex
 */
function signRequest(secretB64, opts = {}) {
  const o = opts || {};
  const ts = o.ts === undefined || o.ts === null ? Date.now() : Number(o.ts);
  const nonce = o.nonce ? String(o.nonce) : crypto.randomBytes(12).toString('hex');
  const key = deriveKey(secretB64, o.fromNodeId, o.toNodeId);
  return sign(key, canonicalString({
    method: o.method,
    pathWithQuery: o.pathWithQuery,
    fromNodeId: o.fromNodeId,
    ts,
    nonce,
    bodyBuf: o.bodyBuf
  }));
}

/**
 * 校验对端请求。
 *
 * @param {object} p
 * @param {string} p.secretB64  与对端共享的 PSK（base64）
 * @param {string} p.method
 * @param {string} p.pathWithQuery
 * @param {string} p.fromNodeId 对端 nodeId
 * @param {string} p.toNodeId   本机 nodeId（方向子密钥必需；契约参数列表漏写，已与 Lead/B 同步）
 * @param {number} p.ts         对端时间戳（毫秒）
 * @param {string} p.nonce
 * @param {string|Buffer} [p.bodyBuf] 原始请求体字节
 * @param {string} p.signature
 * @param {number} [p.now]      注入"当前时间"便于测试
 * @param {number} [p.windowMs] 时间窗，默认 5 分钟
 * @param {object} [p.nonceCache] createNonceCache() 的返回值；提供时签名通过后自动做防重放
 * @returns {{ok:boolean, code:string}} code: '' | E_AUTH | E_REPLAY | E_STALE_TS | E_BAD_NONCE
 */
function verifyRequest(p = {}) {
  const o = p || {};
  try {
    if (!o.secretB64 || !o.fromNodeId || !o.toNodeId) return { ok: false, code: 'E_AUTH' };
    if (typeof o.signature !== 'string' || !SIG_RE.test(o.signature.toLowerCase())) return { ok: false, code: 'E_AUTH' };

    const ts = Number(o.ts);
    if (!Number.isFinite(ts) || ts <= 0) return { ok: false, code: 'E_STALE_TS' };
    const now = Number.isFinite(Number(o.now)) && o.now !== undefined && o.now !== null ? Number(o.now) : Date.now();
    const windowMs = Number.isFinite(Number(o.windowMs)) ? Number(o.windowMs) : DEFAULT_WINDOW_MS;
    // 双向都限制：既防旧请求重放，也防对端时钟大幅超前
    if (Math.abs(now - ts) > windowMs) return { ok: false, code: 'E_STALE_TS' };

    const nonce = String(o.nonce || '');
    if (!NONCE_RE.test(nonce)) return { ok: false, code: 'E_BAD_NONCE' };

    const expected = signRequest(o.secretB64, {
      method: o.method,
      pathWithQuery: o.pathWithQuery,
      fromNodeId: o.fromNodeId,
      toNodeId: o.toNodeId,
      ts,
      nonce,
      bodyBuf: o.bodyBuf
    });
    if (!timingSafeEqualHex(expected, o.signature)) return { ok: false, code: 'E_AUTH' };

    // 签名通过后才消费 nonce：否则伪造请求可以用随机 nonce 把缓存打满（DoS）
    if (o.nonceCache && typeof o.nonceCache.check === 'function') {
      if (!o.nonceCache.check(o.fromNodeId, nonce, now)) return { ok: false, code: 'E_REPLAY' };
    }
    return { ok: true, code: '' };
  } catch (e) {
    return { ok: false, code: 'E_AUTH' };
  }
}

/**
 * nonce 防重放缓存（按 peerId 隔离）。
 * check(peerId, nonce, ts) 返回 true=首次出现可以放行，false=窗口内重复（重放）。
 * 过期项按时间窗清理；超过 max 条时淘汰最早插入的一条，内存占用有上界。
 */
function createNonceCache(opts = {}) {
  const o = opts || {};
  const windowMs = Math.max(1, Number(o.windowMs) || DEFAULT_WINDOW_MS);
  const max = Math.max(16, Math.floor(Number(o.max) || 10000));
  /** key -> 过期时间（ms） */
  const seen = new Map();
  let lastSweep = 0;

  function sweep(now) {
    for (const [k, exp] of seen) {
      if (exp <= now) seen.delete(k);
    }
    lastSweep = now;
  }

  return {
    check(peerId, nonce, ts) {
      const id = String(nonce || '');
      if (!id) return false;
      const now = Date.now();
      if (seen.size >= max || now - lastSweep > 30000) sweep(now);
      const key = String(peerId || '') + '\n' + id;
      const exp = seen.get(key);
      if (exp !== undefined && exp > now) return false;   // 窗口内重复 → 重放
      const t = Number(ts);
      seen.set(key, (Number.isFinite(t) && t > 0 ? t : now) + windowMs);
      if (seen.size > max) {
        const first = seen.keys().next();
        if (!first.done) seen.delete(first.value);
      }
      return true;
    },
    /** 当前缓存条数（排障/单测用） */
    get size() { return seen.size; }
  };
}

/**
 * 简单滑动窗口限速器（配对入口防 6 位码爆破）。
 * allow(key) 返回 true=放行并计数，false=本窗口内超限。
 */
function createRateLimiter(opts = {}) {
  const o = opts || {};
  const limit = Math.max(1, Math.floor(Number(o.limit) || 5));
  const windowMs = Math.max(1, Number(o.windowMs) || 60000);
  /** key -> 窗口内命中时间戳数组 */
  const hits = new Map();

  return {
    allow(key) {
      const k = String(key === undefined || key === null ? '' : key);
      const now = Date.now();
      let arr = hits.get(k);
      if (!arr) { arr = []; hits.set(k, arr); }
      let start = 0;
      while (start < arr.length && arr[start] <= now - windowMs) start++;
      if (start > 0) arr.splice(0, start);
      if (arr.length >= limit) return false;
      arr.push(now);
      // key 数量兜底：正常只有极少数来源 IP，异常大量 key 时淘汰最早插入的
      if (hits.size > 10000) {
        const first = hits.keys().next();
        if (!first.done) hits.delete(first.value);
      }
      return true;
    }
  };
}

module.exports = {
  DEFAULT_WINDOW_MS,
  deriveKey,
  canonicalString,
  sign,
  signRequest,
  verifyRequest,
  timingSafeEqualHex,
  createNonceCache,
  createRateLimiter
};
