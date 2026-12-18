# 回到某一版：后端闭环与生命周期（implementation plan）

**Goal:** 把「回到某一版」从「按 hash 猜来源、双闸口、半成品归档、只写不读的副本」收敛为：所选版本即证据、单锁批量写入、S3/WebDAV 旧版本可取回、安全副本可查可退回且有保留上限。

**依据：** 用户 2026-12-18 的 8 项决策：D1-A、D2-A、D3-A、D4-B、D5-B、D6-B、D7-B、D8-A；适用规则指针 `AGENTS.md`、`docs/architecture/sync-rules.md`、`docs/architecture/recovery-rules.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/plans/README.md`。

## 0 已核实事实

- 引擎恢复每个对象做两遍版本归属解析：`src/sync/v2/engine/port.ts` 的 `restoreVersion` 先 `versions.resolve` 再 `versions.restore`；`src/sync/v2/engine/sources.ts` 的 `buildVersionSource.restore` 不解析，最终 `src/sync/v2/engine/host-restore.ts` 用另一个 `VersionCatalog` 再 `resolve` 一次。
- `VersionCatalog` 的缓存永远不命中：`host-restore.ts` 与 `assemble.ts` 的 `defaultResolveVersion` 每次解析前 `clearCache()`；`version-catalog.ts` 的 `resolveUncached` 顺序跑完本地快照、已提交账本、baseline、远端提交树四个证据源，命中也不短路；`remote-commit-tree-source.ts` 的 `listAndHashPinnedTree` 对清单里每个对象逐个 `read` 再算哈希。
- 恢复入口只接收 `(path, hash)`（`src/routes/sync-v2.ts` 的 `/sync/v2/restore`、`src/sync/v2/engine/port.ts` 的 `restoreVersion`）；客户端 `src/client/sync/sync-api.ts` 的 `restoreObject` 也不发版本号；`expectedCurrentHash` 路由已支持但客户端从未发送。
- 客户端批量恢复由 `src/ui/sync-restore.ts` 的 `runRestoreSerially` 逐项发 POST，每个 POST 在 `src/routes/sync-v2.ts` 经 `withMutationGate` 单独拿一次 GLOBAL 写锁。
- S3/WebDAV 历史归档只写 Manifest：`src/sync/v2/engine/runtime.ts` 的 `archiveAndTrimHistoryManifest`；时间线读取把清单投影成对象（`src/sync/v2/timeline/remote-timeline.ts` 的 `listArchiveV2Timeline` / `readArchiveV2VersionObjects`）；恢复取字节只走本机快照、账本、远端 `provider.read(<对象路径>)`、仅 Git 的历史读取（`host-restore.ts` 的 `resolveBytes`、`remote-timeline.ts` 的 `readHostRemoteV2ObjectBytes`）。S3/WebDAV 的 `remoteCommitTree` 源不可用（`remote-commit-tree-source.ts` 依赖 `openRemoteCommitTreeView`，仅 Git provider 暴露）。
- 安全副本落在 `<syncDir>/v2/restore-tx/<id>/`，只有写入点（`host-restore.ts` 的 `restoreJsonSection` / `restoreVersion`），全仓无读取端、无清理任务；JSON 分支 token 为 `pre-restore/<tokenId>`，文件分支为 `pre-restore/<attempt>`，形状不一致。
- 时间线逐条读：Git 对每个提交 spawn 一次 `git cat-file blob`（`remote-timeline.ts` 的 `listGitV2Timeline`）；归档时间线串行 `provider.read` 最多 50 个清单（`listArchiveV2Timeline`）。客户端 `loadSnapshots` 打开时默认发 `v2Versions()` 且路由默认 `fetch=1`。
- `git status` 中上述文件均无未提交改动（2026-12-18 核对）。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 版本证据改为「所选版本清单优先」：`/restore` 增可选 `snapshotId`，新增 `/sync/v2/restore-batch`；带 `snapshotId` 时只认该版本清单的 `(path, hash)`，不带时回退四源 `VersionCatalog` | D5-B：保留安全目的（任意 hash 不能写任意路径），把证据缩到一份清单 |
| 2 | 取消双重解析：恢复的归属校验只保留一处（host-restore 的目录/清单校验或说明的单一入口），命中即停；移除无效缓存改为按操作范围的 `clearCache` + 远端树单次记忆 | D8-A + D7-B：当前每个对象最坏做 2 次全远端树读取 |
| 3 | 批量恢复单锁：一次 `withMutationGate` 内先整批校验所选版本证据，再逐项写入，失败不中断其余项、已成功不撤回；每项支持 `expectedCurrentHash` | D6-B：避免对象之间被自动同步插队；保留既有失败语义 |
| 4 | S3/WebDAV 归档格式升级：归档清单写入包装对象 `{ schema, schemaVersion, manifest, objects: { [path]: { archiveKey } } }`；对象字节经 provider 栈写入随机键 `history/objects/<uuid>`（继承加密/分块），按 `(path, hash)` 复用；裁剪时只删未被保留清单引用的归档对象 | D2-A：只有清单无法取回已被覆盖的旧对象；不用明文 hash 作键避免泄露|
| 5 | 安全副本统一为 `<syncDir>/v2/restore-tx/<token>/{meta.json,before.bin}`，`safetyCopy = { token, createdAt, existed }`；每个恢复入口结束按「最多保留 50 份、最长 14 天」清理（常量可注入） | D3-A：token 有一致形状与明确生命周期；`existed:false` 表达「退回 = 删除」 |
| 6 | 新增 `GET/POST /sync/v2/restore-copies`：GET 列出保留中的副本（含 `planId`），POST `{ action:'apply', token, planId }` 在写门内重算并执行退回（存在则写回 before，原本不存在则删除），变化回 409 `plan-changed` | 三段式写协议：预览出的计划不能被套到已变化的盘面 |
| 7 | 时间线性能：Git 用一次 `git log` + 一次 `git cat-file --batch` 批量取清单；归档清单读取有界并发（4）；证据短路；每个列表结果不写盘、不加定时任务 | D7-B：只改读取层，不动同步契约 |
| 8 | 清掉死分支与重复实现：`version-catalog.ts` 的 `resolveVersionEvidence === undefined` 兜底、两套字节来源顺序合并为一个函数 | D8-A：零行为收益的维护成本 |

## 2 改动面

- `src/sync/v2/engine/version-catalog.ts`：命中即停、移除死分支、远端树按操作记忆、调整 `collectLocalSnapshot`。
- `src/sync/v2/engine/host-restore.ts`：单一归属校验、`restoreVersions` 批量入口、按所选版本取字节、统一安全副本目录与 token、`existed` 字段、清理调用。
- `src/sync/v2/engine/sources.ts`、`src/sync/v2/engine/assemble.ts`、`src/sync/v2/engine/port.ts`：`restoreVersions` 端口与源；去掉重复解析；同步 `sources.resolve` 的 not-found 映射。
- `src/sync/v2/view-types.ts`：`SyncV2RestoreResult.safetyCopy` 增 `existed`；新增 `SyncV2RestoreBatchRequest/Result` 与 `SyncV2RestoreCopy` 类型。
- 新增 `src/sync/v2/engine/version-selection.ts`：读取并校验所选 `snapshotId`（本地 v1 快照 / `v2git:` / `v2hist:`）的清单与 `(path,hash)` 归属。
- 新增 `src/sync/v2/state/restore-copy-store.ts`：安全副本布局、meta 读写、`prune`、`planId` 计算与原子退回。
- `src/sync/v2/timeline/remote-timeline.ts`：归档包装格式读写、`readArchiveV2ObjectBytes`、Git 批量 `cat-file --batch`、归档读取并发、`readGitV2VersionObjectBytes`（按指定提交直读）。
- `src/sync/v2/security/provider-stack.ts` 或 `src/sync/v2/engine/host-diff.ts`：导出宿主 provider 栈构造（复用 `composeProviderStack`）供归档字节读取。
- `src/sync/v2/engine/runtime.ts`：历史归档写入包装与归档对象复制、裁剪时回收未引用归档对象、失败只记 notice 不阻断已提交清单。
- `src/routes/sync-v2.ts`：`/restore` 收可选 `snapshotId`、`/restore-batch`、`/restore-copies` 两条方法；批量 progress 经 `updateCurrentOperation(env.runs, …)`；路由声明同步 `SYNC_V2_ROUTE_PATHS`；错误出口沿用安全摘要门。
- `src/client/sync/sync-api.ts`：`restoreObject` 增可选 `snapshotId`、新增 `restoreBatch` / `listRestoreCopies` / `applyRestoreCopy`（客户端消费在另一计划）。
- 测试：`src/sync/v2/engine/version-catalog.test.ts`、`history` 相关 `host-restore.test.ts`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`、新增 `version-selection.test.ts`、`restore-copy-store.test.ts`、`remote-timeline.test.ts` 增补、`src/sync/v2/engine/runtime.test.ts` 归档用例、`tests/route/route-fence.test.ts` 与 `route-parity.test.ts` 快照。
- 文档面：`CHANGELOG.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/contracts/sync-v2-error-map.md`、`docs/architecture/sync.md`、`docs/evidence/sync-channel.md`、`docs/known-issues/known-limits.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 单次 `/restore` 与批量 `/restore-batch` 每个 `(path,hash)` 只做一次归属解析；本地/账本已证明时远端树读取次数为 0；批量中多个对象需要远端树时每批最多读一次（测试用计数注入的源断言）；无效缓存与死分支已删。 |
| AC2 | `/restore` 带 `snapshotId` 时：清单内的 `(path,hash)` 成功，清单外或 hash 不符被拒且零写入；不带时沿用四源回退且行为不回归。本地快照、`v2git:`、`v2hist:` 三种 `snapshotId` 各有真实夹具测试。 |
| AC3 | `/restore-batch` 一次请求只取一次写门；整批证据校验失败时零写入；逐项写入中某项失败不影响其余项，结果逐项含 `restored/noop/failed` 与安全副本 token；带 `expectedCurrentHash` 不匹配时该项判 `failed` 且不写盘。 |
| AC4 | S3/WebDAV 新推送的历史版本，在被后续推送覆盖对象后仍可按该版本 `(path,hash)` 取回明文（明文、加密、>16MiB 分块三组真实/内存 provider 用例）；归档对象按 hash 去重复用；裁剪 50 版后仅删除未被引用归档对象；旧格式归档清单仍可列出。 |
| AC5 | 安全副本目录布局与 token 全路径一致；`safetyCopy.existed` 准确（原本不存在为 false）；保留上限与天数生效且不删刚生成的副本；`GET restore-copies` 给出 planId；`POST restore-copies` 在锁内重算，成功退回原字节或删除新文件，盘面变化回 409 且零写入。 |
| AC6 | Git 时间线一次列表最多 1 次 `git log` + 1 次 `cat-file --batch`（以注入执行器参数断言）；归档时间线读取并发有界且结果顺序与串行一致；短路测试证明证据命中后不再调用后续源。 |
| AC7 | `npm run typecheck`、`npm test`（含新增与原有相关用例）、`npm run check:all` 全部通过；文档面与 `CHANGELOG.md` `## [Unreleased]` 已同步。 |

## 4 边界 / 风险

- **归档写放大**：对象存储通道每次推送会为变化的对象复制一份归档字节，旧版本只保留 50 版；归档写入失败只记 `history-manifest-archive-failed` notice，不阻断主清单提交（沿用现有语义）。
- **归档对象回收与并发**：裁剪在清单提交后执行，按当前远端列表计算引用；其他设备的并发推送可能短暂产生未被引用的归档对象，下轮裁剪回收，不因此删主对象/chunks。
- **加密/分块复用**：归档对象必须经与运行时同一 `composeProviderStack` 读回；禁止为归档另造一套加密或分块层（`docs/contracts/sync-v2-api-v1.md` §4）。
- **证据范围**：`snapshotId` 清单证明 `(path,hash)` 属于该版本；本地 v1 快照仍拒绝脱敏/排除条目；`skipped` 与 `nonObjectSections` 口径不因批量而变。
- **安全副本是敏感字节**：`GET restore-copies` 只返回元数据与摘要，不返回字节；`before.bin` 不写日志、不进 run result；token 不可猜（随机 32 hex）。
- **取消/锁**：批量写入在既有写门内执行，不提供中途取消；与「逐项失败继续」不冲突（失败不是取消）。
- **契约兼容**：只增可选字段与新端点，既有 `/restore` / `/versions` / `/snapshot-objects` 成功字段与状态码不变；新错误码登记到 error map 与 conformance。

## 5 非目标

- 不做整版原子事务或失败回滚已成功项（D1-A 保持逐对象语义）。
- 不做客户端界面改动（弹窗后台化、入口文案、副本列表 UI 在 `2026-12-18-sync-restore-background-run` 计划）。
- 不改 v1 快照保留策略、账本保留策略与远端 v2 时间线 50 版上限。
- 不新增定时清理任务；安全副本与归档对象清理只在对应写路径收尾触发。
- 不迁移或改写已有 v1 快照/旧格式归档清单（读到旧格式仍可列出）。
