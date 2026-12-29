'use strict';
/**
 * updateCheck.js —— 检查是否有新的 Projennial 客户端版本。
 *
 * 数据源与 dsh-projennial 插件保持一致：
 *   1) 下载页 JSON-LD 的 softwareVersion（国内可直连）
 *   2) GitHub Releases API 的 latest tag_name（备源）
 * 成功缓存 6 小时、失败 10 分钟冷却、单次请求 4 秒超时；
 * 设置环境变量 PM_UPDATE_CHECK=0 可关闭检查（始终返回无新版，不发请求）。
 * 任何失败都只返回 available:false，绝不抛出拖垮接口或界面。
 */

const DOWNLOAD_URL = 'https://dl.davenger.cloud/projennial/';
const RELEASES_API_URL = 'https://api.github.com/repos/Haobot/Projennial/releases/latest';
const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_RETRY_MS = 10 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 4000;

function parseVersion(v) {
  const m = String(v == null ? '' : v).trim().match(/^[vV]?(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1] || 0), Number(m[2] || 0), Number(m[3] || 0)];
}

/** latest > current ⇒ true；任一侧不是版本号时一律 false（宁可漏报不误报）。 */
function isNewerVersion(latest, current) {
  const a = parseVersion(latest), b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/**
 * 创建带缓存的更新检查器。
 * @param {{current?:string, fetch?:Function, ttlMs?:number, retryMs?:number, timeoutMs?:number}} [options]
 */
function createUpdateChecker(options) {
  const opts = options || {};
  const current = String(opts.current == null ? '' : opts.current);
  const ttlMs = Number.isFinite(opts.ttlMs) ? opts.ttlMs : DEFAULT_TTL_MS;
  const retryMs = Number.isFinite(opts.retryMs) ? opts.retryMs : DEFAULT_RETRY_MS;
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;

  let latest = '';
  let checkedAt = 0;
  let attemptedAt = 0;
  let error = '';
  let inFlight = null;

  function getFetch() {
    if (typeof opts.fetch === 'function') return opts.fetch;
    return typeof fetch === 'function' ? fetch : null;
  }

  async function fetchText(url) {
    const f = getFetch();
    if (!f) throw new Error('fetch 不可用');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    if (timer && timer.unref) timer.unref();
    try {
      const res = await f(url, { signal: ac.signal, headers: { accept: 'application/json,text/html;q=0.9,*/*;q=0.5' } });
      if (!res || !res.ok) throw new Error('HTTP ' + (res && res.status));
      return await res.text();
    } finally { clearTimeout(timer); }
  }

  async function readLatestClientVersion() {
    try {
      const html = await fetchText(DOWNLOAD_URL);
      const m = String(html).match(/"softwareVersion"\s*:\s*"v?(\d+(?:\.\d+){1,2})"/);
      if (m) return m[1];
    } catch (e) { }
    try {
      const j = JSON.parse(await fetchText(RELEASES_API_URL));
      const v = String((j && j.tag_name) || '').replace(/^v/i, '');
      if (parseVersion(v)) return v;
    } catch (e) { }
    return '';
  }

  async function run() {
    attemptedAt = Date.now();
    try {
      const v = await readLatestClientVersion();
      if (v) {
        latest = v;
        checkedAt = Date.now();
        error = '';
      } else {
        error = '未取到最新客户端版本';
      }
    } catch (e) {
      error = String((e && e.message) || e);
    }
    return summary();
  }

  async function check(force) {
    if (process.env.PM_UPDATE_CHECK === '0') return summary();
    if (inFlight) return inFlight;
    const now = Date.now();
    if (!force) {
      if (checkedAt && now - checkedAt < ttlMs) return summary();
      if (attemptedAt && now - attemptedAt < retryMs) return summary();
    }
    inFlight = run().catch((e) => {
      error = String((e && e.message) || e);
      return summary();
    }).finally(() => { inFlight = null; });
    return inFlight;
  }

  function summary() {
    return {
      current,
      latest,
      available: isNewerVersion(latest, current),
      checkedAt: checkedAt ? new Date(checkedAt).toISOString() : '',
      error,
      downloadUrl: DOWNLOAD_URL
    };
  }

  return { check, summary };
}

module.exports = {
  parseVersion,
  isNewerVersion,
  createUpdateChecker,
  DOWNLOAD_URL,
  RELEASES_API_URL
};
