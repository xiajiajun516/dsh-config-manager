# 同步账本与祖先缓存的有界保留与可达性回收

**Goal:** 给 Sync 2.0 的撤销账本（`<syncDir>/v2/ledger/`）和祖先版本仓（`<syncDir>/v2/base-blobs/`）加确定性保留与可达性回收：自动把数量/字节控制在 100 条事务 + 256 MiB 以内，清掉崩溃残留与无主 blob，并给出「环境 › 空间」里的统计与手动清理入口；已超出保留范围的版本按「不在保留范围」处理。

**依据：** 用户 2026-12-18 确认的第一性原理方案与口径：100 条事务 + 256 MiB 去重后字节、年龄上限可选（默认关闭）、清理入口放「环境 › 空间」、base-blobs 同轮一起做、接受「已清理的版本 = 超出保留期」。适用规则 `AGENTS.md`、`docs/architecture/sync-rules.md`、`docs/contracts/sync-v2-api-v1.md`。

## 0 已核实事实

- 账本布局与硬口径：`src/sync/v2/state/ledger.ts:1-15`；写入顺序为 blob → `<txId>.jsonl` → `<txId>.done`；缺 `.done` 事务不可见（`readRecords` 返回 `null`）。
- 事务生产点：`src/sync/v2/engine/runtime.ts:912-923,1069-1096` 每个有本机改写的任务开一个 `tx-*`，每个对象先 `putBlob(beforeBytes)` 再 append 记录，任务收尾才 `commitTx`；`.done` 的 mtime 是现有列表排序与 cursor 依据（`ledger.ts:242-264`）。
- 读放大：`defaultListUndoTxs` 遍历所有已提交事务并逐条读记录（`src/sync/v2/engine/assemble.ts:231-281`）；`VersionCatalog.collectCommittedLedger` 每次 `resolve` 扫遍所有已提交事务（`src/sync/v2/engine/version-catalog.ts:141-171`）。
- 无删除路径：全仓 `ledger.ts` 没有删除任何 `.jsonl`/`.done`/blob 的代码；崩溃后缺 `.done` 的 `.jsonl` 与它写过的 blob 永久留在盘上。
- 祖先版本仓：`src/sync/v2/state/base-blob-store.ts:1-10` 保存对象双端收敛时的字节（加密通道为 `<hex>.sealed` 密文）；执行器在收敛点经 `onBaseBlob` 写入（`runtime.ts:618-620`），合并时 `readBaseBytes` 先读它（`runtime.ts:611-617`）。它已有 `prune(keepHashes, {minAgeMs})`（`base-blob-store.ts:173-207`），但生产代码没有调用点（只有 `base-blob-store.test.ts`）。
- 基线清单：`<syncDir>/v2/baseline/<groupId>.json`，`BaselineStore.read` 只有 `ENOENT` 返回 `null`，损坏/不可读一律抛错（`src/sync/v2/engine/baseline-store.ts:12-17,62-65`）；`ManifestV2.objects[*].hash` 是 base-blobs 的存活根。
- 排他性：`POST /sync/v2/run` 在整个轮次外层持 GLOBAL（`src/routes/sync-v2.ts:1200-1290`）；自动同步的 v2 轮经 `autoRoundHost` 收进同一次 GLOBAL（`src/sync/v2/engine/host-run.ts:133`、`src/sync/v2/coordinator/run-coordinator.ts:375`）；手动写入口统一用 `withMutationGate`。
- 环境页空间面板：`src/client/environment/EnvironmentSpaceView.tsx:12-18` 目前只渲染 `DiskUsageCard`；`sync` 子区在 `src/core/disk-usage.ts:440-455` 是 `protected`、只报告不清理，`/disk-usage/cleanup` 的候选白名单只有 `tmp` 与 `expired-exports`（`src/routes/backup.ts:303-330`）。
- 版本归属：`VersionCatalog` 三态 `proven/absent/undetermined`；`host-restore.ts:323-329` 把 `absent` 报成 `version-record-invalid: no version ownership evidence`，清理历史后无法区分「从未存在」与「已超出保留期」。
- 路由登记：新增声明需同步 `SYNC_V2_ROUTE_PATHS`（`src/routes/sync-v2.ts:1552-1564`）、`tests/route/route-fence.test.ts`、`tests/route/route-parity.test.ts`（硬编码快照）与 `tests/conformance/sync-v2-api.test.ts`。
- 写入协议先例：`/sync/v2/undo` 的 `action:'preview'` 返回 `planId`，`apply` 必须带 `planId` 并在锁内重算比对，盘面变化回 409 `plan-changed`（`src/routes/sync-v2.ts:989-990,1131-1144`）。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 保留 = 按 `.done` mtime + txId 倒序的「最新前缀」；上限为 **100 条已提交事务** 与 **256 MiB 去重后字节**（保留事务引用的 blob 字节 + 记录文件字节）；年龄上限作为可选策略，默认关闭 | 用户确认的参数；按事务整条淘汰（撤销是全或无）；去重后的字节才是真占盘 |
| 2 | 最新一条事务即使单独超过 256 MiB 也保留，并报告 `overBudget` | 不能为了预算删掉唯一可撤销点，也不能静默无限涨 |
| 3 | blob 存活 = 保留事务记录里出现的 `beforeHash ∪ afterHash`；用可达性 mark-sweep，不记引用计数 | 引用计数崩溃即漂移；mark-sweep 每次从记录真源重算，幂等可自愈 |
| 4 | 缺 `.done` 的 `.jsonl`（崩溃残留）与缺 `.jsonl` 的 `.done` 视为无主垃圾；有任意一个已提交事务记录读坏时本轮跳过全部删除并显性报告 | 前者对用户不可见；后者读不出引用集合，删任何 blob 都可能误伤 |
| 5 | 触发点只有两类：v2 同步轮的轮首与轮末（已持 GLOBAL 的路径）、手动清理（`withMutationGate`）；不设独立定时器 | 只有排他时才能判定「无 `.done` 不是另一个进程正在写」；轮首兼作启动恢复 |
| 6 | 删除顺序固定：`.done` → `.jsonl` → 不可达 blob（blob 另有 `minAgeMs` 保护窗口，默认 10 分钟）；每步幂等 | 任一时刻崩溃只留下垃圾，绝不出现「记录还在、blob 没了」的伪可撤销事务 |
| 7 | base-blobs 存活 = 所有 `v2/baseline/*.json` 的 `objects[*].hash`；任一 baseline 不可读则跳过 base-blob 清理并报告；复用现有 `prune` | 与账本共用排他/可达性机制，但根集合不同，不能一起删 |
| 8 | 手动清理 = 同一策略的「立即执行」；新增 `GET/POST /api/dsh-config-manager/sync/v2/ledger`：GET 返回统计，POST `{action:'preview'}` 返回 `planId` 与将删/将留清单，`{action:'apply',planId}` 在写门内按当前盘面重算比对，过期回 409 `plan-changed` | 删撤销历史不可逆，沿用现有三段式协议；不并入 `/disk-usage/cleanup` 的「可重建区」候选，保持空间面板的 protected 边界 |
| 9 | 账本保留水位写入固定大小的 `v2/ledger/retention.json`；`VersionCatalog` 无证据且曾发生淘汰时返回保留窗口语义，恢复报专用码 `version-not-retained`（不复用「从未存在」） | 让「已清理 = 超出保留期」在错误码与文案上可区分；该文件固定大小，不随历史增长 |

## 2 改动面

- `src/sync/v2/state/ledger.ts`、新增 `src/sync/v2/state/ledger-retention.ts`：策略常量、纯规划函数（保留前缀/可达集合/planId）、`collectGarbage`、空间统计、`retention.json` 水位；`ledger.test.ts` 与新增单测。
- `src/sync/v2/engine/runtime.ts`、`src/sync/v2/state/base-blob-store.ts`、新增基线哈希枚举辅助：轮首/轮末调用账本回收与 base-blob 清理；失败只记 notice/告警、不让已发生的数据面对失败；`runtime.test.ts`、`base-blob-store.test.ts`。
- `src/sync/v2/engine/host-restore.ts`、`src/sync/v2/engine/version-catalog.ts`、`src/sync/v2/view-types.ts`、`src/client/sync/v2/v2-labels.ts`、`src/client/sync/sync-locales.ts`：`version-not-retained` 错误码、保留窗口语义与中英文文案。
- `src/routes/sync-v2.ts`、`src/client/sync/sync-api.ts`：`/sync/v2/ledger` 的 GET/POST、三段式清理、路由登记与客户端方法。
- `src/client/environment/EnvironmentSpaceView.tsx`、新增空间卡组件、`src/ui/` 纯视图模型（可 node 测试）：账本与 base-blobs 统计、上限、`overBudget`、确认与结果态；清理后刷新本卡与 `DiskUsageCard`（fresh）。
- 测试：`src/sync/v2/state/*`、`src/sync/v2/engine/*`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`、`tests/route/route-fence.test.ts`、`tests/route/route-parity.test.ts`、`src/client/sync/sync-api.test.ts`、环境页接线测试、i18n guard。
- 文档面：`docs/contracts/sync-v2-api-v1.md`（新端点、保留/有界证据语义）、`docs/architecture/sync.md`（保留与回收机制）、`docs/known-issues/known-limits.md`（账本/base-blobs 保留限制）、`docs/evidence/sync-channel.md`（实测证据）、`docs/evidence/sync-ui-wiring.md`（空间入口）、`CHANGELOG.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 一轮同步结束后，已提交事务数 ≤ 100 且（保留记录 + 去重后存活 blob）字节 ≤ 256 MiB；最早的事务/其独占 blob 被整条淘汰；最新一条单独超预算时保留并标 `overBudget` |
| AC2 | 被淘汰事务与保留事务共享的 blob 不删；只被淘汰事务或无主残留引用的 blob 被删；未超 `minAgeMs` 的不可达 blob 暂留；在删 `.done`/`.jsonl`/blob 的每个断点注入失败后重跑收敛且不留悬空引用 |
| AC3 | 轮首在锁内回收崩溃残留（缺 `.done` 的 `.jsonl` 与缺 `.jsonl` 的 `.done`）；任一已提交事务记录损坏时本轮零删除并报告；`retention.json` 不被当作事务或 blob |
| AC4 | 轮末/手动清理后，base-blobs 只保留被当前任一 baseline 清单引用的 hash（及保护窗口内的新文件）；任一 baseline 不可读则零删除并报告；`.sealed` 文件同样被识别和回收 |
| AC5 | `GET /sync/v2/ledger` 只读返回账本/base-blobs 大小、事务数、上限与 `overBudget`；`POST action:'preview'` 零写入并返回 `planId` 与将删/将留；带过期 `planId` 的 `apply` 回 409 `plan-changed` 且零写入；合法 `apply` 在写门内完成；路由围栏/计数/conformance 测试通过 |
| AC6 | 「环境 › 空间」显示账本与 base-blobs 占用、保留上限与超限状态；清理按钮先展示将释放的字节与将删清单，确认后执行并刷新统计；中英文文案完整；真实渲染截图覆盖正常/超限/确认/空态且控制台零错误 |
| AC7 | 曾发生淘汰后，对不在保留证据中的 `(path,hash)` 恢复返回 `version-not-retained`（不再报「从未存在」）；未发生淘汰时行为不变；UI 有对应文案 |
| AC8 | `npm run typecheck`、相关测试、`npm run build`、`npm run check:all` 全通过；`CHANGELOG.md` 与四份文档已更新；`walkthrough.md` 状态为 `done` |

## 4 边界 / 风险

- 单条新事务自身超过 256 MiB 时无法在不丢撤销点的前提下满足预算；保留并显性报 `overBudget`（空间卡可见），这是有意的上界例外。
- 账本 `.jsonl` 损坏会阻塞回收（零删除 + 报告）；不引入「猜着删」，修复或人工处理前上限可能继续被突破，必须可见。
- `GLOBAL` 锁只保证轮次之间互斥；账本自身的写锁只包单次 `putBlob/appendRecord/commitTx`，所以 GC 绝不能在无 GLOBAL 的路径调用（包括测试之外的直接调用）。
- `minAgeMs` 保护窗意味着崩溃残留的 blob 最坏晚一个窗口回收；`.jsonl`/`.done` 无保护窗，轮首即清。
- 新路由会让 `tests/route/route-parity.test.ts` 的硬编码计数变化，必须与实现同一提交更新，不绕过快照。
- 空间卡和 `DiskUsageCard` 各自请求；清理后 `DiskUsageCard` 需用 fresh 重新拉取才能与清理后的数字一致，否则会短暂显示旧值。
- 淘汰水位只能说明「发生过超出保留期的清理」，无法证明某个具体 `(path,hash)` 曾被哪条已删事务引用；因此错误文案必须写成「不在保留范围内（未找到或已超出保留期）」，不能断言它一定存在过。
- 加密通道的 base-blobs 是密文文件，盘面字节按密文文件大小统计；保留判据仍按明文 hash。

## 5 非目标

- 不改 v1 快照保留策略、远端 v2 时间线（git 历史 / `history/manifests`）的保留条数，不新增定时清理任务。
- 不做「清空全部撤销历史」的手动选项；不做预算/年龄上限的界面可配置项（先用常量 + 测试注入）。
- 不合并 `v2/ledger/blobs` 与 `v2/base-blobs` 为同一个内容寻址池；不重构 `VersionCatalog` 的持久化模型。
