/**
 * queueEval.js —— 目标队列（Feature Queue）AI 评估
 *
 * 职责：
 *  1. buildEvalPrompt  把「项目上下文 + 全部队列项 + 用户调整反馈」组装成评估提示词，
 *                      要求 AI 只返回结构化 JSON（优先级 / 复杂度 / 依赖 / 说明 / 开发提示词）
 *  2. parseAssessment  容错解析 AI 输出（```json 块 → 首尾花括号 → JSONL 逐行），
 *                      降级思路参照 dispatcher.extractSessionId；全部失败返回 null
 *  3. matchAndApply    按 title 模糊匹配（trim + 大小写不敏感）把评估结果回写到现有队列项，
 *                      不新建、不删除；AI 提到的未知 title 忽略并记录在返回里；
 *                      同名项（规范化后重复）不自动匹配，连同原因记入 unmatched；
 *                      AI 给出非法 priority/complexity 时保留队列项原有值
 *
 * 定位：ProjectMonitor 只做编排、上下文组装与提示词生成，评估本身复用现有派发通道执行。
 */

const { nowStr, toInt, trunc } = require('./util');

const PRIORITIES = ['P0', 'P1', 'P2'];

/** title 匹配规范化：trim + 大小写不敏感 */
function normTitle(s) {
  return String(s || '').trim().toLowerCase();
}

/**
 * 组装评估提示词
 * @param {Object} project   项目行
 * @param {Object[]} items   该项目的队列项（已排除 dismissed）
 * @param {string} feedback  用户的调整反馈（可空，进入下一轮评估的上下文）
 * @param {Object} ctxVars   prompt.buildVars 产出的上下文变量（调用方复用，避免重复解析）
 * @returns {string}
 */
function buildEvalPrompt(project, items, feedback, ctxVars) {
  const v = ctxVars || {};
  const L = [];
  L.push('你是软件架构师。请评估下面这个项目「目标队列」中的各项功能，给出优先级、复杂度、相互依赖关系，并为每一项生成一份可直接复制使用的开发提示词。');
  L.push('');
  L.push('## 项目上下文');
  L.push(`- 项目名称：${v.project_name || project.name || '(未命名项目)'}`);
  L.push(`- 本地路径：${v.folder_path || project.folder_path || '(未配置路径)'}`);
  L.push(`- 当前分支：${v.branch || '(未知分支)'}`);
  L.push(`- 最近一次提交：${v.last_commit || '(无提交记录)'}`);
  L.push(`- 当前目标：${v.goal || '(尚未设定目标)'}`);
  L.push(`- 下一步计划：${v.next_action || '(尚未记录)'}`);
  L.push('');
  L.push('## 最近改动的文件');
  L.push(v.recent_files || '  （暂无扫描记录）');
  L.push('');
  L.push(`## 目标队列（共 ${items.length} 项）`);
  items.forEach((it, i) => {
    L.push(`${i + 1}. ${String(it.title || '').trim()}`);
    if (it.description) L.push(`   描述：${it.description}`);
  });
  L.push('');
  if (feedback && String(feedback).trim()) {
    L.push('## 用户的调整反馈');
    L.push(String(feedback).trim());
    L.push('评估时请把以上反馈纳入考量（据此调整优先级、依赖与实施顺序）。');
    L.push('');
  }
  L.push('## 输出契约（必须严格遵守）');
  L.push('只返回一个 JSON 对象，用 ```json 代码块包裹，不要输出任何其他文字。结构如下：');
  L.push('{');
  L.push('  "overview": "整体架构关系说明：这些功能如何组合成一个整体，建议分几个阶段实施",');
  L.push('  "items": [');
  L.push('    {');
  L.push('      "title": "必须与上面队列中的标题完全一致",');
  L.push('      "priority": "P0 | P1 | P2",');
  L.push('      "complexity": 1,');
  L.push('      "depends_on": ["依赖项的标题，没有则为空数组"],');
  L.push('      "summary": "架构关系 / 评估说明（人话，1-3 句）",');
  L.push('      "dev_prompt": "可直接复制给 AI 编码工具的开发提示词",');
  L.push('      "sort_order": 1');
  L.push('    }');
  L.push('  ]');
  L.push('}');
  L.push('要求：');
  L.push('1. priority 综合价值与紧急程度；complexity 取 1-5 的整数（1 = 很小，5 = 需要架构级设计）。');
  L.push('2. depends_on 只填确实存在阻塞关系的项，用标题引用，没有就留空数组。');
  L.push('3. sort_order 从 1 开始连续编号，按推荐实施顺序排列。');
  L.push('4. dev_prompt 必须自包含：带上必要的项目上下文、实现要求与验证要求，脱离本次对话也能直接使用。');
  L.push('5. 队列中的每一项都要给出评估，一项都不要漏。');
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
 * 从 AI 输出中解析评估结果，三级降级（参照 dispatcher.extractSessionId 的思路）：
 *   1. ```json 代码块
 *   2. 第一个 { 到最后一个 } 整体解析
 *   3. JSONL / 混合输出逐行解析（从后往前，最后一次状态最可信）
 * @param {string} text AI 输出原文
 * @returns {Object|null} 形如 { items: [...], overview } 的对象；失败返回 null
 */
function parseAssessment(text) {
  const src = String(text || '');
  if (!src.trim()) return null;

  // 1) ```json 代码块
  const fence = src.match(/```(?:json)?\s*\r?\n?([\s\S]*?)```/i);
  if (fence && fence[1]) {
    const hit = tryParse(fence[1].trim());
    if (hit) return hit;
  }

  // 2) 第一个 { 到最后一个 }
  const start = src.indexOf('{');
  const end = src.lastIndexOf('}');
  if (start >= 0 && end > start) {
    const hit = tryParse(src.slice(start, end + 1));
    if (hit) return hit;
  }

  // 3) JSONL / 混合输出：只对以 { 或 [ 开头的行尝试，从后往前
  const lines = src.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line || (line[0] !== '{' && line[0] !== '[')) continue;
    const hit = tryParse(line);
    if (hit) return hit;
  }

  return null;
}

/**
 * 把评估结果按 title 匹配回写到现有队列项（不新建、不删除）
 * @param {Object[]} items      现有队列项（同项目）
 * @param {Object} assessment   parseAssessment 的产物（或前端手工编辑过的同构对象）
 * @returns {{applied: Array<{id:string, patch:Object}>, unmatched: string[], overview: string}}
 */
function matchAndApply(items, assessment) {
  const raw = Array.isArray(assessment) ? assessment : (assessment && assessment.items);
  const out = { applied: [], unmatched: [], overview: String((assessment && assessment.overview) || '') };
  if (!Array.isArray(raw)) return out;

  // 同名项（规范化后重复）不自动匹配：无法确定评估结果该给谁，交给用户人工处理
  const byNorm = new Map();
  const dupes = new Set();
  for (const it of items) {
    const k = normTitle(it.title);
    if (dupes.has(k)) continue;
    if (byNorm.has(k)) { dupes.add(k); byNorm.delete(k); } else byNorm.set(k, it);
  }

  raw.forEach((a, idx) => {
    if (!a || typeof a !== 'object') return;
    const nk = normTitle(a.title);
    const hit = byNorm.get(nk);
    if (!hit) {
      out.unmatched.push(String((a && a.title) || '(无标题)') + (dupes.has(nk) ? '（存在同名队列项，未自动匹配）' : ''));
      return;
    }

    // depends_on 存的是队列项 id：AI 给的是标题，这里按标题解析回 id；未知标题丢弃
    const depTitles = Array.isArray(a.depends_on) ? a.depends_on : String(a.depends_on || '').split(',');
    const depIds = [];
    for (const d of depTitles) {
      const dep = byNorm.get(normTitle(d));
      if (dep && dep.id !== hit.id && !depIds.includes(dep.id)) depIds.push(dep.id);
    }

    const pri = String(a.priority || '').trim().toUpperCase();
    const cx = toInt(a.complexity, 0);
    const patch = {
      status: 'evaluated',
      // AI 给出非法值时保留队列项原有值，而不是静默清空（便于用户发现评估异常）
      priority: PRIORITIES.includes(pri) ? pri : String(hit.priority || ''),
      complexity: cx >= 1 && cx <= 5 ? cx : toInt(hit.complexity, 0),
      depends_on: depIds.join(','),
      ai_summary: trunc(String(a.summary || ''), 2000),
      dev_prompt: trunc(String(a.dev_prompt || ''), 8000),
      sort_order: toInt(a.sort_order, idx + 1),
      assessed_at: nowStr()
    };
    out.applied.push({ id: hit.id, patch });
  });
  return out;
}

module.exports = { buildEvalPrompt, parseAssessment, matchAndApply, PRIORITIES };
