# ProjectMonitor · 多项目管理控制台

集中管理用 AI 编码工具开发的多个项目，解决**项目零散、进度遗忘、多工具切换后不知道下一步做什么**的问题。

---

## 快速开始

### 🖥️ 桌面应用（推荐 · 团队成员零依赖）

双击桌面上的 **ProjectMonitor** 图标即可使用，**目标电脑无需安装 Node**（运行时已打在安装包里）。

**自己构建安装包：**

```bash
npm install                  # 只装构建期工具（electron / electron-builder）
npm run dist                 # 产出 dist/ProjectMonitor-Setup-1.9.0.exe
```

**macOS 构建与安装：**

```bash
npm install
npm run icons:mac     # 可选：重新生成 icon.icns / 菜单栏模板图（需 Pillow + numpy）
npm run dist:mac      # 产出 dist/ProjectMonitor-1.9.0-arm64.dmg + .zip
npm run dist:mac:x64  # Intel Mac（默认只打 Apple Silicon / arm64）
```

打开 dmg，把 **ProjectMonitor** 拖进「应用程序」即可。macOS 版同样**无需安装 Node**；关窗后驻留菜单栏（不退出进程），
`⌘Q` 退出，点 Dock 图标唤回窗口，开机自启走系统登录项（静默启动不弹窗）。

> macOS 版未做 Developer ID 签名与公证：本机构建产物可直接运行；从浏览器/网盘传过去的包首次打开需右键「打开」，
> 或 `xattr -dr com.apple.quarantine /Applications/ProjectMonitor.app`。数据位置、菜单差异、故障排查见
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
%APPDATA%\ProjectMonitor\
├── data\                CSV 业务数据
├── backups\             CSV 自动备份（每表最多 50 份，30 分钟节流）
├── import-backups\      「导入旧数据」前的整目录快照（按时间戳分目录，不自动清理）
├── logs\server.log      运行日志
└── config.local.json    API Key 与局域网口令
```

> macOS 对应位置为 `~/Library/Application Support/ProjectMonitor/`（目录结构相同）；跨机身份与实例发现文件另在
> `~/.projectmonitor/`。完整说明见 [docs/10-Mac客户端.md](docs/10-Mac客户端.md) §3。

> **从开发目录迁移**：托盘菜单 →「导入旧数据…」→ 选中 `ProjectMonitor\data` 目录（或它的上一级）→ 自动复制并重启。
>
> 导入是**覆盖写**，所以会先把 `data\` 整目录快照到 `import-backups\<时间戳>\` 并逐个校验字节数，**校验不过就中止导入、一个字节都不改**；
> 导入完成后的弹窗里有「打开备份目录」按钮，可一键定位这份快照。
> 备份**不自动清理**（它是最后一道回退手段），攒多了自行删掉旧的时间戳目录即可。托盘菜单里也有「打开导入备份目录」。
>
> 桌面版与命令行版**可以并存**，但同一份 CSV 只能被一个进程写入，别用两个实例改同一份数据。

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
New-NetFirewallRule -DisplayName "ProjectMonitor 8787" -Direction Inbound -LocalPort 8787 -Protocol TCP -Action Allow -Profile Private
```

> 零第三方依赖，无需 `npm install`，Node 18+ 即可运行。

### 🔌 DeepSeek Harness 插件方式（v1.7）

把 ProjectMonitor 作为插件嵌入 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 Web UI：

```bash
npm run dsh:sync      # 生成插件包内嵌副本（改了 server/、web/ 后必须重跑）
dsh plugin --profile web add <仓库>\dsh-plugin-projectmonitor
dsh web               # 重启 dsh；重启后**侧栏底部**会出现 ProjectMonitor 入口，点它即可
```

**怎么用**：不用记 URL —— dsh 侧栏底部（设置按钮上方）有一个 **ProjectMonitor 按钮**，
点一下从右缘滑出抽屉，里面就是完整界面；抽屉可**全屏**、可拖宽、ESC 关闭。
它是浮层，不挤压会话区，所以可以一边看 PM 一边继续和 AI 对话。
地址 `/pm/` 仍然可用（配书签或贴给别人）。

原理与桌面壳相同（`createServer()` 内嵌进宿主进程，port:0 免冲突），UI 经 `/pm` 路由的 iframe 承载，
顶部 30px 状态栏带「在新标签页打开」。

**不会白屏**：`/pm/` 每次渲染前探测内嵌服务的 `/api/health` —— 健康才嵌 iframe；启动中显示「正在启动…」并自动重试；
起不来 / 无响应则显示兜底页（原因 + 直连地址 + 重试按钮）。路由先注册、服务后启动，所以任何时刻打开 `/pm/` 都能看到状态。
`GET /pm/info` 返回实时状态 JSON（`phase` / `healthy` / `version` / `url` / `baseDir`）。

数据目录独立（`%USERPROFILE%\.dsh\projectmonitor-data\`），与桌面版互不干扰 ——
设置页「服务器信息 → 数据目录」显示的就是它，可用「打开 data 目录」一键定位。

**可配置**：插件声明了 Cordis `Config`（Standard Schema v1，手写零依赖），支持 `dataDir` 与 `port`，
按 profile 的 `cordis.patch.yml` 以条目 id 覆盖：

```yaml
- id: projectmonitor
  config: { dataDir: 'D:\pm-data', port: 8790 }
```

优先级 `插件配置 → 环境变量 DSH_PM_DATA_DIR → 默认位置`；当前生效的是哪一级看 `/pm/info` 的 `dataDirSource`。
配置写错 dsh 会**拒绝启动并逐条报出原因**（含字段路径），不会带着错配置静默运行。
注意 dsh 的「插件清单」页是**只读投影**，不显示也不编辑配置值；详见插件 README。

> **插件包是内嵌副本，不是引用**：`dsh-plugin-projectmonitor/pm/` 由 `npm run dsh:sync` 从 `server/`、`web/` 复制而来。
> 改了源头没重跑 sync，界面会静默用旧代码；`dsh-plugin-smoke` 会逐字节比对并在不一致时直接判失败。
> 另外 profile 里记的是**仓库绝对路径**（`link:`），仓库搬家后要重新 `dsh plugin --profile web add <新路径>`，否则插件加载不到。

详见 `dsh-plugin-projectmonitor/README.md`；契约测试：`npm run test:dsh-plugin`。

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
- 任务看板（待办 / 进行中 / 已完成 / 阻塞），支持优先级 P0-P2、到期日、验收标准。
- **AI Harness 探测器**（v1.2 核心）：自动探测本机已安装的 AI 编码 CLI（Claude Code / CodeBuddy / Zcode / Kimi Code / Codex / Gemini / Qwen / Aider / DeepSeek Harness），列出每个 Harness 的预设命令模板，一键选用并自动切到 CLI 派发通道。**ProjectMonitor 不自己写代码** —— 它负责编排、上下文组装、提示词生成，然后把执行交给本机最强的 Harness，让 Agent 循环、上下文压缩、代码库索引与错误恢复都跑在最好的实现上。Zcode（智谱 Bigmodel / GLM 系）作为 Electron 应用单独处理 —— 探测器自动定位 `C:\Program Files\ZCode\resources\glm\zcode.cjs` 绝对路径并用 node 引导执行。DeepSeek Harness 走 `dsh --profile headless` 一次性执行模式派发。
- **提示词自动生成**：把「任务 + 项目上下文（路径、分支、最近提交、下一步计划、最近改动文件）+ 验收标准」拼成可直接粘贴给任意 AI 编码工具的提示词。三种风格：续作型 / 实现型 / 巡检型。
- **派发执行**：三种通道
  | 通道 | 说明 | 默认 |
  |---|---|---|
  | `manual` | 只生成提示词，不做任何外部调用 | ✅ 默认 |
  | `cli` | 调用本机 AI 命令行工具（首选 stdin 管道模式 —— 规避 Windows 引号解析异常与命令行长度限制） | 一键选用 Harness |
  | `api` | 直连 OpenAI 兼容接口（含 DeepSeek 等） | 需配置 |
- **Windows 兼容**：CLI 通道用 Node 的 `spawn + stdin 管道`，命令行保持干净（如 `claude -p`），提示词经管道写入 —— 规避 cmd.exe 对带引号绝对路径的解析异常、中文编码问题与命令行长度限制。不支持 stdin 的工具（kimi）走 argv 数组 spawn，同样绕开 shell。
- **夜间调度**：设置时间窗口（默认 23:00-07:00），在窗口内自动扫描并按优先级派发任务，结果写入 `data/night_runs.csv`。有并发上限与单任务超时保护。提供「立即模拟夜间执行」按钮，不必等到半夜就能验证。
- **会话 ID 回传**（v1.4）：CLI 派发后自动从输出里解析 Harness 的会话 ID（如 Zcode 的 `sess_xxx`）并写回任务，任务详情中可一键复制。这样 ProjectMonitor 的任务与 Harness 侧的会话就对得上号 —— 在 Harness 的任务列表里能找到本次执行，需要接着上次继续时把它作为 `--resume` 参数即可。解析采用四级降级（整体 JSON → JSONL → 键值正则 → `sess_` 文本兜底），即便工具没开 `--json` 也尽力捞出；只有真正解析到才覆盖，不会因一次失败执行清空历史 ID。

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

### 8. 远期规划（本期未实现）
任务复杂度评估 + 模型编排（方案设计用强模型、编码用便宜模型）→ 见 `docs/05-远期规划-模型编排.md`。

---

## 界面

- **液态玻璃**风格：半透明卡片 + 背景模糊 + 细高光描边 + 缓慢漂移的彩色光斑。
- **6 套主题**：纯黑（默认，OLED 省电）、护眼、赛博朋克、深空蓝、极简浅色、纸质暖色。
- 响应式：PC 侧边栏，移动端（<768px）自动切底部 Tab、单列、按钮 ≥44px、适配 iPhone 安全区。
- **PWA 支持**：manifest.webmanifest + icon-192/512 + apple-touch-icon，可"添加到主屏幕"全屏运行。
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
| `rule_syncs.csv` | 规则 × 同步目标状态（in-sync / drift / missing / unmatched） |
| `settings.csv` | 应用设置（键值表） |

写入采用**原子写**（临时文件 → fsync → rename），并在 `backups/` 自动留存备份（每表最多 50 份，30 分钟节流）。

---

## 目录结构

```
ProjectMonitor/
├── desktop/         桌面壳（Electron 主进程）
│   ├── main.js      单实例 / 托盘 / 窗口 / 开机自启 / 数据导入
│   └── build/       打包用图标（Windows：icon.ico + tray.ico；macOS：icon.icns + trayTemplate*.png + entitlements.mac.plist）
├── server/          本地服务（零依赖 Node）
│   ├── server.js    入口：CLI 与可嵌入 createServer() 双模式
│   └── lib/         csv / store / scanner / discover / git / prompt / dispatcher / scheduler / architect / queueEval
├── web/             前端（index.html + theme.css + app.js）
├── tools/           构建辅助脚本（make-icons.py / make-mac-icons.py 生成图标；sync-dsh-plugin.js 同步 dsh 插件内嵌副本）
├── docs/            方案与界面设计文档（MD）
├── tests/           测试（api-test.js 接口 / desktop-embed.js 嵌入契约 / desktop-main-smoke.js 主进程无 GUI 冒烟 / web-smoke.js 前端 DOM 仿真）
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
npm run dist         # 产出 dist/ProjectMonitor-Setup-1.9.0.exe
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
%APPDATA%\ProjectMonitor\logs\desktop.log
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

若仍起不来，可用 `PM_DISABLE_GPU=1` 环境变量或 `--disable-gpu` 参数彻底切到软件渲染。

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
# 接口冒烟 —— 需要一个运行中的实例，参数是它监听的端口
node tests/api-test.js 8787

# 桌面嵌入契约 —— 自带隔离实例（port:0 + 独立数据目录），可直接跑
node tests/desktop-embed.js

# 桌面主进程冒烟 —— 无需 GUI，可直接跑
node tests/desktop-main-smoke.js

# 前端冒烟 —— 最小 DOM 仿真，无需浏览器，可直接跑（也可 npm run test:web）
# 覆盖：9 视图渲染 / 搜索框焦点保持 / 抽屉派发途中关抽屉 / 并发刷新的过期响应丢弃
node tests/web-smoke.js
```

> macOS 打包与真机验收：`npm run dist:mac` 后可直接运行 `dist/mac-arm64/ProjectMonitor.app`；
> `node tests/desktop-main-smoke.js` 在 macOS 上会额外跑标题栏 / 菜单栏模板图 / 应用菜单 / Dock 激活 /
> 登录项静默启动 / mac 打包配置断言。完整命令与清单见 [docs/10-Mac客户端.md](docs/10-Mac客户端.md)。

`api-test.js` 共 30 节：健康检查、启动引导、设置读写、项目 CRUD、路径校验、扫描引擎、提交检索、并发去重、任务与提示词、派发执行、夜间调度、总览仪表盘、数据导出、清理、异常路径、AI Harness 探测、Harness 选用、会话 ID、端到端回写、目录扫描导入、扫描结论生成、系统目录选择器、扫描器排除规则、调度器失败上报、目标队列、项目分析、规则同步纯函数、规则同步端到端（沙箱 HOME，不触碰真实 `~/.claude` `~/.codebuddy` `~/.zcode`）。

> 测试会真实写 CSV、跑 git 与扫描。若本机已有正在使用的实例，建议另起一个「独立端口 + 独立数据目录」的实例再跑（`tests/api-test.js` 支持传端口），避免动到在用数据。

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
A：不是同一份。桌面版数据在 `%APPDATA%\ProjectMonitor\`（macOS 为 `~/Library/Application Support/ProjectMonitor/`），开发目录是项目根下的 `data/`。用菜单「导入旧数据…」可从开发目录迁移过去。

**Q：导入旧数据把现有数据盖掉了，能撤回吗？**
A：能。每次导入前都会把目标目录**整目录快照**到 `%APPDATA%\ProjectMonitor\import-backups\<时间戳>\`，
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

两台电脑上的 ProjectMonitor 配对后可以互发消息与**交接包**，让两边的 Agent（DSH / ZCode / CLI）协作完成
「Mac 改完 → Windows 构建验证 → 回执」这类跨平台任务。跨机链路零第三方依赖：专用端口 +
一次性配对码 + X25519 派生密钥 + HMAC-SHA256 签名 + append-only 事件日志（离线排队、重连补发、幂等去重）。

### 能力（MVP）

| 能力 | 说明 |
|---|---|
| 配对 | 6 位一次性码 + 双端指纹核对；密钥存 `peers.json`（0600） |
| 邮箱 | 4 类事件 note / handoff.request / handoff.result / peer.revoke；离线排队、自动补发、按 event id 幂等 |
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

