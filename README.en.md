# Projennial · 年轮

**English** | [简体中文](README.md)

[![CI](https://img.shields.io/github/actions/workflow/status/Haobot/Projennial/ci.yml?branch=main&style=for-the-badge&logo=github&label=CI)](https://github.com/Haobot/Projennial/actions/workflows/ci.yml) [![release](https://img.shields.io/github/v/release/Haobot/Projennial?style=for-the-badge&logo=github&label=release)](https://github.com/Haobot/Projennial/releases/latest) [![npm](https://img.shields.io/npm/v/dsh-projennial?style=for-the-badge&logo=npm&label=npm)](https://www.npmjs.com/package/dsh-projennial) [![license](https://img.shields.io/github/license/Haobot/Projennial?style=for-the-badge&label=license)](https://github.com/Haobot/Projennial/blob/main/LICENSE)
[![contributors](https://img.shields.io/github/contributors/Haobot/Projennial?style=for-the-badge&label=contributors)](https://github.com/Haobot/Projennial/graphs/contributors) [![issues](https://img.shields.io/github/issues/Haobot/Projennial?style=for-the-badge&label=issues)](https://github.com/Haobot/Projennial/issues) [![pull requests](https://img.shields.io/github/issues-pr/Haobot/Projennial?style=for-the-badge&label=pull%20requests)](https://github.com/Haobot/Projennial/pulls) [![forks](https://img.shields.io/github/forks/Haobot/Projennial?style=for-the-badge&logo=github&label=forks)](https://github.com/Haobot/Projennial/forks) [![stars](https://img.shields.io/github/stars/Haobot/Projennial?style=for-the-badge&logo=github&label=stars)](https://github.com/Haobot/Projennial/stargazers)

> **Built in a flash. Kept for years.**

**Projennial · 年轮 is a platform for the long-term care of projects written in the AI era.**

AI makes “writing it” faster and faster. Projennial cares about the many years after that: whether the project is still understood, whether people still dare to change it, whether anyone is willing to keep caring for it, whether it gets better year after year. It turns “remember — see clearly — care — hand on” into an everyday practice that can keep happening, so each small improvement grows into another ring of the project.

| | |
|---|---|
| **Name** | International: **Projennial** (one word, capitalized only on its first letter, pronounced *pro-JEN-ee-ul*); Chinese: **年轮**; official bilingual form: **Projennial · 年轮** |
| **Etymology** | Projennial = Project + Perennial (perennial, i.e. lasting many years). Perennial comes from Latin *perennis*: *per* (through) + *annus* (year) — **letting a project live through many years** |
| **Philosophy** | **Root · Ring · Return**: remember where you came from (root), trust in small repeatable accumulation (ring), and allow dormancy while returning at a steady rhythm (return) |
| **Public promise** | Project care, year after year. / Writing it is only the beginning. |
| **Tone** | Restrained · warm · rooted · evergreen. AI offers suggestions; people keep the final say. No fear-mongering, and no promise of “fully automatic takeover” |
| **Brand references** | [Brand book](brand/projennial/BRAND-BOOK.md) (current authoritative wording) · [Brand narrative page](brand/projennial/site/index.html) · [Brand assets](brand/projennial/final/) |

**The current boundary should be clear**: Projennial is a local-first, single-operator console for long-term project maintenance. Dispatch is manual by default; it does not advertise itself as an “automatic programmer,” nor does it guarantee that AI suggestions are correct — writing back and dispatching are still yours to confirm. **“Community relay / open-source maintenance relay layer” is a future vision, not yet available**; better maintenance still requires human care and real verification.

> **Rename note (2026-12)**: This project was originally named ProjectMonitor and is now officially renamed **Projennial · 年轮**. Interface copy, icons and themes, installers, the DeepSeek Harness plugin, and documentation have all been updated to match the brand. Some stable internal technical identifiers (the `/pm` route, `pm_*` local cache keys, `pm:*` IPC / postMessage channels, and `PM_*` test environment variables) are retained for compatibility with old bookmarks, old configurations, and existing tests; they are not shown to users.

> 🌐 **Landing & downloads:** [dl.davenger.cloud/projennial/](https://dl.davenger.cloud/projennial/) — Windows / macOS desktop app and the DeepSeek Harness plugin. Served from Tencent Cloud COS in China, with GitHub Releases as the mirror.

---

## Quick Start

### 🖥️ Desktop app (recommended · zero dependencies for team members)

Double-click the **Projennial · 年轮** icon on the desktop / Start menu to get started. **The target computer does not need Node installed** (the runtime is bundled in the installer).

**Build the installer yourself:**

```bash
npm install                  # 只装构建期工具（electron / electron-builder）
npm run dist                 # 产出 dist/Projennial-Setup-2.0.1.exe
```

**macOS build and install:**

```bash
npm install
npm run icons:mac     # 可选：重新生成 icon.icns / 菜单栏模板图（需 Pillow）
npm run dist:mac      # 产出 dist/Projennial-2.0.1-arm64.dmg + .zip
npm run dist:mac:x64  # Intel Mac（默认只打 Apple Silicon / arm64）
```

Open the dmg and drag **Projennial** into Applications. The macOS version likewise **requires no Node installation**; closing the window leaves it in the menu bar (the process stays running),
`⌘Q` quits, clicking the Dock icon brings the window back, and launch at login uses the system login item (silent start, no pop-up window).

> The macOS build is ad-hoc signed but not signed with a Developer ID or notarized: locally built artifacts run directly; a package transferred via a browser/cloud drive must be right-clicked and “Open”ed on first launch,
> or run `xattr -dr com.apple.quarantine /Applications/Projennial.app`. For data locations, menu differences, and troubleshooting, see
> [docs/10-Mac客户端.md](docs/10-Mac客户端.md).

**Installer features:**

| Feature | Description |
|---|---|
| Desktop icon + Start menu | Double-click to launch right after installing; you can choose the install directory |
| Tray resident | **Closing the window does not exit the process**, so overnight schedules still trigger; double-click the tray icon to bring the window back |
| Launch at login | Toggle in the tray menu; runs silently with `--hidden` and does not pop up or steal focus |
| LAN access | Toggle in the tray menu (**off** by default, security first). When enabled, a dialog shows the phone address and passcode, with one-click copying |
| Data directory | Open directly from the tray menu; includes “Import old data…” for one-click migration from the development directory, **with an automatic full-directory backup before import** |
| Single instance | Double-clicking again only focuses the existing window and does not start a second service |

**Data locations** (the desktop app and the development directory are **two separate locations** and do not overwrite each other):

```
%APPDATA%\Projennial\
├── data\                CSV 业务数据
├── backups\             CSV 自动备份（每表最多 50 份，30 分钟节流）
├── import-backups\      「导入旧数据」前的整目录快照（按时间戳分目录，不自动清理）
├── logs\server.log      运行日志
└── config.local.json    API Key 与局域网口令
```

> **Migrating from the development directory**: Tray menu → “Import old data…” → select the `Projennial\data` directory (or its parent) → it copies automatically and restarts.

> The macOS equivalent is `~/Library/Application Support/Projennial/` (same directory structure); cross-machine identity and instance discovery files are stored separately in
> `~/.projectmonitor/`. See [docs/10-Mac客户端.md](docs/10-Mac客户端.md) §3 for full details.
>
> Import **overwrites** the destination, so it first snapshots the whole `data\` directory to `import-backups\<时间戳>\` and verifies the byte count file by file; **if verification fails, the import is aborted without changing a single byte**;
> the dialog after the import has an “Open backup directory” button to locate this snapshot in one click.
> Backups are **not cleaned up automatically** (they are the last resort for rollback); if they pile up, just delete old timestamp directories yourself. The tray menu also has “Open import backup directory”.
>
> The desktop app and the command-line version **can coexist**, but a given CSV can only be written by one process, so do not edit the same data with two instances.
>
> **Upgrading from the old ProjectMonitor**: on the first launch as Projennial, if the new directory `%APPDATA%\Projennial\` has no CSV data yet and the old directory `%APPDATA%\ProjectMonitor\` exists, the old data is automatically copied over in full (the old directory is kept, not deleted, so you can roll back). If the new directory already has data, it is not overwritten. You can also migrate manually via the tray menu's “Import old data…”.
> The renamed installer uses a new app identity (`com.haobot.projennial`) and install directory and can coexist with the old version; **after confirming the new version starts properly, please uninstall the old ProjectMonitor and disable its launch at login**, so the two versions' schedulers do not each write to the old and new data directories.

### Command line (development / server)

```bash
# 方式一：直接启动（默认 8787 端口，自动打开浏览器，仅本机访问）
node server/server.js

# 方式二：指定端口 / 不自动开浏览器
node server/server.js --port 9000 --no-browser

# 方式三：局域网模式 —— 手机 / 平板同 WiFi 可访问，强制启用访问口令
node server/server.js --lan
```

After starting, open `http://127.0.0.1:8787` in a browser. `?view=projects` jumps straight to a view, and `?theme=cyber` switches the theme directly.

> The server itself has **zero third-party dependencies** and runs directly on Node 18+ with no `npm install` needed (`npm install` is only for packaging the desktop app).

### 📱 Phone / tablet access (LAN mode)

```bash
node server/server.js --lan
```

The startup log prints an **8-character access passcode** and all available IPs, for example:

```
局域网访问口令：66EC6F4A  →  手机首次打开时输入一次即可
手机/平板访问：http://192.168.3.172:8787
```

Make sure the phone and computer **are on the same WiFi**; open the address above in a browser → first visit shows a prompt → enter the passcode → you're in the console. The passcode is saved to `lanToken` in `config.local.json` and reused automatically after a restart.

**Use it like an app**: open it in the phone browser → “Share/menu → Add to Home Screen” → it launches full-screen next time (iOS Safari has no address bar at all; Android Chrome depends on the browser version).

**On first access**: the Windows firewall will prompt for permission; tick “Private/home network” → Allow. You can also run the following in an administrator PowerShell beforehand:

```powershell
New-NetFirewallRule -DisplayName "Projennial 8787" -Direction Inbound -LocalPort 8787 -Protocol TCP -Action Allow -Profile Private
```

> Zero third-party dependencies, no `npm install` needed, runs on Node 18+.

### 🔌 DeepSeek Harness plugin (dsh-projennial 2.0.4 · desktop-instance client)

> ⚠️ **Download and run the Projennial client as well**: `dsh-projennial` on npm is only the **full-interface client** of the Projennial
> desktop client — it ships no server and **cannot work on its own**. Download and install the **Projennial desktop client** for your
> system (or run a CLI instance) from the [download page](https://dl.davenger.cloud/projennial/) and start it before installing the plugin.
> Without a running client, `/pm/` only shows the "waiting for the desktop app" fallback page.

Start the **Projennial desktop app** (or a CLI instance) first — it registers `~/.projectmonitor/instance.json`. The DSH plugin is its **full-interface client**:
it discovers the desktop app through that instance file and embeds the **desktop instance's complete interface** in the DSH sidebar drawer.
It starts no embedded server and writes no data directory; the desktop instance is the sole writer.

```bash
# Install from npm (recommended)
dsh plugin --profile web add dsh-projennial@2.0.4

# Install from a local directory (for development; sync the ancillary copy after server/ or web/ changes)
npm run dsh:sync      # refresh the plugin's ancillary copy (icon / vendor consistency; rerun after server/ or web/ changes)
dsh plugin --profile web add <repo>/dsh-projennial

dsh web               # restart dsh; the Projennial entry appears at the bottom of the sidebar
```

> Install into the **profile actually in use**: the `web` above is the CLI `dsh web` profile; the DeepSeek Harness desktop app uses its own
> `desktop` profile — use **Settings → Plugins → Add plugin → Install third-party plugin** and pick the `dsh-projennial` local directory.
> Verified on DSH 0.4.0-rc.1 Desktop.

**How to use**: click the **Projennial · 年轮** entry at the bottom of the sidebar → a drawer slides in from the right with the complete interface;
it can go fullscreen, be resized, and closes with ESC. A floating drawer auto-hides after ~8s only when the pointer has left and no text is being typed;
drafts persist in localStorage. `/pm/` remains directly accessible.

**How it reaches the desktop app**: every `/pm` request re-reads `~/.projectmonitor/instance.json` and probes `/api/health`, so a desktop restart on a new port is
picked up by a refresh. Missing / unresponsive instances get a Chinese fallback page (auto-retries every 2s) — never a blank page. From a phone or another
machine `/pm/` explains it must be opened on the DSH host. `GET /pm/info` returns `phase` / `healthy` / `url` / `version` / `dataDir` / `instanceFile` etc.

**Connection status and update notices**: the drawer top and the `/pm/` top bar show a connection-status bar (link icon + “Connected to the Projennial desktop client v…”); when disconnected it becomes a warning icon + “The Projennial desktop client is not connected” with a “Download client ↗” link and download steps. A six-hourly background check compares the latest desktop client (download page / GitHub Releases) and DSH plugin (npm registry): when a newer version exists it shows “Desktop client update vX” / “DSH plugin update X” with one-click download / update links. Set `PM_DSH_UPDATE_CHECK=0` to disable the check. `/pm/info` also returns `pluginVersion` / `downloadUrl` / `npmUrl` / `updateCheck`.

**Inspiration AI**: the plugin starts a loopback HTTP bridge on `127.0.0.1` with a random token (descriptor `~/.projectmonitor/dsh-inspiration-bridge.json`).
The desktop instance's `server/lib/dshBridge.js` reads it and routes `/api/inspirations` classification through the **current DSH default model**
(`ctx.llm.stream` — no tools, no session, no project files read), so no API key is needed. If unavailable it falls back to the desktop's api / cli / manual setting.
Running a todo in DSH still works: without a desktop `workspaceResolver` the UI falls back to `/api/tasks/:id/prompt` and the DSH client's `wakeDshTask`
locates / creates the DSH workspace by `folderPath`.

**Configuration**: the Cordis `Config` now only takes an optional `instanceFile` (default: `PM_INSTANCE_FILE` → `~/.projectmonitor/instance.json`):
```yaml
- id: projennial
  config: { instanceFile: '/Users/you/.projectmonitor/instance.json' }
```
The old embedded-mode `dataDir` / `port` fields are still accepted but **have no effect** (a startup warning is logged, so old profiles do not fail validation and break dsh).
The old embedded data directory `~/.dsh/projennial-data` is left untouched — not deleted, not auto-merged. The data directory is the desktop instance's `dataDir` from `/api/health`.

> **Upgrading from the old plugin**: the package name is `dsh-projennial`, loader entry id stays `projennial`. If you installed `dsh-plugin-projennial` (or the older
> `dsh-plugin-projectmonitor`), remove the old package from the profile first, then add this directory. In DSH Desktop, reinstall from Settings → Plugins.
>
> `dsh-projennial/pm/` still keeps a copy of the source (for the icon and the `dsh-plugin-smoke` vendor check), but **client mode no longer loads it at runtime** —
> the UI comes directly from the desktop instance. Changes to `server/` / `web/` require rebuilding and relaunching the desktop app (`npm run dist:mac`).
> The profile records an **absolute repository path** (`link:`); after moving the repository re-add `<new path>` or the plugin cannot load.

See `dsh-projennial/README.md` for details; contract test: `npm run test:dsh-plugin`.

### 🌱 Kimi Code / ZCode / WorkBuddy plugins (v0.1)

The same core (a shared MCP server + skill) is packaged with three host manifests in `host-plugins/plugins/projennial/`.
All three connect to the **resident** Projennial desktop / CLI instance through `~/.projectmonitor/instance.json`
(a thin client over the 127.0.0.1 REST API; it never writes CSV files). They provide 12 `projennial_*` MCP tools,
`/projennial:status|recap|inspire|task` commands, and skills.

- **Kimi Code**: `kimi.plugin.json` (skills / commands / sessionStart / MCP; no UI slots)
- **ZCode**: `.zcode-plugin/plugin.json` + `.mcp.json`
- **WorkBuddy**: `.codebuddy-plugin/plugin.json` + `mcp.json`

Prerequisites: a running Projennial instance and Node.js ≥ 18 on PATH. Installation, tool list and acceptance: `host-plugins/README.md`; tests: `npm run test:host-plugins`.

---

## What It Does

### 1. Project Configuration and Tracking
- Register a **local folder path** and a **code repository URL** for each project.
- **Batch registration (v1.5)**: provide just a **root directory** (for example `C:\Work`), and the system scans downward through its subdirectories, listing the **git repositories** in them
  as candidates; tick the ones you want and add them to monitoring in bulk. Repositories already in the system are automatically marked and skipped; imports are deduplicated by path, and you can optionally “scan once immediately after import”.
  **The entire scan and import process is read-only** and will not modify any file in the scanned directories.
  The “Browse…” button beside the input box directly opens the **system’s folder picker window**; after selection it fills in automatically and starts scanning —
  the desktop app uses the native dialog; when accessed from a browser, the local service opens it on your behalf; phone / LAN access disables the button and explains why
  (the window would pop up on the computer screen, where the person clicking cannot see it).
- Periodically scan each project (default 30 minutes, configurable) to refresh: file count, lines of code, recently modified files, git branch, latest commits, uncommitted file count, ahead of / behind remote.
- Each scan generates a **plain-language summary** and writes it to the `data/scans.csv` history, for example:
  > Files +12, lines of code +380; new commit “Finish the scan engine”; recent changes concentrated in scanner.js; working tree clean; health 82 (healthy).
- **Health score algorithm** (0-100): combines commit freshness, overdue/blocked tasks, dirty file count in the working tree, and how far behind remote.
- Scanning is strictly **read-only** and never modifies any file in the scanned project.

### 2. Commit Search
- During scans, git log is automatically fetched incrementally into `data/commits.csv` (deduplicated by hash).
- Supports search by **keyword / project / author / date range**, with a bar chart of commit volume over the last 12 months, for tracing a project’s development trajectory.

### 3. Management and Scheduling
- Task board (to do / in progress / done / blocked), supporting priority P0-P2, due dates, and acceptance criteria; tasks can be manually archived from the card or the details drawer (archived tasks leave the board columns and can be viewed and restored from the Inspiration page archive).
- **My Work**: aggregates personal work by “team → project → todo tasks / next step”; the recommendation list ranks by overdue, due date, priority, and project next step, explains why and how for each suggestion, and supports Start / Complete / Schedule today / Edit next step / New task / Open task drawer directly; manage teams and project ownership (including project groups) from “Manage teams & project ownership”.
- **AI Harness detector** (v1.2 core): automatically detects locally installed AI coding CLIs (Claude Code / CodeBuddy / Zcode / Kimi Code / Codex / Gemini / Qwen / Aider / DeepSeek Harness), lists the preset command template for each Harness, and lets you select one in a click to switch to the CLI dispatch channel automatically. **Projennial does not write code itself** — it handles orchestration, context assembly, and prompt generation, then hands execution to the strongest Harness on the machine, so Agent loops, context compression, codebase indexing, and error recovery all run on the best implementation. Zcode (Zhipu Bigmodel / GLM family) is handled separately as an Electron app — the detector automatically locates the absolute path `C:\Program Files\ZCode\resources\glm\zcode.cjs` and bootstraps execution with node. DeepSeek Harness is dispatched via the one-shot `dsh --profile headless` execution mode.
- **Automatic prompt generation**: combines “task + project context (path, branch, recent commits, next-step plan, recently changed files) + acceptance criteria” into a prompt that can be pasted directly into any AI coding tool. Three styles: continuation / implementation / inspection.
- **Dispatch execution**: three channels
  | Channel | Description | Default |
  |---|---|---|
  | `manual` | Only generates the prompt; makes no external calls | ✅ Default |
  | `cli` | Calls the local AI command-line tool (prefers stdin pipe mode — avoids Windows quote-parsing anomalies and command-line length limits) | One-click Harness selection |
  | `api` | Connects directly to OpenAI-compatible APIs (including DeepSeek, etc.) | Requires configuration |
- **Windows compatibility**: the CLI channel uses Node’s `spawn + stdin pipe`, keeping the command line clean (e.g. `claude -p`) and writing the prompt through the pipe — avoiding cmd.exe’s parsing problems with quoted absolute paths, Chinese encoding issues, and command-line length limits. Tools that do not support stdin (kimi) use argv-array spawn, likewise bypassing the shell.
- **Nightly scheduling**: set a time window (default 23:00-07:00); within the window, scans run automatically and tasks are dispatched by priority, with results written to `data/night_runs.csv`. Includes a concurrency cap and single-task timeout protection. A “Run now” button immediately dispatches to-do / in-progress tasks (including sample tasks), so you can verify without waiting until the middle of the night.
- **Session ID write-back** (v1.4): after CLI dispatch, the Harness session ID (such as Zcode’s `sess_xxx`) is automatically parsed from the output and written back to the task, where it can be copied in one click from the task details. This way Projennial tasks and Harness-side sessions match up — you can find this run in the Harness task list, and to continue where you left off, just pass it as the `--resume` argument. Parsing uses a four-level fallback (whole JSON → JSONL → key-value regex → `sess_` text fallback), making a best effort to extract it even when the tool does not enable `--json`; it overwrites only when something is actually parsed, so a failed run never clears a historical ID.

### 4. Goal Queue (v1.7)
- Each project has a “features we want to build” queue: add items one by one → **AI evaluation** of architecture design, priority (P0-P2), complexity (1-5), and interdependencies → discuss and adjust with the user, then confirm → generate a **ready-to-copy development prompt** for each item → convert to a task for execution in one click.
- Fully reuses the three dispatch channels: `manual` (zero configuration by default) generates an evaluation prompt to copy into any AI tool; paste the returned JSON back and it is parsed into the database; `cli` / `api` run the evaluation directly, and the result is rendered as an **editable form** to confirm before writing back. Parsing uses a three-level fallback (```json block → outer curly braces → JSONL line by line).
- The “Adjustment feedback” input box carries the user’s words into the next evaluation prompt, enabling multi-round communication with the AI; the evaluation’s `overview` (overall architectural relationships) is shown as a banner.
- Queue item state flow: pending evaluation → evaluated → confirmed → (converted to task) in progress; supports move up/down ordering, abandon (greyed out), and delete. Only “confirmed” items can be converted to a task.
- Data is stored in `data/feature_queue.csv`; deleting a project cascades the cleanup, and export/import overwrites it.

### 5. Project Architecture Mapping (v1.7)
- Automatically collects the project’s `.md` documents (reusing the scan exclusion rules, with README / docs prioritized, at most 20 files / 200KB, and process directories such as `.workbuddy` always excluded).
- Reuses the three dispatch channels for architecture analysis: manual generates a prompt to copy; cli / api run automatically and write the result to `data/architectures.csv` (one row per project, overwritten on update).
- Parses an “architecture description” + `mermaid` code block from the AI output; the frontend renders it into an architecture diagram with local Mermaid (loaded on demand, theme-adaptive, falling back to the raw code on failure), helping you understand the system’s module composition and relationships.

### 6. Project Analysis (v1.8)
- Performs a structured evaluation of each project: **current software (tech stack) / program functionality / security / execution efficiency / relevant metrics**, outputting an overall score (0-100), four-dimensional metrics (maturity / security / performance / maintainability), risk points, and improvement suggestions.
- Read-only collection of dependency manifests (`package.json` / `go.mod` / `Cargo.toml` / `*.csproj` / `Dockerfile`, etc.) + Markdown documents as the evaluation basis; never modifies the analyzed project.
- Two triggers: ① manually click “Start analysis” in the frontend “Analysis” view; ② automatic execution by nightly scheduling (`night_analyze_enabled` + `night_channel`, **at most once per project per day**, making good use of the nightly half-price / free model window).
- Results are stored in `data/analyses.csv` (one row per project, overwritten on update), reusing the three dispatch channels (manual / cli / api).

### 7. AI Tool Rules Sync (v1.9)
- Automates the file-level pattern of “syncing core working rules across tools”: **single source of truth for rules (`data/rules/<slug>.md`) → multi-target distribution → status monitoring → drift alerts**.
- Three sync targets (they write to the **global configuration directory** of a local AI tool, and belong to no scanned project):
  - **Claude global**: does a **section-level merge** of `## Rule Name` in `~/.claude/CLAUDE.md` — if absent, append at the end; if present and different, replace only that section, never reordering and never touching other sections;
  - **CodeBuddy rules**: writes the whole `~/.codebuddy/rules/<slug>.md` file (including the `alwaysApply: true` frontmatter);
  - **ZCode project memory**: traverses `~/.zcode/cli/memories/projects/`, matching **uniquely** by managed project directory-name prefix → writes `memory/<slug>.md` + appends an index line to the end of `MEMORY.md` in that directory; no match / multiple matches → recorded as `unmatched`, **no guessing, zero writes**.
- **Idempotent + back up before write**: compares byte by byte before writing (repeated syncs cause zero file changes); any modified global file is snapshotted first to `data/rules-backups/<target>/<timestamp>/` (30 copies kept per target), and the most recent one can be restored manually.
- **Four-state state machine**: `in-sync / drift / missing / unmatched`. The scheduler periodically (every `rulesync_check_interval_min`, default 30 minutes, 0 disables) or a manual “Drift check” recomputes target content hashes; if a target was changed externally it reports `drift` and logs an alert for each item; one-click “Sync” re-overwrites it (backing up again before overwriting; the file is byte-for-byte unchanged except for this tool’s section).
- **Discover → import → sync**: on the “Rules Sync” page, click “Scan global rules” to list, read-only, the rules already in global directories that are not yet managed (`~/.codebuddy/rules/*.md` one item per file + orphan sections in `~/.claude/CLAUDE.md` not covered by rule files, annotated with source and Claude section coverage); import them into the rule library one by one or all in one click, then click “Sync” to distribute — making “which rules need syncing” clear at a glance.
- On first launch, automatically imports the local template (`~/.codebuddy/rules/feature-branch-workflow.md`) to create the first rule, “Create a branch first; merge to main only after acceptance”, using a built-in equivalent text if the template is missing. UI entry point: the “Rules Sync” view.

### 8. Unified Memory Inventory (v2.0 · M12.1, read-only)

- View the memory distribution of the 5 local AI tools (DSH / Kimi Code / ZCode / TRAE / CodeBuddy) at a glance on one screen: global instructions, project instructions, skills, automatic memory, and session counts, shown in a “location × tool” matrix showing who will actually read which file.
- The relationship model does not guess: location → reader comes from the tool registry, and whether an instance is active depends on the real path; ZCode workspace memory is precisely linked by project absolute-path hash (`sha256(absPath)[:16]`), so orphaned memory directories left behind after a repository move are identified (8 detected on this machine).
- Classification suggestions (read-only): local shared gaps (`~/.agents/AGENTS.md`), rules duplicated across tools, multiple same-origin copies within a project, ZCode project experience to promote to the project AGENTS.md, unmanaged rule sections, orphaned memory directories; each with evidence, impact, and risk.
- Memory includes personal rules and project notes: all memory endpoints are accessible only on this machine; scanning is strictly read-only (writes no files); distribution with preview/backup is only offered starting in M12.3.
- The “Tools” page switches between the five tools with mutually exclusive tabs (with visible counts); the selection is written to `localStorage` + the server setting `memory_tool_tab`, restoring the last tool after a refresh or reopening the app (also works with the desktop version’s random port).
- **Memory library (M12.2)**: “manages” scanned memories into authoritative copies in this app (content in `data/memory/<slug>.md`, editable, distribution targets markable and effective from M12.3); supports one-click management from the scan item drawer / suggestion cards, automatic skipping of duplicate sources, and automatic backup before deletion; the “Projects” subpage shows each project’s memory carriers, managed items, and DSH/Kimi session counts.
- **Distribution adapters (M12.3)**: safely write memory-library items to 8 allowlisted targets (shared agents / DSH / Kimi / ZCode / TRAE user rules, CodeBuddy rules, project AGENTS.md, project .agents/skills) — first show a preview diff (action/path/git risk/before-and-after content), and write only after confirmation; backup before write, atomic writes, byte-level idempotence, optimistic locking; supports drift detection.
- **Suggestion action loop (M12.4)**: the suggestions page supports “Handle / Ignore / Restore”, with ignore decisions persisted (so each scan does not nag again); Handle = manage into the memory library and preset distribution targets (shared-home → shared agents, promote-project → project AGENTS.md); the memory edit dialog adds “Remove distribution” (confirm first, back up first); scheduled read-only drift detection (`memory_scan_interval_min`, default 60 minutes, does not modify any tool file).
- **Health check trend and rule-library bridge (M12.5)**: the overview page shows the last 14 days of health check trend (daily snapshots); the M11 rule library has a one-click “Import from rule library” to the memory library (one-way bridge, idempotent by rule slug, auto-updates when content changes, with the rule library still the distribution authority); the memory library supports search by title/summary/source/tag. Version bumped to **2.0.0**.
- Tests: `npm run test:memory` (95 sandbox smoke tests: read-only inventory / memory library / distribution adapters / suggestion decisions and removing distribution / health check trend and rule-library bridge, including “files byte-identical before and after scanning” and “backup before write, idempotence, optimistic locking, reject removal on external change” assertions).

### 9. Inspiration Capture (v1.9)
- New “Inspiration” page: write bug symptoms, feature ideas, architecture optimization directions, or scattered notes directly in one input box; the AI automatically determines the owning project and category, **no need to select a project first, no need to split items by hand**.
- Each input can be split into multiple items and span projects: **Bug** and **ToDo** are automatically written to the existing `tasks.csv` (Bug: `type=bug`; idea/refactor: `type=requirement|refactor|research|other`; `status=todo`, with the AI-provided priority and acceptance criteria), while **notes** go to the new `project_notes.csv`. Bug/ToDo items therefore continue to reuse task prompts, dispatch, and nightly scheduling, with no separate execution entry point to learn.
- **Inside the DSH plugin, directly calls the current DSH default model** (`ctx.llm.stream` + `agentDefaultModel.currentSelection()`), with no separate API Key, no Agent started, and no project files touched; switching the DSH model takes effect on the next parse. The standalone desktop / command-line version falls back to the `api` / `cli` dispatch channels in settings, and `manual` explicitly says it is not configured.
- The page offers three archive tabs per project: “Bug tracking / ToDo execution / Notes”; it keeps the original text, AI overview, model, classification rationale, and target mapping for every capture, and failed records can be retried. After a successful auto-detected capture, the Project Archive switches to the identified project (when one capture spans projects, the project with the most items wins); when no project is recognized, the current / default project stays selected. The most recently activated project is remembered as the “hot project” and persisted (localStorage `pm_hot_project` + server setting `settings.hot_project_id`): after switching tabs, hiding and reopening the floating window, refreshing, or restarting, the Project Archive and the project selectors in Queue / Architecture / Analysis still default to it; if that project was deleted, it falls back to the first available project.
- Project selectors support four sort modes: **by recently edited** (the later of the latest commit time and the most recent changed-file mtime; default), **by most active** (total project activity: commits + tasks + queued items + inspiration items, descending), **name ascending**, and **name descending** (natural numeric order, e.g. Project2 before Project10). The Inspiration archive, Queue, Architecture and Analysis project dropdowns each have a sort switch next to them; changing the sort only reorders the options without changing the currently selected project, and persists to localStorage `pm_project_sort` and server setting `settings.project_sort` (kept across refresh / reopen / origin changes). Favourite projects stay pinned at the top.
- Tasks can be manually archived from the card or details drawer (and restored to to-do); completed tasks are automatically marked “archived” after 3 full days and hidden from the default task lists (tasks completed within 3 days stay visible); the “View archive” icon entry in the Project Archive header on the Inspiration page opens a cross-project list of archived tasks, where you can open task details or restore a task to to-do.
- The server strictly validates AI output: unknown projects, invalid types, non-JSON, or failed calls never produce half-finished tasks/notes; the original text is first written as an `analyzing` record, so it is not lost on failure.
- New tables `data/inspirations.csv` (capture records), `data/inspiration_items.csv` (classification and target mapping), `data/project_notes.csv` (project notes); included in the project-deletion cascade and export/import.


### 10. User Feedback (v2.1)
- A new Feedback page in the sidebar / bottom tab: write a suggestion, press Submit feedback, and the entry immediately appears in the local feedback inbox (source, submission time, content).
- Anonymous, no sign-in: feedback is stored in `data/feedback.csv` (`id / content / source / created_at`) and never writes any AI tool files; it follows the service boundary (loopback only; `--lan` still needs the passcode).
- Server APIs: `POST /api/feedback` (`content` 1–2000 chars; empty / too long → explicit 400) and `GET /api/feedback` (newest first, with time and content); export/import include the table.
- The DSH drawer header now has a Send feedback button that switches the embedded page to the feedback view; typing in the feedback box also keeps the drawer open.
- **Optional CloudBase public collection**: set `feedback.endpoint` in `config.default.json` (or `config.local.json` / env `PM_FEEDBACK_ENDPOINT`) to a CloudBase HTTP function URL; submissions go to the cloud database `feedback` collection first and are then written to the local `feedback.csv`. Cloud failures return 502 with a clear error and keep the input. See [`cloudbase/README.md`](cloudbase/README.md) for deployment. Without an endpoint the local inbox behaves as before. **Default cloud collection went live on 2026-12-21**: the default endpoint points to CloudRun `projennial-backend` (deployment 003, public submission verified).
- **Developer feedback admin console**: public web page **`https://projennial-backend-247789-8-1329978361.sh.run.tcloudbase.com/admin`** (independent of the local service and not part of the user UI). Normal user feedback pages and navigation have no link to it; without a token the page only shows a developer login form. The admin token is the CloudRun env `FEEDBACK_ADMIN_TOKEN` (developer’s local note: gitignored `config.local.json` → `feedback.adminToken`) and is kept only in this tab’s sessionStorage after login. It offers status stats, search/filter, a detail drawer for status/priority/tags/internal notes, bulk actions and CSV export.


### 11. Gantt Management View (v2.2)
- The sidebar / bottom tab now has a **Gantt** page: tasks and milestones are shown on a timeline with month/day ticks, a today line, status-colored bars with text labels, and overdue markers, alongside a “Project plan progress & issues” panel. Tasks come from `tasks.csv` (new optional planned start date `start_date`; click a task title to open the execution drawer, or “Schedule” to edit its start/due dates in the task modal); milestones and issues live in the new `data/gantt_items.csv`.
- Create, edit, and delete milestones and “current issues” for the selected project: issues carry severity (high / medium / low), status (open / watching / resolved), found date / target resolution date, owner, and description; the timeline marks milestones with diamonds and issues with flags, while the “Current issues” card supports one-click resolve / reopen.
- Visible to project members: data is stored server-side (`data/tasks.csv` + `data/gantt_items.csv`), so members using the same instance (locally or via `--lan` with the passcode) see and maintain the same Gantt chart; a “Copy progress summary” button helps share updates. Deleting a project cascades to these items, and export/import includes the new table.
- **Meeting minutes → dynamic Gantt updates (v2.2)**: the “Meeting minutes” tab on the same Gantt page lets you enter or import `.md / .markdown / .txt` minutes (title, date, attendees, source file) and calls the current AI backend (DSH default model / API / CLI) to extract a `summary`, four kinds of key conclusions (`progress` / `plan_change` / `decision` / `risk`, each with a quote from the minutes as evidence) and proposed Gantt changes (`create` / `update` / `delete`, with dates, progress, status, reason and evidence). AI never edits data directly: tick the proposals you want and click “Apply selected changes”; re-applying is rejected with 409, and if any target task is missing the whole batch is rejected without partial writes.
- **Traceable updates**: each proposal records `proposed → applied`, applied time and before/after snapshots; every manual or meeting-driven Gantt change writes an audit row in `gantt_changes` (source, meeting / proposal id, task title, action, before/after JSON snapshots and a readable summary). The “Change log” tab shows before/after comparisons, expandable snapshots and links back to the meeting; failed extractions can be retried, and stale `analyzing` records are recovered on restart. New tables `gantt_tasks.csv`, `gantt_changes.csv`, `meetings.csv`, `meeting_items.csv`, `meeting_changes.csv` are included in export/import and the project-deletion cascade (meeting raw records are kept, like inspirations).

### 12. Team permissions (RBAC, 2026-12-29)
- A **Team & permissions** card in Settings lets project managers configure **view** and **edit** access for 11 scopes (Overview / Projects & commits / Tasks & queue / Inspiration & notes / Architecture & analysis / Rules / Memory / Peer / Feedback / Settings / Team & permissions) **by role or per user**: create custom roles, assign roles and enable/disable members, and override a role's matrix per user (clearable to inherit again).
- Low-privilege members only see navigation and content they can view; unauthorized reads and writes are rejected server-side with 401/403 (reads need `view`, writes need `edit`), and `bootstrap` omits admin settings for them. Overrides, role changes and disabling take effect immediately. Accounts live in `data/users.csv` (salted scrypt hashes only — never plaintext, never returned, never exported) and `data/roles.csv`; `/api/auth/login` issues an HttpOnly signed session cookie. Loopback stays the local manager, with an optional **Require team member sign-in on LAN** switch (`team_require_login`). The built-in admin role is locked, roles in use cannot be deleted, and at least one active team administrator must remain.
- Tests: `npm run test:permissions` (`tests/permissions-test.js`, 88 assertions) covers roles, members, per-user overrides, live permission changes, 403 blocking, administrator protection, LAN forced sign-in and credential-free exports; a real Edge headless end-to-end run verified creating roles, adding members, overrides, sign-in and unauthorized-request blocking in Settings.

### 13. Project Status Consultation (v2.2)
- New “Consult” page in the sidebar / bottom tabs (`?view=consult`): pick a project and ask in plain language, or use a quick question (overall assessment / current progress / blockers / milestones / potential risks). The system reads local project data only and returns four sections — **Progress, Blockers, Milestones, Potential risks** — plus a data-basis list (source + timestamp / count); no external model is called and no files are written.
- Answers draw on the project profile, latest scan summary, tasks (done / doing / to-do / blocked / overdue / due dates), commits, workspace and remote status, project analysis (risks and score) and the feature queue; projects without data are reported as “Not scanned / No data” without making things up.
- A project named in the question takes precedence over the dropdown, then the hot project / first project. The latest 6 consultations stay in your browser (`localStorage.pm_consult_history`) for review or clearing; the English UI receives English answers (project data itself is kept as-is). API `POST /api/consult`, implemented in `server/lib/consult.js` with `tests/consult-unit.js` (69 checks).

### 14. Long-Term Roadmap (Not Implemented in This Release)
Task complexity evaluation + model orchestration (strong models for design, cheap models for coding) → see `docs/05-远期规划-模型编排.md`.

---

## Interface

- **年轮 brand visuals**: Evergreen deep pine green / Oat oatmeal paper / Ochre ochre gold / Moss moss green; the sidebar has the 年轮 p icon + the “年轮 / PROJENNIAL” bilingual wordmark; the overview hero shows the two-line, two-tone main slogan “Built in a flash. Kept for years.”; the bottom of the settings page has the “About 年轮” explanation of Root · Ring · Return.
- The **liquid glass** material continues: translucent cards + background blur + fine highlight strokes + gently drifting light spots (dialed down and desaturated in the brand theme, staying restrained).
- **7 themes**: **年轮** (default: Evergreen deep pine green background + oatmeal paper text + ochre gold accent), pure black (OLED power saving), eye-care, cyberpunk, deep space blue, minimalist light, warm paper. Themes such as `oled` in old settings continue to work.
- **Follow system theme**: the “Follow system” card in Settings → Appearance makes the UI follow the operating system’s light / dark mode (light → Minimal Light, dark → 年轮) without refreshing or restarting; a manually picked theme among the 7 is unaffected (年轮 remains the default).
- Responsive: PC sidebar; on mobile (<768px), automatically switches to bottom tabs, single column, buttons ≥44px, and iPhone safe-area support.
- **Tab order adjustable (drag handle)**: click the reorder icon at the bottom of the sidebar (icon only; hovering expands “Reorder tabs” next to it; or the same icon in “Navigation tabs” in settings) to enter sort mode, where a six-dot handle appears beside each tab; press and drag the handle up or down to sort (drag left/right on mobile bottom tabs); releasing saves automatically, and clicking “Done” at the bottom returns to the locked state. The order is written to `nav_order` in `settings.csv`, takes effect after refresh or reopening, and stays in sync between the PC sidebar and mobile bottom tabs. You can drag “Inspiration” to the far left. **On opening / refreshing the console, the first screen lands on the item ranked 1** (e.g. if “Inspiration” is 1st, you go directly to the “Inspiration Capture” page); if no order has been saved, it falls back to the overview.
- **Project favorites**: the star button at the top-right of each project card adds or removes a favorite, persisted in the `favorite` column of `projects.csv` (kept after refresh or reopening the app); favorited projects appear together in the “Favorite projects” bar at the top of the Projects page (click a chip to jump to its card) and are pinned first with a ★ marker in every project selector (Inspiration owner/archive, Goal queue, Architecture, Analysis, commit filter, Memory/Task project, collaboration handoff).
- **Interface language (中文 / English)**: the “Interface language” group at the top of Settings offers Follow system (default) / 中文 / English. With `auto`, the UI follows the system language (Chinese systems show Chinese, other languages show English). The choice is saved as `ui_lang` in `settings.csv`, and the page reloads after switching; the English UI covers the visible copy and tooltips of all 16 views (`web/i18n-en.js`).
- **PWA support**: manifest.webmanifest + the 年轮 p icon (icon-192/512, maskable, apple-touch-icon, small-size bold favicon.ico), and can be “added to home screen” to run full screen.
- All icons and charts are **inline SVG** — zero CDN, zero external fonts, zero chart libraries, usable offline.

---

## Data: How the Three File Types Work Together

| Type | Location | Purpose |
|---|---|---|
| **MD docs** | `docs/*.md` | Proposals, UI design specs, data dictionary, module plans, test reports, lessons learned — the single source of truth for design |
| **CSV data** | `data/*.csv` | Runtime business data, UTF-8 BOM, can be opened directly in Excel |
| **JS code** | `server/` `web/` | Implemented strictly to the specs in `docs/` |

**Before changing the UI, first change `docs/01-界面设计方案.md`; before changing the data structure, first change `docs/02-数据字典.md`.**

### CSV Table Reference

| File | Contents |
|---|---|
| `projects.csv` | Project registry (path, repository, priority, goals, next-step plan, health score, scan summary) |
| `tasks.csv` | Tasks / requirements (type, priority, status, acceptance criteria, due date, execution result) |
| `commits.csv` | Commit records (hash, author, time, message, change stats) |
| `scans.csv` | Scan history snapshots (summary and metrics for each scan) |
| `night_runs.csv` | Nightly run records |
| `architectures.csv` | Project architecture analysis records (Markdown write-up + Mermaid diagram) |
| `analyses.csv` | Project analysis results (software / functionality / security / efficiency evaluation + score + risks / suggestions) |
| `feature_queue.csv` | Goal queue (feature queuing / AI evaluation / development prompts / task conversion) |
| `rules.csv` | Rule library metadata (Rules Sync v1.9; content in `data/rules/<slug>.md`) |
| `memory_items.csv` / `memory_targets.csv` | Unified memory library (M12.2): item metadata and distribution targets; content in `data/memory/<slug>.md`, deletion backups to `data/memory-backups/` |
| `memory_sources.csv` | Memory scan source cache (M12.3): location/path/item count/per-file sha1 |
| `memory_suggestions.csv` | Suggestion decisions (M12.4): accepted/ignored persistence and execution summary |
| `memory_health.csv` | Daily memory health check snapshots (M12.5): score/items/shared/duplicate/orphan/unmanaged, retained for 60 days |
| `rule_syncs.csv` | Rule × sync target status (in-sync / drift / missing / unmatched) |
| `inspirations.csv` | Inspiration capture records (original text, status, summary, AI model and error) |
| `inspiration_items.csv` | Inspiration classification items (Bug / ToDo / note, project, rationale, target id) |
| `project_notes.csv` | Project notes (title, body, source inspiration) |
| `gantt_tasks.csv` | Gantt tasks (start/end dates, progress, status, source meeting) |
| `gantt_changes.csv` | Gantt change audit (source, meeting / proposal id, before/after JSON snapshots, summary) |
| `meetings.csv` | Meeting minutes (project, title, date, attendees, source file, raw text, extraction status / summary / model) |
| `meeting_items.csv` | Key meeting conclusions (progress / plan_change / decision / risk + evidence) |
| `meeting_changes.csv` | Proposed Gantt changes (action, fields, proposed/applied state, before/after snapshots) |
| `gantt_items.csv` | Gantt milestones and current issues (kind / title / detail / start & end dates / status / severity / owner, v2.2) |
| `feedback.csv` | User feedback (content, source, submission time) |
| `settings.csv` | Application settings (key-value table) |

Writes use **atomic writes** (temp file → fsync → rename), and automatically keep backups in `backups/` (at most 50 per table, throttled to 30 minutes).

---

## Directory Structure

```
Projennial/
├── desktop/         桌面壳（Electron 主进程）
│   ├── main.js      单实例 / 托盘 / 窗口 / 开机自启 / 数据导入
│   └── build/       打包用图标（Windows：icon.ico + tray.ico；macOS：icon.icns + trayTemplate*.png + entitlements.mac.plist）
├── server/          本地服务（零依赖 Node）
│   ├── server.js    入口：CLI 与可嵌入 createServer() 双模式
│   └── lib/         csv / store / scanner / discover / git / prompt / dispatcher / scheduler / architect / queueEval / analyzer / rulesync / memory / inspiration
├── web/             前端（index.html + theme.css + app.js）
│   ├── icon.svg / icon-192.png / icon-512.png / icon-maskable-512.png / favicon.ico / apple-touch-icon.png
│   └── theme.css    液态玻璃设计系统 + 7 套主题（含年轮品牌主题）
├── brand/projennial/ 品牌资料：BRAND-BOOK.md（最终口径）、成图、叙事页与生成工具（只读依据，不参与运行时）
├── dsh-projennial/  DeepSeek Harness 插件（侧栏入口 + 滑出抽屉 + 内嵌 pm/ 生成副本）
├── host-plugins/    Kimi Code / ZCode / WorkBuddy 共享 MCP 插件（host-plugins/README.md）
├── tools/           构建辅助脚本（make-brand-icons.py 生成品牌图标；make-icons.py 生成桌面图标；make-mac-icons.py 生成 macOS 图标；sync-dsh-plugin.js 同步 dsh 插件内嵌副本）
├── cloudbase/       CloudBase public feedback backend (HTTP function + deploy guide; optional, see cloudbase/README.md)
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

### Desktop Shell Architecture (Why It's Built This Way)

This project's service has **zero third-party dependencies**, so the Electron main process can `require` it directly as a module without spawning a child process via `child_process` — no zombie processes, no PID management, no port conflicts.

```
Electron 主进程 (desktop/main.js)
   │  require('../server/server').createServer({ baseDir, port: 0, ... })
   ▼
内嵌 HTTP 服务 (127.0.0.1:<系统分配端口>)  ←── BrowserWindow.loadURL()
```

Three key points:

1. **`port: 0`** — The system assigns the port, completely eliminating the `8788/8789` fallback retries; the actual port obtained is then passed to `loadURL`.
2. **`baseDir` injection** — After packaging, the code lives inside the read-only `app.asar`, so `data/backups/logs/config.local.json` must go under `app.getPath('userData')`; otherwise the first write crashes.
3. **Zero frontend changes** — `web/` is loaded via `http://127.0.0.1:<port>`, and the API is all relative paths (`/api/...`), so not a single line needs to change.

### Packaging and Troubleshooting

**Build commands:**

```bash
npm install          # 装 electron / electron-builder（构建期工具）
npm run dist                 # 产出 dist/Projennial-Setup-2.0.1.exe
```

`dependencies` is always empty — the installer contains no `node_modules`, and the service has zero third-party dependencies at runtime.

**Three pitfalls encountered:**

| Symptom | Cause | Fix |
|---|---|---|
| `npm install` finishes but startup reports `Cannot read properties of undefined` | Electron's postinstall did not run; `node_modules/electron/dist` is empty | Run `node node_modules/electron/install.js` manually |
| Build reports `Response code 502` | Transient mirror failure (not a local issue) | Simply rerun `npm run dist` |
| Double-clicking pops up `ReferenceError: ICON_ICO is not defined` (fixed in 1.6.0) | The main process references an undefined identifier — this kind of code **only runs on the real GUI path**, so API tests never hit it | Running `node tests/desktop-main-smoke.js` reproduces it in a no-GUI environment |

**.npmrc is configured with domestic mirrors** (registry + Electron binaries + electron-builder binaries); connecting directly to GitHub is basically unusable in China.

**How to investigate “double-clicking the icon does nothing”:**

The desktop app is a GUI program with no console, so startup exceptions produce no visible output. Therefore all key milestones and exceptions are written to:

```
%APPDATA%\Projennial\logs\desktop.log
```

Troubleshooting order: check this file first, then `server.log` in the same directory. Typical contents and their meanings:

| Where the log stops | Meaning |
|---|---|
| No further output after `模块加载完成` | The single-instance lock is held; an existing instance is running (go look at that instance) |
| No `bootstrap` after `单实例锁已获得` | Electron itself failed to initialize |
| No `主窗口已创建` after `内嵌服务已启动` | **First check whether there is a `启动失败（onFatal）` line**: yes → it is a code error in `createWindow` (the log includes the full stack trace); no → only then is it a graphics environment failure (GPU/display session issue), see below |
| `ready-to-show：启动成功` | The startup path is complete |

> Do not draw conclusions from “where the log stops” alone. There was a case where `onFatal` only showed a dialog without writing to the log, so a `ReferenceError` thrown by `createWindow` was misdiagnosed as “the VM cannot create a window.” Now `onFatal` writes to disk before showing a dialog, so it is guaranteed to be recorded in the log.

**About GPU**: The main process starts with `--disable-gpu-sandbox` by default. Testing found that in environments such as virtual machines, remote desktops, and abnormal graphics drivers, Chromium's GPU process fails to start due to sandbox restrictions, and Electron consequently exits immediately with `FATAL: GPU process isn't usable. Goodbye.` — the symptom is that double-clicking produces no response. Turning off this GPU sandbox layer does not affect rendering performance (the GPU is still used as usual), but makes such failures disappear; the renderer sandbox remains enabled.

Measured parameter matrix:

| Launch parameter | Result |
|---|---|
| Default | ❌ FATAL, fails to start |
| `--disable-gpu` | ❌ Still FATAL (disabling hardware acceleration does not help) |
| `--disable-gpu-sandbox` | ✅ Normal (current default) |
| `--in-process-gpu` | ✅ Normal |

If it still fails to start, use the `PROJENNIAL_DISABLE_GPU=1` environment variable or the `--disable-gpu` parameter to switch completely to software rendering (the legacy `PM_DISABLE_GPU=1` remains compatible).

---

## Git and Privacy

- `.gitignore` already ignores: `logs/`, `backups/`, `config.local.json` (contains the API Key), `*.tmp`, and `data/*.csv` (contains absolute local paths; pushing to a remote is a privacy risk).
- If you confirm the repository is private and want the data under version control as well, comment out the “3b” lines in `.gitignore`.
- Before pushing to Gitee, confirm that the repository is set to **private** and that `config.local.json` has not been committed.

---

## Security Boundaries

- By default, the service **listens only on 127.0.0.1**, so it is inaccessible from the local network.
- `--lan` mode enforces a one-time access passcode, with an HttpOnly Cookie valid for 30 days, preventing others on the same WiFi from snooping.
- The scanner is **read-only** with respect to scanned projects and performs no writes.
- The dispatch channel defaults to `manual` and makes no external calls; `cli` / `api` take effect only when explicitly configured.
- The API Key is stored only in `config.local.json`; it is never written to CSV, never appears in exported backups, and is masked when returned to the frontend.
- If you deploy the service to the public internet, anyone with the link can open the page, so do not enter real private data there.

---

## Tests

```bash
# 品牌口径静态检查 —— Slogan、界面旧名、图标资产、元数据与内嵌副本一致性（无需实例）
npm run test:brand

# DSH 插件契约冒烟 —— 需先 npm run dsh:sync（自带假 ctx + 隔离桌面实例 + 客户端模式 + 模型桥）
npm run test:dsh-plugin

# 接口冒烟 —— 需要一个运行中的实例，参数是它监听的端口
node tests/api-test.js 8787

# 灵感归类纯逻辑 + DSH AI 桥单元测试 —— 不需要运行实例、不消耗模型额度
npm run test:inspiration

# 桌面嵌入契约 —— 自带隔离实例（port:0 + 独立数据目录），可直接跑
node tests/desktop-embed.js

# 桌面主进程冒烟 —— 无需 GUI，可直接跑
node tests/desktop-main-smoke.js

# 前端冒烟 —— 最小 DOM 仿真，无需浏览器，可直接跑（也可 npm run test:web）
# 覆盖：11 视图渲染 / 记忆条目抽屉 / 搜索框焦点保持 / 抽屉派发途中关抽屉 / 并发刷新的过期响应丢弃
node tests/web-smoke.js

# Interface-language unit test — English dictionary, language resolution (defaults to system), settings and translation wiring (no instance needed)
npm run test:i18n

# 记忆盘点冒烟 —— 沙箱 HOME，无需服务；含「扫描前后文件逐字节不变」只读断言
node tests/memory-smoke.js

# 「复制提示词」端到端用例 —— 真 Chromium + 真系统剪贴板（用已有 devDependency Electron，会短暂弹出真实窗口）
npm run test:copy-prompt
```

`api-test.js` has 40 sections in total: health check, startup onboarding, settings read/write, project CRUD, path validation, scan engine, submission search, concurrent deduplication, tasks and prompts, dispatch execution, nightly scheduling, overview dashboard, data export, cleanup, error paths, AI Harness probing, Harness selection, session ID, end-to-end write-back, directory scan import, scan conclusion generation, system directory picker, scanner exclusion rules, scheduler failure reporting, target queue, project analysis, rule sync pure functions, rule sync end-to-end (sandboxed HOME, without touching the real `~/.claude` `~/.codebuddy` `~/.zcode`), memory inventory (read-only overview/scan/details/404/cap), memory library (CRUD/adoption/project view/export), memory distribution (preview/confirm write/drift detection/source cache), suggestion decisions and removal distribution, checkup trends and rule library bridge, inspiration capture (isolated instance + injected fake DSH AI).

> macOS packaging and on-device acceptance: after `npm run dist:mac`, you can run `dist/mac-arm64/Projennial.app` directly;
> on macOS, `node tests/desktop-main-smoke.js` additionally runs title bar / menu bar template images / app menu / Dock activation /
> login item silent startup / mac packaging config assertions. For the full commands and checklist, see [docs/10-Mac客户端.md](docs/10-Mac客户端.md).

> The tests really write CSV files and run git and scans. If there is already an instance in use on this machine, it is best to start a separate instance with “a separate port + a separate data directory” and run against it (`tests/api-test.js` accepts a port), so as not to touch live data.

**“Copy Prompt” end-to-end case (`tests/copy-prompt-e2e.js`, 77 items)**: uses Electron to open a real window, reads the **system clipboard** from the main process via `clipboard.readText()`, and clicks through 5 entry points (task drawer / queue card / queue evaluation modal / architecture analysis / project analysis), asserting each one — no need to press Ctrl+C, the clipboard equals the prompt text, and the toast says “Copied to clipboard”. It also builds, mirroring the real structure of the DSH drawer, a cross-origin, two-level iframe chain “top level → `/pm/?embed=1` wrapper page → embedded service”: with `allow="clipboard-write"`, the Clipboard API succeeds directly; when permission is deliberately withheld, `navigator.clipboard.writeText` is denied by Permissions Policy, yet the `execCommand('copy')` fallback in `copyText()` still writes directly. **You cannot verify the “system clipboard” with headless Chromium** — headless's clipboard is in-process: `writeText` returns success and the toast also shows it as copied, but the system clipboard does not change at all. The test brings its own isolated instance, cleans up the temporary directory when it finishes, and restores the original system clipboard contents; it needs an interactive desktop session (a real window briefly pops up at runtime).

**What kind of problem does `desktop-main-smoke.js` solve?**

`createWindow` / `createTray` / `refreshTrayMenu` and the various menu callbacks **only execute in a real GUI environment** — API tests never reach them, and `node --check` only checks syntax, not undefined variables. There was once a `ReferenceError: ICON_ICO is not defined` that got through all 174 tests at the time and shipped in the installer, only to pop up an error dialog the moment the user double-clicked.

This test injects a fake implementation for `require('electron')`, fully loads `main.js` in pure Node and triggers `bootstrap`, taking window creation, icon resolution, tray menu construction, and every menu item callback through a full pass. Any undefined identifier turns into an `onFatal` → `dialog.showErrorBox`, which the test catches. **For GUI-related code changes, always run it.**

Currently on macOS there are **95 items** (including about 40 macOS-specific assertions; on Windows/Linux those branches are skipped automatically and the count is lower). Besides “callbacks do not throw”, it also pins down these things that easily fail silently:

| Assertion group | What it guards |
|---|---|
| Windows and icons | Icon paths resolve, window parameters are valid |
| Tray and menus | Menu items are complete, labels contain no `undefined`/`NaN` |
| preload / IPC channel | `contextBridge` exposes only the whitelisted API and **does not hand out `ipcRenderer` itself** |
| Packaging whitelist (reads asar) | Listing something in `files` ≠ it actually made it into the package — it opens `app.asar` and checks the listing directly, plus includes an **always-true self-check** |
| Import old data | If backup fails, import must abort and **not change a single byte of the target**; a normal import must leave a “before import” snapshot; an empty directory leaves no empty backup |
| Lifecycle | `before-quit` can wrap up gracefully and actually exit |
| Secondary instance (child process) | When the single-instance lock blocks it, it **does not leave a `.starting` marker** to pollute the next launch |
| macOS desktop shell | Frameless title bar / traffic light reservation, menu bar template images (including @2x), app menu, Dock `activate`, login item silent startup, window rebuild after destruction, `build.mac` packaging config and icon assets |
| Window rebuild | After the window is abnormally destroyed (renderer crash / script calls `window.close()`), bringing it back from the tray/Dock **rebuilds the window** instead of leaving it windowless forever |

> Two details worth noting: **asar uses backslashes on Windows** (`\desktop\preload.js`), so assertions must normalize first, or you write a check that is always false;
> import-related cases use **probe file names** with a `zz_` prefix, because `userData\data` is also used by the embedded service as its table directory,
> so using `projects.csv` as a probe would get rewritten by the service according to its own table schema (that caused a false red in the first version too).

---

## FAQ

**Q: I have a bunch of projects scattered under one big directory. How do I register them quickly?**
A: On the Projects page (or the Overview page / Settings page), click “Scan Directory Import” → click “Browse…” to bring up the system folder chooser (you can also paste a path directly) → “Start Scan”.
The system drills down (2 levels by default) and lists every **git repository** it encounters as a candidate, with unregistered ones checked by default; click “Import Selected”.
If repos are nested deep, bump “Drill-down depth” to 3-4 levels; for non-git project directories, check “Include non-git project directories”
(only directories containing characteristic files such as `package.json` / `go.mod` / `index.html` are recognized). Ones already in the system are marked “Already in system” and skipped automatically.
The whole process is read-only and will not modify the scanned directories.

**Q: No git commits are found?**
A: Confirm the directory is a git repository and has at least one commit. A repository that was just `git init`-ed and has no commits yet yields no branch or log; that is expected.

**Q: It says “Cannot connect to the local service”?**
A: The service is not running. Run `node server/server.js` in the project directory.

**Q: The port is in use?**
A: The CLI version automatically looks for a free port, moving on within the 8787-8791 range; see the startup log for the actual port. The desktop version lets the system assign the port (`port: 0`), so there is no conflict.

**Q: Where is the desktop version's data? Is it the same as the one in the dev directory?**
A: They are not the same. Desktop Windows data lives in `%APPDATA%\Projennial\` (macOS: `~/Library/Application Support/Projennial/`), while the dev directory is `data/` under the project root. Use “Import Old Data…” in the tray menu to migrate from the dev directory.

**Q: Importing old data overwrote my current data — can I undo it?**
A: Yes. Before every import, the target directory is **snapshotted in full** to `%APPDATA%\Projennial\import-backups\<时间戳>\`,
copy the CSVs from there back into `data\` and restart the service to return to the pre-import state. Three points:
① If the backup itself fails, the import **aborts outright** (better to do nothing than make an irreversible overwrite);
② An originally empty target directory produces no backup (there is nothing to overwrite);
③ Backups **are not cleaned up automatically** — delete old timestamp directories yourself once they pile up.

**Q: After I click the window's ×, does nightly scheduling still run?**
A: Yes. × only hides the window to the tray; the process stays alive and the scheduler keeps working. The real exit is “Quit” in the tray menu. If the tray icon fails to create (missing icon, etc.), the app degrades to “closing the window exits the app”.

**Q: Do team members' computers need Node installed?**
A: No. The installer bundles Electron (including the Node runtime); the service itself also has zero third-party dependencies, so the installer contains no `node_modules` at all.

**Q: I want to switch AI providers?**
A: Settings → AI Dispatch, enter an OpenAI-compatible API address + model name + Key (e.g. DeepSeek: `https://api.deepseek.com/v1` / `deepseek-chat`).

---

## Cross-machine Collaboration (MVP)

Once two computers' Projennial instances are paired, they can exchange messages and **handoff packages**, letting the Agents on both sides (DSH / ZCode / CLI) collaborate on
cross-platform tasks such as “edit on Mac → build and verify on Windows → receipt”. The cross-machine link has zero third-party dependencies: a dedicated port +
one-time pairing code + X25519-derived key + HMAC-SHA256 signatures + append-only event log (offline queueing, resend on reconnect, idempotent dedup).

### Capabilities (MVP)

| Capability | Description |
|---|---|
| Pairing | 6-digit one-time code + mutual fingerprint verification; key stored in `peers.json` (0600) |
| Mailbox | 4 event types: note / handoff.request / handoff.result / peer.revoke; offline queueing, automatic resend, idempotent by event id |
| Collaboration view | Web sidebar “Collaboration”: overview/inbox/handoffs/goal board placeholder/settings, unread badge; pair, view handoff prompts, reply with a receipt, copy DSH MCP config |
| Handoff | Structured handoff package (title/description/acceptance criteria/constraints/deliverables); the peer reads and executes it, then replies with a receipt (status + summary + commit + evidence) |
| Agent access | Zero-dependency MCP stdio server (7 `pm_*` tools) + CLI fallback |
| Security | Cross-machine traffic goes only over the Peer port + HMAC; local `/api/peer/*` is loopback-only; keys never enter logs or exports |

### Quick Start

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

> You can also pair, view the inbox, and reply to handoffs directly from “Collaboration” in the Web UI sidebar (M13); the CLI suits headless servers or scripted scenarios.
>
> Both the CLI and MCP discover the local PM via `~/.projectmonitor/instance.json`; if PM is not running, a startup guide is printed.
> **The PM copy embedded in the dsh plugin does not register an instance and does not support cross-machine collaboration** — use the desktop version or a CLI instance.

### Connecting to DSH (official MCP client)

```bash
node server/peer-cli.js mcp-config        # 生成 cordis.patch.yml 片段（含本机真实绝对路径）
```

Append the output to the top-level array of `~/.dsh/profiles/<web|desktop>/cordis.patch.yml` and restart DSH.
The Agent will see 7 tools: `mcp__projectmonitor__pm_peer_status`, `pm_peer_inbox`, `pm_message_get`,
`pm_message_send`、`pm_handoff_create`、`pm_handoff_reply`、`pm_sync_now`。

For full steps, tool parameters, troubleshooting, and security boundaries see **[docs/09-DSH跨机协作接入.md](docs/09-DSH跨机协作接入.md)**;
for the protocol and overall design see [docs/08-跨机协作方案.md](docs/08-跨机协作方案.md).

### Scope Boundaries for This Milestone

- Only “pairing + mailbox + handoff receipts + Agent access” for now; shared goal board, collaboration view UI, automatic dispatch, and TLS come in later milestones.
- The event log lives in `data/peer/` (gitignored) and does not take part in CSV export; do not copy `~/.projectmonitor/` to another machine (nodeId/key conflict).
- Pairing on the LAN means trusting the peer (no TLS). Across the public internet, use an encrypted tunnel such as Tailscale / WireGuard, and do not expose the Peer port directly.
