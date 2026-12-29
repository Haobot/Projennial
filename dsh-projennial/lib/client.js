/**
 * dsh-projennial —— 客户端半侧（DSH 浏览器插件）。
 *
 * ⚠️ 这个文件是**手写的惰性 CJS factory**，不是构建产物：
 *    客户端模块系统只认「执行时调 window.__ModuleLoader__.load({id, factory})」这一个契约，
 *    factory(require) 返回模块导出表层，React 由外壳统一播种。
 *    所以这里不写 JSX（那需要构建），一律 React.createElement。改完必须重启 dsh。
 *
 * 它占两个官方插槽（都是 kind:'list'、replaceRisk:'none'，即公开留给第三方加的）：
 *   1. sidebar.footer.action —— 侧栏底部、设置按钮旁边的动作位，做成一键入口；
 *   2. shell.overlay        —— 横跨整个框架的浮动层（在各列之上、且在各列滚动容器之外），
 *                              放从右缘滑出的抽屉。用它而不是 portal 到 body，是因为
 *                              这一层就是为「自己的浮层」准备的，且天然点击穿透，
 *                              直到我的条目自己声明 pointer-events。
 *
 * 服务名必须是 'slots'（不是包名）—— 外部插件的 inject 认的是**服务名**。
 */

window.__ModuleLoader__.load({
  id: 'dsh-projennial',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;

    /** 浏览器侧需要的服务：插槽注册表就叫 'slots' */
    const inject = ['slots'];

    const STYLE_ID = 'pm-dsh-drawer-style';
    const LS_WIDTH = 'pm.dsh.drawer.width';
    const LS_OPEN = 'pm.dsh.drawer.open';
    const LS_MODE = 'pm.dsh.drawer.mode';
    const AUTO_HIDE_MS = 8000;
    const PM_URL = '/pm/';
    const MIN_W = 360;
    const DEFAULT_W = 520;

    /* ---------------- 界面语言（中文 / English，默认跟随系统） ----------------
     * 浏览器/系统语言决定初值；内嵌的 Projennial 应用把用户在设置里选定的
     * 生效语言经 postMessage（pm:ui-lang）发来后随之切换，两边保持一致。 */
    function systemWantsEn() {
      let langs = [];
      try {
        langs = (navigator.languages && navigator.languages.length) ? Array.from(navigator.languages) : [navigator.language || ''];
      } catch (e) { }
      for (let i = 0; i < langs.length; i++) {
        const t = String(langs[i] || '').toLowerCase();
        if (t.indexOf('zh') === 0) return false;
        if (t.indexOf('en') === 0) return true;
      }
      return langs.some(Boolean);
    }
    function L(zh, en) { return state.lang === 'en' ? en : zh; }

    /* ---------------- 共享状态（两个插槽是两棵组件树，用外部 store 串起来） ---------------- */
    const clampW = (n) => {
      const max = Math.max(MIN_W, window.innerWidth - 40);
      return Math.min(max, Math.max(MIN_W, Math.round(Number(n) || DEFAULT_W)));
    };
    const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
    const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* 隐私模式，忽略 */ } };

    /* ---------------- DSH 任务窗口桥（Projennial iframe → 原 DSH 窗口） ----------------
     * PM 的内嵌页在 127.0.0.1:<系统端口> 这个独立源上，无法直接调用 DSH 客户端服务。
     * 它用 window.top.postMessage 把「在目标工作区唤醒任务」发给本窗口（原 DSH 窗口），
     * 这里用 uiWorkspace / workspaces / sessions 定位工作区、创建或唤醒会话、切换并提交提示词。
     * 只认抽屉里那个内嵌 PM 页面的 window（bridgeInnerWin），其他 iframe 的消息一律忽略。
     */
    const BRIDGE_SOURCE = 'projectmonitor';
    let bridgeInnerWin = null;

    function errText(e) {
      return String((e && e.message) || e || L('未知错误', 'Unknown error'));
    }
    /** 比较用路径键：斜杠统一、去尾分隔符、Windows 风格忽略大小写。不用于展示。 */
    function normFolder(p) {
      let s = String(p == null ? '' : p).trim().replace(/\//g, '\\');
      while (s.length > 1 && s.endsWith('\\')) s = s.slice(0, -1);
      return s.toLowerCase();
    }
    /** 宿主解析器没给答案时的客户端兜底：按字符串完全相同优先，否则取最近的上级工作区。 */
    function findWorkspaceByPath(items, folderPath) {
      const target = normFolder(folderPath);
      if (!target) return null;
      const list = Array.isArray(items) ? items : [];
      for (const w of list) if (w && normFolder(w.path) === target) return w;
      let best = null, bestLen = -1;
      for (const w of list) {
        if (!w) continue;
        const base = normFolder(w.path);
        if (!base) continue;
        const prefix = base.endsWith('\\') ? base : base + '\\';
        if (target.startsWith(prefix) && base.length > bestLen) { best = w; bestLen = base.length; }
      }
      return best;
    }
    /** 读 DSH 会话的展示状态（只读；错误信息仅在会话已 retained 时可得）。 */
    function summarizeSession(sessions, sessionId) {
      const out = {
        sessionId: String(sessionId || ''), exists: false, running: false, blank: false,
        updatedAt: 0, title: '', lastAgentError: '', promptError: '', openState: ''
      };
      try {
        const list = sessions && sessions.list && typeof sessions.list.getSnapshot === 'function'
          ? sessions.list.getSnapshot() : null;
        const sum = list && list.byId ? list.byId[out.sessionId] : null;
        if (!sum) return out;
        out.exists = true;
        out.running = !!sum.running;
        out.blank = !!sum.blank;
        out.updatedAt = sum.updatedAt || 0;
        out.title = String(sum.title || (sum.projectionValues && sum.projectionValues.title) || '');
        try {
          const binding = typeof sessions.binding === 'function' ? sessions.binding(out.sessionId) : null;
          const snap = binding && binding.session && typeof binding.session.getSnapshot === 'function'
            ? binding.session.getSnapshot() : null;
          if (snap) {
            out.running = !!snap.running;
            out.blank = !!snap.blank;
            out.lastAgentError = snap.lastAgentError ? String(snap.lastAgentError) : '';
            out.promptError = snap.promptError && snap.promptError.error
              ? String(snap.promptError.error.message || snap.promptError.error.code || '') : '';
            out.openState = String(snap.openState || '');
          }
        } catch (e) { /* 没有 retained binding 时用列表状态即可 */ }
      } catch (e) { /* 返回默认值 */ }
      return out;
    }

    /**
     * 在 DSH 自己的窗口里唤醒 todo 对应的任务：
     *   1) 定位工作区（宿主给的优先；没有则在已有工作区里按目录匹配，再没有就用项目目录注册）；
     *   2) 该 todo 记录过的会话仍在同一工作区时唤醒它，否则在该工作区新建会话；
     *   3) uiWorkspace.openSession 切到该会话（原 DSH 窗口的主视图），重命名并提交提示词。
     * 只调用 DSH 的公开客户端服务，不调用 Projennial 的 dispatcher，也不自己跑子进程。
     */
    async function wakeDshTask(ctx, msg) {
      const req = msg || {};
      const workspaces = ctx && typeof ctx.get === 'function' ? ctx.get('workspaces') : null;
      const sessions = ctx && typeof ctx.get === 'function' ? ctx.get('sessions') : null;
      const uiWorkspace = ctx && typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : null;
      if (!workspaces || !sessions || !uiWorkspace) {
        return { ok: false, error: L('DSH 窗口的客户端服务尚未就绪，请稍后重试', 'The DSH window client service is not ready yet. Please try again shortly.') };
      }

      const prompt = String(req.prompt == null ? '' : req.prompt);
      const title = String(req.title == null ? '' : req.title).trim();
      const folderPath = String(req.folderPath == null ? '' : req.folderPath).trim();
      if (!prompt.trim()) return { ok: false, error: L('提示词为空，任务未启动', 'The prompt is empty; the task was not started') };
      if (!folderPath) return { ok: false, error: L('项目未配置文件夹路径，无法定位 DSH 工作区', 'This project has no folder path configured, so the DSH workspace cannot be located') };

      // 1) 工作区
      let ws = req.workspace && req.workspace.workspaceId ? req.workspace : null;
      let createdWorkspace = false;
      if (!ws) {
        let snapshot = null;
        try { snapshot = workspaces.list.getSnapshot(); } catch (e) { snapshot = null; }
        ws = findWorkspaceByPath(snapshot && snapshot.items, folderPath);
      }
      if (!ws) {
        try { ws = await workspaces.create({ path: folderPath }); createdWorkspace = true; }
        catch (e) { return { ok: false, error: L('无法定位或创建 DSH 工作区：', 'Unable to locate or create the DSH workspace: ') + errText(e) }; }
      }
      if (!ws || !ws.workspaceId) return { ok: false, error: L('DSH 工作区信息无效', 'The DSH workspace information is invalid') };

      // 2) 创建 / 唤醒该 todo 对应的任务会话
      let listState = null;
      try { listState = sessions.list.getSnapshot(); } catch (e) { listState = null; }
      let wsState = null;
      try { wsState = workspaces.list.getSnapshot(); } catch (e) { wsState = null; }
      const wanted = String(req.sessionId || '').trim();
      let reusedSession = false;
      let sessionId = '';
      if (wanted) {
        const summary = listState && listState.byId ? listState.byId[wanted] : null;
        const archived = wsState && Array.isArray(wsState.archivedSessionIds) ? wsState.archivedSessionIds : [];
        const listed = wsState && Array.isArray(wsState.items)
          ? wsState.items.find((x) => x.workspaceId === ws.workspaceId) : null;
        const inWorkspace = !!(listed && Array.isArray(listed.sessionIds) && listed.sessionIds.indexOf(wanted) >= 0);
        const sameCwd = !!(summary && summary.cwd && normFolder(summary.cwd) === normFolder(ws.path));
        if (summary && archived.indexOf(wanted) < 0 && (inWorkspace || sameCwd)) {
          sessionId = wanted;
          reusedSession = true;
        }
      }
      if (!sessionId) {
        try { sessionId = await sessions.create({ workspaceId: ws.workspaceId }); }
        catch (e) { return { ok: false, error: L('在 DSH 工作区创建新任务失败：', 'Failed to create a new task in the DSH workspace: ') + errText(e) }; }
      }
      const before = summarizeSession(sessions, sessionId);
      const base = {
        sessionId, workspaceId: ws.workspaceId, workspacePath: ws.path || '', workspaceTitle: ws.title || '',
        createdWorkspace, reusedSession
      };

      // 3) 在原 DSH 窗口中切到这个任务窗口
      try { uiWorkspace.openSession(sessionId); }
      catch (e) { return Object.assign({ ok: false, error: L('任务窗口已就绪，但切换失败：', 'The task window is ready, but switching to it failed: ') + errText(e) }, base); }

      // 已在运行的旧会话只切回来查看，不重复排队同一条提示词
      if (reusedSession && before.exists && before.running) return Object.assign({ ok: true, alreadyRunning: true }, base);

      // 4) 发送提示词（由 DSH 的任务窗口执行；PM 侧只记录状态）
      try {
        const result = await sessions.using(sessionId, { source: 'projectmonitor' }, async (reference) => {
          if (title) {
            try { await reference.binding.session.rename(title); } catch (e) { /* 标题只是展示，失败不阻断执行 */ }
          }
          return reference.binding.session.prompt([{ type: 'text', text: prompt }], 'queue');
        });
        if (!result || !result.ok) {
          const why = result && result.error ? String(result.error.message || result.error.code || L('提交被拒绝', 'Submission rejected')) : L('未知错误', 'Unknown error');
          return Object.assign({ ok: false, error: L('任务窗口已打开，但提交提示词失败：', 'The task window is open, but submitting the prompt failed: ') + why }, base);
        }
      } catch (e) {
        return Object.assign({ ok: false, error: L('任务窗口已打开，但提交提示词失败：', 'The task window is open, but submitting the prompt failed: ') + errText(e) }, base);
      }
      return Object.assign({ ok: true }, base);
    }

    const initialMode = lsGet(LS_MODE) === 'dock' ? 'dock' : 'float';
    let state = {
      mode: initialMode,
      open: initialMode === 'dock' || lsGet(LS_OPEN) === '1',
      full: false,
      width: clampW(parseInt(lsGet(LS_WIDTH), 10)),
      health: 'unknown',
      info: null,
      nonce: 0,
      lang: systemWantsEn() ? 'en' : 'zh',
      // 内页上报的「保持显示」状态（pm:drawer-hold）。
      // focus / pointer：光标（输入焦点 / 鼠标指针）仍在 Projennial 内页里；
      // text：灵感输入框已有未提交文字（含语音输入转写出来的字）。
      // 任一项为真都不得自动隐藏。
      hold: { focus: false, pointer: false, text: false }
    };
    const subs = new Set();
    const getState = () => state;
    const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
    function setState(patch) {
      state = Object.assign({}, state, patch);
      if ('width' in patch) lsSet(LS_WIDTH, String(state.width));
      if ('open' in patch) lsSet(LS_OPEN, state.open ? '1' : '0');
      if ('mode' in patch) lsSet(LS_MODE, state.mode === 'dock' ? 'dock' : 'float');
      subs.forEach((fn) => { try { fn(); } catch (e) { } });
    }

    /** 把 /pm/info 的返回落到 state：health 给侧栏点，info 给连通说明 / 版本 / 更新提示。 */
    function applyInfo(j) {
      setState({
        health: j && j.healthy ? 'ok' : (j && j.phase === 'starting' ? 'wait' : 'bad'),
        info: j && typeof j === 'object' ? j : null
      });
    }
    function probeInfo() {
      if (typeof fetch !== 'function') return Promise.resolve(null);
      return fetch('/pm/info', { cache: 'no-store' })
        .then((r) => r.json())
        .then((j) => { applyInfo(j); return j; })
        .catch(() => { setState({ health: 'bad' }); return null; });
    }

    /* ---------------- 样式 ---------------- */
    const CSS = `
      .pm-entry{display:flex;align-items:center;gap:10px;width:100%;height:36px;padding:0 10px;border:0;border-radius:9px;
        background:transparent;cursor:pointer;font:inherit;font-size:13px;text-align:left;box-sizing:border-box;
        color:inherit;transition:background .14s}
      .pm-entry:hover{background:rgba(226,174,88,.12)}
      .pm-entry.on{color:#e2ae58;background:rgba(226,174,88,.08)}
      .pm-entry.rail{width:36px;padding:0;justify-content:center}
      .pm-dot{width:7px;height:7px;border-radius:50%;flex:none;background:#8aa091}
      .pm-dot.ok{background:#a9c685}.pm-dot.wait{background:#e2ae58}.pm-dot.bad{background:#e0856c}
      .pm-label{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

      .pm-connbar{display:flex;align-items:center;flex-wrap:wrap;gap:5px 7px;flex:none;padding:5px 12px;
        border-bottom:1px solid rgba(244,236,216,.1);font-size:11.5px;line-height:1.4}
      .pm-connbar.ok{color:#c3d3c1;background:rgba(169,198,133,.08)}
      .pm-connbar.bad{color:#ffcdbd;background:rgba(224,133,108,.16)}
      .pm-connbar.wait{color:#e2cf9c;background:rgba(226,174,88,.1)}
      .pm-connbar svg{display:block;flex:none}
      .pm-connver{color:#f4ecd8;font-variant-numeric:tabular-nums}
      .pm-connlink{color:#f3d79a;text-decoration:underline}
      .pm-updbar{display:flex;flex-wrap:wrap;gap:4px 10px;flex:none;padding:4px 12px;
        border-bottom:1px solid rgba(244,236,216,.1);background:rgba(226,174,88,.12);font-size:11.5px}
      .pm-upditem{display:inline-flex;align-items:center;flex-wrap:wrap;gap:4px;color:#f3d79a}
      .pm-upditem a{color:#f3d79a;font-weight:600;text-decoration:underline}

      /* 悬浮窗从标题栏下方开始：Windows 桌面版 .frame::before 的标题栏是一条
         -webkit-app-region:drag 区域（Electron 的 app-region 按几何区域判定，不看 z-index）。
         抽屉若从 top:0 起，顶栏按钮（锁定/刷新/全屏/关闭）会被拖动区吞掉点击。 */
      .pm-drawer{position:fixed;top:var(--dsh-frame-top-clearance,0px);right:0;bottom:0;display:flex;flex-direction:column;pointer-events:auto;
        -webkit-app-region:no-drag;
        background:#0c241e;color:#f4ecd8;border-left:1px solid rgba(244,236,216,.14);
        box-shadow:-18px 0 48px rgba(0,0,0,.45);animation:pm-slide .18s ease-out}
      @keyframes pm-slide{from{transform:translateX(30px);opacity:.35}to{transform:none;opacity:1}}
      .pm-pill{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 8px;border-radius:7px;
        border:1px solid rgba(226,174,88,.5);background:rgba(226,174,88,.13);color:inherit;cursor:pointer;
        font:inherit;font-size:12px;line-height:1;white-space:nowrap;flex:none;box-sizing:border-box}
      .pm-pill:hover{background:rgba(226,174,88,.24);border-color:rgba(226,174,88,.78)}
      .pm-pill:active{background:rgba(226,174,88,.34)}
      .pm-pill.on{background:rgba(169,198,133,.15);border-color:rgba(169,198,133,.5)}
      .pm-pill.on:hover{background:rgba(169,198,133,.25);border-color:rgba(169,198,133,.72)}
      .pm-modehint{font-size:11px;opacity:.55;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:0 1 auto}
      .pm-head{display:flex;align-items:center;gap:8px;height:38px;padding:0 8px 0 12px;flex:none;
        border-bottom:1px solid rgba(244,236,216,.1);font-size:13px}
      .pm-title{font-family:Georgia,"Noto Serif SC","Songti SC","SimSun",serif;font-weight:600;display:flex;align-items:center;gap:7px;letter-spacing:.02em}
      .pm-sp{flex:1}
      .pm-ibtn{border:1px solid transparent;background:transparent;color:inherit;border-radius:7px;
        width:26px;height:26px;padding:0;cursor:pointer;display:inline-flex;align-items:center;
        justify-content:center;text-decoration:none;flex:none;box-sizing:border-box}
      .pm-ibtn:hover{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.2)}
      .pm-ibtn:active{background:rgba(255,255,255,.18)}

      /* 折叠后留在右缘中间的拉杆：随时把抽屉拉回来，不必绕回左下角的入口 */
      .pm-handle{position:fixed;right:0;top:50%;transform:translateY(-50%);pointer-events:auto;
        width:15px;height:66px;padding:0;cursor:pointer;color:#e8dfc9;
        border:1px solid rgba(244,236,216,.18);border-right:0;border-radius:9px 0 0 9px;
        background:rgba(12,36,30,.86);backdrop-filter:blur(6px);
        display:flex;align-items:center;justify-content:center;box-sizing:border-box;
        opacity:.5;transition:opacity .16s,background .16s,color .16s}
      .pm-handle:hover{opacity:1;background:#d9a953;color:#102e27}
      .pm-grip{position:absolute;left:-3px;top:0;bottom:0;width:7px;cursor:col-resize;z-index:2}
      .pm-grip:hover{background:linear-gradient(90deg,rgba(226,174,88,.6),transparent)}
      .pm-body{flex:1;position:relative;background:#102e27;min-height:0}
      .pm-frame{position:absolute;inset:0;width:100%;height:100%;border:0;display:block}

      /* 锁定嵌顶：仍由 shell.overlay 渲染，但给框架顶部留出真实内边距，三列整体下移而不是被盖住。 */
      .pm-dock{position:absolute;left:0;right:0;top:var(--dsh-frame-top-clearance,0px);
        height:var(--pm-dock-height);display:flex;flex-direction:column;pointer-events:auto;z-index:2;
        -webkit-app-region:no-drag;
        background:#0c241e;color:#f4ecd8;border-bottom:1px solid rgba(244,236,216,.16);
        box-shadow:0 12px 32px rgba(0,0,0,.38)}
      :root{--pm-dock-height:clamp(220px,44vh,560px)}
      div:has(> [data-shell-overlay] .pm-dock){padding-top:calc(var(--dsh-frame-top-clearance,0px) + var(--pm-dock-height))}
      [data-shell-overlay]:has(.pm-dock){z-index:80}
      div:has(> [data-shell-overlay] .pm-dock) > [data-side]{top:calc(var(--dsh-frame-top-clearance,0px) + var(--pm-dock-height))}
    `;
    function ensureCss() {
      if (document.getElementById(STYLE_ID)) return;
      const el = document.createElement('style');
      el.id = STYLE_ID;
      el.setAttribute('data-plugin', 'dsh-projennial');
      el.textContent = CSS;
      document.head.appendChild(el);
    }
    function removeCss() {
      const el = document.getElementById(STYLE_ID);
      if (el && el.parentNode) el.parentNode.removeChild(el);
    }

    /* 品牌标记：一枚由年轮长成的 p（与 web/icon.svg 同源，尺寸小的时候适当加粗） */
    function BrandGlyph(props) {
      const size = (props && props.size) || 19;
      return h('svg', { width: size, height: size, viewBox: '0 0 512 512', 'aria-hidden': 'true',
        style: { display: 'block', flex: 'none', borderRadius: Math.max(4, Math.round(size * 0.24)) + 'px' } },
        h('rect', { width: 512, height: 512, rx: 116, fill: '#123C32' }),
        h('g', { fill: 'none' },
          h('circle', { cx: 264.4, cy: 249, r: 128.3, stroke: '#F4ECD8', strokeWidth: 28 }),
          h('circle', { cx: 264.4, cy: 249, r: 83.3, stroke: '#A9C685', strokeWidth: 24 }),
          h('circle', { cx: 264.4, cy: 249, r: 44.9, stroke: '#D9A953', strokeWidth: 20 })),
        h('circle', { cx: 264.4, cy: 249, r: 19, fill: '#F4ECD8' }),
        h('path', { d: 'M128.5 122V398', fill: 'none', stroke: '#F4ECD8', strokeWidth: 46, strokeLinecap: 'round' })
      );
    }

    /* ---------------- 入口按钮（sidebar.footer.action） ---------------- */
    const useS = () => React.useSyncExternalStore(subscribe, getState);

    function EntryButton(props) {
      const wide = !!(props && props.wide);
      const s = useS();
      const active = s.mode === 'dock' || s.open;
      const cls = 'pm-entry' + (wide ? '' : ' rail') + (active ? ' on' : '');
      const connWord = s.health === 'ok' ? L('已连接桌面客户端', 'desktop client connected')
        : s.health === 'bad' ? L('未连接桌面客户端', 'desktop client not connected')
          : L('正在检查桌面客户端连接', 'checking desktop client connection');
      return h('button', {
        className: cls,
        type: 'button',
        title: (s.mode === 'dock' ? L('Projennial · 年轮（已锁定在页面顶部）', 'Projennial · 年轮 (docked at the top of the page)') : L('Projennial · 年轮 — 项目的长期照料者', 'Projennial · 年轮 — long-term caretaker for projects')) + ' · ' + connWord,
        'aria-label': 'Projennial · 年轮 — ' + connWord,
        'aria-expanded': active ? 'true' : 'false',
        onClick: () => { if (state.mode !== 'dock') setState({ open: !state.open }); }
      },
        h(BrandGlyph, { size: wide ? 19 : 21 }),
        wide ? h('span', { className: 'pm-label' }, 'Projennial · 年轮') : null,
        wide ? h('span', { className: 'pm-dot ' + (s.health === 'ok' ? 'ok' : s.health === 'bad' ? 'bad' : s.health === 'wait' ? 'wait' : ''),
          title: connWord, role: 'img', 'aria-label': connWord }) : null
      );
    }

    /* ---------------- 图标 ---------------- */
    const ICONS = {
      refresh: 'M20.5 12a8.5 8.5 0 1 1-2.5-6M20.5 3.5V9h-5.5',
      external: 'M14.5 4H20v5.5M20 4l-8.5 8.5M18 14.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3.5',
      expand: 'M4 9V4h5M20 15v5h-5M20 9V4h-5M4 15v5h5',
      shrink: 'M9 4v5H4M15 20v-5h5M15 4v5h5M9 20v-5H4',
      close: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
      pull: 'M14.5 6l-6 6 6 6',
      lock: 'M7 11h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
      unlock: 'M7 11h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM8.5 11V8a3.5 3.5 0 0 1 6.7-1.4',
      feedback: 'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z',
      link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.5 1.5M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12 19',
      alert: 'M12 9v4M12 17h.01M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z'
    };
    /** 图标按钮：文字换成图标，但 title / aria-label 保留，悬停有说明、读屏也认得出 */
    function IconBtn(props) {
      const svg = h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: ICONS[props.icon] }));
      const base = { className: 'pm-ibtn', title: props.title, 'aria-label': props.title };
      return props.href
        ? h('a', Object.assign({}, base, { href: props.href, target: '_blank', rel: 'noopener' }), svg)
        : h('button', Object.assign({}, base, { type: 'button', onClick: props.onClick }), svg);
    }

    /** 当前连通状态 → 图标 + 文字（不只靠颜色）；断联时给下载链接。 */
    function connectionBar(s) {
      const info = s.info || {};
      const ok = s.health === 'ok';
      const waiting = s.health === 'unknown' || s.health === 'wait';
      const unhealthy = !ok && !waiting && info.phase === 'unhealthy';
      let label;
      if (ok) label = L('已连接 Projennial 桌面客户端', 'Connected to the Projennial desktop client');
      else if (waiting) label = L('正在检查 Projennial 桌面客户端连接…', 'Checking the Projennial desktop client connection…');
      else if (unhealthy) label = L('Projennial 桌面客户端无响应', 'The Projennial desktop client is not responding');
      else label = L('未连接 Projennial 桌面客户端', 'The Projennial desktop client is not connected');

      const parts = [
        h('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
          strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
          h('path', { d: (ok || waiting) ? ICONS.link : ICONS.alert })),
        h('span', null, label)
      ];
      if (ok && info.version) parts.push(h('span', { className: 'pm-connver' }, 'v' + info.version));
      if (!ok && !waiting) {
        parts.push(h('span', { className: 'pm-sp' }));
        parts.push(h('span', null, L('请下载并打开 Projennial 桌面客户端', 'Download and open the Projennial desktop client')));
        parts.push(h('a', { className: 'pm-connlink', href: info.downloadUrl || 'https://dl.davenger.cloud/projennial/',
          target: '_blank', rel: 'noopener' }, L('下载客户端 ↗', 'Download client ↗')));
      }
      return h('div', { className: 'pm-connbar ' + (ok ? 'ok' : waiting ? 'wait' : 'bad'), role: 'status',
        'data-pm-conn': ok ? 'connected' : (waiting ? 'checking' : 'disconnected') }, parts);
    }

    /** 客户端 / DSH 插件有新版时的提示条；带下载 / 更新说明链接。 */
    function updateBar(s) {
      const info = s.info || {};
      const uc = info.updateCheck;
      if (!uc) return null;
      const items = [];
      const c = uc.client || {};
      if (c.available) {
        items.push(h('span', { className: 'pm-upditem', key: 'client' },
          h('span', null, L('桌面客户端有新版本 v' + c.latest + '（当前 v' + (c.current || info.version || '') + '）',
            'Desktop client update: v' + c.latest + ' (current v' + (c.current || info.version || '') + ')')),
          h('a', { href: info.downloadUrl || 'https://dl.davenger.cloud/projennial/', target: '_blank', rel: 'noopener',
            title: L('下载并安装新版 Projennial 桌面客户端', 'Download and install the new Projennial desktop client') },
            L('去下载更新 ↗', 'Download update ↗'))
        ));
      }
      const p = uc.plugin || {};
      if (p.available) {
        items.push(h('span', { className: 'pm-upditem', key: 'plugin' },
          h('span', null, L('DSH 插件有新版本 ' + p.latest + '（当前 ' + p.current + '）',
            'DSH plugin update: ' + p.latest + ' (current ' + p.current + ')')),
          h('a', { href: info.npmUrl || 'https://www.npmjs.com/package/dsh-projennial', target: '_blank', rel: 'noopener',
            title: L('在终端执行 dsh plugin --profile web add dsh-projennial@latest 后重启 DSH',
              'Run dsh plugin --profile web add dsh-projennial@latest, then restart DSH') },
            L('查看更新 ↗', 'How to update ↗'))
        ));
      }
      if (!items.length) return null;
      return h('div', { className: 'pm-updbar', role: 'status', 'aria-label': L('有可用更新', 'Updates available') }, items);
    }

    /* ---------------- 抽屉（shell.overlay） ---------------- */
    function Drawer() {
      const s = useS();
      const drag = React.useRef(null);
      const frameRef = React.useRef(null);
      const docked = s.mode === 'dock';

      // 跟踪 /pm/ 包装页里那层 Projennial 内嵌 iframe 的 window：
      // 包装页与 DSH 同源，所以能读到里面的 iframe；真正的 PM 页面跨源，只接受它发来的桥消息。
      const syncBridgeWindow = () => {
        try {
          const outer = frameRef.current;
          const outerWin = outer && outer.contentWindow;
          const inner = outerWin && outerWin.document ? outerWin.document.querySelector('iframe') : null;
          bridgeInnerWin = inner ? inner.contentWindow : null;
        } catch (e) { bridgeInnerWin = null; }
      };
      React.useEffect(() => () => { bridgeInnerWin = null; }, []);

      // ESC：先退全屏，再关抽屉
      React.useEffect(() => {
        if (!s.open || state.mode === 'dock') return undefined;
        const onKey = (e) => {
          if (e.key !== 'Escape') return;
          if (state.full) setState({ full: false }); else setState({ open: false });
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [s.open, s.mode]);

      // 点抽屉以外的任何地方（左侧会话区、侧栏…）就折叠。
      // iframe 里的点击不会冒泡到本文档，所以在 PM 界面里操作不会误关。
      // 侧栏入口自己负责 toggle，这里跳过它，否则会「开了立刻又被关掉」。
      React.useEffect(() => {
        if (!s.open || state.mode === 'dock') return undefined;
        const onDown = (e) => {
          const t = e.target;
          if (!t || !t.closest) return;
          if (t.closest('.pm-drawer') || t.closest('.pm-entry') || t.closest('.pm-handle')) return;
          setState({ open: false, full: false });
        };
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
      }, [s.open, s.mode]);

      // 解锁（悬浮）态：一段时间无操作才自动收起；锁定嵌顶态永不自动隐藏。
      // 活动包括 DSH 页面里的指针 / 键盘 / 滚轮，以及 PM 内嵌页通过 postMessage 上报的活动。
      // 自动隐藏还必须同时满足：光标确实离开（焦点 / 指针都不在 Projennial 内页里），
      // 并且没有输入文字（语音输入转写出来的字也算）。内页用 pm:drawer-hold 上报
      // hold；任一项为真都不隐藏 —— 输入到一半或语音刚出字时不能收起、丢草稿。
      React.useEffect(() => {
        if (s.mode === 'dock' || !s.open) return undefined;
        let timer = 0;
        const held = () => {
          const h = state.hold || {};
          if (h.focus || h.pointer || h.text) return true;
          // 指针停在抽屉顶栏等外层区域（鼠标还没离开 Projennial）也算没离开
          try { return !!document.querySelector('.pm-drawer:hover'); } catch (e) { return false; }
        };
        const arm = () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            timer = 0;
            if (state.mode === 'dock' || !state.open) return;
            if (held()) { arm(); return; } // 保持条件还在：这一轮不隐藏，下一轮再判定
            setState({ open: false, full: false });
          }, AUTO_HIDE_MS);
        };
        const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
        events.forEach((name) => document.addEventListener(name, arm, { capture: true, passive: true }));
        const onActivityMessage = (e) => {
          const data = e && e.data;
          if (data && data.source === BRIDGE_SOURCE && data.type === 'pm:activity') arm();
        };
        window.addEventListener('message', onActivityMessage);
        arm();
        return () => {
          events.forEach((name) => document.removeEventListener(name, arm, true));
          window.removeEventListener('message', onActivityMessage);
          if (timer) clearTimeout(timer);
        };
      }, [s.mode, s.open, s.hold, s.nonce]);

      // 关抽屉 / 重新加载内页后，旧的 hold 作废，等新内页重新上报。
      React.useEffect(() => {
        const h = state.hold;
        if (h && (h.focus || h.pointer || h.text)) setState({ hold: { focus: false, pointer: false, text: false } });
      }, [s.open, s.nonce]);

      // 打开 / 重载时立即刷新一次；常驻轮询在 apply() 里统一跑
      React.useEffect(() => {
        if (!s.open && state.mode !== 'dock') return undefined;
        probeInfo();
        return undefined;
      }, [s.open, s.mode, s.nonce]);

      // 窗口变窄时把抽屉收进可视区
      React.useEffect(() => {
        const onResize = () => setState({ width: clampW(state.width) });
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
      }, []);

      // 拖拽会话的唯一出口：正常松手、指针被取消、关抽屉、组件卸载都走这里。
      // 拖动期间指针被 .pm-grip 捕获，即使滑过内嵌 iframe 也能收到 pointerup。
      const endDrag = () => {
        const d = drag.current;
        drag.current = null;
        document.body.style.userSelect = '';
        if (d && d.el && d.el.hasPointerCapture && d.el.hasPointerCapture(d.pointerId)) {
          try { d.el.releasePointerCapture(d.pointerId); } catch (e) { /* 已自动释放，忽略 */ }
        }
      };
      React.useEffect(() => { if (!s.open) endDrag(); }, [s.open]);
      React.useEffect(() => () => endDrag(), []);

      // 折叠态：右缘中间留一个拉杆，点它就能把抽屉拉回来
      if (!docked && !s.open) {
        return h('button', {
          className: 'pm-handle',
          type: 'button',
          title: L('打开 Projennial · 年轮', 'Open Projennial · 年轮'),
          'aria-label': L('打开 Projennial · 年轮', 'Open Projennial · 年轮'),
          onClick: () => setState({ open: true })
        },
          h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
            strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' },
            h('path', { d: ICONS.pull }))
        );
      }

      const onGripDown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = e.currentTarget;
        // 指针捕获是这次修复的关键：不用它，指针滑进抽屉里的 iframe 后，
        // mousemove/mouseup 都被 iframe 吃掉，外层收不到 mouseup，
        // 松开按键后拖拽仍“活着”，鼠标再往左移就会继续把抽屉拉宽。
        try { el.setPointerCapture(e.pointerId); } catch (err) { return; }
        drag.current = { x: e.clientX, w: state.width, el, pointerId: e.pointerId };
        document.body.style.userSelect = 'none';
      };
      const onGripMove = (e) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.pointerId) return;
        setState({ width: clampW(d.w + (d.x - e.clientX)) });
      };
      const onGripUp = (e) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.pointerId) return;
        endDrag();
      };

      const dot = s.health === 'ok' ? 'ok' : s.health === 'bad' ? 'bad' : s.health === 'wait' ? 'wait' : '';
      const frameUrl = PM_URL + '?embed=1&_=' + s.nonce;
      const toggleMode = () => setState({ mode: docked ? 'float' : 'dock', open: true, full: false });

      // 顶栏「反馈」：通知内嵌页切到反馈视图（内页跨源，只能经 postMessage）。
      // 内页刚打开还没加载完时没有 bridgeInnerWin，短轮询等到它出现再发。
      const openFeedback = () => {
        let tries = 0;
        const send = () => {
          try {
            if (!bridgeInnerWin) return false;
            bridgeInnerWin.postMessage({ source: BRIDGE_SOURCE, type: 'pm:open-feedback' }, '*');
            return true;
          } catch (e) { return false; }
        };
        if (send()) return;
        const t = setInterval(() => { if (send() || ++tries >= 20) clearInterval(t); }, 300);
      };

      return h('div', {
        className: docked ? 'pm-dock' : 'pm-drawer',
        role: 'complementary',
        'aria-label': 'Projennial · 年轮',
        'data-pm-mode': s.mode,
        style: docked ? undefined : (s.full ? { width: '100vw', left: 0, borderLeft: 0 } : { width: s.width + 'px' })
      },
        !docked && !s.full ? h('div', { className: 'pm-grip', title: L('拖动调整宽度', 'Drag to resize'),
          onPointerDown: onGripDown, onPointerMove: onGripMove, onPointerUp: onGripUp,
          onPointerCancel: onGripUp, onLostPointerCapture: onGripUp }) : null,
        h('div', { className: 'pm-head' },
          h('span', { className: 'pm-title' }, h(BrandGlyph, { size: 18 }), h('span', { className: 'pm-dot ' + dot }), 'Projennial · 年轮'),
          h('span', { className: 'pm-modehint', title: docked ? L('已锁定：嵌入页面顶部，始终可见', 'Locked: pinned to the top of the page, always visible') : L('悬浮窗：光标离开页面且没有输入文字时，约 ', 'Floating window: hides after about ') + Math.round(AUTO_HIDE_MS / 1000) + L(' 秒后自动隐藏', ' seconds once the cursor leaves and no text is entered') },
            docked ? L('已锁定 · 顶部常驻', 'Locked · Always on top') : L('悬浮 · 光标离开且无输入时自动隐藏', 'Floating · Auto-hide after cursor leaves with no input')),
          h('span', { className: 'pm-sp' }),
          h('button', {
            className: 'pm-pill' + (docked ? ' on' : ''),
            type: 'button',
            title: docked ? L('解锁：恢复悬浮窗，光标离开且无输入时自动隐藏', 'Unlock: return to a floating window that auto-hides after the cursor leaves with no input') : L('锁定：嵌入页面顶部并持续显示', 'Lock: pin to the top of the page and keep visible'),
            'aria-label': docked ? L('解锁悬浮', 'Unlock floating window') : L('锁定嵌顶', 'Lock to top'),
            'aria-pressed': docked ? 'true' : 'false',
            onClick: toggleMode
          },
            h('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
              strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' },
              h('path', { d: ICONS[docked ? 'unlock' : 'lock'] })),
            h('span', null, docked ? L('解锁', 'Unlock') : L('锁定', 'Lock'))
          ),
          h(IconBtn, { icon: 'feedback', title: L('反馈建议', 'Send feedback'), onClick: openFeedback }),
          h(IconBtn, { icon: 'refresh', title: L('重新加载内嵌界面', 'Reload the embedded interface'),
            onClick: () => setState({ nonce: state.nonce + 1 }) }),
          h(IconBtn, { icon: 'external', title: L('在新标签页打开完整界面', 'Open the full interface in a new tab'), href: PM_URL }),
          docked ? null : h(IconBtn, { icon: s.full ? 'shrink' : 'expand', title: s.full ? L('退出全屏', 'Exit full screen') : L('铺满整个窗口', 'Fill the whole window'),
            onClick: () => setState({ full: !state.full }) }),
          docked ? null : h(IconBtn, { icon: 'close', title: L('关闭（ESC）', 'Close (ESC)'),
            onClick: () => setState({ open: false }) })
        ),
        connectionBar(s),
        updateBar(s),
        h('div', { className: 'pm-body' },
          h('iframe', { key: s.nonce, ref: frameRef, onLoad: syncBridgeWindow,
            className: 'pm-frame', src: frameUrl, title: L('Projennial · 年轮 完整界面', 'Projennial · 年轮 full interface'), allow: 'clipboard-write' }))
      );
    }

    /* ---------------- 已连接 Harness 执行桥（桌面实例 → DSH 任务窗口） ----------------
     * 桌面实例通过 /pm/harness-job/next 暴露由 DSH 执行的 todo（设置里默认工具或小三角选择 DSH），
     * 这里领取后用 wakeDshTask 在 DSH 窗口里启动，并立即回执（与「在 DSH 中执行」同一语义）。
     * 不依赖本机安装 dsh CLI：只要 DSH 窗口打开、插件已加载即可。
     */
    let harnessPollBusy = false;
    async function pollHarnessJob(ctx) {
      if (harnessPollBusy) return;
      if (typeof fetch !== 'function') return;
      const info = state.info;
      if (!info || !info.healthy) return;
      try { if (typeof document !== 'undefined' && document.hidden) return; } catch (e) { }
      harnessPollBusy = true;
      try {
        const r = await fetch('/pm/harness-job/next', { cache: 'no-store' });
        if (!r || !r.ok) return;
        const j = await r.json().catch(() => null);
        const job = j && j.ok && j.data && j.data.job;
        if (!job || !job.id) return;
        const payload = job.payload || {};
        let res;
        try {
          res = await wakeDshTask(ctx, {
            prompt: payload.prompt || '', title: payload.taskTitle || '',
            folderPath: payload.cwd || '', sessionId: payload.sessionId || ''
          });
        } catch (e) { res = { ok: false, error: errText(e) }; }
        const ok = !!(res && res.ok);
        const output = ok
          ? ('已在 DSH 任务窗口中启动' + (res.sessionId ? '（会话 ' + res.sessionId + '）' : ''))
          : '';
        await fetch('/pm/harness-job/complete', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: job.id, ok: ok, error: ok ? '' : ((res && res.error) || 'DSH 任务窗口没有接受这次执行'),
            output: output, sessionId: (res && res.sessionId) || '',
            workspaceId: (res && res.workspaceId) || '', workspacePath: (res && res.workspacePath) || '',
            workspaceTitle: (res && res.workspaceTitle) || '',
            reusedSession: !!(res && res.reusedSession), alreadyRunning: !!(res && res.alreadyRunning)
          })
        }).catch(() => { });
      } catch (e) { /* 轮询失败不影响抽屉与其它功能 */ }
      finally { harnessPollBusy = false; }
    }

    /* ---------------- 插件入口 ---------------- */
    function apply(ctx) {
      ensureCss();
      ctx.effect(() => () => removeCss());

      // 常驻轮询 /pm/info：侧栏入口（永远在）也能显示连通状态；打开抽屉时另有立即刷新
      ctx.effect(() => {
        let alive = true;
        const tick = () => { if (alive) probeInfo(); };
        tick();
        const timer = typeof setInterval === 'function' ? setInterval(tick, 20000) : null;
        return () => { alive = false; if (timer) clearInterval(timer); };
      });

      // 常驻轮询桌面实例的 Harness 执行任务（DSH 插件联动：无需安装 dsh CLI 也能执行 todo）
      ctx.effect(() => {
        let alive = true;
        const tick = () => { if (alive) { pollHarnessJob(ctx).catch(() => { }); } };
        const timer = typeof setInterval === 'function' ? setInterval(tick, 1500) : null;
        return () => { alive = false; if (timer) clearInterval(timer); };
      });

      // DSH 任务窗口桥：只接受抽屉里那个 Projennial 内嵌页（bridgeInnerWin）发来的消息。
      // PM 页面在独立源上，用 window.top.postMessage 找到原 DSH 窗口；这里调用 DSH 客户端服务。
      ctx.effect(() => {
        const reply = (source, origin, payload) => {
          try {
            source.postMessage(Object.assign({ source: BRIDGE_SOURCE }, payload), origin && origin !== 'null' ? origin : '*');
          } catch (e) { /* 请求方窗口已关闭 */ }
        };
        const onMessage = (event) => {
          const data = event && event.data;
          if (!data || data.source !== BRIDGE_SOURCE) return;
          if (!bridgeInnerWin || event.source !== bridgeInnerWin) return;
          if (data.type === 'pm:ui-lang') {
            const lg = data.lang === 'en' ? 'en' : 'zh';
            if (state.lang !== lg) setState({ lang: lg });
            return;
          }
          // 内页上报的「保持显示」状态：焦点 / 指针在内页里，或灵感输入框已有文字。
          if (data.type === 'pm:drawer-hold') {
            const h = data.hold || {};
            const next = { focus: !!h.focus, pointer: !!h.pointer, text: !!h.text };
            const cur = state.hold || {};
            if (next.focus !== cur.focus || next.pointer !== cur.pointer || next.text !== cur.text) setState({ hold: next });
            return;
          }
          const requestId = data.requestId;
          if (data.type === 'pm:wake-task') {
            wakeDshTask(ctx, data).then((result) => {
              reply(event.source, event.origin, Object.assign({ type: 'pm:wake-result', requestId }, result));
            }, (e) => {
              reply(event.source, event.origin, { type: 'pm:wake-result', requestId, ok: false, error: errText(e) });
            });
            return;
          }
          if (data.type === 'pm:open-session') {
            try {
              const ui = ctx.get('uiWorkspace');
              if (!ui) throw new Error(L('DSH 窗口的客户端服务尚未就绪', 'The DSH window client service is not ready'));
              const sid = String(data.sessionId || '').trim();
              if (!sid) throw new Error(L('缺少会话 ID', 'Missing session ID'));
              ui.openSession(sid);
              reply(event.source, event.origin, { type: 'pm:open-session-result', requestId, ok: true });
            } catch (e) {
              reply(event.source, event.origin, { type: 'pm:open-session-result', requestId, ok: false, error: errText(e) });
            }
            return;
          }
          if (data.type === 'pm:session-status') {
            try {
              const sessions = ctx.get('sessions');
              if (!sessions) throw new Error('DSH 窗口的客户端服务尚未就绪');
              const status = summarizeSession(sessions, data.sessionId);
              reply(event.source, event.origin, Object.assign({ type: 'pm:session-status-result', requestId, ok: true }, status));
            } catch (e) {
              reply(event.source, event.origin, { type: 'pm:session-status-result', requestId, ok: false, error: errText(e) });
            }
            return;
          }
          if (data.type === 'pm:collapse-drawer') {
            if (state.open && state.mode !== 'dock') setState({ open: false, full: false });
          }
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
      });

      // 侧栏底部的一键入口：宽栏显示图标+名字+健康点，56px 轨道只显示图标
      ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register(
        { name: 'sidebar.footer.action', id: 'projennial', order: 100, label: 'Projennial · 年轮' },
        EntryButton
      ));

      // 横跨整个框架的浮动层：抽屉本体。该层默认点击穿透，抽屉自己声明 pointer-events:auto
      ctx.slots.inject('shell.overlay', () => ctx.slots.register(
        { name: 'shell.overlay', id: 'projennial-drawer', order: 100, label: L('Projennial · 年轮抽屉', 'Projennial drawer') },
        Drawer
      ));
    }

    return {
      name: 'dsh-projennial', inject, apply,
      // 测试钩子（不属于 DSH 插件契约）：定点验证唤醒逻辑，不靠 UI 也能跑
      _internals: {
        wakeDshTask, summarizeSession, findWorkspaceByPath, normFolder,
        setBridgeInnerWin: (win) => { bridgeInnerWin = win; },
        getBridgeInnerWin: () => bridgeInnerWin
      }
    };
  }
});
