# 任务清单 — 同步页：未裁决冲突工作台与可撤销账本

- [x] T1 账本列表：记录分区与摘要扩展、cursor 分页/搜索/筛选（后端→客户端 API）
  - 接口：Consumes `ChangeRecord`、`SyncV2UndoTxSummary`、`SyncV2UndoListPage`；Produces `SyncV2UndoListRequest`、引擎 `listUndoTxs(request)`、路由 `/sync/v2/undo {action:'list'}` 的新参数、`SyncApi.listSyncV2UndoTxs(request)`；扩展摘要字段 `sectionId`、`sourceCounts`、代表路径 `paths`
  - 阻塞：无
  - 步骤：写失败测试（代表路径父目录去重/补足、来源按路径最后记录计数且合计=objectCount、旧记录 sectionId=null、按 `.done` 倒序的 cursor 翻页无重无漏、query/source/sectionId/since 过滤、非法参数/越界 limit 拒绝）→ 跑失败 → 最小实现 `contracts.ts` / `view-types.ts` / `executor.ts` / `runtime.ts` / `ledger.ts` / `assemble.ts` / `port.ts` / `routes/sync-v2.ts` / `sync-api.ts` 与共享纯函数 → 跑通过 → 更新契约表与 conformance → 提交
  - 验证：`node --test src/sync/v2/view-types.undo.test.ts tests/sync/v2-undo-list-detail.test.ts src/sync/v2/state/ledger.test.ts src/sync/v2/engine/assemble.test.ts src/routes/sync-v2.test.ts src/client/sync/sync-api.test.ts tests/conformance/sync-v2-api.test.ts`；`npm run typecheck`
- [x] T2 账本详情与差异只读接口
  - 接口：Consumes T1 的 `ChangeRecord`/账本读取、既有 `collapseByPath`/`decideUndoPath`/`readObjectBytes`、`src/utils/line-diff.ts`；Produces 类型 `SyncV2UndoDetail` / `SyncV2UndoDiff`、引擎 `undoDetail(txId)` / `undoDiff(txId, path)`、路由 `/sync/v2/undo {action:'detail'|'diff'}`、`SyncApi.getSyncV2UndoDetail` / `getSyncV2UndoDiff`
  - 阻塞：T1
  - 步骤：写失败测试（逐路径动作 create/overwrite/merge/delete、撤销判定 restore/delete/recreate/skip 与既有 `planUndo` 一致、before/after 文本差异、创建/删除缺侧、二进制/缺 after/超限不可用、非本 tx 路径不读内容、文本脱敏、错误不含原文）→ 跑失败 → 实现 `sources.ts` 的详情事实与差异读取、`engine/port.ts`、`routes/sync-v2.ts`、`sync-api.ts`、`view-types.ts` → 跑通过 → 更新契约与 conformance → 提交
  - 验证：`node --test src/sync/v2/engine/sources.test.ts src/sync/v2/engine/assemble.test.ts src/routes/sync-v2.test.ts src/client/sync/sync-api.test.ts tests/conformance/sync-v2-api.test.ts`；`npm run typecheck`
- [x] T3 冲突摘要分区与共享展示模型
  - 接口：Consumes `StoredConflictRecordV2.sectionId`、`SyncV2ConflictSummary`、`SyncV2ConflictView`、`ConflictPreviewInput`；Produces `SyncV2ConflictSummary.sectionId?`、`conflictKindOf` / `availableConflictChoices` / `openConflicts` / `summarizeConflictKinds` / `conflictViewToPreviewInput` 纯函数及其测试
  - 阻塞：无
  - 步骤：写失败测试（本地删除/远端修改方向、远端删除/本地修改方向、其余 reason 标签键、可用动作按 hash、open 过滤与缺 state 兼容、类型分组与摘要、v2 三方视图适配）；跑失败 → 实现 `view-types.ts` / `conflict-resolution.ts` 的列表投影、`src/ui/sync-v2/conflict-view.ts`、`read-models.ts` 适配 → 跑通过 → 提交
  - 验证：`node --test src/ui/sync-v2/conflict-view.test.ts src/sync/v2/state/conflict-resolution.test.ts src/sync/v2/engine/assemble.test.ts`；`npm run typecheck`
- [x] T4 批量冲突裁决（后端）
  - 接口：Consumes `createSyncV2ConflictResolver` 的 `resolve` 判定与 `createSyncV2ConflictStore`；Produces 冲突 store 批量 pending 写入、resolver `resolveMany`（一次远端观察快照 + 一次库写 + 逐项结果）、引擎 `resolveConflicts`、路由 `/sync/v2/conflict {action:'resolve-batch'}`、`SyncApi.resolveSyncV2ConflictBatch`、批量类型与上限常量
  - 阻塞：无
  - 步骤：写失败测试（批量合法项一次观察一次写；每项 planId/局部/远端事实复核；部分 stale 项只进失败且不写；重复路径/空列表/数量上限/delete 选择拒绝；远端观察 undetermined 整批失败零写入；写门与 409/400 映射；lock 内重查）；跑失败 → 实现 `conflict-store.ts` / `conflict-resolution.ts` / `assemble.ts` / `port.ts` / `routes/sync-v2.ts` / `sync-api.ts` / `view-types.ts` → 跑通过 → 更新契约与 conformance（含 2000 上限边界）→ 提交
  - 验证：`node --test src/sync/v2/state/conflict-store.test.ts src/sync/v2/state/conflict-resolution.test.ts src/routes/sync-v2.test.ts src/client/sync/sync-api.test.ts tests/conformance/sync-v2-api.test.ts`；`npm run typecheck`
- [x] T5 账本 UI：卡片、全量页与行内详情
  - 接口：Consumes T1/T2 的 API 类型与方法、`SectionCard`/`RowList`/`PageHeader`/`Toolbar`/`SearchInput`/`Select`/`Button`/`Badge`/`Banner`/`SyncUndoDialog`；Produces `SyncRecentUndoCard` 新实现、`SyncUndoListPage`、`SyncUndoDetail`、`SyncPanel` 的 `main|undo-all` 子视图与回调
  - 阻塞：T1, T2
  - 步骤：写失败测试/源码接线断言（5 条上限、`nextCursor` 才显示查看全部、行内展开按路径加载 diff、空态/错误/加载态、全量筛选与加载更多、撤销仍打开 `SyncUndoDialog`、无多选、中文/英文键齐全）→ 跑失败 → 实现组件、文案、最小样式 → 跑通过 → 提交
  - 验证：`node --test src/client/sync/sync-api.test.ts src/client/sync/sync-conflict-wiring.test.ts`（及新增账本视图测试）；`npm run typecheck`；`node --test tests/i18n-hardcoded-guard.test.ts`
- [x] T6 冲突 UI：摘要卡、工作台与批量操作
  - 接口：Consumes T3/T4 的纯函数与 API、现有 `SyncConflictDetail`；Produces `SyncConflictResolveCard` 两态（少量行 / 摘要+入口）、`SyncConflictWorkbench`（搜索/类型/分区/分组/证据/复选框/批量确认与分块）、`SyncPanel` 的 `conflicts` 子视图
  - 阻塞：T3, T4
  - 步骤：写失败测试/接线断言（>5 摘要、≤5 行、open 过滤、resolved-pending 提示、批量只出现全部选中项共有的 keep-local/use-remote、确认后分块调用、部分失败不清空选择、证据复用 `SyncConflictDetail`、返回后刷新、文案中英齐全）→ 跑失败 → 实现组件、文案、最小样式 → 跑通过 → 提交
  - 验证：`node --test src/client/sync/sync-api.test.ts src/client/sync/sync-conflict-wiring.test.ts`（及新增工作台测试）；`npm run typecheck`；`node --test tests/i18n-hardcoded-guard.test.ts`
- [x] T7 文档、契约收口与全量验证
  - 接口：Consumes 无；Produces 无
  - 阻塞：T1, T2, T3, T4, T5, T6
  - 步骤：基线检查 → 更新 `CHANGELOG.md` Unreleased、`docs/contracts/sync-v2-api-v1.md`、`docs/known-issues/known-limits.md` §29/§31、`docs/evidence/sync-channel.md`、`docs/evidence/sync-ui-wiring.md` → 跑 `npm run typecheck`、相关测试、`npm test`、`npm run build`、`node --test src/client/bundle-selfcontained.test.ts`、`npm run check:all` → 用独立 web 实例只读检查真实 1604 条页面（不点击批量裁决）→ 回写 `walkthrough.md` 的逐 AC 判定
  - 验证：以上命令全部通过；计划三件套通过 `node scripts/check-plans.mjs`

## 完成摘要（2026-12-18）

- T1–T6：实现、定向测试与路由/conformance 测试全部通过；最终类型检查通过。
- T7：`npm test` 9373 tests / 9369 pass / 0 fail / 4 skipped；`npm run build` 与 bundle 自检通过；`npm run check:all` exit 0；真实 UI 只读 mock 验证零控制台错误。证据与逐 AC 判定见 `walkthrough.md`。
