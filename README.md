# Projennial · 年轮

**简体中文** | [English](README.en.md)

[![CI](https://img.shields.io/github/actions/workflow/status/Haobot/Projennial/ci.yml?branch=main&style=for-the-badge&logo=github&label=CI)](https://github.com/Haobot/Projennial/actions/workflows/ci.yml) [![release](https://img.shields.io/github/v/release/Haobot/Projennial?style=for-the-badge&logo=github&label=release)](https://github.com/Haobot/Projennial/releases/latest) [![npm](https://img.shields.io/npm/v/dsh-projennial?style=for-the-badge&logo=npm&label=npm)](https://www.npmjs.com/package/dsh-projennial) [![license](https://img.shields.io/github/license/Haobot/Projennial?style=for-the-badge&label=license)](https://github.com/Haobot/Projennial/blob/main/LICENSE)
[![contributors](https://img.shields.io/github/contributors/Haobot/Projennial?style=for-the-badge&label=contributors)](https://github.com/Haobot/Projennial/graphs/contributors) [![issues](https://img.shields.io/github/issues/Haobot/Projennial?style=for-the-badge&label=issues)](https://github.com/Haobot/Projennial/issues) [![pull requests](https://img.shields.io/github/issues-pr/Haobot/Projennial?style=for-the-badge&label=pull%20requests)](https://github.com/Haobot/Projennial/pulls) [![forks](https://img.shields.io/github/forks/Haobot/Projennial?style=for-the-badge&logo=github&label=forks)](https://github.com/Haobot/Projennial/forks) [![stars](https://img.shields.io/github/stars/Haobot/Projennial?style=for-the-badge&logo=github&label=stars)](https://github.com/Haobot/Projennial/stargazers)

> **一瞬间写出来，一年年养下去。**
>
> Built in a flash. Kept for years.

**Projennial · 年轮是给 AI 时代写出来的项目，做长期照料的平台。**

AI 让「写出来」越来越快。Projennial 关心那之后的很多年：项目是否还被人理解、是否还敢被修改、是否有人愿意继续照料、是否一年比一年更好。它把「记住 — 看清 — 照料 — 接力」变成可以持续发生的日常，让每次小改进都长成项目的一道年轮。

| | |
|---|---|
| **名称** | 国际语境 **Projennial**（一个词，仅首字母大写，读 *pro-JEN-ee-ul*）；中文语境 **年轮**；正式双语组合 **Projennial · 年轮** |
| **词源** | Projennial = Project + Perennial（多年生）。Perennial 源自拉丁语 *perennis*：*per*（贯穿）+ *annus*（年）——**让一个项目，穿过很多年** |
| **理念** | **根 · 轮 · 回**：记住来路（根）、相信可重复的小积累（轮）、允许休眠但有节律地回来（回） |
| **对外承诺** | Project care, year after year. / 写出来只是开始。 |
| **调性** | 克制 · 温暖 · 有根 · 常青。AI 提出建议，由人保有决定权；不制造焦虑，不做「全自动接管」的承诺 |
| **品牌依据** | [品牌手册](brand/projennial/BRAND-BOOK.md)（当前最终口径）· [品牌叙事页](brand/projennial/site/index.html) · [品牌资产](brand/projennial/final/) |

**当前边界要说清**：Projennial 是一个本地优先、单操作者使用的项目长期维护控制台。派发默认是手动模式；它不把自己宣传为「自动编程器」，也不保证 AI 建议正确——写回与派发仍由你确认。**「社区接力 / 开源维护的接力层」是未来愿景，尚未上线**；维护得更好，仍然需要人的用心与真实的验证。

> **更名说明（2026-12）**：本项目原名 ProjectMonitor，现正式更名为 **Projennial · 年轮**。界面文案、图标与主题、安装包、DeepSeek Harness 插件与文档均已同步品牌口径。部分稳定的内部技术标识（`/pm` 路由、`pm_*` 本地缓存键、`pm:*` IPC / postMessage 通道、`PM_*` 测试环境变量）为兼容旧书签、旧配置与既有测试而保留，不面向用户展示。

> 🌐 **介绍与下载页**：[dl.davenger.cloud/projennial/](https://dl.davenger.cloud/projennial/) — Windows / macOS 桌面版与 DeepSeek Harness 插件。国内腾讯云 COS 直出，GitHub Releases 备源。

---

## 快速开始

### 🖥️ 桌面应用（推荐 · 团队成员零依赖）

双击桌面 / 开始菜单里的 **Projennial · 年轮** 图标即可使用，**目标电脑无需安装 Node**（运行时已打在安装包里）。

**自己构建安装包：**

```bash
npm install                  # 只装构建期工具（electron / electron-builder）
npm run dist                 # 产出 dist/Projennial-Setup-2.0.1.exe
```

**macOS 构建与安装：**

```bash
npm install
npm run icons:mac     # 可选：重新生成 icon.icns / 菜单栏模板图（需 Pillow）
npm run dist:mac      # 产出 dist/Projennial-2.0.1-arm64.dmg + .zip
npm run dist:mac:x64  # Intel Mac（默认只打 Apple Silicon / arm64）
```

打开 dmg，把 **Projennial** 拖进「应用程序」即可。macOS 版同样**无需安装 Node**；关窗后驻留菜单栏（不退出进程），
`⌘Q` 退出，点 Dock 图标唤回窗口，开机自启走系统登录项（静默启动不弹窗）。

> macOS 版已做 ad-hoc 签名，未做 Developer ID 签名与公证：本机构建产物可直接运行；从浏览器/网盘传过去的包首次打开需右键「打开」，
> 或 `xattr -dr com.apple.quarantine /Applications/Projennial.app`。数据位置、菜单差异、故障排查见
> [docs/10-Mac客户端.md](docs/10-Mac客户端.md)。

**安装包特性：**

| 能力 | 说明 |
|---|---|
| 桌面图标 + 开始菜单 | 装完即可双击启动，可自选安装目录 |
| 托盘常驻 | **关闭窗口不退出进程**，保证夜间调度照常触发；双击托盘图标唤回窗口 |
| 开机自启 | 托盘菜单开关，以 `--hidden` 静默驻留，不弹窗抢焦点 |
| 局域网访问 | 托盘菜单开关（默认**关闭**，安全优先）。开启后弹窗给出手机地址与口令，可一键复制 |
| 数据目录 | 托盘菜单直接打开；含「导入旧数据…」从开发目录一键迁移，**导入前自动整目录备份** |
| 单实例 | 重复双击只聚焦已有窗口，不会起第二个服务 |

**数据存放位置**（桌面版与开发目录是**两个独立位置**，不会互相覆盖）：

```
%APPDATA%\Projennial\
├── data\                CSV 业务数据
├── backups\             CSV 自动备份（每表最多 50 份，30 分钟节流）
├── import-backups\      「导入旧数据」前的整目录快照（按时间戳分目录，不自动清理）
├── logs\server.log      运行日志
└── config.local.json    API Key 与局域网口令
```

> **从开发目录迁移**：托盘菜单 →「导入旧数据…」→ 选中 `Projennial\data` 目录（或它的上一级）→ 自动复制并重启。

> macOS 对应位置为 `~/Library/Application Support/Projennial/`（目录结构相同）；跨机身份与实例发现文件另在
> `~/.projectmonitor/`。完整说明见 [docs/10-Mac客户端.md](docs/10-Mac客户端.md) §3。
>
> 导入是**覆盖写**，所以会先把 `data\` 整目录快照到 `import-backups\<时间戳>\` 并逐个校验字节数，**校验不过就中止导入、一个字节都不改**；
> 导入完成后的弹窗里有「打开备份目录」按钮，可一键定位这份快照。
> 备份**不自动清理**（它是最后一道回退手段），攒多了自行删掉旧的时间戳目录即可。托盘菜单里也有「打开导入备份目录」。
>
> 桌面版与命令行版**可以并存**，但同一份 CSV 只能被一个进程写入，别用两个实例改同一份数据。
>
> **从旧版 ProjectMonitor 升级**：首次以 Projennial 启动时，若新目录 `%APPDATA%\Projennial\` 还没有 CSV 数据、而旧目录 `%APPDATA%\ProjectMonitor\` 存在，会自动把旧数据完整复制过来（旧目录保留、不删除，可回退）。新目录已有数据时不会覆盖。也可以继续用托盘菜单「导入旧数据…」手动迁移。
> 更名后的安装包使用新的应用身份（`com.haobot.projennial`）与安装目录，可与旧版并存；**确认新版启动正常后，请卸载旧版 ProjectMonitor 并关闭它的开机自启**，避免两个版本的调度器各自写入新旧两份数据目录。

### 命令行方式（开发 / 服务器）

```bash
# 方式一：直接启动（默认 8787 端口，自动打开浏览器，仅本机访问）
node server/server.js

# 方式二：指定端口 / 不自动开浏览器
node server/server.js --port 9000 --no-browser

# 方式三：局域网模式 —— 手机 / 平板同 WiFi 可访问，强制启用访问口令
node server/server.js --lan
```

启动后浏览器访问 `http://127.0.0.1:8787`。`?view=projects` 直跳视图，`?theme=cyber` 直切主题。

> 服务本身**零第三方依赖**，Node 18+ 直接跑，无需 `npm install`（`npm install` 只为打包桌面版）。

### 📱 手机 / 平板访问（局域网模式）

```bash
node server/server.js --lan
```

启动日志会打印 **8 位访问口令** 和所有可用 IP，例如：

```
局域网访问口令：66EC6F4A  →  手机首次打开时输入一次即可
手机/平板访问：http://192.168.3.172:8787
```

手机与电脑**连同一个 WiFi**，浏览器访问上面的地址 → 首次弹输入框 → 输口令 → 进控制台。口令存到 `config.local.json` 的 `lanToken`，重启后自动复用。

**像 App 一样用**：手机浏览器打开 → 「分享/菜单 → 添加到主屏幕」 → 下次启动全屏运行（iOS Safari 完全无地址栏；Android Chrome 取决于浏览器版本）。

**首次访问时**：Windows 防火墙会弹窗询问是否允许，勾选「专用/家庭网络」→允许。也可提前在管理员 PowerShell 执行：

```powershell
New-NetFirewallRule -DisplayName "Projennial 8787" -Direction Inbound -LocalPort 8787 -Protocol TCP -Action Allow -Profile Private
```

> 零第三方依赖，无需 `npm install`，Node 18+ 即可运行。

### 🔌 DeepSeek Harness 插件方式（dsh-projennial 2.0.4 · 桌面实例客户端）

> ⚠️ **必须同步下载并运行 Projennial 客户端**：npm 上的 `dsh-projennial` 只是 Projennial 桌面客户端的**全界面客户端**，
> **不含服务端、不能单独工作**。请先到 [下载页](https://dl.davenger.cloud/projennial/) 下载并安装对应系统的
> **Projennial 桌面客户端**（或运行 CLI 实例），启动后再装插件；没有客户端时 `/pm/` 只会显示「等待桌面版」兜底页。

先把 **Projennial 桌面版**（或 CLI 实例）开着 —— 它注册 `~/.projectmonitor/instance.json`。DSH 插件是它的**全界面客户端**：
通过这份实例发现文件找到桌面版，把**桌面实例的完整界面**嵌进 DSH 侧栏抽屉；插件不启动内嵌服务、不写自己的数据目录，
桌面实例是唯一写者。

```bash
# 从 npm 安装（推荐）
dsh plugin --profile web add dsh-projennial@2.0.4

# 本地目录安装（开发用；改 server/、web/ 后先同步附属副本）
npm run dsh:sync      # 刷新插件包附属副本（icon / vendor 一致性测试；改 server/、web/ 后重跑）
dsh plugin --profile web add <仓库>/dsh-projennial

dsh web               # 重启 dsh；侧栏底部会出现 Projennial 入口
```

> 装到**正在运行的那个 profile**：上面的 `web` 是 CLI `dsh web` 的 profile；DeepSeek Harness 桌面版用自己的 `desktop` profile，
> 需在桌面版 **设置 → 插件 → 添加插件 → 安装第三方插件** 选择「本地目录」指向 `dsh-projennial`。已在桌面版 DSH 0.4.0-rc.1 验证。

**怎么用**：侧栏底部（设置按钮上方）的 **Projennial · 年轮** 入口 → 从右缘滑出抽屉，里面就是完整界面；
抽屉可**全屏**、可拖宽、ESC 关闭。悬浮抽屉静置约 8 秒且光标离开、没有输入文字时自动收起；未提交的灵感草稿另存
localStorage。地址 `/pm/` 仍可直接访问。

**它怎么连桌面版**：每次 `/pm` 请求都重新读 `~/.projectmonitor/instance.json` 并探 `/api/health`，所以桌面版重启换端口后
刷新一下即可；找不到 / 无响应时 `/pm/` 给中文兜底页（每 2 秒自动重试），不会白屏。从手机或另一台电脑打开 `/pm/` 会明确说
「只能在 DSH 所在的那台电脑上打开」。`GET /pm/info` 返回 `phase` / `healthy` / `url` / `version` / `dataDir` / `instanceFile` 等实时状态。

**连通状态与更新提示**：抽屉顶部与 `/pm/` 顶栏有连通状态条（链环图标 + 「已连接桌面客户端 v…」）；断联时变为警告图标 + 「未连接 Projennial 桌面客户端」，并给出「下载客户端 ↗」链接和下载步骤。后台每 6 小时查一次最新客户端（下载页 / GitHub Releases）与 DSH 插件（npm registry）：有新版本时显示「桌面客户端有新版本 vX」「DSH 插件有新版本 X」并可一键去下载 / 查看更新；`PM_DSH_UPDATE_CHECK=0` 可关闭检查。`/pm/info` 另返回 `pluginVersion` / `downloadUrl` / `npmUrl` / `updateCheck`。

**灵感页的 AI**：插件在 `127.0.0.1` 起一个带随机 token 的小桥（描述文件 `~/.projectmonitor/dsh-inspiration-bridge.json`）；
桌面实例的 `server/lib/dshBridge.js` 读到它后，`/api/inspirations` 的 AI 归类继续走 **当前 DSH 选中/default 模型**
（`ctx.llm.stream`，不传 tools、不建会话、不读项目文件），不必另配 API Key。桥不可用时回退桌面设置里的 api / cli / manual。
在 DSH 窗口里执行待办也保持可用：桌面服务没有 `workspaceResolver` 时，前端回退到 `/api/tasks/:id/prompt`，DSH 窗口侧
`wakeDshTask` 按 `folderPath` 定位 / 创建 DSH 工作区。

**配置**：插件声明 Cordis `Config`，现在只认可选的 `instanceFile`（默认 `PM_INSTANCE_FILE` → `~/.projectmonitor/instance.json`）：
```yaml
- id: projennial
  config: { instanceFile: '/Users/you/.projectmonitor/instance.json' }
```
旧内嵌版的 `dataDir` / `port` 仍被接受但**不再生效**（启动日志会告警，避免旧 profile 校验把 dsh 卡死）。
旧内嵌数据目录 `~/.dsh/projennial-data` 会原样保留，**不删、不自动合并**。数据目录以桌面实例 `/api/health` 的 `dataDir` 为准。

> **从旧插件升级**：当前包名是 `dsh-projennial`，loader 条目 id 仍是 `projennial`。若装过 `dsh-plugin-projennial`（或更早的 `dsh-plugin-projectmonitor`），
> 请先在所用 profile 移除旧包，再按上面的 add 命令添加新目录；桌面版 DSH 在设置 → 插件里重新安装本地目录。
>
> `dsh-projennial/pm/` 里仍保留一份源码副本（供 icon 和 `dsh-plugin-smoke` 的 vendor 一致性校验）；**客户端模式运行时不再加载它**，
> 界面直接来自桌面实例。改了 `server/` / `web/` 的界面要重建并重开桌面版（`npm run dist:mac`）才生效。
> profile 里记的是**仓库绝对路径**（`link:`），仓库搬家后要重新 add `<新路径>`，否则插件加载不到。

详见 `dsh-projennial/README.md`；契约测试：`npm run test:dsh-plugin`。

### 🌱 Kimi Code / ZCode / WorkBuddy 插件（v0.1）

同一套核心（共享 MCP server + 技能）打包成三份宿主 manifest：`host-plugins/plugins/projennial/`。
三家都通过 `~/.projectmonitor/instance.json` 连接**本机常驻**的 Projennial 桌面版 / CLI 实例
（瘦客户端，只走 127.0.0.1 REST，不直接写 CSV），提供 12 个 `projennial_*` MCP 工具、
`/projennial:status|recap|inspire|task` 命令与技能。

- **Kimi Code**：`kimi.plugin.json`（skills / commands / sessionStart / MCP；没有 UI 槽位）
- **ZCode**：`.zcode-plugin/plugin.json` + `.mcp.json`
- **WorkBuddy**：`.codebuddy-plugin/plugin.json` + `mcp.json`

前置：Projennial 实例在运行、PATH 上有 Node.js ≥ 18。安装、工具表与验收：`host-plugins/README.md`；测试：`npm run test:host-plugins`。

---

## 它做什么

### 1. 项目配置与追踪
- 为每个项目登记**本地文件夹路径**与**代码仓库地址**。
- **批量登记（v1.5）**：只给一个**总目录**（例如 `C:\Work`），系统向下扫描它的子目录，把其中的 **git 仓库**
  列成候选清单，勾选即批量纳入监控。已在系统里的会自动标记并跳过，导入时按路径去重，可选「导入后立即扫描一次」。
  **扫描与导入全程只读**，不会修改被扫描目录里的任何文件。
  输入框旁的「浏览…」按钮可直接唤起**系统的文件夹选择窗口**，选完自动填入并开始扫描 ——
  桌面版走原生对话框；浏览器访问时由本机服务代弹；手机 / 局域网访问会禁用按钮并说明原因
  （窗口会弹在电脑屏幕上，点的人看不见）。
- 定时扫描（默认 30 分钟，可改）各项目，刷新：文件数、代码行数、最近修改的文件、git 分支、最近提交、未提交文件数、领先/落后远端。
- 每次扫描生成一段**人话结论**并写入 `data/scans.csv` 历史，例如：
  > 文件数 +12、代码行 +380；新增提交「完成扫描引擎」；最近改动集中在 scanner.js；工作区干净；健康度 82（健康）。
- **健康度算法**（0-100）：综合提交新鲜度、逾期/阻塞任务、工作区脏文件数、落后远端程度。
- 扫描严格**只读**，绝不修改被扫描项目的任何文件。

### 2. 提交检索
- 扫描时自动抓取 git log 增量入库 `data/commits.csv`（按 hash 去重）。
- 支持按**关键词 / 项目 / 作者 / 日期范围**检索，配近 12 个月提交量柱状图，用于梳理项目发展脉络。

### 3. 管理与调度
- 任务看板（待办 / 进行中 / 已完成 / 阻塞），支持优先级 P0-P2、到期日、验收标准；任务卡片与详情抽屉均可手动归档（归档任务不进入看板列，可在灵感页查看归档并恢复到待办）。
- **我的工作**：按「团队 → 项目 → 待办任务 / 下一步行动」聚合个人工作；推荐列表按逾期、到期、优先级与项目下一步综合排序，说明每条建议的原因与「怎么做」，支持直接开始 / 完成 / 排到今天 / 修改下一步行动 / 新建任务 / 打开任务执行面板；团队与项目归属（含项目组）可在「管理团队与项目归属」中维护。
- **AI Harness 探测器 / 已连接 Harness 工具**（v1.2 核心）：自动探测本机已安装的 AI 编码 CLI（Claude Code / CodeBuddy / Zcode / Kimi Code / Codex / Gemini / Qwen / Aider / DeepSeek Harness），列出每个 Harness 的预设命令模板，一键选用并自动切到 CLI 派发通道。各 Harness 对应的年轮插件（DSH / Kimi Code / ZCode / WorkBuddy）也会向客户端注册连接心跳；「设置 → Harness 工具」可查看已连接工具、选择默认 Harness 工具并配置启用状态和命令模板（持久化到 settings）。todo 执行面板默认使用默认工具，旁边的小三角可临时选择其他已连接的 Harness 工具；DSH 插件联动时即使未安装 `dsh` CLI 也能通过 DSH 任务窗口执行。**Projennial 不自己写代码** —— 它负责编排、上下文组装、提示词生成，然后把执行交给本机最强的 Harness，让 Agent 循环、上下文压缩、代码库索引与错误恢复都跑在最好的实现上。Zcode（智谱 Bigmodel / GLM 系）作为 Electron 应用单独处理 —— 探测器自动定位 `C:\Program Files\ZCode\resources\glm\zcode.cjs` 绝对路径并用 node 引导执行。DeepSeek Harness 走 `dsh --profile headless` 一次性执行模式派发。
- **提示词自动生成**：把「任务 + 项目上下文（路径、分支、最近提交、下一步计划、最近改动文件）+ 验收标准」拼成可直接粘贴给任意 AI 编码工具的提示词。三种风格：续作型 / 实现型 / 巡检型。
- **派发执行**：三种通道
  | 通道 | 说明 | 默认 |
  |---|---|---|
  | `manual` | 只生成提示词，不做任何外部调用 | ✅ 默认 |
  | `cli` | 调用本机 AI 命令行工具（首选 stdin 管道模式 —— 规避 Windows 引号解析异常与命令行长度限制） | 一键选用 Harness |
  | `api` | 直连 OpenAI 兼容接口（含 DeepSeek 等） | 需配置 |
- **Windows 兼容**：CLI 通道用 Node 的 `spawn + stdin 管道`，命令行保持干净（如 `claude -p`），提示词经管道写入 —— 规避 cmd.exe 对带引号绝对路径的解析异常、中文编码问题与命令行长度限制。不支持 stdin 的工具（kimi）走 argv 数组 spawn，同样绕开 shell。
- **夜间调度**：设置时间窗口（默认 23:00-07:00），在窗口内自动扫描并按优先级派发任务，结果写入 `data/night_runs.csv`。有并发上限与单任务超时保护。提供「立即执行」按钮，立即派发待办/进行中任务（含示例任务），不必等到半夜就能验证。
- **会话 ID 回传**（v1.4）：CLI 派发后自动从输出里解析 Harness 的会话 ID（如 Zcode 的 `sess_xxx`）并写回任务，任务详情中可一键复制。这样 Projennial 的任务与 Harness 侧的会话就对得上号 —— 在 Harness 的任务列表里能找到本次执行，需要接着上次继续时把它作为 `--resume` 参数即可。解析采用四级降级（整体 JSON → JSONL → 键值正则 → `sess_` 文本兜底），即便工具没开 `--json` 也尽力捞出；只有真正解析到才覆盖，不会因一次失败执行清空历史 ID。

### 4. 目标队列（v1.7）
- 每个项目一条「想做的功能」队列：逐项录入 → **AI 评估**架构设计、优先级（P0-P2）、复杂度（1-5）、相互依赖 → 用户沟通调整并确认 → 每项生成**可直接复制使用的开发提示词** → 一键转为任务执行。
- 完全复用派发三通道：`manual`（默认零配置）生成评估提示词供复制到任意 AI 工具，把返回的 JSON 粘回来即解析入库；`cli` / `api` 直接执行评估，结果渲染为**可编辑表单**确认后写回。解析采用三级降级（```json 块 → 首尾花括号 → JSONL 逐行）。
- 「调整反馈」输入框把用户的话带进下一轮评估提示词，实现与 AI 的多轮沟通；评估的 `overview`（整体架构关系）以横幅展示。
- 队列项状态流转：待评估 → 已评估 → 已确认 →（转任务）进行中；支持上移/下移排序、放弃（灰显）、删除。仅「已确认」可转为任务。
- 数据存 `data/feature_queue.csv`，删除项目时级联清理，导出/导入覆盖。

### 5. 项目架构梳理（v1.7）
- 自动收集项目中的 `.md` 文档（复用扫描的排除规则，README / docs 优先，最多 20 份 / 200KB，`.workbuddy` 等过程目录恒定排除）。
- 复用派发三通道做架构分析：manual 生成提示词供复制；cli / api 自动执行并把结果写入 `data/architectures.csv`（每项目一行，覆盖更新）。
- 从 AI 输出中解析「架构说明」+ `mermaid` 代码块，前端用本地 Mermaid 渲染成架构图（按需加载、主题自适应、失败回退原始代码），帮助理解系统模块组成与相互关系。

### 6. 项目分析（v1.8）
- 对每个项目做一次结构化评估：**当前软件（技术栈）/ 程序功能 / 安全 / 执行效率 / 相关指标**，输出综合评分（0-100）、四维指标（成熟度 / 安全性 / 性能 / 可维护性）、风险点与改进建议。
- 只读收集依赖清单（`package.json` / `go.mod` / `Cargo.toml` / `*.csproj` / `Dockerfile` 等）+ Markdown 文档作为评估依据，绝不修改被分析项目。
- 两种触发：① 前端「分析」视图手动「开始分析」；② 夜间调度自动执行（`night_analyze_enabled` + `night_channel`，**每项目每天至多一次**，正好利用夜间模型半价 / 免费的窗口）。
- 结果存 `data/analyses.csv`（每项目一行，覆盖更新），复用派发三通道（manual / cli / api）。

### 7. AI 工具规则同步（v1.9）
- 把「核心工作法则跨工具同步」的落盘范式自动化：**规则单一可信源（`data/rules/<slug>.md`）→ 多目标分发 → 状态监控 → 漂移告警**。
- 三种同步目标（写的是本机 AI 工具的**全局配置目录**，不属于任何被扫描项目）：
  - **Claude 全局**：对 `~/.claude/CLAUDE.md` 做 `## 规则名称` **小节级合并**——不存在则文末追加，存在且不一致则只替换该小节，绝不重排、绝不动其他章节；
  - **CodeBuddy 规则**：写 `~/.codebuddy/rules/<slug>.md` 整文件（含 `alwaysApply: true` frontmatter）；
  - **ZCode 项目记忆**：遍历 `~/.zcode/cli/memories/projects/`，按受管项目目录名前缀**唯一**匹配 → 写 `memory/<slug>.md` + 在该目录 `MEMORY.md` 末尾追加索引行；匹配不到 / 匹配到多个 → 记 `unmatched`，**不猜测、零写入**。
- **幂等 + 先备份后写**：逐字节比较后才写（重复同步零文件改动）；任何被修改的全局文件先快照到 `data/rules-backups/<目标>/<时间戳>/`（每目标保留 30 份），取最近一份可手工回滚。
- **四态状态机**：`in-sync / drift / missing / unmatched`。调度器定期（`rulesync_check_interval_min`，默认 30 分钟，0 关闭）或手动「漂移检测」重算目标内容哈希，目标被外部改动即报 `drift` 并在日志逐条告警；一键「同步」即重新覆盖（覆盖前再次备份，文件除本工具小节外逐字节不变）。
- **发现 → 导入 → 同步**：「规则同步」页点「扫描全局规则」，只读列出全局目录里已有、尚未纳管的规则（`~/.codebuddy/rules/*.md` 每文件一条 + `~/.claude/CLAUDE.md` 中不被规则文件覆盖的孤儿小节，标注来源与 Claude 小节覆盖情况），逐条或一键全部导入规则库，再点「同步」分发——让「哪些规则需要被同步」一目了然。
- 首次启动自动导入本机蓝本（`~/.codebuddy/rules/feature-branch-workflow.md`）建首条规则「先建分支，验收后才合并 main」，蓝本缺失时用内置同构正文。界面入口：「规则同步」视图。

### 8. 统一记忆盘点（v2.0 · M12.1，只读）

- 一屏看清本机 5 个 AI 工具（DSH / Kimi Code / ZCode / TRAE / CodeBuddy）的记忆分布：全局指令、项目指令、技能、自动记忆、会话计数，按「位置 × 工具」矩阵展示谁真正会读到哪份文件。
- 关系模型不猜：位置→读者来自工具注册表，实例是否生效看真实路径；ZCode 工作区记忆按项目绝对路径哈希（`sha256(absPath)[:16]`）精确关联，仓库搬家后的孤立记忆目录会被识别（本机实测识别出 8 个）。
- 归类建议（只读）：本机共享缺口（`~/.agents/AGENTS.md`）、跨工具重复法则、项目内多份同源副本、ZCode 项目经验提升到项目 AGENTS.md、未纳管规则小节、孤立记忆目录；每条附证据、影响与风险。
- 记忆含个人规则与项目笔记：所有记忆接口仅本机可访问；扫描严格只读（不写任何文件），M12.3 起才提供带预览/备份的分发。
- 「工具」页用互斥标签切换五个工具（带可见条数），选择写入 `localStorage` + 服务端设置 `memory_tool_tab`，刷新/重开应用后恢复上次工具（桌面版端口随机也能恢复）。
- **记忆库（M12.2）**：把扫描到的记忆「纳管」成本软件的权威副本（正文存 `data/memory/<slug>.md`，可编辑、可标记分发目标 M12.3 起生效）；支持从扫描条目抽屉 / 建议卡片一键纳管、重复来源自动跳过、删除前自动备份；「项目」子页展示每个项目的记忆载体、已纳管条目与 DSH/Kimi 会话数。
- **分发适配器（M12.3）**：把记忆库条目安全写入 8 个白名单目标（共享 agents / DSH / Kimi / ZCode / TRAE 用户规则、CodeBuddy 规则、项目 AGENTS.md、项目 .agents/skills）——先出预览 diff（动作/路径/git 风险/前后内容），确认后才写；写前备份、原子写、字节幂等、乐观锁；支持漂移检测。
- **建议执行闭环（M12.4）**：建议页支持「处理 / 忽略 / 恢复」，忽略决策持久化（不会每次扫描重复打扰）；处理=纳管进记忆库并预设分发目标（shared-home → 共享 agents，promote-project → 项目 AGENTS.md）；记忆编辑弹窗新增「移除分发」（先确认、先备份）；定时只读漂移检测（`memory_scan_interval_min`，默认 60 分钟，不改任何工具文件）。
- **体检趋势与规则库桥接（M12.5）**：概览页展示近 14 天体检趋势（每日快照）；M11 规则库可一键「从规则库导入」到记忆库（单向桥接、按规则 slug 幂等、正文变化自动更新，规则库仍是分发权威）；记忆库支持标题/摘要/来源/标签搜索。版本升到 **2.0.0**。
- 测试：`npm run test:memory`（95 项沙箱冒烟：只读盘点 / 记忆库 / 分发适配器 / 建议决策与移除分发 / 体检趋势与规则库桥接，含「扫描前后文件逐字节不变」与「写前备份、幂等、乐观锁、外部改动拒绝移除」断言）。

### 9. 灵感捕捉（v1.9）
- 新增「灵感」页：在一个输入框里直接写 Bug 现象、功能想法、架构优化方向或零散备注；AI 自动判断归属项目与类别，**不用先选项目、不用手工拆条**。
- 每条输入可拆成多个条目并跨项目：**Bug** 与 **ToDo** 自动写入现有 `tasks.csv`（Bug：`type=bug`；想法/重构：`type=requirement|refactor|research|other`；`status=todo`，带 AI 给出的优先级与验收标准），**备注** 写入新增 `project_notes.csv`。因此 Bug/ToDo 继续复用任务提示词、派发与夜间调度，不需要另学一套执行入口。
- **DSH 插件内直接调用当前 DSH 默认模型**（`ctx.llm.stream` + `agentDefaultModel.currentSelection()`），不另配 API Key、不启动 Agent、不接触项目文件；切换 DSH 模型后下一次解析即生效。独立桌面 / 命令行版回退到设置里的 `api` / `cli` 派发通道，`manual` 会明确提示未配置。
- 页面按项目提供「Bug 追踪 / ToDo 执行 / 备注信息」三个归档标签；保留每次捕捉的原文、AI 总览、模型、归类理由与目标映射，失败的记录可重试。自动识别成功后，项目归档区自动切换到本次识别到的项目（跨多个项目时取条目最多的项目）；未识别到项目时保持当前 / 默认项目。最近一次激活的项目会记为「热点项目」并持久化（localStorage `pm_hot_project` + 服务端 `settings.hot_project_id`）：切换标签、隐藏浮窗重开、刷新或重启后，项目归档与目标队列 / 架构 / 分析的项目选择仍默认选中它；项目已删除时回退第 1 个可用项目。
- 项目选择框支持四种排序方式：**按最近编辑**（最近提交与最近改动文件时间的较大值，默认）、**按最热门**（项目累计活动量：提交 + 任务 + 队列项 + 灵感条目数降序）、**按名称升序**、**按名称降序**（自然序号，如 项目2 在 项目10 前）。灵感归档、目标队列、架构、分析页的项目下拉旁都有排序切换入口；切换只重排选项、不改变当前选中的项目，并持久化到 localStorage `pm_project_sort` 与服务端 `settings.project_sort`（刷新 / 重开 / 换 origin 后仍生效）；收藏项目仍置顶。
- 任务支持在卡片或详情抽屉中手动归档（也可恢复为待办）；已完成的任务完成满 3 天后会自动变为「已归档」并从默认任务列表隐藏（未满 3 天仍正常显示）；灵感页项目归档标题栏的「查看归档」图标入口可查看跨项目的已归档任务列表，点击任务查看详情或恢复到待办。
- 服务端严格校验 AI 输出：未知项目、非法类型、非 JSON 或调用失败都不产生半成品任务/备注；原文先落 `analyzing` 记录，失败也不丢。
- 新表 `data/inspirations.csv`（捕捉记录）、`data/inspiration_items.csv`（归类与目标映射）、`data/project_notes.csv`（项目备注）；纳入删除项目级联与导出/导入。


### 10. 用户反馈（v2.1）
- 侧栏 / 底部 Tab 新增「反馈」页：写下使用建议 →「提交反馈」→ 本机反馈收件箱列表立刻出现这条反馈（来源 + 提交时间 + 正文）。
- 匿名提交，无需登录：反馈存 `data/feedback.csv`（`id / content / source / created_at`），不写任何 AI 工具文件；权限沿用服务边界（仅回环，`--lan` 需口令）。
- 服务端 `POST /api/feedback`（`content` 1–2000 字，空 / 超长 400 明确报错）与 `GET /api/feedback`（倒序，含时间与内容）；导出 / 导入包含该表。
- DSH 抽屉顶栏新增「反馈建议」按钮 → 内嵌页切到反馈视图；在反馈输入框里打字时，抽屉同样不会自动隐藏。
- **可选 CloudBase 公网收集**：配置 `config.default.json` 的 `feedback.endpoint`（或 `config.local.json` / 环境变量 `PM_FEEDBACK_ENDPOINT`）为 CloudBase HTTP 云函数地址后，提交会先送云数据库 `feedback` 集合，成功后再写本机 `feedback.csv`；失败 502 + 明确错误并保留输入。部署步骤见 [`cloudbase/README.md`](cloudbase/README.md)。未配置时保持本机收件箱。**2026-12-21 已上线默认云收集**：`config.default.json` 的 endpoint 指向 CloudRun `projennial-backend`（003，公网提交验收通过）。
- **开发者反馈管理台**：公网网页 **`https://projennial-backend-247789-8-1329978361.sh.run.tcloudbase.com/admin`**（不依赖本地服务、不属于用户界面）。普通用户的反馈页和侧栏没有任何入口；页面未登录只显示开发者登录框。管理口令是云托管环境变量 `FEEDBACK_ADMIN_TOKEN` 的值（开发者本地笔记：gitignored 的 `config.local.json` → `feedback.adminToken`），登录后仅存当前标签页的 sessionStorage。功能：状态统计、全文搜索与筛选、详情抽屉编辑状态/优先级/标签/内部备注、批量操作、CSV 导出。


### 11. 甘特图管理界面（v2.2）
- 侧栏 / 底部 Tab 新增「甘特图」页：按时间轴展示项目任务与里程碑的状态（月份与日期刻度、今天线、状态色块 + 文字、逾期标记），并提供「项目规划进展与问题」面板。任务来自 `tasks.csv`（新增可选计划开始日 `start_date`；点击任务可直接打开执行面板，点「排期」打开任务编辑弹窗修改计划开始日 / 到期日），里程碑与问题存新增的 `data/gantt_items.csv`。
- 可为当前项目新建 / 编辑 / 删除里程碑与「当前遇到的问题」：问题支持严重度（高 / 中 / 低）、状态（待处理 / 跟进中 / 已解决）、发现日期 / 预计解决日、负责人与描述；时间轴用菱形标里程碑、旗标标问题，下方「当前遇到的问题」卡片支持一键标记已解决 / 重新打开。
- 项目成员可见：数据落盘在服务端（`data/tasks.csv` + `data/gantt_items.csv`），同一实例上的成员（本机或 `--lan` 局域网口令访问）打开同一项目的甘特图即可查看与维护；页面提供「复制进展摘要」便于同步给成员。删除项目级联清理条目，导出 / 导入覆盖新表。
- **会议纪要提炼并动态调整甘特图（v2.2）**：同一「甘特图」页的「会议纪要」页签可录入或导入 `.md / .markdown / .txt` 会议纪要（标题、日期、参会人、来源文件名），调用当前 AI 后端（DSH 默认模型 / API / CLI）提炼 `summary`、四类关键结论（进展 `progress` / 计划变更 `plan_change` / 决策 `decision` / 风险 `risk`，每条附纪要原文依据）与甘特图变更建议（`create` / `update` / `delete`，含起止日期、进度、状态、原因与依据）。AI 只提建议、不改数据；用户在纪要卡片中逐项勾选并点「应用所选变更」后才写入甘特图，重复应用被 409 拦截，任一目标失效整批不落库。
- **变更可追溯**：每条变更建议保留 `proposed → applied` 状态、应用时间与前后快照；每次手动或会议驱动的甘特图改动都写入 `gantt_changes` 审计（来源、会议 / 建议 id、任务标题、动作、前后 JSON 快照与可读摘要）。「变更记录」页签可按项目查看前后对比、展开快照，并跳回对应会议纪要；会议失败可重试，服务重启自动收尾中断的 `analyzing` 记录。
- 新表：`gantt_tasks.csv`（甘特任务）、`gantt_changes.csv`（变更审计）、`meetings.csv`（会议纪要原文与提炼状态）、`meeting_items.csv`（关键结论）、`meeting_changes.csv`（变更建议与前后快照）；纳入删除项目级联（保留会议原文记录，与灵感一致）与导出 / 导入。纯逻辑在 `server/lib/gantt.js`，路由 `GET /api/gantt`、`POST/PUT/DELETE /api/gantt/tasks*`、`GET/POST /api/meetings`、`POST /api/meetings/:id/retry|apply`。测试：`npm run test:gantt`（72 项）、`tests/api-test.js` 第 44 节（63 项）、`tests/web-smoke.js` 第 17 节（21 项）。

### 12. 团队内按权限区分查看与修改范围（RBAC，2026-12-29）
- 设置页「团队与权限」卡片：项目管理者可按**角色**或**具体成员**配置 11 个范围（总览 / 项目与提交 / 任务与队列 / 灵感与备注 / 架构与分析 / 规则同步 / 记忆中心 / 跨机协作 / 反馈 / 系统设置 / 团队与权限）的「查看 / 修改」权限；支持新建自定义角色、成员分配角色与启用 / 停用、按用户覆盖角色矩阵（可清空恢复继承）。
- 低权限成员登录后只看到有查看权的导航与内容；越权读写在服务端返回 401/403（读需 `view`、写需 `edit`），bootstrap 不下发管理类设置；用户覆盖 / 角色修改 / 停用即时生效。账号存 `data/users.csv`（scrypt 加盐哈希，不存明文、不回传、不导出）与 `data/roles.csv`；`/api/auth/login` 下发 HttpOnly 签名会话 cookie；本机回环仍为本地管理者，可选开启「局域网访问要求成员登录」（`team_require_login`）。内置 admin 角色锁定不可改删、被引用角色不可删、至少保留一名启用中的团队管理员。
- 测试：`npm run test:permissions`（`tests/permissions-test.js`，88 项）覆盖角色 / 成员 / 用户覆盖 / 权限实时生效 / 403 拦截 / 管理员保护 / LAN 强制登录 / 导出不泄露凭据；真实浏览器（Edge headless）端到端验证设置页建角色 / 加成员 / 覆盖 / 登录 / 越权拦截。

### 13. 项目状态咨询（v2.2）
- 侧栏 / 底部 Tab 新增「咨询」页（`?view=consult`）：选择项目后用自然语言提问，或点快捷提问（整体评估 / 当前进展 / 阻力点 / 里程碑 / 潜在风险）；系统只读聚合本地项目数据，返回**进展、阻力点、里程碑、潜在风险**四个章节与数据依据（来源 + 时间 / 条数），不调用外部模型、不写任何文件。
- 回答依据项目档案、最近扫描结论、任务（完成 / 进行中 / 待办 / 阻塞 / 逾期 / 到期日）、提交记录、工作区与远端状态、项目分析（风险点与评分）与目标队列；没有数据的项目明确说明「尚未扫描 / 暂无数据」，不编造结论。
- 问题里点名的项目优先于下拉选择，其次为热点项目 / 第一个项目；最近 6 条咨询记录保存在本机浏览器 `localStorage.pm_consult_history`，可点击回看或清空；英文界面返回英文回答（项目数据原文保留）。接口 `POST /api/consult`，实现 `server/lib/consult.js` + `tests/consult-unit.js`（69 项）。

### 14. 远期规划（本期未实现）
任务复杂度评估 + 模型编排（方案设计用强模型、编码用便宜模型）→ 见 `docs/05-远期规划-模型编排.md`。

---

## 界面

- **年轮品牌视觉**：Evergreen 深松绿 / Oat 燕麦纸 / Ochre 赭金 / Moss 苔绿；侧栏为年轮 p 图标 + 「年轮 / PROJENNIAL」双语字标；总览首屏是两行双色主 Slogan「一瞬间写出来，/ 一年年养下去。」；设置页底部有「关于年轮」的 根 · 轮 · 回 说明。
- **液态玻璃**材质延续：半透明卡片 + 背景模糊 + 细高光描边 + 轻缓漂移的光斑（品牌主题下调暗降低饱和度，保持克制）。
- **7 套主题**：**年轮**（默认，Evergreen 深松绿底 + 燕麦纸文本 + 赭金强调）、纯黑（OLED 省电）、护眼、赛博朋克、深空蓝、极简浅色、纸质暖色。旧设置里的 `oled` 等主题继续有效。
- **主题跟随系统**：设置 → 外观 的「跟随系统」色卡会让界面随操作系统的浅色 / 深色模式自动切换（浅色 → 极简浅色，深色 → 年轮），无需刷新或重启；手动选择的 7 套主题不受系统切换影响（默认仍为「年轮」）。
- 响应式：PC 侧边栏，移动端（<768px）自动切底部 Tab、单列、按钮 ≥44px、适配 iPhone 安全区。
- **标签顺序可调（拖动把手）**：点侧边栏底部的排序图标（默认仅图标，悬停时在图标旁展开「调整标签顺序」；设置页「导航标签」同一图标入口）进入排序模式，标签旁出现六点把手；按住把手上下拖动即可排序（移动端底部 Tab 左右拖动），松开自动保存，点底部「完成」回到锁定状态。顺序写入 `settings.csv` 的 `nav_order`，刷新或重新打开仍然生效，PC 侧边栏与移动端底部 Tab 同步。可以把「灵感」拖到最左。**打开 / 刷新控制台时首屏落在排第 1 的栏目**（例如「灵感」第 1 则直接进入「灵感捕捉」页），未保存过顺序时回退总览。
- **项目收藏**：项目卡片右上角的星标按钮可收藏 / 取消收藏项目，收藏状态写入 `projects.csv` 的 `favorite` 列（刷新或重新打开应用后保留）；已收藏项目在项目页顶部「收藏项目」栏集中展示（点击胶囊定位到对应卡片），并在所有项目选择框（灵感归属/归档、目标队列、架构、分析、提交筛选、记忆与任务所属项目、协作交接）中置顶并加 ★ 标记。
- **界面语言（中文 / English）**：设置页最上方的「界面语言」可选「跟随系统（默认）/ 中文 / English」；`auto` 跟随系统语言（中文系统显示中文，其余显示 English）。选择写入 `settings.csv` 的 `ui_lang`，切换后页面自动刷新；英文界面覆盖 16 个视图的可见文案与提示（`web/i18n-en.js`）。
- **PWA 支持**：manifest.webmanifest + 年轮 p 图标（icon-192/512、maskable、apple-touch-icon、favicon.ico 小尺寸加粗版），可“添加到主屏幕”全屏运行。
- 全部图标与图表为**内联 SVG**，零 CDN、零外部字体、零图表库，断网可用。

---

## 数据：三类文件如何协同

| 类型 | 位置 | 作用 |
|---|---|---|
| **MD 文档** | `docs/*.md` | 方案、界面设计规格、数据字典、模块计划、测试报告、经验与教训 —— 设计的唯一事实来源 |
| **CSV 数据** | `data/*.csv` | 运行期业务数据，UTF-8 BOM，可直接用 Excel 打开 |
| **JS 代码** | `server/` `web/` | 严格按 `docs/` 的规格实现 |

**改 UI 前先改 `docs/01-界面设计方案.md`；改数据结构前先改 `docs/02-数据字典.md`。**

### CSV 表说明

| 文件 | 内容 |
|---|---|
| `projects.csv` | 项目注册表（路径、仓库、优先级、目标、下一步计划、健康度、扫描结论） |
| `tasks.csv` | 任务 / 需求（类型、优先级、状态、验收标准、到期日、执行结果） |
| `commits.csv` | 提交记录（hash、作者、时间、信息、变更统计） |
| `scans.csv` | 扫描历史快照（每次扫描的结论与指标） |
| `night_runs.csv` | 夜间执行记录 |
| `architectures.csv` | 项目架构分析记录（Markdown 梳理 + Mermaid 图） |
| `analyses.csv` | 项目分析结果（软件 / 功能 / 安全 / 效率评估 + 评分 + 风险 / 建议） |
| `feature_queue.csv` | 目标队列（功能排队 / AI 评估 / 开发提示词 / 转任务） |
| `rules.csv` | 规则库元数据（规则同步 v1.9，正文在 `data/rules/<slug>.md`） |
| `memory_items.csv` / `memory_targets.csv` | 统一记忆库（M12.2）：条目元数据与分发目标；正文在 `data/memory/<slug>.md`，删除备份到 `data/memory-backups/` |
| `memory_sources.csv` | 记忆扫描来源缓存（M12.3）：位置/路径/条目数/单文件 sha1 |
| `memory_suggestions.csv` | 建议决策（M12.4）：accepted/ignored 持久化与执行摘要 |
| `memory_health.csv` | 记忆体检每日快照（M12.5）：分数/条目/公共/重复/孤立/未纳管，保留 60 天 |
| `rule_syncs.csv` | 规则 × 同步目标状态（in-sync / drift / missing / unmatched） |
| `inspirations.csv` | 灵感捕捉记录（原文、状态、摘要、AI 模型与错误） |
| `inspiration_items.csv` | 灵感归类条目（Bug / ToDo / 备注、项目、理由、目标 id） |
| `project_notes.csv` | 项目备注（标题、正文、来源灵感） |
| `gantt_items.csv` | 甘特图里程碑与当前遇到的问题（kind / 标题 / 说明 / 起止日期 / 状态 / 严重度 / 负责人，v2.2） |
| `gantt_tasks.csv` | 甘特图任务（起止日期、进度、状态、来源会议） |
| `gantt_changes.csv` | 甘特图变更审计（来源、会议 / 建议 id、前后 JSON 快照、摘要） |
| `meetings.csv` | 会议纪要（项目、标题、日期、参会人、来源文件、原文、提炼状态 / 摘要 / 模型） |
| `meeting_items.csv` | 会议纪要关键结论（进展 / 计划变更 / 决策 / 风险 + 原文依据） |
| `meeting_changes.csv` | 会议纪要变更建议（动作、字段、状态 proposed/applied、前后快照） |
| `feedback.csv` | 用户反馈（正文、来源、提交时间） |
| `settings.csv` | 应用设置（键值表） |

写入采用**原子写**（临时文件 → fsync → rename），并在 `backups/` 自动留存备份（每表最多 50 份，30 分钟节流）。

---

## 目录结构

```
Projennial/
├── desktop/         桌面壳（Electron 主进程）
│   ├── main.js      单实例 / 托盘 / 窗口 / 开机自启 / 数据导入
│   └── build/       打包用图标（Windows：icon.ico + tray.ico；macOS：icon.icns + trayTemplate*.png + entitlements.mac.plist）
├── server/          本地服务（零依赖 Node）
│   ├── server.js    入口：CLI 与可嵌入 createServer() 双模式
│   └── lib/         csv / store / scanner / discover / git / prompt / dispatcher / scheduler / architect / queueEval / analyzer / rulesync / memory / inspiration / gantt
├── web/             前端（index.html + theme.css + app.js）
│   ├── icon.svg / icon-192.png / icon-512.png / icon-maskable-512.png / favicon.ico / apple-touch-icon.png
│   └── theme.css    液态玻璃设计系统 + 7 套主题（含年轮品牌主题）
├── brand/projennial/ 品牌资料：BRAND-BOOK.md（最终口径）、成图、叙事页与生成工具（只读依据，不参与运行时）
├── dsh-projennial/  DeepSeek Harness 插件（侧栏入口 + 滑出抽屉 + 内嵌 pm/ 生成副本）
├── host-plugins/    Kimi Code / ZCode / WorkBuddy 共享 MCP 插件（host-plugins/README.md）
├── tools/           构建辅助脚本（make-brand-icons.py 生成品牌图标；make-icons.py 生成桌面图标；make-mac-icons.py 生成 macOS 图标；sync-dsh-plugin.js 同步 dsh 插件内嵌副本）
├── site/            介绍与下载页（index.html + assets；线上 https://dl.davenger.cloud/projennial/；发布工具 tools/publish_download_page.py）
├── cloudbase/       CloudBase 公网反馈后端（HTTP 云函数 + 部署说明；可选，见 cloudbase/README.md）
├── docs/            方案与界面设计文档（MD）
├── tests/           测试（api-test.js 接口 / inspiration-unit.js 灵感逻辑与 DSH 桥 / desktop-embed.js 嵌入契约 / desktop-main-smoke.js 主进程无 GUI 冒烟 / copy-prompt-e2e.js 复制提示词端到端 / web-smoke.js 前端 DOM 仿真 / memory-smoke.js 记忆盘点 / brand-check.js 品牌口径）
├── data/            CSV 数据（默认不入库，见 .gitignore 说明）
├── dist/            electron-builder 产出的安装包（不入库）
├── logs/            运行日志（不入库）
├── backups/         CSV 自动备份（不入库）
├── package.json     构建配置与 electron-builder 打包配置
├── .npmrc           npm 国内镜像（含 Electron 二进制镜像）
├── config.default.json   默认配置（入库）
└── config.local.json     本地密钥与覆盖（不入库，需自行创建）
```

### 桌面壳架构（为什么这样搭）

本项目的服务**零第三方依赖**，因此它可以直接被 Electron 主进程 `require` 成模块，不需要 `child_process` 起子进程 —— 没有僵尸进程、没有 PID 管理、没有端口冲突。

```
Electron 主进程 (desktop/main.js)
   │  require('../server/server').createServer({ baseDir, port: 0, ... })
   ▼
内嵌 HTTP 服务 (127.0.0.1:<系统分配端口>)  ←── BrowserWindow.loadURL()
```

三个关键点：

1. **`port: 0`** —— 端口交给系统分配，彻底告别 `8788/8789` 顺延重试；拿到的真实端口再交给 `loadURL`。
2. **`baseDir` 注入** —— 打包后代码在只读的 `app.asar` 内，`data/backups/logs/config.local.json` 必须落到 `app.getPath('userData')`，否则一写就崩。
3. **前端零改动** —— `web/` 通过 `http://127.0.0.1:<port>` 加载，API 全是相对路径（`/api/...`），一行都不用改。

### 打包与排障

**构建命令：**

```bash
npm install          # 装 electron / electron-builder（构建期工具）
npm run dist                 # 产出 dist/Projennial-Setup-2.0.1.exe
```

`dependencies` 恒为空 —— 安装包里不含任何 `node_modules`，服务运行时零第三方依赖。

**三个踩过的坑：**

| 现象 | 原因 | 处理 |
|---|---|---|
| `npm install` 跑完但启动报 `Cannot read properties of undefined` | Electron 的 postinstall 未执行，`node_modules/electron/dist` 是空的 | 手动执行 `node node_modules/electron/install.js` |
| 构建报 `Response code 502` | 镜像瞬时故障（非本地问题） | 重跑 `npm run dist` 即可 |
| 双击弹出 `ReferenceError: ICON_ICO is not defined`（1.6.0 已修复） | 主进程里引用了未定义的标识符 —— 这类代码**只在真实 GUI 路径才执行**，接口测试碰不到 | 跑 `node tests/desktop-main-smoke.js` 能在无 GUI 环境复现 |

**.npmrc 已配置国内镜像**（registry + Electron 二进制 + electron-builder 二进制），直连 GitHub 在国内基本不可用。

**「双击图标没反应」怎么查：**

桌面版是 GUI 程序、没有控制台，启动期异常不会有任何可见输出。因此所有关键节点与异常都写进：

```
%APPDATA%\Projennial\logs\desktop.log
```

排查顺序：先看这个文件，再看同目录的 `server.log`。典型内容与含义：

| 日志停在 | 含义 |
|---|---|
| `模块加载完成` 之后无后续 | 单实例锁被占用，已有实例在跑（去看那个实例） |
| `单实例锁已获得` 之后无 `bootstrap` | Electron 自身初始化失败 |
| `内嵌服务已启动` 之后无 `主窗口已创建` | **先看有没有 `启动失败（onFatal）` 行**：有 → 是 `createWindow` 里的代码错误（日志带完整堆栈）；没有 → 才是图形环境异常（GPU/显示会话问题），见下 |
| `ready-to-show：启动成功` | 启动链路完整 |

> 排查时别只看「日志停在哪一步」就下结论。曾经因为 `onFatal` 只弹窗不写日志，把 `createWindow` 抛出的 `ReferenceError` 误判成「虚拟机起不了窗口」。现在 `onFatal` 会先落盘再弹窗，日志里一定留得下。

**关于 GPU**：主进程默认带 `--disable-gpu-sandbox` 启动。原因是实测发现，在虚拟机、远程桌面、显卡驱动异常等环境下，Chromium 的 GPU 进程会因沙箱受限而起不来，Electron 随之 `FATAL: GPU process isn't usable. Goodbye.` 直接退出 —— 现象就是双击没反应。关掉 GPU 沙箱这一层不影响渲染性能（GPU 照常使用），但能让这类故障消失；渲染进程沙箱保持开启。

实测参数矩阵：

| 启动参数 | 结果 |
|---|---|
| 默认 | ❌ FATAL，起不来 |
| `--disable-gpu` | ❌ 依然 FATAL（关硬件加速解决不了） |
| `--disable-gpu-sandbox` | ✅ 正常（当前默认） |
| `--in-process-gpu` | ✅ 正常 |

若仍起不来，可用 `PROJENNIAL_DISABLE_GPU=1` 环境变量或 `--disable-gpu` 参数彻底切到软件渲染（旧版 `PM_DISABLE_GPU=1` 仍兼容）。

---

## Git 与隐私

- `.gitignore` 已忽略：`logs/`、`backups/`、`config.local.json`（含 API Key）、`*.tmp`，以及 `data/*.csv`（含本机绝对路径，推送到远端有隐私风险）。
- 如果你确认仓库是私有的、希望数据也纳入版本管理，把 `.gitignore` 中「3b」那几行注释掉即可。
- 推送到 Gitee 前请确认：仓库设为**私有**，且 `config.local.json` 未被提交。

---

## 安全边界

- 服务默认**只监听 127.0.0.1**，局域网无法访问。
- `--lan` 模式强制启用一次性访问口令，HttpOnly Cookie 30 天有效，避免被同 WiFi 蹭看。
- 扫描器对被扫描项目**只读**，没有写操作。
- 派发通道默认 `manual`，不会发起任何外部调用；`cli` / `api` 需显式配置才生效。
- API Key 只存 `config.local.json`，不写入 CSV、不出现在导出备份中、返回前端时打码。
- 若把服务部署到公网，任何拿到链接的人都能打开页面，请勿在其上填写真实隐私数据。

---

## 测试

```bash
# 品牌口径静态检查 —— Slogan、界面旧名、图标资产、元数据与内嵌副本一致性（无需实例）
npm run test:brand

# DSH 插件契约冒烟 —— 需先 npm run dsh:sync（自带假 ctx + 隔离桌面实例 + 客户端模式 + 模型桥）
npm run test:dsh-plugin

# 接口冒烟 —— 需要一个运行中的实例，参数是它监听的端口
node tests/api-test.js 8787

# 灵感归类纯逻辑 + DSH AI 桥单元测试 —— 不需要运行实例、不消耗模型额度
npm run test:inspiration

# 甘特图任务校验 / 会议纪要提炼与变更应用纯逻辑单元测试 —— 无需实例、不消耗模型额度
npm run test:gantt

# 桌面嵌入契约 —— 自带隔离实例（port:0 + 独立数据目录），可直接跑
node tests/desktop-embed.js

# 桌面主进程冒烟 —— 无需 GUI，可直接跑
node tests/desktop-main-smoke.js

# 前端冒烟 —— 最小 DOM 仿真，无需浏览器，可直接跑（也可 npm run test:web）
# 覆盖：11 视图渲染 / 记忆条目抽屉 / 搜索框焦点保持 / 抽屉派发途中关抽屉 / 并发刷新的过期响应丢弃
node tests/web-smoke.js

# 界面语言单元测试 —— 英文词典、语言解析（默认跟随系统）、设置与翻译接线（无需实例）
npm run test:i18n

# 记忆盘点冒烟 —— 沙箱 HOME，无需服务；含「扫描前后文件逐字节不变」只读断言
node tests/memory-smoke.js

# 「复制提示词」端到端用例 —— 真 Chromium + 真系统剪贴板（用已有 devDependency Electron，会短暂弹出真实窗口）
npm run test:copy-prompt
```

`api-test.js` 共 44 节：健康检查、启动引导、设置读写、项目 CRUD、路径校验、扫描引擎、提交检索、并发去重、任务与提示词、派发执行、夜间调度、总览仪表盘、数据导出、清理、异常路径、AI Harness 探测、Harness 选用、会话 ID、端到端回写、目录扫描导入、扫描结论生成、系统目录选择器、扫描器排除规则、调度器失败上报、目标队列、项目分析、规则同步纯函数、规则同步端到端（沙箱 HOME，不触碰真实 `~/.claude` `~/.codebuddy` `~/.zcode`）、记忆盘点（只读总览/扫描/详情/404/cap）、记忆库（CRUD/纳管/项目视角/导出）、记忆分发（预览/确认写入/漂移检测/来源缓存）、建议决策与移除分发、体检趋势与规则库桥接、灵感捕捉（隔离实例 + 注入假 DSH AI）、甘特图与会议纪要（隔离实例 + 注入假 DSH AI：甘特任务 CRUD / 会议纪要提炼 / 确认应用 / 变更审计 / 级联与导出导入）。

> macOS 打包与真机验收：`npm run dist:mac` 后可直接运行 `dist/mac-arm64/Projennial.app`；
> `node tests/desktop-main-smoke.js` 在 macOS 上会额外跑标题栏 / 菜单栏模板图 / 应用菜单 / Dock 激活 /
> 登录项静默启动 / mac 打包配置断言。完整命令与清单见 [docs/10-Mac客户端.md](docs/10-Mac客户端.md)。

> 测试会真实写 CSV、跑 git 与扫描。若本机已有正在使用的实例，建议另起一个「独立端口 + 独立数据目录」的实例再跑（`tests/api-test.js` 支持传端口），避免动到在用数据。

**「复制提示词」端到端用例（`tests/copy-prompt-e2e.js`，77 项）**：用 Electron 开真实窗口，从主进程 `clipboard.readText()` 读**系统剪贴板**，对 5 个入口（任务抽屉 / 队列卡片 / 队列评估弹窗 / 架构分析 / 项目分析）逐个点击断言——无需按 Ctrl+C、剪贴板等于提示词原文、toast 含「已复制到剪贴板」。另按 DSH 抽屉的真实结构搭「顶层 → `/pm/?embed=1` 包装页 → 内嵌服务」跨源双层 iframe：有 `allow="clipboard-write"` 时 Clipboard API 直接成功；故意不授权时 `navigator.clipboard.writeText` 被 Permissions Policy 拒绝，仍由 `copyText()` 的 `execCommand('copy')` 回退直接写入。**不能用 headless Chromium 验「系统剪贴板」**——headless 的剪贴板是进程内的，`writeText` 返回成功、toast 也显示已复制，但系统剪贴板根本没变。用例自带隔离实例，跑完清理临时目录并还原系统剪贴板原内容；需要可交互的桌面会话（运行时会短暂弹出真实窗口）。

**`desktop-main-smoke.js` 解决的是哪一类问题**

`createWindow` / `createTray` / `refreshTrayMenu` 以及各个菜单回调，**只在真实 GUI 环境才会被执行** —— 接口测试碰不到，`node --check` 只查语法、不查未定义变量。曾经就有一个 `ReferenceError: ICON_ICO is not defined` 因此通过了当时全部 174 项测试、顺利打进安装包，直到用户双击那一刻才弹出错误框。

这个测试给 `require('electron')` 注入一份假实现，在纯 Node 里把 `main.js` 完整加载并触发 `bootstrap`，把窗口创建、图标解析、托盘菜单构建、每个菜单项的回调全部走一遍。任何未定义标识符都会变成一次 `onFatal` → `dialog.showErrorBox`，被测试捕获。**GUI 相关的代码改动，务必跑它。**

当前在 macOS 上 **95 项**（含约 40 项 macOS 专用断言；Windows/Linux 上这些分支自动跳过、项数会少一些），除「回调不抛错」之外还钉住这些容易静默失效的点：

| 断言组 | 守住什么 |
|---|---|
| 窗口与图标 | 图标路径可解析、窗口参数合法 |
| 托盘与菜单 | 菜单项齐全、标签里不含 `undefined`/`NaN` |
| preload / IPC 通道 | `contextBridge` 只暴露白名单 API、**没有把 `ipcRenderer` 本体交出去** |
| 打包白名单（读 asar） | `files` 里写了 ≠ 真的进了包 —— 直接开箱读 `app.asar` 列表核对，并带一条**恒真自检** |
| 导入旧数据 | 备份失败必须中止且**目标一个字节不改**；正常导入必须留下「导入前」快照；空目录不留空备份 |
| 生命周期 | `before-quit` 能优雅收尾并真正退出 |
| 次级实例（子进程） | 单实例锁被挡下时**不留下 `.starting` 标记**污染下次启动 |
| macOS 桌面壳 | 无边框标题栏/红绿灯让位、菜单栏模板图（含 @2x）、应用菜单、Dock `activate`、登录项静默启动、窗口被销毁后能重建、`build.mac` 打包配置与图标资产 |
| 窗口重建 | 窗口被异常销毁（渲染进程崩溃/脚本 `window.close()`）后，托盘/Dock 唤回能**重建窗口**而不是永远无窗口 |

> 两处细节值得记：**asar 在 Windows 下用反斜杠**（`\desktop\preload.js`），断言要先归一化，否则写出恒为假的检查；
> 导入相关的用例用 `zz_` 前缀的**探针文件名**，因为 `userData\data` 同时被内嵌服务当表目录使用，
> 拿 `projects.csv` 当探针会被服务按自己的表结构重写掉（第一版就这么假红过一次）。

---

## 常见问题

**Q：我有一堆项目散在一个大目录下，怎么快速登记？**
A：项目页（或总览页 / 设置页）点「扫描目录导入」→ 点「浏览…」唤起系统的文件夹选择窗口（也可以直接粘贴路径）→「开始扫描」。
系统会向下钻取（默认 2 层）把遇到的 **git 仓库**列成候选，默认勾好还没登记的，点「导入选中」即可。
仓库嵌得深就把「下钻深度」调到 3-4 层；有非 git 的项目目录就勾上「包含非 git 项目目录」
（只认含 `package.json` / `go.mod` / `index.html` 这类特征文件的目录）。已在系统里的会标「已在系统中」并自动跳过，
全程只读，不会改动被扫描的目录。

**Q：扫描不到 git 提交？**
A：确认该目录是 git 仓库且已有至少一次提交。刚 `git init` 尚无提交的仓库读不到分支与 log，属正常现象。

**Q：提示"无法连接本地服务"？**
A：服务没启动。在项目目录执行 `node server/server.js`。

**Q：端口被占用？**
A：命令行版会自动在 8787-8791 范围内顺延找空闲端口，实际端口看启动日志。桌面版则把端口交给系统分配（`port: 0`），不会冲突。

**Q：桌面版的数据在哪？和开发目录的是一份吗？**
A：不是同一份。桌面版 Windows 数据在 `%APPDATA%\Projennial\`（macOS 为 `~/Library/Application Support/Projennial/`），开发目录是项目根下的 `data/`。用托盘菜单「导入旧数据…」可从开发目录迁移过去。

**Q：导入旧数据把现有数据盖掉了，能撤回吗？**
A：能。每次导入前都会把目标目录**整目录快照**到 `%APPDATA%\Projennial\import-backups\<时间戳>\`，
把里面的 CSV 复制回 `data\`、再重启服务即可回到导入前。三个要点：
① 如果备份本身失败，导入会**直接中止**（宁可什么都不做，也不做不可回退的覆盖）；
② 目标目录原本为空时不产生备份（没有东西可覆盖）；
③ 备份**不自动清理**，攒多了自行删掉旧的时间戳目录。

**Q：点了窗口的 × 之后，夜间调度还会跑吗？**
A：会。× 只是把窗口收进托盘，进程不退出，调度器继续工作。真正退出的入口是托盘菜单里的「退出」。若托盘图标创建失败（图标缺失等异常），程序会降级为「关窗即退出」。

**Q：团队成员的电脑要装 Node 吗？**
A：不用。安装包里已内置 Electron（含 Node 运行时）；服务本身也零第三方依赖，所以安装包不含任何 `node_modules`。

**Q：想换 AI 供应商？**
A：设置 → AI 派发，填 OpenAI 兼容的 API 地址 + 模型名 + Key 即可（如 DeepSeek：`https://api.deepseek.com/v1` / `deepseek-chat`）。

---

## 跨机协作（MVP）

两台电脑上的 Projennial 配对后可以互发消息与**交接包**，让两边的 Agent（DSH / ZCode / CLI）协作完成
「Mac 改完 → Windows 构建验证 → 回执」这类跨平台任务。跨机链路零第三方依赖：专用端口 +
一次性配对码 + X25519 派生密钥 + HMAC-SHA256 签名 + append-only 事件日志（离线排队、重连补发、幂等去重）。

### 能力（MVP）

| 能力 | 说明 |
|---|---|
| 配对 | 6 位一次性码 + 双端指纹核对；密钥存 `peers.json`（0600） |
| 邮箱 | 4 类事件 note / handoff.request / handoff.result / peer.revoke；离线排队、自动补发、按 event id 幂等 |
| 协作视图 | Web 侧栏「协作」：概览/收件箱/交接/目标板占位/设置，未读徽标；配对、查看交接提示词、回复回执、复制 DSH MCP 配置 |
| 交接 | 结构化交接包（标题/说明/验收标准/约束/交付物），对端读完执行后回执（状态 + 摘要 + commit + 证据） |
| Agent 接入 | 零依赖 MCP stdio server（7 个 `pm_*` 工具）+ CLI 降级 |
| 安全 | 跨机只走 Peer 端口 + HMAC；本机 `/api/peer/*` 仅回环；密钥不进日志/导出 |

### 快速开始

```bash
# 1) 两台电脑各自启动 PM（桌面版双击，或命令行）
node server/server.js --no-browser

# 2) 开启跨机协作（0 = 系统分配端口）
node server/peer-cli.js enable --port 0 --name "Mac-工作机"

# 3) A 机生成配对码，B 机加入（配对串格式：PM-PAIR 1 <地址> <码> <nodeId 前 8 位>）
node server/peer-cli.js pair-start
node server/peer-cli.js pair-join 192.168.1.5:8788 123456

# 4) 收件箱 / 发消息 / 交接 / 回执
node server/peer-cli.js inbox --unread
node server/peer-cli.js send <peer> "Windows 侧可以开始构建了"
node server/peer-cli.js handoff <peer> "构建安装包" "跑 npm run dist 并回执产物路径"
node server/peer-cli.js reply <eventId> done "构建通过，产物在 dist/"
node server/peer-cli.js status
```

> 也可以直接在 Web 界面侧栏「协作」里完成配对、收件箱查看与交接回复（M13）；CLI 适合无 UI 的服务器或脚本场景。
>
> CLI 与 MCP 都通过 `~/.projectmonitor/instance.json` 发现本机 PM；PM 未运行时会打印启动指引。
> **dsh 插件内嵌的 PM 副本不注册实例、也不支持跨机** —— 请用桌面版或 CLI 实例。

### 接入 DSH（官方 MCP client）

```bash
node server/peer-cli.js mcp-config        # 生成 cordis.patch.yml 片段（含本机真实绝对路径）
```

把输出追加到 `~/.dsh/profiles/<web|desktop>/cordis.patch.yml` 的顶层数组，重启 DSH。
Agent 会看到 7 个工具：`mcp__projectmonitor__pm_peer_status`、`pm_peer_inbox`、`pm_message_get`、
`pm_message_send`、`pm_handoff_create`、`pm_handoff_reply`、`pm_sync_now`。

完整步骤、工具参数、故障排查与安全边界见 **[docs/09-DSH跨机协作接入.md](docs/09-DSH跨机协作接入.md)**；
协议与总体设计见 [docs/08-跨机协作方案.md](docs/08-跨机协作方案.md)。

### 本期边界

- 只做「配对 + 邮箱 + 交接回执 + Agent 接入」；共享目标板、协作视图 UI、自动派发、TLS 在后续里程碑。
- 事件日志在 `data/peer/`（已 gitignore），不参与 CSV 导出；不要拷 `~/.projectmonitor/` 到另一台机器（nodeId/密钥冲突）。
- 局域网内配对即信任（无 TLS）。跨公网请用 Tailscale / WireGuard 等加密隧道，不要直接暴露 Peer 端口。
