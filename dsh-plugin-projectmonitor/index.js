/**
 * dsh-plugin-projectmonitor —— DeepSeek Harness 插件入口（Node 侧）。
 *
 * 做的事：
 *   1. 用 createRequire 加载内嵌的 ProjectMonitor 服务（CJS），在 dsh 进程内
 *      启动于 127.0.0.1:<系统分配端口>（port:0，永不冲突）；
 *   2. 通过 dsh 的 webServer 服务注册 /pm 路由 —— 一个 iframe 包装页，
 *      让 dsh Web UI（http://localhost:5173/pm/）里直接使用 ProjectMonitor 完整界面。
 *      选 iframe 而非路径反代：ProjectMonitor 前端用根绝对路径 fetch('/api/...')，
 *      独立源承载前端可一行不改（与桌面壳同思路）。
 *   3. 插件卸载（dispose）时优雅关闭内嵌服务，释放端口。
 *
 * 健壮性约定：
 *   - 不声明 inject：ctx.webServer 缺失时降级为只打印内嵌 URL，不影响 dsh 其余功能；
 *   - 启动失败只打日志，绝不让异常冒泡拖垮整个 profile；
 *   - 数据目录默认 %USERPROFILE%\.dsh\projectmonitor-data（独立，避免与桌面版
 *     双进程写同一批 CSV），可用环境变量 DSH_PM_DATA_DIR 覆盖。
 */

import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';

export const name = 'dsh-plugin-projectmonitor';
// 声明依赖注入：Cordis 中未声明的服务在 ctx 上可能取不到（直接访问会抛错），
// 参考 dsh 内置插件的写法（如 dsh-client-hmr: inject = ["clientModules", "webServer"]）。
// webServer 是 web profile 的核心服务，声明它是安全的；运行时空值守卫仍保留。
export const inject = ['webServer'];

const require = createRequire(import.meta.url);
// pm/ 子树带独立的 package.json 标记（{"type":"commonjs"}），由 tools/sync-dsh-plugin.js 生成，
// 确保这里的 require 按 CommonJS 加载 ProjectMonitor（插件包根本身是 ESM）。
const { createServer } = require('./pm/server/server.js');

const WRAP_HTML = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>ProjectMonitor</title>
<style>html,body{margin:0;height:100%}iframe{border:0;width:100vw;height:100vh;display:block}</style>
</head>
<body><iframe src="__PM_URL__" title="ProjectMonitor"></iframe></body>
</html>
`;

function log(ctx, level, msg) {
  const l = ctx && ctx.logger;
  try {
    if (l && typeof l[level] === 'function') l[level](msg);
    else console.log(msg);
  } catch (e) { /* 日志失败不影响功能 */ }
}

export function apply(ctx) {
  ctx.effect(() => {
    const baseDir = process.env.DSH_PM_DATA_DIR
      || path.join(homedir(), '.dsh', 'projectmonitor-data');

    let inst = null;
    let disposeRoute = null;

    const started = (async () => {
      inst = await createServer({
        baseDir,
        port: 0,
        noBrowser: true,
        quiet: true,
        onLog: (line) => log(ctx, 'info', '[projectmonitor] ' + line)
      });

      if (ctx.webServer && typeof ctx.webServer.register === 'function') {
        disposeRoute = ctx.webServer.register({
          kind: 'prefix',
          path: '/pm',
          handler: (req, res) => {
            const url = new URL(req.url, 'http://localhost');
            // /pm/info → 返回内嵌服务真实地址（JSON），供外部发现/直连
            if (url.pathname === '/pm/info' || url.pathname === '/pm/info/') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true, url: inst.url, baseDir }));
              return;
            }
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(WRAP_HTML.replace('__PM_URL__', inst.url));
          }
        });
        log(ctx, 'info', `[projectmonitor] 已在 dsh Web UI 注册 /pm 路由（数据目录：${baseDir}）`);
      } else {
        log(ctx, 'warn', '[projectmonitor] dsh 无 webServer 服务，仅内嵌启动；请直接访问 ' + inst.url);
      }
      log(ctx, 'info', '[projectmonitor] 服务地址：' + inst.url);
    })();

    started.catch((err) => {
      log(ctx, 'warn', '[projectmonitor] 启动失败（不影响 dsh 其他功能）：' + (err && err.message || err));
    });

    // Cordis effect 返回值即 dispose：卸载插件时关路由、关服务
    return () => {
      return started
        .then(() => {
          if (typeof disposeRoute === 'function') disposeRoute();
          return inst && inst.close();
        })
        .catch(() => { });
    };
  }, 'projectmonitor: embedded server');
}
