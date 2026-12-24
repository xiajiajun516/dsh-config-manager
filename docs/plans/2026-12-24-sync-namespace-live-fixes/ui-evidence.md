# 界面配合证据（T2/AC2、T3/AC3 · 真机反馈修复）

> 任务：`docs/plans/2026-12-24-sync-namespace-live-fixes/` 的界面部分：T2/AC2（fresh clean 时不再显示旧自动同步失败横幅）、T3/AC3（成功推送/拉取后数据位置卡显式重读 namespace）。
> 约束：只改 `src/client/sync/**`、`src/ui/sync-*/**` 与测试、本证据文件；不改后端 `src/sync/**`/`src/routes/**`、计划三件套、`CHANGELOG.md`；不 commit/push/暂存。

## 根因与修法

### T2 页面级失败横幅

- 根因：`use-sync-diff.ts` 的页面级 `alerts`/`headline` 直接用 `autosyncByChannel[channel].lastRunStatus/lastRunMessage`；手动推送成功不更新自动同步的 lastRun，旧失败在自动同步未再跑时一直显示。
- 修法：
  - `src/ui/sync-overview.ts` 新增纯函数 `isFreshCleanOverview(overview)`：`kind==='ready' && stale !== true && total === 0 && pending === 0`。
  - `syncHeadline`：`busy` 最优先；其后 fresh clean 直接返回 `upToDate`（不再被 `lastRunStatus==='failed'` 压成 failed）；其余顺序不变。
  - `syncPageAlerts`：输入新增可选 `overview?: SyncOverview`；仅当传入且为 fresh clean 时抑制 failure 条（冲突条不受影响）；旧调用不传 `overview` 语义保持不变。
  - `src/client/sync/use-sync-diff.ts` 把 `overview` 事实传入 `syncPageAlerts`；未改 `AutosyncCard` 的事实语义。
- 覆盖：fresh clean 抑制、stale/pending/有差异/unavailable/request-failed/shape-mismatch/disabled/idle 保留、busy 优先、autosync `ok`/`skipped` 无 lastFailure 不显示、旧调用兼容。

### T3 成功同步后的显式刷新

- 根因：数据位置卡只靠 `refreshSignal` 上升沿（`state.loading || pageTop.refreshing`）触发重读，loading/refreshing 重叠会丢上升沿，且在途时 `loadInFlightRef` 会跳过。
- 修法：
  - `src/ui/sync-namespace/model.ts` 新增纯函数 `namespaceNonceChanged(previous, next, enabled)`。
  - `use-sync-namespace.ts` 新增 `refreshNonce?: number`：独立 effect 记录上一次 nonce，`namespaceNonceChanged` 为真即 `void load(...)`，**不看上升沿、不检查 `loadInFlightRef`**；沿用 `loadSeqRef` 丢弃迟到响应、卸载后不 setState。
  - `SyncNamespaceCard.tsx` 新增 `refreshNonce?: number` 并透传给 hook。
  - `use-sync-panel-controller.ts` 新增 `namespaceTick` state（返回给 Panel）；成功事件递增：v2 推送（`v2Notice.tone !== 'error'`）、v1 推送（`report.ok` 分支）、v2 拉取/合并（`notice.tone !== 'error'`）、v1→v2 迁移 `onApplied`。失败不递增（`toast.error` 失败分支不触碰）。
  - `SyncPanel.tsx` 传 `refreshNonce={namespaceTick}` 给数据位置卡。
- 覆盖：token 变化触发重读、在途不被跳过（源码守卫确认 nonce effect 不引用 `loadInFlightRef`）、失败不递增、成功点与具体成功事件绑定（不靠 `lastSyncAt`）。

## 改动文件

- `src/ui/sync-overview.ts`：`isFreshCleanOverview`；`syncHeadline` fresh clean 优先 `upToDate`；`syncPageAlerts` 可选 `overview` 抑制 failure 条。
- `src/client/sync/use-sync-diff.ts`：`syncPageAlerts` 传入 `overview`。
- `src/ui/sync-namespace/model.ts`：`namespaceNonceChanged`。
- `src/client/sync/namespace/use-sync-namespace.ts`：`refreshNonce` 选项与显式刷新 effect。
- `src/client/sync/namespace/SyncNamespaceCard.tsx`：`refreshNonce` prop 透传。
- `src/client/sync/use-sync-panel-controller.ts`：`namespaceTick` state + 成功路径递增 + 返回。
- `src/client/sync/SyncPanel.tsx`：解构 `namespaceTick` 并传 `refreshNonce={namespaceTick}`。
- 测试：
  - `src/ui/sync-overview.test.ts`：A-06（fresh clean 抑制 + busy 优先）、A-07（8 种非 clean 保留）、A-08（ok/skipped 无旧错误 + 旧调用兼容）。
  - `src/ui/sync-namespace/model.test.ts`：NS-17（`namespaceNonceChanged` 边界）。
  - `src/client/sync/namespace/sync-namespace-wiring.test.ts`：NSW-12（T2/T3 接线守卫）；并同步更新既有 NSW-04 的两处断言（Card 新增 `refreshNonce`、hook 调用含 `refreshNonce` 透传）。

## 验证（真实执行）

- 相关组合（`sync-overview` + `src/ui/sync-namespace/*` + `sync-namespace-wiring` + `sync-api` + `sync-locales` + `config-dirty` + `config-clear-guard` + `run-store`）：**227/227 PASS**，0 fail/skip，duration_ms 1952.64。
- `src/ui/sync-overview.test.ts`：18/18 PASS；`sync-namespace-wiring.test.ts`：12/12 PASS。
- `npm run typecheck`：exit 0。
- `npm run check:all`：exit 0（含 check:css/i18n/docs/layout/typecheck）。
- `npm run build`（仅 build 用 `TEMP=TMP=.tmp/buildtmp`）：exit 0（Build complete 3248ms）；`node --test src/client/bundle-selfcontained.test.ts`：1/1 PASS。
- 未跑全量 `npm test`（本轮不要求）。

## AC2 / AC3 判定

- **AC2（纯模型/接线已覆盖，判定通过代码与测试）**：fresh clean 时页面级失败横幅与 `failed` 标题被抑制；diff 不可用/有 pending/stale 等仍显示；`AutosyncCard` 未改；`A-06/A-07/A-08` + `NSW-12` 覆盖。
- **AC3（代码/接线已覆盖，真实 DOM 未做）**：成功 v2 推送/拉取、v1 推送、迁移应用后递增 `namespaceTick`；`useSyncNamespace` 的 `refreshNonce` effect 一定发起新读取（无视在途/上升沿）；`NS-17` + `NSW-12` 覆盖。

## 未覆盖 / 遗留（如实）

- **未做真实页面/DOM 或隔离实例 mock 验证**（本轮时间用于实现与单测/门禁；无截图/日志）。审查若要求真实 DOM「初始 `initialized:false` → 同步成功后 `initialized:true` 显示更新」需按现有隔离实例补验。
- v1 合并确认视图（`SyncConfirmView` 内完成确认后）未单独接入 `namespaceTick`；`runSync` 只返回确认会话、真正写盘在确认视图内。已覆盖 v1 推送成功、v2 推送/拉取、v1→v2 迁移应用；若审查认为 v1 合并确认也需覆盖，可在确认完成回调处补一次 `setNamespaceTick`。
- 未改 `CHANGELOG.md`、计划三件套、后端、旧画布、`.archify/`。
