# Domain Docs

> 定位：Agent 协作流程与领域词表 ｜ 真源：AGENTS.md 与 .dsh/skills/ ｜ 最后核对：2026-12-27

本仓库的领域文档布局是 **single-context**：一个仓库共用一份根目录的 `GLOSSARY.md`，架构决定写进 `docs/architecture/` 对应小节的取舍段（裁决口径 → `core.md` §7）。本目录（`docs/agents/`）是技能读的配置：`issue-tracker.md`、`triage-labels.md`、`domain.md`。

> skill 默认把 ADR 放在 docs/adr/；本仓库**不设 ADR 目录**（2026-12-02 退役）：决策结论进 `AGENTS.md` 对应域的判据行，背景与取舍进 `docs/architecture/core.md` §7 与各域文档，证据进 `docs/evidence/`。skill 要求写 ADR 时按这三处落位，不新建目录。

## Before exploring, read these

- **`GLOSSARY.md`**（仓库根）：领域词汇。
- **`docs/architecture/core.md` §7 与对应域文档的取舍段**：读与你即将改动区域相关的裁决口径。
- 需要整体导航时先读 **`docs/index.md`**（文档总索引）；规则背后的实测证据在 `docs/evidence/`。

这些文件不存在时**直接继续**：不要提示缺失，也不要在还没有真实词条/决策时提前创建它们。`/domain-modeling`（经 `/grill-with-docs`、`/improve-codebase-architecture`）只在术语或决定真正落地时才懒创建。

## File structure

single-context（本仓库实际布局）：

```text
/
├── GLOSSARY.md            ← 领域词汇（已创建：2026-12-29）
├── AGENTS.md              ← 硬判据（含 ## Agent skills 块）
├── DESIGN.md / DEVELOPERS.md
├── docs/
│   ├── index.md           ← 文档总索引（两跳入口）
│   ├── overview.md        ← 仓库概览（参考材料）
│   ├── architecture/      ← 当前实现与分层
│   ├── contracts/         ← 对外契约
│   ├── adr/               ← ADR：0001-route-fence-and-auth-boundary.md …
│   ├── known-issues/      ← 能力缺口与已知限制
│   ├── evidence/          ← 规则背后的实测证据
│   ├── contributing/      ← 文档维护与版本号规则
│   ├── archive/           ← 只读历史（设计稿、审计、竞品参考）
│   └── agents/            ← 本目录：技能读取的配置
└── src/
```

**不创建 `GLOSSARY-MAP.md`，也不在子项目里各自建 `GLOSSARY.md`**：单上下文布局只有根上一份。只有在仓库真的长出多包/多上下文边界时才改布局。

## Use the glossary's vocabulary

输出里出现领域概念时（issue 标题、重构提案、假设、测试名），用 `GLOSSARY.md` 定义的词，不要漂移到它明确避免的同义词。

需要的概念还不在词表里，是个信号：要么你在发明项目不用的说法（重新考虑），要么确实有缺口（记下来交给 `/domain-modeling`）。

## Flag decision conflicts

输出与既有裁决口径冲突时显式说出来，不要静默覆盖：

> _Contradicts `AGENTS.md`「围栏即认证边界」/ `core.md` §7 的抽象准入，but worth reopening because…_
