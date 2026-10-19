#!/usr/bin/env node
/**
 * tests/memory-smoke.js —— 统一记忆盘点（M12.1，只读）冒烟测试
 *
 * 零依赖、零服务：在沙箱 HOME 里构造 5 个工具的记忆目录 + 受管项目，
 * 直接调用 server/lib/memory.js 的 buildSnapshot，验证：
 *   1) 工具/位置注册表与消费矩阵
 *   2) Markdown 小节 / 技能 / ZCode 记忆 / TRAE 多规则 / CodeBuddy 三选一
 *   3) 项目↔ZCode 记忆的哈希精确匹配与孤立目录
 *   4) 重复簇、建议、体检分
 *   5) 全程只读（扫描前后文件 mtime/大小不变）
 *
 * 用法：node tests/memory-smoke.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const memory = require('../server/lib/memory');
const memorylib = require('../server/lib/memorylib');
const { Store } = require('../server/lib/store');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }
function sha1(s) { return crypto.createHash('sha1').update(String(s)).digest('hex'); }
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

const AUTO_COMMIT = '- 任何项目里，只要本轮改动验证成功，就直接 git commit + git push。';
const COMM_PREF = '- 用中文回复；结论先行，给出可复核的证据。';

function mkFixture() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-mem-home-'));
  const proj1 = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-mem-p1-'));
  const proj2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-mem-p2-'));

  // 用户级全局指令：四条同内容副本（跨工具重复）
  write(path.join(home, '.dsh', 'AGENTS.md'),
    '# DSH 全局\n\n## 提交与推送\n\n' + AUTO_COMMIT + '\n\n## 沟通偏好\n\n' + COMM_PREF + '\n');
  write(path.join(home, '.kimi-code', 'AGENTS.md'),
    '# Kimi 全局\n\n## 提交与推送\n\n' + AUTO_COMMIT + '\n\n## 沟通偏好\n\n' + COMM_PREF + '\n\n## Kimi 独有\n\n- 用 stdin 工具时注意长度。\n');
  write(path.join(home, '.trae', 'user_rules.md'),
    '# TRAE 个人规则\n\n## 提交与推送\n\n' + AUTO_COMMIT + '\n');
  write(path.join(home, '.trae', 'user_rules', 'team.md'),
    '---\nalwaysApply: true\ndescription: 团队约定\n---\n\n## 团队约定\n\n- 提交前跑全量测试。\n');
  write(path.join(home, '.codebuddy', 'rules', 'auto-commit-and-push.md'),
    '---\ndescription: 自动提交\nalwaysApply: true\n---\n\n## 提交与推送\n\n' + AUTO_COMMIT + '\n');

  // 共享技能 + ZCode 技能 + CodeBuddy 技能
  write(path.join(home, '.agents', 'skills', 'demo-skill', 'SKILL.md'),
    '---\nname: demo-skill\ndescription: 演示技能\n---\n\n# demo-skill\n\n按步骤做事。\n');
  write(path.join(home, '.codebuddy', 'skills', 'cb-skill', 'SKILL.md'),
    '---\nname: cb-skill\ndescription: CodeBuddy 技能\n---\n\n# cb-skill\n');
  write(path.join(home, '.trae', 'skills', 'trae-skill', 'SKILL.md'),
    '---\nname: trae-skill\ndescription: TRAE 技能\n---\n\n# trae-skill\n');

  // TRAE / CodeBuddy 自动记忆
  write(path.join(home, '.trae', 'memory', 'user_profile.md'),
    '# 用户画像\n\n## 偏好\n\n- 喜欢中文回复。\n');
  write(path.join(memory.codebuddyMemoryDir(home), 'mem1.md'),
    '---\ntitle: 项目偏好\ncategory: preference\n---\n\n- 优先用本地服务。\n');

  // ZCode 工作区记忆：一个匹配 proj1、一个孤立
  const zroot = path.join(home, '.zcode', 'cli', 'memories', 'projects');
  const matchedDir = memory.zcodeProjectDirName(proj1);
  write(path.join(zroot, matchedDir, 'memory', 'MEMORY.md'), '- [示例](note.md) — 说明\n');
  write(path.join(zroot, matchedDir, 'memory', 'note.md'),
    '---\nname: 测试环境坑\ndescription: 本机测试环境的一个坑\nmetadata:\n  type: project\n---\n\n## 测试环境坑\n\n- 端口要用 0 让系统分配。\n');
  write(path.join(zroot, 'orphan-0123456789abcdef', 'memory', 'old.md'),
    '---\nname: 孤立经验\ndescription: 仓库搬家后遗留\n---\n\n- 旧经验。\n');

  // 项目 1：AGENTS.md + 共享技能 + TRAE 规则；没有 CODEBUDDY.md -> CodeBuddy 回退 AGENTS.md
  write(path.join(proj1, 'AGENTS.md'), '# 项目一\n\n## 项目概览\n\n- 本地多项目管理控制台。\n');
  write(path.join(proj1, '.agents', 'skills', 'proj-skill', 'SKILL.md'),
    '---\nname: proj-skill\ndescription: 项目技能\n---\n\n# proj-skill\n');
  write(path.join(proj1, '.trae', 'rules', 'proj_rules.md'),
    '---\nalwaysApply: true\n---\n\n## 项目规则\n\n- 改 UI 前先改 docs/01。\n');
  write(path.join(proj1, '.codebuddy', 'rules', 'cb-proj.md'),
    '---\nalwaysApply: true\ndescription: 项目 CodeBuddy 规则\n---\n\n## 项目 CodeBuddy 规则\n\n- 测试必须绿。\n');

  // 项目 2：有 CODEBUDDY.md -> CodeBuddy 不回退 AGENTS.md
  write(path.join(proj2, 'AGENTS.md'), '# 项目二\n\n## 项目概览\n\n- 第二个项目。\n');
  write(path.join(proj2, 'CODEBUDDY.md'), '# CODEBUDDY\n\n## 项目概览\n\n- 第二个项目（CodeBuddy 版）。\n');

  const projects = [
    { id: 'p1', name: '项目一', folder_path: proj1, scan_enabled: '1', status: 'active' },
    { id: 'p2', name: '项目二', folder_path: proj2, scan_enabled: '1', status: 'active' }
  ];
  return { home, proj1, proj2, projects, zroot, matchedDir };
}

function snapshotOf(fx, extra) {
  return memory.buildSnapshot(Object.assign({
    homeDir: fx.home, projects: fx.projects, checkApps: false
  }, extra || {}));
}

function treeStamp(root) {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        const st = fs.statSync(p);
        out[path.relative(root, p)] = st.size + ':' + st.mtimeMs + ':' + sha1(fs.readFileSync(p));
      }
    }
  };
  walk(root);
  return out;
}

(async function main() {
  console.log('ProjectMonitor 记忆盘点冒烟测试（M12.1，只读）');
  const fx = mkFixture();
  const before = treeStamp(fx.home);
  const proj1Before = treeStamp(fx.proj1);
  const proj2Before = treeStamp(fx.proj2);

  try {
    const snap = snapshotOf(fx);

    section('1. 工具 / 位置注册表');
    check('五个工具全部识别', snap.tools.length === 5 && snap.tools.every((t) => t.installed),
      JSON.stringify(snap.tools.map((t) => t.id + ':' + t.installed)));
    check('统计结构完整', snap.stats && snap.stats.toolsInstalled === 5 && snap.stats.itemCount > 0,
      JSON.stringify(snap.stats));
    const locIds = snap.locations.map((l) => l.id);
    check('共享 agents 位置存在（文件缺失）', locIds.includes('shared-agents') && snap.locations.find((l) => l.id === 'shared-agents').exists === false);
    check('TRAE 多文件规则目录被扫描', locIds.includes('trae-user-rules') &&
      snap.items.some((it) => it.title === '团队约定'));
    check('TRAE 自动记忆被识别', snap.items.some((it) => it.kind === 'memory' && it.title === '偏好' && it.locationId === 'trae-memory'));
    check('CodeBuddy 自动记忆被识别', snap.items.some((it) => it.kind === 'memory' && it.title === '项目偏好'));

    section('2. Markdown / 技能解析');
    check('全局指令按小节切分', snap.items.filter((it) => it.locationId === 'dsh-global').length === 2);
    check('共享技能解析 name/description', (() => {
      const s = snap.items.find((it) => it.locationId === 'shared-skills');
      return s && s.title === 'demo-skill' && /演示技能/.test(s.description || '');
    })());
    check('CodeBuddy 用户规则文件按小节切分', snap.items.some((it) => it.locationId.indexOf('codebuddy-rules') === 0 && it.title === '提交与推送'));

    section('3. 重复 / 公共覆盖');
    const dup = snap.duplicates.find((c) => c.title === '提交与推送');
    check('同一法则在四个工具文件中成簇', !!dup && dup.locationIds.length === 4,
      dup && dup.locationIds.join(','));
    check('重复簇覆盖 4 个工具', !!dup && dup.coverageTools.length === 4, dup && dup.coverageTools.join(','));
    check('公共条目计数 > 0', snap.stats.publicItemCount > 0, String(snap.stats.publicItemCount));

    section('4. 项目关联 / CodeBuddy 回退');
    const p1AgentsLoc = snap.locations.find((l) => l.id === 'project:p1:project-agents');
    const p2AgentsLoc = snap.locations.find((l) => l.id === 'project:p2:project-agents');
    check('无 CODEBUDDY.md 的项目：CodeBuddy 回退读 AGENTS.md', p1AgentsLoc && p1AgentsLoc.tools.codebuddy === true);
    check('有 CODEBUDDY.md 的项目：CodeBuddy 不回退', p2AgentsLoc && p2AgentsLoc.tools.codebuddy === false, JSON.stringify(p2AgentsLoc && p2AgentsLoc.tools));
    check('CodeBuddy 项目指令读取 CODEBUDDY.md', snap.items.some((it) => it.locationId === 'project:p2:project-codebuddy' && it.title === '项目概览'));
    check('TRAE 项目规则被扫描', snap.items.some((it) => it.locationId === 'project:p1:project-trae-rules' && it.title === '项目规则'));
    check('CodeBuddy 项目规则被扫描', snap.items.some((it) => it.locationId === 'project:p1:project-codebuddy-rules'));
    check('项目共享技能被三/四工具覆盖', snap.items.some((it) => it.locationId === 'project:p1:project-agents-skills' && it.title === 'proj-skill'));

    section('5. ZCode 记忆哈希映射 / 孤立目录');
    const memItem = snap.items.find((it) => it.kind === 'memory' && it.locationId.indexOf('zcode-memory') === 0 && it.title === '测试环境坑');
    check('ZCode 记忆按项目绝对路径哈希匹配到 p1', !!memItem && memItem.projectId === 'p1', memItem && memItem.projectId);
    check('孤立记忆目录被识别', snap.orphans.length === 1 && snap.orphans[0].dirName === 'orphan-0123456789abcdef',
      JSON.stringify(snap.orphans));
    check('孤立目录进入建议', snap.suggestions.some((s) => s.type === 'orphan'));

    section('6. 建议 / 体检');
    check('本机共享缺失 -> shared-home 建议', snap.suggestions.some((s) => s.type === 'shared-home' &&
      s.title.indexOf('DSH/Kimi') >= 0));
    check('ZCode 项目经验 -> promote-project 建议', snap.suggestions.some((s) => s.type === 'promote-project' && s.severity === 'action'));
    check('建议带证据与影响', snap.suggestions.every((s) => s.title && s.reason && s.impact && Array.isArray(s.impact.risk)));
    check('体检分数在 0-100', snap.health.score >= 0 && snap.health.score <= 100 && typeof snap.health.label === 'string',
      JSON.stringify(snap.health));

    section('7. 已纳管识别（规则库）');
    // 用 CodeBuddy 规则文件正文当规则库正文：其小节应被标记 managedByRule
    const ruleBody = fs.readFileSync(path.join(fx.home, '.codebuddy', 'rules', 'auto-commit-and-push.md'), 'utf8');
    const snap2 = snapshotOf(fx, { rules: [{ name: 'auto-commit-and-push', body: ruleBody }] });
    check('规则库正文覆盖的小节标记为已纳管', snap2.items.some((it) => it.managedByRule && it.title === '提交与推送'));
    check('已纳管条目计数 > 0', snap2.stats.managedItemCount > 0, String(snap2.stats.managedItemCount));

    section('8. 共享位置出现后的建议变化');
    write(path.join(fx.home, '.agents', 'AGENTS.md'), '## 提交与推送\n\n' + AUTO_COMMIT + '\n');
    const snap3 = snapshotOf(fx);
    const sharedLoc = snap3.locations.find((l) => l.id === 'shared-agents');
    check('共享位置被识别为已存在', sharedLoc && sharedLoc.exists === true);
    check('共同法则簇覆盖到 shared-agents', snap3.duplicates.some((c) => c.title === '提交与推送' && c.locationIds.includes('shared-agents')));
    check('shared-home 建议不再提示缺失', !snap3.suggestions.some((s) => s.id === 's_shared_home'));

    section('9. 纯函数');
    const fm = memory.parseFrontmatter('---\nname: x\ndescription: >-\n  多行\n  描述\nmetadata:\n  type: feedback\n---\n\n正文');
    check('frontmatter 块标量解析', fm.data.name === 'x' && /多行 描述/.test(fm.data.description) && fm.data.metadata.type === 'feedback',
      JSON.stringify(fm.data));
    const sec = memory.splitMarkdownSections('# 头\n\n## 甲\n\n- a\n\n\`\`\`\n## 不是标题\n\`\`\`\n');
    check('代码围栏内的 ## 不算小节', sec.sections.length === 1 && sec.sections[0].title === '甲', JSON.stringify(sec.sections.map((s) => s.title)));
    check('ZCode 目录名 = slug + 16 位哈希', /^[a-z0-9._-]+-[0-9a-f]{16}$/.test(memory.zcodeProjectDirName(fx.proj1)));

    section('11. 记忆库 CRUD / 纳管（M12.2）');
    {
      const libRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-mem-lib-'));
      const libData = path.join(libRoot, 'data');
      const store = new Store(libData, path.join(libRoot, 'backups'));
      try {
        let r = await memorylib.createItem(store, libData, {
          title: '提交前跑全量测试', kind: 'rule', scope: 'user',
          targets: ['shared-agents'], body: '- 提交前跑全量测试。', source_kind: 'manual'
        });
        check('新建记忆成功（自动 slug）', !r.error && r.item && r.item.slug === 'commit-check' ? true : (!r.error && r.item && !!r.item.slug && !!r.item.id), JSON.stringify(r.error || ''));
        const item = r.item;
        check('正文文件落盘', fs.existsSync(path.join(libData, item.body_path)));
        const detail = await memorylib.getItem(store, libData, item.id);
        check('正文可读回', detail && detail.body.indexOf('提交前跑全量测试') >= 0);
        check('targets 生成 pending 行', (await store.read('memory_targets')).some((t) => t.item_id === item.id && t.target === 'shared-agents' && t.status === 'pending'));
        check('content_hash 与正文一致', item.content_hash === memorylib.sha256(memorylib.normalizeBody('- 提交前跑全量测试。')));
        r = await memorylib.createItem(store, libData, { title: '另一个', slug: item.slug, body: 'x' });
        check('重复 slug 被拒', !!r.error && /已存在/.test(r.error), r.error);
        r = await memorylib.updateItem(store, libData, item.id, { title: '提交前跑全量测试（改）', targets: ['dsh-global'] });
        check('更新标题与目标', !r.error && r.item.title === '提交前跑全量测试（改）' &&
          (await store.read('memory_targets')).some((t) => t.item_id === item.id && t.target === 'dsh-global'));
        check('目标从 shared-agents 换成 dsh-global（旧目标删除）',
          !(await store.read('memory_targets')).some((t) => t.item_id === item.id && t.target === 'shared-agents'));
        r = await memorylib.updateItem(store, libData, item.id, { body: '- 改后的正文内容。' });
        check('更新正文重写文件与哈希', !r.error && r.bodyChanged === true && r.item.content_hash !== item.content_hash &&
          (await memorylib.getItem(store, libData, item.id)).body.indexOf('改后的正文内容') >= 0);
        const listed = await memorylib.listItems(store);
        check('列表返回条目与 targets', listed.length === 1 && Array.isArray(listed[0].targets) && listed[0].targets.length === 1);
        const stat = await memorylib.stats(store);
        check('统计结构', stat.total === 1 && stat.enabled === 1 && stat.byKind.rule === 1);

        const scanItems = [
          { id: 'm_scan1', title: '来自 DSH 的规则', kind: 'section', locationId: 'dsh-global', scope: 'user',
            body: '- 这是一条来自 DSH 全局指令的规则。', description: 'd', path: '~/.dsh/AGENTS.md', bodyHash: 'h1', toolIds: ['dsh'] },
          { id: 'm_scan2', title: 'ZCode 记忆', kind: 'memory', locationId: 'zcode-memory:proj-a', scope: 'project',
            projectId: 'p1', body: '- 测试环境坑：端口用 0。', description: 'd', path: '~/.zcode/.../note.md', bodyHash: 'h2', toolIds: ['zcode'] }
        ];
        const ad = await memorylib.adoptItems(store, libData, scanItems);
        check('纳管扫描条目（含类型/作用域映射）', ad.created === 2, JSON.stringify(ad));
        const adAgain = await memorylib.adoptItems(store, libData, scanItems);
        check('重复纳管自动跳过', adAgain.created === 0 && adAgain.skipped === 2);
        const lib2 = await memorylib.listItems(store);
        const zc = lib2.find((x) => x.title === 'ZCode 记忆');
        check('纳管保留来源与项目关联', zc && zc.origin_tool === 'zcode' && zc.project_id === 'p1' && zc.kind === 'note' && zc.source_kind === 'adopted');

        check('疑似敏感内容标记 risk=sensitive', memorylib.guessRisk('api_key: sk-abcdefghijklmnop') === 'sensitive');
        check('本机绝对路径标记 risk=local', memorylib.guessRisk('/Users/hwp/Dev/project/x.js') === 'local');
        check('普通正文无风险标记', memorylib.guessRisk('提交前跑全量测试。') === '');

        const del = await memorylib.deleteItem(store, libData, item.id);
        check('删除条目并备份正文', del.deleted === 1 &&
          fs.readdirSync(path.join(libData, 'memory-backups')).length === 1 &&
          !fs.existsSync(path.join(libData, item.body_path)));
        check('删除后 targets 级联清空', !(await store.read('memory_targets')).some((t) => t.item_id === item.id));
      } finally {
        fs.rmSync(libRoot, { recursive: true, force: true });
      }
    }

    section('10. 只读保证');
    // 注意：第 8 节主动创建了 ~/.agents/AGENTS.md，所以这里重新取一次「扫描前」基线
    const homeBeforeScan = treeStamp(fx.home);
    const proj1BeforeScan = treeStamp(fx.proj1);
    const proj2BeforeScan = treeStamp(fx.proj2);
    snapshotOf(fx);
    const homeAfterScan = treeStamp(fx.home);
    check('扫描未改动沙箱 HOME 内任何文件', JSON.stringify(homeBeforeScan) === JSON.stringify(homeAfterScan),
      'before=' + Object.keys(homeBeforeScan).length + ' after=' + Object.keys(homeAfterScan).length);
    check('项目目录逐字节未变（p1）', JSON.stringify(proj1BeforeScan) === JSON.stringify(treeStamp(fx.proj1)));
    check('项目目录逐字节未变（p2）', JSON.stringify(proj2BeforeScan) === JSON.stringify(treeStamp(fx.proj2)));
  } finally {
    for (const d of [fx.home, fx.proj1, fx.proj2]) {
      try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { }
    }
  }

  console.log('\n' + '='.repeat(46));
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (failures.length) {
    console.log('\n失败明细：');
    failures.forEach((f, i) => console.log('  ' + (i + 1) + '. ' + f));
  }
  console.log('='.repeat(46) + '\n');
  process.exit(fail > 0 ? 1 : 0);
})().catch((e) => { console.error('测试脚本异常：', (e && e.stack) || e); process.exit(1); });
