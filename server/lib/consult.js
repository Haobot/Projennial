/**
 * consult.js —— 项目状态咨询问答（纯函数，只读聚合项目数据）
 *
 * 目标：用户用自然语言询问项目状态，系统依据本地已落盘的项目数据
 * （项目档案、扫描快照、任务、提交、项目分析、目标队列）给出关于
 * 进展 / 阻力点 / 里程碑 / 潜在风险 的回答，不调用外部模型、不写任何数据。
 *
 * 设计约定：
 *   1. 不编造：没有任何数据时明确说明“暂无数据”，不虚构风险或里程碑；
 *   2. 可追溯：答案附「数据依据」来源清单（时间与条数）；
 *   3. 只读：本模块只接收数据数组与问题，不读写 Store、不发 HTTP；
 *   4. 双语：根据 opts.lang 生成中文 / 英文回答（项目内容原文不翻译）。
 */
'use strict';

const { toInt, fmtDate, fmtDateTime, parseDate, trunc, safeJson } = require('./util');

const MAX_QUESTION = 500;
const TOPICS = ['progress', 'blockers', 'milestones', 'risks'];
const TOPIC_LABELS = {
  zh: { progress: '进展', blockers: '阻力点', milestones: '里程碑', risks: '潜在风险' },
  en: { progress: 'Progress', blockers: 'Blockers', milestones: 'Milestones', risks: 'Potential risks' }
};
const LEVEL_RANK = { high: 0, mid: 1, low: 2, info: 3 };

/** 中文关键词：按主题归类；一个问句可同时命中多个主题 */
const ZH_KEYWORDS = {
  progress: ['进展', '进度', '近况', '做到哪', '到哪', '做了什么', '完成了什么', '推进', '变化'],
  blockers: ['阻力', '阻碍', '阻塞', '卡点', '卡住', '卡在', '困难', '拖延', '停滞', '问题'],
  milestones: ['里程碑', '节点', '计划', '目标', '下一步', '到期', '截止', '交付', '排期'],
  risks: ['风险', '隐患', '危险', '担心', '担忧', '警惕', '健康', '问题']
};
const EN_PATTERNS = {
  progress: /\b(progress|status|update|recent|recently|where\s+are\s+we|how\s+far)\b/i,
  blockers: /\b(blockers?|blocked|obstacles?|stuck|impediments?|bottlenecks?|difficult(y|ies)|issues?)\b/i,
  milestones: /\b(milestones?|roadmap|next\s+steps?|deadlines?|due|schedule|goals?)\b/i,
  risks: /\b(risks?|risky|dangers?|threats?|concerns?|health|warnings?)\b/i
};

function normalizeText(s) { return String(s === undefined || s === null ? '' : s).trim(); }
function normName(s) { return normalizeText(s).toLowerCase().replace(/\s+/g, ' '); }
function dateOnly(v) { return normalizeText(v).slice(0, 10); }

function diffDays(a, b) {
  const da = parseDate(a); const db = parseDate(b);
  if (!da || !db) return null;
  const at = Date.UTC(da.getFullYear(), da.getMonth(), da.getDate());
  const bt = Date.UTC(db.getFullYear(), db.getMonth(), db.getDate());
  return Math.round((at - bt) / 86400000);
}

function agoLabel(days, t) {
  if (days === null || days === undefined) return '';
  if (days <= 0) return t('今天', 'today');
  return t(days + ' 天前', days === 1 ? '1 day ago' : days + ' days ago');
}

function dueLabel(days, t) {
  if (days === null || days === undefined) return '';
  if (days < 0) return t('已逾期 ' + (-days) + ' 天', Math.abs(days) === 1 ? '1 day overdue' : Math.abs(days) + ' days overdue');
  if (days === 0) return t('今天到期', 'due today');
  return t('还剩 ' + days + ' 天', days === 1 ? 'due in 1 day' : 'due in ' + days + ' days');
}

/**
 * 识别问题关注的主题。未命中任何主题（如“整体评估一下”）→ 四个主题全部关注，
 * 并标记 overview=true。返回值顺序固定为 TOPICS 顺序，便于前端稳定展示。
 */
function classifyQuestion(question) {
  const q = normalizeText(question);
  const hit = new Set();
  TOPICS.forEach((k) => {
    if ((ZH_KEYWORDS[k] || []).some((w) => q.includes(w))) hit.add(k);
    if (EN_PATTERNS[k] && EN_PATTERNS[k].test(q)) hit.add(k);
  });
  if (!hit.size) return { focus: TOPICS.slice(), overview: true };
  return { focus: TOPICS.filter((k) => hit.has(k)), overview: false };
}

function projectAliases(project) {
  const full = normalizeText(project && project.name);
  const out = [];
  if (full) out.push(full);
  // 形如 “Projennial · 年轮控制台本体” / “示例-模块” 的名称：各分段也可作为指代
  String(full).split(/[·|/()（）\-—]/).forEach((part) => {
    const p = part.trim();
    if (p.length >= 3 && out.indexOf(p) < 0) out.push(p);
  });
  return out.map((x) => normName(x)).filter(Boolean);
}

/**
 * 解析问题指向的项目：
 *   1. 问题里点名的项目（名称或分隔后的有效片段，取最长命中）；
 *   2. 请求显式传入的 project_id（无效 → 404，不静默换项目）；
 *   3. 热点项目 hotProjectId（最近一次激活的项目）；
 *   4. 项目列表第 1 个。
 */
function resolveProject(projects, opts) {
  const list = Array.isArray(projects) ? projects : [];
  const o = opts || {};
  if (!list.length) return { project: null, matchedBy: 'none' };
  const q = normName(o.question || '');
  let mention = null; let mentionLen = 0;
  for (const p of list) {
    for (const alias of projectAliases(p)) {
      if (!alias || alias.length < 2) continue;
      if (q.includes(alias) && alias.length > mentionLen) { mention = p; mentionLen = alias.length; }
    }
  }
  if (mention) return { project: mention, matchedBy: 'mention' };
  const byId = (id) => list.find((p) => String(p.id) === String(id));
  if (o.projectId) {
    const hit = byId(o.projectId);
    if (hit) return { project: hit, matchedBy: 'requested' };
    return { project: null, matchedBy: 'requested', error: '项目不存在', code: 404 };
  }
  if (o.hotProjectId) {
    const hit = byId(o.hotProjectId);
    if (hit) return { project: hit, matchedBy: 'hot' };
  }
  return { project: list[0], matchedBy: 'first' };
}

function parseStringArray(v) {
  let arr = v;
  if (typeof v === 'string') arr = safeJson(v, []);
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const x of arr) {
    const s = normalizeText(typeof x === 'string' ? x : (x && (x.text || x.title || x.name)) || '');
    if (s && out.indexOf(s) < 0) out.push(s);
  }
  return out;
}

function isOverdueTask(task, today) {
  if (!task || !task.due || ['done', 'archived'].includes(String(task.status || ''))) return false;
  const days = diffDays(task.due, today);
  return days !== null && days < 0;
}
function isFailedDispatch(task) {
  return /^\[[^\]]*\]\s*失败/.test(String((task && task.last_result) || ''));
}

/** 纯函数主入口：data 为各表行数组；opts = { question, projectId, hotProjectId, lang, now } */
function ask(data, opts) {
  const o = opts || {};
  const L = o.lang === 'en' ? 'en' : 'zh';
  const t = (zh, en) => (L === 'en' ? en : zh);
  const question = normalizeText(o.question);
  if (!question) return { ok: false, error: t('请输入咨询问题', 'Please enter a question'), code: 400 };
  if (question.length > MAX_QUESTION) {
    return { ok: false, error: t('咨询问题不能超过 ' + MAX_QUESTION + ' 个字符', 'Question cannot exceed ' + MAX_QUESTION + ' characters'), code: 400 };
  }
  const d = data || {};
  const projects = Array.isArray(d.projects) ? d.projects : [];
  if (!projects.length) {
    return { ok: false, error: t('还没有可咨询的项目，请先在「项目」页创建项目', 'No projects available yet. Create a project first.'), code: 400 };
  }
  const resolved = resolveProject(projects, { question, projectId: o.projectId, hotProjectId: o.hotProjectId });
  if (!resolved.project) {
    const msg = resolved.error === '项目不存在' ? t('项目不存在', 'Project does not exist') : (resolved.error || t('无法确定项目', 'Could not determine the project'));
    return { ok: false, error: msg, code: resolved.code || 404 };
  }
  const p = resolved.project;
  const pid = String(p.id || '');
  const nowDate = o.now instanceof Date && !isNaN(o.now.getTime()) ? o.now : new Date();
  const today = fmtDate(nowDate);
  const nowMs = nowDate.getTime();
  const nowStrVal = fmtDateTime(nowDate);

  // ---------- 取数与归一化（全部只读） ----------
  const tasks = (d.tasks || []).filter((x) => String(x.project_id || '') === pid);
  const openTasks = tasks.filter((x) => !['done', 'archived'].includes(String(x.status || 'todo')));
  const doneTasks = tasks.filter((x) => ['done', 'archived'].includes(String(x.status || '')));
  const todoTasks = openTasks.filter((x) => String(x.status || 'todo') === 'todo');
  const doingTasks = openTasks.filter((x) => String(x.status || '') === 'doing');
  const blockedTasks = openTasks.filter((x) => String(x.status || '') === 'blocked');
  const blockedIds = new Set(blockedTasks.map((x) => String(x.id)));
  const overdueAll = openTasks.filter((x) => isOverdueTask(x, today));
  // 逾期列表排除已阻塞任务（避免同一任务在阻力点里重复出现）
  const overdueTasks = overdueAll.filter((x) => !blockedIds.has(String(x.id)));
  const overdueIds = new Set(overdueTasks.map((x) => String(x.id)));
  const failedTasks = openTasks.filter((x) => !blockedIds.has(String(x.id)) && !overdueIds.has(String(x.id)) && isFailedDispatch(x));
  const commits = (d.commits || []).filter((x) => String(x.project_id || '') === pid)
    .slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const scans = (d.scans || []).filter((x) => String(x.project_id || '') === pid)
    .slice().sort((a, b) => String(a.scanned_at || '').localeCompare(String(b.scanned_at || '')));
  const latestScan = scans.length ? scans[scans.length - 1] : null;
  const hasScan = !!(normalizeText(p.last_scan_at) || latestScan);
  const lastScanAt = normalizeText(p.last_scan_at) || (latestScan && latestScan.scanned_at) || '';
  const scansCount = scans.length;
  const analyses = (d.analyses || []).filter((x) => String(x.project_id || '') === pid)
    .slice().sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  const latestAnalysis = analyses.length ? analyses[0] : (d.analyses || []).find((x) => String(x.project_id || '') === pid) || null;
  const analysis = latestAnalysis && String(latestAnalysis.status || '') === 'done' ? latestAnalysis : null;
  const queue = (d.featureQueue || []).filter((x) => String(x.project_id || '') === pid);

  const health = toInt(p.health, 0);
  const healthLabelByScore = health >= 80 ? t('健康', 'Healthy') : health >= 60 ? t('一般', 'Fair') : health >= 40 ? t('需关注', 'Needs attention') : t('停滞', 'Stalled');
  const healthLabelRaw = normalizeText(p.health_label);
  const healthLabelMap = L === 'en'
    ? { '健康': 'Healthy', '一般': 'Fair', '需关注': 'Needs attention', '停滞': 'Stalled' }
    : { 'Healthy': '健康', 'Fair': '一般', 'Needs attention': '需关注', 'Stalled': '停滞' };
  const healthLabel = healthLabelRaw ? (healthLabelMap[healthLabelRaw] || healthLabelRaw) : healthLabelByScore;
  const statusRaw = String(p.status || 'active');
  const statusLabel = statusRaw === 'paused' ? t('已暂停', 'Paused') : statusRaw === 'archived' ? t('已归档', 'Archived') : statusRaw === 'active' ? t('进行中', 'Active') : statusRaw;
  const priority = normalizeText(p.priority) || 'P1';
  const pathValid = (p.path_valid === undefined || p.path_valid === null || p.path_valid === '')
    ? null : (p.path_valid === true || String(p.path_valid) === '1' || toInt(p.path_valid, 0) === 1);
  const isGit = toInt(p.is_git, 0) === 1;
  const gitKnown = hasScan || (p.is_git !== undefined && p.is_git !== null && p.is_git !== '');
  const branch = normalizeText(p.branch);
  const dirty = toInt(p.dirty_count, 0);
  const ahead = toInt(p.ahead, 0);
  const behind = toInt(p.behind, 0);
  const lastCommitAt = normalizeText(p.last_commit_at) || (commits[0] && commits[0].date) || '';
  const daysSinceCommit = lastCommitAt ? diffDays(today, lastCommitAt) : null;
  const daysSinceScan = lastScanAt ? diffDays(today, lastScanAt) : null;
  const commits7 = commits.filter((c) => {
    const dt = parseDate(c.date); if (!dt) return false;
    const delta = nowMs - dt.getTime();
    return delta >= 0 && delta <= 7 * 86400000;
  }).length;
  const goal = normalizeText(p.goal);
  const nextAction = normalizeText(p.next_action);
  const autoSummary = normalizeText(p.auto_summary);
  const fileCount = toInt(p.file_count, 0);
  const codeLines = toInt(p.code_lines, 0);
  const queueCounts = {};
  queue.forEach((q) => { const k = String(q.status || 'draft'); queueCounts[k] = (queueCounts[k] || 0) + 1; });

  // ---------- 1. 进展 ----------
  const progressHeadParts = [];
  if (hasScan) progressHeadParts.push(t('健康度 ' + health + '（' + healthLabel + '）', 'Health ' + health + ' (' + healthLabel + ')'));
  else progressHeadParts.push(t('尚未扫描', 'Not scanned yet'));
  if (tasks.length) progressHeadParts.push(t('任务完成 ' + doneTasks.length + '/' + tasks.length, 'Tasks ' + doneTasks.length + '/' + tasks.length + ' done'));
  if (hasScan || commits.length || gitKnown) {
    progressHeadParts.push(lastCommitAt
      ? t('最近提交于 ' + agoLabel(daysSinceCommit, t), 'Last commit ' + agoLabel(daysSinceCommit, t))
      : t('暂无提交记录', 'No commits yet'));
  }
  const progressHeadline = progressHeadParts.join(' · ');
  const progressPoints = [];
  progressPoints.push({
    level: 'info',
    text: t('项目状态：' + statusLabel + ' · 优先级 ' + priority, 'Status: ' + statusLabel + ' · Priority ' + priority)
  });
  if (tasks.length) {
    progressPoints.push({
      level: 'info',
      text: t(
        '任务：共 ' + tasks.length + ' 项，已完成 ' + doneTasks.length + ' 项，进行中 ' + doingTasks.length + ' 项，待办 ' + todoTasks.length + ' 项，阻塞 ' + blockedTasks.length + ' 项' + (overdueAll.length ? '，逾期 ' + overdueAll.length + ' 项' : ''),
        'Tasks: ' + tasks.length + ' total, ' + doneTasks.length + ' done, ' + doingTasks.length + ' in progress, ' + todoTasks.length + ' to-do, ' + blockedTasks.length + ' blocked' + (overdueAll.length ? ', ' + overdueAll.length + ' overdue' : '')
      )
    });
  }
  if (gitKnown) {
    if (isGit) {
      const bits = [];
      if (branch) bits.push(t('分支 ' + branch, 'branch ' + branch));
      if (lastCommitAt) bits.push(t('最近提交「' + trunc(normalizeText(p.last_commit_msg) || (commits[0] && commits[0].message) || '无提交信息', 60) + '」（' + (agoLabel(daysSinceCommit, t) || '时间未知') + '）', 'latest commit “' + trunc(normalizeText(p.last_commit_msg) || (commits[0] && commits[0].message) || 'no message', 60) + '” (' + (agoLabel(daysSinceCommit, t) || 'unknown time') + ')'));
      bits.push(t('近 7 天 ' + commits7 + ' 次提交', commits7 + ' commit' + (commits7 === 1 ? '' : 's') + ' in the last 7 days'));
      if (hasScan) bits.push(t('工作区 ' + dirty + ' 个未提交文件', dirty + ' uncommitted file' + (dirty === 1 ? '' : 's')));
      if (hasScan && (ahead > 0 || behind > 0)) bits.push(t('领先远端 ' + ahead + ' / 落后远端 ' + behind, 'ahead ' + ahead + ' / behind ' + behind));
      progressPoints.push({ level: 'info', text: t('代码与提交：', 'Code & commits: ') + bits.join(t('；', '; ')) });
    } else {
      progressPoints.push({ level: 'info', text: t('代码与提交：不是 git 仓库，无法自动追踪提交', 'Code & commits: not a git repository; commit history is not tracked') });
    }
  }
  if (autoSummary) progressPoints.push({ level: 'info', text: t('最近扫描结论：' + trunc(autoSummary, 220), 'Latest scan summary: ' + trunc(autoSummary, 220)) });
  else if (hasScan) progressPoints.push({ level: 'info', text: t('最近扫描于 ' + (lastScanAt || '未知时间'), 'Last scanned ' + (lastScanAt || 'unknown time')) });
  else progressPoints.push({ level: 'low', text: t('尚未完成首次扫描，建议先扫描项目以刷新进展数据', 'Not scanned yet; run a scan to refresh progress data') });
  if (hasScan && (fileCount || codeLines)) {
    progressPoints.push({ level: 'info', text: t('规模：' + fileCount + ' 个文件、约 ' + codeLines + ' 行代码', 'Scale: ' + fileCount + ' files, about ' + codeLines + ' lines of code') });
  }
  if (queue.length) {
    const qparts = [];
    const qlabels = { draft: t('待评估', 'draft'), evaluated: t('已评估', 'evaluated'), confirmed: t('已确认', 'confirmed'), doing: t('已转任务', 'converted'), dismissed: t('已放弃', 'dismissed') };
    ['draft', 'evaluated', 'confirmed', 'doing', 'dismissed'].forEach((k) => { if (queueCounts[k]) qparts.push(qlabels[k] + ' ' + queueCounts[k]); });
    progressPoints.push({ level: 'info', text: t('目标队列：共 ' + queue.length + ' 项（' + qparts.join('、') + '）', 'Feature queue: ' + queue.length + ' total (' + qparts.join(', ') + ')') });
  }
  const progressEmpty = !hasScan && !tasks.length && !commits.length && !queue.length;
  const progressSection = {
    key: 'progress', title: TOPIC_LABELS[L].progress,
    headline: progressHeadline, focus: false, empty: progressEmpty, points: progressPoints
  };

  // ---------- 2. 阻力点 ----------
  const blockerPoints = [];
  const blockerParts = [];
  let blockerCount = 0;
  if (blockedTasks.length) {
    blockerCount += blockedTasks.length;
    blockerParts.push(t(blockedTasks.length + ' 个阻塞任务', blockedTasks.length + ' blocked task' + (blockedTasks.length === 1 ? '' : 's')));
    blockedTasks.slice(0, 4).forEach((tk) => {
      blockerPoints.push({ level: 'high', text: t('阻塞任务：' + trunc(tk.title || '未命名任务', 60) + '（' + (tk.priority || 'P1') + (tk.due ? '，截止 ' + tk.due : '') + '）', 'Blocked task: ' + trunc(tk.title || 'Untitled task', 60) + ' (' + (tk.priority || 'P1') + (tk.due ? ', due ' + tk.due : '') + ')') });
    });
    if (blockedTasks.length > 4) blockerPoints.push({ level: 'high', text: t('另有 ' + (blockedTasks.length - 4) + ' 个阻塞任务', (blockedTasks.length - 4) + ' more blocked task' + (blockedTasks.length - 4 === 1 ? '' : 's')) });
  }
  if (overdueTasks.length) {
    blockerCount += overdueTasks.length;
    blockerParts.push(t(overdueTasks.length + ' 个逾期任务', overdueTasks.length + ' overdue task' + (overdueTasks.length === 1 ? '' : 's')));
    overdueTasks.slice(0, 4).forEach((tk) => {
      const days = diffDays(tk.due, today);
      blockerPoints.push({ level: (tk.priority === 'P0' || tk.priority === 'P1') ? 'high' : 'mid', text: t('逾期任务：' + trunc(tk.title || '未命名任务', 60) + '（截止 ' + tk.due + '，' + dueLabel(days, t) + '，' + (tk.priority || 'P1') + '）', 'Overdue task: ' + trunc(tk.title || 'Untitled task', 60) + ' (due ' + tk.due + ', ' + dueLabel(days, t) + ', ' + (tk.priority || 'P1') + ')') });
    });
    if (overdueTasks.length > 4) blockerPoints.push({ level: 'mid', text: t('另有 ' + (overdueTasks.length - 4) + ' 个逾期任务', (overdueTasks.length - 4) + ' more overdue task' + (overdueTasks.length - 4 === 1 ? '' : 's')) });
  }
  if (failedTasks.length) {
    blockerCount += failedTasks.length;
    blockerParts.push(t(failedTasks.length + ' 个派发失败任务', failedTasks.length + ' task' + (failedTasks.length === 1 ? '' : 's') + ' with failed dispatch'));
    failedTasks.slice(0, 3).forEach((tk) => {
      blockerPoints.push({ level: (tk.priority === 'P0' || tk.priority === 'P1') ? 'high' : 'mid', text: t('上次派发失败：' + trunc(tk.title || '未命名任务', 60) + '（' + (tk.priority || 'P1') + '）', 'Last dispatch failed: ' + trunc(tk.title || 'Untitled task', 60) + ' (' + (tk.priority || 'P1') + ')') });
    });
    if (failedTasks.length > 3) blockerPoints.push({ level: 'mid', text: t('另有 ' + (failedTasks.length - 3) + ' 个派发失败任务', (failedTasks.length - 3) + ' more task' + (failedTasks.length - 3 === 1 ? '' : 's') + ' with failed dispatch') });
  }
  if (pathValid === false) {
    blockerCount += 1; blockerParts.push(t('项目路径无效', 'invalid project path'));
    blockerPoints.push({ level: 'high', text: t('项目路径无效或无法访问，扫描与进展追踪无法进行', 'Project path is invalid or inaccessible; scanning and progress tracking are blocked') });
  }
  if (gitKnown && isGit && hasScan && dirty > 0) {
    blockerCount += 1; blockerParts.push(t('工作区有未提交文件', 'uncommitted files'));
    blockerPoints.push({ level: dirty > 20 ? 'mid' : 'low', text: t('工作区有 ' + dirty + ' 个未提交文件', dirty + ' uncommitted file' + (dirty === 1 ? '' : 's') + ' in the workspace') });
  }
  if (gitKnown && isGit && hasScan && behind > 0) {
    blockerCount += 1; blockerParts.push(t('落后远端', 'behind remote'));
    blockerPoints.push({ level: behind > 5 ? 'mid' : 'low', text: t('落后远端 ' + behind + ' 个提交', behind + ' commit' + (behind === 1 ? '' : 's') + ' behind remote') });
  }
  if (gitKnown && !isGit && hasScan) {
    blockerCount += 1; blockerParts.push(t('非 git 仓库', 'not a git repository'));
    blockerPoints.push({ level: 'low', text: t('不是 git 仓库，无法自动追踪提交进展', 'Not a git repository; commits and progress cannot be tracked automatically') });
  }
  let blockersHeadline;
  const blockersEmpty = blockerCount === 0;
  if (blockerCount > 0) {
    blockersHeadline = t('发现 ' + blockerCount + ' 个阻力点（' + blockerParts.slice(0, 3).join('、') + (blockerParts.length > 3 ? '等' : '') + '）', 'Found ' + blockerCount + ' blocker' + (blockerCount === 1 ? '' : 's') + ' (' + blockerParts.slice(0, 3).join(', ') + (blockerParts.length > 3 ? ', etc.' : '') + ')');
  } else if (!hasScan && !tasks.length && !commits.length) {
    blockersHeadline = t('暂无可判断的阻力点', 'No blocker data to judge yet');
    blockerPoints.push({ level: 'low', text: t('尚未扫描且没有任务或提交记录，建议先扫描项目', 'Not scanned and no tasks or commits yet; scan the project first') });
  } else {
    blockersHeadline = t('当前未发现明确阻力点', 'No clear blockers found');
    if (tasks.length) blockerPoints.push({ level: 'info', text: t('没有处于阻塞或逾期状态的任务', 'No blocked or overdue tasks') });
    if (gitKnown && isGit && hasScan) blockerPoints.push({ level: 'info', text: t('工作区干净' + (behind === 0 ? '，未落后远端' : ''), 'Workspace clean' + (behind === 0 ? ', up to date with remote' : '')) });
    if (!hasScan) blockerPoints.push({ level: 'low', text: t('尚未扫描，无法判断工作区与远端状态', 'Not scanned yet; workspace and remote status are unknown') });
  }
  const blockersSection = { key: 'blockers', title: TOPIC_LABELS[L].blockers, headline: blockersHeadline, focus: false, empty: blockersEmpty, points: blockerPoints };

  // ---------- 3. 里程碑 ----------
  const upcoming = openTasks.filter((tk) => {
    if (!tk.due) return false;
    const days = diffDays(tk.due, today);
    return days !== null && days >= 0;
  }).slice().sort((a, b) => String(a.due).localeCompare(String(b.due)) || String(a.priority || 'P1').localeCompare(String(b.priority || 'P1')));
  const recentDone = doneTasks.slice().sort((a, b) => String(b.completed_at || b.updated_at || b.created_at || '').localeCompare(String(a.completed_at || a.updated_at || a.created_at || '')));
  const milestonePoints = [];
  if (goal) milestonePoints.push({ level: 'info', text: t('当前目标：' + trunc(goal, 160), 'Current goal: ' + trunc(goal, 160)) });
  if (nextAction) milestonePoints.push({ level: 'info', text: t('下一步计划：' + trunc(nextAction, 160), 'Next step: ' + trunc(nextAction, 160)) });
  upcoming.slice(0, 5).forEach((tk) => {
    const days = diffDays(tk.due, today);
    milestonePoints.push({ level: 'info', text: t(tk.due + ' · ' + trunc(tk.title || '未命名任务', 60) + '（' + (tk.priority || 'P1') + '，' + dueLabel(days, t) + '）', tk.due + ' · ' + trunc(tk.title || 'Untitled task', 60) + ' (' + (tk.priority || 'P1') + ', ' + dueLabel(days, t) + ')') });
  });
  if (upcoming.length > 5) milestonePoints.push({ level: 'info', text: t('另有 ' + (upcoming.length - 5) + ' 个后续节点', (upcoming.length - 5) + ' more upcoming milestone' + (upcoming.length - 5 === 1 ? '' : 's')) });
  if (overdueAll.length) milestonePoints.push({ level: 'low', text: t('另有 ' + overdueAll.length + ' 个已逾期节点（见阻力点）', overdueAll.length + ' overdue date' + (overdueAll.length === 1 ? '' : 's') + ' (see Blockers)') });
  recentDone.slice(0, 3).forEach((tk) => {
    const dt = dateOnly(tk.completed_at || tk.updated_at || tk.created_at || '');
    milestonePoints.push({ level: 'info', text: t('已达成：' + trunc(tk.title || '未命名任务', 60) + (dt ? '（' + dt + '）' : ''), 'Achieved: ' + trunc(tk.title || 'Untitled task', 60) + (dt ? ' (' + dt + ')' : '')) });
  });
  if (doneTasks.length > 3) milestonePoints.push({ level: 'info', text: t('共已完成 ' + doneTasks.length + ' 项任务', doneTasks.length + ' tasks completed in total') });
  if (queueCounts.confirmed) milestonePoints.push({ level: 'info', text: t('目标队列中 ' + queueCounts.confirmed + ' 项已确认待转任务', queueCounts.confirmed + ' confirmed feature queue item' + (queueCounts.confirmed === 1 ? '' : 's') + ' waiting to be converted') });
  if (!upcoming.length && !recentDone.length) {
    milestonePoints.push({ level: 'low', text: t('暂无带截止日期的未完成任务，可在任务上填写截止日期来标示里程碑', 'No open task has a due date yet; set due dates on tasks to mark milestones') });
  }
  let milestonesHeadline;
  const milestonesEmpty = !goal && !nextAction && !tasks.length && !queue.length;
  if (upcoming.length) {
    const first = upcoming[0];
    const days = diffDays(first.due, today);
    milestonesHeadline = t('下一个里程碑：' + trunc(first.title || '未命名任务', 60) + '（' + first.due + '，' + dueLabel(days, t) + '）', 'Next milestone: ' + trunc(first.title || 'Untitled task', 60) + ' (' + first.due + ', ' + dueLabel(days, t) + ')');
  } else if (recentDone.length) {
    const last = recentDone[0];
    const dt = dateOnly(last.completed_at || last.updated_at || last.created_at || '');
    milestonesHeadline = t('最近达成：' + trunc(last.title || '未命名任务', 60) + (dt ? '（' + dt + '）' : ''), 'Recently achieved: ' + trunc(last.title || 'Untitled task', 60) + (dt ? ' (' + dt + ')' : ''));
  } else if (goal || nextAction) {
    milestonesHeadline = t('暂未设置带截止日期的里程碑，当前方向：' + trunc(goal || nextAction, 40), 'No dated milestone yet; current direction: ' + trunc(goal || nextAction, 40));
  } else {
    milestonesHeadline = t('尚未设置里程碑', 'No milestones set yet');
  }
  const milestonesSection = { key: 'milestones', title: TOPIC_LABELS[L].milestones, headline: milestonesHeadline, focus: false, empty: milestonesEmpty, points: milestonePoints };

  // ---------- 4. 潜在风险 ----------
  const riskEntries = [];
  const seenRisk = new Set();
  function addRisk(level, text) {
    const key = String(text || '').trim();
    if (!key || seenRisk.has(key)) return;
    seenRisk.add(key);
    riskEntries.push({ level, text: key });
  }
  const analysisRisks = analysis ? parseStringArray(analysis.risks).slice(0, 10) : [];
  analysisRisks.forEach((r) => addRisk('info', t('项目分析指出：' + trunc(r, 180), 'Project analysis notes: ' + trunc(r, 180))));
  if (analysis) {
    const score = toInt(analysis.score, 0);
    if (score > 0 && score < 60) addRisk(score < 40 ? 'high' : 'mid', t('项目分析综合评分 ' + score + '（满分 100）', 'Project analysis score is ' + score + ' out of 100'));
  }
  // 完全空白的项目（没有扫描 / 任务 / 提交 / 分析 / 队列 / 目标）不制造“风险”，只说明暂无数据
  const completelyEmpty = !hasScan && !tasks.length && !commits.length && !analysis && !latestAnalysis && !queue.length && !goal && !nextAction;
  if (!completelyEmpty) {
    if (hasScan && pathValid !== false) {
      if (health < 40) addRisk('high', t('健康度仅 ' + health + '（' + healthLabel + '），项目处于「' + healthLabel + '」状态', 'Health is only ' + health + ' (' + healthLabel + '); the project is “' + healthLabel + '”'));
      else if (health < 60) addRisk('mid', t('健康度 ' + health + '（' + healthLabel + '），低于健康线 60', 'Health is ' + health + ' (' + healthLabel + '), below the healthy line of 60'));
    }
    if (!hasScan) addRisk('low', t('尚未扫描，项目状态数据可能不完整', 'Not scanned yet; project status data may be incomplete'));
    else if (daysSinceScan !== null && daysSinceScan >= 1) {
      addRisk(daysSinceScan > 7 ? 'mid' : 'low', t('上次扫描于 ' + daysSinceScan + ' 天前，结论可能已过时', 'Last scan was ' + daysSinceScan + ' day' + (daysSinceScan === 1 ? '' : 's') + ' ago; the summary may be stale'));
    }
    if (hasScan && isGit) {
      if (!lastCommitAt) addRisk('mid', t('还没有提交记录，进展缺少可追溯的节点', 'No commits yet; progress lacks traceable checkpoints'));
      else if (daysSinceCommit !== null && daysSinceCommit > 21) addRisk('high', t('已 ' + daysSinceCommit + ' 天没有新提交', 'No new commits for ' + daysSinceCommit + ' days'));
      else if (daysSinceCommit !== null && daysSinceCommit > 7) addRisk('mid', t('已 ' + daysSinceCommit + ' 天没有新提交', 'No new commits for ' + daysSinceCommit + ' days'));
    }
    const highPriNoDue = openTasks.filter((tk) => ['P0', 'P1'].includes(String(tk.priority || '')) && !tk.due).length;
    if (highPriNoDue > 0) addRisk('low', t(highPriNoDue + ' 个 P0/P1 未完成任务没有截止日期', highPriNoDue + ' open P0/P1 task' + (highPriNoDue === 1 ? '' : 's') + ' without a due date'));
    if (!latestAnalysis) addRisk('low', t('尚未做过项目分析，潜在风险可能未被识别', 'No project analysis yet; potential risks may not have been identified'));
    else if (!analysis) addRisk('low', t('最近一次项目分析失败，建议重新分析', 'The latest project analysis failed; consider running it again'));
    else {
      const anDays = diffDays(today, latestAnalysis.updated_at);
      if (anDays !== null && anDays > 30) addRisk('low', t('项目分析结果更新于 ' + anDays + ' 天前，建议重新评估', 'Project analysis was updated ' + anDays + ' days ago; consider reassessing'));
    }
  }
  riskEntries.sort((a, b) => (LEVEL_RANK[a.level] === undefined ? 9 : LEVEL_RANK[a.level]) - (LEVEL_RANK[b.level] === undefined ? 9 : LEVEL_RANK[b.level]));
  const riskTotal = riskEntries.length;
  const topRisk = riskEntries[0] || null;
  let risksHeadline;
  if (riskTotal > 0) {
    risksHeadline = t('发现 ' + riskTotal + ' 个潜在风险，优先关注：' + trunc(topRisk.text, 72), 'Found ' + riskTotal + ' potential risk' + (riskTotal === 1 ? '' : 's') + '; top concern: ' + trunc(topRisk.text, 72));
  } else if (hasScan || tasks.length || commits.length || analysis) {
    risksHeadline = t('暂未发现明显潜在风险', 'No obvious potential risks found');
  } else {
    risksHeadline = t('暂无可评估的风险数据', 'No risk data to evaluate yet');
  }
  const riskPoints = riskEntries.slice(0, 8).map((r) => ({ level: r.level, text: r.text }));
  if (riskTotal > 8) riskPoints.push({ level: 'info', text: t('另有 ' + (riskTotal - 8) + ' 项风险提示未展开', (riskTotal - 8) + ' more risk note' + (riskTotal - 8 === 1 ? '' : 's') + ' not shown') });
  if (!riskTotal) {
    if (!hasScan && !analysis && !tasks.length) riskPoints.push({ level: 'low', text: t('尚未扫描且没有项目分析记录，建议先扫描并做一次项目分析', 'Not scanned and no project analysis yet; run a scan and a project analysis first') });
    else riskPoints.push({ level: 'info', text: analysis ? t('项目分析未列出风险，扫描、任务与提交数据也未触发风险提示', 'Project analysis listed no risks, and scan, task and commit data triggered no risk alerts') : t('扫描、任务与提交数据未触发风险提示；尚未做项目分析', 'Scan, task and commit data triggered no risk alerts; no project analysis has been run yet') });
  }
  const risksSection = { key: 'risks', title: TOPIC_LABELS[L].risks, headline: risksHeadline, focus: false, empty: riskTotal === 0, points: riskPoints };

  // ---------- 直接回答 & 章节组装 ----------
  const classified = classifyQuestion(question);
  const focus = classified.focus;
  const overview = classified.overview;
  const sections = [progressSection, blockersSection, milestonesSection, risksSection].map((s) => Object.assign({}, s, { focus: focus.indexOf(s.key) >= 0 }));
  const focusSections = sections.filter((s) => s.focus);
  const projectName = normalizeText(p.name) || t('未命名项目', 'Untitled project');
  let answer;
  if (overview) {
    answer = t('为你梳理「' + projectName + '」的整体状态：' + sections.map((s) => s.headline).join('；') + '。', 'Here is an overall view of “' + projectName + '”: ' + sections.map((s) => s.headline).join('; ') + '.');
  } else {
    const labels = focus.map((k) => TOPIC_LABELS[L][k]).join(t('、', ' and '));
    answer = t('关于「' + projectName + '」的' + labels + '：' + focusSections.map((s) => s.headline).join('；') + '。', 'Regarding “' + projectName + '” — ' + labels + ': ' + focusSections.map((s) => s.headline).join('; ') + '.');
  }

  // ---------- 数据依据 ----------
  const sources = [];
  sources.push({ key: 'project', label: t('项目档案', 'Project profile'), detail: t('更新于 ' + (p.updated_at || p.created_at || '未知'), 'Updated ' + (p.updated_at || p.created_at || 'unknown')) });
  sources.push({ key: 'scan', label: t('最近扫描', 'Latest scan'), detail: hasScan ? t('扫描于 ' + (lastScanAt || '未知时间') + (scansCount ? '（共 ' + scansCount + ' 条扫描记录）' : ''), 'Scanned ' + (lastScanAt || 'unknown time') + (scansCount ? ' (' + scansCount + ' scan records)' : '')) : t('尚无扫描记录', 'No scan records yet') });
  sources.push({ key: 'tasks', label: t('任务记录', 'Tasks'), detail: tasks.length ? t('共 ' + tasks.length + ' 项（完成 ' + doneTasks.length + ' / 未完成 ' + openTasks.length + '）', tasks.length + ' total (' + doneTasks.length + ' done / ' + openTasks.length + ' open)') : t('暂无任务记录', 'No tasks yet') });
  sources.push({ key: 'commits', label: t('提交记录', 'Commits'), detail: commits.length ? t('共 ' + commits.length + ' 条，最近 ' + lastCommitAt, commits.length + ' total, latest ' + lastCommitAt) : t('暂无提交记录', 'No commits yet') });
  sources.push({ key: 'analysis', label: t('项目分析', 'Project analysis'), detail: analysis ? t('更新于 ' + (analysis.updated_at || '未知') + (analysis.score !== undefined && analysis.score !== '' ? '，评分 ' + analysis.score : ''), 'Updated ' + (analysis.updated_at || 'unknown') + (analysis.score !== undefined && analysis.score !== '' ? ', score ' + analysis.score : '')) : (latestAnalysis ? t('最近一次分析失败', 'Latest analysis failed') : t('尚无项目分析', 'Not analyzed yet')) });
  if (queue.length) sources.push({ key: 'queue', label: t('目标队列', 'Feature queue'), detail: t('共 ' + queue.length + ' 项', queue.length + ' items') });

  return {
    ok: true,
    data: {
      question,
      lang: L,
      overview,
      focus,
      focus_labels: focus.map((k) => TOPIC_LABELS[L][k]),
      project: {
        id: p.id,
        name: projectName,
        priority,
        status: statusRaw,
        status_label: statusLabel,
        health: hasScan ? health : null,
        health_label: hasScan ? healthLabel : '',
        goal,
        next_action: nextAction,
        matched_by: resolved.matchedBy
      },
      answer,
      sections,
      sources,
      counts: {
        tasks: tasks.length, done: doneTasks.length, open: openTasks.length,
        blocked: blockedTasks.length, overdue: overdueAll.length,
        commits: commits.length, scans: scansCount, queue: queue.length,
        analysis_risks: analysisRisks.length, blockers: blockerCount, risks: riskTotal,
        upcoming_milestones: upcoming.length
      },
      generated_at: nowStrVal
    }
  };
}

module.exports = {
  MAX_QUESTION, TOPICS, TOPIC_LABELS, LEVEL_RANK,
  classifyQuestion, resolveProject, parseStringArray, ask
};
