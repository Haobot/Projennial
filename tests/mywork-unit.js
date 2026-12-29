#!/usr/bin/env node
/**
 * mywork-unit.js —— 「我的工作」聚合与排序纯函数单元测试（零依赖、不启服务）
 */
const mywork = require('../server/lib/mywork');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }

(async () => {
  const today = '2026-12-29';
  const teams = [
    { id: 't1', name: '核心研发', description: '研发团队', role: 'owner' },
    { id: 't2', name: '文档组', description: '', role: 'member' },
    { id: 't3', name: '空团队', description: '暂时没有项目', role: 'observer' }
  ];
  const projects = [
    { id: 'p1', name: '项目甲', team_id: 't1', priority: 'P0', status: 'active', goal: '把工作台做出来', next_action: '先做推荐排序', folder_path: '/tmp/p1' },
    { id: 'p2', name: '项目乙', team_id: 't1', priority: 'P2', status: 'paused', goal: '', next_action: '', folder_path: '/tmp/p2' },
    { id: 'p3', name: '项目丙', team_id: 't2', priority: 'P1', status: 'active', goal: '文档', next_action: '补数据字典', folder_path: '/tmp/p3' },
    { id: 'p4', name: '未分配项目', team_id: '', priority: 'P1', status: 'active', goal: '', next_action: '', folder_path: '/tmp/p4' },
    { id: 'p5', name: '失效归属项目', team_id: 'gone', priority: 'P1', status: 'active', goal: '', next_action: '', folder_path: '/tmp/p5' },
    { id: 'p6', name: '归档项目', team_id: 't1', priority: 'P0', status: 'archived', goal: '', next_action: '不应出现', folder_path: '/tmp/p6' }
  ];
  const tasks = [
    { id: 'k1', project_id: 'p1', title: '逾期待办', status: 'todo', priority: 'P1', due: '2026-12-27', goal: '修完逾期项', acceptance: '', created_at: '2026-12-01 10:00:00' },
    { id: 'k2', project_id: 'p1', title: '今天到期的进行中任务', status: 'doing', priority: 'P2', due: today, goal: '', acceptance: '点得动', created_at: '2026-12-02 10:00:00' },
    { id: 'k3', project_id: 'p3', title: '未来任务', status: 'todo', priority: 'P0', due: '2027-01-10', goal: '', acceptance: '', created_at: '2026-12-03 10:00:00' },
    { id: 'k4', project_id: 'p3', title: '已完成任务', status: 'done', priority: 'P0', due: '2026-12-01', goal: '', acceptance: '', created_at: '2026-12-04 10:00:00' },
    { id: 'k5', project_id: 'p4', title: '未分组任务', status: 'blocked', priority: 'P2', due: '', goal: '', acceptance: '', created_at: '2026-12-05 10:00:00' },
    { id: 'k6', project_id: 'p6', title: '归档项目任务', status: 'todo', priority: 'P0', due: '2026-12-01', goal: '', acceptance: '', created_at: '2026-12-06 10:00:00' },
    { id: 'k7', project_id: 'missing', title: '孤儿任务', status: 'todo', priority: 'P0', due: '2026-12-01', goal: '', acceptance: '', created_at: '2026-12-07 10:00:00' }
    ,{ id: 'k8', project_id: 'p1', title: '已归档任务', status: 'archived', priority: 'P0', due: '2026-12-01', goal: '', acceptance: '', created_at: '2026-12-08 10:00:00' }
  ];

  section('1. 团队分组与归属');
  const view = mywork.buildWorkView({ teams, projects, tasks, today });
  check('返回 3 个团队 + 1 个未分组', view.groups.length === 4, view.groups.map(g => g.name).join(','));
  const g1 = view.groups.find(g => g.id === 't1');
  check('团队只包含进行中/暂停项目，排除已归档项目', g1.project_count === 2 && g1.projects.every(p => p.id !== 'p6') && g1.projects.length === 2);
  check('空团队成员仍保留在分组中', !!view.groups.find(g => g.id === 't3' && g.project_count === 0));
  const gu = view.groups.find(g => g.is_ungrouped);
  check('未分组/失效归属项目进入未分组组', gu && gu.projects.length === 2 && gu.projects.some(p => p.id === 'p4') && gu.projects.some(p => p.id === 'p5'), gu && gu.projects.map(p => p.id).join(','));
  check('团队角色中文标签', g1.role_label === '负责人' && view.groups.find(g => g.id === 't2').role_label === '成员' && view.groups.find(g => g.id === 't3').role_label === '关注者');
  check('项目卡携带项目名与团队名', g1.projects.find(p => p.id === 'p1').team_name === '核心研发');
  check('待办任务按紧急度排序（逾期 > 今天到期 > 其他）', g1.projects.find(p => p.id === 'p1').pending_tasks.map(t => t.id).join(',') === 'k1,k2', g1.projects.find(p => p.id === 'p1').pending_tasks.map(t => t.id).join(','));
  check('已完成任务不进入待办列表但计入 done_count', view.groups.find(g => g.id === 't2').projects[0].done_count === 1 && view.groups.find(g => g.id === 't2').projects[0].pending_tasks.every(t => t.id !== 'k4'));
  check('归档项目与孤儿任务不进入任何分组', view.groups.every(g => g.projects.every(p => p.id !== 'p6')) && view.groups.every(g => g.projects.every(p => p.pending_tasks.every(t => t.id !== 'k6' && t.id !== 'k7'))));
  check('已归档任务不进入待办与推荐', view.groups.every(g => g.projects.every(p => p.pending_tasks.every(t => t.id !== 'k8'))) && view.recommendations.every(r => r.id !== 'k8'));

  section('2. 推荐排序与怎么做');
  const recs = view.recommendations;
  check('推荐列表包含待办任务与项目下一步（不含已完成/归档）', recs.some(r => r.key === 'task:k1') && recs.some(r => r.key === 'project:p1') && recs.every(r => r.id !== 'k4' && r.id !== 'p6' && r.id !== 'k6'), recs.map(r => r.key).join(','));
  check('逾期任务排在推荐第一位', recs[0].key === 'task:k1', recs[0].key + ' ' + recs[0].reason);
  check('逾期原因与优先级写入 reason', /已逾期 2 天/.test(recs[0].reason) && /P1/.test(recs[0].reason), recs[0].reason);
  check('今天到期且进行中的任务排在靠前位置', recs.findIndex(r => r.key === 'task:k2') < recs.findIndex(r => r.key === 'task:k3'), recs.map(r => r.key).join(','));
  check('任务 how 使用任务目标', recs.find(r => r.key === 'task:k1').how === '修完逾期项');
  check('任务缺目标时用验收标准兜底', recs.find(r => r.key === 'task:k2').how === '验收标准：点得动');
  const prep = recs.find(r => r.key === 'project:p1');
  check('项目下一步行动作为推荐并给出项目目标', prep && prep.kind === 'project' && prep.title === '先做推荐排序' && prep.how.indexOf('把工作台做出来') >= 0, JSON.stringify(prep));
  check('没有下一步/待办的项目不会产生推荐项', !recs.some(r => r.key === 'project:p2' || r.key === 'project:p4'));

  section('3. 统计');
  check('统计：团队数 / 项目数（排除归档）', view.stats.teamCount === 3 && view.stats.projectCount === 5, JSON.stringify(view.stats));
  check('统计：待办/待办状态/进行中/阻塞/逾期/今天到期', view.stats.pendingTasks === 4 && view.stats.todoTasks === 2 && view.stats.doingTasks === 1 && view.stats.blockedTasks === 1 && view.stats.overdueTasks === 1 && view.stats.dueTodayTasks === 1, JSON.stringify(view.stats));
  check('统计：已填写下一步的项目数', view.stats.nextActionCount === 2, String(view.stats.nextActionCount));
  check('空数据不抛错', (() => { const v = mywork.buildWorkView({ teams: [], projects: [], tasks: [], today }); return v.groups.length === 0 && v.recommendations.length === 0 && v.stats.projectCount === 0; })());

  console.log('\n==============================================');
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  console.log('==============================================');
  if (fail) { console.log(failures.join('\n')); process.exit(1); }
})().catch(e => { console.error(e); process.exit(2); });
