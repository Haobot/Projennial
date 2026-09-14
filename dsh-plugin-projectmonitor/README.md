# dsh-plugin-projectmonitor

把 ProjectMonitor 多项目管理控制台作为插件嵌入 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）的 Web UI。

## 它做什么

- 插件加载时在 dsh 进程内启动完整的 ProjectMonitor 服务（`127.0.0.1:<系统分配端口>`，`port:0` 永不冲突）
- 在 dsh Web UI 同域注册 `/pm` 路由：iframe 包装页，直接承载 ProjectMonitor 完整界面（前端跑在独立源上，零改动）
- `GET /pm/info` 返回内嵌服务的直连地址（JSON），iframe 被 CSP 拦截时可改用新标签页直连
- 插件卸载（dispose）时优雅关闭内嵌服务、注销路由

## 安装

前置：Node ≥ 22、pnpm ≥ 10、已 `npm install -g @deepseek-ai/dsh`。

```bash
# 1. 先生成/刷新内嵌副本（必须；改了 server/、web/、config.default.json 后都要重跑）
node tools/sync-dsh-plugin.js

# 2. 安装到 web profile（本地目录安装为 pnpm link，插件目录的改动重启即生效）
dsh plugin --profile web add <本目录绝对路径>

# 3. 验证插件树与文件落盘
dsh --profile web --dump-config
dir %USERPROFILE%\.dsh\profiles\web\node_modules\dsh-plugin-projectmonitor

# 4. 重启 dsh web 后访问 http://localhost:<port>/pm/
dsh web
```

冒烟测试（无需安装 dsh，21 项：vendor 一致性、启动、路由、dispose、降级）：

```bash
node tests/dsh-plugin-smoke.js
```

## 数据目录

默认 `%USERPROFILE%\.dsh\projectmonitor-data\`，与桌面版 `%APPDATA%\ProjectMonitor\` **相互独立**
（CSV 存储只有进程内锁，两个进程同时写同一份数据会丢更新）。

用环境变量 `DSH_PM_DATA_DIR` 覆盖，例如指向桌面版数据目录实现共享 —— 但必须保证同一时刻只有一个实例在写。

## 结构与原理

```
index.js            插件入口：createRequire 加载 pm/server/server.js（CJS），
                    createServer({ port: 0, ... }) 内嵌启动，注册 /pm 路由
cordis.patch.yml    bundle 声明（把插件注册进 profile 插件树）
pm/                 生成物：ProjectMonitor 的 server/ + web/ + config.default.json 副本
                    （server.js 按 __dirname 定位它们；pm/package.json 标记 {"type":"commonjs"}
                      确保 ESM 插件包内的 require 按 CJS 加载）
```

与桌面壳同思路（见主 README「桌面壳架构」）：baseDir 注入 + port:0 系统分配 + 前端独立源承载。
路由用 iframe 而非路径反代，因为 ProjectMonitor 前端使用根绝对路径 `fetch('/api/...')`。

## 卸载

```bash
dsh plugin --profile web remove dsh-plugin-projectmonitor
```

卸载后内嵌服务随 dispose 关闭、端口释放。
