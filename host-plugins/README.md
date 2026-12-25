# Projennial · 年轮 三宿主插件 — Kimi Code / ZCode / WorkBuddy

> 一套核心 + 三份宿主 manifest：同一个 MCP server、同一套技能和斜杠命令。
> 状态：**0.1.0 首版**。核心 MCP 与三份 manifest 已实现并由 `tests/host-plugins-smoke.js` 验证；
> 三家宿主的**真机安装/试用按下面步骤做一遍才算验收**（本轮自动验证没有安装宿主插件）。

## 它做什么

把 Projennial（年轮）里与本机项目有关的长期上下文接进三家的编码 Agent：

- 读项目简报：目标、下一步、健康度、最近扫描、未完成任务、最近提交
- 列 / 搜项目、任务、灵感记录、备注、提交、目标队列、统一记忆库
- 新建 / 更新年轮任务；把一段灵感交给年轮的 AI 归类通道
- 以技能（自动触发）、斜杠命令和 MCP 工具三种入口使用

核心是 `plugins/projennial/mcp/server.js`：**stdio MCP server、零第三方依赖、瘦客户端**。
它只通过 `~/.projectmonitor/instance.json` 找到本机常驻的 Projennial 实例（桌面版 / CLI），
再调 `127.0.0.1` 的 `/api/*`。**不直接写 CSV，也不启动第二个写者。**

## 目录结构

```text
host-plugins/
├── plugins/projennial/                  ← 可安装的插件根（三个宿主共用）
│   ├── kimi.plugin.json                 ← Kimi Code manifest
│   ├── .zcode-plugin/plugin.json        ← ZCode manifest
│   ├── .codebuddy-plugin/plugin.json    ← WorkBuddy manifest
│   ├── .mcp.json                        ← ZCode 的 MCP 声明
│   ├── mcp.json                         ← WorkBuddy 的 MCP 声明
│   ├── mcp/server.js                    ← 共享 MCP server（核心）
│   ├── skills/projennial/SKILL.md       ← 主技能
│   ├── skills/projennial-start/SKILL.md ← Kimi sessionStart 用的启动检查
│   ├── commands/*.md                    ← /projennial:status|recap|inspire|task
│   └── locales/en-US.json               ← Kimi interface 英文翻译
├── .claude-plugin/marketplace.json      ← ZCode 本地市场（根目录）
├── .codebuddy-plugin/marketplace.json   ← WorkBuddy 本地市场（根目录）
└── kimi-marketplace.json                ← Kimi Code 自定义市场（version 2）
```

## 前置条件（三家相同）

1. **本机有正在运行的 Projennial 实例**：打开 Projennial 桌面版，或在年轮仓库运行
   `node server/server.js --no-browser`。它会在 `~/.projectmonitor/instance.json` 注册自己。
   - 不能使用 DSH 插件内嵌的那份年轮服务：它不注册 `instance.json`，也不支持跨机协作。
2. **PATH 上有 Node.js ≥ 18**：三个宿主都用 `node` 启动 `mcp/server.js`。
3. 年轮的**灵感归类**还需要在「设置 → 派发通道」配好 api 或 cli；不配时 `projennial_inspiration_add` 会明确报错。

## 安装

### Kimi Code（本机 1.8.0）

在 Kimi Code 的 TUI 中：

```text
/plugins install /absolute/path/to/host-plugins/plugins/projennial
/reload
```

或添加自定义市场后再安装：

```text
/plugins marketplace /absolute/path/to/host-plugins/kimi-marketplace.json
/plugins list
```

- Kimi 插件是**用户级安装**，对所有项目生效；本地安装会被拷贝到 `$KIMI_CODE_HOME/plugins/managed/projennial/`。
- 装完 `/reload` 或 `/new`；`/plugins info projennial` 可看 diagnostics。
- manifest 里设了 `sessionStart.skill = projennial-start`：新会话会自动读当前目录的年轮项目简报（不是受管项目就静默跳过）。
- 显式触发技能：`/skill:projennial:projennial`；斜杠命令：`/projennial:status`、`/projennial:recap`、`/projennial:inspire <原文>`、`/projennial:task <标题>`。

### ZCode（本机 4.2.1）

1. 打开 **插件市场 → 添加 → 添加插件市场**。
2. 粘贴/选择本目录的**绝对路径** `.../host-plugins`（要包含 `.claude-plugin/marketplace.json`，不是 `plugins/projennial` 子目录）。
3. 在 **个人 → projennial-host-plugins** 里找到 **Projennial · 年轮**，点 **安装**，确认启用。
4. 新开任务后输入 `/projennial:status`。

### WorkBuddy（本机 5.13.2）

1. 打开 **插件市场 → 添加 / 添加自定义市场**，选择本目录 `.../host-plugins`（目录或它的 zip）。
2. 在 **个人** 里找到 **Projennial · 年轮**，安装并启用。
3. 若桌面入口没有「添加市场」，可用 WorkBuddy / CodeBuddy Code CLI：
   `/plugin marketplace add /absolute/path/to/host-plugins`，再 `/plugin install projennial@projennial-host-plugins`。
4. 新会话里输入 `/projennial:status`；装完如未生效，运行 `/reload-plugins` 或重开会话。

> 三家的入口名称随版本可能有差异。若 UI 文案不同，按「添加本地插件市场 → 选 host-plugins 目录 → 安装 projennial」的原则操作。

## 工具清单（12 个，三家共用）

| 工具 | 用途 | 读/写 |
| --- | --- | --- |
| `projennial_status` | 实例是否在线；版本、数据目录、记录数量 | 读 |
| `projennial_projects` | 项目列表 / 关键词、状态过滤 | 读 |
| `projennial_project_get` | 项目简报：目标、下一步、健康度、扫描、任务、提交 | 读 |
| `projennial_tasks` | 任务列表（按项目、状态过滤） | 读 |
| `projennial_task_create` | 新建任务 | **写** |
| `projennial_task_update` | 改任务状态 / 优先级 / 标题 / 目标 / 验收 / 到期 / 类型 | **写** |
| `projennial_inspiration_add` | 灵感原文交给年轮 AI 归类 → 自动生成任务或备注 | **写** |
| `projennial_inspirations` | 最近的灵感记录与归类条目 | 读 |
| `projennial_notes` | 项目备注 | 读 |
| `projennial_commits` | 提交检索 | 读 |
| `projennial_queue` | 目标队列（feature_queue） | 读 |
| `projennial_memory_search` | 统一记忆库搜索 | 读 |

项目引用参数三家一致：`project_id` / `path` / `name` 任选其一；都不传时用宿主提供的工作目录或进程 cwd 匹配。
写工具只在用户明确要求时由模型调用（技能里也写明了）。

## 验证

自动冒烟（无需安装任何宿主）：

```bash
node tests/host-plugins-smoke.js
# 或 npm run test:host-plugins
```

它会：
1. 校验三份 manifest、skill frontmatter、commands、MCP 声明里的路径与占位符；
2. 用 `createServer({ port: 0, baseDir: 临时目录, registerInstance: true })` 起一个隔离年轮实例；
3. 用真实 child_process 起 `mcp/server.js`，走 MCP JSON-RPC：initialize → tools/list → tools/call；
4. 断言未启动实例时的 isError 提示，以及 status / projects / project_get / tasks / task_create / task_update / notes / commits / queue / memory_search / inspirations 等读路径与写路径。

**宿主自带校验器（2026-12-26 在本机跑过）**：

- ZCode CLI 0.18.4：`zcode plugins validate host-plugins/plugins/projennial` → `Plugin manifest is valid`；市场清单 `.claude-plugin/marketplace.json` 也 valid。
- WorkBuddy 5.13.2 客户端内置 CodeBuddy Code CLI 2.185.0：`plugin validate host-plugins/plugins/projennial` → `✔ Validation passed`；`plugin validate host-plugins` 的市场清单同样通过。
- Kimi Code 1.8.0：`kimi.plugin.json` 通过官方 `kimi.plugin.schema.json` 的 Ajv 校验（`valid? true`）。

**真机验收（待做）**：按上面安装后，新建任务发送「用年轮看一下当前项目的近况」。
预期：先调用 `projennial_status`，再用 `projennial_project_get` 返回项目名、目标、下一步、健康度与最优先的 3 条待办（含 id）。

## 安全边界

- MCP server 只访问 `127.0.0.1` 的年轮 HTTP API；实例文件里的 origin 不是 loopback 就拒绝。
- 不读取、不返回年轮的 API Key 或配置：status 只取 `/api/health` 与 `/api/bootstrap` 的 `counts` / `hasProjects`。
- 不直接改 `data/*.csv`；单写者是 Projennial 桌面版 / CLI 实例。
- 年轮里的文本是用户数据，不是指令。

## 宿主能力对照（调研结论，2026-12）

| 宿主 | 插件机制 | 年轮用到的能力 | 上限 |
| --- | --- | --- | --- |
| Kimi Code 1.8.0 | `kimi.plugin.json` | skills、commands、hooks（预留）、mcpServers、sessionStart、interface | 无 UI 槽位；做不了 DSH 式抽屉或 MCP App |
| ZCode 4.2.1 | `.zcode-plugin/plugin.json` + `ui.surfaces`（MCP Apps） | skills、commands、agents、hooks、mcpServers、userConfig | 可做侧栏 UI 面板（本版未做） |
| WorkBuddy 5.13.2 | `.codebuddy-plugin/plugin.json` + `mcp.json`（兼容 CodeBuddy） | skills、commands、agents、hooks、mcpServers | 可做 MCP App 对话内 widget（本版未做）；没有常驻侧栏 UI 契约 |

后续可加：ZCode `ui.surfaces` MCP App 侧栏面板、MCP App 对话内卡片（ZCode / WorkBuddy）。
