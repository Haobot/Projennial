/**
 * dispatcher.js —— 任务派发执行
 *
 * 三种通道：
 *  manual (默认) 只生成提示词，不做任何外部调用 —— 零风险
 *  cli            调用本机 AI 命令行工具（如 claude / codex），提示词通过临时文件传入
 *  api            调用 OpenAI 兼容的 /chat/completions 接口
 *
 * 安全设计：
 *  - cli / api 默认关闭，需显式配置
 *  - 单任务超时强杀
 *  - API Key 只从 config.local.json 读取，不写 CSV、不返回给前端明文
 */

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { nowStr, trunc, spawnCli } = require('./util');

const MAX_PROMPT_FILE = 1024 * 1024; // 1MB

/**
 * @param {Object} ctx { channel, prompt, cwd, project, task, config, timeoutMin }
 * @returns {Promise<{ok:boolean, channel:string, output:string, error:string, startedAt:string, finishedAt:string, durationMs:number}>}
 */
async function dispatch(ctx) {
  const channel = ctx.channel || 'manual';
  const startedAt = nowStr();
  const t0 = Date.now();
  const base = { channel, startedAt, finishedAt: '', durationMs: 0, output: '', error: '' };

  try {
    if (channel === 'manual') {
      return Object.assign(base, {
        ok: true,
        finishedAt: nowStr(),
        durationMs: Date.now() - t0,
        output: '【仅生成模式】未执行任何外部调用。提示词已生成，可复制到你习惯的 AI 编码工具中执行。'
      });
    }
    if (channel === 'cli') {
      const r = Object.assign(base, await runCli(ctx, t0));
      // 尽力从输出里捞出会话 ID（Zcode 的 sess_xxx、Claude 的 uuid 等），
      // 用于把 ProjectMonitor 的任务与 Harness 侧的会话对应起来，便于后续续跑。
      r.sessionId = extractSessionId((r.output || '') + '\n' + (r.error || ''));
      return r;
    }
    if (channel === 'api') return Object.assign(base, await runApi(ctx, t0));
    return Object.assign(base, { ok: false, finishedAt: nowStr(), durationMs: Date.now() - t0, error: `未知派发通道：${channel}` });
  } catch (e) {
    return Object.assign(base, {
      ok: false,
      finishedAt: nowStr(),
      durationMs: Date.now() - t0,
      error: String((e && e.message) || e)
    });
  }
}

/**
 * CLI 通道
 * 模板示例：claude -p "$(cat {promptFile})" 或 codex exec --skip-git-repo-check - < {promptFile}
 * 占位符：{prompt}（内联，不推荐） / {promptFile}（临时文件路径，推荐） / {cwd}
 */
async function runCli(ctx, t0) {
  const cfg = (ctx.config && ctx.config.dispatch) || {};
  const tpl = String(ctx.cliCommand || cfg.cliCommand || '').trim();
  if (!tpl) {
    return { ok: false, finishedAt: nowStr(), durationMs: Date.now() - t0, error: '未配置 CLI 命令模板。请在「设置 → AI Harness 探测器」中选一个已安装的工具。' };
  }

  // stdin 管道模式（推荐）：命令里不含任何占位符，提示词直接写进子进程 stdin。
  // 规避 Windows 下引号解析异常、命令行长度限制与中文编码问题。
  const useStdin = !/\{promptFile\}|\{prompt\}/.test(tpl);
  if (useStdin) return runCliStdin(ctx, tpl, t0);

  // 兼容旧模板：{prompt} 内联 / {promptFile} 重定向
  if (tpl.includes('{prompt}')) return runCliInline(ctx, tpl, t0);
  return runCliFile(ctx, tpl, t0);
}

/** 旧版 {promptFile} 重定向模式（保留兼容） */
async function runCliFile(ctx, tpl, t0) {
  const cfg = (ctx.config && ctx.config.dispatch) || {};
  // 写临时提示词文件
  const tmpName = '.prompt-' + Date.now() + '-' + Math.random().toString(16).slice(2, 8) + '.txt';
  const serverDir = path.join(__dirname, '..');
  const tmpPath = path.join(serverDir, tmpName);
  await fsp.writeFile(tmpPath, ctx.prompt || '', 'utf8');

  const timeoutMs = Math.max(1, (ctx.timeoutMin || cfg.cliTimeoutMin || 20)) * 60 * 1000;
  const cwd = ctx.cwd && fs.existsSync(ctx.cwd) ? ctx.cwd : serverDir;

  try {
    // 通过 shell 执行，允许模板里使用管道/重定向
    const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
    const shellFlag = process.platform === 'win32' ? '/c' : '-c';
    let cmd = tpl
      .split('{promptFile}').join(tmpPath)
      .split('{cwd}').join(cwd);
    if (cmd.includes('{prompt}')) {
      // 内联模式：命令行长度可能超限，做保护
      const inline = String(ctx.prompt || '').replace(/\r?\n/g, ' ');
      if (inline.length > 8000) {
        return { ok: false, finishedAt: nowStr(), durationMs: Date.now() - t0, error: '提示词过长（>8000 字符），请改用 {promptFile} 占位符。' };
      }
      cmd = cmd.split('{prompt}').join(JSON.stringify(inline));
    }

    const out = await new Promise((resolve) => {
      const child = execFile(shell, [shellFlag, cmd], {
        cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: timeoutMs
      }, (err, stdout, stderr) => {
        resolve({
          ok: !err,
          output: String(stdout || ''),
          error: err ? String((stderr && stderr.toString()) || err.message || err).slice(0, 4000) : ''
        });
      });
      child.on('error', (e) => resolve({ ok: false, output: '', error: String(e && e.message || e) }));
    });
    return Object.assign({ finishedAt: nowStr(), durationMs: Date.now() - t0 }, out);
  } finally {
    await fsp.unlink(tmpPath).catch(() => { });
  }
}

/**
 * stdin 管道模式：spawn 起子进程，提示词经管道写入。
 * 命令行保持干净（如 `claude -p`），不受路径、引号、长度、编码影响。
 */
function runCliStdin(ctx, tpl, t0) {
  const cfg = (ctx.config && ctx.config.dispatch) || {};
  const timeoutMs = Math.max(1, (ctx.timeoutMin || cfg.cliTimeoutMin || 20)) * 60 * 1000;
  const serverDir = path.join(__dirname, '..');
  const cwd = ctx.cwd && fs.existsSync(ctx.cwd) ? ctx.cwd : serverDir;
  return spawnCli(tpl, ctx.prompt || '', { cwd, timeoutMs, stdinMode: true })
    .then((r) => Object.assign({ finishedAt: nowStr(), durationMs: Date.now() - t0 }, r));
}

/** 内联模式（如 kimi -p "..."）：替换占位符后按 argv spawn，不走 shell */
function runCliInline(ctx, tpl, t0) {
  const cfg = (ctx.config && ctx.config.dispatch) || {};
  const timeoutMs = Math.max(1, (ctx.timeoutMin || cfg.cliTimeoutMin || 20)) * 60 * 1000;
  const serverDir = path.join(__dirname, '..');
  const cwd = ctx.cwd && fs.existsSync(ctx.cwd) ? ctx.cwd : serverDir;
  const inline = String(ctx.prompt || '').replace(/\r?\n/g, ' ');
  if (inline.length > 8000) {
    return Promise.resolve({
      ok: false, finishedAt: nowStr(), durationMs: Date.now() - t0,
      error: '提示词过长（>8000 字符）。该 Harness 不支持 stdin 管道，请缩短任务描述或改用支持 stdin 的工具。'
    });
  }
  const cmd = tpl
    .split('{cwd}').join(cwd)
    .split('{prompt}').join('"' + inline.replace(/"/g, '') + '"');
  return spawnCli(cmd, '', { cwd, timeoutMs, stdinMode: false })
    .then((r) => Object.assign({ finishedAt: nowStr(), durationMs: Date.now() - t0 }, r));
}

/**
 * API 通道（OpenAI 兼容）
 */
async function runApi(ctx, t0) {
  const cfg = (ctx.config && ctx.config.dispatch) || {};
  const baseUrl = String(ctx.apiBaseUrl || cfg.apiBaseUrl || '').trim().replace(/\/+$/, '');
  const model = String(ctx.apiModel || cfg.apiModel || '').trim();
  const apiKey = String(ctx.apiKey || (ctx.config && ctx.config.local && ctx.config.local.apiKey) || '').trim();

  if (!baseUrl) return { ok: false, finishedAt: nowStr(), durationMs: Date.now() - t0, error: '未配置 API 地址。请在「设置 → AI 派发」中填写 OpenAI 兼容接口地址。' };
  if (!model) return { ok: false, finishedAt: nowStr(), durationMs: Date.now() - t0, error: '未配置模型名称。' };
  if (!apiKey) return { ok: false, finishedAt: nowStr(), durationMs: Date.now() - t0, error: '未配置 API Key。请在设置中填写（仅保存于本地 config.local.json，不会写入 CSV）。' };

  const timeoutMs = Math.max(1, (ctx.timeoutMin || cfg.apiTimeoutMin || 10)) * 60 * 1000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const body = {
    model,
    messages: [
      { role: 'system', content: '你是一个严谨的软件工程助手。所有结论必须基于真实的项目内容，不得编造。' },
      { role: 'user', content: ctx.prompt || '' }
    ],
    temperature: 0.2,
    stream: false
  };

  try {
    const resp = await fetch(baseUrl + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const text = await resp.text();
    if (!resp.ok) {
      return { ok: false, finishedAt: nowStr(), durationMs: Date.now() - t0, error: `HTTP ${resp.status}: ${trunc(text, 800)}` };
    }
    let json = null;
    try { json = JSON.parse(text); } catch (e) {
      return { ok: false, finishedAt: nowStr(), durationMs: Date.now() - t0, error: '响应不是合法 JSON：' + trunc(text, 500) };
    }
    const content = (json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) || '';
    const usage = json.usage || null;
    const extra = usage ? `\n\n---\n用量：prompt ${usage.prompt_tokens || 0} / completion ${usage.completion_tokens || 0} / total ${usage.total_tokens || 0}` : '';
    return { ok: true, finishedAt: nowStr(), durationMs: Date.now() - t0, output: content + extra, error: '' };
  } catch (e) {
    const msg = (e && e.name === 'AbortError') ? `执行超时（${Math.round(timeoutMs / 60000)} 分钟）` : String((e && e.message) || e);
    return { ok: false, finishedAt: nowStr(), durationMs: Date.now() - t0, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------- 会话 ID 提取 ----------------

// 各 Harness 表示「会话」的字段名不统一，按常见度排列。
const SESSION_KEYS = [
  'session_id', 'sessionId', 'sessionID', 'session', 'session_id_str',
  'task_id', 'taskId', 'conversation_id', 'conversationId', 'id'
];

// 会话 ID 的一般形态：8~128 位的字母数字与 - _ 组合。
const ID_SHAPE = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * 从对象中递归寻找会话 ID。
 * - 命中 SESSION_KEYS 时，值只要像 ID 就接受（各工具格式不同，不能强求 sess_ 前缀）
 * - 递归兜底时只认 sess_ 前缀，避免把随机 UUID、哈希之类的字段误当成会话 ID
 */
function pickSession(obj, depth) {
  if (!obj || depth > 6) return '';
  if (typeof obj === 'string') {
    const s = obj.trim();
    return /^sess_/i.test(s) && ID_SHAPE.test(s) ? s : '';
  }
  if (Array.isArray(obj)) {
    for (let i = obj.length - 1; i >= 0; i--) {
      const hit = pickSession(obj[i], depth + 1);
      if (hit) return hit;
    }
    return '';
  }
  if (typeof obj === 'object') {
    for (const k of SESSION_KEYS) {
      const v = obj[k];
      if (typeof v === 'string' && ID_SHAPE.test(v.trim())) return v.trim();
    }
    for (const k of Object.keys(obj)) {
      const hit = pickSession(obj[k], depth + 1);
      if (hit) return hit;
    }
  }
  return '';
}

/**
 * 从 CLI 输出中提取 Harness 的会话 ID。
 *
 * 采用四级降级解析，因为各 Harness 的 --json 格式并不统一，
 * 有些工具即便非 JSON 模式也会把 session id 打进 stdout/stderr：
 *   1. 整体 JSON
 *   2. JSONL / 混合输出（逐行解析，从后往前取，最后一次状态最可信）
 *   3. 键值正则（输出被日志污染、无法整体 parse 时）
 *   4. sess_ 前缀纯文本兜底
 *
 * @param {string} text CLI 的 stdout + stderr
 * @returns {string} 会话 ID；取不到时返回空字符串
 */
function extractSessionId(text) {
  const src = String(text || '');
  if (!src) return '';

  // 1) 整体 JSON
  try {
    const hit = pickSession(JSON.parse(src.trim()), 0);
    if (hit) return hit;
  } catch (e) { /* 不是整体 JSON，继续降级 */ }

  // 2) JSONL / 混合输出：只对以 { 或 [ 开头的行尝试，从后往前
  const lines = src.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line || (line[0] !== '{' && line[0] !== '[')) continue;
    try {
      const hit = pickSession(JSON.parse(line), 0);
      if (hit) return hit;
    } catch (e) { /* 单行解析失败，忽略 */ }
  }

  // 3) 键值正则：日志把 JSON 打散时仍能捞到
  const kv = src.match(/["']?(?:session_id|sessionId|sessionID|session)["']?\s*[:=]\s*["']?([A-Za-z0-9_-]{8,128})/i);
  if (kv && kv[1]) return kv[1];

  // 4) 纯文本兜底：Zcode 的 sess_ 前缀，取最后一个
  const m = src.match(/sess_[0-9a-zA-Z_-]{8,}/g);
  if (m && m.length) return m[m.length - 1];

  return '';
}

/** 把执行结果压缩成可写进 CSV 的摘要 */
function summarizeResult(res) {
  if (!res) return '';
  const head = res.ok ? '成功' : '失败';
  const body = res.ok ? (res.output || '') : (res.error || '');
  return `[${res.channel}] ${head} · ${res.startedAt} · 耗时 ${Math.round((res.durationMs || 0) / 1000)}s\n${trunc(String(body).trim(), 3000)}`;
}

module.exports = { dispatch, summarizeResult, extractSessionId };
