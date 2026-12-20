# dsh-projennial · Projennial · 年轮 DSH plugin

**English** | [简体中文](README.md)

Embed **Projennial · 年轮** as a plugin in the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) Web UI.

> Built in a flash. Kept for years.
> Projennial · 年轮 is a platform for the long-term care of projects written in the AI era. The interface, entry points, and shell pages in the plugin all use the [Brand Book](https://github.com/Haobot/Projennial/blob/main/brand/projennial/BRAND-BOOK.md)'s 年轮 p icon, deep pine green / oat paper / ochre gold palette, and restrained tone.

> **Interface language**: the embedded interface offers Chinese / English (Settings → Interface language; follows the system language by default; saved as `ui_lang` in `settings.csv`).

## What it does

**Browser side (one-click entry + slide-out drawer)** — no need to remember a URL or type in the address bar:

- Adds a **Projennial · 年轮** entry at the **bottom of the sidebar, above the settings button** (年轮 p icon; when the sidebar is collapsed to a 56px rail only the icon is shown;
  in the wide sidebar it shows the icon + “Projennial · 年轮” + an embedded-service health dot)
- Clicking it slides a **drawer out from the right edge**, containing the full interface; the drawer is an overlay and does not squeeze the conversation area
- The drawer's top bar has **five icon buttons** (taking up no text width): send feedback (switch the embedded page to the Feedback view and focus the input) / refresh (rebuild the iframe) / open in a new tab / fullscreen (click again to restore) / close.
- **User feedback**: the Feedback view accepts suggestions and shows the local feedback inbox (source + submission time + content) stored in `data/feedback.csv`; anonymous, no sign-in, and explicit inline + toast errors on failure.
  Hover shows a Chinese tooltip; the `aria-label` is kept, so screen readers can recognize them
- **Clicking anywhere outside the drawer collapses it automatically** (both the conversation area on the left and the sidebar count); operating inside the 年轮 interface **will not** close it by accident —
  clicks in the iframe do not bubble to the outer document
- After collapsing, a **handle is left at the center of the right edge** (15×66, translucent, brightens on hover); click it to pull the drawer back,
  without having to go back to the sidebar entry in the bottom left
- The left edge can be dragged to resize, and the width is stored in localStorage; when the window narrows, it automatically stays within the visible area
- A floating drawer auto-hides after about 8 seconds of inactivity only when the cursor has truly left and no text has been entered: it stays open while focus or the pointer is inside the page, or while the Inspiration input contains unsubmitted text (including voice transcription); the draft is also saved to localStorage and restored after a reload
- The interface in the drawer uses `/pm/?embed=1`, skipping the wrapper page's top bar (otherwise the drawer would have two bars)

**Server side (embedded service + fallback)**:

- On plugin load, starts the full Projennial service inside the dsh process (`127.0.0.1:<system-assigned port>`, `port:0` never conflicts)
- Registers a `/pm` route on the same origin as the dsh Web UI: an iframe wrapper page + a 30px top bar (status dot / version / “Open in new tab”),
  directly hosting the full Projennial interface (the frontend runs on its own origin, zero changes)
- Both iframe layers (the drawer's `/pm/?embed=1` and the inner one of the `/pm/` wrapper page) declare `allow="clipboard-write"`:
  clicking “Copy prompt” in the cross-origin iframe can also write directly to the system clipboard with the Clipboard API; when the permissions policy denies it, the frontend `copyText()`
  still falls back to a hidden textarea + `execCommand('copy')` (no need to press Ctrl+C)
- `GET /pm/info` returns live status JSON for the plugin and embedded service (`phase` / `healthy` / `version` / `url` / `baseDir`)
- **No blank screen**: `/pm/` probes the embedded service's `/api/health` before every render, and only embeds the iframe when healthy;
  while starting it shows “Starting…” and retries automatically; on failure/no response it shows a fallback page (reason + direct address + retry button)
- **Remote access is handled honestly**: the embedded service listens only on the host loopback address. If you open DSH from another device, `/pm/` explicitly tells you
  “it can only be opened on the computer running DSH”, instead of giving you an iframe that will never connect (the server-side probe succeeds in this case,
  so looking only at the probe result would be misleading)
- Injects the **current DSH default model** into the embedded “Inspiration” page: plain-text classification through `ctx.llm.stream`, reading
  `agentDefaultModel.currentSelection()` in real time; no separate API Key is needed in 年轮, no Agent is started, and no tools are called
- Gracefully shuts down the embedded service and unregisters the route when the plugin is unloaded (dispose)

**Route first, service later**: registration does not depend on the startup result, so even when “the embedded service fails to start” you can still see a page explaining why at `/pm/`,
not dsh's 404 or a blank iframe page. If a request hits `/pm` while the service is still starting, it waits up to 4 seconds before deciding what to render.

### Current-model bridge for the Inspiration page

- In `lib/inspireAi.js`, `createInspirationAi(ctx)` reads `ctx.get('llm')` and
  `ctx.get('agentDefaultModel').currentSelection()` on every request, passing `{ provider, model, reasoningEffort? }` to `llm.stream`.
  It concatenates only the body `text-delta` (ignoring reasoning); `finish.kind=error/aborted` or an exception is turned into `{ ok:false, error }`.
- When `index.js` starts the embedded service, it injects the bridge via `createServer({ inspirationAi })`; inside DSH the server prefers it, and only when running standalone
  (desktop / CLI) does it fall back to the `api` / `cli` channels in PM settings.
- Classification requests **pass no tools** and create no session; only the existing project ids/names/goals and the user's original text are sent to the model, with a request to return JSON.
- After modifying `index.js` / `lib/inspireAi.js` or the `pm/` copy, **restart DSH** to load the new code; switching models itself needs no restart
  (the current selection is read in real time).

### Troubleshooting

| Symptom | Check first |
|---|---|
| `/pm/` shows “Embedded service is not responding” | Click “Open the embedded service directly” on the fallback page to confirm the port is reachable; check the `[projennial]` lines in the dsh log |
| `/pm/` page is fine but styles/scripts 404 | The plugin copy is missing or stale → run `node tools/sync-dsh-plugin.js`, then restart dsh |
| The plugin does not load at all | Run `dsh --profile web --dump-config` and check for `id: projennial`; make sure the profile's link path actually exists (reinstall old packages as described under “Upgrading from an older plugin package” above) |
| Opening `/pm/` from a phone / another computer says “can only be opened on the host machine” | Expected behavior: the embedded service listens only on `127.0.0.1` and **has no access password**. Please open it on the host computer, or use the desktop / LAN edition |
| No Projennial entry at the bottom of the sidebar | The client bundle did not load: first check whether `/plugins/dsh-projennial/client.js` returns 200; then check the dsh startup log for `did not activate`. Since DSH 0.3, `dsh.client.inject` is a client package dependency edge (write real package names), and service injection goes in the client module's exported `inject: ['slots']` |
| The drawer opens but is blank inside | This is an embedded-service problem, not a drawer problem: click “Open in new tab” in the drawer to see whether `/pm/` works, then check using the method in the row above |
| Plugin code changed but nothing changes in dsh | Plugin code is required into memory when dsh starts, so **you must restart dsh**; only the static frontend under `pm/web/` is read from disk on every request and needs no restart. **The “half-new, half-old” test**: grep of the on-disk copy shows new ✅, the static `app.js` is new ✅, but the cap served by `/api/bootstrap` is still old ❌ → that is the Node module cache in the host process: refreshing does not help, and only a ⌘Q restart of DSH takes effect (see `docs/05-经验与教训.md` for the full postmortem) |

## Installation

Prerequisites: DSH Desktop or DSH CLI, and a working pnpm. Verified on DSH **0.3.0-rc.4** (Desktop, `desktop` profile).

### Install from npm (recommended)

```bash
# Install into the profile you are running (desktop on Desktop, web for the Web CLI)
dsh plugin --profile web add dsh-projennial@2.0.1

# Confirm the plugin layer is in the composition (look for id: projennial)
dsh --profile web --dump-config
```

Restart dsh, then open `http://localhost:<port>/pm/` or click **Projennial · 年轮** at the bottom of the sidebar.
Upgrade with `dsh plugin --profile web add dsh-projennial@latest`.

> **Install into the profile you are actually running**: the desktop app uses its own `desktop` profile, a completely separate configuration from the legacy CLI `web` profile.
> Installing into the `web` profile from the desktop app will not show an entry in the sidebar. In the desktop app, **Settings → Plugins → Add plugin → Install a third-party plugin**
> also accepts the npm package name `dsh-projennial`.

### Install from a local directory (for development)

```bash
# 1. Generate/refresh the embedded copy (required after changing server/, web/, or config.default.json)
node tools/sync-dsh-plugin.js

# 2. Install into the profile you are running (a local directory is linked with pnpm; edits reload after a restart)
#    Use web for the Web CLI and desktop for Desktop (or add the local directory from the Plugins page)
dsh plugin --profile web add <absolute path to this directory>

# 3. Verify the plugin tree and installed files
dsh --profile web --dump-config
dir %USERPROFILE%\.dsh\profiles\web\node_modules\dsh-projennial

# 4. Restart dsh web, then open http://localhost:<port>/pm/
dsh web
```

Smoke test (no need to install dsh: vendor consistency, startup, current DSH model bridge, routes, dispose, degradation, a genuinely failing fallback page,
remote access, render escaping, config schema and precedence, client-side static contract (including iframe clipboard-write delegation)):

```bash
node tests/dsh-plugin-smoke.js
```

## Configuration

The plugin declares a Cordis `Config` (Standard Schema v1), **overridden in the profile's `cordis.patch.yml` by loader entry id**:

```yaml
# ~/.dsh/profiles/web/cordis.patch.yml
- id: projennial
  config:
    dataDir: 'D:\projennial-data'   # CSV 数据目录；留空则按下方的优先级回退
    port: 8790               # 内嵌服务端口；0（默认）= 由系统分配
```

| Field | Type | Default | Description |
|---|---|---|---|
| `dataDir` | string | `''` | CSV data directory. Empty = fall back through the levels below |
| `port` | integer 0-65535 | `0` | Embedded service port. `0` = system-assigned (default, never conflicts); pinning a port makes direct access/bookmarking easy, and when it is taken it automatically retries at +1 |

After changing the patch, **restart dsh** (the config is parsed when the plugin starts).

> ⚠️ **A bad config will stop dsh from starting entirely** — it is not silently ignored — when validation fails, dsh refuses to load the plugin tree and prints
> each reason and field path (e.g. `unknown config item datDir (at datDir)`). This is cordis's established policy: rather
> fail to start than run half-alive with a bad config. When you see such an error, fix the key name/value in the patch; don't go digging through plugin code.
>
> Misspelled keys are **deliberately** not let through: a silently ineffective config item is the hardest kind of problem to track down.

### Data directory precedence

`Plugin config dataDir` → `environment variable DSH_PROJENNIAL_DATA_DIR` → `legacy variable DSH_PM_DATA_DIR (compatibility)` → `default %USERPROFILE%\.dsh\projennial-data\`

To see which level is in effect and where it actually lands, look directly at `baseDir` and `dataDirSource` from `GET /pm/info`
(`plugin config` / `environment variable DSH_PROJENNIAL_DATA_DIR` / `environment variable DSH_PM_DATA_DIR (legacy compatibility)` / `default location`) — if the data directory is in the wrong place, you can see at a glance who set it.

On first use of the default directory, if `%USERPROFILE%\.dsh\projennial-data\` is empty, the legacy `%USERPROFILE%\.dsh\projectmonitor-data\` is copied over automatically (the old directory is kept); directories set by a custom `dataDir` or an environment variable are not migrated automatically.

> **Upgrading from an older plugin package**: the current package name is `dsh-projennial`. Both `dsh-plugin-projennial` (after the v2.0 brand upgrade) and the older `dsh-plugin-projectmonitor` are retired; the loader entry id and slot id remain `projennial` (an old `id: projectmonitor` config must become `id: projennial`), while the client bundle id and vendor are now `dsh-projennial`. First remove the old package by its old name from the profile in use, then add this directory again as described under “Installation” above.

This is **independent of** the desktop app's `%APPDATA%\Projennial\` (CSV storage only has an in-process lock; two processes writing the same data at once will lose updates).
To share, explicitly point both at the same directory, but make sure only one instance writes at a time.

### Where does this config appear in dsh?

- **“Plugin list” tab**: only shows the loader entry (id / module name / enabled state / Cordis mount state),
  **does not show or allow editing config values** — that projection is explicitly designed as read-only in DSH.
- **“Plugin configuration” tab**: to appear there, a plugin must register a settings namespace on the Host side **and bring its own
  hand-written React client bundle** (the dsh.client lazy-CJS factory format; the build preset that produces it is not published with npm).
  This plugin does not implement that layer, so it will not appear in that tab.

## How the client side is hooked in (read before changing)

`lib/client.js` is a **hand-written lazy CJS factory**, not a build artifact — the client module system recognizes only
one contract: “at execution time call `window.__ModuleLoader__.load({id, factory})`, and `require` inside the factory”;
React is seeded by the shell. So it **uses no JSX** (that would need a build) and always uses `React.createElement`.

It occupies two official slots, both `kind:'list'`, `replaceRisk:'none'`, i.e. publicly open for third parties to add:

| Slot | Purpose | Registration requirements |
|---|---|---|
| `sidebar.footer.action` | Action slot at the bottom of the sidebar, next to settings → one-click entry | `id` (required), `order`, `label` |
| `shell.overlay` | **Floating layer spanning the entire frame** (above the columns and outside their scroll containers) → drawer | Same as above |

Three things that are easiest to get wrong (group 9 of the smoke test pins down each one):

1. **`package.json` must declare `exports["./client"]`** — otherwise DSH cannot discover this bundle at all
   (the Host scans enabled Loader entries, resolves `exports["./client"]`, and serves it from `/plugins/<package name>/client.js`).
2. **The two `inject` mechanisms are not the same thing (since DSH 0.3).**
   - `dsh.client.inject` in `package.json` is a **client package dependency edge**: list the host packages of the two slots,
     `@deepseek-ai/dsh-client-ui-sidebar` and `@deepseek-ai/dsh-client-ui-layout`, so their modules load first;
   - The actual **Cordis service injection** goes in the client module's exported `inject: ['slots']` (the slot registry service name).
   Writing the service name `'slots'` in `dsh.client.inject` was the old semantics and, although tolerated under 0.3.0-rc.4,
   it is not a valid package name and has been corrected; conversely, writing package names in the module's `inject` leaves it pending forever.
3. **Inside the bundle you may `require` only modules seeded by the shell** (React and `react/jsx-runtime`).
   Require one more and the browser crashes outright; the build has a purity gate, hand-written code does not, so only this test covers it.

**Why the drawer does not use `createPortal(..., document.body)`**: DSH has a dedicated
`shell.overlay` for “its own overlays” (frame-level and naturally click-through until the entry declares `pointer-events` itself).
Using it means neither fighting React's mount point nor getting clipped by a column's scroll container.

## Structure and how it works

```
index.js            插件入口：createRequire 加载 pm/server/server.js（CJS），
                    createServer({ port: 0, ... }) 内嵌启动，注册 /pm 路由
lib/inspireAi.js    当前 DSH 默认模型的灵感归类桥（llm.stream，仅文本，不传 tools）
cordis.patch.yml    bundle 声明（把插件注册进 profile 插件树）
pm/                 生成物：Projennial 的 server/ + web/ + config.default.json 副本
                    （server.js 按 __dirname 定位它们；pm/package.json 标记 {"type":"commonjs"}
                      确保 ESM 插件包内的 require 按 CJS 加载）
```

The same approach as the desktop shell (see “Desktop Shell Architecture” in the main README): baseDir injection + port:0 system assignment + frontend served from its own origin.
The route uses an iframe rather than path reverse proxying, because the Projennial frontend uses root-absolute paths like `fetch('/api/...')`.

## Uninstall

```bash
dsh plugin --profile web remove dsh-projennial
```

If you used the old package name `dsh-plugin-projennial` or the older `dsh-plugin-projectmonitor`, uninstall it under that old name first and then add the new directory as described under “Installation” above. After uninstalling, the embedded service shuts down on dispose and the port is released.

## License

GPL-3.0-only — see [LICENSE](https://github.com/Haobot/Projennial/blob/main/dsh-projennial/LICENSE) and [THIRD-PARTY-NOTICES.md](https://github.com/Haobot/Projennial/blob/main/dsh-projennial/THIRD-PARTY-NOTICES.md).
