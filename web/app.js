/* ============================================================
   app.js —— Projennial · 年轮前端
   品牌：brand/projennial/BRAND-BOOK.md —— 一瞬间写出来，一年年养下去。
   架构：数据层(api) → 计算层(selectors) → 渲染层(renderX)
   铁律：渲染函数之间严禁互调，统一由 refreshAll() 单向调度
   ============================================================ */
(function () {
  'use strict';

  // 导航标签：顺序可在「调整标签顺序」中修改，持久化到 settings.nav_order
  const DEFAULT_NAV_ORDER = ['dashboard', 'consult', 'work', 'projects', 'commits', 'tasks', 'inspiration', 'gantt', 'queue', 'architecture', 'analysis', 'rules', 'memory', 'peer', 'feedback', 'settings'];
  const NAV_LABELS = { dashboard: '总览', consult: '咨询', work: '我的工作', projects: '项目', commits: '提交', tasks: '任务', inspiration: '灵感', gantt: '甘特图', queue: '目标队列', architecture: '架构', analysis: '分析', rules: '规则', memory: '记忆', peer: '协作', feedback: '反馈', settings: '设置' };
  // 首屏加载期间用户是否已手动点过导航：是则 bootstrap 返回后不再用默认落地页覆盖
  let userPickedView = false;

  // ---------------- 状态 ----------------
  const state = {
    view: 'dashboard',
    theme: 'perennial',
    lang: 'zh',            // 当前生效的界面语言：'zh' | 'en'（由 settings.ui_lang 解析）
    uiLang: 'auto',        // 界面语言设置：'auto'（跟随系统，默认）| 'zh' | 'en'
    navOrder: DEFAULT_NAV_ORDER.slice(),
    navOrderEditing: false,
    navOrderSaving: false,
    settings: {},
    harnessInfo: null,         // /api/harness 缓存：已连接 Harness 工具 + 默认工具
    activeHarnessRun: null,    // 任务执行抽屉里的「用指定 Harness 执行」回调
    teams: [],                 // 我所属的团队（团队成员/项目归属选择）
    groups: [],                // 团队下的项目组（串行 / 并行排期）
    cap: {},          // 服务端能力（bootstrap 下发），如 pickFolder 能否唤起系统选择窗口
    themes: [],
    dashboard: null,
    // 个人工作视图：服务端 /api/my-work 聚合后的团队分组、推荐与统计
    work: { data: null, teamFilter: 'all', showAllNext: false },
    projects: [],
    tasks: [],
    commits: { total: 0, items: [] },
    commitStats: null,
    nightRuns: [],
    filters: {
      projectKeyword: '',
      projectPriority: '',
      projectTeam: '',
      projectGroup: '',
      commitQuery: '',
      commitProject: '',
      commitAuthor: '',
      commitFrom: '',
      commitTo: '',
      taskStatus: ''
    },
    detail: null,       // 当前打开的抽屉任务
    promptState: { style: 'continue', prompt: '', result: null },
    architecture: { projectId: '', record: null, mdPreview: null, prompt: '' },
    analysis: { projectId: '', record: null, ctxPreview: null, prompt: '' },
    queue: [],            // 当前项目的目标队列（按 sort_order 排序后渲染）
    queueProject: '',     // 队列视图当前选中的项目
    queueOverview: '',    // 最近一次评估的整体架构关系说明（会话内横幅展示）
    rules: { items: [], targets: [], labels: {}, paths: {} },   // 规则同步（v1.9）
    ruleBackups: { items: [], backupRoot: '' },
    ruleDiscover: { items: null },   // 全局规则发现（null = 还没扫描过）
    memory: { data: null, tab: 'overview', toolTab: '', q: '', filterTool: 'all', filterKind: 'all', filterScope: 'all',
      library: { items: [], stats: null, targets: { types: [], labels: {} } },
      projects: { items: [], tools: [], targets: { types: [], labels: {} } }, showIgnored: false, libQ: '' }, // 记忆中心（M12.1 盘点 + M12.2 记忆库 + M12.3 分发 + M12.4 建议执行）；toolTab 为空时从 localStorage 恢复
    inspiration: {
      projectId: '',      // 项目归档区当前项目
      tab: 'bug',         // bug | todo | note
      ai: null,           // 当前灵感 AI 后端信息
      records: [],        // 最近的灵感捕捉记录（含归类条目）
      notes: [],          // 全部项目备注
      draft: '',          // 输入框草稿：刷新/切换项目归档不丢
      hint: '',           // 下一次提交的归属项目（空 = 自动识别）
      submitting: false,
      openId: '',         // 展开的捕捉记录
      selected: [],       // 灵感归档区当前列表勾选的任务 id（批量标记用）
      batchBusy: false    // 批量标记请求进行中
    },
    hotProjectId: '',     // 最近激活的热点项目：持久化到 localStorage pm_hot_project + settings.hot_project_id
    projectSort: 'recent', // 项目选择框排序方式：recent 最近编辑 / hot 最热门 / name_asc 名称升序 / name_desc 名称降序（localStorage pm_project_sort + settings.project_sort）
    // 甘特图与会议纪要（v2.2）：任务、变更记录、会议纪要提炼结果与待确认变更
    gantt: {
      tab: 'chart',                 // chart | meetings | changes
      projectId: '',
      tasks: [],
      changes: [],
      meetings: [],
      ai: null,
      taskForm: null,               // null | { id, title, start_date, end_date, progress, status, note }
      meetingDraft: { projectId: '', title: '', date: '', attendees: '', text: '', source: '' },
      submitting: false,
      applying: '',
      openMeetingId: '',
      selection: {}                 // meetingId -> 已勾选的待应用 change id 数组
    },
    // 用户反馈（v2.1）：提交的使用建议草稿 + 本机反馈收件箱列表
    feedback: { items: [], total: 0, draft: '', submitting: false, error: '', lastSubmittedAt: '', autofocus: false },
    // 项目状态咨询（v2.2）：本地项目数据问答；历史记录存 localStorage（pm_consult_history）
    consult: { projectId: '', question: '', submitting: false, error: '', result: null, history: [] },
    // 跨机协作（M13）：status/inbox 来自 /api/peer/*；tab 为当前子页；pair/mcp 为一次性拉取结果
    peer: {
      tab: 'overview',        // overview | inbox | handoff | board | settings
      status: null,           // GET /api/peer/status 的 data
      inbox: null,            // GET /api/peer/inbox 的 data
      inboxFilter: 'all',     // all | unread
      inboxKind: '',          // '' | note | handoff.request | ...
      pair: null,             // POST /api/peer/pair/start 的 data（仅本次会话内保存配对码）
      mcp: null,              // GET /api/peer/mcp-config 的 data
      mcpError: '',
      mcpYaml: '',
      settings: null,         // 协作参数的只读快照（/api/settings）
      projects: [],           // 交接表单可选的项目
      composePreview: '',     // 客户端 Markdown 预览
      detailId: '',           // 当前详情弹窗对应的事件 id
      detailPrompt: '',       // 详情弹窗可复制的原文
      error: '',              // 状态加载失败时的错误文案
      inboxError: ''
    },
    loading: false,
    online: true,
    auth: null,         // 当前身份与权限（bootstrap 下发；空表示旧接口 / 测试桩，按全权限兼容）
    team: null,         // 团队角色与成员（设置页「团队与权限」）
    teamError: '',
    update: { current: '', latest: '', available: false, downloadUrl: '' }
  };

  // ---------------- 团队权限与身份（角色 / 成员 / 登录）----------------
  // 视图 → 权限范围：同一个范围可能覆盖多个视图（提交归入项目；队列归入任务；架构与分析合并）
  const VIEW_PERM = { dashboard: 'dashboard', consult: 'projects', work: 'tasks', projects: 'projects', commits: 'projects', tasks: 'tasks', inspiration: 'inspiration', gantt: 'tasks', queue: 'tasks', architecture: 'analysis', analysis: 'analysis', rules: 'rules', memory: 'memory', peer: 'peer', feedback: 'feedback', settings: 'settings' };

  /** 当前身份是否拥有某范围的查看 / 修改权限；尚未拿到 auth（旧服务 / 测试桩）时按全权限兼容 */
  function can(resource, action) {
    const a = state.auth;
    if (!a || !a.permissions) return true;
    const p = a.permissions[resource];
    if (!p) return false;
    if (action === 'edit') return !!p.edit;
    return !!(p.view || p.edit);
  }
  function viewAllowed(v) {
    if (v === 'settings') return can('settings', 'view') || can('team', 'view');
    const key = VIEW_PERM[v];
    return key ? can(key, 'view') : true;
  }
  function firstAllowedView() {
    const order = state.navOrder && state.navOrder.length ? state.navOrder : DEFAULT_NAV_ORDER;
    for (let i = 0; i < order.length; i++) if (viewAllowed(order[i])) return order[i];
    return '';
  }
  function permSummaryText(perms, catalog) {
    const list = (catalog || []).map(function (item) {
      const p = perms && perms[item.key];
      if (!p || (!p.view && !p.edit)) return '';
      return item.label + (p.edit ? '（改）' : '（看）');
    }).filter(Boolean);
    return list.length ? list.join('、') : '无任何权限';
  }
  function renderPermissionDenied(v) {
    const host = $('#view-' + (v || state.view));
    if (!host) return;
    const who = (state.auth && state.auth.user && state.auth.user.name) || '';
    host.innerHTML = '<div class="glass card" style="padding:24px">' +
      '<div class="row" style="color:var(--warn)">' + icon('alert', 20) + '<b>无权查看该内容</b></div>' +
      '<div class="muted mt8">' + esc(who ? '当前账号「' + who + '」' : '当前身份') + '没有该模块的查看权限，请联系项目管理者在「设置 → 团队与权限」中授权。</div></div>';
  }
  function renderAuthChip() {
    const btn = $('#btnAuthAction');
    if (!btn) return;
    const a = state.auth;
    if (!a) { try { btn.classList.add('hide'); } catch (e) { } return; }
    const u = a.user || {};
    try { btn.classList.remove('hide'); } catch (e) { }
    const role = a.builtin ? '本机管理者' : (u.role_name || '成员');
    btn.innerHTML = '<span class="auth-dot"></span><span class="auth-name">' + esc(u.name || '本地管理者') + '</span><span class="auth-role">' + esc(role) + '</span>';
    btn.setAttribute('title', a.builtin ? '本机管理者（点击登录团队成员账号）' : '点击退出登录 / 切换账号');
  }
  function applyPermissionUi() {
    const authed = !!(state.auth && state.auth.permissions);
    $$('.nav-item[data-view], .tab-item[data-view]').forEach(function (node) {
      const allowed = !authed || viewAllowed(node.dataset ? node.dataset.view : node.getAttribute('data-view'));
      try { node.style.display = allowed ? '' : 'none'; } catch (e) { }
      try { node.classList.toggle('perm-hidden', !allowed); } catch (e) { }
    });
    renderAuthChip();
    try {
      if (document.body) {
        const permKeys = ['dashboard', 'projects', 'tasks', 'inspiration', 'analysis', 'rules', 'memory', 'peer', 'feedback', 'settings', 'team'];
        for (let i = 0; i < permKeys.length; i++) {
          const k = permKeys[i];
          document.body.classList.toggle('perm-ro-' + k, authed && !can(k, 'edit'));
        }
      }
    } catch (e) { }
    if (authed && state.view && !viewAllowed(state.view)) {
      const fb = firstAllowedView();
      if (fb) state.view = fb;
    }
  }

  let loginPromise = null;
  function requestLogin(message) {
    if (loginPromise) return loginPromise;
    loginPromise = new Promise(function (resolve) { openLoginModal(message, resolve); })
      .then(function (v) { loginPromise = null; return v; }, function (e) { loginPromise = null; throw e; });
    return loginPromise;
  }
  function openLoginModal(message, done) {
    const host = $('#modalHost');
    if (!host) { if (typeof done === 'function') done(false); return; }
    host.innerHTML = '<div class="scrim" id="loginScrim"><div class="modal auth-modal" style="max-width:420px">' +
      '<div class="modal-head"><span class="modal-title">登录团队成员账号</span></div>' +
      '<div class="muted" style="line-height:1.7;margin-bottom:10px">' + esc(message || '输入项目管理者为你创建的成员用户名与密码，登录后按你的角色权限查看与修改内容。') + '</div>' +
      '<div class="field"><label class="field-label" for="loginUser">用户名</label><input class="input" id="loginUser" autocomplete="username" placeholder="例如 alice"></div>' +
      '<div class="field"><label class="field-label" for="loginPass">密码</label><input class="input" id="loginPass" type="password" autocomplete="current-password" placeholder="请输入密码"></div>' +
      '<div class="fb-error hide" id="loginError" role="alert"></div>' +
      '<div class="modal-foot"><button class="btn" id="loginCancel" type="button">取消</button>' +
      '<button class="btn btn-primary" id="loginSubmit" type="button">登录</button></div></div></div>';
    const finish = function (ok) {
      const mh = $('#modalHost'); if (mh) mh.innerHTML = '';
      if (typeof done === 'function') { done(!!ok); return; }
      if (ok) { try { location.reload(); } catch (e) { } }
    };
    const scrim = $('#loginScrim'); if (scrim) scrim.onclick = function (e) { if (e.target && e.target.id === 'loginScrim') finish(false); };
    const cancel = $('#loginCancel'); if (cancel) cancel.onclick = function () { finish(false); };
    const submit = async function () {
      const u = (($('#loginUser') && $('#loginUser').value) || '').trim();
      const p = (($('#loginPass') && $('#loginPass').value) || '');
      const errEl = $('#loginError');
      if (!u || !p) { if (errEl) { errEl.textContent = '请输入用户名和密码'; errEl.classList.remove('hide'); } return; }
      const btn = $('#loginSubmit'); if (btn) btn.disabled = true;
      try {
        const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) });
        const j = await res.json().catch(function () { return { ok: false, error: '响应解析失败' }; });
        if (!j.ok) throw new Error(j.error || '登录失败');
        const name = (j.data && j.data.user && j.data.user.name) || u;
        toast('已登录：' + name, 'ok');
        finish(true);
      } catch (e) {
        if (btn) btn.disabled = false;
        if (errEl) { errEl.textContent = e.message || '登录失败'; errEl.classList.remove('hide'); }
      }
    };
    const sb = $('#loginSubmit'); if (sb) sb.onclick = submit;
    const pass = $('#loginPass'); if (pass) pass.onkeydown = function (e) { if (e.key === 'Enter') submit(); };
  }
  async function logoutCurrent() {
    try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch (e) { }
    try { location.reload(); } catch (e) { }
  }

  function permMatrixHtml(perms, catalog, disabled) {
    let h = '<div class="perm-matrix"><div class="perm-row perm-head"><span>权限范围</span><span>查看</span><span>修改</span></div>';
    (catalog || []).forEach(function (item) {
      const p = (perms && perms[item.key]) || { view: false, edit: false };
      const dis = disabled ? ' disabled' : '';
      h += '<div class="perm-row"><div class="perm-name"><b>' + esc(item.label) + '</b><span class="muted">' + esc(item.description || '') + '</span></div>' +
        '<label class="perm-cell"><input type="checkbox" data-perm-key="' + esc(item.key) + '" data-perm-action="view"' + ((p.view || p.edit) ? ' checked' : '') + dis + '> 查看</label>' +
        '<label class="perm-cell"><input type="checkbox" data-perm-key="' + esc(item.key) + '" data-perm-action="edit"' + (p.edit ? ' checked' : '') + (item.edit ? '' : ' disabled') + dis + '> 修改</label></div>';
    });
    h += '</div>';
    return h;
  }
  function bindPermMatrix(root) {
    const boxes = root.querySelectorAll('input[data-perm-key]');
    for (let i = 0; i < boxes.length; i++) {
      boxes[i].onchange = function (ev) {
        const box = ev.target;
        const key = box.getAttribute('data-perm-key');
        const action = box.getAttribute('data-perm-action');
        const vb = root.querySelector('input[data-perm-key="' + key + '"][data-perm-action="view"]');
        const eb = root.querySelector('input[data-perm-key="' + key + '"][data-perm-action="edit"]');
        if (action === 'edit' && box.checked && vb) vb.checked = true;
        if (action === 'view' && !box.checked && eb) eb.checked = false;
      };
    }
  }
  function readPermMatrix(root, catalog) {
    const out = {};
    (catalog || []).forEach(function (item) {
      const vb = root.querySelector('input[data-perm-key="' + item.key + '"][data-perm-action="view"]');
      const eb = root.querySelector('input[data-perm-key="' + item.key + '"][data-perm-action="edit"]');
      const edit = !!(eb && eb.checked && item.edit);
      out[item.key] = { view: !!(vb && vb.checked) || edit, edit: edit };
    });
    return out;
  }
  function writePermMatrix(root, catalog, perms) {
    (catalog || []).forEach(function (item) {
      const p = (perms && perms[item.key]) || { view: false, edit: false };
      const vb = root.querySelector('input[data-perm-key="' + item.key + '"][data-perm-action="view"]');
      const eb = root.querySelector('input[data-perm-key="' + item.key + '"][data-perm-action="edit"]');
      if (vb) vb.checked = !!(p.view || p.edit);
      if (eb) eb.checked = !!(p.edit && item.edit);
    });
  }

  function openRoleModal(roleId) {
    if (!state.team) return;
    const role = roleId ? (state.team.roles || []).find(function (r) { return String(r.id) === String(roleId); }) : null;
    const isNew = !role;
    const locked = !!(role && role.id === 'admin');
    const catalog = state.team.catalog || (state.auth && state.auth.catalog) || [];
    const host = $('#modalHost'); if (!host) return;
    host.innerHTML = '<div class="scrim" id="teamRoleScrim"><div class="modal" style="max-width:720px">' +
      '<div class="modal-head"><span class="modal-title">' + (isNew ? '新建角色' : '编辑角色「' + esc(role.name) + '」') + '</span></div>' +
      (locked ? '<div class="hint">内置「项目管理者」角色拥有全部权限，不可修改。</div>' : '') +
      '<div class="field"><label class="field-label" for="teamRoleName">角色名称</label><input class="input" id="teamRoleName" maxlength="40" value="' + esc(role ? role.name : '') + '"' + (locked ? ' disabled' : '') + '></div>' +
      '<div class="field"><label class="field-label" for="teamRoleDesc">说明（可选）</label><input class="input" id="teamRoleDesc" maxlength="200" value="' + esc(role ? role.description : '') + '"' + (locked ? ' disabled' : '') + '></div>' +
      '<div class="field-label" style="margin:10px 0 6px">查看与修改权限</div>' +
      permMatrixHtml(role ? role.permissions : {}, catalog, locked) +
      '<div class="modal-foot"><button class="btn" id="teamRoleCancel" type="button">取消</button>' +
      (locked ? '' : '<button class="btn btn-primary" id="teamRoleSave" type="button">' + icon('save', 15) + ' 保存</button>') + '</div></div></div>';
    bindPermMatrix(host);
    const close = function () { const mh = $('#modalHost'); if (mh) mh.innerHTML = ''; };
    const scrim = $('#teamRoleScrim'); if (scrim) scrim.onclick = function (e) { if (e.target && e.target.id === 'teamRoleScrim') close(); };
    const cancel = $('#teamRoleCancel'); if (cancel) cancel.onclick = close;
    const save = $('#teamRoleSave');
    if (save) save.onclick = async function () {
      const name = (($('#teamRoleName') && $('#teamRoleName').value) || '').trim();
      const description = (($('#teamRoleDesc') && $('#teamRoleDesc').value) || '').trim();
      if (!name) { toast('请填写角色名称', 'err'); return; }
      const permissions = readPermMatrix(host, catalog);
      save.disabled = true;
      try {
        if (isNew) await api('/api/team/roles', { method: 'POST', body: { name: name, description: description, permissions: permissions } });
        else await api('/api/team/roles/' + encodeURIComponent(role.id), { method: 'PUT', body: { name: name, description: description, permissions: permissions } });
        toast(isNew ? '角色已创建' : '角色已保存', 'ok');
        close();
        refreshAll('settings');
      } catch (e) { toast('保存失败：' + e.message, 'err'); save.disabled = false; }
    };
  }

  function openUserModal(userId) {
    if (!state.team) return;
    const user = userId ? (state.team.users || []).find(function (u) { return String(u.id) === String(userId); }) : null;
    const isNew = !user;
    const roles = state.team.roles || [];
    const catalog = state.team.catalog || (state.auth && state.auth.catalog) || [];
    const roleOf = function (rid) { return roles.find(function (r) { return String(r.id) === String(rid); }); };
    const curRoleId = user ? user.role_id : ((roleOf('viewer') && 'viewer') || (roles[0] && roles[0].id) || '');
    const roleOpts = roles.map(function (r) {
      return '<option value="' + esc(r.id) + '"' + (String(r.id) === String(curRoleId) ? ' selected' : '') + '>' + esc(r.name) + '</option>';
    }).join('');
    const curRole = roleOf(curRoleId);
    const initPerms = user ? (user.effective || (curRole && curRole.permissions) || {}) : ((curRole && curRole.permissions) || {});
    const customOn = !!(user && user.has_override);
    const host = $('#modalHost'); if (!host) return;
    host.innerHTML = '<div class="scrim" id="teamUserScrim"><div class="modal" style="max-width:720px">' +
      '<div class="modal-head"><span class="modal-title">' + (isNew ? '添加团队成员' : '编辑成员「' + esc(user.name || user.username) + '」') + '</span></div>' +
      '<div class="field-row"><div class="field"><label class="field-label" for="teamUserName">用户名</label><input class="input" id="teamUserName" maxlength="32" placeholder="登录用，如 alice" value="' + esc(user ? user.username : '') + '"></div>' +
      '<div class="field"><label class="field-label" for="teamUserDisplay">显示名称</label><input class="input" id="teamUserDisplay" maxlength="40" placeholder="如 张三" value="' + esc(user ? user.name : '') + '"></div></div>' +
      '<div class="field-row"><div class="field"><label class="field-label" for="teamUserPass">' + (isNew ? '密码（至少 4 位）' : '重置密码（留空则不修改）') + '</label><input class="input" id="teamUserPass" type="password" autocomplete="new-password" placeholder="' + (isNew ? '至少 4 位' : '留空则不修改') + '"></div>' +
      '<div class="field"><label class="field-label" for="teamUserRole">角色</label><select class="select" id="teamUserRole">' + roleOpts + '</select></div></div>' +
      '<div class="row" style="gap:18px;flex-wrap:wrap;margin:4px 0 8px">' +
      '<label class="perm-cell" style="justify-content:flex-start"><input type="checkbox" id="teamUserActive"' + (!user || user.active ? ' checked' : '') + '> 启用账号</label>' +
      '<label class="perm-cell" style="justify-content:flex-start"><input type="checkbox" id="teamUserCustom"' + (customOn ? ' checked' : '') + '> 自定义权限（覆盖角色默认）</label></div>' +
      '<div id="teamUserPermWrap" class="' + (customOn ? '' : 'hide') + '">' + permMatrixHtml(initPerms, catalog, false) + '</div>' +
      '<div class="hint">未勾选「自定义权限」时完全继承所选角色的权限矩阵；勾选后按下面勾选的范围覆盖角色。</div>' +
      '<div class="modal-foot"><button class="btn" id="teamUserCancel" type="button">取消</button>' +
      '<button class="btn btn-primary" id="teamUserSave" type="button">' + icon('save', 15) + ' 保存</button></div></div></div>';
    bindPermMatrix(host);
    const close = function () { const mh = $('#modalHost'); if (mh) mh.innerHTML = ''; };
    const scrim = $('#teamUserScrim'); if (scrim) scrim.onclick = function (e) { if (e.target && e.target.id === 'teamUserScrim') close(); };
    const cancel = $('#teamUserCancel'); if (cancel) cancel.onclick = close;
    const custom = $('#teamUserCustom');
    const wrap = $('#teamUserPermWrap');
    const roleSel = $('#teamUserRole');
    if (custom) custom.onchange = function () { if (wrap) { wrap.classList.toggle('hide', !custom.checked); } if (custom.checked && !(user && user.has_override)) { const r = roleOf(roleSel && roleSel.value); writePermMatrix(host, catalog, (r && r.permissions) || {}); } };
    if (roleSel) roleSel.onchange = function () { if (custom && !custom.checked) { const r = roleOf(roleSel.value); writePermMatrix(host, catalog, (r && r.permissions) || {}); } };
    const save = $('#teamUserSave');
    if (save) save.onclick = async function () {
      const username = (($('#teamUserName') && $('#teamUserName').value) || '').trim();
      const name = (($('#teamUserDisplay') && $('#teamUserDisplay').value) || '').trim();
      const password = ($('#teamUserPass') && $('#teamUserPass').value) || '';
      const roleId = (roleSel && roleSel.value) || '';
      const active = !!($('#teamUserActive') && $('#teamUserActive').checked);
      const useCustom = !!(custom && custom.checked);
      if (!username) { toast('请填写用户名', 'err'); return; }
      if (isNew && password.length < 4) { toast('密码至少 4 位', 'err'); return; }
      const body = { username: username, name: name, role_id: roleId, active: active, permissions_override: useCustom ? readPermMatrix(host, catalog) : null };
      if (isNew || password) body.password = password;
      save.disabled = true;
      try {
        if (isNew) await api('/api/team/users', { method: 'POST', body: body });
        else await api('/api/team/users/' + encodeURIComponent(user.id), { method: 'PUT', body: body });
        toast(isNew ? '成员已添加' : '成员已保存', 'ok');
        close();
        const self = !isNew && state.auth && state.auth.user && String(state.auth.user.id) === String(user.id);
        if (self) { try { location.reload(); } catch (e) { } } else refreshAll('settings');
      } catch (e) { toast('保存失败：' + e.message, 'err'); save.disabled = false; }
    };
  }

  function teamSettingsHtml() {
    if (!state.auth || !state.auth.permissions || !can('team', 'view')) return '';
    const me = state.auth;
    const editable = can('team', 'edit');
    const data = state.team;
    const catalog = (data && data.catalog) || me.catalog || [];
    const user = me.user || {};
    let h = '<div class="glass set-group" id="teamSection">' +
      '<div class="set-title">' + icon('users', 17) + '团队与权限</div>' +
      '<div class="set-desc">项目管理者可按角色或具体成员配置「查看」与「修改」范围：低权限成员登录后只能看到并修改被授权的模块，服务端会逐接口校验。</div>' +
      '<div class="team-identity"><div><div class="team-identity-name">' + esc(user.name || '本地管理者') +
      (me.builtin ? ' <span class="pill">本机免登录</span>' : '') + '</div>' +
      '<div class="muted" style="font-size:12px">' + (me.builtin ? '当前为本机管理者，拥有全部查看与修改权限。' : '账号 ' + esc(user.username || '') + ' · 角色「' + esc(user.role_name || '') + '」· ' + esc(permSummaryText(me.permissions, catalog))) + '</div></div>' +
      '<div class="row-wrap">' + (me.builtin ? '' : '<button class="btn btn-sm" id="btnTeamLogout" type="button">退出登录</button>') +
      '<button class="btn btn-sm" id="btnTeamLogin" type="button">' + (me.builtin ? '登录团队成员账号' : '切换账号') + '</button></div></div>';
    if (!editable) h += '<div class="hint">当前仅可查看团队配置；修改权限需要「团队与权限」修改权。</div>';
    if (state.teamError) h += '<div class="fb-error">团队信息加载失败：' + esc(state.teamError) + '</div>';
    if (!data) { h += '<div class="empty">正在加载团队配置…</div></div>'; return h; }
    h += '<div class="team-block"><div class="row" style="justify-content:space-between;gap:12px;flex-wrap:wrap">' +
      '<div><div class="team-block-title">局域网访问要求成员登录</div><div class="muted" style="font-size:12px">开启后，非本机访问必须使用团队成员账号登录，不能只凭局域网口令获得管理者权限。</div></div>' +
      '<button class="btn btn-sm' + (data.requireLogin ? ' btn-primary' : '') + '" id="btnTeamRequireLogin" type="button"' + (editable ? '' : ' disabled') + '>' + (data.requireLogin ? '已开启' : '未开启') + '</button></div></div>';
    h += '<div class="team-block"><div class="row" style="justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">' +
      '<div class="team-block-title">角色（' + (data.roles || []).length + '）</div>' +
      (editable ? '<button class="btn btn-primary btn-sm" id="btnTeamRoleNew" type="button">' + icon('plus', 14) + ' 新建角色</button>' : '') + '</div>';
    (data.roles || []).forEach(function (role) {
      const summary = permSummaryText(role.permissions, catalog);
      h += '<div class="team-role-card"><div class="team-role-head"><div><b>' + esc(role.name) + '</b>' +
        (role.builtin ? ' <span class="pill">内置</span>' : '') +
        ' <span class="muted" style="font-size:12px">· ' + role.user_count + ' 名成员</span>' +
        '<div class="muted" style="font-size:12px;margin-top:2px">' + esc(role.description || '') + '</div></div>' +
        (editable && role.id !== 'admin' ? '<div class="row" style="gap:6px"><button class="btn btn-sm" data-team-role-edit="' + esc(role.id) + '" type="button">编辑权限</button>' +
        (role.builtin ? '' : '<button class="btn btn-sm btn-danger" data-team-role-del="' + esc(role.id) + '" type="button">删除</button>') + '</div>' : '') +
        '</div><div class="team-perm-summary">' + esc(summary) + '</div></div>';
    });
    h += '</div>';
    h += '<div class="team-block"><div class="row" style="justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">' +
      '<div class="team-block-title">成员（' + (data.users || []).length + '）</div>' +
      (editable ? '<button class="btn btn-primary btn-sm" id="btnTeamUserNew" type="button">' + icon('plus', 14) + ' 添加成员</button>' : '') + '</div>';
    if (!(data.users || []).length) {
      h += '<div class="empty">还没有团队成员账号。点击「添加成员」创建用户名 / 密码并分配角色。</div>';
    } else {
      h += '<div class="team-user-list">';
      data.users.forEach(function (u) {
        h += '<div class="team-user-row"><div><b>' + esc(u.name) + '</b> <span class="muted">@' + esc(u.username) + '</span> ' +
          '<span class="pill">' + esc(u.role_name || u.role_id) + '</span>' +
          (u.has_override ? ' <span class="pill pill-accent">自定义权限</span>' : '') +
          (u.active ? '' : ' <span class="pill pill-danger">已停用</span>') +
          '<div class="muted" style="font-size:11.5px;margin-top:3px">' + esc(permSummaryText(u.effective, catalog)) + '</div></div>' +
          (editable ? '<div class="row" style="gap:6px"><button class="btn btn-sm" data-team-user-edit="' + esc(u.id) + '" type="button">编辑</button>' +
          '<button class="btn btn-sm btn-danger" data-team-user-del="' + esc(u.id) + '" type="button">删除</button></div>' : '') + '</div>';
      });
      h += '</div>';
    }
    h += '</div></div>';
    return h;
  }

  // ---------------- 工具 ----------------
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));

  function esc(s) {
    if (s === null || s === undefined) return '';
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function num(v) { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; }
  // ---------------- 界面语言（中文 / English；默认跟随系统） ----------------
  // settings.ui_lang: 'auto'（默认，跟随系统）| 'zh' | 'en'。
  // 英文词典与语言解析在 i18n-en.js（window.PM_I18N_EN / window.PM_I18N）。
  // 采用「渲染后按文本节点翻译」：不侵入既有渲染函数，也覆盖 innerHTML、toast、弹窗等动态路径。
  const I18N = (typeof window !== 'undefined' && window.PM_I18N) || null;
  const I18N_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  let i18nObserver = null;

  function uiLangSetting(v) { return (v === 'zh' || v === 'en') ? v : 'auto'; }
  function resolveUiLang(v) {
    return I18N ? I18N.resolveLang(uiLangSetting(v)) : 'zh';
  }
  function tr(text) {
    return (state.lang === 'en' && I18N) ? I18N.translate(text) : text;
  }
  function localizeElAttrs(el) {
    if (state.lang !== 'en' || !el || el.nodeType !== 1) return;
    for (let i = 0; i < I18N_ATTRS.length; i++) {
      const a = I18N_ATTRS[i];
      const v = el.getAttribute(a);
      if (v && /[\u4e00-\u9fff]/.test(v)) {
        const nv = tr(v);
        if (nv !== v) el.setAttribute(a, nv);
      }
    }
  }
  function i18nSkipped(node) {
    try {
      const el = node.nodeType === 1 ? node : (node.parentElement || null);
      return !!(el && el.closest && el.closest('[data-i18n-skip]'));
    } catch (e) { return false; }
  }
  function localizeNode(node) {
    if (state.lang !== 'en' || !node) return;
    if (i18nSkipped(node)) return;
    if (node.nodeType === 3) {
      if (/[\u4e00-\u9fff]/.test(node.nodeValue || '')) {
        const nv = tr(node.nodeValue);
        if (nv !== node.nodeValue) node.nodeValue = nv;
      }
      return;
    }
    if (node.nodeType !== 1) return;
    localizeElAttrs(node);
    const kids = node.childNodes || [];
    for (let i = 0; i < kids.length; i++) localizeNode(kids[i]);
  }
  function installI18nObserver() {
    if (i18nObserver || typeof MutationObserver === 'undefined' || typeof document === 'undefined' || !document.body) return;
    i18nObserver = new MutationObserver(function (recs) {
      if (state.lang !== 'en') return;
      for (let i = 0; i < recs.length; i++) {
        const r = recs[i];
        if (r.type === 'attributes') localizeElAttrs(r.target);
        else if (r.type === 'characterData') localizeNode(r.target);
        else if (r.type === 'childList') {
          const nodes = r.addedNodes || [];
          for (let j = 0; j < nodes.length; j++) localizeNode(nodes[j]);
        }
      }
      applyEnglishBrandLockup();
    });
    i18nObserver.observe(document.body, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: I18N_ATTRS
    });
  }
  /** 把当前 DOM 的界面文案翻成英文（切换语言后重载页面时也会走到这里） */
  function applyUiLang() {
    const en = state.lang === 'en';
    try { document.documentElement.setAttribute('lang', en ? 'en' : 'zh-CN'); } catch (e) { }
    // 嵌在 DSH 抽屉里时，把生效语言告诉外层插件：抽屉顶栏按钮提示 / 文案随之切换。
    try {
      if (window.top !== window) window.top.postMessage({ source: DSH_BRIDGE_SOURCE, type: 'pm:ui-lang', lang: state.lang }, '*');
    } catch (e) { }
    if (!en) return;
    if (document.title && /[\u4e00-\u9fff]/.test(document.title)) document.title = tr(document.title);
    localizeNode(document.body);
    installI18nObserver();
    applyEnglishBrandLockup();
  }

  /**
   * 英文版品牌锁定：品牌手册「英文版则相反」—— 主字标 Projennial，副字标宽字距「年轮」。
   * 中文的「年轮」翻成 Projennial 后，会和旁边原生的 PROJENNIAL 重复
   * （= 切到英文后左上角图标内容重复），所以在这里换成英文版 lockup，并跳过翻译。
   */
  function applyEnglishBrandLockup() {
    if (state.lang !== 'en' || typeof document === 'undefined') return;
    const pairs = [
      ['.brand .brand-name', '.brand .brand-en', '年轮'],
      ['.brand-about-cn', '.brand-about-en', '年轮 · PROJECT + PERENNIAL']
    ];
    for (let i = 0; i < pairs.length; i++) {
      const main = document.querySelector(pairs[i][0]);
      const sub = document.querySelector(pairs[i][1]);
      if (main && main.textContent !== 'Projennial') main.textContent = 'Projennial';
      if (sub && sub.textContent !== pairs[i][2]) {
        sub.setAttribute('data-i18n-skip', '1');
        sub.setAttribute('lang', 'zh-CN');
        sub.textContent = pairs[i][2];
      }
    }
  }

  function nfmt(n) { return (n || 0).toLocaleString(state.lang === 'en' ? 'en-US' : 'zh-CN'); }
  function fmtDate(d) { if (!d) return ''; const x = new Date(String(d).replace(/-/g, '/')); if (isNaN(x)) return String(d); const p = n => String(n).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`; }
  function todayStr() { return fmtDate(new Date()); }
  function relTime(s) {
    if (!s) return '';
    const d = new Date(String(s).replace(/-/g, '/'));
    if (isNaN(d)) return '';
    const diff = Date.now() - d.getTime();
    if (diff < 60000) return '刚刚';
    const min = Math.floor(diff / 60000);
    if (min < 60) return min + ' 分钟前';
    const hr = Math.floor(min / 60);
    if (hr < 24) return hr + ' 小时前';
    const day = Math.floor(hr / 24);
    if (day < 30) return day + ' 天前';
    const mo = Math.floor(day / 30);
    if (mo < 12) return mo + ' 个月前';
    return Math.floor(mo / 12) + ' 年前';
  }
  function daysDiff(a, b) {
    const da = new Date(String(a).replace(/-/g, '/')), db = new Date(String(b).replace(/-/g, '/'));
    if (isNaN(da) || isNaN(db)) return null;
    da.setHours(0, 0, 0, 0); db.setHours(0, 0, 0, 0);
    return Math.round((da - db) / 86400000);
  }

  // ---------------- API ----------------
  async function api(path, options, _retried) {
    const opts = options || {};
    try {
      const res = await fetch(path, {
        method: opts.method || 'GET',
        headers: opts.body ? { 'Content-Type': 'application/json' } : {},
        body: opts.body ? JSON.stringify(opts.body) : undefined
      });
      const j = await res.json().catch(() => ({ ok: false, error: '响应解析失败' }));
      // 局域网口令校验：输一次拿到 cookie 后自动重试
      if (res.status === 401 && j.needToken) {
        const passed = await requestLanToken();
        if (passed) return api(path, options);
        throw new Error('需要局域网访问口令');
      }
      // 团队成员登录（服务端要求登录 / 会话已失效）：弹登录框，成功后自动重试本次请求
      if (res.status === 401 && j.needLogin) {
        if (_retried) throw new Error(j.error || '请登录团队成员账号');
        const passed = await requestLogin(j.error || '请登录团队成员账号');
        if (passed) return api(path, options, true);
        throw new Error(j.error || '请登录团队成员账号');
      }
      if (!j.ok) throw new Error(j.error || ('HTTP ' + res.status));
      setOnline(true);
      return j.data;
    } catch (e) {
      if (String(e.message).includes('Failed to fetch') || String(e.message).includes('NetworkError')) setOnline(false);
      throw e;
    }
  }

  // ---------------- DSH 任务窗口桥（内嵌年轮 ↔ 原 DSH 窗口） ----------------
  // 内嵌 PM 跑在独立源上；DSH 插件的客户端半侧在原 DSH 窗口里监听消息，并用它的
  // uiWorkspace / workspaces / sessions 定位工作区、创建/唤醒会话、切换并提交提示词。
  // 只有 PM 被嵌进 DSH 窗口的 /pm/ 抽屉时（两层 iframe）才能用：此时 window.top !== window.parent。
  // 跨窗口消息协议标识沿用历史值，保证桌面版 / 已安装插件之间的兼容性（不对用户展示）
  const DSH_BRIDGE_SOURCE = 'projectmonitor';
  const dshPending = new Map();
  let dshSeq = 0;
  let dshStatusTimer = null;
  function stopDshStatusPolling() { if (dshStatusTimer) { clearInterval(dshStatusTimer); dshStatusTimer = null; } }
  function dshBridgeNested() {
    try { return window.top !== window.parent && window.top !== window; } catch (e) { return false; }
  }
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.source !== DSH_BRIDGE_SOURCE) return;
    // DSH 抽屉顶栏的「反馈」按钮：切到反馈视图并聚焦输入框
    if (d.type === 'pm:open-feedback' && e.source === window.top) {
      state.feedback.autofocus = true;
      switchView('feedback');
      return;
    }
    if (!d.requestId) return;
    if (e.source !== window.top) return; // 回包只来自原 DSH 窗口
    const p = dshPending.get(d.requestId);
    if (!p || d.type !== p.replyType) return;
    clearTimeout(p.timer);
    dshPending.delete(d.requestId);
    p.resolve(d);
  });
  /** 向原 DSH 窗口发一条桥请求并等回包；不在 DSH 抽屉里 / 超时会 reject。 */
  function dshBridgeRequest(type, payload, replyType, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (!dshBridgeNested() || !window.top || typeof window.top.postMessage !== 'function') {
        reject(new Error('请从 DSH 窗口右侧的 Projennial · 年轮抽屉中点击「执行」（当前页面不是从 DSH 内嵌打开的）'));
        return;
      }
      const requestId = 'pm-' + Date.now().toString(36) + '-' + (++dshSeq);
      const timer = setTimeout(() => {
        dshPending.delete(requestId);
        reject(new Error('等待 DSH 窗口响应超时：请确认 DSH 插件已加载，并从侧栏 Projennial · 年轮抽屉中操作'));
      }, timeoutMs || 30000);
      dshPending.set(requestId, { resolve, timer, replyType: replyType || (type + '-result') });
      try {
        window.top.postMessage(Object.assign({ source: DSH_BRIDGE_SOURCE, type, requestId }, payload || {}), '*');
      } catch (e) {
        clearTimeout(timer); dshPending.delete(requestId);
        reject(new Error('无法向 DSH 窗口发送请求：' + (e && e.message ? e.message : e)));
      }
    });
  }
  function dshNowStr() {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  /** 局域网访问口令：弹窗输入 → POST /api/lan-login → 服务端下发 HttpOnly cookie */
  let lanTokenPromise = null;
  function requestLanToken() {
    if (lanTokenPromise) return lanTokenPromise;
    lanTokenPromise = (async () => {
      const t = window.prompt('本机以局域网模式运行，请输入访问口令\n（在服务启动日志中查看，或读取 config.local.json 的 lanToken）');
      if (!t) return false;
      try {
        const res = await fetch('/api/lan-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: String(t).trim().toUpperCase() })
        });
        const j = await res.json().catch(() => ({ ok: false }));
        if (j.ok) { toast('口令已通过', 'ok'); return true; }
        toast('口令不正确', 'err');
      } catch (e) { toast('校验失败：' + e.message, 'err'); }
      return false;
    })().then((v) => { lanTokenPromise = null; return v; }, (e) => { lanTokenPromise = null; throw e; });
    return lanTokenPromise;
  }
  function setOnline(v) {
    state.online = v;
    const dot = $('#svcDot'), txt = $('#svcText');
    if (!dot || !txt) return;
    dot.style.background = v ? 'var(--ok)' : 'var(--danger)';
    txt.textContent = v ? '已连接' : '服务未启动';
  }

  // ---------------- 左下角版本号与更新提示 ----------------
  const UPDATE_DOWNLOAD_URL = 'https://dl.davenger.cloud/projennial/';
  function versionTooltip(v) {
    return state.lang === 'en' ? ('Current version ' + v) : ('当前版本 ' + v);
  }
  function updateTooltip(latest) {
    if (state.lang === 'en') {
      return latest ? ('New version v' + latest + ' available — open the download page')
        : 'New version available — open the download page';
    }
    return latest ? ('发现新版本 v' + latest + ' 可更新，点击前往下载页') : '发现新版本可更新，点击前往下载页';
  }
  function renderSidebarVersion(version) {
    const v = String(version || '').trim();
    if (!v) return;
    state.update.current = v;
    const num = $('#sidebarVersionNum');
    const box = $('#sidebarVersion');
    if (num) num.textContent = v;
    if (box) box.setAttribute('title', versionTooltip(v));
  }
  function renderUpdateArrow(info) {
    if (info) {
      state.update.current = String(info.current || state.update.current || '');
      state.update.latest = String(info.latest || '');
      state.update.available = !!info.available;
      state.update.downloadUrl = String(info.downloadUrl || UPDATE_DOWNLOAD_URL);
      if (state.update.current) renderSidebarVersion(state.update.current);
    } else {
      state.update.available = false;
    }
    const arrow = $('#updateArrow');
    if (!arrow) return;
    const on = !!state.update.available;
    arrow.classList.toggle('hide', !on);
    if (on) {
      const tip = updateTooltip(state.update.latest);
      arrow.setAttribute('title', tip);
      arrow.setAttribute('aria-label', tip);
      arrow.setAttribute('href', state.update.downloadUrl || UPDATE_DOWNLOAD_URL);
      arrow.setAttribute('data-latest', state.update.latest);
    } else {
      arrow.removeAttribute('data-latest');
    }
  }
  async function refreshUpdateInfo() {
    try {
      renderUpdateArrow(await api('/api/update'));
    } catch (e) {
      // 网络失败 / 旧服务没有该接口：保持不显示箭头，不影响版本号与其它界面
      renderUpdateArrow(null);
    }
  }

  // ---------------- Toast ----------------
  function toast(msg, type) {
    const host = $('#toastHost');
    if (!host) return;
    const el = document.createElement('div');
    el.className = 'toast toast-' + (type || 'info');
    const icon = type === 'ok'
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--ok)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>'
      : type === 'err'
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--danger)" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.01"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--info)" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.01"/></svg>';
    el.innerHTML = icon + '<span>' + esc(msg) + '</span>';
    host.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .25s, transform .25s';
      el.style.opacity = '0'; el.style.transform = 'translateX(24px)';
      setTimeout(() => el.remove(), 260);
    }, 2800);
  }

  /**
   * 把文本写入系统剪贴板，返回是否成功。
   * 优先用 Clipboard API；局域网 http 或跨源 iframe 中被禁用时，
   * 退回隐藏 textarea + execCommand('copy')（两者都必须在用户点击的调用栈里发起）。
   */
  async function copyText(text) {
    const value = String(text === null || text === undefined ? '' : text);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try { await navigator.clipboard.writeText(value); return true; } catch (e) { /* 继续走降级 */ }
    }
    const prev = document.activeElement;
    let ta = null;
    try {
      ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:-9999px;width:1px;height:1px;opacity:0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, value.length);
      return document.execCommand('copy');
    } catch (e) {
      return false;
    } finally {
      if (ta && ta.parentNode) ta.parentNode.removeChild(ta);
      if (prev && typeof prev.focus === 'function') prev.focus();
    }
  }

  // ---------------- SVG 图表 ----------------
  function healthRing(score, label) {
    const s = Math.max(0, Math.min(100, num(score)));
    const r = 16, c = 2 * Math.PI * r;
    const off = c * (1 - s / 100);
    const color = s >= 80 ? 'var(--ok)' : s >= 60 ? 'var(--info)' : s >= 40 ? 'var(--warn)' : 'var(--danger)';
    return '<div class="health-ring" title="' + esc(label || '') + ' 健康度 ' + s + '">' +
      '<svg width="40" height="40" viewBox="0 0 40 40">' +
      '<circle cx="20" cy="20" r="' + r + '" fill="none" stroke="var(--glass-brd)" stroke-width="3.5"/>' +
      '<circle cx="20" cy="20" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="3.5" stroke-linecap="round" ' +
      'stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '" transform="rotate(-90 20 20)"/>' +
      '</svg><span style="color:' + color + '">' + s + '</span></div>';
  }

  function barChart(data, opt) {
    const o = opt || {};
    const w = o.width || 640, h = o.height || 150;
    if (!data || !data.length) return '<div class="empty" style="padding:20px">暂无数据</div>';
    const padL = 30, padB = 24, padT = 10;
    const innerW = w - padL - 8, innerH = h - padB - padT;
    const max = Math.max.apply(null, data.map(d => d.count).concat([1]));
    const bw = innerW / data.length;
    let bars = '', labels = '';
    data.forEach((d, i) => {
      const bh = Math.max(2, (d.count / max) * innerH);
      const x = padL + i * bw + bw * 0.18;
      const bwid = bw * 0.64;
      const y = padT + innerH - bh;
      bars += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bwid.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="3" fill="url(#barGrad)">' +
        '<title>' + esc(d.label) + '：' + d.count + ' 次</title></rect>';
      if (d.count > 0) {
        bars += '<text x="' + (x + bwid / 2).toFixed(1) + '" y="' + (y - 4).toFixed(1) + '" font-size="9.5" fill="var(--text-3)" text-anchor="middle">' + d.count + '</text>';
      }
      const step = Math.ceil(data.length / 8);
      if (i % step === 0) {
        labels += '<text x="' + (x + bwid / 2).toFixed(1) + '" y="' + (h - 7) + '" font-size="9.5" fill="var(--text-3)" text-anchor="middle">' + esc(d.label) + '</text>';
      }
    });
    return '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" height="' + h + '" preserveAspectRatio="none" style="display:block">' +
      '<defs><linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="var(--accent)"/><stop offset="100%" stop-color="var(--accent-2)"/>' +
      '</linearGradient></defs>' +
      '<line x1="' + padL + '" y1="' + (padT + innerH) + '" x2="' + w + '" y2="' + (padT + innerH) + '" stroke="var(--glass-brd)" stroke-width="1"/>' +
      '<text x="4" y="' + (padT + 9) + '" font-size="9.5" fill="var(--text-3)">' + max + '</text>' +
      '<text x="4" y="' + (padT + innerH) + '" font-size="9.5" fill="var(--text-3)">0</text>' +
      bars + labels + '</svg>';
  }

  function icon(name, size) {
    const s = size || 18;
    const P = '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';
    const M = {
      scan: '<path d="M3 12a9 9 0 0 1 15.5-6.2M21 12a9 9 0 0 1-15.5 6.2"/><path d="M18.5 2.5v4h-4M5.5 21.5v-4h4"/>',
      edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
      trash: '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
      copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
      play: '<path d="M6 4l14 8-14 8V4z"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
      bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/>',
      folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>',
      commit: '<circle cx="12" cy="12" r="3.5"/><path d="M3 12h5.5M15.5 12H21"/>',
      check: '<path d="M20 6L9 17l-5-5"/>',
      close: '<path d="M18 6L6 18M6 6l12 12"/>',
      download: '<path d="M12 3v12M7 11l5 5 5-5"/><path d="M4 20h16"/>',
      upload: '<path d="M12 21V9M7 13l5-5 5 5"/><path d="M4 4h16"/>',
      target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.4"/>',
      grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
      list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1.3 1.3L7.5 5"/><path d="M4 12l1.3 1.3L7.5 11"/><path d="M4 18l1.3 1.3L7.5 17"/>',
      refresh: '<path d="M3 12a9 9 0 0 1 15.5-6.2M21 12a9 9 0 0 1-15.5 6.2"/><path d="M18.5 2.5v4h-4M5.5 21.5v-4h4"/>',
      alert: '<path d="M12 3l9.5 16.5H2.5L12 3z"/><path d="M12 9v4M12 16.5v.01"/>',
      code: '<path d="M8 6l-5 6 5 6M16 6l5 6-5 6"/>',
      chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M10 2v4M14 2v4M10 18v4M14 18v4M2 10h4M2 14h4M18 10h4M18 14h4"/>',
      wand: '<path d="M15 4V2M15 22v-2M4 15h2M22 15h-2M6.3 6.3l1.4 1.4M18.7 18.7l-1.4-1.4M6.3 17.7l1.4-1.4M18.7 7.3l-1.4-1.4"/><path d="M15 9l-6 6"/>',
      save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
      filter: '<path d="M3 4h18l-7 8v7l-4-2v-5L3 4z"/>',
      up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
      down: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
      flag: '<path d="M6 21V4"/><path d="M6 4h12.5l-2.6 3.5L18.5 11H6"/>',
      gauge: '<path d="M4 15a8 8 0 0 1 16 0"/><path d="M12 15l3.5-3.5"/><circle cx="12" cy="15" r="1.5"/>',
      globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.8 3.8 5.8 3.8 9S14.5 18.2 12 21c-2.5-2.8-3.8-5.8-3.8-9S9.5 5.8 12 3z"/>',
      cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
      brain: '<path d="M9 4.5a3 3 0 0 0-3 3V9a3 3 0 0 0-1 5.4V16a3 3 0 0 0 3 3h1V4.5H9z"/><path d="M15 4.5a3 3 0 0 1 3 3V9a3 3 0 0 1 1 5.4V16a3 3 0 0 1-3 3h-1V4.5h0z"/><path d="M12 4.5v15"/>',
      bulb: '<path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.4 1 1.1 1 1.8V17h6v-.5c0-.7.4-1.4 1-1.8A7 7 0 0 0 12 2z"/>',
      feedback: '<path d="M21 12a8 8 0 0 1-8 8H8l-4 3V12a8 8 0 0 1 16 0z"/><path d="M8.5 10h8M8.5 14h5"/>',
      users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
      work: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18"/><path d="M10 12v2h4v-2"/>',
      archive: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9"/><path d="M10 13h4"/>',
      layers: '<path d="M12 2l9 5-9 5-9-5 9-5z"/><path d="M3 12l9 5 9-5M3 17l9 5 9-5"/>',
      star: '<path d="M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8 6.2 20.9l1.1-6.5L2.6 9.8l6.5-.9z"/>'
      ,chat: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H8l-4 3V11.5A8.5 8.5 0 0 1 12.5 3h0A8.5 8.5 0 0 1 21 11.5z"/><path d="M9.8 10.5a2.3 2.3 0 1 1 3.4 2.1c-.8.4-1.2 1-1.2 1.9"/><path d="M12 17.3v.01"/>'
      ,shield: '<path d="M12 3l8 3v5.5c0 4.6-3.2 8.2-8 9.5-4.8-1.3-8-4.9-8-9.5V6l8-3z"/><path d="M12 8v4.5M12 15.8v.01"/>'
    };
    return P + (M[name] || '') + '</svg>';
  }

  /**
   * Projennial · 年轮品牌标记：一枚由年轮长成的字母 p。
   * 几何取自 brand/projennial/BRAND-BOOK.md 的标识规范，与 web/icon.svg、桌面图标同源。
   * 小尺寸下由 favicon.ico 的加粗简化版承担；界面内用原比例矢量。
   */
  function brandMarkSvg(size) {
    const s = size || 48;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 512 512" aria-hidden="true" focusable="false">' +
      '<defs><radialGradient id="pmBrandBg" cx="26%" cy="18%" r="105%">' +
      '<stop offset="0" stop-color="#184A3C"/><stop offset="0.58" stop-color="#123C32"/><stop offset="1" stop-color="#0E2A24"/>' +
      '</radialGradient></defs>' +
      '<rect width="512" height="512" rx="116" fill="url(#pmBrandBg)"/>' +
      '<g fill="none">' +
      '<circle cx="264.4" cy="249" r="128.3" stroke="#F4ECD8" stroke-width="23.5"/>' +
      '<circle cx="264.4" cy="249" r="83.3" stroke="#A9C685" stroke-width="19.7"/>' +
      '<circle cx="264.4" cy="249" r="44.9" stroke="#D9A953" stroke-width="16.5"/>' +
      '</g>' +
      '<circle cx="264.4" cy="249" r="16.5" fill="#F4ECD8"/>' +
      '<path d="M128.5 122V398" fill="none" stroke="#F4ECD8" stroke-width="41" stroke-linecap="round"/>' +
      '</svg>';
  }

  function emptyState(text, btnHtml) {
    return '<div class="empty">' +
      '<svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9h18M8 14h8"/></svg>' +
      '<div class="empty-text">' + esc(text) + '</div>' + (btnHtml || '') + '</div>';
  }

  // ---------------- 统一刷新入口（唯一调度点）----------------
  // 每个视图一个「请求序号」，用来丢弃过期响应。
  // 为什么需要：refreshAll 全文件 40 处调用，输入防抖 / 连点筛选 / 切视图都会让它
  // 并发在途。没有序号时按「谁后回谁生效」——慢的旧请求会拿旧筛选结果覆盖新结果；
  // 更糟的是过期请求**失败**时，catch 会把「数据加载失败」卡片盖进当前视图，
  // 把已经渲染成功的内容冲掉。序号规则：进入时自增；await 回来若序号已变，
  // 说明同一视图又发起过新一轮刷新，本条响应作废（不写 state、不渲染、不报错）。
  const refreshSeq = {};
  async function refreshAll(view) {
    const v = view || state.view;
    const seq = (refreshSeq[v] = (refreshSeq[v] || 0) + 1);
    const stale = () => refreshSeq[v] !== seq;
    if (!viewAllowed(v)) {
      state.loading = false;
      renderPermissionDenied(v);
      return;
    }
    state.loading = true;
    try {
      if (v === 'dashboard') {
        const d = await api('/api/dashboard');
        if (stale()) return;
        state.dashboard = d;
        state.projects = d.projects || [];
        renderDashboard();
      } else if (v === 'work') {
        const d = await api('/api/my-work');
        if (stale()) return;
        state.work.data = d;
        state.teams = d.teams || [];
        // 同步项目与待办任务，供「打开任务」抽屉与任务/下一步编辑弹窗复用
        const allProjects = [];
        const allTasks = [];
        (d.groups || []).forEach(g => {
          (g.projects || []).forEach(p => {
            allProjects.push(p);
            (p.pending_tasks || []).forEach(t => allTasks.push(t));
          });
        });
        state.projects = allProjects;
        state.tasks = allTasks;
        renderWork();
      } else if (v === 'projects') {
        const [p, t, g] = await Promise.all([
          api('/api/projects'),
          api('/api/teams').catch(() => []),
          api('/api/groups').catch(() => [])
        ]);
        if (stale()) return;
        state.projects = Array.isArray(p) ? p : [];
        if (Array.isArray(t)) state.teams = t;
        state.groups = Array.isArray(g) ? g : [];
        renderProjects();
      } else if (v === 'commits') {
        const qs = buildCommitQuery();
        const [c, s, p] = await Promise.all([
          api('/api/commits?' + qs),
          api('/api/commits/stats'),
          api('/api/projects')
        ]);
        if (stale()) return;
        state.commits = c; state.commitStats = s; state.projects = p;
        renderCommits();
      } else if (v === 'tasks') {
        const [t, p] = await Promise.all([api('/api/tasks'), api('/api/projects')]);
        if (stale()) return;
        state.tasks = t; state.projects = p;
        renderTasks();
      } else if (v === 'inspiration') {
        const [p, t, n, ins] = await Promise.all([
          api('/api/projects'), api('/api/tasks'), api('/api/notes'), api('/api/inspirations?limit=200')
        ]);
        state.projects = p; state.tasks = t;
        state.inspiration.notes = n || [];
        state.inspiration.records = (ins && ins.records) || [];
        state.inspiration.ai = (ins && ins.ai) || null;
        if (!state.inspiration.projectId || !p.some(x => x.id === state.inspiration.projectId)) {
          state.inspiration.projectId = resolveHotProject(p) || (p.length ? p[0].id : '');
        }
        renderInspiration();
      } else if (v === 'gantt') {
        const p = await api('/api/projects');
        if (stale()) return;
        state.projects = p;
        const gs = state.gantt;
        if (!gs.projectId || !p.some(x => x.id === gs.projectId)) {
          gs.projectId = resolveHotProject(p) || (p.length ? p[0].id : '');
          gs.taskForm = null;
          gs.openMeetingId = '';
        }
        if (gs.projectId) {
          const [g, m, plan] = await Promise.all([
            api('/api/gantt?project_id=' + encodeURIComponent(gs.projectId)),
            api('/api/meetings?project_id=' + encodeURIComponent(gs.projectId) + '&limit=100'),
            api('/api/gantt-items?project_id=' + encodeURIComponent(gs.projectId)).catch(() => null)
          ]);
          if (stale()) return;
          gs.tasks = (g && g.tasks) || [];
          gs.changes = (g && g.changes) || [];
          gs.meetings = (m && m.records) || [];
          gs.ai = (m && m.ai) || null;
          gs.plan = plan || { tasks: [], items: [], milestones: [], issues: [] };
        } else {
          gs.tasks = []; gs.changes = []; gs.meetings = []; gs.ai = null;
          gs.plan = { tasks: [], items: [], milestones: [], issues: [] };
        }
        if (!gs.meetingDraft || gs.meetingDraft.projectId !== gs.projectId) {
          gs.meetingDraft = newMeetingDraft(gs.projectId);
          saveMeetingDraft();
        }
        if (!gs.meetingDraft.date) gs.meetingDraft.date = todayStr();
        renderGantt();
      } else if (v === 'queue') {
        const p = await api('/api/projects');
        if (stale()) return;
        state.projects = p;
        if (!state.queueProject || !p.find(x => x.id === state.queueProject)) {
          state.queueProject = resolveHotProject(p) || (p.length ? p[0].id : '');
          state.queueOverview = '';
        }
        const q = state.queueProject
          ? await api('/api/queue?project_id=' + encodeURIComponent(state.queueProject))
          : [];
        if (stale()) return;
        state.queue = q;
        renderQueue();
      } else if (v === 'architecture') {
        const p = await api('/api/projects');
        if (stale()) return;
        state.projects = p;
        if (!state.architecture.projectId || !p.some(x => x.id === state.architecture.projectId)) {
          state.architecture.projectId = resolveHotProject(p) || (p.length ? p[0].id : '');
        }
        if (state.architecture.projectId) {
          const a = await api('/api/projects/' + state.architecture.projectId + '/architecture');
          if (stale()) return;
          state.architecture.record = a.record;
          state.architecture.mdPreview = a.mdPreview;
        }
        renderArchitecture();
      } else if (v === 'analysis') {
        const p = await api('/api/projects');
        if (stale()) return;
        state.projects = p;
        if (!state.analysis.projectId || !p.some(x => x.id === state.analysis.projectId)) {
          state.analysis.projectId = resolveHotProject(p) || (p.length ? p[0].id : '');
        }
        if (state.analysis.projectId) {
          const a = await api('/api/projects/' + state.analysis.projectId + '/analysis');
          if (stale()) return;
          state.analysis.record = a.record;
          state.analysis.ctxPreview = a.ctxPreview;
        }
        renderAnalysis();
      } else if (v === 'rules') {
        const [r, b] = await Promise.all([api('/api/rules'), api('/api/rules/backups')]);
        if (stale()) return;
        state.rules = r; state.ruleBackups = b;
        renderRules();
      } else if (v === 'memory') {
        const [m, lib, proj] = await Promise.all([
          api('/api/memory/overview'),
          api('/api/memory/library').catch(() => ({ items: [], stats: null, targets: { types: [], labels: {} } })),
          api('/api/memory/projects').catch(() => ({ items: [], tools: [], targets: { types: [], labels: {} } }))
        ]);
        if (stale()) return;
        state.memory.data = m;
        state.memory.library = lib || { items: [], stats: null, targets: { types: [], labels: {} } };
        state.memory.projects = proj || { items: [], tools: [], targets: { types: [], labels: {} } };
        renderMemory();
      } else if (v === 'consult') {
        // 项目状态咨询：只需项目列表（回答数据由 POST /api/consult 读取真实表）
        const cp = await api('/api/projects');
        if (stale()) return;
        state.projects = cp;
        if (!state.consult.projectId || !cp.some(x => String(x.id) === String(state.consult.projectId))) {
          state.consult.projectId = resolveHotProject(cp) || (cp.length ? cp[0].id : '');
        }
        renderConsult();
      } else if (v === 'feedback') {
        const f = await api('/api/feedback');
        if (stale()) return;
        state.feedback.items = (f && f.items) || [];
        state.feedback.total = num(f && f.total);
        renderFeedback();
      } else if (v === 'settings') {
        const hasAuth = !!(state.auth && state.auth.permissions);
        const canSettings = !hasAuth || can('settings', 'view');
        const canTeam = !hasAuth || can('team', 'view');
        const teamP = (hasAuth && canTeam)
          ? api('/api/team').then(function (d) { return { data: d }; }).catch(function (e) { return { error: e.message }; })
          : Promise.resolve(null);
        const baseP = canSettings
          ? Promise.all([api('/api/settings'), api('/api/night/runs')])
          : Promise.resolve([state.settings || {}, state.nightRuns || []]);
        const [sn, tm] = await Promise.all([baseP, teamP]);
        const s = sn[0], n = sn[1];
        if (stale()) return;
        state.settings = s; state.nightRuns = n;
        if (tm) {
          if (tm.error) { state.team = null; state.teamError = tm.error; }
          else { state.team = tm.data || null; state.teamError = ''; }
        } else { state.team = null; state.teamError = ''; }
        renderSettings();
      } else if (v === 'peer') {
        // 协作视图：status + inbox 并发（allSettled 让单接口失败不影响另一个）；
        // 503/403/网络错误都在视图内渲染错误卡，不落进下面的通用 catch（避免白屏式覆盖）。
        const p = state.peer;
        const [stR, inR] = await Promise.allSettled([
          api('/api/peer/status'),
          api('/api/peer/inbox?limit=50')
        ]);
        if (stale()) return;
        if (stR.status === 'fulfilled' && stR.value) {
          p.status = stR.value;
          p.error = '';
        } else {
          p.status = null;
          p.error = stR.status === 'rejected'
            ? String((stR.reason && stR.reason.message) || stR.reason || '未知错误')
            : '协作状态为空（后端 peer 模块可能未初始化）';
        }
        if (inR.status === 'fulfilled' && inR.value && Array.isArray(inR.value.messages)) {
          p.inbox = inR.value;
          p.inboxError = '';
        } else {
          p.inboxError = inR.status === 'rejected'
            ? String((inR.reason && inR.reason.message) || inR.reason || '收件箱加载失败')
            : '收件箱为空';
        }
        if (p.error) {
          updatePeerBadges(0);
          renderPeerError({ message: p.error });
          return;
        }
        // 子页所需的附加数据（失败时静默降级为占位/空列表）
        if (p.tab === 'settings') {
          const [sR, mR] = await Promise.allSettled([api('/api/settings'), api('/api/peer/mcp-config')]);
          if (stale()) return;
          if (sR.status === 'fulfilled' && sR.value) { state.settings = sR.value; p.settings = sR.value; }
          p.mcp = mR.status === 'fulfilled' ? (mR.value || null) : null;
          p.mcpError = mR.status === 'rejected' ? String((mR.reason && mR.reason.message) || mR.reason || '') : '';
        } else if (p.tab === 'handoff') {
          const [pR] = await Promise.allSettled([api('/api/projects')]);
          if (stale()) return;
          if (pR.status === 'fulfilled' && Array.isArray(pR.value)) { p.projects = pR.value; state.projects = pR.value; }
        }
        renderPeer();
      }
    } catch (e) {
      // 过期请求的失败不打扰当前视图：它对应的已是上一轮筛选/上一个状态
      if (stale()) return;
      toast('加载失败：' + e.message, 'err');
      const host = $('#view-' + v);
      if (host) host.innerHTML = '<div class="glass card" style="padding:24px">' +
        '<div class="row" style="color:var(--danger)">' + icon('alert', 20) + '<b>数据加载失败</b></div>' +
        '<div class="muted mt8">' + esc(e.message) + '</div>' +
        '<div class="hint">请确认服务已启动：在项目目录执行 <code>node server/server.js</code></div></div>';
    } finally {
      state.loading = false;
    }
  }

  function buildCommitQuery() {
    const p = new URLSearchParams();
    if (state.filters.commitQuery) p.set('q', state.filters.commitQuery);
    if (state.filters.commitProject) p.set('project_id', state.filters.commitProject);
    if (state.filters.commitAuthor) p.set('author', state.filters.commitAuthor);
    if (state.filters.commitFrom) p.set('from', state.filters.commitFrom);
    if (state.filters.commitTo) p.set('to', state.filters.commitTo);
    p.set('limit', '150');
    return p.toString();
  }

  // ---------------- 视图切换 ----------------
  /** 只接受已知视图 id，去重并补齐缺失项（新增视图自动排到末尾） */
  function normalizeNavOrder(raw) {
    const parts = Array.isArray(raw) ? raw : String(raw || '').split(',');
    const out = [];
    parts.forEach(p => {
      const id = String(p || '').trim();
      if (DEFAULT_NAV_ORDER.indexOf(id) >= 0 && out.indexOf(id) < 0) out.push(id);
    });
    DEFAULT_NAV_ORDER.forEach(id => { if (out.indexOf(id) < 0) out.push(id); });
    return out;
  }
  /** 默认落地页：已保存的导航顺序取第 1 位；未设置顺序（空）时回退总览 */
  function landingViewFor(navOrder) {
    const raw = String(navOrder || '').trim();
    return raw ? normalizeNavOrder(raw)[0] : 'dashboard';
  }
  /** 侧边栏与移动端底部 Tab 共用同一顺序（移动节点本身，保留已绑定的事件） */
  function applyNavOrder(order) {
    const list = normalizeNavOrder(order);
    state.navOrder = list;
    ['#navList', '#tabList'].forEach(sel => {
      const host = $(sel);
      if (!host) return;
      const byView = {};
      $$('[data-view]', host).forEach(n => { byView[n.dataset.view] = n; });
      list.forEach(id => { if (byView[id]) host.appendChild(byView[id]); });
    });
  }
  function cacheNavOrder() {
    try { localStorage.setItem('pm_nav_order', state.navOrder.join(',')); } catch (e) { }
  }
  function clearCachedNavOrder() {
    try { localStorage.removeItem('pm_nav_order'); } catch (e) { }
  }

  // 灵感草稿持久化：DSH 抽屉自动隐藏会卸载 iframe，重开时整页重新加载；
  // 只放内存 state.inspiration.draft 会丢，所以同步一份到 localStorage（提交成功清掉）。
  const LS_INSP_DRAFT = 'pm_insp_draft';
  function readInspirationDraft() {
    try { return localStorage.getItem(LS_INSP_DRAFT) || ''; } catch (e) { return ''; }
  }
  function saveInspirationDraft(v) {
    const s = String(v || '');
    try { if (s) localStorage.setItem(LS_INSP_DRAFT, s); else localStorage.removeItem(LS_INSP_DRAFT); } catch (e) { }
  }

  // 热点项目：灵感页最近一次「激活」的项目（自动识别 / 手动选择 / 重试），
  // 并作为其他项目视图（目标队列 / 架构 / 分析）的默认项目。
  // 浮窗隐藏会卸载 iframe（重开即重新加载），桌面版重启后端口变化还会换 origin：
  // localStorage pm_hot_project 做同源快速缓存，服务端 settings.hot_project_id 兜底跨 origin 恢复。
  const LS_HOT_PROJECT = 'pm_hot_project';
  function readHotProject() {
    try { return localStorage.getItem(LS_HOT_PROJECT) || ''; } catch (e) { return ''; }
  }
  function writeHotProject(id) {
    try { if (id) localStorage.setItem(LS_HOT_PROJECT, id); else localStorage.removeItem(LS_HOT_PROJECT); } catch (e) { }
  }
  /** 当前可用（存在于项目列表）的热点项目：先看内存 / 本地缓存，再看服务端设置，无效返回 '' */
  function resolveHotProject(projects) {
    const list = projects || state.projects || [];
    const has = (id) => !!id && list.some(p => String(p.id) === String(id));
    if (has(state.hotProjectId)) return state.hotProjectId;
    if (state.hotProjectId) { state.hotProjectId = ''; writeHotProject(''); }
    const serverSaved = String((state.settings && state.settings.hot_project_id) || '');
    if (has(serverSaved)) { state.hotProjectId = serverSaved; writeHotProject(serverSaved); return serverSaved; }
    return '';
  }
  /** 记住最近激活的热点项目：写内存 + localStorage + 服务端设置，并让各项目视图跟随 */
  function rememberHotProject(id) {
    const pid = String(id || '');
    if (!pid || !(state.projects || []).some(p => String(p.id) === pid)) return;
    state.hotProjectId = pid;
    writeHotProject(pid);
    state.inspiration.projectId = pid;
    state.queueProject = pid;
    state.architecture.projectId = pid;
    state.analysis.projectId = pid;
    const prev = String((state.settings && state.settings.hot_project_id) || '');
    if (state.settings) state.settings.hot_project_id = pid;
    if (prev === pid) return;
    try {
      api('/api/settings', { method: 'POST', body: { hot_project_id: pid } }).catch(() => { });
    } catch (e) { }
  }

  // ---------------- 项目选择框排序 ----------------
  // 排序方式：recent 最近编辑 / hot 最热门 / name_asc 名称升序 / name_desc 名称降序。
  // 浮窗隐藏会卸载 iframe、桌面版重启后端口变化还会换 origin：
  // localStorage pm_project_sort 做同源快速缓存，服务端 settings.project_sort 兜底跨 origin 恢复。
  const LS_PROJECT_SORT = 'pm_project_sort';
  const DEFAULT_PROJECT_SORT = 'recent';
  const PROJECT_SORT_OPTIONS = [
    { id: 'recent', label: '按最近编辑' },
    { id: 'hot', label: '按最热门' },
    { id: 'name_asc', label: '按名称升序' },
    { id: 'name_desc', label: '按名称降序' }
  ];
  function normalizeProjectSort(v) {
    const id = String(v || '');
    return PROJECT_SORT_OPTIONS.some(o => o.id === id) ? id : DEFAULT_PROJECT_SORT;
  }
  function readProjectSort() {
    try { return localStorage.getItem(LS_PROJECT_SORT) || ''; } catch (e) { return ''; }
  }
  function writeProjectSort(v) {
    try { if (v) localStorage.setItem(LS_PROJECT_SORT, v); else localStorage.removeItem(LS_PROJECT_SORT); } catch (e) { }
  }
  function projectSortLabel(id) {
    const hit = PROJECT_SORT_OPTIONS.find(o => o.id === normalizeProjectSort(id));
    return hit ? hit.label : PROJECT_SORT_OPTIONS[0].label;
  }
  function projectStampMs(v) {
    const s = String(v || '').trim();
    if (!s) return 0;
    const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
    const t = Date.parse(s.replace(' ', 'T'));
    return isNaN(t) ? 0 : t;
  }
  /** 最近编辑时间：最近提交 / 最近改动文件 mtime 取最大值；都没有时回退项目记录更新时间（扫描会统一刷新 updated_at，不优先用） */
  function projectLastEditedAt(p) {
    if (!p) return 0;
    let best = projectStampMs(p.last_edited_at);
    const consider = (v) => { const t = projectStampMs(v); if (t > best) best = t; };
    consider(p.last_commit_at);
    const files = Array.isArray(p.recent_files) ? p.recent_files : [];
    files.forEach(f => consider(f && f.mtime));
    if (!best) consider(p.updated_at || p.created_at);
    return best;
  }
  /** 最热门：服务端按项目累计活动量（提交 + 任务 + 队列项 + 灵感条目）下发 hot_score */
  function projectHotScore(p) {
    return p ? num(p.hot_score) : 0;
  }
  function projectNameCompare(a, b) {
    const an = String((a && a.name) || ''), bn = String((b && b.name) || '');
    return an.localeCompare(bn, 'zh-CN', { numeric: true, sensitivity: 'base' }) ||
      an.localeCompare(bn, 'zh-CN') ||
      String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
  }
  /** 按当前排序方式返回新数组（不改动 state.projects 原顺序）；支持显式传入模式便于测试 */
  function sortProjects(list, mode) {
    const arr = (list || []).slice();
    const m = normalizeProjectSort(mode === undefined ? state.projectSort : mode);
    if (m === 'recent') {
      arr.sort((a, b) => (projectLastEditedAt(b) - projectLastEditedAt(a)) || projectNameCompare(a, b));
    } else if (m === 'hot') {
      arr.sort((a, b) => (projectHotScore(b) - projectHotScore(a)) || projectNameCompare(a, b));
    } else if (m === 'name_asc') {
      arr.sort(projectNameCompare);
    } else {
      arr.sort((a, b) => projectNameCompare(b, a));
    }
    return arr;
  }
  /** 项目选择框的排序切换入口（与当前排序状态同步） */
  function projectSortSelectHtml(id) {
    const cur = normalizeProjectSort(state.projectSort);
    return '<select class="select proj-sort-select" id="' + esc(id) + '" aria-label="项目排序方式" title="项目排序方式">' +
      PROJECT_SORT_OPTIONS.map(o => '<option value="' + o.id + '"' + (o.id === cur ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('') +
      '</select>';
  }
  /** 切换排序：写内存 + localStorage + 服务端 settings（跨 origin / 重开恢复） */
  function setProjectSort(v) {
    const next = normalizeProjectSort(v);
    state.projectSort = next;
    writeProjectSort(next);
    if (state.settings) state.settings.project_sort = next;
    try { api('/api/settings', { method: 'POST', body: { project_sort: next } }).catch(() => { }); } catch (e) { }
    return next;
  }
  const PROJECT_SORT_SELECT_IDS = ['insProjectSort', 'qProjectSort', 'archProjectSort', 'anProjectSort'];

  // ---------------- 项目收藏 ----------------
  // favorite=1 的项目在所有项目选择框中置顶，并在项目页收藏栏集中展示。
  function isFavoriteProject(p) {
    return !!p && (p.favorite === 1 || p.favorite === '1' || p.favorite === true || p.favorite === 'true');
  }
  /** 稳定排序：收藏项目在前，其余保持原本顺序 */
  function projectsFavoritesFirst(list) {
    return (list || []).map((p, i) => ({ p, i }))
      .sort((a, b) => ((isFavoriteProject(b.p) ? 1 : 0) - (isFavoriteProject(a.p) ? 1 : 0)) || (a.i - b.i))
      .map(x => x.p);
  }
  /** 项目选择框选项：收藏置顶 + 当前排序方式 */
  function projectSelectOptions(projects, selectedId) {
    return projectsFavoritesFirst(sortProjects(projects, state.projectSort)).map(p =>
      '<option value="' + esc(p.id) + '"' + (String(selectedId === undefined || selectedId === null ? '' : selectedId) === String(p.id) ? ' selected' : '') + '>' +
      (isFavoriteProject(p) ? '★ ' : '') + esc(p.name) + '</option>').join('');
  }
  async function toggleFavoriteProject(id) {
    const p = (state.projects || []).find(x => x.id === id);
    if (!p) return;
    const willFav = !isFavoriteProject(p);
    try {
      await api('/api/projects/' + p.id, { method: 'PUT', body: { favorite: willFav ? 1 : 0 } });
      p.favorite = willFav ? 1 : 0;
      toast((willFav ? '已收藏：' : '已取消收藏：') + p.name, 'ok');
      refreshAll();
    } catch (e) {
      toast('收藏操作失败：' + e.message, 'err');
    }
  }

  // ---------------- 导航标签排序模式（原界面内拖动把手） ----------------
  const NAV_GRIP_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<circle cx="9" cy="6" r="1.7"/><circle cx="15" cy="6" r="1.7"/><circle cx="9" cy="12" r="1.7"/>' +
    '<circle cx="15" cy="12" r="1.7"/><circle cx="9" cy="18" r="1.7"/><circle cx="15" cy="18" r="1.7"/></svg>';
  let navDrag = null;

  function navOrderFromHost(host) {
    return normalizeNavOrder($$('[data-view]', host || $('#navList')).map(n => n.dataset.view));
  }

  /** 进入 / 退出排序模式：把手只在排序模式显示，平时导航保持锁定 */
  function syncNavOrderUi() {
    document.body.classList.toggle('nav-ordering', !!state.navOrderEditing);
    const b2 = $('#btnNavOrder2');
    if (b2) {
      const editing = !!state.navOrderEditing;
      const label = editing ? '完成排序' : '调整标签顺序';
      b2.classList.toggle('btn-icon', !editing);
      b2.innerHTML = icon(editing ? 'check' : 'list', 15) +
        (editing ? ' 完成排序' : '<span class="nav-order-label">调整标签顺序</span>');
      b2.removeAttribute('title');
      b2.setAttribute('aria-label', label);
    }
  }
  /** 设置页排序入口：默认仅图标（悬停时在图标旁展开「调整标签顺序」文字），排序模式才显示「完成排序」文字 */
  function navOrder2BtnHtml() {
    const editing = !!state.navOrderEditing;
    const label = editing ? '完成排序' : '调整标签顺序';
    return '<button class="btn ' + (editing ? 'btn-sm' : 'btn-icon btn-sm') + '" id="btnNavOrder2" type="button" aria-label="' + label + '">' +
      icon(editing ? 'check' : 'list', 15) + (editing ? ' 完成排序' : '<span class="nav-order-label">调整标签顺序</span>') + '</button>';
  }
  function setNavOrderEditing(on) {
    on = !!on;
    if (state.navOrderEditing === on) return;
    if (!on && navDrag) endNavDrag(false);
    state.navOrderEditing = on;
    syncNavOrderUi();
    if (on) toast('按住标签上的把手拖动排序，调整完成后点「完成」', 'info');
  }

  /** 给每个导航标签加一个拖动把手（平时隐藏，进入排序模式才显示） */
  function initNavGrips() {
    const add = (item, asButton) => {
      if (item.querySelector('.nav-grip')) return;
      const label = NAV_LABELS[item.dataset.view] || item.dataset.view;
      const g = document.createElement(asButton ? 'button' : 'span');
      if (asButton) g.type = 'button';
      else { g.setAttribute('role', 'button'); g.tabIndex = 0; }
      g.className = 'nav-grip';
      g.title = '按住拖动排序（聚焦后也可用方向键）';
      g.setAttribute('aria-label', '拖动排序：' + label);
      g.innerHTML = NAV_GRIP_SVG;
      g.addEventListener('pointerdown', onNavGripDown);
      g.addEventListener('keydown', onNavGripKey);
      item.appendChild(g);
    };
    $$('#navList .nav-item').forEach(n => add(n, true));
    $$('#tabList .tab-item').forEach(n => add(n, false));
  }

  /** 拖动后落盘；失败则回退到拖动前顺序 */
  async function commitNavOrder(prevOrder, host) {
    const next = navOrderFromHost(host);
    if (next.join(',') === (prevOrder || []).join(',')) return;
    applyNavOrder(next);
    cacheNavOrder();
    state.navOrderSaving = true;
    document.body.classList.add('nav-order-saving');
    try {
      const s = await api('/api/settings', { method: 'POST', body: { nav_order: next.join(',') } });
      state.settings = s;
      toast('标签顺序已保存', 'ok');
    } catch (e) {
      applyNavOrder(prevOrder || DEFAULT_NAV_ORDER);
      cacheNavOrder();
      toast('保存标签顺序失败：' + e.message, 'err');
    } finally {
      state.navOrderSaving = false;
      document.body.classList.remove('nav-order-saving');
    }
  }

  async function resetNavOrder() {
    if (state.navOrderSaving) return;
    state.navOrderSaving = true;
    document.body.classList.add('nav-order-saving');
    try {
      const value = DEFAULT_NAV_ORDER.join(',');
      const s = await api('/api/settings', { method: 'POST', body: { nav_order: value } });
      state.settings = s;
      applyNavOrder(DEFAULT_NAV_ORDER);
      cacheNavOrder();
      toast('已恢复默认标签顺序', 'ok');
    } catch (e) {
      toast('恢复默认失败：' + e.message, 'err');
    } finally {
      state.navOrderSaving = false;
      document.body.classList.remove('nav-order-saving');
    }
  }

  function onNavGripDown(e) {
    if (!state.navOrderEditing || state.navOrderSaving) return;
    if (e.button !== undefined && e.button !== 0) return;
    const grip = e.currentTarget;
    const item = grip.closest('.nav-item, .tab-item');
    const host = item && item.parentElement;
    if (!item || !host) return;
    e.preventDefault();
    navDrag = {
      grip, item, host, axis: host.id === 'navList' ? 'y' : 'x', pointerId: e.pointerId,
      startX: e.clientX, startY: e.clientY, prevOrder: state.navOrder.slice(), moved: false
    };
    item.classList.add('nav-ord-dragging');
    document.body.classList.add('nav-ord-dragging');
    try { grip.setPointerCapture(e.pointerId); } catch (err) { }
    window.addEventListener('pointermove', onNavGripMove, { passive: false });
    window.addEventListener('pointerup', onNavGripUp);
    window.addEventListener('pointercancel', onNavGripCancel);
  }

  function onNavGripMove(e) {
    const d = navDrag;
    if (!d) return;
    e.preventDefault();
    const delta = d.axis === 'y' ? e.clientY - d.startY : e.clientX - d.startX;
    if (!d.moved && Math.abs(delta) < 4) return;
    d.moved = true;
    const p = d.axis === 'y' ? e.clientY : e.clientX;
    const items = Array.prototype.slice.call(d.host.children).filter(el =>
      el === d.item || el.classList.contains('nav-item') || el.classList.contains('tab-item'));
    for (let i = 0; i < items.length; i++) {
      const s = items[i];
      if (s === d.item) continue;
      const r = s.getBoundingClientRect();
      const mid = d.axis === 'y' ? r.top + r.height / 2 : r.left + r.width / 2;
      if (p < mid) {
        // 指针越过某一项的中线就把它插到该项前面（实时跟手排序）
        if (d.item.nextElementSibling !== s) d.host.insertBefore(d.item, s);
        return;
      }
    }
    if (d.host.lastElementChild !== d.item) d.host.appendChild(d.item);
  }

  function onNavGripUp() { endNavDrag(true); }
  function onNavGripCancel() { endNavDrag(false); }

  function endNavDrag(dropped) {
    const d = navDrag;
    if (!d) return;
    navDrag = null;
    window.removeEventListener('pointermove', onNavGripMove);
    window.removeEventListener('pointerup', onNavGripUp);
    window.removeEventListener('pointercancel', onNavGripCancel);
    d.item.classList.remove('nav-ord-dragging');
    document.body.classList.remove('nav-ord-dragging');
    try { d.grip.releasePointerCapture(d.pointerId); } catch (err) { }
    if (dropped && d.moved) {
      if (navOrderFromHost(d.host).join(',') !== d.prevOrder.join(',')) commitNavOrder(d.prevOrder, d.host);
      else applyNavOrder(navOrderFromHost(d.host));
    } else {
      applyNavOrder(d.prevOrder);
    }
  }

  /** 把手聚焦时可用方向键微调（键盘可达） */
  function onNavGripKey(e) {
    if (!state.navOrderEditing || state.navOrderSaving) return;
    const dir = (e.key === 'ArrowUp' || e.key === 'ArrowLeft') ? -1 : (e.key === 'ArrowDown' || e.key === 'ArrowRight') ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    const grip = e.currentTarget;
    const item = grip.closest('.nav-item, .tab-item');
    const host = item && item.parentElement;
    if (!item || !host) return;
    if (dir < 0) {
      if (!item.previousElementSibling) return;
      host.insertBefore(item, item.previousElementSibling);
    } else {
      if (!item.nextElementSibling) return;
      host.insertBefore(item.nextElementSibling, item);
    }
    commitNavOrder(state.navOrder.slice(), host);
    try { grip.focus(); } catch (err) { }
  }

  /** 只切换导航高亮与视图显隐（不拉数据）：首屏先按缓存定位，避免闪一下总览 */
  function applyViewChrome(v) {
    $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === v));
    $$('.tab-item').forEach(n => n.classList.toggle('active', n.dataset.view === v));
    ['dashboard', 'consult', 'work', 'projects', 'commits', 'tasks', 'inspiration', 'gantt', 'queue', 'architecture', 'analysis', 'rules', 'memory', 'peer', 'feedback', 'settings'].forEach(k => {
      const el = $('#view-' + k);
      if (el) el.classList.toggle('hide', k !== v);
    });
  }

  function switchView(v) {
    if (!viewAllowed(v)) {
      toast('无权查看该内容', 'err');
      const fb = firstAllowedView();
      if (!fb) { state.view = v; applyViewChrome(v); renderPermissionDenied(v); return; }
      if (fb === v) return;
      v = fb;
    }
    state.view = v;
    applyViewChrome(v);
    const main = $('#mainScroll');
    if (main) main.scrollTop = 0;
    refreshAll(v);
  }

  // ---------------- 渲染：总览 ----------------
  /**
   * 视图重绘：整段 innerHTML 替换 + 尽力恢复焦点/光标。
   *
   * 为什么需要恢复：搜索框、筛选器的 input 事件走 380ms 防抖，防抖到点后调用的
   * renderProjects()/renderCommits() 会把这些控件本身拼进 html 再整体替换 ——
   * 用户停顿一下再接着打字，焦点已经掉到 body，后面的按键全部落空
   * （本文件原先没有任何 .focus() 调用，实测必现）。
   *
   * 恢复规则：记下重绘前 document.activeElement 的 id 与光标位置，
   * 替换后只在**刚渲染的这个 host 里**找同 id 元素（host.contains 校验，
   * 防止视图之间存在同名 id 时把焦点错还给隐藏视图），找得到才恢复。
   */
  function renderInto(host, html) {
    if (!host) return;
    const ae = document.activeElement;
    const id = (ae && ae !== document.body) ? ae.id : '';
    let sel = null;
    try {
      // 某些 input 类型（如 date）不暴露 selection，取不到就只恢复焦点
      if (ae && typeof ae.selectionStart === 'number') {
        sel = { start: ae.selectionStart, end: ae.selectionEnd, dir: ae.selectionDirection };
      }
    } catch (e) { sel = null; }
    host.innerHTML = html;
    if (!id) return;
    const el = document.getElementById(id);
    if (!el || !host.contains(el)) return;
    try {
      el.focus({ preventScroll: true });
      if (sel && typeof el.setSelectionRange === 'function') {
        el.setSelectionRange(sel.start, sel.end, sel.dir || 'none');
      }
    } catch (e) { /* 恢复失败不影响渲染结果 */ }
  }

  function renderDashboard() {
    const d = state.dashboard;
    if (!d) return;
    const host = $('#view-dashboard');
    const st = d.stats || {};

    let html = '';
    // 品牌主视觉：主 Slogan 两行排版，第一行深/浅主题正文色、第二行赭金（BRAND-BOOK §05）
    html += '<section class="brand-hero" aria-label="Projennial · 年轮 — 品牌标语">' +
      '<div class="brand-hero-art">' + brandMarkSvg(108) + '</div>' +
      '<div class="brand-hero-copy">' +
      '<div class="brand-eyebrow"><span class="brand-eyebrow-dot"></span>Projennial · 年轮 <span class="brand-eyebrow-sep">/</span> 项目的长期照料者</div>' +
      '<h1 class="brand-slogan">一瞬间写出来，<br><em>一年年养下去。</em></h1>' +
      '<p class="brand-lead"><strong>Projennial · 年轮是给 AI 时代写出来的项目，做长期照料的平台。</strong>把「记住 — 看清 — 照料 — 接力」变成可以持续发生的日常，让每次小改进都长成看得见的年轮。</p>' +
      '<div class="brand-pillars">' +
      '<span class="brand-pillar"><i></i>记住</span>' +
      '<span class="brand-pillar"><i></i>看清</span>' +
      '<span class="brand-pillar"><i></i>照料</span>' +
      '<span class="brand-pillar"><i></i>接力</span>' +
      '</div>' +
      '</div></section>';

    // 页面头
    html += '<div class="page-head"><div>' +
      '<div class="page-title">总览</div>' +
      '<div class="page-sub">今天是 ' + todayStr() + ' · 共 ' + st.projectCount + ' 个项目</div>' +
      '</div><div class="head-actions">' +
      '<button class="btn btn-sm" data-discover title="指定一个总目录，扫描旗下的子项目并批量导入">' + icon('folder', 15) + ' 扫描目录导入</button>' +
      '<button class="btn btn-sm" id="btnScanAll">' + icon('scan', 15) + ' 扫描全部项目</button>' +
      '<button class="btn btn-primary btn-sm" id="btnNewProject">' + icon('plus', 15) + ' 新增项目</button>' +
      '</div></div>';

    // 今天要处理
    const items = d.todayItems || [];
    html += '<div class="glass today-card">' +
      '<div class="card-head">' + icon('bolt', 18) + '<span class="card-title">今天要处理</span>' +
      '<span class="spacer"></span><span class="pill">' + items.length + ' 项</span></div>';
    if (!items.length) {
      html += emptyState('今天没有待处理事项，所有任务都在轨道上。');
    } else {
      items.forEach(it => {
        const cls = it.overdue ? 'overdue' : (it.daysLeft === 0 ? 'today' : 'soon');
        let badge = '';
        if (it.overdue) badge = '<span class="today-badge-overdue">已逾期 ' + Math.abs(it.daysLeft) + ' 天</span>';
        else if (it.daysLeft === 0) badge = '<span style="color:var(--accent);font-weight:600">今天到期</span>';
        else badge = '<span>' + it.daysLeft + ' 天后到期</span>';
        html += '<div class="today-item ' + cls + '">' +
          '<span class="today-dot"></span>' +
          '<div class="today-main">' +
          '<div class="today-title">' + esc(it.title) + '</div>' +
          '<div class="today-meta"><span class="pill">' + esc(it.project_name) + '</span>' +
          '<span class="pill pill-' + (it.priority === 'P0' ? 'p0' : it.priority === 'P1' ? 'p1' : 'p2') + '">' + esc(it.priority) + '</span>' +
          badge + '<span>' + esc(it.due) + '</span></div>' +
          '</div>' +
          '<button class="btn btn-sm" data-open-task="' + esc(it.id) + '">处理</button>' +
          '</div>';
      });
    }
    html += '</div>';

    // 统计卡
    html += '<div class="grid grid-stats mb16">';
    html += statCard('folder', st.projectCount, '项目总数', (d.projects || []).filter(p => p.status === 'active').length + ' 个进行中');
    html += statCard('list', st.activeTasks, '进行中任务', st.todoTasks + ' 个待办');
    html += statCard('commit', st.weekCommits, '本周提交', '累计 ' + nfmt(st.totalCommits) + ' 次提交');
    html += statCard('alert', st.overdueTasks, '逾期任务', st.overdueTasks > 0 ? '需要优先处理' : '没有逾期');
    html += '</div>';

    // 项目健康度 + 趋势
    html += '<div class="grid grid-2">';
    html += '<div class="glass card"><div class="card-head">' + icon('target', 17) + '<span class="card-title">项目健康度</span></div>';
    if (!d.projects || !d.projects.length) {
      html += emptyState('还没有项目', '<button class="btn btn-primary btn-sm" id="btnNewProject2">' + icon('plus', 15) + ' 新增第一个项目</button>');
    } else {
      d.projects.forEach(p => {
        const hc = num(p.health) >= 80 ? 'var(--ok)' : num(p.health) >= 60 ? 'var(--info)' : num(p.health) >= 40 ? 'var(--warn)' : 'var(--danger)';
        html += '<div class="today-item" style="border-left-color:' + hc + '">' +
          healthRing(p.health, p.health_label) +
          '<div class="today-main">' +
          '<div class="today-title">' + esc(p.name) + ' <span class="pill pill-' + (p.priority === 'P0' ? 'p0' : p.priority === 'P1' ? 'p1' : 'p2') + '">' + esc(p.priority) + '</span></div>' +
          '<div class="today-meta">' +
          (p.branch ? '<span class="pill">' + esc(p.branch) + '</span>' : '') +
          (p.last_commit_msg ? '<span class="ellipsis" style="max-width:220px">' + esc(p.last_commit_msg) + '</span>' : '<span class="muted">暂无提交</span>') +
          (p.rel_scan ? '<span>扫描于 ' + esc(p.rel_scan) + '</span>' : '<span class="muted">未扫描</span>') +
          '</div></div>' +
          '<button class="btn btn-icon btn-sm" data-scan="' + esc(p.id) + '" title="扫描该项目">' + icon('scan', 15) + '</button>' +
          '</div>';
      });
    }
    html += '</div>';

    html += '<div class="glass card"><div class="card-head">' + icon('commit', 17) + '<span class="card-title">近 12 周提交趋势</span></div>' +
      barChart(d.weekTrend || [], { height: 160 }) + '</div>';
    html += '</div>';

    renderInto(host, html);
  }

  function statCard(ic, n, label, foot) {
    return '<div class="glass stat glass-hover">' +
      '<div class="stat-ico">' + icon(ic, 17) + '</div>' +
      '<div class="stat-num">' + nfmt(n) + '</div>' +
      '<div class="stat-label">' + esc(label) + '</div>' +
      '<div class="stat-foot">' + esc(foot || '') + '</div></div>';
  }

  // ---------------- 渲染：我的工作（个人工作项目管理）----------------
  // 团队维度来自 teams.csv（当前用户所属团队），项目通过 team_id 归属；
  // 页面同时回答两件事：*下一步做什么*（推荐列表）与 *怎么做*（目标/验收/下一步计划 + 执行面板）。
  function workRoleLabel(role) {
    return role === 'owner' ? '负责人' : role === 'observer' ? '关注者' : '成员';
  }
  function workDueBadge(t) {
    if (!t || !t.due) return '';
    const today = todayStr();
    const diff = daysDiff(t.due, today);
    if (t.status !== 'done' && diff !== null && diff < 0) {
      return '<span class="task-due overdue">已逾期 ' + Math.abs(diff) + ' 天 · ' + esc(t.due) + '</span>';
    }
    if (diff === 0) return '<span class="task-due" style="color:var(--accent);font-weight:600">今天到期 · ' + esc(t.due) + '</span>';
    return '<span class="task-due">截止 ' + esc(t.due) + '</span>';
  }
  function workTaskButtons(t) {
    let html = '';
    if (t.status === 'todo' || t.status === 'blocked') {
      html += '<button class="btn btn-sm" data-work-status="doing" data-work-task="' + esc(t.id) + '">开始</button>';
    }
    html += '<button class="btn btn-sm" data-work-status="done" data-work-task="' + esc(t.id) + '">' + icon('check', 14) + ' 完成</button>';
    if (t.status !== 'done' && t.due !== todayStr()) {
      html += '<button class="btn btn-sm" data-work-due="today" data-work-task="' + esc(t.id) + '" title="把到期日设为今天">排到今天</button>';
    }
    html += '<button class="btn btn-sm" data-open-task="' + esc(t.id) + '">打开</button>';
    return html;
  }

  function renderWork() {
    const host = $('#view-work');
    const data = state.work.data;
    if (!host || !data) return;
    const stats = data.stats || {};
    const groups = data.groups || [];
    const teams = data.teams || [];
    const recs = data.recommendations || [];
    const today = data.today || todayStr();
    const filter = state.work.teamFilter || 'all';
    const showAll = !!state.work.showAllNext;

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">我的工作</div>' +
      '<div class="page-sub">' + esc(today) + ' · 我所属的 ' + num(stats.teamCount) + ' 个团队 · ' + num(stats.projectCount) + ' 个项目 · ' + num(stats.pendingTasks) + ' 项待办</div>' +
      '</div><div class="head-actions">' +
      '<button class="btn btn-sm" id="btnWorkRefresh">' + icon('refresh', 15) + ' 刷新</button>' +
      '<button class="btn btn-primary btn-sm" id="btnWorkTeams">' + icon('users', 15) + ' 管理团队与项目归属</button>' +
      '</div></div>';

    // 概览统计
    html += '<div class="grid grid-stats mb16">';
    html += statCard('users', stats.teamCount, '所属团队', teams.length ? '按团队分组查看项目' : '还没有加入团队');
    html += statCard('folder', stats.projectCount, '跟进项目', num(stats.nextActionCount) + ' 个项目已填写下一步');
    html += statCard('list', stats.pendingTasks, '待办任务', num(stats.todoTasks) + ' 待办 · ' + num(stats.doingTasks) + ' 进行中' + (num(stats.blockedTasks) ? ' · ' + num(stats.blockedTasks) + ' 阻塞' : ''));
    html += statCard('bolt', num(stats.overdueTasks) + num(stats.dueTodayTasks), '需要优先处理', '逾期 ' + num(stats.overdueTasks) + ' · 今天到期 ' + num(stats.dueTodayTasks));
    html += '</div>';

    // 接下来做什么：按逾期 / 到期 / 优先级 / 项目下一步综合排序
    const visibleRecs = showAll ? recs : recs.slice(0, 5);
    html += '<div class="glass card work-next-card mb16">' +
      '<div class="card-head">' + icon('bolt', 18) + '<span class="card-title">接下来做什么</span>' +
      '<span class="pill">' + recs.length + ' 项建议</span><span class="spacer"></span>' +
      '<span class="muted work-next-hint">按逾期、到期、优先级与项目下一步综合排序</span></div>';
    if (!recs.length) {
      html += emptyState('没有待处理的行动项：给项目填写「下一步行动」，或新建一条待办任务。');
    } else {
      html += '<div class="work-next-list">';
      visibleRecs.forEach(r => {
        const cls = r.overdue ? 'overdue' : (r.days_left === 0 ? 'today' : (r.kind === 'project' ? 'project' : ''));
        html += '<div class="work-next-item ' + cls + '">' +
          '<div class="work-next-main">' +
          '<div class="work-next-title">' + (r.kind === 'project' ? '<span class="pill pill-accent">项目下一步</span> ' : '') + esc(r.title) + '</div>' +
          '<div class="today-meta">' +
          '<span class="pill pill-' + (r.priority === 'P0' ? 'p0' : r.priority === 'P1' ? 'p1' : 'p2') + '">' + esc(r.priority || 'P2') + '</span>' +
          (r.team_name ? '<span class="pill">' + esc(r.team_name) + '</span>' : '') +
          '<span class="pill">' + esc(r.project_name || '未关联项目') + '</span>' +
          (r.kind === 'task' && r.status ? '<span class="pill">' + esc(statusLabel(r.status)) + '</span>' : '') +
          (r.reason ? '<span class="work-reason">' + esc(r.reason) + '</span>' : '') +
          (r.due ? workDueBadge({ due: r.due, status: r.kind === 'task' ? r.status : 'todo' }) : '') +
          '</div>' +
          '<div class="work-next-how"><span class="work-how-label">怎么做</span><span>' + esc(r.how || '') + '</span></div>' +
          '</div>' +
          '<div class="work-next-actions">' +
          (r.kind === 'task'
            ? ((r.status === 'todo' || r.status === 'blocked') ? '<button class="btn btn-sm" data-work-status="doing" data-work-task="' + esc(r.id) + '">开始</button>' : '') +
              '<button class="btn btn-sm" data-work-status="done" data-work-task="' + esc(r.id) + '">' + icon('check', 14) + ' 完成</button>' +
              '<button class="btn btn-primary btn-sm" data-open-task="' + esc(r.id) + '">打开任务</button>'
            : '<button class="btn btn-sm" data-work-next="' + esc(r.project_id) + '">' + icon('edit', 14) + ' 修改下一步</button>' +
              '<button class="btn btn-primary btn-sm" data-work-newtask="' + esc(r.project_id) + '">新建任务</button>') +
          '</div></div>';
      });
      html += '</div>';
      if (recs.length > 5) {
        html += '<div class="row mt12" style="justify-content:center"><button class="btn btn-sm" id="btnWorkToggleNext">' + (showAll ? '收起，只看前 5 项' : '展开全部 ' + recs.length + ' 项') + '</button></div>';
      }
    }
    html += '</div>';

    // 团队筛选
    html += '<div class="work-filters">' +
      '<button class="work-filter' + (filter === 'all' ? ' active' : '') + '" data-work-team-filter="all">全部团队 <span>' + num(stats.projectCount) + ' 个项目</span></button>';
    groups.forEach(g => {
      const key = g.is_ungrouped ? '__none__' : String(g.id);
      html += '<button class="work-filter' + (filter === key ? ' active' : '') + '" data-work-team-filter="' + esc(key) + '">' + esc(g.name) + ' <span>' + num(g.project_count) + ' 个项目</span></button>';
    });
    html += '</div>';

    const visibleGroups = filter === 'all' ? groups : groups.filter(g => (g.is_ungrouped ? '__none__' : String(g.id)) === filter);
    if (!groups.length) {
      html += '<div class="glass card">' + emptyState('还没有团队。创建团队并把项目归属进去，就能在这里按团队查看待办与下一步行动。',
        '<button class="btn btn-primary btn-sm" id="btnWorkTeamsEmpty">' + icon('plus', 15) + ' 创建第一个团队</button>') + '</div>';
    } else if (!visibleGroups.length) {
      html += '<div class="glass card">' + emptyState('没有匹配的团队') + '</div>';
    } else {
      visibleGroups.forEach(g => {
        html += '<section class="glass card work-team mb16">';
        html += '<div class="work-team-head">' +
          '<div class="work-team-title-wrap"><div class="work-team-title">' + icon('users', 17) + esc(g.name) +
          (g.is_ungrouped ? '' : '<span class="pill pill-accent">我是' + esc(g.role_label || workRoleLabel(g.role)) + '</span>') +
          '</div>' + (g.description ? '<div class="muted work-team-desc">' + esc(g.description) + '</div>' : '') + '</div>' +
          '<div class="work-team-counts"><span class="pill">' + num(g.project_count) + ' 个项目</span><span class="pill">' + num(g.pending_count) + ' 项待办</span>' +
          (num(g.overdue_count) ? '<span class="pill pill-danger">' + num(g.overdue_count) + ' 项逾期</span>' : '') + '</div>' +
          '</div>';
        if (!g.projects || !g.projects.length) {
          html += '<div class="work-empty-team">' + emptyState('这个团队下还没有项目，可在「管理团队与项目归属」里把项目分配过来。') + '</div>';
        } else {
          html += '<div class="work-projects">';
          g.projects.forEach(p => {
            html += '<div class="work-project">' +
              '<div class="work-project-head">' +
              '<div class="work-project-name">' + esc(p.name) + '</div>' +
              (p.group_name ? '<span class="pill">' + esc(p.group_name) + '</span>' : '') +
              '<span class="pill pill-' + (p.priority === 'P0' ? 'p0' : p.priority === 'P1' ? 'p1' : 'p2') + '">' + esc(p.priority || 'P1') + '</span>' +
              (p.status === 'paused' ? '<span class="pill">已暂停</span>' : '<span class="pill pill-ok">进行中</span>') +
              '<span class="spacer"></span>' +
              (p.branch ? '<span class="pill">' + esc(p.branch) + '</span>' : '') +
              '<span class="muted work-health">健康 ' + num(p.health) + '</span>' +
              '</div>' +
              (p.goal ? '<div class="work-project-goal"><span class="work-field-label">项目目标</span>' + esc(p.goal) + '</div>' : '') +
              '<div class="proj-next work-project-next" data-work-next="' + esc(p.id) + '" title="点击修改下一步行动">' +
              '<span class="proj-next-label">下一步行动</span>' + esc(p.next_action || '（点击填写下一步行动）') + '</div>' +
              '<div class="work-task-list">';
            if (!p.pending_tasks || !p.pending_tasks.length) {
              html += '<div class="work-no-task muted">暂无待办任务' + (num(p.done_count) ? '（已完成 ' + num(p.done_count) + ' 项）' : '') + '</div>';
            } else {
              p.pending_tasks.forEach(t => {
                const overdue = t.status !== 'done' && t.due && t.due < today;
                html += '<div class="work-task' + (overdue ? ' overdue' : '') + '">' +
                  '<div class="work-task-main">' +
                  '<div class="work-task-top">' +
                  '<span class="work-task-title" data-open-task="' + esc(t.id) + '">' + esc(t.title) + '</span>' +
                  '<span class="pill pill-' + (t.priority === 'P0' ? 'p0' : t.priority === 'P1' ? 'p1' : 'p2') + '">' + esc(t.priority || 'P2') + '</span>' +
                  '<span class="pill' + (t.status === 'doing' ? ' pill-info' : t.status === 'blocked' ? ' pill-danger' : '') + '">' + esc(statusLabel(t.status)) + '</span>' +
                  workDueBadge(t) +
                  '</div>' +
                  (t.goal || t.acceptance ? '<div class="work-task-how">' + esc(t.goal || ('验收标准：' + t.acceptance)) + '</div>' : '') +
                  '</div>' +
                  '<div class="work-task-actions">' + workTaskButtons(t) + '</div>' +
                  '</div>';
              });
            }
            html += '</div>';
            if (num(p.done_count)) html += '<div class="work-project-foot muted">已完成 ' + num(p.done_count) + ' 项</div>';
            html += '</div>';
          });
          html += '</div>';
        }
        html += '</section>';
      });
    }
    renderInto(host, html);
  }

  // ---------------- 弹窗：团队与项目归属 ----------------
  // 单操作者模式：新增 / 编辑 / 删除自己所属的团队，并给项目选择归属团队。
  async function openWorkTeamsModal(editTeamId, editGroupId, addGroupTeamId) {
    let teams = [], projects = [], groups = [];
    try {
      const r = await Promise.all([api('/api/teams'), api('/api/projects'), api('/api/groups').catch(() => [])]);
      teams = Array.isArray(r[0]) ? r[0] : [];
      projects = Array.isArray(r[1]) ? r[1] : [];
      groups = Array.isArray(r[2]) ? r[2] : [];
    } catch (e) { return toast('加载团队失败：' + e.message, 'err'); }
    state.teams = teams;
    state.projects = projects;
    state.groups = groups;
    const host = $('#modalHost');
    if (!host) return;
    const editing = editTeamId ? teams.find(x => x.id === editTeamId) : null;
    const t = editing || { name: '', description: '', role: 'owner' };
    const editingGroup = editGroupId ? groups.find(g => g.id === editGroupId) : null;
    const groupFormOpen = !!(editingGroup || addGroupTeamId);
    const g = editingGroup || { team_id: addGroupTeamId || (teams[0] ? teams[0].id : ''), name: '', description: '', schedule_mode: 'parallel', parallel_limit: 0, sort_order: '' };
    const gMode = String(g.schedule_mode || '') === 'serial' ? 'serial' : 'parallel';
    const sortedGroupsOf = (teamId) => groups.filter(x => String(x.team_id || '') === String(teamId || '')).slice().sort((a, b) => {
      const oa = num(a.sort_order), ob = num(b.sort_order);
      if (oa !== ob) return oa - ob;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });
    const groupOptions = (teamId, selected) => '<option value="">未分配项目组</option>' +
      sortedGroupsOf(teamId).map(x => '<option value="' + esc(x.id) + '"' + (String(selected || '') === String(x.id) ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('');
    host.innerHTML = '<div class="scrim" id="scrim"><div class="modal modal-wide" id="teamModal">' +
      '<div class="modal-head"><span class="modal-title">团队与项目组管理</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="tmClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="tm-section">' +
      '<div class="card-head">' + icon('users', 17) + '<span class="card-title">' + (editing ? '编辑团队' : '新增团队') + '</span></div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">团队名称 *</label><input class="input" id="tm_name" placeholder="例如：产品研发团队" value="' + esc(t.name || '') + '"></div>' +
      '<div class="field"><label class="field-label">我的角色</label><select class="select" id="tm_role">' +
      [['owner', '负责人'], ['member', '成员'], ['observer', '关注者']].map(x => '<option value="' + x[0] + '"' + ((t.role || 'owner') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') +
      '</select></div></div>' +
      '<div class="field"><label class="field-label">团队说明</label><input class="input" id="tm_desc" placeholder="这个团队负责什么（可选）" value="' + esc(t.description || '') + '"></div>' +
      '<div class="row" style="flex-wrap:wrap">' +
      '<button class="btn btn-primary btn-sm" id="tmSave">' + icon('save', 15) + (editing ? ' 保存修改' : ' 添加团队') + '</button>' +
      (editing ? '<button class="btn btn-sm" id="tmCancelEdit">取消编辑</button>' : '') +
      '</div></div>' +
      (groupFormOpen ? '<div class="tm-section" id="tmGroupForm">' +
        '<div class="card-head">' + icon('layers', 17) + '<span class="card-title">' + (editingGroup ? '编辑项目组' : '新增项目组') + '</span></div>' +
        '<div class="field-row">' +
        '<div class="field"><label class="field-label">所属团队 *</label><select class="select" id="tg_team">' +
        teams.map(x => '<option value="' + esc(x.id) + '"' + (String(g.team_id || '') === String(x.id) ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') +
        '</select></div>' +
        '<div class="field"><label class="field-label">项目组名称 *</label><input class="input" id="tg_name" placeholder="例如：核心交付组" value="' + esc(g.name || '') + '"></div>' +
        '</div><div class="field-row">' +
        '<div class="field"><label class="field-label">排期模式</label><select class="select" id="tg_mode">' +
        '<option value="parallel"' + (gMode === 'parallel' ? ' selected' : '') + '>并行排期（同时运行多个项目）</option>' +
        '<option value="serial"' + (gMode === 'serial' ? ' selected' : '') + '>串行排期（按顺序逐个运行）</option>' +
        '</select></div>' +
        '<div class="field" id="tg_limit_field"' + (gMode === 'serial' ? ' style="display:none"' : '') + '><label class="field-label">并行上限</label><input class="input" type="number" min="0" max="99" id="tg_limit" value="' + num(g.parallel_limit) + '"><div class="hint">0 表示不限并发；并行模式下每批最多同时运行几个项目。</div></div>' +
        '</div>' +
        '<div class="field"><label class="field-label">项目组说明</label><input class="input" id="tg_desc" placeholder="这个项目组负责什么（可选）" value="' + esc(g.description || '') + '"></div>' +
        '<div class="row" style="flex-wrap:wrap"><button class="btn btn-primary btn-sm" id="tgSave">' + icon('save', 15) + (editingGroup ? ' 保存项目组' : ' 创建项目组') + '</button>' +
        '<button class="btn btn-sm" id="tgCancel">取消</button></div>' +
        '</div>' : '') +
      '<div class="tm-section">' +
      '<div class="card-head">' + icon('list', 17) + '<span class="card-title">我所属的团队（' + teams.length + '）</span></div>' +
      (teams.length ? '<div class="tm-team-list">' + teams.map(x => {
        const xGroups = sortedGroupsOf(x.id);
        return '<div class="tm-team-row"><div class="tm-team-main"><div class="tm-team-name">' + esc(x.name) + ' <span class="pill pill-accent">' + esc(x.role_label || workRoleLabel(x.role)) + '</span></div>' +
        (x.description ? '<div class="muted" style="font-size:12px;margin-top:3px">' + esc(x.description) + '</div>' : '') +
        '<div class="muted" style="font-size:11.5px;margin-top:4px">' + num(x.project_count) + ' 个项目 · ' + xGroups.length + ' 个项目组 · ' + num(x.pending_count) + ' 项待办</div>' +
        '<div class="tm-groups"><div class="tm-groups-head"><span class="muted">项目组</span>' +
        '<button class="btn btn-sm" data-tm-group-add="' + esc(x.id) + '">' + icon('plus', 13) + ' 新增项目组</button></div>' +
        (xGroups.length ? xGroups.map(gr => '<div class="tm-group-row"><div class="tm-group-main">' +
          '<span class="pill ' + (String(gr.schedule_mode || '') === 'serial' ? 'pill-accent' : 'pill-info') + '">' + (String(gr.schedule_mode || '') === 'serial' ? '串行排期' : '并行排期') + '</span>' +
          '<b>' + esc(gr.name) + '</b>' +
          (String(gr.schedule_mode || '') !== 'serial' && num(gr.parallel_limit) > 0 ? '<span class="muted">每批最多 ' + num(gr.parallel_limit) + ' 个</span>' : '') +
          '<span class="muted">' + num(gr.project_count) + ' 个项目</span></div>' +
          '<div class="row" style="gap:4px"><button class="btn btn-sm" data-tm-group-edit="' + esc(gr.id) + '" title="编辑项目组">' + icon('edit', 13) + '</button>' +
          '<button class="btn btn-sm btn-danger" data-tm-group-del="' + esc(gr.id) + '" title="删除项目组">' + icon('trash', 13) + '</button></div></div>').join('')
          : '<div class="muted" style="font-size:12px">该团队下还没有项目组，点击「新增项目组」配置串行 / 并行排期。</div>') +
        '</div></div>' +
        '<div class="row" style="gap:5px;flex-wrap:wrap"><button class="btn btn-sm" data-tm-edit="' + esc(x.id) + '">' + icon('edit', 14) + ' 编辑</button>' +
        '<button class="btn btn-sm btn-danger" data-tm-del="' + esc(x.id) + '">' + icon('trash', 14) + ' 删除</button></div>' +
        '</div>'; }).join('') + '</div>' : '<div class="muted" style="font-size:12.5px">还没有团队，先在上方添加一个。</div>') +
      '</div>' +
      '<div class="tm-section">' +
      '<div class="card-head">' + icon('folder', 17) + '<span class="card-title">项目归属与排期（' + projects.length + '）</span></div>' +
      (projects.length ? '<div class="tm-project-list">' + projects.map(p => '<div class="tm-project-row">' +
        '<div class="tm-project-main"><div class="tm-project-name">' + esc(p.name) + '</div>' +
        '<div class="muted" style="font-size:11.5px">' + esc(p.priority || 'P1') + (p.status === 'archived' ? ' · 已归档' : p.status === 'paused' ? ' · 已暂停' : ' · 进行中') + ' · ' + (p.group_name ? esc(p.group_name) : '未分配项目组') + (num(p.schedule_order) > 0 && p.group_name ? ' · 排期 #' + num(p.schedule_order) : '') + '</div></div>' +
        '<div class="tm-project-controls">' +
        '<select class="select tm-project-select" data-tm-assign-team="' + esc(p.id) + '" aria-label="所属团队">' +
        '<option value="">未分组</option>' +
        teams.map(x => '<option value="' + esc(x.id) + '"' + (String(p.team_id || '') === String(x.id) ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') +
        '</select>' +
        '<select class="select tm-project-select" data-tm-assign-group="' + esc(p.id) + '" aria-label="所属项目组">' + groupOptions(p.team_id, p.group_id) + '</select>' +
        '</div></div>').join('') + '</div>' : '<div class="muted" style="font-size:12.5px">还没有项目。</div>') +
      '</div>' +
      '<div class="modal-foot"><button class="btn" id="tmDone">完成</button></div>' +
      '</div></div>';

    const close = () => { host.innerHTML = ''; };
    const view = state.view === 'projects' ? 'projects' : 'work';
    const refreshModal = async (opts) => {
      const o = opts || {};
      await refreshAll(view);
      await openWorkTeamsModal(o.team || '', o.group || '', o.addGroup || '');
    };
    $('#tmClose').onclick = close;
    $('#tmDone').onclick = close;
    $('#scrim').onclick = (e) => { if (e.target.id === 'scrim') close(); };
    $('#tmSave').onclick = async () => {
      const body = {
        name: ($('#tm_name') ? $('#tm_name').value : '').trim(),
        role: $('#tm_role') ? $('#tm_role').value : 'owner',
        description: ($('#tm_desc') ? $('#tm_desc').value : '').trim()
      };
      if (!body.name) return toast('请填写团队名称', 'err');
      try {
        if (editing) await api('/api/teams/' + editing.id, { method: 'PUT', body });
        else await api('/api/teams', { method: 'POST', body });
        toast(editing ? '团队已保存' : '团队已创建', 'ok');
        await refreshModal();
      } catch (e) { toast('保存失败：' + e.message, 'err'); }
    };
    const cancelEdit = $('#tmCancelEdit');
    if (cancelEdit) cancelEdit.onclick = () => openWorkTeamsModal();
    const tgMode = $('#tg_mode');
    if (tgMode) tgMode.onchange = () => {
      const f = $('#tg_limit_field');
      if (f) f.style.display = tgMode.value === 'serial' ? 'none' : '';
    };
    const tgSave = $('#tgSave');
    if (tgSave) tgSave.onclick = async () => {
      const body = {
        team_id: $('#tg_team') ? $('#tg_team').value : '',
        name: ($('#tg_name') ? $('#tg_name').value : '').trim(),
        description: ($('#tg_desc') ? $('#tg_desc').value : '').trim(),
        schedule_mode: $('#tg_mode') ? $('#tg_mode').value : 'parallel',
        parallel_limit: $('#tg_limit') ? Math.max(0, num($('#tg_limit').value)) : 0
      };
      if (!body.team_id) return toast('请选择所属团队', 'err');
      if (!body.name) return toast('请填写项目组名称', 'err');
      try {
        if (editingGroup) await api('/api/groups/' + editingGroup.id, { method: 'PUT', body });
        else await api('/api/groups', { method: 'POST', body });
        toast(editingGroup ? '项目组已保存' : '项目组已创建', 'ok');
        await refreshModal();
      } catch (e) { toast('保存失败：' + e.message, 'err'); }
    };
    const tgCancel = $('#tgCancel');
    if (tgCancel) tgCancel.onclick = () => openWorkTeamsModal();
    $$('#teamModal [data-tm-edit]').forEach(btn => {
      btn.onclick = () => openWorkTeamsModal(btn.getAttribute('data-tm-edit'));
    });
    $$('#teamModal [data-tm-del]').forEach(btn => {
      btn.onclick = async () => {
        const x = teams.find(v => v.id === btn.getAttribute('data-tm-del'));
        if (!x || !confirm('确定删除团队「' + x.name + '」？项目与任务不会删除，项目会移入未分组；该团队下的项目组也会一并删除。')) return;
        try {
          await api('/api/teams/' + x.id, { method: 'DELETE' });
          toast('团队已删除，项目已移入未分组', 'ok');
          await refreshModal();
        } catch (e) { toast('删除失败：' + e.message, 'err'); }
      };
    });
    $$('#teamModal [data-tm-group-add]').forEach(btn => {
      btn.onclick = () => openWorkTeamsModal('', '', btn.getAttribute('data-tm-group-add'));
    });
    $$('#teamModal [data-tm-group-edit]').forEach(btn => {
      btn.onclick = () => openWorkTeamsModal('', btn.getAttribute('data-tm-group-edit'));
    });
    $$('#teamModal [data-tm-group-del]').forEach(btn => {
      btn.onclick = async () => {
        const gr = groups.find(v => v.id === btn.getAttribute('data-tm-group-del'));
        if (!gr || !confirm('确定删除项目组「' + gr.name + '」？组内项目不会删除，但会变成所属团队下的未分组项目。')) return;
        try {
          await api('/api/groups/' + gr.id, { method: 'DELETE' });
          toast('项目组已删除，组内项目已移出项目组', 'ok');
          await refreshModal();
        } catch (e) { toast('删除失败：' + e.message, 'err'); }
      };
    });
    $$('#teamModal [data-tm-assign-team]').forEach(sel => {
      sel.onchange = async () => {
        const pid = sel.getAttribute('data-tm-assign-team');
        try {
          await api('/api/projects/' + pid, { method: 'PUT', body: { team_id: sel.value, group_id: '' } });
          toast(sel.value ? '已调整项目归属' : '已移入未分组', 'ok');
          await refreshModal();
        } catch (e) { toast('调整失败：' + e.message, 'err'); }
      };
    });
    $$('#teamModal [data-tm-assign-group]').forEach(sel => {
      sel.onchange = async () => {
        const pid = sel.getAttribute('data-tm-assign-group');
        const p = projects.find(v => v.id === pid) || {};
        const gr = groups.find(v => v.id === sel.value);
        const teamId = gr ? String(gr.team_id || '') : String(p.team_id || '');
        try {
          await api('/api/projects/' + pid, { method: 'PUT', body: { team_id: teamId, group_id: sel.value } });
          toast(sel.value ? '已加入项目组' : '已移出项目组', 'ok');
          await refreshModal();
        } catch (e) { toast('调整失败：' + e.message, 'err'); }
      };
    });
  }

  // ---------------- 项目组排期辅助（与服务端 schedule.js 规则一致）----------------
  function projectSchedEnabled(p) {
    const v = p && p.schedule_enabled;
    return !(v === 0 || v === false || String(v) === '0' || String(v) === 'false');
  }
  function sortScheduleProjects(list) {
    const orderOf = (p) => { const n = num(p.schedule_order); return n > 0 ? n : Number.MAX_SAFE_INTEGER; };
    return list.slice().sort((a, b) => {
      const oa = orderOf(a), ob = orderOf(b);
      if (oa !== ob) return oa - ob;
      const ca = String(a.created_at || ''), cb = String(b.created_at || '');
      if (ca !== cb) return ca < cb ? -1 : 1;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
  }
  function schedulePlanFor(projects, group) {
    const all = sortScheduleProjects((projects || []).filter(p => String(p.group_id || '') === String(group.id)));
    const runnable = all.filter(p => projectSchedEnabled(p) && String(p.status || 'active') === 'active');
    const mode = String(group.schedule_mode || '') === 'serial' ? 'serial' : 'parallel';
    const limit = Math.max(0, num(group.parallel_limit));
    const waves = [];
    if (mode === 'serial') runnable.forEach(p => waves.push([p]));
    else {
      const size = limit > 0 ? limit : Math.max(1, runnable.length);
      for (let i = 0; i < runnable.length; i += size) waves.push(runnable.slice(i, i + size));
    }
    const waveOf = {};
    waves.forEach((w, i) => w.forEach(p => { waveOf[p.id] = i + 1; }));
    return { all, runnable, waves, waveOf, mode, limit, skipped: all.length - runnable.length };
  }
  function groupScheduleSummary(projects, group) {
    const plan = schedulePlanFor(projects, group);
    if (!plan.runnable.length) {
      return { plan, text: plan.all.length ? '暂无参与排期的进行中项目' : '暂无参与排期的项目' };
    }
    if (plan.mode === 'serial') {
      return { plan, text: '串行排期：' + plan.waves.map((w, i) => (i + 1) + '. ' + w[0].name).join(' → ') };
    }
    const lim = plan.limit > 0 ? '每批最多 ' + plan.limit + ' 个' : '不限并发';
    return { plan, text: '并行排期（' + lim + '）：' + plan.waves.map((w, i) => '第 ' + (i + 1) + ' 批 ' + w.map(p => p.name).join('、')).join('；') };
  }
  function sortedTeams() {
    return (state.teams || []).slice().sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  }
  function sortedGroups() {
    return (state.groups || []).slice().sort((a, b) => {
      const oa = num(a.sort_order), ob = num(b.sort_order);
      if (oa !== ob) return oa - ob;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });
  }
  function projectCardHtml(p, opt) {
    const o = opt || {};
    const hc = num(p.health) >= 80 ? 'var(--ok)' : num(p.health) >= 60 ? 'var(--info)' : num(p.health) >= 40 ? 'var(--warn)' : 'var(--danger)';
    const recent = p.recent_files || [];
    const fav = isFavoriteProject(p);
    let schedulePill = '';
    if (p.group_id) {
      if (o.sched && o.sched.waveOf[p.id]) {
        schedulePill = '<span class="pill pill-info">' + (o.sched.mode === 'serial' ? '串行 #' : '第 ') + o.sched.waveOf[p.id] + (o.sched.mode === 'serial' ? '' : ' 批') + '</span>';
      } else if (!(projectSchedEnabled(p) && String(p.status || 'active') === 'active')) {
        schedulePill = '<span class="pill">不参与排期</span>';
      }
    }
    let html = '<div class="glass proj-card glass-hover' + (fav ? ' is-fav' : '') + '" id="proj-' + esc(p.id) + '">' +
      '<div class="proj-top">' +
      '<div class="proj-name ellipsis">' + esc(p.name) + '</div>' +
      (o.showTeam !== false && p.team_name ? '<span class="pill">' + esc(p.team_name) + '</span>' : '') +
      (o.showGroup && p.group_name ? '<span class="pill">' + esc(p.group_name) + '</span>' : '') +
      schedulePill +
      '<span class="pill pill-' + (p.priority === 'P0' ? 'p0' : p.priority === 'P1' ? 'p1' : 'p2') + '">' + esc(p.priority) + '</span>' +
      '<div class="proj-actions">' +
      '<button class="btn btn-icon btn-sm fav-btn' + (fav ? ' active' : '') + '" data-fav="' + esc(p.id) + '" title="' + (fav ? '取消收藏' : '收藏') + '" aria-label="' + (fav ? '取消收藏' : '收藏') + '" aria-pressed="' + (fav ? 'true' : 'false') + '">' + icon('star', 15) + '</button>' +
      '<button class="btn btn-icon btn-sm" data-scan="' + esc(p.id) + '" title="立即扫描" aria-label="扫描">' + icon('scan', 15) + '</button>' +
      '<button class="btn btn-icon btn-sm" data-edit="' + esc(p.id) + '" title="编辑" aria-label="编辑">' + icon('edit', 15) + '</button>' +
      '<button class="btn btn-icon btn-sm" data-del="' + esc(p.id) + '" title="删除" aria-label="删除">' + icon('trash', 15) + '</button>' +
      '</div></div>';
    html += '<div class="proj-path mono ellipsis" title="' + esc(p.folder_path) + '">' + esc(p.folder_path) + '</div>';
    if (p.last_commit_msg) {
      html += '<div class="proj-commit"><span style="color:' + 'var(--accent)' + '">' + esc(p.branch || '—') + '</span> · ' +
        esc(p.last_commit_msg) + '<div class="muted" style="margin-top:3px;font-size:11.5px">' + esc(p.rel_commit || p.last_commit_at || '') + '</div></div>';
    } else if (p.is_git === 1 || p.is_git === '1') {
      html += '<div class="proj-commit muted">git 仓库，暂无提交记录</div>';
    } else {
      html += '<div class="proj-commit muted">非 git 仓库，仅按文件变更追踪</div>';
    }
    html += '<div class="proj-metrics">' +
      '<span>文件 <b>' + nfmt(p.file_count) + '</b></span>' +
      '<span>代码行 <b>' + nfmt(p.code_lines) + '</b></span>' +
      '<span>健康 <b style="color:' + hc + '">' + num(p.health) + '</b></span>' +
      (num(p.dirty_count) > 0 ? '<span style="color:var(--warn)">未提交 <b>' + num(p.dirty_count) + '</b></span>' : '') +
      '</div>';
    if (p.auto_summary) {
      html += '<div class="muted" style="font-size:12px;line-height:1.55">' + esc(p.auto_summary) + '</div>';
    }
    if (recent.length) {
      html += '<div class="muted" style="font-size:11.5px">最近改动：' +
        esc(recent.slice(0, 2).map(f => String(f.path).split(/[\\/]/).pop()).join('、')) + '</div>';
    }
    html += '<div class="proj-next" data-next="' + esc(p.id) + '" title="点击编辑下一步计划">' +
      '<span class="proj-next-label">下一步计划</span>' +
      esc(p.next_action || '（点击填写下一步计划）') + '</div>';
    if (p.last_scan_at) {
      html += '<div class="muted" style="font-size:11.5px">上次扫描：' + esc(p.last_scan_at) + '</div>';
    }
    html += '</div>';
    return html;
  }

  // ---------------- 渲染：项目（团队 → 项目组 → 项目，支持串行 / 并行排期）----------------
  function renderProjects() {
    const host = $('#view-projects');
    if (!host) return;
    const allProjects = state.projects || [];
    const teams = sortedTeams();
    const groups = sortedGroups();
    const teamById = {}, groupById = {};
    teams.forEach(t => { teamById[String(t.id)] = t; });
    groups.forEach(g => { groupById[String(g.id)] = g; });
    const kw = String(state.filters.projectKeyword || '').toLowerCase();
    const pr = state.filters.projectPriority || '';
    let teamFilter = state.filters.projectTeam || '';
    let groupFilter = state.filters.projectGroup || '';
    if (teamFilter && !teamById[teamFilter]) { teamFilter = ''; state.filters.projectTeam = ''; }
    if (groupFilter) {
      const g = groupById[groupFilter];
      if (!g || (teamFilter && String(g.team_id || '') !== teamFilter)) { groupFilter = ''; state.filters.projectGroup = ''; }
    }
    const matches = (p) => {
      if (kw && !((p.name || '') + ' ' + (p.folder_path || '') + ' ' + (p.tags || '') + ' ' + (p.group_name || '') + ' ' + (p.team_name || '')).toLowerCase().includes(kw)) return false;
      if (pr && p.priority !== pr) return false;
      if (teamFilter && String(p.team_id || '') !== teamFilter) return false;
      if (groupFilter && String(p.group_id || '') !== groupFilter) return false;
      return true;
    };
    const matched = allProjects.filter(matches);
    const narrow = !!(kw || pr || groupFilter);
    const teamMatches = (p) => !!teamById[String(p.team_id || '')];
    const groupOf = (p) => groupById[String(p.group_id || '')];

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">项目</div>' +
      '<div class="page-sub">共 ' + allProjects.length + ' 个项目 · ' + teams.length + ' 个团队 · ' + groups.length + ' 个项目组' +
      (matched.length !== allProjects.length ? '，筛选出 ' + matched.length + ' 个' : '') + '</div>' +
      '</div><div class="head-actions">' +
      '<button class="btn btn-sm" id="btnProjectTeams" title="创建团队与项目组，调整项目的团队 / 项目组归属">' + icon('users', 15) + ' 团队与项目组</button>' +
      '<button class="btn btn-sm" data-discover title="指定一个总目录，扫描旗下的子项目并批量导入">' + icon('folder', 15) + ' 扫描目录导入</button>' +
      '<button class="btn btn-sm" id="btnScanAll">' + icon('scan', 15) + ' 扫描全部</button>' +
      '<button class="btn btn-primary btn-sm" id="btnNewProject">' + icon('plus', 15) + ' 新增项目</button>' +
      '</div></div>';

    html += '<div class="searchbar">' +
      '<div style="position:relative;flex:1;min-width:180px;display:flex;align-items:center">' +
      '<span style="position:absolute;left:11px;color:var(--text-3);display:flex">' + icon('search', 16) + '</span>' +
      '<input class="input" id="fProjectKw" style="padding-left:36px" placeholder="搜索项目名 / 路径 / 标签 / 项目组" value="' + esc(state.filters.projectKeyword) + '">' +
      '</div>' +
      '<select class="select" id="fProjectTeam"><option value="">全部团队</option>' +
      teams.map(t => '<option value="' + esc(t.id) + '"' + (teamFilter === String(t.id) ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') +
      '</select>' +
      '<select class="select" id="fProjectGroup"><option value="">全部项目组</option>' +
      groups.filter(g => !teamFilter || String(g.team_id || '') === teamFilter).map(g => '<option value="' + esc(g.id) + '"' + (groupFilter === String(g.id) ? ' selected' : '') + '>' + esc(g.name) + '</option>').join('') +
      '</select>' +
      '<select class="select" id="fProjectPri"><option value="">全部优先级</option>' +
      ['P0', 'P1', 'P2'].map(p => '<option value="' + p + '"' + (state.filters.projectPriority === p ? ' selected' : '') + '>' + p + '</option>').join('') +
      '</select></div>';

    const favs = allProjects.filter(isFavoriteProject);
    if (favs.length) {
      html += '<div class="glass card quick-favs" aria-label="收藏项目">' +
        '<span class="quick-favs-label">' + icon('star', 14) + ' 收藏项目</span>' +
        favs.map(p => '<a class="quick-favs-chip" href="#proj-' + esc(p.id) + '" title="' + esc(p.name) + '">' + esc(p.name) + '</a>').join('') +
        '</div>';
    }

    if (!allProjects.length) {
      html += '<div class="glass card">' + emptyState('还没有配置项目',
        '<button class="btn btn-primary btn-sm" id="btnNewProject2">' + icon('plus', 15) + ' 新增第一个项目</button>') + '</div>';
      renderInto(host, html);
      return;
    }

    if (!teams.length) {
      html += '<div class="glass card team-onboard mb16"><div class="row-wrap">' +
        '<div style="flex:1;min-width:220px"><div class="card-title">' + icon('users', 16) + ' 还没有团队与项目组</div>' +
        '<div class="muted mt8" style="font-size:12.5px;line-height:1.6">创建团队并在团队下配置项目组，即可给同组项目安排串行或并行排期。当前所有项目先显示在下方「未分组项目」。</div></div>' +
        '<button class="btn btn-primary btn-sm" id="btnProjectTeamsEmpty">' + icon('plus', 15) + ' 创建团队与项目组</button>' +
        '</div></div>';
    }

    const teamBlocks = [];
    const teamsToShow = teams.filter(t => !teamFilter || String(t.id) === teamFilter);
    teamsToShow.forEach(t => {
      const tid = String(t.id);
      const teamGroups = groups.filter(g => String(g.team_id || '') === tid && (!groupFilter || String(g.id) === groupFilter));
      const teamAllProjects = allProjects.filter(p => String(p.team_id || '') === tid);
      const teamMatched = matched.filter(p => String(p.team_id || '') === tid);
      let groupHtml = '';
      teamGroups.forEach(g => {
        const gid = String(g.id);
        const gProjects = teamMatched.filter(p => String(p.group_id || '') === gid);
        if (narrow && !gProjects.length && groupFilter !== gid) return;
        const summary = groupScheduleSummary(allProjects, g);
        const totalInGroup = allProjects.filter(p => String(p.group_id || '') === gid).length;
        groupHtml += '<div class="glass group-board" data-group="' + esc(gid) + '">' +
          '<div class="group-board-head"><div class="group-board-title-wrap">' +
          '<div class="group-board-title">' + icon('layers', 15) + esc(g.name) +
          '<span class="pill ' + (summary.plan.mode === 'serial' ? 'pill-accent' : 'pill-info') + '">' + (summary.plan.mode === 'serial' ? '串行排期' : '并行排期') + '</span>' +
          (summary.plan.mode === 'parallel' && summary.plan.limit > 0 ? '<span class="pill">并发上限 ' + summary.plan.limit + '</span>' : '') +
          '<span class="pill">' + totalInGroup + ' 个项目</span></div>' +
          (g.description ? '<div class="muted group-desc">' + esc(g.description) + '</div>' : '') +
          '<div class="group-plan">' + esc(summary.text) + (summary.plan.skipped ? '（' + summary.plan.skipped + ' 个不参与）' : '') + '</div>' +
          '</div><div class="group-board-actions">' +
          '<button class="btn btn-sm" data-group-run="' + esc(gid) + '" title="按排期顺序逐个（串行）或分批并发（并行）扫描项目">' + icon('play', 13) + ' 按排期运行</button>' +
          '<button class="btn btn-sm" data-group-edit="' + esc(gid) + '">' + icon('edit', 13) + ' 排期设置</button>' +
          '<button class="btn btn-sm" data-group-add-project="' + esc(gid) + '">' + icon('plus', 13) + ' 项目</button>' +
          '</div></div>' +
          (gProjects.length
            ? '<div class="grid grid-cards">' + gProjects.map(p => projectCardHtml(p, { sched: summary.plan, showTeam: false })).join('') + '</div>'
            : '<div class="group-empty muted">' + (narrow ? '没有匹配的项目' : '这个项目组还没有项目，点击「项目」添加。') + '</div>') +
          '</div>';
      });
      const ungroupedTeamProjects = teamMatched.filter(p => {
        const g = groupOf(p);
        return !g || String(g.team_id || '') !== tid;
      });
      if (ungroupedTeamProjects.length) {
        groupHtml += '<div class="glass group-board group-board-ungrouped" data-group="">' +
          '<div class="group-board-head"><div class="group-board-title-wrap">' +
          '<div class="group-board-title">' + icon('layers', 15) + esc(t.name) + ' · 未分组项目<span class="pill">' + ungroupedTeamProjects.length + ' 个项目</span></div>' +
          '<div class="group-plan">这些项目属于该团队但未加入项目组，不参与项目组排期；可在项目编辑里选择项目组。</div>' +
          '</div></div>' +
          '<div class="grid grid-cards">' + ungroupedTeamProjects.map(p => projectCardHtml(p, { showGroup: false, showTeam: false })).join('') + '</div>' +
          '</div>';
      }
      if (narrow && !groupHtml) return;
      teamBlocks.push('<section class="team-board" data-team="' + esc(tid) + '">' +
        '<div class="glass team-board-head">' +
        '<div class="team-board-main"><div class="team-board-title">' + icon('users', 17) + esc(t.name) +
        (t.role_label || t.role ? '<span class="pill pill-accent">' + esc(t.role_label || workRoleLabel(t.role)) + '</span>' : '') +
        '<span class="pill">' + teamGroups.length + ' 个项目组</span><span class="pill">' + teamAllProjects.length + ' 个项目</span></div>' +
        (t.description ? '<div class="muted team-board-desc">' + esc(t.description) + '</div>' : '') +
        '</div><div class="team-board-actions">' +
        '<button class="btn btn-sm" data-team-add-group="' + esc(tid) + '">' + icon('plus', 13) + ' 新增项目组</button>' +
        '<button class="btn btn-sm" data-team-manage="' + esc(tid) + '">' + icon('edit', 13) + ' 管理</button>' +
        '</div></div>' +
        (groupHtml || '<div class="glass group-board group-board-empty"><div class="group-empty muted">这个团队还没有项目组，点击「新增项目组」开始配置串行 / 并行排期。</div></div>') +
        '</section>');
    });
    if (teamBlocks.length) html += '<div class="team-board-list">' + teamBlocks.join('') + '</div>';

    const unassigned = matched.filter(p => !teamMatches(p));
    if (unassigned.length) {
      html += '<section class="team-board team-board-unassigned" data-team="">' +
        '<div class="glass team-board-head"><div class="team-board-main"><div class="team-board-title">' + icon('users', 17) + '未分组项目' +
        '<span class="pill">' + unassigned.length + ' 个项目</span></div>' +
        '<div class="muted team-board-desc">还没有归属团队；可在项目编辑里选择团队和项目组，参与团队排期。</div></div></div>' +
        '<div class="glass group-board group-board-ungrouped"><div class="grid grid-cards">' +
        unassigned.map(p => projectCardHtml(p, { showGroup: false })).join('') +
        '</div></div></section>';
    }

    if (!teamBlocks.length && !unassigned.length) {
      html += '<div class="glass card">' + emptyState('没有匹配的项目') + '</div>';
    }
    renderInto(host, html);
  }

  // ---------------- 渲染：提交 ----------------
  function renderCommits() {
    const host = $('#view-commits');
    const c = state.commits || { total: 0, items: [] };
    const s = state.commitStats || { series: [], byProject: [] };

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">提交记录</div>' +
      '<div class="page-sub">共 ' + nfmt(c.total) + ' 条提交 · 支持按关键词、项目、作者、日期检索</div>' +
      '</div><div class="head-actions">' +
      '<button class="btn btn-sm" id="btnRefreshCommits">' + icon('refresh', 15) + ' 刷新</button>' +
      '</div></div>';

    html += '<div class="searchbar">' +
      '<div style="position:relative;flex:1;min-width:180px;display:flex;align-items:center">' +
      '<span style="position:absolute;left:11px;color:var(--text-3);display:flex">' + icon('search', 16) + '</span>' +
      '<input class="input" id="fCommitQ" style="padding-left:36px" placeholder="搜索提交信息 / hash" value="' + esc(state.filters.commitQuery) + '">' +
      '</div>' +
      '<select class="select" id="fCommitProj"><option value="">全部项目</option>' +
      projectSelectOptions(state.projects || [], state.filters.commitProject) +
      '</select>' +
      '<input class="input" id="fCommitAuthor" style="min-width:120px" placeholder="作者" value="' + esc(state.filters.commitAuthor) + '">' +
      '<input class="input" type="date" id="fCommitFrom" value="' + esc(state.filters.commitFrom) + '">' +
      '<input class="input" type="date" id="fCommitTo" value="' + esc(state.filters.commitTo) + '">' +
      '<button class="btn btn-sm" id="btnCommitReset">重置</button>' +
      '</div>';

    // 月度柱状图
    html += '<div class="glass card mb16"><div class="card-head">' + icon('commit', 17) + '<span class="card-title">近 12 个月提交量</span></div>' +
      barChart((s.series || []).map(x => ({ label: x.month.slice(5), count: x.count })), { height: 150 }) + '</div>';

    if (!c.items.length) {
      html += '<div class="glass card">' + emptyState(
        c.total === 0 ? '还没有提交记录。扫描 git 项目后会自动入库。' : '没有匹配的提交记录',
        '<button class="btn btn-sm" id="btnScanAll2">' + icon('scan', 15) + ' 立即扫描项目</button>'
      ) + '</div>';
      renderInto(host, html);
      return;
    }

    html += '<div class="glass card"><div class="timeline">';
    c.items.forEach(it => {
      html += '<div class="tl-item">' +
        '<div class="tl-msg">' + esc(it.message) + '</div>' +
        '<div class="tl-meta">' +
        '<span class="tl-hash mono" data-copy="' + esc(it.short_hash || it.hash) + '" title="点击复制">' + esc(it.short_hash || String(it.hash).slice(0, 7)) + '</span>' +
        '<span class="pill">' + esc(it.project_name || '') + '</span>' +
        '<span>' + esc(it.author || '') + '</span>' +
        '<span>' + esc(it.rel || it.date) + '</span>' +
        (num(it.files_changed) > 0 ? '<span class="muted">' + num(it.files_changed) + ' 个文件 · +' + num(it.insertions) + ' / -' + num(it.deletions) + '</span>' : '') +
        '</div></div>';
    });
    html += '</div>';
    if (c.total > c.items.length) {
      html += '<div class="muted" style="text-align:center;padding-top:8px;font-size:12px">仅显示前 ' + c.items.length + ' 条，共 ' + c.total + ' 条，请用筛选条件缩小范围</div>';
    }
    html += '</div>';
    renderInto(host, html);
  }

  // ---------------- 渲染：任务 ----------------
  // 已完成满 3 天的任务，即使服务端尚未回写 archived，前端也按已归档处理（默认列表隐藏）
  const TASK_ARCHIVE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
  function isTaskArchived(t, nowMs) {
    if (!t) return false;
    if (t.status === 'archived') return true;
    if (t.status !== 'done') return false;
    const raw = t.completed_at || t.updated_at || t.created_at;
    if (!raw) return false;
    let d = new Date(String(raw).replace(/-/g, '/'));
    if (isNaN(d.getTime())) d = new Date(raw);
    if (isNaN(d.getTime())) return false;
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    return now - d.getTime() >= TASK_ARCHIVE_AFTER_MS;
  }
  function effectiveTaskStatus(t) {
    return isTaskArchived(t) ? 'archived' : ((t && t.status) || 'todo');
  }

  function renderTasks() {
    const host = $('#view-tasks');
    const today = todayStr();
    const allTasks = state.tasks || [];
    const archivedCount = allTasks.filter(t => isTaskArchived(t)).length;
    let list = allTasks.filter(t => !isTaskArchived(t));
    const fs = state.filters.taskStatus;

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">任务调度</div>' +
      '<div class="page-sub">共 ' + list.length + ' 个任务' +
      (archivedCount ? ' · 已归档 ' + archivedCount + ' 个（在「灵感」页查看归档）' : '') +
      ' · 点击任务卡片生成提示词并派发</div>' +
      '</div><div class="head-actions">' +
      '<button class="btn btn-sm" id="btnNightRun">' + icon('clock', 15) + ' 立即执行</button>' +
      '<button class="btn btn-primary btn-sm" id="btnNewTask">' + icon('plus', 15) + ' 新建任务</button>' +
      '</div></div>';

    if (fs === 'archived') list = allTasks.filter(t => isTaskArchived(t));
    else if (fs) list = list.filter(t => effectiveTaskStatus(t) === fs);

    // 空列表提前返回：原实现是先把 4 列看板拼完、再发现没任务把整段 html 扔掉重拼 ——
    // 白做一遍字符串拼接，也让「空态」这段逻辑读起来像事后补丁。
    // 判空用的是 state.tasks（未筛选），所以「筛选后为空」仍走看板（各列显示「暂无」），行为不变。
    if (!allTasks.length) {
      renderInto(host, '<div class="page-head"><div><div class="page-title">任务调度</div></div></div>' +
        '<div class="glass card">' + emptyState('还没有任务', '<button class="btn btn-primary btn-sm" id="btnNewTask2">' + icon('plus', 15) + ' 新建第一个任务</button>') + '</div>');
      return;
    }

    const cols = [
      { key: 'todo', title: '待办', color: 'var(--text-3)' },
      { key: 'doing', title: '进行中', color: 'var(--info)' },
      { key: 'done', title: '已完成', color: 'var(--ok)' },
      { key: 'blocked', title: '阻塞', color: 'var(--danger)' }
    ];

    html += '<div class="kanban">';
    cols.forEach(col => {
      const items = list.filter(t => effectiveTaskStatus(t) === col.key);
      html += '<div class="glass kb-col">' +
        '<div class="kb-head"><span style="width:8px;height:8px;border-radius:50%;background:' + col.color + '"></span>' +
        '<span class="kb-title">' + col.title + '</span><span class="spacer"></span>' +
        '<span class="kb-count">' + items.length + '</span></div>';
      if (!items.length) {
        html += '<div class="muted" style="text-align:center;padding:18px 4px;font-size:12px">暂无</div>';
      }
      items.forEach(t => {
        const overdue = effectiveTaskStatus(t) !== 'done' && effectiveTaskStatus(t) !== 'archived' && t.due && t.due < today;
        html += '<div class="task-card" data-open-task="' + esc(t.id) + '">' +
          '<div class="task-title">' + esc(t.title) + '</div>' +
          '<div class="task-meta">' +
          '<span class="pill pill-' + (t.priority === 'P0' ? 'p0' : t.priority === 'P1' ? 'p1' : 'p2') + '">' + esc(t.priority || 'P2') + '</span>' +
          '<span class="pill">' + esc(t.project_name || '') + '</span>' +
          (num(t.run_count) > 0 ? '<span class="pill pill-accent">已执行 ' + num(t.run_count) + ' 次</span>' : '') +
          '</div>' +
          (t.due ? '<div class="task-due' + (overdue ? ' overdue' : '') + '">' + (overdue ? '已逾期 ' + Math.abs(daysDiff(t.due, today)) + ' 天 · ' : '截止 ') + esc(t.due) + '</div>' : '') +
          '<div class="task-card-foot">' +
          '<button type="button" class="btn btn-sm task-archive-btn" data-archive-task="' + esc(t.id) + '" title="归档任务" aria-label="归档任务">' +
          icon('archive', 13) + ' 归档</button>' +
          '</div>' +
          '</div>';
      });
      html += '</div>';
    });
    html += '</div>';
    renderInto(host, html);
  }

  // ---------------- 渲染：灵感捕捉 ----------------
  const INSP_KIND = {
    bug: { label: 'Bug', icon: 'alert' },
    todo: { label: 'ToDo', icon: 'list' },
    note: { label: '备注', icon: 'edit' }
  };
  const INSP_TASK_TYPE = { bug: '缺陷', requirement: '需求', refactor: '重构 / 架构', research: '调研', other: '其他' };
  /** 灵感归档区当前项目 / 分类下可操作的任务（过滤规则与列表渲染一致：排除已归档任务） */
  function inspTaskList(pid, tab) {
    const base = (state.tasks || []).filter(t => t.project_id === pid && !isTaskArchived(t));
    if (tab === 'bug') return base.filter(t => t.type === 'bug');
    if (tab === 'todo') return base.filter(t => t.type !== 'bug');
    return [];
  }

  function renderInspiration() {
    const host = $('#view-inspiration');
    if (!host) return;
    const ins = state.inspiration || {};
    const projects = state.projects || [];
    const ai = ins.ai || { available: false, label: 'AI 状态未知', reason: '尚未读取到 AI 后端信息' };
    const draft = String(ins.draft || '');
    const canSubmit = ai.available && projects.length > 0 && !ins.submitting;

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">灵感捕捉</div>' +
      '<div class="page-sub">把 bug、功能想法、架构优化或零散备注交给 AI，自动归入对应项目的执行清单</div>' +
      '</div><div class="head-actions">' +
      '<span class="insp-ai-pill ' + (ai.available ? 'is-ok' : 'is-bad') + '" title="' + esc(ai.reason || ai.label || '') + '">' +
      '<i></i>' + esc(ai.label || 'AI 状态未知') + '</span>' +
      '</div></div>';

    html += '<div class="insp-guide">' +
      '<span class="insp-guide-item insp-guide-bug">' + icon('alert', 15) + '<b>缺陷</b> → Bug 追踪</span>' +
      '<span class="insp-guide-item insp-guide-todo">' + icon('list', 15) + '<b>功能 / 架构想法</b> → ToDo 执行</span>' +
      '<span class="insp-guide-item insp-guide-note">' + icon('edit', 15) + '<b>零散信息</b> → 备注</span>' +
      '</div>';

    html += '<div class="glass insp-capture">' +
      '<div class="insp-capture-head"><div class="insp-capture-title">' + icon('bulb', 19) + ' 想到什么就写什么</div>' +
      '<span class="insp-count" id="insCount">' + draft.length + ' / 8000</span></div>' +
      '<textarea class="textarea insp-textarea" id="insText" maxlength="8000" spellcheck="false" aria-label="灵感内容" ' +
      'placeholder="例如：任务页切换筛选后列表会闪一下；另外，希望目标队列支持导出；记得下周补移动端截图。\n不用分类，直接写。">' + esc(draft) + '</textarea>' +
      '<div class="insp-capture-foot">' +
      '<div class="insp-hint-field"><label class="field-label" for="insHint">归属项目</label>' +
      '<select class="select" id="insHint">' +
      '<option value="">自动识别（按项目名称与内容匹配）</option>' +
      projectSelectOptions(projects, ins.hint) +
      '</select></div>' +
      '<button type="button" class="btn btn-primary insp-submit" id="btnInsSubmit"' + (canSubmit ? '' : ' disabled') + '>' +
      icon('wand', 16) + (ins.submitting ? ' AI 解析中…' : ' 解析并归档') + '</button>' +
      '</div>' +
      '<div class="insp-capture-meta"><span><kbd>Enter</kbd> 提交 · <kbd>Shift</kbd> / <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Enter</kbd> 换行</span><span>当前模型只负责归类，不会修改项目代码</span></div>' +
      (!ai.available
        ? '<div class="insp-warning">' + icon('alert', 16) + '<span><b>AI 暂不可用：</b>' + esc(ai.reason || '未配置可用模型') + '</span></div>'
        : (!projects.length ? '<div class="insp-warning">' + icon('alert', 16) + '<span><b>还没有项目：</b>先在「项目」页创建项目，AI 才有可归档的位置。</span></div>' : '')) +
      '</div>';

    // 项目归档：复用 tasks / project_notes，按项目与三个分类展示
    const pid = ins.projectId || '';
    const project = projects.find(p => p.id === pid) || null;
    const newest = (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''));
    const allTasks = state.tasks || [];
    const archivedTasks = allTasks.filter(t => isTaskArchived(t));
    const projectTasks = allTasks.filter(t => t.project_id === pid && !isTaskArchived(t));
    const bugTasks = projectTasks.filter(t => t.type === 'bug').slice().sort(newest);
    const todoTasks = projectTasks.filter(t => t.type !== 'bug').slice().sort(newest);
    const projectNotes = (ins.notes || []).filter(n => n.project_id === pid).slice().sort(newest);
    const tab = ['bug', 'todo', 'note'].includes(ins.tab) ? ins.tab : 'bug';
    const currentTasks = tab === 'bug' ? bugTasks : tab === 'todo' ? todoTasks : [];
    const selSet = {};
    (Array.isArray(ins.selected) ? ins.selected : []).forEach(id => { selSet[String(id)] = true; });
    ins.selected = currentTasks.filter(t => selSet[String(t.id)]).map(t => String(t.id));
    const selectedCount = ins.selected.length;
    const allSelected = currentTasks.length > 0 && selectedCount === currentTasks.length;
    const someSelected = selectedCount > 0 && !allSelected;
    let insSomeSelected = false;
    const fromInsp = {};
    (ins.records || []).forEach(rec => (rec.items || []).forEach(it => {
      if (it.target_id) fromInsp[String(it.target_id)] = true;
    }));

    html += '<div class="glass insp-archive">' +
      '<div class="insp-section-head"><div><div class="insp-section-title">' + icon('target', 17) + ' 项目归档</div>' +
      '<div class="hint">AI 自动写入的清单 · Bug / ToDo 可直接打开任务执行面板</div></div>' +
      '<div class="insp-archive-tools">' +
      (projects.length ? '<select class="select insp-project-select" id="insProject" aria-label="选择归档项目">' +
        projectSelectOptions(projects, pid) +
        '</select>' + projectSortSelectHtml('insProjectSort') : '') +
      '<button type="button" class="btn ins-archive-btn" id="btnInsArchive" aria-label="查看归档">' +
      icon('archive', 16) +
      (archivedTasks.length ? '<span class="ins-archive-count">' + archivedTasks.length + '</span>' : '') +
      '<span class="ins-archive-label">查看归档</span>' +
      '</button>' +
      '</div>' +
      '</div>';

    if (!projects.length || !project) {
      html += emptyState('还没有项目。先在「项目」页创建项目，AI 才能把灵感归档到 Bug、ToDo 与备注列表。');
    } else {
      insSomeSelected = someSelected;
      const tabs = [
        ['bug', 'Bug 追踪', bugTasks.length],
        ['todo', 'ToDo 执行', todoTasks.length],
        ['note', '备注信息', projectNotes.length]
      ];
      html += '<div class="insp-tabs" role="tablist" aria-label="项目归档分类">' + tabs.map(x =>
        '<button type="button" role="tab" aria-selected="' + (tab === x[0]) + '" class="insp-tab' + (tab === x[0] ? ' active' : '') + '" data-ins-tab="' + x[0] + '">' +
        esc(x[1]) + '<span>' + x[2] + '</span></button>').join('') + '</div>';
      if (tab !== 'note' && currentTasks.length) {
        html += '<div class="insp-bulkbar" role="group" aria-label="批量操作">' +
          '<label class="insp-check-all"><input type="checkbox" id="insSelectAll"' + (allSelected ? ' checked' : '') + (ins.batchBusy ? ' disabled' : '') + '><span>全选</span></label>' +
          '<span class="insp-bulk-count">已选 ' + selectedCount + ' / ' + currentTasks.length + '</span>' +
          (selectedCount
            ? '<span class="spacer"></span>' +
              '<button type="button" class="btn btn-sm" id="btnInsBatchDoing"' + (ins.batchBusy ? ' disabled' : '') + '>' + icon('play', 14) + ' 标记进行中</button>' +
              '<button type="button" class="btn btn-sm" id="btnInsBatchDone"' + (ins.batchBusy ? ' disabled' : '') + '>' + icon('check', 14) + ' 标记完成</button>' +
              '<button type="button" class="btn btn-sm" id="btnInsBatchClear"' + (ins.batchBusy ? ' disabled' : '') + '>取消选择</button>'
            : '') +
          '</div>';
      }

      const taskCard = (t, isBug) => {
        const pr = ['P0', 'P1', 'P2'].includes(t.priority) ? t.priority : 'P2';
        const tid = String(t.id);
        const checked = !!selSet[tid];
        return '<div class="insp-card insp-card-task insp-card-selectable' + (checked ? ' is-selected' : '') + '">' +
          '<label class="insp-task-check" title="选择此任务">' +
          '<input type="checkbox" data-ins-check="' + esc(tid) + '"' + (checked ? ' checked' : '') + (ins.batchBusy ? ' disabled' : '') + ' aria-label="选择此任务">' +
          '</label>' +
          '<button type="button" class="insp-card-main" data-open-task="' + esc(t.id) + '" title="打开任务执行面板">' +
          '<div class="insp-card-top"><span class="insp-card-title">' + esc(t.title) + '</span><span class="spacer"></span>' +
          '<span class="pill pill-' + pr.toLowerCase() + '">' + esc(pr) + '</span></div>' +
          (t.goal ? '<div class="insp-card-detail clamp2">' + esc(t.goal) + '</div>' : '') +
          '<div class="insp-card-foot">' +
          '<span class="insp-status insp-status-' + esc(t.status || 'todo') + '">' + esc(statusLabel(t.status)) + '</span>' +
          '<span class="pill">' + esc(isBug ? 'Bug' : (INSP_TASK_TYPE[t.type] || t.type || '任务')) + '</span>' +
          (fromInsp[String(t.id)] ? '<span class="pill pill-accent">来自灵感</span>' : '') +
          '<span class="spacer"></span><span class="muted">' + esc(relTime(t.created_at || '')) + '</span>' +
          '</div></button></div>';
      };

      let listHtml = '';
      if (tab === 'bug') {
        listHtml = bugTasks.map(t => taskCard(t, true)).join('') ||
          emptyState('这个项目还没有 Bug。在输入框描述你遇到的问题，AI 会归入这里。');
      } else if (tab === 'todo') {
        listHtml = todoTasks.map(t => taskCard(t, false)).join('') ||
          emptyState('这个项目还没有 ToDo。写下希望增加的功能或架构优化方向，AI 会归入这里。');
      } else {
        listHtml = projectNotes.map(n => {
          const content = String(n.content || '');
          const long = content.length > 180;
          return '<div class="insp-card insp-card-note">' +
            '<div class="insp-card-top"><span class="insp-card-title">' + esc(n.title) + '</span><span class="spacer"></span>' +
            '<button type="button" class="btn btn-icon btn-sm btn-danger" data-ins-delnote="' + esc(n.id) + '" title="删除备注" aria-label="删除备注">' + icon('trash', 14) + '</button></div>' +
            '<div class="insp-card-detail' + (long ? ' clamp2' : ' insp-pre-wrap') + '">' + esc(long ? content.slice(0, 180) + '…' : content) + '</div>' +
            (long ? '<details class="insp-note-details"><summary>展开完整备注</summary><div class="insp-note-full">' + esc(content) + '</div></details>' : '') +
            '<div class="insp-card-foot"><span class="pill">备注</span>' +
            (n.source_inspiration_id ? '<span class="pill pill-accent">来自灵感</span>' : '') +
            '<span class="spacer"></span><span class="muted">' + esc(relTime(n.created_at || '')) + '</span></div>' +
            '</div>';
        }).join('') || emptyState('这个项目还没有备注。背景、约束或零散念头可以交给 AI，它会记在这里。');
      }
      html += '<div class="insp-archive-list" role="tabpanel">' + listHtml + '</div>';
    }
    html += '</div>';

    // 捕捉记录：原文、模型、结果和错误都可追溯
    const records = (ins.records || []).slice(0, 30);
    html += '<div class="insp-history"><div class="insp-section-head"><div>' +
      '<div class="insp-section-title">' + icon('clock', 17) + ' 捕捉记录</div>' +
      '<div class="hint">保留原文、模型与归类结果；失败的记录可直接重试</div></div>' +
      (records.length ? '<span class="muted" style="font-size:12px">最近 ' + records.length + ' 条</span>' : '') +
      '</div>';
    if (!records.length) {
      html += '<div class="glass card">' + emptyState('还没有捕捉记录。写下第一条灵感，AI 会把它送回正确的项目清单。') + '</div>';
    } else {
      records.forEach((rec, idx) => {
        const status = rec.status || 'failed';
        const stMeta = status === 'done' ? { label: '已归档', cls: 'pill-ok' }
          : status === 'analyzing' ? { label: '解析中', cls: 'pill-info' }
            : { label: '失败', cls: 'pill-danger' };
        const isOpen = (ins.openId && ins.openId === rec.id) || (!ins.openId && idx === 0);
        const raw = String(rec.raw_text || '');
        let body = '<div class="insp-history-block"><div class="insp-history-label">原文</div><div class="insp-history-raw">' + esc(raw) + '</div></div>';
        if (status === 'done') {
          const items = rec.items || [];
          body += '<div class="insp-history-block"><div class="insp-history-label">AI 总览</div>' +
            '<div class="insp-history-overview">' + esc(rec.summary || '（未提供总览）') + '</div></div>';
          if (items.length) {
            body += '<div class="insp-result-list">' + items.map(it => {
              const k = INSP_KIND[it.kind] || { label: it.kind || '未知', icon: 'list' };
              return '<div class="insp-result-row">' +
                '<span class="insp-kind insp-kind-' + esc(it.kind || '') + '">' + icon(k.icon, 13) + ' ' + esc(k.label) + '</span>' +
                '<div class="insp-result-main"><div class="insp-result-title">' + esc(it.title) +
                ' <span class="muted" style="font-weight:400">· ' + esc(it.project_name || '') + '</span></div>' +
                (it.reason ? '<div class="insp-result-reason">' + esc(it.reason) + '</div>' : '') +
                '<div class="insp-result-meta">' +
                (it.kind !== 'note' && it.priority ? '<span class="pill pill-' + it.priority.toLowerCase() + '">' + esc(it.priority) + '</span>' : '') +
                (it.task_type ? '<span class="pill">' + esc(INSP_TASK_TYPE[it.task_type] || it.task_type) + '</span>' : '') +
                (it.target_exists === false
                  ? '<span class="pill pill-danger">目标已删除</span>'
                  : (it.kind !== 'note' && it.target_id ? '<button type="button" class="insp-linkbtn" data-ins-gotask="' + esc(it.target_id) + '">打开任务 →</button>' : '')) +
                '</div></div></div>';
            }).join('') + '</div>';
          } else {
            body += '<div class="insp-empty-note">这次归档的条目已随项目删除；原始捕捉记录仍然保留。</div>';
          }
          const meta = [rec.channel, rec.provider, rec.model].filter(Boolean).join(' · ');
          if (meta) body += '<div class="insp-history-meta">' + esc(meta) + '</div>';
        } else if (status === 'failed') {
          body += '<div class="insp-history-error">' + icon('alert', 15) + '<span>' + esc(rec.error || '解析失败') + '</span></div>' +
            '<div class="insp-history-actions"><button type="button" class="btn btn-sm" data-ins-retry="' + esc(rec.id) + '"' +
            (ai.available ? '' : ' disabled title="AI 当前不可用"') + '>' + icon('refresh', 14) + ' 重试解析</button></div>';
        } else {
          body += '<div class="insp-history-pending">' + icon('clock', 15) + ' AI 正在解析这条灵感…</div>';
        }
        html += '<details class="glass insp-history-item"' + (isOpen ? ' open' : '') + '>' +
          '<summary class="insp-history-summary"><span class="pill ' + stMeta.cls + '">' + stMeta.label + '</span>' +
          '<span class="insp-history-text">' + esc(raw.replace(/\s+/g, ' ').slice(0, 160)) + '</span>' +
          '<span class="muted insp-history-time">' + esc(relTime(rec.created_at || '') || rec.created_at || '') + '</span></summary>' +
          '<div class="insp-history-body">' + body + '</div></details>';
      });
    }
    html += '</div>';

    host.innerHTML = html;
    const insSelectAllBox = $('#insSelectAll');
    if (insSelectAllBox) { try { insSelectAllBox.indeterminate = insSomeSelected; } catch (e) { } }
    reportDshHold();
  }

  /** 已归档任务列表弹窗：跨项目展示所有已归档任务，可打开详情或恢复到待办 */
  function openArchiveModal() {
    const archived = (state.tasks || []).filter(t => isTaskArchived(t))
      .slice()
      .sort((a, b) => String(b.archived_at || b.updated_at || b.created_at || '').localeCompare(String(a.archived_at || a.updated_at || a.created_at || '')));
    const projects = state.projects || [];
    const projectName = (id) => {
      const p = projects.find(x => x.id === id);
      return p ? p.name : '未关联项目';
    };
    const listHtml = archived.length
      ? '<div class="arch-list">' + archived.map(t => {
          const pr = ['P0', 'P1', 'P2'].includes(t.priority) ? t.priority : 'P2';
          const typeLabel = t.type === 'bug' ? 'Bug' : (INSP_TASK_TYPE[t.type] || t.type || '任务');
          return '<div class="arch-item">' +
            '<button type="button" class="arch-main" data-arch-open="' + esc(t.id) + '">' +
            '<span class="arch-title">' + esc(t.title) + '</span>' +
            '<span class="arch-meta">' +
            '<span class="pill pill-' + pr.toLowerCase() + '">' + esc(pr) + '</span>' +
            '<span class="pill">' + esc(projectName(t.project_id)) + '</span>' +
            '<span class="pill">' + esc(typeLabel) + '</span>' +
            ((t.archived_at || t.updated_at) ? '<span class="muted" title="归档时间">' + esc(relTime(t.archived_at || t.updated_at) || fmtDate(t.archived_at || t.updated_at)) + '</span>' : '') +
            '</span></button>' +
            '<button type="button" class="btn btn-sm arch-restore" data-arch-restore="' + esc(t.id) + '" aria-label="恢复到待办" title="恢复到待办">' +
            icon('refresh', 14) + ' 恢复</button>' +
            '</div>';
        }).join('') + '</div>'
      : emptyState('还没有已归档的任务');
    const sub = archived.length
      ? '共 ' + archived.length + ' 条已归档任务 · 点击任务查看详情，或恢复到待办'
      : '在任务卡片或任务详情中点击「归档」，归档后的任务会出现在这里';
    const html = '<div class="scrim" id="scrim"><div class="modal arch-modal">' +
      '<div class="modal-head"><span class="modal-title">' + icon('archive', 18) + ' 已归档任务</span>' +
      '<span class="spacer"></span><button type="button" class="btn btn-icon btn-sm" id="mClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="muted arch-sub">' + esc(sub) + '</div>' +
      listHtml +
      '<div class="modal-foot"><button type="button" class="btn" id="mCancel">关闭</button></div>' +
      '</div></div>';
    $('#modalHost').innerHTML = html;
    const close = () => { $('#modalHost').innerHTML = ''; };
    $('#mClose').onclick = close;
    $('#mCancel').onclick = close;
    $('#scrim').onclick = (e) => { if (e.target.id === 'scrim') close(); };
  }

  /** 批量把所选任务标记为进行中 / 已完成：只改 status，其他字段与未选中任务保持不动 */
  async function batchMarkInspiration(status) {
    const ins = state.inspiration || {};
    if (ins.batchBusy) return;
    const targetStatus = status === 'doing' ? 'doing' : status === 'done' ? 'done' : '';
    if (!targetStatus) return;
    const pid = ins.projectId || '';
    const tab = ins.tab === 'bug' || ins.tab === 'todo' ? ins.tab : '';
    if (!pid || !tab) return toast('请先勾选要操作的任务', 'err');
    const selMap = {};
    (Array.isArray(ins.selected) ? ins.selected : []).forEach(id => { selMap[String(id)] = true; });
    const targets = inspTaskList(pid, tab).filter(t => selMap[String(t.id)]);
    if (!targets.length) return toast('请先勾选要操作的任务', 'err');
    ins.batchBusy = true;
    renderInspiration();
    const failed = [];
    let okCount = 0;
    for (const t of targets) {
      try {
        await api('/api/tasks/' + encodeURIComponent(t.id), { method: 'PUT', body: { status: targetStatus } });
        okCount++;
      } catch (e) {
        failed.push({ id: String(t.id), error: (e && e.message) || '未知错误' });
      }
    }
    ins.batchBusy = false;
    ins.selected = failed.map(x => x.id);
    if (!failed.length) {
      toast((targetStatus === 'doing' ? '已标记进行中 ' : '已标记完成 ') + okCount + ' 项', 'ok');
    } else if (okCount > 0) {
      toast('已标记 ' + okCount + ' 项，' + failed.length + ' 项失败：' + failed[0].error, 'err');
    } else {
      toast('标记失败：' + failed[0].error, 'err');
    }
    await refreshAll('inspiration');
  }

  /**
   * 自动识别（未手动指定归属项目）成功后，归档区应切到本次识别到的项目。
   * 一条灵感可能被拆到多个项目：取条目最多的项目，并列时取 items 中先出现的；
   * 没有任何匹配到现有项目的条目 → 返回空串，调用方保持当前（默认）显示。
   */
  function pickInspirationProject(items) {
    const counts = {};
    const order = [];
    (items || []).forEach(it => {
      const pid = String((it && it.project_id) || '');
      if (!pid) return;
      if (!(state.projects || []).some(p => String(p.id) === pid)) return;
      if (!counts[pid]) { counts[pid] = 0; order.push(pid); }
      counts[pid] += 1;
    });
    let best = '', bestCount = 0;
    order.forEach(pid => { if (counts[pid] > bestCount) { best = pid; bestCount = counts[pid]; } });
    return best;
  }

  async function submitInspiration() {
    const ins = state.inspiration;
    if (ins.submitting) return;
    const text = String(ins.draft || '').trim();
    if (!text) return toast('先写下一条灵感', 'err');
    if (text.length > 8000) return toast('灵感内容不能超过 8000 个字符', 'err');
    if (!state.projects || !state.projects.length) return toast('请先创建至少一个项目', 'err');
    if (!ins.ai || !ins.ai.available) return toast('AI 暂不可用：' + ((ins.ai && ins.ai.reason) || '未配置可用模型'), 'err');

    ins.submitting = true;
    const btn = $('#btnInsSubmit');
    if (btn) { btn.disabled = true; btn.innerHTML = icon('clock', 16) + ' AI 解析中…'; }
    let r = null, err = null;
    try {
      r = await api('/api/inspirations', { method: 'POST', body: { text, project_id: ins.hint || '' } });
    } catch (e) { err = e; }
    ins.submitting = false;

    if (r) {
      ins.draft = '';
      saveInspirationDraft('');
      reportDshHold();
      ins.openId = (r.record && r.record.id) || '';
      if (ins.hint && (state.projects || []).some(p => p.id === ins.hint)) {
        ins.projectId = ins.hint;
        rememberHotProject(ins.hint);
      } else {
        const autoProject = pickInspirationProject(r.items);
        if (autoProject) {
          ins.projectId = autoProject;
          rememberHotProject(autoProject);
        }
      }
      ins.hint = '';
      const c = { bug: 0, todo: 0, note: 0 };
      (r.items || []).forEach(it => { if (c[it.kind] !== undefined) c[it.kind]++; });
      const parts = [];
      if (c.bug) parts.push(c.bug + ' 个 Bug');
      if (c.todo) parts.push(c.todo + ' 条 ToDo');
      if (c.note) parts.push(c.note + ' 条备注');
      toast('已归档：' + (parts.join('、') || '归类完成'), 'ok');
    } else {
      ins.openId = '';
      toast('解析失败：' + ((err && err.message) || '未知错误'), 'err');
    }
    await refreshAll('inspiration');
  }

  async function retryInspiration(id, btn) {
    const ins = state.inspiration;
    if (!ins.ai || !ins.ai.available) return toast('AI 暂不可用：' + ((ins.ai && ins.ai.reason) || '未配置可用模型'), 'err');
    if (btn) { btn.disabled = true; btn.innerHTML = icon('clock', 14) + ' 重试中…'; }
    let r = null, err = null;
    try { r = await api('/api/inspirations/' + id + '/retry', { method: 'POST', body: {} }); }
    catch (e) { err = e; }
    if (r) {
      ins.openId = id;
      const autoProject = pickInspirationProject(r.items);
      if (autoProject) { ins.projectId = autoProject; rememberHotProject(autoProject); }
      toast('重试成功：已归档 ' + ((r.items || []).length) + ' 条', 'ok');
    } else {
      toast('重试失败：' + ((err && err.message) || '未知错误'), 'err');
    }
    await refreshAll('inspiration');
  }

  /** 在灵感输入框光标/选区处插入换行（Chromium 对 Ctrl/Cmd+Enter 不产生原生换行，需手动插入并同步草稿） */
  function insertInspirationNewline(ta) {
    if (!ta) return;
    if (ta.value.length - (ta.selectionEnd - ta.selectionStart) >= 8000) return; // 不越过输入框上限
    // 优先走编辑命令：能进入浏览器撤销栈，并自动触发 input 事件同步草稿与字数
    let inserted = false;
    try { inserted = document.execCommand('insertText', false, '\n'); } catch (e) { inserted = false; }
    if (inserted) return;
    // 兜底：老浏览器不支持 insertText 时直接改值并补发 input
    const start = ta.selectionStart, end = ta.selectionEnd;
    ta.setRangeText('\n', start, end, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true })); // 让草稿与字数计数同步
  }

  // ---------------- 渲染：用户反馈（v2.1） ----------------
  // ---------------- 渲染：甘特图与会议纪要（v2.2） ----------------
  const GANTT_STATUS = { todo: '待开始', doing: '进行中', done: '已完成', blocked: '阻塞' };
  const GANTT_STATUS_PILL = { todo: '', doing: 'pill-info', done: 'pill-ok', blocked: 'pill-danger' };
  const GANTT_ACTION = { create: '新增', update: '调整', delete: '删除' };
  const GANTT_FIELD_LABEL = { title: '标题', start_date: '开始日期', end_date: '结束日期', progress: '进度', status: '状态', note: '备注' };
  const MEET_KIND = {
    progress: { label: '进展', cls: 'plan-kind-progress' },
    plan_change: { label: '计划变更', cls: 'plan-kind-change' },
    decision: { label: '决策', cls: 'plan-kind-decision' },
    risk: { label: '风险', cls: 'plan-kind-risk' }
  };
  const GANTT_TASK_FIELDS = ['title', 'start_date', 'end_date', 'progress', 'status', 'note'];

  function newMeetingDraft(projectId) {
    return { projectId: projectId || '', title: '', date: todayStr(), attendees: '', text: '', source: '' };
  }
  function saveMeetingDraft() {
    try {
      const gs = state.gantt;
      const d = gs && gs.meetingDraft;
      if (d && String(d.text || '').trim()) localStorage.setItem('pm_meet_draft', JSON.stringify(d));
      else localStorage.removeItem('pm_meet_draft');
    } catch (e) { }
  }
  function readMeetingDraft() {
    try {
      const raw = localStorage.getItem('pm_meet_draft');
      if (!raw) return null;
      const d = JSON.parse(raw);
      if (!d || typeof d !== 'object' || typeof d.text !== 'string') return null;
      return d;
    } catch (e) { return null; }
  }
  function safeParseJson(s, fallback) {
    try { const v = JSON.parse(String(s || '')); return v === null || v === undefined ? fallback : v; }
    catch (e) { return fallback; }
  }
  function ganttDateMs(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return NaN;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  function ganttFieldText(field, value) {
    const v = value === undefined || value === null ? '' : String(value);
    if (field === 'progress') return v === '' ? '—' : v + '%';
    if (field === 'status') return GANTT_STATUS[v] || v || '—';
    return v || '—';
  }
  function ganttDiff(before, after) {
    const a = before || {}, b = after || {};
    const out = [];
    GANTT_TASK_FIELDS.forEach(f => {
      const av = a[f] === undefined || a[f] === null ? '' : String(a[f]);
      const bv = b[f] === undefined || b[f] === null ? '' : String(b[f]);
      if (av !== bv) out.push({ field: f, label: GANTT_FIELD_LABEL[f], before: av, after: bv });
    });
    return out;
  }

  /** 甘特图：左侧任务列表 + 右侧按周围对齐的时间轴（纯 HTML/CSS，无外部依赖） */
  function ganttChartHtml(tasks) {
    const DAY = 86400000;
    const list = tasks.slice().sort((a, b) => String(a.start_date || '').localeCompare(String(b.start_date || '')) || (num(a.sort_order) - num(b.sort_order)) || String(a.created_at || '').localeCompare(String(b.created_at || '')));
    let min = Infinity, max = -Infinity;
    list.forEach(t => {
      const s = ganttDateMs(t.start_date), e = ganttDateMs(t.end_date);
      if (!isNaN(s)) min = Math.min(min, s);
      if (!isNaN(e)) max = Math.max(max, e);
    });
    if (!isFinite(min) || !isFinite(max)) return emptyState('任务缺少合法日期，无法绘制甘特图');
    const start = min - ((new Date(min).getUTCDay() + 6) % 7) * DAY;
    const end = max + (6 - ((new Date(max).getUTCDay() + 6) % 7)) * DAY;
    let total = Math.round((end - start) / DAY) + 1;
    if (total > 3660) total = 3660;
    const weeks = Math.max(1, Math.ceil(total / 7));
    const pxWeek = weeks > 30 ? 28 : weeks > 16 ? 40 : 56;
    const minW = Math.max(520, weeks * pxWeek);
    const step = total > 120 ? 28 : total > 56 ? 14 : 7;
    let ticks = '';
    for (let d = 0; d < total; d += step) {
      const left = (d / total * 100).toFixed(3);
      const label = new Date(start + d * DAY).toISOString().slice(5, 10);
      ticks += '<span class="gantt-tick" style="left:' + left + '%">' + esc(label) + '</span>';
    }
    const todayMs = ganttDateMs(todayStr());
    let todayLine = '';
    if (!isNaN(todayMs) && todayMs >= start && todayMs <= end) {
      const tl = ((todayMs - start) / DAY / total * 100).toFixed(3);
      todayLine = '<span class="gantt-today" style="left:' + tl + '%" title="今天 ' + esc(todayStr()) + '"></span>';
    }
    const rows = list.map(t => {
      const s = ganttDateMs(t.start_date), e = ganttDateMs(t.end_date);
      const st = GANTT_STATUS[t.status] ? t.status : 'todo';
      const pr = Math.max(0, Math.min(100, num(t.progress)));
      let left = 0, width = 2;
      if (!isNaN(s) && !isNaN(e)) {
        const sSafe = Math.max(s, start), eSafe = Math.min(Math.max(e, s), end);
        left = ((sSafe - start) / DAY) / total * 100;
        width = Math.max(1.6, ((eSafe - sSafe) / DAY + 1) / total * 100);
        if (left + width > 100) width = 100 - left;
      }
      const tip = t.title + ' · ' + t.start_date + ' → ' + t.end_date + ' · 进度 ' + pr + '% · ' + (GANTT_STATUS[st] || st);
      return {
        side: '<div class="gantt-side-row">' +
          '<div class="gantt-side-main">' +
          '<div class="gantt-side-title" title="' + esc(t.title) + '">' + esc(t.title) + (String(t.source) === 'meeting' ? ' <span class="pill pill-accent">来自会议</span>' : '') + '</div>' +
          '<div class="gantt-side-meta">' + esc(t.start_date) + ' → ' + esc(t.end_date) + ' · ' + pr + '%</div>' +
          '</div>' +
          '<div class="gantt-side-actions">' +
          '<span class="pill ' + (GANTT_STATUS_PILL[st] || '') + '">' + esc(GANTT_STATUS[st] || st) + '</span>' +
          '<button type="button" class="btn btn-icon btn-sm" data-gantt-edit="' + esc(t.id) + '" title="编辑任务" aria-label="编辑任务">' + icon('edit', 14) + '</button>' +
          '<button type="button" class="btn btn-icon btn-sm btn-danger" data-gantt-del="' + esc(t.id) + '" title="删除任务" aria-label="删除任务">' + icon('trash', 14) + '</button>' +
          '</div></div>',
        track: '<div class="gantt-row">' +
          '<div class="gantt-bar gantt-bar-' + st + '" style="left:' + left.toFixed(3) + '%;width:' + width.toFixed(3) + '%" title="' + esc(tip) + '">' +
          '<span class="gantt-bar-fill" style="width:' + pr + '%"></span>' +
          '<span class="gantt-bar-label">' + (width > 5 ? pr + '%' : '') + '</span>' +
          '</div></div>'
      };
    });
    return '<div class="gantt-board glass">' +
      '<div class="gantt-board-head">' +
      '<div class="gantt-legend">' + Object.keys(GANTT_STATUS).map(k => '<span class="gantt-legend-item"><i class="gantt-dot gantt-dot-' + k + '"></i>' + esc(GANTT_STATUS[k]) + '</span>').join('') + '</div>' +
      '<span class="muted gantt-range">' + esc(new Date(start).toISOString().slice(0, 10)) + ' ~ ' + esc(new Date(end).toISOString().slice(0, 10)) + ' · 今天 ' + esc(todayStr()) + '</span>' +
      '</div>' +
      '<div class="gantt-scroll">' +
      '<div class="gantt-side"><div class="gantt-side-head">任务（' + list.length + '）</div>' + rows.map(r => r.side).join('') + '</div>' +
      '<div class="gantt-track-scroll"><div class="gantt-canvas" style="min-width:' + minW + 'px">' +
      '<div class="gantt-axis">' + ticks + '</div>' +
      '<div class="gantt-grid">' + todayLine + rows.map(r => r.track).join('') + '</div>' +
      '</div></div>' +
      '</div></div>';
  }

  /** 会议纪要中单条变更建议的预览（待确认用当前任务推算，已应用用落库的前后快照） */
  function ganttChangePreview(c, task) {
    const pick = (x) => {
      const o = {};
      GANTT_TASK_FIELDS.forEach(f => { o[f] = x && x[f] !== undefined && x[f] !== null ? String(x[f]) : ''; });
      return o;
    };
    if (c.action === 'create') {
      const snap = c.state === 'applied' ? safeParseJson(c.after_json, null) : null;
      const t = snap || pick(Object.assign({}, c, task || {}));
      const title = t.title || c.title || '';
      const pr = t.progress !== undefined && String(t.progress) !== '' ? t.progress : c.progress;
      return '<div class="plan-diff"><span class="plan-diff-field">新增任务</span><span>' + esc(title) + ' · ' + esc(t.start_date || c.start_date) + ' → ' + esc(t.end_date || c.end_date) + ' · 进度 ' + num(pr) + '% · ' + esc(GANTT_STATUS[t.status || c.status] || t.status || c.status || '待开始') + '</span></div>' +
        ((c.note || t.note) ? '<div class="plan-diff-note">备注：' + esc(c.note || t.note) + '</div>' : '');
    }
    if (c.action === 'delete') {
      const snap = c.state === 'applied' ? safeParseJson(c.before_json, null) : null;
      const t = snap || task || { title: c.title };
      return '<div class="plan-diff"><span class="plan-diff-field">删除任务</span><span>' + esc(t.title || c.title || '') + (t.start_date ? ' · 原排期 ' + esc(t.start_date) + ' → ' + esc(t.end_date) : '') + '</span></div>';
    }
    let before, after;
    if (c.state === 'applied' && c.before_json && c.after_json) {
      before = safeParseJson(c.before_json, null);
      after = safeParseJson(c.after_json, null);
    } else {
      before = task ? pick(task) : null;
      after = before ? Object.assign({}, before) : {};
      GANTT_TASK_FIELDS.forEach(f => { if (c[f] !== undefined && c[f] !== null && String(c[f]) !== '') after[f] = String(c[f]); });
    }
    if (!before || !after) return '<div class="plan-diff-note">按建议调整任务</div>';
    const diffs = ganttDiff(before, after);
    if (!diffs.length) return '<div class="plan-diff-note">' + (c.state === 'applied' ? '已应用' : '将按建议更新任务') + '</div>';
    return diffs.map(d => '<div class="plan-diff"><span class="plan-diff-field">' + esc(d.label) + '</span><span>' + esc(ganttFieldText(d.field, d.before)) + ' → ' + esc(ganttFieldText(d.field, d.after)) + '</span></div>').join('');
  }

  function renderGantt() {
    const host = $('#view-gantt');
    if (!host) return;
    const gs = state.gantt || {};
    const projects = state.projects || [];
    const project = projects.find(p => p.id === gs.projectId) || null;
    const ai = gs.ai || { available: false, label: 'AI 状态未知', reason: '尚未读取到 AI 后端信息' };
    const tab = ['chart', 'meetings', 'changes'].indexOf(gs.tab) >= 0 ? gs.tab : 'chart';
    const tasks = gs.tasks || [];
    const meetings = gs.meetings || [];
    const changes = gs.changes || [];

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">甘特图与会议纪要</div>' +
      '<div class="page-sub">录入或导入会议纪要，由 AI 提炼关键结论与计划变更；确认后应用到甘特图，每一次调整都有据可查</div>' +
      '</div><div class="head-actions">' +
      '<span class="insp-ai-pill ' + (ai.available ? 'is-ok' : 'is-bad') + '" title="' + esc(ai.reason || ai.label || '') + '"><i></i>' + esc(ai.label || 'AI 状态未知') + '</span>' +
      (projects.length ? '<select class="select plan-project-select" id="planProject" aria-label="选择项目">' +
        projects.map(p => '<option value="' + esc(p.id) + '"' + (p.id === gs.projectId ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select>' : '') +
      '</div></div>';

    if (!projects.length) {
      html += '<div class="glass card">' + emptyState('还没有项目。先在「项目」页创建项目，再编排甘特图和录入会议纪要。') + '</div>';
      host.innerHTML = html;
      return;
    }
    if (!project) {
      html += '<div class="glass card">' + emptyState('正在加载项目数据…') + '</div>';
      host.innerHTML = html;
      return;
    }

    html += '<div class="plan-tabs" role="tablist" aria-label="计划视图">' +
      '<button type="button" role="tab" class="plan-tab' + (tab === 'chart' ? ' active' : '') + '" data-plan-tab="chart" aria-selected="' + (tab === 'chart') + '">' + icon('grid', 15) + ' 甘特图<span>' + tasks.length + '</span></button>' +
      '<button type="button" role="tab" class="plan-tab' + (tab === 'meetings' ? ' active' : '') + '" data-plan-tab="meetings" aria-selected="' + (tab === 'meetings') + '">' + icon('bulb', 15) + ' 会议纪要<span>' + meetings.length + '</span></button>' +
      '<button type="button" role="tab" class="plan-tab' + (tab === 'changes' ? ' active' : '') + '" data-plan-tab="changes" aria-selected="' + (tab === 'changes') + '">' + icon('clock', 15) + ' 变更记录<span>' + changes.length + '</span></button>' +
      '</div>';

    if (tab === 'chart') {
      const form = gs.taskForm;
      html += '<div class="plan-toolbar">' +
        '<div class="plan-toolbar-info"><b>' + esc(project.name) + '</b><span>共 ' + tasks.length + ' 个任务 · 已完成 ' + tasks.filter(t => t.status === 'done').length + ' 个 · 进行中 ' + tasks.filter(t => t.status === 'doing').length + ' 个</span></div>' +
        '<button type="button" class="btn btn-primary btn-sm" id="btnGanttAdd">' + icon('plus', 15) + ' 新增任务</button>' +
        '</div>';
      if (form) {
        const statusOpts = ['todo', 'doing', 'done', 'blocked'].map(k => '<option value="' + k + '"' + ((form.status || 'todo') === k ? ' selected' : '') + '>' + GANTT_STATUS[k] + '</option>').join('');
        html += '<div class="glass plan-task-form">' +
          '<div class="plan-section-title">' + icon(form.id ? 'edit' : 'plus', 16) + (form.id ? ' 编辑甘特任务' : ' 新增甘特任务') + '</div>' +
          '<div class="plan-form-grid">' +
          '<div class="field plan-field-wide"><label class="field-label" for="ganttTitle">任务标题</label><input class="input" id="ganttTitle" maxlength="120" value="' + esc(form.title || '') + '" placeholder="例如：接口联调"></div>' +
          '<div class="field"><label class="field-label" for="ganttStart">开始日期</label><input class="input" type="date" id="ganttStart" value="' + esc(form.start_date || '') + '"></div>' +
          '<div class="field"><label class="field-label" for="ganttEnd">结束日期</label><input class="input" type="date" id="ganttEnd" value="' + esc(form.end_date || '') + '"></div>' +
          '<div class="field"><label class="field-label" for="ganttProgress">进度（0-100）</label><input class="input" type="number" min="0" max="100" step="1" id="ganttProgress" value="' + esc(String(form.progress === undefined || form.progress === null ? 0 : form.progress)) + '"></div>' +
          '<div class="field"><label class="field-label" for="ganttStatus">状态</label><select class="select" id="ganttStatus">' + statusOpts + '</select></div>' +
          '<div class="field plan-field-wide"><label class="field-label" for="ganttNote">备注（可选）</label><input class="input" id="ganttNote" maxlength="1000" value="' + esc(form.note || '') + '" placeholder="补充说明"></div>' +
          '</div>' +
          '<div class="plan-form-actions"><button type="button" class="btn btn-sm" id="btnGanttCancel">取消</button><button type="button" class="btn btn-primary btn-sm" id="btnGanttSave">' + icon('save', 14) + ' 保存任务</button></div>' +
          '</div>';
      }
      if (!tasks.length) {
        html += '<div class="glass card">' + emptyState('这个项目的甘特图还是空的。可以点「新增任务」手动安排，或到「会议纪要」录入纪要，让 AI 提炼变更建议后一键应用。') + '</div>';
      } else {
        html += ganttChartHtml(tasks);
      }
      html += ganttPlanningHtml(project, gs);
    } else if (tab === 'meetings') {
      const md = (gs.meetingDraft && gs.meetingDraft.projectId === gs.projectId) ? gs.meetingDraft : newMeetingDraft(gs.projectId);
      const canSubmit = !!(ai.available && !gs.submitting);
      html += '<div class="glass insp-capture plan-meeting-capture">' +
        '<div class="insp-capture-head"><div class="insp-capture-title">' + icon('edit', 19) + ' 录入或导入会议纪要</div>' +
        '<span class="insp-count" id="meetCount">' + String(md.text || '').length + ' / 30000</span></div>' +
        '<div class="plan-form-grid">' +
        '<div class="field"><label class="field-label" for="meetTitle">会议标题</label><input class="input" id="meetTitle" maxlength="120" value="' + esc(md.title || '') + '" placeholder="例如：第 12 次项目周会"></div>' +
        '<div class="field"><label class="field-label" for="meetDate">会议日期</label><input class="input" type="date" id="meetDate" value="' + esc(md.date || todayStr()) + '"></div>' +
        '<div class="field plan-field-wide"><label class="field-label" for="meetAttendees">参会人（可选）</label><input class="input" id="meetAttendees" maxlength="300" value="' + esc(md.attendees || '') + '" placeholder="例如：张三、李四"></div>' +
        '</div>' +
        '<textarea class="textarea insp-textarea plan-meet-textarea" id="meetText" maxlength="30000" spellcheck="false" aria-label="会议纪要正文" placeholder="把会议纪要粘贴到这里，或点下方「导入纪要文件」选择 .md / .txt 文件。\n例如：本次周会确认登录模块评审通过；接口联调从 1 月 10 日顺延到 1 月 17 日；新增性能压测任务，计划 1 月 20 日至 1 月 24 日。">' + esc(md.text || '') + '</textarea>' +
        '<div class="insp-capture-foot">' +
        '<div class="plan-import-tools">' +
        '<input type="file" id="meetFile" class="plan-file-input" accept=".md,.markdown,.txt,text/plain,text/markdown" aria-label="导入会议纪要文件">' +
        '<button type="button" class="btn btn-sm" id="btnMeetImport">' + icon('upload', 14) + ' 导入纪要文件</button>' +
        '<span class="muted plan-source-name" id="meetSourceName">' + (md.source ? '来源：' + esc(md.source) : '支持 .md / .markdown / .txt，导入后仍可编辑') + '</span>' +
        '</div>' +
        '<button type="button" class="btn btn-primary insp-submit" id="btnMeetSubmit"' + (canSubmit ? '' : ' disabled') + '>' +
        icon('wand', 16) + (gs.submitting ? ' AI 提炼中…' : ' 提炼结论与变更建议') + '</button>' +
        '</div>' +
        '<div class="insp-capture-meta"><span>AI 只提炼关键结论与变更建议，不会直接修改甘特图；应用前由你确认</span><span>对应项目：' + esc(project.name) + '</span></div>' +
        (!ai.available ? '<div class="insp-warning">' + icon('alert', 16) + '<span><b>AI 暂不可用：</b>' + esc(ai.reason || '未配置可用模型') + '</span></div>' : '') +
        '</div>';

      html += '<div class="plan-meeting-list">';
      if (!meetings.length) {
        html += '<div class="glass card">' + emptyState('这个项目还没有会议纪要。录入或导入一份纪要，让 AI 提炼关键结论并给出甘特图调整建议。') + '</div>';
      }
      meetings.forEach((rec, idx) => {
        const status = rec.status || 'failed';
        const stMeta = status === 'applied' ? { label: '已应用', cls: 'pill-ok' }
          : status === 'done' ? { label: '待确认', cls: 'pill-info' }
            : status === 'analyzing' ? { label: '提炼中', cls: 'pill-info' }
              : { label: '失败', cls: 'pill-danger' };
        const isOpen = (gs.openMeetingId && gs.openMeetingId === rec.id) || (!gs.openMeetingId && idx === 0);
        const items = rec.items || [];
        const recChanges = rec.changes || [];
        let body = '<div class="plan-meeting-meta">' +
          '<span>会议日期：' + esc(rec.meeting_date || '—') + '</span>' +
          (rec.attendees ? '<span>参会人：' + esc(rec.attendees) + '</span>' : '') +
          '<span>来源：' + esc(rec.source_name || '手动录入') + '</span>' +
          '<span>提炼模型：' + esc([rec.channel, rec.provider, rec.model].filter(Boolean).join(' · ') || '—') + '</span>' +
          (rec.applied_at ? '<span>应用时间：' + esc(rec.applied_at) + '</span>' : '') +
          '</div>';
        body += '<div class="insp-history-block"><div class="insp-history-label">纪要原文</div><div class="insp-history-raw plan-meet-raw">' + esc(rec.raw_text || '') + '</div></div>';
        if (status === 'analyzing') {
          body += '<div class="insp-history-pending">' + icon('clock', 15) + ' AI 正在提炼这份会议纪要…</div>';
        } else if (status === 'failed') {
          body += '<div class="insp-history-error">' + icon('alert', 15) + '<span>' + esc(rec.error || '提炼失败') + '</span></div>' +
            '<div class="insp-history-actions"><button type="button" class="btn btn-sm" data-meet-retry="' + esc(rec.id) + '"' + (ai.available ? '' : ' disabled title="AI 当前不可用"') + '>' + icon('refresh', 14) + ' 重试提炼</button></div>';
        } else {
          body += '<div class="insp-history-block"><div class="insp-history-label">会议概要</div><div class="insp-history-overview">' + esc(rec.summary || '（未提供概要）') + '</div></div>';
          body += '<div class="plan-conclusions"><div class="insp-history-label">关键结论（' + items.length + '）</div>' +
            (items.length ? items.map(it => {
              const k = MEET_KIND[it.kind] || { label: it.kind || '结论', cls: '' };
              return '<div class="plan-conclusion">' +
                '<span class="plan-kind ' + k.cls + '">' + esc(k.label) + '</span>' +
                '<div class="plan-conclusion-main">' +
                '<div class="plan-conclusion-title">' + esc(it.title) + '</div>' +
                (it.detail ? '<div class="plan-conclusion-detail">' + esc(it.detail) + '</div>' : '') +
                (it.evidence ? '<div class="plan-evidence">依据：' + esc(it.evidence) + '</div>' : '') +
                '</div></div>';
            }).join('') : '<div class="insp-empty-note">本次提炼没有返回关键结论。</div>') + '</div>';
          body += '<div class="plan-change-proposals"><div class="insp-history-label">甘特图变更建议（' + recChanges.length + '）</div>';
          if (!recChanges.length) {
            body += '<div class="insp-empty-note">纪要中没有明确的任务或时间安排调整，AI 未提出变更建议。</div>';
          } else {
            const sel = gs.selection && gs.selection[rec.id];
            recChanges.forEach(c => {
              const applied = c.state === 'applied';
              const missing = !applied && c.target_exists === false;
              const pending = !applied && !missing;
              const checked = pending && (!Array.isArray(sel) || sel.indexOf(String(c.id)) >= 0);
              const task = tasks.find(t => String(t.id) === String(c.task_id));
              body += '<div class="plan-proposal' + (applied ? ' is-applied' : '') + '">' +
                (pending ? '<input type="checkbox" class="plan-check" data-meet-change="' + esc(c.id) + '" data-meet-id="' + esc(rec.id) + '"' + (checked ? ' checked' : '') + ' aria-label="选择此变更">' : '<span class="plan-check-ph">' + (applied ? icon('check', 14) : icon('alert', 14)) + '</span>') +
                '<div class="plan-proposal-main">' +
                '<div class="plan-proposal-top"><span class="plan-action plan-action-' + esc(c.action) + '">' + esc(GANTT_ACTION[c.action] || c.action) + '</span>' +
                '<span class="plan-proposal-title">' + esc(c.title || (task && task.title) || c.task_id || '') + '</span>' +
                '<span class="spacer"></span>' +
                '<span class="pill ' + (applied ? 'pill-ok' : (missing ? 'pill-danger' : 'pill-accent')) + '">' + (applied ? '已应用' : (missing ? '目标任务已不存在' : '待确认')) + '</span></div>' +
                ganttChangePreview(c, task) +
                (c.reason ? '<div class="plan-proposal-reason">原因：' + esc(c.reason) + '</div>' : '') +
                (c.evidence ? '<div class="plan-evidence">依据：' + esc(c.evidence) + '</div>' : '') +
                (applied && c.applied_at ? '<div class="plan-proposal-applied">应用时间：' + esc(c.applied_at) + '</div>' : '') +
                '</div></div>';
            });
            const pendingValid = recChanges.filter(c => c.state !== 'applied' && c.target_exists !== false);
            const selectedCount = pendingValid.filter(c => !Array.isArray(sel) || sel.indexOf(String(c.id)) >= 0).length;
            if (pendingValid.length) {
              body += '<div class="plan-apply-bar">' +
                '<span class="muted">已选 ' + selectedCount + ' / ' + pendingValid.length + ' 项；应用后会写入甘特图与变更记录</span>' +
                '<button type="button" class="btn btn-primary btn-sm" data-meet-apply="' + esc(rec.id) + '"' + (gs.applying === rec.id ? ' disabled' : '') + '>' + icon('check', 14) + (gs.applying === rec.id ? ' 应用中…' : ' 应用所选变更') + '</button>' +
                '</div>';
            }
          }
          body += '</div>';
        }
        html += '<details class="glass plan-meeting" data-meeting-id="' + esc(rec.id) + '"' + (isOpen ? ' open' : '') + '>' +
          '<summary class="plan-meeting-summary">' +
          '<span class="pill ' + stMeta.cls + '">' + stMeta.label + '</span>' +
          '<span class="plan-meeting-title">' + esc(rec.title || '会议纪要') + '</span>' +
          '<span class="muted plan-meeting-date">' + esc(rec.meeting_date || '') + '</span>' +
          '<span class="muted plan-meeting-time">' + esc(relTime(rec.created_at || '') || rec.created_at || '') + '</span>' +
          '</summary>' +
          '<div class="plan-meeting-body">' + body + '</div>' +
          '</details>';
      });
      html += '</div>';
    } else {
      html += '<div class="glass card plan-change-card">' +
        '<div class="insp-section-head"><div><div class="insp-section-title">' + icon('clock', 17) + ' 变更记录</div>' +
        '<div class="hint">记录每一次甘特图调整：来源（会议纪要 / 手动调整）、前后快照与时间；任务删除后记录仍保留</div></div>' +
        '<span class="muted" style="font-size:12px">最近 ' + changes.length + ' 条</span></div>';
      if (!changes.length) {
        html += emptyState('还没有变更记录。手动调整甘特图任务，或从会议纪要应用变更建议后，这里会记录每一次前后变化。');
      } else {
        const meetById = new Map(meetings.map(m => [String(m.id), m]));
        html += '<div class="plan-change-list">' + changes.map(ch => {
          const meet = ch.meeting_id ? meetById.get(String(ch.meeting_id)) : null;
          const before = safeParseJson(ch.before_json, null);
          const after = safeParseJson(ch.after_json, null);
          let diffRows = '';
          if (ch.action === 'create') {
            diffRows = after ? '<div class="plan-change-snap">新建：' + esc(after.title) + ' · ' + esc(after.start_date) + ' → ' + esc(after.end_date) + ' · 进度 ' + num(after.progress) + '% · ' + esc(GANTT_STATUS[after.status] || after.status || '') + '</div>' : '';
          } else if (ch.action === 'delete') {
            diffRows = before ? '<div class="plan-change-snap">删除：' + esc(before.title) + ' · 原排期 ' + esc(before.start_date) + ' → ' + esc(before.end_date) + ' · 进度 ' + num(before.progress) + '%</div>' : '';
          } else if (before && after) {
            const diffs = ganttDiff(before, after);
            diffRows = (diffs.length ? diffs.map(d => '<div class="plan-diff"><span class="plan-diff-field">' + esc(d.label) + '</span><span>' + esc(ganttFieldText(d.field, d.before)) + ' → ' + esc(ganttFieldText(d.field, d.after)) + '</span></div>').join('') : '') +
              '<details class="plan-snap-details"><summary>查看变更前后快照</summary><pre class="plan-snap-pre">' + esc(JSON.stringify({ before: before, after: after }, null, 2)) + '</pre></details>';
          }
          return '<div class="plan-change-row glass">' +
            '<div class="plan-change-top">' +
            '<span class="plan-action plan-action-' + esc(ch.action) + '">' + esc(GANTT_ACTION[ch.action] || ch.action) + '</span>' +
            '<span class="plan-change-title">' + esc(ch.task_title || (after && after.title) || (before && before.title) || '') + '</span>' +
            '<span class="spacer"></span>' +
            (ch.source === 'meeting'
              ? '<span class="pill pill-accent">会议纪要</span>' + (meet ? '<button type="button" class="insp-linkbtn" data-plan-goto-meeting="' + esc(ch.meeting_id) + '">查看会议：' + esc(meet.title || '') + '（' + esc(meet.meeting_date || '') + '）</button>' : '<span class="muted">来源会议 ' + esc(ch.meeting_id) + '</span>') + (ch.change_id ? '<span class="muted" title="变更建议 id">#' + esc(String(ch.change_id).slice(-6)) + '</span>' : '')
              : '<span class="pill">手动调整</span>') +
            '<span class="muted plan-change-time">' + esc(ch.created_at || '') + '</span>' +
            '</div>' +
            '<div class="plan-change-summary">' + esc(ch.summary || '') + '</div>' +
            diffRows +
            '</div>';
        }).join('') + '</div>';
      }
      html += '</div>';
    }

    host.innerHTML = html;
    reportDshHold();
  }

  // ---------------- 甘特图 · 项目规划进展与问题（v2.2） ----------------
  const GPLAN_DAY_W = 30;
  const GPLAN_STATUS_LABEL = {
    task: { todo: '待办', doing: '进行中', done: '已完成', blocked: '阻塞' },
    milestone: { todo: '计划中', doing: '进行中', done: '已完成', blocked: '受阻' },
    issue: { open: '待处理', watching: '跟进中', resolved: '已解决' }
  };
  const GPLAN_STATUS_PILL = { todo: '', doing: 'pill-info', done: 'pill-ok', blocked: 'pill-danger', open: 'pill-danger', watching: 'pill-p1', resolved: 'pill-ok' };
  const GPLAN_SEVERITY_LABEL = { high: '严重度 高', medium: '严重度 中', low: '严重度 低' };
  const GPLAN_SEVERITY_PILL = { high: 'pill-danger', medium: 'pill-p1', low: 'pill-info' };
  const GPLAN_MONTH_MS = 86400000;

  function gplanDateMs(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return NaN;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  function gplanDate(v) {
    const s = String(v || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(gplanDateMs(s)) ? s : '';
  }
  function gplanDateFromMs(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function gplanStatus(kind, st) {
    const map = GPLAN_STATUS_LABEL[kind] || {};
    return map[st] ? st : Object.keys(map)[0];
  }
  function gplanStatusText(kind, st) {
    return (GPLAN_STATUS_LABEL[kind] || {})[st] || st || '';
  }

  /** 把任务（tasks.csv）与里程碑 / 问题（gantt_items.csv）合并成时间轴行 */
  function gplanRows(gs) {
    const plan = (gs && gs.plan) || {};
    const today = todayStr();
    const rows = [];
    (plan.tasks || []).forEach(t => {
      if (t.status === 'archived') return;
      const start = gplanDate(t.start_date) || gplanDate(t.created_at) || gplanDate(t.due) || today;
      let end = gplanDate(t.due) || start;
      if (end < start) end = start;
      rows.push({
        kind: 'task', id: t.id, title: t.title || '(未命名任务)',
        status: gplanStatus('task', t.status || 'todo'),
        start: start, end: end, owner: '', detail: t.goal || '',
        priority: t.priority || '', overdue: t.status !== 'done' && !!gplanDate(t.due) && t.due < today,
        task: t
      });
    });
    (plan.milestones || []).forEach(m => {
      const start = gplanDate(m.start_date) || today;
      let end = gplanDate(m.end_date) || start;
      if (end < start) end = start;
      rows.push({ kind: 'milestone', id: m.id, title: m.title || '(未命名里程碑)', status: gplanStatus('milestone', m.status || 'todo'), start: start, end: end, owner: m.owner || '', detail: m.detail || '', raw: m });
    });
    (plan.issues || []).forEach(it => {
      const start = gplanDate(it.start_date) || today;
      let end = gplanDate(it.end_date) || '';
      if (end && end < start) end = start;
      rows.push({ kind: 'issue', id: it.id, title: it.title || '(未命名问题)', status: gplanStatus('issue', it.status || 'open'), start: start, end: end || start, owner: it.owner || '', detail: it.detail || '', severity: ['high', 'medium', 'low'].indexOf(it.severity) >= 0 ? it.severity : 'medium', raw: it });
    });
    return rows;
  }

  /** 纯 HTML/CSS 时间轴：月份分组 + 日期刻度 + 今天线 + 任务条 / 里程碑菱形 / 问题旗标 */
  function gplanTimelineHtml(rows) {
    const DAY = GPLAN_MONTH_MS;
    const today = todayStr();
    const todayMs = gplanDateMs(today);
    let min = todayMs, max = todayMs;
    rows.forEach(r => {
      const s = gplanDateMs(r.start), e = gplanDateMs(r.end || r.start);
      if (!isNaN(s)) min = Math.min(min, s);
      if (!isNaN(e)) max = Math.max(max, e);
    });
    min -= 2 * DAY; max += 3 * DAY;
    if ((max - min) / DAY + 1 < 21) max = min + 20 * DAY;
    let days = Math.round((max - min) / DAY) + 1;
    if (days > 731) { min = max - 730 * DAY; days = 731; }
    const W = days * GPLAN_DAY_W;
    let months = '', daysHtml = '', i = 0;
    while (i < days) {
      const dt = new Date(min + i * DAY);
      const y = dt.getUTCFullYear(), m = dt.getUTCMonth();
      let j = i + 1;
      while (j < days) {
        const d2 = new Date(min + j * DAY);
        if (d2.getUTCFullYear() !== y || d2.getUTCMonth() !== m) break;
        j++;
      }
      months += '<span class="gboard-month" style="width:' + ((j - i) * GPLAN_DAY_W) + 'px">' + y + '年' + (m + 1) + '月</span>';
      i = j;
    }
    for (let k = 0; k < days; k++) {
      const ms = min + k * DAY;
      const dt = new Date(ms);
      const dow = dt.getUTCDay();
      const ds = gplanDateFromMs(ms);
      daysHtml += '<span class="gboard-day' + (ds === today ? ' is-today' : '') + ((dow === 0 || dow === 6) ? ' is-weekend' : '') + '" title="' + ds + '">' + dt.getUTCDate() + '</span>';
    }
    const todayLeft = Math.max(0, Math.min(W, (todayMs - min) / DAY * GPLAN_DAY_W + GPLAN_DAY_W / 2));
    const rowsHtml = rows.map(r => {
      const s = gplanDateMs(r.start), e = gplanDateMs(r.end || r.start);
      let offS = Math.round((s - min) / DAY), offE = Math.round((e - min) / DAY);
      offS = Math.max(0, Math.min(days - 1, offS));
      offE = Math.max(offS, Math.min(days - 1, offE));
      const statusLabel = gplanStatusText(r.kind, r.status);
      const pillCls = GPLAN_STATUS_PILL[r.status] || '';
      const titleAttr = esc(r.title + ' · ' + r.start + ' ~ ' + r.end + ' · ' + statusLabel);
      let track = '<span class="gboard-today-line" style="left:' + todayLeft.toFixed(1) + 'px"></span>';
      if (r.kind === 'task') {
        const left = offS * GPLAN_DAY_W + 2;
        const width = Math.max(10, (offE - offS + 1) * GPLAN_DAY_W - 4);
        track += '<span class="gboard-bar ' + r.status + (r.overdue ? ' overdue' : '') + '" style="left:' + left + 'px;width:' + width + 'px" title="' + titleAttr + '">' +
          '<span class="gboard-bar-text">' + esc(statusLabel) + (r.overdue ? ' · 逾期' : '') + '</span></span>';
      } else if (r.kind === 'milestone') {
        if (offE > offS) {
          track += '<span class="gboard-ms-span" style="left:' + (offS * GPLAN_DAY_W + GPLAN_DAY_W / 2) + 'px;width:' + ((offE - offS) * GPLAN_DAY_W) + 'px"></span>';
        }
        const dx = offS * GPLAN_DAY_W + GPLAN_DAY_W / 2 - 8;
        track += '<span class="gboard-ms ' + r.status + '" style="left:' + dx + 'px" title="' + titleAttr + '"></span>';
        if (dx + 22 + 88 < W) track += '<span class="gboard-track-label" style="left:' + (dx + 22) + 'px">' + esc(statusLabel) + '</span>';
      } else {
        if (offE > offS) {
          track += '<span class="gboard-issue-span' + (r.status === 'resolved' ? ' resolved' : '') + '" style="left:' + (offS * GPLAN_DAY_W + GPLAN_DAY_W / 2) + 'px;width:' + ((offE - offS) * GPLAN_DAY_W) + 'px"></span>';
        }
        const dx = offS * GPLAN_DAY_W + GPLAN_DAY_W / 2 - 11;
        track += '<span class="gboard-issue-mark ' + r.severity + (r.status === 'resolved' ? ' resolved' : '') + '" style="left:' + dx + 'px" title="' + titleAttr + '">' + icon('flag', 13) + '</span>';
        if (dx + 26 + 80 < W) track += '<span class="gboard-track-label" style="left:' + (dx + 26) + 'px">' + esc(GPLAN_SEVERITY_LABEL[r.severity] || '') + '</span>';
      }
      let side = '';
      if (r.kind === 'task') {
        side = '<div class="gboard-side-head">' +
          '<span class="gboard-kind task">任务</span>' +
          '<button type="button" class="gboard-title-btn" data-open-task="' + esc(r.id) + '" title="打开任务执行面板">' + esc(r.title) + '</button>' +
          '<span class="pill ' + pillCls + '">' + esc(statusLabel) + '</span>' +
          '</div>' +
          '<div class="gboard-side-meta">' +
          '<span>' + esc(r.start) + ' ~ ' + esc(r.end) + '</span>' +
          (r.priority ? '<span class="pill pill-' + String(r.priority).toLowerCase() + '">' + esc(r.priority) + '</span>' : '') +
          (r.overdue ? '<span class="gboard-overdue">已逾期</span>' : '') +
          '<span class="gboard-row-actions">' +
          '<button type="button" class="gboard-mini" data-gplan-task-edit="' + esc(r.id) + '" title="调整任务排期" aria-label="调整任务排期">' + icon('edit', 12) + ' 排期</button>' +
          '</span></div>';
      } else if (r.kind === 'milestone') {
        side = '<div class="gboard-side-head">' +
          '<span class="gboard-kind milestone">里程碑</span>' +
          '<span class="gboard-row-title" title="' + esc(r.title) + '">' + esc(r.title) + '</span>' +
          '<span class="pill ' + pillCls + '">' + esc(statusLabel) + '</span>' +
          '</div>' +
          '<div class="gboard-side-meta">' +
          '<span>' + esc(r.start) + (r.end && r.end !== r.start ? ' ~ ' + esc(r.end) : '') + '</span>' +
          (r.owner ? '<span>负责人：' + esc(r.owner) + '</span>' : '') +
          '<span class="gboard-row-actions">' +
          (r.status !== 'done' ? '<button type="button" class="gboard-mini" data-gplan-done="' + esc(r.id) + '" title="标记已完成" aria-label="标记已完成">' + icon('check', 12) + ' 完成</button>' : '') +
          '<button type="button" class="gboard-mini" data-gplan-edit="' + esc(r.id) + '" title="编辑里程碑" aria-label="编辑里程碑">' + icon('edit', 12) + '</button>' +
          '<button type="button" class="gboard-mini danger" data-gplan-del="' + esc(r.id) + '" title="删除里程碑" aria-label="删除里程碑">' + icon('trash', 12) + '</button>' +
          '</span></div>';
      } else {
        side = '<div class="gboard-side-head">' +
          '<span class="gboard-kind issue">问题</span>' +
          '<span class="gboard-row-title" title="' + esc(r.title) + '">' + esc(r.title) + '</span>' +
          '<span class="pill ' + pillCls + '">' + esc(statusLabel) + '</span>' +
          '</div>' +
          '<div class="gboard-side-meta">' +
          '<span>' + esc(r.start) + (r.end && r.end !== r.start ? ' → ' + esc(r.end) : '') + '</span>' +
          '<span class="pill ' + (GPLAN_SEVERITY_PILL[r.severity] || '') + '">' + esc(GPLAN_SEVERITY_LABEL[r.severity] || r.severity) + '</span>' +
          (r.owner ? '<span>负责人：' + esc(r.owner) + '</span>' : '') +
          '<span class="gboard-row-actions">' +
          (r.status === 'resolved'
            ? '<button type="button" class="gboard-mini" data-gplan-reopen="' + esc(r.id) + '" title="重新打开问题" aria-label="重新打开问题">' + icon('refresh', 12) + ' 重新打开</button>'
            : '<button type="button" class="gboard-mini" data-gplan-resolve="' + esc(r.id) + '" title="标记已解决" aria-label="标记已解决">' + icon('check', 12) + ' 解决</button>') +
          '<button type="button" class="gboard-mini" data-gplan-edit="' + esc(r.id) + '" title="编辑问题" aria-label="编辑问题">' + icon('edit', 12) + '</button>' +
          '<button type="button" class="gboard-mini danger" data-gplan-del="' + esc(r.id) + '" title="删除问题" aria-label="删除问题">' + icon('trash', 12) + '</button>' +
          '</span></div>';
      }
      return '<div class="gboard-row">' +
        '<div class="gboard-label">' + side + '</div>' +
        '<div class="gboard-track" style="width:' + W + 'px">' + track + '</div>' +
        '</div>';
    }).join('');
    return '<div class="gboard-scroll"><div class="gboard" style="--gboard-day-w:' + GPLAN_DAY_W + 'px">' +
      '<div class="gboard-row gboard-head-row">' +
      '<div class="gboard-label gboard-label-head">任务 / 里程碑 / 问题</div>' +
      '<div class="gboard-track gboard-track-head" style="width:' + W + 'px">' +
      '<div class="gboard-months">' + months + '</div>' +
      '<div class="gboard-days">' + daysHtml + '</div>' +
      '</div></div>' +
      rowsHtml +
      '</div></div>';
  }

  function gplanIssueCardHtml(r) {
    const it = r.raw || {};
    const statusLabel = gplanStatusText('issue', r.status);
    const pillCls = GPLAN_STATUS_PILL[r.status] || '';
    const sevLabel = GPLAN_SEVERITY_LABEL[r.severity] || r.severity;
    const dateBits = '发现 ' + r.start + (r.end && r.end !== r.start ? ' · 预计解决 ' + r.end : '');
    return '<div class="gboard-item sev-' + esc(r.severity) + (r.status === 'resolved' ? ' is-resolved' : '') + '">' +
      '<div class="gboard-item-head">' +
      '<span class="pill ' + (GPLAN_SEVERITY_PILL[r.severity] || '') + '">' + esc(sevLabel) + '</span>' +
      '<span class="gboard-item-title">' + esc(r.title) + '</span>' +
      '<span class="pill ' + pillCls + '">' + esc(statusLabel) + '</span>' +
      '</div>' +
      (r.detail ? '<div class="gboard-item-detail">' + esc(r.detail) + '</div>' : '') +
      '<div class="gboard-item-meta">' +
      '<span>' + esc(dateBits) + '</span>' +
      (r.owner ? '<span>负责人：' + esc(r.owner) + '</span>' : '') +
      (it.updated_at || it.created_at ? '<span>更新于 ' + esc(relTime(it.updated_at || it.created_at) || it.updated_at || it.created_at) + '</span>' : '') +
      '</div>' +
      '<div class="gboard-item-actions">' +
      (r.status === 'resolved'
        ? '<button type="button" class="btn btn-sm" data-gplan-reopen="' + esc(r.id) + '">' + icon('refresh', 13) + ' 重新打开</button>'
        : '<button type="button" class="btn btn-sm" data-gplan-resolve="' + esc(r.id) + '">' + icon('check', 13) + ' 标记已解决</button>') +
      '<button type="button" class="btn btn-sm" data-gplan-edit="' + esc(r.id) + '">' + icon('edit', 13) + ' 编辑</button>' +
      '<button type="button" class="btn btn-sm btn-danger" data-gplan-del="' + esc(r.id) + '">' + icon('trash', 13) + ' 删除</button>' +
      '</div></div>';
  }

  function gplanMilestoneCardHtml(r) {
    const it = r.raw || {};
    const statusLabel = gplanStatusText('milestone', r.status);
    const pillCls = GPLAN_STATUS_PILL[r.status] || '';
    return '<div class="gboard-item milestone' + (r.status === 'done' ? ' is-resolved' : '') + '">' +
      '<div class="gboard-item-head">' +
      '<span class="pill pill-accent">' + esc(r.start) + (r.end && r.end !== r.start ? ' ~ ' + esc(r.end) : '') + '</span>' +
      '<span class="gboard-item-title">' + esc(r.title) + '</span>' +
      '<span class="pill ' + pillCls + '">' + esc(statusLabel) + '</span>' +
      '</div>' +
      (r.detail ? '<div class="gboard-item-detail">' + esc(r.detail) + '</div>' : '') +
      '<div class="gboard-item-meta">' +
      (r.owner ? '<span>负责人：' + esc(r.owner) + '</span>' : '') +
      (it.updated_at || it.created_at ? '<span>更新于 ' + esc(relTime(it.updated_at || it.created_at) || it.updated_at || it.created_at) + '</span>' : '') +
      '</div>' +
      '<div class="gboard-item-actions">' +
      (r.status !== 'done' ? '<button type="button" class="btn btn-sm" data-gplan-done="' + esc(r.id) + '">' + icon('check', 13) + ' 标记完成</button>' : '') +
      '<button type="button" class="btn btn-sm" data-gplan-edit="' + esc(r.id) + '">' + icon('edit', 13) + ' 编辑</button>' +
      '<button type="button" class="btn btn-sm btn-danger" data-gplan-del="' + esc(r.id) + '">' + icon('trash', 13) + ' 删除</button>' +
      '</div></div>';
  }

  /** 项目规划进展与问题面板：时间轴 + 当前问题 + 里程碑 + 成员可见提示 */
  function ganttPlanningHtml(project, gs) {
    const rows = gplanRows(gs);
    const tasks = rows.filter(r => r.kind === 'task');
    const milestones = rows.filter(r => r.kind === 'milestone');
    const issues = rows.filter(r => r.kind === 'issue');
    const openIssues = issues.filter(r => r.status !== 'resolved').length;
    const overdue = tasks.filter(r => r.overdue).length;
    let html = '<div class="gboard-head">' +
      '<div><div class="gboard-section-title">' + icon('grid', 17) + ' 项目规划进展与问题</div>' +
      '<div class="hint">按时间轴查看任务与里程碑的状态，并标注当前遇到的问题；任务来自「任务」页，里程碑与问题保存在服务端。</div></div>' +
      '<div class="gboard-actions">' +
      '<button type="button" class="btn btn-sm" data-gplan-copy>' + icon('copy', 14) + ' 复制进展摘要</button>' +
      '<button type="button" class="btn btn-sm" data-gplan-new="milestone">' + icon('flag', 14) + ' 新建里程碑</button>' +
      '<button type="button" class="btn btn-primary btn-sm" data-gplan-new="issue">' + icon('alert', 14) + ' 标记问题</button>' +
      '</div></div>' +
      '<div class="gboard-shared">' + icon('globe', 14) + '<span>成员可见：数据保存在服务端，项目成员打开同一实例（本机或局域网口令访问）即可查看与维护当前项目的规划进展与问题。</span></div>';
    html += '<div class="gboard-stats">' +
      '<span class="gboard-stat"><b>' + tasks.length + '</b> 任务</span>' +
      '<span class="gboard-stat"><b>' + milestones.length + '</b> 里程碑</span>' +
      '<span class="gboard-stat' + (openIssues ? ' is-danger' : '') + '"><b>' + openIssues + '</b> 未解决问题</span>' +
      (overdue ? '<span class="gboard-stat is-danger"><b>' + overdue + '</b> 逾期任务</span>' : '') +
      '<span class="spacer"></span>' +
      '<span class="gboard-legend">' +
      '<span><i class="gboard-dot todo"></i>待办/计划中</span>' +
      '<span><i class="gboard-dot doing"></i>进行中</span>' +
      '<span><i class="gboard-dot done"></i>已完成</span>' +
      '<span><i class="gboard-dot blocked"></i>阻塞/受阻</span>' +
      '<span><i class="gboard-legend-ms"></i>里程碑</span>' +
      '<span><i class="gboard-legend-flag">' + icon('flag', 12) + '</i>问题</span>' +
      '</span></div>';
    if (!rows.length) {
      html += '<div class="glass card">' + emptyState('这个项目还没有可展示的任务、里程碑或问题。可以新建里程碑 / 标记问题，或到「任务」页添加任务。',
        '<button type="button" class="btn btn-primary btn-sm" data-gplan-new="milestone">' + icon('flag', 14) + ' 新建里程碑</button>') + '</div>';
    } else {
      html += '<div class="glass card gboard-card">' + gplanTimelineHtml(rows) + '</div>';
    }
    const issueSorted = issues.slice().sort((a, b) => {
      const ra = a.status === 'resolved' ? 1 : 0, rb = b.status === 'resolved' ? 1 : 0;
      if (ra !== rb) return ra - rb;
      const sa = ['high', 'medium', 'low'].indexOf(a.severity), sb = ['high', 'medium', 'low'].indexOf(b.severity);
      if (sa !== sb) return (sa < 0 ? 9 : sa) - (sb < 0 ? 9 : sb);
      return String(b.start).localeCompare(String(a.start));
    });
    const issueHtml = issueSorted.length ? issueSorted.map(r => gplanIssueCardHtml(r)).join('') : '<div class="gboard-empty-note">还没有标注问题。点击「标记问题」记录当前遇到的阻塞、风险或需要协调的事项。</div>';
    const msSorted = milestones.slice().sort((a, b) => String(a.start).localeCompare(String(b.start)));
    const msHtml = msSorted.length ? msSorted.map(r => gplanMilestoneCardHtml(r)).join('') : '<div class="gboard-empty-note">还没有里程碑。点击「新建里程碑」添加关键节点与目标日期。</div>';
    html += '<div class="gboard-cols">' +
      '<div class="glass card gboard-panel">' +
      '<div class="card-head"><div class="card-title">' + icon('alert', 16) + ' 当前遇到的问题</div>' +
      '<span class="pill ' + (openIssues ? 'pill-danger' : 'pill-ok') + '">' + openIssues + ' 未解决</span>' +
      '<span class="spacer"></span><button type="button" class="btn btn-sm" data-gplan-new="issue">' + icon('plus', 14) + ' 标记问题</button></div>' +
      issueHtml + '</div>' +
      '<div class="glass card gboard-panel">' +
      '<div class="card-head"><div class="card-title">' + icon('flag', 16) + ' 里程碑</div>' +
      '<span class="pill">' + milestones.length + ' 个</span>' +
      '<span class="spacer"></span><button type="button" class="btn btn-sm" data-gplan-new="milestone">' + icon('plus', 14) + ' 新建里程碑</button></div>' +
      msHtml + '</div></div>';
    return html;
  }

  async function copyGanttPlanSummary() {
    const gs = state.gantt || {};
    const project = (state.projects || []).find(p => p.id === gs.projectId);
    const rows = gplanRows(gs);
    const tasks = rows.filter(r => r.kind === 'task');
    const milestones = rows.filter(r => r.kind === 'milestone');
    const issues = rows.filter(r => r.kind === 'issue');
    const lines = [];
    lines.push('【' + ((project && project.name) || '项目') + '】规划进展摘要 · ' + todayStr());
    lines.push('任务 ' + tasks.length + '（进行中 ' + tasks.filter(r => r.status === 'doing').length + '，逾期 ' + tasks.filter(r => r.overdue).length + '）｜里程碑 ' + milestones.length + '｜未解决问题 ' + issues.filter(r => r.status !== 'resolved').length);
    if (issues.length) {
      lines.push('');
      lines.push('当前遇到的问题：');
      issues.forEach(r => lines.push('- [' + (GPLAN_SEVERITY_LABEL[r.severity] || '') + ' / ' + gplanStatusText('issue', r.status) + '] ' + r.title + '（' + r.start + (r.end && r.end !== r.start ? ' → ' + r.end : '') + (r.owner ? '，' + r.owner : '') + '）' + (r.detail ? '：' + r.detail : '')));
    }
    if (milestones.length) {
      lines.push('');
      lines.push('里程碑：');
      milestones.forEach(r => lines.push('- ' + r.title + '（' + gplanStatusText('milestone', r.status) + '，' + r.start + (r.end && r.end !== r.start ? ' → ' + r.end : '') + '）' + (r.owner ? ' · ' + r.owner : '')));
    }
    if (tasks.length) {
      lines.push('');
      lines.push('任务：');
      tasks.forEach(r => lines.push('- ' + r.title + '（' + gplanStatusText('task', r.status) + '，' + r.start + ' → ' + r.end + '）' + (r.overdue ? ' [逾期]' : '')));
    }
    if (await copyText(lines.join('\n'))) toast('进展摘要已复制到剪贴板', 'ok');
    else toast('复制失败，请手动复制', 'err');
  }

  function openGanttItemModal(kind, item) {
    const isIssue = kind === 'issue';
    const it = item || {};
    const statuses = isIssue
      ? [['open', '待处理'], ['watching', '跟进中'], ['resolved', '已解决']]
      : [['todo', '计划中'], ['doing', '进行中'], ['done', '已完成'], ['blocked', '受阻']];
    const defaultStatus = isIssue ? 'open' : 'todo';
    const status = statuses.some(x => x[0] === it.status) ? it.status : defaultStatus;
    const severity = ['high', 'medium', 'low'].indexOf(it.severity) >= 0 ? it.severity : 'medium';
    const html = '<div class="scrim" id="scrim"><div class="modal">' +
      '<div class="modal-head">' + icon(isIssue ? 'alert' : 'flag', 18) + '<span class="modal-title">' + (it.id ? '编辑' : (isIssue ? '标记' : '新建')) + (isIssue ? '问题' : '里程碑') + '</span>' +
      '<span class="spacer"></span><button type="button" class="btn btn-icon btn-sm" id="giClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="field"><label class="field-label" for="gi_title">' + (isIssue ? '问题标题 *' : '里程碑标题 *') + '</label><input class="input" id="gi_title" maxlength="120" value="' + esc(it.title || '') + '" placeholder="' + (isIssue ? '用一句话描述当前遇到的问题' : '例如：2.0 版本发布') + '"></div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label" for="gi_start">' + (isIssue ? '发现日期 *' : '里程碑日期 *') + '</label><input class="input" type="date" id="gi_start" value="' + esc(gplanDate(it.start_date) || todayStr()) + '"></div>' +
      '<div class="field"><label class="field-label" for="gi_end">' + (isIssue ? '预计解决日（可选）' : '结束日期（可选，用于阶段）') + '</label><input class="input" type="date" id="gi_end" value="' + esc(gplanDate(it.end_date)) + '"></div>' +
      '</div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label" for="gi_status">状态</label><select class="select" id="gi_status">' + statuses.map(x => '<option value="' + x[0] + '"' + (x[0] === status ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select></div>' +
      (isIssue
        ? '<div class="field"><label class="field-label" for="gi_sev">严重程度</label><select class="select" id="gi_sev">' + [['high', '高严重度'], ['medium', '中严重度'], ['low', '低严重度']].map(x => '<option value="' + x[0] + '"' + (x[0] === severity ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select></div>'
        : '<div class="field"><label class="field-label" for="gi_owner">负责人（可选）</label><input class="input" id="gi_owner" maxlength="80" value="' + esc(it.owner || '') + '" placeholder="谁负责这个节点"></div>') +
      '</div>' +
      (isIssue ? '<div class="field"><label class="field-label" for="gi_owner">负责人（可选）</label><input class="input" id="gi_owner" maxlength="80" value="' + esc(it.owner || '') + '" placeholder="谁跟进这个问题"></div>' : '') +
      '<div class="field"><label class="field-label" for="gi_detail">' + (isIssue ? '问题描述 / 影响与需要的支持' : '说明（可选）') + '</label><textarea class="textarea" id="gi_detail" maxlength="4000" placeholder="' + (isIssue ? '描述现象、影响范围、已尝试的办法或需要的协助' : '补充里程碑的交付内容或验收口径') + '">' + esc(it.detail || '') + '</textarea></div>' +
      '<div class="modal-foot"><button type="button" class="btn" id="giCancel">取消</button>' +
      '<button type="button" class="btn btn-primary" id="giSave">' + icon('save', 15) + ' 保存</button></div>' +
      '</div></div>';
    $('#modalHost').innerHTML = html;
    const close = () => { $('#modalHost').innerHTML = ''; };
    $('#giClose').onclick = close;
    $('#giCancel').onclick = close;
    $('#scrim').onclick = (e) => { if (e.target.id === 'scrim') close(); };
    $('#giSave').onclick = async () => {
      const val = (id) => { const el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; };
      const body = {
        title: val('gi_title'),
        start_date: val('gi_start'),
        end_date: val('gi_end'),
        status: val('gi_status'),
        owner: val('gi_owner'),
        detail: val('gi_detail')
      };
      if (isIssue) body.severity = val('gi_sev') || 'medium';
      if (!body.title) return toast('请填写标题', 'err');
      if (!body.start_date) return toast(isIssue ? '请选择发现日期' : '请选择里程碑日期', 'err');
      if (body.end_date && body.end_date < body.start_date) return toast('结束日期不能早于开始日期', 'err');
      try {
        if (it.id) await api('/api/gantt-items/' + encodeURIComponent(it.id), { method: 'PUT', body: body });
        else await api('/api/gantt-items', { method: 'POST', body: Object.assign({ kind: kind, project_id: state.gantt.projectId }, body) });
        close();
        toast(it.id ? '已保存' : (isIssue ? '已标记问题' : '已新建里程碑'), 'ok');
        await refreshAll('gantt');
      } catch (e) {
        toast('保存失败：' + e.message, 'err');
      }
    };
  }

  function bindGanttPlanEvents() {
    document.addEventListener('click', async (e) => {
      const t = e.target;
      const el = (sel) => t && t.closest ? t.closest(sel) : null;
      try {
        const nw = el('[data-gplan-new]');
        if (nw) { openGanttItemModal(nw.getAttribute('data-gplan-new'), null); return; }
        if (el('[data-gplan-copy]')) { await copyGanttPlanSummary(); return; }
        const edit = el('[data-gplan-edit]');
        if (edit) {
          const id = edit.getAttribute('data-gplan-edit');
          const item = (((state.gantt || {}).plan || {}).items || []).find(x => String(x.id) === String(id));
          if (item) openGanttItemModal(item.kind, item);
          return;
        }
        const del = el('[data-gplan-del]');
        if (del) {
          const id = del.getAttribute('data-gplan-del');
          const item = (((state.gantt || {}).plan || {}).items || []).find(x => String(x.id) === String(id));
          const kindLabel = item && item.kind === 'milestone' ? '里程碑' : '问题';
          confirmModal('删除' + kindLabel, '确定删除' + kindLabel + '「<b>' + esc(item ? item.title : '') + '</b>」吗？<br><br>删除后时间轴与列表将不再显示。', async () => {
            try {
              await api('/api/gantt-items/' + encodeURIComponent(id), { method: 'DELETE' });
              toast('已删除', 'ok');
              await refreshAll('gantt');
            } catch (err) { toast('删除失败：' + err.message, 'err'); }
          }, '确定删除');
          return;
        }
        const resolveBtn = el('[data-gplan-resolve]');
        if (resolveBtn) {
          await api('/api/gantt-items/' + encodeURIComponent(resolveBtn.getAttribute('data-gplan-resolve')), { method: 'PUT', body: { status: 'resolved' } });
          toast('问题已标记为已解决', 'ok');
          await refreshAll('gantt');
          return;
        }
        const reopenBtn = el('[data-gplan-reopen]');
        if (reopenBtn) {
          await api('/api/gantt-items/' + encodeURIComponent(reopenBtn.getAttribute('data-gplan-reopen')), { method: 'PUT', body: { status: 'open' } });
          toast('问题已重新打开', 'ok');
          await refreshAll('gantt');
          return;
        }
        const doneBtn = el('[data-gplan-done]');
        if (doneBtn) {
          await api('/api/gantt-items/' + encodeURIComponent(doneBtn.getAttribute('data-gplan-done')), { method: 'PUT', body: { status: 'done' } });
          toast('里程碑已标记完成', 'ok');
          await refreshAll('gantt');
          return;
        }
        const taskEdit = el('[data-gplan-task-edit]');
        if (taskEdit) {
          const tid = taskEdit.getAttribute('data-gplan-task-edit');
          const task = (((state.gantt || {}).plan || {}).tasks || []).find(x => String(x.id) === String(tid));
          if (task) openTaskModal(task);
          return;
        }
      } catch (err) {
        toast('操作失败：' + ((err && err.message) || '未知错误'), 'err');
      }
    });
  }

  function readGanttForm() {
    const val = (id) => { const el = document.getElementById(id); return el ? String(el.value || '') : ''; };
    return {
      title: val('ganttTitle').trim(),
      start_date: val('ganttStart'),
      end_date: val('ganttEnd'),
      progress: val('ganttProgress'),
      status: val('ganttStatus') || 'todo',
      note: val('ganttNote').trim()
    };
  }

  async function saveGanttTask() {
    const gs = state.gantt;
    const form = gs.taskForm || {};
    const fields = readGanttForm();
    if (!fields.title) return toast('请填写任务标题', 'err');
    if (!fields.start_date || !fields.end_date) return toast('请选择开始日期和结束日期', 'err');
    if (fields.start_date > fields.end_date) return toast('开始日期不能晚于结束日期', 'err');
    const progress = fields.progress === '' ? 0 : Number(fields.progress);
    if (!isFinite(progress) || Math.round(progress) !== progress || progress < 0 || progress > 100) return toast('进度必须是 0-100 的整数', 'err');
    const body = { title: fields.title, start_date: fields.start_date, end_date: fields.end_date, progress: progress, status: fields.status, note: fields.note };
    try {
      if (form.id) await api('/api/gantt/tasks/' + encodeURIComponent(form.id), { method: 'PUT', body: body });
      else await api('/api/gantt/tasks', { method: 'POST', body: Object.assign({ project_id: gs.projectId }, body) });
      gs.taskForm = null;
      toast(form.id ? '甘特任务已更新' : '甘特任务已创建', 'ok');
      await refreshAll('gantt');
    } catch (e) {
      toast('保存失败：' + e.message, 'err');
    }
  }

  async function submitMeeting() {
    const gs = state.gantt;
    if (gs.submitting) return;
    const md = gs.meetingDraft || {};
    const text = String(md.text || '').trim();
    if (!text) return toast('请先录入或导入会议纪要', 'err');
    if (text.length > 30000) return toast('会议纪要不能超过 30000 个字符', 'err');
    if (!gs.projectId) return toast('请先选择所属项目', 'err');
    const ai = gs.ai || {};
    if (!ai.available) return toast('AI 暂不可用：' + (ai.reason || '未配置可用模型'), 'err');
    gs.submitting = true;
    renderGantt();
    let r = null, err = null;
    try {
      r = await api('/api/meetings', {
        method: 'POST',
        body: {
          project_id: gs.projectId,
          title: String(md.title || '').trim(),
          meeting_date: md.date || todayStr(),
          attendees: String(md.attendees || '').trim(),
          text: text,
          source_name: md.source || '手动录入'
        }
      });
    } catch (e) { err = e; }
    gs.submitting = false;
    if (r) {
      gs.meetingDraft = newMeetingDraft(gs.projectId);
      try { localStorage.removeItem('pm_meet_draft'); } catch (e) { }
      gs.openMeetingId = (r.record && r.record.id) || '';
      if (gs.selection) delete gs.selection[gs.openMeetingId];
      toast('提炼完成：' + (r.items || []).length + ' 条关键结论，' + (r.changes || []).length + ' 项甘特图变更建议', 'ok');
    } else {
      gs.openMeetingId = '';
      toast('提炼失败：' + ((err && err.message) || '未知错误'), 'err');
    }
    await refreshAll('gantt');
  }

  async function retryMeeting(id, btn) {
    const gs = state.gantt;
    const ai = gs.ai || {};
    if (!ai.available) return toast('AI 暂不可用：' + (ai.reason || '未配置可用模型'), 'err');
    if (btn) { btn.disabled = true; btn.innerHTML = icon('clock', 14) + ' 重试中…'; }
    let r = null, err = null;
    try { r = await api('/api/meetings/' + encodeURIComponent(id) + '/retry', { method: 'POST', body: {} }); }
    catch (e) { err = e; }
    if (r) {
      gs.openMeetingId = id;
      toast('重试成功：' + (r.items || []).length + ' 条结论，' + (r.changes || []).length + ' 项变更建议', 'ok');
    } else {
      toast('重试失败：' + ((err && err.message) || '未知错误'), 'err');
    }
    await refreshAll('gantt');
  }

  async function applyMeetingChanges(mid) {
    const gs = state.gantt;
    if (gs.applying) return;
    const rec = (gs.meetings || []).find(m => String(m.id) === String(mid));
    if (!rec) return;
    const pending = (rec.changes || []).filter(c => c.state !== 'applied');
    const valid = pending.filter(c => c.target_exists !== false);
    const sel = gs.selection && Array.isArray(gs.selection[mid]) ? gs.selection[mid] : null;
    const ids = sel ? sel.filter(id => valid.some(c => String(c.id) === String(id))) : valid.map(c => String(c.id));
    if (!ids.length) return toast('请至少勾选一项可应用的变更', 'err');
    gs.applying = String(mid);
    renderGantt();
    let r = null, err = null;
    try { r = await api('/api/meetings/' + encodeURIComponent(mid) + '/apply', { method: 'POST', body: { change_ids: ids } }); }
    catch (e) { err = e; }
    gs.applying = '';
    if (r) {
      if (gs.selection) delete gs.selection[mid];
      gs.openMeetingId = String(mid);
      toast('已应用到甘特图：' + num(r.applied) + ' 项变更，变更记录已写入', 'ok');
    } else {
      toast('应用失败：' + ((err && err.message) || '未知错误'), 'err');
    }
    await refreshAll('gantt');
  }

  function importMeetingFile(input) {
    const file = input && input.files && input.files[0];
    if (!file) return;
    const name = String(file.name || '会议纪要');
    const finish = (text) => {
      text = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
      if (!text) { toast('文件内容为空：' + name, 'err'); return; }
      if (text.length > 30000) { toast('纪要内容超过 30000 个字符，请精简后再导入', 'err'); return; }
      const gs = state.gantt;
      const cur = (gs.meetingDraft && gs.meetingDraft.projectId === gs.projectId) ? gs.meetingDraft : newMeetingDraft(gs.projectId);
      gs.meetingDraft = Object.assign({}, cur, {
        projectId: gs.projectId,
        text: text,
        source: name,
        title: String(cur.title || '').trim() || name.replace(/\.(md|markdown|txt)$/i, '')
      });
      saveMeetingDraft();
      renderGantt();
      toast('已导入 ' + name, 'ok');
    };
    if (typeof FileReader === 'undefined') {
      if (file && typeof file.text === 'function') {
        file.text().then(finish).catch(() => toast('读取文件失败：' + name, 'err'));
        return;
      }
      return toast('当前环境不支持读取本地文件', 'err');
    }
    const reader = new FileReader();
    reader.onload = () => finish(reader.result);
    reader.onerror = () => toast('读取文件失败：' + name, 'err');
    reader.readAsText(file, 'utf-8');
  }


  // 反馈入口在网页控制台（桌面版 / DSH 插件内嵌页）都可用；列表即「网页后端」的反馈收件箱。
  // ---------------- 渲染：项目状态咨询（v2.2） ----------------
  // 只读问答：把问题、项目与语言发给 POST /api/consult，由服务端依据本地项目数据生成四章节回答；
  // 最近 6 条咨询存在 localStorage（pm_consult_history），刷新或 DSH 抽屉卸载重开后仍可回看。
  const LS_CONSULT_HISTORY = 'pm_consult_history';
  const CONSULT_HISTORY_MAX = 6;
  const CONSULT_LEVEL = {
    zh: { high: '高', mid: '中', low: '低', info: '提示' },
    en: { high: 'High', mid: 'Medium', low: 'Low', info: 'Info' }
  };
  const CONSULT_SECTION_ICONS = { progress: 'gauge', blockers: 'alert', milestones: 'flag', risks: 'shield' };

  function readConsultHistory() {
    try {
      const raw = localStorage.getItem(LS_CONSULT_HISTORY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter(x => x && typeof x === 'object' && x.result && typeof x.result.answer === 'string' && Array.isArray(x.result.sections)).slice(0, CONSULT_HISTORY_MAX);
    } catch (e) { return []; }
  }
  function saveConsultHistory() {
    try {
      const arr = (state.consult.history || []).slice(0, CONSULT_HISTORY_MAX);
      if (arr.length) localStorage.setItem(LS_CONSULT_HISTORY, JSON.stringify(arr));
      else localStorage.removeItem(LS_CONSULT_HISTORY);
    } catch (e) { /* 本地存储不可用：仅保留当前会话 */ }
  }
  function pushConsultHistory(result, question) {
    if (!result || !result.project) return;
    const pid = String(result.project.id || '');
    const entry = {
      question: String(question || ''),
      asked_at: String(result.generated_at || ''),
      project: { id: pid, name: String(result.project.name || '') },
      result: result
    };
    const rest = (state.consult.history || []).filter(h => !(h && h.question === entry.question && h.project && String(h.project.id) === pid));
    state.consult.history = [entry].concat(rest).slice(0, CONSULT_HISTORY_MAX);
    saveConsultHistory();
  }
  function consultQuickAsks() {
    const en = state.lang === 'en';
    return [
      { label: en ? 'Overall assessment' : '整体评估', question: en ? 'Give me an overall assessment of this project' : '请整体评估一下这个项目的状态' },
      { label: en ? 'Current progress' : '当前进展如何？', question: en ? 'What is the current progress of this project?' : '这个项目目前的进展如何？' },
      { label: en ? 'Blockers' : '有哪些阻力点？', question: en ? 'What are the current blockers?' : '当前有哪些阻力点？' },
      { label: en ? 'Milestones' : '最近的里程碑？', question: en ? 'What are the upcoming milestones?' : '最近的里程碑是什么？' },
      { label: en ? 'Potential risks' : '潜在风险？', question: en ? 'What are the potential risks?' : '有哪些潜在风险？' }
    ];
  }

  function renderConsultAnswer(result) {
    if (!result || !Array.isArray(result.sections)) return '';
    // 历史回答按当时生成的语言渲染标签，避免切换界面语言后旧回答标签与正文语言不一致
    const en = (result.lang || state.lang) === 'en';
    const levels = en ? CONSULT_LEVEL.en : CONSULT_LEVEL.zh;
    const focusText = result.overview
      ? (en ? 'Overall assessment' : '整体评估')
      : (en ? ('Focus: ' + (result.focus_labels || []).join(' · ')) : ('本次关注：' + (result.focus_labels || []).join(' · ')));
    const project = result.project || {};
    let html = '<div class="glass consult-answer" data-i18n-skip="1">' +
      '<div class="consult-answer-head">' +
      '<span class="consult-answer-icon">' + icon('chat', 18) + '</span>' +
      '<div class="consult-answer-headmain">' +
      '<div class="consult-answer-project">' + esc(project.name || '') + '</div>' +
      '<div class="consult-answer-meta">' + esc(result.generated_at || '') + ' · ' + esc(focusText) + '</div>' +
      '</div><span class="spacer"></span>' +
      (project.health !== null && project.health !== undefined
        ? '<span class="pill">' + (en ? 'Health ' : '健康度 ') + esc(project.health) + (project.health_label ? ' · ' + esc(project.health_label) : '') + '</span>'
        : '') +
      '</div>' +
      '<div class="consult-answer-lead">' + esc(result.answer || '') + '</div>' +
      '<div class="consult-sections">';
    result.sections.forEach(sec => {
      const points = Array.isArray(sec.points) ? sec.points : [];
      const pts = points.map(p => {
        const lv = p && p.level ? String(p.level) : 'info';
        return '<li class="consult-point"><span class="consult-level lv-' + esc(lv) + '">' + esc(levels[lv] || levels.info) + '</span><span class="consult-point-text">' + esc(p && p.text ? p.text : '') + '</span></li>';
      }).join('');
      html += '<section class="consult-section' + (sec.focus ? ' is-focus' : '') + '">' +
        '<div class="consult-section-head"><span class="consult-section-title">' + icon(CONSULT_SECTION_ICONS[sec.key] || 'chat', 15) + ' ' + esc(sec.title || '') + '</span>' +
        (sec.focus ? '<span class="pill pill-accent">' + (en ? 'Focus' : '本次关注') + '</span>' : '') + '</div>' +
        '<div class="consult-section-headline">' + esc(sec.headline || '') + '</div>' +
        (pts ? '<ul class="consult-points">' + pts + '</ul>' : '<div class="consult-sec-empty">' + (en ? 'No more details' : '暂无更多细节') + '</div>') +
        '</section>';
    });
    html += '</div>';
    const sources = Array.isArray(result.sources) ? result.sources : [];
    html += '<div class="consult-sources"><div class="consult-sources-title">' + icon('list', 14) + ' ' + (en ? 'Data basis' : '数据依据') + '</div>' +
      '<div class="consult-source-list">' + sources.map(s => '<span class="consult-source"><b>' + esc(s.label || '') + '</b>' + esc(s.detail || '') + '</span>').join('') + '</div></div>';
    html += '</div>';
    return html;
  }

  function renderConsult() {
    const host = $('#view-consult');
    if (!host) return;
    const c = state.consult || {};
    const projects = state.projects || [];
    const projectId = String(c.projectId || '');
    const draft = String(c.question || '');
    const canAsk = projects.length > 0 && !c.submitting;
    const quicks = consultQuickAsks();

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">项目状态咨询</div>' +
      '<div class="page-sub">用一句话询问项目状态，依据本机项目数据回答进展、阻力点、里程碑与潜在风险</div>' +
      '</div><div class="head-actions">' +
      '<span class="insp-ai-pill is-ok" title="回答仅使用本机已保存的项目数据，只读、不调用外部模型"><i></i>本地项目数据 · 只读</span>' +
      '</div></div>';

    html += '<div class="glass consult-ask">' +
      '<div class="consult-ask-head"><div class="consult-ask-title">' + icon('chat', 19) + ' 问问项目状态</div>' +
      '<span class="hint">回答只读引用项目数据，不会修改任何文件</span></div>' +
      '<div class="consult-ask-desc">选择项目后直接提问，答案来自项目档案、扫描结论、任务、提交与项目分析；不会调用外部模型。</div>' +
      '<div class="consult-form">' +
      '<div class="consult-field consult-field-project"><label class="field-label" for="consultProject">项目</label>' +
      '<select class="select" id="consultProject" aria-label="选择咨询项目"' + (projects.length ? '' : ' disabled') + '>' +
      (projects.length
        ? projects.map(p => '<option value="' + esc(p.id) + '"' + (String(p.id) === projectId ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('')
        : '<option value="">还没有项目</option>') +
      '</select></div>' +
      '<div class="consult-field consult-field-question"><label class="field-label" for="consultInput">你的问题</label>' +
      '<textarea class="textarea consult-textarea" id="consultInput" maxlength="500" rows="2" spellcheck="false" aria-label="咨询问题" placeholder="例如：这个项目目前进展如何？有哪些风险？">' + esc(draft) + '</textarea></div>' +
      '</div>' +
      '<div class="consult-form-foot">' +
      '<span class="consult-count" id="consultCount">' + draft.length + ' / 500</span>' +
      '<span class="consult-kbd"><kbd>Enter</kbd> 提交 · <kbd>Shift</kbd> + <kbd>Enter</kbd> 换行</span>' +
      '<span class="spacer"></span>' +
      '<button class="btn btn-primary" id="btnConsultAsk" type="button"' + (canAsk ? '' : ' disabled') + '>' +
      icon('search', 15) + (c.submitting ? ' 正在梳理项目数据…' : ' 开始咨询') + '</button>' +
      '</div>' +
      '<div class="consult-quick"><span class="consult-quick-label">快速提问</span>' +
      quicks.map(q => '<button type="button" class="consult-chip" data-consult-ask="' + esc(q.question) + '"' + (canAsk ? '' : ' disabled') + '>' + esc(q.label) + '</button>').join('') +
      '</div>' +
      (!projects.length
        ? '<div class="insp-warning">' + icon('alert', 16) + '<span><b>还没有项目：</b>请先在「项目」页创建项目，再回来咨询它的状态。</span></div>'
        : '') +
      (c.error ? '<div class="fb-error" id="consultError" role="alert">' + icon('alert', 15) + '<span>' + esc(c.error) + '</span></div>' : '') +
      '</div>';

    if (c.result) {
      html += renderConsultAnswer(c.result);
    } else if (!c.submitting) {
      html += '<div class="glass consult-guide">' +
        '<div class="consult-guide-title">' + icon('chat', 17) + ' 四类问题，一次看清</div>' +
        '<div class="consult-guide-grid">' +
        '<div class="consult-guide-item"><div class="consult-guide-name">' + icon('gauge', 15) + ' 进展</div><div class="hint">健康度、任务完成情况、最近提交与扫描结论</div></div>' +
        '<div class="consult-guide-item"><div class="consult-guide-name">' + icon('alert', 15) + ' 阻力点</div><div class="hint">阻塞 / 逾期任务、工作区与远端状态</div></div>' +
        '<div class="consult-guide-item"><div class="consult-guide-name">' + icon('flag', 15) + ' 里程碑</div><div class="hint">项目目标、下一步计划、到期与已完成节点</div></div>' +
        '<div class="consult-guide-item"><div class="consult-guide-name">' + icon('shield', 15) + ' 潜在风险</div><div class="hint">项目分析结论与派生风险提示</div></div>' +
        '</div>' +
        '<div class="hint">回答完全依据本机项目数据，不调用外部模型、不修改任何文件；咨询记录仅保存在本机浏览器。</div>' +
        '</div>';
    }

    const history = Array.isArray(c.history) ? c.history : [];
    if (history.length) {
      html += '<div class="glass consult-history">' +
        '<div class="consult-history-head"><div class="set-title">' + icon('clock', 17) + ' 最近咨询</div>' +
        '<button class="btn btn-sm" id="btnConsultClearHistory" type="button">' + icon('trash', 14) + ' 清空记录</button></div>' +
        '<div class="consult-history-list">' +
        history.map((h, i) => '<button type="button" class="consult-history-item" data-consult-open="' + i + '">' +
          '<span class="consult-history-q" data-i18n-skip="1">' + esc(h.question || '') + '</span>' +
          '<span class="consult-history-meta"><span class="pill" data-i18n-skip="1">' + esc((h.project && h.project.name) || '') + '</span>' +
          '<span class="muted">' + esc(relTime(h.asked_at || '') || h.asked_at || '') + '</span></span>' +
          '</button>').join('') +
        '</div></div>';
    }

    renderInto(host, html);
  }

  function insertConsultNewline(ta) {
    if (!ta) return;
    if (ta.value.length - (ta.selectionEnd - ta.selectionStart) >= 500) return;
    let inserted = false;
    try { inserted = document.execCommand('insertText', false, '\n'); } catch (e) { inserted = false; }
    if (inserted) return;
    const start = ta.selectionStart, end = ta.selectionEnd;
    ta.setRangeText('\n', start, end, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  async function submitConsult(questionOverride) {
    const c = state.consult;
    if (!c || c.submitting) return;
    const question = String(questionOverride !== undefined && questionOverride !== null ? questionOverride : (c.question || '')).trim();
    if (!question) {
      c.error = '请先输入你想咨询的问题';
      renderConsult();
      toast(c.error, 'err');
      return;
    }
    if (question.length > 500) {
      c.error = '咨询问题不能超过 500 个字符';
      renderConsult();
      toast(c.error, 'err');
      return;
    }
    const projects = state.projects || [];
    if (!projects.length) {
      c.error = '还没有项目，请先在「项目」页创建项目';
      renderConsult();
      toast(c.error, 'err');
      return;
    }
    c.question = question;
    c.submitting = true;
    c.error = '';
    c.result = null;
    renderConsult();
    let result = null, err = null;
    try {
      const pid = projects.some(p => String(p.id) === String(c.projectId)) ? c.projectId : '';
      result = await api('/api/consult', { method: 'POST', body: { question: question, project_id: pid, lang: state.lang === 'en' ? 'en' : 'zh' } });
    } catch (e) { err = e; }
    c.submitting = false;
    if (result) {
      c.result = result;
      c.error = '';
      if (result.project && result.project.id) {
        c.projectId = String(result.project.id);
        rememberHotProject(c.projectId);
      }
      pushConsultHistory(result, question);
      renderConsult();
      toast('已生成项目状态回答', 'ok');
    } else {
      c.error = '咨询失败：' + ((err && err.message) || '未知错误');
      renderConsult();
      toast(c.error, 'err');
    }
  }

  function fbSourceLabel(s) { return s === 'dsh' ? 'DSH 插件' : '网页控制台'; }

  function renderFeedback() {
    const host = $('#view-feedback');
    if (!host) return;
    const fb = state.feedback || {};
    const draft = String(fb.draft || '');
    const items = fb.items || [];

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">用户反馈</div>' +
      '<div class="page-sub">写下使用建议：提交后送到云端反馈收件箱，并同时记到本机 data/feedback.csv</div>' +
      '</div></div>';

    html += '<div class="glass set-group"><div class="set-title">' + icon('feedback', 17) + '写一条反馈</div>' +
      '<div class="set-desc">可以是使用中遇到的问题、希望新增的能力，或任何建议。提交后会送到云端反馈收件箱，并同时保存一份到本机 data/feedback.csv。</div>' +
      '<div class="field"><label class="field-label" for="fbContent">反馈内容</label>' +
      '<textarea class="textarea" id="fbContent" maxlength="2000" rows="5" placeholder="写下你的使用建议…">' +
      '\n' + esc(draft) + '</textarea>' +
      '<div class="hint"><span id="fbCount">' + draft.length + '</span> / 2000</div></div>' +
      (fb.error ? '<div class="fb-error" id="fbError" role="alert">' + icon('alert', 15) + '<span>' + esc(fb.error) + '</span></div>' : '') +
      '<div class="row-wrap mt8">' +
      '<button class="btn btn-primary" id="btnFbSubmit" type="button"' + (fb.submitting ? ' disabled' : '') + '>' +
      icon('feedback', 15) + (fb.submitting ? ' 提交中…' : ' 提交反馈') + '</button>' +
      '<span class="hint" style="margin:0">提交成功后，反馈会立刻显示在下方列表里</span>' +
      '</div></div>';

    html += '<div class="glass set-group"><div class="set-title">' + icon('list', 17) + '已提交的反馈' +
      '<span class="pill" style="margin-left:6px">' + items.length + '</span></div>' +
      '<div class="set-desc">按提交时间倒序排列，最新提交的在最前。这里显示本机 data/feedback.csv 的副本。</div>';
    if (!items.length) {
      html += '<div class="empty">' + icon('feedback', 30) +
        '<div class="empty-text">还没有提交过反馈</div><div class="hint">在上面的输入框写下第一条建议。</div></div>';
    } else {
      items.forEach(it => {
        html += '<div class="fb-item">' +
          '<div class="fb-item-meta">' +
          '<span class="pill">' + esc(fbSourceLabel(it.source)) + '</span>' +
          '<span class="fb-item-time">' + esc(it.created_at || '') + '</span>' +
          '</div>' +
          '<div class="fb-item-content" data-i18n-skip="1">' + esc(it.content || '') + '</div>' +
          '</div>';
      });
    }
    html += '</div>';

    renderInto(host, html);
    if (fb.autofocus) {
      fb.autofocus = false;
      const input = $('#fbContent');
      if (input && typeof input.focus === 'function') input.focus();
    }
  }

  async function submitFeedback() {
    const fb = state.feedback;
    if (!fb || fb.submitting) return;
    const content = String(fb.draft || '').trim();
    if (!content) {
      fb.error = '反馈内容不能为空';
      renderFeedback();
      toast(fb.error, 'err');
      return;
    }
    if (content.length > 2000) {
      fb.error = '反馈内容不能超过 2000 个字符';
      renderFeedback();
      toast(fb.error, 'err');
      return;
    }
    fb.submitting = true;
    fb.error = '';
    renderFeedback();
    try {
      const row = await api('/api/feedback', { method: 'POST', body: { content: content, source: dshBridgeNested() ? 'dsh' : 'web' } });
      fb.submitting = false;
      fb.draft = '';
      fb.items = [row].concat((fb.items || []).filter(x => x && x.id !== row.id));
      fb.total = num(fb.total) + 1;
      fb.lastSubmittedAt = row.created_at || '';
      renderFeedback();
      toast('反馈已提交，感谢你的建议', 'ok');
      reportDshHold();
    } catch (e) {
      fb.submitting = false;
      fb.error = '提交失败：' + ((e && e.message) || '未知错误');
      renderFeedback();
      toast(fb.error, 'err');
    }
  }

  // ---------------- 渲染：目标队列 ----------------
  const QUEUE_STATUS_LABEL = { draft: '待评估', evaluated: '已评估', confirmed: '已确认', doing: '进行中', dismissed: '已放弃' };

  /** 排序：sort_order 升序，同值按创建时间 */
  function queueSorted(list) {
    return (list || []).slice().sort((a, b) =>
      (num(a.sort_order) - num(b.sort_order)) || String(a.created_at).localeCompare(String(b.created_at)));
  }

  function renderQueue() {
    const host = $('#view-queue');
    const projects = state.projects || [];
    const pid = state.queueProject;
    const list = queueSorted(state.queue);
    const byId = {};
    list.forEach(q => { byId[q.id] = q; });

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">目标队列</div>' +
      '<div class="page-sub">把想做的功能排队 → AI 评估优先级 / 复杂度 / 依赖 → 确认 → 生成开发提示词</div>' +
      '</div><div class="head-actions">' +
      '<button class="btn btn-primary btn-sm" id="btnQueueEval">' + icon('wand', 15) + ' AI 评估</button>' +
      '</div></div>';

    if (!projects.length) {
      html += '<div class="glass card">' + emptyState('还没有项目，先创建项目再维护目标队列',
        '<button class="btn btn-primary btn-sm" id="btnNewProject2">' + icon('plus', 15) + ' 新增第一个项目</button>') + '</div>';
      renderInto(host, html);
      return;
    }

    // 工具条：项目选择 + 添加功能
    html += '<div class="searchbar">' +
      '<select class="select" id="qProject" style="min-width:170px;flex:0 0 auto">' +
      projectSelectOptions(projects, pid) +
      '</select>' +
      projectSortSelectHtml('qProjectSort') +
      '<input class="input" id="qNewTitle" placeholder="新功能标题，如：支持导出 CSV 报表" style="flex:1.2;min-width:170px">' +
      '<input class="input" id="qNewDesc" placeholder="一句话描述（可选）" style="flex:2;min-width:200px">' +
      '<button class="btn btn-sm" id="btnQueueAdd">' + icon('plus', 15) + ' 添加</button>' +
      '</div>';

    // 调整反馈：进入下一轮评估提示词，实现与 AI 的多轮沟通
    html += '<div class="searchbar">' +
      '<input class="input" id="qFeedback" placeholder="调整反馈（可选）：如「把 X 提前，X 依赖 Y」，会进入下一轮评估提示词" style="flex:1;min-width:220px">' +
      '</div>';

    // 最近一次评估的整体架构关系说明
    if (state.queueOverview) {
      html += '<div class="q-overview">' + icon('wand', 15) + '<span><b>整体架构关系：</b>' + esc(state.queueOverview) + '</span></div>';
    }

    if (!list.length) {
      html += '<div class="glass card">' + emptyState('这个项目的队列为空',
        '<button class="btn btn-primary btn-sm" id="btnQueueEval2">' + icon('wand', 15) + ' 添加功能后点这里 AI 评估</button>') + '</div>';
      renderInto(host, html);
      return;
    }

    list.forEach(it => {
      const st = it.status || 'draft';
      const dismissed = st === 'dismissed';
      const cx = num(it.complexity);
      const dots = cx >= 1 ? '●'.repeat(Math.min(5, cx)) + '○'.repeat(5 - Math.min(5, cx)) : '—';
      const pri = QUEUE_PRIORITY.includes(it.priority) ? it.priority : '';
      // 优先级来源：AI 评估过（有评估说明）标 AI，纯手填标手动
      const priSrc = it.ai_summary ? 'AI' : '手动';
      const depIds = String(it.depends_on || '').split(',').map(s => s.trim()).filter(Boolean);
      const depChips = depIds.map(did => {
        const dq = byId[did];
        return '<span class="pill">' + esc(dq ? dq.title : '（未知项）') + '</span>';
      }).join('');

      const stPill = { draft: 'pill', evaluated: 'pill-info', confirmed: 'pill-ok', doing: 'pill-accent', dismissed: 'pill' }[st] || 'pill';

      html += '<div class="glass q-card' + (dismissed ? ' q-dismissed' : '') + '">' +
        '<div class="q-top">' +
        '<div class="q-title">' + esc(it.title) + '</div>' +
        '<span class="pill ' + stPill + '">' + esc(QUEUE_STATUS_LABEL[st] || st) + '</span>' +
        (pri ? '<span class="pill pill-' + pri.toLowerCase() + '" title="' + priSrc + '建议">' + esc(pri) + ' · ' + priSrc + '</span>' : '') +
        '<div class="q-actions">' +
        '<button class="btn btn-icon btn-sm" data-qact="up" data-id="' + esc(it.id) + '" title="上移" aria-label="上移">' + icon('up', 14) + '</button>' +
        '<button class="btn btn-icon btn-sm" data-qact="down" data-id="' + esc(it.id) + '" title="下移" aria-label="下移">' + icon('down', 14) + '</button>' +
        ((st === 'draft' || st === 'evaluated')
          ? '<button class="btn btn-sm" data-qact="confirm" data-id="' + esc(it.id) + '" title="确认评估结果">' + icon('check', 14) + ' 确认</button>' : '') +
        (st === 'confirmed'
          ? '<button class="btn btn-primary btn-sm" data-qact="task" data-id="' + esc(it.id) + '" title="在任务表创建任务并进入执行">' + icon('play', 14) + ' 转为任务</button>' : '') +
        ((st === 'draft' || st === 'evaluated' || st === 'confirmed')
          ? '<button class="btn btn-sm btn-danger" data-qact="dismiss" data-id="' + esc(it.id) + '" title="放弃这项功能">放弃</button>' : '') +
        '<button class="btn btn-icon btn-sm" data-qact="delete" data-id="' + esc(it.id) + '" title="删除" aria-label="删除">' + icon('trash', 14) + '</button>' +
        '</div></div>';

      if (it.description) {
        html += '<div class="q-desc">' + esc(it.description) + '</div>';
      }

      html += '<div class="q-meta">' +
        '<span title="复杂度 1-5">复杂度 <span class="q-dots">' + dots + '</span></span>' +
        (depChips ? '<span class="row" style="gap:5px">依赖 ' + depChips + '</span>' : '') +
        (it.assessed_at ? '<span>评估于 ' + esc(relTime(it.assessed_at)) + '</span>' : '') +
        '</div>';

      if (it.ai_summary) {
        html += '<details class="q-details"><summary>' + icon('wand', 14) + ' 评估说明</summary>' +
          '<div class="muted" style="white-space:pre-wrap;line-height:1.6;margin-top:6px">' + esc(it.ai_summary) + '</div></details>';
      }
      if (it.dev_prompt) {
        html += '<details class="q-details"><summary>' + icon('code', 14) + ' 开发提示词</summary>' +
          '<div class="row mt8" style="justify-content:flex-end"><button class="btn btn-sm" data-qcopy="' + esc(it.id) + '">' + icon('copy', 14) + ' 复制提示词</button></div>' +
          '<div class="result-box mt8">' + esc(it.dev_prompt) + '</div></details>';
      }
      html += '</div>';
    });
    renderInto(host, html);
  }

  const QUEUE_PRIORITY = ['P0', 'P1', 'P2'];

  // 排序操作进行中标志：上移/下移是「两条 PATCH 交换 sort_order」，非原子。
  // 不上锁的话连点会并发发起多轮交换，结果是顺序错乱甚至两项同分。
  let queueReorderBusy = false;
  /** 队列项操作：上移 / 下移 / 确认 / 转为任务 / 放弃 / 删除 */
  async function queueAction(act, id) {
    const list = queueSorted(state.queue);
    const it = list.find(q => q.id === id);
    if (!it) return;
    const reorder = act === 'up' || act === 'down';
    if (reorder && queueReorderBusy) return;
    if (reorder) queueReorderBusy = true;
    try {
      if (reorder) {
        const idx = list.indexOf(it);
        const nb = list[act === 'up' ? idx - 1 : idx + 1];
        if (!nb) return;
        // 与相邻项交换 sort_order（上移下移代替拖拽排序）
        await api('/api/queue/' + it.id, { method: 'PATCH', body: { sort_order: num(nb.sort_order) } });
        await api('/api/queue/' + nb.id, { method: 'PATCH', body: { sort_order: num(it.sort_order) } });
        refreshAll('queue');
      } else if (act === 'confirm') {
        await api('/api/queue/' + it.id + '/confirm', { method: 'POST' });
        toast('已确认，可「转为任务」', 'ok');
        refreshAll('queue');
      } else if (act === 'task') {
        const r = await api('/api/queue/' + it.id + '/to-task', { method: 'POST' });
        toast('已转为任务「' + r.task.title + '」，请到任务页派发执行', 'ok');
        refreshAll('queue');
      } else if (act === 'dismiss') {
        await api('/api/queue/' + it.id, { method: 'PATCH', body: { status: 'dismissed' } });
        toast('已放弃该项', 'ok');
        refreshAll('queue');
      } else if (act === 'delete') {
        confirmModal('删除队列项', '确定删除「<b>' + esc(it.title) + '</b>」吗？<br><br>此操作不可撤销。', async () => {
          try { await api('/api/queue/' + it.id, { method: 'DELETE' }); toast('已删除', 'ok'); refreshAll('queue'); }
          catch (e) { toast('删除失败：' + e.message, 'err'); }
        }, '确定删除');
      }
    } catch (e) {
      toast('操作失败：' + e.message, 'err');
      // 失败时界面可能停在乐观状态（尤其上移/下移只成功了一半、或删除失败但已从列表移除的场合），
      // 拉一次服务端真值自愈，别让界面和数据对不上。
      refreshAll('queue');
    } finally {
      if (reorder) queueReorderBusy = false;
    }
  }

  /** 应用评估结果（manual 粘贴原文 / api·cli 编辑后的对象都走这里） */
  async function queueApply(pid, assessment) {
    const r = await api('/api/queue/apply', { method: 'POST', body: { project_id: pid, assessment } });
    $('#modalHost').innerHTML = '';
    state.queueOverview = r.overview || '';
    toast('已应用评估结果：更新 ' + r.applied + ' 项' +
      (r.unmatched && r.unmatched.length ? '，未匹配 ' + r.unmatched.length + ' 项' : ''), 'ok');
    if (r.unmatched && r.unmatched.length) toast('未匹配项：' + r.unmatched.join('、'), 'err');
    refreshAll('queue');
  }

  /** manual 通道评估弹窗：提示词 + 复制 + 粘贴区 + 解析并应用（api/cli 解析失败时也降级到这里） */
  function openQueueManualModal(pid, prompt, opts) {
    opts = opts || {};
    const html = '<div class="scrim" id="scrim"><div class="modal modal-wide">' +
      '<div class="modal-head">' + icon('wand', 18) + '<span class="modal-title">目标队列 · AI 评估</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="qeClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      (opts.error ? '<div class="result-box" style="color:var(--danger);margin-bottom:12px">自动解析失败：' + esc(opts.error) + '<br>可检查 AI 输出后手动修正 JSON，或到设置页切回 manual 通道重试。</div>' : '') +
      '<div class="set-desc">当前为「仅生成提示词」通道：<b>复制</b>下面的评估提示词 → 粘贴到任意 AI 编码工具（Kimi Code / Claude 等）→ 把返回的 JSON 整段粘到下方 → 「解析并应用」。</div>' +
      '<div class="field"><label class="field-label">评估提示词（只读）</label>' +
      '<textarea class="prompt-box" id="qePrompt" readonly style="min-height:190px">' + esc(prompt || '') + '</textarea>' +
      '<div class="row mt8"><button class="btn btn-sm" id="qeCopy">' + icon('copy', 15) + ' 复制提示词</button></div></div>' +
      '<div class="field"><label class="field-label">粘贴 AI 返回的 JSON</label>' +
      '<textarea class="textarea mono" id="qePaste" placeholder="把 AI 返回的 ```json 内容整段粘到这里（允许带代码块标记，服务端会容错解析）">' + esc(opts.rawOutput || '') + '</textarea></div>' +
      '<div class="modal-foot"><button class="btn" id="qeCancel">取消</button>' +
      '<button class="btn btn-primary" id="qeApply">' + icon('check', 15) + ' 解析并应用</button></div></div></div>';
    $('#modalHost').innerHTML = html;

    const close = () => { $('#modalHost').innerHTML = ''; };
    $('#qeClose').onclick = close;
    $('#qeCancel').onclick = close;
    $('#scrim').onclick = (e) => { if (e.target.id === 'scrim') close(); };
    $('#qeCopy').onclick = async () => {
      if (await copyText($('#qePrompt').value)) toast('提示词已复制到剪贴板', 'ok');
      else toast('复制失败，请手动选择提示词复制', 'err');
    };
    $('#qeApply').onclick = async () => {
      const text = ($('#qePaste').value || '').trim();
      if (!text) return toast('请粘贴 AI 返回的 JSON', 'err');
      try { await queueApply(pid, text); }
      catch (e) { toast('应用失败：' + e.message, 'err'); }
    };
  }

  /** api / cli 通道评估结果弹窗：AI 建议 + 可编辑字段，保存时写回 */
  function openQueueEvalModal(pid, assessment) {
    const raw = (assessment && assessment.items) || [];
    const overview = (assessment && assessment.overview) || '';
    let body = '';
    raw.forEach((a, i) => {
      const depTitles = (Array.isArray(a.depends_on) ? a.depends_on : String(a.depends_on || '').split(','))
        .map(s => String(s).trim()).filter(Boolean);
      body += '<div class="qe-item" data-title="' + esc(a.title || '') + '">' +
        '<div class="row" style="justify-content:space-between;flex-wrap:wrap"><b style="font-size:14px">' + (i + 1) + '. ' + esc(a.title || '') + '</b>' +
        '<span class="muted" style="font-size:11.5px">按标题匹配回写，可随意修改</span></div>' +
        '<div class="field-row mt8">' +
        '<div class="field"><label class="field-label">优先级</label><select class="select qe-pri">' +
        QUEUE_PRIORITY.map(p => '<option value="' + p + '"' + (String(a.priority || '').toUpperCase() === p ? ' selected' : '') + '>' + p + '</option>').join('') +
        '</select></div>' +
        '<div class="field"><label class="field-label">复杂度 1-5</label><input class="input qe-cx" type="number" min="0" max="5" value="' + esc(num(a.complexity)) + '"></div>' +
        '</div>' +
        '<div class="field"><label class="field-label">依赖项（逗号分隔的队列项标题）</label><input class="input qe-dep" value="' + esc(depTitles.join(', ')) + '"></div>' +
        '<div class="field"><label class="field-label">评估说明</label><textarea class="textarea qe-sum">' + esc(a.summary || '') + '</textarea></div>' +
        '<div class="field"><label class="field-label">开发提示词</label><textarea class="textarea mono qe-dev" style="min-height:110px">' + esc(a.dev_prompt || '') + '</textarea></div>' +
        '</div>';
    });
    const html = '<div class="scrim" id="scrim"><div class="modal modal-wide">' +
      '<div class="modal-head">' + icon('wand', 18) + '<span class="modal-title">评估结果（可编辑）</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="qeClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="set-desc">AI 给出的评估建议，每项的优先级 / 复杂度 / 依赖 / 说明 / 开发提示词都可以直接改；「保存评估结果」按标题匹配写回队列项。</div>' +
      '<div class="field"><label class="field-label">整体架构关系说明（overview）</label>' +
      '<textarea class="textarea" id="qeOverview">' + esc(overview) + '</textarea></div>' +
      body +
      '<div class="modal-foot"><button class="btn" id="qeCancel">取消</button>' +
      '<button class="btn btn-primary" id="qeSave">' + icon('save', 15) + ' 保存评估结果</button></div></div></div>';
    $('#modalHost').innerHTML = html;

    const close = () => { $('#modalHost').innerHTML = ''; };
    $('#qeClose').onclick = close;
    $('#qeCancel').onclick = close;
    $('#scrim').onclick = (e) => { if (e.target.id === 'scrim') close(); };
    $('#qeSave').onclick = async () => {
      const items2 = $$('.qe-item').map((el, i) => ({
        title: el.getAttribute('data-title'),
        priority: $('.qe-pri', el).value,
        complexity: num($('.qe-cx', el).value),
        // 兼容中文 / 英文逗号分隔
        depends_on: ($('.qe-dep', el).value || '').split(/[,，]/).map(s => s.trim()).filter(Boolean),
        summary: $('.qe-sum', el).value,
        dev_prompt: $('.qe-dev', el).value,
        sort_order: i + 1
      }));
      try { await queueApply(pid, { overview: $('#qeOverview').value, items: items2 }); }
      catch (e) { toast('保存失败：' + e.message, 'err'); }
    };
  }

  /** 点「AI 评估」：按全局派发通道分流，manual 出提示词弹窗，api/cli 直接执行并解析 */
  async function queueEvaluate() {
    const pid = state.queueProject;
    if (!pid) return toast('请先选择项目', 'err');
    if (!(state.queue || []).length) return toast('队列还是空的，先添加功能', 'err');
    const btn = $('#btnQueueEval');
    const old = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.textContent = '评估中…'; }
    try {
      const feedbackEl = $('#qFeedback');
      const r = await api('/api/queue/evaluate', {
        method: 'POST',
        body: { project_id: pid, feedback: feedbackEl ? feedbackEl.value : '' }
      });
      if (r.channel === 'manual') openQueueManualModal(pid, r.prompt);
      else if (r.ok === false) openQueueManualModal(pid, r.prompt || '', { error: r.error, rawOutput: r.rawOutput });
      else openQueueEvalModal(pid, r.assessment);
    } catch (e) {
      toast('评估失败：' + e.message, 'err');
    } finally {
      const b2 = $('#btnQueueEval');
      if (b2) { b2.disabled = false; b2.innerHTML = old; }
    }
  }

  // ---------------- 渲染：架构 ----------------
  function renderArchitecture() {
    const host = $('#view-architecture');
    const arch = state.architecture;
    const projects = state.projects || [];
    const channel = (state.settings || {}).dispatch_channel || 'manual';
    const record = arch.record;

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">项目架构</div>' +
      '<div class="page-sub">收集项目中的 Markdown 文档，评估系统架构与功能组成，生成 Mermaid 架构图</div>' +
      '</div><div class="head-actions">' +
      (projects.length ? '<select class="select" id="archProject">' +
        projectSelectOptions(projects, arch.projectId) +
        '</select>' + projectSortSelectHtml('archProjectSort') : '') +
      '</div></div>';

    if (!projects.length) {
      html += '<div class="glass card">' + emptyState('还没有项目。先在「项目」视图新增项目，再回来做架构梳理。') + '</div>';
      renderInto(host, html);
      return;
    }

    // 操作区
    const chanHint = channel === 'manual'
      ? '当前为<b>仅生成</b>模式：点击后将生成分析提示词，复制到你习惯的 AI 编码工具执行，再把结果粘贴回来即可。'
      : '将通过已配置的 <b>' + esc(channel) + '</b> 通道自动执行分析，结果自动入库并渲染。';
    const mdPrev = arch.mdPreview;
    html += '<div class="glass card mb16"><div class="card-head">' + icon('chip', 17) + '<span class="card-title">架构分析</span></div>' +
      '<div class="arch-chan hint">' + chanHint + '</div>' +
      (mdPrev ? '<div class="muted mt8" style="font-size:12px">将收集 ' + mdPrev.fileCount + ' 份文档（约 ' + Math.max(1, Math.round(num(mdPrev.totalBytes) / 1024)) + ' KB）' +
        (mdPrev.truncated ? '，超出上限部分已截断' : '') +
        (mdPrev.files && mdPrev.files.length ? '：<span class="arch-files">' + mdPrev.files.map(f => '<code>' + esc(f) + '</code>').join(' ') + '</span>' : '') +
        '</div>' : '') +
      '<div class="mt8"><button class="btn btn-primary btn-sm" id="btnArchRun">' + icon('wand', 15) + (record ? ' 重新分析' : ' 开始分析') + '</button></div>' +
      '</div>';

    // manual 通道生成的提示词
    if (arch.prompt) {
      html += '<div class="glass card mb16"><div class="card-head">' + icon('code', 17) + '<span class="card-title">分析提示词（复制到 AI 工具执行）</span>' +
        '<span class="spacer"></span><button class="btn btn-sm" id="btnArchCopyPrompt">' + icon('copy', 15) + ' 复制</button></div>' +
        '<pre class="arch-raw" id="archPromptText">' + esc(arch.prompt) + '</pre></div>';
    }

    // 分析结果
    if (record) {
      const okRec = record.status === 'done';
      html += '<div class="glass card mb16"><div class="card-head">' + icon('target', 17) + '<span class="card-title">分析结果</span>' +
        '<span class="spacer"></span>' +
        '<span class="pill ' + (okRec ? 'pill-accent' : 'pill-p0') + '">' + (okRec ? '成功' : '失败') + '</span>' +
        (record.channel ? '<span class="pill">' + esc(record.channel) + '</span>' : '') +
        (record.updated_at ? '<span class="muted" style="font-size:12px">更新于 ' + esc(relTime(record.updated_at)) + '</span>' : '') +
        '</div>';
      if (!okRec) {
        html += '<div class="row" style="color:var(--danger)">' + icon('alert', 18) + '<span>' + esc(record.error || '分析失败') + '</span></div>';
      } else {
        if (record.summary) {
          html += '<div class="arch-summary">' + esc(record.summary).split(/\n{2,}/).map(x => '<p>' + x.replace(/\n/g, '<br>') + '</p>').join('') + '</div>';
        }
        html += '<div class="arch-caption muted">架构图</div><div class="arch-diagram" id="archMermaid"></div>';
        let srcFiles = [];
        try { srcFiles = JSON.parse(record.source_files || '[]'); } catch (e) { }
        if (srcFiles.length) {
          html += '<div class="arch-caption muted">来源文档（' + srcFiles.length + ' 份）</div><div class="arch-files">' +
            srcFiles.map(f => '<code>' + esc(f) + '</code>').join(' ') + '</div>';
        }
      }
      if (record.analysis_md) {
        html += '<div class="mt8"><button class="btn btn-sm" data-arch-toggle>' + icon('code', 15) + ' AI 输出原文</button></div>' +
          '<pre class="arch-raw hide" id="archRawMd">' + esc(record.analysis_md) + '</pre>';
      }
      html += '</div>';
    } else if (!arch.prompt) {
      html += '<div class="glass card">' + emptyState('还没有分析结果。点击「开始分析」生成提示词，或配置 AI 通道后自动执行。') + '</div>';
    }

    renderInto(host, html);

    if (record && record.status === 'done' && record.mermaid) renderArchDiagram(record.mermaid);
  }

  /** 按需加载 vendor/mermaid.min.js（约 3.3MB，只在首次渲染架构图时拉取，避免拖慢首屏） */
  let mermaidLoading = null;
  function loadMermaid() {
    if (window.mermaid) return Promise.resolve();
    if (mermaidLoading) return mermaidLoading;
    mermaidLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/mermaid.min.js';
      s.onload = resolve;
      s.onerror = () => { mermaidLoading = null; reject(new Error('mermaid.min.js 加载失败')); };
      document.head.appendChild(s);
    });
    return mermaidLoading;
  }

  /** Mermaid 本地渲染（vendor/mermaid.min.js），失败时回退为原始代码 */
  async function renderArchDiagram(code) {
    const box = $('#archMermaid');
    if (!box) return;
    try {
      await loadMermaid();
      mermaid.initialize({
        startOnLoad: false,
        theme: themeIsLight(state.theme) ? 'default' : 'dark',
        securityLevel: 'loose'
      });
      const pre = document.createElement('pre');
      pre.className = 'mermaid';
      pre.textContent = code;
      box.innerHTML = '';
      box.appendChild(pre);
      await mermaid.run({ nodes: [pre] });
    } catch (e) {
      box.innerHTML = '<div class="muted mb8">Mermaid 渲染失败，显示原始代码：</div><pre class="arch-raw">' + esc(code) + '</pre>';
    }
  }

  // ---------------- 渲染：项目分析 ----------------
  function renderAnalysis() {
    const host = $('#view-analysis');
    const an = state.analysis;
    const projects = state.projects || [];
    const channel = (state.settings || {}).dispatch_channel || 'manual';
    const record = an.record;

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">项目分析</div>' +
      '<div class="page-sub">评估每个项目的当前软件（技术栈）、程序功能、安全、执行效率与相关指标</div>' +
      '</div><div class="head-actions">' +
      (projects.length ? '<select class="select" id="anProject">' +
        projectSelectOptions(projects, an.projectId) +
        '</select>' + projectSortSelectHtml('anProjectSort') : '') +
      '</div></div>';

    if (!projects.length) {
      html += '<div class="glass card">' + emptyState('还没有项目。先在「项目」视图新增项目，再回来做项目分析。') + '</div>';
      renderInto(host, html);
      return;
    }

    // 操作区
    const chanHint = channel === 'manual'
      ? '当前为<b>仅生成</b>模式：点击后生成评估提示词，复制到 AI 工具执行。也可在「设置 → 夜间调度」开启夜间自动分析（需配合 API / CLI 通道）。'
      : '将通过已配置的 <b>' + esc(channel) + '</b> 通道自动执行评估，结果自动入库并渲染。';
    const prev = an.ctxPreview;
    html += '<div class="glass card mb16"><div class="card-head">' + icon('gauge', 17) + '<span class="card-title">项目分析</span></div>' +
      '<div class="arch-chan hint">' + chanHint + '</div>' +
      (prev ? '<div class="muted mt8" style="font-size:12px">将收集 ' + num(prev.manifestCount) + ' 份依赖清单、' + num(prev.docCount) + ' 份文档' +
        (prev.manifests && prev.manifests.length ? '：<span class="arch-files">' + prev.manifests.map(f => '<code>' + esc(f) + '</code>').join(' ') + '</span>' : '') +
        '</div>' : '') +
      '<div class="mt8"><button class="btn btn-primary btn-sm" id="btnAnRun">' + icon('wand', 15) + (record ? ' 重新分析' : ' 开始分析') + '</button></div>' +
      '</div>';

    // manual 通道生成的提示词
    if (an.prompt) {
      html += '<div class="glass card mb16"><div class="card-head">' + icon('code', 17) + '<span class="card-title">评估提示词（复制到 AI 工具执行）</span>' +
        '<span class="spacer"></span><button class="btn btn-sm" id="btnAnCopyPrompt">' + icon('copy', 15) + ' 复制</button></div>' +
        '<pre class="arch-raw" id="anPromptText">' + esc(an.prompt) + '</pre></div>';
    }

    // 分析结果
    if (record) {
      const okRec = record.status === 'done';
      html += '<div class="glass card mb16"><div class="card-head">' + icon('target', 17) + '<span class="card-title">分析结果</span>' +
        '<span class="spacer"></span>' +
        '<span class="pill ' + (okRec ? 'pill-accent' : 'pill-p0') + '">' + (okRec ? '成功' : '失败') + '</span>' +
        (record.channel ? '<span class="pill">' + esc(record.channel) + '</span>' : '') +
        (record.updated_at ? '<span class="muted" style="font-size:12px">更新于 ' + esc(relTime(record.updated_at)) + '</span>' : '') +
        '</div>';
      if (!okRec) {
        html += '<div class="row" style="color:var(--danger)">' + icon('alert', 18) + '<span>' + esc(record.error || '分析失败') + '</span></div>';
      } else {
        // 综合评分 + 四维指标
        const score = num(record.score);
        let metrics = {};
        try { metrics = JSON.parse(record.metrics || '{}'); } catch (e) { }
        html += '<div class="an-head">' +
          healthRing(score, '综合评分') +
          '<div class="an-metrics">' +
          Object.keys(metrics).map(k => {
            const v = Math.max(0, Math.min(100, num(metrics[k])));
            const c = v >= 80 ? 'var(--ok)' : v >= 60 ? 'var(--info)' : v >= 40 ? 'var(--warn)' : 'var(--danger)';
            return '<div class="an-metric"><div class="an-metric-top"><span>' + esc(k) + '</span><b style="color:' + c + '">' + v + '</b></div>' +
              '<div class="an-bar"><i style="width:' + v + '%;background:' + c + '"></i></div></div>';
          }).join('') +
          '</div></div>';

        // 总览
        if (record.summary) {
          html += '<div class="an-section">' + icon('bolt', 15) + '总览</div>' +
            '<div class="arch-summary">' + esc(record.summary).split(/\n{2,}/).map(x => '<p>' + x.replace(/\n/g, '<br>') + '</p>').join('') + '</div>';
        }
        // 四个评估维度
        const sections = [
          ['software', '当前软件 / 技术栈', 'chip'],
          ['functionality', '程序功能', 'grid'],
          ['security', '安全评估', 'alert'],
          ['efficiency', '执行效率', 'bolt']
        ];
        for (const kv of sections) {
          if (record[kv[0]]) {
            html += '<div class="an-section">' + icon(kv[2], 15) + esc(kv[1]) + '</div>' +
              '<div class="arch-summary">' + esc(record[kv[0]]).split(/\n{2,}/).map(x => '<p>' + x.replace(/\n/g, '<br>') + '</p>').join('') + '</div>';
          }
        }
        // 风险
        let risks = [];
        try { risks = JSON.parse(record.risks || '[]'); } catch (e) { }
        if (Array.isArray(risks) && risks.length) {
          html += '<div class="an-section">' + icon('alert', 15) + '风险点</div><div class="an-list an-list-danger">' +
            risks.map(r => '<div class="an-item">' + esc(r) + '</div>').join('') + '</div>';
        }
        // 建议
        let sugs = [];
        try { sugs = JSON.parse(record.suggestions || '[]'); } catch (e) { }
        if (Array.isArray(sugs) && sugs.length) {
          html += '<div class="an-section">' + icon('wand', 15) + '改进建议</div><div class="an-list">' +
            sugs.map(s => '<div class="an-item">' + esc(s) + '</div>').join('') + '</div>';
        }
      }
      if (record.raw) {
        html += '<div class="mt8"><button class="btn btn-sm" data-an-toggle>' + icon('code', 15) + ' AI 输出原文</button></div>' +
          '<pre class="arch-raw hide" id="anRawMd">' + esc(record.raw) + '</pre>';
      }
      html += '</div>';
    } else if (!an.prompt) {
      html += '<div class="glass card">' + emptyState('还没有分析结果。点击「开始分析」生成提示词，或配置 AI 通道后自动执行。') + '</div>';
    }

    renderInto(host, html);
  }

  // ---------------- 渲染：规则同步（v1.9）----------------
  const RULE_STATUS = {
    'in-sync': { cls: 'pill-ok', label: '一致' },
    'drift': { cls: 'pill-danger', label: '漂移' },
    'missing': { cls: 'pill-p1', label: '缺失' },
    'unmatched': { cls: '', label: '未匹配' },
    'pending': { cls: '', label: '未同步' },
    'error': { cls: 'pill-danger', label: '出错' }
  };
  function ruleStatusPill(st) {
    const d = RULE_STATUS[st] || RULE_STATUS['pending'];
    return '<span class="pill ' + d.cls + '">' + d.label + '</span>';
  }

  function renderRules() {
    const host = $('#view-rules');
    const rs = state.rules || { items: [], targets: [], labels: {}, paths: {} };
    const labels = rs.labels || {};
    const disc = state.ruleDiscover || { items: null };

    // 状态计数（漂移即告警，>0 醒目）
    const counts = {};
    (rs.items || []).forEach(r => Object.values(r.syncs || {}).forEach(s => { counts[s.status] = (counts[s.status] || 0) + 1; }));

    // 规则卡片按「最需要关注的排前面」排序：漂移/缺失 > 出错 > 未同步 > 未匹配 > 一致
    const STATUS_RANK = { 'drift': 0, 'missing': 1, 'error': 2, 'pending': 3, 'unmatched': 4, 'in-sync': 5 };
    const items = (rs.items || []).slice().sort((a, b) => {
      const rankOf = (r) => {
        const sts = Object.values(r.syncs || {}).map(s => s.status);
        return sts.length ? Math.min.apply(null, sts.map(s => (STATUS_RANK[s] !== undefined ? STATUS_RANK[s] : 6))) : 3;
      };
      return rankOf(a) - rankOf(b);
    });

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">规则同步</div>' +
      '<div class="page-sub">核心工作法则单一可信源 → Claude / CodeBuddy / ZCode 三目标分发 → 漂移监控（同步先备份、逐字节幂等）</div>' +
      '</div><div class="head-actions">' +
      '<button class="btn btn-sm" id="btnRulesCheck">' + icon('search', 15) + ' 漂移检测</button>' +
      '<button class="btn btn-sm" id="btnRulesSync">' + icon('refresh', 15) + ' 全量同步</button>' +
      '<button class="btn btn-sm" id="btnRulesDiscover">' + icon('search', 15) + ' 扫描全局规则</button>' +
      '<button class="btn btn-primary btn-sm" id="btnRuleNew">' + icon('plus', 15) + ' 新建规则</button>' +
      '</div></div>';

    // 发现卡：全局目录里已有、尚未纳入规则库的规则（用户要知道「哪些需要被同步」）
    if (disc.items !== null) {
      const di = disc.items || [];
      const pending = di.filter(x => !x.in_library);
      html += '<div class="glass card mb16"><div class="card-head">' + icon('search', 17) + '<span class="card-title">全局规则发现</span>' +
        '<span class="spacer"></span>' +
        '<span class="muted" style="font-size:12.5px">发现 ' + di.length + ' 条候选 · 已纳管 ' + (di.length - pending.length) + ' · 待导入 ' + pending.length + '</span>' +
        '<button class="btn btn-sm" id="btnRulesRescan">' + icon('refresh', 14) + ' 重新扫描</button>' +
        (pending.length ? '<button class="btn btn-primary btn-sm" id="btnRulesImportAll">' + icon('download', 14) + ' 全部导入</button>' : '') +
        '</div>' +
        '<div class="hint mb8">扫描的是本机 AI 工具的全局规则来源（~/.codebuddy/rules/ 的每个规则文件、~/.claude/CLAUDE.md 中未被规则文件覆盖的小节）。导入只进规则库，点「同步」才分发到各目标。</div>';
      if (!di.length) {
        html += '<div class="muted" style="font-size:12.5px">全局目录里没有发现规则文件或小节。</div>';
      } else {
        di.forEach((it, idx) => {
          html += '<div class="row-wrap" style="padding:8px 0;border-bottom:1px solid var(--glass-brd);align-items:flex-start">' +
            (it.in_library ? '<span class="pill pill-ok">已纳管</span>' : '<span class="pill pill-accent">待导入</span>') +
            '<span style="font-size:13.5px;font-weight:550;min-width:0;flex:1 1 260px">' + esc(it.name) + '</span>' +
            (it.sources || []).map(s => '<span class="pill">' + esc(labels[s] || s) + '</span>').join('') +
            (it.sources && it.sources.indexOf('claude-global') >= 0 && it.section_count > 1
              ? '<span class="muted" style="font-size:11.5px">Claude 小节覆盖 ' + esc(it.claude_coverage) + '</span>' : '') +
            '<span class="mono muted ellipsis" style="font-size:11.5px;max-width:220px">' + esc(it.slug) + '</span>' +
            (it.in_library
              ? '<span class="muted" style="font-size:11.5px">已在规则库</span>'
              : '<button class="btn btn-sm" data-rule-import="' + idx + '">' + icon('download', 13) + ' 导入</button>') +
            '</div>' +
            (it.description && !it.in_library ? '<div class="muted mb8" style="font-size:11.5px;margin-top:-2px">' + esc(it.description) + '</div>' : '');
        });
      }
      html += '</div>';
    }

    if (items.length) {
      html += '<div class="row-wrap mb16">' +
        Object.keys(RULE_STATUS).filter(k => k !== 'error').map(k => {
          const n = counts[k] || 0;
          if (!n && k !== 'drift') return '';
          const d = RULE_STATUS[k];
          const warn = k === 'drift' && n > 0;
          return '<span class="pill ' + d.cls + '" style="' + (warn ? 'font-weight:650' : '') + '">' + d.label + ' ' + n + '</span>';
        }).join('') +
        '</div>';
    }

    if (!items.length) {
      html += '<div class="glass card mb16">' + emptyState('还没有规则。首次启动会自动导入本机蓝本（先建分支，验收后才合并 main）；也可以手动新建。') + '</div>';
    }

    // 规则卡片 = 规则 × 目标状态矩阵
    const enabledTargetsOf = (rule) => String(rule.targets || '').split(',').map(x => x.trim()).filter(Boolean);
    items.forEach(rule => {
      const syncs = rule.syncs || {};
      const enabledTs = enabledTargetsOf(rule);
      const inSyncN = enabledTs.filter(t => syncs[t] && syncs[t].status === 'in-sync').length;
      const cells = enabledTs.map(t => {
        const s = syncs[t];
        let inner;
        if (!s) {
          inner = ruleStatusPill('pending') + '<div class="muted mt8" style="font-size:11.5px">尚未同步</div>' +
            '<div class="mt8"><button class="btn btn-sm" data-rtarget-sync="' + t + '" data-rule="' + esc(rule.id) + '">' + icon('play', 13) + ' 同步</button></div>';
        } else {
          let extra = '';
          if (s.error) extra += '<div class="muted mt8" style="font-size:11.5px;color:var(--danger)">' + esc(s.error) + '</div>';
          // zcode unmatched 明细：哪个项目没匹配上、为什么（不猜测、零写入）
          if (s.status === 'unmatched' && s.detail && Array.isArray(s.detail.unmatched) && s.detail.unmatched.length) {
            extra += '<div class="muted mt8" style="font-size:11.5px">' +
              s.detail.unmatched.map(u => '· ' + esc(u.name || '') + '：' + esc(u.reason || '')).join('<br>') + '</div>';
          }
          inner = ruleStatusPill(s.status) +
            '<div class="muted mt8" style="font-size:11.5px">' +
            (s.synced_at ? '同步于 ' + esc(relTime(s.synced_at)) : '未同步') +
            (s.checked_at ? ' · 检测于 ' + esc(relTime(s.checked_at)) : '') + '</div>' +
            extra +
            '<div class="mt8"><button class="btn btn-sm" data-rtarget-sync="' + t + '" data-rule="' + esc(rule.id) + '" title="重新覆盖（先备份后幂等写）">' + icon('refresh', 13) + ' 同步</button></div>';
        }
        return '<div class="glass" style="padding:12px;border-radius:12px">' +
          '<div class="row mb8"><span style="font-size:12.5px;font-weight:600">' + esc(labels[t] || t) + '</span></div>' + inner + '</div>';
      }).join('');
      html += '<div class="glass card mb16">' +
        '<div class="card-head">' + icon('cube', 17) + '<span class="card-title">' + esc(rule.name) + '</span>' +
        (String(rule.enabled) === '1' ? '' : '<span class="pill">已停用</span>') +
        '<span class="pill ' + (inSyncN === enabledTs.length && enabledTs.length ? 'pill-ok' : '') + '" title="已一致的目标数 / 启用的目标数">已同步 ' + inSyncN + '/' + enabledTs.length + '</span>' +
        '<span class="spacer"></span>' +
        '<span class="mono muted" style="font-size:11px" title="正文内容哈希">' + esc(String(rule.content_hash || '').slice(0, 10)) + '</span>' +
        '<button class="btn btn-sm" data-rulesync="' + esc(rule.id) + '">' + icon('refresh', 14) + ' 同步</button>' +
        '<button class="btn btn-icon btn-sm" data-rule-edit="' + esc(rule.id) + '" title="编辑" aria-label="编辑规则">' + icon('edit', 14) + '</button>' +
        '<button class="btn btn-icon btn-sm btn-danger" data-rule-del="' + esc(rule.id) + '" title="删除" aria-label="删除规则">' + icon('trash', 14) + '</button>' +
        '</div>' +
        (rule.description ? '<div class="muted mb8" style="font-size:12.5px">' + esc(rule.description) + '</div>' : '') +
        '<div class="mono muted mb12" style="font-size:11.5px">' + esc(rule.slug) + '</div>' +
        '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(210px,1fr))">' + cells + '</div>' +
        '</div>';
    });

    // 最近备份
    const bk = state.ruleBackups || { items: [], backupRoot: '' };
    html += '<div class="glass card mb16"><div class="card-head">' + icon('save', 17) + '<span class="card-title">最近备份</span>' +
      '<span class="spacer"></span><button class="btn btn-sm" id="btnOpenData">' + icon('folder', 15) + ' 打开数据目录</button></div>' +
      '<div class="hint mb8">同步只在「确实要改写」目标文件前生成快照（data/rules-backups/&lt;目标&gt;/&lt;时间戳&gt;/）；取最近一份可手工回滚。</div>';
    if (!(bk.items || []).length) {
      html += '<div class="muted" style="font-size:12.5px">还没有备份 —— 目标内容已一致（幂等）或尚未同步。</div>';
    } else {
      html += bk.items.slice(0, 10).map(b =>
        '<div class="row-wrap" style="padding:7px 0;border-bottom:1px solid var(--glass-brd);font-size:12px">' +
        '<span class="pill">' + esc(labels[b.target] || b.target) + '</span>' +
        '<span class="mono">' + esc(b.stamp) + '</span>' +
        '<span class="muted">' + b.files.length + ' 个文件</span>' +
        '<span class="mono muted ellipsis" style="flex:1;min-width:160px">' + esc(b.path) + '</span>' +
        '</div>').join('');
    }
    html += '</div>';

    // 目标说明（写入边界）
    const paths = rs.paths || {};
    const tgtDesc = [
      ['claude-global', '对 ~/.claude/CLAUDE.md 做 `## 规则名称` 小节级合并：不存在则文末追加，存在则只替换该小节，绝不重排、绝不动其他章节'],
      ['codebuddy-rule', '写 ~/.codebuddy/rules/<slug>.md 整文件（含 alwaysApply frontmatter）'],
      ['zcode-memory', '遍历 ~/.zcode/cli/memories/projects/，按受管项目目录名前缀唯一匹配 → 写 memory/<slug>.md 并在 MEMORY.md 末尾追加索引；匹配不到/不唯一 → 未匹配，零写入']
    ];
    html += '<div class="glass card"><div class="card-head">' + icon('grid', 17) + '<span class="card-title">同步目标</span></div>' +
      tgtDesc.map(x => '<div class="row-wrap" style="padding:6px 0;font-size:12.5px;align-items:flex-start">' +
        '<span class="pill" style="flex:0 0 auto">' + esc(labels[x[0]] || x[0]) + '</span>' +
        '<span class="muted" style="flex:1;min-width:200px">' + esc(x[1]) + '</span>' +
        '</div>').join('') +
      '<div class="hint mt8">写的是本机 AI 工具的「全局配置目录」，不属于任何被扫描项目；被修改的文件都会先备份，且只追加/更新本工具写入的内容。</div>' +
      '</div>';

    renderInto(host, html);
  }

  /** 规则弹窗（新建 / 编辑）。编辑时先拉正文 */
  async function openRuleModal(ruleId) {
    let rule = null, body = '';
    if (ruleId) {
      try {
        const d = await api('/api/rules/' + ruleId);
        rule = d.rule; body = d.body || '';
      } catch (e) { return toast('读取规则失败：' + e.message, 'err'); }
    }
    const rs = state.rules || { targets: [], labels: {} };
    const enabledTargets = rule ? String(rule.targets || '').split(',').map(x => x.trim()) : (rs.targets || []).slice();
    const html = '<div class="scrim" id="scrim"><div class="modal modal-wide">' +
      '<div class="modal-head"><span class="modal-title">' + (rule ? '编辑规则' : '新建规则') + '</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="mClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">slug（唯一标识，即正文文件名）</label>' +
      '<input class="input mono" id="r_slug" placeholder="feature-branch-workflow" value="' + esc(rule ? rule.slug : '') + '"' + (rule ? ' disabled' : '') + '></div>' +
      '<div class="field"><label class="field-label">规则名称（= Claude 全局里的小节标题）</label>' +
      '<input class="input" id="r_name" placeholder="新功能开发：先建分支，验收后才合并 main" value="' + esc(rule ? rule.name : '') + '"></div>' +
      '</div>' +
      '<div class="field"><label class="field-label">描述</label><input class="input" id="r_desc" placeholder="一句话描述，会写进 ZCode 记忆 frontmatter 与 MEMORY.md 索引" value="' + esc(rule ? rule.description : '') + '"></div>' +
      '<div class="field"><label class="field-label">同步目标</label><div class="row-wrap">' +
      (rs.targets || []).map(t =>
        '<label class="row" style="gap:6px;font-size:13.5px;cursor:pointer"><input type="checkbox" class="r_target" value="' + esc(t) + '"' +
        (enabledTargets.includes(t) ? ' checked' : '') + '> ' + esc((rs.labels || {})[t] || t) + '</label>').join('') +
      '</div></div>' +
      '<div class="field"><label class="field-label">规则正文（CodeBuddy 整文件格式，需含 `## 规则名称` 小节）</label>' +
      '<textarea class="textarea mono" id="r_body" style="min-height:260px" placeholder="---\ndescription: …\nalwaysApply: true\n---\n\n## 规则名称\n\n- …">' + esc(body) + '</textarea></div>' +
      '<div class="set-row"><div class="set-label">启用<small>停用后不参与全量同步与漂移检测</small></div>' +
      '<div class="set-ctrl"><label class="switch"><input type="checkbox" id="r_enabled"' + (!rule || String(rule.enabled) === '1' ? ' checked' : '') + '>' +
      '<span class="switch-slider"></span></label></div></div>' +
      '<div class="hint">保存只更新规则库（单一可信源），不直接改目标文件；点「同步」才会分发。修改名称后旧标题小节不会被自动删除（工具绝不清理用户文件中的其他内容）。</div>' +
      '<div class="modal-foot"><button class="btn" id="mCancel">取消</button>' +
      '<button class="btn btn-primary" id="mSave">' + icon('save', 15) + ' 保存</button></div>' +
      '</div></div>';
    $('#modalHost').innerHTML = html;

    const close = () => { $('#modalHost').innerHTML = ''; };
    $('#mClose').onclick = close;
    $('#mCancel').onclick = close;
    $('#scrim').onclick = (e) => { if (e.target.id === 'scrim') close(); };
    $('#mSave').onclick = async () => {
      const payload = {
        name: $('#r_name').value.trim(),
        description: $('#r_desc').value.trim(),
        targets: $$('.r_target').filter(x => x.checked).map(x => x.value),
        enabled: $('#r_enabled').checked ? 1 : 0,
        body: $('#r_body').value
      };
      if (!rule) payload.slug = $('#r_slug').value.trim();
      if (!payload.name) return toast('请填写规则名称', 'err');
      if (!rule && !payload.slug) return toast('请填写 slug', 'err');
      if (!payload.targets.length) return toast('至少选择一个同步目标', 'err');
      try {
        if (rule) await api('/api/rules/' + rule.id, { method: 'PUT', body: payload });
        else await api('/api/rules', { method: 'POST', body: payload });
        close();
        toast('规则已保存（尚未分发，点「同步」写入目标）', 'ok');
        refreshAll('rules');
      } catch (e) { toast('保存失败：' + e.message, 'err'); }
    };
  }

  // ---------------- 渲染：设置 ----------------
  // ---------------- 渲染：记忆中心（M12.1，只读盘点） ----------------
  const MEM_KIND_LABEL = { section: '规则小节', file: '整文件', skill: '技能', memory: '自动记忆' };
  const MEM_SCOPE_LABEL = { user: '用户级', project: '项目级' };
  const MEM_STATUS_LABEL = { draft: '草稿', active: '生效中', archived: '已归档' };
  const MEM_SEV = {
    action: ['可执行', 'pill-accent'],
    warn: ['建议关注', 'pill-p1'],
    info: ['提示', 'pill-info']
  };

  function memToolName(id) {
    const t = ((state.memory.data || {}).tools || []).find((x) => x.id === id);
    return t ? t.name : id;
  }
  function memCoveragePills(tools) {
    const list = tools || [];
    if (!list.length) return '<span class="pill" style="opacity:.6">没有工具读取</span>';
    return list.map((id) => '<span class="pill pill-ok">' + esc(memToolName(id)) + '</span>').join('');
  }
  function memToolCells(loc) {
    const tools = ((state.memory.data || {}).tools || []);
    return tools.map((t) => {
      const on = !!(loc.tools && loc.tools[t.id]);
      return '<span class="pill' + (on ? ' pill-ok' : '') + '" style="font-size:10px;padding:1px 5px;' +
        (on ? '' : 'opacity:.32') + '" title="' + esc(t.name) + (on ? ' 会读取' : ' 不读') + '">' +
        esc(t.name) + '</span>';
    }).join('');
  }

  function renderMemory() {
    const host = $('#view-memory');
    const m = state.memory.data;
    const head = '<div class="page-head"><div>' +
      '<div class="page-title">记忆中心</div>' +
      '<div class="page-sub">盘点 DSH / Kimi Code / ZCode / TRAE / CodeBuddy 的全局指令、项目指令、技能与自动记忆；只读，不修改任何文件</div>' +
      '</div><div class="head-actions">' +
      '<span class="pill pill-info" title="记忆含个人规则与项目笔记，只在运行本服务的机器上可查看">仅本机可见</span>' +
      '<button class="btn btn-primary btn-sm" id="btnMemScan">' + icon('scan', 15) + ' 重新扫描</button>' +
      '</div></div>';

    if (!m) {
      renderInto(host, head + '<div class="glass card">' + emptyState(
        '还没有盘点数据。点「重新扫描」读取本机 AI 工具的记忆分布。',
        '<button class="btn btn-primary btn-sm" id="btnMemScan">' + icon('scan', 15) + ' 开始扫描</button>'
      ) + '</div>');
      return;
    }

    const stats = m.stats || {};
    const health = m.health || { score: 0, label: '', reasons: [] };
    const tab = state.memory.tab || 'overview';

    let html = head;
    // 体检卡
    html += '<div class="glass card mb16"><div class="card-head">' + icon('gauge', 17) +
      '<span class="card-title">记忆体检</span>' +
      '<span class="pill ' + (health.score >= 80 ? 'pill-ok' : health.score >= 60 ? 'pill-p1' : 'pill-danger') + '">' +
      num(health.score) + ' 分 · ' + esc(health.label || '') + '</span>' +
      '<span class="spacer"></span>' +
      '<span class="muted" style="font-size:11.5px">扫描于 ' + esc(relTime(m.scannedAt) || m.scannedAt) + ' · ' + num(m.durationMs) + 'ms · ' + num(stats.scannedFiles) + ' 个文件</span>' +
      '</div>' +
      '<div class="row-wrap mb8">' +
      '<span class="pill">条目 ' + num(stats.itemCount) + '</span>' +
      '<span class="pill pill-ok">公共 ' + num(stats.publicItemCount) + '</span>' +
      '<span class="pill">仅单工具 ' + num(stats.privateItemCount) + '</span>' +
      '<span class="pill p1">重复 ' + num(stats.duplicateClusterCount) + ' 组</span>' +
      '<span class="pill p1">孤立 ' + num(stats.orphanCount) + '</span>' +
      '<span class="pill">已纳管 ' + num(stats.managedItemCount) + '</span>' +
      '<span class="pill">位置 ' + num(stats.locationsExisting) + '/' + num(stats.locationsTotal) + '</span>' +
      '</div>' +
      ((health.reasons || []).length ? '<div class="muted" style="font-size:12.5px;line-height:1.6">' +
        health.reasons.map((x) => '· ' + esc(x)).join('<br>') + '</div>' : '') +
      (((m.trend || []).length > 1) ? '<div class="row-wrap mt8" style="align-items:flex-end;gap:4px">' +
        (m.trend || []).map((t) => '<div title="' + esc(t.day) + ' · ' + num(t.score) + ' 分" style="flex:1;min-width:10px;max-width:36px">' +
          '<div style="height:' + Math.max(6, Math.round(t.score / 100 * 30)) + 'px;border-radius:4px;background:' +
          (t.score >= 80 ? '#3fb950' : t.score >= 60 ? '#d29922' : '#f85149') + '"></div></div>').join('') +
        '</div><div class="muted" style="font-size:10.5px;margin-top:4px">近 ' + (m.trend || []).length + ' 天体检趋势（每日首次打开记录）</div>' : '') +
      '</div>';

    // 子页签
    const libTotal = (((state.memory.library || {}).stats || {}).total || 0);
    html += '<div class="seg mb16" style="flex-wrap:wrap">' +
      [['overview', '概览'], ['items', '扫描条目'], ['library', '记忆库' + (libTotal ? ' ' + libTotal : '')],
       ['tools', '工具'], ['projects', '项目'],
       ['suggestions', '建议' + ((m.suggestions || []).length ? ' ' + m.suggestions.length : '')]]
        .map((x) => '<button data-mem-tab="' + x[0] + '"' + (tab === x[0] ? ' class="active"' : '') + '>' + x[1] + '</button>').join('') +
      '</div>';

    if (tab === 'overview') html += memRenderOverview(m);
    else if (tab === 'items') html += memRenderItems(m);
    else if (tab === 'library') html += memRenderLibrary();
    else if (tab === 'tools') html += memRenderTools(m);
    else if (tab === 'projects') html += memRenderProjects();
    else html += memRenderSuggestions(m);

    renderInto(host, html);
  }

  function memRenderOverview(m) {
    let html = '';
    const userLocs = (m.locations || []).filter((l) => l.scope === 'user' && l.kind !== 'sessions' &&
      (l.exists || l.itemCount > 0 || l.primary || l.id === 'shared-agents'));
    html += '<div class="glass card mb16"><div class="card-head">' + icon('grid', 17) +
      '<span class="card-title">谁会看到（位置 × 工具）</span>' +
      '<span class="spacer"></span><span class="muted" style="font-size:11.5px">按工具真实读取路径计算；空位置也展示，便于发现缺口</span></div>' +
      '<div class="hint mb8">用户级记忆载体。项目级（项目 AGENTS.md / 技能 / TRAE 工作区规则 / CODEBUDDY.md）在下方「项目」区。</div>';
    userLocs.forEach((l) => {
      html += '<div class="row-wrap" style="padding:8px 0;border-bottom:1px solid var(--glass-brd);align-items:flex-start">' +
        '<div style="flex:1 1 260px;min-width:0">' +
        '<div style="font-size:13px;font-weight:550">' + esc(l.label) +
        (l.exists ? '' : ' <span class="pill p1" style="font-size:10px">未找到</span>') +
        (l.readOnly ? ' <span class="pill" style="font-size:10px">只读</span>' : '') + '</div>' +
        '<div class="mono muted ellipsis" style="font-size:11px" title="' + esc(l.path) + '">' + esc(l.path) + '</div>' +
        (l.note ? '<div class="muted" style="font-size:11px;margin-top:2px">' + esc(l.note) + '</div>' : '') +
        '</div>' +
        '<span class="pill" style="flex:0 0 auto">' + num(l.itemCount) + ' 条</span>' +
        '<div class="row" style="gap:3px;flex-wrap:wrap;flex:0 0 auto">' + memToolCells(l) + '</div>' +
        '</div>';
    });
    if (!userLocs.length) html += '<div class="muted">没有找到用户级记忆位置。</div>';
    html += '</div>';

    // 项目区
    html += '<div class="glass card mb16"><div class="card-head">' + icon('folder', 17) +
      '<span class="card-title">项目视角</span><span class="spacer"></span>' +
      '<span class="muted" style="font-size:11.5px">' + ((m.projects || []).length) + ' 个受管项目</span></div>';
    if (!(m.projects || []).length) {
      html += '<div class="muted">还没有受管项目。先在「项目」页登记项目后，这里会显示项目级记忆。</div>';
    } else {
      (m.projects || []).forEach((p) => {
        const locs = p.locations || [];
        const zc = num(p.zcodeMemoryCount);
        html += '<div class="row-wrap" style="padding:8px 0;border-bottom:1px solid var(--glass-brd);align-items:flex-start">' +
          '<div style="flex:1 1 240px;min-width:0">' +
          '<div style="font-size:13px;font-weight:550">' + esc(p.name) + '</div>' +
          '<div class="mono muted ellipsis" style="font-size:11px">' + esc(p.displayPath) + '</div></div>' +
          '<span class="pill' + (zc ? ' pill-ok' : '') + '" title="ZCode 工作区记忆（仅 ZCode 可见）">ZCode 记忆 ' + zc + '</span>' +
          locs.map((l) => {
            const on = l.exists && l.itemCount > 0;
            return '<span class="pill' + (on ? '' : '') + '" style="font-size:10.5px;' + (on ? '' : 'opacity:.5') +
              '" title="' + esc(l.path) + '">' + esc(l.label) + (on ? ' ' + l.itemCount : ' · 无') + '</span>';
          }).join('') +
          '</div>';
      });
    }
    html += '</div>';

    // 建议预览
    const sug = (m.suggestions || []).slice(0, 3);
    html += '<div class="glass card"><div class="card-head">' + icon('bolt', 17) +
      '<span class="card-title">最需要关注的建议</span><span class="spacer"></span>' +
      '<button class="btn btn-sm" data-mem-tab="suggestions">查看全部 ' + ((m.suggestions || []).length) + ' 条</button></div>';
    if (!sug.length) html += '<div class="muted">没有发现需要处理的问题。</div>';
    sug.forEach((s) => {
      const sev = MEM_SEV[s.severity] || MEM_SEV.info;
      html += '<div class="row-wrap" style="padding:8px 0;border-bottom:1px solid var(--glass-brd);align-items:flex-start">' +
        '<span class="pill ' + sev[1] + '" style="flex:0 0 auto">' + sev[0] + '</span>' +
        '<div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:550">' + esc(s.title) + '</div>' +
        '<div class="muted" style="font-size:11.5px">' + esc(s.reason) + '</div></div></div>';
    });
    html += '</div>';
    return html;
  }

  function memFilteredItems(m) {
    const f = state.memory;
    const q = String(f.q || '').trim().toLowerCase();
    return (m.items || []).filter((it) => {
      if (f.filterTool !== 'all' && (it.coverageTools || []).indexOf(f.filterTool) < 0) return false;
      if (f.filterKind !== 'all' && it.kind !== f.filterKind) return false;
      if (f.filterScope !== 'all' && it.scope !== f.filterScope) return false;
      if (q) {
        const hay = (it.title + ' ' + (it.description || '') + ' ' + (it.path || '') + ' ' + (it.locationLabel || '')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function memRenderItems(m) {
    const tools = m.tools || [];
    const items = memFilteredItems(m);
    let html = '<div class="searchbar">' +
      '<div style="position:relative;flex:1;min-width:180px;display:flex;align-items:center">' +
      '<span style="position:absolute;left:11px;color:var(--text-3);display:flex">' + icon('search', 16) + '</span>' +
      '<input class="input" id="memSearch" style="padding-left:36px" placeholder="搜索标题 / 摘要 / 路径" value="' + esc(state.memory.q) + '">' +
      '</div>' +
      '<select class="select" id="memTool"><option value="all">全部工具</option>' +
      tools.map((t) => '<option value="' + esc(t.id) + '"' + (state.memory.filterTool === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') +
      '</select>' +
      '<select class="select" id="memKind"><option value="all">全部类型</option>' +
      [['section', '规则小节'], ['file', '整文件'], ['skill', '技能'], ['memory', '自动记忆']]
        .map((x) => '<option value="' + x[0] + '"' + (state.memory.filterKind === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') +
      '</select>' +
      '<select class="select" id="memScope"><option value="all">全部范围</option>' +
      '<option value="user"' + (state.memory.filterScope === 'user' ? ' selected' : '') + '>用户级</option>' +
      '<option value="project"' + (state.memory.filterScope === 'project' ? ' selected' : '') + '>项目级</option>' +
      '</select>' +
      '</div>';

    html += '<div class="hint mb8">共 ' + items.length + ' 条（点击查看正文、来源与「谁会看到」）' +
      (items.length > 300 ? ' · 仅显示前 300 条，请用筛选缩小范围' : '') + '</div>';

    if (!items.length) {
      html += '<div class="glass card">' + emptyState('没有匹配的记忆条目。') + '</div>';
      return html;
    }
    html += '<div class="glass card">';
    items.slice(0, 300).forEach((it) => {
      html += '<div class="row-wrap" data-mem-item="' + esc(it.id) + '" style="padding:9px 0;border-bottom:1px solid var(--glass-brd);cursor:pointer;align-items:flex-start">' +
        '<div style="flex:1 1 300px;min-width:0">' +
        '<div style="font-size:13.5px;font-weight:550" class="ellipsis">' + esc(it.title) + '</div>' +
        '<div class="muted ellipsis" style="font-size:11.5px">' + esc(it.locationLabel) + ' · ' + esc(it.path || '') + '</div>' +
        (it.description ? '<div class="muted" style="font-size:11.5px">' + esc(it.description) + '</div>' : '') +
        '</div>' +
        '<span class="pill" style="flex:0 0 auto">' + esc(MEM_KIND_LABEL[it.kind] || it.kind) + '</span>' +
        '<span class="pill" style="flex:0 0 auto">' + esc(MEM_SCOPE_LABEL[it.scope] || it.scope) + '</span>' +
        (it.managedByRule ? '<span class="pill pill-info" style="flex:0 0 auto">规则库已纳管</span>' : '') +
        (it.inLibrary ? '<span class="pill pill-ok" style="flex:0 0 auto">记忆库已纳管</span>' : '') +
        '<div class="row" style="gap:3px;flex-wrap:wrap;flex:0 0 auto">' + memCoveragePills(it.coverageTools) + '</div>' +
        '<span class="muted" style="font-size:11px;flex:0 0 auto">' + nfmt(it.bytes) + 'B</span>' +
        '</div>';
    });
    html += '</div>';
    return html;
  }

  function memRenderTools(m) {
    const tools = m.tools || [];
    let cur = state.memory.toolTab;
    if (!cur || !tools.some((x) => x.id === cur)) {
      // 记住上次选中的工具：localStorage（同源快速缓存）+ 服务端 settings（桌面版端口随机、刷新/重启后仍可恢复）
      let saved = '';
      try { saved = localStorage.getItem('pm_mem_tool') || ''; } catch (e) { saved = ''; }
      const serverSaved = String((state.settings && state.settings.memory_tool_tab) || '');
      cur = tools.some((x) => x.id === saved) ? saved
        : (tools.some((x) => x.id === serverSaved) ? serverSaved : (tools.length ? tools[0].id : ''));
    }
    state.memory.toolTab = cur;
    const t = tools.find((x) => x.id === cur) || null;

    let html = '<div class="seg mb16" style="flex-wrap:wrap;max-width:100%">' +
      tools.map((x) => '<button data-mem-tool-tab="' + esc(x.id) + '"' + (x.id === cur ? ' class="active"' : '') +
        ' title="' + esc(x.name) + (x.installed ? '（已安装）' : '（未检测到）') + '">' +
        esc(x.name) + (x.installed ? '' : ' ·未装') +
        '<span style="opacity:.62;font-size:10px;margin-left:5px">' + num(x.itemCount) + '</span></button>').join('') +
      '</div>';
    html += '<div class="hint mb8">点上方标签切换工具（互斥）；下方只列出当前工具读取的记忆位置（存在 / 条目数 / 只读）。标记「未找到」的位置说明该工具当前没有这份配置。</div>';
    if (!t) return html + '<div class="glass card">' + emptyState('没有可展示的工具。') + '</div>';

    const locs = (m.locations || []).filter((l) => (l.consumers || []).indexOf(t.id) >= 0);
    html += '<div class="glass card"><div class="card-head">' + icon('cube', 17) +
      '<span class="card-title">' + esc(t.name) + '</span>' +
      '<span class="pill ' + (t.installed ? 'pill-ok' : '') + '">' + (t.installed ? '已安装' : '未检测到') + '</span>' +
      '<span class="muted" style="font-size:11.5px">' + esc(t.vendor || '') + '</span>' +
      '<span class="spacer"></span>' +
      '<span class="pill">' + num(t.itemCount) + ' 条可见</span>' +
      (t.skills ? '<span class="pill">技能 ' + num(t.skills) + '</span>' : '') +
      (t.sessionCount ? '<span class="pill">会话 ' + num(t.sessionCount) + '</span>' : '') +
      '</div>';
    if (!locs.length) {
      html += '<div class="muted" style="font-size:12.5px">没有注册任何记忆位置。</div>';
    } else {
      locs.forEach((l) => {
        html += '<div class="row-wrap" style="padding:6px 0;border-bottom:1px solid var(--glass-brd);align-items:flex-start">' +
          '<span class="pill ' + (l.exists ? 'pill-ok' : '') + '" style="flex:0 0 auto;font-size:10px">' + (l.exists ? '存在' : '未找到') + '</span>' +
          '<div style="flex:1 1 280px;min-width:0">' +
          '<div style="font-size:12.5px;font-weight:550">' + esc(l.label) + (l.readOnly ? ' <span class="pill" style="font-size:10px">只读</span>' : '') +
          (l.primary ? ' <span class="pill pill-info" style="font-size:10px">主来源</span>' : '') + '</div>' +
          '<div class="mono muted ellipsis" style="font-size:11px">' + esc(l.path) + '</div>' +
          (l.kind === 'sessions' ? '<div class="muted" style="font-size:11px">' + num(l.workspaceCount) + ' 个工作区 · ' + num(l.sessionCount) + ' 个会话/记录</div>' : '') +
          (l.note ? '<div class="muted" style="font-size:11px">' + esc(l.note) + '</div>' : '') +
          '</div>' +
          (l.kind !== 'sessions' ? '<span class="pill" style="flex:0 0 auto">' + num(l.itemCount) + ' 条</span>' : '') +
          '</div>';
      });
    }
    html += '</div>';
    return html;
  }

  async function memAdopt(ids) {
    if (!ids || !ids.length) return toast('没有可纳管的条目', 'err');
    try {
      const r = await api('/api/memory/library/adopt', { method: 'POST', body: { itemIds: ids } });
      const msg = '纳管完成：新增 ' + num(r.created) + ' 条' + (r.skipped ? ' · 跳过 ' + num(r.skipped) + ' 条（已纳管）' : '') + (r.failed ? ' · 失败 ' + num(r.failed) + ' 条' : '');
      toast(msg, r.failed ? 'info' : 'ok');
      refreshAll('memory');
    } catch (e) { toast('纳管失败：' + e.message, 'err'); }
  }

  function memRenderLibrary() {
    const lib = state.memory.library || { items: [], stats: null };
    const q = String(state.memory.libQ || '').trim().toLowerCase();
    const all = lib.items || [];
    const items = all.filter((it) => !q || [it.title, it.description, it.origin_path, it.tags, it.slug].join(' ').toLowerCase().includes(q));
    const st = lib.stats || { total: 0, enabled: 0, byKind: {}, byScope: {}, byStatus: {} };
    let html = '<div class="hint mb8">记忆库 = 纳管后的权威副本：正文保存在本软件 data/memory/ 下，可编辑、可标记「分发目标」（M12.3 起才会真正写入各工具）。M11 规则库可单向桥接导入（规则库仍是分发权威）。</div>';
    html += '<div class="field mb8"><input class="input" id="memLibQ" value="' + esc(state.memory.libQ || '') + '" placeholder="搜索记忆库（标题 / 摘要 / 来源路径 / 标签）"></div>';
    html += '<div class="row-wrap mb12">' +
      '<span class="pill">共 ' + num(st.total) + ' 条</span>' +
      '<span class="pill pill-ok">启用 ' + num(st.enabled) + '</span>' +
      Object.keys(st.byKind || {}).map((k) => '<span class="pill">' + esc(MEM_KIND_LABEL[k] || k) + ' ' + num(st.byKind[k]) + '</span>').join('') +
      '<span class="spacer"></span>' +
      '<button class="btn btn-sm" id="btnMemSyncCheck">' + icon('search', 15) + ' 漂移检测</button>' +
      '<button class="btn btn-sm" id="btnMemPreviewAll">' + icon('refresh', 15) + ' 全量分发预览</button>' +
      ((state.memory.data && state.memory.data.rulesImportable) ? '<button class="btn btn-sm" id="btnMemImportRules">' + icon('download', 15) + ' 从规则库导入 ' + num(state.memory.data.rulesImportable) + '</button>' : '') +
      '<button class="btn btn-primary btn-sm" id="btnMemNew">' + icon('plus', 15) + ' 新建记忆</button>' +
      '</div>';
    if (q) html += '<div class="muted mb8" style="font-size:11.5px">匹配 ' + num(items.length) + ' / ' + num(all.length) + ' 条</div>';
    if (!items.length) {
      return html + '<div class="glass card">' + emptyState(q ? '没有匹配的记忆条目，换个关键词试试。' : '记忆库还是空的。到「扫描条目」或「建议」里点「纳管」，或直接新建一条。') + '</div>';
    }
    html += '<div class="glass card">';
    items.forEach((it) => {
      const tgtN = (it.targets || []).length;
      html += '<div class="row-wrap" data-mem-lib-item="' + esc(it.id) + '" style="padding:9px 0;border-bottom:1px solid var(--glass-brd);cursor:pointer;align-items:flex-start">' +
        '<div style="flex:1 1 300px;min-width:0">' +
        '<div style="font-size:13.5px;font-weight:550" class="ellipsis">' + esc(it.title) + '</div>' +
        '<div class="muted ellipsis" style="font-size:11.5px">' + esc(MEM_KIND_LABEL[it.kind] || it.kind) + ' · ' +
        (it.project_id ? '项目级' : esc(MEM_SCOPE_LABEL[it.scope] || it.scope)) +
        (it.origin_path ? ' · 来源 ' + esc(it.origin_path) : '') + '</div>' +
        (it.description ? '<div class="muted" style="font-size:11.5px">' + esc(it.description) + '</div>' : '') +
        '</div>' +
        (it.origin_tool === 'rulesync' ? '<span class="pill" style="flex:0 0 auto" title="从 M11 规则库单向桥接导入">规则库</span>' : '') +
        (String(it.enabled) === '1' ? '' : '<span class="pill" style="flex:0 0 auto">已停用</span>') +
        '<span class="pill" style="flex:0 0 auto">' + esc((lib.statuses || MEM_STATUS_LABEL)[it.status] || it.status) + '</span>' +
        memTargetStatusPills(it) +
        '<span class="muted" style="font-size:11px;flex:0 0 auto">' + esc(relTime(it.updated_at) || it.updated_at) + '</span>' +
        (tgtN ? '<button class="btn btn-sm" data-mem-preview-item="' + esc(it.id) + '" title="预览分发 diff（不会写入）">' + icon('refresh', 13) + ' 预览分发</button>' : '') +
        '</div>';
    });
    html += '</div>';
    return html;
  }

  function memTargetStatusPills(item) {
    const list = item.targets || [];
    if (!list.length) return '<span class="pill" style="flex:0 0 auto">无目标</span>';
    const count = { 'in-sync': 0, pending: 0, drift: 0, missing: 0, unmatched: 0, error: 0 };
    for (const t of list) count[t.status] = (count[t.status] || 0) + 1;
    return '<span class="pill ' + (count['in-sync'] ? 'pill-ok' : '') + '" style="flex:0 0 auto" title="分发目标状态（M12.3）">' +
      '目标 ' + list.length +
      (count['in-sync'] ? ' · 一致 ' + count['in-sync'] : '') +
      (count.pending ? ' · 待发 ' + count.pending : '') +
      (count.drift ? ' · 漂移 ' + count.drift : '') +
      (count.missing ? ' · 缺失 ' + count.missing : '') +
      (count.error ? ' · 失败 ' + count.error : '') +
      '</span>';
  }

  async function memSyncCheck() {
    try {
      const r = await api('/api/memory/sync/check', { method: 'POST', body: {} });
      const c = { 'in-sync': 0, pending: 0, drift: 0, missing: 0, unmatched: 0, error: 0 };
      (r.items || []).forEach((x) => { c[x.status] = (c[x.status] || 0) + 1; });
      toast('漂移检测：一致 ' + c['in-sync'] + ' · 漂移 ' + c.drift + ' · 缺失 ' + c.missing + ' · 待发 ' + c.pending +
        (c.unmatched ? ' · 不适用 ' + c.unmatched : ''), c.drift || c.missing ? 'info' : 'ok');
      refreshAll('memory');
    } catch (e) { toast('漂移检测失败：' + e.message, 'err'); }
  }

  async function openSyncPreview(itemIds) {
    let pv;
    try {
      pv = await api('/api/memory/sync/preview', { method: 'POST', body: { itemIds: itemIds || [] } });
    } catch (e) { return toast('分发预览失败：' + e.message, 'err'); }
    const items = pv.items || [];
    const s = pv.summary || {};
    const changes = items.filter((x) => x.action === 'create' || x.action === 'append' || x.action === 'update');
    let html = '<div class="scrim" id="syncScrim"><div class="modal modal-wide">' +
      '<div class="modal-head">' + icon('refresh', 18) + '<span class="modal-title">分发预览</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="syncClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="hint mb8">预览不会写任何文件。确认后才会「先备份 → 原子写 → 更新分发状态」；目标在预览后若被外部改动会拒绝写入（乐观锁）。</div>' +
      '<div class="row-wrap mb12">' +
      '<span class="pill pill-ok">一致 ' + num(s['in-sync']) + '</span>' +
      '<span class="pill">新建 ' + num(s.create) + '</span>' +
      '<span class="pill">追加 ' + num(s.append) + '</span>' +
      '<span class="pill">更新 ' + num(s.update) + '</span>' +
      (s.skipped ? '<span class="pill">跳过 ' + num(s.skipped) + '</span>' : '') +
      '</div>';
    if (!items.length) {
      html += '<div class="muted">没有可分发的目标。先在记忆库编辑条目，勾选「分发目标」。</div>';
    }
    items.forEach((x) => {
      const actionLabel = { create: '新建', append: '追加', update: '更新', 'in-sync': '已一致', skipped: '跳过', error: '失败' }[x.action] || x.action;
      const cls = x.action === 'in-sync' ? 'pill-ok' : (x.action === 'skipped' ? '' : 'pill-p2');
      html += '<div class="glass mb12" style="padding:12px;border-radius:12px">' +
        '<div class="row-wrap" style="align-items:flex-start">' +
        '<span class="pill ' + cls + '" style="flex:0 0 auto">' + esc(actionLabel) + '</span>' +
        '<div style="flex:1 1 260px;min-width:0">' +
        '<div style="font-size:13px;font-weight:550">' + esc(x.itemTitle) + ' → ' + esc(x.targetLabel) + '</div>' +
        '<div class="mono muted ellipsis" style="font-size:11px" title="' + esc(x.path) + '">' + esc(x.path || '') + '</div>' +
        (x.reason ? '<div class="muted" style="font-size:11.5px">' + esc(x.reason) + '</div>' : '') +
        '</div></div>' +
        ((x.risk || []).length ? '<div class="row-wrap mt8">' + x.risk.map((r) => '<span class="pill pill-p1" style="font-size:10px">' + esc(r) + '</span>').join('') + '</div>' : '') +
        (x.action !== 'in-sync' && x.action !== 'skipped'
          ? '<div class="field mt8" style="margin-bottom:0"><label class="field-label">变更预览（上方 before → 下方 after）</label>' +
            '<pre class="result-box" style="white-space:pre-wrap;max-height:120px;overflow:auto;font-size:11px;opacity:.72">' + esc(x.before || '（目标不存在）') + '</pre>' +
            '<pre class="result-box" style="white-space:pre-wrap;max-height:150px;overflow:auto;font-size:11px">' + esc(x.after || '') + '</pre></div>'
          : '') +
        '</div>';
    });
    html += '<div class="modal-foot">' +
      '<button class="btn" id="syncCancel">取消</button>' +
      '<button class="btn btn-primary" id="syncConfirm"' + (changes.length ? '' : ' disabled') + '>' +
      icon('download', 15) + ' 确认写入 ' + changes.length + ' 个目标</button>' +
      '</div></div></div>';
    $('#modalHost').innerHTML = html;
    const close = () => { $('#modalHost').innerHTML = ''; };
    $('#syncClose').onclick = close;
    $('#syncCancel').onclick = close;
    $('#syncScrim').onclick = (e) => { if (e.target.id === 'syncScrim') close(); };
    const confirmBtn = $('#syncConfirm');
    if (confirmBtn) {
      confirmBtn.onclick = async () => {
        const expect = {};
        changes.forEach((x) => { expect[x.key] = x.beforeHash; });
        confirmBtn.disabled = true;
        try {
          const r = await api('/api/memory/sync', { method: 'POST', body: { itemIds: itemIds || [], confirm: true, expect: expect } });
          const failed = (r.items || []).filter((x) => x.action === 'error').length;
          toast('分发完成：写入 ' + num(r.written) + ' 个文件' + (failed ? ' · 失败 ' + failed + ' 个（见状态）' : ''), failed ? 'info' : 'ok');
          close();
          refreshAll('memory');
        } catch (e) { toast('分发失败：' + e.message, 'err'); confirmBtn.disabled = false; }
      };
    }
  }

  function memRenderProjects() {
    const pj = state.memory.projects || { items: [], tools: [] };
    let html = '<div class="hint mb8">项目视角：每个受管项目的项目级记忆载体（是否存在 / 条目数）、已纳管条目数、以及可映射的 DSH / Kimi 会话数（只读）。</div>';
    if (!(pj.items || []).length) {
      return html + '<div class="glass card">' + emptyState('还没有受管项目。先在「项目」页登记项目。') + '</div>';
    }
    (pj.items || []).forEach((p) => {
      const sess = p.sessionCounts || { dsh: 0, kimi: 0 };
      html += '<div class="glass card mb16"><div class="card-head">' + icon('folder', 17) +
        '<span class="card-title">' + esc(p.name) + '</span>' +
        '<span class="spacer"></span>' +
        '<span class="pill">记忆库条目 ' + num(p.libraryCount) + '</span>' +
        '<span class="pill">ZCode 记忆 ' + num(p.zcodeMemoryCount) + '</span>' +
        '<span class="pill">会话 DSH ' + num(sess.dsh) + ' / Kimi ' + num(sess.kimi) + '</span>' +
        '</div>' +
        '<div class="mono muted ellipsis mb8" style="font-size:11px">' + esc(p.displayPath) + '</div>' +
        '<div class="row-wrap">' +
        (p.locations || []).map((l) => '<span class="pill" style="' +
          (l.exists && l.itemCount > 0 ? '' : 'opacity:.5') + '" title="' + esc(l.path) + '">' +
          esc(l.label) + (l.exists ? (l.itemCount ? ' ' + l.itemCount : ' · 空') : ' · 未找到') + '</span>').join('') +
        '</div>';
      if ((p.libraryItems || []).length) {
        html += '<div class="card-head mt8" style="padding-top:8px">' + icon('list', 15) + '<span class="card-title" style="font-size:12.5px">已纳管的项目记忆</span></div>';
        (p.libraryItems || []).forEach((it) => {
          html += '<div class="row-wrap" style="padding:4px 0;font-size:12px">' +
            '<span class="pill" style="font-size:10px">' + esc(MEM_KIND_LABEL[it.kind] || it.kind) + '</span>' +
            '<span style="flex:1;min-width:120px" class="ellipsis">' + esc(it.title) + '</span>' +
            (String(it.enabled) === '1' ? '' : '<span class="pill" style="font-size:10px">已停用</span>') +
            '</div>';
        });
      }
      html += '</div>';
    });
    return html;
  }

  async function openMemoryEditor(id) {
    let item = null;
    if (id) {
      try { item = await api('/api/memory/library/' + id); } catch (e) { return toast('读取记忆失败：' + e.message, 'err'); }
    }
    const lib = state.memory.library || {};
    const labels = (lib.targets && lib.targets.labels) || ((state.memory.data || {}).targets || {}).labels || {};
    const targetTypes = (lib.targets && lib.targets.types) || Object.keys(labels);
    const kinds = lib.kinds || { rule: '规则', instruction: '指令', skill: '技能', note: '笔记', project: '项目事实' };
    const scopes = lib.scopes || { user: '用户级', shared: '共享', project: '项目级' };
    const statuses = lib.statuses || { draft: '草稿', active: '生效中', archived: '已归档' };
    let projects = state.projects || [];
    if (!projects.length) { try { projects = await api('/api/projects'); } catch (e) { projects = []; } }
    const cur = item || { kind: 'instruction', scope: 'user', status: 'active', enabled: '1', tags: '', risk: '', body: '', targets: [] };
    const selTargets = (cur.targets || []).map((t) => t.target || t);
    const html = '<div class="scrim" id="memScrim"><div class="modal modal-wide">' +
      '<div class="modal-head">' + icon('brain', 18) + '<span class="modal-title">' + (id ? '编辑记忆' : '新建记忆') + '</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="memClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="hint mb8">记忆库是纳管后的权威副本：正文保存到本软件 data/memory/；「分发目标」M12.3 起才会写入对应工具（本期仅记录）。</div>' +
      '<div class="field"><label class="field-label">标题</label><input class="input" id="memTitle" value="' + esc(cur.title || '') + '" placeholder="例如：提交前必须跑全量测试"></div>' +
      '<div class="field"><label class="field-label">摘要</label><input class="input" id="memDesc" value="' + esc(cur.description || '') + '" placeholder="一句话说明这条记忆解决什么问题"></div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">类型</label><select class="select" id="memKind">' +
      Object.keys(kinds).map((k) => '<option value="' + esc(k) + '"' + (cur.kind === k ? ' selected' : '') + '>' + esc(kinds[k]) + '</option>').join('') +
      '</select></div>' +
      '<div class="field"><label class="field-label">作用域</label><select class="select" id="memScope">' +
      Object.keys(scopes).map((k) => '<option value="' + esc(k) + '"' + (cur.scope === k ? ' selected' : '') + '>' + esc(scopes[k]) + '</option>').join('') +
      '</select></div>' +
      '<div class="field"><label class="field-label">状态</label><select class="select" id="memStatus">' +
      Object.keys(statuses).map((k) => '<option value="' + esc(k) + '"' + (cur.status === k ? ' selected' : '') + '>' + esc(statuses[k]) + '</option>').join('') +
      '</select></div>' +
      '</div>' +
      '<div class="field" id="memProjectField"' + (cur.scope === 'project' ? '' : ' style="display:none"') + '><label class="field-label">所属项目</label><select class="select" id="memProject">' +
      '<option value="">（选择项目）</option>' +
      projectSelectOptions(projects || [], cur.project_id) +
      '</select></div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">标签（逗号分隔）</label><input class="input" id="memTags" value="' + esc(cur.tags || '') + '"></div>' +
      '<div class="field"><label class="field-label">启用</label><select class="select" id="memEnabled"><option value="1"' + (String(cur.enabled) !== '0' ? ' selected' : '') + '>启用</option><option value="0"' + (String(cur.enabled) === '0' ? ' selected' : '') + '>停用</option></select></div>' +
      '</div>' +
      '<div class="field"><label class="field-label">分发目标（M12.3 起生效，可多选）</label><div class="row-wrap" id="memTargets">' +
      (targetTypes || []).map((t) => '<label class="pill" style="cursor:pointer"><input type="checkbox" data-mem-target="' + esc(t) + '"' + (selTargets.indexOf(t) >= 0 ? ' checked' : '') + ' style="margin-right:5px">' + esc(labels[t] || t) + '</label>').join('') +
      '</div></div>' +
      '<div class="field"><label class="field-label">正文（Markdown）</label><textarea class="textarea mono" id="memBody" style="min-height:180px">' + esc(cur.body || '') + '</textarea></div>' +
      (cur.risk ? '<div class="hint" style="color:var(--warn)">风险标记：' + esc(cur.risk === 'sensitive' ? '疑似敏感内容' : '含本机路径') + '</div>' : '') +
      '<div class="modal-foot">' +
      (id ? '<button class="btn btn-danger" id="memDelete">' + icon('trash', 15) + ' 删除</button>' : '') +
      (id && (cur.targets || []).length ? '<button class="btn btn-sm" id="memRemoveDispatch">' + icon('refresh', 15) + ' 移除分发</button>' : '') +
      '<span class="spacer"></span>' +
      '<button class="btn" id="memCancel">取消</button>' +
      '<button class="btn btn-primary" id="memSave">' + icon('save', 15) + ' 保存</button>' +
      '</div></div></div>';
    $('#modalHost').innerHTML = html;
    const close = () => { $('#modalHost').innerHTML = ''; };
    $('#memClose').onclick = close;
    $('#memCancel').onclick = close;
    $('#memScrim').onclick = (e) => { if (e.target.id === 'memScrim') close(); };
    $('#memScope').onchange = (e) => {
      const f = $('#memProjectField');
      if (f) f.style.display = e.target.value === 'project' ? '' : 'none';
    };
    const collect = () => {
      const targets = [];
      const list = document.querySelectorAll ? document.querySelectorAll('[data-mem-target]') : [];
      Array.prototype.slice.call(list || []).forEach((el) => { if (el.checked) targets.push(el.getAttribute('data-mem-target')); });
      return {
        title: $('#memTitle').value,
        description: $('#memDesc').value,
        kind: $('#memKind').value,
        scope: $('#memScope').value,
        status: $('#memStatus').value,
        project_id: $('#memProject') ? $('#memProject').value : '',
        tags: $('#memTags').value,
        enabled: $('#memEnabled').value,
        targets: targets,
        body: $('#memBody').value
      };
    };
    $('#memSave').onclick = async () => {
      const payload = collect();
      try {
        if (id) await api('/api/memory/library/' + id, { method: 'PUT', body: payload });
        else await api('/api/memory/library', { method: 'POST', body: payload });
        close();
        toast(id ? '记忆已保存' : '记忆已创建', 'ok');
        refreshAll('memory');
      } catch (e) { toast('保存失败：' + e.message, 'err'); }
    };
    const removeBtn = $('#memRemoveDispatch');
    if (removeBtn) {
      removeBtn.onclick = () => {
        confirmModal('移除已分发内容', '将从各目标文件移除「' + (cur.title || '') + '」写入的小节/文件（先备份到 data/memory-backups/sync/）。目标被外部改动过时会拒绝，可在记忆库重新分发覆盖后再移除。', async () => {
          try {
            const r = await api('/api/memory/sync/remove', { method: 'POST', body: { itemIds: [id], confirm: true } });
            const failed = (r.items || []).filter((x) => x.result === 'error').length;
            toast('移除完成：' + num(r.removed) + ' 个目标' + (failed ? ' · 失败 ' + failed + ' 个（目标被外部改动，需先重新分发）' : ''), failed ? 'info' : 'ok');
            close();
            refreshAll('memory');
          } catch (e) { toast('移除失败：' + e.message, 'err'); }
        }, '确定移除');
      };
    }
    if (id) {
      $('#memDelete').onclick = () => {
        confirmModal('删除记忆', '将从记忆库删除「' + (cur.title || '') + '」；正文会先备份到 data/memory-backups/。', async () => {
          try {
            await api('/api/memory/library/' + id, { method: 'DELETE' });
            close();
            toast('记忆已删除（正文已备份）', 'ok');
            refreshAll('memory');
          } catch (e) { toast('删除失败：' + e.message, 'err'); }
        }, '确定删除');
      };
    }
  }

  function memRenderSuggestions(m) {
    const all = m.suggestions || [];
    const showIgnored = !!state.memory.showIgnored;
    const ignoredCount = all.filter((x) => x.decision && x.decision.status === 'ignored').length;
    const acceptedCount = all.filter((x) => x.decision && x.decision.status === 'accepted').length;
    const list = all.filter((x) => showIgnored ? true : !(x.decision && x.decision.status === 'ignored'));
    const acceptLabels = {
      'shared-home': '纳管并设为本机共享目标',
      'promote-project': '纳管并设为项目目标',
      'duplicate': '纳管权威副本',
      'duplicate-project': '纳管权威副本',
      'orphan': '纳管到记忆库',
      'unmanaged': '纳管到记忆库'
    };
    let html = '<div class="hint mb8">建议由「内容 + 位置 + 工具读取关系」推导；「处理」= 把建议涉及的条目纳管进记忆库（必要时预设分发目标），真正写工具文件仍需在记忆库「预览分发」后确认；「忽略」会持久记录，下次扫描不再打扰。</div>';
    html += '<div class="row-wrap mb12">' +
      '<span class="pill">建议 ' + num(all.length) + '</span>' +
      '<span class="pill pill-ok">已接受 ' + num(acceptedCount) + '</span>' +
      '<span class="pill">已忽略 ' + num(ignoredCount) + '</span>' +
      '<span class="spacer"></span>' +
      '<button class="btn btn-sm" id="memToggleIgnored">' + icon('filter', 14) + ' ' + (showIgnored ? '隐藏已忽略' : '显示已忽略') + '</button>' +
      '</div>';
    if (!list.length) {
      return html + '<div class="glass card">' + emptyState(all.length ? '已忽略全部建议（可点「显示已忽略」恢复）。' : '没有发现需要处理的问题。') + '</div>';
    }
    list.forEach((s) => {
      const sev = MEM_SEV[s.severity] || MEM_SEV.info;
      const impact = s.impact || {};
      const dec = s.decision || null;
      const adoptIds = (s.payload && Array.isArray(s.payload.itemIds)) ? s.payload.itemIds : [];
      html += '<div class="glass card mb16"><div class="card-head">' +
        '<span class="pill ' + sev[1] + '">' + sev[0] + '</span>' +
        '<span class="pill">' + esc(s.type || '') + '</span>' +
        (dec && dec.status === 'accepted' ? '<span class="pill pill-ok">已接受</span>' : '') +
        (dec && dec.status === 'ignored' ? '<span class="pill">已忽略</span>' : '') +
        '<span class="spacer"></span></div>' +
        '<div style="font-size:14px;font-weight:600;margin-bottom:4px">' + esc(s.title) + '</div>' +
        '<div class="muted mb12" style="font-size:12.5px;line-height:1.6">' + esc(s.reason) + '</div>';
      const ev = s.evidence || [];
      if (ev.length) {
        html += '<div class="card-head" style="padding-top:0">' + icon('target', 15) + '<span class="card-title" style="font-size:12.5px">证据</span></div>';
        ev.forEach((e) => {
          html += '<div class="row-wrap" style="padding:3px 0;font-size:11.5px;align-items:flex-start">' +
            (e.title ? '<span style="font-weight:550">' + esc(e.title) + '</span>' : '') +
            (e.description ? '<span class="muted">' + esc(e.description) + '</span>' : '') +
            (e.path ? '<span class="mono muted ellipsis" style="flex:1;min-width:120px">' + esc(e.path) + '</span>' : '') +
            (e.location ? '<span class="pill" style="font-size:10px">' + esc(e.location) + '</span>' : '') +
            '</div>';
        });
      }
      html += '<div class="row-wrap mt8" style="gap:6px">' +
        (impact.write ? '<span class="pill">写入 ' + esc(impact.write) + '</span>' : '') +
        ((impact.coverage || []).length ? '<span class="pill pill-ok">覆盖 ' + esc((impact.coverage || []).map(memToolName).join(' / ')) + '</span>' : '') +
        '</div>';
      if ((impact.risk || []).length) {
        html += '<div class="muted" style="font-size:11.5px;margin-top:6px;color:var(--warn)">风险：' + (impact.risk || []).map(esc).join('；') + '</div>';
      }
      if (dec && dec.status === 'ignored') {
        html += '<div class="row-wrap mt8"><button class="btn btn-sm" data-mem-sug-restore="' + esc(s.id) + '">' + icon('refresh', 14) + ' 恢复此建议</button>' +
          (dec.note ? '<span class="muted" style="font-size:11.5px">已忽略：' + esc(dec.note) + '</span>' : '') + '</div>';
      } else if (!(dec && dec.status === 'accepted')) {
        html += '<div class="row-wrap mt8">' +
          (adoptIds.length ? '<button class="btn btn-primary btn-sm" data-mem-sug-accept="' + esc(s.id) + '">' + icon('download', 14) + ' ' +
            esc(acceptLabels[s.type] || '纳管到记忆库') + '（' + adoptIds.length + ' 条）</button>' : '') +
          '<button class="btn btn-sm" data-mem-sug-ignore="' + esc(s.id) + '">' + icon('close', 14) + ' 忽略</button>' +
          '</div>';
      } else if (dec && dec.note) {
        html += '<div class="muted" style="font-size:11.5px;margin-top:8px">执行记录：' + esc(dec.note) + '</div>';
      }
      html += '</div>';
    });
    return html;
  }

  async function openMemoryDrawer(id) {
    let item;
    try {
      item = await api('/api/memory/items/' + encodeURIComponent(id));
    } catch (e) {
      return toast('读取条目失败：' + e.message, 'err');
    }
    const m = state.memory.data || { tools: [] };
    const toolNames = {};
    (m.tools || []).forEach((t) => { toolNames[t.id] = t.name; });
    const cov = (item.coverageTools || []).map((x) => toolNames[x] || x);
    const html = '<div class="scrim" id="dscrim" style="justify-content:flex-end;padding:0">' +
      '<div class="drawer" id="drawer">' +
      '<div class="modal-head"><span class="modal-title">' + esc(item.title) + '</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="dClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="row-wrap mb12">' +
      '<span class="pill">' + esc(MEM_KIND_LABEL[item.kind] || item.kind) + '</span>' +
      '<span class="pill">' + esc(MEM_SCOPE_LABEL[item.scope] || item.scope) + '</span>' +
      ((item.coverageTools || []).length >= 2 ? '<span class="pill pill-ok">公共</span>' : '<span class="pill">仅单工具</span>') +
      (item.readOnly ? '<span class="pill">只读</span>' : '') +
      (item.managedByRule ? '<span class="pill pill-info">规则库已纳管</span>' : '') +
      '</div>' +
      (item.description ? '<div class="muted mb12" style="line-height:1.6">' + esc(item.description) + '</div>' : '') +
      '<div class="card-head">' + icon('target', 17) + '<span class="card-title">谁会看到</span></div>' +
      '<div class="row-wrap mb8">' + memCoveragePills(item.coverageTools) + '</div>' +
      '<div class="hint mb12">生效时机：对应工具的下一次会话 / 请求（DSH 项目指令在下次请求刷新；ZCode 记忆在下次会话加载）。</div>' +
      (item.readOnly ? '' : (item.inLibrary
        ? '<div class="hint mb8">已纳管到记忆库（库内条目可编辑、可配置分发目标）</div>'
        : '<div class="row mt8 mb12"><button class="btn btn-primary btn-sm" id="btnAdoptScanItem" data-scan-id="' + esc(item.id) + '">' + icon('download', 15) + ' 纳管到记忆库</button>' +
          '<span class="hint" style="margin-left:8px">只写本软件 data/memory/，不改任何工具文件</span></div>')) +
      '<div class="card-head">' + icon('folder', 17) + '<span class="card-title">来源</span></div>' +
      '<div class="mono muted" style="font-size:11.5px;word-break:break-all">' + esc(item.path || '') + '</div>' +
      '<div class="muted mt8" style="font-size:11.5px">' +
      (item.mtime ? '修改于 ' + esc(item.mtime) + ' · ' : '') + nfmt(item.bytes) + ' 字节' +
      (item.projectName ? ' · 项目 ' + esc(item.projectName) : '') +
      (item.memoryType ? ' · 类型 ' + esc(item.memoryType) : '') +
      '</div>' +
      '<div class="card-head mt16">' + icon('code', 17) + '<span class="card-title">正文</span></div>' +
      '<pre class="result-box" style="white-space:pre-wrap;max-height:42vh;overflow:auto;font-size:12px">' + esc(item.body || '') + '</pre>' +
      '<div class="hint mt8">M12.1 为只读盘点：这里只展示内容。合并 / 提升为公共 / 同步到其他工具将在 M12.2+ 提供。</div>' +
      '</div></div>';
    $('#drawerHost').innerHTML = html;
    const close = () => { $('#drawerHost').innerHTML = ''; };
    $('#dClose').onclick = close;
    $('#dscrim').onclick = (ev) => { if (ev.target.id === 'dscrim') close(); };
  }

  // ---------------- 已连接 Harness 工具（设置 / todo 执行面板共用） ----------------
  async function fetchHarnessInfo(force) {
    if (!force && state.harnessInfo) return state.harnessInfo;
    try {
      const d = await api('/api/harness');
      state.harnessInfo = d || { items: [] };
    } catch (e) {
      if (!state.harnessInfo) state.harnessInfo = { items: [], default: '' };
    }
    return state.harnessInfo;
  }
  function harnessItems() {
    const arr = state.harnessInfo && Array.isArray(state.harnessInfo.items) ? state.harnessInfo.items : [];
    return arr;
  }
  function harnessIsConnected(it) {
    return !!(it && (it.installed || it.connected || it.plugin || it.pluginConnected || (Array.isArray(it.sources) && it.sources.length)));
  }
  function harnessCanRun(it) {
    if (!it || it.enabled === false) return false;
    if (it.canExecute === true) return true;
    if (it.canExecute === false) return false;
    if (harnessIsConnected(it)) return true;
    return !!(it.templates && it.templates.length);
  }
  function configuredDefaultHarness() {
    const info = state.harnessInfo;
    if (info && info.default !== undefined) return String(info.default || '').trim();
    return String((state.settings || {}).harness_default || '').trim();
  }
  function harnessDisplayName(id) {
    const it = harnessItems().find(x => x && x.id === id);
    return (it && it.name) || id;
  }
  function executableHarnesses() {
    return harnessItems().filter(x => x && harnessIsConnected(x) && harnessCanRun(x));
  }

  function renderSettings() {
    const host = $('#view-settings');
    if (!host) return;
    if (state.auth && state.auth.permissions && !can('settings', 'view')) {
      renderInto(host, '<div class="page-head"><div>' +
        '<div class="page-title">团队与权限</div>' +
        '<div class="page-sub">角色 · 成员 · 查看与修改范围</div></div></div>' + teamSettingsHtml());
      return;
    }
    const s = state.settings || {};
    const ths = state.themes || [];
    const on = (v) => String(v) === '1' || v === true || v === 'true';
    const canEditSettings = can('settings', 'edit');

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">设置</div>' +
      '<div class="page-sub">主题 · 扫描 · 夜间调度 · AI 派发 · 团队与权限 · 数据</div></div></div>';

    if (!canEditSettings) {
      html += '<div class="glass set-group"><div class="hint">当前账号只有查看权限：下方设置项可查看，但保存修改会被服务端拒绝。</div></div>';
    }
    html += teamSettingsHtml();

    // 界面语言（中文 / English；默认跟随系统）
    html += '<div class="glass set-group"><div class="set-title">' + icon('globe', 17) + '界面语言</div>' +
      '<div class="set-desc">选择界面显示语言。默认「跟随系统」：系统语言是中文就显示中文，其余系统语言显示 English。</div>' +
      '<div class="field"><label class="field-label" for="set_ui_lang">语言</label>' +
      '<select class="select" id="set_ui_lang">' + uiLangOpts(s.ui_lang) + '</select>' +
      '<div class="hint">切换后页面会自动刷新并立即生效。可选中文或 English。</div></div></div>';

    // 外观
    html += '<div class="glass set-group"><div class="set-title">' + icon('wand', 17) + '外观</div>' +
      '<div class="set-desc">共 ' + ths.length + ' 套主题，切换即时生效并自动保存。默认「年轮」—— 深松绿、燕麦纸与赭金；其余主题保留给不同场景。选「跟随系统」会随操作系统的浅色 / 深色模式自动切换（浅色 → 极简浅色，深色 → 年轮），无需刷新或重启。</div>' +
      '<div class="theme-grid">';
    const tpv = {
      perennial: ['#D9A953', '#123C32'],
      oled: ['#7C5CFF', '#2d0a3d'], eyecare: ['#6FB98F', '#2a3020'], cyber: ['#FF2E88', '#00E5FF'],
      midnight: ['#3B82F6', '#1c2a4d'], light: ['#2563EB', '#E8DEFF'], sepia: ['#A16207', '#F2E4D0']
    };
    // 「跟随系统」卡：不是具体配色，按操作系统的 prefers-color-scheme 解析
    html += '<div class="theme-card' + (state.theme === THEME_AUTO ? ' active' : '') + '" data-theme-pick="auto">' +
      '<div class="theme-preview theme-preview-auto" style="--tp1:#2563EB;--tp2:#D9A953"></div>' +
      '<div class="theme-name">跟随系统</div>' +
      '<div class="theme-desc">浅色 → 极简浅色 · 深色 → 年轮</div>' +
      (state.theme === THEME_AUTO ? '<div class="theme-check"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg></div>' : '') +
      '</div>';
    ths.forEach(t => {
      const c = tpv[t.id] || [t.color, t.color];
      const previewBg = t.id === 'perennial' ? '#102E27' : (t.id === 'sepia' ? '#F5EFE6' : (t.dark ? '#0d0d12' : '#F2F4F8'));
      html += '<div class="theme-card' + (state.theme === t.id ? ' active' : '') + '" data-theme-pick="' + esc(t.id) + '">' +
        '<div class="theme-preview" style="background:' + previewBg + ';--tp1:' + c[0] + ';--tp2:' + c[1] + '"></div>' +
        '<div class="theme-name">' + esc(t.name) + (t.dark ? '' : '') + '</div>' +
        '<div class="theme-desc">' + esc(t.desc) + '</div>' +
        (state.theme === t.id ? '<div class="theme-check"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg></div>' : '') +
        '</div>';
    });
    html += '</div></div>';

    // 导航标签
    html += '<div class="glass set-group"><div class="set-title">' + icon('list', 17) + '导航标签</div>' +
      '<div class="set-desc">开启排序模式后，按住标签上的把手拖动即可调整顺序，点「完成」回到锁定状态。顺序自动保存在服务端设置中，刷新或重新打开控制台后保持。第 1 位栏目是打开控制台时的默认首页，未保存过顺序时默认打开总览。</div>' +
      '<div class="row-wrap">' + navOrder2BtnHtml() + '</div></div>';

    // 扫描
    html += '<div class="glass set-group"><div class="set-title">' + icon('scan', 17) + '自动扫描</div>' +
      '<div class="set-desc">定时扫描各项目文件夹与 git 仓库，刷新进展、最近修改与运行状态，并把结论记录下来。</div>' +
      swRow('scan_enabled', '启用自动扫描', '服务运行期间按间隔自动扫描', on(s.scan_enabled)) +
      inpRow('scan_interval_min', '扫描间隔（分钟）', s.scan_interval_min || 30, 'number') +
      inpRow('scan_max_files', '单项目文件上限', s.scan_max_files || 20000, 'number') +
      '<div class="field mt8"><label class="field-label">忽略的目录（逗号分隔）</label>' +
      '<input class="input" id="set_scan_exclude" value="' + esc(s.scan_exclude || '') + '"></div>' +
      '<div class="row mt8" style="flex-wrap:wrap"><button class="btn btn-primary btn-sm" id="btnSaveScan">' + icon('save', 15) + ' 保存扫描设置</button>' +
      '<button class="btn btn-sm" id="btnScanNow">' + icon('scan', 15) + ' 立即扫描全部</button>' +
      '<button class="btn btn-sm" data-discover>' + icon('folder', 15) + ' 扫描目录导入项目</button></div>' +
      '</div>';

    // 夜间调度
    html += '<div class="glass set-group"><div class="set-title">' + icon('clock', 17) + '夜间调度</div>' +
      '<div class="set-desc">利用夜间算力便宜、速度快的特点，在设定窗口内自动执行已制定的目标。当前默认关闭，需显式开启。</div>' +
      swRow('night_enabled', '启用夜间调度', '仅在时间窗口内运行', on(s.night_enabled)) +
      '<div class="field-row mt8">' +
      '<div class="field"><label class="field-label">窗口开始</label><input class="input" type="time" id="set_night_start" value="' + esc(s.night_start || '23:00') + '"></div>' +
      '<div class="field"><label class="field-label">窗口结束</label><input class="input" type="time" id="set_night_end" value="' + esc(s.night_end || '07:00') + '"></div>' +
      '</div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">执行间隔（分钟）</label><input class="input" type="number" id="set_night_interval_min" value="' + esc(s.night_interval_min || 60) + '"></div>' +
      '<div class="field"><label class="field-label">并发上限</label><input class="input" type="number" id="set_night_max_parallel" value="' + esc(s.night_max_parallel || 2) + '"></div>' +
      '</div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">单任务超时（分钟）</label><input class="input" type="number" id="set_night_task_timeout_min" value="' + esc(s.night_task_timeout_min || 20) + '"></div>' +
      '<div class="field"><label class="field-label">派发通道</label><select class="select" id="set_night_channel">' +
      chanOpts(s.night_channel) + '</select></div>' +
      '</div>' +
      '<div class="row mt8" style="flex-wrap:wrap">' +
      '<button class="btn btn-primary btn-sm" id="btnSaveNight">' + icon('save', 15) + ' 保存夜间设置</button>' +
      '<button class="btn btn-sm" id="btnNightRun2">' + icon('play', 15) + ' 立即执行</button>' +
      '</div>';

    if (state.nightRuns && state.nightRuns.length) {
      html += '<div class="mt16"><div class="field-label">最近执行记录</div>';
      state.nightRuns.slice(0, 5).forEach(r => {
        html += '<div class="today-item" style="margin-top:6px">' +
          '<span class="today-dot" style="background:' + (num(r.failed) > 0 ? 'var(--warn)' : 'var(--ok)') + '"></span>' +
          '<div class="today-main"><div class="today-title">' + esc(r.trigger === 'night' ? '夜间自动' : '立即执行') + ' · ' + esc(r.started_at) + '</div>' +
          '<div class="today-meta"><span>扫描 ' + num(r.scanned_projects) + ' 个项目</span><span>派发 ' + num(r.executed_tasks) + ' 个任务</span>' +
          '<span style="color:var(--ok)">成功 ' + num(r.succeeded) + '</span>' +
          (num(r.failed) > 0 ? '<span style="color:var(--danger)">失败 ' + num(r.failed) + '</span>' : '') +
          '</div></div></div>';
      });
      html += '</div>';
    }
    html += '</div>';

    // Harness 工具（异步填充：已连接的 CLI / 年轮插件 + 默认工具配置）
    html += '<div class="glass set-group"><div class="set-title">' + icon('chip', 17) + 'Harness 工具（已连接）</div>' +
      '<div class="set-desc"><b>Projennial 不替你写代码，也不替你做决定。</b>它负责记住上下文、把发现变成下一步、组装提示词，然后把执行交给你信赖的 AI 编码 Harness。下面列出已连接的 Harness 工具（本机 CLI 与写入心跳的年轮插件），可配置默认工具、启用状态和命令模板，配置会持久保存在服务端设置中。</div>' +
      '<div id="harnessBox"><div class="empty">正在探测已连接的 Harness 工具…</div></div>' +
      '</div>';

    // AI 派发
    html += '<div class="glass set-group"><div class="set-title">' + icon('wand', 17) + 'AI 派发</div>' +
      '<div class="set-desc">把任务自动组织成提示词并派发执行。<b>默认「仅生成」——不做任何外部调用</b>；命令行与 API 通道需自行配置后才会真正执行。</div>' +
      '<div class="field"><label class="field-label">默认派发通道</label><select class="select" id="set_dispatch_channel">' + chanOpts(s.dispatch_channel) + '</select></div>' +
      '<div class="field"><label class="field-label">CLI 命令模板</label>' +
      '<input class="input mono" id="set_cli_command" placeholder="例如：claude -p &quot;$(cat {promptFile})&quot;" value="' + esc(s.cli_command || '') + '">' +
      '<div class="hint">可用占位符：<code>{promptFile}</code>（提示词临时文件路径，推荐）、<code>{prompt}</code>（内联，限 8000 字符）、<code>{cwd}</code>（项目目录）。命令会在项目目录下执行。</div></div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">API 地址（OpenAI 兼容）</label>' +
      '<input class="input" id="set_api_base_url" placeholder="https://api.deepseek.com/v1" value="' + esc(s.api_base_url || '') + '"></div>' +
      '<div class="field"><label class="field-label">模型名称</label>' +
      '<input class="input" id="set_api_model" placeholder="deepseek-chat" value="' + esc(s.api_model || '') + '"></div>' +
      '</div>' +
      '<div class="field"><label class="field-label">API Key</label>' +
      '<input class="input" type="password" id="set_api_key" placeholder="留空表示不修改；仅保存在本地 config.local.json，不写入 CSV" value="' + esc(s.api_key || '') + '">' +
      '<div class="hint">密钥不会进入 CSV，也不会出现在导出的备份中。页面上的打码值提交时会被忽略。</div></div>' +
      '<div class="row mt8"><button class="btn btn-primary btn-sm" id="btnSaveDispatch">' + icon('save', 15) + ' 保存派发设置</button></div>' +
      '</div>';

    // 提示词模板
    html += '<div class="glass set-group"><div class="set-title">' + icon('code', 17) + '提示词模板</div>' +
      '<div class="set-desc">任务派发时按模板组装提示词。可用占位符：<code>{project_name}</code> <code>{folder_path}</code> <code>{branch}</code> <code>{last_commit}</code> <code>{goal}</code> <code>{next_action}</code> <code>{task_title}</code> <code>{task_goal}</code> <code>{acceptance}</code> <code>{recent_files}</code> <code>{today}</code>。留空则使用内置默认模板。</div>' +
      '<div class="field"><label class="field-label">续作型（continue）</label><textarea class="textarea mono" id="set_prompt_continue" placeholder="留空使用默认模板">' + esc(s.prompt_continue || '') + '</textarea></div>' +
      '<div class="field"><label class="field-label">实现型（implement）</label><textarea class="textarea mono" id="set_prompt_implement" placeholder="留空使用默认模板">' + esc(s.prompt_implement || '') + '</textarea></div>' +
      '<div class="field"><label class="field-label">巡检型（review）</label><textarea class="textarea mono" id="set_prompt_review" placeholder="留空使用默认模板">' + esc(s.prompt_review || '') + '</textarea></div>' +
      '<div class="row"><button class="btn btn-primary btn-sm" id="btnSavePrompts">' + icon('save', 15) + ' 保存模板</button></div>' +
      '</div>';

    // 数据
    html += '<div class="glass set-group"><div class="set-title">' + icon('download', 17) + '数据管理</div>' +
      '<div class="set-desc">所有数据以 CSV 保存在 data/ 目录，可直接用 Excel 打开。建议定期导出备份。</div>' +
      '<div class="row-wrap">' +
      '<button class="btn btn-sm" id="btnExport">' + icon('download', 15) + ' 导出 JSON 备份</button>' +
      '<button class="btn btn-sm" id="btnImport">' + icon('upload', 15) + ' 导入恢复</button>' +
      '<button class="btn btn-sm" id="btnOpenData">打开 data 目录</button>' +
      '<button class="btn btn-sm btn-danger" id="btnClearDemo">清空示例数据</button>' +
      '</div>' +
      '<div class="hint mt8">导入会追加数据（不会覆盖已有记录）。清空示例数据只删除标记为示例的项目与任务。</div>' +
      '<div class="mt16"><div class="field-label">服务器信息</div>' +
      '<div class="muted" style="font-size:12.5px;line-height:1.7;margin-top:6px" id="svcInfo">加载中…</div></div>' +
      '<div class="hint mt8">提示：部署到公网后任何拿到链接的人都能打开页面，请勿在公开页面上填写真实隐私数据。</div>' +
      '</div>';

    // 关于年轮（品牌手册：根 · 轮 · 回）
    html += '<div class="glass set-group brand-about">' +
      '<div class="brand-about-head"><div class="brand-about-mark">' + brandMarkSvg(44) + '</div><div>' +
      '<div class="brand-about-cn">年轮</div><div class="brand-about-en">PROJENNIAL · PROJECT + PERENNIAL</div></div></div>' +
      '<div class="brand-about-lead"><b>Projennial · 年轮是给 AI 时代写出来的项目，做长期照料的平台。</b>Projennial = Project + Perennial（多年生）—— 让一个项目，穿过很多年。</div>' +
      '<div class="brand-about-rings">' +
      '<div class="brand-ring"><div class="brand-ring-name">根<small>Root</small></div><div class="brand-ring-desc">项目是一段被记住的关系。记住目标、决策与上下文，换模型、换工具、隔一段时间回来，仍能接上。</div></div>' +
      '<div class="brand-ring"><div class="brand-ring-name">轮<small>Ring</small></div><div class="brand-ring-desc">真正的优化会长成年轮。每次扫描、分析、修复与重构，都是一层积累，而不是一次大爆发。</div></div>' +
      '<div class="brand-ring"><div class="brand-ring-name">回<small>Return</small></div><div class="brand-ring-desc">可持续的维护是有节律地回来。允许低谷，拒绝内疚；不制造焦虑，不拿打卡催你回来。</div></div>' +
      '</div>' +
      '<div class="brand-about-slogan">一瞬间写出来，<br><em>一年年养下去。</em></div>' +
      '<div class="brand-about-en-slogan">Built in a flash. Kept for years.</div>' +
      '<div class="brand-about-boundary">AI 提出建议，由你保有决定权。当前版本是本地优先、单操作者使用的项目长期维护控制台：派发默认手动，不保证 AI 建议正确；「社区接力」是未来愿景，尚未上线。</div>' +
      '</div>';

    renderInto(host, html);
    loadSvcInfo();
    loadHarnessPanel();
  }

  /** 异步探测已连接的 Harness（CLI + 年轮插件）并渲染配置面板（不阻塞首屏） */
  async function loadHarnessPanel(force) {
    const box = $('#harnessBox');
    if (!box) return;
    const data = await fetchHarnessInfo(!!force);
    if (!data) {
      box.innerHTML = '<div class="empty">探测失败，请稍后重试</div>';
      return;
    }
    const items = Array.isArray(data.items) ? data.items : [];
    const connected = items.filter(harnessIsConnected);
    const missing = items.filter(x => !harnessIsConnected(x));
    const cfgTools = (data.config && data.config.tools) || {};
    const dflt = configuredDefaultHarness();

    let h = '<div class="field"><label class="field-label" for="set_harness_default">默认 Harness 工具</label>' +
      '<select class="select" id="set_harness_default">' +
      '<option value=""' + (!dflt ? ' selected' : '') + '>未设置（todo 沿用派发通道）</option>' +
      connected.map(it => '<option value="' + esc(it.id) + '"' + (dflt === it.id ? ' selected' : '') + '>' +
        esc(it.name || it.id) + (it.plugin && (it.plugin.connected || it.plugin.connected === undefined) ? ' · 年轮插件已连接' : '') + '</option>').join('') +
      '</select><div class="hint">todo 执行时默认使用这个工具；在任务执行面板点击主按钮即可，点旁边的小三角可临时选用其他已连接的 Harness 工具。</div></div>';

    if (!connected.length) {
      h += '<div class="empty">暂未发现已连接的 Harness 工具。可安装本机 AI 编码 CLI，或在 Harness 宿主中安装 Projennial · 年轮插件（DSH / Kimi Code / ZCode / WorkBuddy）；连接后会自动出现在这里。</div>';
    }
    for (const it of connected) {
      const plugin = it.plugin || null;
      const tool = cfgTools[it.id] || {};
      const enabled = tool.enabled !== undefined ? tool.enabled !== false : it.enabled !== false;
      const cmdVal = tool.cmd !== undefined ? tool.cmd : (it.configuredCommand || '');
      const defaultCmd = (it.templates && it.templates[0] && it.templates[0].cmd) || it.command || '';
      const badges = ['<span class="harness-status" style="font-size:12px;color:var(--ok)">已连接</span>'];
      if (it.installed) badges.push('<span class="pill">已安装 CLI</span>');
      if (plugin) badges.push('<span class="pill pill-accent">年轮插件' + (plugin.name ? ' · ' + esc(plugin.name) : '') + (plugin.version ? ' v' + esc(plugin.version) : '') + '</span>');
      if (dflt === it.id) badges.push('<span class="pill pill-ok" data-default-badge="' + esc(it.id) + '">默认</span>');
      h += '<div class="harness-item" data-harness-id="' + esc(it.id) + '" style="border:1px solid var(--stroke);border-radius:12px;padding:12px 14px;margin-bottom:10px">' +
        '<div class="row" style="justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">' +
        '<div>' +
        '<div style="font-weight:600;font-size:14px">' + esc(it.name || it.id) + ' <span class="muted" style="font-weight:400;font-size:12px">· ' + esc(it.vendor || 'Harness') + '</span></div>' +
        '<div class="muted" style="font-size:12px;margin-top:3px">' + esc(it.version || (plugin && plugin.version) || '版本未知') + '</div>' +
        (it.binPath ? '<div class="muted" style="font-size:11.5px;margin-top:2px;word-break:break-all">' + esc(it.binPath) + '</div>' : '') +
        '</div>' +
        '<div class="row" style="gap:6px;flex-wrap:wrap">' + badges.join('') + '</div>' +
        '</div>' +
        '<div class="field-row mt8">' +
        '<div class="field" style="flex:0 0 auto"><label class="field-label" for="harnessEn_' + esc(it.id) + '">在 todo 执行菜单中启用</label>' +
        '<label class="row" style="gap:6px;align-items:center"><input type="checkbox" id="harnessEn_' + esc(it.id) + '"' + (enabled ? ' checked' : '') + '> <span class="muted" style="font-size:12px">' + (enabled ? '已启用' : '已停用') + '</span></label></div>' +
        '<div class="field" style="flex:1;min-width:220px"><label class="field-label" for="harnessCmd_' + esc(it.id) + '">命令模板</label>' +
        '<input class="input mono" id="harnessCmd_' + esc(it.id) + '" placeholder="' + esc(defaultCmd || (plugin && plugin.execute ? '已连接插件可直接执行（可选填 CLI 模板）' : '例如：claude -p')) + '" value="' + esc(cmdVal) + '"></div>' +
        '</div>' +
        (defaultCmd || (plugin && plugin.execute)
          ? '<div class="hint mt8">' + (defaultCmd ? '默认模板：<code>' + esc(defaultCmd) + '</code>' : '') +
            (plugin && plugin.execute ? (defaultCmd ? ' · ' : '') + '已连接可执行插件，无需本机安装 CLI 也可执行。' : '') + '</div>'
          : '<div class="hint mt8">尚未检测到可用的 CLI 命令，请填写命令模板或连接对应的年轮插件。</div>') +
        '<div class="row mt8" style="gap:8px;flex-wrap:wrap">' +
        '<button class="btn btn-sm btn-primary" data-harness-default="' + esc(it.id) + '">设为默认</button>' +
        (defaultCmd ? '<button class="btn btn-sm" data-harness-tpl="' + esc(it.id) + '" data-harness-tpl-val="' + esc(defaultCmd) + '">填入默认模板</button>' : '') +
        (it.installed || cmdVal
          ? '<button class="btn btn-sm" data-harness-test="' + esc(cmdVal || defaultCmd) + '" data-harness-id="' + esc(it.id) + '">测试连通</button>'
          : '') +
        '</div>' +
        '</div>';
    }
    if (missing.length) {
      h += '<div class="muted" style="font-size:12px;margin-top:12px">未连接：' +
        missing.map(m => esc(m.name || m.id)).join(' · ') + '</div>';
    }
    h += '<div class="row mt12" style="gap:8px;flex-wrap:wrap">' +
      '<button class="btn btn-primary btn-sm" id="btnSaveHarness">' + icon('save', 15) + ' 保存 Harness 设置</button>' +
      '<button class="btn btn-sm" id="btnRefreshHarness">' + icon('refresh', 15) + ' 重新探测</button>' +
      '</div>';
    box.innerHTML = h;
  }

  function chanOpts(cur) {
    const m = [['manual', '仅生成提示词（默认，零风险）'], ['cli', '本机 AI 命令行工具'], ['api', '模型 API 直连']];
    return m.map(x => '<option value="' + x[0] + '"' + (cur === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('');
  }
  function uiLangOpts(cur) {
    const v = uiLangSetting(cur);
    const label = { auto: '跟随系统（自动）', zh: '中文', en: 'English' };
    return ['auto', 'zh', 'en'].map(k => '<option value="' + k + '"' + (v === k ? ' selected' : '') + '>' + label[k] + '</option>').join('');
  }
  function swRow(key, label, sub, checked) {
    return '<div class="set-row"><div class="set-label">' + esc(label) + '<small>' + esc(sub) + '</small></div>' +
      '<div class="set-ctrl"><label class="switch"><input type="checkbox" id="sw_' + key + '"' + (checked ? ' checked' : '') + '>' +
      '<span class="switch-slider"></span></label></div></div>';
  }
  function inpRow(key, label, val, type) {
    return '<div class="set-row"><div class="set-label">' + esc(label) + '</div>' +
      '<div class="set-ctrl"><input class="input" style="width:120px;font-size:14px" type="' + (type || 'text') + '" id="set_' + key + '" value="' + esc(val) + '"></div></div>';
  }

  async function loadSvcInfo() {
    try {
      const h = await api('/api/health');
      const el = $('#svcInfo');
      // rootDir 是只读程序根（打包后落在 asar 内），dataDir 才是 CSV 真正所在 ——
      // 旧服务只回 rootDir，保留兜底但不改变优先级。
      const dataDir = h.dataDir || h.rootDir;
      if (el) el.innerHTML = '版本 ' + esc(h.version) + ' · Node ' + esc(h.node) + '<br>已运行 ' + h.uptime + ' 秒<br>数据目录 <span class="mono">' + esc(dataDir) + '</span>';
    } catch (e) {
      // 空 catch 会让设置页的「服务器信息」永远停在初始的「加载中…」——
      // 失败必须给出降级文案，否则用户只会觉得这一块卡死了。
      const el = $('#svcInfo');
      if (el) el.innerHTML = '<span style="color:var(--danger)">获取失败：' + esc(e.message) + '</span>';
    }
  }

  // ---------------- 弹窗：扫描目录导入 ----------------
  /**
   * 给一个总目录 → 扫描旗下子目录 → 勾选 → 批量纳入监控。
   * 后端的扫描与导入全程只读；这里只负责交互与结果呈现。
   */
  let dpState = null;   // { items, selected:{idx:1}, hideExisting, scanning }

  function openDiscoverModal() {
    const s = state.settings || {};
    const sv = (v, def) => (v === undefined || v === null || v === '' ? def : String(v));
    dpState = { items: [], selected: {}, hideExisting: false, scanning: false };

    // 「浏览…」按钮的可用性：
    //   桌面壳内有 IPC → 一定能用；否则看服务端能力（bootstrap 下发的 cap.pickFolder）。
    //   能力未知（例如 bootstrap 没拿到 cap）时**先放开** —— 点了之后由接口给出
    //   明确原因，总好过一个莫名灰掉、还不说为什么的按钮。
    const hasBridge = !!(window.pmDesktop && typeof window.pmDesktop.pickDirectory === 'function');
    // 手机 / 局域网访问时，窗口弹的是「电脑」的屏幕 —— 点的人根本看不到。
    // 提前按页面来源判断，别让用户点了才发现。
    const isLocalPage = /^(127\.0\.0\.1|localhost|\[::1\]|::1)$/i.test(location.hostname || '');
    const capPick = (state.cap && state.cap.pickFolder) || null;
    const capOk = capPick ? !!capPick.ok : true;   // 能力未知时先放开，点了之后由接口给出原因

    // 示例路径与占位文案按服务端平台给：Windows 是 C:\Work，macOS/Linux 是 POSIX 路径。
    // 老服务端没下发 platform 时按 Windows 写法走（保持既有表现）。
    const srvPlat = (capPick && capPick.platform) || '';
    const winStyle = srvPlat ? srvPlat === 'win32' : true;
    const egPath = winStyle ? 'C:\\Work' : (srvPlat === 'darwin' ? '/Users/你/Work' : '/home/你/Work');
    const rootPh = winStyle
      ? 'C:\\Users\\...\\Work（可直接粘贴资源管理器地址栏的路径）'
      : (srvPlat === 'darwin'
        ? '/Users/.../Work（可直接粘贴 Finder 地址栏路径，⌘+Shift+G）'
        : '/home/.../Work（可直接粘贴文件管理器地址栏路径）');
    const canBrowse = hasBridge || (isLocalPage && capOk);
    const browseWhy = hasBridge
      ? '打开系统的文件夹选择窗口，选完自动填入并开始扫描'
      : (!isLocalPage
        ? '当前经局域网 / 手机访问，选择窗口会出现在电脑上。请在电脑上打开本页再选，或手动粘贴路径'
        : (capOk
          ? '打开系统的文件夹选择窗口，选完自动填入并开始扫描'
          : ((capPick && capPick.message) || '当前环境无法唤起系统文件夹选择窗口，请手动粘贴路径')));
    const browseAttr = canBrowse ? ' title="' + esc(browseWhy) + '"' : ' disabled title="' + esc(browseWhy) + '"';

    const html = '<div class="scrim" id="scrim"><div class="modal modal-wide">' +
      '<div class="modal-head">' + icon('folder', 18) + '<span class="modal-title">扫描目录导入项目</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="dClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="set-desc">指定一个<b>总目录</b>（例如 <span class="mono">' + esc(egPath) + '</span>），系统会向下扫描它的子目录，把其中的 <b>git 仓库</b>识别成项目并批量纳入监控。<b>扫描与导入全程只读</b>，不会修改被扫描目录里的任何文件。</div>' +
      '<div class="field"><label class="field-label">总目录 *</label>' +
      '<div class="row"><input class="input mono" id="dp_root" placeholder="' + esc(rootPh) + '" value="' + esc(sv(s.discover_root, '')) + '">' +
      '<button class="btn btn-sm" id="dp_browse" style="flex:0 0 auto"' + browseAttr + '>' + icon('folder', 15) + ' 浏览…</button>' +
      '<button class="btn btn-sm" id="dp_scan" style="flex:0 0 auto">' + icon('scan', 15) + ' 开始扫描</button></div>' +
      '</div>' +
      '<div class="dp-opts">' +
      '<label class="dp-opt"><span>下钻深度</span><select class="select" id="dp_depth">' +
      [1, 2, 3, 4].map(n => '<option value="' + n + '"' + (num(sv(s.discover_max_depth, 2)) === n ? ' selected' : '') + '>' + n + ' 层</option>').join('') +
      '</select></label>' +
      '<label class="dp-opt"><input type="checkbox" id="dp_stop"' + (sv(s.discover_stop_at_repo, '1') === '1' ? ' checked' : '') + '><span>遇到 git 仓库即停止下钻</span></label>' +
      '<label class="dp-opt"><input type="checkbox" id="dp_nongit"' + (sv(s.discover_include_non_git, '0') === '1' ? ' checked' : '') + '><span>包含非 git 项目目录</span></label>' +
      '</div>' +
      '<div class="hint" style="margin-top:-4px">「遇到 git 仓库即停止下钻」推荐开启 —— 一个仓库就是一个项目，避免把仓库内部嵌套的示例仓 / 子模块也算成独立项目。' +
      '「包含非 git 项目目录」只在目录内含 package.json / pyproject.toml / go.mod / index.html 等特征文件时才识别。</div>' +
      '<div class="dp-opts" id="dpOpts2" style="display:none">' +
      '<label class="dp-opt"><span>导入优先级</span><select class="select" id="dp_priority">' +
      ['P0', 'P1', 'P2'].map(x => '<option value="' + x + '"' + (x === 'P1' ? ' selected' : '') + '>' + x + '</option>').join('') +
      '</select></label>' +
      '<label class="dp-opt"><span>分类</span><input class="input" id="dp_category" placeholder="如 发明孵化 / 固件" style="width:150px"></label>' +
      '<label class="dp-opt"><input type="checkbox" id="dp_doscan" checked><span>导入后立即扫描一次</span></label>' +
      '</div>' +
      '<div id="dpResult"><div class="empty">填写总目录后点「开始扫描」</div></div>' +
      '<div class="modal-foot">' +
      '<span class="hint" id="dpTip" style="margin-right:auto"></span>' +
      '<button class="btn" id="dpCancel">取消</button>' +
      '<button class="btn btn-primary" id="dpImport" disabled>' + icon('plus', 15) + ' 导入选中</button>' +
      '</div></div></div>';
    $('#modalHost').innerHTML = html;

    const close = () => { dpState = null; $('#modalHost').innerHTML = ''; };
    $('#dClose').onclick = close;
    $('#dpCancel').onclick = close;
    $('#scrim').onclick = (e) => { if (e.target.id === 'scrim') close(); };

    /** 渲染候选清单（只动 #dpResult，弹窗内的局部刷新） */
    function dpRender() {
      const box = $('#dpResult');
      if (!box || !dpState) return;
      const all = dpState.items;
      const gitN = all.filter(x => x.isGit).length;
      const existN = all.filter(x => x.already).length;

      let h = '<div class="dp-head">' +
        '<span class="pill">候选 ' + all.length + '</span>' +
        '<span class="pill pill-ok">git ' + gitN + '</span>' +
        (all.length - gitN > 0 ? '<span class="pill">非 git ' + (all.length - gitN) + '</span>' : '') +
        (existN > 0 ? '<span class="pill pill-info">已在系统 ' + existN + '</span>' : '') +
        '<span class="spacer"></span>' +
        (existN > 0 ? '<label class="dp-opt"><input type="checkbox" id="dp_hideExist"' + (dpState.hideExisting ? ' checked' : '') + '><span>隐藏已在系统中的</span></label>' : '') +
        '<button class="btn btn-sm" data-dp-all="1">全选</button>' +
        '<button class="btn btn-sm" data-dp-all="0">清空</button>' +
        '</div>';

      const visible = all.map((it, i) => ({ it, i })).filter(x => !(dpState.hideExisting && x.it.already));
      if (!visible.length) {
        h += '<div class="empty">' + esc(all.length
          ? '候选项目都已在系统中。取消勾选「隐藏已在系统中的」可查看明细。'
          : '没有发现项目。可加大下钻深度，或勾选「包含非 git 项目目录」。') + '</div>';
      } else {
        h += '<div class="dp-list">';
        for (const { it, i } of visible) {
          const sel = !!dpState.selected[i];
          h += '<label class="dp-item' + (it.already ? ' dp-item-exist' : '') + '">' +
            '<input type="checkbox" data-dp-idx="' + i + '"' + (sel ? ' checked' : '') + (it.already ? ' disabled' : '') + '>' +
            '<div class="dp-main">' +
            '<div class="dp-name">' + esc(it.name) +
            (it.isGit ? '<span class="pill pill-ok">git</span>' : '<span class="pill">非 git</span>') +
            (it.already ? '<span class="pill pill-info">已在系统中</span>' : '') +
            '</div>' +
            '<div class="dp-path mono ellipsis" title="' + esc(it.path) + '">' + esc(it.path) + '</div>' +
            '<div class="dp-meta">' +
            (it.branch ? '<span class="pill">' + esc(it.branch) + '</span>' : '') +
            (it.lastCommit
              ? '<span class="ellipsis" style="max-width:300px">' + esc(it.lastCommit) + '</span>'
              : '<span>无提交记录</span>') +
            (it.lastCommitAt ? '<span>' + esc(relTime(it.lastCommitAt)) + '</span>' : '') +
            '</div></div></label>';
        }
        h += '</div>';
      }
      box.innerHTML = h;
      dpSyncFoot();
    }

    function dpChosen() {
      if (!dpState) return [];
      return Object.keys(dpState.selected)
        .map(k => dpState.items[Number(k)])
        .filter(it => it && !it.already);
    }

    function dpSyncFoot() {
      if (!dpState) return;
      const btn = $('#dpImport');
      const chosen = dpChosen();
      if (btn) {
        btn.disabled = dpState.scanning || !chosen.length;
        btn.innerHTML = icon('plus', 15) + ' 导入选中' + (chosen.length ? '（' + chosen.length + '）' : '');
      }
      const tip = $('#dpTip');
      if (tip && !dpState.scanning) {
        tip.textContent = chosen.length
          ? ('将导入 ' + chosen.length + ' 个项目')
          : (dpState.items.length ? '勾选要纳入监控的项目' : '');
      }
      const opt2 = $('#dpOpts2');
      if (opt2) opt2.style.display = dpState.items.length ? '' : 'none';
    }

    // 结果区的事件委托（#dpResult 的 innerHTML 会被整体替换，监听必须挂在稳定父节点上）
    const resHost = $('#dpResult');
    resHost.addEventListener('change', (e) => {
      const t = e.target;
      if (!dpState) return;
      if (t.matches && t.matches('[data-dp-idx]')) {
        const i = num(t.getAttribute('data-dp-idx'));
        if (t.checked) dpState.selected[i] = 1; else delete dpState.selected[i];
        dpSyncFoot();
      } else if (t.id === 'dp_hideExist') {
        dpState.hideExisting = t.checked;
        dpRender();
      }
    });
    resHost.addEventListener('click', (e) => {
      const b = e.target.closest ? e.target.closest('[data-dp-all]') : null;
      if (!b || !dpState) return;
      e.preventDefault();
      const on = b.getAttribute('data-dp-all') === '1';
      dpState.items.forEach((it, i) => {
        if (on && !it.already) dpState.selected[i] = 1;
        else delete dpState.selected[i];
      });
      dpRender();
    });

    async function dpScan() {
      const root = $('#dp_root').value.trim();
      if (!root) return toast('请填写要扫描的总目录', 'err');
      const btn = $('#dp_scan');
      const old = btn.innerHTML;
      btn.disabled = true; btn.innerHTML = '扫描中…';
      $('#dpResult').innerHTML = '<div class="empty">正在扫描子目录并读取 git 信息，请稍候…</div>';
      const body = {
        root,
        maxDepth: num($('#dp_depth').value) || 2,
        stopAtRepo: $('#dp_stop').checked,
        includeNonGit: $('#dp_nongit').checked
      };
      try {
        const r = await api('/api/projects/discover', { method: 'POST', body });
        if (!r.valid) {
          $('#dpResult').innerHTML = '<div class="empty" style="color:var(--danger)">' + esc(r.message || '扫描失败') + '</div>';
          return;
        }
        dpState.items = r.items || [];
        dpState.selected = {};
        // 默认全选「尚未入库」的 git 仓库，用户可自行取消
        dpState.items.forEach((it, i) => { if (!it.already && it.isGit) dpState.selected[i] = 1; });
        dpState.hideExisting = r.stats.existing > 0;
        // 同步回内存设置，下次打开弹窗直接复用
        state.settings.discover_root = root;
        state.settings.discover_max_depth = String(body.maxDepth);
        state.settings.discover_stop_at_repo = body.stopAtRepo ? '1' : '0';
        state.settings.discover_include_non_git = body.includeNonGit ? '1' : '0';
        dpRender();
        toast('发现 ' + r.stats.total + ' 个候选（git ' + r.stats.git + '、已在系统 ' + r.stats.existing + '）' +
          (r.truncated ? '，已达数量上限' : ''), 'ok');
      } catch (e) {
        $('#dpResult').innerHTML = '<div class="empty" style="color:var(--danger)">扫描失败：' + esc(e.message) + '</div>';
      } finally {
        btn.disabled = false; btn.innerHTML = old;
      }
    }
    $('#dp_scan').onclick = dpScan;
    $('#dp_root').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); dpScan(); } });

    /**
     * 「浏览…」：唤起系统的文件夹选择窗口。
     *   优先走桌面壳的 IPC（原生模态、跟随窗口、不会被窗口挡住）；
     *   否则请本机服务代弹 —— 浏览器访问时没有 IPC 通道，而网页又拿不到本地绝对路径。
     * 选完直接回填 + 扫描：用户的意图本来就是「选完就看结果」。
     */
    async function dpBrowse() {
      const btn = $('#dp_browse');
      const input = $('#dp_root');
      if (!btn || !input || btn.disabled) return;
      const old = btn.innerHTML;
      const cur = input.value.trim();
      btn.disabled = true; btn.innerHTML = '等待选择…';
      try {
        let picked = '';
        const br = window.pmDesktop;
        if (br && typeof br.pickDirectory === 'function') {
          const r = await br.pickDirectory(cur);
          if (r && r.error) toast('打开文件夹选择窗口失败：' + r.error, 'err');
          if (r && !r.canceled) picked = r.path || '';
        } else {
          const r = await api('/api/system/pick-folder', { method: 'POST', body: { defaultPath: cur } });
          if (!r) return;
          if (r.supported === false) {
            toast(r.message || '当前环境无法唤起系统文件夹选择窗口，请手动粘贴路径', 'err');
            return;
          }
          if (r.canceled) {
            // 用户主动取消不打扰；超时 / 已在弹 / 出错才提示
            if (r.message) toast(r.message, 'err');
            return;
          }
          picked = r.path || '';
        }
        if (!picked) return;
        input.value = picked;
        await dpScan();
      } catch (e) {
        toast('唤起文件夹选择窗口失败：' + e.message, 'err');
      } finally {
        // dpScan 期间弹窗可能已被关掉，取按钮前先确认它还在
        const b2 = $('#dp_browse');
        if (b2) { b2.disabled = false; b2.innerHTML = old; }
      }
    }
    $('#dp_browse').onclick = dpBrowse;

    $('#dpImport').onclick = async () => {
      if (!dpState) return;
      const chosen = dpChosen();
      if (!chosen.length) return toast('请至少勾选一个项目', 'err');
      const doscan = $('#dp_doscan') ? $('#dp_doscan').checked : true;
      const btn = $('#dpImport');
      dpState.scanning = true;
      btn.disabled = true;
      btn.innerHTML = '导入中' + (doscan ? '（含首轮扫描）' : '') + '…';
      const tip = $('#dpTip');
      if (tip) tip.textContent = doscan ? '正在导入并扫描，项目较多时可能需要一会儿…' : '正在导入…';
      try {
        const r = await api('/api/projects/import', {
          method: 'POST',
          body: {
            items: chosen.map(it => ({ name: it.name, folder_path: it.path, repo_url: it.remote || '', is_git: it.isGit })),
            priority: $('#dp_priority').value,
            category: $('#dp_category').value.trim(),
            scan: doscan
          }
        });
        const sc = r.scan;
        let msg = '已导入 ' + r.added + ' 个项目';
        if (sc && sc.total) msg += '，首轮扫描 ' + sc.ok + '/' + sc.total + ' 成功';
        if (r.skipped > 0) msg += '，跳过 ' + r.skipped + ' 个（已存在或无效）';
        close();
        toast(msg, 'ok');
        refreshAll();
      } catch (e) {
        // 导入在途时点遮罩会触发 close() 把 dpState 置空（dpRender/dpSyncFoot 都有
        // if(!dpState) 守卫，唯独这里漏了）→ 失败回调会拿 null.scanning 抛 TypeError，
        // toast 与收尾都不执行。守卫掉：弹窗已经关了，本来也没什么可刷新的。
        if (dpState) dpState.scanning = false;
        toast('导入失败：' + e.message, 'err');
        dpSyncFoot();
      }
    };
  }

  // ---------------- 弹窗：项目编辑 ----------------
  async function openProjectModal(project, presets) {
    try {
      const [tm, gp] = await Promise.all([api('/api/teams').catch(() => null), api('/api/groups').catch(() => null)]);
      if (Array.isArray(tm)) state.teams = tm;
      if (Array.isArray(gp)) state.groups = gp;
    } catch (e) { }
    const isEdit = !!project;
    const p = project || {};
    const pre = presets || {};
    const curTeam = String(p.team_id !== undefined && p.team_id !== null && p.team_id !== '' ? p.team_id : (pre.team_id || ''));
    const curGroup = String(p.group_id || pre.group_id || '');
    const groups = sortedGroups();
    const groupOptions = (teamId, selected) => {
      const list = groups.filter(g => String(g.team_id || '') === String(teamId || ''));
      return '<option value="">未分配项目组</option>' + list.map(g =>
        '<option value="' + esc(g.id) + '"' + (String(selected || '') === String(g.id) ? ' selected' : '') + '>' + esc(g.name) + '</option>'
      ).join('');
    };
    const html = '<div class="scrim" id="scrim"><div class="modal">' +
      '<div class="modal-head"><span class="modal-title">' + (isEdit ? '编辑项目' : '新增项目') + '</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="mClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="field"><label class="field-label">项目名称 *</label><input class="input" id="p_name" placeholder="例如：防散光眼镜验配系统" value="' + esc(p.name || '') + '"></div>' +
      '<div class="field"><label class="field-label">文件夹路径 *</label>' +
      '<div class="row"><input class="input mono" id="p_path" placeholder="C:\\Users\\...\\my-project" value="' + esc(p.folder_path || '') + '">' +
      '<button class="btn btn-sm" id="p_validate" type="button">校验</button></div>' +
      '<div class="hint" id="p_pathHint">填写项目的本地绝对路径，服务会扫描该目录的文件变更与 git 状态（只读，不会修改）。</div></div>' +
      '<div class="field"><label class="field-label">仓库地址</label><input class="input" id="p_repo" placeholder="https://gitee.com/user/repo.git" value="' + esc(p.repo_url || '') + '"></div>' +
      '<div class="field"><label class="field-label">所属团队</label><select class="select" id="p_team">' +
      '<option value="">未分组</option>' +
      (state.teams || []).map(t => '<option value="' + esc(t.id) + '"' + (curTeam === String(t.id) ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') +
      '</select><div class="hint">「我的工作」会按团队分组展示该项目的待办任务与下一步行动；可在「我的工作 → 管理团队与项目归属」或项目页「团队与项目组」新增。</div></div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">所属项目组</label><select class="select" id="p_group">' + groupOptions(curTeam, curGroup) + '</select>' +
      '<div class="hint">选择团队后列出该团队的项目组；组内项目参与串行 / 并行排期。</div></div>' +
      '<div class="field"><label class="field-label">排期顺序</label><input class="input" type="number" min="1" id="p_sched_order" placeholder="自动排到最后" value="' + esc(num(p.schedule_order) > 0 ? p.schedule_order : '') + '">' +
      '<div class="hint">数字越小越先运行；留空自动排到组内末尾。</div></div>' +
      '</div>' +
      '<div class="set-row" id="p_sched_row"><div class="set-label">参与项目排期<small>关闭后「按排期运行」会跳过该项目</small></div>' +
      '<div class="set-ctrl"><label class="switch"><input type="checkbox" id="p_sched_enabled"' + ((p.schedule_enabled === undefined || p.schedule_enabled === '' || String(p.schedule_enabled) !== '0') ? ' checked' : '') + '>' +
      '<span class="switch-slider"></span></label></div></div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">优先级</label><select class="select" id="p_priority">' +
      ['P0', 'P1', 'P2'].map(x => '<option value="' + x + '"' + ((p.priority || 'P1') === x ? ' selected' : '') + '>' + x + '（' + (x === 'P0' ? '最高' : x === 'P1' ? '中' : '低') + '）</option>').join('') +
      '</select></div>' +
      '<div class="field"><label class="field-label">状态</label><select class="select" id="p_status">' +
      [['active', '进行中'], ['paused', '暂停'], ['archived', '已归档']].map(x => '<option value="' + x[0] + '"' + ((p.status || 'active') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') +
      '</select></div></div>' +
      '<div class="field"><label class="field-label">分类 / 标签</label>' +
      '<div class="row"><input class="input" id="p_category" placeholder="分类" value="' + esc(p.category || '') + '" style="flex:1">' +
      '<input class="input" id="p_tags" placeholder="标签，逗号分隔" value="' + esc(p.tags || '') + '" style="flex:1.4"></div></div>' +
      '<div class="field"><label class="field-label">当前目标</label><textarea class="textarea" id="p_goal" placeholder="这个项目当前要达成什么">' + esc(p.goal || '') + '</textarea></div>' +
      '<div class="field"><label class="field-label">下一步计划</label><textarea class="textarea" id="p_next" placeholder="接下来具体要做什么，会写进自动生成的提示词">' + esc(p.next_action || '') + '</textarea>' +
      '<div class="hint">这个字段会被拼进提示词，帮助 AI 理解上次做到哪里。派发执行后也可以把结果一键写回这里。</div></div>' +
      '<div class="set-row"><div class="set-label">参与自动扫描<small>关闭后定时扫描会跳过该项目</small></div>' +
      '<div class="set-ctrl"><label class="switch"><input type="checkbox" id="p_scan"' + ((p.scan_enabled === undefined || String(p.scan_enabled) === '1') ? ' checked' : '') + '>' +
      '<span class="switch-slider"></span></label></div></div>' +
      '<div class="modal-foot"><button class="btn" id="mCancel">取消</button>' +
      '<button class="btn btn-primary" id="mSave">' + icon('save', 15) + (isEdit ? ' 保存' : ' 创建并扫描') + '</button></div>' +
      '</div></div>';
    $('#modalHost').innerHTML = html;

    const close = () => { $('#modalHost').innerHTML = ''; };
    const syncGroupField = () => {
      const teamSel = $('#p_team'), grpSel = $('#p_group');
      if (!teamSel || !grpSel) return;
      grpSel.innerHTML = groupOptions(teamSel.value, grpSel.value);
      const row = $('#p_sched_row');
      if (row) row.classList.toggle('hide', !grpSel.value);
    };
    const teamSel = $('#p_team');
    if (teamSel) teamSel.onchange = () => { const gs = $('#p_group'); if (gs) gs.value = ''; syncGroupField(); };
    const grpSel = $('#p_group');
    if (grpSel) grpSel.onchange = () => { const row = $('#p_sched_row'); if (row) row.classList.toggle('hide', !grpSel.value); };
    syncGroupField();
    $('#mClose').onclick = close;
    $('#mCancel').onclick = close;
    $('#scrim').onclick = (e) => { if (e.target.id === 'scrim') close(); };
    $('#p_validate').onclick = async () => {
      const v = $('#p_path').value.trim();
      if (!v) return;
      try {
        const r = await api('/api/projects/validate-path', { method: 'POST', body: { path: v } });
        $('#p_pathHint').innerHTML = '<span style="color:' + (r.valid ? 'var(--ok)' : 'var(--danger)') + '">' + esc(r.message) + '</span>' +
          (r.valid && r.path !== v ? '<br>规范化路径：<span class="mono">' + esc(r.path) + '</span>' : '');
      } catch (e) { $('#p_pathHint').textContent = '校验失败：' + e.message; }
    };
    $('#mSave').onclick = async () => {
      const body = {
        name: $('#p_name').value.trim(),
        folder_path: $('#p_path').value.trim(),
        repo_url: $('#p_repo').value.trim(),
        team_id: $('#p_team') ? $('#p_team').value : '',
        group_id: $('#p_group') ? $('#p_group').value : '',
        schedule_enabled: $('#p_sched_enabled') && $('#p_sched_enabled').checked ? 1 : 0,
        priority: $('#p_priority').value,
        status: $('#p_status').value,
        category: $('#p_category').value.trim(),
        tags: $('#p_tags').value.trim(),
        goal: $('#p_goal').value.trim(),
        next_action: $('#p_next').value.trim(),
        scan_enabled: $('#p_scan').checked ? 1 : 0
      };
      const orderRaw = $('#p_sched_order') ? String($('#p_sched_order').value).trim() : '';
      if (orderRaw !== '') body.schedule_order = Math.max(0, num(orderRaw));
      if (!body.name) return toast('请填写项目名称', 'err');
      if (!body.folder_path) return toast('请填写文件夹路径', 'err');
      try {
        let saved;
        if (isEdit) saved = await api('/api/projects/' + p.id, { method: 'PUT', body });
        else saved = await api('/api/projects', { method: 'POST', body });
        close();
        toast(isEdit ? '已保存' : '项目已创建', 'ok');
        if (!isEdit && saved && saved.id) {
          try {
            await api('/api/projects/' + saved.id + '/scan', { method: 'POST' });
            toast('首次扫描完成', 'ok');
          } catch (e) { toast('创建成功，但扫描失败：' + e.message, 'err'); }
        }
        refreshAll();
      } catch (e) { toast('保存失败：' + e.message, 'err'); }
    };
  }

  // ---------------- 弹窗：任务编辑 ----------------
  function openTaskModal(task, presetProjectId) {
    const isEdit = !!task;
    const t = task || { project_id: presetProjectId || '' };
    const curStatus = isEdit ? effectiveTaskStatus(t) : (t.status || 'todo');
    const html = '<div class="scrim" id="scrim"><div class="modal">' +
      '<div class="modal-head"><span class="modal-title">' + (isEdit ? '编辑任务' : '新建任务') + '</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="mClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="field"><label class="field-label">任务标题 *</label><input class="input" id="t_title" placeholder="要做什么" value="' + esc(t.title || '') + '"></div>' +
      '<div class="field"><label class="field-label">所属项目 *</label><select class="select" id="t_project">' +
      projectSelectOptions(state.projects || [], t.project_id || '') +
      '</select></div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">类型</label><select class="select" id="t_type">' +
      [['requirement', '需求'], ['bug', '缺陷'], ['refactor', '重构'], ['research', '调研'], ['other', '其他']]
        .map(x => '<option value="' + x[0] + '"' + ((t.type || 'requirement') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') +
      '</select></div>' +
      '<div class="field"><label class="field-label">优先级</label><select class="select" id="t_priority">' +
      ['P0', 'P1', 'P2'].map(x => '<option value="' + x + '"' + ((t.priority || 'P1') === x ? ' selected' : '') + '>' + x + '</option>').join('') +
      '</select></div></div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">状态</label><select class="select" id="t_status">' +
      [['todo', '待办'], ['doing', '进行中'], ['done', '已完成'], ['blocked', '阻塞'], ['archived', '已归档']]
        .map(x => '<option value="' + x[0] + '"' + (curStatus === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') +
      '</select></div>' +
      '<div class="field"><label class="field-label">到期日</label><input class="input" type="date" id="t_due" value="' + esc(t.due || '') + '"></div>' +
      '</div>' +
      '<div class="field"><label class="field-label">计划开始日（用于甘特图时间轴）</label><input class="input" type="date" id="t_start" value="' + esc(t.start_date || '') + '"></div>' +
      '<div class="field"><label class="field-label">目标描述</label><textarea class="textarea" id="t_goal" placeholder="这个任务要达成什么">' + esc(t.goal || '') + '</textarea></div>' +
      '<div class="field"><label class="field-label">验收标准</label><textarea class="textarea" id="t_acc" placeholder="怎样算做完，逐条列出">' + esc(t.acceptance || '') + '</textarea>' +
      '<div class="hint">验收标准会进入提示词，AI 完成后需逐条对照自检。</div></div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">建议模型（远期用）</label><input class="input" id="t_model" placeholder="留空" value="' + esc(t.model_hint || '') + '"></div>' +
      '<div class="field"><label class="field-label">复杂度 1-5（远期用）</label><input class="input" type="number" min="0" max="5" id="t_cx" value="' + esc(t.complexity || 0) + '"></div>' +
      '</div>' +
      '<div class="modal-foot">' + (isEdit ? '<button class="btn btn-danger" id="mDel">' + icon('trash', 15) + ' 删除</button><span class="spacer"></span>' : '<span class="spacer"></span>') +
      '<button class="btn" id="mCancel">取消</button>' +
      '<button class="btn btn-primary" id="mSave">' + icon('save', 15) + ' 保存</button></div>' +
      '</div></div>';
    $('#modalHost').innerHTML = html;

    const close = () => { $('#modalHost').innerHTML = ''; };
    $('#mClose').onclick = close;
    $('#mCancel').onclick = close;
    $('#scrim').onclick = (e) => { if (e.target.id === 'scrim') close(); };
    if (isEdit) {
      $('#mDel').onclick = async () => {
        if (!confirm('确定删除任务「' + t.title + '」？此操作不可撤销。')) return;
        try { await api('/api/tasks/' + t.id, { method: 'DELETE' }); close(); toast('已删除', 'ok'); refreshAll(); }
        catch (e) { toast('删除失败：' + e.message, 'err'); }
      };
    }
    $('#mSave').onclick = async () => {
      const body = {
        title: $('#t_title').value.trim(),
        project_id: $('#t_project').value,
        type: $('#t_type').value,
        priority: $('#t_priority').value,
        status: $('#t_status').value,
        due: $('#t_due').value,
        start_date: $('#t_start').value,
        goal: $('#t_goal').value.trim(),
        acceptance: $('#t_acc').value.trim(),
        model_hint: $('#t_model').value.trim(),
        complexity: num($('#t_cx').value)
      };
      if (!body.title) return toast('请填写任务标题', 'err');
      if (!body.project_id) return toast('请选择所属项目', 'err');
      try {
        if (isEdit) await api('/api/tasks/' + t.id, { method: 'PUT', body });
        else await api('/api/tasks', { method: 'POST', body });
        close(); toast(isEdit ? '已保存' : '任务已创建', 'ok'); refreshAll();
      } catch (e) { toast('保存失败：' + e.message, 'err'); }
    };
  }

  // ---------------- 抽屉：任务执行面板 ----------------
  async function openTaskDrawer(taskId) {
    stopDshStatusPolling();
    const t = (state.tasks || []).find(x => x.id === taskId) ||
      ((await api('/api/tasks').catch(() => [])) || []).find(x => x.id === taskId);
    if (!t) return toast('任务不存在', 'err');
    const proj = (state.projects || []).find(p => p.id === t.project_id) || {};
    state.detail = t;
    state.promptState = { style: 'continue', prompt: '', result: null };
    // DSH 抽屉内走「原窗口任务」；独立桌面 / 命令行版继续使用原有派发通道（manual / cli / api）。
    const inDsh = dshBridgeNested();
    const defaultHarnessId = configuredDefaultHarness();
    const defaultHarnessName = harnessDisplayName(defaultHarnessId);

    const html = '<div class="scrim" id="dscrim" style="justify-content:flex-end;padding:0">' +
      '<div class="drawer" id="drawer">' +
      '<div class="modal-head"><span class="modal-title">' + esc(t.title) + '</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="dClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="row-wrap mb12">' +
      '<span class="pill pill-' + (t.priority === 'P0' ? 'p0' : t.priority === 'P1' ? 'p1' : 'p2') + '">' + esc(t.priority || 'P2') + '</span>' +
      '<span class="pill">' + esc(proj.name || '未关联项目') + '</span>' +
      '<span class="pill pill-info">' + esc(statusLabel(t.status)) + '</span>' +
      (t.due ? '<span class="pill">' + esc(t.due) + '</span>' : '') +
      '</div>' +
      (t.goal ? '<div class="field"><label class="field-label">目标</label><div class="muted" style="line-height:1.6">' + esc(t.goal) + '</div></div>' : '') +
      (t.acceptance ? '<div class="field"><label class="field-label">验收标准</label><div class="muted" style="line-height:1.6;white-space:pre-wrap">' + esc(t.acceptance) + '</div></div>' : '') +

      '<div class="card-head mt16">' + icon('wand', 17) + '<span class="card-title">提示词</span><span class="spacer"></span>' +
      '<div class="seg" id="styleSeg">' +
      [['continue', '续作型'], ['implement', '实现型'], ['review', '巡检型']]
        .map(x => '<button data-style="' + x[0] + '"' + (x[0] === 'continue' ? ' class="active"' : '') + '>' + x[1] + '</button>').join('') +
      '</div></div>' +
      '<textarea class="prompt-box" id="promptBox" readonly>正在生成…</textarea>' +
      '<div class="row mt8" style="flex-wrap:wrap">' +
      '<button class="btn btn-sm" id="btnCopyPrompt">' + icon('copy', 15) + ' 复制提示词</button>' +
      (inDsh
        ? '<span class="pill pill-accent" title="在 DSH 原窗口里执行，不在 Projennial 内直接运行">' + icon('chip', 15) + ' DSH 任务窗口</span>' +
          '<button class="btn btn-primary btn-sm" id="btnDispatch">' + icon('play', 15) + (defaultHarnessId && defaultHarnessId !== 'dsh' ? ' 用 ' + esc(defaultHarnessName) + ' 执行' : ' 在 DSH 中执行') + '</button>'
        : (defaultHarnessId
            ? '<span class="pill pill-accent" id="defaultHarnessPill" title="默认 Harness 工具">' + icon('chip', 15) + ' 默认 · ' + esc(defaultHarnessName) + '</span>'
            : '<select class="select" id="chSelect" style="width:auto;font-size:14px">' + chanOpts((state.settings || {}).dispatch_channel || 'manual') + '</select>') +
          '<button class="btn btn-primary btn-sm" id="btnDispatch">' + icon('play', 15) + (defaultHarnessId ? ' 用 ' + esc(defaultHarnessName) + ' 执行' : ' 执行') + '</button>') +
      '<button class="btn btn-sm" id="btnHarnessMenu" type="button" data-harness-menu="1" aria-label="选择其他已连接的 Harness 工具" title="选择其他已连接的 Harness 工具" style="padding-left:9px;padding-right:9px">▾</button>' +
      '</div>' +
      '<div id="harnessMenu" style="display:none;margin-top:8px;border:1px solid var(--stroke);border-radius:10px;padding:6px;background:var(--surface-2)"></div>' +
      (inDsh
        ? '<div class="hint mt8">' + (defaultHarnessId && defaultHarnessId !== 'dsh' ? '默认使用「' + esc(defaultHarnessName) + '」执行；' : '') + '「执行」会在本项目对应的 DSH 工作区中新建/唤醒任务窗口并发送提示词；Projennial 只记录和展示状态，不在插件内直接执行。点旁边的小三角可临时改用其他已连接的 Harness 工具。</div>'
        : '<div class="hint mt8">' + (defaultHarnessId
            ? '默认使用「' + esc(defaultHarnessName) + '」；点旁边的小三角可临时选择其他已连接的 Harness 工具执行。'
            : '「执行」会按所选通道真正派发。默认「仅生成提示词」不做任何外部调用；命令行与 API 通道需在设置中配置后才会真正执行。点旁边的小三角可直接选择已连接的 Harness 工具。') + '</div>') +

      '<div id="resultArea"></div>' +
      '<div id="dshTaskBlock"></div>' +

      (t.last_result ? '<div class="card-head mt16">' + icon('clock', 17) + '<span class="card-title">上次执行结果</span><span class="spacer"></span>' +
        '<button class="btn btn-sm" id="btnWriteBack">' + icon('save', 15) + ' 写回下一步计划</button></div>' +
        '<div class="result-box">' + esc(t.last_result) + '</div>' : '') +

      '<div class="row mt16" style="flex-wrap:wrap">' +
      '<button class="btn btn-sm" id="btnEditTask">' + icon('edit', 15) + ' 编辑任务</button>' +
      '<button class="btn btn-sm" id="btnMarkDone">' + icon('check', 15) + ' 标记完成</button>' +
      '<button class="btn btn-sm" id="btnMarkDoing">' + icon('play', 15) + ' 标记进行中</button>' +
      (t.status === 'archived'
        ? '<button class="btn btn-sm" id="btnRestoreTask">' + icon('refresh', 15) + ' 恢复到待办</button>'
        : '<button class="btn btn-sm" id="btnArchiveTask">' + icon('archive', 15) + ' 归档</button>') +
      '</div>' +
      '</div></div>';
    $('#drawerHost').innerHTML = html;

    const close = () => { stopDshStatusPolling(); state.activeHarnessRun = null; $('#drawerHost').innerHTML = ''; };
    $('#dClose').onclick = close;
    $('#dscrim').onclick = (e) => { if (e.target.id === 'dscrim') close(); };

    let forceDshPick = false;
    function dispatchLabel() {
      const id = configuredDefaultHarness();
      const nm = harnessDisplayName(id);
      if (inDsh && (!id || id === 'dsh')) return icon('play', 15) + ' 在 DSH 中执行';
      return icon('play', 15) + (id ? ' 用 ' + esc(nm) + ' 执行' : ' 执行');
    }
    /** 通过服务端派发：指定 harness 时以该工具执行；未指定时沿用通道下拉框 / 设置里的派发通道。 */
    async function serverDispatch(btn, harnessId) {
      const area = $('#resultArea');
      if (!btn || !area || btn.disabled) return;
      btn.disabled = true; btn.textContent = '执行中…';
      area.innerHTML = '<div class="card-head mt16">' + icon('play', 17) + '<span class="card-title">执行结果</span></div>' +
        '<div class="result-box">执行中，请稍候…</div>';
      try {
        const body = { style: state.promptState.style };
        if (harnessId) body.harness = harnessId;
        else {
          const sel = $('#chSelect');
          const channel = sel ? sel.value : ((state.settings || {}).dispatch_channel || 'manual');
          body.channel = channel;
        }
        const r = await api('/api/tasks/' + t.id + '/dispatch', { method: 'POST', body });
        state.promptState.result = r.result;
        // 派发接口会回传更新后的任务，同步会话 ID 以便本次抽屉内直接可见
        if (r.task && r.task.session_id) t.session_id = r.task.session_id;
        const okk = r.result && r.result.ok;
        area.innerHTML = '<div class="card-head mt16">' + icon(okk ? 'check' : 'alert', 17) +
          '<span class="card-title">执行结果</span><span class="spacer"></span>' +
          '<span class="pill ' + (okk ? 'pill-ok' : 'pill-danger') + '">' + (okk ? '成功' : '失败') + '</span>' +
          (r.result.harness ? '<span class="pill pill-accent">' + esc(r.result.harnessName || r.result.harness) + '</span>' : '') +
          '<span class="pill">' + esc(r.result.channel) + ' · ' + Math.round((r.result.durationMs || 0) / 1000) + 's</span>' +
          (r.result.sessionId ? '<span class="pill pill-accent">会话 ' + esc(r.result.sessionId) + '</span>' : '') +
          '</div>' +
          '<div class="result-box">' + esc(okk ? (r.result.output || '（无输出）') : (r.result.error || '未知错误')) + '</div>' +
          (okk ? '<div class="row mt8"><button class="btn btn-sm" id="btnWriteBack2">' + icon('save', 15) + ' 把结果写回下一步计划</button></div>' : '');
        toast(okk ? '执行成功' : '执行失败', okk ? 'ok' : 'err');
        const wb2 = $('#btnWriteBack2');
        if (wb2) wb2.onclick = () => writeBack(r.result);
        refreshAll();
      } catch (e) {
        area.innerHTML = '<div class="result-box" style="color:var(--danger)">派发失败：' + esc(e.message) + '</div>';
        toast('派发失败：' + e.message, 'err');
      } finally {
        btn.disabled = false; btn.innerHTML = dispatchLabel();
      }
    }
    /** 三角菜单中选中某个已连接 Harness 后，以该工具执行当前任务（不改变默认工具）。 */
    async function runWithHarness(hid) {
      const menu = $('#harnessMenu');
      if (menu) menu.style.display = 'none';
      const btn = $('#btnDispatch');
      if (!btn || btn.disabled) return;
      if (inDsh && hid === 'dsh') {
        forceDshPick = true;
        try { await btn.onclick(); } finally { forceDshPick = false; }
        return;
      }
      await serverDispatch(btn, hid);
    }
    state.activeHarnessRun = runWithHarness;

    const menuBtn = $('#btnHarnessMenu');
    if (menuBtn) menuBtn.onclick = async () => {
      const menu = $('#harnessMenu');
      if (!menu) return;
      if (menu.style.display !== 'none') { menu.style.display = 'none'; return; }
      menu.style.display = 'block';
      menu.innerHTML = '<div class="hint">正在加载已连接的 Harness 工具…</div>';
      await fetchHarnessInfo();
      const list = executableHarnesses();
      if (!list.length) {
        menu.innerHTML = '<div class="hint">暂无已连接的 Harness 工具。请先到「设置 → Harness 工具」查看或配置。</div>';
        return;
      }
      const defId = configuredDefaultHarness();
      menu.innerHTML = list.map(it => '<button type="button" class="btn btn-sm" data-harness-run="' + esc(it.id) + '" id="harnessRun_' + esc(it.id) + '" style="display:flex;width:100%;justify-content:space-between;margin:4px 0"><span>' + esc(it.name || it.id) + '</span><span class="muted">' + (it.id === defId ? '默认' : (it.plugin && (it.plugin.connected || it.plugin.connected === undefined) ? '年轮插件已连接' : '已连接')) + '</span></button>').join('');
    };

    async function loadPrompt(style) {
      state.promptState.style = style;
      $$('#styleSeg button').forEach(b => b.classList.toggle('active', b.dataset.style === style));
      // 先抓元素再 await：期间用户按 ESC 关掉抽屉，#drawerHost 会被清空，
      // 之后再 $() 取到的是 null，`null.value = …` 直接 TypeError ——
      // 而 catch 里那句会**再解引用一次**，异常从 catch 里抛出变成未处理拒绝。
      // 持有先前抓到的节点则始终安全：抽屉关掉后节点只是脱离文档，赋值无副作用。
      const box = $('#promptBox');
      if (!box) return;
      box.value = '正在生成…';
      try {
        const r = await api('/api/tasks/' + t.id + '/prompt', { method: 'POST', body: { style } });
        state.promptState.prompt = r.prompt;
        box.value = r.prompt;
      } catch (e) { box.value = '生成失败：' + e.message; }
    }
    loadPrompt('continue');

    $$('#styleSeg button').forEach(b => { b.onclick = () => loadPrompt(b.dataset.style); });

    $('#btnCopyPrompt').onclick = async () => {
      const txt = $('#promptBox').value;
      if (await copyText(txt)) {
        toast('已复制到剪贴板', 'ok');
      } else {
        $('#promptBox').focus();
        $('#promptBox').select();
        toast('复制失败，请手动选择提示词复制', 'err');
      }
    };

    function paintDshStatus(st) {
      const el = $('#dshSessionStatus');
      if (!el) return;
      if (!st || !st.ok) { el.innerHTML = '状态查询失败：' + esc((st && st.error) || '未知错误'); return; }
      if (!st.exists) { el.innerHTML = '<span class="pill pill-danger">未找到</span> DSH 中已没有这个会话（可能已被移除）'; return; }
      if (st.running) { el.innerHTML = '<span class="pill pill-ok">运行中</span> DSH 任务窗口正在执行…'; return; }
      if (st.blank) { el.innerHTML = '<span class="pill">已打开</span> 尚未开始执行'; return; }
      if (st.lastAgentError) { el.innerHTML = '<span class="pill pill-danger">出错</span> ' + esc(st.lastAgentError) + '（当前空闲）'; return; }
      if (st.promptError) { el.innerHTML = '<span class="pill pill-danger">提交出错</span> ' + esc(st.promptError); return; }
      el.innerHTML = '<span class="pill pill-info">空闲</span> 本轮执行已结束（状态来自 DSH 任务窗口）';
    }
    async function refreshDshStatus() {
      if (!t.session_id) return;
      try {
        const st = await dshBridgeRequest('pm:session-status', { sessionId: t.session_id }, 'pm:session-status-result', 4000);
        paintDshStatus(st);
      } catch (e) { paintDshStatus({ ok: false, error: e.message || String(e) }); }
    }
    function renderDshTaskBlock() {
      const host = $('#dshTaskBlock');
      if (!host) return;
      if (!t.session_id) { host.innerHTML = ''; return; }
      const nested = dshBridgeNested();
      host.innerHTML = '<div class="card-head mt16">' + icon('chip', 17) + '<span class="card-title">' + (nested ? 'DSH 任务窗口' : 'Harness 会话') + '</span><span class="spacer"></span>' +
        (nested ? '<button class="btn btn-sm" id="btnGoTask">' + icon('play', 15) + ' 切回任务窗口</button>' : '') +
        '<button class="btn btn-sm" id="btnCopySession">' + icon('copy', 15) + ' 复制会话 ID</button></div>' +
        '<div class="result-box">' + esc(t.session_id) + '</div>' +
        (nested ? '<div class="hint mt8" id="dshSessionStatus">正在查询 DSH 会话状态…</div>'
          : '<div class="hint mt8">这是 Harness 侧的会话 ID。需要接着上次继续时，把它作为 --resume 的参数即可。</div>');
      $('#btnCopySession').onclick = async () => {
        if (await copyText(String(t.session_id || ''))) toast('会话 ID 已复制到剪贴板', 'ok');
        else toast('复制失败，请手动选中文本复制', 'info');
      };
      if (!nested) return;
      $('#btnGoTask').onclick = async () => {
        try {
          const r = await dshBridgeRequest('pm:open-session', { sessionId: t.session_id }, 'pm:open-session-result', 5000);
          if (!r.ok) throw new Error(r.error || '切换失败');
          try { window.top.postMessage({ source: DSH_BRIDGE_SOURCE, type: 'pm:collapse-drawer' }, '*'); } catch (e) { }
        } catch (e) { toast('切换失败：' + e.message, 'err'); }
      };
      stopDshStatusPolling();
      refreshDshStatus();
      dshStatusTimer = setInterval(refreshDshStatus, 5000);
    }
    renderDshTaskBlock();

    $('#btnDispatch').onclick = async () => {
      const btn = $('#btnDispatch');
      if (btn.disabled) return;
      const area = $('#resultArea');

      if (!inDsh) {
        // 独立版（桌面 / 命令行 / 浏览器）：指定了默认 Harness 时以默认工具执行，否则按通道下拉框派发。
        await serverDispatch(btn, configuredDefaultHarness());
        return;
      }
      // DSH 抽屉内：若设置里配置了非 DSH 的默认 Harness，则走服务端派发；否则唤醒 DSH 任务窗口。
      const defId = configuredDefaultHarness();
      if (defId && defId !== 'dsh' && !forceDshPick) {
        await serverDispatch(btn, defId);
        return;
      }

      // DSH 抽屉内：只唤醒原 DSH 窗口中的任务，不在内嵌页里直接执行。
      btn.disabled = true; btn.textContent = '正在打开 DSH 任务窗口…';
      const promptBox = $('#promptBox');
      area.innerHTML = '<div class="card-head mt16">' + icon('play', 17) + '<span class="card-title">DSH 任务窗口</span></div>' +
        '<div class="result-box">正在定位工作区并打开任务…</div>';
      try {
        // 1) 只读：服务端给出提示词、项目目录和能定位到的 DSH 工作区（不派发、不执行）
        let target = await api('/api/tasks/' + t.id + '/dsh-target', {
          method: 'POST', body: { style: state.promptState.style }
        }).catch(() => null);
        // 桌面实例客户端模式：桌面服务没有注入 DSH workspaceResolver，dsh-target 会
        // 返回 available:false；提示词仍可用普通 prompt 接口拿，工作区交给 DSH 窗口侧
        // 按 folderPath 匹配 / 创建（client.js 的 wakeDshTask 支持 workspace:null）。
        if (!target || !target.available) {
          const pr = await api('/api/tasks/' + t.id + '/prompt', {
            method: 'POST', body: { style: state.promptState.style }
          });
          target = { available: true, prompt: (pr && pr.prompt) || '', folderPath: (proj && proj.folder_path) || '', workspace: null, error: '' };
        }
        if (target.error) throw new Error(target.error);
        state.promptState.prompt = target.prompt || state.promptState.prompt;
        if (promptBox) promptBox.value = state.promptState.prompt || '';
        // 2) 让 DSH 窗口在正确工作区创建/唤醒任务、切过去并提交提示词
        const res = await dshBridgeRequest('pm:wake-task', {
          taskId: t.id, title: t.title || '', prompt: target.prompt || '',
          folderPath: target.folderPath || (proj && proj.folder_path) || '',
          projectName: (proj && proj.name) || '', sessionId: t.session_id || '',
          workspace: target.workspace || null
        }, 'pm:wake-result', 60000);
        if (!res.ok) throw new Error(res.error || 'DSH 任务窗口没有接受这次执行');
        // 3) Projennial 只回写状态与关联的 DSH 会话，不在这里执行任务
        const patch = { session_id: res.sessionId, last_run_at: dshNowStr(), run_count: num(t.run_count) + 1 };
        if (t.status === 'todo') patch.status = 'doing';
        let fresh = null;
        try { fresh = await api('/api/tasks/' + t.id, { method: 'PUT', body: patch }); }
        catch (e) { throw new Error('DSH 任务窗口已启动（会话 ' + res.sessionId + '），但回写 Projennial 状态失败：' + e.message); }
        Object.assign(t, fresh || patch);
        const row = (state.tasks || []).find(x => x.id === t.id);
        if (row) Object.assign(row, t);
        const wsText = (res.workspaceTitle || 'DSH 工作区') + (res.workspacePath ? ' · ' + res.workspacePath : '');
        area.innerHTML = '<div class="card-head mt16">' + icon('check', 17) +
          '<span class="card-title">DSH 任务窗口</span><span class="spacer"></span>' +
          '<span class="pill pill-ok">已打开</span>' +
          (res.reusedSession ? '<span class="pill">唤醒已有任务</span>' : '') +
          (res.alreadyRunning ? '<span class="pill pill-info">运行中</span>' : '') + '</div>' +
        '<div class="result-box">' + esc(wsText + '\n会话 ' + res.sessionId + '\n任务已在原 DSH 窗口中运行；Projennial 只展示状态与结果。') + '</div>';
        renderDshTaskBlock();
        refreshAll();
        // 只收起本次任务执行的小浮窗，回到并停留在下层的「灵感捕捉」页；
        // 不要发 pm:collapse-drawer —— 那会把整个年轮浮窗一起关掉。
        close();
      } catch (e) {
        area.innerHTML = '<div class="result-box" style="color:var(--danger)">未启动：' + esc(e.message || String(e)) + '</div>';
        toast('执行失败：' + (e.message || String(e)), 'err');
      } finally {
        btn.disabled = false; btn.innerHTML = icon('play', 15) + ' 在 DSH 中执行';
      }
    };

    // 后台刷新已连接 Harness 列表，用于按钮文案和三角菜单（不阻塞抽屉打开）
    fetchHarnessInfo().then(() => {
      if (state.detail !== t) return;
      const b = $('#btnDispatch');
      if (b && !b.disabled) b.innerHTML = dispatchLabel();
      const id = configuredDefaultHarness();
      const pill = $('#defaultHarnessPill');
      if (pill && id) pill.innerHTML = icon('chip', 15) + ' 默认 · ' + esc(harnessDisplayName(id));
    }).catch(() => { });

    async function writeBack(result) {
      if (!proj.id) return toast('任务未关联项目', 'err');
      const text = String((result && (result.output || result.error)) || '').slice(0, 800);
      const next = '【' + todayStr() + ' 执行结果】' + text.replace(/\s+/g, ' ').slice(0, 400);
      try {
        await api('/api/projects/' + proj.id, { method: 'PUT', body: { next_action: next } });
        toast('已写回项目的下一步计划', 'ok');
        refreshAll();
      } catch (e) { toast('写回失败：' + e.message, 'err'); }
    }
    const wb = $('#btnWriteBack');
    if (wb) wb.onclick = () => writeBack({ output: t.last_result });

    $('#btnEditTask').onclick = () => { close(); openTaskModal(t); };
    $('#btnMarkDone').onclick = async () => {
      try { await api('/api/tasks/' + t.id, { method: 'PUT', body: { status: 'done' } }); toast('已标记完成', 'ok'); close(); refreshAll(); }
      catch (e) { toast(e.message, 'err'); }
    };
    $('#btnMarkDoing').onclick = async () => {
      try { await api('/api/tasks/' + t.id, { method: 'PUT', body: { status: 'doing' } }); toast('已标记进行中', 'ok'); close(); refreshAll(); }
      catch (e) { toast(e.message, 'err'); }
    };
    const btnArchiveTask = $('#btnArchiveTask');
    if (btnArchiveTask) btnArchiveTask.onclick = async () => {
      try { await api('/api/tasks/' + t.id, { method: 'PUT', body: { status: 'archived' } }); toast('已归档，可在「灵感」页查看归档', 'ok'); close(); refreshAll(); }
      catch (e) { toast('归档失败：' + e.message, 'err'); }
    };
    const btnRestoreTask = $('#btnRestoreTask');
    if (btnRestoreTask) btnRestoreTask.onclick = async () => {
      try { await api('/api/tasks/' + t.id, { method: 'PUT', body: { status: 'todo' } }); toast('已恢复到待办', 'ok'); close(); refreshAll(); }
      catch (e) { toast('恢复失败：' + e.message, 'err'); }
    };
  }

  // ---------------- 渲染：协作（M13）----------------
  // 数据全部来自 /api/peer/*；renderPeer() 是本视图唯一调度点，renderPeerXxx 只读
  // state.peer 拼字符串，互不调用。所有对端内容（名称/标题/摘要/提示词/错误）一律 esc。
  const PEER_TABS = [
    { key: 'overview', label: '概览', icon: 'grid' },
    { key: 'inbox', label: '收件箱', icon: 'list' },
    { key: 'handoff', label: '交接', icon: 'upload' },
    { key: 'board', label: '目标板', icon: 'target' },
    { key: 'settings', label: '设置', icon: 'gauge' }
  ];
  const PEER_KIND_LABEL = {
    note: '消息',
    'handoff.request': '交接请求',
    'handoff.result': '交接回执',
    'peer.revoke': '解除配对'
  };
  const PEER_KIND_PILL = {
    note: 'pill-info',
    'handoff.request': 'pill-accent',
    'handoff.result': 'pill-ok',
    'peer.revoke': 'pill-danger'
  };
  const PEER_KIND_OPTIONS = [
    ['', '全部类型'],
    ['note', '消息'],
    ['handoff.request', '交接请求'],
    ['handoff.result', '交接回执'],
    ['peer.revoke', '解除配对']
  ];

  function peerKindLabel(k) { return PEER_KIND_LABEL[k] || k || '事件'; }
  function peerKindPill(k) { return 'pill ' + (PEER_KIND_PILL[k] || ''); }
  function peerStatus() { return state.peer.status || null; }
  function peerToInt(v) { return num(v); }

  /** 取 data-* 属性：真实 DOM 走 getAttribute，仿真 DOM（web-smoke）可能只给 dataset */
  function peerData(el, attr, camel) {
    if (!el) return '';
    let v = '';
    try { if (el.getAttribute) v = el.getAttribute(attr) || ''; } catch (e) { v = ''; }
    if (!v && el.dataset) v = el.dataset[camel] || '';
    return v ? String(v) : '';
  }

  function peerNameOf(nodeId) {
    const st = peerStatus();
    const peers = (st && st.peers) || [];
    const hit = peers.find(x => x && x.nodeId === nodeId);
    if (hit) return hit.name || hit.nodeId || '';
    return nodeId || '';
  }

  /** 未读数：优先用 inbox.unread（点击详情会本地递减），否则用 status.peers[].unread 汇总 */
  function peerUnreadCount() {
    const p = state.peer;
    if (p.inbox && p.inbox.unread !== undefined && p.inbox.unread !== null) return peerToInt(p.inbox.unread);
    const st = p.status;
    let n = 0;
    ((st && st.peers) || []).forEach(x => { n += peerToInt(x && x.unread); });
    return n;
  }

  function updatePeerBadges(n) {
    const count = peerToInt(n);
    const text = count > 99 ? '99+' : String(count);
    ['peerNavBadge', 'peerTabBadge'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = count > 0 ? text : '';
      if (el.classList && typeof el.classList.toggle === 'function') el.classList.toggle('hide', count <= 0);
    });
  }

  function peerInputFocused() {
    const ae = document.activeElement;
    const tag = ae && ae.tagName ? String(ae.tagName).toUpperCase() : '';
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  function peerExpiryText(expiresAt, ttlMin) {
    if (!expiresAt) return ttlMin ? ('约 ' + ttlMin + ' 分钟内有效') : '';
    const t = new Date(String(expiresAt));
    if (isNaN(t)) return String(expiresAt);
    const min = Math.max(0, Math.round((t.getTime() - Date.now()) / 60000));
    return '约 ' + min + ' 分钟内有效';
  }

  function peerPairString(pair) {
    const st = peerStatus() || {};
    const first = (pair && pair.addresses && pair.addresses[0]) || '';
    const nodeId = (pair && pair.nodeId) || (st.node && st.node.nodeId) || '';
    const code = (pair && pair.code) || '';
    return 'PM-PAIR 1 ' + String(first) + ' ' + String(code) + ' ' + String(nodeId).slice(0, 8);
  }

  /** 静默拉取状态并更新徽标；失败不打扰任何视图 */
  async function pollPeerBadge() {
    try {
      const st = await api('/api/peer/status');
      if (!st) return;
      state.peer.status = st;
      updatePeerBadges(peerUnreadCount());
    } catch (e) { /* 静默失败：徽标不是核心功能 */ }
  }

  /** 10s 轮询：非协作视图只更新徽标；在概览/收件箱且无输入焦点、无在途刷新时顺带整页刷新 */
  function startPeerBadgePolling() {
    if (state.auth && state.auth.permissions && !can('peer', 'view')) return;
    pollPeerBadge();
    setInterval(async () => {
      try {
        if (state.auth && state.auth.permissions && !can('peer', 'view')) return;
        if (state.view === 'peer' && (state.peer.tab === 'overview' || state.peer.tab === 'inbox') &&
            !state.loading && !peerInputFocused()) {
          await refreshAll('peer');
          return;
        }
        await pollPeerBadge();
      } catch (e) { /* 静默 */ }
    }, 10000);
  }

  // ---------------- 渲染：协作视图骨架 ----------------

  function renderPeer() {
    const host = $('#view-peer');
    if (!host) return;
    const p = state.peer;
    const st = p.status;
    const tab = p.tab || 'overview';
    if (!st) { renderPeerError(p.error ? { message: p.error } : null); return; }

    const peers = st.peers || [];
    const online = peers.filter(x => x && x.online).length;
    const unread = peerUnreadCount();
    const listening = !!st.listening;
    let html = '<div class="page-head"><div>' +
      '<div class="page-title">协作</div>' +
      '<div class="page-sub">' + esc((st.node && st.node.name) || '本机') +
      ' · ' + (st.enabled ? ('在线 ' + online + '/' + peers.length + ' 台设备') : '未开启跨机协作') +
      (unread > 0 ? ' · 未读 ' + unread : '') + '</div></div>' +
      '<div class="head-actions"><span class="pill ' + (st.enabled ? 'pill-ok' : '') + '">' +
      (listening ? ('监听中 · 端口 ' + peerToInt(st.port)) : (st.enabled ? '未监听' : '已关闭')) +
      '</span></div></div>';

    html += '<div class="seg peer-tabs">' + PEER_TABS.map(t =>
      '<button class="' + (tab === t.key ? 'active' : '') + '" data-peer-tab="' + t.key + '">' + t.label + '</button>'
    ).join('') + '</div>';

    // 五个子页根节点始终存在（未激活的加 hide），内容只渲染当前子页
    html += '<div id="peerOverview" class="' + (tab === 'overview' ? '' : 'hide') + '">' +
      (tab === 'overview' ? renderPeerOverview() : '') + '</div>';
    html += '<div id="peerInbox" class="' + (tab === 'inbox' ? '' : 'hide') + '">' +
      (tab === 'inbox' ? renderPeerInbox() : '') + '</div>';
    html += '<div id="peerHandoff" class="' + (tab === 'handoff' ? '' : 'hide') + '">' +
      (tab === 'handoff' ? renderPeerHandoff() : '') + '</div>';
    html += '<div id="peerBoard" class="' + (tab === 'board' ? '' : 'hide') + '">' +
      (tab === 'board' ? renderPeerBoard() : '') + '</div>';
    html += '<div id="peerSettings" class="' + (tab === 'settings' ? '' : 'hide') + '">' +
      (tab === 'settings' ? renderPeerSettings() : '') + '</div>';

    renderInto(host, html);
    updatePeerBadges(unread);
  }

  /** 错误态：不白屏，说明原因 + 重试 */
  function renderPeerError(err) {
    const host = $('#view-peer');
    if (!host) return;
    const msg = err && err.message ? String(err.message) : '';
    let html = '<div class="page-head"><div><div class="page-title">协作</div>' +
      '<div class="page-sub">跨机协作 · 收件箱 · 交接 · 共享目标板（规划中）</div></div></div>';
    html += '<div class="glass card">' +
      '<div class="row" style="color:var(--danger)">' + icon('alert', 20) + '<b>协作视图未就绪</b></div>' +
      (msg ? '<div class="muted mt8">错误信息：' + esc(msg) + '</div>' : '') +
      '<div class="muted mt8">无法获取协作状态。常见原因：当前运行的是 dsh 内嵌副本，不支持跨机协作（请使用桌面版或 CLI 实例）；或后端 peer 模块尚未初始化。</div>' +
      '<div class="hint mt8">桌面版 / CLI 实例请确认已开启 peer（概览页点击开启，或检查 data/settings.csv 的 peer_enabled）。</div>' +
      '<div class="row mt8"><button class="btn btn-sm" data-peer-reload="1">' + icon('refresh', 15) + ' 重新加载</button></div>' +
      '</div>';
    renderInto(host, html);
    updatePeerBadges(0);
  }

  function peerNodeLine(st) {
    const node = (st && st.node) || {};
    return '<div class="peer-meta mt8">' +
      '<span>节点 <b class="mono">' + esc(node.nodeId || '-') + '</b></span>' +
      '<span>名称 <b>' + esc(node.name || '-') + '</b></span>' +
      '<span>平台 <b>' + esc(node.platform || '-') + '</b></span>' +
      '<span>登记实例 <b>' + (st && st.registerInstance === false ? '否' : '是') + '</b></span>' +
      '</div>';
  }

  // ---------------- 子页：概览 ----------------

  function renderPeerOverview() {
    const st = peerStatus();
    if (!st) return '<div class="glass card">协作状态加载中…</div>';
    const peers = st.peers || [];
    let html = '';

    if (!st.enabled) {
      const guard = st.registerInstance === false || st.reason === 'embedded-instance';
      if (guard) {
        html += '<div class="glass peer-card" id="peerGuardCard">' +
          '<div class="set-title">' + icon('alert', 17) + '内嵌副本不支持跨机协作</div>' +
          '<div class="muted mt8">当前运行的是 dsh 内嵌副本（registerInstance=false），不支持跨机协作。请用桌面版或 CLI 实例开启该功能。</div>' +
          peerNodeLine(st) +
          '</div>';
      } else {
        html += '<div class="glass peer-card mb16">' +
          '<div class="set-title">' + icon('bolt', 17) + '开启跨机协作</div>' +
          '<div class="set-desc">在本机启动 Peer 监听端口，与同一局域网内的另一台机器配对后，即可互相投递消息与交接任务。默认关闭，需显式开启。</div>' +
          '<div class="row-wrap"><button class="btn btn-primary btn-sm" id="btnPeerEnable">' + icon('play', 15) + ' 开启跨机协作</button>' +
          '<span class="hint" style="margin-top:0">开启后可生成 6 位配对码</span></div>' +
          peerNodeLine(st) +
          '</div>';
      }
      return html;
    }

    // 本机身份卡
    html += '<div class="glass peer-card">' +
      '<div class="set-title">' + icon('chip', 17) + '本机身份</div>' +
      '<div class="peer-meta">' +
      '<span>名称 <b>' + esc((st.node && st.node.name) || '-') + '</b></span>' +
      '<span>节点 <b class="mono">' + esc((st.node && st.node.nodeId) || '-') + '</b></span>' +
      '<span>平台 <b>' + esc((st.node && st.node.platform) || '-') + '</b></span>' +
      '<span>端口 <b class="mono">' + (peerToInt(st.port) || '-') + '</b></span>' +
      '<span>在线设备 <b>' + peers.filter(x => x && x.online).length + '/' + peers.length + '</b></span>' +
      '</div>' +
      '<div class="hint">配对时请与对端核对设备指纹，双方一致后再投递任务。</div>' +
      '</div>';

    // 配对 / 加入配对
    html += '<div class="peer-grid mt16">' + renderPeerPairCard(st) + renderPeerJoinCard() + '</div>';

    // 已配对设备
    html += '<div class="mt16"><div class="field-label">已配对设备</div>' +
      '<div class="peer-grid mt8" id="peerPeerList">';
    if (peers.length) {
      html += peers.map(renderPeerPeerCard).join('');
    } else {
      html += '<div class="glass peer-card peer-span">' + emptyState('还没有已配对的设备。先生成配对码让对方加入，或把对方的配对串粘贴到「加入配对」。') + '</div>';
    }
    html += '</div></div>';
    return html;
  }

  function renderPeerPairCard(st) {
    const pair = state.peer.pair;
    const active = pair || (st && st.pairingActive);
    let html = '<div class="glass peer-card' + (pair ? ' peer-span' : '') + '">' +
      '<div class="set-title">' + icon('plus', 17) + '发起配对</div>';
    if (!active) {
      html += '<div class="set-desc">点击生成 6 位配对码（默认 5 分钟有效），然后把地址与配对码告诉另一台机器。</div>' +
        '<button class="btn btn-sm" id="btnPeerPairStart">' + icon('bolt', 15) + ' 生成配对码</button>' +
        '<div class="hint">配对码是临时凭证，过期自动失效；配对完成后双方会保存设备指纹。</div>';
      return html + '</div>';
    }
    if (pair && pair.code) {
      const addresses = (pair.addresses || []).join('、') || (pair.port ? ('端口 ' + pair.port) : '未探测到局域网地址');
      const ps = peerPairString(pair);
      html += '<div class="peer-pair">' +
        '<div class="peer-code" id="peerPairCode">' + esc(pair.code) + '</div>' +
        '<div class="muted">' + esc(peerExpiryText(pair.expiresAt, pair.ttlMin)) + '</div>' +
        '<div class="peer-addr">地址：' + esc(addresses) + '</div>' +
        '</div>' +
        '<div class="field mt8"><label class="field-label">配对串（可整段发给对端）</label>' +
        '<div class="row"><input class="input mono" id="peerPairString" readonly value="' + esc(ps) + '">' +
        '<button class="btn btn-sm" id="btnPeerCopyPair" data-peer-copy-pair="1">' + icon('copy', 15) + ' 复制</button></div></div>' +
        '<div class="hint">对端在「加入配对」里粘贴此串，或手动输入上面的地址与配对码。</div>';
    } else {
      html += '<div class="set-desc">配对已在进行中（配对码只在生成时显示）。若已过期，先取消再重新生成。</div>';
    }
    html += '<div class="peer-actions"><button class="btn btn-sm btn-danger" data-peer-pair-cancel="1">' + icon('close', 14) + ' 取消配对</button></div>';
    return html + '</div>';
  }

  function renderPeerJoinCard() {
    return '<div class="glass peer-card">' +
      '<div class="set-title">' + icon('download', 17) + '加入配对</div>' +
      '<div class="set-desc">输入对方机器的地址与 6 位配对码；也可以直接粘贴对方生成的整段配对串。</div>' +
      '<div class="field"><label class="field-label">对方地址</label>' +
      '<input class="input mono" id="peerJoinAddress" placeholder="192.168.1.5:8788" autocomplete="off"></div>' +
      '<div class="field"><label class="field-label">6 位配对码</label>' +
      '<input class="input mono" id="peerJoinCode" placeholder="123456" inputmode="numeric" maxlength="6" autocomplete="off"></div>' +
      '<button class="btn btn-primary btn-sm" id="btnPeerJoin">' + icon('check', 15) + ' 加入配对</button>' +
      '<div class="hint">地址支持 http:// 前缀；配对串格式为 PM-PAIR 1 地址 配对码 节点短标识。</div>' +
      '</div>';
  }

  function renderPeerPeerCard(pr) {
    if (!pr || !pr.nodeId) return '';
    const online = !!pr.online;
    const urls = Array.isArray(pr.urls) ? pr.urls : [];
    return '<div class="glass peer-card" data-peer-id="' + esc(pr.nodeId) + '">' +
      '<div class="peer-top">' +
      '<span class="peer-dot ' + (online ? 'online' : 'offline') + '"></span>' +
      '<span class="peer-name">' + esc(pr.name || pr.nodeId) + '</span>' +
      '<span class="pill ' + (online ? 'pill-ok' : '') + '">' + (online ? '在线' : '离线') + '</span>' +
      '</div>' +
      '<div class="peer-meta">' +
      '<span class="mono">' + esc(pr.nodeId) + '</span>' +
      '<span>' + esc(pr.platform || '-') + '</span>' +
      '<span>协议 v' + (peerToInt(pr.protocol) || 1) + '</span>' +
      '<span>未读 <b>' + peerToInt(pr.unread) + '</b></span>' +
      '<span>排队 <b>' + peerToInt(pr.queued) + '</b></span>' +
      '</div>' +
      '<div class="peer-meta">' +
      '<span>指纹 <b class="mono">' + esc(String(pr.fingerprint || '').slice(0, 16) || '-') + '</b></span>' +
      '<span>最近同步 <b>' + esc(pr.lastOkAt ? relTime(pr.lastOkAt) : '尚未同步') + '</b></span>' +
      (urls.length ? '<span class="peer-addr">' + esc(urls[0]) + '</span>' : '') +
      '</div>' +
      (pr.lastError ? '<div class="peer-error">最近错误：' + esc(pr.lastError) + '</div>' : '') +
      '<div class="peer-actions">' +
      '<button class="btn btn-sm" data-peer-sync="' + esc(pr.nodeId) + '">' + icon('refresh', 14) + ' 立即同步</button>' +
      '<button class="btn btn-sm btn-danger" data-peer-revoke="' + esc(pr.nodeId) + '">' + icon('trash', 14) + ' 解除配对</button>' +
      '</div></div>';
  }

  // ---------------- 子页：收件箱 ----------------

  function peerInboxFiltered() {
    const inbox = state.peer.inbox;
    if (!inbox || !Array.isArray(inbox.messages)) return [];
    const kind = state.peer.inboxKind || '';
    const unreadOnly = state.peer.inboxFilter === 'unread';
    return inbox.messages.filter(m => {
      if (!m) return false;
      if (kind && m.kind !== kind) return false;
      if (unreadOnly && m.read) return false;
      return true;
    });
  }

  function renderPeerInbox() {
    const p = state.peer;
    const inbox = p.inbox;
    const all = (inbox && Array.isArray(inbox.messages)) ? inbox.messages : [];
    const list = peerInboxFiltered();
    const noMsg = !all.length;
    let html = '<div class="glass peer-card">' +
      '<div class="row-wrap peer-inbox-bar">' +
      '<div class="seg">' +
      '<button class="' + (p.inboxFilter === 'unread' ? '' : 'active') + '" data-peer-inbox-filter="all">全部</button>' +
      '<button class="' + (p.inboxFilter === 'unread' ? 'active' : '') + '" data-peer-inbox-filter="unread">未读</button>' +
      '</div>' +
      '<select class="select peer-inbox-kind" id="peerInboxKind">' +
      PEER_KIND_OPTIONS.map(o => '<option value="' + o[0] + '"' + (p.inboxKind === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') +
      '</select>' +
      '<span class="spacer"></span>' +
      '<button class="btn btn-sm" id="btnPeerInboxRefresh">' + icon('refresh', 15) + ' 刷新</button>' +
      '</div>' +
      '<div class="hint" id="peerInboxSummary">共 ' + all.length + ' 条 · 未读 ' + peerToInt(inbox && inbox.unread) + '</div>' +
      (p.inboxError ? '<div class="peer-error">收件箱数据加载失败：' + esc(p.inboxError) + '</div>' : '');
    html += '<div id="peerInboxList">' + list.map(renderPeerInboxItem).join('') + '</div>';
    html += '<div id="peerInboxEmpty" class="empty' + (list.length ? ' hide' : '') + '">' +
      '<svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9h18M8 14h8"/></svg>' +
      '<div class="empty-text">' + (noMsg
        ? '收件箱还是空的。到「交接」里给对端发送一份任务，或等待对方投递消息。'
        : '没有符合筛选条件的消息。') + '</div>' +
      '</div>';
    html += '</div>';
    return html;
  }

  function renderPeerInboxItem(m) {
    if (!m || !m.eventId) return '';
    const unread = !m.read;
    return '<div class="peer-msg' + (unread ? ' unread' : '') + '" data-peer-open="' + esc(m.eventId) + '">' +
      (unread ? '<span class="peer-unread-dot"></span>' : '') +
      '<div class="peer-msg-main">' +
      '<div class="peer-msg-top">' +
      '<span class="' + peerKindPill(m.kind) + ' peer-kind">' + esc(peerKindLabel(m.kind)) + '</span>' +
      '<span class="peer-msg-title">' + esc(m.title || '(无标题)') + '</span>' +
      '<span class="peer-msg-time">' + esc(relTime(m.ts) || m.ts || '') + '</span>' +
      '</div>' +
      '<div class="peer-msg-preview">' + esc(m.preview || '') + '</div>' +
      '<div class="peer-msg-meta">' +
      '<span>' + esc(m.peerName || peerNameOf(m.peer) || '未知设备') + '</span>' +
      (m.threadId ? '<span class="mono">' + esc(m.threadId) + '</span>' : '') +
      (m.replyTo ? '<span>回复 ' + esc(m.replyTo) + '</span>' : '') +
      '</div>' +
      '</div></div>';
  }

  // ---------------- 子页：交接（Compose）----------------

  function renderPeerHandoff() {
    const st = peerStatus();
    const peers = (st && st.peers) || [];
    const proj = state.peer.projects || [];
    const p = state.peer;
    let html = '<div class="glass peer-card">' +
      '<div class="set-title">' + icon('upload', 17) + '发起交接</div>' +
      '<div class="set-desc">把一份任务（标题 / 说明 / 验收 / 约束 / 交付物）投递给已配对的对端。<b>发送成功 = 已写入本机发件箱</b>，对端离线也会在恢复连接后自动补发。</div>';
    if (!peers.length) {
      html += '<div class="hint" style="color:var(--warn)">还没有已配对设备，请先到「概览」生成配对码完成配对。</div>';
    }
    html += '<div class="field"><label class="field-label">对端设备 *</label>' +
      '<select class="select" id="peerComposePeer"><option value="">未选择</option>' +
      peers.map(pr => '<option value="' + esc(pr.nodeId) + '">' + esc(pr.name || pr.nodeId) + (pr.online ? '（在线）' : '（离线，将补发）') + '</option>').join('') +
      '</select></div>' +
      '<div class="field"><label class="field-label">标题 *</label><input class="input" id="peerComposeTitle" placeholder="例如：Win 侧执行 npm run dist 并回执产物路径"></div>' +
      '<div class="field"><label class="field-label">一句话摘要</label><input class="input" id="peerComposeSummary" placeholder="可选；留空则自动从执行说明截取"></div>' +
      '<div class="field"><label class="field-label">执行说明 *</label><textarea class="textarea" id="peerComposeInstructions" placeholder="要做的事、上下文、注意事项（一段话或分点）"></textarea></div>' +
      '<div class="field-row">' +
      '<div class="field"><label class="field-label">验收标准（一行一条）</label><textarea class="textarea" id="peerComposeAcceptance" placeholder="例如：dist 目录生成安装包"></textarea></div>' +
      '<div class="field"><label class="field-label">约束（一行一条）</label><textarea class="textarea" id="peerComposeConstraints" placeholder="例如：不升级依赖、不 commit"></textarea></div>' +
      '</div>' +
      '<div class="field"><label class="field-label">交付物（一行一条）</label><textarea class="textarea" id="peerComposeDeliverables" placeholder="例如：安装包路径、构建日志摘要"></textarea></div>' +
      '<div class="field"><label class="field-label">关联项目（可选）</label>' +
      '<select class="select" id="peerComposeProject"><option value="">不关联项目</option>' +
      projectsFavoritesFirst(proj).map(pj => '<option value="' + esc(pj.uid || pj.id || '') + '">' + (isFavoriteProject(pj) ? '★ ' : '') + esc(pj.name || pj.id || '') + '</option>').join('') +
      '</select><div class="hint">关联只会带上项目名/标识，不会发送本机绝对路径。</div></div>' +
      '<label class="peer-auto"><input type="checkbox" id="peerComposeAutoDispatch" disabled> 自动派发（M15 上线，当前默认人工确认）</label>' +
      '<div class="row-wrap mt8">' +
      '<button class="btn btn-sm" id="btnPeerComposePreview">' + icon('code', 15) + ' 客户端预览 Markdown</button>' +
      '<button class="btn btn-primary btn-sm" id="btnPeerComposeSend">' + icon('upload', 15) + ' 发送交接</button>' +
      '</div>' +
      '<div class="hint">预览只在本机拼 Markdown，不产生任何网络请求。</div>' +
      '<div class="mt8"><div class="field-label">预览</div>' +
      '<div class="result-box" id="peerComposePreview" style="min-height:60px;max-height:260px">' +
      (p.composePreview ? esc(p.composePreview) : '点击「客户端预览 Markdown」生成预览。') +
      '</div></div>' +
      '</div>';
    return html;
  }


  // ---------------- 子页：目标板（M14 占位）----------------

  function renderPeerBoard() {
    return '<div class="glass peer-card">' +
      '<div class="set-title">' + icon('target', 17) + '共享目标板（M14 规划中）</div>' +
      '<div class="set-desc">目标板会把两端的目标、共享任务与提交证据放在同一张板上；当前版本先提供只读占位。</div>' +
      '<div class="peer-board-list">' +
      '<div class="peer-board-item"><b>Goal + mac/win 泳道</b><span>同一条 Goal 在两端各自推进，按设备分泳道展示进度。</span></div>' +
      '<div class="peer-board-item"><b>共享任务 owner/rev</b><span>任务的负责人与修订号跨机同步，避免两端重复领取。</span></div>' +
      '<div class="peer-board-item"><b>项目映射</b><span>两台机器上的同一项目自动映射为同一 Goal 上下文。</span></div>' +
      '<div class="peer-board-item"><b>提交 / 证据关联</b><span>交接回执里的 commit 与构建证据直接挂到目标卡上。</span></div>' +
      '</div>' +
      '<div class="hint mt8">规划说明见 docs/08-跨机协作方案.md（M14 交付后开放真实数据）。</div>' +
      '</div>';
  }

  // ---------------- 子页：设置 ----------------

  function peerMcpYaml(m, err) {
    if (!m) {
      return '# 无法获取 MCP 配置' + (err ? '：' + err : '') + '\n' +
        '# 请确认本机 Projennial · 年轮服务已启动，且 peer 模块已装配。\n' +
        '# 也可运行 node server/peer-cli.js config 查看本机路径。\n';
    }
    const q = (v) => "'" + String(v === undefined || v === null ? '' : v).replace(/'/g, "''") + "'";
    return 'insert:\n' +
      '  id: mcp-projectmonitor-peer\n' +
      "  name: '@deepseek-ai/dsh-mcp-client'\n" +
      '  config:\n' +
      '    serverName: projectmonitor\n' +
      '    transport: stdio\n' +
      '    command: ' + q(m.nodePath) + '\n' +
      '    args: [' + q(m.serverPath) + ']\n' +
      '    env:\n' +
      '      PM_INSTANCE_FILE: ' + q(m.instanceFile) + '\n' +
      '    toolCallTimeoutMs: 30000\n';
  }

  function renderPeerSettings() {
    const st = peerStatus() || {};
    const s = state.peer.settings || state.settings || {};
    const val = (v, d) => (v === undefined || v === null || v === '' ? d : v);
    const m = state.peer.mcp;
    const err = state.peer.mcpError || '';
    const yaml = peerMcpYaml(m, err);
    state.peer.mcpYaml = yaml;

    let html = '<div class="glass peer-card">' +
      '<div class="set-title">' + icon('gauge', 17) + '协作参数</div>' +
      '<div class="set-desc">当前为只读展示，可在 data/settings.csv 中调整（服务重启后生效）。</div>' +
      '<div class="set-row"><div class="set-label">Peer 端口<small>本机 Peer 监听端口，0 表示自动分配</small></div><div class="set-ctrl mono">' + esc(val(s.peer_port, 8788)) + '</div></div>' +
      '<div class="set-row"><div class="set-label">同步间隔<small>与其他设备同步发件箱的周期</small></div><div class="set-ctrl mono">' + esc(val(s.peer_sync_interval_sec, 5)) + ' 秒</div></div>' +
      '<div class="set-row"><div class="set-label">配对码有效期<small>startPairing 生成的 6 位码 TTL</small></div><div class="set-ctrl mono">' + esc(val(s.peer_pair_ttl_min, 5)) + ' 分钟</div></div>' +
      '<div class="set-row"><div class="set-label">单事件上限<small>单条事件 payload 的字节上限</small></div><div class="set-ctrl mono">' + esc(val(s.peer_max_event_kb, 64)) + ' KB</div></div>' +
      '</div>';

    html += '<div class="glass peer-card mt16">' +
      '<div class="set-title">' + icon('chip', 17) + 'DSH MCP 接入配置</div>' +
      '<div class="set-desc">把下面的片段追加到 DSH 的 profile cordis.patch.yml，然后重启 DSH，即可在 DSH 里用 projectmonitor 的 MCP 工具收发消息与交接。</div>' +
      '<pre class="result-box mono" id="peerMcpConfig" style="margin-top:0;max-height:300px;overflow:auto">' + esc(yaml) + '</pre>' +
      '<div class="row-wrap mt8"><button class="btn btn-sm" id="btnPeerCopyMcp">' + icon('copy', 15) + ' 复制 YAML</button>' +
      '<span class="hint" style="margin-top:0">' + (m ? '已从 GET /api/peer/mcp-config 读取本机路径' : '未能读取 MCP 配置，以上为占位说明') + '</span></div>' +
      '<div class="hint">接入细节见 docs/09-DSH跨机协作接入.md。</div>' +
      '</div>';

    html += '<div class="glass peer-card mt16">' +
      '<div class="set-title">' + icon('alert', 17) + '安全边界</div>' +
      '<div class="set-desc">Peer 端口只暴露 /peer/v1/*，所有请求用 HMAC 签名并防重放；本机 /api/peer/* 仅接受回环请求；data/peer 已加入 .gitignore；配对密钥不会出现在导出备份中。</div>' +
      '<div class="peer-meta">' +
      '<span>登记实例 <b>' + (st.registerInstance === false ? '否（内嵌副本）' : '是') + '</b></span>' +
      '<span>配对状态 <b>' + (st.pairingActive ? '配对进行中' : '空闲') + '</b></span>' +
      '</div></div>';
    return html;
  }

  // ---------------- 详情弹窗 / 交接回复 ----------------

  function peerEventTitleOf(ev, inboxMsg) {
    const payload = (ev && ev.payload && typeof ev.payload === 'object') ? ev.payload : {};
    if (payload.title) return String(payload.title);
    if (inboxMsg && inboxMsg.title) return inboxMsg.title;
    if (payload.summary) return String(payload.summary).slice(0, 60);
    if (payload.text) return String(payload.text).slice(0, 80);
    return (ev && ev.id) || '事件详情';
  }

  async function openPeerMessage(eventId) {
    const id = String(eventId || '');
    if (!id) return;
    let readOk = false;
    try {
      await api('/api/peer/messages/' + encodeURIComponent(id) + '/read', { method: 'POST' });
      readOk = true;
    } catch (e) { /* 静默：旧后端没有 read 接口也不应阻断查看正文 */ }
    let d;
    try { d = await api('/api/peer/messages/' + encodeURIComponent(id)); }
    catch (e) { toast('打开消息失败：' + e.message, 'err'); return; }
    if (!d || !d.event) { toast('消息内容为空，无法打开', 'err'); return; }
    if (readOk) markPeerMessageRead(id);
    renderPeerDetail(d, id);
  }

  function markPeerMessageRead(eventId) {
    const inbox = state.peer.inbox;
    if (!inbox || !Array.isArray(inbox.messages)) { updatePeerBadges(peerUnreadCount()); return; }
    const m = inbox.messages.find(x => x && (x.eventId === eventId || x.id === eventId));
    if (!m || m.read) return;
    m.read = true;
    if (inbox.unread !== undefined && inbox.unread !== null) inbox.unread = Math.max(0, peerToInt(inbox.unread) - 1);
    updatePeerBadges(peerUnreadCount());
    if (state.view === 'peer' && state.peer.tab === 'inbox') renderPeer();
  }

  function renderPeerDetail(d, eventId) {
    const ev = d.event || {};
    const inboxMsg = ((state.peer.inbox && state.peer.inbox.messages) || []).find(x => x && (x.eventId === eventId || x.id === eventId));
    const payload = (ev.payload && typeof ev.payload === 'object') ? ev.payload : {};
    const kind = ev.kind || '';
    const title = peerEventTitleOf(ev, inboxMsg);
    const raw = (typeof d.promptMarkdown === 'string' && d.promptMarkdown)
      ? d.promptMarkdown
      : JSON.stringify(payload, null, 2);
    const outbound = d.direction === 'out';
    const canReply = kind === 'handoff.request' && !outbound;
    const fromName = outbound ? peerNameOf(ev.to) : peerNameOf(ev.from);
    state.peer.detailId = eventId;
    state.peer.detailPrompt = raw;

    let html = '<div class="scrim" id="scrim"><div class="modal modal-wide">' +
      '<div class="modal-head">' + icon(kind === 'handoff.request' ? 'upload' : 'list', 18) +
      '<span class="modal-title" id="peerDetailTitle">' + esc(peerKindLabel(kind) + ' · ' + title) + '</span></div>' +
      '<div class="peer-meta mono" id="peerDetailMeta">' +
      '<span>' + esc(outbound ? '已发出' : '已收到') + '</span>' +
      '<span>' + esc((outbound ? '→ ' : '') + (fromName || '未知对端')) + '</span>' +
      '<span>' + esc(ev.ts || (inboxMsg && inboxMsg.ts) || '') + '</span>' +
      (ev.thread_id ? '<span>线程 ' + esc(ev.thread_id) + '</span>' : '') +
      (ev.reply_to ? '<span>回复 ' + esc(ev.reply_to) + '</span>' : '') +
      '<span>' + (d.read ? '已读' : '未读') + '</span>' +
      '</div>' +
      '<div class="field-label mt16">' + (d.promptMarkdown ? '交接提示词' : '事件内容（JSON）') + '</div>' +
      '<pre class="result-box" id="peerDetailPrompt" style="max-height:44vh">' + esc(raw) + '</pre>' +
      '<div class="row mt8"><button class="btn btn-sm" id="btnPeerCopyPrompt">' + icon('copy', 15) + ' 复制内容</button></div>';
    if (canReply) {
      html += '<div class="glass card mt16" style="padding:14px">' +
        '<div class="field-label">回复交接回执（handoff.result）</div>' +
        '<div class="field-row">' +
        '<div class="field"><label class="field-label">结果状态</label><select class="select" id="peerReplyStatus">' +
        '<option value="done">done · 已完成</option><option value="blocked">blocked · 阻塞</option><option value="failed">failed · 失败</option>' +
        '</select></div>' +
        '<div class="field"><label class="field-label">提交（一行一个，可选）</label><input class="input mono" id="peerReplyCommits" placeholder="abc1234"></div>' +
        '</div>' +
        '<div class="field"><label class="field-label">摘要 *</label><textarea class="textarea" id="peerReplySummary" placeholder="做了什么、结果如何、证据在哪"></textarea></div>' +
        '<div class="field"><label class="field-label">阻塞项（一行一个，可选）</label><textarea class="textarea" id="peerReplyBlockers" style="min-height:60px"></textarea></div>' +
        '</div>';
    }
    html += '<div class="modal-foot">' +
      '<button class="btn" id="peerDetailClose">关闭</button>' +
      (canReply ? '<button class="btn btn-primary" id="btnPeerReplySubmit">' + icon('check', 15) + ' 提交回执</button>' : '') +
      '</div></div></div>';
    const host = $('#modalHost');
    if (host) host.innerHTML = html;
  }

  function closePeerDetail() {
    state.peer.detailId = '';
    state.peer.detailPrompt = '';
    const host = $('#modalHost');
    if (host) host.innerHTML = '';
  }

  // ---------------- 交接表单：客户端预览 / 提交 ----------------

  function peerFieldValue(id) {
    const el = document.getElementById(id);
    return el && el.value !== undefined && el.value !== null ? String(el.value).trim() : '';
  }

  function peerFieldLines(id) {
    return peerFieldValue(id).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  }

  function peerComposeValues() {
    return {
      peer: peerFieldValue('peerComposePeer'),
      projectUid: peerFieldValue('peerComposeProject'),
      title: peerFieldValue('peerComposeTitle'),
      summary: peerFieldValue('peerComposeSummary'),
      instructions: peerFieldValue('peerComposeInstructions'),
      acceptance: peerFieldLines('peerComposeAcceptance'),
      constraints: peerFieldLines('peerComposeConstraints'),
      deliverables: peerFieldLines('peerComposeDeliverables')
    };
  }

  /** 客户端 Markdown 预览：只含用户填写内容，绝不带本机绝对路径 */
  function buildPeerComposeMarkdown(v) {
    const peerName = peerNameOf(v.peer);
    let md = '# 交接：' + (v.title || '(未填写标题)') + '\n\n';
    md += '- 对端：' + (peerName || '(未选择)') + '\n';
    if (v.projectUid) {
      const pj = (state.peer.projects || []).find(x => x && (x.uid === v.projectUid || x.id === v.projectUid));
      if (pj) md += '- 项目：' + (pj.name || pj.id) + '\n';
    }
    if (v.summary) md += '\n## 摘要\n\n' + v.summary + '\n';
    md += '\n## 执行说明\n\n' + (v.instructions || '(未填写)') + '\n';
    const section = (title, arr) => {
      if (arr && arr.length) md += '\n## ' + title + '\n\n' + arr.map(s => '- ' + s).join('\n') + '\n';
    };
    section('验收标准', v.acceptance);
    section('约束', v.constraints);
    section('交付物', v.deliverables);
    md += '\n## 回执要求\n\n完成后请以 handoff.result 回复：status（done/blocked/failed）、摘要、提交号（如有）与证据位置。\n';
    return md;
  }

  async function copyPeerText(text, fallbackEl, okMsg) {
    const val = String(text === undefined || text === null ? '' : text);
    if (!val) { toast('没有可复制的内容', 'err'); return; }
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(val);
      toast(okMsg || '已复制', 'ok');
    } catch (e) {
      try { if (fallbackEl && fallbackEl.select) fallbackEl.select(); } catch (e2) { }
      toast('复制失败，请手动选中文本复制', 'info');
    }
  }

  // ---------------- 协作视图事件绑定（独立 document 委托，不动 bindEvents）----------------

  function bindPeerEvents() {
    document.addEventListener('click', async (e) => {
      const t = e.target || {};
      const el = (sel) => (t.closest ? t.closest(sel) : null);
      try {
        // 子页切换
        const tabBtn = el('[data-peer-tab]');
        if (tabBtn) {
          const key = peerData(tabBtn, 'data-peer-tab', 'peerTab');
          if (key && PEER_TABS.some(x => x.key === key)) {
            state.peer.tab = key;
            if (key !== 'handoff') state.peer.composePreview = '';
            renderPeer();
            await refreshAll('peer');
          }
          return;
        }
        // 收件箱筛选（客户端过滤，不发请求）
        const fil = el('[data-peer-inbox-filter]');
        if (fil) {
          state.peer.inboxFilter = peerData(fil, 'data-peer-inbox-filter', 'peerInboxFilter') === 'unread' ? 'unread' : 'all';
          renderPeer();
          return;
        }
        // 打开消息详情
        const open = el('[data-peer-open]');
        if (open) {
          openPeerMessage(peerData(open, 'data-peer-open', 'peerOpen'));
          return;
        }
        // 立即同步
        const sync = el('[data-peer-sync]');
        if (sync) {
          const nodeId = peerData(sync, 'data-peer-sync', 'peerSync');
          if (!nodeId) return;
          try {
            const r = await api('/api/peer/sync', { method: 'POST', body: { peer: nodeId } });
            toast('已触发同步' + (r && r.synced ? '（' + r.synced + '）' : ''), 'ok');
          } catch (err) { toast('同步失败：' + err.message, 'err'); }
          await refreshAll('peer');
          return;
        }
        // 解除配对
        const rev = el('[data-peer-revoke]');
        if (rev) {
          const nodeId = peerData(rev, 'data-peer-revoke', 'peerRevoke');
          if (!nodeId) return;
          confirmModal('解除配对', '确定解除与「<b>' + esc(peerNameOf(nodeId)) + '</b>」的配对吗？<br><br>解除后将不再接收该设备的消息，已收到的历史消息保留在本机。', async () => {
            try { await api('/api/peer/peers/' + encodeURIComponent(nodeId), { method: 'DELETE' }); toast('已解除配对', 'ok'); }
            catch (err) { toast('解除失败：' + err.message, 'err'); }
            refreshAll('peer');
          }, '解除配对');
          return;
        }
        // 开启协作
        if (el('#btnPeerEnable')) {
          const btn = el('#btnPeerEnable');
          if (btn) btn.disabled = true;
          try {
            const st = await api('/api/peer/enable', { method: 'POST', body: { enabled: true, port: 0 } });
            if (st) state.peer.status = st;
            toast('已开启跨机协作', 'ok');
            await refreshAll('peer');
          } catch (err) {
            toast('开启失败：' + err.message, 'err');
            if (btn) btn.disabled = false;
          }
          return;
        }
        // 生成配对码
        if (el('#btnPeerPairStart')) {
          const btn = el('#btnPeerPairStart');
          if (btn) btn.disabled = true;
          let ok = false;
          try {
            const data = await api('/api/peer/pair/start', { method: 'POST' });
            state.peer.pair = data || null;
            if (data && data.code) { toast('配对码已生成，' + (data.ttlMin || 5) + ' 分钟内有效', 'ok'); ok = true; }
            else toast('配对请求已发送，但后端未返回配对码', 'info');
          } catch (err) {
            toast('生成配对码失败：' + err.message, 'err');
            if (btn) btn.disabled = false;
          }
          renderPeer();
          if (ok) await refreshAll('peer');
          return;
        }
        // 复制配对串
        if (el('#btnPeerCopyPair')) {
          await copyPeerText(peerPairString(state.peer.pair), $('#peerPairString'), '配对串已复制');
          return;
        }
        // 取消配对
        if (el('[data-peer-pair-cancel]')) {
          try { await api('/api/peer/pair/cancel', { method: 'POST' }); toast('已取消配对', 'ok'); }
          catch (err) { toast('取消失败：' + err.message, 'err'); }
          state.peer.pair = null;
          await refreshAll('peer');
          return;
        }
        // 加入配对
        if (el('#btnPeerJoin')) {
          const btn = el('#btnPeerJoin');
          const address = peerFieldValue('peerJoinAddress');
          const code = peerFieldValue('peerJoinCode');
          if (!address) return toast('请填写对方地址', 'err');
          const pairString = /^PM-PAIR\s+1\s+/i.test(address);
          if (!pairString && !/^\d{6}$/.test(code)) return toast('配对码必须是 6 位数字', 'err');
          if (btn) btn.disabled = true;
          try {
            const r = await api('/api/peer/pair/join', { method: 'POST', body: { address, code } });
            const nm = r && r.peer ? (r.peer.name || r.peer.nodeId) : '对端';
            toast('已与「' + nm + '」配对成功', 'ok');
            state.peer.pair = null;
            await refreshAll('peer');
          } catch (err) {
            toast('配对失败：' + err.message, 'err');
            if (btn) btn.disabled = false;
          }
          return;
        }
        // 收件箱刷新
        if (el('#btnPeerInboxRefresh')) { await refreshAll('peer'); return; }
        // 交接预览
        if (el('#btnPeerComposePreview')) {
          const md = buildPeerComposeMarkdown(peerComposeValues());
          state.peer.composePreview = md;
          const box = $('#peerComposePreview');
          if (box) box.textContent = md;
          return;
        }
        // 提交交接
        if (el('#btnPeerComposeSend')) {
          const btn = el('#btnPeerComposeSend');
          const v = peerComposeValues();
          if (!v.peer) return toast('请选择对端设备', 'err');
          if (!v.title) return toast('请填写交接标题', 'err');
          if (!v.instructions) return toast('请填写执行说明', 'err');
          if (btn) btn.disabled = true;
          try {
            const body = {
              peer: v.peer,
              title: v.title,
              instructions: v.instructions,
              projectUid: v.projectUid || '',
              acceptance: v.acceptance,
              constraints: v.constraints,
              deliverables: v.deliverables,
              autoDispatch: false
            };
            if (v.summary) body.summary = v.summary;
            const r = await api('/api/peer/handoff', { method: 'POST', body });
            const evId = r && r.event && r.event.id ? r.event.id : '';
            toast('已写入发件箱' + (evId ? '（' + evId + '）' : '') + '，对端离线也会补发', 'ok');
            state.peer.composePreview = '';
            state.peer.tab = 'inbox';
            await refreshAll('peer');
          } catch (err) {
            toast('发送失败：' + err.message, 'err');
            if (btn) btn.disabled = false;
          }
          return;
        }
        // 复制 MCP 配置
        if (el('#btnPeerCopyMcp')) { await copyPeerText(state.peer.mcpYaml || '', null, 'MCP 配置已复制'); return; }
        // 详情弹窗：关闭 / 复制 / 提交回执
        if (el('#peerDetailClose')) { closePeerDetail(); return; }
        if (el('#btnPeerCopyPrompt')) { await copyPeerText(state.peer.detailPrompt || '', null, '内容已复制'); return; }
        if (el('#btnPeerReplySubmit')) {
          const id = state.peer.detailId;
          if (!id) return toast('没有可回复的消息', 'err');
          const status = peerFieldValue('peerReplyStatus') || 'done';
          const summary = peerFieldValue('peerReplySummary');
          if (!summary) return toast('请填写回复摘要', 'err');
          const btn = el('#btnPeerReplySubmit');
          if (btn) btn.disabled = true;
          try {
            await api('/api/peer/handoff/' + encodeURIComponent(id) + '/reply', {
              method: 'POST',
              body: {
                status: status,
                summary: summary,
                commits: peerFieldLines('peerReplyCommits'),
                blockers: peerFieldLines('peerReplyBlockers')
              }
            });
            toast('回执已发送', 'ok');
            closePeerDetail();
            await refreshAll('peer');
          } catch (err) {
            toast('回执发送失败：' + err.message, 'err');
            if (btn) btn.disabled = false;
          }
          return;
        }
        // 错误态重试
        if (el('[data-peer-reload]')) { await refreshAll('peer'); return; }
        // 点击遮罩关闭详情弹窗（其它弹窗有自己的 #scrim 处理，这里只认详情弹窗）
        if (t.id === 'scrim' && state.peer.detailId) { closePeerDetail(); return; }
      } catch (err) {
        toast('操作失败：' + ((err && err.message) || err), 'err');
      }
    });

    document.addEventListener('change', (e) => {
      const id = e.target && e.target.id;
      if (id === 'peerInboxKind') {
        state.peer.inboxKind = e.target.value || '';
        renderPeer();
      }
    });
  }

  function statusLabel(s) {
    return { todo: '待办', doing: '进行中', done: '已完成', blocked: '阻塞', archived: '已归档' }[s] || s || '待办';
  }

  // ---------------- 确认弹窗 ----------------
  function confirmModal(title, message, onOk, okText) {
    const html = '<div class="scrim" id="scrim"><div class="modal" style="max-width:440px">' +
      '<div class="modal-head">' + icon('alert', 18) + '<span class="modal-title">' + esc(title) + '</span></div>' +
      '<div class="muted" style="line-height:1.7">' + message + '</div>' +
      '<div class="modal-foot"><button class="btn" id="cCancel">取消</button>' +
      '<button class="btn btn-danger" id="cOk">' + esc(okText || '确定') + '</button></div></div></div>';
    $('#modalHost').innerHTML = html;
    const close = () => { $('#modalHost').innerHTML = ''; };
    $('#cCancel').onclick = close;
    $('#scrim').onclick = (e) => { if (e.target.id === 'scrim') close(); };
    $('#cOk').onclick = async () => { close(); await onOk(); };
  }

  // ---------------- 事件绑定（统一委托）----------------
  function bindEvents() {
    // 导航
    $$('.nav-item').forEach(n => n.addEventListener('click', () => { if (!state.navOrderEditing) { userPickedView = true; switchView(n.dataset.view); } }));
    $$('.tab-item').forEach(n => n.addEventListener('click', () => { if (!state.navOrderEditing) { userPickedView = true; switchView(n.dataset.view); } }));

    // 全局点击委托
    document.addEventListener('click', async (e) => {
      const t = e.target;
      const el = (sel) => t.closest ? t.closest(sel) : null;
      // 团队与权限（角色 / 成员 / 身份登录）
      if (el('#btnAuthAction')) {
        if (state.auth && !state.auth.builtin) {
          confirmModal('退出登录', '确定退出当前团队成员账号？本机访问在退出后将回到本地管理者身份。', async function () { await logoutCurrent(); }, '退出登录');
        } else {
          openLoginModal('', null);
        }
        return;
      }
      if (el('#btnTeamLogin')) { openLoginModal('', null); return; }
      if (el('#btnTeamLogout')) {
        confirmModal('退出登录', '确定退出当前团队成员账号？', async function () { await logoutCurrent(); }, '退出登录');
        return;
      }
      if (el('#btnTeamRequireLogin')) {
        if (!can('team', 'edit')) { toast('无权修改团队权限', 'err'); return; }
        const curReq = !!(state.team && state.team.requireLogin);
        const nextReq = curReq ? '0' : '1';
        const reqBtn = el('#btnTeamRequireLogin');
        if (reqBtn) reqBtn.disabled = true;
        try {
          await api('/api/settings', { method: 'POST', body: { team_require_login: nextReq } });
          toast(nextReq === '1' ? '已开启：局域网访问需登录团队成员账号' : '已关闭：局域网口令可直接访问', 'ok');
          refreshAll('settings');
        } catch (err) { toast('保存失败：' + err.message, 'err'); if (reqBtn) reqBtn.disabled = false; }
        return;
      }
      if (el('#btnTeamRoleNew')) { openRoleModal(null); return; }
      const teamRoleEdit = el('[data-team-role-edit]');
      if (teamRoleEdit) { openRoleModal(teamRoleEdit.getAttribute('data-team-role-edit')); return; }
      const teamRoleDel = el('[data-team-role-del]');
      if (teamRoleDel) {
        const rid = teamRoleDel.getAttribute('data-team-role-del');
        const role = ((state.team && state.team.roles) || []).find(function (r) { return String(r.id) === String(rid); });
        confirmModal('删除角色「' + esc(role ? role.name : rid) + '」？', '删除后不可恢复；仍有成员使用该角色时无法删除。', async function () {
          try {
            await api('/api/team/roles/' + encodeURIComponent(rid), { method: 'DELETE' });
            toast('角色已删除', 'ok');
            refreshAll('settings');
          } catch (err) { toast('删除失败：' + err.message, 'err'); }
        }, '删除');
        return;
      }
      if (el('#btnTeamUserNew')) { openUserModal(null); return; }
      const teamUserEdit = el('[data-team-user-edit]');
      if (teamUserEdit) { openUserModal(teamUserEdit.getAttribute('data-team-user-edit')); return; }
      const teamUserDel = el('[data-team-user-del]');
      if (teamUserDel) {
        const uid = teamUserDel.getAttribute('data-team-user-del');
        const u = ((state.team && state.team.users) || []).find(function (x) { return String(x.id) === String(uid); });
        confirmModal('删除成员「' + esc(u ? (u.name || u.username) : uid) + '」？', '删除后该账号立即无法登录，历史数据不受影响。', async function () {
          try {
            await api('/api/team/users/' + encodeURIComponent(uid), { method: 'DELETE' });
            toast('成员已删除', 'ok');
            refreshAll('settings');
          } catch (err) { toast('删除失败：' + err.message, 'err'); }
        }, '删除');
        return;
      }

      // 任务执行面板：点击小三角菜单中的某个已连接 Harness → 以该工具执行
      const harnessRunBtn = el('[data-harness-run]');
      if (harnessRunBtn) {
        const hid = harnessRunBtn.getAttribute('data-harness-run') || '';
        if (hid && typeof state.activeHarnessRun === 'function') await state.activeHarnessRun(hid);
        return;
      }

      // 记忆中心（M12.1，只读）
      if (el('#btnMemScan')) {
        const btn = el('#btnMemScan');
        btn.disabled = true;
        const old = btn.innerHTML;
        btn.innerHTML = '扫描中…';
        try {
          const d = await api('/api/memory/scan', { method: 'POST' });
          state.memory.data = d;
          renderMemory();
          toast('扫描完成：' + d.stats.itemCount + ' 条记忆 · ' + d.stats.locationsExisting + ' 个位置', 'ok');
        } catch (err) { toast('扫描失败：' + err.message, 'err'); }
        if (btn.isConnected !== false) { btn.disabled = false; btn.innerHTML = old; }
        return;
      }
      const memTab = el('[data-mem-tab]');
      if (memTab) { state.memory.tab = memTab.getAttribute('data-mem-tab'); renderMemory(); return; }
      if (el('#btnMemSyncCheck')) { await memSyncCheck(); return; }
      if (el('#btnMemImportRules')) {
        try {
          const r = await api('/api/memory/import/rules', { method: 'POST', body: {} });
          toast('规则库导入完成：新增 ' + num(r.created) + ' · 更新 ' + num(r.updated) + ' · 跳过 ' + num(r.skipped) +
            (r.failed ? ' · 失败 ' + num(r.failed) : ''), r.failed ? 'info' : 'ok');
          refreshAll('memory');
        } catch (e) { toast('规则库导入失败：' + e.message, 'err'); }
        return;
      }
      if (el('#memToggleIgnored')) { state.memory.showIgnored = !state.memory.showIgnored; renderMemory(); return; }
      const sugAccept = el('[data-mem-sug-accept]');
      if (sugAccept) {
        const sid = sugAccept.getAttribute('data-mem-sug-accept');
        sugAccept.disabled = true;
        try {
          const r = await api('/api/memory/suggestions/' + encodeURIComponent(sid) + '/accept', { method: 'POST', body: {} });
          toast('已处理：' + (r.note || ('纳管 ' + num(r.created) + ' 条')), r.failed ? 'info' : 'ok');
          refreshAll('memory');
        } catch (e) { toast('处理失败：' + e.message, 'err'); sugAccept.disabled = false; }
        return;
      }
      const sugIgnore = el('[data-mem-sug-ignore]');
      if (sugIgnore) {
        const sid = sugIgnore.getAttribute('data-mem-sug-ignore');
        try {
          await api('/api/memory/suggestions/' + encodeURIComponent(sid) + '/decision', { method: 'POST', body: { status: 'ignored', note: '用户忽略' } });
          toast('已忽略该建议（可在「显示已忽略」里恢复）', 'ok');
          refreshAll('memory');
        } catch (e) { toast('忽略失败：' + e.message, 'err'); }
        return;
      }
      const sugRestore = el('[data-mem-sug-restore]');
      if (sugRestore) {
        const sid = sugRestore.getAttribute('data-mem-sug-restore');
        try {
          await api('/api/memory/suggestions/' + encodeURIComponent(sid) + '/decision', { method: 'POST', body: { status: 'new' } });
          toast('已恢复该建议', 'ok');
          refreshAll('memory');
        } catch (e) { toast('恢复失败：' + e.message, 'err'); }
        return;
      }
      if (el('#btnMemPreviewAll')) { await openSyncPreview([]); return; }
      const memPreviewItem = el('[data-mem-preview-item]');
      if (memPreviewItem) { await openSyncPreview([memPreviewItem.getAttribute('data-mem-preview-item')]); return; }
      if (el('#btnMemNew')) { openMemoryEditor(null); return; }
      const memLibItem = el('[data-mem-lib-item]');
      if (memLibItem) { openMemoryEditor(memLibItem.getAttribute('data-mem-lib-item')); return; }
      const adoptScanBtn = el('#btnAdoptScanItem');
      if (adoptScanBtn) {
        await memAdopt([adoptScanBtn.getAttribute('data-scan-id')]);
        const dh = $('#drawerHost');
        if (dh) dh.innerHTML = '';
        return;
      }
      const memSugAdopt = el('[data-mem-adopt-sug]');
      if (memSugAdopt) {
        const sid = memSugAdopt.getAttribute('data-mem-adopt-sug');
        const sug = (((state.memory.data || {}).suggestions) || []).find((x) => x.id === sid);
        const ids = (sug && sug.payload && Array.isArray(sug.payload.itemIds)) ? sug.payload.itemIds : [];
        await memAdopt(ids);
        return;
      }
      const memToolTab = el('[data-mem-tool-tab]');
      if (memToolTab) {
        const toolId = memToolTab.getAttribute('data-mem-tool-tab');
        state.memory.toolTab = toolId;
        try { localStorage.setItem('pm_mem_tool', toolId); } catch (e) { }
        // 服务端也记一份：桌面版每次启动端口随机，localStorage 的 origin 会变，单靠它恢复不了
        try {
          api('/api/settings', { method: 'POST', body: { memory_tool_tab: toolId } })
            .then(function () { if (state.settings) state.settings.memory_tool_tab = toolId; })
            .catch(function () { });
        } catch (e) { }
        renderMemory();
        return;
      }
      const memItem = el('[data-mem-item]');
      if (memItem) { openMemoryDrawer(memItem.getAttribute('data-mem-item')); return; }

      // 调整导航标签顺序
      if (el('#btnNavOrder') || el('#btnNavOrder2')) { setNavOrderEditing(!state.navOrderEditing); return; }
      if (el('#btnNavOrderDone') || el('#btnNavOrderDone2')) { setNavOrderEditing(false); return; }
      if (el('#btnNavOrderReset')) { resetNavOrder(); return; }
      // 扫描目录导入（指定总目录，发现旗下子项目）
      if (el('[data-discover]')) { openDiscoverModal(); return; }
      // 新增项目
      if (el('#btnNewProject') || el('#btnNewProject2')) { openProjectModal(null); return; }
      // 项目页：团队与项目组 / 排期配置 / 按排期运行
      if (el('#btnProjectTeams') || el('#btnProjectTeamsEmpty') || el('[data-team-manage]')) { openWorkTeamsModal(); return; }
      const teamAddGroup = el('[data-team-add-group]');
      if (teamAddGroup) { openWorkTeamsModal('', '', teamAddGroup.getAttribute('data-team-add-group')); return; }
      const groupEditBtn = el('[data-group-edit]');
      if (groupEditBtn) { openWorkTeamsModal('', groupEditBtn.getAttribute('data-group-edit'), ''); return; }
      const groupAddProject = el('[data-group-add-project]');
      if (groupAddProject) {
        const gid = groupAddProject.getAttribute('data-group-add-project');
        const gr = (state.groups || []).find(x => String(x.id) === String(gid));
        openProjectModal(null, { team_id: gr ? gr.team_id : '', group_id: gid });
        return;
      }
      const groupRunBtn = el('[data-group-run]');
      if (groupRunBtn) {
        const gid = groupRunBtn.getAttribute('data-group-run');
        if (groupRunBtn.disabled) return;
        groupRunBtn.disabled = true;
        const old = groupRunBtn.innerHTML;
        groupRunBtn.innerHTML = '运行中…';
        try {
          const r = await api('/api/schedule/run', { method: 'POST', body: { group_id: gid } });
          const gr = (r.groups || [])[0] || {};
          toast(r.summary || ('按排期运行完成：成功 ' + num(r.succeeded) + '、失败 ' + num(r.failed)), num(r.failed) ? 'err' : 'ok');
          await refreshAll(state.view === 'projects' ? 'projects' : state.view);
        } catch (err) {
          toast('按排期运行失败：' + err.message, 'err');
          groupRunBtn.disabled = false;
          groupRunBtn.innerHTML = old;
        }
        return;
      }
      if (el('#btnNewTask') || el('#btnNewTask2')) {
        if (!(state.projects || []).length) { try { state.projects = await api('/api/projects'); } catch (err) { } }
        if (!(state.projects || []).length) return toast('请先创建至少一个项目', 'err');
        openTaskModal(null); return;
      }
      // 我的工作：团队管理 / 筛选 / 快捷安排
      if (el('#btnWorkTeams') || el('#btnWorkTeamsEmpty')) { openWorkTeamsModal(); return; }
      if (el('#btnWorkRefresh')) { refreshAll('work'); return; }
      if (el('#btnWorkToggleNext')) { state.work.showAllNext = !state.work.showAllNext; renderWork(); return; }
      const wtf = el('[data-work-team-filter]');
      if (wtf) {
        state.work.teamFilter = wtf.getAttribute('data-work-team-filter') || 'all';
        renderWork();
        return;
      }
      const wst = el('[data-work-status]');
      if (wst) {
        const tid = wst.getAttribute('data-work-task');
        const status = wst.getAttribute('data-work-status');
        if (!tid || !status) return;
        wst.disabled = true;
        try {
          await api('/api/tasks/' + tid, { method: 'PUT', body: { status } });
          toast(status === 'done' ? '已标记完成' : '已开始推进', 'ok');
          refreshAll('work');
        } catch (err) { toast('更新失败：' + err.message, 'err'); wst.disabled = false; }
        return;
      }
      const wdue = el('[data-work-due]');
      if (wdue) {
        const tid = wdue.getAttribute('data-work-task');
        if (!tid) return;
        wdue.disabled = true;
        try {
          await api('/api/tasks/' + tid, { method: 'PUT', body: { due: todayStr() } });
          toast('已安排到今天', 'ok');
          refreshAll('work');
        } catch (err) { toast('更新失败：' + err.message, 'err'); wdue.disabled = false; }
        return;
      }
      const wnext = el('[data-work-next]');
      if (wnext) {
        const pid = wnext.getAttribute('data-work-next');
        const p = (state.projects || []).find(x => x.id === pid);
        if (!p) return;
        const v = prompt('下一步行动（会显示在「我的工作」并写进自动生成的提示词）', p.next_action || '');
        if (v === null) return;
        try {
          await api('/api/projects/' + pid, { method: 'PUT', body: { next_action: v } });
          toast('已更新下一步行动', 'ok');
          refreshAll('work');
        } catch (err) { toast(err.message, 'err'); }
        return;
      }
      const wnt = el('[data-work-newtask]');
      if (wnt) { openTaskModal(null, wnt.getAttribute('data-work-newtask')); return; }
      // 扫描
      if (el('#btnScanAll') || el('#btnScanAll2') || el('#btnScanNow')) {
        const btn = el('#btnScanAll') || el('#btnScanAll2') || el('#btnScanNow');
        btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = '扫描中…';
        try {
          const r = await api('/api/scan/all', { method: 'POST' });
          toast('扫描完成：' + r.results.filter(x => x.ok).length + '/' + r.results.length + ' 个项目', 'ok');
          refreshAll();
        } catch (err) { toast('扫描失败：' + err.message, 'err'); }
        finally { btn.disabled = false; btn.innerHTML = old; }
        return;
      }
      // 单项目扫描
      const sc = el('[data-scan]');
      if (sc) {
        sc.disabled = true;
        try {
          await api('/api/projects/' + sc.dataset.scan + '/scan', { method: 'POST' });
          toast('扫描完成', 'ok'); refreshAll();
        } catch (err) { toast('扫描失败：' + err.message, 'err'); sc.disabled = false; }
        return;
      }
      // 架构分析：开始 / 重新分析
      if (el('#btnArchRun')) {
        const btn = el('#btnArchRun');
        const pid = state.architecture.projectId;
        if (!pid) return toast('请先选择项目', 'err');
        btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = '分析中…';
        try {
          const r = await api('/api/projects/' + pid + '/architecture', { method: 'POST' });
          if (r && r.prompt) {
            // manual 通道：展示提示词供复制
            state.architecture.prompt = r.prompt;
            state.architecture.record = null;
            renderArchitecture();
            toast('提示词已生成，请复制到 AI 工具执行', 'ok');
          } else {
            state.architecture.prompt = '';
            state.architecture.record = r.record;
            if (r.record && r.record.status === 'done') {
              renderArchitecture();
              toast('架构分析完成', 'ok');
            } else {
              await refreshAll('architecture');
              toast('分析未完成：' + ((r.record && r.record.error) || '未知原因'), 'err');
            }
          }
        } catch (err) { toast('分析失败：' + err.message, 'err'); }
        finally { btn.disabled = false; btn.innerHTML = old; }
        return;
      }
      // 架构分析：复制提示词
      if (el('#btnArchCopyPrompt')) {
        if (await copyText(state.architecture.prompt || '')) toast('提示词已复制到剪贴板', 'ok');
        else toast('复制失败，请手动选择提示词复制', 'err');
        return;
      }
      // 架构分析：展开 / 收起 AI 原文
      const at = el('[data-arch-toggle]');
      if (at) {
        const raw = $('#archRawMd');
        if (raw) raw.classList.toggle('hide');
        return;
      }
      // 项目分析：开始 / 重新分析
      if (el('#btnAnRun')) {
        const btn = el('#btnAnRun');
        const pid = state.analysis.projectId;
        if (!pid) return toast('请先选择项目', 'err');
        btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = '分析中…';
        try {
          const r = await api('/api/projects/' + pid + '/analysis', { method: 'POST' });
          if (r && r.prompt) {
            // manual 通道：展示提示词供复制
            state.analysis.prompt = r.prompt;
            state.analysis.record = null;
            renderAnalysis();
            toast('提示词已生成，请复制到 AI 工具执行', 'ok');
          } else {
            state.analysis.prompt = '';
            state.analysis.record = r.record;
            if (r.record && r.record.status === 'done') {
              renderAnalysis();
              toast('项目分析完成', 'ok');
            } else {
              await refreshAll('analysis');
              toast('分析未完成：' + ((r.record && r.record.error) || '未知原因'), 'err');
            }
          }
        } catch (err) { toast('分析失败：' + err.message, 'err'); }
        finally { btn.disabled = false; btn.innerHTML = old; }
        return;
      }
      // 项目分析：复制提示词
      if (el('#btnAnCopyPrompt')) {
        if (await copyText(state.analysis.prompt || '')) toast('提示词已复制到剪贴板', 'ok');
        else toast('复制失败，请手动选择提示词复制', 'err');
        return;
      }
      // 项目分析：展开 / 收起 AI 原文
      const ant = el('[data-an-toggle]');
      if (ant) {
        const raw = $('#anRawMd');
        if (raw) raw.classList.toggle('hide');
        return;
      }
      // ===== 规则同步（v1.9）=====
      if (el('#btnRulesSync')) {
        const btn = el('#btnRulesSync');
        btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = '同步中…';
        try {
          const r = await api('/api/rules/sync', { method: 'POST' });
          const its = r.items || [];
          const okN = its.filter(x => x.ok).length;
          toast('全量同步完成：' + okN + '/' + its.length + ' 条规则成功', okN === its.length ? 'ok' : 'err');
          refreshAll('rules');
        } catch (err) { toast('同步失败：' + err.message, 'err'); }
        finally { btn.disabled = false; btn.innerHTML = old; }
        return;
      }
      if (el('#btnRulesCheck')) {
        const btn = el('#btnRulesCheck');
        btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = '检测中…';
        try {
          const r = await api('/api/rules/check', { method: 'POST' });
          const cnt = {};
          (r.items || []).forEach(it => (it.results || []).forEach(x => { cnt[x.status] = (cnt[x.status] || 0) + 1; }));
          const drift = cnt.drift || 0, miss = cnt.missing || 0;
          toast('检测完成：一致 ' + (cnt['in-sync'] || 0) + (drift ? '、漂移 ' + drift : '') + (miss ? '、缺失 ' + miss : '') + (drift || miss ? '（可用「同步」重新覆盖）' : ''), drift || miss ? 'err' : 'ok');
          refreshAll('rules');
        } catch (err) { toast('检测失败：' + err.message, 'err'); }
        finally { btn.disabled = false; btn.innerHTML = old; }
        return;
      }
      if (el('#btnRuleNew')) { openRuleModal(null); return; }
      // 扫描全局规则（只读发现）
      if (el('#btnRulesDiscover') || el('#btnRulesRescan')) {
        const btn = el('#btnRulesDiscover') || el('#btnRulesRescan');
        btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = '扫描中…';
        try {
          const r = await api('/api/rules/discover');
          state.ruleDiscover = { items: r.items || [] };
          renderRules();
          const pend = (r.items || []).filter(x => !x.in_library).length;
          toast(pend ? '发现 ' + r.items.length + ' 条候选规则，其中 ' + pend + ' 条待导入' : '全局规则都已纳管（共 ' + r.items.length + ' 条候选）', pend ? 'info' : 'ok');
        } catch (err) { toast('扫描失败：' + err.message, 'err'); }
        finally { btn.disabled = false; btn.innerHTML = old; }
        return;
      }
      // 导入候选规则（单条 / 全部待导入）；导入只进规则库，分发仍需点「同步」
      if (el('#btnRulesImportAll') || el('[data-rule-import]')) {
        const all = el('#btnRulesImportAll');
        const di = (state.ruleDiscover || {}).items || [];
        const picked = all ? di.filter(x => !x.in_library) : (() => {
          const btn = el('[data-rule-import]');
          const it = di[parseInt(btn.getAttribute('data-rule-import'), 10)];
          return it && !it.in_library ? [it] : [];
        })();
        if (!picked.length) return toast('没有可导入的候选规则', 'err');
        try {
          const r = await api('/api/rules/import', { method: 'POST', body: { items: picked.map(x => ({ slug: x.slug, name: x.name, description: x.description, body: x.body })) } });
          const bad = (r.results || []).filter(x => !x.ok);
          toast('已导入 ' + r.imported + ' 条规则' + (r.failed ? '，' + r.failed + ' 条失败：' + bad.map(x => x.error).join('；') : '') + '（点「同步」分发到目标）', r.failed ? 'err' : 'ok');
          const disc = await api('/api/rules/discover');
          state.ruleDiscover = { items: disc.items || [] };
          refreshAll('rules');
        } catch (err) { toast('导入失败：' + err.message, 'err'); }
        return;
      }
      // 单规则同步（=「重新覆盖」，先备份后幂等写）
      const rsy = el('[data-rulesync]');
      if (rsy) {
        rsy.disabled = true;
        try {
          const r = await api('/api/rules/' + rsy.getAttribute('data-rulesync') + '/sync', { method: 'POST' });
          const bad = (r.results || []).filter(x => !x.ok);
          toast(bad.length ? '同步完成但有失败项：' + bad.map(x => x.target).join(', ') : '同步完成（重复同步零改动）', bad.length ? 'err' : 'ok');
          refreshAll('rules');
        } catch (err) { toast('同步失败：' + err.message, 'err'); rsy.disabled = false; }
        return;
      }
      // 单规则 × 单目标同步
      const rts = el('[data-rtarget-sync]');
      if (rts) {
        rts.disabled = true;
        try {
          await api('/api/rules/' + rts.getAttribute('data-rule') + '/sync', { method: 'POST', body: { target: rts.getAttribute('data-rtarget-sync') } });
          toast('目标已同步', 'ok');
          refreshAll('rules');
        } catch (err) { toast('同步失败：' + err.message, 'err'); rts.disabled = false; }
        return;
      }
      const red = el('[data-rule-edit]');
      if (red) { openRuleModal(red.getAttribute('data-rule-edit')); return; }
      const rdl = el('[data-rule-del]');
      if (rdl) {
        const rid = rdl.getAttribute('data-rule-del');
        const rule = ((state.rules || {}).items || []).find(x => x.id === rid);
        if (!rule) return;
        confirmModal('删除规则', '确定删除规则「<b>' + esc(rule.name) + '</b>」吗？<br><br>只删除规则库与同步状态；已分发到 Claude / CodeBuddy / ZCode 的副本会保留，需要时请手工清理。', async () => {
          try { await api('/api/rules/' + rid, { method: 'DELETE' }); toast('已删除', 'ok'); refreshAll('rules'); }
          catch (err) { toast('删除失败：' + err.message, 'err'); }
        }, '确定删除');
        return;
      }
      // 收藏 / 取消收藏项目
      const favBtn = el('[data-fav]');
      if (favBtn) {
        await toggleFavoriteProject(favBtn.getAttribute('data-fav') || (favBtn.dataset && favBtn.dataset.fav));
        return;
      }
      // 编辑 / 删除项目
      const ed = el('[data-edit]');
      if (ed) {
        const p = (state.projects || []).find(x => x.id === ed.dataset.edit);
        if (p) openProjectModal(p);
        return;
      }
      const de = el('[data-del]');
      if (de) {
        const p = (state.projects || []).find(x => x.id === de.dataset.del);
        if (!p) return;
        confirmModal('删除项目', '确定删除项目「<b>' + esc(p.name) + '</b>」吗？<br><br>该项目的任务、扫描记录与提交记录会一并删除，<b>此操作不可撤销</b>。', async () => {
          try { await api('/api/projects/' + p.id, { method: 'DELETE' }); toast('已删除', 'ok'); refreshAll(); }
          catch (err) { toast('删除失败：' + err.message, 'err'); }
        }, '确定删除');
        return;
      }
      // 编辑下一步计划
      const nx = el('[data-next]');
      if (nx) {
        const p = (state.projects || []).find(x => x.id === nx.dataset.next);
        if (!p) return;
        const v = prompt('下一步计划（会写进自动生成的提示词）', p.next_action || '');
        if (v === null) return;
        try { await api('/api/projects/' + p.id, { method: 'PUT', body: { next_action: v } }); toast('已更新下一步计划', 'ok'); refreshAll(); }
        catch (err) { toast(err.message, 'err'); }
        return;
      }
      // 打开任务
      const archTask = el('[data-archive-task]');
      if (archTask) {
        const tid = archTask.getAttribute('data-archive-task') || (archTask.dataset && archTask.dataset.archiveTask) || '';
        if (!tid || archTask.disabled) return;
        archTask.disabled = true;
        try {
          await api('/api/tasks/' + tid, { method: 'PUT', body: { status: 'archived' } });
          toast('已归档，可在「灵感」页查看归档', 'ok');
          await refreshAll();
        } catch (err) {
          toast('归档失败：' + err.message, 'err');
          archTask.disabled = false;
        }
        return;
      }
      if (el('#btnInsArchive')) { openArchiveModal(); return; }
      const archOpen = el('[data-arch-open]');
      if (archOpen) {
        const aid = archOpen.getAttribute('data-arch-open') || (archOpen.dataset && archOpen.dataset.archOpen) || '';
        if (aid) { const mh = $('#modalHost'); if (mh) mh.innerHTML = ''; openTaskDrawer(aid); }
        return;
      }
      const archRestore = el('[data-arch-restore]');
      if (archRestore) {
        const rid = archRestore.getAttribute('data-arch-restore') || (archRestore.dataset && archRestore.dataset.archRestore) || '';
        if (!rid || archRestore.disabled) return;
        archRestore.disabled = true;
        try {
          await api('/api/tasks/' + rid, { method: 'PUT', body: { status: 'todo' } });
          toast('已恢复到待办', 'ok');
          await refreshAll('inspiration');
          openArchiveModal();
        } catch (err) {
          toast('恢复失败：' + err.message, 'err');
          archRestore.disabled = false;
        }
        return;
      }
      const ot = el('[data-open-task]');
      if (ot) { openTaskDrawer(ot.dataset.openTask); return; }
      // 用户反馈：提交
      if (el('#btnFbSubmit')) { submitFeedback(); return; }
      // 项目状态咨询：提问 / 快捷提问 / 打开历史 / 清空记录
      if (el('#btnConsultAsk')) { submitConsult(); return; }
      const consultAskBtn = el('[data-consult-ask]');
      if (consultAskBtn) {
        const q = consultAskBtn.getAttribute('data-consult-ask') || '';
        state.consult.question = q;
        submitConsult(q);
        return;
      }
      const consultOpenBtn = el('[data-consult-open]');
      if (consultOpenBtn) {
        const idx = parseInt(consultOpenBtn.getAttribute('data-consult-open'), 10);
        const entry = (state.consult.history || [])[idx];
        if (entry && entry.result) {
          state.consult.result = entry.result;
          state.consult.question = entry.question || '';
          state.consult.error = '';
          if (entry.project && (state.projects || []).some(p => String(p.id) === String(entry.project.id))) {
            state.consult.projectId = String(entry.project.id);
          }
          renderConsult();
        }
        return;
      }
      if (el('#btnConsultClearHistory')) {
        state.consult.history = [];
        saveConsultHistory();
        renderConsult();
        toast('咨询记录已清空', 'ok');
        return;
      }
      // 灵感捕捉：提交 / 分类切换 / 重试 / 打开任务 / 删除备注
      if (el('#btnInsSubmit')) { submitInspiration(); return; }
      if (el('#btnInsBatchClear')) { state.inspiration.selected = []; renderInspiration(); return; }
      if (el('#btnInsBatchDoing')) { batchMarkInspiration('doing'); return; }
      if (el('#btnInsBatchDone')) { batchMarkInspiration('done'); return; }
      const insTab = el('[data-ins-tab]');
      if (insTab) { state.inspiration.tab = insTab.getAttribute('data-ins-tab'); state.inspiration.selected = []; renderInspiration(); return; }
      const insRetry = el('[data-ins-retry]');
      if (insRetry) { retryInspiration(insRetry.getAttribute('data-ins-retry'), insRetry); return; }
      const insGo = el('[data-ins-gotask]');
      if (insGo) { openTaskDrawer(insGo.getAttribute('data-ins-gotask')); return; }
      const insDel = el('[data-ins-delnote]');
      if (insDel) {
        const note = (state.inspiration.notes || []).find(n => n.id === insDel.getAttribute('data-ins-delnote'));
        if (!note) return;
        confirmModal('删除备注', '确定删除备注「<b>' + esc(note.title) + '</b>」吗？<br><br>备注会从项目归档中移除；灵感捕捉记录仍保留，并标记目标已删除。', async () => {
          try {
            await api('/api/notes/' + note.id, { method: 'DELETE' });
            toast('备注已删除', 'ok');
            refreshAll('inspiration');
          } catch (err) { toast('删除失败：' + err.message, 'err'); }
        }, '确定删除');
        return;
      }
      // 甘特图与会议纪要（v2.2）
      const planTab = el('[data-plan-tab]');
      if (planTab) { state.gantt.tab = planTab.getAttribute('data-plan-tab'); renderGantt(); return; }
      if (el('#btnGanttAdd')) {
        const now = new Date();
        const end = new Date(now.getTime() + 7 * 86400000);
        state.gantt.taskForm = { id: '', title: '', start_date: fmtDate(now), end_date: fmtDate(end), progress: 0, status: 'todo', note: '' };
        state.gantt.tab = 'chart';
        renderGantt();
        return;
      }
      const gEdit = el('[data-gantt-edit]');
      if (gEdit) {
        const t = (state.gantt.tasks || []).find(x => String(x.id) === String(gEdit.getAttribute('data-gantt-edit')));
        if (t) {
          state.gantt.taskForm = { id: t.id, title: t.title || '', start_date: t.start_date || '', end_date: t.end_date || '', progress: num(t.progress), status: t.status || 'todo', note: t.note || '' };
          state.gantt.tab = 'chart';
          renderGantt();
        }
        return;
      }
      const gDel = el('[data-gantt-del]');
      if (gDel) {
        const t = (state.gantt.tasks || []).find(x => String(x.id) === String(gDel.getAttribute('data-gantt-del')));
        if (!t) return;
        confirmModal('删除甘特任务', '确定从甘特图删除任务「<b>' + esc(t.title) + '</b>」吗？<br><br>删除操作会写入变更记录；已应用的会议纪要关联记录仍会保留。', async () => {
          try {
            await api('/api/gantt/tasks/' + encodeURIComponent(t.id), { method: 'DELETE' });
            state.gantt.taskForm = null;
            toast('甘特任务已删除', 'ok');
            refreshAll('gantt');
          } catch (err) { toast('删除失败：' + err.message, 'err'); }
        }, '确定删除');
        return;
      }
      if (el('#btnGanttCancel')) { state.gantt.taskForm = null; renderGantt(); return; }
      if (el('#btnGanttSave')) { saveGanttTask(); return; }
      if (el('#btnMeetImport')) {
        const inp = $('#meetFile');
        if (inp && typeof inp.click === 'function') inp.click();
        return;
      }
      if (el('#btnMeetSubmit')) { submitMeeting(); return; }
      const mRetry = el('[data-meet-retry]');
      if (mRetry) { retryMeeting(mRetry.getAttribute('data-meet-retry'), mRetry); return; }
      const mApply = el('[data-meet-apply]');
      if (mApply) { applyMeetingChanges(mApply.getAttribute('data-meet-apply')); return; }
      const gotoMeet = el('[data-plan-goto-meeting]');
      if (gotoMeet) {
        state.gantt.tab = 'meetings';
        state.gantt.openMeetingId = gotoMeet.getAttribute('data-plan-goto-meeting') || '';
        renderGantt();
        return;
      }
      // 目标队列：添加功能 / AI 评估 / 卡片操作 / 复制开发提示词
      if (el('#btnQueueAdd')) {
        const title = $('#qNewTitle') ? $('#qNewTitle').value : '';
        const description = $('#qNewDesc') ? $('#qNewDesc').value : '';
        if (!String(title).trim()) return toast('请填写功能标题', 'err');
        try {
          await api('/api/queue', { method: 'POST', body: { project_id: state.queueProject, title: String(title).trim(), description: String(description).trim() } });
          toast('已添加到队列', 'ok');
          refreshAll('queue');
        } catch (err) { toast('添加失败：' + err.message, 'err'); }
        return;
      }
      if (el('#btnQueueEval') || el('#btnQueueEval2')) { queueEvaluate(); return; }
      const qact = el('[data-qact]');
      if (qact) { queueAction(qact.getAttribute('data-qact'), qact.getAttribute('data-id')); return; }
      const qcp = el('[data-qcopy]');
      if (qcp) {
        const qit = (state.queue || []).find(q => q.id === qcp.getAttribute('data-qcopy'));
        if (qit) {
          if (await copyText(qit.dev_prompt || '')) toast('开发提示词已复制到剪贴板', 'ok');
          else toast('复制失败，请手动选择提示词复制', 'err');
        }
        return;
      }
      // 复制 hash
      const cp = el('[data-copy]');
      if (cp) {
        try { await navigator.clipboard.writeText(cp.dataset.copy); toast('已复制 ' + cp.dataset.copy, 'ok'); }
        catch (err) { toast('复制失败，请手动选择', 'err'); }
        return;
      }
      // 夜间模拟
      if (el('#btnNightRun') || el('#btnNightRun2')) {
        const btn = el('#btnNightRun') || el('#btnNightRun2');
        btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = '执行中…';
        try {
          const r = await api('/api/night/run', { method: 'POST' });
          const rec = r.record || {};
          toast('立即执行完成：扫描 ' + rec.scanned_projects + ' 个项目，执行 ' + rec.executed_tasks + ' 个任务，成功 ' + rec.succeeded + '、失败 ' + rec.failed, 'ok');
          refreshAll();
        } catch (err) { toast('执行失败：' + err.message, 'err'); }
        finally { btn.disabled = false; btn.innerHTML = old; }
        return;
      }
      // 主题
      const th = el('[data-theme-pick]');
      if (th) { applyTheme(th.dataset.themePick, true); return; }
      // 提交刷新
      if (el('#btnRefreshCommits')) { refreshAll('commits'); return; }
      if (el('#btnCommitReset')) {
        state.filters.commitQuery = ''; state.filters.commitProject = ''; state.filters.commitAuthor = '';
        state.filters.commitFrom = ''; state.filters.commitTo = '';
        refreshAll('commits'); return;
      }
      // 设置保存
      if (el('#btnSaveScan')) {
        try {
          await api('/api/settings', {
            method: 'POST', body: {
              scan_enabled: $('#sw_scan_enabled').checked ? '1' : '0',
              scan_interval_min: $('#set_scan_interval_min').value,
              scan_max_files: $('#set_scan_max_files').value,
              scan_exclude: $('#set_scan_exclude').value
            }
          });
          toast('扫描设置已保存', 'ok'); refreshAll('settings');
        } catch (err) { toast(err.message, 'err'); }
        return;
      }
      if (el('#btnSaveNight')) {
        try {
          await api('/api/settings', {
            method: 'POST', body: {
              night_enabled: $('#sw_night_enabled').checked ? '1' : '0',
              night_start: $('#set_night_start').value,
              night_end: $('#set_night_end').value,
              night_interval_min: $('#set_night_interval_min').value,
              night_max_parallel: $('#set_night_max_parallel').value,
              night_task_timeout_min: $('#set_night_task_timeout_min').value,
              night_channel: $('#set_night_channel').value
            }
          });
          toast('夜间设置已保存', 'ok'); refreshAll('settings');
        } catch (err) { toast(err.message, 'err'); }
        return;
      }
      const hUse = e.target.closest && e.target.closest('[data-harness-use]');
      if (hUse) {
        const cmd = hUse.getAttribute('data-harness-use');
        const hid = hUse.getAttribute('data-harness-id') || '';
        try {
          await api('/api/harness/select', { method: 'POST', body: { harness: hid, cmd } });
          toast('已接入该 Harness，派发通道已切到 CLI', 'ok');
          refreshAll('settings');
        } catch (err) { toast(err.message, 'err'); }
        return;
      }
      const hDefault = e.target.closest && e.target.closest('[data-harness-default]');
      if (hDefault) {
        const hid = hDefault.getAttribute('data-harness-default') || '';
        try {
          await api('/api/harness/config', { method: 'POST', body: { default: hid } });
          toast('默认 Harness 工具已设为「' + harnessDisplayName(hid) + '」', 'ok');
          state.harnessInfo = null;
          refreshAll('settings');
        } catch (err) { toast(err.message, 'err'); }
        return;
      }
      const hTpl = e.target.closest && e.target.closest('[data-harness-tpl]');
      if (hTpl) {
        const hid = hTpl.getAttribute('data-harness-tpl') || '';
        const inp = $('#harnessCmd_' + hid);
        if (inp) inp.value = hTpl.getAttribute('data-harness-tpl-val') || '';
        return;
      }
      if (el('#btnSaveHarness')) {
        try {
          const tools = {};
          const connected = harnessItems().filter(harnessIsConnected);
          for (const it of connected) {
            const en = $('#harnessEn_' + it.id);
            const cmdEl = $('#harnessCmd_' + it.id);
            const enabled = en ? (typeof en.checked === 'boolean' ? !!en.checked : (it.enabled !== false)) : (it.enabled !== false);
            tools[it.id] = {
              enabled: enabled,
              cmd: cmdEl ? String(cmdEl.value || '') : ''
            };
          }
          const defSel = $('#set_harness_default');
          const def = defSel ? String(defSel.value || '') : configuredDefaultHarness();
          await api('/api/harness/config', { method: 'POST', body: { default: def, tools } });
          toast('Harness 设置已保存', 'ok');
          state.harnessInfo = null;
          refreshAll('settings');
        } catch (err) { toast('保存失败：' + err.message, 'err'); }
        return;
      }
      if (el('#btnRefreshHarness')) {
        state.harnessInfo = null;
        await loadHarnessPanel(true);
        toast('已重新探测 Harness 工具', 'ok');
        return;
      }
      const hTest = e.target.closest && e.target.closest('[data-harness-test]');
      if (hTest) {
        const hid = hTest.getAttribute('data-harness-id') || '';
        const cmdInput = $('#harnessCmd_' + hid);
        const cmd = (cmdInput && cmdInput.value) ? cmdInput.value : hTest.getAttribute('data-harness-test');
        hTest.disabled = true;
        const old = hTest.innerHTML;
        hTest.innerHTML = '测试中…';
        try {
          const r = await api('/api/harness/test', { method: 'POST', body: { harness: hid, cmd } });
          if (r.ok) toast('连通正常（' + Math.round((r.durationMs || 0) / 1000) + 's）', 'ok');
          else toast('不可用：' + (r.reason || '未知原因'), 'err');
          const box = hTest.closest('.harness-item');
          if (box) {
            const st = box.querySelector('.harness-status');
            if (st) {
              st.textContent = r.ok ? '连通正常' : ('不可用 · ' + (r.reason || '失败'));
              st.style.color = r.ok ? 'var(--ok)' : 'var(--danger)';
            }
          }
        } catch (err) { toast('测试失败：' + err.message, 'err'); }
        hTest.innerHTML = old;
        hTest.disabled = false;
        return;
      }
      if (el('#btnSaveDispatch')) {
        try {
          await api('/api/settings', {
            method: 'POST', body: {
              dispatch_channel: $('#set_dispatch_channel').value,
              cli_command: $('#set_cli_command').value,
              api_base_url: $('#set_api_base_url').value,
              api_model: $('#set_api_model').value,
              api_key: $('#set_api_key').value
            }
          });
          toast('派发设置已保存', 'ok'); refreshAll('settings');
        } catch (err) { toast(err.message, 'err'); }
        return;
      }
      if (el('#btnSavePrompts')) {
        try {
          await api('/api/settings', {
            method: 'POST', body: {
              prompt_continue: $('#set_prompt_continue').value,
              prompt_implement: $('#set_prompt_implement').value,
              prompt_review: $('#set_prompt_review').value
            }
          });
          toast('提示词模板已保存', 'ok');
        } catch (err) { toast(err.message, 'err'); }
        return;
      }
      // 数据管理
      if (el('#btnExport')) {
        try {
          const data = await api('/api/export');
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'Projennial-backup-' + todayStr() + '.json';
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          toast('备份已导出', 'ok');
        } catch (err) { toast(err.message, 'err'); }
        return;
      }
      if (el('#btnImport')) {
        const inp = document.createElement('input');
        inp.type = 'file'; inp.accept = '.json';
        inp.onchange = async () => {
          const f = inp.files && inp.files[0];
          if (!f) return;
          try {
            const txt = await f.text();
            const j = JSON.parse(txt);
            const r = await api('/api/import', { method: 'POST', body: j });
            toast('已导入 ' + r.imported + ' 条记录', 'ok');
            refreshAll();
          } catch (err) { toast('导入失败：' + err.message, 'err'); }
        };
        inp.click();
        return;
      }
      if (el('#btnOpenData')) {
        // 以前这里只弹一句提示、什么都不打开。改为请本机服务用系统文件管理器定位到真实数据目录；
        // 非本机访问（手机/局域网）服务端会 403，错误里带着路径，用户仍能手动打开。
        try {
          const r = await api('/api/system/open-data-dir', { method: 'POST' });
          toast('已打开数据目录：' + r.path, 'ok');
        } catch (err) { toast(err.message, 'err'); }
        return;
      }
      if (el('#btnClearDemo')) {
        confirmModal('清空示例数据', '将删除所有标记为「示例」的项目与任务（含其扫描记录）。你自己创建的数据不受影响。', async () => {
          try {
            const r = await api('/api/demo/clear', { method: 'POST' });
            toast('已清空 ' + r.deletedProjects + ' 个示例项目、' + r.deletedTasks + ' 条示例任务', 'ok');
            refreshAll();
          } catch (err) { toast(err.message, 'err'); }
        }, '确定清空');
        return;
      }
    });

    // 输入类事件（防抖）
    let timer = null;
    let memTimer = null;
    document.addEventListener('input', (e) => {
      const id = e.target.id;
      if (id === 'memSearch') {
        clearTimeout(memTimer);
        const val = e.target.value;
        memTimer = setTimeout(() => { state.memory.q = val; renderMemory(); }, 250);
        return;
      }
      if (id === 'memLibQ') {
        clearTimeout(memTimer);
        const val = e.target.value;
        memTimer = setTimeout(() => { state.memory.libQ = val; renderMemory(); }, 250);
        return;
      }
      if (id === 'insText') {
        state.inspiration.draft = e.target.value;
        saveInspirationDraft(e.target.value);
        reportDshHold();
        const cnt = $('#insCount');
        if (cnt) cnt.textContent = e.target.value.length + ' / 8000';
        return;
      }
      if (id === 'meetText' || id === 'meetTitle' || id === 'meetDate' || id === 'meetAttendees') {
        const gs = state.gantt;
        const md = (gs.meetingDraft && gs.meetingDraft.projectId === gs.projectId) ? gs.meetingDraft : (gs.meetingDraft = newMeetingDraft(gs.projectId));
        if (id === 'meetText') {
          md.text = e.target.value;
          const cnt = $('#meetCount');
          if (cnt) cnt.textContent = e.target.value.length + ' / 30000';
          reportDshHold();
        }
        if (id === 'meetTitle') md.title = e.target.value;
        if (id === 'meetDate') md.date = e.target.value;
        if (id === 'meetAttendees') md.attendees = e.target.value;
        saveMeetingDraft();
        return;
      }
      if (id === 'fbContent') {
        state.feedback.draft = e.target.value;
        const fbCnt = $('#fbCount');
        if (fbCnt) fbCnt.textContent = String(e.target.value.length);
        reportDshHold();
        return;
      }
      if (id === 'consultInput') {
        state.consult.question = e.target.value;
        const cc = $('#consultCount');
        if (cc) cc.textContent = String(e.target.value.length) + ' / 500';
        return;
      }
      if (id === 'fProjectKw' || id === 'fCommitQ' || id === 'fCommitAuthor') {
        clearTimeout(timer);
        const val = e.target.value;
        timer = setTimeout(() => {
          if (id === 'fProjectKw') { state.filters.projectKeyword = val; renderProjects(); }
          else {
            if (id === 'fCommitQ') state.filters.commitQuery = val;
            if (id === 'fCommitAuthor') state.filters.commitAuthor = val;
            refreshAll('commits');
          }
        }, 380);
      }
    });
    document.addEventListener('change', (e) => {
      const id = e.target.id;
      if (id === 'set_ui_lang') {
        const v = uiLangSetting(e.target.value);
        api('/api/settings', { method: 'POST', body: { ui_lang: v } }).then(() => {
          try { localStorage.setItem('pm_ui_lang', v); } catch (err) { }
          location.reload();
        }).catch((err) => { toast('保存失败：' + err.message, 'err'); });
        return;
      }
      if (id === 'memTool') { state.memory.filterTool = e.target.value; renderMemory(); return; }
      if (id === 'memKind') { state.memory.filterKind = e.target.value; renderMemory(); return; }
      if (id === 'memScope') { state.memory.filterScope = e.target.value; renderMemory(); return; }
      if (id === 'fProjectPri') { state.filters.projectPriority = e.target.value; renderProjects(); }
      if (id === 'fProjectTeam') {
        state.filters.projectTeam = e.target.value;
        const g = (state.groups || []).find(x => String(x.id) === String(state.filters.projectGroup || ''));
        if (state.filters.projectGroup && (!g || (e.target.value && String(g.team_id || '') !== e.target.value))) state.filters.projectGroup = '';
        renderProjects();
      }
      if (id === 'fProjectGroup') { state.filters.projectGroup = e.target.value; renderProjects(); }
      if (id === 'fCommitProj') { state.filters.commitProject = e.target.value; refreshAll('commits'); }
      if (id === 'fCommitFrom') { state.filters.commitFrom = e.target.value; refreshAll('commits'); }
      if (id === 'fCommitTo') { state.filters.commitTo = e.target.value; refreshAll('commits'); }
      if (id === 'qProject') {
        state.queueProject = e.target.value;
        rememberHotProject(e.target.value);
        state.queueOverview = '';
        refreshAll('queue');
      }
      if (id === 'archProject') {
        state.architecture.projectId = e.target.value;
        rememberHotProject(e.target.value);
        state.architecture.record = null;
        state.architecture.mdPreview = null;
        state.architecture.prompt = '';
        refreshAll('architecture');
      }
      if (id === 'anProject') {
        state.analysis.projectId = e.target.value;
        rememberHotProject(e.target.value);
        state.analysis.record = null;
        state.analysis.ctxPreview = null;
        state.analysis.prompt = '';
        refreshAll('analysis');
      }
      if (id === 'insHint') state.inspiration.hint = e.target.value;
      const insCheckId = e.target && e.target.getAttribute ? e.target.getAttribute('data-ins-check') : null;
      if (insCheckId) {
        if (!state.inspiration.batchBusy) {
          const tid = String(insCheckId);
          const list = Array.isArray(state.inspiration.selected) ? state.inspiration.selected.slice() : [];
          const idx = list.indexOf(tid);
          if (e.target.checked && idx < 0) list.push(tid);
          if (!e.target.checked && idx >= 0) list.splice(idx, 1);
          state.inspiration.selected = list;
          renderInspiration();
        }
        return;
      }
      if (id === 'insSelectAll') {
        if (!state.inspiration.batchBusy) {
          state.inspiration.selected = e.target.checked
            ? inspTaskList(state.inspiration.projectId || '', state.inspiration.tab).map(t => String(t.id))
            : [];
          renderInspiration();
        }
        return;
      }
      if (id === 'insHint') state.inspiration.hint = e.target.value;
      if (id === 'insProject') { state.inspiration.projectId = e.target.value; state.inspiration.selected = []; rememberHotProject(e.target.value); renderInspiration(); }
      if (id === 'consultProject') {
        state.consult.projectId = e.target.value;
        state.consult.result = null;
        state.consult.error = '';
        rememberHotProject(e.target.value);
        renderConsult();
        return;
      }
      if (id === 'planProject') {
        state.gantt.projectId = e.target.value;
        rememberHotProject(e.target.value);
        state.gantt.taskForm = null;
        state.gantt.openMeetingId = '';
        state.gantt.selection = {};
        state.gantt.meetingDraft = newMeetingDraft(e.target.value);
        try { localStorage.removeItem('pm_meet_draft'); } catch (err) { }
        refreshAll('gantt');
        return;
      }
      if (id === 'meetFile') { importMeetingFile(e.target); return; }
      const meetChk = e.target && e.target.getAttribute ? e.target.getAttribute('data-meet-change') : '';
      if (meetChk) {
        const mid = e.target.getAttribute('data-meet-id') || '';
        const gs = state.gantt;
        const rec = (gs.meetings || []).find(m => String(m.id) === String(mid));
        if (rec) {
          const valid = (rec.changes || []).filter(c => c.state !== 'applied' && c.target_exists !== false);
          const cur = Array.isArray(gs.selection && gs.selection[mid]) ? gs.selection[mid].slice() : valid.map(c => String(c.id));
          const idx = cur.indexOf(String(meetChk));
          if (e.target.checked === false) { if (idx >= 0) cur.splice(idx, 1); }
          else if (idx < 0) cur.push(String(meetChk));
          gs.selection = gs.selection || {};
          gs.selection[mid] = cur;
          renderGantt();
        }
        return;
      }
      if (PROJECT_SORT_SELECT_IDS.indexOf(id) >= 0) {
        setProjectSort(e.target.value);
        if (id === 'insProjectSort') renderInspiration();
        else if (id === 'qProjectSort') renderQueue();
        else if (id === 'archProjectSort') renderArchitecture();
        else if (id === 'anProjectSort') renderAnalysis();
      }
    });

    // 灵感输入框：Enter 提交，Ctrl/Cmd + Enter 插入换行；ESC 关闭
    document.addEventListener('keydown', (e) => {
      if (e.target && e.target.id === 'consultInput' && e.key === 'Enter') {
        if (e.isComposing || e.keyCode === 229) return; // 输入法选词中，回车只确认候选
        if (e.ctrlKey || e.metaKey) { e.preventDefault(); insertConsultNewline(e.target); return; }
        if (e.shiftKey || e.altKey) return; // Shift/Alt + Enter 保留原生换行，不提交
        e.preventDefault();
        submitConsult();
        return;
      }
      if (e.target && e.target.id === 'insText' && e.key === 'Enter') {
        if (e.isComposing || e.keyCode === 229) return; // 输入法选词中，回车只确认候选
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          insertInspirationNewline(e.target);
          return;
        }
        if (e.shiftKey || e.altKey) return; // Shift/Alt + Enter 保留浏览器原生换行，不提交
        e.preventDefault();
        submitInspiration();
        return;
      }
      if (e.key === 'Escape') {
        if (state.navOrderEditing) { setNavOrderEditing(false); return; }
        if ($('#drawerHost').innerHTML) $('#drawerHost').innerHTML = '';
        if ($('#modalHost').innerHTML) $('#modalHost').innerHTML = '';
      }
    });
  }

  // ---------------- 主题 ----------------
  const THEME_META_COLORS = {
    perennial: '#102E27', oled: '#000000', eyecare: '#1A1F1C', cyber: '#0A0616',
    midnight: '#0B1220', light: '#F2F4F8', sepia: '#F5EFE6'
  };
  // 「跟随系统」不是一个具体配色：按操作系统的 prefers-color-scheme 在既有主题间自动切换
  // （浅色 → 极简浅色 light；深色 → 年轮 perennial）。切换无需刷新，data-theme 直接改。
  const THEME_AUTO = 'auto';
  const THEME_AUTO_PAIR = { dark: 'perennial', light: 'light' };
  let systemThemeMedia = null;

  function systemPrefersDark() {
    try { return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches; }
    catch (e) { return false; }
  }
  /** 设置值 → 实际生效的 data-theme（auto 时看系统当前深浅） */
  function resolvedTheme(id) {
    if (id !== THEME_AUTO) return id;
    return systemPrefersDark() ? THEME_AUTO_PAIR.dark : THEME_AUTO_PAIR.light;
  }
  function themeIsLight(id) {
    const eff = resolvedTheme(id);
    return eff === 'light' || eff === 'sepia';
  }
  function paintTheme(id) {
    const eff = resolvedTheme(id);
    document.documentElement.setAttribute('data-theme', eff);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_META_COLORS[eff] || '#102E27');
    return eff;
  }
  // 系统浅 / 深色切换时：matchMedia 的 change 事件直接改 data-theme（不刷新、不重启）
  function watchSystemTheme() {
    if (systemThemeMedia || typeof window.matchMedia !== 'function') return;
    try { systemThemeMedia = window.matchMedia('(prefers-color-scheme: dark)'); } catch (e) { return; }
    const onChange = () => {
      if (state.theme !== THEME_AUTO) return;
      const eff = paintTheme(THEME_AUTO);
      toast('已随系统切换到「' + themeName(eff) + '」主题', 'ok');
    };
    if (typeof systemThemeMedia.addEventListener === 'function') systemThemeMedia.addEventListener('change', onChange);
    else if (typeof systemThemeMedia.addListener === 'function') systemThemeMedia.addListener(onChange);
  }
  function applyTheme(id, persist) {
    state.theme = id;
    paintTheme(id);
    try { localStorage.setItem('pm_theme', id); } catch (e) { }
    if (persist) {
      api('/api/settings', { method: 'POST', body: { theme: id } }).then(() => {
        toast('已切换到「' + themeName(id) + '」主题', 'ok');
        if (state.view === 'settings') renderSettings();
      }).catch(() => { });
    }
  }
  function themeName(id) {
    if (id === THEME_AUTO) return '跟随系统';
    const t = (state.themes || []).find(x => x.id === id);
    return t ? t.name : id;
  }

  // ---------------- 初始化 ----------------
  async function init() {
    watchSystemTheme();
    // 先应用本地缓存主题，避免闪烁
    let cached = null;
    try { cached = localStorage.getItem('pm_theme'); } catch (e) { }
    if (cached) { state.theme = cached; paintTheme(cached); }
    // 导航顺序同样先用本地缓存，随后以服务端 settings.nav_order 为准
    let cachedNav = null;
    try { cachedNav = localStorage.getItem('pm_nav_order'); } catch (e) { }
    if (cachedNav) applyNavOrder(cachedNav);
    // 界面语言设置同样先用本地缓存（服务端 bootstrap 回来后以服务端值为准）
    let cachedUiLang = null;
    try { cachedUiLang = localStorage.getItem('pm_ui_lang'); } catch (e) { }
    if (cachedUiLang) { state.uiLang = uiLangSetting(cachedUiLang); state.lang = resolveUiLang(state.uiLang); }

    // 恢复上次未提交的灵感草稿（抽屉隐藏 / 重新加载后，已输入的文字还在）
    const savedInspDraft = readInspirationDraft();
    if (savedInspDraft) state.inspiration.draft = savedInspDraft;
    // 恢复本机保存的咨询历史（最多 6 条；不自动展开旧回答，点击最近咨询即可回看）
    state.consult.history = readConsultHistory();
    // 恢复会议纪要未提交草稿（含导入的文件名与会议信息）
    const savedMeetDraft = readMeetingDraft();
    if (savedMeetDraft) state.gantt.meetingDraft = Object.assign(newMeetingDraft(savedMeetDraft.projectId || ''), savedMeetDraft);
    if (!state.gantt.meetingDraft.date) state.gantt.meetingDraft.date = todayStr();

    // 热点项目：同源 localStorage 先还原（bootstrap 回来后若没有，再用服务端 settings.hot_project_id）
    state.hotProjectId = readHotProject();
    // 项目选择框排序：同源 localStorage 先还原（bootstrap 回来后若没有合法缓存，再用服务端 settings.project_sort 兜底）
    const cachedProjectSort = readProjectSort();
    const hasCachedProjectSort = PROJECT_SORT_OPTIONS.some(o => o.id === cachedProjectSort);
    state.projectSort = normalizeProjectSort(cachedProjectSort);

    // URL 参数：便于无交互场景定位视图与主题（不污染主流程）
    const qp = new URLSearchParams(location.search);
    const urlView = qp.get('view');
    const urlTheme = qp.get('theme');
    const urlViewValid = !!urlView && DEFAULT_NAV_ORDER.indexOf(urlView) >= 0;
    // 默认落地页跟随导航顺序的第 1 位（未保存顺序 → 总览）；显式 ?view= 优先
    state.view = urlViewValid ? urlView : landingViewFor(cachedNav);
    if (urlTheme) {
      state.theme = urlTheme; paintTheme(urlTheme);
    }

    initNavGrips();
    bindEvents();
    // 首屏先用缓存里的顺序定位视图（只切高亮与显隐，不拉数据），bootstrap 返回后再以服务端为准
    applyViewChrome(state.view);
    bindPeerEvents();

    try {
      const b = await api('/api/bootstrap');
      state.themes = b.themes || [];
      state.settings = b.settings || {};
      state.cap = b.cap || {};
      state.auth = b.auth || null;
      state.teams = b.teams || [];
      if (b.version) renderSidebarVersion(b.version);
      if (!state.hotProjectId) {
        state.hotProjectId = String(state.settings.hot_project_id || '');
        if (state.hotProjectId) writeHotProject(state.hotProjectId);
      }
      if (!hasCachedProjectSort && state.settings.project_sort) {
        state.projectSort = normalizeProjectSort(state.settings.project_sort);
        writeProjectSort(state.projectSort);
      }
      // 界面语言：settings.ui_lang（默认 auto = 跟随系统）；解析后翻译 DOM
      state.uiLang = uiLangSetting(state.settings.ui_lang);
      state.lang = resolveUiLang(state.uiLang);
      try { localStorage.setItem('pm_ui_lang', state.uiLang); } catch (e) { }
      applyUiLang();
      if (!cached && !urlTheme && state.settings.theme) applyTheme(state.settings.theme, false);
      // 服务端值为准：有顺序用顺序；空 = 未设置（默认顺序，落地总览），同时清掉陈旧缓存
      if (state.settings.nav_order) {
        applyNavOrder(state.settings.nav_order);
        cacheNavOrder();
      } else {
        applyNavOrder(DEFAULT_NAV_ORDER);
        clearCachedNavOrder();
      }
      applyPermissionUi();
      // 未显式指定 ?view=、且加载期间用户没手动切页时，首屏落在当前顺序的第 1 位
      if (!urlViewValid && !userPickedView) state.view = landingViewFor(state.settings.nav_order);
      if (state.auth && state.auth.permissions && !viewAllowed(state.view)) {
        const firstOk = firstAllowedView();
        if (firstOk) state.view = firstOk;
      }
    } catch (e) {
      setOnline(false);
      toast('无法连接本地服务，请确认已启动 node server/server.js', 'err');
      applyUiLang();
    }
    // 左下角版本号（bootstrap 未带版本时向 /api/health 兜底）+ 更新检查；均不阻塞首屏
    if (!state.update.current) {
      api('/api/health').then((h) => renderSidebarVersion(h && h.version)).catch(() => { });
    }
    refreshUpdateInfo();
    // 加载期间用户已经点过导航：那次点击已切换视图并拉取数据，不再重复切换
    if (userPickedView) return;
    // 切到目标视图（触发 .hide 切换与 nav/tab active 状态）
    switchView(state.view);
    // 9 个 Tab/侧栏的未读徽标：10s 轮询一次 /api/peer/status（静默失败，不阻塞首屏）
    startPeerBadgePolling();
  }

  // 用户活动回传：DSH 悬浮窗据此重置「无操作自动隐藏」计时。
  // 只在 PM 被嵌进 DSH 抽屉时（两层 iframe）启用；直接打开 / 桌面端不发任何广播。
  (function reportActivityToDsh() {
    if (!dshBridgeNested()) return;
    let last = 0;
    const report = () => {
      const now = Date.now();
      if (now - last < 300) return;
      last = now;
      try {
        window.top.postMessage({ source: DSH_BRIDGE_SOURCE, type: 'pm:activity' }, '*');
      } catch (e) { }
    };
    ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach((name) => {
      window.addEventListener(name, report, { capture: true, passive: true });
    });
  })();

  // DSH 抽屉自动隐藏的「保持显示」状态（pm:drawer-hold）。
  // 外层只有确认「光标确实离开、且没有输入文字」时才隐藏；跨源 iframe 里读不到焦点、
  // 指针和输入框，所以由内页主动上报三项：
  //   focus   —— 焦点（文字光标）还在内页里；
  //   pointer —— 鼠标光标还在内页里；
  //   text    —— 灵感输入框里已有未提交文字（含语音输入转写出来的字）。
  // 任一项为真，外层就保持抽屉显示，不丢用户已输入内容。
  let dshHoldSig = '';
  let dshPointerIn = false;
  function reportDshHold() {
    if (!dshBridgeNested()) return;
    const ta = document.getElementById('insText');
    const fbTa = document.getElementById('fbContent');
    const meetTa = document.getElementById('meetText');
    const text = (ta ? String(ta.value || '') : String((state.inspiration && state.inspiration.draft) || '')) +
      (fbTa ? String(fbTa.value || '') : String((state.feedback && state.feedback.draft) || '')) +
      (meetTa ? String(meetTa.value || '') : String((state.gantt && state.gantt.meetingDraft && state.gantt.meetingDraft.text) || ''));
    const hold = {
      focus: typeof document.hasFocus === 'function' ? !!document.hasFocus() : false,
      pointer: !!dshPointerIn,
      text: text.length > 0
    };
    const sig = (hold.focus ? '1' : '0') + (hold.pointer ? '1' : '0') + (hold.text ? '1' : '0');
    if (sig === dshHoldSig) return;
    dshHoldSig = sig;
    try {
      window.top.postMessage({ source: DSH_BRIDGE_SOURCE, type: 'pm:drawer-hold', hold: hold }, '*');
    } catch (e) { }
  }
  (function reportDshHoldEvents() {
    if (!dshBridgeNested()) return;
    let laterTimer = 0;
    const later = () => {
      if (laterTimer) return;
      laterTimer = setTimeout(() => { laterTimer = 0; reportDshHold(); }, 60);
    };
    window.addEventListener('focus', reportDshHold);
    window.addEventListener('blur', later);
    document.addEventListener('focusin', reportDshHold, true);
    document.addEventListener('focusout', later, true);
    document.addEventListener('visibilitychange', reportDshHold);
    document.addEventListener('pointermove', () => { if (!dshPointerIn) { dshPointerIn = true; reportDshHold(); } }, { capture: true, passive: true });
    document.addEventListener('pointerdown', () => { if (!dshPointerIn) { dshPointerIn = true; reportDshHold(); } }, { capture: true, passive: true });
    document.addEventListener('pointerenter', () => { if (!dshPointerIn) { dshPointerIn = true; reportDshHold(); } }, true);
    document.addEventListener('pointerleave', (e) => {
      if (e.target !== document.documentElement) return;
      if (dshPointerIn) { dshPointerIn = false; reportDshHold(); }
    }, true);
    // 焦点可能被外层页面拿走而不在本页触发事件（例如点了 DSH 侧栏）；低频重算兜底
    setInterval(reportDshHold, 1500);
    reportDshHold();
  })();

  bindGanttPlanEvents();

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
