#!/usr/bin/env node
/**
 * i18n-unit.js —— 界面语言（中文 / English；默认跟随系统）单元测试
 *
 * 覆盖：
 *   1. resolveLang / detectSystemLang：auto 跟随系统语言；zh/en 明确指定；
 *      中文环境 → zh，英文及其他语言 → en，无语言信息 → zh（历史默认）。
 *   2. 英文词典：非空、覆盖关键界面文案；翻译保留首尾空白；未知中文原样返回；
 *      动态片段（数字 + 量词）能被最长片段替换翻译。
 *   3. 界面接线：index.html 在 app.js 之前加载 i18n-en.js；设置默认值
 *      ui_lang='auto'；设置页有 #set_ui_lang 选择器；切换后走 /api/settings。
 *
 * 无需浏览器、无需启动服务：node tests/i18n-unit.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const I18N = require(path.join(ROOT, 'web', 'i18n-en.js'));

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name); console.log('  ✗ ' + name + (extra ? '  ' + extra : '')); }
}
function eq(name, got, want) { ok(name, got === want, 'got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)); }
function section(t) { console.log('\n── ' + t + ' ──'); }

(async () => {
  section('1. 语言解析（默认跟随系统）');
  eq('auto + zh-CN → zh', I18N.resolveLang('auto', ['zh-CN']), 'zh');
  eq('auto + zh-Hans-CN → zh', I18N.resolveLang('auto', ['zh-Hans-CN']), 'zh');
  eq('auto + zh_TW → zh', I18N.resolveLang('auto', ['zh_TW']), 'zh');
  eq('auto + en-US → en', I18N.resolveLang('auto', ['en-US']), 'en');
  eq('auto + en-GB → en', I18N.resolveLang('auto', ['en-GB']), 'en');
  eq('auto + 其他语言（fr-FR）→ en', I18N.resolveLang('auto', ['fr-FR']), 'en');
  eq('auto + 按偏好顺序取首个受支持语言', I18N.resolveLang('auto', ['ja-JP', 'zh-CN']), 'zh');
  eq('auto + 空列表 → zh（无语言信息时的历史默认）', I18N.resolveLang('auto', []), 'zh');
  eq('缺省值（undefined）等同 auto', I18N.resolveLang(undefined, ['en-US']), 'en');
  eq('明确 zh 覆盖英文系统', I18N.resolveLang('zh', ['en-US']), 'zh');
  eq('明确 en 覆盖中文系统', I18N.resolveLang('en', ['zh-CN']), 'en');
  eq('未知设置值 → 按 auto 处理', I18N.resolveLang('klingon', ['en-US']), 'en');

  section('2. 英文词典与翻译');
  const EN = I18N.EN;
  const keys = Object.keys(EN);
  ok('词典规模合理（>1000 条）', keys.length > 1000, 'count=' + keys.length);
  ok('每条译文非空字符串', keys.every((k) => typeof EN[k] === 'string' && EN[k].trim().length > 0));
  ok('所有 key 含中文', keys.every((k) => /[\u4e00-\u9fff]/.test(k)));
  eq('translate 精确匹配：总览', I18N.translate('总览'), 'Overview');
  eq('translate 精确匹配：设置', I18N.translate('设置'), 'Settings');
  eq('translate 保留首尾空白', I18N.translate(' 总览 '), ' Overview ');
  eq('translate 纯英文原样返回', I18N.translate('Overview'), 'Overview');
  eq('translate 未知中文原样返回', I18N.translate('完全未知的中文文本'), '完全未知的中文文本');
  ok('translate 动态片段（数字 + 量词）', I18N.translate('扫描 3 个项目').indexOf('Scan') >= 0 && I18N.translate('扫描 3 个项目').indexOf('projects') >= 0, I18N.translate('扫描 3 个项目'));
  ok('translate 动态时间片段', /ago/.test(I18N.translate('5 分钟前')), I18N.translate('5 分钟前'));
  eq('translate 幂等（英文再翻不变）', I18N.translate(I18N.translate('设置')), I18N.translate('设置'));
  eq('主 Slogan 第一行英文译文 = 品牌手册', I18N.translate('一瞬间写出来，'), 'Built in a flash.');
  eq('主 Slogan 第二行英文译文 = 品牌手册', I18N.translate('一年年养下去。'), 'Kept for years.');
  ok('主 Slogan 英文词典不含 Nurture 旧译变体', !Object.keys(EN).some(k => /Nurture/i.test(EN[k])));
  ok('新增界面语言文案已翻译', I18N.translate('界面语言') !== '界面语言' && I18N.translate('跟随系统（自动）') !== '跟随系统（自动）');
  ok('「跟随系统」主题文案已翻译', I18N.translate('跟随系统') === 'Follow system' && I18N.translate('浅色 → 极简浅色 · 深色 → 年轮') === 'Light → Minimal Light · Dark → Projennial');
  ok('项目选择框排序文案已翻译', I18N.translate('按最近编辑') === 'By recently edited' && I18N.translate('按最热门') === 'By most active' && I18N.translate('按名称升序') === 'Name ascending' && I18N.translate('按名称降序') === 'Name descending' && I18N.translate('项目排序方式') === 'Project sort order');
  ok('项目收藏文案已翻译', I18N.translate('收藏项目') === 'Favorite projects' && I18N.translate('收藏') === 'Favorite' && I18N.translate('取消收藏') === 'Remove favorite' && I18N.translate('已收藏：') === 'Favorited: ' && I18N.translate('已取消收藏：') === 'Removed from favorites: ' && I18N.translate('收藏操作失败：') === 'Favorite operation failed: ');
  ok('「跟随系统」切换提示已翻译（无中文残留）', I18N.translate('已随系统切换到「年轮」主题') === 'Switched to the “Projennial” theme following the system' && I18N.translate('已切换到「跟随系统」主题') === 'Switched to “Follow system” theme');
  ok('左下角版本号与更新提示文案已翻译', I18N.translate('版本') === 'Version' && I18N.translate('当前版本') === 'Current version' && I18N.translate('发现新版本可更新') === 'Update available');
  ok('任务手动归档 / 查看归档文案已翻译', I18N.translate('归档任务') === 'Archive task' && I18N.translate('查看归档') === 'View archive' && I18N.translate('已归档任务') === 'Archived tasks' && I18N.translate('恢复到待办') === 'Restore to to-do');
  ok('灵感归档区多选 / 批量标记文案已翻译', I18N.translate('选择此任务') === 'Select this task' && I18N.translate('取消选择') === 'Clear selection' && I18N.translate('批量操作') === 'Batch actions' && I18N.translate('已选 2 / 5') === 'Selected 2 / 5' && I18N.translate('已标记完成 2 项') === 'Marked complete 2 items');
  ok('「中文」不再被片段误译为 Medium文', I18N.translate('中文') !== 'Medium文', JSON.stringify(I18N.translate('中文')));
  // 允许少量译文仍含中文（文档路径 / 占位符 / 品牌名），但不能大面积漏翻。
  const cjkVals = keys.filter((k) => /[\u4e00-\u9fff]/.test(EN[k]));
  ok('译文里残留中文的条目很少（<20）', cjkVals.length < 20, 'count=' + cjkVals.length + ' :: ' + cjkVals.slice(0, 5).join(' | '));

  section('3. 页面接线');
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  ok('index.html 在 app.js 之前加载 i18n-en.js', html.indexOf('i18n-en.js') >= 0 && html.indexOf('i18n-en.js') < html.indexOf('app.js'));
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'theme.css'), 'utf8');
  ok('英文模式隐藏「关于年轮」重复的小号英文 Slogan', /html\[lang="en"\]\s+\.brand-about-en-slogan\s*\{\s*display:\s*none\s*;?\s*\}/.test(css));
  ok('英文品牌 lockup 防重复（applyEnglishBrandLockup / data-i18n-skip）', app.indexOf('applyEnglishBrandLockup') >= 0 && app.indexOf('data-i18n-skip') >= 0);
  ok('app.js 读取 settings.ui_lang 并调用 PM_I18N', app.indexOf('ui_lang') >= 0 && app.indexOf('PM_I18N') >= 0);
  ok('设置页有界面语言选择器 #set_ui_lang', app.indexOf('id="set_ui_lang"') >= 0);
  ok('切换语言走 /api/settings 保存', app.indexOf("if (id === 'set_ui_lang')") >= 0 && app.indexOf("ui_lang: v") >= 0);
  const api = fs.readFileSync(path.join(ROOT, 'server', 'routes', 'api.js'), 'utf8');
  ok('服务端默认设置含 ui_lang 且为 auto', /ui_lang:\s*'auto'/.test(api));
  const sync = fs.existsSync(path.join(ROOT, 'dsh-projennial', 'pm', 'web', 'i18n-en.js'));
  ok('DSH 插件副本已同步 i18n-en.js', sync);

  section('4. DSH 抽屉顶栏与 README 双语链接');
  const clientSrc = fs.readFileSync(path.join(ROOT, 'dsh-projennial', 'lib', 'client.js'), 'utf8');
  ok('DSH 抽屉顶栏有 systemWantsEn / L() 本地化骨架', clientSrc.indexOf('function systemWantsEn') >= 0 && clientSrc.indexOf('function L(zh, en)') >= 0);
  ok('抽屉监听内嵌应用的 pm:ui-lang 语言消息', clientSrc.indexOf("data.type === 'pm:ui-lang'") >= 0 && clientSrc.indexOf("lang: systemWantsEn() ? 'en' : 'zh'") >= 0);
  ok('内嵌应用把生效语言 postMessage 给外层抽屉', app.indexOf("type: 'pm:ui-lang'") >= 0);
  const zhReadme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const enReadmePath = path.join(ROOT, 'README.en.md');
  ok('README.en.md（英文版）存在', fs.existsSync(enReadmePath));
  const enReadme = fs.existsSync(enReadmePath) ? fs.readFileSync(enReadmePath, 'utf8') : '';
  ok('中文 README 链接英文版', zhReadme.indexOf('[English](README.en.md)') >= 0);
  ok('英文 README 链接中文版', enReadme.indexOf('[简体中文](README.md)') >= 0);
  ok('英文 README 保留 10 个二级章节', (enReadme.match(/^## /gm) || []).length === 10, String((enReadme.match(/^## /gm) || []).length));
  const pz = fs.readFileSync(path.join(ROOT, 'dsh-projennial', 'README.md'), 'utf8');
  const pePath = path.join(ROOT, 'dsh-projennial', 'README.en.md');
  const pe = fs.existsSync(pePath) ? fs.readFileSync(pePath, 'utf8') : '';
  ok('插件 README 中英文互相链接', pz.indexOf('[English](README.en.md)') >= 0 && pe.indexOf('[简体中文](README.md)') >= 0);

  console.log('\n==============================================');
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  console.log('==============================================');
  if (fail) { console.log(failures.join('\n')); process.exit(1); }
})();
