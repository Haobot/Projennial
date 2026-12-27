# dsh-projennial · Projennial · 年轮 DSH 插件

**简体中文** | [English](README.en.md)

把 **Projennial · 年轮** 作为插件嵌入 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）的 Web UI。
**客户端模式（v2.0.2+）**：它是**桌面实例的全界面客户端** —— 不自带服务、不写自己的数据目录；通过
`~/.projectmonitor/instance.json` 找到正在运行的 Projennial 桌面版 / CLI 实例，把那份实例的完整界面放进 DSH 侧栏抽屉。

> ⚠️ **必须先下载并运行 Projennial 客户端**：本 npm 包只是 Projennial 桌面客户端（或 CLI 实例）的 DSH 界面客户端，
> **本身不含服务端、不能单独工作**。请先从 [Projennial 下载页](https://dl.davenger.cloud/projennial/) 下载并安装
> **Projennial 桌面客户端**（Windows / macOS），启动后再装本插件；也可改用 CLI 实例。
> 客户端没有运行时，`/pm/` 只会显示「等待 Projennial · 年轮 桌面版」的兜底页。

> 一瞬间写出来，一年年养下去。Built in a flash. Kept for years.
> 插件里的界面、入口与外壳页都沿用 [品牌手册](https://github.com/Haobot/Projennial/blob/main/brand/projennial/BRAND-BOOK.md) 的年轮 p 图标、深松绿 / 燕麦纸 / 赭金配色与克制的语气。

**DSH 插件页**：中文界面显示 **Projennial · 年轮**，英文界面显示 **Projennial**；卡片、详情和插件行使用与 `/pm/` 相同的年轮 p 图标（`pm/web/icon.svg`）。标题和说明来自 `locale/en.json`、`locale/zh.json` 的 `meta`，`package.json` 的 `icon` 指向该图标；这些展示元信息不启用插件也会被 DSH 读取。

> **界面语言**：界面提供中文 / English 切换（设置 → 界面语言，默认跟随系统语言，存桌面实例的 `settings.csv` 的 `ui_lang`）。

## 它做什么

**这是「桌面实例的全界面客户端」**：插件不启动内嵌服务，也不写自己的数据目录。它从
`~/.projectmonitor/instance.json` 发现正在运行的 **Projennial 桌面版 / CLI 实例**，把后者的完整界面嵌进 dsh 的侧栏抽屉。
**唯一的数据写者 = 桌面实例**。插件卸载时只注销路由 / 关模型桥，绝不关闭桌面实例。

**浏览器侧（一键入口 + 滑出抽屉）** —— 不用记 URL、不用敲地址栏：

- 在**侧栏底部、设置按钮上方**加一个 **Projennial · 年轮** 入口（年轮 p 图标；侧栏收起成 56px 轨道时只显示图标，
  宽栏时显示图标 + 「Projennial · 年轮」+ 桌面实例健康点）
- 点开后从**右缘滑出抽屉**，里面就是桌面实例的完整界面；抽屉是浮层，不挤压会话区
- 抽屉顶栏是**五个图标按钮**（不占文字宽度）：反馈建议（切到内嵌页的「反馈」视图并聚焦输入框）/ 刷新（重建 iframe）/ 在新标签打开 / 全屏（再点还原）/ 关闭。
- **用户反馈**：反馈页可提交使用建议并查看本机反馈收件箱；存桌面实例的 `data/feedback.csv`，匿名、无需登录
- **点抽屉以外的任何地方就自动折叠**（左侧会话区、侧栏都算）；在年轮界面里操作**不会**误关 ——
  iframe 里的点击不冒泡到外层文档
- 折叠后**右缘正中留一个拉杆**（15×66，半透明，悬停变亮），点它就能把抽屉拉回来
- 左缘可拖拽调宽，宽度记在 localStorage；窗口变窄时自动收进可视区
- 悬浮抽屉静置约 8 秒会自动收起，但必须同时满足「光标确实离开」且「没有输入文字」；灵感草稿另存 localStorage，重载后恢复
- 抽屉里的界面走 `/pm/?embed=1`，省掉包装页那条顶栏
- **连通状态条（图标 + 文字）**：抽屉顶部显示状态图标与「已连接 Projennial 桌面客户端 v…」/「未连接 Projennial 桌面客户端」；
  `/pm/` 包装页顶栏也显示「已连接桌面客户端 v…」。断联时状态条给出「请下载并打开 Projennial 桌面客户端」和 **下载客户端 ↗** 链接
  （https://dl.davenger.cloud/projennial/），兜底页再列出下载 → 打开 → 自动重试步骤与最新客户端版本
- **更新提示**：发现新版时顶栏 / 抽屉显示「桌面客户端有新版本 vX（当前 vY）· 去下载 ↗」或
  「DSH 插件有新版本 X（当前 Y）· 查看更新 ↗」（分别链到下载页 / npm 包页）。后台每 6 小时查一次：
  插件版来自 npm registry（npmmirror 备源），客户端版来自下载页 JSON-LD（GitHub Releases 备源）；
  `PM_DSH_UPDATE_CHECK=0` 可关闭更新检查

**服务端侧（桌面实例客户端 + 兜底）**：

- 每次 `/pm` 请求都重新读 `~/.projectmonitor/instance.json`（`PM_INSTANCE_FILE` 或插件配置 `instanceFile` 可覆盖）并探测
  桌面实例的 `/api/health`；桌面版重启换端口后，下一次刷新就自动跟上
- 在 dsh Web UI 同域注册 `/pm` 路由：iframe 包装页 + 一条顶栏（连通图标 + 「已连接桌面客户端 v…」/ 更新提示 / 「在新标签页打开」）；
  iframe 的 src 就是桌面实例 URL，前端跑在独立源上、**一行不改**
- 两层 iframe 都声明 `allow="clipboard-write"`：跨源 iframe 里点「复制提示词」也能写系统剪贴板
- `GET /pm/info` 返回实时状态 JSON：`phase`（`ready` / `disconnected` / `unhealthy`）/ `healthy` / `version` / `url` /
  `dataDir`（来自桌面 `/api/health`）/ `instanceFile` / `mode: 'desktop-client'` / `inspirationBridge` /
  `pluginVersion` / `downloadUrl` / `npmUrl` / `updateCheck`（`client`、`plugin` 各带 `current` / `latest` / `available`）
- **不会白屏**：找不到实例 / 无响应显示兜底页（原因 + 下载客户端按钮与下载网址 + 重试 + 直连地址），每 2 秒自动重试；
  等到桌面实例起来后同一 `/pm/` 页面自动嵌上完整界面（无需重启 dsh）
- **远程访问不糊弄**：桌面实例只监听回环地址。若从另一台设备打开 DSH 的 `/pm/`，页面会说明
  「只能在 DSH 所在的那台电脑上打开」，而不会给一个注定连不上的 iframe
- **灵感页仍用当前 DSH 模型**：插件在 `127.0.0.1` 起一个只接受随机 token 的回环小桥（描述写
  `~/.projectmonitor/dsh-inspiration-bridge.json`）；桌面实例的 `server/lib/dshBridge.js` 读到它后，
  `/api/inspirations` 的 AI 归类继续走 `ctx.llm.stream`（当前 `agentDefaultModel.currentSelection()`），
  不用另配 API Key。桥不可用时自动回退到桌面实例原本的 api / cli / manual 设置
- **在 DSH 窗口执行待办**：桌面服务没有 DSH 的 `workspaceResolver`，`/api/tasks/:id/dsh-target` 会
  `available:false`；前端自动退回 `/api/tasks/:id/prompt` 取提示词，再由 DSH 窗口侧的 `wakeDshTask` 按
  `folderPath` 定位 / 创建 DSH 工作区并提交。效果与原内嵌模式一致
- 卸载（dispose）时注销 `/pm` 路由、关闭模型桥并删除描述文件；**不关闭桌面实例**

**它不做什么**：不启动 `createServer`，不写 `~/.dsh/projennial-data`，不注册 `instance.json`，
不提供跨机 Peer（这是桌面版 / CLI 实例的能力）。旧内嵌数据目录若存在会原样留在磁盘上，不删、也不会自动合并进桌面数据。

### 灵感页的当前模型桥接

- `lib/inspireAi.js` 的 `createInspirationAi(ctx)` 在每次请求时读取 `ctx.get('llm')` 与
  `ctx.get('agentDefaultModel').currentSelection()`，把 `{ provider, model, reasoningEffort? }` 传给 `llm.stream`；
  只拼接正文 `text-delta`（忽略 reasoning），`finish.kind=error/aborted` 或异常转成 `{ ok:false, error }`。
- `index.js` 不再把这些能力注入内嵌服务，而是启动一个仅本机可达的 HTTP 桥（`127.0.0.1:0`）：`GET /info`、
  `POST /generate`（带 `x-projennial-bridge-token` 随机 token）。描述文件 `dsh-inspiration-bridge.json` 以 0600
  写在与 `instance.json` 相同的目录（`PM_DSH_BRIDGE_FILE` 可覆盖，测试用）。
- 桌面实例的 `server/lib/dshBridge.js` 每次灵感请求读取这份描述，把 `info()` / `generate()` 接到
  DSH 默认模型上；读不到、超时或 DSH 未选模型时回退到桌面设置里的 api / cli / manual。
- 归类请求**不传 tools**、不创建会话；只把现有项目 id / 名称 / 目标和用户原文交给模型，要求返回 JSON。
- 修改 `index.js` / `lib/inspireAi.js` 后需 **重启 DSH**；模型切换本身不需要重启（实时读取当前选择）。

### 排查

| 现象 | 先看 |
|---|---|
| `/pm/` 写「等待 Projennial · 年轮 桌面版」 | 先启动 Projennial 桌面版，确认 `~/.projectmonitor/instance.json` 存在；`/pm/info` 的 `phase` / `error` 会说明原因。页面每 2 秒自动重试 |
| `/pm/` 写「桌面实例无响应」 | 实例发现文件可能 stale：重启桌面版；或看 `/pm/info` 的 `url` 后 `curl <url>/api/health` |
| 桌面版重启换端口后页面还是旧的 | 刷新即可 —— 每次 `/pm` 都重新读 `instance.json`；`/pm/info` 会给出当前 `url` |
| 从手机 / 另一台电脑打开 `/pm/` 提示「只能在宿主机打开」 | 预期行为：桌面实例只监听 `127.0.0.1` 且没有访问口令。请在宿主电脑上打开，或用桌面版 / 局域网版 |
| 侧栏底部没有 Projennial 入口 | 客户端 bundle 没加载：看 `/plugins/dsh-projennial/client.js` 是否 200；再看 dsh 启动日志有没有 `did not activate` |
| 抽屉打开了但里面空白 | 点抽屉里的「新标签打开」看 `/pm/`；`/pm/info` 的 `phase` / `error` 会给原因（不是 DSH 抽屉的问题） |
| 插件改了代码但 dsh 里没变化 | Host 侧 `index.js` 在 dsh 启动时加载：必须重启 dsh。**界面代码现在来自桌面实例**：改了 `server/` / `web/` 要先重建桌面版（`npm run dist:mac`）并重开它 |
| 灵感页显示「未配置自动解析」 | 如果没有可用的 DSH 模型桥就回退桌面设置；在桌面版「设置 → AI 派发」配置 api / cli，或确认 DSH 正在运行且选了默认模型 |
| `/api/tasks/:id/dsh-target` 返回 `available:false` | 客户端模式的预期：前端会回退 `/prompt` + DSH 窗口侧 `wakeDshTask`。**要重建桌面版（含该前端改动）** 才生效 |

## 安装

> ⚠️ **只装 npm 插件不够**：它只是 Projennial 客户端的前端界面，**必须先下载并运行 Projennial 桌面客户端**（Windows / macOS），
> 或同版本 CLI 实例。客户端没有运行时，`/pm/` 只会显示「等待 Projennial · 年轮 桌面版」的兜底页。

### 第 0 步：下载并启动 Projennial 客户端（必需）

1. 打开 [Projennial 下载页](https://dl.davenger.cloud/projennial/)（备源：[GitHub Releases](https://github.com/Haobot/Projennial/releases/latest)），
   下载并安装对应系统的 **Projennial 桌面客户端**；也可改用 CLI 实例（`node server/server.js`）。
2. 启动客户端，确认 `~/.projectmonitor/instance.json` 已生成（Windows 在 `C:\Users\<你>\.projectmonitor\instance.json`）。
3. 保持客户端运行，再做下面的 DSH 插件安装。

前置：DSH Desktop 或 DSH CLI（要求 `engines.dsh: ^0.4.0-rc.1`，即 0.4.0-rc.1 及以上）、可用的 pnpm，**以及正在运行的 Projennial 桌面版（或 CLI 实例）** —— 客户端模式只连接它，不自己写数据。已在 DSH **0.4.0-rc.1**（Desktop，`desktop` profile）验证。

### 从 npm 安装（推荐）

```bash
# 装到正在使用的 profile（桌面版用 desktop，Web CLI 用 web）
dsh plugin --profile web add dsh-projennial@2.0.4

# 确认插件层已经加入组合（输出里应有 id: projennial）
dsh --profile web --dump-config
```

安装后重启 dsh，访问 `http://localhost:<port>/pm/`，或点侧栏底部的 **Projennial · 年轮** 入口。
升级用 `dsh plugin --profile web add dsh-projennial@latest`。

> **装到正在运行的那个 profile**：桌面版用的是自己的 `desktop` profile，和旧的 CLI `web` profile 是两套独立配置；
> 在桌面版里装进 `web` profile，侧栏里不会出现入口。桌面版也可以在 **设置 → 插件 → 添加插件 → 安装第三方插件**
> 里直接填 npm 包名 `dsh-projennial`。

### 从本地目录安装（开发用）

```bash
# 1. 刷新插件包里的附属副本（icon / vendor 一致性测试用；改 server/、web/、config.default.json 后重跑）
node tools/sync-dsh-plugin.js

# 2. 安装到正在使用的 profile（本地目录安装为 pnpm link，插件目录的改动重启/重载即生效）
#    Web CLI 用 web；Desktop 用 desktop（或直接在插件页添加本地目录）
dsh plugin --profile web add <本目录绝对路径>

# 3. 验证插件树与文件落盘
dsh --profile web --dump-config
dir %USERPROFILE%\.dsh\profiles\web\node_modules\dsh-projennial

# 4. 重启 dsh web 后访问 http://localhost:<port>/pm/
dsh web
```

冒烟测试（无需安装 dsh：vendor 一致性、桌面实例发现、/pm 与 /pm/info、模型桥、dispose、兜底页、动态端口、
远程访问、渲染转义、配置 schema、客户端半侧静态契约（含 iframe 的 clipboard-write 委托））：

```bash
node tests/dsh-plugin-smoke.js
```

## 配置

客户端模式只需要一个可选的 `instanceFile`（留空 = `PM_INSTANCE_FILE` → `~/.projectmonitor/instance.json`）：

```yaml
# ~/.dsh/profiles/desktop/cordis.patch.yml
- id: projennial
  config:
    instanceFile: '/Users/you/.projectmonitor/instance.json'
```

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `instanceFile` | string | `''` | 桌面实例发现文件路径；留空走 `PM_INSTANCE_FILE` / 默认 `~/.projectmonitor/instance.json` |

> **旧配置兼容**：上一个内嵌版本的 `dataDir` / `port` 字段仍会被接受、但**不再生效**（启动时日志会告警；
> 不让旧 profile 的配置校验把 dsh 整个卡死）。旧内嵌数据目录（`~/.dsh/projennial-data` 或更早的
> `~/.dsh/projectmonitor-data`）原样留在磁盘上，**不删也不会自动合并**到桌面版数据。需要搬数据请用桌面版导出 / 导入。

改了 patch 之后**要重启 dsh**（配置在插件启动时解析）。

> ⚠️ **未知配置项仍会让 dsh 整个起不来** —— 校验失败时 dsh 会拒绝装载插件树并打印逐条原因与字段路径。
> 拼错的键（如 `datDir`）故意不放过 —— 静默失效是最难查的一类问题。

### 数据目录

客户端模式下插件**没有自己的 data 目录**：`/pm/info` 的 `dataDir` / `baseDir` 直接来自桌面实例
`/api/health` 的 `dataDir`（`dataDirSource` 固定为「桌面实例」）。**唯一写者就是桌面实例**，不要试图同时起第二个写者。

### 这个配置会出现在 dsh 的哪个界面里？

- **「插件清单」标签页**：只会显示 loader 条目（id / 模块名 / 启用状态 / Cordis 挂载状态），
  **不显示也不支持编辑配置值** —— 该投影在 DSH 里被明确设计为只读。
- **「插件配置」标签页**：要出现在那里，插件必须在 Host 侧注册 settings 命名空间并自带 React 客户端 bundle。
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
2. **两个 `inject` 不是一回事（DSH 0.3 起）。**
   - `package.json` 的 `dsh.client.inject` 是**客户端包依赖边**：写两个插槽的宿主包
     `@deepseek-ai/dsh-client-ui-sidebar`、`@deepseek-ai/dsh-client-ui-layout`，让它们的模块先到；
   - 真正的 **Cordis 服务注入**写在客户端模块导出的 `inject: ['slots']`（插槽注册表服务名）。
   早先把 `dsh.client.inject` 写成服务名 `'slots'` 是旧语义，在 0.3.0-rc.4 下虽然被容忍，
   但它不是合法包名，已纠正；反过来把模块的 `inject` 写成包名会一直 pending。
3. **bundle 里只能 `require` 外壳统一播种的模块**（React 与 `react/jsx-runtime`）。
   多 require 一个，浏览器里直接崩；构建期有纯度门禁，手写没有，只能靠这条测试兜。

**抽屉为什么不用 `createPortal(..., document.body)`**：DSH 有专门给「自己的浮层」准备的
`shell.overlay`（框架级、天然点击穿透，直到条目自己声明 `pointer-events`）。
用它既不用跟 React 的挂载点较劲，也不会被某列的滚动容器裁掉。

## 结构与原理

```
index.js            插件入口：读 instance.json（+ /api/health）发现桌面实例；注册 /pm 包装路由；
                    起 127.0.0.1 的 DSH 模型桥；/pm/info；dispose（只注销路由/关桥）
lib/inspireAi.js    当前 DSH 默认模型的灵感归类桥（llm.stream，仅文本，不传 tools）
lib/client.js       DSH 浏览器侧：侧栏入口 + 抽屉 + DSH 任务窗口桥（未改）
lib/dshWorkspace.js 旧内嵌模式的 workspaceResolver（本版不再使用）
pm/                 附属生成副本（icon 来源 / vendor 一致性测试 / 旧版兼容；客户端模式运行时不加载）
cordis.patch.yml    bundle 声明（把插件注册进 profile 插件树）
```

客户端模式与桌面壳同思路：**前端独立源承载**、iframe 不改前端一行。区别是这里 iframe 直接指桌面实例 URL
（由 `instance.json` 发现），而不是插件进程里 `createServer` 出来的端口。schema 的字段（`phase` / `healthy` /
`url` / `version` / `dataDir`）与上一版 `/pm/info` 保持同一组主字段；新增 `mode` / `instanceFile` /
`inspirationBridge`。

## 卸载

```bash
dsh plugin --profile web remove dsh-projennial
```

曾用旧包名 `dsh-plugin-projennial` 或更早的 `dsh-plugin-projectmonitor` 时，先用旧名卸载，再按上方「安装」步骤添加新目录。卸载后 /pm 路由与模型桥关闭；桌面实例继续运行。

## 许可证

GPL-3.0-only — 见 [LICENSE](https://github.com/Haobot/Projennial/blob/main/dsh-projennial/LICENSE) 与 [THIRD-PARTY-NOTICES.md](https://github.com/Haobot/Projennial/blob/main/dsh-projennial/THIRD-PARTY-NOTICES.md)。
