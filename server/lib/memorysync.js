/**
 * memorysync.js —— 记忆分发适配器（Memory Hub，M12.3）
 *
 * 把记忆库条目（memory_items / memory_targets）安全分发到各个记忆载体：
 *   - markdown-section：共享 agents / DSH / Kimi / ZCode / TRAE 用户规则 / 项目 AGENTS.md
 *   - whole-file：CodeBuddy 规则（~/.codebuddy/rules/<slug>.md）
 *   - skill-dir：项目 .agents/skills/<slug>/SKILL.md
 *
 * 铁律（沿用 rulesync 的写入纪律）：
 *  1) 写前必须预览（preview 返回 diff / 风险 / 冲突哈希）；
 *  2) 先备份后写（data/memory-backups/sync/<时间戳>/…）；原子写（tmp → rename）；
 *  3) 幂等：内容一致一个字节都不写；预览后目标被外部改动 → 拒绝写入（乐观锁）；
 *  4) 只写白名单目标；目标为符号链接一律拒绝；不自动 commit；
 *  5) 测试通道：ctx.homeDir / PM_MEMORY_HOME 重定向沙箱，ctx.dataDir 指定备份与 CSV 目录。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { nowStr } = require('./util');
const memorylib = require('./memorylib');

const SECTION_TARGETS = ['shared-agents', 'dsh-global', 'kimi-global', 'zcode-global', 'trae-user', 'project-agents'];
const WHOLE_FILE_TARGETS = ['codebuddy-rule'];
const SKILL_TARGETS = ['project-agents-skills'];
const ALL_TARGETS = SECTION_TARGETS.concat(WHOLE_FILE_TARGETS, SKILL_TARGETS);
const PREVIEW_LIMIT = 6000;

function sha256(text) {
  return crypto.createHash('sha256').update(String(text == null ? '' : text), 'utf8').digest('hex');
}
function oneLine(s, n) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n || 300);
}
function safeReadText(file, maxBytes) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(Math.min(st.size, maxBytes || 1024 * 1024));
    try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
    return buf.toString('utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw e;
  }
}
function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp.' + process.pid;
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, text, 0, 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
function isSymlink(p) {
  try { return fs.lstatSync(p).isSymbolicLink(); } catch (e) { return false; }
}
function homeOf(ctx) {
  return path.resolve(ctx.homeDir || process.env.PM_MEMORY_HOME || require('os').homedir());
}
function displayPath(abs, home) {
  const h = home || homeOf({});
  return String(abs || '').startsWith(h) ? '~' + String(abs).slice(h.length) : String(abs || '');
}
function projectOf(ctx, item) {
  if (!item.project_id) return null;
  return (ctx.projects || []).find((p) => p.id === item.project_id) || null;
}

/** 目标 → 绝对路径；返回 {error} 表示不适用/不允许 */
function targetPath(target, item, ctx) {
  const home = homeOf(ctx);
  const slug = item.slug;
  if (SECTION_TARGETS.indexOf(target) >= 0) {
    if (target === 'shared-agents') return { file: path.join(home, '.agents', 'AGENTS.md'), scope: 'user' };
    if (target === 'dsh-global') return { file: path.join(home, '.dsh', 'AGENTS.md'), scope: 'user' };
    if (target === 'kimi-global') return { file: path.join(home, '.kimi-code', 'AGENTS.md'), scope: 'user' };
    if (target === 'zcode-global') return { file: path.join(home, '.zcode', 'AGENTS.md'), scope: 'user' };
    if (target === 'trae-user') return { file: path.join(home, '.trae', 'user_rules.md'), scope: 'user' };
    if (target === 'project-agents') {
      const p = projectOf(ctx, item);
      if (!p) return { error: '未关联项目，无法写入项目 AGENTS.md' };
      if (!p.folder_path) return { error: '项目未登记本地路径' };
      return { file: path.join(p.folder_path, 'AGENTS.md'), scope: 'project', project: p };
    }
  }
  if (target === 'codebuddy-rule') {
    if (!memorylib.SLUG_RE.test(String(slug || ''))) return { error: 'slug 不合法，无法生成规则文件名' };
    return { file: path.join(home, '.codebuddy', 'rules', slug + '.md'), scope: 'user' };
  }
  if (target === 'project-agents-skills') {
    if (!memorylib.SLUG_RE.test(String(slug || ''))) return { error: 'slug 不合法，无法生成技能目录名' };
    const p = projectOf(ctx, item);
    if (!p) return { error: '未关联项目，无法写入项目技能目录' };
    if (!p.folder_path) return { error: '项目未登记本地路径' };
    return { file: path.join(p.folder_path, '.agents', 'skills', slug, 'SKILL.md'), scope: 'project', project: p };
  }
  return { error: '未知分发目标：' + target };
}

function buildSectionText(item) {
  const body = memorylib.normalizeBody(item.body);
  return '## ' + oneLine(item.title, 200) + '\n\n' + body + '\n';
}
function buildWholeFileText(item) {
  const desc = oneLine(item.description || item.title, 300);
  return '---\ndescription: ' + JSON.stringify(desc) + '\nalwaysApply: true\n---\n\n# ' + oneLine(item.title, 200) + '\n\n' + memorylib.normalizeBody(item.body) + '\n';
}
function buildSkillFileText(item) {
  const name = String(item.slug || 'memory').slice(0, 80);
  const desc = oneLine(item.description || item.title, 300);
  return '---\nname: ' + name + '\ndescription: ' + JSON.stringify(desc) + '\n---\n\n' + memorylib.normalizeBody(item.body) + '\n';
}

function wantedText(target, item) {
  if (SECTION_TARGETS.indexOf(target) >= 0) return { kind: 'section', managed: buildSectionText(item) };
  if (WHOLE_FILE_TARGETS.indexOf(target) >= 0) return { kind: 'whole', managed: buildWholeFileText(item) };
  if (SKILL_TARGETS.indexOf(target) >= 0) return { kind: 'skill', managed: buildSkillFileText(item) };
  return null;
}

/** 在 Markdown 文本里定位二级标题小节；返回 {start,end,text} 或 null（行号/字符偏移均给出） */
function findSection(text, title) {
  const src = String(text || '').replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  const want = String(title || '').trim();
  let startLine = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = /^##\s+(.+?)\s*$/.exec(lines[i]);
    if (!m) continue;
    if (m[1].trim() !== want) continue;
    startLine = i;
    break;
  }
  if (startLine < 0) return null;
  let endLine = lines.length;
  for (let i = startLine + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) { endLine = i; break; }
  }
  return { start: startLine, end: endLine, text: lines.slice(startLine, endLine).join('\n') };
}

function mergeSection(text, title, sectionText) {
  const src = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const found = findSection(src, title);
  if (found) {
    const lines = src.split('\n');
    lines.splice(found.start, found.end - found.start, sectionText.replace(/\s+$/, ''));
    return lines.join('\n').replace(/\s+$/, '') + '\n';
  }
  const base = src.replace(/\s+$/, '');
  if (!base) return sectionText;
  return base + '\n\n' + sectionText;
}

function gitInfo(folder, file) {
  try {
    if (!folder) return null;
    if (!fs.existsSync(path.join(folder, '.git'))) return { isRepo: false, ignored: false };
    const cp = require('child_process');
    const rel = path.relative(folder, file) || path.basename(file);
    let ignored = false;
    try {
      cp.execFileSync('git', ['-C', folder, 'check-ignore', '-q', '--', rel], { timeout: 3000, stdio: 'ignore' });
      ignored = true;
    } catch (e) { ignored = false; }
    return { isRepo: true, ignored: ignored };
  } catch (e) { return null; }
}

function riskOf(item, target, git) {
  const risk = [];
  if (target === 'project-agents' || target === 'project-agents-skills') {
    risk.push('写项目文件会进 git，请确认是否要提交');
    if (git && git.isRepo && git.ignored) risk.push('该文件在 .gitignore 中（本机私有）');
    if (git && git.isRepo && !git.ignored) risk.push('该文件会被 git 跟踪，团队/跨机器可见');
  } else {
    risk.push('将写入本机 AI 工具全局文件');
  }
  if (item.risk === 'local') risk.push('正文含本机路径');
  if (item.risk === 'sensitive') risk.push('正文疑似含敏感信息，确认不要提交到仓库');
  return risk;
}

function previewResult(item, target, ctx) {
  const tp = targetPath(target, item, ctx);
  const base = {
    key: item.id + '|' + target,
    itemId: item.id, itemTitle: item.title, itemSlug: item.slug,
    target: target, targetLabel: memorylib.TARGET_LABELS[target] || target,
    scope: item.scope, projectId: item.project_id || ''
  };
  if (tp.error) return Object.assign(base, { action: 'skipped', reason: tp.error, risk: [], path: '' });
  const home = homeOf(ctx);
  if (isSymlink(tp.file)) return Object.assign(base, { action: 'skipped', reason: '目标为符号链接，已跳过（防越界）', risk: [], path: displayPath(tp.file, home) });
  const wt = wantedText(target, item);
  const managed = wt.managed;
  const managedHash = sha256(memorylib.normalizeBody(managed));
  let current = null;
  try { current = safeReadText(tp.file, 2 * 1024 * 1024); } catch (e) { current = null; }
  let nextFile;
  let action;
  let beforeManaged = '';
  if (wt.kind === 'section') {
    const existing = current === null ? null : findSection(current, item.title);
    beforeManaged = existing ? existing.text : '';
    if (current === null) { nextFile = managed; action = 'create'; }
    else if (existing && memorylib.normalizeBody(existing.text) === memorylib.normalizeBody(managed)) { nextFile = current; action = 'in-sync'; }
    else { nextFile = mergeSection(current, item.title, managed); action = existing ? 'update' : 'append'; }
  } else {
    beforeManaged = current === null ? '' : current;
    if (current === null) { nextFile = managed; action = 'create'; }
    else if (current === managed) { nextFile = current; action = 'in-sync'; }
    else { nextFile = managed; action = 'update'; }
  }
  const git = (tp.scope === 'project') ? gitInfo(tp.project && tp.project.folder_path, tp.file) : null;
  return Object.assign(base, {
    action: action,
    path: displayPath(tp.file, home),
    absPath: tp.file,
    beforeHash: sha256(current === null ? '' : current),
    afterHash: sha256(nextFile === null ? '' : nextFile),
    before: String(beforeManaged || '').slice(0, PREVIEW_LIMIT),
    after: String(managed === null ? '' : managed).slice(0, PREVIEW_LIMIT),
    managedHash: managedHash,
    risk: riskOf(item, target, git),
    git: git
  });
}

function selectItems(items, opts) {
  const o = opts || {};
  let list = (items || []).filter((it) => String(it.enabled) !== '0');
  if (Array.isArray(o.itemIds) && o.itemIds.length) {
    const ids = o.itemIds;
    list = list.filter((it) => ids.indexOf(it.id) >= 0);
  }
  const targetsWanted = Array.isArray(o.targets) && o.targets.length ? o.targets.filter((t) => ALL_TARGETS.indexOf(t) >= 0) : ALL_TARGETS;
  return { list: list, targets: targetsWanted };
}

function preview(items, ctx, opts) {
  const o = opts || {};
  const sel = selectItems(items, o);
  const out = [];
  for (const itemsRow of sel.list) {
    const item = Object.assign({}, itemsRow, { body: o.__withBody === false ? '' : (itemsRow.body || '') });
    // 调用方（API）传入的 items 已带 body；测试直接传 memorylib.getItem 结果
    const itemTargets = (itemsRow.targets || []).map((t) => t.target || t).filter((t) => sel.targets.indexOf(t) >= 0);
    for (const target of itemTargets) {
      const r = previewResult(item, target, ctx);
      r.type = target === 'project-agents-skills' ? 'skill' : (WHOLE_FILE_TARGETS.indexOf(target) >= 0 ? 'file' : 'section');
      out.push(r);
    }
  }
  const summary = { create: 0, append: 0, update: 0, 'in-sync': 0, skipped: 0 };
  for (const r of out) summary[r.action] = (summary[r.action] || 0) + 1;
  return { items: out, summary: summary };
}

function stampOf(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function backupBeforeWrite(ctx, target, stamp, file) {
  let current = null;
  try { current = safeReadText(file, 2 * 1024 * 1024); } catch (e) { current = null; }
  if (current === null) return null;
  const dir = path.join(ctx.dataDir, 'memory-backups', 'sync', stamp);
  fs.mkdirSync(dir, { recursive: true });
  const safe = String(target + '__' + path.basename(file)).replace(/[^A-Za-z0-9._-]+/g, '_');
  const dest = path.join(dir, safe);
  fs.writeFileSync(dest, current, 'utf8');
  return dest;
}

function nowStrSafe() { return nowStr(); }

async function sync(store, dataDir, ctx, items, opts) {
  const o = opts || {};
  const pv = preview(items, ctx, o);
  const expect = o.expect || {};
  const stamp = stampOf(new Date());
  const results = [];
  let written = 0;
  for (const r of pv.items) {
    const row = Object.assign({}, r);
    if (r.action === 'skipped') { results.push(row); continue; }
    if (r.action === 'in-sync') {
      await upsertTarget(store, r, 'in-sync', dataDir, ctx, '');
      row.result = 'in-sync';
      results.push(row);
      continue;
    }
    const expectHash = expect[r.key];
    if (expectHash !== undefined && expectHash !== r.beforeHash) {
      row.action = 'error';
      row.error = '目标文件在预览后已变化，请重新预览（乐观锁）';
      await upsertTarget(store, r, 'error', dataDir, ctx, row.error);
      results.push(row);
      continue;
    }
    try {
      backupBeforeWrite(ctx, r.target, stamp, r.absPath);
      const wt = wantedText(r.target, Object.assign({}, itemsById(items)[r.itemId] || {}, { body: (itemsById(items)[r.itemId] || {}).body }));
      // 用当前重算后的内容写，避免预览与写入之间出现逻辑差异
      const current = (() => { try { return safeReadText(r.absPath, 2 * 1024 * 1024); } catch (e) { return null; } })();
      let next;
      if (r.type === 'section') next = mergeSection(current === null ? '' : current, r.itemTitle, buildSectionText(itemsById(items)[r.itemId]));
      else if (r.type === 'skill') next = buildSkillFileText(itemsById(items)[r.itemId]);
      else next = buildWholeFileText(itemsById(items)[r.itemId]);
      atomicWrite(r.absPath, next);
      written++;
      await upsertTarget(store, r, 'in-sync', dataDir, ctx, '');
      row.result = r.action === 'append' ? 'appended' : r.action;
      results.push(row);
    } catch (e) {
      row.action = 'error';
      row.error = String((e && e.message) || e);
      try { await upsertTarget(store, r, 'error', dataDir, ctx, row.error); } catch (e2) { }
      results.push(row);
    }
  }
  return { items: results, summary: pv.summary, written: written, stamp: stamp };
}

function itemsById(items) {
  const m = {};
  for (const it of items || []) m[it.id] = it;
  return m;
}

async function upsertTarget(store, r, status, dataDir, ctx, error) {
  const rows = await store.read('memory_targets');
  const existing = rows.find((t) => t.item_id === r.itemId && t.target === r.target);
  const now = nowStrSafe();
  const patch = {
    status: status,
    synced_hash: status === 'in-sync' ? (r.managedHash || '') : (existing ? existing.synced_hash : ''),
    target_path: status === 'in-sync' ? (r.absPath || '') : (existing ? existing.target_path : ''),
    last_sync_at: status === 'in-sync' ? now : (existing ? existing.last_sync_at : ''),
    error: error || '',
    detail: JSON.stringify({ lastAction: r.action, previewBeforeHash: r.beforeHash || '', updated_at: now }),
    updated_at: now
  };
  if (existing) await store.update('memory_targets', (t) => t.id === existing.id, patch);
  else {
    await store.append('memory_targets', [Object.assign({
      id: (require('./util').newId)(), item_id: r.itemId, target: r.target,
      created_at: now, updated_at: now
    }, patch, { synced_hash: status === 'in-sync' ? (r.managedHash || '') : '', target_path: status === 'in-sync' ? (r.absPath || '') : '' })]);
  }
}

async function check(store, items, ctx, opts) {
  const o = opts || {};
  const sel = selectItems(items, o);
  const rows = await store.read('memory_targets');
  const results = [];
  for (const item of sel.list) {
    const itemRows = rows.filter((t) => t.item_id === item.id && sel.targets.indexOf(t.target) >= 0);
    for (const row of itemRows) {
      const tp = targetPath(row.target, item, ctx);
      let status = 'pending';
      let pathShown = '';
      if (tp.error) status = 'unmatched';
      else {
        pathShown = displayPath(tp.file, homeOf(ctx));
        if (isSymlink(tp.file)) status = 'unmatched';
        else {
          let current = null;
          try { current = safeReadText(tp.file, 2 * 1024 * 1024); } catch (e) { current = null; }
          const wt = wantedText(row.target, item);
          let currentManaged = null;
          if (current === null) currentManaged = null;
          else if (wt && wt.kind === 'section') {
            const found = findSection(current, item.title);
            currentManaged = found ? found.text : null;
          } else currentManaged = current;
          if (currentManaged === null) status = 'missing';
          else if (!row.synced_hash) status = 'pending';
          else if (sha256(memorylib.normalizeBody(currentManaged)) === row.synced_hash) status = 'in-sync';
          else status = 'drift';
        }
      }
      const now = nowStrSafe();
      await store.update('memory_targets', (t) => t.id === row.id, {
        status: status, error: '',
        detail: JSON.stringify({ checkedAt: now }),
        updated_at: now
      });
      results.push({ itemId: item.id, itemTitle: item.title, target: row.target, status: status, path: pathShown });
    }
  }
  return { items: results };
}

/** 移除已分发内容（M12.4）：先备份，再删小节/文件；目标被外部改动且未 force 时拒绝 */
async function remove(store, dataDir, ctx, items, opts) {
  const o = opts || {};
  const sel = selectItems(items, o);
  const rows = await store.read('memory_targets');
  const stamp = stampOf(new Date());
  const results = [];
  let removed = 0;
  for (const item of sel.list) {
    const itemRows = rows.filter((t) => t.item_id === item.id && sel.targets.indexOf(t.target) >= 0);
    for (const row of itemRows) {
      const r = { itemId: item.id, itemTitle: item.title, target: row.target,
        targetLabel: memorylib.TARGET_LABELS[row.target] || row.target, path: '', result: '', error: '' };
      const tp = targetPath(row.target, item, ctx);
      if (tp.error) { r.result = 'skipped'; r.error = tp.error; results.push(r); continue; }
      r.path = displayPath(tp.file, homeOf(ctx));
      if (isSymlink(tp.file)) { r.result = 'skipped'; r.error = '目标为符号链接，已跳过'; results.push(r); continue; }
      let current = null;
      try { current = safeReadText(tp.file, 2 * 1024 * 1024); } catch (e) { current = null; }
      if (current === null) { await markRemoved(store, row); r.result = 'missing'; results.push(r); continue; }
      const wt = wantedText(row.target, item);
      try {
        const before = (() => { try { return safeReadText(tp.file, 2 * 1024 * 1024); } catch (e) { return null; } })();
        if (wt.kind === 'section') {
          const found = findSection(current, item.title);
          if (!found) { await markRemoved(store, row); r.result = 'missing'; results.push(r); continue; }
          backupText(ctx, row.target, stamp, tp.file, before);
          const lines = current.split('\n');
          lines.splice(found.start, found.end - found.start);
          const next = lines.join('\n').replace(/\s+$/, '');
          if (!next.trim()) fs.unlinkSync(tp.file);
          else atomicWrite(tp.file, next + '\n');
          removed++;
          r.result = 'removed';
        } else {
          const currentHash = sha256(memorylib.normalizeBody(current));
          if (row.synced_hash && currentHash !== row.synced_hash && !o.force) {
            r.result = 'error';
            r.error = '目标内容与最近一次同步不一致（被外部改动），需 force 才能移除';
            results.push(r);
            continue;
          }
          backupText(ctx, row.target, stamp, tp.file, before);
          fs.unlinkSync(tp.file);
          if (wt.kind === 'skill') {
            try { fs.rmdirSync(path.dirname(tp.file)); } catch (e2) { }
          }
          removed++;
          r.result = 'removed';
        }
        await markRemoved(store, row);
      } catch (e) {
        r.result = 'error';
        r.error = String((e && e.message) || e);
      }
      results.push(r);
    }
  }
  return { items: results, removed: removed, stamp: stamp };
}

function backupText(ctx, target, stamp, file, content) {
  if (content === null || content === undefined) return null;
  const dir = path.join(ctx.dataDir, 'memory-backups', 'sync', stamp);
  fs.mkdirSync(dir, { recursive: true });
  const safe = String(target + '__' + path.basename(file)).replace(/[^A-Za-z0-9._-]+/g, '_');
  fs.writeFileSync(path.join(dir, safe), content, 'utf8');
  return path.join(dir, safe);
}

async function markRemoved(store, row) {
  const now = nowStrSafe();
  await store.update('memory_targets', (t) => t.id === row.id, {
    status: 'missing', synced_hash: '', error: '',
    detail: JSON.stringify({ removedAt: now }), updated_at: now
  });
}

/** 最近的分发备份（按时间戳目录倒序） */
function listBackups(dataDir, limit) {
  const root = path.join(dataDir, 'memory-backups', 'sync');
  const out = { root: root, items: [] };
  let dirs = [];
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse();
  } catch (e) { dirs = []; }
  const max = Math.max(1, Number(limit) || 20);
  for (const d of dirs.slice(0, max)) {
    let files = [];
    try { files = fs.readdirSync(path.join(root, d)); } catch (e) { files = []; }
    out.items.push({ dir: d, files: files });
  }
  return out;
}

module.exports = {
  ALL_TARGETS, SECTION_TARGETS, WHOLE_FILE_TARGETS, SKILL_TARGETS,
  targetPath, buildSectionText, buildWholeFileText, buildSkillFileText,
  findSection, mergeSection, preview, sync, check, remove, listBackups,
  // 测试辅助
  sha256
};
