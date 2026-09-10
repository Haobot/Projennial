/* ============================================================
   app.js —— ProjectMonitor 前端
   架构：数据层(api) → 计算层(selectors) → 渲染层(renderX)
   铁律：渲染函数之间严禁互调，统一由 refreshAll() 单向调度
   ============================================================ */
(function () {
  'use strict';

  // ---------------- 状态 ----------------
  const state = {
    view: 'dashboard',
    theme: 'oled',
    settings: {},
    themes: [],
    dashboard: null,
    projects: [],
    tasks: [],
    commits: { total: 0, items: [] },
    commitStats: null,
    nightRuns: [],
    filters: {
      projectKeyword: '',
      projectPriority: '',
      commitQuery: '',
      commitProject: '',
      commitAuthor: '',
      commitFrom: '',
      commitTo: '',
      taskStatus: ''
    },
    detail: null,       // 当前打开的抽屉任务
    promptState: { style: 'continue', prompt: '', result: null },
    loading: false,
    online: true
  };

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
  function nfmt(n) { return (n || 0).toLocaleString('zh-CN'); }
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
  async function api(path, options) {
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
      if (!j.ok) throw new Error(j.error || ('HTTP ' + res.status));
      setOnline(true);
      return j.data;
    } catch (e) {
      if (String(e.message).includes('Failed to fetch') || String(e.message).includes('NetworkError')) setOnline(false);
      throw e;
    }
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
      filter: '<path d="M3 4h18l-7 8v7l-4-2v-5L3 4z"/>'
    };
    return P + (M[name] || '') + '</svg>';
  }

  function emptyState(text, btnHtml) {
    return '<div class="empty">' +
      '<svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9h18M8 14h8"/></svg>' +
      '<div class="empty-text">' + esc(text) + '</div>' + (btnHtml || '') + '</div>';
  }

  // ---------------- 统一刷新入口（唯一调度点）----------------
  async function refreshAll(view) {
    const v = view || state.view;
    state.loading = true;
    try {
      if (v === 'dashboard') {
        state.dashboard = await api('/api/dashboard');
        state.projects = state.dashboard.projects || [];
        renderDashboard();
      } else if (v === 'projects') {
        state.projects = await api('/api/projects');
        renderProjects();
      } else if (v === 'commits') {
        const qs = buildCommitQuery();
        const [c, s, p] = await Promise.all([
          api('/api/commits?' + qs),
          api('/api/commits/stats'),
          api('/api/projects')
        ]);
        state.commits = c; state.commitStats = s; state.projects = p;
        renderCommits();
      } else if (v === 'tasks') {
        const [t, p] = await Promise.all([api('/api/tasks'), api('/api/projects')]);
        state.tasks = t; state.projects = p;
        renderTasks();
      } else if (v === 'settings') {
        const [s, n] = await Promise.all([api('/api/settings'), api('/api/night/runs')]);
        state.settings = s; state.nightRuns = n;
        renderSettings();
      }
    } catch (e) {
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
  function switchView(v) {
    state.view = v;
    $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === v));
    $$('.tab-item').forEach(n => n.classList.toggle('active', n.dataset.view === v));
    ['dashboard', 'projects', 'commits', 'tasks', 'settings'].forEach(k => {
      const el = $('#view-' + k);
      if (el) el.classList.toggle('hide', k !== v);
    });
    const main = $('#mainScroll');
    if (main) main.scrollTop = 0;
    refreshAll(v);
  }

  // ---------------- 渲染：总览 ----------------
  function renderDashboard() {
    const d = state.dashboard;
    if (!d) return;
    const host = $('#view-dashboard');
    const st = d.stats || {};

    let html = '';
    // 页面头
    html += '<div class="page-head"><div>' +
      '<div class="page-title">总览</div>' +
      '<div class="page-sub">今天是 ' + todayStr() + ' · 共 ' + st.projectCount + ' 个项目</div>' +
      '</div><div class="head-actions">' +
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

    host.innerHTML = html;
  }

  function statCard(ic, n, label, foot) {
    return '<div class="glass stat glass-hover">' +
      '<div class="stat-ico">' + icon(ic, 17) + '</div>' +
      '<div class="stat-num">' + nfmt(n) + '</div>' +
      '<div class="stat-label">' + esc(label) + '</div>' +
      '<div class="stat-foot">' + esc(foot || '') + '</div></div>';
  }

  // ---------------- 渲染：项目 ----------------
  function renderProjects() {
    const host = $('#view-projects');
    const kw = state.filters.projectKeyword.toLowerCase();
    const pr = state.filters.projectPriority;
    let list = state.projects || [];
    if (kw) list = list.filter(p => (p.name + ' ' + (p.folder_path || '') + ' ' + (p.tags || '')).toLowerCase().includes(kw));
    if (pr) list = list.filter(p => p.priority === pr);

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">项目</div>' +
      '<div class="page-sub">共 ' + (state.projects || []).length + ' 个项目' + (list.length !== state.projects.length ? '，筛选出 ' + list.length + ' 个' : '') + '</div>' +
      '</div><div class="head-actions">' +
      '<button class="btn btn-sm" id="btnScanAll">' + icon('scan', 15) + ' 扫描全部</button>' +
      '<button class="btn btn-primary btn-sm" id="btnNewProject">' + icon('plus', 15) + ' 新增项目</button>' +
      '</div></div>';

    html += '<div class="searchbar">' +
      '<div style="position:relative;flex:1;min-width:180px;display:flex;align-items:center">' +
      '<span style="position:absolute;left:11px;color:var(--text-3);display:flex">' + icon('search', 16) + '</span>' +
      '<input class="input" id="fProjectKw" style="padding-left:36px" placeholder="搜索项目名 / 路径 / 标签" value="' + esc(state.filters.projectKeyword) + '">' +
      '</div>' +
      '<select class="select" id="fProjectPri"><option value="">全部优先级</option>' +
      ['P0', 'P1', 'P2'].map(p => '<option value="' + p + '"' + (state.filters.projectPriority === p ? ' selected' : '') + '>' + p + '</option>').join('') +
      '</select></div>';

    if (!list.length) {
      html += '<div class="glass card">' + emptyState(
        (state.projects || []).length ? '没有匹配的项目' : '还没有配置项目',
        '<button class="btn btn-primary btn-sm" id="btnNewProject2">' + icon('plus', 15) + ' 新增第一个项目</button>'
      ) + '</div>';
      host.innerHTML = html;
      return;
    }

    html += '<div class="grid grid-cards">';
    list.forEach(p => {
      const hc = num(p.health) >= 80 ? 'var(--ok)' : num(p.health) >= 60 ? 'var(--info)' : num(p.health) >= 40 ? 'var(--warn)' : 'var(--danger)';
      const recent = p.recent_files || [];
      html += '<div class="glass proj-card glass-hover">' +
        '<div class="proj-top">' +
        '<div class="proj-name ellipsis">' + esc(p.name) + '</div>' +
        '<span class="pill pill-' + (p.priority === 'P0' ? 'p0' : p.priority === 'P1' ? 'p1' : 'p2') + '">' + esc(p.priority) + '</span>' +
        '<div class="proj-actions">' +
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
    });
    html += '</div>';
    host.innerHTML = html;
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
      (state.projects || []).map(p => '<option value="' + esc(p.id) + '"' + (state.filters.commitProject === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') +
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
      host.innerHTML = html;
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
    host.innerHTML = html;
  }

  // ---------------- 渲染：任务 ----------------
  function renderTasks() {
    const host = $('#view-tasks');
    const today = todayStr();
    let list = state.tasks || [];
    const fs = state.filters.taskStatus;

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">任务调度</div>' +
      '<div class="page-sub">共 ' + list.length + ' 个任务 · 点击任务卡片生成提示词并派发</div>' +
      '</div><div class="head-actions">' +
      '<button class="btn btn-sm" id="btnNightRun">' + icon('clock', 15) + ' 立即模拟夜间执行</button>' +
      '<button class="btn btn-primary btn-sm" id="btnNewTask">' + icon('plus', 15) + ' 新建任务</button>' +
      '</div></div>';

    if (fs) list = list.filter(t => t.status === fs);

    const cols = [
      { key: 'todo', title: '待办', color: 'var(--text-3)' },
      { key: 'doing', title: '进行中', color: 'var(--info)' },
      { key: 'done', title: '已完成', color: 'var(--ok)' },
      { key: 'blocked', title: '阻塞', color: 'var(--danger)' }
    ];

    html += '<div class="kanban">';
    cols.forEach(col => {
      const items = list.filter(t => (t.status || 'todo') === col.key);
      html += '<div class="glass kb-col">' +
        '<div class="kb-head"><span style="width:8px;height:8px;border-radius:50%;background:' + col.color + '"></span>' +
        '<span class="kb-title">' + col.title + '</span><span class="spacer"></span>' +
        '<span class="kb-count">' + items.length + '</span></div>';
      if (!items.length) {
        html += '<div class="muted" style="text-align:center;padding:18px 4px;font-size:12px">暂无</div>';
      }
      items.forEach(t => {
        const overdue = t.status !== 'done' && t.due && t.due < today;
        html += '<div class="task-card" data-open-task="' + esc(t.id) + '">' +
          '<div class="task-title">' + esc(t.title) + '</div>' +
          '<div class="task-meta">' +
          '<span class="pill pill-' + (t.priority === 'P0' ? 'p0' : t.priority === 'P1' ? 'p1' : 'p2') + '">' + esc(t.priority || 'P2') + '</span>' +
          '<span class="pill">' + esc(t.project_name || '') + '</span>' +
          (num(t.run_count) > 0 ? '<span class="pill pill-accent">已执行 ' + num(t.run_count) + ' 次</span>' : '') +
          '</div>' +
          (t.due ? '<div class="task-due' + (overdue ? ' overdue' : '') + '">' + (overdue ? '已逾期 ' + Math.abs(daysDiff(t.due, today)) + ' 天 · ' : '截止 ') + esc(t.due) + '</div>' : '') +
          '</div>';
      });
      html += '</div>';
    });
    html += '</div>';

    if (!state.tasks || !state.tasks.length) {
      html = '<div class="page-head"><div><div class="page-title">任务调度</div></div></div>' +
        '<div class="glass card">' + emptyState('还没有任务', '<button class="btn btn-primary btn-sm" id="btnNewTask2">' + icon('plus', 15) + ' 新建第一个任务</button>') + '</div>';
    }
    host.innerHTML = html;
  }

  // ---------------- 渲染：设置 ----------------
  function renderSettings() {
    const host = $('#view-settings');
    const s = state.settings || {};
    const ths = state.themes || [];
    const on = (v) => String(v) === '1' || v === true || v === 'true';

    let html = '<div class="page-head"><div>' +
      '<div class="page-title">设置</div>' +
      '<div class="page-sub">主题 · 扫描 · 夜间调度 · AI 派发 · 数据</div></div></div>';

    // 外观
    html += '<div class="glass set-group"><div class="set-title">' + icon('wand', 17) + '外观</div>' +
      '<div class="set-desc">液态玻璃风格，切换即时生效并自动保存。默认纯黑主题。</div>' +
      '<div class="theme-grid">';
    const tpv = {
      oled: ['#7C5CFF', '#2d0a3d'], eyecare: ['#6FB98F', '#2a3020'], cyber: ['#FF2E88', '#00E5FF'],
      midnight: ['#3B82F6', '#1c2a4d'], light: ['#2563EB', '#E8DEFF'], sepia: ['#A16207', '#F2E4D0']
    };
    ths.forEach(t => {
      const c = tpv[t.id] || [t.color, t.color];
      html += '<div class="theme-card' + (state.theme === t.id ? ' active' : '') + '" data-theme-pick="' + esc(t.id) + '">' +
        '<div class="theme-preview" style="background:' + (t.dark ? '#0d0d12' : '#F2F4F8') + ';--tp1:' + c[0] + ';--tp2:' + c[1] + '"></div>' +
        '<div class="theme-name">' + esc(t.name) + (t.dark ? '' : '') + '</div>' +
        '<div class="theme-desc">' + esc(t.desc) + '</div>' +
        (state.theme === t.id ? '<div class="theme-check"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg></div>' : '') +
        '</div>';
    });
    html += '</div></div>';

    // 扫描
    html += '<div class="glass set-group"><div class="set-title">' + icon('scan', 17) + '自动扫描</div>' +
      '<div class="set-desc">定时扫描各项目文件夹与 git 仓库，刷新进展、最近修改与运行状态，并把结论记录下来。</div>' +
      swRow('scan_enabled', '启用自动扫描', '服务运行期间按间隔自动扫描', on(s.scan_enabled)) +
      inpRow('scan_interval_min', '扫描间隔（分钟）', s.scan_interval_min || 30, 'number') +
      inpRow('scan_max_files', '单项目文件上限', s.scan_max_files || 20000, 'number') +
      '<div class="field mt8"><label class="field-label">忽略的目录（逗号分隔）</label>' +
      '<input class="input" id="set_scan_exclude" value="' + esc(s.scan_exclude || '') + '"></div>' +
      '<div class="row mt8"><button class="btn btn-primary btn-sm" id="btnSaveScan">' + icon('save', 15) + ' 保存扫描设置</button>' +
      '<button class="btn btn-sm" id="btnScanNow">' + icon('scan', 15) + ' 立即扫描全部</button></div>' +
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
      '<button class="btn btn-sm" id="btnNightRun2">' + icon('play', 15) + ' 立即模拟夜间执行</button>' +
      '</div>';

    if (state.nightRuns && state.nightRuns.length) {
      html += '<div class="mt16"><div class="field-label">最近执行记录</div>';
      state.nightRuns.slice(0, 5).forEach(r => {
        html += '<div class="today-item" style="margin-top:6px">' +
          '<span class="today-dot" style="background:' + (num(r.failed) > 0 ? 'var(--warn)' : 'var(--ok)') + '"></span>' +
          '<div class="today-main"><div class="today-title">' + esc(r.trigger === 'night' ? '夜间自动' : '手动模拟') + ' · ' + esc(r.started_at) + '</div>' +
          '<div class="today-meta"><span>扫描 ' + num(r.scanned_projects) + ' 个项目</span><span>派发 ' + num(r.executed_tasks) + ' 个任务</span>' +
          '<span style="color:var(--ok)">成功 ' + num(r.succeeded) + '</span>' +
          (num(r.failed) > 0 ? '<span style="color:var(--danger)">失败 ' + num(r.failed) + '</span>' : '') +
          '</div></div></div>';
      });
      html += '</div>';
    }
    html += '</div>';

    // AI Harness 探测器（异步填充）
    html += '<div class="glass set-group"><div class="set-title">' + icon('chip', 17) + 'AI Harness 探测器</div>' +
      '<div class="set-desc"><b>ProjectMonitor 不自己写代码。</b>它负责决定做什么、组装上下文、生成提示词，然后把执行交给本机最强的 AI 编码 Harness —— 这些工具内置的 Agent 循环、上下文压缩、代码库索引与错误恢复远强于自建执行器。下面列出本机已探测到的 Harness，点「选用」即可一键接入。</div>' +
      '<div id="harnessBox"><div class="empty">正在探测本机已安装的 AI 编码工具…</div></div>' +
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

    host.innerHTML = html;
    loadSvcInfo();
    loadHarnessPanel();
  }

  /** 异步探测本机 AI Harness 并渲染面板（探测要跑 where/--version，不能阻塞首屏） */
  async function loadHarnessPanel() {
    const box = $('#harnessBox');
    if (!box) return;
    let data = null;
    try { data = await api('/api/harness'); } catch (e) {
      box.innerHTML = '<div class="empty">探测失败：' + esc(e.message) + '</div>';
      return;
    }
    const items = data.items || [];
    const installed = items.filter(x => x.installed);
    const missing = items.filter(x => !x.installed);

    let h = '';
    if (!installed.length) {
      h += '<div class="empty">未检测到已安装的 AI 编码 CLI。可安装其一后点上方刷新：' +
        '<div class="mono" style="margin-top:8px;font-size:12px">npm i -g @anthropic-ai/claude-code</div></div>';
    }
    for (const it of installed) {
      const cur = data.current && data.current.cliCommand;
      h += '<div class="harness-item" style="border:1px solid var(--stroke);border-radius:12px;padding:12px 14px;margin-bottom:10px">' +
        '<div class="row" style="justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">' +
        '<div>' +
        '<div style="font-weight:600;font-size:14px">' + esc(it.name) + ' <span class="muted" style="font-weight:400;font-size:12px">· ' + esc(it.vendor) + '</span></div>' +
        '<div class="muted" style="font-size:12px;margin-top:3px">' + esc(it.version || '版本未知') + '</div>' +
        '<div class="muted" style="font-size:11.5px;margin-top:2px;word-break:break-all">' + esc(it.binPath || '') + '</div>' +
        '</div>' +
        '<div class="harness-status" style="font-size:12px;color:var(--ok)">已安装</div>' +
        '</div>';
      for (const t of (it.templates || [])) {
        const isCur = cur && cur === t.cmd;
        h += '<div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--stroke)">' +
          '<div style="font-size:12.5px;font-weight:500">' + esc(t.label) + (isCur ? ' <span style="color:var(--ok)">·当前</span>' : '') + '</div>' +
          '<div class="mono" style="font-size:11.5px;margin:5px 0;padding:6px 8px;background:var(--surface-2);border-radius:6px;word-break:break-all">' +
          esc(t.cmd) + (t.stdin ? ' <span style="color:var(--accent)">&lt;&lt; 提示词经管道传入</span>' : '') + '</div>' +
          '<div class="muted" style="font-size:11.5px;margin-bottom:7px">' + esc(t.note || '') + '</div>' +
          '<div class="row" style="gap:8px">' +
          '<button class="btn btn-sm btn-primary" data-harness-use="' + esc(t.cmd) + '" data-harness-id="' + esc(it.id) + '">选用</button>' +
          '<button class="btn btn-sm" data-harness-test="' + esc(t.cmd) + '" data-harness-id="' + esc(it.id) + '">测试连通</button>' +
          '</div></div>';
      }
      h += '</div>';
    }
    if (missing.length) {
      h += '<div class="muted" style="font-size:12px;margin-top:12px">未安装：' +
        missing.map(m => esc(m.name)).join(' · ') + '</div>';
    }
    box.innerHTML = h;
  }

  function chanOpts(cur) {
    const m = [['manual', '仅生成提示词（默认，零风险）'], ['cli', '本机 AI 命令行工具'], ['api', '模型 API 直连']];
    return m.map(x => '<option value="' + x[0] + '"' + (cur === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('');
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
      if (el) el.innerHTML = '版本 ' + esc(h.version) + ' · Node ' + esc(h.node) + '<br>已运行 ' + h.uptime + ' 秒<br>数据目录 <span class="mono">' + esc(h.rootDir) + '</span>';
    } catch (e) { }
  }

  // ---------------- 弹窗：项目编辑 ----------------
  function openProjectModal(project) {
    const isEdit = !!project;
    const p = project || {};
    const html = '<div class="scrim" id="scrim"><div class="modal">' +
      '<div class="modal-head"><span class="modal-title">' + (isEdit ? '编辑项目' : '新增项目') + '</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="mClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="field"><label class="field-label">项目名称 *</label><input class="input" id="p_name" placeholder="例如：防散光眼镜验配系统" value="' + esc(p.name || '') + '"></div>' +
      '<div class="field"><label class="field-label">文件夹路径 *</label>' +
      '<div class="row"><input class="input mono" id="p_path" placeholder="C:\\Users\\...\\my-project" value="' + esc(p.folder_path || '') + '">' +
      '<button class="btn btn-sm" id="p_validate" type="button">校验</button></div>' +
      '<div class="hint" id="p_pathHint">填写项目的本地绝对路径，服务会扫描该目录的文件变更与 git 状态（只读，不会修改）。</div></div>' +
      '<div class="field"><label class="field-label">仓库地址</label><input class="input" id="p_repo" placeholder="https://gitee.com/user/repo.git" value="' + esc(p.repo_url || '') + '"></div>' +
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
        priority: $('#p_priority').value,
        status: $('#p_status').value,
        category: $('#p_category').value.trim(),
        tags: $('#p_tags').value.trim(),
        goal: $('#p_goal').value.trim(),
        next_action: $('#p_next').value.trim(),
        scan_enabled: $('#p_scan').checked ? 1 : 0
      };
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
  function openTaskModal(task) {
    const isEdit = !!task;
    const t = task || {};
    const html = '<div class="scrim" id="scrim"><div class="modal">' +
      '<div class="modal-head"><span class="modal-title">' + (isEdit ? '编辑任务' : '新建任务') + '</span>' +
      '<span class="spacer"></span><button class="btn btn-icon btn-sm" id="mClose" aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="field"><label class="field-label">任务标题 *</label><input class="input" id="t_title" placeholder="要做什么" value="' + esc(t.title || '') + '"></div>' +
      '<div class="field"><label class="field-label">所属项目 *</label><select class="select" id="t_project">' +
      (state.projects || []).map(p => '<option value="' + esc(p.id) + '"' + ((t.project_id || '') === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') +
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
      [['todo', '待办'], ['doing', '进行中'], ['done', '已完成'], ['blocked', '阻塞']]
        .map(x => '<option value="' + x[0] + '"' + ((t.status || 'todo') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') +
      '</select></div>' +
      '<div class="field"><label class="field-label">到期日</label><input class="input" type="date" id="t_due" value="' + esc(t.due || '') + '"></div>' +
      '</div>' +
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
    const t = (state.tasks || []).find(x => x.id === taskId) ||
      ((await api('/api/tasks').catch(() => [])) || []).find(x => x.id === taskId);
    if (!t) return toast('任务不存在', 'err');
    const proj = (state.projects || []).find(p => p.id === t.project_id) || {};
    state.detail = t;
    state.promptState = { style: 'continue', prompt: '', result: null };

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
      '<select class="select" id="chSelect" style="width:auto;font-size:14px">' + chanOpts(state.settings.dispatch_channel || 'manual') + '</select>' +
      '<button class="btn btn-primary btn-sm" id="btnDispatch">' + icon('play', 15) + ' 执行</button>' +
      '</div>' +
      '<div class="hint mt8">「执行」会按所选通道真正派发。默认「仅生成提示词」不做任何外部调用；命令行与 API 通道需在设置中配置后才会真正执行。</div>' +

      '<div id="resultArea"></div>' +

      (t.session_id ? '<div class="card-head mt16">' + icon('chip', 17) + '<span class="card-title">Harness 会话</span><span class="spacer"></span>' +
        '<button class="btn btn-sm" id="btnCopySession">' + icon('copy', 15) + ' 复制会话 ID</button></div>' +
        '<div class="result-box">' + esc(t.session_id) + '</div>' +
        '<div class="hint mt8">这是 Harness 侧的会话 ID。Zcode 的任务列表按项目目录归类，可在对应工作区下找到本次执行；需要接着上次继续时，把它作为 --resume 的参数即可。</div>' : '') +

      (t.last_result ? '<div class="card-head mt16">' + icon('clock', 17) + '<span class="card-title">上次执行结果</span><span class="spacer"></span>' +
        '<button class="btn btn-sm" id="btnWriteBack">' + icon('save', 15) + ' 写回下一步计划</button></div>' +
        '<div class="result-box">' + esc(t.last_result) + '</div>' : '') +

      '<div class="row mt16" style="flex-wrap:wrap">' +
      '<button class="btn btn-sm" id="btnEditTask">' + icon('edit', 15) + ' 编辑任务</button>' +
      '<button class="btn btn-sm" id="btnMarkDone">' + icon('check', 15) + ' 标记完成</button>' +
      '<button class="btn btn-sm" id="btnMarkDoing">' + icon('play', 15) + ' 标记进行中</button>' +
      '</div>' +
      '</div></div>';
    $('#drawerHost').innerHTML = html;

    const close = () => { $('#drawerHost').innerHTML = ''; };
    $('#dClose').onclick = close;
    $('#dscrim').onclick = (e) => { if (e.target.id === 'dscrim') close(); };

    async function loadPrompt(style) {
      state.promptState.style = style;
      $$('#styleSeg button').forEach(b => b.classList.toggle('active', b.dataset.style === style));
      $('#promptBox').value = '正在生成…';
      try {
        const r = await api('/api/tasks/' + t.id + '/prompt', { method: 'POST', body: { style } });
        state.promptState.prompt = r.prompt;
        $('#promptBox').value = r.prompt;
      } catch (e) { $('#promptBox').value = '生成失败：' + e.message; }
    }
    loadPrompt('continue');

    $$('#styleSeg button').forEach(b => { b.onclick = () => loadPrompt(b.dataset.style); });

    $('#btnCopyPrompt').onclick = async () => {
      const txt = $('#promptBox').value;
      try {
        await navigator.clipboard.writeText(txt);
        toast('提示词已复制到剪贴板', 'ok');
      } catch (e) {
        $('#promptBox').removeAttribute('readonly');
        $('#promptBox').select();
        toast('请按 Ctrl+C 复制', 'info');
      }
    };

    const btnCopySession = $('#btnCopySession');
    if (btnCopySession) btnCopySession.onclick = async () => {
      try {
        await navigator.clipboard.writeText(String(t.session_id || ''));
        toast('会话 ID 已复制到剪贴板', 'ok');
      } catch (e) {
        toast('复制失败，请手动选中文本复制', 'info');
      }
    };

    $('#btnDispatch').onclick = async () => {
      const btn = $('#btnDispatch');
      btn.disabled = true; btn.textContent = '执行中…';
      $('#resultArea').innerHTML = '<div class="card-head mt16">' + icon('play', 17) + '<span class="card-title">执行结果</span></div>' +
        '<div class="result-box">执行中，请稍候…</div>';
      try {
        const r = await api('/api/tasks/' + t.id + '/dispatch', {
          method: 'POST',
          body: { style: state.promptState.style, channel: $('#chSelect').value }
        });
        state.promptState.result = r.result;
        // 派发接口会回传更新后的任务，同步会话 ID 以便本次抽屉内直接可见
        if (r.task && r.task.session_id) t.session_id = r.task.session_id;
        const okk = r.result && r.result.ok;
        $('#resultArea').innerHTML = '<div class="card-head mt16">' + icon(okk ? 'check' : 'alert', 17) +
          '<span class="card-title">执行结果</span><span class="spacer"></span>' +
          '<span class="pill ' + (okk ? 'pill-ok' : 'pill-danger') + '">' + (okk ? '成功' : '失败') + '</span>' +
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
        $('#resultArea').innerHTML = '<div class="result-box" style="color:var(--danger)">派发失败：' + esc(e.message) + '</div>';
        toast('派发失败：' + e.message, 'err');
      } finally {
        btn.disabled = false; btn.innerHTML = icon('play', 15) + ' 执行';
      }
    };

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
  }

  function statusLabel(s) {
    return { todo: '待办', doing: '进行中', done: '已完成', blocked: '阻塞' }[s] || s || '待办';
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
    $$('.nav-item').forEach(n => n.addEventListener('click', () => switchView(n.dataset.view)));
    $$('.tab-item').forEach(n => n.addEventListener('click', () => switchView(n.dataset.view)));

    // 全局点击委托
    document.addEventListener('click', async (e) => {
      const t = e.target;
      const el = (sel) => t.closest ? t.closest(sel) : null;

      // 新增项目
      if (el('#btnNewProject') || el('#btnNewProject2')) { openProjectModal(null); return; }
      if (el('#btnNewTask') || el('#btnNewTask2')) {
        if (!(state.projects || []).length) { try { state.projects = await api('/api/projects'); } catch (err) { } }
        if (!(state.projects || []).length) return toast('请先创建至少一个项目', 'err');
        openTaskModal(null); return;
      }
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
      const ot = el('[data-open-task]');
      if (ot) { openTaskDrawer(ot.dataset.openTask); return; }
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
          toast('夜间轮次完成：扫描 ' + rec.scanned_projects + ' 个项目，成功 ' + rec.succeeded + '、失败 ' + rec.failed, 'ok');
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
      const hTest = e.target.closest && e.target.closest('[data-harness-test]');
      if (hTest) {
        const cmd = hTest.getAttribute('data-harness-test');
        const hid = hTest.getAttribute('data-harness-id') || '';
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
          a.download = 'ProjectMonitor-backup-' + todayStr() + '.json';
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
        toast('数据目录：项目根目录下的 data 文件夹', 'info');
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
    document.addEventListener('input', (e) => {
      const id = e.target.id;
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
      if (id === 'fProjectPri') { state.filters.projectPriority = e.target.value; renderProjects(); }
      if (id === 'fCommitProj') { state.filters.commitProject = e.target.value; refreshAll('commits'); }
      if (id === 'fCommitFrom') { state.filters.commitFrom = e.target.value; refreshAll('commits'); }
      if (id === 'fCommitTo') { state.filters.commitTo = e.target.value; refreshAll('commits'); }
    });

    // ESC 关闭
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if ($('#drawerHost').innerHTML) $('#drawerHost').innerHTML = '';
        if ($('#modalHost').innerHTML) $('#modalHost').innerHTML = '';
      }
    });
  }

  // ---------------- 主题 ----------------
  function applyTheme(id, persist) {
    state.theme = id;
    document.documentElement.setAttribute('data-theme', id);
    try { localStorage.setItem('pm_theme', id); } catch (e) { }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', id === 'light' ? '#F2F4F8' : id === 'sepia' ? '#F5EFE6' : '#000000');
    if (persist) {
      api('/api/settings', { method: 'POST', body: { theme: id } }).then(() => {
        toast('已切换到「' + themeName(id) + '」主题', 'ok');
        if (state.view === 'settings') renderSettings();
      }).catch(() => { });
    }
  }
  function themeName(id) {
    const t = (state.themes || []).find(x => x.id === id);
    return t ? t.name : id;
  }

  // ---------------- 初始化 ----------------
  async function init() {
    // 先应用本地缓存主题，避免闪烁
    let cached = null;
    try { cached = localStorage.getItem('pm_theme'); } catch (e) { }
    if (cached) { state.theme = cached; document.documentElement.setAttribute('data-theme', cached); }

    // URL 参数：便于无交互场景定位视图与主题（不污染主流程）
    const qp = new URLSearchParams(location.search);
    const urlView = qp.get('view');
    const urlTheme = qp.get('theme');
    if (urlView && ['dashboard', 'projects', 'commits', 'tasks', 'settings'].indexOf(urlView) >= 0) state.view = urlView;
    if (urlTheme) { state.theme = urlTheme; document.documentElement.setAttribute('data-theme', urlTheme); }

    bindEvents();

    try {
      const b = await api('/api/bootstrap');
      state.themes = b.themes || [];
      state.settings = b.settings || {};
      if (!cached && !urlTheme && state.settings.theme) applyTheme(state.settings.theme, false);
    } catch (e) {
      setOnline(false);
      toast('无法连接本地服务，请确认已启动 node server/server.js', 'err');
    }
    // 切到目标视图（触发 .hide 切换与 nav/tab active 状态）
    switchView(state.view);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
