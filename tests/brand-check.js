#!/usr/bin/env node
/**
 * tests/brand-check.js —— Projennial · 年轮品牌口径静态检查（零依赖、无需启动服务）
 *
 * 守住的不是「某一句像素」，而是品牌手册里最容易在后续迭代里漂移的几件事：
 *   - 主 Slogan 中英文必须与 brand/projennial/BRAND-BOOK.md 逐字一致（Built in a flash. 不能漏 a）
 *   - 用户可见界面不再出现旧名 ProjectMonitor / 多项目管理控制台
 *   - 默认主题是「年轮」perennial；年轮 p 图标与 PWA 资产齐备；桌面 / 插件元数据同步
 *   - 产品边界（默认手动、社区接力是愿景）与「根 · 轮 · 回」在 README 与界面中可查
 *
 * 用法：node tests/brand-check.js   （或 npm run test:brand）
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const BRAND_BOOK = path.join(ROOT, 'brand', 'projennial', 'BRAND-BOOK.md');
const READ = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const EXISTS = (rel) => fs.existsSync(path.join(ROOT, rel));

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }
function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.length < 24 || b.toString('ascii', 1, 4) !== 'PNG') return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

// —— 零依赖 PNG 解码（RGBA/RGB 8-bit）—— 用来把 icon.icns 的切片与 web 品牌图标逐像素比对
function pngDecode(buf) {
  if (!buf || buf.length < 24 || buf.toString('latin1', 1, 4) !== 'PNG') return null;
  let p = 8, ihdr = null; const idat = [];
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len); p += 12 + len;
    if (type === 'IHDR') ihdr = data; else if (type === 'IDAT') idat.push(data); else if (type === 'IEND') break;
  }
  if (!ihdr || ihdr[8] !== 8 || ihdr[12] !== 0) return null;
  const width = ihdr.readUInt32BE(0), height = ihdr.readUInt32BE(4), ct = ihdr[9];
  const ch = ct === 6 ? 4 : ct === 2 ? 3 : ct === 0 ? 1 : ct === 4 ? 2 : 0;
  if (!ch) return null;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * ch, out = Buffer.alloc(stride * height), prev = Buffer.alloc(stride); let q = 0;
  for (let y = 0; y < height; y++) {
    const f = raw[q++];
    for (let x = 0; x < stride; x++) {
      const v = raw[q++], a = x >= ch ? out[y * stride + x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0;
      let pr = 0;
      if (f === 1) pr = a; else if (f === 2) pr = b; else if (f === 3) pr = (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[y * stride + x] = (v + pr) & 255;
    }
    prev.set(out.subarray(y * stride, (y + 1) * stride));
  }
  return { width, height, channels: ch, pixels: out };
}
function icnsChunkMap(buf) {
  if (!buf || buf.length < 8 || buf.toString('ascii', 0, 4) !== 'icns' || buf.readUInt32BE(4) !== buf.length) return null;
  const map = {}; let p = 8;
  while (p + 8 <= buf.length) {
    const type = buf.toString('ascii', p, p + 4), len = buf.readUInt32BE(p + 4);
    if (len < 8 || p + len > buf.length) return null;
    map[type] = buf.subarray(p + 8, p + len); p += len;
  }
  return p === buf.length ? map : null;
}
function isBlackTemplate(t, n) {
  if (!t || t.width !== n || t.height !== n || t.channels !== 4) return false;
  let transparent = 0, solid = 0;
  for (let i = 0; i < t.pixels.length; i += 4) {
    if (t.pixels[i] || t.pixels[i + 1] || t.pixels[i + 2]) return false; // 模板图只看 alpha，RGB 必须全 0
    const a = t.pixels[i + 3]; if (!a) transparent++; if (a === 255) solid++;
  }
  const corners = [3, (n - 1) * 4 + 3, (n * (n - 1)) * 4 + 3, (n * n - 1) * 4 + 3];
  return transparent > 0 && solid > 0 && corners.every(i => t.pixels[i] === 0);
}

console.log('\nProjennial · 年轮品牌口径检查');

const ZH = '一瞬间写出来，一年年养下去。';
const EN = 'Built in a flash. Kept for years.';
const ZH_ALT = '一瞬间写出来，'; // 两行排版时第一行带全角逗号
const EN_ALT = 'Built in a flash. Kept for years.';

section('1. 品牌手册是最终依据');
ok('brand/projennial/BRAND-BOOK.md 存在', EXISTS('brand/projennial/BRAND-BOOK.md'));
const book = EXISTS('brand/projennial/BRAND-BOOK.md') ? READ('brand/projennial/BRAND-BOOK.md') : '';
ok('手册含中文主 Slogan', book.includes(ZH));
ok('手册含英文主 Slogan', book.includes(EN));
ok('手册含理念「根 · 轮 · 回」', /根\s*[·•、,]\s*轮\s*[·•、,]\s*回/.test(book));
ok('手册含定位「给 AI 时代写出来的项目」', book.includes('给 AI 时代写出来的项目'));
ok('手册明确 根/轮/回 对应 Root / Ring / Return', /###\s*根 · Root/.test(book) && /###\s*轮 · Ring/.test(book) && /###\s*回 · Return/.test(book));

section('2. README 品牌卷首与口径');
const readme = READ('README.md');
ok('README 一级标题为 Projennial · 年轮', /^# Projennial · 年轮\s*$/m.test(readme));
ok('README 含中文主 Slogan', readme.includes(ZH));
ok('README 含英文主 Slogan', readme.includes(EN));
ok('README 含一句话定位', readme.includes('是给 AI 时代写出来的项目，做长期照料的平台'));
ok('README 含 根 · 轮 · 回', /根\s*[·•、,]\s*轮\s*[·•、,]\s*回/.test(readme));
ok('README 含对外承诺「写出来只是开始。」', readme.includes('写出来只是开始。'));
ok('README 含词源 Project + Perennial', readme.includes('Project + Perennial'));
ok('README 明确产品边界：默认手动 / AI 只建议', readme.includes('默认') && readme.includes('手动') && readme.includes('AI'));
ok('README 明确社区接力是未来愿景', readme.includes('社区接力') && /愿景|尚未上线|未实现/.test(readme));
ok('README 说明从 ProjectMonitor 更名与旧数据自动迁移', readme.includes('ProjectMonitor') && readme.includes('更名') && readme.includes('迁移'));
ok('README 不再把旧名「多项目管理控制台」当产品标题', !/^# Projennial · 多项目管理控制台/m.test(readme));
ok('README 默认条件与主题数量已更新（7 套 / perennial）', readme.includes('7 套主题') && readme.includes('年轮'));
ok('README 不再出现过期英文草案（Built in a season / 一阵子写出来）', !readme.includes('Built in a season') && !readme.includes('一阵子写出来'));
const readmeEn = READ('README.en.md');
ok('英文 README 的主 Slogan 与品牌手册一致且无旧译变体', readmeEn.includes(EN) && !/Nurture|Written in a flash/i.test(readmeEn));

section('3. 界面文案与品牌元素（web/）');
const html = READ('web/index.html');
const app = READ('web/app.js');
const css = READ('web/theme.css');
const manifestText = READ('web/manifest.webmanifest');
const i18nEn = require(path.join(ROOT, 'web', 'i18n-en.js'));
let manifest = null; try { manifest = JSON.parse(manifestText); } catch (e) { }
ok('页面语言为中文', /<html lang="zh-CN"/.test(html));
ok('页面初始主题为 perennial', /<html[^>]*data-theme="perennial"/.test(html));
ok('页面标题含 Projennial · 年轮', /<title>Projennial · 年轮/.test(html));
ok('页面主题色为深松绿 #102E27', /<meta name="theme-color" content="#102E27">/.test(html));
ok('页面 favicon 使用品牌图标（非旧紫色内联 SVG）', html.includes('/favicon.ico') && html.includes('/icon.svg') && !html.includes('%237C5CFF'));
ok('页面 apple-touch-icon 使用新品牌资产', html.includes('/apple-touch-icon.png'));
ok('侧栏显示中文主字标「年轮」+ 宽字距 PROJENNIAL', /class="brand-name">年轮</.test(html) && /class="brand-en">PROJENNIAL</.test(html));
ok('侧栏保留年轮 p 图标（外环/中环/内环/种子/树干）', html.includes('stroke="#F4ECD8"') && html.includes('stroke="#A9C685"') && html.includes('stroke="#D9A953"') && html.includes('M128.5 122V398'));
ok('侧栏常驻对外承诺「写出来只是开始。」', html.includes('写出来只是开始。'));
ok('界面代码含主 Slogan 两行（第一行 + 赭金 em 第二行）', app.includes('一瞬间写出来，<br><em>一年年养下去。</em>'));
ok('界面代码含英文主 Slogan（含冠词 a）', app.includes(EN));
ok('英文 i18n 主 Slogan 两行逐字等于品牌手册', i18nEn.translate('一瞬间写出来，') === 'Built in a flash.' && i18nEn.translate('一年年养下去。') === 'Kept for years.');
ok('英文 i18n 不再出现 Nurture 变体', !Object.keys(i18nEn.EN).some(k => /Nurture/i.test(i18nEn.EN[k])));
ok('英文模式隐藏「关于年轮」重复的小号英文 Slogan', /html\[lang="en"\]\s+\.brand-about-en-slogan\s*\{\s*display:\s*none\s*;?\s*\}/.test(css));
ok('界面代码含四个行动词 记住/看清/照料/接力', ['记住', '看清', '照料', '接力'].every(w => app.includes(w)));
const navOrderLine = (app.match(/const DEFAULT_NAV_ORDER = \[[^\]]*\]/) || [''])[0];
ok('前端默认导航顺序同时保留灵感 / 规则 / 记忆三个上游分支视图', ['inspiration', 'rules', 'memory'].every(v => navOrderLine.includes("'" + v + "'")));
ok('前端默认导航顺序包含协作视图（peer）', navOrderLine.includes("'peer'"));
ok('前端默认导航顺序包含团队反馈视图（team）', navOrderLine.includes("'team'"));
ok('视图显隐清单保留全部栏目', /'rules', 'memory', 'peer', 'team', 'feedback', 'settings'\]\.forEach\(k => \{/.test(app));
ok('界面代码含品牌定位与词源', app.includes('做长期照料的平台') && app.includes('Project + Perennial'));
ok('设置页「关于年轮」含 根 Root / 轮 Ring / 回 Return', app.includes('根<small>Root</small>') && app.includes('轮<small>Ring</small>') && app.includes('回<small>Return</small>'));
ok('设置页含「AI 提出建议，由你保有决定权」与当前边界', app.includes('AI 提出建议，由你保有决定权') && app.includes('派发默认手动'));
ok('设置页明确「社区接力」是未来愿景', app.includes('「社区接力」是未来愿景，尚未上线'));
ok('界面不再出现旧名 ProjectMonitor', !/ProjectMonitor/.test(html) && !/ProjectMonitor/.test(app));
ok('界面不再出现「多项目管理控制台」', !/多项目管理控制台/.test(html) && !/多项目管理控制台/.test(app));
ok('界面无过期草案标语', !app.includes('一阵子写出来') && !app.includes('Built in a season'));
ok('CSS 定义默认「年轮」主题变量（深松绿/燕麦纸/赭金/苔绿）', /\[data-theme="perennial"\]\s*\{/.test(css) && css.includes('--bg-base: #102E27') && css.includes('--text-1: #F4ECD8') && css.includes('--accent: #D9A953') && css.includes('--accent-2: #A9C685'));
ok('CSS 品牌主视觉使用衬线字体与两行双色 Slogan 样式', css.includes('--brand-serif-cn') && css.includes('.brand-hero') && css.includes('.brand-slogan em'));
ok('CSS 对浅色/纸质主题提供可读的赭金替代色', css.includes('--brand-ochre-ink: #986A25'));
ok('CSS 尊重 prefers-reduced-motion', css.includes('prefers-reduced-motion'));
ok('默认主题选中态与主题清单不再写死为 6 套', app.includes("theme: 'perennial'") && app.includes("perennial: ['#D9A953', '#123C32']"));
ok('manifest 名称为 Projennial · 年轮', !!manifest && /^Projennial · 年轮/.test(manifest.name));
ok('manifest short_name 含 Projennial / 年轮', !!manifest && manifest.short_name.includes('Projennial') && manifest.short_name.includes('年轮'));
ok('manifest description 使用品牌定位', !!manifest && manifest.description.includes('长期照料') && manifest.description.includes(ZH));
ok('manifest theme_color / background_color 为 Evergreen', !!manifest && manifest.theme_color === '#102E27' && manifest.background_color === '#102E27');
ok('manifest 含 any 与 maskable 图标', !!manifest && manifest.icons.some(i => i.purpose === 'any') && manifest.icons.some(i => i.purpose === 'maskable'));
const zhPluginMeta = JSON.parse(READ('dsh-projennial/locale/zh.json')).meta;
ok('中文 DSH 插件描述使用统一品牌名 Projennial · 年轮', zhPluginMeta.title === 'Projennial · 年轮' && zhPluginMeta.description.includes('Projennial · 年轮'));
const zhNameFiles = ['README.md', 'README.en.md', 'package.json', 'web/app.js', 'web/index.html', 'web/manifest.webmanifest', 'dsh-projennial/README.md', 'dsh-projennial/README.en.md', 'dsh-projennial/locale/zh.json', 'dsh-projennial/package.json', 'docs/00-需求与总体方案.md', 'docs/01-界面设计方案.md'];
ok('中文品牌名统一为 Projennial · 年轮（无括号/纯空格旧写法）', zhNameFiles.every(f => !/Projennial（年轮）|Projennial \(年轮\)|Projennial 年轮/.test(READ(f))));

section('4. 品牌图标资产（矢量 + PWA + Electron）');
const svg = EXISTS('web/icon.svg') ? READ('web/icon.svg') : '';
ok('web/icon.svg 存在且为年轮 p 矢量', svg.includes('<svg') && svg.includes('#F4ECD8') && svg.includes('#A9C685') && svg.includes('#D9A953') && svg.includes('M128.5 122') && svg.includes('V398'));
for (const [file, size] of [['web/icon-192.png', 192], ['web/icon-512.png', 512], ['web/icon-maskable-512.png', 512], ['web/apple-touch-icon.png', 180]]) {
  const p = path.join(ROOT, file);
  const s = fs.existsSync(p) ? pngSize(p) : null;
  ok(file + ' 为 ' + size + '×' + size + ' PNG', !!s && s.w === size && s.h === size, s ? (s.w + 'x' + s.h) : '缺失或不是 PNG');
}
const ico = fs.existsSync(path.join(ROOT, 'web/favicon.ico')) ? fs.readFileSync(path.join(ROOT, 'web/favicon.ico')) : null;
ok('web/favicon.ico 存在且为 ICO 头（小尺寸加粗简化版）', !!ico && ico.length > 500 && ico.readUInt16LE(0) === 0 && ico.readUInt16LE(2) === 1);
ok('desktop/build/icon.ico 已由品牌图标重生成', EXISTS('desktop/build/icon.ico') && fs.statSync(path.join(ROOT, 'desktop/build/icon.ico')).size > 20000);
ok('desktop/build/tray.ico 存在（燕麦纸底托盘图标）', EXISTS('desktop/build/tray.ico'));
ok('图标生成脚本 tools/make-brand-icons.py 存在', EXISTS('tools/make-brand-icons.py'));
ok('图标脚本含品牌标准色（Evergreen / Ivory / Moss / Ochre）', (() => { const s = READ('tools/make-brand-icons.py'); return s.includes('18, 60, 50') && s.includes('244, 236, 216') && s.includes('169, 198, 133') && s.includes('217, 169, 83'); })());
const icns = EXISTS('desktop/build/icon.icns') ? fs.readFileSync(path.join(ROOT, 'desktop/build/icon.icns')) : null;
const icnsChunks = icnsChunkMap(icns);
ok('desktop/build/icon.icns 为 icns 容器，含 16–1024 全套切片', !!icnsChunks && ['ic04', 'ic05', 'ic07', 'ic08', 'ic09', 'ic10', 'ic11', 'ic12', 'ic13', 'ic14'].every(t => !!icnsChunks[t]));
const icns512 = icnsChunks && icnsChunks.ic09 ? pngDecode(icnsChunks.ic09) : null;
const web512 = pngDecode(fs.readFileSync(path.join(ROOT, 'web/icon-512.png')));
ok('icon.icns 的 512px 切片与 web/icon-512.png 像素一致（年轮 p，不是旧紫色）', !!icns512 && !!web512 && icns512.width === 512 && icns512.height === 512 && icns512.pixels.equals(web512.pixels));
const icns1024 = icnsChunks && icnsChunks.ic10 ? pngDecode(icnsChunks.ic10) : null;
ok('icon.icns 含 1024×1024 年轮 p PNG 切片', !!icns1024 && icns1024.width === 1024 && icns1024.height === 1024);
const tmpl16 = pngDecode(fs.readFileSync(path.join(ROOT, 'desktop/build/trayTemplate.png')));
const tmpl32 = pngDecode(fs.readFileSync(path.join(ROOT, 'desktop/build/trayTemplate@2x.png')));
ok('trayTemplate.png / @2x.png 为纯黑 + alpha 年轮模板（16×16 / 32×32，四角透明）', isBlackTemplate(tmpl16, 16) && isBlackTemplate(tmpl32, 32));
const macScript = READ('tools/make-mac-icons.py');
ok('make-mac-icons.py 复用 make-brand-icons.py 的年轮 p 几何', macScript.includes('make-brand-icons.py') && macScript.includes('brand.R_OUTER') && macScript.includes('brand.CX') && macScript.includes('brand.STEM_X'));
ok('make-mac-icons.py 已移除旧紫色三横线几何（#8B6DFF / BAR_WIDTH / BARS）', !macScript.includes('8B6DFF') && !macScript.includes('BAR_WIDTH') && !macScript.includes('BARS') && !macScript.includes('白色横线'));

section('5. 服务端、桌面壳、插件元数据');
const serverSrc = READ('server/server.js');
const apiSrc = READ('server/routes/api.js');
const cfg = JSON.parse(READ('config.default.json'));
const pkg = JSON.parse(READ('package.json'));
const mono = READ('desktop/main.js');
ok('server THEMES 首项为 perennial「年轮」', /const THEMES = \[\s*\{ id: 'perennial', name: '年轮'/.test(serverSrc));
ok('API 默认设置主题为 perennial', /const DEFAULT_SETTINGS = \{[\s\S]*?theme: 'perennial'/.test(apiSrc));
ok('config.default.json ui.theme 为 perennial', cfg.ui && cfg.ui.theme === 'perennial');
ok('服务启动日志使用 Projennial · 年轮', serverSrc.includes('Projennial · 年轮 v${VERSION} 已启动'));
ok('示例项目不再使用旧品牌名', apiSrc.includes('Projennial · 年轮控制台本体') && !apiSrc.includes('ProjectMonitor 控制台本体'));
ok('灵感归类提示词使用 Projennial · 年轮', READ('server/lib/inspiration.js').includes('Projennial · 年轮'));
ok('package.json name/productName 为 projennial / Projennial', pkg.name === 'projennial' && pkg.productName === 'Projennial');
ok('package.json description 使用品牌定位', String(pkg.description).includes('Projennial · 年轮') && String(pkg.description).includes('长期照料') && String(pkg.description).includes(ZH));
ok('打包 appId 为 com.haobot.projennial', pkg.build && pkg.build.appId === 'com.haobot.projennial');
ok('安装包 artifactName 改为 Projennial-Setup-${version}.${ext}', pkg.build.win.artifactName === 'Projennial-Setup-${version}.${ext}');
ok('快捷方式名为 Projennial · 年轮', pkg.build.nsis.shortcutName === 'Projennial · 年轮');
ok('桌面窗口标题 / 托盘提示含 Projennial · 年轮', mono.includes("title: 'Projennial · 年轮'") && mono.includes("tray.setToolTip('Projennial · 年轮')"));
ok('桌面壳包含旧版 ProjectMonitor 数据目录迁移逻辑', mono.includes("LEGACY_USERDATA_NAME = 'ProjectMonitor'") && mono.includes('migrateLegacyUserData') && mono.includes("path.join(appData, LEGACY_USERDATA_NAME)"));
ok('桌面壳同时接受 PROJENNIAL_DISABLE_GPU 与旧 PM_DISABLE_GPU', mono.includes('PROJENNIAL_DISABLE_GPU') && mono.includes('PM_DISABLE_GPU'));
const pluginDir = 'dsh-projennial';
const pluginPkg = JSON.parse(READ(pluginDir + '/package.json'));
const pluginIndex = READ(pluginDir + '/index.js');
const pluginClient = READ(pluginDir + '/lib/client.js');
ok('旧包目录 dsh-plugin-projennial 已移除', !EXISTS('dsh-plugin-projennial'));
ok('DSH 插件目录已更名为 dsh-projennial', EXISTS(pluginDir) && !EXISTS('dsh-plugin-projectmonitor'));
ok('插件 package name 为 dsh-projennial', pluginPkg.name === 'dsh-projennial');
ok('插件 description 使用 Projennial · 年轮定位', String(pluginPkg.description).includes('Projennial · 年轮') && String(pluginPkg.description).includes('项目的长期照料者'));
ok('cordis.patch.yml loader id 为 projennial', READ(pluginDir + '/cordis.patch.yml').includes('- id: projennial'));
ok('index.js 导出 name / vendor 为 dsh-projennial', pluginIndex.includes("export const name = 'dsh-projennial'") && pluginIndex.includes("vendor: 'dsh-projennial'"));
ok('插件走桌面实例客户端（instance.json 发现 / 回环健康探测）', pluginIndex.includes('instance.json') && pluginIndex.includes('desktop-client') && pluginIndex.includes('PM_INSTANCE_FILE'));
ok('插件不再加载内嵌 server / 旧数据目录迁移已移除', !pluginIndex.includes('pm/server/server.js') && !pluginIndex.includes('migrateLegacyDataDir'));
ok('插件保留 DSH 模型桥与 instanceFile 配置', pluginIndex.includes('createInspirationAi') && pluginIndex.includes('instanceFile') && pluginIndex.includes('ignoredLegacy'));
ok('插件外壳 / 兜底页标题与品牌字标更新', pluginIndex.includes('Projennial<span class="cn">年轮</span>') && pluginIndex.includes('<title>Projennial · 年轮') && pluginIndex.includes('等待 Projennial · 年轮 桌面版'));
ok('插件外壳配色为深松绿 / 燕麦纸 / 赭金', pluginIndex.includes('background:#0c241e') && pluginIndex.includes('#d9a953') && pluginIndex.includes('#f4ecd8'));
ok('客户端 bundle id 与包名一致', pluginClient.includes("id: 'dsh-projennial'"));
ok('侧栏入口使用年轮 p 图标与「Projennial · 年轮」标签', pluginClient.includes('BrandGlyph') && pluginClient.includes("'Projennial · 年轮'"));
ok('抽屉标题与 aria-label 使用 Projennial · 年轮', pluginClient.includes("'Projennial · 年轮'") && pluginClient.includes("'Projennial · 年轮 完整界面'"));
ok('客户端不再出现旧名 ProjectMonitor', !pluginClient.includes('ProjectMonitor') && !pluginIndex.includes('ProjectMonitor'));
ok('抽屉配色为 brand 深松绿 / 赭金（不再用旧紫 #7C5CFF）', pluginClient.includes('background:#0c241e') && pluginClient.includes('#d9a953') && !pluginClient.includes('rgba(124,92,255'));

section('6. docs 同步品牌口径');
const docs = ['docs/00-需求与总体方案.md', 'docs/01-界面设计方案.md', 'docs/02-数据字典.md', 'docs/03-模块开发计划.md', 'docs/04-测试报告.md', 'docs/05-经验与教训.md', 'dsh-projennial/README.md'];
const legacyLine = (line) => line.includes('ProjectMonitor') && !/原名|旧|更名|升级|兼容|迁移|legacy/i.test(line);
for (const f of docs) {
  const badLines = EXISTS(f) ? READ(f).split(/\r?\n/).filter(legacyLine) : ['缺失'];
  ok(f + ' 存在且旧名只出现在更名 / 升级 / 迁移说明里', badLines.length === 0, badLines.slice(0, 2).join(' | ').slice(0, 160));
}
const d00 = READ('docs/00-需求与总体方案.md');
const d01 = READ('docs/01-界面设计方案.md');
const d02 = READ('docs/02-数据字典.md');
ok('docs/00 含定位、中英文主 Slogan 与 根 · 轮 · 回', d00.includes(ZH) && d00.includes(EN) && /根\s*[·•、,]\s*轮\s*[·•、,]\s*回/.test(d00));
ok('docs/00 写明英文主 Slogan 必须保留冠词 a', /不得写成 \*?Built in flash/.test(d00) || d00.includes('保留冠词'));
ok('docs/01 含品牌视觉规范、默认主题 perennial 与主视觉规格', d01.includes('Projennial · 年轮品牌视觉规范') && d01.includes('`perennial`') && d01.includes('brand-hero') && d01.includes(ZH));
ok('docs/01 主题表第一行为年轮、共 7 套', /\| `perennial` \| \*\*年轮\*\*/.test(d01) && d01.includes('7 个色卡'));
ok('docs/02 settings.theme 默认值为 perennial', /\| theme \| `perennial` \|/.test(d02));
ok('docs/04 记录品牌升级验证章节', READ('docs/04-测试报告.md').includes('品牌升级'));

section('7. 英文 Slogan 精确性（产品全部交付物）');
const productFiles = ['README.md', 'web/app.js', 'web/index.html', 'web/manifest.webmanifest', 'docs/00-需求与总体方案.md', 'docs/01-界面设计方案.md', 'dsh-projennial/README.md'];
const wrongEN = /Built in flash[.!\s]/i;
const wrongZh = /一阵子写出来/;
// 文档里「不得写成 Built in flash.」这类反面示例不算错误用法
const bad = productFiles.filter(f => READ(f).split(/\r?\n/).some(l => !/不得写成|错误|禁止|反面/.test(l) && (wrongEN.test(l) || wrongZh.test(l))));
ok('所有产品文档 / 界面不含错误英文 / 旧草案中文 Slogan', bad.length === 0, bad.join(', '));
const hasENInUI = app.includes(EN) && readme.includes(EN) && d00.includes(EN) && d01.includes(EN);
ok('英文主 Slogan 在界面与主要文档中逐字一致', hasENInUI);
ok('中文主 Slogan 在界面与主要文档中逐字一致', app.includes(ZH_ALT) && readme.includes(ZH) && d00.includes(ZH) && d01.includes(ZH));

section('8. 内嵌副本已同步（dsh-projennial/pm/）');
function treeHash(dir) {
  const crypto = require('crypto');
  const out = {};
  (function walk(abs, rel) {
    for (const name of fs.readdirSync(abs).sort()) {
      const a = path.join(abs, name), r = path.join(rel, name);
      const st = fs.statSync(a);
      if (st.isDirectory()) walk(a, r);
      else out[r.replace(/\\/g, '/')] = crypto.createHash('sha256').update(fs.readFileSync(a)).digest('hex');
    }
  })(dir, '');
  return out;
}
for (const [src, dst] of [['server', 'dsh-projennial/pm/server'], ['web', 'dsh-projennial/pm/web']]) {
  const a = treeHash(path.join(ROOT, src)), b = treeHash(path.join(ROOT, dst));
  const diff = Object.keys(a).filter(k => a[k] !== b[k]);
  const extra = Object.keys(b).filter(k => !(k in a));
  ok('内嵌副本逐字节一致：' + src + ' → ' + dst, diff.length === 0 && extra.length === 0, diff.concat(extra).slice(0, 3).join(', '));
}
ok('内嵌 config.default.json 与源头一致', fs.readFileSync(path.join(ROOT, 'config.default.json'), 'utf8') === fs.readFileSync(path.join(ROOT, 'dsh-projennial/pm/config.default.json'), 'utf8'));
ok('内嵌副本含新品牌图标', EXISTS('dsh-projennial/pm/web/icon.svg') && EXISTS('dsh-projennial/pm/web/icon-512.png') && EXISTS('dsh-projennial/pm/web/favicon.ico'));

section('9. npm 插件的客户端前置说明');
const pluginReadmeZh = READ('dsh-projennial/README.md');
const pluginReadmeEn = READ('dsh-projennial/README.en.md');
ok('中文插件 README 明确插件不能单独工作、必须先下载并运行 Projennial 客户端', pluginReadmeZh.includes('不能单独工作') && pluginReadmeZh.includes('必须先下载并运行 Projennial 客户端'));
ok('中文插件 README 给出 Projennial 客户端下载页链接', pluginReadmeZh.includes('https://dl.davenger.cloud/projennial/'));
ok('英文插件 README 明确插件不能单独工作、必须先下载并运行 Projennial client', pluginReadmeEn.includes('cannot work on its own') && pluginReadmeEn.includes('You must download and run the Projennial client first'));
ok('英文插件 README 给出 Projennial client 下载页链接', pluginReadmeEn.includes('https://dl.davenger.cloud/projennial/'));
ok('插件 description 写明需先下载并运行 Projennial 桌面客户端', String(pluginPkg.description).includes('需先下载并运行 Projennial 桌面客户端'));

console.log('\n==============================================');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
if (fail) { console.log('\n失败明细：'); failures.forEach((f, i) => console.log('  ' + (i + 1) + '. ' + f)); }
console.log('==============================================\n');
process.exit(fail ? 1 : 0);
