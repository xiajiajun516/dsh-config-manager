# Sync V2 修复方案第二轮架构审查与最终实施方案

- 审查对象：`.tmp/SYNC-V2-REPAIR-PLAN.md`（第一轮设计稿，下称「原设计」）
- 工作树：`C:\Repository\DSH Config Manager\.agents\worktrees\dsh-7bbb691e-1c4c`（分支 `dsh-7bbb691e-1c4c`，基线 `6006b6b3`）
- 审查日期：2026-12-16
- 审查性质：只读设计审查。未修改生产代码、既有测试、配置、锁文件或 Git 状态；本文件与原始计划均在 `.tmp/`（`.gitignore:51` 忽略）内。
- 审查方式：逐条回源码核对原设计的结论与方案，重点审查四个核心协议、任务生命周期、`RemoteMutationSet`、T1–T11 依赖与并行边界；不重新做 32 项普通 Bug 审计。
- 证据缺口（必须先记录）：工作树内**没有**独立的 32 项审计报告文件，只有原设计 §1 的摘要和 `.tmp/audit-*.test.ts`、`.tmp/recheck-*.test.ts` 复现测试；且 `.tmp/` 被忽略，这些复现文件不能作为发布门禁。本审查对原设计引用的行号做了源码抽查核对；凡无法在源码中定位的断言，下文标为「待验证」。

---

## 1. 二次审查结论

### 1.1 原设计中正确、应当保留的部分

| 原设计结论 | 源码核对结果 | 裁定 |
|---|---|---|
| 保留对象级落地记录、manifest CAS、baseline、provider 栈与加密/分块层，不做重写 | `runtime.ts:408-449,783-804`、`landed-baseline.ts`、`security/provider-stack.ts` 的现有结构成立；问题集中在内部协议而非整体架构 | **保留** |
| `PayloadScan(scope)` 与 `LocalObjectIndex` 必须分离（H1） | `assemble.ts:122-132` 的 `liveCurrentHashes` 直接调 `scanLocal(null)`；而 `scanLocal` 的 scope 来自 `readScanScope`（`scan-scope.ts:69-121`），只导出当前勾选分区 → 未选中对象会被写成「不存在」。H1 成立 | **保留，按 R-5/R-6 细化** |
| 冲突裁决必须是 durable intent，不能「清记录即解决」（S-01/S-24） | `conflict-resolution.ts:104-148`：`keep-local` 只校验旧记录 `localHash !== null` 后清记录；`use-remote` 用旧 hash 作 precondition 调恢复；`delete` 只删本机；`conflict-store.ts` 没有任何 pending 状态 | **保留，按 R-4 细化** |
| Git 远端真值应是固定 commit OID 的 committed tree（S-03/S-08/S-10） | `git-provider.ts:355-400` 用 `readdir` 扫共享工作树；`:420-436` 用 `readFile`；`:530-541` 用本地 `HEAD`/`git log`；`:544-553` 完整性读也走工作树；`:271-324` 的 fetch/merge 用 `tryGit` 吞掉失败；`:609-638` 只改 remote URL 不处理仓库身份 | **保留，按 R-7 细化** |
| 自动同步与手动同步必须共用唯一运行入口与锁归属（S-04/S-05） | `autosync-scheduler.ts:916-919` 在取锁段（`:949-1009`）之前直接 `return runV2AutosyncRound`；`host-run.ts:134-164` 的 `runOnce` 完全不取锁；`assemble.ts:267` 调 `getSyncV2Queue(syncDir)` 不传锁；`index.ts:1350-1364` 创建 run host 与 scheduler 时也没有把 `host.mutationLock` 传进去（锁在 `index.ts:2189` 赋值） | **保留，按 R-1/R-2/R-12 修订** |
| T8/T9 的未接入 provider 改动保持隔离，不得先接入宿主 | `github-rest-provider.ts` / `rest-provider.ts` 没有进入生产 runtime 的 observer 选择（`runtime.ts:155-173` 只覆盖 git/webdav/s3/gist） | **保留** |
| 视图/端口保持向后兼容，只加可选字段 | `view-types.ts`、`sync-v2-api-v1.md` 的约束成立 | **保留** |

### 1.2 原设计必须修改的架构问题

| 编号 | 严重度 | 原设计问题（含源码证据） | 修订结论 |
|---|---|---|---|
| R-1 | 阻断 | §4.4 写「每个 syncDir/profile 只有一个运行协调器实例，统一持有 GLOBAL mutation lock」，但 GLOBAL 锁是**宿主级单一实例**（`index.ts:2185-2189`），同时被备份、导入导出、恢复台、配置损坏修复等所有 destructive mutation 使用（`index.ts:1125-1157` 的 `withMutationGate`）。协调器若自己创建/持有另一把锁，等于两把互不互斥的「全局锁」；若把 GLOBAL 锁理解成 Sync V2 私有，会直接破坏跨 kind 互斥。另外锁层级写成一个链 `GLOBAL → workdir → state guards` 与源码不符：workdir 锁（`src/utils/workdir-lock.ts`，锁文件在 `os.tmpdir()`）由 git provider 内部获取，也被 v1/市场/只读路由单独使用；state guard（`state-lock.ts`）只在 GLOBAL 同一调用链内才该复用，却用 `port.isHolding` 判断。 | 协调器通过构造参数注入并**获取**宿主已有 `MutationLockPort`，绝不创建第二把 GLOBAL。锁层级改为：`GLOBAL` 为根；`GLOBAL → workdir lock` 与 `GLOBAL → state guards` 是两条并列下挂分支；`queue lock` 作为控制面例外单独存在（见 R-2）。重入必须按**异步调用链**（AsyncLocalStorage）判定，不能用 `port.isHolding`（见 R-3）。 |
| R-2 | 阻断 | 原设计把「所有写者必须遵守同一锁协议」推到队列控制动作上，但 `routes/sync-v2.ts:532-592` 的 cancel/pause/resume 明确**不走写门**，注释 P1-11 说明原因：`/run` 整轮持有 GLOBAL，写门取锁非阻塞返回 423，取消会永远写不进队列。若按原设计让队列写全部走 GLOBAL，跨进程/同进程取消在轮次运行期间都不可达；若保持现在不取锁，则队列写违反锁协议。同时 `route cancel` 在 `:580` 无条件 `host.abort()`，不看 taskId 是否存在/是否 running（S-13）。 | 队列拆分出**独立的跨进程 queue lock**：运行器的结构性状态转移走 `GLOBAL → queue lock`；控制动作（cancel/pause/resume）只取 `queue lock`，可在轮次持 GLOBAL 时完成。跨进程取消正在运行的任务只能写 `cancelRequestedAt` 持久标记，由持锁的 owner 在对象边界/提交前消费；不能由别的进程直接把任务改成终态。取消不存在任务返回 404 且不触发任何 abort。 |
| R-3 | 阻断 | `state-lock.ts:22-38` 用 `port.isHolding === true` 判定可重入。`isHolding` 是**进程级**属性，不是调用链级：A 请求的同步轮持有 GLOBAL 时，同进程 B 请求（另一个 async 链）写冲突库/队列也会看到 `isHolding=true` 而直接放行，绕过锁；`conflict-store` 等单例也可能分属不同实例，并发写会丢更新。原设计「state guard 使用可重入检测」没有定义按调用链判定，照现有写法实现无法保证「所有写者遵守同一锁协议」。 | 引入 `SyncV2LockScope`（`AsyncLocalStorage` 保存本调用链持有的 `MutationLockContext` 与端口身份）。`runExclusive(op, fn)` 仅在同一调用链已持有同一端口时复用，否则 `withMutationLock` 真取锁；state guard 委托给它，删除 `port.isHolding` 判定。提交以 ALS 贯穿路由 handler → coordinator → runtime → store。 |
| R-4 | 阻断 | 原设计 §4.1 把裁决写成「成功即清 open 冲突；失败保留 pending」的即时动作集合，未定义：（a）resolve 本身是否写远端对象/清单；（b）部分成功/崩溃后的持久进度；（c）崩溃后远端已写成功但状态未落盘如何识别；（d）keep-local 写远端对象后没有同步提交 manifest，远端对象与清单不一致谁收口；（e）两台设备并发提交不同裁决如何仲裁；（f）旧 pending 遇到新三方状态如何让位。`host-restore.ts:4-13` 与 `assemble.ts` 的 `makeHostRestoreVersion` 注入的是**直通** `withMutationGate: async (_op, run) => run()`，意味着引擎层 `sources.ts:692` 的「同一写门区间」实际依赖所有调用方在路由外先取锁，不是引擎自身保证。 | 裁决 = 在 GLOBAL 锁内校验 planId 并持久化意图（`resolved-pending` + 记录的 `(ancestor,local,remote,reason)` 三元组 + choice + conflictId），**resolve 阶段不改用户文件、不写远端**；由下一轮执行器把 pending 意图当作 planning override 消费，所有文件/远端/manifest/tombstone 变更仍走 landed record + manifest CAS + RemoteMutationSet 唯一通道。重试不重放动作，而是**按目标状态 re-observe 后 reconcile**：目标状态已达成则直接收敛清记录；任一受保护侧相对记录三元组发生变化则 `superseded` 并重开冲突，绝不把旧裁决套到新内容上。跨设备不承诺按 conflictId 全局去重，只靠 provider 写前条件 + 清单 CAS + Git 非快进拒绝 + 下一轮重观测实现「至多一个裁决对同一观测三元组生效」。 |
| R-5 | 高 | §4.2 只说 VersionCatalog 可「按 (path, hash) 懒构建，来源包括 snapshots、对象历史、已落地 ledger 记录」，没有定义：持久化格式（新建独立索引文件？）、增量更新时机、证据来源优先级、损坏/不可读来源返回什么、`resolveVersion` 现有「any ledger blob」回退（`assemble.ts:153-177`）如何移除、`readHostRemoteV2ObjectBytes` 是否计入证据、旧数据的 `undetermined` 语义。现有快照 `local-readers.ts:296-355` 已经做了 path+hash 匹配（S-02 的洞来自 `assemble.ts:154-155` 的裸 `ledger.readBlob(hash)` 与 `host-restore.ts:147-160` 的无路径字节解析，以及 `host-restore.ts` 本身没有版本归属校验）。 | 不新建第二份持久化索引（避免双真相与迁移风险）；`VersionCatalog` 是只读视图，聚合四类**可证明 path↔hash 关系**的证据：已提交快照 manifest（README 已有 `readSnapshotFacts`）、带 `.done` 的 ledger tx 记录（`ledger.ts:86-128` 本身带 path+beforeHash/afterHash）、本机/远端 baseline manifest 的 objects、Git 固定 commit 树（`git ls-tree`/timeline 给出的 path 与 blob hash）。任一证据源读取失败 → `undetermined`（不是 absent）。新增写入（落地/恢复）时同步登记需要另立任务，不在本轮引入。 |
| R-6 | 高 | §4.2 要求 LocalObjectIndex「按目标路径所属分区解析」，但没有定义 path→section 的解析规则、Windows/Linux 规范化、大小写、符号链接、保留路径、JSON 虚拟分区对象的读取方式，也没说明 TOCTOU 的可保证边界。源码里 `sources.ts` / `host-restore.ts` / `executor.ts` 各自维护路径形状检查（`host-restore.ts:103-113`、`executor.ts:1094-1108`），`sources.ts:685-720` 只用 `readCurrentHashes` 的当前 hash 作条件，`host-restore.ts:233-319` 自身不核对 `(path, hash)` 归属。 | 定义 `ObjectPathResolver`（ObjectPath → `{sectionId, relativePath, storage:'file'\|'json-section'}`，未知/保留/非规范 →`invalid-path`）和四态以上`LocalObjectObservation`判别联合（`found / not-found / inaccessible / invalid-path / scan-failed`）。所有 preconditions 走`LocalObjectIndex.query(path)`；写入前在同一 GLOBAL 锁内最后复核，写入后校验 hash，失败回滚 pre-bytes。明确保证范围：**只在所有插件写者都持 GLOBAL 锁时无 TOCTOU**；对不配合的外部编辑器只提供「复核+校验+回滚」的 best-effort，并把该边界写入契约，不宣称文件系统 CAS。 |
| R-7 | 高 | §4.3 说「每轮先 pin 住远端 commit OID」，但 `SyncProvider` 冻结接口（`contracts.ts:156` 起）的 `listDetailed/read/getVersion/checkIntegrity` 没有任何 pin/session 参数（`git-provider.ts:355,421,530,544`），调用方也没有地方传；原设计未定义 pin 如何建立、如何贯穿一轮、如何失效。工作副本崩溃恢复只写了「检查/恢复或报 corrupt」，没有定义身份判据与清理范围。另外 `connect()` 的 `tryGit(['fetch'...])` 返回 `undefined` 时直接跳过，无法区分空仓库与认证/网络失败（`git-provider.ts:313-319`）；`ensureRepository` 只 `remote set-url`（`:609-638`），切换 repoUrl 会复用旧历史。 | 新增 `ProviderReadPin`（git：`{kind:'git-commit', oid}`）与 `openRemotePin()`；git provider 所有读面（list/read/getVersion/checkIntegrity）只认 pin 指向的 tree（`ls-tree -r -z` / `cat-file`），默认 pin 在 `connect()` 成功 fetch 后建立，`write/flushBatch/remove` 不移动该 pin。轮次级「一轮一个 handle」由协调器在 T5 接线（同一 provider 每轮只开一次 pin），diff 请求由 T7 用 `ObservationHandle` 绑定。工作副本身份文件记录 `{repoUrl 规范化值, branch, objectsRoot, v2Workdir 标记}`；不匹配时隔离重建专属 `<syncDir>/v2/work`；connect 中 fetch/merge 失败按错误类别抛出，只有 `ls-remote` 证明远端为空才初始化。 |
| R-8 | 高 | §4.4 只说「`wroteRemote` 由实际远端变更决定；无变化不写 manifest、不 flushBatch」，未区分**本地基线推进**与**远端变更集**，也未定义无变化轮是否重写本机 baseline。源码 `landed-baseline.ts:103-167` 的 `advanceLocalBaseline` 每次调用都 `generation+1`，`runtime.ts:802-804` 对所有 `pendingByGroup` 无条件 `store.write`；`buildRemoteManifest` 也是无条件 `observed.generation+1`。原设计没有定义 metadata-only 需要提交清单的情形（如墓碑推进/首次 bootstrap），也没定义部分成功后「清单提交失败的暂存对象」「多组提交中途失败」的基线语义，以及一轮内多个任务各自 `observe()` 会看到不同远端状态（`runtime.ts:466-476` 每任务 observe）。 | 引入 `deriveRemoteMutationSet(landed, observedManifest, baseline)` 纯函数：逐条 `LandedObjectRecord` 归类（见 §2.7 表），产生 `{objectMutations, tombstonesChanged, metadataReasons, manifestRequired, generationAdvance}`；`manifestRequired=false` 时跳过 commit/flush/store.write/archive，任务仍按成功结算，generation 不动。本地 baseline 只在「本轮确实有收敛记录或分区摘要变化」时写。一轮（同一 group）只建一个固定 `ObservationHandle`，后续任务复用该 handle 的 manifest/CAS 期望值；本轮自己写入的远端对象通过 landed 记录累加，不重新 observe。 |
| R-9 | 高 | 原设计 §4.4 对任务生命周期只给原则（幂等键含意图、不原地改 running、settle 可重入、取消窗口），没有可实现的转换表：`enqueue` 的现有合并分支（`task-queue.ts:509-556`）会匹配 `queued` 或 `running` 并覆盖 `payload`、保留旧 `state/attempts/pausedAt/nextAttemptAt`；`complete/fail` 非 running 直接抛 `task-state`（`:587-630`）；`cancel` 对任意非终态直接改 `cancelled`（`:663-673`）；`recover` 无条件把全部 running 改回 queued（`:699-714`）；runtime 收尾 catch 里对每个 deferred 任务逐个 `queue.fail`（`:833-837`）无隔离，任一抛出会中断循环并覆盖原始错误（S-16）。"commit 前/中/后取消" 没有定义 commit point；但同步是先写本地/远端对象、轮末才 CAS 清单（`runtime.ts:783-804`），Git 的远端原子点是 `flushBatch` 的 push（`git-provider.ts:192-211`），S3/WebDAV 是首次 manifest CAS 成功，二者不同。 | 给出完整状态机与 commit boundary：`enterCommit()` 为同步置位；之前取消可停止领新对象并中止本轮且不提交清单；之后取消记 too-late，提交块必须跑完，已提交任务成功、剩余 queued 任务不动，不允许残留 `running` 或被报告成未执行。队列新增意图键（含 trigger class + direction）、`requestCancel(taskId)`、幂等 `settle(taskId, outcome)`；延迟结算逐任务容错，原始错误始终为主错误。详见 §2.6。 |
| R-10 | 高 | 原设计 §5 的 T3 依赖 T2、T4 依赖 T3；而 T3 与 T4 都改 `runtime.ts` / `routes/sync-v2.ts`，原设计只能写「建议 T3 合并后再做 T4」。这没有真正解开依赖循环，也无法给多 Agent 分配互斥文件；同时 T4 把「最小锁协议」和「完整协调器/自动轮/取消/恢复」捆在一起，导致 T3 等待一个包含大量无关改动的大任务。 | 增加 **T0 接口冻结**（仅新增类型模块，串行先行）；**T4 拆为 T4A（最小锁协议与队列所有权）与 T4B（完整 RunCoordinator/取消/恢复/统一调度）**。T3 与 T4A 文件集互斥，可在 T2 合并后并行；T4B 依赖 T3+T4A。T1/T2/T8/T9 可在 T0 后并行。完整矩阵见 §5。 |
| R-11 | 中 | 验收标准多处写「旧 `.tmp/audit-*.test.ts` 转绿」。这些文件被 `.gitignore:51` 忽略、不在版本库，既不能作为 CI 门禁，也允许后续被随手改写；独立审计报告缺失使 S-ID 追溯断链。 | 每个任务必须把对应复现**转成受版本管理的测试**（`src/**/*.test.ts` 或 `tests/**`），保留原 S-ID/H-ID 注释；`.tmp` 文件只作一次性参考。任务交付报告必须写 `问题 ID ↔ 测试名 ↔ 断言最终事实`。 |
| R-12 | 中 | §4.4 沿用 `queue-registry.ts:12-14` 的旧前提「boot 期 host.mutationLock 还没创建」。实际生产装配顺序是：`host.mutationLock` 在 `index.ts:2189` 赋值，`makeRoutes` 在 `:2392` 才调用并构造 `makeRouteEnv`（`:1674`）与 `makeSyncV2Engine`（`:1630` 的函数体）。也就是说挂载路由时锁已经就绪；真正缺失的是 `assemble.ts` / `createSyncV2RunHost` 没有接收并下传锁端口。把「惰性 getter 补锁」当成必然架构会增加不必要的复杂度与未加锁窗口。 | 生产路径直接在构造时注入 `mutationLock` 与 `SyncV2LockScope`；`queue-registry` 保留 `attach*Lock` 仅为测试后置注入的兼容路径，生产不再依赖后补。`makeHostRestoreVersion` 的直通 `withMutationGate` 改为接收真实 `SyncV2LockScope`（同一调用链已持锁则复用，否则真取锁），消除「依赖路由恰好先取锁」的隐式假设。 |

### 1.3 原设计其他质量检查（§9 逐条）

| 检查项 | 结论 |
|---|---|
| 逻辑矛盾 | 有：锁所有权（R-1）、取消不取写门 vs 所有写者持锁（R-2）、`isHolding` 可重入（R-3）、裁决即时写远端对象但缺 manifest（R4） |
| 依赖循环 | 有：T3↔T4 共享文件伪循环；用 T0 + T4A/T4B 拆分解除（R-10） |
| 职责重复 | 有：§4.4 让协调器「持有」锁并与宿主写门重复；`makeLazySyncV2Groups` 是第二条 runtime 缓存（原设计已识别，T6 删除/统一）；`DefaultResolveVersion` 与 VersionCatalog 双溯源（T2 收口） |
| 锁协议遗漏 | 有：队列控制面、workdir 读路径、恢复动作的 GLOBAL 判据、锁忙语义与历史/重试 |
| 事务无法恢复 | 有：冲突部分成功、Git batch 崩溃残留、manifest CAS 失败后的暂存对象/基线、queue snapshot+journal |
| 错误分类丢失 | 有：S-11、connect 吞错、`classifyError` 把 workdir-busy 归永久错误（`git-provider.ts:238-268` 已有注释，T1/T5 需保持其 retryable 分类） |
| API 向后兼容 | 可兼容：冲突 resolve 仍返回既有字段，新增 `state/pending` 可选字段；`/versions`、`/restore` body 不变；端口新增方法必须有默认/可选降级 |
| 历史迁移风险 | VersionCatalog 证据不足必须 `undetermined`/拒绝恢复；旧 conflict-store v1 记录按 `open` 读入、先备份再原子升级；Git 旧 v2 workdir 是专属目录可安全重建；unlanded 损坏保留不覆盖 |
| 性能 | 可接受前提：catalog 证据按需查询 + 轮内缓存；diff handle 有界 TTL/LRU；不新增全量重扫；无变化轮零写盘；Git 读用 `cat-file --batch`/树一次性列表 |
| 过度设计 | 原设计的协调器/版本目录/状态机本身必要，但应避免新建独立持久化版本索引、避免「锁 getter 补丁」、避免重写 executor 全部逻辑；T0 只冻结类型不加行为 |
| 测试无法验证的验收 | 原「转绿」依赖 `.tmp`；改为受管测试 + 最终磁盘/远端/队列/冲突库断言（§6） |
| 未接入 provider | 保持不接入；T8/T9 只在 provider 内部与单测生效 |

### 1.4 是否可进入实施

**结论：修订后的设计可以进入分阶段实施；原设计不能按原样直接分配给多个 Agent。** 阻断项 R-1～R-4、R-7、R-9、R-10 必须在开工前按本文 §3 的接口契约冻结（T0），否则并行 Agent 会各自实现出不兼容的锁、冲突状态与观测句柄。阶段 0（T0）与阶段 1（T1/T2/T8/T9，随后 T3/T4A→T4B）满足进入正式实施的条件；T5 之后的阶段必须在阶段 1 验收通过后开始。

---

## 2. 修订后的统一架构

### 2.1 核心模块职责与数据流

| 模块 | 位置（新增/既有） | 职责 | 不负责 |
|---|---|---|---|
| ObjectPathResolver | 新增 `engine/object-path-resolver.ts`（T2） | ObjectPath 规范化/合法性、path→section/storage 解析、保留路径拒绝 | 读盘、hash |
| LocalObjectIndex | 新增 `engine/local-object-index.ts`（T2） | 按 path 查询真实本机对象（不受 selection 影响）；返回判别联合事实；只读 | 写盘、推进基线 |
| VersionCatalog | 新增 `engine/version-catalog.ts`（T2） | 聚合可证明 `(path, hash)` 证据；返回 `proven/absent/undetermined` | 自己读快照/账本（委托 providers）、写盘 |
| PayloadScan | 既有 `scan-scope.ts` + `section-scan.ts`（T2 调整） | 决定本轮同步载荷范围与 `includeItems`；只在显式写 selection / 显式同步装配时播种 | 作为存在性判定、写盘 |
| ConflictStore / Resolution | 既有 `state/conflict-store.ts`、`conflict-resolution.ts`（T3） | 持久化冲突记录与裁决意图；校验 planId；消费/重开/收敛状态机 | 直接写用户文件/远端（由 executor 经 landed 协议执行） |
| ObservationHandle / ProviderReadPin | 新增 `engine/observation.ts`（T0 类型；T5/T7/T1 实现） | 一轮/一次请求固定远端读视图；manifest 与 CAS 期望值绑定同一快照；diff 一次性句柄 | 改变远端 |
| RemoteMutationSet | 新增 `engine/remote-mutation.ts`（T0 类型；T5 实现） | 从 landed 记录派生远端实际变更、manifestRequired、generationAdvance、本地基线推进需求 | 执行写入 |
| SyncV2LockScope / QueueLock | 新增 `coordinator/lock-scope.ts`、`state/queue-lock.ts`（T4A） | 按调用链复用/获取 GLOBAL；队列独立锁；state guard 统一入口 | 创建第二把 GLOBAL |
| RunCoordinator | 新增 `coordinator/run-coordinator.ts`（T4B 完整，T4A 只立骨架） | 唯一 queue/runtime/轮次入口；single-flight；取消请求；恢复；runtime 失效策略 | 重新实现 executor |
| SyncV2RunHost | 既有 `engine/host-run.ts`（T4A/T4B 改造） | 对路由的惰性入口，委托 RunCoordinator；不再自己另管一套并发状态 | 直接运行任务循环 |
| Git Provider | 既有 `providers/git-provider.ts`（T1） | committed-tree 读面 + pin；专属 v2 工作副本生命周期；batch 崩溃恢复 | 读取共享工作树作为真值 |
| Diff / 路由 | 既有 `engine/diff-source.ts`、`host-diff.ts`、`port.ts`、`routes/sync-v2.ts`（T7） | 一次性观测句柄隔离并发 diff；有界缓存；参数/错误脱敏 | 绕过安全门 |

数据流（一轮）：

```text
route /run (withMutationGate=GLOBAL+ALS) ─┐
autosync timer ──► RunCoordinator ────────┤  (同链复用 GLOBAL；auto 自己取 GLOBAL，失败→skipped)
                                           ▼
                     enqueue(意图键) ─► queue（queue lock 串行）
                                           ▼
              每 group 开一个 ObservationHandle（固定 ProviderReadPin + manifest + hash）
                                           ▼
              claim → buildRequest(handle) → executor 逐对象（读校验走 LocalObjectIndex；冲突读/写 ConflictStore）
                                           ▼
              收尾：pending resolutions reconcile → deriveRemoteMutationSet
                    ├─ manifestRequired ? commitRemoteManifest(CAS) → flushBatch → store.write(baseLine)
                    └─ 否则跳过所有远端/基线写
                                           ▼
              settle(deferred tasks) 逐任务幂等；清理/原始错误隔离
```

### 2.2 锁协议（修订 R-1/R-2/R-3）

#### 锁清单

| 锁 | 保护资源 | 获取入口 | 释放时机 | 可重入 | 跨进程 | 忙时行为 | 崩溃恢复 |
|---|---|---|---|---|---|---|---|
| **GLOBAL mutation lock**（宿主 `host.mutationLock`，`<dataDir>/locks/environment.lock`） | 所有用户数据破坏性变更：sync 轮（用户配置/本机对象/远端对象+清单）、restore/undo/conflict 应用、备份/导入导出、其他插件 mutation | 手动路由 `withMutationGate`；自动轮 `RunCoordinator.runOnce`；引擎层 `SyncV2LockScope.runExclusive` | 整轮/整个 handler `finally`；必须在 settle/基线写完或确认失败之后 | 仅同一异步调用链（ALS 持有同一 port+token）复用；不跨调用链 | 是 | 手动：423 `mutation-locked`（不等待）；自动：本轮 `skipped/mutation-locked`，不记失败，pending dirty 排重试 | heartbeat 停止后由 `reclaimProvableStaleLock` 只回收结构可证 stale；不可证需显式 `--recover-stale-lock`；fail-closed |
| **Workdir lock**（`src/utils/workdir-lock.ts`，锁文件在 `os.tmpdir()`按 workdir 哈希） | git 工作副本（`<syncDir>/v2/work`）：fetch、pin 建立、batch 暂存文件、stage/commit/push、reset/clean、只读对象读取 | git provider 的 `withLock()`（**所有**方法含 listDetailed/read/getVersion/checkIntegrity/connect/flush/abort） | 每个 git 操作结束（`withLock` 返回）；batch 期间逐次调用持有，不跨 await 空窗长期占用 | 进程内同 workdir 串行链；不依赖 GLOBAL 可重入 | 是 | 有界等待（现有 `timeoutMs`）后转 `workdir-busy`（`kind:'timeout', retryable:true`），不折算成永久配置错 | 锁文件含 pid/mtime；pid 已死或超 stale 可回收；git 侧崩溃残留由下次 `connect`/`beginRound` 的卫生检查恢复（专属 v2 workdir） |
| **Queue lock**（新增 `<syncDir>/v2/locks/queue.lock`，独立于 GLOBAL，复用 env-lock 的独占/心跳模式） | `tasks.json`、`tasks.journal.jsonl` 及队列读侧自愈（残行修复/告警追加） | 所有队列写方法（enqueue/claim/complete/fail/settle/cancel/pause/recover/progress）；读侧首次加载修复 | 每次队列操作结束 | 同一异步调用链复用（ALS）；**不等同 GLOBAL 可重入** | 是 | 控制动作短等待（≤2s）后 423/409 可重试；运行器结构性转移在 GLOBAL 内等待/失败即本轮失败 | 发布式锁 + 队列 append-only 恢复；锁死由显式回收 |
| **State write guards**（`state-lock.ts` 改造） | baseline / ledger / conflict-store / unlanded / version-catalog（若未来持久化） | `SyncV2LockScope.stateGuard(op, fn)` | 每个 store 写操作结束 | 仅同链已持 GLOBAL 时复用（ALS 判定） | 是（复用 GLOBAL 端口；未持 GLOBAL 的其他进程会被挡） | fail-closed 抛 `EnvironmentLockUnavailableError` | 无独立锁状态；文件原子写/append-only 恢复 |

#### 锁层级与死锁规则

```text
GLOBAL mutation lock（根；创建者只有宿主一处）
 ├── workdir lock          （仅 git provider 内部；GLOBAL 持有者可进入，外部只读也单独取）
 ├── state write guards    （同链复用 GLOBAL；不跨 workdir）
 └── queue lock            （结构性队列写；GLOBAL → queue lock）
queue lock（独立控制面）    （cancel/pause/resume 只取它，不取 GLOBAL）
```

硬规则（写入 `docs/architecture/sync-rules.md`，由测试固定）：

1. 任何代码不得在持有 workdir lock 时获取 GLOBAL 或 queue lock；不得在持有 queue lock 时获取 workdir lock。
2. state guard 内部不得调用 provider/git；workdir 操作内部不得写 baseline/ledger/conflict/unlanded。
3. 进程内 single-flight（`running`/`activeController`）不是锁：必须在进入 async 工作前同步置位，`finally` 释放；single-flight 只解决同进程重入，不替代 GLOBAL。
4. 自动轮取不到 GLOBAL = `skipped`，绝不无锁运行；手动路径取不到 = 423，绝不降级。恢复（requeue 旧 running）**必须**在拿到 GLOBAL 后做：仅能证明「此刻没有活轮持锁」时，持久化的 running 才是僵尸；单独拿 queue lock 的读不得回收。
5. 队列控制动作可以只持 queue lock；其写入不得触碰 baseline/ledger/冲突库/用户文件；跨进程取消运行中任务只记录 `cancelRequestedAt`，终态只能由持 GLOBAL 的 owner 落。
6. 所有锁释放用 `try/finally`，释放失败不得被吞成成功（入日志/notice 并保持明确错误语义）。

#### 重入实现（替代 `isHolding`）

```ts
// 新增 coordinator/lock-scope.ts（T4A）
const held = new AsyncLocalStorage<{ port: MutationLockPort; token: MutationLockToken; op: string }>();

runExclusive<T>(op: string, fn: (ctx: MutationLockContext) => Promise<T>): Promise<T> {
  const cur = held.getStore();
  if (cur !== undefined && cur.port === this.port && this.port.isHolding) {
    return fn(lockCtxOf(cur.token));            // 仅同一 async 调用链
  }
  return runWithMutationLock(this.port, { op }, (ctx) => held.run({...}, () => fn(ctx)));
}
```

- 路由 `withMutationGate` 的 `lockCtx` 需通过 ALS 绑定（在 `index.ts` 的 `runTrackedMutation` 回调外包一层 lockScope 绑定），使 handler 内任意深度的 `stateGuard`/`restoreVersion` 能按调用链复用；其他并发请求的 async 链不在同一 ALS store 中，会真正尝试取锁并按忙语义拒绝。
- `state-lock.ts` 删除 `holdsLock(port)` 分支，改为调用 `SyncV2LockScope.stateGuard`；无 scope 的测试环境用显式 `withMutationLock` 或保留当前无锁测试路径的注入边界（生产装配不得走无锁分支）。

### 2.3 LocalObjectIndex、ObjectPathResolver 与 VersionCatalog（修订 R-5/R-6）

#### 事实类型（禁止用 `string | null` 压平）

```ts
export type ObjectSectionId = SectionId;
export type InvalidPathReason = 'empty' | 'absolute' | 'backslash' | 'drive' | 'dot-segment' | 'control-char'
  | 'reserved' | 'unknown-section' | 'not-canonical' | 'too-long';

export type LocalObjectObservation =
  | { readonly kind: 'found'; readonly path: ObjectPath; readonly sectionId: ObjectSectionId;
      readonly storage: 'file' | 'json-section'; readonly hash: ContentHash; readonly size: number }
  | { readonly kind: 'not-found'; readonly path: ObjectPath; readonly sectionId: ObjectSectionId }
  | { readonly kind: 'inaccessible'; readonly path: ObjectPath; readonly sectionId: ObjectSectionId;
      readonly reason: 'permission' | 'io' | 'symlink' | 'unknown'; readonly code?: string }
  | { readonly kind: 'invalid-path'; readonly path: string; readonly reason: InvalidPathReason }
  | { readonly kind: 'scan-failed'; readonly sectionId: ObjectSectionId; readonly reason: string };

export interface ObjectPathResolution {
  readonly ok: true;
  readonly path: ObjectPath; readonly sectionId: ObjectSectionId;
  readonly relativePath: string; readonly storage: 'file' | 'json-section';
}
export function resolveObjectPath(path: string): ObjectPathResolution | { ok: false; reason: InvalidPathReason };

export interface LocalObjectIndex {
  /** 不受当前 sync selection 影响；只读。 */
  query(path: ObjectPath): Promise<LocalObjectObservation>;
  /** 分区级真实枚举（用于计划/扫描，不用于替代单 path 事实时的猜测）。 */
  inspectSection(sectionId: ObjectSectionId): Promise<
    | { readonly kind: 'ok'; readonly entries: Readonly<Record<ObjectPath, { hash: ContentHash; size: number; storage: 'file' | 'json-section' }>> }
    | { readonly kind: 'scan-failed'; readonly reason: string }
  >;
}
```

解析与边界规则：

1. **规范化**：ObjectPath 是 POSIX 相对路径；拒绝 `\`、盘符、UNC、NUL/控制字符、空段、`.`/`..`、尾斜杠；比较使用逐字节精确匹配（Windows 大小写不敏感也不放宽：查询路径必须等于注册/快照中的规范路径，否则 `not-canonical`/`invalid-path`，避免大小写别名把写入引到另一路径）。
2. **保留路径**：`dsh-config-manager/**`（含 sync/sync-profiles 状态树、快照/事务/锁/vault/safe-mode）先于 section 解析直接 `invalid-path(reserved)`；`SECTION_JSON_PATHS` 与 file 分区根由注册表/adapter 提供，禁止在别处维护第二张表（复用现有 section 注册信息，位置由 T2 定）。
3. **file 对象**：`query` 以该分区自己的根（`sectionFileRoot`/`fsForSection` 口径，兼容 osHome 与 $DSH_HOME）读取；路径自身或任一祖先为 symlink/junction 且指向根外 → `inaccessible(symlink)`，不跟随。`lstat` 判类型：目录/设备/非常规文件 → `inaccessible` 或 `invalid-path`（不得折成 `not-found`）。`ENOENT/ENOTDIR(末段)` → `not-found`；`EACCES/EPERM` → `inaccessible(permission)`；`ENAMETOOLONG` → `invalid-path`；其他 I/O → `inaccessible(io)`。
4. **json-section 对象**：通过分区 adapter 的 `export`（与快照/写入同一口径）得到规范字节再判定；**导出失败/加密锁住/损坏一律 `scan-failed` 或 `inaccessible`，不得报 `not-found`**。`not-found` 只用于「导出口径确认不存在」。
5. **selection 无关**：`query` 从不调用 `readScanScope`；`payloadScan` 仍由 scope 决定。
6. **TOCTOU 保证边界**：GLOBAL 锁内 `query → 条件写 → 写后 hash 校验（不匹配则恢复 pre-bytes 并报 conflict）`；能保证的是所有插件写者串行，不能阻止不配合的外部编辑器在微秒窗口写入；因此写入实现必须「写后校验+回滚」并在错误中暴露 `version-precondition-failed`，不得静默成功。

#### VersionCatalog（只读证据视图，不新建持久化索引）

```ts
export type VersionEvidenceKind = 'local-snapshot' | 'committed-ledger' | 'baseline-manifest' | 'remote-commit-tree';

export interface VersionEvidence { readonly kind: VersionEvidenceKind; readonly sourceId: string; readonly sectionId: ObjectSectionId }

export type VersionResolution =
  | { readonly kind: 'proven'; readonly path: ObjectPath; readonly hash: ContentHash; readonly sectionId: ObjectSectionId;
      readonly evidence: readonly VersionEvidence[] }
  | { readonly kind: 'absent' }                              // 所有可读证据源均完整且未找到
  | { readonly kind: 'undetermined'; readonly reason: string; readonly undeterminedSources: readonly string[] }; // 任一证据源读不出
```

- 证据来源与判据：
  - **local-snapshot**：`<syncDir>/snapshots/*` 经 `readSnapshotFacts`；file 条目按 section+relativePath 组回 ObjectPath，JSON 分区条目按 `readJsonFileFromSnapshot` 匹配 path 与规范化摘要（复用 `local-readers.ts:296-355` 的现有校验，不另写一套）。
  - **committed-ledger**：`<syncDir>/v2/ledger/<txId>.done` 存在且 `readRecords` 成功；记录必须 `record.path === path` 且 `beforeHash === hash || afterHash === hash`。无 `.done` 的 tx 不算证据；损坏 tx 计入 `undetermined` 而不中断其它 tx（跳过策略要与现有 `readRecords` 错误语义一致：读记录损坏即该证据源 undetermined）。
  - **baseline-manifest**：`<syncDir>/v2/baseline/<group>.json` 的 `objects[path].hash === hash`（只证明 path↔hash，字节仍需其它来源或远端可读；损坏 = undetermined）。
  - **remote-commit-tree**：仅使用 T1 固定 pin 后的 `ls-tree` 结果中 `path` 与 blob hash；**不**使用当前工作树、不使用「任意 blob 存在」探测（删除 `assemble.ts:153-177` 的裸 ledger/remote hasObject 回退与 `host-restore.ts:147-160` 的越权回退）。
- `resolveVersion(path, hash)` 的语义：`proven` → true；`absent` → false；`undetermined` → 抛 `version-undetermined`（继承 `sources.ts` 既有错误码，`routes` 保持 409/503 现有映射）。**读不出 ≠ 不存在**。
- 迁移：旧版本记录无证据时返回 `absent`/`undetermined` 并拒绝恢复，不做猜测；读取旧 conflict-store/task 数据不依赖 catalog。恢复字节必须最终 `hashBytes(bytes) === hash`，否则 `object-bytes-undetermined` / `restore-verify-failed` 并回滚。
- 读取性能：一次 handler/一轮内按 `(path, hash)` 缓存查询结果；不做全库预建；快照摘要按需读，损坏快照计入 undetermined 而不是跳过。

### 2.4 冲突裁决状态机（修订 R-4）

#### 记录结构

```ts
export type ConflictResolutionChoice = 'keep-local' | 'use-remote' | 'delete';
export interface ConflictSideRef { readonly hash: ContentHash | null; readonly modifiedAt: string | null }

export interface ConflictTripleRef {
  readonly reason: MergeConflictReason;
  readonly ancestor: ConflictSideRef | undefined;
  readonly local: ConflictSideRef | undefined;
  readonly remote: ConflictSideRef | undefined;
}
export interface ConflictResolutionIntent {
  readonly choice: ConflictResolutionChoice;
  readonly planId: string;
  readonly conflictId: string;
  readonly recordedTriple: ConflictTripleRef;   // 裁决时看到的三元组，绑定意图
  readonly requestedAt: string;
  readonly requestedBy?: DeviceId;
}
export interface StoredConflictRecordV2 {
  readonly schemaVersion: 2;
  readonly conflictId: string;                  // computeConflictPlanId(path+reason+三 hash)，既有函数
  readonly path: ObjectPath;
  readonly reason: MergeConflictReason;
  readonly detectedAt: string;
  readonly ancestor?: ConflictSideRef;
  readonly local?: ConflictSideRef;
  readonly remote?: ConflictSideRef;
  readonly state: 'open' | 'resolved-pending';
  readonly intent?: ConflictResolutionIntent;
  readonly superseded?: { readonly choice: ConflictResolutionChoice; readonly planId: string; readonly at: string; readonly cause: 'state-changed' | 'new-conflict' };
}
```

- `conflictId` 由现有 `computeConflictPlanId` 生成（`view-types.ts:117-139`），只是**本机**归一标识，不是跨设备分布式键；不同设备各自发现同一三元组会得到相同 id，但不共享存储。
- `conflictId` 可由 `(path, reason, 三 hash)` 推导，与既有 `planId` 同构；额外 `intent.recordedTriple` 用于在状态变化后判定 superseded。

#### 状态与转换

```mermaid
stateDiagram-v2
  state "open" as Open
  state "resolved-pending" as Pending
  state "converged" as Converged
  state "superseded" as Superseded
  [*] --> Open: 执行器检测三方冲突并 record(triple)
  Open --> Open: 再次检测且三元组相同（更新 detectedAt/不改 intent）
  Open --> Pending: resolve 校验 planId + 当前盘面仍等于记录三元组 → 持久化 intent
  Pending --> Pending: resolve 重试（同 choice/同 triple 幂等） / 替换为不同 choice（同 planId 下的新意图：仅 open 允许改；pending 期间改 choice 视为 supersede 旧意图后重新记录 pending）
  Pending --> Converged: 执行器/下一轮确认目标终态已达成（re-observe）
  Pending --> Open: 重观测发现受保护侧已变化（victim side changed）→ 标记 superseded + 以新三元组重开
  Open --> Superseded: 三元组变化，无有效 pending 意图（新冲突覆盖旧 open）
  Superseded --> Open: 新三元组冲突重开（保留审计字段）
  Converged --> [*]: 物理删除记录或写入终态归档（建议直接删除，响应/日志保留摘要）
```

- 写入路径：`record(entry)` 遇到已有 `resolved-pending` 且新三元组 `planId` 与旧 intent 不同 → 先把旧 intent 记为 `superseded(cause:'new-conflict')`，再以新三元组建 `open`（**不继承旧 intent**）。`resolve` 只在 `state==='open'` 或 `resolved-pending` 同 `(choice, planId, triple)` 时返回幂等成功；盘面/三元组已变 → 抛/返回 `conflict-plan-changed`（HTTP 保持 409）。
- `resolve()` 统一在 `SyncV2LockScope.runExclusive('sync-v2-conflict-resolve')` 内执行：重读 conflict record → 重算 planId 与输入比对 → 用 **LocalObjectIndex** 复核当前本机事实与远端观测（通过 ObservationHandle）确实仍等于记录三元组 → 只写意图，不写用户文件/远端。若记录显示文件名/路径已变化（本地 hash 与记录 local 不同，或远端已不同）直接 `conflict-plan-changed`（不创建 pending）。
- `keep-local` 合法性：记录 `local.hash !== null` 且 LocalObjectIndex 当前为 `found(hash === local.hash)`；若当前 `not-found` 或 hash 变 → 拒绝（`conflict-plan-changed` / 新冲突）。`use-remote`：记录 `remote.hash !== null`；`delete`：允许双方任一为空，但至少一侧存在改变；记录三元组原样保留供执行器校验。

#### 四种选择的 reconcile 规则（下一轮执行器消费 pending，而非 resolve 立即写）

| choice | 目标终态 | 进入执行前的保护条件（全部对 fresh 观测/Index 判定） | 执行动作（仍走 executor + landed + manifest） | 失败/崩溃语义 |
|---|---|---|---|---|
| `keep-local` | local = L，remote = L | 当前 local = L（记录值）；当前 remote = R（记录值）或 remote 已 = L（上次已写成功） | 远端写入 L（provider 条件写 ifMatch=R；Git 经 batch push 非快进保护）；landed `pushed`；manifest CAS 收口 | remote 已是 L 而 manifest 未更新 → 仍走一轮正常 push/manifest 收口后收敛；remote 既非 R 也非 L → supersede/reopen，不写 |
| `use-remote` | local = R，remote = R | 当前 remote = R；当前 local = L 或 local 已 = R（上次已恢复成功） | 走既有 pull 写本机路径（`writeLocal` 带 expected L）；landed `pulled`；manifest 不需要因纯 pull 而提交 | 本地已 = R → 直接收敛（幂等）；local 变成非 L 非 R → supersede/reopen，不覆盖 |
| `delete` | local 不存在，remote 不存在 | 各侧独立：local 侧若存在须 = L；remote 侧若存在须 = R；任一侧缺失视为该侧已完成 | 本地删除走 removeLocalObject（expected L 或幂等 absent）；远端删除走 executor 删除分支（条件删 + 墓碑 + manifest CAS）；landed `removed-local`/`removed-remote` | 只有一侧成功时保持 `resolved-pending`，下一轮仅补另一侧；不把半成功当收敛（S-01 场景 A）；两侧都不存在即收敛 |

关键实现要求：

- `onPathConverged(path, evidence?)` 必须在**所有**收敛分支调用，包括 executor 双方都不存在的最早 `continue` 分支（`executor.ts:695-701`，S-17）；运行时/执行器只在「本路径本轮 landed 记录确实收敛（hash 相等或两侧 null）」时清冲突，而不是任意执行到该分支就清。`onPathConverged` 的清理语义改为：无 pending → 清 open 记录；有 pending 且目标终态达成 → 清记录；有 pending 且未达成 → 保留。实现上建议 `onPathConverged(path, { localHash, remoteHash, reason })`，兼容旧调用（缺第二参时按现有保守行为只清 open 记录）。
- **场景 B（远端成功、落状态前崩溃）**：因为迁移规则是「re-observe 目标态」，崩溃后重跑看到目标态已达成即直接收敛，不重复写、不误报冲突；远端字节已达成但清单/CAS 未提交时，本轮仍需按正常（非冲突）路径完成清单提交，不能把孤儿对象当已提交。
- **场景 C（裁决后本机又变）**：pending 意图绑定 `recordedTriple`；下一轮 fresh local ≠ L 且 ≠ R 时 `superseded`，重开冲突（`state:'open'`，不保留旧 choice），返回/记录 `conflict-reopened`；如果只是裁决已成功收敛、之后本机又正常编辑，则远程未变时这是新的普通本地修改（不产生冲突），不能因旧意图被错误拦截。
- **场景 D（两设备同 conflictId 不同选择）**：不引入跨设备冲突仲裁服务。两侧各自持本地意图；先提交者通过 provider 条件写/CAS（或 Git 非快进拒绝）生效；后提交者的写入被拒/失败或下一轮观测发现三元组变化 → 其 pending 变 `superseded` 并重开冲突，绝不覆盖对方已提交状态。测试断言：至少一个设备的最终文件/远端与 manifest 一致，失败设备最终不许显示「已解决」。
- 旧 `conflicts.json`（`dcm-sync-v2-conflicts-v1`）加载：全部视为 `open` 且无 intent；首次写回升级为 v2 结构前先原子备份一份 `conflicts.v1.bak`（不覆盖损坏文件；损坏仍按 `conflicts-corrupt` 抛）。解析器同时接受 v1/v2；`lastConflictSummary` 字段保持兼容（`planId` 算法不变）。
- 路由响应：保留 `path/choice/planId/resolvedAt/restore?`，新增可选 `state:'pending'|'converged'`、`conflictId`；HTTP 映射：不存在 404，plan 变化 409 `conflict-plan-changed`，存储/锁不可用 503 或既有 500 信封，不新造 reason，不破坏现有 UI 分支。

### 2.5 Git Provider 远端真值协议（修订 R-7）

- **读面唯一真值**：`openRemotePin()` 在 GLOBAL（或只读上下文）+ workdir lock 下执行 `git fetch`（已是远端最新时也显式解析），返回 `{kind:'git-commit', oid}`；`fetch` 失败按错误类型抛出：
  - `ls-remote --exit-code refs/heads/<branch>` 返回空/分支不存在且远端确证无可推分支 → 允许初始化（spec 判据复用 `ensureIsolatedBranch`/空仓路径）；
  - 认证失败（401/403/凭证缺失）、网络/DNS/超时、非快进（`merge --ff-only`/push 被拒）、目录损坏 → 分别映射既有 `auth/network/conflict/config` 错误，**不再用 `tryGit` 吞掉 fetch/merge 失败**；错误码保留现有 classifyError 的 retryable 语义。
- **读面实现**：
  - `listDetailed(prefix, pin?)`：`git -c core.quotepath=false ls-tree -r -z <oid> -- <objectsRoot>[/<prefix>]`；解析 mode/type/blob sha/path；只返回 blob（普通文件）；symlink(120000)/gitlink(160000) 不静默按普通文件返回：分别保留为 `kind:'symlink'`（若契约允许）或记入列表异常并让消费方 fail-closed `unsupported-entry-type`（不得读成目标内容）；路径必须是 UTF-8（`TextDecoder('utf-8',{fatal:true})`，非法编码报 `corrupt:git-path-encoding`）；输出按 key 字节序排序；空 tree 且无前缀 → `missing` 语义与现有一致（对象根不存在由 tree 是否有该目录判断，空目录不会存在于 git tree —— 约定用 manifest 存在性/前缀子树判定，设计为「pin 树中没有任何该前缀对象 → ok([])」）。
  - `read(ref, pin?)`：`git cat-file blob <oid>:<objectsRoot>/<key>`（或 `cat-file --batch` 一次批量）；二进制按 Buffer 返回，不经过字符串；大文件沿用 `object-size-cap` 限制，超限报大小错误不截断。
  - `getVersion(key, pin?)`：返回该路径在该 tree 中的 blob oid 或 commit oid 的不透明字符串；**必须**从同一 pin 的 tree 推导（不得用 `HEAD`/`git log` 工作树）；缺路径返回 undefined。
  - `checkIntegrity(ref, expected, pin?)`：同 pin 读取并校验正文 sha256，不得另读工作树。
  - 若调用方不传 pin，则使用 provider 实例的 `defaultPin`（最近一次成功 `connect`/`openRemotePin` 产生的 pin）；**写操作（write/remove/flushBatch）不更新 defaultPin**；若尚未成功建立 pin，读面直接报错 `remote-pin-unavailable`，不允许退化为工作树/HEAD 读取。轮次级由 T5 传入显式 pin（同一轮一次）。
- **工作副本职责与崩溃恢复**：
  - v2 workdir 只作 staging/commit 缓冲，置于 `<syncDir>/v2/work`，带身份文件 `<syncDir>/v2/work-identity.json`：`{schemaVersion, repoUrlNormalized, branch, objectsRoot, createdAt}`；`ensureRepository` 先比对身份（含 `.git/config` remote URL），不一致时停止复用并把旧 workdir 改名隔离到 `<syncDir>/v2/work.stale-<ts>`（或确认只含本插件文件后删除），重建新 workdir，remote 重新 fetch；绝不触碰用户 home 下其它 git 仓库。
  - `beginBatch` 记录 `batchPrevHead` 与当轮 pin；`flushBatch` 在 workdir lock 内 stage→commit→push；push 失败 `rollbackBatch` 到 `batchPrevHead` 且只 `clean -fd -- <objectsRoot>`；`abortBatch` 幂等。进程在 batch 中途崩溃 → 下次 `connect`/`openRemotePin` 前卫生检查（在 workdir lock 内）：本地 `HEAD` 不等于已 fetch 远端 pin 可证明祖先关系 / objectsRoot 有未跟踪或修改文件 → 执行 `reset --hard <remote-pin>` + `clean -fd -- <objectsRoot>`（只允许 v2 workdir）；若 workdir 损坏无法恢复 → 隔离重建并报告 `workdir-rebuilt` notice，不阻断新 pin。
  - `list/read/getVersion/checkIntegrity` 也全部在 workdir lock 内（防止与 fetch/reset 竞态），但读取数据来自 git object store/pin，不读工作树文件。
- **兼容**：远端对象布局、manifest、分块、加密层不变；`getVersion` 仍为不透明字符串；v1 共享工作副本不受影响；旧 v2 workdir 升级由身份/卫生检查自动迁移。

### 2.6 任务生命周期与锁协议（修订 R-9）

#### 任务状态与提交边界

持久化状态仍用 `SyncTask.state` 六值联合（不改契约），`paused` 继续是 `pausedAt` 标记、退避继续是 `nextAttemptAt`；新增可选持久字段（`PersistedSyncTask` 扩展）`cancelRequestedAt?: string`、`settleSeq?: number`、`supersededBy?: string`。

```mermaid
stateDiagram-v2
  [*] --> queued: enqueue(intent)
  queued --> queued: pause/resume 切换 pausedAt（幂等）
  queued --> running: claim（GLOBAL 内；attempts+1；跳过 paused/未到期）
  running --> succeeded: settle(succeeded)（提交块完成）
  running --> queued: fail(retryable) 且 attempts < max（nextAttemptAt=backoff）
  running --> failed: fail(non-retryable) / buildRequest 配置错
  running --> dead: fail(retryable) 且 attempts >= maxAttempts
  running --> cancelled: 取消在 commit 前被 owner 消费 / queue.cancel(queued)
  queued --> cancelled: cancel（任意非终态幂等；受理后不再 claim）
  running --> running: cancelRequestedAt 置位（跨进程/同进程未到边界）
  succeeded --> [*]
  failed --> [*]
  dead --> [*]
  cancelled --> [*]
```

- **意图键**：`sync:${groupId}:${providerId}:${sectionId}:${triggerClass}:${direction}`，`triggerClass ∈ {manual, auto}`（`timer/realtime/startup` 归一为 auto；`retry` 不产生新入队，沿用旧任务）。`payload` 仍只含 `{sectionId, trigger, direction?}`。旧队列中既有 `sync:group:provider:section` 形态任务加载时保留并照常消费；新任务一律新格式。
- **enqueue/合并规则**（`enqueueSyncTask` + `PersistentTaskQueue.enqueueLocked`）：
  1. 同键已有 `running` → 绝不改动 payload/state/attempts；返回该任务（幂等）。
  2. 同键已有 `queued` 且 **可立即调度**（无 `pausedAt`、`nextAttemptAt` 缺省或已到期）→ 合并：`priority=min`，`providerId/payload` 取新（同键下 payload 语义相同），其余保留；不改变暂停/退避标记。
  3. 同键已有 `queued` 但被暂停或未到退避 → **auto 入队**：不合并、不改标记，返回该任务（本轮无新任务可跑，下一次到期/恢复后运行）；若本轮需要立即执行的分区因暂停而被跳过，报告/历史可见（不得显示为已同步）。**manual 入队**：清除该任务的 `pausedAt` 与 `nextAttemptAt`，按手动优先级合并（用户显式点击是新的执行意图；`attempts` 保留防止失败循环）；approved by 需求「手动意图不被退避/暂停吞掉」。
  4. 同键已有终态/不存在 → 新建任务（`id` 随机 UUID）。
  5. 不同键（不同 triggerClass/direction）永不合并；手动新任务不与自动退避任务互相覆盖。
- **claim**：仅在持有 GLOBAL 的轮内执行；claim 前在同一调用链做僵尸回收（见下）。`nextAttemptAt` 未到期/`pausedAt` 跳过，不改变其状态。
- **cancel/请求语义**：
  - 路由 `POST /tasks {action:'cancel', id}` → `coordinator.requestCancel(id)`：不存在 → 404，不 abort 任何在飞任务；存在且 `queued` → `queue.cancel`（写 `cancelled`）；`running` 且属于当前进程 active task → 记录并触发该任务的 AbortSignal（不是整轮 controller 无差别 abort）；`running` 但属于另一进程/非当前 active → 只在队列写 `cancelRequestedAt`（queue lock），返回「取消请求已受理（待任务边界生效）」；终态 → 幂等返回 200（不写辅助事件）。pause/resume 只作用指定 queued 任务（非 queued 抛/回 409 `task-state`，沿用现有路由错误映射），同样经 queue lock 且不 abort。
  - owner 在**每个对象领取前/对象批之间**与**进入 commit 前**检查 `cancelRequestedAt`（读盘或跨进程 journal 同步）；可取消阶段停止领新对象、等已在飞对象完成、按 `cancelled` 结算，且不启动 manifest CAS / flushBatch。已写本机文件/已写远端孤儿对象由下一轮正常收敛；ledger 已记录的事务按现有 `.done` 规则收口（用户可撤销），baseline 不前进。
  - **commit boundary**：`enterCommit()` 同步置位（JS 单线程保证与取消检查互斥）。对非 batch provider，边界 = 第一次 manifest CAS 调用前；对 Git batch，边界 = 调 `flushBatch` 前（push 成功即远端可见）。`enterCommit` 后到达的 cancel 返回/记录 `too-late`，提交块必须完成：所有已 landed 的 deferred 任务结算为 `succeeded`，未开始任务保持 `queued`/`cancelled` 按原状态；本轮报告 `stopped:'aborted'` 只影响后续任务，不得把已提交任务记为失败或 cancelled。commit 失败（CAS 冲突耗尽/推送失败）按原错误分类结算 deferred 任务并回滚 Git batch；baseline 不写。
- **settle 幂等**：

  ```ts
  type TaskOutcome = { kind: 'succeeded' } | { kind: 'failed'; error: SyncTask['error'] };
  type TaskSettlement = { taskId: string; changed: boolean; state: SyncTask['state'] | 'missing' };
  settle(taskId: string, outcome: TaskOutcome | { kind: 'cancelled' }): Promise<TaskSettlement>;
  ```

  规则：目标已是该终态 → `{changed:false}`（不写 journal）；目标 `succeeded/cancelled/failed/dead` 且新结果不同 → 记录一次 `settle-race` 告警/日志但不改终态（先到者胜，同环内由 commit boundary 保证不会出现真正的冲突结算）；未知 id → `{changed:false,state:'missing'}`（不抛异常，不中断清理）。`complete/fail/cancel` 旧方法保留为 `settle` 的薄包装（兼容既有测试/调用）；新增 `requestCancel`/`cancelRequestedAt` 与队列读盘刷新。runtime 收尾所有 deferred 任务用 try/catch 隔离逐个 `settle`，收集清理错误作为辅助信息附在 `AggregateError.cause`/notice，**原始错误永远是抛出的主错误**；finally 中再兜底把仍为 running 的本轮任务 settle 成 failed/cancelled，保证没有任何任务永久 `running`。
- **恢复（recovery）**：
  - `invalidateLoaded()` 同时重置 `recoverySettled=false`、`recoveryDeferred=null`（修 S-09），并保留 `loadedStamp` 清理；重载后 `autoRecover` 会重新评估 running。
  - `autoRecover` 只在 `SyncV2LockScope` 成功持有 GLOBAL 且**当前调用链没有 active task** 时执行（队列读侧触发时若取不到 GLOBAL → 记 deferred，只读列表照常返回，不写盘；下一次持锁的 `claim`/轮次开头重试）。拿不到 GLOBAL 时绝不把持久化 running 当僵尸回收。
  - 持 GLOBAL 且无 active task 时，持久化 running 均为崩溃残留（因所有轮都持 GLOBAL，且同进程另一条并发链不能凭 `isHolding` 伪造持有），全部 `recover` 为 queued 并保留 attempts；持锁期间写 `recovery-deferred` 告警沿用现有去重。
  - 恢复动作不依赖进程本地 single-flight；进程崩溃后锁由 env-lock 心跳/stale 回收，recovery 在新轮次开始时执行。
- **v2 自动轮统一收尾（S-15）**：`runV2AutosyncRound` 不再提前 return 绕过 scheduler 收尾；它必须与 v1 共用 `appendHistory`（在 `autosync-scheduler.ts` 内）、更新 `nextAttemptAt`/失败计数（partial 也计失败口径）、`lastRunStatus/skipReason`、成功清空连续失败等；具体实现 tie 到现有 `runOnceInternal` 尾部逻辑，避免复制第二套。v2 结果映射：`success/partial/failed/skipped` 与 lock-skip 保持；`mutation-locked` 不视为失败、清连续失败计数（与 v1 一致）并保留 dirty 重试触发。

### 2.7 RemoteMutationSet 与最终一致性（修订 R-8）

#### 分类表

| landed action（`LandedObjectRecord`） | 远端对象变化 | tombstone/清单内容变化 | 需要提交 manifest？ | 本地 baseline 需要推进？ |
|---|---|---|---|---|
| `push` 成功 / `pushed` | put(path, H) | objects[path]=H，撤销同名墓碑 | 是 | 是（本地 baseline 纳入 path↔H） |
| `removed-remote`（条件删成功） | delete(path) | 移除 objects[path] + 写墓碑（仅当 observed/baseline 曾见） | 是 | 是（墓碑+移除） |
| `merged`（bidirectional 且 mergedHash ≠ remoteHash） | put(path, M) | objects[path]=M | 是 | 是 |
| `merged`（mergedHash == remoteHash，或 pull 保留本机） | 无 | 无新远端内容（若本地改动未推送，不认为远端已变） | 否（除非另有 tombstone/section 元数据原因） | 仅当 landed 显示本机与远端收敛且值变化时；纯本地未收敛不推进 |
| `pulled` / `removed-local` | 无（仅本机） | 无（远端清单不动） | **否** | 是（本机已到远端值，基线需同步更新） |
| `in-sync` | 无 | 无 | 否 | 仅当路径此前未在 baseline / 墓碑需要清理且记录显示终态时 |
| `skipped` | 无 | 无 | 否 | 否 |
| `both null`（双方都不存在） | 无 | 仅当 observed/baseline 曾见且墓碑未存在 → 墓碑推进 | 仅当墓碑推进（`tombstone-advance`） | 是（清 baseline/tombstone） |

- `deriveRemoteMutationSet` 纯函数产出：

  ```ts
  export interface RemoteMutationSet {
    readonly groupId: string;
    readonly sectionId: SectionId;
    readonly objectMutations: readonly ({ kind: 'put'; path: ObjectPath; hash: ContentHash }
      | { kind: 'delete'; path: ObjectPath; priorHash: ContentHash | null })[];
    readonly tombstonesChanged: boolean;
    readonly metadataRequired: boolean;
    readonly manifestRequired: boolean;
    readonly reasons: readonly ('remote-object-changed' | 'tombstone-advance' | 'section-metadata' | 'manifest-bootstrap')[];
    readonly landed: readonly LandedObjectRecord[];
  }
  ```

  判定：`manifestRequired = objectMutations.length>0 || tombstonesChanged || (manifestBootstrapNeeded === true)`；`manifestBootstrap` 仅用于「远端尚无 v2 清单且本轮确有需登记对象的效果」（例如 push 新对象必须有清单来引用）；无任何对象/墓碑变化的空轮永远不 bootstrap、不提交。**不以 `direction !== 'pull'` 推导**。
- **排他规则（无变化轮）**：`manifestRequired === false` → 不调用 `commitRemoteManifest`、不 `provider.write(manifest)`、不 `archiveAndTrimHistoryManifest`、不 `flushBatch`（Git 无 dirty 也不应触发 commit）、不 `store.write` 写 baseline（若 local baseline 也无进展），generation/`createdAt`/远端历史全部不变；任务正常 settle 为 succeeded，报告 `changed:false`（可选诊断字段，非必需 API 字段不破坏兼容）。
- **本地基线推进**独立判定：`advanceLocalBaseline` 只在存在可收敛 landed 记录或分区摘要变化时调用/写盘；无变化轮不调用。新写 baseline 时 `generation` 是否递增保持现有本地语义（本地链只增不改过去），但无变化轮不产生写盘与 generation 增长（测试断言 baseline 文件字节/mtime 不变）。
- **section digest**：执行器扫描得到的 section 条目快照（本轮写前）作为输入之一，加上本轮 landed 记录在内存中做**投影**（`projectSectionDigest(scanEntries, landed)`：被 pushed/pulled/merged/removed 的条目按最终 `localHash` 替换/删除，`skipped` 保持），得到收尾摘要；**不得直接使用写前缓存摘要**（S-18）。收尾如发现本地实际扫描与投影不一致（外部变化）→ 以实际重新读取为准新增一次分区扫描（只在检测到不一致时付成本），并记录 notice。
- **提交顺序与部分成功**：
  1. 每 group 的 pending 结果只在内存累积；全部任务的 landed 记录收齐后按 group 计算 `RemoteMutationSet` 与 baseline。
  2. manifest CAS 仅对 `manifestRequired` 的 group 执行；CAS 期望值来自本轮 `ObservationHandle.manifestHash`（不是执行后重读）；CAS 冲突重试上限沿用 3 次，重试只重观测拿新期望并重算 manifest，**committed/baseline 不变**（既有 BUG-07 口径）。
  3. 所有需要提交的 group 清单成功 → `flushBatch`（Git push 原子）→ 成功后才写本地 baseline；任一 group 清单 CAS 或 flush 失败 → 不写任何 group 的 baseline，deferred 任务按错误 settle；已写入的远端孤儿对象（非 batch provider）或已回滚的 Git batch 不构成远端真值（清单未引用/未推送），下一轮按旧清单重新收敛。
  4. 部分成功（多组中部分 CAS 成功、后续失败）→ 已成功清单的 group 不得在本地记成「未同步」的假象导致覆盖；本轮整体记失败并**不**推进任何本地 baseline；下一轮观测看到已成功清单后按正常路径收敛（不得用旧 baseline 把成功组回滚）。测试必须断言最终远端清单、各设备文件、baseline 与队列状态。
- **任务完成推迟**：deferred 任务的 `settle(succeeded)` 仅在 `RemoteMutationSet` 处理完成且（若需提交）清单/推送成功后执行；无变化轮走同一 settle 路径但不写盘。

### 2.8 ObservationHandle 与 diff 隔离（T7/H2）

- 引擎层统一句柄：

  ```ts
  export interface ObservationHandle {
    readonly id: string;                    // 随机不可猜 token（本轮/本请求绑定）
    readonly kind: 'sync-round' | 'diff-preview';
    readonly groupId: string | null;
    readonly providerId: string;
    readonly providerIdentity: string;      // kind + 规范化 endpoint/repoUrl/prefix/加密模式
    readonly observedAt: string;
    readonly pin: ProviderReadPin;          // git commit OID / provider 版本集
    readonly remote: RemoteObservation;     // status + manifest + manifestHash
    readonly tombstones?: RemoteTombstoneFacts;
    readonly singleUse: boolean;            // diff handle=true；轮次句柄在一轮内复用
  }
  ```

- 一轮（同一 group）只 mint 一次 `kind:'sync-round'` 句柄，`buildRequest` 与远端读取（含安全门/执行器读远端对象）全部绑定该 handle 的 pin/manifestHash；本轮自己的写入以 landed 记录累加，不重新观察。
- diff：`SyncV2DiffSource.observe(groupId)` 返回 `ObservationHandle(kind:'diff-preview')`，`preview(handle)` 只接受该 handle 并一次性消费（删除/标记 used）；句柄存于按请求/会话的有界 TTL+LRU 表（如 max 64 条、TTL 60s），不再用 `lastByGroup` 裸 Map（`host-diff.ts:585-604`）。未知/过期/重复使用/groupId 不匹配 → 明确错误（`observation-expired`/`observation-invalid`），安全门与 preview 使用**同一 handle**，禁止按 groupId 各自查找缓存。旧 `observe(groupId)`/`preview(groupId)` 同步签名不再保留；所有调用方（routes、host-diff lazy 包装、测试）随 T7 更新；对外 HTTP 响应结构不变。
- 端口 `previewDiff(groupId)` 可由内部 mint+consume 单次 handle 保持行为，但必须同一请求内完成、不得跨 await 共享可变 Map。

---

## 3. 最终接口契约（T0 冻结）

> 以下类型按现有风格（`readonly`、判别联合、`ContentHash`/`ObjectPath`/`SectionId` 来自既有 contracts）给出；T0 把纯类型与常量集中在新文件 `src/sync/v2/repair-contracts.ts`（可从各模块 re-export，不修改既有契约文件的已冻结形状）。生产代码只能实现这些接口，不得在各自任务里另造同义类型。

```ts
// ===== 1. LocalObjectIndex / 路径解析 / VersionCatalog =====
export type InvalidPathReason =
  | 'empty' | 'absolute' | 'backslash' | 'drive' | 'dot-segment' | 'control-char'
  | 'reserved' | 'unknown-section' | 'not-canonical' | 'too-long';

export type LocalObjectObservation =
  | { readonly kind: 'found'; readonly path: ObjectPath; readonly sectionId: SectionId;
      readonly storage: 'file' | 'json-section'; readonly hash: ContentHash; readonly size: number }
  | { readonly kind: 'not-found'; readonly path: ObjectPath; readonly sectionId: SectionId }
  | { readonly kind: 'inaccessible'; readonly path: ObjectPath; readonly sectionId: SectionId;
      readonly reason: 'permission' | 'io' | 'symlink' | 'unknown'; readonly code?: string }
  | { readonly kind: 'invalid-path'; readonly path: string; readonly reason: InvalidPathReason }
  | { readonly kind: 'scan-failed'; readonly sectionId: SectionId; readonly reason: string };

export interface LocalObjectIndex {
  query(path: string): Promise<LocalObjectObservation>;
}

export type VersionEvidenceKind = 'local-snapshot' | 'committed-ledger' | 'baseline-manifest' | 'remote-commit-tree';
export interface VersionEvidence { readonly kind: VersionEvidenceKind; readonly sourceId: string; readonly sectionId: SectionId }
export type VersionResolution =
  | { readonly kind: 'proven'; readonly path: ObjectPath; readonly hash: ContentHash; readonly sectionId: SectionId;
      readonly evidence: readonly VersionEvidence[] }
  | { readonly kind: 'absent' }
  | { readonly kind: 'undetermined'; readonly reason: string; readonly undeterminedSources: readonly string[] };

export interface VersionCatalog {
  resolve(path: ObjectPath, hash: ContentHash): Promise<VersionResolution>;
}

// ===== 2. Conflict resolution =====
export type ConflictResolutionChoice = 'keep-local' | 'use-remote' | 'delete';
export interface ConflictSideRef { readonly hash: ContentHash | null; readonly modifiedAt: string | null }
export interface ConflictTripleRef {
  readonly reason: MergeConflictReason;
  readonly ancestor: ConflictSideRef | undefined; readonly local: ConflictSideRef | undefined; readonly remote: ConflictSideRef | undefined;
}
export interface ConflictResolutionIntent {
  readonly choice: ConflictResolutionChoice;
  readonly planId: string;
  readonly conflictId: string;
  readonly recordedTriple: ConflictTripleRef;
  readonly requestedAt: string;
  readonly requestedBy?: DeviceId;
}
export interface StoredConflictRecordV2 {
  readonly schemaVersion: 2;
  readonly conflictId: string;
  readonly path: ObjectPath;
  readonly reason: MergeConflictReason;
  readonly detectedAt: string;
  readonly ancestor?: ConflictSideRef; readonly local?: ConflictSideRef; readonly remote?: ConflictSideRef;
  readonly state: 'open' | 'resolved-pending';
  readonly intent?: ConflictResolutionIntent;
  readonly superseded?: { readonly choice: ConflictResolutionChoice; readonly planId: string; readonly at: string;
    readonly cause: 'state-changed' | 'new-conflict' };
}
export interface ConflictResolverV2 {
  list(): Promise<readonly SyncV2ConflictSummary[]>;
  resolve(input: { readonly path: ObjectPath; readonly choice: ConflictResolutionChoice; readonly planId: string }):
    Promise<SyncV2ConflictResolveResult & { readonly state: 'pending' | 'converged'; readonly conflictId: string }>;
}
export type PendingConflictAction =
  | { readonly kind: 'apply'; readonly record: StoredConflictRecordV2; readonly intent: ConflictResolutionIntent }
  | { readonly kind: 'reopen'; readonly record: StoredConflictRecordV2; readonly cause: 'state-changed' }
  | { readonly kind: 'noop' };

// ===== 3. Locks =====
import type { MutationLockPort, MutationLockContext, MutationLockToken } from '../../utils/env-lock.ts';
export interface SyncV2LockScope {
  /** 同异步调用链已持同一 port 则复用；否则真取 GLOBAL。忙/失败按 runWithMutationLock 语义抛出。 */
  runExclusive<T>(op: string, fn: (ctx: MutationLockContext) => Promise<T>): Promise<T>;
  /** 仅同链复用；不在持锁链内则取 GLOBAL（用于 store 写兜底）。 */
  stateGuard<T>(op: string, fn: () => Promise<T>): Promise<T>;
  readonly port: MutationLockPort;
}
export type QueueLockGuard = <T>(fn: () => Promise<T>) => Promise<T>;
export interface SyncV2QueueControlPort {
  requestCancel(taskId: string): Promise<CancelDecision>;
  setPaused(taskId: string, paused: boolean): Promise<TaskControlResult>;
}

// ===== 4. RunCoordinator =====
export type RunOutcome =
  | { readonly kind: 'ran'; readonly report: RunPendingReport }
  | { readonly kind: 'busy' }                       // 同进程已有轮在跑
  | { readonly kind: 'locked'; readonly reason: string } // GLOBAL 被其它进程/任务持有
  | { readonly kind: 'skipped'; readonly reason: string };
export type CancelDecision =
  | { readonly kind: 'not-found'; readonly taskId: string }
  | { readonly kind: 'cancel-recorded'; readonly taskId: string; readonly state: 'queued' | 'cancelled' }
  | { readonly kind: 'abort-signalled'; readonly taskId: string }
  | { readonly kind: 'cancel-requested'; readonly taskId: string } // 另一进程/非 active：已写 cancelRequestedAt
  | { readonly kind: 'too-late'; readonly taskId: string; readonly phase: 'committing' }
  | { readonly kind: 'terminal'; readonly taskId: string; readonly state: SyncTask['state'] };
export interface RunCoordinator {
  readonly queue: PersistentTaskQueue;
  enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]>;
  /** auto 调用：自取 GLOBAL，失败返回 locked/skipped；manual 调用可在已持锁调用链内复用。 */
  runOnce(req: { readonly maxTasks?: number; readonly signal?: AbortSignal; readonly trigger?: 'manual' | 'auto' }): Promise<RunOutcome>;
  requestCancel(taskId: string): Promise<CancelDecision>;
  setPaused(taskId: string, paused: boolean): Promise<TaskControlResult>;
  /** 凭据/配置指纹变化时由宿主调用；仅内存状态。 */
  invalidateRuntime(cause: 'credentials-changed' | 'config-changed'): void;
  /** 队列重开/重载：必须重置 recoverySettled 并在持 GLOBAL 时重试回收。 */
  reloadQueue(): Promise<void>;
}

// ===== 5. TaskQueue settle / cancel =====
export type TaskOutcome =
  | { readonly kind: 'succeeded' }
  | { readonly kind: 'failed'; readonly error: SyncTask['error'] };
export type TaskSettlement = { readonly taskId: string; readonly changed: boolean; readonly state: SyncTask['state'] | 'missing' };
export interface SyncV2TaskQueueExt {
  settle(taskId: string, outcome: TaskOutcome | { readonly kind: 'cancelled' }): Promise<TaskSettlement>;
  requestCancel(taskId: string): Promise<CancelDecision>;
  pauseTask(taskId: string, paused: boolean): Promise<TaskControlResult>;
}
export type TaskControlResult =
  | { readonly kind: 'ok'; readonly taskId: string; readonly state: 'queued'; readonly paused: boolean }
  | { readonly kind: 'not-found'; readonly taskId: string }
  | { readonly kind: 'invalid-state'; readonly taskId: string; readonly state: SyncTask['state'] };

// ===== 6. RemoteMutationSet =====
export type RemoteObjectMutation =
  | { readonly kind: 'put'; readonly path: ObjectPath; readonly hash: ContentHash }
  | { readonly kind: 'delete'; readonly path: ObjectPath; readonly priorHash: ContentHash | null };
export type ManifestReason = 'remote-object-changed' | 'tombstone-advance' | 'section-metadata' | 'manifest-bootstrap';
export interface RemoteMutationSet {
  readonly groupId: string;
  readonly sectionId: SectionId;
  readonly objectMutations: readonly RemoteObjectMutation[];
  readonly tombstonesChanged: boolean;
  readonly metadataRequired: boolean;
  readonly manifestRequired: boolean;
  readonly reasons: readonly ManifestReason[];
  readonly landed: readonly LandedObjectRecord[];
}
export function deriveRemoteMutationSet(input: {
  readonly groupId: string; readonly sectionId: SectionId;
  readonly landed: readonly LandedObjectRecord[];
  readonly observed: ManifestV2 | null;
  readonly baseline: ManifestV2 | null;
}): RemoteMutationSet;

// ===== 7. ObservationHandle / ProviderReadPin =====
export type ProviderReadPin =
  | { readonly kind: 'git-commit'; readonly oid: string }
  | { readonly kind: 'provider-version'; readonly version: string }
  | { readonly kind: 'version-set'; readonly versions: Readonly<Record<string, string>> };
export interface ObservationHandle {
  readonly id: string;
  readonly kind: 'sync-round' | 'diff-preview';
  readonly groupId: string | null;
  readonly providerId: string;
  readonly providerIdentity: string;
  readonly observedAt: string;
  readonly pin: ProviderReadPin;
  readonly remote: RemoteObservation;
  readonly tombstones?: RemoteTombstoneFacts;
  readonly singleUse: boolean;
}

// ===== 8. Runtime error channel（T5/T6 共用，避免把可重试/鉴权错压成 corrupt） =====
export interface RemoteReadView {
  readonly pin: ProviderReadPin;
  readonly manifestHash: string | null;
}
export type ObservationErrorClass = 'auth' | 'permission' | 'network' | 'timeout' | 'notfound' | 'corrupt' | 'protocol' | 'config' | 'unknown';
export interface ObservationError {
  readonly kind: ObservationErrorClass;
  readonly code: string;
  readonly retryable: boolean;
  readonly detail?: string; // 只经错误分类出口，不含原始绝对路径/凭据
}
```

接口冻结清单（T0 输出，之后不得被某任务单方面改动）：

1. `LocalObjectObservation` / `LocalObjectIndex` / `VersionResolution` / `VersionCatalog` 的判别成员与字段名（T2 只能实现，不得增删含义）。
2. `StoredConflictRecordV2`、`ConflictResolutionIntent`、`PendingConflictAction`、`SyncV2ConflictResolveResult` 的新增可选字段名与 HTTP 状态映射；`computeConflictPlanId` 输入不变。
3. `SyncV2LockScope`、三种锁的命名、锁顺序与 `CancelDecision`/`RunOutcome` 的成员语义；`MutationLockPort` 复用 `utils/env-lock.ts`。
4. `TaskOutcome`/`TaskSettlement`/`settle` 的幂等语义；`SyncTask.state` 六值联合不变；`cancelRequestedAt` 只出现在持久化记录扩展。
5. `RemoteMutationSet` 的字段、`ManifestReason` 枚举、`deriveRemoteMutationSet` 纯函数签名。
6. `ObservationHandle`/`ProviderReadPin`/`RemoteReadView` 字段；`ProviderReadPin.kind` 只允许上述三种（新 provider 不得用隐式全局 pin）。
7. 既有对外 HTTP 契约：只可新增可选响应字段；不得改 `/run`、`/conflict`、`/versions`、`/restore` 的既有字段类型与成功状态；错误码只允许登记在 `docs/contracts/sync-v2-error-map.md` 的集合内（新码须同轮补文档与映射）。

---

## 4. 最终任务拆分

> 约束：每个任务在独立 Git worktree 分支中工作，只修改「允许修改文件」；允许清单之外的任何生产代码/测试/配置/锁文件/package.json 一律禁止修改。测试命令中的文件名为任务必须新增或转正的受管测试文件（`src/**/*.test.ts`，就近放置）。所有任务完成后必须按下述统一格式回报；`git diff --stat` 只读输出，不得 `git add -A`，不得暂存/提交不属于本任务的文件。文档与 `CHANGELOG.md` 的真值由**合并执行者**在每次合并后按任务报告的「文档要点」统一落位（并行任务不得各自改同一份 CHANGELOG/契约文档，避免 worktree 冲突）。

**统一任务交付报告格式**：1. 修改文件清单（`git diff --stat` 原文）；2. 问题 ID ↔ 改动 ↔ 测试对应关系；3. 设计变更说明（实现与 §3 契约的对应、任何偏离必须先返回设计评审）；4. 新增/修改测试清单；5. 测试结果（命令 + 实际输出摘要）；6. 未解决问题/待验证项（含 source 证据行号）；7. Git diff 摘要（仅本任务允许文件，未触碰禁止文件）；8. 是否包含接口变更（无/新增可选字段/新增导出，附契约文件位置）。

---

### T0 — 接口冻结与契约基线（串行第 0 个）

- **目标**：新增只含类型/常量/纯类型校验的冻结模块，作为全部后续任务的唯一接口源；不改变任何运行时行为。
- **修复的问题 ID**：无直接 S-ID；解除 R-10 依赖循环，冻结 S-01/S-02/S-03/S-07/S-13/S-14/S-16/S-29 所依赖的接口面。
- **前置依赖**：无。
- **允许修改的文件**：`src/sync/v2/repair-contracts.ts`（新增，仅导出 §3 中的类型、`InvalidPathReason`/`ManifestReason`/`ObservationErrorClass` 常量数组与 JSDoc）；`src/sync/v2/repair-contracts.test.ts`（新增，类型与常量表测试）。
- **禁止修改的文件**：所有既有文件；`src/index.ts`、`package.json`、`package-lock.json`、任何 `*.test.ts` 既有用例、任何 docs/CHANGELOG。
- **必须遵守的接口契约**：§3 全部类型逐字落地。不得 import 任何 engine/coordinator/state 实现模块（只允许 type-only import 既有 `contracts.ts`、`view-types.ts`、`utils/env-lock.ts`），避免依赖环。
- **必须新增的测试**：`repair-contracts.test.ts`：常量表无重复/覆盖 `ManifestReason` 全部成员；用 `satisfies`/`@ts-expect-error` 断言 `LocalObjectObservation` 至少五分支、`VersionResolution` 三分支、`CancelDecision`/`TaskSettlement` 形状；`npm run arch:check` 无环。
- **测试命令**：`node --test src/sync/v2/repair-contracts.test.ts`；`npm run typecheck`。
- **验收标准**：`npm run typecheck` 0 错；新模块无运行时代码路径被加载（仅常量）；`git diff --stat` 仅 2 个新文件；后续任务无需修改本文件即可实现接口。
- **完成后报告**：按统一格式；特别注明冻结的导出符号清单与任何接口歧义（有歧义只报告，不自行改契约）。

### T1 — Git committed-tree remote truth

- **目标**：把 Git 远端唯一真值改为固定 commit OID 的 submitted tree；所有读面（`listDetailed/read/getVersion/checkIntegrity`）不再读共享工作副本；补齐 workdir 锁覆盖、崩溃残留恢复、connect 错误传播与 repoUrl 身份隔离。
- **修复的问题 ID**：S-03、S-08、S-10。
- **前置依赖**：T0。
- **允许修改的文件**：`src/sync/v2/providers/git-provider.ts`、`src/sync/v2/providers/observe-git.ts`、新增 `src/sync/v2/providers/git-remote-view.ts`（plumbing 与 pin 辅助）；测试：`src/sync/v2/providers/git-provider.test.ts`（既有可增补）、新增 `src/sync/v2/providers/git-committed-tree.test.ts`、`git-workdir-recovery.test.ts`、`git-connect-errors.test.ts`。
- **禁止修改的文件**：`github-rest-provider.ts`、`rest-provider.ts`、所有 `engine/`、`state/`、`coordinator/`、`routes/`、`index.ts`、`src/utils/workdir-lock.ts`（如锁的 readOnly 语义确需扩展，先返回设计评审，不自行改锁工具）、`observe.ts` 之外其它 provider。
- **必须遵守的接口契约**：实现 `ProviderReadPin`（`kind:'git-commit'`）和 `openRemotePin()`；provider 实例维护 `defaultPin`，写操作不移动 defaultPin；未建立 pin 时读面报 `remote-pin-unavailable` 而非回退 workdir/HEAD。`getVersion` 保持返回不透明字符串（从同一 pin tree 推导）。错误分类沿用 `classifyError` 既有可重试口径，`workdir-busy` 保持 `kind:'timeout', retryable:true, code:'workdir-busy'`。v2 专属目录清理只允许 `<syncDir>/v2/work`，不得触碰任意用户仓库；身份不符→改名隔离到 `<syncDir>/v2/work.stale-*` 后重建，需要保留的仅 v2 workdir。
- **必须新增的测试**：AUDIT-G1 转正（commit 失败后未提交工作树文件不出现在 list/read）；工作树有未提交/未追踪文件时 `listDetailed/read/getVersion/checkIntegrity` 只返回固定 pin 的 tree；origin 推进后同一轮多读仍基于同一 pin；AUDIT-G2 转正（持 workdir 锁时 listDetailed/read/getVersion/checkIntegrity 等待或以 `workdir-busy` 失败，不并发读）；`connect` 对认证/网络/merge 非快进失败明确抛错，只有空仓库才初始化；`repoUrl` 切换后旧 tree/旧对象不可读，workdir 被隔离重建；崩溃注入（batch 过程中杀子进程）后重启 `connect/openRemotePin` 清理脏文件且未提交内容永不出现在列表；二进制、空文件、symlink/gitlink 条目的 fail-closed 行为；非法 UTF-8 路径报错。
- **测试命令**：`node --test src/sync/v2/providers/git-provider.test.ts src/sync/v2/providers/git-committed-tree.test.ts src/sync/v2/providers/git-workdir-recovery.test.ts src/sync/v2/providers/git-connect-errors.test.ts src/sync/v2/providers/observe-git.test.ts`；`npm run typecheck`；`npm run typecheck:tests`。
- **验收标准**：上述测试全绿；固定 pin 下 list/read/getVersion/checkIntegrity 同源；任一读面不读工作树文件；`git log --stat` 的变更仅允许清单文件；无真实用户仓库被测试触碰（测试使用 `mkdtemp` 创建的裸远端+本地 v2 workdir）。
- **完成后报告**：统一格式 + pin/工作副本恢复流程的时序说明（含失败分支）。

### T2 — Canonical local view、`(path, hash)` 版本归属与只读路径不落盘

- **目标**：实现 `ObjectPathResolver`、`LocalObjectIndex`、`VersionCatalog`；全部写前条件改用 selection 无关的 canonical 本机事实；恢复只接受有 path 归属证据且路径合法（含保留路径拒绝）的对象；移除只读扫描的播种写盘。
- **修复的问题 ID**：S-02、S-28；假设 H1（并为 S-01/S-24/H4 提供前置 API）。
- **前置依赖**：T0。
- **允许修改的文件**：新增 `src/sync/v2/engine/object-path-resolver.ts`、`src/sync/v2/engine/local-object-index.ts`、`src/sync/v2/engine/version-catalog.ts`；`src/sync/v2/engine/local-readers.ts`、`src/sync/v2/engine/scan-scope.ts`、`src/sync/v2/engine/sources.ts`、`src/sync/v2/engine/host-restore.ts`、`src/sync/v2/engine/assemble.ts`、`src/routes/sync-v2.ts`（仅 versions/restore/snapshot 相关只读 handler）、`src/routes/sync.ts`（播种移入显式 selection 写路径）、`src/sync/v2/engine/port.ts`（仅版本源相关可选类型，如必须）；`src/index.ts`（仅 `makeSyncV2Engine`/`makeHostRestoreVersion` 调用点注入 LocalObjectIndex 依赖；不得改锁装配）；测试：新增 `local-object-index.test.ts`、`version-catalog.test.ts`、`restore-path-fence.test.ts`、`read-only-no-seed.test.ts`、`object-path-resolver.test.ts`，增补 `local-readers.test.ts`、`sources.test.ts`、`host-restore.test.ts`、`assemble.test.ts`。
- **禁止修改的文件**：`engine/executor.ts`、`engine/runtime.ts`、`state/*`、`coordinator/*`、`engine/host-run.ts`、`engine/queue-registry.ts`、`providers/*`、`routes/sync-v2.ts` 中除 versions/restore/snapshot 只读外的 handler（冲突/run/tasks 留给 T3/T4/T7）；任何写锁实现。
- **必须遵守的接口契约**：§3.1/§3.2 的判别联合与 `VersionResolution` 三分支；`LocalObjectIndex.query` 只读、selection 无关；`VersionCatalog` 只读证据视图（不新增持久化索引），证据源严格限定为已提交快照 / 带 `.done` 的 ledger tx / baseline manifest / 固定 pin 的 remote commit tree；移除 `assemble.ts` 里「任意 ledger hash 或 remote hasObject 即允许恢复」的回退；`host-restore` 恢复前校验 `(path, hash)` 归属、写入后 hash 复核并失败回滚；`/versions`、`/restore` 成功响应字段保持兼容，仅可增加可选字段。
- **必须新增的测试**：HYP-1A 转正（未选中 pluginData 文件存在时不误判为不存在、撤销计划进 `moved-on`）；任意 ledger blob hash 不能恢复到 `/tmp`、`dsh-config-manager/**`、`sync/**` 等路径（最终无文件变化、返回明确拒绝）；真实快照/ledger 中合法 `(path, hash)` 恢复成功且最终字节 hash 精确；证据源读取失败 → `undetermined` 且恢复拒绝（不把读不出当不存在）；`ENOENT` → `not-found`、`EACCES/EPERM` → `inaccessible`、`ENOTDIR`/越界 symlink → `inaccessible/invalid-path`、分区 adapter export 失败 → `scan-failed`（真实临时目录+真实 adapter 夹具）；Windows 风格路径/反斜杠/盘符/`..`/控制字符/NUL 拒绝；首启播种不再在 GET `/diff`、`/dashboard` 与只读扫描时写盘（前后对目录树/文件清单/mtime 断言无变化），仅在显式 selection 写或显式同步装配时播种；`/versions` 现有成功路径不回归。
- **测试命令**：`node --test src/sync/v2/engine/local-object-index.test.ts src/sync/v2/engine/version-catalog.test.ts src/sync/v2/engine/object-path-resolver.test.ts src/sync/v2/engine/restore-path-fence.test.ts src/sync/v2/engine/read-only-no-seed.test.ts src/sync/v2/engine/local-readers.test.ts src/sync/v2/engine/sources.test.ts src/sync/v2/engine/host-restore.test.ts src/sync/v2/engine/assemble.test.ts`；`npm run typecheck`；`npm run typecheck:tests`。
- **验收标准**：S-02/S-28/H1 测试全绿；真实文件系统测试断言最终文件字节、无多余内部写入；`VersionCatalog` 对每个证据源有正/反/损坏用例；无第二张路径表（复用既有 section 注册/adapter 根）；`git diff --stat` 仅允许清单；接口新增均在 §3 内。
- **完成后报告**：统一格式 + 证据来源/字段映射表 + 哪些旧路径/合法旧数据仍可用、哪些旧数据被明确拒绝（附原因）。

### T3 — 冲突裁决 durable intent 状态机（resolved-pending / reconcile）

- **目标**：把冲突裁决改为持久化 intent + 执行器下一轮 re-observe/reconcile；resolve 不做用户文件/远端写入；处理部分成功、崩溃、状态变化、两种选择冲突与幽灵冲突清理。
- **修复的问题 ID**：S-01、S-17、S-24；验证 H4 在 GLOBAL 协议下的行为。
- **前置依赖**：T2（LocalObjectIndex、VersionCatalog、canonical preconditions）；T0。
- **允许修改的文件**：`src/sync/v2/state/conflict-store.ts`、`src/sync/v2/state/conflict-resolution.ts`、`src/sync/v2/engine/executor.ts`（仅冲突判定、pending 消费/reconcile、`onPathConverged` 调用点与 landed 记录补充；不改一般写路径）、`src/sync/v2/engine/runtime.ts`（仅 `onPathConverged` 接线、by-group pending resolution 消费与收尾）、`src/sync/v2/view-types.ts`（仅可选响应字段/类型）、`src/routes/sync-v2.ts`（仅 `/conflict` handler）、`src/sync/v2/engine/assemble.ts`（仅向 resolver 注入 local index/observation 依赖）；测试：新增 `conflict-state-machine.test.ts`、`conflict-partial-crash.test.ts`、`conflict-multi-device.test.ts`、`conflict-convergence.test.ts`，增补 `conflict-resolution.test.ts`、`conflict-store.test.ts`、`executor.test.ts`、`runtime.test.ts`。
- **禁止修改的文件**：`task-queue.ts`、`queue-registry.ts`、`state-lock.ts`、`host-run.ts`、`lock-scope.ts`、`autosync-scheduler.ts`、`routes/sync-v2.ts` 的 run/tasks/versions handler、`landed-baseline.ts`、`runner.ts`、`providers/*`、`index.ts`。
- **必须遵守的接口契约**：§3.2 的 `StoredConflictRecordV2`/`ConflictResolutionIntent`/`PendingConflictAction`；`resolve` 只写 intent 且返回 `state:'pending'`（原字段保留）；resolve 在写门内重校 planId/record，local 侧用 `LocalObjectIndex.query` 校验当前事实，当前事实不等于记录三元组 → 409 `conflict-plan-changed`；执行器消费 pending 时按 §2.4 表执行，目标态已达成即收敛，受保护侧变化 → `superseded` 并重开 `open`；所有本机/远端/manifest 变更仍走 landed record + manifest CAS；`onPathConverged` 覆盖双方不存在分支且只在真实收敛时清记录；旧 v1 `conflicts.json` 兼容读取（默认 open），升级前原子备份 `conflicts.v1.bak`，损坏继续抛 `conflicts-corrupt`。
- **必须新增的测试**：三种 choice 在下一轮后的最终事实（本机字节、远端 provider 对象、manifest、baseline、conflict store 均一致）；双方都不存在时冲突记录清除（S-17）；本地在检测后被改/删除时 keep-local 不得套用旧记录（S-24/H4，最终文件不变或按新状态重开，记录不得被静默清除）；远端在检测后变化时 use-remote/keep-local 不得覆盖新远端；部分删除失败（本机成功/远端失败，反之亦然）保持 pending，第二轮只补未完成侧并收敛（场景 A）；远端写入成功但状态未落/进程崩溃后重跑不重复覆盖且收敛（场景 B，注入崩溃点）；裁决后本机再次变化导致 superseded 重开（场景 C）；两台设备/两个 store 并发提交同 conflictId 不同 choice：只允许一方生效，另一方下一轮重开且最终文件/远端/manifest 一致（场景 D，真实 provider 条件/CAS 夹具）；失败路径断言无额外写入（对目录树/远端清单/manifest 做写前后快照）；旧 v1 文件迁移读入/备份/损坏三类；`/conflict` 响应兼容字段与 404/409 映射。
- **测试命令**：`node --test src/sync/v2/state/conflict-resolution.test.ts src/sync/v2/state/conflict-store.test.ts src/sync/v2/engine/conflict-state-machine.test.ts src/sync/v2/engine/conflict-partial-crash.test.ts src/sync/v2/engine/conflict-multi-device.test.ts src/sync/v2/engine/conflict-convergence.test.ts src/sync/v2/engine/executor.test.ts src/sync/v2/engine/runtime.test.ts`；`npm run typecheck`；`npm run typecheck:tests`。
- **验收标准**：S-01/S-17/S-24/H4 测试全绿；resolve 不产生用户数据写入（测试断言 resolve 调用后本机文件与远端对象字节集合未变，只有冲突库 pending 变化）；所有失败路径无意外额外写入；与 T2 合并后无类型错误；旧记录迁移测试通过。
- **完成后报告**：统一格式 + 状态转换表与场景 A–D 对应测试名 + 任何对 §2.4 表的偏离（须先评审）。

### T4A — 最小锁协议：GLOBAL 注入、队列锁、ALS 可重入（不包含完整协调器/自动轮收尾）

- **目标**：建立单一 GLOBAL 获取入口与按调用链可重入；队列拥有独立跨进程队列锁；让 run host 在轮次期间真正持有 GLOBAL；首次 GET `/tasks` 的回收在 GLOBAL 内执行；队列实例创建即带锁；修复 `invalidateLoaded` 不重置 recoverySettled。
- **修复的问题 ID**：S-04（最小锁部分）、S-05、S-09（重置部分）；R-1/R-2/R-3/R-12 的协议落地。
- **前置依赖**：T0；T2 已合并（index/assemble 文件基线）。
- **允许修改的文件**：新增 `src/sync/v2/coordinator/lock-scope.ts`、`src/sync/v2/state/queue-lock.ts`（或等价队列锁模块）；`src/sync/v2/state/state-lock.ts`、`src/sync/v2/state/task-queue.ts`（仅锁守卫注入、recoverySettled 重置、队列锁接线；不做 merge/settle/cancel 语义改动）、`src/sync/v2/engine/queue-registry.ts`、`src/sync/v2/engine/host-run.ts`（仅取锁/复用调用链与锁忙结果映射）、`src/sync/v2/engine/host-restore.ts`（仅把直通 `withMutationGate` 改为由注入的 `SyncV2LockScope` 执行）、`src/index.ts`（仅注册队列锁端口、构造 LockScope、向 makeHostRestoreVersion/syncV2Run 注入并通过 queue-registry 端口注册使 `getSyncV2Queue` 从创建起带锁；不改路由表结构）；测试：新增 `lock-scope.test.ts`、`queue-lock.test.ts`、`queue-bootstrap-lock.test.ts`、`autosync-v2-lock.test.ts`，增补 `state-lock.test.ts`、`host-run.test.ts`、`host-autosync.test.ts`、`task-queue.test.ts`（仅锁相关用例）、`queue-registry` 相关测试。
- **禁止修改的文件**：`engine/assemble.ts`（由 T3 负责注入 resolver 依赖；T4A 通过 `index.ts` + `queue-registry.ts` 注册锁端口，不改 assemble；若实现确需修改 assemble，则不得与 T3 并行，改为先 T3 后 T4A）、`engine/executor.ts`、`engine/runtime.ts`、`state/conflict-*`、`routes/sync-v2.ts`、`routes/*`、`view-types.ts`、`sync/autosync-scheduler.ts`、`coordinator/host-autosync.ts`、`coordinator/run-coordinator.ts`（T4B 创建）、`providers/*`、测试中与本任务无关的既有断言。
- **必须遵守的接口契约**：§3.3 的 `SyncV2LockScope`；禁止用 `port.isHolding` 判定可重入（改用 ALS 同链比对 port+token）；GLOBAL 只来自宿主注入的 `MutationLockPort`，不得新建第二把；队列写/读自愈使用独立 queue lock，控制动作示例（直接调 `queue.cancel`/`setPaused`）不取 GLOBAL；recovery（`autoRecover`/`recover`）仅在持 GLOBAL 且同链无 active 任务时执行，否则记 deferred 并返回只读结果；`host-run.runOnce` 持有 GLOBAL 整轮（同链已持则复用），`busy` 仍只表示同进程 single-flight；GLOBAL 忙时 auto 侧返回/抛出可被 host-autosync 映射为 `skipped/mutation-locked` 的既有错误，不记失败；`host-restore.withMutationGate` 不再是直通空壳（无 scope 时才显式 fail-closed / 测试注入）。
- **必须新增的测试**：`lock-scope.test.ts`：同链嵌套复用不二次 acquire、并发另一 async 链必须真取锁（用假端口计数），stateGuard 在非持有链取锁失败/抛出；`queue-lock.test.ts`：两真实子进程（`child_process`）共享临时 syncDir 交替 enqueue/claim 无丢更新，queue lock 与 GLOBAL 可分别持有；`queue-bootstrap-lock.test.ts`：首次 GET `/tasks` 遇到残留 running 时仅持 GLOBAL 才 requeue，另一进程持 GLOBAL 时不写盘且列表正常返回，释放后下一轮 claim 自愈；`autosync-v2-lock.test.ts`：REPRO-1 转正（v2 自动轮 acquire 次数 ≥1），持锁期间第二进程轮次不写任何文件；`state-lock.test.ts` 验证同进程另一请求不再借 `isHolding` 绕过；`host-run` 测试同进程并发 runOnce 仍回 busy；`host-autosync` 测试既有 locked → skipped 映射不回归；`task-queue.test.ts` 验证 `invalidateLoaded` 后 recoverySettled 复位并可再次回收（S-09 单元层面）。
- **测试命令**：`node --test src/sync/v2/coordinator/lock-scope.test.ts src/sync/v2/state/queue-lock.test.ts src/sync/v2/state/state-lock.test.ts src/sync/v2/engine/queue-bootstrap-lock.test.ts src/sync/v2/engine/autosync-v2-lock.test.ts src/sync/v2/engine/host-run.test.ts src/sync/v2/coordinator/host-autosync.test.ts src/sync/v2/state/task-queue.test.ts`；`npm run typecheck`；`npm run typecheck:tests`。
- **验收标准**：S-04（自动轮确实持 GLOBAL）、S-05（首开队列读/写/回收均有锁）测试转正；同机两进程互斥实测通过；锁忙侧零写入；生产装配不再出现「先无锁创建后补挂」的唯一路径；`git diff --stat` 仅允许清单；未提前修改队列合并/结算语义（那属于 T5）。
- **完成后报告**：统一格式 + 锁获取/释放时序（含同链复用与跨进程失败路径）+ 所有调用点是否仍有直通 gate。

### T4B — 完整 RunCoordinator：统一调度、取消范围、队列恢复与重载

- **目标**：在 T4A 之上建立唯一 RunCoordinator：统一手动/自动入口、single-flight、`requestCancel` 精准取消与跨进程 `cancelRequestedAt`、commit window 语义、加载重载后的恢复、`/tasks` 路由不再无条件 abort。
- **修复的问题 ID**：S-04（完整入口统一）、S-05（路由队列由协调器提供）、S-09（重载后回收）、S-13；S-16 的取消侧（结算隔离在 T5 完成）。
- **前置依赖**：T3、T4A（两者都已合并；本任务不与其并行）。
- **允许修改的文件**：新增 `src/sync/v2/coordinator/run-coordinator.ts`；`src/sync/v2/coordinator/lock-scope.ts`（仅扩展需用方法）、`src/sync/v2/engine/host-run.ts`、`src/sync/v2/engine/queue-registry.ts`、`src/sync/v2/state/task-queue.ts`（新增 `cancelRequestedAt` 持久字段、`requestCancel` 队列语义、重载后回收接口；不实现 settle/merge 语义）、`src/sync/v2/engine/runtime.ts`（仅 active task 绑定/取消检查点/commit boundary 回调）、`src/sync/v2/engine/runner.ts`（仅 active task 通知/取消检查点）、`src/routes/sync-v2.ts`（仅 `/tasks` handler）、`src/sync/v2/engine/assemble.ts`（仅协调器注入/参数类型）、`src/index.ts`（接线协调器到 routes/run host；不改变其它模块所有权）；测试：新增 `cancel-scope.test.ts`、`queue-recovery-multiprocess.test.ts`、`coordinator-commit-cancel.test.ts`，增补 `audit` 对应新增/转正用例、`routes` 测试、`host-run.test.ts`。
- **禁止修改的文件**：`state/conflict-*`、`engine/executor.ts`（除 runtime 调用的回调约定外由 T5 改）、`engine/landed-baseline.ts`、`coordinator/host-autosync.ts`、`sync/autosync-scheduler.ts`、`providers/*`、`routes/sync-v2.ts` 中 run/conflict/versions handler。
- **必须遵守的接口契约**：§3.4/§3.5 的 `RunCoordinator`、`RunOutcome`、`CancelDecision`、`TaskSettlement` 形状；`requestCancel` 对不存在任务回 404 且**绝不**触发 abort/写队列；取消 queued/paused 只改队列状态；取消 running 且是当前进程 active 任务才发对应 AbortSignal（不是轮级无差别 abort）；非本进程 active 的 running 只写 `cancelRequestedAt` 返回 `cancel-requested`；commit boundary 采用 §2.6 同步 `enterCommit()`；`pause/resume` 仅允许 queued，非 queued 回既有 `task-state` 错误语义；`/tasks` 响应结构保持兼容（可加可选字段），`/run` 行为保持 manual gate→队列→runOnce。
- **必须新增的测试**：REPRO-2 转正（cancel 不存在任务返回 404、当前轮 active task 未被 abort、其最终成功）；cancel queued/paused 不影响另一 active 任务；两个真实进程共享 syncDir：A 进程持 GLOBAL 跑长任务，B 进程 POST cancel 同一 taskId → B 得到 `cancel-requested`（或按状态明确语义），A 在下一对象边界停止领新对象、任务最终 `cancelled`、无残留 running；cancel 在 commit 前到达 → 不提交 manifest/不推远端，任务 cancelled；在 commit boundary 后到达 → 任务完成任务 succeeded、返回 too-late、无任务被误记未执行；两个真实进程/重载：长驻实例 reload 后能回收另一崩溃实例的 running 任务（需先持 GLOBAL），另一活实例持锁时不回收；首次 GET `/tasks` 触发回收时持锁（与 T4A 用例衔接）；提交失败/取消组合下无 pending 队列快照损坏；队列控制动作仅持 queue lock 的测试。
- **测试命令**：`node --test src/sync/v2/coordinator/cancel-scope.test.ts src/sync/v2/coordinator/queue-recovery-multiprocess.test.ts src/sync/v2/coordinator/coordinator-commit-cancel.test.ts src/sync/v2/engine/host-run.test.ts src/sync/v2/engine/runtime.test.ts src/sync/v2/state/task-queue.test.ts`；`npm run typecheck`；`npm run typecheck:tests`。
- **验收标准**：S-13 测试转正；S-04/S-05/S-09 跨进程验收通过；任何 cancel 不影响不相关任务；commit 前后取消语义符合 §2.6；无永久 running；GET `/tasks` 在锁忙时不写盘；`git diff --stat` 仅允许清单。
- **完成后报告**：统一格式 + 取消时序/commit boundary 测试对照表 + 跨进程状态转换证据。

### T5 — Runtime / 任务生命周期收尾、意图幂等键、`RemoteMutationSet`

- **目标**：实现意图级幂等与合并规则、幂等 `settle` 与延迟结算隔离、无变化轮零写 manifest/generation、基于 landed 的远端变更集、分区摘要由写前扫描+landed 投影、v2 自动轮统一 scheduler 收尾、每轮单一 ObservationHandle（manifest/CAS 期望同源）。
- **修复的问题 ID**：S-07、S-14、S-15、S-16、S-18；并接 R-8/R-9。
- **前置依赖**：T3、T4B（均已合并）。
- **允许修改的文件**：`src/sync/v2/engine/runtime.ts`、`src/sync/v2/engine/executor.ts`（仅 landed 记录/摘要输入所需的最小补充）、`src/sync/v2/engine/runner.ts`、`src/sync/v2/state/task-queue.ts`、`src/sync/v2/engine/landed-baseline.ts`、`src/sync/v2/coordinator/host-autosync.ts`、`src/sync/autosync-scheduler.ts`、`src/sync/v2/engine/port.ts`（仅响应/结果可选字段）、`src/routes/sync-v2.ts`（仅 `/run` 响应可选字段/报告映射，如有必要）、`src/sync/v2/engine/assemble.ts`（仅 handle/依赖装配）、`src/sync/v2/repair-contracts.ts` 禁止改动（如需新增先走设计评审）；测试：新增 `noop-round.test.ts`、`remote-mutation-set.test.ts`、`section-digest-projection.test.ts`、`enqueue-merge.test.ts`、`finalize-isolation.test.ts`、`v2-autosync-round.test.ts`，增补 `task-queue.test.ts`、`runner.test.ts`、`runtime.test.ts`、`executor.test.ts`、`landed-baseline.test.ts`、`autosync.test.ts`/`host-autosync.test.ts`。
- **禁止修改的文件**：`state/conflict-*`、`coordinator/run-coordinator.ts`、`coordinator/lock-scope.ts`、`state/state-lock.ts`、`routes/sync-v2.ts` 的 run 之外的 handler、`providers/*`、`host-diff.ts`、`diff-source.ts`（T6/T7 负责）、`security/*`。
- **必须遵守的接口契约**：§3.5/§3.6；意图键 `sync:group:provider:section:triggerClass:direction`；合并规则四态（running 不改；queued 可调度合并；auto 不吞 paused/backoff；manual 清 barrier）；`settle` 幂等且未知任务不抛；`RemoteMutationSet` 纯函数可由 landed+observed+baseline 推导；`manifestRequired=false` 时零远端写、零 manifest 写、零 flush、零 baseline 写；generation 只在远端清单实际提交时 +1；本地 baseline 只在有收敛变化/摘要变化时写；section digest 从写前扫描条目+landed 投影得到（不使用写前 cached digest 作为最终值）；每轮每 group 只建一次 handle（`ObservationHandle(kind:'sync-round')`），manifest CAS 期望值来自该 handle 且重试只重观测不换 committed/baseline；deferred 任务逐个 `settle` 并隔离异常，原始错误优先，finally 兜底无永久 running；v2 自动轮不再提前绕开 scheduler 收尾。
- **必须新增的测试**：AUDIT-noop 转正（双向无变化轮远端 writes=0、manifest 字节/mtime/hash 不变、generation 不变、baseline 不变、Git 无新 commit）；单侧 pull 后 final digest 与按最终文件重算一致；merge 写入后 digest/ baseline 与最终对象一致（S-18）；REPRO-3 转正：手动意图不被 paused/backoff 吞；running 任务 payload/attempts 不被二次 enqueue 修改；同键可调度合并；不同意图键不合并；settle 幂等（重复 complete/fail/cancel 不写第二条 journal、不抛 task-state）；deferred 多任务收尾中一个清理抛错不中断其它且原始错误为主错误；取消/提交失败后无残留 running，queue JSON 与磁盘一致；v2 自动轮失败/partial 后 history/nextAttemptAt/连续失败计数/重试定时正确（与 v1 口径断言）；每轮多任务共享同一 ObservationHandle 的测试（pin/manifestHash 只取一次）；`RemoteMutationSet` 分类表逐行单测（push/removed-remote/merged/pulled/removed-local/in-sync/skipped/both-null/metadata-only/bootstrap）。
- **测试命令**：`node --test src/sync/v2/engine/noop-round.test.ts src/sync/v2/engine/remote-mutation-set.test.ts src/sync/v2/engine/section-digest-projection.test.ts src/sync/v2/engine/enqueue-merge.test.ts src/sync/v2/engine/finalize-isolation.test.ts src/sync/v2/coordinator/v2-autosync-round.test.ts src/sync/v2/state/task-queue.test.ts src/sync/v2/engine/runner.test.ts src/sync/v2/engine/runtime.test.ts src/sync/v2/engine/executor.test.ts src/sync/v2/engine/landed-baseline.test.ts src/sync/v2/coordinator/autosync.test.ts src/sync/v2/coordinator/host-autosync.test.ts`；`npm run typecheck`；`npm run typecheck:tests`。
- **验收标准**：S-07/S-14/S-15/S-16/S-18 全部转正；最终队列 JSON / manifest generation / baseline / 磁盘文件四方一致；无变化轮最终远端与本地状态字节级不变；原始错误保留；`check:all` 可在阶段门统一跑，不提前重复跑全量。
- **完成后报告**：统一格式 + `RemoteMutationSet` 分类表→测试名映射 + 无变化轮前后文件/远端快照对比。

### T6 — 加密能力判定、凭据指纹与观测错误分类

- **目标**：区分加密/解密能力，decrypt-only 可拉取但拒绝需要重加密的写；run host runtime 指纹包含凭据值变化（仅内存不可逆摘要）并触发重建；观测层保留 auth/permission 等结构化错误分类；消除 `makeLazySyncV2Groups` 第二套无失效策略的 runtime 缓存。
- **修复的问题 ID**：S-06、S-11；假设 H3。
- **前置依赖**：T5（host-run/runtime/protocol 基线）；T4B（锁/协调器）。
- **允许修改的文件**：`src/sync/v2/engine/host-diff.ts`、`src/sync/v2/engine/host-run.ts`、`src/sync/v2/engine/runtime.ts`、`src/sync/v2/providers/observe.ts`、`src/sync/transport.ts`（仅错误映射）、`src/sync/v2/coordinator/safety-gate.ts`、`src/sync/v2/engine/port.ts`（仅观测错误/分类字段）、`src/routes/sync.ts`（仅凭据写入后的失效/重置调用，如需要）、`src/index.ts`（移除/替换 `makeLazySyncV2Groups` 注入）、`src/sync/v2/engine/assemble.ts`（仅删除/切换 groups 注入）；测试：新增 `decrypt-only.test.ts`、`observation-error-map.test.ts`、`password-change-rebuild.test.ts`（转正 HYP-3 两分支），增补 `host-run.test.ts`、`runtime.test.ts`、`observe.test.ts`、`host-diff.test.ts`。
- **禁止修改的文件**：`providers/git-provider.ts`、`providers/github-rest-provider.ts`、`providers/webdav-provider.ts`/`chunked-provider.ts`/`gist-provider.ts`/`xml.ts`/`http.ts`/`rest-provider.ts`（T8/T9 领域）、`state/*`、`diff-source.ts`、`snapshot-objects.ts`、`routes/sync-v2.ts`（T7）。
- **必须遵守的接口契约**：§3.8 的观测错误分类；加密模式必须由 `{ENCRYPT, DECRYPT}` 槽位与远端事实联合判定，`undetermined` 对写方向 fail-closed；decrypt-only 仅允许 pull 方向读取/解密，push/bidirectional 在进入执行前拒绝且零远端/本机写入；任何凭据值不进入日志、配置、错误、响应、落盘；指纹使用域分隔的 SHA-256（含槽位名与值）且仅保存在内存；凭据变化（同槽位 A→B 与无→有/有→无）都使 runtime 失效重建；观测错误映射不得把 401/403 折成 `corrupt/unparsable`；`makeLazySyncV2Groups` 若无生产用途则从生产接线删除（测试可保留显式注入），所有 runtime 只经协调器/同一工厂。
- **必须新增的测试**：HYP-3 转正（同 ENCRYPT 槽位密码 A→B 后 provider/cipher 构建次数/代表实例变化符合预期，并用新密钥实际解密/加密一次）；encrypted 配置从无到有/有到无均重建；decrypt-only：加密远端 pull 可成功且本机最终字节正确，push/bidirectional 在零写入下被明确拒绝；ENCRYPT 与双槽位既有行为不回归；401/403 观测错误保持 auth/permission 且不显示为 corrupt；指纹/密码不出现在任何日志捕获/错误字符串/落盘文件（测试对内存日志与临时目录做扫描）；删除/切换 `makeLazySyncV2Groups` 后无第二 runtime 缓存（测试断言 runtime 工厂只经协调器创建）。
- **测试命令**：`node --test src/sync/v2/engine/decrypt-only.test.ts src/sync/v2/engine/observation-error-map.test.ts src/sync/v2/engine/password-change-rebuild.test.ts src/sync/v2/engine/host-run.test.ts src/sync/v2/engine/runtime.test.ts src/sync/v2/providers/observe.test.ts src/sync/v2/engine/host-diff.test.ts`；`npm run typecheck`；`npm run typecheck:tests`。
- **验收标准**：S-06/S-11/H3 测试全绿；decrypt-only 最终远端不被明文写入；改密后新 key 生效；凭据零泄露扫描通过；生产 runtime 创建路径唯一。
- **完成后报告**：统一格式 + 加密判定表（槽位/远端事实→模式→允许方向）+ 失效触发点清单。

### T7 — Diff 观测句柄、缓存上界、路由参数与错误出口脱敏

- **目标**：用一次性 `ObservationHandle` 隔离并发 `observe/preview`；有界 TTL/LRU 替代 `lastByGroup` 无界缓存；路由参数严格校验；`/snapshot-objects` 与错误出口只回机器码/脱敏文本。
- **修复的问题 ID**：S-29、S-30、S-31；假设 H2。
- **前置依赖**：T5（端口/handle 基础）；T6（host-diff/port 已合并）。
- **允许修改的文件**：`src/sync/v2/engine/diff-source.ts`、`src/sync/v2/engine/host-diff.ts`、`src/sync/v2/engine/port.ts`、`src/routes/sync-v2.ts`（diff/snapshot-objects/versions 参数与错误出口及相关 handler）、`src/sync/v2/engine/snapshot-objects.ts`（错误 detail 出口）；测试：新增 `diff-handle-isolation.test.ts`、`snapshot-detail-redaction.test.ts`、`route-param-bounds.test.ts`，增补 `diff-source.test.ts`、`host-diff.test.ts`、`port.test.ts`、`host-diff`/routes 既有测试。
- **禁止修改的文件**：`engine/runtime.ts`、`engine/executor.ts`、`coordinator/safety-gate.ts`、`security/*`、`state/*`、`providers/*`、`engine/host-run.ts`、`index.ts`。
- **必须遵守的接口契约**：§2.8/§3.7：`observe` 返回 handle，`preview(handle)` 只接受该 handle、一次性消费；按 `(handleId)` 而非 `groupId` 查找；未知/过期/重复使用返回明确错误；句柄表有界（条数+TTL）；安全门与 preview 使用同一 handle/view；`/diff`、`/snapshot-objects` 响应信封与成功字段保持兼容；`/versions` 使用严格整数解析并设合理上界（如 1..200，具体按端口上界），非法/超限返回 4xx 标准信封；`/run` 的 `maxTasks` 设上界（与端口/默认范围一致），非法值 400；sections 去重/拒绝重复或空值；错误 detail 不得含绝对路径、堆栈、凭据、内部错误原文（仅机器码/已脱敏摘要）。
- **必须新增的测试**：HYP-2 转正（并发两个同 groupId `previewDiff`/observe+preview，B 的 preview 只能看到 B 的观测，A/B 结果互不串台；安全门与 preview 看到同一 handle）；使用过的/伪造的/过期的 handle 被拒绝；连续大量不同 groupId 请求后缓存条数与内存有界（淘汰旧条目）；GET/POST 只读路径不写盘；`/versions?limit=abc`、`limit=0`、`limit=9999`、`/run maxTasks=0/1e9/小数/字符串` 等返回 4xx；`/snapshot-objects` 注入含绝对路径/内部异常的错误时响应不含路径与敏感 detail（测试扫描响应文本）；`/diff` 参数 `groupId` 非法类型/空白被拒绝且不触发扫描。
- **测试命令**：`node --test src/sync/v2/engine/diff-handle-isolation.test.ts src/sync/v2/engine/snapshot-detail-redaction.test.ts src/sync/v2/engine/route-param-bounds.test.ts src/sync/v2/engine/diff-source.test.ts src/sync/v2/engine/host-diff.test.ts src/sync/v2/engine/port.test.ts`；`npm run typecheck`；`npm run typecheck:tests`。
- **验收标准**：S-29/S-30/S-31/H2 测试全绿；并发 diff 压测无跨请求结果（最终 diff 条目归属断言）；缓存有界；畸形参数 4xx；错误响应无绝对路径/内部原文；`/diff`、`/versions` 成功响应结构向后兼容。
- **完成后报告**：统一格式 + handle 生命周期/缓存淘汰参数 + 路由参数上界表。

### T8 — GitHub REST provider correctness（保持未接入）

- **目标**：修复目录列举只取直接子项/跳过 `dir` 与非空目录被报 `ok([])`；修复 `remove` 把损坏/非对象元数据当不存在并假成功的问题；不得改变 provider 接入状态。
- **修复的问题 ID**：S-12、S-19。
- **前置依赖**：T0（可直接按 §3 类型实现；无运行时代码依赖）。
- **允许修改的文件**：`src/sync/v2/providers/github-rest-provider.ts`；测试：`src/sync/v2/providers/github-rest-provider.test.ts`（增补）、新增 `github-rest-list.test.ts`、`github-rest-remove.test.ts`。
- **禁止修改的文件**：`provider-factory.ts`、`runtime.ts`、`assemble.ts`、`index.ts`、`providers/http.ts`、`providers/rest-provider.ts`、所有其它 provider/engine/state/routes。
- **必须遵守的接口契约**：`SyncProvider` 既有返回形状不变；列举必须完整或明确报 corrupt（不得 `ok([])` 假阴性）；remove 仅 404/明确缺失可成功；元数据损坏/非对象/非 JSON 抛协议/损坏错误且不发 DELETE；条件删除（ifMatch 等）语义保持既有 409/412 映射；HTTP 请求经现有 `http.ts` 栈，不自行新造网络层；不得在生产 runtime 注册该 provider。
- **必须新增的测试**：AUDIT-H1 转正（多级目录/树递归完整列举，覆盖子目录对象）；截断响应/超限/分页未完成 → corrupt（不得 ok([])）；AUDIT-H2 转正（元数据损坏/非对象 → 抛错且无 DELETE 请求；注入假 HTTP 记录请求）；404 幂等成功；条件删冲突保持 409/412；空目录/不存在的对象根语义（missing vs ok([])）不混淆。
- **测试命令**：`node --test src/sync/v2/providers/github-rest-provider.test.ts src/sync/v2/providers/github-rest-list.test.ts src/sync/v2/providers/github-rest-remove.test.ts`；`npm run typecheck`；`npm run typecheck:tests`。
- **验收标准**：S-12/S-19 场景测试全绿；最终列举结果与假服务真实树完全一致；remove 无假成功；`provider-factory`/runtime 未被改动（仍未接入）。
- **完成后报告**：统一格式 + GitHub API 路径/分页/限流错误映射表。

### T9 — Provider 边界加固（XML/WebDAV/chunked/Gist/HTTP 重定向）

- **目标**：XML 数字实体越界校验；WebDAV `keyOfHref` 拒绝解码后的 `.`/`..`/含 `/` 段并做最终 URL 前缀检查；chunked 域命名用完整 id 的稳定定长哈希避免前缀截断碰撞（兼容旧格式）；Gist 严格 base64 校验；HTTP 跨域重定向剥离全部敏感头（含 REST 自定义认证头）。
- **修复的问题 ID**：S-20、S-21、S-22、S-26、S-27。
- **前置依赖**：T0；与 T1/T8 文件互斥，可并行。
- **允许修改的文件**：`src/sync/v2/providers/xml.ts`、`src/sync/v2/providers/webdav-provider.ts`、`src/sync/v2/providers/chunked-provider.ts`、`src/sync/v2/providers/gist-provider.ts`、`src/sync/v2/providers/http.ts`、`src/sync/v2/providers/rest-provider.ts`；测试：`xml.test.ts`、`webdav-provider.test.ts`、`chunked-provider.test.ts`、`gist-provider.test.ts`、`http.test.ts`、`rest-provider.test.ts`（上述既有可增补）；新增 `provider-edge-hardening.test.ts`（可选用例集中处，或按文件分散）。
- **禁止修改的文件**：`git-provider.ts`（T1）、`github-rest-provider.ts`（T8）、`provider-capability.test.ts` 之外未列出的 provider、`engine/*`、`state/*`、`routes/*`、`index.ts`、`provider-factory.ts`（接入顺序不变）。
- **必须遵守的接口契约**：各 provider 既有导出签名与对象布局兼容；XML 解码对非法码点/越界实体返回结构化解析错误（不得裸 RangeError）；WebDAV 对象 key 规范化保持旧合法 key 兼容；分块域命名迁移需有旧格式读取兼容（新写入用新映射且稳定，旧数据仍可读）；Gist base64 非法立即报错；HTTP 重定向跨 origin 时只转发白名单头（剔除 authorization/cookie/proxy-authorization 及调用方 `extraHeaders` 中所有敏感鉴权头），最终请求 URL 必须仍满足 provider 允许的来源，重定向循环/次数有上限。
- **必须新增的测试**：AUDIT-X1 转正（越界十进制/十六进制数字实体/孤立代理项 → 明确错误无 RangeError）；WebDAV 恶意 `href`（`..%2F`、`%2e%2e`、编码斜杠、`file:`/跨域 URL）被拒绝且最终请求 URL 不超过基地址；超长 `provider.id#digest` 域段稳定不碰撞（两个仅前缀不同的长 id 产生不同域）；旧分块域命名兼容读取；Gist 非法 base64（空白/非法字符/错误 pad）拒绝；跨域 301/302/303/307/308 下 authorization/cookie/proxy-authorization/自定义 `X-Auth` 等全部不出现于目标请求，同源重定向合法鉴权流仍工作。
- **测试命令**：`node --test src/sync/v2/providers/xml.test.ts src/sync/v2/providers/webdav-provider.test.ts src/sync/v2/providers/chunked-provider.test.ts src/sync/v2/providers/gist-provider.test.ts src/sync/v2/providers/http.test.ts src/sync/v2/providers/rest-provider.test.ts`；`npm run typecheck`；`npm run typecheck:tests`。
- **验收标准**：S-20/S-21/S-22/S-26/S-27 测试全绿；安全性质测试（最终请求头/最终 URL）通过；未接入 provider 行为变化不影响当前生产路径；`git diff --stat` 仅允许清单。
- **完成后报告**：统一格式 + 每项加固的输入边界/错误码/兼容迁移说明。

### T10 — State-store 损坏语义与队列快照/journal 顺序

- **目标**：损坏的 `unlanded.json` 不得被当空台账重写覆盖；任务队列 `writeSnapshot` 先成功后清 journal 失败不得出现「报错但状态已生效」的不一致，调整顺序或引入可重放恢复并让调用方错误语义与最终磁盘状态一致。
- **修复的问题 ID**：S-23、S-25。
- **前置依赖**：T5（task-queue 已合并）。
- **允许修改的文件**：`src/sync/v2/state/unlanded-store.ts`、`src/sync/v2/state/task-queue.ts`；测试：新增 `unlanded-corrupt.test.ts`、`queue-snapshot-journal.test.ts`，增补 `unlanded-store.test.ts`、`task-queue.test.ts`、`task-queue-writepoints.test.ts`。
- **禁止修改的文件**：`engine/*`、`coordinator/*`、`state/conflict-*`、`state/ledger.ts`、`state/state-lock.ts`、`routes/*`、`index.ts`。
- **必须遵守的接口契约**：`unlanded-store` 损坏时保留原文件并抛带码错误（沿用 `state-corrupt` 既有语义族；不得静默清空/新建覆盖）；调用方（runtime）捕获策略不得让错误静默消失（T5 已有 finally 处理，本任务不得改 runtime）；`writeSnapshot`/journal 清理失败时，最终可重放状态必须与调用方观察一致：要么先成功清 journal 再返回成功，要么 snapshot 写失败/清 journal 失败按「未提交」处理并保证重开可恢复；不能出现调用方收到异常但内存/磁盘已变成新状态且无补偿；崩溃恢复测试覆盖 snapshot 与 journal 两文件各种半写组合。
- **必须新增的测试**：损坏 `unlanded.json`（非法 JSON、schema 错、字段类型错）调用 `recordRound`/读取不覆盖原文件、抛错可诊断、原字节保留；正常 unlanded 写入/回放不回归；队列 snapshot 成功但清 journal 失败/崩溃（故障注入）后重启恢复出相同任务集，无丢任务/无重复终态；snapshot 写失败时调用方收到失败且磁盘不出现仅内存有的状态；journal 压缩顺序调整后 `list/claim` 状态与磁盘一致；`task-queue-writepoints` 既有断言的写点集合按新顺序同步（如契约变更须走评审）。
- **测试命令**：`node --test src/sync/v2/state/unlanded-corrupt.test.ts src/sync/v2/state/queue-snapshot-journal.test.ts src/sync/v2/state/unlanded-store.test.ts src/sync/v2/state/task-queue.test.ts src/sync/v2/state/task-queue-writepoints.test.ts`；`npm run typecheck`；`npm run typecheck:tests`。
- **验收标准**：S-23/S-25 测试全绿；损坏文件字节保留且错误显性；队列崩溃恢复无丢任务/无永久重复执行；错误返回与盘面一致；仅允许清单文件变更。
- **完成后报告**：统一格式 + 两文件中失败点矩阵（哪一步失败→盘面状态→重开后结果→调用方错误语义）。

### T11 — 完整性门与自动同步安全 API 接线（或删除）

- **目标**：为加密通道提交前建立真实完整性校验入口（`checkIntegrity` + `evaluateIntegrityGate`，`unsupported` 不得通过），并决定 `createAutosyncController` 是接入唯一调度入口还是删除；消除零调用的「假安全面」。
- **修复的问题 ID**：S-32。
- **前置依赖**：T5（runtime 最终化）、T6（加密/观测）、T7（若需使用 handle，已合并；本任务不修改 diff 句柄代码）。
- **允许修改的文件**：`src/sync/v2/coordinator/safety-gate.ts`、`src/sync/v2/security/provider-stack.ts`（仅暴露/接入完整性检查所需方法，不改加密/分块层语义）、`src/sync/v2/engine/runtime.ts`（仅 manifest 提交前的完整性门前置校验与失败结算）、`src/sync/v2/coordinator/autosync.ts`、`src/sync/v2/engine/port.ts`（仅必要类型导出）、`src/index.ts`（接线或删除控制器引用）、`src/sync/v2/engine/assemble.ts`（仅依赖装配）；测试：新增 `integrity-gate.test.ts`、`autosync-controller-wiring.test.ts`，增补 `safety-gate.test.ts`、`provider-stack.test.ts`、`runtime.test.ts`。
- **禁止修改的文件**：`state/*`、`providers/*`（除 provider 抽象类型若必须先在评审确认，不允许改具体 provider 实现）、`engine/executor.ts`、`engine/host-diff.ts`、`engine/diff-source.ts`、`routes/sync-v2.ts`、`security/keyring.ts`/`sealed-blob.ts`/`encrypted-provider.ts` 行为。
- **必须遵守的接口契约**：校验发生在**远端清单 CAS 之前**（明文通道不误触发；加密通道对相关远端对象执行 `provider.checkIntegrity` 并由 `evaluateIntegrityGate` 判定，`ok` 才可继续，`mismatch`/`missing`/`unsupported` 均拒绝提交）；失败时零远端 manifest 变化、零 baseline 推进、deferred 任务按原错误 settle；完整性校验不得把密码/明文写入日志；`createAutosyncController` 若保留必须成为唯一调度入口的一部分并被生产装配调用，若删除则同步删除/调整所有引用与测试（不允许只删生产引用留死代码，或保留无调用者 API）；既有 safety-gate 单元测试语义不回归。
- **必须新增的测试**：注入 provider/stack 文件完整性结果 `ok` → 提交成功且最终 manifest/远端对象正常；`mismatch`/`missing`/`unsupported`（每种）→ 零远端 manifest 写入、baseline 不变、任务失败错误码正确、重试符合分类；无加密通道/无密文对象时不调用或 gate 通过且不误伤；加密通道至少一条生产路径确实执行 gate（观察调用记录/注入 spy 以生产 runtime 装配验证，不只看单测直调）；`createAutosyncController` 决定后的接线测试（保留→生产入口调用；删除→相关测试/导出清理且 typecheck 通过）；完整性失败路径断言没有额外写入。
- **测试命令**：`node --test src/sync/v2/engine/integrity-gate.test.ts src/sync/v2/coordinator/autosync-controller-wiring.test.ts src/sync/v2/coordinator/safety-gate.test.ts src/sync/v2/security/provider-stack.test.ts src/sync/v2/engine/runtime.test.ts`；`npm run typecheck`；`npm run typecheck:tests`。
- **验收标准**：S-32 关闭：至少一个生产路径调用完整性校验，且不存在零调用的安全门/控制器；注入失败时最终远端/基线不变；删除方案下引用清零；仅允许清单内文件变化。
- **完成后报告**：统一格式 + 完整性门调用点/失败结算流程图 + 对 `createAutosyncController` 的最终处置。

---

## 5. 最终依赖图、并行矩阵、文件冲突矩阵、接口冻结与合并顺序

### A. 任务依赖 DAG（真实依赖，不是合并顺序）

```mermaid
flowchart TD
  T0[T0 接口冻结]
  T1[T1 Git committed-tree 真值]
  T2[T2 LocalObjectIndex / VersionCatalog / 路径围栏]
  T8[T8 GitHub REST 正确性]
  T9[T9 Provider 边界加固]
  T3[T3 冲突裁决状态机]
  T4A[T4A 最小锁协议 / 队列锁 / ALS]
  T4B[T4B RunCoordinator / 取消 / 恢复]
  T5[T5 任务生命周期 / RemoteMutationSet]
  T6[T6 加密能力 / 凭据指纹 / 观测错误]
  T7[T7 Diff 句柄 / 缓存 / 路由卫生]
  T10[T10 State-store 损坏 / 队列顺序]
  T11[T11 完整性门与安全 API 接线]

  T0 --> T1
  T0 --> T2
  T0 --> T8
  T0 --> T9
  T2 --> T3
  T2 --> T4A
  T3 --> T4B
  T4A --> T4B
  T3 --> T5
  T4B --> T5
  T5 --> T6
  T5 --> T7
  T5 --> T10
  T5 --> T11
  T6 --> T7
  T6 --> T11
  T7 --> T11
```

说明：

- 原设计的 T3↔T4 循环已被拆解：**T4A 不依赖 T3**（只动锁/队列/宿主接线，不改 conflict/runtime 语义）；T3 不依赖 T4A（只依赖 T2 的 LocalObjectIndex）；两者可并行；T4B 才同时依赖 T3 与 T4A。
- T1、T2、T8、T9 无相互依赖（文件互斥），全部只依赖 T0。
- T5 必须晚于 T3、T4B（runtime/task-queue 的合并顺序）。

### B. 并行执行矩阵

| 波次 | 可并行任务 | 前置波次 | 并行理由（文件互斥） |
|---|---|---|---|
| W0 | T0（串行） | — | 只创建 `repair-contracts.ts` 与测试 |
| W1 | **T1 ∥ T2 ∥ T8 ∥ T9** | W0 | T1 仅 git provider；T2 仅 engine/routes versions-restore/sync-seed；T8 仅 github-rest-provider；T9 仅 xml/webdav/chunked/gist/http/rest-provider；无共享文件 |
| W2 | **T3 ∥ T4A** | T2 合并；W1 其余已合并 | T3：conflict-*/executor/runtime/routes conflict/view-types/assemble；T4A：lock-scope/state-lock/queue-lock/queue-registry/host-run/host-restore/index/assemble?（T4A 不改 assemble，改 index 注册队列锁端口）；无共享文件。若实施时发现必须改同一文件（如 assemble.ts），按规则不并行，先合 T3 再合 T4A |
| W3 | T4B（串行） | W2 全部合并 | 同时依赖 T3 与 T4A |
| W4 | T5（串行） | W3/W2 合并 | 依赖 T3/T4B |
| W5 | **T6 ∥ T10** | W4 | T6：host-diff/host-run/runtime/observe/transport/safety-gate/port/index/assemble/routes sync.ts；T10：unlanded-store/task-queue 及测试；无共享文件 |
| W6 | **T7 ∥ T11** | W5 全部合并 | T7：diff-source/host-diff/port/routes-sync-v2/snapshot-objects；T11：safety-gate/provider-stack/runtime/autosync/index/assemble；无共享文件。若 T11 需要 port 类型变更，则降级为先 T7 后 T11 |
| W7 | —（合并执行者统一验证与文档落位） | W6 | 不再开新代码任务 |

> 每一波结束由合并执行者在集成分支上按依赖顺序合并；同一波内先合任务按「合并顺序」固定。下游任务必须从包含其全部前置已合并的集成分支新建自己的 worktree，不得从其他任务的分支拉基线。

### C. 文件冲突矩阵（核心/共享文件 → 修改任务，串行合并）

| 文件 | 修改任务（按合并顺序） | 并行冲突规则 |
|---|---|---|
| `src/sync/v2/repair-contracts.ts` | T0 | T0 之后冻结，后续任务只读；任何改契约须先回设计评审 |
| `src/sync/v2/providers/git-provider.ts` / `observe-git.ts` | T1 | 仅 T1 改；T9 禁止改 git-provider |
| `src/sync/v2/providers/xml.ts`、`webdav-provider.ts`、`chunked-provider.ts`、`gist-provider.ts`、`http.ts`、`rest-provider.ts` | T9 | 仅 T9 改；与 T1/T8 可并行（文件集不交） |
| `src/sync/v2/providers/github-rest-provider.ts` | T8 | 仅 T8 改；不得改 provider-factory/runtime |
| `src/sync/v2/engine/local-readers.ts`、`scan-scope.ts`、`sources.ts`、`host-restore.ts`、`assemble.ts` | T2，随后 T3（assemble 注入 resolver/local index 依赖）、T4A（仅 `host-restore.ts` 的锁 scope 与 `index.ts`/`queue-registry.ts` 端口注册；不改 assemble）、T5（如需要）、T6（仅删除 groups 注入）、T7（port）、T11（如有依赖） | 每个后续任务在合并时基于最新集成分支 rebase；并行的 T3/T4A 不得同时改 `assemble.ts`——本矩阵安排 T4A 不动 assemble；若实现必须改 `assemble.ts` 则改为先 T3 后 T4A 串行 |
| `src/sync/v2/engine/executor.ts` | T3（冲突分支）、T5（landed/摘要最小补充） | T3 与 T4A/T4B 不并行修改；T5 在 T3 合并后 |
| `src/sync/v2/engine/runtime.ts` | T3（onPathConverged/pending 消费）、T4B（active task/cancel 检查点）、T5（最终化/handle/RemoteMutationSet）、T6（加密判定/错误）、T11（完整性门） | 这些任务全部串行波次；任意两项不得并行 |
| `src/sync/v2/engine/runner.ts` | T4B（active/cancel 通知）、T5（settle/意图） | 串行 |
| `src/sync/v2/state/task-queue.ts` | T4A（锁/重置）、T4B（cancelRequested）、T5（merge/settle/意图）、T10（snapshot/journal） | 全部串行；T6 不与 T10 冲突 |
| `src/sync/v2/state/state-lock.ts`、`coordinator/lock-scope.ts`、`state/queue-lock.ts` | T4A 创建；T4B/T11 只读/最小扩展 | 后续改 lock-scope 须 T4A 之后进行 |
| `src/sync/v2/state/conflict-store.ts` / `conflict-resolution.ts` / `view-types.ts` | T3 | 仅 T3 |
| `src/sync/v2/engine/host-diff.ts` / `diff-source.ts` / `port.ts` | T6（host-diff/port）、T7（diff-source/host-diff/port） | T6 → T7 串行；T7 不得改 runtime |
| `src/sync/v2/engine/host-run.ts` | T4A（取锁/复用）、T4B（协调器委托）、T6（凭据指纹） | 串行 |
| `src/sync/v2/engine/assemble.ts` | T2、T3、T5（如需）、T6、T11（如需） | 并行波次内只允许一个任务修改；本表安排 T4A 不动 assemble |
| `src/index.ts` | T2（注依赖）、T4A（锁/队列注册）、T4B（协调器接线）、T6（删除 lazy groups/凭据失效）、T11（安全 API 接线/删除） | 所有修改 `index.ts` 的任务都串行（T2 与 T4A 跨波次；T4B W3；T6/T11 后续）；`index.ts` 有文件体量棘轮（`tests/file-size-ratchet.test.ts`），每次改动不得新增行数超过预算，优先把逻辑放新模块由一行 import/转出接入 |
| `src/routes/sync-v2.ts` | T2（versions/restore/snapshot）、T3（conflict）、T4B（tasks）、T5（run 可选）、T7（diff/snapshot/参数校验） | 合并顺序 T2→T3→T4B→T5→T7；T4A 不得改 routes、T6 不得改 sync-v2 routes |
| `src/sync/v2/coordinator/safety-gate.ts` | T6（错误分类消费）、T11（完整性门） | T6 → T11（W5→W6） |
| `src/sync/v2/security/provider-stack.ts` | T11 | 仅 T11 |
| `src/sync/v2/engine/snapshot-objects.ts` | T7 | 仅 T7 |
| `src/sync/v2/state/unlanded-store.ts` | T10 | 仅 T10 |
| `docs/**`、`CHANGELOG.md`、`docs/architecture/sync-rules.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/contracts/sync-v2-error-map.md` | 仅合并执行者按各任务报告统一更新 | 并行任务不得编辑共享文档；避免 worktree 冲突；每次合并检查 docs/links/contracts 校验 |
| `.tmp/**` | 仅审查/复现记录 | 永不提交；不作为门禁 |

### D. 接口冻结清单（多 Agent 开工前必须确定，由 T0 固化）

1. **LocalObjectIndex**：`LocalObjectObservation` 五分支字段名、`query(path)` 只读且 selection 无关、路径非法/保留/不可读/扫描失败/不存在不得合并。
2. **VersionCatalog**：`VersionResolution` 三分支（proven/absent/undetermined）；证据源枚举（local-snapshot/committed-ledger/baseline-manifest/remote-commit-tree）；不新建持久化索引；`undetermined` 不得折成 absent/false。
3. **ConflictResolution**：`StoredConflictRecordV2`（含 `conflictId`/`state`/`intent`/`superseded`）、`ConflictResolutionIntent.recordedTriple`、`resolve` 只写 intent 且返回 `state:'pending'`、`superseded` 因果枚举、v1 冲突库兼容读取/备份；`computeConflictPlanId` 输入不变。
4. **MutationLock / LockScope**：只允许宿主 `MutationLockPort` 一个 GLOBAL；`SyncV2LockScope` 方法名/语义（ALS 同链复用）；queue lock 独立；锁层级与禁止嵌套规则。
5. **RunCoordinator**：`RunOutcome`（ran/busy/locked/skipped）、`CancelDecision`（含 not-found / cancel-recorded / abort-signalled / cancel-requested / too-late / terminal）、`requestCancel` 不误伤不相关任务；commit boundary 语义（§2.6）。
6. **TaskQueue settle/cancel**：`TaskOutcome`、`TaskSettlement`、`settle(taskId,outcome)` 幂等/未知任务不抛；`SyncTask.state` 六值不变；`cancelRequestedAt` 仅为持久化扩展字段；意图键格式与合并四规则；`pause/resume` 仅 queued。
7. **RemoteMutationSet**：字段、`ManifestReason` 四值（remote-object-changed/tombstone-advance/section-metadata/manifest-bootstrap）、`deriveRemoteMutationSet` 纯函数签名；无变化轮判定 `manifestRequired=false`；metadata-only 仍需提交的判据（tombstone-advance/manifest-bootstrap）。
8. **ObservationHandle / ProviderReadPin**：`kind`（sync-round/diff-preview）、`pin` 三变体（git-commit/provider-version/version-set）、`singleUse`、`providerIdentity` 必含 kind+endpoint/repoUrl+prefix+加密模式；一轮每 group 一 handle；diff 一次性、按 handleId 查表。
9. **错误分类**：`ObservationErrorClass` 与既有 `classifyError`/error map 的映射；新增错误码必须先入 `docs/contracts/sync-v2-error-map.md` 且前端有映射再使用。
10. **API 兼容**：`/run`、`/conflict`、`/versions`、`/restore`、`/tasks` 既有字段/状态不变，仅可加可选字段；resolve 响应可附加 `state/conflictId`；`/tasks` cancel 对新语义（cancel-requested/too-late）用既有 200 信封+字段或既有 404/409 映射，不新增未登记 HTTP 语义。

### E. 合并顺序与前置条件

1. **T0**（无前置）→ 集成分支验证 `npm run typecheck` + T0 测试。
2. **W1 合并顺序**：T1 → T2 → T8 → T9（T1/T2/T8/T9 实际可并行开发；合并按此固定顺序逐个 rebase；每个合并后跑该任务测试）。T2 合并后才能开 W2 分支。
3. **W2 合并顺序**：T3 → T4A（若文件冲突按串行处理）。T3 依赖 T2；T4A 依赖 T2 已合并的 `index.ts/assemble.ts` 基线。
4. **T4B**（依赖 T3+T4A 已合并）→ 合并后重跑 T4A 的锁测试与 T3 的冲突测试防回归。
5. **T5**（依赖 T4B/T3）→ 合并后重跑 T3/T4B 相关取消/冲突收敛测试。
6. **W5 合并顺序**：T6 → T10（或 T10 先，文件不交叠；固定为 T6→T10，T10 在 T5 后即可独立 rebase）。
7. **W6 合并顺序**：T7 → T11；T11 合并后跑全量相关测试。
8. **最终合并后**：合并执行者统一落位 CHANGELOG/docs，运行阶段门（§7）与全量回归（每阶段 `check:all` 最多一次）。

---

## 6. 最终测试矩阵（问题 ID → 测试 → 最终事实断言）

**通用纪律**（所有任务必须遵守）：

- 每条修复至少一条**受版本管理**的失败→通过测试；S-ID/H-ID 写入测试名/注释，禁止只依赖 `.tmp` 复现文件。
- 集成/真实文件系统测试必须断言最终事实：最终文件字节（sha256）、最终远端对象集合/字节、最终 manifest（含 generation）、最终 baseline、最终 queue JSON/journal、最终 conflict-store；禁止只断言 Promise 返回值/调用次数（纯函数单测除外）。
- 每条失败路径写前后快照（目录文件集合+hash、远端对象 key+hash+manifest hash、baseline/queue/conflict 文件 hash），断言**没有额外写入**；诊断断言必须包含错误码且不含凭据/绝对路径。
- 多进程测试使用 `child_process` 启动两个真实进程共享临时 `syncDir` 与真实 env/queue/workdir 锁；禁止用同进程假锁代替跨进程互斥。
- 时钟/故障注入用可注入 `now`/故障 provider/fs 包装；不得修改生产代码来适配测试；测试数据放 `mkdtemp` 临时目录，不触碰真实 home/profile/syncDir。
- 测试文件就近放在 `src/sync/v2/**`（或既有 tests 目录），命名与本任务清单一致；`npm test` 必须能发现。

| 问题 ID / 假设 | 任务 | 测试文件（关键用例） | 必须断言的最终事实（不只看返回值） |
|---|---|---|---|
| S-01 | T3 | `conflict-state-machine.test.ts`、`conflict-multi-device.test.ts` | 三种 choice 下一轮后：本机目标文件 bytes=目标值、远端 provider 对象 bytes 与 manifest objects 一致、baseline 推进到共同值、conflict store 已清除/重开；失败轮三侧均不变且无额外写 |
| S-02 | T2 | `restore-path-fence.test.ts` | 任意 ledger blob hash 恢复到 `/tmp/x`、`dsh-config-manager/**`、`sync/**` 被拒且**目标路径无文件生成**、原文件 hash 不变；合法快照/ledger `(path,hash)` 恢复后文件 sha256 精确等于目标 hash |
| S-03 | T1 | `git-committed-tree.test.ts`（AUDIT-G1 转正） | commit 失败/批中断残留文件不出现在 list/read/getVersion；最终真实 git tree 与 provider list 一致；同一 pin 下字节精确 |
| S-04 | T4A/T4B | `autosync-v2-lock.test.ts`（REPRO-1 转正）、`queue-recovery-multiprocess.test.ts` | 自动轮 acquire GLOBAL 次数≥1；两进程并发时仅一写者，锁失败侧对 syncDir 文件集合/hash 零变化；锁忙被映射 skipped 不写失败历史为 failed |
| S-05 | T4A | `queue-bootstrap-lock.test.ts` | 首开 GET `/tasks` 回收仅在持 GLOBAL 时执行（锁忙时 queue JSON/journal 字节不变，deferred 记录可查）；回收后 running→queued 且队列与磁盘一致 |
| S-06 | T6 | `decrypt-only.test.ts` | decrypt-only pull 后本机字节正确且远端不变；push/bidirectional 被拒且两端零变化；undetermined 写方向零写入；槽位组合矩阵最终结果符合 §2.6 契约 |
| S-07 | T5 | `noop-round.test.ts`（AUDIT-noop 转正） | 双向无变化轮：远端对象集合/manifest hash/generation、baseline 文件 hash、Git 提交数全部不变；无 flushBatch 写盘 |
| S-08 | T1 | `git-committed-tree-workdir-lock`（AUDIT-G2 转正） | 持 workdir 锁时 listDetailed/read/getVersion/checkIntegrity 等待或 `workdir-busy`，不出现 torn read；最终读结果仍来自 pin tree |
| S-09 | T4A/T4B | `queue-bootstrap-lock.test.ts`、`queue-recovery-multiprocess.test.ts` | 长驻实例 reload（invalidateLoaded）后 recoverySettled 复位；另一崩溃实例的 running 在持锁回收后变 queued；存活轮次持锁时不被回收、磁盘队列不变 |
| S-10 | T1 | `git-connect-errors.test.ts` | fetch/merge 认证/网络/非快进失败向上抛出且 list/read 零变化；空仓库初始化成功；repoUrl 切换后旧树对象全部不可见，新树对象完整 |
| S-11 | T6 | `observation-error-map.test.ts` | 注入 401/403 观测错误，最终错误分类为 auth/permission 而非 corrupt/unparsable；重试/不可重试属性不变；下游状态/远端不变 |
| S-12 | T8 | `github-rest-list.test.ts`（AUDIT-H1 转正） | 多级目录列举键集合=假服务真实树全部对象；截断/失败响应抛 corrupt，不出现 `ok([])` 假阴性 |
| S-13 | T4B | `cancel-scope.test.ts`（REPRO-2 转正） | cancel 不存在 id → 404 且现有轮最终成功（对象字节齐全）；queued/paused 取消只改该任务状态，active 轮文件正常落地；cancel active 仅其中止，无不相关任务变 cancelled |
| S-14 | T5 | `enqueue-merge.test.ts`（REPRO-3 转正） | 手动意图在 auto 任务 paused/backoff 时仍被执行并成功；running 任务 payload/attempts/state 字节不变；同键可调度合并后只有一条任务；最终队列 JSON 与磁盘一致 |
| S-15 | T5 | `v2-autosync-round.test.ts` | v2 自动轮成功/partial/失败后 `sync-state` 历史条目、nextAttemptAt、consecutiveFailures、lastRunStatus/skipReason 与 v1 口径一致；连续 partial 进入退避；无提前 return 绕过 |
| S-16 | T5 | `finalize-isolation.test.ts` | 多 deferred 任务中注入一个 `settle` 清理抛错：其余任务仍得到终态、原始错误作为主错误抛出、队列无残留 running；cancel 与提交竞态下终态与磁盘一致 |
| S-17 | T3 | `conflict-convergence.test.ts` | 双方都不存在时 executor 调用收敛收口；最终 conflict store 移除该 path；无多余文件写入 |
| S-18 | T5 | `section-digest-projection.test.ts` | pull/merge 轮后 manifest.sections 摘要与按最终文件重新计算的摘要完全相等；未使用写前缓存旧值 |
| S-19 | T8 | `github-rest-remove.test.ts`（AUDIT-H2 转正） | 元数据损坏/非对象时抛协议错误、无 DELETE 请求发出、远端对象列表不变；404 幂等成功 |
| S-20 | T9 | `xml.test.ts` + `provider-edge-hardening` 用例 | 越界码点实体抛结构化解析错误（非 RangeError）；合法实体结果不变 |
| S-21 | T9 | `webdav-provider.test.ts` | 编码 `..`/斜杠 href 被拒，最终请求 URL 仍在基地址下，无请求发往逃逸 URL |
| S-22 | T9 | `chunked-provider.test.ts` | 仅前缀不同的超长 provider.id 生成不同稳定域键；旧格式数据仍可读取；最终对象远端命名可验证无碰撞 |
| S-23 | T10 | `unlanded-corrupt.test.ts` | 损坏 unlanded.json 调用 recordRound 后原文件字节不变、错误抛出/上报；不被覆盖为空台账；正常读写不回归 |
| S-24 | T3 | `conflict-state-machine.test.ts`（keep-local current） | 检测后本机被改/删除：resolve 拒绝（409 conflict-plan-changed）或下一轮 supersede；最终本机文件不被旧裁决覆盖、冲突记录不静默消失 |
| S-25 | T10 | `queue-snapshot-journal.test.ts` | 注入 snapshot/journal 各失败点后重启：任务集合与终态不丢不重；调用方错误语义与盘面一致；无「报错但状态已生效」组合 |
| S-26 | T9 | `gist-provider.test.ts` | 非法 base64 报错；合法内容解码字节精确；不产生部分解码写入 |
| S-27 | T9 | `http.test.ts`、`rest-provider.test.ts` | 跨域 3xx 后目标请求头集合不含 authorization/cookie/proxy-authorization 及自定义敏感头；同源合法鉴权头保留；最终请求 URL 正确 |
| S-28 | T2 | `read-only-no-seed.test.ts` | 首启状态调用 GET `/diff`、`/dashboard`、只读扫描后 sync-selection.json 不存在/不变（目录树+mtime 不变）；显式写 selection/显式同步才播种 |
| S-29 | T7 | `diff-handle-isolation.test.ts`（HYP-2 转正） | 并发 A/B 同 groupId：B 的 preview 条目全部来自 B 观测；安全门与 preview 同 handle；缓存条目数在配置上界内；过期/复用 handle 被拒 |
| S-30 | T7 | `snapshot-detail-redaction.test.ts` | 注入含绝对路径/内部异常：响应 detail 只含机器码/脱敏文本，响应全文不含临时目录绝对路径与内部错误原文 |
| S-31 | T7 | `route-param-bounds.test.ts` | `/versions` 非整数/0/超上界、`/run maxTasks` 非整/超上界、sections 重复/空 → 4xx 标准信封；合法值行为不回归 |
| S-32 | T11 | `integrity-gate.test.ts`、`autosync-controller-wiring.test.ts` | mismatch/missing/unsupported 注入后远端 manifest/对象与 baseline 零变化；ok 正常提交；至少一条生产装配路径真实调用 gate；零调用 API 已删除或接线 |
| H1 | T2 | `restore-path-fence.test.ts`/`read-only-no-seed` 相关（HYP-1A） | 未选中 pluginData 现存文件时 precondition 看到真实 hash：撤销删除计划进 `moved-on`、无误重建写入；最终文件字节不变 |
| H2 | T7 | `diff-handle-isolation.test.ts` | 同 S-29：B 最终 preview 结果集合不含 A 的对象/差异 |
| H3 | T6 | `password-change-rebuild.test.ts` | 同槽位 A→B 触发 runtime 重建（工厂次数/代表实例变化），新密码可解密远端且加密写入结果可由新密码解出；无→有/有→无同样重建；指纹未落盘/日志 |
| H4 | T2/T3/T4A | `restore-path-fence.test.ts` + `conflict-partial-crash.test.ts` | 在持 GLOBAL 的 restore 窗口内并发写者被锁拒/阻塞，最终文件等于 restore 后字节而非被旧写覆盖；无锁外部编辑器场景仅校验「失败回滚、不谎报成功」 |

**测试分层补充（必须覆盖，不要求每个任务重复）**：

| 层级 | 覆盖问题（示例） | 夹具与最终断言 |
|---|---|---|
| 单元 | 全部纯函数：路径解析、证据判定、意图键/合并决策、`deriveRemoteMutationSet`、摘要投影、状态机转移、XML/base64 | 输入输出、转移结果、拒绝条件；无副作用 |
| 真实文件系统 | S-02/S-07/S-16/S-18/H1/H4 | 真实 `mkdtemp` 文件、真实 rename/读取、真实 ledger/queue；断言最终文件 hash、只读路由前后目录树无变化 |
| Git 真实仓库 | S-03/S-08/S-10、R-7 | 本地 `git init --bare` 远端 + 真实 v2 workdir；断言真实 tree、`ls-tree`/`cat-file`、push/ff 拒绝、崩溃后恢复后的 list；不触碰用户仓库 |
| 多设备/共享假远端 | S-01/S-07/S-18、R-4 场景 D | 两个临时 device 共享假 provider/Git 裸仓；交错同步、冲突、删除、裁决；断言双方最终文件、远端对象/manifest/tombstone/generation 一致 |
| 多进程并发 | S-04/S-05/S-09/S-13/H4 | `child_process` 两真实进程共享 syncDir：锁、队列、cancel、恢复；断言仅一个写者、失败侧零写盘、队列/冲突/基线 JSON 与磁盘一致 |
| 崩溃注入 | S-03/S-09/S-10/S-16/S-23/S-25、冲突场景 B | 子进程在写入/提交/CAS/snapshot/清 journal 各时点被 kill；重启断言真实远端 tree 无未提交内容、无永久 running、损坏文件不被静默覆盖、可重放 |
| 网络异常 | S-10/S-11/S-12/S-19/S-27/T11 | 假 HTTP 服务注入 401/403/404/412/429/5xx/超时/跨域重定向/截断列表/坏元数据；断言错误分类、远端零变化/不假成功、认证头不泄漏 |
| 路由契约 | S-13/S-30/S-31 等 | HTTP 路由集成（现有测试栈）：状态码/信封/兼容字段；失败响应无路径/内部 detail |

---

## 7. 最终实施顺序

1. **阶段 0 — 接口冻结（T0）**：合并 `repair-contracts.ts`；运行 `npm run typecheck` 与 T0 测试；召开接口冻结确认（本文 §3 即冻结清单，任何偏离回到设计评审）。
2. **阶段 1 — 第一批并行（W1：T1 ∥ T2 ∥ T8 ∥ T9）**：四个 worktree 从含 T0 的集成分支创建；各自只改允许文件；分别过本任务测试 + `npm run typecheck`。合并顺序 T1→T2→T8→T9；每合并一个，集成分支跑该任务测试 + 类型检查；T2 合并后立即跑依赖它的 H1/restore/seed 用例。
3. **阶段 2 — 核心协议（W2：T3 ∥ T4A，随后 W3：T4B）**：T3/T4A 从含 T2 的集成分支创建；合并 T3→T4A（若任何文件交集出现则先 T3 后 T4A 串行）；T4B 从含二者集成分支创建。阶段门：T3 冲突状态机/部分成功/多设备测试 + T4A 锁/队列/两进程互斥测试 + T4B 取消/恢复测试全部绿；`npm run check:all` 一次通过；无 P1 未关闭。
4. **阶段 3 — 运行收尾与观测（W4：T5，W5：T6 ∥ T10，W6：T7 ∥ T11）**：按依赖顺序合并 T5→T6→T10→T7→T11；每步合并后重跑受影响的前置测试（至少 T3 冲突、T4B 取消、T5 无变化/摘要）；文档与 CHANGELOG 在此阶段由合并执行者统一补。阶段门：S-06～S-16 对应测试转绿；H2/H3 转绿；无变化轮/最终一致性测试通过；`npm run check:all` 一次通过；全量 `npm test` 通过（在阶段末跑一次）。
5. **阶段 4 — 加固与发布门（W7 收尾）**：T9 已在 W1 完成；检查 T7/T11 合并后的路由与完整性测试；运行仓库规定验证顺序（按 `AGENTS.md`：`npm run typecheck` → `npm test` → 动 client/样式时 `npm run build` → 大改 `npm run smoke`；`npm run check:all` 每轮最多一次）；确认 `.tmp/` 被忽略、无临时文件进入提交；确认未接入 provider（`github-rest`/`rest`）仍保持未接入，除非另立设计评审。
6. **禁止的捷径**：跳过 T0 直接让多 Agent 猜接口；把 T4 当单任务与 T3 并行改 runtime/routes；用 `isHolding` 实现重入；为让测试通过改既有断言或 `.tmp` 复现文件；把 `.tmp/audit-*.test.ts` 直接作为唯一验收；`git add -A`。

---

## 8. 最终发布门槛

### 8.1 P1 / P2 / P3 关闭条件

- **P1（S-01～S-05；含 H1/H4）全部关闭**：
  - S-01：三种裁决的最终文件/远端/manifest/baseline/冲突库一致，部分成功与崩溃重试收敛；
  - S-02：任意 hash 不能写任意路径，保留路径/非法路径/不可读与不存在区分，合法版本恢复字节精确；
  - S-03：Git 远端读面只认固定 pin 的 committed tree，崩溃/失败残留永不进入 list/read，`connect` 不吞错、repoUrl 变化隔离；
  - S-04：自动轮与手动轮都整轮持 GLOBAL，两真实进程互斥，锁忙侧零写盘且自动轮按 skipped 处理；
  - S-05：路由队列从创建起带锁，首次 GET `/tasks` 的回收只在持 GLOBAL 时执行，锁忙时延迟不写盘；
  - H1：未选中分区对象 precondition 使用 LocalObjectIndex 真实事实；H4：restore/裁决写前条件在锁内且写后校验，失败回滚。
- **P2（S-06～S-16）全部关闭**（T5/T6/T7/T8 各自验收测试转绿；包含取消范围、提交窗口、无变化轮零写、摘要与最终文件一致、v2 自动轮历史/重试/partial 计数、decrypt-only 与改密重建、观测错误分类、GitHub REST 正确性、diff handle 隔离与缓存有界、路由参数/错误脱敏、state-store 损坏/顺序）。
- **P3（S-17～S-32）全部有明确结论**：默认全部修复（T9/T10/T11 覆盖 S-17 以外全部；S-17 归 T3）；如确有不修项，必须给出用户可见影响、理由、负责人、临时缓解、后续日期，并经用户书面接受；P3 不允许静默延期。
- 独立审计报告缺失作为流程项：在发布前补齐 32 项问题台账（问题 ID/严重级/状态/提交/测试/延期结论），供最终检查清单逐项打勾。

### 8.2 不可妥协的数据安全不变量（发布前逐条证明）

1. 不确定性不得转换为成功：`not-found ≠ scan-failed`、`undetermined ≠ absent`、观测失败不得当作空远端/无冲突；错误在结果与边界显性暴露。
2. 文件读取失败不得当作文件不存在；权限/IO/符号链接/分区导出失败均显式分类。
3. 远端状态不确定不得覆盖数据：写前条件 + 写后校验 + 远端 CAS/条件写 + 提交失败不推进 baseline。
4. 版本归属不确定不得恢复：`(path, hash)` 必须有证据，目标路径必须合法且非保留路径；字节校验失败回滚并报错。
5. 冲突裁决失败不得清除冲突记录；只有目标终态经 fresh 观测/写入确认达成才收敛；状态变化必须 supersede 重开。
6. 所有用户数据写者必须遵守同一 GLOBAL 协议；队列控制经独立 queue lock；GLOBAL 重入只能按同一异步调用链判定，绝不用进程级 `isHolding`。
7. 不允许任何任务永久处于 `running`：所有异常/取消/清理失败路径都有 finally 兜底结算；`settle` 幂等；原始错误不被清理错误覆盖。
8. 不允许无变化轮推进 manifest generation、写 manifest、flushBatch 或写 baseline；generation 仅在远端清单实际提交时增长。
9. 测试必须断言最终事实（文件字节/远端对象/manifest/baseline/queue/冲突库），真实文件系统/真实进程/真实 Git 仓库优先；禁止用 mock 替代最终一致性测试，禁止只断言 Promise 返回值。
10. 任何修复不得引入更大的数据丢失风险：解锁/重建只允许专属路径；保留损坏文件不覆盖；旧数据迁移失败拒绝而不是猜测；未接入 provider 保持隔离。
11. 凭据零泄露：密码/令牌不进日志、配置、错误、响应、Git 工作树、内存摘要落盘；改密失效行为验证；安全门（完整性门/加密判定）实际有生产调用者。
12. 宁可同步失败，也不能在用户不知情的情况下丢失、覆盖或错误传播数据。

### 8.3 最终发布检查清单（全部勾选才可发布）

- [ ] 32 项问题状态表齐全（已修复含提交/测试、明确延期含理由/负责人/缓解/日期、不修含书面接受），无未登记项。
- [ ] H1–H4 均有结论文档与受版本管理的正常行为测试且通过。
- [ ] P1=0；P2=0；P3 均有结论；无未关闭阻断项。
- [ ] T0–T11 全部合并，接口与 §3 一致（或任何偏离有评审记录），无任务触碰允许清单之外文件。
- [ ] 流水线/一次本地验证通过：`npm run typecheck`、`npm test`、相关 `npm run build`/`npm run smoke`（按仓库规则触发）、`npm run check:all` 0 违规；无 flaky 重跑掩盖。
- [ ] 多进程互斥、取消/提交竞态、崩溃恢复、多设备、最终一致性集成测试全部通过且断言最终事实。
- [ ] 升级/迁移路径验证：旧 conflict-store、queue、unlanded、snapshot/version 数据可读或明确报错，不在升级时静默丢失；回滚仅回滚代码不丢用户数据。
- [ ] 文档/契约同步：`docs/contracts/sync-v2-api-v1.md`、`docs/contracts/sync-v2-error-map.md`（如新码）、`docs/architecture/sync-rules.md`、`docs/known-issues/known-limits.md`（能力边界/恢复保证范围）；`CHANGELOG.md` `## [Unreleased]` 记录用户可见行为变化与迁移提示。
- [ ] Git 工作树干净：`.tmp/` 复现与计划文件均被忽略，未被提交；没有遗留临时产物、备份或未跟踪测试文件。
- [ ] 凭据零泄露复核与安全门调用者验证；未接入 `github-rest`/`rest` 仍未接入（如需接入另立设计评审与额外测试）。
- [ ] 最终人工冒烟：真实桌面 profile 的首次同步、无变化轮、冲突裁决（三选择）、取消、断网恢复、切换仓库各一次；确认最终远端/本机文件与界面状态一致。

---

## 附录 A：本审查引用的源码证据索引（供实现任务回核）

- 本机真值 / 版本：`assemble.ts:122-132,153-177,245-267`；`scan-scope.ts:69-121`；`local-readers.ts:296-355`；`ledger.ts:86-128,130-258`；`host-restore.ts:4-13,103-113,147-177,233-319,384-389`；`sources.ts:666-720,724-737`。
- 冲突：`conflict-resolution.ts:104-148`；`conflict-store.ts:20-35,93-201`；`executor.ts:695-701,708-715,744,767,795,818,847,872,898,918,938-943,1008,1038`；`view-types.ts:88-139`。
- Git：`git-provider.ts:184-236,253-324,355-400,420-486,530-553,609-638,671-701`。
- 锁 / 宿主装配：`index.ts:1125-1157,1350-1383,1552-1630,1674,2171-2190,2386-2418`；`state-lock.ts:22-38`；`queue-registry.ts:24-50`；`env-lock.ts:1-30,241-310,682-830,847-935`；`utils/workdir-lock.ts:1-90`。
- 任务 / 运行时：`task-queue.ts:300-337,347-477,509-630,663-714,718-806,930-933`；`runner.ts:49-107,109-175,244-395`；`runtime.ts:388-449,466-520,584-638,672-850`；`landed-baseline.ts:103-167,181-253`；`host-run.ts:78-177`；`host-autosync.ts:57-107`；`autosync-scheduler.ts:777-834,873-919,922-1009`。
- 路由 / 观测 / 句柄：`routes/sync-v2.ts:520-592,667-802,820-835,869,909-1019,1182-1197`；`host-diff.ts:585-604`；`diff-source.ts`（并发 observe/preview 缓存，见原设计引用 263-314，本审查抽查 `host-diff.ts` lazy 包装）；`port.ts:219-236,604-610`。

## 附录 B：原设计逐节处置摘要

| 原设计章节 | 处置 |
|---|---|
| §0 结论摘要 | 保留「不重写/4 个协议需收口」；修正测试验收口径（受管测试而非 `.tmp`） |
| §1 32 问题清单 | 作为本次任务 ID 基线沿用；需补独立审计台账（R-11）；S-17/S-24 等实现归口已在 §4 重排 |
| §2 四个假设 | 保留结论；H1/H2/H3 分别归 T2/T7/T6，H4 归 T2+T3+锁协议测试 |
| §3 依赖图 | 重排为 §5 真实 DAG（拆 T4A/T4B、加 T0） |
| §4.1 冲突状态机 | 按 R-4 重写为 pending-intent + 执行器 reconcile（§2.4） |
| §4.2 本地视图/版本 | 按 R-5/R-6 细化类型、证据源、路径解析、TOCTOU 边界（§2.3） |
| §4.3 Git 真值 | 按 R-7 补 pin 接口、工作副本身份/恢复、错误传播（§2.5） |
| §4.4 运行协调器 | 按 R-1/R-2/R-3/R-8/R-9/R-12 修订锁所有权/层级/重入/队列锁、任务生命周期、无变化轮语义（§2.2/§2.6/§2.7） |
| §5 T1–T11 | 保留 ID 与问题分配，新增 T0，T4 拆为 T4A/T4B；每个任务补全 11 项字段（§4） |
| §6–§8 测试/阶段/发布门 | 保留框架，补受管测试纪律、最终事实断言、多进程/崩溃注入与 P1–P3 关闭条件（§6–§8） |
