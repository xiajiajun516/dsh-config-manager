# Walkthrough — 同步账本与祖先缓存的有界保留与可达性回收

> 状态：done

## 1 改动

- **账本核心**：`src/sync/v2/state/ledger-retention.ts`（保留策略常量、纯规划函数、planId、水位解析）；`ledger.ts` 增加 `inspectSpace` / `planCleanup` / `collectGarbage` / `readRetention`，按 `.done` mtime 倒序保留最新前缀（100 条 / 256 MiB），blob 按保留记录的 `beforeHash ∪ afterHash` 可达性回收；删除顺序 `.done` → `.jsonl` → 旧临时文件 → 不可达 blob（默认 10 分钟保护窗）；任一已提交事务记录读坏即 blocked 零删除。
- **同步轮接入**：`runtime.ts` 在轮首/轮末持 GLOBAL 执行 `runRetentionMaintenance`（账本回收 + base-blobs 清理；失败只告警）。`base-blob-store.ts` 增加 `inspect`/`planPrune`；`baseline-store.ts` 增加 `collectBaselineKeepHashes`（当前所有 `v2/baseline/*.json` 的 `objects[*].hash`；任一读不出则跳过 base-blob 清理）。
- **手动入口**：`src/sync/v2/space-maintenance.ts` 组合账本与 base-blobs 的统计/预览/执行；`GET/POST /api/dsh-config-manager/sync/v2/ledger` 三段式（`preview` 出 `planId`，`apply` 在写门内重算比对，过期 409 `plan-changed`，阻塞 409 `cleanup-blocked`）；客户端 `SyncApi.getSyncV2LedgerSpace` / `previewSyncV2LedgerCleanup` / `applySyncV2LedgerCleanup`；路由登记与计数测试同步。
- **界面**：`src/client/environment/SyncLedgerSpaceCard.tsx` + `src/ui/sync-v2/ledger-space-view.ts`，挂入 `EnvironmentSpaceView`（`ConfigManagerSection` → `EnvironmentPanel` 传入 `syncApi`/`syncT`）；显示账本与祖先缓存占用、上限、可释放量与超限/阻塞提示；清理二次确认后刷新本卡，并通过 `DiskUsageCard.refreshToken` 触发 fresh 重扫；中英文文案入 `sync-locales.ts`。
- **保留语义**：`v2/ledger/retention.json` 记录淘汰水位；`VersionCatalog` 在无证据且发生过淘汰时返回 `absent + retentionExpired`；`host-restore.ts` 抛 `version-not-retained`，`SyncV2SourceErrorCode` 与客户端标签映射补齐。
- **文档**：`docs/contracts/sync-v2-api-v1.md`、`docs/architecture/sync.md` §14、`docs/known-issues/known-limits.md` §39、`docs/evidence/sync-channel.md`、`docs/evidence/sync-ui-wiring.md`、`CHANGELOG.md`。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| T1 新测试 + 账本回归 | `node --test src/sync/v2/state/ledger-retention.test.ts src/sync/v2/state/ledger.test.ts` | PASS（11 tests/11 pass）；覆盖保留前缀、共享 blob、超预算、保护窗、崩溃残留、损坏阻塞、planId、3 个删除断点、年龄上限与只读统计 |
| T1 既有账本/崩溃/锁回归 | `node --test src/sync/v2/state/ledger.test.ts src/sync/v2/state/state-lock.test.ts tests/sync-v2-crash-cuts.test.ts tests/sync-v2-dual-process-lock.test.ts tests/sync-v2-audit-probes-regression.test.ts` | PASS（24 tests/24 pass） |
| T2 自动回收 + base-blobs | `node --test src/sync/v2/state/base-blob-store.test.ts src/sync/v2/engine/baseline-store.test.ts src/sync/v2/engine/runtime.test.ts` | PASS（49 tests/49 pass；含轮首/轮末回收与 baseline 损坏跳过） |
| T3 路由/契约/客户端 | `node --test tests/conformance/sync-v2-api.test.ts src/client/sync/sync-api.test.ts src/routes/sync-v2.test.ts src/routes/sync-v2-wiring.test.ts` | PASS（exit 0） |
| T3 路由围栏/快照 | `node --test tests/route/route-fence.test.ts tests/route/route-parity.test.ts` | PASS（96 条声明 / 89 条 buildRoutes，计数散文对齐） |
| 版本保留语义与标签 | `node --test src/sync/v2/engine/version-catalog.test.ts src/sync/v2/engine/host-restore.test.ts src/client/sync/v2/v2-labels.test.ts` | PASS（40 tests/40 pass） |
| T4 视图模型/接线/i18n | `node --test src/ui/sync-v2/ledger-space-view.test.ts src/client/environment/sync-ledger-wiring.test.ts tests/i18n-hardcoded-guard.test.ts src/client/sync/sync-locales.test.ts` | PASS（exit 0） |
| T4 真实渲染（隔离预览） | `npx tsdown --config .tmp/design/real-ui/tsdown.preview.config.ts` + `node .tmp/design/real-ui/verify-ledger-space-preview.mjs` | PASS：真实 `SyncLedgerSpaceCard` 在 Chromium 1255 中渲染正常/确认/清理后/超预算/阻塞/空账本；控制台 errors `[]`；截图 `ledger-space-01..06-*.png`（`.tmp/design/real-ui/shots/`，未入库） |
| 类型检查 | `npm run typecheck` | PASS（exit 0） |
| 构建与产物自检 | `npm run build` + `node --test src/client/bundle-selfcontained.test.ts` | PASS（lib/client.js 自包含 1/1） |
| 文档校验 | `npm run docs:lint`；`node scripts/check-plans.mjs`；`node scripts/check-doc-paths.mjs`；`node scripts/check-doc-versions.mjs` | PASS（markdownlint 0 issues；plans OK；missing=0；versions 不一致=0） |
| 全量测试 | `npm test` | 9410 pass / 1 fail / 4 skipped（9415 tests）。唯一失败：`src/ui/sync-v2/read-models.test.ts:286` `projectRestoreResult` 期望对象缺 `existed: undefined` —— 属他人未提交的恢复副本改动，本计划未改该文件、未修复 |
| 全量门禁 | `npm run check:all` | PASS（exit 0；首次仅因新增文件导致 `agent-context-inventory.generated.md` 过期，按提示重新生成后通过） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | ledger-retention/ledger 测试：100 条/256 MiB 最新前缀、共享 blob、最新一条超预算 `overBudget`、年龄上限 |
| AC2 | PASS | ledger-retention 测试：共享 blob 存活、独占/无主 blob 与临时文件保护窗、3 个删除断点重跑收敛 |
| AC3 | PASS | ledger-retention/runtime 测试：崩溃残留、孤立 done、空事务回收；损坏即 blocked 零删除；retention.json 不被误删 |
| AC4 | PASS | base-blob-store/baseline-store/runtime 测试：baseline 根集合、`.sealed`、保护窗、baseline 损坏跳过；本轮收敛写入的祖先字节被基线保住 |
| AC5 | PASS | routes/sync-v2 测试：GET 统计、preview 零写门、过期 planId 409 零删除、合法 planId 清理、blocked 409 cleanup-blocked；conformance/wiring 通过 |
| AC6 | PASS（组件级；整页真实 DSH 未验证） | 隔离预览真实渲染正常/确认/清理后/超预算/阻塞/空账本，控制台 errors `[]`；`http://127.0.0.1:53013` 需要 Host 登录令牌，未能在真实 DSH 页面截整页 |
| AC7 | PASS | version-catalog 测试（发生过淘汰 → `retentionExpired`）；host-restore 测试（`version-not-retained` vs `version-record-invalid`）；v2-labels 与 locales 文案 |
| AC8 | FAIL（仅全量测试 1 条他人在途失败） | `check:all` PASS、typecheck/build/docs/相关测试 PASS；全量 `npm test` 9410/9411 通过，唯一失败与本计划无关（见 §2/§5） |

## 4 决策 / 偏差（Ruling）

- Ruling: 清理额外回收原子写临时文件（`.dshcm.*.tmp`，规则来自 `src/utils/atomic-write.ts` 的 tmp 前缀）— 崩溃残留同源，且与不可达 blob 共用保护窗 — 若忽略，临时文件仍会永久累积。
- Ruling: UI 真实渲染改为独立预览页打包真实组件（mock API）而非已登录 DSH 页面 — `http://127.0.0.1:53013` 要求 Host 登录令牌，且不能读取/修改宿主状态 — 代价是整页外框与真实宿主 token 未验证，隔离预览的 `--dsw-*` 为近似值，已在 `docs/evidence/sync-ui-wiring.md` 如实登记。
- Ruling: 手动清理在账本或 baseline 任一读不出时整体 blocked（而不是只跳过一个 store）— 让 `planId` 与「零删除」语义单一，避免用户以为清了一部分 — 代价是另一边可清理的垃圾也要等故障修复后再清。
- Ruling: 路由计数 95→96、buildRoutes 88→89 同轮更新 `src/index.ts`、`src/routes/index.ts`、`src/routes/kit.ts` 的散文计数 — `tests/route/route-parity.test.ts` 的散文守卫要求 —

## 5 未验证 / 遗留

- 真实 DSH Web 整页截图未做：`http://127.0.0.1:53013` 需要 Host 登录令牌；已用独立预览页真实渲染组件（见 `docs/evidence/sync-ui-wiring.md`）。
- 全量 `npm test` 仍有 1 条与本计划无关的失败：`src/ui/sync-v2/read-models.test.ts:286`（恢复副本 `existed` 字段），来自他人未提交的 `src/ui/sync-v2/read-models.ts` 改动；本计划未触碰该文件。全量重跑前需等对方补齐其测试。
- 本轮未执行 commit：工作树中有其他人未提交的改动（含 `src/sync/v2/engine/host-restore.ts`、`src/ui/sync-v2/read-models.ts` 等），避免把他人改动带入提交。
