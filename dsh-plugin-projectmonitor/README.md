# dsh-plugin-projectmonitor

把 ProjectMonitor 多项目管理控制台作为插件嵌入 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）的 Web UI。

## 它做什么

**浏览器侧（一键入口 + 滑出抽屉）** —— 不用记 URL、不用敲地址栏：

- 在**侧栏底部、设置按钮上方**加一个 ProjectMonitor 入口（侧栏收起成 56px 轨道时自动变图标按钮，
  宽栏时显示图标 + 名字 + 内嵌服务健康点）
- 点开后从**右缘滑出抽屉**，里面就是完整界面；抽屉是浮层，不挤压会话区
- 抽屉顶栏是**四个图标按钮**（不占文字宽度）：刷新（重建 iframe）/ 在新标签打开 / 全屏（再点还原）/ 关闭。
  悬停有中文说明，`aria-label` 保留，读屏认得出
- **点抽屉以外的任何地方就自动折叠**（左侧会话区、侧栏都算）；在 PM 界面里操作**不会**误关 ——
  iframe 里的点击不冒泡到外层文档
- 折叠后**右缘正中留一个拉杆**（15×66，半透明，悬停变亮），点它就能把抽屉拉回来，
  不必绕回左下角的侧栏入口
- 左缘可拖拽调宽，宽度记在 localStorage；窗口变窄时自动收进可视区
- 抽屉里的界面走 `/pm/?embed=1`，省掉包装页那条顶栏（否则抽屉里会有两条杠）

**服务端侧（内嵌服务 + 兜底）**：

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
| 侧栏底部没有 ProjectMonitor 入口 | 客户端 bundle 没加载：先看 `/plugins/dsh-plugin-projectmonitor/client.js` 是否 200；再看 dsh 启动日志有没有 `did not activate`（多半是 `dsh.client.inject` 写了包名而不是服务名 `slots`） |
| 抽屉打开了但里面空白 | 这是内嵌服务的问题、不是抽屉的问题：点抽屉里的「新标签打开」看 `/pm/` 是否正常，再按上一行的办法查 |
| 插件改了代码但 dsh 里没变化 | 插件代码在 dsh 启动时 require 进内存，**必须重启 dsh**；只有 `pm/web/` 下的静态前端是每次请求现读盘、不用重启。**「半新半旧」判据**：磁盘副本 grep 是新的 ✅、静态 `app.js` 是新的 ✅、但 `/api/bootstrap` 下发的 cap 还是旧的 ❌ → 就是宿主进程里的 Node 模块缓存，刷新无效，⌘Q 重启 DSH 才生效（复盘详见 `docs/05-经验与教训.md`） |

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

冒烟测试（无需安装 dsh，75 项：vendor 一致性、启动、路由、dispose、降级、兜底页真失败、
远程访问、渲染转义、配置 schema 与优先级、客户端半侧静态契约）：

```bash
node tests/dsh-plugin-smoke.js
```

## 配置

插件声明了 Cordis `Config`（Standard Schema v1），**按 profile 的 `cordis.patch.yml` 以 loader 条目 id 覆盖**：

```yaml
# ~/.dsh/profiles/web/cordis.patch.yml
- id: projectmonitor
  config:
    dataDir: 'D:\pm-data'   # CSV 数据目录；留空则按下方的优先级回退
    port: 8790               # 内嵌服务端口；0（默认）= 由系统分配
```

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `dataDir` | string | `''` | CSV 数据目录。留空 = 逐级回退 |
| `port` | integer 0-65535 | `0` | 内嵌服务端口。`0` = 系统分配（默认，永不冲突）；写死端口便于直接访问/加书签，被占用时自动 +1 重试 |

改了 patch 之后**要重启 dsh**（配置在插件启动时解析）。

> ⚠️ **配置写错会让 dsh 整个起不来**，不是静默忽略 —— 校验失败时 dsh 会拒绝装载插件树并打印
> 逐条原因与字段路径（例：`unknown 配置项 datDir (at datDir)`）。这是 cordis 的既定策略：宁可
> 起不来，也不带着错配置半死不活。看到这种报错就改 patch 里的键名/取值，别去翻插件代码。
>
> 拼错的键**故意**不放过：静默失效的配置项是最难查的一类问题。

### 数据目录的优先级

`插件配置 dataDir` → `环境变量 DSH_PM_DATA_DIR` → `默认 %USERPROFILE%\.dsh\projectmonitor-data\`

当前生效的是哪一级、以及实际落在哪，直接看 `GET /pm/info` 的 `baseDir` 与 `dataDirSource`
（`插件配置` / `环境变量 DSH_PM_DATA_DIR` / `默认位置`）—— 数据目录找错地方时一眼看出是谁定的。

与桌面版 `%APPDATA%\ProjectMonitor\` **相互独立**（CSV 存储只有进程内锁，两个进程同时写同一份数据会丢更新）。
想共享就显式指向同一目录，但必须保证同一时刻只有一个实例在写。

### 这个配置会出现在 dsh 的哪个界面里？

- **「插件清单」标签页**：只会显示 loader 条目（id / 模块名 / 启用状态 / Cordis 挂载状态），
  **不显示也不支持编辑配置值** —— 该投影在 DSH 里被明确设计为只读。
- **「插件配置」标签页**：要出现在那里，插件必须在 Host 侧注册 settings 命名空间、**并自带一份
  手写的 React 客户端 bundle**（dsh.client 的 lazy-CJS factory 格式；产它的构建预设未随 npm 发布）。
  本插件没有做这一层，所以那个标签页里不会有它。

## 客户端半侧是怎么挂上去的（改之前先读）

`lib/client.js` 是**手写的惰性 CJS factory**，不是构建产物 —— 客户端模块系统只认
「执行时调 `window.__ModuleLoader__.load({id, factory})`、factory 里 `require`」这一个契约，
React 由外壳统一播种。所以它**不写 JSX**（那需要构建），一律 `React.createElement`。

它占两个官方插槽，都是 `kind:'list'`、`replaceRisk:'none'`，即公开留给第三方加的：

| 插槽 | 用途 | 注册要求 |
|---|---|---|
| `sidebar.footer.action` | 侧栏底部、设置旁边的动作位 → 一键入口 | `id`（必填）、`order`、`label` |
| `shell.overlay` | **横跨整个框架的浮动层**（在各列之上、且在各列滚动容器之外）→ 抽屉 | 同上 |

三个最容易踩死的点（冒烟测试第 9 组已逐条钉住）：

1. **`package.json` 必须声明 `exports["./client"]`** —— 否则 DSH 根本发现不了这个 bundle
   （Host 侧扫已启用的 Loader 条目、解析 `exports["./client"]`、再从 `/plugins/<包名>/client.js` 提供）。
2. **`dsh.client.inject` 里要写「服务名」，不是包名。** 插槽注册表就叫 `'slots'`。
   写成 `@deepseek-ai/dsh-client-runtime` 这种包名，插件会永远停在
   `pending (waiting for services: ...)`，而且整个 web 启动会因此报
   「N entry did not activate」—— 实测踩过。
3. **bundle 里只能 `require` 外壳统一播种的模块**（React 与 `react/jsx-runtime`）。
   多 require 一个，浏览器里直接崩；构建期有纯度门禁，手写没有，只能靠这条测试兜。

**抽屉为什么不用 `createPortal(..., document.body)`**：DSH 有专门给「自己的浮层」准备的
`shell.overlay`（框架级、天然点击穿透，直到条目自己声明 `pointer-events`）。
用它既不用跟 React 的挂载点较劲，也不会被某列的滚动容器裁掉。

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
