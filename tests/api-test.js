#!/usr/bin/env node
/**
 * tests/api-test.js —— API 冒烟测试（零依赖）
 *
 * 用法：node tests/api-test.js [port]
 * 覆盖：健康检查 / 项目 CRUD / 路径校验 / 扫描 / 提交检索 / 任务与提示词 / 派发 / 夜间模拟 / 设置 / 导出
 */

const http = require('http');
const architect = require('../server/lib/architect');
// 项目根与「无 .md 的子目录」用相对定位，别硬编码绝对路径：
// 仓库曾整体从网络盘 C:\NAS\... 迁到本地盘，硬编码路径会让测试指向不存在的目录。
const PATH_MOD = require('path');
const PROJ_ROOT = PATH_MOD.resolve(__dirname, '..');
const PROJ_WEB = PATH_MOD.join(PROJ_ROOT, 'web');
const PORT = parseInt(process.argv[2], 10) || 8787;
const HOST = '127.0.0.1';

let pass = 0, fail = 0;
const failures = [];

function req(method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    // ⚠️ 只编码路径里**原始的**非 ASCII 字符，绝不能对整串再跑一次 encodeURI：
    // 调用方给中文查询值用的是 encodeURIComponent，已经编好了；再 encodeURI 一次会把
    // `%` 变成 `%25`（双重编码），服务端只解码一次，拿到的就是字面量 "%E6%A1%8C..."
    // → 中文关键词永远查不到。2026-09-14 撞上：样例库里最新提交以「桌面壳」开头，
    // 第 7 组「关键词检索有结果」才第一次变红（此前最新提交是 "v1.4…"，纯 ASCII 掩盖了它）。
    let safePath;
    try { safePath = path.replace(/[^\x21-\x7E]/gu, (c) => encodeURIComponent(c)); } catch (e) { safePath = path; }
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
  console.log(`\nProjennial API 冒烟测试  http://${HOST}:${PORT}\n`);

  // 1 健康检查
  section('1. 健康检查');
  let r = await req('GET', '/api/health');
  check('GET /api/health 返回 200', r.status === 200, 'status=' + r.status);
  check('健康检查含 version', r.body && r.body.ok && !!r.body.data.version);
  check('健康检查含 rootDir', r.body && r.body.data && !!r.body.data.rootDir);
  // dataDir 才是 CSV 真正落盘的地方（rootDir 是只读程序根，打包后在 asar 内）——
  // 设置页曾把 rootDir 当「数据目录」显示，用户照着去找 CSV 会扑空。
  check('健康检查含 dataDir（CSV 真实目录）', r.body && r.body.data && !!r.body.data.dataDir,
    r.body && r.body.data && r.body.data.dataDir);
  check('dataDir 是绝对路径且以 data 结尾',
    !!(r.body.data && r.body.data.dataDir) && /^([A-Za-z]:[\\/]|\/)/.test(r.body.data.dataDir) && /[\\/]data$/.test(r.body.data.dataDir),
    r.body && r.body.data && r.body.data.dataDir);

  // 2 引导
  section('2. 启动引导');
  r = await req('GET', '/api/bootstrap');
  check('GET /api/bootstrap 成功', r.status === 200 && r.body.ok);
  check('返回主题清单 ≥7 套', r.body.data.themes && r.body.data.themes.length >= 7, '实际 ' + (r.body.data.themes || []).length);
  check('默认主题为年轮品牌主题 perennial', (r.body.data.settings || {}).theme === 'perennial', (r.body.data.settings || {}).theme);
  check('主题清单第一项为「年轮」', !!r.body.data.themes && r.body.data.themes[0].id === 'perennial' && r.body.data.themes[0].name === '年轮', JSON.stringify((r.body.data.themes || [])[0] || null));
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
    await req('POST', '/api/settings', { theme: 'perennial', night_start: '23:00' });

  // 3b 导航标签顺序：设置键 nav_order（前端读取后重排侧边栏与底部 Tab，灵感可移到第 1 位）
  r = await req('GET', '/api/settings');
  check('设置含 nav_order 默认值', r.body.data && r.body.data.nav_order === '', JSON.stringify(r.body.data && r.body.data.nav_order));
  const navOrder = 'inspiration,dashboard,projects,commits,tasks,queue,architecture,analysis,settings';
  r = await req('POST', '/api/settings', { nav_order: navOrder });
  check('POST /api/settings 保存标签顺序', r.body.ok && r.body.data.nav_order === navOrder, JSON.stringify(r.body).slice(0, 200));
  r = await req('GET', '/api/settings');
  check('标签顺序写入后可从设置读回', r.body.data.nav_order === navOrder, r.body.data.nav_order);
  r = await req('GET', '/api/bootstrap');
  check('bootstrap 下发标签顺序（刷新/重开后恢复）', r.body.data.settings.nav_order === navOrder, r.body.data.settings.nav_order);
  await req('POST', '/api/settings', { nav_order: '' });

  // 3c 热点项目：设置键 hot_project_id（前端记住最近激活的项目，刷新 / 重启后恢复）
  r = await req('GET', '/api/settings');
  check('设置含 hot_project_id 默认值', r.body.data && r.body.data.hot_project_id === '', JSON.stringify(r.body.data && r.body.data.hot_project_id));
  r = await req('POST', '/api/settings', { hot_project_id: 'p-hot-test' });
  check('POST /api/settings 保存热点项目', r.body.ok && r.body.data.hot_project_id === 'p-hot-test', JSON.stringify(r.body).slice(0, 200));
  r = await req('GET', '/api/settings');
  check('热点项目写入后可从设置读回', r.body.data.hot_project_id === 'p-hot-test', r.body.data.hot_project_id);
  r = await req('GET', '/api/bootstrap');
  check('bootstrap 下发热点项目（刷新 / 重启后恢复）', r.body.data.settings.hot_project_id === 'p-hot-test', r.body.data.settings.hot_project_id);
  await req('POST', '/api/settings', { hot_project_id: '' });

  // 3d 项目选择框排序：设置键 project_sort（recent / hot / name_asc / name_desc）
  r = await req('GET', '/api/settings');
  check('设置含 project_sort 默认值 recent', r.body.data && r.body.data.project_sort === 'recent', JSON.stringify(r.body.data && r.body.data.project_sort));
  r = await req('POST', '/api/settings', { project_sort: 'name_desc' });
  check('POST /api/settings 保存项目排序', r.body.ok && r.body.data.project_sort === 'name_desc', JSON.stringify(r.body).slice(0, 200));
  r = await req('GET', '/api/bootstrap');
  check('bootstrap 下发项目排序（重开 / 换 origin 后恢复）', r.body.data.settings.project_sort === 'name_desc', r.body.data.settings.project_sort);
  await req('POST', '/api/settings', { project_sort: 'recent' });

  // 4 项目
  section('4. 项目 CRUD');
  r = await req('GET', '/api/projects');
  check('GET /api/projects 成功', r.body.ok && Array.isArray(r.body.data));
  const projectCount = r.body.data.length;
  check('项目数 ≥4（示例数据）', projectCount >= 4, '实际 ' + projectCount);

  r = await req('POST', '/api/projects', { name: '__测试项目__', folder_path: PROJ_WEB, priority: 'P2' });
  check('POST 创建项目成功', r.body.ok && r.body.data && r.body.data.id, JSON.stringify(r.body).slice(0, 200));
  const testPid = r.body.ok && r.body.data ? r.body.data.id : null;

  r = await req('POST', '/api/projects', { name: '', folder_path: 'x' });
  check('空名称被拒绝', r.body.ok === false, JSON.stringify(r.body).slice(0, 120));
  r = await req('POST', '/api/projects', { name: 'y', folder_path: '' });
  check('空路径被拒绝', r.body.ok === false);

  // 5 路径校验
  section('5. 路径校验');
  r = await req('POST', '/api/projects/validate-path', { path: PROJ_ROOT });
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
  check('项目下发 hot_score 与 last_edited_at（项目选择框排序依据）',
    scanned && typeof scanned.hot_score === 'number' && typeof scanned.last_edited_at === 'string' && scanned.last_edited_at.length > 0,
    scanned && (scanned.hot_score + ' / ' + scanned.last_edited_at));
  check('扫描后生成结论', scanned && String(scanned.auto_summary || '').length > 5, (scanned && scanned.auto_summary || '').slice(0, 80));
  // 曾经这里只断言"长度 > 5"，于是"路径无效，无法扫描。…"（22 字）能一路绿灯 ——
  // 而实际缺陷正是 buildSummary 取错字段名，把**每一次**扫描结论都写成了这句话。
  // 断言必须能识别"内容是不是那回事"，否则等于没有断言。
  check('结论是真实内容而非「路径无效」兜底',
    scanned && scanned.auto_summary !== '路径无效，无法扫描。请检查文件夹是否已被移动或删除。'
    && /健康度 \d+/.test(scanned.auto_summary || '') && !/NaN/.test(scanned.auto_summary || ''),
    (scanned && scanned.auto_summary || '').slice(0, 120));
  check('记录了最近修改文件', scanned && Array.isArray(scanned.recent_files) && scanned.recent_files.length > 0);

  const gitProj = r.body.data.find(p => p.name === 'Projennial · 年轮控制台本体');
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
  check('提示词含项目路径', p.includes('Projennial'), '');
  check('提示词无未替换占位符', !/\{[a-z_]+\}/.test(p), (p.match(/\{[a-z_]+\}/g) || []).join(','));

  // 8b 任务手动归档
  section('8b. 任务手动归档');
  const dashBeforeArch = (await req('GET', '/api/dashboard')).body.data.stats.overdueTasks;
  r = await req('POST', '/api/tasks', { project_id: anyTask.project_id, title: '手动归档测试任务', due: '2000-01-01' });
  const archRowNew = r.body.data;
  check('创建用于归档测试的逾期任务', r.body.ok && archRowNew && !!archRowNew.id && archRowNew.status === 'todo', JSON.stringify(r.body).slice(0, 200));
  r = await req('GET', '/api/dashboard');
  check('未归档逾期任务计入总览今日待办与逾期统计',
    (r.body.data.todayItems || []).some(t => t.id === archRowNew.id) && Number(r.body.data.stats.overdueTasks) === dashBeforeArch + 1,
    JSON.stringify({ items: (r.body.data.todayItems || []).map(t => t.id), overdue: r.body.data.stats.overdueTasks, base: dashBeforeArch }));
  r = await req('PUT', '/api/tasks/' + archRowNew.id, { status: 'archived' });
  check('PUT status=archived 成功进入归档状态并记录 archived_at',
    r.body.ok && r.body.data && r.body.data.status === 'archived' && !!r.body.data.archived_at,
    JSON.stringify(r.body.data || r.body).slice(0, 240));
  r = await req('GET', '/api/tasks');
  let archRowCur = (r.body.data || []).find(t => t.id === archRowNew.id);
  check('归档任务仍在任务表且 overdue=0', !!archRowCur && archRowCur.status === 'archived' && archRowCur.overdue === 0, JSON.stringify(archRowCur));
  r = await req('GET', '/api/dashboard');
  check('归档任务不再计入总览今日待办与逾期统计',
    !(r.body.data.todayItems || []).some(t => t.id === archRowNew.id) && Number(r.body.data.stats.overdueTasks) === dashBeforeArch,
    JSON.stringify({ items: (r.body.data.todayItems || []).map(t => t.id), overdue: r.body.data.stats.overdueTasks, base: dashBeforeArch }));
  r = await req('PUT', '/api/tasks/' + archRowNew.id, { status: 'todo' });
  check('归档任务可手动恢复到待办', r.body.ok && r.body.data && r.body.data.status === 'todo' && !r.body.data.archived_at, JSON.stringify(r.body.data || r.body).slice(0, 200));
  await req('DELETE', '/api/tasks/' + archRowNew.id);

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

  // 9b spawnCli 对 npm 全局 .cmd 包装的回退（Windows 回归）
  //    bug：dsh/kimi/codex 这类 npm 全局包的 .cmd 包装，argv 模式（shell:false）无法直接执行，
  //    且 'error'(ENOENT) 之后还会补一个 close(-4058)，旧实现被这个迟到 close 提前 resolve 成失败。
  section('9b. spawnCli .cmd 回退');
  if (process.platform === 'win32') {
    const fsMod = require('fs');
    const osMod = require('os');
    const { spawnCli } = require('../server/lib/util');
    const cmdDir = fsMod.mkdtempSync(PATH_MOD.join(osMod.tmpdir(), 'pm-cmd-'));
    fsMod.writeFileSync(PATH_MOD.join(cmdDir, 'fake-harness.cmd'), '@echo off\r\necho sess_pmtest-cmd-0001\r\n', 'utf8');
    const oldPath = process.env.PATH;
    process.env.PATH = cmdDir + PATH_MOD.delimiter + (oldPath || '');
    const rc = await spawnCli('fake-harness', '', { cwd: cmdDir, timeoutMs: 20000, stdinMode: false });
    process.env.PATH = oldPath;
    fsMod.rmSync(cmdDir, { recursive: true, force: true });
    check('.cmd 包装 argv 模式自动回退 shell', rc.ok === true && String(rc.output).includes('sess_pmtest-cmd-0001'),
      JSON.stringify(rc).slice(0, 200));
  } else {
    console.log('  （跳过 9b：非 Windows 平台）');
  }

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

  // 12b 架构梳理
  section('12b. 架构梳理');
  // extractMermaid 解析（单元级）
  const em = architect.extractMermaid('## 架构说明\n\n系统分三层。\n\n```mermaid\nflowchart TD\n  A --> B\n```\n');
  check('extractMermaid 解析代码块', em.mermaid.indexOf('flowchart TD') >= 0, em.mermaid.slice(0, 60));
  check('extractMermaid 解析说明', em.summary.indexOf('三层') >= 0, em.summary.slice(0, 60));
  const em2 = architect.extractMermaid('没有任何围栏的输出');
  check('extractMermaid 无围栏时为空', em2.mermaid === '');
  const em3 = architect.extractMermaid('```mermaid\ngraph TD\nA-->B\n```\n中间文字\n```mermaid\ngraph TD\nC-->D\n```');
  check('extractMermaid 多围栏取第一个', em3.mermaid.indexOf('A-->B') >= 0 && em3.mermaid.indexOf('C-->D') < 0);

  // 无 .md 的项目 → 400（testPid 指向 web/ 目录，里面没有 .md）
  r = await req('POST', '/api/projects/' + testPid + '/architecture');
  check('无 .md 项目返回 400', r.status === 400 && r.body.ok === false, JSON.stringify(r.body).slice(0, 120));
  r = await req('GET', '/api/projects/' + testPid + '/architecture');
  check('GET architecture 成功', r.body.ok === true);
  check('无记录时 record 为 null', r.body.data.record === null);
  check('无 .md 时预览文件数为 0', r.body.data.mdPreview && r.body.data.mdPreview.fileCount === 0);

  // 有 .md 的项目（仓库根目录：README + docs/）
  r = await req('POST', '/api/projects', { name: '__架构测试__', folder_path: PROJ_ROOT, priority: 'P2' });
  const archPid = r.body.ok && r.body.data ? r.body.data.id : null;
  check('创建架构测试项目', !!archPid, JSON.stringify(r.body).slice(0, 160));

  r = await req('GET', '/api/projects/' + archPid + '/architecture');
  const prevFiles = (r.body.data.mdPreview || {}).files || [];
  check('预览发现 README', prevFiles.some(f => /readme/i.test(f)), JSON.stringify(prevFiles));
  check('预览发现 docs 文档', prevFiles.some(f => f.indexOf('docs/') === 0), JSON.stringify(prevFiles));

  // 默认 manual 通道：只生成提示词，不落库
  r = await req('POST', '/api/projects/' + archPid + '/architecture');
  const ap = (r.body.data || {}).prompt || '';
  check('manual 通道返回提示词', r.body.ok && ap.length > 100, 'len=' + ap.length);
  check('提示词含文档围栏', ap.indexOf('```markdown') >= 0);
  check('提示词含输出格式要求', ap.indexOf('架构说明') >= 0 && ap.indexOf('mermaid') >= 0);
  check('manual 通道不返回记录', r.body.data.record === null);
  r = await req('GET', '/api/projects/' + archPid + '/architecture');
  check('manual 通道不落库', r.body.data.record === null);

  // 404：项目不存在
  r = await req('GET', '/api/projects/__nope__/architecture');
  check('项目不存在返回 404', r.status === 404 && r.body.ok === false);

  // 13 清理测试项目
  section('13. 清理');
  if (testPid) {
    r = await req('DELETE', '/api/projects/' + testPid);
    check('删除测试项目成功', r.body.ok && r.body.data.deleted === 1, JSON.stringify(r.body.data));
  }
  if (archPid) {
    r = await req('DELETE', '/api/projects/' + archPid);
    check('删除架构测试项目成功', r.body.ok && r.body.data.deleted === 1, JSON.stringify(r.body.data));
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
  // dsh（DeepSeek Harness）定义回归：headless profile 一次性执行模板必须存在，
  // 否则 Projennial 无法把任务派发给 dsh
  const dshDef = hs.find(x => x.id === 'dsh');
  check('dsh 定义存在（DeepSeek Harness）', !!dshDef, dshDef && dshDef.name);
  check('dsh 模板为 headless 一次性执行', !!dshDef && dshDef.templates.some(t => /--profile headless/.test(t.cmd)),
    dshDef ? dshDef.templates.map(t => t.cmd).join(' | ') : '');
  check('dsh 标记为内联模式（无 stdin）', !!dshDef && dshDef.stdin === false && dshDef.inline === true);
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

  // 20 目录扫描导入（总目录 → 子目录 → git 项目）
  //    在系统临时目录里现造几个目录/仓库做黑盒验证，跑完即删，不写回项目目录。
  section('20. 目录扫描导入');
  const osMod = require('os');
  const fsMod = require('fs');
  const pathMod = require('path');
  const cpMod = require('child_process');

  const tmpRoot = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'pm-discover-test-'));
  const mkDir = (rel, files) => {
    const dir = pathMod.join(tmpRoot, rel);
    fsMod.mkdirSync(dir, { recursive: true });
    for (const f of files) fsMod.writeFileSync(pathMod.join(dir, f), 'x\n');
    return dir;
  };
  const gitRun = (cwd, args) => {
    try { cpMod.execFileSync('git', args, { cwd, stdio: 'ignore' }); return true; }
    catch (e) { return false; }
  };
  const repoA = mkDir('repo-a', ['README.md', 'index.js']);
  const repoB = mkDir('repo-b', ['README.md']);
  const plainApp = mkDir('plain-app', ['package.json', 'index.js']);
  mkDir('junk', ['random.txt']);
  mkDir(pathMod.join('node_modules', 'should-be-skipped'), ['package.json']);
  let gitOk = gitRun(repoA, ['init']);
  gitOk = gitRun(repoB, ['init']) && gitOk;
  if (gitOk) {
    gitRun(repoA, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A']);
    gitRun(repoA, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', '初始提交']);
  }
  check('测试环境 git 可用', gitOk, 'git init 失败，后续发现断言已跳过');

  if (gitOk) {
    r = await req('POST', '/api/projects/discover', { root: tmpRoot, maxDepth: 2, stopAtRepo: true, includeNonGit: false });
    check('扫描总目录成功', r.body.ok && r.body.data.valid === true, JSON.stringify(r.body).slice(0, 200));
    const dItems = (r.body.data.items) || [];
    check('识别出 2 个 git 仓库', dItems.filter(x => x.isGit).length === 2, JSON.stringify(dItems.map(x => x.name)));
    check('未勾选时不收录非 git 目录', !dItems.some(x => x.name === 'plain-app' || x.name === 'junk'));
    check('node_modules 已被跳过', !dItems.some(x => String(x.path).indexOf('node_modules') >= 0));
    check('读到分支与最近提交', dItems.some(x => x.name === 'repo-a' && !!x.branch && x.lastCommit === '初始提交'),
      JSON.stringify(dItems.map(x => [x.name, x.branch, x.lastCommit])));
    check('未入库项目 already=false', dItems.every(x => x.already === false));

    r = await req('POST', '/api/projects/discover', { root: tmpRoot, maxDepth: 2, includeNonGit: true });
    const dItems2 = (r.body.data.items) || [];
    check('勾选含非 git 时收录特征目录', dItems2.some(x => x.name === 'plain-app' && x.isGit === false),
      JSON.stringify(dItems2.map(x => x.name)));
    check('无特征文件的目录仍不收录', !dItems2.some(x => x.name === 'junk'));

    r = await req('POST', '/api/projects/discover', { root: pathMod.join(tmpRoot, '不存在的子目录') });
    check('无效总目录返回 valid=false 且带原因',
      r.body.ok && r.body.data.valid === false && String(r.body.data.message || '').length > 0,
      JSON.stringify(r.body.data).slice(0, 140));
    r = await req('POST', '/api/projects/discover', { root: '' });
    check('空总目录被拒绝', r.body.ok === false);
    r = await req('GET', '/api/settings');
    check('上次扫描目录已被记住', r.body.data.discover_root === tmpRoot, '实际=' + r.body.data.discover_root);

    // 导入（含首轮扫描）
    r = await req('POST', '/api/projects/import', {
      items: [
        { name: '测试·repo-a', folder_path: repoA, is_git: true },
        { name: '测试·plain', folder_path: plainApp, is_git: false }
      ],
      priority: 'P2', tags: '__自动导入测试__', scan: true
    });
    check('批量导入 2 个项目', r.body.ok && r.body.data.added === 2, JSON.stringify(r.body).slice(0, 260));
    const impCreated = (r.body.data.created) || [];
    check('created 回传新增项目', impCreated.length === 2, JSON.stringify(impCreated.map(x => x.name)));
    check('导入后首轮扫描全部成功',
      r.body.data.scan && r.body.data.scan.total === 2 && r.body.data.scan.ok === 2,
      JSON.stringify(r.body.data.scan));

    r = await req('GET', '/api/projects');
    const impA = r.body.data.find(x => x.folder_path === repoA);
    check('导入项目已入库并带上优先级/标签',
      impA && impA.tags === '__自动导入测试__' && impA.priority === 'P2',
      JSON.stringify(impA && { tags: impA.tags, priority: impA.priority }));
    check('导入项目已被扫描出结论',
      impA && parseInt(impA.file_count, 10) > 0 && String(impA.auto_summary || '').indexOf('首次扫描') === 0,
      'file_count=' + (impA && impA.file_count) + ' summary=' + (impA && impA.auto_summary));

    // 二次扫描：必须给出真实的增量结论（顺带守住 buildSummary 字段名错位的老 bug）
    fsMod.writeFileSync(pathMod.join(repoA, 'added-later.js'), 'y\n');
    const repoAId = ((impCreated || []).find(x => x.name === '测试·repo-a') || {}).id;
    r = await req('POST', '/api/projects/' + repoAId + '/scan');
    check('二次扫描成功', r.body.ok && r.body.data.result && r.body.data.result.path_valid === 1,
      JSON.stringify(r.body).slice(0, 180));
    const sum2 = (r.body.data.result || {}).summary || '';
    check('二次扫描结论含真实增量（文件数 +1）', /文件数 \+1/.test(sum2), sum2);
    check('二次扫描结论不含 NaN / 路径无效', !/NaN/.test(sum2) && sum2.indexOf('路径无效') < 0, sum2);

    // 再扫一遍：已入库的应被标记，避免重复导入
    r = await req('POST', '/api/projects/discover', { root: tmpRoot, maxDepth: 2, stopAtRepo: true });
    const dMap = {};
    ((r.body.data.items) || []).forEach(x => { dMap[x.name] = x; });
    check('已入库项目标记 already=true', !!(dMap['repo-a'] && dMap['repo-a'].already === true),
      JSON.stringify(((r.body.data.items) || []).map(x => [x.name, x.already])));
    check('未入库项目标记 already=false', !!(dMap['repo-b'] && dMap['repo-b'].already === false));

    // 去重与边界
    r = await req('POST', '/api/projects/import', { items: [{ name: '重复', folder_path: repoA }], scan: false });
    check('重复路径被去重', r.body.ok && r.body.data.added === 0, JSON.stringify(r.body.data || {}).slice(0, 160));
    r = await req('POST', '/api/projects/import', { items: [{ name: 'x', folder_path: repoA }, { name: 'y', folder_path: repoA }], scan: false });
    check('同一请求内重复路径只算一次', r.body.ok && r.body.data.added === 0);
    r = await req('POST', '/api/projects/import', { items: [] });
    check('空清单被拒绝', r.body.ok === false);
    r = await req('POST', '/api/projects/import', { items: [{ name: 'z', folder_path: '   ' }] });
    check('空路径被拒绝', r.body.ok === false);

    for (const it of impCreated) await req('DELETE', '/api/projects/' + it.id);
  }
  try { fsMod.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) { }
  r = await req('GET', '/api/projects');
  check('导入测试项目已全部清理', r.body.data.length === projectCount, '实际 ' + r.body.data.length);

  // 21 扫描结论生成（纯函数，不依赖服务）
  //    守住"buildSummary 取错字段名 → 每次结论都写成『路径无效』"的老 bug：
  //    它不抛异常、不影响其它指标，只让结论字段静默失真，靠端到端断言容易漏。
  section('21. 扫描结论生成');
  const scannerLib = require('../server/lib/scanner');
  const H = { score: 82, label: '健康' };
  const baseResult = {
    path_valid: 1, file_count: 230, code_lines: 13414, is_git: 1, dirty_count: 0,
    ahead: 1, behind: 0, last_commit_hash: 'aaa', last_commit_msg: 'v1.4 会话 ID 回传',
    recent_files: [{ path: 'C:\\p\\server\\scanner.js', mtime: '', size: 1 }]
  };
  const ss1 = scannerLib.buildSummary(baseResult, null, H);
  check('首次扫描结论含真实文件数与代码行', ss1.indexOf('首次扫描：共 230 个文件、约 13414 行代码') === 0, ss1);
  check('首次扫描结论含最近提交与健康度',
    ss1.indexOf('最近提交「v1.4 会话 ID 回传」') >= 0 && ss1.indexOf('健康度 82（健康）') >= 0, ss1);
  check('首次扫描结论不是「路径无效」兜底', ss1.indexOf('路径无效') < 0, ss1);

  const ss2 = scannerLib.buildSummary(Object.assign({}, baseResult, {
    file_count: 232, code_lines: 13417, last_commit_hash: 'ccc', last_commit_msg: '新增扫描引擎',
    dirty_count: 3, behind: 2
  }), { file_count: '230', code_lines: '13414', last_commit_hash: 'aaa' }, H);
  check('增量结论给出带符号的差值', ss2.indexOf('文件数 +2、代码行 +3') >= 0, ss2);
  check('增量结论识别新增提交与最近改动',
    ss2.indexOf('新增提交 新增扫描引擎') >= 0 && ss2.indexOf('最近改动集中在 scanner.js') >= 0, ss2);
  check('增量结论含工作区与远端状态',
    ss2.indexOf('有 3 个文件未提交') >= 0 && ss2.indexOf('落后远端 2 个提交') >= 0, ss2);
  check('增量结论含健康度', ss2.indexOf('健康度 82（健康）') >= 0, ss2);
  check('任何结论都不含 NaN', !/NaN/.test(ss1) && !/NaN/.test(ss2), ss1 + ' | ' + ss2);

  const ss3 = scannerLib.buildSummary(Object.assign({}, baseResult, { path_valid: 0 }), null, H);
  check('路径无效时才给出路径无效提示',
    ss3 === '路径无效，无法扫描。请检查文件夹是否已被移动或删除。', ss3);
  const ss4 = scannerLib.buildSummary({ pathValid: true, fileCount: 5, codeLines: 9, isGit: false, dirtyTotal: 0 }, null, H);
  check('兼容历史驼峰字段且不算出 NaN', ss4.indexOf('共 5 个文件') >= 0 && !/NaN/.test(ss4), ss4);

  // 22 系统目录选择器（唤起本机「选择文件夹」窗口）
  //    ⚠️ 这个接口的效果是「在屏幕上弹一个模态窗口」。测试**绝不能**让它真弹 ——
  //    真弹出来会挂住整个用例，直到有人去点一下关闭。
  //    因此顺序是：先 GET 探测能力与是否处于测试桩模式，确认是桩才走 POST 成功路径。
  section('22. 系统目录选择器');
  r = await req('GET', '/api/bootstrap');
  check('bootstrap 下发 pickFolder 能力', !!(r.body.data && r.body.data.cap && r.body.data.cap.pickFolder
    && typeof r.body.data.cap.pickFolder.ok === 'boolean'), JSON.stringify(r.body.data && r.body.data.cap));

  r = await req('GET', '/api/system/pick-folder');
  check('GET /api/system/pick-folder 能力探测成功', r.status === 200 && r.body.ok, 'status=' + r.status);
  const pickCap = r.body.data || {};
  check('探测结果含 supported 与 reason',
    typeof pickCap.supported === 'boolean' && typeof pickCap.reason === 'string', JSON.stringify(pickCap));
  check('本平台支持由服务端唤起系统选择窗口（或已处于桩模式）', pickCap.supported === true, JSON.stringify(pickCap));
  check('已处于测试桩模式（PM_PICKER_FAKE）—— 否则后续用例会真的弹窗',
    pickCap.fake === true, 'fake=' + pickCap.fake + '；请在隔离实例上带 PM_PICKER_FAKE 跑');

  if (pickCap.fake) {
    r = await req('POST', '/api/system/pick-folder', {});
    check('POST 唤起成功且未取消',
      r.status === 200 && r.body.ok && r.body.data.supported === true && r.body.data.canceled === false,
      JSON.stringify(r.body).slice(0, 220));
    check('返回所选目录的绝对路径', /[\\/]/.test(String(r.body.data.path || '')), JSON.stringify(r.body.data));
    check('返回带 fake 标记（便于区分桩与真实）', r.body.data.fake === true);

    r = await req('POST', '/api/system/pick-folder', { defaultPath: 'Z:\\不存在的目录\\xyz' });
    check('非法初始目录被忽略而不是报错', r.status === 200 && r.body.ok && r.body.data.canceled === false,
      JSON.stringify(r.body).slice(0, 200));
  } else {
    console.log('  （跳过 POST 成功路径：未检测到 PM_PICKER_FAKE，避免真的弹出选择窗口）');
  }

  // 22b 纯函数层（在测试进程内跑，不经过服务，绝不会弹窗）
  const fp = require('../server/lib/folderPicker');
  const supWin = fp.evaluateSupport({ platform: 'win32' });
  check('支持判断：win32 可用', supWin.ok === true && supWin.reason === 'ok');
  // 回归（用户报的 bug）：darwin 曾被判「平台不支持」→ bootstrap 的 cap.pickFolder.ok=false
  // → 前端把「扫描目录导入」弹窗里的「浏览…」按钮灰掉，macOS 上根本点不了。
  const supMac = fp.evaluateSupport({ platform: 'darwin' });
  check('支持判断：darwin 可用（osascript choose folder）',
    supMac.ok === true && supMac.reason === 'ok', JSON.stringify(supMac));
  const supLinuxOk = fp.evaluateSupport({ platform: 'linux', hasHelper: true });
  check('支持判断：linux 装了 zenity/kdialog 即可用',
    supLinuxOk.ok === true && supLinuxOk.reason === 'ok', JSON.stringify(supLinuxOk));
  const supLinuxNo = fp.evaluateSupport({ platform: 'linux', hasHelper: false });
  check('支持判断：linux 缺 zenity/kdialog 时说明原因',
    supLinuxNo.ok === false && supLinuxNo.reason === 'platform' && /zenity/.test(supLinuxNo.message),
    JSON.stringify(supLinuxNo));
  const supOther = fp.evaluateSupport({ platform: 'freebsd' });
  check('支持判断：未知平台不可用且说明平台原因',
    supOther.ok === false && supOther.reason === 'platform' && /freebsd/.test(supOther.message),
    JSON.stringify(supOther));
  const supOff = fp.evaluateSupport({ platform: 'win32', disabledByEnv: true });
  check('支持判断：环境变量可关闭',
    supOff.ok === false && supOff.reason === 'disabled', JSON.stringify(supOff));

  check('回环识别：127.0.0.1 / ::1 / ::ffff:127.0.0.1 都算本机',
    fp.isLoopback('127.0.0.1') && fp.isLoopback('::1') && fp.isLoopback('::ffff:127.0.0.1'));
  check('回环识别：局域网地址与空值不算本机',
    !fp.isLoopback('192.168.1.9') && !fp.isLoopback('::ffff:192.168.1.9') && !fp.isLoopback(''), '安全边界');

  const psScript = fp._internals.buildScript({
    outFile: 'C:\\tmp\\o.txt', title: "选'a", defaultPath: "C:\\x'y"
  });
  check('脚本对单引号做了 PowerShell 双写转义',
    psScript.indexOf("'选''a'") >= 0 && psScript.indexOf("'C:\\x''y'") >= 0, '注入安全');
  check('脚本含 FolderBrowserDialog（模态选择框）', /New-Object System\.Windows\.Forms\.FolderBrowserDialog/.test(psScript));
  check('脚本结果写文件而不是 stdout', /WriteAllText/.test(psScript) && /UTF8Encoding\(\$false\)/.test(psScript));
  check('脚本先探测有无交互桌面', /UserInteractive/.test(psScript) && /NOINTERACTIVE/.test(psScript));
  check('脚本不拼接任何外部输入到命令位置', !/\biex\b|Invoke-Expression/i.test(psScript));

  // macOS 通道（osascript）—— 纯函数，不弹窗
  const osa = fp._internals.buildOsascript({ title: '选"a', defaultPath: '/Users/me/a b' });
  check('osascript 脚本弹 choose folder 并返回 POSIX 路径',
    /choose folder with prompt/.test(osa) && /return POSIX path of/.test(osa), JSON.stringify(osa));
  check('osascript 对标题里的双引号做了字面量转义', osa.indexOf('"选\\"a"') >= 0, JSON.stringify(osa));
  check('osascript 初始目录走 default location 字面量',
    /default location \(POSIX file "\/Users\/me\/a b"\)/.test(osa), JSON.stringify(osa));
  check('osascript 脚本不含任何「执行外部命令」语句', !/do shell script|osascript|sh -c/i.test(osa), '注入安全');
  const osaNL = fp._internals.buildOsascript({ title: 'a\nb' });
  check('osascript 字面量里的换行被剔除（不能截断脚本）', osaNL.indexOf('"a b"') >= 0, JSON.stringify(osaNL));
  check('POSIX 路径去掉尾斜杠（根目录与空串除外）',
    fp._internals.normPosixPath('/Users/me/Work/') === '/Users/me/Work'
    && fp._internals.normPosixPath('/') === '/'
    && fp._internals.normPosixPath('') === '');

  // Linux 通道（zenity / kdialog）—— 纯函数，不弹窗
  check('Linux 助手探测：空 PATH 找不到命令', fp._internals.findLinuxHelper('') === null);
  const lcmd = fp._internals.buildLinuxCmd({
    helper: { name: 'zenity', cmd: '/usr/bin/zenity' }, title: 'T', defaultPath: '/home/me/x'
  });
  check('zenity 用 --directory 且初始目录以 / 结尾',
    !!lcmd && lcmd.cmd === '/usr/bin/zenity' && lcmd.args.indexOf('--directory') >= 0
    && lcmd.args.indexOf('--filename=/home/me/x/') >= 0, JSON.stringify(lcmd));
  const kcmd = fp._internals.buildLinuxCmd({
    helper: { name: 'kdialog', cmd: '/usr/bin/kdialog' }, title: 'T', defaultPath: '/home/me/x'
  });
  check('kdialog 用 --getexistingdirectory 且参数走 argv 数组',
    !!kcmd && kcmd.args[0] === '--getexistingdirectory' && kcmd.args[1] === '/home/me/x'
    && kcmd.args.indexOf('--title') >= 0, JSON.stringify(kcmd));

  // 桩模式必须与平台无关：isSupported 先看 PM_PICKER_FAKE 再看平台，
  // 否则非 Windows 上整套接口测试会全部卡在 supported 这一关（macOS 上就是这么红的）
  const savedFpFake = process.env.PM_PICKER_FAKE;
  process.env.PM_PICKER_FAKE = '/tmp/pm-fake-dir';
  const supFake = fp.isSupported();
  check('桩模式下能力判定与平台无关（ok + fake 标记）',
    supFake.ok === true && supFake.fake === true, JSON.stringify(supFake));
  if (savedFpFake === undefined) delete process.env.PM_PICKER_FAKE; else process.env.PM_PICKER_FAKE = savedFpFake;

  // 桩值可切换成「取消」——在测试进程内改 env，不影响服务端
  const savedFake = process.env.PM_PICKER_FAKE;
  process.env.PM_PICKER_FAKE = '__CANCEL__';
  const cancelRes = await fp.pickFolder({});
  check('桩为取消时返回 canceled 且无路径',
    cancelRes.canceled === true && cancelRes.path === '' && cancelRes.supported === true, JSON.stringify(cancelRes));
  if (savedFake === undefined) delete process.env.PM_PICKER_FAKE; else process.env.PM_PICKER_FAKE = savedFake;

  // 23 扫描器排除规则（纯函数 + 系统临时目录，不连服务）
  //    守住「扫描器把服务自己的原子写 tmp 当项目文件」的老 bug：store.js 的原子写会在
  //    数据目录留下 `<表名>.csv.<pid>.tmp`，而 Projennial 自己也在被监控的清单里
  //    → 结论写成「最近改动集中在 scans.csv.39024.tmp」，file_count 也被那瞬间存在的
  //    tmp 污染成假增量。名字白名单拦不住（pid 是动态的），只能按后缀匹配。
  section('23. 扫描器排除规则');
  const walkRoot = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'pm-walk-'));
  const wf = (rel, content) => {
    const full = pathMod.join(walkRoot, rel);
    fsMod.mkdirSync(pathMod.dirname(full), { recursive: true });
    fsMod.writeFileSync(full, content || 'x\n');
    return full;
  };
  wf('app.js', 'const a = 1;\n');
  wf('index.js', 'const b = 2;\n');
  wf('scans.csv.39024.tmp', 'tmp');        // 服务端原子写的中间文件
  wf('notes.TMP', 'tmp');                  // 大写后缀
  wf('sub/projects.csv.777.tmp', 'tmp');   // 子目录里的中间文件
  wf('node_modules/dep.js', 'y\n');        // 名字白名单：原有行为不能被这次改动破坏

  const wr = await scannerLib.walk(walkRoot, {});
  const wrNames = wr.recent.map(x => pathMod.basename(x.path));
  check('*.tmp 不计入文件数', wr.fileCount === 2, 'fileCount=' + wr.fileCount + '，实际计入 ' + JSON.stringify(wrNames));
  check('最近改动列表里没有 tmp 残留',
    wr.recent.length === 2 && wr.recent.every(x => !/\.tmp$/i.test(x.path)), JSON.stringify(wrNames));
  check('正常文件仍被统计到', wr.recent.some(x => pathMod.basename(x.path) === 'app.js'), JSON.stringify(wrNames));
  check('后缀规则默认生效且挂在导出的常量上',
    Array.isArray(scannerLib.DEFAULT_EXCLUDE_PATTERNS) && scannerLib.DEFAULT_EXCLUDE_PATTERNS.indexOf('\\.tmp$') >= 0);

  const wrOff = await scannerLib.walk(walkRoot, { excludePatterns: ['\\.nothing$'] });
  check('excludePatterns 可覆盖（关掉后 tmp 重新计入 5 个文件）', wrOff.fileCount === 5, 'fileCount=' + wrOff.fileCount);
  const wrCustom = await scannerLib.walk(walkRoot, { exclude: ['node_modules'], excludePatterns: ['\\.csv\\.\\d+\\.tmp$'] });
  check('自定义 exclude 名单也不会让 tmp 规则失效',
    wrCustom.fileCount === 3 && wrCustom.recent.every(x => !/\.csv\.\d+\.tmp$/i.test(x.path)),
    'fileCount=' + wrCustom.fileCount + '，实际计入 ' + JSON.stringify(wrCustom.recent.map(x => pathMod.basename(x.path))));
  fsMod.rmSync(walkRoot, { recursive: true, force: true });

  // 23b 端到端：让「被扫描目录里真的躺着服务自己的原子写 tmp」
  //     上面 23 是纯函数层；这里复现线上原始症状 —— 服务自己的 data/ 目录同时是
  //     被扫描对象（Projennial 监控自己），结论写成「最近改动集中在 scans.csv.39024.tmp」。
  //     断言用「删掉 tmp 前后文件数是否一致」来判，不依赖 data/ 里到底有几个文件。
  const pmBaseDir = process.env.PM_BASE_DIR;
  if (pmBaseDir) {
    const TMP_PROBE = '__tmp排除验证__';
    const dataDir = pathMod.join(pmBaseDir, 'data');
    const fakeTmp = pathMod.join(dataDir, 'scans.csv.99999.tmp');
    try {
      fsMod.writeFileSync(fakeTmp, 'x');
      r = await req('POST', '/api/projects', { name: TMP_PROBE, folder_path: dataDir });
      check('构造验证项目成功', r.body.ok === true && !!(r.body.data && r.body.data.id), JSON.stringify(r.body).slice(0, 200));
      const probeId = r.body.ok && r.body.data ? r.body.data.id : '';
      if (probeId) {
        const s1 = await req('POST', '/api/projects/' + probeId + '/scan');
        const s2 = await req('POST', '/api/projects/' + probeId + '/scan');  // tmp 仍在
        if (s1.body.ok && s2.body.ok) {
          const res1 = s1.body.data.result, res2 = s2.body.data.result;
          check('带 tmp 的目录仍能正常扫描', res1.path_valid === 1 && res2.path_valid === 1,
            JSON.stringify({ a: res1.path_valid, b: res2.path_valid }));
          fsMod.unlinkSync(fakeTmp);
          const s3 = await req('POST', '/api/projects/' + probeId + '/scan');
          const res3 = s3.body.data.result;
          check('删掉 tmp 后文件数不变（tmp 完全不计入）', res3.file_count === res1.file_count,
            `含 tmp ${res1.file_count} → 删掉后 ${res3.file_count}`);
          check('扫描结论里不出现 .tmp', String(res1.summary).indexOf('.tmp') < 0, res1.summary);
          check('最近改动清单里不出现 .tmp',
            JSON.stringify(res1.recent_files || []).indexOf('.tmp') < 0,
            JSON.stringify(res1.recent_files || []).slice(0, 200));
        } else {
          check('带 tmp 的目录仍能正常扫描', false, '扫描接口失败：' + JSON.stringify(s1.body).slice(0, 160));
        }
        await req('DELETE', '/api/projects/' + probeId);
      }
    } finally {
      try { fsMod.unlinkSync(fakeTmp); } catch (e) { }
    }
    r = await req('GET', '/api/projects');
    check('验证项目已清理', !(r.body.data || []).some(p => p.name === TMP_PROBE));
  } else {
    console.log('  （跳过 23b：未拿到 PM_BASE_DIR，无法构造「服务自身数据目录」场景）');
  }

  // 24 调度器失败上报（纯函数，在测试进程内跑，不连服务）
  //    守住「scanTick 丢弃 scanAll 返回值 → 逐项失败全静默」的老 bug：scanAll 不抛异常，
  //    失败收在 results[].error 里；汇总处不打日志就等于没有失败信号 ——
  //    2026-09-14 那次连续 9 次（约 4 小时）写盘失败就是这样一句日志都没留下。
  section('24. 调度器失败上报');
  const { Scheduler } = require('../server/lib/scheduler');
  const mkSched = (projects, scanAllFn) => {
    const logs = [];
    const sc = new Scheduler({
      config: { scan: { enabled: true, intervalMin: 30 }, night: {} },
      getProjects: async () => projects,
      getTasks: async () => [],
      store: { append: async () => 1, update: async () => 1 },
      scanAllFn,
      log: (m) => logs.push(String(m))
    });
    return { sc, logs };
  };
  const threeProjects = [
    { id: 'p1', name: '项目甲', scan_enabled: '1' },
    { id: 'p2', name: '项目乙', scan_enabled: '1' },
    { id: 'p3', name: '项目丙', scan_enabled: '1' }
  ];

  let scCase = mkSched(threeProjects, async () => ([
    { id: 'p1', name: '项目甲', ok: true },
    { id: 'p2', name: '项目乙', ok: false, error: 'EPERM: rename 失败' },
    { id: 'p3', name: '项目丙', ok: false, error: '路径不存在' }
  ]));
  await scCase.sc.scanTick();
  check('失败项目逐个打到日志（带项目名与原因）',
    scCase.logs.some(l => l.indexOf('项目乙') >= 0 && l.indexOf('EPERM') >= 0)
    && scCase.logs.some(l => l.indexOf('项目丙') >= 0 && l.indexOf('路径不存在') >= 0),
    scCase.logs.join(' | '));
  check('汇总行同时给出成功数与失败数',
    scCase.logs.some(l => /成功 1/.test(l) && /失败 2/.test(l)), scCase.logs.join(' | '));

  scCase = mkSched(threeProjects, async () => threeProjects.map(p => ({ id: p.id, name: p.name, ok: true })));
  await scCase.sc.scanTick();
  check('全部成功时不误报失败',
    scCase.logs.some(l => /成功 3、失败 0/.test(l)) && !scCase.logs.some(l => /扫描失败 ·/.test(l)),
    scCase.logs.join(' | '));

  scCase = mkSched(threeProjects, async () => undefined);
  await scCase.sc.scanTick();
  check('scanAllFn 没返回结果时不谎报「完成」',
    scCase.logs.some(l => /没拿到扫描结果/.test(l)), scCase.logs.join(' | '));

  scCase = mkSched(threeProjects, async () => ([{ id: 'p1', name: '项目甲', ok: true }]));
  await scCase.sc.scanTick();
  check('项目数与结果数对不上时点名「未返回」',
    scCase.logs.some(l => /未返回 2/.test(l)), scCase.logs.join(' | '));

  scCase = mkSched(threeProjects, async () => { throw new Error('开关关掉时不该被调用'); });
  scCase.sc.ctx.config = { scan: { enabled: false } };
  await scCase.sc.scanTick();
  check('扫描开关关闭时不产生任何日志', scCase.logs.length === 0, scCase.logs.join(' | '));

  scCase = mkSched([{ id: 'p1', name: '项目甲', scan_enabled: '1' }], async () => ([
    { id: 'p1', name: '项目甲', ok: false, error: '磁盘写不进去（EPERM）' }
  ]));
  const nightRes = await scCase.sc.runNightCycle('simulate');
  check('夜间轮次同样上报扫描失败项',
    scCase.logs.some(l => l.indexOf('项目甲') >= 0 && l.indexOf('EPERM') >= 0), scCase.logs.join(' | '));
  check('夜间轮次只把成功项计入 scanned_projects',
    nightRes.ok === true && nightRes.record.scanned_projects === 0, JSON.stringify(nightRes.record));

  // 24b 立即执行包含示例任务、自动夜间仍跳过示例（2026-09-21 修「立即模拟夜间执行」总是派发 0）
  const mkDispatchSched = () => {
    const dispatched = [];
    const tasks = [
      { id: 't1', project_id: 'p1', title: '示例任务甲', status: 'todo', is_demo: '1', priority: 'P0', type: 'requirement', run_count: '0' },
      { id: 't2', project_id: 'p1', title: '真实任务乙', status: 'todo', is_demo: '0', priority: 'P1', type: 'requirement', run_count: '0' }
    ];
    const sc = new Scheduler({
      config: { scan: { enabled: false }, night: { maxParallel: 2 } },
      getProjects: async () => [{ id: 'p1', name: '项目甲', scan_enabled: '1', folder_path: PROJ_WEB }],
      getTasks: async () => tasks,
      store: { append: async () => 1, update: async () => 1 },
      scanAllFn: async () => [{ id: 'p1', name: '项目甲', ok: true }],
      buildPromptFn: () => ({ prompt: 'x' }),
      dispatchFn: async (ctx) => { dispatched.push(ctx.task.id); return { ok: true, output: 'ok' }; },
      log: () => {}
    });
    return { sc, dispatched };
  };
  const manRun = mkDispatchSched();
  await manRun.sc.runNightCycle('simulate');
  check('立即执行包含示例任务', manRun.dispatched.length === 2 && manRun.dispatched.indexOf('t1') >= 0 && manRun.dispatched.indexOf('t2') >= 0,
    JSON.stringify(manRun.dispatched));
  const nightRun = mkDispatchSched();
  await nightRun.sc.runNightCycle('night');
  check('自动夜间跳过示例任务', nightRun.dispatched.length === 1 && nightRun.dispatched[0] === 't2',
    JSON.stringify(nightRun.dispatched));

  // 25 目标队列（Feature Queue，v1.7）
  //    独立项目做隔离，跑完连项目一起删（项目删除会级联清空它的队列项）。
  //    覆盖：CRUD / manual 评估提示词 / apply 回写 / 标题匹配容错（大小写+空白）/
  //          未知标题记录 / 解析失败报错 / depends_on 保存与标题→id 解析 / to-task 联动。
  section('25. 目标队列');
  r = await req('POST', '/api/projects', { name: '__队列测试项目__', folder_path: PROJ_WEB });
  check('创建队列测试项目', r.body.ok && r.body.data && r.body.data.id, JSON.stringify(r.body).slice(0, 160));
  const qPid = r.body.ok && r.body.data ? r.body.data.id : null;

  r = await req('GET', '/api/queue?project_id=' + qPid);
  check('GET /api/queue 初始为空数组', r.body.ok && Array.isArray(r.body.data) && r.body.data.length === 0);

  r = await req('POST', '/api/queue', { project_id: qPid, title: '登录功能', description: '支持账号密码登录' });
  check('POST 创建队列项', r.body.ok && r.body.data && r.body.data.id, JSON.stringify(r.body).slice(0, 200));
  const qA = r.body.data || {};
  check('新队列项默认 draft 且 sort_order=1', qA.status === 'draft' && parseInt(qA.sort_order, 10) === 1,
    JSON.stringify({ status: qA.status, sort_order: qA.sort_order }));

  r = await req('POST', '/api/queue', { project_id: qPid, title: '数据导出' });
  const qB = r.body.ok ? r.body.data : null;
  check('第二项 sort_order=2', qB && parseInt(qB.sort_order, 10) === 2, qB && qB.sort_order);

  r = await req('POST', '/api/queue', { project_id: qPid, title: '报表界面' });
  const qC = r.body.ok ? r.body.data : null;
  check('第三项创建成功', !!qC);

  r = await req('POST', '/api/queue', { project_id: qPid, title: '   ' });
  check('空标题被拒绝', r.body.ok === false);
  r = await req('POST', '/api/queue', { title: '缺项目' });
  check('缺 project_id 被拒绝', r.body.ok === false);

  // depends_on 保存：存队列项 id，逗号分隔
  r = await req('PATCH', '/api/queue/' + qB.id, { depends_on: qA.id });
  check('PATCH 保存 depends_on', r.body.ok && r.body.data.depends_on === qA.id, JSON.stringify(r.body.data || {}).slice(0, 140));

  // manual 通道评估：只生成提示词，不做任何外部调用
  const qChanBefore = ((await req('GET', '/api/settings')).body.data || {}).dispatch_channel;
  await req('POST', '/api/settings', { dispatch_channel: 'manual' });
  r = await req('POST', '/api/queue/evaluate', { project_id: qPid });
  check('manual 评估返回 prompt', r.body.ok && r.body.data.channel === 'manual' && String(r.body.data.prompt).length > 100,
    JSON.stringify(r.body).slice(0, 200));
  const evalPrompt = (r.body.data || {}).prompt || '';
  check('评估提示词含全部队列项标题', ['登录功能', '数据导出', '报表界面'].every(t => evalPrompt.indexOf(t) >= 0));
  check('评估提示词含输出契约（```json / items / overview）',
    evalPrompt.indexOf('```json') >= 0 && evalPrompt.indexOf('"items"') >= 0 && evalPrompt.indexOf('"overview"') >= 0);
  check('评估提示词含项目上下文', evalPrompt.indexOf('__队列测试项目__') >= 0);

  r = await req('POST', '/api/queue/evaluate', { project_id: qPid, feedback: '把登录功能提前，它依赖数据导出' });
  check('调整反馈进入评估提示词', r.body.ok && String(r.body.data.prompt).indexOf('把登录功能提前') >= 0);

  r = await req('POST', '/api/queue/evaluate', { project_id: '不存在的项目ID' });
  check('评估不存在的项目返回 404', r.status === 404, 'status=' + r.status);
  r = await req('GET', '/api/projects');
  const demoPid = ((r.body.data || [])[0] || {}).id || '';
  r = await req('POST', '/api/queue/evaluate', { project_id: demoPid });
  check('空队列项目评估被拒绝', r.body.ok === false, JSON.stringify(r.body).slice(0, 120));

  // apply：manual 粘贴原文（带 ```json 代码块），标题大小写/空白容错，未知标题记入 unmatched
  const assessJson = '```json\n' + JSON.stringify({
    overview: '先登录后导出，报表最后做',
    items: [
      { title: ' 登录功能 ', priority: 'p0', complexity: 2, depends_on: ['数据导出'], summary: '核心链路', dev_prompt: '实现登录…', sort_order: 2 },
      { title: '数据导出', priority: 'P1', complexity: 1, depends_on: [], summary: '依赖登录态', dev_prompt: '实现导出…', sort_order: 1 },
      { title: '不存在的功能', priority: 'P2', complexity: 1, depends_on: [], summary: 'x', dev_prompt: 'y', sort_order: 3 }
    ]
  }) + '\n```';
  r = await req('POST', '/api/queue/apply', { project_id: qPid, assessment: assessJson });
  check('apply 接受带代码块的 JSON 字符串', r.body.ok && r.body.data.applied === 2, JSON.stringify(r.body).slice(0, 240));
  check('未知标题记入 unmatched', r.body.ok && (r.body.data.unmatched || []).indexOf('不存在的功能') >= 0,
    JSON.stringify(r.body.data && r.body.data.unmatched));
  check('overview 原样返回', r.body.ok && r.body.data.overview === '先登录后导出，报表最后做');

  r = await req('GET', '/api/queue?project_id=' + qPid);
  const qaA = (r.body.data || []).find(x => x.id === qA.id);
  const qaB = (r.body.data || []).find(x => x.id === qB.id);
  check('apply 回写 status→evaluated', qaA && qaA.status === 'evaluated');
  check('apply 回写 priority（小写 p0 归一化为 P0）', qaA && qaA.priority === 'P0', qaA && qaA.priority);
  check('apply 回写 complexity / ai_summary / dev_prompt',
    qaA && parseInt(qaA.complexity, 10) === 2 && qaA.ai_summary === '核心链路' && qaA.dev_prompt === '实现登录…',
    JSON.stringify(qaA && { cx: qaA.complexity, s: qaA.ai_summary, p: qaA.dev_prompt }).slice(0, 200));
  check('apply 回写 assessed_at', qaA && !!qaA.assessed_at, qaA && qaA.assessed_at);
  check('depends_on 按标题解析为队列项 id', qaA && qaA.depends_on === qB.id, qaA && qaA.depends_on);
  check('apply 回写 sort_order', qaA && parseInt(qaA.sort_order, 10) === 2 && qaB && parseInt(qaB.sort_order, 10) === 1,
    JSON.stringify({ a: qaA && qaA.sort_order, b: qaB && qaB.sort_order }));
  check('GET 列表按 sort_order 排序', (() => {
    const l = r.body.data || [];
    return l.every((x, i) => i === 0 || parseInt(l[i - 1].sort_order, 10) <= parseInt(x.sort_order, 10));
  })());

  r = await req('POST', '/api/queue/apply', { project_id: qPid, assessment: '这不是 JSON，根本没有结构' });
  check('解析失败返回 ok:false 且不写库', r.body.ok === false, JSON.stringify(r.body).slice(0, 140));
  r = await req('POST', '/api/queue/apply', { project_id: qPid, assessment: { items: 'nope' } });
  check('items 非数组被拒绝', r.body.ok === false);

  r = await req('PATCH', '/api/queue/' + qA.id, { status: '不存在的态' });
  check('非法 status 被拒绝', r.body.ok === false);
  r = await req('PATCH', '/api/queue/' + qA.id, { priority: 'P9' });
  check('非法 priority 被拒绝', r.body.ok === false);
  r = await req('PATCH', '/api/queue/' + qA.id, { complexity: 99 });
  check('complexity 越界被钳制到 5', r.body.ok && parseInt(r.body.data.complexity, 10) === 5, r.body.data && r.body.data.complexity);

  // 转任务：仅 confirmed 允许
  r = await req('POST', '/api/queue/' + qB.id + '/to-task');
  check('未确认的队列项禁止转任务', r.body.ok === false, JSON.stringify(r.body).slice(0, 140));
  r = await req('POST', '/api/queue/' + qA.id + '/confirm');
  check('确认后 status→confirmed', r.body.ok && r.body.data.status === 'confirmed');
  r = await req('POST', '/api/queue/' + qA.id + '/to-task');
  check('confirmed 队列项可转任务', r.body.ok && r.body.data.task && r.body.data.task.id, JSON.stringify(r.body).slice(0, 240));
  const qTask = (r.body.data || {}).task || {};
  check('任务字段继承队列项（title/project_id/type/priority）',
    qTask.title === '登录功能' && qTask.project_id === qPid && qTask.type === 'requirement' && qTask.priority === 'P0',
    JSON.stringify(qTask).slice(0, 220));
  check('队列项转任务后 status→doing', r.body.data.item && r.body.data.item.status === 'doing');
  r = await req('GET', '/api/tasks');
  check('任务表已包含转出的任务', (r.body.data || []).some(t => t.id === qTask.id));
  if (qTask.id) await req('DELETE', '/api/tasks/' + qTask.id);

  // 回归：to-task 的 CAS 保护——重复 / 并发不再静默复制任务
  r = await req('POST', '/api/queue/' + qA.id + '/to-task');
  check('重复 to-task 被拒绝（已是 doing）', r.body.ok === false && /已转为任务/.test(r.body.error || ''),
    JSON.stringify(r.body).slice(0, 140));

  // 悬空依赖清理：删除被依赖的项后，其它项 depends_on 里的 id 被剔除
  await req('PATCH', '/api/queue/' + qB.id, { depends_on: qA.id });
  r = await req('DELETE', '/api/queue/' + qA.id);
  check('DELETE 被依赖的队列项', r.body.ok && r.body.data.deleted === 1);
  r = await req('GET', '/api/queue?project_id=' + qPid);
  const qaB2 = (r.body.data || []).find(x => x.id === qB.id);
  check('删除后 depends_on 悬空 id 被清理', qaB2 && qaB2.depends_on === '', qaB2 && qaB2.depends_on);

  // 并发 to-task：3 个并发请求只允许 1 个成功，任务表只多一条
  r = await req('POST', '/api/queue', { project_id: qPid, title: '并发转任务项' });
  const qD = r.body.ok ? r.body.data : null;
  if (qD) await req('POST', '/api/queue/' + qD.id + '/confirm');
  const qBefore = await req('GET', '/api/tasks');
  const nBefore = ((qBefore.body.data || []).filter(t => t.title === '并发转任务项')).length;
  const conc = qD ? await Promise.all([1, 2, 3].map(() => req('POST', '/api/queue/' + qD.id + '/to-task'))) : [];
  const nOk = conc.filter(x => x.body.ok).length;
  r = await req('GET', '/api/tasks');
  const nAfter = ((r.body.data || []).filter(t => t.title === '并发转任务项')).length;
  check('并发 to-task 只有一个成功', nOk === 1, 'ok=' + nOk);
  check('并发 to-task 只建一条任务', nAfter - nBefore === 1, `before=${nBefore} after=${nAfter}`);

  // 同名项不自动匹配：无法确定评估结果归属，连同原因记入 unmatched
  r = await req('POST', '/api/queue', { project_id: qPid, title: '同名功能' });
  const qE1 = r.body.ok ? r.body.data : null;
  r = await req('POST', '/api/queue', { project_id: qPid, title: '同名功能' });
  const qE2 = r.body.ok ? r.body.data : null;
  if (qE1 && qE2) {
    r = await req('POST', '/api/queue/apply', { project_id: qPid, assessment: { items: [{ title: '同名功能', priority: 'P1', complexity: 1, depends_on: [], summary: 's', dev_prompt: 'p', sort_order: 9 }] } });
    check('同名项不自动匹配并记入 unmatched',
      r.body.ok && r.body.data.applied === 0 && (r.body.data.unmatched || []).some(u => /同名功能/.test(u) && /未自动匹配/.test(u)),
      JSON.stringify(r.body.data).slice(0, 200));
  }

  // AI 给出非法 priority / complexity 时保留队列项原有值，不静默清空
  r = await req('POST', '/api/queue/apply', { project_id: qPid, assessment: { items: [{ title: '数据导出', priority: 'urgent', complexity: 9, depends_on: [], summary: '', dev_prompt: '', sort_order: 1 }] } });
  const qbKeep = ((await req('GET', '/api/queue?project_id=' + qPid)).body.data || []).find(x => x.id === qB.id);
  check('非法评估值保留旧值（priority/complexity）',
    qbKeep && qbKeep.priority === 'P1' && parseInt(qbKeep.complexity, 10) === 1,
    JSON.stringify(qbKeep && { p: qbKeep.priority, c: qbKeep.complexity }));


  r = await req('DELETE', '/api/queue/' + qC.id);
  check('DELETE 队列项', r.body.ok && r.body.data.deleted === 1);
  r = await req('GET', '/api/queue/不存在的ID');
  check('不存在的队列项返回 404', r.status === 404, 'status=' + r.status);

  // 清理：删项目会级联清空它的队列；还原派发通道设置
  if (qPid) await req('DELETE', '/api/projects/' + qPid);
  r = await req('GET', '/api/queue?project_id=' + qPid);
  check('删除项目后队列清空（级联）', r.body.ok && r.body.data.length === 0, '剩余 ' + (r.body.data || []).length);
  await req('POST', '/api/settings', { dispatch_channel: qChanBefore || 'manual' });

  // 26 打开数据目录（效果在「机器外部」：会弹出系统文件管理器）
  //    按 folderPicker 定下的规矩：**先 GET 探测桩标记，非桩模式显式跳过** ——
  //    否则跑一次接口测试就会在用户屏幕上刷出一堆资源管理器窗口。
  section('26. 打开数据目录');
  r = await req('GET', '/api/system/open-data-dir');
  check('GET 能力探测返回 supported/fake',
    r.status === 200 && r.body.ok && typeof r.body.data.supported === 'boolean', JSON.stringify(r.body).slice(0, 140));
  check('探测回传的是数据目录而非程序根',
    !!(r.body.data && r.body.data.path) && /[\\/]data$/.test(r.body.data.path), r.body.data && r.body.data.path);

  if (r.body.data && r.body.data.fake) {
    const openRes = await req('POST', '/api/system/open-data-dir');
    check('桩模式下 POST 成功并回传路径',
      openRes.body.ok === true && !!openRes.body.data.path, JSON.stringify(openRes.body).slice(0, 160));
    check('打开的就是 /api/health 报的 dataDir',
      openRes.body.ok && openRes.body.data.path === (await req('GET', '/api/health')).body.data.dataDir,
      openRes.body.ok ? openRes.body.data.path : '');
  } else {
    console.log('  （跳过 26b：未设 PM_REVEAL_FAKE，真调用会在屏幕上弹出资源管理器窗口）');
  }

  // 27 静态资源与 MIME
  //    守两条：① .webmanifest 必须带 manifest+json，否则严格的浏览器直接忽略它、
  //    「添加到主屏幕」失效；② 找不到的静态资源必须 404，不能拿 index.html 顶上
  //    （浏览器会把 HTML 当图片/脚本解析，控制台一片红）。
  section('27. 静态资源与 MIME');
  function rawReq(method, path) {
    // 同 req()：Node 的 http.request 对未转义的非 ASCII 路径直接抛 ERR_UNESCAPED_CHARACTERS，
    // 中文路径必须只编码原始字符（再整个 encodeURI 一次会双重编码）
    let safe = path;
    try { safe = path.replace(/[^\x21-\x7E]/gu, (c) => encodeURIComponent(c)); } catch (err) { safe = path; }
    return new Promise((resolve) => {
      const r = http.request({ host: HOST, port: PORT, path: safe, method }, (res) => {
        let d = ''; res.on('data', c => d += c);
        res.on('end', () => resolve({ status: res.statusCode, ct: res.headers['content-type'] || '', text: d }));
      });
      r.on('error', () => resolve({ status: 0, ct: '', text: '' }));
      r.end();
    });
  }
  let raw = await rawReq('GET', '/manifest.webmanifest');
  check('manifest 以 manifest+json 下发（PWA 可安装）',
    raw.status === 200 && /application\/manifest\+json/.test(raw.ct), raw.status + ' ' + raw.ct);
  raw = await rawReq('GET', '/app.js');
  check('app.js 以 javascript 下发', raw.status === 200 && /javascript/.test(raw.ct), raw.ct);
  raw = await rawReq('GET', '/theme.css');
  check('theme.css 以 text/css 下发', raw.status === 200 && /text\/css/.test(raw.ct), raw.ct);
  raw = await rawReq('GET', '/不存在的脚本.js');
  check('缺失的 .js 直接 404（不拿 index.html 顶）',
    raw.status === 404 && !raw.text.includes('<html'), raw.status + ' len=' + raw.text.length);
  raw = await rawReq('GET', '/favicon.ico');
  check('品牌 favicon.ico 存在并以图标类型下发', raw.status === 200 && /icon/.test(raw.ct), raw.status + ' ' + raw.ct);
  raw = await rawReq('GET', '/不存在的图标.ico');
  check('缺失的 .ico 直接 404（不再回一坨 HTML）',
    raw.status === 404 && !raw.text.includes('<html'), raw.status + ' len=' + raw.text.length);
  raw = await rawReq('GET', '/不存在的前端路由');
  check('无扩展名的前端路由仍走 SPA 兜底（200 HTML）',
    raw.status === 200 && raw.text.includes('<html'), raw.status);


  // 28 项目分析（v1.8）：软件/技术栈、功能、安全、效率与指标的结构化评估
  //    覆盖：parseAnalysis/normalizeAnalysis 纯函数 / GET 返回 ctxPreview（依赖清单+文档）/
  //          manual POST 生成提示词不落库 / 调度器夜间分析（每项目每天一次、manual 跳过、失败上报）。
  section('28. 项目分析');
  const analyzerMod = require('../server/lib/analyzer');
  const anParsed = analyzerMod.parseAnalysis('```json\n{"software":"s","functionality":"f","security":"x","efficiency":"e","metrics":{"成熟度":80,"安全性":70},"score":75,"risks":["r1"],"suggestions":["s1"],"summary":"总览"}\n```');
  check('parseAnalysis 解析 ```json 围栏块', anParsed && anParsed.score === 75, JSON.stringify(anParsed).slice(0, 120));
  const anNorm = analyzerMod.normalizeAnalysis({ score: 999, metrics: { 成熟度: 80 }, risks: 'a, b' });
  check('normalizeAnalysis 分数越界钳制到 100', anNorm.score === 100, String(anNorm.score));
  check('normalizeAnalysis metrics/risks 序列化为 JSON',
    anNorm.metrics.indexOf('成熟度') >= 0 && anNorm.risks === '["a","b"]', JSON.stringify(anNorm));

  // HTTP 端到端：项目根含 package.json + README + docs，能收集到依赖清单与文档
  r = await req('POST', '/api/projects', { name: '__分析测试项目__', folder_path: PROJ_ROOT, priority: 'P2' });
  check('创建分析测试项目', r.body.ok && r.body.data && r.body.data.id, JSON.stringify(r.body).slice(0, 160));
  const anPid = r.body.ok && r.body.data ? r.body.data.id : null;

  r = await req('GET', '/api/projects/' + anPid + '/analysis');
  check('GET 分析返回 record=null 与 ctxPreview',
    r.body.ok && r.body.data.record === null && r.body.data.ctxPreview && typeof r.body.data.ctxPreview.manifestCount === 'number',
    JSON.stringify(r.body).slice(0, 220));
  check('ctxPreview 收集到根目录 package.json',
    r.body.ok && Array.isArray(r.body.data.ctxPreview.manifests) && r.body.data.ctxPreview.manifests.some(f => f === 'package.json'),
    JSON.stringify((r.body.data && r.body.data.ctxPreview) || {}).slice(0, 200));

  // manual 通道：只生成提示词，不做外部调用、不落库
  const anChanBefore = ((await req('GET', '/api/settings')).body.data || {}).dispatch_channel;
  await req('POST', '/api/settings', { dispatch_channel: 'manual' });
  r = await req('POST', '/api/projects/' + anPid + '/analysis', {});
  check('manual 分析返回提示词', r.body.ok && r.body.data.channel === 'manual' && String(r.body.data.prompt).length > 200,
    JSON.stringify(r.body).slice(0, 160));
  const anPrompt = (r.body.data || {}).prompt || '';
  check('分析提示词含四个维度与输出契约',
    ['software', 'functionality', 'security', 'efficiency', '输出契约'].every(t => anPrompt.indexOf(t) >= 0));
  r = await req('GET', '/api/projects/' + anPid + '/analysis');
  check('manual 通道不落库（record 仍为 null）', r.body.ok && r.body.data.record === null);

  // 28b api 通道端到端：本地 mock OpenAI 接口，验证 analyzeProject 派发 → 解析 → upsert 全链路
  const anApiBefore = ((await req('GET', '/api/settings')).body.data || {});
  const mockHttp = require('http');
  const mockAnalysis = {
    summary: '测试项目总览', software: 'Node.js 零依赖服务', functionality: '项目监控与调度',
    security: '默认只监听回环', efficiency: 'CSV 原子写',
    metrics: { 成熟度: 85, 安全性: 80, 性能: 78, 可维护性: 82 }, score: 81,
    risks: ['风险一'], suggestions: ['建议一']
  };
  const mockSrv = mockHttp.createServer((mreq, mres) => {
    let mb = '';
    mreq.on('data', c => mb += c);
    mreq.on('end', () => {
      mres.writeHead(200, { 'Content-Type': 'application/json' });
      mres.end(JSON.stringify({ choices: [{ message: { content: '```json\n' + JSON.stringify(mockAnalysis) + '\n```' } }] }));
    });
  });
  await new Promise(res => mockSrv.listen(0, '127.0.0.1', res));
  const mockPort = mockSrv.address().port;

  await req('POST', '/api/settings', {
    dispatch_channel: 'api',
    api_base_url: 'http://127.0.0.1:' + mockPort + '/v1',
    api_model: 'mock-model',
    api_key: 'mock-key'
  });
  r = await req('POST', '/api/projects/' + anPid + '/analysis', {});
  check('api 通道分析返回 record', r.body.ok && r.body.data.record, JSON.stringify(r.body).slice(0, 200));
  const anRec = r.body.data.record || {};
  check('api 通道分析 status=done', anRec.status === 'done', JSON.stringify(anRec).slice(0, 200));
  check('api 通道分析解析出评分', parseInt(anRec.score, 10) === 81, 'score=' + anRec.score);
  check('api 通道分析解析出软件字段', String(anRec.software || '').indexOf('Node.js') >= 0, anRec.software);
  check('api 通道分析解析出四维指标', String(anRec.metrics || '').indexOf('成熟度') >= 0, anRec.metrics);
  check('api 通道分析解析出风险', String(anRec.risks || '').indexOf('风险一') >= 0, anRec.risks);
  r = await req('GET', '/api/projects/' + anPid + '/analysis');
  check('GET 读到 api 通道写入的记录', r.body.ok && r.body.data.record && r.body.data.record.status === 'done',
    JSON.stringify((r.body.data || {}).record).slice(0, 120));
  mockSrv.close();
  await req('POST', '/api/settings', { dispatch_channel: anApiBefore.dispatch_channel || 'manual', api_base_url: anApiBefore.api_base_url || '', api_model: anApiBefore.api_model || '' });

  // 调度器夜间分析：每项目每天一次；api 通道调用 analyzeFn 并计入 analyzed_projects
  const { Scheduler: AnScheduler } = require('../server/lib/scheduler');
  const anLogs = [];
  const anCalls = [];
  const anStore = {
    read: async (t) => (t === 'analyses' ? [] : []),
    append: async () => 1,
    update: async () => 1
  };
  const anSched = new AnScheduler({
    config: { scan: { enabled: false }, night: { analyzeEnabled: 1, channel: 'api', maxParallel: 2 } },
    getProjects: async () => [{ id: 'p1', name: '项目甲', scan_enabled: '1' }],
    getTasks: async () => [],
    store: anStore,
    scanAllFn: async () => [],
    analyzeFn: async (projects, channel) => {
      anCalls.push({ projects, channel });
      return projects.map(p => ({ id: p.id, name: p.name, ok: true }));
    },
    log: (m) => anLogs.push(String(m))
  });
  const anNight = await anSched.runNightCycle('simulate');
  check('夜间分析调用 analyzeFn 且通道为 api', anCalls.length === 1 && anCalls[0].channel === 'api' && anCalls[0].projects.length === 1,
    JSON.stringify(anCalls));
  check('夜间分析成功数计入 analyzed_projects', anNight.ok === true && anNight.record.analyzed_projects === 1,
    JSON.stringify(anNight.record));
  check('夜间分析日志带成功数', anLogs.some(l => /夜间项目分析完成/.test(l) && /成功 1/.test(l)), anLogs.join(' | '));

  // manual 通道下夜间分析应被跳过（不调用 analyzeFn）
  const anLogs2 = [];
  const anSched2 = new AnScheduler({
    config: { scan: { enabled: false }, night: { analyzeEnabled: 1, channel: 'manual' } },
    getProjects: async () => [{ id: 'p1', name: '项目甲', scan_enabled: '1' }],
    getTasks: async () => [],
    store: anStore,
    scanAllFn: async () => [],
    analyzeFn: async () => { throw new Error('不该被调用'); },
    log: (m) => anLogs2.push(String(m))
  });
  await anSched2.runNightCycle('simulate');
  check('manual 通道下夜间分析不调用 analyzeFn', anLogs2.every(l => !/夜间项目分析开始/.test(l)), anLogs2.join(' | '));

  // 清理：删项目（级联清空 analyses），还原派发通道
  if (anPid) await req('DELETE', '/api/projects/' + anPid);
  await req('POST', '/api/settings', { dispatch_channel: anChanBefore || 'manual' });

  // 29 规则同步（v1.9）：纯函数 —— 小节合并 / ZCode 项目匹配
  section('29. 规则同步纯函数');
  const rsync = require('../server/lib/rulesync');
  {
    const title = '核心法则测试';
    const sec = '## ' + title + '\n\n- 规则一\n- 规则二';
    // 文末追加
    const base1 = '# 全局指令\n\n## 已有小节\n\n- 原内容\n';
    const m1 = rsync.mergeClaudeSection(base1, title, sec);
    check('mergeClaudeSection 文末追加小节', m1.indexOf('## 已有小节') < m1.indexOf('## ' + title) && m1.indexOf('- 规则一') > 0, JSON.stringify(m1).slice(0, 120));
    check('mergeClaudeSection 追加不动已有章节', m1.indexOf('- 原内容') > 0 && m1.indexOf('- 原内容') < m1.indexOf('## ' + title));
    // 幂等：重复合并结果不变
    check('mergeClaudeSection 幂等', rsync.mergeClaudeSection(m1, title, sec) === m1);
    // 只替换目标小节：其余逐字节不变
    const sec2 = '## ' + title + '\n\n- 规则一（改）\n- 规则二\n- 新增规则三';
    const m2 = rsync.mergeClaudeSection(m1, title, sec2);
    const head1 = m1.slice(0, m1.indexOf('## ' + title));
    const tail1 = m1.slice(m1.indexOf('## ' + title)).split('\n').slice(1);
    check('mergeClaudeSection 替换只动目标小节（前缀逐字节不变）', m2.slice(0, m1.indexOf('## ' + title)) === head1);
    check('mergeClaudeSection 替换后包含新内容', m2.indexOf('规则一（改）') > 0 && m2.indexOf('新增规则三') > 0);
    // CRLF 保留
    const crlfBase = '# T\r\n\r\n## A\r\n\r\n- x\r\n';
    const crlfOut = rsync.mergeClaudeSection(crlfBase, title, sec);
    check('mergeClaudeSection 保留 CRLF 习惯', crlfOut.includes('\r\n') && !/\r[^\n]/.test(crlfOut), JSON.stringify(crlfOut.slice(0, 80)));
    check('mergeClaudeSection CRLF 幂等', rsync.mergeClaudeSection(crlfOut, title, sec) === crlfOut);
    // 小节提取
    const exSec = rsync.extractSection(m1, title);
    check('extractSection 提取小节原文', exSec === sec, JSON.stringify(exSec));
    check('extractSection 找不到返回 null', rsync.extractSection(m1, '不存在的小节') === null);
    // stripFrontmatter
    check('stripFrontmatter 剥离围栏', rsync.stripFrontmatter('---\ndescription: x\n---\n\n正文').trim() === '正文');
  }
  {
    // ZCode 项目匹配：唯一 / 多命中 / 零命中 / 最长前缀消歧
    const rsFs = require('fs');
    const rsOs = require('os');
    const rsPath = require('path');
    const zDir = rsFs.mkdtempSync(rsPath.join(rsOs.tmpdir(), 'pm-zcode-match-'));
    for (const d of ['vibepi-aaaa11111111111', 'server-b11111111111111', 'server-b22222222222222', 'foo-bar-cccccccccccccc', 'unrelated-dddddddddddddd']) {
      rsFs.mkdirSync(rsPath.join(zDir, d, 'memory'), { recursive: true });
    }
    const projects = [
      { id: 'p1', name: 'VibePI', folder_path: '/work/VibePI', scan_enabled: '1' },
      { id: 'p2', name: 'Server', folder_path: '/work/server', scan_enabled: '1' },
      { id: 'p3', name: 'FooBar', folder_path: '/work/foo-bar', scan_enabled: '1' },
      { id: 'p4', name: '未纳管', folder_path: '/work/nope', scan_enabled: '1' },
      { id: 'p5', name: '归档项目', folder_path: '/work/vibepi2', scan_enabled: '0', status: 'archived' }
    ];
    const mm = rsync.matchZcodeProjects(projects, zDir);
    check('唯一匹配成功（大小写不敏感前缀）', mm.matches.p1 && mm.matches.p1.key === 'vibepi-aaaa11111111111', JSON.stringify(mm.matches));
    check('多目录命中记 unmatched', !mm.matches.p2 && mm.unmatched.some(u => u.id === 'p2' && /2 个/.test(u.reason)), JSON.stringify(mm.unmatched));
    check('零命中记 unmatched', mm.unmatched.some(u => u.id === 'p4'));
    check('最长前缀消歧（foo-bar 不被 foo 抢走）', mm.matches.p3 && mm.matches.p3.key === 'foo-bar-cccccccccccccc', JSON.stringify(mm.matches));
    check('停用项目不参与匹配', !mm.matches.p5 && !mm.unmatched.some(u => u.id === 'p5'));
    check('未纳管目录被忽略', !mm.matches.__x && Object.keys(mm.matches).length === 2, JSON.stringify(Object.keys(mm.matches)));
    rsFs.rmSync(zDir, { recursive: true, force: true });
    // 记忆文件生成（zcode 变体 + 索引行）
    const zRule = { slug: 'demo-rule', name: '演示规则', description: '演示描述\n第二行', targets: 'zcode-memory' };
    const zText = rsync.buildZcodeMemoryText(zRule, '## 演示规则\n\n- 条目');
    check('zcode 记忆文本含 frontmatter 三键', zText.indexOf('name: demo-rule') >= 0 && zText.indexOf('description: 演示描述 第二行') >= 0 && zText.indexOf('type: feedback') >= 0, JSON.stringify(zText.slice(0, 160)));
    check('zcode 记忆文本含小节正文', zText.indexOf('## 演示规则') > 0 && zText.indexOf('- 条目') > 0);
    check('MEMORY.md 索引行格式', rsync.memoryIndexLine(zRule) === '- [演示规则](demo-rule.md) — 演示描述 第二行');
  }

  // 30 规则同步端到端：沙箱 HOME + 嵌入式服务（绝不触碰真实 ~/.claude ~/.codebuddy ~/.zcode）
  section('30. 规则同步端到端（沙箱 HOME）');
  {
    const rsFs = require('fs');
    const rsOs = require('os');
    const rsPath = require('path');
    const { createServer } = require('../server/server');

    const sandboxHome = rsFs.mkdtempSync(rsPath.join(rsOs.tmpdir(), 'pm-rs-home-'));
    const dataDir2 = rsFs.mkdtempSync(rsPath.join(rsOs.tmpdir(), 'pm-rs-data-'));
    const rootBase = rsPath.basename(PROJ_ROOT).toLowerCase();
    // 蓝本：~/.codebuddy/rules/feature-branch-workflow.md（首启导入源）
    const blueprint = [
      '---',
      'description: 新功能开发必须先建分支，用户验收后才合并 main 并推送（沙箱蓝本）',
      'alwaysApply: true',
      '---',
      '',
      '# 用户全局指令（沙箱蓝本）',
      '',
      '## 新功能开发：先建分支，验收后才合并 main（核心法则）',
      '',
      '- **所有项目通用**：开发新功能必须先创建对应的 feature 分支，在分支上开发、验证、提交。',
      '- 合并 `main` 并推送属于验收后动作，用户未验收前不得自行合并。',
      ''
    ].join('\n');
    rsFs.mkdirSync(rsPath.join(sandboxHome, '.codebuddy', 'rules'), { recursive: true });
    rsFs.writeFileSync(rsPath.join(sandboxHome, '.codebuddy', 'rules', 'feature-branch-workflow.md'), blueprint, 'utf8');
    // 第二条全局规则（尚未纳管）：整文件含两个小节，模拟真实机器上的 auto-commit-and-push
    const autoCommitBody = [
      '---',
      'description: 测试成功即自动提交并推送（沙箱蓝本）',
      'alwaysApply: true',
      '---',
      '',
      '# 用户全局指令（沙箱蓝本二）',
      '',
      '## 提交与推送：测试成功即自动提交并推送',
      '',
      '- 验证成功就直接 git commit + git push 到当前分支的上游。',
      '- 绝不提交凭据 / 密钥 / 含 key 产物。',
      '',
      '## 沟通偏好',
      '',
      '- 用中文回复；结论先行，给出可复核的证据。',
      ''
    ].join('\n');
    rsFs.writeFileSync(rsPath.join(sandboxHome, '.codebuddy', 'rules', 'auto-commit-and-push.md'), autoCommitBody, 'utf8');
    // 手工环境：CLAUDE.md 已有「提交与推送」「沟通偏好」两节（与规则文件对应）+ 一节孤儿小节（无规则文件）
    const claudeSeed = [
      '# 用户全局指令（沙箱手工版）',
      '',
      '## 提交与推送：测试成功即自动提交并推送',
      '',
      '- 验证成功就直接 git commit + git push 到当前分支的上游。',
      '',
      '## 沟通偏好',
      '',
      '- 用中文回复；结论先行。',
      '',
      '## 独有偏好（孤儿小节）',
      '',
      '- 只存在于 Claude 全局、没有任何规则文件对应的小节。',
      ''
    ].join('\n');
    rsFs.mkdirSync(rsPath.join(sandboxHome, '.claude'), { recursive: true });
    rsFs.writeFileSync(rsPath.join(sandboxHome, '.claude', 'CLAUDE.md'), claudeSeed, 'utf8');
    // ZCode 记忆目录：受管根项目唯一命中 + server 示例项目多命中（歧义）
    const mkMem = (dirName, withMemoryMd) => {
      const d = rsPath.join(sandboxHome, '.zcode', 'cli', 'memories', 'projects', dirName, 'memory');
      rsFs.mkdirSync(d, { recursive: true });
      if (withMemoryMd) rsFs.writeFileSync(rsPath.join(d, 'MEMORY.md'), '# Memory Index\n\n- [已有记忆](other-note.md) — 与本规则无关\n', 'utf8');
      return d;
    };
    const memRoot = mkMem(rootBase + '-aaaa222222222222', true);
    mkMem('server-b11111111111111', false);
    mkMem('server-b22222222222222', false);

    const oldRsHome = process.env.PM_RULESYNC_HOME;
    process.env.PM_RULESYNC_HOME = sandboxHome;
    let inst = null;
    try {
      inst = await createServer({ port: 0, baseDir: dataDir2, noBrowser: true, quiet: true });
      const P = inst.port;
      const req2 = (method, p, body) => new Promise((resolve, reject) => {
        const data = body ? Buffer.from(JSON.stringify(body)) : null;
        const rr = http.request({
          host: '127.0.0.1', port: P, path: p, method,
          headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}
        }, (res2) => {
          let d = ''; res2.on('data', c => d += c);
          res2.on('end', () => { try { resolve({ status: res2.statusCode, body: JSON.parse(d) }); } catch (e) { resolve({ status: res2.statusCode, body: { _raw: d.slice(0, 200) } }); } });
        });
        rr.on('error', reject);
        if (data) rr.write(data);
        rr.end();
      });

      const claudeFile = rsPath.join(sandboxHome, '.claude', 'CLAUDE.md');
      const cbFile = rsPath.join(sandboxHome, '.codebuddy', 'rules', 'feature-branch-workflow.md');
      const zcSlug = rsPath.join(memRoot, 'feature-branch-workflow.md');
      const zcMem = rsPath.join(memRoot, 'MEMORY.md');
      const mtimes = () => [claudeFile, cbFile, zcSlug, zcMem].map(f => {
        try { return rsFs.statSync(f).mtimeMs; } catch (e) { return -1; }
      });

      // 首启导入：规则库来自蓝本
      r = await req2('GET', '/api/rules');
      check('首启自动导入蓝本规则', r.body.ok && r.body.data.items.length === 1 &&
        r.body.data.items[0].slug === 'feature-branch-workflow', JSON.stringify(r.body).slice(0, 200));
      const ruleId = r.body.data.items[0].id;
      check('规则启用三个同步目标', r.body.data.items[0].targets === 'claude-global,codebuddy-rule,zcode-memory');
      r = await req2('GET', '/api/rules/' + ruleId);
      check('规则正文来自本机蓝本', r.body.ok && String(r.body.data.body).indexOf('沙箱蓝本') >= 0, String((r.body.data || {}).body || '').slice(0, 80));

      // 第一次同步：三目标落盘
      r = await req2('POST', '/api/rules/' + ruleId + '/sync');
      check('首次同步成功', r.body.ok && r.body.data.results.length === 3 && r.body.data.results.every(x => x.ok),
        JSON.stringify(r.body).slice(0, 260));
      const claudeV1 = rsFs.existsSync(claudeFile) ? rsFs.readFileSync(claudeFile, 'utf8') : '';
      check('claude-global 已写入小节', claudeV1.indexOf('## 新功能开发：先建分支，验收后才合并 main（核心法则）') >= 0, claudeV1.slice(0, 120));
      check('claude-global 写入内容来自规则正文', claudeV1.indexOf('feature 分支') >= 0);
      check('codebuddy-rule 与蓝本逐字节一致（幂等未重写）', rsFs.readFileSync(cbFile, 'utf8') === blueprint);
      check('zcode 记忆文件已写入', rsFs.existsSync(zcSlug) && rsFs.readFileSync(zcSlug, 'utf8').indexOf('name: feature-branch-workflow') >= 0, rsFs.existsSync(zcSlug) ? rsFs.readFileSync(zcSlug, 'utf8').slice(0, 120) : '(缺失)');
      const memMd = rsFs.readFileSync(zcMem, 'utf8');
      check('MEMORY.md 追加索引且保留既有行', memMd.indexOf('[已有记忆]') >= 0 && memMd.indexOf('](feature-branch-workflow.md)') >= 0, memMd);
      r = await req2('GET', '/api/rules');
      const zcCell = (r.body.data.items[0].syncs || {})['zcode-memory'];
      check('zcode 状态 in-sync 且 unmatched 明细含歧义项目',
        zcCell && zcCell.status === 'in-sync' &&
        Array.isArray(zcCell.detail && zcCell.detail.unmatched) &&
        zcCell.detail.unmatched.some(u => /2 个/.test(u.reason || '')),
        JSON.stringify(zcCell).slice(0, 300));
      check('歧义 ZCode 目录零写入', !rsFs.existsSync(rsPath.join(sandboxHome, '.zcode', 'cli', 'memories', 'projects', 'server-b11111111111111', 'memory', 'feature-branch-workflow.md')) &&
        !rsFs.existsSync(rsPath.join(sandboxHome, '.zcode', 'cli', 'memories', 'projects', 'server-b22222222222222', 'memory', 'feature-branch-workflow.md')));
      const backupsAfterSync1 = (await req2('GET', '/api/rules/backups')).body.data.items.length;
      check('改写过的文件生成了备份（MEMORY.md）', backupsAfterSync1 >= 1, '备份目录数 ' + backupsAfterSync1);

      // 第二次同步：零副作用（mtime / 哈希断言）
      const mtBefore = mtimes();
      const backupDirsBefore = backupsAfterSync1;
      await new Promise(res => setTimeout(res, 20));   // 保证 mtime 分辨率下确实可能变化
      r = await req2('POST', '/api/rules/' + ruleId + '/sync');
      check('第二次同步全部成功', r.body.ok && r.body.data.results.every(x => x.ok));
      const mtAfter = mtimes();
      check('第二次同步零文件改动（逐字节幂等）', JSON.stringify(mtBefore) === JSON.stringify(mtAfter),
        '前 ' + JSON.stringify(mtBefore) + ' 后 ' + JSON.stringify(mtAfter));
      check('第二次同步不新增备份', ((await req2('GET', '/api/rules/backups')).body.data.items.length) === backupDirsBefore);

      // 漂移：手工改动 CLAUDE.md 小节内一行 → 检测报 drift
      const drifted = claudeV1.replace('- 合并 `main` 并推送属于验收后动作，用户未验收前不得自行合并。',
        '- 合并 `main` 并推送属于验收后动作（手工改动行）。');
      check('漂移注入成功（找到目标行）', drifted !== claudeV1);
      rsFs.writeFileSync(claudeFile, drifted, 'utf8');
      r = await req2('POST', '/api/rules/check');
      const cellClaude = r.body.ok && (r.body.data.items[0].results || []).find(x => x.target === 'claude-global');
      check('检测报 drift', cellClaude && cellClaude.status === 'drift', JSON.stringify(r.body).slice(0, 260));
      r = await req2('GET', '/api/rules');
      check('状态矩阵读出 drift', ((r.body.data.items[0].syncs || {})['claude-global'] || {}).status === 'drift');

      // 重新覆盖：恢复一致，且文件除该小节外逐字节不变
      r = await req2('POST', '/api/rules/' + ruleId + '/sync');
      check('重新覆盖成功', r.body.ok && r.body.data.results.every(x => x.ok));
      const claudeV2 = rsFs.readFileSync(claudeFile, 'utf8');
      check('重新覆盖后与首版逐字节一致', claudeV2 === claudeV1,
        '长度 ' + claudeV1.length + ' → ' + claudeV2.length);
      // 备份可回滚：最近一份 claude-global 备份 = 覆盖前的漂移版
      const bkResp = await req2('GET', '/api/rules/backups');
      const bkList = bkResp.body.data.items || [];
      const cbkBk = bkList.find(b => b.target === 'claude-global');
      check('覆盖前的漂移版已备份（可手工回滚）', !!cbkBk && cbkBk.files.length === 1,
        JSON.stringify(bkList.map(b => b.target + '/' + b.stamp)));
      if (cbkBk) {
        // 路径以接口下发的 backupRoot 为基准（= 服务 dataDir 下的 rules-backups/<目标>/<时间戳>/）
        const bkPath = rsPath.join(bkResp.body.data.backupRoot, cbkBk.target, cbkBk.stamp, cbkBk.files[0].name);
        check('备份内容即漂移版', rsFs.readFileSync(bkPath, 'utf8') === drifted);
      }

      // 规则 CRUD：创建 / 重名拒绝 / 删除
      r = await req2('POST', '/api/rules', { slug: 'test-rule', name: '测试规则', description: 'd', targets: ['codebuddy-rule'], body: '## 测试规则\n\n- 内容\n' });
      check('新建规则成功', r.body.ok && r.body.data && r.body.data.slug === 'test-rule', JSON.stringify(r.body).slice(0, 160));
      r = await req2('POST', '/api/rules', { slug: 'test-rule', name: 'x', targets: ['codebuddy-rule'], body: 'x' });
      check('重复 slug 被拒绝', r.body.ok === false);
      r = await req2('POST', '/api/rules', { slug: 'Bad_Slug', name: 'x', targets: ['codebuddy-rule'], body: 'x' });
      check('非法 slug 被拒绝', r.body.ok === false);
      const testRuleId = (await req2('GET', '/api/rules')).body.data.items.find(x => x.slug === 'test-rule').id;
      r = await req2('DELETE', '/api/rules/' + testRuleId);
      check('删除规则成功', r.body.ok && r.body.data.deleted === 1);
      check('正文文件一并清理', !rsFs.existsSync(rsPath.join(dataDir2, 'rules', 'test-rule.md')));

      // 全局规则发现 + 批量导入（多规则：2 个规则文件 + 1 个 Claude 孤儿小节）
      r = await req2('GET', '/api/rules/discover');
      check('发现接口可用', r.body.ok && Array.isArray(r.body.data.items), JSON.stringify(r.body).slice(0, 160));
      const discItems = r.body.data.items || [];
      check('发现 3 条候选（2 个规则文件 + 1 个孤儿小节）', discItems.length === 3,
        JSON.stringify(discItems.map(x => [x.slug, x.in_library])));
      const acItem = discItems.find(x => x.slug === 'auto-commit-and-push');
      check('auto-commit 待导入且双来源、Claude 覆盖 2/2',
        acItem && acItem.in_library === false && (acItem.sources || []).indexOf('codebuddy-rule') >= 0
        && acItem.sources.indexOf('claude-global') >= 0 && acItem.claude_coverage === '2/2',
        JSON.stringify(acItem));
      const fbItem = discItems.find(x => x.slug === 'feature-branch-workflow');
      check('feature-branch 已纳管（首启导入的种子，不重复候选）', fbItem && fbItem.in_library === true);
      const orphanItem = discItems.find(x => x.name === '独有偏好（孤儿小节）');
      check('孤儿小节被发现且 slug 为 rule- 占位、仅 Claude 来源',
        orphanItem && orphanItem.in_library === false && /^rule-[0-9a-f]{8}$/.test(orphanItem.slug)
        && orphanItem.sources.length === 1 && orphanItem.sources[0] === 'claude-global',
        JSON.stringify(orphanItem));

      // 批量导入全部待导入 → 2 条入库；再扫描全部已纳管；重复导入被拒绝
      r = await req2('POST', '/api/rules/import', {
        items: discItems.filter(x => !x.in_library)
          .map(x => ({ slug: x.slug, name: x.name, description: x.description, body: x.body }))
      });
      check('批量导入 2 条成功', r.body.ok && r.body.data.imported === 2 && r.body.data.failed === 0,
        JSON.stringify(r.body.data).slice(0, 240));
      r = await req2('GET', '/api/rules/discover');
      check('导入后再扫描：全部已纳管', r.body.ok && (r.body.data.items || []).every(x => x.in_library === true),
        JSON.stringify((r.body.data.items || []).map(x => [x.slug, x.in_library])));
      r = await req2('POST', '/api/rules/import', { items: [{ slug: 'auto-commit-and-push', name: 'x', description: '', body: 'x' }] });
      check('重复 slug 导入失败并给出原因',
        r.body.ok && r.body.data.imported === 0 && r.body.data.failed === 1 && /已存在/.test(((r.body.data.results || [])[0] || {}).error || ''),
        JSON.stringify(r.body.data).slice(0, 200));

      // 导入的规则可正常同步：CLAUDE.md 保留手工头部与孤儿小节，蓝本措辞对齐
      const acRule = (await req2('GET', '/api/rules')).body.data.items.find(x => x.slug === 'auto-commit-and-push');
      r = await req2('POST', '/api/rules/' + acRule.id + '/sync');
      check('导入的 auto-commit 规则同步成功', r.body.ok && r.body.data.results.length === 3 && r.body.data.results.every(x => x.ok),
        JSON.stringify(r.body).slice(0, 260));
      const claudeAfterImport = rsFs.readFileSync(claudeFile, 'utf8');
      check('同步后 CLAUDE.md 保留手工头部', claudeAfterImport.indexOf('# 用户全局指令（沙箱手工版）') === 0, claudeAfterImport.slice(0, 80));
      check('同步后 CLAUDE.md 对齐蓝本措辞（只动本工具小节）', claudeAfterImport.indexOf('绝不提交凭据 / 密钥 / 含 key 产物') >= 0);
      check('同步后孤儿小节仍在（绝不删除他人内容）', claudeAfterImport.indexOf('## 独有偏好（孤儿小节）') >= 0);
      // 孤儿小节规则反向分发到 codebuddy：生成整文件规则
      const orphanRule = (await req2('GET', '/api/rules')).body.data.items.find(x => x.name === '独有偏好（孤儿小节）');
      r = await req2('POST', '/api/rules/' + orphanRule.id + '/sync', { target: 'codebuddy-rule' });
      check('孤儿小节规则可同步到 codebuddy', r.body.ok && r.body.data.results.length === 1 && r.body.data.results[0].ok,
        JSON.stringify(r.body).slice(0, 200));
      check('codebuddy 生成孤儿规则整文件', rsFs.existsSync(rsPath.join(sandboxHome, '.codebuddy', 'rules', orphanRule.slug + '.md')));

      // 外部接口：rules 出现在导出中
      r = await req2('GET', '/api/export');
      check('导出包含 rules 表', r.body.ok && Array.isArray(r.body.data.rules) && r.body.data.rules.length >= 1);
    } finally {
      if (inst) await inst.close();
      if (oldRsHome === undefined) delete process.env.PM_RULESYNC_HOME;
      else process.env.PM_RULESYNC_HOME = oldRsHome;
      rsFs.rmSync(sandboxHome, { recursive: true, force: true });
      rsFs.rmSync(dataDir2, { recursive: true, force: true });
    }

    // 调度器漂移检测告警（fake ctx，不连服务）
    const { Scheduler: RsScheduler } = require('../server/lib/scheduler');
    const rsLogs = [];
    const rsSched = new RsScheduler({
      config: { scan: { enabled: false }, rulesync: { checkIntervalMin: 30 } },
      getProjects: async () => [], getTasks: async () => [],
      store: { read: async () => [], append: async () => 1, update: async () => 1 },
      scanAllFn: async () => [],
      checkRulesFn: async () => ({ items: [{ rule_id: 'r1', slug: 'x', name: '规则甲', results: [{ target: 'claude-global', status: 'drift', error: '' }, { target: 'codebuddy-rule', status: 'in-sync', error: '' }] }] }),
      log: (m) => rsLogs.push(String(m))
    });
    await rsSched.ruleCheckTick();
    check('调度器漂移检测汇总进日志', rsLogs.some(l => /规则漂移检测完成/.test(l) && /漂移 1/.test(l)), rsLogs.join(' | '));
    check('调度器对漂移逐条告警', rsLogs.some(l => /规则漂移 · 规则甲/.test(l) && /claude-global/.test(l)), rsLogs.join(' | '));
  }

  // 35. 统一记忆盘点（Memory Hub，M12.1，只读）
  section('35. 统一记忆盘点（M12.1）');
  {
    let r = await req('GET', '/api/memory/overview');
    check('记忆总览可读取', r.status === 200 && r.body.ok && r.body.data && Array.isArray(r.body.data.tools),
      JSON.stringify(r.body).slice(0, 200));
    const d = r.body.data || {};
    check('五工具注册表', (d.tools || []).length === 5 && d.tools.every(t => t.id && t.name),
      JSON.stringify((d.tools || []).map(t => t.id)));
    check('位置矩阵与统计结构', Array.isArray(d.locations) && d.locations.length > 0 && d.stats &&
      typeof d.stats.itemCount === 'number' && typeof d.stats.scannedFiles === 'number');
    check('条目列表不含正文（按需取详情）', Array.isArray(d.items) && d.items.every(x => !Object.prototype.hasOwnProperty.call(x, 'body')));
    check('建议结构可解释', Array.isArray(d.suggestions) && d.suggestions.every(s => s.type && s.title && s.reason && s.impact && Array.isArray(s.impact.risk)));
    check('体检分在 0-100', d.health && Number.isFinite(d.health.score) && d.health.score >= 0 && d.health.score <= 100,
      JSON.stringify(d.health));

    r = await req('POST', '/api/memory/scan');
    check('强制重新扫描返回最新快照', r.status === 200 && r.body.ok && r.body.data.stats &&
      Array.isArray(r.body.data.items), JSON.stringify(r.body).slice(0, 160));
    const fresh = r.body.data || {};

    const first = (fresh.items || [])[0];
    if (first) {
      r = await req('GET', '/api/memory/items/' + encodeURIComponent(first.id));
      check('条目详情返回正文', r.status === 200 && r.body.ok && typeof r.body.data.body === 'string',
        JSON.stringify(r.body).slice(0, 160));
    } else {
      check('条目详情（当前无条目，跳过）', true);
    }
    r = await req('GET', '/api/memory/items/m_not_exist');
    check('未知条目返回 404', r.status === 404 && r.body.ok === false);

    r = await req('GET', '/api/bootstrap');
    check('bootstrap 下发 cap.memory', r.body.ok && r.body.data.cap && r.body.data.cap.memory &&
      r.body.data.cap.memory.readOnly === true && r.body.data.cap.memory.loopbackOnly === true);
    check('bootstrap settings 含 memory_tool_tab（记住上次工具的服务端字段）',
      r.body.ok && r.body.data.settings && Object.prototype.hasOwnProperty.call(r.body.data.settings, 'memory_tool_tab'),
      JSON.stringify(r.body.data.settings && Object.keys(r.body.data.settings).slice(-4)));
  }

  // 36. 记忆库（Memory Hub，M12.2）
  section('36. 记忆库（M12.2）');
  {
    let r = await req('POST', '/api/memory/library', {
      title: 'API 冒烟记忆', slug: 'api-smoke-memory', kind: 'rule', scope: 'user',
      body: '- 这是一条 API 冒烟测试写入的记忆。', description: '测试', targets: ['shared-agents']
    });
    check('新建记忆条目', r.status === 200 && r.body.ok && r.body.data.id && r.body.data.slug === 'api-smoke-memory',
      JSON.stringify(r.body).slice(0, 200));
    const libId = r.body.data && r.body.data.id;

    r = await req('GET', '/api/memory/library');
    check('记忆库列表包含新建条目与统计', r.body.ok && Array.isArray(r.body.data.items) &&
      r.body.data.items.some((x) => x.id === libId) && r.body.data.stats && r.body.data.stats.total >= 1);
    check('记忆库下发目标枚举', r.body.ok && Array.isArray(r.body.data.targets.types) && r.body.data.targets.types.indexOf('shared-agents') >= 0);

    r = await req('GET', '/api/memory/library/' + libId);
    check('记忆详情返回正文与 targets', r.body.ok && typeof r.body.data.body === 'string' &&
      r.body.data.body.indexOf('API 冒烟测试') >= 0 && Array.isArray(r.body.data.targets) &&
      r.body.data.targets.some((t) => t.target === 'shared-agents'));

    r = await req('POST', '/api/memory/library', { title: '重复 slug', slug: 'api-smoke-memory', body: 'x' });
    check('重复 slug 被拒绝', r.status >= 400 && r.body.ok === false, JSON.stringify(r.body).slice(0, 160));

    r = await req('PUT', '/api/memory/library/' + libId, { title: 'API 冒烟记忆（改）', body: '- 改后的正文。' });
    check('更新记忆标题与正文', r.body.ok && r.body.data.title === 'API 冒烟记忆（改）' &&
      r.body.data.content_hash, JSON.stringify(r.body).slice(0, 160));

    // 纳管：依赖本机扫描快照（没有条目时跳过，保持跨机器可用）
    const ov = await req('GET', '/api/memory/overview');
    const scanItem = ((ov.body.data || {}).items || [])[0];
    if (scanItem) {
      r = await req('POST', '/api/memory/library/adopt', { itemIds: [scanItem.id] });
      check('纳管扫描条目', r.body.ok && typeof r.body.data.created === 'number' &&
        (r.body.data.created + r.body.data.skipped) >= 1, JSON.stringify(r.body).slice(0, 200));
      const again = await req('POST', '/api/memory/library/adopt', { itemIds: [scanItem.id] });
      check('重复纳管自动跳过', again.body.ok && again.body.data.created === 0 && again.body.data.skipped >= 1,
        JSON.stringify(again.body.data).slice(0, 160));
    } else {
      check('纳管扫描条目（当前无扫描条目，跳过）', true);
      check('重复纳管自动跳过（跳过）', true);
    }

    r = await req('GET', '/api/memory/projects');
    check('项目视角返回项目的记忆/会话摘要', r.body.ok && Array.isArray(r.body.data.items) &&
      r.body.data.items.every((p) => p.sessionCounts && typeof p.libraryCount === 'number'),
      JSON.stringify(r.body).slice(0, 200));

    r = await req('GET', '/api/export');
    check('导出包含 memory_items / memory_targets 表', r.body.ok && Array.isArray(r.body.data.memory_items) &&
      Array.isArray(r.body.data.memory_targets) && r.body.data.memory_items.some((x) => x.id === libId));

    r = await req('DELETE', '/api/memory/library/' + libId);
    check('删除记忆条目', r.body.ok && r.body.data.deleted === 1);
    r = await req('GET', '/api/memory/library/' + libId);
    check('删除后详情 404', r.status === 404 && r.body.ok === false);
  }

  // 37. 记忆分发（Memory Hub，M12.3）
  section('37. 记忆分发（M12.3）');
  {
    let r = await req('GET', '/api/bootstrap');
    const sandbox = !!(r.body.data && r.body.data.cap && r.body.data.cap.memory && r.body.data.cap.memory.sandbox);
    check('bootstrap 下发 memory.sandbox 标记（测试/实机区分）', !!r.body.data.cap.memory && typeof r.body.data.cap.memory.sandbox === 'boolean');

    r = await req('POST', '/api/memory/sync/preview', {});
    check('分发预览接口可用（只读）', r.status === 200 && r.body.ok && Array.isArray(r.body.data.items) && r.body.data.summary);

    r = await req('POST', '/api/memory/sync', {});
    check('未确认（confirm=false）的写入被拒绝', r.status === 400 && r.body.ok === false, JSON.stringify(r.body).slice(0, 160));

    if (!sandbox) {
      check('分发写盘（当前实例非沙箱 HOME，跳过）', true);
      check('分发幂等/漂移（非沙箱跳过）', true);
      check('项目 AGENTS.md 分发（非沙箱跳过）', true);
    } else {
      const fs2 = require('fs');
      const os2 = require('os');
      const path2 = require('path');
      const tmpProj = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'pm-api-proj-'));
      let projectId = '';
      try {
        // 登记一个临时项目
        r = await req('POST', '/api/projects', { name: 'A12 分发测试项目', folder_path: tmpProj, priority: 'P2' });
        projectId = r.body.data && r.body.data.id;
        check('登记分发测试项目', r.body.ok && !!projectId, JSON.stringify(r.body).slice(0, 160));

        r = await req('POST', '/api/memory/library', {
          title: '分发测试规则', slug: 'dispatch-smoke', kind: 'rule', scope: 'project', project_id: projectId,
          body: '- 分发冒烟正文。', description: '分发测试', targets: ['dsh-global', 'project-agents']
        });
        const libId = r.body.data && r.body.data.id;
        check('创建带分发目标的记忆', r.body.ok && !!libId, JSON.stringify(r.body).slice(0, 160));

        r = await req('POST', '/api/memory/sync/preview', { itemIds: [libId] });
        const preview = r.body.data || { items: [] };
        const expect = {};
        preview.items.forEach((x) => { expect[x.key] = x.beforeHash; });
        const actions = preview.items.map((x) => x.target + ':' + x.action);
        check('预览给出目标动作', preview.items.length === 2 &&
          preview.items.every((x) => x.action === 'create' || x.action === 'append'), JSON.stringify(actions));

        r = await req('POST', '/api/memory/sync', { itemIds: [libId], confirm: true, expect: expect });
        check('确认后写入 2 个目标', r.body.ok && r.body.data.written === 2, JSON.stringify(r.body).slice(0, 200));
        const sandboxHome = process.env.PM_MEMORY_HOME || '';
        check('DSH 全局文件已写入沙箱 HOME', !!sandboxHome && fs2.existsSync(path2.join(sandboxHome, '.dsh', 'AGENTS.md')) &&
          fs2.readFileSync(path2.join(sandboxHome, '.dsh', 'AGENTS.md'), 'utf8').indexOf('分发测试规则') >= 0);
        check('项目 AGENTS.md 已写入', fs2.existsSync(path2.join(tmpProj, 'AGENTS.md')) &&
          fs2.readFileSync(path2.join(tmpProj, 'AGENTS.md'), 'utf8').indexOf('分发测试规则') >= 0);

        r = await req('POST', '/api/memory/sync', { itemIds: [libId], confirm: true });
        check('重复分发零写入（幂等）', r.body.ok && r.body.data.written === 0, JSON.stringify(r.body).slice(0, 160));

        const dshFile = path2.join(sandboxHome, '.dsh', 'AGENTS.md');
        fs2.writeFileSync(dshFile, fs2.readFileSync(dshFile, 'utf8').replace('分发冒烟正文', '被外部改过'));
        r = await req('POST', '/api/memory/sync/check', { itemIds: [libId] });
        const driftRow = (r.body.data.items || []).find((x) => x.target === 'dsh-global');
        check('手动改动后检测为 drift', r.body.ok && driftRow && driftRow.status === 'drift', JSON.stringify(driftRow));
        r = await req('POST', '/api/memory/sync', { itemIds: [libId], confirm: true });
        check('再次分发恢复内容', r.body.ok && r.body.data.written >= 1 &&
          fs2.readFileSync(dshFile, 'utf8').indexOf('分发冒烟正文') >= 0);
      } finally {
        try { if (projectId) await req('DELETE', '/api/projects/' + projectId); } catch (e) { }
        try { fs2.rmSync(tmpProj, { recursive: true, force: true }); } catch (e) { }
      }
    }
  }

  // 38. 建议决策与移除分发（M12.4）
  section('38. 建议决策与移除分发（M12.4）');
  {
    const fsm = require('fs');
    const pthm = require('path');
    let r = await req('GET', '/api/bootstrap');
    check('bootstrap settings 含 memory_scan_interval_min',
      r.body.ok && r.body.data.settings && typeof r.body.data.settings.memory_scan_interval_min === 'string',
      JSON.stringify(r.body.data.settings && r.body.data.settings.memory_scan_interval_min));
    const sandbox = !!(r.body.data.cap && r.body.data.cap.memory && r.body.data.cap.memory.sandbox);
    const sandboxHome = process.env.PM_MEMORY_HOME || '';
    if (!sandbox || !sandboxHome) {
      check('建议决策/移除分发（非沙箱实例，跳过写盘）', true);
      check('移除分发 confirm 保护（跳过）', true);
    } else {
      // 造两个工具的重复全局规则 -> shared-home 建议（带 payload.itemIds）
      fsm.mkdirSync(pthm.join(sandboxHome, '.dsh'), { recursive: true });
      fsm.mkdirSync(pthm.join(sandboxHome, '.kimi-code'), { recursive: true });
      const dup = '## 沙箱共同法则\n\n- 测试成功即提交并推送，且必须保持远端同步。\n';
      fsm.writeFileSync(pthm.join(sandboxHome, '.dsh', 'AGENTS.md'), '# DSH\n\n' + dup);
      fsm.writeFileSync(pthm.join(sandboxHome, '.kimi-code', 'AGENTS.md'), '# Kimi\n\n' + dup);
      await req('POST', '/api/memory/scan', {});
      r = await req('GET', '/api/memory/overview');
      const sugs = (r.body.data.suggestions || []);
      const sug = sugs.find((x) => x.type === 'shared-home' && x.payload && (x.payload.itemIds || []).length);
      check('沙箱中生成带条目 id 的 shared-home 建议', !!sug, JSON.stringify(sugs.map((x) => x.type)));
      if (!sug) {
        check('建议决策（无建议跳过）', true);
        check('移除分发（无建议跳过）', true);
      } else {
        const sid = sug.id;
        r = await req('POST', '/api/memory/suggestions/' + encodeURIComponent(sid) + '/decision', { status: 'ignored', note: '测试忽略' });
        check('忽略建议写入决策', r.body.ok && r.body.data.status === 'ignored');
        r = await req('GET', '/api/memory/suggestions/decisions');
        check('决策列表可读', r.body.ok && r.body.data.decisions && r.body.data.decisions[sid] &&
          r.body.data.decisions[sid].status === 'ignored');
        await req('POST', '/api/memory/suggestions/' + encodeURIComponent(sid) + '/decision', { status: 'new' });

        r = await req('POST', '/api/memory/suggestions/' + encodeURIComponent(sid) + '/accept', {});
        check('接受建议执行纳管并设目标', r.body.ok && r.body.data.created >= 1 &&
          r.body.data.targets.indexOf('shared-agents') >= 0, JSON.stringify(r.body.data || {}).slice(0, 220));
        r = await req('GET', '/api/memory/overview');
        const afterSug = (r.body.data.suggestions || []).find((x) => x.id === sid);
        check('概览标注建议决策为 accepted', afterSug && afterSug.decision && afterSug.decision.status === 'accepted');

        r = await req('GET', '/api/memory/library');
        const libItem = (r.body.data.items || []).find((x) =>
          (x.targets || []).some((t) => t.target === 'shared-agents'));
        check('纳管的条目带 shared-agents 目标', !!libItem);
        if (libItem) {
          r = await req('POST', '/api/memory/sync/preview', { itemIds: [libItem.id] });
          const expect = {};
          (r.body.data.items || []).forEach((x) => { expect[x.key] = x.beforeHash; });
          check('分发预览可读', r.body.ok && (r.body.data.items || []).length >= 1);
          r = await req('POST', '/api/memory/sync', { itemIds: [libItem.id], confirm: true, expect: expect });
          check('分发写入沙箱共享位置', r.body.ok && r.body.data.written >= 1, JSON.stringify(r.body.data || {}).slice(0, 160));
          check('共享文件写入成功', fsm.existsSync(pthm.join(sandboxHome, '.agents', 'AGENTS.md')));
          r = await req('POST', '/api/memory/sync/remove', { itemIds: [libItem.id], confirm: false });
          check('移除分发未确认被拒绝', r.status === 400);
          r = await req('POST', '/api/memory/sync/remove', { itemIds: [libItem.id], confirm: true });
          check('移除分发成功', r.body.ok && r.body.data.removed >= 1, JSON.stringify(r.body.data || {}).slice(0, 160));
          r = await req('GET', '/api/memory/backups');
          check('同步备份清单可读', r.body.ok && Array.isArray(r.body.data.items));
        } else {
          check('分发预览（跳过）', true);
          check('写入（跳过）', true);
          check('共享文件（跳过）', true);
          check('移除拒绝（跳过）', true);
          check('移除（跳过）', true);
          check('备份（跳过）', true);
        }
      }
    }
  }

  // 39. 体检趋势与规则库桥接（M12.5）
  section('39. 体检趋势与规则库桥接（M12.5）');
  {
    let r = await req('GET', '/api/memory/overview');
    check('overview 返回体检趋势数组', r.body.ok && Array.isArray(r.body.data.trend) && r.body.data.trend.length >= 1 &&
      typeof r.body.data.trend[0].score === 'number', JSON.stringify(r.body.data.trend || []).slice(0, 160));
    check('overview 返回可导入规则数', r.body.ok && typeof r.body.data.rulesImportable === 'number');

    r = await req('GET', '/api/memory/trend?days=7');
    check('体检趋势接口可用', r.body.ok && Array.isArray(r.body.data.items) && r.body.data.items.length >= 1);

    r = await req('POST', '/api/memory/import/rules', {});
    check('规则库桥接导入接口可用', r.body.ok && typeof r.body.data.created === 'number' &&
      typeof r.body.data.updated === 'number' && typeof r.body.data.skipped === 'number',
      JSON.stringify(r.body.data || {}).slice(0, 200));

    r = await req('GET', '/api/export');
    check('导出包含 memory_health 表', r.body.ok && Array.isArray(r.body.data.memory_health) && r.body.data.memory_health.length >= 1);
  }

  // 40 灵感捕捉（v1.9）—— 用独立数据目录 + 注入假 AI 启动隔离实例，不消耗模型额度，
  //    也不碰当前正在使用的 8787 数据。覆盖混合归类、指定项目、无效输出、失败重试、
  //    删除/目标存在性、导出导入与项目删除级联。
  section('40 灵感捕捉（独立实例 + 假 DSH AI）');
  const insFs = require('fs');
  const insOs = require('os');
  const insTmp = insFs.mkdtempSync(PATH_MOD.join(insOs.tmpdir(), 'pm-inspiration-api-'));
  const { createServer: createInsServer } = require('../server/server');
  let insAiInfo = { available: true, channel: 'dsh', provider: 'deepseek', model: 'mock-model', label: 'DSH · deepseek / mock-model', reason: '' };
  const insPrompts = [];
  let insMode = null;
  const insAi = {
    channel: 'dsh',
    info() { return Object.assign({}, insAiInfo); },
    async generate(prompt) {
      insPrompts.push(prompt);
      const out = typeof insMode === 'function' ? await insMode(prompt) : insMode;
      return Object.assign({
        ok: true, text: '', output: '', error: '', channel: 'dsh', provider: 'deepseek', model: 'mock-model', durationMs: 1
      }, out || {});
    }
  };
  const insContResp = (payload) => ({ ok: true, text: '```json\n' + JSON.stringify(payload) + '\n```', output: '' });
  const insSrv = await createInsServer({
    baseDir: insTmp, port: 0, host: '127.0.0.1', noBrowser: true, quiet: true, inspirationAi: insAi
  });
  const ireq = (method, pth, body) => new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const q = http.request({
      host: '127.0.0.1', port: insSrv.port, path: pth, method,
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
    q.on('error', reject);
    if (data) q.write(data);
    q.end();
  });
  try {
    r = await ireq('GET', '/api/inspirations');
    check('灵感列表初始为空且返回当前 AI 信息',
      r.status === 200 && r.body.ok && Array.isArray(r.body.data.records) && r.body.data.records.length === 0
      && r.body.data.ai.available === true && r.body.data.ai.channel === 'dsh' && r.body.data.ai.model === 'mock-model',
      JSON.stringify(r.body).slice(0, 240));

    const insA = (await ireq('POST', '/api/projects', { name: '灵感测试甲', folder_path: PROJ_WEB, priority: 'P1' })).body.data;
    const insB = (await ireq('POST', '/api/projects', { name: '灵感测试乙', folder_path: PROJ_WEB, priority: 'P1' })).body.data;
    check('隔离实例创建两个测试项目', !!(insA && insA.id && insB && insB.id));
    const insTaskBase = (await ireq('GET', '/api/tasks')).body.data;
    const insNoteBase = (await ireq('GET', '/api/notes')).body.data;
    const insRaw = '灵感测试甲：切换筛选后列表会闪一下；另外希望重构导出模块。灵感测试乙：记得给停车机器人补硬件约束。';

    insMode = (prompt) => {
      const a = prompt.includes('灵感测试甲') && prompt.includes('灵感测试乙');
      return insContResp({
        summary: '一条混合灵感：缺陷、重构方向与硬件备注',
        items: [
          { project_id: insA.id, kind: 'bug', title: '筛选切换后列表闪烁', detail: '任务页切换筛选时列表会闪一下', priority: 'P0', task_type: 'bug', acceptance: '切换筛选后列表稳定无闪烁', reason: '用户反馈的界面缺陷' },
          { project_id: insB.id, kind: 'todo', title: '重构导出模块', detail: '拆分导出逻辑，降低与页面耦合', priority: 'P1', task_type: 'refactor', acceptance: '导出功能测试通过且模块职责清晰', reason: '架构优化方向' },
          { project_id: insA.id, kind: 'note', title: '硬件约束需补齐', detail: '后续记得给停车机器人补硬件约束', priority: '', task_type: '', acceptance: '', reason: '背景备忘' }
        ],
        _a: a
      });
    };
    r = await ireq('POST', '/api/inspirations', { text: insRaw });
    const insFirst = (r.body.data || {}).record || {};
    const insFirstItems = (r.body.data || {}).items || [];
    check('混合灵感 POST 成功且状态 done', r.status === 200 && r.body.ok && insFirst.status === 'done', JSON.stringify(r.body).slice(0, 280));
    check('记录保留原文、摘要与当前模型信息',
      insFirst.raw_text === insRaw && insFirst.summary.includes('混合灵感') && insFirst.channel === 'dsh'
      && insFirst.provider === 'deepseek' && insFirst.model === 'mock-model', JSON.stringify(insFirst).slice(0, 240));
    check('AI 拆成 3 条归类条目', insFirstItems.length === 3, JSON.stringify(insFirstItems).slice(0, 200));
    check('提示词带入项目清单与原文', insPrompts.length === 1 && insPrompts[0].includes(insA.id) && insPrompts[0].includes(insB.id) && insPrompts[0].includes(insRaw));
    const insTasksAfter = (await ireq('GET', '/api/tasks')).body.data;
    const insBug = insTasksAfter.find(t => t.title === '筛选切换后列表闪烁');
    const insTodo = insTasksAfter.find(t => t.title === '重构导出模块');
    check('bug 条目写入 tasks：type=bug、status=todo、优先级与验收标准正确',
      !!insBug && insBug.project_id === insA.id && insBug.type === 'bug' && insBug.status === 'todo'
      && insBug.priority === 'P0' && insBug.goal.includes('任务页') && insBug.acceptance.includes('稳定无闪烁'), JSON.stringify(insBug));
    check('todo 条目写入 tasks：保留 refactor 类型、status=todo', !!insTodo && insTodo.project_id === insB.id && insTodo.type === 'refactor' && insTodo.status === 'todo', JSON.stringify(insTodo));
    check('任务总数只新增 2 条', insTasksAfter.length === insTaskBase.length + 2, `${insTaskBase.length} -> ${insTasksAfter.length}`);
    let insNotesNow = (await ireq('GET', '/api/notes?project_id=' + insA.id)).body.data;
    const insNote = insNotesNow.find(n => n.title === '硬件约束需补齐');
    check('note 条目写入 project_notes（含来源与项目名）',
      insNotesNow.length === insNoteBase.length + 1 && !!insNote && insNote.content.includes('停车机器人')
      && insNote.source_inspiration_id === insFirst.id && insNote.project_name === '灵感测试甲', JSON.stringify(insNote));
    check('映射条目 target_id 分别指向任务/备注',
      insFirstItems.find(x => x.kind === 'bug').target_id === (insBug && insBug.id)
      && insFirstItems.find(x => x.kind === 'todo').target_id === (insTodo && insTodo.id)
      && insFirstItems.find(x => x.kind === 'note').target_id === (insNote && insNote.id));

    r = await ireq('GET', '/api/inspirations?project_id=' + insA.id);
    const insViewA = ((r.body.data || {}).records || []).find(x => x.id === insFirst.id);
    check('GET 灵感按项目过滤命中记录并附带 3 条映射', !!insViewA && insViewA.items.length === 3, JSON.stringify(r.body.data).slice(0, 240));
    check('映射附带项目名与 target_exists=true',
      insViewA && insViewA.items.every(x => x.target_exists === true) && insViewA.items.some(x => x.project_name === '灵感测试乙' && x.kind === 'todo'),
      JSON.stringify(insViewA && insViewA.items));
    r = await ireq('GET', '/api/inspirations?project_id=nonexistent');
    check('GET 灵感按未知项目过滤为空', r.body.ok && r.body.data.records.length === 0);

    insMode = insContResp({ summary: '指定归属项目的备注', items: [
      { project_id: '不存在的项目', kind: 'note', title: '指定项目备注', detail: '零散记录', priority: 'P0', task_type: 'bug', acceptance: 'x', reason: '测试强制归属' }
    ] });
    r = await ireq('POST', '/api/inspirations', { text: '这条只应归到指定项目', project_id: insB.id });
    const insForced = r.body.data || {};
    check('指定 project_id 时覆盖 AI 返回并清空 note 其它字段',
      r.status === 200 && insForced.record.requested_project_id === insB.id
      && insForced.items[0].project_id === insB.id && insForced.items[0].priority === '' && insForced.items[0].task_type === '',
      JSON.stringify(insForced).slice(0, 260));
    r = await ireq('POST', '/api/inspirations', { text: 'x', project_id: 'missing-project' });
    check('指定不存在的归属项目被拒绝', r.status === 404 && r.body.ok === false, JSON.stringify(r.body).slice(0, 160));
    r = await ireq('POST', '/api/inspirations', { text: '   ' });
    check('空灵感被拒绝', r.status === 400 && r.body.ok === false);

    const insTaskBeforeBad = (await ireq('GET', '/api/tasks')).body.data.length;
    const insNoteBeforeBad = (await ireq('GET', '/api/notes')).body.data.length;
    insMode = insContResp({ summary: '包含无效项', items: [
      { project_id: insA.id, kind: 'todo', title: '不应落库的合法项', detail: 'x', priority: 'P1', task_type: 'requirement' },
      { project_id: 'ghost-project', kind: 'note', title: '无法归属的项', detail: 'x', priority: '', task_type: '', acceptance: '', reason: '' }
    ] });
    const insBadText = '这条灵感有无法归属的项';
    r = await ireq('POST', '/api/inspirations', { text: insBadText });
    check('任一归类项无效 → 422 整次失败', r.status === 422 && r.body.ok === false && /无法匹配/.test(r.body.error || ''), JSON.stringify(r.body).slice(0, 220));
    check('无效结果不产生半成品任务/备注',
      (await ireq('GET', '/api/tasks')).body.data.length === insTaskBeforeBad
      && (await ireq('GET', '/api/notes')).body.data.length === insNoteBeforeBad);
    let insAll = (await ireq('GET', '/api/inspirations')).body.data.records;
    const insBadRec = insAll.find(x => x.raw_text === insBadText);
    check('失败记录保留原文、状态、raw_output 与错误',
      !!insBadRec && insBadRec.status === 'failed' && insBadRec.error.includes('无法匹配') && insBadRec.raw_output.includes('ghost-project') && insBadRec.items.length === 0,
      JSON.stringify(insBadRec).slice(0, 240));

    insMode = { ok: false, error: '模拟模型故障', text: '', output: '' };
    const insFailText = '模型故障时原文不能丢';
    r = await ireq('POST', '/api/inspirations', { text: insFailText });
    check('AI 调用失败 → 502 且记录 failed', r.status === 502 && r.body.ok === false && /模拟模型故障/.test(r.body.error || ''), JSON.stringify(r.body).slice(0, 180));
    insAll = (await ireq('GET', '/api/inspirations')).body.data.records;
    const insFailRec = insAll.find(x => x.raw_text === insFailText);
    check('模型失败记录保留原文与错误', !!insFailRec && insFailRec.status === 'failed' && insFailRec.error.includes('模拟模型故障') && insFailRec.items.length === 0, JSON.stringify(insFailRec).slice(0, 200));
    const insRetryNotesBefore = (await ireq('GET', '/api/notes')).body.data.length;
    const insRetryTasksBefore = (await ireq('GET', '/api/tasks')).body.data.length;
    insMode = insContResp({ summary: '重试归档成功', items: [
      { project_id: insA.id, kind: 'note', title: '重试成功备注', detail: '故障恢复后归档', priority: '', task_type: '', acceptance: '', reason: '备注' }
    ] });
    r = await ireq('POST', '/api/inspirations/' + insFailRec.id + '/retry', {});
    const insRetried = r.body.data || {};
    check('失败记录重试成功 → done 且新增一条备注',
      r.status === 200 && insRetried.record.status === 'done' && insRetried.items.length === 1
      && (await ireq('GET', '/api/notes')).body.data.length === insRetryNotesBefore + 1
      && (await ireq('GET', '/api/tasks')).body.data.length === insRetryTasksBefore, JSON.stringify(r.body).slice(0, 240));
    r = await ireq('POST', '/api/inspirations/' + insFailRec.id + '/retry', {});
    check('已归档记录再次重试被拒绝且不重复写入',
      r.status === 409 && r.body.ok === false
      && (await ireq('GET', '/api/notes')).body.data.length === insRetryNotesBefore + 1, JSON.stringify(r.body).slice(0, 180));
    r = await ireq('POST', '/api/inspirations/' + insFirst.id + '/retry', {});
    check('done 记录重试同样被拒绝', r.status === 409 && r.body.ok === false);

    const insInfoSaved = Object.assign({}, insAiInfo);
    insAiInfo = Object.assign({}, insAiInfo, { available: false, reason: '模拟 AI 不可用' });
    const insCountBeforeUnavailable = (await ireq('GET', '/api/inspirations')).body.data.records.length;
    r = await ireq('POST', '/api/inspirations', { text: 'AI 不可用时不应产生记录' });
    check('AI 不可用 → 503、无记录、列表不变',
      r.status === 503 && r.body.ok === false && /模拟 AI 不可用/.test(r.body.error || '')
      && (await ireq('GET', '/api/inspirations')).body.data.records.length === insCountBeforeUnavailable, JSON.stringify(r.body).slice(0, 180));
    insAiInfo = insInfoSaved;

    const insRetryNoteId = insRetried.items[0].target_id;
    r = await ireq('DELETE', '/api/notes/' + insRetryNoteId);
    check('删除备注成功', r.status === 200 && r.body.ok && r.body.data.deleted === 1, JSON.stringify(r.body).slice(0, 140));
    r = await ireq('DELETE', '/api/notes/' + insRetryNoteId);
    check('重复删除备注返回 404', r.status === 404 && r.body.ok === false);
    r = await ireq('GET', '/api/inspirations');
    const insRetryView = r.body.data.records.find(x => x.id === insFailRec.id);
    check('删除备注后灵感历史仍保留且 target_exists=false', !!insRetryView && insRetryView.items.length === 1 && insRetryView.items[0].target_exists === false, JSON.stringify(insRetryView).slice(0, 220));
    await ireq('DELETE', '/api/tasks/' + insBug.id);
    r = await ireq('GET', '/api/inspirations');
    const insFirstViewAfterDel = r.body.data.records.find(x => x.id === insFirst.id);
    check('删除任务后对应映射 target_exists=false',
      insFirstViewAfterDel.items.find(x => x.kind === 'bug').target_exists === false
      && insFirstViewAfterDel.items.find(x => x.kind === 'todo').target_exists === true, JSON.stringify(insFirstViewAfterDel.items));

    r = await ireq('GET', '/api/export');
    const insExp = r.body.data || {};
    check('导出包含三张新表且数据完整',
      Array.isArray(insExp.inspirations) && insExp.inspirations.some(x => x.id === insFirst.id)
      && Array.isArray(insExp.inspiration_items) && insExp.inspiration_items.some(x => x.inspiration_id === insFirst.id)
      && Array.isArray(insExp.project_notes) && insExp.project_notes.some(x => x.id === insNote.id),
      Object.keys(insExp).join(','));
    const insNow = '2026-12-19 12:00:00';
    const insImpNote = { id: 'f'.repeat(32), project_id: insA.id, title: '导入的备注', content: '导入内容', source_inspiration_id: 'e'.repeat(32), created_at: insNow, updated_at: insNow };
    const insImpInsp = { id: 'e'.repeat(32), raw_text: '导入的灵感原文', status: 'done', requested_project_id: '', summary: '导入总览', channel: 'dsh', provider: 'deepseek', model: 'mock-model', raw_output: '', error: '', created_at: insNow, updated_at: insNow };
    const insImpItem = { id: 'd'.repeat(32), inspiration_id: 'e'.repeat(32), project_id: insA.id, kind: 'note', target_id: 'f'.repeat(32), title: '导入的备注', detail: '导入内容', priority: '', task_type: '', acceptance: '', reason: '导入', created_at: insNow };
    r = await ireq('POST', '/api/import', { inspirations: [insImpInsp], inspiration_items: [insImpItem], project_notes: [insImpNote] });
    check('导入追加三张新表返回数量', r.status === 200 && r.body.ok && r.body.data.imported === 3, JSON.stringify(r.body).slice(0, 160));
    const insNotesImported = (await ireq('GET', '/api/notes?project_id=' + insA.id)).body.data;
    const insInspImported = (await ireq('GET', '/api/inspirations')).body.data.records.find(x => x.id === 'e'.repeat(32));
    check('导入后 API 可读到灵感、映射与备注',
      insNotesImported.some(n => n.id === 'f'.repeat(32))
      && !!insInspImported && insInspImported.items.length === 1 && insInspImported.items[0].target_exists === true, JSON.stringify(insInspImported).slice(0, 240));

    const insC = (await ireq('POST', '/api/projects', { name: '灵感测试丙', folder_path: PROJ_WEB, priority: 'P1' })).body.data;
    insMode = insContResp({ summary: '丙项目将级联删除', items: [
      { project_id: insC.id, kind: 'todo', title: '丙项目任务', detail: '随项目删除', priority: 'P1', task_type: 'requirement', acceptance: 'ok', reason: '测试' },
      { project_id: insC.id, kind: 'note', title: '丙项目备注', detail: '随项目删除', priority: '', task_type: '', acceptance: '', reason: '测试' }
    ] });
    r = await ireq('POST', '/api/inspirations', { text: '仅属于丙项目的灵感' });
    const insCRec = r.body.data.record;
    check('丙项目灵感归档成功', r.status === 200 && r.body.data.items.length === 2);
    r = await ireq('DELETE', '/api/projects/' + insC.id);
    check('删除丙项目成功', r.status === 200 && r.body.ok);
    const insAfterDel = (await ireq('GET', '/api/inspirations')).body.data.records;
    check('删除项目级联清理 tasks/notes/items，但保留灵感原始记录',
      (await ireq('GET', '/api/tasks')).body.data.every(t => t.project_id !== insC.id)
      && (await ireq('GET', '/api/notes?project_id=' + insC.id)).body.data.length === 0
      && insAfterDel.some(x => x.id === insCRec.id && x.items.length === 0),
      JSON.stringify(insAfterDel.find(x => x.id === insCRec.id)).slice(0, 200));

    r = await ireq('GET', '/api/health');
    check('隔离实例健康检查含新版本信息', r.status === 200 && r.body.ok);
  } finally {
    await insSrv.close();
    try { insFs.rmSync(insTmp, { recursive: true, force: true }); } catch (e) { }
  }

  // 41 用户反馈（v2.1）—— 隔离实例：提交 / 校验 / 持久化 / 重启后仍可读 / 导出导入
  section('41 用户反馈');
  {
    const fbFs = require('fs');
    const fbOs = require('os');
    const fbTmp = fbFs.mkdtempSync(PATH_MOD.join(fbOs.tmpdir(), 'pm-feedback-api-'));
    const fbReq = (port) => (method, pth, body) => new Promise((resolve, reject) => {
      const data = body !== undefined ? Buffer.from(JSON.stringify(body)) : null;
      const q = http.request({
        host: '127.0.0.1', port, path: pth, method,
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
      q.on('error', reject);
      if (data) q.write(data);
      q.end();
    });
    let fbSrv = await createInsServer({ baseDir: fbTmp, port: 0, host: '127.0.0.1', noBrowser: true, quiet: true });
    // config.default.json 已配置生产公网 endpoint；测试里清空，避免把测试反馈写到线上集合。
    fbSrv.app.config.feedback.endpoint = '';
    let fbReqPort = fbReq(fbSrv.port);
    try {
      r = await fbReqPort('GET', '/api/feedback');
      check('反馈列表初始为空（items / total）',
        r.status === 200 && r.body.ok && Array.isArray(r.body.data.items) && r.body.data.items.length === 0 && r.body.data.total === 0,
        JSON.stringify(r.body).slice(0, 200));

      r = await fbReqPort('POST', '/api/feedback', { content: '   ' });
      check('空反馈被拒绝并给出明确错误', r.status === 400 && r.body.ok === false && r.body.error === '反馈内容不能为空', JSON.stringify(r.body).slice(0, 200));

      r = await fbReqPort('POST', '/api/feedback', { content: 123 });
      check('非字符串内容被拒绝', r.status === 400 && r.body.ok === false, JSON.stringify(r.body).slice(0, 200));

      r = await fbReqPort('POST', '/api/feedback', { content: 'x'.repeat(2001) });
      check('超过 2000 个字符被拒绝并说明上限', r.status === 400 && /2000/.test(String(r.body.error)), String(r.body.error));

      r = await fbReqPort('GET', '/api/feedback');
      check('校验失败不会写入反馈', r.body.data.total === 0 && r.body.data.items.length === 0, JSON.stringify(r.body.data).slice(0, 120));

      r = await fbReqPort('POST', '/api/feedback', { content: '  建议增加一个导出按钮  ' });
      const fb1 = (r.body.data || {});
      check('POST /api/feedback 提交成功并返回记录',
        r.status === 200 && r.body.ok && !!fb1.id && fb1.content === '建议增加一个导出按钮' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(String(fb1.created_at)) && fb1.source === 'web',
        JSON.stringify(r.body).slice(0, 240));

      r = await fbReqPort('POST', '/api/feedback', { content: '第二条反馈（来自 DSH）', source: 'dsh' });
      const fb2 = (r.body.data || {});
      check('DSH 来源被记录', r.body.ok && fb2.source === 'dsh', JSON.stringify(fb2));

      r = await fbReqPort('GET', '/api/feedback');
      check('反馈列表按时间倒序（最新在前）且含提交时间与内容',
        r.body.ok && r.body.data.total === 2 && r.body.data.items.length === 2
        && r.body.data.items[0].id === fb2.id && r.body.data.items[0].content === '第二条反馈（来自 DSH）'
        && r.body.data.items[0].created_at === fb2.created_at
        && r.body.data.items[1].id === fb1.id && r.body.data.items[1].content === '建议增加一个导出按钮',
        JSON.stringify(r.body.data).slice(0, 300));

      r = await fbReqPort('GET', '/api/feedback?limit=1');
      check('反馈列表支持 limit 并返回 total', r.body.ok && r.body.data.items.length === 1 && r.body.data.total === 2, JSON.stringify(r.body.data).slice(0, 200));

      const fbFile = PATH_MOD.join(fbTmp, 'data', 'feedback.csv');
      const fbCsv = fbFs.existsSync(fbFile) ? fbFs.readFileSync(fbFile, 'utf8') : '';
      check('feedback.csv 已落盘且含正文（持久化）', fbCsv.includes('第二条反馈（来自 DSH）') && fbCsv.includes('建议增加一个导出按钮') && fbCsv.includes('created_at'), fbCsv.slice(0, 200));

      r = await fbReqPort('GET', '/api/export');
      check('导出包含 feedback 表', r.body.ok && Array.isArray(r.body.data.feedback) && r.body.data.feedback.length === 2, JSON.stringify(Object.keys(r.body.data || {})).slice(0, 200));

      // 模拟服务重启：同一数据目录起新实例，列表仍在
      await fbSrv.close();
      fbSrv = await createInsServer({ baseDir: fbTmp, port: 0, host: '127.0.0.1', noBrowser: true, quiet: true });
      fbSrv.app.config.feedback.endpoint = '';
      fbReqPort = fbReq(fbSrv.port);
      r = await fbReqPort('GET', '/api/feedback');
      check('重启后反馈仍在（持久化读回两条）', r.body.ok && r.body.data.total === 2 && r.body.data.items[0].content === '第二条反馈（来自 DSH）', JSON.stringify(r.body).slice(0, 200));

      r = await fbReqPort('POST', '/api/import', { feedback: [{ id: 'f'.repeat(32), content: '导入的反馈', source: 'web', created_at: '2026-12-20 12:00:00' }] });
      check('导入支持 feedback 表', r.status === 200 && r.body.ok && r.body.data.imported === 1, JSON.stringify(r.body).slice(0, 200));
      r = await fbReqPort('GET', '/api/feedback');
      check('导入后的反馈可从列表读回', r.body.ok && r.body.data.total === 3 && r.body.data.items.some(x => x.content === '导入的反馈'), JSON.stringify(r.body.data).slice(0, 200));

      // ---- 可选的 CloudBase 云端收集转发（feedback.endpoint / PM_FEEDBACK_ENDPOINT） ----
      const fbCloudHits = [];
      let fbCloudFail = false;
      let fbCloudHang = 0;
      const fbCloud = http.createServer((creq, cres) => {
        let d = '';
        creq.on('data', c => d += c);
        creq.on('end', () => {
          let j = {};
          try { j = JSON.parse(d); } catch (e) { }
          fbCloudHits.push(j);
          if (fbCloudHang > 0) { fbCloudHang--; return; }
          if (fbCloudFail) {
            cres.writeHead(500, { 'Content-Type': 'application/json' });
            cres.end(JSON.stringify({ ok: false, error: '模拟云端故障' }));
            return;
          }
          cres.writeHead(200, { 'Content-Type': 'application/json' });
          cres.end(JSON.stringify({ ok: true, data: { id: 'cloud-' + fbCloudHits.length, content: j.content, source: j.source, created_at: '2026-12-21 18:00:00' } }));
        });
      });
      await new Promise((resolve) => fbCloud.listen(0, '127.0.0.1', resolve));
      const fbPrevEnv = process.env.PM_FEEDBACK_ENDPOINT;
      process.env.PM_FEEDBACK_ENDPOINT = 'http://127.0.0.1:' + fbCloud.address().port + '/feedback';
      // 默认 config.default.json 现在指向生产 endpoint；这里设成不可达地址，验证环境变量优先级高于配置。
      fbSrv.app.config.feedback.endpoint = 'http://127.0.0.1:1/never-used';
      try {
        r = await fbReqPort('POST', '/api/feedback', { content: '经云函数收集的反馈', source: 'dsh' });
        check('配置反馈云端地址后：POST 先送 CloudBase 云函数（带 content/source）',
          r.status === 200 && r.body.ok && fbCloudHits.length === 1 && fbCloudHits[0].content === '经云函数收集的反馈' && fbCloudHits[0].source === 'dsh', JSON.stringify(r.body).slice(0, 200));
        r = await fbReqPort('GET', '/api/feedback');
        check('云端成功后本机 feedback.csv 也落一条', r.body.ok && r.body.data.total === 4 && r.body.data.items[0].content === '经云函数收集的反馈', JSON.stringify(r.body.data).slice(0, 200));

        fbCloudFail = true;
        r = await fbReqPort('POST', '/api/feedback', { content: '云端故障时这条不应落库' });
        check('云端失败 → 502 明确错误（云端反馈收集失败：…）', r.status === 502 && r.body.ok === false && /云端反馈收集失败/.test(String(r.body.error)) && /模拟云端故障/.test(String(r.body.error)), JSON.stringify(r.body).slice(0, 240));
        r = await fbReqPort('GET', '/api/feedback');
        check('云端失败不写本机 feedback.csv（总数仍为 4）', r.body.data.total === 4, JSON.stringify(r.body.data).slice(0, 120));

        // config.local.json 的 feedback.endpoint 可覆盖 config.default.json 的默认生产地址
        delete process.env.PM_FEEDBACK_ENDPOINT;
        const fbPrevLocal = fbSrv.app.configLocal;
        fbSrv.app.configLocal = Object.assign({}, fbPrevLocal, { feedback: { endpoint: 'http://127.0.0.1:' + fbCloud.address().port + '/feedback' } });
        fbCloudFail = false;
        fbCloudHits.length = 0;
        try {
          r = await fbReqPort('POST', '/api/feedback', { content: 'config.local 覆盖 endpoint 的反馈', source: 'web' });
          check('config.local.json 的 feedback.endpoint 可覆盖默认配置',
            r.status === 200 && r.body.ok && fbCloudHits.length === 1 && fbCloudHits[0].content === 'config.local 覆盖 endpoint 的反馈',
            JSON.stringify(r.body).slice(0, 200));
        } finally { fbSrv.app.configLocal = fbPrevLocal; }

        // 隔夜闲置后 CloudRun 会缩到 0：旧默认 10s 超时会误报提交失败。现在默认 30s 并在超时后重试一次。
        // 单测把超时压到 1s：第一次“挂起”→ 超时 → 自动重试成功。
        fbSrv.app.config.feedback.endpoint = 'http://127.0.0.1:' + fbCloud.address().port + '/feedback';
        fbSrv.app.config.feedback.timeoutMs = 1000;
        fbCloudHits.length = 0; fbCloudFail = false; fbCloudHang = 1;
        r = await fbReqPort('POST', '/api/feedback', { content: '首个云端请求超时后自动重试成功的反馈', source: 'web' });
        check('云端首请求超时 → 自动重试成功（不触发提交失败）',
          r.status === 200 && r.body.ok === true && fbCloudHits.length === 2 && fbCloudHits[1].content === '首个云端请求超时后自动重试成功的反馈', JSON.stringify(r.body).slice(0, 240));
        r = await fbReqPort('GET', '/api/feedback');
        check('超时重试成功后本机 feedback.csv 落一条', r.body.ok && r.body.data.total === 6 && r.body.data.items[0].content === '首个云端请求超时后自动重试成功的反馈', JSON.stringify(r.body.data).slice(0, 200));
        fbCloudHits.length = 0; fbCloudHang = 2;
        r = await fbReqPort('POST', '/api/feedback', { content: '两次都超时的反馈' });
        check('两次云端请求都超时 → 502 中文提示「响应超时…稍后重试」而非英文 AbortError',
          r.status === 502 && r.body.ok === false && /云端反馈收集失败/.test(String(r.body.error)) && /响应超时/.test(String(r.body.error)) && /稍后重试/.test(String(r.body.error)) && !/aborted/i.test(String(r.body.error)), JSON.stringify(r.body).slice(0, 240));
        r = await fbReqPort('GET', '/api/feedback');
        check('两次超时都不写本机 feedback.csv（总数仍为 6）', r.body.data.total === 6, JSON.stringify(r.body.data).slice(0, 120));
        fbSrv.app.config.feedback.timeoutMs = 30000;
        fbCloudHang = 0; fbCloudHits.length = 0;

      } finally {
        if (fbPrevEnv === undefined) delete process.env.PM_FEEDBACK_ENDPOINT; else process.env.PM_FEEDBACK_ENDPOINT = fbPrevEnv;
        await new Promise((resolve) => fbCloud.close(resolve));
      }
    } finally {
      try { await fbSrv.close(); } catch (e) { }
      try { fbFs.rmSync(fbTmp, { recursive: true, force: true }); } catch (e) { }
    }
  }

  // 42 客户端版本号与更新检查
  section('42 客户端版本号与更新检查');
  {
    const updateCheck = require('../server/lib/updateCheck');
    check('版本号比较：2.0.2 > 2.0.1', updateCheck.isNewerVersion('2.0.2', '2.0.1') === true);
    check('版本号比较：同版本 / 旧版本不算新版本',
      updateCheck.isNewerVersion('2.0.1', '2.0.1') === false && updateCheck.isNewerVersion('2.0.0', '2.0.1') === false);
    check('版本号比较：按数值比较 2.10.0 > 2.9.9，支持 v 前缀',
      updateCheck.isNewerVersion('v2.10.0', '2.9.9') === true);
    check('版本号比较：非法版本号一律 false（不误报）',
      updateCheck.isNewerVersion('', '2.0.1') === false && updateCheck.isNewerVersion('2.0.2', '') === false && updateCheck.isNewerVersion('abc', '2.0.1') === false);

    const stubFetch = (handler) => {
      const calls = [];
      const fn = async (url, init) => { calls.push(String(url)); return handler(String(url), init); };
      fn.calls = calls;
      return fn;
    };
    const htmlRes = (body) => ({ ok: true, status: 200, text: async () => body });

    // 下载页 JSON-LD 优先；成功后 6h 缓存不重复请求
    const f1 = stubFetch(() => htmlRes('<script type="application/ld+json">{"softwareVersion":"v2.0.2"}</script>'));
    const c1 = updateCheck.createUpdateChecker({ current: '2.0.1', fetch: f1 });
    const s1 = await c1.check();
    check('下载页有新版本 → available=true，latest=2.0.2，current=2.0.1',
      s1.available === true && s1.latest === '2.0.2' && s1.current === '2.0.1' && s1.error === '', JSON.stringify(s1));
    await c1.check();
    check('成功检查结果缓存命中（不重复请求数据源）', f1.calls.length === 1, 'calls=' + f1.calls.length);

    // 下载页失败 → GitHub Releases 备源
    const f2 = stubFetch((u) => {
      if (u === updateCheck.DOWNLOAD_URL) return { ok: false, status: 503, text: async () => '' };
      return htmlRes(JSON.stringify({ tag_name: 'v2.1.0' }));
    });
    const s2 = await updateCheck.createUpdateChecker({ current: '2.0.1', fetch: f2 }).check();
    check('下载页失败时回退 GitHub Releases → latest=2.1.0',
      s2.available === true && s2.latest === '2.1.0' && s2.error === '', JSON.stringify(s2));

    // 无新版：available=false
    const f3 = stubFetch(() => htmlRes('{"softwareVersion":"2.0.1"}'));
    const s3 = await updateCheck.createUpdateChecker({ current: '2.0.1', fetch: f3 }).check();
    check('最新版与当前版相同 → available=false', s3.available === false && s3.latest === '2.0.1', JSON.stringify(s3));

    // 全部失败：不抛出、available=false、失败冷却
    const f4 = stubFetch(() => { throw new Error('offline'); });
    const c4 = updateCheck.createUpdateChecker({ current: '2.0.1', fetch: f4 });
    const s4 = await c4.check();
    const n4 = f4.calls.length;
    await c4.check();
    check('数据源全部失败 → available=false 且有 error（不误报）', s4.available === false && s4.latest === '' && !!s4.error, JSON.stringify(s4));
    check('失败后冷却期内不重复请求', f4.calls.length === n4, n4 + ' → ' + f4.calls.length);

    // PM_UPDATE_CHECK=0 关闭检查
    const f5 = stubFetch(() => htmlRes('{"softwareVersion":"9.9.9"}'));
    const prevDis = process.env.PM_UPDATE_CHECK;
    process.env.PM_UPDATE_CHECK = '0';
    try {
      const s5 = await updateCheck.createUpdateChecker({ current: '2.0.1', fetch: f5 }).check();
      check('PM_UPDATE_CHECK=0 时不发请求且不提示更新', f5.calls.length === 0 && s5.available === false, JSON.stringify(s5));
    } finally {
      if (prevDis === undefined) delete process.env.PM_UPDATE_CHECK; else process.env.PM_UPDATE_CHECK = prevDis;
    }

    // 隔离实例：/api/bootstrap 带版本号；/api/update 返回真实接口形状
    const ucFs = require('fs');
    const ucOs = require('os');
    const ucTmp = ucFs.mkdtempSync(PATH_MOD.join(ucOs.tmpdir(), 'pm-update-api-'));
    const prevFetch = global.fetch;
    let ucSrv = null;
    try {
      global.fetch = async (url) => {
        if (String(url) === updateCheck.DOWNLOAD_URL) return htmlRes('<script type="application/ld+json">{"softwareVersion":"9.9.9"}</script>');
        return { ok: false, status: 404, text: async () => '' };
      };
      const { createServer: createUcServer } = require('../server/server');
      ucSrv = await createUcServer({ port: 0, baseDir: ucTmp, noBrowser: true, quiet: true });
      const ureq = (method, pth) => new Promise((resolve, reject) => {
        const q = http.request({ host: '127.0.0.1', port: ucSrv.port, path: pth, method }, (res) => {
          let d = ''; res.on('data', (c) => d += c);
          res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(d) }); } catch (e) { resolve({ status: res.statusCode, body: { _raw: d.slice(0, 200) } }); } });
        });
        q.on('error', reject); q.end();
      });
      const ub = await ureq('GET', '/api/bootstrap');
      check('bootstrap 下发当前客户端版本号（与 health 一致）', ub.body.ok && ub.body.data.version === '2.0.1', JSON.stringify(ub.body).slice(0, 160));
      const uu = await ureq('GET', '/api/update');
      check('GET /api/update 返回 current/latest/available/downloadUrl',
        uu.status === 200 && uu.body.ok && uu.body.data.current === '2.0.1' && uu.body.data.latest === '9.9.9'
        && uu.body.data.available === true && uu.body.data.downloadUrl === updateCheck.DOWNLOAD_URL,
        JSON.stringify(uu.body).slice(0, 240));
      const ub2 = await ureq('GET', '/api/update');
      check('重复调用 /api/update 走缓存仍返回一致结果',
        ub2.status === 200 && ub2.body.data.available === true && ub2.body.data.latest === '9.9.9');
    } finally {
      global.fetch = prevFetch;
      if (ucSrv) { try { await ucSrv.close(); } catch (e) { } }
      try { ucFs.rmSync(ucTmp, { recursive: true, force: true }); } catch (e) { }
    }
  }

  // 43 项目收藏：PUT favorite 持久化到 CSV，重启后仍在，导出保留
  section('43 项目收藏');
  {
    const favFs = require('fs');
    const favOs = require('os');
    const favPath = require('path');
    const csvMod = require('../server/lib/csv');
    const { createServer: createFavServer } = require('../server/server');
    const favTmp = favFs.mkdtempSync(favPath.join(favOs.tmpdir(), 'pm-fav-'));
    let favSrv = null;
    const favReq = (method, pth, body) => new Promise((resolve, reject) => {
      const data = body ? Buffer.from(JSON.stringify(body)) : null;
      const q = http.request({
        host: '127.0.0.1', port: favSrv.port, path: pth, method,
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
      q.on('error', reject);
      if (data) q.write(data);
      q.end();
    });
    try {
      favSrv = await createFavServer({ baseDir: favTmp, port: 0, host: '127.0.0.1', noBrowser: true, quiet: true });
      let fr = await favReq('POST', '/api/projects', { name: '收藏测试项目', folder_path: PROJ_WEB, priority: 'P1' });
      const favId = fr.body && fr.body.data && fr.body.data.id;
      check('隔离实例创建项目用于收藏测试', !!favId);
      fr = await favReq('GET', '/api/projects');
      let favRow = fr.body.data.find(p => p.id === favId);
      check('新项目 favorite 默认 0', !!favRow && favRow.favorite === 0, JSON.stringify(favRow).slice(0, 200));
      fr = await favReq('PUT', '/api/projects/' + favId, { favorite: 1 });
      check('PUT /api/projects/:id 收藏成功（favorite=1）', fr.status === 200 && fr.body.ok && String(fr.body.data.favorite) === '1', JSON.stringify(fr.body).slice(0, 200));
      fr = await favReq('GET', '/api/projects');
      favRow = fr.body.data.find(p => p.id === favId);
      check('GET /api/projects 回读 favorite=1', !!favRow && favRow.favorite === 1, JSON.stringify(favRow).slice(0, 200));
      const favCsvPath = favPath.join(favTmp, 'data', 'projects.csv');
      const favCsvText = favFs.existsSync(favCsvPath) ? favFs.readFileSync(favCsvPath, 'utf8') : '';
      const favTable = csvMod.parse(favCsvText);
      const favHi = favTable[0] ? favTable[0].indexOf('favorite') : -1;
      const favCsvRow = favTable.find((row, i) => i > 0 && row[1] === '收藏测试项目');
      check('projects.csv 落盘 favorite 列且该行为 1', favHi >= 0 && !!favCsvRow && favCsvRow[favHi] === '1', JSON.stringify(favCsvRow || []).slice(0, 200));
      fr = await favReq('PUT', '/api/projects/' + favId, { favorite: 'bad-value' });
      check('非 0/1 收藏值归一化为 0', fr.body.ok && String(fr.body.data.favorite) === '0', JSON.stringify(fr.body).slice(0, 160));
      fr = await favReq('PUT', '/api/projects/' + favId, { favorite: 1 });
      await favSrv.close();
      favSrv = await createFavServer({ baseDir: favTmp, port: 0, host: '127.0.0.1', noBrowser: true, quiet: true });
      fr = await favReq('GET', '/api/projects');
      favRow = fr.body.data.find(p => p.id === favId);
      check('重启服务后收藏状态仍保留（favorite=1）', !!favRow && favRow.favorite === 1, JSON.stringify(favRow).slice(0, 200));
      fr = await favReq('GET', '/api/export');
      const expFav = (fr.body.data.projects || []).find(p => p.id === favId);
      check('导出备份包含 favorite 字段', fr.body.ok && !!expFav && String(expFav.favorite) === '1', JSON.stringify(expFav).slice(0, 200));
      fr = await favReq('PUT', '/api/projects/' + favId, { favorite: 0 });
      check('取消收藏后 favorite=0', fr.body.ok && String(fr.body.data.favorite) === '0', JSON.stringify(fr.body).slice(0, 160));
    } finally {
      if (favSrv) { try { await favSrv.close(); } catch (e) { } }
      try { favFs.rmSync(favTmp, { recursive: true, force: true }); } catch (e) { }
    }
  }
  // 42 我的工作（团队 / 项目归属 / 聚合推荐）—— 隔离实例，不污染主测试实例数据
  section('42 我的工作（团队与项目归属）');
  {
    const wFs = require('fs');
    const wOs = require('os');
    const wTmp = wFs.mkdtempSync(PATH_MOD.join(wOs.tmpdir(), 'pm-work-api-'));
    const wReq = (port) => (method, pth, body) => new Promise((resolve, reject) => {
      const data = body !== undefined ? Buffer.from(JSON.stringify(body)) : null;
      const q = http.request({
        host: '127.0.0.1', port, path: pth, method,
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
      q.on('error', reject);
      if (data) q.write(data);
      q.end();
    });
    let wSrv = null;
    try {
      wSrv = await createInsServer({ baseDir: wTmp, port: 0, host: '127.0.0.1', noBrowser: true, quiet: true });
      const wreq = wReq(wSrv.port);
      let r = await wreq('GET', '/api/teams');
      check('首次启动写入 2 个示例团队', r.status === 200 && r.body.ok && r.body.data.length === 2, JSON.stringify(r.body).slice(0, 200));
      const demoTeams = r.body.ok ? r.body.data : [];
      const teamDev = demoTeams.find(t => t.name === '核心研发') || {};
      check('团队含角色标签与项目/待办计数', teamDev.role === 'owner' && teamDev.role_label === '负责人' && teamDev.project_count === 3 && teamDev.pending_count === 4,
        JSON.stringify(teamDev).slice(0, 220));
      r = await wreq('GET', '/api/bootstrap');
      check('bootstrap 下发团队列表（项目/团队弹窗使用）', r.body.ok && Array.isArray(r.body.data.teams) && r.body.data.teams.length === 2);

      r = await wreq('GET', '/api/my-work');
      check('GET /api/my-work 成功并返回统计/分组/推荐', r.body.ok && !!r.body.data.stats && Array.isArray(r.body.data.groups) && Array.isArray(r.body.data.recommendations));
      const w0 = r.body.data || {};
      check('聚合统计正确', w0.stats.teamCount === 2 && w0.stats.projectCount === 4 && w0.stats.pendingTasks === 4 && w0.stats.overdueTasks === 2 && w0.stats.dueTodayTasks === 1 && w0.stats.nextActionCount === 4,
        JSON.stringify(w0.stats));
      check('团队分组含项目、待办任务与下一步行动', w0.groups.length === 2 && w0.groups[0].name === '核心研发' && w0.groups[0].projects.length === 3
        && w0.groups[0].projects.every(p => Array.isArray(p.pending_tasks) && typeof p.next_action === 'string')
        && w0.groups[0].projects.some(p => p.pending_tasks.length > 0), JSON.stringify((w0.groups[0] || {}).projects || []).slice(0, 240));
      check('推荐列表包含逾期任务且给出原因/怎么做', w0.recommendations.length >= 4 && w0.recommendations[0].kind === 'task' && w0.recommendations[0].overdue === 1
        && /已逾期/.test(w0.recommendations[0].reason) && !!w0.recommendations[0].how, JSON.stringify(w0.recommendations[0] || {}).slice(0, 240));
      check('推荐列表也覆盖项目下一步行动', w0.recommendations.some(x => x.kind === 'project' && x.title === '补充测试报告章节'));

      // 团队 CRUD 校验
      r = await wreq('POST', '/api/teams', { name: '   ' });
      check('空团队名称被拒绝', r.status === 400 && r.body.ok === false, JSON.stringify(r.body));
      r = await wreq('POST', '/api/teams', { name: '测试团队', role: 'boss' });
      check('非法团队角色被拒绝', r.status === 400 && r.body.ok === false, JSON.stringify(r.body));
      r = await wreq('POST', '/api/teams', { name: '测试团队', role: 'member', description: '用于测试' });
      check('创建团队成功并返回角色标签', r.body.ok && r.body.data.id && r.body.data.role === 'member' && r.body.data.role_label === '成员', JSON.stringify(r.body).slice(0, 220));
      const newTeam = r.body.data || {};
      r = await wreq('POST', '/api/teams', { name: '测试团队' });
      check('同名团队被拒绝', r.status === 409 && r.body.ok === false, JSON.stringify(r.body));
      r = await wreq('PUT', '/api/teams/' + newTeam.id, { name: '测试团队改名', role: 'observer', description: '已改名' });
      check('更新团队名称/角色成功', r.body.ok && r.body.data.name === '测试团队改名' && r.body.data.role === 'observer' && r.body.data.role_label === '关注者', JSON.stringify(r.body).slice(0, 220));
      r = await wreq('PUT', '/api/teams/' + newTeam.id, { name: '核心研发' });
      check('改名撞上已有团队被拒绝', r.status === 409 && r.body.ok === false, JSON.stringify(r.body));
      r = await wreq('PUT', '/api/teams/no-such-team', { name: 'x' });
      check('更新不存在的团队返回 404', r.status === 404 && r.body.ok === false);

      // 项目归属团队
      r = await wreq('GET', '/api/projects');
      const pList = r.body.data || [];
      const proj1 = pList.find(p => p.name.indexOf('控制台本体') >= 0) || pList[0];
      check('项目列表带 team_name', !!proj1 && proj1.team_name === '核心研发', JSON.stringify(proj1).slice(0, 160));
      r = await wreq('PUT', '/api/projects/' + proj1.id, { team_id: 'no-such-team' });
      check('把项目改到不存在的团队被拒绝', r.status === 400 && r.body.ok === false, JSON.stringify(r.body));
      r = await wreq('POST', '/api/projects', { name: '坏归属', folder_path: PROJ_WEB, team_id: 'no-such-team' });
      check('新建项目带不存在的团队被拒绝', r.status === 400 && r.body.ok === false, JSON.stringify(r.body));
      r = await wreq('PUT', '/api/projects/' + proj1.id, { team_id: newTeam.id });
      check('将项目归属到团队成功', r.body.ok && r.body.data.team_id === newTeam.id, JSON.stringify(r.body).slice(0, 200));
      r = await wreq('GET', '/api/my-work');
      const gNew = (r.body.data.groups || []).find(g => g.id === newTeam.id);
      check('个人工作视图按新团队重新分组', gNew && gNew.project_count === 1 && gNew.projects[0].id === proj1.id && gNew.pending_count >= 1, JSON.stringify(gNew || {}).slice(0, 200));
      check('原团队项目数相应减少', ((r.body.data.groups || []).find(g => g.id === teamDev.id) || {}).project_count === 2);

      // 逾期任务进入推荐并排在前面
      r = await wreq('POST', '/api/tasks', { title: '超期验收任务', project_id: proj1.id, status: 'todo', priority: 'P0', due: '2020-01-01', goal: '验证排序' });
      const overdueTask = r.body.data || {};
      r = await wreq('GET', '/api/my-work');
      const recs1 = r.body.data.recommendations || [];
      check('新建逾期任务后推荐首位为该任务', recs1[0] && recs1[0].kind === 'task' && recs1[0].id === overdueTask.id && recs1[0].overdue === 1 && recs1[0].how === '验证排序',
        JSON.stringify(recs1[0] || {}).slice(0, 240));

      // 删除团队：只清空项目归属，不删项目与任务
      r = await wreq('DELETE', '/api/teams/' + newTeam.id);
      check('删除团队返回清除的项目数', r.body.ok && r.body.data.deleted === 1 && r.body.data.clearedProjects === 1, JSON.stringify(r.body).slice(0, 200));
      r = await wreq('GET', '/api/projects');
      const projAfter = (r.body.data || []).find(p => p.id === proj1.id);
      check('删除团队后项目保留且回落未分组', !!projAfter && (projAfter.team_id || '') === '');
      r = await wreq('GET', '/api/my-work');
      const ungrouped = (r.body.data.groups || []).find(g => g.is_ungrouped);
      check('未分组项目出现在个人工作的未分组组', !!ungrouped && ungrouped.projects.some(p => p.id === proj1.id));
      r = await wreq('GET', '/api/tasks');
      check('删除团队不影响项目任务', r.body.ok && (r.body.data || []).some(t => t.id === overdueTask.id));

      // 导出 / 导入 / 清空示例
      r = await wreq('GET', '/api/export');
      check('导出包含 teams 表', r.body.ok && Array.isArray(r.body.data.teams) && r.body.data.teams.length >= 2, Object.keys(r.body.data || {}).join(','));
      r = await wreq('POST', '/api/import', { teams: [{ id: 'imp-team-0001', name: '导入团队', description: '', role: 'member' }] });
      check('导入支持 teams 表', r.body.ok && r.body.data.imported === 1, JSON.stringify(r.body).slice(0, 160));
      r = await wreq('GET', '/api/teams');
      check('导入后可读到导入团队', (r.body.data || []).some(t => t.id === 'imp-team-0001' && t.name === '导入团队'));
      r = await wreq('POST', '/api/demo/clear', {});
      check('清空示例数据同时清理示例团队', r.body.ok && r.body.data.deletedTeams === 2, JSON.stringify(r.body.data));
      r = await wreq('GET', '/api/teams');
      check('清空示例后仅保留非示例团队', r.body.ok && r.body.data.length === 1 && r.body.data[0].id === 'imp-team-0001', JSON.stringify(r.body.data).slice(0, 200));
    } finally {
      if (wSrv) { try { await wSrv.close(); } catch (e) { } }
      try { wFs.rmSync(wTmp, { recursive: true, force: true }); } catch (e) { }
    }
  }

  // 44 甘特图与会议纪要（v2.2）—— 独立实例 + 假 AI：手动编排 / 会议纪要提炼 / 确认后应用 / 追溯与回滚
  section('44 甘特图与会议纪要（独立实例 + 假 AI）');
  {
    const gFs = require('fs');
    const gOs = require('os');
    const gTmp = gFs.mkdtempSync(PATH_MOD.join(gOs.tmpdir(), 'pm-gantt-api-'));
    const { createServer: createGanttServer } = require('../server/server');
    const gAiInfo = { available: true, channel: 'dsh', provider: 'deepseek', model: 'mock-gantt', label: 'DSH · deepseek / mock-gantt', reason: '' };
    const gPrompts = [];
    let gMode = null;
    const gAi = {
      channel: 'dsh',
      info() { return Object.assign({}, gAiInfo); },
      async generate(prompt) {
        gPrompts.push(prompt);
        const out = typeof gMode === 'function' ? await gMode(prompt) : gMode;
        return Object.assign({ ok: true, text: '', output: '', error: '', channel: 'dsh', provider: 'deepseek', model: 'mock-gantt', durationMs: 1 }, out || {});
      }
    };
    const gCont = (payload) => ({ ok: true, text: '\`\`\`json\n' + JSON.stringify(payload) + '\n\`\`\`', output: '' });
    const gSrv = await createGanttServer({ baseDir: gTmp, port: 0, host: '127.0.0.1', noBrowser: true, quiet: true, inspirationAi: gAi });
    const greq = (method, pth, body) => new Promise((resolve, reject) => {
      const data = body ? Buffer.from(JSON.stringify(body)) : null;
      const q = http.request({
        host: '127.0.0.1', port: gSrv.port, path: pth, method,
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
      q.on('error', reject);
      if (data) q.write(data);
      q.end();
    });
    try {
      let r = await greq('GET', '/api/gantt?project_id=none');
      check('甘特图初始为空', r.status === 200 && r.body.ok && Array.isArray(r.body.data.tasks) && r.body.data.tasks.length === 0 && r.body.data.changes.length === 0, JSON.stringify(r.body).slice(0, 200));
      r = await greq('GET', '/api/meetings');
      check('会议纪要列表返回 AI 信息且初始为空',
        r.status === 200 && r.body.ok && r.body.data.records.length === 0 && r.body.data.ai.available === true && r.body.data.ai.model === 'mock-gantt',
        JSON.stringify(r.body).slice(0, 200));

      const gA = (await greq('POST', '/api/projects', { name: '甘特测试甲', folder_path: PROJ_WEB, priority: 'P1' })).body.data;
      const gB = (await greq('POST', '/api/projects', { name: '甘特测试乙', folder_path: PROJ_WEB, priority: 'P1' })).body.data;
      check('隔离实例创建两个测试项目', !!(gA && gA.id && gB && gB.id));

      // 手动甘特任务 CRUD + 手动变更留痕
      r = await greq('POST', '/api/gantt/tasks', { project_id: 'no-such-project', title: 'x', start_date: '2027-01-01', end_date: '2027-01-02' });
      check('手动新增任务：项目不存在返回 404', r.status === 404 && r.body.ok === false, JSON.stringify(r.body).slice(0, 140));
      r = await greq('POST', '/api/gantt/tasks', { project_id: gA.id, title: ' ', start_date: '2027-01-01', end_date: '2027-01-02' });
      check('手动新增任务：缺标题返回 400', r.status === 400 && r.body.ok === false);
      r = await greq('POST', '/api/gantt/tasks', { project_id: gA.id, title: '倒挂日期', start_date: '2027-01-05', end_date: '2027-01-01' });
      check('手动新增任务：开始晚于结束返回 400', r.status === 400 && /开始日期不能晚于结束日期/.test(r.body.error || ''), JSON.stringify(r.body).slice(0, 140));
      r = await greq('POST', '/api/gantt/tasks', { project_id: gA.id, title: '接口联调', start_date: '2027-01-04', end_date: '2027-01-08', progress: 20, status: 'doing', note: '初版' });
      const gT1 = (r.body.data || {}).task || {};
      check('手动新增任务成功并记录创建变更',
        r.status === 200 && (r.body.data || {}).task && gT1.title === '接口联调' && gT1.project_id === gA.id && gT1.source === 'manual'
        && r.body.data.change.action === 'create' && r.body.data.change.source === 'manual' && /新增任务「接口联调」/.test(r.body.data.change.summary || ''),
        JSON.stringify(r.body).slice(0, 260));
      r = await greq('POST', '/api/gantt/tasks', { project_id: gA.id, title: '性能压测', start_date: '2027-02-01', end_date: '2027-02-05' });
      const gT2 = (r.body.data || {}).task || {};
      check('手动新增第二个任务默认 todo/进度 0', !!gT2.id && gT2.status === 'todo' && String(gT2.progress) === '0', JSON.stringify(gT2));
      r = await greq('POST', '/api/gantt/tasks', { project_id: gB.id, title: '乙项目任务', start_date: '2027-03-01', end_date: '2027-03-02' });
      const gTB = (r.body.data || {}).task || {};
      check('另一项目创建任务互不影响', !!gTB.id && gTB.project_id === gB.id);
      r = await greq('GET', '/api/gantt?project_id=' + gA.id);
      check('按项目查询甘特图只返回本项目任务与变更',
        r.body.ok && r.body.data.tasks.length === 2 && r.body.data.tasks.every(t => t.project_id === gA.id)
        && r.body.data.changes.length === 2 && r.body.data.changes.every(c => c.project_id === gA.id), JSON.stringify(r.body.data).slice(0, 200));

      r = await greq('PUT', '/api/gantt/tasks/' + gT1.id, { progress: 50, end_date: '2027-01-12' });
      const gT1b = (r.body.data || {}).task || {};
      check('手动更新任务返回新值与前后摘要',
        r.status === 200 && String(gT1b.progress) === '50' && gT1b.end_date === '2027-01-12'
        && /结束日期 2027-01-08 → 2027-01-12/.test((r.body.data.change || {}).summary || '')
        && /进度 20% → 50%/.test((r.body.data.change || {}).summary || ''), JSON.stringify(r.body.data || {}).slice(0, 260));
      r = await greq('PUT', '/api/gantt/tasks/' + gT1.id, { progress: 100, end_date: '2026-12-31' });
      check('手动更新：日期倒挂被拒绝', r.status === 400 && r.body.ok === false);
      r = await greq('PUT', '/api/gantt/tasks/' + gT1.id, { progress: 500 });
      check('手动更新：进度越界被拒绝', r.status === 400 && r.body.ok === false);
      r = await greq('PUT', '/api/gantt/tasks/no-such-task', { progress: 10 });
      check('更新不存在的甘特任务返回 404', r.status === 404 && r.body.ok === false);
      r = await greq('DELETE', '/api/gantt/tasks/no-such-task');
      check('删除不存在的甘特任务返回 404', r.status === 404 && r.body.ok === false);
      r = await greq('PUT', '/api/gantt/tasks/' + gT1.id, { progress: 50, end_date: '2027-01-12' });
      check('手动更新无字段变化时不追加变更记录', r.status === 200 && r.body.data.change === null, JSON.stringify(r.body).slice(0, 180));
      r = await greq('GET', '/api/gantt?project_id=' + gA.id);
      check('手动更新已写入变更日志（共 3 条）', r.body.data.changes.length === 3 && r.body.data.changes[0].action === 'update' && r.body.data.changes[0].source === 'manual', JSON.stringify(r.body.data.changes.map(c => c.action)));

      // 会议纪要录入校验
      r = await greq('POST', '/api/meetings', { project_id: '', text: 'x' });
      check('会议纪要缺项目返回 400', r.status === 400 && r.body.ok === false);
      r = await greq('POST', '/api/meetings', { project_id: 'missing-project', text: 'x' });
      check('会议纪要项目不存在返回 404', r.status === 404 && r.body.ok === false);
      r = await greq('POST', '/api/meetings', { project_id: gA.id, text: '   ' });
      check('空会议纪要被拒绝', r.status === 400 && /不能为空/.test(r.body.error || ''));
      r = await greq('POST', '/api/meetings', { project_id: gA.id, text: 'x'.repeat(30001) });
      check('超长会议纪要被拒绝', r.status === 400 && /30000/.test(r.body.error || ''));
      r = await greq('POST', '/api/meetings', { project_id: gA.id, text: 'x', meeting_date: '2027/01/05' });
      check('会议日期格式非法被拒绝', r.status === 400 && /YYYY-MM-DD/.test(r.body.error || ''));
      check('校验失败的会议纪要不会落库', (await greq('GET', '/api/meetings')).body.data.records.length === 0);

      // 提炼：AI 输出 3 条结论 + 4 项变更（其中 1 项 no-op 被忽略）
      const gMeetingRaw = '周会：接口联调顺延到 1 月 15 日，当前进度 60%；新增联调测试，1 月 18 日到 1 月 22 日；取消性能压测。';
      gMode = () => gCont({
        summary: '联调顺延一周，新增联调测试，取消性能压测',
        conclusions: [
          { kind: 'progress', title: '接口联调当前进度 60%', detail: '联调完成度提升到 60%', evidence: '当前进度 60%' },
          { kind: 'plan_change', title: '联调顺延到 1 月 15 日', detail: '原 1 月 12 日结束改为 1 月 15 日', evidence: '接口联调顺延到 1 月 15 日' },
          { kind: 'decision', title: '取消性能压测', detail: '会议决定取消原来的性能压测任务', evidence: '取消性能压测' }
        ],
        changes: [
          { action: 'update', task_id: gT1.id, title: '', start_date: '', end_date: '2027-01-15', progress: 60, status: '', note: '', reason: '会议决定联调顺延', evidence: '顺延到 1 月 15 日' },
          { action: 'update', task_id: gT1.id, title: '接口联调', start_date: '2027-01-04', end_date: '2027-01-12', progress: 50, status: 'doing', note: '', reason: '无变化项', evidence: '' },
          { action: 'create', task_id: '', title: '联调测试', start_date: '2027-01-18', end_date: '2027-01-22', progress: '', status: '', note: '会议新增', reason: '新增测试阶段', evidence: '新增联调测试' },
          { action: 'delete', task_id: gT2.id, title: '', start_date: '', end_date: '', progress: '', status: '', note: '', reason: '取消压测', evidence: '取消性能压测' }
        ]
      });
      r = await greq('POST', '/api/meetings', {
        project_id: gA.id, title: '第 12 次项目周会', meeting_date: '2027-01-05', attendees: '张三、李四', text: gMeetingRaw, source_name: '周会纪要.md'
      });
      const gM1 = ((r.body.data || {}).record) || {};
      const gM1Items = (r.body.data || {}).items || [];
      const gM1Changes = (r.body.data || {}).changes || [];
      check('会议纪要提炼成功并保留原文/来源/模型',
        r.status === 200 && r.body.ok && gM1.status === 'done' && gM1.raw_text === gMeetingRaw && gM1.title === '第 12 次项目周会'
        && gM1.meeting_date === '2027-01-05' && gM1.attendees === '张三、李四' && gM1.source_name === '周会纪要.md'
        && gM1.channel === 'dsh' && gM1.provider === 'deepseek' && gM1.model === 'mock-gantt',
        JSON.stringify({ status: r.status, rec: gM1, err: r.body.error }).slice(0, 320));
      check('提炼出 3 条关键结论（进展/计划变更/决策）并带原文依据',
        gM1Items.length === 3 && gM1Items[0].kind === 'progress' && gM1Items[1].kind === 'plan_change' && gM1Items[2].kind === 'decision'
        && gM1Items.every(it => it.meeting_id === gM1.id && it.project_id === gA.id && !!it.title && !!it.evidence), JSON.stringify(gM1Items).slice(0, 240));
      check('生成 3 项变更建议（no-op 被忽略）且均待确认',
        gM1Changes.length === 3 && gM1Changes.every(c => c.state === 'proposed') && gM1Changes.map(c => c.action).join(',') === 'update,create,delete',
        JSON.stringify(gM1Changes.map(c => [c.action, c.state, c.title])));
      check('提炼提示词带入会议原文、当前任务与规则',
        gPrompts.length === 1 && gPrompts[0].includes(gMeetingRaw) && gPrompts[0].includes('task_id=' + gT1.id) && gPrompts[0].includes('task_id=' + gT2.id)
        && gPrompts[0].includes('2027-01-05') && gPrompts[0].includes('Projennial · 年轮'),
        (gPrompts[0] || '').slice(0, 120));
      r = await greq('GET', '/api/gantt?project_id=' + gA.id);
      const gTasksBeforeApply = r.body.data.tasks;
      check('提炼后尚未改动甘特图，也未新增会议来源变更',
        gTasksBeforeApply.length === 2 && gTasksBeforeApply.find(t => t.id === gT1.id).end_date === '2027-01-12'
        && String(gTasksBeforeApply.find(t => t.id === gT1.id).progress) === '50' && !!gTasksBeforeApply.find(t => t.id === gT2.id)
        && r.body.data.changes.length === 3, JSON.stringify(gTasksBeforeApply.map(t => [t.title, t.end_date, t.progress])));
      r = await greq('GET', '/api/meetings?project_id=' + gA.id);
      const gMView = (r.body.data.records || []).find(x => x.id === gM1.id);
      check('会议列表按项目过滤并附带结论、变更与目标存在标记',
        !!gMView && gMView.items.length === 3 && gMView.changes.length === 3
        && gMView.changes.find(c => c.action === 'update').target_exists === true
        && gMView.changes.find(c => c.action === 'create').target_exists === true, JSON.stringify(gMView && gMView.changes).slice(0, 240));
      check('会议列表按其他项目过滤为空', (await greq('GET', '/api/meetings?project_id=' + gB.id)).body.data.records.length === 0);
      check('会议列表按不存在项目过滤为空', (await greq('GET', '/api/meetings?project_id=no-such')).body.data.records.length === 0);

      // 选择性应用：只应用 update；再重复应用应被 409 拦截
      const cUpdate = gM1Changes.find(c => c.action === 'update');
      const cCreate = gM1Changes.find(c => c.action === 'create');
      const cDelete = gM1Changes.find(c => c.action === 'delete');
      r = await greq('POST', '/api/meetings/' + gM1.id + '/apply', { change_ids: [] });
      check('应用空 change_ids 被拒绝', r.status === 400 && r.body.ok === false);
      r = await greq('POST', '/api/meetings/' + gM1.id + '/apply', { change_ids: ['not-exist'] });
      check('应用不属于该会议的 change_id 被拒绝', r.status === 400 && r.body.ok === false);
      r = await greq('POST', '/api/meetings/' + gM1.id + '/apply', { change_ids: [cUpdate.id] });
      check('只应用选中的 update 变更成功', r.status === 200 && r.body.ok && r.body.data.applied === 1 && r.body.data.meeting.status === 'done', JSON.stringify(r.body).slice(0, 220));
      r = await greq('GET', '/api/gantt?project_id=' + gA.id);
      const gAfter1 = r.body.data.tasks;
      const gLogAfter1 = r.body.data.changes;
      check('甘特任务已按 update 更新结束日期与进度',
        gAfter1.length === 2 && gAfter1.find(t => t.id === gT1.id).end_date === '2027-01-15'
        && String(gAfter1.find(t => t.id === gT1.id).progress) === '60' && !!gAfter1.find(t => t.id === gT2.id),
        JSON.stringify(gAfter1.map(t => [t.title, t.end_date, t.progress])));
      const gTrace1 = gLogAfter1.find(c => c.meeting_id === gM1.id && c.change_id === cUpdate.id);
      check('会议应用的变更写入审计（来源/会议/建议关联 + 前后快照）',
        !!gTrace1 && gTrace1.source === 'meeting' && gTrace1.action === 'update' && gTrace1.task_id === gT1.id
        && JSON.parse(gTrace1.before_json).end_date === '2027-01-12' && JSON.parse(gTrace1.before_json).progress === '50'
        && JSON.parse(gTrace1.after_json).end_date === '2027-01-15' && JSON.parse(gTrace1.after_json).progress === '60'
        && /结束日期 2027-01-12 → 2027-01-15/.test(gTrace1.summary || ''), JSON.stringify(gTrace1).slice(0, 300));
      r = await greq('GET', '/api/meetings?project_id=' + gA.id);
      const gMView2 = r.body.data.records.find(x => x.id === gM1.id);
      const cUpdateView = gMView2.changes.find(c => c.id === cUpdate.id);
      check('已应用的变更建议标记 applied 并记录应用时间与新任务 id',
        cUpdateView.state === 'applied' && !!cUpdateView.applied_at && cUpdateView.result_task_id === gT1.id
        && !!cUpdateView.before_json && !!cUpdateView.after_json, JSON.stringify(cUpdateView).slice(0, 240));
      check('未选中的变更建议仍为 proposed', gMView2.changes.filter(c => c.id !== cUpdate.id).every(c => c.state === 'proposed'));
      const gLogCount1 = gLogAfter1.length;
      r = await greq('POST', '/api/meetings/' + gM1.id + '/apply', { change_ids: [cUpdate.id] });
      check('重复应用同一条变更建议被 409 拦截', r.status === 409 && r.body.ok === false, JSON.stringify(r.body).slice(0, 180));
      r = await greq('GET', '/api/gantt?project_id=' + gA.id);
      check('重复应用不会新增审计记录', r.body.data.changes.length === gLogCount1 && r.body.data.changes.filter(c => c.meeting_id === gM1.id).length === 1);

      // 应用剩余 create + delete
      r = await greq('POST', '/api/meetings/' + gM1.id + '/apply', {});
      check('应用剩余变更后会议状态变为 applied', r.status === 200 && r.body.ok && r.body.data.applied === 2 && r.body.data.meeting.status === 'applied' && !!r.body.data.meeting.applied_at, JSON.stringify(r.body).slice(0, 240));
      r = await greq('GET', '/api/gantt?project_id=' + gA.id);
      const gAfterAll = r.body.data.tasks;
      const gLogAll = r.body.data.changes;
      const gCreated = gAfterAll.find(t => t.title === '联调测试');
      check('create 变更新增任务并标记来源会议',
        !!gCreated && gCreated.start_date === '2027-01-18' && gCreated.end_date === '2027-01-22' && gCreated.source === 'meeting'
        && gCreated.source_meeting_id === gM1.id && gCreated.status === 'todo' && String(gCreated.progress) === '0'
        && gAfterAll.length === 2 && !gAfterAll.some(t => t.id === gT2.id), JSON.stringify(gAfterAll.map(t => [t.title, t.source]))); 
      check('create/delete 均写入会议来源审计与前后快照',
        gLogAll.filter(c => c.meeting_id === gM1.id).length === 3
        && (() => {
          const cr = gLogAll.find(c => c.meeting_id === gM1.id && c.change_id === cCreate.id);
          const dl = gLogAll.find(c => c.meeting_id === gM1.id && c.change_id === cDelete.id);
          return !!cr && cr.action === 'create' && cr.after_json.includes('联调测试') && cr.before_json === ''
            && !!dl && dl.action === 'delete' && JSON.parse(dl.before_json).title === '性能压测' && dl.after_json === '';
        })(), JSON.stringify(gLogAll.filter(c => c.meeting_id === gM1.id).map(c => [c.action, c.summary])));
      r = await greq('POST', '/api/meetings/' + gM1.id + '/apply', {});
      check('全部应用后再次应用返回 409', r.status === 409 && r.body.ok === false);

      // 目标已删除时的应用拦截（全有或全无）
      gMode = () => gCont({
        summary: '再次顺延联调',
        conclusions: [{ kind: 'plan_change', title: '联调再顺延', detail: '结束日期改到 1 月 20 日', evidence: '再顺延' }],
        changes: [{ action: 'update', task_id: gT1.id, title: '', start_date: '', end_date: '2027-01-20', progress: '', status: '', note: '', reason: '再顺延', evidence: '再顺延' }]
      });
      r = await greq('POST', '/api/meetings', { project_id: gA.id, title: '第 13 次周会', meeting_date: '2027-01-12', text: '联调再顺延到 1 月 20 日。' });
      const gM2 = r.body.data.record;
      const gC2 = r.body.data.changes[0];
      r = await greq('DELETE', '/api/gantt/tasks/' + gT1.id);
      check('删除甘特任务成功并写入手动审计', r.status === 200 && r.body.data.deleted === 1 && r.body.data.change.action === 'delete' && r.body.data.change.source === 'manual');
      const gLogBeforeFail = (await greq('GET', '/api/gantt?project_id=' + gA.id)).body.data.changes.length;
      r = await greq('POST', '/api/meetings/' + gM2.id + '/apply', { change_ids: [gC2.id] });
      check('目标甘特任务已删除时应用被 409 拦截且不半途落库', r.status === 409 && r.body.ok === false && /甘特任务已不存在/.test(r.body.error || ''), JSON.stringify(r.body).slice(0, 180));
      r = await greq('GET', '/api/gantt?project_id=' + gA.id);
      const gM2View = (await greq('GET', '/api/meetings?project_id=' + gA.id)).body.data.records.find(m => m.id === gM2.id);
      check('应用失败后审计日志与待确认状态均未改变',
        r.body.data.changes.length === gLogBeforeFail && gM2View.status === 'done'
        && gM2View.changes.find(c => c.id === gC2.id).state === 'proposed'
        && gM2View.changes.find(c => c.id === gC2.id).target_exists === false,
        JSON.stringify({ log: r.body.data.changes.length, before: gLogBeforeFail, st: gM2View && gM2View.changes }));

      // AI 无效输出 / 调用失败 / 重试 / 不可用
      const gMemBeforeBad = (await greq('GET', '/api/meetings?project_id=' + gA.id)).body.data.records.length;
      const gTasksBeforeBad = (await greq('GET', '/api/gantt?project_id=' + gA.id)).body.data.tasks.length;
      gMode = () => gCont({ summary: '坏结果', conclusions: [{ kind: 'progress', title: '合法项', detail: 'x', evidence: '' }], changes: [{ action: 'update', task_id: 'ghost-task', title: '', start_date: '', end_date: '2027-01-01', progress: '', status: '', note: '', reason: '', evidence: '' }] });
      const gBadText = '这条纪要引用了不存在的甘特任务';
      r = await greq('POST', '/api/meetings', { project_id: gA.id, title: '坏结果会议', meeting_date: '2027-01-13', text: gBadText });
      check('AI 变更引用不存在的任务 → 422 整次失败', r.status === 422 && r.body.ok === false && /甘特任务不存在/.test(r.body.error || ''), JSON.stringify(r.body).slice(0, 200));
      const gAllAfterBad = (await greq('GET', '/api/meetings?project_id=' + gA.id)).body.data.records;
      check('无效结果不产生半成品结论或变更，也不改甘特图',
        gAllAfterBad.length === gMemBeforeBad + 1
        && (await greq('GET', '/api/gantt?project_id=' + gA.id)).body.data.tasks.length === gTasksBeforeBad
        && (() => {
          const badRec = gAllAfterBad.find(x => x.raw_text === gBadText);
          return !!badRec && badRec.status === 'failed' && badRec.items.length === 0 && badRec.changes.length === 0
            && badRec.raw_output.includes('ghost-task') && /甘特任务不存在/.test(badRec.error || '');
        })(), JSON.stringify(gAllAfterBad.find(x => x.raw_text === gBadText)).slice(0, 240));

      gMode = { ok: true, text: '不是 JSON 的模型输出', output: '', provider: 'deepseek', model: 'mock-gantt' };
      r = await greq('POST', '/api/meetings', { project_id: gA.id, text: '非 JSON 输出' });
      check('AI 输出非 JSON → 422 且记录 failed', r.status === 422 && r.body.ok === false && /不是 JSON 对象/.test(r.body.error || ''), JSON.stringify(r.body).slice(0, 180));

      gMode = { ok: false, error: '模拟模型故障', text: '', output: '' };
      const gFailText = '模型故障时纪要原文不能丢';
      r = await greq('POST', '/api/meetings', { project_id: gA.id, title: '故障会议', meeting_date: '2027-01-14', text: gFailText });
      check('AI 调用失败 → 502 且记录 failed', r.status === 502 && r.body.ok === false && /模拟模型故障/.test(r.body.error || ''), JSON.stringify(r.body).slice(0, 180));
      let gFailRec = (await greq('GET', '/api/meetings?project_id=' + gA.id)).body.data.records.find(x => x.raw_text === gFailText);
      check('模型失败记录保留原文与错误，无半成品',
        !!gFailRec && gFailRec.status === 'failed' && gFailRec.error.includes('模拟模型故障') && gFailRec.items.length === 0 && gFailRec.changes.length === 0,
        JSON.stringify(gFailRec).slice(0, 220));
      r = await greq('POST', '/api/meetings/' + gFailRec.id + '/apply', {});
      check('失败记录不允许直接应用变更', r.status === 409 && r.body.ok === false);
      gMode = () => gCont({ summary: '重试提炼成功', conclusions: [{ kind: 'risk', title: '重试后识别出风险', detail: '压测资源未就绪', evidence: '纪要原文' }], changes: [] });
      r = await greq('POST', '/api/meetings/' + gFailRec.id + '/retry', {});
      check('失败记录重试成功 → done 并写入结论',
        r.status === 200 && r.body.ok && r.body.data.record.status === 'done' && r.body.data.items.length === 1 && r.body.data.changes.length === 0,
        JSON.stringify(r.body).slice(0, 240));
      r = await greq('POST', '/api/meetings/' + gFailRec.id + '/retry', {});
      check('已成功记录再次重试被 409 拒绝', r.status === 409 && r.body.ok === false);
      r = await greq('POST', '/api/meetings/' + gFailRec.id + '/apply', {});
      check('无变更建议的纪要应用返回 409', r.status === 409 && r.body.ok === false);

      const gInfoSaved = Object.assign({}, gAiInfo);
      gAiInfo.available = false;
      gAiInfo.reason = '模拟 AI 不可用';
      const gMeetBeforeUnavailable = (await greq('GET', '/api/meetings?project_id=' + gA.id)).body.data.records.length;
      r = await greq('POST', '/api/meetings', { project_id: gA.id, text: 'AI 不可用时不应产生纪要记录' });
      check('AI 不可用 → 503 且不产生新记录',
        r.status === 503 && r.body.ok === false && /模拟 AI 不可用/.test(r.body.error || '')
        && (await greq('GET', '/api/meetings?project_id=' + gA.id)).body.data.records.length === gMeetBeforeUnavailable,
        JSON.stringify(r.body).slice(0, 180));
      gAiInfo.available = true;
      gAiInfo.reason = '';

      // 导出 / 导入
      r = await greq('GET', '/api/export');
      const gExp = r.body.data || {};
      check('导出包含 5 张甘特图/会议纪要表且数据完整',
        Array.isArray(gExp.gantt_tasks) && gExp.gantt_tasks.length >= 1
        && Array.isArray(gExp.gantt_changes) && gExp.gantt_changes.some(c => c.meeting_id === gM1.id)
        && Array.isArray(gExp.meetings) && gExp.meetings.some(m => m.id === gM1.id)
        && Array.isArray(gExp.meeting_items) && gExp.meeting_items.some(i => i.meeting_id === gM1.id)
        && Array.isArray(gExp.meeting_changes) && gExp.meeting_changes.some(c => c.meeting_id === gM1.id),
        Object.keys(gExp).filter(k => /gantt|meeting/.test(k)).join(','));
      const gNow = '2027-01-15 12:00:00';
      const gImp = {
        gantt_tasks: [{ id: 'imp-gantt-task-1', project_id: gA.id, title: '导入甘特任务', start_date: '2027-04-01', end_date: '2027-04-02', progress: '0', status: 'todo', note: '', source: 'manual', source_meeting_id: '', sort_order: 9, created_at: gNow, updated_at: gNow }],
        gantt_changes: [{ id: 'imp-gantt-chg-1', project_id: gA.id, task_id: 'imp-gantt-task-1', task_title: '导入甘特任务', source: 'manual', meeting_id: '', change_id: '', action: 'create', before_json: '', after_json: '{}', summary: '新增任务「导入甘特任务」', created_at: gNow }],
        meetings: [{ id: 'imp-meeting-1', project_id: gA.id, title: '导入会议', meeting_date: '2027-01-15', attendees: '', source_name: '手动录入', raw_text: '导入纪要原文', status: 'done', summary: '导入摘要', raw_output: '', channel: 'dsh', provider: '', model: '', error: '', applied_at: '', created_at: gNow, updated_at: gNow }],
        meeting_items: [{ id: 'imp-meeting-item-1', meeting_id: 'imp-meeting-1', project_id: gA.id, kind: 'progress', title: '导入结论', detail: '导入结论说明', evidence: '导入纪要原文', created_at: gNow }],
        meeting_changes: [{ id: 'imp-meeting-chg-1', meeting_id: 'imp-meeting-1', project_id: gA.id, action: 'create', task_id: '', title: '导入建议', start_date: '2027-04-05', end_date: '2027-04-06', progress: '0', status: 'todo', note: '', reason: '导入', evidence: '', state: 'proposed', applied_at: '', result_task_id: '', before_json: '', after_json: '', created_at: gNow, updated_at: gNow }]
      };
      r = await greq('POST', '/api/import', gImp);
      check('导入追加 5 张表并返回导入条数', r.status === 200 && r.body.ok && r.body.data.imported === 5, JSON.stringify(r.body).slice(0, 160));
      r = await greq('GET', '/api/gantt?project_id=' + gA.id);
      const gImpView = (await greq('GET', '/api/meetings?project_id=' + gA.id)).body.data.records.find(x => x.id === 'imp-meeting-1');
      check('导入后 API 可读到甘特任务、审计与会议纪要',
        r.body.data.tasks.some(t => t.id === 'imp-gantt-task-1')
        && r.body.data.changes.some(c => c.id === 'imp-gantt-chg-1')
        && !!gImpView && gImpView.items.length === 1 && gImpView.changes.length === 1,
        JSON.stringify(gImpView).slice(0, 220));

      // 删除项目：级联清理甘特图/会议提炼明细，保留会议原始记录（与灵感一致）
      const gC = (await greq('POST', '/api/projects', { name: '甘特测试丙', folder_path: PROJ_WEB, priority: 'P1' })).body.data;
      r = await greq('POST', '/api/gantt/tasks', { project_id: gC.id, title: '丙项目任务', start_date: '2027-05-01', end_date: '2027-05-02' });
      const gCTask = r.body.data.task;
      gMode = () => gCont({
        summary: '丙项目会议',
        conclusions: [{ kind: 'progress', title: '丙项目进展', detail: 'x', evidence: '丙项目' }],
        changes: [{ action: 'update', task_id: gCTask.id, title: '', start_date: '', end_date: '2027-05-03', progress: '', status: '', note: '', reason: '顺延', evidence: '丙项目' }]
      });
      r = await greq('POST', '/api/meetings', { project_id: gC.id, title: '丙项目会议', meeting_date: '2027-05-01', text: '丙项目会议纪要：任务顺延一天。' });
      const gCMeet = r.body.data.record;
      r = await greq('DELETE', '/api/projects/' + gC.id);
      check('删除项目成功', r.status === 200 && r.body.ok);
      const gAllTasks = (await greq('GET', '/api/gantt')).body.data.tasks;
      const gAllChanges = (await greq('GET', '/api/gantt')).body.data.changes;
      const gAllMeetings = (await greq('GET', '/api/meetings')).body.data.records;
      const gCView = gAllMeetings.find(m => m.id === gCMeet.id);
      check('删除项目级联清理其甘特任务/变更审计/会议明细，但保留会议原文记录',
        !gAllTasks.some(t => t.project_id === gC.id) && !gAllChanges.some(c => c.project_id === gC.id)
        && !!gCView && gCView.items.length === 0 && gCView.changes.length === 0 && gCView.raw_text.includes('丙项目会议纪要')
        && gCView.project_name === '(项目已删除)',
        JSON.stringify(gCView).slice(0, 220));

      // 重启收尾遗留的 analyzing 记录
      await gSrv.app.store.append('meetings', [{
        id: 'stale-meeting-1', project_id: gA.id, title: '中断的会议', meeting_date: '2027-06-01', attendees: '', source_name: '手动录入',
        raw_text: '中断会议纪要', status: 'analyzing', summary: '', raw_output: '', channel: 'dsh', provider: '', model: '', error: '', applied_at: '', created_at: gNow, updated_at: gNow
      }]);
      const gApi = require('../server/routes/api');
      const gRecovered = await gApi.recoverStaleMeetings(gSrv.app.store);
      const gStaleAfter = (await gSrv.app.store.read('meetings')).find(m => m.id === 'stale-meeting-1');
      check('服务启动收尾：中断的 analyzing 记录标记 failed 并可重试', gRecovered === 1 && gStaleAfter.status === 'failed' && /可重试/.test(gStaleAfter.error || ''), JSON.stringify(gStaleAfter).slice(0, 200));
    } finally {
      await gSrv.close();
      try { gFs.rmSync(gTmp, { recursive: true, force: true }); } catch (e) { }
    }
  }

  // 汇总
  // 45 项目状态咨询（v2.2）：真实服务上做接口级验收（只读问答）
  section('45 项目状态咨询');
  {
    const cBeforeProjects = (await req('GET', '/api/projects')).body.data || [];
    const cBeforeTasks = (await req('GET', '/api/tasks')).body.data || [];
    const cName = '__咨询测试项目_' + Date.now().toString(36) + '__';
    let r = await req('POST', '/api/projects', { name: cName, folder_path: PROJ_WEB, priority: 'P0' });
    check('咨询测试项目创建成功', r.status === 200 && r.body.ok && !!r.body.data.id, JSON.stringify(r.body).slice(0, 160));
    const cpid = r.body.data.id;
    try {
      r = await req('POST', '/api/consult', { question: '整体评估一下这个项目', project_id: cpid });
      const cd = r.body && r.body.data;
      check('POST /api/consult 返回成功与四章节', r.status === 200 && r.body.ok && cd && cd.sections.length === 4 && cd.sections.map(s => s.key).join(',') === 'progress,blockers,milestones,risks', JSON.stringify(r.body).slice(0, 200));
      check('回答包含项目名与整体评估四类要点', !!cd && cd.answer.includes(cName) && cd.overview === true && cd.focus.length === 4);
      check('无数据的项目如实说明尚未扫描、不虚构进展', !!cd && cd.sections[0].headline.includes('尚未扫描') && cd.project.health === null);
      check('返回数据依据与计数', !!cd && Array.isArray(cd.sources) && cd.sources.length >= 4 && cd.counts && cd.counts.tasks === 0);
      r = await req('POST', '/api/consult', { question: '这个项目进展如何？', project_id: cpid });
      check('定向问题只聚焦对应主题（进展）', r.status === 200 && r.body.data.focus.join(',') === 'progress' && r.body.data.overview === false);
      r = await req('POST', '/api/consult', { question: 'What are the potential risks?', project_id: cpid, lang: 'en' });
      check('lang=en 返回英文四章节与英文回答', r.status === 200 && r.body.data.lang === 'en' && r.body.data.sections.map(s => s.title).join('|') === 'Progress|Blockers|Milestones|Potential risks' && /^Regarding/.test(r.body.data.answer), JSON.stringify(r.body.data && r.body.data.answer).slice(0, 140));
      r = await req('POST', '/api/consult', { question: cName + '最近有什么里程碑？' });
      check('未传 project_id 时按问题里点名的项目解析', r.status === 200 && r.body.data.project.id === cpid && r.body.data.project.matched_by === 'mention', JSON.stringify(r.body.data && r.body.data.project));
      r = await req('POST', '/api/consult', { question: '   ', project_id: cpid });
      check('空问题返回 400', r.status === 400 && r.body.ok === false && /请输入咨询问题/.test(String(r.body.error)), JSON.stringify(r.body));
      r = await req('POST', '/api/consult', { question: 'x'.repeat(501), project_id: cpid });
      check('超过 500 字符返回 400', r.status === 400 && /500/.test(String(r.body.error)));
      r = await req('POST', '/api/consult', { question: '进展如何', project_id: 'missing-consult-project' });
      check('无效 project_id 返回 404', r.status === 404 && /项目不存在/.test(String(r.body.error)));
      const cAfterProjects = (await req('GET', '/api/projects')).body.data || [];
      const cAfterTasks = (await req('GET', '/api/tasks')).body.data || [];
      check('咨询只读：项目与任务数量不变', cAfterProjects.length === cBeforeProjects.length + 1 && cAfterTasks.length === cBeforeTasks.length);
    } finally {
      await req('DELETE', '/api/projects/' + cpid);
    }
  }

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
