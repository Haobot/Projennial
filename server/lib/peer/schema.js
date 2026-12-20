/**
 * schema.js —— 跨机事件信封与校验（LAN Peer MVP，契约 §3）
 *
 * 事件是跨机协作唯一的通信单元：本文件里的字段名与校验规则就是双端线上协议。
 * 双端版本不一致时宁可拒收也不要静默兼容 —— 坏事件一旦进了 journal，
 * 重连补发会反复重传它，而接收端只能靠 validateEnvelope 在入口挡住。
 *
 * 零第三方依赖，仅使用 Node 内置模块。
 */

const crypto = require('crypto');
const { nowStr } = require('../util');

/** 单事件序列化上限（契约 §3：64KB）。超限事件直接拒收，避免单条撑爆同步响应 1MB 配额 */
const MAX_EVENT_BYTES = 65536;

/** note.payload.text 上限（字符数，契约 §3：32768） */
const NOTE_TEXT_MAX = 32768;

/** 合法事件类型白名单（MVP 四类跨机邮箱 + peer.env 环境信息） */
const KINDS = Object.freeze(['note', 'handoff.request', 'handoff.result', 'peer.revoke', 'peer.env']);

/** handoff.result.payload.status 白名单（与契约 §4 reply 接口一致） */
const HANDOFF_STATUSES = Object.freeze(['done', 'blocked', 'failed']);

const KIND_SET = new Set(KINDS);
const HANDOFF_STATUS_SET = new Set(HANDOFF_STATUSES);

/**
 * 事件 id 形如 evt_<base36(毫秒时间戳)>-<8hex>：
 * 前缀按时间有序（排障时 journal 顺序可读），随机后缀防同毫秒碰撞。
 */
const EVENT_ID_RE = /^evt_[0-9a-z]{1,16}-[0-9a-f]{8}$/;

/** 信封里的可选字符串字段（统一用 '' 表示缺省，便于 JSON 行稳定与旧版本兼容） */
const OPTIONAL_STRING_FIELDS = ['project_uid', 'goal_uid', 'task_uid', 'thread_id', 'reply_to'];

function newEventId() {
  return 'evt_' + Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
}

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * 构造一个符合信封规范的事件。
 * 字段缺省值刻意固定为 ''/0/{}（而不是 undefined）：JSON.stringify 后每一行字段齐全，
 * 对端/排障脚本不必到处判空。
 *
 * @param {object} o {from,to,seq,lamport,kind,payload,projectUid?,goalUid?,taskUid?,threadId?,replyTo?}
 * @returns {object} 事件信封
 */
function newEvent(o = {}) {
  const src = o || {};
  const payload = isPlainObject(src.payload) ? src.payload : {};
  return {
    v: 1,
    id: newEventId(),
    from: String(src.from || ''),
    to: String(src.to || ''),
    seq: Number(src.seq) || 0,
    lamport: Number.isFinite(Number(src.lamport)) ? Math.trunc(Number(src.lamport)) : 0,
    ts: nowStr(),
    kind: String(src.kind || ''),
    project_uid: String(src.projectUid || ''),
    goal_uid: String(src.goalUid || ''),
    task_uid: String(src.taskUid || ''),
    thread_id: String(src.threadId || ''),
    reply_to: String(src.replyTo || ''),
    payload
  };
}

/**
 * 事件序列化后的 UTF-8 字节数。
 * 循环引用等无法序列化的情况返回 Infinity（交给 validateEnvelope 统一报"超限/非法"），不抛错。
 */
function eventBytes(ev) {
  try {
    return Buffer.byteLength(JSON.stringify(ev), 'utf8');
  } catch (e) {
    return Infinity;
  }
}

function fail(error) {
  return { ok: false, error };
}

/** nodeId 只做宽松约束（非空、无空白/控制字符）；严格格式 nd_+16hex 由 paths 层保证 */
function isValidNodeRef(s) {
  return typeof s === 'string' && s.length > 0 && s.length <= 64 && !/[\s\x00-\x1f\x7f]/.test(s);
}

/**
 * 校验事件信封（接收端入口；也供本机发送前自检）。
 * 返回 {ok:true} 或 {ok:false,error}，error 是可直接展示给用户/写日志的中文说明。
 */
function validateEnvelope(ev) {
  if (!isPlainObject(ev)) return fail('事件必须是对象');
  if (ev.v !== 1) return fail('事件版本 v 必须为 1');
  if (typeof ev.id !== 'string' || !EVENT_ID_RE.test(ev.id)) return fail('事件 id 非法（应为 evt_<base36>-<8hex>）');
  if (!isValidNodeRef(ev.from) || !isValidNodeRef(ev.to)) return fail('from/to 必须是合法 nodeId');
  if (!Number.isInteger(ev.seq) || ev.seq <= 0) return fail('seq 必须是正整数');
  if (!Number.isInteger(ev.lamport) || ev.lamport < 0) return fail('lamport 必须是非负整数');
  if (typeof ev.ts !== 'string' || !ev.ts || ev.ts.length > 32) return fail('ts 必须是非空时间字符串');
  if (typeof ev.kind !== 'string' || !KIND_SET.has(ev.kind)) return fail('kind 不在白名单内：' + String(ev.kind || ''));
  for (const k of OPTIONAL_STRING_FIELDS) {
    const v = ev[k];
    // 兼容旧事件：字段可以不出现，但一旦出现必须是字符串（'' 合法）
    if (v === undefined || v === null) continue;
    if (typeof v !== 'string') return fail(k + ' 必须是字符串');
    if (v.length > 256) return fail(k + ' 过长');
  }
  if (!isPlainObject(ev.payload)) return fail('payload 必须是对象');

  // ---- 按类型做最小必要校验（只约束协议必需的字段，其余字段允许自由扩展）----
  if (ev.kind === 'note') {
    if (typeof ev.payload.text !== 'string') return fail('note.payload.text 必须是字符串');
    if (ev.payload.text.length > NOTE_TEXT_MAX) return fail('note.payload.text 超过 ' + NOTE_TEXT_MAX + ' 字符');
  } else if (ev.kind === 'handoff.request') {
    if (typeof ev.payload.title !== 'string' || !ev.payload.title.trim()) return fail('handoff.request 缺少 title');
    if (typeof ev.payload.instructions !== 'string') return fail('handoff.request 缺少 instructions');
  } else if (ev.kind === 'handoff.result') {
    if (!HANDOFF_STATUS_SET.has(ev.payload.status)) return fail('handoff.result.status 必须是 done/blocked/failed');
    if (typeof ev.payload.summary !== 'string') return fail('handoff.result 缺少 summary');
  }

  const bytes = eventBytes(ev);
  if (bytes > MAX_EVENT_BYTES) {
    return fail('事件序列化 ' + bytes + ' 字节，超过上限 ' + MAX_EVENT_BYTES + ' 字节');
  }
  return { ok: true };
}

module.exports = {
  MAX_EVENT_BYTES,
  NOTE_TEXT_MAX,
  KINDS,
  HANDOFF_STATUSES,
  newEventId,
  newEvent,
  validateEnvelope,
  eventBytes
};
