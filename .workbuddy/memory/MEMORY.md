# MEMORY · 项目长期笔记（ProjectMonitor）

## 定位与架构
本地多项目管理控制台，追踪 AI 编码项目进展。**零第三方依赖**（只 http/fs/path/child_process）。
- CSV 存储：原子写（`<表>.csv.<pid>.tmp` → fsync → rename）；备份 30 分钟节流（每表留最新 50 份，按字典序删）
- 前端：液态玻璃 6 主题（默认 oled），全内联 SVG，零 CDN
- 三层文件：`docs/*.md`（设计）→ `data/*.csv`（数据）→ `server/+web/*.js`（实现）
- `server/server.js` **双模式**：`require.main === module` 走 CLI，否则导出 `createServer(opts)`

## 重要约定
- `data/*.csv` 不入库（含本机绝对路径）；`config.local.json` 不入库（API Key）；返回前端时打码
- 扫描器对被扫描项目**严格只读**；默认派发通道 `manual`（零风险），cli/api 需显式配置
- `dependencies` 永远为空（Electron 仅构建期）

## 环境与运行（动手前必读）
- **本项目已从网络盘迁到本地盘：`C:\Dev\OPC\ProjectMonitor`**（原 `C:\NAS\HWP-HDD\_dev-NAS\OPC\ProjectMonitor`，SMB 后端 `\\192.168.3.223\HDD`）。
  「网络盘上改数据文件后必须重启服务」那条**已不适用**（本地盘无此问题），但历史排查记录保留在「网络盘」条目里。
  ⚠️ 老路径 `C:\NAS\HWP-HDD\_dev-NAS\OPC\ProjectMonitor` 现在是一个**指向本地仓库的目录联接**。
  它是一次**无中断修复**留下的：2026-09-20 发现 dsh 里跑着的插件进程 ROOT 仍指着这个已删除的路径
  （实测判据：`/api/*` 全正常、**所有静态资源 404** —— 代码在内存里，只有读盘的操作会失败），
  接上联接后静态资源立刻恢复，**不必重启 dsh**。profile 的 `link:` 已改指 `C:/Dev/...`，
  所以**重启 dsh 之后这个联接就没用了，可以删**（留着也无害，只是别误以为它还在生效）。
- **改 `server/**` 或 `data/*.csv` 后必须重启服务**：模块级常量无热加载；网络盘上外部改写数据文件还会让服务永久写不进去。
- **命令行实例是易失的**：由「后台 shell 任务」托管的 `node server/server.js --lan` 会**随任务被回收而终止**
  （实测 18:02 启动、23:04 被回收，进程自身无任何报错）。
  → 用 Bash 工具起常驻服务**必须用「后台任务」方式**（`exec node server/server.js --lan` + run_in_background）；
    用 `nohup ... &` 会在该次命令返回后被一起回收（实测：服务完一个请求就没了）。要真常驻请用桌面版或计划任务。
- **两套数据目录互不可见**：CLI → 项目内 `data/`（5 项目/626 扫描）；桌面版 → `%APPDATA%\ProjectMonitor\data`（4 项目/16 扫描）。
  桌面版要在托盘点「导入旧数据」。用户问"桌面版项目怎么变少了"先想到这条。
- **8787 是多会话共用靶子**：判断服务归属看**重定向符 + 父进程链**，别只看端口；
  另一会话在改 `server/lib/**` 时**重启服务是它的正常动作**，不是异常。
- 重启后探针（判断新路由是否载入，只读）：`POST /api/projects/discover` 从 `404` 变 `400`（空 body）。
- `lanToken` 持久化在 `config.local.json` → 重启不改口令，手机无需重新授权。

## 数据表要点（改存量数据前必读）
- `scans` 存 `summary`，`projects` 存 `auto_summary`，**字段集不同**。
- **`scans` 表没有** `path_valid`/`is_git`/`last_commit_msg`/`recent_files`；提交文案要从 `commits.csv` 按 `(project_id, hash)` 反查。
- **`health == 0` ⟺ `path_valid == 0`**（`calcHealth` 只有这一个 `return 0` 分支，其余扣分制上界互斥、够不到 0）→ 重算历史结论的核心判据。
- `store.read()` 按 mtime 判缓存（外部改写后会重读）；但 `append` 是「读整表 → 写整表」，存在"它读→你写→它写"竞态 → 改存量数据必须带**并发哨兵**（写前比对 mtime + size）。

## 核心模块
- **`discover.js`（v1.5）**：`findProjects(root, opts)` 从总目录 BFS 下钻找 git 仓库（只读、不入库）。含 `.git` 即一个项目、默认不再往里钻。
  scanner 管"项目什么状态"，discover 管"这里有哪些项目"。路由 `POST /api/projects/{discover,import}`（按 folder_path 去重，可选首轮扫描）。
- **`folderPicker.js`（v1.6）· 目录选择器「浏览…」**——两条通道：桌面壳内走 `preload → ipcMain.handle('pm:pick-directory') → dialog.showOpenDialog`；
  浏览器访问本机走 `POST /api/system/pick-folder`（PowerShell `FolderBrowserDialog`）；手机/局域网**按钮禁用**（窗口弹在电脑屏上）。
  `GET` 是只读能力探测（含 `fake` 标记）；`POST` **只放行 loopback**，非本机 403（否则谁点一下都让机主屏幕弹窗）。
  测试通道 `PM_PICKER_FAKE=<路径>` / `PM_NO_NATIVE_PICKER=1`；`_internals.buildScript()` 供定点替换验证。
  `preload.js` 只暴露 `isDesktop` + `pickDirectory`，**不交 `ipcRenderer` 本体**。
- **`scanner.walk()` 两级排除（2026-09-14 修）**：① `scan_exclude` 名字白名单；② 内置后缀 `DEFAULT_EXCLUDE_PATTERNS = ['\.tmp$']`，
  且**在①之前判断**（用户改白名单也不失效）。②必需：服务自身原子写留下 `<表>.csv.<pid>.tmp`，而 ProjectMonitor 也监控自己 →
  否则结论写成「最近改动集中在 scans.csv.39024.tmp」，`file_count` 也被瞬时 tmp 污染出假增量。`walk(opts.excludePatterns)` 可覆盖。
- **`scheduler.reportScanResults()`（2026-09-14 修）**：`scanTick` 与夜间轮次都走它，强制输出「成功 N、失败 M、未返回 K（共 T）」
  + 逐条 `扫描失败 · <项目名>：<原因>`；返回非数组也报「没拿到扫描结果」。
- **`analyzer.js`（v1.8）· 项目分析**：夜间/手动对每个项目做结构化评估（软件/技术栈、功能、安全、效率、指标），只读收集依赖清单 + 复用 architect 收 .md；结果入 `analyses` 表（每项目一行 upsert）。调度器在 `night_analyze_enabled=1` 且 `night_channel` 为 api/cli 时执行，**每项目每天至多一次**。

## dsh 插件（dsh-plugin-projectmonitor）
- **装的是「内嵌副本」，不是引用**：`pm/` 由 `npm run dsh:sync` 从 `server/`、`web/` 复制。改了源头没重跑 sync，
  界面会**静默**跑旧代码（不报错）。`tests/dsh-plugin-smoke.js` 第 1 组逐字节比对，不一致直接判失败 —— 这是唯一的哨兵。
- **profile 里记的是仓库绝对路径**：`~/.dsh/profiles/web/package.json` 的 `dependencies` 是
  `"dsh-plugin-projectmonitor": "link:C:/.../dsh-plugin-projectmonitor"`。**仓库搬家后必须重新
  `dsh plugin --profile web add <新路径>`**，否则 junction 悬空、插件加载不到。
- **「重启了但代码没变」的判断法**：`GET /pm/info` 或内嵌服务的 `/api/health` 回传 `rootDir` ——
  它直接告诉你**运行中的进程加载的是哪一份副本**。2026-09-20 就是靠它发现活实例的 rootDir
  还指着已删除的 NAS 路径（表现为：`/api/*` 全正常，但**所有静态资源 404**，因为 `WEB_DIR` 不存在；
  代码在内存里，只有读盘的操作会失败）。
- **改后端代码必须重启 dsh**：插件代码在 dsh 进程启动时 require 进内存。但**静态前端是每次请求现读盘**的，
  所以换掉 `pm/web/` 不用重启就能生效（本次靠这条做了无中断修复）。
- **打开 `/pm/` 看到兜底页**是设计行为不是崩溃：路由先注册、服务后启动，页面会写清 phase / 原因 / 直连地址。
- **插件配置走 `cordis.patch.yml`，不是 GUI**（2026-09-20 查清，别再被问第二次）：
  - Cordis 的 `Config` 契约是 **Standard Schema v1**（`{'~standard':{version,vendor,validate}}`），
    见 `cordis/src/fiber.ts:resolveConfig` —— 有 `issues` 就抛 `ValidationError`，否则用返回的 `value`；
    **不支持异步校验**（返回 Promise 会 `throw new TypeError`）。手写这几十行即可，**不需要引任何依赖**
    （本机装的 dsh 里没有 window/function 型导出 Config 的先例，全是 Service 的 `static Config`）。
  - 配置写在哪：profile 的 `cordis.patch.yml`，**按 loader 条目 id**：
    `- id: projectmonitor` + `config: {dataDir, port}`。测试期用 `dsh --profile web --patch <file>` 覆盖，
    **不必改用户的 profile 文件**。
  - ⚠️ **配置校验失败会让整个 dsh 起不来**（`dsh: plugin tree failed to load: failed to apply loader entry
    projectmonitor ... invalid config`），这是 cordis 的既定策略，不是 bug。所以 patch 写错的表现是
    「dsh 打不开」而不是「插件不生效」—— 报错里带着逐条原因与字段路径，照它改。
  - **dsh 的「插件清单」页是只读投影**（`dsh-host-plugin-inventory` README 明写「不能启用、停用、添加或移除插件」，
    条目只有 entryId/moduleName/enabled/fiberPhase，**根本不含配置值**；UI 里那行「配置状态：已启用」就是启用标签本身）。
    **「插件配置」页**才是真编辑器，但它要求插件在 Host 侧注册 settings 命名空间**并自带手写的 React client bundle**
    （`dsh.client` lazy-CJS factory；产它的构建预设未随 npm 发布）。所以「把配置放到 dsh 界面里改」对小插件来说
    是**一个独立项目**，不是加 schema 就能有的 —— 别承诺。
- 测试桩：`PM_PICKER_FAKE=<路径>`（目录选择器）、`PM_REVEAL_FAKE=1`（打开数据目录）。
  **两个都必设**，不设会真的在用户屏幕上弹窗 / 弹资源管理器。

## 在隔离的真实 dsh 里验收插件（2026-09-20 立）
**配方**（不碰用户的 dsh，也不用装第二个 profile）：
```powershell
$env:DSH_PM_DATA_DIR='<系统 temp 下的独立目录>'   # ⚠ 必设！见下方教训
node "$env:APPDATA\npm\node_modules\@deepseek-ai\dsh\lib\bin.js" --profile web --port 3099 --no-open
# 然后打 http://127.0.0.1:3099/pm/info → 应回 phase/healthy/version
```
这是**唯一**能证明「插件在真 Cordis 进程里加载成功」的手段（假 ctx 冒烟测不出 inject 解析、
路由重复注册这类问题）。用真浏览器开 `/pm/`，Playwright 能跨源进子 frame 断言界面真的渲染了。
- 重启用户的 dsh 会**终止本会话**（agent 跑在 dsh 进程内）→ 所以做了 `tools/restart-dsh-web.ps1`
  （带 `-DryRun`；会校验监听进程命令行含 dsh，避免杀错端口；重启后自检 /pm/info 并打印结果）。
- ⚠️ **实测踩过**：起测试实例时漏设 `DSH_PM_DATA_DIR`，于是**两个进程同时对着用户的
  `~/.dsh/projectmonitor-data` 扫描写盘**。事后核对：476 条扫描记录 id 全唯一、每个项目恰好 119 条、
  无 `*.tmp` 残留 → 没丢更新，但这是侥幸。**起第二个实例前先确认这个变量已设。**
- 校验数据是否被写坏的正确姿势：用 `server/lib/csv.js` 的 `toObjects(parse(text))`
  （**parse 返回二维数组，toObjects 要喂 parse 的结果**，直接喂原始文本会 `table[0].map is not a function`），
  再查 id 唯一性 + 每项目记录数是否均衡 + 有无 tmp 残留。

## PowerShell 5.1 环境（本机只有它，没有 pwsh）
- 调用方式 `powershell -NoProfile -ExecutionPolicy Bypass -File xxx.ps1`；**`pwsh` 命令不存在**。
- **.ps1 里有中文就必须带 UTF-8 BOM**，否则 5.1 按 ANSI 读 → 乱码 → 甚至解析报
  「Missing closing '}' in statement block」。而**用 edit 工具改完文件会把 BOM 丢掉**，
  改完必须补回：`node -e "...writeFileSync(p,'\uFEFF'+s)"`。
- 起子进程别用 `Start-Process dsh`（会解析到 .ps1，可能被记事本打开）→ 用
  `Start-Process node -ArgumentList @(<dsh 的 bin.js 绝对路径>, '--profile','web','--port','3080')`。
  也别写成 `--profile web web`：多出来的 `web` 会变成传给 profile 的位置参数。

## dsh 客户端插件（浏览器半侧）—— 2026-09-20 打通
**结论：不需要任何构建链。** 客户端 bundle 就是手写的普通 JS：
```js
window.__ModuleLoader__.load({
  id: '<包名>',
  factory: (require) => { const React = require('react'); /* … */ return { inject, apply }; }
});
```
`tsdown` 只是 DSH 仓库自己的便利工具；模块系统只认「调 load({id, factory})、factory 里 require」这一个契约。
所以**不写 JSX**（那需要构建），一律 `React.createElement`。React 由外壳统一播种。

**三个必踩的坑（冒烟测试第 9 组已钉死）：**
1. `package.json` 必须声明 `exports["./client"]`，且 `files` 要含 `lib/`。Host 侧扫已启用的 Loader 条目 →
   解析 `exports["./client"]` → 从 `/plugins/<包名>/client.js` 提供。漏了就**一点动静都没有**。
2. **`dsh.client.inject` 里写的是「服务名」，不是包名。** 插槽注册表就叫 `'slots'`。
   写成 `@deepseek-ai/dsh-client-runtime` 之类包名 → 插件永远 `pending (waiting for services: …)`，
   而且**整个 web 启动会报 `N entry did not activate`**（实测踩过，报错信息很长很像内核崩了，其实就这一处）。
3. bundle 里**只能 require 外壳播种的模块**（React 与 `react/jsx-runtime`）。构建期有纯度门禁，手写没有。
4. 改完**必须重启 dsh**（bundle 在页面加载时取）。

**查插槽最权威的地方**：`dsh-cordis-client-runner/lib/client.js` 里内嵌了一整份**插槽目录**
（每个 slot 的 `kind` / `scope` / `replaceRisk` / `registerOptions` / 官方 `example`）。
比翻各个 ui-* 包的 .d.ts 快得多。用过的两个：
- `sidebar.footer.action` —— 侧栏底部、设置按钮旁边的动作位（`kind:'list'`，`replaceRisk:'none'`）
- `shell.overlay` —— **横跨整个框架的浮动层**（在各列之上、在各列滚动容器之外，且默认点击穿透直到条目自己声明 `pointer-events`）。
  要放自己的浮层就用它，**别 createPortal 到 body**。
清单型插槽（`kind:'list'`）注册时必须给 `id`，可选 `order` / `label`。
注册形状：`ctx.slots.inject('<slot>', () => ctx.slots.register({name, id, order, label}, Component))`。

## 路径与展示类老坑（2026-09-20 修）
- **`rootDir` ≠ `dataDir`**：`rootDir` 是只读程序根（打包后在 asar 内、插件里指向插件副本），
  `dataDir` 才是 CSV 真正落盘处。设置页「服务器信息 → 数据目录」曾错显示 `rootDir`，
  用户照着去找 CSV 会扑空。`/api/health` 现在两个都回。
- **「打开 data 目录」曾经是个死按钮**（只弹 toast 什么都不做，且文案「项目根目录下的 data 文件夹」在桌面版/插件下是错的）。
  现走 `POST /api/system/open-data-dir`（`server/lib/reveal.js`），与 folderPicker 同一条安全边界：
  只放行 loopback、路径只取服务自己算的 `app.dataDir`、测试桩 `PM_REVEAL_FAKE`。
- **仓库里的硬编码绝对路径**：`tests/api-test.js` 曾有 4 处 `C:\NAS\...`，搬家后指向不存在的目录。
  已改为 `PROJ_ROOT = path.resolve(__dirname, '..')` / `PROJ_WEB`。**新增测试别再写死本机路径**。
- **静态资源的 MIME 与 404 语义**（2026-09-20）：`.webmanifest` 缺 MIME → 以 `application/octet-stream`
  下发，严格浏览器直接忽略它、「添加到主屏幕」失效；找不到的静态资源一律拿 `index.html` 顶上 →
  浏览器把 HTML 当图片/脚本解析。现在：manifest 走 `application/manifest+json`，
  `ASSET_EXT` 里的后缀缺失就直接 404，无扩展名的前端路由才走 SPA 兜底。
- **`tests/api-test.js` 里新增裸 `http.request` 时记得编码非 ASCII 路径**，否则
  `ERR_UNESCAPED_CHARACTERS` 直接把测试脚本打挂（本次第 27 组踩到，照 `req()` 的写法补）。
- **DSH 桌面版的标题栏是 `-webkit-app-region: drag` 的几何区域**（`.frame::before`，高 `--dsh-windows-titlebar-height`，本机 40px；只有 `html[data-windows-titlebar]` 才有）。Electron 判定 app-region 只看几何、不看 z-index / 遮挡：自绘浮层若 `top:0` 盖在标题栏上，里面的按钮点击会被吞（`elementFromPoint` 还能命中，Playwright 在浏览器里也测不到）。`shell.overlay` 里的浮层要用 `top:var(--dsh-frame-top-clearance,0px)` 避开标题栏并加 `-webkit-app-region:no-drag`（2026-12-20 修「锁定」按钮时立的规矩）。

## Harness 元层
只做编排/上下文/提示词，执行交给本机 Harness。已接入 claude / codebuddy / kimi / codex / zcode（智谱 0.16.5）。
Zcode 任务 = 会话（`~/.zcode/v2/tasks-index.sqlite` 的 `tasks` 表，task_id 即 `sess_<uuid>`）：传 `--cwd` 按项目归类，
`--target` / `--resume` / `--json` 可用。⚠️ `--max-turns` help 里有但**解析不认**。DeepSeek 无 CLI，走 api 通道 + OpenAI 兼容接口。

## 已踩坑 · 静默失败类（最危险，重点记）
- **字段名错位会静默产出坏数据（实锤）**：`buildSummary` 读驼峰（`cur.pathValid`/`fileCount`…），而 `scanProject` 传的是与 CSV 同形的
  下划线名（`path_valid`/`file_count`…）→ `!cur.pathValid` 恒为真 → **621 行扫描结论全写成「路径无效」**，其它字段都对、
  页面照常渲染、断言只测「长度>5」就一路绿灯。→ 改「结果对象 → 文案/表格」的消费处时，**回读真实对象结构，别凭印象写字段名**。
- **「批量任务 → 逐项 try/catch → 汇总」结构里，汇总处必须把失败项打到日志**。`scanAll` 不抛异常（失败收在 `results[].error`），
  `scanTick` 曾丢弃返回值只打「自动扫描完成」→ 4 小时写盘失效**一句日志都没有**。
- **被测服务与驱动脚本同进程时，任何同步阻塞都会冻死服务**：`spawnSync`/`execSync`/忙等 → 事件循环冻结 → HTTP 不响应 →
  浏览器 `page.goto` 超时 30s，**日志里一句异常都没有**。跑验收一律异步 `spawn`。
- **测试客户端双重编码（已修）**：`req()` 对已 `encodeURIComponent` 过的查询值又跑了一次 `encodeURI` → `%` 变 `%25` →
  服务端解码一次拿到字面量 `%E6%A1%8C...` → 中文关键词永远 0 命中。改为只编码原始非 ASCII：`path.replace(/[^\x21-\x7E]/gu, encodeURIComponent)`。
  这条断言以前"绿"是因为最新提交文案恰好是 ASCII（`v1.4…`）—— **绿得偶然的断言不算通过**。
- **`node --check` 的退出码会被管道吃掉**（`node --check f.js | head -3` 的退出码是 `head` 的，恒 0）→ **查语法别接管道**。
- **Edit/写文件报 success ≠ 已落盘**：同批多个 edit 里个别条目可能没生效 → 每次编辑后**回读校验**（grep / `JSON.parse` / 读原文）。

## 已踩坑 · 外部程序与 Windows
- **子进程超时**：`child.kill` 只杀外壳，孙进程持 stdout → `close` 永不触发 → 必须按进程树杀（`taskkill /PID <pid> /T /F`）。
- **npm 全局包的 .cmd 包装在 shell:false 下无法执行，且回退会撞「迟到 close」竞态（2026-09-21 实锤，dsh 测试联通失败）**：argv 模式 spawn 一个 .cmd，先触发 `'error'`(ENOENT)、紧接着再补一个 `close`(-4058)。若只在 'error' 里做 shell 回退、没拦掉旧 child 的迟到 close，Promise 会被 -4058 提前 resolve、把回退结果吞掉。正解：`spawnCli` 用「代际计数 + 一次性 settle」，事件回调按代际忽略旧 child 的迟到 close，close 里再补 -4058/193 兜底改走 shell。
- **后台服务禁止用管道启动**（`node server.js | head`）→ 管道关闭致 EPIPE → health 正常但 bootstrap 永久挂起。
- **调用外部程序别读 stdout，写文件再读**（PowerShell stdout 在本机经常收不到）：`folderPicker` 一律写临时文件再读（`replace(/^\uFEFF/,'')`）；
  传脚本别拼命令行，用 `-EncodedCommand`（Base64/UTF-16LE）一次绕开所有转义层。
- **副作用在「机器外部」的接口（弹窗/打印/外设）必须有测试桩**：`POST /api/system/pick-folder` 实测拿未替换 `ShowDialog()` 的脚本真跑了一次
  → 窗口真的弹到用户屏幕上并挂 60 秒。→ 测试**先 GET 探测 `fake`**，非桩模式就显式跳过；真机那层用**定点替换**（只换「等待用户操作」那一行）；
  「人点击」那步必须人工点一次并**写进报告**。
- Git Bash 里 `taskkill //PID x` 传参会坏；用 PowerShell `Stop-Process -Id x -Force` 更稳。

## 网络盘（SMB）上改数据文件后必须重启服务（实锤）
用**外部进程 rename 覆盖**某个数据文件后，**运行中的服务对该文件的每次替换都被拒（EPERM）**：
接口 200、日志照常打"任务完成"，但该文件 mtime 不动、每次只残留一个 `<file>.<pid>.tmp`；
**只有被外部改写过的那一个文件**出问题（同进程写其他表全部正常，这是最强判据）；停进程后立刻测仍失败，
**新进程第一次写盘就成功** → 重启即解；日志全静默。
→ 三级诊断（都无副作用）：找残留 tmp → 共享模式探测（各模式都能 `openSync` = 没有独占锁，别往"谁锁着"找）→ 改名实验（能改走但覆盖失败）。
细节：`本地服务端到端验收/references/写盘静默失效排查.md`

## 验收与测试惯例
- **前端有回归网了（2026-10-12）**：`npm run test:web` → `tests/web-smoke.js`（零依赖最小 DOM 仿真，24 项：
  8 视图渲染 / 搜索框焦点保持 / 抽屉派发途中关抽 / 并发刷新过期响应）。**改 `web/app.js` 必跑**。
  仿真要点：按 `id="..."` 给每次重绘造全新元素、旧元素脱离注册表 —— 正是 `innerHTML` 整段替换的真实语义。
- **架构分析与已实施优化的总账在 `docs/06-架构分析与优化.md`**（动手前先读 §5 不做项 / §6 遗留建议）。
- 起**隔离实例**跑测试（独立端口 + 独立 baseDir + `quiet`），别碰在用实例的 CSV。一键命令：
  - 隔离冒烟 `node ~/.workbuddy/skills/本地服务端到端验收/scripts/isolated_runner.js --proj <项目根> --test tests/api-test.js --log-tail 60`
  - 点击流 `... /scripts/ui_acceptance.js ui_plan.json`；批量改存量列 `~/.workbuddy/skills/存量数据安全改写/scripts/repair_column.js --file <csv> --rewriter <rw.js> --id-col id [--apply]`
- 前端分层验：接口层 `tests/api-test.js`，交互/渲染层用 headless Chromium 真点击（挂 `pageerror`+`console.error`）。
- **用例之间不许共享可变状态**（第 1 轮导入的项目会让第 2 轮候选变"已入库"被过滤 → 断言全崩）。
- **等异步别用固定 sleep**（导入接口实测 3083ms，浏览器侧 4500ms 仍超时）→ 用 `waitForExpr` 等状态真的变了。
- **选择器先核对源码再写**：弹窗按钮真值 `#dp_scan`（不是 `#dpScan`），容器 `#modalHost`（不是 `#dpModal`）。
- **反向验证**：写完断言把缺陷还原到副本上跑，确认它**真的会红**。
- **基线对照法（判"是不是我改坏的"）**：`git clone <项目> <tmp>` 得到**不含未提交改动**的干净源码，再 `cp -r <项目>/data/. <tmp>/data/`
  （`sampleDir` 取项目根；用 `git archive` 会丢 `.git`，导致"扫描不到提交"的假象）。
- **测试装置自身也会错**：反向验证第一版 7 项"失败"全是装置 bug（传错 rewriter、用例共用文件）→ **装置报错先怀疑装置**；
  参数显式传，别让默认值悄悄生效（"创建了却没用上"只有输出能暴露）。
- 临时产物只写系统 temp，跑完清理；失败用例保留临时目录供排查。

## 桌面壳 / 打包 / 无 GUI 验收 / 多会话并发/版本号
本文件只留高频内容。这些细节已拆到 **`references/桌面与打包.md`**，动手前务必先读：
- 桌面化架构（主进程直接 `require` 服务不起子进程；可写目录注入 userData；`port:0`；GPU 开关；asar 只读）
- 打包：`package.json` 的 `files` 白名单**漏一个文件就功能静默失效**（漏 preload → 点「选择目录」无反应）
- Electron 主进程「无 GUI 验收」：假 electron + 逐个点菜单回调（另见技能 `Electron主进程冒烟`）
- 与另一会话并发编辑同一工作区时的处置规矩（发生过两次，曾因 `const` 重名把文件语法改坏）
- 版本号**六处同步**清单（改完用脚本断言，**同一文件的两处改动必须串行发**）+ 重建安装包的两个前提
- **「导入旧数据」的安全设计（1.6.3）**：导入前先整目录快照到 `userData/import-backups/<时间戳>/` 并校验字节数，
  **校验不过就中止、一个字节不改**；备份目录与服务的 `backups/` 分开（后者按表名前缀做保留清理，混放会互相误伤）
- **隔离实例跑 `tests/api-test.js` 的配方**：异步 `spawn`（**绝不能用 `spawnSync`**，会冻死同进程的服务）+ 必设 `PM_PICKER_FAKE`

## 待清理 / 待确认（均需用户先决策）
- **`dist/win-unpacked.tmp`（约 300 MB）不是本项目构建产物，勿当自己的清掉**：2026-09-15 00:06:22
  有一次**别的会话发起的 `npm run dist`**，只解出 Electron 运行时本体（还是 `electron.exe`、无 `app.asar`）
  就在 ~2 秒后中断（无 electron-builder/electron 进程、文件全部同一秒、独占打开测试 FREE）。
  判断"构建是否还在跑"靠这三条：**有无 electron-builder 进程 / 目录内文件时间是否只有一个瞬间 / 独占打开是否被拒**。
- `projects.csv` 遗留 `__测试项目__`（65 条扫描记录）；`backups/` 中 scans 备份长期贴着 50 份上限。
- ~~`dsh-plugin-projectmonitor/package.json` 版本仍是 `1.6.3`~~ **已解决（2026-09-20）**：升到 1.7.0 并同步进提交；2026-09-21 随「项目分析 v1.8」再升到 **1.8.0**（六处同步，见 `2026-09-21.md`）。

## Git 提交惯例（2026-09-15 确立）
- 拆分原则是**「代码依赖是否成组」**，不是按主题或时间：同一提交内必须能起得来服务、跑得通测试。
  实例：`routes/api.js` 必须与它 `require` 的 `discover.js`/`folderPicker.js`/`architect.js`/`queueEval.js` 同批（否则 MODULE_NOT_FOUND）；
  `package.json` 的 script 必须与它指向的测试文件同批；版本号必须与断言它的测试同批（如 `tests/desktop-embed.js` 钉 1.7.0）。
- **跨主题的单文件（`README.md`/`package.json`/`api.js`/`.gitignore`）不硬拆 hunk**，整体归到最依赖它的那个提交，别为了"纯净"引入不可运行的中转提交。
- 新增数据表时**同步补 `.gitignore`**（业务数据 CSV 一律不入库，含本机绝对路径）→ 用 `git check-ignore -v <file>` 验证命中的行。
- **推送前四件套**：逐个 `node --check`（**不接管道**，退出码才算数）→ `desktop-main-smoke` → `desktop-embed` → `dsh-plugin-smoke`
  → 隔离实例 `api-test`；最后用 `git log --name-only <old>..<new>` 扫有无 `config.local.json`/`.env`/`data/*.csv`/`node_modules` 混入。
- 别用 Bash heredoc 写中文提交信息（会被安全拦截）→ 用 Write 写进系统 temp 的 `.txt` 再 `git commit -F`。

## 交付物现状（2026-09-15 00:30 提交推送后）
**源码已是 1.7.0 并全部推送**（`266fc6e`，`origin/main` 与本地一致，工作区干净）；**`dist/` 里仍是 1.6.3 的包** → 需要一次重建，
重建前必须退出运行中的 `ProjectMonitor.exe`（否则 `dist/win-unpacked` 被独占写锁住）。

`dist/` 现有 **1.6.3**：`ProjectMonitor-Setup-1.6.3.exe`（106.5 MB，FileVersion 1.6.3）
+ `win-unpacked/`（主程序 234.7 MB）。1.6.2 的安装包与旧 `win-unpacked` 已送回收站。
归位后**对 `dist/` 本身**（不是暂存副本）复核：asar 审计 19 项 PASS、
`app.asar` 与 `ProjectMonitor.exe` 的 md5 与已审计的暂存副本逐字节一致。

> **应用在跑时怎么出包**：`--config.directories.output=<temp>` 构建到暂存目录（实测 33 秒成功），
> 等用户退出应用后再 `cp -r` 归位。**别硬删被锁的 `dist/win-unpacked`**。
