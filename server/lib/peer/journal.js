/**
 * journal.js —— 跨机事件 JSONL 日志（契约 §3）
 *
 * 设计要点：
 *  1. 追加写：fs.promises.open(file,'a') → write(line) → sync() → close()。
 *     每条事件落盘后才算"已入队"，进程崩溃/掉电不会丢已 ack 的事件。
 *  2. 去重：按 event.id，写入前查已知 id 集合（读缓存），重复直接跳过。
 *     重连补发/对端重试会重复 push 同一事件，丢给这里挡。
 *  3. 读缓存：按文件 size+mtime 失效，避免每次同步都重读整个日志；
 *     坏行（半截/手工编辑）打警告跳过，不抛整表错误 —— 一行坏不能拖垮全部历史。
 *  4. state.json 原子写（临时文件 → fsync → rename），记录收发游标、退避与已读回执；
 *     read 数组上限 2000 条（丢最旧），防止 state 无限膨胀。
 *
 * 零第三方依赖。
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

/** 合法日志类型 → 文件名 */
const KIND_FILE = Object.freeze({ inbox: 'inbox.jsonl', outbox: 'outbox.jsonl' });

/** state.read 上限（契约 §3：2000 条，超出丢最旧） */
const READ_MAX = 2000;

/** state.lastError 长度上限，避免异常栈把 state 撑大 */
const LAST_ERROR_MAX = 1000;

const STATE_MODE = 0o600;
const LOG_MODE = 0o600;

/** state 默认值（契约 §3 逐字段） */
function defaultState(peerId) {
  return {
    v: 1,
    peerId: String(peerId || ''),
    outSeq: 0,
    inSeq: 0,
    peerOutAcked: 0,
    lastOkAt: '',
    lastError: '',
    failCount: 0,
    nextAttemptAt: 0,
    read: []
  };
}

/** 把任意来源的 state 规范化成契约结构；保留未知扩展字段（向前兼容） */
function normalizeState(raw, peerId) {
  const d = defaultState(peerId);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return d;
  const out = { ...raw };   // 展开：JSON 里的 __proto__ 只作普通属性复制，不会污染原型链
  out.v = 1;
  out.peerId = String(peerId || raw.peerId || '');
  for (const k of ['outSeq', 'inSeq', 'peerOutAcked', 'failCount', 'nextAttemptAt']) {
    const n = Number(raw[k]);
    out[k] = Number.isFinite(n) && n >= 0 ? Math.floor(n) : d[k];
  }
  out.lastOkAt = typeof raw.lastOkAt === 'string' ? raw.lastOkAt.slice(0, 32) : '';
  out.lastError = typeof raw.lastError === 'string' ? raw.lastError.slice(0, LAST_ERROR_MAX) : '';
  const read = Array.isArray(raw.read) ? raw.read.filter(x => typeof x === 'string' && x) : [];
  out.read = read.length > READ_MAX ? read.slice(read.length - READ_MAX) : read;
  return out;
}

class Journal {
  /**
   * @param {string} dir 该 peer 的事件目录（由 paths.peerDataDir(dataDir, peerNodeId) 得到）
   * @param {string} peerId 对端 nodeId（写入 state.peerId）
   */
  constructor(dir, peerId) {
    const d = String(dir || '').trim();
    if (!d) throw new Error('Journal 需要事件目录');
    this.dir = path.resolve(d);
    this.peerId = String(peerId || '');
    if (!this.peerId) throw new Error('Journal 需要 peerId');
    this._initPromise = null;
    this._cache = new Map();          // kind -> {size, mtimeMs, events}
    this._chains = new Map();         // 写队列：按 kind / state 串行化
    this._state = null;
  }

  /** 日志文件路径；kind 非法直接抛错（拼路径前先挡住） */
  fileOf(kind) {
    const name = KIND_FILE[kind];
    if (!name) throw new Error('未知 journal 类型：' + String(kind));
    return path.join(this.dir, name);
  }

  /** state.json 路径（B 模块排障/测试用） */
  stateFile() {
    return path.join(this.dir, 'state.json');
  }

  /**
   * 初始化：建目录、载入 state（缺失/损坏则落一份默认值）、清空读缓存。
   * 可重复调用；并发调用共享同一个 Promise。
   */
  async init() {
    if (!this._initPromise) {
      this._initPromise = (async () => {
        await fsp.mkdir(this.dir, { recursive: true });
        const raw = await this._readStateFile();
        this._state = normalizeState(raw, this.peerId);
        this._cache.clear();
        // 首次启动或 state 损坏：立即落盘，便于外部（CLI/排障）看到一致结构
        if (raw === null) await this._writeStateFile(this._state);
      })().catch((e) => { this._initPromise = null; throw e; });
    }
    return this._initPromise;
  }

  _enqueue(key, fn) {
    const prev = this._chains.get(key) || Promise.resolve();
    const next = prev.catch(() => { }).then(fn);
    this._chains.set(key, next.catch(() => { }));
    return next;
  }

  /**
   * 追加事件（按 event.id 去重）。
   * @param {'inbox'|'outbox'} kind
   * @param {object} event 已通过 schema.validateEnvelope 的事件
   * @returns {Promise<{duplicate:boolean}>}
   */
  async append(kind, event) {
    const file = this.fileOf(kind);   // 先校验 kind，避免建目录等副作用
    if (!event || typeof event !== 'object' || typeof event.id !== 'string' || !event.id) {
      throw new Error('append 需要带 id 的事件对象');
    }
    await this.init();
    return this._enqueue(kind, async () => {
      const known = await this.knownIds(kind);
      if (known.has(event.id)) return { duplicate: true };
      const line = JSON.stringify(event) + '\n';
      // 契约规定写法：open('a') → write → sync → close
      const fh = await fsp.open(file, 'a', LOG_MODE);
      try {
        try { await fh.chmod(LOG_MODE); } catch (e) { /* 已存在文件权限收紧失败不阻塞写入 */ }
        await fh.writeFile(line, 'utf8');
        await fh.sync();
      } finally {
        await fh.close();
      }
      this._cache.delete(kind);   // 新行可能改变 size；下次读重新加载（尾读缓存）
      return { duplicate: false };
    });
  }

  /**
   * 读整个日志（带 size+mtime 缓存）；坏行跳过并打 stderr 警告。
   * @param {'inbox'|'outbox'} kind
   * @returns {Promise<object[]>}
   */
  async read(kind) {
    const file = this.fileOf(kind);
    await this.init();
    let st = null;
    try {
      st = await fsp.stat(file);
    } catch (e) {
      if (e && e.code === 'ENOENT') return [];
      throw e;
    }
    const cached = this._cache.get(kind);
    if (cached && cached.size === st.size && cached.mtimeMs === st.mtimeMs) {
      return cached.events.slice();
    }
    const text = await fsp.readFile(file, 'utf8');
    const events = [];
    let bad = 0;
    for (const rawLine of text.split('\n')) {
      const line = rawLine.replace(/\r$/, '').trim();
      if (!line) continue;
      try {
        const ev = JSON.parse(line);
        if (ev && typeof ev === 'object' && !Array.isArray(ev) && typeof ev.id === 'string' && ev.id) {
          events.push(ev);
        } else {
          bad++;
        }
      } catch (e) {
        bad++;
      }
    }
    if (bad > 0) console.error('[peer] ' + file + ' 有 ' + bad + ' 行损坏已跳过');
    this._cache.set(kind, { size: st.size, mtimeMs: st.mtimeMs, events });
    return events.slice();
  }

  /** 已知事件 id 集合（用于同步去重/缺口计算） */
  async knownIds(kind) {
    const set = new Set();
    for (const ev of await this.read(kind)) set.add(ev.id);
    return set;
  }

  /** 读 state（首次调用会 init；返回内存对象，修改后需 saveState 才落盘） */
  async loadState() {
    await this.init();
    return this._state;
  }

  /** 原子写 state（先规范化；保留调用方给的扩展字段） */
  async saveState(state) {
    await this.init();
    const normalized = normalizeState(state, this.peerId);
    this._state = normalized;
    return this._enqueue('__state__', async () => {
      await this._writeStateFile(normalized);
    });
  }

  /**
   * 标记已读（幂等；上限 READ_MAX，超出丢最旧）。
   * @returns {Promise<boolean>} true=本次新增，false=已读过
   */
  async markRead(eventId) {
    const id = String(eventId || '').trim();
    if (!id) return false;
    await this.init();
    return this._enqueue('__state__', async () => {
      const st = this._state;
      if (st.read.includes(id)) return false;
      const read = st.read.concat(id);
      st.read = read.length > READ_MAX ? read.slice(read.length - READ_MAX) : read;
      await this._writeStateFile(st);
      return true;
    });
  }

  /** 是否已读 */
  async isRead(eventId) {
    const id = String(eventId || '');
    if (!id) return false;
    await this.init();
    return this._state.read.includes(id);
  }

  // ---------------- 内部：state 文件读写 ----------------

  async _readStateFile() {
    let text = '';
    try {
      text = await fsp.readFile(this.stateFile(), 'utf8');
    } catch (e) {
      if (e && e.code === 'ENOENT') return null;
      console.error('[peer] 读取 ' + this.stateFile() + ' 失败：' + String((e && e.message) || e) + '，按默认 state 处理');
      return null;
    }
    try {
      const obj = JSON.parse(text);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('不是对象');
      return obj;
    } catch (e) {
      console.error('[peer] ' + this.stateFile() + ' 内容损坏（' + String((e && e.message) || e) + '），按默认 state 处理');
      return null;
    }
  }

  async _writeStateFile(state) {
    const file = this.stateFile();
    const json = JSON.stringify(state, null, 2) + '\n';
    const tmp = file + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
    const fh = await fsp.open(tmp, 'w', STATE_MODE);
    try {
      try { await fh.chmod(STATE_MODE); } catch (e) { /* Windows 忽略 */ }
      await fh.writeFile(json, 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    try {
      await fsp.rename(tmp, file);
    } catch (e) {
      try { await fsp.unlink(tmp); } catch (e2) { }
      throw e;
    }
    // 目录项落盘（best-effort）
    try {
      const dfh = await fsp.open(this.dir, 'r');
      try { await dfh.sync(); } finally { await dfh.close(); }
    } catch (e) { }
  }
}

module.exports = { Journal, READ_MAX, defaultState, normalizeState };
