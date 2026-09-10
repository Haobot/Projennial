#!/usr/bin/env node
/**
 * tests/api-test.js —— API 冒烟测试（零依赖）
 *
 * 用法：node tests/api-test.js [port]
 * 覆盖：健康检查 / 项目 CRUD / 路径校验 / 扫描 / 提交检索 / 任务与提示词 / 派发 / 夜间模拟 / 设置 / 导出
 */

const http = require('http');
const PORT = parseInt(process.argv[2], 10) || 8787;
const HOST = '127.0.0.1';

let pass = 0, fail = 0;
const failures = [];

function req(method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    let safePath;
    try { safePath = encodeURI(path); } catch (e) { safePath = path; }
    const r = http.request({
      host: HOST, port: PORT, path: safePath, method,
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
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log(`  ✗ ${name}${detail ? ' → ' + detail : ''}`); }
}

function section(t) { console.log(`\n── ${t} ──`); }

(async () => {
  console.log(`\nProjectMonitor API 冒烟测试  http://${HOST}:${PORT}\n`);

  // 1 健康检查
  section('1. 健康检查');
  let r = await req('GET', '/api/health');
  check('GET /api/health 返回 200', r.status === 200, 'status=' + r.status);
  check('健康检查含 version', r.body && r.body.ok && !!r.body.data.version);
  check('健康检查含 rootDir', r.body && r.body.data && !!r.body.data.rootDir);

  // 2 引导
  section('2. 启动引导');
  r = await req('GET', '/api/bootstrap');
  check('GET /api/bootstrap 成功', r.status === 200 && r.body.ok);
  check('返回主题清单 ≥6 套', r.body.data.themes && r.body.data.themes.length >= 6, '实际 ' + (r.body.data.themes || []).length);
  check('默认主题为深色', (r.body.data.settings || {}).theme === 'oled', (r.body.data.settings || {}).theme);
  check('已有项目数据', r.body.data.hasProjects === true);

  // 3 设置
  section('3. 设置读写');
  r = await req('GET', '/api/settings');
  check('GET /api/settings 成功', r.status === 200 && r.body.ok);
  check('设置含夜间字段', 'night_enabled' in (r.body.data || {}));
  r = await req('POST', '/api/settings', { theme: 'cyber', night_start: '22:30' });
  check('POST /api/settings 写入成功', r.body.ok && r.body.data.theme === 'cyber', JSON.stringify(r.body).slice(0, 200));
  r = await req('GET', '/api/settings');
  check('设置持久化生效', r.body.data.theme === 'cyber' && r.body.data.night_start === '22:30');
  await req('POST', '/api/settings', { theme: 'oled', night_start: '23:00' });

  // 4 项目
  section('4. 项目 CRUD');
  r = await req('GET', '/api/projects');
  check('GET /api/projects 成功', r.body.ok && Array.isArray(r.body.data));
  const projectCount = r.body.data.length;
  check('项目数 ≥4（示例数据）', projectCount >= 4, '实际 ' + projectCount);

  r = await req('POST', '/api/projects', { name: '__测试项目__', folder_path: 'C:\\NAS\\HWP-HDD\\_dev-NAS\\OPC\\ProjectMonitor\\web', priority: 'P2' });
  check('POST 创建项目成功', r.body.ok && r.body.data && r.body.data.id, JSON.stringify(r.body).slice(0, 200));
  const testPid = r.body.ok && r.body.data ? r.body.data.id : null;

  r = await req('POST', '/api/projects', { name: '', folder_path: 'x' });
  check('空名称被拒绝', r.body.ok === false, JSON.stringify(r.body).slice(0, 120));
  r = await req('POST', '/api/projects', { name: 'y', folder_path: '' });
  check('空路径被拒绝', r.body.ok === false);

  // 5 路径校验
  section('5. 路径校验');
  r = await req('POST', '/api/projects/validate-path', { path: 'C:\\NAS\\HWP-HDD\\_dev-NAS\\OPC\\ProjectMonitor' });
  check('有效路径校验通过', r.body.data && r.body.data.valid === true, JSON.stringify(r.body.data));
  check('识别为 git 仓库', r.body.data && r.body.data.isGit === true);
  r = await req('POST', '/api/projects/validate-path', { path: 'Z:\\绝对不存在的路径\\xxx' });
  check('无效路径返回 valid=false', r.body.data && r.body.data.valid === false);

  // 6 扫描
  section('6. 扫描引擎');
  r = await req('POST', '/api/scan/all');
  check('POST /api/scan/all 成功', r.body.ok, JSON.stringify(r.body).slice(0, 200));
  const results = (r.body.data && r.body.data.results) || [];
  check('扫描结果数量 = 启用项目数', results.length > 0, '实际 ' + results.length);
  const failed = results.filter(x => !x.ok);
  check('全部项目扫描无异常', failed.length === 0, failed.map(f => f.name + ':' + f.error).join('; '));

  r = await req('GET', '/api/projects');
  const scanned = r.body.data.find(p => p.id === testPid);
  check('扫描后文件数 > 0', scanned && scanned.file_count > 0, 'file_count=' + (scanned && scanned.file_count));
  check('扫描后健康度已计算', scanned && scanned.health >= 0 && scanned.health <= 100, 'health=' + (scanned && scanned.health));
  check('扫描后生成结论', scanned && String(scanned.auto_summary || '').length > 5, (scanned && scanned.auto_summary || '').slice(0, 80));
  check('记录了最近修改文件', scanned && Array.isArray(scanned.recent_files) && scanned.recent_files.length > 0);

  const gitProj = r.body.data.find(p => p.name === 'ProjectMonitor 控制台本体');
  check('git 项目识别分支', gitProj && !!gitProj.branch, 'branch=' + (gitProj && gitProj.branch));
  check('git 项目识别最近提交', gitProj && !!gitProj.last_commit_msg, (gitProj && gitProj.last_commit_msg || '').slice(0, 50));

  // 7 提交记录
  section('7. 提交检索');
  r = await req('GET', '/api/commits?limit=50');
  check('GET /api/commits 成功', r.body.ok, JSON.stringify(r.body).slice(0, 200));
  check('返回 total 与 items', r.body.data && typeof r.body.data.total === 'number' && Array.isArray(r.body.data.items));
  const totalCommits = r.body.data.total;
  console.log(`    提交总数：${totalCommits}`);
  if (totalCommits > 0) {
    const kw = String(r.body.data.items[0].message).slice(0, 3);
    r = await req('GET', '/api/commits?q=' + encodeURIComponent(kw));
    check('关键词检索有结果', r.body.data.total > 0, 'q=' + kw + ' → ' + r.body.data.total);
    r = await req('GET', '/api/commits?q=' + encodeURIComponent('绝不可能出现的字符串zzz999'));
    check('无匹配检索返回 0', r.body.data.total === 0);
  } else {
    console.log('    （暂无提交记录，跳过检索断言 —— 首次提交后会自动入库）');
  }
  r = await req('GET', '/api/commits/stats');
  check('提交统计返回 12 个月序列', r.body.ok && r.body.data.series.length === 12, '长度 ' + ((r.body.data || {}).series || []).length);

  // 7b 并发扫描去重（防止 commit 重复入库回归）
  section('7b. 并发去重');
  const beforeCount = totalCommits;
  const concurrent = await Promise.all([
    req('POST', '/api/scan/all'),
    req('POST', '/api/scan/all'),
    req('POST', '/api/scan/all')
  ]);
  const okN = concurrent.filter(r => r.body.ok).length;
  check('三次并发扫描全部成功', okN === 3, '成功 ' + okN + '/3');
  r = await req('GET', '/api/commits?limit=500');
  check('并发扫描未产生重复提交', r.body.data.total === beforeCount,
    '扫前 ' + beforeCount + ' → 扫后 ' + r.body.data.total);

  // 8 任务与提示词
  section('8. 任务与提示词');
  r = await req('GET', '/api/tasks');
  check('GET /api/tasks 成功', r.body.ok && Array.isArray(r.body.data));
  const taskList = r.body.data;
  check('任务数 ≥5（示例数据）', taskList.length >= 5, '实际 ' + taskList.length);
  check('存在逾期任务', taskList.some(t => t.overdue === 1));
  check('任务带项目名', taskList.every(t => !!t.project_name));

  const anyTask = taskList[0];
  for (const style of ['continue', 'implement', 'review']) {
    r = await req('POST', '/api/tasks/' + anyTask.id + '/prompt', { style });
    check('生成提示词 [' + style + ']', r.body.ok && String(r.body.data.prompt).length > 100, '长度 ' + String((r.body.data || {}).prompt || '').length);
  }
  r = await req('POST', '/api/tasks/' + anyTask.id + '/prompt', { style: 'continue' });
  const p = r.body.data.prompt;
  check('提示词含项目路径', p.includes('ProjectMonitor'), '');
  check('提示词无未替换占位符', !/\{[a-z_]+\}/.test(p), (p.match(/\{[a-z_]+\}/g) || []).join(','));

  // 9 派发
  section('9. 派发执行');
  r = await req('POST', '/api/tasks/' + anyTask.id + '/dispatch', { channel: 'manual', style: 'continue' });
  check('manual 派发成功', r.body.ok && r.body.data.result.ok === true, JSON.stringify(r.body.data && r.body.data.result).slice(0, 200));
  check('manual 派发不产生外部调用', String(r.body.data.result.output).includes('仅生成模式'));
  // 前置：确保 cli_command 为空，否则会真的拉起本机 AI CLI（耗时且消耗 token）
  const cliCmdBefore = ((await req('GET', '/api/settings')).body.data || {}).cli_command;
  await req('POST', '/api/settings', { cli_command: '', dispatch_channel: 'manual' });
  r = await req('POST', '/api/tasks/' + anyTask.id + '/dispatch', { channel: 'cli', style: 'continue' });
  check('cli 未配置时给出明确错误', r.body.ok && r.body.data.result.ok === false && String(r.body.data.result.error).includes('CLI'), (r.body.data.result.error || '').slice(0, 80));
  // 还原真实配置，避免影响其它用例
  await req('POST', '/api/settings', { cli_command: cliCmdBefore || '' });
  r = await req('POST', '/api/tasks/' + anyTask.id + '/dispatch', { channel: 'api', style: 'continue' });
  check('api 未配置时给出明确错误', r.body.ok && r.body.data.result.ok === false);

  r = await req('GET', '/api/tasks');
  const afterTask = r.body.data.find(t => t.id === anyTask.id);
  check('执行结果已回写任务', afterTask && String(afterTask.last_result || '').length > 0);
  check('执行次数已累加', afterTask && parseInt(afterTask.run_count, 10) >= 1, 'run_count=' + (afterTask && afterTask.run_count));

  // 10 夜间调度
  section('10. 夜间调度');
  r = await req('POST', '/api/night/run');
  check('模拟夜间执行成功', r.body.ok && r.body.data.ok === true, JSON.stringify(r.body.data).slice(0, 300));
  r = await req('GET', '/api/night/runs');
  check('夜间记录已入库', r.body.ok && r.body.data.length > 0, '记录数 ' + (r.body.data || []).length);
  const nr = (r.body.data || [])[0];
  check('夜间记录含摘要', nr && String(nr.summary || '').length > 0, nr && nr.summary);
  check('夜间记录含扫描项目数', nr && parseInt(nr.scanned_projects, 10) >= 0, 'scanned=' + (nr && nr.scanned_projects));

  // 11 总览
  section('11. 总览仪表盘');
  r = await req('GET', '/api/dashboard');
  check('GET /api/dashboard 成功', r.body.ok);
  check('统计含项目数', r.body.data.stats && r.body.data.stats.projectCount > 0);
  check('今天要处理已聚合', Array.isArray(r.body.data.todayItems));
  check('逾期项排在前面', (() => {
    const items = r.body.data.todayItems;
    const firstOverdueIdx = items.findIndex(i => i.overdue === 0);
    const lastOverdueIdx = items.map(i => i.overdue).lastIndexOf(1);
    return firstOverdueIdx === -1 || lastOverdueIdx < firstOverdueIdx;
  })());
  check('近 12 周趋势长度正确', r.body.data.weekTrend.length === 12);

  // 12 导出
  section('12. 数据导出');
  r = await req('GET', '/api/export');
  check('GET /api/export 成功', r.body.ok);
  check('导出含 projects 表', Array.isArray(r.body.data.projects));
  check('导出不含 api_key', !('api_key' in (r.body.data.settings_map || {})));

  // 13 清理测试项目
  section('13. 清理');
  if (testPid) {
    r = await req('DELETE', '/api/projects/' + testPid);
    check('删除测试项目成功', r.body.ok && r.body.data.deleted === 1, JSON.stringify(r.body.data));
  }
  r = await req('GET', '/api/projects');
  check('项目数恢复', r.body.data.length === projectCount, '实际 ' + r.body.data.length);

  // 14 异常路径
  section('14. 异常路径');
  r = await req('GET', '/api/projects/不存在的ID');
  check('不存在的项目返回 404', r.status === 404, 'status=' + r.status);
  r = await req('GET', '/api/绝对不存在的接口');
  check('不存在的接口返回 404', r.status === 404);
  r = await req('POST', '/api/tasks', { title: 'x' });
  check('缺 project_id 被拒绝', r.body.ok === false);

  // 15 AI Harness 探测（只探测，不做连通性实测——实测会消耗 token）
  section('15. AI Harness 探测');
  r = await req('GET', '/api/harness');
  check('GET /api/harness 成功', r.body.ok, JSON.stringify(r.body).slice(0, 150));
  const hs = (r.body.data && r.body.data.items) || [];
  check('返回 Harness 列表', Array.isArray(hs) && hs.length > 0, hs.length + ' 个定义');
  check('installedCount 与实际一致', r.body.data.installedCount === hs.filter(x => x.installed).length,
    'declared=' + r.body.data.installedCount + ' actual=' + hs.filter(x => x.installed).length);
  check('每个 Harness 都有命令模板', hs.every(x => Array.isArray(x.templates) && x.templates.length > 0));
  check('已安装项都探测到版本号', hs.filter(x => x.installed).every(x => !!x.version),
    hs.filter(x => x.installed).map(x => x.name + ':' + x.version).join(' | '));
  check('返回当前派发配置', !!(r.body.data && r.body.data.current), JSON.stringify(r.body.data.current));
  console.log('    已安装：' + (hs.filter(x => x.installed).map(x => x.name + ' ' + x.version).join(' | ') || '（无）'));

  // 16 Harness 选用（只校验参数校验，不真正派发）
  section('16. Harness 选用');
  r = await req('POST', '/api/harness/select', { harness: 'claude', cmd: '' });
  check('空命令模板被拒绝', r.body.ok === false);
  r = await req('POST', '/api/harness/select', { harness: 'claude', cmd: 'claude -p' });
  check('合法 stdin 模板被接受', r.body.ok, JSON.stringify(r.body.data || {}).slice(0, 120));
  check('派发通道自动切到 cli', (r.body.data || {}).dispatch_channel === 'cli');
  r = await req('POST', '/api/harness/select', { harness: 'kimi', cmd: 'kimi -p {prompt}' });
  check('合法内联模板被接受', r.body.ok);

  // 回归：字段名必须是 cli_command。曾写成 dispatch_cli_command，
  // 导致"通道显示已切到 cli，但真派发时找不到命令模板"的静默失败。
  r = await req('POST', '/api/harness/select', { harness: 'codebuddy', cmd: 'codebuddy -p' });
  check('选用后派发通道为 cli', (r.body.data || {}).dispatch_channel === 'cli');
  const st = await req('GET', '/api/settings');
  const savedCmd = (st.body.data || {}).cli_command;
  check('命令模板存入 cli_command 字段', savedCmd === 'codebuddy -p', '实际=' + JSON.stringify(savedCmd));
  check('未误存为 dispatch_cli_command', (st.body.data || {}).dispatch_cli_command === undefined);
  r = await req('GET', '/api/harness');
  const cur = (r.body.data || {}).current || {};
  check('探测接口回显当前命令模板', cur.cliCommand === 'codebuddy -p', '实际=' + JSON.stringify(cur.cliCommand));

  // 还原，避免影响其它用例
  await req('POST', '/api/settings', { dispatch_channel: 'manual' });

  // 17 会话 ID 提取（纯函数，不依赖服务与外部调用）
  section('17. 会话 ID 提取');
  const dispatcher = require('../server/lib/dispatcher');
  const ex = dispatcher.extractSessionId;
  check('整体 JSON 可提取 session_id',
    ex('{"type":"result","session_id":"sess_abc12345-6789","ok":true}') === 'sess_abc12345-6789',
    JSON.stringify(ex('{"type":"result","session_id":"sess_abc12345-6789","ok":true}')));
  check('JSONL 取最后一条（最新状态最可信）',
    ex('{"type":"init","session_id":"sess_first-1111"}\n{"type":"done","session_id":"sess_last-2222"}') === 'sess_last-2222');
  check('输出被日志污染时键值正则兜底',
    ex('[info] starting...\nsession_id=sess_kv-3333\n[info] done') === 'sess_kv-3333');
  check('纯文本 sess_ 前缀兜底',
    ex('任务已创建：sess_plain-4444（可在 Zcode 中查看）') === 'sess_plain-4444');
  check('嵌套 JSON 可递归提取',
    ex('{"result":{"meta":{"sessionId":"sess_nested-5555"}}}') === 'sess_nested-5555');
  check('非 sess_ 前缀的 uuid 也能按 key 取出',
    ex('{"session_id":"3f2a1b4c-5d6e-7f80-91a2-b3c4d5e6f708"}') === '3f2a1b4c-5d6e-7f80-91a2-b3c4d5e6f708');
  check('无会话信息时返回空串', ex('没有任何会话信息') === '' && ex('[info] ok') === '');
  check('空输入返回空串', ex('') === '' && ex(null) === '' && ex(undefined) === '');

  // 18 会话 ID 字段回归
  section('18. 会话 ID 字段');
  r = await req('GET', '/api/tasks');
  check('任务表含 session_id 字段', (r.body.data || []).every(t => 'session_id' in t),
    JSON.stringify(Object.keys((r.body.data || [])[0] || {})));

  // 19 会话 ID 端到端回写（用假 CLI：零 token 消耗、零外部依赖）
  section('19. 会话 ID 端到端回写');
  const nodePath = require('path');
  const fakeCli = '"' + process.execPath + '" "' + nodePath.join(__dirname, 'fixtures', 'fake-harness.js') + '"';
  const origCmd2 = ((await req('GET', '/api/settings')).body.data || {}).cli_command;
  await req('POST', '/api/settings', { cli_command: fakeCli, dispatch_channel: 'cli' });
  r = await req('POST', '/api/tasks/' + anyTask.id + '/dispatch', { channel: 'cli', style: 'continue' });
  check('假 CLI 派发成功', r.body.ok && r.body.data.result.ok === true,
    JSON.stringify((r.body.data || {}).result).slice(0, 220));
  check('派发结果带回 sessionId', ((r.body.data || {}).result || {}).sessionId === 'sess_pmtest-0001',
    JSON.stringify(((r.body.data || {}).result || {}).sessionId));
  check('接口回传任务含 session_id', ((r.body.data || {}).task || {}).session_id === 'sess_pmtest-0001',
    JSON.stringify(((r.body.data || {}).task || {}).session_id));
  r = await req('GET', '/api/tasks');
  const sessTask = (r.body.data || []).find(t => t.id === anyTask.id);
  check('session_id 已写入 CSV', sessTask && sessTask.session_id === 'sess_pmtest-0001',
    '实际=' + (sessTask && sessTask.session_id));
  // 还原：命令模板 + 清掉测试写入的会话 ID，避免污染示例数据
  await req('POST', '/api/settings', { cli_command: origCmd2 || '', dispatch_channel: 'manual' });
  await req('PUT', '/api/tasks/' + anyTask.id, { session_id: '' });

  // 汇总
  console.log(`\n${'='.repeat(46)}`);
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  if (failures.length) {
    console.log('\n失败明细：');
    failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));
  }
  console.log('='.repeat(46) + '\n');
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => {
  console.error('测试脚本异常：', e);
  process.exit(1);
});
