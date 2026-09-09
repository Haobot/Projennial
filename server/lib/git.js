/**
 * git.js —— git 命令封装（只读操作）
 *
 * 约束：
 *  - 只执行读取类命令，绝不执行 checkout/reset/clean 等写操作
 *  - 所有调用带超时（默认 10s），失败返回 null 而非抛错
 *  - 使用 execFile + 参数数组，避免 Windows 中文路径与 shell 转义问题
 */

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const DEFAULT_TIMEOUT = 10000;

/**
 * 执行 git 命令
 * @param {string[]} args 例如 ['log','-1']
 * @param {string} cwd
 * @param {number} timeout
 * @returns {Promise<string|null>} stdout，失败返回 null
 */
function git(args, cwd, timeout = DEFAULT_TIMEOUT) {
  return new Promise((resolve) => {
    let settled = false;
    const child = execFile(
      'git',
      args,
      { cwd, windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout, env: process.env },
      (err, stdout, stderr) => {
        if (settled) return;
        settled = true;
        if (err) { resolve(null); return; }
        resolve(String(stdout || ''));
      }
    );
    child.on('error', () => { if (!settled) { settled = true; resolve(null); } });
  });
}

/** 是否为 git 仓库 */
async function isRepo(dir) {
  try { return fs.existsSync(path.join(dir, '.git')); } catch (e) { return false; }
}

/** 当前分支名 */
async function branch(dir) {
  const out = await git(['rev-parse', '--abbrev-ref', 'HEAD'], dir, 8000);
  return out ? out.trim() : null;
}

/**
 * 最近一次提交
 * @returns {Promise<{hash,shortHash,author,email,date,message}|null>}
 */
async function lastCommit(dir) {
  const SEP = '\u001f';
  const fmt = ['%H', '%h', '%an', '%ae', '%aI', '%s'].join(SEP);
  const out = await git(['log', '-1', `--pretty=format:${fmt}`], dir);
  if (!out || !out.trim()) return null;
  const p = out.trim().split(SEP);
  if (p.length < 6) return null;
  return {
    hash: p[0], shortHash: p[1], author: p[2], email: p[3],
    date: normalizeGitDate(p[4]), message: p[5]
  };
}

/** git ISO 时间 → 本地 YYYY-MM-DD HH:mm:ss */
function normalizeGitDate(s) {
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * 工作区状态
 * @returns {Promise<{dirty:number, staged:number, untracked:number}|null>}
 */
async function status(dir) {
  const out = await git(['status', '--porcelain'], dir);
  if (out === null) return null;
  const lines = out.split('\n').filter(l => l.trim());
  let staged = 0, dirty = 0, untracked = 0;
  for (const l of lines) {
    const x = l[0] || ' ', y = l[1] || ' ';
    if (x === '?' && y === '?') { untracked++; continue; }
    if (x !== ' ' && x !== '?') staged++;
    if (y !== ' ') dirty++;
  }
  return { staged, dirty, untracked };
}

/**
 * 领先/落后远端提交数
 * @returns {Promise<{ahead:number,behind:number}>}
 */
async function aheadBehind(dir) {
  const out = await git(['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'], dir, 8000);
  if (!out || !out.trim()) return { ahead: 0, behind: 0 };
  const m = /(\d+)\s+(\d+)/.exec(out.trim());
  if (!m) return { ahead: 0, behind: 0 };
  return { ahead: parseInt(m[1], 10) || 0, behind: parseInt(m[2], 10) || 0 };
}

/** 远端地址 */
async function remoteUrl(dir) {
  const out = await git(['config', '--get', 'remote.origin.url'], dir, 6000);
  return out ? out.trim() : '';
}

/**
 * 提交历史
 * @param {string} dir
 * @param {number} limit
 * @returns {Promise<Array>}
 */
async function log(dir, limit = 200) {
  const SEP = '\u001f';
  const REC = '\u001e';
  const fmt = ['%H', '%h', '%an', '%ae', '%aI', '%s'].join(SEP);
  const out = await git(['log', `-n`, String(limit), `--pretty=format:${fmt}${REC}`], dir, 15000);
  if (!out || !out.trim()) return [];
  const list = [];
  for (const rec of out.split(REC)) {
    const t = rec.trim();
    if (!t) continue;
    const p = t.split(SEP);
    if (p.length < 6) continue;
    list.push({
      hash: p[0], shortHash: p[1], author: p[2], email: p[3],
      date: normalizeGitDate(p[4]), message: p[5], body: ''
    });
  }
  return list;
}

/**
 * 单次提交的变更统计（numstat）
 * @returns {Promise<{files:number,insertions:number,deletions:number}>}
 */
async function commitStat(dir, hash) {
  const out = await git(['show', '--numstat', '--format=', hash], dir, 10000);
  if (!out) return { files: 0, insertions: 0, deletions: 0 };
  let files = 0, ins = 0, del = 0;
  for (const l of out.split('\n')) {
    const m = /^(\d+|-)\s+(\d+|-)\s+/.exec(l);
    if (m) {
      files++;
      ins += m[1] === '-' ? 0 : parseInt(m[1], 10);
      del += m[2] === '-' ? 0 : parseInt(m[2], 10);
    }
  }
  return { files, insertions: ins, deletions: del };
}

module.exports = {
  git, isRepo, branch, lastCommit, status, aheadBehind, remoteUrl, log, commitStat, normalizeGitDate
};
