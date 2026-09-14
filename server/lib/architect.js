/**
 * architect.js —— 项目架构梳理（Markdown 分析 + Mermaid 提取）
 *
 * 流程：
 *   1. collectMarkdown   遍历项目目录收集 .md 文档（复用 scan_exclude / scan_max_depth 设置）
 *   2. buildPrompt       组装分析提示词（要求 AI 输出架构说明 + ```mermaid 代码块）
 *   3. extractMermaid    从 AI 输出中解析 mermaid 围栏代码块
 *
 * 安全红线：本文件任何代码都不得写入被分析项目的目录（与 scanner.js 一致）。
 */

const fsp = require('fs/promises');
const path = require('path');
const { toInt, trunc } = require('./util');

// 收集上限：文档数量 / 总体积 / 单文件体积
const MAX_FILES = 20;
const MAX_TOTAL_BYTES = 200 * 1024;
const MAX_FILE_BYTES = 64 * 1024;

/**
 * 遍历项目目录收集 .md 文件
 * @param {Object} project 项目行（需含 folder_path）
 * @param {Object} config  app.config（scan.exclude / scan.maxDepth 已同步进内存）
 * @returns {Promise<{files:Array<{relPath:string, content:string}>, truncated:boolean}>}
 */
async function collectMarkdown(project, config) {
  const root = project && project.folder_path ? String(project.folder_path) : '';
  if (!root) return { files: [], truncated: false };

  const scanCfg = (config && config.scan) || {};
  const exclude = new Set(String(scanCfg.exclude || '')
    .split(',').map(s => s.trim()).filter(Boolean));
  // .workbuddy 是 AI 编码助手的工作记忆目录，属于过程产物而非项目文档，恒定排除
  exclude.add('.workbuddy');
  exclude.add('.git');
  const maxDepth = toInt(scanCfg.maxDepth, 8);

  const found = []; // { relPath, full, size }
  const queue = [{ p: root, d: 0 }];
  while (queue.length) {
    const { p, d } = queue.shift();
    if (d > maxDepth) continue;
    let entries;
    try { entries = await fsp.readdir(p, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      const name = ent.name;
      if (d === 0 && exclude.has(name)) continue;
      const full = path.join(p, name);
      if (ent.isDirectory()) {
        if (exclude.has(name)) continue;
        if (name.startsWith('.') && exclude.has(name)) continue;
        queue.push({ p: full, d: d + 1 });
      } else if (ent.isFile() && /\.md$/i.test(name)) {
        let st = null;
        try { st = await fsp.stat(full); } catch (e) { st = null; }
        if (st) found.push({ relPath: path.relative(root, full).split(path.sep).join('/'), full, size: st.size });
      }
    }
  }

  // README / docs 目录优先，其次按路径字典序，保证多次收集顺序稳定
  const score = (rel) => {
    const r = rel.toLowerCase();
    if (/^readme[^/]*\.md$/.test(r)) return 0;
    if (r.startsWith('docs/')) return 1;
    return 2;
  };
  found.sort((a, b) => (score(a.relPath) - score(b.relPath)) || a.relPath.localeCompare(b.relPath));

  const files = [];
  let total = 0;
  let truncated = false;
  for (const f of found) {
    if (files.length >= MAX_FILES || total >= MAX_TOTAL_BYTES) { truncated = true; break; }
    if (f.size > MAX_FILE_BYTES) { truncated = true; continue; }
    let content = '';
    try { content = await fsp.readFile(f.full, 'utf8'); } catch (e) { continue; }
    total += content.length;
    files.push({ relPath: f.relPath, content });
  }
  if (total >= MAX_TOTAL_BYTES) truncated = true;
  return { files, truncated };
}

/**
 * 组装架构分析提示词
 * @param {Object} project 项目行
 * @param {Array<{relPath:string, content:string}>} files collectMarkdown 的结果
 * @param {Object} settings 设置（用于提示 AI 通道信息，可选）
 * @returns {string}
 */
function buildPrompt(project, files, settings) {
  const name = project && project.name ? project.name : '未命名项目';
  const goal = project && project.goal ? project.goal : '（未记录）';

  const sections = files.map(f => {
    const body = f.content.length > 30000 ? f.content.slice(0, 30000) + '\n\n……（内容过长，已截断）' : f.content;
    return `### 文档：${f.relPath}\n\n\`\`\`markdown\n${body}\n\`\`\``;
  }).join('\n\n');

  return `你是一位资深软件架构师。请通读下面从项目「${name}」中收集到的 Markdown 文档，梳理该系统的整体架构与功能组成。

## 项目背景
- 项目名称：${name}
- 项目目标：${goal}

## 收集到的文档（共 ${files.length} 份）

${sections}

## 输出要求（必须严格遵守）

1. 先输出「## 架构说明」章节：用 300~600 字分模块说明系统由哪些部分组成、各自承担什么职责、彼此之间如何协作。
2. 然后输出一个 \`\`\`mermaid 围栏代码块，绘制系统架构图：
   - 图类型用 \`flowchart TD\` 或 \`graph TD\`；
   - 节点代表模块 / 子系统 / 关键功能，边代表依赖、调用或数据流向；
   - 有明确分层的系统用 subgraph 表达层级；
   - 节点文案用简短中文，不要带特殊符号（引号、括号、斜杠等 Mermaid 易歧义字符）；
   - 语法必须能被 Mermaid 10 正常渲染。
3. 除上述两节外不要输出其他内容。不要复述文档原文，不要给修改建议。`;
}

/**
 * 从 AI 输出中解析 mermaid 代码块与架构说明
 * @param {string} output AI 原始输出
 * @returns {{summary:string, mermaid:string, raw:string}}
 */
function extractMermaid(output) {
  const raw = String(output || '');
  let mermaid = '';
  const re = /```mermaid\s*\n([\s\S]*?)```/i;
  const m = raw.match(re);
  if (m) mermaid = m[1].trim();

  // 架构说明：取「## 架构说明」到下一个「## 」标题之间的内容
  let summary = '';
  const s = raw.match(/##\s*架构说明\s*\n([\s\S]*?)(?=\n##\s|\n```mermaid|$)/);
  if (s) summary = s[1].replace(/```/g, '').trim();
  if (!summary) {
    // 回退：去掉 mermaid 块后的剩余文字
    summary = raw.replace(re, '').replace(/^#+[^\n]*\n?/gm, '').trim();
  }
  return { summary: trunc(summary, 8000), mermaid: trunc(mermaid, 20000), raw: trunc(raw, 64 * 1024) };
}

module.exports = { collectMarkdown, buildPrompt, extractMermaid, MAX_FILES, MAX_TOTAL_BYTES };
