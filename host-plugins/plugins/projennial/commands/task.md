---
description: 在年轮里给当前项目新建一条任务
argument-hint: "<任务标题> [更多说明 / 验收标准]"
---

用 projennial_task_create 在年轮里建一条任务：$ARGUMENTS

- 先用 projennial_project_get（path 传当前工作目录）确认项目（除非用户给了 project_id）。
- 把 $ARGUMENTS 中的第一句作为 title；其余作为 goal 或 acceptance。
- 用户没说优先级时不传 priority（默认 P1）；没说 type 时不传 type（默认 requirement）。
- 成功后回报任务 id、标题、状态和优先级。
