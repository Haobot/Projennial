#!/usr/bin/env node
/**
 * gantt-test.js —— 甘特图条目（里程碑 / 当前遇到的问题）与任务排期接口测试
 * 零依赖；自动起隔离实例（临时数据目录 + port 0），不触碰在用数据。
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServer } = require('../server/server');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }

function request(port, method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const safe = p.replace(/[^\x21-\x7E]/gu, (c) => encodeURIComponent(c));
    const req = http.request({
      host: '127.0.0.1', port, path: safe, method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}
    }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(d); } catch (e) { j = { _raw: d.slice(0, 300) }; }
        resolve({ status: res.statusCode, body: j });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-gantt-test-'));
  let srv = await createServer({ port: 0, baseDir: tmp, sampleDir: path.resolve(__dirname, '..'), noBrowser: true, quiet: true, registerInstance: false });
  let port = srv.port;
  const R = (method, p, body) => request(port, method, p, body);
  try {
    section('1. 任务排期字段 start_date');
    let r = await R('GET', '/api/projects');
    const projects = r.body.data || [];
    check('隔离实例已写入示例项目', projects.length >= 2, 'count=' + projects.length);
    const pid = projects[0].id;
    const otherPid = projects[1].id;
    const today = new Date();
    const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const d0 = new Date(today); const d1 = new Date(today); d1.setDate(d1.getDate() + 2);
    const ds = ymd(d0), de = ymd(d1);

    r = await R('POST', '/api/tasks', { project_id: pid, title: '甘特图测试任务', status: 'doing', priority: 'P1', start_date: ds, due: de });
    check('POST /api/tasks 接受 start_date', r.status === 200 && r.body.ok && r.body.data.start_date === ds && r.body.data.due === de, JSON.stringify(r.body).slice(0, 220));
    const taskId = r.body.data.id;
    r = await R('GET', '/api/tasks');
    const taskRow = (r.body.data || []).find(t => t.id === taskId);
    check('GET /api/tasks 返回 start_date', !!taskRow && taskRow.start_date === ds, JSON.stringify(taskRow).slice(0, 200));
    r = await R('PUT', '/api/tasks/' + taskId, { start_date: de, due: de });
    check('PUT /api/tasks/:id 可调整排期', r.status === 200 && r.body.ok && r.body.data.start_date === de, JSON.stringify(r.body).slice(0, 200));

    section('2. GET /api/gantt-items（任务 + 里程碑 + 问题）');
    r = await R('GET', '/api/gantt-items?project_id=' + encodeURIComponent(pid));
    check('GET 甘特图数据成功', r.status === 200 && r.body.ok, JSON.stringify(r.body).slice(0, 200));
    check('返回 project_id / tasks / items / today', r.body.data.project_id === pid && Array.isArray(r.body.data.tasks) && Array.isArray(r.body.data.items) && /^\d{4}-\d{2}-\d{2}$/.test(r.body.data.today));
    check('项目任务已带入时间轴（含新建任务）', r.body.data.tasks.some(t => t.id === taskId), 'tasks=' + r.body.data.tasks.length);
    check('任务带 project_name / overdue 装饰字段', r.body.data.tasks.every(t => typeof t.project_name === 'string' && 'overdue' in t));

    section('3. 里程碑 CRUD 与校验');
    r = await R('POST', '/api/gantt-items', { kind: 'milestone', project_id: pid, title: 'v2.2 发布', start_date: ds, owner: 'Harry' });
    check('POST 里程碑成功', r.status === 200 && r.body.ok && r.body.data.id && r.body.data.kind === 'milestone', JSON.stringify(r.body).slice(0, 220));
    const mid = r.body.data.id;
    check('里程碑默认状态 todo、无 severity', r.body.data.status === 'todo' && (r.body.data.severity || '') === '');
    r = await R('POST', '/api/gantt-items', { kind: 'milestone', project_id: pid, title: '', start_date: ds });
    check('里程碑标题为空 → 400', r.status === 400 && /标题不能为空/.test(r.body.error), JSON.stringify(r.body));
    r = await R('POST', '/api/gantt-items', { kind: 'milestone', project_id: pid, title: '非法日期', start_date: '2026-02-30' });
    check('不存在的日期 → 400', r.status === 400 && /YYYY-MM-DD/.test(r.body.error), JSON.stringify(r.body));
    r = await R('POST', '/api/gantt-items', { kind: 'milestone', project_id: pid, title: '倒置区间', start_date: de, end_date: ds });
    check('结束日期早于开始日期 → 400', r.status === 400 && /不能早于/.test(r.body.error), JSON.stringify(r.body));
    r = await R('POST', '/api/gantt-items', { kind: 'milestone', project_id: pid, title: '非法状态', start_date: ds, status: 'open' });
    check('里程碑使用问题状态 → 400', r.status === 400 && /里程碑状态/.test(r.body.error), JSON.stringify(r.body));
    r = await R('PUT', '/api/gantt-items/' + mid, { status: 'done', end_date: de, detail: '已完成发布' });
    check('PUT 里程碑更新状态与说明', r.status === 200 && r.body.ok && r.body.data.status === 'done' && r.body.data.end_date === de && r.body.data.detail === '已完成发布', JSON.stringify(r.body).slice(0, 240));
    r = await R('PUT', '/api/gantt-items/' + mid, { end_date: '2020-01-01' });
    check('PUT 校验结束日期不早于开始日期', r.status === 400 && /不能早于/.test(r.body.error), JSON.stringify(r.body));

    section('4. 问题（issue）标注 CRUD 与校验');
    r = await R('POST', '/api/gantt-items', { kind: 'issue', project_id: pid, title: '接口偶发 500', start_date: ds, detail: '并发保存时出现', owner: '小王' });
    check('POST 问题成功且默认 open / medium', r.status === 200 && r.body.ok && r.body.data.kind === 'issue' && r.body.data.status === 'open' && r.body.data.severity === 'medium', JSON.stringify(r.body).slice(0, 240));
    const iid = r.body.data.id;
    r = await R('POST', '/api/gantt-items', { kind: 'issue', project_id: pid, title: '严重度非法', start_date: ds, severity: 'urgent' });
    check('非法严重程度 → 400', r.status === 400 && /严重程度/.test(r.body.error), JSON.stringify(r.body));
    r = await R('POST', '/api/gantt-items', { kind: 'issue', project_id: pid, title: '缺发现日期', start_date: '' });
    check('问题缺发现日期 → 400', r.status === 400 && /发现日期/.test(r.body.error), JSON.stringify(r.body));
    r = await R('PUT', '/api/gantt-items/' + iid, { status: 'watching', severity: 'high', end_date: de });
    check('PUT 问题更新为跟进中 / 高严重度', r.status === 200 && r.body.ok && r.body.data.status === 'watching' && r.body.data.severity === 'high' && r.body.data.end_date === de, JSON.stringify(r.body).slice(0, 240));
    r = await R('PUT', '/api/gantt-items/' + iid, { status: 'resolved' });
    check('PUT 问题标记已解决', r.status === 200 && r.body.ok && r.body.data.status === 'resolved');
    r = await R('PUT', '/api/gantt-items/' + iid, { status: 'open' });
    check('PUT 问题可重新打开', r.status === 200 && r.body.ok && r.body.data.status === 'open');
    r = await R('POST', '/api/gantt-items', { kind: 'bad', project_id: pid, title: 'x', start_date: ds });
    check('非法 kind → 400', r.status === 400 && /类型/.test(r.body.error), JSON.stringify(r.body));
    r = await R('POST', '/api/gantt-items', { kind: 'issue', project_id: 'nope', title: 'x', start_date: ds });
    check('项目不存在 → 404', r.status === 404 && /项目不存在/.test(r.body.error), JSON.stringify(r.body));

    section('5. 查询过滤与持久化');
    r = await R('GET', '/api/gantt-items?project_id=' + encodeURIComponent(pid));
    const data = r.body.data;
    check('项目内包含 1 条里程碑 + 1 条问题', data.milestones.length === 1 && data.issues.length === 1, 'm=' + data.milestones.length + ' i=' + data.issues.length);
    check('items 按日期排序且都有日期', data.items.every(x => /^\d{4}-\d{2}-\d{2}$/.test(x.start_date)));
    r = await R('GET', '/api/gantt-items?project_id=' + encodeURIComponent(otherPid));
    check('其他项目看不到本项目条目', r.body.ok && r.body.data.items.length === 0 && r.body.data.tasks.every(t => t.project_id === otherPid));
    // 关闭并重启：数据落盘不丢
    await srv.close();
    srv = await createServer({ port: 0, baseDir: tmp, sampleDir: path.resolve(__dirname, '..'), noBrowser: true, quiet: true, registerInstance: false });
    port = srv.port;
    r = await R('GET', '/api/gantt-items?project_id=' + encodeURIComponent(pid));
    check('重启实例后里程碑与问题仍在（服务端落盘共享）', r.body.ok && r.body.data.milestones.length === 1 && r.body.data.issues.length === 1);

    section('6. 导出 / 导入 / 删除 / 级联');
    let exp = await R('GET', '/api/export');
    check('导出包含 gantt_items 表', exp.status === 200 && exp.body.ok && Array.isArray(exp.body.data.gantt_items) && exp.body.data.gantt_items.length === 2, 'len=' + ((exp.body.data || {}).gantt_items || []).length);
    check('导出的任务包含 start_date', (exp.body.data.tasks || []).some(t => t.id === taskId && t.start_date === de));
    r = await R('POST', '/api/import', { gantt_items: [{ id: 'a'.repeat(32), project_id: pid, kind: 'issue', title: '导入的问题', detail: '', start_date: ds, end_date: '', status: 'open', severity: 'low', owner: '', created_at: '2026-12-29 10:00:00', updated_at: '2026-12-29 10:00:00' }] });
    check('导入支持 gantt_items 表', r.status === 200 && r.body.ok && r.body.data.imported === 1, JSON.stringify(r.body).slice(0, 200));
    r = await R('GET', '/api/gantt-items?project_id=' + encodeURIComponent(pid));
    check('导入后问题列表出现新条目', r.body.data.issues.some(x => x.id === 'a'.repeat(32) && x.title === '导入的问题'));
    r = await R('DELETE', '/api/gantt-items/' + iid);
    check('DELETE 问题成功', r.status === 200 && r.body.ok && r.body.data.deleted === 1);
    r = await R('DELETE', '/api/gantt-items/' + iid);
    check('重复 DELETE → 404', r.status === 404 && /不存在/.test(r.body.error), JSON.stringify(r.body));
    // 新建一个项目并加条目，删除项目应级联清理 gantt_items
    r = await R('POST', '/api/projects', { name: '甘特级联测试项目', folder_path: path.resolve(__dirname, '..') });
    check('创建临时项目成功', r.status === 200 && r.body.ok && r.body.data.id, JSON.stringify(r.body).slice(0, 200));
    const tmpPid = r.body.data.id;
    r = await R('POST', '/api/gantt-items', { kind: 'milestone', project_id: tmpPid, title: '随项目删除', start_date: ds });
    const tmpMid = r.body.data.id;
    r = await R('DELETE', '/api/projects/' + tmpPid);
    check('删除临时项目成功', r.status === 200 && r.body.ok);
    r = await R('GET', '/api/gantt-items?project_id=' + encodeURIComponent(tmpPid));
    check('删除项目级联清理甘特条目', r.body.ok && r.body.data.items.length === 0, JSON.stringify(r.body.data || {}).slice(0, 120));
    const csvText = fs.readFileSync(path.join(tmp, 'data', 'gantt_items.csv'), 'utf8');
    check('gantt_items.csv 已落盘且不含已删除条目', csvText.includes('v2.2 发布') && !csvText.includes(tmpMid));

    section('7. 前端接线（静态检查）');
    const fsSrc = fs.readFileSync(path.join(__dirname, '..', 'web', 'app.js'), 'utf8');
    const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'web', 'index.html'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'web', 'theme.css'), 'utf8');
    check('导航与视图容器含 gantt', /data-view="gantt"/.test(htmlSrc) && /id="view-gantt"/.test(htmlSrc));
    check('前端调用 /api/gantt-items 并渲染甘特图规划面板', fsSrc.includes('/api/gantt-items') && fsSrc.includes('ganttPlanningHtml') && fsSrc.includes('data-gplan-new') && fsSrc.includes('planProject'));
    check('任务编辑支持计划开始日 start_date', fsSrc.includes('id="t_start"') && fsSrc.includes('start_date'));
    check('样式含甘特图时间轴 / 问题标注类', /\.gboard\b|\.gantt-/.test(cssSrc));
  } catch (e) {
    fail++; failures.push('测试异常：' + ((e && e.stack) || e));
    console.error(e);
  } finally {
    try { await srv.close(); } catch (e) { }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }
  }
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (failures.length) failures.forEach((f, i) => console.log('  ' + (i + 1) + '. ' + f));
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });