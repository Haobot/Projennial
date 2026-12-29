/**
 * taskArchive.js —— 任务完成后的自动归档规则
 *
 * 约定：status=done 的任务，按「完成时间」计算满 3 天后自动转为 archived；
 * 默认任务列表（灵感页项目归档 / 任务看板）隐藏 archived，可显式切换查看。
 * 完成时间优先取 completed_at；历史数据没有该字段时回退 updated_at / created_at。
 */
const { nowStr, parseDate } = require('./util');

const ARCHIVE_AFTER_DAYS = 3;
const ARCHIVE_AFTER_MS = ARCHIVE_AFTER_DAYS * 24 * 60 * 60 * 1000;

/** 读取任务的完成时间（兼容历史字段名，最后回退到更新时间 / 创建时间） */
function completionTime(task) {
  if (!task) return null;
  const raw = task.completed_at || task.completedAt || task.finished_at || task.done_at
    || task.updated_at || task.created_at;
  if (!raw) return null;
  const d = parseDate(raw);
  if (d) return d;
  // 兼容 ISO 8601（含 T/Z / 时区偏移）等非 YYYY-MM-DD HH:mm:ss 格式
  const iso = new Date(raw);
  return isNaN(iso.getTime()) ? null : iso;
}

/** 是否已满足自动归档条件（仅 done 且完成满 3 天） */
function isArchiveDue(task, nowMs) {
  if (!task || task.status !== 'done') return false;
  const doneAt = completionTime(task);
  if (!doneAt) return false;
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  return now - doneAt.getTime() >= ARCHIVE_AFTER_MS;
}

/**
 * 扫描 tasks 表，把完成满 3 天的 done 任务落盘为 archived。
 * 没有到期任务时不写盘；返回本次归档条数。
 */
async function archiveStaleTasks(store, nowMs) {
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const stamp = nowStr(new Date(now));
  const rows = await store.read('tasks');
  if (!rows.some(t => isArchiveDue(t, now))) return 0;
  return store.update('tasks', t => isArchiveDue(t, now), (t) => ({
    status: 'archived',
    completed_at: t.completed_at || t.completedAt || t.finished_at || t.done_at
      || t.updated_at || t.created_at || '',
    archived_at: t.archived_at || stamp
  }));
}

/**
 * 把 PUT /api/tasks/:id 的状态变更整理为写库 patch：
 * - 进入 done：记录 completed_at（显式传入则尊重；重复保存不刷新完成时间）
 * - 进入 archived：保留 completed_at，记录 archived_at
 * - 离开 done / archived：清除对应时间
 */
function normalizeTaskPatch(existing, body, now) {
  const task = existing || {};
  const src = Object.assign({}, body || {});
  delete src.id;
  delete src.created_at;
  delete src.updated_at;
  const stamp = now || nowStr();
  const has = (k) => Object.prototype.hasOwnProperty.call(src, k);
  const prevStatus = String(task.status || '');
  const nextStatus = has('status') ? String(src.status) : prevStatus;

  if (nextStatus === 'done') {
    if (prevStatus !== 'done') {
      if (!has('completed_at') || !src.completed_at) src.completed_at = stamp;
    } else if (!task.completed_at && !has('completed_at')) {
      // 历史 done 任务没有完成时间：沿用旧 updated_at，避免编辑一次就把 3 天计时重置
      src.completed_at = task.updated_at || task.created_at || stamp;
    }
    if (!has('archived_at')) src.archived_at = '';
  } else if (nextStatus === 'archived') {
    if (!has('completed_at')) src.completed_at = task.completed_at || stamp;
    if (!has('archived_at') || !src.archived_at) src.archived_at = task.archived_at || stamp;
  } else {
    if (!has('completed_at')) src.completed_at = '';
    if (!has('archived_at')) src.archived_at = '';
  }
  return src;
}

/** 新建任务时的完成 / 归档时间初始化 */
function normalizeNewTask(body, now) {
  const row = Object.assign({}, body || {});
  delete row.id;
  const stamp = now || nowStr();
  if (row.status === 'done' && !row.completed_at) row.completed_at = stamp;
  if (row.status === 'archived') {
    if (!row.completed_at) row.completed_at = stamp;
    if (!row.archived_at) row.archived_at = stamp;
  }
  return row;
}

module.exports = {
  ARCHIVE_AFTER_DAYS, ARCHIVE_AFTER_MS,
  completionTime, isArchiveDue, archiveStaleTasks, normalizeTaskPatch, normalizeNewTask
};
