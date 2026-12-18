# Walkthrough — 冲突裁决改为目标状态模型

> 状态：done

## 1 改动

- `src/sync/v2/view-types.ts`：新增 `conflictTargetHashOf(choice, localHash, remoteHash)`（`null` = absent），把 `keep-local` / `use-remote` / `delete` 统一定义为本机状态胜出 / 远端状态胜出 / 两边都删除；choice union、intent、conflicts schema、planId 与线上 API 字段均未变。
- `src/ui/sync-v2/conflict-view.ts`：`availableConflictChoices` 改为按目标状态是否可区分：真实冲突始终有 `keep-local` / `use-remote`，只有两侧都有内容时才出现 `delete`；两侧相同或都 absent 返回空；批量公共动作仍只含 `keep-local` / `use-remote`。
- `src/sync/v2/state/conflict-resolution.ts`：`assertChoiceValid` 不再按单侧缺席拒绝 `keep-local` / `use-remote`，只拒绝未知 choice；`delete` 仍合法；批量仍拒绝 `delete`。
- `src/sync/v2/state/conflict-store.ts`：`pendingTargetReached` 改用 `conflictTargetHashOf`，以目标 hash（允许 null）判断两侧是否已收敛。
- `src/sync/v2/engine/executor.ts`：`applyPendingConflict` 增加到两条目标 absent 路径——`keep-local` 且本机已删时删除远端；`use-remote` 且远端已删时删除本机；复用既有 capability、条件删除、drift reopen、`markLanded`、`onLocalChange`、`converge` 语义。
- `src/client/sync/sync-locales.ts`、`src/client/sync/v2/conflict-labels.ts`、`SyncConflictResolveCard.tsx`、`SyncConflictWorkbench.tsx`：按钮文案改为「本机为准 / 远端为准 / 两边都删除」，新增单侧缺席与双删的 `title` 后果提示。
- 测试：新增 `tests/sync/v2-conflict-target.test.ts`、`src/client/sync/v2/conflict-labels.test.ts`；更新 `src/ui/sync-v2/conflict-view.test.ts`、`src/sync/v2/state/conflict-resolution.test.ts`、`conflict-resolution-batch.test.ts`、`conflict-store.test.ts`、`src/sync/v2/engine/conflict-state-machine.test.ts`（新增单侧删除、漂移、能力缺失与本机删除账本断言）。
- 文档：`docs/contracts/sync-v2-api-v1.md`、`CHANGELOG.md`、`docs/evidence/sync-channel.md`、`docs/evidence/sync-ui-wiring.md`；本计划三件套。
- 偏差/实现细节：后果提示键放在 `src/client/sync/v2/conflict-labels.ts`（纯映射，未改 shared UI 逻辑）；为避开 `src/sync/v2/engine` 平铺棘轮，没有新增 engine 目录测试文件，单侧删除用例加在既有 `conflict-state-machine.test.ts`。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 目标映射与可用集 | `node --test tests/sync/v2-conflict-target.test.ts src/ui/sync-v2/conflict-view.test.ts` | PASS，8 tests |
| resolver / batch / store / 契约 | `node --test src/sync/v2/state/conflict-resolution.test.ts src/sync/v2/state/conflict-resolution-batch.test.ts src/sync/v2/state/conflict-store.test.ts src/sync/v2/repair-contracts.test.ts` | PASS，29 tests |
| executor 状态机 | `node --test src/sync/v2/engine/conflict-state-machine.test.ts` | PASS，13 tests（含单侧删远端/删本机、漂移 reopen、能力缺失、本机删除账本） |
| 既有收敛/多设备/崩溃/装配回归 | `node --test src/sync/v2/engine/conflict-convergence.test.ts src/sync/v2/engine/conflict-multi-device.test.ts src/sync/v2/engine/conflict-partial-crash.test.ts src/sync/v2/engine/assemble.test.ts` | PASS，20 tests |
| UI 文案/提示/i18n | `npm run typecheck`；`node --test src/client/sync/v2/conflict-labels.test.ts tests/sync/v2-conflict-target.test.ts src/ui/sync-v2/conflict-view.test.ts tests/i18n-hardcoded-guard.test.ts` | PASS，27 tests；i18n hits=0 |
| 构建 | `npm run build` | PASS（exit 0） |
| bundle 自检 | `node --test src/client/bundle-selfcontained.test.ts` | PASS，1 test |
| 真实 UI（演示数据） | 隔离 web 实例运行 `verify-conflict-target-ui.mjs` | PASS：本机已删/远端已删行各显示「本机为准」「远端为准」，无「两边都删除」；双有行显示三个按钮；`title` 分别提示删除远端/删除本机/删除本机与远端；演示点单侧行「本机为准」后行消失、pending 1→2；选中两行后批量条显示「本机为准 2 项」「远端为准 2 项」且无批量删除；控制台 errors `[]` |
| 全量测试 | `npm test` | PASS，9400 tests / 9396 pass / 0 fail / 4 skipped（exit 0） |
| 一门禁 | `npm run check:all` | PASS（exit 0；含 typecheck、CSS/i18n 守卫 54 pass、docs、layout） |
| 计划/路径 | `node scripts/check-plans.mjs`、`node scripts/check-doc-paths.mjs` | 通过（最终 check:all 内已包含） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `tests/sync/v2-conflict-target.test.ts` 与 `conflict-view.test.ts` 覆盖映射、三种双侧/单侧/相同/空情形与批量交集。 |
| AC2 | PASS | resolver 旧拒绝用例改为接受；batch 新增单侧缺席 keep/use 成功用例；未知 choice、planId、漂移、delete 批量拒绝仍保留；29 tests pass。 |
| AC3 | PASS | `conflict-state-machine.test.ts` 验证 local 缺/remote 有 + keep-local 删远端、remote 缺/local 有 + use-remote 删本机、manifest 墓碑、baseline 清理、冲突清除、本机无错误写入、本机删除进账本（`source: delete`）、漂移 reopen、缺远端 delete/本地 remove 能力失败；既有 20 条收敛回归通过。 |
| AC4 | PASS | `conflict-store.test.ts` 覆盖 keep-local/use-remote 目标 null 时仅两侧都 absent 才清，一方存在不清。 |
| AC5 | PASS | 真实 UI 演示验证按钮集、标题提示、批量按钮与单次演示裁决；i18n 守卫 0 hits；中英文案齐全。 |
| AC6 | PASS | union/intent/schema/planId 未改；`repair-contracts.test.ts` 类型断言与既有 intent 状态机/收敛测试全绿。 |
| AC7 | PASS | 契约、CHANGELOG、证据、walkthrough 已更新；`npm test` 9400/9396/0/4、build、bundle、check:all 通过；真实 UI 演示无控制台错误。 |

## 4 决策 / 偏差（Ruling）

- `Ruling: 保留三个 wire choice 并重解释为目标状态，而不是新增 target 字段 — 旧 conflicts.json intent 与客户端/路由协议可零迁移兼容，改动集中在目标推导与 executor — 若以后需要表达更复杂的目标集合需另立版本化字段`。
- `Ruling: UI 只在两侧都存在时显示 delete，但后端仍接受 delete 单侧缺席（幂等目标 absent） — UI 避免重复目标按钮，API 保持目标语义完整 — 极端情况下直接调 API 的 delete 与内核目标一致`。
- `Ruling: 新测试放在 tests/sync 与既有 state-machine/client 文件，不在 engine 新增文件 — 避免 engine 平铺文件数棘轮 — 代价是相关用例分散在既有测试文件中`。
- `Ruling: 后果提示映射放 client conflict-labels.ts — 仅 UI 层需要，纯 UI 字典键映射与 availability/target 逻辑分离 — 未新增 shared view 字段`。

## 5 未验证 / 遗留

- 未在用户真实冲突库上执行单侧删除裁决（有意只读；真实 UI 只用演示数据验证，backend 行为由隔离临时目录/合成 provider 测试覆盖）。
- 批量仍不支持「两边都删除」（按计划非目标）；hash 相同或双侧 absent 的过期冲突只返回空动作，不自动清除，留给既有同步收敛。
- 真实 UI 验证在隔离 web profile + 演示数据上完成，未修改真实同步数据。
