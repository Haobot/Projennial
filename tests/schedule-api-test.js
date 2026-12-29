#!/usr/bin/env node
/**
 * schedule-api-test.js —— 团队 / 项目组 / 串行·并行排期 API 集成测试（独立临时实例，零依赖）
 * 运行：node tests/schedule-api-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createServer } = require('../server/server');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' -> ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' -> ' + detail : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }

(async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-sched-api-'));
  const projDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-sched-proj-'));
  fs.writeFileSync(path.join(projDir, 'README.md'), '# test project\n', 'utf8');
  const inst = await createServer({
    port: 0, baseDir, configDir: baseDir, sampleDir: projDir, noBrowser: true, quiet: true,
    peerIdentityFile: path.join(baseDir, 'identity.json'), peerPeersFile: path.join(baseDir, 'peers.json')
  });
  const port = inst.port;
  const req = (method, p, body) => new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const r = http.request({
      host: '127.0.0.1', port, path: p, method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}
    }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(d) }); } catch (e) { resolve({ status: res.statusCode, body: { raw: d.slice(0, 300) } }); } });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
  try {
    section('1. 团队与项目组创建/校验');
    let r = await req('POST', '/api/teams', { name: '研发团队', role: 'owner' });
    check('创建团队成功', r.status === 200 && r.body.ok && !!r.body.data.id, JSON.stringify(r.body).slice(0, 160));
    const teamA = r.body.data.id;
    r = await req('POST', '/api/teams', { name: '运营团队', role: 'member' });
    const teamB = r.body.data.id;
    check('可创建多个团队', !!teamB && teamB !== teamA);
    r = await req('POST', '/api/teams', { name: '研发团队' });
    check('同团队名被拒绝（409）', r.status === 409 && r.body.ok === false);

    r = await req('POST', '/api/groups', { team_id: teamA, name: '串行交付组', schedule_mode: 'serial' });
    check('团队下创建串行项目组', r.status === 200 && r.body.ok && r.body.data.schedule_mode === 'serial' && r.body.data.team_id === teamA, JSON.stringify(r.body).slice(0, 200));
    const gSerial = r.body.data.id;
    r = await req('POST', '/api/groups', { team_id: teamA, name: '并行实验组', schedule_mode: 'parallel', parallel_limit: 2 });
    check('同一团队下创建第二个并行项目组', r.status === 200 && r.body.ok && r.body.data.schedule_mode === 'parallel' && Number(r.body.data.parallel_limit) === 2, JSON.stringify(r.body).slice(0, 200));
    const gParallel = r.body.data.id;
    r = await req('POST', '/api/groups', { team_id: teamB, name: '串行交付组', schedule_mode: 'parallel' });
    check('不同团队可创建同名项目组', r.status === 200 && r.body.ok, JSON.stringify(r.body).slice(0, 160));
    const gB = r.body.data.id;
    r = await req('POST', '/api/groups', { team_id: teamA, name: '串行交付组' });
    check('同一团队下同名项目组被拒绝（409）', r.status === 409 && r.body.ok === false);
    r = await req('POST', '/api/groups', { team_id: 'not-exist', name: '无主组' });
    check('项目组所属团队不存在被拒绝', r.status === 400 && r.body.ok === false);
    r = await req('POST', '/api/groups', { team_id: teamA, name: '非法模式组', schedule_mode: 'random' });
    check('非法排期模式被拒绝', r.status === 400 && r.body.ok === false);
    r = await req('POST', '/api/groups', { team_id: teamA, name: '负上限组', parallel_limit: -2 });
    check('负数并行上限被拒绝', r.status === 400 && r.body.ok === false);
    r = await req('POST', '/api/groups', { team_id: teamA, name: '' });
    check('空项目组名称被拒绝', r.status === 400 && r.body.ok === false);

    section('2. 项目在团队 / 项目组内管理多个项目');
    const mk = (name, extra) => req('POST', '/api/projects', Object.assign({ name, folder_path: projDir }, extra));
    r = await mk('串行一', { team_id: teamA, group_id: gSerial });
    const p1 = r.body.data;
    check('创建项目并加入串行组（自动归位团队与顺序 1）', r.body.ok && p1.team_id === teamA && p1.group_id === gSerial && String(p1.schedule_enabled) === '1' && String(p1.schedule_order) === '1', JSON.stringify(p1).slice(0, 200));
    const p2 = (await mk('串行二', { team_id: teamA, group_id: gSerial })).body.data;
    const p3 = (await mk('串行三', { team_id: teamA, group_id: gSerial })).body.data;
    check('同组多个项目按创建顺序自动排期', String(p2.schedule_order) === '2' && String(p3.schedule_order) === '3', p2.schedule_order + ',' + p3.schedule_order);
    const p4 = (await mk('并行一', { group_id: gParallel })).body.data;
    const p5 = (await mk('并行二', { group_id: gParallel })).body.data;
    const p6 = (await mk('并行三', { group_id: gParallel })).body.data;
    check('仅传 group_id 时自动归属其团队', p4.team_id === teamA && p4.group_id === gParallel);
    const p7 = (await mk('运营项目', { team_id: teamB, group_id: gB })).body.data;
    const p8 = (await mk('未分组项目', {})).body.data;
    check('未指定团队/项目组时项目保持未分组', p8.team_id === '' && p8.group_id === '');

    r = await mk('错误项目', { team_id: teamB, group_id: gSerial });
    check('项目组不属于所选团队时拒绝创建', r.status === 400 && r.body.ok === false);
    r = await req('PUT', '/api/projects/' + p1.id, { team_id: teamA, group_id: gB });
    check('更新时项目组与团队不匹配被拒绝', r.status === 400 && r.body.ok === false);
    r = await req('PUT', '/api/projects/' + p1.id, { group_id: 'no-such-group' });
    check('不存在的项目组被拒绝', r.status === 400 && r.body.ok === false);

    r = await req('GET', '/api/projects');
    const gotP1 = r.body.data.find(x => x.id === p1.id);
    check('项目列表回传团队名 / 项目组名 / 排期模式', gotP1.team_name === '研发团队' && gotP1.group_name === '串行交付组' && gotP1.schedule_mode === 'serial', JSON.stringify({ t: gotP1.team_name, g: gotP1.group_name, m: gotP1.schedule_mode }));
    r = await req('GET', '/api/teams');
    const gotTeamA = r.body.data.find(x => x.id === teamA);
    check('GET /api/teams 返回团队下项目组与数量', gotTeamA.group_count === 2 && gotTeamA.groups.length === 2 && gotTeamA.groups.some(g => g.id === gSerial && g.schedule_mode === 'serial') && gotTeamA.groups.some(g => g.id === gParallel && Number(g.project_count) === 3), JSON.stringify(gotTeamA.groups.map(g => [g.name, g.project_count])));
    r = await req('GET', '/api/groups?team_id=' + teamA);
    check('GET /api/groups 按团队筛选并统计项目数', r.body.data.length === 2 && r.body.data.find(g => g.id === gParallel).project_count === 3, JSON.stringify(r.body.data.map(g => [g.name, g.project_count])));

    section('3. 串行 / 并行排期计划');
    await req('PUT', '/api/projects/' + p5.id, { schedule_enabled: 0 });
    await req('PUT', '/api/projects/' + p6.id, { status: 'paused' });
    r = await req('GET', '/api/schedule/plan?team_id=' + teamA);
    check('GET /api/schedule/plan 成功且按团队返回', r.body.ok && r.body.data.teams.length === 1 && r.body.data.teams[0].team_id === teamA, JSON.stringify(r.body).slice(0, 200));
    const planSerial = r.body.data.teams[0].groups.find(g => g.group_id === gSerial);
    const planParallel = r.body.data.teams[0].groups.find(g => g.group_id === gParallel);
    check('串行组排期为 3 批、每批 1 个项目，顺序 p1→p2→p3', planSerial.waves.length === 3 && planSerial.waves.every(w => w.length === 1) && planSerial.waves.map(w => w[0].id).join(',') === [p1.id, p2.id, p3.id].join(','), JSON.stringify(planSerial.waves.map(w => w.map(x => x.name))));
    check('串行组 effective_concurrency=1', planSerial.effective_concurrency === 1 && planSerial.schedule_mode === 'serial');
    check('并行组跳过关闭排期与暂停项目，仅剩 p4 一批', planParallel.total === 1 && planParallel.waves.length === 1 && planParallel.waves[0][0].id === p4.id && planParallel.skipped.length === 2, JSON.stringify({ total: planParallel.total, skipped: planParallel.skipped }));
    r = await req('GET', '/api/schedule/plan?group_id=' + gB);
    check('按 group_id 只返回该组排期', r.body.data.total_groups === 1 && r.body.data.teams.length === 1 && r.body.data.teams[0].groups[0].group_id === gB);
    r = await req('GET', '/api/schedule/plan?group_id=missing');
    check('不存在项目组的排期计划返回 404', r.status === 404 && r.body.ok === false);

    section('4. 按排期运行（模拟扫描）');
    r = await req('POST', '/api/schedule/run', { group_id: gSerial });
    const runSerial = r.body.data && r.body.data.groups && r.body.data.groups[0];
    check('串行组按排期运行：分 3 批依次执行', r.body.ok && runSerial.waves.length === 3 && runSerial.waves.every(w => w.project_ids.length === 1 && w.results.length === 1), JSON.stringify(runSerial && runSerial.waves.map(w => w.project_ids)));
    check('串行组运行全部成功且跳过 0', runSerial.succeeded === 3 && runSerial.failed === 0 && runSerial.skipped.length === 0);
    r = await req('POST', '/api/schedule/run', { group_id: gParallel });
    const runParallel = r.body.data.groups[0];
    check('并行组运行跳过停用 / 暂停项目，仅运行 1 个项目', r.body.ok && runParallel.total === 1 && runParallel.waves.length === 1 && runParallel.skipped.length === 2 && runParallel.succeeded === 1, JSON.stringify(runParallel).slice(0, 200));
    // 并行上限 2 的真实分批：把并行组 3 个项目都恢复 active 并重启排期
    await req('PUT', '/api/projects/' + p5.id, { schedule_enabled: 1 });
    await req('PUT', '/api/projects/' + p6.id, { status: 'active' });
    r = await req('GET', '/api/schedule/plan?group_id=' + gParallel);
    check('并行组恢复 3 个项目后按上限 2 分为 2+1 两批', r.body.data.teams[0].groups[0].waves.length === 2 && r.body.data.teams[0].groups[0].waves[0].length === 2 && r.body.data.teams[0].groups[0].waves[1].length === 1);
    r = await req('POST', '/api/schedule/run', { team_id: teamA });
    check('按团队运行覆盖该团队全部项目组（并行 2 组）', r.body.ok && r.body.data.groups.length === 2 && r.body.data.total === 6 && r.body.data.succeeded === 6, JSON.stringify({ groups: r.body.data.groups.length, total: r.body.data.total, ok: r.body.data.succeeded }));
    r = await req('POST', '/api/schedule/run', {});
    check('不传范围时运行全部项目组（3 组 7 个项目）', r.body.ok && r.body.data.groups.length === 3 && r.body.data.total === 7 && r.body.data.succeeded === 7, JSON.stringify({ g: r.body.data.groups.length, t: r.body.data.total }));
    r = await req('POST', '/api/schedule/run', { group_id: 'missing' });
    check('运行缺少的排期项目组返回 404', r.status === 404 && r.body.ok === false);

    section('5. 项目移动 / 顺序调整 / 级联清理');
    r = await req('PUT', '/api/projects/' + p1.id, { team_id: teamB });
    check('只改团队：原项目组不属于新团队时自动移出项目组', r.body.ok && r.body.data.team_id === teamB && r.body.data.group_id === '');
    r = await req('PUT', '/api/projects/' + p1.id, { group_id: gSerial, schedule_order: 0 });
    check('只改项目组：团队跟随项目组，顺序按 0 写入', r.body.ok && r.body.data.team_id === teamA && r.body.data.group_id === gSerial && String(r.body.data.schedule_order) === '0');
    r = await req('GET', '/api/schedule/plan?group_id=' + gSerial);
    const wavesAfter = r.body.data.teams[0].groups[0].waves;
    check('顺序为 0 的项目排在有序项目之后', wavesAfter.map(w => w[0].id).join(',') === [p2.id, p3.id, p1.id].join(','), JSON.stringify(wavesAfter.map(w => w[0].name)));
    r = await req('PUT', '/api/groups/' + gParallel, { schedule_mode: 'serial', name: '改为串行组', parallel_limit: 0 });
    check('项目组可切换为串行并改名', r.body.ok && r.body.data.schedule_mode === 'serial' && r.body.data.name === '改为串行组');
    r = await req('PUT', '/api/groups/' + gB, { team_id: teamA });
    check('项目组可移动到其他团队并同步项目团队', r.body.ok && r.body.data.team_id === teamA);
    r = await req('GET', '/api/projects');
    check('项目组移动后组内项目 team_id 同步更新', r.body.data.find(x => x.id === p7.id).team_id === teamA);
    r = await req('DELETE', '/api/groups/' + gParallel);
    check('删除项目组：项目保留且 group_id 清空', r.body.ok && r.body.data.deleted === 1 && r.body.data.projects_unassigned === 3, JSON.stringify(r.body.data));
    r = await req('GET', '/api/projects');
    const p4After = r.body.data.find(x => x.id === p4.id);
    check('被解散项目组的项目仍在原团队下、未分组', p4After.team_id === teamA && p4After.group_id === '');
    r = await req('DELETE', '/api/teams/' + teamA);
    check('删除团队：级联删除其项目组并清空项目团队/项目组归属', r.body.ok && r.body.data.deletedGroups === 2 && r.body.data.clearedProjects >= 4, JSON.stringify(r.body.data));
    r = await req('GET', '/api/projects');
    const p2After = r.body.data.find(x => x.id === p2.id);
    check('原团队成员项目成为未分组项目，不被删除', !!p2After && p2After.team_id === '' && p2After.group_id === '');
    r = await req('GET', '/api/groups');
    check('团队删除后其项目组不再出现', r.body.data.every(g => String(g.team_id) !== String(teamA)));

    section('6. 数据导出包含团队与项目组');
    await req('POST', '/api/groups', { team_id: teamB, name: '导出检查组', schedule_mode: 'serial' });
    r = await req('GET', '/api/export');
    check('导出包含 teams / project_groups 表', r.body.ok && Array.isArray(r.body.data.teams) && Array.isArray(r.body.data.project_groups) && r.body.data.teams.length >= 1 && r.body.data.project_groups.some(g => g.name === '导出检查组'));
  } finally {
    try { await inst.close(); } catch (e) { }
    try { fs.rmSync(baseDir, { recursive: true, force: true }); } catch (e) { }
    try { fs.rmSync(projDir, { recursive: true, force: true }); } catch (e) { }
  }
  console.log('\n==============================================');
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  console.log('==============================================');
  if (fail) { console.log(failures.join('\n')); process.exit(1); }
})().catch(e => { console.error('测试异常：', e); process.exit(1); });
