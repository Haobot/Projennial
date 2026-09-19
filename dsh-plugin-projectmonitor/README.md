# dsh-plugin-projectmonitor

把 ProjectMonitor 多项目管理控制台作为插件嵌入 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）的 Web UI。

## 它做什么

- 插件加载时在 dsh 进程内启动完整的 ProjectMonitor 服务（`127.0.0.1:<系统分配端口>`，`port:0` 永不冲突）
- 在 dsh Web UI 同域注册 `/pm` 路由：iframe 包装页 + 一条 30px 顶栏（状态点 / 版本 / 「在新标签页打开」），
  直接承载 ProjectMonitor 完整界面（前端跑在独立源上，零改动）
- `GET /pm/info` 返回插件与内嵌服务的实时状态 JSON（`phase` / `healthy` / `version` / `url` / `baseDir`）
- **不会白屏**：`/pm/` 每次渲染前探测内嵌服务的 `/api/health`，健康才嵌 iframe；
  启动中显示「正在启动…」并自动重试，失败/无响应显示兜底页（原因 + 直连地址 + 重试按钮）
- **远程访问不糊弄**：内嵌服务只监听宿主回环地址。若你从另一台设备打开 DSH，`/pm/` 会明确告诉你
  「只能在 DSH 所在的那台电脑上打开」，而不是给你一个注定连不上的 iframe（服务端探测此时是好的，
  只看探测结果会误判）
- 插件卸载（dispose）时优雅关闭内嵌服务、注销路由

**路由先注册、服务后启动**：注册不依赖启动结果，所以「内嵌服务起不来」也能在 `/pm/` 上看到说明原因的页面，
而不是 dsh 的 404 或一页空白 iframe。请求打到 `/pm` 时若服务仍在启动，会先等最多 4 秒再决定渲染什么。

### 排查

| 现象 | 先看 |
|---|---|
| `/pm/` 显示「内嵌服务无响应」 | 点兜底页的「直接打开内嵌服务」确认端口是否可连；看 dsh 日志里 `[projectmonitor]` 行 |
| `/pm/` 界面正常但样式/脚本 404 | 插件副本缺失或过期 → `node tools/sync-dsh-plugin.js` 后重启 dsh |
| 插件整个没加载 | `dsh --profile web --dump-config` 看有没有 `id: projectmonitor`；确认 profile 的 link 路径真实存在 |
| 从手机/另一台电脑打开 `/pm/` 提示「只能在宿主机打开」 | 预期行为：内嵌服务只监听 `127.0.0.1`，且**没有访问口令**。请在宿主电脑上打开，或用桌面版 / 局域网版 |
| 插件改了代码但 dsh 里没变化 | 插件代码在 dsh 启动时 require 进内存，**必须重启 dsh**；只有 `pm/web/` 下的静态前端是每次请求现读盘、不用重启 |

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
