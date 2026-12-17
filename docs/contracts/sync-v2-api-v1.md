# Sync 2.0 数据面与执行 API 契约（sync-v2-api-v1）

- 适用插件版本：`dsh-config-manager@0.16.0`（与 `package.json` 的 `version` 一致）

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

## 2. 九条端点契约

| # | 方法与路径 | 写门 | 请求体 / 查询 | 响应 `data` |
| --- | --- | --- | --- | --- |
| 1 | `GET /api/dsh-config-manager/sync/v2/tasks` | 否 | `?state=queued\|running\|succeeded\|failed\|dead\|cancelled` | `SyncV2TaskRow[]` |
| 1b | `POST /api/dsh-config-manager/sync/v2/tasks` | 否（控制动作） | `{ "action": "cancel"\|"pause"\|"resume", "id": string }` | `{ "id": string, "action": string }` |
| 2 | `GET /api/dsh-config-manager/sync/v2/dashboard` | 否 | — | `SyncV2DashboardView`（五计数 + `total`） |
| 3 | `POST /api/dsh-config-manager/sync/v2/diff` | 否 | `{ "groupId"?: string \| null, "preferCache"?: boolean }` | `SyncV2DiffView`（六类差异含 `unknown`）。`preferCache:true` 且存在匹配当前通道配置与分区选择的缓存时立即返回上次成功结果，并带 `cacheAgeMs`（先画出来、**必须**再发一次不带 `preferCache` 的 fresh 请求重验；不得把带 `cacheAgeMs` 的结果当已验证结论）；无缓存或指纹不符时按 fresh 计算 |
| 4 | `GET /api/dsh-config-manager/sync/v2/devices` | 否 | — | `SyncV2DevicesView` |
| 5 | `POST /api/dsh-config-manager/sync/v2/restore` | 是 | `{ "path": ObjectPath, "hash": ContentHash }` | `SyncV2RestoreResult`（含 `safetyCopy`） |
| 6 | `POST /api/dsh-config-manager/sync/v2/conflict` | 否 | `{ "path": ObjectPath }` | `SyncV2ConflictView`（`ancestor`/`local`/`remote` 三侧） |
| 7 | `POST /api/dsh-config-manager/sync/v2/undo` | `list`/`preview` 否 / `apply` 是 | `{ "action"?: "list"\|"preview"\|"apply", "txId"?: string, "planId"?: string, "limit"?: number }` | `list` 返回最近已提交事务摘要 `{ txs }`；`preview` 返回带 `planId` 的 `SyncV2UndoView`（缺 `.done` 报 404）；`apply` 锁内校验 `planId` 后返回 `SyncV2UndoApplyResult`（盘面变更返 409 `plan-changed`） |
| 8 | `POST /api/dsh-config-manager/sync/v2/run` | 是 | `{ "action": "enqueue"\|"run", "sections": SectionId[], "direction"?: "pull"\|"push"\|"bidirectional", "maxTasks"?: number }` | `{ "enqueued": string[], "busy": boolean, "report": SyncV2RunReportView \| null }` |
| 9 | `GET /api/dsh-config-manager/sync/v2/snapshot-objects` | 否 | `?snapshotId=<dirName>` | `SyncV2SnapshotObjects`（含文件类与明文 JSON 分区对象） |

## 3. 安全与持久化不变量

- **写路径互斥**：`/restore`、`/run` 与 `/undo`（`action: "apply"`）均经过宿主 `withMutationGate`。
- **控制动作不过写门**：`POST /tasks` 的 `cancel` / `pause` / `resume` 只改任务队列账本（runner 写同一份账本也不经门），不写用户配置；而 `/run` 在整个一轮期间持着 GLOBAL 环境锁、门取锁非阻塞 —— 过门的取消会被它要取消的那一轮挡成 423。`cancel` 还会先无阻塞中止在飞轮次。
- **撤销账本硬顺序**：`<syncDir>/v2/ledger/blobs/<hex>` 先写字节 → `<txId>.jsonl` 追加记录 → `<txId>.done` 标记完成；缺 `.done` 整事务不可见（404）。
- **对象级冲突持久化**：`<syncDir>/v2/conflicts.json` 记录未裁决冲突的三侧摘要，对象收敛成功后自动清除。
- **差异概览缓存**：`<syncDir>/v2/diff-overview-cache.json` 只存 `{path, class}` 投影与通道配置/分区选择的指纹；读不出 / 形状不符 / 指纹不符一律当未命中回退 fresh 计算。缓存命中只服务「先画出来」，不是可执行事实源。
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

- **路由参数上界**：`GET /versions` 的 `limit` 须为 1–100 整数（非法 400），`fetch` 仅 `0|1`；`POST /run` 的 `maxTasks` 须为 1–64 整数，`sections` 须为非空数组且每项合法、去重、允许同步（重复、空、未知或不允许分区 400，不猜「全部」）；`POST /migration` 的 `planId` 非空且 ≤256 字符，`sections` 重复、未知或不允许分区 400（显式空数组 `[]` 仍按「不迁移任何分区」处理）。
- **撤销 apply 失败原因**：`failed[].reason` 与路由错误 `detail` 统一过严格失败摘要门；含绝对路径、盘符、控制字符、引号、`..`、`=`、URL 样式等不安全文本一律回落 `error`，合法机器码与 `sqlite: disk I/O error`、`EACCES` 等保持原样。
- **diff 一次性观测句柄**：`/diff`、`/conflict` 等观测返回的 `ObservationHandle` 仅可 preview 一次；句柄表有界（64 条、TTL 60s），并发同 `groupId` 不串台；伪造、过期、已用或 `groupId` 不匹配的句柄分别报 `observation-invalid`/`observation-expired`（引擎级机器码，经错误 `detail` 暴露）。`POST /diff` 成功 fresh 仍写文档化的 `v2/diff-overview-cache.json`，其余只读路径（GET 与失败/非法请求）零写盘。
- **加密通道完整性门**：加密通道在每次远端清单 CAS 尝试前（`next` 清单构建后、条件写之前）校验新清单引用、提交前可读的远端对象（跨分区沿用对象与 CAS 重试后的新鲜观测对象均纳入）；`mismatch`/`missing`/`unsupported` 分别以 `integrity-mismatch`/`integrity-missing`/`integrity-unverified` 拒绝提交（任务错误 `kind='integrity'`、不可重试，错误文本仅 `integrity gate refused (R-02 <code>)`，不含路径/摘要/凭据），失败时零清单写入、基线不推进、deferred 任务按错误结算；明文通道不触发。Git batch 新写/改写对象由写后复核覆盖，CAS 重试时竞争提交引入的新对象等边界见 `docs/known-issues/known-limits.md` §36。
- **队列锁显式恢复**：`SyncV2QueueLock.reclaimProvableStaleLock()` 只接受可证明失效（死进程/OS 身份不符）的残留锁；活跃 owner、`UNKNOWN_STATE`/损坏、仅时间过期启发式的锁均保留，常规 `acquire/guard/runExclusive` 绝不自动删锁。
- **自动同步唯一入口**：生产只走宿主 `AutoSyncScheduler`（`makeHostV2AutosyncRunner`）；未接线的 `createAutosyncController` 已删除。
