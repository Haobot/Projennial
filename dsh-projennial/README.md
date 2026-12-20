# dsh-projennial · Projennial · 年轮 DSH 插件

**简体中文** | [English](README.en.md)

把 **Projennial · 年轮** 作为插件嵌入 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）的 Web UI。

> 一瞬间写出来，一年年养下去。Built in a flash. Kept for years.
> Projennial · 年轮是给 AI 时代写出来的项目，做长期照料的平台。插件里的界面、入口与外壳页都沿用 [品牌手册](https://github.com/Haobot/Projennial/blob/main/brand/projennial/BRAND-BOOK.md) 的年轮 p 图标、深松绿 / 燕麦纸 / 赭金配色与克制的语气。

**DSH 插件页**：中文界面显示 **Projennial · 年轮**，英文界面显示 **Projennial**；卡片、详情和插件行使用与 `/pm/` 相同的年轮 p 图标（`pm/web/icon.svg`）。标题和说明来自 `locale/en.json`、`locale/zh.json` 的 `meta`，`package.json` 的 `icon` 指向该图标；这些展示元信息不启用插件也会被 DSH 读取。

> **界面语言**：内嵌界面提供中文 / English 切换（设置 → 界面语言，默认跟随系统语言，存 `settings.csv` 的 `ui_lang`）。

## 它做什么

**浏览器侧（一键入口 + 滑出抽屉）** —— 不用记 URL、不用敲地址栏：

- 在**侧栏底部、设置按钮上方**加一个 **Projennial · 年轮** 入口（年轮 p 图标；侧栏收起成 56px 轨道时只显示图标，
  宽栏时显示图标 + 「Projennial · 年轮」+ 内嵌服务健康点）
- 点开后从**右缘滑出抽屉**，里面就是完整界面；抽屉是浮层，不挤压会话区
- 抽屉顶栏是**五个图标按钮**（不占文字宽度）：反馈建议（切到内嵌页的「反馈」视图并聚焦输入框）/ 刷新（重建 iframe）/ 在新标签打开 / 全屏（再点还原）/ 关闭。
- **用户反馈**：「反馈」页可提交使用建议并查看本机反馈收件箱（来源 + 提交时间 + 正文）；存 `data/feedback.csv`，匿名、无需登录，失败时行内 + toast 显示明确错误。
  悬停有中文说明，`aria-label` 保留，读屏认得出
- **点抽屉以外的任何地方就自动折叠**（左侧会话区、侧栏都算）；在年轮界面里操作**不会**误关 ——
  iframe 里的点击不冒泡到外层文档
- 折叠后**右缘正中留一个拉杆**（15×66，半透明，悬停变亮），点它就能把抽屉拉回来，
  不必绕回左下角的侧栏入口
- 左缘可拖拽调宽，宽度记在 localStorage；窗口变窄时自动收进可视区
- 悬浮抽屉静置约 8 秒会自动收起，但必须同时满足「光标确实离开」且「没有输入文字」：焦点 / 指针还在内页，或灵感输入框已有未提交文字（含语音转写）时都不隐藏；灵感草稿另存 localStorage，重载后恢复
- 抽屉里的界面走 `/pm/?embed=1`，省掉包装页那条顶栏（否则抽屉里会有两条杠）

**服务端侧（内嵌服务 + 兜底）**：

- 插件加载时在 dsh 进程内启动完整的 Projennial 服务（`127.0.0.1:<系统分配端口>`，`port:0` 永不冲突）
- 在 dsh Web UI 同域注册 `/pm` 路由：iframe 包装页 + 一条 30px 顶栏（状态点 / 版本 / 「在新标签页打开」），
  直接承载 Projennial 完整界面（前端跑在独立源上，零改动）
- 两层 iframe（抽屉里的 `/pm/?embed=1` 与 `/pm/` 包装页的内层）都声明 `allow="clipboard-write"`：
  跨源 iframe 里点击「复制提示词」也能用 Clipboard API 直接写系统剪贴板；被权限策略拒绝时前端 `copyText()`
  还会用隐藏 textarea + `execCommand('copy')` 回退（无需按 Ctrl+C）
- `GET /pm/info` 返回插件与内嵌服务的实时状态 JSON（`phase` / `healthy` / `version` / `url` / `baseDir`）
- **不会白屏**：`/pm/` 每次渲染前探测内嵌服务的 `/api/health`，健康才嵌 iframe；
  启动中显示「正在启动…」并自动重试，失败/无响应显示兜底页（原因 + 直连地址 + 重试按钮）
- **远程访问不糊弄**：内嵌服务只监听宿主回环地址。若你从另一台设备打开 DSH，`/pm/` 会明确告诉你
  「只能在 DSH 所在的那台电脑上打开」，而不是给你一个注定连不上的 iframe（服务端探测此时是好的，
  只看探测结果会误判）
- 给内嵌的「灵感」页注入 **当前 DSH 默认模型**：通过 `ctx.llm.stream` 做纯文本归类，实时读取
  `agentDefaultModel.currentSelection()`；不需要在年轮里另配 API Key，不启动 Agent、不调用工具
- 插件卸载（dispose）时优雅关闭内嵌服务、注销路由

**路由先注册、服务后启动**：注册不依赖启动结果，所以「内嵌服务起不来」也能在 `/pm/` 上看到说明原因的页面，
而不是 dsh 的 404 或一页空白 iframe。请求打到 `/pm` 时若服务仍在启动，会先等最多 4 秒再决定渲染什么。

### 灵感页的当前模型桥接

- `lib/inspireAi.js` 的 `createInspirationAi(ctx)` 在每次请求时读取 `ctx.get('llm')` 与
  `ctx.get('agentDefaultModel').currentSelection()`，把 `{ provider, model, reasoningEffort? }` 传给 `llm.stream`。
  只拼接正文 `text-delta`（忽略 reasoning），`finish.kind=error/aborted` 或异常转成 `{ ok:false, error }`。
- `index.js` 启动内嵌服务时通过 `createServer({ inspirationAi })` 注入桥；服务端在 DSH 内优先用它，只有独立运行
  （桌面 / CLI）才回退到 PM 设置里的 `api` / `cli` 通道。
- 归类请求**不传 tools**、不创建会话；只把现有项目 id/名称/目标和用户原文交给模型，要求返回 JSON。
- 修改了 `index.js` / `lib/inspireAi.js` 或 `pm/` 副本后需 **重启 DSH** 才会加载新代码；模型切换本身不需要重启
  （实时读取当前选择）。

### 排查

| 现象 | 先看 |
|---|---|
| `/pm/` 显示「内嵌服务无响应」 | 点兜底页的「直接打开内嵌服务」确认端口是否可连；看 dsh 日志里 `[projennial]` 行 |
| `/pm/` 界面正常但样式/脚本 404 | 插件副本缺失或过期 → `node tools/sync-dsh-plugin.js` 后重启 dsh |
| 插件整个没加载 | `dsh --profile web --dump-config` 看有没有 `id: projennial`；确认 profile 的 link 路径真实存在（旧包需按上方「从旧插件升级」重装） |
| 从手机/另一台电脑打开 `/pm/` 提示「只能在宿主机打开」 | 预期行为：内嵌服务只监听 `127.0.0.1`，且**没有访问口令**。请在宿主电脑上打开，或用桌面版 / 局域网版 |
| 侧栏底部没有 Projennial 入口 | 客户端 bundle 没加载：先看 `/plugins/dsh-projennial/client.js` 是否 200；再看 dsh 启动日志有没有 `did not activate`。DSH 0.3 起 `dsh.client.inject` 是客户端包依赖边（写真实包名），服务注入写在客户端模块导出的 `inject: ['slots']` |
| 抽屉打开了但里面空白 | 这是内嵌服务的问题、不是抽屉的问题：点抽屉里的「新标签打开」看 `/pm/` 是否正常，再按上一行的办法查 |
| 插件改了代码但 dsh 里没变化 | 插件代码在 dsh 启动时 require 进内存，**必须重启 dsh**；只有 `pm/web/` 下的静态前端是每次请求现读盘、不用重启。**「半新半旧」判据**：磁盘副本 grep 是新的 ✅、静态 `app.js` 是新的 ✅、但 `/api/bootstrap` 下发的 cap 还是旧的 ❌ → 就是宿主进程里的 Node 模块缓存，刷新无效，⌘Q 重启 DSH 才生效（复盘详见 `docs/05-经验与教训.md`） |

## 安装

前置：DSH Desktop 或 DSH CLI、可用的 pnpm。已在 DSH **0.3.0-rc.4**（Desktop，`desktop` profile）验证。

### 从 npm 安装（推荐）

```bash
# 装到正在使用的 profile（桌面版用 desktop，Web CLI 用 web）
dsh plugin --profile web add dsh-projennial@2.0.1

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
# 1. 先生成/刷新内嵌副本（必须；改了 server/、web/、config.default.json 后都要重跑）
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

冒烟测试（无需安装 dsh：vendor 一致性、启动、当前 DSH 模型桥接、路由、dispose、降级、兜底页真失败、
远程访问、渲染转义、配置 schema 与优先级、客户端半侧静态契约（含 iframe 的 clipboard-write 委托））：

```bash
node tests/dsh-plugin-smoke.js
```

## 配置

插件声明了 Cordis `Config`（Standard Schema v1），**按 profile 的 `cordis.patch.yml` 以 loader 条目 id 覆盖**：

```yaml
# ~/.dsh/profiles/web/cordis.patch.yml
- id: projennial
  config:
    dataDir: 'D:\projennial-data'   # CSV 数据目录；留空则按下方的优先级回退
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

`插件配置 dataDir` → `环境变量 DSH_PROJENNIAL_DATA_DIR` → `旧变量 DSH_PM_DATA_DIR（兼容）` → `默认 %USERPROFILE%\.dsh\projennial-data\`

当前生效的是哪一级、以及实际落在哪，直接看 `GET /pm/info` 的 `baseDir` 与 `dataDirSource`
（`插件配置` / `环境变量 DSH_PROJENNIAL_DATA_DIR` / `环境变量 DSH_PM_DATA_DIR（旧版兼容）` / `默认位置`）—— 数据目录找错地方时一眼看出是谁定的。

首次使用默认目录且 `%USERPROFILE%\.dsh\projennial-data\` 为空时，会自动把旧版 `%USERPROFILE%\.dsh\projectmonitor-data\` 复制过来（旧目录保留）；自定义 `dataDir` 或环境变量指向的目录不会被自动迁移。

> **从旧插件升级**：当前包名是 `dsh-projennial`。`dsh-plugin-projennial`（v2.0 品牌升级后）与更早的 `dsh-plugin-projectmonitor` 均已停用；loader 条目 id / slot id 仍为 `projennial`（更早的旧配置 `id: projectmonitor` 需改为 `id: projennial`），客户端 bundle id 与 vendor 同步改为 `dsh-projennial`。请先在所用 profile 中按旧包名移除旧包，再按上方「安装」重新 add 本目录。

与桌面版 `%APPDATA%\Projennial\` **相互独立**（CSV 存储只有进程内锁，两个进程同时写同一份数据会丢更新）。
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
index.js            插件入口：createRequire 加载 pm/server/server.js（CJS），
                    createServer({ port: 0, ... }) 内嵌启动，注册 /pm 路由
lib/inspireAi.js    当前 DSH 默认模型的灵感归类桥（llm.stream，仅文本，不传 tools）
cordis.patch.yml    bundle 声明（把插件注册进 profile 插件树）
pm/                 生成物：Projennial 的 server/ + web/ + config.default.json 副本
                    （server.js 按 __dirname 定位它们；pm/package.json 标记 {"type":"commonjs"}
                      确保 ESM 插件包内的 require 按 CJS 加载）
```

与桌面壳同思路（见主 README「桌面壳架构」）：baseDir 注入 + port:0 系统分配 + 前端独立源承载。
路由用 iframe 而非路径反代，因为 Projennial 前端使用根绝对路径 `fetch('/api/...')`。

## 卸载

```bash
dsh plugin --profile web remove dsh-projennial
```

曾用旧包名 `dsh-plugin-projennial` 或更早的 `dsh-plugin-projectmonitor` 时，先用旧名卸载，再按上方「安装」步骤添加新目录。卸载后内嵌服务随 dispose 关闭、端口释放。

## 许可证

GPL-3.0-only — 见 [LICENSE](https://github.com/Haobot/Projennial/blob/main/dsh-projennial/LICENSE) 与 [THIRD-PARTY-NOTICES.md](https://github.com/Haobot/Projennial/blob/main/dsh-projennial/THIRD-PARTY-NOTICES.md)。
