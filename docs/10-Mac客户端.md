# 10 · Mac 客户端（macOS 桌面壳）

> 版本：v0.1 · 日期：2026-10-19 · 状态：`feat/mac-client` 分支（待合并 `main`）
> 前置阅读：`README.md`「快速开始 → 桌面应用」、`docs/08-跨机协作方案.md`、`docs/09-DSH跨机协作接入.md`
> 事实来源：本文结论均可在本仓库代码中逐条复核（引用格式 `文件:行号`）。**验证状态**：代码、自动化断言、
> 本机 arm64 打包与真机实跑均已执行，实测结果见 §7.1（未验证项在 §7.2 单列，不得当成已验证）。

---

## 0. 结论与交付物

### 0.1 结论（先看这五条）

1. **同源、不复制代码**：macOS 桌面版与 Windows 版共用同一套零依赖服务（`server/`）和前端（`web/`）。
   macOS 只增加一层薄平台适配：主进程平台分支 + preload 给 `<html>` 加 `.pm-mac` 标记 + `theme.css` 三条规则。
   **业务逻辑、CSV、跨机协作链路零改动**（`desktop/main.js:25-35`、`desktop/preload.js:20-32`、`web/theme.css:875-888`）。
2. **体验与 Windows 对齐**：关窗驻留菜单栏、`⌘Q` 退出、点 Dock 图标唤回、开机自启（登录项）、
   局域网访问、导入旧数据、跨机协作全部可用（`desktop/main.js:297-303,508-517,693-722`）。
3. **差异集中在系统集成**：无边框标题栏（`hiddenInset` 红绿灯）、菜单栏模板图标、macOS 应用菜单、
   系统登录项（无 `args`，靠 `wasOpenedAtLogin` 判断静默启动）、系统通知中心 —— 都是 macOS 平台惯例，不是功能缺失。
4. **构建即用**：`npm run dist:mac` 产出 arm64 的 `dmg` + `zip`；`npm run dist:mac:x64` 产出 Intel 包；
   应用包最低系统版本声明为 11.0（`package.json:20-21,66-92,89`）。
5. **边界明确**：**已做 ad-hoc bundle 签名（2026-12-21 起，见 docs/04 §二十六）、未做 Developer ID 签名与公证、未接入自动更新、DMG 未美化**。本机构建的产物可直接运行
   （本地生成的文件没有 quarantine 标记）；经浏览器/网盘分发时需右键「打开」或移除 quarantine（未公证）。
   正式对外分发前必须补 Developer ID 签名 + 公证（见 §9）。

### 0.2 交付物清单（`feat/mac-client` 新增/修改）

| 文件 | 类型 | 作用 | 证据 |
|---|---|---|---|
| `desktop/main.js` | 修改 | macOS 平台分支：图标、无边框标题栏、应用菜单、Dock 激活、登录项、系统通知、`PM_USER_DATA_DIR` | `desktop/main.js:25-35,112-131,154-208,297-303,465-470` |
| `desktop/preload.js` | 修改 | 仅 macOS 桌面壳给 `<html>` 加 `.pm-mac` 类（不暴露任何新能力） | `desktop/preload.js:20-32` |
| `web/theme.css` | 修改 | `.pm-mac`：侧栏顶部让位 46px + 窗口拖拽区 | `web/theme.css:875-888` |
| `desktop/build/icon.icns` | 新增 | 应用图标（16–1024 全尺寸，`icns` 文件头） | `tools/make-mac-icons.py:113-141` |
| `desktop/build/trayTemplate.png` / `@2x.png` | 新增 | 菜单栏模板图标 16×16 / 32×32（纯 alpha，亮暗自适应） | `tools/make-mac-icons.py:93-110,147-148` |
| `desktop/build/entitlements.mac.plist` | 新增 | 将来正式签名/公证用的 hardened runtime 例外（JIT、库校验、网络） | `desktop/build/entitlements.mac.plist:1-27` |
| `tools/make-mac-icons.py` | 新增 | 按矢量几何重绘图标并生成 `icns` / 模板图（不放大位图） | `tools/make-mac-icons.py:1-16` |
| `package.json` | 修改 | `build.mac`（dmg+zip/arm64、产物名、分类、entitlements、extendInfo）、`extraResources`、三个脚本 | `package.json:20-22,66-92,93-114` |
| `tests/desktop-main-smoke.js` | 修改 | 无 GUI 冒烟新增 macOS 断言（标题栏/模板图标/应用菜单/activate/登录项/打包配置/图标资产） | `tests/desktop-main-smoke.js:337-348,353-360,392-428,533-568,718-745,774-800` |
| `docs/10-Mac客户端.md` | 新增 | 本文 | — |
| `README.md` / `docs/01` / `docs/03` | 修改 | macOS 安装构建小节、无边框标题栏规格、M13.1 里程碑 | 见各文件 |

### 0.3 版本与环境基线

| 项 | 值 | 证据 |
|---|---|---|
| 应用版本 | 1.9.0 | `package.json:4`、`server/server.js:50` |
| 分支 | `feat/mac-client`（= `feat/lan-peer` 跨机协作 MVP + `main` v1.9 规则同步 合并） | 本 worktree |
| Electron | 44.3.0（构建期工具，运行时打包进 app） | `package.json:27` |
| electron-builder | 26.15.3 | `package.json:28` |
| App ID / 产品名 | `com.haobot.projectmonitor` / `Projennial` | `package.json:3,31` |
| 应用分类 | `public.app-category.developer-tools` | `package.json:67` |
| 最低系统声明 | 11.0（`LSMinimumSystemVersion`；实际下限还受 Electron 44 自身支持范围约束） | `package.json:87-91` |
| 默认架构 | arm64（Apple Silicon）；Intel 走单独的 x64 脚本 | `package.json:20-21,68-81` |
| 数据/身份目录 | `~/Library/Application Support/Projennial/` 与 `~/.projectmonitor/` | `desktop/main.js:351`、`server/lib/instance.js:28-31` |

---

## 1. 安装与首次启动

### 1.1 构建产物与安装步骤

macOS 没有安装器向导，产物就是 **dmg 镜像 / zip 压缩包 + 可直接运行的 `.app`**。预期产物（路径与文件名由
`package.json:66-83` 的 `build.mac` 与 `artifactName` 决定）：

| 产物 | 预期路径 | 说明 |
|---|---|---|
| dmg 安装镜像 | `dist/Projennial-1.9.0-arm64.dmg` | 双击挂载后把 app 拖进「应用程序」 |
| zip 压缩包 | `dist/Projennial-1.9.0-arm64.zip` | 解压即得 `.app`，适合内网传输 |
| 应用包（未压缩） | `dist/mac-arm64/Projennial.app` | 构建中间产物，可直接双击运行；`electron-builder --dir` 也会产在这里 |
| Intel 产物 | `dist/Projennial-1.9.0-x64.dmg` / `dist/mac/Projennial.app` | 由 `npm run dist:mac:x64` 产出 |

安装步骤（把 app 放进「应用程序」目录，登录项才会稳定生效，`desktop/main.js:698-700`）：

1. 双击 `Projennial-1.9.0-arm64.dmg` 挂载；
2. 把 **Projennial** 拖到「应用程序」（/Applications）；
3. 在「应用程序」里双击启动；首次启动会自动创建数据目录并拉起内嵌服务；
4. 不需要安装 Node —— 安装包里自带 Electron 运行时。

> 想先快速验证打包结果而不生成 dmg/zip，可只打目录（产物 `dist/mac-arm64/Projennial.app`）：
> `npx electron-builder --mac --dir --arm64`。

### 1.2 ad-hoc 签名 / 未公证：Gatekeeper 会怎么拦

本仓库**不包含 Developer ID 证书和公证流程**（`desktop/build/entitlements.mac.plist:3-9`）：

- **本机构建、本机运行**：不做公证也能直接打开 —— 本地生成的文件没有 `com.apple.quarantine` 标记。
- **经浏览器下载 / 网盘 / 聊天工具传过去**：文件会带 quarantine，首次打开会提示「无法验证开发者」。
  2026-12-21 起用 ad-hoc bundle 签名修复了原先的「已损坏，无法打开」（`code has no resources but signature indicates they must be present`，见 docs/04 §二十六）。两种处理方式：
  1. 在「应用程序」里**右键 → 打开**，确认一次即可（推荐，只影响这一个 app）；
  2. 或移除 quarantine：`xattr -dr com.apple.quarantine /Applications/Projennial.app`。
- **根治方式**：配 Developer ID 签名 + 公证（见 §9），用户侧不再出现上述提示。
- 两个 mac 构建脚本仍带 `CSC_IDENTITY_AUTO_DISCOVERY=false` 关闭自动证书发现，但 `build.mac.identity = "-"`
  **显式启用 electron-builder 的 ad-hoc bundle 签名**；`codesign --verify --deep --strict` 通过
  （`Identifier=com.haobot.projennial`、`Signature=adhoc`、`CodeDirectory flags=adhoc,runtime`）。这不是 Developer ID 签名 / 公证；
  要正式签名时用 `CSC_LINK` / `CSC_KEY_PASSWORD`（或去掉该变量并确保钥匙串里有 Developer ID 证书）。

### 1.3 首次启动会看到什么

| 位置 | 现象 | 依据 |
|---|---|---|
| 窗口 | 无系统标题栏；红绿灯（关闭/最小化/缩放）悬浮在左上角，侧栏顶部自动让出 46px | `desktop/main.js:465-470`、`web/theme.css:875-888` |
| 菜单栏 | 出现 Projennial 模板图标（纯黑图形 + alpha，亮/暗菜单栏自动反色） | `desktop/main.js:112-131` |
| 应用菜单 | `Projennial` / `文件` / `服务` / `编辑` / `视图` / `窗口` | `desktop/main.js:154-208` |
| Dock | 常驻应用图标；点它可从隐藏状态唤回窗口 | `desktop/main.js:297-303,524-541` |
| 数据目录 | 自动创建 `~/Library/Application Support/Projennial/`（见 §3） | `desktop/main.js:351`、`server/server.js:209-218` |

> 开发模式下（`npm run desktop`，即 `electron .`）没有应用包图标，主进程会手动把 `icon-256.png` 设为 Dock 图标；
> 打包后由 `.icns` 提供（`desktop/main.js:360-363`）。

### 1.4 日常操作入口

| 想做什么 | macOS 上的位置 | 依据 |
|---|---|---|
| 打开主界面 | Dock 图标 / 菜单栏图标菜单 / 应用菜单「文件 → 打开主界面」（`⌘⇧O`） | `desktop/main.js:173,297-303` |
| 在浏览器中打开 | 应用菜单 / 菜单栏菜单 →「在浏览器中打开」 | `desktop/main.js:174,590` |
| 关闭窗口但继续后台跑 | 点红绿灯「关闭」——窗口隐藏，进程与夜间调度不退出 | `desktop/main.js:508-517,917-922` |
| 真正退出 | `⌘Q`，或应用菜单「Projennial → 退出 Projennial」 | `desktop/main.js:167` |
| 开机自启 | 应用菜单 / 菜单栏菜单「服务 → 开机自动启动」 | `desktop/main.js:193-198,693-722` |
| 局域网访问 / 跨机协作 | 应用菜单 / 菜单栏菜单「服务 → 局域网访问」 | `desktop/main.js:187-192` |
| 导入旧数据 / 打开数据目录 / 重启服务 | 应用菜单「文件」 | `desktop/main.js:171-182` |
| 关于面板 | 应用菜单「Projennial → 关于 Projennial」 | `desktop/main.js:133-151,161` |

### 1.5 开机自启与登录项静默启动（macOS 与 Windows 的关键差异）

- macOS 13+ 走**系统登录项（SMAppService）**：`app.setLoginItemSettings({ openAtLogin })` **不带 `path` / `args`**
  （Windows 分支才带 `--hidden` 参数，`desktop/main.js:693-722`）。
- 因此「静默启动」只能靠系统标志判断：`bootstrap` 里读 `app.getLoginItemSettings().wasOpenedAtLogin`，
  为 true 时置 `startHidden = true` —— 只起服务与菜单栏图标，**不显示窗口、不抢焦点**（`desktop/main.js:337-345,376-383`）。
- 之后用户点 Dock 图标，`activate` 会把窗口唤回；启动期（`bootComplete=false`）的 `activate` 会被忽略，
  避免登录项启动的窗口被系统顶出来（`desktop/main.js:71-72,297-303,375`）。
- **必须把 app 放进「应用程序」目录**，登录项才会稳定生效（`desktop/main.js:698-700` 的代码注释）。

### 1.6 macOS 15+「本地网络」权限

跨机协作 / 局域网访问会监听局域网端口。macOS 15 及以上首次监听会弹**「本地网络」权限**提示，
允许后手机/对端才能访问（`docs/09-DSH跨机协作接入.md:47-48`、`docs/08-跨机协作方案.md:598`）。

- 允许位置：**系统设置 → 隐私与安全性 → 本地网络**（勾选 Projennial / Electron）。
- 拒绝的后果：局域网/跨机链路连不通，本机回环界面不受影响。
- 该权限只影响「监听局域网」，与自动更新、文件访问无关。

---

## 2. 与 Windows 版行为对照

同一份代码、同一套服务，差异只在「桌面壳如何接系统」：

| 维度 | Windows 版 | macOS 版 | 依据 |
|---|---|---|---|
| 安装包 | NSIS 安装向导，`Projennial-Setup-1.9.0.exe` | dmg / zip，拖进「应用程序」，无向导 | `package.json:54-65,66-81` |
| 标题栏 | 标准标题栏，菜单栏自动隐藏（`autoHideMenuBar:true`） | `hiddenInset` 无边框标题栏，红绿灯悬浮；无自动隐藏概念 | `desktop/main.js:456,468-472` |
| 常驻位置 | 系统托盘（任务栏右下角） | 菜单栏（顶部）；模板图随亮/暗自动反色 | `desktop/main.js:112-131,565-582` |
| 托盘/菜单栏唤回 | **双击**托盘图标唤回窗口 | 菜单栏图标**单击即弹菜单**（无双击语义）；Dock 图标也可唤回 | `desktop/main.js:297-303,576-580` |
| 应用菜单 | 不设置（继续用托盘右键菜单） | 必须设置：`Projennial/文件/服务/编辑/视图/窗口` | `desktop/main.js:154-208,372-374` |
| 关窗行为 | 收进托盘，进程不退出（托盘不可用时退化为退出） | 收进菜单栏 + 留在 Dock，进程不退出（同上） | `desktop/main.js:508-517,917-922` |
| 退出 | 托盘菜单「退出」 | `⌘Q` / 应用菜单「退出 Projennial」 | `desktop/main.js:167,624-628` |
| 首次收进提示 | 托盘气泡 `displayBalloon` | 系统通知中心 `Notification`（每进程一次） | `desktop/main.js:543-563` |
| 开机自启 | 注册表 Run 项 + `--hidden` 参数 | 系统登录项，无参数；靠 `wasOpenedAtLogin` 静默 | `desktop/main.js:337-345,693-722` |
| 局域网首次放行 | Windows 防火墙弹窗（专用/家庭网络） | macOS 15+「本地网络」权限 | `docs/09:47-48`、`docs/08:598` |
| 图标 | `icon.ico` / `tray.ico`（多尺寸） | `icon.icns` / `trayTemplate.png`+`@2x`（模板图） | `desktop/main.js:34-35`、`tools/make-mac-icons.py:9-15` |
| 签名 | 安装包未签名（SmartScreen 可能提示） | 无 Developer ID、未公证（Gatekeeper 提示） | `desktop/build/entitlements.mac.plist:3-9` |
| 数据目录 | `%APPDATA%\Projennial\` | `~/Library/Application Support/Projennial/` | `README.md:47-59`、`desktop/main.js:351` |
| 构建命令 | `npm run dist` / `npm run dist:win` | `npm run dist:mac` / `npm run dist:mac:x64` | `package.json:18-22` |

---

## 3. 数据与文件位置

### 3.1 桌面版数据目录（macOS）

Electron 的 `userData` 默认是「`~/Library/Application Support` + 应用名」；本应用 `productName=Projennial`
（`package.json:3`），主进程把它作为服务 `baseDir` 注入（`desktop/main.js:351-353,392-402`）：

```
~/Library/Application Support/Projennial/
├── data/                    CSV 业务数据（projects/tasks/... + data/rules/ + data/peer/<peerId>/ 事件日志）
├── backups/                 CSV 自动备份（每表最多 50 份，30 分钟节流）
├── import-backups/          「导入旧数据」前的整目录快照（按时间戳分目录，不自动清理）
├── logs/
│   ├── desktop.log          桌面壳日志：启动链路、渲染模式、导入结果、异常堆栈
│   └── server.log           服务日志
├── config.local.json        API Key、局域网口令等本机密钥
├── window-state.json        窗口尺寸 / 位置 / 是否最大化
└── .starting                启动未完成标记（用于下次自动降级软件渲染；正常启动后删除）
```

| 文件/目录 | 作用 | 依据 |
|---|---|---|
| `data/` `backups/` `logs/` | 由 `baseDir` 派生，启动时自动创建 | `server/server.js:209-218` |
| `logs/server.log` | 服务日志 | `server/server.js:227-233` |
| `config.local.json` | 本机密钥与覆盖配置 | `server/server.js:213-215` |
| `logs/desktop.log` | 主进程诊断日志（GUI 无控制台，启动异常只能靠它） | `desktop/main.js:81-88` |
| `window-state.json` | 窗口状态记忆 | `desktop/main.js:308-334` |
| `.starting` | 启动崩溃/未完成标记，触发软件渲染兜底 | `desktop/main.js:234-259` |
| `import-backups/<时间戳>/` | 导入旧数据前的整目录快照 | `desktop/main.js:747-756` |
| `data/peer/<peerId>/` | 跨机事件 JSONL（append-only，已 gitignore） | `server/lib/peer/paths.js:253-263`、`server/lib/peer/link.js:323` |

### 3.2 跨机协作身份与实例发现（`~/.projectmonitor/`）

跨机身份**刻意放在数据目录之外**，与 baseDir 无关（发现方不可能知道对方的 baseDir）：

| 文件 | 内容与权限 | 谁写 | 依据 |
|---|---|---|---|
| `~/.projectmonitor/identity.json` | 本机身份：`nodeId=nd_<16hex>`、名称、平台；首次启动自动生成 | 桌面版 / CLI | `server/lib/peer/paths.js:36-46` |
| `~/.projectmonitor/peers.json` | 已配对关系、PSK、指纹、地址；原子写 + 权限 0600 | 桌面版 / CLI | `server/lib/peer/paths.js:30,48-52` |
| `~/.projectmonitor/instance.json` | 实例发现文件 `{pid, port, url, startedAt}`，供 MCP/CLI 找本机 PM | **仅数据写者**（桌面版 / CLI）；dsh 内嵌副本不写 | `server/lib/instance.js:28-31`、`desktop/main.js:399-401`、`server/server.js:565-579` |

> ⚠️ 不要把 `~/.projectmonitor/` 拷到另一台机器（nodeId/密钥会冲突）；`.starting` 与 `window-state.json`
> 只是本机状态，丢了不影响数据。

### 3.3 三类实例的数据互相隔离

| 形态 | macOS 数据目录 | 是否写 `instance.json` | 依据 |
|---|---|---|---|
| 桌面版（本 app） | `~/Library/Application Support/Projennial/` | 是（`registerInstance:true`） | `desktop/main.js:392-402`、`server/server.js:565-579` |
| CLI（`node server/server.js`） | 仓库内 `data/` | 是 | `server/server.js:626` |
| dsh 插件内嵌副本 | `~/.dsh/projectmonitor-data/` | **否**（避免同机双写） | `README.md:133-134`、`docs/09:40-43` |

主进程支持 `PM_USER_DATA_DIR` 环境变量显式指定 userData（必须早于任何 `app.getPath('userData')` 调用，
模块加载期就生效），用于验收/多开时不污染真实数据（`desktop/main.js:37-44`）。

### 3.4 备份、卸载与清理

- **卸载**：把 `/Applications/Projennial.app` 拖到废纸篓即可；**数据目录不会自动删除**（与 Windows 的
  NSIS `deleteAppDataOnUninstall:false` 行为一致，`package.json:123`）。
- **升级**：覆盖「应用程序」里的旧 app 即可；数据目录独立于 app 包，不受影响。
- **清理**（破坏性操作，先备份 `data/`）：
  ```bash
  rm -rf ~/Library/Application\ Support/Projennial
  rm -rf ~/.projectmonitor        # 身份/配对文件；删除后跨机关系需重新配对
  ```

---

## 4. Mac 专属实现要点（file:line）

### 4.1 主进程平台分支总览

| 位置 | 做了什么 | 关键行 |
|---|---|---|
| `desktop/main.js:25-35` | `IS_MAC` 常量；应用图标 `icon-256.png`、菜单栏图标 `trayTemplate.png`（Windows 用 `.ico`） | 25-35 |
| `desktop/main.js:37-44` | `PM_USER_DATA_DIR` 测试隔离（先于所有 userData 读取） | 37-44 |
| `desktop/main.js:51-60` | `resolveIcon`：优先 `process.resourcesPath`（asar 内的图片原生层读不稳） | 51-60 |
| `desktop/main.js:112-131` | 载入菜单栏模板图 + `setTemplateImage(true)` + 手动补 `@2x` 表示 | 112-131 |
| `desktop/main.js:154-208` | macOS 应用菜单（每次重建，端口/局域网/自启状态会变） | 154-208 |
| `desktop/main.js:297-303` | `app.on('activate')`：Dock / Finder 激活唤回窗口（等 `bootComplete`） | 297-303 |
| `desktop/main.js:337-345` | 从登录项启动 → `startHidden = true` | 337-345 |
| `desktop/main.js:361-363` | 开发模式补 Dock 图标（打包后由 `.icns` 提供） | 361-363 |
| `desktop/main.js:465-470` | `titleBarStyle:'hiddenInset'` + `trafficLightPosition:{x:18,y:22}` | 465-470 |
| `desktop/main.js:524-541` | 唤回窗口：`show()+focus()`，macOS 再 `app.focus({steal:true})` | 524-541 |
| `desktop/main.js:543-563` | 收进菜单栏首次提示：macOS 走 `Notification`，Windows 走 `displayBalloon` | 543-563 |
| `desktop/main.js:576-580` | macOS 菜单栏无双击语义：`setContextMenu` 后单击即弹菜单 | 576-580 |
| `desktop/main.js:693-722` | 开机自启：macOS 走系统登录项（无 `path`/`args`） | 693-722 |
| `desktop/preload.js:20-32` | macOS 桌面壳给 `<html>` 加 `.pm-mac`（不暴露能力） | 20-32 |
| `web/theme.css:875-888` | `.pm-mac .sidebar` 让位 46px + 拖拽区；导航项/胶囊恢复可点 | 875-888 |

### 4.2 无边框标题栏（`hiddenInset`）

窗口参数在 Windows/macOS 分叉：macOS 用 `titleBarStyle:'hiddenInset'`，红绿灯位置 `{x:18,y:22}`；
同时 `autoHideMenuBar` 只在非 macOS 开启（macOS 菜单栏是系统级，不存在“自动隐藏菜单栏”概念）
（`desktop/main.js:456,468-472`）。窗口最小尺寸 960×640，**始终是桌面布局**，不需要移动端补丁
（`desktop/main.js:450-451`、`web/theme.css:890-891`）。

页面侧靠 `.pm-mac` 类适配：侧栏顶部 `padding-top:46px` 给红绿灯让位，侧栏空白处 `-webkit-app-region: drag`
作为窗口拖拽区，导航项/状态胶囊显式 `no-drag` 保证仍可点击（`web/theme.css:875-888`）。
样式细节与验收标准见 `docs/01-界面设计方案.md` §九。

### 4.3 菜单栏托盘图标（模板图）

- 文件名约定：`trayTemplate.png`（16×16）+ `trayTemplate@2x.png`（32×32），由 `tools/make-mac-icons.py`
  以纯 alpha 生成；系统按亮/暗菜单栏自动反色（`tools/make-mac-icons.py:93-110,147-148`）。
- 运行时：`loadTrayIcon()` 读模板图 → `setTemplateImage(true)` → 手动 `addRepresentation({scaleFactor:2})`
  补 @2x（原生层不会自动跨 asar 找高清图，Retina 下会糊）（`desktop/main.js:106-131`）。
- 打包：两张模板图通过 `extraResources` 复制到 `Contents/Resources/`，`resolveIcon` 优先从
  `process.resourcesPath` 读取（`package.json:106-113`、`desktop/main.js:46-60`）。
- 若托盘创建失败（图标缺失等），程序**降级为「关窗即退出」**，不会假装常驻（`desktop/main.js:565-582,917-922`）。

### 4.4 macOS 应用菜单

macOS 没有「系统托盘菜单」这一说，菜单栏属于应用本身；不设置应用菜单时用户只剩 Electron 默认项，
找不到「打开主界面 / 导入旧数据 / 重启服务」（`desktop/main.js:154-208`）。当前结构：

| 菜单 | 内容 |
|---|---|
| Projennial | 关于 Projennial / 隐藏 / 隐藏其他 / 全部显示 / 退出（`role:quit`，`⌘Q`） |
| 文件 | 打开主界面（`⌘⇧O`）、在浏览器中打开、导入旧数据…、打开数据目录、打开日志文件、打开导入备份目录、重启服务 |
| 服务 | 局域网访问（checkbox）、开机自动启动（checkbox） |
| 编辑 / 视图 / 窗口 | 系统标准 `role`（`editMenu` / `viewMenu` / `windowMenu`） |

菜单每次都会重建（服务端口、局域网开关、开机自启状态会变；Menu 重建成本极低），
构建失败只写日志不打断主流程（`desktop/main.js:154-208`）。

### 4.5 关窗驻留 / Dock 唤醒 / 系统通知

- **关窗 = 隐藏窗口**：`close` 事件在 `quitting=false` 且有托盘时 `preventDefault()` 并 `hide()`，进程与夜间调度继续
  （`desktop/main.js:508-517`）；`window-all-closed` 不退出（`desktop/main.js:917-922`）。
- **Dock 唤醒**：`app.on('activate')` → `revealWindow()`（restore/show/focus + `app.focus({steal:true})`）
  （`desktop/main.js:297-303,524-541`）。
- **首次收进菜单栏提示**：每进程只提示一次；macOS 走系统通知中心（`silent:true`），用户可在系统设置里关掉
  （`desktop/main.js:543-563`）。
- **退出收尾**：`before-quit` 拦下退出，等 `serverInst.close()`（CSV 落盘、调度器停止、日志流关闭）后再真正退出
  （`desktop/main.js:925-936`）；启动期异常先写 `desktop.log` 再弹错误框（`desktop/main.js:938-946`）。

### 4.6 登录项静默启动

| 要点 | 实现 | 依据 |
|---|---|---|
| 打开/关闭 | `服务 → 开机自动启动` 勾选；macOS 调 `app.setLoginItemSettings({openAtLogin})`（无 args） | `desktop/main.js:193-198,693-722` |
| 静默判断 | `getLoginItemSettings().wasOpenedAtLogin` → `startHidden=true` | `desktop/main.js:337-345` |
| 静默表现 | 服务、托盘、应用菜单照常创建；窗口保持隐藏、不抢焦点 | `desktop/main.js:365-383` |
| 后续唤回 | 点 Dock 图标 / 应用菜单「打开主界面」 | `desktop/main.js:297-303,524-541` |
| 稳定性前提 | app 需放在 `/Applications`（或用户应用目录） | `desktop/main.js:698-700` |
| 回归测试 | 冒烟测试用子进程模拟 `PM_SMOKE_LOGIN_ITEM=1` 全流程 | `tests/desktop-main-smoke.js:774-800,806-842` |

### 4.7 图标资产与生成脚本

- 设计源 = `web/icon.svg` / `tools/make-brand-icons.py` 的年轮 p（深松绿圆角底 + 象牙白外环与树干 + 苔绿中环 + 赭金内环 + 象牙白种子），与 Web / PWA / Windows `.ico` 同源；脚本**按矢量几何在目标分辨率下重绘**，每个尺寸 4×（或 2×）超采样后 LANCZOS 缩回，不从 512 位图放大（`tools/make-mac-icons.py`）。
- 菜单栏模板图：16×16 用外环 + 种子简化版，32×32 用三环完整年轮 p；纯黑 RGB + alpha，四角透明（`tools/make-mac-icons.py`）。
- 依赖：`Pillow`；生成 `icns` 那一步用 macOS 自带 `iconutil`（`tools/make-mac-icons.py`）。
- 命令：`npm run icons:mac`（= `python3 tools/make-mac-icons.py`，`package.json:22`）；产物已入库
  （`icon.icns`、`trayTemplate.png`、`trayTemplate@2x.png`），日常构建无需重跑。
- 自检：`tests/brand-check.js` 会把 `icon.icns` 的 512px 切片与 `web/icon-512.png` 逐像素比对、检查 1024px 切片与模板图纯黑 alpha；冒烟测试仍校验 `icns` 文件头与两张模板图尺寸（`tests/desktop-main-smoke.js:545-566`）。

### 4.8 打包配置（`build.mac` / `extraResources` / entitlements）

| 配置 | 值 | 依据 |
|---|---|---|
| 目标 | `dmg` + `zip`，架构 `arm64`（x64 由脚本显式指定） | `package.json:68-81` |
| 图标 | `desktop/build/icon.icns` | `package.json:82` |
| 产物名 | `Projennial-${version}-${arch}.${ext}`（Windows 是 `Projennial-Setup-${version}.${ext}`） | `package.json:83,64` |
| 深色模式 | `darkModeSupport:true` | `package.json:84` |
| 签名 entitlements | `desktop/build/entitlements.mac.plist`（含 `entitlementsInherit`，供将来 hardened runtime 使用） | `package.json:85-86` |
| Bundle 信息 | `LSMinimumSystemVersion=11.0`、`NSHighResolutionCapable`、版权 | `package.json:87-91` |
| 图标外置 | `extraResources` 把 `trayTemplate*.png` / `icon-256.png` 等复制到 `Contents/Resources/` | `package.json:93-114` |
| asar | 开启；`files` 白名单只含 `server/`、`web/`、`desktop/main.js`、`desktop/preload.js`、`config.default.json` | `package.json:38-53,126` |

entitlements 当前包含：`allow-jit`（V8 需要）、`allow-unsigned-executable-memory`、
`disable-library-validation`（Electron Framework 无相同 Team ID）、`network.server` / `network.client`
（跨机监听预留）（`desktop/build/entitlements.mac.plist:12-25`）。

### 4.9 测试隔离：`PM_USER_DATA_DIR`

主进程在模块加载期读取 `PM_USER_DATA_DIR` 并 `app.setPath('userData', ...)`，因此数据目录、日志、窗口状态
全部落到指定目录；用于：① 真机 GUI 验收不污染日常数据；② 同时跑两个独立数据目录
（`desktop/main.js:37-44`）。

```bash
# 用隔离数据目录启动已打包的 app（验收/演示专用）
PM_USER_DATA_DIR=/tmp/pm-mac-smoke \
  /Applications/Projennial.app/Contents/MacOS/Projennial
```

> 冒烟测试自身走的是假 Electron 的 `getPath` 注入，并把 `PM_HOME` / `PM_INSTANCE_FILE` 指向临时目录，
> **不碰真实 `~/Library/Application Support` 与 `~/.projectmonitor`**（`tests/desktop-main-smoke.js:52-69`）。

### 4.10 前端适配（preload + theme.css）

- `desktop/preload.js` 只做一件事：macOS 下给 `<html>` 加 `pm-mac` 类（`DOMContentLoaded` 前后都覆盖），
  **不暴露 `ipcRenderer`，不新增任何 IPC 通道**（`desktop/preload.js:20-32`）。
- `web/theme.css` 三条规则：`.pm-mac .sidebar` 顶部让位 46px + 拖拽；`.nav-item/.pill` 恢复可点；
  `.sidebar .brand` 保持拖拽（`web/theme.css:875-888`）。
- 浏览器访问、Windows/Linux 桌面版拿不到 `pm-mac` 类，样式完全不变。

---

## 5. 构建与验证命令

### 5.1 环境要求

| 项 | 要求 | 说明 |
|---|---|---|
| 系统 | macOS（签名/打包/图标生成都依赖 macOS 工具链） | `iconutil` 仅 macOS 自带 |
| Node | 构建期 Node 18+（本仓库开发环境见 §7.1） | 服务零第三方依赖 |
| 构建工具 | `npm install`（electron 44.3.0 / electron-builder 26.15.3） | `package.json:26-29` |
| 图标脚本（可选） | Python 3 + `Pillow` | `tools/make-mac-icons.py` |
| 镜像 | `.npmrc` 已配置 npm / Electron / electron-builder 二进制国内镜像 | `README.md:324` |

### 5.2 构建命令

```bash
cd <仓库根目录>
npm install              # 只装构建期工具（运行时零依赖）

# 可选：重新生成 icns / 菜单栏模板图（产物已入库，修改图标设计时才需要）
npm run icons:mac

# 默认：Apple Silicon（arm64）→ dmg + zip
npm run dist:mac

# Intel Mac → dmg + zip
npm run dist:mac:x64

# 只打 .app（不生成 dmg/zip，适合快速验证打包结果）
npx electron-builder --mac --dir --arm64
```

> 两个 mac 脚本都带 `CSC_IDENTITY_AUTO_DISCOVERY=false`，关闭自动证书发现；`build.mac.identity = "-"` 仍会让
> electron-builder 做 ad-hoc bundle 签名（`codesign --verify --deep --strict` 通过，但不是 Developer ID / 未公证）。
> 要正式签名：设 `CSC_LINK` / `CSC_KEY_PASSWORD` 环境变量，并去掉该变量或直接调用 `electron-builder`。

产物位置与文件名的依据：`package.json:20-21`（脚本）、`package.json:66-83`（`build.mac` 目标与
`artifactName`）、`tests/desktop-main-smoke.js:505-511`（产物路径约定：`dist/mac-arm64` / `dist/mac`）。

### 5.3 自动化测试

| 命令 | 覆盖 | 期望 |
|---|---|---|
| `node tests/desktop-main-smoke.js` | 假 Electron 加载 `desktop/main.js` 全链路：窗口/图标/托盘/应用菜单/preload/theme.css/打包配置/activate/登录项（macOS 额外断言） | 末行「通过 N 项，失败 0 项」；N 以实际输出为准 |
| `node tests/desktop-embed.js` | 桌面嵌入契约（只读 asar 场景、`port:0`、`baseDir` 注入、`close()` 释放端口） | 失败 0 项 |
| `node tests/web-smoke.js` | 前端 DOM 仿真（视图渲染/搜索焦点/抽屉/过期响应） | 失败 0 项 |
| `node server/server.js --no-browser` + `node tests/api-test.js 8787` | 接口全量冒烟（需一个运行中的实例） | 失败 0 项 |
| `node tests/peer-unit-test.js` / `node tests/peer-test.js` | 跨机协作单元 / 双实例 e2e | 失败 0 项 |

> 冒烟测试**不需要 GUI**：它给 `require('electron')` 注入假实现，在纯 Node 里跑完 GUI 回调路径；
> macOS 专属断言（`titleBarStyle`、模板图、应用菜单、`activate`、登录项、打包配置）只在 macOS 上执行
> （`tests/desktop-main-smoke.js:337-348,353-360,392-428,533-568,718-745,774-800`）。

### 5.4 打包产物核对（可选）

```bash
APP=dist/mac-arm64/Projennial.app

# 1) 应用包信息
/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' -c 'Print :CFBundleShortVersionString' \
  -c 'Print :LSMinimumSystemVersion' "$APP/Contents/Info.plist"

# 2) 外置资源是否就位（菜单栏模板图 / 图标）
ls -la "$APP/Contents/Resources"/{trayTemplate.png,trayTemplate@2x.png,icon-256.png}

# 3) asar 白名单：主进程与 preload 必须进包，docs/tests/data 不应进包
npx asar list "$APP/Contents/Resources/app.asar" | grep -E 'desktop/(main|preload)\.js|^/(docs|tests|data)/'

# 4) 签名/公证状态（预期：未签名 / 仅 adhoc、无 Developer ID、未公证）
codesign -dv --verbose=2 "$APP" 2>&1 | head -10
spctl -a -vv "$APP" 2>&1 | head -3
```

### 5.5 真机手工验收步骤

1. 双击 `dist/mac-arm64/Projennial.app`（或装好的 /Applications 版本）启动；
2. 确认无系统标题栏、红绿灯在左上、侧栏品牌区不被遮挡；**拖侧栏空白处能移动窗口**，导航项能点击；
3. 菜单栏出现 Projennial 图标；点一下能弹菜单（打开主界面/局域网/开机自启/退出）；
4. 点红绿灯「关闭」：窗口消失、进程仍在（菜单栏图标还在），首次会收到系统通知；
5. 点 Dock 图标：窗口唤回；
6. 应用菜单「文件 → 打开主界面」（`⌘⇧O`）：窗口唤回；
7. `⌘Q`：应用退出（`ps aux | grep Projennial` 无残留进程）；
8. 菜单「服务 → 开机自动启动」勾选 → 系统设置「登录项与扩展」出现 Projennial → 注销/重启后验证静默启动
   （不弹窗、菜单栏图标在）→ 点 Dock 能唤回；
9. 菜单「服务 → 局域网访问」开启：macOS 15+ 首次弹「本地网络」权限，允许后手机/对端可访问；
10. 数据目录 `~/Library/Application Support/Projennial/` 生成 §3.1 所列文件。

---

## 6. 验证清单（命令与期望）

| # | 检查项 | 命令/操作 | 期望 |
|---|---|---|---|
| 1 | 版本一致 | `node -e "console.log(require('./package.json').version)"` | `1.9.0` |
| 2 | 主进程冒烟（含 macOS 断言） | `node tests/desktop-main-smoke.js` | 失败 0 项 |
| 3 | 嵌入契约 | `node tests/desktop-embed.js` | 失败 0 项 |
| 4 | 前端冒烟 | `node tests/web-smoke.js` | 失败 0 项 |
| 5 | 打包配置/图标资产 | 冒烟测试 5b 段（`tests/desktop-main-smoke.js:533-568`） | 全绿：`build.mac`/dmg/icns/模板图/entitlements/分类 |
| 6 | arm64 打包 | `npm run dist:mac` | 退出码 0，产出 §1.1 三个文件 |
| 7 | Intel 打包（可选） | `npm run dist:mac:x64` | 退出码 0，产出 x64 dmg/zip |
| 8 | 应用包信息 | §5.4 第 1 步 | Identifier `com.haobot.projectmonitor`、版本 `1.9.0`、最低系统 `11.0` |
| 9 | 外置资源 | §5.4 第 2 步 | `trayTemplate.png`、`trayTemplate@2x.png`、`icon-256.png` 均在 |
| 10 | asar 白名单 | §5.4 第 3 步 | 只出现 `desktop/main.js`、`desktop/preload.js`、`web/theme.css`；无 docs/tests/data |
| 11 | 真机 GUI | §5.5 步骤 1–10 | 全部符合 |
| 12 | 隔离启动 | §4.9 的 `PM_USER_DATA_DIR` 命令 | 数据/日志落到指定目录，真实 userData 不变 |

> 结果请填写在 §7.1；**没有实际跑过的项不要打勾**。

---

## 7. 本机实测结果

### 7.1 本机实测记录（2026-10-19）

> 执行人：Lead；环境：本机 macOS / arm64；只记录真实命令输出；失败项保留原文，不做「看起来没问题」的推断。
> 未验证项在 §7.2 单列 —— 不要把它们当成已验证。

| # | 项目 | 实际结果 | 证据（输出摘要 / 路径 / 日志行） |
|---|---|---|---|
| 1 | 环境 | macOS **27.0.1**（Build 26A434，Apple Silicon **arm64**）；构建 Node **v26.10.0** / npm 11.19.1；应用内 Electron 44.3.0（内置 Node **v24.20.0**） | `sw_vers` / `uname -m` / `node -v`；`/api/health` 返回 `node:v24.20.0` |
| 2 | `node tests/desktop-main-smoke.js` | **通过 95 项，失败 0 项**（含 macOS 标题栏/托盘/应用菜单/activate/登录项子进程/打包配置断言；asar 产物段同时执行） | 末行输出 |
| 3 | `node tests/desktop-embed.js` | 21 项通过 / 0 失败 | 末行输出 |
| 4 | `node tests/web-smoke.js` | 25 项通过 / 0 失败 | 末行输出 |
| 5 | `npm run dist:mac` | 成功（exit 0），耗时 **43.5 s**；日志含 `skipped macOS application code signing ... CSC_IDENTITY_AUTO_DISCOVERY=false`（预期） | 构建日志尾部（临时日志，未入库） |
| 6 | 产物文件 | dmg `dist/Projennial-1.9.0-arm64.dmg` **128,810,742 B（122.8 MiB）**；sha256 `1ed4f966…a3a589`（完整值见下）；zip 128,711,871 B（122.7 MiB），sha256 `4b5daf19…86fa89`；`.app` 291 MB（du） | `shasum -a 256` / `stat -f %z` / `du -sh` |
| 7 | 冒烟测试 asar 段 | 读到 `dist/mac-arm64/…/app.asar`（**48 条目**，构建于 2026/10/19 15:37:02）；`desktop/main.js`、`desktop/preload.js`、`server/mcp/peer-mcp.js` 均在；data/docs/tests/config.local **0 条** | 冒烟测试输出 + `@electron/asar` 列表 |
| 8 | 真实 GUI 启动 | 窗口正常显示；红绿灯在左上、侧栏 `padding-top:46px` 让位；侧栏空白 `-webkit-app-region=drag`、导航项 `no-drag`；菜单栏出现 `Projennial / 文件 / 服务 / 编辑 / 视图 / 窗口`；**菜单栏模板图标（当时为旧三横线+点；2026-12-21 已换为年轮 p，见 §4.7）在活动显示器菜单栏可见** | 实跑截图；CDP 读 DOM/计算样式：`htmlClass=pm-mac`、`sidebarPaddingTop=46px` |
| 9 | 关窗驻留 | 主进程 `win.close()`（=红绿灯关闭路径）→ 窗口 `visible:false, destroyed:false`，进程继续；`desktop.log` 有「关闭窗口：收进菜单栏」。**系统通知横幅未实际弹出**（`Notification.isSupported()=true`、`show()` 不抛错，但 `com.apple.ncprefs` 无本 app 注册；原因未定位，倾向未签名/未授予通知权限） | inspector 读 BrowserWindow 状态 + 日志 + 截图 |
| 10 | Dock 唤回 / 退出 | `open Projennial.app` 触发 `activate`，隐藏窗口恢复 `visible:true`；**窗口被销毁后（页面脚本 window.close）也能重建**（日志「主窗口不存在（已销毁），重建窗口」，新窗口正常显示）；AppleScript `quit` 后进程 0、`instance.json` 注销、`server.log` 记录「正在停止服务…调度器已停止…[peer] 已停止」 | 日志 + `ps` + inspector |
| 11 | 登录项 | `setLoginItemSettings({openAtLogin:true})` → `status:"enabled", openAtLogin:true`；关闭 → `status:"not-registered", openAtLogin:false`（API 往返通过）。`--hidden` 真实启动窗口 `visible:false`、日志「静默启动（--hidden），窗口保持隐藏」，点 Dock 可唤回。**真实注销/重启后的系统级登录启动未验证** | inspector 调用 + 实跑日志 |
| 12 | 本地网络权限（macOS 15+） | **未验证**：本次未在真机开启跨机 peer 监听，未触发系统「本地网络」授权弹窗 | — |
| 13 | Gatekeeper | 本机构建产物无 quarantine（`xattr` 仅 `com.apple.provenance`）；`spctl -a` 拒绝：`code has no resources but signature indicates they must be present`；**从 dmg 拷贝出的 app 仍能正常启动**。下载路径（带 quarantine）未验证 | `xattr -l` / `spctl -a -vv` / 实跑 |
| 14 | 签名状态 | `codesign -dv`：`Signature=adhoc`、`Identifier=Electron`、`Info.plist=not bound`、`TeamIdentifier=not set`、`Sealed Resources=none` → **未签名（仅上游 adhoc）/未公证**，与脚本主动关闭证书自动发现的预期一致 | `codesign -dv --verbose=2` |
| 15 | 数据目录 | 默认路径 **`~/Library/Application Support/Projennial/`** 首次启动真实生成：`data/{projects,tasks,commits,scans,settings,rules}.csv + data/rules/`、`backups/`、`logs/{desktop.log,server.log}`、`window-state.json`；`~/.projectmonitor/instance.json` 随启停创建/删除，`identity.json` 已生成 | `ls -la` |

产物完整校验值：

```
1ed4f9662a934f268a841f8d005f79107faed04bcef4b58911a3f15c35a3a589  dist/Projennial-1.9.0-arm64.dmg
4b5daf197b55e2d4a6d9cbc034e0d23d8a65e3fb1735aed1c0f2f1f37786fa89  dist/Projennial-1.9.0-arm64.zip
```

> 补充（多显示器 + Bartender）：本机装有 **Bartender 7** 且接了双显示器（内置 + MateView）。菜单栏图标出现在
> **活动显示器**的菜单栏；内置显示器菜单栏没有 —— 这是多显示器/菜单栏管理工具的布局行为，不是托盘创建失败
> （`desktop.log` 有「托盘：已创建」，活动显示器菜单栏能看到模板图标）。

### 7.2 未实测项（不要当成已验证）

> 以下项在本次验收中**未取得可信证据**；需要时按说明补测，不要根据本文推断为「已验证」。

- **真实注销/重启后的登录项静默启动**（API 往返与 `--hidden` 路径已验证；系统登录启动需要注销/重启）；
- **系统通知横幅**：API 成功但本机通知中心未展示（原因未定位，倾向未签名/未授予通知权限）；
- **从浏览器/网盘下载后的 Gatekeeper quarantine 路径**（本机构建与 dmg 拷贝已可直接运行）；
- **macOS 15+「本地网络」权限弹窗**（未在真机开启跨机 peer 监听）；
- **Intel（x64）产物与真机运行**；
- **真机 Win+Mac 双机跨平台交接**（属 M15 范围，见 `docs/08`）。

---

## 8. 故障排查

| 现象 | 可能原因 | 处理 |
|---|---|---|
| 双击 app 没反应 | 启动期异常（GUI 无控制台，错误只在日志） | 先看 `~/Library/Application Support/Projennial/logs/desktop.log`：有 `启动失败（onFatal）` 行 → 代码错误；停在 `单实例锁` → 已有实例在运行（`desktop/main.js:81-88,268-292,938-946`） |
| 启动即崩、日志停在 GPU/窗口创建 | 图形环境异常（虚拟机/远程桌面/驱动） | 用 `PM_DISABLE_GPU=1` 或 `--disable-gpu` 切软件渲染；主进程默认已关 GPU 沙箱（`desktop/main.js:212-263`） |
| 菜单栏没有图标 | ① 模板图缺失 / `extraResources` 未生效，托盘创建失败；② 多显示器下图标显示在**活动显示器**的菜单栏；③ 被 Bartender / Ice 等菜单栏管理工具收进隐藏区 | 先看 `desktop.log` 有没有「托盘：已创建」：有 → 到各显示器菜单栏/菜单栏管理工具里找；没有 → 检查 `Contents/Resources/trayTemplate.png`、重新打包（`desktop/main.js:565-582,917-922`） |
| 红绿灯压住品牌区 / 侧栏拖不动 | `.pm-mac` 未生效（preload 未加载、或不是 macOS 桌面壳） | 确认 `desktop/preload.js` 在包内；冒烟测试第 5 组断言 `.pm-mac`/CSS 规则（`tests/desktop-main-smoke.js:466-483`） |
| 点关闭后“找不到窗口” | 预期行为：窗口收进菜单栏 | 点 Dock 图标 / 菜单栏图标 / `⌘⇧O` |
| 关不掉进程 | 预期行为：关窗不退出 | 用 `⌘Q` 或应用菜单「退出 Projennial」 |
| 开机自启没生效 | app 不在「应用程序」；或登录项被系统关闭 | 把 app 拖进 /Applications；系统设置 → 通用 → 登录项与扩展 中检查；`desktop/main.js:698-700` |
| 打开提示「无法验证开发者」 | ad-hoc 签名 + 未公证 +（下载带来的）quarantine | 右键 → 打开；或 `xattr -dr com.apple.quarantine /Applications/Projennial.app`；根治见 §9 |
| 打开提示「已损坏」 | 2026-12-21 签名修复前的旧包（无 bundle 签名，`code has no resources...`） | 重新下载带 `?rev=20261221b` 的新包；新包已通过 codesign strict verify |
| 局域网 / 跨机连不通 | macOS 15+ 本地网络权限被拒；AP 隔离；防火墙 | 系统设置 → 隐私与安全性 → 本地网络 勾选允许；确认两台机器同网段、路由器未开 AP 隔离（`docs/09:47-48`） |
| 首次收进菜单栏没看到通知 | 通知中心/专注模式关闭了该应用通知 | 系统设置 → 通知 → Projennial；不影响后台驻留 |
| `npm run icons:mac` 失败 | 缺 Pillow，或非 macOS（无 `iconutil`） | `pip3 install pillow`；只在 macOS 上生成 icns（`tools/make-mac-icons.py`） |
| 打包下载 Electron/二进制失败 | 镜像瞬时故障 | 重跑；`.npmrc` 已配置国内镜像（`README.md:324`） |
| 构建日志出现 `skipped macOS code signing` | 旧包/未设 `build.mac.identity` 时会跳过签名，导致「已损坏」 | 保持 `build.mac.identity = "-"`（ad-hoc）；对外分发前配置 `CSC_LINK` / `CSC_KEY_PASSWORD` + 公证（§9） |
| 构建日志出现 `signing ... identityName=...` | 若显式配了 `CSC_LINK` / 去掉了 `CSC_IDENTITY_AUTO_DISCOVERY=false`，electron-builder 会使用找到的证书 | 确认它是不是 Developer ID；自签名证书不能用于对外分发 |

---

## 9. 未做与边界

| 项 | 现状 | 影响 / 后续 |
|---|---|---|
| 签名 + 公证 | **ad-hoc bundle 签名已做**（`build.mac.identity = "-"`，2026-12-21）；**Developer ID 签名 + 公证未做**；entitlements 已备好（`desktop/build/entitlements.mac.plist`） | 正式对外分发必须配置 `CSC_LINK` / `CSC_KEY_PASSWORD` + notarize；否则用户需右键打开或移除 quarantine |
| Intel / Universal 默认构建 | 默认只 arm64；x64 有独立脚本；Universal 未提供脚本 | Intel 用户用 `npm run dist:mac:x64`；Universal 可按 electron-builder 文档追加 `--universal` 并自测 |
| 自动更新 | 未接入（无 electron-updater / 发布通道） | 升级靠手动替换 app；数据目录独立不受影响 |
| DMG 美化 | 未做（无背景图 / 图标布局 / 许可页） | 安装体验朴素，不影响功能 |
| App Store / 沙箱分发 | 未做 | entitlements 里已预留 `network.server/client`，将来做沙盒分发时再补 |
| 通知点击跳转 | 未做（只有 `Notification` 展示） | 点通知不会自动唤回窗口；需要时用菜单/Dock |
| 最低系统版本 | bundle 声明 11.0（`package.json:89`） | 实际下限受 Electron 44 自身支持范围约束，以 Electron 发布说明为准 |
| 真机双机验收 | 未做（M15 范围） | 见 `docs/08`、`docs/09` 的 Win+Mac 验收清单 |
| 本机实测记录 | 见 §7.1（待 Lead 填写） | 未填写的项不得视为已验证 |

---

## 附：快速索引

| 想了解 | 看 |
|---|---|
| 一键构建 / 安装 | §1.1、§5.2 |
| macOS 与 Windows 到底差在哪 | §2 |
| 数据、身份、日志都在哪 | §3 |
| 每处平台分支对应哪行代码 | §4 |
| 改完怎么验证 | §5、§6 |
| 本机实测结果 | §7.1（Lead 填） |
| 出问题先查什么 | §8 |
| 什么还没做 | §9 |
| 界面规格（无边框标题栏） | `docs/01-界面设计方案.md` §九 |
| 跨机协作协议与 DSH 接入 | `docs/08`、`docs/09` |
| 里程碑与验收 | `docs/03-模块开发计划.md` M13.1 |
