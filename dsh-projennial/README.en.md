# dsh-projennial · Projennial · 年轮 DSH plugin

**English** | [简体中文](README.md)

Embed **Projennial · 年轮** as a plugin in the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) Web UI.
**Client mode (v2.0.2+)**: it is a **full-interface client of the desktop instance** — it starts no server and keeps no data
directory of its own. It discovers the running Projennial desktop / CLI instance through `~/.projectmonitor/instance.json` and
embeds that instance's complete interface in the dsh sidebar drawer.

> ⚠️ **You must download and run the Projennial client first**: this npm package is only a DSH UI client for the **Projennial desktop client (or a CLI instance)** —
> it ships no server and **cannot work on its own**. Download and install the **Projennial desktop client** for Windows / macOS from the
> [Projennial download page](https://dl.davenger.cloud/projennial/) and start it before installing this plugin (or use a CLI instance instead).
> Without a running client, `/pm/` only shows the "waiting for the Projennial desktop app" fallback page.

> Built in a flash. Kept for years.
> Projennial · 年轮 is a platform for the long-term care of projects written in the AI era. The interface, entry points, and shell pages in the plugin all use the [Brand Book](https://github.com/Haobot/Projennial/blob/main/brand/projennial/BRAND-BOOK.md)'s 年轮 p icon, deep pine green / oat paper / ochre gold palette, and restrained tone.

**DSH plugin page**: the Chinese UI shows **Projennial · 年轮**, the English UI shows **Projennial**; cards, details, and rows use the same 年轮 p icon as `/pm/` (`pm/web/icon.svg`). Title and descriptions come from `meta` in `locale/en.json` / `locale/zh.json`; `package.json`'s `icon` points to that icon.

> **Interface language**: the interface offers Chinese / English (Settings → Interface language; follows the system language by default; stored as `ui_lang` in the desktop instance's `settings.csv`).

## What it does

**This is a full-interface client of the desktop instance**: the plugin starts no embedded server and writes no data directory
of its own. It finds the running **Projennial desktop / CLI instance** through `~/.projectmonitor/instance.json` and embeds
that instance's complete interface in the dsh sidebar drawer. **The desktop instance is the only writer.** Disposing the
plugin only removes the route / closes the model bridge; it never shuts the desktop instance down.

**Browser side (one-click entry + slide-out drawer)** — no URL to remember:

- Adds a **Projennial · 年轮** entry at the **bottom of the sidebar, above the settings button** (年轮 p icon; icon only when
  the sidebar is collapsed to a 56px rail; in the wide sidebar, icon + name + desktop-instance health dot)
- Clicking it slides a **drawer out from the right edge** with the desktop instance's full interface; the drawer is an overlay
- Five icon buttons in the drawer's top bar: feedback (switch to the Feedback view and focus the input) / refresh (rebuild
  the iframe) / open in a new tab / fullscreen / close
- **User feedback**: submit suggestions and see the local feedback inbox in the desktop instance's `data/feedback.csv`
- **Clicking outside the drawer folds it** (conversation area or sidebar); clicks inside the Projennial iframe do not bubble
- A **pull handle** stays on the middle of the right edge after folding; the left edge is draggable and the width is remembered
- A floating drawer auto-hides after ~8s only when the pointer has left AND no text is being typed; the inspiration draft
  persists in localStorage
- The in-drawer UI uses `/pm/?embed=1` and omits the wrapper's top bar
- **Connection status bar (icon + text)**: the drawer top shows a status icon and “Connected to the Projennial desktop client v…” / “The Projennial desktop client is not connected”; the `/pm/` wrapper top bar also shows “已连接桌面客户端 v…”. When disconnected the bar says “Download and open the Projennial desktop client” with a **Download client ↗** link
  (https://dl.davenger.cloud/projennial/), and the fallback page lists the download → open → auto-retry steps plus the latest client version
- **Update notices**: a newer client or plugin shows “Desktop client update: vX (current vY) · Download update ↗” or
  “DSH plugin update: X (current Y) · How to update ↗” (linking to the download page / npm page). A background check runs every 6 hours:
  the plugin version comes from the npm registry (npmmirror fallback), the client version from the download page JSON-LD (GitHub Releases fallback);
  set `PM_DSH_UPDATE_CHECK=0` to disable update checking

**Server side (desktop-instance client + fallbacks)**:

- Every `/pm` request re-reads `~/.projectmonitor/instance.json` (`PM_INSTANCE_FILE` or the plugin's `instanceFile` config
  override) and probes the desktop instance's `/api/health`. A desktop restart on a new port is picked up by the next refresh
- Registers a `/pm` route under the dsh Web UI origin: an iframe wrapper plus a top bar (connection icon + “connected desktop client v…” / update notices / open in new
  tab). The iframe src is the desktop instance URL — the front end runs on its own origin, unchanged
- Both iframe layers declare `allow="clipboard-write"`
- `GET /pm/info` reports live status: `phase` (`ready` / `disconnected` / `unhealthy`) / `healthy` / `version` / `url` /
  `dataDir` (from the desktop `/api/health`) / `instanceFile` / `mode: 'desktop-client'` / `inspirationBridge` /
  `pluginVersion` / `downloadUrl` / `npmUrl` / `updateCheck` (`client` and `plugin` each carry `current` / `latest` / `available`)
- **Never a blank page**: missing/unhealthy instances get a fallback page (reason + client download button and URL + retry + direct URL) that retries every
  2s; once the desktop instance is up, the same `/pm/` page embeds the full UI without restarting dsh
- **No fake remote access**: the desktop instance listens on loopback only. From another machine, `/pm/` says it can only
  be opened on the DSH host instead of showing an iframe that cannot work
- **Inspiration still uses the current DSH model**: the plugin starts a loopback HTTP bridge on `127.0.0.1` (random token;
  descriptor at `~/.projectmonitor/dsh-inspiration-bridge.json`). The desktop instance's `server/lib/dshBridge.js` reads
  it and routes `/api/inspirations` AI classification through `ctx.llm.stream` with `agentDefaultModel.currentSelection()` —
  no API key needed. If the bridge is unavailable it falls back to the desktop's own api / cli / manual setting
- **Run a todo in DSH**: the desktop server has no DSH `workspaceResolver`, so `/api/tasks/:id/dsh-target` returns
  `available:false`; the UI falls back to `/api/tasks/:id/prompt` and the DSH client's `wakeDshTask` locates / creates the
  workspace by `folderPath` and submits. Same effect as the former embedded mode
- Disposal removes the `/pm` route, closes the model bridge, and deletes its descriptor — it does not close the desktop instance

**It does not**: start `createServer`, write `~/.dsh/projennial-data`, register `instance.json`, or provide cross-machine
Peer (that is a desktop / CLI capability). An old embedded data directory stays on disk untouched and is not merged into
the desktop data automatically.

### Current-model bridge for the Inspiration page

- `createInspirationAi(ctx)` in `lib/inspireAi.js` reads `ctx.get('llm')` and `ctx.get('agentDefaultModel').currentSelection()`
  on every request, passing `{ provider, model, reasoningEffort? }` to `llm.stream`. It collects text deltas only and turns
  `finish.kind=error/aborted` or exceptions into `{ ok:false, error }`.
- `index.js` no longer injects these capabilities into an embedded server; it starts a loopback-only HTTP bridge
  (`127.0.0.1:0`): `GET /info` and `POST /generate`, guarded by a random `x-projennial-bridge-token`. The descriptor
  `dsh-inspiration-bridge.json` is written with mode 0600 next to `instance.json` (`PM_DSH_BRIDGE_FILE` overrides it for tests).
- The desktop `server/lib/dshBridge.js` reads that descriptor on each inspiration request and wires `info()` / `generate()`
  to the DSH default model; when unavailable it falls back to the desktop's api / cli / manual setting.
- Classification calls pass **no tools** and create no session; they only hand the project id/name/goal list and the user's
  text to the model and require JSON back.
- Changes to `index.js` / `lib/inspireAi.js` need a **DSH restart**; model switching does not (read live).

### Troubleshooting

| Symptom | First check |
|---|---|
| `/pm/` says "waiting for the Projennial desktop app" | Start the desktop app; confirm `~/.projectmonitor/instance.json` exists; `/pm/info` gives `phase` / `error`. The page retries every 2s |
| `/pm/` says "desktop instance not responding" | The instance file may be stale: restart the desktop app; check `/pm/info`'s `url` and `curl <url>/api/health` |
| The desktop restarted on a new port | Refresh: every `/pm` request re-reads `instance.json`; `/pm/info` shows the current `url` |
| `/pm/` from a phone / another machine says it must be opened on the host | Expected: the desktop instance only listens on `127.0.0.1` and has no access token |
| No Projennial entry in the sidebar | Client bundle did not load: check `/plugins/dsh-projennial/client.js` and the dsh startup log for `did not activate` |
| The drawer opens blank | Use "open in new tab" and check `/pm/`; `/pm/info`'s `phase` / `error` explain why |
| Changed plugin code, nothing happened | Host `index.js` loads at DSH startup: restart dsh. **The UI now comes from the desktop instance**: rebuild it (`npm run dist:mac`) after `server/` / `web/` changes |
| Inspiration says "unconfigured" | Without a DSH model bridge the desktop setting applies; configure api / cli in the desktop Settings, or make sure DSH runs with a default model |
| `/api/tasks/:id/dsh-target` returns `available:false` | Expected in client mode: the UI falls back to `/prompt` + DSH `wakeDshTask`. Rebuild the desktop app to include that front-end change |

## Installation

> ⚠️ **Installing the npm plugin alone is not enough.** It is only the UI client of the Projennial desktop client — you **must download and run
> the Projennial desktop client first** (Windows / macOS) or a CLI instance of the same release. Without a running client, `/pm/` only shows
> the "waiting for the Projennial desktop app" fallback page.

### Step 0: download and start the Projennial client (required)

1. Open the [Projennial download page](https://dl.davenger.cloud/projennial/) (mirror: [GitHub Releases](https://github.com/Haobot/Projennial/releases/latest))
   and install the **Projennial desktop client** for your system; a CLI instance (`node server/server.js`) also works.
2. Start the client and confirm `~/.projectmonitor/instance.json` exists (`C:\Users\<you>\.projectmonitor\instance.json` on Windows).
3. Keep the client running, then install the DSH plugin below.

Prerequisites: DSH Desktop or DSH CLI (requires `engines.dsh: ^0.4.0-rc.1`, i.e. 0.4.0-rc.1 or newer), a working pnpm, **and a running Projennial desktop app (or CLI instance)** — client mode only attaches to it and never writes its own data. Verified on DSH **0.4.0-rc.1** (Desktop, `desktop` profile).

### Install from npm (recommended)

```bash
# Install into the profile you are running (desktop on Desktop, web for the Web CLI)
dsh plugin --profile web add dsh-projennial@2.0.4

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
# 1. Refresh the plugin bundle's ancillary copy (icon / vendor consistency tests; rerun after server/, web/, config.default.json changes)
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

Smoke test (no need to install dsh: vendor consistency, desktop-instance discovery, /pm and /pm/info, current DSH model bridge, dispose, fallback pages,
dynamic port, remote access, render escaping, config schema, client-side static contract (including iframe clipboard-write delegation)):

```bash
node tests/dsh-plugin-smoke.js
```

## Configuration

Client mode only needs an optional `instanceFile` (empty = `PM_INSTANCE_FILE` → `~/.projectmonitor/instance.json`):

```yaml
# ~/.dsh/profiles/desktop/cordis.patch.yml
- id: projennial
  config:
    instanceFile: '/Users/you/.projectmonitor/instance.json'
```

| Field | Type | Default | Description |
|---|---|---|---|
| `instanceFile` | string | `''` | Desktop instance discovery file; empty falls back to `PM_INSTANCE_FILE` / `~/.projectmonitor/instance.json` |

> **Legacy configuration**: the former embedded-mode `dataDir` / `port` fields are still accepted but **have no effect**
> (a warning is logged; an old profile will not fail config validation and take dsh down). The old embedded data
> directory (`~/.dsh/projennial-data` or the older `~/.dsh/projectmonitor-data`) is left on disk — not deleted and not
> merged into desktop data. Use the desktop app's Export / Import to move data.

Changing the patch **requires a dsh restart** (config is read at plugin startup).

> ⚠️ **Unknown config keys still make dsh refuse to start** and print every reason and field path (e.g. `datDir`).
> Typo'd keys are deliberately not ignored — a silently ignored setting is the hardest kind of bug.

### Data directory

Client mode has **no data directory of its own**: `/pm/info`'s `dataDir` / `baseDir` come straight from the desktop instance's
`/api/health` (`dataDirSource` is "桌面实例"). **The desktop instance is the only writer** — do not start a second writer.

### Where does this config appear in dsh?

- **Plugin list tab**: shows only the loader entry (id / module / enabled / Cordis state); it neither shows nor edits config values.
- **Plugin settings tab**: requires a Host settings namespace and a bespoke React client bundle; this plugin does not implement that.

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
index.js            Plugin entry: discovers the desktop instance via instance.json (+ /api/health); registers /pm;
                    starts the 127.0.0.1 DSH model bridge; /pm/info; dispose (route + bridge only)
lib/inspireAi.js    Current DSH default-model classification bridge (llm.stream, text only, no tools)
lib/client.js       DSH browser side: sidebar entry, drawer, DSH task bridge (unchanged)
lib/dshWorkspace.js Legacy embedded-mode workspaceResolver (unused in this version)
pm/                 Ancillary generated copy (icon source / vendor consistency test / legacy); not loaded in client mode
cordis.patch.yml    Bundle declaration (registers the plugin in the profile plugin tree)
```

Same principle as the desktop shell: the front end runs on its own origin and the iframe stays source-unchanged. The
difference is that the iframe now points directly at the desktop instance URL (discovered via `instance.json`) instead
of a port created by `createServer` inside the plugin process. `/pm/info` keeps the same main fields as before
(`phase` / `healthy` / `url` / `version` / `dataDir`); new: `mode` / `instanceFile` / `inspirationBridge`.

## Uninstall

```bash
dsh plugin --profile web remove dsh-projennial
```

If you used the old package name `dsh-plugin-projennial` or the older `dsh-plugin-projectmonitor`, uninstall it under that old name first and then add the new directory as described under “Installation” above. After uninstalling, the /pm route and model bridge are closed; the desktop instance keeps running.

## License

GPL-3.0-only — see [LICENSE](https://github.com/Haobot/Projennial/blob/main/dsh-projennial/LICENSE) and [THIRD-PARTY-NOTICES.md](https://github.com/Haobot/Projennial/blob/main/dsh-projennial/THIRD-PARTY-NOTICES.md).
