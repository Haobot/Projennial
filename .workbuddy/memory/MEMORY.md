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

## 已踩坑
- store.append 并发场景不去重 → 必须用 dedupeKey 选项按稳定 id 去重
- URL 参数直跳视图时 .hide 切换需要走 switchView，不能直接 refreshAll
- 渲染函数之间严禁互调，必须通过统一 refreshAll 入口单向调度（铁律 9）