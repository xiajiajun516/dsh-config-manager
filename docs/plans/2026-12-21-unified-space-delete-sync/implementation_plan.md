# Sync 2.0 账本与祖先缓存整块删除（manual wipe）

**Goal:** 为统一「占用与删除」页在现有 `POST /api/dsh-config-manager/sync/v2/ledger` 上新增 `wipe-preview` / `wipe-apply` 两个 action：只读预览并产出独立 planId，写门内重算比对后整块清空 `<syncDir>/v2/ledger` 与 `<syncDir>/v2/base-blobs` 的内容；不触碰 v2 其它状态与 sync 配置/工作副本/快照；旧 `GET`/`preview`/`apply`（保留策略清理）语义保持不变。

**依据：** 同步队长派工（2026-12-21，Timeline tree=tree-4025cbacd044c053 / tasks=sync-wipe）；用户已批准 `.tmp/unified-space-mockups/README.md`；适用规则 `AGENTS.md`、`docs/architecture/sync-rules.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/plans/README.md`。

## 0 已核实事实

- `src/sync/v2/space-maintenance.ts` 现有 `readSyncV2LedgerSpace` / `previewSyncV2LedgerCleanup` / `applySyncV2LedgerCleanup` 是保留策略清理；`SyncV2SpaceCleanupError` 仅 `plan-changed | cleanup-blocked`。
- `src/routes/sync-v2.ts:1726-1786` 的 `/sync/v2/ledger` handler：GET 只读；POST 只允许 `preview`/`apply`（缺省 `preview`），`apply` 经 `withMutationGate('sync-v2-ledger-cleanup')`，`SyncV2SpaceCleanupError` 映射 `plan-changed` → 409 `unavailable('invalid-request', { detail: 'plan-changed' })`、`cleanup-blocked` → 409 `unavailable('state-unreadable', { detail: 'cleanup-blocked' })`。
- 账本目录：`<syncDir>/v2/ledger`（`blobs/<64-hex>`、`<txId>.jsonl/.done`、`retention.json`、临时文件；常量 `LEDGER_DIR_NAME`、`LEDGER_BLOBS_DIR_NAME` 在 `src/sync/v2/state/ledger.ts`）。祖先缓存目录：`<syncDir>/v2/base-blobs`（`BASE_BLOBS_DIR_NAME`，`src/sync/v2/state/base-blob-store.ts`）。两者 `inspect` 均为只读且缺失目录按 0 处理。
- `VersionCatalog`（`src/sync/v2/engine/version-catalog.ts`）证据源为 local-snapshot / committed-ledger / baseline-manifest / remote-commit-tree；`retention.json` 缺失时 `ledger.readRetention()` 返回 `evictedAny:false`，无证据即 `absent`；`host-restore.ts:491-499` 对 `absent` 且无 `retentionExpired` 抛结构化 `version-record-invalid`。
- `undo` 列表（`src/sync/v2/engine/assemble.ts:235`）经 `ledger.listCommittedTxEntries()`，目录缺失返回 `[]`。
- 测试基线：`src/routes/sync-v2.test.ts` 已有 ledger cleanup 用例（`makeHarness` 记录 `withMutationGate` op）；`tests/conformance/sync-v2-api.test.ts` 覆盖 14 条路由路径对应与 undo/conflict 契约；现有 `space-maintenance` 无独立测试文件。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 在 `space-maintenance.ts` 新增 `previewSyncV2LedgerWipe` / `applySyncV2LedgerWipe`，与保留策略 cleanup 完全独立 | 手工整块删除不是保留策略清理，独立函数/独立 planId 域避免互认与互相破坏 |
| 2 | 只操作白名单根 `<syncDir>/v2/ledger` 与 `<syncDir>/v2/base-blobs`，用 `lstat` 递归扫描全部条目 | 不接受任意路径；删除范围固定且与页面行一致 |
| 3 | 目标根或任一条目是符号链接、非目录/非普通文件、不可读 → `cleanup-blocked` 且零删除 | 不跟随符号链接、不越界；先全量校验再删除，避免删了一半才发现不安全 |
| 4 | 删除前逐项 `lstat` 复核；先删文件（`unlink`）再按深度倒序 `rmdir` 空目录；保留两个空根目录 | 不整目录 `rm -rf` 裸删；根目录保留后 store 首次写入自动重建，空状态幂等 |
| 5 | planId = `sha256:` + sha256(`{schema:'dcm-sync-space-wipe-v1', roots, entries[{root,path,kind,size,mtimeMs}]}` 排序 JSON) | 绑定用途标签与当前待删清单；内容/结构变化（含新增事务或 blob）即变化；与 cleanup planId 不可能互认 |
| 6 | `wipe-preview` 走 `withTimeout`（30s）；`wipe-apply` 走 `withMutationGate('sync-v2-ledger-wipe', ...)`，门内重新扫描比对，不符 409 `plan-changed`，阻塞/不安全 409 `cleanup-blocked`，均零删除 | 遵守写操作三段式与既有写门语义；op 名与现有 `sync-v2-ledger-cleanup` 对齐 |
| 7 | 删除 ledger 全部内容（含 `retention.json`），不写新水位；wipe 后按「无账本/无 blobs」语义：`VersionCatalog` 返回 `absent`，undo 列表为空，restore 结构化 `version-record-invalid`，绝不抛未分类 500 或假装可恢复 | 用户确认「整块删」；沿用现有无账本语义；不私自保留/伪造状态 |
| 8 | 运行中心标签不登记（`KNOWN_RUN_OPS` 不含新 op）；`src/ui/**` 属界面队/禁止改 | 现有 `sync-v2-ledger-cleanup` 同样未登记、按未知 op 兜底；不越界 |
| 9 | 不在 `applySyncV2LedgerWipe` 外层加宿主超时 | 与现有 cleanup apply 一致：写不设宿主超时，避免超时后仍在写盘的竞态 |

## 2 改动面

- `src/sync/v2/space-maintenance.ts`：新增 wipe 扫描/planId/preview/apply；复用 `SyncV2SpaceCleanupError`。
- `src/sync/v2/view-types.ts`：新增 `SyncV2LedgerWipePreview`（`{planId, totalBytes}`）与 `SyncV2LedgerWipeApplyResult`（`{freedBytes}`）。
- `src/routes/sync-v2.ts`：`/sync/v2/ledger` 增加 `wipe-preview` / `wipe-apply` 分支、action 校验文案、错误映射与 `withMutationGate('sync-v2-ledger-wipe')`。
- `src/sync/v2/space-maintenance.test.ts`（新增）：wipe 单元/安全/幂等/后续语义测试。
- `src/routes/sync-v2.test.ts`：路由层 `wipe-preview`/`wipe-apply`、400、planId 跨模式、写门 op、阻塞映射测试。
- `tests/conformance/sync-v2-api.test.ts`：wipe happy path 与关键错误契约。
- 文档面：`docs/contracts/sync-v2-api-v1.md`（第 10 条端点行为、错误码、planId 域、wipe 后语义与安全边界）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `POST /sync/v2/ledger {action:'wipe-preview'}` → 200 `available({ planId, totalBytes })`，只读零写入，`totalBytes` 等于 ledger+base-blobs 递归全部待删文件字节；不可读/符号链接目标返回 409 `state-unreadable` detail `cleanup-blocked`，不拿 0 冒充 |
| AC2 | `wipe-apply` 过 `withMutationGate('sync-v2-ledger-wipe')`；planId 在门内重算不符 → 409 `unavailable('invalid-request', {detail:'plan-changed'})` 零删除；阻塞/不安全 → 409 `unavailable('state-unreadable', {detail:'cleanup-blocked'})` 零删除；缺/空 planId、未知 action、非法 body → 400 |
| AC3 | `wipe-apply` 成功 → 200 `available({ freedBytes })`；ledger 与 base-blobs 内容清空、`GET /sync/v2/ledger` 与 `inspectSpace` 统计归零、`freedBytes` 等于实际删除字节；baseline/tasks/conflicts/restore-tx/diff cache 等其它 v2 文件与 sync 配置/工作副本/快照逐字节不变；目录为空/不存在时幂等返回 0 字节成功 |
| AC4 | 符号链接目标/条目均不跟随（lstat 拒绝）、白名单目录外零删除；一个目标不安全时另一个目标也零删除 |
| AC5 | wipe planId 绑定 schema 与待删清单；与 cleanup planId 互认拒绝（双向 409 `plan-changed` 零删除）；盘面变化后旧 planId 失效 |
| AC6 | 现有 GET/preview/apply（保留策略清理）响应字段与行为不变，相关回归与 conformance 通过 |
| AC7 | wipe 后 `VersionCatalog` 对仅存于账本的历史版本返回 `absent`、undo 账本列表为空、restore 返回结构化错误（`version-record-invalid`），无未分类 500/假成功 |
| AC8 | `docs/contracts/sync-v2-api-v1.md` 与 conformance 更新；先红后绿证据留存；相关 node 测试、`npm run typecheck`、`npm run check:all`（若被并行队半成品阻断则记录原文）通过；`git remote -v` 正确、暂存区为空；计划三件套与 `node scripts/check-plans.mjs` 通过 |

## 4 边界 / 风险

- 删除过程中发生 OS 级 I/O 错误（校验通过后）：请求如实失败（route 走 failure 信封），可能留下部分已删；再次 preview → apply 可幂等清尾，不返回 200 假成功。
- 写入竞态：wipe-apply 持 GLOBAL 写门串行；planId 比对在门内完成。
- `syncDir/v2` 本身若为符号链接/非目录也判 `cleanup-blocked`；`syncDir` 路径中的上层符号链接按配置根解析，不在检查范围。
- 目标根不存在（`v2` 或两个目录缺失）视为空账本：preview 0 字节，apply 0 字节成功，不创建目录。
- 不删 `v2/baseline`（合并基线）与 `v2/restore-tx` 等其它状态；祖先缓存删除后下次三方合并按现有缺祖先路径处理。

## 5 非目标

- 不改 `src/client/**`、`src/ui/**`（界面队）、`src/routes/backup.ts`、`src/core/disk-usage.ts`（备份队）。
- 不新增/修改路由路径，不改 `SYNC_V2_ROUTE_PATHS` / `SYNC_V2_API` / 路由计数。
- 不改现有保留策略 cleanup 逻辑、不改变 GET/preview/apply 旧字段与行为；不改同步协议/端点/数据面。
- 不改 `CHANGELOG.md`（界面队统一写一条）、不改其他队计划、`.archify/`、全局 `~/.dsh/AGENTS.md`；不 commit/push/暂存。
