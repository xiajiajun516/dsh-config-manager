# 远程同步默认随历史会话携带附件对象（写死，无开关）

- 日期：2026-11-28（v5：红队第 3 轮 6 条裁决后修订；用户授权红队上限提到 9 轮）
- slug：`2026-11-28-sync-attachments`
- 状态：PLAN v5（待红队第 4 轮）
- 关联 issue：[#159](https://github.com/xiajiajun516/dsh-config-manager/issues/159)

## 1. 用户需求

原文（m00074）：

> /plan-captain  我需要你为远程同步适配导出附件对象本身的功能, 默认伴随历史会话导出写死在代码, 顺便你回复一下这个issue: https://github.com/xiajiajun516/dsh-config-manager/issues/159

范围修正（m00211，用户原话）：

> 定时备份不要做, 只需要做远程同步

轮次上限（m00263，用户原话）：

> 我需要红队继续第4轮审查, 最多9轮审查

| 项 | 结论 |
|---|---|
| 范围 | **只改远程同步**（手动 push、一键同步、pull、preview、merge/apply、中断收敛）；**定时备份不改**，离线 CLI 不改 |
| 体积 | **不设硬上限**；单对象 >100 MiB 或单次 >500 MiB 告警；预览显体积；不静默截断 |
| 审查 | 红队最多 9 轮，到上限仍 BLOCK 才升级给用户 |

## 2. 目标 / 非目标

**目标**

1. 携带历史会话时**自动**携带这些会话真正引用过的附件字节；无用户开关，`SyncSelection` 不新增字段，同步分区清单（catalog）不出现 `attachments`。
2. 目标机 pull/apply 后 `attachmentId` 引用落到真实文件且字节一致（sha256 相同），**一键同步主路径**同样成立（不靠额外勾选）。
3. 预览与报告显示附件体积与**白名单集合**的条目数；超阈值告警；被闸门剔除给结构化清单。
4. 通道物理不支持（gist）或闸门剔除时**明确失败/结构化告警**，绝不「成功且零告警但少了文件」。
5. 冲突可裁决：附件分区一旦判冲突，必须在界面上有可点的裁决入口。

**非目标 / 能力边界**

- **定时备份不改**：`src/sync/backup-scheduler.ts`、`src/core/exporter.ts` 不在改动面；定时备份维持「不带会话、不带附件」，另行处理。
- 不带孤儿附件；沿用既有判据 `"attachmentId":"sha256:<hex>"`。
- 离线 CLI 备份分区面不变（`OFFLINE_UNAVAILABLE_SECTIONS` 保持含 `attachments`）。
- **自动同步不含附件**：`AUTO_SYNC_OPT_IN_SECTIONS` 只有 `mcp`，会话从不自动同步 ⇒ 派生永不触发（`src/sync/sync-selection.ts:108`、`src/index.ts:2356-2359`）。既有边界，写进文档，不扩面。
- 不做附件文本级三方合并；合并语义见 D6（按 relativePath 并集）。
- bundle 导入页的 `adoptions` 口径不动（`src/client/sync/sync-api.ts:483` 属导出包导入，不在同步链路）。

## 3. 现状证据（本仓库代码；★ = 第 2/3 轮新增核实）

| 事实 | 证据 |
|---|---|
| attachments：设备专属、同步不认领、默认不导出、**风险档 high（与 sessions 同档）** | `src/schema/section-registry.ts:411-425`；实测分档：`sessions=high`、`attachments=high` |
| 同步 catalog 只收 portable + 可选分区 | `src/index.ts:2174-2176`；`src/sync/sync-selection.ts:99`（`['mcp','workspaces','sessions']`） |
| 分区集合由**四条独立路径**产生 | `sync-engine.ts:681-686`（`portableAdapters`）、`:696-698` `pullSectionIds`、`:705-707` `candidateAdapters`、`:724-735` `pushTargets` → `push-skip.ts:140-172` |
| ★**第五条路径**：`exportAppliedSections` 不接导出选项、按整库导出（中断收敛与 settle 用） | `sync-engine.ts:1854-1869`；消费者 `:717`、`:2036`、`:2189`；比对方 `apply-accounting.ts:163-184` |
| ★**第六条路径**：`merge()` 的**本地侧**裸导出，同样无白名单（预览集合 = 全库） | `sync-engine.ts:1629-1640`（`exportSectionCached(adapter, { includeSecrets: false })`）；`:1652` `mergeSections(localSections, ...)` |
| 显式 `sections` 路径会丢弃非 portable+optIn 的 id | `push-skip.ts:152-160`；UI 高级模式确实发 `sections`（`src/client/sync/sync-api.test.ts:450-453`） |
| `hasLocalChanges` 用**不带**会话选项的导出比字节 | `sync-engine.ts:1503-1512`；对照 push 侧 `:847-926` 带 `sessionExportOptions`（`:830-838`）；缓存键含 opts（`round-export-cache.ts:27-37`） |
| attachments **已登记**在 layout 已知分区集合 | `layout.ts:82-85`；`:288-292` 只在 `!includes(sid)` 时抛 |
| ★读回**不看 `opts.sections`**，只看 manifest 是否声明 + `<sid>.blobs.json` 是否存在 ⇒ 旧客户端会读回并**下载校验全部附件 blob** | `layout.ts:312-327`；`git/git-transport.ts:671-676`；`opts.sections` 仅在写盘侧 `:213-218` 用 |
| ★`h.ancestor` 由**祖先 payload** 计算，不是从 state 哈希推 | `merge.ts:130-138`（`ancestor[id] !== undefined ? hashSection(ancestor[id]) : undefined`） |
| 分区缺失 ≠ 删除：有祖先时 `skip`，无祖先时 `no-ancestor` 冲突，早于 granular 钩子 | `merge.ts:344-361`、`:383`、`:395-401` |
| ★一键同步**未点名的分区**不是一律跳过：`decision==='skip'` ⇒ skipped；conflict 或 `merged===undefined` ⇒ pendingConflicts；否则进 `autoApply` | `sync-engine.ts:1736-1750`；草稿初始为 `{}`（`src/client/sync/merge-view.ts:196-208`） |
| ★合并摘要按**全部分区**计数，与可见行数无关 | `src/client/sync/merge-view.ts:184-194` `mergeSummaryItems` 读 `preview.summary` |
| ★同一 attachmentId 可对应**多个 relativePath**（`v1/file-objects/<sha>` 与 `v1/files/<sha>/<name>`），字节不同；`v1/tmp/*` 无 id | `src/utils/attachment-refs.ts:190-209`；`src/adapters/attachments.ts:366-369`；`attachment-refs.test.ts:93-96` |
| 会话「最新 N 个」在 sessions 适配器内；导出会向上补父对话 | `src/adapters/sessions.ts:422-459`、`:586-599` |
| 2 GiB 闸门按单元整块剔除，只留字符串告警 | `file-collection.ts:60`、`:324-330`、`:360-387`；`src/core/types.ts:70-84`（无 `droppedUnits`） |
| 读回只对「0 文件分区」校验 section 哈希；非零文件不逐字节比对 | `layout.ts:280-285`、`:355-367` |
| 文件条目已带 per-file `contentHash` | `file-collection.ts:208-216`、`:344-360` |
| ★祖先 payload 在 `recordBaseline` 组装（`opts.ancestorSections ?? sections`），manifest `sectionIds` 同处取键 | `baseline-record.ts:96-113`；`partial-conflict-push.ts:98-102` |
| ★`stripTombstonedSessionsInPlace` 只服务快照路径（pull/download/preview/merge 远端），写入侧三条路径手上没有 snapshot | 调用点 `sync-engine.ts:1326/1389/1535/1596`；push `:847-926`、settle `:2189`、`exportAppliedSections` `:1854-1869` |
| 祖先副本全量散文件、保留 10 份；加密快照不写散文件 | `ancestor.ts:126-134`、`:16`、`:165-179`；`layout.ts:161-175` |
| gist 刻意不外置，单文件序列化，读回 512 MiB 上限 | `gist/gist-transport.ts:23-24`、`:280`、`:651`；`snapshot-json.ts:120-121`；`src/utils/json.ts:24` |
| 墓碑只剥 sessions 分区 | `session-tombstones.ts:201-210` |
| 预览行只有 count/changed，无字节数 | `src/client/api.ts:153`；`sync-push-preview.test.ts:17-20` |
| 一键同步确认面批量按钮覆盖「全部确认项」、只排除 Error | `AGENTS.md` 同步节；`sync-view.isBulkDecidable` |

## 4. 设计决策

### D1 唯一派生点：`withCompanions(planned)`，**五处接入 + 一处显式不派生**

新增 `src/sync/companion-sections.ts`（零依赖纯函数）：`sessions ⇒ attachments`（单向），并导出 `CONTENT_ADDRESSED_SECTIONS`、`isCompanionSection(id)`、`attachmentWhitelist(sessionsSection)`（见 D2）。

1. `candidateAdapters()`（`sync-engine.ts:705`）⇒ 覆盖 `pullSectionIds`、`hasLocalChanges`、preview（`baseIds` 不在此列，见第 4 条：显式不派生）。
2. `pushTargets()`（`:724`）。
3. `resolvePushTargets` 的允许集合（`push-skip.ts:152`）：显式 `sections` 只裁剪**非伴随**分区；未命中的伴随 id 不得走 `onSkipNonPortable`。
4. `applyMergePlan` 的 `baseIds` —— **显式不派生**（AUD-E3：`buildSnapshotZip` 会重建 manifest，该字段从不被读取，因此按 `appliedIds` 原样传；本轮口径以此为准）。
5. `exportAppliedSections`（`:1854`）：`ids` 含 `attachments` 时必须走 D2 白名单再导出，禁止裸 `adapter.export(ctx, {includeSecrets:false})`（否则 `classifyResidue` 恒判 `unlanded` ⇒ 附件永久被扣，settle 还把整库 hash 写进基线）。
6. **`merge()` 的本地侧（`:1629-1640`）**：同样必须走 D2 白名单，禁止裸导出 —— 否则预览/合并用的是**整库**附件，与 push 上报的子集载荷不是同一份字节（体积显示失真、白名单口径在两处相反、无硬上限下每次预览把整库读进内存做 granular 合并）。

7. **轮内导出缓存键必须覆盖跨分区读取**（`src/sync/round-export-cache.ts:17-22`）：`optionsKeyOf` 现在只取 `opts.includeItems?.[adapter.id]`，而 attachments 读的是 `includeItems.sessions`（`attachments.ts:448`）⇒ 缓存键恒为空串，同轮「无白名单导出」（`hasLocalChanges :1503-1512`、settle）与「带白名单导出」（push `:847-926`、`merge()` 本地侧）互相串用，先跑哪个决定整轮载荷。改法：键的**精确形状**（RT-39）固定为 `\`${adapter.id}\u0001\`` + 按 `SectionId` 排序的 `id=items.join('\u0000')` 列表 + `\`|${sessions.limit}\``——`adapter.id` 段必须在最前、分隔符沿用 `\u0001`，否则 `invalidate(ids)` 的 `${id}\u0001` 前缀匹配（`round-export-cache.ts:40-48`）删不到键，「落盘后失效」这条不变量只在无 `includeItems` 的那条键上偶然成立；`includeSecrets` 恒绕过（`:28-30`）在建键之前，不得移动。分区 ≤20，拼接成本可忽略，且不新增 `ConfigAdapter` 字段（避免再引入一张需要维护的声明表）。

契约语义：**「伴随分区由 sessions 派生，不参与用户勾选、不可单独关闭；显式 sections 只裁剪非伴随分区。」**

### D2 附件白名单 = sessions **实际入包单元**

派生函数签名固定为 **`attachmentWhitelist(sessionsSection: FilesSection): string[]`** —— 输入是 sessions 分区的导出产物，不是 snapshot：

1. 快照路径（pull/download/preview/merge 远端）：调用方先 `stripTombstonedSessionsInPlace(snapshot)`，再取 `snapshot.sections.sessions` 传入。
2. 写入路径（push、settle、`exportAppliedSections`、`merge()` 本地侧）：这三处**没有 snapshot 对象**，直接传本机 sessions 导出产物（本机日志里已无墓碑会话，语义等价）。

函数内部步骤：sessions 导出（含 `coupleSessionParents` 父链扩展、含 2 GiB 闸门剔除结果）→ 从 `files[].relativePath` 反推 unitId（前两段 `<projectKey>/<sessionDir>`）⇒ `actualSessionUnits` → 作为 `includeItems.sessions` 导出 attachments。禁止在 sessions 导出**之前**用 `pickLatestSessionUnits` 预算白名单（漏父链、带上被闸门剔除的会话）。

### D3 通道能力与读回校验

- 非加密快照：`BLOB_SECTIONS` 增加 `attachments`（git/WebDAV/S3 三个 blob 消费者已就绪）。
- 加密快照：保持不外置；附件明文进单一密文载荷，内存峰值按「明文 + 密文」两份计，超预算沿用既有整包失败语义。
- **gist 物理不支持附件**（单文件 + 512 MiB 解析上限 + base64 +33%）：含附件的 push 明确失败并给稳定错误码 `sync.gistAttachmentsUnsupported`；**不静默裁剪**。契约 G-34 补附件条款。
- **读回逐文件校验**：attachments 分区读回逐文件比对 `contentHash`（sha256），不一致硬失败（新码 `sync.layoutAttachmentHashMismatch`）。理由：section 级 `assertSectionHash` 只覆盖 manifest 声明值，`refsToSection` 取回字节与 ref 声明 contentHash 之间没有其它绑定；`layout.ts:355-367` 对非零文件分区本就不逐字节比对。
- **可区分性要求**：用例须同时把 manifest `sectionHashes` 改写成「按 ref 声明哈希重算」的值，否则会先撞 section 级 `layoutFileSectionHashMismatch`，新码成死代码。

### D4 体积：不设硬上限，只加可见性 + 结构化剔除

- **`droppedUnits[].paths` 的用途**：契约 + 诊断（审计 AUD-U3）。浏览器侧只拿数量（`section-export.ts` 把 `droppedUnits.length` 折成数字），`paths` 供宿主侧诊断与后续 UI 使用；因此告警文案里被剔除的对象以内容 id（`attachmentId`）指名，不承诺文件名。

- `MAX_FILE_SECTION_BYTES`（2 GiB/单元）不动（内存保护）。
- `ATTACHMENT_WARN_UNIT_BYTES = 100 MiB`、`ATTACHMENT_WARN_TOTAL_BYTES = 500 MiB`，命中写 `warnings`。
- `ExportSection` 增加可选 `droppedUnits?: { unitId: string; paths?: string[] }[]`（RT-53）——闸门的剔除粒度是**单元**（`file-collection.ts:362-365` 的 `droppedUnits.push(unitId)`），而单元定义分区各异：attachments 的单元 = 一个对象 id（`attachments.ts:366-369`，同一 id 可折叠 ≥2 条 relativePath，`attachment-refs.test.ts:93-96`）、sessions 的单元 = 一整个 `<project>/<sessionDir>`（`sessions.ts:415-418`）。
  - attachments 填 `paths`（该单元被剔除的全部 relativePath）；其余分区只填 `unitId`、不填 `paths`（sessions 按路径展开会炸成几百条）。
  - 字段注释里必须写明这条分区差异（`src/core/types.ts:70-84`）。
  - 有剔除 ⇒ 该次导出不得是「成功且零告警」。
- push 预览行新增 `sizeBytes`；**预览的条目数与体积 = 白名单集合，不是全库**（与 D1-⑥ 同一份字节）。
- 超阈值只告警不阻断；数值进预览文案。

### D5 兼容与升级（按代码事实写）

1. 旧客户端会**读回并校验** attachments（含下载全部附件 blob）—— 读回不看 `opts.sections`（`layout.ts:312-327`）。旧设备拉取成本与流量随附件体积线性增长。
2. 任一 blob 缺失/损坏 ⇒ 旧客户端**整轮读快照硬失败**（`layoutBlobRefsNoSink` / blob 读取错误，无降级）。写进 `docs/contracts/sync-channel-v1.md` G-19 新增子条。
3. 「静默忽略」只发生在 `pullSectionIds` 过滤之后的**落地**阶段（不写本机、不删本机）。
4. 落后设备后续 push 的快照不含 attachments：按「缺失非删除」处理（D6 规则），不会删掉新设备上的附件。
5. **不强制全设备升级**；文档写清「落后设备与最新设备之间附件不同步」。
6. 版本 MINOR：0.13.0 → **0.14.0**。

### D6 合并与祖先：早返回块（盯住 merge.ts 的真实控制流）+ 内容寻址分区禁三方合并

**落点必须钉在早返回块**（RT-36）：`merge.ts` 里 `①`（`:345-361` 远端缺该分区）与 `②`（`:363-367` 本机缺该分区）**都在 granular 钩子 `③'`（`:383`）之前返回**；attachments 没注册 `GRANULAR_MERGES[id]`，两侧都在时会先撞 `:395` 的 `h.ancestor === undefined ⇒ no-ancestor 冲突`，永远到不了 `:406` 的 `mergeFilesSectionGranular`。所以 v6 写的「granular 分支路径集合 = local ∪ remote」「远端缺 ⇒ keepLocal」**都是不存在的语义**（祖先剥离后 `h.ancestor` 恒 undefined ⇒ `①` 必判 `no-ancestor` 冲突 ⇒ 进 `pendingConflicts` ⇒ 被 `collectHeldSections` 恒扣）。

- 在 `merge.ts` 的**形状闸门（`:343`）之后、`①`（`:345`）之前**插一段 `ⓠ 内容寻址分区`：`if (CONTENT_ADDRESSED_SECTIONS.has(id))`。**四条顺序固定**（RT-41：顺序错会绕过既有闸门）——
  1. `if (h.local === h.remote) return { id, decision:'skip', conflicts:[] }`（字节相同不得判「写一次」，否则每轮重写整份分区、`summary.auto` 每轮 +1）。**判据定义**（RT-46）：`h.local === h.remote` 等价于「路径集合相同且每个路径字节相同」（`sync-state.ts:180-187`：files 分区哈希 = 排序后的 `relativePath\0sha256(data)` 串接，**不含 `contentHash`、不含条目顺序**）。声明哈希与字节的一致性不归 merge 管，只由读回校验（`layoutAttachmentHashMismatch`，D3）拦——两处互不替代。
  2. 两侧都在时先过形态：`if (!isFilesSectionData(local) || !isFilesSectionData(remote)) return { id, decision:'conflict', conflicts:[{path:'$', kind:'key', reason:'section', autoMergeAttempted:false, local, remote, ancestor: undefined}] }`（与 `:374-380` 同型；远端载荷来自不可信输入，`{version:2,files:'x'}` 这类值到 `mergeFilesSectionGranular` 的 `for (const f of remote.files)` 会抛 `TypeError`，把「冲突」变成「整轮异常」）。**既有 `:374-380` 必须保留**（RT-47）：`ⓠ` 只作用于 `CONTENT_ADDRESSED_SECTIONS`，而 `:374-380` 是其余全部分区的唯一形态保护——远端 JSON 分区完全可能是 `{version:1, files:[…]}` 形状（`isFilesSectionData` 是鸭子类型），删掉不会有测试变红，`workspaces`/`plugins` 一类分区就会被整分区采纳。对 attachments 而言它是不可达兜底（同型、不冲突）。
  3. 一侧缺 ⇒ `local !== undefined && remote === undefined ⇒ { decision:'keepLocal', merged: local }`；`local === undefined && remote !== undefined ⇒ { decision:'useRemote', merged: remote }`（缺侧按空集，祖先不参与）。
  4. 两侧都在且过了 2 ⇒ `mergeFilesSectionGranular(local, remote, undefined, { noThreeWay: true })`，再按 `:412-417` 的 `mh === h.remote / h.local` 反推 `useRemote`/`keepLocal`，否则 `merge`；`conflicts.length > 0` ⇒ `conflict`。
- **返回对象硬要求**（RT-43/RT-48）：四种返回都带 `{ id, decision, merged, conflicts }` —— `keepLocal`/`useRemote`/`merge` 缺 `merged` 会被 `sync-engine.ts:1746` 一律当 `pendingConflicts`（等于白改）。`autoMerged` **取 `mergeFilesSectionGranular` 返回的 `mergePoints`**（口径 = 并入的路径数，与 files 现有语义一致：`:263` 三方成功 +1、`:279`/`:280` 单侧改 +1、`:287`/`:294` 纯新增 +1、`:256` 相同不计；`noThreeWay` 下恰等于「本机独有路径数 + 对端独有路径数」），`decision==='merge'` 时显式给（0 也给，先例 `:417`）。**不要另立「相对两侧新增」口径**：内容寻址并集里每条路径都至少出现在一侧，那样定义恒为 0。D7 的 `N + M` 必须与它同源：`N + M === autoMerged`（同一份 `merged.files` 与白名单/对侧集合算差集）。`autoMerged` 不直接展示（附件不单列行），只作 N/M 的一致性内核对。
- **禁止「删除传播」**（RT-33）：`ⓠ` 把 ancestor 传 `undefined`，于是 `:286`/`:293` 的 `aExists && bytesEqual(…, a) ⇒ continue` 因 `aExists=false` 自然不命中。v7 不再依赖「改 granular 的删除分支」——那两行单独改没有任何效果（`ⓠ` 已经绕开它们）。
- **内容寻址分区禁三方合并**（RT-37）：`mergeFilesSectionGranular` 增第 4 参 `opts?: { noThreeWay?: boolean }`；为真时同一 `relativePath` 的两份字节**直接判冲突**（`kind:'file'`、`reason:'binary'`、`autoMergeAttempted:false`），不调 `mergeBytesThreeWay`。理由：路径里嵌着 sha256，三方合并出来的字节与该 sha 不匹配，却被当有效对象推出（`attachments.ts` 的 `attachmentIdOfRelPath` 仍把它解析成同一 id）⇒「同 id 同字节」前提被自己打破，第三台设备拿到真字节后每轮冲突。
- **合并口径 = 按 relativePath 的逐文件并集**（`merge.ts:232-250`）。**id 只用于引用面索引与展示，绝不用于去重或折叠**：同一 id 下 `v1/file-objects/<sha>` 与 `v1/files/<sha>/<name>` 是两份字节。`v1/tmp/*` 这类无 id 对象同样按路径处理（不特殊化）。
- **为什么必须这样（可达性）**：A 机缺 P ⇒ A 推的快照不含 P（写侧整分区替换 `sync-engine.ts:905-925`，`attachments.ts:488-492` 的 `keep` 只收 `present ∩ referenced`）⇒ B 机 `l=P, r=∅, a=P` ⇒ 旧语义跟随删除 ⇒ B 点一次确认就删掉 P，且 merge 路径不分类、界面零告警（`blob-store.ts:120-130` 的 GC 只清 git blob 引用，救不了别机工作目录）。
- **祖先副本不写附件，但基线必须留**（RT-35/RT-40）：`recordBaseline` 同时写祖先副本 `sections/manifest`（`baseline-record.ts:96-113`、密文 `:108`、明文 `:111`）与基线哈希 `entries[sid].hash`（`:121-124`）。写成**唯一取值点** `const ancestorSections = omit(opts.ancestorSections ?? sections, 'attachments')`——`manifest.sectionIds`（`:101`）与密文/明文两条分支都只读这一个变量；`state.sections` 仍按**未剥离**的 `sections` 逐分区 upsert。理由：`partial-conflict-push.ts:98-102` 会显式传含附件的 `ancestorSections`（`sync-engine.ts:955-957`/`:1002`/`:1079` 传给 `recordBaseline`），若先剥 `sections` 再 `??`，这条路径会绕过剥离；而 state 侧剥离会让 attachments 基线消失 ⇒ `classifyResidue`（`apply-accounting.ts:163-185`）判 unlanded、`local-changes.ts:22-46` 恒「有本地改动」，RT-16 原地复发。理由（为何剥祖先）：`snapshots/` 常驻 10 份全量明文副本且永不进磁盘清理候选。

### D7 确认面：非冲突不单行，**冲突必须可裁决**

- **按代码事实写清「为什么不单行也不丢」**（RT-27/第 4 轮补充）：merge 路径**不过 `classifyMergePlan`**（`sync-engine.ts:1739-1776` 只按 plan/resolutions 建 `autoApply`），`review` 只影响 `preview()` 的 `summary`（`:1678 summary.auto = split.autoApply.length`）——所以不能写「attachments 与 sessions 同为 high ⇒ 都进 review」。可写的机制事实有两条：①`res===undefined` 时 `decision==='skip'` 进 `skipped`、`conflict || merged===undefined` 进 `pendingConflicts`、**其余进 `autoApply`**（`:1742-1748`）；②`autoApply` 直接喂 `applyMergePlan` → `prepareApplyBundle({autoApply})`（`:1946`/`:1957`）⇒ merged 非空即落盘。
- **非冲突**（`decision ∈ {merge,useRemote,keepLocal}` 且有 `merged`）：不给附件单独出可勾行，作为 sessions 行的副行显示条目数/体积/剔除；用户点 sessions 一次，附件随该次提交落地（依据即上一条机制事实，不是界面承诺）。
- **冲突**（`decision==='conflict'` 或 `merged===undefined`）：必须出现**可点的裁决行**（不隐藏在 sessions 副行里）。否则引擎把它放进 `pendingConflicts`，而界面上没有入口，用户只看到「待裁决 1」却点不到任何东西。
- **计数口径（已定）**：保留引擎全量口径，`mergeSummaryItems` **不重算**——`preview.summary` 的 auto/review/conflicts 由宿主对全部分区计算（`:1678`）。禁止客户端另算一套数字。
- **文案必须由纯函数产出并挂在行对象上**（RT-51）：行对象增 `subline?: string`（`MergeSectionRow`），JSX 只渲染该字段，**不得在 .tsx 里按分区名或 `attachments` 字面量分支**。仓库没有 DOM 测试环境（`package.json:84` 只跑 `node --test`；devDeps 无 jsdom/react-test-renderer；先例 `src/client/chat/rollback-entry-view.test.ts:1067` 已按源码级断言处理）。因此另加源码级守卫 `src/client/sync/merge-attachments-rowguard.test.ts`：断言 `MergeModal.tsx` / `MergePreviewView.tsx` 里不出现 `attachments` 与「附件」字面量（与 `bundle-selfcontained.test.ts`、`css-token-guard.test.ts` 同型），并注明「无 DOM 环境，只能源码级」。
- **「随所选会话」与「并集带入」必须分开报数**（RT-42/RT-49）：本机白名单只由本机所选会话的引用面推导，但对端可能带来本机会话没引用的对象（并集语义下这是有意的：对象按路径并集，删不掉才是对的方向）。文案两句：「随所选会话写入 N 个；并集带入对端 M 个（不被本机会话引用）」，M 只在 >0 时出现。`N`/`M` 由同一纯函数算，且满足 `N + M === autoMerged`；禁止 JSX 里另写 `if`。**并集带入对象的处置必须写清**（RT-49）：①不进本轮 push 白名单（白名单由 `includeItems.sessions` 派生，`attachments.ts:448/488-492` 只收 `referenced ∩ present`，`present` 但不被引用者永不上行）；②不清磁盘（对象库由本机 GC 按引用回收）；③会计入兜底快照体积（`core/backup.ts:489-569` 覆盖 apply plan 命中的分区，`snapshots/` 不进磁盘清理候选）。第二态「白名单 0 条目」并不等于「无行」：0 条目仍是一份 `{version:1,files:[]}` 的真实分区（`file-collection.ts:208-216` 恒返回该形状）⇒ 有行、按 ①/③ 判。
- 不新增开关、不新增 `SyncSelection` 字段。

### D8 自动同步边界不变

`AUTO_SYNC_OPT_IN_SECTIONS` 只 `mcp` ⇒ 自动同步永不携带附件；不因「写死」而扩面。

## 5. 执行清单（写作用域互不重叠；同一路径同时只一人写）

| id | 目标 | 写作用域 | 依赖 | 验收 |
|---|---|---|---|---|
| T1 | 派生纯函数 + 内容寻址集合 + 白名单函数 + 不变量断言 + `buildSyncSectionCatalog(adapters)` 抽取 | `src/sync/companion-sections.ts`(新)、`src/sync/companion-sections.test.ts`(新)、`src/schema/section-catalog.ts`(新) | — | A5 |
| T2 | 五处接入（含 `merge()` 本地侧、`exportAppliedSections`）+ 轮内缓存键覆盖跨分区读取 | `src/sync/sync-engine.ts`、`src/sync/push-skip.ts`、`src/sync/round-export-cache.ts`、`src/sync/sync-attachments-localchanges.test.ts`(新)、`src/sync/sync-attachments-roundtrip.test.ts`(新)、`src/sync/sync-attachments-cachekey.test.ts`(新)、`src/sync/sync-attachments-pushtargets.test.ts`(新) | T1 | A3、A4、A21、A22 |
| T3 | 会话单元解析可复用（行为不变） | `src/adapters/session-units.ts`(新)、`src/adapters/sessions.ts`、`src/adapters/sessions-units.test.ts`(新) | — | A6 |
| T4 | 附件适配器：显式白名单、体积统计/告警、`droppedUnits`（按路径） | `src/adapters/attachments.ts`、`src/adapters/attachments-companion.test.ts`(新)、`src/sync/sync-attachments-whitelist.test.ts`(新) | T3 | A7、A10 |
| T5 | `ExportSection.droppedUnits` 类型 + 客户端 api 类型 | `src/core/types.ts`、`src/client/api.ts` | T4 | A7 |
| T6 | 外置 blob + 读回逐文件校验 + 前置合并规则 + 祖先剥离 + 中断收敛 | `src/sync/layout.ts`、`src/sync/blob-store.ts`、`src/sync/merge.ts`、`src/sync/baseline-record.ts`、`src/sync/ancestor.ts`、`src/sync/layout-attachments.test.ts`(新)、`src/sync/merge-attachments.test.ts`(新)、`src/sync/ancestor-attachments.test.ts`(新)、`src/sync/sync-attachments-settle.test.ts`(新)、`src/sync/sync-attachments-idempotent.test.ts`(新) | T1、T2 | A8、A11、A12、A13、A14 |
| T7 | gist 明确失败 + 错误码 + 契约条款 | `src/sync/gist/gist-transport.ts`、`src/sync/gist/gist-attachments-unsupported.test.ts`(新)、`docs/contracts/sync-channel-v1.md` | T6 | A15、A20 |
| T8 | 预览/摘要/确认面（`subline` 字段、冲突行、体积、zh/en 文案、源码级守卫） | `src/client/sync/**`（含 `merge-view.ts`、`MergeModal.tsx`、`MergePreviewView.tsx`）、`src/client/sync/sync-push-preview-size.test.ts`(新)、`src/client/sync/merge-attachments-rowguard.test.ts`(新)、`src/ui/**`（字典） | T2、T4、T5 | A16、A17 |
| T9 | 文档、CHANGELOG、四处版本号、范围外守卫用例 | `docs/**`（除 T7 的契约）、`CHANGELOG.md`、`package.json`、`package-lock.json`、`src/index.ts`（仅改为调用 `buildSyncSectionCatalog`）、`src/sync/backup-scope.test.ts`(新) | T1–T8 | A9、A18、A19 |

草案时长：T1 0.5 h、T3 0.5 h、T4 1.5 h、T6 2.5 h、T2 2.5 h、T5 0.3 h、T7 1 h、T8 2 h、T9 0.5 h；里程碑 = T2+T4 完成后可跑端到端用例（A3）。

**派活硬要求（来自红队第 8 轮的下游风险，写进 brief）**：

1. **白名单的输入必须是「即将入包的那一份 sessions `SectionData`」**，不许为拿白名单再导一次 sessions。`push()`（`sync-engine.ts:847-926`）每个 adapter 各自 `exportSectionCached`，sessions 产物只活在循环局部；二次导出会因缓存键（`round-export-cache.ts:17-22` 含 `sessions.limit` 与全部分区 `includeItems`）在不同 opts 下给出第二份字节 ⇒「入包的会话」与「白名单的会话」再次分叉（RT-3 复发）。审计用「`export` 调用计数 == 1」的探针用例查。
2. **T6 的 `sync-attachments-settle.test.ts`（A13）与 `sync-attachments-idempotent.test.ts`（A14）必须在 T2 的 A3/A4 绿之后才写**：它们断言的基线语义依赖 `exportAppliedSections` 已改走白名单（`sync-engine.ts:1854-1869`）。并行时会按旧的整库导出写期望值 ⇒ 本地绿、合并后红。

## 6. 验收（命令 + 预期；**凡新增行为，点名文件必须是本任务新建的**）

| id | 命令 | 预期 |
|---|---|---|
| A1 | `npm run typecheck` | 退出 0，无 `error TS` |
| A2 | `npm test` | 退出 0，`fail 0` |
| A3 | `node --test src/sync/sync-attachments-roundtrip.test.ts` | 退出 0；push 1 会话 + 其引用附件 → 新 stateDir pull/preview → plan 含 attachments 项且条目数 == 1 → `applyMergePlan` 后目标 home 该对象存在且 sha256 相同；夹具含 ≥1 个孤儿对象，断言 push 载荷不含它 |
| A4 | `node --test src/sync/sync-attachments-localchanges.test.ts` | 退出 0；夹具含 ≥1 个**当前无会话引用**的附件对象；push 后同盘面 `hasLocalChanges() === false`；新增一个被引用附件后 `=== true`；且 `adapter.export` 的 `files.length` < 库内对象总数（证明走白名单而非整库）；**本机删除一个被引用对象后 `hasLocalChanges() === true`（缺对象不能被当成「无改动」），再 push 后 `=== false` 且该对象不进 `droppedUnits`**（RT-33） |
| A5 | `node --test src/sync/companion-sections.test.ts` | 退出 0；`{}→{}`、`{sessions}→{sessions,attachments}`、`{settings}→{settings}`；`buildSyncSectionCatalog(createAdapters()).map(s=>s.id)` 不含 `attachments`（真适配器列表调用抽出的纯函数；旧的 `syncSectionCatalog` 是 `src/index.ts:2174-2176` 的函数内 const、无导出，拿注入夹具断言恒绿）；`OPT_IN_SYNC_SECTION_IDS` 与 `AUTO_SYNC_OPT_IN_SECTIONS` 均不含 `attachments`；（`resolvePushTargets` 的行为断言移到 T2 的 A22，不在此文件）；`attachmentWhitelist` 对同一盘面的「snapshot 剥墓碑后」与「直接 sessions 导出」两种入参返回同一 `actualSessionUnits` |
| A6 | `node --test src/adapters/sessions-units.test.ts` | 退出 0（重构不改语义） |
| A7 | `node --test src/adapters/attachments-companion.test.ts` | 退出 0；空 `includeItems.sessions` ⇒ 0 对象 + 告警；显式白名单只带命中对象；>100 MiB 单对象与 >500 MiB 总量各产生 warning；超 2 GiB 单元产生 `droppedUnits` 且 attachments 条目的 `paths` 含该单元全部 relativePath（同一 id 两路径都要出现）；同文件另断言 sessions 场景的 `droppedUnits[i].paths === undefined` |
| A8 | `node --test src/sync/layout-attachments.test.ts` | 退出 0；`BLOB_SECTIONS` 含 `attachments`；3 文件往返逐文件 `contentHash` 相同；**改写 sectionHashes 后再篡改 1 个 blob 字节** ⇒ `sync.layoutAttachmentHashMismatch`；`blobs:undefined` ⇒ `sync.layoutBlobRefsNoSink`；读回**不传** `sections` 时 `sections.attachments` 仍存在；删除 1 个 blob ⇒ 读回抛错；两个新错误码字面量 `sync.layoutAttachmentHashMismatch`/`sync.layoutBlobRefsNoSink` 与 `src/sync/layout.ts` 源码中的一致 |
| A9 | `node --test src/sync/backup-scope.test.ts` | 退出 0（RT-50）：`new Exporter({…}).export({only:['sessions']})` 的 `report.included` 不含 `attachments`；定时备份入口 `runOnce` 产出的 `sections` 不含 `attachments`。**不用 `git diff HEAD`** —— 仓库规则要求完成前 checkpoint 提交，提交后该判据恒绿 |
| A10 | `node --test src/sync/sync-attachments-whitelist.test.ts` | 退出 0；25 会话夹具（3 墓碑、1 个因 2 GiB 闸门整单元剔除、这 4 个各引 1 个独占对象、其余 21 共引 2 个对象）：①实际入包单元 21；②attachments 条目 6；③4 个独占对象不在包内；④无 `export.attachmentsLimitIgnored` / `export.attachmentsAllSessions` 告警 |
| A11 | `node --test src/sync/merge-attachments.test.ts` | 退出 0；同一 id 两路径各缺一份 ⇒ 合并后两份都在；远端缺分区 + 本机有 ⇒ `decision === 'keepLocal'` 且 `merged` 含全部本地对象（不是 `conflict`/`no-ancestor`）；本机缺分区 + 远端有 ⇒ `useRemote`；**稳态**：祖先有该分区（人工构造）、本机新增 1 个对象、远端缺 ⇒ 仍 `keepLocal` 且合并结果含新对象；混版本回归：老设备用无 attachments 快照覆盖远端后新设备 merge 无冲突项；**不传播删除**：本机缺 P（祖先与远端都有）⇒ 结果仍含 P；远端缺 P（祖先与本机都有）⇒ 结果仍含 P；**禁三方合并**：同 `relativePath` 两份不同字节（文本内容、可被三方合并）⇒ `decision === 'conflict'` 且 `merged === undefined`，`conflicts[0].reason === 'binary'` 且 `autoMergeAttempted === false`；**两侧字节相同** ⇒ `decision === 'skip'` 且不进 `autoApply`；**字节相同但改写某文件 `contentHash`** ⇒ merge 层仍 `skip`（预期），同一条载荷在读回层抛 `layoutAttachmentHashMismatch`；**非内容寻址分区回归**：远端 `workspaces` 伪造成 `{version:1,files:[]}` ⇒ `conflict`/`reason:'section'`（删掉 `:374-380` 时此条变红）；**畸形远端载荷** `{version:2,files:'x'}` ⇒ `conflict`/`reason:'section`（不抛异常）；**返回字段**：`keepLocal`/`useRemote`/`merge` 都带 `merged`，`merge` 时 `typeof autoMerged === 'number'`；**N+M 同源**：本机 1 个独有 + 对端 2 个独有 ⇒ `autoMerged === 3` 且 `N + M === 3`（RT-33/RT-36/RT-37/RT-41/RT-43/RT-46/RT-47/RT-48） |
| A12 | `node --test src/sync/ancestor-attachments.test.ts` | 退出 0；`recordBaseline` 后祖先目录无 attachments 散文件、manifest `sectionIds` 不含 `attachments`；加密分支同样；`partial-conflict-push` 路径**注入含 attachments 的 `ancestorSections`**后同样（剥的是 `opts.ancestorSections ?? sections`，不是只剥 `sections`）；**同时** `loadSyncState().sections.attachments.hash` 存在且等于本次载荷 `hashSection`（剥离不得误伤基线）（RT-35/RT-40） |
| A13 | `node --test src/sync/sync-attachments-settle.test.ts` | 退出 0；夹具含孤儿对象；`applyingSections:['attachments']` 且本机与基线一致 ⇒ 判 `dropped`（非 `unlanded`）；settle 后 `hasLocalChanges() === false` 且基线 hash 等于白名单载荷 hash |
| A14 | `node --test src/sync/sync-attachments-idempotent.test.ts` | 退出 0；push 两次第二次 `sections` 无变化；push → 会话墓碑 → push ⇒ 其独占对象不再入包；`applyingSections:['attachments']` 残留收敛后 `hasLocalChanges() === false`；limit 与全量两种口径下 `hashSection(载荷) === baseline`；**同轮顺序**：先 `hasLocalChanges()`（无白名单）再 push（带白名单）⇒ 载荷等于白名单集合（RT-34） |
| A15 | `node --test src/sync/gist/gist-attachments-unsupported.test.ts` | 退出 0；含附件 push 抛 `sync.gistAttachmentsUnsupported` 且报告可见，无部分写入 |
| A16 | `for f in src/client/sync/sync-push-preview-size.test.ts src/client/sync/merge-attachments-rowguard.test.ts; do node --test "$f" \|\| exit 1; done` | 逐文件跑：**多文件形式**的 `node --test a b` 对缺失路径静默跳过并退出 0（AUD-U1 实测），只有单文件形式才会 `Could not find …` + exit 1；①非冲突时附件不出可勾行（`mergeSectionRows()` 产出里无 attachments 行，且 `MergeModal.tsx`/`MergePreviewView.tsx` 无 `attachments`／「附件」字面量——由 `merge-attachments-rowguard.test.ts` 源码级守卫，本仓无 DOM 环境）；②conflict 时出现可裁决行且提交的 `resolutions` 含 `attachments` 条目；③三态由同一纯函数判定：`autoApply` 含 attachments ⇒「写入」（并分报「随所选会话 N 个 / 并集带入对端 M 个（不被本机会话引用）」，M 仅在 >0 时出现）；`skipped` 含 attachments 或 `plan.sections` 无 attachments ⇒「本轮无需写入 / 本轮未参与」；`pendingConflicts` 含 attachments ⇒「附件待裁决」且 sessions 行与摘要都有可见标记并可落到该行；摘要数字沿用引擎全量口径（不重算）；夹具至少三条：两侧同字节、本轮无 sessions、本机 0 条目 + 远端有对象；④预览体积/条目 == push 上报集合（白名单）而非全库；⑤**不放大**：本机白名单 0 条目 + 远端 3 个对象 ⇒ merge 得 `useRemote`（写 3 个）、随后一次 push 的 `attachments` 条目数为 **0**，报告 N=0/M=3（RT-38/RT-42/RT-49）；⑥ **不阻断是结构性判据**（AUD-U5）：`src/client/sync/sync-view.ts:768-772` 的 `pushPreviewBlocked` 只读 `skipped`、参数类型只 `Pick<SyncPushPreview, 'skipped'>`、函数体零体积字段；`src/client/sync/PushPreviewCard.tsx:49` 只把 `sizeWarn` 渲染成 `<Banner kind="warn">` ⇒ 超阈值不可能禁用推送，故不做装配层用例。可执行形态（两行均实测 exit 0）：`test "$(sed -n '768,772p' src/client/sync/sync-view.ts \| grep -c size)" = "0"`、`grep -q '<Banner key={warn} kind="warn">{warn}</Banner>' src/client/sync/PushPreviewCard.tsx`；行号漂移就按符号 `pushPreviewBlocked` / `sizeWarn` 重新定位，判据本身不变 |
| A21 | `node --test src/sync/sync-attachments-cachekey.test.ts` | 退出 0；同一 `RoundExportCache` 实例内先以无 `includeItems` 导出 attachments、再以 `includeItems.sessions=[X]` 导出 ⇒ 两次 `files.length` 不同；反向顺序同样；**`invalidate` 仍生效**：带 `includeItems.sessions=[X]` 导出后用 `adapter.export` 调用计数探针，`invalidate(['attachments'])` 后再导出 ⇒ 计数 +1（键以 `${id}\u0001` 开头）（RT-34/RT-39） |
| A17 | `node --test tests/i18n-hardcoded-guard.test.ts` | 退出 0（zh/en 文案齐全） |
| A18 | `node scripts/check-doc-versions.mjs && npm run build` | 均退出 0（版本口径 = **四处数字** + **两处声明行**，本轮全部 0.14.0。四处数字：`package.json:3`、`src/index.ts` 的 `PLUGIN_VERSION`、`package-lock.json` 根 `version` 与 `packages[""].version`，由 `tests/packaging-contract.test.ts` 的 `V-1` 钉住；两处声明行：`docs/contracts/compat-matrix.md:6` 与 `docs/contributing/versioning.md:7`，由 `scripts/check-doc-versions.mjs` 扫「适用插件版本」行钉住 —— 只改四处数字、漏掉声明行会让本条变红。口径与判据见 `docs/contributing/versioning.md` 顶部；构建需 `TEMP` 用 Windows 形式路径，见 AUD-U6） |
| A19 | `test "$(grep -c attachments src/sync/sync-selection.ts)" = "0"` | 退出 0（选择面零新增；`grep -c` 零命中退出码为 1，不能直接用） |
| A20 | `grep -q "gistAttachmentsUnsupported" docs/contracts/sync-channel-v1.md && grep -q "layoutAttachmentHashMismatch" docs/contracts/sync-channel-v1.md && grep -q "G-19" docs/contracts/sync-channel-v1.md && grep -q "0.14.0" docs/contracts/compat-matrix.md` | 退出 0（只 grep 单词 `attachments` 会被「当前只有 sessions」这类反面表述蹭过；这里钉新增的唯一符号） |

| A22 | `node --test src/sync/sync-attachments-pushtargets.test.ts` | 退出 0；显式 `sections:["sessions"]` 经 `resolvePushTargets` ⇒ 结果含 `attachments` 且**不**调用 `onSkipNonPortable`；显式 `sections:["sessions","attachments"]` 同样含且不告警；显式 `sections:["settings"]` ⇒ 不含 attachments（旧行为不变）；`sections` 缺省（portable 全量）⇒ 不含 attachments（D8：自动/默认档不带）。行为断言归 T2 作用域的 `src/sync/push-skip.ts`（RT-56） |

## 7. 风险（触发条件 → 动作）

| 风险 | 触发条件 | 动作 |
|---|---|---|
| 首次同步体积/耗时暴涨 | 附件多且大 | 预览显白名单体积 + 500 MiB 告警；不新增开关；实测超时记入 `docs/known-issues/known-limits.md` |
| 合并内存峰值 | 整库附件参与 granular 合并 | D1-⑥ 强制白名单；A4 用 `files.length < 库内总数` 兜住回归 |
| 闸门剔除造成引用悬空 | 单附件 > 2 GiB | `droppedUnits`（按路径）进报告 + 告警；文案指明对象 |
| gist 用户撞墙 | gist 通道 + 附件 | 稳定错误码 + 契约条款；提示改用 git/WebDAV/S3 |
| 加密快照内存峰值 | 加密 + 大附件 | 沿用既有整包失败语义（可见错误，不半截写） |
| 旧客户端流量与硬失败 | 混合版本 | 契约 G-19 子条写明；不强制升级 |
| 附件永久被扣 | 中断残留收敛口径不一致 | D1-⑤ + A13/A14 双验收 |
| 附件对象被逐机传染删除 | 某台设备附件库不全，另一台点一次确认 | D6 纯并集（跳过跟随删除分支）+ A11 两条不传播删除用例 |
| 轮内缓存键串用（白名单失效 / 基线比错对象） | 同轮先跑 `hasLocalChanges` 或先跑 push | D1-⑦ 键覆盖全部分区 `includeItems` + A14 顺序 + A21 可区分性 |
| 冲突无裁决入口 | 附件判冲突但行被隐藏 | D7 冲突必须成行 + A16-② |
| 摘要数字大于可见行数 | 附件不单列 | D7 计数口径 = 引擎全量 + 固定文案（不重算、不另算一套） |
| 定时备份维持旧状（不带会话/附件） | 用户用定时备份迁移 | 文档与 CHANGELOG 明确「本次只覆盖远程同步」 |
| 引用面复核的 digest 读盘成本（ADV-10 残余） | 附件库大（真机 230 MB）且用户连续预览/推送 | 键按内容算、命中即跳解压；同一份载荷重复导出只付一次哈希读盘；不做进一步分片 |
| 失败分区每轮重试（ADV-8 的代价） | 目录长期不可读（EACCES / 磁盘故障） | `hasLocalChanges` 返回 true 是「不确定」的诚实表达；push 侧该分区单独告警、不阻断其它分区，恢复后自愈 |
| 每轮本地变化检测重算被引用附件字节（AUD-S4） | 附件库大且平台走默认 60 s 兜底轮 | 已知成本：引用面有 60 s TTL，字节哈希不在其内；若实测明显拖慢，再补 `(path,mtime,size)` 摘要缓存（不在本次范围） |

## 8. 红队裁决记录

- 第 1 轮 15 条（RT-1..RT-15）全部 `accept`。
- 第 2 轮 11 条（RT-16..RT-26）全部 `accept`：RT-16→D1-⑤/A13；RT-17→D6 前置规则/A11；RT-18→D6 按路径并集/A11；RT-19→剥离点入 `recordBaseline`/A12；RT-20/21→验收改专用新文件；RT-22→A19；RT-23→A10；RT-24→A14；RT-25→D3 可区分性/A8；RT-26→D5 重写/A8。
- 第 3 轮 6 条（RT-27..RT-32）裁决：
  - RT-27 `partially-accepted`：反驳「未点名即不落地」——引擎对未点名分区按自身结论进 `autoApply`（`sync-engine.ts:1736-1750`）；接受真问题：冲突分区必须有可点入口（→D7-冲突行）、摘要计数按可见行（→D7-计数口径）+ A16。
  - RT-28 `rejected-with-simplification`：反驳前提——`h.ancestor` 由祖先 payload 计算（`merge.ts:137`），D6 剥离后恒 `undefined`；但其「去掉门槛」作为**简化**接受（→D6 无条件规则）+ A11 稳态用例。
  - RT-29 `accept`：D1 扩到六处，点名 `merge()` 本地侧（`:1629-1640`）；预览体积/条目必须等于白名单集合 + A16-④。
  - RT-30 `accept`：A4/A13 夹具加孤儿对象，断言 `files.length < 库内总数`。
  - RT-31 `accept`：A9 改 `git diff HEAD --stat`。
  - RT-32 `accept`：D2 签名改为输入 `FilesSection`；写明快照路径先剥墓碑、写入路径直接传导出产物；A5 加两入参同产物断言。
- 第 4 轮 3 条（RT-33..RT-35）全部 `accept`，并采纳红队对我两问的回答：
  - RT-33 → D6「内容寻址分区不做删除传播」采用合并层**纯并集**（不采用写侧并集：要读远端分区、多一层一致性问题）+ A11 两条 + A4 缺对象判定。
  - RT-34 → D1-⑦ 缓存键覆盖全部分区 `includeItems`（不新增 `ConfigAdapter.readsIncludeItems`，避免多一张需维护的声明表）+ A14 顺序断言 + A21 新用例。
  - RT-35 → D6 剥离只作用于祖先副本、`state.sections` 按未剥离 map upsert + A12 两条基线断言。
  - 第 4 轮同时撤回 RT-27 的「未点名分区不落地」，并指出 merge 路径不过 `classifyMergePlan` ⇒ D7 措辞已改为机制事实（`sync-engine.ts:1742-1748` + `:1946/:1957`）。
  - 摘要口径取红队给的第一选项：**不重算**，保留引擎全量数字 + 一句可证文案。
- 第 5 轮 5 条（RT-36..RT-40）全部 `accept`：
  - RT-36（high，推翻 v6 的落点）：①/② 早返回在 granular 钩子之前，attachments 无 `GRANULAR_MERGES` 登记 ⇒ 两侧都在时必撞 `no-ancestor`。D6 改为在形状闸门（`:343`）后、①（`:345`）前插 `ⓠ 内容寻址分区` 三分支；并撤回「改 granular 删除分支」的写法（`ⓠ` 已绕开）。A11 的 keepLocal 断言改严格（不是 `!== 'conflict'`）。
  - RT-37（high）：三方合并会产出与路径 sha 不匹配的字节 ⇒ `mergeFilesSectionGranular` 增 `{ noThreeWay?: boolean }`，同路径不同字节直接 `conflict`/`reason:'binary'`。A11 增该用例。
  - RT-38（medium）：固定文案在三支上为假 ⇒ D7 改为三态由同一纯函数判定 + 第三态必须可见可跳转。A16-③ 改分支断言。
  - RT-39（low）：缓存键段序写死（`adapter.id` 在最前、`\u0001` 分隔）否则 `invalidate` 前缀失效。A21 增 invalidate 计数探针。
  - RT-40（low）：剥离唯一取值点 = `omit(opts.ancestorSections ?? sections,'attachments')`，否则 `partial-conflict-push` 绕过。A12 增注入用例。
- 第 6 轮 3 条（RT-41..RT-43）全部 `accept`：
  - RT-41（high）：`ⓠ` 位置正确但内部顺序会绕过两道既有闸门 ⇒ D6 写成四条固定顺序（先 `h.local===h.remote ⇒ skip`，再形态闸门 `reason:'section'`，再缺侧，最后 granular）。A11 增「两侧同字节 ⇒ skip 不进 autoApply」「畸形载荷 ⇒ conflict 不抛异常」。
  - RT-42（medium）：0 条目仍是一份真实分区（`file-collection.ts:208-216`）⇒ D7 第二态改成「`skipped` 含 attachments 或 `plan.sections` 无 attachments」，并把「随所选会话 N 个 / 并集带入对端 M 个」拆成两句分别报数；A16 夹具补三条。
  - RT-43（low）：`keepLocal/useRemote/merge` 必须带 `merged`（否则 `:1746` 恒进 pendingConflicts），`merge` 补 `autoMerged`；A11 增断言。
- 第 7 轮判定 `PASS-WITH-FIXES`，4 条 medium 全部 `accept`，v9 落实：
  - RT-46：`h.local===h.remote` 判据写死为「路径集合 + 逐文件字节」（`sync-state.ts:180-187`，不含 `contentHash`/顺序）；声明哈希与字节的一致性只由读回校验负责，两处互不替代。A11 增「改写 contentHash ⇒ merge 仍 skip、读回抛错」。
  - RT-47：明确**保留** `:374-380`（域 = 非内容寻址分区，对 attachments 是不可达兜底），A11 增 workspaces 伪造回归。
  - RT-48：`autoMerged` 口径改为 `mergePoints`（= 并入路径数；`noThreeWay` 下 = 本机独有 + 对端独有），并要求 `N + M === autoMerged` 同源；A11 增断言。
  - RT-49：并集带入对象的三条处置（不进 push 白名单 / 不清磁盘 / 计入兜底快照体积）写进 D7；文案 M 带「不被本机会话引用」且仅 >0 出现；A16 增「不放大」断言（白名单 0 + 远端 3 ⇒ push 0 条）。

- 第 8 轮判定 `PASS-WITH-FIXES`，5 条全部 `accept`，v10 落实：
  - RT-50：A9 从 `git diff HEAD --stat` 改成行为用例 `src/sync/backup-scope.test.ts`（`Exporter.export({only:["sessions"]})` 的 `report.included` 不含 attachments；`runOnce` 产出的 `sections` 不含）——原判据在仓库要求的 checkpoint 提交后恒绿。
  - RT-51：本仓无 DOM 测试环境（`package.json:84` 只跑 `node --test`；先例 `src/client/chat/rollback-entry-view.test.ts:1067`）⇒ D7 增 `MergeSectionRow.subline?: string`，JSX 只渲染该字段，正确性由纯函数用例 + `merge-attachments-rowguard.test.ts` 源码守卫（字面量不得出现在 `MergeModal.tsx`/`MergePreviewView.tsx`）证明。
  - RT-52：`syncSectionCatalog` 原为 `src/index.ts:2174-2176` 的函数内 const、无导出 ⇒ 抽 `buildSyncSectionCatalog(adapters)` 到 `src/schema/section-catalog.ts`（T1），`src/index.ts` 只改为调用（T9）；A5 用 `createAdapters()` 的真适配器列表断言，不再用注入夹具凑绿。
  - RT-53：`droppedUnits` 改 `{ unitId: string; paths?: string[] }[]`——attachments 填 `paths`（同一 id 的多条 relativePath 都要出现）、其余分区不填；A7 加两条断言。
  - RT-54：A20 钉 `gistAttachmentsUnsupported`/`layoutAttachmentHashMismatch`/`G-19` 三个新增符号（只 grep 单词 `attachments` 会被反面表述蹭过）；A8 加「错误码字面量与 `src/sync/layout.ts` 一致」。
  - 同轮两条下游风险已写进 §5 派活硬要求（白名单同源导出、T6 用例依赖 T2 顺序）。
- 第 9 轮（上限轮）判定 `BLOCK`，2 条 medium 全部 `accept`，v11 落实：
  - RT-55：A16 命令原本只点名 `sync-push-preview-size.test.ts`，守卫文件不写也退出 0（`npm test` 的通配对缺失文件静默）⇒ 命令同时点名两份文件，预期首句要求「两份都必须存在」。
  - RT-56：A5 里 `resolvePushTargets` 的断言落在 T2 的 `src/sync/push-skip.ts`，而 T2 依赖 T1、T1 验收即 A5 ⇒ 死锁或双写 ⇒ A5 只留纯函数断言，该行为断言移入 T2 的 **A22**（新文件 `src/sync/sync-attachments-pushtargets.test.ts`，T2 写作用域）。
- 第 9 轮后：上限用尽，两条改法均为机械替换且已落盘；红队未复查 v11。

## 9. 审计裁决记录（第 1 轮，三名只读审计者）

审计分工：`audit-engine`（T1/T2/T5）、`audit-storage`（T3/T6/T7）、`audit-ui-docs`（T4/T8/T9）。三家均判定「验收通过、无 BLOCK」，共 14 条 findings；每条都要求做一次「改坏则变红」反证，三家均已完成并在结束时把工作树还原为空。

| id | 严重度 | 问题 | 裁决 | 落实 |
|---|---|---|---|---|
| AUD-U1 | medium | A16 原命令是多文件形式 `node --test a b`，缺失路径被静默跳过并退出 0（实测），判据证明不了「两份文件都真跑过」 | accept | 已改 §6 A16 为逐文件 `for f in …; do node --test "$f" \|\| exit 1; done` |
| AUD-U2 | low | 「超 2 GiB 单元 ⇒ `droppedUnits` 带全部路径」只有 `TinyGate` 机制层证据，真实闸门值无断言 | accept | 派回 impl-t4：补 `sectionByteLimit() === BUNDLE_MAX_BYTES` 断言 |
| AUD-U3 | low | `droppedUnits[].paths` 无生产消费者（浏览器侧只拿数量） | accept（降级） | 不新增 UI；D4 明确该字段为「契约 + 诊断」用途，告警文案说明对象是内容 id 而非文件名（见 D4 补句） |
| AUD-U4 | low | 目录口径守卫只扫 `src/index.ts`，不防第三处重建同一并集 | accept | 派回 impl-t9：扩到全仓非测试文件，合规文件数必须 = 1 |
| AUD-U5 | low | 「体积不阻断」只有纯函数层证据，无装配层断言 | accept（记为结构性判据） | §6 A16 补一句判据：阻断函数 `pushPreviewBlocked` 不读体积字段；不做装配层用例 |
| AUD-U6 | low | `npm run build` 对 `TEMP` 路径形式敏感：默认 `%TEMP%` 与 MSYS `/d/...` 都稳定 `TS5033 … Access is denied`，只有 Windows 形式路径才绿 | accept（环境事实） | §6 A18 写明用 Windows 形式 `TEMP`；不改代码 |
| AUD-S1 | medium | `ⓠ` 单侧缺分支绕过形态闸门：本机缺 + 远端畸形得到 `useRemote` 并携带畸形 `merged`，违反「值形状不对绝不原样采用」，失败被推迟到下游 validate | accept | 派回 impl-t6：缺侧前补形态校验 ⇒ `conflict(path:'$', kind:'key', reason:'section')` + 两条用例 |
| AUD-S2 | low | 写外置仓时信任分区自带 `contentHash` 作 blob key，不与字节比对 | accept | 派回 impl-t6：写入前 `sha256Hex(data)` 校验 + 单测 |
| AUD-S3 | low | `sessionUnitIdsOfSection` 与 `sync/session-tombstones.ts` 同名不同义，且新函数无生产调用者 | accept | 派回 impl-t3：删除或重命名（二者择一，不留死导出） |
| AUD-S4 | low | 每轮 `hasLocalChanges` 重算全部候选分区与被引用附件字节，无摘要缓存 | accept（已知成本） | 记入 §7 风险表；本轮不做缓存（附件层已有引用面 60 s TTL，字节哈希不在其内） |
| AUD-E1 | medium | `localSections()` / `appliedSections()` 把 sessions 导出两次（`appliedSections` 恒 2，手动 merge/apply 无缓存吸收） | accept | 派回 impl-t2：同参复用 `sessionsSource` + 计数断言 |
| AUD-E2 | medium（latent） | `hasLocalChanges` 的附件白名单来自不受限 sessions 导出，push 白名单来自受限产物 ⇒ `sessions:{limit:N}` 后恒「有改动」；当前不可达（自动档只 mcp） | accept | 派回 impl-t2：选项透传 + A4 补 `limit` 场景 |
| AUD-E3 | low | `applyMergePlan` 的 `baseIds = withCompanions(appliedIds)` 只进 manifest 声明，而 `buildSnapshotZip` 重建 manifest ⇒ 从不被读取 | accept | 派回 impl-t2：删派生改注释，或让声明真被消费（二选一） |
| AUD-E4 | low | A4 单会话夹具：删掉白名单后仍绿，证明不了「按会话集合裁剪」 | accept | 派回 impl-t2：加第二会话 + 独占对象断言 |
| AUD-E5 | low | A4 测试文件仍写「类型面尚未并入」并强转，`src/core/types.ts:95` 早已并入 | accept | 派回 impl-t2：删强转与过期注释 |

同轮另记三条（不单独派活，随上述修复处理）：①`merge-attachments.test.ts` 的「本机缺」用例缺祖先，RT-33 核心场景无回归（随 AUD-S1 一并补）；②`merge.ts` 关于畸形载荷「会抛 TypeError」的注释与实测不符（改成事实）；③`attachments.ts` 的 `scanCache` 为进程级单例，需核实键是否含 home 维度（随 AUD-U2 一并核实）。

## 9.1 审计第 2/3 轮（复查与收口）

第 2 轮：三名审计者在原上下文复查第 1 轮修复，并各自重跑验收与反证。`audit-engine` 判 PASS（E1–E5 逐条关闭），`audit-ui-docs` 与 `audit-storage` 各带新 findings（下表和表二）。第 3 轮只做收口确认，三家全部 PASS、无新增 finding。

| id | 严重度 | 问题 | 裁决 | 落实 |
|---|---|---|---|---|
| AUD-U7 | low | 台账声称 AUD-U5 的落实是「§6 A16 补一句判据」，但 §6 A16 里没有这句 ⇒ 台账与产物不一致；另 `versioning.md` 的「四处数字」与 A18 的「五处」指代不同 | accept | §6 A16 补第 ⑥ 条（结构性判据 + 两条可执行形态）；`versioning.md` 统一成「四处数字 + 两处声明行」并与 A18 互指 |
| AUD-U8 | low | 并集守卫按原始文本窗口判定，注释里抄公式也算命中，与文件头宣称的「同一处表达式」不符 | accept | `stripComments()` + `sameExpression()`（不跨 `;{}`）+ 标识符 `\|\|` 并集，判据收紧成「表达式」；副本实测三种真实重建写法仍红、纯注释文件转绿 |
| AUD-E6 | low | 一次不可复现的整批失败（`A16-③-④` 期望 `keepLocal` 得 `conflict`），双缺分支当前被 `h.local===h.remote` 隐式挡住 | accept（显式化） | `merge.ts` 加「双缺 ⇒ skip」显式分支 + 两条用例（三方都无 / 祖先带入 id 但两侧都缺） |
| AUD-S5 | medium | 条目级畸形（`files:[null]`、`files:[{}]`、`files:[1]`、缺 `data`、`data:null`）在 `computeHashes` 阶段抛 TypeError，早于任何形态闸门 ⇒ 每次同步整轮失败 | accept | `merge()` 入口前置换算：`isWellFormedFileEntry` / `hasMalformedFiles`；祖先侧畸形降级「无祖先」，local/remote 命中者不进 `hashSection`，直接 `conflict(path:'$', kind:'key', reason:'section', autoMergeAttempted:false)`；A11 21 → 29 条 |

非阻塞观察（记录，不在本轮改）：

- 条目级畸形校验覆盖**所有** files 形态分区（抛点在 `hashSection`，按分区豁免会留同一颗雷）；`sessions` 条目级畸形也从「整轮异常」变成该分区 `conflict/section`，行为已由探针确认，但尚无专用回归用例。
- `isWellFormedFileEntry` 接受 `data` 为 string：`sha256Hex` 本身接受 `Uint8Array | string`（`src/utils/hashing.ts:24-25`），收紧成只认字节会把既有字符串夹具从「能哈希」变成整分区冲突；`FileEntry.data` 的契约类型仍是 `Uint8Array`。
- `hasMalformedFiles` 对任何「带 `files` 数组」的分区生效；当前 registry 里只有 files kind 分区拥有 `files`，若将来 JSON 分区引入同名字段会被误判。
- `PORTABLE_SECTION_IDS` 与 `OPT_IN_SYNC_SECTION_IDS` 是两个派生集合而非并集，守卫不再对它们的「相邻」报红是正确行为；`PORTABLE_SECTION_IDS` 今天只在桶里转出，将来接入收集面时应补一条「registry portable 集合 = adapters 里 `portability==='portable'` 的 id 集合」守卫。
- `baselineSessions` 只在内存（`sync-engine.ts:623`），重启后首轮 `hasLocalChanges` 退回全量口径；当前不可达（auto 档只 `mcp`），若将来把 `sessions` 放进 auto 档，必须同时把基线口径持久化进 sync-state。

### 9.2 对抗测试（第 1 轮，6 条 + 1 文档项，全部 accept）

对抗测试由 `adversarial-attachments` 新上下文执行（只读，19 个探针在 `.tmp/adv/` 内构造后删净）。判定 BLOCK，6 条 findings 全部 accept 并修复，提交 `7ccc9d6d`。

| id | 严重度 | 问题 | 裁决 | 落实 |
|---|---|---|---|---|
| ADV-1 | medium | 引用面索引按 `mtime+size` 采信 ⇒ 等长改写会话日志后 push 仍带旧对象，远端会话引用悬空且零告警 | accept | `section-export.ts` 载荷自洽复核：`reconcileRefs` 从即将入包的那份 sessions 分区重算引用集，差集合并白名单后**强制重导一次**（`exportOnce` 第 4 参 `force`）+ `correctRefIndex` 校准持久索引；`sync.attachmentsRef{Expanded,Missing,Unreadable}` 三条告警 |
| ADV-2 | medium | 附件根目录列举抛 EACCES 被当空目录 ⇒ 空分区覆盖远端，文案把「读不出」说成「空」 | accept | `file-collection.ts` 列举 catch 判 errno：仅 ENOENT 算空，其余抛 `adapter.dirUnreadable` 走既有 `sync.sectionFailed`，失败分区不进 `sections`（`sessions`/`skills`/`self` 同口径收紧） |
| ADV-3 | low | `previewPush` 不合并分区 warnings，闸门剔除时预览 `count:0`/`message:null` | accept | `sectionWarningsText()` + 引擎七处接入；导出失败的分区也保留一行（`changed:false`） |
| ADV-4 | low | 内联快照读回（无 `.blobs.json`）不逐文件校验，等长篡改可读回 | accept | `layout.ts` 内联分支对内容寻址分区用 `attachmentIdOfRelPath` 取路径 hex 与 `sha256Hex(data)` 比对，不符抛 `sync.layoutAttachmentHashMismatch` |
| ADV-5 | low | `refsToSection` 不校验 `relativePath` 穿越 | accept | `isSafeRelPath` 下沉 `blob-store.ts`，读 blob 前校验，不合格抛 `sync.blobRefPathUnsafe` |
| ADV-6 | info | 双侧同字节畸形恒判 conflict（不该让人点「确认」） | accept | `merge.ts` 先 `deepEqual(l[id], r[id])` ⇒ `skip`，不同才 conflict |
| ADV-7 | info | D1 写「六处接入」，实际五处——`applyMergePlan` 的 `baseIds` 是显式不派生 | accept | D1 标题、第 4 条、T2 行统一改为「五处接入 + 一处显式不派生」 |

同轮额外修掉一个对抗测试之外的真缺陷：`refsOfLogBytes()` 的明文分支不可达（`scanZstdFrames` 对非 zstd 抛 `invalid frame magic`，一律返回 `null` ⇒ 明文日志被判「读不出」并退回整库）。修法是把「无 zstd 魔数 ⇒ 按明文」判定挪到 `scanZstdFrames` 之前。

对抗测试自报 NOT VERIFIED（不在本轮能力面内）：单对象 >2 GiB 的真实闸门（已用压低 `sectionByteLimit()` 走同一路径）、`zstdAvailable()===false` 的文案键、git 通道 sparse 运行时、真机 339 份日志/230 MB 的慢路径、各通道上传失败形态。

### 9.3 对抗测试（第 2 轮复查，4 条全部 accept 并修复）

第 2 轮判定 **PASS**（第 1 轮 6 条全部真关闭：每条都用原构造复现，并反向验证「改坏则变红」），同时新提 3 条 low + 2 条 info，已全部处理，提交 `f5331ebe`。

| id | 严重度 | 问题 | 裁决 | 落实 |
|---|---|---|---|---|
| ADV-8 | low | 导出失败时基线不前进、比对又跳过失败分区 ⇒ 恢复后 `hasLocalChanges` 仍 false，远端永远缺该分区 | accept | `local-changes.ts:41-42` catch 改 `return true`（读不出 ≠ 没变化）；用例 `sync-attachments-localchanges.test.ts:274` 覆盖 正常 → EACCES → 恢复 三段 |
| ADV-9 | low | 复核层把「被闸门剔除」误报成「不在本机」，同一份告警自相矛盾 | accept | `droppedRefIds()` 把 `droppedUnits[].paths` 折成 id 集合，先发 `RefExcluded` 再发 `RefMissing`；两条用例分别构造「被剔除」与「真缺」 |
| ADV-10 | low | 复核层每轮全量解压日志（合成 120×300 帧实测 557–675 ms，真机外推 ≈2 s/轮），抵消持久索引的意义 | accept | 内容 digest 键（`sha256('refs-v1' + 逐份路径与字节)`，不含 mtime/size）+ 4 槽 LRU；命中即跳过解压与索引校准；用例用解压计数（第二次增量 0、改一字节增量 1），不用耗时 |
| ADV-11 | info | 内联读回复用外置文案（内联没有 blob 仓，措辞不成立） | accept | 新增 `sync.layoutAttachmentHashMismatchInline`；用例断言两条码互不复用、内联文案不含 blob/外置字样 |

第 2 轮另留两条 info 已一并了结：ADV-7 的计划措辞（D1 第 1 条括注「`baseIds` 不在此列」）与本轮 ADV-11 同批修掉。

**残余成本（写进风险表）**：digest 是对**整份 sessions 载荷**算的，一次预览/推送仍会为算键读一遍载荷字节（不复制、不拼接）；同一份载荷重复导出才真正省掉解压。

### 9.4 对抗测试（第 3 轮，末轮）—— 回归引入的新阻塞项与修法

第 3 轮复查判定 **BLOCK**：第 2 轮的 ADV-8/9/10/11 与 ADV-7 全部真关闭（含反向风险核对），但 ADV-8 的修法把一条既存缺口变成**必然路径**，因此新增 ADV-12（medium）与 ADV-13（low）。两条均已修复。

| id | 严重度 | 问题 | 裁决 | 落实 |
|---|---|---|---|---|
| ADV-12 | medium | ADV-8 让 `hasLocalChanges` 在导出失败时返回 true ⇒ 自动同步每轮都会 `push`，而 push 从不拦「候选分区导出失败」⇒ 失败窗口内的第一次推送会发布一份**不含该分区**的快照（远端的旧快照被挤掉），且基线未推进、无任何状态记住「远端已缺这个分区」⇒ 恢复后 `hasLocalChanges=false`，永不再补推 | accept | `pushSections()` 返回 `failed: SectionId[]`；`push-skip.ts` 新增 `exportFailedDroppedByUpload(failed, remote, baseline)`；`push()` 在**任何 upload 之前**整轮拒绝（`ok:false` + `sync.pushExportFailedDropped`，零远端写入、基线不动）。判据同时看**远端分区清单与本机基线**——加密快照的远端清单在 `transport.ts` 里恒空，只问远端会让这条守卫在加密通道形同虚设 |
| ADV-13 | low | `import.sessionAttachmentsMissing` 把「源机推送时该分区读不出」说成「多半是导出时未勾选会话附件分区」，归因指向错误补救动作 | accept | 文案改中性：可能是未勾选、也可能是该轮读不出，并指向源机的推送报告（zh/en 同步） |

**边界（如实记录）**：①加密通道 + 全新机器首次推送（两边都没有该分区痕迹）按首次同步语义放行，与不加密时一致；②既有 `unlandedDroppedByUpload` 的同一加密盲区当时不在本轮范围，未动 —— **已由 #158 收口**：加密快照仍整轮拒绝，但拒绝自成一档 `skipped:'unlanded-dropped'`（`conflict` 不置位）并另开 `force` 出口；③`force: true` 不解除**本守卫（导出失败）**的拒绝（force 是覆盖语义，不是删远端数据）—— #158 的未落地守卫才有 `force` 出口，两条不是同一条守卫。

**用例**（新文件 `src/sync/sync-attachments-export-failed.test.ts`，4 条）：远端带着而本轮导不出 ⇒ 拒绝且零上传/基线不动/恢复后自愈并补回；首次推送就导不出 ⇒ 放行（不阻断初次同步）；加密形态（远端清单空、基线有）⇒ 仍拒绝；两边都没有 ⇒ 不拦。守卫反向验证过：把判定改成恒 `[]` 时用例①变红、抽掉基线实参时用例③变红。

### 9.5 对抗测试第 4 次（补验同一轮 finding，非新一轮攻击）

补验判定 **PASS**：ADV-12 与 ADV-13 均真关闭（原始五步构造、加密形态、首推即失败、`force` 行为逐条实测，并反向验证「改坏则变红」）。补验同时照出一条**本守卫自己的可用性回归** ADV-14，已修（提交 `026ec637`）。

| id | 严重度 | 问题 | 裁决 | 落实 |
|---|---|---|---|---|
| ADV-14 | low | ADV-12 的守卫位置早于隔离/沿用逻辑 ⇒ 有未裁决冲突要走隔离推送时，本可安全的推送也被整轮拒（`buildConflictIsolatedSnapshot` 对导出失败的分区沿用远端副本，上传不会抹掉它）；autosync 连续失败退避到 1 h | accept | `sync-engine.ts:931-935` 只在 `carryOverFromRemoteId === null` 时判 `exportFailedDroppedByUpload`；新增第 5 条用例（有 carryOver ⇒ `ok:true` 且最终快照 `sectionIds` 含 attachments、`shippedFiles` 为远端原件；无 carryOver ⇒ 仍 `ok:false`）。`sync-engine.ts` 仍 2237 行 |

补验另留三条 follow-up（**不在本轮修改面**，见 §7 风险表）：

- **ADV-15 low（既有同类面）**：held/conflicted 分区在「远端副本 == 基线」时被整体丢弃、零告警——`push({skipSections:['attachments']})` 会让远端最新快照从此不含该分区。属既有冲突/未落地语义（#158 同族），本轮新增不变量只是把它照得更亮，未改（#158 只给**未落地守卫**加出口与告警，这条冲突/点名语义的丢弃仍未改，留待后续票）。
- **ADV-16 info**：某分区**永久**读不出时没有安全逃生口——用户只剩「修权限」或「窄化推送（会删远端该分区）」两条路。
- **口径不一致（已收口，#158）**：`unlandedDroppedByUpload` 此前没有隔离例外、比 `exportFailedDroppedByUpload` 更严；#158 后两条守卫的「隔离轮让路」与「`force` 出口」同口径（判据都在 `push-skip.ts` 的 `remoteCarryOverSnapshotId` / `unlandedGuardExempt`），差别只剩「未落地守卫要求远端 hash 变化」这一条本意。
- **观察（不改判）**：ENOENT（目录在、对象没了）仍按「本机确实是空」上传，有两条告警、不静默；瞬时挂载丢失去若表现成 ENOENT，仍可能覆盖远端那份。

## 10. 待裁决

无（用户已授权红队 9 轮上限；ADV-15/16 与口径不一致已登记为后续工作，不阻塞本次交付）。

## 11. 后续收口：ADV-15 / ADV-16（用户 2026-11-29 明确要求继续做）

### 11.1 目标

把「快照只装本轮载荷 ⇒ 远端最新快照里那些分区的旧副本一起消失」这条**结构性缺口**从「拒绝」改成「优先沿用、沿不了才拒」，使：
- **ADV-15**：held / conflicted / unlanded / 导出失败的分区不再被静默丢弃 —— 远端最新快照继续带着它们（沿用远端副本），基线不推进。
- **ADV-16**：分区永久读不出时有了安全逃生口 —— 其它分区照推、远端那份被沿用而不是被删；只有「远端那份与我们有未知差异且读不出（加密通道）」才仍然整轮拒绝，并在文案里给出下一步。

### 11.2 设计（D9）

1. **沿用点只有一个**：`push()` 在 `snapshotPlainSections` 定型后、加密与上传之前，对「本轮不在载荷里、但远端最新快照带着」的分区，把**远端副本原样**填进快照。填充集合 = `held ∪ failed`（`skipped` 的显式窄化除外，见第 3 条）。
2. **沿不了才拒**：远端快照加密时无法取明文副本 ⇒ 保持既有 `sync.pushSkipUnlandedDropped` / `sync.pushExportFailedDropped` 整轮拒绝；明文远端沿用成功 ⇒ 两条守卫不再触发（它们只在无法沿用时判定）。ADV-12 的「别删远端」目标由沿用直接满足，比拒绝更可用。
3. **窄化仍是显式破坏**：`opts.sections` 收窄导致远端分区不再出现在新快照里 —— 这是用户明确意图，**不沿用**，但必须如实报数：报告与预览新增 `droppedRemoteSections`，文案写明「远端最新快照将不再包含这些分区（旧快照仍在历史里）」。GUI 预览要能看见。
4. **沿用不等于合并**：沿用分区的基线**不推进**（`state.sections[sid]` 不动），下一轮仍按原判据 held，绝不把远端版本冒充本机版本。
5. **成本**：只在「有 held/failed 且远端带着它」时多下载一次远端快照（`lastMergedRemoteSnapshot` 命中则 0 次）。

### 11.3 新契约字段

| 位置 | 字段 | 语义 |
|---|---|---|
| `SyncPushReport` | `preservedRemoteSections?: SectionId[]` | 本轮沿用了远端副本的分区（缺省 = 无） |
| `SyncPushReport` | `droppedRemoteSections?: SectionId[]` | 因显式窄化将不再出现在远端最新快照的分区（旧快照仍是历史） |
| `SyncPushPreviewSection` | `preserved?: boolean` | 该行不来自本轮导出，而是沿用远端副本 |
| `SyncPushPreview` | `droppedRemoteSections?: SectionId[]` | 同报告口径 |

### 11.4 步骤与验收

| 步 | 目标 | 写作用域 | 依赖 | 验收 | 状态（2026-11-29） |
|---|---|---|---|---|---|
| A1 | 引擎：沿用逻辑 + 两条守卫改判 + 两个报告字段 | `src/sync/sync-engine.ts`、`src/sync/push-skip.ts`、`src/sync/messages.ts`、`src/core/messages.ts` | — | 新用例 `src/sync/sync-attachments-preserve.test.ts`：held 明文 ⇒ `preservedRemoteSections` 含该分区且快照 `sectionIds` 含它、基线不动；held 加密远端 ⇒ 仍 `ok:false`；导出失败明文 ⇒ 沿用且 `ok:true`；`opts.sections` 窄化 ⇒ `droppedRemoteSections` 列出被丢的分区 | ✅ 已落实。沿用逻辑落在 `src/sync/preserve-remote.ts`（引擎只留调用），`sync-attachments-preserve.test.ts` 7 条全绿；`node --test src/sync/*.test.ts` → **953 条 / 953 pass / 0 fail**（24.4 s） |
| A2 | 预览：`preserved` 行 + `droppedRemoteSections` | `src/sync/sync-engine.ts`（previewPush）、`src/sync/sync-preview-assembly.ts`（若存在） | A1 | `src/sync/sync-push-preview-preserve.test.ts`：预览行 `preserved:true`、`sizeBytes` 为 0/缺省、`changed:false`，且预览与 push 报告口径一致 | ✅ 已落实。`sync-push-preview-preserve.test.ts` 3 条（含「窄化报数与 push 报告逐字一致」「清单不可见时预览同样整轮拒绝」），随上面 953 条全绿 |
| A3 | GUI：沿用行与「将丢远端分区」提示 | `src/client/sync/**`、`src/client/sync/sync-locales.ts` | A2 | `src/client/sync/sync-push-preserve-view.test.ts` + 行守卫 `node --test`；`npm test` 全绿 | ✅ 已落实。`sync-push-preserve-view.test.ts` 8 条 + `node --test src/client/sync/*.test.ts` → **294 条 / 294 pass / 0 fail**（4.6 s）；`npm test` → **6920 条 / 6916 pass / 4 skipped / 0 fail**（267.8 s） |
| A4 | 文档与版本 | `CHANGELOG.md`、`docs/contracts/sync-channel-v1.md`、版本五处 | A1–A3 | `node scripts/check-doc-versions.mjs` 0 不一致；契约新增 G-35（沿用不删除）与 G-36（窄化必须报数） | ✅ 已落实（文档）：CHANGELOG 一条 + 契约 §7.3.1/§7.4/§7.5/§7.7 + 证据库一节。`check-doc-versions.mjs` → 0 不一致。**版本号不升**：0.14.0 尚未发布，本轮并入同一条目 |

### 11.5 风险

| 风险 | 触发条件 | 触发后做什么 |
|---|---|---|
| 沿用把远端旧副本「洗白」成新快照内容 | 远端分区内容与本机意图不同 | 基线不推进 + 文案明示「本轮沿用远端副本」，下轮仍 held；A1 用例断言 `state.sections[sid].hash` 不变 |
| 多一次远端下载拖慢推送 | 每轮都有 held 分区 | 只在「有 held/failed 且远端带着」时下载，`lastMergedRemoteSnapshot` 命中即 0 次；A1 断言下载次数 ≤1 |
| 加密远端仍拒绝 ⇒ 用户以为「永久卡死」 | 加密 + 读不出 + 远端有 | 文案给出两条可行路（修权限重试 / 关闭加密后合并且沿用），A1 断言文案含两条出路。**现状（2026-11-29 已落实）**：硬拒绝分支在既有键后追加 `sync.pushPreserveRemedy`，沿用失败另有 `sync.pushPreserveFailed`（自带 ① 修好读权限重试 ② 关闭加密后重试），A1 用例断言两条出路都在 |
| `sync-engine.ts` 棘轮零余量 | 新增逻辑超行 | 沿用逻辑进 `src/sync/preserve-remote.ts` 新模块，引擎只留调用与判据 |
