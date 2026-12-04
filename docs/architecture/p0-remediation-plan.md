# P0 架构不变量验证与整改计划（2026-12-05）

> **本轮只读**：未修改任何生产代码、测试、类型、Schema、配置；未删除/移动/重命名任何文件；未覆盖任何他人的未提交工作。
> **复核对象**：`docs/architecture/architecture-invariants-audit.md` 的四条 P0 —— INV-FS-008、INV-RESTORE-007、INV-COLLECTION-004、INV-CONCURRENCY-003。
> **复核基线**：`548af6ca`。行号以该提交为准；检索时以符号名为锚。
> 本文只给验证结论、依赖分析、整改计划与需要维护者决定的问题，**不实施任何修改**。

## 1. 当前基线与审计结论复核

### 1.1 基线现状

| 项 | 值 |
|---|---|
| 当前 HEAD | `548af6ca`（`checkpoint: typecheck 归零 — 冲突三方对比文案改走局部 t(SyncKey)`） |
| 分支 | `main` |
| 审计报告提交 | `e0828431`（`checkpoint: 架构不变量审计报告（初稿，122 条，待审）`） |
| 审计报告取证基线 | `5f56393a` |
| `5f56393a..548af6ca` 的提交 | 3 笔：`548af6ca`（typecheck 归零）、`93e08908`（三方对比样式 + SCV-12 测试改写）、`0979d648`（D4 进度/日志 + 冲突三方对比） |
| 工作区未提交改动 | 3 条，全部属另一条 `sync/v2` 线：`M src/sync/v2/contracts.ts`、`M src/sync/v2/engine/runner.ts`、`?? src/sync/v2/engine/executor-progress.test.ts`。**非本次审计产物，未触碰、未提交** |

### 1.2 四条 P0 涉及的代码是否发生变化

逐文件查 `git log 5f56393a..HEAD -- <file>`，全部 **0 次提交**：

| 文件 | 提交数 | 归属 P0 |
|---|---|---|
| `src/adapters/file-collection.ts` | 0 | FS-008 |
| `src/core/restore.ts` | 0 | FS-008、RESTORE-007 |
| `src/core/phase3-host.ts` | 0 | RESTORE-007 |
| `src/core/journal.ts` | 0 | RESTORE-007 |
| `src/core/backup.ts` | 0 | RESTORE-007（prune 豁免） |
| `src/core/backup-plan.ts` | 0 | COLLECTION-004 |
| `src/adapters/self.ts` | 0 | COLLECTION-004 |
| `src/cli/index.ts` | 0 | COLLECTION-004 |
| `src/cli/actions.ts` | 0 | COLLECTION-004 |
| `src/index.ts` | 0 | CONCURRENCY-003 |
| `src/core/export-import-lock.ts` | 0 | CONCURRENCY-003 |
| `src/routes/snapshots.ts` | 0 | CONCURRENCY-003 |
| `src/routes/import.ts` | 0 | CONCURRENCY-003 |

**结论**：三条新提交全部落在 `src/sync/v2/**`、`src/client/sync/**` 与 i18n 文案例，与本轮四条 P0 的代码路径无交集。原审计的代码前提**未发生变化**。

### 1.3 逐条现场复核（本轮亲自重新打开源码，不引用成员自述）

| P0 | 复核位置（`548af6ca`） | 观察到的事实 | 裁定 |
|---|---|---|---|
| INV-FS-008 | `file-collection.ts:710-758` | `applyItem` 全程只有一次路径判定：`normalizePath(join(baseDir, ref))` 后查 `isReservedInternalRel`（`:715-718`）。**无 `lstat`、无 `realpath`、无中间段解析、无 symlink 判定**。写盘两条路：① 外部条目 `absolute = join(root, baseDir, ref)`（`:727`）→ `mkdir(dirname, {recursive:true})`（`:731`）→ `copyFile` + `rename`（`:736-738`）；② 门面 `ctx.target.fs.writeFile(relPath, data)`（`:770`） | **维持 P0**，且比原审计记录更严重：`:731` 的 `recursive mkdir` 本身就会跟随 junction 创建目录，越权发生在**写文件之前** |
| INV-RESTORE-007 | `phase3-host.ts:404-440`、`:560-568`、`:634-651`、`transaction-coordinator.ts:211-222` | 写 `COMMITTED` + `validated: true` 的位置：`runJournalTail` 的 `:435-436`、`runExternalIntent` 自带尾操作的 `:647-648`、`coordinator.commit` 的 `:213`；均**不读 `report.failed`**。`report.full` 只在 `:564` 被读（引擎上报整体回滚时） | **维持 P0**，且范围需扩：原报告记 1 处，实为 **3 个生产写入点 + 1 个测试 harness**（详见 §2.2） |
| INV-COLLECTION-004 | `backup-plan.ts:166-178`（含 `:169-170`）、`self.ts:66-84` | CLI `SECTION_SPECS.self.files` 含 `dsh-config-manager/sync/sync-config.json`、`…sync-autosync.json`；GUI `SELF_CONFIG_FILES` 不含，且 `SELF_IMPORT_BLOCKED_RELS` 在导入侧显式挡下 | **维持 P0** |
| INV-CONCURRENCY-003 | `index.ts:77`、`:2874`、`:2251` | 导出走 `openExportRun(res, msg, runs)`（`:2874`），预览走 `beginExportRead`（`:77` 导入）；写路径统一走 `runWithMutationLock(host.mutationLock, …)`（`:2251` 等）。导出**不经过** `runWithMutationLock` | **维持 P0** |

### 1.4 唯一需要修正的事实陈述

原报告 §2.2 记录「本报告落笔前 HEAD = `5f56393a`」，现基线已前移三笔至 `548af6ca`。这不影响任何结论的语义（§1.2 已证代码面零变化），但复现命令的行号以 `548af6ca` 为准。报告正文不改写（本轮禁止重写原审计报告），差异记在本文 §1.1。

## 2. 四个 P0 的独立验证结果

每条由一名成员独立重新取证（不引用上一轮结论），我再逐条复核其判据与行号。裁定只有三种：**成立** / **需修正** / **反证**。

| P0 | 独立复核裁定 | 关键变化 |
|---|---|---|
| INV-FS-008 | **成立**（两处表述需修正） | 缺的是「真实路径层」，不是「任何围栏」；爆炸半径覆盖 8 个 adapter、13 处写点、3 条绕过 route 的通路 |
| INV-RESTORE-007 | **成立**（两处范围需修正，其中一处让问题更严重） | `COMMITTED` 有 **3 个生产写入点 + 1 个测试 harness**（原报告只记 1 处）；唯一实现正确判据的模块是**零生产调用者的死代码**；救援台恢复完全不建 journal |
| INV-COLLECTION-004 | 待回传 | — |
| INV-CONCURRENCY-003 | 待回传 | — |

### 2.1 INV-FS-008 · 导入写盘缺真实路径围栏

**裁定：成立。** 两处表述按下面的反证修正（原报告 §5.1 的写法过强，结论不变）。

#### 2.1.1 围栏对照：restore 判什么，import 缺什么

| 判定层 | restore 侧（`src/core/restore.ts`） | import 侧（`file-collection.ts`） |
|---|---|---|
| 字符串越界 | `:259` `homeAbs` + `isPathInside(abs, homeDir)` → `restore.pathEscape` | **无**（`ref` 的 `..`/绝对/盘符/UNC/NUL 由上游 `parseZip` 的 `isPathSafe` 挡，`utils/zip.ts:1183`） |
| blob 越界 | `:279` 对 `snapshotDir` 同判 | 不适用 |
| 目标自身是 symlink | `:366` `lstatSync(...).isSymbolicLink()` → `target-symlink`，`:398` 抛 | **缺** |
| 目标读不出 | `:372-373` 只有 `ENOENT`/`ENOTDIR` 放过，其余 → `target-unreadable` | **缺** |
| 父目录真实落点 | `:338-354` `projectedParentReal`：上溯到第一个存在的祖先 → `realpathSync.native` → 拼回不存在段 | **缺** |
| 落点仍在 home 内 | `:377` `isPathInside(parentReal, rootReal)` → `parent-escape` | **缺** |
| home 自身不存在 | `:362` `projectedParentReal(homeResolved) ?? homeResolved` | 不适用 |
| control-plane 前缀 | — | `:715-718` `isReservedInternalRel`（唯一一道） |
| 生效动作面 | `:383-385` `WRITE_TARGET_KINDS` 只含 `hostFileRestore/hostFileRemove/fileRestore/fileRemove`；`:391` `assertPlanTargetsSafe`；`:922` 在 `planRestore` 尾部调用 | `:710-758` 全部写动作 |

**结论**：导入侧保留的只有字符串层（`isReservedInternalRel`）与上游 ZIP 条目名合法性，**缺 `lstat` 目标自身、父级 realpath 投影、落点比对三条**。落差落在「目录 junction / 目标 symlink」这一面，不是「任意穿越」。

#### 2.1.2 修正一：不是「一点没有」，是「没有真实路径层」

原报告 §5.1 写「导入写盘无 realpath 围栏 / 没有 lstat」——这句对**真实路径层**成立，但读起来像「完全没有路径检查」。实际存在三层字符串检查：`parseZip` 的条目名安全（`paths.ts:44-48`）、基类的 `isReservedInternalRel`（`file-collection.ts:716`）、`extras` 的 strict 规则表（`extras.ts:80-99`）。整改时若按「从零加围栏」设计，会与这三层重复。

#### 2.1.3 修正二：爆炸半径比原报告大

原报告只点了 `applyItem` 一处。实际：

**写入口清单（8 个 adapter、13 处写点；除标注外路径均可被包内条目名影响）**

| # | 入口 | 位置 | 路径来源 | 现有围栏 |
|---|---|---|---|---|
| 1 | `FileCollectionAdapter.applyItem` → `writeThroughFacade` | `file-collection.ts:710` / `:768-770` | `join(baseDir, ref)`，`ref` = ZIP 条目名去前缀（`analyzer-integrity.ts:264`） | 仅 `isReservedInternalRel` |
| 1a | 同上大条目分支 | `file-collection.ts:726-742`（`:731` `mkdir recursive`） | `join(root, baseDir, ref)` | 同上；自己 `mkdir+copyFile+rename`，不经 atomic primitive、无 fsync |
| 2 | 继承 #1 的 7 个分区 | `skills.ts:166`、`agent-presets.ts:9`、`agent-instructions.ts:22`、`sessions.ts:395`、`self.ts:202`、`attachments.ts:418` | 同上 | 同上（会话日志搬运同此路） |
| 3 | `ExtrasAdapter.applyItem` | `extras.ts:933` | 裸 home 相对 | `pathRuleViolations` + reserved + carrier + 敏感名（**最完整**，但仍无 lstat/realpath） |
| 4 | `PluginDataAdapter.applyItem` | `plugin-data.ts:1075` → `:1132-1135` | `@$/` 根前缀 + `areaOfPath` 白名单 | 白名单 + `isExcludedRel` + cache 洞 + reserved + 敏感 ref |
| 5 | `PluginFilesAdapter.applyItem` | `plugin-files.ts:165`（判定 `:159`） | 包内 `relativePath` | 仅 `isReservedInternalRel` |
| 6 | `PluginsAdapter` 四处写 | `plugins.ts:115`、`:799`、`:1080`、`:1137` | tarball 相对名 / 合并文本 | 本域未见路径判定 |
| 7 | 固定 rel 常量（**不受包内控制**） | `mcp.ts:535`、`plugin-data.ts:545`、`attachment-index-cache.ts:125` | 常量 | — |

**第三条通路（绕 route 层，不绕 adapter）**：`sync/sync-engine.ts:2027`（`applyMergePlan`）、`:2161`（`applyItems`）、`sync/autosync-scheduler.ts:1000`（定时器直调，不经 `routes/sync.ts:1426` 的 `withMutationGate('sync-merge-apply')`）、`core/model-tools.ts:856`——四条最终都落到同一批 adapter，**FS-008 对整个同步落地与 agent 工具面同样成立**。

#### 2.1.4 门面契约的硬限制

`types.ts:589` 的 `FileSystemFacade.writeFile(relPath)` 以 `homeDir`/osHome 为根，实现由宿主注入、**不在本仓**；插件无法通过门面表达 `symlink:'reject'`（`atomic-write.ts:266` 的能力在这里用不上）。因此插件层能做到的上限是「检查后写」，TOCTOU 窗口只能缩小、不能消除——除非改宿主门面。

#### 2.1.5 依赖与回归

| 项 | 内容 |
|---|---|
| 直接修改范围 | 抽判据：`utils/paths.ts` 或新增 utils/target-safety.ts（拟建）（+90~110 行，纯搬移）；`core/restore.ts` 删本地实现（−55 行）；`adapters/file-collection.ts` 写前加判定（+25~35 行）；`adapters/plugin-files.ts`（0~8 行）；i18n 新增一条拒绝文案（zh+en，+2 行） |
| 间接影响 | `extras` / `pluginData`（若共用则行为收紧）、`analyzer` 的 apply 循环（失败项计入 `failed` → 与 INV-RESTORE-007 的终态判定耦合）、导入结果页、`sync-engine` 两条直调通路（失败走回滚） |
| 依赖顺序 | ① 先抽共用判据（纯搬移，restore 测试全绿）→ ② 再加到基类 `applyItem` → ③ 再补 `pluginFiles` / `plugins` → ④ 最后考虑门面契约。**不能先改 adapter 再抽函数**，否则两份实现立刻漂移 |
| 向后兼容 | 会新增拒绝面。真实会命中的合法场景是「用户把 `skills/` 做成 junction 指到别的盘」（Windows 上 junction 不需要管理员）——策略必须由维护者定（§3 问题 1），否则首次升级会有用户导不进去 |
| 现有测试调整 | `restore-target-symlink.test.ts` B-1..B-4 **不得删**，搬函数后须逐条通过（搬移等价性判据）；`file-collection.test.ts` 用内存 fs 桩（`test-helpers.ts`），加判定后需给桩补 `lstat`/`realpath` 能力，否则全红——**「能力缺失」走保守拒绝还是跳过必须显式决定**；`extras.test.ts` 若共用判据需复核既有断言 |
| 可能回归 | ① 门面桩不实现 `lstat` → 判定一律失败 → **全部导入被拒**（最可能的翻车方式）；② 把「目标不存在」当「不可解析」→ 首次导入新文件被拒 → 功能全废；③ 大条目分支加了判定但漏了 osHome/dshHome 的 `root` 分支选择 → `pluginData` 误判越界 |
| 故障注入 | 给判定函数注入可失败的 `lstat`/`realpath`（`ENOENT`/`EACCES`/`ENOTDIR`/抛错四种），断言只有 `ENOENT` 放行、其余拒绝且错误码可区分 |
| 验收标准 | `node --test src/core/restore-target-symlink.test.ts` 全绿；新增 4 用例**在未打补丁的 HEAD 上必须为红**、打补丁后为绿；`npm run typecheck` 0 错；判定函数单测（`realpath` 抛错 → 拒；`lstat` ENOENT → 放行） |

#### 2.1.6 方案候选

| 方案 | 做法 | 代价 | 收益 |
|---|---|---|---|
| **A 共用围栏（推荐）** | 把 `restore.ts:333-380` 抽成 utils/target-safety.ts（拟建），导出 `createTargetSafetyChecker(homeDir)`，restore 与 import 共用 | 动 restore 的稳定代码（有 B-1..B-4 兜底）；`utils/` 不得依赖 core 类型，`MsgFunc` 需参数注入或返回机器码 | 单一实现，`INV-FS-001`（越界判定唯一实现）从字符串层扩到真实路径层；`verify-recovery` 后续也能复用 |
| **B 只在 applyItem 内联** | `file-collection.ts` 里加一段 lstat+realpath | 与 `restore.ts` 立刻成为两份实现——正是本审计 §6 点名的形态，后续必然漂移 | 约 30 行，不动 restore，回归风险最低 |
| **C 门面收口（附加，不替代）** | 新增 `writeImportFile(ctx, relPath, data)`：判定 → 调 `ctx.target.fs.writeFile`，所有 adapter 改调它 | 要动 7 个 adapter 的写点；门面原子性仍不可控 | 新 adapter 天然受保护，不会漏 |

**建议**：A + C 组合；若要求最小改动则 B，并在报告里标注「重复实现」债务。

| INV-CONCURRENCY-003 | **成立**（证据比原报告强，且新增一条同级问题） | 「导出/备份」在 `model-tools`、`backup-scheduler`、`HTTP /export` 三处实现不一致，前两处已在 GLOBAL 锁内；另发现 CLI `dcm backup` 全程零锁（S1） |

### 2.2 INV-RESTORE-007 · 含 failed 的恢复被记 `COMMITTED`

**裁定：成立。** 两处范围需修正，其中第一处让问题性质变坏。

#### 2.2.1 修正 A：「已有同类前例」的定位错了

原报告 §5.1 说「`phase3-host.ts:67/:501` 注释自述的 P0-23 是同一形态的已修版本」。**这句不准确**：P0-3/P0-23 修的是「引擎**主动上报**了整体回滚，尾操作却仍记 COMMITTED」，前提是引擎上报；而恢复既不上报回滚（`grep recordRollback` 在 `restore.ts` / `route-support.ts` **零命中**）也不上报失败，所以 `rollbackOutcome` 恒 null，走的是另一条分支。

真正实现了正确判据的是 **`transaction-coordinator.ts:190-193`**（`needAttention` → `finalizeAttention`）与 `:207-209`（validation 不 ok → attention）。而它**零生产调用者**：`grep MutationTransactionCoordinator` 在生产代码零命中，仅 3 个测试文件引用（`transaction-coordinator.test.ts`、`phase3-consistency.test.ts:196`、`phase3-security.test.ts:30`）。

**这让问题比原结论更严重**：同一规则存在两份实现，**活着的那份没有判据，有判据的那份是死代码**。

#### 2.2.2 修正 B：`COMMITTED` 的写入点不止一处

| # | 分支 | 位置 | 条件 | 终态 | 读 report | 读 step | validated |
|---|---|---|---|---|---|---|---|
| 1 | `runJournalTail` 成功 | `phase3-host.ts:412-440`（`:430-437`） | body 正常返回 + 无回滚上报 | COMMITTED | 否 | **否** | true |
| 2 | `runJournalTail` 成功 + 已上报回滚 | `:414-427` | `rollbackOutcome !== null` | ROLLED_BACK（半回滚另写 SAFE MODE） | 否 | 否 | 不写 |
| 3 | `runJournalTail` 异常 + 未完成 | `:441-455` | body 抛错、`!fnCompleted` | NEEDS_ATTENTION + SAFE MODE | 否 | 否 | 不写 |
| 4 | `runJournalTail` 异常 + 终态未写 | `:456-458` | 终态持久化失败 | 保持非终态 | 否 | 否 | — |
| 5 | `runJournalTail` 异常 + 已写终态 | `:459-461` | 保持原终态后 rethrow | — | 否 | 否 | — |
| 6 | `runJournalTail` 异常 + 已上报回滚 | `:444-449` | 已回滚再抛错 | ROLLED_BACK | 否 | 否 | 不写 |
| 7 | `recordRolledBackOutcome` | `:474-491` | 回滚结论落盘 | `APPLYING→ROLLING_BACK→ROLLED_BACK` | 否 | 否 | 不写 |
| 8 | `resumeJournaled` → 尾操作 | `:371-397` | 续跑 | 同 #1/#2 | 否 | 否 | true |
| 9 | **`runExternalIntent` 成功** | `:634-651`（`:647`） | fn 正常返回、无回滚 | COMMITTED + ext step **强制置 done**（`:642-644`） | 否 | 否 | true |
| 10 | `runExternalIntent` 异常 + 回滚 | `:662-667` | — | ROLLED_BACK | 否 | 否 | — |
| 11 | `runExternalIntent` 异常无回滚 | `:668-680` | 非 `isNonBlockingExternalFailure` | NEEDS_ATTENTION + SAFE MODE | 否 | 否 | — |
| 12 | **`Coordinator.commit`** | `transaction-coordinator.ts:211-222`（`:213`） | **无生产调用者** | COMMITTED | 否 | **是**（`:190-193`/`:207-209`） | `validation.ok` |
| 13 | 测试 harness | `phase3-child-crash.ts:78` | 仅 crash 子进程 | COMMITTED（直接赋值） | — | — | — |

**穷尽表述**：3 个生产写入点（#1、#9、#12）+ 1 个测试 harness（#13）。整改必须覆盖 #1 与 #9；#12 是判据来源，不是修复对象。

#### 2.2.3 三个变量谁写谁读

| 变量 | 写入者 | 读取者 | 尾操作读吗 |
|---|---|---|---|
| `report.failed` | `restore.ts:1088/1102/1120`（插件失败/逐项 catch）、`:1140`（ghost-sweep） | CLI 退出码 `cli/index.ts:1171`、救援台 `actions.ts:1087`、HTTP 响应 `snapshots.ts:167-169`、model `model-tools.ts:537` | **否** |
| `journal.steps[*].status='attention'` | `restore-wal.ts:141-155` `settle()`（由 `restore.ts:1125` / `route-support.ts:779` 调） | `reconcile.ts:341`（崩溃判定）、`restore-resume.ts:203`（拒续跑）、恢复面板 | **否** |
| `journal.state='COMMITTED'` | `phase3-host.ts:430-437`、`:634-649`、`transaction-coordinator.ts:211-216` | `journal.ts:604`（prune 豁免）、`reconcile.ts:252-262`、`recovery-orchestrator.ts:297` | 它就是尾操作的产物 |

**`commit.validated` 在生产代码零消费者**（全仓只有 `reconcile.ts:132` 读 `commit.at`）——它是装饰字段，修复的实质杠杆是 `state`，**不要把判据建在 `validated` 上**。

#### 2.2.4 四个恢复入口，三种诚实度

| 入口 | 链 | journal? | 出口诚实度 |
|---|---|---|---|
| GUI | `snapshots.ts:58` → `:105` 锁 → `:123` plan → `:179-187` `runRestoreWithResume` → `runJournalTail` | ✅ 有 WAL + 终态 | HTTP 响应带 `failed`（`:167-169`）；但**迁移历史无条件写 `result:'success'`**（`:152-164`），与 `report.failed` 无关 |
| 离线 CLI | `cli/index.ts:1100` → `:1137` 探测 → `:1138` SAFE MODE → `:1153` 锁 → `:1156` 第三道门 → `:1159` → `runRestoreWithResume` | ✅ | **`exit 1`**（`:1171`，`report.failed.length > 0`） |
| model 工具 | `model-tools.ts:459` plan → `:510` 锁 → `:516` `runRestoreWithResume` | ✅ | 回传 `failed`（`:531-539`） |
| **救援台 `dcm web`** | `cli/actions.ts:1074` → `:1075` `checkWriteGates` → **`:1079-1085` 直接 `restore()`** | **❌ 完全不建 journal**（无 WAL、无终态、无 prune 豁免语义） | `ok:false, code:'partial'`（`:1087-1089`） |

即：**journal 全不诚实，出口两处诚实，救援台连可查性都没有**。

#### 2.2.5 失败后快照引用保护链条（结论：会被淘汰）

1. `restore.ts:1120-1123` 单项失败 → `report.failed`，引擎正常返回 `:1143`；
2. `phase3-host.ts:413-415` body resolved、`rollbackOutcome` 为 null → 跳过 ROLLED_BACK；
3. `:430-437` 写 `COMMITTED` + `validated:true`；`:439` `moveToCompleted` → journal 移入 `completed/`；
4. prune 时 `backup.ts:854` 取 `referencedSnapshotIds()` → `journal.ts:567-571` → `scanSnapshotReferences()` 扫 `active/quarantine/completed`（`:578`）；
5. `journal.ts:604` `state === 'COMMITTED' → continue` → 该 `snapshotId` **不入 referenced**（`:606` 才 add）；
6. `backup.ts:879` `referenced.has(entry.name)` 为 false，非 pinned 则 `:878` 也不豁免 → 进入 `metas`；
7. `backup.ts:896` `selector(metas, policy)`：默认上限 10（`:636`）→ 超限即选中；
8. `backup.ts:912-923` 逐子项 `rm`（仅保留 `pre-restore/` 子树）→ `snapshot.json`/`manifest.json`/`blobs` 全消失；
9. 同期 `/recovery` 与 reconcile 都**不报事故**（`recovery-orchestrator.ts:297`、`reconcile.ts:252-262`）→ 用户零提示。

#### 2.2.6 修复判据的陷阱（这条决定方案对错）

- **R1（最危险）**：判据写成「任一 attention step」会**误伤导入**——导入的 `warning` 本来也记 attention（`analyzer.ts:949-957`，`hardFailed` 另算 `:969-970`），升级成 NEEDS_ATTENTION + SAFE MODE 等于「带非致命告警的导入锁死后续所有写入」。
- 正确判别子：`step.adapter === 'restore'`（`restore-wal.ts:129,146` 恒写 `'restore'`；导入写的是分区 id，`analyzer.ts:945`）。它比按 `operationType` 字面量稳——后者在 `restore-resume.ts` / `cli/restore-resume.ts` / `model-tools.ts` 三处各写一个字符串。
- restore 域的 attention 语义是干净的：`settleStatus` 初值 `'done'`（`restore.ts:1038`），只在 `:1090/:1104/:1121` 置 `'attention'`，从不写 `'skipped'`/`'failed'` → 「restore 的 attention ⇒ 真实失败」成立，但**不可推广到导入**。

#### 2.2.7 依赖与回归

| 项 | 内容 |
|---|---|
| 直接修改范围 | `phase3-host.ts` +12~18 行（成功分支前插 step 判据；抽 `restoreStepsUnproven(j)` 与 `reconcile.ts:341` 同源）；`routes/snapshots.ts` ±3 行（history `result` 由 `report.failed` 决定，复用既有 `'failed'` 枚举）；测试 +60~80 行。**`restore.ts` 一行不用改**——attention 已落进 journal |
| 间接影响 | 迁移历史 `/snapshots`（`ui/overview-view.ts:58` 的 result 联合**无** `'partial'`，用 `'failed'` 免改类型免加 i18n 键）；`/recovery` 面板（部分失败首次以 incident 出现）；若采纳 SAFE MODE 则后续写入 423；agent `config_restore` 结构不变 |
| 依赖顺序 | 先确认 ①restore 的 attention 只来自真实失败（已核）；②按 `step.adapter` 判；③是否写 SAFE MODE（产品）；④是否同轮修 `runExternalIntent`；⑤`route-support.ts` **不需要改**（WAL 已在引擎侧 settle）——这把改动完全关在本域 |
| 向后兼容 | 既有 `COMMITTED` journal 不重判（`reconcile.ts:252-262` 对 terminal 只规整）；只影响新产生的记录 |
| 现有测试调整 | `restore-failure-state.test.ts:180` 那条 `state==='APPLYING'` 断言**不需要改**（它直接喂 `makePort`，不经 `runJournalTail`），只补注释指向尾操作；`restore-crash-injection` / `phase4-*` / `restore-resume`(spawn) 保持原样，**不删任何安全断言** |
| 可能回归 | R1 见上；**R2** 部分失败写 SAFE MODE 后，1 个文件失败会让全插件不可写直到人工处理 incident；**R3** 若新增 `'partial'` 枚举，client 类型与 i18n 键缺失会让硬编码守卫变红 |
| 故障注入 | ①同名目录占位制造 `EISDIR`（沿用 `restore-failure-state` 手法）；②注入 `JournalIo.writeAll` 在 settle 之后、尾操作之前抛错，验「保持非终态」（#4）；③沿用 `phase3-prod-child.ts` 在 COMMITTED 前 SIGKILL，验 reconcile 判 needs-attention 而非 recovered（不新增 spawn） |
| 验收标准 | 新增两例 pass 且断言 `state==='NEEDS_ATTENTION'`、`commit.at===null`、`validated!==true`；全成功例仍 `COMMITTED + validated:true + scanActive()===[]`；`journal.test.ts`(23) 与 `restore-wal.test.ts`(7) 不回归；`typecheck` 0 错；手工：`/snapshots` 该次恢复 history 为 `failed`、`/recovery` 出现 incident |

#### 2.2.8 方案候选

| 方案 | 做法 | 代价 | 收益/风险 |
|---|---|---|---|
| **1（推荐）尾操作按 step 判据** | `runJournalTail` 成功分支前：`if (restoreStepsUnproven(j)) → NEEDS_ATTENTION`；判据 = `step.adapter==='restore' && (status==='attention'||status==='failed')`；谓词与 `reconcile.ts:341` 同源抽出 | `phase3-host.ts` +12~18 行 + 测试；**零接口变更、零跨域** | 单点覆盖 3 个 journaled 入口（GUI/CLI/model）；不误伤导入；缺点：仍是「推断」，日后若恢复引入 warning 语义会误判（需注释钉住） |
| 2 引擎上报面 | 给 `RestoreJournalPort` 加 `reportOutcome({failed})`，尾操作按上报结论定终态 | 改 `restore-wal.ts` + `core/restore.ts` + **`routes/route-support.ts`（跨域）** + CLI/model 三处，约 40~60 行 | 语义最准（事实而非推断）；缺点：第三处执行器漏接就又分叉——正是本次缺陷的成因类型 |
| 3 接 Coordinator | 恢复改走 `MutationTransactionCoordinator`（它已有 attention→NEEDS_ATTENTION） | 重写三入口编排 + 与现有 WAL 双份并存，数百行 | 长期收敛到一份实现；短期回归面最大，且 Coordinator 目前是死代码，接线本身无测试保护 |

**取舍**：先做 1（最小、单点、不跨域）；把 2 记为「失败语义从推断转事实」的后续收敛项；3 只作为**判据来源**引用——修的时候把 `reconcile.ts:341` 与 `transaction-coordinator.ts:190-193` 的谓词抽成共用一个函数，避免出现第三份。

| INV-COLLECTION-004 | **成立**（分叉事实）/ **影响句需修正**（有反证） | 白名单确实 5 vs 7、差集恰为两项；但「包可决定同步目标」不成立——导入侧双重拦截使攻击链不可达。真实敞开的门在别处：`restore.ts` 对 SEC-01 **零守卫**，0.3.0 前的旧快照可把这两份写回 |

### 2.3 INV-COLLECTION-004 · CLI self 白名单携带 SEC-01 禁区文件

**裁定：分叉事实成立；原报告的影响句不成立，须修正。** 这是四条 P0 中唯一被**反证**掉一部分的一条。

#### 2.3.1 分叉事实（机械差集，非人工摘抄）

| 侧 | 位置 | 内容 |
|---|---|---|
| GUI | `adapters/self.ts:66-74` | 5 项：`sync/sync-selection.json`、`sync/ui-prefs.json`、`sync/backup-schedule.json`、`market/market-config.json`、`exports/.backup-notes.json` |
| CLI | `core/backup-plan.ts:166-178` | 7 项：GUI 5 项 + **`sync/sync-config.json`（`:169`）** + **`sync/sync-autosync.json`（`:170`）** |

差集恰为这两项，无第三项。`SECTION_SPECS` 自己的注释（`:149`）写着「与各 adapter 的 baseDir / **白名单严格对齐**」——注释与内容自相矛盾。

#### 2.3.2 SEC-01 的定义与实际覆盖

- **定义**（`self.ts:10-12`、`:62-64`、`:76-85`）：这两份是「同步目标 / 自动同步开关」本身，跨机搬运等于让包决定把本机配置推到哪里。白名单管导出，`SELF_IMPORT_BLOCKED_RELS` 管导入，**故意不共用一份数组**（`:79-81`）。
- **导入侧**是两重拦截：计划期改判 `Warning` 并去掉 `target`（`:286-302`），`applyItem` 二次拒绝（`:308-313`）；`isSelfImportBlocked`（`:101-103`）是单点判据，还覆盖 `sync-profiles/<p>/sync-config.json` 模式（`:95-98`）。
- **导出侧**：GUI 不含，**CLI 含**。
- 全仓 `isSelfImportBlocked` 只有 5 处使用点，全在 `self.ts`（`:101/111/290/296/310`）——**导出路径从不咨询它**。

#### 2.3.3 这是漏抄，不是设计（git 考古）

| 证据 | 结论 |
|---|---|
| `git log -S "sync/sync-config.json" -- src/adapters/self.ts` → `4dc88a41`（**2026-11-01**，0.3.0） | SEC-01 的落地提交，正文原话：「备份包不能再改本机同步指向：self 分区白名单摘除 sync-config/sync-autosync…」 |
| `git show --name-only 4dc88a41` | 只改了 `src/adapters/self.ts` 与 `src/adapters/self.test.ts`，**没有** `backup-plan.ts`、`src/cli/**`、`backup-verify.test.ts`、任何 docs |
| `git log -S "dsh-config-manager/sync/sync-config.json" -- src/core/backup-plan.ts` → `0325a074`（**2026-09-13**，v0.1.59） | CLI 侧停在 9 月 |
| `backup-verify.test.ts` 的 `--follow` 历史到 `6547a725`（2026-09-24）后未动 | 测试也停在旧世界 |

**结论**：CLI 侧停在 9 月，SEC-01 是 11 月改的，只改了 adapter 与它的测试。这是**漏改**，不是有意取舍。

#### 2.3.4 反证：原报告的「包可决定同步目标」不成立

原报告 §5.1 写「SEC-01 在 CLI 通道失效；包内容可决定把配置推到哪个远端」。这条**当前代码下不成立**：

1. 归档审计定义的攻击链是「恶意包 → 写入 `sync/sync-config.json` → 下一轮同步把已存 token 发往包内 host」（`docs/archive/2026-11-01-technical-audit.md:41,664,1646`），**必经步骤是导入写盘**。
2. 导入写盘已被双重拦截（`self.ts:286-302`、`:308-313`），且 `applyItem` 是唯一落盘口（`file-collection.ts:710-758`）→ 经 CLI 包这条路，攻击链**不可达**。
3. CLI 包的另一条消费路径也不写 home：`dcm restore` 只吃快照目录（`cli/index.ts:1119-1127`），`dcm import` 只读外部来源产出新 bundle（`:995-1008`），`verify` 只读（`:986`），救急台路由表 22 条里**没有 import 入口**（`console-route-parity.test.ts:47-71`）。

**真实残余风险是两件**：

| 风险 | 内容 | 依据 |
|---|---|---|
| **机密性外带** | 包内多出同步目标地址与 WebDAV 用户名；旧版写入过 userinfo 的文件会**原字节**进包（收集是 `readFile` 直读，`backup-plan.ts:346-348`，不经读侧校验 `sync-config.ts:305` 的 `acceptPersistedRepoUrl`） | `sync-config.ts:101-139`：`transport`、`git.repoUrl`(+`subdir`)、`webdav.url`+`username`；云通道不在此文件（`sync-cloud-config.json`，`:694-695`） |
| **备份集 ≠ 可恢复集** | 包里带着 GUI 导入必拒的两项，属「带了也用不上」的死重量；`manifest.sections.self=true` 让人以为整分区已备份 | `self.ts:286-302` + `backup-plan.ts:169-170` |

**「包里必带 token」不成立**：git token 走 DSH credentials；webdav password 走 credentials（`sync-config.ts:112` 注释）；写侧 `validateRepoUrl` 已拒 userinfo（`:637-643`）。成立的是「**旧版本残留**的 userinfo URL 会原字节进包」+「repoUrl 本身可能含主机名与路径」。

#### 2.3.5 真正敞开的门（本次新发现，比本条严重）

**`restore.ts` 对 SEC-01 零守卫**：`grep isSelfImportBlocked|SELF_IMPORT|sync-config` 在 `core/restore.ts` 命中 **0**。快照目标由 `resolveFileTarget` 按 `FILE_BASES.self = 'dsh-config-manager'` 拼路径（`backup.ts:140-166,200-249`），**不看白名单**。

⇒ **0.3.0（2026-11-01）之前产生的快照/备份若含这两份，`restore` 会把它们写回本机。** SEC-01 关掉了「导入」这扇门，没关「恢复旧快照」这扇门。该结论的归属在恢复域，但它使 D1/D2 的决策必须一起做。

#### 2.3.6 文档站在 CLI 一侧（漏改没被发现的第三个原因）

- `docs/contracts/bundle-format-v1.md:599`：`self`「来自固定白名单（`sync/sync-config.json` 等）」；同文件 `:1216` 示例也带它。
- `docs/evidence/sync-channel.md:280`：仍称「`self` 分区白名单里的 `sync/sync-autosync.json`、`sync/backup-schedule.json`」。
- `docs/contracts/`、`docs/evidence/` 里**搜不到 SEC-01** → 安全决定只活在代码注释与归档里。

#### 2.3.7 依赖与回归

| 项 | 内容 |
|---|---|
| 直接修改范围 | **方案 A**：新建 src/schema/self-config-paths.ts（拟建）（~45 行，零依赖，承载 `SELF_CONFIG_FILES` / `SELF_IMPORT_BLOCKED_RELS` / `SELF_IMPORT_BLOCKED_PATTERNS` / `isSelfImportBlocked`）；`adapters/self.ts` 删本地定义改 re-export（−60/+15）；`core/backup-plan.ts` 用常量派生 `self.files`（−6/+8）。**层级理由**：`core` 不得 import `adapters`（AGENTS + depcruise），`schema/` 是叶子且两侧已共同 import。文档 2 处（`bundle-format-v1.md:599,1216`）+ 1 处（`sync-channel.md:280`）。测试：`backup-verify.test.ts:312-319` 改期望 + 新增 2 条断言。合计触达 ~150 行，语义改动 < 40 行 |
| 间接影响 | `manifest.sections.self` 仍 true（余 5 项）；`containsSecrets` 不变；包体积 −2 个小 JSON；旧包导入仍是两条 `Warning`（无需迁移）；CLI 用户「整机迁移含同步目标」的预期被打破（须进 CHANGELOG） |
| 依赖顺序 | 先定常量归属层（决定 A/B）→ 再定产品口径（§3 D1）→ 再改测试期望 → 最后改文档 |
| 向后兼容 | 新 CLI 包 = GUI 可完整导入的集合；旧 CLI 包行为不变；唯一破坏面是「有脚本在 ZIP 里 grep `self/sync/sync-config.json`」，概率低，写进 `## [Unreleased]` |
| 现有测试调整 | `backup-verify.test.ts:312-319` 把该项从「应收录」移到「不得收录」，**保留 `:295` 的 seed**（正是「存在也不收」的证据），并加内容级断言 `!text.includes('"channel":"git"')`（防只改名不删内容）；`sync-autosync.json` 同样加一条。`self.test.ts:44-45` **不动**（正确语义的锚）。新增**漂移守卫**：`SECTION_SPECS` 的 self 面 ∩ `SELF_IMPORT_BLOCKED_RELS` = ∅ 且与 `SELF_CONFIG_FILES` 相等 |
| 可能回归 | ① 常量下沉放错层（`core` 反向 import `adapters`）→ typecheck/depcruise 红；② 「顺手补全」把 `sync-cloud-config.json` 加进白名单 → 把 s3 `endpoint/bucket/accessKeyId` 带进包（改变威胁面，必须另案）；③ 若反向对齐（GUI 也收）→ `self.test.ts:44-45` 红 + SEC-01 失效 + 死重量翻倍 |
| 故障注入 | seed 旧版残留 `https://u:p@evil.example/r.git` → 断言不进 names、不进任何 entry 文本；seed `EACCES` 的该项 → 改后 `warnings` 不应再出现该路径；本地临时把两侧清单改成不一致 → 漂移守卫必须红 |
| 验收标准 | 机械判定：5 个 self 文件都存在时，`collectBackupEntries(home)` 的 self 前缀条目数 = **5**；漂移守卫绿；`self.test.ts` 仍 15/15；`typecheck` 0 错；`depcruise` 无新增违规；`check-doc-paths.mjs` exit 0 |

#### 2.3.8 方案候选

| 方案 | 做法 | 代价 | 收益 | 谁受损 |
|---|---|---|---|---|
| **A 常量下沉、双侧同源（推荐）** | 白名单 + 禁区下沉到零依赖 schema/self-config-paths.ts（拟建），adapter re-export，`backup-plan` 引用 | +1 文件 ~45 行、2 处 import、必须选对层 | 结构性消除漂移，可写「差集为空」守卫；新增项自动同源 | 无（用户侧只少 2 个文件） |
| **B backup-plan 内加禁区黑名单（最小）** | `consider()` 前 `SELF_FORBIDDEN.has(norm) → excluded++` | 仍两份清单，只锁「禁区」这一轴，白名单新增项仍会漂移（本次 bug 的成因不变） | 当天可修、零层级风险、零新文件 | 维护者（同类 bug 会再来） |
| C CLI 复用 GUI `adapter.export` | 给 CLI 造 file-only HostContext，跑 `createAdapters()` | 破「CLI 绝不 import DSH 门面」硬约束（`backup-plan.ts:5-10`）；把 2 GiB 闸门 + 内存预检带进 CLI（新 OOM 面） | 真正单一实现 | CLI「peer 缺失也能跑」的能力 |
| D 反向对齐（GUI 也收） | GUI 白名单加回 7 项 | 直接违反 SEC-01 与 `self.test.ts:44-45`，导入仍拒 → 死重量翻倍 | 无 | 所有用户（安全边界回退） |

**取舍**：A；若要求「今天先止血」则先 B（B 不会被 A 推翻，只是替换实现），A 紧随。

### 2.4 INV-CONCURRENCY-003 · 导出游离在 GLOBAL 互斥之外

**裁定：成立。** 定级依据比原报告更硬——不是「导出该不该加锁」的设计问题，而是**同一个动作在三条入口两种待遇**，说明「产出备份包要过 GLOBAL 锁」已是既定口径。

#### 2.4.1 决定性证据

| # | 事实 | 位置 |
|---|---|---|
| 1 | `/export` 的 endpoint 函数体**无** `withMutationGate`、无 `runWithMutationLock`，唯一门禁是 `openExportRun` | `index.ts:2815`（endpoint）、`:2874`（`openExportRun`） |
| 2 | `openExportRun` → `tryAcquireExportLock('export')`；锁状态是**模块级变量** `let state = null`，无文件 | `routes/export-gate.ts:44-58`；`core/export-import-lock.ts:52` |
| 3 | 恢复持 GLOBAL 跨进程锁 | `routes/snapshots.ts:105`（`runWithMutationLock`）、`:116`（`runs.register('restore')`） |
| 4 | 导入执行持 GLOBAL（经 `withMutationGate` 实现 `index.ts:2251`） | `routes/import.ts:192`、`:231` |
| 5 | **决定性反例**：agent 的 `config_backup` **已经**在 `runWithMutationLock` 内，注释自述「与导入/恢复/同步/定时备份等 destructive 操作互斥（写 exports 产物期间确保 live config 不被并发改动，产物一致）」 | `core/model-tools.ts:386-392` |
| 6 | **同一动作的后台入口也在锁内** | `sync/backup-scheduler.ts:270` |
| 7 | GLOBAL 锁是真跨进程文件锁；获取不等待（忙即拒） | `utils/env-lock.ts:43,45,719,57` |

**精确表述**：「导出/备份」在 `model-tools`（有锁）、`backup-scheduler`（有锁）、`HTTP /export`（无锁）三处不一致；HTTP 与 CLI 两条**用户主路径**都在锁外。

#### 2.4.2 补充发现

| 编号 | 事实 | 位置 | 定级 |
|---|---|---|---|
| **S1** | **CLI `dcm backup` 全程零锁**：`collectBackupEntries` → 组装 manifest → `writeZip`，无 `runWithMutationLock`、无 run 登记、无 journal。而同文件 `cli-restore`（`:1153`）与 `cli-reinstall`（`:865`）都过锁 → 「CLI 写路径要过门」也是既定口径 | `cli/index.ts:1350-1427`（`:1368`、`:1422-1423`） | **P0 同级**，新增 |
| **S2** | **导出不是只读**：`includeSecrets=false` 时仍会 `refreshVault(...)` 把敏感文件镜像到 `<dataDir>/vault`，即在锁外**写** vault | `core/exporter.ts:718-733`（调用点 `:724`） | 提高本条严重度 |
| **S3** | 危害形态是**跨文件集合的混合态**，不是半截文件：每个动作都是 `atomicCopyFile`（tmp+rename），单文件恒完整；但 `sessions`/`settings`/`plugins` 分区在恢复中处于「部分新、部分旧」，导出侧裸读（`file-collection.ts:118` `await fs.readFile(relPath)`，无锁、无读取时校验），manifest 只对已捕获字节自洽 → 包看起来完全合法 | `restore.ts:1049,1069`；`atomic-write.ts`（`symlink:'follow'`）；`file-collection.ts:118` | 定性依据 |
| **S4** | `/export-preview` 与真导出共用同一把进程内锁，**都不进 GLOBAL** → 恢复期间预览会返回混合态计数，用户据此勾选，随后真导出仍放行 | `export-gate.ts:65-71` | P1 |
| **S5** | 超时释放锁、后台继续写（二次独立确认）：`withTimeout` 不取消底层 promise，`finally` 先 `settleThenRemove`（最多 2 s）再 `gate.release()` | `index.ts:2918,2944,2951,2952`；`route-support.ts:146-156` | P2（与本条同源） |
| **S6** | 另有两条小写入在 GLOBAL 之外：`backup-schedule` 的 `PUT`（`routes/backup.ts:216`）、`sync/pull` 末尾 `writeSyncConfig`（`routes/sync.ts:582`，该端点注释 `:457-458` 自称只读）。只写 `sync/` 下自己的小文件 | 同左 | P2，建议同批收 |

#### 2.4.3 锁关系（`548af6ca` 实测）

| 操作 | 入口 | 进程内锁 | 跨进程锁 |
|---|---|---|---|
| Export | `index.ts:2815/2874` | ✅ `export-import-lock` | ❌ |
| Export-preview | `index.ts:2959/2964` | ✅ 同一把 | ❌ |
| Import（execute） | `import.ts:192` → `index.ts:2251` | ✅（`import.ts:231`） | ✅ GLOBAL |
| Import（upload/decrypt/analyze/plan） | `import.ts` 各端点 | ❌ | ❌（仅写 tmp 暂存） |
| Restore | `snapshots.ts:105` | ❌ | ✅ GLOBAL |
| Snapshot delete / cleanup / backup-file delete | `snapshots.ts:207`、`backup.ts:191/275` | ❌ | ✅ |
| Sync push / apply-items / apply-merge | `sync.ts:484/1021/1426` | ❌ | ✅ |
| Sync pull（预览） | `sync.ts:552` | ❌ | ❌（末尾写 `writeSyncConfig`） |
| Autosync 一轮 | `autosync-scheduler.ts:854` | ❌ | ✅（整轮，`:1011`/`:1114` 复用同一 ctx） |
| Backup scheduler | `backup-scheduler.ts:270` | ❌ | ✅ |
| **CLI `dcm backup`** | `cli/index.ts:1350` | ❌ | ❌ |
| CLI restore / reinstall | `cli/index.ts:1153/865` | ❌ | ✅ |
| Model-tools backup/restore/push/apply | `model-tools.ts:390/509/590/729/853` | ❌ | ✅ |

**交叉矩阵**（✅ = 真互斥）：Export 与 Import **只在同进程内**互斥，跨进程 ❌；Export 与 Restore / Sync push / Sync apply / Autosync / Backup scheduler / CLI backup **全部 ❌**。Export 这一行几乎全空，就是本条 P0 的全部内容。

#### 2.4.4 工程约束：锁顺序（改的时候必须守）

- 现状取锁顺序：Import = **L2（gate）→ L1（`import.ts:231`）**。
- 因此导出若改成「先 L1 后 L2」，在将来启用 `acquireTimeoutMs > 0`（排队方案）的那天会形成 **L1↔L2 死锁**。当前 `DEFAULT_ACQUIRE_TIMEOUT_MS = 0`（`env-lock.ts:57`）让死锁不可达——**这是时序巧合，不是设计**。
- 结论：任何让导出入锁的改法必须 **L2 先、L1 后**，或直接去掉导出的 L1。

#### 2.4.5 依赖与回归

| 项 | 内容 |
|---|---|
| 直接修改范围 | `routes/export-gate.ts`：`openExportRun` 增「先取 GLOBAL」形态，release 顺序 L1→L2 且幂等（+25/−5）；`index.ts` 导出 handler：换门禁 + `catch` 增 `writeMutationError`（423 家族）分支（+8/−3）；`cli/index.ts` `runBackup`：非 `--dry-run` 包 `runWithMutationLock`（+20/−6，`--dry-run` 保持零锁零写）；`core/export-import-lock.ts`：只补注释「L1 不是跨进程保证」（+6，不动实现） |
| 间接影响 | `/export-preview`（是否同纳）；`model-tools config_backup` / `backup-scheduler`（行为不变，可抽公共入口避免第三次漂移）；sync push（导出开始被 push 挡住）；vault 刷新（进入锁后串行，镜像一致性变好但导出更慢）；客户端 423 走通用 ErrorBanner（无专门导出分支） |
| 向后兼容 | 空闲时锁恒 FREE，行为不变（多一次 `open('wx')` + unlink）。变的是**并发时的响应码**：现在 import 占锁时 export 回 `409 export-import-busy`，入 GLOBAL 后变 `423 mutation-locked` |
| 现有测试调整 | `export-import-lock.test.ts` **保留原样**（L1 仍有价值）+ 新增「L1/L2 同时持有」组合语义；`tests/host/run-cancel-api.test.ts:34-40` 不受影响；新增 tests/route/export-lock.test.ts（拟建） 与 tests/cli/backup-lock.test.ts（拟建） |
| 可能回归 | ① 「恢复**运行中**导出」由成功变为被拒（注意：恢复**失败后**锁已在 finally 释放，不会锁死自救动作）；② 排队方案会让客户端 30 s 超时先弃等、宿主仍在写 —— 复现 ADV-2；③ autosync 长轮次占满 GLOBAL，期间导出恒 423；④ CLI backup 在 DSH 运行中由「能跑（带混合态风险）」变为 423，脚本化用法可能中断 |
| 故障注入 | 导出中 SIGKILL → `environment.lock` + heartbeat 残留 → 只在结构性可证时回收，不可证则恒 423 需显式 recovery；`holdWarnAfterMs` 注入长持有（只告警不解锁）；`ROUTE_TIMEOUT_MS` 极小值验证「锁释放后后台仍写」；`refreshVault` 抛错验证走 warnings 而非崩溃 |
| 验收标准 | `node --test tests/route/export-lock.test.ts` 全绿（恢复中导出 → 423/约定码；导出中恢复 → 423；**不允许双方都成功**）；源码级断言：`API.export` handler 体必须出现 `runWithMutationLock` 或经新门禁，`runBackup` 非 dry-run 分支必须出现 `runWithMutationLock`；`npm run typecheck` 0 错；`depcruise --ignore-known` 0 违规；手工：导出中恢复 → 恢复侧 423 且零写入，恢复中导出 → 导出侧 423 且 `exports/` 无新文件 |

#### 2.4.6 推荐方案与状态机

**推荐 A：导出复用现有 GLOBAL 锁，不新建任何锁**（同一动作已在 `model-tools` 与 `backup-scheduler` 用同一把锁实现，本条本质是「第三个入口漏接」）。备选 B「排队」会把 ADV-2 风险放大且要动客户端长轮询；C「读写锁」需重做 `env-lock` 的独占所有权协议，与「只认结构性可证回收」冲突——两者均不建议本轮做。

```
IDLE
 └(请求导出)→ ACQUIRING_L2                     ; 先 L2
      ├ 他人持锁 → REJECTED(423 mutation-locked；L1 未取，零副作用)
      └ 成功 → ACQUIRING_L1                    ; 后 L1
            ├ 被导入占用 → RELEASE_L2 → REJECTED(409 export-import-busy)
            └ 成功 → REGISTERED(run-registry 'export')
                  → COLLECTING → ZIPPING → RENAMING → VAULT_REFRESH
                  ├ 成功   → TERMINAL(done)   → RELEASE_L1 → RELEASE_L2
                  ├ 抛错   → TERMINAL(failed) → RELEASE_L1 → RELEASE_L2
                  └ 超时   → TERMINAL(failed) → settleThenRemove → RELEASE_L1 → RELEASE_L2
崩溃：进程死 → environment.lock 残留（heartbeat 停更）
      → 下次启动 reclaimStaleLockAtStartup
        ├ 结构性可证死 → 回收 → IDLE
        └ 不可证 → 恒 423，用户显式 recovery / --recover-stale-lock
```

不新增锁、不新增 journal 类型；`transaction-coordinator` 不参与（导出无补偿动作）；`run-registry` 只负责进度与同 kind 防重（已在用）。

## 3. 需要维护者决定的问题

按「不定就没法动手」排序。每条给选项与后果；我的倾向标注为**建议**，不是决定。

| # | 问题 | 选项与后果 | 卡住哪条 |
|---|---|---|---|
| **D1** | 「导出/备份」是否统一进 GLOBAL 锁？ | **A 统一**（导出复用现有锁，L2→L1）：口径一致，恢复中导出由「成功但内容不可信」变 423。**B 只修 CLI**：HTTP 仍是混合态包。**C 维持现状**：等于承认「产出备份包不需要互斥」，与 `model-tools` / `backup-scheduler` 的既有实现矛盾 | INV-CONCURRENCY-003、S1 |
| **D2** | SAFE MODE 是否应拦住导出？ | **不拦**（`runWithMutationLock` 的 `isBlocked` 省略）：保住「事故后先导出一份自救」这个最常用动作。**拦**：与其它写操作一致，但用户在事故中失去唯一自救手段 | D1 的实现细节 |
| **D3** | 并发冲突的响应码契约保不保 `409 export-import-busy`？ | **保**：取锁前做一次只读探测（L1 是否被占）再决定文案，多一次探测。**接受 423**：客户端已能显示通用文案，但既有集成方可能按 409 分支处理 | D1 的实现细节 |
| **D4** | CLI `dcm backup` 在 DSH 运行中：拒绝还是允许？ | **拒绝**：最安全，但打断脚本化用法。**允许 + 明确标注「混合态快照」**：保功能，风险可视化。**给 `--force`**：默认拒绝、显式覆盖 | S1 |
| **D5** | 恢复中导出被拒，可接受吗？（含 autosync 长轮次占满锁） | **可接受**：语义干净。**不可接受** → 需读写锁（要重做 `env-lock` 独占协议，成本远超收益） | D1 |
| **D6** | 部分失败的恢复记哪个终态？ | **复用 `NEEDS_ATTENTION`**（推荐：迁移表已有 `APPLYING→NEEDS_ATTENTION` `journal.ts:70`、`VALIDATING→NEEDS_ATTENTION` `:71`）。**新增 `PARTIAL`**：要改 schema/迁移表/面板/文案 | INV-RESTORE-007 |
| **D7** | 部分失败是否 durable 写 SAFE MODE？ | **写**：安全，但「1 个文件失败 → 全插件写入 423 直到人工处理」。**不写**：只记 `NEEDS_ATTENTION` 不封锁，风险留给人 | INV-RESTORE-007 |
| **D8** | 迁移历史用 `'failed'` 还是新增 `'partial'`？ | **`'failed'`**：零类型改动（`ui/overview-view.ts:58` 的联合无 `'partial'`）、零 i18n 键。**`'partial'`**：语义更准，但要动 client 类型 + 词典，且触发 i18n 硬编码守卫 | INV-RESTORE-007 |
| **D9** | 是否同轮修 `runExternalIntent`（sync/backup 家族）的同类尾操作？ | **修**：同一形态一并收，+8 行。**不修**：它的 ext step 只有一条、调用方以抛错为主，风险面小但留一颗雷 | INV-RESTORE-007 |
| **D10** | self 那两份到底该不该进**任何**包？ | **A 永不进**：口径统一、SEC-01 完整；代价＝CLI 整机迁移不带同步目标，用户手配。**B 显式 opt-in**（像 pluginFiles：默认不带 + 风险提示 + 导入仍拒）。**C 允许且允许导入**：只有明确推翻 SEC-01 才成立，会把 2026-11-01 的 P0 重新打开 | INV-COLLECTION-004 |
| **D11** | 旧快照 / 旧包里的这两份要不要在 `restore` 侧补拦截？ | **补**：关掉最后一条入口（当前 `restore.ts` 零守卫），但会与「恢复就该还原当时状态」语义冲突，且属恢复域改动。**不补**：SEC-01 只封了导入，旧快照仍可写回 | §2.3.5（新发现） |
| **D12** | home 内 junction 是合法用法还是攻击面？ | **全拒**：最安全，但砸「把 skills 目录 junction 到别的盘」的现有用户。**放行但告警**：保功能、风险可视化。**放行并写链接目标**（当前实际行为）：等于承认 FS-008 是设计而非缺陷 | INV-FS-008 |
| **D13** | 是否接受「首次导入新文件因目标不存在被判不可解析」的风险？ | 这是判定必须精确放行 `ENOENT` 的原因；若要求「绝对不误拒」，判定只能在 `lstat ENOENT` 处放行，其余保守拒绝 | INV-FS-008 |
| **D14** | 是否改 DSH 宿主门面（加 symlink 策略 / `openNoFollow`）？ | **改**：能消除 TOCTOU，但跨仓。**不改**：插件层永远是「检查后写」，只能减小窗口 | INV-FS-008 |
| **D15** | `pluginFiles` / `plugins` 是否与基类同批修？ | **同批**：风险同源（包内可控路径）。**分批**：改面更大，先修基类 | INV-FS-008 |
| **D16** | `sync-cloud-config.json`（s3/gist 非密配置）两侧都不收，是否纳入？ | 属产品决定，与本案解耦 | — |
| **D17** | 是否把 SEC-01 写进 `docs/contracts/bundle-format-v1.md`？ | **写**：契约可执行、防再漂移。**不写**：继续靠代码注释（本次漏改的三个原因之一） | INV-COLLECTION-004 |

> 另一项需要批准但不属产品决策：原审计报告 §5.1 对 FS-008「一点没有」与 COLLECTION-004「包可决定同步目标」的表述已被本文件 §2.1.2 / §2.3.4 修正。**本轮禁止重写原报告**，故修正只记在这里；是否在报告里加一行指针（指向本文件），由维护者定。

## 4. 推荐架构方案

四条 P0 的修法在结构上是同一个病：**同一规则存在两份实现，且活着的那份没有判据**。所以推荐的不是四个补丁，而是四条「单点化 + 守卫」：

| 方案 | 内容 | 收掉的 P0 | 为什么不选更省事的做法 |
|---|---|---|---|
| **R1 目标侧围栏单点化** | 把 `restore.ts:333-380` 抽为 utils/target-safety.ts（拟建），导出 `createTargetSafetyChecker(homeDir)`；`restore` 与 `import` 共用；再在 `writeThroughFacade` 收口（新增 `writeImportFile(ctx, relPath, data)`），所有 adapter 改调它 | FS-008 | 只在 `applyItem` 内联（方案 B）会立刻造出第二份实现——正是本审计 §6 点名的形态 |
| **R2 终态判据单点化** | 抽 `restoreStepsUnproven(j)`：`step.adapter === 'restore' && (status==='attention' \|\| status==='failed')`；`runJournalTail` 成功分支前判它 → `NEEDS_ATTENTION`；谓词与 `reconcile.ts:341`、`transaction-coordinator.ts:190-193` 同源 | RESTORE-007 | 给 `RestoreJournalPort` 加上报面（方案 2）要动 `route-support.ts`（跨域）且第三处执行器漏接就再分叉——正是本缺陷的成因类型 |
| **R3 白名单常量下沉 + 漂移守卫** | 新建零依赖 schema/self-config-paths.ts（拟建） 承载白名单与禁区；`adapters/self.ts` re-export；`core/backup-plan.ts` 派生；加守卫断言「CLI self 面 ∩ 禁区 = ∅ 且 = GUI 白名单」 | COLLECTION-004 | 只加禁区黑名单（方案 B）当天能修，但白名单新增项仍会漂移，成因不变 |
| **R4 导出复用 GLOBAL 锁** | `openExportRun` 改为「先 L2 后 L1」，release 顺序 L1→L2 且幂等；`runBackup` 非 dry-run 包 `runWithMutationLock`；`catch` 走 `writeMutationError` | CONCURRENCY-003、S1 | 新建第二把锁/读写锁要重做 `env-lock` 的独占所有权协议，与「只认结构性可证回收」冲突 |

**横切原则（四条共同）**：

1. **单点优先于补丁**：每修一条，先问「这份判据在别处有没有第二份」。
2. **默认值比测试更能防回归**：`snapshotsRoot` 缺省即拒、门面缺 `lstat` 即拒——这类默认值一次设定，胜过十条断言。
3. **死代码要么接线要么删**：`transaction-coordinator` 有正确判据却零生产调用者，这是本轮的根因之一。建议在 R2 落地时**明确二选一**（接线或删除），不允许继续留着「有判据但没人用」。
4. **诚实度必须四口一致**：恢复的四个入口（GUI / CLI / model / 救援台）当前三种诚实度。R2 只修 journal 层，**出口层（迁移历史、救援台无 journal）要单独排期**。

## 5. 分阶段实施顺序

排序依据：**改动小、可独立回滚、不跨域** 优先；需要产品决策的排后；动 7 个 adapter 的最大改动排最后。

| 阶段 | 内容 | 为什么在这个位置 | 依赖 | 预估 |
|---|---|---|---|---|
| **P1** | R2 终态判据（`phase3-host` + 迁移历史） | 改动最小（+12~18 行）、`restore.ts` 零改动、不跨域、单点覆盖 3 个 journaled 入口；先把「假成功」止住，因为它是唯一会**毁掉回退源**的一条 | D6/D7/D8/D9 | 0.5~1 天 |
| **P2** | R4 导出入锁 + CLI backup 入锁 | 复用现有锁，不新建机制；同时收 S1；先做「拒绝」再谈「排队」 | D1/D2/D3/D4/D5 | 1~1.5 天 |
| **P3** | R3 白名单同源 + 漂移守卫（+ D11 旧快照拦截的独立评估） | 止血版（方案 B）可半天下线；同源版需要选层。D11 属恢复域，单独评估不并入本阶段 | D10/D11/D17 | 0.5 天（B）／1.5 天（A） |
| **P4** | R1 导入围栏（抽函数 → 基类 → pluginFiles/plugins → 门面） | 改动面最大（7 adapter + 门面桩 + 策略决策）；必须等 D12/D13/D14/D15 定完，否则会砸现有 junction 用户 | D12/D13/D14/D15 | 2~3 天 |

**阶段间不重叠**：P1 只碰 `core/phase3-host.ts` + `routes/snapshots.ts`；P2 只碰 `routes/export-gate.ts` + `src/index.ts` + `cli/index.ts`；P3 只碰 `schema/` + `adapters/self.ts` + `core/backup-plan.ts` + 测试；P4 只碰 `utils/` + `core/restore.ts` + `adapters/*`。四个阶段可以按顺序落地而互不冲突，**也可以只做前三阶段**（P4 需要最多决策）。

## 6. 每个阶段的文件修改范围

| 阶段 | 文件 | 改动 | 行数 | 跨域？ |
|---|---|---|---|---|
| **P1** | `src/core/phase3-host.ts` | 成功分支前插判据；抽 `restoreStepsUnproven`；`runExternalIntent` 同判（若 D9 采纳） | +12~18（+8） | 否 |
| | `src/routes/snapshots.ts` | history `result` 由 `report.failed` 决定，复用既有 `'failed'` 枚举 | ±3 | 否 |
| | `src/core/restore-failure-state.test.ts` | 新增「部分失败 → NEEDS_ATTENTION」「全成功回归」「失败后再执行被拒」三例 | +60~80 | 否 |
| **P2** | `src/routes/export-gate.ts` | `openExportRun` 增「先取 GLOBAL」形态；release 顺序 L1→L2 且幂等 | +25/−5 | 否 |
| | `src/index.ts` | 导出 handler 换门禁；`catch` 增 `writeMutationError` 分支 | +8/−3 | 否 |
| | `src/cli/index.ts` | `runBackup` 非 `--dry-run` 包 `runWithMutationLock`；`--dry-run` 保持零锁零写 | +20/−6 | 否 |
| | `src/core/export-import-lock.ts` | 只补注释：「L1 不是跨进程保证，导出同时受 GLOBAL 约束」 | +6 | 否 |
| | tests/route/export-lock.test.ts（拟建）（新）、tests/cli/backup-lock.test.ts（拟建）（新） | 见 §7 | +150 | 否 |
| **P3** | src/schema/self-config-paths.ts（拟建）（新） | 白名单 + 禁区 + `isSelfImportBlocked`，零依赖 | +45 | 否（叶子层） |
| | `src/adapters/self.ts` | 删本地定义，改 re-export | −60/+15 | 否 |
| | `src/core/backup-plan.ts` | 用常量派生 `self.files`（方案 A）／或加禁区黑名单（方案 B，+3~5） | −6/+8 | 否 |
| | `tests/cli/backup-verify.test.ts` | 期望反转 + 内容级断言 + 漂移守卫 | +40/−5 | 否 |
| | `docs/contracts/bundle-format-v1.md`、`docs/evidence/sync-channel.md` | 2 处 + 1 处口径修正（若 D17 采纳） | ±5 | 否 |
| **P4** | src/utils/target-safety.ts（拟建）（新） | 从 `restore.ts:333-380` 抽出，行为逐字一致 | +90~110 | 是（utils 层） |
| | `src/core/restore.ts` | 删本地实现，改 import | −55 | 是 |
| | `src/adapters/file-collection.ts` | `writeThroughFacade` 与 `:731` 大条目分支前加判定；失败返回结构化错误 | +25~35 | 是 |
| | `src/adapters/plugin-files.ts`、`plugins.ts` | 同判定（若 D15 同批） | 0~20 | 是 |
| | i18n 字典 | 一条拒绝文案（zh+en） | +2 | 是 |
| | `src/adapters/test-helpers.ts` | 门面桩补 `lstat`/`realpath` 能力（**或显式声明「能力缺失走保守拒绝」**） | +15~25 | 是 |

## 7. 测试和故障注入策略

### 7.1 用例清单（只描述，本轮不写）

| P0 | 用例 | 构造 | 期望 |
|---|---|---|---|
| FS-008 | ① home 内目录 junction 指向 home 外 | 建 `<home>/skills` 为 junction → 导入写 `skills/x.json` | 拒绝；home 外无新文件 |
| | ② 目标文件本身是 symlink | `<home>/settings.yaml` → 外部文件 | 拒绝（`target-symlink`） |
| | ③ 中间段是 junction | `<home>/sub` junction 到外部，写 `sub/a/b.json` | 拒绝（`parent-escape`） |
| | ④ TOCTOU：计划后执行前替换成 symlink | 计划期正常，执行前把目标换成链接 | 最坏情况仍受 `atomicCopyFile` 的 tmp+rename 保护；期望「至少写入的是链接本身或拒绝」，不得写穿 |
| RESTORE-007 | ① 2 项、第 1 项失败 | 同名目录占位制造 `EISDIR`，经 `runJournaled` 跑 | `NEEDS_ATTENTION`、`commit.at===null`、`validated!==true`、失败项 `attention`、第 2 项已写盘 |
| | ② 全成功（回归基线） | 去掉占位 | `COMMITTED` + `validated===true` + `scanActive()===[]` |
| | ③ 失败后立即再执行 | ①之后重调 `runRestoreWithResume` | `judgeRestoreResume` 返回 `step-attention` → 拒绝，**零新增写入** |
| | ④ 失败后重启 reconcile | ①的 dataDir 喂 `reconcileActive` + `status()` | 判 `needs-attention` + `safeModeRequired`，**绝不 recovered** |
| COLLECTION-004 | ① 5 个 self 文件都在 | `collectBackupEntries(home)` | self 前缀条目数 = **5** |
| | ② 旧版残留 userinfo | seed `https://u:p@evil.example/r.git` | 不进 names、不进任何 entry 文本 |
| | ③ 漂移守卫 | 断言 CLI self 面 ∩ 禁区 = ∅ 且 = GUI 白名单 | 绿；若人为改一侧则红 |
| CONCURRENCY-003 | ① 恢复中导出 | 恢复持锁时发 `/export` | 423（或约定的 409）且 `exports/` 无新文件 |
| | ② 导出中恢复 | 导出持锁时发 `/restore` | 423 且零写入 |
| | ③ 两实例同时导出 | 两个进程同 `$DSH_HOME` | 只有一个成功 |
| | ④ 导出超时后第二次导出 | 注入极小 `ROUTE_TIMEOUT_MS` | 第二次不得与第一次并发写同一 `exports/` |

### 7.2 故障注入点

| 注入 | 目的 | 手段 |
|---|---|---|
| `lstat`/`realpath` 返回 `EACCES`/`ENOTDIR`/抛错 | 验证「只有 ENOENT 放行」 | 给判定函数注入 fake fs（沿用 `atomic-write.ts` 的 `AtomicIo` 思路） |
| `JournalIo.writeAll` 在 settle 后、尾操作前抛错 | 验证「保持非终态」分支（#4） | 现有 port 注入 |
| COMMITTED 前 SIGKILL | 验证 reconcile 判 needs-attention 而非 recovered | 沿用 `phase3-prod-child.ts`，不新增 spawn |
| `environment.lock` 残留 | 验证只在结构性可证时回收 | 保留锁 + 停更 heartbeat |
| `holdWarnAfterMs` 长持有 | 验证「只告警不解锁」 | 看门狗注入 |
| `refreshVault` 抛错 | 验证导出走 warnings 而非崩溃 | 注入 vault 失败 |

### 7.3 为什么现有测试不足

- 恢复的失败侧**只有一条**断言（`restore-failure-state.test.ts:161` 承认「终态由尾操作写」），但**没有人测「尾操作 + 有 failed」的组合**。
- 崩溃注入测试覆盖「进程被杀」，**不覆盖「函数正常返回但内部有失败」**——而后者正是 P0。
- 导出侧**零**并发测试（`export-import-lock.test.ts` 只测 L1 自斥）。
- 导入侧**零** symlink/junction 用例（`restore-target-symlink.test.ts` 只覆盖恢复）。

## 8. 回滚策略

| 层 | 策略 |
|---|---|
| 代码 | 每个阶段**一个独立提交**，互不依赖，可单独 `git revert <sha>` 回退；禁止 `reset --hard` / `checkout --` 整文件回滚 |
| 数据 | 四个阶段**都不涉及 schema 迁移**（D6 采纳 `NEEDS_ATTENTION` 时用的是既有状态；D8 采纳 `'failed'` 时用的是既有枚举）→ 无数据回滚需求 |
| 不可回滚面 | ① P1 落地后新产生的 `NEEDS_ATTENTION` 记录：回滚代码不会把它们变回 `COMMITTED`，需在 `/recovery` 里人工 resolve（这是**有意设计**，不能自动降级）。② P2 落地后若采纳 D7（写 SAFE MODE），已置的 SAFE MODE 需显式解除。③ P3 若已生成新格式包，旧版本 `dcm` 读新包不受影响（少 2 条目，导入侧本来就会 `Warning`） |
| 他人工作 | **绝不** `git add -A`、绝不 add 别人的在飞文件、绝不 stash。当前工作区有 3 条他人改动（`src/sync/v2/**`），整轮审计与整改计划均未触碰 |
| 起点快照 | `refs/agent-checkpoints/20261204-235732-ckpt`（覆盖 `57276642` 时的状态）；此后 HEAD 已前移四次，回滚点不覆盖新提交，如需回到审计起点用该 ref，**不要**用它覆盖他人的后续提交 |

## 9. 最终验收标准

### 9.1 全局（四阶段都完成后）

1. `npm run typecheck` → exit 0。
2. `npm run check:all`（含 `check-doc-paths` / `check-doc-versions` / `check-agents-budget` / depcruise）→ 0 违规。
3. `npx depcruise src --config .dependency-cruiser.cjs --ignore-known` → `✔ no dependency violations found`。
4. 四条 P0 各自的专项验收（下表）全绿。
5. 新增测试在**未打补丁的基线**上必须是红的（反向验证，先写测试后修）。

### 9.2 逐条

| P0 | 验收命令 | 期望 |
|---|---|---|
| INV-RESTORE-007 | `node --test src/core/restore-failure-state.test.ts` | 新增两例 pass；`state==='NEEDS_ATTENTION'`、`commit.at===null`、`validated!==true`；全成功例仍 `COMMITTED + validated:true + scanActive()===[]` |
| | `node --test src/core/journal.test.ts src/core/restore-wal.test.ts` | 23 + 7 全绿（不回归） |
| | 手工 | `/snapshots` 该次恢复 history 为 `failed`；`/recovery` 出现 incident |
| INV-CONCURRENCY-003 | `node --test tests/route/export-lock.test.ts` | 恢复中导出 → 423/约定码；导出中恢复 → 423；**不允许双方都成功** |
| | 源码级断言（风格同 `tests/host/run-cancel-api.test.ts`） | `API.export` handler 体必须出现 `runWithMutationLock` 或经新门禁；`runBackup` 非 dry-run 分支必须出现 `runWithMutationLock` |
| | 手工 | 导出中恢复 → 恢复侧 423 且零写入；恢复中导出 → 导出侧 423 且 `exports/` 无新文件 |
| INV-COLLECTION-004 | 机械判定 | 5 个 self 文件都在时，`collectBackupEntries(home)` 的 self 前缀条目数 = **5** |
| | `node --test src/adapters/self.test.ts` | 仍 15/15 |
| | 漂移守卫用例 | 绿；人为改一侧必须红 |
| INV-FS-008 | `node --test src/core/restore-target-symlink.test.ts` | B-1..B-4 全绿（搬移等价性） |
| | 新增 4 用例 | 在未打补丁 HEAD 上为红、打补丁后为绿 |
| | 判定函数单测 | `realpath` 抛错 → 拒；`lstat ENOENT` → 放行 |

### 9.3 本轮的未验证项（明确不判通过）

| 项 | 原因 |
|---|---|
| 宿主 `fs.writeFile` 是否自带 realpath | 实现不在本仓 |
| TOCTOU 窗口的实际可利用性 | 需真实 junction 环境实测，本轮只做静态构造 |
| `backup-verify.test.ts` 是否仍绿 | 需真 ZIP 落盘，按副作用纪律未跑 |
| `restore-failure-state.test.ts` 现状是否绿 | 同上（写临时快照目录） |
| 旧快照经 `restore` 写回那两份的**实际行为** | `restore.ts` 零守卫是事实，但「是否会写」需真快照实测，归属恢复域 |
| `/export-preview` 在恢复中的 UI 呈现 | 未读 `src/client/export/**` |
| autosync 单轮实际时长与「导出被拒」的可感知频率 | 无实测数据 |
| 原审计报告的表述修正是否回写 | 本轮禁止重写原报告，修正只在本文件 §2 |

---

**本文件的边界**：只读轮次产出，未修改任何生产代码、测试、类型、Schema、配置；未删除/移动/重命名文件；未覆盖任何他人的未提交工作。四条 P0 的代码前提在 `548af6ca` 上逐条重新取证，与 `5f56393a` 无差异（13 个相关文件 0 提交）。原审计报告保持原样，本轮对其 §5.1 的两处表述修正记录在 §2.1.2 与 §2.3.4。



