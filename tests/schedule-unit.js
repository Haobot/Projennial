#!/usr/bin/env node
/**
 * schedule-unit.js —— 团队/项目组串行·并行排期纯逻辑与接线测试（零依赖）
 * 运行：node tests/schedule-unit.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const schedule = require('../server/lib/schedule');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' -> ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' -> ' + detail : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }

const groupSerial = { id: 'g1', team_id: 't1', name: '串行组', schedule_mode: 'serial', parallel_limit: 5 };
const groupParallel = { id: 'g2', team_id: 't1', name: '并行组', schedule_mode: 'parallel', parallel_limit: 2 };
const groupUnlimited = { id: 'g3', team_id: 't2', name: '不限并发组', schedule_mode: 'parallel', parallel_limit: 0 };
const projects = [
  { id: 'p3', name: 'P3', group_id: 'g1', team_id: 't1', status: 'active', schedule_order: 3, schedule_enabled: '1', created_at: '2026-01-03 00:00:00' },
  { id: 'p1', name: 'P1', group_id: 'g1', team_id: 't1', status: 'active', schedule_order: 1, schedule_enabled: '1', created_at: '2026-01-01 00:00:00' },
  { id: 'p2', name: 'P2', group_id: 'g1', team_id: 't1', status: 'active', schedule_order: 2, schedule_enabled: '1', created_at: '2026-01-02 00:00:00' },
  { id: 'p0', name: 'P0', group_id: 'g1', team_id: 't1', status: 'active', schedule_order: 0, schedule_enabled: '1', created_at: '2026-01-00 00:00:00' },
  { id: 'paused', name: '暂停项目', group_id: 'g1', team_id: 't1', status: 'paused', schedule_order: 1, schedule_enabled: '1' },
  { id: 'archived', name: '归档项目', group_id: 'g1', team_id: 't1', status: 'archived', schedule_order: 1, schedule_enabled: '1' },
  { id: 'disabled', name: '关闭排期', group_id: 'g1', team_id: 't1', status: 'active', schedule_order: 1, schedule_enabled: '0' },
  { id: 'q1', name: 'Q1', group_id: 'g2', team_id: 't1', status: 'active', schedule_order: 1, schedule_enabled: '1' },
  { id: 'q2', name: 'Q2', group_id: 'g2', team_id: 't1', status: 'active', schedule_order: 2, schedule_enabled: '1' },
  { id: 'q3', name: 'Q3', group_id: 'g2', team_id: 't1', status: 'active', schedule_order: 3, schedule_enabled: '1' },
  { id: 'q4', name: 'Q4', group_id: 'g2', team_id: 't1', status: 'active', schedule_order: 4 },
  { id: 'r1', name: 'R1', group_id: 'g3', team_id: 't2', status: 'active', schedule_order: 1, schedule_enabled: '1' },
  { id: 'r2', name: 'R2', group_id: 'g3', team_id: 't2', status: 'active', schedule_order: 2, schedule_enabled: '1' }
];

section('1. 基础归一化');
check('serial / parallel 保持原值', schedule.normalizeMode('serial') === 'serial' && schedule.normalizeMode('parallel') === 'parallel');
check('未知模式回退 parallel', schedule.normalizeMode('xxx') === 'parallel' && schedule.normalizeMode('') === 'parallel');
check('并行上限负数归 0、超上限截 99', schedule.normalizeLimit(-3) === 0 && schedule.normalizeLimit(999) === 99 && schedule.normalizeLimit('2') === 2);
check('schedule_enabled 空值视为参与、0/false 视为不参与',
  schedule.scheduleEnabled({}) === true && schedule.scheduleEnabled({ schedule_enabled: '' }) === true &&
  schedule.scheduleEnabled({ schedule_enabled: '1' }) === true && schedule.scheduleEnabled({ schedule_enabled: '0' }) === false &&
  schedule.scheduleEnabled({ schedule_enabled: 0 }) === false && schedule.scheduleEnabled({ schedule_enabled: false }) === false);

section('2. 串行排期');
const plan1 = schedule.buildGroupPlan(groupSerial, projects);
check('串行：每批 1 个项目', plan1.waves.length === 4 && plan1.waves.every(w => w.length === 1), JSON.stringify(plan1.waves.map(w => w.length)));
check('串行：按 schedule_order 升序，未填顺序排在最后', plan1.waves.map(w => w[0].id).join(',') === 'p1,p2,p3,p0', plan1.waves.map(w => w[0].id).join(','));
check('暂停 / 归档 / 关闭排期的项目被跳过', plan1.total === 4 && plan1.skipped.length === 3 && plan1.skipped.some(x => x.id === 'paused' && x.reason === 'paused') && plan1.skipped.some(x => x.id === 'archived' && x.reason === 'archived') && plan1.skipped.some(x => x.id === 'disabled' && x.reason === 'disabled'));
check('串行模式即使 parallel_limit=5 并发也固定为 1', plan1.effective_concurrency === 1 && plan1.parallel_limit === 0 && plan1.schedule_mode === 'serial');

section('3. 并行排期');
const plan2 = schedule.buildGroupPlan(groupParallel, projects);
check('并行 limit=2：4 个项目分为 2+2 两批', plan2.waves.length === 2 && plan2.waves[0].length === 2 && plan2.waves[1].length === 2, JSON.stringify(plan2.waves.map(w => w.map(x => x.id))));
check('并行：按顺序排列 q1..q4', plan2.waves.map(w => w.map(x => x.id).join(',')).join('|') === 'q1,q2|q3,q4');
check('并行：有效并发 = min(limit, 项目数)', plan2.effective_concurrency === 2 && plan2.parallel_limit === 2);
const plan3 = schedule.buildGroupPlan(groupUnlimited, projects);
check('并行 limit=0：全部项目同一批', plan3.waves.length === 1 && plan3.waves[0].length === 2);
check('并行 limit=0：有效并发 = 参与项目数', plan3.effective_concurrency === 2);

section('4. 团队汇总');
const plans = schedule.buildTeamPlans([
  { id: 't2', name: '团队二', created_at: '2026-01-02 00:00:00' },
  { id: 't1', name: '团队一', created_at: '2026-01-01 00:00:00' }
], [groupParallel, groupSerial, groupUnlimited], projects);
check('按团队汇总所有团队及项目组', plans.length === 2 && plans[0].team_id === 't1' && plans[0].groups.length === 2 && plans[1].groups.length === 1);
const gotPlan = schedule.buildTeamPlans([{ id: 't1', name: '团队一' }], [groupSerial], projects);
check('只返回所选团队对应的项目组排期', gotPlan.length === 1 && gotPlan[0].groups.length === 1 && gotPlan[0].groups[0].group_id === 'g1');

section('5. 前后端接线检查');
const app = fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'web', 'theme.css'), 'utf8');
const api = fs.readFileSync(path.join(ROOT, 'server', 'routes', 'api.js'), 'utf8');
const store = fs.readFileSync(path.join(ROOT, 'server', 'lib', 'store.js'), 'utf8');
const i18n = require(path.join(ROOT, 'web', 'i18n-en.js'));
check('数据表含 project_groups 且 projects 含 team_id/group_id/schedule 字段', store.includes('project_groups:') && store.includes("'group_id', 'schedule_enabled', 'schedule_order'"));
check('API 含项目组 CRUD 与排期 plan/run 路由', api.includes("pathname === '/api/groups'") && api.includes("pathname === '/api/schedule/plan'") && api.includes("pathname === '/api/schedule/run'"));
check('项目接口校验团队/项目组归属并回传 group_name/schedule_mode', api.includes('resolveProjectOrg') && api.includes('group_name: g ?') && api.includes('schedule_mode: g ?'));
check('项目页含团队→项目组→项目三层渲染与排期预览', app.includes('groupScheduleSummary') && app.includes('data-group-run') && app.includes('data-team-add-group') && app.includes('团队与项目组'));
check('项目编辑弹窗含所属项目组 / 排期顺序 / 参与排期字段', app.includes('id="p_group"') && app.includes('id="p_sched_order"') && app.includes('id="p_sched_enabled"'));
check('团队管理弹窗可新增/编辑/删除项目组并调整项目归属', app.includes('data-tm-group-add') && app.includes('data-tm-group-edit') && app.includes('data-tm-group-del') && app.includes('data-tm-assign-group'));
check('点击「按排期运行」调用 /api/schedule/run', app.includes("api('/api/schedule/run'"));
check('表单与卡片样式已补充', css.includes('.team-board') && css.includes('.group-board') && css.includes('.group-plan') && css.includes('.tm-project-controls'));
check('新增界面文案已提供英文翻译', i18n.translate('团队与项目组') !== '团队与项目组' && i18n.translate('串行排期') === 'Serial' && i18n.translate('并行排期') === 'Parallel');

console.log('\n==============================================');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
console.log('==============================================');
if (fail) { console.log(failures.join('\n')); process.exit(1); }
