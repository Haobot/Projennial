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
const memorysync = require('../server/lib/memorysync');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function section(t) { console.log('\n── ' + t + ' ──'); }
function sha1(s) { return crypto.createHash('sha1').update(String(s)).digest('hex'); }
function findSectionIn(mod, text, title) { return mod.findSection(text, title); }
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

    section('12. 分发适配器（M12.3）');
    {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-mem-sync-'));
      const home = path.join(root, 'home');
      const projectDir = path.join(root, 'proj');
      const dataDir = path.join(root, 'data');
      fs.mkdirSync(home, { recursive: true });
      fs.mkdirSync(projectDir, { recursive: true });
      fs.mkdirSync(path.join(projectDir, '.git'), { recursive: true });
      fs.mkdirSync(path.join(home, '.dsh'), { recursive: true });
      fs.writeFileSync(path.join(home, '.dsh', 'AGENTS.md'), '# 手工头部\n\n## 用户自定义小节\n\n- 不要动我。\n');
      const store = new Store(dataDir, path.join(root, 'backups'));
      const ctx = { homeDir: home, dataDir: dataDir, projects: [{ id: 'p1', name: '项目一', folder_path: projectDir }] };
      try {
        const r1 = await memorylib.createItem(store, dataDir, {
          title: '提交前跑全量测试', kind: 'rule', scope: 'user',
          targets: ['dsh-global', 'shared-agents', 'codebuddy-rule'],
          body: '- 任何提交前先跑全量测试。', description: '测试纪律'
        });
        check('创建带 3 个分发目标的记忆', !r1.error && (r1.item.targets || []).length === 3, JSON.stringify(r1.error || ''));
        const r2 = await memorylib.createItem(store, dataDir, {
          title: '项目专属约定', kind: 'project', scope: 'project', project_id: 'p1',
          targets: ['project-agents', 'project-agents-skills'],
          body: '- 本项目用 npm run test。', description: '项目约定'
        });
        check('创建项目级记忆', !r2.error && r2.item.project_id === 'p1', JSON.stringify(r2.error || ''));
        const item1 = r1.item, item2 = r2.item;
        let itemsFull = await memorylib.listItemsFull(store, dataDir);

        let pv = memorysync.preview(itemsFull, ctx, { itemIds: [item1.id] });
        const byTarget = {};
        for (const x of pv.items) byTarget[x.target] = x;
        check('预览返回目标与动作', !!byTarget['dsh-global'] && !!byTarget['shared-agents'] && !!byTarget['codebuddy-rule']);
        check('预览动作：dsh 追加 / shared 新建 / codebuddy 新建',
          byTarget['dsh-global'].action === 'append' && byTarget['shared-agents'].action === 'create' && byTarget['codebuddy-rule'].action === 'create',
          JSON.stringify(pv.summary));
        check('预览带 before/after diff 与风险', typeof byTarget['dsh-global'].before === 'string' &&
          byTarget['dsh-global'].after.indexOf('## 提交前跑全量测试') >= 0 && byTarget['dsh-global'].risk.length > 0);

        const pv2 = memorysync.preview(itemsFull, ctx, { itemIds: [item1.id] });
        const expect = {};
        for (const x of pv2.items) expect[x.key] = x.beforeHash;
        const sr = await memorysync.sync(store, dataDir, ctx, itemsFull, { itemIds: [item1.id], confirm: true, expect: expect });
        check('确认写入 3 个目标', sr.written >= 3, JSON.stringify(sr.summary));
        const dshFile = path.join(home, '.dsh', 'AGENTS.md');
        const dshText = fs.readFileSync(dshFile, 'utf8');
        check('dsh 全局文件追加小节且保留手工内容', dshText.indexOf('# 手工头部') >= 0 && dshText.indexOf('不要动我') >= 0 && dshText.indexOf('## 提交前跑全量测试') >= 0);
        check('shared-agents 文件新建', fs.existsSync(path.join(home, '.agents', 'AGENTS.md')) &&
          fs.readFileSync(path.join(home, '.agents', 'AGENTS.md'), 'utf8').indexOf('提交前跑全量测试') >= 0);
        check('codebuddy 规则整文件写入（含 frontmatter）', fs.readFileSync(path.join(home, '.codebuddy', 'rules', item1.slug + '.md'), 'utf8').indexOf('alwaysApply: true') >= 0);
        check('targets 标记 in-sync', (await store.read('memory_targets')).filter((t) => t.item_id === item1.id && t.status === 'in-sync').length === 3);
        check('写前生成了备份', fs.existsSync(path.join(dataDir, 'memory-backups', 'sync')) &&
          fs.readdirSync(path.join(dataDir, 'memory-backups', 'sync')).length >= 1);

        const snapshot = fs.statSync(dshFile).mtimeMs;
        const pvIdem = memorysync.preview(itemsFull, ctx, { itemIds: [item1.id] });
        check('再次预览全部 in-sync', pvIdem.items.every((x) => x.action === 'in-sync'), JSON.stringify(pvIdem.summary));
        const srIdem = await memorysync.sync(store, dataDir, ctx, itemsFull, { itemIds: [item1.id], confirm: true });
        check('重复同步零写入（mtime 不变）', srIdem.written === 0 && fs.statSync(dshFile).mtimeMs === snapshot);

        fs.writeFileSync(dshFile, fs.readFileSync(dshFile, 'utf8').replace('先跑全量测试', '先跑单元测试'));
        const chk = await memorysync.check(store, itemsFull, ctx, { itemIds: [item1.id] });
        const dshCheck = chk.items.find((x) => x.itemId === item1.id && x.target === 'dsh-global');
        check('手工改动后检测为 drift', dshCheck && dshCheck.status === 'drift', JSON.stringify(dshCheck));
        const srFix = await memorysync.sync(store, dataDir, ctx, itemsFull, { itemIds: [item1.id], confirm: true });
        check('再次同步恢复内容', fs.readFileSync(dshFile, 'utf8').indexOf('先跑全量测试') >= 0 && srFix.written >= 1);

        const pvLock = memorysync.preview(itemsFull, ctx, { itemIds: [item1.id] });
        const dshLock = pvLock.items.find((x) => x.target === 'dsh-global');
        fs.writeFileSync(dshFile, fs.readFileSync(dshFile, 'utf8') + '\n- 外部改动。\n');
        const srLock = await memorysync.sync(store, dataDir, ctx, itemsFull, { itemIds: [item1.id], confirm: true, expect: { [dshLock.key]: dshLock.beforeHash } });
        const lockRow = srLock.items.find((x) => x.target === 'dsh-global');
        check('预览后文件被改动 -> 乐观锁拒绝写入', lockRow && lockRow.action === 'error' && /重新预览/.test(lockRow.error || ''), JSON.stringify(lockRow && lockRow.error));

        const pvProj = memorysync.preview(itemsFull, ctx, { itemIds: [item2.id] });
        const projRow = pvProj.items.find((x) => x.target === 'project-agents');
        check('项目级预览带 git 风险提示', projRow && projRow.risk.some((x) => /git/.test(x)) && projRow.git && projRow.git.isRepo);
        const srProj = await memorysync.sync(store, dataDir, ctx, itemsFull, { itemIds: [item2.id], confirm: true });
        check('写入项目 AGENTS.md 与项目技能', fs.existsSync(path.join(projectDir, 'AGENTS.md')) &&
          fs.existsSync(path.join(projectDir, '.agents', 'skills', item2.slug, 'SKILL.md')) && srProj.written === 2);

        const r3 = await memorylib.createItem(store, dataDir, { title: '无项目目标', kind: 'note', scope: 'user', targets: ['project-agents'], body: 'x' });
        itemsFull = await memorylib.listItemsFull(store, dataDir);
        const bad = memorysync.preview(itemsFull, ctx, { itemIds: [r3.item.id] });
        check('项目级目标未关联项目 -> skipped', bad.items.length === 1 && bad.items[0].action === 'skipped', JSON.stringify(bad.items.map((x) => x.action)));

        // 移除已分发内容（M12.4）
        itemsFull = await memorylib.listItemsFull(store, dataDir);
        let rm = await memorysync.remove(store, dataDir, ctx, itemsFull, { itemIds: [item1.id], targets: ['dsh-global'] });
        check('移除 dsh 小节后保留手工内容', rm.removed === 1 && !findSectionIn(memorysync, fs.readFileSync(dshFile, 'utf8'), item1.title) &&
          fs.readFileSync(dshFile, 'utf8').indexOf('不要动我') >= 0 && fs.readFileSync(dshFile, 'utf8').indexOf('# 手工头部') >= 0);
        check('移除后 targets 状态为 missing', (await store.read('memory_targets')).some((t) => t.item_id === item1.id && t.target === 'dsh-global' && t.status === 'missing'));
        rm = await memorysync.remove(store, dataDir, ctx, itemsFull, { itemIds: [item1.id], targets: ['codebuddy-rule'] });
        check('整文件目标移除后文件被删除', rm.removed === 1 && !fs.existsSync(path.join(home, '.codebuddy', 'rules', item1.slug + '.md')));
        rm = await memorysync.remove(store, dataDir, ctx, itemsFull, { itemIds: [item2.id], targets: ['project-agents-skills'] });
        check('技能目录目标移除后文件被删除', rm.removed === 1 && !fs.existsSync(path.join(projectDir, '.agents', 'skills', item2.slug, 'SKILL.md')));
        const bk = memorysync.listBackups(dataDir, 10);
        check('备份清单可列出同步备份', bk.items.length >= 1 && bk.items[0].files.length >= 1, JSON.stringify(bk.items.map((x) => x.dir)));

        // 外部改动保护：先重新分发 codebuddy，再手改文件，remove 应拒绝
        await memorysync.sync(store, dataDir, ctx, itemsFull, { itemIds: [item1.id], targets: ['codebuddy-rule'], confirm: true });
        const cbFile = path.join(home, '.codebuddy', 'rules', item1.slug + '.md');
        fs.writeFileSync(cbFile, fs.readFileSync(cbFile, 'utf8') + '\n- 外部追加。\n');
        rm = await memorysync.remove(store, dataDir, ctx, itemsFull, { itemIds: [item1.id], targets: ['codebuddy-rule'] });
        check('目标被外部改动时拒绝移除（无 force）', rm.items[0].result === 'error' && fs.existsSync(cbFile));
        rm = await memorysync.remove(store, dataDir, ctx, itemsFull, { itemIds: [item1.id], targets: ['codebuddy-rule'], force: true });
        check('force 可强制移除', rm.removed === 1 && !fs.existsSync(cbFile));

      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    }

    section('13. 建议决策持久化（M12.4）');
    {
      const dcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-mem-dec-'));
      const dStore = new Store(path.join(dcRoot, 'data'), path.join(dcRoot, 'backups'));
      try {
        await memorylib.decideSuggestion(dStore, 's_test_1', 'ignored', '保持私有', { type: 'promote-project', title: '提升测试', payload: { itemIds: ['a', 'b'] } });
        let dec = await memorylib.getSuggestionDecisions(dStore);
        check('忽略决策已持久化', dec.s_test_1 && dec.s_test_1.status === 'ignored' && /保持私有/.test(dec.s_test_1.note));
        await memorylib.decideSuggestion(dStore, 's_test_1', 'ignored', '再次忽略', {});
        dec = await memorylib.getSuggestionDecisions(dStore);
        check('重复忽略是 upsert 不新增行', Object.keys(dec).length === 1 && dec.s_test_1.note === '再次忽略');
        await memorylib.decideSuggestion(dStore, 's_test_1', 'accepted', '纳管 2 条', { type: 'promote-project', title: '提升测试' });
        dec = await memorylib.getSuggestionDecisions(dStore);
        check('决策可转为 accepted 并记录执行摘要', dec.s_test_1.status === 'accepted' && dec.s_test_1.decided_at);
        await memorylib.decideSuggestion(dStore, 's_test_1', 'new', '', {});
        dec = await memorylib.getSuggestionDecisions(dStore);
        check('恢复后状态回到 new（界面不再隐藏）', dec.s_test_1.status === 'new');
        const rows = await dStore.read('memory_suggestions');
        check('决策行含 type/title/payload 快照', rows.length === 1 && rows[0].payload.indexOf('itemIds') >= 0);
      } finally {
        fs.rmSync(dcRoot, { recursive: true, force: true });
      }
    }

    section('14. 体检趋势与规则库桥接（M12.5）');
    {
      const hRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-mem-h-'));
      const hData = path.join(hRoot, 'data');
      const hStore = new Store(hData, path.join(hRoot, 'backups'));
      try {
        const fakeSnap = {
          stats: { itemCount: 12, publicItemCount: 5, duplicateClusterCount: 2, orphanCount: 1, scannedFiles: 40 },
          health: { score: 72, label: '需关注' },
          suggestions: [{ type: 'unmanaged', payload: { itemIds: ['a', 'b', 'c'] } }]
        };
        await memorylib.recordHealthSnapshot(hStore, fakeSnap);
        let trend = await memorylib.getHealthTrend(hStore, 14);
        check('体检快照记录当日一行', trend.length === 1 && trend[0].score === 72 && trend[0].itemCount === 12);
        check('快照含未纳管数', trend[0].unmanagedCount === 3);
        await memorylib.recordHealthSnapshot(hStore, Object.assign({}, fakeSnap, { health: { score: 80, label: '健康' } }));
        trend = await memorylib.getHealthTrend(hStore, 14);
        check('同一天重复记录是 upsert 不新增行', trend.length === 1 && trend[0].score === 80);

        // 规则库 → 记忆库
        fs.mkdirSync(path.join(hData, 'rules'), { recursive: true });
        const ruleBody = '- 提交前必须跑全量测试，并保持远端同步。';
        fs.writeFileSync(path.join(hData, 'rules', 'commit-rule.md'), ruleBody);
        await hStore.append('rules', [{
          id: 'r1', slug: 'commit-rule', name: '提交纪律', description: '来自 M11',
          targets: 'codebuddy-rule', content_hash: 'x', enabled: '1',
          last_sync_at: '', created_at: '2026-10-19 10:00:00', updated_at: '2026-10-19 10:00:00'
        }]);
        let imp = await memorylib.importRules(hStore, hData);
        check('规则库导入记忆库', imp.created === 1 && imp.failed === 0, JSON.stringify(imp));
        let libItems = await memorylib.listItems(hStore);
        const imported = libItems.find((x) => x.origin_path === 'rule:commit-rule');
        check('导入条目带来源与类型', imported && imported.origin_tool === 'rulesync' &&
          imported.kind === 'rule' && imported.source_kind === 'imported');
        check('规则目标映射到记忆目标', (imported.targets || []).some((t) => t.target === 'codebuddy-rule'));
        imp = await memorylib.importRules(hStore, hData);
        check('重复导入自动跳过', imp.created === 0 && imp.skipped === 1);
        fs.writeFileSync(path.join(hData, 'rules', 'commit-rule.md'), ruleBody + '\n- 新增一条。');
        imp = await memorylib.importRules(hStore, hData);
        check('规则正文变化时更新条目', imp.updated === 1 && imp.created === 0);
        check('导入正文写入正文文件', (await memorylib.getItem(hStore, hData, imported.id)).body.indexOf('新增一条') >= 0);
      } finally {
        fs.rmSync(hRoot, { recursive: true, force: true });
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
