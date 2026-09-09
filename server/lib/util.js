/**
 * util.js —— 通用工具
 */
const crypto = require('crypto');
const path = require('path');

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

module.exports = {
  newId, nowStr, fmtDate, fmtDateTime, todayStr, parseDate, daysBetween, relTime,
  safeJson, toInt, toBool, trunc, normPath, mapLimit, sleep, inTimeWindow, pad2
};
