/**
 * dsh-plugin-projectmonitor —— 客户端半侧（DSH 浏览器插件）。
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
  id: 'dsh-plugin-projectmonitor',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;

    /** 浏览器侧需要的服务：插槽注册表就叫 'slots' */
    const inject = ['slots'];

    const STYLE_ID = 'pm-dsh-drawer-style';
    const LS_WIDTH = 'pm.dsh.drawer.width';
    const LS_OPEN = 'pm.dsh.drawer.open';
    const PM_URL = '/pm/';
    const MIN_W = 360;
    const DEFAULT_W = 520;

    /* ---------------- 共享状态（两个插槽是两棵组件树，用外部 store 串起来） ---------------- */
    const clampW = (n) => {
      const max = Math.max(MIN_W, window.innerWidth - 40);
      return Math.min(max, Math.max(MIN_W, Math.round(Number(n) || DEFAULT_W)));
    };
    const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
    const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* 隐私模式，忽略 */ } };

    let state = {
      open: lsGet(LS_OPEN) === '1',
      full: false,
      width: clampW(parseInt(lsGet(LS_WIDTH), 10)),
      health: 'unknown',
      nonce: 0
    };
    const subs = new Set();
    const getState = () => state;
    const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
    function setState(patch) {
      state = Object.assign({}, state, patch);
      if ('width' in patch) lsSet(LS_WIDTH, String(state.width));
      if ('open' in patch) lsSet(LS_OPEN, state.open ? '1' : '0');
      subs.forEach((fn) => { try { fn(); } catch (e) { } });
    }

    /* ---------------- 样式 ---------------- */
    const CSS = `
      .pm-entry{display:flex;align-items:center;gap:10px;width:100%;height:36px;padding:0 10px;border:0;border-radius:9px;
        background:transparent;cursor:pointer;font:inherit;font-size:13px;text-align:left;box-sizing:border-box;
        color:inherit;transition:background .14s}
      .pm-entry:hover{background:rgba(127,127,127,.14)}
      .pm-entry.rail{width:36px;padding:0;justify-content:center}
      .pm-dot{width:7px;height:7px;border-radius:50%;flex:none;background:#9aa0a6}
      .pm-dot.ok{background:#3ddc84}.pm-dot.wait{background:#e0b341}.pm-dot.bad{background:#ff5d5d}
      .pm-label{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

      .pm-drawer{position:fixed;top:0;right:0;bottom:0;display:flex;flex-direction:column;pointer-events:auto;
        background:#141419;color:#e8e8ef;border-left:1px solid rgba(255,255,255,.14);
        box-shadow:-18px 0 48px rgba(0,0,0,.45);animation:pm-slide .18s ease-out}
      @keyframes pm-slide{from{transform:translateX(30px);opacity:.35}to{transform:none;opacity:1}}
      .pm-head{display:flex;align-items:center;gap:8px;height:38px;padding:0 8px 0 12px;flex:none;
        border-bottom:1px solid rgba(255,255,255,.1);font-size:13px}
      .pm-title{font-weight:600;display:flex;align-items:center;gap:7px}
      .pm-sp{flex:1}
      .pm-ibtn{border:1px solid transparent;background:transparent;color:inherit;border-radius:7px;
        width:26px;height:26px;padding:0;cursor:pointer;display:inline-flex;align-items:center;
        justify-content:center;text-decoration:none;flex:none;box-sizing:border-box}
      .pm-ibtn:hover{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.2)}
      .pm-ibtn:active{background:rgba(255,255,255,.18)}

      /* 折叠后留在右缘中间的拉杆：随时把抽屉拉回来，不必绕回左下角的入口 */
      .pm-handle{position:fixed;right:0;top:50%;transform:translateY(-50%);pointer-events:auto;
        width:15px;height:66px;padding:0;cursor:pointer;color:#cfcfe0;
        border:1px solid rgba(255,255,255,.16);border-right:0;border-radius:9px 0 0 9px;
        background:rgba(20,20,26,.82);backdrop-filter:blur(6px);
        display:flex;align-items:center;justify-content:center;box-sizing:border-box;
        opacity:.5;transition:opacity .16s,background .16s,color .16s}
      .pm-handle:hover{opacity:1;background:rgba(124,92,255,.45);color:#fff}
      .pm-grip{position:absolute;left:-3px;top:0;bottom:0;width:7px;cursor:col-resize;z-index:2}
      .pm-grip:hover{background:linear-gradient(90deg,rgba(124,92,255,.6),transparent)}
      .pm-body{flex:1;position:relative;background:#0b0b0f;min-height:0}
      .pm-frame{position:absolute;inset:0;width:100%;height:100%;border:0;display:block}
    `;
    function ensureCss() {
      if (document.getElementById(STYLE_ID)) return;
      const el = document.createElement('style');
      el.id = STYLE_ID;
      el.setAttribute('data-plugin', 'dsh-plugin-projectmonitor');
      el.textContent = CSS;
      document.head.appendChild(el);
    }
    function removeCss() {
      const el = document.getElementById(STYLE_ID);
      if (el && el.parentNode) el.parentNode.removeChild(el);
    }

    /* ---------------- 入口按钮（sidebar.footer.action） ---------------- */
    const useS = () => React.useSyncExternalStore(subscribe, getState);

    function EntryButton(props) {
      const wide = !!(props && props.wide);
      const s = useS();
      const cls = 'pm-entry' + (wide ? '' : ' rail') + (s.open ? ' on' : '');
      return h('button', {
        className: cls,
        type: 'button',
        title: 'ProjectMonitor 多项目管理控制台',
        'aria-label': 'ProjectMonitor',
        'aria-expanded': s.open ? 'true' : 'false',
        onClick: () => setState({ open: !state.open })
      },
        h('svg', { width: wide ? 17 : 19, height: wide ? 17 : 19, viewBox: '0 0 24 24', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' },
          h('path', { d: 'M4 7h16M4 12h16M4 17h10' })),
        wide ? h('span', { className: 'pm-label' }, 'ProjectMonitor') : null,
        wide ? h('span', { className: 'pm-dot ' + (s.health === 'ok' ? 'ok' : s.health === 'bad' ? 'bad' : s.health === 'wait' ? 'wait' : '') }) : null
      );
    }

    /* ---------------- 图标 ---------------- */
    const ICONS = {
      refresh: 'M20.5 12a8.5 8.5 0 1 1-2.5-6M20.5 3.5V9h-5.5',
      external: 'M14.5 4H20v5.5M20 4l-8.5 8.5M18 14.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3.5',
      expand: 'M4 9V4h5M20 15v5h-5M20 9V4h-5M4 15v5h5',
      shrink: 'M9 4v5H4M15 20v-5h5M15 4v5h5M9 20v-5H4',
      close: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
      pull: 'M14.5 6l-6 6 6 6'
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

    /* ---------------- 抽屉（shell.overlay） ---------------- */
    function Drawer() {
      const s = useS();
      const drag = React.useRef(null);

      // ESC：先退全屏，再关抽屉
      React.useEffect(() => {
        if (!s.open) return undefined;
        const onKey = (e) => {
          if (e.key !== 'Escape') return;
          if (state.full) setState({ full: false }); else setState({ open: false });
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [s.open]);

      // 点抽屉以外的任何地方（左侧会话区、侧栏…）就折叠。
      // iframe 里的点击不会冒泡到本文档，所以在 PM 界面里操作不会误关。
      // 侧栏入口自己负责 toggle，这里跳过它，否则会「开了立刻又被关掉」。
      React.useEffect(() => {
        if (!s.open) return undefined;
        const onDown = (e) => {
          const t = e.target;
          if (!t || !t.closest) return;
          if (t.closest('.pm-drawer') || t.closest('.pm-entry') || t.closest('.pm-handle')) return;
          setState({ open: false, full: false });
        };
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
      }, [s.open]);

      // 打开时探一次内嵌服务健康，之后每 20s 一次
      React.useEffect(() => {
        if (!s.open) return undefined;
        let alive = true;
        const probe = () => {
          fetch('/pm/info', { cache: 'no-store' })
            .then((r) => r.json())
            .then((j) => { if (alive) setState({ health: j && j.healthy ? 'ok' : (j && j.phase === 'starting' ? 'wait' : 'bad') }); })
            .catch(() => { if (alive) setState({ health: 'bad' }); });
        };
        probe();
        const t = setInterval(probe, 20000);
        return () => { alive = false; clearInterval(t); };
      }, [s.open, s.nonce]);

      // 窗口变窄时把抽屉收进可视区
      React.useEffect(() => {
        const onResize = () => setState({ width: clampW(state.width) });
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
      }, []);

      // 折叠态：右缘中间留一个拉杆，点它就能把抽屉拉回来
      if (!s.open) {
        return h('button', {
          className: 'pm-handle',
          type: 'button',
          title: '打开 ProjectMonitor',
          'aria-label': '打开 ProjectMonitor',
          onClick: () => setState({ open: true })
        },
          h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
            strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' },
            h('path', { d: ICONS.pull }))
        );
      }

      const onDown = (e) => {
        e.preventDefault();
        drag.current = { x: e.clientX, w: state.width };
        const move = (ev) => {
          if (!drag.current) return;
          setState({ width: clampW(drag.current.w + (drag.current.x - ev.clientX)) });
        };
        const up = () => {
          drag.current = null;
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          document.body.style.userSelect = '';
        };
        document.body.style.userSelect = 'none';
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      };

      const dot = s.health === 'ok' ? 'ok' : s.health === 'bad' ? 'bad' : s.health === 'wait' ? 'wait' : '';
      const frameUrl = PM_URL + '?embed=1&_=' + s.nonce;

      return h('div', {
        className: 'pm-drawer',
        role: 'complementary',
        'aria-label': 'ProjectMonitor',
        style: s.full ? { width: '100vw', left: 0, borderLeft: 0 } : { width: s.width + 'px' }
      },
        !s.full ? h('div', { className: 'pm-grip', onMouseDown: onDown, title: '拖动调整宽度' }) : null,
        h('div', { className: 'pm-head' },
          h('span', { className: 'pm-title' }, h('span', { className: 'pm-dot ' + dot }), 'ProjectMonitor'),
          h('span', { className: 'pm-sp' }),
          h(IconBtn, { icon: 'refresh', title: '重新加载内嵌界面',
            onClick: () => setState({ nonce: state.nonce + 1 }) }),
          h(IconBtn, { icon: 'external', title: '在新标签页打开完整界面', href: PM_URL }),
          h(IconBtn, { icon: s.full ? 'shrink' : 'expand', title: s.full ? '退出全屏' : '铺满整个窗口',
            onClick: () => setState({ full: !state.full }) }),
          h(IconBtn, { icon: 'close', title: '关闭（ESC）',
            onClick: () => setState({ open: false }) })
        ),
        h('div', { className: 'pm-body' },
          h('iframe', { key: s.nonce, className: 'pm-frame', src: frameUrl, title: 'ProjectMonitor' }))
      );
    }

    /* ---------------- 插件入口 ---------------- */
    function apply(ctx) {
      ensureCss();
      ctx.effect(() => () => removeCss());

      // 侧栏底部的一键入口：宽栏显示图标+名字+健康点，56px 轨道只显示图标
      ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register(
        { name: 'sidebar.footer.action', id: 'projectmonitor', order: 100, label: 'ProjectMonitor' },
        EntryButton
      ));

      // 横跨整个框架的浮动层：抽屉本体。该层默认点击穿透，抽屉自己声明 pointer-events:auto
      ctx.slots.inject('shell.overlay', () => ctx.slots.register(
        { name: 'shell.overlay', id: 'projectmonitor-drawer', order: 100, label: 'ProjectMonitor 抽屉' },
        Drawer
      ));
    }

    return { name: 'dsh-plugin-projectmonitor', inject, apply };
  }
});
