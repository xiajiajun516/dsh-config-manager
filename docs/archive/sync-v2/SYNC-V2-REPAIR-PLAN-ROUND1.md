# Sync V2 审计问题修复方案（设计稿）

- 审计对象：`C:\Repository\DSH Config Manager\.agents\worktrees\dsh-7bbb691e-1c4c`
- 分支 / 基线：`dsh-7bbb691e-1c4c` / `6006b6b3ccf6169843279dac8ccbd8be4a0d0d99`
- 当前阶段：**只制定方案，不修改生产代码、既有测试或 git 状态**
- 重新核对日期：2026-12-16
- 复核依据：源码逐条重读 + `.tmp/` 下最小复现；未运行仓库全量 `npm test` / `npm run build` / `npm run typecheck`

## 0. 复核结论摘要

- 审计的 32 个问题在当前 worktree 中**全部仍然存在**，未发现已修复项。
- 既有复现测试实际运行：12 条中 3 条通过（断言复现出的错误行为：S-01、S-02、S-07），9 条失败（断言正确行为：S-03、S-04、S-08、S-09、S-12、S-13、S-14、S-19、S-20）。
- 新增四个假设复现：4 条全部失败（断言正确行为），四个假设均得到确认；其中假设 4 为**有条件确认**，需要无锁写者存在才可实际触发。
- 结论不变：当前不可发布；必须先解决 S-01～S-05 及对应锁、任务生命周期问题。
- 不需要推翻 Sync V2 的基础设计（对象级落地记录、manifest CAS、共同基线、分块/加密栈）；需要调整 4 个内部协议：冲突裁决、版本/本机真值、Git 远端真值、运行协调与锁归属。

## 1. 重新验证后的问题清单

### P1

| ID | 状态 | 复核后的准确结论 / 触发条件 | 证据与备注 |
|---|---|---|---|
| S-01 | 仍存在（已确认+复现） | `keep-local` 只清冲突记录、`delete` 只删本机；下一轮执行器仍按基线/扫描/远端重新判定，冲突原样复现。`both-modified`、`delete-vs-modify` 均可触发。 | `state/conflict-resolution.ts:104-140`；`executor.ts` 冲突分支。复现 `.tmp/audit-conflict-resolve.test.ts` 通过（证明错误行为）。 |
| S-02 | 仍存在（已确认+复现） | `restore` 只检查 ledger 中任意 blob hash 存在，不要求 `(path, hash)` 属于该路径历史；目标路径只做形状检查，可落到 home 下任意相对路径（含 `dsh-config-manager/` 内部文件）。 | `routes/sync-v2.ts:665-714`；`assemble.ts:153-206`；`host-restore.ts:147-177,233-319`。`.tmp/audit-restore-path.test.ts` 通过（证明错误行为）。 |
| S-03 | 仍存在（已确认+复现；生产触发面修正） | Git `listDetailed/read` 直接读共享工作树，`getVersion` 读 `HEAD`。生产 runtime 使用 batch，单独调用 `write()` 的 commit 失败不是主路径；真实触发是批处理中途崩溃/被杀、stage/commit 失败、rollback 失败后残留未提交文件。 | `providers/git-provider.ts:355-436,499-541,576-636`；`runtime.ts:700-704,795-804`。`.tmp/audit-providers.test.ts` AUDIT-G1 失败。 |
| S-04 | 仍存在（已确认+复现） | v2 自动同步轮（timer/realtime/startup/retry）完全不取 GLOBAL mutation lock；只有手动 `/run` 有写门。可与另一进程或本进程其它写操作交错。 | `sync/autosync-scheduler.ts:916-919`（v2 在 v1 取锁前返回）；`coordinator/host-autosync.ts:72-79`；`engine/host-run.ts:134-164`；`routes/sync-v2.ts:923`。`.tmp/audit-orchestration.test.ts` REPRO-1 失败（实际 `acquired=0`）。 |
| S-05 | 仍存在（已确认，代码链） | 路由装配时 `makeSyncV2Engine` 调 `getSyncV2Queue(syncDir)` 不传 `mutationLock`；首次 `GET /sync/v2/tasks` 会在 runtime 尚未构造前读盘并触发无锁回收；首次写操作也在无写锁下执行。 | `index.ts:1630`；`engine/assemble.ts:266-268`；`engine/queue-registry.ts:36-50`；`state/task-queue.ts:448-467,779-806`。 |

### P2

| ID | 状态 | 复核后的准确结论 / 修正 |
|---|---|---|
| S-06 | 仍存在（代码链） | `localSlotHasPassword` 只看 ENCRYPT 槽；只配置 DECRYPT 时被当成无密码，密文清单被拒绝。`host-run` 指纹也只有布尔值。 |
| S-07 | 仍存在（已确认+复现） | `wroteRemote` 仅按 `direction !== 'pull'` 判定，无变化双向轮仍写新 manifest、generation+1；Git 还会产生只改时间戳的 commit。`.tmp/audit-noop-manifest.test.ts` 通过（证明错误行为：writes 2→3）。 |
| S-08 | 仍存在（已确认+复现） | Git `listDetailed/read/getVersion/checkIntegrity` 没有工作副本锁；只有写/连接路径取锁。`.tmp/audit-providers.test.ts` AUDIT-G2 失败。 |
| S-09 | 仍存在（已确认+复现） | `invalidateLoaded()` 重置 loaded/tasks/seq 等但不重置 `recoverySettled`；重载后 `autoRecover` 直接返回。`.tmp/audit-providers.test.ts` AUDIT-Q1 失败。 |
| S-10 | 仍存在（代码链） | `connect` 用 `tryGit` 吞噬 fetch/merge 失败；`ensureRepository` 只改 remote URL，切换 repoUrl 后复用旧工作树/旧历史。 |
| S-11 | 仍存在（代码链） | 观测层对非可重试错误统一折成 `corrupt/unparsable`，401/403 的 auth 分类丢失。 |
| S-12 | 仍存在（未接入宿主；已确认+复现） | GitHub REST 目录列举只取一次 Contents API 的直接子项并跳过 `dir`；非空子目录被报成 `ok([])`。`.tmp/audit-providers.test.ts` AUDIT-H1 失败。 |
| S-13 | 仍存在（已确认+复现；范围补充） | 路由在校验目标任务前无条件调用当前 run host 的 `abort`；cancel 不存在任务返回 404 仍中止在飞轮；cancel `queued`/`paused` 任务也会误中止当前轮。`.tmp/audit-orchestration.test.ts` REPRO-2 失败。 |
| S-14 | 仍存在（已确认+复现） | 幂等键只含 group/provider/section；合并会保留旧任务的 state/attempts/paused/nextAttemptAt，且运行中任务也可被原地改 payload；手动意图会被退避/暂停吞掉。`.tmp/audit-orchestration.test.ts` REPRO-3 失败。 |
| S-15 | 仍存在（代码链） | v2 自动轮绕过 `appendHistory`、重试定时排期、partial 失败计数与调度字段；持续 partial 不会进入失败退避。 |
| S-16 | 仍存在（代码路径确认） | runtime 收尾阶段把 PASS 任务 deferred 到提交后；提交期间被 cancel 后，complete/fail 抛 `task-state`，清理循环中断，后续任务残留 `running`，异常覆盖原始错误。 |

### P3

| ID | 状态 | 复核结论 |
|---|---|---|
| S-17 | 仍存在 | `executor.ts` 两侧都不存在的分支只 `markLanded('in-sync')` 后 `continue`，未调用 `onPathConverged`，旧冲突记录永不清除。 |
| S-18 | 仍存在 | `executor.ts` 在写入前扫描时把 section digest 放进缓存；`runtime.ts:420-448` 收尾优先用该写前摘要，pull/merge 后摘要与最终对象不一致。 |
| S-19 | 仍存在（已确认+复现） | GitHub REST `remove` 将 200 但非对象/损坏的元数据当作“不存在”返回成功且不发 DELETE。`.tmp/audit-providers.test.ts` AUDIT-H2 失败。 |
| S-20 | 仍存在（已确认+复现） | XML `decodeXmlText` 未校验 `code` 是否在 Unicode 范围，越界实体抛裸 `RangeError`。AUDIT-X1 失败。 |
| S-21 | 仍存在（潜在） | WebDAV `keyOfHref` 解码各段后未拒绝 `.`/`..`/含 `/` 的段，编码的 `..%2F` 可生成逃出基地址的对象 key。 |
| S-22 | 仍存在（潜在） | chunked `domainSegment` 对 `keyDomain.id` 直接截断前 64 字符，长 `provider.id#digest` 可能把摘要截掉产生域碰撞。 |
| S-23 | 仍存在 | `unlanded-store.recordRound` 把 corrupt 当 `null` 从空台账重写，覆盖损坏内容而非报错。 |
| S-24 | 仍存在 | `keep-local` 只校验冲突记录中的旧 `localHash !== null`，不读当前本机对象；当前文件已变化/删除仍清冲突并返回成功。 |
| S-25 | 仍存在 | 队列 `writeSnapshot` 先成功写快照，随后清空 journal 失败会抛错，但状态已生效。 |
| S-26 | 仍存在 | Gist 使用宽容 base64 解码；非法字符被忽略，声明的 `protocol` 错误分支不可达。 |
| S-27 | 仍存在（潜在，未接入） | HTTP 跨域 GET/HEAD 重定向只剥离 authorization/cookie/proxy-authorization；REST 的任意 `extraHeaders` 敏感头可被转发。 |
| S-28 | 仍存在 | `readScanScope` 在首启播种时直接 `writeSyncSelection`；`/diff`、`/dashboard` 的只读扫描可触发该写。 |
| S-29 | 仍存在（补充：错误不止内存） | `createLazyHostDiffSource.lastByGroup` 按任意 groupId 无上限缓存 source；并且它的 `observe→preview` 只按 groupId 取缓存，和内部 `createSyncV2DiffSource` 一样存在并发串台（见假设 2）。 |
| S-30 | 仍存在 | `/snapshot-objects` 的 `detail` 直接透传，可能带绝对路径/内部错误文本。 |
| S-31 | 仍存在 | `/versions` 用 `parseInt` 且无上限；`/run` 的 `maxTasks` 无合理上界；sections 有重复/静默跳过等边界问题；`/migration` 参数边界不严。 |
| S-32 | 仍存在（口径修正） | `evaluateIntegrityGate` 零生产调用；provider 栈的 `checkIntegrity` 包装虽存在，但生产编排没有任何入口调用它；`createAutosyncController` 只有测试调用。 |

## 2. 四个待验证假设的调查结果

复现文件：`.tmp/recheck-hypotheses.test.ts`（4 条，全部为断言正确行为而失败）。另：审计临时文件 `.tmp/audit-*.test.ts`。

| 假设 | 结论 | 证据 / 说明 |
|---|---|---|
| 1. 写前条件使用受选择收窄的实时扫描，未选分区对象被视为不存在 | **已确认问题** | `assemble.ts:122-132` 的 `liveCurrentHashes` 调 `scanLocal(null)`；`makeSectionScanLocal` 的 scope 来自 `readScanScope`，只导出当前勾选分区。HYP-1A：pluginData 文件真实存在，但默认选择下扫描为空，撤销删除计划被误判为“可重建”（`expectedCurrentHash:null`），没有进 `moved-on`。同一缺陷还会使 unselected 路径的 `use-remote` precondition 错误失败/在重建立即写路径上错误通过。 |
| 2. 并发 `/diff` 的 observe/preview 缓存串台 | **已确认问题** | `diff-source.ts:263-314` 与 `host-diff.ts` 的 lazy 包装都只按 groupId 缓存；`observe` 写缓存与 `preview` 读缓存是两个 await 之间的步骤。HYP-2：两个并发 `previewDiff('group-same')`，B 的安全门使用 B 的 view（允许），但 preview 读到 A 后写入的差异输入，返回 A 的对象。 |
| 3. `host-run` runtime 指纹不含密码值，同槽位改密不重建 | **已确认问题** | `host-run.ts:95-106` 只哈希 `{cfg, encrypted}`；同槽位 password-A→password-B 时 cfg 不变、`encrypted` 仍为 true，缓存 runtime 复用，旧 cipher 不会重新派生。HYP-3：providerFactory 实际只构建 1 次（期望 2 次）。独立复现 `.tmp/recheck-assumption3.test.ts` 同样得到：encrypted false→true 的对照会重建（builds 1→2），同槽位 old→new 不重建（builds 仍为 1）。路由凭据写入没有显式使 run host 失效。**非活跃但需一并收口**：`makeLazySyncV2Groups`（runtime.ts:882-906）内部永久缓存 `initialised`/`resolved` groups，完全不比较配置/凭据指纹；该 `groups` 目前挂在 route 引擎上，`runSync` 暂无生产调用方，但一旦被使用会形成第二条不失效的 runtime 缓存路径。 |
| 4. 冲突裁决与当前本机状态之间仍有 TOCTOU 窗口 | **有条件确认问题** | `sources.ts:692-712` 是 `readCurrentHashes` 检查后再调 `restoreVersion`，二者不是原子条件写；HYP-4 证明检查通过后的并发写入会被还原内容覆盖。若所有写者都持同一全局写门，窗口不可达；但 S-04/S-05 已确认存在无锁写者，且 HYP-1 的收窄扫描还会造成非竞态的 precondition 误判。 |

未发现“已排除”或“尚无法验证”的假设；假设 4 的结论限定为“在有并发写者的当前架构下成立”。

## 3. 问题依赖关系图

```mermaid
flowchart TD
  H1[H1 收窄扫描] --> S02[S-02 版本/恢复按 path 校验]
  H1 --> S24[S-24 keep-local 当前态校验]
  H1 --> S01[S-01 冲突裁决协议]
  H4[H4 check-then-write] --> S01
  H4 --> S04[S-04 自动轮全局锁]
  H1 --> S28[S-28 只读扫描落盘]
  H2[H2 diff 缓存串台] --> S29[S-29 diff 缓存上限]
  H2 --> S32[S-32 完整性门接线]
  H3[H3 密码指纹] --> S06[S-06 解密密码判定]

  S03[S-03 Git 未提交树] --> S08[S-08 Git 读路径锁]
  S03 --> S10[S-10 connect/换仓库]
  S02 --> S01
  S02 --> S24
  S17[S-17 幽灵冲突] --> S01
  S01 --> S24

  S04 --> S05[S-05 队列锁装配]
  S05 --> S13[S-13 取消范围]
  S05 --> S14[S-14 幂等合并]
  S05 --> S16[S-16 deferred 收尾]
  S05 --> S09[S-09 队列回收标记]
  S13 --> S16
  S04 --> S15[S-15 自动轮调度收尾]
  S14 --> S15

  S17 --> S07[S-07 无变化写 manifest]
  S18[S-18 分区摘要] --> S07
  S16 --> S07
  S18 --> S32
  S07 --> S32
  S15 --> S07
  S06 --> S11[S-11 观测错误分类]

  S20[S-20 XML] --> S12[S-12 GitHub REST 列举]
  S19[S-19 GitHub REST remove] --> S12
  S27[S-27 重定向头] --> S32
  S12 --> W1[未来接入 github-rest/rest]
  S27 --> W1

  S29 --> S30[S-30 detail 脱敏]
  S29 --> S31[S-31 参数边界]
  S23[S-23 unlanded 损坏] --> S25[S-25 队列快照/journal 顺序]
  S21[S-21 WebDAV path]
  S22[S-22 chunked domain]
  S26[S-26 Gist base64]
```

关键合并/串行约束：

- T2（本地真值/版本）必须先于 T3（冲突）；T3 与 T4 都要改 `runtime.ts` / `routes/sync-v2.ts`，必须顺序合并，不能并行改同一文件。
- T1（Git）可独立并行，但合并前 T4 不改 `git-provider.ts`。
- T5（runtime/任务）必须晚于 T4；T6（通道/加密）复用 `runtime.ts`/`host-run.ts`，必须晚于 T5 或由同一执行者串行修改。
- T7（diff/路由）与 T5 都改 `port.ts`/`routes/sync-v2.ts`，以 T5 合并后为准，只做增量路由字段。
- 未接入的 `github-rest` / `rest`：T8/T9 完成前不得接入宿主；接入是独立后续任务。

## 4. 统一架构修复设计

> 结论：保留现有 Sync V2 的对象级落地记录、manifest CAS、baseline 和 provider 栈；不做“推倒重写”。以下 4 个内部协议需要结构性收口，其余是局部修补。

### 4.1 冲突裁决成为正式同步状态机的一部分

**新增/调整**

- 冲突记录增加生命周期与裁决结果：`open → resolved-pending → converged`（以及 `superseded`）；记录包含 `conflictId/planId`、双方 hash、祖先、裁决 choice、操作结果、时间。
- 裁决是 durable intent，不是“清记录”动作：
  - `keep-local`：校验当前本机 hash 仍等于记录的 local hash（用统一 LocalObjectIndex），以当前远端 hash 为期望条件写远端；成功后把该路径收敛并清 `open` 冲突；失败则保留 `pending`，允许幂等重试。
  - `use-remote`：校验当前本机状态，原子恢复远端字节；成功后标记收敛（本地与远端相等）。
  - `delete`：本机删除与远端条件删除都按当前 hash 执行；两步都成功才收敛，部分失败保持 `pending` 并返回可重试状态。
- 执行器/运行时在下一轮 planning 时消费 `pending` 裁决；如果当前状态已变化（被本机/远端其它写者改动），不得静默套用旧决定，重开冲突并返回 `conflict-plan-changed`/`conflict-reopened` 语义。
- executor 在“双方都不存在”等收敛分支统一调用 `onPathConverged(path)`；冲突库按 `resolved-pending → converged` 的生命周期清理，避免幽灵冲突。
- 所有裁决写操作与 precondition 检查在同一 `withMutationGate`/RunCoordinator 持锁区间内执行；`planId` 继续覆盖 path/reason/三侧 hash。

**兼容/迁移**

- 既有 `conflict-store` 记录默认为 `open`；无 pending intent 的旧记录可正常继续裁决。
- `/conflict resolve` 请求/响应字段保持兼容，响应可附加 `pending` 状态；HTTP 404/409/400 语义不变，部分失败返回 409/503 并保留 pending。
- 失败时不清理冲突记录，避免“返回失败但用户以为已解决”。

### 4.2 版本恢复统一使用 `(path, hash)` 作用域与本机规范视图

**新增/调整**

- 拆分两种“本地视图”：
  - `PayloadScan(scope)`：用户当前勾选/档位决定的同步载荷范围（只用于决定这一轮带什么）。
  - `LocalObjectIndex`：按对象路径查询真实本机存在性/hash，**不受当前同步选择影响**，按目标路径所属分区解析；只读，不写盘。
- 新增 `VersionCatalog`：以 `(path, hash)` 为键记录可恢复版本及其分区/来源；`resolveVersion(path, hash)` 必须同时验证路径和版本；ledger blob 只是内容存储，不再作为“任意路径任意版本”的授权。
- 恢复入口路径守卫：目标必须属于已注册的可同步分区对象路径；禁止 `dsh-config-manager/` 及所有内部保留路径；继续使用 `assertSafePath` 形状检查，但不能只靠形状。
- 写前条件：`versions.restore(path, hash, expected)` 在持有 mutation gate/coordinator 锁时调用 `LocalObjectIndex` 实时查询目标路径；禁止使用 selection 收窄扫描或旧快照。写文件尽量使用原子替换并在锁内完成；由于文件系统无跨进程 CAS，正确性依赖“所有写者必须经过 coordinator + 锁”的全局不变量。
- 撤销/冲突的 precondition 全部调用同一 `LocalObjectIndex`；`buildUndoPlan` 的 `currentHashes` 由该索引提供。
- 只读扫描不落盘：把 `pluginDataInclude` 首启播种从 `readScanScope` 移出，放到显式写 selection 的路径；`/diff`、`/dashboard` 只读路径使用内存默认值。

**兼容/迁移**

- 新版本目录可按 `(path, hash)` 懒构建，来源包括现有 snapshots、对象历史、已落地 ledger 记录的 path 映射；历史数据无法证明 `(path, hash)` 关系时拒绝 restore，而不是猜测。
- 对外 `/restore` body 保持不变；新增的拒绝错误码向后端和 UI 映射，不破坏既有成功路径。
- 旧版测试/UI 若依赖“任意 ledger hash 可恢复”的行为必须改为路径合法版本，这是安全修复，不是回归。

### 4.3 Git Provider 以已提交树作为唯一远端真值

**新增/调整**

- 远端真值定义为“已 fetch 到的远端分支在固定 commit OID 上的 committed tree”，不是共享工作树。
- `listDetailed` / `read` / `getVersion` / `checkIntegrity`：
  - 每轮先 pin 住远端 commit OID（或远程 tracking ref 对应 OID）；列表用 `git ls-tree -r -z <oid>`（或等价 plumbing）；读取用 `git cat-file blob`；`getVersion` 使用该 OID/对象 OID，保持返回值对调用方为不透明字符串。
  - 工作树只承担写入 staging/batch；未提交内容永不进入 list/read。
- 工作副本生命周期与锁：
  - 所有 checkout、merge、add、commit、push、reset、clean 走同一 workdir lock；若保留任何读工作树操作也必须取 readOnly 锁，但目标是不再读工作树。
  - batch abort 失败必须能被下一轮检测并修复：建连时检查 v2 专属工作树是否干净/是否匹配仓库身份；不干净则恢复到已知远端提交，或在无法确认时 fail-closed 报告 corrupt。
  - `connect` 对 fetch/merge 失败不再吞掉：只有远端 ref/空仓库的明确缺失才按首次初始化；认证/网络/非快进错误向上抛。`repoUrl` 变化时把仓库身份纳入隔离/缓存判据，必要时重建工作树与对象目录，禁止复用旧历史。
- 性能：提交树读取按轮次缓存 commit OID；批量读取可用 `cat-file --batch`；不引入网络往返增加。

**兼容/迁移**

- 远端对象格式、manifest、分块布局不变；只改读取来源与工作树管理。
- 旧版本遗留的脏 v2 工作树首次升级时清理/重建；不影响用户 home。
- `getVersion` 仍是不透明字符串，若外部测试依赖其等于 git HEAD，可保留为 commit OID 语义并补文档。

### 4.4 统一 Sync V2 运行协调器（RunCoordinator）

**职责**

- 每个 `syncDir` / profile 只有一个运行协调器实例，统一持有：
  - global mutation lock（跨进程）+ 进程内 single-flight；
  - 唯一 queue 实例（队列创建时即带 lockSource getter，不再先无锁创建）；
  - runtime 缓存/重建策略（含凭据指纹）；所有构造 runtime 的入口（`createSyncV2RunHost` 与 `makeLazySyncV2Groups`）必须共用同一工厂/失效策略，不保留第二条独立缓存；
  - 任务生命周期（enqueue / claim / run / cancel / settle）；
  - 轮次结果（report / history / retry 输入）向调度器的单一出口。
- 锁层级与所有权：`GLOBAL mutation lock → workdir lock → state write guards（queue/conflict/baseline/ledger/unlanded）`。state guard 使用可重入检测；上层已经持有 GLOBAL 锁时下层只复用，不重复 acquire。
- 入口：
  - 自动轮：coordinator 获取 GLOBAL 锁后执行整轮（匹配 v1 口径），无锁时映射为 skipped/mutation-locked（不自旋）。
  - 手动 `/run`：路由持写门进入 coordinator；coordinator 检测已持锁则复用上下文，避免双重 journal。
  - `/tasks` 读取/取消/暂停：队列由 coordinator 提供，始终带锁守卫；读路径触发的首开回收也在锁内执行，锁不可用则延迟回收而非无锁写。
- 重载与回收：
  - `invalidateLoaded()` 重置 `recoverySettled=false`，并重新评估盘面 running；回收始终在 GLOBAL 锁内，防止回收另一活实例持锁执行中的任务。
- 取消：
  - 新增 `requestCancel(taskId)`：先查任务；不存在返回 404 且不 abort；queued/paused 只做队列取消；running 仅在它是当前 run 的 active task 时才触发对应 AbortSignal；陈旧/已完成 id 返回确定语义。路由不再直接调用无参数 `host.abort()`。
  - 取消时机：commit 开始前可取消；进入远端 commit/batch flush 后按原子提交策略完成或按预定义状态结算，不能留下半提交并被报告为未执行。
- 任务意图与结算：
  - `enqueue` 的幂等键包含同步意图（trigger class + direction + section）；只在同意图且现有任务处于 mergeable 的 `queued` 状态时合并。paused、退避中（nextAttemptAt 未到）或 running 的任务不原地覆盖 payload；手动请求不与自动退避任务合并。手动新任务可清除自身（新任务）的退避/暂停并按优先级调度。
  - 队列新增 `settle(taskId, outcome)`（或等价幂等 API）：对已 cancelled/终态任务不抛 `task-state`；complete/fail 可安全重入。runtime 失败清理对每个 deferred 任务隔离处理，保留并优先抛出原始错误；每个任务最终状态与磁盘队列一致。
- 无变化轮与最终一致性：
  - `wroteRemote` 由本轮实际远端变更（pushed/removed-remote/merge push 等 landed 记录）决定，不按 direction 推定；无远端变更时不写 manifest、不 flushBatch、不无意义推进 generation。
  - section digest 从扫描基线 + 本轮 landed 记录在收尾计算/更新；不在写前缓存上写最终 manifest；写后检查最终对象集合与 section digest 一致。
  - 自动轮结果统一回传给 `AutoSyncScheduler` 的收尾：history 追加、nextAttemptAt、失败计数（partial 计入失败口径）、重试定时、状态字段统一 v1/v2。

## 5. 分阶段实施计划

原则：阶段 1 先恢复 P1 的正确性/数据安全/锁归属；阶段 2 补齐 P2 与运行收尾、观测、路由；阶段 3 处理 P3 加固与未接入 provider。每个任务只在自己 worktree 分支修改列出的文件；同文件任务按依赖顺序串行合并。

### 阶段 1（P1）

#### T1 — Git committed-tree remote truth

- 问题 ID：S-03、S-08、S-10
- 涉及文件：`src/sync/v2/providers/git-provider.ts`、`src/sync/v2/providers/observe-git.ts`（如需）、对应 `git-provider.test.ts` / 新测试
- 根本原因：把共享工作树当远端读面；`getVersion` 与 `list/read` 来源不一致；工作树生命周期未隔离仓库身份、failure swallowed。
- 实现方案：按 4.3 改造 pin commit 的 committed-tree 读取；写 staging 与读隔离；所有工作副本写操作及残留读取走 workdir lock；batch abort/启动清理；connect 正确传播 fetch/merge 错误，检测 repoUrl/仓库身份变化并重建。
- 新增测试：commit 失败/crash 残留不可见；list/read/getVersion 同源；持锁读等待；repoUrl 切换；fetch/merge 失败传播；空新仓库不推旧历史；二进制/大文件读取。
- 依赖：无（可与 T2 并行）
- 回归风险：git plumbing 输出兼容、symlink/二进制、性能；清理只允许 v2 专属 workdir；测试不要碰用户真实仓库。
- 验收标准：旧 AUDIT-G1/G2 红→绿；新集成测试最终 git tree 与 provider list 一致；在崩溃注入后重启，未提交内容永不出现在 list；换仓库后读到的对象只来自新远端。

#### T2 — Canonical local view, path-scoped versions, no read-side seeding

- 问题 ID：S-02、S-28；验证假设 H1；为 S-01/S-24/H4 提供前置条件 API
- 涉及文件：`src/sync/v2/engine/assemble.ts`、`scan-scope.ts`、`section-scan.ts`、`sources.ts`、`local-readers.ts`、`host-restore.ts`、`routes/sync-v2.ts`、`routes/sync.ts`（seed 移入）、新增 `local-object-index.ts`/`version-catalog.ts`（命名可按仓库惯例）
- 根本原因：版本与存在性只按全局 hash/收窄选择扫描；读路径与写路径共用会落盘的 scope 读取。
- 实现方案：实现 4.2：LocalObjectIndex、VersionCatalog、路径守卫、保留内部路径 denylist、precondition 用 canonical view；seed 从读 scope 移出；restore 仅允许已知分区合法路径与该 path 的版本记录。
- 新增测试：HYP-1A 转绿；任意 hash 不能恢复到内部路径；合法原路径恢复仍工作；未选分区现存对象 precondition 不误判；首启播种不在 GET/diff/dashboard 中写盘；迁移构建 path 索引；reset/reload 后仍正确。
- 依赖：无；定义 T3/T4/T7 共用接口（先提交接口/契约测试）
- 回归风险：历史版本无法证明 path 映射时拒绝恢复（需迁移脚本/提示）；scope 与 canonical scan 拆分可能影响性能；read-only 路由行为变化。
- 验收标准：旧 `.tmp/audit-restore-path.test.ts` 的漏洞用例不再成立（拒绝或仅合法版本）；HYP-1A 转绿；`git status` 下只读路由测试无文件变化；最终目标文件字节与快照一致。

#### T3 — Conflict resolution state machine

- 问题 ID：S-01、S-17、S-24；验证并修复 H1/H4 对裁决的影响
- 涉及文件：`src/sync/v2/state/conflict-resolution.ts`、`conflict-store.ts`、`view-types.ts`、`engine/executor.ts`、`engine/runtime.ts`、`routes/sync-v2.ts`、新增冲突生命周期测试
- 根本原因：裁决只清记录/动单侧本机，不进入执行器下一轮计划；当前态校验只看旧记录；执行器双方不存在不调用收敛。
- 实现方案：按 4.1：durable pending resolution、三种选择的受保护写入/删除、当前态 hash 校验、失败保留 pending、下一轮消费与重开；`onPathConverged` 清理幽灵冲突；全过程受 mutation gate/coordinator 保护。
- 新增测试：三种选择各自下一轮收敛；远端变更/本机变更导致 `plan-changed` 不误覆盖；双方删除清冲突；重复提交幂等；部分删除失败重试收敛；多设备下一轮最终文件/远端/manifest 一致。
- 依赖：T2（LocalObjectIndex/version 写前条件）；建议 T3 合并后再开始 T4 的共享文件修改
- 回归风险：冲突 API 的 HTTP 语义、/undo 与 baseline 交互、已有 conflict-store 数据兼容；失败重试不得重复写。
- 验收标准：S-01/S-17/S-24 复现均转绿；每个选择后的下一轮最终本机/远端/基线三方状态符合选择；失败后冲突仍可见且可重试。

#### T4 — RunCoordinator and lock ownership (incl. cancel scope and queue recovery)

- 问题 ID：S-04、S-05、S-09、S-13
- 涉及文件：新增 `src/sync/v2/coordinator/run-coordinator.ts`（或 engine 内同级模块）、`engine/queue-registry.ts`、`engine/host-run.ts`、`engine/assemble.ts`、`state/task-queue.ts`、`routes/sync-v2.ts`、`sync/autosync-scheduler.ts`、`index.ts`
- 根本原因：锁在自动轮/队列生命周期中缺失或晚挂；取消不按任务范围；队列重载不复位回收状态。
- 实现方案：按 4.4 的协调器/锁层级/取消/队列重载；自动与手动共用入口；队列从创建起带 lock source getter；`requestCancel` 查任务并仅中止匹配 active；`invalidateLoaded` 重置 `recoverySettled`。
- 新增测试：REPRO-1（自动轮 acquire≥1）；REPRO-2（cancel 不存在/queued/paused 不影响在飞任务）；新进程首次 GET /tasks 触发回收时持锁；锁不可用延迟回收；长驻实例 reload 回收另一个崩溃实例的 running；两个真实进程共享 syncDir 的互斥测试。
- 依赖：T3（共享 runtime/routes 合并顺序）；T1 可并行
- 回归风险：锁顺序/重入、锁忙时返回码、取消竞态、路由 journal 重复；避免在无锁端口时静默降级。
- 验收标准：两进程并发时同一时刻只有一个写轮；自动轮锁计数大于 0；任何 cancel 只影响目标任务；reload 后僵尸任务可回收；所有锁失败均 fail-closed 或明确延迟，不无锁写。

**阶段 1 验收门槛**：T1–T4 全部通过；所有 P1 问题复现测试转绿；新增两进程互斥、冲突收敛、路径恢复、Git 崩溃残留集成测试；P1 列表为 0；`npm run typecheck`、相关测试通过；无未解决的 P1 依赖。

### 阶段 2（P2 + 运行收尾 + 假设 2/3）

#### T5 — Runtime/task lifecycle and finalization

- 问题 ID：S-07、S-14、S-15、S-16、S-18
- 涉及文件：`src/sync/v2/engine/runtime.ts`、`executor.ts`、`runner.ts`、`state/task-queue.ts`、`landed-baseline.ts`、`coordinator/host-autosync.ts`、`sync/autosync-scheduler.ts`、`routes/sync-v2.ts`
- 根本原因：任务幂等键不含意图/合并不区分状态；deferred 任务结算不幂等；v2 自动轮绕过统一收尾；manifest 提交按方向而非真实变更；分区摘要来自写前缓存。
- 实现方案：按 4.4 的意图键/合并规则、`settle` 幂等 API、取消窗口；统一 `runV2AutosyncRound` 结果交给 scheduler 收尾（history/retry/partial 计数）；`wroteRemote` 来自 landed 实际远端变更；digest 由扫描基线 + landed 计算；失败清理隔离并保留原始错误。
- 新增测试：无变化轮不写远端/不增 generation（旧 audit-noop 转绿）；pull/merge 后 section digest 与最终文件重算一致；手动意图不被退避/暂停吞；running 任务不被改 payload；cancel during commit 不残留 running/不掩盖原始错误；v2 自动失败后 history/nextRetry/partial 计数正确；多任务 deferred 收尾。
- 依赖：T4；T3（runtime/executor 上的修改已合并）
- 回归风险：任务合并策略可能产生更多任务需单轮顺序消费；manifest 生成与 tombstone/CAS 重试交互；取消语义需与 UI 对齐。
- 验收标准：相关旧复现转绿；最终 queue JSON、manifest generation、baseline、磁盘文件四者一致；任一收尾异常不掩盖原错误；调度器历史与重试断言通过。

#### T6 — Channel encryption detection, credential fingerprint and observation errors

- 问题 ID：S-06、S-11；验证假设 H3
- 涉及文件：`src/sync/v2/engine/host-diff.ts`、`host-run.ts`、`runtime.ts`、`providers/observe.ts`、`transport.ts`（映射）、`routes/sync.ts`（如需失效）、`safety-gate.ts` / `port.ts`（分类消费）
- 根本原因：加密能力只用 ENCRYPT 槽位布尔判定；run host 指纹不含密码值；观测把非可重试错误无差别折叠为 corrupt。
- 实现方案：区分 `canDecrypt`（ENCRYPT 或 DECRYPT）与 `canEncrypt`（ENCRYPT）；decrypt-only 允许解密读取/拉取，明确拒绝或降级需要重加密的写方向（不得用无密码明文覆盖）；进入 runtime 的加密决策使用二者；指纹加入密码值的不可逆、仅内存比较摘要（或 credential revision），任何变化触发 runtime 重建；验证 H3 后 provider/cipher 重建；同时收口 `makeLazySyncV2Groups` 的第二套 runtime 缓存（删除重复缓存或改走 RunCoordinator 的同一 runtime/指纹）；观测保留 auth/permission 分类/抛出结构化错误，更新安全门和 UI 映射。
- 新增测试：HYP-3 转绿（改密后重建 2 次）；仅 DECRYPT + 加密远端可拉取/diff；仅 DECRYPT 尝试推密文被明确拒绝且远端不变；ENCRYPT/两者均存行为不回归；401/403 不被标成 `unparsable`；时钟/摘要不写日志。
- 依赖：T5（共享 host-run/runtime）；T4（锁）
- 回归风险：安全语义（decrypt-only 是否能双向）、凭据哈希不得泄露、runtime 重建频率与性能、错误码/UI 文案变化。
- 验收标准：S-06/H3/S-11 用例通过；任何凭据值不落盘/日志/响应；解密-only 的最终远端不被明文覆盖；改密后使用新 key 成功解/加。

#### T7 — Diff observation snapshot, cache bounds and route hygiene

- 问题 ID：S-29、S-30、S-31；修复假设 H2（并发 observe/preview 串台）
- 涉及文件：`src/sync/v2/engine/diff-source.ts`、`engine/host-diff.ts`、`engine/port.ts`、`routes/sync-v2.ts`、`snapshot-objects.ts`（错误出口）
- 根本原因：observe/preview 通过仅 groupId 键的共享 Map 传递状态；lazy source 对任意 groupId 无界缓存；路由参数解析宽松、错误 detail 原样透传。
- 实现方案：`observe` 返回不可混淆的 observation handle/token，`preview(handle)` 只消费同一请求快照（一次性、TTL/LRU 上限）；端口将安全门、preview 绑定同一 handle；未知/非法 groupId 拒绝；`lastByGroup` 改为有界或不再长期保存；路由严格整数解析/上限/去重/非法参数拒绝；错误 detail 只回机器码或脱敏后文本。
- 新增测试：HYP-2 转绿（B 不读 A 缓存）；安全门与 preview 使用同一快照；大量不同 groupId 请求后缓存大小有界；GET/POST 只读路径无写盘；`/versions?limit=10abc` 等拒绝；含绝对路径错误不泄露。
- 依赖：T5（port/routes 合并顺序）；T2（scan scope 分离后路由只读签名稳定）
- 回归风险：角色/端口接口变化影响 dashboard/diff/conflict UI；安全门拒绝路径不能因缓存缺失变成假阴/假阳。
- 验收标准：并发 diff 压测无跨请求结果；缓存有界；路由畸形参数 4xx；错误响应不出现绝对路径/内部 detail。

#### T8 — GitHub REST provider correctness (before host wiring)

- 问题 ID：S-12、S-19
- 涉及文件：`src/sync/v2/providers/github-rest-provider.ts`、对应测试
- 根本原因：列举只取直接子项跳过目录；remove 的元数据损坏被当不存在。
- 实现方案：递归/树 API 列举并检测截断（截断即 corrupt），限制深度/数量；remove 仅在 404 缺失；元数据解析损坏/非对象报协议错，不静默成功。
- 新增测试：多级目录完整列举；截断/超限 corrupt；损坏元数据 remove 抛错且不发 DELETE；404 幂等成功；条件删冲突保持 409/412。
- 依赖：无（provider 内部）；接入宿主前必须完成
- 回归风险：GitHub API 限流、分页、tree 截断、私有仓库认证；未接入前隔离测试。
- 验收标准：AUDIT-H1/H2 对应场景通过；列举结果与真实树完整一致或明确 corrupt；remove 不产生假成功。

**阶段 2 验收门槛**：T5–T8 通过；S-06～S-16（除已安排后续的 P3）关闭；H2/H3 假设用例转绿；无变化轮最终远端 generation 不变；解密-only 与改密场景最终数据正确；并发 diff/取消/任务队列测试全部检查最终磁盘/远端状态。

### 阶段 3（P3 加固与安全门）

#### T9 — Provider edge hardening

- 问题 ID：S-20、S-21、S-22、S-26、S-27
- 文件：`providers/xml.ts`、`webdav-provider.ts`、`chunked-provider.ts`、`gist-provider.ts`、`http.ts`、`rest-provider.ts` 及对应测试
- 方案：XML 校验 Unicode 码点范围；WebDAV 拒绝 `.`/`..`/含 `/` 的解码段并做最终 URL 前缀校验；chunked domain 用完整域 id 的定长稳定哈希（保留旧格式兼容迁移）；Gist 严格 base64 校验；HTTP 跨域重定向只保留白名单头/剥离所有敏感头（含 REST 自定义头），禁止吞吐非必要头。
- 测试：越界实体、恶意 href、超长 id 碰撞、非法 base64、跨域 301/302/303/307/308 下自定义认证头不泄漏；最终请求头与目标 URL 断言。
- 依赖：无（与 T7 路由解耦）；T8 可与 T9 并行
- 风险：WebDAV 服务端编码差异、旧分块域命名兼容、重定向破坏合法鉴权流。
- 验收：旧复现 AUDIT-X1 等转绿；安全性质测试通过；未接入 provider 不改变生产可用路径。

#### T10 — State-store corruption and ordering semantics

- 问题 ID：S-23、S-25
- 文件：`state/unlanded-store.ts`、`state/task-queue.ts`、对应测试
- 方案：损坏 `unlanded.json` 不得当空台账覆盖，报 corrupt 并由调用方保留/暴露；`writeSnapshot` 把 journal 压缩失败处理为恢复/降级而非“已报错但状态已生效”；调整写顺序或引入可重放恢复，保证调用方失败语义与最终状态一致。
- 测试：注入 corrupt unlanded/recordRound 不清空；快照成功后 journal 失败最终可读回、返回值/错误语义明确；重启恢复一致性。
- 依赖：T5（队列文件改动合并后）
- 风险：旧损坏文件升级策略（备份/保留，不静默丢失）；容错与 fail-closed 平衡。
- 验收：损坏台账被保留且报出；队列操作错误语义与磁盘状态一致；崩溃后无丢任务/重复执行。

#### T11 — Wire or remove integrity/autosync safety APIs

- 问题 ID：S-32
- 文件：`coordinator/safety-gate.ts`、`security/provider-stack.ts`、`engine/runtime.ts`、`coordinator/autosync.ts`、相关测试
- 方案：选定并实现一种契约：对加密通道在提交前对相关远端对象调用 provider `checkIntegrity` 并经 `evaluateIntegrityGate`（`unsupported` 不得通过）；性能/批处理与失败路径纳入 runtime 最终化。对于 `createAutosyncController`：若无生产用途则删除并同步测试/文档，或将其接入唯一调度入口；不允许继续“存在但零调用”的假安全面。
- 测试：注入 mismatch/missing/unsupported 拒绝提交且远端/manifest 不变；ok 通过；无 ciphertext 通道不误伤；控制器调用接线（若保留）。
- 依赖：T5（runtime 最终化）、T7（同一观测快照）；必须在宣称 R-02 完整或接入新 provider 前完成
- 风险：额外远程读取性能与限流、`unsupported` 导致某些通道被拒、现有测试对安全门的期望变化。
- 验收：至少一条生产路径调用完整性校验；不存在无调用者却被叙述为生效的安全门；加密提交失败时最终远端不改。

## 6. 统一测试矩阵

| 类别 | 覆盖问题 | 夹具/形态 | 必须断言的最终事实（不只看返回值） |
|---|---|---|---|
| 单元测试 | 所有 | 纯函数/状态机：冲突生命周期、版本目录、队列合并、摘要计算、XML/base64/path 解析 | 计划/状态转移结果、拒绝条件、无副作用；纯函数输入输出 |
| 集成测试 | T1–T8、T11 | 临时 DSH_HOME + 真实适配器/文件存储 + 内存/临时 provider、`makeSyncV2Runtime` 真路径 | 磁盘最终字节、远端对象清单与 manifest、baseline、队列文件、冲突库一致 |
| 真实文件系统 | S-02、S-07、S-16、S-18、H1、H4 | `mkdtemp` 真实文件、真实 rename/写入、真实 ledger/queue；只读路由 mtime/清单不变 | 读写后文件 hash、无多余内部写、重启后状态仍正确；只读端点文件集合不变 |
| 多设备模拟 | S-01、S-07、S-18、T11、S-02 | 多个临时设备共享假远端/裸 Git/临时 WebDAV；交错同步、冲突、删除、改名 | 每个设备最终文件与共享远端对象集合、tombstone、代次；冲突解决后全部收敛 |
| 多进程并发 | S-04、S-05、S-09、S-13、H4 | 用 `child_process` 启动两个真实进程共享 syncDir、真实 env lock；同时 auto/manual/queue/restore | 只有一个写者；锁失败侧不写盘；队列/冲突/基线 JSON 与磁盘终态一致 |
| 网络异常 | S-10、S-11、S-12、S-19、S-27、T11 | 假 HTTP/WebDAV/S3/Gist 服务：401/403/404/412/429/5xx、超时、重定向跨域、截断列表、损坏元数据 | 错误分类正确；远端零改动/不假成功；认证头不泄漏；重试语义正确 |
| 任务取消 | S-13、S-14、S-16 | 路由层 + 真实队列 + 多任务 deferred；不存在/queued/paused/running/陈旧 id；commit 窗口取消 | 目标任务与当前 run 的最终状态；不相关任务继续完成；队列无僵尸；原始错误保留 |
| 崩溃恢复 | S-03、S-09、S-10、S-16、S-23、S-25 | 子进程写入/提交/快照/压缩期间被 kill；重启后读取 | 真实 Git tree 不含未提交内容；无永久 running；损坏台账不被静默清零；journal/snapshot 可重放 |
| 基线一致性 | S-01、S-07、S-18、S-24、T5 | 多轮无变化/单侧变更/双方变更/冲突后重试 | generation 仅在远端实际变更时递增；section digest 与按最终文件重新计算一致；baseline 只在本轮落地后推进 |
| 数据完整性 | S-02、S-03、S-06、H3、T11 | 恢复任意路径/保留路径、分块/加密文件、改密、integrity 注入 | 文件字节 hash 精确；外部文件不被改写；密文可解；integrity 失败不提交 |
| 全量回归 | 全部 | `npm run typecheck` → `npm test` → 相关 `npm run build`/`npm run smoke`/`npm run check:all`（时机按仓库规则） | 既有测试全绿、无新增 lint/架构/文档/路由围栏违规；不产生未忽略的临时文件 |

测试纪律：每个修复任务至少新增一条失败→通过的业务规则测例；集成测试必须读取最终磁盘/远端状态，不能仅断言 Promise 返回值；所有失败路径要断言“没有额外写入”。

## 7. 每阶段验收标准

### 阶段 1（P1）

- S-01～S-05 及 H1/H4 相关复现全部转绿；S-01 三种裁决下一轮最终状态正确。
- S-02：任意 hash 不能写任意路径；保留内部路径拒绝；合法恢复与撤销通过。
- S-03：Git 远端内容始终来自已提交树；崩溃/commit 失败残留不会被读到；换 repo/错误传播测试通过。
- S-04/S-05：自动轮与手动轮都整轮持锁；路由创建的队列首次读/写/recovery 都有锁；两进程实测互斥。
- 阶段 1 新增集成测试（真实文件系统、多进程、多轮冲突、最终数据断言）全部通过；无 P1 未关闭项。
- 代码质量门：`npm run check:all` 0 违规；相关类型检查通过；没有 `.tmp` 之外的临时产物。

### 阶段 2（P2 + 运行收尾）

- S-06～S-16（按任务覆盖）、H2、H3 关闭；旧复现（noop manifest、cancel、queue recovery 等）转绿。
- 取消测试覆盖不存在/queued/paused/running/commit 窗口；结束后队列无 `running` 僵尸；原始错误保留。
- 无变化轮远端无新 manifest/无 commit/push；多设备 simulated 同步无无限 generation 增长。
- 任务合并、退避、重试、历史、partial 计数与 v1 口径一致。
- 解密-only、改密、只读页不写盘、并发 diff 无串台、路由参数拒绝等终态断言通过；无新增 P2。
- 性能回归在可接受范围（diff 缓存有界、runtime 重建只在必要变化时触发）。

### 阶段 3（P3/加固）

- T9/T10/T11 全部关闭，或对明确不修项给出负责人、理由、临时缓解和后续日期；默认应全部修复。
- 安全门至少一个生产调用路径，并证明不成立时不会“假通过”；死亡 API 有明确删除或接线结论。
- 未接入 provider 的改动保持隔离，不影响当前生产；在 `github-rest`/`rest` 接入宿主前，T8 与 T9 必须完成。
- 全量回归与测试矩阵全部通过；文档/CHANGELOG（用户可见行为）与迁移说明同步；最终发布检查清单逐项打勾。

## 8. 最终发布前检查清单

- [ ] 32 个问题的最终状态表齐全：已修复（含提交/测试）/ 明确延期（理由、负责人、缓解）/ 不修；无未登记项。
- [ ] 4 个假设均有结论文档和对应自动化用例（H1/H2/H3/H4 正常行为测试已转绿）。
- [ ] P1=0，P2=0（或经用户明确书面接受并记录风险）；P3 全部有结论。
- [ ] 冲突裁决（三种选择）、版本恢复路径围栏、Git committed tree、协调器锁有独立集成测试并通过。
- [ ] 多进程真实互斥、任务取消、崩溃恢复、多设备、最终数据一致性测试全绿。
- [ ] `npm run typecheck`、`npm test`、相关 `npm run build`/`npm run smoke`、`npm run check:all` 按仓库规定顺序通过；无 flaky 重跑掩盖。
- [ ] 核验工作树干净；`.tmp/` 复现与计划文件均被忽略；未把临时文件带入提交。
- [ ] 升级/迁移路径验证：旧 conflict/unlanded/queue/version/snapshot 数据可读或明确报错，不在升级时静默丢数据；回滚方案存在（只回滚代码不丢用户数据）。
- [ ] 凭据零泄露复核：密码/token 不进日志、配置、响应、git 工作树；改密失效行为已验证；安全门（R-01/R-02/R-03）实际生效。
- [ ] 未接入 provider（`github-rest`/`rest`）在必要修复完成前仍未接入；若本次要接入，需单独设计评审与额外测试。
- [ ] 用户可见行为变化已写入 `CHANGELOG.md` 的 `## [Unreleased]`，相关 `docs/architecture/sync-rules.md`、契约/证据文档同步；发布说明包含限制与迁移提示。
- [ ] 最终人工冒烟：真实桌面 Profile 的首次同步、无变化轮、冲突裁决、取消、断网恢复、切换仓库各一次。

## 附：复现测试文件清单

- `.tmp/audit-conflict-resolve.test.ts`：S-01
- `.tmp/audit-noop-manifest.test.ts`：S-07
- `.tmp/audit-restore-path.test.ts`：S-02
- `.tmp/audit-orchestration.test.ts`：S-04、S-13、S-14
- `.tmp/audit-providers.test.ts`：S-03、S-08、S-09、S-12、S-19、S-20
- `.tmp/recheck-hypotheses.test.ts`：H1、H2、H3、H4
