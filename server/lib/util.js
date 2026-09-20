/**
 * util.js —— 通用工具
 */
const crypto = require('crypto');
const path = require('path');
const { spawn, execFile } = require('child_process');

/**
 * 终止子进程及其整个进程树。
 *
 * 为什么不能只用 child.kill()：
 * AI 编码 CLI 会派生孙进程（真正的模型调用在孙进程里）。shell:true 时
 * child.pid 只是 cmd.exe，kill 掉外壳后孙进程依然存活，且继续持有 stdout
 * 管道句柄 —— 导致 'close' 事件永不触发，Promise 永远不 resolve，
 * 表现为"明明超时了，请求却一直挂着"。实测 CodeBuddy 即为此种情况。
 * Windows 用 taskkill /T /F 递归杀树；POSIX 依赖 detached 进程组 kill(-pid)。
 */
function killTree(child) {
  if (!child || !child.pid) return;
  const pid = child.pid;
  try {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => { });
    } else {
      try { process.kill(-pid, 'SIGKILL'); }
      catch (e) { try { child.kill('SIGKILL'); } catch (e2) { } }
    }
  } catch (e) {
    try { child.kill('SIGKILL'); } catch (e2) { }
  }
}

/** 生成 32 位十六进制 id */
function newId() {
  return Date.now().toString(16).padStart(12, '0') + crypto.randomBytes(10).toString('hex');
}

/** 时间格式化 YYYY-MM-DD HH:mm:ss */
function nowStr(d = new Date()) { return fmtDateTime(d); }

function pad2(n) { return String(n).padStart(2, '0'); }

function fmtDateTime(d) {
  if (!d) return '';
  const x = d instanceof Date ? d : new Date(d);
  if (isNaN(x.getTime())) return '';
  return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())} ${pad2(x.getHours())}:${pad2(x.getMinutes())}:${pad2(x.getSeconds())}`;
}

function fmtDate(d) {
  if (!d) return '';
  const x = d instanceof Date ? d : new Date(d);
  if (isNaN(x.getTime())) return '';
  return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
}

/** 今天的 YYYY-MM-DD（本地时间） */
function todayStr() { return fmtDate(new Date()); }

/** 解析日期字符串为 Date，失败返回 null */
function parseDate(s) {
  if (!s) return null;
  const d = new Date(String(s).replace(/-/g, '/'));
  return isNaN(d.getTime()) ? null : d;
}

/** 相差天数（a - b），按自然日取整 */
function daysBetween(a, b) {
  const da = a instanceof Date ? a : parseDate(a);
  const db = b instanceof Date ? b : parseDate(b);
  if (!da || !db) return null;
  const MS = 86400000;
  return Math.floor((da.setHours(0, 0, 0, 0) - db.setHours(0, 0, 0, 0)) / MS);
}

/** 相对时间描述 */
function relTime(s) {
  const d = parseDate(s);
  if (!d) return '';
  const diff = Date.now() - d.getTime();
  if (diff < 0) return '刚刚';
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day} 天前`;
  const mo = Math.floor(day / 30);
  if (mo < 12) return `${mo} 个月前`;
  return `${Math.floor(mo / 12)} 年前`;
}

/** 安全 JSON 解析 */
function safeJson(s, fallback) {
  try { return JSON.parse(s); } catch (e) { return fallback; }
}

/** 数字安全转换 */
function toInt(v, def = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
}

/** 布尔：1/true/'1'/'true' → 1，其余 0 */
function toBool(v) { return (v === 1 || v === true || v === '1' || v === 'true') ? 1 : 0; }

/** 截断字符串 */
function trunc(s, n = 100) {
  if (s === null || s === undefined) return '';
  const x = String(s);
  return x.length > n ? x.slice(0, n) + '…' : x;
}

/** 规范化路径分隔符为 Windows 风格，去掉末尾斜杠 */
function normPath(p) {
  if (!p) return '';
  let s = String(p).trim().replace(/[/\\]+/g, path.sep);
  // 去掉结尾分隔符（保留盘符根）
  if (s.length > 3 && /[/\\]$/.test(s)) s = s.slice(0, -1);
  return s;
}

/** 简易并发限流执行 */
async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let idx = 0;
  const runners = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (true) {
      const cur = idx++;
      if (cur >= items.length) break;
      results[cur] = await worker(items[cur], cur);
    }
  });
  await Promise.all(runners);
  return results;
}

/** sleep */
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/** 判断 HH:mm 是否落在时间窗口内（支持跨零点） */
function inTimeWindow(startHHMM, endHHMM, now = new Date()) {
  const toMin = (s) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
    if (!m) return null;
    return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  };
  const a = toMin(startHHMM), b = toMin(endHHMM);
  if (a === null || b === null) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  if (a === b) return false;           // 相等视为不启用
  if (a < b) return cur >= a && cur < b;
  return cur >= a || cur < b;          // 跨零点，如 23:00 - 07:00
}

/**
 * 把命令行字符串拆成 argv 数组（尊重双引号）。
 * 用于内联传参时绕开 shell —— 避免 cmd.exe 对嵌套引号的破坏性解析。
 */
function parseCmdLine(str) {
  const out = [];
  let cur = '', q = false, has = false;
  for (let i = 0; i < String(str).length; i++) {
    const c = str[i];
    if (c === '"') { q = !q; has = true; continue; }
    if (!q && /\s/.test(c)) { if (cur || has) { out.push(cur); cur = ''; has = false; } continue; }
    cur += c;
  }
  if (cur || has) out.push(cur);
  return out;
}

/**
 * 统一的子进程执行器，两种模式：
 *  - stdinMode=true ：命令行保持干净（如 `claude -p`），提示词经管道写入。
 *                     规避引号解析、命令行长度限制、中文编码问题。首选。
 *  - stdinMode=false：提示词已内联进命令（如 kimi -p "..."），
 *                     按 argv 数组 spawn，不走 shell，同样绕开引号问题。
 *
 * 返回 { ok, output, error }
 */
function spawnCli(cmd, stdinText, opts) {
  const o = opts || {};
  const cwd = o.cwd || process.cwd();
  const timeoutMs = o.timeoutMs || 20 * 60 * 1000;
  const hasPlaceholder = /\{prompt\}|\{promptFile\}/.test(cmd);
  const stdinMode = !!o.stdinMode && !hasPlaceholder;

  return new Promise((resolve) => {
    const argv = stdinMode ? null : parseCmdLine(cmd);
    let so = '', se = '', killed = false;
    const MAX = 16 * 1024 * 1024;
    let timer = null;
    let generation = 0;        // 每次真正起子进程 +1；事件回调据此忽略「已换代的旧 child」的迟到 close
    let shellFallbackTried = false;
    let settled = false;

    const trySpawn = (useShell, target, args) => {
      try {
        return spawn(target, args, {
          shell: useShell, cwd, windowsHide: true,
          // POSIX 下独立进程组，便于超时时整组 kill；Windows 靠 taskkill /T
          detached: process.platform !== 'win32',
          stdio: ['pipe', 'pipe', 'pipe']
        });
      } catch (e) { return null; }
    };

    const settle = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    const finish = (code) => {
      settle({
        ok: code === 0 && !killed,
        output: so,
        error: killed
          ? `执行超时（${Math.round(timeoutMs / 60000)} 分钟）已终止`
          : (code === 0 ? '' : (se || `退出码 ${code}`)).slice(0, 4000)
      });
    };

    /**
     * 真正起一个子进程。useShell=true 时按整串命令交给 cmd/sh（stdin 模式与 .cmd 回退用）；
     * useShell=false 时按 argv 数组 spawn（内联模式，规避嵌套引号）。
     */
    const launch = (useShell, target, args, needStdin) => {
      const gen = ++generation;
      const c = trySpawn(useShell, target, args);
      if (!c) { settle({ ok: false, output: '', error: '无法启动子进程' }); return; }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { killed = true; killTree(c); }, timeoutMs);

      c.stdout.on('data', (x) => { if (so.length < MAX) so += x.toString(); });
      c.stderr.on('data', (x) => { if (se.length < MAX) se += x.toString(); });

      c.on('error', (e) => {
        if (gen !== generation) return; // 旧 child 的迟到事件，忽略
        const msg = String((e && e.message) || e);
        // npm 全局包的 .cmd/.bat 在 shell:false 下无法执行：先触发 'error'(ENOENT)，
        // 紧接着还会补一个 close(-4058)。这里直接切 shell 回退，旧 child 的 close 会被 generation 拦掉。
        if (!useShell && !shellFallbackTried && /ENOENT|not found/i.test(msg)) {
          shellFallbackTried = true;
          so = ''; se = '';
          launch(true, cmd, [], false);
          return;
        }
        settle({ ok: false, output: so, error: (se + ' ' + msg).slice(0, 4000) });
      });

      c.on('close', (code) => {
        if (gen !== generation) return; // 已切到 shell 回退 child，旧 child 的 close 忽略
        // 部分平台 .cmd/.bat 直接执行失败只表现为 close(-4058/193)、没有 'error'，兜底补一次 shell 回退
        if (!useShell && !shellFallbackTried && (code === -4058 || code === 193)) {
          shellFallbackTried = true;
          so = ''; se = '';
          launch(true, cmd, [], false);
          return;
        }
        finish(code);
      });

      if (needStdin && c.stdin) {
        c.stdin.on('error', () => { });
        try { c.stdin.write(stdinText || ''); c.stdin.end(); } catch (e) { }
      }
    };

    launch(stdinMode, stdinMode ? cmd : argv[0], stdinMode ? [] : argv.slice(1), stdinMode);
  });
}

module.exports = {
  newId, nowStr, fmtDate, fmtDateTime, todayStr, parseDate, daysBetween, relTime,
  safeJson, toInt, toBool, trunc, normPath, mapLimit, sleep, inTimeWindow, pad2,
  parseCmdLine, spawnCli
};
