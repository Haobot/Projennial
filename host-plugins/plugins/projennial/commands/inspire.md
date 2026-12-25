---
description: 把一段灵感记到年轮（AI 自动归类为 Bug / ToDo / 备注）
argument-hint: "<灵感原文>"
---

调用 projennial_inspiration_add，把下面的原文记进年轮：

$ARGUMENTS

- 如果 $ARGUMENTS 为空，向用户追问灵感原文。
- 成功后逐条报告：归类 kind（bug / todo / note）、项目、标题、生成的目标 id（任务 id 或备注 id）。
- 失败时转达原因；若提示 AI 通道不可用，说明可在年轮「设置 → 派发通道」配置 api 或 cli。
