#!/usr/bin/env node
/**
 * tests/fixtures/fake-harness.js —— 模拟 AI Harness 的假 CLI
 *
 * 用途：在不消耗真实 token、不依赖外部服务的前提下，
 * 端到端验证「派发 → 解析输出 → 回写 session_id」这条链路。
 *
 * 行为：
 *  1. 读干 stdin（模拟真实 CLI 接收提示词，避免 EPIPE）
 *  2. 打印一行 JSON，结构与支持 --json 的 Harness 类似
 */

let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { prompt += c; });
process.stdin.on('end', () => {
  process.stdout.write(JSON.stringify({
    type: 'result',
    ok: true,
    session_id: 'sess_pmtest-0001',
    received_prompt_chars: prompt.length,
    output: '模拟执行完成（fake harness，未产生任何真实调用）'
  }) + '\n');
});
// 有些环境不会触发 end（stdin 未显式关闭），兜底 300ms 后直接输出
setTimeout(() => {
  process.stdout.write(JSON.stringify({
    type: 'result',
    ok: true,
    session_id: 'sess_pmtest-0001',
    output: '模拟执行完成（fake harness，未产生任何真实调用）'
  }) + '\n');
  process.exit(0);
}, 300);
