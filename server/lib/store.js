/**
 * store.js —— CSV 表存储层
 *
 * 职责：
 *  1. 按 docs/02-数据字典.md 维护各表表头（缺列自动补齐，未知列保留）
 *  2. 原子写（tmp → fsync → rename），写坏不留半截文件
 *  3. 自动备份到 backups/（30 分钟节流，最多保留 50 份/表）
 *  4. 同表写入串行化（内存写锁），避免并发覆盖
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const csv = require('./csv');
const { newId, nowStr } = require('./util');

// ---------------- 表结构定义（唯一事实来源：docs/02-数据字典.md）----------------
const SCHEMA = {
  projects: [
    'id', 'name', 'folder_path', 'repo_url', 'repo_type', 'category', 'tags',
    'team_id', 'group_id', 'schedule_enabled', 'schedule_order',
    'priority', 'status', 'goal', 'next_action',
    'scan_enabled', 'is_demo',
    'health', 'health_label', 'auto_summary',
    'last_scan_at', 'last_commit_at', 'last_commit_msg',
    'branch', 'dirty_count', 'ahead', 'behind',
    'file_count', 'code_lines', 'last_modified_files',
    'is_git', 'path_valid',
    'created_at', 'updated_at', 'favorite'
  ],
  tasks: [
    'id', 'project_id', 'title', 'type', 'priority', 'status',
    'goal', 'acceptance', 'due', 'start_date',
    'model_hint', 'complexity', 'dispatch_channel',
    'session_id',
    'last_run_at', 'last_result', 'run_count', 'is_demo',
    'completed_at', 'archived_at',
    'created_at', 'updated_at'
  ],
  commits: [
    'id', 'project_id', 'hash', 'short_hash', 'author', 'email', 'date',
    'message', 'body', 'files_changed', 'insertions', 'deletions', 'created_at'
  ],
  scans: [
    'id', 'project_id', 'scanned_at', 'trigger',
    'file_count', 'code_lines', 'new_changes',
    'branch', 'last_commit_hash', 'dirty_count', 'ahead', 'behind',
    'health', 'summary', 'duration_ms'
  ],
  night_runs: [
    'id', 'started_at', 'finished_at', 'trigger',
    'scanned_projects', 'executed_tasks', 'succeeded', 'failed', 'analyzed_projects',
    'task_ids', 'summary'
  ],
  architectures: [
    'id', 'project_id', 'status', 'source_files', 'summary', 'mermaid',
    'analysis_md', 'channel', 'error', 'created_at', 'updated_at'
  ],
  analyses: [
    'id', 'project_id', 'status', 'summary', 'software', 'functionality',
    'security', 'efficiency', 'metrics', 'score', 'risks', 'suggestions',
    'raw', 'channel', 'error', 'created_at', 'updated_at'
  ],
  feature_queue: [
    'id', 'project_id', 'title', 'description', 'status', 'priority', 'complexity',
    'depends_on', 'ai_summary', 'dev_prompt', 'sort_order', 'assessed_at',
    'is_demo', 'created_at', 'updated_at'
  ],
  // 规则库（Rule Sync，v1.9）：正文在 data/rules/<slug>.md，本表只存元数据
  rules: [
    'id', 'slug', 'name', 'description', 'targets', 'content_hash',
    'enabled', 'last_sync_at', 'created_at', 'updated_at'
  ],
  rule_syncs: [
    'id', 'rule_id', 'target', 'status', 'target_path', 'synced_hash',
    'synced_at', 'checked_at', 'detail', 'error', 'created_at', 'updated_at'
  ],
  // 统一记忆库（Memory Hub，M12.2）：正文在 data/memory/<slug>.md，本表只存元数据
  memory_items: [
    'id', 'kind', 'slug', 'title', 'description', 'scope', 'project_id', 'tags',
    'source_kind', 'origin_tool', 'origin_path', 'origin_hash', 'body_path',
    'content_hash', 'status', 'enabled', 'risk', 'created_at', 'updated_at'
  ],
  memory_targets: [
    'id', 'item_id', 'target', 'status', 'synced_hash', 'target_path',
    'last_sync_at', 'error', 'detail', 'created_at', 'updated_at'
  ],
  // 记忆扫描来源缓存（M12.3）：每次盘点后覆盖写，只记路径/哈希/条目数
  memory_sources: [
    'id', 'tool', 'location_id', 'project_id', 'scope', 'path',
    'exists', 'item_count', 'file_hash', 'scanned_at'
  ],
  // 建议决策（M12.4）：建议动态生成，这里只持久化 accepted/ignored 决策
  memory_suggestions: [
    'id', 'type', 'status', 'title', 'note', 'payload',
    'decided_at', 'created_at', 'updated_at'
  ],
  // 记忆体检每日快照（M12.5）：一天一行，保留最近 60 天
  memory_health: [
    'id', 'day', 'score', 'label', 'item_count', 'public_count',
    'duplicate_clusters', 'orphan_count', 'unmanaged_count', 'scanned_files',
    'created_at', 'updated_at'
  ],
  // 灵感捕捉（v1.9）：原文记录、归类条目与项目备注
  inspirations: [
    'id', 'raw_text', 'status', 'requested_project_id', 'summary',
    'channel', 'provider', 'model', 'raw_output', 'error', 'created_at', 'updated_at'
  ],
  inspiration_items: [
    'id', 'inspiration_id', 'project_id', 'kind', 'target_id',
    'title', 'detail', 'priority', 'task_type', 'acceptance', 'reason', 'created_at'
  ],
  project_notes: [
    'id', 'project_id', 'title', 'content', 'source_inspiration_id', 'created_at', 'updated_at'
  ],
  // 甘特图与会议纪要（v2.2）：任务、变更审计、会议纪要、结论与变更建议
  gantt_tasks: [
    'id', 'project_id', 'title', 'start_date', 'end_date', 'progress', 'status',
    'note', 'source', 'source_meeting_id', 'sort_order', 'created_at', 'updated_at'
  ],
  gantt_changes: [
    'id', 'project_id', 'task_id', 'task_title', 'source', 'meeting_id', 'change_id',
    'action', 'before_json', 'after_json', 'summary', 'created_at'
  ],
  meetings: [
    'id', 'project_id', 'title', 'meeting_date', 'attendees', 'source_name', 'raw_text',
    'status', 'summary', 'raw_output', 'channel', 'provider', 'model', 'error',
    'applied_at', 'created_at', 'updated_at'
  ],
  meeting_items: [
    'id', 'meeting_id', 'project_id', 'kind', 'title', 'detail', 'evidence', 'created_at'
  ],
  meeting_changes: [
    'id', 'meeting_id', 'project_id', 'action', 'task_id', 'title', 'start_date', 'end_date',
    'progress', 'status', 'note', 'reason', 'evidence', 'state', 'applied_at', 'result_task_id',
    'before_json', 'after_json', 'created_at', 'updated_at'
  ],
  // 用户反馈（v2.1）：插件 / 网页端提交的使用建议，匿名、只存正文与来源
  feedback: ['id', 'content', 'source', 'created_at'],
  // 甘特图里程碑与问题（v2.2）：时间轴任务复用 tasks.csv，本表存里程碑与当前遇到的问题
  gantt_items: [
    'id', 'project_id', 'kind', 'title', 'detail', 'start_date', 'end_date',
    'status', 'severity', 'owner', 'created_at', 'updated_at'
  ],
  // 团队（个人工作视图）：单操作者本地记录自己所属的团队，项目通过 team_id 归属团队
  teams: ['id', 'name', 'description', 'role', 'is_demo', 'created_at', 'updated_at'],
  // 项目组（v2.2）：每个团队下可配置多个项目组；组内项目按串行 / 并行模式排期
  project_groups: [
    'id', 'team_id', 'name', 'description', 'schedule_mode', 'parallel_limit',
    'sort_order', 'created_at', 'updated_at'
  ],
  settings: ['key', 'value', 'updated_at']
};

const TABLE_FILE = {
  projects: 'projects.csv',
  tasks: 'tasks.csv',
  commits: 'commits.csv',
  scans: 'scans.csv',
  night_runs: 'night_runs.csv',
  architectures: 'architectures.csv',
  analyses: 'analyses.csv',
  feature_queue: 'feature_queue.csv',
  rules: 'rules.csv',
  rule_syncs: 'rule_syncs.csv',
  memory_items: 'memory_items.csv',
  memory_targets: 'memory_targets.csv',
  memory_sources: 'memory_sources.csv',
  memory_suggestions: 'memory_suggestions.csv',
  memory_health: 'memory_health.csv',
  inspirations: 'inspirations.csv',
  inspiration_items: 'inspiration_items.csv',
  project_notes: 'project_notes.csv',
  gantt_tasks: 'gantt_tasks.csv',
  gantt_changes: 'gantt_changes.csv',
  meetings: 'meetings.csv',
  meeting_items: 'meeting_items.csv',
  meeting_changes: 'meeting_changes.csv',
  feedback: 'feedback.csv',
  gantt_items: 'gantt_items.csv',
  teams: 'teams.csv',
  project_groups: 'project_groups.csv',
  settings: 'settings.csv'
};

class Store {
  /**
   * @param {string} dataDir  数据目录绝对路径
   * @param {string} backupDir 备份目录绝对路径
   */
  constructor(dataDir, backupDir) {
    this.dataDir = dataDir;
    this.backupDir = backupDir;
    this.cache = new Map();       // tableName -> { rows, headers, mtime }
    this.locks = new Map();       // tableName -> Promise
    this.lastBackup = new Map();  // tableName -> timestamp
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
  }

  fileOf(table) {
    return path.join(this.dataDir, TABLE_FILE[table] || (table + '.csv'));
  }

  headersOf(table) {
    return (SCHEMA[table] || []).slice();
  }

  /**
   * 读取表（带缓存：按文件 mtime 判断）
   * @returns {Promise<Object[]>}
   */
  async read(table) {
    const file = this.fileOf(table);
    let st = null;
    try { st = await fsp.stat(file); } catch (e) {
      // 只有「文件不存在」才是真正的空表。EIO / EACCES / EMFILE / Windows 上文件被占用
      // 这类错误若也被吞成 []，后果不是「读到空」，而是**下一次写会拿空数组当全表**：
      // append/update/remove 都是「读整表 → 改 → 写整表」，一次误判就能把整张 CSV 覆盖成
      // 一两行，而备份有 30 分钟节流、最多回退 30 分钟。读失败必须让调用方看见错误。
      if (e && e.code === 'ENOENT') return [];
      throw e;
    }
    if (!st) return [];

    const cached = this.cache.get(table);
    if (cached && cached.mtime === st.mtimeMs) return cached.rows;

    let text = '';
    try { text = await fsp.readFile(file, 'utf8'); } catch (e) {
      if (e && e.code === 'ENOENT') return [];   // stat 之后、读之前被删：确实是空
      throw e;
    }
    const parsed = csv.parse(text);
    if (parsed.length === 0) return [];

    const fileHeaders = parsed[0].map(h => String(h || '').trim()).filter(Boolean);
    const schemaHeaders = this.headersOf(table);
    // 合并表头：字典列在前，文件中多出的未知列保留在后
    const merged = schemaHeaders.slice();
    for (const h of fileHeaders) if (h && !merged.includes(h)) merged.push(h);

    const rows = csv.toObjects(parsed);
    // 补齐缺失列
    for (const r of rows) for (const h of merged) if (!(h in r)) r[h] = '';

    const entry = { rows, headers: merged, mtime: st.mtimeMs };
    this.cache.set(table, entry);
    return rows;
  }

  /**
   * 写入整表（原子写 + 备份 + 缓存更新）
   * @param {string} table
   * @param {Object[]} rows
   * @param {string[]} [headers] 不传则自动推导（字典列 + 数据中出现的新列）
   */
  async write(table, rows, headers) {
    return this._withLock(table, async () => {
      const file = this.fileOf(table);
      let hs = headers && headers.length ? headers.slice() : this.headersOf(table);
      // 数据中出现的未知列也要保留
      const seen = new Set(hs);
      for (const r of rows) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); hs.push(k); }
      if (hs.length === 0 && rows.length) hs = Object.keys(rows[0]);

      const text = csv.stringify(hs, rows);
      await this._backup(table, file);

      const tmp = file + '.' + process.pid + '.tmp';
      const fh = await fsp.open(tmp, 'w');
      try {
        await fh.writeFile(text, 'utf8');
        await fh.sync();
      } finally {
        await fh.close();
      }
      await fsp.rename(tmp, file);

      const st = await fsp.stat(file).catch(() => null);
      this.cache.set(table, { rows, headers: hs, mtime: st ? st.mtimeMs : Date.now() });
      return rows.length;
    });
  }

  /** 追加行（读-改-写，走写锁）
   * @param {string} table
   * @param {Object[]} newRows
   * @param {Object} [opts]
   * @param {string} [opts.dedupeKey]  按此列做去重（并发场景下避免重复入库）
   * @returns {Promise<number>} 实际新增的行数
   */
  async append(table, newRows, opts) {
    if (!Array.isArray(newRows) || newRows.length === 0) return 0;
    return this._withLock(table, async () => {
      const rows = await this._readNoLock(table);
      const hs = this._headersNoLock(table, rows);
      const now = nowStr();
      const dedupeKey = opts && opts.dedupeKey;
      const existKeys = dedupeKey
        ? new Set(rows.map(r => r[dedupeKey]).filter(v => v !== undefined && v !== '' && v !== null))
        : null;
      let added = 0;
      for (const r of newRows) {
        if (dedupeKey && r[dedupeKey] && existKeys.has(r[dedupeKey])) continue;
        if (!r.id && hs.includes('id')) r.id = newId();
        if (hs.includes('created_at') && !r.created_at) r.created_at = now;
        for (const h of hs) if (!(h in r)) r[h] = '';
        rows.push(r);
        if (dedupeKey && r[dedupeKey]) existKeys.add(r[dedupeKey]);
        added++;
      }
      if (added > 0) await this._writeNoLock(table, rows, hs);
      return added;
    });
  }

  /** 更新匹配的行；matcher(row) 返回 true 则应用 patch */
  async update(table, matcher, patch) {
    return this._withLock(table, async () => {
      const rows = await this._readNoLock(table);
      const hs = this._headersNoLock(table, rows);
      let n = 0;
      for (const r of rows) {
        let hit = false;
        try { hit = matcher(r); } catch (e) { hit = false; }
        if (hit) {
          Object.assign(r, typeof patch === 'function' ? patch(r) : patch);
          if (hs.includes('updated_at')) r.updated_at = nowStr();
          n++;
        }
      }
      if (n) await this._writeNoLock(table, rows, hs);
      return n;
    });
  }

  /** 删除匹配行，返回删除数量 */
  async remove(table, matcher) {
    return this._withLock(table, async () => {
      const rows = await this._readNoLock(table);
      const hs = this._headersNoLock(table, rows);
      const keep = [];
      let n = 0;
      for (const r of rows) {
        let hit = false;
        try { hit = matcher(r); } catch (e) { hit = false; }
        if (hit) n++; else keep.push(r);
      }
      if (n) await this._writeNoLock(table, keep, hs);
      return n;
    });
  }

  /** 单行 upsert（按 key 字段匹配） */
  async upsert(table, keyField, keyValue, row) {
    return this._withLock(table, async () => {
      const rows = await this._readNoLock(table);
      const hs = this._headersNoLock(table, rows);
      let idx = rows.findIndex(r => String(r[keyField]) === String(keyValue));
      const now = nowStr();
      if (idx < 0) {
        const nr = Object.assign({}, row);
        nr[keyField] = keyValue;
        if (hs.includes('id') && !nr.id) nr.id = newId();
        if (hs.includes('created_at') && !nr.created_at) nr.created_at = now;
        for (const h of hs) if (!(h in nr)) nr[h] = '';
        rows.push(nr);
        idx = rows.length - 1;
      } else {
        Object.assign(rows[idx], row);
        if (hs.includes('updated_at')) rows[idx].updated_at = now;
        for (const h of hs) if (!(h in rows[idx])) rows[idx][h] = '';
      }
      await this._writeNoLock(table, rows, hs);
      return rows[idx];
    });
  }

  /**
   * 批量按 key upsert：一次锁、一次整表写。
   * 与逐条 upsert 的差别只有写盘次数 —— 逐条是 N 次「读整表 → 序列化 → fsync → rename」，
   * 这里是 1 次。语义逐条对齐 upsert：命中则合并字段并刷新 updated_at，未命中则补全新列后追加。
   * @param {string} table
   * @param {string} keyField
   * @param {Object[]} entries 每项都带 keyField
   * @returns {Promise<number>} 处理的条目数
   */
  async upsertMany(table, keyField, entries) {
    if (!Array.isArray(entries) || entries.length === 0) return 0;
    return this._withLock(table, async () => {
      const rows = await this._readNoLock(table);
      const hs = this._headersNoLock(table, rows);
      const now = nowStr();
      const idx = new Map();
      rows.forEach((r, i) => idx.set(String(r[keyField]), i));
      for (const e of entries) {
        const k = String(e[keyField]);
        const i = idx.get(k);
        if (i === undefined) {
          const nr = Object.assign({}, e);
          if (hs.includes('id') && !nr.id) nr.id = newId();
          if (hs.includes('created_at') && !nr.created_at) nr.created_at = now;
          for (const h of hs) if (!(h in nr)) nr[h] = '';
          rows.push(nr);
          idx.set(k, rows.length - 1);
        } else {
          Object.assign(rows[i], e);
          if (hs.includes('updated_at')) rows[i].updated_at = now;
          for (const h of hs) if (!(h in rows[i])) rows[i][h] = '';
        }
      }
      await this._writeNoLock(table, rows, hs);
      return entries.length;
    });
  }

  /** 各表记录数 */
  async counts() {
    const out = {};
    for (const t of Object.keys(TABLE_FILE)) {
      try { out[t] = (await this.read(t)).length; } catch (e) { out[t] = -1; }
    }
    return out;
  }

  // ---------------- 内部方法（调用方必须已持锁）----------------
  async _readNoLock(table) {
    const cached = this.cache.get(table);
    if (cached) return cached.rows;
    const file = this.fileOf(table);
    let text = '';
    try { text = await fsp.readFile(file, 'utf8'); } catch (e) {
      // 与 read() 同一条纪律：ENOENT 才是空表，其余错误必须抛。
      // 这条更关键 —— 它在写锁里，返回 [] 意味着接下来的整表重写会把数据清空。
      if (e && e.code === 'ENOENT') return [];
      throw e;
    }
    const parsed = csv.parse(text);
    if (!parsed.length) return [];
    const rows = csv.toObjects(parsed);
    const hs = this._headersNoLock(table, rows);
    for (const r of rows) for (const h of hs) if (!(h in r)) r[h] = '';
    return rows;
  }

  _headersNoLock(table, rows) {
    const cached = this.cache.get(table);
    const base = (cached && cached.headers) ? cached.headers : this.headersOf(table);
    const merged = base.slice();
    const seen = new Set(merged);
    for (const r of rows) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); merged.push(k); }
    return merged;
  }

  async _writeNoLock(table, rows, headers) {
    const file = this.fileOf(table);
    let hs = headers && headers.length ? headers : this._headersNoLock(table, rows);
    const text = csv.stringify(hs, rows);
    await this._backup(table, file);
    const tmp = file + '.' + process.pid + '.tmp';
    const fh = await fsp.open(tmp, 'w');
    try { await fh.writeFile(text, 'utf8'); await fh.sync(); } finally { await fh.close(); }
    await fsp.rename(tmp, file);
    const st = await fsp.stat(file).catch(() => null);
    this.cache.set(table, { rows, headers: hs, mtime: st ? st.mtimeMs : Date.now() });
  }

  /** 备份：30 分钟节流 */
  async _backup(table, file) {
    try {
      const last = this.lastBackup.get(table) || 0;
      if (Date.now() - last < 30 * 60 * 1000) return;
      const exists = fs.existsSync(file);
      if (!exists) return;
      const ts = new Date();
      const p = (n) => String(n).padStart(2, '0');
      const stamp = `${ts.getFullYear()}${p(ts.getMonth() + 1)}${p(ts.getDate())}-${p(ts.getHours())}${p(ts.getMinutes())}${p(ts.getSeconds())}`;
      await fsp.mkdir(this.backupDir, { recursive: true });
      await fsp.copyFile(file, path.join(this.backupDir, `${table}-${stamp}.csv`));
      this.lastBackup.set(table, Date.now());
      await this._pruneBackups(table);
    } catch (e) { /* 备份失败不阻塞主流程 */ }
  }

  /** 每表最多保留 50 份备份 */
  async _pruneBackups(table) {
    try {
      const files = await fsp.readdir(this.backupDir);
      const mine = files.filter(f => f.startsWith(table + '-') && f.endsWith('.csv')).sort();
      while (mine.length > 50) {
        const old = mine.shift();
        await fsp.unlink(path.join(this.backupDir, old)).catch(() => { });
      }
    } catch (e) { /* ignore */ }
  }

  /** 同表写操作串行化 */
  _withLock(table, fn) {
    const prev = this.locks.get(table) || Promise.resolve();
    const next = prev.then(fn, fn); // 前一个失败也要继续
    this.locks.set(table, next.then(() => { }, () => { }));
    return next;
  }

  /** 供测试：清空缓存 */
  clearCache() { this.cache.clear(); }
}

module.exports = { Store, SCHEMA, TABLE_FILE };
