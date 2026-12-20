#!/usr/bin/env node
'use strict';
/**
 * tests/copy-prompt-e2e.js —— 「复制提示词」端到端用例（真 Chromium + 真系统剪贴板）
 *
 * 验收：点击「复制提示词」后**不需要按 Ctrl+C**，系统剪贴板里就必须是该提示词原文，
 * 并且页面 toast 明确提示「已复制到剪贴板」。
 *
 * 为什么不能只用 headless 浏览器：
 *   2026-12-20 实测，headless Chromium 用的是进程内虚拟剪贴板：
 *   navigator.clipboard.writeText 返回成功、toast 也显示已复制，但**系统剪贴板根本没变**
 *   （从浏览器外用 PowerShell Get-Clipboard 读回还是哨兵值）—— 只看页面内状态会得到假绿。
 *   所以本用例用仓库已有的 devDependency Electron：开一个真实窗口（Clipboard API 要求
 *   文档有焦点），再从主进程 clipboard.readText() 读回**系统剪贴板**做断言。
 *   需要可交互的桌面会话；运行时会短暂弹出一个真实窗口。
 *
 * 覆盖：
 *   A. 直接打开（http://127.0.0.1:<port>）—— 5 个「复制提示词」入口逐个真实点击：
 *        任务抽屉 #btnCopyPrompt / 队列卡片 [data-qcopy] / 队列评估弹窗 #qeCopy /
 *        架构分析 #btnArchCopyPrompt / 项目分析 #btnAnCopyPrompt
 *   B. DSH 插件抽屉同构（跨源双层 iframe：DSH 顶层页 → /pm/?embed=1 包装页 → 内嵌服务）。
 *      带 allow="clipboard-write" 委托（修复后的插件）：Clipboard API 直接成功、不触发回退。
 *   C. 同一结构但内层 iframe 不给 clipboard-write 授权（修复前的真实情况）：
 *      navigator.clipboard.writeText 被 Permissions Policy 拒绝，
 *      仍必须由 copyText 的 execCommand('copy') 回退直接写入系统剪贴板，不能出现「请按 Ctrl+C 复制」。
 *
 * 隔离：自带 createServer({ port:0, baseDir: 系统临时目录, quiet:true, noBrowser:true })，
 * 不碰在用实例的 data/；跑完清理临时目录并还原系统剪贴板原内容。
 *
 * 用法：node tests/copy-prompt-e2e.js
 * 退出码：0 全过 / 1 有失败 / 2 环境不可用（找不到 Electron 等）
 */

const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

// ============================================================
// 普通 Node 启动器：用项目本地的 Electron 重新执行这个文件。
// 清掉可能从宿主继承来的 ELECTRON_RUN_AS_NODE，否则 electron.exe 会退化成纯 Node。
// ============================================================
if (!process.versions.electron) {
  let electronPath = '';
  try { electronPath = require(path.join(ROOT, 'node_modules', 'electron')); } catch (e) { /* 下面统一报错 */ }
  if (!electronPath || typeof electronPath !== 'string' || !fs.existsSync(electronPath)) {
    console.error('✗ 找不到 Electron（请先在项目根执行 npm install）');
    process.exit(2);
  }
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  // Electron 的 userData 缓存目录在主进程退出前还被 Chromium 子进程占着，交给父进程等子进程退出后清理
  const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-copy-e2e-user-'));
  env.PM_E2E_USER_DATA = tmpUserData;
  const cleanupUserData = () => {
    try { fs.rmSync(tmpUserData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { /* ignore */ }
  };
  const child = spawn(electronPath, [__filename].concat(process.argv.slice(2)), { stdio: 'inherit', env });
  child.on('error', (e) => { console.error('✗ 启动 Electron 失败：' + e.message); cleanupUserData(); process.exit(2); });
  child.on('exit', (code, signal) => { cleanupUserData(); process.exit(code === null ? (signal ? 1 : 1) : code); });
} else {
  runInElectron().catch((e) => {
    console.error('\n✗ 端到端用例异常中断：', e);
    try { process.exit(1); } catch (e2) { /* ignore */ }
  });
}

/** 极简 HTTP 请求（Electron 主进程里跑，不能用 spawnSync，否则会冻住同进程的内嵌服务） */
function apiReq(base, method, p, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(base + p);
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const r = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search, method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}
    }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { resolve({ raw: d }); } });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

async function runInElectron() {
  const { app, BrowserWindow, clipboard } = require('electron');
  const { createServer } = require(path.join(ROOT, 'server', 'server.js'));
  const { pathToFileURL } = require('url');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  const tmpRoots = [];
  const ownUserData = !process.env.PM_E2E_USER_DATA;
  const tmpUserData = process.env.PM_E2E_USER_DATA || fs.mkdtempSync(path.join(os.tmpdir(), 'pm-copy-e2e-user-'));
  if (ownUserData) tmpRoots.push(tmpUserData);
  app.setPath('userData', tmpUserData);
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  // 销毁窗口后别让 Electron 自动退出：后面还有清理 / 读回 / 退出码要处理
  app.on('window-all-closed', () => { });
  await app.whenReady();

  let pass = 0, fail = 0;
  const failures = [];
  function check(name, cond, detail) {
    if (cond) { pass++; console.log('  ✓ ' + name); }
    else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
  }
  function section(t) { console.log('\n── ' + t + ' ──'); }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s === null || s === undefined ? '' : s).replace(/\r\n/g, '\n');
  async function waitUntil(fn, timeoutMs, stepMs) {
    const step = stepMs || 100;
    const t0 = Date.now();
    while (Date.now() - t0 < (timeoutMs || 15000)) {
      let v = false;
      try { v = await fn(); } catch (e) { /* 帧重建 / 元素未就绪，下一轮再试 */ }
      if (v) return true;
      await sleep(step);
    }
    return false;
  }
  async function waitForExpr(frame, expr, label, timeoutMs) {
    const ok = await waitUntil(async () => !!(await frame.executeJavaScript('!!(' + expr + ')')), timeoutMs || 15000, 100);
    if (!ok) console.log('    （等待超时：' + (label || expr) + '）');
    return ok;
  }

  console.log('Projennial「复制提示词」端到端用例（真 Chromium · 真系统剪贴板）');

  let baseDir = '', inst = null, host = null, win = null;
  let originalClip = null;
  try { originalClip = await clipboard.readText(); } catch (e) { /* 读不到原内容就不还原 */ }
  const watchdog = setTimeout(() => {
    console.error('\n✗ 端到端用例超时（240s）');
    try { app.exit(1); } catch (e) { /* ignore */ }
  }, 240000);

  try {
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-copy-e2e-'));
    tmpRoots.push(baseDir);
    inst = await createServer({ port: 0, baseDir, quiet: true, noBrowser: true, sampleDir: ROOT });
    console.log('隔离实例：' + inst.url);

    // ---------- 准备数据：一条带 dev_prompt 的队列项（队列卡片 / 评估弹窗入口要用） ----------
    const projectsRes = await apiReq(inst.url, 'GET', '/api/projects');
    const projects = Array.isArray(projectsRes.data) ? projectsRes.data
      : ((projectsRes.data && projectsRes.data.items) || []);
    if (!projects.length) throw new Error('隔离实例没有示例项目，无法继续');
    const pid = projects[0].id;
    const createdQueue = await apiReq(inst.url, 'POST', '/api/queue', {
      project_id: pid, title: '复制提示词端到端用例', description: 'copy prompt e2e'
    });
    const qid = createdQueue.data && createdQueue.data.id;
    if (!qid) throw new Error('创建队列项失败：' + JSON.stringify(createdQueue).slice(0, 200));
    const devPrompt = '【队列开发提示词·端到端】\n请把「复制提示词」直接写入系统剪贴板。\n唯一标记：PM-E2E-QUEUE-' + qid;
    const patched = await apiReq(inst.url, 'PATCH', '/api/queue/' + qid, {
      dev_prompt: devPrompt, priority: 'P1', complexity: 2, ai_summary: '端到端用例评估说明', status: 'confirmed'
    });
    if (!patched.ok) throw new Error('写入队列项 dev_prompt 失败：' + JSON.stringify(patched).slice(0, 200));

    // ---------- 插件真实的 /pm 包装页（夹在 DSH 顶层页与内嵌服务之间的那一层） ----------
    const plugin = await import(pathToFileURL(path.join(ROOT, 'dsh-plugin-projennial', 'index.js')).href);
    const wrapHtml = plugin._internals && plugin._internals.wrapHtml;
    if (typeof wrapHtml !== 'function') throw new Error('插件未导出 _internals.wrapHtml');
    const wrapOut = wrapHtml(inst.url, pkg.version, true);
    check('插件 /pm 包装页的内层 iframe 带 allow="clipboard-write" 委托',
      /<iframe\b[^>]*\ballow="clipboard-write"/.test(wrapOut));

    // 模拟 DSH 顶层页 → 抽屉 iframe（client.js 里那层，也带 allow）→ /pm/?embed=1 → 内嵌服务
    host = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://localhost');
      if (u.pathname === '/host') {
        const grant = u.searchParams.get('grant') === '1';
        // 修复后的 client.js：抽屉 iframe 也显式 allow="clipboard-write"
        const allow = grant ? ' allow="clipboard-write"' : '';
        const pmSrc = grant ? '/pm/?embed=1' : '/pm/?embed=1&grant=0';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>DSH host · copy-prompt e2e</title></head>' +
          '<body style="margin:0"><iframe id="pm-drawer-frame" src="' + pmSrc + '"' + allow +
          ' style="width:100vw;height:100vh;border:0"></iframe></body></html>');
        return;
      }
      if (u.pathname === '/pm' || u.pathname === '/pm/' || u.pathname.startsWith('/pm/')) {
        let html = wrapHtml(inst.url, pkg.version, u.searchParams.get('embed') === '1');
        // grant=0：模拟修复前的包装页（内层 iframe 没有 allow="clipboard-write"）
        if (u.searchParams.get('grant') === '0') html = html.replace(' allow="clipboard-write"', '');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
    });
    await new Promise((r) => host.listen(0, '127.0.0.1', r));
    const hostPort = host.address().port;

    // ---------- 真实窗口（Clipboard API 需要文档有焦点） ----------
    win = new BrowserWindow({
      width: 1280, height: 900, show: true, title: 'Projennial copy-prompt E2E',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    win.show(); win.focus();

    const pageErrors = [];
    win.webContents.on('render-process-gone', (e, details) => pageErrors.push('render-process-gone: ' + JSON.stringify(details)));
    win.webContents.on('did-fail-load', (e, code, desc, url) => pageErrors.push('did-fail-load: ' + code + ' ' + desc + ' ' + url));
    win.webContents.on('console-message', (event) => {
      const lvl = event && event.level;
      const msg = (event && event.message) || '';
      if (String(lvl) === 'error') pageErrors.push('console.error: ' + String(msg).slice(0, 200));
    });

    /** 在页面里包一层诊断：记录 writeText 成功/被拒、execCommand('copy') 的返回值 */
    async function installDiag(frame) {
      await frame.executeJavaScript(`(() => {
        window.__pmCopyDiag = [];
        try {
          const orig = navigator.clipboard && navigator.clipboard.writeText;
          if (orig) {
            navigator.clipboard.writeText = function (t) {
              return orig.call(navigator.clipboard, t).then(
                () => { window.__pmCopyDiag.push({ via: 'clipboard', ok: true }); },
                (e) => {
                  window.__pmCopyDiag.push({
                    via: 'clipboard', ok: false, err: String((e && e.name) || e),
                    msg: String((e && e.message) || '').slice(0, 120)
                  });
                  throw e;
                });
            };
          }
          const ec = document.execCommand.bind(document);
          document.execCommand = function (cmd) {
            const r = ec.apply(document, arguments);
            if (String(cmd).toLowerCase() === 'copy') window.__pmCopyDiag.push({ via: 'execCommand', ok: !!r });
            return r;
          };
        } catch (e) { window.__pmCopyDiag.push({ via: 'wrap-error', ok: false, err: String(e) }); }
        return true;
      })()`, false);
    }

    let sentinelSeq = 0;
    /**
     * 真实点击 selector → 等系统剪贴板变成 expected → 断言 toast 文案 + 实际走的通道。
     * opts.expectClipboardApi: true=应走 Clipboard API 成功；false=应被权限策略拒绝、由 execCommand 回退成功。
     */
    async function probe(frame, label, selector, expected, opts) {
      opts = opts || {};
      const before = await frame.executeJavaScript('(window.__pmCopyDiag || []).length');
      await frame.executeJavaScript(`(function(){ const h = document.querySelector('#toastHost'); if (h) h.innerHTML = ''; return true; })()`);
      const sentinel = 'PM-E2E-SENTINEL-' + (++sentinelSeq) + '-' + Math.random().toString(36).slice(2);
      await clipboard.writeText(sentinel);
      const sentinelBack = await clipboard.readText();
      if (norm(sentinelBack) !== sentinel) {
        check(label + '：测试前哨兵值已写入系统剪贴板', false, JSON.stringify(String(sentinelBack).slice(0, 60)));
        return false;
      }

      try {
        await frame.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).click()`, true);
      } catch (e) {
        check(label + '：按钮可点击', false, String((e && e.message) || e).slice(0, 160));
        return false;
      }

      let clipboardNow = '';
      // 等“系统剪贴板真的变成提示词原文”（不是只等 toast）
      const okClip = await waitUntil(async () => {
        clipboardNow = await clipboard.readText();
        return norm(clipboardNow) === norm(expected);
      }, 3000, 100);

      let toast = [];
      await waitUntil(async () => {
        toast = await frame.executeJavaScript(`Array.from(document.querySelectorAll('#toastHost .toast')).map(function (e) { return e.textContent.trim(); })`);
        return toast.length > 0;
      }, 2000, 100);

      const diag = await frame.executeJavaScript(`(window.__pmCopyDiag || []).slice(${Number(before) || 0})`);
      const copied = okClip && norm(clipboardNow) === norm(expected);
      check(label + '：系统剪贴板 = 提示词原文（无需按 Ctrl+C）', copied,
        copied ? ('长度 ' + norm(expected).length)
          : ('剪贴板=' + JSON.stringify(String(clipboardNow).slice(0, 60)) + '，期望长度 ' + norm(expected).length));

      const toastJoined = toast.join(' | ');
      check(label + '：toast 提示已复制到剪贴板', toastJoined.indexOf('已复制到剪贴板') >= 0, JSON.stringify(toast));
      check(label + '：toast 不含「Ctrl+C」', toastJoined.toLowerCase().indexOf('ctrl+c') < 0, JSON.stringify(toast));

      if (opts.expectClipboardApi === true) {
        const apiOk = diag.some((d) => d.via === 'clipboard' && d.ok === true);
        const execUsed = diag.some((d) => d.via === 'execCommand');
        check(label + '：走 Clipboard API 直接成功，未触发回退', apiOk && !execUsed, JSON.stringify(diag));
      } else if (opts.expectClipboardApi === false) {
        const apiBlocked = diag.some((d) => d.via === 'clipboard' && d.ok === false);
        const execOk = diag.some((d) => d.via === 'execCommand' && d.ok === true);
        check(label + '：Clipboard API 被权限策略拒绝 → execCommand 回退写盘成功', apiBlocked && execOk, JSON.stringify(diag));
      }
      return copied;
    }

    /** 跑完 5 个「复制提示词」入口 */
    async function runFlow(frame, tag, mode) {
      const expectApi = mode !== 'fallback';

      // ---- 1. 任务抽屉：复制提示词 ----
      await frame.executeJavaScript(`(function(){ const n = document.querySelector('#navList .nav-item[data-view="tasks"]'); if (n) n.click(); return true; })()`, true);
      if (!await waitForExpr(frame, `document.querySelector('#view-tasks .task-card')`, tag + ' 任务卡片出现')) {
        check(tag + '：任务视图可打开', false); return;
      }
      await frame.executeJavaScript(`document.querySelector('#view-tasks .task-card').click()`, true);
      const promptReady = await waitForExpr(frame,
        `(function(){ const b = document.querySelector('#promptBox'); return !!b && !!b.value && b.value !== '正在生成…' && b.value.indexOf('生成失败') !== 0; })()`,
        tag + ' 任务提示词生成', 20000);
      if (!promptReady) { check(tag + '：任务抽屉提示词生成完成', false); return; }
      const taskPrompt = await frame.executeJavaScript(`document.querySelector('#promptBox').value`);
      check(tag + '：任务提示词非空', norm(taskPrompt).length > 50, '长度 ' + norm(taskPrompt).length);
      await probe(frame, tag + ' / 任务抽屉「复制提示词」', '#btnCopyPrompt', taskPrompt, { expectClipboardApi: expectApi });
      await frame.executeJavaScript(`document.querySelector('#dClose').click()`, true);

      // ---- 2. 目标队列卡片：开发提示词「复制提示词」 ----
      await frame.executeJavaScript(`document.querySelector('#navList .nav-item[data-view="queue"]').click()`, true);
      if (!await waitForExpr(frame, `document.querySelector('#view-queue .q-card')`, tag + ' 队列卡片出现')) {
        check(tag + '：队列视图可打开', false); return;
      }
      const opened = await frame.executeJavaScript(
        `(function(){ const d = Array.from(document.querySelectorAll('#view-queue details.q-details')).find(function (x) { return !!x.querySelector('[data-qcopy]'); }); if (d) d.open = true; return !!d; })()`, true);
      check(tag + '：队列卡片的开发提示词可展开', !!opened);
      if (opened) {
        await waitForExpr(frame, `document.querySelector('[data-qcopy]')`, tag + ' 复制开发提示词按钮');
        await probe(frame, tag + ' / 队列卡片「复制提示词」', '[data-qcopy]', devPrompt, { expectClipboardApi: expectApi });
      }

      // ---- 3. 目标队列评估弹窗（manual 通道）：复制提示词 ----
      await frame.executeJavaScript(`document.querySelector('#btnQueueEval').click()`, true);
      if (!await waitForExpr(frame, `document.querySelector('#qePrompt')`, tag + ' 队列评估弹窗', 20000)) {
        check(tag + '：队列评估弹窗打开', false); return;
      }
      const qePrompt = await frame.executeJavaScript(`document.querySelector('#qePrompt').value`);
      await probe(frame, tag + ' / 队列评估弹窗「复制提示词」', '#qeCopy', qePrompt, { expectClipboardApi: expectApi });
      await frame.executeJavaScript(`document.querySelector('#qeCancel').click()`, true);

      // ---- 4. 架构分析提示词 ----
      await frame.executeJavaScript(`document.querySelector('#navList .nav-item[data-view="architecture"]').click()`, true);
      await waitForExpr(frame, `document.querySelector('#btnArchRun')`, tag + ' 架构视图');
      await frame.executeJavaScript(`document.querySelector('#btnArchRun').click()`, true);
      if (!await waitForExpr(frame, `document.querySelector('#btnArchCopyPrompt')`, tag + ' 架构提示词生成', 25000)) {
        check(tag + '：架构分析提示词生成', false); return;
      }
      const archPrompt = await frame.executeJavaScript(`document.querySelector('#archPromptText').textContent`);
      check(tag + '：架构提示词非空', norm(archPrompt).length > 50, '长度 ' + norm(archPrompt).length);
      await probe(frame, tag + ' / 架构分析「复制」', '#btnArchCopyPrompt', archPrompt, { expectClipboardApi: expectApi });

      // ---- 5. 项目分析提示词 ----
      await frame.executeJavaScript(`document.querySelector('#navList .nav-item[data-view="analysis"]').click()`, true);
      await waitForExpr(frame, `document.querySelector('#btnAnRun')`, tag + ' 分析视图');
      await frame.executeJavaScript(`document.querySelector('#btnAnRun').click()`, true);
      if (!await waitForExpr(frame, `document.querySelector('#btnAnCopyPrompt')`, tag + ' 分析提示词生成', 25000)) {
        check(tag + '：项目分析提示词生成', false); return;
      }
      const anPrompt = await frame.executeJavaScript(`document.querySelector('#anPromptText').textContent`);
      check(tag + '：项目分析提示词非空', norm(anPrompt).length > 50, '长度 ' + norm(anPrompt).length);
      await probe(frame, tag + ' / 项目分析「复制」', '#btnAnCopyPrompt', anPrompt, { expectClipboardApi: expectApi });
    }

    // ============================================================
    section('A. 直接打开（http://127.0.0.1:<port>，Secure Context）');
    await win.loadURL(inst.url + '/');
    if (!await waitForExpr(win.webContents.mainFrame, `document.querySelector('#navList .nav-item[data-view="tasks"]')`, '首页加载', 20000)) {
      check('直接打开：首页加载', false);
    } else {
      await installDiag(win.webContents.mainFrame);
      await runFlow(win.webContents.mainFrame, '直接', 'direct');
    }

    /** 加载宿主页，返回内嵌 PM 帧（跨源第 3 层） */
    async function loadEmbedded(grant) {
      await win.loadURL('http://localhost:' + hostPort + '/host?grant=' + (grant ? '1' : '0'));
      let pm = null;
      const ok = await waitUntil(async () => {
        const all = win.webContents.mainFrame.framesInSubtree || [];
        pm = all.find((f) => { try { return f.url.indexOf(inst.url) === 0; } catch (e) { return false; } });
        if (!pm) return false;
        return !!(await pm.executeJavaScript(`!!document.querySelector('#navList .nav-item[data-view="tasks"]')`));
      }, 20000, 200);
      if (!ok) return null;
      // 真实用户是先用鼠标点进 iframe 的（点击会让该帧的 document 获得焦点）；
      // executeJavaScript().click() 不会改焦点，这里显式补上，否则 writeText 会因 “Document is not focused” 被拒。
      await pm.executeJavaScript('window.focus(); true');
      return pm;
    }

    section('B. DSH 抽屉同构：跨源双层 iframe，两层都 allow="clipboard-write"');
    {
      const pmFrame = await loadEmbedded(true);
      if (!pmFrame) {
        check('B：内嵌 PM 帧加载', false, '未找到内嵌 PM 帧');
      } else {
        const frameUrls = (win.webContents.mainFrame.framesInSubtree || []).map((f) => f.url);
        check('B：确实是 3 层结构（顶层 → /pm 包装页 → 内嵌服务）',
          frameUrls.length === 3 && frameUrls.some((u) => u.indexOf('/pm/?embed=1') >= 0), JSON.stringify(frameUrls));
        check('B：内嵌 PM 帧为 Secure Context', (await pmFrame.executeJavaScript('window.isSecureContext')) === true);
        await installDiag(pmFrame);
        await runFlow(pmFrame, '嵌入(已授权)', 'delegated');
      }
    }

    section('C. 跨源 iframe 未授权（内层无 allow，模拟修复前）：Clipboard API 被拒 → 仍须直接写入系统剪贴板');
    {
      const pmFrame = await loadEmbedded(false);
      if (!pmFrame) {
        check('C：内嵌 PM 帧加载', false, '未找到内嵌 PM 帧');
      } else {
        await installDiag(pmFrame);
        await runFlow(pmFrame, '嵌入(未授权·回退)', 'fallback');
      }
    }

    // 场景 C 故意不给 iframe 授权，Chromium 会往控制台写 "Permissions policy violation" —— 那是预期证据，不算报错。
    const isExpectedPolicyDeny = (s) => /Permissions policy violation: The Clipboard API has been blocked/.test(s);
    const policyDenies = pageErrors.filter(isExpectedPolicyDeny);
    const otherErrors = pageErrors.filter((s) => !isExpectedPolicyDeny(s));
    check('A/B 场景无页面运行时错误 / 加载失败', otherErrors.length === 0, otherErrors.slice(0, 5).join(' | '));
    check('C 场景确实触发了 Permissions Policy 拒绝（5 个入口各有一次）', policyDenies.length >= 5, String(policyDenies.length));
  } catch (e) {
    check('用例执行未抛异常', false, String((e && e.stack) || e).slice(0, 500));
  } finally {
    clearTimeout(watchdog);
    try { if (win && !win.isDestroyed()) win.destroy(); } catch (e) { /* ignore */ }
    try { if (host) host.close(); } catch (e) { /* ignore */ }
    try { if (inst) await inst.close(); } catch (e) { /* ignore */ }
    try { if (originalClip !== null) await clipboard.writeText(originalClip); } catch (e) { /* ignore */ }
    // Electron 刚 destroy 窗口时缓存目录句柄还没完全释放（第一次实测 rmSync 只删掉了部分）→ 稍等并重试
    await sleep(400);
    for (let attempt = 0; attempt < 4; attempt++) {
      for (const dir of tmpRoots) {
        try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); } catch (e) { /* ignore */ }
      }
      if (tmpRoots.every((dir) => !fs.existsSync(dir))) break;
      await sleep(400);
    }
  }

  console.log('\n' + '='.repeat(46));
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  console.log('='.repeat(46));
  if (failures.length) {
    console.log('\n失败明细:');
    failures.forEach((f) => console.log('  - ' + f));
  }
  app.exit(fail ? 1 : 0);
}
