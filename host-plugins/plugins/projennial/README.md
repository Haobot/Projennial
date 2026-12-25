# Projennial · 年轮 — 三宿主插件根

这是可直接安装的插件目录，三份 manifest 共用同一套 MCP server、技能和命令：

- **Kimi Code**：`kimi.plugin.json`
- **ZCode**：`.zcode-plugin/plugin.json` + `.mcp.json`
- **WorkBuddy**：`.codebuddy-plugin/plugin.json` + `mcp.json`

核心 `mcp/server.js` 是零依赖的 stdio MCP server，通过 `~/.projectmonitor/instance.json`
连接本机正在运行的 Projennial 桌面版 / CLI 实例（只走 127.0.0.1 API）。
**不直接改 CSV，也不启动第二个 writer。**

前置条件：Projennial 实例正在运行；PATH 上有 Node.js ≥ 18。

## 宿主 manifest 差异

| 宿主 | manifest | MCP 变量 |
| --- | --- | --- |
| Kimi Code | `kimi.plugin.json` | `command: node`、`args: ["./mcp/server.js"]`、`cwd: "./"` |
| ZCode | `.zcode-plugin/plugin.json` → `.mcp.json` | `${ZCODE_PLUGIN_ROOT}` / `${ZCODE_PROJECT_DIR}` |
| WorkBuddy | `.codebuddy-plugin/plugin.json` → `mcp.json` | `${CODEBUDDY_PLUGIN_ROOT}` / `${CODEBUDDY_PROJECT_DIR}` |

## 入口

- 技能：`projennial`（自动触发）、`projennial-start`（Kimi sessionStart 用）
- 命令：`/projennial:status`、`/projennial:recap`、`/projennial:inspire <原文>`、`/projennial:task <标题>`
- 工具：12 个 `projennial_*` MCP 工具（详见上级 `../README.md`）

安装、完整工具表、验收与安全边界见上级 [README](../README.md)。
