'use strict';
/**
 * schedule.js —— 团队 / 项目组排期纯逻辑
 *
 * 项目组内有两种排期模式：
 *   serial   —— 串行：按 schedule_order 升序逐个运行，每批 1 个项目；
 *   parallel —— 并行：按 schedule_order 分批，parallel_limit=0 表示不限并发。
 * 仅 active 且 schedule_enabled 不为 0 的项目参与排期；paused / archived 跳过。
 */
const { toInt } = require('./util');

const SCHEDULE_MODES = ['serial', 'parallel'];

function normalizeMode(v) {
  return String(v || '') === 'serial' ? 'serial' : 'parallel';
}

function normalizeLimit(v) {
  const n = toInt(v, 0);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, 99);
}

function scheduleEnabled(p) {
  const v = p && p.schedule_enabled;
  if (v === undefined || v === null || v === '') return true;
  return !(v === 0 || v === false || String(v) === '0' || String(v) === 'false');
}

function orderOf(p) {
  const n = toInt(p && p.schedule_order, 0);
  return n > 0 ? n : Number.MAX_SAFE_INTEGER;
}

function compareProjects(a, b) {
  const oa = orderOf(a), ob = orderOf(b);
  if (oa !== ob) return oa - ob;
  const ca = String((a && a.created_at) || ''), cb = String((b && b.created_at) || '');
  if (ca !== cb) return ca < cb ? -1 : 1;
  return String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
}

function sortRows(rows) {
  return (rows || []).slice().sort((a, b) => {
    const oa = toInt(a && a.sort_order, 0), ob = toInt(b && b.sort_order, 0);
    if (oa !== ob) return oa - ob;
    const ca = String((a && a.created_at) || ''), cb = String((b && b.created_at) || '');
    if (ca !== cb) return ca < cb ? -1 : 1;
    return String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
  });
}

function projectSummary(p) {
  return {
    id: p.id || '',
    name: p.name || '',
    team_id: p.team_id || '',
    group_id: p.group_id || '',
    status: p.status || 'active',
    schedule_enabled: scheduleEnabled(p) ? 1 : 0,
    schedule_order: toInt(p.schedule_order, 0),
    created_at: p.created_at || ''
  };
}

function skipReason(p) {
  const status = String((p && p.status) || 'active');
  if (status === 'paused') return 'paused';
  if (status === 'archived') return 'archived';
  if (!scheduleEnabled(p)) return 'disabled';
  return '';
}

/**
 * 计算单个项目组的排期批次。
 * @param {Object} group project_groups 行
 * @param {Object[]} projects 全部项目行
 * @returns {Object} 含 waves（每批项目摘要数组）与 skipped
 */
function buildGroupPlan(group, projects) {
  const g = group || {};
  const gid = String(g.id || '');
  const all = (projects || [])
    .filter(p => String(p.group_id || '') === gid)
    .slice()
    .sort(compareProjects);
  const runnable = all.filter(p => !skipReason(p));
  const skipped = all.filter(p => !!skipReason(p)).map(p =>
    Object.assign(projectSummary(p), { reason: skipReason(p) }));
  const mode = normalizeMode(g.schedule_mode);
  const limit = normalizeLimit(g.parallel_limit);
  const waves = [];
  if (mode === 'serial') {
    runnable.forEach(p => waves.push([projectSummary(p)]));
  } else {
    const size = limit > 0 ? limit : Math.max(1, runnable.length);
    for (let i = 0; i < runnable.length; i += size) {
      waves.push(runnable.slice(i, i + size).map(projectSummary));
    }
  }
  return {
    group_id: g.id || '',
    team_id: g.team_id || '',
    group_name: g.name || '',
    description: g.description || '',
    schedule_mode: mode,
    parallel_limit: mode === 'parallel' ? limit : 0,
    effective_concurrency: mode === 'serial' ? 1 : (limit > 0 ? Math.min(limit, Math.max(1, runnable.length)) : runnable.length),
    total: runnable.length,
    project_count: all.length,
    waves,
    skipped
  };
}

/** 按团队 → 项目组汇总排期计划（teams 按 sort_order 排序） */
function buildTeamPlans(teams, groups, projects) {
  const teamRows = sortRows(teams);
  const groupRows = sortRows(groups);
  return teamRows.map(t => ({
    team_id: t.id || '',
    team_name: t.name || '',
    description: t.description || '',
    groups: groupRows.filter(g => String(g.team_id || '') === String(t.id || '')).map(g => buildGroupPlan(g, projects))
  }));
}

module.exports = {
  SCHEDULE_MODES, normalizeMode, normalizeLimit, scheduleEnabled,
  compareProjects, sortRows, buildGroupPlan, buildTeamPlans, projectSummary, skipReason
};
