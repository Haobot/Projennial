#!/usr/bin/env node
/**
 * permissions-test.js —— 团队权限（角色 / 成员 / 查看与修改范围）自动化验收
 *
 * 零第三方依赖：用 createServer 起一个隔离临时目录的服务，覆盖：
 *   1. 本机管理者兼容（默认全权限、默认角色种子）
 *   2. 角色权限矩阵配置（校验 / 内置角色保护 / 删除约束）
 *   3. 成员账号与密码哈希、登录 / 退出 / 会话
 *   4. 低权限用户的查看与修改拦截（服务端 401/403，而非只在界面隐藏）
 *   5. 用户级权限覆盖（立即生效、可重置、只覆盖指定范围）
 *   6. 角色权限修改实时生效、至少保留一名团队管理员
 *   7. LAN 非回环来源：局域网口令 / 成员登录 / 强制成员登录开关
 *   8. 导出不泄露密码哈希
 */
'use strict';
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { createServer } = require('../server/server');
const access = require('../server/lib/access');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }

function makeClient() {
  return { cookie: '' };
}
function request(port, client, method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {};
    if (client && client.cookie) headers.Cookie = client.cookie;
    const r = http.request({ host: '127.0.0.1', port: port, path: p, method: method, headers: headers }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(d); } catch (e) { j = { raw: d.slice(0, 300) }; }
        const sc = res.headers['set-cookie'];
        if (client && sc && sc.length) {
          const first = String(sc[0]).split(';')[0];
          if (/=$/.test(first)) client.cookie = ''; else client.cookie = first;
        }
        resolve({ status: res.statusCode, body: j, setCookie: sc || [] });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-perm-test-'));
  let inst = null;
  try {
    inst = await createServer({
      port: 0, baseDir: base, dataDir: path.join(base, 'data'), configDir: base,
      backupDir: path.join(base, 'backups'), logDir: path.join(base, 'logs'),
      quiet: true, noBrowser: true
    });
    const port = inst.port;
    const owner = makeClient();
    const alice = makeClient();
    const bob = makeClient();
    const anon = makeClient();

    section('1. 本机管理者兼容与默认角色');
    let r = await request(port, owner, 'GET', '/api/bootstrap');
    check('本机回环免登录可引导', r.status === 200 && r.body.ok, r.status);
    const auth0 = r.body.data.auth;
    const demoProjectId = (r.body.data.hasProjects ? 'p1' : '') || '';
    check('bootstrap 下发身份与权限矩阵', !!auth0 && auth0.builtin === true && !!auth0.permissions && !!auth0.catalog, JSON.stringify(auth0 && auth0.builtin));
    check('本机管理者拥有全部查看与修改权限', access.KEYS.every(k => auth0.permissions[k] && auth0.permissions[k].view && (k === 'dashboard' ? auth0.permissions[k].edit === false : auth0.permissions[k].edit)), JSON.stringify(auth0.permissions));
    r = await request(port, owner, 'GET', '/api/team');
    check('默认种子 3 个内置角色（admin/editor/viewer）', r.status === 200 && r.body.ok && ['admin', 'editor', 'viewer'].every(id => r.body.data.roles.some(x => x.id === id)), JSON.stringify((r.body.data && r.body.data.roles || []).map(x => x.id)));
    check('默认没有成员账号且不强制登录', r.body.data.users.length === 0 && r.body.data.requireLogin === false);
    check('默认 viewer 只读（无任何修改权限）', r.body.data.roles.find(x => x.id === 'viewer').permissions && Object.keys(r.body.data.roles.find(x => x.id === 'viewer').permissions).every(k => r.body.data.roles.find(x => x.id === 'viewer').permissions[k].edit === false));

    section('2. 角色配置：查看 / 修改矩阵与校验');
    r = await request(port, owner, 'POST', '/api/team/roles', {
      name: '项目查看员', description: '只能看总览和项目',
      permissions: { dashboard: { view: true, edit: true }, projects: { view: true, edit: false } }
    });
    check('新建自定义角色成功', r.status === 200 && r.body.ok && !!r.body.data.id, JSON.stringify(r.body).slice(0, 180));
    const roleLite = r.body.data;
    check('edit 隐含 view，且 dashboard 不可修改', roleLite.permissions.projects.view === true && roleLite.permissions.projects.edit === false && roleLite.permissions.dashboard.view === true && roleLite.permissions.dashboard.edit === false, JSON.stringify(roleLite.permissions));
    r = await request(port, owner, 'POST', '/api/team/roles', { name: '项目查看员', permissions: {} });
    check('重名角色被拒绝（409）', r.status === 409 && r.body.ok === false, r.status);
    r = await request(port, owner, 'POST', '/api/team/roles', { name: '坏权限', permissions: { unknown: { view: true } } });
    check('未知权限范围被拒绝（400）', r.status === 400 && r.body.ok === false, r.status);
    r = await request(port, owner, 'POST', '/api/team/roles', { name: '   ', permissions: {} });
    check('空名称 / 非法输入被拒绝', r.status === 400 && r.body.ok === false);
    r = await request(port, owner, 'PUT', '/api/team/roles/admin', { permissions: { dashboard: { view: true } } });
    check('内置项目管理者角色不可修改', r.status === 400 && r.body.ok === false, r.status + ' ' + r.body.error);
    r = await request(port, owner, 'DELETE', '/api/team/roles/admin');
    check('内置项目管理者角色不可删除', r.status === 400 && r.body.ok === false);
    r = await request(port, owner, 'POST', '/api/team/roles', {
      name: '任务编辑', permissions: { tasks: { edit: true } }
    });
    check('仅给 edit 时自动补齐 tasks.view', r.status === 200 && r.body.data.permissions.tasks.view === true && r.body.data.permissions.tasks.edit === true);
    const roleTasksEdit = r.body.data;

    section('3. 成员账号与登录 / 会话');
    r = await request(port, owner, 'POST', '/api/team/users', { username: 'alice', name: 'Alice', password: 'alice-pass-1', role_id: roleLite.id });
    check('创建成员 alice 成功', r.status === 200 && r.body.ok && r.body.data.username === 'alice', JSON.stringify(r.body).slice(0, 180));
    const aliceUser = r.body.data;
    check('成员接口不回传密码 / 哈希', !('password' in aliceUser) && !('password_hash' in aliceUser) && !('password_salt' in aliceUser) && !JSON.stringify(r.body).includes('alice-pass-1'));
    const usersCsv = fs.readFileSync(path.join(base, 'data', 'users.csv'), 'utf8');
    check('users.csv 不存明文密码，仅存 scrypt 哈希与盐', !usersCsv.includes('alice-pass-1') && /password_hash/.test(usersCsv) && /password_salt/.test(usersCsv));
    r = await request(port, owner, 'POST', '/api/team/users', { username: 'ALICE', password: 'another-pass', role_id: roleLite.id });
    check('用户名重复（不区分大小写）被拒绝', r.status === 409);
    r = await request(port, owner, 'POST', '/api/team/users', { username: 'x', password: '1234', role_id: roleLite.id });
    check('非法用户名被拒绝', r.status === 400);
    r = await request(port, owner, 'POST', '/api/team/users', { username: 'shortpw', password: '123', role_id: roleLite.id });
    check('过短密码被拒绝', r.status === 400);
    r = await request(port, owner, 'POST', '/api/team/users', { username: 'norole', password: '1234', role_id: 'no-such-role' });
    check('不存在的角色被拒绝', r.status === 400);
    r = await request(port, alice, 'POST', '/api/auth/login', { username: 'alice', password: 'wrong' });
    check('错误密码登录返回 401', r.status === 401 && r.body.ok === false);
    r = await request(port, alice, 'POST', '/api/auth/login', { username: 'ALICE', password: 'alice-pass-1' });
    check('成员登录成功并下发 HttpOnly 会话 cookie', r.status === 200 && r.body.ok && r.body.data.user.username === 'alice' && /HttpOnly/i.test((r.setCookie[0] || '')), JSON.stringify(r.setCookie));
    r = await request(port, alice, 'GET', '/api/auth/me');
    check('/api/auth/me 返回成员身份与受限权限', r.status === 200 && r.body.data.user.username === 'alice' && r.body.data.permissions.projects.view === true && r.body.data.permissions.projects.edit === false && r.body.data.permissions.tasks.view === false);

    section('4. 低权限用户：查看与修改都受服务端约束');
    r = await request(port, alice, 'GET', '/api/projects');
    check('允许查看范围内：GET /api/projects 200', r.status === 200 && r.body.ok);
    r = await request(port, alice, 'GET', '/api/dashboard');
    check('允许查看范围内：GET /api/dashboard 200', r.status === 200 && r.body.ok);
    let pid = '';
    try { const pr = await request(port, owner, 'GET', '/api/projects'); pid = (pr.body.data[0] && pr.body.data[0].id) || ''; } catch (e) { pid = ''; }
    r = await request(port, alice, 'GET', '/api/commits');
    check('项目权限覆盖提交记录（同一范围：项目与提交）', r.status === 200 && r.body.ok);
    const deniedGets = ['/api/tasks', '/api/queue', '/api/inspirations', '/api/notes', '/api/rules', '/api/rules/backups', '/api/memory/overview', '/api/feedback', '/api/settings', '/api/team', '/api/night/runs', '/api/export', '/api/projects/' + (pid || 'x') + '/architecture'];
    for (const p of deniedGets) {
      r = await request(port, alice, 'GET', p);
      check('超出查看范围被拒绝：GET ' + p + ' → 403', r.status === 403 && r.body.ok === false && r.body.forbidden === true, r.status + ' ' + (r.body && r.body.error));
    }
    r = await request(port, alice, 'POST', '/api/projects', { name: '越权项目', folder_path: '/tmp/x' });
    check('只读角色修改项目被拒绝：POST /api/projects → 403', r.status === 403 && r.body.ok === false, r.status);
    r = await request(port, alice, 'POST', '/api/tasks', { project_id: 'x', title: '越权任务' });
    check('无任务权限创建任务被拒绝：POST /api/tasks → 403', r.status === 403);
    r = await request(port, alice, 'POST', '/api/queue', { project_id: 'x', title: '越权队列' });
    check('无任务权限修改队列被拒绝：POST /api/queue → 403', r.status === 403);
    r = await request(port, alice, 'POST', '/api/rules', { name: '越权规则', slug: 'evil' });
    check('无规则权限创建规则被拒绝：POST /api/rules → 403', r.status === 403);
    r = await request(port, alice, 'POST', '/api/team/users', { username: 'hacker', password: '1234', role_id: 'admin' });
    check('无团队权限创建成员被拒绝：POST /api/team/users → 403', r.status === 403);
    r = await request(port, alice, 'POST', '/api/settings', { dispatch_channel: 'cli', cli_command: 'rm -rf /' });
    check('无设置权限修改管理设置被拒绝：POST /api/settings → 403', r.status === 403 && r.body.ok === false, r.status);
    r = await request(port, alice, 'POST', '/api/settings', { team_require_login: '0' });
    check('无团队 / 设置修改权修改登录开关被拒绝', r.status === 403);
    r = await request(port, alice, 'POST', '/api/settings', { theme: 'oled' });
    check('界面偏好（theme）允许成员保存且响应不含管理配置', r.status === 200 && r.body.ok && r.body.data.theme === 'oled' && !('dispatch_channel' in r.body.data) && !('api_key' in r.body.data), JSON.stringify(r.body.data && Object.keys(r.body.data)));
    r = await request(port, alice, 'GET', '/api/bootstrap');
    check('bootstrap 对低权限用户隐藏管理类设置', r.status === 200 && !('dispatch_channel' in r.body.data.settings) && !('api_key' in r.body.data.settings) && r.body.data.settings.theme === 'oled', JSON.stringify(Object.keys(r.body.data.settings)));
    check('bootstrap 对低权限用户裁剪各表计数与团队列表', !('tasks' in r.body.data.counts) && !('users' in r.body.data.counts) && !('night_runs' in r.body.data.counts) && 'projects' in r.body.data.counts && (r.body.data.teams === undefined || (Array.isArray(r.body.data.teams) && r.body.data.teams.length === 0)), JSON.stringify(r.body.data.counts));
    r = await request(port, owner, 'POST', '/api/settings', { theme: 'perennial' });

    section('5. 用户级权限覆盖（按用户配置查看 / 修改范围）');
    r = await request(port, owner, 'PUT', '/api/team/users/' + aliceUser.id, {
      permissions_override: { projects: { view: true, edit: true }, tasks: { view: true, edit: false }, rules: { view: true } }
    });
    check('保存 alice 的用户级覆盖成功', r.status === 200 && r.body.ok && r.body.data.has_override === true, JSON.stringify(r.body).slice(0, 200));
    r = await request(port, alice, 'GET', '/api/auth/me');
    check('用户级覆盖立即生效（无需重新登录）', r.body.data.permissions.projects.edit === true && r.body.data.permissions.tasks.view === true && r.body.data.permissions.rules.view === true && r.body.data.permissions.dashboard.view === true && r.body.data.permissions.rules.edit === false);
    r = await request(port, alice, 'POST', '/api/projects', { name: 'Alice 的项目', folder_path: base });
    check('用户级覆盖授予修改权后可创建项目', r.status === 200 && r.body.ok, JSON.stringify(r.body).slice(0, 160));
    r = await request(port, alice, 'GET', '/api/tasks');
    check('用户级覆盖授予查看权后可查看任务', r.status === 200 && r.body.ok);
    r = await request(port, alice, 'POST', '/api/tasks', { project_id: 'x', title: '只读任务' });
    check('用户级覆盖仅给查看时仍不能创建任务（403）', r.status === 403);
    r = await request(port, alice, 'GET', '/api/rules');
    check('用户级覆盖授予规则查看后可读取规则（200）', r.status === 200 && r.body.ok);
    r = await request(port, alice, 'POST', '/api/rules', { name: '只读规则', slug: 'ro', body: 'x' });
    check('规则只读时不能创建规则（403）', r.status === 403);
    r = await request(port, alice, 'GET', '/api/team');
    check('用户级覆盖未涉及的范围仍按角色拒绝：team 仍 403', r.status === 403);
    r = await request(port, owner, 'PUT', '/api/team/users/' + aliceUser.id, { permissions_override: null });
    check('清空用户级覆盖成功', r.status === 200 && r.body.ok && r.body.data.has_override === false);
    r = await request(port, alice, 'POST', '/api/projects', { name: '恢复只读', folder_path: base });
    check('清空覆盖后立即恢复为角色只读（403）', r.status === 403);
    r = await request(port, owner, 'PUT', '/api/team/users/' + aliceUser.id, { permissions_override: { bogus: { view: true } } });
    check('未知的用户级权限范围被拒绝', r.status === 400);

    section('6. 角色权限修改实时生效与管理员保护');
    r = await request(port, owner, 'PUT', '/api/team/roles/' + roleLite.id, { permissions: { tasks: { view: true, edit: true } } });
    check('修改角色权限成功（其他范围保留）', r.status === 200 && r.body.ok && r.body.data.permissions.tasks.view === true && r.body.data.permissions.tasks.edit === true && r.body.data.permissions.projects.view === true, JSON.stringify(r.body.data && r.body.data.permissions));
    r = await request(port, alice, 'GET', '/api/tasks');
    check('角色权限修改后已有会话立即获得 tasks.view', r.status === 200 && r.body.ok);
    r = await request(port, alice, 'POST', '/api/tasks', { project_id: 'x', title: '角色授予的任务' });
    // project_id 不存在会返回 400，但不应是 403（说明已通过权限闸门）
    check('角色权限修改后已有会话立即获得 tasks.edit（不再 403）', r.status !== 403, r.status + ' ' + (r.body && r.body.error));
    r = await request(port, owner, 'DELETE', '/api/team/roles/' + roleLite.id);
    check('仍有成员使用的角色不可删除（409）', r.status === 409);
    r = await request(port, owner, 'PUT', '/api/team/roles/' + roleLite.id, { permissions: { tasks: { view: true, edit: false } } });
    check('移除任务修改权后角色更新成功', r.status === 200 && r.body.data.permissions.tasks.edit === false);
    r = await request(port, alice, 'POST', '/api/tasks', { project_id: 'x', title: '被收回的权限' });
    check('权限收回后立即禁止修改（403）', r.status === 403);
    r = await request(port, owner, 'POST', '/api/team/users', { username: 'bob', name: 'Bob', password: 'bob-pass-1', role_id: 'admin' });
    check('创建管理员角色成员 bob 成功', r.status === 200 && r.body.ok);
    r = await request(port, bob, 'POST', '/api/auth/login', { username: 'bob', password: 'bob-pass-1' });
    check('bob 登录成功', r.status === 200 && r.body.ok);
    r = await request(port, bob, 'GET', '/api/team');
    check('管理员角色成员可查看并配置团队', r.status === 200 && r.body.ok && r.body.data.users.length >= 2);
    r = await request(port, bob, 'POST', '/api/team/roles', { name: '团队只读', permissions: { team: { view: true } } });
    check('管理员角色成员可创建新角色', r.status === 200 && r.body.ok);
    const roleTeamView = r.body.data;
    r = await request(port, bob, 'POST', '/api/team/users', { username: 'carol', password: 'carol-pass', role_id: roleTeamView.id });
    check('管理员角色成员可添加成员', r.status === 200 && r.body.ok);
    const carolClient = makeClient();
    r = await request(port, carolClient, 'POST', '/api/auth/login', { username: 'carol', password: 'carol-pass' });
    check('团队只读成员登录成功', r.status === 200 && r.body.ok);
    r = await request(port, carolClient, 'GET', '/api/team');
    check('team.view 可查看团队配置', r.status === 200 && r.body.ok);
    r = await request(port, carolClient, 'POST', '/api/team/roles', { name: '越权角色', permissions: { team: { view: true, edit: true } } });
    check('team.view 无修改权时不能创建角色（403）', r.status === 403);
    r = await request(port, bob, 'GET', '/api/team');
    const carolUser = r.body.data.users.find(u => u.username === 'carol');
    const bobUser = r.body.data.users.find(u => u.username === 'bob');
    r = await request(port, bob, 'DELETE', '/api/team/users/' + carolUser.id);
    check('管理员角色成员可删除普通成员', r.status === 200 && r.body.ok);
    r = await request(port, bob, 'PUT', '/api/team/users/' + bobUser.id, { role_id: roleLite.id });
    // 注意：alice 也是 roleLite（非管理员），所以仍然还有管理员？ bob 是唯一 admin 角色成员；改成 roleLite 后没有管理员了 → 应被拒绝（409）
    check('不允许把最后一名启用中的团队管理员降级（409）', r.status === 409, r.status + ' ' + (r.body && r.body.error));
    r = await request(port, bob, 'DELETE', '/api/team/users/' + bobUser.id);
    check('不允许删除最后一名启用中的团队管理员（409）', r.status === 409);
    r = await request(port, bob, 'PUT', '/api/team/users/' + aliceUser.id, { active: false });
    r = await request(port, owner, 'PUT', '/api/team/users/' + aliceUser.id, { active: false });
    check('管理员可停用普通成员', r.status === 200 && r.body.ok && r.body.data.active === false);
    const alice2 = makeClient();
    r = await request(port, alice2, 'POST', '/api/auth/login', { username: 'alice', password: 'alice-pass-1' });
    check('已停用成员无法登录（403）', r.status === 403 && r.body.ok === false, r.status);

    section('7. LAN 非回环来源：口令 / 成员登录 / 强制登录');
    const fakeLanUnauth = { headers: {}, socket: { remoteAddress: '192.168.3.50' } };
    const fakeLanToken = { headers: { cookie: 'pm_lan=whatever' }, socket: { remoteAddress: '192.168.3.50' } };
    const appForAuth = { store: inst.app.store, lanMode: true, configDir: base, isLanAuthorized: (req) => !!(req.headers && req.headers.cookie && req.headers.cookie.indexOf('pm_lan=') >= 0) };
    // 默认 team_require_login=0：LAN 口令通过 = 沿用本机管理者；无口令 = 需要口令
    await request(port, owner, 'POST', '/api/settings', { team_require_login: '0' });
    let ctx = await access.resolveRequest(fakeLanUnauth, appForAuth);
    check('LAN 未通过口令且未登录 → 匿名需要口令', ctx.anonymous === true && ctx.needToken === true);
    ctx = await access.resolveRequest(fakeLanToken, appForAuth);
    check('LAN 已通过口令且未强制登录 → 沿用本机管理者', ctx.anonymous === false && ctx.builtin === true);
    // 开启强制登录
    r = await request(port, bob, 'POST', '/api/settings', { team_require_login: '1' });
    check('具备团队修改权的管理员可开启强制成员登录', r.status === 200 && r.body.ok);
    r = await request(port, owner, 'GET', '/api/settings');
    check('team_require_login 写入设置并可读回', r.body.data.team_require_login === '1', r.body.data.team_require_login);
    ctx = await access.resolveRequest(fakeLanToken, appForAuth);
    check('强制登录后 LAN 口令不能直接获得管理者权限 → 需要成员登录', ctx.anonymous === true && ctx.needToken === false && ctx.requireLogin === true, JSON.stringify({ anonymous: ctx.anonymous, needToken: ctx.needToken, requireLogin: ctx.requireLogin }));
    const usersRows = await inst.app.store.read('users');
    const carolRow = usersRows.find(u => u.username === 'bob');
    const bobToken = access.signSessionToken(carolRow, appForAuth);
    const fakeLanBob = { headers: { cookie: 'pm_user=' + encodeURIComponent(bobToken) }, socket: { remoteAddress: '192.168.3.50' } };
    ctx = await access.resolveRequest(fakeLanBob, appForAuth);
    check('强制登录后携带有效成员会话 → 解析为对应成员', ctx.anonymous === false && ctx.builtin === false && ctx.user.username === 'bob' && ctx.permissions.team.edit === true);
    const fakeLanAliceToken = access.signSessionToken(usersRows.find(u => u.username === 'alice'), appForAuth);
    const fakeLanAlice = { headers: { cookie: 'pm_user=' + encodeURIComponent(fakeLanAliceToken) }, socket: { remoteAddress: '192.168.3.50' } };
    ctx = await access.resolveRequest(fakeLanAlice, appForAuth);
    check('已停用成员的旧会话在 LAN 上不被接受', ctx.anonymous === true);
    await request(port, bob, 'POST', '/api/settings', { team_require_login: '0' });

    section('8. 导出不泄露团队凭据');
    r = await request(port, owner, 'GET', '/api/export');
    const exported = JSON.stringify(r.body);
    check('导出备份不包含密码哈希 / 盐 / 明文', r.status === 200 && !exported.includes('password_hash') && !exported.includes('password_salt') && !exported.includes('bob-pass-1'), r.status);

  } finally {
    try { if (inst) await inst.close(); } catch (e) { }
    try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) { }
  }
  console.log('\n==============================================');
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  console.log('==============================================');
  if (fail) { console.log(failures.join('\n')); process.exit(1); }
})().catch(e => { console.error('测试异常：', e); process.exit(1); });
