---
description: 接手项目前，用年轮把目标、下一步与待办背景读一遍
argument-hint: "[项目名或 project_id]"
---

用 Projennial · 年轮 给这个项目做一份「接手简报」，$ARGUMENTS 是可选的项目名或 project_id。

步骤：
1. projennial_project_get 读项目简报（可用 path 传当前工作目录）。
2. 如有需要，用 projennial_queue 看目标队列，用 projennial_notes 看备注。
3. 输出：目标 / 下一步 / 未完成待办（含 id） / 最近提交 / 风险或未验证点 —— 只列年轮里能看到的证据，不要推测。
