# docs/architecture/ — 当前实现

回答「**我要改这块代码**」：分层与依赖方向、路由与围栏、各链路的状态机与语义、client 装配与样式边界。
判断当前行为以**代码 + 测试**为准；这里写的是代码现在的形状与约束，不是建议。

| 文档 | 覆盖范围 |
|---|---|
| `core.md` | 分层与依赖方向、路由层与围栏（84 条怎么来）、领域模块表、五条关键数据流、结构性债 |
| `backup-restore.md` | 导出、快照、恢复、导入、加密、ZIP 安全边界、失败与回退语义 |
| `sync.md` | 同步状态机、四传输能力差异、自动同步、sessions/optInSections、档案复制 |
| `recovery.md` | 回滚点两态采集、台账与预算、删除集判据、回退 = fork + 归档、SAFE MODE、三道写入门 |
| `recovery-rules.md` | 备份 / 恢复 / 回滚点域的 13 条硬判据（2026-12-08 从 `AGENTS.md` 逐字迁出，原样保留证据指针）；要改这些规则改这里，实现形状仍看 `recovery.md` |
| `sync-rules.md` | 同步域（`src/sync/`）的 13 条硬判据（2026-12-11 从 `AGENTS.md` 迁出）；实现形状看 `sync.md`，协议看 `docs/contracts/sync-channel-v1.md` |
| `sessions-import-export-rules.md` | 会话 / 导入导出 / 外部来源 / `extras` 的 22 条硬判据（2026-12-11 从 `AGENTS.md` 迁出）；实现形状看 `backup-restore.md`、`foreign-import.md` |
| `profiles-and-packaging-rules.md` | Profile / 插件数据 / 打包与发版的硬判据（2026-12-11 从 `AGENTS.md` 迁出）；发版流程看 `DEVELOPERS.md` 与 `docs/contributing/versioning.md` |
| `client-ui-rules.md` | 客户端 / React / UI / 样式 / i18n 的硬判据（2026-12-11 从 `AGENTS.md` 迁出）；样式唯一权威仍看 `DESIGN.md` |
| `foreign-import.md` | 30 个外部来源的读盘/解析/合成流水线、三入口同源、IR 硬形状、体积守卫、加来源清单 |
| `client-ui.md` | client 装配、四页与加页五处、原语清单、样式/token 守卫、状态归属、i18n、测试口径 |
| `client-dependencies.md` | client 能 / 不能 import 什么（跨端边界与零依赖模块） |
| `cli-rescue-console.md` | 离线救急台（`dcm web`）的页面结构、样式契约与状态口径 |
| `agent-tools.md` | Agent 工具面（9 个 model tools）、三条硬边界（禁凭据上行/密码只读槽位/预览-执行同指纹）、永久不开放清单、新增工具准入 |
| `architecture-guardrails.md` | 分层与循环依赖的护栏本身：dependency-cruiser 规则表与来源、knip 口径、baseline 维护、加规则的流程 |
| `architecture-invariants-audit.md` | 架构不变量清单与判定（只读审计快照）：122 条的状态与证据、P0/P1、跨模块不一致与规则冲突、整改路线 |
| `p0-remediation-plan.md` | 四条 P0 的二次独立验证（含对审计结论的反证与修正）、依赖与回归、分阶段整改计划、待维护者决策清单 |
| `p0-remediation-plan-review.md` | 对上述整改计划的批判性审查：12 条 finding（7 条 P1）、12 类反向推演矩阵、5 处内部矛盾、修订后实施顺序 |
| `p0-remediation-preflight-2026-12-05.md` | Phase 0 基线复核：任务书 §3 七项 + 核-8 的逐项证据与命令、四条 P0 代码前提复核、7 条 P1 的分阶段前置表、实施阻塞项 B1–B8 |
| `p0-remediation-phase1a-dispatch.md` | Phase 1a 派工方案：抽取面精确到行、2 人作用域与不重叠证明、验收判据 V1a/V1b/V2–V7、两道 brief 原文、「抽离但不接入」的三道边界 |
| `p0-remediation-ledger.md` | 整改阶段台账：方案乙裁定、阶段状态、挂起决策 Q12–Q17、阻塞项 B1–B12、提交链与回滚、1b 前对账权威清单、Q14/Q15 落地、必测清单 |
| `p0-remediation-phase1b-dispatch.md` | Phase 1b 派工方案：按写点分三批与波次、四个员工的文件作用域、T1–T3 必测清单与基线红证、`reject` 错误码、停止条件与回滚 |
| `p0-remediation-handoff.md` | **交接文档**：四条 P0 现状与全部提交、文档地图、未完成事项与落点、三件待裁、硬约束与「别动清单」 |
| `data-dirs-v3-migration-plan.md` | `dsh.dataDirs` v3 计划的唯一权威：五份审计合流的 §3 findings（F1–F4 / V3-A–E）、§5 契约、§6 迁移口径（三场景身份/路径对照）、§7 Roadmap（P0-1…P0-5 / P1-1…P1-12 / P2-1…P2-11，逐条带涉及文件、测试要求、验收与回滚）、§8 测试策略 |
| `data-dirs-v3-p1-handoff.md` | P1 停工交接单：P0/P1 的 commit 台账与回滚、三份未提交半成品（P1-9 / P1-5 / P1-12b）的接手要点、七条已定裁定、六条 NOT VERIFIED、协作边界与接手顺序 |

## 加一条

- 新模块级文档：`<主题>.md`，kebab-case，一个主题一份；在本表加一行。
- 只想讲某个取舍为什么这么定 → 写进本文档对应小节的取舍段（裁决口径 → `core.md` §7）；只有真机证据与量化数据 → `docs/evidence/`。
- 对外可见的格式/协议 → `docs/contracts/`，这里只链接，不复制契约正文。

## 不变量

- 本区文档不写成教程或待办；写法是「现在的形状 + 边界 + 改哪里会炸」。
- 引用代码位置写成 路径:行号（真实路径才加反引号；行号漂移时顺手修，`check-doc-paths` 会抓失效路径）。
