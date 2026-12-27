# 会话与导入导出 — 经验与证据存档

> 定位：规则与事故的实测证据存档 ｜ 真源：对应复现脚本与单测 ｜ 最后核对：2026-12-27
>
> 本文件是**经验/证据**：真机事故、量化数据、复现与复核脚本；**规则本体在 `AGENTS.md`**（对应小节读取）。
> 条目结构：每个 `###` 是原 `AGENTS.md` 的一条完整条目（逐字搬迁，未改写）。域 → 规则 的对应表见 `docs/evidence/README.md`。

## 宿主整文件快照的「存在但读不出来」绝不写 `existed:false`

- **宿主整文件快照的「存在但读不出来」绝不写 `existed:false`**（2026-10-08 UX 审查，数据安全）：`backupHostFiles` 读失败 / 存在性探测失败一律登记 `existed:true` + `unreadable:true`（无 blob），`planRestore` 据此**只跳过并说明、绝不产生 `hostFileRemove`** —— 写成 false 等于「当时不存在」，回滚会删掉用户真实的 settings.yaml。同轮：`prune` 的 recovery 引用集合**读不到即放弃本轮清理**（绝不按空集合继续删），新增 `FileSnapshotStoreOptions.onWarn`（宿主接 `host.log.warn`）让放弃/失败可见。护栏：`src/core/backup.test.ts`、`tests/core/restore.test.ts` 的 `R-host-unreadable`；证据见 `docs/archive/2026-10-known-pitfalls.md`（同序条目）。
- **宿主整文件与文件类分区仍是两条读失败口径（如实记录，未统一）**：宿主整文件走 `existed:true` + `unreadable:true` 后**只跳过并说明**；文件类分区则上抛成**分区级可见失败**（`export.sectionFailed` + 一条 warning，见下节）。把「宿主文件 unreadable」也接进导出报告的告警面属另一条线，改动要同时过 `planRestore` 与报告文案两处。

## 文件类分区收集一律走 `utils/recursive-walk.ts`

- **文件类分区收集一律走 `utils/recursive-walk.ts`**：`readdir` 对目录 junction/符号链接返回 `isSymbolicLink()===true`（`isDirectory()` 为 false），自写分支会**静默丢整块内容且备份仍报成功**（issue #37 丢 12 MB）；新文件类 adapter 用 `adapters/link-report.ts` 的 `listFilesDetailed` + `linkWarnings`，别直接调 `ctx.fs.listRecursive`。内核同时**整棵跳过 `node_modules`**（任意深度，issue #76：技能自带依赖会把单个分区顶到上万条目、撞 10000 条目闸门使定时备份永久失败），跳过项经 `RecursiveListing.skippedDepDirs` 进告警（导出报告 / 预览 / 离线 CLI 三处同源），**绝不静默**。

## `pnpmWorkspace` 与 `plugins.patchFiles` 必须同进同出

- **`pnpmWorkspace` 与 `plugins.patchFiles` 必须同进同出**（issue #35）：只搬 `pnpm-workspace.yaml` 文本会让目标机 pnpm 拒绝**一切** `add`（`Failed to read patch file`）；导入端写入前剔除目标机无法满足的 `patchedDependencies`（`adapters/pnpm-workspace.ts`）并让剔除在计划里可见；市场通道对 `patchFiles` 与 `localTarballs` 同级双端拒收。

## 只在 `dsh.profile.bundles` 里声明的层绝不能被 npm 安装

- **只在 `dsh.profile.bundles` 里声明、`dependencies` 与 profile `node_modules` 里都没有的层，是 DSH 从自己的安装位置解析的**（issue #95）：与 `boot-safety.ts` 的「`@deepseek-ai/*` 由 DSH 从它自己的安装位置解析，本机探测不到属预期」、`RESCUE_KEEP_BUNDLE_PREFIXES = ['@deepseek-ai/']` 同一口径。导入端对这类条目**只把名字声明回目标机的 `dsh.profile.bundles`**（该写入是 `plugins` 的文件类目标，进导入前快照、可回滚），**绝不走 `dsh plugin add`** —— 按裸包名安装拿到的是 npm `dist-tags.latest` 的副本，与 host 版本线脱节。**真机证据（2026-10-17，报告者为第三方用户）**：host 升到 `0.2.1-rc.2` 后同步/恢复旧配置，`@deepseek-ai/dsh-experimental-session-search` 被装成 `0.2.1-alpha.2`（该 dist-tag `latest` 至今指向 10-09 的 alpha），alpha 的 bundle patch 把 `sessionQuery` 放进隔离组 → rc.2 host 的 `session-controller` 注入不到它 → 一直 pending → 网关对 session/create 一律 service-unavailable（「新建会话报错」）。**本机复核**：`~/.dsh/profiles/desktop/package.json` 的 bundles 里有 3 个 `@deepseek-ai/dsh-experimental-*`，`dependencies` 与 `profiles/desktop/node_modules/@deepseek-ai/` 里都没有它们；而 `D:\Apps\DSH\resources\app.asar` 的头部字节扫描能直接找到 `dsh-experimental-auto-review` / `dsh-experimental-agent-team-profile`（包确实在 DSH 自己的安装目录里）。**边界**：本地**有**落盘副本的手工层（无依赖行但有 `node_modules` 副本）不在此列 —— 那种层得靠安装通道才能在目标机存在，保持旧行为（本次不改）。**失败语义**：目标 profile 清单缺失 / JSON 坏 / `bundles` 非字符串数组 → 只在计划里记非致命 warning，**绝不重建清单**（`bundles` 非空即替换默认插件栈，凭空造 = 悄悄改装配语义）。**护栏**：`src/core/plugin-cli.fs.test.ts`（`bundlesOnly` 标记 / `isBundlesOnlyEntry` / `mergeBundleDeclaration`）、`src/adapters/plugins.test.ts`（只声明不安装 / 旧包形状推断 / 三态告警）、`tests/core/patch-file-snapshot.test.ts`（清单 ref 进快照 + 回滚逐字还原）。

## 会话日志的字节改写只允许在宿主侧

- **会话日志的字节改写只允许在宿主侧**（issue #45）：多帧 zstd 容器，改写 cwd 只换第 1 帧 + 尾部流式拷贝 + 发布前自检，**Windows 上 rename 覆盖前必须关闭读句柄**。`src/utils/zstd-frame.ts` 纯字节帧工具；`src/utils/session-log.ts` 是宿主适配器与 CLI 的唯一实现（core 禁止 import）。**头等硬约束**：DSH 校验「日志位置 == `projectKey(header.cwd)/id`」，**改写 header 必须连目录一起归位**，搬不动就回滚（否则 `dsh web` 报 `corrupt session log`，同 id 出现在两个 projectKey 则报 `duplicate JSONL session id`）。索引刷新用 `reindexSessionHeader`（**不要用会清空 sessionPaths 的 `replaceHeaderIndex`**），刷不了如实汇报。**应用内修复（T8）**：`utils/session-repair-service.ts` + `POST /recovery/sessions/{repair,rollback}` 只做**能从字节证明的修复**（有损需显式 `allowLossy`）：三道写入门（unitId 只解析到会话根内 / 无 `session.lock` / 不在 30s 静止期）+ 预览-应用指纹一致 + SAFE MODE 与 mutation lock + 写前自校验 / 时间戳备份 / 原子换入 / 写后复验；**回滚只认台账 `repairId`**（`<dataDir>/session-repairs.json`）。一键修复必须逐条独立、**有损不批量**、结果如实计数。

## 文件集合分区永不参与导入期前缀映射

- **文件集合分区永不参与导入期前缀映射**（issue #45）：`ConfigAdapter.fileCollection` 分区里 `relativePath` 是**身份**不是配置（命中 `--projectKey--` 会让目标机下次启动失败），`analyzer.applyMappingsToSections` 整段跳过；会话走专用通道（`SessionsAdapter.finalizeApply` 把 `ctx.pathMappings` 应用到**首帧 cwd** 再归位到 `projectKeyOf(映射后 cwd)`，`rewriteLogDir` 只换第 1 帧）。**导出会话必须连带所属工作区**（`exporter.coupleSessionWorkspaces`）：匹配不上就带上全部工作区、读不到就告警、连带白名单与分区选定**共用同一份 includeItems**、四种结果各有报告文案、导入侧对「有会话没工作区」的包在分析阶段告警。宿主半**无热重载**（改导出/导入必须重启 DSH）；`sessionIds` 由 `WorkspacesAdapter.finalizeImport` 在全部分区收尾后逐个 `attachSession` 登记。**选择器联动**：`applySessionWorkspaceCoupling`（方向必须显式传 `focus: 'sessions' | 'workspaces' | 'both'`）；配对两套判据 = 注册表 `sessionIds`（经 `sessionIdKey` 归一化）+ cwd 目录键（`projectKeyOf(path)`），**绝不按会话路径做前缀匹配**。**跨机重定基**：导出写 `manifest.sourceHome`，导入时 `analyzer.rebaseMapping` 插到用户映射之前，只对绝对路径、段边界生效，计划里见 `ImportPlan.automaticMappings`。

## 会话可见性必须由「包内实际带走的会话」驱动

- **会话可见性必须由「包内实际带走的会话」驱动**（issue #45 ③）：导出侧 `declareBundledSessionsInWorkspaces`（`src/core/session-select.ts`）按 cwd 目录键声明进工作区记录；导入侧登记 = 记录声明的 ∪ 包内带数据的，失败按「这次有没有带它的数据」分类；每个 id 先试声明形态再试另一种命名形态（DSH 只认 header 的 `id`）。

## 子代理会话（`origin='subagent'`）不是工作区里的对话，导出必须连带父对话

- **子代理会话（`origin='subagent'`）不是工作区里的对话，导出必须连带父对话**：`SessionsAdapter.export()` 调 `coupleSessionParents` **只向上补父对话**；向下由界面联动（`src/ui/selection-model.ts` 的 `applySessionParentCoupling`，`ContentPicker.commit` 调用）—— **白名单即权威，引擎绝不向下展开**。子会话清单来自 `SessionStoreFacade.parentRelations()`（读 header `parentSession`+`origin`，不读日志字节）；**BFS 的「已排队」与「已展开」必须分成两个集合**；父对话 id 在磁盘 header 叫 `parentSession`、DSH 的 RPC 投影才叫 `parentSessionId`。复核见 known-pitfalls.md。

## 「历史对话」排序时间有两个来源

- **「历史对话」排序时间有两个来源**：`storages/session_projcache.json` 的 `lastPromptAt`（缺则 `identity.createdAt`）+ `SessionsAdapter.unitActivityTimes()` 现算的日志 mtime（`/export-preview` 注入 `applySessionMeta`）；缓存覆盖不全，**索引键必须用 `sessionIdKey()` 归一化后再查**（缓存键是裸 `<uuid>`）。

## journal step 的 `skipped` 只能表示「用户主动跳过」

- **journal step 的 `skipped` 只能表示「用户主动跳过」**：`warning` 与 `failed` 都必须记 `attention`，否则事后审计会把「安装失败」读成「用户跳过了」（issue #35）。

## 导出/导入侧的格式版本体检：不体检就会「导入全部成功、对话一个不显示」

- **量级先记住**：本机 401 个会话日志分布 `{v0:200, v3:201}`（桌面端内置 0.2.0-rc.2 = **v4**，磁盘 CLI 档案 0.1.5-rc.1 = **v3**）—— 多版本共存是常态，而本插件的导出/导入/同步是**逐字节搬运** `.jsonl.zstd`；DSH 对非本 build 版本直接拒绝（`refuseForeignFormatVersion` → `SessionFormatUnsupportedError`）、列表 `listArtifacts()` 对该错误 `continue` ⇒ 不体检的后果不是报错，是「对话消失」。**跨版本可读性与「按目标机版本写」的口径归 `sessions-repair-diagnostics.md`；本节只留体检落点。**
- **落点**：`src/utils/session-format.ts` 宿主探针（只解**首帧**、每会话一条、上限 200，常量从 `installAnchor` 同树的 `@deepseek-ai/dsh-session` 读，**绝不拿 semver 猜**）→ `HostContext.sessionFormatVersion` + `AnalyzerOptions.sessionFormatProbe` → `Analyzer.sessionFormatWarnings` 产出 `import.sessionsFormatUnsupported` / `import.sessionsFormatSampled`；档案页用 `profileVersionFacts` / `sessionFormatRisk`。**任一侧读不到版本一律不提示**（不猜、不给假结论）；core 仍禁止 import 会话存储格式（只消费数字）。登记 known-gaps **G-23**。

## `skippedLinks` 的 `too-deep` 不再必然等于「链接」

- **`skippedLinks` 的 `too-deep` 不再必然等于「链接」**（cli-F2 + t37）：递归遍历的深度上限对**普通目录**同样生效并留痕；告警措辞按真实原因分派 —— `too-deep` → 「层级超过上限未进备份」，`loop`/`outside-home`/`broken`/`unreadable` 才写「链接未进备份」。看到 `too-deep` 先按「目录太深」排查，不要再当成链接问题（反之亦然：链接措辞只对应后四种）。

## 文件类分区「存在但读不到」必须显式失败，不得静默跳过

- **文件类分区「存在但读不到」必须显式失败，不得静默跳过**（ui-F2，t23）：只有真不存在（ENOENT）才算「按需创建、本来就没有」；EACCES / EBUSY / IO 错误一律上抛成**分区级可见失败**（`export.sectionFailed` + 一条 warning），与基类同口径。判定「不存在」的探测自身失败时按「存在」处理 —— 读不到 ≠ 没有。

## 只读预览与导出必须同口径

- **只读预览与导出必须同口径**（2026-09）：`/export-preview` 走 `ConfigAdapter.preview?()`（文件类分区由 `FileCollectionAdapter` 实现），它只把「读文件内容 + SHA-256」换成 `ctx.fs.statSize`，**单元分组 / 条目白名单 / 单分区字节闸门 / 告警生成逐字共用**同一个内核（`file-collection.ts` 的 `collect(ctx, options, mode)`）。为什么必须共用：预览是用户勾选的唯一依据，一旦与真实导出分叉，用户会按预览勾选却拿到别的包（`file-collection.test.ts` 断言两者逐项相等）。**`preview()` 产出的 `FilesSection` 是无内容形态**（`data` 长度 0 / `contentHash` 空串），只在内存里流转，**不得**交给 exporter/importer/快照；**收集面靠覆写 `export()` 收窄的分区必须改成覆写 `listRelPaths()`**（覆写 `export()` 不参与预览，否则预览落到基类目录递归；量化数据见 known-pitfalls.md）。

## 已验证归档跨请求缓存

- **已验证归档跨请求缓存**（`src/core/analyzer.ts` 的 `verifiedBundles`，2026-09）：宿主 `makeImporter()` **每请求新建** Importer/Analyzer，实例级 `bundleCache` 跨请求恒不命中，于是 analyze→plan→execute（每改一次决策还会再 plan）会把同一个 ZIP 读入 + 全量解压 + 逐条 SHA-256 校验 3~4 次。三条硬边界：① 缓存键 = **路径 + 文件大小 + mtimeMs**（stat 失败即不缓存）；② **只有只读入口**（`analyzeImport` / `createImportPlan`）读它，`executeImportPlan` 一律 `refresh` —— 每次都重新读盘 + 重新校验，关掉「校验后、写盘前被换掉」的 TOCTOU 窗口（`src/core/analyzer-cache.test.ts` 用「plan 后篡改归档 → execute 必须被完整性校验拦下」钉住）；③ 只缓存 ≤ 64 MiB 的归档，条目上限 2 + TTL 120 s。配套：逐条完整性校验改走 `ZipArchive.readEntryAsync`（`inflateRaw` 走 libuv 线程池），不再用 `inflateRawSync` 阻塞事件循环（实测见 known-pitfalls.md）。

## `readSessionMeta` 有 mtime 失效的进程内缓存

- **`readSessionMeta` 有 mtime 失效的进程内缓存**（量化数据见 known-pitfalls.md）：键 = homeDir + 两个 storage 文件的 mtime，**任一读不到 mtime 就不缓存**（宁可多读，不可拿陈旧索引猜会话归属）；测试用 `clearSessionMetaCache()` 隔离。

## 插件内置技能（source='bundled'）不能备份，导入侧也要拦

- **插件内置技能（source='bundled'）不能备份，导入侧也要拦**（issue #102，2026-10）：`ctx.skills.list()` 合并了**插件 registerProvider 注册的技能**与 `$DSH_HOME/skills` 磁盘技能，但技能端口**只暴露 `SKILL.md` 正文**，插件技能目录里的 `scripts/`、资源文件读不到 ⇒ 把 `source==='bundled'` 的条目按「磁盘技能」写进备份，副本必然残缺（真机：磁盘 20 个技能导出成 21 个 / 228 文件，多出的那个是 `@deepseek-ai/dsh-sandbox-windows-acl` 的 `diagnose-windows-sandbox-acl`，没有 `scripts/`）。三条边界：① 判据只有一个导出函数 `isMigratableSkillSource(source?: string)`（`src/adapters/skills.ts`）—— **只有 `'bundled'` 不可迁移，`undefined` 必须放行**（旧宿主不报 `source`，一律拦会让旧宿主一个技能都备份不到）；② 导出侧在 `listRelPaths()` 的服务合并循环里跳过（`onDisk.has(rel)` 只说明「同路径有磁盘文件」，不说明条目可迁移）；③ 导入侧 `SkillsAdapter.analyzeImport` 覆写：一次性 `ctx.target.skills.list()` 建 Set（**不要逐文件查**: 计划项数 × list 是 O(n²)），命中的计划项改成 `Skip` + `adapter.skillBundledSkipped` 说明，**旧备份里的残缺影子因此不再写进 `$DSH_HOME/skills`**（此前影子与插件自带版本同 rank 抢生效，取决于 provider 注册顺序）。**不要在宿主 façade（`toSkillSummaryView`）过滤 `bundled`** —— 端口语义是「有哪些技能」，过滤会污染未来消费者。

## 会话附件的引用面 = 会话日志里的 `"attachmentId":"sha256:<hex>"`

- **附件分区的收集面由引用决定，不由目录决定**（P1，2026-11-21 真机量化）：`~/.dsh/attachments` 全库 **233 MB = 1374 个对象（228.4 MB）+ request-images 1.5 MB + tmp 0**，而本机 336 个会话日志只引用 **595 个 id**，物理存在且被引用 **590 个 / 159.9 MB**，**68.4 MB（约 30%）是从未被任何对话引用的孤儿**。所以「整目录搬」= 每次备份多背 30% 垃圾，还把这些孤儿带到目标机。判据只有一条正则：`"attachmentId"\s*:\s*"sha256:[a-f0-9]{64}"`（`src/utils/attachment-refs.ts`）；**不能**用裸 `/sha256:[a-f0-9]{64}/` —— 会话里粘贴的源码会命中 `x-oss-content-sha256` 这类文本，实测会误收。图片与文件附件同一 id 形状（`@deepseek-ai/dsh-attachment-local` 的 `FILE_ID_PATTERN`），物理布局三种（`v1/objects/<2>/<sha>`、`v1/file-objects/<2>/<sha>`、`v1/files/<2>/<sha>/<name>`）用「路径里首个 64 位 hex 段」反推 id 即可，不硬编码深度。**降级方向只有一个：宁可多带，不可静默丢图** —— zstd 不可用 / 日志读失败 / 帧头坏（有魔数解不开）一律退回整库并告警，绝不当作「零引用」；只有 `includeItems.sessions=[]`（用户明确一条会话都不要）才产出空集。适配器必须挂在 `sessions` **之后**（`src/adapters/index.ts`），顺序反了会静默当成未收窄全集。

## 导入前逐条比对：六态，且 cwd 必须先归一

- **同名会话必须先比对再覆盖**（P3，2026-11-21）：本插件是**备份恢复**口径（以包为准覆盖），所以「导入会把本机新消息冲掉」这件事必须在点执行之前就报数。六态：`new`（本机无同名会话）/ `identical`（含只差 bookkeeping 行）/ `packAhead` / `localAhead`（本机是包的超集 → **导入会覆盖掉本机多出的 N 条**）/ `diverged` / `unreadable`（本机那份读不出，不猜）。**事件行比对前必须做两件归一**：① JSON 键排序（同一条消息的键序在不同 DSH 版本可能不同）；② **键名为 `cwd` 的值一律归一成 `<cwd>`** —— 包内首帧 cwd 是导出机路径、导入会按映射改写（`SessionsAdapter.finalizeApply` 只改首帧），不归一的话**任何跨机恢复都会误判 diverged**。bookkeeping 行（`session-log-*` 前缀与 `session/end-seed`）不参与判等，前缀一致但尾部全是它 → `identical`。**解不出就不出结论**：包内日志解不开 → 计入 `skipped`（报告必须写「另有 N 条未比对」），本机目录在但没有可配对日志 → `unreadable`，只有「目录形态都探不到」才是 `new`。附件缺口在同一趟解码里收集（`attachmentsReferenced` / `attachmentsMissing`），再由 analyzer 与包内 `attachments` 分区对账 —— **缺口数不能因比对预算被截断而少报**。

## 归档集与工作区顺序托管给宿主，缺能力只告警

- **归档状态与显示顺序都随备份恢复，但两者都不是「记录上的字段」**（P2，2026-11-21，宿主 0.1.0-rc.8 实查）：归档集是**注册表级** `workspaceRegistry.archivedSessionIds`（`node_modules/@deepseek-ai/dsh-workspace/lib/types/index.d.ts:116`）+ `archiveSession()`；显示顺序是 `workspaceIds` 的权威序，客户端只能用 `insertBefore(id, beforeId)` 逐对还原（`registry.list()` 的顺序即导出顺序）。**该版本（0.1.0-rc.8）宿主没有 pin/unpin**（全树 grep `pinnedSessionIds|pinSession` 零命中），当时的结论是置顶不做、也不写进包里冒充支持；0.2.2-rc.5 补上了 `pinnedSessionIds` / `pinSession` / `unpinSession`，本轮已按同一托管口径支持（见下节「置顶」）。三条硬口径：① 归档集导出时**按被选中工作区声明的 sessionIds 收窄**（全局归档集若带上未勾选工作区的会话，导入会去动本机不该被碰的会话）；② 包里**缺** `archivedSessionIds` = 老包，导入侧**绝不做任何归档动作**，绝不「对齐成空集」反归档；③ 宿主没暴露能力时只产一条 warning（`host.workspaceArchiveUnavailable`），不阻断导入、不谎报成功。

## 置顶随备份恢复：倒序置顶、归档优先（2026-11-21，宿主 0.2.2-rc.5 实查）

- **宿主侧事实**（`D:\Apps\DSH\resources\app\dsh\node_modules\@deepseek-ai\dsh-workspace`，版本 `0.2.2-rc.5`）：`get pinnedSessionIds()` 在 `src/index.ts:439`（`spec.ts:52-63` 声明为 **registry-global pin set in pin order**，默认 `[]`）；`pinSession(sessionId)` 在 `src/index.ts:450` —— 已置顶**幂等返回**（`:454`）、**已归档直接抛** `WorkspaceArchivedSessionPinError`（类定义 `:75`，消息 `cannot pin session '<id>': the session is archived`）、未知会话抛 `WorkspaceUnknownSessionError`、落库写法是 `pinnedSessionIds: [sessionId, ...state.pinnedSessionIds]`（`:464` **前插**）；`unpinSession()` 在 `:477`。`archiveSession()` 在**同一次 durable write** 里 `pinnedSessionIds.filter(id => id !== sessionId)`（`:399`）⇒ **归档即掉置顶**，置顶与归档互斥且归档优先。
- **门面不升级依赖也能用**：`devDependency` 仍是 `@deepseek-ai/dsh-workspace ^0.1.0-rc.6`，但 `src/core/host-workspace-facade.ts` 的 `registry()` 是自声明的结构化类型 ⇒ 只要能取到 `pinnedSessionIds` / `pinSession` 就能调用；取不到（老宿主）时 `listPinnedSessionIds()` 返回 **`undefined`（读不到）**，与 `[]`（确实为空）严格区分。
- **三条硬口径**：① 导出与归档集同款收窄（只保留被选中工作区 `sessionIds` 里声明过的 id），**顺序原样搬运**；② 包里缺 `pinnedSessionIds` = 老包 ⇒ 导入侧**一条 pin 都不做**（绝不「对齐成空集」去反置顶）；③ 导入必须**倒序**逐条 `pinSession`（宿主前插，正序调用会把顺序整个翻过来），并且**先算归档集、跳过已归档的 id**，最后才执行归档（`finalizeImport` 顺序：工作区顺序 → 置顶 → 归档）。宿主缺能力只产一条 `host.workspacePinUnavailable` warning，不阻断导入、不谎报成功。
- **已知边界（不要写成「顺序恒等于包内顺序」）**：`pinSession()` 对**已置顶**的 id 是幂等直返（`src/index.ts:454`，不重排），所以目标机**原本就有**置顶时，那些会话会留在最前面，拼出来的顺序可能与包内不同；只有「目标机原本没有置顶」（全新恢复机的正常情形）才与包内逐项一致。
- 钉住它的测试：`src/adapters/workspaces.test.ts` 的 P2-11..P2-18（收窄/缺席≠空集/读失败/倒序/归档优先/无能力/部分失败/老包零动作）。

## P1–P4 复审后的六条硬口径（2026-11-21）

- **顺序恢复必须按 path 对齐真实记录，对齐不上就告警**：宿主 `workspaceRegistry.create(path, title)` **不接受 id**，新机记录必然是新 id ⇒ 包内 id 一条都对不上（旧实现直接拿包内 id 调 `insertBefore`，失败被吞，顺序在真机上静默没恢复）。现在先 `listRecords()`，用「已过映射的 path」优先、title 兜底把包内记录映射到真实 id，全部对不上时产 `adapter.workspaceReorderSkipped` 并**一次都不调**宿主。
- **未配对的会话日志必须参与判定**：本机多出一份代际日志（`session.jsonl.zstd` + `session.v3.jsonl.zstd`）而包内只有一份时，只比同名那份会把「本机整份日志都是新增」误判成 `identical`；现在份数不等一律 `unreadable`（`src/adapters/sessions.ts`）。
- **空 diffs ≠ 本机没有该会话**：`aggregateSessionRows([])` 返回 `unreadable`（没有可比数据就出不了结论）；`new` 只由「目录形态都探不到」这一条路径直接产出。
- **引用面缓存必须可证伪**：键 = 每个日志的 `路径:mtime`，**任一条拿不到 mtime 就整批不缓存**，TTL 60 s（导出预览与真实导出各扫一遍 225 MB 日志的代价）；测试用 `resetAttachmentsScanCache()` 隔离，生产失效不依赖它。
- **Error 项不降级：severity 只许改显示级别，不得撤销阻断**：`markSessionVerdicts`（`src/core/session-verdict-plan.ts`）的降级条件必须同时满足「`row.verdict` 是 `localAhead` 或 `diverged`」与「计划项 `kind !== 'Error'`」才置 `severity: 'warning'`。`kind==='Error'` 的项**一个字都不写** —— SEC-05 的红标正是「为什么不导」，被降成 warning 会让用户以为只是提醒，而 `sessionVerdict` 仍照写（展示事实与决定去留是两回事）。旧实现无条件覆盖 `severity`，连 `severity: 'error'` 的错误项也会被降级；`src/core/session-verdict-plan.test.ts` 的 P3-P1（`kind:'Error'` + `severity:'error'` + `localAhead` ⇒ 仍是 `'error'`）钉住它。

## 导出树里的跨分区子行，以及引用面为什么要落盘（G5，2026-11-21）

- **跨分区子行只做展示，勾选仍走同一份 `excluded`**：附件单元带 `parentUnitIds: string[]`（完整单元 id，如 `sessions:<projectKey>/<sessionId>`），选择器按它把附件行渲染到会话行下面；`childUnitsOf()` / `nestedChildUnitIds()` 只读这份字段，**不引入第二套勾选状态** —— 勾会话时 `applySessionAttachmentCoupling()` 用同一个 `toggleUnit()` 把子附件同步成同一状态，导出侧照旧只收到 `includeItems`，所以「导出结果不变」是可验证的（不是靠文案保证）。两条边界：① 同一附件被多条会话引用时**在每处都出现**（`shared=each`），任一处取消即整条不带走；② 批量动作（`change` 缺省）**不联动** —— 一次「全选会话」静默带上几百 MB 附件是用户没同意的事。附件分区自己那一排会滤掉已嵌套的单元（同一对象列两次会被读成两份），并留一行「N 个附件已挂在各自会话行下面」。
- **归属关系只有宿主能算，所以 `listUnits()` 不许去算它**：`FileCollectionAdapter.listUnits()` 是零 I/O 纯函数，读日志算归属会让它在每次切换分区时扫 230 MB。因此新增可选钩子 `enrichUnits(ctx, units)`，**唯一调用点**是 `/export-preview`；返回 `null`（日志读不出 / 超过 2000 份 / 引用面不可用）时界面退回扁平渲染 —— 算不出归属不等于「这些会话没有附件」。
- **引用面必须落盘，否则每次导出都重付 7 秒**：本机实测 339 份日志 / 230 MB / 108517 个 zstd 帧，**逐帧解压 6.96 s**（切帧 0.01 s、抽正则 0.27 s —— 成本全在逐帧调用开销），并发 8/16/32 实测无改善（纯 CPU）。落盘缓存 `dsh-config-manager/cache/attachment-refs.v1.json`，键 = 日志相对路径，采信条件是 **`mtime` 与 `size` 同时相等**；任一读不到就整条不用缓存（重扫），`merged.size === 0` 时**不写空文件**（空缓存对下次无用，却会让「有没有缓存」变成误导性观测）。读写失败一律静默降级 —— 缓存只影响速度，不许影响「带哪些附件」。
- **告警要在算完数字之后再推**：`export.attachmentsAllSessions` 曾把带占位符的文案直接推到 `warnings` 里（`{total}`、`{count}` 原样出现在界面上）。凡带参数的文案，push 点必须在所有参数确定之后；`attachments.test.ts` 的 P1-7 用完整句子钉住它。

## 附件分区为什么从选择器里删掉，以及子代理缩进（G6，2026-11-21）

- **「会话附件」分区整行不渲染，但分区本身还在**：596 条哈希行对用户零信息量，且和挂在会话行下的同一批附件重复。现在 `ContentPicker` 用 `shownNodes = nodes.filter(n => n.section !== 'attachments')` 只控制**渲染**，`nodes` 仍完整传入（子行渲染、导出请求、合计都要它）。删分区（而不是隐藏行）会破坏三处：`buildExportRequest` 推不出白名单、`childUnitsOf` 拿不到父链、`pickerSummary` 少算体积。
- **导出请求按「哪些对话被勾选」推导附件白名单**：`buildExportRequest` 先跳过 attachments 分区（否则「勾了会话又整段取消」会留下无对话引用的附件），再在末尾按 `parentUnitIds` 与「未排除的 sessions 单元」求交，得到 `includeItems.attachments` 白名单。**一律写死白名单**，不写成「整分区 + 排除项」：将来清单里多出孤儿对象时，整分区口径会把它们一起带走，白名单口径不会。`A6-1..A6-4`（`src/ui/selection-model.test.ts`）钉住这四条：勾满会话 ⇒ only 含 attachments 且白名单两项、只勾附件分区 ⇒ `{ only: [] }`、取消单张 ⇒ 白名单少一项、取消一条会话 ⇒ 只被它引用的附件退出而共用附件留下。
- **合计必须用同一份白名单算**：`ExportView` 的「本次将导出」用 `effectiveNodes`（attachments 单元按白名单过滤）与 `effectiveValue`（临时把 attachments 视作已选）喂给 `pickerSummary`。否则界面会拿整库 596 个 / 162 MB 去描述一个只带 12 张图的导出 —— 与 §「未读到的分区绝不显示 0」同一条诚实原则的两端。
- **子代理缩进只展一层，父行缺失就留顶层**：`sessionChildUnits(nodes)` 用 `sessionIdOfUnit + sessionIdKey` 把子会话按 `parentSessionId` 挂到父行；父行不在清单（被搜索过滤 / 不属于本分区）或父即自身时**跳过索引**，子会话留在顶层 —— 收纳可视化的前提是不许让任何一行凭空消失。渲染深度上限 3（会话 → 子代理会话 → 附件），`depth > 0` 时不再向下找会话子行，父链成环也不会栈溢出（`A5-1` / `A5-2` 钉住索引与嵌套集合）。

## 会话日志导出重打包：收益、边界与「为什么 L9 有时比 L3 大」（2026-11-24）

- **机制**：DSH 的 `session.*.jsonl.zstd` 是多帧 zstd 容器，首帧 = header 行（`assertZstdHeaderFrame` 只认它逐字节相同），其后每帧是以 `0x0A` 结尾的记录批次。导出侧只做一件事：**首帧逐字节搬运**，其余帧按**明文 4 MiB** 切块、以 zstd `level=9 + checksum` 重新编码（`src/utils/zstd-repack.ts`，异步 `promisify(zlib.zstdCompress)`；**不复用** `src/utils/zstd-frame.ts` 的同步 `encodeZstdFrame`，它没有 level 参数，同步版只出现在测试/脚本里）。切块只落在 `0x0A` 之后，全程 `Uint8Array` 字节操作，不经 UTF-8 字符串。
- **实测收益（真样本）**：`session-c87e336f…/session.v4.jsonl.zstd` —— 9,561,800 B / 5069 帧 / 明文 27,966,262 B ⇒ 4,825,248 B（0.505×），帧数 5069 → 8，首帧 182 B、首块 776,401 B（窗口上限 983,040 B）。收益全来自**跨帧合并**：DSH 每帧只有 ~1.9 KB，单帧重复字典在帧边界处被切断；按 4 MiB 合并后字典才复用得上。
- **L9 不总是更小（反直觉，实测）**：同一份 2,806,184 B 高熵缓冲，L3 async 902,477 B、L9 async 936,232 B、L15 936,094 B（`encodeZstdFrame` 同步 L3 为 902,481 B，与 async L3 相差 4 B —— 所以**不能**拿同步编码当字节基准）。原因是大帧高熵内容已经吃满匹配搜索，L9 的更长搜索只是把序列化/熵编码表撑大。判据因此不是「L9 一定更小」，而是**合并收益 > 级别代价**：400 帧实测，token=8 / 每帧 45 行 **+12.4%**、token=8 / 200 行 −5.5%、token=16 / 45 行 +3.8%、token=16 / 200 行 −13.6%、token=24 / 45 行 +0.9%、token=24 / 200 行 −14.8% ⇒ 只有「小帧 + 低熵」才有净收益；这正是会话日志的真实形态（真样本每帧 1.9 KB）。`no-gain` 降级（重打包后 ≥ 原始字节，含恰好相等）就是这条的兜底，且它**先于** round-trip 判定，避免白解一遍。
- **标题窗口（D9）是硬约束，不是优化**：DSH 只读会话文件前缀 1 MiB 找 `session/title`。判据用**编码后字节**：`headerFrameBytes + firstBlockEncodedBytes ≤ 1 MiB − 64 KiB = 983,040`。装不下时按「首块末尾帧 FIFO 原序回推、重编时只取前 `ceil(n/2)` 帧」减半，最多 4 次；首块只剩 1 帧仍超、或首帧自身 ≥ 983,040 ⇒ 整文件降级 `title-window`。真样本未触发减半（776,401 ≤ 983,040）。
- **减半会牺牲覆盖量，所以还有第二道闸（D9⑤d）**：丢帧重编后，首块的**明文覆盖量**可能小于源文件 1 MiB 前缀里能解出的明文量 —— 窗口里于是少掉原本能读到的标题/事件。判据：`headerPlain + 首块各帧明文 ≥ 源 1 MiB 前缀内完整帧的明文和`，不满足即整文件降级。实测两例：① 厂制「header 68 B + 一帧含标题的 3 MiB 高压缩帧 + 两帧各 2 MiB 随机」⇒ 首次首块 4 MiB 编码超窗口（1,481,607 B）、减半到只剩那一帧（949,726 B）后覆盖量 3,145,796 ≥ 源前缀 3,145,790，**通过**且标题读得回；② 64 帧 × 64 KiB 随机小帧 ⇒ 减半到 512 KiB 覆盖量 1,048,576 < 源前缀 2,359,296，**按 ⑤d 降级**。
- **降级矩阵 13 条，全部原样搬运 + 一条告警，导出不中断**：`not-zstd`、`no-zstd`、`no-frames`、`torn-tail`、`header-not-single-line`、`header-only`、`decode-failed`、`too-large`（单文件 ≥64 MiB）、`title-window`、`plaintext-too-large`（**单文件**累计明文 >256 MiB，跨文件不共享计数器）、`frame-not-on-record-boundary`（数据帧明文不以 `0x0A` 结尾）、`no-gain`、`roundtrip-mismatch`。成功路径在返回前做**字节级 round-trip 校验**（输出解帧拼接的 sha256 == 输入完整帧拼接的 sha256，O(1) 内存），不等即整文件降级。
- **导入侧因此必须改判（D6）**：字节变了 ⇒ `contentHash` 变了 ⇒ `analyzeImport` 的幂等判定（比包内字节的哈希）会把它判成 Conflict。判据不是「两侧总条数相等」（rt13-1 反例：日志 A 本机多 2、日志 B 包多 2，正负抵消骗过计数守卫），而是 `verdict === 'identical'` 且 `(packAheadBy ?? 0) === 0 && (localAheadBy ?? 0) === 0` —— `aggregateSessionRows` 只在 `> 0` 时写 aheadBy 字段，所以「字段缺失或为 0」天然等价「每份日志都没有单边领先」，且刻意容忍 bookkeeping 行差异。改判只发生在 `sessions` 分区的 `Conflict` 项，并清 `target`（`applyItem` 只判 `item.target?.ref`，不清就会被写入）。
- **复现**：`node --test src/utils/zstd-repack.test.ts`（25 条，13 个 reason + 5 种输入形态 + 首帧逐字节 + 字节 round-trip）、`node --test src/adapters/sessions.test.ts`（开关缺省/开启、真样本、减半、覆盖量闸、预算外、复核门、预览上界）、`node scripts/poc/poc-repack.mjs`（真样本端到端，打印 before/after/ratio/首帧相等）、`node scripts/poc/poc-corpus.mjs`（全库语料聚合与失败分类）。
- **导出侧解压 ≈2×，这是 round-trip 校验的代价（实测；数字只取仓库脚本的输出）**：成功路径要解两遍明文 —— ① 为了给出「解帧拼接逐字节相等」这条唯一正确性判据，产出包被整份解一遍（`hashDecoded`，O(1) 内存累加 sha256）；② 为了 D9⑤d 的覆盖量基准，源文件前 1 MiB 里的完整帧还要再解一次（`plaintextPrefixBytes`，只覆盖前缀）；首帧另有一次单帧解码（校验 header 是单行）。也就是**每个字节的明文大约被解 2 次**。采样条件：同机（Windows / Node v24.13.0）、DSH 运行中、语料根 `~/.dsh/sessions`（415 份日志）、2026-11-24。
  - 按份分类（**生产模块**口径，`node scripts/poc/poc-repack-counts.mjs`）：`[poc-repack-counts] files=415 bytes=307261110 plain=1037472844 repacked=405 noGain=2 degraded=8 reasons={header-only:1,no-gain:1,title-window:8} totalMs=35231 perFileMs=85`。
  - 聚合体积比（`poc-corpus.mjs` 自带最小实现的口径，证明「值不值得做」）：`[poc-corpus] PASS (corpusRatio=0.5245 <= 0.6, gained=413/415 >= 395)`，同一次输出里 `frameTotal=142136`、`totalMs=29666`。两套口径不可互换：生产模块多两道标题窗口闸门，所以按份分类里会有 `title-window` 降级。
  - 单份耗时只给**区间**，不给单点：空载时 `perFileMs=85`（上面那条输出）；有并发负载时同一份日志会明显变慢 —— 审计者同机复测真样本得 2.5–4.6 s/份。差异全在机器负载，别把任一数字当基准。
  - 代价换来的是「不可能把错包交出去」：任何编码误差、帧序错乱、checksum 差异都会在导出时变成整文件原样搬运，而不是坏包。**已知可优化点（本版未做，留档）**：首块已解出的明文可复用给前缀扫描，省掉一次前缀解码；但只削减 1 MiB 量级（<1% 总耗时），且要动 ⑤d 判据实现，收益不抵风险。
  - **解压按预算上限截断（ADV-3）**：数据帧解码**之前**先读帧头 `Frame_Content_Size` 判上界，再以 `maxOutputLength = REPACK_MAX_PLAINTEXT_BYTES − 已解明文` 交给解码器；`ERR_BUFFER_TOO_LARGE` 如实落成既有的 `plaintext-too-large`（不新增 reason）。实测「单帧谎报 4 GiB、输入 105,150 B」：5 ms 返回、`plaintextBytes=0`、`data === input`；修前同形态会把 3.75 GiB 解进内存（约 100 s，即 `REPACK_MAX_INPUT_BYTES` 只挡输入体积、挡不住解压比）。若帧头不带 FCS（流式帧），上限只由解码器的 `maxOutputLength` 兜住，语义相同。

## 导入比对：只有 ENOENT 才许判「本地没有」（ADV-1，2026-11-25）

- **症状不是「读失败」，是「读失败被当成不存在，然后整份覆盖」**：`FileCollectionAdapter.analyzeImport` 原实现 `try { current = await ctx.target.fs.readFile(...) } catch { current = null; }` 把 EACCES / EPERM / EBUSY / EIO 一并吞成 `null`，于是该项判 `kind:'Create'`；而 `planItemWritesTarget` 对 `Create` 恒为 `true`（`src/core/backup.ts:58-64`），执行期文件一旦可读就整份写回 —— 用户看到的是「导入成功」，丢的是本机独有的内容（会话侧等价于 `lostLocalOnlyEvents:true` + `userSawConflict:false`）。
- **影响面是 8 个文件类分区**（全部继承 `FileCollectionAdapter`）：`agent-instructions`、`agent-presets`、`attachments`、`customData`、`plugin-data`、`self`、`sessions`、`skills`。也就是说这不是会话专有问题，而是文件类分区的公共口径。
- **修法只有一条判据**：`isENOENT(error)` 才允许 `current = null` 走「按需创建」；其余错误产 `kind:'Error'` + `severity:'error'` + **不带 `target`**，描述走 `adapter.fileUnreadable`（`{type}` = `displayName`、`{path}` = 相对路径、`{code}` = errno 码，取不到回落 `'EIO'`）。因为 `planItemWritesTarget` 对 `Error` 恒 `false`，零写入是闸门算出来的，不必改闸门本身；执行期该项报 `status:'failed'`，失败可见。
- **errno 提取只有一处**：`src/utils/guards.ts` 的 `errnoCodeOf(error)`（只认同 `string` 型 `code`）。`guards.ts` 零 import 且与浏览器半共用，不得为它引入 node 依赖；`asar-read.ts` / `remove-tree.ts` / `path-browse.ts` 里三个既有私有 `errorCode` 保持不动。
- **实测**：`src/adapters/file-collection.test.ts` 21 条（原 16）覆盖 EACCES 判 Error / 无 target / 文案含码与相对路径 / `planItemWritesTarget===false`、EPERM·EBUSY·EIO 各一条、ENOENT 仍 `Create` 且带 target、读到但内容不同仍 `Conflict`、无 errno 时文案回落 `EIO`；`src/adapters/sessions.test.ts` 的端到端用例走 sessions 分区：盘上日志 `readFile` 抛 EACCES ⇒ 计划项 `Error`、`target===undefined`；`executeImportPlan({confirm:true})` 后该项 `failed`，盘上字节逐字节未变。
- **顺带修的测试夹具不一致**：`src/adapters/test-helpers.ts` 的 `MemFs.readFile` 原本抛裸 `Error('ENOENT: …')`（没有 `code`），与真实门面不同；补上 `code:'ENOENT'` 后 `node --test src/adapters/*.test.ts` 358 条仍全绿。若不补，任何「只有 ENOENT 才算没有」的判据在内存门面上都会走错分支。

## 明文中转包的超时清理：先等后台导出落地再删（ADV-2，2026-11-25）

- **时序**：导出端点先写 `plainZipPath`（明文包，供 `readFile` 回传），超时由 `withTimeout` 只做 `Promise.race`（**不取消**底层 promise）。原实现超时即进 `finally` 删文件，而后台 `writeZip` 的内部 `tmp → rename` 还没发生 ⇒ 删掉的路径随后被 rename 重新落回：实测超时返回 3 s 后，同一路径重新出现 304,508 B 的**含明文**包。用户侧看到的是「导出失败」，磁盘上留的是明文；连续超时还会一路累积到 tmp 保留期。
- **修法**：export promise 提成变量（`exportDone`），`withTimeout` 仍等同一个 promise；`finally` 改走 `settleThenRemove(exportDone, plainZipPath)` —— 先 `Promise.race([pending.catch(() => undefined), grace(2000)])`，再 `fs.rm(force:true)`。两个「为什么」：**为什么要等**（后台 rename 会把路径写回来，删早等于没删）；**为什么要兜底**（后台若永不落地，不能把「超时」变成「永久等待」，所以最多等 2 s）。
- **实测**（`tests/route/plaintext-zip-timeout-cleanup.test.ts`，4 条）：①超时 5 ms、后台 50 ms 才写 ⇒ 超时后不存在、settle 后仍不存在，并**对照旧实现（立刻 rm）确实复活文件**；②后台永不 resolve + `graceMs=150` ⇒ 约 150 ms 返回且文件被删；③默认宽限实测落在 1900–4000 ms（≈2 s）；④后台 rejection 也删净且不向调用方抛出（超时错误照旧返回）。
- **接线由源码级守卫钉住**（`tests/host/export-plaintext-cleanup-wiring.test.ts`，2 条）：`src/index.ts` 的导出块必须同时含 `const exportPromise = exporter.export({`、`exportDone = exportPromise`、`withTimeout(exportPromise, ROUTE_TIMEOUT_MS, msg('host.exportTimeout'))`、`await settleThenRemove(exportDone, plainZipPath)`，且**不得**再出现 `fs.rm(plainZipPath`。宿主端点没有运行时 harness（本仓库路由级测试一律源码级断言），所以「接线没被改回去」只能这样钉。
- **代价与边界**：超时路径最多多等 2 s 才返回给客户端（此前立即返回）；换来的是「超时后磁盘上一定没有明文包」。正常路径不受影响：`outPath` 仍落用户指定位置，明文中转包在一次请求内删除，`src/index.ts` 行数保持 3796（棘轮）。

## 整包上限 256 MiB → 2 GiB：七道闸、内存预检与跨版本边界（2026-11-25）

- **为什么不是「改一个常量」**：备份包从写出到读回要依次穿过七个互相独立的闸门。只抬其中一半，用户看到的就是「导出成功、导入必拒」的单向包。七处与终值（全部真值，`src/utils/zip.ts` 单一来源）：

  | # | 位置 | 原值 | 新值 | 作用 |
  |---|---|---|---|---|
  | 1 | `src/adapters/file-collection.ts` 的 `MAX_FILE_SECTION_BYTES`（= `BUNDLE_MAX_BYTES`） | 256 MiB | 2 GiB | 导出侧**分区累计**（`sessions` 不覆写 `sectionByteLimit()`） |
  | 2 | `src/routes/import.ts` 的 `MAX_UPLOAD_BYTES` | 256 MiB | 2 GiB | 上传体硬上限（`413` 在 `content-length` 阶段；流式写入是第二道） |
  | 3 | `DEFAULT_ZIP_SAFETY_LIMITS.maxTotalBytes` **读侧覆写** | 500 MiB | 2 GiB + 64 MiB（仅备份包） | 解压后累计（含 manifest/checksums 元数据） |
  | 4 | 同上 `maxCompressedBytes` | 200 MiB | 2 GiB + 64 MiB（仅备份包） | **最易漏**：2 GiB 包压后约 1 GiB；deflate 对不可压缩数据膨胀 +0.03% |
  | 5 | 同上 `maxSingleBytes` | 100 MiB | 2 GiB（仅备份包） | 单条目解压长度（`inflateRaw*` 的 `maxOutputLength`） |
  | 6 | `src/utils/zstd-repack.ts` 的 `REPACK_MAX_INPUT_BYTES` / `REPACK_MAX_PLAINTEXT_BYTES` | 64 / 256 MiB | 512 / 512 MiB | **单文件**闸门；越限仍原样搬运（不丢数据） |
  | 7 | `src/routes/route-support.ts` 的 `ROUTE_TIMEOUT_MS` + 客户端 `LONG_REQUEST_TIMEOUT_MS` | 5 min | 15 min（两侧同值） | 导出端点已有 `/progress` 轮询，只放宽兜底等待 |

- **不全局放宽，只给备份包开一条 2 GiB 通道**：`DEFAULT_ZIP_SAFETY_LIMITS` 保持 500 / 200 / 100 MiB 不动（市场包、恢复包、外部来源、CLI 审计仍守原限）；新增 `BUNDLE_ZIP_LIMITS`（`maxSingleBytes` = 2 GiB；`maxTotalBytes` = `maxCompressedBytes` = 2 GiB + 64 MiB，理由见 §「余量」），只从五个注入点进入：`makeImporter(BUNDLE_ZIP_LIMITS)`（`analyzeImport` / `createImportPlan` / `executeImportPlan`）、`Exporter` 的 `planZipWrite(entries, BUNDLE_ZIP_LIMITS, …)`、`tryDecryptCredentials` 的 `parseZip(raw, BUNDLE_ZIP_LIMITS)`、CLI 解锁加密备份的 `parseZip(plain, BUNDLE_ZIP_LIMITS)`。`maxEntries`（10000）与 `maxRatio`（200）**不动**——防爆闸不放宽。
- **为什么四条注入点缺一不可**：①Analyzer 不传 ⇒ 读回时按 DEFAULT 拒；②Exporter 的 customData 预算复核不传 ⇒ 2 GiB 包的 customData 单元被 `uncompressed-total-too-large` 整块剔掉（`writeZip` 本身没有总量闸，所以只有这一处会「悄悄少文件」）；③加密备份的凭据解密不传 ⇒ 加密包在导入第一步就 500；④CLI 不传 ⇒ 「GUI 导出、CLI 打不开」；⑤agent 工具面（`config_import_plan/apply`）不传 ⇒ GUI 能读的包 agent 读不回（实测 250 MiB 单条目包在 agent 面报 `Cannot create a Buffer larger than 104857600`）。接线由 `tests/bundle-limits-wiring.test.ts`（8 条源码级断言，含市场包 / consult / 恢复校验 / 同步引擎四条反证）钉住。
- **内存预检的位置与判据**（`src/core/bundle-memory.ts`）：峰值 = **B + min(ΣU, maxTotalBytes) + 3.5 × maxSingle**（B = ZIP 文件字节；ΣU = 包内各条目声明的解压字节之和；maxSingle = 最大单条目的声明解压字节；两者都直接从中央目录读、不解压），阈值 = `os.freemem()` 的 60%。
  - **3.5 是按三组真机实测拟合的保守上界，不是理论值**：单条目 2 GiB 的峰值 RSS 是 `B + ΣU` 的 **2.57×**（10 548.3 MiB / 4 096.6 MiB），8×256 MiB 与 2047 MiB 两例是 **1.22×**。原因：单条目解码时压缩输入与解压输出同时驻留。回归表在 `src/core/bundle-memory.test.ts`，三例都必须 `estimate ≥ 实测`，系数不许调小；`maxSingle = 0` 时公式退化为 `B + min(ΣU, cap)`（不凭空变大）。
  - 旧口径 `2 × B` 在「小包大解压」上低估 86.9×（实测 13 MiB 包声明解压 2 254 857 830 B），已废弃；只算 `B + ΣU` 在单条目 2 GiB 上仍低估 2.57×，故补第三项。
  - **导入**判两次：`archiveStamp()` 后、读盘前（只知 B，ΣU 与 maxSingle 取 0），以及 `parseZip` 之后（ΣU 与 maxSingle 已知）；读取时再用 `ResidentBudget` 逐条累加实际解压字节，越限立即停并报「已读 N MiB / 上限」。**导出**按已驻留分区字节增量判（第三项取已收集数据的最大单文件），超限在写盘前硬失败。`memoryBudget` 可注入 `{freeBytes, ratio}`，测试用小阈值即可触发。
- **写侧整包总量闸**：导出在 `planZipWrite` 之后、`writeZip` 之前把各条目数据字节求和，超过 `BUNDLE_ZIP_LIMITS.maxTotalBytes` 直接报 `export.bundleTooLarge`（实际/上限/分卷建议），**不静默剔除**——否则会产出「自家导入必拒」的包（实测 13 MB 包解压 2 254 857 830 B 可写出、读不回）。
- **ZIP 中央目录在 >2 GiB 缓冲上的 Node 陷阱**：`Buffer#lastIndexOf` 对 >2 GiB 缓冲返回 int32 截断下标（实测 2 GiB 包返回 -2146827461），`< 0` 被误判成「缺少中央目录结束记录」。`parseZip` 改为只在末尾 `22 + 65535` 字节的尾窗里找 EOCD（规范允许的最大注释长度），既修正判定又避免全量扫描。
- **重读不重复计**：`ZipArchive.accept` 只对**首次出现**的条目名累加 `totalUncompressed` —— Analyzer 对同一批条目至少读两遍（完整性校验 + `extractSections`），按次数累加会让 2 GiB 额度实际只剩一半（实测 2047 MiB 包第二遍即超）。`maxRatio` 仍是条目级。
- **实测（本机 Windows，Node 24.13.0）**：
  - 端到端 300 MiB（`.tmp/accept-e2e-300mib.mjs`，生产 `Exporter` → `writeZip` → 生产 `Importer`）：导出 8.77 s、包 300.09 MiB、导入 6.73 s、`valid` 且解出的 `custom/skills/big/payload.bin` 与源逐字节相同（sha256 相等）。
  - 同一份包的**反证**：`parseZip(raw)` 抛「ZIP 压缩数据总量超过上限」（闸 4）；只放宽总量的读侧仍抛「解压失败: Cannot create a Buffer larger than 104857600 bytes」（闸 5）；不传 `limits` 的 `Importer`（市场包 / 恢复校验口径）同样抛「压缩数据总量超过上限」。即：这个包**只有**备份包限额读得回来。
  - 单文件闸门真实边界（`.tmp/accept-compat-and-gates.mjs`）：恰好 512 MiB → `too-large`（0 ms、`data === input` 同一缓冲、RSS +0 MiB）；512 MiB − 1 → `torn-tail`（843 ms 扫描），证明边界是「≥」而非近似。
  - 内存预检：本机 `freemem` 16332 MiB ⇒ 上限 9799 MiB，300 MiB 包返回 `null`（不误报）；1 TiB 返回峰值 2 TB / 上限 9.8 GiB 的判定。
  - **真 2 GiB 整包（F12，100% 端到端）**：`DCM_E2E_MODE=single|multi`，生产 `Exporter` → `writeZip` → 生产 `Importer`，随机 payload（不可压缩），逐条目 sha256 复算：

   | 用例 | 包字节 | 导出 | 导入 | 无损 | 峰值 RSS | 峰值磁盘 | DEFAULT 反证 |
   |---|---|---|---|---|---|---|---|
   | 单条目恰 2 GiB（`2147483648` B payload） | 2 148 139 858（2048.63 MiB） | 67.3 s | 70.0 s | ✅ 2 147 483 648 B 逐字节相同 | 10 548 MiB | 2 148 139 858 | parse/readEntry/analyzer 均「压缩数据总量超过上限」 |
   | 8×256 MiB = 2 GiB | 2 148 141 115（2048.63 MiB） | 83.5 s | 92.1 s | ✅ 8/8 条目 sha256 相同 | 4 984 MiB | 2 148 141 115 | 同上 |
   | 2047 MiB 退一步 | 2 147 092 218（2047.63 MiB） | 68.5 s | 23.5 s | ✅ 8/8 条目 sha256 相同 | 4 984 MiB | 2 147 092 218 | parse/analyzer 拒绝；只放宽总量的读侧仍撞单条目 100 MiB |

   预检在这三个用例上均**未**触发（`freemem` 12 173–16 446 MiB ⇒ 上限 7 304–9 868 MiB，峰值估算 4 096–4 097 MiB），与「不误报」一致；15 分钟（900 s）相对最慢 92 s 是 ≈9.8 倍余量。
  - 老包不变（同上脚本）：含**真实** `session.v4.jsonl.zstd`（518,383 B，来自本机 `~/.dsh/sessions`）的 5 条目包，DEFAULT 与 BUNDLE 读出的 `names()+sha256` 逐条相同，`analyzeImport` 结果（`JSON.stringify` 全等）与 `sectionsInZip=['settings','skills','sessions']` 一致；同一真实会话同源导出后再次 `createImportPlan` 判 `Skip`（「已一致」）、`estimatedSessions` 0、零写入。
- **跨版本（已知限制）**：>256 MiB 的新包在旧版（≤0.13.0）会被拒——先 413，即便绕过上传闸仍撞读侧限额；老包在新版本照旧可用（体积本就落在两套限额内）。已写进 `docs/contracts/bundle-format-v1.md` §1.3。
- **测试面**：`tests/bundle-limits-wiring.test.ts`（8）、`tests/route-timeout-parity.test.ts`（3）、`src/routes/import-upload-limit.test.ts`（2）、`src/core/bundle-memory.test.ts`（9）、`src/utils/zip.test.ts`（BUNDLE 常量/三道读闸/重读只计一次）、`src/utils/hashing.test.ts`（分块=一次性；`DCM_BIG_HASH=1` 门控 2 GiB+1）、`src/utils/fs-read-large.test.ts`（分块读等值/变大/变小/ENOENT）、`src/adapters/file-collection.test.ts`（2 GiB 三档边界）、`src/utils/zstd-repack.test.ts`（边界改为注入式，零大缓冲）、`tests/core/exporter.test.ts`（E-13 两分区合计超限 ⇒ 写盘前失败）。

### P2：整包不驻留 + 超大条目落盘旁路（2026-11-26）

- **动机（实测）**：单条目 2 GiB 的包，导入峰值 RSS 10 548.3 MiB = 整包 Buffer 2 GiB + 条目解压 2 GiB + 明文与行数组 ≈6.5 GiB（`decodeLogText` 一份 7 GiB 字符串 + `canonicalEventLines` 再产 7 GiB 数组）。P1（`dfdbd2a7`）先把会话比对改成流式（`src/core/session-stream.ts`：`iterateCanonicalLines` + `compareEventStreamsStreaming`），不再同时持有两份明文。
- **P2 做法**（`perf(import): 整包不驻留 + 超大条目落盘旁路`）：
  - `src/utils/zip.ts` 新增 `openZipFile(path)` —— 只读尾窗 EOCD + 中央目录，整包不进内存；`readEntryStream` / `readEntryToFile` / `readEntryDigest` 三个流式入口共用 `inflateEntry`（逐块 size/CRC/sha256，超 `maxSingleBytes` 立即抛）。内存后端与文件后端共用 `parseCentralDirectory` 与 `acceptMeta`，判据与文案同一套。
  - `src/core/analyzer.ts`：`identity.size > EXTERNAL_ENTRY_THRESHOLD`（64 MiB）走文件后端；`extractSections` 把**声明解压 > 64 MiB 且分区适配器声明 `supportsExternalEntries`** 的条目 `readEntryToFile` 到 `tmpdir()/dcm-import-<rand>/`，`files[].data` 置空、`contentHash` 用流式结果，路径进 `ImportContext.externalEntries`。临时目录在 `analyzeBundle` 的 `finally` 里整体删除（成功/失败都删）。
  - `file-collection.ts`：比对只看 `contentHash`（本机侧按尺寸短路，再算哈希），写盘用 `fs.copyFile`；宿主门面没有真实路径/复制失败时退回 `writeFile(await readFile(external))`。
  - **会话分区不接管旁路**（`SessionsAdapter.supportsExternalEntries = false`）：它的分析要读整份日志字节（首帧 header、逐行比对、cwd），改成流式是另一件事；声明 false ⇒ 该分区保持 P1 的内存路径，绝不会把空 `data` 当内容写出去。守卫仍在：若某分区进了旁路而适配器没声明支持，`analyzeBundle` 直接报 `import.externalEntryUnsupported`（宁失败不丢文件）。
- **峰值口径**：`estimateStreamedImportPeakBytes` = 小条目(< 阈值)总和 + `min(最大条目, 阈值) × 2` + 4×64 MiB 余量；导出侧 `estimateExportPeakBytes` = 已收集字节 + 最大单文件（deflate 输出同量级），**不再乘 3.5** —— F13 的 3.5 是「单条目解码时压缩输入+输出同时驻留」的导入口径，复用到导出会把合法的 2 GiB 单条目导出误拒（实测 11 264 MiB > 9 747 MiB 上限）。

### P3：会话日志也走落盘旁路（2026-11-26）

- **为什么还要一轮**：P2 只把「适配器声明支持旁路」的分区搬出内存，会话分区当时声明 `false`（它的分析要读整份日志字节：首帧 header、逐行比对、cwd）。所以 2 GiB 单条目**会话日志**包仍走 `archive.readEntry()` ⇒ 条目解压 2 GiB + P1 后仍在的整包读取，实测导入峰值 8 451.9 MiB（`dfdbd2a7`，P1 后、P2 前）。用户真正要压的是这条路径。
- **P3 做法**：
  - `src/core/session-stream.ts` 加文件版：`iterateCanonicalLinesFromFile` / `scanLogFromFile` / `countCanonicalLinesFromFile`（4 MiB 块读 → 增量扫 zstd 帧 → 逐帧解压 → 增量 utf8 + 切行），与字节版逐字等价；`src/core/session-compare.ts` 的 `compareEventStreamsStreamingAsync` 与同步版逐字段等价；`src/utils/session-log.ts` 的 `readLogHeaderFromFile` 只读首帧（64 KiB 窗口起、按需 ×4 到 4 MiB）。
  - `SessionsAdapter` 打开 `supportsExternalEntries = true`：首帧、`usedBytes`、`packStreams`、比对、cwd、写盘六处都改为「有旁路走文件流，没有就逐字回落内存路径」；写盘先 `mkdir -p` 再 `copyFile`，首帧 cwd 改写沿用既有 `rewriteSessionLogFile` 语义。
  - **P2 遗留缺陷**：`executeImportPlan` 里 `analyzeBundle` 的 `finally` 会删临时目录，而 apply 阶段还要用 `externalEntries` ⇒ 旁路指向已删文件。P3 把临时目录生命周期提到 execute 体内（`try/finally` 包住 apply），并把 `analyzed.externalEntries` 传进 `ImportContext`。
  - **旁路读不到内容 ⇒ 回落内存，绝不当空内容**：`customData` 声明 `false`（它的 `comparableContent` 需要内存字节，拿不到只能猜）；`attachments` 对 sessions 旁路日志改用 `refsOfLogFile` 逐帧扫描，解不开返回 null ⇒ 调用方按「归属不可知」降级。若某分区进了旁路而适配器没声明支持，`analyzeBundle` 直接报 `import.externalEntryUnsupported`。
  - **写盘兜底加硬闸**：宿主门面拿不到真实路径时，小文件才允许 `writeFile(await readFile(...))`；超过 64 MiB 直接报 `import.externalWriteUnsupported`（含路径与 MiB），不再整份读进内存。
- **实测（本机 Windows，Node 24.13.0，真 2 GiB 单条目会话日志夹具）**：
  - 夹具：首帧一行 header（`{"id":…,"cwd":…,"version":4}\n`）+ 256 个 8 MiB 随机明文帧（每 1 KiB 插换行，deflate 压不动），路径 `sessions/<key>/session-<uuid>/session.v4.jsonl.zstd`，ZIP 条目 2 130 758 839 B。
  - **identical（目标机已有同字节）**：`peakRssMiB 548.4`、`importMs 291 649`、计划项 `Skip`（「文件 … 已一致」）、`sessionCompare {rows: [], skipped: 1}`。
  - **create（目标机没有，真写盘）**：`peakRssMiB 584.4`、`importMs 349 223`、`writtenBytes 2 130 758 839`、首帧之后逐字节相同（`sameTail true`）、`executed.ok true`。
  - 同一夹具 96 MiB 冒烟：identical 461.5 MiB / create 461.6 MiB（两路径都随体积线性、不随整包放大）。
  - **定位手法**：`NODE_OPTIONS=--require probe-big-read.cjs` 包住 `fs.readFile`/`fs.promises.readFile`，>256 MiB 打印栈；唯一命中 `readFile 2130758839 …dcm-import-…/0-….bin` ⇒ 指向 `file-collection` 的整读兜底。根因是 `copyFile` 前没建父目录 ⇒ ENOENT 触发兜底；补 `mkdir` 后峰值从 2 317.3 MiB 降到 584.4 MiB。
  - **对比**：`big/payload` 单条目（P2，文件分区）355.6 MiB 未回升；8×256 multi 131.5 MiB；本轮会话路径 548.4 / 584.4 MiB，均 < 1 GiB。
- **仍未压的部分**：整包仍会读 2 GiB（`openZipFile` 已避免，但 `analyzeImport` 对外仍是「先解析再分析」两步），所以 2 GiB 明细条目 + 2 GiB 包的最坏组合仍可能到 ~2.5 GiB；要再降需要把包解析也改成全程文件后端（P4 范围）。

## 迁移前咨询误判合法大备份 + 导入慢的五遍整包分析（2026-11-27）

### 咨询：630 ms 早退，三条理由全是假线索

- **修前返回体**（470 MB / 493,356,952 B 的**自产合法包**，`POST /consult {type:'export-zip'}`，**630 ms** 就返回）：

  ```json
  {
    "healthScore": 51,
    "verdict": "critical",
    "recommendation": "block",
    "blockerCount": 3,
    "recommendationReasons": [
      "无法评估兼容性：manifest 缺失",
      "manifest 缺失，无法校验结构完整性",
      "ZIP 路径越界：ZIP 压缩数据总量超过上限"
    ]
  }
  ```

- 三条理由的 issue code 依次是 `compatibility.noManifest` / `integrity.noManifest` / `integrity.zipSlip`，全部落在 `HARD_BLOCKER_CODES`（`src/core/migration-consult.ts:185-198`）⇒ 结论只能是 `block`。**630 ms 本身就是证据**：它没跑 `analyzeImport` / `createImportPlan`，在解析阶段就返回了。
- **六环节因果链**：
  1. `src/core/consult-source.ts`（修前 `:38`）用 `fs.readFile(zipPath)` 把 493 MB 整包读进内存；
  2. `parseZipHardened(raw)` **不传 limits** ⇒ 落回 `DEFAULT_ZIP_SAFETY_LIMITS`（`src/utils/zip.ts:44-50`，`maxCompressedBytes = 200 MiB`）；
  3. 读中央目录时压缩总量 468.1 MiB > 200 MiB ⇒ 抛 `utils.zip.compressedTotalExceeded`（`src/utils/zip.ts:1183-1184`）；
  4. 该错误被塞进 **`zipSlipIssues` 槽位**复用（那槽位本是给「条目路径越界」用的）⇒ 界面显示成「路径越界」；`manifest` 与 `migratability` 都留 `null`；
  5. 真正跑分析的那步（`computeMigratability`：`analyzeImport` + `createImportPlan`）排在解析之后 ⇒ **一次都没执行**；
  6. 兼容性 / 完整性两个维度按「manifest 缺失」各判 0 分，再加一条被误读的解析失败 ⇒ 51 分 / critical / 3 个硬阻断。
- 一句话共性：**容量类错误占用了内容类错误的槽位**。「路径越界」「包被改过」是内容判定，与「包太大、限额太小」完全两回事；混用槽位后，用户拿到的每条理由都是假的。
- **同源第二入口**：同步确认页对 `remote-snapshot` 发起同一条咨询（`src/client/import/use-import-wizard-controller.ts` 与 sync 视图都走 `/consult`）；远端快照同样是本插件 `writeZip` 产物，而读取侧的同步引擎 `makeImporter()`（`src/index.ts:2453`）也守 DEFAULT —— 同一类包在两个入口上都会早退。
- **修法三条，缺一不可**：
  - **限额按包族取**：`export-zip` / `remote-snapshot` 是本插件自己的产物 ⇒ `BUNDLE_ZIP_LIMITS`；市场包 / 恢复包 / 外部来源仍守 `DEFAULT_ZIP_SAFETY_LIMITS`。读侧与写侧必须是**同一份**限额 —— `src/core/consult-source.ts` 的 `CONSULT_SOURCE_ZIP_LIMITS`（= `BUNDLE_ZIP_LIMITS`）是这条的唯一来源；`src/index.ts:2453` 的同步引擎一并改 BUNDLE（该文件 3796 行是棘轮上限，本次改动**零行增删**）。
  - **失败语义拆槽**：解析 / 读取失败进专属字段 `zipParseFailure`，code `integrity.zipParseFailed`（「无法读取备份包：{detail}」）；`zipSlipIssues` 只装**真正的**条目名越界。包读不出来时兼容性维度也不再冒充「manifest 缺失」，改报 `compatibility.unparseable`（「无法评估兼容性：备份包无法读取」）—— 少一条假线索、多一条真原因。
  - **读法换后端**：整包 `readFile` 改 `openZipFile`（只读尾窗 EOCD + 中央目录，包不进内存，`src/core/consult-source.ts:275`）+ 有界分块读，并给这一步 10 分钟读上限（`CONSULT_SOURCE_READ_TIMEOUT_MS`）。取 10 分钟是刻意的：它先于路由侧 15 分钟的 `ROUTE_TIMEOUT_MS`（`src/routes/route-support.ts:133`、`:139-141`）到期，用户拿到的才是「读包超时」这个具体原因，而不是笼统的导入超时。
- **回归（真实文件，不 mock ZIP 读侧）**：`tests/route/consult-consistency.test.ts` 2 条 —— ① 同一份真实备份包，`/consult` 不再报 `noManifest` / `zipSlip` / `zipParseFailed`，`blockerCount === 0`，且咨询 fork 出的 dry-run 与直接调 `/plan` 的 itemCount / 冲突数**逐项相等**；② 反证：一份声明压缩量 205 MiB（随机内容，deflate 压不动）的合法包，`openZipFile(zipPath, DEFAULT_ZIP_SAFETY_LIMITS)` 必须抛（200 MiB 闸），而咨询读得出、且不报路径越界。

### 导入慢：一遍 ≈82 s，一次向导跑五遍 + 一次独立整包解析

- **单次 `analyzeBundle` 分项实测**（470 MB 档：493,356,952 B / 9231 条目 / 解压 723,397,400 B）：

  | 阶段 | 位置（本次改动前） | 实测 |
  |---|---|---|
  | 完整性 digest 全量遍 | `src/security/unverified-file-blocks.ts:174-184` 的 `readEntryDigest` 流式分支 | **47.14 s**（9229 条，每条一次 `createInflateRaw` + `pipeline`，固定开销 ≈4.4 ms/条） |
  | extractSections 同步遍 | `src/core/analyzer.ts:372-391` | **6.92–11.22 s**（同步 inflate + `sha256Hex`，期间不让出事件循环） |
  | 会话第一遍解码 | `src/adapters/sessions.ts:645` → `src/core/session-stream.ts:134-144` 的 `scanLog`（行切分 + 附件 id 扫描，**无 `JSON.parse`**） | **20.71 s**（其中 zstd 2.0 s） |
  | attachments 第三遍解码 | `src/adapters/attachments.ts:424` 的 `refsOfLogBytes` | **6.28 s** |
  | 会话格式探针 | `src/core/session-analyze.ts` | **0.81 s** |
  | **合计** | | **≈82 s / 遍** |

- **一遍向导 = 5 次 `analyzeBundle` + 1 次独立整包解析**：

  | # | 触发 | 位置（现行；括号内为改动前行号） |
  |---|---|---|
  | 1 | 选包后 analyze | `src/ui/import-wizard.ts:369-395` 的 `selectZip`（`analyzeImport` 在 `:379`） |
  | 2 | 兼容性页点下一步 | `src/ui/import-wizard.ts:409-421` 的 `confirmCompatibility`（`createImportPlan` 在 `:417`） |
  | 3+4 | 进预览页时 consult 内部再跑 analyze + plan | `src/routes/consult.ts:84-85`（改前 `:83-84`）← `src/client/import/use-import-wizard-controller.ts:397-418`，与第 2 步**串行** |
  | 5 | 点「确认导入」 | `src/core/analyzer.ts:733` 的 `loadBundle(zipPath, 'refresh')`（改前 `:868`；写盘入口一律 refresh，不许复用旧校验结论） |
  | 附 | consult 自己的整包解析 | 改前 `src/core/consult-source.ts:38` + `:107-148`；改后 `openZipFile` 文件后端 |

- **同一次 `analyzeBundle` 内的放大因子**：条目查找 `has()` 走 `metas.some(...)` 线性扫描，9231 次 ≈270.6 ms；`crc32` 是 JS 逐字节查表（≈1.32 s/遍）；`readRange` 每条目两次 `openSync` + `closeSync` ⇒ 18,462 次/遍。

### 修后：small 档对照与结构变化

- **small 档 fixture**（确定性生成，`scripts/bench-fixture.mjs`）：9000 条目 / 17.77 MiB 包 / 95.09 MiB 解压 / sha `557fe95f…`；同机同一轮会话。

  | 指标 | 修前 | 修后 | 修后 ÷ 修前 |
  |---|---|---|---|
  | `metaLookupTotalMs` | 445 | 3.15 | 0.0071× |
  | `readEntryDigestTotalMs` | 1880 | 329.74 | 0.175× |
  | `analyzeBundleMs` | 2850 | 468.76–515.94 | 0.164–0.181× |
  | `maxEventLoopGapMs` | 977 | 168.84–195.41 | 0.173–0.200× |
  | `peakRssMb` | 391 | 326.9–334.2 | 0.836–0.855× |

- **结构变化比数字更重要**：
  - 完整性校验从 `loadBundle` 下沉到 `src/core/analyzer-integrity.ts`，与分区提取**合并成一次 inflate**：`readEntryDigest` 调用次数 **8998 → 0**，被读超过一次的条目 **9001 → 3**；`analyzeImport` 打点 **4341.2 ms → 1324.68 ms**；`src/core/analyzer.ts` 1503 → 1368 行（棘轮上限不升）。
  - 条目查找从线性扫描改索引（`metaLookupTotalMs` 445 → 3.15）；`crc32` 改走 Node 内置 `zlib.crc32`（缺失时回落查表实现）；`readRange` 合并读 + fd 租约复用，open/close 从 **800 次降到 1 次**（流式路径 400 → 1）。
  - 会话日志第二遍解码复用第一遍的规范行摘要（`ImportContext.sharedLogScan`）；attachments 优先读共享摘要；file-collection 的串行读改 **16 路并发（`previewStatConcurrency`）+ 32 MiB 预读预算（`ANALYZE_READ_PREFETCH_BYTES`）**，越预算的条目自动退回串行（`src/adapters/file-collection.ts:95`、`:145`）。

### 踩坑：DEFAULT 限额被吞成「备份完整性校验失败」

- bench 脚本最初构造 `Importer` 时**没传 `limits`** ⇒ Analyzer 落回 DEFAULT（500 MiB 解压总量）。large 档 fixture 声明解压 841 MiB，扫到 **60% 处**抛 `utils.zip.totalUncompressedExceeded`（`src/utils/zip.ts:940-942`：累计量在**逐条读**时记账，不是开包时预检）。
- 这个限额错误落进了完整性扫描的逐条 `catch { digests.delete(name) }`（当时在 `src/security/unverified-file-blocks.ts:174-184`；合并后同口径逻辑在 `src/core/analyzer-integrity.ts:329-339`）：条目只是「读不出来」，于是被判成「校验表里对不上」⇒ 最终 `import.integrityFailed`「备份完整性校验失败: …」。**默认限额被报成了「包被篡改 / 损坏」。**
- 与咨询那个 bug 是**同一类**：容量类错误被伪装成内容类错误。两条启示：
  - 基准脚本必须**照生产构造对象**：`limits: BUNDLE_ZIP_LIMITS` 与 `src/index.ts:2453` 一致，否则量到的不是生产行为，还会顺带报出一个假的「包损坏」。这条已写成注释钉在脚本里（`scripts/bench-analyze.mjs:169-177`）。
  - 「读不出 ⇒ 记 missing、继续扫完」是刻意的（要把全部不符一次报全），但它也意味着**限额错误仍排在完整性结论之后**：`src/core/analyzer-integrity.ts:391-394` 先抛 `import.integrityFailed`，`:474-475` 才轮到 `firstReadFailure`。所以「拍对 limits」是目前唯一的挡法，别把这条当成已修；要根治得给读取失败分类，让容量类错误优先冒出。

### 未实测（不许当结论）

- 470 MB 真实包的**改后端到端耗时**：修前那 630 ms 是「解析阶段就结束」的路径，不代表正常分析；改后同一包走完 analyze / plan / execute 的秒数**没有测**。
- large 档（103.03 MiB 包 / 841 MiB 解压）的**改后**六项指标：**没有跑**，本文不给数字。large 档本来也不作 exit code 判据，只作方向性证据。
- small 档数字取自同机单轮会话；跨机绝对时间不可比，只做同档修前 / 修后对照。

### 复现

- 咨询一致性：`node --test tests/route/consult-consistency.test.ts`（2 条；第 ② 条约 5 s、峰值 ≈700 MiB）。
- 基准：`node scripts/bench-zip.mjs`、`node scripts/bench-analyze.mjs`（stdout 恰好一行 JSON；失败打 `{"error":…}` 并 exit 1）—— **退出码即判据**，只认 small 档；`--tier large` 与 `--zip <path>` 只作方向性证据。
- 合并扫描与提取：`node --test src/core/analyzer-integrity.test.ts src/core/analyzer-cache.test.ts`。

## 自定义数据多规则：包内规则声明与导入创建（2026-12-25）

- **规则文件**：只认 `{ rules: [{ id, name, dataDirsVersion?, dataDirs }] }`，旧单列表不兼容；每条规则来源 id 为 `custom-data-<ruleId>`、`groupLabel` = 规则名；规则级元数据错误只跳过自身（`ruleErrors`），跨规则同根路径重叠读取侧剔除后者并记 `duplicate-rule-path`、PUT 时 400 零写入。
- **导出**：只把最终 `entries` 中确有文件的规则写进 `manifest.customDataRules`（用区域清单的 `pkg = custom-data-<ruleId>` 反查），没有 customData 文件不写字段；字段缺省合法，畸形只 warning。
- **导入**：按 `manifest.customDataRules` 与本地规则合并建立临时白名单；缺失规则生成「创建规则」项（`customData:rule:<id>`、`group` = 规则名、`target` = `@$/dsh-config-manager/custom-data.json`、`mergeTarget: true`），排在文件项之前；执行时在锁读的规则文件里合并（保留其它规则与无效条目，同 id 不覆盖，名称冲突追加后缀，重叠/非法则拒绝）。多个合并写项共享同一目标由 `applyDuplicateTargetBlocks` 放行，混入普通写仍判冲突。包内同时有 self 的 `custom-data.json` 时 self 跳过整文件导入，避免覆盖本地规则或与创建项冲突。
- **根修正**：`OS_HOME_FILE_SECTIONS` 补入 `customData`——customData 的目标 ref 自带根（裸路径 = osHome、`@$/` = dshHome、`//` = absolute），否则导入快照/fence 会把 osHome 数据目标解析到 `$DSH_HOME`。`backup-plan.test.ts` 的根表随之更新。
- **证据**：
  - `node --test tests/core/custom-data-rules-export.test.ts` —— 3/3 PASS（只写有文件的规则、无字段不写、畸形只告警）。
  - `node --test tests/adapters/custom-data-rule-import.test.ts` —— 7/7 PASS（创建项与归组、同 id 不建、合并写入+数据落盘、重叠拒绝、self 跳过、合并写冲突守卫、规则文件进快照并可回滚）。
  - `node --test src/core/custom-data-rules.test.ts tests/route/custom-data-routes.test.ts tests/core/custom-data-rules-export.test.ts tests/adapters/custom-data-rule-import.test.ts src/adapters/plugin-data.test.ts src/sync/v2/engine/absolute-area-authority.test.ts src/core/selection-model.test.ts src/ui/selection-model.test.ts src/client/common/data/content-picker-indeterminate.test.ts src/core/backup-plan.test.ts` —— 178/178 PASS（Phase 2 最终组合）。
  - 同步选择/限制/执行/收敛：`node --test src/sync/sync-selection.test.ts src/sync/plugin-data-limit.test.ts src/sync/v2/engine/executor.test.ts src/sync/v2/engine/conflict-convergence.test.ts` —— 65/65 PASS。
- **未验证**：完整 Importer 端到端（真实 ZIP 经 analyze→plan→execute）的多规则选择场景未单独跑；目前由导出夹具 + 适配器 analyze/apply + 快照回滚三层测试覆盖。
