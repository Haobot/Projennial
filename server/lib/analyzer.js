/**
 * analyzer.js —— 项目分析（软件 / 技术栈 / 功能 / 安全 / 效率 / 指标）
 *
 * 职责：
 *   1. collectContext  只读收集项目上下文：依赖清单（package.json / go.mod / …）+
 *                      复用 architect.collectMarkdown 收集的 .md 文档
 *   2. buildPrompt     组装结构化评估提示词（要求 AI 只返回 JSON）
 *   3. parseAnalysis   容错解析 AI 输出（```json 块 → 首尾花括号 → JSONL 逐行）
 *   4. normalizeAnalysis 把解析结果规整成 analyses 表的字段（含非法值兜底）
 *
 * 定位：与 architect.js 同级的"只读编排"模块。ProjectMonitor 只负责收集上下文、生成
 * 提示词、把结果规整入库，评估本身复用现有派发通道（dispatcher）执行。
 *
 * 安全红线：本文件任何代码都不得写入被分析项目的目录（与 scanner.js / architect.js 一致）。
 */

const fsp = require('fs/promises');
const path = require('path');
const architect = require('./architect');
const { toInt, trunc } = require('./util');

// 依赖清单收集上限
const MAX_MANIFESTS = 12;
const MAX_MANIFEST_BYTES = 24 * 1024;
const MANIFEST_NAMES = [
  'package.json', 'requirements.txt', 'go.mod', 'go.sum',
  'Cargo.toml', 'Cargo.lock', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'composer.json', 'pyproject.toml', 'Pipfile', 'Gemfile', 'Dockerfile'
];

/** 是否属于「依赖清单」类文件（含 *.csproj / *.sln 等多项目工程文件） */
function isManifest(name) {
  if (MANIFEST_NAMES.includes(name)) return true;
  return /\.csproj$|\.sln$|^Dockerfile(\.|$)/i.test(name);
}

/**
 * 只读收集项目上下文：依赖清单 + Markdown 文档
 * @param {Object} project 项目行（需含 folder_path）
 * @param {Object} config  app.config（scan.exclude 已同步进内存）
 * @returns {Promise<{manifests:Array<{relPath:string,content:string}>, docs:Array<{relPath:string,content:string}>, truncated:boolean}>}
 */
async function collectContext(project, config) {
  const root = project && project.folder_path ? String(project.folder_path) : '';
  if (!root) return { manifests: [], docs: [], truncated: false };

  const scanCfg = (config && config.scan) || {};
  const exclude = new Set(String(scanCfg.exclude || '')
    .split(',').map(s => s.trim()).filter(Boolean));
  ['node_modules', '.git', '.workbuddy', 'dist', 'build', '.next', 'target', 'bin', 'obj', 'vendor', '.venv', 'venv']
    .forEach(e => exclude.add(e));

  const manifests = [];
  const seen = new Set();

  const tryRead = async (full, rel) => {
    if (manifests.length >= MAX_MANIFESTS || seen.has(rel)) return;
    let st = null;
    try { st = await fsp.stat(full); } catch (e) { st = null; }
    if (!st || !st.isFile() || st.size > MAX_MANIFEST_BYTES) return;
    try {
      let content = await fsp.readFile(full, 'utf8');
      if (content.length > 16000) content = content.slice(0, 16000) + '\n…（依赖清单过长，已截断）';
      seen.add(rel);
      manifests.push({ relPath: rel, content });
    } catch (e) { /* 读取失败跳过，不阻断 */ }
  };

  // 根目录
  let entries = [];
  try { entries = await fsp.readdir(root, { withFileTypes: true }); } catch (e) { entries = []; }
  for (const ent of entries) {
    if (ent.isFile() && isManifest(ent.name)) await tryRead(path.join(root, ent.name), ent.name);
  }
  // 一层子目录（多模块 / monorepo 仓库里的 manifest）
  for (const ent of entries) {
    if (manifests.length >= MAX_MANIFESTS) break;
    if (!ent.isDirectory() || exclude.has(ent.name) || ent.name.startsWith('.')) continue;
    let sub = [];
    try { sub = await fsp.readdir(path.join(root, ent.name), { withFileTypes: true }); } catch (e) { sub = []; }
    for (const s of sub) {
      if (manifests.length >= MAX_MANIFESTS) break;
      if (s.isFile() && isManifest(s.name)) {
        const rel = path.relative(root, path.join(root, ent.name, s.name)).split(path.sep).join('/');
        await tryRead(path.join(root, ent.name, s.name), rel);
      }
    }
  }

  // 复用架构模块的 .md 收集（README / docs 优先，最多 20 份 / 200KB，.workbuddy 等恒定排除）
  const docs = await architect.collectMarkdown(project, config);

  return { manifests: manifests.slice(0, MAX_MANIFESTS), docs: docs.files, truncated: docs.truncated };
}

/**
 * 组装项目分析提示词
 * @param {Object} project 项目行
 * @param {Object} ctxVars promptLib.buildVars 的产物（项目上下文变量）
 * @param {Object} context collectContext 的产物
 * @returns {string}
 */
function buildPrompt(project, ctxVars, context) {
  const v = ctxVars || {};
  const ctx = context || { manifests: [], docs: [] };
  const L = [];

  L.push('你是一位资深软件工程评估专家。请对下面这个项目做一次全面评估，输出结构化的项目分析报告，覆盖：当前软件（技术栈）、程序功能、安全、执行效率与相关指标。');
  L.push('');
  L.push('## 项目信息');
  L.push('- 项目名称：' + (v.project_name || project.name || '(未命名项目)'));
  L.push('- 本地路径：' + (v.folder_path || project.folder_path || '(未配置路径)'));
  L.push('- 当前分支：' + (v.branch || '(未知分支)'));
  L.push('- 最近一次提交：' + (v.last_commit || '(无提交记录)'));
  L.push('- 项目目标：' + (v.goal || '(尚未设定)'));
  L.push('- 下一步计划：' + (v.next_action || '(尚未记录)'));
  L.push('');
  L.push('## 规模指标（来自最近一次扫描）');
  L.push('- 文件数：' + (toInt(project.file_count, -1) >= 0 ? project.file_count : '未知'));
  L.push('- 代码行数：' + (toInt(project.code_lines, -1) >= 0 ? project.code_lines : '未知'));
  L.push('- 健康度：' + (toInt(project.health, -1) >= 0 ? project.health + (project.health_label ? '（' + project.health_label + '）' : '') : '未知'));
  L.push('');

  if (ctx.manifests && ctx.manifests.length) {
    L.push('## 依赖清单（判断"当前软件 / 技术栈"的主要依据，共 ' + ctx.manifests.length + ' 份）');
    for (const m of ctx.manifests) {
      L.push('### ' + m.relPath);
      L.push('```');
      L.push(m.content);
      L.push('```');
    }
    L.push('');
  }

  if (ctx.docs && ctx.docs.length) {
    L.push('## 项目文档（理解功能与设计意图，共 ' + ctx.docs.length + ' 份）');
    for (const d of ctx.docs) {
      const body = d.content.length > 20000 ? d.content.slice(0, 20000) + '\n…（文档过长，已截断）' : d.content;
      L.push('### ' + d.relPath);
      L.push('```');
      L.push(body);
      L.push('```');
    }
    L.push('');
  }

  L.push('## 输出契约（必须严格遵守）');
  L.push('只返回一个 JSON 对象，用 ```json 代码块包裹，不要输出任何其他文字。结构如下：');
  L.push('{');
  L.push('  "software": "当前软件 / 技术栈说明：语言、框架、关键依赖、构建工具、运行环境",');
  L.push('  "functionality": "程序功能梳理：已实现哪些功能、当前处于什么阶段、是否完整",');
  L.push('  "security": "安全评估：潜在风险点、敏感信息处理、依赖漏洞、权限与输入校验等",');
  L.push('  "efficiency": "执行效率评估：性能瓶颈、资源占用、算法复杂度、可优化点",');
  L.push('  "metrics": { "成熟度": 0, "安全性": 0, "性能": 0, "可维护性": 0 },');
  L.push('  "score": 0,');
  L.push('  "risks": ["风险点 1", "风险点 2"],');
  L.push('  "suggestions": ["改进建议 1", "改进建议 2"],');
  L.push('  "summary": "一句话总览（100 字以内）"');
  L.push('}');
  L.push('要求：');
  L.push('1. 所有结论必须基于上面提供的真实项目内容（依赖清单、文档、规模指标），不得编造。');
  L.push('2. software / functionality / security / efficiency 四段用中文，各 80~250 字，只讲事实与判断，不堆砌空话。');
  L.push('3. metrics 里的四项各取 0-100 整数；score 是综合评分（0-100），取四项的平均（四舍五入）。');
  L.push('4. risks / suggestions 各 0-5 条，每条一句话，可执行、可追溯。');
  L.push('5. 若缺少某类信息（如项目不是 git 仓库），在对应字段里如实说明「信息不足」，不要臆造。');
  return L.join('\n');
}

/** 解析出一个对象即返回，否则 null */
function tryParse(s) {
  try {
    const j = JSON.parse(s);
    if (j && typeof j === 'object') return j;
  } catch (e) { /* 继续降级 */ }
  return null;
}

/**
 * 从 AI 输出中解析分析结果，三级降级（与 queueEval.parseAssessment 同思路）：
 *   1. ```json 代码块
 *   2. 第一个 { 到最后一个 } 整体解析
 *   3. JSONL / 混合输出逐行解析（从后往前）
 * @param {string} text AI 输出原文
 * @returns {Object|null} 解析出的对象；失败返回 null
 */
function parseAnalysis(text) {
  const src = String(text || '');
  if (!src.trim()) return null;

  const fence = src.match(/```(?:json)?\s*\r?\n?([\s\S]*?)```/i);
  if (fence && fence[1]) {
    const hit = tryParse(fence[1].trim());
    if (hit) return hit;
  }

  const start = src.indexOf('{');
  const end = src.lastIndexOf('}');
  if (start >= 0 && end > start) {
    const hit = tryParse(src.slice(start, end + 1));
    if (hit) return hit;
  }

  const lines = src.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line || (line[0] !== '{' && line[0] !== '[')) continue;
    const hit = tryParse(line);
    if (hit) return hit;
  }
  return null;
}

/** 指标取值：按候选键依次尝试，兜底 0 */
function metricVal(metrics, keys) {
  for (const k of keys) {
    const v = metrics[k];
    if (v !== undefined && v !== null && v !== '') return toInt(v, 0);
  }
  return 0;
}

/** 把 risks / suggestions 规整成字符串数组（接受数组或逗号分隔字符串） */
function strList(x) {
  if (Array.isArray(x)) return x.map(s => String(s)).filter(s => s.trim());
  if (typeof x === 'string') return x.split(',').map(s => s.trim()).filter(Boolean);
  return [];
}

/**
 * 把 parseAnalysis 的产物规整成 analyses 表字段（非法值兜底，不抛异常）
 * @param {Object} parsed parseAnalysis 的产物（可能为 {} 或畸形对象）
 * @returns {{summary:string, software:string, functionality:string, security:string,
 *            efficiency:string, metrics:string, score:number, risks:string, suggestions:string}}
 */
function normalizeAnalysis(parsed) {
  const a = parsed && typeof parsed === 'object' ? parsed : {};
  const metrics = a.metrics && typeof a.metrics === 'object' ? a.metrics : {};
  const score = Math.max(0, Math.min(100, toInt(a.score, 0)));
  return {
    summary: trunc(String(a.summary || ''), 2000),
    software: trunc(String(a.software || ''), 8000),
    functionality: trunc(String(a.functionality || ''), 8000),
    security: trunc(String(a.security || ''), 8000),
    efficiency: trunc(String(a.efficiency || ''), 8000),
    metrics: JSON.stringify({
      成熟度: metricVal(metrics, ['成熟度', 'maturity', '成熟度评分']),
      安全性: metricVal(metrics, ['安全性', 'security', '安全']),
      性能: metricVal(metrics, ['性能', 'performance', '效率', '执行效率']),
      可维护性: metricVal(metrics, ['可维护性', 'maintainability'])
    }),
    score,
    risks: JSON.stringify(strList(a.risks).slice(0, 10)),
    suggestions: JSON.stringify(strList(a.suggestions).slice(0, 10))
  };
}

module.exports = {
  collectContext, buildPrompt, parseAnalysis, normalizeAnalysis,
  isManifest, MAX_MANIFESTS, MAX_MANIFEST_BYTES
};
