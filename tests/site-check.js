#!/usr/bin/env node
/**
 * tests/site-check.js —— 介绍下载页（site/index.html）静态检查（零依赖）
 *
 * 守住：页面可独立打开 / 品牌口径不漂移 / 各平台下载链接齐全 /
 * 页面内声明的 SHA-256 与文件名一致 / 本地 assets 都存在。
 * 不上网：只读仓库内文件。
 *
 * 用法：node tests/site-check.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SITE = path.join(ROOT, 'site');
const HTML = path.join(SITE, 'index.html');

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }

console.log('\nProjennial · 年轮 介绍下载页检查');

if (!fs.existsSync(HTML)) {
  console.error('missing site/index.html');
  process.exit(1);
}
const html = fs.readFileSync(HTML, 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const V = pkg.version;

section('1. 页面基础与可分享性');
ok('site/index.html 存在且非空', html.length > 20000);
ok('html lang=zh-CN', /<html lang="zh-CN">/.test(html));
ok('有 viewport meta', /<meta name="viewport" content="width=device-width, initial-scale=1">/.test(html));
ok('title 含 Projennial 与 年轮', /<title>[^<]*Projennial[^<]*年轮/.test(html));
ok('description 提到长期照料', /<meta name="description"[^>]*长期照料/.test(html));
ok('canonical 指向 dl.davenger.cloud/projennial/', html.includes('<link rel="canonical" href="https://dl.davenger.cloud/projennial/">'));
ok('og:image 指向本站 assets/og.jpg', html.includes('content="https://dl.davenger.cloud/projennial/assets/og.jpg"'));
ok('og 图存在', fs.existsSync(path.join(SITE, 'assets', 'og.jpg')));
ok('JSON-LD softwareVersion 与 package.json 一致', html.includes('"softwareVersion": "' + V + '"'));
ok('没有外部 stylesheet / script（零 CDN）', !/<link[^>]+rel="stylesheet"[^>]+href="https?:/.test(html) && !/<script[^>]+src=/.test(html));

section('2. 品牌口径与内容');
ok('H1 含中文主 Slogan 两行', html.includes('一瞬间写出来，<br>') && html.includes('一年年养下去。'));
ok('含英文主 Slogan', html.includes('Built in a flash. Kept for years.'));
ok('含 记住 / 看清 / 照料 / 接力', ['记住', '看清', '照料', '接力'].every(w => html.includes(w)));
ok('社区接力被明确标为未来愿景 / 尚未上线', html.includes('社区接力') && html.includes('尚未上线'));
ok('写明默认手动 / manual', html.includes('manual') && html.includes('默认'));
ok('写清许可证 GPL-3.0-only', html.includes('GPL-3.0-only'));
ok('写清本地优先', html.includes('本地优先'));
ok('含指向 GitHub 仓库的链接', html.includes('https://github.com/Haobot/Projennial"'));
ok('含 Gitee 仓库链接', html.includes('https://gitee.com/haobot/Projennial'));

section('3. 结构 / 锚点 / 图片');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
ok('id 无重复', dup.length === 0, dup.join(', '));
const anchors = [...html.matchAll(/href="#([^"]+)"/g)].map(m => m[1]);
const missingAnchors = [...new Set(anchors)].filter(a => !ids.includes(a));
ok('页内锚点都有对应目标', missingAnchors.length === 0, missingAnchors.join(', '));
for (const id of ['why', 'features', 'views', 'download', 'start', 'faq', 'boundary', 'files']) {
  ok('存在 #' + id, ids.includes(id));
}
const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map(m => m[0]);
ok('至少 3 张截图', imgs.length >= 3);
ok('所有 img 都有非空 alt', imgs.every(s => /\balt="[^"]+"/.test(s)));
ok('所有 img 都有宽高（防抖动）', imgs.every(s => /\bwidth="\d+"/.test(s) && /\bheight="\d+"/.test(s)));
const localAssets = [...html.matchAll(/(?:src|href)="(assets\/[^"]+)"/g)].map(m => m[1]);
ok('所有引用到的 assets 文件存在', localAssets.length >= 7 && localAssets.every(a => fs.existsSync(path.join(SITE, a))), localAssets.filter(a => !fs.existsSync(path.join(SITE, a))).join(', '));

section('4. 下载链接（COS + GitHub 两源）');
const files = [
  'Projennial-Setup-' + V + '.exe',
  'Projennial-' + V + '-arm64.dmg',
  'Projennial-' + V + '-arm64.zip',
  'Projennial-' + V + '-x64.dmg',
  'Projennial-' + V + '-x64.zip',
  'dsh-projennial-' + V + '.tgz',
  'Projennial-' + V + '-source.zip'
];
// COS 对同名对象签了 max-age=31536000；v2.0.1 同版本重打包后必须靠 ?rev= 让浏览器拿新包，
// 否则已知会有用户从缓存打开旧 DMG（旧紫色安装界面图标）。
const DL_REV = '?rev=20261221b';
for (const f of files) {
  ok('COS 链接 ' + f, html.includes('href="v' + V + '/' + f + DL_REV + '"'));
  ok('GitHub 链接 ' + f, html.includes('https://github.com/Haobot/Projennial/releases/download/v' + V + '/' + f + DL_REV + '"'));
  ok('SHA-256 链接 ' + f, html.includes('href="v' + V + '/' + f + '.sha256' + DL_REV + '"'));
}
ok('SHA256SUMS.txt 两源都在', html.includes('href="v' + V + '/SHA256SUMS.txt' + DL_REV + '"') && html.includes('releases/download/v' + V + '/SHA256SUMS.txt' + DL_REV));
const cosDlLinks = [...html.matchAll(/href="(v2\.0\.1\/[^"]+)"/g)].map(m => m[1]);
const ghDlLinks = [...html.matchAll(/href="(https:\/\/github\.com\/Haobot\/Projennial\/releases\/download\/v2\.0\.1\/[^"]+)"/g)].map(m => m[1]);
ok('全部 ' + cosDlLinks.length + ' 个 COS 文件链接都带缓存版本参数', cosDlLinks.length === 24 && cosDlLinks.every(u => u.endsWith(DL_REV)));
ok('全部 ' + ghDlLinks.length + ' 个 GitHub 下载链接都带缓存版本参数', ghDlLinks.length === 12 && ghDlLinks.every(u => u.endsWith(DL_REV)));
ok('插件安装命令带版本号', html.includes('dsh plugin --profile web add dsh-projennial@' + V));
const sums = [...html.matchAll(/<pre><code>((?:[0-9a-f]{64}  [^\n]+\n?){2,})<\/code><\/pre>/g)].map(m => m[1]).filter(s => s.includes('Projennial-'));
ok('页面内 SHA-256 表有 7 行', sums.length === 1 && sums[0].trim().split('\n').length === 7);
const sumLines = sums.length ? sums[0].trim().split('\n') : [];
ok('SHA-256 行格式正确', sumLines.every(l => /^[0-9a-f]{64}  \S/.test(l)));
ok('SHA-256 表覆盖全部 7 个文件', files.every(f => sumLines.some(l => l.endsWith('  ' + f))));
ok('页头版本号 ' + V, html.includes('v' + V));

section('5. 可访问性与降级');
ok('有跳到主内容的 skip link', html.includes('class="skip"'));
ok('有 prefers-reduced-motion 规则', html.includes('prefers-reduced-motion: reduce'));
ok('有 :focus-visible 样式', html.includes(':focus-visible'));
ok('download / os 提示不依赖 JS 就存在', html.includes('data-os="windows"') && html.includes('data-os="mac"'));
ok('details/summary 用于校验表（无 JS 可开）', html.includes('<details class="all-files"'));
ok('页面无 TODO / TBD / placeholder 残留', !/(TODO|TBD|placeholder)/i.test(html));

console.log('\n==============================================');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
if (fail) { console.log('\n失败明细：'); failures.forEach((f, i) => console.log('  ' + (i + 1) + '. ' + f)); }
console.log('==============================================\n');
process.exit(fail ? 1 : 0);
