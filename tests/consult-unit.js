#!/usr/bin/env node
/**
 * tests/consult-unit.js —— 项目状态咨询问答测试（零依赖）
 *
 * 覆盖：
 *   1. 纯函数：问题主题识别（中 / 英 / 多主题 / 整体）、项目解析优先级、
 *      进展 / 阻力点 / 里程碑 / 潜在风险 四类回答、数据缺失时不编造、英文回答、
 *      错误输入（空问题 / 超长 / 无效项目 / 无项目）；
 *   2. 隔离实例端到端：POST /api/consult 从真实 CSV 数据回答、点名称呼项目优先、
 *      请求只读（不新增数据）、参数校验与 404。
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const consult = require('../server/lib/consult');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }

const NOW = new Date(2026, 11, 29, 11, 0, 0); // 2026-12-29 11:00:00 本地时间

function fixture() {
  return {
    projects: [
      {
        id: 'p1', name: '项目甲', status: 'active', priority: 'P0',
        goal: '完成状态咨询入口', next_action: '补齐回归测试',
        health: 55, health_label: '需关注',
        auto_summary: '最近改动集中在 consult.js；工作区干净；健康度 55（需关注）。',
        last_scan_at: '2026-12-29 09:00:00', last_commit_at: '2026-12-20 10:00:00',
        last_commit_msg: 'feat: 完成咨询接口', branch: 'main',
        dirty_count: 2, ahead: 1, behind: 3, is_git: 1, path_valid: 1,
        file_count: 120, code_lines: 8000, updated_at: '2026-12-29 09:00:00',
        created_at: '2026-12-01 09:00:00'
      },
      {
        id: 'p2', name: 'Projennial · 第二个项目', status: 'paused', priority: 'P2',
        goal: '', next_action: '', updated_at: '2026-12-28 09:00:00', created_at: '2026-12-01 09:00:00'
      }
    ],
    tasks: [
      { id: 't1', project_id: 'p1', title: '修复阻塞任务', status: 'blocked', priority: 'P0', due: '2026-12-27' },
      { id: 't2', project_id: 'p1', title: '里程碑任务', status: 'todo', priority: 'P1', due: '2026-12-31' },
      { id: 't3', project_id: 'p1', title: '已完成任务', status: 'done', priority: 'P1', completed_at: '2026-12-28 12:00:00' },
      { id: 't4', project_id: 'p1', title: '逾期任务', status: 'doing', priority: 'P1', due: '2026-12-25' },
      { id: 't5', project_id: 'p1', title: '历史归档任务', status: 'archived', priority: 'P2', completed_at: '2026-11-20 12:00:00' },
      { id: 't6', project_id: 'p2', title: '另一项目的任务', status: 'blocked', priority: 'P0', due: '2026-12-01' }
    ],
    commits: [
      { project_id: 'p1', date: '2026-12-20 10:00:00', message: 'feat: 完成咨询接口' },
      { project_id: 'p1', date: '2026-12-28 10:00:00', message: 'fix: 修复边界情况' },
      { project_id: 'p2', date: '2026-12-28 10:00:00', message: 'p2 commit' }
    ],
    scans: [
      { project_id: 'p1', scanned_at: '2026-12-29 09:00:00', summary: '最近改动集中在 consult.js' }
    ],
    analyses: [
      { project_id: 'p1', status: 'done', score: 72, updated_at: '2026-12-28 10:00:00', risks: '["安全评估待补"]' }
    ],
    featureQueue: [
      { project_id: 'p1', status: 'confirmed' },
      { project_id: 'p1', status: 'draft' }
    ]
  };
}

function healthyFixture() {
  return {
    projects: [{
      id: 'hp', name: '健康项目', status: 'active', priority: 'P1',
      goal: '保持稳定', next_action: '继续小步迭代',
      health: 92, health_label: '健康', auto_summary: '近期有提交，工作区干净，无逾期任务。',
      last_scan_at: '2026-12-29 10:00:00', last_commit_at: '2026-12-29 09:00:00',
      last_commit_msg: 'chore: 日常维护', branch: 'main',
      dirty_count: 0, ahead: 0, behind: 0, is_git: 1, path_valid: 1,
      file_count: 10, code_lines: 500, updated_at: '2026-12-29 10:00:00', created_at: '2026-12-01 09:00:00'
    }],
    tasks: [
      { id: 'h1', project_id: 'hp', title: '已排期任务', status: 'todo', priority: 'P1', due: '2027-01-05' }
    ],
    commits: [{ project_id: 'hp', date: '2026-12-29 09:00:00', message: 'chore: 日常维护' }],
    scans: [{ project_id: 'hp', scanned_at: '2026-12-29 10:00:00' }],
    analyses: [{ project_id: 'hp', status: 'done', score: 90, updated_at: '2026-12-28 10:00:00', risks: '[]' }],
    featureQueue: []
  };
}

(async () => {
  section('1. 问题主题识别');
  check('整体询问（无关键词）→ 四个主题 + overview',
    (() => { const r = consult.classifyQuestion('帮我整体评估一下'); return r.overview && r.focus.join(',') === 'progress,blockers,milestones,risks'; })());
  check('进展问题 → progress', consult.classifyQuestion('这个项目目前的进展如何？').focus.join(',') === 'progress');
  check('阻力问题 → blockers', consult.classifyQuestion('现在卡在哪里？有什么阻力？').focus.indexOf('blockers') >= 0);
  check('里程碑问题 → milestones（不再被“最近”误判为进展）', consult.classifyQuestion('最近的里程碑是什么？').focus.join(',') === 'milestones');
  check('风险问题 → risks', consult.classifyQuestion('有哪些潜在风险？').focus.join(',') === 'risks');
  check('多主题问题 → 按固定顺序返回', consult.classifyQuestion('进展和风险怎么样？').focus.join(',') === 'progress,risks');
  check('“问题”同时关注阻力点与风险', consult.classifyQuestion('现在有什么问题？').focus.join(',') === 'blockers,risks');
  check('英文问题识别', consult.classifyQuestion('What are the progress and risks?').focus.join(',') === 'progress,risks');
  check('英文 milestones 识别', consult.classifyQuestion('Any upcoming milestones?').focus.join(',') === 'milestones');

  section('2. 项目解析优先级');
  const projects = fixture().projects;
  check('显式 project_id 命中', consult.resolveProject(projects, { question: '进展如何', projectId: 'p2' }).matchedBy === 'requested');
  check('问题点名的项目优先于显式选择',
    (() => { const r = consult.resolveProject(projects, { question: '第二个项目最近怎么样', projectId: 'p1' }); return r.project.id === 'p2' && r.matchedBy === 'mention'; })());
  check('“Projennial · 第二个项目”的分段别名可命中', consult.resolveProject(projects, { question: 'Projennial 第二个项目？' }).project.id === 'p2');
  check('未点名时用热点项目', consult.resolveProject(projects, { question: '进展如何', hotProjectId: 'p2' }).project.id === 'p2');
  check('都没有时回退第一个项目', consult.resolveProject(projects, { question: '进展如何' }).project.id === 'p1');
  check('无效 project_id 返回 404（不静默换项目）',
    (() => { const r = consult.resolveProject(projects, { question: '进展如何', projectId: 'missing' }); return !r.project && r.code === 404; })());

  section('3. 四类回答（完整数据）');
  const full = consult.ask(fixture(), { question: '整体评估一下这个项目', projectId: 'p1', now: NOW });
  check('ask 成功返回', full.ok === true, JSON.stringify(full).slice(0, 160));
  const d = full.data;
  check('返回四个固定章节（进展 / 阻力点 / 里程碑 / 潜在风险）',
    d.sections.length === 4 && d.sections.map(s => s.key).join(',') === 'progress,blockers,milestones,risks' &&
    d.sections.map(s => s.title).join('|') === '进展|阻力点|里程碑|潜在风险', d.sections.map(s => s.title).join('|'));
  check('overview 问题聚焦全部四个主题', d.overview === true && d.focus.length === 4);
  check('直接回答包含项目名与四类要点',
    d.answer.includes('项目甲') && d.answer.includes('健康度 55') && d.answer.includes('阻力点') && d.answer.includes('里程碑任务') && d.answer.includes('潜在风险'), d.answer);
  const progress = d.sections.find(s => s.key === 'progress');
  const blockers = d.sections.find(s => s.key === 'blockers');
  const milestones = d.sections.find(s => s.key === 'milestones');
  const risks = d.sections.find(s => s.key === 'risks');
  check('进展：健康度 / 完成任务（含归档）/ 最近扫描结论',
    progress.headline.includes('健康度 55') && progress.points.some(p => p.text.includes('任务：共 5 项，已完成 2 项')) &&
    progress.points.some(p => p.text.includes('最近扫描结论：最近改动集中在 consult.js')));
  check('进展：git 与提交信息来自项目数据',
    progress.points.some(p => p.text.includes('分支 main') && p.text.includes('feat: 完成咨询接口') && p.text.includes('近 7 天 1 次提交')));
  check('进展：目标队列状态统计', progress.points.some(p => p.text.includes('目标队列：共 2 项') && p.text.includes('已确认 1')));
  check('阻力点：阻塞任务 + 逾期任务 + 工作区/远端',
    blockers.headline.includes('发现 4 个阻力点') &&
    blockers.points.some(p => p.text.includes('阻塞任务：修复阻塞任务')) &&
    blockers.points.some(p => p.text.includes('逾期任务：逾期任务')) &&
    blockers.points.some(p => p.text.includes('工作区有 2 个未提交文件')) &&
    blockers.points.some(p => p.text.includes('落后远端 3 个提交')));
  check('里程碑：下一个到期节点按日期排序',
    milestones.headline.includes('下一个里程碑：里程碑任务') && milestones.headline.includes('2026-12-31') && milestones.headline.includes('还剩 2 天'), milestones.headline);
  check('里程碑：目标、下一步计划与已达成节点',
    milestones.points.some(p => p.text.includes('当前目标：完成状态咨询入口')) &&
    milestones.points.some(p => p.text.includes('下一步计划：补齐回归测试')) &&
    milestones.points.some(p => p.text.includes('已达成：已完成任务（2026-12-28）')));
  check('潜在风险：项目分析风险 + 派生风险（健康度 / 久未提交）',
    risks.headline.includes('发现') && risks.headline.includes('健康度 55') &&
    risks.points.some(p => p.text.includes('项目分析指出：安全评估待补')) &&
    risks.points.some(p => p.text.includes('健康度 55') && p.level === 'mid') &&
    risks.points.some(p => p.text.includes('9 天没有新提交')));
  check('风险点带等级（high/mid/low/info）', risks.points.every(p => ['high', 'mid', 'low', 'info'].includes(p.level)));
  check('数据依据包含项目档案 / 扫描 / 任务 / 提交 / 分析 / 目标队列',
    ['project', 'scan', 'tasks', 'commits', 'analysis', 'queue'].every(k => d.sources.some(s => s.key === k)));
  check('计数与数据一致', d.counts.tasks === 5 && d.counts.done === 2 && d.counts.blocked === 1 && d.counts.overdue === 2 &&
    d.counts.analysis_risks === 1 && d.counts.upcoming_milestones === 1, JSON.stringify(d.counts));
  check('generated_at 为本地时间字符串', d.generated_at === '2026-12-29 11:00:00', d.generated_at);
  check('项目元信息（健康度 / 匹配方式）', d.project.id === 'p1' && d.project.health === 55 && d.project.matched_by === 'requested');

  section('4. 定向问题与多主题');
  const riskOnly = consult.ask(fixture(), { question: '有哪些潜在风险？', projectId: 'p1', now: NOW }).data;
  check('风险问题 focus 仅 risks，直接回答围绕风险', riskOnly.focus.join(',') === 'risks' && riskOnly.focus_labels.join(',') === '潜在风险' && riskOnly.answer.includes('潜在风险') && !riskOnly.answer.includes('关于「项目甲」的进展'));
  check('风险问题仍返回完整四章节（整体视图）', riskOnly.sections.length === 4);
  const multi = consult.ask(fixture(), { question: '进展和里程碑怎么样', projectId: 'p1', now: NOW }).data;
  check('多主题 focus 与 answer 同时覆盖进展和里程碑', multi.focus.join(',') === 'progress,milestones' && multi.answer.includes('健康度 55') && multi.answer.includes('下一个里程碑'));
  check('章节 focus 标记正确', multi.sections.filter(s => s.focus).map(s => s.key).join(',') === 'progress,milestones');
  const named = consult.ask(fixture(), { question: '第二个项目整体情况', projectId: 'p1', now: NOW }).data;
  check('问题点名另一个项目时回答该项目（不受 project_id 影响）', named.project.id === 'p2' && named.project.matched_by === 'mention' && named.answer.includes('Projennial · 第二个项目'));
  check('另一个项目不串入 p1 的任务/风险', named.sections.find(s => s.key === 'progress').points.every(p => !p.text.includes('状态咨询')) && named.counts.tasks === 1);

  section('5. 无数据 / 健康项目 / 坏数据：不编造');
  const bare = consult.ask({ projects: [{ id: 'b1', name: '空项目', created_at: '2026-12-29 10:00:00' }], tasks: [], commits: [], scans: [], analyses: [], featureQueue: [] }, { question: '进展和风险怎么样', projectId: 'b1', now: NOW }).data;
  check('空项目：明确写尚未扫描 / 暂无数据，不虚构',
    bare.sections.find(s => s.key === 'progress').headline.includes('尚未扫描') &&
    bare.sections.find(s => s.key === 'progress').empty === true &&
    bare.sections.find(s => s.key === 'risks').points.some(p => p.text.includes('尚未扫描且没有项目分析记录')) &&
    !bare.answer.includes('健康度 '));
  check('空项目：里程碑提示暂无，并给出填写建议', bare.sections.find(s => s.key === 'milestones').headline.includes('尚未设置里程碑'));
  const healthy = consult.ask(healthyFixture(), { question: '有什么阻力和风险', projectId: 'hp', now: NOW }).data;
  check('健康项目：未发现明确阻力点', healthy.sections.find(s => s.key === 'blockers').headline.includes('当前未发现明确阻力点') && healthy.sections.find(s => s.key === 'blockers').empty === true);
  check('健康项目：风险为 0 并说明未触发提示', healthy.sections.find(s => s.key === 'risks').headline.includes('暂未发现明显潜在风险') && healthy.sections.find(s => s.key === 'risks').points.length === 1 && healthy.counts.risks === 0);
  check('健康项目：列出一个近期里程碑', healthy.sections.find(s => s.key === 'milestones').headline.includes('已排期任务') && healthy.sections.find(s => s.key === 'milestones').headline.includes('还剩 7 天'));
  const badJson = JSON.parse(JSON.stringify(fixture()));
  badJson.analyses[0].risks = 'not-json{{';
  const badRes = consult.ask(badJson, { question: '有什么风险', projectId: 'p1', now: NOW });
  check('分析 risks 不是合法 JSON 时不崩溃、跳过该来源', badRes.ok && badRes.data.counts.analysis_risks === 0);
  const badDates = fixture();
  badDates.tasks.push({ id: 'tx', project_id: 'p1', title: '坏日期任务', status: 'todo', priority: 'P0', due: '不是日期' });
  const badDateRes = consult.ask(badDates, { question: '里程碑', projectId: 'p1', now: NOW });
  check('任务坏日期不崩溃且不进入即将到期节点', badDateRes.ok && badDateRes.data.counts.upcoming_milestones === 1);

  section('6. 英文回答与参数校验');
  const en = consult.ask(fixture(), { question: 'What are the risks?', projectId: 'p1', now: NOW, lang: 'en' });
  check('英文：章节标题 / 焦点标签 / 回答均为英文', en.ok && en.data.focus_labels.join(',') === 'Potential risks' &&
    en.data.sections.map(s => s.title).join('|') === 'Progress|Blockers|Milestones|Potential risks' &&
    en.data.answer.startsWith('Regarding') && en.data.sections.find(s => s.key === 'progress').headline.includes('Health 55'));
  check('英文：项目数据原文（任务标题）保留不翻译', en.data.sections.find(s => s.key === 'milestones').points.some(p => p.text.includes('里程碑任务')));
  check('英文：健康度标签按语言本地化（不混中文标签）', en.data.project.health_label === 'Needs attention', en.data.project.health_label);
  check('空问题被拒绝', consult.ask(fixture(), { question: '   ', projectId: 'p1', now: NOW }).code === 400);
  check('超过 500 字符被拒绝', consult.ask(fixture(), { question: 'x'.repeat(501), projectId: 'p1', now: NOW }).code === 400);
  check('恰好 500 字符可通过', consult.ask(fixture(), { question: '进展'.repeat(250), projectId: 'p1', now: NOW }).ok === true);
  check('没有任何项目时明确报错', consult.ask({ projects: [] }, { question: '进展如何', now: NOW }).code === 400);
  check('无效项目 id 返回 404', consult.ask(fixture(), { question: '进展如何', projectId: 'nope', now: NOW }).code === 404);
  check('INVALID：未知 projectId 且问题点名项目时按点名项目回答（不误报 404）', consult.ask(fixture(), { question: '项目甲怎么样', projectId: 'nope', now: NOW }).ok === true);

  // ---------------- 隔离实例端到端 ----------------
  section('7. API 端到端（隔离实例 + 临时数据目录）');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-consult-test-'));
  let srv = null;
  try {
    const { createServer } = require('../server/server');
    srv = await createServer({
      baseDir: tmp, port: 0, host: '127.0.0.1', noBrowser: true, quiet: true,
      registerInstance: false,
      peerIdentityFile: path.join(tmp, 'identity.json'),
      peerPeersFile: path.join(tmp, 'peers.json'),
      ruleSyncHome: tmp, memoryHome: tmp
    });
    const req = (method, pth, body) => new Promise((resolve, reject) => {
      const data = body !== undefined ? Buffer.from(JSON.stringify(body)) : null;
      const r = http.request({
        host: '127.0.0.1', port: srv.port, path: pth, method,
        headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}
      }, (res) => {
        let out = '';
        res.on('data', (c) => out += c);
        res.on('end', () => { let j = null; try { j = JSON.parse(out); } catch (e) { j = { _raw: out.slice(0, 200) }; } resolve({ status: res.statusCode, body: j }); });
      });
      r.on('error', reject);
      if (data) r.write(data);
      r.end();
    });
    const today = '2026-12-29';
    const addDays = (n) => { const d = new Date(2026, 11, 29); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    let r = await req('POST', '/api/projects', { name: '咨询验证项目', folder_path: path.join(tmp, 'proj'), priority: 'P0' });
    check('创建验证项目', r.status === 200 && r.body.ok && !!r.body.data.id, JSON.stringify(r.body).slice(0, 160));
    const pid = r.body.data.id;
    await srv.app.store.update('projects', (x) => x.id === pid, {
      goal: '验证状态咨询回答', next_action: '补充端到端断言',
      health: 72, health_label: '一般', auto_summary: '扫描正常；健康度 72（一般）。',
      last_scan_at: today + ' 09:00:00', last_commit_at: today + ' 08:00:00', last_commit_msg: 'feat: 咨询入口实现',
      branch: 'main', dirty_count: 1, ahead: 0, behind: 2, is_git: 1, path_valid: 1,
      file_count: 88, code_lines: 5200, updated_at: today + ' 09:00:00'
    });
    await srv.app.store.append('tasks', [
      { id: 'ct1', project_id: pid, title: '支付回调阻塞', type: 'bug', priority: 'P0', status: 'blocked', due: addDays(-1) },
      { id: 'ct2', project_id: pid, title: '补迁移脚本', type: 'requirement', priority: 'P1', status: 'doing', due: addDays(-1) },
      { id: 'ct3', project_id: pid, title: '发布 v2.2', type: 'requirement', priority: 'P1', status: 'todo', due: addDays(3) },
      { id: 'ct4', project_id: pid, title: '完成需求梳理', type: 'requirement', priority: 'P1', status: 'done', completed_at: today + ' 10:00:00' },
      { id: 'ct5', project_id: pid, title: '历史任务', type: 'other', priority: 'P2', status: 'archived', completed_at: '2026-12-01 10:00:00' }
    ]);
    await srv.app.store.append('commits', [
      { id: 'cc1', project_id: pid, hash: 'abc1', short_hash: 'abc1', author: 'dev', date: today + ' 08:00:00', message: 'feat: 咨询入口实现' }
    ]);
    await srv.app.store.append('scans', [
      { id: 'cs1', project_id: pid, scanned_at: today + ' 09:00:00', trigger: 'manual', health: 72, summary: '扫描正常；健康度 72（一般）。' }
    ]);
    await srv.app.store.append('analyses', [
      { id: 'ca1', project_id: pid, status: 'done', score: 52, updated_at: today + ' 09:00:00', risks: '["依赖升级需复核","缺少回滚演练"]', suggestions: '[]' }
    ]);
    const beforeProjects = (await srv.app.store.read('projects')).length;
    const beforeTasks = (await srv.app.store.read('tasks')).length;
    const beforeAnalyses = (await srv.app.store.read('analyses')).length;

    r = await req('POST', '/api/consult', {});
    check('API：空问题返回 400 + 明确错误', r.status === 400 && r.body.ok === false && /请输入咨询问题/.test(String(r.body.error)), JSON.stringify(r.body));
    r = await req('POST', '/api/consult', { question: 'x'.repeat(501), project_id: pid });
    check('API：超过 500 字符返回 400', r.status === 400 && /500/.test(String(r.body.error)), JSON.stringify(r.body));
    r = await req('POST', '/api/consult', { question: '进展如何', project_id: 'not-exist' });
    check('API：无效 project_id 返回 404', r.status === 404 && /项目不存在/.test(String(r.body.error)), JSON.stringify(r.body));
    r = await req('POST', '/api/consult', { question: '这个项目有什么阻力和风险？', project_id: pid });
    check('API：POST /api/consult 返回 200 与四章节', r.status === 200 && r.body.ok === true && r.body.data.sections.length === 4, JSON.stringify(r.body).slice(0, 200));
    const res = r.body.data;
    check('API：问题聚焦阻力点与风险', res.focus.join(',') === 'blockers,risks' && res.overview === false);
    check('API：回答来自真实任务数据（阻塞 / 逾期 / 里程碑）',
      res.sections.find(s => s.key === 'blockers').points.some(p => p.text.includes('支付回调阻塞')) &&
      res.sections.find(s => s.key === 'blockers').points.some(p => p.text.includes('补迁移脚本')) &&
      res.sections.find(s => s.key === 'milestones').points.some(p => p.text.includes('发布 v2.2')), JSON.stringify(res.sections).slice(0, 300));
    check('API：风险包含项目分析结果与派生风险（低评分）',
      res.sections.find(s => s.key === 'risks').points.some(p => p.text.includes('依赖升级需复核')) &&
      res.sections.find(s => s.key === 'risks').points.some(p => p.text.includes('缺少回滚演练')) &&
      res.sections.find(s => s.key === 'risks').points.some(p => p.text.includes('项目分析综合评分 52')) &&
      res.counts.analysis_risks === 2, JSON.stringify(res.sections.find(s => s.key === 'risks')));
    check('API：进展包含健康度 / 完成任务数（含归档）',
      res.sections.find(s => s.key === 'progress').headline.includes('健康度 72') &&
      res.sections.find(s => s.key === 'progress').points.some(p => p.text.includes('任务：共 5 项，已完成 2 项')));
    check('API：数据依据与计数返回', res.sources.length >= 5 && res.counts.tasks === 5 && res.counts.done === 2 && res.counts.blocked === 1 && res.counts.upcoming_milestones === 1);

    // 热点项目设成别的项目，验证“问题里点名项目”优先
    const others = (await req('GET', '/api/projects')).body.data.filter(p => p.id !== pid);
    if (others.length) await req('POST', '/api/settings', { hot_project_id: others[0].id });
    r = await req('POST', '/api/consult', { question: '咨询验证项目最近有什么里程碑？' });
    check('API：未传 project_id 时按问题里的项目名解析（优先于热点项目）',
      r.status === 200 && r.body.ok && r.body.data.project.id === pid && r.body.data.project.matched_by === 'mention' &&
      r.body.data.focus.indexOf('milestones') >= 0 && r.body.data.answer.includes('发布 v2.2'), JSON.stringify(r.body.data && r.body.data.project));

    r = await req('POST', '/api/consult', { question: '整体评估一下', project_id: pid });
    check('API：整体询问返回 overview=true 与四主题', r.status === 200 && r.body.data.overview === true && r.body.data.focus.length === 4 && r.body.data.answer.includes('为你梳理'));

    r = await req('POST', '/api/consult', { question: 'What are the risks?', project_id: pid, lang: 'en' });
    check('API：lang=en 返回英文回答', r.status === 200 && r.body.data.lang === 'en' && r.body.data.sections[3].title === 'Potential risks' && /^Regarding/.test(r.body.data.answer), JSON.stringify(r.body.data && r.body.data.answer).slice(0, 160));
    check('API：lang=en 风险包含 Project analysis notes / score',
      r.body.data.sections.find(s => s.key === 'risks').points.some(p => p.text.includes('Project analysis notes')) &&
      r.body.data.sections.find(s => s.key === 'risks').points.some(p => p.text.includes('Project analysis score is 52')));

    // 只读校验：咨询不写任何表
    const afterProjects = (await srv.app.store.read('projects')).length;
    const afterTasks = (await srv.app.store.read('tasks')).length;
    const afterAnalyses = (await srv.app.store.read('analyses')).length;
    check('API：咨询只读，不新增任何业务记录', afterProjects === beforeProjects && afterTasks === beforeTasks && afterAnalyses === beforeAnalyses,
      JSON.stringify({ beforeProjects, afterProjects, beforeTasks, afterTasks, beforeAnalyses, afterAnalyses }));
    check('API：导出接口保持可用（无新增表结构依赖）', (await req('GET', '/api/export')).body.ok === true);
  } catch (e) {
    check('端到端测试未抛异常', false, (e && e.stack) || String(e));
  } finally {
    try { if (srv) await srv.close(); } catch (e) { }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }
  }

  console.log('\n==============================================');
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  console.log('==============================================');
  if (failures.length) { console.log('\n失败明细：'); failures.forEach((f, i) => console.log('  ' + (i + 1) + '. ' + f)); }
  process.exit(fail > 0 ? 1 : 0);
})().catch((e) => { console.error('测试脚本异常：', e); process.exit(1); });
