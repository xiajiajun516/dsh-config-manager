---
name: team-review
description: 在 dsh-config-manager 里派团队评审、收到评审反馈或团队任务收尾复审时使用。
---

# 团队评审（team-review）

`docs/agents/workflow.md` §8 规定团队任务收尾前必须评审；本 skill 给评审步骤与输出格式。

## 何时使用

- 团队任务完成、合并前需要评审。
- 收到评审 Bot / 成员的反馈，准备处理。
- Critical / Important 修完后需要复验或整分支复审。

## 步骤

1. **固定基准点**：记录 `git diff --merge-base <base>`、commit 列表与 untracked 文件。
2. **构造评审上下文**：只给评审者任务目标、需求或计划路径与 `BASE_SHA` / `HEAD_SHA`，不传整段会话；用 DSH 的 `delegate_work` 派给评审 Bot / 成员。
3. **两轴分开评**（不合并、不重排）：
   - **Standards**：对照 `AGENTS.md`、`docs/architecture/*-rules.md`、`docs/contributing/doc-quality.md` 等本仓规范；另用异味基线（Mysterious Name、Duplicated Code、Feature Envy、Data Clumps、Primitive Obsession、Repeated Switches、Shotgun Surgery、Divergent Change、Speculative Generality、Message Chains、Middle Man、Refused Bequest）作 judgement call。仓库已写规范优先于基线，工具已强制的不重复，只标「可能」。
   - **Spec**：对照计划 / 需求 / issue，查缺漏、部分实现、scope creep、实现错；缺来源时写「无 spec」，跳过 Spec 轴，不编造。
4. **并行**：两轴用两个独立评审 Bot / `delegate_work` 并行，或同一评审者按两轴分节输出。
5. **分级处理**：发现按 Critical / Important / Minor 分级并附证据位置；Critical 立即修，Important 进入下一步前修，Minor 记入遗留。
6. **处理反馈**：先核实是否适用于本代码库再实现；不表演式认同（「你说得对」）；不清楚先问；按阻塞 → 简单 → 复杂顺序逐条处理并验证；不成立的反馈给出技术理由反驳。
7. **复审**：团队任务完成后做一次独立的全分支复审；Critical / Important 修复后复验，Minor 记录遗留。

## 输出格式

- **评审**：Standards / Spec 两节分开，逐条列 `级别 + 证据位置 + 问题 + 建议`；Spec 轴无来源写「无 spec」。
- **反馈处理**：逐条回「已核实 → 改了什么 / 为什么不做」+ 验证结果。
- **复审**：剩余 Critical / Important 数量与结论；没有写 PASS。
