# 任务清单 — 冲突裁决改为目标状态模型

- [x] T1 目标状态映射与可用动作纯逻辑
  - 接口：Consumes `SyncV2ConflictResolutionChoice`、`ConflictChoiceFacts`；Produces `conflictTargetHashOf(choice, localHash, remoteHash): ContentHash | null`（`src/sync/v2/view-types.ts`）、新的 `availableConflictChoices` / `commonBatchConflictChoices` 语义（`src/ui/sync-v2/conflict-view.ts`）
  - 阻塞：无
  - 步骤：写失败测试（target：keep-local→localHash、use-remote→remoteHash、delete→null；可用集：双有不同→3 个、local 缺/remote 有→keep-local+use-remote、remote 缺/local 有→keep-local+use-remote、双无/相同→[]；批量只含 keep/use 且取交集）→ 跑失败 → 最小实现 helper 与可用动作 → 跑通过 → 提交
  - 验证：`node --test tests/sync/v2-conflict-target.test.ts src/ui/sync-v2/conflict-view.test.ts`
- [x] T2 resolver 与冲突存储的目标状态语义
  - 接口：Consumes T1 的 `conflictTargetHashOf`、现有 `ConflictResolutionIntent` / `recordedTriple`；Produces `assertChoiceValid` 新规则（`src/sync/v2/state/conflict-resolution.ts`）、`pendingTargetReached` 新规则（`src/sync/v2/state/conflict-store.ts`）
  - 阻塞：T1
  - 步骤：写失败测试（local 缺席 `keep-local` 接受、remote 缺席 `use-remote` 接受、`delete` 单侧缺席仍接受、未知 choice 仍拒、批量 `delete` 仍拒；local 缺席项批量 keep/use 成功；pending keep/use 目标 null 时两侧都 absent 才清、一侧存在/hash 不同不清）→ 跑失败 → 改 resolver/store 并复用 helper → 跑通过 → 提交
  - 验证：`node --test src/sync/v2/state/conflict-resolution.test.ts src/sync/v2/state/conflict-resolution-batch.test.ts src/sync/v2/state/conflict-store.test.ts src/sync/v2/repair-contracts.test.ts`
- [x] T3 executor 支持单侧缺席的目标收敛
  - 接口：Consumes T1 的 target 规则、T2 的 intent/pending 语义、现有 `applyPendingConflict` 的 capability/guard/converge 辅助；Produces `keep-local` 目标 absent 时删远端、`use-remote` 目标 absent 时删本机、`delete` 双删的统一目标收敛行为（`src/sync/v2/engine/executor.ts`）
  - 阻塞：T1, T2
  - 步骤：写失败测试（local 缺/remote 有 + keep-local → 远端删、本机 absent、冲突清、manifest/baseline 一致、无本地写；remote 缺/local 有 + use-remote → 本机删、远端 absent、onLocalChange/ledger 正确；漂移 reopen、缺 delete/write/removeObject 能力报错、目标已达成幂等、既有双有 keep/use 与 delete 双删回归）→ 跑失败 → 实现目标收敛并复用既有记账 → 跑通过 → 提交
  - 验证：`node --test src/sync/v2/engine/conflict-state-machine.test.ts src/sync/v2/engine/conflict-convergence.test.ts src/sync/v2/engine/conflict-multi-device.test.ts src/sync/v2/engine/conflict-partial-crash.test.ts src/sync/v2/engine/assemble.test.ts`
- [x] T4 冲突按钮文案、后果提示与批量显示
  - 接口：Consumes T1 的新可用集、`SyncV2ConflictSummary`；Produces `v2Conflict.keepLocal/useRemote/delete` 新文案（本机为准 / 远端为准 / 两边都删除）、单侧缺席/双删的 `title` 后果提示（`src/client/sync/v2/conflict-labels.ts`、`src/client/sync/sync-locales.ts`、`SyncConflictResolveCard.tsx`、`SyncConflictWorkbench.tsx`）
  - 阻塞：T1
  - 步骤：写失败测试/接线断言（新文案中英齐全、单侧缺席提示 key、双有才出现 delete、批量不出现 delete、local 缺席行同时出现 keep/use）→ 跑失败 → 改 labels/locales/组件 → 跑通过 → 提交
  - 验证：`node --test src/client/sync/v2/conflict-labels.test.ts tests/i18n-hardcoded-guard.test.ts src/client/sync/sync-conflict-wiring.test.ts tests/sync/v2-conflict-target.test.ts`；真实 UI 用演示数据只读验证
- [x] T5 契约文档、证据与全量验证
  - 接口：Consumes 无；Produces `docs/contracts/sync-v2-api-v1.md` 第 6 条与安全不变量说明、`CHANGELOG.md` Unreleased、`docs/evidence/sync-channel.md` 新证据、`walkthrough.md` 回填
  - 阻塞：T1, T2, T3, T4
  - 步骤：基线检查 → 更新契约/变更记录/证据 → 跑定向测试、`npm test`、`npm run typecheck`、`npm run build`、`node --test src/client/bundle-selfcontained.test.ts`、`npm run check:all` → 用演示数据在真实构建核对双有/单侧删除按钮与批量按钮 → 回填 walkthrough 的 AC 判定 → 提交
  - 验证：以上命令全部通过；`node scripts/check-plans.mjs` 与 `node scripts/check-doc-paths.mjs` 通过

## 完成摘要（2026-12-18）

- T1–T4 实现与定向测试全部通过；UI 演示数据验证了单侧删除按钮、后果提示、批量公有动作与演示裁决。
- T5：契约/CHANGELOG/证据/walkthrough 已更新；`npm test` 9400 tests / 9396 pass / 0 fail / 4 skipped；`npm run build`、bundle 自检、`npm run check:all` 全部通过。逐 AC 判定见 `walkthrough.md`。
