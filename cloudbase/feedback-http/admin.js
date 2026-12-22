(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const STATUS = {
    new: { label: '待处理', cls: 'fba-st-new' },
    doing: { label: '处理中', cls: 'fba-st-doing' },
    done: { label: '已解决', cls: 'fba-st-done' },
    ignored: { label: '已忽略', cls: 'fba-st-ignored' }
  };
  const STATUS_KEYS = ['new', 'doing', 'done', 'ignored'];
  const PRIO = { '': '未分级', p0: 'P0 紧急', p1: 'P1 高', p2: 'P2 普通', p3: 'P3 低' };
  const SOURCE = { web: '网页控制台', dsh: 'DSH 插件' };
  const TAB_LABELS = { all: '全部反馈', new: '待处理', doing: '处理中', done: '已解决', ignored: '已忽略' };

  const state = {
    items: [], total: 0, loaded: false, loading: false, error: '',
    q: '', status: 'all', source: 'all', priority: 'all', sort: 'newest',
    selected: new Set(), activeId: null, draft: null, origDraft: null,
    dirty: false, saving: false, bulkBusy: false, lastLoaded: null,
    adminToken: '', errorStatus: 0
  };
  const TOKEN_KEY = 'pm_fbadmin_token';
  let pendingConfirm = null;
  let toastTimer = null;

  function storedToken() { try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function storeToken(v) { try { if (v) sessionStorage.setItem(TOKEN_KEY, v); else sessionStorage.removeItem(TOKEN_KEY); } catch (e) { } }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"\']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }
  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
  function statusOf(it) { return STATUS[it && it.status] ? it.status : 'new'; }
  function sourceOf(it) { return it && it.source === 'dsh' ? 'dsh' : 'web'; }

  async function request(url, opts) {
    const init = Object.assign({}, opts || {});
    if (init.body !== undefined && typeof init.body !== 'string') {
      init.body = JSON.stringify(init.body);
      init.headers = Object.assign({ 'Content-Type': 'application/json' }, init.headers || {});
    }
    const headers = Object.assign({}, init.headers || {});
    if (state.adminToken) headers.Authorization = 'Bearer ' + state.adminToken;
    init.headers = headers;
    let r;
    try { r = await fetch(url, init); }
    catch (e) { throw new Error('无法连接反馈管理服务：' + ((e && e.message) || e)); }
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok || !j || j.ok !== true) {
      const err = new Error((j && j.error) || ('请求失败（HTTP ' + r.status + '）'));
      err.status = r.status;
      throw err;
    }
    return j.data;
  }

  function counts() {
    const c = { all: state.items.length, new: 0, doing: 0, done: 0, ignored: 0, web: 0, dsh: 0 };
    for (const it of state.items) {
      const s = statusOf(it); c[s] = (c[s] || 0) + 1;
      const so = sourceOf(it); c[so] = (c[so] || 0) + 1;
    }
    return c;
  }

  function filtered() {
    const q = state.q.trim().toLowerCase();
    let arr = state.items.slice();
    if (q) {
      arr = arr.filter((it) => [it.content, it.admin_note, (it.tags || []).join(' '), SOURCE[sourceOf(it)] || '']
        .join(' ').toLowerCase().includes(q));
    }
    if (state.status !== 'all') arr = arr.filter((it) => statusOf(it) === state.status);
    if (state.source !== 'all') arr = arr.filter((it) => sourceOf(it) === state.source);
    if (state.priority !== 'all') {
      if (state.priority === 'none') arr = arr.filter((it) => !it.priority);
      else arr = arr.filter((it) => it.priority === state.priority);
    }
    const po = { p0: 0, p1: 1, p2: 2, p3: 3, '': 4 };
    if (state.sort === 'oldest') arr.sort((a, b) => num(a.created_at_ms) - num(b.created_at_ms));
    else if (state.sort === 'priority') arr.sort((a, b) => (po[a.priority || ''] == null ? 4 : po[a.priority || '']) - (po[b.priority || ''] == null ? 4 : po[b.priority || '']) || num(b.created_at_ms) - num(a.created_at_ms));
    else arr.sort((a, b) => num(b.created_at_ms) - num(a.created_at_ms));
    return arr;
  }

  function fmtTime(ms) {
    try { return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false }); } catch (e) { return ''; }
  }

  function renderNotice() {
    const el = $('#faNotice');
    if (!state.error) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    if (state.errorStatus === 404) {
      el.innerHTML = '<b>管理接口未启用</b>　请确认云托管环境变量 <code>FEEDBACK_ADMIN_TOKEN</code> 已配置并重新部署。 <button class="btn btn-sm" type="button" id="faRetry">重试</button>';
    } else {
      el.innerHTML = '<b>加载失败</b>　' + esc(state.error) + ' <button class="btn btn-sm" type="button" id="faRetry">重试</button>';
    }
    const retry = $('#faRetry'); if (retry) retry.onclick = () => load(true);
  }

  function renderStats() {
    const c = counts();
    const defs = ['all', 'new', 'doing', 'done', 'ignored'];
    $('#faStats').innerHTML = defs.map((k) => {
      const hint = k === 'all' ? ('网页 ' + c.web + ' · DSH ' + c.dsh) : '';
      return '<button type="button" class="fba-stat glass glass-hover' + (state.status === k ? ' is-on' : '') + '" data-stat="' + k + '" aria-pressed="' + (state.status === k) + '">' +
        '<span class="fba-stat-label">' + TAB_LABELS[k] + '</span>' +
        '<span class="fba-stat-num">' + (c[k] || 0) + '</span>' +
        (hint ? '<span class="fba-stat-hint">' + hint + '</span>' : '') + '</button>';
    }).join('');
  }

  function renderTabs() {
    const c = counts();
    const defs = ['all', 'new', 'doing', 'done', 'ignored'];
    $('#faTabs').innerHTML = defs.map((k) => '<button type="button" role="tab" class="fba-tab' + (state.status === k ? ' is-on' : '') + '" data-status-tab="' + k + '" aria-selected="' + (state.status === k) + '">' + TAB_LABELS[k] + ' <em>' + (c[k] || 0) + '</em></button>').join('');
  }

  function cardHtml(it) {
    const id = esc(it.id);
    const st = statusOf(it);
    const p = it.priority || '';
    const sel = state.selected.has(it.id) ? ' is-selected' : '';
    const act = state.activeId === it.id ? ' is-active' : '';
    let tags = '';
    const list = Array.isArray(it.tags) ? it.tags : [];
    list.slice(0, 4).forEach((t) => { tags += '<span class="fba-tag">' + esc(t) + '</span>'; });
    if (list.length > 4) tags += '<span class="fba-tag-more">+' + (list.length - 4) + '</span>';
    const note = it.admin_note ? '<span class="fba-note-prev">备注：' + esc(it.admin_note) + '</span>' : '';
    return '<article class="fba-card glass' + sel + act + '" data-card="' + id + '">' +
      '<label class="fba-card-check"><input type="checkbox" data-select="' + id + '" aria-label="选择这条反馈"' + (state.selected.has(it.id) ? ' checked' : '') + '></label>' +
      '<button class="fba-card-main" type="button" data-open="' + id + '" aria-label="查看反馈详情">' +
        '<span class="fba-card-head">' +
          '<span class="fba-badge ' + STATUS[st].cls + '">' + STATUS[st].label + '</span>' +
          (p && PRIO[p] ? '<span class="fba-badge fba-' + esc(p) + '">' + PRIO[p] + '</span>' : '') +
          '<span class="fba-source">' + (SOURCE[sourceOf(it)] || SOURCE.web) + '</span>' +
          '<time class="fba-time">' + esc(it.created_at || '') + '</time>' +
        '</span>' +
        '<span class="fba-card-content">' + esc(it.content || '') + '</span>' +
        ((tags || note) ? '<span class="fba-card-foot">' + tags + note + '</span>' : '') +
      '</button>' +
      '</article>';
  }

  function renderList() {
    const arr = filtered();
    const loading = state.loading && !state.loaded && !state.error;
    $('#faLoading').hidden = !loading;
    if (loading) {
      $('#faResultCount').textContent = '正在读取反馈…';
      $('#faLoadedAt').textContent = '';
      $('#faList').innerHTML = '';
      $('#faEmpty').hidden = true;
      return;
    }
    if (state.error && !state.loaded) {
      $('#faResultCount').textContent = '读取失败';
      $('#faList').innerHTML = '';
      $('#faEmpty').hidden = true;
      return;
    }
    const filteredOut = arr.length !== state.items.length;
    $('#faResultCount').textContent = filteredOut ? ('筛选后 ' + arr.length + ' / ' + state.items.length + ' 条') : ('共 ' + state.items.length + ' 条反馈');
    $('#faLoadedAt').textContent = state.lastLoaded ? ('已同步 ' + fmtTime(state.lastLoaded)) : '';
    $('#faList').innerHTML = arr.map(cardHtml).join('');
    const empty = arr.length === 0;
    $('#faEmpty').hidden = !empty;
    if (empty) {
      $('#faEmptyTitle').textContent = state.items.length === 0 ? '还没有反馈' : '没有匹配的反馈';
      $('#faEmptyText').textContent = state.items.length === 0 ? '当用户从网页控制台或 DSH 插件提交反馈后，会出现在这里。' : '试试换一个关键词，或清除筛选条件。';
      $('#faEmptyReset').hidden = state.items.length === 0;
    }
  }

  function renderBulk() {
    const n = state.selected.size;
    $('#faBulk').hidden = n === 0;
    $('#faBulkCount').textContent = '已选 ' + n + ' 条';
  }

  function renderSync() {
    const el = $('#faSync');
    if (state.loading) el.textContent = '正在同步…';
    else if (state.error) el.textContent = '同步失败';
    else if (state.lastLoaded) el.textContent = '已同步 ' + fmtTime(state.lastLoaded);
  }

  function renderAll() {
    renderNotice(); renderStats(); renderTabs(); renderList(); renderBulk(); renderSync();
  }

  async function load(silent) {
    if (state.loading) return;
    if (!state.adminToken) { showLogin(''); return; }
    state.loading = true;
    if (!state.loaded) renderAll(); else renderSync();
    try {
      const data = await request('/feedback/admin/list?limit=500');
      state.items = Array.isArray(data.items) ? data.items : [];
      state.total = num(data.total) || state.items.length;
      state.error = ''; state.errorStatus = 0; state.loaded = true; state.lastLoaded = new Date();
      const ids = new Set(state.items.map((x) => x.id));
      state.selected = new Set(Array.from(state.selected).filter((id) => ids.has(id)));
      if (state.activeId) {
        const still = state.items.find((x) => x.id === state.activeId);
        if (!still) hideDetail();
        else if (!state.dirty && !state.saving) { state.draft = draftFrom(still); state.origDraft = draftFrom(still); renderDetail(); }
      }
    } catch (err) {
      if (err && err.status === 401) { state.loading = false; logout('管理口令已失效，请重新登录。'); return; }
      state.errorStatus = Number((err && err.status) || 0);
      state.error = String((err && err.message) || err);
    } finally {
      state.loading = false;
      renderAll();
      if (state.activeId) renderDetail();
    }
    if (!silent && state.loaded) { /* first load or explicit refresh shows no toast */ }
  }

  function draftFrom(it) {
    return {
      status: statusOf(it),
      priority: it.priority || '',
      admin_note: it.admin_note || '',
      tags: Array.isArray(it.tags) ? it.tags.join(', ') : ''
    };
  }
  function draftEqual(a, b) { return !!a && !!b && a.status === b.status && a.priority === b.priority && a.admin_note === b.admin_note && a.tags === b.tags; }

  function tagList(text) {
    return Array.from(new Set(String(text || '').split(/[,，\n]/).map((s) => s.trim()).filter(Boolean)));
  }

  function updateDirtyUI() {
    state.dirty = !draftEqual(state.draft, state.origDraft);
    const el = $('#faDirty');
    if (el) { el.textContent = state.saving ? '保存中…' : (state.dirty ? '有未保存的修改' : '与云端已同步'); el.classList.toggle('is-dirty', state.dirty); }
    const b = $('#faSave');
    if (b) { b.disabled = !state.dirty || state.saving; b.textContent = state.saving ? '保存中…' : (state.dirty ? '保存更改' : '已保存'); }
  }

  function updateSegment() {
    $$('[data-pick-status]').forEach((b) => { const on = b.getAttribute('data-pick-status') === state.draft.status; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
  }

  function bindDetailEvents() {
    const close = $('#faClose'); if (close) close.onclick = () => closeDetail();
    $$('[data-pick-status]').forEach((b) => { b.onclick = () => { state.draft.status = b.getAttribute('data-pick-status'); updateSegment(); updateDirtyUI(); }; });
    const p = $('#faEditPriority'); if (p) p.onchange = () => { state.draft.priority = p.value; updateDirtyUI(); };
    const t = $('#faEditTags'); if (t) t.oninput = () => { state.draft.tags = t.value; updateDirtyUI(); };
    const n = $('#faEditNote'); if (n) n.oninput = () => { state.draft.admin_note = n.value; updateDirtyUI(); };
    const s = $('#faSave'); if (s) s.onclick = () => saveDetail();
    const d = $('#faDelete'); if (d) d.onclick = () => deleteActive();
  }

  function renderDetail() {
    const drawer = $('#faDrawer');
    if (!state.activeId) return;
    const it = state.items.find((x) => x.id === state.activeId);
    if (!it) { hideDetail(); return; }
    const d = state.draft || draftFrom(it);
    const st = STATUS[d.status] ? d.status : 'new';

    const seg = STATUS_KEYS.map((k) => '<button type="button" data-pick-status="' + k + '" class="' + (k === st ? 'is-on' : '') + '" aria-pressed="' + (k === st) + '">' + STATUS[k].label + '</button>').join('');
    const opt = ['', 'p0', 'p1', 'p2', 'p3'].map((k) => '<option value="' + k + '"' + ((d.priority || '') === k ? ' selected' : '') + '>' + PRIO[k] + '</option>').join('');
    let html = '<div class="fba-drawer-inner">' +
      '<div class="fba-drawer-head"><div><div class="fba-eyebrow">FEEDBACK DETAIL</div><h2 id="faDrawerTitle">反馈详情</h2></div><button class="fba-iconbtn" id="faClose" type="button" aria-label="关闭详情">×</button></div>' +
      '<div class="fba-drawer-scroll">' +
        '<div class="fba-detail-meta"><span class="fba-badge ' + STATUS[st].cls + '">' + STATUS[st].label + '</span>' +
          '<span class="fba-source">来源：' + (SOURCE[sourceOf(it)] || SOURCE.web) + '</span>' +
          (it.priority && PRIO[it.priority] ? '<span class="fba-badge fba-' + esc(it.priority) + '">' + PRIO[it.priority] + '</span>' : '') +
        '</div>' +
        '<div class="fba-meta-text">' + esc(it.created_at || '') + ' · id ' + esc(it.id) + '</div>' +
        '<div class="fba-original">' + esc(it.content || '') + '</div>' +
        '<div class="fba-field"><div class="fba-label">处理状态 <span>用于后台跟进</span></div><div class="fba-seg" role="group" aria-label="处理状态">' + seg + '</div></div>' +
        '<div class="fba-field"><label class="fba-label" for="faEditPriority">优先级</label><select class="select" id="faEditPriority">' + opt + '</select></div>' +
        '<div class="fba-field"><label class="fba-label" for="faEditTags">标签 <span>逗号分隔，最多 12 个</span></label><input class="input" id="faEditTags" value="' + esc(d.tags) + '" placeholder="例如：导出, 导入体验"></div>' +
        '<div class="fba-field"><label class="fba-label" for="faEditNote">内部备注 <span>仅管理台可见</span></label><textarea class="textarea" id="faEditNote" rows="5" maxlength="4000" placeholder="记录处理进展、决策或后续计划…">' + esc(d.admin_note) + '</textarea></div>' +
        '<div class="fba-meta-text">' + (it.updated_at ? ('最近更新 ' + esc(it.updated_at)) : '尚未更新过') + '</div>' +
      '</div>' +
      '<div class="fba-drawer-foot"><span class="fba-dirty" id="faDirty">与云端已同步</span><button class="btn btn-sm btn-danger" type="button" id="faDelete">删除</button><button class="btn btn-sm btn-primary" type="button" id="faSave">已保存</button></div>' +
    '</div>';
    drawer.innerHTML = html;
    bindDetailEvents();
    updateDirtyUI();
    updateSegment();
  }

  function openDetail(id) {
    const it = state.items.find((x) => x.id === id);
    if (!it) return;
    state.activeId = id;
    state.draft = draftFrom(it);
    state.origDraft = draftFrom(it);
    state.dirty = false; state.saving = false;
    renderDetail();
    $('#faScrim').hidden = false;
    $('#faDrawer').classList.add('is-open');
    $('#faDrawer').setAttribute('aria-hidden', 'false');
    document.body.classList.add('fba-modal-open');
    setTimeout(() => { const c = $('#faClose'); if (c) c.focus(); }, 80);
    renderList();
  }

  function hideDetail() {
    state.activeId = null; state.draft = null; state.origDraft = null; state.dirty = false; state.saving = false;
    $('#faScrim').hidden = true;
    $('#faDrawer').classList.remove('is-open');
    $('#faDrawer').setAttribute('aria-hidden', 'true');
    document.body.classList.remove('fba-modal-open');
    setTimeout(() => { if (!state.activeId) $('#faDrawer').innerHTML = ''; }, 320);
  }

  async function closeDetail() {
    if (state.saving) return;
    if (state.dirty) {
      const ok = await askConfirm({ title: '放弃未保存的修改？', text: '关闭详情后将丢失刚才编辑的状态、优先级、标签或备注。', confirmText: '放弃修改', danger: false });
      if (!ok) return;
    }
    hideDetail(); renderList();
  }

  async function saveDetail() {
    if (state.saving || !state.activeId || !state.draft) return;
    state.saving = true; updateDirtyUI();
    try {
      const payload = { id: state.activeId, status: state.draft.status, priority: state.draft.priority, admin_note: state.draft.admin_note, tags: tagList(state.draft.tags) };
      const updated = await request('/feedback/admin/update', { method: 'POST', body: payload });
      const idx = state.items.findIndex((x) => x.id === state.activeId);
      if (idx >= 0) state.items[idx] = updated;
      state.draft = draftFrom(updated); state.origDraft = draftFrom(updated);
      state.saving = false; state.dirty = false;
      renderStats(); renderTabs(); renderList(); renderBulk(); renderDetail(); renderSync();
      toast('已保存', 'ok');
    } catch (err) {
      state.saving = false; updateDirtyUI();
      toast('保存失败：' + ((err && err.message) || err), 'err');
    }
  }

  async function deleteActive() {
    if (!state.activeId) return;
    const id = state.activeId;
    const ok = await askConfirm({ title: '删除这条反馈？', text: '将从 CloudBase feedback 集合永久删除，无法恢复。', confirmText: '删除', danger: true });
    if (!ok) return;
    try {
      const r = await request('/feedback/admin/delete', { method: 'POST', body: { ids: [id] } });
      if (r.failed && r.failed.length) throw new Error('服务端未能删除该条反馈');
      state.items = state.items.filter((x) => x.id !== id);
      state.selected.delete(id);
      hideDetail(); renderAll();
      toast('已删除这条反馈', 'ok');
    } catch (err) { toast('删除失败：' + ((err && err.message) || err), 'err'); }
  }

  async function bulkSetStatus(status) {
    if (state.bulkBusy) return;
    const ids = Array.from(state.selected);
    if (!ids.length) return;
    state.bulkBusy = true;
    try {
      const results = await Promise.allSettled(ids.map((id) => request('/feedback/admin/update', { method: 'POST', body: { id, status } })));
      const bad = results.filter((r) => r.status === 'rejected').length;
      state.selected.clear(); state.bulkBusy = false;
      await load(true);
      toast(bad ? ('完成，但有 ' + bad + ' 条失败') : ('已把 ' + ids.length + ' 条反馈标为' + STATUS[status].label), bad ? 'err' : 'ok');
    } catch (err) { state.bulkBusy = false; toast('批量更新失败：' + ((err && err.message) || err), 'err'); }
  }

  async function bulkDelete() {
    if (state.bulkBusy) return;
    const ids = Array.from(state.selected);
    if (!ids.length) return;
    const ok = await askConfirm({ title: '删除 ' + ids.length + ' 条反馈？', text: '将从 CloudBase feedback 集合永久删除这些反馈，无法恢复。', confirmText: '全部删除', danger: true });
    if (!ok) return;
    state.bulkBusy = true;
    try {
      const r = await request('/feedback/admin/delete', { method: 'POST', body: { ids } });
      state.selected.clear(); state.bulkBusy = false;
      await load(true);
      toast(r.failed && r.failed.length ? ('删除完成，但有 ' + r.failed.length + ' 条失败') : ('已删除 ' + (r.deleted || 0) + ' 条反馈'), (r.failed && r.failed.length) ? 'err' : 'ok');
    } catch (err) { state.bulkBusy = false; toast('批量删除失败：' + ((err && err.message) || err), 'err'); }
  }

  function csvCell(v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }
  function exportCsv() {
    const arr = filtered();
    if (!arr.length) { toast('当前列表没有可导出的反馈', 'err'); return; }
    const header = ['id', 'created_at', 'source', 'status', 'priority', 'tags', 'content', 'admin_note', 'updated_at'];
    const lines = [header.map(csvCell).join(',')];
    for (const it of arr) {
      lines.push([it.id, it.created_at || '', sourceOf(it), statusOf(it), it.priority || '', (it.tags || []).join('; '), it.content || '', it.admin_note || '', it.updated_at || ''].map(csvCell).join(','));
    }
    const blob = new Blob([String.fromCharCode(0xFEFF) + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'projennial-feedback-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '') + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast('已导出 ' + arr.length + ' 条反馈', 'ok');
  }

  function clearFilters() {
    state.q = ''; state.status = 'all'; state.source = 'all'; state.priority = 'all'; state.sort = 'newest';
    $('#faSearch').value = ''; $('#faSource').value = 'all'; $('#faPriority').value = 'all'; $('#faSort').value = 'newest';
    renderAll();
  }

  function toast(msg, kind) {
    const el = $('#faToast');
    el.textContent = msg; el.dataset.kind = kind || 'ok'; el.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-show'), 2800);
  }

  function askConfirm(opts) {
    return new Promise((resolve) => {
      const dlg = $('#faConfirm');
      $('#faConfirmTitle').textContent = opts.title || '请确认';
      $('#faConfirmText').textContent = opts.text || '';
      $('#faConfirmOk').textContent = opts.confirmText || '确定';
      $('#faConfirmOk').className = 'btn btn-sm ' + (opts.danger ? 'btn-danger' : 'btn-primary');
      if (typeof dlg.showModal !== 'function') { resolve(window.confirm((opts.title || '') + '\n\n' + (opts.text || ''))); return; }
      dlg.returnValue = 'cancel';
      pendingConfirm = resolve;
      dlg.showModal();
    });
  }

  function showLogin(message) {
    const login = $('#faLogin'); if (login) login.hidden = false;
    $('#faMain').hidden = true;
    $('#faSync').hidden = true; $('#btnRefresh').hidden = true; $('#faLogout').hidden = true;
    const err = $('#faLoginError');
    if (err) { err.textContent = message || ''; err.hidden = !message; }
    const input = $('#faToken'); if (input) input.value = '';
    setTimeout(() => { const t = $('#faToken'); if (t) t.focus(); }, 30);
  }

  function showApp() {
    $('#faLogin').hidden = true;
    $('#faMain').hidden = false;
    $('#faSync').hidden = false; $('#btnRefresh').hidden = false; $('#faLogout').hidden = false;
    const err = $('#faLoginError'); if (err) err.hidden = true;
    const input = $('#faToken'); if (input) input.value = '';
  }

  function logout(message) {
    state.adminToken = ''; storeToken('');
    state.items = []; state.total = 0; state.loaded = false; state.loading = false; state.error = ''; state.errorStatus = 0; state.lastLoaded = null;
    state.selected = new Set(); state.activeId = null; state.draft = null; state.origDraft = null; state.dirty = false; state.saving = false; state.bulkBusy = false;
    hideDetail();
    showLogin(message || '');
    renderAll(); renderSync();
  }

  async function submitLogin(e) {
    if (e && e.preventDefault) e.preventDefault();
    const input = $('#faToken');
    const btn = $('#faLoginBtn');
    const errEl = $('#faLoginError');
    const token = String((input && input.value) || '').trim();
    if (!token) { if (errEl) { errEl.textContent = '请输入管理口令'; errEl.hidden = false; } if (input) input.focus(); return; }
    if (btn) btn.disabled = true;
    if (errEl) errEl.hidden = true;
    state.adminToken = token;
    try {
      await request('/feedback/admin/list?limit=1');
      storeToken(token); state.error = ''; state.errorStatus = 0;
      showApp();
      await load(false);
    } catch (err) {
      state.adminToken = ''; storeToken('');
      const m = err && err.status === 401 ? '管理口令不正确。' : (err && err.status === 404 ? '服务端尚未启用管理口令（FEEDBACK_ADMIN_TOKEN）。' : ('验证失败：' + ((err && err.message) || err)));
      if (errEl) { errEl.textContent = m; errEl.hidden = false; }
    } finally { if (btn) btn.disabled = false; }
  }

  function init() {
    $('#faLoginForm').addEventListener('submit', submitLogin);
    $('#faLogout').addEventListener('click', () => logout(''));
    $('#faConfirmCancel').addEventListener('click', () => $('#faConfirm').close('cancel'));
    $('#faConfirmOk').addEventListener('click', () => $('#faConfirm').close('ok'));
    $('#faConfirm').addEventListener('close', () => { if (pendingConfirm) { const f = pendingConfirm; pendingConfirm = null; f($('#faConfirm').returnValue === 'ok'); } });
    $('#faConfirm').addEventListener('click', (e) => { if (e.target === $('#faConfirm')) $('#faConfirm').close('cancel'); });
    $('#faSearch').addEventListener('input', (e) => { state.q = e.target.value; renderList(); });
    $('#faSource').addEventListener('change', (e) => { state.source = e.target.value; renderList(); });
    $('#faPriority').addEventListener('change', (e) => { state.priority = e.target.value; renderList(); });
    $('#faSort').addEventListener('change', (e) => { state.sort = e.target.value; renderList(); });
    $('#faTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-status-tab]'); if (!b) return; state.status = b.getAttribute('data-status-tab'); renderStats(); renderTabs(); renderList(); });
    $('#faStats').addEventListener('click', (e) => { const b = e.target.closest('[data-stat]'); if (!b) return; state.status = b.getAttribute('data-stat'); renderStats(); renderTabs(); renderList(); });
    $('#faList').addEventListener('click', (e) => { const b = e.target.closest('[data-open]'); if (b) openDetail(b.getAttribute('data-open')); });
    $('#faList').addEventListener('change', (e) => { const cb = e.target.closest('[data-select]'); if (!cb) return; const id = cb.getAttribute('data-select'); if (cb.checked) state.selected.add(id); else state.selected.delete(id); const art = cb.closest('.fba-card'); if (art) art.classList.toggle('is-selected', cb.checked); renderBulk(); });
    $('#faList').addEventListener('keydown', (e) => { const b = e.target.closest('[data-open]'); if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDetail(b.getAttribute('data-open')); } });
    $('#faBulk').addEventListener('click', (e) => { const b = e.target.closest('[data-bulk-status]'); if (b) bulkSetStatus(b.getAttribute('data-bulk-status')); });
    $('#faBulkDelete').addEventListener('click', bulkDelete);
    $('#faBulkClear').addEventListener('click', () => { state.selected.clear(); renderList(); renderBulk(); });
    $('#faScrim').addEventListener('click', closeDetail);
    $('#btnRefresh').addEventListener('click', () => load(true));
    $('#btnExport').addEventListener('click', exportCsv);
    $('#faEmptyReset').addEventListener('click', clearFilters);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.activeId && !$('#faConfirm').open) closeDetail(); });
    window.addEventListener('beforeunload', (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });
    renderAll();
    const saved = storedToken();
    if (saved) { state.adminToken = saved; showApp(); load(false); }
    else showLogin('');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
