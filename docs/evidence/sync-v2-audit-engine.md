# Sync 2.0 引擎审计（WS-0a · 只读）

> 定位：规则与事故的实测证据存档 ｜ 真源：对应复现脚本与单测 ｜ 最后核对：2026-12-27
>
> 作用域：`src/sync/**` 全部 + `src/routes/sync.ts`（25 条端点）。本文件是本次审计**唯一写入**的产物。
> 方法：`code-investigation` 口径 —— grep 定位 + 定点读，未整读任何 >400 行文件；未运行 `npm test` / `npm run build`；未改任何源码；未动 git 索引/历史。
> 证据口径：每条结论带 `路径:行号`，行号 = 本次审计读取的工作副本行号（工作区有他人在飞改动，若后续重排需按符号名复核）。
> 未确证项一律写「未确证」并给出「要看到什么才能确证」，汇总在 §8。
> 引用计划：`docs/plans/2026-12-02-sync-2-rearchitecture/implementation_plan.md`（下称「计划」），对策编号用其 §6.x / §10 编号。

---

## 0 读法（给 Wave 1 四个工程师）

| 你负责 | 先读 | 为什么 |
| --- | --- | --- |
| A 核心（FSM/队列/journal/StateStore） | §1.2 §1.3 §3（R-01/R-03/R-08/R-11）§5 | v2 要把 v1「一次 push 里串 11 步落盘」拆成阶段事务，先看清 v1 每步在哪落盘、失败留什么 |
| B 合并（handler 链/三方） | §2「三方合并」行、§3（R-04/R-05/R-13）、§4 合并三档 | v1 合并核可搬，但**基线语义**（本机最后推送 ≠ 双方上次一致）是 v2 必须换掉的地基 |
| C 通道（SyncProvider） | §1.1 通道表、§2「条件写」「capability 协商」「多 Provider」行、§3（R-02/R-06/R-09） | 四种通道的条件写能力互不相同，v1 用「各自方言 + 写后复核」硬顶，v2 必须显式建模为 capability |
| D 安全（加密/undo/恢复） | §3（R-02/R-07/R-12）、§5.1 密文格式 | 加密通道在 v1 让远端**内容不可见**，这条把内容级安全网整体关掉了 |
| E 编排 | §1.2 §2（队列/阶段进度/多 Provider）§3（R-08/R-10） | v1 没有持久队列，触发互斥靠内存标志，重启即失忆 |
| I 迁移 | §5 全节 | 保真字段清单与「远端不可见」边界决定迁移能否 dry-run 无损 |

---

## 1 架构现状图

### 1.1 分层与依赖方向（以实调用点为准）

v1 是**单引擎 + 单活跃通道**结构：一个 `SyncEngine` 实例绑定一个 `SyncTransport`，`sync-state.json` 一份，不按通道分。

| 层 | 模块 | 依赖方向（调用点） | 证据 |
| --- | --- | --- | --- |
| 引擎 | `src/sync/sync-engine.ts`（2214 行） | → transport.list/upload/delete：`:897`（经 `listRemoteSnapshotIndex`）`:1073` `:1293-1326` | `src/sync/sync-engine.ts:897`, `:1073` |
| 引擎 | 同上 | → `baseline-record.recordBaseline`：`:1020`（unchanged 短路）、`:1087`（正常提交） | `src/sync/sync-engine.ts:1020`, `:1087` |
| 引擎 | 同上 | → `merge.mergeSections`：`:1681` | `src/sync/sync-engine.ts:1681` |
| 引擎 | 同上 | → `ancestor.tryLoadAncestor`：`:1643-1651`（缺失静默降级） | `src/sync/sync-engine.ts:1643-1651` |
| 引擎 | 同上 | → `push-skip.resolvePushTargets`（唯一过滤点）：`:894`；→ `preserve-remote.remoteDropGuard`：`:933`（unlanded）/`:946`（export-failed） | `src/sync/sync-engine.ts:894`, `:933`, `:946` |
| 引擎 | 同上 | → `preserve-remote.preserveRemoteSections`：`:981` | `src/sync/sync-engine.ts:981` |
| 引擎 | 同上 | → `snapshot-crypto.encryptSectionsPayload`：`:995`；→ `layout.writeSnapshotToDir`：`:1070`；→ `snapshot-zip.buildSnapshotZip`：`:1364` | `src/sync/sync-engine.ts:995`, `:1070`, `:1364` |
| 调度 | `src/sync/autosync-scheduler.ts`（1768 行） | → engine.merge/applyMergePlan/push：`:940` `:1005` `:1111` | `src/sync/autosync-scheduler.ts:940`, `:1005`, `:1111` |
| 调度 | 同上 | → 配置/退避/监听/历史：`readConfig` `:790`、`computeFailureBackoffMs`（经 backoff）、`watcher.suspend()` `:800±`、`appendHistory` | `src/sync/autosync-scheduler.ts:790`, `:800` |
| 路由 | `src/routes/sync.ts`（1446 行，25 端点） | → engine.push `:484`、engine.pull `:552`、applyItems `:1021`、scheduler.runOnce `:1264` | `src/routes/sync.ts:484`, `:552`, `:1021`, `:1264` |
| 通道 | `src/sync/git/git-transport.ts`（1759 行） | → `layout.writeSnapshotToDir/readSnapshotFromDir`；→ `blob-store.gcBlobs` `:1666-1690` | `src/sync/git/git-transport.ts:1666-1690` |
| 通道 | `webdav` / `s3` / `gist` | → `snapshot-json.serializeSnapshot/deserializeSnapshot`（单文件布局 + 加密载荷） | `src/sync/snapshot-json.ts:4-13`, `:101`, `:120` |
| 状态 | `sync-state.ts` / `state-writes.ts` | 单例 `sync-state.json`，**无通道维度**；写入经进程内串行链 | `src/sync/sync-state.ts:26`, `src/routes/sync.ts:243`, `src/sync/state-writes.ts:122-129` |

三条结构性事实（v2 必须知道）：

| # | 事实 | 证据 |
| --- | --- | --- |
| S1 | 同一 home 只有**一份** baseline/祖pointer/墓碑/未落地集合，而 selection/autosync 配置是**按通道**的 → 切通道后基线与配置的维度不一致 | `src/sync/sync-state.ts:53-159`（无 channel 字段）对 `src/sync/sync-selection.ts:85`、`src/sync/autosync-config.ts:150`（per-channel） |
| S2 | 「活跃通道」是单值：`sync-config.json` 顶层 `transport` + 命名空间对象，不是 provider 列表 | `src/sync/sync-config.ts:8-12` |
| S3 | 状态写入只有**进程内**串行链，文件自述「不做跨进程文件锁」（issue #157）；`resolveDeviceIdentity` 首写 deviceId 是绕过该链的盲写 | `src/sync/state-writes.ts:14-15`, `:122-129`；`src/sync/sync-state.ts:311-324` |

### 1.2 一次 push 的分阶段时序（`SyncEngine.push`，`src/sync/sync-engine.ts:881-1115`）

| 步 | 动作 | 落盘 | 失败点 → 残留状态 | 能否续跑 | 会写坏基线？ |
| --- | --- | --- | --- | --- | --- |
| P0 | 参数安全校验：`includeSecrets ⇒ encrypt`、`encrypt ⇒ password` | 无 | 抛错（前置） | — | 否 |
| P1 | `pushTargets()`：读 state → 计算 held（点名 ∪ pendingMerge ∪ unlanded ∪ applying）→ 派生出推送上行集 | 无（只读） | `stateReadFailed` → 早退 `state-read-failed`（`:900`） | 是（下一轮重读） | 否 |
| P2 | `transport.list()`（**本轮唯一 list**）：既做远端推进检测，又做墓碑继承 | 无 | list 失败 ⇒ `remoteIndex.reason` 有值 ⇒ precheck 走「读不到≠没变」放行（`push-precheck.ts:50-53`） | 是 | 否（但埋 P3 风险） |
| P3 | 远端推进检测 `resolvePushBase`：base='' / list 失败 / latest===base / 收养本机自己上次被打断的推送 / 否则拒绝 | 收养时**写 state**（`baseline-heal.ts:67-84`） | 拒绝 ⇒ `{ok:false, conflict:true}`，**不 upload、不记基线**（`:929`） | 是（改走 merge） | 收养分支会把 `lastSnapshotId`/`sections` 推进到远端最新（仅当 `remoteDevice===本机 deviceId`） |
| P4 | `remoteDropGuard({reason:'unlanded'})` → 未落地/导出失败会整轮拒绝 | 无 | 非豁免 ⇒ `skipped:'unlanded-dropped'`，`snapshotId:''`（`:937`） | 是 | 否 |
| P5 | `sectionExport().pushSections(targets)` 导出本机分区 | 无（内存；RoundExportCache 仅在自动同步路径） | 单分区导出失败 → 告警 + 该分区不进载荷（`exportGuard`）；读不出 ≠ 没变（`local-changes.ts:30`） | 是 | 否 |
| P6 | 隔离轮（仅 `conflictsIntoIsolatingRound`）：下载远端 + `tryLoadAncestor` + `buildConflictIsolatedSnapshot` | 无 | 失败 ⇒ 回落普通轮 | 是 | 否 |
| P7 | `preserveRemoteSections`：把 held/failed 分区的**远端明文副本**沿用进载荷 | 无 | 取不到明文 ⇒ fail-closed `pushPreserveFailed`（`preserve-remote.ts:244-323`） | 是 | 否 |
| P8 | `pushStructuralFacts` + `encryptSectionsPayload` + 凭据载荷 + 会话台账/墓碑 | 无 | 加密抛错（密码缺失）⇒ 前置失败 | — | 否 |
| P9 | 「内容未变」短路：`!encrypted && !force && deletedNow===0 && diffSnapshotContent(latest,undefined,local)==='same-content'` ⇒ **只收养指针，不 upload、不建目录** | **写 state**（`recordBaseline(latest.id, …)`）+ **写祖先副本** | recordBaseline 失败 ⇒ 抛错；远端未动 | 是 | **是**（见 R-11：把 `lastSnapshotId` 指向**别的设备**的快照，祖先副本内容取本机 `pushedLocalSections` 子集） |
| P10 | `resolveDeviceIdentity`：首次生成 deviceId | **写 state**（盲写，绕串行链，`sync-state.ts:311-324`） | 写失败 ⇒ push 抛错 | 是 | 否（但并发可覆盖他人字段） |
| P11 | 组装 snapshot（manifest：schemaVersion/dshVersion/platform/sectionIds/containsSecrets/transport/sourceHome/deletedSessions/deviceId/deviceName/encrypted） | 无 | 无 | — | 否 |
| P12 | ① `writeSnapshotToDir(localSnapshotsDir/<id>)`（**仅非加密**）；② `transport.upload`；②·1 `pruneRemoteSnapshots` | ① 本地散文件快照；② 远端；②·1 远端删除 | ①失败 ⇒ push 失败（远端未动）；②失败 ⇒ 本地已有副本、远端未动；②成功而下一步失败 ⇒ **远端已前进** | 是（重推会命中 `unchanged` 或同 id 覆盖） | 见 P13 |
| P13 | ③ `recordBaseline(id, pushedLocalSections, …)` | **写 state + 祖先副本 + prune 祖先** | 失败 ⇒ **远端已前进、本机基线滞后**；自愈只走 `adoptOwnRemoteHead`，且要求 `remoteDevice===本机 deviceId`（`baseline-heal.ts:58-60`）→ 换机/换 deviceId 场景永久卡在 `push-remote-advanced` | 部分（同机可自愈，异机不可） | 是（滞后基线会导致下一轮误判「远端推进」或重复推送） |

返回语义（v2 要保留的可解释面）：`skipped` 共 5 值 —— `'unchanged'`（`:1030`）、`'all-unlanded'`/`'all-conflicted'`（`push-skip.ts:300-310`）、`'unlanded-dropped'`（`:937`）、`'all-conflicted'`（隔离轮无脏改动 `:972-976`）。

### 1.3 一次 pull 的时序（`pull`，`src/sync/sync-engine.ts:1342-1398`）

| 步 | 动作 | 落盘 | 失败点 → 残留 |
| --- | --- | --- | --- |
| L0 | 校验 importer 注入 | 无 | 抛错 |
| L1 | `convergeResidue(false)` 收敛上次崩溃残留（dryRun） | 只读 | — |
| L2 | `transport.list()` | 无 | 空远端 ⇒ `sync.remoteEmpty`（`:1351-1353`）；list 抛错 ⇒ 冒泡 |
| L3 | `transport.download` → `prepareSnapshot`（解密/拒 containsSecrets） | 无 | 解析/解密失败 ⇒ 抛错（密文坏 = 硬失败） |
| L4 | `stripTombstonedSessionsInPlace` + `decryptSnapshotCredentials` | 无（内存） | 凭据解密失败 ⇒ 抛错 |
| L5 | `snapshotToZip`（临时 ZIP，含 `integrity/checksums.json` + `manifest.json`）→ `importer.analyzeImport` → `createImportPlan(strategy:'merge', resolutions:{})` | 临时 ZIP 目录 | `finally` 删除临时目录（`:1398`） |
| L6 | `needsReview` 判定 + 拼 message（changesSummary/tombstoneNote/analysisNote/residueNote） | 无 | — |

**结论**：v1 的 `pull` 是**只读差异预览**，不写本机、不写基线、不落盘（除临时 ZIP）。真正的落地在 `applyMergePlan`/`applyItems`（§1.4）。

### 1.4 merge 与 applyMergePlan（风险最集中处）

`merge`（`:1596-1685`）：`convergeResidue(true)` → list → download → **墓碑剔除前**记录远端分区观测（`:1618-1631`）→ `tryLoadAncestor`（缺失/损坏 ⇒ 两方合并，绝不上抛，`:1643-1651`）→ 加密祖先用本次密码解密，失败降级为无祖先（`:1655-1667`）→ 本地现场导出 → `mergeSections` → 返回 plan。**零写入**。

`applyMergePlan`（`:1924-2100`）：

| 步 | 动作 | 落盘 | 失败点 → 残留 |
| --- | --- | --- | --- |
| M1 | `convergeResidue(false)`；`prepareApplyBundle`（会话落地必须伴随 workspaces） | 可能写 state（残留收敛） | 失败 ⇒ 早退 |
| M2 | `snapshotToZip` → `planMergeApply`（**两趟** + 逐项 `useImported`，不再全局 replace） | 无（探测零写入） | — |
| M3 | `gatePluginInstalls` → 空 plan 早退 | 无 | — |
| M4 | `createMergeApplySnapshot` 兜底（导入前整包快照） | 写备份包 | 失败 ⇒ `ok:false` + `preApplySnapshotFailed`（**不落地**） |
| M5 | `markApplyingSections`（**先记账后写盘**） | **写 state**（applyingSections） | 失败 ⇒ 整轮失败，未写盘 |
| M6 | `executeImportPlan(confirm:true, rollbackOnError 缺省 true)` | 写配置树 + 可能写 state | 失败且 rollback ⇒ `rollbackForFailure`；`rb.full` 才 `clearApplyingSections`；否则**留 applying 残留**（下一轮 `convergeApplyingResidue` 处理） |
| M7 | 成功 ⇒ `applyPluginRemovalStep` → `projectApplyReport` → `recordPluginRemovalUndo` → `roundExportCache.invalidate` → `settleApplyOutcome` | 写 state（unlanded/appliedSections） | — |
| M8 | `landed===null \|\| partial` ⇒ **不推进基线**；否则 `recordBaseline(tempSnapshot.id, landed, …, {remoteSnapshotId, remoteSections, preserveAncestor?, pendingMerge?})` | **写 state + 祖先副本** | 失败 ⇒ 本机已落地、基线滞后（等同 P13 的后果） |

---

## 2 能力矩阵（对照任务书 9 个能力面）

判定口径：**能** = 有单一实现且被主路径强制走；**半** = 存在但覆盖不全/需人工/粒度粗；**不能** = 无实现。

| 能力面 | 判定 | 实现位置与关键限制 | 证据 |
| --- | --- | --- | --- |
| 内容 hash 判变化 | **能** | `hashSection` 是唯一权威（JSON 键序规范化 + 文件分区按 `relativePath+sha256` 有序清单）；`hasLocalSectionChanges` 对「读不出」返回 true | `src/sync/sync-state.ts:180-192`；`src/sync/local-changes.ts:19-47`、`:30` |
| 三方合并 | **半** | 决策核完整（skip/useRemote/keepLocal/merge/conflict 五态，`merge≠useRemote`）；但**祖先 = 本机最后一次推送内容**，不是「双方上次一致内容」→ 多设备/窄化推送后大量 `no-ancestor` | `src/sync/merge.ts:40-47`、`:387-576`、`:483`、`:528`；`src/sync/sync-engine.ts:1020`、`:1087`；`src/sync/baseline-record.ts:117` |
| 墓碑（删除不复活） | **半** | 链条完整（deletedNow/inherited/撤销/剔除）；但硬上限 5000 且只取**最新一份** manifest，且只在 `sessions` 分区实际上行时传播 | `src/sync/session-tombstones.ts:29`、`:50-84`、`:157-165`、`:181-198`；`src/sync/sync-engine.ts:1016` |
| 版本协调（generation/parent） | **不能** | 只有「快照 id 指针 + 时间排序」，无 generation/parentGeneration、无跨设备因果链 | `src/sync/sync-state.ts:53-159`（无 generation 字段）；`src/sync/git/git-transport.ts:533`（按 `createdAt` 字符串排序取 latest） |
| 条件写 | **半** | 索引级有条件写：webdav `If-Match`/`If-None-Match`、s3 `if-match`/`if-none-match`/OSS `x-oss-forbid-overwrite`、gist **无条件写 + 写后复核**；但**快照对象本身无条件写**，且加密快照 sections 恒空 ⇒ 无法内容比较 | `src/sync/webdav/webdav-transport.ts:92-98`；`src/sync/s3/s3-transport.ts:65-86`、`:415-440`；`src/sync/gist/gist-transport.ts:98-104`；`src/sync/transport.ts:120-131` |
| capability 协商 | **不能** | `SyncTransport` 是固定 6 方法接口，能力差异全靠各自 try/catch 与方言；`probe?` 可选且只证明「能读」，git 分支明说「写权限未验证」 | `src/sync/transport.ts:132-149`、`:186`；`src/sync/git/git-transport.ts:759-775` |
| 队列（持久任务） | **不能** | 只有内存 `pendingTriggers` Map + 单槽 run 注册；重启即失忆；冲突只能报 `RunConflictError` | `src/sync/autosync-scheduler.ts:341`（字段）、`:747-790`（互斥与排空） |
| 阶段进度 | **不能** | 引擎无 progress 回调、无阶段枚举；进度只能由调度器事后推算 | `src/sync/sync-engine.ts:881-1115`（无 progress 参数/回调） |
| 多 Provider 编排 | **不能** | 单活跃通道单值配置，无 provider 列表、无 fan-out、无部分成功聚合 | `src/sync/sync-config.ts:8-12`、`:60`；`src/utils/shared-constants.ts:58`（4 通道常量） |

---

## 3 数据丢失与静默覆盖风险清单（红队主输入）

严重度：**P0** = 可丢用户内容且无副本；**P1** = 需用户介入/可自愈但会误导；**P2** = 局部退化。
「v2 对策」引用计划 §6.x / §10 编号。

### R-01 远端「被清空/骤降」时无任何拦截，本机会把它当首推覆盖上去 — P0

- **触发**：远端被别人清空、切了个空仓库/空目录、另一设备的错误首次推送把 `latest` 推到一份几乎为空的快照、或索引/mani 读不到导致 `list` 返回空。
- **现状行为**：`resolvePushBase` 在 `metas` 为空时**直接放行**（`base!==''` 也放行），随后正常 upload 并把基线推进到新 id。没有任何「对象数/分区数骤降」比较。唯一的丢弃守卫只覆盖 `unlanded`/`export-failed` 两类。
- **证据**：`src/sync/push-precheck.ts:49-57`（空列表放行）；`src/sync/preserve-remote.ts:181-200`（守卫只认两类判据）；`src/sync/sync-engine.ts:1087`（照常记基线）；`src/sync/content-diff.ts:56-79`（`unknown` 时不比较，调用方自行回落）。
- **丢什么**：远端其它设备尚未被本机同步的内容，在云端被本机版本覆盖；且本机基线已推进 ⇒ 无法再从远端恢复。
- **v2 对策**：§6.2 `checkIntegrity` 四态 + §10 B7（objects 骤降 >30% 或 manifest 损坏 ⇒ 拒绝提交转 `conflict`）；§6.3 `conflict` 态不可自动越权到 `committing`。

### R-02 加密通道让远端「内容不可见」，内容级安全网整体失效 — P0

- **触发**：用户为通道设置加密密码（或勾选导出密钥，强制 encrypt）。
- **现状行为**：加密快照 `sections` 恒为 `{}`（manifest 只存非秘密参数）⇒ ① 内容比对 `diffSnapshotContent` 返回 `unknown` ⇒ 「内容未变」短路失效（每轮都真推）；② 远端推进检测退化为 id 比较；③ 无从做 objects 骤降/完整性校验；④ webdav 的「同 id 且 sectionsEqual 就跳过 PUT」对加密恒不成立。
- **证据**：`src/sync/git/git-transport.ts:526`（`sections: {}`）；`src/sync/content-diff.ts:57-60`（空观测 ⇒ unknown）；`src/sync/sync-engine.ts:1023-1024`（encrypted 直接跳过短路）；`src/sync/webdav/webdav-transport.ts:396-400`（加密一律上传）；`src/sync/snapshot-crypto.ts:24-48`（密文载荷，manifest 只留 info）。
- **丢什么**：不直接丢内容，但让 R-01/R-06 在加密通道**完全失去检测能力**；密文错配（换了密码/换了 info）只有下载解密才暴露。
- **v2 对策**：§6.2 `checkIntegrity` 与 `object-version` 能力必须对加密对象仍成立（完整性只验字节/引用，不解密）；§6.1 `ManifestV2.objects` 需允许「sealed 对象的 hash 由密文字节算」。

### R-03 manifest 损坏 = 快照静默消失（三种通道三种命运） — P0

- **触发**：远端文件被截断/合并冲突写坏/手工编辑/传输中断。
- **现状行为**：git `list` 对 `manifest.json` 读不出（`readDirManifest` 返回 null）**静默 continue**，该快照从列表消失；webdav/s3 索引条目与对象分离（索引可写成功而对象没写）；`readSnapshotFromDir` 在真读时抛错（好），但**选择 latest 时用的是 list 的结果** ⇒ 坏快照不会被选中，用户只看到「远端快照变少了」。
- **证据**：`src/sync/git/git-transport.ts:503-506`（`m === null) continue`）、`:526-530`（encrypted 解析失败 continue）；`src/sync/layout.ts:253-273`（真读时的字段校验）；`src/sync/webdav/webdav-transport.ts:451-470`；`src/sync/s3/s3-transport.ts:358-380`。
- **丢什么**：不丢本机数据，但**丢掉「远端出过事」这件事的事实**，配合 R-01 就变成静默覆盖。
- **v2 对策**：§6.2 `list` 必须返回可区分的「损坏条目」（不能与「不存在」混同）；§10 B7 把 manifest 损坏直接判 `conflict`；§6.3 `verifying` 阶段。

### R-04 分区级裁决会整区吞掉叶级待裁决 — P0

- **触发**：某分区同时有 N 个叶级冲突，用户在 UI 上对该分区点「用远端/用本机」。
- **现状行为**：v1 已修掉「全局 replace 兜底」（旧实现把被放行分区内的叶级 Conflict 不分来源统一翻成 Update），现口径是逐项 `useImported` 并标 `conflict.decidedBy:'section'`，**但裁决单位仍是分区** ⇒ 一个分区级决议 = 该分区全部未单独裁决的叶一起按远端覆盖。
- **证据**：`src/sync/merge-apply-plan.ts:1-30`（旧坑与现口径自述）、`:53-89`（两趟 + 逐项 resolutions）；`src/sync/sync-engine.ts:1740-1844`（`applyMergeResolutions`，本次未逐行核，见 §8）。
- **丢什么**：用户只想覆盖一个键，结果整分区的本机改动被远端版本盖掉（有 `createMergeApplySnapshot` 兜底可恢复，故列为可自救的 P0）。
- **v2 对策**：§6.5 `MergeOutcome`/`MergeConflictReason` 明确「delete-vs-modify 一律 conflict」；§10 B1（所有写路径必带 `expectedCurrentHash`，冲突只进 `skipped`）；§6.4 `UndoPlan` 让整区覆盖可精确撤销。

### R-05 基线语义 ≠ 共同祖先，多设备合并恒退化为 no-ancestor — P1

- **触发**：两台设备交替推送同一分区；或本机用「窄化推送」（只勾部分分区）推过一次。
- **现状行为**：`recordBaseline` 收到的 `sections` 是 `pushedLocalSections`（**本轮真正推上去的那批**），祖先副本同源取这份子集 ⇒ 未被本机推过的分区**永远没有祖先值**，`mergeSectionTriple` 对它判 `conflict(no-ancestor)`；`ancestorId` 指向的快照目录还可能被 `pruneAncestors`（保留 10）删掉。
- **证据**：`src/sync/sync-engine.ts:1004`（`pushedSections`）、`:1020`、`:1087`；`src/sync/baseline-record.ts:112-137`（祖先副本取 `opts.ancestorSections ?? sections`）；`src/sync/merge.ts:483`、`:528`；`src/sync/ancestor.ts:41`（缺失⇒undefined）、`:172`（`pruneAncestors` 保留 10）。
- **丢什么**：不直接丢，但把用户逼到 R-04 的整区裁决入口 —— 合并的正确性被「有没有祖先」决定，而不是被内容决定。
- **v2 对策**：§6.1 `ManifestV2.parentGeneration` + §6.2 `getVersion`；v2 基线必须记「双方上次一致的对象 hash」而非「本机最后一次推送」。

### R-06 索引/条件写的方言差异留下了「假成功」窗口 — P1

- **触发**：并发两台设备写同一通道；gist 无条件写；s3 的 OSS 方言。
- **现状行为**：webdav 用 ETag 条件写、s3 用两种方言（`if-match` 与 `x-oss-forbid-overwrite`）、gist **完全不支持条件头**只能写后复核（3 轮）。s3 的 `reassertIndexEtag` 自述**非原子**（HEAD 复核与原写之间仍有窗口）。索引缺失但远端有内容时，webdav/s3 都选择「零写入中止」（这条是对的）。
- **证据**：`src/sync/webdav/webdav-transport.ts:92-98`、`:375-450`；`src/sync/s3/s3-transport.ts:65-86`、`:415-440`、`:441-470`；`src/sync/gist/gist-transport.ts:98-104`；`src/sync/transport.ts:120-131`。
- **丢什么**：gist 通道上「别人在我们读与写之间插入」的更新会被覆盖（自述残余限制）；OSS 方言下只报 `FileImmutable`，不区分并发。
- **v2 对策**：§6.2 `ProviderCapability='conditional-write'` 缺失时必须 `unsupported` 且镜像模式降级为「单写者 + 版本复核」，禁止静默成功。

### R-07 祖先副本丢失的四种路径 — P1

- **触发**：换机器/换 home、`pruneAncestors` 保留 10 份被推掉、加密祖先解密失败、`preserveAncestor` 时不写新副本。
- **现状行为**：`tryLoadAncestor` 缺失/损坏一律返回 `undefined`（**不告警**）⇒ 静默两方合并；加密祖先用本次密码解密，失败也降级；`preserveAncestor=true` 时 `ancestorId` 保持不动，可能长期指向已被裁掉的目录。
- **证据**：`src/sync/ancestor.ts:16`（`DEFAULT_ANCESTOR_KEEP=10`）、`:41`、`:172`；`src/sync/sync-engine.ts:1643-1667`；`src/sync/baseline-record.ts:166`（`!preserveAncestor` 才写 ancestorId）。
- **丢什么**：不丢内容，但每次「无祖先」都把三方合并降级为冲突，长期表现是「用户被迫反复人工选边」。
- **v2 对策**：§6.1 `parentGeneration` 让祖先成为 manifest 的可寻址事实；§6.3 加显式 `recovering` 态而不是静默降级。

### R-08 「部分成功」与「整体成功」的边界靠调用方自觉 — P1

- **触发**：导入部分分区失败、`applyingSections` 残留、`contractViolation`（`ok && unlanded>0`）。
- **现状行为**：调度器已做三层区分（`partialApply` / `contractViolation` / `conflictStatus>=partial`），`applyItems`/`applyMergePlan` 在 `landed===null||partial` 时**不推进基线**（对的）；但真相来源是「引擎返回的 `ineffectiveSections` + state 里的 `unlandedSections`」，一旦某条路径没把 ineffective 归属出来，`hasUnattributedIneffective` 会把 applied 全记成未落地（保守），反之漏记就会把未落地当已落地。
- **证据**：`src/sync/autosync-scheduler.ts:1005-1080`（`contractViolation`）、`:1145-1160`（conflictStatus）；`src/sync/sync-engine.ts:2101-2199`、`:1924-2100`；`src/sync/unlanded.ts:66-87`、`:97-113`；`src/sync/partial-apply.ts:189-220`。
- **丢什么**：漏记 ⇒ 未落地分区被当已落地 ⇒ 下一轮按「已同步」跳过，远端/本机差异永久化。
- **v2 对策**：§6.4 `SyncTask.state='failed'` + `progress{done,total}` 让「部分」成为一等状态；§6.3 `partially_completed` 终态。

### R-09 blob 仓 GC 依赖「本地能读到全部引用」，读不到就删在用的 — P0（条件触发）

- **触发**：git 工作副本里某个快照目录 `manifest.json` 坏了（被跳过 ⇒ 目录仍在但 refs 仍可读，安全）；或 `.blobs.json` 解析失败（`readable=false` ⇒ 本轮放弃，安全）；**或快照目录在本地不存在**（部分物化/sparse 未覆盖/被 sparse cone 排除）。
- **现状行为**：`gcBlobStore` 只枚举 `snapshots/`（明文散目录）下的 `.blobs.json`，把结果当全部引用集；任何解析失败即整轮放弃（这条是安全阀）。但「目录不存在」不会被判成不可读 —— 它只是不贡献引用 ⇒ 里面对应的 blob 会被判「无人引用」，超过 10 分钟保护窗口即删。
- **证据**：`src/sync/git/git-transport.ts:1666-1690`（枚举范围 + `readable` 只由 parse 失败置 false）；`src/sync/blob-store.ts:210-233`（保护窗口 10 min、只删不在 referenced 的）；`src/sync/blob-store.ts:227`；`src/sync/layout.ts:347-359`（缺 blob ⇒ `refsToSection` 硬失败，不降级）。
- **丢什么**：被引用但未物化的 blob 被删 ⇒ 该快照下载**硬失败**（好在不静默降级成空分区）。
- **v2 对策**：§6.2 `list`/`getVersion` 必须能证明「引用集完整」；§6.1 `ManifestV2.objects` 让引用集不依赖本地工作副本；GC 只在 `verifying` 通过后执行。

### R-10 重启即失忆：没有任务持久化，崩溃后只剩「残留收敛」 — P1

- **触发**：进程被杀、断电、宿主重启，发生在 `applyMergePlan` 的 M5-M7 之间或 push 的 P12-P13 之间。
- **现状行为**：`applyingSections` 是唯一的持久痕迹，`convergeApplyingResidue`/`convergeResidue` 只能做「按 hash 判断是否已落地」的收敛；触发排队（`pendingTriggers`）与退避计划（`lastRunNextRetryAt`）在内存里，重启后丢失。
- **证据**：`src/sync/sync-engine.ts:764`（convergeApplyingResidue 接线）、`:1347`、`:1597`、`:1962`；`src/sync/apply-accounting.ts:218`；`src/sync/autosync-scheduler.ts:341`、`:747-790`；`src/sync/autosync-backoff.ts:41-63`。
- **丢什么**：不丢内容；丢的是「这次操作发生过」的事实与重试计划。
- **v2 对策**：§6.4 `TaskQueue.recover`（`running → queued`）+ `tasks.journal.jsonl` 追加写；§6.6 `ChangeRecord{txId}`。

### R-11 基线推进到「别人的快照」并写一份只含本机子集的祖先副本 — P1

- **触发**：本机内容与远端最新快照**内容一致**（`diffSnapshotContent==='same-content'`），但那份快照是另一台设备推的；或本机是窄化推送。
- **现状行为**：`recordBaseline(latest.id, pushedLocalSections, …)` —— `snapshotId` 用**远端 id**、祖先副本内容用**本机 `pushedLocalSections`**（可能是 `snapshotPlainSections` 的真子集）。于是 `ancestorId` 指向一份「id 是别人的、内容是本机子集」的祖先；`remoteSections` 记的是远端快照自己的 sections（这条是对的）。
- **证据**：`src/sync/sync-engine.ts:1020-1035`、`:1087-1095`；`src/sync/baseline-record.ts:112-137`、`:166`。
- **丢什么**：不直接丢；但下一轮合并里，未被本机推过的分区在这份祖先副本里不存在 ⇒ R-05 的 no-ancestor 冲突。
- **v2 对策**：§6.1 `generation` 单调 + `parentGeneration` 显式祖先；祖先内容必须与 generation 一一对应，禁止「id 借用」。

### R-12 状态写入只有进程内串行，两个写者可互相覆盖字段 — P1

- **触发**：桌面 App 与 CLI 同时跑、两个 DSH 实例共享同一 home、或 `resolveDeviceIdentity` 的盲写与链上写并发。
- **现状行为**：`updateSyncStateKeys` 是「链内重读 + 定向 patch」，跨进程无锁（文件自述属 issue #157）；`resolveDeviceIdentity` 首次生成 deviceId 走 `saveSyncState` **整份写**，与链并发时会把对方的字段回滚。
- **证据**：`src/sync/state-writes.ts:14-15`、`:122-129`、`:139-165`；`src/sync/sync-state.ts:311-324`、`:339-349`；`src/sync/fs.ts:61-95`（原子写只保证单次写的完整，不保证读改写互斥）。
- **丢什么**：`lastSnapshotId`/`sections`/`unlandedSections` 等字段被回滚 ⇒ 基线退步（等价 R-01 的前置条件）。
- **v2 对策**：§6.4 `TaskQueue` 落盘 + §6.1 schema 单一写入者；v2 必须给 state 加锁或改「账本 + 追加 journal」。

### R-13 墓碑的三个失效面 — P1

- **触发**：删除累计超过 5000；远端最新快照不是本机推的；`sessions` 分区本轮被扣下/未选。
- **现状行为**：`MAX_SESSION_TOMBSTONES=5000` 且截断保留**最新**（老删除被丢）；`remoteTombstonesOf` **只取最新一份** manifest（旧快照的继承会复活已撤销墓碑 —— 这条是刻意的，但意味着「链断了就丢」）；push 的 unchanged 短路条件包含 `deletedNow.length===0`，反过来说：**本轮没有新删除时**墓碑不通过新快照传播。
- **证据**：`src/sync/session-tombstones.ts:29`、`:50-84`、`:157-165`；`src/sync/sync-engine.ts:1016`（短路条件）；`:1006-1011`（台账/墓碑随 manifest）。
- **丢什么**：已删会话在别的设备/旧快照上复活（`stripTombstonedUnits` 靠 manifest 的 `deletedSessions`，没有就放过）。
- **v2 对策**：§6.1 `ManifestV2.tombstones` 成为结构化集合（可合并、可增量），不再依赖「单一最新快照携带」；§10 B6。

### R-14 历史文件损坏会让整轮自动同步失败 — P2

- **触发**：`sync-history.json` 被写坏/被手工编辑。
- **现状行为**：`readSyncHistory` 对损坏 JSON **抛错**（不是返回空），`appendAutosyncEntry` 不吞 ⇒ 调用方（调度器 `appendHistory`）抛错 ⇒ 整轮失败。历史是**观测数据**，却成了同步的硬依赖。
- **证据**：`src/sync/sync-history.ts:70-118`、`:120-135`；`src/sync/autosync-scheduler.ts:790-935`（appendHistory 调用点）。
- **丢什么**：不丢内容，丢可用性（且会被计成失败轮）。
- **v2 对策**：观测数据与权威状态分离（§6.4 journal 与 tasks 分离；§10 B2「无无法解释状态」）。

---

### 3.1 R-01…R-14 在 v2 的落地对照（阶段 5 验收口径）

本表回答「每条风险在 v2 究竟有没有拦截、有没有带编号的用例」，是计划 §10 之外的**第二条验收线**。
计数口径：`grep -rn "R-NN" src/sync/v2/ --include=*.ts` 排除自身测试后的实现提及数 / 含 `*.test.ts` 与 `tests/` 的用例提及数。**用例数不是质量证明**，只证明「这条风险在 v2 里被点名覆盖过」；判定看落点是否真拦得住。

| R | 拦截实现（主落点） | 用例 | 判定 |
| --- | --- | --- | --- |
| R-01 远端骤降无拦截 | `coordinator/safety-gate.ts` 三类门：remote-vanished / remote-objects-collapsed（阈值 >30%）/ remote-sections-collapsed；拒绝即 `conflict` 且**执行器零调用** | 10 / 36 | 覆盖 |
| R-02 加密通道内容不可见 | `coordinator/safety-gate.ts` encrypted-sections-empty / encrypted-section-not-marked / mismatch / missing / **unsupported 一律拒绝**；`security/integrity.ts` 密文 hash + 解密双校验 | 29 / 57 | 覆盖 |
| R-03 manifest 损坏 = 快照静默消失 | `model/manifest.ts` `readManifestV2` 三态 ok/missing/corrupt，损坏判定**先于**缺失；`providers/errors.ts` 目录确认不存在 ≠ 空 | 20 / 56 | 覆盖 |
| R-04 分区级裁决吞叶级 | `core/merge.ts` `mergeFileSet` 逐路径独立裁决；`engine/sources.ts` 任一侧给不出「有/无 + hash」即报未知，不并进「没差异」 | 6 / 16 | 覆盖 |
| R-05 基线语义 ≠ 共同祖先 | `migrate/plan.ts` `baseline.provenance='v1-local-push'` + `generation:null`；`model/manifest.ts` 代际一一对应约束 | 4 / 12 | 覆盖 |
| R-06 条件写方言差异 | `providers/*` 能力声明（git 明确不做条件写，不谎报）+ `providers/write-guard.ts` | 10 / 24 | 覆盖 |
| R-07 祖先副本丢失四路径 | `core/merge.ts:153` 两侧都新增且不同 → **显式报冲突，绝不做两方合并**；`:8` 明令禁止 handler 「顺手猜一个」 | 4 / 11 | 覆盖 |
| R-08 部分成功边界靠自觉 | `coordinator/sync-group.ts` partially_completed 是一等终态；notLanded = 队列 − landed，baseline 只含 landed | 4 / 10 | 覆盖 |
| R-09 blob 仓 GC 引用集不全 | **v2 不做 blob GC**（见下）＋ `contracts.ts:61` `ManifestV2.objects` 让引用集不依赖本地工作副本 | 0 / 3 | 覆盖（口径见下） |
| R-10 重启即失忆 | `state/task-queue.ts` 追加写 journal（`running → queued` 恢复）；退避计划落盘 | 4 / 9 | 覆盖 |
| R-11 基线推进到别人的快照 | `model/manifest.ts` generation 与祖先内容一一对应；迁移固定 `generation:1 / parentGeneration:null`，不伪造可继承祖先 | 6 / 9 | 覆盖 |
| R-12 状态写入只有进程内串行 | `state/task-queue.ts` 单写者 + 锁回收；`engine/port.ts:142` `runKey` 作幂等锚（同键并发只执行一次） | 5 / 15 | 覆盖 |
| R-13 墓碑三个失效面 | `model/manifest.ts:509` 墓碑合并、`:590` 软上限 5000（超出分代淘汰，不无限增长） | 7 / 11 | 覆盖 |
| R-14 历史文件损坏阻断整轮 | `state/task-queue.ts:18`「损坏 ≠ 空」、`:30` 一条旧记录不该让整条队列打不开 | 3 / 5 | 覆盖 |

**R-09 的口径必须写清，否则容易被读成「漏了一条」**：v1 的病根是 `gcBlobStore` 只枚举本地能读到的 `.blobs.json` 并把结果当**全部**引用集，「目录不存在」不被判成「不可读」而只是「不贡献引用」⇒ 仍被引用但未物化的 blob 被删。v2 的处置是**两条一起**：① 引用集搬进 `ManifestV2.objects`（`contracts.ts:61`），不再来自扫目录；② **不实现 GC**，于是「引用集不全就删」的触发路径不存在。守卫在 `tests/sync-v2-r09-no-blob-gc.test.ts`（3 用例）：v2 源码出现任何 GC 入口即失败，强制先解决「目录不存在 ≠ 无引用」并补删除面用例；另有一条自检防守卫写空。**将来谁要加 GC，这条测试就是闸门。**

## 4 v1 可复用清单

### 4.1 直接复用（零改动，签名照搬）

| 函数 | 签名 | 证据 | v2 用途 |
| --- | --- | --- | --- |
| `hashSection` | `(data: SectionData) => string` | `src/sync/sync-state.ts:180-192` | `ContentHash` 计算源（v2 侧加 `sha256:` 前缀即可，勿改算法） |
| `atomicWriteFile` | `(target: string, data: string \| Uint8Array, opts?) => Promise<void>` | `src/utils/atomic-write.ts:1-60`；`src/sync/fs.ts:65` | 所有落盘 |
| `createSnapshotFs` | `() => SnapshotFs`（ENOENT-only 否定语义） | `src/sync/fs.ts:61-95` | 读写抽象 |
| `gcBlobs` | `({sink, referenced, nowMs, minAgeMs?}) => Promise<string[]>` | `src/sync/blob-store.ts:218-233` | 对象 GC（需先修 R-09 的引用集来源） |
| `selectRetentionKeepers` / `validateRetentionPolicy` | `(dates, policy, now) => ...` / `(policy) => ...` | `src/sync/retention-policy.ts:177-240`、`:242` | 保留策略 |
| `nextSessionTombstones` / `stripTombstonedUnits` | `(…) => …` | `src/sync/session-tombstones.ts:50-84`、`:86-117` | 墓碑合并与剔除 |
| `mergeSectionTriple`（内部决策核） | `(id, local, remote, ancestor, opts) => Promise<MergeSectionResult>` | `src/sync/merge.ts:387-576` | 合并 handler 的默认实现 |
| `mergeJsonValues` / `mergeTextThreeWay` / `mergeBytesThreeWay` | `(…) => …` | `src/sync/text-merge.ts:157`、`:416`、`:537` | 叶级合并 |
| `mergeKeyedList` | `(local, remote, ancestor, keyOf, opts) => …` | `src/sync/merge-keyed.ts:86` | plugins/workspaces 类列表 |
| `sectionsToJsonSafe` / `sectionsFromJsonSafe` | `(sections) => …` | `src/sync/snapshot-json.ts:78`、`:88`；`$bin` 编解码 `:31-45` | 二进制安全序列化（**勿自造 base64 逻辑**） |
| `encryptSectionsPayload` / `decryptSectionsPayload` | `(sections, password) => Promise<EncryptedSections>` / `(payload, password) => Promise<sections>` | `src/sync/snapshot-crypto.ts:24-48` | v2 `SnapshotCipher` 的 v1 兼容实现 |
| `computeFailureBackoffMs` / `computeLockRetryDelayMs` | `(baseMs, n) => number` | `src/sync/autosync-backoff.ts:32-37`、`:67-71` | 队列退避（v2 需改成 §6.4 的 base 1s/2^n/1h/±20%） |
| `SyncWatcher`（debounce/quiet/reattach） | class，`DEFAULT_WATCH_DEBOUNCE_MS=1500`、`WATCH_REATTACH_MAX_ATTEMPTS=6` | `src/sync/sync-watcher.ts:32-58`、`:92`、`:282-298` | 本地改动触发 |
| `resolveConflictPushPolicy` 口径（首轮/远端新 ⇒ 强制 ask） | — | `src/sync/autosync-scheduler.ts:1088-1100`（SYN-05 注释） | v2 策略表 |

### 4.2 需适配（抽接口 / 加维度 / 换调用契约）

| 对象 | 现状契约 | 需要什么改动 | 证据 |
| --- | --- | --- | --- |
| `SyncTransport` | `list/upload/download/delete/probe?`（快照级） | 保留为**兼容层**（计划 D-2），v2 主路径走 `SyncProvider` 对象级；`upload(snapshot)` 需要能映射到对象的 `write(key,body,{ifMatch})` | `src/sync/transport.ts:132-149`；计划 §48 行（D-2） |
| `recordBaseline` | `(snapshotId, sections, nowIso, opts)`，写完直推 state | 需加 `channel`/`generation` 维度，且祖先内容必须是**该 generation 的完整对象集**（修 R-05/R-11） | `src/sync/baseline-record.ts:104-180` |
| `resolvePushBase` / `adoptOwnRemoteHead` | 只认「本机 deviceId 推的远端」 | v2 用 generation/parent 判定，deviceId 只作展示 | `src/sync/push-precheck.ts:46-75`；`src/sync/baseline-heal.ts:55-90` |
| `resolveHeldSections` / `resolvePushTargets` | 概念正确（held = 点名 ∪ unlanded ∪ applying），但签名吃 push 上下文 | v2 抽成「不可上行集合」纯函数，供 push/mirror/undo 共用 | `src/sync/push-skip.ts:100-135`、`:141-210` |
| `preserveRemoteSections` / `remoteDropGuard` | 快照级、只覆盖两类丢弃 | v2 要按 object 粒度沿用 + 增加 objects 骤降判据（R-01） | `src/sync/preserve-remote.ts:155-200`、`:244-323` |
| `planMergeApply` | 分区级裁决 + 两趟探测 | v2 换成「每叶带 `expectedCurrentHash`」的写计划；分区级裁决降级为批量快捷方式但仍逐项校验 | `src/sync/merge-apply-plan.ts:53-89` |
| `review-queue` | `{items, hashItemId}` 与 tx 无关 | 需挂 `txId`/`path`，让 undo 能精确撤销 | `src/sync/review-queue.ts:22`、`:103`、`:110` |
| `autosync-scheduler.runOnce` | 触发面完整（7 种）、互斥靠内存 | v2 Coordinator 保留触发面与退避表，执行体换成 `TaskQueue` | `src/sync/autosync-scheduler.ts:747-790`、`:1080-1240` |
| `sync-history` | 观测台账，损坏即抛 | v2 与权威状态分离，读坏只降级不阻断（R-14） | `src/sync/sync-history.ts:70-118` |

### 4.3 重写（v1 结构挡路，改动成本 ≈ 重写）

| 对象 | 为什么不能改 | 证据 |
| --- | --- | --- |
| `SyncEngine.push/pull/merge/applyMergePlan` 主流程 | 单方法内串联 11-13 步、落盘点分散、无 FSM/journal/progress；任何阶段性改动都要动 1000+ 行 | `src/sync/sync-engine.ts:881-1115`、`:1342-1398`、`:1596-1685`、`:1924-2100` |
| `sync-state.json` 单例模型 | 无 generation/parent、无 channel 维度、写者无跨进程互斥 | `src/sync/sync-state.ts:53-159`、`:339-349`；`src/sync/state-writes.ts:14-15` |
| 四通道条件写 | 方言各异（ETag / 两种 S3 方言 / gist 无条件） | `src/sync/webdav/webdav-transport.ts:92-98`；`src/sync/s3/s3-transport.ts:65-86`；`src/sync/gist/gist-transport.ts:98-104` |
| git 通道工作副本模型 | `withWorkdir` 串行 + 每次 list 前 `pullFromRemote`；`latest/` 是派生视图且「只写不读」 | `src/sync/git/git-transport.ts:488-536`、`:600-655`、`:780-800`、`:1329-1367` |
| 加密通道的「远端不可见」 | 要保留内容级安全网必须改密文布局（分段/清单可读化），属格式重定义 | `src/sync/git/git-transport.ts:526`；`src/sync/content-diff.ts:57-60` |

---

## 5 迁移影响面

### 5.1 v1 本机落盘格式

| 文件/目录 | 位置 | 形状（关键字段） | 证据 |
| --- | --- | --- | --- |
| `sync-state.json` | `syncDir`（`stateDir`） | `schemaVersion:3`；`lastSyncAt`、`sections{id:{hash,updatedAt}}`、`transport{type,ref}`、`lastSnapshotId`、`ancestorId`、`sessionUnits[]`、`deletedSections[]`、`deviceId`、`deviceName`、`pendingMerge{remoteSnapshotId,sections,since}`、`unlandedSections[]`、`applyingSections[]`、`lastRemoteSections{}` | `src/sync/sync-state.ts:21`、`:26`、`:53-159`、`:262-330`（v1/v2 兼容读、v2→v3 的 `ancestorId` 迁移在 `:293`） |
| `sync-config.json` | `syncDir` | `schemaVersion:2`；顶层 `transport` + `git{repoUrl}` / `webdav{url,username}` 命名空间（s3/gist 扩展同型） | `src/sync/sync-config.ts:8-12`、`:60-63` |
| `sync-selection.json` | `syncDir` | `schemaVersion:2`；**按通道** `{mode:'default'\|'advanced', sections[], sessionsLimit, sessionsInclude?, encrypt, includeSecrets}` | `src/sync/sync-selection.ts:9-15`、`:32-41`、`:85`、`:111`、`:162` |
| `sync-autosync.json` | `syncDir` | `schemaVersion:2`；**按通道**，字段见 `AutosyncConfig`（含 `consecutiveFailures`/`lastRunNextRetryAt`/`autoApplySections`/`rollbackOnError`/`conflictPolicy`） | `src/sync/autosync-config.ts:50-51`、`:68-150`、`:150`、`:229` |
| `sync-history.json` | `syncDir` | `schemaVersion:1`；`autosyncEntries[]`（≤200，升序） | `src/sync/sync-history.ts:20-23`、`:26-63`、`:64` |
| `sync-review-queue.json` | `syncDir` | 待裁决队列（`hashItemId` 派生 id） | `src/sync/review-queue.ts:22`、`:103` |
| 本地快照/祖先目录 | `localSnapshotsDir/<id>/` | `manifest.json` = `SnapshotDirManifest{id,createdAt,manifest,sectionHashes}`；分区平铺（`SECTION_JSON_PATHS`/`SECTION_FILE_PREFIXES`）；内容寻址分区写 `<section>.blobs.json`；git 空目录写 `.gitkeep`；加密祖先写 `sections.encrypted.json` | `src/sync/layout.ts:27-55`、`:156-240`（`sectionHashes` 在 `:186-192`）、`:241-425`；`src/sync/ancestor.ts:58`、`:109`、`:134` |

### 5.2 远端布局（四通道）

| 通道 | 布局 | 特例 | 证据 |
| --- | --- | --- | --- |
| git | `snapshots/<id>/`（明文散文件）、`snapshots-encrypted/<id>.json`（密文单文件）、`blobs/<hash>`、`latest/`（派生视图） | `latest/` **同一次 commit 写、只写不读**（list/download/合并/保留/冲突都不认）；按 `createdAt` 不回退；加密不写；sparse cone 必须覆盖它 | `src/sync/git/git-transport.ts:188-236`、`:537-600`、`:600-655`；`ADOPT_ROOT_ALLOW` 含 `latest` |
| webdav | `<base>/dsh-config-manager/index.json` + `blobs/` + `blobs-index.json` + `<id>.json` | 索引不存在且远端有内容 ⇒ **零写入中止**；有 ETag 才条件写 | `src/sync/webdav/webdav-transport.ts:6-15`、`:92-98`、`:375-450` |
| s3 | `index.json` / `blobs-index.json` / `<id>.json`；保留 id 集合 `{index,blobs,blobs-index}` | OSS（`forbid-overwrite`）无 If-*；`reassertIndexEtag` 非原子 | `src/sync/s3/s3-transport.ts:5-15`、`:57`、`:65-86`、`:415-440` |
| gist | 单 gist 内的文件集 | **不支持条件写**（PATCH 拒任何条件头），只能写后复核 3 轮 | `src/sync/gist/gist-transport.ts:98-104`、`:62`、`:323`、`:439` |

### 5.3 迁移必须保真的字段（丢一个都改变语义）

| # | 字段 | 存在处 | 丢了会怎样 |
| --- | --- | --- | --- |
| F1 | `sections{id:{hash,updatedAt}}` | sync-state | 所有分区退回「无基线」⇒ 下一轮全量重推/整区冲突 |
| F2 | `lastSnapshotId` | sync-state | 远端推进检测退化为「总认为远端变了」或「总认为没变」 |
| F3 | `ancestorId` + 对应祖先目录 | sync-state + localSnapshotsDir | 三方合并降级两方（R-05） |
| F4 | `lastRemoteSections` | sync-state | 「内容未变」短路与 dropped 判据失效（`sync-engine.ts:1095`） |
| F5 | `sessionUnits` / `deletedSessions` | sync-state + 远端 manifest | 会话删除复活（R-13） |
| F6 | `pendingMerge{remoteSnapshotId,sections,since}` | sync-state | 待裁决集合丢失 ⇒ 未裁决分区被上行覆盖（`push-skip.ts:100-135`） |
| F7 | `unlandedSections` / `applyingSections` | sync-state | 未落地分区被当已同步（R-08） |
| F8 | `deviceId` / `deviceName` | sync-state（+ 远端 manifest） | 基线收养判据失效（`baseline-heal.ts:58-60`） |
| F9 | 远端 `SnapshotDirManifest.sectionHashes` | 远端 `manifest.json` | 读回自证失效（`layout.ts:276-296`） |
| F10 | 加密 `EncryptionInfo`（非秘密参数） | 远端 manifest | 密文不可解（无法重建 objects 清单） |
| F11 | `SnapshotDirManifest.manifest.sourceHome` | 远端 manifest | 跨机重定基失效（`sync-engine.ts:1044-1046` 附近写入） |
| F12 | 墓碑**顺序** | manifest `deletedSessions` | 截断策略（保留最新 5000）依赖顺序（`session-tombstones.ts:50-84`） |

### 5.4 迁移必须处理的边界

| 边界 | 事实 | 证据 |
| --- | --- | --- |
| 加密快照无法在远端被索引 | 远端 `sections` 恒空 ⇒ 迁移器**必须下载+解密**才能生成 v2 objects 列表；无密码只能标记「不可迁移」而不是猜 | `src/sync/git/git-transport.ts:526`；`src/sync/snapshot-crypto.ts:38-48` |
| `latest/` 不可作为数据源 | 它是派生视图且「只写不读」，迁移只能读 `snapshots/`+`snapshots-encrypted/` | `src/sync/git/git-transport.ts:600-655`；计划 §5 同步规则 |
| blob 名即内容 hash | `blobs/<hash>` 与 `<section>.blobs.json` 的 `blobHash` 必须原样保留，否则 v2 objects 与 v1 对象断裂 | `src/sync/blob-store.ts:51`、`:96-119`、`:200-207` |
| 祖先副本必须逐份复制 | 只搬 state 不搬 `localSnapshotsDir/<ancestorId>/` ⇒ 首轮合并退化 no-ancestor | `src/sync/ancestor.ts:41`、`:144` |
| 单 state 多通道串味 | state 无 channel 维度，但 selection/autosync 有 ⇒ 迁移若按通道拆分 state，必须显式决定「共用一份还是各一份」 | S1（§1.1） |

---

## 6 任务书验收逐项对照（计划 §10 映射表）

判定：**有** = v1 已有等价实现；**半** = 有实现但粒度/覆盖面不足；**无** = 无对应实现。UI 类（C1–C10）属 WS-0b 范围，此处只判「后端是否有其数据面」。

| # | 验收项 | v1 判定 | v1 现状与证据 | 缺口 |
| --- | --- | --- | --- | --- |
| A1 | 本地改→远程→另一设备可见 | **有** | `push` 上传（`sync-engine.ts:1070-1090`）+ 另一设备 `merge`/`pull`（`:1596-1685`、`:1342-1398`）+ 远端轮询（`autosync-config.ts:85-88` `remoteCheckMs`） | 另一设备「可见」依赖它自己触发；无共享 generation |
| A2 | 远程改→本地可见 | **有** | `merge` → `applyMergePlan`（`:1924-2100`） | 冲突面退化为整区裁决（R-04） |
| A3 | 自动检测（claim ≤200ms） | **半** | 无队列；触发靠 interval timer + watcher debounce 1500ms（`sync-watcher.ts:44`）+ 远端轮询 | 无 `claim()`；延迟由 debounce 决定 |
| A4 | 手动/定时/启动触发 | **半** | 手动 `routes/sync.ts:484`/`:951`；定时 `autosync-scheduler.ts:617`；启动 `shouldRunOnEnable`（`autosync-config.ts:338`）；realtime；远端轮询；未落地重试 `routes/sync.ts:1264` | 触发源有 6-7 个但无「触发矩阵」单测 |
| A5 | 多设备状态正确 | **半** | `deviceId` 随 manifest 上行（`sync-engine.ts:1057-1090`）；收养只认同 device（`baseline-heal.ts:58-60`） | state 单例、无 generation ⇒ 三设备交替推送会互相判「远端推进」 |
| A6 | 多 Provider 部分成功 | **无** | 单活跃通道单值（`sync-config.ts:8-12`） | 无 provider 列表、无 fan-out、无部分成功聚合 |
| A7 | 文件级差异（5 类） | **半** | `previewPush` 给分区级 changed/size（`sync-engine.ts:1215-1237`）；`merge-preview-view.ts:102-175` 给分区/叶级视图 | 无统一 `previewDiff()` 五类枚举（local-only/remote-only/both/new/conflict） |
| A8 | 冲突检测 + 处理 | **有** | 五态决策（`merge.ts:40-47`）+ 原因枚举（`:52-63`）+ 待裁决队列（`review-queue.ts`）+ 处理前整包快照（`merge-apply-plan.ts:97`） | 粒度到分区（R-04） |
| A9 | 历史恢复（listHistory + restoreVersion） | **无** | 有「执行台账」`sync-history.json`（`sync-history.ts:20-23`）与「祖先副本列表」`listAncestors`（`ancestor.ts:144`），但**没有**按 path+hash 恢复任意历史版本 | 需 v2 `listHistory`/`restoreVersion` |
| A10 | 精确撤销（planUndo(txId)） | **无** | 只有插件删除的撤销记录 `recordPluginRemovalUndo`（`plugin-removals.ts:102`） | 无事务级 undo |
| B1 | 无静默覆盖 | **半** | 写盘来自 `ImportPlan`，未裁决项由 `planItemWritesTarget()` 拦下（`merge-apply-plan.ts:1-30` 自述）；`remoteDropGuard` 拦两类丢弃 | ① 分区级裁决整区覆盖（R-04）② `conflictPolicy='local'` 会 `force` 覆盖远端（`autosync-scheduler.ts:1082-1112`）③ 远端骤降无拦截（R-01） |
| B2 | 无「无法解释」状态 | **半** | 只有 4 值 `AutosyncRunStatus` + 结构化 `skipReason` 码（`autosync-config.ts:65`、`:130-135`）+ state 层 `applying/unlanded` 事实 | 无 20 态 FSM；`skipped` 有 5 种来源需靠文案区分 |
| B3 | 断网恢复 | **半** | `RETRYABLE_KINDS=['network','timeout','server']`（`transport.ts:152-186`）+ 退避表（`autosync-backoff.ts:32-37`） | 重试计划存在 `lastRunNextRetryAt`（单值、per channel），无任务级重试 |
| B4 | 重启恢复 | **半** | `convergeResidue` / `convergeApplyingResidue`（`sync-engine.ts:764`、`:1347`、`:1597`、`:1962`；`apply-accounting.ts:218`） | 无 `queue.recover`：内存里的排队与锁重试直接消失（R-10） |
| B5 | 部分成功可续跑 | **有** | `settleApplyOutcome`（`partial-apply.ts:189-220`）+ `nextUnlandedSections`（`unlanded.ts:97-113`）+ `force` 也不解除未落地（`push-skip.ts:100-135`） | 续跑单位是分区，不是对象 |
| B6 | 删除不复活 | **半** | `nextSessionTombstones`/`stripTombstonedUnits`/`inherited` 全套（`session-tombstones.ts:50-198`） | 5000 上限、只取最新一份 manifest、依赖 sessions 分区上行（R-13） |
| B7 | 远程异常不覆盖 | **无** | `remoteDropGuard` 只覆盖 `unlanded`/`export-failed`（`preserve-remote.ts:181-200`）；空列表直接放行（`push-precheck.ts:55`） | 无 objects 骤降 >30% 判据、无「manifest 损坏 ⇒ conflict」 |
| B8 | 完整性可验证 | **半** | 读回自证：文件分区 hash（`layout.ts:276-296`）、attachments 逐对象（`:390-400`）；blob 缺失硬失败（`:347-359`） | ① JSON 分区读回**不比 hash**（`layout.ts:290-297` 只做缺失判定与解析）② 无统一 `checkIntegrity` 四态 ③ 加密通道完全无 ④ 上传后不复核（`sync-engine.ts:1073-1079`） |
| C1–C10 | UI 十项 | **越界不判** | 属 WS-0b（计划 §7 表 0b 行） | 见 `docs/evidence/sync-v2-audit-ui.md`（未产出，未确证） |
| D1 | 单元覆盖 | **半** | v1 测试与实现同目录（如 `sync-engine.test.ts` 4113+ 行、`blob-store.test.ts`、`layout.test.ts`）；本次**未运行** | 判「存在」未判「绿」，见 §8 |
| D2 | 集成/故障/一致性 | **无**（v2 目录未建） | `tests/sync-v2/**` 不存在 | 待 H |
| D3 | 迁移 dry-run | **无** | 无迁移器；v1 自身有 `convergeResidue(dryRun)` 可作范式（`sync-engine.ts:764`） | 待 I |
| D4 | 性能（1 万小文件/500MB 流式） | **未确证** | 无基准与数据集；`TEXT_MERGE_MAX_BYTES=1 MiB`（`text-merge.ts:20`）会先把大文本判 `too-large` | 无数据，见 §8 |

---

## 7 五条最危险发现（Wave 1 红队输入）

1. **远端「被清空/骤降」时 v1 全部放行，本机会把自身版本推上去并推进基线** — `src/sync/push-precheck.ts:49-57`（`metas` 空直接 pass）、`src/sync/preserve-remote.ts:181-200`（丢弃守卫只认 unlanded/export-failed）、`src/sync/sync-engine.ts:1087`（照常记基线）。丢数据条件：远端被误清 / 另一设备按空远端首推 / 索引暂时读不到 —— 云端其它设备尚未同步的内容被覆盖且无副本。
2. **加密通道把内容级安全网整体关掉** — `src/sync/git/git-transport.ts:526`（`sections: {}`）→ `src/sync/content-diff.ts:57-60`（unknown，不比较）→ `src/sync/sync-engine.ts:1023-1024`（跳过 unchanged 短路）→ `src/sync/webdav/webdav-transport.ts:396-400`（无条件上传）。丢数据条件：R-01/R-03 的所有场景在加密通道**无任何检测**；密文错配只有下载解密才暴露。
3. **基线语义是「本机最后推送的那批分区」，不是「双方上次一致的内容」** — `src/sync/sync-engine.ts:1004`、`:1020`、`:1087`；`src/sync/baseline-record.ts:112-137`；后果在 `src/sync/merge.ts:483`、`:528`（`no-ancestor` 冲突）。丢数据条件：多设备交替推送或窄化推送后，未被本机推过的分区永久没有祖先 → 每次合并都逼用户整区选边（接第 4 条）。
4. **分区级裁决会整区吞掉叶级待裁决** — `src/sync/merge-apply-plan.ts:1-30`（自述旧坑与现口径）、`:53-89`（逐项 `useImported`，但单位是分区）；`src/sync/sync-engine.ts:1740-1844`。丢数据条件：用户只想覆盖一个键，点了分区级「用远端」⇒ 该分区本机改动全部被远端版本覆盖（有 `createMergeApplySnapshot` 兜底可挽回，故为可自救的 P0）。
5. **墓碑传播有硬上限、单源依赖与上行耦合** — `src/sync/session-tombstones.ts:29`（5000，保留最新）、`:157-165`（只取最新一份 manifest）、`src/sync/sync-engine.ts:1016`（无新删除时不建新快照 ⇒ 墓碑不传播）。丢数据条件：累计删除超 5000 / sessions 分区被扣下或未勾选 / 长期离线设备带旧快照回来 ⇒ 已删会话复活。

---

## 8 缺口清单（只列事实缺口，不提修改建议）

| # | 未确证的事 | 为什么没确证 | 要看到什么才能确证 |
| --- | --- | --- | --- |
| G1 | `applyMergeResolutions`（`sync-engine.ts:1740-1844`）逐项落盘的完整语义 | 只读了 `merge-apply-plan.ts` 侧与调用点，未逐行读这 100 行 | 该函数全文 + 一个「分区级裁决 + 混合叶级决议」的用例执行结果 |
| G2 | webdav/s3 的 `index.json` **解析失败**（非 404）时的行为 | 只读了 `readIndexDetailed` 的 404 分支与上传路径 | `readIndexDetailed` 全文与「索引被写坏」的测试用例 |
| G3 | gist 通道的具体远端文件名布局 | 只读了「无条件写 + 写后复核」与 upload/delete 行号 | `gist-transport.ts:200-440` 全文 |
| G4 | `ui-prefs.ts`（210 行）字段与写入面 | 未读 | 该文件全文 |
| G5 | v1 测试是否全绿 | 本次审计禁止跑测试 | `npm test` 输出 |
| G6 | **任务书原文**（1332 行）的 20 项逐条文字 | 仓库内只有计划 §10 的映射表（A1–A10/B1–B8/C1–C10/D1–D4 共 24 行），任务书原文不在仓库 | 任务书原文，或队长确认「以 §10 映射表为准」 |
| G7 | 跨物理机 / 真实 GitHub/OSS 账号端到端 | 计划 §12 已列必然 NOT VERIFIED | 两台真机 + 真账号的实测 |
| G8 | 1 万小文件 / 500MB 性能基线 | 无数据集，未跑 | 基准脚本与结果 |
| G9 | `sync-scope.ts`（256 行）如何决定 `SYNC_ROOT_DIRS` 与 sparse cone 的关系 | 只读了 `git-transport.ts` 侧的 `ADOPT_ROOT_ALLOW`/`ensureSparseConeCoversLatest` 注释 | `sync-scope.ts` 全文 + 一次 cone 补齐的运行时日志 |
| G10 | R-01 的「远端骤降」在真机上是否发生过 | 只有代码推导，无事故记录引用 | `docs/evidence/sync-channel.md` 或 issue 中的真机记录 |

---

## 9 迁移器覆盖索引（WS-I · v1 → v2 迁移）

> **历史记录（2026-12-24）**：v1 → v2 自动迁移器已整体移除（`src/sync/v2/migrate/**`、`/api/dsh-config-manager/sync/v2/migration` 路由与界面入口），本节保留为当时的审计记录；其中引用的迁移器文件/测试已不存在。仅 v1 快照事实读取与 v2 清单生成的共享 helper 仍在生产使用，已迁至 `src/sync/v2/v1-compat/`。

读法：**覆盖** = 迁移器自身有代码 + 测试钉住；**部分** = 迁移器只承担「不把错误事实搬过去」的那一半，根因与根治在别的 WS；**不属职责** = 迁移路径根本不经这段逻辑（写明归属）。

| R | 迁移器覆盖 | 证据（文件:行 / 测试名） | 归属 |
| --- | --- | --- | --- |
| R-01 远端骤降无拦截 | 不属职责 | 迁移器不读远端：`src/sync/v2/migrate/plan.ts:308` `planMigration` 输入只有 `syncDir` 与本地快照目录 | WS-E `coordinator/safety-gate.ts:83` |
| R-02 加密通道内容不可见 | **部分** | 加密快照无密码 → `status:'locked'`、`sectionFacts` 恒空、记 rescan `encrypted-without-password`（`src/sync/v2/migrate/v1-snapshots.ts` `readSnapshotFacts`；测试 `v1-snapshots.test.ts`「locked：加密快照没密码时不可读也不猜」）；F10 非秘密参数随事实带出、密文本体剥掉（测试「encryption info is carried verbatim, ciphertext body is stripped (F10)」） | 内容级安全网 → WS-D |
| R-03 manifest 损坏 = 快照静默消失 | **覆盖** | 三态来自 `src/sync/v2/model/manifest.ts` `readManifestV2`（ok/missing/corrupt）；损坏即 `MigratedSnapshotFacts.status='corrupt'` 且不参与清单选择，`planMigration` 记 blocker `snapshot-corrupt`；测试 `v1-snapshots.test.ts`「corrupt」两条 + `plan.test.ts`「blocked」族 | WS-A |
| R-04 分区级裁决吞叶级 | 不属职责 | 迁移不产生裁决：交接文档只带 `pendingMerge`/`unlandedSections` 原样，不落任何叶级决议 | WS-B `core/merge.ts:99` |
| R-05 基线语义 ≠ 共同祖先 | **部分** | 迁移**不冒充**共同祖先：`baseline.provenance='v1-local-push'`、`generation:null`、`ancestorGeneration:null`，并在 `warnings` 里显式声明（`src/sync/v2/migrate/plan.ts:308`；测试 `plan.test.ts`「ready」「ancestor-copy」） | 根治 → WS-A/WS-B |
| R-06 条件写方言差异 | 不属职责 | 迁移不经 provider：写侧只有本地两个固定目标 | WS-C `providers/write-guard.ts:175` |
| R-07 祖先副本丢失四路径 | **覆盖** | 祖先目录读不出/不存在 → warning `ancestor-copy-missing`，绝不静默降级成「无祖先」（`plan.ts:308`；测试 `plan.test.ts`「ancestor-copy-missing」）；`ancestorId=''` 按 v1 自身规则折 null（`v1-state.ts`；测试「ok：v3 状态逐字段归一化」） | WS-A |
| R-08 部分成功边界靠自觉 | **部分** | 迁移只做事实搬运：`unlandedSections`/`applyingSections`/`pendingMerge` 原样进交接文档 + warning，绝不把「未落地」写成「已同步」 | WS-E `coordinator/sync-group.ts:330` |
| R-09 blob 仓 GC 引用集 | **部分** | 外置分区按 `.blobs.json` 事实记账（`contentAddressed` 标志 + 逐文件 contentHash），不复制也不清点 GC | WS-C |
| R-10 重启即失忆 | **部分（仅执行侧）** | 迁移执行前把每个目标的原始字节落成事务快照 `<syncDir>/v2/.migration-tx/<txId>.json`，崩溃后可 `rollbackMigration` 字节级还原（`execute.ts:184`/`:310`；测试 `execute.test.ts`「rollback：按事务快照字节级还原」） | 队列恢复 → WS-A `state/task-queue.ts:215` |
| R-11 基线推进到别人的快照 | **覆盖** | `generation:null` + `baseline.generation===null` 由 `checkPlan` 断言（`plan.ts:496`）⇒ 不产生「假的代际对应」；清单构建固定 `generation:1/parentGeneration:null`（`manifest-build.ts:71`） | WS-A |
| R-12 状态写入只有进程内串行 | 不属职责 | 迁移写两个固定目标前先判目标冲突（blocker `target-conflict`）且目标唯一（`checkPlan` 的 `plan.targets-unique`） | WS-A StateStore |
| R-13 墓碑三个失效面 | **覆盖（迁移侧）** | v1 无文件墓碑 ⇒ 显式 `tombstones: []`（省略会被读成「未知」，测试 `plan.test.ts`「ready」断言 `tombstones` 为显式空数组）；上限策略在 `model/manifest.ts:609` `enforceTombstoneLimit`（5000） | WS-B |
| R-14 历史文件损坏阻断整轮 | **部分** | 迁移只读 `sync-state.json` 与快照，不读 `sync-history.json` ⇒ 历史损坏不影响迁移（这是「不读即不阻断」，不是修好了 R-14） | WS-A |

### 9.1 迁移必须保真的字段 → 落点

| 字段 | 迁移落点 | 说明 |
| --- | --- | --- |
| F1 分区 hash/updatedAt | `MigratedStateDoc.baseline.sections` | 原样，不折算对象数 |
| F2 `lastSnapshotId` | `baseline.snapshotId` | |
| F3 `ancestorId` + 祖先目录 | `baseline.ancestorSnapshotId` + `provenance` | 祖先目录不复制（本机目录仍在，复制会造假副本） |
| F4 `lastRemoteSections` | `MigratedStateDoc.lastRemoteSections` | 原样 |
| F5 `sessionUnits`/`deletedSessions` | `MigratedStateDoc.sessionUnits`/`deletedSessions` | 原文搬运，不归一化 |
| F6 `pendingMerge` | `MigratedStateDoc.pendingMerge` | 原样 + warning |
| F7 `unlanded`/`applying` | `MigratedStateDoc.unlandedSections`/`applyingSections` | 原样 |
| F8 `deviceId`/`deviceName` | `MigratedStateDoc.device` | 缺则回落参数 |
| F9 远端 sectionHashes | `MigratedSnapshotRef.sectionHashes` | 只在快照声明时带出 |
| F10 EncryptionInfo | `MigratedSnapshotFacts.encryptionInfo` / `MigratedSnapshotRef.encryptionInfo` | 非秘密参数原样；`data` 永不搬 |
| F11 `sourceHome` | 快照 manifest 里的原样保留 | 不参与路径推导（缺则不猜） |
| F12 墓碑顺序 | v1 无文件墓碑 | 显式空数组，顺序问题不存在 |

### 9.2 两条边界裁决的落地

1. **JSON 分区无对象形态**：`planMigration` 只记 `rescanRequired` 的 `no-object-level-hash`，绝不把 v1 分区 hash 折成假 `objectCount`（测试 `plan.test.ts`「default home base: file section yields objects, JSON section reports no-object-level-hash」）。
2. **home 基准**：单一事实源 = `src/core/backup.ts:140` 的 `FILE_BASES`（已导出）；`src/sync/v2/migrate/home-base.ts` 只做「分区 → 基准」的窄适配，三态 `string`（含 `''` = home 根）/ `undefined`（v1 非文件类分区）/ `null`（文件类但基准未知，当前不产生）。测试 `home-base.test.ts` 四个用例，逐分区与 `FILE_BASES` 对位、非文件类必须 `undefined`、`''` 必须保留。

## 10 真实迁移演练（2026-12-03，计划 §14 第 7 条）

用真实机器上的真实 v1 状态跑一次 dry-run，验证「零写入」与「真实数据能走通」两件事。**这不是构造夹具**，副本来自实盘。

### 10.1 方法

1. 源 = 本机真实 `syncDir`：`C:\Users\yzbtdmz1\.dsh\dsh-config-manager\sync`。
2. 只读副本：`cpSync` 到 `.tmp/drill/`（`.tmp` 已入 `.gitignore`），全过程只碰副本，真实目录零读写。
3. 指纹：递归遍历副本**全部**文件，按「相对路径 + 内容」喂进一个 sha256，dry-run 前后各算一次。覆盖 2122 个文件，不只 `sync-state.json`。
4. 调 `planMigration({ syncDir: 副本, snapshotDirs: <副本>/snapshots/*, groupId, providerId })`，`checkPlan` 纯算，**不调 `executeMigration`**。
5. 幂等：同一输入以 `now: () => new Date(plan.takenAt)` 固定时钟再跑一次，比较产物字节。
6. 脚本 `.tmp/migration-drill.mjs`（不入库，`.tmp` 被忽略）。

### 10.2 结果

| 项 | 值 |
| --- | --- |
| 文件数 | 2122 |
| dry-run 前 sha256 | `39d1d57aea40e0cce3d48f467c51767f3a72b59460f477ec664ebbc7a14b27a2` |
| dry-run 后 sha256 | 同上 ⇒ **字节完全一致** |
| 幂等 | `idempotent: true`（固定时钟下两次产物字节相同） |
| `plan.status` | `ready` |
| `snapshots` | 15 = `ok` 10 + `foreign` 5 |
| `blockers` | **0** |
| `warnings` | 9（5 × `snapshot-foreign-generation`，另有 `generation-unknown` / `tombstones-empty` / `pending-merge-preserved` / `channel-settings-left-in-place` 各 1） |
| `manifestPath` | 已产出（`<syncDir>/v2/migrated-manifest.json`） |

### 10.3 演练查出的真实缺陷（已修）

首轮演练 `status = blocked`，15 份快照里 5 份被判 `snapshot-corrupt`，理由 `manifest.json lacks id/createdAt`。查下去发现 `sync/snapshots/` 下**两代目录共存**，靠 manifest 顶层键即可区分：

| 目录名 | manifest.json 顶层键 | 实际是什么 |
| --- | --- | --- |
| `sync-<uuid>`（10 份） | `id` / `createdAt` / `manifest` / `sectionHashes` | v1 同步快照 |
| `<uuid>`（5 份） | `schemaVersion` / `snapshotId` / `entryCount` / `blobHashes` / `metadataHash` | `src/core/backup.ts` 的**备份快照**格式（`finalizeSnapshot`（`:775`）写 `blobHashes`，`verifySnapshot`（`:1068`）/`:1107` 按它校验） |

`src/core/backup.ts:714` 的注释写明备份快照根目录约定是 `~/.dsh/dsh-config-manager/snapshots`，所以这 5 份落在 `sync/snapshots/` 属历史遗留，不是本次要迁的东西。

修法（提交 `745019a2`）：`SnapshotReadStatus` 增 `foreign` 态，`readSnapshotManifest` 在「缺 `id`/`createdAt`」处按 `path.basename(path.resolve(dir))` 分流——

- 目录名以 `sync-` 开头 ⇒ 仍判 `corrupt` 并进 blockers。v1 同步快照恒为 `sync-<uuid>`，同名却缺身份就是真损坏；放过等于整代快照静默丢失。
- 其它目录名 ⇒ 判 `foreign`，进 `warnings`（`snapshot-foreign-generation`），**不迁移、不删除、不进目标清单、原样留在原地**。
- `foreign` 不进 `planManifestFromSnapshots` 的输入（那里只取 `status === 'ok' && !encrypted && id !== null`，`manifest-build.ts:96`），备份快照的 `blobHashes` 不会被当成对象。

`plan.ts` 里「从快照建 v2 清单失败」那处 `snapshot-corrupt` 未改动：那是真算不出来，必须阻塞。用例 `plan.test.ts` 五条，含一条反向自检（同备份形状但目录名 `sync-*` ⇒ 仍 `corrupt` + blocker），确保分流不会把整代丢失也放过。

### 10.4 遗留

- **本次只跑 dry-run，没在实盘执行迁移**。`executeMigration` 的回滚由 `execute.test.ts` 的事务快照用例承担（按事务快照字节级还原），未在真实目录上实写。
- 目录名前缀判定用 `path.basename(path.resolve(dir))`，理论跨平台，**只在 Windows 实测**。
- `MigrationWarning` 无 `path` 字段，`foreign` 的目录绝对路径写在 `detail` 首段；要结构化字段得扩迁移器对外类型，当前不做。
