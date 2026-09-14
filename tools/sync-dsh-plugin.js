#!/usr/bin/env node
/**
 * sync-dsh-plugin.js —— 把 ProjectMonitor 运行时产物同步进 dsh 插件包。
 *
 * 插件包（dsh-plugin-projectmonitor/）内嵌 pm/server/、pm/web/、pm/config.default.json 的副本，
 * 因为 dsh 插件被安装到 profile 的 node_modules 后不再与仓库相邻，
 * 而 server.js 按 __dirname 定位 web/ 与 config.default.json（见 server/server.js:50-51,248）。
 *
 * 注意：插件包根 package.json 是 "type":"module"，而 ProjectMonitor 是 CommonJS，
 * 所以副本统一放在 pm/ 子目录，并生成 pm/package.json（{"type":"commonjs"}）标记，
 * 让 createRequire 按 CJS 加载（require('./pm/server/server.js')）。
 *
 * 改了 server/、web/ 或 config.default.json 之后必须重跑本脚本；
 * tests/dsh-plugin-smoke.js 会校验副本与源头一致，不一致直接判失败。
 *
 * 用法：node tools/sync-dsh-plugin.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN = path.join(ROOT, 'dsh-plugin-projectmonitor');

// 同步清单：源目录/文件 → 插件包内相对路径
const SOURCES = [
  { from: 'server', to: 'pm/server' },
  { from: 'web', to: 'pm/web' },
  { from: 'config.default.json', to: 'pm/config.default.json' },
];

function rmrf(p) { fs.rmSync(p, { recursive: true, force: true }); }

function copyRecursive(src, dst) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const f of fs.readdirSync(src)) copyRecursive(path.join(src, f), path.join(dst, f));
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

let copied = 0;
for (const s of SOURCES) {
  const src = path.join(ROOT, s.from);
  const dst = path.join(PLUGIN, s.to);
  if (!fs.existsSync(src)) { console.error('✗ 源不存在：' + s.from); process.exit(1); }
  rmrf(dst);
  copyRecursive(src, dst);
  copied++;
  console.log('✓ ' + s.from + '  →  dsh-plugin-projectmonitor/' + s.to);
}

// CJS 标记：插件包根是 ESM，pm/ 子树必须显式声明 CommonJS
fs.mkdirSync(path.join(PLUGIN, 'pm'), { recursive: true });
fs.writeFileSync(path.join(PLUGIN, 'pm', 'package.json'), JSON.stringify({ type: 'commonjs' }) + '\n', 'utf8');
console.log('✓ pm/package.json（CJS 标记）');
copied++;
console.log('\n同步完成（' + copied + ' 项）。如需安装到 dsh：');
console.log('  dsh plugin --profile web add ' + PLUGIN);
