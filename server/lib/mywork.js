'use strict';
/**
 * mywork.js —— 「我的工作」聚合（纯函数，不读写磁盘）
 *
 * 输入：teams / projects / tasks（已 decorate 的项目）与今天日期；
 * 输出：按「我的团队 → 项目 → 待办任务」分组的视图数据、
 *       按紧急度与优先级排序的「接下来做什么」建议，以及统计数字。
 * 单操作者本地应用：团队即当前用户所属的团队记录，项目通过 team_id 归属团队；
 * 没有 team_id 或 team_id 已失效的项目归入「未分组项目」。
 */

const { daysBetween } = require('./util');

const TEAM_ROLES = ['owner', 'member', 'observer'];
const ROLE_LABELS = { owner: '负责人', member: '成员', observer: '关注者' };
const PRIORITY_ORDER = { P0: 0, P1: 1, P2: 2 };
const PRIORITY_WEIGHT = { P0: 30, P1: 20, P2: 10 };

function isValidRole(role) { return TEAM_ROLES.indexOf(role) >= 0; }
function roleLabel(role) { return ROLE_LABELS[role] || ROLE_LABELS.member; }

function prioRank(p) {
  const v = PRIORITY_ORDER[p];
  return v === undefined ? 9 : v;
}
function prioWeight(p) { return PRIORITY_WEIGHT[p] || 10; }

/** 判断项目状态：archived 不进入个人工作视图 */
function isActiveProject(p) { return !!p && String(p.status || 'active') !== 'archived'; }
/** 待办任务：除 done / archived 以外的全部状态（todo / doing / blocked） */
function isPendingTask(t) {
  const s = String((t && t.status) || 'todo');
  return !!t && s !== 'done' && s !== 'archived';
}

/** 计算单个任务的紧急度分数与原因文案 */
function scoreTask(task, today) {
  const reasons = [];
  let score = 20 + prioWeight(task.priority);
  const due = task.due ? String(task.due) : '';
  let overdue = false;
  let daysLeft = null;
  if (due) {
    daysLeft = daysBetween(due, today);
    if (daysLeft === null) {
      daysLeft = null;
    } else if (daysLeft < 0) {
      overdue = true;
      const n = Math.abs(daysLeft);
      score += 110 + Math.min(30, n * 2);
      reasons.push('已逾期 ' + n + ' 天');
    } else if (daysLeft === 0) {
      score += 80;
      reasons.push('今天到期');
    } else if (daysLeft <= 3) {
      score += 50;
      reasons.push(daysLeft + ' 天后到期');
    }
  }
  const status = String(task.status || 'todo');
  if (status === 'doing') { score += 25; reasons.push('进行中'); }
  else if (status === 'blocked') { score += 20; reasons.push('阻塞中'); }
  if (task.priority === 'P0') { score += 20; reasons.push('P0 高优先级'); }
  else if (task.priority === 'P1') { reasons.push('P1 优先级'); }
  if (!reasons.length) reasons.push((task.priority || 'P2') + ' 待办');
  return { score, overdue, daysLeft, reason: reasons.join(' · '), due };
}

function taskHow(task, project) {
  if (task.goal && String(task.goal).trim()) return String(task.goal).trim();
  if (task.acceptance && String(task.acceptance).trim()) return '验收标准：' + String(task.acceptance).trim();
  if (project && project.next_action && String(project.next_action).trim()) return '项目下一步：' + String(project.next_action).trim();
  if (project && project.goal && String(project.goal).trim()) return '项目目标：' + String(project.goal).trim();
  return '打开任务面板，生成执行提示词并开始推进。';
}

function projectHow(project) {
  if (project.goal && String(project.goal).trim()) return '项目目标：' + String(project.goal).trim();
  return '把这一步拆成可执行任务，写清目标和验收标准。';
}

function sortTasks(a, b) {
  if (a._score !== b._score) return b._score - a._score;
  const da = a.due || '9999-99-99', db = b.due || '9999-99-99';
  if (da !== db) return da < db ? -1 : 1;
  const pa = prioRank(a.priority), pb = prioRank(b.priority);
  if (pa !== pb) return pa - pb;
  return String(a.created_at || '').localeCompare(String(b.created_at || ''));
}

function buildWorkView(input) {
  const teams = Array.isArray(input.teams) ? input.teams : [];
  const projects = Array.isArray(input.projects) ? input.projects : [];
  const tasks = Array.isArray(input.tasks) ? input.tasks : [];
  const today = input.today || '';

  const teamMap = new Map();
  for (const t of teams) teamMap.set(String(t.id), t);

  const activeProjects = projects.filter(isActiveProject).map(p => Object.assign({}, p, {
    team_name: teamMap.has(String(p.team_id)) ? String(teamMap.get(String(p.team_id)).name || '') : ''
  }));
  const projectMap = new Map();
  for (const p of activeProjects) projectMap.set(String(p.id), p);

  // 任务归集：pendingByProject 只收待办；doneCount 记录已完成数用于卡片展示
  const pendingByProject = new Map();
  const doneCountByProject = new Map();
  let overdueTasks = 0, dueTodayTasks = 0;
  const scopedTasks = [];
  for (const t of tasks) {
    const p = projectMap.get(String(t.project_id));
    if (!p) continue;
    if (String(t.status || 'todo') === 'done') {
      doneCountByProject.set(p.id, (doneCountByProject.get(p.id) || 0) + 1);
      continue;
    }
    if (String(t.status || 'todo') === 'archived') continue;
    const sc = scoreTask(t, today);
    const row = Object.assign({}, t, {
      project_name: p.name || '',
      team_id: p.team_id || '',
      team_name: p.team_name || '',
      overdue: sc.overdue ? 1 : 0,
      days_left: sc.daysLeft,
      _score: sc.score
    });
    scopedTasks.push(row);
    if (!pendingByProject.has(p.id)) pendingByProject.set(p.id, []);
    pendingByProject.get(p.id).push(row);
    if (sc.overdue) overdueTasks++;
    else if (sc.daysLeft === 0) dueTodayTasks++;
  }

  // 项目卡片
  function cardOf(p) {
    const list = (pendingByProject.get(p.id) || []).slice().sort(sortTasks);
    return Object.assign({}, p, {
      pending_tasks: list,
      pending_count: list.length,
      done_count: doneCountByProject.get(p.id) || 0,
      overdue_count: list.filter(t => t.overdue).length
    });
  }
  function sortProjects(a, b) {
    const sa = String(a.status || 'active') === 'paused' ? 1 : 0;
    const sb = String(b.status || 'active') === 'paused' ? 1 : 0;
    if (sa !== sb) return sa - sb;
    const pa = prioRank(a.priority), pb = prioRank(b.priority);
    if (pa !== pb) return pa - pb;
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
  }

  const groups = [];
  for (const t of teams) {
    const list = activeProjects.filter(p => String(p.team_id || '') === String(t.id)).map(cardOf).sort(sortProjects);
    groups.push({
      id: String(t.id),
      name: String(t.name || ''),
      description: String(t.description || ''),
      role: String(t.role || ''),
      role_label: roleLabel(t.role),
      is_ungrouped: false,
      projects: list,
      project_count: list.length,
      pending_count: list.reduce((n, p) => n + p.pending_count, 0),
      overdue_count: list.reduce((n, p) => n + p.overdue_count, 0)
    });
  }
  const ungrouped = activeProjects.filter(p => !teamMap.has(String(p.team_id || ''))).map(cardOf).sort(sortProjects);
  if (ungrouped.length) {
    groups.push({
      id: '',
      name: '未分组项目',
      description: '尚未归属到任何团队的项目',
      role: '',
      role_label: '',
      is_ungrouped: true,
      projects: ungrouped,
      project_count: ungrouped.length,
      pending_count: ungrouped.reduce((n, p) => n + p.pending_count, 0),
      overdue_count: ungrouped.reduce((n, p) => n + p.overdue_count, 0)
    });
  }

  // 「接下来做什么」：待办任务 + 项目下一步行动，统一打分排序
  const recommendations = [];
  for (const t of scopedTasks) {
    const p = projectMap.get(String(t.project_id));
    const sc = scoreTask(t, today);
    recommendations.push({
      key: 'task:' + t.id,
      kind: 'task',
      id: t.id,
      title: String(t.title || ''),
      reason: sc.reason,
      score: sc.score,
      priority: t.priority || 'P2',
      status: t.status || 'todo',
      type: t.type || '',
      due: sc.due,
      overdue: sc.overdue ? 1 : 0,
      days_left: sc.daysLeft,
      project_id: p.id,
      project_name: p.name || '',
      project_priority: p.priority || 'P1',
      team_id: p.team_id || '',
      team_name: p.team_name || '',
      goal: String(t.goal || ''),
      acceptance: String(t.acceptance || ''),
      next_action: String(p.next_action || ''),
      how: taskHow(t, p)
    });
  }
  for (const p of activeProjects) {
    const next = String(p.next_action || '').trim();
    if (!next) continue;
    const pendingCount = (pendingByProject.get(p.id) || []).length;
    let score = 15 + prioWeight(p.priority);
    const reasons = ['项目下一步行动'];
    if (p.priority === 'P0') { score += 15; reasons.push('P0 高优先级'); }
    if (p.status === 'paused') { score -= 10; reasons.push('已暂停'); }
    if (!pendingCount) { score += 20; reasons.push('尚无待办任务'); }
    recommendations.push({
      key: 'project:' + p.id,
      kind: 'project',
      id: p.id,
      title: next,
      reason: reasons.join(' · '),
      score,
      priority: p.priority || 'P1',
      status: p.status || 'active',
      type: '',
      due: '',
      overdue: 0,
      days_left: null,
      project_id: p.id,
      project_name: p.name || '',
      project_priority: p.priority || 'P1',
      team_id: p.team_id || '',
      team_name: p.team_name || '',
      goal: String(p.goal || ''),
      acceptance: '',
      next_action: next,
      how: projectHow(p)
    });
  }
  recommendations.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    const da = a.due || '9999-99-99', db = b.due || '9999-99-99';
    if (da !== db) return da < db ? -1 : 1;
    const pa = prioRank(a.priority), pb = prioRank(b.priority);
    if (pa !== pb) return pa - pb;
    if (a.kind !== b.kind) return a.kind === 'task' ? -1 : 1;
    return String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN');
  });

  const pendingTotal = scopedTasks.length;
  const stats = {
    teamCount: teams.length,
    projectCount: activeProjects.length,
    pendingTasks: pendingTotal,
    todoTasks: scopedTasks.filter(t => String(t.status || 'todo') === 'todo').length,
    doingTasks: scopedTasks.filter(t => t.status === 'doing').length,
    blockedTasks: scopedTasks.filter(t => t.status === 'blocked').length,
    overdueTasks,
    dueTodayTasks,
    nextActionCount: activeProjects.filter(p => String(p.next_action || '').trim()).length
  };

  return {
    today,
    stats,
    teams: teams.map(t => ({ id: String(t.id), name: String(t.name || ''), description: String(t.description || ''), role: String(t.role || ''), role_label: roleLabel(t.role) })),
    groups,
    recommendations
  };
}

module.exports = { TEAM_ROLES, ROLE_LABELS, isValidRole, roleLabel, scoreTask, buildWorkView, isActiveProject, isPendingTask };
