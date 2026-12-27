# Sync 2.0 数据面与执行 API 契约（sync-v2-api-v1）

> 定位：对外数据格式与协议契约 ｜ 真源：src/schema/ 与 tests/conformance/ ｜ 最后核对：2026-12-27

- 适用插件版本：`dsh-config-manager@0.19.3`（与 `package.json` 的 `version` 一致）

## 1. 统一信封与状态码

所有 `/api/dsh-config-manager/sync/v2/*` 端点均返回 `SyncV2Result<T>` 判别联合：

- 成功：`HTTP 200` + `{ "available": true, "data": T, "state"?: SyncV2StateProbe }`
- 不可用 / 拒绝：`{ "available": false, "reason": SyncV2UnavailableReason, "detail"?: string, "state"?: SyncV2StateProbe }`

| `reason` | HTTP 状态 | 语义 |
| --- | --- | --- |
| `invalid-request` | 400 | 请求参数非法（`detail` 为 ASCII 机器码/说明） |
| `not-found` | 404 | 任务、冲突路径、版本或已提交事务不存在 |
| `engine-not-implemented` | 501 | 宿主未接入引擎或运行入口 |
| `state-unreadable` | 503 | 状态损坏、缺少数据源能力（`capability-missing`）或安全门拒绝 |
| `timeout` | 503 | 有界读取超时（可重试） |

## 2. 端点契约

| # | 方法与路径 | 写门 | 请求体 / 查询 | 响应 `data` |
| --- | --- | --- | --- | --- |
| 1 | `GET /api/dsh-config-manager/sync/v2/tasks` | 否 | `?state=queued\|running\|succeeded\|failed\|dead\|cancelled` | `SyncV2TaskRow[]` |
| 1b | `POST /api/dsh-config-manager/sync/v2/tasks` | 否（控制动作） | `{ "action": "cancel"\|"pause"\|"resume", "id": string }` | `{ "id": string, "action": string }` |
| 2 | `GET /api/dsh-config-manager/sync/v2/dashboard` | 否 | — | `SyncV2DashboardView`（五计数 + `total`） |
| 3 | `POST /api/dsh-config-manager/sync/v2/diff` | 否 | `{ "groupId"?: string \| null, "preferCache"?: boolean, "channel"?: "git"\|"webdav"\|"s3"\|"gist" }` | `SyncV2DiffView`（六类差异含 `unknown`）。`channel` 缺省 = 活动 `transport`；显式传入时按该通道解析配置/凭据/基线并在该通道上下文执行。`preferCache:true` 且存在匹配该通道配置与分区选择的缓存时立即返回上次成功结果，并带 `cacheAgeMs`（先画出来、**必须**再发一次不带 `preferCache` 的 fresh 请求重验；不得把带 `cacheAgeMs` 的结果当已验证结论）；无缓存或指纹不符时按 fresh 计算 |
| 4 | `GET /api/dsh-config-manager/sync/v2/devices` | 否 | — | `SyncV2DevicesView` |
| 5 | `POST /api/dsh-config-manager/sync/v2/restore` | 是 | `{ "path": ObjectPath, "hash": ContentHash, "expectedCurrentHash"?: ContentHash\|null, "snapshotId"?: string, "channel"?: "git"\|"webdav"\|"s3"\|"gist" }` | `SyncV2RestoreResult`（含 `safetyCopy: { token, createdAt, existed }`）。`channel` 缺省 = 活动 `transport`；显式传入时按该通道取所选版本与对象。带 `snapshotId`（仅 `v2git:<sha>` / `v2hist:<file>`；v1 快照目录名 400）时只认该版本清单内的 `(path, hash)`，清单外/不一致返回 404 且零写入；不带时沿用四源版本归属校验 |
| 5b | `POST /api/dsh-config-manager/sync/v2/restore-batch` | 是 | `{ "snapshotId": string, "items": [{ "path", "hash", "expectedCurrentHash"?: ContentHash\|null }], "channel"?: "git"\|"webdav"\|"s3"\|"gist" }`（1–200 项，路径不得重复） | `SyncV2RestoreBatchResult`：`{ snapshotId, items: [{ path, hash, action: 'restored'\|'noop'\|'failed', safetyCopy, reason? }], restored, noop, failed }`；整批只过一次写门、先整批校验所选版本（失败零写入），再逐项写入；某项失败只记该项，已成功项不回滚；`channel` 缺省 = 活动 `transport` |
| 5c | `GET/POST /api/dsh-config-manager/sync/v2/restore-copies` | GET 否 / POST 是 | GET 无参；POST `{ "action": "apply", "token": <32 hex>, "planId": <64 hex> }` | GET `{ copies: [{ token, createdAt, path, existed, beforeHash, targetHash, planId }] }`（只元数据，不含字节）；POST 在写门内按当前盘面重算 `planId`，一致则写回原本字节（`existed:false` 时删除本次新建对象），不一致返回 409 `invalid-request`（detail=`plan-changed`）且零写入 |
| 6 | `POST /api/dsh-config-manager/sync/v2/conflict` | `list`/`preview` 否；`resolve`/`resolve-batch` 是 | `preview`: `{ "path": ObjectPath }`；`list`: `{ "action": "list" }`；`resolve`: `{ "action": "resolve", "path", "choice": "keep-local"\|"use-remote"\|"delete", "planId" }`；`resolve-batch`: `{ "action": "resolve-batch", "choice": "keep-local"\|"use-remote", "items": [{ "path", "planId" }] }`（1–2000 项，不得重复） | `preview` 返回 `SyncV2ConflictView`（三侧）；`list` 返回 `{ conflicts }`（每项可带可选 `sectionId`）；`resolve-batch` 返回 `{ choice, requestedAt, applied: [{ path, planId }], failed: [{ path, reason }] }`，整批只做一次远端观察与一次冲突库写入，逐项复核 `planId` 与三侧事实，失败项不写入 |
| 7 | `POST /api/dsh-config-manager/sync/v2/undo` | `list`/`detail`/`diff`/`preview` 否 / `apply` 是 | `list`: `{ "action": "list", "limit"?: 1..50, "cursor"?: string, "query"?: string, "source"?: "local"\|"remote"\|"merge"\|"delete", "sectionId"?: SectionId, "since"?: ISO }`；`detail`: `{ "action": "detail", "txId" }`；`diff`: `{ "action": "diff", "txId", "path" }`；`preview`: `{ action?: "preview", txId }`；`apply`: `{ "action": "apply", "txId", "planId" }` | `list` 返回 `{ txs, nextCursor }`（摘要含 `txId`/`at`/`sectionId`/`objectCount`/`sourceCounts`/代表路径 `paths`）；`detail` 返回逐路径 `action`/`source`/`beforeHash`/`afterHash`/`undo` 判定；`diff` 返回该事务内路径的 `before→after` 行级差异或 `{ available:false, reason }`；`preview` 返回带 `planId` 的 `SyncV2UndoView`（缺 `.done` 报 404）；`apply` 锁内校验 `planId` 后返回 `SyncV2UndoApplyResult`（盘面变更返 409 `plan-changed`） |
| 8 | `POST /api/dsh-config-manager/sync/v2/run` | 是 | `{ "action": "enqueue"\|"run", "sections": SectionId[], "direction"?: "pull"\|"push"\|"bidirectional", "maxTasks"?: number, "channel"?: "git"\|"webdav"\|"s3"\|"gist" }` | `{ "enqueued": string[], "busy": boolean, "report": SyncV2RunReportView \| null }`；`channel` 缺省 = 活动 `transport`；显式传入时任务写入 `payload.channel` 并由该通道 runtime 消费（全局单轮锁不变） |
| 9 | `GET /api/dsh-config-manager/sync/v2/snapshot-objects` | 否 | `?snapshotId=<dirName>&channel=<optional>` | `SyncV2SnapshotObjects`（含文件类与明文 JSON 分区对象）；`channel` 缺省 = 活动 `transport` |
| 10 | `GET/POST /api/dsh-config-manager/sync/v2/ledger` | `GET` / `preview` / `wipe-preview` 否；`apply` / `wipe-apply` 是 | `GET` 无请求体；`POST { "action": "preview" }`；`apply` 为 `{ "action": "apply", "planId" }`；`wipe-preview` 为 `{ "action": "wipe-preview" }`；`wipe-apply` 为 `{ "action": "wipe-apply", "planId" }` | `GET` 返回 `SyncV2LedgerSpaceStats`（账本/base-blobs 占用、保留上限、当前清理计划摘要含 `planId`）；`preview` 返回 `SyncV2SpaceCleanupPreview`；`apply` 锁内按当前盘面重算并比对 `planId`，返回 `SyncV2SpaceCleanupApplyResult`；`wipe-preview` 返回 `SyncV2LedgerWipePreview`（`{ planId, totalBytes }`）；`wipe-apply` 锁内重算比对独立 `planId` 后整块清空 ledger 与 base-blobs 内容，返回 `SyncV2LedgerWipeApplyResult`（`{ freedBytes }`）。`apply` / `wipe-apply` 的 planId 不符均 409 `invalid-request` detail=`plan-changed`，读坏/阻塞/不安全目标均 409 `state-unreadable` detail=`cleanup-blocked`，两种都零删除；缺/空 `planId`、未知 action 与非法 body 400 |
| 11 | `GET/POST /api/dsh-config-manager/sync/v2/namespace` | `GET` / `migrate-preview` 否；`migrate-apply` 是（`sync-v2-namespace-migrate`） | `GET` 无请求体；`POST { "action": "migrate-preview", "channel"?: "git"\|"webdav"\|"s3"\|"gist" }`；`POST { "action": "migrate-apply", "planId": string, "channel"?: ... }` | `GET` 返回 `{ views: SyncV2NamespaceView[] }`：只含已配置通道、固定顺序 `git → webdav → s3 → gist`，无已配置通道时 `views: []`；单通道同样 `{views:[view]}`。每个 view：`channel`/`mode: unified\|legacy\|unsupported\|error`/`reason?`/`active`/`target`/`configuredBranch`/`legacy`；单通道探测失败只把该行标为 `mode:'error'`、`reason:'probe-failed'`、`active/target/legacy: null`，不拖垮其他通道、不回显路径/stderr/凭据；已配置但配置读取/校验失败（如 repoUrl 被校验丢弃、S3 多 provider 无活动指针）返回 `mode:'error'`、`reason:'config-invalid'`（该行不得消失、不泄露路径/凭据）；整体配置读取失败仍走 failure 信封；Gist 已配置返回 `mode:'unsupported'`、`reason:'channel-unsupported'`。`migrate-preview` 返回 `SyncV2NamespaceMigrationPreview`（`planId`、`channel`、`from`、`to`、`status: ready\|already-unified\|blocked`、`blockedReason?`、`objects`、`bytes`（计数含 `manifest.json`））；`migrate-apply`：Git 在 workdir 锁内重算比对 `planId` 后合并旧分支到默认分支（非 force、旧分支保留）；WebDAV/S3 用裸 provider 原始键复制（旧 `/v2` → 统一 `objects/`，manifest 最后条件写并读回，旧位置零删除）。返回 `SyncV2NamespaceMigrationResult`（`channel`、`migrated`、`status: migrated\|already-unified`、`objects`、`bytes`、`legacyKept: true`）。`channel` 缺省 = 活动 transport；非法/空串 `channel` 400 `invalid-request`；显式未配置通道（含已配置但配置不可用/被校验丢弃）400 `invalid-request` detail=`channel-unconfigured`；Gist/不支持 400 detail=`channel-unsupported`；`planId` 绑定通道，跨通道 apply 或盘面变化 409 `invalid-request` detail=`plan-changed`；不可迁移 409 `state-unreadable` detail=`migration-blocked`；缺 planId/未知 action 400 `invalid-request`；成功迁移后调用 `invalidateRuntime('namespace-migrated')`。Git 通道用 `git-branch` 位置；WebDAV/S3 用 `webdav-collection` / `s3-prefix`（`label`/`path` 不含凭据） |
| 11b | `GET /api/dsh-config-manager/sync/v2/versions` | 否 | `?limit=1..100&fetch=0\|1&channel=git\|webdav\|s3\|gist`（全部可选） | `{ versions: SyncSnapshotLite[] }`；`channel` 缺省 = 活动 `transport`，显式传入时列出该通道远端版本时间线 |

## 3. 安全与持久化不变量

- **写路径互斥**：`/restore`、`/run`、`/undo`（`action: "apply"`）与 `/conflict`（`resolve` / `resolve-batch`）均经过宿主 `withMutationGate`。
- **按通道显式寻址（issue #223）**：`/diff`、`/run`、`/versions`、`/restore`、`/restore-batch`、`/snapshot-objects` 接受可选 `channel`（`git`/`webdav`/`s3`/`gist`），缺省 = 活动 `transport`；非法值 400 `invalid-request`。显式通道请求在通道上下文内解析配置/凭据/provider 与版本归属；runtime 按 `(channel, 配置/凭据指纹)` 缓存；任务 payload 记 `channel`，runtime 只领取本通道任务（旧无 channel 任务仅活动通道可领取）；自动同步 v2 runner 使用自身通道；全局单轮锁与页面级 `tasks`/`dashboard`/`devices`/`conflict`/`undo`/`ledger` 的活动/全局语义不变。
- **冲突批量裁决**：`resolve-batch` 只接受 `keep-local` / `use-remote`（批量不含 `delete`）；锁内一次远端快照、一次 `conflicts.json` 写回；每项带自己的 `planId` 并在写门内重查，失效项只进 `failed`，不写入。
- **冲突裁决的目标状态语义**：`resolve` 的 `choice` 表示最终状态而不是一次性命令——`keep-local` = 本机记录状态胜出（本机 absent 时删除远端）；`use-remote` = 远端记录状态胜出（远端 absent 时删除本机）；`delete` = 两边都删除。三者都允许单侧 absent；`resolve-batch` 只接受前两项，且这两项现已覆盖单侧删除。UI 只在两侧都有内容时额外显示 `delete`（避免与 absent 一侧的目标重复），按钮文案按最终状态展示为「本机为准 / 远端为准 / 两边都删除」。
- **账本只读面**：`list`（cursor 分页 + 路径/来源/分区/时间筛选）、`detail`、`diff` 均为只读，不占写门；`diff` 只接受该事务记录过的路径，文本在宿主出口与客户端渲染双重脱敏，二进制/缺内容/超限返回机器可读的不可用原因。
- **控制动作不过写门**：`POST /tasks` 的 `cancel` / `pause` / `resume` 只改任务队列账本（runner 写同一份账本也不经门），不写用户配置；而 `/run` 在整个一轮期间持着 GLOBAL 环境锁、门取锁非阻塞 —— 过门的取消会被它要取消的那一轮挡成 423。`cancel` 还会先无阻塞中止在飞轮次。
- **撤销账本硬顺序**：`<syncDir>/v2/ledger/blobs/<hex>` 先写字节 → `<txId>.jsonl` 追加记录 → `<txId>.done` 标记完成；缺 `.done` 整事务不可见（404）。
- **账本与祖先缓存的有界保留**：撤销账本按 `.done` mtime 倒序保留最新前缀，最多 100 条已提交事务与 256 MiB（保留记录 + 去重后存活 blob；最新一条单独超限仍保留并标 `overBudget`）；年龄上限可选、默认关闭。blob 存活 = 保留事务记录出现的 `beforeHash ∪ afterHash`；不可达 blob 与崩溃临时文件过保护窗（默认 10 分钟）后回收。回收只在 v2 同步轮首/轮末（持 GLOBAL）或 `/ledger` 的 `apply`（写门内）执行；缺 `.done` 的 `.jsonl`、缺 `.jsonl` 的 `.done` 与空事务都是无主垃圾；任一已提交事务记录读坏即整轮零删除并报告。base-blobs 的存活根是当前所有 `v2/baseline/*.json` 的 `objects[*].hash`，任一 baseline 读不出即跳过 base-blob 清理。`v2/ledger/retention.json` 记录固定大小的淘汰水位；发生过淘汰后，不在保留证据中的版本恢复返回 `version-not-retained`（不在保留范围内，可能从未存在或已超出保留期）。
- **账本整块删除（manual wipe）**：`POST /ledger { action:'wipe-preview' }` 只读零写入，`totalBytes` 为 `<syncDir>/v2/ledger` 与 `<syncDir>/v2/base-blobs` 两白名单目录内全部待删文件字节（含未识别临时文件/目录）；`wipe-apply` 经 `withMutationGate('sync-v2-ledger-wipe')`，门内重新扫描并比对独立 planId（`sha256:` 摘要绑定用途标签 `dcm-sync-space-wipe-v1`、两个白名单根与排序后的待删条目 `{root,path,kind,size,mtimeMs}`，与 `sync-v2-ledger-cleanup` 的 planId 互不通用）。仅删除两个白名单根的内容并保留空根目录，绝不触碰 `v2/baseline`、`tasks.json`、`conflicts.json`、`restore-tx`、`diff-overview-cache.json` 等其它 v2/sync 状态；目标根、其内任一条目为符号链接，或目标为非目录/条目非普通文件/不可读 ⇒ `cleanup-blocked` 且零删除（先全量 `lstat` 校验，删除前逐项 `lstat` 复核，不跟随符号链接）。成功返回 `freedBytes`；目录为空或不存在时幂等返回 `{ freedBytes: 0 }`；校验通过后的 OS 级删除失败如实失败（可能部分已删，重跑 preview → apply 可清尾）。wipe 后 `GET /ledger` 统计归零；`VersionCatalog` 按无账本/无 blobs 语义返回 `absent`，撤销列表为空、旧事务不可撤销，旧版本恢复结构化拒绝（`version-record-invalid`；若存在淘汰水位则为 `version-not-retained`），不伪造可恢复。
- **命名空间迁移（Git 阶段 1）**：`migrate-apply` 经 `withMutationGate('sync-v2-namespace-migrate')` 且持 `<syncDir>/v2/work` 工作副本锁；planId 为 `sha256:` 摘要，绑定 schema `dcm-sync-namespace-migration-v1`、通道、from/to 位置、默认/旧分支 tip 与旧 `<objectsRoot>/manifest.json` blob oid。旧分支从不自动删除，迁移不改 `sync-config.json`；默认分支已有不同 v2 清单、无旧数据、显式 `git.branch`、目标含其它顶层数据或合并冲突均如实 blocked 且不写远端。成功后调用 `SyncV2RunHost.invalidateRuntime('namespace-migrated')` 使缓存 runtime 重建。迁移语义详见 `docs/architecture/sync.md` §16。
- **命名空间迁移（WebDAV/S3 阶段 2）**：`migrate-apply` 经 `withMutationGate('sync-v2-namespace-migrate')`；planId 为 `sha256:` 摘要，绑定 schema `dcm-sync-namespace-cloud-v1`、channel、from/to、旧 manifest 哈希、排序后的旧/目标 `{key,size}` 列表。预览只读列出两边键；apply 门内重算比对，非 manifest 键先复制（目标已有相同字节跳过，不同字节或额外键 `migration-blocked`/`target-has-other-data` 不覆盖），`manifest.json` 最后以 `ifNoneMatch:'*'` 写入并读回校验，写前重读旧 manifest 比对哈希（变化即 `plan-changed`）；旧 `/v2` 零删除。成功后调用 `invalidateRuntime('namespace-migrated')`。WebDAV 统一 base 首次写入在配置根下逐级创建 `dsh-config-manager/objects` 集合（409 以 PROPFIND 确证）；探测/迁移前对候选 provider 调用 `connect()` 以携带 WebDAV Basic 认证。`objects`/`bytes` 计数含 `manifest.json` 本身。
- **对象级冲突持久化**：`<syncDir>/v2/conflicts.json` 记录未裁决冲突的三侧摘要，对象收敛成功后自动清除。
- **差异概览缓存**：`<syncDir>/v2/diff-overview-cache.json` 只存 `{path, class}` 投影与通道配置/分区选择（含显式 `channel`）的指纹；读不出 / 形状不符 / 指纹不符一律当未命中回退 fresh 计算。缓存命中只服务「先画出来」，不是可执行事实源。
- **历史版本与安全副本**：带 `snapshotId` 的恢复以所选版本清单为唯一归属证据；`v2git:` 按该提交读字节，`v2hist:` 从历史归档包装的 `objects[path].archiveKey` 经同一加密/分块栈读取（旧格式裸清单仍可列出但无归档对象索引）。安全副本统一存于 `<syncDir>/v2/restore-tx/<token>/{meta.json,before.bin}`，保留上限 50 份 / 14 天（在恢复写路径收尾清理，无定时任务）。
- **可执行契约副本**：见 `tests/conformance/sync-v2-api.test.ts`。

## 4. 对象引用的双域哈希与统一包装栈（BUG-14）

### 4.1 引用上的三个域字段

远端对象引用在 `RemoteObjectRef` 之上多了三个可选字段（`src/sync/v2/security/integrity.ts` 的 `DomainHashRef`，`:60`）：

| 字段 | 取值 | 语义 | 可否当对象身份 |
| --- | --- | --- | --- |
| `hashDomain` | `'plaintext' \| 'ciphertext' \| 'chunked'` | 声明 `hash` 落在**哪个域**：明文域、密文域，或分块指针字节（物理域的一种） | 否。它是标签，不是身份 |
| `logicalHash` | `ContentHash` | **明文域**摘要，恒等于 `read()` 回来字节的摘要 | **是对象身份**（与 `hashDomain: 'plaintext'` 时的 `hash` 同值） |
| `physicalHash` | `ContentHash` | **物理域**摘要（密文或分块指针 JSON） | 否。只用于 R-02 观测与排障 |

判定口径（`integrity.ts` 的 `compareDomainHash` `:86`、`assertSameHashDomain` `:95`）：

- `hash` **只有**在 `hashDomain === 'plaintext'` 时才是对象身份；`hashDomain` 缺失按明文域处理（历史引用形状；判据在 `executor.ts:335`，写回统一在 `asStackWritten`：`provider-stack.ts:113`）。
- 比较先看域再看值：跨域即使两个摘要字符串碰巧相等，也返回 `{ "verdict": "mismatch", "reason": "hash-domain-mismatch" }`，不判 `ok`。「碰巧相等」不可依赖。
- 调用方拿错域是**实现错误**：`assertSameHashDomain` 直接抛 `SyncTransportError`（`kind: "protocol"`、`retryable: false`、`code: "hash-domain-mismatch"`），而不是静默比较。

### 4.2 `listDetailed` 为什么可以只给物理摘要

分块层把所有列举结果降级成物理域引用 `physicalRef(ref, 'chunked')`（`src/sync/v2/providers/chunked-provider.ts:314` 与 `:320`），只保留 `key` / `version` / `physicalHash`。

理由：列举阶段**不读对象字节**。加密或分块对象读一次要解密或逐块拼接，列举只回答「远端那坨字节变了没有」，不该有读放大。

所以消费方要**对象身份**必须走包装栈给的入口（`src/sync/v2/security/provider-stack.ts:221`）：

- `stack.logicalHashOf(ref)` —— 真读一次并算明文域摘要；
- `stack.readLogical(ref)` —— 一次拿全 `{ bytes, hash }`，供 remote reader / observer 用。

拿 `physicalHash` 去和本地明文摘要比，就是 BUG-14 的原始症状：加密通道上每次都判「永远冲突」。

### 4.3 包装栈的唯一装配点与层序

`composeProviderStack(inner, { objectsPrefix?, encryption?, chunking? })`（`src/sync/v2/security/provider-stack.ts:131`）是**唯一**决定层序与块命名空间的地方。生产侧三个调用点：`host-diff.ts:332`、`host-diff.ts:394`、`runtime.ts:271`（`composeProviderStack` 调用点）。别处不要再直接 `wrapEncryptedProvider` / `wrapChunkedProvider`。

**层序：先分块，后逐块加密。** 代码顺序是先用 `encryption` 包 `inner`、再用 `chunking` 包外层（`provider-stack.ts:145`），因此一次写是「切块 → 每块过加密层 → 各块落远端」，读则反向。

| 项 | 值 | 出处 |
| --- | --- | --- |
| 块命名空间根 | `chunks/`（`SYNC_V2_CHUNKS_PREFIX`） | `providers/chunked-provider.ts:43` |
| 本域实际写入前缀 | `chunks/<domainSegment(keyDomainId)>/` | `providers/chunked-provider.ts:301` |
| 密钥域 id 缺省派生 | `<provider.id>#<sha256("dcm-sync-v2-chunk-domain-v1:" + id + "\0" + objectsPrefix) 前 8 字节 hex>` | `security/provider-stack.ts:96` |
| 块名 | 前缀 + `newChunkName()`（不含对象路径与任何摘要） | `providers/chunked-provider.ts:65`、`:424` |

两条可依赖的性质：

- **块名不含明文信息**：块名与对象路径、明文摘要都无关；同一通道不同 `objectsPrefix`、或不同通道，派生出不同密钥域（`security/provider-stack.test.ts:95` 钉住），跨档案不会互相覆盖同一批块。
- **写回值统一为明文域**：`asStackWritten`（`provider-stack.ts:109`）把包装层给回的引用改写成「`hash` = 明文摘要、物理摘要留 `physicalHash`」，所以上层（`executor` / `writeGuarded`）看见的 `hash` 恒为对象身份。

## 5. `SyncRunResult.landedObjects` 是必填（BUG-02）

`SyncRunResult` 的 `landedObjects` 是**必填**字段（`src/sync/v2/coordinator/sync-group.ts:102` 起）：本轮执行器如实报上来的**逐对象**落地记录合集。

- **分区级 `landed` 只说明「没抛错」，不说明对象层面发生了什么**；推进基线**只认** `landedObjects`。
- 执行器不上报 = 协议错误，调用方按 `landed-objects-missing` 抛。**绝不把「没上报」当成「本轮零落地」** —— 那会推进出一条没有依据的基线（BUG-02 的原始症状）。
- 记录形状（`src/sync/v2/coordinator/types.ts:77` 的 `LandedObjectRecord`）：`path` / `action` / `localHash` / `remoteHash`，外加落地后的清单形状面 `size?` / `kind?` / `mode?` / `mtimeMs?`。双侧收敛（`localHash === remoteHash` 且非 null）时 `size` / `kind` 必填，缺失即 fail-closed。
- `action` 取值（`types.ts:55` 起）：`pushed` / `pulled` / `merged` / `in-sync` / `skipped` / `removed-local` / `removed-remote`。只有「真的处理过」的对象才出现；失败对象不得记成落地。
- 与执行终态解耦：`execute()` 失败用返回值表达（`status: 'failed'` + `error` + `landedObjects`），**不抛错** —— 抛错会让同分区前面已落地的对象整批失去基线推进资格（`54c54e54` / DD-03）。

## 6. 清单条件写的期望值来自「执行前观测」（BUG-07）

远端清单（`manifest.json`）的写入是**一次 CAS**，期望值取**执行前那次观测**捕获的 `manifestHash`，不是「执行完再读一次远端算出来的 hash」。

- 顺序：`执行器逐对象写入` → `buildRemoteManifest` → `writeGuarded(manifestKey, …, { kind: 'hash', hash: <观测时的 manifestHash> })` → 成功才落本机基线。
- 为什么不能执行后重读：读与写之间别人可能推进了远端，重读会把「别人的提交」当成自己的期望值，于是**覆盖掉别人的提交**而 CAS 判成功（TOCTOU）。
- 冲突（412）时按 `sync-channel-v1.md` §2.2 的提交序重试：重观测取新 `manifestHash` 与新清单，用**同一批 `landedObjects` + 同一份 baseline** 重算，最多 3 次；第 3 次仍冲突就原样抛 `conflict`，**不降级成无条件写**。
- 可观测：`RunPendingReport.manifestCasAttempts`，仅 >1 时出现。

## 7. 加密态透传：`SyncRunInput.encrypted` 与 `manifest.sections[id].encrypted`（BUG-12）

- `SyncRunInput.encrypted` 由运行时按「该通道的加密密码槽位是否有值」填，**不得缺省成 `false`**（赋值点：`runtime.ts:295`）。
- 它一路透传到分区扫描（`src/sync/v2/engine/section-scan.ts`），决定 `manifest.sections[id].encrypted`。这个字段是**读侧判据**，不是装饰：撤销账本 `activeLocalChange` 的 `event.encrypted` 就取自它（`activeLocalChange` 的加密分支：`runtime.ts:522`）；说成 `false` 会让加密通道的撤销按明文分区记账。
- 对照：同一分区在明文通道上必须 `encrypted: false`，且远端字节逐字节等于明文；加密通道上远端**任何**对象（含清单）都不得出现明文。这两条已作为正面证据钉在 `tests/sync-v2-redteam-fixes.test.ts`（P0-04 含无密码对照组）。

## 8. 2026-12 Sync V2 修复后的行为边界

- **路由参数上界**：`GET /versions` 的 `limit` 须为 1–100 整数（非法 400），`fetch` 仅 `0|1`；`POST /run` 的 `maxTasks` 须为 1–64 整数，`sections` 须为非空数组且每项合法、去重、允许同步（重复、空、未知或不允许分区 400，不猜「全部」）；`channel` 只接受 `git`/`webdav`/`s3`/`gist`（非法值 400 `invalid-request`）。v1 → v2 自动迁移端点 `/sync/v2/migration` 已移除；`/sync/v2/namespace` 的旧位置迁移与 baseline reset 保留。
- **撤销 apply 失败原因**：`failed[].reason` 与路由错误 `detail` 统一过严格失败摘要门；含绝对路径、盘符、控制字符、引号、`..`、`=`、URL 样式等不安全文本一律回落 `error`，合法机器码与 `sqlite: disk I/O error`、`EACCES` 等保持原样。
- **diff 一次性观测句柄**：`/diff`、`/conflict` 等观测返回的 `ObservationHandle` 仅可 preview 一次；句柄表有界（64 条、TTL 60s），并发同 `groupId` 不串台；伪造、过期、已用或 `groupId` 不匹配的句柄分别报 `observation-invalid`/`observation-expired`（引擎级机器码，经错误 `detail` 暴露）。`POST /diff` 成功 fresh 仍写文档化的 `v2/diff-overview-cache.json`，其余只读路径（GET 与失败/非法请求）零写盘。
- **加密通道完整性门**：加密通道在每次远端清单 CAS 尝试前（`next` 清单构建后、条件写之前）校验新清单引用、提交前可读的远端对象（跨分区沿用对象与 CAS 重试后的新鲜观测对象均纳入）；`mismatch`/`missing`/`unsupported` 分别以 `integrity-mismatch`/`integrity-missing`/`integrity-unverified` 拒绝提交（任务错误 `kind='integrity'`、不可重试，错误文本仅 `integrity gate refused (R-02 <code>)`，不含路径/摘要/凭据），失败时零清单写入、基线不推进、deferred 任务按错误结算；明文通道不触发。Git batch 新写/改写对象由写后复核覆盖，CAS 重试时竞争提交引入的新对象等边界见 `docs/known-issues/known-limits.md` §36。
- **队列锁显式恢复**：`SyncV2QueueLock.reclaimProvableStaleLock()` 只接受可证明失效（死进程/OS 身份不符）的残留锁；活跃 owner、`UNKNOWN_STATE`/损坏、仅时间过期启发式的锁均保留，常规 `acquire/guard/runExclusive` 绝不自动删锁。
- **自动同步唯一入口**：生产只走宿主 `AutoSyncScheduler`（`makeHostV2AutosyncRunner`）；未接线的 `createAutosyncController` 已删除。

## 12. baseline 归属与重置（2026-12-23 增量）

- baseline schema 升为 `dcm-sync-baseline-v2`，写入稳定 `origin = channel + 解析后远端位置指纹`（Git 规范化 repoUrl + 生效分支 + objectsRoot；WebDAV 解析后的 baseUrl；S3 endpoint/bucket/prefix；只存哈希，不含凭据），文件为 `<groupId>.<originHash>.json`；不同 origin 互不覆盖，切回原 origin 仍可读；GC 保留所有 origin 与 `archive/` 引用的 base-blobs。
- 旧 v1 baseline（无 origin）视为 **unowned**：不作为当前 origin 的基线，不自动删除/绑定。unowned + 远端无 v2 清单 → `POST /sync/v2/diff` 返回 409 failure `{available:false, reason:'baseline-unowned', detail:'origin-unknown'}`；unowned + 远端有 v2 清单 → 不阻塞、按无 baseline 两方差异继续；同 origin 新 baseline 下远端清单 missing 且 baseline 非空 → 仍 R-01 `state-unreadable` detail `remote-vanished`。
- `GET /sync/v2/namespace` 每个 view 新增 `initialized: boolean`（当前远端位置存在 v2 清单；unsupported/error 为 false）与 `baseline: 'matched'|'none'|'unowned'`（当前 origin 精确匹配；origin 文件存在→matched；否则旧 v1 文件存在→unowned；否则 none）。
- `POST /sync/v2/namespace` 新增 `{action:'baseline-reset-preview', channel?}`（成功载荷 `{channel, status:'ready'|'blocked', blockedReason?, planId?}`；blockedReason：`no-legacy-baseline` / `remote-has-v2` / `baseline-corrupt`；仅存在旧 unowned baseline 且远端无 v2 清单时 ready）与 `{action:'baseline-reset-apply', planId, channel?}`（写门 `sync-v2-baseline-reset`；门内重算 planId，绑定 channel + 当前 origin + 旧 baseline 文件哈希 + 远端无 v2 清单，不符/盘面变化 409 `invalid-request` detail `plan-changed`；成功把旧文件改名归档到 `v2/baseline/archive/`（不删除）、远端零写入，返回 `{channel,status:'reset',reset:true}` 并 `invalidateRuntime('baseline-reset')`）。
