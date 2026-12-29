/**
 * access.js —— 团队账号、角色与查看 / 修改权限（RBAC + 用户级覆盖）
 *
 * 设计要点：
 *  1. 权限按「内容范围」授予：每个范围有 view（查看）与 edit（修改）两项；edit 隐含 view。
 *  2. 角色保存完整的权限矩阵；用户可另存 permissions_override 按范围覆盖角色（未覆盖的范围继续继承角色）。
 *  3. 本机回环 / 已通过局域网口令且未要求成员登录时，沿用内置「本地管理者」身份（全部权限），
 *     保持原有单操作者用法；成员账号登录后以 cookie 会话为准，低权限用户在服务端被逐接口拦截。
 *  4. 会话 cookie 用 HMAC-SHA256 签名（密钥存 config.local.json，不入库），密码用 scrypt 加盐哈希。
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { nowStr, safeJson } = require('./util');

const COOKIE_NAME = 'pm_user';
const SESSION_MAX_AGE_DAYS = 30;

// 权限范围清单（唯一事实来源；前端通过 /api/team 与 bootstrap 读取同一份）
const PERMISSION_CATALOG = [
  { key: 'dashboard', label: '总览', description: '总览统计与今日待办', edit: false },
  { key: 'projects', label: '项目与提交', description: '项目登记、扫描、提交记录', edit: true },
  { key: 'tasks', label: '任务与队列', description: '任务、目标队列与派发执行', edit: true },
  { key: 'inspiration', label: '灵感与备注', description: '灵感捕捉、归档与项目备注', edit: true },
  { key: 'analysis', label: '架构与分析', description: '架构梳理与项目评估', edit: true },
  { key: 'rules', label: '规则同步', description: '规则库与目标分发', edit: true },
  { key: 'memory', label: '记忆中心', description: '记忆盘点、记忆库与分发', edit: true },
  { key: 'peer', label: '跨机协作', description: '配对、收件箱与交接', edit: true },
  { key: 'feedback', label: '反馈', description: '提交与查看使用反馈', edit: true },
  { key: 'settings', label: '系统设置', description: '扫描、夜间调度、AI 派发与数据管理', edit: true },
  { key: 'team', label: '团队与权限', description: '角色、成员与查看 / 修改权限配置', edit: true }
];
const KEYS = PERMISSION_CATALOG.map(x => x.key);
const EDITABLE = new Set(PERMISSION_CATALOG.filter(x => x.edit).map(x => x.key));
const PERSONAL_SETTING_KEYS = ['theme', 'density', 'ui_lang', 'nav_order', 'hot_project_id', 'memory_tool_tab'];

function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o || {}, k); }
function truthy(v) { return v === true || v === 1 || v === '1' || v === 'true'; }

function fullPermissions() {
  const out = {};
  for (const item of PERMISSION_CATALOG) out[item.key] = { view: true, edit: !!item.edit };
  return out;
}
function emptyPermissions() {
  const out = {};
  for (const item of PERMISSION_CATALOG) out[item.key] = { view: false, edit: false };
  return out;
}

function normalizeEntry(key, value) {
  if (value === true) return { permissions: { view: true, edit: EDITABLE.has(key) } };
  if (value === false || value === null || value === undefined) return { permissions: { view: false, edit: false } };
  if (typeof value !== 'object' || Array.isArray(value)) return { error: '权限项格式不正确：' + key };
  let view = truthy(value.view);
  let edit = truthy(value.edit) && EDITABLE.has(key);
  if (edit) view = true;
  return { permissions: { view: view, edit: edit } };
}

/**
 * 严格解析权限矩阵输入（用于 API 校验）。
 * @param {object} input
 * @param {{partial?: boolean}} [opts] partial=true 时只返回输入里出现的范围（用户覆盖用）
 * @returns {{permissions?: object, error?: string}}
 */
function normalizePermissionsInput(input, opts) {
  const partial = !!(opts && opts.partial);
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: '权限配置格式不正确' };
  for (const k of Object.keys(input)) {
    if (KEYS.indexOf(k) < 0) return { error: '未知权限范围：' + k };
  }
  const out = {};
  for (const k of KEYS) {
    if (!hasOwn(input, k)) {
      if (partial) continue;
      out[k] = { view: false, edit: false };
      continue;
    }
    const one = normalizeEntry(k, input[k]);
    if (one.error) return { error: one.error };
    out[k] = one.permissions;
  }
  return { permissions: out };
}

/** 宽松解析角色权限（CSV 中历史 / 手工编辑的异常值按无权限降级，不抛错） */
function parseRolePermissions(raw) {
  let obj = raw;
  if (typeof raw === 'string') obj = raw ? safeJson(raw, null) : null;
  const out = emptyPermissions();
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const k of KEYS) {
    if (!hasOwn(obj, k)) continue;
    const one = normalizeEntry(k, obj[k]);
    if (one.permissions) out[k] = one.permissions;
  }
  return out;
}

/** 宽松解析用户级覆盖（只保留出现的范围；返回 {} 表示完全继承角色） */
function parseOverride(raw) {
  let obj = raw;
  if (typeof raw === 'string') obj = raw ? safeJson(raw, null) : null;
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const k of KEYS) {
    if (!hasOwn(obj, k)) continue;
    const one = normalizeEntry(k, obj[k]);
    if (one.permissions) out[k] = one.permissions;
  }
  return out;
}

/** 有效权限 = 角色矩阵 + 用户覆盖（覆盖按范围整体替换，未覆盖的范围继承角色） */
function effectivePermissions(roleRows, user) {
  const role = (roleRows || []).find(r => String(r.id) === String(user && user.role_id));
  const base = role ? parseRolePermissions(role.permissions) : emptyPermissions();
  const ov = parseOverride(user && user.permissions_override);
  if (!Object.keys(ov).length) return base;
  const out = {};
  for (const k of KEYS) out[k] = hasOwn(ov, k) ? ov[k] : base[k];
  return out;
}

function hasPermission(perms, resource, action) {
  if (!perms || KEYS.indexOf(resource) < 0) return false;
  const p = perms[resource] || {};
  if (action === 'edit') return !!p.edit;
  return !!(p.view || p.edit);
}

/** 角色 / 用户权限的展示标签 */
function permissionLabel(resource) {
  const it = PERMISSION_CATALOG.find(x => x.key === resource);
  return it ? it.label : resource;
}

// ---------------- 默认角色与种子 ----------------
function defaultRoles() {
  const now = nowStr();
  const editor = {};
  const viewer = {};
  const viewForEditor = ['dashboard', 'projects', 'tasks', 'inspiration', 'analysis', 'rules', 'memory', 'peer', 'feedback'];
  const editForEditor = ['projects', 'tasks', 'inspiration', 'analysis', 'peer', 'feedback'];
  const viewForViewer = ['dashboard', 'projects', 'tasks', 'inspiration', 'analysis', 'feedback'];
  for (const k of KEYS) {
    editor[k] = { view: viewForEditor.indexOf(k) >= 0, edit: editForEditor.indexOf(k) >= 0 };
    if (editor[k].edit) editor[k].view = true;
    viewer[k] = { view: viewForViewer.indexOf(k) >= 0, edit: false };
  }
  return [
    { id: 'admin', name: '项目管理者', description: '拥有全部查看与修改权限，可管理团队成员与权限', builtin: '1', permissions: JSON.stringify(fullPermissions()), created_at: now, updated_at: now },
    { id: 'editor', name: '成员', description: '可查看大部分内容，并修改项目、任务、灵感、分析与协作', builtin: '1', permissions: JSON.stringify(editor), created_at: now, updated_at: now },
    { id: 'viewer', name: '只读成员', description: '只能查看总览、项目、任务、灵感、分析与反馈，不能修改', builtin: '1', permissions: JSON.stringify(viewer), created_at: now, updated_at: now }
  ];
}

async function ensureSeedRoles(store) {
  const rows = await store.read('roles');
  if (rows.length) return;
  await store.append('roles', defaultRoles());
}

// ---------------- 密码与会话 ----------------
function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(password), s, 32).toString('hex');
  return { salt: s, hash: h };
}
function verifyPassword(password, salt, hash) {
  try {
    const got = crypto.scryptSync(String(password), String(salt), 32);
    const want = Buffer.from(String(hash || ''), 'hex');
    return want.length === got.length && crypto.timingSafeEqual(got, want);
  } catch (e) { return false; }
}

function localConfigFile(app) {
  return path.join(app.configDir || app.rootDir || process.cwd(), 'config.local.json');
}
function sessionSecret(app) {
  if (app._sessionSecret) return app._sessionSecret;
  const file = localConfigFile(app);
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { cfg = {}; }
  let secret = String((cfg && cfg.sessionSecret) || '');
  if (secret.length < 32) {
    secret = crypto.randomBytes(32).toString('hex');
    cfg.sessionSecret = secret;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(cfg, null, 2), 'utf8');
    } catch (e) { /* 写盘失败仍可用本次内存密钥，仅重启后会话失效 */ }
  }
  app._sessionSecret = secret;
  return secret;
}

function passwordVersion(user) { return String((user && user.password_hash) || '').slice(0, 12); }

function signSessionToken(user, app) {
  const payload = Buffer.from(JSON.stringify({
    u: user.id,
    v: passwordVersion(user),
    e: Date.now() + SESSION_MAX_AGE_DAYS * 24 * 3600 * 1000
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret(app)).update(payload).digest('base64url');
  return payload + '.' + sig;
}

function verifySessionToken(token, app) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const payload = parts[0], sig = parts[1];
  const expect = crypto.createHmac('sha256', sessionSecret(app)).update(payload).digest('base64url');
  if (sig.length !== expect.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  } catch (e) { return null; }
  let data = null;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch (e) { return null; }
  if (!data || !data.u || !data.e || Number(data.e) < Date.now()) return null;
  return data;
}

function sessionCookieHeader(user, app) {
  return COOKIE_NAME + '=' + encodeURIComponent(signSessionToken(user, app)) +
    '; Path=/; Max-Age=' + (SESSION_MAX_AGE_DAYS * 24 * 3600) + '; HttpOnly; SameSite=Lax';
}
function clearSessionCookieHeader() {
  return COOKIE_NAME + '=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax';
}
function parseCookies(str) {
  const out = {};
  for (const kv of String(str || '').split(';')) {
    const i = kv.indexOf('=');
    if (i > 0) {
      try { out[kv.slice(0, i).trim()] = decodeURIComponent(kv.slice(i + 1).trim()); }
      catch (e) { out[kv.slice(0, i).trim()] = kv.slice(i + 1).trim(); }
    }
  }
  return out;
}
function isLoopbackIp(ip) {
  const s = String(ip || '');
  if (!s) return false;
  if (s === '::1' || s === 'localhost') return true;
  const v = s.replace(/^::ffff:/i, '');
  return v === '127.0.0.1' || /^127\./.test(v);
}

// ---------------- 身份解析 ----------------
function publicUser(row, roleName) {
  return {
    id: row.id,
    username: row.username,
    name: row.name || row.username,
    role_id: row.role_id,
    role_name: roleName || '',
    builtin: false,
    active: String(row.active) !== '0',
    has_override: !!parseOverride(row.permissions_override) && Object.keys(parseOverride(row.permissions_override)).length > 0
  };
}

function ownerContext(requireLogin) {
  return {
    anonymous: false,
    authenticated: true,
    builtin: true,
    user: { id: '__local__', username: 'local', name: '本地管理者', role_id: 'admin', role_name: '项目管理者', builtin: true, active: true, has_override: false },
    permissions: fullPermissions(),
    requireLogin: !!requireLogin,
    needToken: false
  };
}

async function teamRequireLogin(app) {
  try {
    const rows = await app.store.read('settings');
    const hit = rows.find(r => r.key === 'team_require_login');
    return !!(hit && truthy(hit.value));
  } catch (e) { return false; }
}

async function buildUserContext(app, user, requireLogin) {
  const roles = await app.store.read('roles');
  const role = roles.find(r => String(r.id) === String(user.role_id));
  return {
    anonymous: false,
    authenticated: true,
    builtin: false,
    user: publicUser(user, role ? role.name : ''),
    permissions: effectivePermissions(roles, user),
    requireLogin: !!requireLogin,
    needToken: false
  };
}

async function resolveRequest(req, app) {
  const requireLogin = await teamRequireLogin(app);
  const cookies = parseCookies(req.headers && req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  let staleSession = false;
  if (token) {
    const data = verifySessionToken(token, app);
    if (data) {
      const users = await app.store.read('users');
      const user = users.find(u => String(u.id) === String(data.u));
      if (user && String(user.active) !== '0' && passwordVersion(user) === String(data.v || '')) {
        return buildUserContext(app, user, requireLogin);
      }
    }
    staleSession = true;
  }
  const remote = (req.socket && req.socket.remoteAddress) || '';
  if (isLoopbackIp(remote)) return ownerContext(requireLogin);
  const lanOk = typeof app.isLanAuthorized === 'function' ? !!app.isLanAuthorized(req) : false;
  if (lanOk && !requireLogin && !staleSession) return ownerContext(requireLogin);
  return {
    anonymous: true,
    authenticated: false,
    builtin: false,
    user: null,
    permissions: emptyPermissions(),
    requireLogin: true,
    needToken: !staleSession && !!app.lanMode && !lanOk
  };
}

function authInfo(ctx) {
  return {
    authenticated: !ctx.anonymous,
    builtin: !!ctx.builtin,
    user: ctx.user || null,
    permissions: ctx.permissions || emptyPermissions(),
    catalog: PERMISSION_CATALOG,
    requireLogin: !!ctx.requireLogin
  };
}

async function authenticateUser(store, username, password) {
  const uname = String(username || '').trim().toLowerCase();
  if (!uname || !password) return { error: '请输入用户名和密码', code: 400 };
  const users = await store.read('users');
  const user = users.find(u => String(u.username || '').toLowerCase() === uname);
  if (!user || !verifyPassword(password, user.password_salt, user.password_hash)) {
    return { error: '用户名或密码不正确', code: 401 };
  }
  if (String(user.active) === '0') return { error: '账号已停用，请联系项目管理者', code: 403 };
  return { user };
}

module.exports = {
  COOKIE_NAME, PERSONAL_SETTING_KEYS, PERMISSION_CATALOG, KEYS, EDITABLE,
  fullPermissions, emptyPermissions, normalizePermissionsInput, parseRolePermissions, parseOverride,
  effectivePermissions, hasPermission, permissionLabel, defaultRoles, ensureSeedRoles,
  hashPassword, verifyPassword, signSessionToken, verifySessionToken, sessionCookieHeader, clearSessionCookieHeader,
  parseCookies, isLoopbackIp, resolveRequest, buildUserContext, ownerContext, publicUser, authInfo, authenticateUser, teamRequireLogin, passwordVersion
};
