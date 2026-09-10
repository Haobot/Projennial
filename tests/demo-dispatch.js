/**
 * 派发链路完整演示
 * ---------------------------------------------------------------------------
 * 演示 ProjectMonitor 的核心价值：决定做什么 → 生成提示词 → 派发给最强 Harness
 * → 回收结果写回任务卡片。
 *
 * 步骤：
 *   0. 创建一条真实任务
 *   1. manual 通道：只生成提示词，不做任何外部调用（零风险）
 *   2. 选用 CodeBuddy Harness（派发通道自动切到 cli）
 *   3. cli 通道：真正调用本机 CodeBuddy CLI 执行
 *   4. 回读任务卡片，确认结果已落库
 *
 * 用法：node tests/demo-dispatch.js [port]
 */
const http = require('http');

const PORT = Number(process.argv[2] || 8787);
const HOST = '127.0.0.1';

function req(method, path, body) {
  return new Promise((resolve) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const headers = {};
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = data.length; }
    const r = http.request({ host: HOST, port: PORT, path, method, headers }, (res) => {
      let s = '';
      res.on('data', (c) => { s += c; });
      res.on('end', () => {
        let j; try { j = JSON.parse(s); } catch (e) { j = { ok: false, raw: s.slice(0, 300) }; }
        resolve({ status: res.statusCode, body: j });
      });
    });
    r.on('error', (e) => resolve({ status: 0, body: { ok: false, error: e.message } }));
    if (data) r.write(data);
    r.end();
  });
}

const hr = (t) => console.log('\n' + '─'.repeat(64) + '\n  ' + t + '\n' + '─'.repeat(64));

(async () => {
  // ---------- 0. 创建任务 ----------
  hr('步骤 0 · 创建一条真实任务（只读巡检）');

  const proj = await req('GET', '/api/projects');
  const target = proj.body.data.find((p) => /ProjectMonitor 控制台本体/.test(p.name)) || proj.body.data[0];
  console.log('  目标项目：' + target.name);
  console.log('  项目路径：' + target.folder_path);

  // 清理上一轮演示遗留的同名任务，保证可重复运行
  const oldTasks = (await req('GET', '/api/tasks')).body.data || [];
  for (const o of oldTasks.filter((x) => /只读巡检/.test(x.title))) {
    await req('DELETE', '/api/tasks/' + o.id);
    console.log('  清理旧任务：' + o.id);
  }

  const created = await req('POST', '/api/tasks', {
    project_id: target.id,
    title: '只读巡检：梳理 server/lib 各模块的职责与调用关系',
    type: 'requirement',
    priority: 'P1',
    status: 'todo',
    goal: '阅读 server/lib 下所有 .js 文件，输出一张 Markdown 表格，列出每个模块的导出函数、职责，以及模块之间的调用关系。',
    acceptance: '严格只读：不得新建、修改、删除任何文件；不得执行 git commit / push 等写入命令。最终只输出分析结论文本。',
    due: new Date().toISOString().slice(0, 10)
  });
  if (!created.body.ok) { console.log('  创建失败：' + JSON.stringify(created.body).slice(0, 200)); return; }
  const task = created.body.data;
  console.log('  任务 ID  ：' + task.id);
  console.log('  任务标题：' + task.title);

  // ---------- 1. manual：只生成提示词 ----------
  hr('步骤 1 · manual 通道 —— 只生成提示词，零外部调用');
  const p = await req('POST', '/api/tasks/' + task.id + '/prompt', { style: 'continue' });
  if (!p.body.ok) { console.log('  生成失败：' + JSON.stringify(p.body).slice(0, 300)); return; }
  const prompt = p.body.data.prompt || '';
  console.log('  提示词长度：' + prompt.length + ' 字符');
  console.log('  ┌─ 提示词预览（前 900 字）' );
  console.log(prompt.slice(0, 900).split('\n').map((l) => '  │ ' + l).join('\n'));
  console.log('  └─ ...');

  // ---------- 2. 选用 Harness ----------
  // 注意：无人值守必须避开权限确认，否则会卡死（实测 codebuddy -p 安全模式
  // 在无 TTY 环境下会停在确认环节，直到超时）。故用 acceptEdits。
  hr('步骤 2 · 选用 CodeBuddy Harness（自动把派发通道切到 cli）');
  const sel = await req('POST', '/api/harness/select', {
    harness: 'codebuddy', cmd: 'codebuddy -p --permission-mode acceptEdits'
  });
  console.log('  选用结果  ：' + (sel.body.ok ? '成功' : '失败 ' + JSON.stringify(sel.body).slice(0, 150)));
  console.log('  派发通道  ：' + ((sel.body.data || {}).dispatch_channel || '-'));
  console.log('  CLI 模板  ：' + ((sel.body.data || {}).cli_command || '-'));
  // 演示用短超时，避免异常时长时间挂起；真实夜间任务建议 20-30 分钟
  await req('POST', '/api/settings', { cli_timeout_min: '4' });
  console.log('  超时设置  ：4 分钟（演示用，真实夜间任务建议 20-30 分钟）');

  // ---------- 3. cli：真正执行 ----------
  hr('步骤 3 · cli 通道 —— 调用本机 CodeBuddy 真实执行（最长 6 分钟）');
  const t0 = Date.now();
  const d = await req('POST', '/api/tasks/' + task.id + '/dispatch', { channel: 'cli', style: 'continue' });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (!d.body.ok) { console.log('  派发失败：' + JSON.stringify(d.body).slice(0, 300)); return; }
  const r = d.body.data.result || {};
  console.log('  执行耗时  ：' + secs + 's');
  console.log('  成功与否  ：' + (r.ok ? '成功' : '失败'));
  if (r.error) console.log('  错误信息  ：' + String(r.error).slice(0, 300));
  const out = String(r.output || '').trim();
  if (out) {
    console.log('  ┌─ Harness 输出（前 1500 字）');
    console.log(out.slice(0, 1500).split('\n').map((l) => '  │ ' + l).join('\n'));
    console.log('  └─ ...');
  }

  // ---------- 4. 回读任务卡片 ----------
  hr('步骤 4 · 结果回写 —— 读取任务卡片确认落库');
  const back = await req('GET', '/api/tasks');
  const t2 = (back.body.data || []).find((x) => x.id === task.id);
  if (t2) {
    console.log('  状态      ：' + t2.status);
    console.log('  执行次数  ：' + t2.run_count);
    console.log('  最后执行  ：' + (t2.last_run_at || '-'));
    console.log('  结论摘要  ：' + String(t2.last_result || '').slice(0, 400).replace(/\n/g, ' '));
  }

  console.log('\n演示结束。\n');
})();
