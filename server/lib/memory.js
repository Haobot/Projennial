/**
 * memory.js —— 统一记忆盘点（Memory Hub，M12.1，只读）
 *
 * 定位：把本机 AI 编码工具散落的"记忆"（全局指令 / 项目指令 / 技能 / 自动记忆）
 * 统一盘点成「位置 × 工具」关系模型，并给出可解释的归类建议。
 *
 * 铁律：
 *  1) 本模块只读：不写任何扫描目标（会话/记忆/规则/项目文件），所有写操作属于 M12.3；
 *  2) 不猜：位置是否被某工具读取来自 TOOL_META / 位置注册表；实例是否生效看真实路径存在性；
 *     项目↔ZCode/Kimi 记忆目录用哈希精确匹配，不靠名字前缀；
 *  3) 有界：单文件 <=256KB、单次 <=800 个文件、<=3 秒；正文不写日志；
 *  4) 测试通道：opts.homeDir 或环境变量 PM_MEMORY_HOME 可把用户目录整体重定向到沙箱，
 *     与真实 ~/.dsh ~/.kimi-code ~/.zcode ~/.trae ~/.codebuddy 完全隔离。
 *
 * 与 rulesync.js 的分工：rulesync 是"分发内核"（已验收，负责写多目标 + 备份 + 漂移）；
 * 本模块是"关系与盘点层"，M12.3 起复用 rulesync 的写入器，不重复实现写逻辑。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// ---------------- 常量 ----------------
const MAX_FILE_BYTES = 256 * 1024;
const MAX_FILES = 800;
const MAX_SCAN_MS = 3000;
const MAX_BODY = 8 * 1024;
const PREVIEW_LEN = 200;
const MAX_SUGGESTIONS = 40;
const CACHE_TTL_MS = 60 * 1000;

const TOOL_META = [
  { id: 'dsh', name: 'DSH', vendor: 'DeepSeek', dir: '.dsh' },
  { id: 'kimi', name: 'Kimi Code', vendor: 'Moonshot', dir: '.kimi-code' },
  { id: 'zcode', name: 'ZCode', vendor: 'Z.AI', dir: '.zcode' },
  { id: 'trae', name: 'TRAE', vendor: '字节跳动', dir: '.trae' },
  { id: 'codebuddy', name: 'CodeBuddy', vendor: '腾讯', dir: '.codebuddy' }
];

const KIND_LABEL = {
  instructions: '指令', skill: '技能', memory: '自动记忆', sessions: '会话'
};

// ---------------- 小工具 ----------------
function sha1(s) {
  return crypto.createHash('sha1').update(String(s), 'utf8').digest('hex');
}
function existsSafe(p) {
  try { fs.statSync(p); return true; } catch (e) { return false; }
}
function isDirSafe(p) {
  try { return fs.statSync(p).isDirectory(); } catch (e) { return false; }
}
function hrtimeMs(t0) { return Number((process.hrtime.bigint() - t0) / 1000000n); }
function tilde(p, home) {
  const s = String(p || '');
  if (home && s.startsWith(home)) return '~' + s.slice(home.length);
  return s;
}
function safeReadText(file, maxBytes) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    const len = Math.min(st.size, maxBytes || MAX_FILE_BYTES);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, len, 0); } finally { fs.closeSync(fd); }
    return buf.toString('utf8');
  } catch (e) {
    return null;
  }
}
function listDirSafe(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return []; }
}
function countDirsAndFiles(dir, depth) {
  let dirs = 0, files = 0;
  for (const e of listDirSafe(dir)) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      dirs++;
      if (depth >= 2) {
        for (const s of listDirSafe(p)) { if (s.isDirectory()) dirs++; else files++; }
      }
    } else if (e.isFile()) files++;
  }
  return { dirs, files };
}

// ---------------- Markdown 解析 ----------------
/** 按二级标题（两个井号）切分；代码围栏内的标题不算 */
function splitMarkdownSections(text) {
  const src = String(text || '').replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  const sections = [];
  const head = [];
  let cur = null;
  let fence = false;
  for (const line of lines) {
    if (/^\s*(\x60\x60\x60|~~~)/.test(line)) fence = !fence;
    const m = !fence && /^##\s+(.+?)\s*$/.exec(line);
    if (m) {
      if (cur) sections.push(cur);
      cur = { title: m[1].trim(), body: '' };
    } else if (cur) {
      cur.body += line + '\n';
    } else {
      head.push(line);
    }
  }
  if (cur) sections.push(cur);
  return {
    header: head.join('\n').trim(),
    sections: sections.map((s) => ({ title: s.title, body: s.body.trim() })).filter((s) => s.title)
  };
}

/** 极简 YAML frontmatter 解析：顶层 key: value + 一层嵌套（metadata.type）+ 块标量 */
function parseFrontmatter(text) {
  const src = String(text || '').replace(/\r\n?/g, '\n');
  if (!src.startsWith('---\n')) return { data: {}, body: src };
  const end = src.indexOf('\n---', 3);
  if (end < 0) return { data: {}, body: src };
  const fm = src.slice(4, end);
  let body = src.slice(end + 4);
  if (body.startsWith('\n')) body = body.slice(1);
  const data = {};
  let parent = '';
  let blockKey = '';
  let blockLines = [];
  const flushBlock = () => {
    if (blockKey) { data[blockKey] = blockLines.join(' ').trim(); blockKey = ''; blockLines = []; }
  };
  for (const raw of fm.split('\n')) {
    if (!raw.trim()) { flushBlock(); continue; }
    const indent = (raw.match(/^\s*/) || [''])[0].length;
    const line = raw.trim();
    if (blockKey) {
      if (indent >= 2) { blockLines.push(line); continue; }
      flushBlock();
    }
    const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1], val = m[2].trim();
    if (indent >= 2 && parent) {
      if (!data[parent] || typeof data[parent] !== 'object') data[parent] = {};
      data[parent][key] = unquote(val);
      continue;
    }
    if (val === '') { parent = key; data[key] = {}; continue; }
    parent = '';
    if (/^[>|][+-]?$/.test(val)) { blockKey = key; blockLines = []; continue; }
    data[key] = unquote(val);
  }
  flushBlock();
  return { data, body };
}
function unquote(v) {
  const s = String(v).trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
  return s;
}

// ---------------- 正文归一化（重复识别）----------------
function normalizeBody(text) {
  let s = String(text || '').replace(/\r\n?/g, '\n');
  s = s.replace(/^---[\s\S]*?\n---\s*/, '');
  s = s.toLowerCase();
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  s = s.replace(/https?:\/\/\S+/g, ' ');
  s = s.replace(/\b[0-9a-f]{32,}\b/g, ' ');
  s = s.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');
  s = s.replace(/[\s\u3000]+/g, ' ');
  s = s.replace(/[，。；：、！？,.;:!?]/g, '');
  s = s.replace(/[-*>#|[\]()]/g, ' ');
  return s.replace(/\s+/g, '').trim();
}
function normalizeTitle(t) {
  return String(t || '').toLowerCase().replace(/[，。；：、！？,.;:!?：\s\-—]/g, '');
}

// ---------------- 位置注册表 ----------------
function userLocations(home) {
  return [
    { id: 'shared-agents', label: '共享 agents 指令', kind: 'instructions', scope: 'user',
      file: path.join(home, '.agents', 'AGENTS.md'), consumers: ['dsh', 'kimi'], format: 'markdown',
      readOnly: false, note: 'DSH / Kimi 用户级都会读；ZCode/TRAE/CodeBuddy 不读' },
    { id: 'shared-skills', label: '共享技能', kind: 'skill', scope: 'user',
      dir: path.join(home, '.agents', 'skills'), consumers: ['dsh', 'kimi', 'zcode'], format: 'skills',
      readOnly: false, note: 'DSH/Kimi/ZCode 会读；TRAE 仅确认项目级 .agents/skills' },
    { id: 'dsh-global', label: 'DSH 全局指令', kind: 'instructions', scope: 'user',
      primary: true,
      file: path.join(home, '.dsh', 'AGENTS.md'), consumers: ['dsh'], format: 'markdown',
      readOnly: false, note: 'DSH 用户全局链：$DSH_HOME/AGENTS.md -> ~/.agents/AGENTS.md' },
    { id: 'dsh-skills', label: 'DSH 用户技能', kind: 'skill', scope: 'user',
      dir: path.join(home, '.dsh', 'skills'), consumers: ['dsh'], format: 'skills', readOnly: false },
    { id: 'kimi-global', label: 'Kimi 全局指令', kind: 'instructions', scope: 'user',
      primary: true,
      file: path.join(home, '.kimi-code', 'AGENTS.md'), consumers: ['kimi'], format: 'markdown',
      readOnly: false, note: 'Kimi 用户级：~/.kimi-code/AGENTS.md（+ ~/.agents/AGENTS.md）' },
    { id: 'kimi-skills', label: 'Kimi 用户技能', kind: 'skill', scope: 'user',
      dir: path.join(home, '.kimi-code', 'skills'), consumers: ['kimi'], format: 'skills', readOnly: false },
    { id: 'zcode-global', label: 'ZCode 全局指令', kind: 'instructions', scope: 'user',
      primary: true,
      file: path.join(home, '.zcode', 'AGENTS.md'), consumers: ['zcode'], format: 'markdown',
      readOnly: false, note: 'ZCode 用户默认指令；不存在时 ZCode 没有全局规则' },
    { id: 'zcode-skills', label: 'ZCode 用户技能', kind: 'skill', scope: 'user',
      dir: path.join(home, '.zcode', 'skills'), consumers: ['zcode'], format: 'skills', readOnly: false },
    { id: 'trae-user', label: 'TRAE 个人规则（单文件）', kind: 'instructions', scope: 'user',
      primary: true,
      file: path.join(home, '.trae', 'user_rules.md'), consumers: ['trae'], format: 'markdown',
      readOnly: false, note: 'TRAE 设置里的「个人规则」legacy 单文件' },
    { id: 'trae-user-rules', label: 'TRAE 个人规则（多文件）', kind: 'instructions', scope: 'user',
      dir: path.join(home, '.trae', 'user_rules'), consumers: ['trae'], format: 'rule-files',
      readOnly: false, note: '~/.trae/user_rules/**/*.md（≤3 层），与单文件合并' },
    { id: 'trae-user-skills', label: 'TRAE 用户技能', kind: 'skill', scope: 'user',
      dir: path.join(home, '.trae', 'skills'), consumers: ['trae'], format: 'skills', readOnly: false },
    { id: 'trae-memory', label: 'TRAE 全局记忆', kind: 'memory', scope: 'user',
      file: path.join(home, '.trae', 'memory', 'user_profile.md'), consumers: ['trae'], format: 'markdown',
      readOnly: true, note: 'TRAE 记忆开关开启后由 AI 自动写入（本机未生成）' },
    { id: 'trae-builtin-skills', label: 'TRAE 内置技能', kind: 'skill', scope: 'user',
      dir: path.join(home, '.trae', 'builtin_skills'), consumers: ['trae'], format: 'skills',
      readOnly: true, builtin: true, note: 'TRAE 自带技能，只读展示' },
    { id: 'codebuddy-rules', label: 'CodeBuddy 用户规则', kind: 'instructions', scope: 'user',
      primary: true,
      dir: path.join(home, '.codebuddy', 'rules'), consumers: ['codebuddy'], format: 'rule-files',
      readOnly: false, note: '~/.codebuddy/rules/**/*.{md,mdc}（alwaysApply 全量 / description 按需）' },
    { id: 'codebuddy-skills', label: 'CodeBuddy 用户技能', kind: 'skill', scope: 'user',
      dir: path.join(home, '.codebuddy', 'skills'), consumers: ['codebuddy'], format: 'skills', readOnly: false },
    { id: 'codebuddy-memory', label: 'CodeBuddy 全局记忆', kind: 'memory', scope: 'user',
      dir: codebuddyMemoryDir(home), consumers: ['codebuddy'], format: 'memory-dir',
      readOnly: true, note: 'CodeBuddy 记忆（AI 自动写入，跨项目）；本机为空' }
  ];
}

/** CodeBuddy 记忆目录（macOS 已确认；Windows/Linux 路径未验证，存在才展示） */
function codebuddyMemoryDir(home) {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, 'CodeBuddyExtension', 'Data', 'Public', '.memories');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'CodeBuddyExtension', 'Data', 'Public', '.memories');
  }
  return path.join(home, '.config', 'CodeBuddyExtension', 'Data', 'Public', '.memories');
}


const PROJECT_LOCATION_DEFS = [
  { id: 'project-agents', label: '项目 AGENTS.md', kind: 'instructions',
    rel: 'AGENTS.md', consumers: ['dsh', 'kimi', 'zcode', 'trae'], format: 'markdown', readOnly: false,
    note: 'DSH/Kimi/ZCode/TRAE 都读；CodeBuddy 仅在没有 CODEBUDDY.md 时回退读它' },
  { id: 'project-claude', label: '项目 CLAUDE.md', kind: 'instructions',
    rel: 'CLAUDE.md', consumers: ['dsh'], format: 'markdown', readOnly: false,
    note: 'DSH 项目链会读；Claude Code 不在本期纳管；TRAE 默认不读（需开启 importClaudeMd）' },
  { id: 'project-agents-skills', label: '项目共享技能', kind: 'skill',
    rel: '.agents/skills', consumers: ['dsh', 'kimi', 'zcode', 'trae'], format: 'skills', readOnly: false,
    note: 'DSH/Kimi/ZCode 确认读取；TRAE 确认项目级，全局未证实' },
  { id: 'project-trae-rules', label: 'TRAE 工作区规则', kind: 'instructions',
    rel: path.join('.trae', 'rules'), consumers: ['trae'], format: 'rule-files', readOnly: false,
    note: '<repo>/.trae/rules/**/*.md（≤3 层），多规则模式' },
  { id: 'project-trae-skills', label: 'TRAE 项目技能', kind: 'skill',
    rel: path.join('.trae', 'skills'), consumers: ['trae'], format: 'skills', readOnly: false },
  { id: 'project-codebuddy-rules', label: 'CodeBuddy 项目规则', kind: 'instructions',
    rel: path.join('.codebuddy', 'rules'), consumers: ['codebuddy'], format: 'rule-files', readOnly: false },
  { id: 'project-codebuddy', label: 'CodeBuddy 项目指令', kind: 'instructions',
    candidates: ['CODEBUDDY.md', path.join('.codebuddy', 'CODEBUDDY.md')], consumers: ['codebuddy'],
    format: 'first-existing', readOnly: false,
    note: 'CODEBUDDY.md -> .codebuddy/CODEBUDDY.md -> AGENTS.md（前两者都不存在时回退 AGENTS.md）' }
];


// ---------------- 扫描核心 ----------------
function firstLine(text) {
  const s = String(text || '').replace(/\r\n?/g, '\n').split('\n').map((x) => x.trim()).filter(Boolean);
  for (const line of s) {
    if (/^#/.test(line)) continue;
    return line.replace(/^[-*>\s]+/, '').slice(0, 160);
  }
  return '';
}

function makeItem(loc, ctx, opt) {
  const body = String(opt.body || '').slice(0, MAX_BODY);
  const norm = normalizeBody(body);
  const normHash = norm.length >= 16 ? sha1(norm) : '';
  const id = 'm_' + sha1([loc.id, normalizeTitle(opt.title), normHash || body].join('|')).slice(0, 16);
  return {
    id,
    locationId: loc.id,
    sourceId: loc.clusterId || loc.id,
    locationLabel: loc.label,
    kind: opt.kind || 'section',
    scope: loc.scope,
    projectId: loc.projectId || '',
    projectName: loc.projectName || '',
    title: String(opt.title || '').slice(0, 200),
    description: String(opt.description || '').slice(0, 200),
    preview: body.slice(0, PREVIEW_LEN),
    body,
    bytes: Buffer.byteLength(body, 'utf8'),
    normHash,
    bodyHash: sha1(body),
    mtime: ctx.mtimeOf(loc) || '',
    sourcePath: loc.file || loc.dir || '',
    displayPath: tilde(loc.file || loc.dir || '', ctx.home),
    readOnly: !!loc.readOnly,
    builtin: !!loc.builtin,
    toolIds: (loc.consumers || []).slice()
  };
}

function scanMarkdownLocation(loc, ctx) {
  const text = safeReadText(loc.file, MAX_FILE_BYTES);
  if (text === null) return { items: [], error: '' };
  ctx.files++;
  const { header, sections } = splitMarkdownSections(text);
  const items = [];
  for (const s of sections) {
    items.push(makeItem(loc, ctx, { kind: 'section', title: s.title, body: s.body, description: firstLine(s.body) }));
  }
  if (!sections.length && text.trim()) {
    items.push(makeItem(loc, ctx, {
      kind: 'file',
      title: path.basename(loc.file).replace(/\.md$/i, ''),
      body: text,
      description: firstLine(header || text)
    }));
  }
  return { items, error: '' };
}

function scanSkillDir(loc, ctx) {
  const items = [];
  for (const e of listDirSafe(loc.dir)) {
    if (ctx.files >= MAX_FILES || ctx.overBudget()) break;
    const p = path.join(loc.dir, e.name);
    let skillFile = '';
    if (e.isDirectory()) skillFile = path.join(p, 'SKILL.md');
    else if (e.isFile() && /\.md$/i.test(e.name)) skillFile = p;
    if (!skillFile || !existsSafe(skillFile)) continue;
    const text = safeReadText(skillFile, MAX_FILE_BYTES);
    if (text === null) continue;
    ctx.files++;
    const parsed = parseFrontmatter(text);
    const name = parsed.data.name || path.basename(p, path.extname(p));
    const desc = parsed.data.description || firstLine(parsed.body);
    const sub = Object.assign({}, loc, { file: skillFile, dir: undefined });
    items.push(makeItem(sub, ctx, {
      kind: 'skill',
      title: String(name).slice(0, 120),
      body: parsed.body,
      description: String(desc).slice(0, 200)
    }));
  }
  return { items, error: '' };
}

function collectFiles(dir, depth, exts, out, ctx) {
  if (depth > 3) return;
  for (const e of listDirSafe(dir)) {
    if (ctx && (ctx.files >= MAX_FILES || ctx.overBudget())) return;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) collectFiles(p, depth + 1, exts, out, ctx);
    else if (e.isFile() && exts.test(e.name)) out.push(p);
  }
}

function scanRuleFiles(loc, ctx) {
  const items = [];
  const files = [];
  collectFiles(loc.dir, 0, /\.(md|mdc)$/i, files, ctx);
  for (const file of files) {
    if (ctx.files >= MAX_FILES || ctx.overBudget()) break;
    const text = safeReadText(file, MAX_FILE_BYTES);
    if (text === null) continue;
    ctx.files++;
    const parsed = parseFrontmatter(text);
    const sub = { id: loc.id, clusterId: loc.id + ':' + path.relative(loc.dir, file), label: loc.label, kind: loc.kind,
      scope: loc.scope, consumers: loc.consumers, readOnly: loc.readOnly, file: file };
    const split = splitMarkdownSections(parsed.body);
    if (split.sections.length) {
      for (const s of split.sections) {
        items.push(makeItem(sub, ctx, { kind: 'section', title: s.title, body: s.body, description: firstLine(s.body) }));
      }
    } else {
      items.push(makeItem(sub, ctx, {
        kind: 'file',
        title: parsed.data.description || path.basename(file).replace(/\.(md|mdc)$/i, ''),
        body: parsed.body,
        description: firstLine(parsed.body)
      }));
    }
  }
  return { items, error: '' };
}

function scanMemoryDir(loc, ctx) {
  const items = [];
  const files = [];
  collectFiles(loc.dir, 0, /\.(md|mdc)$/i, files, ctx);
  for (const file of files) {
    if (ctx.files >= MAX_FILES || ctx.overBudget()) break;
    const text = safeReadText(file, MAX_FILE_BYTES);
    if (text === null) continue;
    ctx.files++;
    const parsed = parseFrontmatter(text);
    const sub = { id: loc.id, clusterId: loc.id + ':' + path.basename(file), label: loc.label, kind: 'memory',
      scope: loc.scope, consumers: loc.consumers, readOnly: true, file: file };
    const title = parsed.data.title || parsed.data.name || path.basename(file).replace(/\.(md|mdc)$/i, '');
    const desc = parsed.data.description || firstLine(parsed.body);
    const item = makeItem(sub, ctx, { kind: 'memory', title: title, body: parsed.body, description: desc });
    item.memoryType = parsed.data.category || parsed.data.type || '';
    items.push(item);
  }
  return { items, error: '' };
}


function zcodeProjectDirName(folderPath) {
  const abs = path.resolve(String(folderPath || ''));
  const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  const base = path.basename(abs).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'project';
  return base + '-' + hash;
}

function scanZcodeMemory(loc, ctx, projects) {
  const items = [];
  const orphans = [];
  const byExpected = new Map();
  for (const p of projects) byExpected.set(zcodeProjectDirName(p.folder_path), p);
  for (const e of listDirSafe(loc.dir)) {
    if (ctx.files >= MAX_FILES || ctx.overBudget()) break;
    if (!e.isDirectory()) continue;
    const dirName = e.name;
    const memDir = path.join(loc.dir, dirName, 'memory');
    if (!isDirSafe(memDir)) continue;
    const project = byExpected.get(dirName) || null;
    let count = 0;
    for (const f of listDirSafe(memDir)) {
      if (ctx.files >= MAX_FILES || ctx.overBudget()) break;
      if (!f.isFile() || !/\.md$/i.test(f.name) || f.name === 'MEMORY.md') continue;
      const file = path.join(memDir, f.name);
      const text = safeReadText(file, MAX_FILE_BYTES);
      if (text === null) continue;
      ctx.files++;
      const parsed = parseFrontmatter(text);
      const meta = (parsed.data.metadata && typeof parsed.data.metadata === 'object') ? parsed.data.metadata : {};
      const sub = {
        id: loc.id, clusterId: 'zcode-memory:' + dirName, label: loc.label, kind: 'memory', scope: 'project',
        consumers: ['zcode'], readOnly: true, file,
        projectId: project ? project.id : '', projectName: project ? project.name : ''
      };
      const split = splitMarkdownSections(parsed.body);
      let mTitle = parsed.data.name || f.name.replace(/\.md$/i, '');
      let mBody = parsed.body;
      let mDesc = parsed.data.description || firstLine(parsed.body);
      // ZCode 记忆正文通常是「二级标题 + 规则正文」：与指令文件的 section 对齐，便于跨工具比对
      if (split.sections.length === 1) {
        mTitle = split.sections[0].title || mTitle;
        mBody = split.sections[0].body;
        mDesc = mDesc || firstLine(mBody);
      }
      const item = makeItem(sub, ctx, {
        kind: 'memory',
        title: mTitle,
        body: mBody,
        description: mDesc
      });
      item.memoryType = meta.type || '';
      item.originSessionId = meta.originSessionId || '';
      item.zcodeDir = dirName;
      items.push(item);
      count++;
    }
    if (!project) {
      orphans.push({
        dirName,
        path: tilde(path.join(loc.dir, dirName), ctx.home),
        memoryCount: count,
        reason: '目录名里的哈希对不上任何受管项目的绝对路径（可能仓库已搬家或删除）'
      });
    }
  }
  return { items, orphans, error: '' };
}

function kimiWorkspaceMap(home) {
  const file = path.join(home, '.kimi-code', 'workspaces.json');
  const text = safeReadText(file, 256 * 1024);
  if (!text) return [];
  try {
    const j = JSON.parse(text);
    return Object.entries((j && j.workspaces) || {}).map(([id, w]) => ({ id, root: w.root || '', name: w.name || '' }));
  } catch (e) { return []; }
}

/** DSH 会话目录名编码：--Users-hwp-Dev-DVG-VibePI-- */
function encodeDshSessionDir(absPath) {
  const parts = path.resolve(String(absPath || '')).split(path.sep).filter(Boolean);
  return '--' + parts.join('-') + '--';
}

/** 每个受管项目的 DSH / Kimi 会话数（只读计数；ZCode 会话无项目映射，不纳入） */
function projectSessionCounts(home, projects) {
  const out = {};
  const dshRoot = path.join(home, '.dsh', 'sessions');
  const kimiRoot = path.join(home, '.kimi-code', 'sessions');
  const kimiWs = kimiWorkspaceMap(home);
  const countDirs = (dir) => listDirSafe(dir).filter((e) => e.isDirectory()).length;
  for (const p of projects || []) {
    const rec = { dsh: 0, kimi: 0 };
    try {
      const dir = path.join(dshRoot, encodeDshSessionDir(p.folder_path));
      if (isDirSafe(dir)) rec.dsh = countDirs(dir);
    } catch (e) { }
    try {
      const h = crypto.createHash('sha256').update(path.resolve(String(p.folder_path || ''))).digest('hex').slice(0, 12);
      const ws = kimiWs.find((w) => String(w.id || '').endsWith('_' + h));
      if (ws) {
        const dir = path.join(kimiRoot, ws.id);
        if (isDirSafe(dir)) rec.kimi = countDirs(dir);
      }
    } catch (e) { }
    out[p.id] = rec;
  }
  return out;
}

// ---------------- 快照 ----------------
function countSessions(loc) {
  const dir = loc.dir;
  if (loc.id === 'zcode-rollout') {
    return { workspaces: 0, sessions: listDirSafe(dir).filter((e) => e.isFile()).length };
  }
  let workspaces = 0, sessions = 0;
  for (const e of listDirSafe(dir)) {
    if (!e.isDirectory()) continue;
    workspaces++;
    for (const s of listDirSafe(path.join(dir, e.name))) {
      if (s.isDirectory()) sessions++;
    }
  }
  return { workspaces: workspaces, sessions: sessions };
}

function sessionLocations(home) {
  return [
    { id: 'dsh-sessions', label: 'DSH 会话', kind: 'sessions', scope: 'user',
      dir: path.join(home, '.dsh', 'sessions'), consumers: ['dsh'], readOnly: true,
      note: '只读计数：项目目录 / 会话目录' },
    { id: 'kimi-sessions', label: 'Kimi 会话', kind: 'sessions', scope: 'user',
      dir: path.join(home, '.kimi-code', 'sessions'), consumers: ['kimi'], readOnly: true,
      note: '只读计数：工作区 / 会话目录' },
    { id: 'zcode-rollout', label: 'ZCode 模型 IO 记录', kind: 'sessions', scope: 'user',
      dir: path.join(home, '.zcode', 'cli', 'rollout'), consumers: ['zcode'], readOnly: true,
      note: '只读计数：model-io JSONL 文件数' }
  ];
}

/**
 * 构建快照（可通过 opts 注入 home/projects，便于在沙箱测试）
 * @param {object} opts { homeDir?, projects?, rules?, checkApps? }
 */
function buildSnapshot(opts) {
  const o = opts || {};
  const envHome = process.env.PM_MEMORY_HOME;
  const home = path.resolve(o.homeDir || envHome || os.homedir());
  const isRealHome = !o.homeDir && !envHome && home === path.resolve(os.homedir());
  const checkApps = o.checkApps !== undefined ? !!o.checkApps : isRealHome;
  const projects = (o.projects || []).filter((p) => p && p.folder_path && String(p.scan_enabled) !== '0' && p.status !== 'archived');
  const rules = o.rules || [];
  const managedHashes = new Set();
  for (const r of rules) {
    if (!r || !r.body) continue;
    const n = normalizeBody(r.body);
    if (n.length >= 16) managedHashes.add(sha1(n));
    const sec = splitMarkdownSections(r.body);
    for (const x of sec.sections) {
      const nb = normalizeBody(x.body);
      if (nb.length >= 16) managedHashes.add(sha1(nb));
    }
  }
  const t0 = process.hrtime.bigint();
  const ctx = {
    home,
    files: 0,
    warnings: [],
    overBudget: () => hrtimeMs(t0) > MAX_SCAN_MS,
    mtimeOf: (loc) => {
      const p = loc.file || loc.dir;
      try { return fs.statSync(p).mtime.toISOString().replace('T', ' ').slice(0, 19); } catch (e) { return ''; }
    }
  };

  // ---- 工具安装探测 ----
  const tools = TOOL_META.map((t) => {
    const cfgDir = path.join(home, t.dir);
    let installed = existsSafe(cfgDir);
    if (!installed && checkApps) {
      const appMap = {
        zcode: ['/Applications/ZCode.app'],
        trae: ['/Applications/Trae.app', '/Applications/TRAE SOLO.app'],
        codebuddy: ['/Applications/CodeBuddy.app']
      };
      installed = (appMap[t.id] || []).some(existsSafe);
    }
    return { id: t.id, name: t.name, vendor: t.vendor, installed: installed,
      locations: 0, itemCount: 0, sessionCount: 0, workspaceCount: 0 };
  });
  const installedOf = {};
  for (const t of tools) installedOf[t.id] = t.installed;
  const coveredTools = (consumers) => (consumers || []).filter((tid) => installedOf[tid]);

  // ---- 位置 + 条目 ----
  const locations = [];
  const items = [];
  function addLocation(loc, res) {
    const exists = !!(loc.file ? existsSafe(loc.file) : isDirSafe(loc.dir));
    const consumers = (loc.consumers || []).slice();
    if (loc.kind === 'sessions') {
      const c = res.count || { workspaces: 0, sessions: 0 };
      locations.push({
        id: loc.id, label: loc.label, kind: loc.kind, scope: loc.scope, file: loc.file, dir: loc.dir,
        consumers, itemCount: 0, sessionCount: c.sessions, workspaceCount: c.workspaces, exists,
        displayPath: tilde(loc.file || loc.dir, home), format: 'count',
        readOnly: true, writable: false, note: loc.note || '', builtin: false
      });
      return;
    }
    locations.push({
      id: loc.id, label: loc.label, kind: loc.kind, scope: loc.scope,
      projectId: loc.projectId || '', projectName: loc.projectName || '',
      file: loc.file, dir: loc.dir, consumers, itemCount: res.items.length, exists,
      displayPath: tilde(loc.file || loc.dir, home), format: loc.format || '',
      readOnly: !!loc.readOnly, writable: !loc.readOnly, note: loc.note || '',
      builtin: !!loc.builtin, primary: !!loc.primary
    });
    for (const it of res.items) items.push(it);
  }

  for (const loc of userLocations(home)) {
    let res;
    if (loc.kind === 'instructions') {
      res = loc.format === 'rule-files' ? scanRuleFiles(loc, ctx) : scanMarkdownLocation(loc, ctx);
    } else if (loc.kind === 'skill') {
      res = scanSkillDir(loc, ctx);
    } else if (loc.kind === 'memory') {
      res = loc.format === 'memory-dir' ? scanMemoryDir(loc, ctx) : scanMarkdownLocation(loc, ctx);
      for (const it of res.items) it.kind = 'memory';
    } else {
      continue;
    }
    addLocation(loc, res);
  }


  const zcodeProjectsLoc = {
    id: 'zcode-memory', label: 'ZCode 工作区记忆', kind: 'memory', scope: 'project',
    dir: path.join(home, '.zcode', 'cli', 'memories', 'projects'), consumers: ['zcode'],
    readOnly: true, note: 'ZCode 自动写入的私有记忆，按项目绝对路径哈希分桶；其他工具读不到'
  };
  const zmem = scanZcodeMemory(zcodeProjectsLoc, ctx, projects);
  addLocation(zcodeProjectsLoc, zmem);

  const projectViews = [];
  for (const p of projects) {
    const folder = p.folder_path;
    const pLocations = [];
    for (const def of PROJECT_LOCATION_DEFS) {
      let target = '';
      let targetExists = false;
      let loc;
      let res;
      if (def.format === 'first-existing') {
        const candidates = (def.candidates || []).map((rel) => path.join(folder, rel));
        const found = candidates.find(existsSafe) || candidates[0];
        target = found;
        targetExists = candidates.some(existsSafe);
        loc = {
          id: 'project:' + p.id + ':' + def.id, baseId: def.id, label: def.label, kind: def.kind,
          scope: 'project', projectId: p.id, projectName: p.name,
          file: found, dir: undefined, consumers: def.consumers.slice(),
          format: 'markdown', readOnly: !!def.readOnly, note: def.note || ''
        };
        // 前两者都不存在时 CodeBuddy 回退读 AGENTS.md：由 project-agents 位置承担，这里零内容
        res = targetExists ? scanMarkdownLocation(loc, ctx) : { items: [], error: '' };
      } else {
        target = path.join(folder, def.rel);
        targetExists = existsSafe(target);
        const consumers = def.consumers.slice();
        if (def.id === 'project-agents') {
          const hasCb = existsSafe(path.join(folder, 'CODEBUDDY.md')) ||
            existsSafe(path.join(folder, '.codebuddy', 'CODEBUDDY.md'));
          if (!hasCb && consumers.indexOf('codebuddy') < 0) consumers.push('codebuddy');
        }
        const isDirFormat = def.format === 'skills' || def.format === 'rule-files';
        loc = {
          id: 'project:' + p.id + ':' + def.id, baseId: def.id, label: def.label, kind: def.kind,
          scope: 'project', projectId: p.id, projectName: p.name,
          file: isDirFormat ? undefined : target,
          dir: isDirFormat ? target : undefined,
          consumers: consumers, format: def.format, readOnly: !!def.readOnly, note: def.note || ''
        };
        if (def.format === 'skills') res = scanSkillDir(loc, ctx);
        else if (def.format === 'rule-files') res = scanRuleFiles(loc, ctx);
        else res = scanMarkdownLocation(loc, ctx);
      }
      addLocation(loc, res);
      pLocations.push({ id: def.id, label: def.label, path: tilde(target, home), exists: targetExists, itemCount: res.items.length });
    }

    projectViews.push({ id: p.id, name: p.name, folderPath: folder, displayPath: tilde(folder, home), locations: pLocations });
  }

  for (const loc of sessionLocations(home)) {
    addLocation(loc, { items: [], count: countSessions(loc) });
  }

  // ---- 覆盖度 ----
  const locById = {};
  for (const loc of locations) locById[loc.id] = loc;
  for (const it of items) {
    it.coverageTools = coveredTools((locById[it.locationId] || {}).consumers);
    if (it.normHash && managedHashes.has(it.normHash)) it.managedByRule = true;
  }

  // ---- 重复簇 ----
  const clustersMap = new Map();
  for (const it of items) {
    if (!it.normHash || it.builtin) continue;
    if (!clustersMap.has(it.normHash)) clustersMap.set(it.normHash, []);
    clustersMap.get(it.normHash).push(it);
  }
  const clusters = [];
  for (const [hash, list] of clustersMap) {
    if (list.length < 2) continue;
    const locs = [...new Set(list.map((x) => x.sourceId || x.locationId))];
    if (locs.length < 2) continue;
    const coverage = [...new Set([].concat.apply([], list.map((x) => x.coverageTools || [])))];
    for (const it of list) it.clusterCoverage = coverage;
    clusters.push({
      normHash: hash, title: list[0].title,
      itemIds: list.map((x) => x.id), count: list.length, locationIds: locs,
      managed: list.every((x) => x.managedByRule),
      projectIds: [...new Set(list.map((x) => x.projectId).filter(Boolean))],
      coverageTools: coverage,
      items: list.map((x) => ({ id: x.id, title: x.title, locationId: x.locationId,
        locationLabel: x.locationLabel, toolIds: x.toolIds, path: x.displayPath }))
    });
  }
  for (const it of items) if (!it.clusterCoverage) it.clusterCoverage = it.coverageTools;

  // ---- 统计 / 体检 ----
  const activeItems = items.filter((x) => !x.builtin);
  const duplicateItemCount = clusters.reduce((a, c) => a + c.count, 0);
  const managedItemCount = activeItems.filter((x) => x.managedByRule).length;
  const publicItems = activeItems.filter((x) => (x.clusterCoverage || []).length >= 2);
  const privateItems = activeItems.filter((x) => (x.clusterCoverage || []).length < 2);
  const sharedAgentsLoc = locations.find((l) => l.id === 'shared-agents');
  const crossToolDup = clusters.filter((c) =>
    c.locationIds.includes('dsh-global') && c.locationIds.includes('kimi-global')).length;
  const orphanCount = zmem.orphans.length;
  const reasons = [];
  const dupRate = activeItems.length ? duplicateItemCount / activeItems.length : 0;
  const dupPenalty = Math.min(20, Math.round(dupRate * 40));
  const orphanPenalty = Math.min(16, orphanCount * 2);
  const sharedPenalty = (sharedAgentsLoc && !sharedAgentsLoc.exists && crossToolDup > 0) ? 8 : 0;
  if (duplicateItemCount) reasons.push(duplicateItemCount + ' 个条目存在多份副本');
  if (orphanCount) reasons.push(orphanCount + ' 个 ZCode 记忆目录找不到对应项目');
  if (sharedPenalty) reasons.push('DSH/Kimi 有共同法则，但缺少共享位置 ~/.agents/AGENTS.md');
  const score = Math.max(0, Math.min(100, 100 - dupPenalty - orphanPenalty - sharedPenalty));
  const health = {
    score: score,
    label: score >= 80 ? '健康' : (score >= 60 ? '需关注' : '待整理'),
    reasons: reasons,
    penalties: { duplicate: dupPenalty, orphan: orphanPenalty, shared: sharedPenalty }
  };

  const stats = {
    toolsTotal: tools.length,
    toolsInstalled: tools.filter((t) => t.installed).length,
    locationsTotal: locations.length,
    locationsExisting: locations.filter((l) => l.exists).length,
    itemCount: activeItems.length,
    itemCountAll: items.length,
    publicItemCount: publicItems.length,
    privateItemCount: privateItems.length,
    duplicateClusterCount: clusters.length,
    duplicateItemCount: duplicateItemCount,
    managedItemCount: managedItemCount,
    orphanCount: orphanCount,
    scannedFiles: ctx.files,
    truncated: ctx.files >= MAX_FILES,
    warnings: ctx.warnings.length
  };

  const suggestions = buildSuggestions({
    locations, items: activeItems, clusters, orphans: zmem.orphans, projects,
    projectViews, tools, sharedAgentsLoc, rules
  });

  // ---- 工具 / 项目汇总 ----
  for (const t of tools) {
    t.locations = locations.filter((l) => (l.consumers || []).includes(t.id)).length;
    t.itemCount = activeItems.filter((x) => (x.clusterCoverage || []).includes(t.id)).length;
    const sLoc = locations.filter((l) => l.kind === 'sessions' && (l.consumers || []).includes(t.id));
    t.sessionCount = sLoc.reduce((a, b) => a + (b.sessionCount || 0), 0);
    t.workspaceCount = sLoc.reduce((a, b) => a + (b.workspaceCount || 0), 0);
    t.skills = activeItems.filter((x) => x.kind === 'skill' && (x.clusterCoverage || []).includes(t.id)).length;
  }
  for (const pv of projectViews) {
    pv.zcodeMemoryCount = activeItems.filter((x) => x.kind === 'memory' && x.projectId === pv.id).length;
  }

  return {
    scannedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    durationMs: hrtimeMs(t0),
    homeDir: home,
    sandbox: !isRealHome,
    tools: tools,
    locations: locations.map((l) => ({
      id: l.id, label: l.label, kind: l.kind, scope: l.scope,
      projectId: l.projectId || '', projectName: l.projectName || '',
      path: l.displayPath || '', exists: l.exists, consumers: l.consumers || [],
      itemCount: l.itemCount || 0, sessionCount: l.sessionCount || 0, workspaceCount: l.workspaceCount || 0,
      readOnly: !!l.readOnly, writable: !!l.writable, primary: !!l.primary, format: l.format || '',
      note: l.note || '', builtin: !!l.builtin,
      tools: TOOL_META.reduce((acc, tm) => { acc[tm.id] = (l.consumers || []).indexOf(tm.id) >= 0 && !!installedOf[tm.id]; return acc; }, {})
    })),
    projects: projectViews,
    items: activeItems.map((x) => ({
      id: x.id, locationId: x.locationId, sourceId: x.sourceId || x.locationId, locationLabel: x.locationLabel,
      kind: x.kind, scope: x.scope, projectId: x.projectId, projectName: x.projectName,
      title: x.title, description: x.description, preview: x.preview, body: x.body, bodyHash: x.bodyHash, bytes: x.bytes,
      mtime: x.mtime, path: x.displayPath, readOnly: x.readOnly, builtin: x.builtin, managedByRule: !!x.managedByRule,
      memoryType: x.memoryType || '', toolIds: x.toolIds,
      coverageTools: (x.clusterCoverage || []), public: (x.clusterCoverage || []).length >= 2
    })),
    duplicates: clusters,
    orphans: zmem.orphans,
    suggestions: suggestions,
    stats: stats,
    health: health,
    warnings: ctx.warnings.slice(0, 20)
  };
}

// ---------------- 建议引擎（只读、可解释）----------------
function buildSuggestions(s) {
  const out = [];
  const locLabel = {};
  for (const l of s.locations) locLabel[l.id] = l.label;

  // 1) 本机共享优先：共享位置缺失 + DSH/Kimi 共同法则重复
  if (s.sharedAgentsLoc && !s.sharedAgentsLoc.exists) {
    const cross = s.clusters.filter((c) => c.locationIds.includes('dsh-global') && c.locationIds.includes('kimi-global'));
    if (cross.length) {
      out.push({
        id: 's_shared_home', type: 'shared-home', severity: 'warn',
        title: '建议把 ' + cross.length + ' 条 DSH/Kimi 共同法则收敛到本机共享位置',
        reason: '~/.agents/AGENTS.md 不存在；DSH 与 Kimi 都会读它，集中一份即可消除两份副本（本机共享优先）。',
        evidence: cross.slice(0, 5).map((c) => ({
          title: c.title,
          paths: c.items.filter((x) => x.locationId === 'dsh-global' || x.locationId === 'kimi-global').map((x) => x.path)
        })),
        impact: {
          write: '~/.agents/AGENTS.md',
          coverage: ['dsh', 'kimi'],
          risk: ['ZCode / TRAE / CodeBuddy 不读该文件，如需覆盖须另行分发']
        },
        payload: { itemIds: [].concat.apply([], cross.map((c) => c.itemIds)) }
      });
    }
  } else if (s.sharedAgentsLoc && s.sharedAgentsLoc.exists) {
    const cross = s.clusters.filter((c) => c.locationIds.includes('dsh-global') &&
      c.locationIds.includes('kimi-global') && !c.locationIds.includes('shared-agents'));
    if (cross.length) {
      out.push({
        id: 's_shared_gap', type: 'shared-home', severity: 'info',
        title: '共享位置里还缺 ' + cross.length + ' 条 DSH/Kimi 共同法则',
        reason: '这些小节同时存在于两个工具私有文件中，但不在 ~/.agents/AGENTS.md。',
        evidence: cross.slice(0, 5).map((c) => ({ title: c.title, paths: c.items.map((x) => x.path) })),
        impact: { write: '~/.agents/AGENTS.md', coverage: ['dsh', 'kimi'], risk: [] },
        payload: { itemIds: [].concat.apply([], cross.map((c) => c.itemIds)) }
      });
    }
  }

  // 2) 重复类：按作用域聚合，避免几十条重复建议刷屏；已由 M11 规则库纳管的分发副本跳过
  const projectGroups = new Map();
  const zcodeClusters = [];
  const globalClusters = [];
  const skillClusters = [];
  for (const c of s.clusters) {
    if (c.managed) continue;
    const locs = c.locationIds;
    const isProject = locs.every((id) => id.indexOf('project:') === 0);
    const isZcode = locs.every((id) => id.indexOf('zcode-memory') === 0);
    const isSkill = locs.every((id) => id.indexOf('skills') >= 0);
    if (isProject) {
      const pid = locs[0].split(':')[1];
      if (!projectGroups.has(pid)) projectGroups.set(pid, []);
      projectGroups.get(pid).push(c);
    } else if (isZcode) zcodeClusters.push(c);
    else if (isSkill) skillClusters.push(c);
    else globalClusters.push(c);
  }
  for (const entry of projectGroups) {
    const pid = entry[0], list = entry[1];
    const pv = (s.projectViews || []).find((p) => p.id === pid);
    out.push({
      id: 's_dup_project_' + pid, type: 'duplicate-project', severity: 'warn',
      title: (pv ? pv.name : pid) + ' 有 ' + list.length + ' 组内容在多份项目指令文件中重复',
      reason: '项目 AGENTS.md / CLAUDE.md / CODEBUDDY.md 存在同源副本；改一处不会自动同步其余，容易漂移。',
      evidence: list.slice(0, 4).map((c) => ({ title: c.title, paths: c.items.map((x) => x.path) })),
      impact: { write: '（M12.2 合并为单一权威正文 + 分发副本）', coverage: list[0].coverageTools, risk: ['手工维护多份副本会产生漂移'] },
      payload: { itemIds: [].concat.apply([], list.map((c) => c.itemIds)) }
    });
  }
  if (zcodeClusters.length) {
    out.push({
      id: 's_dup_zcode', type: 'duplicate', severity: 'info',
      title: 'ZCode 记忆里有 ' + zcodeClusters.length + ' 组相同内容分散在不同项目',
      reason: '同一段经验被复制到多个 ZCode 项目记忆里；其中一部分可能是历史手工复制。',
      evidence: zcodeClusters.slice(0, 4).map((c) => ({ title: c.title, paths: c.items.map((x) => x.path) })),
      impact: { write: '（M12.2 合并 / 归档）', coverage: ['zcode'], risk: [] },
      payload: { itemIds: [].concat.apply([], zcodeClusters.map((c) => c.itemIds)) }
    });
  }
  for (const c of skillClusters.slice(0, 3)) {
    out.push({
      id: 's_dup_skill_' + c.normHash.slice(0, 8), type: 'duplicate', severity: 'info',
      title: '技能存在多份副本：' + c.title,
      reason: '同一技能同时存在于 ' + c.locationIds.length + ' 个技能目录中，升级时容易漏改。',
      evidence: c.items.map((x) => ({ title: x.title, path: x.path, location: locLabel[x.locationId] || x.locationId })),
      impact: { write: '（保留一处权威技能目录）', coverage: c.coverageTools, risk: [] },
      payload: { itemIds: c.itemIds.slice() }
    });
  }
  for (const c of globalClusters.slice(0, 4)) {
    out.push({
      id: 's_dup_global_' + c.normHash.slice(0, 8), type: 'duplicate', severity: 'warn',
      title: '同一法则同时存在于 ' + c.locationIds.length + ' 个全局文件：' + c.title,
      reason: '这些工具各写一份副本；内容归一化后一致，但任一处单独修改都会让其余副本漂移。',
      evidence: c.items.map((x) => ({ title: x.title, path: x.path, location: locLabel[x.locationId] || x.locationId })),
      impact: { write: '（收敛到共享位置或单一权威源）', coverage: c.coverageTools, risk: ['手工分别修改副本会产生漂移'] },
      payload: { itemIds: c.itemIds.slice() }
    });
  }
  if (globalClusters.length > 4) {
    out.push({
      id: 's_dup_global_more', type: 'duplicate', severity: 'info',
      title: '另有 ' + (globalClusters.length - 4) + ' 组全局规则存在多份副本',
      reason: '同上；可在「条目」页按重复筛选查看全部。',
      evidence: [], impact: { write: '', coverage: [], risk: [] }
    });
  }

  // 3) ZCode 项目记忆 -> 建议提升到项目 AGENTS.md（排除已由规则库纳管的）
  const byProject = new Map();
  for (const it of s.items) {
    if (it.kind !== 'memory' || !it.projectId || it.managedByRule) continue;
    if (!byProject.has(it.projectId)) byProject.set(it.projectId, []);
    byProject.get(it.projectId).push(it);
  }
  for (const pv of s.projectViews) {
    const mems = byProject.get(pv.id) || [];
    if (!mems.length) continue;
    const projectHashes = new Set(s.items
      .filter((x) => x.locationId.indexOf('project:' + pv.id + ':') === 0)
      .map((x) => x.normHash).filter(Boolean));
    const missing = mems.filter((m) => !m.normHash || !projectHashes.has(m.normHash));
    if (!missing.length) continue;
    out.push({
      id: 's_promote_' + pv.id, type: 'promote-project', severity: 'action',
      title: 'ZCode 有 ' + missing.length + ' 条项目经验不在项目 AGENTS.md：' + pv.name,
      reason: 'ZCode 工作区记忆只有 ZCode 能读；放进项目 AGENTS.md 后 DSH/Kimi/ZCode 都能看到，并可随仓库共享。',
      evidence: missing.slice(0, 5).map((m) => ({ title: m.title, path: m.path, description: m.description })),
      impact: {
        write: '项目 AGENTS.md（' + pv.displayPath + '）', coverage: ['dsh', 'kimi', 'zcode'],
        risk: ['写项目 AGENTS.md 会进 git，需要确认', '如含本机路径/账号信息，不建议进仓库']
      },
      payload: { itemIds: missing.map((m) => m.id) }
    });
  }

  // 4) 孤立 ZCode 记忆目录（聚合一条）
  if (s.orphans.length) {
    out.push({
      id: 's_orphan_all', type: 'orphan', severity: 'warn',
      title: '有 ' + s.orphans.length + ' 个 ZCode 记忆目录找不到对应项目',
      reason: '这些目录名里的哈希对不上任何受管项目的绝对路径（仓库搬家或删除、项目未纳管）；其中的经验目前只有 ZCode 自己知道。',
      evidence: s.orphans.slice(0, 6).map((o) => ({ title: o.dirName, path: o.path, description: o.memoryCount + ' 条记忆' })),
      impact: { write: '（M12.2 重新关联到正确项目或归档）', coverage: [], risk: [] },
      payload: { itemIds: s.items.filter((x) => x.kind === 'memory' && !x.projectId).map((x) => x.id) }
    });
  }

  // 5) 已安装工具缺少全局指令文件（ZCode 典型）
  for (const t of s.tools) {
    if (!t.installed) continue;
    const globalLoc = s.locations.find((l) => l.primary && l.kind === 'instructions' && l.scope === 'user' &&
      (l.consumers || []).length === 1 && l.consumers[0] === t.id && !l.exists);
    if (globalLoc) {
      out.push({
        id: 's_missing_global_' + t.id, type: 'missing-global', severity: 'info',
        title: t.name + ' 没有用户级全局指令文件',
        reason: '该工具已安装，但 ' + globalLoc.path + ' 不存在 —— 本机通用规则不会在这个工具里生效。',
        evidence: [{ path: globalLoc.path }],
        impact: {
          write: globalLoc.path, coverage: [t.id],
          risk: ['创建后只对该工具生效；如希望多工具共享，优先项目 AGENTS.md 或 ~/.agents/AGENTS.md（仅 DSH/Kimi）']
        }
      });
    }
  }

  // 6) 全局指令小节未纳入 M11 规则库（传了 rules 才提示）
  if (Array.isArray(s.rules) && s.rules.length) {
    const managed = new Set(s.rules.map((r) => normalizeTitle(r.name)));
    const globalTargets = ['dsh-global', 'kimi-global', 'trae-user', 'codebuddy-rules'];
    const unmanaged = s.items.filter((x) => globalTargets.includes(x.locationId) &&
      x.kind === 'section' && !managed.has(normalizeTitle(x.title)));
    if (unmanaged.length) {
      out.push({
        id: 's_unmanaged', type: 'unmanaged', severity: 'info',
        title: '发现 ' + unmanaged.length + ' 个全局规则小节可能未纳入规则库',
        reason: '规则库当前管理 ' + s.rules.length + ' 条规则；未纳管的小节无法用「同步/漂移检测」管理（M12.2 支持一键纳管）。',
        evidence: unmanaged.slice(0, 6).map((x) => ({ title: x.title, path: x.path })),
        impact: { write: '记忆库 / 规则库', coverage: [], risk: [] },
        payload: { itemIds: unmanaged.map((x) => x.id) }
      });
    }
  }

  const order = { action: 0, warn: 1, info: 2 };
  out.sort((a, b) => (order[a.severity] || 9) - (order[b.severity] || 9));
  return out.slice(0, MAX_SUGGESTIONS);
}


// ---------------- 进程内缓存（API 用）----------------
const _cache = { at: 0, key: '', data: null };
function getSnapshotCached(opts, force) {
  const o = opts || {};
  const projects = (o.projects || []).map((p) => p.id + '@' + p.folder_path).sort();
  const key = JSON.stringify({ home: o.homeDir || process.env.PM_MEMORY_HOME || os.homedir(), projects: projects });
  const now = Date.now();
  if (!force && _cache.data && _cache.key === key && (now - _cache.at) < CACHE_TTL_MS) return _cache.data;
  const data = buildSnapshot(o);
  _cache.at = now; _cache.key = key; _cache.data = data;
  return data;
}
function clearCache() { _cache.at = 0; _cache.key = ''; _cache.data = null; }

module.exports = {
  TOOL_META,
  KIND_LABEL,
  buildSnapshot,
  getSnapshotCached,
  clearCache,
  // 纯函数导出（测试 / M12.2 复用）
  splitMarkdownSections,
  parseFrontmatter,
  normalizeBody,
  normalizeTitle,
  zcodeProjectDirName,
  kimiWorkspaceMap,
  codebuddyMemoryDir,
  encodeDshSessionDir,
  projectSessionCounts
};
