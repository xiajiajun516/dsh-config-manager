# 冲突裁决改为目标状态模型（implementation plan）

**Goal:** 把对象级冲突裁决从「三个命令 + 按侧存在性隐藏按钮」改为「本机为准 / 远端为准 / 两边都删除」的目标状态语义，消除单侧删除无入口、`delete` 语义与标签不一致、前后端可用条件漂移与批量覆盖不全；保持现有 API 字段与账本/冲突记录格式可兼容。

**依据：** 用户 2026-12-18 在「本机已删除、远端有修改为什么没有保留本机」的讨论中确认按目标状态模型写计划；域规则见 `docs/architecture/sync-rules.md`、API 契约 `docs/contracts/sync-v2-api-v1.md` 与 `AGENTS.md`。

## 0 已核实事实

- `src/sync/v2/view-types.ts` 的 `SyncV2ConflictResolutionChoice` 只有 `'keep-local' | 'use-remote' | 'delete'`；`SyncV2ConflictSummary` 只带三侧 hash / planId，不带目标状态。
- `src/ui/sync-v2/conflict-view.ts` 的 `availableConflictChoices`：`keep-local` 与 `delete` 仅在 `localHash != null` 时出现，`use-remote` 仅在 `remoteHash != null` 时出现；`commonBatchConflictChoices` 再把批量限制为 `keep-local` / `use-remote` 的交集。`src/ui/sync-v2/conflict-view.test.ts` 钉着旧规则（本机删除只显示 `use-remote` 等）。
- `src/sync/v2/state/conflict-resolution.ts` 的 `assertChoiceValid`：`keep-local` 在 local 缺席时抛 `conflict-choice-invalid`，`use-remote` 在 remote 缺席时抛；`delete` 直接通过。`src/sync/v2/state/conflict-resolution.test.ts` 有一条测试明确断言前两者被拒。
- `src/sync/v2/engine/executor.ts` 的 `applyPendingConflict`：`keep-local` 要求 `recordedLocal !== null` 并把本机内容推到远端；`use-remote` 要求 `recordedRemote !== null` 并把远端内容拉回本机；`delete` 同时删除本机与远端，使两边收敛为空。
- `src/sync/v2/state/conflict-store.ts` 的 `pendingTargetReached`：`keep-local` 要求 `recordedLocal !== null` 且两侧都等于它；`use-remote` 同理要求 `recordedRemote !== null`；`delete` 要求两侧 null。允许单侧缺席后必须同步改这里，否则 pending 永远清不掉。
- `src/sync/v2/repair-contracts.ts` 也声明同一 choice union，`src/sync/v2/repair-contracts.test.ts` 断言 union 恰为三个字符串；本轮不改 union 与存储字段，不触发存储版本迁移。
- `src/client/sync/sync-locales.ts` 的 `v2Conflict.delete` 文案是「删除本机」，与 executor 中 `delete` 会删远端不一致；`v2Conflict.keepLocal` / `useRemote` 分别是「保留本机」「采用远端」。
- 验证阶段曾临时提供界面层演示数据（含「本机已删除、远端有修改」与「远端已删除、本机有修改」两类），用于真实 UI 只读验证；用户验收后已按要求移除，本轮结论不受影响。
- 现有 `POST /sync/v2/conflict` 的 `resolve-batch` 仍只允许 `keep-local` / `use-remote`；批量逐项 planId 校验与失败语义不受影响。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 保留 `keep-local` / `use-remote` / `delete` 三个 wire/storage 值，不改 `ConflictResolutionChoice`、`ConflictResolutionIntent`、`planId`；重定义为目标状态：`keep-local` → 本机记录状态（hash 或 absent），`use-remote` → 远端记录状态，`delete` → absent | 保持 API 与已有 `conflicts.json` intent 向后兼容；旧 intent 语义不变（旧 keep/use 生成时对应侧必有内容，delete 始终 absent） |
| 2 | 在 `src/sync/v2/view-types.ts` 提供唯一纯函数 `conflictTargetHashOf(choice, localHash, remoteHash): ContentHash \| null`（`null` = absent），供 state / engine / UI 共用；不新增线上字段 | 消除 executor、conflict-store、UI 三处各写一套规则 |
| 3 | 可用动作由目标状态是否可区分决定：真实冲突（local 状态 ≠ remote 状态）始终有 `keep-local` 与 `use-remote`；`delete` 只在两侧都有内容时出现；两侧 hash 相同或都 absent 返回空 | 单侧缺失时，本机/远端为准本身已表达“保持已删”或“采纳远端删除”，`delete` 与之重复；避免为无对象侧展示无意义按钮 |
| 4 | `assertChoiceValid` 不再因某侧缺席拒绝 `keep-local` / `use-remote`；只校验 choice 合法与 planId/三侧事实未变；`delete` 仍合法（目标 absent，单侧缺席时幂等） | 让前后端对同一目标的合法性一致；UI 可以隐藏重复按钮，但 API 不应再拒一个语义明确的目标 |
| 5 | `applyPendingConflict` 按目标状态收敛：`keep-local` 目标为 absent 时删除远端（本机已删则无本地写）；`use-remote` 目标为 absent 时删除本机（远端已删）；`delete` 两边都删。沿用现有 capability、条件写/删、drift reopen、`markLanded`、`onLocalChange`、`converge` 记账语义 | 根治缺少“本机已删→删远端”和“远端已删→删本机”两条执行路径；不改变既有双方都存在的裁决行为 |
| 6 | `pendingTargetReached` 用目标 hash（可为 null）判断：`localHash === target && remoteHash === target`；`delete` 仍为 target null | 单侧缺席的新 intent 才能从 pending 收敛并清冲突；否则 UI 会永远显示 pending |
| 7 | UI 按钮文案改为状态导向：`keep-local`=本机为准、`use-remote`=远端为准、`delete`=两边都删除；单侧缺席时按钮 `title` 给出后果提示（本机已删→将删除远端；远端已删→将删除本机） | 解决「删除本机」实际删远端、用户不知“保留本机”含义的认知偏差 |
| 8 | 批量仍只提供 `keep-local` / `use-remote`（`delete` 不进批量）；批量公共动作按新可用集取交集 | 本机/远端为准现已覆盖单侧删除，批量无需 delete；保留 delete 仅单条执行的安全边界 |
| 9 | 不改 API 字段、不新增 `target` 字段到线上、不改 planId 算法、不改 v2 conflicts schema；不自动清除 hash 相同/双侧 absent 的过期冲突 | 低风险兼容；自动清理留给既有同步收敛，本轮只保证 UI 不崩、不显示无意义操作 |

## 2 改动面

- `src/sync/v2/view-types.ts`：新增导出纯函数 `conflictTargetHashOf`（目标 hash 或 null=absent）；在 `SyncV2ConflictResolutionChoice` 旁更新注释说明目标状态语义。
- `src/ui/sync-v2/conflict-view.ts`：`availableConflictChoices` 按新规则重写；`commonBatchConflictChoices` 保持只返回 `keep-local` / `use-remote` 并适配新可用集；更新注释。
- `src/sync/v2/state/conflict-resolution.ts`：`assertChoiceValid` 去掉单侧缺席拒绝，改为 choice 合法与目标定义校验；`resolveMany` 继续拒绝 `delete`；更新错误/注释。
- `src/sync/v2/state/conflict-store.ts`：`pendingTargetReached` 改用 `conflictTargetHashOf`；`ConflictResolutionIntent` / `StoredConflictRecordV2` 结构不变。
- `src/sync/v2/engine/executor.ts`：`applyPendingConflict` 的 `keep-local` / `use-remote` 分支支持目标 absent：删远端 / 删本机；复用 `delete` 分支的远端删除、本机删除、`onLocalChange`、`markLanded`、`converge` 逻辑；保留 drift reopen、未支持能力报错、幂等 noop。
- `src/client/sync/v2/conflict-labels.ts`：新增单侧缺席/两边删除的后果提示 key 映射。
- `src/client/sync/sync-locales.ts`：`v2Conflict.keepLocal/useRemote/delete` 文案改为「本机为准 / 远端为准 / 两边都删除」，补齐英文与后果提示 key。
- `src/client/sync/v2/SyncConflictResolveCard.tsx`、`src/client/sync/v2/SyncConflictWorkbench.tsx`：按钮使用新标签与后果 `title`；批量按钮随新可用集自动变化；确认弹窗不新增删除批量。
- 测试：
  - 新增 `tests/sync/v2-conflict-target.test.ts`（放 `tests/`，避免 `src/sync/v2/engine` 平铺文件数棘轮）：`conflictTargetHashOf` 映射、可用集、批量交集、两侧相同/都 absent。
  - `src/ui/sync-v2/conflict-view.test.ts`：更新旧断言并补单侧缺席对称用例。
  - `src/sync/v2/state/conflict-resolution.test.ts`：把「local 缺席 `keep-local` 被拒 / remote 缺席 `use-remote` 被拒」替换为接受；补 `delete` 单侧缺席仍接受；保留 planId/漂移/不存在测试。
  - `src/sync/v2/state/conflict-resolution-batch.test.ts`：补 local 缺席项批量 `keep-local` / `use-remote` 成功；确认 `delete` 批量仍拒。
  - `src/sync/v2/state/conflict-store.test.ts`：`pendingTargetReached` 对 `keep-local`/`use-remote` 目标 null 的收敛/未收敛；delete 不变。
  - `src/sync/v2/engine/conflict-state-machine.test.ts`（必要时 `conflict-convergence.test.ts`）：local 缺席 remote 有 + `keep-local` 删远端；remote 缺席 local 有 + `use-remote` 删本机；漂移 reopen、capability 缺失、幂等、冲突清除、manifest/baseline 校验。
  - 新增或扩展 `src/client/sync/v2/conflict-labels.test.ts`（若新增后果提示）：提示 key 映射。
  - `tests/conformance/sync-v2-api.test.ts` 复核仍绿（未改 API 字段）。
- 文档面：
  - `docs/contracts/sync-v2-api-v1.md`：第 6 条 `choice` 语义（目标状态、允许单侧缺席、`delete` 两边都删）、批量仍只两项的说明。
  - `CHANGELOG.md` 的 `## [Unreleased]`：冲突工作台条目补充状态导向按钮与单侧删除入口。
  - `docs/evidence/sync-channel.md`：追加本次验证证据（命令与结果）。
  - 本计划 `walkthrough.md`：实施后回填。
  - `docs/known-issues/known-limits.md` §31 核对是否需随按钮语义更新（当前只描述工作台入口，预计不改）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `conflictTargetHashOf` 与 `availableConflictChoices` 新规则被单测钉住：双有不同→3 个；local 缺/remote 有→`keep-local`+`use-remote`；remote 缺/local 有→`keep-local`+`use-remote`；双无或 hash 相同→[]；`delete` 永不进批量；混合单侧场景的批量交集正确。 |
| AC2 | resolver：local 缺席时 `keep-local` 接受、remote 缺席时 `use-remote` 接受；`delete` 对真实冲突接受；planId/记录不存在/漂移仍拒绝；批量 `delete` 仍拒；batch 对单侧缺席项成功并保留逐项失败语义。 |
| AC3 | executor：local 缺/remote 有 + `keep-local` → 删除远端、本机保持 absent、冲突清、manifest/baseline/tombstone 一致、无伪本地写；remote 缺/local 有 + `use-remote` → 删除本机、远端保持 absent、`onLocalChange`/ledger 正确；既有双有 keep/use、delete 双删、幂等、漂移 reopen、缺 provider delete/write 或 local removeObject 能力时报错均有测试且通过。 |
| AC4 | `pendingTargetReached` 对 `keep-local`/`use-remote` 目标为 null（两侧都 absent）能清 pending，未达标（一侧仍存在或 hash 不同）不清；既有目标有 hash 的语义不变。 |
| AC5 | UI：local 缺/remote 有的行出现「本机为准」「远端为准」（不再只剩「采用远端」）；remote 缺/local 有的行出现「本机为准」「远端为准」；双有行出现第三个「两边都删除」；按钮 `title` 说明单侧缺席后果；中英文案齐全，i18n 守卫通过；演示数据实测可操作。 |
| AC6 | 旧存储 intent（`keep-local` / `use-remote` / `delete`）直接兼容，无需迁移；旧有 intent 的 pending 收敛/executor 行为不变；`ConflictResolutionChoice` 与 `repair-contracts` 类型断言仍绿。 |
| AC7 | 文档：契约、CHANGELOG、证据、walkthrough 更新且 `check:all` 通过；`npm run typecheck`、相关定向测试、`npm test`、`npm run build`、`node --test src/client/bundle-selfcontained.test.ts`、`npm run check:all` 全部通过；真实 UI 演示数据只读验证控制台零错误。 |

## 4 边界 / 风险

- **旧 intent 兼容**：旧 `keep-local` 不会在 local 缺席时保存（旧校验拒绝），旧 `use-remote` 同理；按新语义映射后目标仍相同；旧 `delete` 目标仍 absent。无需迁移，但需测试读取旧 intent 的 pending 收敛。
- **漂移**：新增 absent 分支必须保留现有 reopen 行为：apply 前/执行中本侧或对侧相对 `recordedTriple` 变化时不得删除/写入，必须重开冲突。
- **能力缺失**：local 缺/remote 有 + `keep-local` 需要 provider delete；remote 缺/local 有 + `use-remote` 需要 local `removeObject`；失败必须结构化报错且不假装成功；已有 delete 分支的 capability 处理可复用。
- **账本/基线**：远端删除（`keep-local` 目标 absent）不产生本机写入事件，不记本机变更；本机删除（`use-remote` 目标 absent）要按现有本地删除事件记账（沿用 `source: 'delete'` 口径），不能漏记或伪造 source；`markLanded`、`converge`、manifest/tombstone/baseline 需与现有 delete 路径一致，并用状态机测试核对。
- **并发/幂等**：目标已达成时 noop；provider/local 删除失败保留 pending 或如实失败，下一轮可重试；批量失败项只进 failed。
- **过期冲突**：两侧 hash 相同或两侧都 absent 时 UI 返回空动作；本轮不新增自动清除入口，留给下一轮同步/既有 converge 收敛（需测试 UI 不崩）。
- **文案与兼容**：改名可能影响按旧中文文案写的中文测试/文档/截图断言；实施时全局搜索「保留本机」「采用远端」「删除本机」并更新相关 UI 断言/文档，不改 API 枚举值。
- **回归范围**：冲突收敛涉及 executor、store、resolver、UI、demo；不能只改 UI，必须端到端跑状态机测试与路由/conformance。

## 5 非目标

- 不把 `delete` 加入批量裁决；不新增批量“两边都删除”。
- 不改变冲突 reason 类型/分类、planId 算法、三侧合并算法。
- 不新增/迁移 `conflicts.json` schema，不向线上 API 新增 `target` 字段。
- 不自动清除 hash 相同或双侧 absent 的过期冲突记录（留给既有同步收敛）；不新增冲突工作台以外的入口。
- 不改变「回到某一版」（快照恢复）与「撤销」（账本）的功能边界。
- 不重做本轮已完成的撤销账本行/冲突工作台布局、搜索筛选顺序与 demo 入口。
