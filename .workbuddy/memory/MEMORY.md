# MEMORY · 项目长期笔记（ProjectMonitor）

## 项目定位
本地多项目管理控制台，集中追踪 AI 编码项目的进展，解决「项目零散、进度遗忘、多工具切换后失焦」问题。

## 架构核心
- **零依赖 Node 本地服务**（仅用 http/fs/path/child_process），只监听 127.0.0.1
- **CSV 原子写 + 自动备份**（30 分钟节流，每表最多 50 份）
- **液态玻璃前端**：6 主题（默认纯黑 oled），全内联 SVG，零 CDN
- **三类文件协同**：docs/*.md（设计）→ data/*.csv（运行数据）→ server+web/*.js（实现）

## 重要约定
- data/*.csv 默认不入库（含本机绝对路径，隐私风险），.gitignore 里有解除方法
- config.local.json 不入库（API Key）
- API Key 前端返回时打码
- 扫描器对被扫描项目严格只读
- 默认派发通道 manual（零风险），cli/api 需显式配置

## Harness 元层
- ProjectMonitor 只做编排/上下文/提示词，执行交给本机 Harness
- 已接入：claude / codebuddy / kimi / codex / zcode（智谱，0.16.5）
- Zcode 任务模型 = 会话：`~/.zcode/v2/tasks-index.sqlite` 的 `tasks` 表，task_id 即 `sess_<uuid>`
  - 顶层 CLI 会话 100% 出现在 Zcode GUI 任务列表（实测 69 个 exec session，54 在表里，其余是 subagent）
  - PM 传 `--cwd` → 任务按项目工作区归类
  - 可用 `--target` 写目标、`--resume` 续跑、`--json` 拿 session_id
  - ⚠️ `--max-turns` help 有但解析不认，别用
- DeepSeek 无 CLI，走 api 通道 + OpenAI 兼容接口

## 已踩坑
- store.append 并发场景不去重 → 必须用 dedupeKey 选项按稳定 id 去重
- URL 参数直跳视图时 .hide 切换需要走 switchView，不能直接 refreshAll
- 渲染函数之间严禁互调，必须通过统一 refreshAll 入口单向调度（铁律 9）
- Windows 子进程超时：child.kill 只杀外壳，孙进程持 stdout → close 永不触发 → 必须 killTree
- 后台服务禁止用管道启动（`node server.js | head`）→ 管道关闭致 EPIPE → 表现为 health 正常但 bootstrap 永久挂起；一律重定向到日志文件
- store.js 改 SCHEMA 后**必须重启服务**才生效（模块级常量，无热加载）
- zcode CLI 的 `--max-turns` help 有但解析不认，别用
- Windows 子进程超时：child.kill 只杀外壳，孙进程持 stdout → close 永不触发 → 必须 killTree