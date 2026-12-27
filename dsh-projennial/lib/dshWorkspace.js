/**
 * dshWorkspace.js —— 把 Projennial 的项目目录映射到 DSH 工作区（仅宿主侧使用）。
 *
 * DSH 的工作区是「一个已存在目录」的注册项；Projennial 的项目只有 folder_path。
 * 在 DSH 插件进程里解析时：
 *   1. 先用真实路径展开符号链接/联接点（例如 NAS 路径指向真实开发目录）；
 *   2. 优先匹配路径完全相同的工作区；
 *   3. 没有完全匹配时，选「包含该项目目录」的最近一层工作区 —— 项目是某个仓库工作区的
 *      子目录时，不应再注册一个嵌套工作区；
 *   4. 都没有时返回 null，由 DSH 窗口桥用项目路径调用 workspaces.create 注册新工作区。
 */
import fs from 'node:fs';

/**
 * 读取一个工作区的默认主目录，兼容 DSH 0.3 与 0.4+：
 *   - 0.3 及更早：Workspace.path 直接是目录；
 *   - 0.4 起：Workspace.path 被移除，目录在工作区拥有的默认环境里，
 *     通过 ctx.workspaceRegistry.environments.mainDirectory(defaultEnvironmentId) 读取。
 */
function workspaceDirectory(registry, workspace) {
  if (!workspace) return '';
  if (typeof workspace.path === 'string' && workspace.path) return workspace.path;
  const environments = registry && registry.environments;
  if (workspace.defaultEnvironmentId && environments && typeof environments.mainDirectory === 'function') {
    try { return String(environments.mainDirectory(workspace.defaultEnvironmentId) || ''); } catch (e) { return ''; }
  }
  return '';
}

/** 统一斜杠 / 盘符大小写 / 末尾分隔符，便于比较路径（不用于展示）。 */
function pathKey(p, platform = process.platform) {
  let s = String(p == null ? '' : p).trim().replace(/\//g, '\\');
  while (s.length > 1 && s.endsWith('\\')) s = s.slice(0, -1);
  return platform === 'win32' ? s.toLowerCase() : s;
}

/**
 * 在一组工作区里为目录找归属：完全相同优先，否则取路径最长的包含者（最近祖先）。
 * @param {string} folderPath 已解析过的真实目录（或用于纯函数测试的普通路径）
 * @param {Array<{workspaceId:string,path:string,title?:string}>} workspaces
 * @param {string} [platform]
 * @returns {{workspace: object, match: 'exact'|'ancestor'}|null}
 */
export function matchWorkspace(folderPath, workspaces, platform = process.platform) {
  const target = pathKey(folderPath, platform);
  if (!target) return null;
  const items = Array.isArray(workspaces) ? workspaces : [];
  for (const workspace of items) {
    if (workspace && pathKey(workspace.path, platform) === target) return { workspace, match: 'exact' };
  }
  let best = null;
  let bestLen = -1;
  for (const workspace of items) {
    if (!workspace) continue;
    const base = pathKey(workspace.path, platform);
    if (!base) continue;
    const prefix = base.endsWith('\\') ? base : base + '\\';
    if (target.startsWith(prefix) && base.length > bestLen) { best = workspace; bestLen = base.length; }
  }
  return best ? { workspace: best, match: 'ancestor' } : null;
}

/**
 * 造一个「项目目录 → DSH 工作区」解析器，绑定当前 DSH 宿主的 workspaceRegistry。
 * 每次调用实时读取注册表，不缓存（窗口打开期间工作区可增删）。
 * 返回的 available=false 表示当前宿主没有可用的 DSH 工作区服务；
 * error 非空表示目录不可用等可读原因。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function createWorkspaceResolver(ctx) {
  return function resolveDshWorkspace(folderPath) {
    const raw = String(folderPath == null ? '' : folderPath).trim();
    if (!raw) return { available: true, workspace: null, match: '', folderRealPath: '', error: '项目未配置文件夹路径' };
    let real = '';
    try {
      real = fs.realpathSync(raw);
      if (!fs.statSync(real).isDirectory()) {
        return { available: true, workspace: null, match: '', folderRealPath: '', error: '项目文件夹路径不是目录：' + raw };
      }
    } catch (e) {
      return { available: true, workspace: null, match: '', folderRealPath: '', error: '项目文件夹路径不存在或无法访问：' + raw };
    }
    let registry = null;
    try { registry = ctx && typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : undefined; } catch (e) { registry = null; }
    if (!registry || typeof registry.list !== 'function') {
      return { available: false, workspace: null, match: '', folderRealPath: real, error: 'DSH 工作区服务不可用' };
    }
    try {
      const items = registry.list().map((w) => ({
        workspaceId: String(w.id),
        path: workspaceDirectory(registry, w),
        title: String(w.title || '')
      }));
      const hit = matchWorkspace(real, items);
      return {
        available: true,
        workspace: hit ? hit.workspace : null,
        match: hit ? hit.match : '',
        folderRealPath: real,
        error: ''
      };
    } catch (e) {
      return { available: true, workspace: null, match: '', folderRealPath: real, error: '读取 DSH 工作区失败：' + String((e && e.message) || e) };
    }
  };
}
