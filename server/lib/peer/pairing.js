/**
 * pairing.js —— 6 位配对码 / x25519 ECDH / HKDF PSK / 指纹 / proof（契约 §3）
 *
 * 配对流程（契约 §4/§5）：
 *   1. host 调 startPairing()：newCode() 生成 6 位码，newEphemeralKeyPair() 生成临时 x25519 密钥；
 *   2. joiner 用 address+code 调 joinPairing：同样生成临时密钥，把自己的 ephPub 发给 host；
 *   3. 双方用「自己的私钥 + 对方 ephPub + 配对码 + 双方 nodeId」各自本地算出同一个 PSK，
 *      PSK 本身不传输；host 在响应里带 proof，joiner 用本地 PSK 验 proof → 确认 code 正确；
 *   4. joiner 再发 pair/confirm（用 PSK 派生的 HMAC）→ host 验通过才写 peers.json。
 *
 * 安全边界：
 *   - 配对码只有 6 位数字，真正的强度来自「局域网内 5 分钟 TTL + 限速」与 ECDH：
 *     即使 code 被猜中，没有中间人同时在线做 ECDH 也拿不到 PSK（无 TLS，不做身份认证）；
 *   - 私钥/PSK 绝不写日志、不进网络响应；fingerprint 只暴露 sha256(PSK) 前 16 位，
 *     供双端人工比对"配对是否被中间人劫持"。
 *
 * 零第三方依赖（Node 22+ 自带 x25519 / HKDF / HMAC）。
 */

const crypto = require('crypto');

/** ECDH 公钥编码：SPKI/DER/base64（契约 §3） */
const PUB_KEY_FORMAT = { type: 'spki', format: 'der' };

/** PSK 固定 32 字节；HKDF info 前缀带协议版本，便于以后升级 */
const PSK_BYTES = 32;
const HKDF_INFO_PREFIX = 'pm-peer-v1:';

/** 6 位数字配对码（含前导 0） */
const CODE_RE = /^[0-9]{6}$/;

/** 生成 6 位数字配对码：crypto.randomInt 是 CSPRNG，不能用 Math.random */
function newCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

/**
 * 生成一次性 x25519 密钥对。
 * @returns {{publicKeyB64:string, privateKey:import('crypto').KeyObject}}
 */
function newEphemeralKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  return {
    publicKeyB64: publicKey.export(PUB_KEY_FORMAT).toString('base64'),
    privateKey
  };
}

/** base64 公钥 → KeyObject；非法输入抛错（由配对入口捕获并返回参数错误） */
function importPublicKey(publicKeyB64) {
  const raw = Buffer.from(String(publicKeyB64 || ''), 'base64');
  if (!raw.length) throw new Error('对端 ECDH 公钥为空');
  return crypto.createPublicKey({ key: raw, format: 'der', type: 'spki' });
}

/**
 * 双端各自推导 PSK（契约 §3 公式）：
 *   shared = x25519(privateKey, remotePub)
 *   psk    = HKDF-SHA256(ikm=shared, salt=code, info='pm-peer-v1:'+sort(nodeA,nodeB).join(':'), len=32)
 *
 * 参数顺序无关：nodeA/nodeB 先排序，双方传入相反顺序也得到同一 PSK。
 *
 * @param {import('crypto').KeyObject} privateKey 本机临时私钥
 * @param {string} remotePubB64 对端临时公钥（SPKI/DER/base64）
 * @param {string} code 6 位配对码
 * @param {string} nodeA 任一方 nodeId
 * @param {string} nodeB 另一方 nodeId
 * @returns {Buffer} 32 字节 PSK
 */
function computePsk(privateKey, remotePubB64, code, nodeA, nodeB) {
  if (!privateKey || typeof privateKey !== 'object') throw new Error('缺少本机 ECDH 私钥');
  const c = String(code === undefined || code === null ? '' : code).trim();
  if (!CODE_RE.test(c)) throw new Error('配对码必须是 6 位数字');
  const a = String(nodeA || '');
  const b = String(nodeB || '');
  if (!a || !b) throw new Error('推导 PSK 需要双方 nodeId');

  const shared = crypto.diffieHellman({ privateKey, publicKey: importPublicKey(remotePubB64) });
  const nodes = [a, b].sort();
  const info = Buffer.from(HKDF_INFO_PREFIX + nodes.join(':'), 'utf8');
  const okm = crypto.hkdfSync('sha256', shared, Buffer.from(c, 'utf8'), info, PSK_BYTES);
  return Buffer.from(okm);
}

/** 指纹：sha256(PSK) hex 前 16 位，供双端人工比对（不泄露 PSK） */
function fingerprint(psk) {
  const buf = Buffer.isBuffer(psk) ? psk : Buffer.from(String(psk || ''), 'base64');
  if (!buf.length) throw new Error('fingerprint 需要非空 PSK');
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
}

/**
 * 生成 proof：HMAC-SHA256(PSK, label)。
 * label 由配对流程双方约定（如 'pair.begin' / 'pair.confirm'），
 * 双端必须传入完全相同的字符串；用不同 label 做域隔离，防止一处 proof 被挪作他用。
 */
function makeProof(psk, label) {
  const key = Buffer.isBuffer(psk) ? psk : Buffer.from(String(psk || ''), 'base64');
  if (!key.length) throw new Error('makeProof 需要非空 PSK');
  return crypto.createHmac('sha256', key).update(String(label === undefined ? '' : label), 'utf8').digest('hex');
}

/** 校验 proof（常量时间比较；格式非法/长度不符直接 false，不抛错） */
function verifyProof(psk, label, proof) {
  try {
    const expected = makeProof(psk, label);
    const got = String(proof || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(got)) return false;
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(got, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch (e) {
    return false;
  }
}

module.exports = {
  newCode,
  newEphemeralKeyPair,
  computePsk,
  fingerprint,
  makeProof,
  verifyProof
};
