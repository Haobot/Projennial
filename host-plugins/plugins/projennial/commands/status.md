---
description: 用年轮看当前项目的近况（目标、下一步、健康度、待办）
argument-hint: "[项目名或 project_id]"
---

用 Projennial · 年轮 的 MCP 工具查看当前项目。$ARGUMENTS 非空时把它当作项目名或 project_id；为空时先调用 projennial_project_get（path 传当前工作目录）。

先调用 projennial_status。年轮实例未运行时，告诉用户怎么启动，不要继续编造。
若找到项目：用 4～6 行总结 —— 项目名、目标、下一步、健康度、最近扫描结论、未完成待办中最优先的 3 条（带任务 id）。
