/**
 * team.js —— 团队角色 / 成员管理（供 /api/team* 路由调用）
 *
 * 所有写操作都在服务端校验：角色权限矩阵范围合法、用户名唯一、密码哈希存储、
 * 用户级覆盖按范围合并，并保证至少保留一名启用中的团队管理员。
 */
'use strict';

const access = require('./access');
const { newId, nowStr } = require('./util');

function fail(error, code) { return { error: error, code: code || 400 }; }
function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o || {}, k); }
function truthy(v) { return v === true || v === 1 || v === '1' || v === 'true'; }
function cleanText(v, max) { return String(v === undefined || v === null ? '' : v).trim().slice(0, max); }

function roleView(row, userCount) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    builtin: String(row.builtin) === '1',
    permissions: access.parseRolePermissions(row.permissions),
    user_count: userCount || 0,
    created_at: row.created_at || '',
    updated_at: row.updated_at || ''
  };
}

function userView(row, roles) {
  const role = (roles || []).find(r => String(r.id) === String(row.role_id));
  const ov = access.parseOverride(row.permissions_override);
  return {
    id: row.id,
    username: row.username,
    name: row.name || row.username,
    role_id: row.role_id,
    role_name: role ? role.name : '',
    active: String(row.active) !== '0',
    has_override: Object.keys(ov).length > 0,
    permissions_override: ov,
    effective: access.effectivePermissions(roles, row),
    created_at: row.created_at || '',
    updated_at: row.updated_at || ''
  };
}

function sortRoles(rows) {
  const order = { admin: 0, editor: 1, viewer: 2 };
  return rows.slice().sort((a, b) => {
    const oa = hasOwn(order, a.id) ? order[a.id] : 9;
    const ob = hasOwn(order, b.id) ? order[b.id] : 9;
    if (oa !== ob) return oa - ob;
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
}

async function countActiveManagers(roles, users, overrideUser) {
  let n = 0;
  for (const u of users || []) {
    const cur = (overrideUser && String(u.id) === String(overrideUser.id)) ? overrideUser : u;
    if (String(cur.active) === '0') continue;
    const perms = access.effectivePermissions(roles, cur);
    if (access.hasPermission(perms, 'team', 'edit')) n++;
  }
  return n;
}

async function listTeam(app) {
  await access.ensureSeedRoles(app.store);
  const [roles, users] = await Promise.all([app.store.read('roles'), app.store.read('users')]);
  const ordered = sortRoles(roles);
  const counts = {};
  for (const u of users) counts[u.role_id] = (counts[u.role_id] || 0) + 1;
  return {
    catalog: access.PERMISSION_CATALOG,
    roles: ordered.map(r => roleView(r, counts[r.id] || 0)),
    users: users.map(u => userView(u, roles)),
    requireLogin: await access.teamRequireLogin(app)
  };
}

function validateRoleName(roles, name, selfId) {
  if (!name) return fail('请填写角色名称');
  if (name.length > 40) return fail('角色名称不能超过 40 个字符');
  const dup = (roles || []).find(r => String(r.id) !== String(selfId) && String(r.name || '').trim().toLowerCase() === name.toLowerCase());
  if (dup) return fail('角色名称已存在：' + name, 409);
  return null;
}

async function createRole(app, body) {
  const b = body || {};
  const roles = await app.store.read('roles');
  const name = cleanText(b.name, 80);
  const nameErr = validateRoleName(roles, name, '');
  if (nameErr) return nameErr;
  let perms = access.emptyPermissions();
  if (b.permissions !== undefined) {
    const norm = access.normalizePermissionsInput(b.permissions, { partial: false });
    if (norm.error) return fail(norm.error);
    perms = norm.permissions;
  }
  const now = nowStr();
  const row = {
    id: newId(), name: name,
    description: cleanText(b.description, 200),
    builtin: '0', permissions: JSON.stringify(perms),
    created_at: now, updated_at: now
  };
  await app.store.append('roles', [row]);
  return { role: roleView(row, 0) };
}

async function updateRole(app, id, body) {
  const b = body || {};
  const roles = await app.store.read('roles');
  const role = roles.find(r => String(r.id) === String(id));
  if (!role) return fail('角色不存在', 404);
  if (String(role.id) === 'admin') return fail('内置「项目管理者」角色拥有全部权限，不可修改', 400);
  const patch = {};
  if (b.name !== undefined) {
    const name = cleanText(b.name, 80);
    const nameErr = validateRoleName(roles, name, id);
    if (nameErr) return nameErr;
    patch.name = name;
  }
  if (b.description !== undefined) patch.description = cleanText(b.description, 200);
  let nextPerms = access.parseRolePermissions(role.permissions);
  if (b.permissions !== undefined) {
    if (!b.permissions || typeof b.permissions !== 'object' || Array.isArray(b.permissions)) return fail('权限配置格式不正确');
    for (const k of Object.keys(b.permissions)) {
      if (access.KEYS.indexOf(k) < 0) return fail('未知权限范围：' + k);
      const one = access.normalizePermissionsInput({ [k]: b.permissions[k] }, { partial: true });
      if (one.error) return fail(one.error);
      Object.assign(nextPerms, one.permissions);
    }
    patch.permissions = JSON.stringify(nextPerms);
  }
  // 保证至少保留一名启用中的团队管理员
  const users = await app.store.read('users');
  const nextRoles = roles.map(r => String(r.id) === String(id) ? Object.assign({}, r, patch) : r);
  const before = await countActiveManagers(roles, users, null);
  const after = await countActiveManagers(nextRoles, users, null);
  if (before > 0 && after === 0) return fail('至少保留一个启用中的团队管理员（拥有团队权限修改权）', 409);
  await app.store.update('roles', r => r.id === id, patch);
  const fresh = (await app.store.read('roles')).find(r => r.id === id);
  return { role: roleView(fresh, users.filter(u => u.role_id === id).length) };
}

async function deleteRole(app, id) {
  const roles = await app.store.read('roles');
  const role = roles.find(r => String(r.id) === String(id));
  if (!role) return fail('角色不存在', 404);
  if (String(role.builtin) === '1') return fail('内置角色不可删除', 400);
  const users = await app.store.read('users');
  const used = users.filter(u => String(u.role_id) === String(id)).length;
  if (used > 0) return fail('仍有 ' + used + ' 个成员使用该角色，请先调整成员角色', 409);
  await app.store.remove('roles', r => r.id === id);
  return { deleted: 1 };
}

function validateUsername(username) {
  if (!/^[a-zA-Z0-9_.-]{2,32}$/.test(username)) return fail('用户名需为 2-32 位字母、数字、点、下划线或中划线');
  return null;
}
function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 4) return fail('密码至少 4 位');
  if (password.length > 128) return fail('密码不能超过 128 位');
  return null;
}
function normalizeOverrideInput(v) {
  if (v === null || v === undefined || v === '') return { stored: '' };
  if (typeof v !== 'object' || Array.isArray(v)) return { error: '用户权限覆盖格式不正确' };
  if (!Object.keys(v).length) return { stored: '' };
  const norm = access.normalizePermissionsInput(v, { partial: true });
  if (norm.error) return { error: norm.error };
  if (!Object.keys(norm.permissions).length) return { stored: '' };
  return { stored: JSON.stringify(norm.permissions) };
}

async function createUser(app, body) {
  const b = body || {};
  const users = await app.store.read('users');
  const roles = await app.store.read('roles');
  const username = cleanText(b.username, 64);
  const uErr = validateUsername(username);
  if (uErr) return uErr;
  if (users.some(u => String(u.username || '').toLowerCase() === username.toLowerCase())) {
    return fail('用户名已存在：' + username, 409);
  }
  const pErr = validatePassword(b.password);
  if (pErr) return pErr;
  const roleId = cleanText(b.role_id || 'viewer', 64) || 'viewer';
  if (!roles.some(r => String(r.id) === roleId)) return fail('角色不存在：' + roleId);
  let overrideStored = '';
  if (hasOwn(b, 'permissions_override')) {
    const ov = normalizeOverrideInput(b.permissions_override);
    if (ov.error) return fail(ov.error);
    overrideStored = ov.stored;
  }
  const pw = access.hashPassword(b.password);
  const now = nowStr();
  const row = {
    id: newId(), username: username,
    name: cleanText(b.name, 40) || username,
    password_hash: pw.hash, password_salt: pw.salt,
    role_id: roleId, permissions_override: overrideStored,
    active: b.active === undefined ? '1' : (truthy(b.active) ? '1' : '0'),
    created_at: now, updated_at: now
  };
  await app.store.append('users', [row]);
  return { user: userView(row, roles) };
}

async function updateUser(app, id, body) {
  const b = body || {};
  const users = await app.store.read('users');
  const roles = await app.store.read('roles');
  const user = users.find(u => String(u.id) === String(id));
  if (!user) return fail('成员不存在', 404);
  const patch = {};
  if (b.username !== undefined) {
    const username = cleanText(b.username, 64);
    const uErr = validateUsername(username);
    if (uErr) return uErr;
    if (users.some(u => String(u.id) !== String(id) && String(u.username || '').toLowerCase() === username.toLowerCase())) {
      return fail('用户名已存在：' + username, 409);
    }
    patch.username = username;
  }
  if (b.name !== undefined) patch.name = cleanText(b.name, 40) || patch.username || user.username;
  if (b.role_id !== undefined) {
    const roleId = cleanText(b.role_id, 64);
    if (!roles.some(r => String(r.id) === roleId)) return fail('角色不存在：' + roleId);
    patch.role_id = roleId;
  }
  if (b.password !== undefined && b.password !== null && b.password !== '') {
    const pErr = validatePassword(b.password);
    if (pErr) return pErr;
    const pw = access.hashPassword(b.password);
    patch.password_hash = pw.hash; patch.password_salt = pw.salt;
  }
  if (b.active !== undefined) patch.active = truthy(b.active) ? '1' : '0';
  if (hasOwn(b, 'permissions_override')) {
    const ov = normalizeOverrideInput(b.permissions_override);
    if (ov.error) return fail(ov.error);
    patch.permissions_override = ov.stored;
  }
  // 保证至少保留一名启用中的团队管理员
  const candidate = Object.assign({}, user, patch);
  const before = await countActiveManagers(roles, users, null);
  const after = await countActiveManagers(roles, users, candidate);
  if (before > 0 && after === 0) return fail('至少保留一个启用中的团队管理员（拥有团队权限修改权）', 409);
  await app.store.update('users', u => u.id === id, patch);
  const fresh = (await app.store.read('users')).find(u => u.id === id);
  return { user: userView(fresh, roles) };
}

async function deleteUser(app, id) {
  const users = await app.store.read('users');
  const roles = await app.store.read('roles');
  const user = users.find(u => String(u.id) === String(id));
  if (!user) return fail('成员不存在', 404);
  const remaining = users.filter(u => String(u.id) !== String(id));
  const before = await countActiveManagers(roles, users, null);
  const after = await countActiveManagers(roles, remaining, null);
  if (before > 0 && after === 0) return fail('至少保留一个启用中的团队管理员（拥有团队权限修改权）', 409);
  await app.store.remove('users', u => u.id === id);
  return { deleted: 1 };
}

module.exports = { listTeam, createRole, updateRole, deleteRole, createUser, updateUser, deleteUser, userView, roleView };
