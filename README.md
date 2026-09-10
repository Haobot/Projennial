# ProjectMonitor · 多项目管理控制台

集中管理用 AI 编码工具开发的多个项目，解决**项目零散、进度遗忘、多工具切换后不知道下一步做什么**的问题。

---

## 快速开始

```bash
# 方式一：直接启动（默认 8787 端口，自动打开浏览器，仅本机访问）
node server/server.js

# 方式二：指定端口 / 不自动开浏览器
node server/server.js --port 9000 --no-browser

# 方式三：局域网模式 —— 手机 / 平板同 WiFi 可访问，强制启用访问口令
node server/server.js --lan
```

启动后浏览器访问 `http://127.0.0.1:8787`。`?view=projects` 直跳视图，`?theme=cyber` 直切主题。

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

---

## 它做什么

### 1. 项目配置与追踪
- 为每个项目登记**本地文件夹路径**与**代码仓库地址**。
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
- **AI Harness 探测器**（v1.2 核心）：自动探测本机已安装的 AI 编码 CLI（Claude Code / CodeBuddy / Zcode / Kimi Code / Codex / Gemini / Qwen / Aider），列出每个 Harness 的预设命令模板，一键选用并自动切到 CLI 派发通道。**ProjectMonitor 不自己写代码** —— 它负责编排、上下文组装、提示词生成，然后把执行交给本机最强的 Harness，让 Agent 循环、上下文压缩、代码库索引与错误恢复都跑在最好的实现上。Zcode（智谱 Bigmodel / GLM 系）作为 Electron 应用单独处理 —— 探测器自动定位 `C:\Program Files\ZCode\resources\glm\zcode.cjs` 绝对路径并用 node 引导执行。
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

### 4. 远期规划（本期未实现）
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
| **MD 文档** | `docs/*.md` | 方案、界面设计规格、数据字典、模块计划、测试报告 —— 设计的唯一事实来源 |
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
| `settings.csv` | 应用设置（键值表） |

写入采用**原子写**（临时文件 → fsync → rename），并在 `backups/` 自动留存备份（每表最多 50 份，30 分钟节流）。

---

## 目录结构

```
ProjectMonitor/
├── docs/            方案与界面设计文档（MD）
├── data/            CSV 数据（默认不入库，见 .gitignore 说明）
├── server/          本地服务（零依赖 Node）
│   ├── server.js    入口
│   └── lib/         csv / store / scanner / git / prompt / dispatcher / scheduler
├── web/             前端（index.html + theme.css + app.js）
├── tests/           API 冒烟测试
├── logs/            运行日志（不入库）
├── backups/         CSV 自动备份（不入库）
├── config.default.json   默认配置（入库）
└── config.local.json     本地密钥与覆盖（不入库，需自行创建）
```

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
node tests/api-test.js 8787
```

覆盖 14 组：健康检查、启动引导、设置读写、项目 CRUD、路径校验、扫描引擎、提交检索、任务与提示词、派发执行、夜间调度、总览仪表盘、数据导出、清理、异常路径。

---

## 常见问题

**Q：扫描不到 git 提交？**
A：确认该目录是 git 仓库且已有至少一次提交。刚 `git init` 尚无提交的仓库读不到分支与 log，属正常现象。

**Q：提示"无法连接本地服务"？**
A：服务没启动。在项目目录执行 `node server/server.js`。

**Q：端口被占用？**
A：服务会自动在 8787-8791 范围内顺延找空闲端口，实际端口看启动日志。

**Q：想换 AI 供应商？**
A：设置 → AI 派发，填 OpenAI 兼容的 API 地址 + 模型名 + Key 即可（如 DeepSeek：`https://api.deepseek.com/v1` / `deepseek-chat`）。
