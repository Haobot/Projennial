/**
 * rulesync.js —— AI 工具规则同步引擎（Rule Sync，v1.9）
 *
 * 定位：规则单一可信源（data/rules/<slug>.md）→ 多目标分发 → 状态监控 → 漂移告警。
 * 受管项目清单（projects.csv）只作为 zcode-memory 目标的匹配输入。
 *
 * 三种同步目标：
 *   claude-global    ~/.claude/CLAUDE.md           按 `## <规则名称>` 小节级合并
 *   codebuddy-rule   ~/.codebuddy/rules/<slug>.md  整文件（含 frontmatter）
 *   zcode-memory     ~/.zcode/cli/memories/projects/<project-key>/memory/<slug>.md
 *                    + 同目录 MEMORY.md 末尾追加索引行
 *
 * 架构红线（与 scanner.js 严格隔离）：
 *   - 本模块写的是**全局工具目录**，不属于「被扫描项目目录」；绝不复用、不进扫描热路径。
 *   - 幂等：任何写入前先逐字节比较，内容一致就一个字节都不动（mtime / 哈希可断言）。
 *   - 先备份后写：被修改的全局文件先快照到 data/rules-backups/<目标>/<时间戳>/。
 *   - 只管自己的内容：只追加/更新本工具写入的小节与文件，绝不删除用户手工添加的其他内容。
 *   - 不确定（unmatched / 歧义）时宁可报状态也不猜，不产生任何写入。
 *   - 用户目录内容不回显到日志（只记路径与哈希）。
 *
 * 测试通道：PM_RULESYNC_HOME=<目录> 把三个工具目录重定向到沙箱（进程级隔离，测试专用）。
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { nowStr, normPath, toBool } = require('./util');

const TARGET_TYPES = ['claude-global', 'codebuddy-rule', 'zcode-memory'];
const TARGET_LABELS = {
  'claude-global': 'Claude 全局',
  'codebuddy-rule': 'CodeBuddy 规则',
  'zcode-memory': 'ZCode 项目记忆'
};
const STATUS = {
  PENDING: 'pending',     // 从未同步
  IN_SYNC: 'in-sync',     // 目标内容与最近一次同步一致
  DRIFT: 'drift',         // 目标被外部修改（自有内容哈希对不上）
  MISSING: 'missing',     // 目标文件 / 小节不存在
  UNMATCHED: 'unmatched', // ZCode 项目无法唯一匹配（未纳管或多个候选）
  ERROR: 'error'          // 执行出错
};

const BACKUP_KEEP = 30;    // 每个目标保留的时间戳备份目录数
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

// ---------------- 首条种子规则（内容以本机已落盘蓝本为准）----------------
const SEED_RULE = {
  slug: 'feature-branch-workflow',
  name: '新功能开发：先建分支，验收后才合并 main（核心法则）',
  description: '新功能开发必须先建分支，用户验收后才合并 main 并推送（所有项目通用核心法则）',
  targets: 'claude-global,codebuddy-rule,zcode-memory'
};

// 蓝本缺失时的兜底正文（与 ~/.codebuddy/rules/feature-branch-workflow.md 同构）
const SEED_FALLBACK_BODY = [
  '---',
  'description: ' + SEED_RULE.description,
  'alwaysApply: true',
  '---',
  '',
  '# 用户全局指令（跨工具个人规则，所有项目共用）',
  '',
  '> 本文件由 ProjectMonitor 规则同步（rule-sync）分发，单一可信源在 ProjectMonitor 的 data/rules/。',
  '',
  '## ' + SEED_RULE.name,
  '',
  '- **所有项目通用**：开发新功能必须先创建对应的 feature 分支（如 `feat/<功能名>`，从 `main` 或指定基线切出），在分支上开发、验证、提交；不要直接在 `main` 上开发新功能。',
  '- 与「测试成功即自动提交并推送」的关系：自动 commit + push 只作用于**功能分支的上游**；**合并 `main` 并推送属于验收后动作**——开发完成且用户明确验收通过后，才主动合并到 `main` 并推送；用户未验收前不得自行合并 `main`。',
  '- bug 修复、文档微调等非新功能改动不强制走新分支，按既有提交规则执行。',
  ''
].join('\n');

// ---------------- 基础工具 ----------------
function sha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

/** 工具目录解析：PM_RULESYNC_HOME 优先（测试沙箱），否则真实用户目录 */
function resolvePaths(homeDir) {
  const home = homeDir || process.env.PM_RULESYNC_HOME || os.homedir();
  return {
    home,
    claudeFile: path.join(home, '.claude', 'CLAUDE.md'),
    codebuddyRulesDir: path.join(home, '.codebuddy', 'rules'),
    zcodeMemoriesDir: path.join(home, '.zcode', 'cli', 'memories', 'projects')
  };
}

async function readIfExists(file) {
  try {
    const st = await fsp.stat(file);
    if (!st.isFile()) return null;
    return await fsp.readFile(file, 'utf8');
  } catch (e) { return null; }
}

/** 原子写（tmp → rename），与 store.js 同一条纪律：写坏不留半截文件 */
async function atomicWrite(file, text) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.ruletmp.' + process.pid;
  const fh = await fsp.open(tmp, 'w');
  try {
    await fh.writeFile(text, 'utf8');
    await fh.sync();
  } finally {
    await fh.close();
  }
  await fsp.rename(tmp, file);
}

/** 时间戳目录名（同一次同步内复用，备份按「次」组织而不是按「文件」） */
function stampOf(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * 备份：把 srcPath 快照到 <dataDir>/rules-backups/<target>/<stamp>/<arcName>。
 * 只在「确实要改写」之前调用；源文件不存在时不产生空备份。
 * @returns {Promise<string|null>} 备份文件路径（没备份返回 null）
 */
async function backupBeforeWrite(dataDir, target, stamp, srcPath, arcName) {
  const cur = await readIfExists(srcPath);
  if (cur === null) return null;
  const dir = path.join(dataDir, 'rules-backups', target, stamp);
  await fsp.mkdir(dir, { recursive: true });
  const dest = path.join(dir, arcName);
  await fsp.writeFile(dest, cur, 'utf8');
  return dest;
}

/** 每个目标只保留最近 BACKUP_KEEP 份时间戳目录 */
async function pruneBackups(dataDir, target) {
  try {
    const dir = path.join(dataDir, 'rules-backups', target);
    const entries = await fsp.readdir(dir);
    const stamps = entries.filter(n => /^\d{8}-\d{6}$/.test(n)).sort();
    while (stamps.length > BACKUP_KEEP) {
      const old = stamps.shift();
      await fsp.rm(path.join(dir, old), { recursive: true, force: true }).catch(() => { });
    }
  } catch (e) { /* 备份清理失败不阻塞主流程 */ }
}

// ---------------- 正文与小节的纯函数 ----------------

/** 剥掉 YAML frontmatter（--- 围栏），没有就原样返回 */
function stripFrontmatter(body) {
  const s = String(body || '').replace(/\r\n/g, '\n');
  if (!s.startsWith('---')) return s;
  const end = s.indexOf('\n---', 3);
  if (end < 0) return s;
  const after = s.slice(end + 4);
  return after.startsWith('\n') ? after.slice(1) : after;
}

/**
 * 从正文中提取 `## <title>` 小节文本（含标题行，\n 归一，不含小节后的空行）。
 * 小节止于下一个 `## ` 标题；找不到返回 null。
 */
function extractSection(body, title) {
  const lines = stripFrontmatter(String(body || '')).split('\n');
  const heading = '## ' + String(title || '').trim();
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === heading) { start = i; break; }
  }
  if (start < 0) return null;
  let end = lines.length;
  for (let j = start + 1; j < lines.length; j++) {
    if (/^##\s/.test(lines[j])) { end = j; break; }
  }
  while (end > start && lines[end - 1].trim() === '') end--;
  return lines.slice(start, end).join('\n');
}

/** 规则在 claude-global / zcode-memory 目标里期望的小节文本（\n 归一、无尾随空白） */
function buildSectionText(rule, body) {
  const hit = extractSection(body, rule.name);
  if (hit) return hit;
  // 回退：正文没有同名小节 → 用剥掉 frontmatter 的全文当小节内容
  const rest = stripFrontmatter(body).trim();
  return ('## ' + rule.name + (rest ? '\n\n' + rest : '')).replace(/\s+$/, '');
}

/** 规则在 zcode-memory 目标里期望的记忆文件全文（ZCode 记忆 frontmatter 格式） */
function buildZcodeMemoryText(rule, body) {
  const section = buildSectionText(rule, body);
  const desc = String(rule.description || '').replace(/\s*\n+\s*/g, ' ').trim();
  return [
    '---',
    'name: ' + rule.slug,
    'description: ' + desc,
    'metadata:',
    '  type: feedback',
    '---',
    '',
    section,
    ''
  ].join('\n');
}

/** MEMORY.md 索引行 */
function memoryIndexLine(rule) {
  const desc = String(rule.description || '').replace(/\s*\n+\s*/g, ' ').trim();
  return '- [' + rule.name + '](' + rule.slug + '.md) — ' + desc;
}

/**
 * claude-global 小节级合并。
 * 按 `## <title>` 定位：不存在则文末追加；存在则只替换该小节；绝不重排、绝不动其他章节。
 * 返回合并后的完整文本（保留原文件的 CRLF 习惯）；没有可合并的内容变化时与输入逐字节一致。
 */
function mergeClaudeSection(existing, title, sectionText) {
  const src = String(existing || '');
  const crlf = src.includes('\r\n');
  const norm = crlf ? src.replace(/\r\n/g, '\n') : src;

  // 空文件（目标还没建 CLAUDE.md）：直接就是小节
  if (norm.trim() === '') {
    const text = sectionText.replace(/\s+$/, '') + '\n';
    return crlf ? text.replace(/\n/g, '\r\n') : text;
  }

  const lines = norm.split('\n');
  const heading = '## ' + String(title || '').trim();
  const secLines = String(sectionText).replace(/\s+$/, '').split('\n');
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === heading) { start = i; break; }
  }

  let out;
  if (start < 0) {
    // 文末追加：去掉原尾部的全部空行，与小节之间留恰好一个空行
    out = lines.slice();
    while (out.length && out[out.length - 1].trim() === '') out.pop();
    out.push('');
    for (const l of secLines) out.push(l);
    out.push('');
  } else {
    // 只替换 [start, end)：小节止于下一个 `## ` 标题
    let end = lines.length;
    for (let j = start + 1; j < lines.length; j++) {
      if (/^##\s/.test(lines[j])) { end = j; break; }
    }
    // 小节与下一标题之间原本有几个空行就保留几个 —— 该小节之外的逐字节不变
    let k = 0;
    while (end + k < lines.length && lines[end + k].trim() === '') k++;
    out = lines.slice(0, start).concat(secLines, lines.slice(end, end + k), lines.slice(end + k));
    // 小节一直延伸到文件尾时，原文件的结尾换行落在被替换区域内，拼接会把它丢掉 —— 补回来，
    // 否则「重复合并」会每次少一个换行，幂等被破坏（第二次同步就会真的重写文件）。
    if (norm.endsWith('\n') && out[out.length - 1] !== '') out.push('');
  }

  let text = out.join('\n');
  if (crlf) text = text.replace(/\n/g, '\r\n');
  return text;
}

/**
 * 从现有文件里抽出 `## <title>` 小节（比较用，\n 归一）
 */
function sectionInFile(fileText, title) {
  return extractSection(fileText, title);
}

/** 列出文本里的全部 `## ` 小节（发现用）：[{ title, text }] */
function listSections(text) {
  const lines = stripFrontmatter(String(text || '')).split('\n');
  const marks = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^##\s+(.+?)\s*$/.exec(lines[i]);
    if (m) marks.push({ title: m[1], start: i });
  }
  const out = [];
  for (let k = 0; k < marks.length; k++) {
    const end = k + 1 < marks.length ? marks[k + 1].start : lines.length;
    let e = end;
    while (e > marks[k].start + 1 && lines[e - 1].trim() === '') e--;
    out.push({ title: marks[k].title, text: lines.slice(marks[k].start, e).join('\n') });
  }
  return out;
}

/** 取 frontmatter 的 description 值（没有则空串） */
function frontmatterDescription(body) {
  const s = String(body || '').replace(/\r\n/g, '\n');
  if (!s.startsWith('---')) return '';
  const end = s.indexOf('\n---', 3);
  if (end < 0) return '';
  const m = /^description:\s*(.+)$/m.exec(s.slice(0, end));
  return m ? m[1].trim() : '';
}

/**
 * 全局规则发现（只读）：把本机 AI 工具全局目录里已有、但尚未纳入规则库的规则找出来。
 *
 * 候选规则的两个来源：
 *  1. codebuddy-rule：`~/.codebuddy/rules/*.md` 每个文件一条候选（slug = 文件名，整文件蓝本）；
 *     其在 claude-global 的覆盖情况按 `## 小节标题` 比对（文件里 n 个小节有几节已落进 CLAUDE.md）。
 *  2. claude-global 孤儿小节：CLAUDE.md 里不被任何规则文件、也不被规则库覆盖的 `## ` 小节
 *     （如手工写过但没建规则文件的规则），slug 用 `rule-<哈希8>` 占位，导入时可改。
 *
 * ZCode 项目记忆**不作为发现源**：里面大多是项目级笔记而非跨工具核心法则，只能当同步目标。
 *
 * @returns {Promise<{items:Array, paths:Object}>}
 *   items: [{ slug, name, description, body, sources:[目标...], claude_coverage:'n/m',
 *             in_library, rule_id, section_count }]
 */
async function discoverSources(opts) {
  const paths = resolvePaths(opts && opts.homeDir);
  const library = (opts && opts.library) || [];
  const items = [];

  // ---- 1. CodeBuddy 规则文件：一条候选 = 一个文件 ----
  const cbTitles = new Set();   // 所有规则文件里出现过的 `## ` 标题（判孤儿用）
  let cbFiles = [];
  try {
    cbFiles = (await fsp.readdir(paths.codebuddyRulesDir, { withFileTypes: true }))
      .filter(d => d.isFile() && d.name.endsWith('.md'))
      .map(d => d.name).sort();
  } catch (e) { cbFiles = []; }

  const claudeText = (await readIfExists(paths.claudeFile)) || '';
  const claudeSections = listSections(claudeText);
  const claudeTitles = new Set(claudeSections.map(s => s.title));

  for (const fname of cbFiles) {
    const body = await readIfExists(path.join(paths.codebuddyRulesDir, fname));
    if (body === null) continue;
    const slug = fname.replace(/\.md$/, '');
    const sections = listSections(body);
    if (!sections.length) continue;   // 没有小节的文件无法按小节合并，跳过
    for (const s of sections) cbTitles.add(s.title);
    const covered = sections.filter(s => claudeTitles.has(s.title)).length;
    const name = sections[0].title;
    const hit = library.find(r => r.slug === slug || r.name === name);
    items.push({
      slug,
      name,
      description: frontmatterDescription(body),
      body,
      sources: ['codebuddy-rule'].concat(claudeText && covered > 0 ? ['claude-global'] : []),
      claude_coverage: covered + '/' + sections.length,
      in_library: !!hit,
      rule_id: hit ? hit.id : '',
      section_count: sections.length
    });
  }

  // ---- 2. Claude 孤儿小节：不被规则文件覆盖、也不被规则库管理 ----
  for (const sec of claudeSections) {
    if (cbTitles.has(sec.title)) continue;
    if (library.some(r => r.name === sec.title)) continue;
    const firstLine = sec.text.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('## ')) || '';
    items.push({
      slug: 'rule-' + sha256(sec.title).slice(0, 8),
      name: sec.title,
      description: truncLine(firstLine.replace(/^[-*>\s]+/, ''), 80),
      body: '---\ndescription: ' + truncLine(firstLine.replace(/^[-*>\s]+/, ''), 80)
        + '\nalwaysApply: true\n---\n\n' + sec.text + '\n',
      sources: ['claude-global'],
      claude_coverage: '1/1',
      in_library: false,
      rule_id: '',
      section_count: 1
    });
  }

  return { items, paths: describeTargets(paths) };
}

function truncLine(s, n) {
  const x = String(s || '').replace(/\s+/g, ' ').trim();
  return x.length > n ? x.slice(0, n - 1) + '…' : x;
}

/**
 * 批量导入发现到的候选规则（逐条走 createRule，单条失败不影响其余）。
 * @param {Object[]} entries [{ slug, name, description, targets, body }]
 * @returns {Promise<{imported:number, failed:number, results:Object[]}>}
 */
async function importRules(store, dataDir, entries) {
  const results = [];
  let imported = 0, failed = 0;
  for (const e of entries || []) {
    try {
      const input = validateRuleInput(e);
      if (input.error) throw new Error(input.error);
      await createRule(store, dataDir, input);
      imported++;
      results.push({ slug: input.slug, ok: true });
    } catch (err) {
      failed++;
      results.push({ slug: String((e && e.slug) || ''), ok: false, error: String((e && e.message) || err) });
    }
  }
  return { imported, failed, results };
}

// ---------------- ZCode 项目匹配 ----------------

/** 目录名的小写前缀形式：`<目录名>-<hash>` 的「目录名-」部分 */
function projectPrefix(folderPath) {
  const p = normPath(folderPath);
  if (!p) return '';
  const base = path.basename(p).trim().toLowerCase();
  return base ? base + '-' : '';
}

/**
 * 受管项目 → ZCode 记忆目录的唯一匹配。
 * 只考虑「受管」项目（scan_enabled 且未归档）；目录名（大小写不敏感）以「项目目录名-」
 * 为前缀；一个项目命中多个目录、或一个目录被多个项目命中时，取最长前缀消歧；
 * 仍无法唯一 → unmatched，绝不猜测。
 *
 * @param {Object[]} projects projects.csv 行（内部过滤受管项目）
 * @param {string} zcodeMemoriesDir
 * @returns {{matches:Object, unmatched:Object[]}}
 *   matches: { [projectId]: { key: 目录名, dir: 绝对路径 } }
 *   unmatched: [{ id, name, reason }]
 */
function matchZcodeProjects(projects, zcodeMemoriesDir) {
  const matches = {};
  const unmatched = [];
  let dirNames = [];
  try {
    dirNames = fs.readdirSync(zcodeMemoriesDir, { withFileTypes: true })
      .filter(d => d.isDirectory() || d.isSymbolicLink())
      .map(d => d.name);
  } catch (e) {
    dirNames = [];   // 目录不存在 = 全部 unmatched（零写入）
  }

  // 前缀 → 项目（最长前缀优先，处理 `foo` 与 `foo-bar` 同库的情况）
  const cands = [];
  for (const p of projects || []) {
    if (!toBool(p.scan_enabled) || p.status === 'archived') continue;   // 只匹配受管项目
    const prefix = projectPrefix(p.folder_path);
    if (prefix) cands.push({ id: p.id, name: p.name, prefix });
  }
  const ownerOf = (dirName) => {
    const dn = dirName.toLowerCase();
    let best = null;
    for (const c of cands) {
      if (dn.startsWith(c.prefix) && (!best || c.prefix.length > best.prefix.length)) best = c;
    }
    return best;
  };

  const hitsByProject = new Map();
  for (const dn of dirNames) {
    const owner = ownerOf(dn);
    if (!owner) continue;   // 未纳管目录：不碰、不报
    if (!hitsByProject.has(owner.id)) hitsByProject.set(owner.id, []);
    hitsByProject.get(owner.id).push(dn);
  }

  for (const c of cands) {
    const hits = hitsByProject.get(c.id) || [];
    if (hits.length === 1) {
      matches[c.id] = {
        key: hits[0],
        dir: path.join(zcodeMemoriesDir, hits[0])
      };
    } else if (hits.length === 0) {
      unmatched.push({ id: c.id, name: c.name, reason: '未在 ZCode 记忆目录中找到「' + c.prefix.slice(0, -1) + '-<hash>」形式的目录' });
    } else {
      unmatched.push({ id: c.id, name: c.name, reason: '匹配到 ' + hits.length + ' 个 ZCode 记忆目录，无法唯一确定，已跳过（零写入）' });
    }
  }
  return { matches, unmatched };
}

// ---------------- 写入器（每个返回 { status, synced_hash, target_path, detail, error }）----------------

/**
 * claude-global：`~/.claude/CLAUDE.md` 小节级合并。
 * drift/missing 判据只看本工具的小节，不关心文件其余部分。
 */
async function writeClaudeGlobal(rule, body, ctx, stamp) {
  const paths = resolvePaths(ctx.homeDir);
  const section = buildSectionText(rule, body);
  const cur = await readIfExists(paths.claudeFile);
  const curText = cur === null ? '' : cur;
  const desired = mergeClaudeSection(curText, rule.name, section);

  if (desired === curText) {
    // 幂等：内容一致就一个字节都不写。文件存在但缺小节不可能走到这里（merge 会补上）
    return { status: STATUS.IN_SYNC, synced_hash: sha256(section), target_path: paths.claudeFile, detail: '' };
  }
  await backupBeforeWrite(ctx.dataDir, 'claude-global', stamp, paths.claudeFile, path.basename(paths.claudeFile));
  await atomicWrite(paths.claudeFile, desired);
  return { status: STATUS.IN_SYNC, synced_hash: sha256(section), target_path: paths.claudeFile, detail: cur === null ? 'created' : 'updated' };
}

/** codebuddy-rule：`~/.codebuddy/rules/<slug>.md` 整文件 */
async function writeCodebuddyRule(rule, body, ctx, stamp) {
  const paths = resolvePaths(ctx.homeDir);
  const content = String(body).replace(/\s+$/, '') + '\n';
  const file = path.join(paths.codebuddyRulesDir, rule.slug + '.md');
  const cur = await readIfExists(file);
  if (cur === content) {
    return { status: STATUS.IN_SYNC, synced_hash: sha256(content), target_path: file, detail: '' };
  }
  await backupBeforeWrite(ctx.dataDir, 'codebuddy-rule', stamp, file, rule.slug + '.md');
  await atomicWrite(file, content);
  return { status: STATUS.IN_SYNC, synced_hash: sha256(content), target_path: file, detail: cur === null ? 'created' : 'updated' };
}

/**
 * zcode-memory：逐个唯一匹配的受管项目写 memory/<slug>.md + MEMORY.md 索引行。
 * 没有任何项目能唯一匹配 → unmatched，零写入；部分匹配 → 正常写匹配到的，
 * unmatched 明细进 detail（聚合状态按 drift > missing > in-sync > unmatched 优先级取）。
 */
async function writeZcodeMemory(rule, body, ctx, stamp) {
  const paths = resolvePaths(ctx.homeDir);
  const projects = (ctx.getProjects ? await ctx.getProjects() : [])
    .filter(p => toBool(p.scan_enabled) && p.status !== 'archived');
  const { matches, unmatched } = matchZcodeProjects(projects, paths.zcodeMemoriesDir);
  const keys = Object.keys(matches);

  const variant = buildZcodeMemoryText(rule, body);
  const variantHash = sha256(variant);
  const line = memoryIndexLine(rule);
  const detail = { variant_hash: variantHash, matched: {}, unmatched };

  if (!keys.length) {
    return {
      status: STATUS.UNMATCHED, synced_hash: '', target_path: '',
      detail: JSON.stringify(detail),
      error: unmatched.length ? '没有受管项目能唯一匹配 ZCode 记忆目录（' + unmatched.length + ' 个未匹配）' : '受管项目清单为空'
    };
  }

  let wrote = 0;
  for (const pid of keys) {
    const m = matches[pid];
    const memDir = path.join(m.dir, 'memory');
    const slugFile = path.join(memDir, rule.slug + '.md');
    const memFile = path.join(memDir, 'MEMORY.md');

    const curSlug = await readIfExists(slugFile);
    if (curSlug !== variant) {
      await backupBeforeWrite(ctx.dataDir, 'zcode-memory', stamp, slugFile, m.key + '__' + rule.slug + '.md');
      await atomicWrite(slugFile, variant);
      wrote++;
    }

    // MEMORY.md：只追加自己的索引行（已存在则跳过），其余内容一概不动
    const curMem = (await readIfExists(memFile)) || '';
    if (!curMem.split('\n').some(l => l.trim() === line) && !curMem.includes('](' + rule.slug + '.md)')) {
      await backupBeforeWrite(ctx.dataDir, 'zcode-memory', stamp, memFile, m.key + '__MEMORY.md');
      let next = curMem;
      if (next && !next.endsWith('\n')) next += '\n';
      next += line + '\n';
      await atomicWrite(memFile, next);
      wrote++;
    }

    detail.matched[m.key] = {
      status: STATUS.IN_SYNC,
      slug_file: rule.slug + '.md',
      slug_changed: curSlug !== variant,
      memory_index: curMem.includes('](' + rule.slug + '.md)') ? 'kept' : 'appended'
    };
  }

  return {
    status: STATUS.IN_SYNC,
    synced_hash: variantHash,
    target_path: paths.zcodeMemoriesDir,
    detail: JSON.stringify(detail),
    error: '',
    _wrote: wrote
  };
}

const WRITERS = {
  'claude-global': writeClaudeGlobal,
  'codebuddy-rule': writeCodebuddyRule,
  'zcode-memory': writeZcodeMemory
};

// ---------------- 同步 / 检测 ----------------

function ruleTargets(rule) {
  return String(rule.targets || '').split(',').map(s => s.trim()).filter(t => TARGET_TYPES.includes(t));
}

async function readRuleBody(dataDir, slug) {
  const body = await readIfExists(path.join(dataDir, 'rules', slug + '.md'));
  if (body === null) throw new Error('规则正文缺失：data/rules/' + slug + '.md');
  return body;
}

async function upsertSyncRow(store, ruleId, target, patch) {
  const rows = await store.read('rule_syncs');
  const hit = rows.find(r => r.rule_id === ruleId && r.target === target);
  if (hit) {
    await store.update('rule_syncs', r => r.id === hit.id, patch);
  } else {
    await store.append('rule_syncs', [Object.assign({
      id: '', rule_id: ruleId, target, status: STATUS.PENDING,
      target_path: '', synced_hash: '', synced_at: '', checked_at: '',
      detail: '', error: '', created_at: nowStr(), updated_at: nowStr()
    }, patch)]);
  }
}

/**
 * 同步一条规则到它启用的目标（先备份后幂等写；重复调用零副作用）。
 * 「重新覆盖」就是再次调用本函数。
 * @param {Object} opts { target } 可选：只同步这一类目标（须已启用）
 * @returns {Promise<{rule:Object, results:Object[]}>}
 */
async function syncRule(rule, ctx, opts) {
  const store = ctx.store;
  const body = await readRuleBody(ctx.dataDir, rule.slug);
  const stamp = stampOf();
  const now = nowStr();
  const results = [];
  const enabled = ruleTargets(rule);
  const only = opts && opts.target;
  const targets = only ? enabled.filter(t => t === only) : enabled;
  if (only && !targets.length) throw new Error('该规则未启用目标：' + only);

  for (const target of targets) {
    let patch;
    try {
      const r = await WRITERS[target](rule, body, ctx, stamp);
      patch = {
        status: r.status,
        target_path: r.target_path || '',
        synced_hash: r.synced_hash || '',
        synced_at: r.status === STATUS.IN_SYNC ? now : '',
        checked_at: now,
        detail: r.detail || '',
        error: r.error || ''
      };
      results.push(Object.assign({ target, ok: r.status === STATUS.IN_SYNC }, patch));
    } catch (e) {
      patch = { status: STATUS.ERROR, checked_at: now, error: String((e && e.message) || e) };
      results.push(Object.assign({ target, ok: false }, patch));
    }
    await upsertSyncRow(store, rule.id, target, patch);
  }

  await store.update('rules', r => r.id === rule.id, {
    content_hash: sha256(body),
    last_sync_at: now
  });
  await pruneAll(ctx.dataDir, ruleTargets(rule));
  return { rule: await getRule(store, rule.id), results };
}

async function pruneAll(dataDir, targets) {
  for (const t of targets) await pruneBackups(dataDir, t);
}

/**
 * 漂移检测：只读重算每个目标「本工具自有内容」的哈希并与 synced_hash 比对。
 * 绝不写目标文件。
 * @returns {Promise<{rule:Object, results:Object[]}>} results[].status 为四态之一
 */
async function checkRule(rule, ctx) {
  const store = ctx.store;
  const paths = resolvePaths(ctx.homeDir);
  const now = nowStr();
  const rows = (await store.read('rule_syncs')).filter(r => r.rule_id === rule.id);
  const results = [];

  for (const target of ruleTargets(rule)) {
    const row = rows.find(r => r.target === target);
    let status;
    let error = '';
    let targetPath = row ? row.target_path : '';
    let detail = row ? row.detail : '';

    if (!row || !row.synced_hash) {
      status = STATUS.PENDING;   // 从未同步过，谈不上漂移
    } else if (target === 'claude-global') {
      const cur = await readIfExists(paths.claudeFile);
      if (cur === null) { status = STATUS.MISSING; }
      else {
        const sec = sectionInFile(cur, rule.name);
        if (!sec) { status = STATUS.MISSING; error = 'CLAUDE.md 中找不到「## ' + rule.name + '」小节'; }
        else status = sha256(sec) === row.synced_hash ? STATUS.IN_SYNC : STATUS.DRIFT;
      }
      targetPath = paths.claudeFile;
    } else if (target === 'codebuddy-rule') {
      const cur = await readIfExists(path.join(paths.codebuddyRulesDir, rule.slug + '.md'));
      if (cur === null) { status = STATUS.MISSING; }
      else status = sha256(String(cur).replace(/\s+$/, '') + '\n') === row.synced_hash ? STATUS.IN_SYNC : STATUS.DRIFT;
      targetPath = path.join(paths.codebuddyRulesDir, rule.slug + '.md');
    } else {
      // zcode-memory：重跑匹配 + 逐项目比对
      const projects = (ctx.getProjects ? await ctx.getProjects() : [])
        .filter(p => toBool(p.scan_enabled) && p.status !== 'archived');
      const { matches, unmatched } = matchZcodeProjects(projects, paths.zcodeMemoriesDir);
      const keys = Object.keys(matches);
      const prevDetail = safeParse(row.detail) || {};
      if (!keys.length) {
        status = STATUS.UNMATCHED;
        error = unmatched.length ? '没有受管项目能唯一匹配 ZCode 记忆目录' : '受管项目清单为空';
        detail = JSON.stringify({ variant_hash: prevDetail.variant_hash || row.synced_hash, matched: {}, unmatched });
      } else {
        let st = STATUS.IN_SYNC;
        const mdetail = { variant_hash: prevDetail.variant_hash || row.synced_hash, matched: {}, unmatched };
        for (const pid of keys) {
          const m = matches[pid];
          const cur = await readIfExists(path.join(m.dir, 'memory', rule.slug + '.md'));
          if (cur === null) { mdetail.matched[m.key] = { status: STATUS.MISSING }; if (st !== STATUS.DRIFT) st = STATUS.MISSING; }
          else if (sha256(cur) !== row.synced_hash) { mdetail.matched[m.key] = { status: STATUS.DRIFT }; st = STATUS.DRIFT; }
          else mdetail.matched[m.key] = { status: STATUS.IN_SYNC };
        }
        status = st;
        detail = JSON.stringify(mdetail);
        targetPath = paths.zcodeMemoriesDir;
      }
    }

    const patch = { status, checked_at: now, error, target_path: targetPath, detail };
    await store.update('rule_syncs', r => r.rule_id === rule.id && r.target === target, patch);
    results.push(Object.assign({ target }, patch));
  }
  return { rule: await getRule(store, rule.id), results };
}

function safeParse(s) {
  try { return JSON.parse(s); } catch (e) { return null; }
}

// ---------------- 规则库 CRUD（正文文件 + 元数据行）----------------

function validateRuleInput(b) {
  const slug = String(b.slug || '').trim();
  const name = String(b.name || '').trim();
  if (!slug || !SLUG_RE.test(slug)) return { error: 'slug 只允许小写字母、数字与连字符，且以字母或数字开头' };
  if (!name) return { error: '规则名称不能为空' };
  const targets = Array.isArray(b.targets) ? b.targets : String(b.targets || '').split(',');
  const ts = targets.map(s => String(s).trim()).filter(Boolean);
  if (!ts.length) return { error: '至少选择一个同步目标' };
  for (const t of ts) if (!TARGET_TYPES.includes(t)) return { error: '未知同步目标：' + t };
  return { slug, name, description: String(b.description || '').trim(), targets: ts, body: String(b.body || '') };
}

async function createRule(store, dataDir, input) {
  const dup = (await store.read('rules')).find(r => r.slug === input.slug);
  if (dup) throw new Error('已存在同名 slug 的规则：' + input.slug);
  const file = path.join(dataDir, 'rules', input.slug + '.md');
  if (fs.existsSync(file)) throw new Error('正文文件已存在：data/rules/' + input.slug + '.md');
  await atomicWrite(file, normalizeBody(input.body));
  const now = nowStr();
  await store.append('rules', [{
    id: '', slug: input.slug, name: input.name, description: input.description,
    targets: input.targets.join(','), content_hash: sha256(normalizeBody(input.body)),
    enabled: 1, last_sync_at: '', created_at: now, updated_at: now
  }]);
  return getRuleBySlug(store, input.slug);
}

async function updateRule(store, dataDir, rule, patch) {
  const next = {
    name: patch.name !== undefined ? String(patch.name).trim() : rule.name,
    description: patch.description !== undefined ? String(patch.description).trim() : rule.description,
    enabled: patch.enabled !== undefined ? (toBool(patch.enabled) ? 1 : 0) : toBool(rule.enabled)
  };
  if (!next.name) throw new Error('规则名称不能为空');
  let targets = ruleTargets(rule);
  if (patch.targets !== undefined) {
    const ts = (Array.isArray(patch.targets) ? patch.targets : String(patch.targets).split(','))
      .map(s => String(s).trim()).filter(Boolean);
    for (const t of ts) if (!TARGET_TYPES.includes(t)) throw new Error('未知同步目标：' + t);
    if (!ts.length) throw new Error('至少选择一个同步目标');
    targets = ts;
  }
  next.targets = targets.join(',');

  if (patch.body !== undefined && patch.body !== null) {
    const bodyText = normalizeBody(String(patch.body));
    await atomicWrite(path.join(dataDir, 'rules', rule.slug + '.md'), bodyText);
    next.content_hash = sha256(bodyText);
    // 正文变了，旧 synced_hash 不再代表当前规则内容：是否 drift 交给漂移检测/重新同步收敛
  }
  await store.update('rules', r => r.id === rule.id, next);
  return getRule(store, rule.id);
}

function normalizeBody(text) {
  const s = String(text || '').replace(/\r\n/g, '\n');
  return s.replace(/\s+$/, '') + '\n';
}

/** 删除规则：清 rule_syncs 与正文文件；已分发到全局目录的副本不动（用户可自行清理） */
async function deleteRule(store, dataDir, rule) {
  const n = await store.remove('rules', r => r.id === rule.id);
  await store.remove('rule_syncs', r => r.rule_id === rule.id);
  await fsp.rm(path.join(dataDir, 'rules', rule.slug + '.md'), { force: true }).catch(() => { });
  return n;
}

async function getRule(store, id) {
  return (await store.read('rules')).find(r => r.id === id) || null;
}
async function getRuleBySlug(store, slug) {
  return (await store.read('rules')).find(r => r.slug === slug) || null;
}

// ---------------- 首次初始化 ----------------

/**
 * 规则库为空时导入首条规则：正文取本机蓝本 ~/.codebuddy/rules/feature-branch-workflow.md，
 * 缺失时用内置兜底正文（内容同构）。幂等：规则表非空就什么都不做。
 * @returns {Promise<string|false>} 'blueprint'（从本机蓝本导入）/ 'fallback'（内置正文）/ false（已有规则）
 */
async function ensureSeeded(store, dataDir, opts) {
  const rules = await store.read('rules');
  if (rules.length) return false;
  const paths = resolvePaths(opts && opts.homeDir);
  let body = await readIfExists(path.join(paths.codebuddyRulesDir, SEED_RULE.slug + '.md'));
  const source = body !== null ? 'blueprint' : 'fallback';
  if (!body) body = SEED_FALLBACK_BODY;
  const norm = normalizeBody(body);
  await atomicWrite(path.join(dataDir, 'rules', SEED_RULE.slug + '.md'), norm);
  const now = nowStr();
  await store.append('rules', [{
    id: '', slug: SEED_RULE.slug, name: SEED_RULE.name, description: SEED_RULE.description,
    targets: SEED_RULE.targets, content_hash: sha256(norm),
    enabled: 1, last_sync_at: '', created_at: now, updated_at: now
  }]);
  return source;
}

// ---------------- 备份清单 ----------------

/** 最近备份：[{ target, stamp, files:[{name, bytes}], path }] 按时间倒序 */
async function listBackups(dataDir) {
  const root = path.join(dataDir, 'rules-backups');
  const out = [];
  let targets = [];
  try { targets = await fsp.readdir(root); } catch (e) { return out; }
  for (const target of targets) {
    if (!TARGET_TYPES.includes(target)) continue;
    let stamps = [];
    try { stamps = (await fsp.readdir(path.join(root, target))).filter(n => /^\d{8}-\d{6}$/.test(n)); } catch (e) { continue; }
    for (const stamp of stamps) {
      const dir = path.join(root, target, stamp);
      let files = [];
      try {
        files = (await fsp.readdir(dir)).map(name => ({ name }));
      } catch (e) { continue; }
      for (const f of files) {
        try { f.bytes = (await fsp.stat(path.join(dir, f.name))).size; } catch (e) { f.bytes = 0; }
      }
      out.push({ target, stamp, files, path: path.join('rules-backups', target, stamp) });
    }
  }
  out.sort((a, b) => b.stamp.localeCompare(a.stamp));
  return out;
}

/** 给日志/前端用的目标描述（不含用户目录下的文件内容） */
function describeTargets(paths) {
  return {
    'claude-global': paths.claudeFile,
    'codebuddy-rule': paths.codebuddyRulesDir,
    'zcode-memory': paths.zcodeMemoriesDir
  };
}

module.exports = {
  TARGET_TYPES, TARGET_LABELS, STATUS, SEED_RULE,
  SLUG_RE, BACKUP_KEEP,
  resolvePaths, sha256,
  stripFrontmatter, extractSection, buildSectionText, buildZcodeMemoryText, memoryIndexLine,
  mergeClaudeSection, sectionInFile, listSections, frontmatterDescription,
  projectPrefix, matchZcodeProjects,
  readRuleBody, ruleTargets,
  syncRule, checkRule,
  createRule, updateRule, deleteRule, getRule, getRuleBySlug,
  ensureSeeded, listBackups, describeTargets, validateRuleInput,
  discoverSources, importRules,
  // 暴露给调度器与 API 的批量入口
  syncAll, checkAll
};

/**
 * 批量同步：所有启用规则（可按 target 过滤）。逐条 try/catch，失败不抛。
 * @returns {Promise<{items:Object[]}>} items: { rule_id, slug, name, ok, results, error }
 */
async function syncAll(ctx, targetFilter) {
  const rules = (await ctx.store.read('rules')).filter(r => toBool(r.enabled));
  const items = [];
  for (const rule of rules) {
    if (targetFilter && !ruleTargets(rule).includes(targetFilter)) continue;
    try {
      const r = await syncRule(rule, ctx);
      items.push({
        rule_id: rule.id, slug: rule.slug, name: rule.name,
        ok: r.results.every(x => x.ok),
        results: r.results.map(x => ({ target: x.target, status: x.status, error: x.error }))
      });
    } catch (e) {
      items.push({ rule_id: rule.id, slug: rule.slug, name: rule.name, ok: false, results: [], error: String((e && e.message) || e) });
    }
  }
  return { items };
}

/** 批量漂移检测（只读）。返回逐条状态，供调度器打告警日志 */
async function checkAll(ctx) {
  const rules = (await ctx.store.read('rules')).filter(r => toBool(r.enabled));
  const items = [];
  for (const rule of rules) {
    try {
      const r = await checkRule(rule, ctx);
      items.push({ rule_id: rule.id, slug: rule.slug, name: rule.name, results: r.results });
    } catch (e) {
      items.push({ rule_id: rule.id, slug: rule.slug, name: rule.name, results: [], error: String((e && e.message) || e) });
    }
  }
  return { items };
}
