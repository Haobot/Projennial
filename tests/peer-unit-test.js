#!/usr/bin/env node
/**
 * peer-unit-test.js —— peer-core（A 模块）零依赖单元测试
 *
 * 覆盖契约 §3/§6 要求：
 *   auth   ：签名往返、method/path/body/签名篡改、时间窗过期、非法 nonce、nonce 重放、限速器
 *   pairing：6 位配对码、x25519 双端 PSK 一致（含参数顺序无关）、指纹、proof
 *   journal：append 去重、坏行跳过、重启恢复（去重/state/已读）、state 原子写、并发追加
 *   schema ：event id、信封字段、五类事件必填项、note 文本上限、64KB 上限、坏输入
 *   paths  ：身份创建/复用/改名/自愈、env 覆盖、peers 增删改查、0600、peerDataDir 越界拦截
 *
 * 输出每个用例 PASS/FAIL 与汇总；有 FAIL 时退出码为 1（CI/Lead 可据此判定）。
 * 运行：node tests/peer-unit-test.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const paths = require(path.join(ROOT, 'server/lib/peer/paths'));
const auth = require(path.join(ROOT, 'server/lib/peer/auth'));
const pairing = require(path.join(ROOT, 'server/lib/peer/pairing'));
const schema = require(path.join(ROOT, 'server/lib/peer/schema'));
const { Journal, READ_MAX } = require(path.join(ROOT, 'server/lib/peer/journal'));

// ---------------- 测试环境 ----------------

const A_ID = 'nd_0f1e2d3c4b5a6978';
const B_ID = 'nd_1122334455667788';
const SECRET = crypto.randomBytes(32).toString('base64');

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-peer-unit-'));
let tmpSeq = 0;
function tmpDir(tag) {
  const d = path.join(TMP_ROOT, String(tag) + '-' + (++tmpSeq));
  fs.mkdirSync(d, { recursive: true });
  return d;
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------------- 断言 ----------------

function assert(cond, msg) {
  if (!cond) throw new Error(msg || '断言失败');
}
function assertEq(actual, expected, msg) {
  const same = Object.is(actual, expected);
  if (!same) throw new Error((msg || '值不相等') + '：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}
function assertDeep(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error((msg || '深比较不相等') + '：期望 ' + b + '，实际 ' + a);
}
function assertThrows(fn, re, msg) {
  try {
    fn();
  } catch (e) {
    const text = String((e && e.message) || e);
    if (re && !re.test(text)) throw new Error((msg || '抛错信息不匹配') + '：' + text);
    return e;
  }
  throw new Error(msg || '预期抛错，但函数正常返回');
}
async function assertRejects(fnOrPromise, re, msg) {
  try {
    await (typeof fnOrPromise === 'function' ? fnOrPromise() : fnOrPromise);
  } catch (e) {
    const text = String((e && e.message) || e);
    if (re && !re.test(text)) throw new Error((msg || '拒绝信息不匹配') + '：' + text);
    return e;
  }
  throw new Error(msg || '预期 Promise 拒绝，但成功完成');
}
/** 包住"预期会打 stderr 警告"的调用，避免污染测试输出（仍会吞掉真实告警，只用于已知路径） */
async function withSilenced(fn) {
  const old = console.error;
  console.error = () => { };
  try {
    return await fn();
  } finally {
    console.error = old;
  }
}
function restoreEnv(key, value) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

// ---------------- 用例注册 ----------------

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// ================= auth =================

/** 构造一个已签名的请求参数对象（from=A → to=B） */
function makeSigned(o) {
  const opt = o || {};
  const body = opt.body === undefined ? '' : opt.body;
  const req = {
    secretB64: SECRET,
    method: opt.method || 'POST',
    pathWithQuery: opt.pathWithQuery || '/peer/v1/sync',
    fromNodeId: opt.from || A_ID,
    toNodeId: opt.to || B_ID,
    ts: opt.ts === undefined ? Date.now() : opt.ts,
    nonce: opt.nonce || crypto.randomBytes(12).toString('hex'),
    bodyBuf: Buffer.from(body, 'utf8')
  };
  req.signature = auth.signRequest(SECRET, req);
  return req;
}

test('auth: deriveKey 32 字节且方向子密钥不同', () => {
  const k1 = auth.deriveKey(SECRET, A_ID, B_ID);
  const k2 = auth.deriveKey(SECRET, A_ID, B_ID);
  const k3 = auth.deriveKey(SECRET, B_ID, A_ID);
  assertEq(k1.length, 32, '子密钥长度');
  assert(k1.equals(k2), '同输入派生应稳定');
  assert(!k1.equals(k3), 'A→B 与 B→A 的子密钥必须不同');
  const other = crypto.randomBytes(32).toString('base64');
  assert(!k1.equals(auth.deriveKey(other, A_ID, B_ID)), '不同 PSK 应得到不同子密钥');
  assertThrows(() => auth.deriveKey('', A_ID, B_ID), /secret/);
  assertThrows(() => auth.deriveKey(SECRET, '', B_ID), /fromNodeId/);
});

test('auth: canonicalString 与契约逐字节一致', () => {
  const body = Buffer.from('{"x":1}', 'utf8');
  const sha = crypto.createHash('sha256').update(body).digest('hex');
  const c = auth.canonicalString({
    method: 'post',
    pathWithQuery: '/peer/v1/sync?a=1',
    fromNodeId: A_ID,
    ts: 1700000000000,
    nonce: 'nonce-123',
    bodyBuf: body
  });
  assertEq(c, ['POST', '/peer/v1/sync?a=1', A_ID, '1700000000000', 'nonce-123', sha].join('\n'));
  const c2 = auth.canonicalString({ method: 'GET', pathWithQuery: '/x', fromNodeId: A_ID, ts: 1, nonce: 'n' });
  assertEq(c2.split('\n').length, 6, '规范串应为 6 行');
  assertEq(c2.split('\n')[5], crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex'), '空请求体哈希');
});

test('auth: 签名/验签正常往返', () => {
  const req = makeSigned({ body: JSON.stringify({ v: 1, ack: 0 }) });
  const r = auth.verifyRequest(req);
  assertEq(r.ok, true, r.code);
  assertEq(r.code, '');
  assertEq(req.signature.length, 64);
  assert(/^[0-9a-f]{64}$/.test(req.signature), '签名应为 HMAC-SHA256 hex');
});

test('auth: 篡改 method/path/body 均拒绝', () => {
  const req = makeSigned({ body: '{"v":1}' });
  assertEq(auth.verifyRequest({ ...req, method: 'GET' }).code, 'E_AUTH', '改 method');
  assertEq(auth.verifyRequest({ ...req, pathWithQuery: '/peer/v1/ping' }).code, 'E_AUTH', '改 path');
  assertEq(auth.verifyRequest({ ...req, bodyBuf: Buffer.from('{"v":2}') }).code, 'E_AUTH', '改 body');
  assertEq(auth.verifyRequest(req).ok, true, '原请求仍应有效');
});

test('auth: 篡改签名/缺 secret/方向错误均拒绝', () => {
  const req = makeSigned({});
  const flipped = (req.signature[0] === 'a' ? 'b' : 'a') + req.signature.slice(1);
  assertEq(auth.verifyRequest({ ...req, signature: flipped }).code, 'E_AUTH');
  assertEq(auth.verifyRequest({ ...req, signature: 'zz' }).code, 'E_AUTH');
  assertEq(auth.verifyRequest({ ...req, secretB64: '' }).code, 'E_AUTH');
  assertEq(auth.verifyRequest({ ...req, secretB64: crypto.randomBytes(32).toString('base64') }).code, 'E_AUTH');
  // 同一签名换成反方向验签（A→B 的签名按 B→A 验）必须失败
  assertEq(auth.verifyRequest({ ...req, fromNodeId: B_ID, toNodeId: A_ID }).code, 'E_AUTH');
});

test('auth: 过期与未来时间戳拒绝', () => {
  const oldReq = makeSigned({ ts: Date.now() - 6 * 60 * 1000 });
  assertEq(auth.verifyRequest(oldReq).code, 'E_STALE_TS', '6 分钟前应过期');
  const futureReq = makeSigned({ ts: Date.now() + 6 * 60 * 1000 });
  assertEq(auth.verifyRequest(futureReq).code, 'E_STALE_TS', '未来 6 分钟应拒绝');
  const okReq = makeSigned({ ts: Date.now() - 4 * 60 * 1000 });
  assertEq(auth.verifyRequest(okReq).ok, true, '窗口内应通过');
});

test('auth: windowMs 可配置', () => {
  const req = makeSigned({ ts: Date.now() - 10 * 1000 });
  assertEq(auth.verifyRequest({ ...req, windowMs: 5000 }).code, 'E_STALE_TS');
  assertEq(auth.verifyRequest({ ...req, windowMs: 20000 }).ok, true);
});

test('auth: 非法 nonce 拒绝', () => {
  const req = makeSigned({});
  assertEq(auth.verifyRequest({ ...req, nonce: '' }).code, 'E_BAD_NONCE');
  assertEq(auth.verifyRequest({ ...req, nonce: 'abc' }).code, 'E_BAD_NONCE');
  assertEq(auth.verifyRequest({ ...req, nonce: 'has space 0123' }).code, 'E_BAD_NONCE');
});

test('auth: nonce 重放检测与按 peer 隔离', async () => {
  const cache = auth.createNonceCache();
  const req = makeSigned({ nonce: 'fixednonce01234567' });
  assertEq(auth.verifyRequest({ ...req, nonceCache: cache }).ok, true, '首次应通过');
  assertEq(auth.verifyRequest({ ...req, nonceCache: cache }).code, 'E_REPLAY', '同 nonce 重放应拒绝');
  const req2 = makeSigned({ nonce: 'anothernonce012345' });
  assertEq(auth.verifyRequest({ ...req2, nonceCache: cache }).ok, true, '新 nonce 应通过');

  const c2 = auth.createNonceCache({ windowMs: 40 });
  const t = Date.now();
  assert(c2.check(A_ID, 'sameNonce12345', t), '首次出现应放行');
  assert(!c2.check(A_ID, 'sameNonce12345', t), '窗口内重复应拒绝');
  assert(c2.check(B_ID, 'sameNonce12345', t), '不同 peer 的相同 nonce 应隔离');
  await sleep(80);
  assert(c2.check(A_ID, 'sameNonce12345', Date.now()), '窗口过期后应可再次出现');
});

test('auth: 限速器滑动窗口', async () => {
  const rl = auth.createRateLimiter({ limit: 3, windowMs: 60 });
  assert(rl.allow('ip1'), '第 1 次');
  assert(rl.allow('ip1'), '第 2 次');
  assert(rl.allow('ip1'), '第 3 次');
  assertEq(rl.allow('ip1'), false, '第 4 次应限流');
  assert(rl.allow('ip2'), '其他 key 不受影响');
  await sleep(90);
  assert(rl.allow('ip1'), '窗口滑过后应恢复');
});

test('auth: timingSafeEqualHex', () => {
  assert(auth.timingSafeEqualHex('ab'.repeat(32), 'ab'.repeat(32)));
  assert(!auth.timingSafeEqualHex('ab'.repeat(32), 'ac'.repeat(32)));
  assert(!auth.timingSafeEqualHex('xyz', 'xyz'), '非法 hex 应 false');
  assert(!auth.timingSafeEqualHex('ab'.repeat(32), 'ab'.repeat(31)), '长度不同应 false');
});

// ================= pairing =================

test('pairing: newCode 是 6 位数字', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const c = pairing.newCode();
    assert(/^[0-9]{6}$/.test(c), '配对码格式错误：' + c);
    seen.add(c);
  }
  assert(seen.size > 1, '配对码不应恒定');
});

test('pairing: 双端 PSK 一致且参数顺序无关', () => {
  const code = pairing.newCode();
  const ka = pairing.newEphemeralKeyPair();
  const kb = pairing.newEphemeralKeyPair();
  assertEq(ka.privateKey.type, 'private');
  assertEq(typeof ka.publicKeyB64, 'string');
  assert(ka.publicKeyB64.length > 16, '公钥 base64 长度异常');
  const pskAB = pairing.computePsk(ka.privateKey, kb.publicKeyB64, code, A_ID, B_ID);
  const pskBA = pairing.computePsk(kb.privateKey, ka.publicKeyB64, code, B_ID, A_ID);
  assertEq(pskAB.length, 32, 'PSK 长度');
  assert(pskAB.equals(pskBA), '双端各自推导的 PSK 必须一致');
  assert(pskAB.equals(pairing.computePsk(kb.privateKey, ka.publicKeyB64, code, A_ID, B_ID)), 'nodeA/nodeB 顺序应无关');
});

test('pairing: 不同 code/node/对端公钥得到不同 PSK', () => {
  const code = pairing.newCode();
  const otherCode = code === '000000' ? '000001' : '000000';
  const ka = pairing.newEphemeralKeyPair();
  const kb = pairing.newEphemeralKeyPair();
  const kc = pairing.newEphemeralKeyPair();
  const base = pairing.computePsk(ka.privateKey, kb.publicKeyB64, code, A_ID, B_ID);
  assert(!base.equals(pairing.computePsk(ka.privateKey, kb.publicKeyB64, otherCode, A_ID, B_ID)), '不同配对码');
  assert(!base.equals(pairing.computePsk(ka.privateKey, kc.publicKeyB64, code, A_ID, B_ID)), '不同对端公钥');
  assert(!base.equals(pairing.computePsk(ka.privateKey, kb.publicKeyB64, code, A_ID, 'nd_9999999999999999')), '不同 nodeId 组合');
});

test('pairing: 指纹 16 位十六进制且双端一致', () => {
  const code = pairing.newCode();
  const ka = pairing.newEphemeralKeyPair();
  const kb = pairing.newEphemeralKeyPair();
  const pskAB = pairing.computePsk(ka.privateKey, kb.publicKeyB64, code, A_ID, B_ID);
  const pskBA = pairing.computePsk(kb.privateKey, ka.publicKeyB64, code, B_ID, A_ID);
  const fp1 = pairing.fingerprint(pskAB);
  assert(/^[0-9a-f]{16}$/.test(fp1), '指纹格式错误：' + fp1);
  assertEq(fp1, pairing.fingerprint(pskBA), '双端指纹必须一致');
  const other = pairing.computePsk(ka.privateKey, kb.publicKeyB64, pairing.newCode(), A_ID, B_ID);
  assert(fp1 !== pairing.fingerprint(other), '不同 PSK 指纹应不同');
});

test('pairing: proof 生成与校验', () => {
  const psk = crypto.randomBytes(32);
  const proof = pairing.makeProof(psk, 'pair.begin');
  assert(/^[0-9a-f]{64}$/.test(proof), 'proof 应为 HMAC-SHA256 hex');
  assertEq(pairing.verifyProof(psk, 'pair.begin', proof), true);
  assertEq(pairing.verifyProof(psk, 'pair.confirm', proof), false, '不同 label 不应通过');
  assertEq(pairing.verifyProof(crypto.randomBytes(32), 'pair.begin', proof), false, '不同 PSK 不应通过');
  assertEq(pairing.verifyProof(psk, 'pair.begin', 'deadbeef'), false, '截断 proof');
  assertEq(pairing.verifyProof(psk, 'pair.begin', null), false, '空 proof');
});

test('pairing: 非法参数抛错', () => {
  const ka = pairing.newEphemeralKeyPair();
  const kb = pairing.newEphemeralKeyPair();
  assertThrows(() => pairing.computePsk(ka.privateKey, kb.publicKeyB64, '12345', A_ID, B_ID), /6 位数字/);
  assertThrows(() => pairing.computePsk(ka.privateKey, kb.publicKeyB64, 'abcdef', A_ID, B_ID), /6 位数字/);
  assertThrows(() => pairing.computePsk(ka.privateKey, kb.publicKeyB64, '123456', '', B_ID), /nodeId/);
  assertThrows(() => pairing.computePsk(null, kb.publicKeyB64, '123456', A_ID, B_ID), /私钥/);
  assertThrows(() => pairing.computePsk(ka.privateKey, 'not-a-public-key', '123456', A_ID, B_ID));
});

// ================= journal =================

function noteEvent(i) {
  return schema.newEvent({
    from: A_ID, to: B_ID, seq: i, lamport: i, kind: 'note', payload: { text: 'message-' + i }
  });
}

test('journal: append 去重、顺序与类型隔离', async () => {
  const j = new Journal(tmpDir('journal-basic'), B_ID);
  await j.init();
  const e1 = noteEvent(1);
  const e2 = noteEvent(2);
  assertEq((await j.append('inbox', e1)).duplicate, false);
  assertEq((await j.append('inbox', e1)).duplicate, true, '同 id 第二次应判重');
  assertEq((await j.append('inbox', e2)).duplicate, false);
  const inbox = await j.read('inbox');
  assertEq(inbox.length, 2);
  assertEq(inbox[0].id, e1.id, '保持追加顺序');
  assertEq(inbox[1].id, e2.id);
  assertEq((await j.read('outbox')).length, 0);
  await j.append('outbox', e1);
  assertEq((await j.read('outbox')).length, 1);
  assertEq((await j.read('inbox')).length, 2, 'inbox/outbox 互不影响');
  const ids = await j.knownIds('inbox');
  assert(ids.has(e1.id) && ids.has(e2.id));
  assertEq(j.fileOf('inbox'), path.join(j.dir, 'inbox.jsonl'));
  assertEq(j.fileOf('outbox'), path.join(j.dir, 'outbox.jsonl'));
  assertEq(j.stateFile(), path.join(j.dir, 'state.json'));
});

test('journal: 非法 kind / 非法事件抛错', async () => {
  const j = new Journal(tmpDir('journal-invalid'), B_ID);
  await j.init();
  await assertRejects(j.append('inbox', { noId: true }), /id/);
  await assertRejects(j.append('draft', noteEvent(1)), /未知/);
  assertThrows(() => j.fileOf('draft'), /未知/);
  assertThrows(() => j.fileOf(''), /未知/);
  assertThrows(() => new Journal('', B_ID), /事件目录/);
  assertThrows(() => new Journal(tmpDir('journal-no-peer'), ''), /peerId/);
});

test('journal: 新文件 0600 且每行一个 JSON', async () => {
  const j = new Journal(tmpDir('journal-mode'), B_ID);
  await j.init();
  await j.append('inbox', noteEvent(1));
  if (process.platform !== 'win32') {
    assertEq(fs.statSync(j.fileOf('inbox')).mode & 0o777, 0o600, 'inbox 权限');
    assertEq(fs.statSync(j.stateFile()).mode & 0o777, 0o600, 'state 权限');
  }
  const text = fs.readFileSync(j.fileOf('inbox'), 'utf8');
  assert(text.endsWith('\n'), '日志应以 LF 结尾');
  const lines = text.split('\n').filter(Boolean);
  assertEq(lines.length, 1);
  const parsed = JSON.parse(lines[0]);
  assertEq(typeof parsed.id, 'string', '日志行应能解析出事件 id');
  assertEq(parsed.from, A_ID);
});

test('journal: 坏行跳过不拖垮整表', async () => {
  const j = new Journal(tmpDir('journal-badline'), B_ID);
  await j.init();
  const ok = noteEvent(1);
  await j.append('inbox', ok);
  fs.appendFileSync(j.fileOf('inbox'), '{broken json\n\n');
  const events = await withSilenced(() => j.read('inbox'));
  assertEq(events.length, 1, '坏行应被跳过');
  assertEq(events[0].id, ok.id);
  const ids = await withSilenced(() => j.knownIds('inbox'));
  assertEq(ids.size, 1);
});

test('journal: 重启恢复（去重 / state / 已读）', async () => {
  const dir = tmpDir('journal-restart');
  const j1 = new Journal(dir, B_ID);
  await j1.init();
  const e = noteEvent(1);
  await j1.append('outbox', e);
  await j1.saveState({
    outSeq: 7, inSeq: 5, peerOutAcked: 3,
    lastOkAt: '2026-10-19 12:00:00', lastError: 'boom', failCount: 2, nextAttemptAt: 123456
  });
  await j1.markRead(e.id);

  const j2 = new Journal(dir, B_ID);
  await j2.init();
  const st = await j2.loadState();
  assertEq(st.v, 1);
  assertEq(st.peerId, B_ID);
  assertEq(st.outSeq, 7);
  assertEq(st.inSeq, 5);
  assertEq(st.peerOutAcked, 3);
  assertEq(st.lastOkAt, '2026-10-19 12:00:00');
  assertEq(st.lastError, 'boom');
  assertEq(st.failCount, 2);
  assertEq(st.nextAttemptAt, 123456);
  assert(st.read.includes(e.id), '已读回执应持久化');
  assertEq((await j2.knownIds('outbox')).has(e.id), true, '重启后仍能识别已收事件');
  assertEq((await j2.append('outbox', e)).duplicate, true, '重启后补发应判重');
  assertEq(await j2.isRead(e.id), true);
  assertEq(await j2.isRead('evt_doesnotexist-00000000'), false);
});

test('journal: markRead 幂等与 read 上限 2000', async () => {
  const j = new Journal(tmpDir('journal-read'), B_ID);
  await j.init();
  assertEq(await j.markRead('evt_a'), true);
  assertEq(await j.markRead('evt_a'), false, '重复标记应幂等');
  assertEq(await j.isRead('evt_a'), true);
  const ids = [];
  for (let i = 0; i < 2500; i++) ids.push('evt_x' + i);
  await j.saveState({ read: ids });
  const st = await j.loadState();
  assertEq(st.read.length, READ_MAX, 'read 上限');
  assertEq(st.read[0], 'evt_x500', '超出时丢最旧');
  assertEq(st.read[st.read.length - 1], 'evt_x2499', '保留最新');
});

test('journal: state 缺失时自动落盘默认值', async () => {
  const j = new Journal(tmpDir('journal-default-state'), B_ID);
  await j.init();
  assert(fs.existsSync(j.stateFile()), 'init 应生成 state.json');
  const disk = JSON.parse(fs.readFileSync(j.stateFile(), 'utf8'));
  assertEq(disk.v, 1);
  assertEq(disk.peerId, B_ID);
  assertEq(disk.outSeq, 0);
  assertEq(disk.inSeq, 0);
  assertEq(disk.peerOutAcked, 0);
  assertEq(disk.lastOkAt, '');
  assertEq(disk.lastError, '');
  assertEq(disk.failCount, 0);
  assertEq(disk.nextAttemptAt, 0);
  assertDeep(disk.read, []);
});

test('journal: state 损坏自愈', async () => {
  const dir = tmpDir('journal-corrupt-state');
  fs.writeFileSync(path.join(dir, 'state.json'), '{not valid json');
  const j = new Journal(dir, B_ID);
  await withSilenced(() => j.init());
  const st = await j.loadState();
  assertEq(st.outSeq, 0, '损坏 state 应回落默认值');
  const disk = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  assertEq(disk.v, 1, '损坏 state 应被重写为合法结构');
  const j2 = new Journal(dir, B_ID);
  await j2.init();
  assertEq((await j2.loadState()).peerId, B_ID);
});

test('journal: 并发 append 不丢事件、不误判重复', async () => {
  const j = new Journal(tmpDir('journal-concurrent'), B_ID);
  await j.init();
  const evs = [];
  for (let i = 0; i < 20; i++) evs.push(noteEvent(i + 1));
  const results = await Promise.all(evs.map(e => j.append('inbox', e)));
  assert(results.every(r => r.duplicate === false), '并发追加不应误判重复');
  const got = await j.read('inbox');
  assertEq(got.length, 20);
  assertEq(new Set(got.map(e => e.id)).size, 20, '事件 id 不应丢失/重复');
});

// ================= schema =================

test('schema: newEventId 格式与唯一性', () => {
  const re = /^evt_[0-9a-z]{1,16}-[0-9a-f]{8}$/;
  const ids = new Set();
  for (let i = 0; i < 1000; i++) {
    const id = schema.newEventId();
    assert(re.test(id), 'id 格式错误：' + id);
    ids.add(id);
  }
  assertEq(ids.size, 1000, '1000 个 id 不应碰撞');
});

test('schema: newEvent 信封字段齐全', () => {
  const ev = schema.newEvent({ from: A_ID, to: B_ID, seq: 3, lamport: 9, kind: 'note', payload: { text: 'hi' } });
  assertEq(ev.v, 1);
  assert(/^evt_[0-9a-z]+-[0-9a-f]{8}$/.test(ev.id));
  assertEq(ev.from, A_ID);
  assertEq(ev.to, B_ID);
  assertEq(ev.seq, 3);
  assertEq(ev.lamport, 9);
  assertEq(ev.kind, 'note');
  assert(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(ev.ts), 'ts 应为 nowStr 格式：' + ev.ts);
  assertDeep(ev.payload, { text: 'hi' });
  for (const k of ['project_uid', 'goal_uid', 'task_uid', 'thread_id', 'reply_to']) assertEq(ev[k], '', k);
  assertEq(schema.validateEnvelope(ev).ok, true);
});

test('schema: 五类事件合法通过', () => {
  const cases = [
    { kind: 'note', payload: { text: 'hello' } },
    { kind: 'handoff.request', payload: { title: '标题', instructions: '步骤' } },
    { kind: 'handoff.result', payload: { status: 'done', summary: '完成' } },
    { kind: 'peer.revoke', payload: {} },
    { kind: 'peer.env', payload: { platform: 'darwin', node: 'x' } }
  ];
  for (const c of cases) {
    const ev = schema.newEvent({ from: A_ID, to: B_ID, seq: 1, lamport: 1, kind: c.kind, payload: c.payload });
    const r = schema.validateEnvelope(ev);
    assert(r.ok, c.kind + ' 应合法：' + (r.error || ''));
  }
  assertDeep(schema.KINDS.slice(), ['note', 'handoff.request', 'handoff.result', 'peer.revoke', 'peer.env']);
  assertEq(schema.MAX_EVENT_BYTES, 65536);
});

test('schema: 基础字段非法拒绝', () => {
  const base = () => schema.newEvent({ from: A_ID, to: B_ID, seq: 1, lamport: 1, kind: 'note', payload: { text: 'hi' } });
  const mutations = [
    ['v=2', ev => { ev.v = 2; }],
    ['id 非法', ev => { ev.id = 'abc'; }],
    ['from 空', ev => { ev.from = ''; }],
    ['to 非字符串', ev => { ev.to = 123; }],
    ['seq=0', ev => { ev.seq = 0; }],
    ['seq 负数', ev => { ev.seq = -1; }],
    ['seq 小数', ev => { ev.seq = 1.5; }],
    ['lamport=-1', ev => { ev.lamport = -1; }],
    ['lamport 小数', ev => { ev.lamport = 0.5; }],
    ['ts 空', ev => { ev.ts = ''; }],
    ['kind 未知', ev => { ev.kind = 'shout'; }],
    ['payload null', ev => { ev.payload = null; }],
    ['payload 数组', ev => { ev.payload = []; }],
    ['project_uid 非字符串', ev => { ev.project_uid = 1; }]
  ];
  for (const pair of mutations) {
    const ev = base();
    pair[1](ev);
    const r = schema.validateEnvelope(ev);
    assertEq(r.ok, false, pair[0] + ' 应拒绝');
    assert(typeof r.error === 'string' && r.error.length > 0, pair[0] + ' 应返回 error 文案');
  }
  assertEq(schema.validateEnvelope(null).ok, false);
  assertEq(schema.validateEnvelope('x').ok, false);
});

test('schema: note 文本上限 32768', () => {
  const mk = (text) => schema.newEvent({ from: A_ID, to: B_ID, seq: 1, lamport: 1, kind: 'note', payload: { text } });
  assertEq(schema.validateEnvelope(mk('x'.repeat(32768))).ok, true, '32768 字符应通过');
  const r = schema.validateEnvelope(mk('x'.repeat(32769)));
  assertEq(r.ok, false, '32769 字符应拒绝');
  assert(/32768/.test(r.error), r.error);
  assertEq(schema.validateEnvelope(mk(123)).ok, false, '非字符串 text 应拒绝');
  assertEq(schema.validateEnvelope(mk(undefined)).ok, false, '缺 text 应拒绝');
});

test('schema: handoff.request 必填 title/instructions', () => {
  const mk = (payload) => schema.newEvent({ from: A_ID, to: B_ID, seq: 1, lamport: 1, kind: 'handoff.request', payload });
  const bad = [{}, { title: 't' }, { instructions: 'i' }, { title: '  ', instructions: 'i' }, { title: 1, instructions: 'i' }, { title: 't', instructions: 2 }];
  for (const payload of bad) {
    assertEq(schema.validateEnvelope(mk(payload)).ok, false, JSON.stringify(payload) + ' 应拒绝');
  }
  assertEq(schema.validateEnvelope(mk({ title: 't', instructions: '' })).ok, true, 'instructions 允许空串（只要求是 string）');
});

test('schema: handoff.result 必填 status/summary', () => {
  const mk = (payload) => schema.newEvent({ from: A_ID, to: B_ID, seq: 1, lamport: 1, kind: 'handoff.result', payload });
  for (const status of ['done', 'blocked', 'failed']) {
    assertEq(schema.validateEnvelope(mk({ status, summary: 's' })).ok, true, status + ' 应合法');
  }
  const bad = [{ summary: 's' }, { status: 'ok', summary: 's' }, { status: 'done' }, { status: 'done', summary: 1 }];
  for (const payload of bad) {
    assertEq(schema.validateEnvelope(mk(payload)).ok, false, JSON.stringify(payload) + ' 应拒绝');
  }
});

test('schema: 64KB 序列化上限', () => {
  const mk = (n) => schema.newEvent({ from: A_ID, to: B_ID, seq: 1, lamport: 1, kind: 'note', payload: { text: 'hi', blob: 'x'.repeat(n) } });
  const okEv = mk(60000);
  assert(schema.eventBytes(okEv) < schema.MAX_EVENT_BYTES, '测试事件应小于上限');
  assertEq(schema.validateEnvelope(okEv).ok, true);
  const bigEv = mk(70000);
  assert(schema.eventBytes(bigEv) > schema.MAX_EVENT_BYTES);
  const r = schema.validateEnvelope(bigEv);
  assertEq(r.ok, false);
  assert(/65536/.test(r.error), r.error);
});

test('schema: 未知扩展字段兼容', () => {
  const ev = schema.newEvent({ from: A_ID, to: B_ID, seq: 1, lamport: 1, kind: 'note', payload: { text: 'hi', custom: { a: 1 } } });
  ev.extra_field = 'allowed';
  ev.reply_to = 'evt_abc-12345678';
  assertEq(schema.validateEnvelope(ev).ok, true);
});

test('schema: eventBytes 循环引用返回 Infinity 并被拒绝', () => {
  const ev = schema.newEvent({ from: A_ID, to: B_ID, seq: 1, lamport: 1, kind: 'note', payload: { text: 'hi' } });
  ev.payload.self = ev;
  assertEq(schema.eventBytes(ev), Infinity);
  const r = schema.validateEnvelope(ev);
  assertEq(r.ok, false);
  assert(/Infinity|上限/.test(r.error), r.error);
});

// ================= paths =================

test('paths: identityFile/peersFile 默认与 env 覆盖', () => {
  const oldI = process.env.PM_IDENTITY_FILE;
  const oldP = process.env.PM_PEERS_FILE;
  const oldH = process.env.PM_HOME;
  try {
    delete process.env.PM_IDENTITY_FILE;
    delete process.env.PM_PEERS_FILE;
    delete process.env.PM_HOME;
    assertEq(paths.identityFile(), path.join(paths.homeDir(), 'identity.json'));
    assertEq(paths.peersFile(), path.join(paths.homeDir(), 'peers.json'));
    assert(paths.homeDir().endsWith('.projectmonitor'), '默认目录应为 ~/.projectmonitor：' + paths.homeDir());

    const f = path.join(tmpDir('env-id'), 'id.json');
    process.env.PM_IDENTITY_FILE = f;
    assertEq(paths.identityFile(), f);
    const pf = path.join(tmpDir('env-peers'), 'peers.json');
    process.env.PM_PEERS_FILE = pf;
    assertEq(paths.peersFile(), pf);

    process.env.PM_HOME = tmpDir('env-home');
    delete process.env.PM_IDENTITY_FILE;
    delete process.env.PM_PEERS_FILE;
    assertEq(paths.identityFile(), path.join(process.env.PM_HOME, 'identity.json'));

    const f2 = path.join(tmpDir('env-id2'), 'identity.json');
    process.env.PM_IDENTITY_FILE = f2;
    const id = paths.ensureIdentity();
    assert(fs.existsSync(f2), 'ensureIdentity 应使用 PM_IDENTITY_FILE');
    assert(/^nd_[0-9a-f]{16}$/.test(id.nodeId));
  } finally {
    restoreEnv('PM_IDENTITY_FILE', oldI);
    restoreEnv('PM_PEERS_FILE', oldP);
    restoreEnv('PM_HOME', oldH);
  }
});

test('paths: ensureIdentity 创建/复用/改名 + 0600', () => {
  const file = path.join(tmpDir('paths-identity'), 'identity.json');
  const id1 = paths.ensureIdentity('测试机', file);
  assertEq(id1.v, 1);
  assert(/^nd_[0-9a-f]{16}$/.test(id1.nodeId), 'nodeId 格式：' + id1.nodeId);
  assertEq(id1.name, '测试机');
  assertEq(id1.platform, process.platform);
  assert(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(id1.createdAt), 'createdAt 应为 nowStr 格式');
  if (process.platform !== 'win32') assertEq(fs.statSync(file).mode & 0o777, 0o600, 'identity 权限应为 0600');

  const id2 = paths.ensureIdentity(undefined, file);
  assertEq(id2.nodeId, id1.nodeId, '重复调用不应换 nodeId');
  assertEq(id2.name, '测试机');
  assertEq(id2.createdAt, id1.createdAt);
  const id3 = paths.ensureIdentity('新名字', file);
  assertEq(id3.nodeId, id1.nodeId);
  assertEq(id3.name, '新名字');
  assertDeep(paths.readIdentity(file), id3);

  const idDefault = paths.ensureIdentity(undefined, path.join(tmpDir('paths-identity2'), 'identity.json'));
  assertEq(idDefault.name, os.hostname(), '默认名应为 hostname');
});

test('paths: 身份文件损坏自愈', async () => {
  const file = path.join(tmpDir('paths-heal'), 'identity.json');
  fs.writeFileSync(file, '{ broken json');
  const id = await withSilenced(() => paths.ensureIdentity(undefined, file));
  assert(/^nd_[0-9a-f]{16}$/.test(id.nodeId));
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assertEq(disk.nodeId, id.nodeId, '损坏文件应被重建为合法身份');
  assertEq(paths.readIdentity(file).nodeId, id.nodeId);

  const file2 = path.join(tmpDir('paths-heal2'), 'identity.json');
  fs.writeFileSync(file2, JSON.stringify({ v: 1, name: '缺 nodeId' }));
  const id2 = await withSilenced(() => paths.ensureIdentity(undefined, file2));
  assert(/^nd_[0-9a-f]{16}$/.test(id2.nodeId), '结构不合法的身份也应重建');
});

test('paths: peers 增删改查', () => {
  const file = path.join(tmpDir('paths-peers'), 'peers.json');
  assertDeep(paths.readPeers(file), { v: 1, peers: [] });
  const p1 = {
    nodeId: B_ID, name: 'B', platform: 'linux', urls: ['192.168.1.2:8788'], secret: SECRET,
    fingerprint: 'abcdef0123456789', pairedAt: '2026-10-19 12:00:00', lastOkAt: '', protocol: 1
  };
  const saved = paths.upsertPeer(p1, file);
  assertEq(saved.nodeId, B_ID);
  const found = paths.findPeer(B_ID, file);
  assert(found, '应能查到刚写入的 peer');
  assertEq(found.name, 'B');
  assertEq(found.secret, SECRET);
  assertDeep(found.urls, ['192.168.1.2:8788']);
  assertEq(found.protocol, 1);

  paths.upsertPeer({ ...p1, name: 'B-renamed', lastOkAt: '2026-10-19 12:01:00' }, file);
  assertEq(paths.readPeers(file).peers.length, 1, '按 nodeId 更新而非新增');
  assertEq(paths.findPeer(B_ID, file).name, 'B-renamed');
  assertEq(paths.findPeer(B_ID, file).lastOkAt, '2026-10-19 12:01:00');

  paths.upsertPeer({ nodeId: 'nd_9999999999999999', name: 'C' }, file);
  assertEq(paths.readPeers(file).peers.length, 2);
  assertEq(paths.removePeer(B_ID, file), true);
  assertEq(paths.removePeer(B_ID, file), false, '重复删除应返回 false');
  assertEq(paths.readPeers(file).peers.length, 1);
  assertEq(paths.findPeer(B_ID, file), null);
  assertEq(paths.findPeer('', file), null);
  assertThrows(() => paths.upsertPeer({ name: 'x' }, file), /nodeId/);
});

test('paths: peers 文件损坏自愈 + 0600', async () => {
  const file = path.join(tmpDir('paths-peers-corrupt'), 'peers.json');
  paths.writePeers({ v: 1, peers: [{ nodeId: B_ID, name: 'B' }] }, file);
  if (process.platform !== 'win32') assertEq(fs.statSync(file).mode & 0o777, 0o600, 'peers 权限应为 0600');
  fs.writeFileSync(file, '{broken');
  const peers = await withSilenced(() => paths.readPeers(file));
  assertDeep(peers, { v: 1, peers: [] });
  await withSilenced(() => paths.upsertPeer({ nodeId: B_ID, name: 'B2' }, file));
  assertEq(paths.findPeer(B_ID, file).name, 'B2', '损坏后写入应自愈');
});

test('paths: readJsonFile 缺省/损坏与 writeJsonAtomic 覆盖', async () => {
  const f = path.join(tmpDir('paths-json'), 'nested', 'a.json');
  assertDeep(paths.readJsonFile(f, 'DEF'), 'DEF');
  paths.writeJsonAtomic(f, { a: 1, b: [2, 3] });
  assert(fs.existsSync(f), 'writeJsonAtomic 应自动建目录');
  assertDeep(paths.readJsonFile(f, null), { a: 1, b: [2, 3] });
  fs.writeFileSync(f, 'oops');
  assertEq(await withSilenced(() => paths.readJsonFile(f, 'DEF')), 'DEF');
  paths.writeJsonAtomic(f, { ok: true });
  assertDeep(paths.readJsonFile(f, null), { ok: true });
  assertThrows(() => paths.writeJsonAtomic('', {}), /文件路径/);
});

test('paths: peerDataDir 路径与越界拦截', () => {
  const base = tmpDir('peerdata');
  assertEq(paths.peerDataDir(base, B_ID), path.join(path.resolve(base), 'peer', B_ID));
  assertThrows(() => paths.peerDataDir(base, '../evil'), /非法 peerId/);
  assertThrows(() => paths.peerDataDir(base, 'a/b'), /非法 peerId/);
  assertThrows(() => paths.peerDataDir(base, ''), /非法 peerId/);
  assertThrows(() => paths.peerDataDir('', B_ID), /baseDir/);
});

test('integration: 双端配对 -> 签名请求 -> journal 落盘/去重/重放', async () => {
  // 1) 双端身份（临时文件注入，不碰 ~/.projectmonitor）
  const idA = paths.ensureIdentity('host-A', path.join(tmpDir('int-idA'), 'identity.json'));
  const idB = paths.ensureIdentity('joiner-B', path.join(tmpDir('int-idB'), 'identity.json'));
  assert(idA.nodeId !== idB.nodeId);

  // 2) 配对：双方各自生成临时密钥，本地推导同一 PSK，host 侧 proof 由 joiner 验
  const code = pairing.newCode();
  const ka = pairing.newEphemeralKeyPair();
  const kb = pairing.newEphemeralKeyPair();
  const pskA = pairing.computePsk(ka.privateKey, kb.publicKeyB64, code, idA.nodeId, idB.nodeId);
  const pskB = pairing.computePsk(kb.privateKey, ka.publicKeyB64, code, idB.nodeId, idA.nodeId);
  assert(pskA.equals(pskB), '双端 PSK 必须一致');
  const label = 'pm-pair-ok:' + [idA.nodeId, idB.nodeId].sort().join(':');
  assertEq(pairing.verifyProof(pskB, label, pairing.makeProof(pskA, label)), true);
  assertEq(pairing.verifyProof(pskB, label, pairing.makeProof(pskA, 'pm-pair-bad')), false);

  // 3) 各自 peers.json 保存对方（secret = PSK base64，非子密钥）
  const dirA = tmpDir('int-A');
  const dirB = tmpDir('int-B');
  const peersA = path.join(dirA, 'peers.json');
  const peersB = path.join(dirB, 'peers.json');
  const pskB64 = pskA.toString('base64');
  paths.upsertPeer({ nodeId: idB.nodeId, name: idB.name, secret: pskB64, fingerprint: pairing.fingerprint(pskA), urls: ['127.0.0.1:9001'], protocol: 1 }, peersA);
  paths.upsertPeer({ nodeId: idA.nodeId, name: idA.name, secret: pskB64, fingerprint: pairing.fingerprint(pskB), urls: ['127.0.0.1:9002'], protocol: 1 }, peersB);
  assertEq(paths.findPeer(idA.nodeId, peersB).fingerprint, paths.findPeer(idB.nodeId, peersA).fingerprint);

  // 4) A 写入 outbox，构造 sync 请求体并签名；B 侧验签
  const jA = new Journal(paths.peerDataDir(dirA, idB.nodeId), idB.nodeId);
  await jA.init();
  const ev = schema.newEvent({ from: idA.nodeId, to: idB.nodeId, seq: 1, lamport: 1, kind: 'note', payload: { text: '跨机 hello' } });
  assertEq(schema.validateEnvelope(ev).ok, true);
  await jA.append('outbox', ev);
  const body = JSON.stringify({ v: 1, ack: 0, push: [ev], want: { afterSeq: 0, limit: 50 } });
  const ts = Date.now();
  const nonce = crypto.randomBytes(12).toString('hex');
  const signOpts = {
    method: 'POST', pathWithQuery: '/peer/v1/sync',
    fromNodeId: idA.nodeId, toNodeId: idB.nodeId, ts, nonce, bodyBuf: Buffer.from(body, 'utf8')
  };
  const signature = auth.signRequest(paths.findPeer(idB.nodeId, peersA).secret, signOpts);
  const cache = auth.createNonceCache();
  const verifyOpts = {
    secretB64: paths.findPeer(idA.nodeId, peersB).secret,
    method: 'POST', pathWithQuery: '/peer/v1/sync',
    fromNodeId: idA.nodeId, toNodeId: idB.nodeId, ts, nonce,
    bodyBuf: Buffer.from(body, 'utf8'), signature, nonceCache: cache
  };
  const vr = auth.verifyRequest(verifyOpts);
  assertEq(vr.ok, true, 'B 侧验签：' + vr.code);
  assertEq(auth.verifyRequest(verifyOpts).code, 'E_REPLAY', '同一请求重放应被 nonce 缓存拦下');

  // 5) B 侧把 push 的事件落 inbox，并推进 inSeq；重启后状态仍在
  const jB = new Journal(paths.peerDataDir(dirB, idA.nodeId), idA.nodeId);
  await jB.init();
  for (const e of JSON.parse(body).push) {
    assertEq(schema.validateEnvelope(e).ok, true);
    await jB.append('inbox', e);
  }
  assertEq((await jB.read('inbox')).length, 1);
  assertEq((await jB.append('inbox', ev)).duplicate, true);
  const stB = await jB.loadState();
  stB.inSeq = 1;
  stB.lastOkAt = '2026-10-19 14:00:00';
  await jB.saveState(stB);
  const jB2 = new Journal(paths.peerDataDir(dirB, idA.nodeId), idA.nodeId);
  await jB2.init();
  const stB2 = await jB2.loadState();
  assertEq(stB2.inSeq, 1);
  assertEq(stB2.lastOkAt, '2026-10-19 14:00:00');
  // 6) 本机 peers.json 与 journal 目录相互独立、内容可读
  assertEq(paths.readPeers(peersA).peers.length, 1);
  assert(fs.existsSync(jA.fileOf('outbox')) && fs.existsSync(jB.fileOf('inbox')));
});

// ---------------- 运行器 ----------------

async function main() {
  console.log('peer-unit-test：共 ' + tests.length + ' 个用例');
  console.log('临时目录：' + TMP_ROOT + '\n');
  let pass = 0;
  const failures = [];
  for (const t of tests) {
    try {
      await t.fn();
      pass++;
      console.log('PASS ' + t.name);
    } catch (e) {
      failures.push({ name: t.name, error: e });
      console.log('FAIL ' + t.name + ' -> ' + String((e && e.message) || e));
    }
  }
  console.log('');
  console.log('结果：' + pass + ' PASS / ' + failures.length + ' FAIL / 共 ' + tests.length);
  if (failures.length) {
    console.log('');
    console.log('失败详情：');
    failures.forEach((f, i) => {
      console.log((i + 1) + ') ' + f.name);
      console.log('   ' + String((f.error && f.error.stack) || f.error).split('\n').slice(0, 6).join('\n   '));
    });
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch (e) { }
    process.exitCode = 1;
    return;
  }
  try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch (e) { }
  console.log('ALL PASS');
}

main().catch((e) => {
  console.error('测试运行器崩溃：', e);
  try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch (e2) { }
  process.exitCode = 1;
});
