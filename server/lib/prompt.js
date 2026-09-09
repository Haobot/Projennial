/**
 * prompt.js —— 提示词模板引擎
 *
 * 三套默认模板：continue（续作）/ implement（实现）/ review（巡检）
 * 占位符：{project_name} {folder_path} {branch} {last_commit} {next_action}
 *        {goal} {task_title} {task_goal} {acceptance} {recent_files} {today}
 */

const { fmtDate, trunc, safeJson, relTime } = require('./util');

const DEFAULTS = {
  continue: `你正在接手一个进行中的项目，请先充分理解现状，再继续推进下一步工作。

## 项目信息
- 项目名称：{project_name}
- 本地路径：{folder_path}
- 当前分支：{branch}
- 最近一次提交：{last_commit}

## 当前目标
{goal}

## 上一步记录的"下一步计划"
{next_action}

## 本次任务
任务标题：{task_title}
任务目标：{task_goal}

## 验收标准
{acceptance}

## 最近改动的文件
{recent_files}

## 工作要求
1. 先读取并理解项目结构、相关文件与最近改动，不要凭空假设。
2. 严格按照"上一步记录的下一步计划"与本次任务目标继续，不要偏离方向。
3. 改动保持最小必要范围，不重构无关代码，不改动与本任务无关的文件。
4. 完成后逐条对照验收标准自检，并在结尾用清单说明每一条的达成情况。
5. 如果遇到阻塞或信息不足，明确说明缺什么，不要猜测或编造内容。
6. 最后更新"下一步计划"，用一句话说明接下来应该做什么。

今天的日期：{today}`,

  implement: `请从零实现下面这个需求，要求可直接运行、可通过验收。

## 项目信息
- 项目名称：{project_name}
- 本地路径：{folder_path}
- 当前分支：{branch}

## 项目目标
{goal}

## 需求
任务标题：{task_title}
需求描述：{task_goal}

## 验收标准
{acceptance}

## 工作要求
1. 先勘察项目现状（目录结构、技术栈、既有约定），遵循项目已有风格。
2. 设计实现方案，说明涉及哪些文件、为什么这么设计。
3. 完整实现代码，不要留 TODO、不要写占位实现。
4. 自行验证（能跑就跑，能测就测），把验证过程与结果贴出来。
5. 逐条对照验收标准说明达成情况；未达成的说明原因。
6. 结尾给出"下一步计划"一句话。

今天的日期：{today}`,

  review: `请对下面这个项目做一次全面巡检，重点发现问题而不是修改代码。

## 项目信息
- 项目名称：{project_name}
- 本地路径：{folder_path}
- 当前分支：{branch}
- 最近一次提交：{last_commit}

## 项目目标
{goal}
## 当前下一步计划
{next_action}

## 最近改动的文件
{recent_files}

## 巡检要求
1. 通读项目结构与关键代码，梳理当前进展到了哪一步。
2. 找出问题：明显的 bug、潜在风险、未完成的实现、遗留的 TODO、不一致的命名或约定。
3. 评估"下一步计划"是否仍然合理，不合理请给出更合适的建议。
4. 输出结构：
   - 当前进展（客观描述，不夸大）
   - 发现的问题（按严重程度排序，标注所在文件）
   - 建议的下一步（给出 1-3 条可执行的具体动作）
5. 只报告，不修改任何代码。所有结论必须能追溯到具体文件与行，不要臆测。

今天的日期：{today}`
};

const STYLE_LABELS = {
  continue: '续作型',
  implement: '实现型',
  review: '巡检型'
};

/**
 * 组装上下文变量
 * @param {Object} project
 * @param {Object} task
 */
function buildVars(project, task) {
  let recent = [];
  try { recent = safeJson(project.last_modified_files, []) || []; } catch (e) { recent = []; }
  const recentText = recent.length
    ? recent.map(f => `  - ${f.path}（${f.mtime}）`).join('\n')
    : '  （暂无扫描记录）';

  return {
    project_name: project.name || '(未命名项目)',
    folder_path: project.folder_path || '(未配置路径)',
    branch: project.branch || '(未知分支)',
    last_commit: project.last_commit_at
      ? `${project.last_commit_msg || '(无信息)'} — ${project.last_commit_at}（${relTime(project.last_commit_at)}）`
      : '(无提交记录)',
    next_action: project.next_action || '(尚未记录下一步计划)',
    goal: project.goal || '(尚未设定目标)',
    task_title: (task && task.title) || '(未命名任务)',
    task_goal: (task && task.goal) || (task && task.title) || '(无描述)',
    acceptance: (task && task.acceptance) || '(未设定验收标准，请自行定义合理标准并说明)',
    recent_files: recentText,
    today: fmtDate(new Date())
  };
}

/**
 * 渲染模板
 * @param {string} tpl
 * @param {Object} vars
 */
function render(tpl, vars) {
  let out = String(tpl || '');
  for (const k of Object.keys(vars)) {
    out = out.split('{' + k + '}').join(vars[k] === undefined || vars[k] === null ? '' : vars[k]);
  }
  // 清理未替换的占位符提示
  out = out.replace(/\{[a-z_]+\}/g, '(未提供)');
  return out;
}

/**
 * 生成提示词
 * @param {Object} task
 * @param {Object} project
 * @param {string} style  continue|implement|review
 * @param {Object} templates 自定义模板（来自 settings）
 * @returns {{style,label,prompt,vars}}
 */
function buildPrompt(task, project, style = 'continue', templates = {}) {
  const key = ['continue', 'implement', 'review'].includes(style) ? style : 'continue';
  const tpl = (templates && templates['prompt_' + key]) || DEFAULTS[key];
  const vars = buildVars(project || {}, task || {});
  return {
    style: key,
    label: STYLE_LABELS[key],
    prompt: render(tpl, vars),
    vars
  };
}

module.exports = { DEFAULTS, STYLE_LABELS, buildPrompt, buildVars, render };
