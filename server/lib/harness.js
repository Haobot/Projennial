/**
 * harness.js —— AI 编码 Harness 探测与适配
 *
 * ---------------------------------------------------------------------------
 * 设计原则（核心洞察）
 * ---------------------------------------------------------------------------
 * 派发执行层不应该自己造轮子。Claude Code / CodeBuddy / Kimi Code / Codex CLI
 * 这些工具内部的 Agent Harness —— 工具调用循环、上下文自动压缩、代码库索引、
 * 权限审批、错误重试与恢复 —— 都经过大量工程优化，远强于我们自建的
 * "调一次 API 让它写代码"的循环。
 *
 * 因此 Projennial 的定位是**元层（meta-layer）**，而不是执行器：
 *   决定做什么（任务/优先级/夜间窗口）
 *     → 生成高质量提示词（带项目上下文）
 *       → 派发给本机最强的 Harness 执行
 *         → 回收结果、扫描进展、写入结论
 *
 * 这样编排层完全自研可控，执行层则始终用最强的现成 Harness。
 *
 * ---------------------------------------------------------------------------
 * Windows 兼容要点（实测，血泪）
 * ---------------------------------------------------------------------------
 * 1. 不要依赖 shell 重定向 `< "{promptFile}"`。实测在本机 cmd.exe 下
 *    `type "C:\abs\path"` 会报"文件名、目录名或卷标语法不正确"，而去掉引号
 *    反而正常 —— 说明带引号绝对路径的解析不可靠，且项目路径一旦含空格就更危险。
 * 2. 正解：**用 Node 的 spawn + stdio 管道直接把提示词写进子进程 stdin**。
 *    命令行里只保留 `claude -p` 这种无路径参数，提示词走管道，
 *    于是同时规避了：命令行长度限制、中文编码、引号解析、临时文件残留。
 * 3. Kimi 的 `-p/--prompt` **必须**带参数，不支持 stdin，只能内联传参，
 *    因此受 8000 字符限制（dispatcher 内已做保护）。
 * 4. npm 全局包在 Windows 上是 .cmd 包装，必须 shell:true 执行。
 */

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { spawnCli } = require('./util');

/** 已知 Harness 定义表 */
const HARNESS_DEFS = [
  {
    id: 'claude',
    name: 'Claude Code',
    vendor: 'Anthropic',
    bins: ['claude'],
    versionArgs: ['--version'],
    stdin: true,
    inline: true,
    docs: 'https://docs.claude.com/claude-code',
    templates: [
      {
        id: 'safe',
        label: '标准模式（推荐）',
        cmd: 'claude -p',
        stdin: true,
        note: '提示词经管道传入，不受长度与编码限制；写操作会询问确认'
      },
      {
        id: 'yolo',
        label: '自动批准（无人值守）',
        cmd: 'claude -p --dangerously-skip-permissions',
        stdin: true,
        note: '跳过全部权限确认，适合夜间自动执行。仅在可信项目上启用'
      },
      {
        id: 'json',
        label: 'JSON 输出',
        cmd: 'claude -p --output-format json',
        stdin: true,
        note: '返回结构化 JSON，便于程序解析'
      }
    ]
  },
  {
    id: 'codebuddy',
    name: 'CodeBuddy Code',
    vendor: 'Tencent',
    bins: ['codebuddy', 'cbc'],
    versionArgs: ['--version'],
    stdin: true,
    inline: true,
    docs: 'https://www.codebuddy.cn/docs',
    templates: [
      {
        id: 'safe',
        label: '标准模式（推荐）',
        cmd: 'codebuddy -p',
        stdin: true,
        note: '提示词经管道传入。需人工确认写操作，无人值守时可能卡在确认环节'
      },
      {
        id: 'accept-edits',
        label: '自动接受编辑（夜间推荐）',
        cmd: 'codebuddy -p --permission-mode acceptEdits',
        stdin: true,
        note: '自动接受文件编辑，无需人工确认。适合夜间无人值守执行'
      },
      {
        id: 'yolo',
        label: '完全跳过权限（最高风险）',
        cmd: 'codebuddy -p -y',
        stdin: true,
        note: '跳过全部权限检查，包括命令执行。仅在可信项目 + 沙箱环境下启用'
      },
      {
        id: 'json',
        label: 'JSON 输出',
        cmd: 'codebuddy -p --output-format json',
        stdin: true,
        note: '仅与 --print 同时生效'
      },
      {
        id: 'cbc',
        label: '短命令 cbc',
        cmd: 'cbc -p',
        stdin: true,
        note: 'codebuddy 的短别名'
      }
    ]
  },
  {
    id: 'zcode',
    name: 'Zcode',
    vendor: 'Z.AI（智谱 Bigmodel）',
    bins: ['zcode'],
    // Zcode 是 Electron 应用，Windows 上 CLI 入口不会加入 PATH，
    // 需按绝对路径 + node 引导执行。故提供候选路径兜底。
    runner: 'node',
    entryCandidates: [
      'C:/Program Files/ZCode/resources/glm/zcode.cjs',
      'C:/Program Files (x86)/ZCode/resources/glm/zcode.cjs'
    ].concat(
      (process.env.LOCALAPPDATA || '') ? [String(process.env.LOCALAPPDATA).replace(/\\/g, '/') + '/Programs/ZCode/resources/glm/zcode.cjs'] : []
    ),
    versionArgs: ['version'],
    stdin: false,
    inline: true,
    docs: 'https://docs.z.ai',
    templates: [
      {
        id: 'yolo-json',
        label: '自动执行 + JSON 输出（默认）',
        cmd: '{bin} --cwd {cwd} --json --prompt {prompt}',
        stdin: false,
        note: 'yolo 权限可直接改文件；--json 让输出可被程序解析，从而回传会话 ID 供后续续跑'
      },
      {
        id: 'plan-json',
        label: '只读规划 + JSON 输出',
        cmd: '{bin} --cwd {cwd} --mode plan --json --prompt {prompt}',
        stdin: false,
        note: '只出方案不改文件，适合先审查再执行；同样回传会话 ID'
      },
      {
        id: 'build-json',
        label: '构建模式 + JSON 输出',
        cmd: '{bin} --cwd {cwd} --mode build --json --prompt {prompt}',
        stdin: false,
        note: 'build 模式 + 机器可读输出，便于程序解析结果'
      }
    ]
  },
  {
    id: 'kimi',
    name: 'Kimi Code',
    vendor: 'Moonshot',
    bins: ['kimi'],
    versionArgs: ['--version'],
    stdin: false,
    inline: true,
    docs: 'https://kimi.com',
    templates: [
      {
        id: 'inline',
        label: '标准模式（内联）',
        cmd: 'kimi -p {prompt}',
        stdin: false,
        note: 'Kimi 的 -p 必须带参数、不支持 stdin，因此受 8000 字符限制'
      },
      {
        id: 'yolo',
        label: 'YOLO 模式（常规操作免确认）',
        cmd: 'kimi -y -p {prompt}',
        stdin: false,
        note: '常规编辑与命令自动执行，高风险操作仍会询问'
      },
      {
        id: 'auto',
        label: '自动模式（永不询问）',
        cmd: 'kimi --auto -p {prompt}',
        stdin: false,
        note: '完全无人值守，适合夜间执行'
      }
    ]
  },
  {
    id: 'codex',
    name: 'Codex CLI',
    vendor: 'OpenAI',
    bins: ['codex'],
    versionArgs: ['--version'],
    stdin: true,
    inline: true,
    docs: 'https://github.com/openai/codex',
    templates: [
      {
        id: 'exec',
        label: 'exec 安全模式',
        cmd: 'codex exec --skip-git-repo-check',
        stdin: true,
        note: '非交互执行，命令需审批'
      },
      {
        id: 'exec-auto',
        label: 'exec 自动批准',
        cmd: 'codex exec --skip-git-repo-check -a never',
        stdin: true,
        note: '不询问审批，适合无人值守'
      },
      {
        id: 'exec-inline',
        label: 'exec 内联',
        cmd: 'codex exec --skip-git-repo-check {prompt}',
        stdin: false,
        note: '内联传参，受 8000 字符限制'
      }
    ]
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    vendor: 'Google',
    bins: ['gemini'],
    versionArgs: ['--version'],
    stdin: true,
    inline: true,
    docs: 'https://github.com/google-gemini/gemini-cli',
    templates: [
      { id: 'safe', label: '标准模式', cmd: 'gemini -p', stdin: true, note: '提示词经管道传入' }
    ]
  },
  {
    id: 'qwen',
    name: 'Qwen Code',
    vendor: 'Alibaba',
    bins: ['qwen', 'qwen-code'],
    versionArgs: ['--version'],
    stdin: true,
    inline: true,
    docs: 'https://github.com/QwenLM/qwen-code',
    templates: [
      { id: 'safe', label: '标准模式', cmd: 'qwen -p', stdin: true, note: '提示词经管道传入' }
    ]
  },
  {
    id: 'aider',
    name: 'Aider',
    vendor: 'Open Source',
    bins: ['aider'],
    versionArgs: ['--version'],
    stdin: true,
    inline: true,
    docs: 'https://aider.chat',
    templates: [
      {
        id: 'safe',
        label: '标准模式',
        cmd: 'aider --yes-always --no-auto-commits',
        stdin: true,
        note: '自动确认但不自动提交'
      }
    ]
  },
  {
    id: 'dsh',
    name: 'DeepSeek Harness',
    vendor: 'DeepSeek',
    bins: ['dsh'],
    versionArgs: ['--version'],
    // dsh 无 -p/stdin 模式：非交互执行走 headless profile，任务以 argv 传入
    //（dsh --profile headless "任务..." → 执行一次、打印结果、退出）
    stdin: false,
    inline: true,
    docs: 'https://github.com/deepseek-ai/deepseek-harness',
    templates: [
      {
        id: 'headless',
        label: 'headless 一次性执行（推荐）',
        cmd: 'dsh --profile headless {prompt}',
        stdin: false,
        note: '执行单个任务并打印结果后退出；权限行为遵循 headless profile 配置，注意无人值守时的自动批准范围'
      }
    ]
  }
];

/** 用 shell 执行命令（Windows 下 npm 的 .cmd 包装必须走 shell） */
function shellRun(cmd, timeoutMs) {
  return new Promise((resolve) => {
    const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
    const flag = process.platform === 'win32' ? '/c' : '-c';
    execFile(shell, [flag, cmd], {
      windowsHide: true,
      timeout: timeoutMs || 15000,
      maxBuffer: 1024 * 1024
    }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout || '').trim(),
        stderr: String(stderr || '').trim(),
        error: err ? String((err && err.message) || err) : ''
      });
    });
  });
}

/** 从探测输出中剥离沙箱/噪声行 */
function cleanLine(s) {
  return String(s || '')
    .split(/\r?\n/)
    .filter((l) => {
      const t = l.trim();
      if (!t) return false;
      if (/blocked by security|program blacklist|reg\.exe|do not retry|security center|command security/i.test(t)) return false;
      return true;
    })
    .join(' | ');
}

/** 定位一个可执行文件 */
async function findBin(names, def) {
  const d = def || {};
  // 1) 优先从 PATH 查找
  for (const n of names) {
    const r = await shellRun(process.platform === 'win32' ? `where ${n}` : `command -v ${n}`, 8000);
    const first = cleanLine(r.stdout).split(' | ')[0] || '';
    if (r.ok && first) return { name: n, path: first, runner: d.runner || '' };
  }
  // 2) 绝对路径兜底：Electron 类应用的 CLI 入口通常不在 PATH（如 Zcode）
  for (const p of d.entryCandidates || []) {
    try { if (fs.existsSync(p)) return { name: p, path: p, runner: d.runner || '' }; } catch (e) { }
  }
  return null;
}

/** 生成可执行前缀（node 引导型需拼 node 绝对路径，避免 PATH 依赖） */
function launcherOf(found) {
  if (!found) return '';
  return found.runner === 'node'
    ? `"${process.execPath}" "${found.path}"`
    : (found.name || found.path || '');
}

/** 探测单个 Harness */
async function probeOne(def) {
  const base = {
    id: def.id,
    name: def.name,
    vendor: def.vendor,
    docs: def.docs,
    stdin: def.stdin,
    inline: def.inline,
    templates: def.templates
  };
  const found = await findBin(def.bins, def);
  if (!found) return Object.assign(base, { installed: false, version: '', binPath: '', status: 'missing' });

  const launcher = launcherOf(found);
  // 取版本号要分两条路：
  // · node 引导型（如 Zcode，绝对路径含空格）→ argv 模式 spawnCli，
  //   不能走 shell，否则 cmd.exe /c 会吃掉首尾引号把命令截断；
  // · PATH 型（npm 的 .cmd 包装）→ 必须走 shell，argv 模式无法执行 .cmd。
  let version = '';
  try {
    if (found.runner === 'node') {
      const v = await spawnCli(`${launcher} ${def.versionArgs.join(' ')}`, '', {
        cwd: process.cwd(), timeoutMs: 20000, stdinMode: false
      });
      version = cleanLine(v.output || v.error).slice(0, 60);
    } else {
      const v = await shellRun(`${launcher} ${def.versionArgs.join(' ')}`, 20000);
      version = cleanLine(v.stdout || v.stderr).slice(0, 60);
    }
  } catch (e) { version = ''; }
  // 模板里若含 {bin}，替换为实际可执行前缀（node 引导型需绝对路径）
  const templates = def.templates.map((t) => Object.assign({}, t, {
    cmd: String(t.cmd).split('{bin}').join(launcher)
  }));
  return Object.assign(base, {
    installed: true,
    bin: found.name,
    binPath: found.path,
    launcher,
    version,
    status: 'installed',
    templates
  });
}

/** 探测全部 Harness（只做 --version，不消耗 token） */
async function detectAll() {
  const list = [];
  for (const def of HARNESS_DEFS) {
    try { list.push(await probeOne(def)); } catch (e) {
      list.push({ id: def.id, name: def.name, vendor: def.vendor, installed: false, status: 'error', error: String(e && e.message || e), templates: def.templates });
    }
  }
  return list;
}

/** 只探测单个已知 Harness（按 id）；未知 id 返回 null。 */
async function probeById(harnessId) {
  const def = HARNESS_DEFS.find((d) => d.id === harnessId);
  if (!def) return null;
  try { return await probeOne(def); } catch (e) {
    return Object.assign({
      id: def.id, name: def.name, vendor: def.vendor, docs: def.docs,
      stdin: def.stdin, inline: def.inline, templates: def.templates
    }, { installed: false, version: '', binPath: '', status: 'error', error: String((e && e.message) || e) });
  }
}

/**
 * 连通性实测：用极简提示词真实调用一次，判断鉴权/配额是否正常。
 * ⚠️ 会消耗少量 token，只在用户手动点"测试"时调用。
 */
async function testConnect(harnessId, templateCmd) {
  const def = HARNESS_DEFS.find((d) => d.id === harnessId);
  if (!def) return { ok: false, error: `未知 Harness：${harnessId}` };

  const probeText = 'Do NOT use any tools. Reply with exactly one word: OK';
  const tpl = String(templateCmd || '').trim() || ((defaultTemplate(harnessId) || {}).cmd || '');
  // stdin 模式：命令里不含任何占位符，提示词走管道
  const useStdin = !/\{promptFile\}|\{prompt\}/.test(tpl);

  let cmd = tpl
    .split('{promptFile}').join('')
    .split('{cwd}').join(process.cwd());
  // 注意：模板中的 {prompt} 不带引号，引号由这里统一添加。
  // 若模板自带引号再叠加一层，会形成 ""...""
  // 导致 parseCmdLine 把参数拆开（实测表现为 kimi 报 unknown command 'NOT'）。
  if (cmd.includes('{prompt}')) cmd = cmd.split('{prompt}').join(JSON.stringify(probeText));

  const t0 = Date.now();
  let r;
  if (useStdin) {
    // stdin 管道模式：命令干净，提示词走管道
    r = await spawnCli(cmd, probeText, { cwd: process.cwd(), timeoutMs: 90000, stdinMode: true });
    r = { ok: r.ok, stdout: r.output, stderr: r.error };
  } else {
    // 内联模式：提示词已拼进命令，按 argv spawn 不走 shell，规避嵌套引号
    r = await spawnCli(cmd, '', { cwd: process.cwd(), timeoutMs: 90000, stdinMode: false });
    r = { ok: r.ok, stdout: r.output, stderr: r.error };
  }

  const out = cleanLine(r.stdout);
  const err = cleanLine(r.stderr);
  const all = (out + ' ' + err).trim();
  const ok = r.ok && !/error|failed|unauthor|401|403|invalid|not logged|authentication/i.test(all);
  // 常见失败原因归类
  let reason = '';
  if (/403|quota|usage limit|reached your/i.test(all)) reason = '配额用尽或超出速率限制';
  else if (/authentication|login|unauthor|401|sign in/i.test(all)) reason = '未登录 / 鉴权失败';
  else if (/no longer supported|config\.toml|invalid config/i.test(all)) reason = '本地配置文件错误';
  else if (/model config is missing|explicit model provider|no model provider/i.test(all)) reason = 'CLI 未配置模型供应商，需先登录或填写 API Key';
  else if (/timed out|timeout/i.test(all)) reason = '执行超时（可能网络或模型较慢）';
  else if (/not recognized|cannot find|command not found/i.test(all)) reason = '命令不存在或未加入 PATH';
  else if (!r.ok) reason = '命令执行失败';
  return {
    ok,
    reason,
    mode: useStdin ? 'stdin 管道' : '内联参数',
    durationMs: Date.now() - t0,
    output: (out || err).slice(0, 500)
  };
}

/**
 * 用 spawn + shell:true 起子进程，把提示词直接写进 stdin。
 * 命令行只保留 `claude -p` 这类干净参数，规避引号解析与长度限制。
 */

/** 根据 id 取推荐命令模板 */
function defaultTemplate(harnessId) {
  const def = HARNESS_DEFS.find((d) => d.id === harnessId);
  if (!def) return null;
  const t = def.templates[0];
  if (!t || !/\{bin\}/.test(t.cmd)) return t;
  // {bin} 需在无 async 探测的情况下尽量解析（node 引导型取绝对路径候选）
  let launcher = def.bins[0] || '';
  for (const p of def.entryCandidates || []) {
    try {
      if (fs.existsSync(p)) {
        launcher = def.runner === 'node' ? `"${process.execPath}" "${p}"` : p;
        break;
      }
    } catch (e) { }
  }
  return Object.assign({}, t, { cmd: String(t.cmd).split('{bin}').join(launcher) });
}

module.exports = { detectAll, probeById, testConnect, defaultTemplate, HARNESS_DEFS };
