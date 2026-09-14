/**
 * discover.js —— 目录发现引擎（严格只读）
 *
 * 目标：用户只给一个「总目录」（例如 C:\Work），向下扫描它的子目录，
 * 把其中的 git 仓库（可选：含特征文件的非 git 目录）识别成候选项目，
 * 供前端一次性勾选导入 projects.csv。
 *
 * 与 scanner.js 的分工：
 *   discover 只回答「这里有哪些项目」——轻量、快、只读，不入库；
 *   scanner  负责「这个项目现在什么状态」——遍历文件、算健康度、写 scans。
 *
 * 安全红线：本文件任何代码都不得写入被扫描目录。
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const git = require('./git');
const { mapLimit } = require('./util');

/** 下钻时直接跳过的目录名（小写比较，避免把依赖/产物/系统目录当成项目） */
const DEFAULT_SKIP = [
  'node_modules', 'dist', 'build', 'out', 'output', 'bin', 'obj', 'target', 'vendor',
  'coverage', 'tmp', 'temp', 'logs', 'backups', 'cache',
  '.git', '.svn', '.hg', '.bzr', '.idea', '.vscode', '.vs', '.fleet',
  '.next', '.nuxt', '.svelte-kit', '.output', '.turbo', '.parcel-cache',
  '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache',
  '.gradle', '.m2', '.dart_tool', '.cargo', '.nuget', '.terraform',
  'pods', 'deriveddata', 'node_modules.nosync',
  '$recycle.bin', 'system volume information', 'windows', 'program files',
  'program files (x86)', 'appdata', 'programdata', 'recovery', 'perflogs'
];

/** 判定「这是一个项目目录」的特征文件（小写比较） */
const PROJECT_MARKERS = [
  'package.json', 'pyproject.toml', 'requirements.txt', 'pipfile', 'setup.py',
  'go.mod', 'cargo.toml', 'pom.xml', 'build.gradle', 'settings.gradle',
  'cmakelists.txt', 'makefile', 'composer.json', 'gemfile', 'pubspec.yaml',
  'platformio.ini', 'index.html', 'cargo.lock'
];

/** 特征后缀：任意一个匹配即视为项目（.sln / .csproj / .uproject 等） */
const PROJECT_SUFFIX = ['.sln', '.csproj', '.uproject', '.xcodeproj', '.ino'];

/** 路径归一化：统一分隔符 + 去尾斜杠 + 小写，仅用于「是否已入库」的比较 */
function normKey(p) {
  return String(p || '').trim().replace(/[/\\]+/g, '\\').replace(/\\+$/, '').toLowerCase();
}

/** 是否为 git 仓库：.git 可能是目录（普通仓库）也可能是文件（worktree / 子模块） */
function isGitRepo(dir) {
  try { return fs.existsSync(path.join(dir, '.git')); } catch (e) { return false; }
}

/** 目录里是否有项目特征文件（仅在用户显式要求包含非 git 目录时使用） */
async function looksLikeProject(dir) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { return false; }
  const names = new Set();
  for (const e of entries) {
    const n = e.name.toLowerCase();
    names.add(n);
    if (e.isFile() && PROJECT_SUFFIX.some(s => n.endsWith(s))) return true;
  }
  return PROJECT_MARKERS.some(m => names.has(m));
}

function clampInt(v, min, max, def) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, n));
}

/** 从「总目录」出发做广度优先遍历，收集候选项目（纯目录操作，不做 git 调用） */
async function collect(root, opts) {
  const skip = new Set((opts.skip && opts.skip.length ? opts.skip : DEFAULT_SKIP).map(s => String(s).toLowerCase()));
  const out = { found: [], scannedDirs: 0, truncated: false, skippedDirs: 0 };
  const queue = [{ p: root, d: 0 }];

  while (queue.length) {
    if (out.found.length >= opts.maxResults) { out.truncated = true; break; }
    const { p, d } = queue.shift();
    out.scannedDirs++;

    const isRoot = d === 0;
    if (isGitRepo(p)) {
      out.found.push({ path: p, name: path.basename(p) || p, depth: d, isGit: true });
      // 一个 git 仓库就是一个项目，默认不再往里钻（避免把仓库内部的示例仓/子模块也算成项目）
      if (opts.stopAtRepo) continue;
    } else if (!isRoot && opts.includeNonGit) {
      if (await looksLikeProject(p)) {
        out.found.push({ path: p, name: path.basename(p) || p, depth: d, isGit: false });
      }
    }

    if (d >= opts.maxDepth) continue;

    let entries = [];
    try { entries = await fsp.readdir(p, { withFileTypes: true }); } catch (e) { entries = []; }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const name = ent.name;
      if (name.startsWith('.')) continue;                 // 隐藏目录一律不钻
      if (skip.has(name.toLowerCase())) { out.skippedDirs++; continue; }
      queue.push({ p: path.join(p, name), d: d + 1 });
    }
  }
  return out;
}

/**
 * 扫描一个总目录，产出候选项目清单
 *
 * @param {string} rootInput 总目录（绝对路径）
 * @param {Object} [opts]
 * @param {number}   [opts.maxDepth=2]        向下钻取的层数 1-6
 * @param {boolean}  [opts.stopAtRepo=true]   遇到 git 仓库即停止下钻
 * @param {boolean}  [opts.includeNonGit=false] 是否收录含特征文件的非 git 目录
 * @param {boolean}  [opts.withGit=true]      是否抓取分支/最近提交（关掉可更快返回）
 * @param {number}   [opts.concurrency=4]     并发抓 git 的上限
 * @param {number}   [opts.maxResults=400]    候选数量上限
 * @param {string[]} [opts.skip]              自定义忽略目录名
 * @param {string[]} [opts.existingPaths]     已入库项目的 folder_path，用于标记 already
 * @returns {Promise<Object>}
 */
async function findProjects(rootInput, opts = {}) {
  const started = Date.now();
  const root = String(rootInput || '').trim();
  const out = {
    root,
    valid: false,
    message: '',
    items: [],
    truncated: false,
    scannedDirs: 0,
    durationMs: 0,
    options: {
      maxDepth: clampInt(opts.maxDepth, 1, 6, 2),
      stopAtRepo: opts.stopAtRepo !== false,
      includeNonGit: !!opts.includeNonGit
    },
    stats: { total: 0, git: 0, nonGit: 0, existing: 0 }
  };

  if (!root) { out.message = '请填写要扫描的总目录'; return out; }

  let st = null;
  try { st = await fsp.stat(root); } catch (e) { st = null; }
  if (!st || !st.isDirectory()) {
    out.message = '目录不存在或不是文件夹：' + root;
    return out;
  }

  const collected = await collect(root, {
    maxDepth: out.options.maxDepth,
    stopAtRepo: out.options.stopAtRepo,
    includeNonGit: out.options.includeNonGit,
    maxResults: clampInt(opts.maxResults, 1, 2000, 400),
    skip: opts.skip
  });
  out.scannedDirs = collected.scannedDirs;
  out.truncated = collected.truncated;
  out.valid = true;

  const existing = new Set((opts.existingPaths || []).map(normKey).filter(Boolean));
  const concurrency = clampInt(opts.concurrency, 1, 8, 4);

  const items = await mapLimit(collected.found, concurrency, async (it) => {
    const row = {
      name: it.name,
      path: it.path,
      rel: path.relative(root, it.path) || '.',
      depth: it.depth,
      isGit: it.isGit,
      branch: '',
      lastCommit: '',
      lastCommitAt: '',
      remote: '',
      already: existing.has(normKey(it.path))
    };
    if (it.isGit && opts.withGit !== false) {
      // 两个 git 调用并发跑；git.js 内部已吞掉所有异常并返回 null
      const [br, lc, rm] = await Promise.all([
        git.branch(it.path), git.lastCommit(it.path), git.remoteUrl(it.path)
      ]);
      row.branch = br || '';
      row.remote = rm || '';
      if (lc) { row.lastCommit = lc.message || ''; row.lastCommitAt = lc.date || ''; }
    }
    return row;
  });

  items.sort((a, b) => (a.depth - b.depth) || a.path.localeCompare(b.path));
  out.items = items;
  out.stats = {
    total: items.length,
    git: items.filter(x => x.isGit).length,
    nonGit: items.filter(x => !x.isGit).length,
    existing: items.filter(x => x.already).length
  };
  out.durationMs = Date.now() - started;
  if (!items.length) {
    out.message = '没有发现项目。可加大下钻深度，或勾选「包含非 git 项目目录」。';
  }
  return out;
}

module.exports = { findProjects, looksLikeProject, isGitRepo, normKey, DEFAULT_SKIP, PROJECT_MARKERS };
