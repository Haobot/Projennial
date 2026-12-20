/**
 * dsh-plugin-projennial —— DeepSeek Harness 插件入口（Node 侧）。
 *
 * 做的事：
 *   1. 用 createRequire 加载内嵌的 Projennial 服务（CJS），在 dsh 进程内
 *      启动于 127.0.0.1:<系统分配端口>（port:0，永不冲突）；
 *   2. 通过 dsh 的 webServer 服务注册 /pm 路由 —— 一个 iframe 包装页，
 *      让 dsh Web UI（http://localhost:<port>/pm/）里直接使用 Projennial 完整界面。
 *      选 iframe 而非路径反代：Projennial 前端用根绝对路径 fetch('/api/...')，
 *      独立源承载前端可一行不改（与桌面壳同思路）。
 *   3. 插件卸载（dispose）时优雅关闭内嵌服务，释放端口。
 *
 * 健壮性约定：
 *   - **路由先注册、服务后启动**：注册不依赖启动结果，所以「内嵌服务起不来」也能
 *     在 /pm/ 上看到一张说明原因的兜底页，而不是 dsh 的 404 或一页空白 iframe。
 *   - /pm/ 每次渲染前探一次内嵌服务的 /api/health，健康才嵌 iframe；不健康走兜底页。
 *   - 不声明 inject：ctx.webServer 缺失时降级为只打印内嵌 URL，不影响 dsh 其余功能；
 *   - 启动失败只打日志，绝不让异常冒泡拖垮整个 profile；
 *   - 数据目录默认 %USERPROFILE%\.dsh\projennial-data（独立，避免与桌面版
 *     双进程写同一批 CSV），可用环境变量 DSH_PROJENNIAL_DATA_DIR 覆盖；
 *     旧版环境变量 DSH_PM_DATA_DIR 与旧数据目录 projectmonitor-data 仍兼容/自动迁移。
 */

import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { createInspirationAi } from './lib/inspireAi.js';
import { createWorkspaceResolver } from './lib/dshWorkspace.js';

export const name = 'dsh-plugin-projennial';
// 声明依赖注入：Cordis 中未声明的服务在 ctx 上可能取不到（直接访问会抛错），
// 参考 dsh 内置插件的写法（如 dsh-client-hmr: inject = ["clientModules", "webServer"]）。
// webServer 是 web profile 的核心服务，声明它是安全的；运行时空值守卫仍保留。
export const inject = ['webServer'];

/**
 * Cordis 配置 schema（Standard Schema v1）。
 *
 * 为什么手写而不引依赖：Standard Schema 是一份**接口约定**，不是库 ——
 * cordis 只认 `Config['~standard'].validate()` 这一个契约（见 cordis/src/fiber.ts
 * 的 resolveConfig：有 issues 就抛 ValidationError，否则用返回的 value）。
 * 手写这几十行既满足契约，又不给插件加任何依赖 —— 与本项目「零第三方依赖」口径一致。
 *
 * 配置写在哪：profile 的 `cordis.patch.yml`，按 loader 条目 id 覆盖：
 *   - id: projennial
 *     config:
 *       dataDir: 'D:\\pm-data'
 *       port: 8790
 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-plugin-projennial',
    validate(value) {
      const input = (value && typeof value === 'object' && !Array.isArray(value)) ? value : {};
      const issues = [];
      const out = {};

      // dataDir：留空 = 逐级回退（插件配置 → 环境变量 DSH_PROJENNIAL_DATA_DIR → 旧变量 DSH_PM_DATA_DIR → 默认位置）
      if (input.dataDir === undefined || input.dataDir === null) {
        out.dataDir = '';
      } else if (typeof input.dataDir !== 'string') {
        issues.push({ message: 'dataDir 必须是字符串', path: ['dataDir'] });
      } else {
        out.dataDir = input.dataDir.trim();
      }

      // port：0 = 交给系统分配（默认）；写了固定端口方便直接访问/加书签，
      // 被占用时 createServer 会自己 +1 重试，全占满才失败（那时兜底页会说清原因）
      if (input.port === undefined || input.port === null) {
        out.port = 0;
      } else {
        const n = Number(input.port);
        if (!Number.isInteger(n) || n < 0 || n > 65535) {
          issues.push({ message: 'port 必须是 0-65535 的整数（0 = 由系统分配）', path: ['port'] });
        } else {
          out.port = n;
        }
      }

      // 未知键直接报错：拼错的配置项静默失效是最难查的一类问题
      for (const k of Object.keys(input)) {
        if (k !== 'dataDir' && k !== 'port') {
          issues.push({ message: '未知配置项 ' + k + '（本插件只认 dataDir / port）', path: [k] });
        }
      }

      return issues.length ? { issues } : { value: out };
    }
  }
};

const require = createRequire(import.meta.url);
// pm/ 子树带独立的 package.json 标记（{"type":"commonjs"}），由 tools/sync-dsh-plugin.js 生成，
// 确保这里的 require 按 CommonJS 加载 Projennial（插件包根本身是 ESM）。
const { createServer } = require('./pm/server/server.js');

/** 顶栏高度（px）：既是「在新标签页打开」的落点，也让内嵌页有明确身份 */
const BAR_H = 30;
/** 健康探测超时：宁可走兜底页，也不能让 /pm/ 挂住 */
const PROBE_TIMEOUT_MS = 1500;
/** 请求打到 /pm 时，若服务还在启动，最多为它等多久再决定渲染什么 */
const START_WAIT_MS = 4000;

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const SHELL_CSS = `
  :root{color-scheme:dark}
  html,body{margin:0;height:100%;background:#102e27;color:#d9e0d3;
    font:13px/1.5 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
  a{color:#e2ae58}
  .bar{height:${BAR_H}px;display:flex;align-items:center;gap:8px;padding:0 10px;box-sizing:border-box;
    background:#0c241e;border-bottom:1px solid rgba(244,236,216,.12);user-select:none}
  .brandmark{display:block;flex:none;border-radius:5px}
  .dot{width:6px;height:6px;border-radius:50%;background:#a9c685;flex:none}
  .dot.bad{background:#e0856c}
  .dot.wait{background:#e2ae58}
  .name{font-family:Georgia,"Noto Serif SC","Songti SC","SimSun",serif;font-weight:600;font-size:13.5px;letter-spacing:.02em;color:#f4ecd8}
  .name .cn{font-family:"Noto Serif SC","Songti SC","SimSun",serif;font-size:12px;font-weight:600;letter-spacing:.12em;color:#a9c685;margin-left:3px}
  .ver{color:#8aa091}
  .sp{flex:1}
  .open{color:#e2ae58;text-decoration:none;padding:3px 9px;border:1px solid rgba(226,174,88,.38);border-radius:6px}
  .open:hover{background:rgba(226,174,88,.14)}
  iframe{border:0;width:100%;height:calc(100vh - ${BAR_H}px);display:block;background:#102e27}
  .page{padding:32px;max-width:720px}
  h1{font-family:Georgia,"Noto Serif SC","Songti SC","SimSun",serif;font-size:19px;font-weight:600;margin:0 0 6px;color:#f4ecd8}
  .sub{color:#b9c9bb;margin:0 0 18px}
  .row{margin:10px 0;display:flex;gap:10px;align-items:baseline}
  .k{color:#8aa091;min-width:74px;flex:none}
  code{background:rgba(244,236,216,.07);border:1px solid rgba(244,236,216,.14);border-radius:5px;padding:1px 6px;
    font-family:ui-monospace,Consolas,monospace;font-size:12px;word-break:break-all}
  .actions{margin-top:22px;display:flex;gap:10px}
  .btn{display:inline-block;padding:6px 14px;border-radius:7px;border:1px solid rgba(244,236,216,.18);
    background:rgba(244,236,216,.06);color:#f4ecd8;cursor:pointer;text-decoration:none;font-size:13px}
  .btn:hover{background:rgba(244,236,216,.11)}
  .btn.primary{background:#d9a953;border-color:#d9a953;color:#102e27;font-weight:600}
  .btn.primary:hover{background:#e2ae58}
  .hint{color:#8aa091;font-size:12px;margin-top:20px;line-height:1.7}
`;

/** 品牌标记（内联 SVG，服务未启动的兜底页也能显示）：一枚由年轮长成的 p */
const BRAND_MARK = `<svg class="brandmark" width="19" height="19" viewBox="0 0 512 512" aria-hidden="true">
  <rect width="512" height="512" rx="116" fill="#123C32"/>
  <g fill="none"><circle cx="264.4" cy="249" r="128.3" stroke="#F4ECD8" stroke-width="23.5"/>
  <circle cx="264.4" cy="249" r="83.3" stroke="#A9C685" stroke-width="19.7"/>
  <circle cx="264.4" cy="249" r="44.9" stroke="#D9A953" stroke-width="16.5"/></g>
  <circle cx="264.4" cy="249" r="16.5" fill="#F4ECD8"/>
  <path d="M128.5 122V398" fill="none" stroke="#F4ECD8" stroke-width="41" stroke-linecap="round"/>
</svg>`;

/**
 * 包装页：顶栏（状态 + 版本 + 新标签打开）+ 全高 iframe
 * `embed` 为真时省掉顶栏 —— 给 DSH 客户端插件的侧栏抽屉用：
 * 抽屉自己已经有一条带刷新/全屏/关闭的操作栏，再嵌一条就是两条杠。
 */
function wrapHtml(url, version, embed) {
  const bar = `
<div class="bar">
  ${BRAND_MARK}
  <span class="dot" title="内嵌服务正常"></span>
  <span class="name">Projennial<span class="cn">年轮</span></span><span class="ver">${esc(version)}</span>
  <span class="sp"></span>
  <a class="open" href="${esc(url)}" target="_blank" rel="noopener">在新标签页打开 ↗</a>
</div>`;
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>Projennial · 年轮 ${esc(version)} — 项目的长期照料者</title>
${url ? `<link rel="icon" href="${esc(url)}/icon.svg">` : ''}
<style>${SHELL_CSS}${embed ? 'iframe{height:100vh!important}' : ''}</style>
</head>
<body>
${embed ? '' : bar}
<iframe src="${esc(url)}" title="Projennial · 年轮 完整界面" allow="clipboard-write"></iframe>
</body>
</html>
`;
}

/**
 * 兜底页：内嵌服务起不来 / 起不来时用。
 * 目标是把「为什么打不开」和「下一步怎么做」直接写在页面上，而不是留一页空白。
 */
function fallbackHtml({ title, reason, url, baseDir, version, starting, remote, hint }) {
  // 远程来访时直连地址与重试都没意义（127.0.0.1 指的是对方那台机器），只讲清怎么办
  const direct = url && !remote
    ? `<div class="row"><span class="k">直连地址</span><span><a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a></span></div>`
    : '';
  const actions = remote
    ? ''
    : (starting
      ? `<div class="actions"><a class="btn primary" href="">刷新</a></div>`
      : `<div class="actions">
      <a class="btn primary" href="">重试</a>
      ${url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener">直接打开内嵌服务 ↗</a>` : ''}
    </div>`);
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>Projennial · 年轮</title>
${url && !remote ? `<link rel="icon" href="${esc(url)}/icon.svg">` : ''}
<meta http-equiv="${starting ? 'refresh" content="2' : 'x-none'}">
<style>${SHELL_CSS}</style>
</head>
<body>
<div class="bar">
  ${BRAND_MARK}
  <span class="dot ${starting ? 'wait' : 'bad'}"></span>
  <span class="name">Projennial<span class="cn">年轮</span></span>
  ${starting ? '' : '<span class="ver">内嵌服务不可用</span>'}
</div>
<div class="page">
  <h1>${esc(title)}</h1>
  <p class="sub">${esc(reason)}</p>
  ${direct}
  ${baseDir ? `<div class="row"><span class="k">数据目录</span><span><code>${esc(baseDir)}</code></span></div>` : ''}
  ${version ? `<div class="row"><span class="k">版本</span><span><code>v${esc(version)}</code></span></div>` : ''}
  ${actions}
  <div class="hint">${hint !== undefined ? hint : `常见原因：内嵌服务尚未启动完成；插件副本 <code>pm/</code> 缺失（改完 server/、web/ 后要跑
    <code>node tools/sync-dsh-plugin.js</code>）；dsh 重启后旧进程残留。<br>
    排查入口：<a href="/pm/info" target="_blank" rel="noopener">/pm/info</a> 返回插件与内嵌服务的实时状态 JSON。`}</div>
</div>
</body>
</html>
`;
}

/**
 * 请求是否来自「别的机器」。
 * 内嵌服务只监听 DSH 宿主的 127.0.0.1 —— 远程浏览器那里的 127.0.0.1 指的是它自己，
 * iframe 必然连不上，而服务端的健康探测却是好的（探测在服务端跑）。
 * 拿不到连接信息时按本机处理：测试的假 ctx 就走这条，别把默认值变成"远程"。
 */
function isRemoteClient(req) {
  const ra = req && req.socket && req.socket.remoteAddress;
  if (!ra) return false;
  return !/^(::1$|::ffff:127\.|127\.)/.test(String(ra));
}

/** 探测内嵌服务健康；任何异常都收敛成 {ok:false, reason}，绝不抛 */
function probeHealth(url, timeoutMs = PROBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let settled = false;
    const fin = (v) => { if (!settled) { settled = true; resolve(v); } };
    let req;
    try {
      req = http.get(url + '/api/health', (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { body += c; if (body.length > 16384) { try { req.destroy(); } catch (e) { } } });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(body); } catch (e) { }
          const ok = res.statusCode === 200 && !!(json && json.ok);
          fin({
            ok,
            status: res.statusCode,
            reason: ok ? '' : `健康检查返回 HTTP ${res.statusCode}`,
            data: (json && json.data) || null
          });
        });
      });
    } catch (e) { return fin({ ok: false, reason: String((e && e.message) || e) }); }
    req.setTimeout(timeoutMs, () => {
      try { req.destroy(); } catch (e) { }
      fin({ ok: false, reason: `健康检查超时（>${timeoutMs}ms）` });
    });
    req.on('error', (e) => fin({ ok: false, reason: String((e && e.message) || e) }));
  });
}

function log(ctx, level, msg) {
  const l = ctx && ctx.logger;
  try {
    if (l && typeof l[level] === 'function') l[level](msg);
    else console.log(msg);
  } catch (e) { /* 日志失败不影响功能 */ }
}

function sendHtml(res, html) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}

/** DSH 插件默认数据目录（更名后）。首次使用新目录且旧目录存在时，自动复制旧数据。 */
const DEFAULT_DATA_DIR = path.join(homedir(), '.dsh', 'projennial-data');
const LEGACY_DATA_DIR = path.join(homedir(), '.dsh', 'projectmonitor-data');

function migrateLegacyDataDir(target) {
  try {
    if (path.resolve(target).toLowerCase() !== path.resolve(DEFAULT_DATA_DIR).toLowerCase()) return;
    if (fs.existsSync(target) && fs.readdirSync(target).length > 0) return;
    if (!fs.existsSync(LEGACY_DATA_DIR)) return;
    fs.mkdirSync(target, { recursive: true });
    fs.cpSync(LEGACY_DATA_DIR, target, { recursive: true, force: false, errorOnExist: false });
    log(null, 'info', '[projennial] 已从旧版插件数据目录迁移：' + LEGACY_DATA_DIR + ' → ' + target);
  } catch (e) {
    log(null, 'warn', '[projennial] 旧版插件数据目录迁移失败（不影响启动）：' + String((e && e.message) || e));
  }
}

export function apply(ctx, config) {
  ctx.effect(() => {
    const cfg = config || {};
    // 优先级：插件配置 > 环境变量 DSH_PROJENNIAL_DATA_DIR > 旧变量 DSH_PM_DATA_DIR > 默认位置。
    // 三者的来源记下来，/pm/info 会回传 —— 数据目录找错地方时一眼看出是谁定的。
    const newEnvDir = process.env.DSH_PROJENNIAL_DATA_DIR || '';
    const legacyEnvDir = process.env.DSH_PM_DATA_DIR || '';
    const baseDir = cfg.dataDir || newEnvDir || legacyEnvDir || DEFAULT_DATA_DIR;
    const dataDirSource = cfg.dataDir ? '插件配置'
      : (newEnvDir ? '环境变量 DSH_PROJENNIAL_DATA_DIR'
        : (legacyEnvDir ? '环境变量 DSH_PM_DATA_DIR（旧版兼容）' : '默认位置'));
    if (!cfg.dataDir && !newEnvDir && !legacyEnvDir) migrateLegacyDataDir(baseDir);
    const wantPort = Number.isInteger(cfg.port) ? cfg.port : 0;

    // 启动状态机：路由先注册，所以任何时刻 /pm/ 都能说清自己处于哪一步
    const state = { phase: 'starting', error: '', inst: null, version: '' };
    let disposeRoute = null;

    const started = (async () => {
      try {
        const inst = await createServer({
          baseDir,
          port: wantPort,
          noBrowser: true,
          quiet: true,
          // 灵感页直接使用当前 DSH 默认模型；每次请求实时读取，切换模型无需重启内嵌服务
          inspirationAi: createInspirationAi(ctx),
          // todo「执行」需要把项目目录映射到 DSH 工作区；解析器只读注册表，不直接执行任务
          workspaceResolver: createWorkspaceResolver(ctx),
          onLog: (line) => log(ctx, 'info', '[projennial] ' + line)
        });
        state.inst = inst;
        state.version = (inst.app && inst.app.version) || '';
        state.phase = 'ready';
        log(ctx, 'info', `[projennial] 内嵌服务已就绪：${inst.url}（数据目录：${baseDir}，来源：${dataDirSource}）`);
        return inst;
      } catch (err) {
        state.phase = 'failed';
        state.error = String((err && err.message) || err);
        log(ctx, 'warn', '[projennial] 内嵌服务启动失败：' + state.error);
        throw err;
      }
    })();
    // 启动结果收敛成 settle：成功/失败都不抛，等待方据此决定渲染什么
    const settle = started.then(() => 'ready', () => 'failed');
    // 吞掉 rejection：启动失败已在上面记了日志，不能让未处理拒绝冒泡拖垮 profile
    settle.catch(() => { });

    /** 等启动落定，最多 ms 毫秒；超时返回 'timeout'（服务仍可能稍后起来） */
    async function waitSettle(ms) {
      let timer = null;
      const timeout = new Promise((r) => { timer = setTimeout(() => r('timeout'), ms); });
      try { return await Promise.race([settle, timeout]); }
      finally { if (timer) clearTimeout(timer); }
    }

    const hasWebServer = !!(ctx.webServer && typeof ctx.webServer.register === 'function');

    if (hasWebServer) {
      disposeRoute = ctx.webServer.register({
        kind: 'prefix',
        path: '/pm',
        handler: async (req, res) => {
          const url = new URL(req.url, 'http://localhost');

          // 刚开机就来访问：先给启动一点时间，别急着甩「正在启动…」页
          if (state.phase === 'starting') await waitSettle(START_WAIT_MS);

          // /pm/info → 插件与内嵌服务的实时状态（JSON），供发现/直连/排查
          if (url.pathname === '/pm/info' || url.pathname === '/pm/info/') {
            const health = state.inst ? await probeHealth(state.inst.url) : { ok: false, reason: state.error || '尚未启动' };
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({
              ok: state.phase === 'ready',
              phase: state.phase,
              healthy: !!health.ok,
              error: state.error || health.reason || '',
              version: state.version,
              url: state.inst ? state.inst.url : '',
              baseDir,
              dataDirSource,
              port: state.inst ? state.inst.port : wantPort
            }, null, 2));
            return;
          }

          if (state.phase === 'starting') {
            sendHtml(res, fallbackHtml({
              title: 'Projennial · 年轮 正在启动…',
              reason: '内嵌服务已开始启动，页面会在 2 秒后自动重试。',
              url: '', baseDir, version: '', starting: true
            }));
            return;
          }

          if (state.phase === 'failed') {
            sendHtml(res, fallbackHtml({
              title: 'Projennial · 年轮 内嵌服务启动失败',
              reason: state.error || '未知原因',
              url: '', baseDir, version: state.version, starting: false
            }));
            return;
          }

          // 远程访问：iframe 指向的 127.0.0.1 是「对方那台机器」，必然打不开。
          // 服务端探测是好的，所以只看探测结果会给出一个坏掉的 iframe —— 这里直接说清楚。
          if (isRemoteClient(req)) {
            sendHtml(res, fallbackHtml({
              title: 'Projennial · 年轮 只能在 DSH 所在的那台电脑上打开',
              reason: '内嵌的 Projennial · 年轮 只监听宿主机回环地址（' + state.inst.url + '），'
                + '你当前是从另一台设备访问 DSH 的，那台设备上的 127.0.0.1 并不是这台电脑。',
              url: state.inst.url, baseDir, version: state.version, remote: true,
              hint: '怎么办：在运行 dsh 的这台电脑上打开 <code>' + esc('http://127.0.0.1') + '</code> 对应端口的 <code>/pm/</code>；'
                + '或者直接用桌面版 / 局域网版 Projennial · 年轮（它们各自带访问控制）。<br>'
                + '不建议把内嵌服务直接暴露到局域网 —— 它没有访问口令。'
            }));
            return;
          }

          const health = await probeHealth(state.inst.url);
          if (!health.ok) {
            sendHtml(res, fallbackHtml({
              title: 'Projennial · 年轮 内嵌服务无响应',
              reason: health.reason || '健康检查未通过',
              url: state.inst.url, baseDir, version: state.version, starting: false
            }));
            return;
          }

          sendHtml(res, wrapHtml(state.inst.url, state.version, url.searchParams.get('embed') === '1'));
        }
      });
      log(ctx, 'info', `[projennial] 已在 dsh Web UI 注册 /pm 路由（数据目录：${baseDir}）`);
    } else {
      // 降级：没有 webServer 就没地方挂路由，至少等服务起来把直连地址打出来
      settle.then(() => {
        if (state.inst) log(ctx, 'warn', '[projennial] dsh 无 webServer 服务，仅内嵌启动；请直接访问 ' + state.inst.url);
      }).catch(() => { });
    }

    // Cordis effect 返回值即 dispose：卸载插件时关路由、关服务
    return () => {
      return started
        .then((inst) => {
          if (typeof disposeRoute === 'function') disposeRoute();
          return inst && inst.close();
        })
        .catch(() => {
          if (typeof disposeRoute === 'function') disposeRoute();
        });
    };
  }, 'projennial: embedded server');
}

/**
 * 定点验证通道：把纯函数露出来给测试直接断言（渲染结果、转义、探测超时行为）。
 * 与 server/lib/folderPicker.js 的 `_internals.buildScript()` 同一套做法 ——
 * 不属于对外契约，插件代码自身不要依赖它。
 */
export const _internals = { wrapHtml, fallbackHtml, probeHealth, migrateLegacyDataDir, BAR_H, PROBE_TIMEOUT_MS };
