/**
 * memorylib.js —— 统一记忆库（Memory Hub，M12.2）
 *
 * 职责：管理「纳管后」的记忆条目（memory_items + memory_targets 标签与状态），
 * 正文落 data/memory/<slug>.md（frontmatter + Markdown），CSV 只存元数据。
 *
 * 边界：
 *  - 只写本软件自己的 dataDir（记忆库正文/备份/CSV），绝不写任何 AI 工具的全局目录；
 *    向工具分发属于 M12.3（复用 rulesync 的写入纪律）。
 *  - 纳管（adopt）只接受 M12.1 扫描快照里的条目：服务端重新读取快照，不信任客户端正文。
 *  - 删除先备份正文（data/memory-backups/），再删 CSV 行与 targets。
 *  - 测试通道：直接传 Store + dataDir 即可，不依赖 HTTP。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { newId, nowStr } = require('./util');

const KINDS = ['rule', 'instruction', 'skill', 'note', 'project'];
const KIND_LABELS = {
  rule: '规则', instruction: '指令', skill: '技能', note: '笔记', project: '项目事实'
};
const SCOPES = ['user', 'shared', 'project'];
const SCOPE_LABELS = { user: '用户级', shared: '共享', project: '项目级' };
const STATUSES = ['draft', 'active', 'archived'];
const STATUS_LABELS = { draft: '草稿', active: '生效中', archived: '已归档' };
const TARGET_TYPES = [
  'shared-agents', 'dsh-global', 'kimi-global', 'zcode-global',
  'trae-user', 'codebuddy-rule', 'project-agents', 'project-agents-skills'
];
const TARGET_LABELS = {
  'shared-agents': '共享 agents 指令（~/.agents/AGENTS.md）',
  'dsh-global': 'DSH 全局（~/.dsh/AGENTS.md）',
  'kimi-global': 'Kimi 全局（~/.kimi-code/AGENTS.md）',
  'zcode-global': 'ZCode 全局（~/.zcode/AGENTS.md）',
  'trae-user': 'TRAE 个人规则（~/.trae/user_rules.md）',
  'codebuddy-rule': 'CodeBuddy 规则（~/.codebuddy/rules/<slug>.md）',
  'project-agents': '项目 AGENTS.md',
  'project-agents-skills': '项目 .agents/skills'
};
const TARGET_STATUSES = ['pending', 'in-sync', 'drift', 'missing', 'unmatched', 'error'];
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const MAX_BODY = 256 * 1024;
const MAX_TITLE = 200;
const MAX_DESC = 200;

function sha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}
function normalizeBody(text) {
  return String(text == null ? '' : text).replace(/\r\n?/g, '\n').trim();
}
function slugify(title) {
  const base = String(title || '').toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'memory';
}
function ensureUniqueSlug(store, wanted) {
  return (async () => {
    const rows = await store.read('memory_items');
    const used = new Set(rows.map((r) => r.slug));
    if (!used.has(wanted)) return wanted;
    for (let i = 2; i < 1000; i++) {
      const cand = wanted + '-' + i;
      if (!used.has(cand)) return cand;
    }
    return wanted + '-' + Date.now().toString(36);
  })();
}
function bodyFileAbs(dataDir, slug) {
  return path.join(dataDir, 'memory', slug + '.md');
}
function relBodyPath(slug) {
  return path.join('memory', slug + '.md');
}
function backupDirOf(dataDir) {
  return path.join(dataDir, 'memory-backups');
}
function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp.' + process.pid + '.' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  fs.writeFileSync(tmp, text, 'utf8');
  let fd = null;
  try { fd = fs.openSync(tmp, 'r'); fs.fsyncSync(fd); } catch (e) { }
  finally { if (fd !== null) { try { fs.closeSync(fd); } catch (e) { } } }
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    // Windows 上覆盖已存在的目标时，杀软 / 索引器短暂占用会抛 EPERM；重试，仍不行退回复制覆盖。
    if (process.platform === 'win32' && (e.code === 'EPERM' || e.code === 'EBUSY' || e.code === 'EACCES')) {
      let done = false;
      for (let i = 0; i < 5 && !done; i++) {
        try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (i + 1)); } catch (e2) { }
        try { fs.renameSync(tmp, file); done = true; } catch (e2) { }
      }
      if (!done) { fs.copyFileSync(tmp, file); try { fs.unlinkSync(tmp); } catch (e2) { } }
    } else {
      try { fs.unlinkSync(tmp); } catch (e2) { }
      throw e;
    }
  }
}
function oneLine(s, max) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max || 400);
}
function yamlString(s) {
  return JSON.stringify(String(s == null ? '' : s));
}

/** 正文文件格式：frontmatter（机器可读）+ Markdown 正文 */
function buildBodyFile(item) {
  const lines = [
    '---',
    'id: ' + item.id,
    'slug: ' + item.slug,
    'kind: ' + item.kind,
    'scope: ' + item.scope,
    'project_id: ' + yamlString(item.project_id || ''),
    'status: ' + item.status,
    'enabled: ' + item.enabled,
    'title: ' + yamlString(item.title),
    'description: ' + yamlString(item.description || ''),
    'tags: ' + yamlString(item.tags || ''),
    'source_kind: ' + item.source_kind,
    'origin_tool: ' + yamlString(item.origin_tool || ''),
    'origin_path: ' + yamlString(item.origin_path || ''),
    'updated_at: ' + yamlString(item.updated_at || nowStr()),
    '---',
    ''
  ];
  return lines.join('\n') + normalizeBody(item.body) + '\n';
}

function parseBodyFile(text) {
  // 只取正文：frontmatter 之后的部分（元数据以 CSV 为准，文件里的 frontmatter 是给人和外部工具看的）
  const src = String(text || '').replace(/\r\n?/g, '\n');
  if (!src.startsWith('---\n')) return src;
  const end = src.indexOf('\n---', 4);
  if (end < 0) return src;
  let body = src.slice(end + 4);
  if (body.startsWith('\n')) body = body.slice(1);
  return body.replace(/\s+$/, '');
}

async function readBody(dataDir, item) {
  try {
    const text = fs.readFileSync(path.join(dataDir, item.body_path), 'utf8');
    return parseBodyFile(text);
  } catch (e) {
    return '';
  }
}

function validateInput(input) {
  const b = input || {};
  const title = oneLine(b.title, MAX_TITLE);
  if (!title) return { error: '标题不能为空' };
  const kind = String(b.kind || 'instruction');
  if (KINDS.indexOf(kind) < 0) return { error: '未知记忆类型：' + kind };
  const scope = String(b.scope || 'user');
  if (SCOPES.indexOf(scope) < 0) return { error: '未知作用域：' + scope };
  const status = String(b.status || 'active');
  if (STATUSES.indexOf(status) < 0) return { error: '未知状态：' + status };
  const body = normalizeBody(b.body);
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY) return { error: '正文超过 ' + (MAX_BODY / 1024) + 'KB 上限' };
  let slug = String(b.slug || '').trim().toLowerCase();
  if (slug && !SLUG_RE.test(slug)) return { error: 'slug 只能是小写字母/数字/中划线，且以字母或数字开头' };
  const targets = Array.isArray(b.targets) ? b.targets : String(b.targets || '').split(',');
  const cleanTargets = [];
  for (const t of targets) {
    const x = String(t || '').trim();
    if (!x || cleanTargets.indexOf(x) >= 0) continue;
    if (TARGET_TYPES.indexOf(x) < 0) return { error: '未知分发目标：' + x };
    cleanTargets.push(x);
  }
  const projectId = String(b.project_id || '');
  if (scope === 'project' && !projectId) return { error: '作用域为「项目级」时必须选择项目' };
  return {
    value: {
      title, kind, scope, status,
      slug,
      description: oneLine(b.description, MAX_DESC),
      project_id: scope === 'project' ? projectId : '',
      tags: oneLine(b.tags, 300),
      body,
      enabled: b.enabled === false || String(b.enabled) === '0' ? '0' : '1',
      risk: ['local', 'sensitive'].indexOf(String(b.risk || '')) >= 0 ? String(b.risk) : '',
      source_kind: ['manual', 'imported', 'adopted'].indexOf(String(b.source_kind || '')) >= 0 ? String(b.source_kind) : 'manual',
      origin_tool: oneLine(b.origin_tool, 60),
      origin_path: oneLine(b.origin_path, 400),
      origin_hash: String(b.origin_hash || '').slice(0, 64),
      targets: cleanTargets
    }
  };
}

/** 风险标记：本机绝对路径 / 疑似凭据（只做提示，不阻断） */
function guessRisk(body) {
  const s = String(body || '');
  if (/(sk-[A-Za-z0-9_-]{12,}|api[_-]?key\s*[:=]\s*\S{8,}|password\s*[:=]|密码|密钥|token\s*[:=])/i.test(s)) return 'sensitive';
  if (/(\/Users\/[^/\s]+|\/home\/[^/\s]+|[A-Z]:\\\\Users\\\\|[A-Z]:\\Users\\)/.test(s)) return 'local';
  return '';
}

async function setTargets(store, itemId, targets) {
  const wanted = targets || [];
  const rows = (await store.read('memory_targets')).filter((t) => t.item_id === itemId);
  const now = nowStr();
  // 删除不再需要的目标
  for (const r of rows) {
    if (wanted.indexOf(r.target) < 0) {
      await store.remove('memory_targets', (x) => x.id === r.id);
    }
  }
  // 追加新目标（保留既有目标的状态，M12.3 起才有意义）
  for (const t of wanted) {
    if (rows.some((r) => r.target === t)) continue;
    await store.append('memory_targets', [{
      id: newId(), item_id: itemId, target: t, status: 'pending',
      synced_hash: '', target_path: '', last_sync_at: '', error: '', detail: '',
      created_at: now, updated_at: now
    }]);
  }
}

async function listItems(store) {
  const rows = await store.read('memory_items');
  const targets = await store.read('memory_targets');
  const byItem = {};
  for (const t of targets) {
    if (!byItem[t.item_id]) byItem[t.item_id] = [];
    byItem[t.item_id].push({ target: t.target, status: t.status, target_path: t.target_path, error: t.error });
  }
  return rows.map((r) => Object.assign({}, r, { targets: byItem[r.id] || [] }))
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
}

async function getItem(store, dataDir, id) {
  const rows = await store.read('memory_items');
  const item = rows.find((r) => r.id === id);
  if (!item) return null;
  const targets = (await store.read('memory_targets')).filter((t) => t.item_id === id);
  return Object.assign({}, item, { body: await readBody(dataDir, item), targets: targets });
}

async function listItemsFull(store, dataDir) {
  const rows = await listItems(store);
  const out = [];
  for (const r of rows) {
    out.push(Object.assign({}, r, { body: await readBody(dataDir, r) }));
  }
  return out;
}

async function createItem(store, dataDir, input) {
  const v = validateInput(input);
  if (v.error) return { error: v.error };
  const val = v.value;
  const rows = await store.read('memory_items');
  const slug = await ensureUniqueSlug(store, val.slug || slugify(val.title));
  if (val.slug && slug !== val.slug) return { error: 'slug 已存在：' + val.slug };
  const id = newId();
  const now = nowStr();
  const contentHash = sha256(val.body);
  const item = {
    id, kind: val.kind, slug, title: val.title, description: val.description,
    scope: val.scope, project_id: val.project_id, tags: val.tags,
    source_kind: val.source_kind, origin_tool: val.origin_tool,
    origin_path: val.origin_path, origin_hash: val.origin_hash,
    body_path: relBodyPath(slug), content_hash: contentHash,
    status: val.status, enabled: val.enabled, risk: val.risk,
    created_at: now, updated_at: now
  };
  atomicWrite(bodyFileAbs(dataDir, slug), buildBodyFile(Object.assign({}, item, { body: val.body })));
  await store.append('memory_items', [item]);
  await setTargets(store, id, val.targets);
  return { item: await getItem(store, dataDir, id) };
}

async function updateItem(store, dataDir, id, patch) {
  const rows = await store.read('memory_items');
  const item = rows.find((r) => r.id === id);
  if (!item) return { error: '记忆条目不存在' };
  const mergedInput = Object.assign({}, item, patch, {
    slug: item.slug,
    origin_path: item.origin_path,
    origin_hash: item.origin_hash,
    source_kind: item.source_kind,
    title: patch.title !== undefined ? patch.title : item.title,
    kind: patch.kind !== undefined ? patch.kind : item.kind,
    scope: patch.scope !== undefined ? patch.scope : item.scope,
    project_id: patch.project_id !== undefined ? patch.project_id : item.project_id,
    status: patch.status !== undefined ? patch.status : item.status,
    enabled: patch.enabled !== undefined ? patch.enabled : item.enabled,
    description: patch.description !== undefined ? patch.description : item.description,
    tags: patch.tags !== undefined ? patch.tags : item.tags,
    risk: patch.risk !== undefined ? patch.risk : item.risk,
    body: patch.body
  });
  if (patch.body === undefined) mergedInput.body = await readBody(dataDir, item);
  const v = validateInput(mergedInput);
  if (v.error) return { error: v.error };
  const val = v.value;
  const now = nowStr();
  const contentHash = sha256(val.body);
  const bodyChanged = contentHash !== item.content_hash;
  const next = {
    title: val.title, description: val.description, kind: val.kind, scope: val.scope,
    project_id: val.project_id, tags: val.tags, status: val.status,
    enabled: val.enabled, risk: val.risk,
    content_hash: contentHash, updated_at: now
  };
  if (bodyChanged) atomicWrite(bodyFileAbs(dataDir, item.slug), buildBodyFile(Object.assign({}, item, next, { body: val.body })));
  await store.update('memory_items', (r) => r.id === id, next);
  if (patch.targets !== undefined) await setTargets(store, id, val.targets);
  return { item: await getItem(store, dataDir, id), bodyChanged };
}

async function deleteItem(store, dataDir, id) {
  const rows = await store.read('memory_items');
  const item = rows.find((r) => r.id === id);
  if (!item) return { deleted: 0 };
  // 正文先备份（可手工恢复），再删行与 targets
  try {
    const src = bodyFileAbs(dataDir, item.slug);
    if (fs.existsSync(src)) {
      const dir = backupDirOf(dataDir);
      fs.mkdirSync(dir, { recursive: true });
      const stamp = nowStr().replace(/[^0-9]/g, '').slice(0, 14);
      fs.copyFileSync(src, path.join(dir, stamp + '-' + item.slug + '.md'));
    }
  } catch (e) { }
  await store.remove('memory_targets', (t) => t.item_id === id);
  const n = await store.remove('memory_items', (r) => r.id === id);
  try { fs.unlinkSync(bodyFileAbs(dataDir, item.slug)); } catch (e) { }
  return { deleted: n };
}

function mapAdoptedKind(scanItem) {
  if (scanItem.kind === 'skill') return 'skill';
  if (scanItem.kind === 'memory') return 'note';
  if (scanItem.locationId && scanItem.locationId.indexOf('project:') === 0) return 'instruction';
  return 'instruction';
}
function mapAdoptedScope(scanItem) {
  if (scanItem.projectId) return 'project';
  if (String(scanItem.locationId || '').indexOf('shared') === 0) return 'shared';
  return 'user';
}

/**
 * 纳管扫描条目（只接受服务端扫描快照里的条目）
 * @param {Store} store
 * @param {string} dataDir
 * @param {Array} scanItems 来自 memory.buildSnapshot / 缓存快照的 items（含 body）
 * @returns {{created:number,skipped:number,failed:number,results:Array}}
 */
async function adoptItems(store, dataDir, scanItems) {
  const created = [];
  const skipped = [];
  const failed = [];
  const rows = await store.read('memory_items');
  for (const s of scanItems || []) {
    const body = normalizeBody(s.body);
    if (!body) { failed.push({ id: s.id, error: '扫描条目没有正文' }); continue; }
    const originPath = String(s.path || s.sourcePath || '');
    const originHash = sha256(body);
    const dup = rows.some((r) => r.origin_path === originPath && r.origin_hash === originHash);
    if (dup) { skipped.push({ id: s.id, title: s.title, reason: '已纳管过相同来源' }); continue; }
    const res = await createItem(store, dataDir, {
      title: s.title,
      description: s.description || '',
      kind: mapAdoptedKind(s),
      scope: mapAdoptedScope(s),
      project_id: s.projectId || '',
      tags: '',
      body: body,
      source_kind: 'adopted',
      origin_tool: (s.toolIds || [])[0] || '',
      origin_path: originPath,
      origin_hash: originHash,
      risk: guessRisk(body)
    });
    if (res.error) { failed.push({ id: s.id, title: s.title, error: res.error }); continue; }
    created.push({ id: res.item.id, scanId: s.id, title: res.item.title });
  }
  return { created: created.length, skipped: skipped.length, failed: failed.length, items: created, skippedItems: skipped, failedItems: failed };
}

async function decideSuggestion(store, id, status, note, meta) {
  const want = ['new', 'accepted', 'ignored'].indexOf(status) >= 0 ? status : 'new';
  const now = nowStr();
  const rows = await store.read('memory_suggestions');
  const old = rows.find((r) => r.id === id) || {};
  const row = {
    id: id,
    type: (meta && meta.type) || old.type || '',
    status: want,
    title: (meta && meta.title) || old.title || '',
    note: oneLine(note, 500),
    payload: (meta && meta.payload) ? JSON.stringify(meta.payload) : (old.payload || '{}'),
    decided_at: want === 'new' ? '' : now,
    created_at: old.created_at || now,
    updated_at: now
  };
  await store.upsert('memory_suggestions', 'id', id, row);
  return row;
}

async function getSuggestionDecisions(store) {
  const rows = await store.read('memory_suggestions');
  const out = {};
  for (const r of rows) out[r.id] = { status: r.status, note: r.note, decided_at: r.decided_at };
  return out;
}

/** 记录当日体检快照（一天一行，upsert；保留最近 60 天） */
async function recordHealthSnapshot(store, snap) {
  try {
    const stats = snap.stats || {};
    const health = snap.health || {};
    const day = nowStr().slice(0, 10);
    const unmanaged = (snap.suggestions || []).filter((x) => x.type === 'unmanaged')
      .reduce((n, x) => n + ((x.payload && x.payload.itemIds) || []).length, 0);
    const now = nowStr();
    const rows = await store.read('memory_health');
    const old = rows.find((r) => r.id === day) || {};
    const row = {
      id: day, day: day,
      score: String(health.score == null ? '' : health.score),
      label: String(health.label || ''),
      item_count: String(stats.itemCount || 0),
      public_count: String(stats.publicItemCount || 0),
      duplicate_clusters: String(stats.duplicateClusterCount || 0),
      orphan_count: String(stats.orphanCount || 0),
      unmanaged_count: String(unmanaged || 0),
      scanned_files: String(stats.scannedFiles || 0),
      created_at: old.created_at || now, updated_at: now
    };
    await store.upsert('memory_health', 'id', day, row);
    const all = await store.read('memory_health');
    const cutoff = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    for (const r of all) if (String(r.day || r.id) < cutoff) await store.remove('memory_health', (x) => x.id === r.id);
    return row;
  } catch (e) {
    return null;
  }
}

/** 最近 N 天的体检趋势（按日期升序） */
async function getHealthTrend(store, days) {
  const n = Math.max(1, Math.min(60, Number(days) || 14));
  const rows = (await store.read('memory_health')).slice().sort((a, b) => String(a.day).localeCompare(String(b.day)));
  const out = rows.slice(-n).map((r) => ({
    day: r.day, score: Number(r.score || 0), label: r.label,
    itemCount: Number(r.item_count || 0), publicCount: Number(r.public_count || 0),
    duplicateClusters: Number(r.duplicate_clusters || 0), orphanCount: Number(r.orphan_count || 0),
    unmanagedCount: Number(r.unmanaged_count || 0)
  }));
  return out;
}

/**
 * 规则库 → 记忆库单向桥接（M12.5）：
 * M11 rules 仍是分发权威；这里把规则正文纳管成记忆条目，便于统一查看/重复检测。
 * 以 origin_path = 'rule:<slug>' 幂等，正文变化时更新。
 */
async function importRules(store, dataDir) {
  const rules = await store.read('rules');
  const items = await store.read('memory_items');
  const created = []; const updated = []; const skipped = []; const failed = [];
  for (const r of rules) {
    if (String(r.enabled) === '0') { skipped.push({ slug: r.slug, reason: '规则已停用' }); continue; }
    let body = '';
    try { body = fs.readFileSync(path.join(dataDir, 'rules', r.slug + '.md'), 'utf8'); }
    catch (e) { failed.push({ slug: r.slug, error: '规则正文文件不存在' }); continue; }
    body = normalizeBody(body);
    if (!body) { skipped.push({ slug: r.slug, reason: '正文为空' }); continue; }
    const originPath = 'rule:' + r.slug;
    const hash = sha256(body);
    const targets = String(r.targets || '').split(',').map((x) => x.trim())
      .filter((t) => TARGET_TYPES.indexOf(t) >= 0);
    const ex = items.find((x) => x.origin_path === originPath);
    if (!ex) {
      const res = await createItem(store, dataDir, {
        title: r.name || r.slug, description: r.description || '',
        kind: 'rule', scope: 'user', tags: 'rulesync',
        targets: targets, body: body,
        source_kind: 'imported', origin_tool: 'rulesync',
        origin_path: originPath, origin_hash: hash, risk: guessRisk(body)
      });
      if (res.error) failed.push({ slug: r.slug, error: res.error });
      else created.push({ slug: r.slug, id: res.item.id, title: res.item.title });
    } else if (ex.origin_hash !== hash) {
      const res = await updateItem(store, dataDir, ex.id, {
        title: r.name || r.slug, description: r.description || '',
        body: body, targets: targets
      });
      if (res.error) failed.push({ slug: r.slug, error: res.error });
      else { updated.push({ slug: r.slug, id: ex.id }); }
    } else {
      skipped.push({ slug: r.slug, reason: '已同步且内容一致' });
    }
  }
  return { created: created.length, updated: updated.length, skipped: skipped.length,
    failed: failed.length, items: created, updatedItems: updated, skippedItems: skipped, failedItems: failed };
}

function stats(store) {
  return (async () => {
    const rows = await store.read('memory_items');
    const by = { kind: {}, scope: {}, status: {}, enabled: 0 };
    for (const r of rows) {
      by.kind[r.kind] = (by.kind[r.kind] || 0) + 1;
      by.scope[r.scope] = (by.scope[r.scope] || 0) + 1;
      by.status[r.status] = (by.status[r.status] || 0) + 1;
      if (String(r.enabled) === '1') by.enabled++;
    }
    return { total: rows.length, enabled: by.enabled, byKind: by.kind, byScope: by.scope, byStatus: by.status };
  })();
}

module.exports = {
  KINDS, KIND_LABELS, SCOPES, SCOPE_LABELS, STATUSES, STATUS_LABELS,
  TARGET_TYPES, TARGET_LABELS, TARGET_STATUSES,
  SLUG_RE, MAX_BODY,
  sha256, normalizeBody, slugify, guessRisk,
  bodyFileAbs, backupDirOf, buildBodyFile, parseBodyFile, validateInput,
  listItems, listItemsFull, getItem, createItem, updateItem, deleteItem, adoptItems, stats,
  decideSuggestion, getSuggestionDecisions,
  recordHealthSnapshot, getHealthTrend, importRules
};
