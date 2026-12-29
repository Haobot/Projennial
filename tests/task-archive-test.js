#!/usr/bin/env node
/**
 * tests/task-archive-test.js —— 已完成任务满 3 天自动归档（纯逻辑 + 隔离实例 API 端到端）
 *
 * 覆盖：
 *   1. 归档判定：满 3 天边界 / 未满 3 天 / 非 done / 历史数据回退 updated_at / ISO 时间；
 *   2. 状态流转：标记完成写 completed_at、重复保存不重置、手动归档保留完成时间、恢复待办清空；
 *   3. 隔离服务端到端：PUT/POST 触发、GET /api/tasks 触发（导入的历史数据）、总览统计排除已归档、
 *      启动时自动归档落盘。
 *
 * 无需外部服务/浏览器；node tests/task-archive-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const taskArchive = require(path.join(ROOT, 'server', 'lib', 'taskArchive'));
const { createServer } = require(path.join(ROOT, 'server', 'server'));

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }
function pad(n) { return String(n).padStart(2, '0'); }
function fmt(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
function daysAgo(n) { const d = new Date(); d.setTime(d.getTime() - n * 86400000); return fmt(d); }

(async () => {
  // ---------- 1. 纯逻辑 ----------
  section('1. 归档判定与状态流转（纯逻辑）');
  const now = new Date(2026, 11, 29, 12, 0, 0).getTime();
  check('完成恰好满 3 天 → 到期归档', taskArchive.isArchiveDue({ status: 'done', completed_at: '2026-12-26 12:00:00' }, now) === true);
  check('差 1 秒未满 3 天 → 不归档', taskArchive.isArchiveDue({ status: 'done', completed_at: '2026-12-26 12:00:01' }, now) === false);
  check('非 done 状态即使完成时间久远也不归档', taskArchive.isArchiveDue({ status: 'doing', completed_at: '2026-12-20 12:00:00' }, now) === false);
  check('历史 done 无 completed_at 时回退 updated_at', taskArchive.isArchiveDue({ status: 'done', completed_at: '', updated_at: '2026-12-25 12:00:00' }, now) === true);
  check('历史 done 无 completed_at/updated_at 时回退 created_at', taskArchive.isArchiveDue({ status: 'done', created_at: '2026-12-20 12:00:00' }, now) === true);
  check('兼容 ISO 8601 完成时间', taskArchive.isArchiveDue({ status: 'done', completed_at: new Date(now - 4 * 86400000).toISOString() }, now) === true);
  const p1 = taskArchive.normalizeTaskPatch({ status: 'todo' }, { status: 'done' }, '2026-12-29 12:00:00');
  check('todo → done 写入 completed_at', p1.completed_at === '2026-12-29 12:00:00');
  const p2 = taskArchive.normalizeTaskPatch({ status: 'done', completed_at: '2026-12-20 12:00:00' }, { status: 'done', title: '改标题' }, '2026-12-29 12:00:00');
  check('done 重复保存不刷新 completed_at', !Object.prototype.hasOwnProperty.call(p2, 'completed_at'));
  const p3 = taskArchive.normalizeTaskPatch({ status: 'done', completed_at: '2026-12-20 12:00:00' }, { status: 'archived' }, '2026-12-29 12:00:00');
  check('手动归档保留 completed_at 并写入 archived_at', p3.completed_at === '2026-12-20 12:00:00' && p3.archived_at === '2026-12-29 12:00:00');
  const p4 = taskArchive.normalizeTaskPatch({ status: 'archived', completed_at: '2026-12-20 12:00:00', archived_at: '2026-12-23 12:00:00' }, { status: 'todo' }, '2026-12-29 12:00:00');
  check('恢复待办清空 completed_at / archived_at', p4.completed_at === '' && p4.archived_at === '');
  const n1 = taskArchive.normalizeNewTask({ status: 'done', title: 'x' }, '2026-12-29 12:00:00');
  check('新建即完成也会写入 completed_at', n1.completed_at === '2026-12-29 12:00:00');

  // ---------- 2. 隔离实例端到端 ----------
  section('2. 隔离实例 API 端到端');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-task-archive-'));
  const mkOpts = () => ({
    baseDir: tmp, port: 0, host: '127.0.0.1', quiet: true, noBrowser: true,
    peerIdentityFile: path.join(tmp, 'identity.json'), peerPeersFile: path.join(tmp, 'peers.json')
  });
  let inst = await createServer(mkOpts());
  const req = (method, p, body) => new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const r = http.request('http://127.0.0.1:' + inst.port + p, {
      method, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}
    }, (res) => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch (e) { j = { raw: d.slice(0, 300) }; } resolve({ status: res.statusCode, body: j }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
  try {
    const projects = (await req('GET', '/api/projects')).body.data;
    const pid = projects[0].id;
    const mkTask = async (title, extra) => (await req('POST', '/api/tasks', Object.assign({ project_id: pid, title, type: 'requirement', priority: 'P1' }, extra || {}))).body.data;

    const fresh = await mkTask('归档测试-刚完成');
    let r = await req('PUT', '/api/tasks/' + fresh.id, { status: 'done' });
    check('标记完成自动写入 completed_at，未满 3 天保持 done',
      r.body.ok && r.body.data.status === 'done' && !!r.body.data.completed_at && !r.body.data.archived_at, JSON.stringify(r.body.data));

    const beforeDone = r.body.data.completed_at;
    r = await req('PUT', '/api/tasks/' + fresh.id, { status: 'done' });
    check('再次保存已完成任务不重置完成时间', r.body.ok && r.body.data.completed_at === beforeDone, JSON.stringify(r.body.data));

    r = await req('PUT', '/api/tasks/' + fresh.id, { status: 'done', completed_at: daysAgo(2) });
    check('完成 2 天仍为 done，未归档', r.body.ok && r.body.data.status === 'done' && !r.body.data.archived_at, JSON.stringify(r.body.data));

    const oldDone = daysAgo(4);
    r = await req('PUT', '/api/tasks/' + fresh.id, { status: 'done', completed_at: oldDone });
    check('完成 4 天自动变为 archived，记录 archived_at 且保留 completed_at',
      r.body.ok && r.body.data.status === 'archived' && !!r.body.data.archived_at && r.body.data.completed_at === oldDone, JSON.stringify(r.body.data));

    const imported = [
      { id: 'archive-imp-old-' + Date.now(), project_id: pid, title: '导入-过期完成', type: 'requirement', priority: 'P2', status: 'done', completed_at: daysAgo(5), updated_at: daysAgo(5), created_at: daysAgo(6), due: '2000-01-01', is_demo: 0, run_count: 0 },
      { id: 'archive-imp-legacy-' + Date.now(), project_id: pid, title: '导入-历史完成无完成时间', type: 'requirement', priority: 'P2', status: 'done', completed_at: '', updated_at: daysAgo(4), created_at: daysAgo(5), due: '', is_demo: 0, run_count: 0 },
      { id: 'archive-imp-recent-' + Date.now(), project_id: pid, title: '导入-一天前完成', type: 'requirement', priority: 'P2', status: 'done', completed_at: daysAgo(1), updated_at: daysAgo(1), created_at: daysAgo(2), due: '', is_demo: 0, run_count: 0 }
    ];
    r = await req('POST', '/api/import', { tasks: imported });
    check('导入历史任务成功（尚未触发自动归档）', r.body.ok, JSON.stringify(r.body).slice(0, 200));
    const allTasks = (await req('GET', '/api/tasks')).body.data;
    const ia = allTasks.find(t => t.id === imported[0].id);
    const ib = allTasks.find(t => t.id === imported[1].id);
    const ic = allTasks.find(t => t.id === imported[2].id);
    check('GET /api/tasks 自动归档过期的 done 任务并持久化',
      ia && ia.status === 'archived' && !!ia.archived_at, JSON.stringify(ia));
    check('已归档任务 overdue=0', ia && ia.overdue === 0, JSON.stringify(ia));
    check('历史 done 无 completed_at 时按 updated_at 回退归档并补写 completed_at',
      ib && ib.status === 'archived' && ib.completed_at === imported[1].updated_at, JSON.stringify(ib));
    check('完成仅 1 天的 done 任务仍正常显示',
      ic && ic.status === 'done' && !ic.archived_at, JSON.stringify(ic));

    const dash = (await req('GET', '/api/dashboard')).body.data;
    const today = fmt(new Date()).slice(0, 10);
    const expectedOverdue = allTasks.filter(t => t.status !== 'done' && t.status !== 'archived' && t.due && t.due < today).length;
    check('总览逾期统计排除已归档任务', dash.stats.overdueTasks === expectedOverdue,
      'dashboard=' + dash.stats.overdueTasks + ' expected=' + expectedOverdue);
    check('总览今日待办不包含已归档任务', !dash.todayItems.some(x => x.id === imported[0].id));

    r = await req('PUT', '/api/tasks/' + fresh.id, { status: 'doing' });
    check('已归档任务恢复 doing 时清空 archived_at / completed_at',
      r.body.ok && r.body.data.status === 'doing' && !r.body.data.archived_at && !r.body.data.completed_at, JSON.stringify(r.body.data));
    r = await req('PUT', '/api/tasks/' + fresh.id, { status: 'done' });
    check('重新完成写入新的 completed_at 且保持 done',
      r.body.ok && r.body.data.status === 'done' && !!r.body.data.completed_at && !r.body.data.archived_at, JSON.stringify(r.body.data));

    // 手动归档（与灵感页「查看归档」配套）：done → archived 保留原完成时间
    const manual = await mkTask('归档测试-手动归档');
    r = await req('PUT', '/api/tasks/' + manual.id, { status: 'done', completed_at: daysAgo(1) });
    const doneAt1 = r.body.data.completed_at;
    r = await req('PUT', '/api/tasks/' + manual.id, { status: 'archived' });
    check('手动归档保留原 completed_at 并记录 archived_at',
      r.body.ok && r.body.data.status === 'archived' && r.body.data.completed_at === doneAt1 && !!r.body.data.archived_at, JSON.stringify(r.body.data));

    // 启动时自动归档：绕过 API 直接写入一条过期 done，重启后应自动落盘为 archived
    const startupId = 'archive-startup-' + Date.now();
    await inst.app.store.append('tasks', [{
      id: startupId, project_id: pid, title: '启动归档测试', type: 'requirement', priority: 'P2',
      status: 'done', completed_at: daysAgo(5), updated_at: daysAgo(5), created_at: daysAgo(6),
      is_demo: 0, run_count: 0
    }]);
    await inst.close();
    inst = await createServer(mkOpts());
    const afterRestart = (await inst.app.store.read('tasks')).find(t => t.id === startupId);
    check('服务启动时自动归档历史过期 done 任务',
      afterRestart && afterRestart.status === 'archived' && !!afterRestart.archived_at, JSON.stringify(afterRestart));
  } catch (e) {
    fail++; failures.push('API 端到端异常：' + ((e && e.stack) || e));
    console.log('  ✗ API 端到端异常 → ' + ((e && e.stack) || e));
  } finally {
    try { if (inst) await inst.close(); } catch (e) { }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }
  }

  console.log('\n==============================================');
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (failures.length) console.log('失败：\n  - ' + failures.join('\n  - '));
  console.log('==============================================');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('HARNESS_FAILED', e); process.exit(2); });