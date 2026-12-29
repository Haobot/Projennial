#!/usr/bin/env node
/**
 * pm-web-smoke.js —— 前端最小 DOM 仿真冒烟（零第三方依赖）
 *
 * 目的：在没有浏览器的环境里，至少验证 web/app.js 的
 *   1) 11 个视图都能渲染不抛错；
 *   2) P1 焦点保持（renderInto）；
 *   3) P3 抽屉关闭后的空引用守卫（派发途中按 ESC）；
 *   4) P2 refreshAll 过期响应丢弃（并发两个刷新，慢的旧响应不得覆盖新响应）。
 *
 * 仿真边界（刻意保持最小）：
 *   - 不解析 HTML：innerHTML 只用 /id="..."/ 抽出 id → 每次重绘给这些 id 造**全新**元素，
 *     旧元素同时脱离注册表 —— 这正是真实 DOM「整段 innerHTML 替换」对 getElementById 的效果，
 *     也是 P1/P3 两个缺陷的成因，必须仿出来。
 *   - 元素带 _attached：宿主被清空后，其子树不得再通过 getElementById 被找到
 *     （模拟 detached 节点），否则测不出 null 守卫。
 *   - querySelectorAll 一律 []：导航/分段按钮靠它绑定，本测试不点导航。
 */
const fs = require('fs');
const vm = require('vm');

const path = require('path');
const PROJ = path.resolve(__dirname, '..');
// PM_APP 可指向一份「还原了缺陷」的 app.js，用来做反向验证（断言必须变红）
const APP_PATH = process.env.PM_APP || (PROJ + '/web/app.js');
const APP_SRC = fs.readFileSync(APP_PATH, 'utf8');
const HTML_SRC = fs.readFileSync(PROJ + '/web/index.html', 'utf8');
const CSS_SRC = fs.readFileSync(PROJ + '/web/theme.css', 'utf8');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
/** 反解 esc() 产出的实体（顺序：&amp; 最后） */
const decodeAttr = (s) => String(s)
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// ---------------- 测试数据 ----------------
const P1 = { id: 'p1', name: '示例项目', folder_path: '/tmp/p1', priority: 'P0', status: 'active',
  health: 88, health_label: '健康', file_count: 10, code_lines: 100, dirty_count: 0,
  branch: 'main', last_commit_msg: 'init', rel_commit: '刚刚', rel_scan: '刚刚', is_git: 1,
  auto_summary: '一切正常', next_action: '继续', last_scan_at: '2026-10-12 00:00:00', recent_files: [] };
const P2 = Object.assign({}, P1, { id: 'p2', name: '第二个项目', priority: 'P2', health: 55 });
const T1 = { id: 't1', project_id: 'p1', title: '任务一号', type: 'requirement', priority: 'P1',
  status: 'todo', due: '', run_count: 0, goal: '目标', acceptance: '验收', dispatch_channel: '' };
const Q1 = { id: 'q1', project_id: 'p1', title: '功能一号', status: 'draft', priority: 'P1',
  sort_order: 1, description: '', depends_on: '', ai_summary: '', dev_prompt: '', complexity: 0,
  created_at: '2026-10-12 00:00:00' };
const WORK_TEAMS = [
  { id: 'team1', name: '核心研发', description: '控制台研发', role: 'owner', role_label: '负责人', project_count: 2, pending_count: 1 }
];
const WORK_TASK = Object.assign({}, T1, {
  title: '个人工作台任务', status: 'todo', priority: 'P0', due: '2026-12-27',
  overdue: 1, goal: '完成任务目标', acceptance: '验收通过',
  project_name: '示例项目', team_name: '核心研发', team_id: 'team1'
});
const MYWORK = {
  today: '2026-12-29',
  stats: { teamCount: 1, projectCount: 2, pendingTasks: 2, todoTasks: 1, doingTasks: 1, blockedTasks: 0, overdueTasks: 1, dueTodayTasks: 0, nextActionCount: 2 },
  teams: WORK_TEAMS,
  groups: [
    { id: 'team1', name: '核心研发', description: '控制台研发', role: 'owner', role_label: '负责人', is_ungrouped: false,
      project_count: 1, pending_count: 1, overdue_count: 1,
      projects: [Object.assign({}, P1, { team_id: 'team1', team_name: '核心研发', goal: '把个人工作台做好', next_action: '继续推进个人工作台',
        pending_tasks: [WORK_TASK], pending_count: 1, done_count: 2, overdue_count: 1 })] },
    { id: '', name: '未分组项目', description: '尚未归属到任何团队的项目', role: '', role_label: '', is_ungrouped: true,
      project_count: 1, pending_count: 1, overdue_count: 0,
      projects: [Object.assign({}, P2, { team_id: '', team_name: '', goal: '', next_action: '',
        pending_tasks: [Object.assign({}, T1, { id: 't2', title: '未分组待办', project_id: 'p2', status: 'doing', priority: 'P1', due: '2026-12-29', goal: '未分组目标', acceptance: '' })], pending_count: 1, done_count: 0, overdue_count: 0 })] }
  ],
  recommendations: [
    { key: 'task:t1', kind: 'task', id: 't1', title: '个人工作台任务', reason: '已逾期 2 天 · P0 高优先级', priority: 'P0', status: 'todo', due: '2026-12-27', overdue: 1, days_left: -2,
      project_id: 'p1', project_name: '示例项目', team_id: 'team1', team_name: '核心研发', goal: '完成任务目标', acceptance: '验收通过', next_action: '继续推进个人工作台', how: '完成任务目标' },
    { key: 'project:p1', kind: 'project', id: 'p1', title: '继续推进个人工作台', reason: '项目下一步行动 · P0 高优先级', priority: 'P0', status: 'active', due: '', overdue: 0, days_left: null,
      project_id: 'p1', project_name: '示例项目', team_id: 'team1', team_name: '核心研发', goal: '把个人工作台做好', acceptance: '', next_action: '继续推进个人工作台', how: '项目目标：把个人工作台做好' }
  ]
};

const SETTINGS = { theme: 'oled', density: 'normal', scan_enabled: '1', dispatch_channel: 'manual',
  night_enabled: '0', api_key: 'sk-1234567890abcdef', prompt_continue: '模板A' };

const MEMORY_LIB_ITEM = { id: 'lib1', kind: 'instruction', slug: 'commit-check', title: '提交前必须跑全量测试', description: '来自 DSH 全局', scope: 'user', project_id: '', tags: '', source_kind: 'adopted', origin_tool: 'dsh', origin_path: '~/.dsh/AGENTS.md', origin_hash: 'h1', body_path: 'memory/commit-check.md', content_hash: 'c1', status: 'active', enabled: '1', risk: '', targets: [{ target: 'shared-agents', status: 'pending', target_path: '', error: '' }], created_at: '2026-10-19 12:00:00', updated_at: '2026-10-19 12:00:00' };
const MEMORY = {
  scannedAt: '2026-10-19 12:00:00', durationMs: 42, homeDir: '/tmp/home', sandbox: true,
  tools: [
    { id: 'dsh', name: 'DSH', vendor: 'DeepSeek', installed: true, locations: 3, itemCount: 2, skills: 1, sessionCount: 3, workspaceCount: 1 },
    { id: 'kimi', name: 'Kimi Code', vendor: 'Moonshot', installed: true, locations: 3, itemCount: 2, skills: 1, sessionCount: 4, workspaceCount: 2 },
    { id: 'zcode', name: 'ZCode', vendor: 'Z.AI', installed: true, locations: 3, itemCount: 3, skills: 1, sessionCount: 0, workspaceCount: 0 },
    { id: 'trae', name: 'TRAE', vendor: '字节跳动', installed: true, locations: 2, itemCount: 1, skills: 0, sessionCount: 0, workspaceCount: 0 },
    { id: 'codebuddy', name: 'CodeBuddy', vendor: '腾讯', installed: true, locations: 2, itemCount: 1, skills: 0, sessionCount: 0, workspaceCount: 0 }
  ],
  locations: [
    { id: 'shared-agents', label: '共享 agents 指令', kind: 'instructions', scope: 'user', projectId: '', projectName: '',
      path: '~/.agents/AGENTS.md', exists: false, consumers: ['dsh', 'kimi'], itemCount: 0, sessionCount: 0, workspaceCount: 0,
      readOnly: false, writable: true, primary: false, format: 'markdown', note: 'DSH/Kimi 会读', builtin: false,
      tools: { dsh: true, kimi: true, zcode: false, trae: false, codebuddy: false } },
    { id: 'dsh-global', label: 'DSH 全局指令', kind: 'instructions', scope: 'user', projectId: '', projectName: '',
      path: '~/.dsh/AGENTS.md', exists: true, consumers: ['dsh'], itemCount: 2, sessionCount: 0, workspaceCount: 0,
      readOnly: false, writable: true, primary: true, format: 'markdown', note: '', builtin: false,
      tools: { dsh: true, kimi: false, zcode: false, trae: false, codebuddy: false } },
    { id: 'kimi-global', label: 'Kimi 全局指令', kind: 'instructions', scope: 'user', projectId: '', projectName: '',
      path: '~/.kimi-code/AGENTS.md', exists: true, consumers: ['kimi'], itemCount: 2, sessionCount: 0, workspaceCount: 0,
      readOnly: false, writable: true, primary: true, format: 'markdown', note: '', builtin: false,
      tools: { dsh: false, kimi: true, zcode: false, trae: false, codebuddy: false } },
    { id: 'zcode-memory', label: 'ZCode 工作区记忆', kind: 'memory', scope: 'project', projectId: '', projectName: '',
      path: '~/.zcode/cli/memories/projects', exists: true, consumers: ['zcode'], itemCount: 3, sessionCount: 0, workspaceCount: 0,
      readOnly: true, writable: false, primary: false, format: '', note: '私有', builtin: false,
      tools: { dsh: false, kimi: false, zcode: true, trae: false, codebuddy: false } },
    { id: 'dsh-sessions', label: 'DSH 会话', kind: 'sessions', scope: 'user', projectId: '', projectName: '',
      path: '~/.dsh/sessions', exists: true, consumers: ['dsh'], itemCount: 0, sessionCount: 3, workspaceCount: 1,
      readOnly: true, writable: false, primary: false, format: 'count', note: '', builtin: false,
      tools: { dsh: true, kimi: false, zcode: false, trae: false, codebuddy: false } }
  ],
  projects: [{ id: 'p1', name: '示例项目', folderPath: '/tmp/p1', displayPath: '~/p1', zcodeMemoryCount: 3,
    locations: [
      { id: 'project-agents', label: '项目 AGENTS.md', path: '~/p1/AGENTS.md', exists: true, itemCount: 2 },
      { id: 'project-claude', label: '项目 CLAUDE.md', path: '~/p1/CLAUDE.md', exists: false, itemCount: 0 }
    ] }],
  items: [
    { id: 'm1', locationId: 'dsh-global', locationLabel: 'DSH 全局指令', kind: 'section', scope: 'user', projectId: '', projectName: '',
      title: '提交与推送：测试成功即自动提交并推送', description: '自动提交规则', preview: 'preview', bytes: 100,
      mtime: '2026-10-19 12:00:00', path: '~/.dsh/AGENTS.md', readOnly: false, builtin: false, managedByRule: false,
      memoryType: '', toolIds: ['dsh'], coverageTools: ['dsh'], public: false, body: 'body' },
    { id: 'm2', locationId: 'shared-skills', locationLabel: '共享技能', kind: 'skill', scope: 'user', projectId: '', projectName: '',
      title: 'reverse-engineer-anything', description: '逆向技能', preview: 'preview', bytes: 200,
      mtime: '2026-10-19 12:00:00', path: '~/.agents/skills/reverse-engineer-anything/SKILL.md', readOnly: false, builtin: false,
      managedByRule: true, memoryType: '', toolIds: ['dsh', 'kimi', 'zcode'], coverageTools: ['dsh', 'kimi', 'zcode'], public: true, body: 'body' }
  ],
  duplicates: [], orphans: [],
  suggestions: [{ id: 's1', type: 'shared-home', severity: 'warn',
    title: '建议把 1 条 DSH/Kimi 共同法则收敛到本机共享位置', reason: '~/.agents/AGENTS.md 不存在。',
    evidence: [{ title: '提交与推送', path: '~/.dsh/AGENTS.md' }],
    impact: { write: '~/.agents/AGENTS.md', coverage: ['dsh', 'kimi'], risk: ['ZCode / TRAE / CodeBuddy 不读该文件'] },
    payload: { itemIds: ['m1', 'm2'] } }],
  stats: { toolsTotal: 5, toolsInstalled: 5, locationsTotal: 4, locationsExisting: 3, itemCount: 2, itemCountAll: 2,
    publicItemCount: 1, privateItemCount: 1, duplicateClusterCount: 0, duplicateItemCount: 0, managedItemCount: 1,
    orphanCount: 0, scannedFiles: 7, truncated: false, warnings: 0 },
  health: { score: 72, label: '需关注', reasons: ['DSH/Kimi 有共同法则，但缺少共享位置'], penalties: {} },
  trend: [{ day: '2026-10-16', score: 60 }, { day: '2026-10-17', score: 66 }, { day: '2026-10-18', score: 72 }],
  rulesImportable: 2,
  warnings: []
};

/** 默认路由：按路径返回 { data, delay?, status? } */
function defaultRoute(url) {
  const u = String(url);
  if (u.startsWith('/api/bootstrap')) return { data: { ok: true, data: { version: '2.0.1', settings: SETTINGS, counts: {}, hasProjects: true, themes: [{ id: 'oled', name: '纯黑', dark: true }], cap: { pickFolder: { supported: false } } } } };
  if (u.startsWith('/api/dashboard')) return { data: { ok: true, data: { stats: { projectCount: 2, activeTasks: 0, todoTasks: 1, overdueTasks: 0, weekCommits: 0, todayScans: 0, totalCommits: 0 }, todayItems: [], projects: [P1, P2], weekTrend: [] } } };
  if (u.startsWith('/api/commits/stats')) return { data: { ok: true, data: { series: [], byProject: [] } } };
  if (u.startsWith('/api/commits?')) return { data: { ok: true, data: { total: 0, items: [] } } };
  if (u.startsWith('/api/projects/')) {
    if (u.endsWith('/architecture')) return { data: { ok: true, data: { record: null, mdPreview: { fileCount: 0, totalBytes: 0, truncated: false, files: [] } } } };
    if (u.endsWith('/analysis')) return { data: { ok: true, data: { record: null, ctxPreview: { manifests: [], docs: [], manifestCount: 0, docCount: 0 } } } };
    return { data: { ok: true, data: null } };
  }
  if (u.startsWith('/api/projects')) return { data: { ok: true, data: [P1, P2] } };
  if (u.startsWith('/api/tasks/')) {
    if (u.endsWith('/prompt')) return { data: { ok: true, data: { prompt: 'PROMPT_TEXT', style: 'continue' } } };
    if (u.endsWith('/dispatch')) return { data: { ok: true, data: { prompt: 'PROMPT_TEXT', task: T1, result: { ok: true, output: 'DISPATCH_OUTPUT', error: '', channel: 'manual', durationMs: 1200, sessionId: 'sess-1' } } }, delay: 150 };
    return { data: { ok: true, data: null } };
  }
  if (u.startsWith('/api/tasks')) return { data: { ok: true, data: [T1] } };
  if (u.startsWith('/api/queue')) return { data: { ok: true, data: [Q1] } };
  if (u.startsWith('/api/gantt-items')) return { data: { ok: true, data: { project_id: 'p1', tasks: [Object.assign({}, T1, { start_date: '2026-12-20', due: '2026-12-31', status: 'doing' })], items: [], milestones: [], issues: [], today: '2026-12-29' } } };
  if (u.startsWith('/api/gantt')) return { data: { ok: true, data: { tasks: [], changes: [] } } };
  if (u.startsWith('/api/meetings')) return { data: { ok: true, data: { records: [], ai: { available: true, channel: 'dsh', provider: 'mock', model: 'mock-model', label: 'DSH · mock-model', reason: '' } } } };
  if (u.startsWith('/api/my-work')) return { data: { ok: true, data: MYWORK } };
  if (u.startsWith('/api/teams')) return { data: { ok: true, data: WORK_TEAMS } };
  if (u.startsWith('/api/rules/backups')) return { data: { ok: true, data: { items: [{ target: 'claude-global', stamp: '20261016-120000', files: [{ name: 'CLAUDE.md', bytes: 123 }], path: 'rules-backups/claude-global/20261016-120000' }], backupRoot: '/tmp/data/rules-backups' } } };
  if (u.startsWith('/api/rules/discover')) return { data: { ok: true, data: { items: [{ slug: 'auto-commit-and-push', name: '提交与推送：测试成功即自动提交并推送', description: 'd', body: 'x', sources: ['claude-global', 'codebuddy-rule'], claude_coverage: '2/2', in_library: false, rule_id: '', section_count: 2 }], paths: {} } } };
  if (u.startsWith('/api/rules')) return { data: { ok: true, data: { items: [{ id: 'r1', slug: 'feature-branch-workflow', name: '新功能开发：先建分支', description: '核心法则', targets: 'claude-global,codebuddy-rule,zcode-memory', content_hash: 'a'.repeat(64), enabled: '1', last_sync_at: '', syncs: { 'claude-global': { status: 'in-sync', synced_at: '2026-10-16 12:00:00', checked_at: '', target_path: '~/.claude/CLAUDE.md', error: '', detail: null }, 'zcode-memory': { status: 'unmatched', synced_at: '', checked_at: '', target_path: '', error: '', detail: { matched: {}, unmatched: [{ id: 'p9', name: '歧义项目', reason: '匹配到 2 个 ZCode 记忆目录，无法唯一确定，已跳过（零写入）' }] } } } }], targets: ['claude-global', 'codebuddy-rule', 'zcode-memory'], labels: { 'claude-global': 'Claude 全局', 'codebuddy-rule': 'CodeBuddy 规则', 'zcode-memory': 'ZCode 项目记忆' }, paths: { 'claude-global': '~/.claude/CLAUDE.md', 'codebuddy-rule': '~/.codebuddy/rules', 'zcode-memory': '~/.zcode/cli/memories/projects' } } } };
  if (u.startsWith('/api/memory/suggestions/')) {
    if (u.indexOf('/accept') > 0) return { data: { ok: true, data: { created: 2, skipped: 0, failed: 0, targets: ['shared-agents'], note: '纳管 2 条，目标 shared-agents', items: [{ id: 'lib2' }] } } };
    return { data: { ok: true, data: { status: 'ignored' } } };
  }
  if (u.startsWith('/api/memory/import/rules')) return { data: { ok: true, data: { created: 1, updated: 0, skipped: 1, failed: 0, items: [] } } };
  if (u.startsWith('/api/memory/trend')) return { data: { ok: true, data: { items: [] } } };
  if (u.startsWith('/api/memory/sync/preview')) return { data: { ok: true, data: { items: [{ key: 'lib1|shared-agents', itemId: 'lib1', itemTitle: '提交前必须跑全量测试', target: 'shared-agents', targetLabel: '共享 agents 指令（~/.agents/AGENTS.md）', action: 'append', path: '~/.agents/AGENTS.md', before: '', after: '## 提交前必须跑全量测试\n\n- 正文', risk: ['将写入本机 AI 工具全局文件'], beforeHash: 'h-before', managedHash: 'h-m' }], summary: { create: 0, append: 1, update: 0, 'in-sync': 0, skipped: 0 } } } };
  if (u.startsWith('/api/memory/sync/check')) return { data: { ok: true, data: { items: [{ itemId: 'lib1', target: 'shared-agents', status: 'drift', path: '~/.agents/AGENTS.md' }] } } };
  if (u.startsWith('/api/memory/sync')) return { data: { ok: true, data: { written: 1, items: [{ key: 'lib1|shared-agents', action: 'append' }], summary: {} } } };
  if (u.startsWith('/api/memory/library/adopt')) return { data: { ok: true, data: { created: 1, skipped: 0, failed: 0, items: [{ id: 'lib1' }] } } };
  if (u.startsWith('/api/memory/library/')) return { data: { ok: true, data: MEMORY_LIB_ITEM } };
  if (u.startsWith('/api/memory/library')) return { data: { ok: true, data: { items: [MEMORY_LIB_ITEM], stats: { total: 1, enabled: 1, byKind: { instruction: 1 }, byScope: { user: 1 }, byStatus: { active: 1 } }, targets: { types: ['shared-agents', 'dsh-global'], labels: { 'shared-agents': '共享 agents 指令（~/.agents/AGENTS.md）', 'dsh-global': 'DSH 全局' } }, kinds: { rule: '规则', instruction: '指令', skill: '技能', note: '笔记', project: '项目事实' }, scopes: { user: '用户级', shared: '共享', project: '项目级' }, statuses: { draft: '草稿', active: '生效中', archived: '已归档' } } } };
  if (u.startsWith('/api/memory/projects')) return { data: { ok: true, data: { items: [{ id: 'p1', name: '示例项目', displayPath: '~/p1', libraryCount: 1, zcodeMemoryCount: 2, sessionCounts: { dsh: 3, kimi: 1 }, locations: [{ id: 'project-agents', label: '项目 AGENTS.md', path: '~/p1/AGENTS.md', exists: true, itemCount: 2 }, { id: 'project-trae-rules', label: 'TRAE 工作区规则', path: '~/p1/.trae/rules', exists: false, itemCount: 0 }], libraryItems: [{ id: 'lib1', title: '提交前必须跑全量测试', kind: 'instruction', status: 'active', enabled: '1' }] }], tools: [] } } };
  if (u.startsWith('/api/memory/overview') || u.startsWith('/api/memory/scan')) return { data: { ok: true, data: MEMORY } };
  if (u.startsWith('/api/memory/items/')) return { data: { ok: true, data: Object.assign({}, MEMORY.items[0], { body: '# 提交与推送\n\n正文内容' }) } };
  if (u.startsWith('/api/feedback')) return { data: { ok: true, data: { items: [], total: 0 } } };
  if (u.startsWith('/api/settings')) return { data: { ok: true, data: SETTINGS } };
  if (u.startsWith('/api/night/runs')) return { data: { ok: true, data: [] } };
  if (u.startsWith('/api/peer/status')) return { data: { ok: true, data: {
    enabled: true, listening: true, reason: '', port: 8788, registerInstance: true, pairingActive: false,
    node: { nodeId: 'nd_test', name: '测试机', platform: 'darwin' },
    peers: [{ nodeId: 'nd_peer1', name: 'Windows 工作站', platform: 'win32', urls: ['http://192.168.1.9:8788'],
      fingerprint: 'abcd1234ef567890', pairedAt: '2026-10-19 18:00:00', lastOkAt: '2026-10-19 18:40:00',
      protocol: 1, online: true, unread: 1, queued: 0, lastError: '' }]
  } } };
  if (u.startsWith('/api/peer/inbox')) return { data: { ok: true, data: { unread: 1, total: 1, messages: [{
    eventId: 'evt_demo_1', id: 'evt_demo_1', peer: 'nd_peer1', peerName: 'Windows 工作站', kind: 'handoff.request',
    title: 'Win 侧构建验证', preview: '跑 npm run dist 并回执产物路径', ts: '2026-10-19 18:30:00', read: false, threadId: '', replyTo: ''
  }] } } };
  if (u.startsWith('/api/peer/mcp-config')) return { data: { ok: true, data: { serverPath: PROJ + '/server/mcp/peer-mcp.js', instanceFile: '/tmp/instance.json', nodePath: '/usr/bin/node', env: {} } } };
  if (u.startsWith('/api/harness')) return { data: { ok: true, data: { items: [], installedCount: 0, current: { channel: 'manual' } } } };
  if (u.startsWith('/api/update')) return { data: { ok: true, data: { current: '2.0.1', latest: '2.0.1', available: false, checkedAt: '', error: '', downloadUrl: 'https://dl.davenger.cloud/projennial/' } } };
  if (u.startsWith('/api/health')) return { data: { ok: true, data: { version: '2.0.1', node: 'v26', uptime: 1, rootDir: PROJ, dataDir: '/tmp/data' } } };
  return { data: { ok: true, data: null } };
}

// ---------------- 仿真环境 ----------------
function makeEnv(opts = {}) {
  const registry = new Map();       // id -> El（仅已附着的）
  const listeners = {};             // type -> fn[]
  const htmlLog = [];               // 所有 innerHTML 写入（含 createElement 出来的 toast）
  const fetchLog = [];
  const roots = new Set();          // index.html 静态根元素 id
  let seq = 0;
  const document = {};              // 先声明，供 El.focus 引用

  class El {
    constructor(id, attached) {
      this.id = id || '';
      this._html = '';
      this._attached = !!attached;
      this.owner = null;
      this.style = {};
      this.dataset = {};
      this.value = '';
      this.disabled = false;
      this.textContent = '';
      this.className = '';
      this.type = '';
      this.focusCount = 0;
      this.handlers = {};
      this._classes = new Set();
      this.classList = {
        add: (c) => { this._classes.add(c); },
        remove: (c) => { this._classes.delete(c); },
        toggle: (c, force) => {
          const on = force === undefined ? !this._classes.has(c) : !!force;
          if (on) this._classes.add(c); else this._classes.delete(c);
          return on;
        },
        contains: (c) => this._classes.has(c),
      };
      this._n = ++seq;
    }
    set innerHTML(v) {
      this._html = String(v);
      htmlLog.push({ id: this.id, html: this._html });
      // 旧子树脱离：从注册表移除并标记 detached（模拟 innerHTML 替换后节点不再可寻址）
      for (const [rid, rel] of [...registry]) {
        if (rel.owner === this) { registry.delete(rid); rel._attached = false; }
      }
      if (!this._attached) return;
      // 逐标签解析：抽出 id，顺带解析 value 属性。
      // 只认 id 的话，「重绘后输入框还带着输入值」这类断言会被 harness 自己卡住 ——
      // 值在真实 DOM 里来自 html 的 value="..."，仿真也必须还原。
      const tagRe = /<[a-zA-Z][^>]*>/g;
      let t;
      while ((t = tagRe.exec(this._html))) {
        const tag = t[0];
        const idM = /\bid="([^"]*)"/.exec(tag);
        if (!idM || !idM[1]) continue;
        if (registry.has(idM[1])) continue;   // 重复 id：getElementById 取首个，保留先出现的
        const valM = /\bvalue="([^"]*)"/.exec(tag);
        const child = new El(idM[1], true);
        if (valM) child.value = decodeAttr(valM[1]);
        child.owner = this;
        registry.set(idM[1], child);
      }
    }
    get innerHTML() { return this._html; }
    set onclick(fn) { this.handlers.click = fn; }
    get onclick() { return this.handlers.click; }
    set onchange(fn) { this.handlers.change = fn; }
    get onchange() { return this.handlers.change; }
    focus() {
      if (this.disabled || !this._attached) return;
      this.focusCount++;
      document.activeElement = this;
    }
    setSelectionRange() {}
    remove() {}                 // toast 自毁走 el.remove()，仿真需提供
    contains(el) { return !!el && el.owner === this; }
    appendChild(c) { return c; }
    removeChild(c) { return c; }
    addEventListener() {}
    removeEventListener() {}
    setAttribute(k, v) { this._attrs = this._attrs || {}; this._attrs[k] = String(v); if (k === 'id') this.id = v; }
    removeAttribute(k) { if (this._attrs) delete this._attrs[k]; }
    getAttribute(k) { return this._attrs && Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; }
    getAttributeNames() { return []; }
    select() {}
    click() {}
    closest() { return null; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
  }

  const body = new El('', true);
  const htmlRoot = new El('', true);
  htmlRoot.attrs = {};
  htmlRoot.setAttribute = (k, v) => { htmlRoot.attrs[k] = String(v); };
  htmlRoot.getAttribute = (k) => (Object.prototype.hasOwnProperty.call(htmlRoot.attrs, k) ? htmlRoot.attrs[k] : null);
  const headEl = new El('__head', true);

  Object.assign(document, {
    readyState: 'complete',
    body,
    documentElement: htmlRoot,
    head: headEl,
    activeElement: body,
    getElementById(id) { return registry.get(id) || null; },
    querySelector(sel) { const m = /^#(.+)$/.exec(String(sel)); return m ? (registry.get(m[1]) || null) : null; },
    querySelectorAll() { return []; },
    createElement(tag) { const e = new El('', true); e.tagName = String(tag).toUpperCase(); return e; },
    createRange() { return { selectNode() {}, removeAllRanges() {} }; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener(type, fn) { const a = listeners[type] || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); },
  });

  // 静态根：index.html 里所有 id（视图容器、modalHost、drawerHost、toastHost、导航……）
  const re = /id="([^"]+)"/g;
  let m;
  while ((m = re.exec(HTML_SRC))) {
    if (registry.has(m[1])) continue;
    const el = new El(m[1], true);
    registry.set(m[1], el);
    roots.add(m[1]);
  }

  const lsData = Object.assign({}, opts.ls || {});   // opts.ls：预置 localStorage（验证「记住上次工具」）
  const localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(lsData, k) ? lsData[k] : null),
    setItem: (k, v) => { lsData[k] = String(v); },
    removeItem: (k) => { delete lsData[k]; },
  };

  const route = opts.route || defaultRoute;
  async function fetch(url, init) {
    const u = String(url);
    fetchLog.push(u);
    const r = route(u, init) || { data: { ok: true, data: null } };
    if (r.delay) await sleep(r.delay);
    return { ok: true, status: r.status || 200, json: async () => r.data };
  }

  const location = { search: opts.search || '', hostname: '127.0.0.1', href: 'http://127.0.0.1:8787/', pathname: '/' };
  const navigator = { onLine: true, clipboard: { writeText: async () => {} } };
  const winListeners = {};   // window.addEventListener 的监听（message / resize 等）
  const topPosted = [];      // DSH 双层 iframe 时内页发给 window.top 的桥消息
  const windowObj = { prompt: () => null, mermaid: undefined, location, localStorage, navigator };
  // 主题跟随系统：测试可注入 matchMedia 桩（默认不注入 → app.js 走无 matchMedia 的降级路径）
  if (typeof opts.matchMedia === 'function') windowObj.matchMedia = opts.matchMedia;
  windowObj.addEventListener = (type, fn) => { (winListeners[type] = winListeners[type] || []).push(fn); };
  windowObj.removeEventListener = (type, fn) => {
    const a = winListeners[type] || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
  };
  if (opts.dshNested) {
    // DSH 双层 iframe 场景：window.top / window.parent 是另两个对象，dshBridgeNested() 才为 true
    windowObj.top = { postMessage: (msg) => { topPosted.push(msg); if (typeof opts.onTopMessage === 'function') opts.onTopMessage(msg); } };
    windowObj.parent = {};
  }

  const sandbox = {
    window: windowObj, document, location, navigator, localStorage, fetch,
    prompt: (...args) => windowObj.prompt(...args),
    confirm: (...args) => (typeof windowObj.confirm === 'function' ? windowObj.confirm(...args) : false),
    setTimeout, clearTimeout, setInterval, clearInterval, console,
    URL, URLSearchParams, JSON, Math, Date, Promise, RegExp, String, Number, Array, Object,
    encodeURIComponent, decodeURIComponent, isNaN, parseInt, parseFloat,
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  return { sandbox, registry, listeners, htmlLog, fetchLog, document, window: windowObj, El, winListeners, topPosted };
}

function run(env) {
  vm.runInNewContext(APP_SRC, env.sandbox, { filename: 'app.js' });
}

function fire(env, type, event) {
  const errs = [];
  for (const fn of (env.listeners[type] || []).slice()) {
    try { fn(event); } catch (e) { errs.push(e); }
  }
  return errs;
}

function fireWindow(env, type, event) {
  const errs = [];
  for (const fn of (env.winListeners[type] || []).slice()) {
    try { fn(event); } catch (e) { errs.push(e); }
  }
  return errs;
}

// ---------------- 断言框架 ----------------
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' → ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}

const globalErrors = [];
process.on('unhandledRejection', (e) => globalErrors.push('unhandledRejection: ' + ((e && e.stack) || e)));
process.on('uncaughtException', (e) => globalErrors.push('uncaughtException: ' + ((e && e.stack) || e)));

async function waitFor(fn, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (fn()) return true;
    await sleep(20);
  }
  return fn();
}

(async () => {
  // ---------- 1. 视图渲染冒烟 ----------
  console.log('\n── 1. 十六个视图渲染冒烟 ──');
  const views = ['dashboard', 'consult', 'work', 'projects', 'commits', 'tasks', 'inspiration', 'gantt', 'queue', 'architecture', 'analysis', 'rules', 'memory', 'peer', 'feedback', 'settings'];
  for (const v of views) {
    globalErrors.length = 0;
    const env = makeEnv({ search: '?view=' + v });
    let err = null;
    try { run(env); } catch (e) { err = e; }
    const rendered = await waitFor(() => {
      const host = env.registry.get('view-' + v);
      return host && host.innerHTML.length > 0;
    }, 4000);
    await sleep(80);
    check('渲染 ' + v + ' 不抛错且有内容', !err && rendered && globalErrors.length === 0,
      (err && err.message) || (globalErrors[0] || '未渲染'));
  }

  // ---------- 1b. 记忆中心：矩阵 / 工具 / 建议 / 详情抽屉 ----------
  console.log('\n── 1b. 记忆中心（M12.1）交互冒烟 ──');
  {
    globalErrors.length = 0;
    const env = makeEnv({ search: '?view=memory' });
    run(env);
    await waitFor(() => {
      const host = env.registry.get('view-memory');
      return host && host.innerHTML.includes('记忆体检');
    }, 4000);
    const host = env.registry.get('view-memory');
    const html = host ? host.innerHTML : '';
    check('记忆视图渲染体检卡', html.includes('记忆体检') && html.includes('记忆中心'));
    check('体检卡渲染近 3 天趋势条', html.includes('近 3 天体检趋势'));
    check('渲染「谁会看到」矩阵', html.includes('谁会看到（位置 × 工具）') && html.includes('共享 agents 指令'));
    check('渲染项目视角', html.includes('项目视角') && html.includes('示例项目'));
    check('渲染建议预览', html.includes('最需要关注的建议') && html.includes('收敛到本机共享位置'));
    check('记忆视图无异常', globalErrors.length === 0, globalErrors[0]);

    // 切到「条目」页签
    const tabTarget = { closest: (sel) => (sel === '[data-mem-tab]' ? { getAttribute: () => 'items' } : null) };
    fire(env, 'click', { target: tabTarget, preventDefault() {} });
    await sleep(30);
    const host2 = env.registry.get('view-memory');
    check('切到条目页签并渲染列表', host2 && host2.innerHTML.includes('提交与推送：测试成功即自动提交并推送') && host2.innerHTML.includes('memSearch'));

    // 点击条目打开详情抽屉
    const itemTarget = { closest: (sel) => (sel === '[data-mem-item]' ? { getAttribute: () => 'm1' } : null) };
    fire(env, 'click', { target: itemTarget, preventDefault() {} });
    await waitFor(() => {
      const dh = env.registry.get('drawerHost');
      return dh && dh.innerHTML.includes('谁会看到');
    }, 3000);
    const dh = env.registry.get('drawerHost');
    check('条目详情抽屉打开并展示正文与来源', dh && dh.innerHTML.includes('正文') && dh.innerHTML.includes('~/.dsh/AGENTS.md'));
    check('未纳管条目抽屉提供「纳管到记忆库」按钮', !!env.registry.get('btnAdoptScanItem'));
    // 纳管：模拟点击抽屉里的纳管按钮 → POST /api/memory/library/adopt
    const adoptTarget = { closest: (sel) => (sel === '#btnAdoptScanItem' ? { getAttribute: () => 'm1' } : null) };
    fire(env, 'click', { target: adoptTarget, preventDefault() {} });
    await sleep(40);
    check('点击纳管调用 /api/memory/library/adopt',
      env.fetchLog.some((u) => u.indexOf('/api/memory/library/adopt') === 0),
      JSON.stringify(env.fetchLog.slice(-4)));
    check('纳管后抽屉关闭', !env.registry.get('drawerHost') || env.registry.get('drawerHost').innerHTML === '');

    // 切到「工具」页签：互斥标签，只展示当前工具
    const toolsTab = { closest: (sel) => (sel === '[data-mem-tab]' ? { getAttribute: () => 'tools' } : null) };
    fire(env, 'click', { target: toolsTab, preventDefault() {} });
    await sleep(30);
    const host3 = env.registry.get('view-memory');
    check('工具页签使用互斥标签', host3 && host3.innerHTML.includes('data-mem-tool-tab') && host3.innerHTML.includes('Kimi Code'));
    check('默认只展示一个工具的位置', host3 && host3.innerHTML.includes('DSH 全局指令') && !host3.innerHTML.includes('Kimi 全局指令'));
    const kimiTab = { closest: (sel) => (sel === '[data-mem-tool-tab]' ? { getAttribute: () => 'kimi' } : null) };
    fire(env, 'click', { target: kimiTab, preventDefault() {} });
    await sleep(30);
    const host4 = env.registry.get('view-memory');
    check('切换标签后只展示 Kimi 位置', host4 && host4.innerHTML.includes('Kimi 全局指令') && !host4.innerHTML.includes('DSH 全局指令'));
    check('切换工具后写入 pm_mem_tool（记住上次选择）',
      env.sandbox.localStorage.getItem('pm_mem_tool') === 'kimi',
      'pm_mem_tool=' + env.sandbox.localStorage.getItem('pm_mem_tool'));
    check('切换工具后同步写入服务端设置（跨端口/重启恢复）',
      env.fetchLog.some((u) => u.indexOf('/api/settings') === 0),
      JSON.stringify(env.fetchLog.slice(-4)));

    // 记忆库页签：列出纳管条目 + 新建按钮
    const libTab = { closest: (sel) => (sel === '[data-mem-tab]' ? { getAttribute: () => 'library' } : null) };
    fire(env, 'click', { target: libTab, preventDefault() {} });
    await sleep(30);
    const host5 = env.registry.get('view-memory');
    check('记忆库页签渲染纳管条目与新建按钮', host5 && host5.innerHTML.includes('提交前必须跑全量测试') && host5.innerHTML.includes('btnMemNew'));
    check('记忆库页提供从规则库导入按钮', host5 && host5.innerHTML.includes('btnMemImportRules') && host5.innerHTML.includes('从规则库导入 2'));
    const importBtn = { closest: (sel) => (sel === '#btnMemImportRules' ? {} : null) };
    fire(env, 'click', { target: importBtn, preventDefault() {} });
    await sleep(40);
    check('点击后调用规则库导入接口', env.fetchLog.some((u) => u.indexOf('/api/memory/import/rules') === 0));
    // 搜索过滤（输入事件 + 250ms 防抖）
    fire(env, 'input', { target: { id: 'memLibQ', value: '不存在的关键词' } });
    await sleep(320);
    const host5b = env.registry.get('view-memory');
    check('记忆库搜索可过滤条目', host5b && host5b.innerHTML.includes('匹配 0 / 1 条'));
    fire(env, 'input', { target: { id: 'memLibQ', value: '' } });
    await sleep(320);
    // 点条目打开编辑弹窗
    const libRow = { closest: (sel) => (sel === '[data-mem-lib-item]' ? { getAttribute: () => 'lib1' } : null) };
    fire(env, 'click', { target: libRow, preventDefault() {} });
    await sleep(40);
    check('编辑弹窗打开并带出标题/正文', !!env.registry.get('memTitle') && env.registry.get('memTitle').value === '提交前必须跑全量测试' && !!env.registry.get('memBody'));
    check('编辑弹窗提供「移除分发」按钮', !!env.registry.get('memRemoveDispatch'));
    env.registry.get('memRemoveDispatch').onclick();
    await sleep(20);
    const cHost = env.registry.get('modalHost');
    check('移除分发先弹确认框', !!cHost && cHost.innerHTML.includes('移除已分发内容') && cHost.innerHTML.includes('data/memory-backups/sync'));
    if (env.registry.get('cCancel')) env.registry.get('cCancel').onclick();

    // 分发：预览弹窗 → 确认写入
    const pvBtn = { closest: (sel) => (sel === '[data-mem-preview-item]' ? { getAttribute: () => 'lib1' } : null) };
    fire(env, 'click', { target: pvBtn, preventDefault() {} });
    await waitFor(() => env.registry.get('syncConfirm'), 3000);
    const modal = env.registry.get('modalHost');
    check('分发预览弹窗打开并展示 diff/风险', !!env.registry.get('syncConfirm') && modal.innerHTML.includes('分发预览') &&
      modal.innerHTML.includes('共享 agents 指令') && modal.innerHTML.includes('将写入本机 AI 工具全局文件'));
    const confirm = env.registry.get('syncConfirm');
    await confirm.onclick();
    await sleep(40);
    check('确认预览后调用 /api/memory/sync 写入', env.fetchLog.some((u) => u.indexOf('/api/memory/sync') === 0 &&
      u.indexOf('/api/memory/sync/') !== 0), JSON.stringify(env.fetchLog.slice(-5)));
    // 漂移检测
    const checkBtn = { closest: (sel) => (sel === '#btnMemSyncCheck' ? {} : null) };
    fire(env, 'click', { target: checkBtn, preventDefault() {} });
    await sleep(40);
    check('漂移检测调用 /api/memory/sync/check', env.fetchLog.some((u) => u.indexOf('/api/memory/sync/check') === 0));

    // 项目页签：项目级载体 + 会话数
    const projTab = { closest: (sel) => (sel === '[data-mem-tab]' ? { getAttribute: () => 'projects' } : null) };
    fire(env, 'click', { target: projTab, preventDefault() {} });
    await sleep(30);
    const host6 = env.registry.get('view-memory');
    check('项目页签渲染项目载体与会话数', host6 && host6.innerHTML.includes('示例项目') && host6.innerHTML.includes('会话 DSH 3 / Kimi 1') && host6.innerHTML.includes('TRAE 工作区规则'));

    // 建议页签：带纳管按钮
    const sugTab = { closest: (sel) => (sel === '[data-mem-tab]' ? { getAttribute: () => 'suggestions' } : null) };
    fire(env, 'click', { target: sugTab, preventDefault() {} });
    await sleep(30);
    const host7 = env.registry.get('view-memory');
    check('建议卡片带「处理/忽略」按钮与共享目标动作', host7 &&
      host7.innerHTML.includes('data-mem-sug-accept') && host7.innerHTML.includes('纳管并设为本机共享目标（2 条）') &&
      host7.innerHTML.includes('data-mem-sug-ignore'));
    check('建议页提供「显示已忽略」切换', !!(host7 && host7.innerHTML.includes('memToggleIgnored')));
    const ignoreBtn = { closest: (sel) => (sel === '[data-mem-sug-ignore]' ? { getAttribute: () => 's1' } : null) };
    fire(env, 'click', { target: ignoreBtn, preventDefault() {} });
    await sleep(40);
    check('忽略建议调用决策接口', env.fetchLog.some((u) => u.indexOf('/api/memory/suggestions/s1/decision') === 0),
      JSON.stringify(env.fetchLog.slice(-4)));
    const acceptBtn = { closest: (sel) => (sel === '[data-mem-sug-accept]' ? { getAttribute: () => 's1' } : null) };
    fire(env, 'click', { target: acceptBtn, preventDefault() {} });
    await sleep(40);
    check('处理建议调用 accept 接口', env.fetchLog.some((u) => u.indexOf('/api/memory/suggestions/s1/accept') === 0),
      JSON.stringify(env.fetchLog.slice(-4)));
    check('记忆交互无异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 1c. 记忆-工具页：刷新后恢复上次选中的工具 ----------
  console.log('\n── 1c. 记忆工具页记住上次选择 ──');
  {
    globalErrors.length = 0;
    const env = makeEnv({ search: '?view=memory', ls: { pm_mem_tool: 'kimi' } });
    run(env);
    await waitFor(() => env.registry.get('view-memory') && env.registry.get('view-memory').innerHTML.includes('记忆体检'), 4000);
    const toolsTab = { closest: (sel) => (sel === '[data-mem-tab]' ? { getAttribute: () => 'tools' } : null) };
    fire(env, 'click', { target: toolsTab, preventDefault() {} });
    await sleep(30);
    const host = env.registry.get('view-memory');
    check('localStorage 有记录时默认恢复该工具', host && host.innerHTML.includes('Kimi 全局指令') && !host.innerHTML.includes('DSH 全局指令'));
    check('恢复场景无异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 1d. 没有 localStorage 时从服务端设置恢复（桌面版随机端口） ----------
  console.log('\n── 1d. 服务端设置恢复上次工具 ──');
  {
    globalErrors.length = 0;
    const settingsWithTool = Object.assign({}, SETTINGS, { memory_tool_tab: 'kimi' });
    const route = (u) => {
      if (u.startsWith('/api/bootstrap')) {
        return { data: { ok: true, data: { settings: settingsWithTool, counts: {}, hasProjects: true, themes: [{ id: 'oled', name: '纯黑', dark: true }], cap: { pickFolder: { supported: false } } } } };
      }
      return defaultRoute(u);
    };
    const env = makeEnv({ search: '?view=memory', route });
    run(env);
    await waitFor(() => env.registry.get('view-memory') && env.registry.get('view-memory').innerHTML.includes('记忆体检'), 4000);
    const toolsTab = { closest: (sel) => (sel === '[data-mem-tab]' ? { getAttribute: () => 'tools' } : null) };
    fire(env, 'click', { target: toolsTab, preventDefault() {} });
    await sleep(30);
    const host = env.registry.get('view-memory');
    check('无 localStorage 时从服务端设置恢复上次工具', host && host.innerHTML.includes('Kimi 全局指令') && !host.innerHTML.includes('DSH 全局指令'));
    check('服务端恢复场景无异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 2. P1 焦点/光标保持 ----------
  console.log('\n── 2. P1 搜索框防抖重绘后焦点保持 ──');
  {
    globalErrors.length = 0;
    const env = makeEnv({ search: '?view=projects' });
    run(env);
    await waitFor(() => env.registry.get('fProjectKw'), 4000);
    const before = env.registry.get('fProjectKw');
    check('搜索框已渲染', !!before);
    before.value = '关键词';
    env.document.activeElement = before;
    fire(env, 'input', { target: before });          // 防抖 380ms → renderProjects
    await sleep(600);
    const after = env.registry.get('fProjectKw');
    check('重绘后生成了新的搜索框节点', !!after && after !== before);
    check('新节点取到了输入值（state 已更新）', after && after.value === '关键词', after && after.value);
    check('焦点回到新搜索框（focus 被调用）', after && after.focusCount > 0 && env.document.activeElement === after,
      'focusCount=' + (after && after.focusCount));
    check('P1 无异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 3. P3 派发途中关抽屉 ----------
  console.log('\n── 3. P3 抽屉派发途中按 ESC（空引用守卫）──');
  {
    globalErrors.length = 0;
    const env = makeEnv({ search: '?view=tasks' });
    run(env);
    await waitFor(() => env.registry.get('view-tasks') && env.registry.get('view-tasks').innerHTML.includes('任务一号'), 4000);
    // 点开任务抽屉（走 document 级点击委托）
    const target = { closest: (sel) => (sel === '[data-open-task]' ? { dataset: { openTask: 't1' } } : null) };
    const clickErrs = fire(env, 'click', { target, preventDefault() {} });
    check('点开抽屉无异常', clickErrs.length === 0, clickErrs[0] && clickErrs[0].message);
    await waitFor(() => env.registry.get('btnDispatch'), 3000);
    const btn = env.registry.get('btnDispatch');
    const promptBoxBefore = env.registry.get('promptBox');
    check('抽屉已打开（btnDispatch/promptBox 存在）', !!btn && !!promptBoxBefore);

    // 点「执行」→ 派发请求延迟 150ms 返回
    let dispatchPromise = null;
    try { dispatchPromise = btn.onclick(); } catch (e) { globalErrors.push('sync: ' + e.stack); }
    await sleep(30);
    // 返回前按 ESC 关抽屉 → #drawerHost 被清空，promptBox/resultArea 全部脱离
    fire(env, 'keydown', { key: 'Escape' });
    // 注意：Map.get 缺失时返回 undefined，用 document.getElementById（已归一成 null）判空
    check('ESC 后抽屉 id 已从 DOM 消失',
      env.document.getElementById('resultArea') == null && env.document.getElementById('promptBox') == null,
      'drawerHost.len=' + (env.registry.get('drawerHost').innerHTML || '').length);
    try { if (dispatchPromise) await dispatchPromise; } catch (e) { globalErrors.push('dispatch: ' + e.stack); }
    await sleep(120);
    check('异步回调不抛空引用（无未处理异常）', globalErrors.length === 0, globalErrors[0]);
    const toasts = env.htmlLog.filter(h => h.html.includes('执行成功') || h.html.includes('执行失败'));
    check('派发结果仍有 toast 反馈', toasts.length > 0, 'htmlLog=' + env.htmlLog.length);
    check('派发成功后仍触发了刷新（有 dashboard/tasks 请求）',
      env.fetchLog.filter(u => u.startsWith('/api/tasks') || u.startsWith('/api/dashboard')).length >= 2,
      JSON.stringify(env.fetchLog.slice(-3)));
    check('toast 内容是成功', toasts.length > 0 && toasts[0].html.includes('执行成功'), toasts[0] && toasts[0].html.slice(0, 200));
  }

  // ---------- 4. P2 过期响应丢弃 ----------
  console.log('\n── 4. P2 并发刷新：慢的旧响应不得覆盖新响应 ──');
  {
    globalErrors.length = 0;
    // 按查询参数区分，而不是按调用次序：初始加载也会打一次 /api/commits?，
    // 用计数器会被初始加载吃掉一次，race 根本测不到（反向验证时红不了 = 假绿）。
    const route = (u) => {
      if (u.startsWith('/api/commits?')) {
        const hasTo = u.includes('to=2026-12-31');
        const hasFrom = u.includes('from=2026-01-01');
        if (hasTo) {
          // 第二次筛选（后发）：快，带 FRESH 标记
          return { data: { ok: true, data: { total: 1, items: [{ id: 'c2', hash: 'h2', message: 'FRESH-BBB', date: '2026-10-12', author: 'y', project_id: 'p1', project_name: 'P', rel: '刚刚' }] } }, delay: 60 };
        }
        if (hasFrom) {
          // 第一次筛选（先发、慢回）：带 STALE 标记 —— 它后到，绝不能覆盖上面的结果
          return { data: { ok: true, data: { total: 1, items: [{ id: 'c1', hash: 'h1', message: 'STALE-AAA', date: '2026-10-12', author: 'x', project_id: 'p1', project_name: 'P', rel: '刚刚' }] } }, delay: 400 };
        }
      }
      return defaultRoute(u);
    };
    const env = makeEnv({ search: '?view=commits', route });
    run(env);
    await waitFor(() => env.registry.get('fCommitFrom'), 4000);
    // 连续改两个筛选 → 两次 refreshAll('commits') 并发在途
    fire(env, 'change', { target: { id: 'fCommitFrom', value: '2026-01-01' } });
    await sleep(30);
    fire(env, 'change', { target: { id: 'fCommitTo', value: '2026-12-31' } });
    await sleep(800);   // 等两个响应都回来
    const host = env.registry.get('view-commits');
    const html = host ? host.innerHTML : '';
    check('commits 视图已渲染', html.length > 0);
    check('最终展示的是后发请求的结果 FRESH-BBB', html.includes('FRESH-BBB'), html.includes('STALE-AAA') ? '被过期响应 STALE-AAA 覆盖了' : html.slice(0, 200));
    check('过期响应 STALE-AAA 已被丢弃', !html.includes('STALE-AAA'));
    check('P2 无异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 5. 协作视图（M13）----------
  console.log('\n── 5. 协作视图（M13）──');
  {
    globalErrors.length = 0;
    const env = makeEnv({ search: '?view=peer' });
    run(env);
    const rendered = await waitFor(() => {
      const host = env.registry.get('view-peer');
      return host && host.innerHTML.length > 60;
    }, 5000);
    await sleep(150);
    const host = env.registry.get('view-peer');
    const html = host ? host.innerHTML : '';
    check('协作视图渲染且包含对端数据', !!rendered && (html.includes('协作') || html.includes('收件箱')) && html.includes('Windows'), html.slice(0, 180));
    check('协作视图请求了 status + inbox',
      env.fetchLog.some(u => u.startsWith('/api/peer/status')) && env.fetchLog.some(u => u.startsWith('/api/peer/inbox')),
      JSON.stringify(env.fetchLog.slice(-6)));
    const badge = env.registry.get('peerNavBadge');
    check('侧栏未读徽标显示 1', !!badge && String(badge.textContent) === '1', 'badge=' + (badge && badge.textContent));
    check('协作视图无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }
  {
    globalErrors.length = 0;
    const route = (u) => {
      if (u.startsWith('/api/peer/')) return { data: { ok: false, error: '跨机协作未初始化（dsh 内嵌副本不支持，请在桌面版/CLI 中操作）' } };
      return defaultRoute(u);
    };
    const env = makeEnv({ search: '?view=peer', route });
    run(env);
    const rendered = await waitFor(() => {
      const h = env.registry.get('view-peer');
      return h && h.innerHTML.length > 40;
    }, 5000);
    await sleep(150);
    const html = (env.registry.get('view-peer') || {}).innerHTML || '';
    check('内嵌/未初始化时显示说明而非白屏',
      !!rendered && (html.includes('内嵌') || html.includes('未初始化') || html.includes('不支持') || html.includes('桌面版')),
      html.slice(0, 180));
    check('错误态无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 6. 灵感草稿持久化（自动隐藏防丢失）----------
  console.log('\n── 6. 灵感草稿持久化（自动隐藏防丢失） ──');
  {
    globalErrors.length = 0;
    const env = makeEnv({ search: '?view=inspiration' });
    run(env);
    await waitFor(() => env.registry.get('insText'), 4000);
    check('灵感页输入框就绪', !!env.registry.get('insText'));
    fire(env, 'input', { target: { id: 'insText', value: '语音转写出来的草稿' } });
    await sleep(20);
    check('灵感输入同步写入 localStorage 草稿',
      env.sandbox.localStorage.getItem('pm_insp_draft') === '语音转写出来的草稿');
    fire(env, 'input', { target: { id: 'insText', value: '' } });
    await sleep(20);
    check('清空输入后 localStorage 草稿同步移除', env.sandbox.localStorage.getItem('pm_insp_draft') === null);
    check('草稿持久化无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }
  {
    globalErrors.length = 0;
    const env = makeEnv({ search: '?view=inspiration', ls: { pm_insp_draft: '先前的灵感草稿' } });
    run(env);
    const restored = await waitFor(() => {
      const host = env.registry.get('view-inspiration');
      return host && host.innerHTML.includes('先前的灵感草稿');
    }, 4000);
    check('重新加载页面后从 localStorage 恢复灵感草稿', !!restored);
    check('草稿恢复无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }
  {
    check('内页用 pm:drawer-hold 上报焦点 / 指针 / 文字',
      APP_SRC.indexOf("type: 'pm:drawer-hold'") >= 0 && APP_SRC.indexOf('hold: hold') >= 0);
    check('内页 hold 上报在 DSH 双层 iframe 之外不启用（dshBridgeNested 守卫）',
      APP_SRC.indexOf('function reportDshHold()') >= 0 && APP_SRC.indexOf('if (!dshBridgeNested()) return;', APP_SRC.indexOf('function reportDshHold()')) >= 0);
  }

  // ---------- 7. 自动识别后项目归档区跟随识别到的项目 ----------
  console.log('\n── 7. 自动识别后项目归档区跟随识别到的项目 ──');
  const insSelectedProject = (env) => {
    const host = env.registry.get('view-inspiration');
    const m = host && /<select[^>]*id="insProject"[^>]*>([\s\S]*?)<\/select>/.exec(host.innerHTML);
    if (!m) return '';
    const sel = /<option value="([^"]*)" selected>/.exec(m[1]);
    return sel ? sel[1] : '';
  };
  const clickInsSubmit = (env) => fire(env, 'click', {
    target: { closest: (sel) => sel === '#btnInsSubmit' ? { getAttribute: () => null } : null },
    preventDefault() {}
  });
  {
    globalErrors.length = 0;
    const aiInfo = { available: true, channel: 'dsh', provider: 'deepseek', model: 'mock-model', label: 'DSH · mock', reason: '' };
    const bugP1 = Object.assign({}, T1, { id: 'tb1', title: '默认项目缺陷', type: 'bug' });
    const bugP2 = Object.assign({}, T1, { id: 'tb2', project_id: 'p2', title: '第二个项目缺陷', type: 'bug' });
    let tasks = [bugP1];
    const posts = [];
    const route = (u, init) => {
      if (u === '/api/inspirations' && init && init.method === 'POST') {
        const body = JSON.parse(init.body);
        posts.push(body);
        const text = String(body.text || '');
        let ids = text.indexOf('第二个项目') >= 0 ? ['p2']
          : text.indexOf('第一个项目') >= 0 ? ['p1']
          : text.indexOf('两个项目') >= 0 ? ['p1', 'p2', 'p2'] : [];
        if (text.indexOf('手动') >= 0) ids = [body.project_id || 'p1'];
        if (!ids.length) return { status: 422, data: { ok: false, error: 'AI 归类结果无效：第 1 项无法匹配现有项目（project_id=）' } };
        if (ids.indexOf('p2') >= 0 && !tasks.some(t => t.id === 'tb2')) tasks = tasks.concat([bugP2]);
        const items = ids.map((pid, i) => ({ id: 'ii' + (posts.length * 10 + i), inspiration_id: 'rec' + posts.length, project_id: pid, kind: 'bug',
          title: '自动识别归档 ' + pid, detail: 'd', priority: 'P1', task_type: 'bug', acceptance: 'a', reason: 'r',
          target_id: 'tb' + (pid === 'p2' ? 2 : 1), target_exists: true }));
        return { data: { ok: true, data: { record: { id: 'rec' + posts.length, raw_text: text, status: 'done', summary: 's' }, items } } };
      }
      if (u.startsWith('/api/inspirations')) return { data: { ok: true, data: { records: [], ai: aiInfo } } };
      if (u === '/api/tasks') return { data: { ok: true, data: tasks } };
      if (u.startsWith('/api/tasks/')) return defaultRoute(u);
      if (u.startsWith('/api/notes')) return { data: { ok: true, data: [] } };
      return defaultRoute(u);
    };
    const env = makeEnv({ search: '?view=inspiration', route });
    run(env);
    await waitFor(() => env.registry.get('insProject'), 4000);
    check('初始归档区默认显示第一个项目（p1）', insSelectedProject(env) === 'p1', insSelectedProject(env));
    check('初始归档区不含第二个项目的内容', !env.registry.get('view-inspiration').innerHTML.includes('第二个项目缺陷'));

    fire(env, 'input', { target: { id: 'insText', value: '第二个项目：列表切换时会闪一下' } });
    clickInsSubmit(env);
    const switchedToP2 = await waitFor(() => insSelectedProject(env) === 'p2', 4000);
    await sleep(40);
    check('自动识别成功后归档区切到识别到的项目 p2', switchedToP2, insSelectedProject(env));
    check('自动识别提交未显式指定归属项目', posts.length === 1 && posts[0].project_id === '', JSON.stringify(posts[0] || {}));
    check('归档区内容变为 p2 的内容',
      env.registry.get('view-inspiration').innerHTML.includes('第二个项目缺陷')
      && !env.registry.get('view-inspiration').innerHTML.includes('默认项目缺陷'));
    const afterSwitchHtml = env.registry.get('view-inspiration').innerHTML;
    const hintSel = /<select[^>]*id="insHint"[^>]*>([\s\S]*?)<\/select>/.exec(afterSwitchHtml);
    check('切换项目后灵感输入已清空且 hint 回到自动识别',
      env.registry.get('insText') && env.registry.get('insText').value === ''
      && !!hintSel && hintSel[1].includes('value="">自动识别（按项目名称与内容匹配）')
      && !hintSel[1].includes(' selected>'));

    fire(env, 'input', { target: { id: 'insText', value: '第一个项目：也有一个缺陷' } });
    clickInsSubmit(env);
    const switchedBackP1 = await waitFor(() => insSelectedProject(env) === 'p1', 4000);
    await sleep(40);
    check('连续提到不同项目，归档区再次切回 p1', switchedBackP1 && posts.length === 2, insSelectedProject(env));
    check('归档区内容变为 p1 的内容',
      env.registry.get('view-inspiration').innerHTML.includes('默认项目缺陷')
      && !env.registry.get('view-inspiration').innerHTML.includes('第二个项目缺陷'));

    fire(env, 'input', { target: { id: 'insText', value: '两个项目都有问题' } });
    clickInsSubmit(env);
    const mixedPicked = await waitFor(() => insSelectedProject(env) === 'p2', 4000);
    check('一条灵感跨多个项目时定位到条目最多的项目', mixedPicked, insSelectedProject(env));

    fire(env, 'change', { target: { id: 'insHint', value: 'p1' } });
    fire(env, 'input', { target: { id: 'insText', value: '手动指定归属项目的话' } });
    clickInsSubmit(env);
    const manualPicked = await waitFor(() => insSelectedProject(env) === 'p1', 4000);
    check('手动指定归属项目仍然优先于自动识别', manualPicked && posts.length === 4 && posts[3].project_id === 'p1');
    check('自动识别切换测试无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }
  {
    globalErrors.length = 0;
    const aiInfo = { available: true, channel: 'dsh', provider: 'deepseek', model: 'mock-model', label: 'DSH · mock', reason: '' };
    const route = (u, init) => {
      if (u === '/api/inspirations' && init && init.method === 'POST') {
        return { status: 422, data: { ok: false, error: 'AI 归类结果无效：第 1 项无法匹配现有项目（project_id=）' } };
      }
      if (u.startsWith('/api/inspirations')) return { data: { ok: true, data: { records: [], ai: aiInfo } } };
      if (u.startsWith('/api/notes')) return { data: { ok: true, data: [] } };
      return defaultRoute(u);
    };
    const env = makeEnv({ search: '?view=inspiration', route });
    run(env);
    await waitFor(() => env.registry.get('insProject'), 4000);
    fire(env, 'input', { target: { id: 'insText', value: '今天想到一个没提到任何项目的点子' } });
    clickInsSubmit(env);
    await waitFor(() => env.fetchLog.some(u => u === '/api/inspirations'), 4000);
    await sleep(120);
    check('未识别到项目（归类失败）时归档区仍保持默认项目 p1', insSelectedProject(env) === 'p1', insSelectedProject(env));
    check('未识别到项目时没有未处理异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 8. 用户反馈（v2.1）：入口 / 提交 / 失败提示 / 重试 ----------
  console.log('\n── 8. 用户反馈：入口 / 提交 / 失败提示 ──');
  {
    globalErrors.length = 0;
    const fbList = [{ id: 'fb0', content: '已有反馈：任务页筛选后列表会闪一下', source: 'web', created_at: '2026-12-20 12:00:00' }];
    const fbPosts = [];
    let fbFail = false;
    let fbSeq = 1;
    const fbRoute = (u, init) => {
      if (u === '/api/feedback' && init && init.method === 'POST') {
        let b = {};
        try { b = JSON.parse(init.body); } catch (e) { }
        fbPosts.push(b);
        if (fbFail) return { status: 400, data: { ok: false, error: '反馈内容不能超过 2000 个字符' } };
        const row = { id: 'fb' + (++fbSeq), content: b.content, source: b.source || 'web', created_at: '2026-12-21 04:30:00' };
        fbList.unshift(row);
        return { data: { ok: true, data: row } };
      }
      if (u.startsWith('/api/feedback')) return { data: { ok: true, data: { items: fbList.slice(), total: fbList.length } } };
      return defaultRoute(u, init);
    };
    const env = makeEnv({ search: '?view=feedback', route: fbRoute });
    run(env);
    await waitFor(() => { const h = env.registry.get('view-feedback'); return h && h.innerHTML.includes('已有反馈'); }, 4000);
    let html = env.registry.get('view-feedback').innerHTML;
    check('反馈入口：导航含 feedback，视图有输入框 #fbContent 与提交按钮 #btnFbSubmit',
      HTML_SRC.includes('data-view="feedback"') && html.includes('id="fbContent"') && html.includes('id="btnFbSubmit"'));
    check('反馈列表渲染已提交内容与时间', html.includes('已有反馈：任务页筛选后列表会闪一下') && html.includes('2026-12-20 12:00:00'));
    check('反馈正文标记 data-i18n-skip（英文界面不误翻用户内容）', html.includes('fb-item-content') && html.includes('data-i18n-skip'));
    check('内嵌页监听 DSH 顶栏的 pm:open-feedback 并切到反馈视图', APP_SRC.includes("d.type === 'pm:open-feedback'") && APP_SRC.includes("switchView('feedback')"));
    check('DSH 抽屉 hold 的文字判定包含反馈草稿 #fbContent', APP_SRC.includes("document.getElementById('fbContent')") && APP_SRC.includes('state.feedback.draft'));

    const ta = env.registry.get('fbContent');
    ta.value = '  建议增加一个导出按钮  ';
    fire(env, 'input', { target: ta });
    await sleep(20);
    check('输入反馈实时更新字数', env.registry.get('fbCount').textContent === String(ta.value.length), env.registry.get('fbCount').textContent);

    const fbBtn = () => ({ closest: (sel) => (sel === '#btnFbSubmit' ? {} : null) });
    fire(env, 'click', { target: fbBtn(), preventDefault() {} });
    await waitFor(() => fbPosts.length === 1, 3000);
    await sleep(40);
    check('点击提交：POST /api/feedback 携带去空白内容与来源',
      fbPosts.length === 1 && fbPosts[0].content === '建议增加一个导出按钮' && fbPosts[0].source === 'web', JSON.stringify(fbPosts));
    html = env.registry.get('view-feedback').innerHTML;
    check('提交成功后列表立即出现新反馈（时间 + 内容）', html.includes('建议增加一个导出按钮') && html.includes('2026-12-21 04:30:00'));
    check('提交成功后清空输入框', env.registry.get('fbContent').value === '' && /<textarea[^>]*id="fbContent"[^>]*>\s*<\/textarea>/.test(html));
    check('提交成功 toast 提示', env.htmlLog.some(x => x.html.includes('反馈已提交')));

    const ta2 = env.registry.get('fbContent');
    ta2.value = '这条会提交失败';
    fire(env, 'input', { target: ta2 });
    fbFail = true;
    fire(env, 'click', { target: fbBtn(), preventDefault() {} });
    await waitFor(() => fbPosts.length === 2, 3000);
    await sleep(40);
    html = env.registry.get('view-feedback').innerHTML;
    check('提交失败显示明确错误提示（行内 + toast）',
      html.includes('id="fbError"') && html.includes('提交失败：反馈内容不能超过 2000 个字符')
      && env.htmlLog.some(x => x.html.includes('提交失败：反馈内容不能超过 2000 个字符')), html.slice(0, 200));
    check('提交失败保留用户已输入内容（可重试）', html.includes('这条会提交失败'));

    fbFail = false;
    fire(env, 'click', { target: fbBtn(), preventDefault() {} });
    await waitFor(() => fbPosts.length === 3, 3000);
    await sleep(40);
    html = env.registry.get('view-feedback').innerHTML;
    check('失败后重试成功并追加列表', fbPosts.length === 3 && fbPosts[2].content === '这条会提交失败' && html.includes('这条会提交失败') && !html.includes('id="fbError"'));

    fire(env, 'click', { target: fbBtn(), preventDefault() {} });
    await sleep(60);
    check('空内容不发请求且显示明确提示', fbPosts.length === 3 && env.htmlLog.some(x => x.html.includes('反馈内容不能为空')));
    check('反馈视图测试无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 9. 热点项目：激活后持久化，跨标签 / 重载 / 重启恢复 ----------
  console.log('\n── 9. 热点项目：激活后持久化 ──');
  const hotSelected = (env, view, selId) => {
    const host = env.registry.get('view-' + view);
    const html = host ? host.innerHTML : '';
    const m = new RegExp('<select[^>]*id="' + selId + '"[^>]*>([\\s\\S]*?)</select>').exec(html);
    if (!m) return '';
    const sm = /<option value="([^"]*)" selected>/.exec(m[1]);
    return sm ? sm[1] : '';
  };
  {
    globalErrors.length = 0;
    const aiInfo = { available: true, channel: 'dsh', provider: 'deepseek', model: 'mock', label: 'DSH · mock', reason: '' };
    const settingsPosts = [];
    const route = (u, init) => {
      if (u === '/api/inspirations' && init && init.method === 'POST') {
        const body = JSON.parse(init.body);
        const pid = body.project_id ? String(body.project_id) : (String(body.text).indexOf('第二个项目') >= 0 ? 'p2' : 'p1');
        return { data: { ok: true, data: { record: { id: 'hrec1', raw_text: body.text, status: 'done', summary: 's' },
          items: [{ id: 'hi1', inspiration_id: 'hrec1', project_id: pid, kind: 'note', title: '热点归档 ' + pid, detail: 'd', target_id: '' }] } } };
      }
      if (u.startsWith('/api/inspirations')) return { data: { ok: true, data: { records: [], ai: aiInfo } } };
      if (u.startsWith('/api/notes')) return { data: { ok: true, data: [] } };
      if (u === '/api/settings' && init && init.method === 'POST') { settingsPosts.push(JSON.parse(init.body)); return { data: { ok: true, data: SETTINGS } }; }
      return defaultRoute(u, init);
    };
    const env = makeEnv({ search: '?view=inspiration', route });
    run(env);
    await waitFor(() => env.registry.get('insProject'), 4000);
    check('热点项目测试初始选中第一个项目 p1', insSelectedProject(env) === 'p1', insSelectedProject(env));

    fire(env, 'input', { target: { id: 'insText', value: '第二个项目：热点项目持久化测试' } });
    clickInsSubmit(env);
    await waitFor(() => insSelectedProject(env) === 'p2', 4000);
    await sleep(40);
    check('自动识别激活 p2 后归档区切到 p2', insSelectedProject(env) === 'p2', insSelectedProject(env));
    check('激活后 localStorage 写入 pm_hot_project = p2',
      env.sandbox.localStorage.getItem('pm_hot_project') === 'p2', env.sandbox.localStorage.getItem('pm_hot_project'));
    check('激活后服务端 settings 收到 hot_project_id = p2',
      settingsPosts.some((b) => b.hot_project_id === 'p2'), JSON.stringify(settingsPosts));

    // 项目归档区三个分类标签（Bug 追踪 / ToDo 执行 / 备注信息）切换后仍以 p2 为当前项目
    fire(env, 'click', { target: { closest: (sel) => (sel === '[data-ins-tab]' ? { getAttribute: () => 'todo' } : null) }, preventDefault() {} });
    await sleep(30);
    fire(env, 'click', { target: { closest: (sel) => (sel === '[data-ins-tab]' ? { getAttribute: () => 'bug' } : null) }, preventDefault() {} });
    await sleep(30);
    check('切换归档分类标签再返回，仍选中最近激活的 p2', insSelectedProject(env) === 'p2', insSelectedProject(env));

    // 浮窗隐藏会卸载 iframe → 重开等于整页重载：仅带 localStorage 重新跑一次
    const envReload = makeEnv({ search: '?view=inspiration', route, ls: { pm_hot_project: env.sandbox.localStorage.getItem('pm_hot_project') } });
    run(envReload);
    await waitFor(() => envReload.registry.get('insProject'), 4000);
    await waitFor(() => insSelectedProject(envReload) === 'p2', 2000);
    check('重新加载（浮窗隐藏后重开）从 pm_hot_project 恢复 p2', insSelectedProject(envReload) === 'p2', insSelectedProject(envReload));

    // 重新加载 / 重启后 localStorage 的 origin 可能变化：用服务端 settings.hot_project_id 兜底
    const settingsHot = Object.assign({}, SETTINGS, { hot_project_id: 'p2' });
    const bootstrapHot = (u, init) => u.startsWith('/api/bootstrap')
      ? { data: { ok: true, data: { settings: settingsHot, counts: {}, hasProjects: true, themes: [{ id: 'oled', name: '纯黑', dark: true }], cap: { pickFolder: { supported: false } } } } }
      : route(u, init);
    const envRestart = makeEnv({ search: '?view=inspiration', route: bootstrapHot });
    run(envRestart);
    await waitFor(() => envRestart.registry.get('insProject'), 4000);
    await waitFor(() => insSelectedProject(envRestart) === 'p2', 2000);
    check('无 localStorage 时从服务端 hot_project_id 恢复 p2（重生 / 换 origin）',
      insSelectedProject(envRestart) === 'p2', insSelectedProject(envRestart));

    // 热点项目对其它带项目选择的标签（目标队列 / 架构 / 分析）也是默认选中的第一个项目
    for (const [v, selId] of [['queue', 'qProject'], ['architecture', 'archProject'], ['analysis', 'anProject']]) {
      const envTab = makeEnv({ search: '?view=' + v, ls: { pm_hot_project: 'p2' } });
      run(envTab);
      await waitFor(() => envTab.registry.get(selId), 4000);
      check('切换到「' + v + '」标签默认选中热点项目 p2', hotSelected(envTab, v, selId) === 'p2', hotSelected(envTab, v, selId));
      if (v === 'queue') {
        fire(envTab, 'change', { target: { id: 'qProject', value: 'p1' } });
        await sleep(40);
        check('在目标队列手动改项目同样更新热点项目（pm_hot_project = p1）',
          envTab.sandbox.localStorage.getItem('pm_hot_project') === 'p1', envTab.sandbox.localStorage.getItem('pm_hot_project'));
      }
    }

    // 热点项目已不存在（被删除）时回退到第一个项目，不白屏
    const envGone = makeEnv({ search: '?view=inspiration', route, ls: { pm_hot_project: 'deleted-project' } });
    run(envGone);
    await waitFor(() => envGone.registry.get('insProject'), 4000);
    await waitFor(() => insSelectedProject(envGone) === 'p1', 2000);
    check('热点项目已删除时回退到第一个可用项目 p1', insSelectedProject(envGone) === 'p1', insSelectedProject(envGone));

    // 手动在项目归档下拉选择项目也是「激活」：写入热点并持久化
    fire(envGone, 'change', { target: { id: 'insProject', value: 'p2' } });
    await sleep(30);
    check('手动选择归档项目也更新热点项目并持久化',
      envGone.sandbox.localStorage.getItem('pm_hot_project') === 'p2' && insSelectedProject(envGone) === 'p2',
      envGone.sandbox.localStorage.getItem('pm_hot_project') + ' / ' + insSelectedProject(envGone));

    // 手动指定归属项目（hint）同样属于「激活」：文本提到 p2 也按 hint 切到 p1
    fire(envGone, 'change', { target: { id: 'insHint', value: 'p1' } });
    fire(envGone, 'input', { target: { id: 'insText', value: '第二个项目：但有手动指定归属' } });
    clickInsSubmit(envGone);
    await waitFor(() => insSelectedProject(envGone) === 'p1', 4000);
    await sleep(40);
    check('手动指定归属项目成功也把热点项目切到 p1',
      insSelectedProject(envGone) === 'p1' && envGone.sandbox.localStorage.getItem('pm_hot_project') === 'p1',
      insSelectedProject(envGone) + ' / ' + envGone.sandbox.localStorage.getItem('pm_hot_project'));

    // 失败灵感重试成功同样按返回条目的 project_id 激活新的热点项目
    const retryRoute = (u, init) => {
      if (u === '/api/inspirations/badrec/retry' && init && init.method === 'POST') {
        return { data: { ok: true, data: { record: { id: 'badrec', raw_text: '失败记录', status: 'done', summary: 's' },
          items: [{ id: 'hi2', inspiration_id: 'badrec', project_id: 'p2', kind: 'note', title: '重试归档', detail: 'd', target_id: '' }] } } };
      }
      if (u.startsWith('/api/inspirations')) return { data: { ok: true, data: { records: [{ id: 'badrec', raw_text: '失败记录', status: 'failed', error: 'x' }], ai: aiInfo } } };
      if (u.startsWith('/api/notes')) return { data: { ok: true, data: [] } };
      return defaultRoute(u, init);
    };
    const envRetry = makeEnv({ search: '?view=inspiration', route: retryRoute, ls: { pm_hot_project: 'p1' } });
    run(envRetry);
    await waitFor(() => envRetry.registry.get('insProject'), 4000);
    check('重试前热点项目仍为 p1', insSelectedProject(envRetry) === 'p1', insSelectedProject(envRetry));
    fire(envRetry, 'click', { target: { closest: (sel) => (sel === '[data-ins-retry]' ? { getAttribute: () => 'badrec' } : null) }, preventDefault() {} });
    await waitFor(() => insSelectedProject(envRetry) === 'p2', 4000);
    await sleep(40);
    check('重试解析成功也按返回条目激活 p2 并写入热点',
      insSelectedProject(envRetry) === 'p2' && envRetry.sandbox.localStorage.getItem('pm_hot_project') === 'p2',
      insSelectedProject(envRetry) + ' / ' + envRetry.sandbox.localStorage.getItem('pm_hot_project'));
    check('热点项目测试无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }
  // ---------- 10. DSH 中「在 DSH 中执行」：只关任务执行小浮窗，留在灵感捕捉 ----------
  console.log('\n── 10. DSH 执行 bug / todo：只关任务执行面板，年轮浮窗保持打开 ──');
  for (const kind of ['bug', 'todo']) {
    globalErrors.length = 0;
    const task = Object.assign({}, T1, {
      id: kind === 'bug' ? 'tbug' : 'ttodo',
      type: kind === 'bug' ? 'bug' : 'requirement',
      title: kind === 'bug' ? '验收 Bug 提示词' : '验收 ToDo 提示词'
    });
    const aiInfo = { available: true, channel: 'dsh', provider: 'deepseek', model: 'mock', label: 'DSH · mock', reason: '' };
    let env = null;
    const route = (u, init) => {
      const method = (init && init.method) || 'GET';
      if (u === '/api/tasks') return { data: { ok: true, data: [task] } };
      if (u === '/api/tasks/' + task.id) {
        if (method === 'PUT') {
          Object.assign(task, JSON.parse(init.body));
          return { data: { ok: true, data: Object.assign({}, task) } };
        }
        return { data: { ok: true, data: task } };
      }
      if (u.endsWith('/dsh-target')) return { data: { ok: true, data: {
        available: true, prompt: 'PROMPT_' + kind, folderPath: '/tmp/p1',
        workspace: { workspaceId: 'ws-1', path: '/tmp/p1', title: '示例项目' }
      } } };
      if (u.endsWith('/prompt')) return { data: { ok: true, data: { prompt: 'PROMPT_' + kind, style: 'continue' } } };
      if (u.startsWith('/api/inspirations')) return { data: { ok: true, data: { records: [], ai: aiInfo } } };
      if (u.startsWith('/api/notes')) return { data: { ok: true, data: [] } };
      return defaultRoute(u, init);
    };
    let topMessageHandler = null;
    env = makeEnv({
      search: '?view=inspiration', route, dshNested: true, ls: { pm_hot_project: 'p1' },
      onTopMessage: (msg) => { if (topMessageHandler) topMessageHandler(msg); }
    });
    const viewShown = (id) => { const el = env.registry.get(id); return !!el && !el.classList.contains('hide'); };
    topMessageHandler = (msg) => {
      if (!msg || msg.source !== 'projectmonitor' || !msg.requestId) return;
      let reply = null;
      if (msg.type === 'pm:wake-task') {
        reply = { type: 'pm:wake-result', requestId: msg.requestId, ok: true, sessionId: 'sess-' + kind,
          workspaceId: 'ws-1', workspacePath: '/tmp/p1', workspaceTitle: '示例项目', reusedSession: false };
      } else if (msg.type === 'pm:session-status') {
        reply = { type: 'pm:session-status-result', requestId: msg.requestId, ok: true, sessionId: 'sess-' + kind,
          exists: true, running: false, blank: false, updatedAt: 1, title: task.title, lastAgentError: '', promptError: '', openState: '' };
      }
      if (!reply) return;
      setTimeout(() => { fireWindow(env, 'message', { source: env.window.top, data: Object.assign({ source: 'projectmonitor' }, reply) }); }, 0);
    };
    run(env);
    await waitFor(() => env.registry.get('view-inspiration') && env.registry.get('view-inspiration').innerHTML.includes('灵感捕捉'), 4000);
    if (kind === 'todo') {
      fire(env, 'click', { target: { closest: (sel) => (sel === '[data-ins-tab]' ? { getAttribute: () => 'todo' } : null) }, preventDefault() {} });
    }
    const cardShown = await waitFor(() => env.registry.get('view-inspiration').innerHTML.includes(task.title), 4000);
    check(kind + '：灵感捕捉页归档区已渲染对应任务卡片', !!cardShown, env.registry.get('view-inspiration').innerHTML.slice(-200));

    for (let attempt = 1; attempt <= 2; attempt++) {
      fire(env, 'click', { target: { closest: (sel) => (sel === '[data-open-task]' ? { dataset: { openTask: task.id } } : null) }, preventDefault() {} });
      await waitFor(() => env.registry.get('btnDispatch'), 3000);
      const btn = env.registry.get('btnDispatch');
      check(kind + ' #' + attempt + '：任务执行小浮窗已打开', !!btn);
      if (btn) await btn.onclick();
      await sleep(80);
      const dh = env.registry.get('drawerHost');
      const wakePosts = env.topPosted.filter(m => m && m.type === 'pm:wake-task');
      check(kind + ' #' + attempt + '：成功后任务执行小浮窗已关闭', !dh || dh.innerHTML === '');
      check(kind + ' #' + attempt + '：没有发出 pm:collapse-drawer（整个年轮浮窗保持打开）',
        !env.topPosted.some(m => m && m.type === 'pm:collapse-drawer'));
      check(kind + ' #' + attempt + '：界面仍停留在灵感捕捉页',
        viewShown('view-inspiration') && !viewShown('view-tasks'));
      check(kind + ' #' + attempt + '：只发出一次 pm:wake-task', wakePosts.length === attempt);
      check(kind + ' #' + attempt + '：session_id 已回写',
        task.session_id === 'sess-' + kind && task.run_count === attempt, JSON.stringify({ sid: task.session_id, run: task.run_count }));
    }
    check(kind + '：重复执行结果一致，无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 11. 「调整标签顺序」入口：默认仅图标，悬停时图标旁展开文字 ----------
  console.log('\n── 11. 调整标签顺序入口：默认仅图标 + 悬停图标旁展开文字 ──');
  {
    globalErrors.length = 0;
    const sideTag = (HTML_SRC.match(/<button[^>]*id="btnNavOrder"[^>]*>/) || [''])[0];
    const sideBody = (HTML_SRC.match(/<button[^>]*id="btnNavOrder"[^>]*>([\s\S]*?)<\/button>/) || ['', ''])[1];
    check('侧栏入口默认仅图标：文字在 .nav-order-label 内（非 title 浮窗），aria-label 保留',
      !!sideTag && !sideTag.includes('title=') && sideTag.includes('aria-label="调整标签顺序"')
      && sideBody.includes('<svg') && sideBody.includes('<span class="nav-order-label">调整标签顺序</span>'),
      sideTag + ' | ' + sideBody.slice(0, 160));
    check('侧栏入口收起为 36px 图标按钮，悬停时展开整行并显示 .nav-order-label',
      /\.nav-order-btn\s*\{[^}]*width:\s*36px;[^}]*height:\s*36px;/.test(CSS_SRC)
      && /\.nav-order-btn\s+\.nav-order-label\s*\{[^}]*display:\s*none;/.test(CSS_SRC)
      && /\.nav-order-btn:hover[^{]*\{[^}]*width:\s*100%;/.test(CSS_SRC)
      && /\.nav-order-btn:hover\s+\.nav-order-label[^{]*\{[^}]*display:\s*inline;/.test(CSS_SRC));

    const env = makeEnv({ search: '?view=settings' });
    run(env);
    await waitFor(() => { const h = env.registry.get('view-settings'); return h && h.innerHTML.includes('id="btnNavOrder2"'); }, 4000);
    await sleep(80);
    const hostHtml = env.registry.get('view-settings').innerHTML;
    const b2Html = (hostHtml.match(/<button[^>]*id="btnNavOrder2"[^>]*>[\s\S]*?<\/button>/) || [''])[0];
    const b2Tag = (b2Html.match(/^<button[^>]*>/) || [''])[0];
    const b2Inner = b2Html.replace(/^<button[^>]*>/, '').replace(/<\/button>$/, '');
    check('设置页入口默认仅图标：btn-icon + .nav-order-label，不使用 title 浮窗',
      b2Tag.includes('btn-icon') && !b2Tag.includes('title=') && b2Tag.includes('aria-label="调整标签顺序"')
      && b2Inner.includes('<svg') && b2Inner.includes('<span class="nav-order-label">调整标签顺序</span>'),
      b2Tag + ' | ' + b2Inner.slice(0, 160));
    check('设置页入口悬停样式：图标旁展开文字（btn-icon:hover 宽 auto + 显示 label）',
      /#btnNavOrder2\.btn-icon\s+\.nav-order-label\s*\{[^}]*display:\s*none;/.test(CSS_SRC)
      && /#btnNavOrder2\.btn-icon:hover[^{]*\{[^}]*width:\s*auto;/.test(CSS_SRC)
      && /#btnNavOrder2\.btn-icon:hover\s+\.nav-order-label[^{]*\{[^}]*display:\s*inline;/.test(CSS_SRC));

    const b2 = env.registry.get('btnNavOrder2');
    const b2Target = () => ({ closest: (sel) => (sel === '#btnNavOrder2' ? b2 : null) });
    fire(env, 'click', { target: b2Target(), preventDefault() {} });
    await sleep(50);
    check('点击设置页图标仍可进入排序模式（body.nav-ordering）', env.document.body.classList.contains('nav-ordering'));
    check('排序模式设置页按钮显示「完成排序」文字（无 btn-icon / nav-order-label）',
      b2.innerHTML.includes('完成排序') && !b2.innerHTML.includes('nav-order-label') && !b2.classList.contains('btn-icon'));
    fire(env, 'click', { target: b2Target(), preventDefault() {} });
    await sleep(50);
    check('再次点击「完成排序」退出模式：恢复纯图标 + 悬停展开文字，不写 title',
      !env.document.body.classList.contains('nav-ordering') && b2.classList.contains('btn-icon')
      && b2.innerHTML.includes('<svg') && b2.innerHTML.includes('<span class="nav-order-label">调整标签顺序</span>')
      && !b2.title);

    const sideBtn = env.registry.get('btnNavOrder');
    fire(env, 'click', { target: { closest: (sel) => (sel === '#btnNavOrder' ? sideBtn : null) }, preventDefault() {} });
    await sleep(50);
    check('点击侧栏图标仍可进入排序模式', env.document.body.classList.contains('nav-ordering'));
    check('从侧栏图标进入后设置页按钮同步为「完成排序」（btn-icon 已移除）',
      b2.innerHTML.includes('完成排序') && !b2.innerHTML.includes('nav-order-label') && !b2.classList.contains('btn-icon'));
    check('排序入口图标化后无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }
  // ---------- 12. 跟随系统主题：prefers-color-scheme 实时解析，无需刷新 ----------
  console.log('\n── 12. 跟随系统主题（prefers-color-scheme 实时切换）──');
  {
    globalErrors.length = 0;
    let dark = false;
    const mqFns = [];
    const mq = {
      media: '(prefers-color-scheme: dark)',
      get matches() { return dark; },
      addEventListener(type, fn) { if (type === 'change') mqFns.push(fn); },
      removeEventListener() {},
      addListener(fn) { mqFns.push(fn); },
    };
    const themeList = [
      { id: 'perennial', name: '年轮', desc: '深松绿 · 燕麦纸 · 赭金', dark: true, color: '#D9A953' },
      { id: 'light', name: '极简浅色', desc: '白天/投屏', dark: false, color: '#2563EB' },
      { id: 'oled', name: '纯黑', desc: 'OLED 夜间省电', dark: true, color: '#7C5CFF' },
    ];
    const settingsPosts = [];
    const route = (u, init) => {
      if (u.startsWith('/api/bootstrap')) return { data: { ok: true, data: { settings: Object.assign({}, SETTINGS, { theme: 'auto' }), counts: {}, hasProjects: true, themes: themeList, cap: { pickFolder: { supported: false } } } } };
      if (u === '/api/settings' && init && init.method === 'POST') { settingsPosts.push(JSON.parse(init.body)); return { data: { ok: true, data: SETTINGS } }; }
      return defaultRoute(u, init);
    };
    const env = makeEnv({ search: '?view=settings', route, matchMedia: () => mq });
    run(env);
    await waitFor(() => env.registry.get('view-settings') && env.registry.get('view-settings').innerHTML.includes('data-theme-pick="auto"'), 4000);
    await sleep(80);
    const attr = () => env.document.documentElement.attrs['data-theme'];
    const st = () => env.registry.get('view-settings').innerHTML;

    check('设置页出现「跟随系统」主题卡（data-theme-pick="auto"）', st().includes('data-theme-pick="auto"') && st().includes('跟随系统'));
    check('auto + 系统浅色 → data-theme=light', attr() === 'light', attr());
    check('「跟随系统」卡为选中态', /class="theme-card active" data-theme-pick="auto"/.test(st()));
    check('注册了 prefers-color-scheme 的 change 监听', mqFns.length > 0, 'fns=' + mqFns.length);

    dark = true; mqFns.slice().forEach(fn => fn({ matches: true, media: mq.media }));
    await sleep(30);
    check('系统切深色：同一页面内 data-theme 立即变 perennial（未重跑 app.js）', attr() === 'perennial', attr());
    check('系统切深色：弹出「已随系统切换」提示', env.htmlLog.some(x => x.html.includes('已随系统切换到「年轮」主题')));
    check('系统切深色：设置仍保持「跟随系统」选中', /class="theme-card active" data-theme-pick="auto"/.test(st()));

    dark = false; mqFns.slice().forEach(fn => fn({ matches: false, media: mq.media }));
    await sleep(30);
    check('系统切回浅色：data-theme 立即变 light', attr() === 'light', attr());

    const themeTarget = (id) => ({ closest: (sel) => (sel === '[data-theme-pick]' ? { dataset: { themePick: id } } : null) });
    fire(env, 'click', { target: themeTarget('oled'), preventDefault() {} });
    await sleep(80);
    check('点击具体主题卡 → data-theme=oled', attr() === 'oled', attr());
    check('POST /api/settings 保存 theme=oled', settingsPosts.some(p => p.theme === 'oled'), JSON.stringify(settingsPosts));
    check('localStorage pm_theme=oled', env.sandbox.localStorage.getItem('pm_theme') === 'oled');
    dark = true; mqFns.slice().forEach(fn => fn({ matches: true, media: mq.media }));
    await sleep(30);
    check('手动选定的具体主题不受系统深浅切换影响', attr() === 'oled', attr());

    fire(env, 'click', { target: themeTarget('auto'), preventDefault() {} });
    await sleep(80);
    check('点回「跟随系统」→ 立即按当前系统深色解析为 perennial 并保存', attr() === 'perennial' && settingsPosts.some(p => p.theme === 'auto'), attr());
    check('localStorage pm_theme=auto', env.sandbox.localStorage.getItem('pm_theme') === 'auto');

    check('Mermaid 图也按解析后的主题判明暗', APP_SRC.includes('themeIsLight(state.theme)'));
    check('CSS 有「跟随系统」左浅右深预览的样式', /\.theme-preview-auto\s*\{[^}]*linear-gradient/.test(CSS_SRC));

    dark = true;
    const envUrl = makeEnv({ search: '?view=settings&theme=auto', route, matchMedia: () => mq });
    run(envUrl);
    await waitFor(() => envUrl.registry.get('view-settings') && envUrl.registry.get('view-settings').innerHTML.includes('data-theme-pick="auto"'), 4000);
    await sleep(60);
    check('?theme=auto 也跟随系统（深色 → perennial）', envUrl.document.documentElement.attrs['data-theme'] === 'perennial', envUrl.document.documentElement.attrs['data-theme']);

    check('跟随系统主题无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 13. 任务手动归档 + 灵感页查看归档图标入口 ----------
  console.log('\n── 13. 任务手动归档 + 灵感页查看归档 ──');
  {
    globalErrors.length = 0;
    let tasks13 = [
      Object.assign({}, T1, { id: 'a1', title: '活动任务甲', status: 'todo', type: 'requirement', created_at: '2026-12-20 10:00:00', updated_at: '2026-12-20 10:00:00' }),
      Object.assign({}, T1, { id: 'a2', title: '归档任务乙', status: 'archived', type: 'bug', priority: 'P0', created_at: '2026-12-19 10:00:00', updated_at: '2026-12-25 10:00:00', archived_at: '2026-12-25 10:00:00' }),
      Object.assign({}, T1, { id: 'a3', title: '缺陷任务丙', status: 'todo', type: 'bug', priority: 'P2', created_at: '2026-12-21 10:00:00', updated_at: '2026-12-21 10:00:00' })
    ];
    const putLog13 = [];
    const route13 = (u, init) => {
      if (u.startsWith('/api/tasks/') && init && init.method === 'PUT') {
        const id = u.slice('/api/tasks/'.length);
        const body = JSON.parse(init.body || '{}');
        putLog13.push({ id, body });
        const row = tasks13.find(x => x.id === id);
        if (row) Object.assign(row, body, { updated_at: '2026-12-29 11:30:00' });
        return { data: { ok: true, data: row ? Object.assign({}, row) : null } };
      }
      if (u === '/api/tasks') return { data: { ok: true, data: tasks13.map(x => Object.assign({}, x)) } };
      return defaultRoute(u, init);
    };
    const env = makeEnv({ search: '?view=inspiration', route: route13, ls: { pm_hot_project: 'p1' } });
    run(env);
    await waitFor(() => {
      const h = env.registry.get('view-inspiration');
      return h && h.innerHTML.includes('项目归档') && h.innerHTML.includes('活动任务甲');
    }, 4000);
    await sleep(60);
    const insHtml = env.registry.get('view-inspiration').innerHTML;
    check('灵感页项目归档标题栏有可见的查看归档图标入口',
      /id="btnInsArchive"/.test(insHtml) && insHtml.includes('aria-label="查看归档"') && /id="btnInsArchive"[^>]*>[\s\S]*?<svg/.test(insHtml), insHtml.slice(0, 200));
    check('归档入口默认只显示图标与数量，悬停/聚焦在图标旁展开「查看归档」',
      /\.ins-archive-btn\s+\.ins-archive-label\s*\{[^}]*display:\s*none;/.test(CSS_SRC)
      && /\.ins-archive-btn:hover\s+\.ins-archive-label[^{]*\{[^}]*display:\s*inline;/.test(CSS_SRC));
    check('归档入口显示已归档数量 1', insHtml.includes('class="ins-archive-count">1</span>'));
    check('项目归档列表排除已归档任务（归档任务乙不出现，未归档缺陷仍在）',
      !insHtml.includes('归档任务乙') && insHtml.includes('缺陷任务丙'));

    const iconTarget = { closest: (sel) => (sel === '#btnInsArchive' ? env.registry.get('btnInsArchive') : null) };
    fire(env, 'click', { target: iconTarget, preventDefault() {} });
    await sleep(30);
    const modalHtml = env.registry.get('modalHost').innerHTML;
    check('点击归档图标后弹出已归档任务列表',
      modalHtml.includes('已归档任务') && modalHtml.includes('归档任务乙') && modalHtml.includes('示例项目') && modalHtml.includes('恢复到待办'), modalHtml.slice(0, 240));
    check('已归档列表只含归档任务（不含未归档任务）', !modalHtml.includes('活动任务甲') && !modalHtml.includes('缺陷任务丙'));

    const restoreObj = { disabled: false, dataset: { archRestore: 'a2' }, getAttribute: (k) => (k === 'data-arch-restore' ? 'a2' : null) };
    fire(env, 'click', { target: { closest: (sel) => (sel === '[data-arch-restore]' ? restoreObj : null) }, preventDefault() {} });
    await waitFor(() => putLog13.some(x => x.id === 'a2' && x.body.status === 'todo'), 2000);
    await sleep(120);
    check('在归档列表点「恢复」把任务状态改回 todo', putLog13.some(x => x.id === 'a2' && x.body.status === 'todo'), JSON.stringify(putLog13));
    check('恢复后弹出「已恢复到待办」提示', env.htmlLog.some(x => x.html.includes('已恢复到待办')));
    check('恢复后归档列表刷新为空态', env.registry.get('modalHost').innerHTML.includes('还没有已归档的任务'), env.registry.get('modalHost').innerHTML.slice(0, 200));

    let tasks13b = [
      Object.assign({}, T1, { id: 'b1', title: '活动任务甲', status: 'todo', type: 'requirement' }),
      Object.assign({}, T1, { id: 'b2', title: '归档任务乙', status: 'archived', type: 'bug', priority: 'P0', archived_at: '2026-12-25 10:00:00', updated_at: '2026-12-25 10:00:00' }),
      Object.assign({}, T1, { id: 'b3', title: '缺陷任务丙', status: 'todo', type: 'bug', priority: 'P2' })
    ];
    const putLog13b = [];
    const route13b = (u, init) => {
      if (u.startsWith('/api/tasks/') && init && init.method === 'PUT') {
        const id = u.slice('/api/tasks/'.length);
        const body = JSON.parse(init.body || '{}');
        putLog13b.push({ id, body });
        const row = tasks13b.find(x => x.id === id);
        if (row) Object.assign(row, body, { updated_at: '2026-12-29 11:35:00' });
        return { data: { ok: true, data: row ? Object.assign({}, row) : null } };
      }
      if (u === '/api/tasks') return { data: { ok: true, data: tasks13b.map(x => Object.assign({}, x)) } };
      return defaultRoute(u, init);
    };
    const env2 = makeEnv({ search: '?view=tasks', route: route13b, ls: { pm_hot_project: 'p1' } });
    run(env2);
    await waitFor(() => {
      const h = env2.registry.get('view-tasks');
      return h && h.innerHTML.includes('活动任务甲');
    }, 4000);
    await sleep(60);
    const taskHtml = env2.registry.get('view-tasks').innerHTML;
    check('任务看板隐藏已归档任务并提示归档数量', !taskHtml.includes('归档任务乙') && taskHtml.includes('已归档 1 个'), taskHtml.slice(0, 240));
    check('任务卡片上有可见的手动归档操作',
      /data-archive-task="b1"/.test(taskHtml) && taskHtml.includes('title="归档任务"') && taskHtml.includes('aria-label="归档任务"'));

    const archiveBtnObj = { disabled: false, dataset: { archiveTask: 'b1' }, getAttribute: (k) => (k === 'data-archive-task' ? 'b1' : null) };
    const archiveTarget = {
      closest: (sel) => (sel === '[data-archive-task]' ? archiveBtnObj : (sel === '[data-open-task]' ? { dataset: { openTask: 'b1' } } : null))
    };
    fire(env2, 'click', { target: archiveTarget, preventDefault() {} });
    await waitFor(() => putLog13b.some(x => x.id === 'b1' && x.body.status === 'archived'), 2000);
    await sleep(120);
    check('点击任务卡片「归档」→ PUT status=archived', putLog13b.some(x => x.id === 'b1' && x.body.status === 'archived'), JSON.stringify(putLog13b));
    check('归档成功提示可在灵感页查看归档', env2.htmlLog.some(x => x.html.includes('已归档，可在「灵感」页查看归档')));
    check('点击归档按钮不会误打开任务抽屉', !(env2.registry.get('drawerHost').innerHTML || '').includes('id="drawer"'));
    await waitFor(() => !env2.registry.get('view-tasks').innerHTML.includes('活动任务甲'), 2000);
    check('归档后看板刷新：活动任务甲移出，归档数变 2',
      !env2.registry.get('view-tasks').innerHTML.includes('活动任务甲') && env2.registry.get('view-tasks').innerHTML.includes('已归档 2 个'),
      env2.registry.get('view-tasks').innerHTML.slice(0, 200));

    const openTarget = { closest: (sel) => (sel === '[data-open-task]' ? { dataset: { openTask: 'b3' }, getAttribute: (k) => (k === 'data-open-task' ? 'b3' : null) } : null) };
    fire(env2, 'click', { target: openTarget, preventDefault() {} });
    await waitFor(() => !!env2.registry.get('btnArchiveTask'), 2000);
    check('任务详情抽屉提供「归档」按钮', !!env2.registry.get('btnArchiveTask') && env2.registry.get('drawerHost').innerHTML.includes('归档'));
    try { await env2.registry.get('btnArchiveTask').onclick(); } catch (e) { globalErrors.push('archiveDrawer: ' + e.stack); }
    await waitFor(() => putLog13b.some(x => x.id === 'b3' && x.body.status === 'archived'), 2000);
    await sleep(80);
    check('任务抽屉点「归档」→ PUT status=archived 并关闭抽屉',
      putLog13b.some(x => x.id === 'b3' && x.body.status === 'archived') && env2.registry.get('drawerHost').innerHTML === '', JSON.stringify(putLog13b));

    const openArchivedTarget = { closest: (sel) => (sel === '[data-open-task]' ? { dataset: { openTask: 'b2' }, getAttribute: (k) => (k === 'data-open-task' ? 'b2' : null) } : null) };
    fire(env2, 'click', { target: openArchivedTarget, preventDefault() {} });
    await waitFor(() => !!env2.registry.get('btnRestoreTask'), 2000);
    const drawerArchHtml = env2.registry.get('drawerHost').innerHTML;
    check('归档任务详情显示「已归档」并提供「恢复到待办」',
      drawerArchHtml.includes('已归档') && !!env2.registry.get('btnRestoreTask') && !env2.registry.get('btnArchiveTask'), drawerArchHtml.slice(0, 200));
    try { await env2.registry.get('btnRestoreTask').onclick(); } catch (e) { globalErrors.push('restoreDrawer: ' + e.stack); }
    await waitFor(() => putLog13b.some(x => x.id === 'b2' && x.body.status === 'todo'), 2000);
    check('抽屉点「恢复到待办」→ PUT status=todo', putLog13b.some(x => x.id === 'b2' && x.body.status === 'todo'), JSON.stringify(putLog13b));

    tasks13 = [Object.assign({}, T1, { id: 'c1', title: '归档可点任务', status: 'archived', type: 'bug', priority: 'P1', archived_at: '2026-12-28 09:00:00', updated_at: '2026-12-28 09:00:00' })];
    const env3 = makeEnv({ search: '?view=inspiration', route: route13, ls: { pm_hot_project: 'p1' } });
    run(env3);
    await waitFor(() => {
      const h = env3.registry.get('view-inspiration');
      return h && h.innerHTML.includes('项目归档');
    }, 4000);
    await sleep(60);
    fire(env3, 'click', { target: { closest: (sel) => (sel === '#btnInsArchive' ? env3.registry.get('btnInsArchive') : null) }, preventDefault() {} });
    await sleep(30);
    check('归档列表项带打开详情入口 data-arch-open', env3.registry.get('modalHost').innerHTML.includes('data-arch-open="c1"'));
    const archOpenObj = { disabled: false, dataset: { archOpen: 'c1' }, getAttribute: (k) => (k === 'data-arch-open' ? 'c1' : null) };
    fire(env3, 'click', { target: { closest: (sel) => (sel === '[data-arch-open]' ? archOpenObj : null) }, preventDefault() {} });
    await waitFor(() => !!env3.registry.get('btnRestoreTask'), 2000);
    check('点击已归档任务关闭列表弹窗并打开任务抽屉',
      env3.registry.get('modalHost').innerHTML === '' && env3.registry.get('drawerHost').innerHTML.includes('归档可点任务'));
    check('手动归档与查看归档流程无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }
  // ---------- 14. 左下角版本号与更新提示箭头 ----------
  console.log('\n── 14. 左下角版本号与更新提示箭头 ──');
  {
    globalErrors.length = 0;
    const footHtml = (HTML_SRC.match(/<div class="sidebar-foot">([\s\S]*?)<\/aside>/) || ['', ''])[1];
    check('侧栏底部包含版本号节点与默认隐藏的更新箭头',
      footHtml.includes('id="sidebarVersion"') && footHtml.includes('id="sidebarVersionNum"')
      && /class="update-arrow hide"[^>]*id="updateArrow"/.test(footHtml)
      && /<svg[\s\S]*?M12 19V5M5 12l7-7 7 7/.test(footHtml));
    check('原有侧栏底部元素仍在（调整标签顺序 / 完成 / 服务连接状态）',
      footHtml.includes('id="btnNavOrder"') && footHtml.includes('id="btnNavOrderDone"') && footHtml.includes('id="svcStatus"'));
    check('更新箭头使用主题绿色 --ok，且在 macOS 拖拽区允许点击',
      /\.update-arrow\s*\{[^}]*color:\s*var\(--ok\)/.test(CSS_SRC)
      && /\.pm-mac\s+\.sidebar\s+\.sidebar-version\s*\{[^}]*no-drag/.test(CSS_SRC));

    // 无新版本：版本号来自 bootstrap，箭头保持隐藏
    const envNo = makeEnv({ search: '?view=dashboard' });
    run(envNo);
    await waitFor(() => envNo.registry.get('sidebarVersionNum').textContent === '2.0.1', 4000);
    await waitFor(() => envNo.fetchLog.some(x => x.startsWith('/api/update')), 4000);
    await sleep(60);
    check('左下角显示当前客户端版本号（2.0.1）', envNo.registry.get('sidebarVersionNum').textContent === '2.0.1');
    check('无新版本时不显示更新箭头', envNo.registry.get('updateArrow').classList.contains('hide'));
    check('无新版本时更新检查接口被调用、无未处理异常',
      envNo.fetchLog.some(x => x.startsWith('/api/update')) && globalErrors.length === 0, globalErrors[0]);

    // 有新版本：箭头显示且指向下载页
    const routeUpd = (u, init) => {
      if (u.startsWith('/api/update')) return { data: { ok: true, data: { current: '2.0.1', latest: '2.0.2', available: true, checkedAt: '2026-12-29T03:00:00.000Z', error: '', downloadUrl: 'https://dl.davenger.cloud/projennial/' } } };
      return defaultRoute(u, init);
    };
    const envUpd = makeEnv({ search: '?view=dashboard', route: routeUpd });
    run(envUpd);
    await waitFor(() => {
      const a = envUpd.registry.get('updateArrow');
      return a && a.getAttribute('title') && String(a.getAttribute('title')).includes('2.0.2');
    }, 4000);
    await sleep(40);
    const arrowUpd = envUpd.registry.get('updateArrow');
    check('有新版本时显示绿色向上箭头（移除 hide）', !arrowUpd.classList.contains('hide'));
    check('更新箭头可打开下载页并带版本说明',
      arrowUpd.getAttribute('href') === 'https://dl.davenger.cloud/projennial/'
      && String(arrowUpd.getAttribute('title') || '').includes('2.0.2')
      && String(arrowUpd.getAttribute('aria-label') || '').includes('2.0.2'));
    check('有新版本时版本号仍为当前版本 2.0.1', envUpd.registry.get('sidebarVersionNum').textContent === '2.0.1');

    // 更新检查失败：不误报箭头，版本号仍可见
    const routeFail = (u, init) => {
      if (u.startsWith('/api/update')) return { data: { ok: false, error: '网络不可用' } };
      return defaultRoute(u, init);
    };
    const envFail = makeEnv({ search: '?view=dashboard', route: routeFail });
    run(envFail);
    await waitFor(() => envFail.registry.get('sidebarVersionNum').textContent === '2.0.1', 4000);
    await waitFor(() => envFail.fetchLog.some(x => x.startsWith('/api/update')), 4000);
    await sleep(60);
    check('更新检查失败时不显示箭头，版本号仍正常显示',
      envFail.registry.get('updateArrow').classList.contains('hide') && envFail.registry.get('sidebarVersionNum').textContent === '2.0.1');
    check('版本号与更新箭头流程无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 15. 已完成满 3 天自动按归档处理并默认隐藏 ----------
  console.log('\n── 15. 已完成满 3 天自动归档：默认隐藏、可查看 ──');
  {
    globalErrors.length = 0;
    const agoStr = (days) => {
      const d = new Date(Date.now() - days * 86400000);
      const p = n => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    };
    const tasks15 = [
      Object.assign({}, T1, { id: 'x1', title: '未归档缺陷', status: 'todo', type: 'bug', created_at: agoStr(1), updated_at: agoStr(1) }),
      Object.assign({}, T1, { id: 'x2', title: '两天前完成缺陷', status: 'done', type: 'bug', completed_at: agoStr(2), created_at: agoStr(4), updated_at: agoStr(2) }),
      Object.assign({}, T1, { id: 'x3', title: '四天前完成缺陷', status: 'done', type: 'bug', completed_at: agoStr(4), created_at: agoStr(6), updated_at: agoStr(4) }),
      Object.assign({}, T1, { id: 'x4', title: '四天前完成需求', status: 'done', type: 'requirement', completed_at: agoStr(4), created_at: agoStr(6), updated_at: agoStr(4) }),
      Object.assign({}, T1, { id: 'x5', title: '一天前完成需求', status: 'done', type: 'requirement', completed_at: agoStr(1), created_at: agoStr(3), updated_at: agoStr(1) }),
      Object.assign({}, T1, { id: 'x6', title: '已归档缺陷', status: 'archived', type: 'bug', completed_at: agoStr(7), archived_at: agoStr(1), created_at: agoStr(9), updated_at: agoStr(1) })
    ];
    const route15 = (u) => {
      if (u === '/api/tasks') return { data: { ok: true, data: tasks15.map(x => Object.assign({}, x)) } };
      if (u.startsWith('/api/notes')) return { data: { ok: true, data: [] } };
      if (u.startsWith('/api/inspirations')) return { data: { ok: true, data: { records: [], ai: { available: true, label: 'DSH · mock', reason: '' } } } };
      return defaultRoute(u);
    };
    const env15 = makeEnv({ search: '?view=inspiration', route: route15, ls: { pm_hot_project: 'p1' } });
    run(env15);
    await waitFor(() => {
      const h = env15.registry.get('view-inspiration');
      return h && h.innerHTML.includes('项目归档') && h.innerHTML.includes('未归档缺陷');
    }, 4000);
    await sleep(60);
    const ins15 = env15.registry.get('view-inspiration').innerHTML;
    const todoTab15 = { getAttribute: () => 'todo' };
    fire(env15, 'click', { target: { closest: (sel) => (sel === '[data-ins-tab]' ? todoTab15 : null) }, preventDefault() {} });
    await sleep(20);
    const ins15Todo = env15.registry.get('view-inspiration').innerHTML;
    check('默认列表保留未满 3 天的已完成任务（Bug 与 ToDo）',
      ins15.includes('两天前完成缺陷') && ins15Todo.includes('一天前完成需求'));
    check('默认列表隐藏完成满 3 天的已完成任务（含前端兜底）与已归档任务',
      !ins15.includes('四天前完成缺陷') && !ins15Todo.includes('四天前完成需求') && !ins15.includes('已归档缺陷'));
    check('归档标签计数不含已归档 / 满 3 天任务',
      /data-ins-tab="bug">Bug 追踪<span>2<\/span><\/button>/.test(ins15)
      && /data-ins-tab="todo">ToDo 执行<span>1<\/span><\/button>/.test(ins15), ins15.slice(0, 400));
    check('查看归档入口数量包含满 3 天的已完成任务',
      ins15.includes('class="ins-archive-count">3</span>'), ins15.slice(0, 260));
    const icon15 = { closest: (sel) => (sel === '#btnInsArchive' ? env15.registry.get('btnInsArchive') : null) };
    fire(env15, 'click', { target: icon15, preventDefault() {} });
    await sleep(30);
    const modal15 = env15.registry.get('modalHost').innerHTML;
    check('打开归档列表可看到满 3 天与已归档任务，未归档任务不混入',
      modal15.includes('四天前完成缺陷') && modal15.includes('四天前完成需求') && modal15.includes('已归档缺陷')
      && !modal15.includes('未归档缺陷') && !modal15.includes('两天前完成缺陷'));

    const env15b = makeEnv({ search: '?view=tasks', route: route15, ls: { pm_hot_project: 'p1' } });
    run(env15b);
    await waitFor(() => {
      const h = env15b.registry.get('view-tasks');
      return h && h.innerHTML.includes('未归档缺陷');
    }, 4000);
    await sleep(60);
    const thtml15 = env15b.registry.get('view-tasks').innerHTML;
    check('任务看板默认隐藏满 3 天的已完成任务并排除计数',
      !thtml15.includes('四天前完成缺陷') && !thtml15.includes('四天前完成需求')
      && thtml15.includes('两天前完成缺陷') && thtml15.includes('一天前完成需求')
      && /共 3 个任务/.test(thtml15) && thtml15.includes('已归档 3 个'), thtml15.slice(0, 260));
    check('自动归档默认隐藏流程无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }
  // ---------- 16. 项目收藏：卡片按钮切换、收藏栏、选择框置顶、重开后保留 ----------
  console.log('\n── 16. 项目收藏（置顶 + 收藏栏 + 持久化）──');
  {
    globalErrors.length = 0;
    const favProjects16 = [
      Object.assign({}, P1, { favorite: 0 }),
      Object.assign({}, P2, { favorite: 0 })
    ];
    const favPuts16 = [];
    const favRoute16 = (u, init) => {
      if (u.startsWith('/api/bootstrap')) {
        return { data: { ok: true, data: { version: '2.0.1', settings: Object.assign({}, SETTINGS, { hot_project_id: '' }), counts: {}, hasProjects: true, themes: [{ id: 'oled', name: '纯黑', dark: true }], cap: { pickFolder: { supported: false } } } } };
      }
      if (u.startsWith('/api/projects/') && init && init.method === 'PUT') {
        const id = u.split('/')[3];
        const body = JSON.parse(init.body);
        favPuts16.push({ id, body });
        const p = favProjects16.find(x => x.id === id);
        if (p) Object.assign(p, body);
        return { data: { ok: true, data: p } };
      }
      if (u === '/api/projects' && (!init || !init.method || init.method === 'GET')) {
        return { data: { ok: true, data: favProjects16.map(p => Object.assign({}, p)) } };
      }
      return defaultRoute(u, init);
    };
    const envFav16 = makeEnv({ search: '?view=projects', route: favRoute16 });
    run(envFav16);
    await waitFor(() => {
      const h = envFav16.registry.get('view-projects');
      return h && h.innerHTML.includes('data-fav="p1"');
    }, 4000);
    await sleep(60);
    const projHtml16 = () => envFav16.registry.get('view-projects').innerHTML;
    check('项目卡片渲染收藏星标按钮（默认未收藏 aria-pressed=false）',
      projHtml16().includes('fav-btn" data-fav="p1" title="收藏" aria-label="收藏" aria-pressed="false"'));
    check('没有收藏项目时不显示收藏栏', !projHtml16().includes('quick-favs'));
    const favTarget16 = (id) => ({ closest: (sel) => (sel === '[data-fav]' ? { dataset: { fav: id }, getAttribute: () => id } : null) });
    fire(envFav16, 'click', { target: favTarget16('p2'), preventDefault() {} });
    await waitFor(() => projHtml16().includes('quick-favs') && projHtml16().includes('data-fav="p2"'), 4000);
    await sleep(60);
    check('点击收藏：PUT /api/projects/p2 {favorite:1}',
      favPuts16.some(x => x.id === 'p2' && x.body.favorite === 1), JSON.stringify(favPuts16));
    check('收藏后出现专属收藏栏并列出该项目',
      projHtml16().includes('class="glass card quick-favs"')
      && /quick-favs-chip[^>]*href="#proj-p2"[^>]*>第二个项目<\/a>/.test(projHtml16()));
    check('收藏后星标按钮高亮且 aria-pressed=true',
      projHtml16().includes('fav-btn active" data-fav="p2" title="取消收藏" aria-label="取消收藏" aria-pressed="true"'));
    check('收藏成功后 toast 提示项目名', envFav16.htmlLog.some(x => x.html.includes('已收藏：第二个项目')));

    const favSelects16 = [
      ['inspiration', 'insProject'], ['inspiration', 'insHint'], ['queue', 'qProject'],
      ['architecture', 'archProject'], ['analysis', 'anProject'], ['commits', 'fCommitProj']
    ];
    for (const pair16 of favSelects16) {
      const view16 = pair16[0], selId16 = pair16[1];
      const envSel16 = makeEnv({ search: '?view=' + view16, route: favRoute16 });
      run(envSel16);
      let selHtml16 = '';
      const gotSel16 = await waitFor(() => {
        const h = envSel16.registry.get('view-' + view16);
        if (!h) return false;
        const m = new RegExp('<select[^>]*id="' + selId16 + '"[^>]*>([\\s\\S]*?)</select>').exec(h.innerHTML);
        if (!m) return false;
        selHtml16 = m[1];
        return true;
      }, 4000);
      const favIdx16 = selHtml16.search(/<option value="p2"[^>]*>★ 第二个项目<\/option>/);
      const plainIdx16 = selHtml16.search(/<option value="p1"/);
      check('「' + view16 + '」#' + selId16 + ' 把收藏项目置顶并标星，未收藏项目排在其后',
        gotSel16 && favIdx16 >= 0 && plainIdx16 > favIdx16, selHtml16.slice(0, 220));
    }

    fire(envFav16, 'click', { target: favTarget16('p2'), preventDefault() {} });
    await waitFor(() => !projHtml16().includes('quick-favs') && projHtml16().includes('data-fav="p2" title="收藏"'), 4000);
    await sleep(60);
    check('再次点击取消收藏：PUT /api/projects/p2 {favorite:0}',
      favPuts16.some(x => x.id === 'p2' && x.body.favorite === 0), JSON.stringify(favPuts16));
    check('取消收藏后收藏栏消失、星标恢复未选中',
      !projHtml16().includes('quick-favs') && projHtml16().includes('data-fav="p2" title="收藏" aria-label="收藏" aria-pressed="false"'));
    check('取消收藏成功后 toast 提示', envFav16.htmlLog.some(x => x.html.includes('已取消收藏：第二个项目')));

    // 重新打开应用（无 localStorage）：从服务端项目数据恢复收藏栏与选择框置顶
    favProjects16[1].favorite = 1;
    const envReload16 = makeEnv({ search: '?view=projects', route: favRoute16 });
    run(envReload16);
    await waitFor(() => {
      const h = envReload16.registry.get('view-projects');
      return h && h.innerHTML.includes('quick-favs');
    }, 4000);
    await sleep(60);
    const reloadHtml16 = envReload16.registry.get('view-projects').innerHTML;
    check('重新打开应用后收藏状态仍然保留（收藏栏 + 星标高亮）',
      reloadHtml16.includes('quick-favs') && reloadHtml16.includes('fav-btn active" data-fav="p2"'));
    const envReloadSel16 = makeEnv({ search: '?view=queue', route: favRoute16 });
    run(envReloadSel16);
    let reloadSelHtml16 = '';
    await waitFor(() => {
      const h = envReloadSel16.registry.get('view-queue');
      if (!h) return false;
      const m = /<select[^>]*id="qProject"[^>]*>([\s\S]*?)<\/select>/.exec(h.innerHTML);
      if (!m) return false;
      reloadSelHtml16 = m[1];
      return true;
    }, 4000);
    check('重新打开后项目选择框仍将收藏项目置顶',
      /<option value="p2"[^>]*>★ 第二个项目<\/option>/.test(reloadSelHtml16)
      && reloadSelHtml16.search(/<option value="p2"[^>]*>★ 第二个项目<\/option>/) < reloadSelHtml16.search(/<option value="p1"/));
    check('项目收藏测试无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }
  // ---------- 13. 我的工作（个人工作项目管理）----------
  console.log('\n── 13. 我的工作：团队分组 / 推荐 / 快捷安排 ──');
  {
    globalErrors.length = 0;
    const posts = { tasks: [], projects: [], teams: [] };
    const route = (u, init) => {
      const method = (init && init.method) || 'GET';
      if (method !== 'GET' && init && init.body) {
        let body = {};
        try { body = JSON.parse(init.body); } catch (e) { }
        if (method === 'PUT' && u.indexOf('/api/tasks/') === 0) { posts.tasks.push({ url: u, body }); return { data: { ok: true, data: T1 } }; }
        if (method === 'PUT' && u.indexOf('/api/projects/') === 0) { posts.projects.push({ url: u, body }); return { data: { ok: true, data: P1 } }; }
        if (method === 'POST' && u === '/api/teams') {
          posts.teams.push(body);
          return { data: { ok: true, data: { id: 'team2', name: body.name, role: body.role, role_label: '成员', project_count: 0, pending_count: 0 } } };
        }
      }
      return defaultRoute(u, init);
    };
    const env = makeEnv({ search: '?view=work', route });
    run(env);
    await waitFor(() => env.registry.get('view-work') && env.registry.get('view-work').innerHTML.includes('接下来做什么'), 4000);
    await sleep(60);
    const vh = () => (env.registry.get('view-work') || {}).innerHTML || '';
    let html = vh();
    check('我的工作入口与视图容器存在', HTML_SRC.includes('data-view="work"') && HTML_SRC.includes('id="view-work"') && APP_SRC.includes("'work', 'projects'"));
    check('渲染所属团队、项目、待办任务与下一步行动', html.includes('我的工作') && html.includes('核心研发') && html.includes('示例项目') && html.includes('个人工作台任务') && html.includes('继续推进个人工作台') && html.includes('未分组项目'), html.slice(0, 200));
    check('推荐卡片展示排序原因与「怎么做」', html.includes('接下来做什么') && html.includes('已逾期 2 天 · P0 高优先级') && html.includes('怎么做') && html.includes('完成任务目标'));
    check('团队分组展示角色与统计', html.includes('我是负责人') && html.includes('1 个项目') && html.includes('1 项待办'));
    check('任务行提供开始/完成/排到今天/打开操作', html.includes('data-work-status="doing"') && html.includes('data-work-status="done"') && html.includes('data-work-due="today"') && html.includes('data-open-task="t1"'));
    check('项目下一步可编辑并支持从下一步新建任务', html.includes('data-work-next="p1"') && html.includes('data-work-newtask="p1"'));

    const filterTeam = { closest: (sel) => (sel === '[data-work-team-filter]' ? { getAttribute: () => 'team1' } : null) };
    fire(env, 'click', { target: filterTeam, preventDefault() {} });
    await sleep(30);
    check('按团队筛选只显示对应团队', vh().includes('核心研发') && !vh().includes('未分组待办'), vh().slice(0, 120));
    const filterAll = { closest: (sel) => (sel === '[data-work-team-filter]' ? { getAttribute: () => 'all' } : null) };
    fire(env, 'click', { target: filterAll, preventDefault() {} });
    await sleep(30);
    check('切回全部团队恢复未分组项目', vh().includes('未分组待办'));

    const startBtn = { closest: (sel) => (sel === '[data-work-status]' ? { disabled: false, getAttribute: (k) => (k === 'data-work-status' ? 'doing' : (k === 'data-work-task' ? 't1' : null)) } : null) };
    fire(env, 'click', { target: startBtn, preventDefault() {} });
    await waitFor(() => posts.tasks.length === 1, 3000);
    check('点击「开始」更新任务状态为 doing', posts.tasks[0] && posts.tasks[0].url === '/api/tasks/t1' && posts.tasks[0].body.status === 'doing', JSON.stringify(posts.tasks));

    const dueBtn = { closest: (sel) => (sel === '[data-work-due]' ? { disabled: false, getAttribute: (k) => (k === 'data-work-task' ? 't1' : 'today') } : null) };
    fire(env, 'click', { target: dueBtn, preventDefault() {} });
    await waitFor(() => posts.tasks.length === 2, 3000);
    const nowD = new Date();
    const today = nowD.getFullYear() + '-' + String(nowD.getMonth() + 1).padStart(2, '0') + '-' + String(nowD.getDate()).padStart(2, '0');
    check('点击「排到今天」把到期日设为今天', posts.tasks[1] && posts.tasks[1].url === '/api/tasks/t1' && posts.tasks[1].body.due === today, JSON.stringify(posts.tasks[1]) + ' today=' + today);

    env.window.prompt = () => '整理验收清单';
    const nextEl = { closest: (sel) => (sel === '[data-work-next]' ? { getAttribute: () => 'p1' } : null) };
    fire(env, 'click', { target: nextEl, preventDefault() {} });
    await waitFor(() => posts.projects.length === 1, 3000);
    check('点击下一步行动可直接修改并保存', posts.projects[0] && posts.projects[0].url === '/api/projects/p1' && posts.projects[0].body.next_action === '整理验收清单', JSON.stringify(posts.projects));

    const teamsBtn = { closest: (sel) => (sel === '#btnWorkTeams' ? {} : null) };
    fire(env, 'click', { target: teamsBtn, preventDefault() {} });
    await waitFor(() => !!env.registry.get('tm_name'), 3000);
    await sleep(40);
    const modal = env.registry.get('modalHost');
    const modalHtml = (modal && modal.innerHTML) || '';
    check('管理团队弹窗列出团队与项目归属', modalHtml.includes('团队') && modalHtml.includes('核心研发') && modalHtml.includes('项目归属') && !!env.registry.get('tm_name'));
    env.registry.get('tm_name').value = '测试新团队';
    env.registry.get('tm_role').value = 'member';
    env.registry.get('tm_desc').value = '弹窗新增';
    await env.registry.get('tmSave').onclick();
    await waitFor(() => posts.teams.length === 1, 3000);
    check('弹窗保存调用 POST /api/teams 并携带字段', posts.teams.length === 1 && posts.teams[0].name === '测试新团队' && posts.teams[0].role === 'member' && posts.teams[0].description === '弹窗新增', JSON.stringify(posts.teams));

    const openTaskBtn = { closest: (sel) => (sel === '[data-open-task]' ? { dataset: { openTask: 't1' }, getAttribute: () => 't1' } : null) };
    fire(env, 'click', { target: openTaskBtn, preventDefault() {} });
    await waitFor(() => env.registry.get('drawerHost') && env.registry.get('drawerHost').innerHTML.includes('个人工作台任务'), 4000);
    check('从个人工作打开任务执行面板（看怎么做并执行）', env.registry.get('drawerHost') && env.registry.get('drawerHost').innerHTML.includes('提示词'));
    fire(env, 'keydown', { key: 'Escape', target: { id: '' } });
    check('个人工作交互无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }

  console.log('\n── 13c. 灵感页项目归档区多选与批量标记 ──');
  {
    globalErrors.length = 0;
    const mkTask = (id, title, type, status, projectId) => Object.assign({}, T1, {
      id, title, type, status, project_id: projectId || 'p1',
      created_at: '2026-10-1' + (id.slice(-1) || '0') + ' 00:00:00', updated_at: '2026-10-12 00:00:00'
    });
    let tasks = [
      mkTask('b1', '缺陷甲', 'bug', 'todo'),
      mkTask('b2', '缺陷乙', 'bug', 'todo'),
      mkTask('r1', '需求甲', 'requirement', 'todo'),
      mkTask('a1', '归档缺陷', 'bug', 'archived'),
      mkTask('p9', '他项缺陷', 'bug', 'todo', 'p2'),
      mkTask('r9', '他项需求', 'requirement', 'todo', 'p2')
    ];
    const notes = [
      { id: 'n1', project_id: 'p1', title: '备忘甲', content: '备注内容', created_at: '2026-10-12 00:00:00' },
      { id: 'n2', project_id: 'p2', title: '备忘乙', content: '另一条备注', created_at: '2026-10-12 00:00:00' }
    ];
    const putLog = [];
    const cleanSettings = Object.assign({}, SETTINGS, { hot_project_id: '' });
    const route = (u, init) => {
      if (u.startsWith('/api/bootstrap')) return { data: { ok: true, data: { version: '2.0.1', settings: cleanSettings, counts: {}, hasProjects: true, themes: [{ id: 'oled', name: '纯黑', dark: true }], cap: { pickFolder: { supported: false } } } } };
      if (u === '/api/tasks') return { data: { ok: true, data: tasks.map(x => Object.assign({}, x)) } };
      if (u.startsWith('/api/tasks/') && init && init.method === 'PUT') {
        const id = decodeURIComponent(u.slice('/api/tasks/'.length));
        const body = JSON.parse(init.body || '{}');
        putLog.push({ id, body });
        const row = tasks.find(x => x.id === id);
        if (row) Object.assign(row, body, { updated_at: '2026-12-29 11:40:00' });
        return { data: { ok: true, data: row ? Object.assign({}, row) : null } };
      }
      if (u.startsWith('/api/inspirations')) return { data: { ok: true, data: { records: [], ai: { available: true, channel: 'dsh', provider: 'mock', model: 'm', label: 'DSH · mock', reason: '' } } } };
      if (u.startsWith('/api/notes')) return { data: { ok: true, data: notes } };
      return defaultRoute(u, init);
    };
    const env = makeEnv({ search: '?view=inspiration', route, ls: { pm_hot_project: 'p1' } });
    run(env);
    await waitFor(() => env.registry.get('insProject') && env.registry.get('view-inspiration').innerHTML.includes('缺陷甲'), 4000);
    await sleep(60);
    const insHtml = () => (env.registry.get('view-inspiration') || {}).innerHTML || '';
    check('任务卡片带独立复选框且不嵌套在打开任务的按钮里',
      /<label class="insp-task-check" title="选择此任务"><input type="checkbox" data-ins-check="b1"[^>]*><\/label><button type="button" class="insp-card-main" data-open-task="b1"/.test(insHtml()),
      insHtml().slice(0, 400));
    check('复选框只出现在当前分类的未归档任务上',
      insHtml().includes('data-ins-check="b1"') && insHtml().includes('data-ins-check="b2"')
      && !insHtml().includes('data-ins-check="r1"') && !insHtml().includes('data-ins-check="a1"') && !insHtml().includes('data-ins-check="p9"'));
    check('默认未选中：显示全选与计数，不显示批量操作按钮',
      insHtml().includes('id="insSelectAll"') && insHtml().includes('全选') && insHtml().includes('已选 0 / 2')
      && !insHtml().includes('btnInsBatchDoing') && !insHtml().includes('btnInsBatchDone') && !insHtml().includes('btnInsBatchClear'));

    fire(env, 'change', { target: { getAttribute: (k) => (k === 'data-ins-check' ? 'b1' : null), checked: true } });
    check('单选后计数与批量入口出现，选中卡片高亮',
      insHtml().includes('已选 1 / 2') && insHtml().includes('btnInsBatchDoing') && insHtml().includes('btnInsBatchDone')
      && insHtml().includes('id="btnInsBatchClear"') && insHtml().includes('data-ins-check="b1" checked')
      && !insHtml().includes('data-ins-check="b2" checked') && insHtml().includes('is-selected'), insHtml().slice(-500));
    check('部分选中时全选复选框为半选态', env.registry.get('insSelectAll').indeterminate === true);

    fire(env, 'change', { target: { id: 'insSelectAll', checked: true } });
    check('一键全选选中当前列表全部任务',
      insHtml().includes('已选 2 / 2') && insHtml().includes('data-ins-check="b1" checked') && insHtml().includes('data-ins-check="b2" checked')
      && insHtml().includes('id="insSelectAll" checked') && !insHtml().includes('data-ins-check="p9"')
      && env.registry.get('insSelectAll').indeterminate === false);

    fire(env, 'change', { target: { id: 'insSelectAll', checked: false } });
    check('再次点击全选复选框一键取消全选',
      insHtml().includes('已选 0 / 2') && !insHtml().includes('btnInsBatchDoing') && !insHtml().includes('is-selected'));

    fire(env, 'change', { target: { getAttribute: (k) => (k === 'data-ins-check' ? 'b1' : null), checked: true } });
    fire(env, 'click', { target: { closest: (sel) => (sel === '#btnInsBatchClear' ? { disabled: false, dataset: {}, getAttribute: () => null } : null) }, preventDefault() {} });
    check('「取消选择」清空选择并收起批量操作入口', insHtml().includes('已选 0 / 2') && !insHtml().includes('btnInsBatchDoing'));

    fire(env, 'change', { target: { id: 'insSelectAll', checked: true } });
    const doneTarget = { closest: (sel) => (sel === '#btnInsBatchDone' ? { disabled: false, dataset: {}, getAttribute: () => null } : null) };
    fire(env, 'click', { target: doneTarget, preventDefault() {} });
    await waitFor(() => putLog.length === 2 && tasks.find(t => t.id === 'b1').status === 'done' && tasks.find(t => t.id === 'b2').status === 'done', 4000);
    await sleep(120);
    check('批量标记完成只更新所选任务，未选中项不受影响',
      tasks.find(t => t.id === 'b1').status === 'done' && tasks.find(t => t.id === 'b2').status === 'done'
      && tasks.find(t => t.id === 'r1').status === 'todo' && tasks.find(t => t.id === 'a1').status === 'archived'
      && tasks.find(t => t.id === 'p9').status === 'todo' && tasks.find(t => t.id === 'r9').status === 'todo', JSON.stringify(tasks));
    check('批量请求仅提交 status=done', putLog.length === 2 && putLog.every(x => JSON.stringify(x.body) === '{"status":"done"}'), JSON.stringify(putLog));
    check('批量完成后列表刷新为已完成并清空选择',
      insHtml().includes('已选 0 / 2') && !insHtml().includes('btnInsBatchDone') && (insHtml().match(/已完成/g) || []).length >= 2, insHtml().slice(-400));

    fire(env, 'click', { target: { closest: (sel) => (sel === '[data-ins-tab]' ? { getAttribute: () => 'todo' } : null) }, preventDefault() {} });
    check('切到 ToDo 分类只出现该分类未归档任务的复选框',
      insHtml().includes('data-ins-check="r1"') && !insHtml().includes('data-ins-check="b1"') && !insHtml().includes('data-ins-check="r9"'));
    fire(env, 'change', { target: { getAttribute: (k) => (k === 'data-ins-check' ? 'r1' : null), checked: true } });
    putLog.length = 0;
    const doingTarget = { closest: (sel) => (sel === '#btnInsBatchDoing' ? { disabled: false, dataset: {}, getAttribute: () => null } : null) };
    fire(env, 'click', { target: doingTarget, preventDefault() {} });
    await waitFor(() => putLog.length === 1 && tasks.find(t => t.id === 'r1').status === 'doing', 4000);
    await sleep(100);
    check('批量标记进行中只更新所选 ToDo', tasks.find(t => t.id === 'r1').status === 'doing' && tasks.find(t => t.id === 'b1').status === 'done' && tasks.find(t => t.id === 'p9').status === 'todo');
    check('批量标记进行中请求仅提交 status=doing', putLog.length === 1 && putLog[0].id === 'r1' && JSON.stringify(putLog[0].body) === '{"status":"doing"}', JSON.stringify(putLog));
    check('批量标记进行中后列表显示进行中并清空选择', insHtml().includes('已选 0 / 1') && insHtml().includes('进行中') && !insHtml().includes('btnInsBatchDoing'));

    fire(env, 'change', { target: { id: 'insProject', value: 'p2' } });
    check('切换项目清空原项目选择并只显示新项目任务', insHtml().includes('他项需求') && !insHtml().includes('他项缺陷') && insHtml().includes('已选 0 / 1') && !insHtml().includes('缺陷乙'));

    fire(env, 'click', { target: { closest: (sel) => (sel === '[data-ins-tab]' ? { getAttribute: () => 'note' } : null) }, preventDefault() {} });
    check('备注分类不渲染任务复选框与批量栏', insHtml().includes('备忘乙') && !insHtml().includes('data-ins-check=') && !insHtml().includes('insp-bulkbar'));
    check('归档区多选与批量标记无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 17. 甘特图与会议纪要（v2.2）----------
  console.log('\n── 17. 甘特图与会议纪要 ──');
  {
    globalErrors.length = 0;
    const aiInfo = { available: true, channel: 'dsh', provider: 'mock', model: 'mock-model', label: 'DSH · mock-model', reason: '' };
    const gTask = { id: 'g1', project_id: 'p1', title: '接口联调', start_date: '2026-12-28', end_date: '2027-01-08', progress: '40', status: 'doing', note: '', source: 'meeting', source_meeting_id: 'm1', sort_order: 1, created_at: '2026-12-28 10:00:00', updated_at: '2026-12-28 10:00:00' };
    const beforeSnap = { title: '接口联调', start_date: '2026-12-28', end_date: '2027-01-08', progress: '40', status: 'doing', note: '' };
    const afterSnap = { title: '接口联调', start_date: '2026-12-28', end_date: '2027-01-15', progress: '60', status: 'doing', note: '' };
    const gChange = { id: 'gc1', project_id: 'p1', task_id: 'g1', task_title: '接口联调', source: 'meeting', meeting_id: 'm1', change_id: 'mc1', action: 'update', before_json: JSON.stringify(beforeSnap), after_json: JSON.stringify(afterSnap), summary: '调整任务「接口联调」：结束日期 2027-01-08 → 2027-01-15；进度 40% → 60%', created_at: '2026-12-29 09:00:00' };
    const beforeSnap2 = { title: '接口联调', start_date: '2026-12-28', end_date: '2027-01-08', progress: '20', status: 'doing', note: '' };
    const afterSnap2 = { title: '接口联调', start_date: '2026-12-28', end_date: '2027-01-08', progress: '40', status: 'doing', note: '' };
    const gChange2 = { id: 'gc2', project_id: 'p1', task_id: 'g1', task_title: '接口联调', source: 'manual', meeting_id: '', change_id: '', action: 'update', before_json: JSON.stringify(beforeSnap2), after_json: JSON.stringify(afterSnap2), summary: '调整任务「接口联调」：进度 20% → 40%', created_at: '2026-12-28 18:00:00' };
    const mChange1 = { id: 'mc1', meeting_id: 'm1', project_id: 'p1', action: 'update', task_id: 'g1', title: '接口联调', start_date: '', end_date: '2027-01-15', progress: '60', status: '', note: '', reason: '联调顺延一周', evidence: '联调从 1 月 8 日顺延到 1 月 15 日', state: 'proposed', applied_at: '', result_task_id: '', target_exists: true, target_title: '接口联调' };
    const mChange2 = { id: 'mc2', meeting_id: 'm1', project_id: 'p1', action: 'create', task_id: '', title: '性能压测', start_date: '2027-01-20', end_date: '2027-01-24', progress: '0', status: 'todo', note: '', reason: '新增压测', evidence: '新增压测任务', state: 'proposed', applied_at: '', result_task_id: '', target_exists: true, target_title: '性能压测' };
    const m1 = { id: 'm1', project_id: 'p1', title: '第 12 次项目周会', meeting_date: '2026-12-28', attendees: '张三、李四', source_name: '周会.md', raw_text: '登录评审通过；接口联调从 1 月 8 日顺延到 1 月 15 日；新增性能压测任务。', status: 'done', summary: '确认登录模块评审通过，联调顺延一周并新增压测任务', channel: 'dsh', provider: 'mock', model: 'mock-model', error: '', applied_at: '', created_at: '2026-12-28 20:00:00', updated_at: '2026-12-28 20:00:00', items: [ { id: 'mi1', meeting_id: 'm1', project_id: 'p1', kind: 'progress', title: '登录模块评审通过', detail: '登录模块评审通过', evidence: '登录评审通过' }, { id: 'mi2', meeting_id: 'm1', project_id: 'p1', kind: 'plan_change', title: '联调顺延一周', detail: '接口联调顺延到 1 月 15 日', evidence: '联调从 1 月 8 日顺延到 1 月 15 日' } ], changes: [mChange1, mChange2] };
    const state = { meetings: [m1], task: gTask };
    const posts = { meetings: [], apply: [], gantt: [] };
    const route = (u, init) => {
      const method = (init && init.method) || 'GET';
      if (method === 'POST' && u === '/api/meetings') {
        const body = JSON.parse(init.body);
        posts.meetings.push(body);
        const m2 = { id: 'm2', project_id: body.project_id, title: body.title, meeting_date: body.meeting_date, attendees: body.attendees || '', source_name: body.source_name, raw_text: body.text, status: 'done', summary: '新纪要摘要', channel: 'dsh', provider: 'mock', model: 'mock-model', error: '', applied_at: '', created_at: '2026-12-29 09:30:00', updated_at: '2026-12-29 09:30:00', items: [{ id: 'mi3', meeting_id: 'm2', project_id: body.project_id, kind: 'progress', title: '联调完成', detail: '接口联调完成', evidence: body.text }], changes: [] };
        state.meetings.unshift(m2);
        return { data: { ok: true, data: { record: m2, items: m2.items, changes: [] } } };
      }
      if (method === 'POST' && u === '/api/meetings/m1/apply') {
        const body = JSON.parse(init.body);
        posts.apply.push(body);
        state.meetings = state.meetings.map(m => m.id === 'm1' ? Object.assign({}, m, { status: 'applied', applied_at: '2026-12-29 10:00:00', changes: m.changes.map(c => body.change_ids.indexOf(c.id) >= 0 ? Object.assign({}, c, { state: 'applied', applied_at: '2026-12-29 10:00:00' }) : c) }) : m);
        state.task = Object.assign({}, state.task, { end_date: '2027-01-15', progress: '60' });
        return { data: { ok: true, data: { applied: body.change_ids.length, meeting: state.meetings[1], changes: state.meetings[1].changes } } };
      }
      if (method === 'POST' && u === '/api/gantt/tasks') {
        const body = JSON.parse(init.body);
        posts.gantt.push(body);
        return { data: { ok: true, data: { task: Object.assign({}, state.task, { id: 'g2', title: body.title }), change: null } } };
      }
      if (u.startsWith('/api/gantt')) return { data: { ok: true, data: { tasks: [state.task], changes: [gChange, gChange2] } } };
      if (u.startsWith('/api/meetings')) return { data: { ok: true, data: { records: state.meetings, ai: aiInfo } } };
      if (u.startsWith('/api/notes')) return { data: { ok: true, data: [] } };
      if (u.startsWith('/api/tasks')) return { data: { ok: true, data: [T1] } };
      return defaultRoute(u, init);
    };
    const env = makeEnv({ search: '?view=gantt', route, ls: { pm_hot_project: 'p1' } });
    run(env);
    await waitFor(() => env.registry.get('view-gantt') && env.registry.get('view-gantt').innerHTML.includes('接口联调'), 4000);
    await sleep(60);
    const gh = () => (env.registry.get('view-gantt') || {}).innerHTML || '';
    let html = gh();
    check('甘特图入口存在且默认可渲染', HTML_SRC.includes('data-view="gantt"') && HTML_SRC.includes('id="view-gantt"') && html.includes('planProject') && html.includes('接口联调'));
    check('甘特图按任务日期与进度渲染时间条', html.includes('gantt-bar gantt-bar-doing') && html.includes('width:40%') && html.includes('2026-12-28 → 2027-01-08') && html.includes('来自会议'));
    check('甘特图页显示三个子页签与任务数', html.includes('data-plan-tab="chart"') && html.includes('data-plan-tab="meetings"') && html.includes('data-plan-tab="changes"') && html.includes('任务（1）'));

    const clickAdd = { closest: (sel) => (sel === '#btnGanttAdd' ? { disabled: false } : null) };
    fire(env, 'click', { target: clickAdd, preventDefault() {} });
    await sleep(30);
    check('点击新增任务出现甘特任务表单', gh().includes('id="ganttTitle"') && gh().includes('id="ganttStart"') && gh().includes('btnGanttSave'));
    env.registry.get('ganttTitle').value = '性能压测';
    env.registry.get('ganttStart').value = '2027-01-20';
    env.registry.get('ganttEnd').value = '2027-01-24';
    env.registry.get('ganttProgress').value = '10';
    env.registry.get('ganttStatus').value = 'todo';
    env.registry.get('ganttNote').value = '手动新增';
    const clickSave = { closest: (sel) => (sel === '#btnGanttSave' ? { disabled: false } : null) };
    fire(env, 'click', { target: clickSave, preventDefault() {} });
    await waitFor(() => posts.gantt.length === 1, 3000);
    await sleep(40);
    check('保存甘特任务 POST 携带项目与排期字段',
      posts.gantt.length === 1 && posts.gantt[0].project_id === 'p1' && posts.gantt[0].title === '性能压测' && posts.gantt[0].start_date === '2027-01-20' && posts.gantt[0].end_date === '2027-01-24' && posts.gantt[0].progress === 10 && posts.gantt[0].status === 'todo',
      JSON.stringify(posts.gantt[0] || {}));

    const clickMeetTab = { closest: (sel) => (sel === '[data-plan-tab]' ? { getAttribute: () => 'meetings' } : null) };
    fire(env, 'click', { target: clickMeetTab, preventDefault() {} });
    await sleep(30);
    html = gh();
    check('会议纪要页签显示录入/导入区与 AI 状态',
      html.includes('录入或导入会议纪要') && html.includes('id="meetText"') && html.includes('id="meetFile"') && html.includes('btnMeetImport') && html.includes('DSH · mock-model'));
    check('会议纪要展示提炼结论（进展/计划变更）与依据',
      html.includes('第 12 次项目周会') && html.includes('关键结论（2）') && html.includes('登录模块评审通过') && html.includes('联调顺延一周') && html.includes('依据：联调从 1 月 8 日顺延到 1 月 15 日'));
    check('会议纪要展示甘特图变更建议与前后对比',
      html.includes('甘特图变更建议（2）') && html.includes('data-meet-change="mc1"') && html.includes('data-meet-change="mc2"') && html.includes('结束日期') && html.includes('2027-01-08 → 2027-01-15') && html.includes('新增任务') && html.includes('应用所选变更'));

    const draftText = '确认接口联调完成，启动性能压测。';
    fire(env, 'input', { target: { id: 'meetTitle', value: '第 13 次周会' } });
    fire(env, 'input', { target: { id: 'meetText', value: draftText } });
    await sleep(20);
    check('会议纪要输入同步草稿到 localStorage 与字数',
      !!env.sandbox.localStorage.getItem('pm_meet_draft') && env.sandbox.localStorage.getItem('pm_meet_draft').includes('确认接口联调完成') && env.registry.get('meetCount') && env.registry.get('meetCount').textContent === draftText.length + ' / 30000',
      (env.registry.get('meetCount') || {}).textContent);

    fire(env, 'input', { target: { id: 'meetTitle', value: '' } });
    env.sandbox.FileReader = function FileReaderStub() {
      this.readAsText = (file) => { this.result = file.__text; if (typeof this.onload === 'function') this.onload(); };
    };
    fire(env, 'change', { target: { id: 'meetFile', files: [{ name: '周会纪要.md', __text: '# 周会\n登录评审通过，联调顺延一周。\n' }] } });
    await sleep(30);
    html = gh();
    check('导入 .md 纪要填入正文并记录来源文件名与默认标题',
      html.includes('登录评审通过，联调顺延一周。') && html.includes('来源：周会纪要.md') && html.includes('value="周会纪要"'),
      html.slice(0, 160));
    check('导入后仍可编辑且草稿同步保存', env.sandbox.localStorage.getItem('pm_meet_draft').includes('周会纪要.md'));

    const clickSubmit = { closest: (sel) => (sel === '#btnMeetSubmit' ? { disabled: false } : null) };
    fire(env, 'click', { target: clickSubmit, preventDefault() {} });
    await waitFor(() => posts.meetings.length === 1, 3000);
    await sleep(80);
    const mp = posts.meetings[0] || {};
    check('提交会议纪要 POST 携带项目、标题与正文',
      mp.project_id === 'p1' && mp.title === '周会纪要' && mp.text.includes('登录评审通过') && mp.source_name === '周会纪要.md' && !!mp.meeting_date,
      JSON.stringify(mp).slice(0, 220));
    check('提炼成功后清空草稿并展示新纪要', !env.sandbox.localStorage.getItem('pm_meet_draft') && gh().includes('新纪要摘要') && gh().includes('周会纪要'));

    fire(env, 'change', { target: { id: '', getAttribute: (k) => (k === 'data-meet-change' ? 'mc1' : (k === 'data-meet-id' ? 'm1' : null)), checked: false } });
    await sleep(30);
    html = gh();
    check('取消勾选变更建议后按钮计数变为 1 / 2',
      html.includes('已选 1 / 2 项') && !/data-meet-change="mc1"[^>]*checked/.test(html) && /data-meet-change="mc2"[^>]*checked/.test(html),
      (html.match(/已选[^<]*/) || [''])[0]);

    const clickApply = { closest: (sel) => (sel === '[data-meet-apply]' ? { disabled: false, getAttribute: (k) => (k === 'data-meet-apply' ? 'm1' : null) } : null) };
    fire(env, 'click', { target: clickApply, preventDefault() {} });
    await waitFor(() => posts.apply.length === 1, 3000);
    await sleep(80);
    check('应用所选变更只提交已勾选的 change_ids', posts.apply.length === 1 && JSON.stringify(posts.apply[0].change_ids) === JSON.stringify(['mc2']), JSON.stringify(posts.apply[0] || {}));
    check('应用后会议展示已应用与时间', gh().includes('应用时间：2026-12-29 10:00:00') && gh().includes('已应用'));

    const clickChartTab = { closest: (sel) => (sel === '[data-plan-tab]' ? { getAttribute: () => 'chart' } : null) };
    fire(env, 'click', { target: clickChartTab, preventDefault() {} });
    await sleep(30);
    html = gh();
    check('应用后甘特图任务日期与进度同步更新', html.includes('gantt-bar-fill" style="width:60%') && html.includes('2026-12-28 → 2027-01-15') && html.includes('60%'));

    const clickChangesTab = { closest: (sel) => (sel === '[data-plan-tab]' ? { getAttribute: () => 'changes' } : null) };
    fire(env, 'click', { target: clickChangesTab, preventDefault() {} });
    await sleep(30);
    html = gh();
    check('变更记录展示会议来源与前后对比',
      html.includes('变更记录') && html.includes('会议纪要') && html.includes('查看会议：第 12 次项目周会') && html.includes('结束日期') && html.includes('2027-01-08 → 2027-01-15') && html.includes('查看变更前后快照'));
    check('变更记录区分手动调整并保留变化明细', html.includes('手动调整') && html.includes('20% → 40%'));
    const clickGoMeet = { closest: (sel) => (sel === '[data-plan-goto-meeting]' ? { disabled: false, getAttribute: () => 'm1' } : null) };
    fire(env, 'click', { target: clickGoMeet, preventDefault() {} });
    await sleep(30);
    check('从变更记录可跳回对应会议纪要', gh().includes('录入或导入会议纪要') && gh().includes('第 12 次项目周会') && gh().includes('周会纪要'));
    check('甘特图与会议纪要交互无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }
  // ---------- 17. 项目选择框排序：最近编辑 / 最热门 / 名称升降序 + 持久化 ----------
  console.log('\n── 17. 项目选择框排序（四种方式 + 持久化）──');
  {
    globalErrors.length = 0;
    const SP17 = (id, name, edited, hot) => Object.assign({}, P1, {
      id, name, favorite: 0, hot_score: hot, last_edited_at: edited,
      last_commit_at: edited, recent_files: []
    });
    const sortProjects17 = [
      SP17('sa', 'Alpha3', '2026-12-25 10:00:00', 10),
      SP17('sb', 'Alpha10', '2026-12-21 10:00:00', 40),
      SP17('sc', 'Beta2', '2026-12-27 10:00:00', 20),
      SP17('sd', 'Gamma1', '2026-12-23 10:00:00', 30)
    ];
    const settingsPosts17 = [];
    const sortRoute17 = (u, init) => {
      if (u === '/api/settings' && init && init.method === 'POST') {
        settingsPosts17.push(JSON.parse(init.body));
        return { data: { ok: true, data: SETTINGS } };
      }
      if (u === '/api/projects' && (!init || !init.method || init.method === 'GET')) {
        return { data: { ok: true, data: sortProjects17.map(p => Object.assign({}, p)) } };
      }
      if (u.startsWith('/api/projects/')) {
        if (u.endsWith('/architecture')) return { data: { ok: true, data: { record: null, mdPreview: { fileCount: 0, totalBytes: 0, truncated: false, files: [] } } } };
        if (u.endsWith('/analysis')) return { data: { ok: true, data: { record: null, ctxPreview: { manifests: [], docs: [], manifestCount: 0, docCount: 0 } } } };
        return { data: { ok: true, data: null } };
      }
      return defaultRoute(u, init);
    };
    const optionIds17 = (env, view, selId) => {
      const host = env.registry.get('view-' + view);
      const html = host ? host.innerHTML : '';
      const m = new RegExp('<select[^>]*id="' + selId + '"[^>]*>([\\s\\S]*?)</select>').exec(html);
      if (!m) return [];
      const ids = []; const re = /<option value="([^"]*)"/g; let x;
      while ((x = re.exec(m[1]))) ids.push(x[1]);
      return ids;
    };
    const env17 = makeEnv({ search: '?view=inspiration', route: sortRoute17 });
    run(env17);
    await waitFor(() => env17.registry.get('insProject'), 4000);
    await waitFor(() => optionIds17(env17, 'inspiration', 'insProject').length === 4, 3000);
    const sortSelHtml17 = () => {
      const host = env17.registry.get('view-inspiration');
      const html = host ? host.innerHTML : '';
      const m = /<select[^>]*id="insProjectSort"[^>]*>([\s\S]*?)<\/select>/.exec(html);
      return m ? m[1] : '';
    };
    const sortTxt17 = sortSelHtml17();
    check('项目选择框旁提供排序切换入口', !!sortTxt17);
    check('排序入口包含四种方式（最近编辑 / 最热门 / 名称升序 / 名称降序）',
      sortTxt17.includes('按最近编辑') && sortTxt17.includes('按最热门') && sortTxt17.includes('按名称升序') && sortTxt17.includes('按名称降序'), sortTxt17);
    check('默认按最近编辑排序（最新在前）', optionIds17(env17, 'inspiration', 'insProject').join(',') === 'sc,sa,sd,sb', optionIds17(env17, 'inspiration', 'insProject').join(','));
    check('默认排序下拉选中「按最近编辑」', /<option value="recent" selected>/.test(sortTxt17), sortTxt17);
    check('切换排序前当前归档项目保持选中', /<option value="sa" selected>Alpha3<\/option>/.test(env17.registry.get('view-inspiration').innerHTML));
    fire(env17, 'change', { target: { id: 'insProjectSort', value: 'hot' } });
    await sleep(40);
    check('切换「按最热门」后按 hot_score 降序', optionIds17(env17, 'inspiration', 'insProject').join(',') === 'sb,sd,sc,sa', optionIds17(env17, 'inspiration', 'insProject').join(','));
    check('切换排序写入 localStorage pm_project_sort=hot', env17.sandbox.localStorage.getItem('pm_project_sort') === 'hot', env17.sandbox.localStorage.getItem('pm_project_sort'));
    check('切换排序同步写入服务端 settings.project_sort=hot', settingsPosts17.some(b => b.project_sort === 'hot'), JSON.stringify(settingsPosts17));
    check('切换排序后当前选中项目不变（仍为 sa）', /<option value="sa" selected>Alpha3<\/option>/.test(env17.registry.get('view-inspiration').innerHTML));
    fire(env17, 'change', { target: { id: 'insProjectSort', value: 'name_asc' } });
    await sleep(40);
    check('切换「按名称升序」后按自然序号（Alpha3 在 Alpha10 前）', optionIds17(env17, 'inspiration', 'insProject').join(',') === 'sa,sb,sc,sd', optionIds17(env17, 'inspiration', 'insProject').join(','));
    fire(env17, 'change', { target: { id: 'insProjectSort', value: 'name_desc' } });
    await sleep(40);
    check('切换「按名称降序」后顺序反转', optionIds17(env17, 'inspiration', 'insProject').join(',') === 'sd,sc,sb,sa', optionIds17(env17, 'inspiration', 'insProject').join(','));
    check('排序下拉保持当前选中值「按名称降序」', /<option value="name_desc" selected>/.test(sortSelHtml17()), sortSelHtml17());
    for (const trio17 of [['queue', 'qProject', 'qProjectSort'], ['architecture', 'archProject', 'archProjectSort'], ['analysis', 'anProject', 'anProjectSort']]) {
      const view17 = trio17[0], selId17 = trio17[1], sortId17 = trio17[2];
      const envView17 = makeEnv({ search: '?view=' + view17, route: sortRoute17, ls: { pm_project_sort: 'name_desc' } });
      run(envView17);
      await waitFor(() => envView17.registry.get(selId17), 4000);
      await waitFor(() => optionIds17(envView17, view17, selId17).length === 4, 3000);
      check('「' + view17 + '」项目选择框读取已保存排序并按名称降序', optionIds17(envView17, view17, selId17).join(',') === 'sd,sc,sb,sa', optionIds17(envView17, view17, selId17).join(','));
      const h17 = envView17.registry.get('view-' + view17).innerHTML;
      const sm17 = new RegExp('<select[^>]*id="' + sortId17 + '"[^>]*>([\\s\\S]*?)</select>').exec(h17);
      check('「' + view17 + '」提供排序切换入口且选中「按名称降序」', !!sm17 && /<option value="name_desc" selected>/.test(sm17[1]));
    }
    const envReloadSort17 = makeEnv({ search: '?view=inspiration', route: sortRoute17, ls: { pm_project_sort: 'hot' } });
    run(envReloadSort17);
    await waitFor(() => optionIds17(envReloadSort17, 'inspiration', 'insProject').length === 4, 4000);
    check('重新打开后从 localStorage 恢复排序选择并按最热门排列', optionIds17(envReloadSort17, 'inspiration', 'insProject').join(',') === 'sb,sd,sc,sa', optionIds17(envReloadSort17, 'inspiration', 'insProject').join(','));
    const reloadSortHtml17 = /<select[^>]*id="insProjectSort"[^>]*>([\s\S]*?)<\/select>/.exec(envReloadSort17.registry.get('view-inspiration').innerHTML);
    check('重新打开后排序下拉仍选中「按最热门」', !!reloadSortHtml17 && /<option value="hot" selected>/.test(reloadSortHtml17[1]));
    const settingsSort17 = Object.assign({}, SETTINGS, { project_sort: 'name_asc' });
    const bootstrapSort17 = (u, init) => u.startsWith('/api/bootstrap')
      ? { data: { ok: true, data: { settings: settingsSort17, counts: {}, hasProjects: true, themes: [{ id: 'oled', name: '纯黑', dark: true }], cap: { pickFolder: { supported: false } } } } }
      : sortRoute17(u, init);
    const envServerSort17 = makeEnv({ search: '?view=queue', route: bootstrapSort17 });
    run(envServerSort17);
    await waitFor(() => optionIds17(envServerSort17, 'queue', 'qProject').length === 4, 4000);
    check('无 localStorage 时从服务端 settings.project_sort 恢复（name_asc）', optionIds17(envServerSort17, 'queue', 'qProject').join(',') === 'sa,sb,sc,sd', optionIds17(envServerSort17, 'queue', 'qProject').join(','));
    const recentProjects17 = [
      Object.assign({}, P1, { id: 'r1', name: 'R1', last_commit_at: '2026-12-01 10:00:00', recent_files: [{ path: 'a', mtime: '2026-12-28 10:00:00' }] }),
      Object.assign({}, P1, { id: 'r2', name: 'R2', last_commit_at: '2026-12-26 10:00:00', recent_files: [] }),
      Object.assign({}, P1, { id: 'r3', name: 'R3', last_commit_at: '', recent_files: [], updated_at: '2026-12-20 10:00:00' })
    ];
    const recentRoute17 = (u, init) => {
      if (u === '/api/projects' && (!init || !init.method || init.method === 'GET')) {
        return { data: { ok: true, data: recentProjects17.map(p => Object.assign({}, p)) } };
      }
      return sortRoute17(u, init);
    };
    const envRecent17 = makeEnv({ search: '?view=queue', route: recentRoute17, ls: { pm_project_sort: 'recent' } });
    run(envRecent17);
    await waitFor(() => optionIds17(envRecent17, 'queue', 'qProject').length === 3, 4000);
    check('按最近编辑取最近提交与改动文件 mtime 最大值（无信号回退 updated_at）',
      optionIds17(envRecent17, 'queue', 'qProject').join(',') === 'r1,r2,r3', optionIds17(envRecent17, 'queue', 'qProject').join(','));
    check('项目排序测试无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }

  // ---------- 17b. 甘特图 · 项目规划进展与问题（v2.2）----------
  console.log('\n── 17b. 甘特图 · 项目规划进展与问题 ──');
  {
    globalErrors.length = 0;
    const planState = {
      tasks: [
        { id: 't2', project_id: 'p1', title: '核心任务', status: 'doing', priority: 'P0', start_date: '2026-12-20', due: '2026-12-31', goal: '把核心功能交付', created_at: '2026-12-18 09:00:00' },
        { id: 't3', project_id: 'p1', title: '已归档任务不应出现', status: 'archived', priority: 'P2', due: '2026-12-10', created_at: '2026-12-01 09:00:00' }
      ],
      items: [
        { id: 'gm1', project_id: 'p1', kind: 'milestone', title: '里程碑 Alpha', detail: '阶段交付', start_date: '2026-12-25', end_date: '2026-12-26', status: 'doing', severity: '', owner: '张三', created_at: '2026-12-20 10:00:00', updated_at: '2026-12-20 10:00:00' },
        { id: 'gi1', project_id: 'p1', kind: 'issue', title: '接口联调阻塞', detail: '等待上游提供测试账号', start_date: '2026-12-26', end_date: '2026-12-30', status: 'open', severity: 'high', owner: '李四', created_at: '2026-12-26 10:00:00', updated_at: '2026-12-26 10:00:00' }
      ]
    };
    const planPosts = { post: [], put: [] };
    const route = (u, init) => {
      const method = (init && init.method) || 'GET';
      if (u.startsWith('/api/gantt-items')) {
        if (method === 'POST') {
          const body = JSON.parse(init.body);
          planPosts.post.push(body);
          const row = Object.assign({ id: 'gi2', created_at: '2026-12-29 11:30:00', updated_at: '2026-12-29 11:30:00' }, body);
          planState.items.push(row);
          return { data: { ok: true, data: row } };
        }
        if (method === 'PUT') {
          const body = JSON.parse(init.body);
          planPosts.put.push({ url: u, body });
          const id = u.split('/').pop();
          const row = planState.items.find(x => x.id === id);
          if (row) Object.assign(row, body);
          return { data: { ok: true, data: row || body } };
        }
        const items = planState.items;
        return { data: { ok: true, data: { project_id: 'p1', tasks: planState.tasks, items: items, milestones: items.filter(x => x.kind === 'milestone'), issues: items.filter(x => x.kind === 'issue'), today: '2026-12-29' } } };
      }
      if (u.startsWith('/api/gantt')) return { data: { ok: true, data: { tasks: [], changes: [] } } };
      if (u.startsWith('/api/meetings')) return { data: { ok: true, data: { records: [], ai: { available: true, channel: 'dsh', provider: 'mock', model: 'mock-model', label: 'DSH · mock', reason: '' } } } };
      if (u.startsWith('/api/tasks')) return { data: { ok: true, data: planState.tasks.filter(t => t.status !== 'archived') } };
      return defaultRoute(u, init);
    };
    const env = makeEnv({ search: '?view=gantt', route: route, ls: { pm_hot_project: 'p1' } });
    run(env);
    await waitFor(() => { const h = env.registry.get('view-gantt'); return h && h.innerHTML.includes('项目规划进展与问题'); }, 4000);
    await sleep(60);
    const gh = () => (env.registry.get('view-gantt') || {}).innerHTML || '';
    let html = gh();
    check('甘特图视图渲染「项目规划进展与问题」面板与成员可见说明',
      html.includes('项目规划进展与问题') && html.includes('成员可见：数据保存在服务端') && html.includes('当前遇到的问题') && html.includes('复制进展摘要'));
    check('时间轴展示任务 / 里程碑 / 问题三类条目与状态标记',
      html.includes('核心任务') && html.includes('里程碑 Alpha') && html.includes('接口联调阻塞') &&
      html.includes('gboard-bar doing') && html.includes('gboard-ms doing') && html.includes('gboard-issue-mark high') &&
      html.includes('gboard-days') && html.includes('gboard-months') && html.includes('gboard-today-line'));
    check('任务行打开任务抽屉并可进入排期编辑，已归档任务不进入甘特图',
      html.includes('data-open-task="t2"') && html.includes('data-gplan-task-edit="t2"') && !html.includes('已归档任务不应出现'));
    check('问题区显示严重度 / 负责人 / 描述与快捷操作',
      html.includes('严重度 高') && html.includes('负责人：李四') && html.includes('等待上游提供测试账号') && html.includes('data-gplan-resolve="gi1"') && html.includes('data-gplan-del="gi1"'));
    check('里程碑区显示状态 / 负责人 / 说明',
      html.includes('阶段交付') && html.includes('负责人：张三') && html.includes('data-gplan-done="gm1"'));

    // 标记问题：打开弹窗并保存
    const newIssue = { closest: (sel) => (sel === '[data-gplan-new]' ? { getAttribute: () => 'issue' } : null) };
    fire(env, 'click', { target: newIssue, preventDefault() {} });
    await sleep(20);
    let mh = (env.registry.get('modalHost') || {}).innerHTML || '';
    check('点击「标记问题」打开问题弹窗（含严重度与发现日期）', mh.includes('id="gi_title"') && mh.includes('id="gi_sev"') && mh.includes('id="gi_start"') && mh.includes('发现日期 *'));
    env.registry.get('gi_title').value = '上线前发现回归缺陷';
    env.registry.get('gi_start').value = '2026-12-29';
    env.registry.get('gi_end').value = '2027-01-03';
    env.registry.get('gi_status').value = 'open';
    env.registry.get('gi_sev').value = 'medium';
    env.registry.get('gi_owner').value = '王五';
    env.registry.get('gi_detail').value = '登录流程偶发失败';
    await env.registry.get('giSave').onclick();
    await sleep(60);
    const pb = planPosts.post[0] || {};
    check('保存问题 POST /api/gantt-items 携带完整字段',
      planPosts.post.length === 1 && pb.kind === 'issue' && pb.project_id === 'p1' && pb.title === '上线前发现回归缺陷' && pb.start_date === '2026-12-29' && pb.end_date === '2027-01-03' && pb.status === 'open' && pb.severity === 'medium' && pb.owner === '王五' && pb.detail === '登录流程偶发失败',
      JSON.stringify(pb));
    await waitFor(() => gh().includes('上线前发现回归缺陷'), 3000);
    html = gh();
    check('保存后刷新甘特图并显示新问题', html.includes('上线前发现回归缺陷') && html.includes('data-gplan-edit="gi2"'), html.slice(-200));

    // 里程碑弹窗字段（新建里程碑）
    const newMs = { closest: (sel) => (sel === '[data-gplan-new]' ? { getAttribute: () => 'milestone' } : null) };
    fire(env, 'click', { target: newMs, preventDefault() {} });
    await sleep(20);
    mh = (env.registry.get('modalHost') || {}).innerHTML || '';
    check('点击「新建里程碑」打开里程碑弹窗（无严重度字段）', mh.includes('里程碑标题 *') && mh.includes('里程碑日期 *') && !mh.includes('id="gi_sev"'));
    fire(env, 'click', { target: { closest: (sel) => (sel === '#giCancel' ? { disabled: false } : null) }, preventDefault() {} });
    await sleep(10);
    env.registry.get('giCancel').onclick();
    await sleep(10);

    // 问题快捷标记已解决
    const resolveTarget = { closest: (sel) => (sel === '[data-gplan-resolve]' ? { getAttribute: () => 'gi1' } : null) };
    fire(env, 'click', { target: resolveTarget, preventDefault() {} });
    await waitFor(() => planPosts.put.length === 1, 3000);
    await sleep(30);
    check('标记已解决 PUT /api/gantt-items/gi1 { status: resolved }',
      planPosts.put[0] && planPosts.put[0].url === '/api/gantt-items/gi1' && planPosts.put[0].body.status === 'resolved', JSON.stringify(planPosts.put[0] || {}));

    // 任务「排期」复用任务编辑弹窗并带出计划开始日
    const taskEditTarget = { closest: (sel) => (sel === '[data-gplan-task-edit]' ? { getAttribute: () => 't2' } : null) };
    fire(env, 'click', { target: taskEditTarget, preventDefault() {} });
    await sleep(20);
    mh = (env.registry.get('modalHost') || {}).innerHTML || '';
    check('点击任务「排期」打开任务编辑弹窗并回填计划开始日', mh.includes('id="t_start"') && mh.includes('value="2026-12-20"') && mh.includes('编辑任务'));
    check('甘特图规划面板交互无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }

  console.log('\n==============================================');
  // ---------- 18. 项目状态咨询（v2.2）：入口 / 提问 / 四类回答 / 历史 ----------
  console.log('\n── 18. 项目状态咨询 ──');
  {
    globalErrors.length = 0;
    const asks = [];
    let askFail = false;
    const CONSULT_RESULT = {
      question: '这个项目目前的进展如何？',
      lang: 'zh',
      overview: false,
      focus: ['progress'],
      focus_labels: ['进展'],
      project: { id: 'p1', name: '示例项目', priority: 'P0', status: 'active', status_label: '进行中', health: 88, health_label: '健康', goal: '目标', next_action: '继续', matched_by: 'requested' },
      answer: '关于「示例项目」的进展：健康度 88（健康） · 任务完成 1/2 · 最近提交于 今天。',
      sections: [
        { key: 'progress', title: '进展', headline: '健康度 88（健康） · 任务完成 1/2', focus: true, empty: false, points: [{ level: 'info', text: '任务：共 2 项，已完成 1 项' }] },
        { key: 'blockers', title: '阻力点', headline: '当前未发现明确阻力点', focus: false, empty: true, points: [{ level: 'info', text: '没有处于阻塞或逾期状态的任务' }] },
        { key: 'milestones', title: '里程碑', headline: '下一个里程碑：发布 v2.2（2026-12-31，还剩 2 天）', focus: false, empty: false, points: [{ level: 'info', text: '2026-12-31 · 发布 v2.2（P0，还剩 2 天）' }] },
        { key: 'risks', title: '潜在风险', headline: '发现 1 个潜在风险，优先关注：示例风险点', focus: false, empty: false, points: [{ level: 'mid', text: '示例风险点' }] }
      ],
      sources: [
        { key: 'project', label: '项目档案', detail: '更新于 2026-12-29 09:00:00' },
        { key: 'scan', label: '最近扫描', detail: '扫描于 2026-12-29 09:00:00' }
      ],
      counts: { tasks: 2, done: 1, open: 1, blocked: 0, overdue: 0, commits: 1, scans: 1, queue: 0, analysis_risks: 0, blockers: 0, risks: 1, upcoming_milestones: 1 },
      generated_at: '2026-12-29 11:00:00'
    };
    const consultRoute = (u, init) => {
      if (u.startsWith('/api/bootstrap')) {
        return { data: { ok: true, data: { version: '2.0.1', settings: Object.assign({}, SETTINGS, { hot_project_id: '' }), counts: {}, hasProjects: true, themes: [{ id: 'oled', name: '纯黑', dark: true }], cap: { pickFolder: { supported: false } } } } };
      }
      if (u === '/api/consult' && init && init.method === 'POST') {
        let b = {};
        try { b = JSON.parse(init.body); } catch (e) { }
        asks.push(b);
        if (askFail) return { status: 500, data: { ok: false, error: '服务暂时不可用' } };
        return { data: { ok: true, data: Object.assign({}, CONSULT_RESULT, { question: b.question, lang: b.lang, answer: '回答：' + b.question }) } };
      }
      return defaultRoute(u, init);
    };
    const env = makeEnv({ search: '?view=consult', route: consultRoute });
    run(env);
    await waitFor(() => env.registry.get('view-consult') && env.registry.get('view-consult').innerHTML.includes('项目状态咨询'), 4000);
    let html = env.registry.get('view-consult').innerHTML;
    check('咨询入口：侧栏与底部 Tab 均含 consult，视图容器存在', HTML_SRC.includes('data-view="consult"') && (HTML_SRC.match(/data-view="consult"/g) || []).length >= 2 && HTML_SRC.includes('id="view-consult"'));
    check('咨询页渲染标题、问题输入框与项目选择', html.includes('项目状态咨询') && html.includes('id="consultInput"') && html.includes('id="consultProject"'));
    check('咨询页渲染提交按钮与 5 个快捷提问', html.includes('id="btnConsultAsk"') && (html.match(/data-consult-ask=/g) || []).length === 5);
    check('尚未提问时显示四类问题引导（进展 / 阻力点 / 里程碑 / 潜在风险）', html.includes('四类问题，一次看清') && html.includes('健康度、任务完成情况') && html.includes('项目分析结论与派生风险提示'));
    check('输入框 maxlength=500 且初始项目为第一个项目', /<textarea[^>]*id="consultInput"[^>]*maxlength="500"/.test(html) && /<option value="p1" selected>/.test(html));
    const ta = env.registry.get('consultInput');
    ta.value = '这个项目目前的进展如何？';
    fire(env, 'input', { target: ta });
    await sleep(20);
    check('输入问题同步字数计数', env.registry.get('consultCount').textContent === '12 / 500', env.registry.get('consultCount').textContent);
    const askBtn = () => ({ closest: (sel) => (sel === '#btnConsultAsk' ? {} : null) });
    fire(env, 'click', { target: askBtn(), preventDefault() {} });
    await waitFor(() => asks.length === 1, 3000);
    await sleep(40);
    check('点击开始咨询 POST /api/consult 携带问题 / 项目 / 语言',
      asks[0].question === '这个项目目前的进展如何？' && asks[0].project_id === 'p1' && asks[0].lang === 'zh', JSON.stringify(asks[0]));
    html = env.registry.get('view-consult').innerHTML;
    check('回答卡展示直接回答与项目名', html.includes('consult-answer') && html.includes('回答：这个项目目前的进展如何？') && html.includes('示例项目'));
    check('回答卡展示四个主题章节与焦点标记', ['进展', '阻力点', '里程碑', '潜在风险'].every(t => html.includes(t)) && html.includes('is-focus') && html.includes('本次关注'));
    check('回答卡展示风险等级与数据依据', html.includes('示例风险点') && html.includes('数据依据') && html.includes('项目档案') && html.includes('最近扫描'));
    check('回答内容标记 data-i18n-skip（英文界面不误翻服务端已本地化的回答）', html.includes('class="glass consult-answer" data-i18n-skip="1"'));
    check('成功后写入最近咨询历史（localStorage）', (() => { try { const arr = JSON.parse(env.sandbox.localStorage.getItem('pm_consult_history')); return Array.isArray(arr) && arr.length === 1 && arr[0].question === '这个项目目前的进展如何？' && arr[0].result.answer.includes('回答：'); } catch (e) { return false; } })());
    check('页面渲染最近咨询列表与清空按钮', html.includes('最近咨询') && html.includes('btnConsultClearHistory') && html.includes('data-consult-open="0"'));
    check('提交成功后 toast 提示', env.htmlLog.some(x => x.html.includes('已生成项目状态回答')));
    const quick = { closest: (sel) => (sel === '[data-consult-ask]' ? { getAttribute: () => '有哪些潜在风险？' } : null) };
    fire(env, 'click', { target: quick, preventDefault() {} });
    await waitFor(() => asks.length === 2, 3000);
    await sleep(30);
    check('点击快捷提问直接提交对应问题', asks[1] && asks[1].question === '有哪些潜在风险？', JSON.stringify(asks[1] || {}));
    fire(env, 'change', { target: { id: 'consultProject', value: 'p2' } });
    await sleep(30);
    html = env.registry.get('view-consult').innerHTML;
    check('切换项目后清空当前回答并记住热点项目', !html.includes('consult-answer') && env.sandbox.localStorage.getItem('pm_hot_project') === 'p2', env.sandbox.localStorage.getItem('pm_hot_project'));
    const historyRaw = env.sandbox.localStorage.getItem('pm_consult_history');
    const envReload = makeEnv({ search: '?view=consult', route: consultRoute, ls: { pm_consult_history: historyRaw } });
    run(envReload);
    await waitFor(() => envReload.registry.get('view-consult') && envReload.registry.get('view-consult').innerHTML.includes('最近咨询'), 4000);
    html = envReload.registry.get('view-consult').innerHTML;
    check('重新加载后从 localStorage 恢复咨询历史', html.includes('data-consult-open="0"') && html.includes('这个项目目前的进展如何？'));
    const openBtn = { closest: (sel) => (sel === '[data-consult-open]' ? { getAttribute: () => '0' } : null) };
    fire(envReload, 'click', { target: openBtn, preventDefault() {} });
    await sleep(30);
    check('点击历史记录回看旧回答', envReload.registry.get('view-consult').innerHTML.includes('consult-answer') && envReload.registry.get('view-consult').innerHTML.includes('回答：'));
    const clearTarget = { closest: (sel) => (sel === '#btnConsultClearHistory' ? {} : null) };
    fire(envReload, 'click', { target: clearTarget, preventDefault() {} });
    await sleep(30);
    check('点击清空记录清除历史与 localStorage', envReload.sandbox.localStorage.getItem('pm_consult_history') === null && !envReload.registry.get('view-consult').innerHTML.includes('btnConsultClearHistory'));
    const before = asks.length;
    fire(env, 'input', { target: { id: 'consultInput', value: '' } });
    await sleep(10);
    fire(env, 'click', { target: askBtn(), preventDefault() {} });
    await sleep(40);
    check('空问题不发请求且给出提示', asks.length === before && env.htmlLog.some(x => x.html.includes('请先输入你想咨询的问题')));
    askFail = true;
    const ta2 = env.registry.get('consultInput');
    ta2.value = '这次会失败的问题';
    fire(env, 'input', { target: ta2 });
    fire(env, 'click', { target: askBtn(), preventDefault() {} });
    await waitFor(() => asks.length === before + 1, 3000);
    await sleep(40);
    html = env.registry.get('view-consult').innerHTML;
    check('接口失败显示行内错误并保留输入', html.includes('id="consultError"') && html.includes('咨询失败：服务暂时不可用') && html.includes('这次会失败的问题'));
    check('咨询视图测试无未处理异常', globalErrors.length === 0, globalErrors[0]);
  }

  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (failures.length) console.log('失败：\n  - ' + failures.join('\n  - '));
  console.log('==============================================');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('HARNESS_FAILED', e); process.exit(2); });
