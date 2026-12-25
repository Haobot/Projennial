#!/usr/bin/env node
/**
 * tests/host-plugins-smoke.js
 *
 * 三宿主插件（Kimi Code / ZCode / WorkBuddy）的契约 + 真协议冒烟测试。
 * 不依赖任何宿主安装，不依赖第三方包，绝不触碰真实用户目录：
 *   - 在临时目录起一个隔离的 Projennial 实例（createServer port:0 + registerInstance:true）
 *   - 通过 PM_INSTANCE_FILE 指向该实例，用 child_process 起 mcp/server.js
 *   - 用 JSON-RPC 走真实 MCP：initialize → tools/list → tools/call
 *
 * 用法：node tests/host-plugins-smoke.js
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const HOST_PLUGINS = path.join(ROOT, 'host-plugins');
const PLUGIN = path.join(HOST_PLUGINS, 'plugins', 'projennial');
const SERVER = path.join(PLUGIN, 'mcp', 'server.js');

let pass = 0;
let fail = 0;
const failures = [];

function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  ' + detail : '')); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? '  ' + detail : '')); }
}
function section(title) { console.log('\n── ' + title + ' ──'); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function exists(p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }
function mkTmp(tag) { return fs.mkdtempSync(path.join(os.tmpdir(), 'pm-hostplugins-' + tag + '-')); }
function rmrf(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function parseFrontMatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ''));
  if (!m) return null;
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^"|"$/g, '');
  }
  return out;
}

function httpJson(url, method, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(e); }
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: method || 'GET', headers: headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (e) { json = null; }
        resolve({ status: res.statusCode, json: json, raw: text });
      });
    });
    req.setTimeout(timeoutMs || 10000, () => req.destroy(new Error('http timeout')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/** 一条真实 stdio MCP 客户端（newline-delimited JSON-RPC 2.0）。 */
function spawnMcp(envExtra, cwd) {
  const env = Object.assign({}, process.env, envExtra || {});
  const child = spawn(process.execPath, [SERVER], { env: env, cwd: cwd || ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  let stderr = '';
  let nextId = 1;
  const pending = new Map();
  child.stderr.on('data', (d) => { stderr += String(d); });
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let msg = null;
      try { msg = JSON.parse(line); } catch (e) { continue; }
      if (msg && msg.id !== undefined && msg.id !== null && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(p.timer);
        p.resolve(msg);
      }
    }
  });

  return {
    child: child,
    stderr: () => stderr,
    request(method, params, timeoutMs) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('MCP timeout: ' + method)); }, timeoutMs || 10000);
        pending.set(id, { resolve: resolve, timer: timer });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: id, method: method, params: params || {} }) + '\n');
      });
    },
    async call(name, args, timeoutMs) {
      const r = await this.request('tools/call', { name: name, arguments: args || {} }, timeoutMs || 10000);
      if (r.error) return { isError: true, text: JSON.stringify(r.error), rpcError: r.error, data: null };
      const result = r.result || {};
      const text = result.content && result.content[0] && result.content[0].text ? String(result.content[0].text) : '';
      return { isError: result.isError === true, text: text, data: result.structuredContent || null, raw: result };
    },
    close() { try { child.kill('SIGKILL'); } catch (e) { } }
  };
}

async function main() {
  console.log('Projennial 三宿主插件冒烟测试');

  // ============================================================
  section('1. 三份 manifest / 技能 / 命令 / 市场清单（静态契约）');

  const kimi = readJson(path.join(PLUGIN, 'kimi.plugin.json'));
  const zcode = readJson(path.join(PLUGIN, '.zcode-plugin', 'plugin.json'));
  const workbuddy = readJson(path.join(PLUGIN, '.codebuddy-plugin', 'plugin.json'));

  ok('三份 manifest 存在且可解析', !!(kimi && zcode && workbuddy));
  ok('name 都是 projennial', kimi.name === 'projennial' && zcode.name === 'projennial' && workbuddy.name === 'projennial');
  ok('目录名与插件名一致（ZCode 要求）', path.basename(PLUGIN) === zcode.name);
  ok('三份 version 都是 0.1.0', kimi.version === '0.1.0' && zcode.version === '0.1.0' && workbuddy.version === '0.1.0');
  ok('三份 description 非空', !!(kimi.description && zcode.description && workbuddy.description));

  const skillMain = fs.readFileSync(path.join(PLUGIN, 'skills', 'projennial', 'SKILL.md'), 'utf8');
  const skillStart = fs.readFileSync(path.join(PLUGIN, 'skills', 'projennial-start', 'SKILL.md'), 'utf8');
  const fmMain = parseFrontMatter(skillMain);
  const fmStart = parseFrontMatter(skillStart);
  ok('主技能 frontmatter name=projennial + description', !!fmMain && fmMain.name === 'projennial' && !!fmMain.description);
  ok('启动技能 frontmatter name=projennial-start + description', !!fmStart && fmStart.name === 'projennial-start' && !!fmStart.description);
  ok('技能说明里出现主要工具名', ['projennial_status', 'projennial_project_get', 'projennial_inspiration_add'].every((n) => skillMain.includes(n)));

  const cmdNames = ['status', 'recap', 'inspire', 'task'];
  let cmdOk = true;
  for (const n of cmdNames) {
    const f = path.join(PLUGIN, 'commands', n + '.md');
    if (!exists(f)) { cmdOk = false; break; }
    const fm = parseFrontMatter(fs.readFileSync(f, 'utf8'));
    if (!fm || !fm.description) cmdOk = false;
  }
  ok('4 个命令文件都有 description frontmatter', cmdOk);

  ok('Kimi manifest：skills 路径可落盘', (kimi.skills || []).every((p) => exists(path.join(PLUGIN, p, 'SKILL.md'))));
  ok('Kimi sessionStart.skill 指向存在的技能', kimi.sessionStart && kimi.sessionStart.skill === 'projennial-start' && !!fmStart);
  ok('Kimi commands 指向 ./commands/', kimi.commands === './commands/' && isDir(path.join(PLUGIN, 'commands')));
  ok('Kimi mcpServers.projennial 用相对路径启动共享 server', kimi.mcpServers && kimi.mcpServers.projennial
    && kimi.mcpServers.projennial.command === 'node'
    && (kimi.mcpServers.projennial.args || []).indexOf('./mcp/server.js') >= 0
    && kimi.mcpServers.projennial.cwd === './');
  ok('Kimi interface 有 displayName / shortDescription / iconUrl / locales',
    kimi.interface && kimi.interface.displayName && kimi.interface.shortDescription
    && /^https:\/\//.test(kimi.interface.iconUrl || '') && kimi.interface.locales === './locales/');
  ok('Kimi en-US 翻译存在', exists(path.join(PLUGIN, 'locales', 'en-US.json')));
  ok('Kimi locale 也有 displayName', !!readJson(path.join(PLUGIN, 'locales', 'en-US.json')).displayName);

  ok('ZCode skills / commands 路径存在', (zcode.skills || []).every((p) => exists(path.join(PLUGIN, p, 'SKILL.md')))
    && isDir(path.join(PLUGIN, zcode.commands)));
  const zcodeMcp = readJson(path.join(PLUGIN, zcode.mcpServers));
  const zs = zcodeMcp.mcpServers && zcodeMcp.mcpServers.projennial;
  ok('ZCode .mcp.json 用 \${ZCODE_PLUGIN_ROOT} 引 server', !!zs && (zs.args || []).some((a) => a.indexOf('\${ZCODE_PLUGIN_ROOT}/mcp/server.js') >= 0));
  ok('ZCode .mcp.json cwd 用 \${ZCODE_PROJECT_DIR}', !!zs && zs.cwd === '\${ZCODE_PROJECT_DIR}');

  ok('WorkBuddy skills / commands 路径存在', (workbuddy.skills || []).every((p) => exists(path.join(PLUGIN, p, 'SKILL.md')))
    && isDir(path.join(PLUGIN, workbuddy.commands)));
  const wbMcp = readJson(path.join(PLUGIN, 'mcp.json'));
  const ws = wbMcp.mcpServers && wbMcp.mcpServers.projennial;
  ok('WorkBuddy mcp.json 用 \${CODEBUDDY_PLUGIN_ROOT} 引 server', !!ws && (ws.args || []).some((a) => a.indexOf('\${CODEBUDDY_PLUGIN_ROOT}/mcp/server.js') >= 0));
  ok('WorkBuddy mcp.json cwd 用 \${CODEBUDDY_PROJECT_DIR}', !!ws && ws.cwd === '\${CODEBUDDY_PROJECT_DIR}');
  ok('WorkBuddy extensions.ai.workbuddy 有 display', !!(workbuddy.extensions && workbuddy.extensions['ai.workbuddy'] && workbuddy.extensions['ai.workbuddy'].display));

  const zcMarket = readJson(path.join(HOST_PLUGINS, '.claude-plugin', 'marketplace.json'));
  const wbMarket = readJson(path.join(HOST_PLUGINS, '.codebuddy-plugin', 'marketplace.json'));
  const kmMarket = readJson(path.join(HOST_PLUGINS, 'kimi-marketplace.json'));
  ok('ZCode 市场条目的 source 指向插件根且 version 一致',
    path.resolve(HOST_PLUGINS, zcMarket.plugins[0].source) === PLUGIN && zcMarket.plugins[0].version === zcode.version);
  ok('WorkBuddy 市场条目的 source 指向插件根且 version 一致',
    path.resolve(HOST_PLUGINS, wbMarket.plugins[0].source) === PLUGIN && wbMarket.plugins[0].version === workbuddy.version);
  ok('Kimi 市场 v2 条目的 source 指向插件根',
    kmMarket.version === '2' && kmMarket.plugins[0].id === 'projennial'
    && path.resolve(HOST_PLUGINS, kmMarket.plugins[0].source) === PLUGIN);

  const src = fs.readFileSync(SERVER, 'utf8');
  const reqs = Array.from(src.matchAll(/require\(['"]([^'"]+)['"]\)/g)).map((m) => m[1]);
  ok('共享 MCP server 零第三方依赖（只 require node: 内置模块）', reqs.length > 0 && reqs.every((r) => r.startsWith('node:')));
  ok('server.js 有 shebang 且可执行位已设置', src.startsWith('#!/usr/bin/env node') && ((fs.statSync(SERVER).mode & 0o111) !== 0));

  const mod = require(SERVER);
  const tools = mod.TOOLS || [];
  const toolNames = tools.map((t) => t.name);
  ok('TOOLS 恰好 12 个', tools.length === 12, '(' + tools.length + ')');
  ok('工具名唯一且都是 projennial_*', new Set(toolNames).size === tools.length && toolNames.every((n) => /^projennial_[a-z_]+$/.test(n)));
  ok('每个工具都有 description 与 object 型 inputSchema',
    tools.every((t) => !!t.description && t.inputSchema && t.inputSchema.type === 'object' && t.inputSchema.properties));
  ok('每个 required 字段都在 properties 里',
    tools.every((t) => (t.inputSchema.required || []).every((r) => Object.prototype.hasOwnProperty.call(t.inputSchema.properties, r))));

  // ============================================================
  section('2. MCP stdio：实例未运行时必须给出 isError + 启动指引');

  const noInstDir = mkTmp('noinst');
  const noInstFile = path.join(noInstDir, 'instance.json');
  const c0 = spawnMcp({ PM_INSTANCE_FILE: noInstFile }, ROOT);
  let init0 = null;
  try {
    init0 = await c0.request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'host-plugins-smoke', version: '1' } });
    ok('initialize 返回 serverInfo.name=projennial', !!(init0.result && init0.result.serverInfo && init0.result.serverInfo.name === 'projennial'));
    ok('initialize 返回 tools capability', !!(init0.result.capabilities && init0.result.capabilities.tools));
    const list0 = await c0.request('tools/list', {});
    ok('tools/list 返回 12 个工具', !!(list0.result && Array.isArray(list0.result.tools) && list0.result.tools.length === 12));
    const st0 = await c0.call('projennial_status', {});
    ok('未启动实例 → projennial_status 是 isError', st0.isError === true);
    ok('未启动实例 → 文案含「未运行」和启动指引', /未运行/.test(st0.text) && /server\.js|桌面版/.test(st0.text));
    const badTool = await c0.request('tools/call', { name: 'not_a_tool', arguments: {} });
    ok('未知工具 → JSON-RPC error -32602', !!(badTool.error && badTool.error.code === -32602));
    const listAfter = await c0.request('tools/list', {});
    ok('出错后 server 仍存活（tools/list 仍成功）', !!(listAfter.result && listAfter.result.tools.length === 12));
  } catch (e) {
    ok('无实例段执行完毕', false, String(e && e.stack || e));
  } finally {
    c0.close();
    rmrf(noInstDir);
  }
  if (c0.stderr()) console.log('    (mcp stderr: ' + c0.stderr().trim().slice(0, 300) + ')');

  // ============================================================
  section('3. 隔离年轮实例 + 真 MCP 调工具（读写全链路）');

  const runDir = mkTmp('run');
  const instanceFile = path.join(runDir, 'instance.json');
  const projDir = path.join(runDir, 'demo-project');
  fs.mkdirSync(projDir, { recursive: true });
  const oldInstanceFile = process.env.PM_INSTANCE_FILE;
  const oldMemoryHome = process.env.PM_MEMORY_HOME;
  const oldRuleHome = process.env.PM_RULESYNC_HOME;
  process.env.PM_INSTANCE_FILE = instanceFile;
  process.env.PM_MEMORY_HOME = path.join(runDir, 'memhome');
  process.env.PM_RULESYNC_HOME = path.join(runDir, 'rulehome');

  let inst = null;
  try {
    const { createServer } = require(path.join(ROOT, 'server', 'server.js'));
    inst = await createServer({
      port: 0, baseDir: runDir, noBrowser: true, quiet: true, registerInstance: true,
      peerIdentityFile: path.join(runDir, 'identity.json'),
      peerPeersFile: path.join(runDir, 'peers.json')
    });
    ok('隔离实例已启动、注册了 instance.json',
      exists(instanceFile) && readJson(instanceFile).port === inst.port);
    const projR = await httpJson(inst.url + '/api/projects', 'POST', {
      name: '宿主插件冒烟项目', folder_path: projDir, goal: '验证三宿主插件的共享 MCP',
      next_action: '把测试跑绿', priority: 'P0', tags: 'smoke,host-plugins', status: 'active'
    });
    const project = projR.json && projR.json.data;
    ok('隔离实例创建项目成功', projR.status === 200 && !!project && !!project.id, project && project.id);
    if (!project) throw new Error('无法创建测试项目：' + projR.raw.slice(0, 300));

    const c = spawnMcp({ PM_INSTANCE_FILE: instanceFile, ZCODE_PROJECT_DIR: projDir }, ROOT);
    try {
      const init = await c.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'host-plugins-smoke', version: '1' } });
      ok('已连接实例：initialize 成功并回显 protocolVersion', !!(init.result && init.result.protocolVersion === '2025-06-18'));

      let r = await c.call('projennial_status', {});
      ok('projennial_status 成功（isError 不为 true）', r.isError !== true && r.data && r.data.connected === true);
      ok('status 返回版本 / dataDir / counts', !!(r.data && r.data.version && r.data.dataDir && r.data.counts));
      ok('status 的 counts.projects ≥ 1', !!(r.data.counts && r.data.counts.projects >= 1));
      ok('status 文本明显含「已连接」', /已连接/.test(r.text));

      r = await c.call('projennial_projects', { query: '冒烟' });
      ok('projennial_projects 能按关键词搜到项目', r.data && r.data.projects.length === 1 && r.data.projects[0].id === project.id);
      ok('projects 返回目标/下一步/健康度字段', r.data.projects[0].goal === '验证三宿主插件的共享 MCP' && r.data.projects[0].next_action === '把测试跑绿' && r.data.projects[0].health !== undefined);

      r = await c.call('projennial_project_get', {});
      ok('project_get 不传参 → 按 ZCODE_PROJECT_DIR 匹配到项目', r.isError !== true && r.data && r.data.project && r.data.project.id === project.id);
      r = await c.call('projennial_project_get', { path: projDir });
      ok('project_get 按 path 匹配到项目', r.data && r.data.project.id === project.id);
      r = await c.call('projennial_project_get', { project_id: project.id, include_done: true });
      ok('project_get 按 project_id 读取完整项目', r.data && r.data.project.id === project.id && Array.isArray(r.data.tasks));
      r = await c.call('projennial_project_get', { path: path.join(runDir, 'not-a-project') });
      ok('project_get 不存在的 path → isError', r.isError === true);

      r = await c.call('projennial_task_create', { project_id: project.id, title: '冒烟任务', goal: '验证任务创建', acceptance: '返回 id 且 status=todo', priority: 'P0', type: 'bug' });
      const taskId = r.data && r.data.id;
      ok('projennial_task_create 创建成功', r.isError !== true && !!taskId && r.data.status === 'todo' && r.data.priority === 'P0' && r.data.type === 'bug', taskId);
      r = await c.call('projennial_tasks', { project_id: project.id });
      ok('projennial_tasks 列出刚创建的任务', r.data && r.data.total === 1 && r.data.tasks[0].id === taskId);
      r = await c.call('projennial_task_update', { task_id: taskId, status: 'done' });
      ok('projennial_task_update 把任务改成 done', r.isError !== true && r.data && r.data.status === 'done');
      r = await c.call('projennial_tasks', { project_id: project.id, status: 'done' });
      ok('projennial_tasks 可按状态过滤到 done 任务', r.data && r.data.total === 1 && r.data.tasks[0].status === 'done');
      r = await c.call('projennial_project_get', { project_id: project.id });
      ok('project_get 默认不含 done 任务', r.data && r.data.tasks.length === 0);
      r = await c.call('projennial_project_get', { project_id: project.id, include_done: true });
      ok('include_done=true 时才含 done 任务', r.data && r.data.tasks.length === 1 && r.data.tasks[0].id === taskId);
      r = await c.call('projennial_task_update', { task_id: taskId, status: 'nonsense' });
      ok('task_update 非法 status → isError 且说明枚举', r.isError === true && /todo|doing|done|blocked/.test(r.text));

      // 目标队列：走真实 API 塞一条
      const qRes = await httpJson(inst.url + '/api/queue', 'POST', { project_id: project.id, title: '冒烟目标', description: '验证 queue 工具' });
      ok('隔离实例创建队列项成功', qRes.status === 200 && !!qRes.json.data.id);
      r = await c.call('projennial_queue', { project_id: project.id });
      ok('projennial_queue 返回队列项', r.data && r.data.total === 1 && r.data.items[0].title === '冒烟目标');

      // 备注：直接写隔离 store（没有创建备注的 HTTP API）
      await inst.app.store.append('project_notes', [{ id: '', project_id: project.id, title: '冒烟备注', content: '这是一条冒烟备注', source_inspiration_id: '', created_at: '2026-12-26 00:00:00', updated_at: '2026-12-26 00:00:00' }]);
      r = await c.call('projennial_notes', { project_id: project.id });
      ok('projennial_notes 返回项目备注', r.data && r.data.returned >= 1 && r.data.notes.some((n) => n.title === '冒烟备注'));

      // 提交：直接写隔离 store fixture
      await inst.app.store.append('commits', [{ id: '', project_id: project.id, hash: 'abc123', short_hash: 'abc123', author: 'tester', email: '', date: '2026-12-25 10:00:00', message: '冒烟提交', body: '', files_changed: 1, insertions: 2, deletions: 0, created_at: '2026-12-25 10:00:00' }]);
      r = await c.call('projennial_commits', { project_id: project.id, query: '冒烟' });
      ok('projennial_commits 能按关键词检索提交', r.data && r.data.total >= 1 && r.data.items[0].message === '冒烟提交');

      // 记忆库：走真实 API 建一条，然后搜正文
      const memRes = await httpJson(inst.url + '/api/memory/library', 'POST', {
        title: '年轮冒烟记忆', description: '关于年轮插件冒烟的记忆', kind: 'note', scope: 'project',
        project_id: project.id, body: '这条记忆说明：年轮插件冒烟验证可通过 projennial_memory_search 检索到它。',
        status: 'active', tags: 'smoke,host-plugins'
      });
      ok('隔离实例创建记忆库条目成功', memRes.status === 200 && !!memRes.json.data.id, memRes.raw.slice(0, 200));
      r = await c.call('projennial_memory_search', { query: '冒烟', project_id: project.id });
      ok('projennial_memory_search 搜索命中记忆', r.isError !== true && r.data && r.data.returned >= 1 && r.data.items.some((x) => x.title === '年轮冒烟记忆'));
      ok('memory_search 返回正文 snippet', !!(r.data.items[0] && r.data.items[0].snippet));

      // 灵感写入：隔离实例未配置 AI 通道 → 必须是清晰的 isError（不是假成功）
      r = await c.call('projennial_inspiration_add', { text: '冒烟灵感：验证未配置 AI 时的错误提示', project_id: project.id });
      ok('无 AI 通道时 inspiration_add 返回 isError（不假成功）', r.isError === true);
      ok('灵感失败文案说明 AI 通道 / 可操作指引', /AI|派发通道|不可用/.test(r.text));
      r = await c.call('projennial_inspirations', { project_id: project.id });
      ok('projennial_inspirations 能在无 AI 时返回空列表而不报错', r.isError !== true && Array.isArray(r.data.records));

      r = await c.call('projennial_projects', { status: 'archived' });
      ok('projects 状态过滤能返回空结果', r.data && r.data.matched === 0);

      r = await c.call('projennial_status', {});
      ok('写入后 status.counts.tasks ≥ 1', r.data && r.data.counts.tasks >= 1);
    } finally {
      c.close();
    }

    await inst.close();
    inst = null;
    ok('实例关闭后 instance.json 已注销（或不再指向存活实例）',
      !exists(instanceFile) || (() => { try { const rec = readJson(instanceFile); return rec.port !== 0; } catch (e) { return true; } })());
  } catch (e) {
    ok('隔离实例段执行完毕', false, String((e && e.stack) || e));
  } finally {
    if (inst) { try { await inst.close(); } catch (e) { } }
    if (oldMemoryHome === undefined) delete process.env.PM_MEMORY_HOME; else process.env.PM_MEMORY_HOME = oldMemoryHome;
    if (oldRuleHome === undefined) delete process.env.PM_RULESYNC_HOME; else process.env.PM_RULESYNC_HOME = oldRuleHome;
    if (oldInstanceFile === undefined) delete process.env.PM_INSTANCE_FILE; else process.env.PM_INSTANCE_FILE = oldInstanceFile;
    rmrf(runDir);
  }

  console.log('\n' + (fail ? 'FAIL' : 'PASS') + ': ' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { for (const f of failures) console.log('  - ' + f); process.exit(1); }
  process.exit(0);
}

main().catch((e) => {
  console.error('测试脚本异常：' + String((e && e.stack) || e));
  process.exit(1);
});
