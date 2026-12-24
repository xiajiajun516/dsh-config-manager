# 界面配合证据（T4 / AC4 · 最小界面改动）

> 任务：紧接「Sync v2 baseline 无归属」同步修复，界面侧最小配合：数据位置卡 `initialized`/`baseline` 呈现与「重新开始…（仅重置本机旧 v2 基线）」入口、独立重置流程、`baseline-unowned` / `remote-vanished` 错误文案。
> 约束：沿用现有组件，不重做视觉；不改后端 `src/sync/**`、`src/routes/**`、`src/ui/sync-v2/availability.ts`、计划三件套、`CHANGELOG.md`；不 commit/push/暂存。

## 改动文件

修改：

- `src/ui/sync-namespace/model.ts`：`SyncNamespaceView` 新增 `initialized: boolean`（缺省 `true`）与 `baseline: 'matched'|'none'|'unowned'`（缺省 `'none'`）；新增 `SyncNamespaceBaselineState` / `SyncNamespaceBaselineResetPreview` / `SyncNamespaceBaselineResetResult`；新增文案键与行动作 `reset-baseline`；`namespaceRowModel`：`unified && initialized===false` 徽标改 `syncV2.namespace.mode.unifiedUninitialized`（「统一 · 尚无 v2 数据」）；仅 `unified && initialized===false && baseline==='unowned'` 出旧基线提示 +「重新开始…」入口（`remote-vanished` 同 origin 不提供）。
- `src/client/sync/namespace/SyncNamespaceCard.tsx`：装配 `useSyncBaselineReset` 与 `SyncBaselineResetDialog`；`reset-baseline` 行动作按钮（`data-ns-reset`，checking/applying 文案、busy 禁用，与迁移 busy 互斥）；卡片 busy 计入重置中状态。
- `src/client/sync/sync-api.ts`：新增 `previewSyncV2BaselineReset(channel?)`（`{action:'baseline-reset-preview', channel?}`）与 `applySyncV2BaselineReset(planId, channel?)`（`{action:'baseline-reset-apply', planId, channel?}`），返回 `SyncV2Result<…>`。
- `src/client/sync/v2/v2-labels.ts`：新增 `EXTRA_UNAVAILABLE_REASON_KEYS`（`'baseline-unowned' → v2.unavailable.reason.baselineUnowned`，不依赖尚未合入的 `SYNC_V2_UNAVAILABLE_REASONS` 联合，`UNAVAILABLE_REASON_KEYS` 仍 6 项）；`STATE_UNREADABLE_ENGINE_KEYS` 增 `'remote-vanished' → v2.unavailable.reason.remoteVanished`。
- `src/client/sync/sync-locales.ts`：zh/en 成对新增数据位置卡/重置流程/错误文案键（共 24 条新键 zh+en）。
- `src/ui/sync-namespace/model.test.ts`：NS-16 新增；`src/client/sync/v2/v2-labels.test.ts`：新映射测试。

新增：

- `src/ui/sync-namespace/reset-flow.ts`：独立纯 reducer（`confirm | applying | rechecking | blocked`，`resetCanConfirm/resetCanClose/resetIsBusy/resetBlockedTextKey`）；与迁移 `flow.ts` 完全分离，不复用迁移 planId/状态/文案。
- `src/ui/sync-namespace/reset-flow.test.ts`：RFLOW-01…08。
- `src/client/sync/namespace/use-sync-baseline-reset.ts`：重置流程装配层（令牌作废/清 busy/迟到响应丢弃/plan-changed 自动重创新 preview/成功后刷新并 toast）。
- `src/client/sync/namespace/SyncBaselineResetDialog.tsx`：复用共享 `Modal` 与既有确认弹窗样式类；blocked 只留「关闭」，ready 才可确认；确认/取消按钮、焦点回初始终止元素。
- 本文件。

## 契约对齐

- `initialized` 缺省 `true`、`baseline` 缺省 `'none'`，非布尔/非法值同样兜底，解析不崩。
- `baseline-reset-preview` / `baseline-reset-apply` 请求体与前端类型按约定；`plan-changed` 经 `namespaceMigrationErrorKind`（`detail==='plan-changed'` 或 message 含该词）识别 → `rechecking`（旧 preview 立即置 `null`，不可提交旧 planId）。
- `blockedReason` 三类码 + 未知码 → 文案键（不渲染裸码）；`no-legacy-baseline` / `remote-has-v2` / `baseline-corrupt` 各自文案。
- 错误文案：`unavailableReasonKey('baseline-unowned')` 返回独立键；`state-unreadable` + detail `remote-vanished` 返回 `remoteVanished` 键，不落 `stateUnreadable*`。
- 与同步队集成现状：`src/ui/sync-v2/availability.ts` 尚未加入 `'baseline-unowned'`（检查时无命中）；后端 `src/routes/sync-v2.ts` 已含 `baseline-reset-preview`/`baseline-reset-apply` 与 `src/sync/v2/namespace/api.ts` 的 `initialized`/`baseline` 字段。待同步队把 reason 加入联合后，可把 `EXTRA_UNAVAILABLE_REASON_KEYS` 并入 `UNAVAILABLE_REASON_KEYS` 并更新计数断言（当前保持 6 不破坏既有测试）。

## 验证（真实执行）

- 相关组合测试（`model/flow/reset-flow/wiring/v2-labels/sync-api/sync-locales`）：**146/146 PASS**，0 fail/skip，duration_ms 582.03。
- `model.test.ts`：16/16；`reset-flow + v2-labels`：28/28。
- `npm run typecheck`：exit 0。
- `node scripts/check-plans.mjs`：`plans: 56 个计划目录（archive 0）；OK`。
- `npm run check:all`：exit 0（含 layout「无问题」、docs/CSS/i18n 门禁）。
- `git diff --cached --name-only`：空；`git remote -v`：`https://github.com/xiajiajun516/dsh-config-manager.git`。

## AC4 判定与缺口（如实）

- 已完成（代码 + 纯逻辑测试）：`unified && initialized=false` 徽标「统一 · 尚无 v2 数据」；`initialized=false && baseline=unowned` 旧基线提示与「重新开始…」入口；仅该组合出入口；重置弹窗/状态机（preview→确认→apply、blocked 只关闭不 apply、plan-changed 旧 planId 不可提交且重检、关闭后不残留 busy、迟到事件忽略、其它失败保留弹窗）；`baseline-unowned` 与 `remote-vanished` 独立文案键（zh/en 存在、不落未知/不误写「本机状态读不出」）。
- 未完成/未覆盖（时间原因，需后续补）：**未跑真实页面/DOM 隔离实例验证**（本次只做纯逻辑/单测，无截图）；**未补 `sync-api.test.ts` 中两个新方法的请求体/409 分类单测**（仅 typecheck + 实现）；**未补重置弹窗/卡片接线源码守卫测试**（既有 `sync-namespace-wiring.test.ts` 仍全部通过）；**未跑 `npm run build`、未跑全量 `npm test`**（按任务口径不全量跑）；未做 TDD 先红后绿（时间紧张，先实现后补测试）。
- 未改计划三件套、`CHANGELOG.md`、后端、`availability.ts`、`.archify/`、`.tmp/design/**`、审查原件。

## 补缺口（第二轮，2026-12-23 23:50 Europe/Berlin）

- `src/client/sync/sync-api.test.ts` 新增 **NS-4 / NS-API-4**：`previewSyncV2BaselineReset(channel?)` / `applySyncV2BaselineReset(planId, channel?)` 走 `SYNC_V2_API.namespace` POST，body 精确为 `{action:'baseline-reset-preview'}` / `{action:'baseline-reset-apply', planId}`（不传 channel 时不含 channel 键，传了才带）；成功载荷 `{channel,status:'ready',planId}` 与 `{channel,status:'reset',reset:true}` 原样返回。
- 新增 **NS-API-5**：409 `{available:false,reason:'invalid-request',detail:'plan-changed'}` 原样交回并经 `namespaceMigrationErrorKind` 归为 `plan-changed`；400 `channel-unconfigured`→`unconfigured`、`channel-unsupported`→`unsupported`，失败信封不被吞。
- `sync-namespace-wiring.test.ts` 新增 **NSW-11**：行模型只在 `unified && initialized===false && baseline==='unowned'` 给 `reset-baseline` 动作；Card 渲染 `data-ns-reset` 按钮并装配独立 `useSyncBaselineReset`/`SyncBaselineResetDialog`；reducer 仅 `confirm+ready+非空 planId` 可确认、rechecking 旧 preview 置 null、applying 禁闭、blocked 只留关闭；hook 只调两个 baseline-reset 方法、不引用迁移方法/迁移文案 key，成功走 `toast.ok(resetSuccess)` 与 `afterResetRef`；文案/错误映射键 zh/en 各一次。
- **`baseline-unowned` union 状态：仍未出现**（本轮结束前再次检查 `src/ui/sync-v2/availability.ts` 无命中）。因此未改 `availability.ts`、未改 `host-error.ts`，`v2-labels.ts` 暂保留 `EXTRA_UNAVAILABLE_REASON_KEYS` 附加映射；待同步队把 `'baseline-unowned'` 加入 `SYNC_V2_UNAVAILABLE_REASONS` 后需补：`UNAVAILABLE_REASON_KEYS` 主映射 6→7（更新 `v2-labels.test.ts` 的 `length` 断言与 `host-error.ts` 的 `KNOWN_UNAVAILABLE_REASONS` 增加 `'baseline-unowned': true`），并移除/并入 `EXTRA_UNAVAILABLE_REASON_KEYS`。
- 复跑：相关组合（`model/flow/reset-flow/wiring/v2-labels/sync-api/sync-locales`）**149/149 PASS**（0 fail/skip，624.88ms）；`sync-api.test.ts` 78/78；`wiring` 11/11。`npm run typecheck` 本轮末为 **exit 1**，报错均在同步队并行文件 `src/sync/v2/engine/baseline-store.ts:202`（`dir` 未使用）与 `src/sync/v2/engine/runtime.ts:537`（`legacyFallback` 不在 `BaselineStoreOptions`），不在本次界面改动文件；`check:all` 因同一 typecheck 阶段失败（另已修本证据文档的 2 处 markdownlint MD032）。未跑 `npm run build`、未跑全量 `npm test`。
- 真实页面/DOM smoke：**未做**（时间不足，无截图/日志；不谎报）。

## union 集成收口（第三轮，2026-12-23 23:53 Europe/Berlin）

- 同步队已把 `'baseline-unowned'` 加入 `src/ui/sync-v2/availability.ts`。界面侧完成最后对齐：
  - `src/client/sync/v2/v2-labels.ts`：`'baseline-unowned': 'v2.unavailable.reason.baselineUnowned'` 并入 `UNAVAILABLE_REASON_KEYS`（主映射 7 键），删除 `EXTRA_UNAVAILABLE_REASON_KEYS` 旁路，`unavailableReasonKey` 直接查主映射；`STATE_UNREADABLE_ENGINE_KEYS` 的 `'remote-vanished': 'v2.unavailable.reason.remoteVanished'` 保留。
  - `src/ui/sync-v2/host-error.ts`：`KNOWN_UNAVAILABLE_REASONS` 增加 `'baseline-unowned': true`（穷尽 Record 类型已由 typecheck 校验）。
  - `src/client/sync/v2/v2-labels.test.ts`：`Object.keys(UNAVAILABLE_REASON_KEYS).length` 断言 6→7。
  - `src/ui/sync-v2/availability.test.ts`：原因码表穷尽断言补 `'baseline-unowned'`（同步队新增 reason 后该既有断言仍写 5 项导致红，属相关穷尽断言同步更新）。
- 复跑：`v2-labels.test.ts + availability.test.ts` **26/26 PASS**（0 fail/skip，246.98ms）；包含 `model/reset-flow/wiring/sync-api/sync-locales` 的组合 **147/147 PASS**（608.03ms）。
- `npm run typecheck`：**exit 1，但剩余报错全部在同步队并行测试文件 `src/sync/v2/engine/baseline-origin.test.ts`**（第 17 行 `originBaselinePath` 未使用；第 80/83/84/90 行对 `Promise<ManifestV2 | null>` 直接取 `.objects`）；界面文件（`src/client/**`、`src/ui/**`）0 error。`check:all` 因同一 typecheck 阶段会失败（上一轮另已修本证据文档 2 处 MD032 与尾换行，markdownlint 已 0 issues）。
- 未 commit/push/暂存；未改后端、`availability.ts` 本体、计划三件套、`CHANGELOG.md`。真实页面/DOM smoke 仍未做。
