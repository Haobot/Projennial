/**
 * routes/api.js —— REST API
 *
 * 统一响应：{ ok:true, data } 或 { ok:false, error }
 * 所有路由在此集中注册，由 server.js 调用 handle()
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const { Store } = require('../lib/store');
const git = require('../lib/git');
const scanner = require('../lib/scanner');
const discover = require('../lib/discover');
const folderPicker = require('../lib/folderPicker');
const reveal = require('../lib/reveal');
const promptLib = require('../lib/prompt');
const dispatcher = require('../lib/dispatcher');
const architect = require('../lib/architect');
const queueEval = require('../lib/queueEval');
const analyzer = require('../lib/analyzer');
const rulesync = require('../lib/rulesync');
const memory = require('../lib/memory');
const memorylib = require('../lib/memorylib');
const memorysync = require('../lib/memorysync');
const crypto = require('crypto');
const inspiration = require('../lib/inspiration');
const gantt = require('../lib/gantt');
const harness = require('../lib/harness');
const harnessHub = require('../lib/harnessHub');
const mywork = require('../lib/mywork');
const peerApi = require('./peer-api');
const dshBridge = require('../lib/dshBridge');
const taskArchive = require('../lib/taskArchive');
const updateCheck = require('../lib/updateCheck');
const schedule = require('../lib/schedule');
const access = require('../lib/access');
const team = require('../lib/team');
const consult = require('../lib/consult');
const { newId, nowStr, fmtDate, todayStr, toInt, toBool, safeJson, trunc, normPath, daysBetween, relTime, mapLimit } = require('../lib/util');

// ---------------- 默认设置（扁平键，与 docs/02-数据字典.md 一致）----------------
const DEFAULT_SETTINGS = {
  theme: 'perennial',
  density: 'normal',
  ui_lang: 'auto',
  nav_order: '',
  hot_project_id: '',
  project_sort: 'recent',
  scan_enabled: '1',
  scan_interval_min: '30',
  scan_max_files: '20000',
  scan_max_depth: '8',
  scan_exclude: 'node_modules,.git,dist,build,.next,__pycache__,.venv,venv,.idea,.vscode,coverage,.cache,target,bin,obj,.gradle,vendor',
  discover_root: '',
  discover_max_depth: '2',
  discover_stop_at_repo: '1',
  discover_include_non_git: '0',
  night_enabled: '0',
  night_start: '23:00',
  night_end: '07:00',
  night_interval_min: '60',
  night_max_parallel: '2',
  night_task_timeout_min: '20',
  night_channel: 'manual',
  night_analyze_enabled: '0',
  rulesync_check_interval_min: '30',
  memory_tool_tab: '',
  memory_scan_interval_min: '60',
  dispatch_channel: 'manual',
  cli_command: '',
  harness_default: '',
  harness_config: '',
  cli_timeout_min: '20',
  api_base_url: '',
  api_model: '',
  api_timeout_min: '10',
  // ---- 跨机协作（LAN Peer，契约 §4）----
  peer_enabled: '0',
  peer_port: '8788',
  peer_name: '',
  peer_sync_interval_sec: '5',
  peer_pair_ttl_min: '5',
  peer_max_event_kb: '64',
  // ---- 团队权限：局域网访问是否必须登录团队成员账号 ----
  team_require_login: '0'
};

const SENSITIVE_KEYS = ['api_key'];

// 目标队列的合法状态与优先级（与 docs/02-数据字典.md 2.5 节一致）
const QUEUE_STATUS = ['draft', 'evaluated', 'confirmed', 'doing', 'dismissed'];
const QUEUE_PRIORITY = ['P0', 'P1', 'P2'];
// 用户反馈（v2.1）：正文长度上限，与前端 #fbContent 的 maxlength 保持一致
const FEEDBACK_MAX = 2000;

// ---------------- 工具 ----------------
function ok(res, data) { json(res, 200, { ok: true, data: data === undefined ? null : data }); }
function fail(res, msg, code = 400) { json(res, code, { ok: false, error: msg }); }
function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

async function readBody(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

// ---------------- 设置读写 ----------------
async function getSettings(app) {
  const rows = await app.store.read('settings');
  const out = Object.assign({}, DEFAULT_SETTINGS);
  for (const r of rows) {
    if (r.key && !SENSITIVE_KEYS.includes(r.key)) out[r.key] = r.value;
  }
  // 模板类：CSV 中可能存了，但也允许默认
  for (const k of ['prompt_continue', 'prompt_implement', 'prompt_review']) {
    const hit = rows.find(r => r.key === k);
    if (hit && hit.value) out[k] = hit.value;
  }
  // 本地覆盖（含密钥）
  const local = app.configLocal || {};
  if (local.apiKey) out.api_key = local.apiKey;
  return out;
}

async function saveSettings(app, patch) {
  const now = nowStr();
  // 批量 upsert：原先每键一次 upsert，而每次 upsert 都是「读整表 → 序列化 → fsync → rename」。
  // 保存一次设置约 20 个键 = 20 次 settings.csv 全表重写，合并后是 1 次。
  const entries = [];
  for (const [k, v] of Object.entries(patch || {})) {
    if (SENSITIVE_KEYS.includes(k)) continue; // 走 config.local.json
    entries.push({ key: k, value: String(v), updated_at: now });
  }
  if (entries.length) await app.store.upsertMany('settings', 'key', entries);
  // 敏感项写本地文件
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'api_key')) {
    await writeLocalConfig(app, { apiKey: String(patch.api_key || '') });
  }
  // 失效调度器的提示词缓存：settingsCache 若不刷新，夜间/调度派发永远用**启动时**的模板，
  // 而 GET /api/tasks/:id/prompt 走实时 getSettings —— 同一任务两个入口结果不一致，且不报错。
  // （app.refreshSettingsCache 由 server.js 挂载；此处守卫是因为该函数在服务装配早期可能尚未挂上。）
  if (typeof app.refreshSettingsCache === 'function') await app.refreshSettingsCache();
  return getSettings(app);
}

/**
 * 敏感键打码（原对象原地修改并返回）。
 * 所有「把设置回给前端」的出口都该走它 —— 手写 mask 曾经漏过一处：
 * /api/bootstrap 直接把 getSettings() 的结果下发，而 getSettings 会把 config.local.json
 * 里的 apiKey 塞进 out.api_key → 明文密钥被发给任何能读该接口的页面
 * （CORS 对本机任意端口与整个内网段都放行，见 server.js isAllowedOrigin）。
 * 收敛成一个函数后，这种"漏打码"不会再有第二个现场。
 */
function maskSettings(s) {
  if (s && s.api_key) s.api_key = maskKey(s.api_key);
  return s;
}

/** 读设置并打码：GET 类出口（bootstrap、settings）一律用它 */
async function publicSettings(app) {
  return maskSettings(await getSettings(app));
}

async function writeLocalConfig(app, patch) {
  // 打包后 app.rootDir 指向只读的 app.asar，必须写 configDir（桌面壳注入的可写目录）
  const file = path.join(app.configDir || app.rootDir, 'config.local.json');
  let cur = {};
  try { cur = JSON.parse(await fsp.readFile(file, 'utf8')); } catch (e) { cur = {}; }
  cur = Object.assign(cur, patch);
  await fsp.writeFile(file, JSON.stringify(cur, null, 2), 'utf8');
  app.configLocal = cur;
}

/** 把扁平设置同步进内存 config（供 scanner / scheduler 使用） */
async function syncConfig(app) {
  const s = await getSettings(app);
  app.config.scan = {
    enabled: toBool(s.scan_enabled),
    intervalMin: toInt(s.scan_interval_min, 30),
    maxFiles: toInt(s.scan_max_files, 20000),
    maxDepth: toInt(s.scan_max_depth, 8),
    exclude: s.scan_exclude
  };
  app.config.night = {
    enabled: toBool(s.night_enabled),
    start: s.night_start,
    end: s.night_end,
    intervalMin: toInt(s.night_interval_min, 60),
    maxParallel: toInt(s.night_max_parallel, 2),
    taskTimeoutMin: toInt(s.night_task_timeout_min, 20),
    channel: s.night_channel,
    analyzeEnabled: toBool(s.night_analyze_enabled)
  };
  app.config.dispatch = {
    channel: s.dispatch_channel,
    cliCommand: s.cli_command,
    cliTimeoutMin: toInt(s.cli_timeout_min, 20),
    apiBaseUrl: s.api_base_url,
    apiModel: s.api_model,
    apiTimeoutMin: toInt(s.api_timeout_min, 10)
  };
  app.config.harness = harnessHub.readConfig(s);
  app.config.ui = { theme: s.theme, density: s.density };
  app.config.rulesync = {
    checkIntervalMin: toInt(s.rulesync_check_interval_min, 30)
  };
  app.config.memory = {
    scanIntervalMin: toInt(s.memory_scan_interval_min, 60)
  };
  return app.config;
}

// ---------------- 示例数据 ----------------
async function seedDemo(app) {
  const projects = await app.store.read('projects');
  if (projects.length > 0) return false;
  const now = nowStr();
  const today = todayStr();
  // 示例项目指向真实存在的目录：打包后 rootDir 在 asar 内，扫描会失败
  const root = app.sampleDir || app.rootDir;

  // 示例团队：个人工作视图首次打开即可看到「团队 → 项目 → 待办/下一步」的分组
  const teamA = await app.store.upsert('teams', 'name', '核心研发', {
    id: '', name: '核心研发', description: '控制台与前后端模块的日常研发',
    role: 'owner', is_demo: 1, created_at: now, updated_at: now
  });
  const teamB = await app.store.upsert('teams', 'name', '文档与个人项目', {
    id: '', name: '文档与个人项目', description: '文档沉淀与长期维护',
    role: 'member', is_demo: 1, created_at: now, updated_at: now
  });

  const demoProjects = [
    {
      name: 'Projennial · 年轮控制台本体',
      folder_path: root,
      repo_url: '', repo_type: 'git', category: '工具开发', tags: '控制台,Node',
      priority: 'P0', status: 'active',
      goal: '给 AI 时代写出来的项目做长期照料：记住、看清、照料、接力',
      next_action: '把年轮品牌落到界面与说明文档，然后继续跑通扫描-检索-派发全链路',
      team_id: teamA.id
    },
    {
      name: '示例·服务端模块',
      folder_path: path.join(root, 'server'),
      repo_url: '', repo_type: 'none', category: '工具开发', tags: '示例,后端',
      priority: 'P1', status: 'active',
      goal: '服务端扫描与调度能力稳定可靠',
      next_action: '补充异常路径的单元测试',
      team_id: teamA.id
    },
    {
      name: '示例·前端模块',
      folder_path: path.join(root, 'web'),
      repo_url: '', repo_type: 'none', category: '工具开发', tags: '示例,前端',
      priority: 'P1', status: 'active',
      goal: '年轮品牌主题落地，7 套主题可用',
      next_action: '校验品牌主视觉与移动端底部 Tab、按钮点击区域',
      team_id: teamA.id
    },
    {
      name: '示例·项目文档体系',
      folder_path: path.join(root, 'docs'),
      repo_url: '', repo_type: 'none', category: '文档', tags: '示例,文档',
      priority: 'P2', status: 'paused',
      goal: '方案、界面设计、数据字典三份文档协同',
      next_action: '补充测试报告章节',
      team_id: teamB.id
    }
  ].map(p => Object.assign({
    id: '', scan_enabled: 1, is_demo: 1, created_at: now, updated_at: now
  }, p));

  const created = [];
  for (const p of demoProjects) {
    const row = await app.store.upsert('projects', 'name', p.name, p);
    created.push(row);
  }

  const d = new Date();
  const dayOffset = (n) => { const x = new Date(d); x.setDate(x.getDate() + n); return fmtDate(x); };

  const tasks = [
    {
      project_id: created[0].id, title: '跑通夜间调度模拟执行', type: 'requirement', priority: 'P0',
      status: 'todo', goal: '验证夜间调度器能正确扫描并派发任务', acceptance: '产生一条 night_runs 记录且任务被处理',
      due: dayOffset(-2), model_hint: '', complexity: 2
    },
    {
      project_id: created[0].id, title: '完成前端主题切换', type: 'requirement', priority: 'P1',
      status: 'doing', goal: '7 套主题在深色/浅色下都可读', acceptance: '切换即时生效、刷新后保持、移动端正常',
      due: today, model_hint: '', complexity: 2
    },
    {
      project_id: created[1].id, title: '补充异常路径测试', type: 'requirement', priority: 'P2',
      status: 'todo', goal: '坏 CSV、坏路径、超长字段不崩溃', acceptance: '所有异常返回明确错误而非 500',
      due: dayOffset(2), model_hint: '', complexity: 3
    },
    {
      project_id: created[2].id, title: '移动端适配检查', type: 'bug', priority: 'P1',
      status: 'blocked', goal: '底部 Tab 与 44px 点击区域达标', acceptance: 'iPhone Safari 下不缩放、可点',
      due: dayOffset(-1), model_hint: '', complexity: 1
    },
    {
      project_id: created[3].id, title: '补充测试报告章节', type: 'other', priority: 'P2',
      status: 'done', goal: '把测试结果沉淀进 docs/04', acceptance: '报告含环境、用例、结果、修复项',
      due: dayOffset(-5), model_hint: '', complexity: 1
    }
  ].map(t => Object.assign({ id: '', is_demo: 1, run_count: 0, created_at: now, updated_at: now }, t));

  await app.store.append('tasks', tasks);
  return true;
}

// ---------------- 派发 ----------------
/**
 * 派发一次 AI / CLI 任务：把「设置 → 派发参数」的样板收敛到一处。
 *
 * 为什么抽出来（两条都是实打实的重复）：
 *  1. 同一份 14 行的 dispatcher.dispatch({...}) 参数组装在本文件里抄了 4 遍
 *     （项目分析 / 架构梳理 / 任务派发 / 队列评估）。改一个字段（比如超时兜底值）
 *     要同步改 4 处，漏一处就表现为「某个入口的行为和别处不一致」，且不报错。
 *  2. 这 4 处原来都套了一层 app.withCtx((ctx) => dispatcher.dispatch(...))。
 *     withCtx 会读整张 tasks 表 + scans 表、还各建一张索引 Map —— 而 dispatcher
 *     根本不接收它（dispatcher 要的是自己的 dispatch 参数对象，ctx 形参被丢弃），
 *     等于每次派发白读两张表。真正需要 withCtx 的是扫描（scanner.scanAll /
 *     scanProject），那些调用保持原样。
 *
 * @param {Object} app
 * @param {Object} settings getSettings(app) 的结果
 * @param {Object} opts { channel, prompt, cwd, project, task }
 * @returns {Promise<Object>} dispatcher.dispatch 的结果
 */
function dispatchOnce(app, settings, opts) {
  return dispatcher.dispatch({
    channel: opts.channel,
    prompt: opts.prompt,
    cwd: opts.cwd,
    project: opts.project || null,
    task: opts.task || null,
    config: app.config,
    configLocal: app.configLocal,
    apiKey: (app.configLocal || {}).apiKey,
    cliCommand: opts.cliCommand !== undefined ? opts.cliCommand : settings.cli_command,
    apiBaseUrl: settings.api_base_url,
    apiModel: settings.api_model,
    timeoutMin: toInt(settings.cli_timeout_min, 20)
  });
}

// ---------------- 已连接 Harness 工具 ----------------
/** 把探测结果、插件连接与用户配置合并成前端可直接展示的一项。 */
function decorateHarnessItem(it, cfg) {
  const id = String(it.id || '');
  const tool = (cfg.tools && cfg.tools[id]) || {};
  const plugin = harnessHub.pluginSummary(id);
  const templates = Array.isArray(it.templates) ? it.templates : [];
  const configuredCmd = String(tool.cmd || '').trim();
  const defaultCmd = templates[0] && templates[0].cmd ? String(templates[0].cmd) : '';
  const pluginExec = !!(plugin && plugin.execute);
  const hasCli = !!it.installed || !!configuredCmd;
  return Object.assign({}, it, {
    templates,
    installed: !!it.installed,
    connected: !!it.installed || !!plugin,
    plugin,
    pluginConnected: !!plugin,
    pluginCanExecute: pluginExec,
    canExecute: hasCli || pluginExec,
    enabled: tool.enabled !== undefined ? tool.enabled : true,
    command: configuredCmd || defaultCmd,
    configuredCommand: configuredCmd,
    isDefault: cfg.default === id,
    sources: [it.installed ? 'cli' : '', plugin ? 'plugin' : ''].filter(Boolean)
  });
}

async function buildHarnessItems(settings) {
  const cfg = harnessHub.readConfig(settings);
  const list = (await harness.detectAll()).map((it) => decorateHarnessItem(it, cfg));
  const seen = new Set(list.map((x) => x.id));
  for (const conn of harnessHub.listConnections()) {
    if (seen.has(conn.id)) continue;
    seen.add(conn.id);
    list.push(decorateHarnessItem({
      id: conn.id,
      name: conn.name || conn.id,
      vendor: conn.plugin || 'Projennial 插件',
      docs: '',
      stdin: false,
      inline: true,
      installed: false,
      version: conn.version || '',
      status: 'plugin',
      templates: []
    }, cfg));
  }
  return { cfg, items: list };
}

/**
 * 以指定 Harness 执行一次任务：
 *  - 已连接且声明可执行的插件优先（拉取任务协议；超时且有 CLI 时回退 CLI）；
 *  - 否则走本机 CLI 模板（已安装 CLI 或用户在设置里填写的自定义命令模板）。
 */
async function runHarnessTask(app, settings, harnessId, opts) {
  const o = opts || {};
  const id = String(harnessId || '').trim();
  const startedAt = nowStr();
  const t0 = Date.now();
  const cfg = harnessHub.readConfig(settings);
  const tool = (cfg.tools && cfg.tools[id]) || {};
  if (!id) {
    return { ok: false, channel: 'harness', harness: '', startedAt, finishedAt: nowStr(), durationMs: 0, output: '', error: '未选择 Harness 工具' };
  }
  if (tool.enabled === false) {
    return { ok: false, channel: 'harness', harness: id, startedAt, finishedAt: nowStr(), durationMs: Date.now() - t0, output: '', error: '该 Harness 工具已在设置中停用' };
  }
  const def = harness.HARNESS_DEFS.find((d) => d.id === id) || null;
  let probed = null;
  if (def) { try { probed = await harness.probeById(id); } catch (e) { probed = null; } }
  const name = (probed && probed.name) || (def && def.name) || (harnessHub.pluginSummary(id) || {}).displayName || (harnessHub.pluginSummary(id) || {}).name || id;
  const templates = (probed && Array.isArray(probed.templates) && probed.templates.length)
    ? probed.templates
    : (harness.defaultTemplate(id) ? [harness.defaultTemplate(id)] : []);
  const configuredCmd = String(tool.cmd || '').trim();
  const cmd = configuredCmd || (templates[0] && templates[0].cmd ? String(templates[0].cmd) : '');
  const hasCli = !!(probed && probed.installed) || !!configuredCmd;

  if (harnessHub.pluginExecutable(id)) {
    const job = harnessHub.enqueueJob(id, {
      prompt: o.prompt || '',
      cwd: o.cwd || '',
      taskId: (o.task && o.task.id) || '',
      taskTitle: (o.task && o.task.title) || '',
      projectName: (o.project && o.project.name) || '',
      sessionId: (o.task && o.task.session_id) || '',
      style: o.style || ''
    });
    const ack = await harnessHub.waitJob(job, 6000);
    if (ack) {
      const output = ack.output || (ack.ok ? ('已在 ' + name + ' 插件中启动执行' + (ack.sessionId ? '（会话 ' + ack.sessionId + '）' : '')) : '');
      return {
        ok: !!ack.ok,
        channel: 'plugin',
        harness: id,
        harnessName: name,
        startedAt,
        finishedAt: nowStr(),
        durationMs: Date.now() - t0,
        output,
        error: ack.ok ? '' : (ack.error || '插件执行失败'),
        sessionId: ack.sessionId || '',
        workspaceId: ack.workspaceId || '',
        workspacePath: ack.workspacePath || '',
        workspaceTitle: ack.workspaceTitle || '',
        reusedSession: !!ack.reusedSession,
        alreadyRunning: !!ack.alreadyRunning
      };
    }
    harnessHub.cancelJob(job.id);
    if (!hasCli || !cmd) {
      return {
        ok: false, channel: 'plugin', harness: id, harnessName: name,
        startedAt, finishedAt: nowStr(), durationMs: Date.now() - t0, output: '',
        error: '已连接的「' + name + '」插件没有响应执行请求：请确认对应 Harness 窗口已打开，或在「设置 → Harness 工具」中为该工具配置 CLI 命令模板。'
      };
    }
  }

  if (!hasCli || !cmd) {
    return {
      ok: false, channel: 'cli', harness: id, harnessName: name,
      startedAt, finishedAt: nowStr(), durationMs: Date.now() - t0, output: '',
      error: '「' + name + '」未连接：未检测到可用的 CLI 命令模板，请在「设置 → Harness 工具」中配置命令模板或连接对应的年轮插件。'
    };
  }
  const r = await dispatchOnce(app, settings, {
    channel: 'cli',
    prompt: o.prompt || '',
    cwd: o.cwd,
    project: o.project || null,
    task: o.task || null,
    cliCommand: cmd
  });
  return Object.assign({}, r, { harness: id, harnessName: name });
}

// ---------------- 项目分析（v1.8）----------------
/**
 * 对单个项目做一次结构化分析（软件 / 功能 / 安全 / 效率 / 指标）。
 * manual 通道只生成提示词、不落库；cli / api 通道派发执行并把结果 upsert 进 analyses 表。
 * @returns {Promise<{prompt?:string, channel:string, record:Object|null, result?:Object}>}
 */
async function analyzeProject(app, project, channel, settings) {
  const ctxVars = promptLib.buildVars(project, null);
  const context = await analyzer.collectContext(project, app.config);
  const prompt = analyzer.buildPrompt(project, ctxVars, context);
  if (channel === 'manual') return { prompt, channel, record: null };

  const res2 = await dispatchOnce(app, settings, {
    channel, prompt, cwd: project.folder_path, project, task: null
  });
  const parsed = analyzer.parseAnalysis(res2.output || '');
  const okRun = !!(res2.ok && parsed);
  const now = nowStr();
  const existing = (await app.store.read('analyses')).filter(r => r.project_id === project.id)
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0];
  const fields = analyzer.normalizeAnalysis(parsed || {});
  const record = Object.assign({
    id: existing ? existing.id : newId(),
    project_id: project.id,
    status: okRun ? 'done' : 'failed',
    raw: trunc(res2.output || '', 64 * 1024),
    channel,
    error: okRun ? '' : (res2.error || (res2.ok ? 'AI 输出无法解析为结构化 JSON（需含 software/functionality/security/efficiency 字段）' : '派发执行失败')),
    created_at: existing ? existing.created_at : now,
    updated_at: now
  }, fields);
  await app.store.upsert('analyses', 'project_id', project.id, record);
  return { record, result: res2, prompt };
}

/** 批量分析（夜间调度用）：逐个 try/catch，失败不抛，结果收在返回数组里 */
async function analyzeAll(app, projects, channel) {
  const settings = await getSettings(app);
  const limit = Math.max(1, toInt((app.config.night && app.config.night.maxParallel) || 2, 2));
  return mapLimit(projects, limit, async (project) => {
    try {
      const r = await analyzeProject(app, project, channel, settings);
      const ok = !!(r && r.record && r.record.status === 'done');
      return { id: project.id, name: project.name, ok, error: ok ? '' : ((r && r.record && r.record.error) || '分析失败') };
    } catch (e) {
      return { id: project.id, name: project.name, ok: false, error: String((e && e.message) || e) };
    }
  });
}

/**
 * rulesync 的执行上下文。homeDir 走 app.ruleSyncHome（默认真实用户目录；
 * PM_RULESYNC_HOME 环境变量可整体重定向到沙箱，测试专用），getProjects
 * 是 zcode-memory 目标的「受管项目清单」输入。
 */
function ruleSyncCtx(app) {
  return {
    store: app.store,
    dataDir: app.dataDir,
    homeDir: app.ruleSyncHome,
    getProjects: () => app.store.read('projects'),
    log: app.log
  };
}

/** 把一次盘点结果写到 memory_sources（M12.3）：只记路径/哈希/条目数，不存正文 */
async function persistMemorySources(app, snap) {
  try {
    const home = snap.homeDir || process.env.PM_MEMORY_HOME || os.homedir();
    const now = nowStr();
    const rows = [];
    for (const l of snap.locations || []) {
      if (l.kind === 'sessions') continue;
      const key = l.id + '|' + (l.projectId || '');
      const id = crypto.createHash('sha1').update(key).digest('hex').slice(0, 32);
      let fileHash = '';
      if (l.path && (l.format === 'markdown')) {
        const abs = l.path.startsWith('~') ? path.join(home, l.path.slice(1)) : l.path;
        try {
          if (fs.statSync(abs).isFile()) fileHash = crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex');
        } catch (e) { fileHash = ''; }
      }
      rows.push({
        id: id, tool: (l.consumers || [])[0] || '', location_id: l.id,
        project_id: l.projectId || '', scope: l.scope || '', path: l.path || '',
        exists: l.exists ? '1' : '0', item_count: String(l.itemCount || 0),
        file_hash: fileHash, scanned_at: now
      });
    }
    if (rows.length) await app.store.upsertMany('memory_sources', 'id', rows);
  } catch (e) {
    app.log && app.log('记忆来源缓存写入失败：' + String((e && e.message) || e));
  }
}

// ---------------- 灵感捕捉（v1.9）----------------
function normalizeAiInfo(x) {
  const a = x && typeof x === 'object' ? x : {};
  return {
    available: !!a.available,
    channel: String(a.channel || 'dsh'),
    provider: String(a.provider || ''),
    model: String(a.model || ''),
    label: String(a.label || (a.available ? 'DSH' : 'DSH · 不可用')),
    reason: String(a.reason || '')
  };
}

/**
 * 当前可用的 DSH 灵感 AI 提供者：
 *   1. 内嵌模式下由 createServer({ inspirationAi }) 注入的 app.inspirationAi；
 *   2. DSH 桌面客户端模式下，读取 DSH 插件发布在本机回环的模型桥（dshBridge）。
 */
function activeInspirationAi(app) {
  if (app.inspirationAi) return app.inspirationAi;
  try { if (dshBridge.readDescriptor()) return dshBridge.provider(); } catch (e) { /* 读不到桥就回退 */ }
  return null;
}

/** 当前灵感 AI 后端：DSH 注入/本机桥接优先，否则回退到现有 api/cli 派发通道 */
async function inspirationAiInfo(app, settings) {
  const provider = activeInspirationAi(app);
  if (provider) {
    try {
      return normalizeAiInfo(await provider.info());
    } catch (e) {
      return normalizeAiInfo({ available: false, channel: 'dsh', label: 'DSH · 不可用', reason: String((e && e.message) || e) });
    }
  }
  const s = settings || await getSettings(app);
  const channel = String(s.dispatch_channel || 'manual');
  if (channel === 'api') {
    const missing = [];
    if (!String(s.api_base_url || '').trim()) missing.push('API 地址');
    if (!String(s.api_model || '').trim()) missing.push('模型名');
    if (!String(s.api_key || '').trim()) missing.push('API Key');
    const model = String(s.api_model || '').trim();
    return {
      available: missing.length === 0,
      channel: 'api',
      provider: '',
      model,
      label: missing.length ? 'API · 未配置完整' : 'API · ' + model,
      reason: missing.length ? 'API 通道缺少：' + missing.join('、') : ''
    };
  }
  if (channel === 'cli') {
    const cmd = String(s.cli_command || '').trim();
    return {
      available: !!cmd,
      channel: 'cli',
      provider: '',
      model: '',
      label: cmd ? 'CLI · 已配置' : 'CLI · 未配置',
      reason: cmd ? '' : 'CLI 通道缺少命令模板，请在「设置 → AI 派发」中配置'
    };
  }
  return {
    available: false,
    channel: 'manual',
    provider: '',
    model: '',
    label: '未配置自动解析',
    reason: '当前为仅生成（manual）模式：请到「设置 → AI 派发」配置 API / CLI 通道，或在 DSH 插件内使用当前 DSH 模型'
  };
}

async function callInspirationAi(app, settings, prompt, info) {
  if (info.channel === 'dsh') {
    const provider = activeInspirationAi(app);
    if (!provider || typeof provider.generate !== 'function') {
      return { ok: false, text: '', output: '', error: '未注入 DSH AI 桥', channel: 'dsh', provider: info.provider, model: info.model, durationMs: 0 };
    }
    let r = null;
    try { r = await provider.generate(prompt); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    const text = String(r && r.text !== undefined && r.text !== null ? r.text : ((r && r.output) || ''));
    return {
      ok: !!(r && r.ok) && !!text.trim(),
      text,
      output: text,
      error: !!(r && r.ok) && !text.trim() ? 'AI 未返回文本内容' : String((r && r.error) || ''),
      channel: 'dsh',
      provider: String((r && r.provider) || info.provider || ''),
      model: String((r && r.model) || info.model || ''),
      durationMs: toInt(r && r.durationMs, 0)
    };
  }

  const channel = info.channel;
  if (channel !== 'api' && channel !== 'cli') {
    return { ok: false, text: '', output: '', error: info.reason || 'AI 通道不可用', channel, provider: '', model: '', durationMs: 0 };
  }
  const r = await dispatcher.dispatch({
    channel,
    prompt,
    // 归类阶段不把被管理项目的目录交给 CLI，避免工具在真实项目里行动
    cwd: app.rootDir,
    project: null,
    task: null,
    config: app.config,
    configLocal: app.configLocal,
    apiKey: (app.configLocal || {}).apiKey,
    cliCommand: settings.cli_command,
    apiBaseUrl: settings.api_base_url,
    apiModel: settings.api_model,
    timeoutMin: channel === 'api' ? toInt(settings.api_timeout_min, 10) : toInt(settings.cli_timeout_min, 20)
  });
  const text = String((r && r.output) || '');
  return {
    ok: !!(r && r.ok) && !!text.trim(),
    text,
    output: text,
    error: (r && r.ok) && !text.trim() ? 'AI 未返回文本内容' : String((r && r.error) || ''),
    channel,
    provider: '',
    model: channel === 'api' ? String(settings.api_model || '') : '',
    durationMs: toInt(r && r.durationMs, 0)
  };
}

async function readInspirationRecords(app, opts) {
  const o = opts || {};
  const [records, items, tasks, notes, projects] = await Promise.all([
    app.store.read('inspirations'), app.store.read('inspiration_items'),
    app.store.read('tasks'), app.store.read('project_notes'), app.store.read('projects')
  ]);
  const pmap = new Map(projects.map(p => [String(p.id), p.name]));
  const taskMap = new Map(tasks.map(t => [String(t.id), t]));
  const noteMap = new Map(notes.map(n => [String(n.id), n]));
  const byInsp = new Map();
  for (const it of items) {
    const k = String(it.inspiration_id);
    const target = it.kind === 'note' ? noteMap.get(String(it.target_id)) : taskMap.get(String(it.target_id));
    const row = Object.assign({}, it, {
      project_name: pmap.get(String(it.project_id)) || '(项目已删除)',
      target_exists: !!target,
      target_status: target && it.kind !== 'note' ? String(target.status || '') : ''
    });
    if (!byInsp.has(k)) byInsp.set(k, []);
    byInsp.get(k).push(row);
  }
  // 按创建时间倒序；同一秒内后写入的记录排前面
  let list = records.slice().reverse().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  if (o.projectId) list = list.filter(r => (byInsp.get(String(r.id)) || []).some(it => String(it.project_id) === String(o.projectId)));
  if (o.limit) list = list.slice(0, o.limit);
  return list.map(r => Object.assign({}, r, { items: byInsp.get(String(r.id)) || [] }));
}

async function recoverStaleInspirations(store) {
  const rows = await store.read('inspirations');
  const stale = rows.filter(r => r.status === 'analyzing');
  if (!stale.length) return 0;
  const items = await store.read('inspiration_items');
  for (const r of stale) {
    const hasItems = items.some(it => it.inspiration_id === r.id);
    if (hasItems) {
      await store.update('inspirations', x => x.id === r.id, {
        status: 'done', error: '', summary: r.summary || '已恢复上次未完成的归档', updated_at: nowStr()
      });
    } else {
      await store.update('inspirations', x => x.id === r.id, {
        status: 'failed', error: '解析中断（服务重启），可重试', raw_output: r.raw_output || '', updated_at: nowStr()
      });
    }
  }
  return stale.length;
}

/**
 * 调 AI → 解析 → 全量校验 → 一次性写入。失败返回 { ok:false, error, code } 并已把记录标为 failed。
 */
async function runInspirationStage(app, record, projects, info, settings) {
  const prompt = inspiration.buildPrompt(record.raw_text, projects, { projectId: record.requested_project_id });
  let ai;
  try {
    ai = await callInspirationAi(app, settings, prompt, info);
  } catch (e) {
    ai = { ok: false, text: '', output: '', error: String((e && e.message) || e), channel: info.channel, provider: info.provider, model: info.model };
  }
  const rawOutput = trunc(ai.text || ai.output || '', 64 * 1024);
  const meta = {
    channel: ai.channel || info.channel || '',
    provider: ai.provider || info.provider || '',
    model: ai.model || info.model || ''
  };

  async function markFailed(msg) {
    await app.store.update('inspirations', r => r.id === record.id, Object.assign({
      status: 'failed', summary: '', raw_output: rawOutput, error: trunc(String(msg || '解析失败'), 2000), updated_at: nowStr()
    }, meta));
  }

  if (!ai.ok) {
    const msg = 'AI 解析失败：' + String(ai.error || '未知原因');
    await markFailed(msg);
    return { ok: false, error: msg, code: 502 };
  }

  const parsed = inspiration.parseResult(ai.text);
  const validated = inspiration.validateResult(parsed, projects, record.requested_project_id);
  if (!validated.ok) {
    const msg = 'AI 归类结果无效：' + validated.error;
    await markFailed(msg);
    return { ok: false, error: msg, code: 422 };
  }

  const now = nowStr();
  const tasks = [];
  const notes = [];
  const itemRows = [];
  for (const it of validated.items) {
    const targetId = newId();
    if (it.kind === 'note') {
      notes.push({
        id: targetId, project_id: it.project_id, title: it.title, content: it.detail,
        source_inspiration_id: record.id, created_at: now, updated_at: now
      });
    } else {
      tasks.push({
        id: targetId, project_id: it.project_id, title: it.title, type: it.task_type,
        priority: it.priority, status: 'todo', goal: it.detail, acceptance: it.acceptance,
        due: '', model_hint: '', complexity: 0, dispatch_channel: '', session_id: '',
        last_run_at: '', last_result: '', run_count: 0, is_demo: 0, created_at: now, updated_at: now
      });
    }
    itemRows.push({
      id: newId(), inspiration_id: record.id, project_id: it.project_id, kind: it.kind,
      target_id: targetId, title: it.title, detail: it.detail, priority: it.priority,
      task_type: it.task_type, acceptance: it.acceptance, reason: it.reason, created_at: now
    });
  }

  try {
    if (tasks.length) await app.store.append('tasks', tasks);
    if (notes.length) await app.store.append('project_notes', notes);
    await app.store.append('inspiration_items', itemRows);
    await app.store.update('inspirations', r => r.id === record.id, Object.assign({
      status: 'done', summary: validated.summary, raw_output: rawOutput, error: '', updated_at: nowStr()
    }, meta));
  } catch (e) {
    // 全有或全无：回滚本次已写入的列表与映射
    await app.store.remove('inspiration_items', r => r.inspiration_id === record.id).catch(() => { });
    if (tasks.length) {
      const ids = new Set(tasks.map(t => t.id));
      await app.store.remove('tasks', r => ids.has(r.id)).catch(() => { });
    }
    if (notes.length) {
      const ids = new Set(notes.map(n => n.id));
      await app.store.remove('project_notes', r => ids.has(r.id)).catch(() => { });
    }
    const msg = '写入灵感归档失败：' + String((e && e.message) || e);
    await markFailed(msg).catch(() => { });
    return { ok: false, error: msg, code: 500 };
  }

  const fresh = (await app.store.read('inspirations')).find(r => r.id === record.id);
  return { ok: true, record: fresh, items: itemRows };
}

// ---------------- 甘特图与会议纪要（v2.2） ----------------
// ---------------- 甘特图与会议纪要（v2.2） ----------------
async function readMeetingRecords(app, opts) {
  const o = opts || {};
  const [records, items, changes, tasks, projects] = await Promise.all([
    app.store.read('meetings'), app.store.read('meeting_items'), app.store.read('meeting_changes'),
    app.store.read('gantt_tasks'), app.store.read('projects')
  ]);
  const pmap = new Map(projects.map(p => [String(p.id), p.name]));
  const taskMap = new Map(tasks.map(t => [String(t.id), t]));
  const itemsBy = new Map();
  const changesBy = new Map();
  for (const it of items) {
    const k = String(it.meeting_id);
    if (!itemsBy.has(k)) itemsBy.set(k, []);
    itemsBy.get(k).push(it);
  }
  for (const c of changes) {
    const k = String(c.meeting_id);
    const target = c.action === 'create' ? null : taskMap.get(String(c.task_id));
    const row = Object.assign({}, c, {
      target_exists: c.action === 'create' ? true : !!target,
      target_title: target ? String(target.title || '') : String(c.title || '')
    });
    if (!changesBy.has(k)) changesBy.set(k, []);
    changesBy.get(k).push(row);
  }
  let list = records.slice().reverse().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  if (o.projectId) list = list.filter(r => String(r.project_id) === String(o.projectId));
  if (o.limit) list = list.slice(0, o.limit);
  return list.map(r => Object.assign({}, r, {
    project_name: pmap.get(String(r.project_id)) || '(项目已删除)',
    items: itemsBy.get(String(r.id)) || [],
    changes: changesBy.get(String(r.id)) || []
  }));
}

async function recoverStaleMeetings(store) {
  const rows = await store.read('meetings');
  const stale = rows.filter(r => r.status === 'analyzing');
  if (!stale.length) return 0;
  const items = await store.read('meeting_items');
  for (const r of stale) {
    const hasItems = items.some(it => String(it.meeting_id) === String(r.id));
    if (hasItems) {
      await store.update('meetings', x => x.id === r.id, {
        status: 'done', error: '', summary: r.summary || '已恢复上次未完成的提炼', updated_at: nowStr()
      });
    } else {
      await store.update('meetings', x => x.id === r.id, {
        status: 'failed', error: '提炼中断（服务重启），可重试', raw_output: r.raw_output || '', updated_at: nowStr()
      });
    }
  }
  return stale.length;
}

/**
 * 调 AI → 解析 → 全量校验 → 一次性写入结论与变更建议（待确认，不改甘特图）。
 * 失败返回 { ok:false, error, code } 并已把记录标为 failed。
 */
async function runMeetingStage(app, record, project, info, settings) {
  const tasks = (await app.store.read('gantt_tasks')).filter(t => String(t.project_id) === String(project.id));
  const prompt = gantt.buildPrompt(record, project, tasks);
  let ai;
  try {
    ai = await callInspirationAi(app, settings, prompt, info);
  } catch (e) {
    ai = { ok: false, text: '', output: '', error: String((e && e.message) || e), channel: info.channel, provider: info.provider, model: info.model };
  }
  const rawOutput = trunc(ai.text || ai.output || '', 64 * 1024);
  const meta = {
    channel: ai.channel || info.channel || '',
    provider: ai.provider || info.provider || '',
    model: ai.model || info.model || ''
  };
  async function markFailed(msg) {
    await app.store.update('meetings', r => r.id === record.id, Object.assign({
      status: 'failed', summary: '', raw_output: rawOutput, error: trunc(String(msg || '提炼失败'), 2000), updated_at: nowStr()
    }, meta));
  }
  if (!ai.ok) {
    const msg = 'AI 提炼失败：' + String(ai.error || '未知原因');
    await markFailed(msg);
    return { ok: false, error: msg, code: 502 };
  }
  const parsed = gantt.parseResult(ai.text);
  const validated = gantt.validateResult(parsed, record, project, tasks);
  if (!validated.ok) {
    const msg = 'AI 提炼结果无效：' + validated.error;
    await markFailed(msg);
    return { ok: false, error: msg, code: 422 };
  }
  const now = nowStr();
  const itemRows = validated.conclusions.map(c => ({
    id: newId(), meeting_id: record.id, project_id: project.id, kind: c.kind,
    title: c.title, detail: c.detail, evidence: c.evidence, created_at: now
  }));
  const changeRows = validated.changes.map(c => ({
    id: newId(), meeting_id: record.id, project_id: project.id, action: c.action,
    task_id: c.task_id || '', title: c.title || '', start_date: c.start_date || '', end_date: c.end_date || '',
    progress: c.action === 'create'
      ? String(c.progress === null || c.progress === undefined ? 0 : c.progress)
      : (c.action === 'update' ? (c.progress === null || c.progress === undefined ? '' : String(c.progress)) : ''),
    status: c.status || '', note: c.note || '', reason: c.reason || '', evidence: c.evidence || '',
    state: 'proposed', applied_at: '', result_task_id: '', before_json: '', after_json: '',
    created_at: now, updated_at: now
  }));
  try {
    if (itemRows.length) await app.store.append('meeting_items', itemRows);
    if (changeRows.length) await app.store.append('meeting_changes', changeRows);
    await app.store.update('meetings', r => r.id === record.id, Object.assign({
      status: 'done', summary: validated.summary, raw_output: rawOutput, error: '', updated_at: nowStr()
    }, meta));
  } catch (e) {
    await app.store.remove('meeting_items', r => r.meeting_id === record.id).catch(() => { });
    await app.store.remove('meeting_changes', r => r.meeting_id === record.id).catch(() => { });
    const msg = '写入会议纪要归档失败：' + String((e && e.message) || e);
    await markFailed(msg).catch(() => { });
    return { ok: false, error: msg, code: 500 };
  }
  const fresh = (await app.store.read('meetings')).find(r => r.id === record.id);
  return { ok: true, record: fresh, items: itemRows, changes: changeRows };
}

// ---------------- 用户反馈 → CloudBase 云函数（可选） ----------------
/**
 * 配置了 feedback.endpoint（config.default.json / config.local.json）或 PM_FEEDBACK_ENDPOINT 时，
 * POST /api/feedback 先把反馈送到 CloudBase HTTP 云函数（公网集中收集），成功后再写本机 feedback.csv。
 * 云端失败时返回 502 明确错误，不写本机记录（前端保留输入，可重试）。
 */
function feedbackSettings(app) {
  const cfg = Object.assign({}, (app && app.config && app.config.feedback) || {},
    (app && app.configLocal && app.configLocal.feedback) || {});
  // 环境变量优先级最高（测试 / 临时覆盖）；config.local.json 的 feedback 覆盖默认配置。
  return {
    endpoint: String(process.env.PM_FEEDBACK_ENDPOINT || cfg.endpoint || '').trim(),
    timeoutMs: Math.max(1000, Math.min(60000, toInt(cfg.timeoutMs, 30000)))
  };
}

function isTimeoutError(e) {
  const name = e && e.name;
  const msg = String((e && e.message) || e || '');
  return name === 'TimeoutError' || name === 'AbortError' || /aborted|timeout/i.test(msg);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * POST 到 CloudRun 反馈端点。CloudRun 闲置后会缩到 0：首次提交可能要等实例冷启动，
 * 固定 10s 超时曾在隔夜首次提交时准确卡在 10004ms（日志实证）。
 * 现在默认 30s 超时，并在超时/5xx 时重试一次（首个请求通常已经把实例唤醒）。
 */
async function forwardFeedbackToCloud(app, content, source) {
  const { endpoint, timeoutMs } = feedbackSettings(app);
  if (!endpoint) return { configured: false, ok: true };
  let lastError = '';
  let lastStatus = 0;
  let timedOut = false;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, source }),
        signal: AbortSignal.timeout(timeoutMs)
      });
      let j = null;
      try { j = await r.json(); } catch (e) { j = null; }
      if (r.ok && j && j.ok === true) return { configured: true, ok: true };
      lastStatus = r.status;
      lastError = String((j && j.error) || ('HTTP ' + r.status));
      if (attempt === 1 && r.status >= 500) {
        console.warn('[feedback] 云端提交 5xx，重试一次：' + lastError);
        await sleep(600);
        continue;
      }
      return { configured: true, ok: false, error: lastError };
    } catch (e) {
      lastError = String((e && e.message) || e);
      lastStatus = 0;
      timedOut = isTimeoutError(e);
      if (attempt === 1 && timedOut) {
        console.warn('[feedback] 云端提交超时（timeout=' + timeoutMs + 'ms，可能冷启动），正在重试一次');
        await sleep(800);
        continue;
      }
      break;
    }
  }
  if (timedOut) return { configured: true, ok: false, error: '云端反馈服务响应超时（可能正在唤醒服务），请稍后重试', timedOut: true };
  return { configured: true, ok: false, error: lastError };
}

// ---------------- 项目归属团队 / 项目组与排期字段 ----------------
/**
 * 校验并推导项目的团队、项目组、排期字段。
 * - 指定 group_id 时，团队自动跟随项目组所属团队；若同时指定了不一致的 team_id 则拒绝。
 * - 只修改 team_id 且原项目组不属于新团队时，自动解除项目组归属。
 * - 新建到项目组或换组且未指定 schedule_order 时，自动排到组内末尾。
 * @returns {{ok:boolean, error?:string, patch?:Object}}
 */
async function resolveProjectOrg(app, b, existing) {
  const cur = existing || {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const touched = has('team_id') || has('group_id') || has('schedule_enabled') || has('schedule_order');
  if (!existing && !touched) {
    return { ok: true, patch: { team_id: '', group_id: '', schedule_enabled: '1', schedule_order: '0' } };
  }
  const [teams, groups, projects] = await Promise.all([
    app.store.read('teams'), app.store.read('project_groups'), app.store.read('projects')
  ]);
  let teamId = has('team_id') ? String(b.team_id || '') : String(cur.team_id || '');
  let groupId = has('group_id') ? String(b.group_id || '') : String(cur.group_id || '');
  let group = null;
  if (groupId) {
    group = groups.find(g => String(g.id) === groupId);
    if (!group) return { ok: false, error: '项目组不存在' };
    if (!has('group_id') && has('team_id') && teamId !== String(group.team_id || '')) {
      groupId = '';
      group = null;
    } else if (has('group_id')) {
      if (has('team_id') && teamId && teamId !== String(group.team_id || '')) {
        return { ok: false, error: '项目组不属于所选团队' };
      }
      teamId = String(group.team_id || '');
    } else if (!teamId) {
      teamId = String(group.team_id || '');
    }
  }
  if (teamId && !teams.some(t => String(t.id) === teamId)) return { ok: false, error: '指定的团队不存在' };
  if (groupId && !teamId) return { ok: false, error: '项目组必须属于某个团队' };
  const patch = {};
  if (!existing || has('team_id') || has('group_id')) patch.team_id = teamId;
  const teamChanged = has('team_id') && teamId !== String(cur.team_id || '');
  if (!existing || has('group_id') || teamChanged) patch.group_id = groupId;
  if (has('schedule_enabled')) patch.schedule_enabled = schedule.scheduleEnabled({ schedule_enabled: b.schedule_enabled }) ? '1' : '0';
  else if (!existing) patch.schedule_enabled = '1';
  if (has('schedule_order')) {
    patch.schedule_order = String(Math.max(0, toInt(b.schedule_order, 0)));
  } else if (groupId && (!existing || String(cur.group_id || '') !== groupId)) {
    const max = projects.reduce((m, p) => (
      p.id !== cur.id && String(p.group_id || '') === groupId ? Math.max(m, toInt(p.schedule_order, 0)) : m
    ), 0);
    patch.schedule_order = String(max + 1);
  } else if (!existing) {
    patch.schedule_order = '0';
  }
  return { ok: true, patch };
}

// ---------------- 甘特图条目（v2.2：里程碑 / 当前遇到的问题）----------------
const GANTT_ITEM_KINDS = ['milestone', 'issue'];
const GANTT_ITEM_STATUS = { milestone: ['todo', 'doing', 'done', 'blocked'], issue: ['open', 'watching', 'resolved'] };
const GANTT_ISSUE_SEVERITY = ['high', 'medium', 'low'];

/** 严格校验 YYYY-MM-DD（含真实日历日期） */
function isGanttDate(v) {
  const s = String(v || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const y = Number(s.slice(0, 4)), m = Number(s.slice(5, 7)), d = Number(s.slice(8, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** 校验并规整甘特图条目输入；返回 { value } 或 { error } */
function prepareGanttItem(input, kind, existing) {
  const b = input && typeof input === 'object' ? input : {};
  const isNew = !existing;
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const out = {};
  if (isNew || has('title')) {
    const title = String(b.title === undefined || b.title === null ? '' : b.title).trim();
    if (!title) return { error: '标题不能为空' };
    if (title.length > 120) return { error: '标题不能超过 120 个字符' };
    out.title = title;
  }
  if (isNew || has('detail')) {
    out.detail = String(b.detail === undefined || b.detail === null ? '' : b.detail).trim().slice(0, 4000);
  }
  if (isNew || has('start_date')) {
    const s = String(b.start_date === undefined || b.start_date === null ? '' : b.start_date).trim();
    if (!s) return { error: kind === 'milestone' ? '请填写里程碑日期' : '请填写发现日期' };
    if (!isGanttDate(s)) return { error: '日期格式须为 YYYY-MM-DD' };
    out.start_date = s;
  }
  if (isNew || has('end_date')) {
    const e = String(b.end_date === undefined || b.end_date === null ? '' : b.end_date).trim();
    if (e && !isGanttDate(e)) return { error: '结束日期格式须为 YYYY-MM-DD' };
    out.end_date = e;
  }
  const start = isNew ? out.start_date : (has('start_date') ? out.start_date : String(existing.start_date || ''));
  const end = isNew ? out.end_date : (has('end_date') ? out.end_date : String(existing.end_date || ''));
  if (end && start && end < start) return { error: '结束日期不能早于开始日期' };
  if (isNew) {
    out.status = has('status') && String(b.status || '').trim() ? String(b.status).trim() : (kind === 'issue' ? 'open' : 'todo');
  } else if (has('status')) {
    if (!String(b.status || '').trim()) return { error: '状态不能为空' };
    out.status = String(b.status).trim();
  }
  const status = isNew ? out.status : (has('status') ? out.status : (String(existing.status || '') || (kind === 'issue' ? 'open' : 'todo')));
  if (!GANTT_ITEM_STATUS[kind].includes(status)) {
    return { error: kind === 'issue' ? '问题状态只能是 open / watching / resolved' : '里程碑状态只能是 todo / doing / done / blocked' };
  }
  if (isNew) out.status = status;
  if (kind === 'issue') {
    if (isNew) out.severity = has('severity') && String(b.severity || '').trim() ? String(b.severity).trim() : 'medium';
    else if (has('severity')) {
      if (!String(b.severity || '').trim()) return { error: '严重程度不能为空' };
      out.severity = String(b.severity).trim();
    }
    const sev = isNew ? out.severity : (has('severity') ? out.severity : (String(existing.severity || '') || 'medium'));
    if (!GANTT_ISSUE_SEVERITY.includes(sev)) return { error: '严重程度只能是 high / medium / low' };
    if (isNew) out.severity = sev;
  } else {
    out.severity = '';
  }
  if (isNew || has('owner')) {
    out.owner = String(b.owner === undefined || b.owner === null ? '' : b.owner).trim().slice(0, 80);
  }
  return { value: out };
}

// ---------------- 团队权限：路由 → 所需权限范围 ----------------
/**
 * 返回该请求可接受的权限条件（任一满足即可）；空数组表示不额外限制（已由其它逻辑处理）。
 * 读接口要求 view，写接口要求 edit；用户级覆盖已合并进 ctx.permissions。
 */
function permissionRequirement(method, pathname) {
  const write = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  const p = pathname;
  const need = (resource, action) => [{ resource: resource, action: action || (write ? 'edit' : 'view') }];
  const anyView = (list) => list.map(resource => ({ resource: resource, action: 'view' }));
  if (p === '/api/bootstrap' || p === '/api/health' || p === '/api/auth/login' || p === '/api/auth/logout' || p === '/api/auth/me') return [];
  if (p === '/api/update' || p === '/api/settings' || p.startsWith('/api/settings/')) return [];
  if (p === '/api/team' || p.startsWith('/api/team/')) return need('team');
  if (p.startsWith('/api/peer/')) return need('peer');
  if (p.startsWith('/api/memory/')) {
    if (method === 'GET') return need('memory', 'view');
    if (p === '/api/memory/sync/preview' || p === '/api/memory/sync/check') return need('memory', 'view');
    return need('memory', 'edit');
  }
  if (p.startsWith('/api/rules')) {
    if (p === '/api/rules/check' && method === 'POST') return need('rules', 'view');
    return need('rules');
  }
  if (p.startsWith('/api/feedback')) return need('feedback');
  if (p === '/api/consult') return anyView(['projects', 'tasks', 'inspiration', 'analysis', 'peer', 'dashboard']);
  if (p === '/api/night/runs') return need('settings', 'view');
  if (p === '/api/night/run') return need('settings', 'edit');
  if (p === '/api/export') return need('settings', 'view');
  if (p === '/api/import' || p === '/api/reset' || p === '/api/demo/clear') return need('settings', 'edit');
  if (p.startsWith('/api/harness')) return need('settings');
  if (p === '/api/system/pick-folder') return [{ resource: 'projects', action: 'edit' }, { resource: 'settings', action: 'edit' }];
  if (p === '/api/system/open-data-dir') return need('settings', write ? 'edit' : 'view');
  if (p === '/api/dashboard') return need('dashboard', 'view');
  if (p === '/api/projects' && method === 'GET') return anyView(['projects', 'tasks', 'inspiration', 'analysis', 'peer', 'dashboard']);
  if (p.startsWith('/api/projects')) {
    const seg = p.split('/').filter(Boolean);
    if (seg[2] && (seg[3] === 'architecture' || seg[3] === 'analysis')) return need('analysis');
    if (seg[2] && seg[3] === 'commits') return need('projects', 'view');
    if (method === 'GET') return anyView(['projects', 'tasks', 'inspiration', 'analysis', 'peer', 'dashboard']);
    return need('projects');
  }
  if (p === '/api/scan/all') return need('projects', 'edit');
  if (p.startsWith('/api/commits')) return need('projects', 'view');
  if (p === '/api/tasks' && method === 'GET') return anyView(['tasks', 'inspiration']);
  if (p.startsWith('/api/tasks') || p.startsWith('/api/queue')) return need('tasks');
  if (p.startsWith('/api/inspirations') || p.startsWith('/api/notes')) return need('inspiration');
  // 项目工作台相关模块（我的工作、团队与项目组排期、甘特图、会议纪要）统一归入「任务与队列」
  if (p.startsWith('/api/teams') || p.startsWith('/api/my-work') || p.startsWith('/api/groups') ||
      p.startsWith('/api/project-groups') || p.startsWith('/api/schedule') ||
      p.startsWith('/api/gantt') || p.startsWith('/api/meetings')) return need('tasks');
  return [];
}

/** 当前身份可见的设置：缺少 settings.view 时只保留界面偏好（主题 / 语言 / 导航顺序等） */
async function settingsForContext(app, ctx) {
  const s = await publicSettings(app);
  if (ctx && access.hasPermission(ctx.permissions, 'settings', 'view')) return s;
  const out = {};
  for (const k of access.PERSONAL_SETTING_KEYS) {
    if (Object.prototype.hasOwnProperty.call(s, k)) out[k] = s[k];
  }
  return out;
}


/** bootstrap 下的各表记录数：低权限用户只看到自己有查看权范围对应的计数 */
function visibleBootstrapCounts(counts, ctx) {
  if (access.hasPermission(ctx.permissions, 'settings', 'view')) return counts;
  const map = {
    projects: 'projects', commits: 'projects', scans: 'projects',
    tasks: 'tasks', feature_queue: 'tasks', teams: 'tasks', project_groups: 'tasks',
    gantt_tasks: 'tasks', gantt_changes: 'tasks', gantt_items: 'tasks',
    meetings: 'tasks', meeting_items: 'tasks', meeting_changes: 'tasks',
    rules: 'rules', rule_syncs: 'rules',
    memory_items: 'memory', memory_targets: 'memory', memory_sources: 'memory',
    memory_suggestions: 'memory', memory_health: 'memory',
    architectures: 'analysis', analyses: 'analysis',
    inspirations: 'inspiration', inspiration_items: 'inspiration', project_notes: 'inspiration',
    feedback: 'feedback', night_runs: 'settings', settings: 'settings', roles: 'team', users: 'team'
  };
  const out = {};
  for (const k of Object.keys(counts || {})) {
    const res = map[k];
    if (!res || !access.hasPermission(ctx.permissions, res, 'view')) continue;
    out[k] = counts[k];
  }
  return out;
}
// ---------------- 路由 ----------------
async function handle(req, res, app, urlObj) {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = decodeURIComponent(urlObj.pathname || '/');
  const seg = pathname.split('/').filter(Boolean); // ['api','projects','id']

  try {
    // ============ 健康检查 ============
    if (pathname === '/api/health') {
      return ok(res, {
        version: app.version,
        uptime: Math.round(process.uptime()),
        node: process.version,
        // rootDir 是只读的程序根（打包后是 asar 内路径），dataDir 才是 CSV 真正落盘的地方。
        // 两个都给：前端展示「数据目录」要用 dataDir，排查问题时 rootDir 也有用。
        rootDir: app.rootDir,
        dataDir: app.dataDir,
        time: nowStr()
      });
    }

    // ============ 认证（团队成员登录 / 退出 / 当前身份）============
    if (pathname === '/api/auth/login' && method === 'POST') {
      const b = await readBody(req);
      const r = await access.authenticateUser(app.store, b.username, b.password);
      if (r.error) return json(res, r.code || 401, { ok: false, error: r.error, needLogin: (r.code || 401) === 401 });
      const roles = await app.store.read('roles');
      const role = roles.find(x => String(x.id) === String(r.user.role_id));
      res.setHeader('Set-Cookie', access.sessionCookieHeader(r.user, app));
      return ok(res, { user: access.publicUser(r.user, role ? role.name : ''), permissions: access.effectivePermissions(roles, r.user) });
    }
    if (pathname === '/api/auth/logout' && method === 'POST') {
      res.setHeader('Set-Cookie', access.clearSessionCookieHeader());
      return ok(res, { loggedOut: true });
    }
    const ctx = await access.resolveRequest(req, app);
    if (pathname === '/api/auth/me' && method === 'GET') {
      return ok(res, access.authInfo(ctx));
    }
    if (ctx.anonymous) {
      if (ctx.needToken) return json(res, 401, { ok: false, error: '需要局域网访问口令', needToken: true });
      return json(res, 401, { ok: false, error: '请登录团队成员账号', needLogin: true });
    }
    // ============ 权限闸门：低权限用户无法访问未授权的接口 ============
    {
      const reqs = permissionRequirement(method, pathname);
      if (reqs.length && !reqs.some(x => access.hasPermission(ctx.permissions, x.resource, x.action))) {
        const first = reqs[0];
        const actionLabel = first.action === 'edit' ? '修改' : '查看';
        const label = access.permissionLabel(first.resource);
        return json(res, 403, {
          ok: false, forbidden: true, resource: first.resource, action: first.action,
          error: '无权' + actionLabel + '该内容（缺少「' + label + '」' + actionLabel + '权限）'
        });
      }
    }

    // ============ 客户端版本更新检查（左下角版本号旁的绿色箭头）============
    // 检查带缓存且不抛错；网络不可用时 available 恒为 false，不显示箭头。
    if (pathname === '/api/update' && method === 'GET') {
      const checker = app.updateChecker || updateCheck.createUpdateChecker({ current: app.version });
      return ok(res, await checker.check());
    }

    // ============ 跨机协作（LAN Peer，仅本机回环）============
    // 单独的路由文件：/api/peer/status|enable|pair/*|peers/*|inbox|messages|handoff|sync|mcp-config
    // 必须在现有路由之前委托，末尾的 404 兜底才不会把它当成未知接口。
    if (pathname.startsWith('/api/peer/')) {
      return peerApi.handle(req, res, app, urlObj, pathname);
    }

    // ============ 启动引导 ============
    if (pathname === '/api/bootstrap') {
      // 走 publicSettings（打码）而不是 getSettings：bootstrap 原先把明文 api_key 下发了
      const settings = await settingsForContext(app, ctx);
      const counts = visibleBootstrapCounts(await app.store.counts(), ctx);
      const projects = await app.store.read('projects');
      const teams = access.hasPermission(ctx.permissions, 'tasks', 'view') ? await app.store.read('teams') : [];
      return ok(res, {
        settings, counts,
        version: app.version,
        hasProjects: projects.length > 0,
        themes: app.themes,
        teams,
        auth: access.authInfo(ctx),
        // 前端据此决定「浏览…」按钮是否可用、不可用时怎么解释；
        // platform 一并下发：前端据此选示例路径写法（C:\Work 还是 /Users/.../Work）
        cap: {
          pickFolder: Object.assign({ platform: process.platform }, folderPicker.isSupported()),
          // 统一记忆盘点（M12.1）：只读、仅本机可看、结果缓存 60s
          memory: { ok: true, readOnly: true, library: true, dispatch: true, sandbox: !!process.env.PM_MEMORY_HOME, scanCacheSec: 60, loopbackOnly: true }
        }
      });
    }

    // ============ 设置 ============
    if (pathname === '/api/settings') {
      if (method === 'GET') {
        if (!access.hasPermission(ctx.permissions, 'settings', 'view')) {
          return json(res, 403, { ok: false, forbidden: true, resource: 'settings', action: 'view', error: '无权查看系统设置（缺少「系统设置」查看权限）' });
        }
        return ok(res, await settingsForContext(app, ctx));
      }
      if (method === 'POST' || method === 'PUT') {
        const body = await readBody(req);
        if (body.api_key && /^\*+$/.test(body.api_key)) delete body.api_key; // 打码值不回写
        const canSettingsEdit = access.hasPermission(ctx.permissions, 'settings', 'edit');
        const canTeamEdit = access.hasPermission(ctx.permissions, 'team', 'edit');
        for (const k of Object.keys(body)) {
          if (access.PERSONAL_SETTING_KEYS.indexOf(k) >= 0) continue;
          if (k === 'team_require_login' && canTeamEdit) continue;
          if (!canSettingsEdit) return json(res, 403, { ok: false, forbidden: true, resource: k === 'team_require_login' ? 'team' : 'settings', action: 'edit', error: '无权修改设置项：' + k });
        }
        const s = await saveSettings(app, body);
        await syncConfig(app);
        return ok(res, await settingsForContext(app, ctx));
      }
    }

    // ============ 团队与权限（角色 / 成员）============
    if (pathname === '/api/team' && method === 'GET') {
      return ok(res, await team.listTeam(app));
    }
    if (pathname === '/api/team/roles' && method === 'POST') {
      const r = await team.createRole(app, await readBody(req));
      if (r.error) return fail(res, r.error, r.code);
      return ok(res, r.role);
    }
    if (seg[0] === 'api' && seg[1] === 'team' && seg[2] === 'roles' && seg[3] && !seg[4]) {
      const id = seg[3];
      if (method === 'PUT') {
        const r = await team.updateRole(app, id, await readBody(req));
        if (r.error) return fail(res, r.error, r.code);
        return ok(res, r.role);
      }
      if (method === 'DELETE') {
        const r = await team.deleteRole(app, id);
        if (r.error) return fail(res, r.error, r.code);
        return ok(res, r);
      }
    }
    if (pathname === '/api/team/users' && method === 'POST') {
      const r = await team.createUser(app, await readBody(req));
      if (r.error) return fail(res, r.error, r.code);
      return ok(res, r.user);
    }
    if (seg[0] === 'api' && seg[1] === 'team' && seg[2] === 'users' && seg[3] && !seg[4]) {
      const id = seg[3];
      if (method === 'PUT') {
        const r = await team.updateUser(app, id, await readBody(req));
        if (r.error) return fail(res, r.error, r.code);
        return ok(res, r.user);
      }
      if (method === 'DELETE') {
        const r = await team.deleteUser(app, id);
        if (r.error) return fail(res, r.error, r.code);
        return ok(res, r);
      }
    }

    // ============ 系统能力：唤起本机「选择文件夹」对话框 ============
    /**
     * 只服务「浏览器 / 局域网页面」这一路。桌面版窗口内会走 Electron IPC，不经过这里。
     *
     * 为什么必须锁 loopback：这个接口的效果是「在机主屏幕上弹一个窗口」。
     * 若不限制来源，局域网里任何一台设备点一下就能让机主屏幕弹窗 ——
     * 既是骚扰，也是社工/钓鱼的起手式。非本机一律 403。
     */
    if (pathname === '/api/system/pick-folder') {
      // 只读探测：能不能唤起、为什么不能、以及当前是否处于测试桩模式。
      // 让前端与测试都能在「真的弹窗」之前先问清楚。
      if (method === 'GET') {
        const sup = folderPicker.isSupported();
        return ok(res, {
          supported: sup.ok, reason: sup.reason, message: sup.message,
          fake: !!process.env.PM_PICKER_FAKE
        });
      }
      if (method === 'POST') {
        const remote = (req.socket && req.socket.remoteAddress) || '';
        if (!folderPicker.isLoopback(remote)) {
          return fail(res, '只能在本机操作：无法从远程设备唤起电脑上的文件夹选择器。可手动粘贴路径，或改用桌面版。', 403);
        }
        // 把当前输入框里的值带过去当初始目录（仅当它确实是个存在的目录）
        const body = await readBody(req);
        let defaultPath = '';
        const cand = body && body.defaultPath ? normPath(String(body.defaultPath)) : '';
        if (cand) {
          try { if (fs.statSync(cand).isDirectory()) defaultPath = cand; } catch (e) { defaultPath = ''; }
        }
        const r = await folderPicker.pickFolder({ defaultPath, title: '选择要扫描的总目录' });
        return ok(res, r);
      }
    }

    /**
     * 打开数据目录（用系统文件管理器定位到 CSV 所在目录）
     *
     * 与 pick-folder 同一条安全边界：效果是「在机主屏幕上弹一个窗口」，
     * 所以只放行 loopback，非本机一律 403；路径也不从请求体取，
     * 只用服务自己算出来的 app.dataDir。
     */
    if (pathname === '/api/system/open-data-dir') {
      if (method === 'GET') {
        const sup = reveal.isSupported();
        return ok(res, { supported: sup.ok, reason: sup.reason, message: sup.message, fake: sup.fake, path: app.dataDir });
      }
      if (method === 'POST') {
        const remote = (req.socket && req.socket.remoteAddress) || '';
        if (!folderPicker.isLoopback(remote)) {
          return fail(res, '只能在本机操作：无法从远程设备打开电脑上的文件夹。数据目录是 ' + app.dataDir, 403);
        }
        const r = reveal.revealFolder(app.dataDir);
        if (!r.ok) return fail(res, r.message);
        return ok(res, { path: r.path, fake: !!r.fake });
      }
    }

    // ============ AI Harness 探测与适配 ============
    if (pathname === '/api/harness' && method === 'GET') {
      const s = await getSettings(app);
      const built = await buildHarnessItems(s);
      const list = built.items;
      return ok(res, {
        items: list,
        installedCount: list.filter(x => x.installed).length,
        connectedCount: list.filter(x => x.connected).length,
        default: built.cfg.default,
        config: built.cfg,
        current: {
          channel: s.dispatch_channel || 'manual',
          harness: s.dispatch_harness || built.cfg.default || '',
          cliCommand: s.cli_command || s.dispatch_cli_command || '',
          defaultHarness: built.cfg.default
        }
      });
    }
    // 保存 Harness 工具配置（默认工具 + 每个工具的启用状态 / 命令模板），持久化到 settings.csv
    if (pathname === '/api/harness/config' && method === 'POST') {
      const b = await readBody(req);
      const cur = await getSettings(app);
      const patched = harnessHub.applyConfigPatch(cur, b);
      const defId = patched.config.default;
      if (defId) {
        const known = harness.HARNESS_DEFS.some(d => d.id === defId);
        const connectedPlugin = harnessHub.listConnections().some(c => c.id === defId);
        if (!known && !connectedPlugin) return fail(res, '未知 Harness 工具：' + defId);
      }
      await saveSettings(app, patched.settingsPatch);
      await syncConfig(app);
      return ok(res, {
        default: patched.config.default,
        tools: patched.config.tools
      });
    }
    // 年轮插件注册连接 / 心跳（仅本机）：插件侧带 pid，90 秒未续期自动视为断开
    if (pathname === '/api/harness/connect' && method === 'POST') {
      const remote = (req.socket && req.socket.remoteAddress) || '';
      if (!folderPicker.isLoopback(remote)) return fail(res, '只能在本机连接 Harness 插件', 403);
      const b = await readBody(req);
      try {
        const rec = harnessHub.registerConnection(b);
        return ok(res, rec);
      } catch (e) {
        return fail(res, String((e && e.message) || e));
      }
    }
    if (pathname === '/api/harness/disconnect' && method === 'POST') {
      const remote = (req.socket && req.socket.remoteAddress) || '';
      if (!folderPicker.isLoopback(remote)) return fail(res, '只能在本机断开 Harness 插件', 403);
      const b = await readBody(req);
      return ok(res, { removed: harnessHub.disconnectConnection(b) });
    }
    // 插件拉取待执行的 Harness 任务（仅本机）
    if (pathname === '/api/harness/jobs/next' && method === 'GET') {
      const remote = (req.socket && req.socket.remoteAddress) || '';
      if (!folderPicker.isLoopback(remote)) return fail(res, '只能在本机拉取 Harness 任务', 403);
      const hid = String(urlObj.searchParams.get('harness') || '').trim();
      if (!harnessHub.cleanId(hid)) return fail(res, '缺少合法的 harness 参数');
      return ok(res, { job: harnessHub.nextJob(hid) });
    }
    if (seg[0] === 'api' && seg[1] === 'harness' && seg[2] === 'jobs' && seg[3] && seg[4] === 'complete' && method === 'POST') {
      const remote = (req.socket && req.socket.remoteAddress) || '';
      if (!folderPicker.isLoopback(remote)) return fail(res, '只能在本机回执 Harness 任务', 403);
      const b = await readBody(req).catch(() => ({}));
      const done = harnessHub.completeJob(decodeURIComponent(seg[3]), b);
      if (!done) return fail(res, '任务不存在或已结束', 404);
      return ok(res, { completed: true });
    }
    if (pathname === '/api/harness/test' && method === 'POST') {
      const b = await readBody(req);
      const r = await harness.testConnect(String(b.harness || '').trim(), String(b.cmd || '').trim());
      return ok(res, r);
    }
    if (pathname === '/api/harness/select' && method === 'POST') {
      const b = await readBody(req);
      const tpl = String(b.cmd || '').trim();
      if (!tpl) return fail(res, '命令模板不能为空');
      // 不含占位符 = stdin 管道模式（提示词经管道写入），合法；
      // 含 {prompt} = 内联模式，合法；含 {promptFile} = 旧版重定向模式，合法。
      // 三者之外的写法（既无占位符又期待内联）不存在，故此处不再强制校验。
      const s = await saveSettings(app, {
        // 字段名必须与 dispatcher 读取的 settings.cli_command 一致，
        // 否则会出现"通道已切到 cli，但派发时找不到命令模板"的静默失败。
        dispatch_channel: 'cli',
        dispatch_harness: String(b.harness || '').trim(),
        cli_command: tpl
      });
      // 同步写入该 Harness 的工具配置（不改变默认工具；默认工具由「设置 → Harness 工具」管理）
      const curCfg = harnessHub.readConfig(s);
      const hid = String(b.harness || '').trim();
      if (harnessHub.cleanId(hid)) {
        const toolsPatch = {};
        toolsPatch[hid] = { cmd: tpl, enabled: true };
        const patched = harnessHub.applyConfigPatch(s, { tools: toolsPatch });
        await saveSettings(app, patched.settingsPatch);
      }
      await syncConfig(app);
      return ok(res, maskSettings(s));
    }

    // ============ 团队（个人工作视图）============
    // 单操作者本地模型：teams.csv 记录当前用户所属的团队（含「我的角色」），
    // 项目通过 projects.team_id 归属团队；删除团队只清空项目归属，不删除项目与任务。
    if (pathname === '/api/teams') {
      if (method === 'GET') {
        const [teams, projects, tasks, groups] = await Promise.all([
          app.store.read('teams'), app.store.read('projects'), app.store.read('tasks'), app.store.read('project_groups')
        ]);
        return ok(res, teams.map(t => {
          const own = projects.filter(p => String(p.team_id || '') === String(t.id) && String(p.status || 'active') !== 'archived');
          const ids = new Set(own.map(p => p.id));
          const ownGroups = schedule.sortRows(groups.filter(g => String(g.team_id || '') === String(t.id)));
          return Object.assign({}, t, {
            role_label: mywork.roleLabel(t.role),
            project_count: own.length,
            pending_count: tasks.filter(x => ids.has(x.project_id) && String(x.status || 'todo') !== 'done').length,
            group_count: ownGroups.length,
            groups: ownGroups.map(g => Object.assign({}, g, {
              schedule_mode: schedule.normalizeMode(g.schedule_mode),
              parallel_limit: schedule.normalizeLimit(g.parallel_limit),
              project_count: projects.filter(p => String(p.group_id || '') === String(g.id)).length
            }))
          });
        }));
      }
      if (method === 'POST') {
        const b = await readBody(req);
        const name = String(b.name || '').trim();
        if (!name) return fail(res, '团队名称不能为空');
        if (name.length > 80) return fail(res, '团队名称不能超过 80 个字符');
        const role = b.role === undefined || b.role === '' ? 'owner' : String(b.role);
        if (!mywork.isValidRole(role)) return fail(res, '无效的团队角色');
        const teams = await app.store.read('teams');
        if (teams.some(t => String(t.name || '').trim().toLowerCase() === name.toLowerCase())) return fail(res, '已存在同名团队', 409);
        const now = nowStr();
        await app.store.append('teams', [{
          id: '', name, description: String(b.description || '').trim().slice(0, 500),
          role, is_demo: 0, created_at: now, updated_at: now
        }]);
        const rows = await app.store.read('teams');
        const row = rows[rows.length - 1];
        return ok(res, Object.assign({}, row, { role_label: mywork.roleLabel(row.role), project_count: 0, pending_count: 0 }));
      }
    }

    if (seg[0] === 'api' && seg[1] === 'teams' && seg[2] && !seg[3]) {
      const id = seg[2];
      const teams = await app.store.read('teams');
      const team = teams.find(t => t.id === id);
      if (!team) return fail(res, '团队不存在', 404);
      if (method === 'PUT') {
        const b = await readBody(req);
        const patch = {};
        if (Object.prototype.hasOwnProperty.call(b, 'name')) {
          const name = String(b.name || '').trim();
          if (!name) return fail(res, '团队名称不能为空');
          if (name.length > 80) return fail(res, '团队名称不能超过 80 个字符');
          if (teams.some(t => t.id !== id && String(t.name || '').trim().toLowerCase() === name.toLowerCase())) {
            return fail(res, '已存在同名团队', 409);
          }
          patch.name = name;
        }
        if (Object.prototype.hasOwnProperty.call(b, 'description')) patch.description = String(b.description || '').trim().slice(0, 500);
        if (Object.prototype.hasOwnProperty.call(b, 'role')) {
          if (!mywork.isValidRole(String(b.role))) return fail(res, '无效的团队角色');
          patch.role = String(b.role);
        }
        await app.store.update('teams', r => r.id === id, patch);
        const fresh = (await app.store.read('teams')).find(t => t.id === id);
        return ok(res, Object.assign({}, fresh, { role_label: mywork.roleLabel(fresh.role) }));
      }
      if (method === 'DELETE') {
        const teamGroups = (await app.store.read('project_groups')).filter(g => String(g.team_id || '') === String(id));
        if (teamGroups.length) await app.store.remove('project_groups', r => String(r.team_id || '') === String(id));
        const n = await app.store.remove('teams', r => r.id === id);
        const projects = await app.store.read('projects');
        let cleared = 0;
        for (const p of projects) {
          if (String(p.team_id || '') === String(id)) {
            await app.store.update('projects', r => r.id === p.id, { team_id: '', group_id: '' });
            cleared++;
          }
        }
        return ok(res, { deleted: n, clearedProjects: cleared, deletedGroups: teamGroups.length });
      }
    }

    // ============ 项目组（v2.2）============
    // 每个团队下可配置多个项目组；组内项目按 serial / parallel 模式排期运行。
    if (pathname === '/api/groups' || pathname === '/api/project-groups') {
      if (method === 'GET') {
        const [groups, teams, projects] = await Promise.all([
          app.store.read('project_groups'), app.store.read('teams'), app.store.read('projects')
        ]);
        const teamName = new Map(teams.map(t => [String(t.id), String(t.name || '')]));
        const teamId = urlObj.searchParams.get('team_id') || '';
        let list = schedule.sortRows(groups);
        if (teamId) list = list.filter(g => String(g.team_id || '') === String(teamId));
        return ok(res, list.map(g => Object.assign({}, g, {
          team_name: teamName.get(String(g.team_id || '')) || '',
          schedule_mode: schedule.normalizeMode(g.schedule_mode),
          parallel_limit: schedule.normalizeLimit(g.parallel_limit),
          project_count: projects.filter(p => String(p.group_id || '') === String(g.id)).length
        })));
      }
      if (method === 'POST') {
        const b = await readBody(req);
        const teamId = String(b.team_id || '').trim();
        const name = String(b.name || '').trim();
        if (!teamId) return fail(res, '请选择所属团队');
        if (!name) return fail(res, '项目组名称不能为空');
        if (name.length > 80) return fail(res, '项目组名称不能超过 80 个字符');
        const [teams, groups] = await Promise.all([app.store.read('teams'), app.store.read('project_groups')]);
        const team = teams.find(t => String(t.id) === teamId);
        if (!team) return fail(res, '指定的团队不存在');
        if (groups.some(g => String(g.team_id) === teamId && String(g.name || '').trim().toLowerCase() === name.toLowerCase())) {
          return fail(res, '该团队下已存在同名项目组', 409);
        }
        let mode = 'parallel';
        if (b.schedule_mode !== undefined && b.schedule_mode !== '') {
          if (schedule.SCHEDULE_MODES.indexOf(String(b.schedule_mode)) < 0) return fail(res, '排期模式只能是 serial（串行）或 parallel（并行）');
          mode = String(b.schedule_mode);
        }
        let limit = schedule.normalizeLimit(b.parallel_limit);
        if (b.parallel_limit !== undefined && b.parallel_limit !== '' && toInt(b.parallel_limit, -1) < 0) return fail(res, '并行上限不能为负数');
        const maxOrder = groups.reduce((m, g) => (String(g.team_id) === teamId ? Math.max(m, toInt(g.sort_order, 0)) : m), 0);
        const now = nowStr();
        const row = {
          id: '', team_id: teamId, name, description: String(b.description || '').trim().slice(0, 500),
          schedule_mode: mode, parallel_limit: String(limit),
          sort_order: String(b.sort_order !== undefined && b.sort_order !== '' ? Math.max(0, toInt(b.sort_order, maxOrder + 1)) : maxOrder + 1),
          created_at: now, updated_at: now
        };
        await app.store.append('project_groups', [row]);
        const fresh = (await app.store.read('project_groups')).find(g => String(g.id) === String(row.id));
        return ok(res, Object.assign({}, fresh, {
          team_name: team.name || '', schedule_mode: mode, parallel_limit: limit, project_count: 0
        }));
      }
    }

    if (seg[0] === 'api' && (seg[1] === 'groups' || seg[1] === 'project-groups') && seg[2] && !seg[3]) {
      const id = seg[2];
      const groups = await app.store.read('project_groups');
      const group = groups.find(g => String(g.id) === id);
      if (!group) return fail(res, '项目组不存在', 404);
      if (method === 'PUT') {
        const b = await readBody(req);
        const teams = await app.store.read('teams');
        const patch = {};
        const nextTeamId = Object.prototype.hasOwnProperty.call(b, 'team_id') ? String(b.team_id || '').trim() : String(group.team_id || '');
        if (Object.prototype.hasOwnProperty.call(b, 'team_id')) {
          if (!nextTeamId) return fail(res, '请选择所属团队');
          if (!teams.some(t => String(t.id) === nextTeamId)) return fail(res, '指定的团队不存在');
          patch.team_id = nextTeamId;
        }
        if (Object.prototype.hasOwnProperty.call(b, 'name')) {
          const name = String(b.name || '').trim();
          if (!name) return fail(res, '项目组名称不能为空');
          if (name.length > 80) return fail(res, '项目组名称不能超过 80 个字符');
          if (groups.some(g => String(g.id) !== id && String(g.team_id) === nextTeamId && String(g.name || '').trim().toLowerCase() === name.toLowerCase())) {
            return fail(res, '该团队下已存在同名项目组', 409);
          }
          patch.name = name;
        }
        if (Object.prototype.hasOwnProperty.call(b, 'description')) patch.description = String(b.description || '').trim().slice(0, 500);
        if (Object.prototype.hasOwnProperty.call(b, 'schedule_mode')) {
          if (schedule.SCHEDULE_MODES.indexOf(String(b.schedule_mode)) < 0) return fail(res, '排期模式只能是 serial（串行）或 parallel（并行）');
          patch.schedule_mode = String(b.schedule_mode);
        }
        if (Object.prototype.hasOwnProperty.call(b, 'parallel_limit')) {
          if (b.parallel_limit === '' || b.parallel_limit === null) patch.parallel_limit = '0';
          else if (toInt(b.parallel_limit, -1) < 0) return fail(res, '并行上限不能为负数');
          else patch.parallel_limit = String(schedule.normalizeLimit(b.parallel_limit));
        }
        if (Object.prototype.hasOwnProperty.call(b, 'sort_order')) patch.sort_order = String(Math.max(0, toInt(b.sort_order, 0)));
        const prevTeamId = String(group.team_id || '');
        await app.store.update('project_groups', r => String(r.id) === id, patch);
        if (patch.team_id && patch.team_id !== prevTeamId) {
          await app.store.update('projects', r => String(r.group_id || '') === id, { team_id: patch.team_id });
        }
        const fresh = (await app.store.read('project_groups')).find(g => String(g.id) === id);
        const team = teams.find(t => String(t.id) === String(fresh.team_id)) || {};
        return ok(res, Object.assign({}, fresh, {
          team_name: team.name || '',
          schedule_mode: schedule.normalizeMode(fresh.schedule_mode),
          parallel_limit: schedule.normalizeLimit(fresh.parallel_limit)
        }));
      }
      if (method === 'DELETE') {
        const n = await app.store.remove('project_groups', r => String(r.id) === id);
        const projects = (await app.store.read('projects')).filter(p => String(p.group_id || '') === id);
        for (const p of projects) {
          await app.store.update('projects', r => r.id === p.id, { group_id: '' });
        }
        return ok(res, { deleted: n, projects_unassigned: projects.length });
      }
    }

    // ============ 项目排期：计划预览 / 按排期运行（v2.2）============
    if (pathname === '/api/schedule/plan' && method === 'GET') {
      const [teams, groups, projects] = await Promise.all([
        app.store.read('teams'), app.store.read('project_groups'), app.store.read('projects')
      ]);
      const teamId = urlObj.searchParams.get('team_id') || '';
      const groupId = urlObj.searchParams.get('group_id') || '';
      if (groupId && !groups.some(g => String(g.id) === groupId)) return fail(res, '项目组不存在', 404);
      let plans = schedule.buildTeamPlans(teams, groups, projects);
      if (teamId) plans = plans.filter(t => String(t.team_id) === teamId);
      if (groupId) {
        plans = plans.map(t => Object.assign({}, t, {
          groups: t.groups.filter(g => String(g.group_id) === groupId)
        })).filter(t => t.groups.length);
      }
      let totalGroups = 0, totalScheduled = 0;
      plans.forEach(t => t.groups.forEach(g => { totalGroups++; totalScheduled += g.total; }));
      return ok(res, { generated_at: nowStr(), teams: plans, total_groups: totalGroups, total_scheduled: totalScheduled });
    }

    if (pathname === '/api/schedule/run' && method === 'POST') {
      const b = await readBody(req).catch(() => ({}));
      const teamId = String(b.team_id || '').trim();
      const groupId = String(b.group_id || '').trim();
      const [teams, groups, projects] = await Promise.all([
        app.store.read('teams'), app.store.read('project_groups'), app.store.read('projects')
      ]);
      if (teamId && !teams.some(t => String(t.id) === teamId)) return fail(res, '指定的团队不存在');
      if (groupId && !groups.some(g => String(g.id) === groupId)) return fail(res, '项目组不存在', 404);
      let plans = schedule.buildTeamPlans(teams, groups, projects);
      if (teamId) plans = plans.filter(t => String(t.team_id) === teamId);
      if (groupId) {
        plans = plans.map(t => Object.assign({}, t, {
          groups: t.groups.filter(g => String(g.group_id) === groupId)
        })).filter(t => t.groups.length);
      }
      const jobs = [];
      plans.forEach(t => t.groups.forEach(g => jobs.push({ teamName: t.team_name, plan: g })));
      const startedAt = nowStr();
      const byId = new Map(projects.map(p => [String(p.id), p]));
      // 不同项目组（不同团队）之间并行执行；组内按 serial / parallel 分批，批与批之间串行。
      const groupResults = await Promise.all(jobs.map(async ({ teamName, plan }) => {
        const wavesOut = [];
        for (let i = 0; i < plan.waves.length; i++) {
          const wave = plan.waves[i];
          const waveProjects = wave.map(s => byId.get(String(s.id))).filter(Boolean);
          let results = [];
          if (waveProjects.length) {
            results = await app.withCtx(ctx => scanner.scanAll(waveProjects, ctx, 'manual', Math.max(1, waveProjects.length)));
          }
          wavesOut.push({ wave: i + 1, project_ids: wave.map(s => s.id), results });
        }
        const flat = wavesOut.reduce((a, w) => a.concat(w.results || []), []);
        const succeeded = flat.filter(x => x && x.ok === true).length;
        return {
          team_id: plan.team_id, team_name: teamName, group_id: plan.group_id, group_name: plan.group_name,
          schedule_mode: plan.schedule_mode, parallel_limit: plan.parallel_limit,
          effective_concurrency: plan.effective_concurrency, total: plan.total,
          waves: wavesOut, succeeded, failed: flat.length - succeeded, skipped: plan.skipped
        };
      }));
      const finishedAt = nowStr();
      const total = groupResults.reduce((n, g) => n + g.total, 0);
      const succeeded = groupResults.reduce((n, g) => n + g.succeeded, 0);
      const failed = groupResults.reduce((n, g) => n + g.failed, 0);
      if (jobs.length && typeof app.log === 'function') {
        app.log(`按排期运行完成：${groupResults.length} 个项目组、${total} 个项目，成功 ${succeeded}、失败 ${failed}`);
      }
      return ok(res, {
        started_at: startedAt, finished_at: finishedAt,
        groups: groupResults, total, succeeded, failed,
        summary: jobs.length ? `按排期运行 ${groupResults.length} 个项目组、${total} 个项目：成功 ${succeeded}、失败 ${failed}。` : '没有可运行的项目组。'
      });
    }

    // ============ 个人工作（我的工作）============
    // 聚合当前用户所属团队 → 项目 → 待办任务 / 下一步行动，并给出排序建议。
    if (pathname === '/api/my-work' && method === 'GET') {
      const [teams, projects, tasks, scans, groups] = await Promise.all([
        app.store.read('teams'), app.store.read('projects'), app.store.read('tasks'), app.store.read('scans'), app.store.read('project_groups')
      ]);
      const lastScanIdx = buildLastScanIndex(scans);
      const teamName = new Map(teams.map(t => [String(t.id), String(t.name || '')]));
      const groupById = new Map(groups.map(g => [String(g.id), g]));
      const decorated = projects.map(p => {
        const g = groupById.get(String(p.group_id || ''));
        return Object.assign(decorateProject(p, lastScanIdx), {
          team_name: teamName.get(String(p.team_id || '')) || '',
          group_name: g ? String(g.name || '') : '',
          schedule_mode: g ? schedule.normalizeMode(g.schedule_mode) : ''
        });
      });
      return ok(res, mywork.buildWorkView({ teams, projects: decorated, tasks, today: todayStr() }));
    }

    // ============ 项目 ============
    if (pathname === '/api/projects') {
      if (method === 'GET') {
        const rows = await app.store.read('projects');
        const scans = await app.store.read('scans');
        const teams = await app.store.read('teams');
        const groups = await app.store.read('project_groups');
        const commits = await app.store.read('commits');
        const tasks = await app.store.read('tasks');
        const queue = await app.store.read('feature_queue');
        const inspItems = await app.store.read('inspiration_items');
        const commitsByProject = countByProjectId(commits);
        const tasksByProject = countByProjectId(tasks);
        const queueByProject = countByProjectId(queue);
        const inspByProject = countByProjectId(inspItems);
        const lastScanIdx = buildLastScanIndex(scans);
        const teamName = new Map(teams.map(t => [String(t.id), String(t.name || '')]));
        const groupById = new Map(groups.map(g => [String(g.id), g]));
        return ok(res, rows.map(p => {
          const g = groupById.get(String(p.group_id || ''));
          const decorated = decorateProject(p, lastScanIdx);
          const pid = String(p.id);
          const hotScore = (commitsByProject.get(pid) || 0) + (tasksByProject.get(pid) || 0) +
            (queueByProject.get(pid) || 0) + (inspByProject.get(pid) || 0);
          return Object.assign(decorated, {
            team_name: teamName.get(String(p.team_id || '')) || '',
            group_name: g ? String(g.name || '') : '',
            schedule_mode: g ? schedule.normalizeMode(g.schedule_mode) : '',
            parallel_limit: g ? schedule.normalizeLimit(g.parallel_limit) : 0,
            schedule_enabled: schedule.scheduleEnabled(p) ? '1' : '0',
            hot_score: hotScore,
            last_edited_at: projectLastEditedAt(decorated)
          });
        }));
      }
      if (method === 'POST') {
        const b = await readBody(req);
        if (!b.name || !String(b.name).trim()) return fail(res, '项目名称不能为空');
        if (!b.folder_path || !String(b.folder_path).trim()) return fail(res, '文件夹路径不能为空');
        const org = await resolveProjectOrg(app, b, null);
        if (!org.ok) return fail(res, org.error);
        const now = nowStr();
        const row = Object.assign({
          id: '', repo_url: '', repo_type: 'git', category: '', tags: '', team_id: '',
          group_id: '', schedule_enabled: '1', schedule_order: '0',
          priority: 'P1', status: 'active', goal: '', next_action: '',
          scan_enabled: 1, is_demo: 0, created_at: now, updated_at: now
        }, b, org.patch, { id: '', folder_path: normPath(b.folder_path) });
        const created = await app.store.append('projects', [row]);
        const rows = await app.store.read('projects');
        return ok(res, rows[rows.length - 1]);
      }
    }

    if (pathname === '/api/projects/validate-path') {
      if (method === 'POST') {
        const b = await readBody(req);
        const p = normPath(b.path);
        if (!p) return ok(res, { valid: false, message: '路径为空' });
        let isDir = false, isGit = false;
        try {
          const st = await fsp.stat(p);
          isDir = st.isDirectory();
        } catch (e) { isDir = false; }
        if (isDir) isGit = await git.isRepo(p);
        return ok(res, {
          valid: isDir, path: p, isGit,
          message: isDir ? (isGit ? '有效目录，且是 git 仓库' : '有效目录，非 git 仓库') : '路径不存在或不是目录'
        });
      }
    }

    // ============ 目录扫描导入（给一个总目录，发现旗下的子项目）============
    // 只读：遍历子目录识别 git 仓库，不入库、不修改被扫描目录里的任何文件。
    if (pathname === '/api/projects/discover' && method === 'POST') {
      const b = await readBody(req);
      const root = normPath(b.root);
      if (!root) return fail(res, '请填写要扫描的总目录');
      const projects = await app.store.read('projects');
      const r = await discover.findProjects(root, {
        maxDepth: toInt(b.maxDepth, 2),
        stopAtRepo: b.stopAtRepo !== false,
        includeNonGit: !!b.includeNonGit,
        withGit: b.withGit !== false,
        existingPaths: projects.map(p => p.folder_path)
      });
      // 记住本次用的参数与目录，下次打开弹窗直接复用
      if (r.valid) {
        await saveSettings(app, {
          discover_root: root,
          discover_max_depth: String(toInt(b.maxDepth, 2)),
          discover_stop_at_repo: b.stopAtRepo !== false ? '1' : '0',
          discover_include_non_git: b.includeNonGit ? '1' : '0'
        });
      }
      return ok(res, r);
    }

    // 批量导入发现到的项目（按 folder_path 去重，可选导入后立即扫描）
    if (pathname === '/api/projects/import' && method === 'POST') {
      const b = await readBody(req);
      const list = Array.isArray(b.items) ? b.items : [];
      if (!list.length) return fail(res, '没有选中任何项目');

      const now = nowStr();
      const rows = [];
      const picked = new Set();   // 本次请求内的去重（同一路径只导一次）
      let invalid = 0;
      for (const it of list) {
        const fp = normPath(it && it.folder_path);
        if (!fp) { invalid++; continue; }
        const key = discover.normKey(fp);
        if (picked.has(key)) continue;
        picked.add(key);
        const isNonGit = it && it.is_git === false;
        rows.push({
          id: '',
          name: String((it && it.name) || path.basename(fp) || fp).trim().slice(0, 120) || path.basename(fp) || fp,
          folder_path: fp,
          repo_url: String((it && it.repo_url) || ''),
          repo_type: isNonGit ? 'none' : 'git',
          category: String(b.category || ''),
          tags: String(b.tags || (isNonGit ? '自动发现,非git' : '自动发现')),
          team_id: b.team_id ? String(b.team_id) : '',
          priority: String(b.priority || 'P1'),
          status: 'active',
          goal: '', next_action: '',
          scan_enabled: 1, is_demo: 0,
          created_at: now, updated_at: now
        });
      }
      if (!rows.length) return fail(res, '选中的项目路径都为空');

      // 以「导入前后差集」判定真正新增的项目，避免把已存在的项目重复计入
      const before = new Set((await app.store.read('projects')).map(p => discover.normKey(p.folder_path)));
      const added = await app.store.append('projects', rows, { dedupeKey: 'folder_path' });
      const after = await app.store.read('projects');
      const created = after.filter(p => !before.has(discover.normKey(p.folder_path)));

      // 首轮扫描（读被扫描项目，只读）
      let scan = null;
      if (b.scan !== false && created.length) {
        try {
          const results = await app.withCtx((ctx) => scanner.scanAll(created, ctx, 'manual', 3));
          scan = {
            total: results.length,
            ok: results.filter(x => x.ok).length,
            failed: results.filter(x => !x.ok).map(x => ({ name: x.name, error: x.error }))
          };
        } catch (e) {
          scan = { total: 0, ok: 0, failed: [{ name: '(全部)', error: String((e && e.message) || e) }] };
        }
      }

      return ok(res, {
        added,
        skipped: rows.length - added + invalid,
        created: created.map(p => ({ id: p.id, name: p.name, folder_path: p.folder_path })),
        scan
      });
    }

    if (pathname === '/api/scan/all') {
      if (method === 'POST') {
        const projects = (await app.store.read('projects')).filter(p => toBool(p.scan_enabled) && p.status !== 'archived');
        const results = await app.withCtx((ctx) => scanner.scanAll(projects, ctx, 'manual', 3));
        return ok(res, { total: projects.length, results });
      }
    }

    // /api/projects/:id 及子路由
    if (seg[0] === 'api' && seg[1] === 'projects' && seg[2]) {
      const id = seg[2];
      const sub = seg[3] || '';
      const rows = await app.store.read('projects');
      const project = rows.find(p => p.id === id);
      if (!project) return fail(res, '项目不存在', 404);

      if (!sub && method === 'GET') {
        // 只读一次 scans：既给下面的最近 20 条，也给 decorateProject 建索引
        // （原先这里读了两遍，第二遍还只为了取 last_scan）。
        // ⚠️ 展示用的 scans 是「最后 20 条再倒序」，顺序与追加顺序相反，
        // 不能拿它建索引（索引要的是追加顺序里的最后一条），所以用未裁剪的 allScans。
        const allScans = await app.store.read('scans');
        const scans = allScans.filter(s => s.project_id === id).slice(-20).reverse();
        const commits = (await app.store.read('commits')).filter(c => c.project_id === id).slice(0, 30);
        const tasks = (await app.store.read('tasks')).filter(t => t.project_id === id);
        return ok(res, { project: decorateProject(project, buildLastScanIndex(allScans)), scans, commits, tasks });
      }
      if (!sub && method === 'PUT') {
        const b = await readBody(req);
        delete b.id; delete b.created_at;
        if (b.folder_path) b.folder_path = normPath(b.folder_path);
        if (b.favorite !== undefined) b.favorite = toBool(b.favorite);
        const org = await resolveProjectOrg(app, b, project);
        if (!org.ok) return fail(res, org.error);
        Object.assign(b, org.patch);
        const updated = await app.store.update('projects', r => r.id === id, b);
        const rows2 = await app.store.read('projects');
        return ok(res, rows2.find(p => p.id === id));
      }
      if (!sub && method === 'DELETE') {
        const n = await app.store.remove('projects', r => r.id === id);
        await app.store.remove('tasks', r => r.project_id === id);
        await app.store.remove('scans', r => r.project_id === id);
        await app.store.remove('commits', r => r.project_id === id);
        await app.store.remove('architectures', r => r.project_id === id);
        await app.store.remove('analyses', r => r.project_id === id);
        await app.store.remove('feature_queue', r => r.project_id === id);
        const memRows = (await app.store.read('memory_items')).filter(r => r.project_id === id);
        if (memRows.length) {
          const memIds = memRows.map(r => r.id);
          await app.store.remove('memory_targets', r => memIds.indexOf(r.item_id) >= 0);
          await app.store.remove('memory_items', r => r.project_id === id);
        }
        await app.store.remove('memory_sources', r => r.project_id === id);
        await app.store.remove('memory_suggestions', r => r.id === 's_promote_' + id);
        await app.store.remove('inspiration_items', r => r.project_id === id);
        await app.store.remove('project_notes', r => r.project_id === id);
        await app.store.remove('gantt_items', r => r.project_id === id);
        await app.store.remove('gantt_tasks', r => r.project_id === id);
        await app.store.remove('gantt_changes', r => r.project_id === id);
        await app.store.remove('meeting_changes', r => r.project_id === id);
        await app.store.remove('meeting_items', r => r.project_id === id);
        return ok(res, { deleted: n });
      }
      if (sub === 'scan' && method === 'POST') {
        const r = await app.withCtx((ctx) => scanner.scanProject(project, ctx, 'manual'));
        const rows2 = await app.store.read('projects');
        return ok(res, { result: r, project: rows2.find(p => p.id === id) });
      }
      if (sub === 'commits' && method === 'GET') {
        const q = (urlObj.searchParams.get('q') || '').toLowerCase();
        let list = (await app.store.read('commits')).filter(c => c.project_id === id);
        if (q) list = list.filter(c => String(c.message).toLowerCase().includes(q));
        return ok(res, list);
      }
      if (sub === 'architecture' && method === 'GET') {
        const rows = await app.store.read('architectures');
        const record = rows.filter(r => r.project_id === id)
          .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0] || null;
        // .md 清单预览：让用户在点「开始分析」前知道将喂给 AI 哪些文档
        let mdPreview = { fileCount: 0, totalBytes: 0, truncated: false, files: [] };
        try {
          const collected = await architect.collectMarkdown(project, app.config);
          mdPreview = {
            fileCount: collected.files.length,
            totalBytes: collected.files.reduce((n, f) => n + f.content.length, 0),
            truncated: collected.truncated,
            files: collected.files.map(f => f.relPath)
          };
        } catch (e) { /* 预览失败不阻断，POST 时再报 */ }
        return ok(res, { record, mdPreview });
      }
      if (sub === 'architecture' && method === 'POST') {
        const settings = await getSettings(app);
        const collected = await architect.collectMarkdown(project, app.config);
        if (!collected.files.length) return fail(res, '项目中未找到 Markdown 文档（.md），无法做架构梳理');
        const prompt = architect.buildPrompt(project, collected.files, settings);
        const channel = settings.dispatch_channel || 'manual';

        // manual 通道不做外部调用：只把提示词交回前端展示，供复制到 AI 工具
        if (channel === 'manual') {
          return ok(res, { prompt, channel, record: null });
        }

        const res2 = await dispatchOnce(app, settings, {
          channel, prompt, cwd: project.folder_path, project, task: null
        });
        const parsed = architect.extractMermaid(res2.output || '');
        const okRun = !!(res2.ok && parsed.mermaid);
        const now = nowStr();
        const existing = (await app.store.read('architectures')).filter(r => r.project_id === id)
          .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0];
        const record = {
          id: existing ? existing.id : newId(),
          project_id: id,
          status: okRun ? 'done' : 'failed',
          source_files: JSON.stringify(collected.files.map(f => f.relPath)),
          summary: okRun ? parsed.summary : '',
          mermaid: okRun ? parsed.mermaid : '',
          analysis_md: parsed.raw,
          channel,
          error: okRun ? '' : (res2.error || (res2.ok ? 'AI 输出中未找到合法的 mermaid 代码块' : '派发执行失败')),
          created_at: existing ? existing.created_at : now,
          updated_at: now
        };
        await app.store.upsert('architectures', 'project_id', id, record);
        return ok(res, { record, result: res2 });
      }
      if (sub === 'analysis' && method === 'GET') {
        const rows = await app.store.read('analyses');
        const record = rows.filter(r => r.project_id === id)
          .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0] || null;
        let ctxPreview = { manifests: [], docs: [] };
        try {
          const context = await analyzer.collectContext(project, app.config);
          ctxPreview = {
            manifestCount: context.manifests.length,
            docCount: context.docs.length,
            manifests: context.manifests.map(m => m.relPath),
            docs: context.docs.map(d => d.relPath)
          };
        } catch (e) { /* 预览失败不阻断，POST 时再报 */ }
        return ok(res, { record, ctxPreview });
      }
      if (sub === 'analysis' && method === 'POST') {
        const settings = await getSettings(app);
        const channel = settings.dispatch_channel || 'manual';
        const r = await analyzeProject(app, project, channel, settings);
        return ok(res, r);
      }
    }

    // ============ 提交检索 ============
    if (pathname === '/api/commits' && method === 'GET') {
      const sp = urlObj.searchParams;
      const q = (sp.get('q') || '').trim().toLowerCase();
      const pid = sp.get('project_id') || '';
      const author = (sp.get('author') || '').trim().toLowerCase();
      const from = sp.get('from') || '';
      const to = sp.get('to') || '';
      const limit = Math.min(500, Math.max(1, toInt(sp.get('limit'), 100)));
      const offset = Math.max(0, toInt(sp.get('offset'), 0));

      let list = await app.store.read('commits');
      if (pid) list = list.filter(c => c.project_id === pid);
      if (q) list = list.filter(c => (String(c.message) + ' ' + String(c.body) + ' ' + String(c.hash)).toLowerCase().includes(q));
      if (author) list = list.filter(c => String(c.author).toLowerCase().includes(author));
      if (from) list = list.filter(c => String(c.date).slice(0, 10) >= from);
      if (to) list = list.filter(c => String(c.date).slice(0, 10) <= to);

      list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      const total = list.length;
      const page = list.slice(offset, offset + limit);

      const projects = await app.store.read('projects');
      const pmap = {};
      for (const p of projects) pmap[p.id] = p.name;
      return ok(res, {
        total,
        items: page.map(c => Object.assign({}, c, { project_name: pmap[c.project_id] || '(已删除项目)', rel: relTime(c.date) }))
      });
    }

    if (pathname === '/api/commits/stats' && method === 'GET') {
      const list = await app.store.read('commits');
      const months = {};
      const byProject = {};
      const projects = await app.store.read('projects');
      const pmap = {};
      for (const p of projects) pmap[p.id] = p.name;
      for (const c of list) {
        const m = String(c.date).slice(0, 7);
        if (!m) continue;
        months[m] = (months[m] || 0) + 1;
        byProject[c.project_id] = (byProject[c.project_id] || 0) + 1;
      }
      // 补齐最近 12 个月
      const series = [];
      const d = new Date();
      for (let i = 11; i >= 0; i--) {
        const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
        const key = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`;
        series.push({ month: key, count: months[key] || 0 });
      }
      return ok(res, {
        series,
        byProject: Object.entries(byProject).map(([k, v]) => ({ project_id: k, name: pmap[k] || '(已删除)', count: v }))
          .sort((a, b) => b.count - a.count)
      });
    }

    // ============ 任务 ============
    if (pathname === '/api/tasks') {
      if (method === 'GET') {
        await taskArchive.archiveStaleTasks(app.store);
        const rows = await app.store.read('tasks');
        const projects = await app.store.read('projects');
        const pmap = {};
        for (const p of projects) pmap[p.id] = p.name;
        const today = todayStr();
        return ok(res, rows.map(t => Object.assign({}, t, {
          project_name: pmap[t.project_id] || '(未关联)',
          overdue: t.status !== 'done' && t.status !== 'archived' && t.due && t.due < today ? 1 : 0
        })));
      }
      if (method === 'POST') {
        const b = await readBody(req);
        if (!b.title || !String(b.title).trim()) return fail(res, '任务标题不能为空');
        if (!b.project_id) return fail(res, '必须选择所属项目');
        const now = nowStr();
        const row = Object.assign({
          id: '', type: 'requirement', priority: 'P1', status: 'todo',
          goal: '', acceptance: '', due: '', start_date: '', model_hint: '', complexity: 0,
          dispatch_channel: '', run_count: 0, is_demo: 0, completed_at: '', archived_at: '',
          created_at: now, updated_at: now
        }, taskArchive.normalizeNewTask(b, now), { id: '' });
        await app.store.append('tasks', [row]);
        await taskArchive.archiveStaleTasks(app.store);
        const rows = await app.store.read('tasks');
        return ok(res, rows.find(t => t.id === row.id) || rows[rows.length - 1]);
      }
    }

    if (seg[0] === 'api' && seg[1] === 'tasks' && seg[2]) {
      const id = seg[2];
      const sub = seg[3] || '';
      const rows = await app.store.read('tasks');
      const task = rows.find(t => t.id === id);
      if (!task) return fail(res, '任务不存在', 404);

      if (!sub && method === 'PUT') {
        const b = await readBody(req);
        const patch = taskArchive.normalizeTaskPatch(task, b, nowStr());
        await app.store.update('tasks', r => r.id === id, patch);
        await taskArchive.archiveStaleTasks(app.store);
        const rows2 = await app.store.read('tasks');
        return ok(res, rows2.find(t => t.id === id));
      }
      if (!sub && method === 'DELETE') {
        const n = await app.store.remove('tasks', r => r.id === id);
        return ok(res, { deleted: n });
      }
      if (sub === 'prompt' && method === 'POST') {
        const b = await readBody(req).catch(() => ({}));
        const style = b.style || 'continue';
        const projects = await app.store.read('projects');
        const project = projects.find(p => p.id === task.project_id);
        if (!project) return fail(res, '任务关联的项目不存在');
        const settings = await getSettings(app);
        const built = promptLib.buildPrompt(task, project, style, settings);
        return ok(res, built);
      }
      // todo 执行的目标信息（只读）：提示词 + 项目目录 + 已定位到的 DSH 工作区。
      // 真正的「唤醒 DSH 任务窗口」由浏览器侧 DSH 插件桥完成；这里绝不调用 dispatcher。
      if (sub === 'dsh-target' && method === 'POST') {
        const b = await readBody(req).catch(() => ({}));
        const style = b.style || 'continue';
        const projects = await app.store.read('projects');
        const project = projects.find(p => p.id === task.project_id);
        if (!project) return fail(res, '任务关联的项目不存在');
        const settings = await getSettings(app);
        const built = promptLib.buildPrompt(task, project, style, settings);
        const folderPath = String(project.folder_path || '').trim();
        let target = { available: false, workspace: null, match: '', folderRealPath: '', error: '' };
        if (typeof app.workspaceResolver === 'function') {
          try {
            target = app.workspaceResolver(folderPath) || target;
          } catch (e) {
            target = { available: true, workspace: null, match: '', folderRealPath: '', error: String((e && e.message) || e) };
          }
        }
        return ok(res, {
          available: !!target.available,
          prompt: built.prompt,
          folderPath,
          folderRealPath: target.folderRealPath || '',
          workspace: target.workspace || null,
          match: target.match || '',
          error: target.error || '',
          task: { id: task.id, title: task.title, session_id: task.session_id || '' },
          project: { id: project.id, name: project.name || '', folder_path: project.folder_path || '' }
        });
      }
      if (sub === 'dispatch' && method === 'POST') {
        const b = await readBody(req).catch(() => ({}));
        const style = b.style || 'continue';
        const settings = await getSettings(app);
        const hcfg = harnessHub.readConfig(settings);
        const explicitHarness = String(b.harness || '').trim();
        // 未显式指定 channel 时，优先使用设置中的默认 Harness 工具；
        // 显式传入 channel（旧 UI / 测试）保持原来的 manual / cli / api 行为。
        const harnessId = explicitHarness || (b.channel === undefined ? hcfg.default : '');
        const channel = b.channel || task.dispatch_channel || settings.dispatch_channel || 'manual';
        const projects = await app.store.read('projects');
        const project = projects.find(p => p.id === task.project_id);
        if (!project) return fail(res, '任务关联的项目不存在');
        const built = promptLib.buildPrompt(task, project, style, settings);
        const res2 = harnessId
          ? await runHarnessTask(app, settings, harnessId, {
              prompt: built.prompt, cwd: project.folder_path, project, task, style
            })
          : await dispatchOnce(app, settings, {
              channel, prompt: built.prompt, cwd: project.folder_path, project, task
            });
        const summary = dispatcher.summarizeResult(res2);
        const patch = {
          last_run_at: nowStr(),
          last_result: summary,
          run_count: toInt(task.run_count) + 1,
          status: res2.ok && task.status === 'todo' ? 'doing' : task.status
        };
        // 只有真正解析到会话 ID 才覆盖，避免一次失败执行把历史会话 ID 清空
        if (res2.sessionId) patch.session_id = res2.sessionId;
        await app.store.update('tasks', r => r.id === id, patch);
        const fresh = (await app.store.read('tasks')).find(t => t.id === id);
        return ok(res, { prompt: built.prompt, result: res2, task: fresh });
      }
    }

    // ============ 灵感捕捉（v1.9）============
    if (pathname === '/api/inspirations' && method === 'GET') {
      const sp = urlObj.searchParams;
      const limit = Math.min(200, Math.max(1, toInt(sp.get('limit'), 50)));
      const settings = await getSettings(app);
      const ai = await inspirationAiInfo(app, settings);
      const records = await readInspirationRecords(app, { limit, projectId: sp.get('project_id') || '' });
      return ok(res, { records, ai });
    }

    if (pathname === '/api/inspirations' && method === 'POST') {
      const b = await readBody(req);
      const text = String(b.text || '').trim();
      if (!text) return fail(res, '灵感内容不能为空');
      if (text.length > inspiration.MAX_TEXT) return fail(res, '灵感内容不能超过 ' + inspiration.MAX_TEXT + ' 个字符');
      const projects = await app.store.read('projects');
      const pid = String(b.project_id || '').trim();
      if (pid && !projects.some(p => p.id === pid)) return fail(res, '指定的归属项目不存在', 404);
      const settings = await getSettings(app);
      const info = await inspirationAiInfo(app, settings);
      if (!info.available) return fail(res, 'AI 当前不可用：' + info.reason, 503);

      const now = nowStr();
      const record = {
        id: newId(), raw_text: text, status: 'analyzing', requested_project_id: pid,
        summary: '', channel: info.channel, provider: info.provider || '', model: info.model || '',
        raw_output: '', error: '', created_at: now, updated_at: now
      };
      await app.store.append('inspirations', [record]);
      const r = await runInspirationStage(app, record, projects, info, settings);
      if (!r.ok) return fail(res, r.error, r.code);
      return ok(res, { record: r.record, items: r.items });
    }

    if (seg[0] === 'api' && seg[1] === 'inspirations' && seg[2] && seg[3] === 'retry' && method === 'POST') {
      const id = seg[2];
      const rec = (await app.store.read('inspirations')).find(r => r.id === id);
      if (!rec) return fail(res, '灵感记录不存在', 404);
      if (rec.status !== 'failed') return fail(res, '仅失败的灵感记录可以重试', 409);
      const existingItems = (await app.store.read('inspiration_items')).filter(it => it.inspiration_id === id);
      if (existingItems.length) return fail(res, '该记录已有归档条目，不能重复写入', 409);

      const projects = await app.store.read('projects');
      if (rec.requested_project_id && !projects.some(p => p.id === rec.requested_project_id)) {
        return fail(res, '原指定的归属项目已不存在，请重新提交灵感');
      }
      const settings = await getSettings(app);
      const info = await inspirationAiInfo(app, settings);
      if (!info.available) return fail(res, 'AI 当前不可用：' + info.reason, 503);

      const patch = {
        status: 'analyzing', summary: '', raw_output: '', error: '',
        channel: info.channel, provider: info.provider || '', model: info.model || '', updated_at: nowStr()
      };
      await app.store.update('inspirations', r => r.id === id, patch);
      const r = await runInspirationStage(app, Object.assign({}, rec, patch), projects, info, settings);
      if (!r.ok) return fail(res, r.error, r.code);
      return ok(res, { record: r.record, items: r.items });
    }

    if (pathname === '/api/notes' && method === 'GET') {
      const pid = urlObj.searchParams.get('project_id') || '';
      const [notes, projects] = await Promise.all([app.store.read('project_notes'), app.store.read('projects')]);
      const pmap = new Map(projects.map(p => [String(p.id), p.name]));
      let list = notes.slice().reverse().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
      if (pid) list = list.filter(n => String(n.project_id) === String(pid));
      return ok(res, list.map(n => Object.assign({}, n, { project_name: pmap.get(String(n.project_id)) || '(项目已删除)' })));
    }

    if (seg[0] === 'api' && seg[1] === 'notes' && seg[2] && !seg[3] && method === 'DELETE') {
      const id = seg[2];
      const n = await app.store.remove('project_notes', r => r.id === id);
      if (!n) return fail(res, '备注不存在', 404);
      return ok(res, { deleted: n });
    }

    // ============ 甘特图条目（v2.2：里程碑 / 当前遇到的问题）============
    if (pathname === '/api/gantt-items' && method === 'GET') {
      const pid = String(urlObj.searchParams.get('project_id') || '');
      const [projects, allTasks, allItems] = await Promise.all([
        app.store.read('projects'), app.store.read('tasks'), app.store.read('gantt_items')
      ]);
      const pmap = new Map(projects.map(p => [String(p.id), p.name]));
      const today = todayStr();
      let tasks = allTasks.slice();
      let items = allItems.slice();
      if (pid) {
        tasks = tasks.filter(t => String(t.project_id) === pid);
        items = items.filter(it => String(it.project_id) === pid);
      }
      tasks = tasks.map(t => Object.assign({}, t, {
        project_name: pmap.get(String(t.project_id)) || '(未关联)',
        overdue: t.status !== 'done' && t.status !== 'archived' && t.due && t.due < today ? 1 : 0
      }));
      items.sort((a, b) => String(a.start_date || '').localeCompare(String(b.start_date || '')) || String(a.created_at || '').localeCompare(String(b.created_at || '')));
      return ok(res, {
        project_id: pid, tasks, items, today,
        milestones: items.filter(it => it.kind === 'milestone'),
        issues: items.filter(it => it.kind === 'issue')
      });
    }

    if (pathname === '/api/gantt-items' && method === 'POST') {
      const b = await readBody(req, 64 * 1024);
      const kind = String(b.kind || '').trim();
      if (!GANTT_ITEM_KINDS.includes(kind)) return fail(res, '甘特图条目类型只能是 milestone 或 issue');
      const projectId = String(b.project_id || '').trim();
      if (!projectId) return fail(res, '必须选择所属项目');
      const projects = await app.store.read('projects');
      if (!projects.some(p => String(p.id) === projectId)) return fail(res, '项目不存在', 404);
      const v = prepareGanttItem(b, kind, null);
      if (v.error) return fail(res, v.error);
      const now = nowStr();
      const row = Object.assign({ id: newId(), project_id: projectId, kind, created_at: now, updated_at: now }, v.value);
      await app.store.append('gantt_items', [row]);
      return ok(res, row);
    }

    if (seg[0] === 'api' && seg[1] === 'gantt-items' && seg[2] && !seg[3]) {
      const id = seg[2];
      const rows = await app.store.read('gantt_items');
      const cur = rows.find(x => String(x.id) === id);
      if (!cur) return fail(res, '甘特图条目不存在', 404);
      if (method === 'PUT') {
        const b = await readBody(req, 64 * 1024);
        const v = prepareGanttItem(b, cur.kind, cur);
        if (v.error) return fail(res, v.error);
        await app.store.update('gantt_items', r => r.id === id, Object.assign({}, v.value, { updated_at: nowStr() }));
        const fresh = (await app.store.read('gantt_items')).find(x => x.id === id);
        return ok(res, fresh);
      }
      if (method === 'DELETE') {
        const n = await app.store.remove('gantt_items', r => r.id === id);
        return ok(res, { deleted: n });
      }
    }

    // ============ 甘特图与会议纪要（v2.2）============
    if (pathname === '/api/gantt' && method === 'GET') {
      const pid = urlObj.searchParams.get('project_id') || '';
      const [tasks, changes] = await Promise.all([app.store.read('gantt_tasks'), app.store.read('gantt_changes')]);
      let tl = tasks.slice();
      let cl = changes.slice().reverse().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
      if (pid) {
        tl = tl.filter(t => String(t.project_id) === String(pid));
        cl = cl.filter(c => String(c.project_id) === String(pid));
      }
      tl.sort((a, b) => String(a.start_date || '').localeCompare(String(b.start_date || '')) || (toInt(a.sort_order, 0) - toInt(b.sort_order, 0)) || String(a.created_at || '').localeCompare(String(b.created_at || '')));
      return ok(res, { tasks: tl, changes: cl.slice(0, 200) });
    }

    if (pathname === '/api/gantt/tasks' && method === 'POST') {
      const b = await readBody(req);
      const projectId = String(b.project_id || '').trim();
      if (!projectId) return fail(res, '必须选择所属项目');
      const projects = await app.store.read('projects');
      if (!projects.some(p => String(p.id) === projectId)) return fail(res, '项目不存在', 404);
      const v = gantt.validateTaskInput(b, null);
      if (!v.ok) return fail(res, v.error);
      const now = nowStr();
      const tasks = await app.store.read('gantt_tasks');
      const maxSort = tasks.reduce((m, t) => Math.max(m, toInt(t.sort_order, 0)), 0);
      const row = {
        id: newId(), project_id: projectId, title: v.value.title, start_date: v.value.start_date, end_date: v.value.end_date,
        progress: String(v.value.progress), status: v.value.status, note: v.value.note || '',
        source: 'manual', source_meeting_id: '', sort_order: maxSort + 1, created_at: now, updated_at: now
      };
      await app.store.append('gantt_tasks', [row]);
      const snap = gantt.pickTask(row);
      const change = {
        id: newId(), project_id: projectId, task_id: row.id, task_title: row.title, source: 'manual',
        meeting_id: '', change_id: '', action: 'create', before_json: '', after_json: JSON.stringify(snap),
        summary: gantt.summarizeChange('create', null, snap), created_at: now
      };
      await app.store.append('gantt_changes', [change]);
      return ok(res, { task: row, change });
    }

    if (seg[0] === 'api' && seg[1] === 'gantt' && seg[2] === 'tasks' && seg[3] && !seg[4]) {
      const id = seg[3];
      if (method === 'PUT') {
        const b = await readBody(req);
        const tasks = await app.store.read('gantt_tasks');
        const task = tasks.find(t => String(t.id) === String(id));
        if (!task) return fail(res, '甘特任务不存在', 404);
        const v = gantt.validateTaskInput(b, task);
        if (!v.ok) return fail(res, v.error);
        const before = gantt.pickTask(task);
        const after = Object.assign({}, before, {
          title: v.value.title !== undefined ? v.value.title : before.title,
          start_date: v.value.start_date !== undefined ? v.value.start_date : before.start_date,
          end_date: v.value.end_date !== undefined ? v.value.end_date : before.end_date,
          progress: v.value.progress !== undefined ? String(v.value.progress) : before.progress,
          status: v.value.status !== undefined ? v.value.status : before.status,
          note: v.value.note !== undefined ? v.value.note : before.note
        });
        if (!gantt.diffTask(before, after).length) return ok(res, { task, change: null });
        const now = nowStr();
        await app.store.update('gantt_tasks', r => String(r.id) === String(id), {
          title: after.title, start_date: after.start_date, end_date: after.end_date,
          progress: after.progress, status: after.status, note: after.note, updated_at: now
        });
        const fresh = (await app.store.read('gantt_tasks')).find(t => String(t.id) === String(id));
        const change = {
          id: newId(), project_id: fresh.project_id, task_id: fresh.id, task_title: after.title, source: 'manual',
          meeting_id: '', change_id: '', action: 'update', before_json: JSON.stringify(before),
          after_json: JSON.stringify(after), summary: gantt.summarizeChange('update', before, after), created_at: now
        };
        await app.store.append('gantt_changes', [change]);
        return ok(res, { task: fresh, change });
      }
      if (method === 'DELETE') {
        const tasks = await app.store.read('gantt_tasks');
        const task = tasks.find(t => String(t.id) === String(id));
        if (!task) return fail(res, '甘特任务不存在', 404);
        const n = await app.store.remove('gantt_tasks', r => String(r.id) === String(id));
        const before = gantt.pickTask(task);
        const now = nowStr();
        const change = {
          id: newId(), project_id: task.project_id, task_id: task.id, task_title: task.title, source: 'manual',
          meeting_id: '', change_id: '', action: 'delete', before_json: JSON.stringify(before), after_json: '',
          summary: gantt.summarizeChange('delete', before, null), created_at: now
        };
        await app.store.append('gantt_changes', [change]);
        return ok(res, { deleted: n, change });
      }
    }

    if (pathname === '/api/meetings' && method === 'GET') {
      const sp = urlObj.searchParams;
      const limit = Math.min(200, Math.max(1, toInt(sp.get('limit'), 50)));
      const settings = await getSettings(app);
      const ai = await inspirationAiInfo(app, settings);
      const records = await readMeetingRecords(app, { limit, projectId: sp.get('project_id') || '' });
      return ok(res, { records, ai });
    }

    if (pathname === '/api/meetings' && method === 'POST') {
      const b = await readBody(req);
      const pid = String(b.project_id || '').trim();
      if (!pid) return fail(res, '必须选择所属项目');
      const projects = await app.store.read('projects');
      const project = projects.find(p => String(p.id) === pid);
      if (!project) return fail(res, '所属项目不存在', 404);
      const text = String(b.text || '').trim();
      if (!text) return fail(res, '会议纪要内容不能为空');
      if (text.length > gantt.MAX_TEXT) return fail(res, '会议纪要不能超过 ' + gantt.MAX_TEXT + ' 个字符');
      const meetingDate = String(b.meeting_date || '').trim() || todayStr();
      if (!gantt.isDateStr(meetingDate)) return fail(res, '会议日期格式须为 YYYY-MM-DD');
      const title = trunc(String(b.title || '').trim(), 120) || ('会议纪要 · ' + meetingDate);
      const attendees = trunc(String(b.attendees || '').trim(), 300);
      const sourceName = trunc(String(b.source_name || '').trim(), 200) || '手动录入';
      const settings = await getSettings(app);
      const info = await inspirationAiInfo(app, settings);
      if (!info.available) return fail(res, 'AI 当前不可用：' + info.reason, 503);
      const now = nowStr();
      const record = {
        id: newId(), project_id: pid, title, meeting_date: meetingDate, attendees, source_name: sourceName,
        raw_text: text, status: 'analyzing', summary: '', raw_output: '',
        channel: info.channel, provider: info.provider || '', model: info.model || '', error: '',
        applied_at: '', created_at: now, updated_at: now
      };
      await app.store.append('meetings', [record]);
      const r = await runMeetingStage(app, record, project, info, settings);
      if (!r.ok) return fail(res, r.error, r.code);
      return ok(res, { record: r.record, items: r.items, changes: r.changes });
    }

    if (seg[0] === 'api' && seg[1] === 'meetings' && seg[2] && seg[3] === 'retry' && method === 'POST') {
      const id = seg[2];
      const rec = (await app.store.read('meetings')).find(r => String(r.id) === String(id));
      if (!rec) return fail(res, '会议纪要记录不存在', 404);
      if (rec.status !== 'failed') return fail(res, '仅失败的会议纪要可以重试', 409);
      const existingItems = (await app.store.read('meeting_items')).filter(x => String(x.meeting_id) === String(id));
      const existingChanges = (await app.store.read('meeting_changes')).filter(x => String(x.meeting_id) === String(id));
      if (existingItems.length || existingChanges.length) return fail(res, '该记录已有提炼结果，不能重复写入', 409);
      const projects = await app.store.read('projects');
      const project = projects.find(p => String(p.id) === String(rec.project_id));
      if (!project) return fail(res, '原归属项目已不存在，请重新提交会议纪要', 409);
      const settings = await getSettings(app);
      const info = await inspirationAiInfo(app, settings);
      if (!info.available) return fail(res, 'AI 当前不可用：' + info.reason, 503);
      const patch = {
        status: 'analyzing', summary: '', raw_output: '', error: '',
        channel: info.channel, provider: info.provider || '', model: info.model || '', updated_at: nowStr()
      };
      await app.store.update('meetings', r => r.id === id, patch);
      const r = await runMeetingStage(app, Object.assign({}, rec, patch), project, info, settings);
      if (!r.ok) return fail(res, r.error, r.code);
      return ok(res, { record: r.record, items: r.items, changes: r.changes });
    }

    if (seg[0] === 'api' && seg[1] === 'meetings' && seg[2] && seg[3] === 'apply' && method === 'POST') {
      const id = seg[2];
      const body = await readBody(req).catch(() => ({}));
      const meeting = (await app.store.read('meetings')).find(r => String(r.id) === String(id));
      if (!meeting) return fail(res, '会议纪要记录不存在', 404);
      if (meeting.status === 'analyzing') return fail(res, '会议纪要仍在提炼中，请稍候', 409);
      if (meeting.status === 'failed') return fail(res, '会议纪要提炼失败，请先重试提炼', 409);
      const allChanges = (await app.store.read('meeting_changes')).filter(c => String(c.meeting_id) === String(id));
      const pending = allChanges.filter(c => c.state !== 'applied');
      if (!pending.length) return fail(res, '没有待应用的变更建议', 409);
      let selected;
      if (Array.isArray(body.change_ids)) {
        if (!body.change_ids.length) return fail(res, '请至少选择一项变更建议');
        const wanted = new Set(body.change_ids.map(String));
        selected = allChanges.filter(c => wanted.has(String(c.id)));
        if (selected.length !== wanted.size) return fail(res, '包含不属于本次会议的变更建议', 400);
        if (selected.some(c => c.state === 'applied')) return fail(res, '部分变更建议已经应用，不能重复应用', 409);
      } else {
        selected = pending;
      }
      if (!selected.length) return fail(res, '请至少选择一项变更建议');
      const tasks = await app.store.read('gantt_tasks');
      const normChanges = selected.map(c => Object.assign(gantt.rowToChange(c), { meeting_id: id }));
      const applied = gantt.applyChanges(tasks, normChanges, meeting.project_id);
      if (!applied.ok) return fail(res, applied.error, 409);
      const now = nowStr();
      const changeRows = applied.results.map(rs => ({
        id: newId(), project_id: meeting.project_id, task_id: rs.task_id, task_title: rs.title, source: 'meeting',
        meeting_id: id, change_id: rs.change.id, action: rs.action,
        before_json: rs.before ? JSON.stringify(rs.before) : '',
        after_json: rs.after ? JSON.stringify(rs.after) : '',
        summary: gantt.summarizeChange(rs.action, rs.before, rs.after), created_at: now
      }));
      try {
        await app.store.write('gantt_tasks', applied.tasks);
        await app.store.append('gantt_changes', changeRows);
        const resultByChange = new Map(applied.results.map(rs => [String(rs.change.id), rs]));
        for (const c of selected) {
          const rs = resultByChange.get(String(c.id));
          await app.store.update('meeting_changes', x => String(x.id) === String(c.id), {
            state: 'applied', applied_at: now, result_task_id: rs.task_id,
            before_json: rs.before ? JSON.stringify(rs.before) : '',
            after_json: rs.after ? JSON.stringify(rs.after) : '',
            updated_at: now
          });
        }
        const remaining = (await app.store.read('meeting_changes')).filter(c => String(c.meeting_id) === String(id) && c.state !== 'applied');
        const allApplied = remaining.length === 0;
        const patchMeeting = { applied_at: now, updated_at: now };
        if (allApplied) patchMeeting.status = 'applied';
        await app.store.update('meetings', r => String(r.id) === String(id), patchMeeting);
      } catch (e) {
        await app.store.write('gantt_tasks', tasks).catch(() => { });
        const logIds = new Set(changeRows.map(c => c.id));
        await app.store.remove('gantt_changes', r => logIds.has(String(r.id))).catch(() => { });
        for (const c of selected) {
          await app.store.update('meeting_changes', x => String(x.id) === String(c.id), {
            state: 'proposed', applied_at: '', result_task_id: '', before_json: '', after_json: '', updated_at: nowStr()
          }).catch(() => { });
        }
        return fail(res, '应用变更失败：' + String((e && e.message) || e), 500);
      }
      const freshMeeting = (await app.store.read('meetings')).find(r => String(r.id) === String(id));
      const freshRecord = (await readMeetingRecords(app, {})).find(x => String(x.id) === String(id)) || null;
      return ok(res, { applied: changeRows.length, meeting: freshMeeting, changes: freshRecord ? freshRecord.changes : [] });
    }

    // ============ 目标队列（Feature Queue，v1.7）============
    // 定位：把「想做的功能」逐项排队 → AI 评估优先级/复杂度/依赖 → 用户确认 → 生成开发提示词。
    // evaluate / apply 必须注册在 /api/queue/:id 通用分支之前，否则会被当成 id 查不到而 404。
    if (pathname === '/api/queue' && method === 'GET') {
      const pid = urlObj.searchParams.get('project_id') || '';
      let list = await app.store.read('feature_queue');
      if (pid) list = list.filter(q => q.project_id === pid);
      list = list.slice().sort((a, b) =>
        (toInt(a.sort_order, 0) - toInt(b.sort_order, 0)) || String(a.created_at).localeCompare(String(b.created_at)));
      return ok(res, list);
    }

    if (pathname === '/api/queue' && method === 'POST') {
      const b = await readBody(req);
      if (!b.project_id) return fail(res, '必须选择所属项目');
      if (!b.title || !String(b.title).trim()) return fail(res, '功能标题不能为空');
      const projects = await app.store.read('projects');
      if (!projects.find(p => p.id === b.project_id)) return fail(res, '项目不存在', 404);
      const now = nowStr();
      const siblings = (await app.store.read('feature_queue')).filter(q => q.project_id === b.project_id);
      const row = {
        id: '',
        project_id: b.project_id,
        title: String(b.title).trim(),
        description: String(b.description || ''),
        status: 'draft', priority: '', complexity: 0,
        depends_on: '', ai_summary: '', dev_prompt: '',
        sort_order: siblings.length + 1,
        assessed_at: '',
        is_demo: 0, created_at: now, updated_at: now
      };
      await app.store.append('feature_queue', [row]);
      const rows = await app.store.read('feature_queue');
      return ok(res, rows[rows.length - 1]);
    }

    if (pathname === '/api/queue/evaluate' && method === 'POST') {
      const b = await readBody(req);
      const pid = String(b.project_id || '');
      if (!pid) return fail(res, '必须指定项目');
      const projects = await app.store.read('projects');
      const project = projects.find(p => p.id === pid);
      if (!project) return fail(res, '项目不存在', 404);
      // 已放弃的项不再参与评估
      const items = (await app.store.read('feature_queue')).filter(q => q.project_id === pid && q.status !== 'dismissed');
      if (!items.length) return fail(res, '该项目的目标队列为空（或已全部放弃），请先添加功能');
      const settings = await getSettings(app);
      const channel = settings.dispatch_channel || 'manual';
      const prompt = queueEval.buildEvalPrompt(project, items, String(b.feedback || ''), promptLib.buildVars(project, null));

      // manual 通道不做外部调用：只把评估提示词交回前端展示，供复制到任意 AI 工具
      if (channel === 'manual') {
        return ok(res, { channel, prompt });
      }

      // api / cli：直接派发评估（自带超时、密钥只读 config.local.json），cwd 用项目 folder_path（若存在）
      const res2 = await dispatchOnce(app, settings, {
        channel, prompt, cwd: project.folder_path, project, task: null
      });
      if (!res2.ok) {
        return fail(res, `评估执行失败（${channel}）：${trunc(String(res2.error || ''), 300)}`, 502);
      }
      const assessment = queueEval.parseAssessment(res2.output || '');
      if (!assessment) {
        // 解析失败不静默：带回原始输出片段，前端降级为 manual 粘贴流程
        return ok(res, {
          channel, ok: false, prompt,
          error: '无法从 AI 输出中解析出结构化评估结果，请把原始输出粘回来人工应用',
          rawOutput: trunc(String(res2.output || ''), 2000)
        });
      }
      return ok(res, { channel, ok: true, prompt, assessment, durationMs: res2.durationMs });
    }

    if (pathname === '/api/queue/apply' && method === 'POST') {
      const b = await readBody(req);
      const pid = String(b.project_id || '');
      if (!pid) return fail(res, '必须指定项目');
      // assessment 可以是前端编辑过的对象，也可以是 AI 返回的原文（字符串，服务端容错解析）
      let assessment = b.assessment;
      if (typeof assessment === 'string') assessment = queueEval.parseAssessment(assessment);
      if (!assessment || !Array.isArray(assessment.items)) {
        return fail(res, '评估结果无法解析：请检查粘贴的 JSON 是否完整（需要含 items 数组）');
      }
      const items = (await app.store.read('feature_queue')).filter(q => q.project_id === pid);
      if (!items.length) return fail(res, '该项目的目标队列为空');
      const { applied, unmatched, overview } = queueEval.matchAndApply(items, assessment);
      if (applied.length) {
        // 合并为一次读-改-写：原先每项一次 update，而每次 update 都重写整张 feature_queue ——
        // 50 项评估就是 50 次「序列化 + fsync + rename」。store.update 的 patch 支持函数形态，
        // 按 id 取回各自 patch，匹配集合一次写入；结果与逐项写完全一致（各项 id 互不相交）。
        const patchById = new Map(applied.map(a => [a.id, a.patch]));
        await app.store.update('feature_queue', r => patchById.has(r.id), r => patchById.get(r.id));
      }
      return ok(res, { applied: applied.length, unmatched, overview });
    }

    if (seg[0] === 'api' && seg[1] === 'queue' && seg[2]) {
      const id = seg[2];
      const sub = seg[3] || '';
      const rows = await app.store.read('feature_queue');
      const item = rows.find(q => q.id === id);
      if (!item) return fail(res, '队列项不存在', 404);

      if (!sub && method === 'PATCH') {
        const b = await readBody(req);
        const patch = {};
        for (const f of ['title', 'description', 'status', 'priority', 'depends_on']) {
          if (b[f] !== undefined) patch[f] = String(b[f]);
        }
        // 长文本与 apply 路径（queueEval.matchAndApply）保持一致的截断策略
        if (b.ai_summary !== undefined) patch.ai_summary = trunc(String(b.ai_summary), 2000);
        if (b.dev_prompt !== undefined) patch.dev_prompt = trunc(String(b.dev_prompt), 8000);
        if (b.complexity !== undefined) patch.complexity = Math.max(0, Math.min(5, toInt(b.complexity, 0)));
        if (b.sort_order !== undefined) patch.sort_order = toInt(b.sort_order, toInt(item.sort_order, 0));
        if (patch.title !== undefined && !patch.title.trim()) return fail(res, '功能标题不能为空');
        if (patch.status !== undefined && !QUEUE_STATUS.includes(patch.status)) {
          return fail(res, '非法状态：' + patch.status);
        }
        if (patch.priority !== undefined && patch.priority !== '' && !QUEUE_PRIORITY.includes(patch.priority)) {
          return fail(res, '非法优先级：' + patch.priority);
        }
        await app.store.update('feature_queue', r => r.id === id, patch);
        const rows2 = await app.store.read('feature_queue');
        return ok(res, rows2.find(q => q.id === id));
      }
      if (!sub && method === 'DELETE') {
        const n = await app.store.remove('feature_queue', r => r.id === id);
        // 顺带清理同项目其它项 depends_on 里指向该项的悬空 id
        await app.store.update('feature_queue',
          r => r.project_id === item.project_id && String(r.depends_on || '').split(',').includes(id),
          r => ({ depends_on: String(r.depends_on || '').split(',').filter(x => x !== id).join(',') }));
        return ok(res, { deleted: n });
      }
      if (sub === 'confirm' && method === 'POST') {
        await app.store.update('feature_queue', r => r.id === id, { status: 'confirmed' });
        const rows2 = await app.store.read('feature_queue');
        return ok(res, rows2.find(q => q.id === id));
      }
      if (sub === 'to-task' && method === 'POST') {
        // 转任务仅在「已确认」后允许：评估建议 → 用户拍板 → 才进入执行队列。
        // CAS 式状态翻转：先把 confirmed 原子地改成 doing，成功才建任务。
        // 双击 / 多标签页并发时只有一个请求能拿到翻转权，不会重复建任务。
        const flipped = await app.store.update('feature_queue', r => r.id === id && r.status === 'confirmed', { status: 'doing' });
        if (!flipped) {
          const cur = (await app.store.read('feature_queue')).find(q => q.id === id);
          return fail(res, cur && cur.status === 'doing'
            ? '该队列项已转为任务，请勿重复操作'
            : '仅「已确认」的队列项才能转为任务，请先确认该项评估结果');
        }
        const now = nowStr();
        const row = {
          id: '',
          project_id: item.project_id,
          title: item.title,
          type: 'requirement',
          priority: QUEUE_PRIORITY.includes(item.priority) ? item.priority : 'P1',
          status: 'todo',
          goal: item.description || item.ai_summary || '',
          acceptance: '', due: '', model_hint: '',
          complexity: toInt(item.complexity, 0),
          dispatch_channel: '',
          run_count: 0, is_demo: 0, created_at: now, updated_at: now
        };
        try {
          await app.store.append('tasks', [row]);
        } catch (e) {
          // 建任务失败时把状态还回去，避免队列项卡在 doing
          await app.store.update('feature_queue', r => r.id === id, { status: 'confirmed' });
          throw e;
        }
        const tasks2 = await app.store.read('tasks');
        const rows2 = await app.store.read('feature_queue');
        return ok(res, { task: tasks2[tasks2.length - 1], item: rows2.find(q => q.id === id) });
      }
    }

    // ============ 规则同步（Rule Sync，v1.9）============
    // 定位：规则单一可信源（data/rules/<slug>.md）→ 三目标分发 → 状态监控 → 漂移告警。
    // 写入器只碰全局工具目录（~/.claude ~/.codebuddy ~/.zcode），与 scanner 的只读扫描路径严格隔离。
    // sync / check / backups 必须注册在 /api/rules/:id 通用分支之前，否则会被当成 id 查不到而 404。
    if (pathname === '/api/rules' && method === 'GET') {
      const rules = await app.store.read('rules');
      const syncs = await app.store.read('rule_syncs');
      const matrix = {};
      for (const s of syncs) {
        if (!matrix[s.rule_id]) matrix[s.rule_id] = {};
        matrix[s.rule_id][s.target] = {
          status: s.status, synced_at: s.synced_at, checked_at: s.checked_at,
          target_path: s.target_path, error: s.error,
          detail: safeJson(s.detail, null)
        };
      }
      return ok(res, {
        items: rules.map(r => Object.assign({}, r, { syncs: matrix[r.id] || {} })),
        targets: rulesync.TARGET_TYPES,
        labels: rulesync.TARGET_LABELS,
        paths: rulesync.describeTargets(rulesync.resolvePaths(app.ruleSyncHome))
      });
    }

    if (pathname === '/api/rules' && method === 'POST') {
      const b = await readBody(req);
      const input = rulesync.validateRuleInput(b);
      if (input.error) return fail(res, input.error);
      const rule = await rulesync.createRule(app.store, app.dataDir, input);
      return ok(res, rule);
    }

    // 全量同步（= 所有启用规则重新覆盖；可传 target 只同步一类目标）。
    // 与「打开数据目录」同一条安全边界：效果是改写机主的全局工具配置文件，只放行 loopback。
    if (pathname === '/api/rules/sync' && method === 'POST') {
      if (!folderPicker.isLoopback((req.socket && req.socket.remoteAddress) || '')) {
        return fail(res, '只能在本机操作：规则同步会改写本机 AI 工具的全局配置文件。', 403);
      }
      const b = await readBody(req).catch(() => ({}));
      const target = String(b.target || '').trim();
      if (target && !rulesync.TARGET_TYPES.includes(target)) return fail(res, '未知同步目标：' + target);
      const r = await rulesync.syncAll(ruleSyncCtx(app), target || null);
      return ok(res, r);
    }

    // 漂移检测（只读重算，绝不写目标文件）
    if (pathname === '/api/rules/check' && method === 'POST') {
      const r = await rulesync.checkAll(ruleSyncCtx(app));
      return ok(res, r);
    }

    // 最近备份清单（取最近一份可手工回滚）
    if (pathname === '/api/rules/backups' && method === 'GET') {
      const list = await rulesync.listBackups(app.dataDir);
      return ok(res, { items: list.slice(0, 20), backupRoot: path.join(app.dataDir, 'rules-backups') });
    }

    // 全局规则发现（只读）：列出本机 AI 工具全局目录里已有、尚未纳入规则库的规则
    if (pathname === '/api/rules/discover' && method === 'GET') {
      const library = await app.store.read('rules');
      const r = await rulesync.discoverSources({ homeDir: app.ruleSyncHome, library });
      return ok(res, r);
    }

    // 批量导入候选规则（逐条建库，单条失败不影响其余；导入只进规则库，不分发）
    if (pathname === '/api/rules/import' && method === 'POST') {
      const b = await readBody(req);
      const entries = Array.isArray(b.items) ? b.items : [];
      if (!entries.length) return fail(res, '没有选中任何要导入的规则');
      for (const e of entries) {
        if (!Array.isArray(e.targets) || !e.targets.length) e.targets = rulesync.TARGET_TYPES.slice();
      }
      const r = await rulesync.importRules(app.store, app.dataDir, entries);
      return ok(res, r);
    }

    if (seg[0] === 'api' && seg[1] === 'rules' && seg[2]) {
      const id = seg[2];
      const sub = seg[3] || '';
      const rule = await rulesync.getRule(app.store, id);
      if (!rule) return fail(res, '规则不存在', 404);

      if (!sub && method === 'GET') {
        const body = await fsp.readFile(path.join(app.dataDir, 'rules', rule.slug + '.md'), 'utf8').catch(() => '');
        const syncs = (await app.store.read('rule_syncs')).filter(s => s.rule_id === id);
        return ok(res, { rule, body, syncs });
      }
      if (!sub && method === 'PUT') {
        const b = await readBody(req);
        const updated = await rulesync.updateRule(app.store, app.dataDir, rule, b);
        return ok(res, updated);
      }
      if (!sub && method === 'DELETE') {
        const n = await rulesync.deleteRule(app.store, app.dataDir, rule);
        return ok(res, { deleted: n });
      }
      // 单规则同步（「重新覆盖」同一条路径：先备份后幂等写），可传 target 只同步一类目标
      if (sub === 'sync' && method === 'POST') {
        if (!folderPicker.isLoopback((req.socket && req.socket.remoteAddress) || '')) {
          return fail(res, '只能在本机操作：规则同步会改写本机 AI 工具的全局配置文件。', 403);
        }
        const b = await readBody(req).catch(() => ({}));
        const target = String(b.target || '').trim();
        if (target && !rulesync.TARGET_TYPES.includes(target)) return fail(res, '未知同步目标：' + target);
        if (target && !rulesync.ruleTargets(rule).includes(target)) return fail(res, '该规则未启用目标：' + target);
        const r = await rulesync.syncRule(rule, ruleSyncCtx(app), { target: target || null });
        return ok(res, r);
      }
    }

    // ============ 统一记忆盘点与记忆库（Memory Hub，M12.1 只读盘点 + M12.2 记忆库）============
    // 记忆含个人规则与项目笔记：所有记忆接口只放行 loopback。
    // M12.2 只写本软件自己的 dataDir（data/memory/*.md + memory_items/ memory_targets.csv），
    // 绝不写任何 AI 工具目录；向工具分发属于 M12.3。
    if (pathname.indexOf('/api/memory/') === 0) {
      if (!folderPicker.isLoopback((req.socket && req.socket.remoteAddress) || '')) {
        return fail(res, '记忆只在运行本服务的这台机器上可查看（涉及个人规则与项目笔记）。', 403);
      }
      const memProjects = await app.store.read('projects');
      const memRules = await app.store.read('rules');
      const memRulesWithBody = [];
      for (const r of memRules) {
        let body = '';
        try { body = await fsp.readFile(path.join(app.dataDir, 'rules', r.slug + '.md'), 'utf8'); } catch (e) { body = ''; }
        memRulesWithBody.push(Object.assign({}, r, { body: body }));
      }
      const memCtx = { homeDir: app.memoryHome || undefined, projects: memProjects, rules: memRulesWithBody };
      const buildSnapshot = (force) => memory.getSnapshotCached(memCtx, force);
      const publicSnapshot = (snap) => {
        const data = Object.assign({}, snap);
        data.items = snap.items.map((x) => { const y = Object.assign({}, x); delete y.body; return y; });
        return data;
      };
      const forceScan = pathname === '/api/memory/scan' && method === 'POST';

      // ---- 盘点概览 / 强制扫描 ----
      if ((pathname === '/api/memory/overview' && method === 'GET') || forceScan) {
        const snap = buildSnapshot(forceScan);
        const lib = await memorylib.listItems(app.store);
        const byOrigin = {};
        for (const it of lib) {
          if (it.origin_path && it.origin_hash) byOrigin[it.origin_path + '|' + it.origin_hash] = it.id;
        }
        for (const x of snap.items) {
          const key = String(x.path || '') + '|' + String(x.bodyHash || '');
          if (byOrigin[key]) { x.inLibrary = true; x.libraryId = byOrigin[key]; }
        }
        const data = publicSnapshot(snap);
        data.libraryStats = await memorylib.stats(app.store);
        data.targets = { types: memorylib.TARGET_TYPES, labels: memorylib.TARGET_LABELS };
        const decisions = await memorylib.getSuggestionDecisions(app.store);
        data.suggestions = (data.suggestions || []).map((x) => Object.assign({}, x, { decision: decisions[x.id] || null }));
        await memorylib.recordHealthSnapshot(app.store, snap);
        data.trend = await memorylib.getHealthTrend(app.store, 14);
        const importedPaths = new Set(lib.filter((x) => x.origin_tool === 'rulesync').map((x) => x.origin_path));
        data.rulesImportable = memRules.filter((r) => String(r.enabled) !== '0' && !importedPaths.has('rule:' + r.slug)).length;
        await persistMemorySources(app, snap);
        return ok(res, data);
      }

      // ---- 扫描条目详情（M12.1）----
      const mm = /^\/api\/memory\/items\/([^/]+)$/.exec(pathname);
      if (mm && method === 'GET') {
        const snap = buildSnapshot(false);
        const item = snap.items.find((x) => x.id === mm[1]);
        if (!item) return fail(res, '记忆条目不存在或已变化，请重新扫描', 404);
        return ok(res, item);
      }

      // ---- 记忆库 CRUD（M12.2）----
      if (pathname === '/api/memory/library' && method === 'GET') {
        return ok(res, {
          items: await memorylib.listItems(app.store),
          stats: await memorylib.stats(app.store),
          targets: { types: memorylib.TARGET_TYPES, labels: memorylib.TARGET_LABELS },
          kinds: memorylib.KIND_LABELS,
          scopes: memorylib.SCOPE_LABELS,
          statuses: memorylib.STATUS_LABELS
        });
      }
      if (pathname === '/api/memory/library' && method === 'POST') {
        const b = await readBody(req);
        const r = await memorylib.createItem(app.store, app.dataDir, b);
        if (r.error) return fail(res, r.error);
        return ok(res, r.item);
      }
      if (pathname === '/api/memory/library/adopt' && method === 'POST') {
        const b = await readBody(req);
        const ids = Array.isArray(b.itemIds) ? b.itemIds : [];
        if (!ids.length) return fail(res, '没有选中要纳管的条目');
        const snap = buildSnapshot(false);
        const picked = snap.items.filter((x) => ids.indexOf(x.id) >= 0);
        if (!picked.length) return fail(res, '扫描快照里找不到这些条目，请重新扫描');
        const r = await memorylib.adoptItems(app.store, app.dataDir, picked);
        return ok(res, r);
      }
      const lm = /^\/api\/memory\/library\/([^/]+)$/.exec(pathname);
      if (lm) {
        const id = lm[1];
        if (method === 'GET') {
          const item = await memorylib.getItem(app.store, app.dataDir, id);
          if (!item) return fail(res, '记忆条目不存在', 404);
          return ok(res, item);
        }
        if (method === 'PUT') {
          const b = await readBody(req);
          const r = await memorylib.updateItem(app.store, app.dataDir, id, b);
          if (r.error) return fail(res, r.error);
          return ok(res, r.item);
        }
        if (method === 'DELETE') {
          const r = await memorylib.deleteItem(app.store, app.dataDir, id);
          return ok(res, r);
        }
      }

      // ---- 分发（M12.3）：预览 / 确认写入 / 漂移检测 ----
      if (pathname === '/api/memory/sync/preview' && method === 'POST') {
        const b = await readBody(req);
        const itemsFull = await memorylib.listItemsFull(app.store, app.dataDir);
        const ctx = { homeDir: app.memoryHome || undefined, dataDir: app.dataDir, projects: memProjects };
        return ok(res, memorysync.preview(itemsFull, ctx, { itemIds: b.itemIds, targets: b.targets }));
      }
      if (pathname === '/api/memory/sync' && method === 'POST') {
        const b = await readBody(req);
        if (b.confirm !== true) return fail(res, '写入前需要确认：请先调用 /api/memory/sync/preview 查看 diff，再带 confirm=true 提交', 400);
        const itemsFull = await memorylib.listItemsFull(app.store, app.dataDir);
        const ctx = { homeDir: app.memoryHome || undefined, dataDir: app.dataDir, projects: memProjects };
        const r = await memorysync.sync(app.store, app.dataDir, ctx, itemsFull, b);
        return ok(res, r);
      }
      if (pathname === '/api/memory/sync/check' && method === 'POST') {
        const b = await readBody(req).catch(() => ({}));
        const itemsFull = await memorylib.listItemsFull(app.store, app.dataDir);
        const ctx = { homeDir: app.memoryHome || undefined, dataDir: app.dataDir, projects: memProjects };
        return ok(res, await memorysync.check(app.store, itemsFull, ctx, { itemIds: b.itemIds }));
      }
      if (pathname === '/api/memory/sync/status' && method === 'GET') {
        const items = await memorylib.listItems(app.store);
        return ok(res, {
          items: items,
          targets: { types: memorylib.TARGET_TYPES, labels: memorylib.TARGET_LABELS }
        });
      }

      // ---- 建议决策与执行（M12.4）----
      if (pathname === '/api/memory/suggestions/decisions' && method === 'GET') {
        return ok(res, { decisions: await memorylib.getSuggestionDecisions(app.store) });
      }
      const sm = /^\/api\/memory\/suggestions\/([^/]+)\/(decision|accept)$/.exec(pathname);
      if (sm) {
        const sid = sm[1];
        const action = sm[2];
        if (action === 'decision' && method === 'POST') {
          const b = await readBody(req);
          const status = String(b.status || 'ignored');
          if (['ignored', 'new'].indexOf(status) < 0) return fail(res, '决策状态只能是 ignored / new（接受请走 accept）');
          const row = await memorylib.decideSuggestion(app.store, sid, status, b.note || '', {});
          return ok(res, row);
        }
        if (action === 'accept' && method === 'POST') {
          const snap = buildSnapshot(false);
          const sug = (snap.suggestions || []).find((x) => x.id === sid);
          if (!sug) return fail(res, '建议不存在或已变化，请重新扫描', 404);
          const ids = (sug.payload && Array.isArray(sug.payload.itemIds)) ? sug.payload.itemIds : [];
          if (!ids.length) return fail(res, '该建议暂不支持自动执行（没有可纳管条目），可忽略或按提示手动处理');
          const picked = snap.items.filter((x) => ids.indexOf(x.id) >= 0);
          if (!picked.length) return fail(res, '建议涉及的条目已变化，请重新扫描');
          const ad = await memorylib.adoptItems(app.store, app.dataDir, picked);
          const targetsByType = { 'shared-home': ['shared-agents'], 'promote-project': ['project-agents'] };
          const targets = targetsByType[sug.type] || [];
          for (const it of ad.items || []) {
            if (targets.length) {
              try { await memorylib.updateItem(app.store, app.dataDir, it.id, { targets: targets }); } catch (e) { }
            }
          }
          const note = '纳管 ' + ad.created + ' 条' + (targets.length ? '，目标 ' + targets.join(',') : '');
          await memorylib.decideSuggestion(app.store, sid, 'accepted', note,
            { type: sug.type, title: sug.title, payload: sug.payload || {} });
          return ok(res, { created: ad.created, skipped: ad.skipped, failed: ad.failed, targets: targets, items: ad.items || [], note: note });
        }
      }

      // ---- 移除已分发内容 / 备份（M12.4）----
      if (pathname === '/api/memory/sync/remove' && method === 'POST') {
        const b = await readBody(req);
        if (b.confirm !== true) return fail(res, '移除前需要确认：请传 confirm=true', 400);
        const itemsFull = await memorylib.listItemsFull(app.store, app.dataDir);
        const ctx = { homeDir: app.memoryHome || undefined, dataDir: app.dataDir, projects: memProjects };
        const r = await memorysync.remove(app.store, app.dataDir, ctx, itemsFull, {
          itemIds: b.itemIds, targets: b.targets, force: b.force === true
        });
        return ok(res, r);
      }
      if (pathname === '/api/memory/backups' && method === 'GET') {
        return ok(res, memorysync.listBackups(app.dataDir, 20));
      }

      // ---- 体检趋势 / 规则库桥接（M12.5）----
      if (pathname === '/api/memory/trend' && method === 'GET') {
        const days = toInt(urlObj.searchParams.get('days'), 14);
        return ok(res, { items: await memorylib.getHealthTrend(app.store, days) });
      }
      if (pathname === '/api/memory/import/rules' && method === 'POST') {
        const r = await memorylib.importRules(app.store, app.dataDir);
        return ok(res, r);
      }

      // ---- 项目视角（M12.2）：记忆覆盖 + 记忆库条目 + 会话数 ----
      if (pathname === '/api/memory/projects' && method === 'GET') {
        const snap = buildSnapshot(false);
        const lib = await memorylib.listItems(app.store);
        const home = app.memoryHome || process.env.PM_MEMORY_HOME || os.homedir();
        const sessions = memory.projectSessionCounts(home, memProjects);
        const byProject = {};
        for (const it of lib) {
          if (!it.project_id) continue;
          if (!byProject[it.project_id]) byProject[it.project_id] = [];
          byProject[it.project_id].push({ id: it.id, title: it.title, kind: it.kind, status: it.status, enabled: it.enabled });
        }
        return ok(res, {
          items: (snap.projects || []).map((p) => Object.assign({}, p, {
            libraryItems: byProject[p.id] || [],
            libraryCount: (byProject[p.id] || []).length,
            sessionCounts: sessions[p.id] || { dsh: 0, kimi: 0 }
          })),
          tools: snap.tools.map((t) => ({ id: t.id, name: t.name, installed: t.installed, sessionCount: t.sessionCount })),
          targets: { types: memorylib.TARGET_TYPES, labels: memorylib.TARGET_LABELS }
        });
      }
      return fail(res, '未知记忆接口', 404);
    }

    // ============ 总览 ============
    if (pathname === '/api/dashboard' && method === 'GET') {
      await taskArchive.archiveStaleTasks(app.store);
      const projects = (await app.store.read('projects'));
      const tasks = await app.store.read('tasks');
      const commits = await app.store.read('commits');
      const scans = await app.store.read('scans');
      const today = todayStr();
      const weekAgo = new Date(); weekAgo.setDate(weekAgo.getDate() - 7);
      const weekStr = fmtDate(weekAgo);

      const pmap = {};
      for (const p of projects) pmap[p.id] = p.name;

      // 今天要处理
      const todayItems = tasks
        .filter(t => t.status !== 'done' && t.status !== 'archived' && t.due)
        .map(t => Object.assign({}, t, {
          project_name: pmap[t.project_id] || '(未关联)',
          overdue: t.due < today ? 1 : 0,
          daysLeft: daysBetween(t.due, today)
        }))
        .filter(t => t.overdue || t.daysLeft <= 3)
        .sort((a, b) => {
          if (a.overdue !== b.overdue) return b.overdue - a.overdue;
          const pa = ['P0', 'P1', 'P2'].indexOf(a.priority), pb = ['P0', 'P1', 'P2'].indexOf(b.priority);
          const oa = pa < 0 ? 9 : pa, ob = pb < 0 ? 9 : pb;
          if (oa !== ob) return oa - ob;
          return String(a.due).localeCompare(String(b.due));
        });

      const weekCommits = commits.filter(c => String(c.date).slice(0, 10) >= weekStr).length;
      const todayScans = scans.filter(s => String(s.scanned_at).slice(0, 10) === today).length;

      // 近 12 周提交趋势
      const weeks = [];
      for (let i = 11; i >= 0; i--) {
        const end = new Date(); end.setDate(end.getDate() - i * 7);
        const start = new Date(end); start.setDate(start.getDate() - 7);
        const s = fmtDate(start), e = fmtDate(end);
        const n = commits.filter(c => { const d = String(c.date).slice(0, 10); return d > s && d <= e; }).length;
        weeks.push({ label: `${s.slice(5)}`, count: n });
      }

      return ok(res, {
        stats: {
          projectCount: projects.length,
          activeTasks: tasks.filter(t => t.status === 'doing').length,
          todoTasks: tasks.filter(t => t.status === 'todo').length,
          overdueTasks: tasks.filter(t => t.status !== 'done' && t.status !== 'archived' && t.due && t.due < today).length,
          weekCommits,
          todayScans,
          totalCommits: commits.length
        },
        todayItems: todayItems.slice(0, 20),
        projects: projects.map(p => decorateProject(p, buildLastScanIndex(scans))),
        weekTrend: weeks
      });
    }

    // ============ 夜间调度 ============
    if (pathname === '/api/night/run' && method === 'POST') {
      const r = await app.scheduler.runNightCycle('simulate');
      return ok(res, r);
    }
    if (pathname === '/api/night/runs' && method === 'GET') {
      const rows = (await app.store.read('night_runs')).slice(-50).reverse();
      return ok(res, rows);
    }

    // ============ 项目状态咨询（只读问答，基于本地项目数据）============
    // POST /api/consult { question, project_id?, lang? }
    // 纯本地聚合：不调用外部模型、不写任何 CSV；问题长度、项目归属与解析方式见 server/lib/consult.js。
    if (pathname === '/api/consult' && method === 'POST') {
      const b = await readBody(req, 64 * 1024);
      const settings = await getSettings(app);
      const [projects, tasks, commits, scans, analyses, featureQueue] = await Promise.all([
        app.store.read('projects'), app.store.read('tasks'), app.store.read('commits'),
        app.store.read('scans'), app.store.read('analyses'), app.store.read('feature_queue')
      ]);
      const r = consult.ask({ projects, tasks, commits, scans, analyses, featureQueue }, {
        question: b.question,
        projectId: String(b.project_id || '').trim(),
        hotProjectId: String(settings.hot_project_id || '').trim(),
        lang: b.lang === 'en' ? 'en' : 'zh',
        now: new Date()
      });
      if (!r.ok) return fail(res, r.error, r.code || 400);
      return ok(res, r.data);
    }

    // ============ 用户反馈（v2.1）============
    // 匿名提交、无需登录：本机单操作者把使用建议写进 data/feedback.csv。
    // 列表按提交时间倒序返回（含时间与正文）；权限沿用服务本身的边界
    // （仅回环 / 局域网模式口令），不新增账户体系。
    if (pathname === '/api/feedback' && method === 'GET') {
      const limit = Math.min(500, Math.max(1, toInt(urlObj.searchParams.get('limit'), 200)));
      const rows = await app.store.read('feedback');
      const items = rows.slice().reverse().sort((a, b) =>
        String(b.created_at || '').localeCompare(String(a.created_at || ''))).slice(0, limit);
      return ok(res, { items, total: rows.length });
    }

    if (pathname === '/api/feedback' && method === 'POST') {
      const b = await readBody(req, 64 * 1024);
      const content = typeof b.content === 'string' ? b.content.trim() : '';
      if (!content) return fail(res, '反馈内容不能为空');
      if (content.length > FEEDBACK_MAX) return fail(res, '反馈内容不能超过 ' + FEEDBACK_MAX + ' 个字符');
      const source = b.source === 'dsh' ? 'dsh' : 'web';
      // 可选云端收集（CloudBase HTTP 云函数）：成功后才写本机反馈表。
      const remote = await forwardFeedbackToCloud(app, content, source);
      if (remote.configured && !remote.ok) {
        return fail(res, '云端反馈收集失败：' + (remote.error || '请稍后重试'), 502);
      }
      const row = { id: newId(), content, source, created_at: nowStr() };
      await app.store.append('feedback', [row]);
      return ok(res, row);
    }

    // ============ 数据管理 ============
    if (pathname === '/api/export' && method === 'GET') {
      const out = {};
      for (const t of ['teams', 'project_groups', 'projects', 'tasks', 'commits', 'scans', 'night_runs', 'architectures', 'analyses', 'feature_queue', 'rules', 'rule_syncs', 'inspirations', 'inspiration_items', 'project_notes', 'feedback', 'gantt_items', 'memory_items', 'memory_targets', 'memory_sources', 'memory_suggestions', 'memory_health', 'settings']) {
        out[t] = await app.store.read(t);
      }
      for (const t of ['gantt_tasks', 'gantt_changes', 'meetings', 'meeting_items', 'meeting_changes']) {
        out[t] = await app.store.read(t);
      }
      const settings = await getSettings(app);
      if (settings.api_key) delete settings.api_key;
      out.settings_map = settings;
      return ok(res, out);
    }

    if (pathname === '/api/import' && method === 'POST') {
      const b = await readBody(req, 20 * 1024 * 1024);
      let n = 0;
      for (const t of ['teams', 'project_groups', 'projects', 'tasks', 'commits', 'scans', 'night_runs', 'feature_queue', 'inspirations', 'inspiration_items', 'project_notes', 'feedback', 'gantt_items', 'memory_items', 'memory_targets', 'memory_sources', 'memory_suggestions', 'memory_health']) {
        if (Array.isArray(b[t]) && b[t].length) { await app.store.append(t, b[t]); n += b[t].length; }
      }
      for (const t of ['gantt_tasks', 'gantt_changes', 'meetings', 'meeting_items', 'meeting_changes']) {
        if (Array.isArray(b[t]) && b[t].length) { await app.store.append(t, b[t]); n += b[t].length; }
      }
      return ok(res, { imported: n });
    }

    if (pathname === '/api/demo/clear' && method === 'POST') {
      const demoIds = new Set((await app.store.read('projects')).filter(r => String(r.is_demo) === '1').map(r => String(r.id)));
      const p = await app.store.remove('projects', r => String(r.is_demo) === '1');
      const t = await app.store.remove('tasks', r => String(r.is_demo) === '1');
      if (demoIds.size) await app.store.remove('gantt_items', r => demoIds.has(String(r.project_id)));
      const demoT = (await app.store.read('teams')).filter(r => String(r.is_demo) === '1');
      if (demoT.length) {
        const ids = new Set(demoT.map(r => String(r.id)));
        await app.store.remove('project_groups', r => ids.has(String(r.team_id || '')));
        const rest = (await app.store.read('projects')).filter(r => ids.has(String(r.team_id || '')));
        for (const pr of rest) await app.store.update('projects', r => r.id === pr.id, { team_id: '', group_id: '' });
      }
      const tm = await app.store.remove('teams', r => String(r.is_demo) === '1');
      return ok(res, { deletedProjects: p, deletedTasks: t, deletedTeams: tm });
    }

    if (pathname === '/api/reset' && method === 'POST') {
      const b = await readBody(req).catch(() => ({}));
      const table = b.table;
      if (!['tasks', 'commits', 'scans', 'night_runs'].includes(table)) return fail(res, '不支持清空该表');
      const n = await app.store.remove(table, () => true);
      return ok(res, { deleted: n });
    }

    return fail(res, '接口不存在：' + pathname, 404);
  } catch (e) {
    const msg = String((e && e.message) || e);
    app.log(`API 错误 ${method} ${pathname}: ${msg}`);
    return fail(res, msg, 500);
  }
}

// ---------------- 辅助 ----------------
/**
 * 建「项目 → 最近一次扫描」索引：一次遍历成 Map。
 * decorateProject 原先每次都要对 scans 全表 filter，调用形态是 rows.map(...) →
 * O(项目数 × 扫描记录数)：50 项目 × 1 万条扫描就是 50 万次比较/请求，
 * 而扫描记录只增不减，这个乘积会随时间线性变大。建一次索引后是 O(项目数 + 扫描数)。
 * 顺序写入、后写覆盖 → 与原实现「filter 后取最后一条」等价（scans 按追加时间递增）。
 */
function buildLastScanIndex(scans) {
  const idx = new Map();
  for (const s of scans || []) idx.set(s.project_id, s);
  return idx;
}

/**
 * @param {Object} p 项目行
 * @param {Map} lastScanIdx buildLastScanIndex 的产物（不再是 scans 数组）
 */
function decorateProject(p, lastScanIdx) {
  let recent = [];
  try { recent = safeJson(p.last_modified_files, []) || []; } catch (e) { recent = []; }
  const lastScan = (lastScanIdx && lastScanIdx.get(p.id)) || null;
  return Object.assign({}, p, {
    recent_files: recent,
    health: toInt(p.health, 0),
    file_count: toInt(p.file_count, 0),
    code_lines: toInt(p.code_lines, 0),
    favorite: toInt(p.favorite, 0),
    rel_scan: relTime(p.last_scan_at),
    rel_commit: relTime(p.last_commit_at),
    last_scan: lastScan
  });
}

/** 按项目 id 统计活动记录数（提交 + 任务 + 队列项 + 灵感条目 → hot_score / 最热门排序依据） */
function countByProjectId(rows) {
  const m = new Map();
  for (const r of rows || []) {
    const id = String((r && r.project_id) || '');
    if (!id) continue;
    m.set(id, (m.get(id) || 0) + 1);
  }
  return m;
}
/** 归一化日期字符串为 YYYY-MM-DD HH:mm:ss，便于按字典序比较 */
function normalizeStamp(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (!m) return s;
  const pad = (n) => String(n).padStart(2, '0');
  return m[1] + '-' + pad(m[2]) + '-' + pad(m[3]) + ' ' + pad(m[4] || 0) + ':' + pad(m[5] || 0) + ':' + pad(m[6] || 0);
}
/** 最近编辑时间：最近提交 / 最近改动文件 mtime 取最大值；都没有时回退项目记录更新时间 */
function projectLastEditedAt(p) {
  const recent = Array.isArray(p && p.recent_files) ? p.recent_files : [];
  let best = '';
  const consider = (v) => { const s = normalizeStamp(v); if (s && s > best) best = s; };
  consider(p && p.last_commit_at);
  recent.forEach(f => consider(f && f.mtime));
  if (best) return best;
  return normalizeStamp((p && (p.updated_at || p.created_at)) || '');
}

function maskKey(k) {
  if (!k) return '';
  if (k.length <= 8) return '****';
  return k.slice(0, 4) + '*'.repeat(Math.min(12, k.length - 8)) + k.slice(-4);
}

module.exports = {
  handle, getSettings, saveSettings, syncConfig, seedDemo, analyzeProject, analyzeAll,
  recoverStaleInspirations, recoverStaleMeetings, inspirationAiInfo, DEFAULT_SETTINGS
};
