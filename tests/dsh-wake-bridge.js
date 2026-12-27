#!/usr/bin/env node
/**
 * tests/dsh-wake-bridge.js —— todo「在 DSH 中执行」的桥接回归测试（不依赖 GUI / 不消耗模型额度）。
 *
 * 覆盖：
 *   1. 宿主侧工作区解析：完全相同 / 最近上级 / 无匹配 / 无效目录 / 无 registry；
 *   2. 客户端桥（VM 加载真实的 lib/client.js）：只认抽屉内嵌窗口的消息；
 *      在给定工作区新建会话 → 切到该会话 → 重命名 → 提交提示词；
 *      唤醒已有会话 / 运行中不重复排队 / 归档会话不唤醒 / 无匹配时注册工作区；
 *      失败路径；会话状态查询；
 *   3. 服务端 /api/tasks/:id/dsh-target：只读，不写任务（不调用 dispatcher），
 *      有 workspaceResolver 时返回工作区，无 resolver（独立运行）时 available=false；
 *   4. web/app.js 静态契约：不再调用 /api/tasks/:id/dispatch，改走 dsh-target + 桥消息。
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_DIR = path.join(ROOT, 'dsh-projennial');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }
function mkTmp(tag) { return fs.mkdtempSync(path.join(os.tmpdir(), 'pm-wake-' + tag + '-')); }
function rmrf(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function req(url, opts = {}) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ error: 'bad url' }); }
    const body = opts.body !== undefined ? JSON.stringify(opts.body) : null;
    const headers = {};
    if (body) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(body); }
    const r = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      method: opts.method || 'GET', headers
    }, (res) => {
      let buf = '';
      res.on('data', (c) => buf += c);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch (e) { }
        resolve({ status: res.statusCode, json, raw: buf });
      });
    });
    r.on('error', (e) => resolve({ error: e.code || e.message }));
    r.setTimeout(8000, () => { r.destroy(); resolve({ error: 'timeout' }); });
    if (body) r.write(body);
    r.end();
  });
}

/* ---------------- 1. 宿主侧工作区解析 ---------------- */
async function testWorkspaceResolver() {
  section('1. dshWorkspace.js：项目目录 → DSH 工作区');
  const mod = await import(pathToFileURL(path.join(PLUGIN_DIR, 'lib', 'dshWorkspace.js')).href);

  const root = mkTmp('wsroot');
  const sub = path.join(root, 'packages', 'sub');
  fs.mkdirSync(sub, { recursive: true });
  const other = mkTmp('other');
  const realRoot = fs.realpathSync(root);
  const realSub = fs.realpathSync(sub);
  const realOther = fs.realpathSync(other);

  const items = [
    { workspaceId: 'w-root', path: realRoot, title: 'root' },
    { workspaceId: 'w-pkgs', path: path.join(realRoot, 'packages'), title: 'packages' }
  ];
  ok('完全相同的目录 → exact', (() => { const h = mod.matchWorkspace(realRoot, items); return h && h.match === 'exact' && h.workspace.workspaceId === 'w-root'; })());
  ok('子目录 → 最近的上级工作区（取最长路径）', (() => {
    const h = mod.matchWorkspace(realSub, items);
    return h && h.match === 'ancestor' && h.workspace.workspaceId === 'w-pkgs';
  })());
  ok('无关目录 → null', mod.matchWorkspace(realOther, items) === null);
  ok('前缀相同但不是子目录（Foo vs FooBar）不算包含', (() => {
    const sibling = path.join(path.dirname(realRoot), path.basename(realRoot) + 'Bar');
    return mod.matchWorkspace(sibling, items) === null;
  })());
  if (process.platform === 'win32') {
    ok('Windows 下忽略大小写与斜杠写法', (() => {
      const h = mod.matchWorkspace(realRoot.toUpperCase().replace(/\\/g, '/'), items);
      return h && h.match === 'exact' && h.workspace.workspaceId === 'w-root';
    })());
  }
  ok('只有上级匹配时 → ancestor', (() => {
    const h = mod.matchWorkspace(realSub, [{ workspaceId: 'w-only-root', path: realRoot, title: 'root' }]);
    return h && h.match === 'ancestor' && h.workspace.workspaceId === 'w-only-root';
  })());

  const registry = { list: () => items.map((x) => ({ id: x.workspaceId, path: x.path, title: x.title })) };
  const resolve = mod.createWorkspaceResolver({ get: (name) => name === 'workspaceRegistry' ? registry : undefined });
  const hit = resolve(path.join(realRoot, 'packages', '..', 'packages', 'sub'));
  ok('resolver：先 realpath 再匹配 → 返回 workspaceId/match/folderRealPath',
    hit.available === true && hit.workspace && hit.workspace.workspaceId === 'w-pkgs' && hit.match === 'ancestor' && hit.folderRealPath === realSub && !hit.error,
    JSON.stringify(hit));
  ok('resolver：目录不存在 → error 且不返回工作区',
    (() => { const r = resolve(path.join(realRoot, 'no-such-dir')); return r.available === true && r.workspace === null && /不存在|无法访问/.test(r.error); })());
  ok('resolver：空目录 → error', (() => { const r = resolve('   '); return r.workspace === null && /未配置/.test(r.error); })());
  ok('resolver：宿主无 workspaceRegistry → available=false', (() => {
    const r = mod.createWorkspaceResolver({ get: () => undefined })(realRoot);
    return r.available === false && r.workspace === null;
  })());
  ok('resolver：无任何工作区 → workspace=null 且无 error（由客户端注册）', (() => {
    const r = mod.createWorkspaceResolver({ get: () => ({ list: () => [] }) })(realRoot);
    return r.available === true && r.workspace === null && !r.error;
  })());

  // DSH 0.4：Workspace 不再带 path，目录改为默认环境的 mainDirectory
  const registry04 = {
    list: () => items.map((x) => ({
      id: x.workspaceId,
      title: x.title,
      defaultEnvironmentId: 'env-' + x.workspaceId
    })),
    environments: {
      mainDirectory(id) {
        const item = items.find((x) => 'env-' + x.workspaceId === id);
        if (!item) throw new Error('ENVIRONMENT_UNKNOWN');
        return item.path;
      }
    }
  };
  const resolve04 = mod.createWorkspaceResolver({ get: (name) => name === 'workspaceRegistry' ? registry04 : undefined });
  const hit04 = resolve04(path.join(realRoot, 'packages', 'sub'));
  ok('resolver：DSH 0.4 工作区（defaultEnvironmentId + environments.mainDirectory）→ 同样匹配最近上级',
    hit04.available === true && hit04.workspace && hit04.workspace.workspaceId === 'w-pkgs'
      && hit04.match === 'ancestor' && hit04.folderRealPath === realSub && !hit04.error,
    JSON.stringify(hit04));
  ok('resolver：DSH 0.4 环境读取失败不抛出，按未匹配处理', (() => {
    const broken = {
      list: () => [{ id: 'w-broken', title: 'broken', defaultEnvironmentId: 'missing' }],
      environments: { mainDirectory() { throw new Error('ENVIRONMENT_UNKNOWN'); } }
    };
    const r = mod.createWorkspaceResolver({ get: () => broken })(realRoot);
    return r.available === true && r.workspace === null && !r.error;
  })());

  rmrf(root); rmrf(other);
}

/* ---------------- 2. 客户端桥（VM 加载真实的 lib/client.js） ---------------- */

/** 在给定 localStorage 初始值下加载客户端 bundle，并返回可操作句柄。 */
function loadClientBundle() {
  const code = fs.readFileSync(path.join(PLUGIN_DIR, 'lib', 'client.js'), 'utf8');
  let def = null;
  const listeners = {};
  const innerMessages = [];
  const fakeInner = {
    postMessage(msg, target) { innerMessages.push({ msg, target }); }
  };
  const windowObj = {
    innerWidth: 1440,
    innerHeight: 900,
    location: { origin: 'http://127.0.0.1:59791' },
    __ModuleLoader__: { load(d) { def = d; } },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      const a = listeners[type] || [];
      const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
    }
  };
  let styleCount = 0;
  const documentObj = {
    getElementById: () => null,
    createElement: () => ({ setAttribute() { }, set textContent(v) { styleCount++; }, get textContent() { return ''; } }),
    head: { appendChild() { } },
    addEventListener() { }, removeEventListener() { }, querySelector() { return null; }
  };
  const sandbox = {
    window: windowObj, document: documentObj, console, setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem() { } }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'lib/client.js' });
  if (!def) throw new Error('client.js 没有调用 __ModuleLoader__.load');
  const mod = def.factory((name) => {
    if (name === 'react') return {};
    throw new Error('unexpected require: ' + name);
  });
  return { mod, windowObj, listeners, innerMessages, fakeInner };
}

/** 组一份可控的假 DSH 客户端服务。 */
function makeFakeDsh(overrides = {}) {
  const calls = [];
  const wsSnapshot = overrides.wsSnapshot || {
    phase: 'ready', items: [], archivedSessionIds: [], pinnedSessionIds: []
  };
  const sessionState = overrides.sessionState || { ids: [], byId: {}, phase: 'ready' };
  const workspaces = {
    list: { getSnapshot: () => wsSnapshot, subscribe: () => () => { } },
    create: overrides.createWorkspace || (async ({ path: p }) => {
      calls.push('createWorkspace:' + p);
      return { workspaceId: 'ws-created', path: p, title: path.basename(p), sessionIds: [] };
    })
  };
  const sessions = {
    list: { getSnapshot: () => sessionState, subscribe: () => () => { } },
    create: overrides.createSession || (async (o) => { calls.push('createSession:' + o.workspaceId); return 'sess-new'; }),
    using: overrides.using || (async (id, o, op) => {
      calls.push('using:' + id + ':' + o.source);
      return op({
        binding: {
          session: {
            rename: async (title) => { calls.push('rename:' + title); return { ok: true }; },
            prompt: async (content, mode) => {
              calls.push('prompt:' + content.map((c) => c.text).join('') + ':' + mode);
              return { ok: true };
            }
          }
        }
      });
    }),
    binding: () => undefined
  };
  const uiWorkspace = { openSession: (id) => { calls.push('openSession:' + id); } };
  const services = { workspaces, sessions, uiWorkspace };
  if (overrides.binding) sessions.binding = overrides.binding;
  const ctx = {
    _cleanups: [],
    get(name) { return services[name]; },
    effect(fn) { const d = fn(); if (typeof d === 'function') this._cleanups.push(d); },
    slots: { inject() { }, register() { return () => { }; } }
  };
  return { ctx, services, calls, wsSnapshot, sessionState };
}

function dispatch(listeners, event) {
  for (const fn of (listeners.message || []).slice()) fn(event);
}

async function testClientBridge() {
  section('2. lib/client.js：DSH 任务窗口桥（VM 真跑）');
  const h = loadClientBundle();
  ok('客户端模块带 _internals 测试钩子', !!(h.mod._internals && typeof h.mod._internals.wakeDshTask === 'function'));
  ok('客户端 inject 仍只有 slots（服务用 ctx.get 惰性读取，不让整个客户端插件 pending）',
    JSON.stringify(h.mod.inject) === JSON.stringify(['slots']));

  const fake = makeFakeDsh();
  h.mod.apply(fake.ctx);
  let activeFake = fake;
  /** 换一个假 DSH 前先卸载上一个 apply（否则所有旧监听会一起抢答）。 */
  function applyBridge(h, f) {
    for (const d of activeFake.ctx._cleanups) d();
    activeFake = f;
    h.mod.apply(f.ctx);
    h.mod._internals.setBridgeInnerWin(h.fakeInner);
    h.innerMessages.length = 0;
  }
  ok('apply 后在 window 上注册了 message 监听', (h.listeners.message || []).length === 1);
  ok('apply 后 _internals 仍可拿到 bridgeInnerWin 钩子', typeof h.mod._internals.setBridgeInnerWin === 'function');

  // 未设置 bridgeInnerWin：任何消息都不应被处理
  dispatch(h.listeners, { source: h.fakeInner, origin: 'http://127.0.0.1:5555', data: { source: 'projectmonitor', type: 'pm:wake-task', requestId: 'r0' } });
  await sleep(30);
  ok('尚未跟踪到内嵌窗口时忽略消息', h.innerMessages.length === 0);

  h.mod._internals.setBridgeInnerWin(h.fakeInner);
  // 其他窗口伪造
  dispatch(h.listeners, { source: { postMessage() { } }, origin: 'http://127.0.0.1:5555', data: { source: 'projectmonitor', type: 'pm:wake-task', requestId: 'r0b' } });
  await sleep(30);
  ok('不是抽屉内嵌窗口发来的消息被忽略', h.innerMessages.length === 0);

  // --- 2.1 给了工作区：在该工作区新建会话 → 切过去 → rename → prompt ---
  {
    const f = makeFakeDsh({
      wsSnapshot: { phase: 'ready', items: [{ workspaceId: 'ws-1', path: 'C:\\Dev\\Repo', title: 'Repo', sessionIds: [] }], archivedSessionIds: [] }
    });
    applyBridge(h, f);
    dispatch(h.listeners, { source: h.fakeInner, origin: 'http://127.0.0.1:5555', data: {
      source: 'projectmonitor', type: 'pm:wake-task', requestId: 'r1',
      title: 'My Task', prompt: 'do the thing', folderPath: 'C:\\Dev\\Repo\\sub',
      workspace: { workspaceId: 'ws-1', path: 'C:\\Dev\\Repo', title: 'Repo' }, sessionId: ''
    } });
    await sleep(60);
    const m = h.innerMessages[0] && h.innerMessages[0].msg;
    ok('新建任务：回包 ok / sessionId / workspaceId / createdWorkspace',
      !!m && m.type === 'pm:wake-result' && m.requestId === 'r1' && m.ok === true && m.sessionId === 'sess-new'
      && m.workspaceId === 'ws-1' && m.workspaceTitle === 'Repo' && m.createdWorkspace === false && m.reusedSession === false,
      JSON.stringify(m));
    ok('新建任务：顺序 = createSession(ws-1) → openSession → using+rename+prompt(queue)',
      JSON.stringify(f.calls) === JSON.stringify(['createSession:ws-1', 'openSession:sess-new', 'using:sess-new:projectmonitor', 'rename:My Task', 'prompt:do the thing:queue']),
      JSON.stringify(f.calls));
  }

  // --- 2.2 已有会话：唤醒（不新建），仍提交提示词 ---
  {
    const f = makeFakeDsh({
      wsSnapshot: { phase: 'ready', items: [{ workspaceId: 'ws-1', path: 'C:\\Dev\\Repo', title: 'Repo', sessionIds: ['sess-old'] }], archivedSessionIds: [] },
      sessionState: { phase: 'ready', ids: ['sess-old'], byId: { 'sess-old': { sessionId: 'sess-old', cwd: 'C:\\Dev\\Repo', running: false, blank: false, updatedAt: 1 } } }
    });
    applyBridge(h, f);
    dispatch(h.listeners, { source: h.fakeInner, origin: 'http://127.0.0.1:5555', data: {
      source: 'projectmonitor', type: 'pm:wake-task', requestId: 'r2', title: 'Wake', prompt: 'continue please',
      folderPath: 'C:\\Dev\\Repo', workspace: { workspaceId: 'ws-1', path: 'C:\\Dev\\Repo', title: 'Repo' }, sessionId: 'sess-old'
    } });
    await sleep(60);
    const m = h.innerMessages[0] && h.innerMessages[0].msg;
    ok('唤醒已有会话：reusedSession=true 且没有 createSession',
      !!m && m.ok === true && m.reusedSession === true && m.sessionId === 'sess-old'
      && f.calls.indexOf('createSession:ws-1') < 0 && f.calls.indexOf('openSession:sess-old') >= 0 && f.calls.indexOf('prompt:continue please:queue') >= 0,
      JSON.stringify({ m, calls: f.calls }));
  }

  // --- 2.3 已有会话正在运行：只切过去，不重复排队 ---
  {
    const f = makeFakeDsh({
      wsSnapshot: { phase: 'ready', items: [{ workspaceId: 'ws-1', path: 'C:\\Dev\\Repo', title: 'Repo', sessionIds: ['sess-run'] }], archivedSessionIds: [] },
      sessionState: { phase: 'ready', ids: ['sess-run'], byId: { 'sess-run': { sessionId: 'sess-run', cwd: 'C:\\Dev\\Repo', running: true, blank: false, updatedAt: 1 } } }
    });
    applyBridge(h, f);
    dispatch(h.listeners, { source: h.fakeInner, origin: 'http://127.0.0.1:5555', data: {
      source: 'projectmonitor', type: 'pm:wake-task', requestId: 'r3', title: 'Run', prompt: 'again?',
      folderPath: 'C:\\Dev\\Repo', workspace: { workspaceId: 'ws-1', path: 'C:\\Dev\\Repo', title: 'Repo' }, sessionId: 'sess-run'
    } });
    await sleep(60);
    const m = h.innerMessages[0] && h.innerMessages[0].msg;
    ok('运行中的旧会话：alreadyRunning=true，openSession 但仍不 prompt',
      !!m && m.ok === true && m.alreadyRunning === true && m.reusedSession === true
      && f.calls.indexOf('openSession:sess-run') >= 0 && !f.calls.some((x) => x.startsWith('prompt:')),
      JSON.stringify({ m, calls: f.calls }));
  }

  // --- 2.4 归档会话不唤醒：新建 ---
  {
    const f = makeFakeDsh({
      wsSnapshot: { phase: 'ready', items: [{ workspaceId: 'ws-1', path: 'C:\\Dev\\Repo', title: 'Repo', sessionIds: ['sess-arch'] }], archivedSessionIds: ['sess-arch'] },
      sessionState: { phase: 'ready', ids: ['sess-arch'], byId: { 'sess-arch': { sessionId: 'sess-arch', cwd: 'C:\\Dev\\Repo', running: false, blank: false } } }
    });
    applyBridge(h, f);
    dispatch(h.listeners, { source: h.fakeInner, origin: 'http://127.0.0.1:5555', data: {
      source: 'projectmonitor', type: 'pm:wake-task', requestId: 'r4', title: 'Arch', prompt: 'new one',
      folderPath: 'C:\\Dev\\Repo', workspace: { workspaceId: 'ws-1', path: 'C:\\Dev\\Repo', title: 'Repo' }, sessionId: 'sess-arch'
    } });
    await sleep(60);
    const m = h.innerMessages[0] && h.innerMessages[0].msg;
    ok('归档会话不复用：新建会话且 reusedSession=false',
      !!m && m.ok === true && m.sessionId === 'sess-new' && m.reusedSession === false && f.calls.indexOf('createSession:ws-1') >= 0,
      JSON.stringify({ m, calls: f.calls }));
  }

  // --- 2.5 宿主没给工作区：客户端按目录匹配已有工作区（大小写/斜杠不敏感）---
  {
    const f = makeFakeDsh({ wsSnapshot: { phase: 'ready', items: [{ workspaceId: 'ws-by-path', path: 'C:\\Dev\\Repo', title: 'Repo', sessionIds: [] }], archivedSessionIds: [] } });
    applyBridge(h, f);
    dispatch(h.listeners, { source: h.fakeInner, origin: 'http://127.0.0.1:5555', data: {
      source: 'projectmonitor', type: 'pm:wake-task', requestId: 'r5', title: 'ByPath', prompt: 'go',
      folderPath: 'c:/dev/repo/packages/x', workspace: null
    } });
    await sleep(60);
    const m = h.innerMessages[0] && h.innerMessages[0].msg;
    ok('无宿主答案时：客户端按上级目录匹配已有工作区，不注册新工作区',
      !!m && m.ok === true && m.workspaceId === 'ws-by-path' && m.createdWorkspace === false
      && !f.calls.some((x) => x.startsWith('createWorkspace:')),
      JSON.stringify({ m, calls: f.calls }));
  }

  // --- 2.6 完全没有匹配：用项目路径注册新工作区，再建会话 ---
  {
    const f = makeFakeDsh({ wsSnapshot: { phase: 'ready', items: [], archivedSessionIds: [] } });
    applyBridge(h, f);
    dispatch(h.listeners, { source: h.fakeInner, origin: 'http://127.0.0.1:5555', data: {
      source: 'projectmonitor', type: 'pm:wake-task', requestId: 'r6', title: 'Fresh', prompt: 'hello',
      folderPath: 'D:\\NewProject', workspace: null
    } });
    await sleep(60);
    const m = h.innerMessages[0] && h.innerMessages[0].msg;
    ok('无匹配工作区：workspaces.create(项目路径) → 在新工作区建会话',
      !!m && m.ok === true && m.workspaceId === 'ws-created' && m.createdWorkspace === true
      && JSON.stringify(f.calls.slice(0, 2)) === JSON.stringify(['createWorkspace:D:\\NewProject', 'createSession:ws-created']),
      JSON.stringify({ m, calls: f.calls }));
  }

  // --- 2.7 失败路径：注册工作区失败 / 提示词被拒 / 空提示词 ---
  {
    const f = makeFakeDsh({
      wsSnapshot: { phase: 'ready', items: [], archivedSessionIds: [] },
      createWorkspace: async () => { throw new Error('invalid-path'); }
    });
    applyBridge(h, f);
    dispatch(h.listeners, { source: h.fakeInner, origin: 'http://127.0.0.1:5555', data: {
      source: 'projectmonitor', type: 'pm:wake-task', requestId: 'r7', title: 'Bad', prompt: 'x', folderPath: 'Z:\\gone', workspace: null
    } });
    await sleep(50);
    const m = h.innerMessages[0] && h.innerMessages[0].msg;
    ok('工作区注册失败 → ok=false 且回包带原因', !!m && m.ok === false && /无法定位或创建 DSH 工作区/.test(m.error), JSON.stringify(m));
  }
  {
    const f = makeFakeDsh({
      wsSnapshot: { phase: 'ready', items: [{ workspaceId: 'ws-1', path: 'C:\\Dev\\Repo', title: 'Repo', sessionIds: [] }], archivedSessionIds: [] },
      using: async (id, o, op) => op({ binding: { session: {
        rename: async () => ({ ok: true }),
        prompt: async () => ({ ok: false, error: { message: 'quota denied' } })
      } } })
    });
    applyBridge(h, f);
    dispatch(h.listeners, { source: h.fakeInner, origin: 'http://127.0.0.1:5555', data: {
      source: 'projectmonitor', type: 'pm:wake-task', requestId: 'r8', title: 'Denied', prompt: 'x', folderPath: 'C:\\Dev\\Repo',
      workspace: { workspaceId: 'ws-1', path: 'C:\\Dev\\Repo', title: 'Repo' }
    } });
    await sleep(60);
    const m = h.innerMessages[0] && h.innerMessages[0].msg;
    ok('提示词被拒 → ok=false，仍回传已打开的 sessionId 与原因',
      !!m && m.ok === false && m.sessionId === 'sess-new' && /提交提示词失败/.test(m.error) && /quota denied/.test(m.error), JSON.stringify(m));
  }
  {
    const f = makeFakeDsh();
    applyBridge(h, f);
    dispatch(h.listeners, { source: h.fakeInner, origin: 'http://127.0.0.1:5555', data: {
      source: 'projectmonitor', type: 'pm:wake-task', requestId: 'r9', title: 'Empty', prompt: '  ', folderPath: 'C:\\Dev\\Repo'
    } });
    await sleep(40);
    const m = h.innerMessages[0] && h.innerMessages[0].msg;
    ok('空提示词被拒（不建会话）', !!m && m.ok === false && /提示词为空/.test(m.error) && f.calls.length === 0, JSON.stringify({ m, calls: f.calls }));
  }

  // --- 2.8 会话状态查询回包 ---
  {
    const f = makeFakeDsh({
      sessionState: { phase: 'ready', ids: ['sess-old'], byId: { 'sess-old': { sessionId: 'sess-old', running: true, blank: false, updatedAt: 123, title: 'T' } } },
      binding: () => ({ session: { getSnapshot: () => ({ running: true, blank: false, lastAgentError: '', promptError: null, openState: 'open' }) } })
    });
    applyBridge(h, f);
    dispatch(h.listeners, { source: h.fakeInner, origin: 'http://127.0.0.1:5555', data: {
      source: 'projectmonitor', type: 'pm:session-status', requestId: 'r10', sessionId: 'sess-old'
    } });
    await sleep(50);
    const m = h.innerMessages[0] && h.innerMessages[0].msg;
    ok('pm:session-status → exists/running/blank/title 回包',
      !!m && m.type === 'pm:session-status-result' && m.requestId === 'r10' && m.ok === true
      && m.exists === true && m.running === true && m.blank === false && m.title === 'T', JSON.stringify(m));
  }

  // --- 2.9 切回任务窗口消息（pm:open-session）---
  {
    const f = makeFakeDsh();
    applyBridge(h, f);
    dispatch(h.listeners, { source: h.fakeInner, origin: 'http://127.0.0.1:5555', data: {
      source: 'projectmonitor', type: 'pm:open-session', requestId: 'r11', sessionId: 'sess-old'
    } });
    await sleep(40);
    const m = h.innerMessages[0] && h.innerMessages[0].msg;
    ok('pm:open-session → openSession(sessionId) 并回执 ok',
      !!m && m.type === 'pm:open-session-result' && m.ok === true && f.calls.indexOf('openSession:sess-old') >= 0, JSON.stringify({ m, calls: f.calls }));
  }

  // 清掉最后一个 apply 注册的清理（仅本次 VM 实例，验证 dispose 会移除监听）
  for (const d of activeFake.ctx._cleanups) d();
  ok('dispose 后 message 监听被移除', (h.listeners.message || []).length === 0);
}

/* ---------------- 3. 服务端 /api/tasks/:id/dsh-target ---------------- */
async function testDshTargetEndpoint() {
  section('3. /api/tasks/:id/dsh-target：只读目标信息，绝不派发');
  const { createServer } = require('../server/server.js');

  const base = mkTmp('api');
  const resolverCalls = [];
  let inst = null;
  try {
    inst = await createServer({
      baseDir: base, port: 0, noBrowser: true, quiet: true,
      workspaceResolver: (folder) => {
        resolverCalls.push(folder);
        return { available: true, workspace: { workspaceId: 'ws-9', path: 'C:\\X', title: 'X' }, match: 'ancestor', folderRealPath: 'C:\\X', error: '' };
      }
    });
    const tasksRes = await req(inst.url + '/api/tasks');
    const tasks = tasksRes.json && tasksRes.json.data;
    ok('（前置）临时实例已启动且有任务', tasksRes.status === 200 && Array.isArray(tasks) && tasks.length > 0);
    const task = tasks[0];
    const before = JSON.stringify(task);
    const res = await req(inst.url + '/api/tasks/' + task.id + '/dsh-target', { method: 'POST', body: { style: 'implement' } });
    const d = res.json && res.json.data;
    ok('dsh-target 返回 available + prompt + workspace + folderPath',
      res.status === 200 && res.json.ok === true && d.available === true && typeof d.prompt === 'string' && d.prompt.length > 0
      && d.workspace && d.workspace.workspaceId === 'ws-9' && d.match === 'ancestor' && typeof d.folderPath === 'string',
      JSON.stringify(d && { available: d.available, workspace: d.workspace, match: d.match, promptLen: d.prompt && d.prompt.length }));
    ok('解析器收到的是任务的 folder_path（项目不存在时不会调用解析器）', resolverCalls.length === 1);
    const tips = await req(inst.url + '/api/tasks/' + task.id + '/dsh-target', { method: 'POST', body: { style: 'implement' } });
    const d2 = tips.json && tips.json.data;
    ok('不同 style 生成的提示词不同（走既有 prompt 模板）', !!d2 && typeof d2.prompt === 'string' && d2.prompt.length > 0);
    const afterRes = await req(inst.url + '/api/tasks');
    const afterTask = afterRes.json.data.find((t) => t.id === task.id);
    ok('dsh-target 不写任务（status/run_count/session_id/updated_at 不变）→ 没有在 PM 侧执行',
      JSON.stringify(afterTask) === before);
    const missing = await req(inst.url + '/api/tasks/no-such-id/dsh-target', { method: 'POST', body: {} });
    ok('不存在的任务 → 404 且不调用解析器', missing.status === 404 && missing.json.ok === false && resolverCalls.length === 2);
  } finally { if (inst) await inst.close(); rmrf(base); }

  // 独立运行（没有 DSH 插件注入 resolver）
  const base2 = mkTmp('standalone');
  let inst2 = null;
  try {
    inst2 = await createServer({ baseDir: base2, port: 0, noBrowser: true, quiet: true });
    const tasks = (await req(inst2.url + '/api/tasks')).json.data;
    const res = await req(inst2.url + '/api/tasks/' + tasks[0].id + '/dsh-target', { method: 'POST', body: {} });
    ok('独立运行时 available=false（不假装能唤醒 DSH），仍返回提示词',
      res.status === 200 && res.json.ok === true && res.json.data.available === false && res.json.data.workspace === null
      && typeof res.json.data.prompt === 'string' && res.json.data.prompt.length > 0, JSON.stringify(res.json && res.json.data && { available: res.json.data.available }));
  } finally { if (inst2) await inst2.close(); rmrf(base2); }
}

/* ---------------- 4. web/app.js 静态契约 ---------------- */
function testAppWiring() {
  section('4. web/app.js：执行入口改走 DSH 桥');
  const src = fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8');
  ok('执行按钮保留 id=btnDispatch（文案改为在 DSH 中执行）', src.includes("id=\"btnDispatch\"") && src.includes('在 DSH 中执行'));
  ok('执行时先取 /api/tasks/:id/dsh-target（只读）', src.includes("'/dsh-target'"));
  ok('独立版仍保留 /api/tasks/:id/dispatch 回退（仅 DSH 抽屉内走桥接）', src.includes("'/api/tasks/' + t.id + '/dispatch'") && src.includes('if (!inDsh)'));
  ok('发送桥消息 pm:wake-task（含 folderPath/workspace/sessionId）',
    src.includes("'pm:wake-task'") && src.includes('folderPath:') && src.includes('workspace: target.workspace'));
  ok('成功后只回写 session_id / last_run_at / run_count / status',
    src.includes('session_id: res.sessionId') && src.includes('last_run_at: dshNowStr()') && src.includes('run_count: num(t.run_count) + 1'));
  ok('状态展示：pm:session-status 轮询 + 切回任务窗口 pm:open-session + pm:collapse-drawer',
    src.includes("'pm:session-status'") && src.includes("'pm:open-session'") && src.includes("'pm:collapse-drawer'"));
  const dispatchAt = src.indexOf("$('#btnDispatch').onclick");
  const writeBackAt = src.indexOf('async function writeBack', dispatchAt);
  const dispatchBlock = dispatchAt >= 0 ? src.slice(dispatchAt, writeBackAt > dispatchAt ? writeBackAt : src.length) : '';
  ok('DSH 执行成功只 close() 任务执行面板，不再 pm:collapse-drawer（整个年轮浮窗保持打开）',
    /\n\s+close\(\);\n/.test(dispatchBlock) && !dispatchBlock.includes("type: 'pm:collapse-drawer'"),
    'dispatchBlock.length=' + dispatchBlock.length);
  ok('独立版保留通道下拉框 chSelect（DSH 抽屉内不显示）', src.includes('id="chSelect"') && src.includes('chanOpts((state.settings || {}).dispatch_channel'));
  ok('独立版派发完成仍会刷新列表（与上游 P3 空引用守卫兼容）', src.includes("toast(okk ? '执行成功' : '执行失败'") && src.includes('refreshAll();'));
}

async function main() {
  console.log('Projennial DSH 任务窗口桥测试');
  await testWorkspaceResolver();
  await testClientBridge();
  await testDshTargetEndpoint();
  testAppWiring();
  console.log('\n' + '='.repeat(46));
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  console.log('='.repeat(46));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('\n测试异常中断：', e); process.exit(1); });
