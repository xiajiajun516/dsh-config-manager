# P0 架构不变量 · 最终整改计划（2026-12-05）

> **本轮只读**：未修改生产代码、测试、类型、Schema、配置；未删/移/重命名文件；未改或清理 Git 工作区；未切换分支；未覆盖任何他人文档。
> **文档落位冲突（按 AGENTS.md §0 声明）**：本轮任务书 §10 禁止「覆盖现有文档」，但 §8 指定的输出路径 `docs/architecture/p0-remediation-plan.md` 正是上一轮由本团队创建的产出物。**裁决**：按其 14 章结构重写该文件（属更新自己的产出），旧版完整保留在 git 历史 `ce80ca8b`；`docs/architecture/` 其余文档、审计报告、contracts 一律未动。
> **取证基线**：`ce80ca8b`（分支 `main`，工作区干净）。行号以该提交为准。

---

## 1. Executive Summary

### 1.1 结论提要

| 问题 | 结论 |
|---|---|
| 4 个 P0 是否仍成立 | **全部成立**（代码面零漂移，见 §2.3） |
| 是否发现新 P0 | **2 条新候选**：CLI `dcm backup` 全程零锁；`restore` 侧对 SEC-01 零守卫（旧快照可写回）。另 **1 条「原以为新、实测不是」**的否定性发现：sync 2.0 复用了带围栏的执行器，未引入裸写路径（见 §6.4） |
| 原审计需修正处 | 3 处：FS-008 的「一点围栏都没有」过强；RESTORE-007 的「已有同形态已修版本」定位错（真正判据在死代码里）；COLLECTION-004 的影响句「包可决定同步目标」被反证（导入双重拦截，攻击链不可达） |
| 维护者决策可转化的 | D1、D2、D4、D6、D7、D8、D12、D14、D15、D17 全部可转技术约束（§3.2）；**3 处仍有歧义**（§3.3、§14） |
| 建议首先实施 | **Phase 1 = INV-FS-008**（理由见 §8.2：D12 是唯一「必须拒绝」的硬边界，且是唯一会把数据写到 home 之外的问题） |
| 必须单独立项 | **D14 宿主门面改造**（跨仓，不进本轮）；另 5 项见 §13 |

### 1.2 一句话总判断

四条的根因是**同一个形态重复四次**：同一条规则存在两份实现，且活着的那份没有判据（路径围栏只在恢复侧、终态判据在死代码里、白名单在两侧各一份、锁在三个入口两种待遇）。所以整改不是四个补丁，而是四条「单点化 + 守卫」；不先做单点化，补完第四个补丁时第一个已经漂走了。

---

## 2. Git Baseline Verification（Phase 0）

### 2.1 当前状态

| 项 | 值 |
|---|---|
| HEAD | `ce80ca8b`（`checkpoint: P0 二次验证与整改计划（4 条成立，审计 2 处表述修正）`） |
| 分支 | `main` |
| 工作区 | **干净**（`git status --porcelain` 0 条） |
| 其他本地分支 | `rescue/merged` `c2328b87`、`rescue/pr15` `d6e36bdc`、`rescue/pr17` `7c0e92e2`、`rescue/pr18` `558d82a4`、`w3b-ratchet` `436a2691` |
| 远端 | `origin/main` = `cffa02b1`；另有大量 `remotes/pr/*`（历史 PR 快照） |
| 原审计基线 | `5f56393a` |
| 审计报告提交 | `e0828431` |

### 2.2 基线差异

`5f56393a..ce80ca8b` 共 5 笔提交，全部属另一条 **Sync 2.0** 线：

| 提交 | 内容 |
|---|---|
| `0979d648` | D4 进度/日志产出 + 冲突三方对比（未跑验证，移交新团队） |
| `93e08908` | 三方对比样式 + SCV-12 测试改写（未跑验证） |
| `548af6ca` | typecheck 归零 — 冲突三方对比文案改走局部 `t(SyncKey)` |
| `5ad54a69` | D4 分区进度契约 + 四条例用测试 |
| `ce80ca8b` | 本团队的 P0 整改计划（前一版） |

### 2.3 原审计涉及的代码是否变化

对 13 个 P0 相关文件逐个 `git log 548af6ca..HEAD -- <file>` 与 `5f56393a..HEAD -- <file>`，**全部 0 次提交**：

`src/adapters/file-collection.ts`、`src/core/restore.ts`、`src/core/phase3-host.ts`、`src/core/journal.ts`、`src/core/backup.ts`、`src/core/backup-plan.ts`、`src/adapters/self.ts`、`src/cli/index.ts`、`src/cli/actions.ts`、`src/index.ts`、`src/core/export-import-lock.ts`、`src/routes/snapshots.ts`、`src/routes/export-gate.ts`

**结论**：原审计的四条 P0 代码前提**未变化**，结论语义不受基线前移影响；仅行号需以 `ce80ca8b` 为准。

### 2.4 未完成的开发工作（影响整改落点）

- **Sync 2.0 在飞**：src/sync/v2 已有 **122 个文件**（src/sync 全量 全量 297 个）；最近 10 笔提交里 src/sync/v2 占 21 个文件条目。属 D3/D4 阶段，仍在推进。
- **对 P0 的影响（实测，不是推测）**：v2 的恢复执行器 `src/sync/v2/engine/host-restore.ts:30` **复用** `executeRestorePlan` 与 `makeRestoreExecutor`（来自 `routes/route-support.ts`），因此**继承**计划期的 `assertPlanTargetsSafe` 围栏；其锁来自 `routes/sync-v2.ts:467` 的 `withMutationGate('sync-v2-restore', …)`，**已在 GLOBAL 锁内**。
- **推论**：sync 2.0 **没有**引入未围栏的写盘入口。**但**这也意味着：整改若把围栏加在 v1 的调用点而不是共享执行器上，v2 会绕过。落点必须是 `executeRestorePlan` / `makeRestoreExecutor` / `file-collection.writeThroughFacade` 这三处共享面。
- 另：`host-restore.ts:168-172` 的 `writeHomeFileForTest` 是**测试专用便利函数**（注释明写「不参与生产」），不计入生产写入口。
- `host-restore.ts:86` 的 rollback 经 `options.fs.writeFile` 回写旧字节，**无写前复查** → 与 INV-FS-009 同类（TOCTOU），不是新洞。

---

## 3. Confirmed Product Decisions

### 3.1 维护者已确认的决策（原样保留，不重开讨论）

| 决策 | 维护者决定 | 对应原问题 |
|---|---|---|
| D1 | **统一进入** | 导出/备份是否统一进 GLOBAL 锁 |
| D2 | **允许导出** | SAFE MODE 是否拦导出 |
| D4 | **默认拒绝** | CLI `dcm backup` 在 DSH 运行时 |
| D6 | **`NEEDS_ATTENTION`** | 部分失败的终态 |
| D7 | **暂不自动触发** | 部分失败是否自动写 SAFE MODE |
| D8 | **`failed`** | 迁移历史的 result 取值 |
| D9 | **独立判据，同批评估** | `runExternalIntent` 同类尾操作 |
| D10 | **永不默认收录** | self 两份是否进包 |
| D12 | **默认拒绝越界目标** | home 内 junction / 越界写 |
| D14 | **单独立项** | 宿主门面改造 |
| D15 | **同批纳入审计，分批接入** | `pluginFiles` / `plugins` |
| D17 | **写入** | SEC-01 写进契约文档 |

### 3.2 决策 → 技术约束（逐条落到模块/接口/状态/文件/测试）

| 决策 | 技术约束 | 落点 | 影响的接口 / 状态 / 测试 |
|---|---|---|---|
| **D1 统一进入** | 所有「产包」与「写 home」的入口必须经 `runWithMutationLock`；**不新建第二把锁**；取锁顺序 **L2 → L1**（导出必须 L2 先，否则将来启用排队即 L1↔L2 死锁） | `routes/export-gate.ts`、`src/index.ts`(导出 handler)、`cli/index.ts`(`runBackup`) | 接口：`openExportRun` 签名扩为「含 GLOBAL」；状态：复用 `run-registry` 的 `export` kind；测试：tests/route/export-lock.test.ts（拟建） + tests/cli/backup-lock.test.ts（拟建）（均拟建） |
| **D2 允许导出** | `runWithMutationLock` 的 `isBlocked` **省略**：导出只受互斥约束，不受 SAFE MODE 阻断 | `routes/export-gate.ts` 的取锁调用 | 不改变 423 家族映射；测试需断言「SAFE MODE 下导出仍成功」 |
| **D4 默认拒绝** | `dcm backup` 在 DSH 运行时**默认拒绝**；`--dry-run` 保持零锁零写 | `cli/index.ts:1350-1427` | 新增拒绝码与文案；CLI 退出码语义（拒绝 ≠ 失败，需定） |
| **D6 `NEEDS_ATTENTION`** | 部分失败 → 复用既有迁移（`journal.ts:70` `APPLYING→NEEDS_ATTENTION`、`:71` `VALIDATING→NEEDS_ATTENTION`），**不新增状态** | `core/phase3-host.ts` 尾操作 | 状态机零扩展；`reconcile.ts:252-262` 对 terminal 只规整，不需改 |
| **D7 暂不自动触发** | 例外：**不写 SAFE MODE**，只记 `NEEDS_ATTENTION`；留出 hook 但本轮不启用 | 同上 | 不引入「1 文件失败锁死全插件」的副作用 |
| **D8 `failed`** | 迁移历史 `result='failed'`，**不新增 `'partial'`** | `routes/snapshots.ts:152-164` | 零类型改动（`ui/overview-view.ts:58` 的联合已含 `failed`）、零 i18n 键 |
| **D9 独立判据** | `runExternalIntent` 用它**自己的** ext-step 判据，**不复用** restore 的 `adapter==='restore'` 判据；同批评估是否修 | `core/phase3-host.ts:634-651` | 两个判据各自单点；评估结论决定是否本批落地 |
| **D10 永不默认收录** | self 两份**默认**不进任何包；CLI 白名单向 GUI 收敛 | `core/backup-plan.ts:166-178`、schema/self-config-paths.ts（拟建）（拟建） | `manifest.sections.self` 仍 true（余 5 项）；测试期望反转 |
| **D12 默认拒绝越界目标** | 见 §3.2.1 的判据表 | utils/target-safety.ts（拟建）（拟建）、`adapters/file-collection.ts` | 新增拒绝码 + 文案；`restore-target-symlink.test.ts` 保持全绿（搬移等价） |
| **D14 单独立项** | 宿主门面的 `symlink` 策略 / `openNoFollow` **不进本轮**，单独立项 | 不在本轮修改范围 | 本轮只能做到「检查后写」，TOCTOU 窗口只能缩小 |
| **D15 同批审计、分批接入** | `pluginFiles` / `plugins` **纳入同一轮审计**，但**分批接入**：先基类 `applyItem`，再子类 | `adapters/plugin-files.ts:159-165`、`adapters/plugins.ts:115/799/1080/1137` | 第一批（基类）覆盖 7 个分区的写口；第二批补两个子类 |
| **D17 写入** | SEC-01 进 `docs/contracts/bundle-format-v1.md`；同时修正该文 `:599` 与 `:1216` 的旧口径 | `docs/contracts/bundle-format-v1.md` | 契约可执行，防第三次漂移 |

#### 3.2.1 D12 的判据表（「默认拒绝越界目标」的技术展开）

| 情形 | 判定 | 依据 |
|---|---|---|
| 目标在 home 内，且目标自身不是链接 | **允许** | 常规写 |
| 目标自身是 symlink（含指向 home 内） | **拒绝** | 与恢复侧 `restore.ts:366` 的 `target-symlink` 同口径；指向 home 内的链接同样拒（否则可借它绕过后续判定） |
| 父级中间段是 junction / 目录链接，解析后仍在 home 内 | **允许** | 真实落点仍在 home 内，不构成越界（`restore.ts:338-354` 同判） |
| 父级中间段是 junction，解析后落在 home 外 | **拒绝** | `parent-escape`，与恢复侧 `:377` 同口径 |
| 目标不存在（`ENOENT`） | **允许**（放行，不算「无法验证」） | 首次导入新文件的必经情形；这也是 D13 的核心 |
| `lstat`/`realpath` 返回 `EACCES` / `ENOTDIR` / 其它 errno | **拒绝**（fail-closed） | 「读不出 ≠ 不存在」，与恢复侧 `:372-373` 同口径 |
| home 自身不存在 | **允许**，坐标用「最近存在祖先 + 剩余段」投影 | `restore.ts:362` 的 `projectedParentReal` 同法，避免新机首导被误拒 |
| 判定后、写入前目标被替换 | **执行前复查**（同一调用内再判一次）+ 接受残余 TOCTOU 窗口 | 窗口的彻底消除依赖 D14（单独立项） |
| 前缀匹配（纯字符串） | **不足以为据**，仅作为第一层快筛 | 任务书 §4「不得仅凭字符串前缀判断路径安全」 |

### 3.3 仍有歧义的决策（不自行选定，交 §14 确认）

| 决策 | 歧义 | 为什么不能自选 |
|---|---|---|
| **D1 + D2 组合** | D1 要求统一进锁、D2 要求允许导出。但**锁残留**时（上次进程崩溃留下的 `environment.lock` 未被结构性证明可回收），导出仍会 423 —— 与 D2 的「事故后先导出一份自救」目的冲突。是给导出加「只读旁路」（不取锁、只读快照目录），还是接受「锁残留时导不出」？ | **已由任务书 §1 裁定（B2 已解除）**：不加锁外只读旁路（选 Q1-A），锁残留时接受 423 并走显式 `--recover-stale-lock` / 恢复面板回收 |
| **D4** | 「默认拒绝」是否意味着提供显式覆盖（`--force` / `--allow-running`）？ | **已由任务书 §1 裁定（B2 已解除）**：不给 `--force` / `--allow-running`（选 Q2-不给），DSH 运行时一律拒绝离线 `dcm backup` |
| **D7** | 「暂不自动触发」是否要留可配置开关，还是连开关都不加？ | 留开关就要定默认值与 UI 暴露面；不留则将来启用要改接口 |
| **D10** | 「永不默认收录」是否允许**显式 opt-in**（像 `pluginFiles` 那样默认不带 + 用户勾选 + 仍拒导入）？ | 允许 opt-in = 包里仍可能有该文件（死重量）；不允许 = 连迁移场景也封死 |
| **D12** | 「默认拒绝」的「默认」是否暗示存在显式放行（如 `--allow-outside-home`）？ | 若有放行口，等于把 P0 降级为「可绕过」；若无，措辞应改为「一律拒绝」 |
| **D9** | 「独立判据」的粒度：只判 ext step 的 `status`，还是也要读 `report`？ | `runExternalIntent` 的调用方以抛错为主，读 report 可能是死代码 |

---

## 4. P0 Verification Results

每条给「验证结论 + 证据」与「14 字段整改要素」。**所有证据均在 `ce80ca8b` 上重新打开源码核对**；成员独立取证后我逐条复核。

### 4.1 P0-A · INV-FS-008 · 导入写盘缺真实路径围栏

**验证结论：成立**（原报告「一点围栏都没有」的表述需修正为「缺真实路径层」）。

**证据**：`file-collection.ts:710-758` 的 `applyItem` 全程只有一次判定 `isReservedInternalRel`（`:715-718`），写盘两条路：`:727` + `:731`（`mkdir recursive` + `copyFile` + `rename`，不经 atomic primitive、无 fsync）、`:768-770`（宿主门面 `writeFile`）。对照恢复侧 `restore.ts:259/279/338-354/366/372-373/377/391`（字符串越界、blob 越界、父级 realpath 投影、目标 symlink、读不出、落点比对、动作白名单）。

| 字段 | 内容 |
|---|---|
| **Invariant ID** | INV-FS-008 |
| **Current Status** | `VIOLATED`（P0） |
| **Evidence** | 代码：`adapters/file-collection.ts:710-758`（`:715-718`、`:727`、`:731`、`:736-738`、`:768-770`）；对照 `core/restore.ts:259,279,338-354,366,372-373,377,391,383-385,922`。类型：`types.ts:589`（门面只收 relPath，无法表达 symlink 策略）。测试：`restore-target-symlink.test.ts` B-1..B-4 只覆盖恢复；导入侧零用例 |
| **Root Cause** | 判定层只在恢复侧实现一次（`createTargetSafetyChecker` + `assertPlanTargetsSafe`），**没有下沉为共用层**；导入侧只有上游的 ZIP 条目名检查（`utils/zip.ts:1183`）+ control-plane 前缀（`paths.ts:187`）两道字符串层，写口 `writeThroughFacade` 是基类共用面，被 7 个分区继承 |
| **Trigger Conditions** | ① home 内某目录是 junction / 目录链接，且指向 home 外；② 目标文件本身是符号链接；③ 中间段目录是链接；④ 判定后、写入前目标被替换（TOCTOU）。触发者只需一个含相应条目名的导入包 + 本机存在上述链接 |
| **Impact** | 写穿 home 改写链接目标，界面显示「导入成功」；`sessions`/`skills`/`settings`/`self` 等 7 个分区的写口全部受影响；经 `sync-engine:2027/2161`、`autosync-scheduler:1000`、`model-tools:856`、`routes/import.ts:271` 四条通路可达 |
| **Proposed Changes** | ① 抽 utils/target-safety.ts（拟建）（拟建）承载 `createTargetSafetyChecker(homeDir)`，行为逐字等价于 `restore.ts:333-380`；② `restore.ts` 改 import（−55 行）；③ `writeThroughFacade` 与 `:731` 分支前加判定，失败返回结构化错误；④ 收口为 `writeImportFile(ctx, relPath, data)`，所有 adapter 改调（D15 第一批=基类，第二批=`pluginFiles`/`plugins`）；⑤ i18n 一条拒绝文案 |
| **Affected Modules** | `adapters/{file-collection,skills,agent-presets,agent-instructions,sessions,self,attachments,plugin-files,plugins}.ts`、`core/restore.ts`、`utils/`（新）、i18n、`adapters/test-helpers.ts`（门面桩补 `lstat`/`realpath`） |
| **Dependencies** | D12 判据定稿（§3.2.1）；D15 分批策略；门面桩能力（缺能力走拒绝还是跳过，须显式定）；抽函数必须先于接入（否则两份实现立刻漂移） |
| **Regression Risks** | ① 门面桩不实现 `lstat` → 判定一律失败 → **全部导入被拒**（最可能的翻车方式）；② 把「目标不存在」当「不可解析」→ 首次导入被拒 → 功能全废；③ 大条目分支漏了 osHome/dshHome 的 `root` 选择 → `pluginData` 误判越界；④ 与 sync 2.0 交叉：若围栏只加在 v1 调用点，v2 复用 `executeRestorePlan` 会绕过（见 §6.4） |
| **Tests** | 新增 4 用例（见 §9.1）；`restore-target-symlink.test.ts` B-1..B-4 必须保持全绿（搬移等价判据） |
| **Failure Injection** | fake `lstat`/`realpath` 注入 `ENOENT`/`EACCES`/`ENOTDIR`/抛错四种，断言只有 `ENOENT` 放行；注入「计划后替换成 symlink」验证残余窗口 |
| **Acceptance Criteria** | 未打补丁的 HEAD 上 4 个新用例为红、补丁后为绿；`restore-target-symlink.test.ts` 全绿；`typecheck` 0 错；判定函数单测（`realpath` 抛错→拒、`lstat ENOENT`→放行） |
| **Rollback Plan** | 单提交，`git revert <sha>`；抽函数与接入分成两个提交，可只回退接入（回到「恢复有围栏、导入无」的现状） |

### 4.2 P0-B · INV-RESTORE-007 · 部分失败被记 `COMMITTED`

**验证结论：成立，且范围比原报告大**（`COMMITTED` 有 3 个生产写入点 + 1 个 harness；唯一正确判据在零调用者的死代码里）。

**证据**：`restore.ts:1118-1123`（单项失败 → `report.failed` + `attention`）、`:1143`（正常返回）；`phase3-host.ts:412-440`（`runJournalTail` 不读 report/step，`:430-437` 无条件 `COMMITTED` + `validated:true`）、`:634-651`（`runExternalIntent` 自带尾操作）、`transaction-coordinator.ts:190-193`（正确判据，**零生产调用者**）。

| 字段 | 内容 |
|---|---|
| **Invariant ID** | INV-RESTORE-007 |
| **Current Status** | `VIOLATED`（P0） |
| **Evidence** | 上列 5 处；另 `journal.ts:604`（`COMMITTED` 不保护）、`backup.ts:879/896/912-923`（prune 会淘汰）、`recovery-orchestrator.ts:297` + `reconcile.ts:252-262`（不报事故）；`routes/snapshots.ts:152-164`（history 无条件 `success`） |
| **Root Cause** | 尾操作把「函数正常返回」当成「操作成功」，**判据缺失**。引擎已把失败写进 `report.failed` 与 WAL 的 `attention`，但尾操作两者都不读；而唯一实现了正确判据的 `MutationTransactionCoordinator` 是死代码（生产零引用）。**根因不是「没写判据」，是「写了但没接线」** |
| **Trigger Conditions** | 任一恢复动作失败且被 `try/catch` 吞成 `report.failed`（如目标被同名目录占位 → `EISDIR`），其余动作成功 → 函数正常返回。**不需要崩溃**，普通部分失败即可 |
| **Impact** | ① journal 记 `COMMITTED` → 源快照失去 prune 豁免 → 第 11 个快照落盘时被淘汰 → **失去唯一回退源**；② `/snapshots` 迁移历史写 `success`；③ `/recovery` 与 reconcile 均不报事故 → 用户零提示；④ `commit.validated:true` 在生产代码零消费者（装饰字段） |
| **Proposed Changes** | ① 抽 `restoreStepsUnproven(j)`：`step.adapter === 'restore' && (status === 'attention' \|\| status === 'failed')`，与 `reconcile.ts:341` 同源；② `runJournalTail` 成功分支前判它 → `NEEDS_ATTENTION`（D6）；③ **不写 SAFE MODE**（D7）；④ history 用 `'failed'`（D8）；⑤ `runExternalIntent` 用**独立判据**同批评估（D9） |
| **Affected Modules** | `core/phase3-host.ts`、`routes/snapshots.ts`；只读关联：`recovery-orchestrator`、`reconcile`、`ui/overview-view.ts` |
| **Dependencies** | D6/D7/D8 已定；D9 判定是否同批；**不得**用「任一 attention step」做判据（导入的 warning 也记 attention）；`restore.ts` **零改动**（attention 已落 WAL） |
| **Regression Risks** | ① 判据放宽到非 restore 域 → 带非致命告警的导入被升级成 `NEEDS_ATTENTION`（R1，最危险）；② 若走 D7 反向（写 SAFE MODE）→ 1 文件失败锁死全插件；③ 若新增 `'partial'` 枚举 → client 类型与 i18n 键缺失，硬编码守卫变红 |
| **Tests** | `restore-failure-state.test.ts` 新增 3 例（部分失败/全成功回归/失败后再执行）；`journal.test.ts`(23) 与 `restore-wal.test.ts`(7) 不回归 |
| **Failure Injection** | 同名目录占位制造 `EISDIR`；注入 `JournalIo.writeAll` 在 settle 后抛错（验「保持非终态」）；沿用 `phase3-prod-child.ts` 在 COMMITTED 前 SIGKILL（验 reconcile 判 `needs-attention`） |
| **Acceptance Criteria** | `state==='NEEDS_ATTENTION'`、`commit.at===null`、`validated!==true`；全成功例仍 `COMMITTED + validated:true + scanActive()===[]`；`/snapshots` history 为 `failed`；`/recovery` 出现 incident |
| **Rollback Plan** | 单提交 `git revert`；已写入的 `NEEDS_ATTENTION` **不会**自动变回 `COMMITTED`（有意），需在 `/recovery` 人工 resolve |

### 4.3 P0-C · INV-COLLECTION-004 · CLI 白名单携带 SEC-01 禁区文件

**验证结论：分叉成立；影响句被反证**（原报告「包可决定同步目标」在当前代码不成立）。

**证据**：GUI `self.ts:66-74`（5 项）vs CLI `backup-plan.ts:166-178`（7 项，多 `:169`/`:170` 两份）；导入侧双重拦截 `self.ts:286-302`、`:308-313`；git 考古 `4dc88a41`（2026-11-01，只改 `self.ts` + 测试）vs `0325a074`（2026-09-13，CLI 侧未再动）。

| 字段 | 内容 |
|---|---|
| **Invariant ID** | INV-COLLECTION-004 |
| **Current Status** | `VIOLATED`（P0；影响降级为「机密性外带 + 备份集≠可恢复集」） |
| **Evidence** | `adapters/self.ts:66-74,82-84,286-302,308-313`；`core/backup-plan.ts:149,166-178`；`tests/cli/backup-verify.test.ts:295,312-319`；`adapters/self.test.ts:24,36-40,44-45`；文档 `docs/contracts/bundle-format-v1.md:599,1216`、`docs/evidence/sync-channel.md:280` |
| **Root Cause** | SEC-01（2026-11-01）只改 adapter 与它的测试，**未同步 CLI 的 `SECTION_SPECS`**；而 `SECTION_SPECS` 的注释还写着「与各 adapter 的白名单严格对齐」——注释与实现相反。契约文档仍按旧口径描述 → 漏改既没被测试发现，也没被文档纠正 |
| **Trigger Conditions** | 执行 `dcm backup`（非 dry-run）且 home 中存在这两份文件。无需恶意输入，**默认路径即触发** |
| **Impact** | ① 包内多出 `repoUrl` / WebDAV `username` / 旧版残留的 userinfo URL（原字节进包，不经读侧校验 `sync-config.ts:305`）；② `manifest.sections.self=true` 但 2/7 项导入必拒 → 备份集≠可恢复集；③ **攻击链不可达**（导入双重拦截 + `applyItem` 是唯一落盘口 + CLI 其余命令不写 home），故不再是「包能改同步目标」 |
| **Proposed Changes** | ①（D10）CLI self 面收敛到 5 项；② 新建 src/schema/self-config-paths.ts（拟建）（拟建）承载白名单与禁区，`adapters/self.ts` re-export，`core/backup-plan.ts` 派生（`core` 不得 import `adapters`）；③ 加**漂移守卫**断言「CLI self 面 ∩ 禁区 = ∅ 且 = GUI 白名单」；④（D17）SEC-01 写进 `docs/contracts/bundle-format-v1.md` 并修正 `:599`/`:1216` |
| **Affected Modules** | `adapters/self.ts`、`core/backup-plan.ts`、`schema/`（新）、`tests/cli/backup-verify.test.ts`、两份文档 |
| **Dependencies** | D10 已定（默认不收录）；**opt-in 是否允许仍待确认**（§3.3）；层选择必须先定（否则 depcruise 红）；测试期望反转与实现必须同一提交 |
| **Regression Risks** | ① 常量下沉放错层（`core`→`adapters` 反向依赖）→ typecheck/depcruise 红；② 顺手把 `sync-cloud-config.json` 加进白名单 → 把 s3 `endpoint/bucket/accessKeyId` 带进包（改变威胁面，须另案）；③ 反向对齐（GUI 也收）→ 违反 SEC-01 + `self.test.ts:44-45` 红 |
| **Tests** | `backup-verify.test.ts` 期望反转 + 保留 `:295` 的 seed + 内容级断言 `!text.includes('"channel":"git"')`；漂移守卫用例；`self.test.ts` 15/15 不动 |
| **Failure Injection** | seed 旧版残留 `https://u:p@evil.example/r.git` → 断言不进 names/不进文本；seed `EACCES` 版本 → `warnings` 不再出现该路径；人为把两侧清单改不一致 → 漂移守卫必须红 |
| **Acceptance Criteria** | 5 个 self 文件都在时 `collectBackupEntries(home)` 的 self 前缀条目数 = **5**；漂移守卫绿；`self.test.ts` 仍 15/15；`check-doc-paths` exit 0 |
| **Rollback Plan** | 单提交 `git revert`；旧包导入行为不变（本就两条 `Warning`），无数据迁移 |

### 4.4 P0-D · INV-CONCURRENCY-003 · 导出游离在 GLOBAL 互斥之外

**验证结论：成立，定级依据比原报告更硬**（同一动作在三条入口两种待遇）。

**证据**：`index.ts:2815`(endpoint) / `:2874`(`openExportRun`)；`export-gate.ts:44-58`；`export-import-lock.ts:52`（模块级变量）；对照 `model-tools.ts:386-392`（`config_backup` **已在** `runWithMutationLock`，注释自述与导入/恢复/同步/定时备份互斥）、`backup-scheduler.ts:270`；恢复侧 `snapshots.ts:105`。

| 字段 | 内容 |
|---|---|
| **Invariant ID** | INV-CONCURRENCY-003 |
| **Current Status** | `VIOLATED`（P0；另含新增候选 S1） |
| **Evidence** | 上列 6 处；`routes/sync-v2.ts:467`（v2 恢复同样在锁内，作反向对照）；`env-lock.ts:43,45,57,719`；`core/exporter.ts:718-733`（导出会写 vault） |
| **Root Cause** | 「产出备份包」这一动作在 `model-tools`（有锁）、`backup-scheduler`（有锁）、`HTTP /export`（**无锁**）、CLI `runBackup`（**无锁**）四处实现，锁的接线只在两处完成。根因同 P0-B：**规则在四处各写一遍，接线漏了两处** |
| **Trigger Conditions** | ① 恢复/导入/同步落地进行中发起 `/export`；② 两个 DSH 实例指向同一 `$DSH_HOME` 同时导出；③ 导出超时后第二次导出（锁已释放、后台仍在写）；④ `dcm backup` 对运行中的实例执行 |
| **Impact** | 产出「ZIP 完整、manifest 自洽、内容为跨文件混合态」的包，用户当灾备；导出还在锁外 `refreshVault` 写 vault；`/export-preview` 会返回混合态计数。单文件恒完整（`atomicCopyFile`），危害在**跨文件集合** |
| **Proposed Changes** | ①（D1）`openExportRun` 改为「先 L2 后 L1」，release 顺序 L1→L2 且幂等；②（D2）`isBlocked` 省略 → SAFE MODE 不拦；③（D4）`runBackup` 非 dry-run 包锁、DSH 运行时默认拒绝；④ `catch` 走 `writeMutationError`；⑤ `export-import-lock.ts` 只补注释 |
| **Affected Modules** | `routes/export-gate.ts`、`src/index.ts`、`cli/index.ts`、`core/export-import-lock.ts`；间接：`export-preview`、`model-tools config_backup`、`backup-scheduler`、`sync push`、`core/exporter.ts`（vault） |
| **Dependencies** | D1/D2/D4 已定；**锁残留与 D2 的冲突待澄清**（§3.3、§14 Q1）；锁顺序必须 L2→L1（否则将来启用排队即死锁）；不应新建第二把锁 |
| **Regression Risks** | ①「恢复**运行中**导出」由成功变 423（恢复**失败后**锁已释放，自救动作不受影响）；② 排队方案会让客户端 30 s 超时先弃等而宿主仍在写（复现 ADV-2）→ 本轮不采用排队；③ autosync 长轮次占满 GLOBAL 期间导出恒 423；④ CLI backup 由「能跑（带风险）」变拒绝，脚本化用法中断 |
| **Tests** | tests/route/export-lock.test.ts（拟建）（拟建）4 例；tests/cli/backup-lock.test.ts（拟建）（拟建）；源码级断言（`API.export` handler 体必须出现 `runWithMutationLock` 或经新门禁、`runBackup` 非 dry-run 分支必须出现） |
| **Failure Injection** | 导出中 SIGKILL → 锁残留 → 只在结构性可证时回收，不可证则恒 423；`holdWarnAfterMs` 注入长持有（只告警不解锁）；极小 `ROUTE_TIMEOUT_MS` 验「锁释放后后台仍写」是否消失；`refreshVault` 抛错验走 warnings |
| **Acceptance Criteria** | 恢复中导出 → 423/约定码且 `exports/` 无新文件；导出中恢复 → 423 且零写入；两实例同时导出只有一个成功；SAFE MODE 下导出仍成功（D2） |
| **Rollback Plan** | 分两提交（HTTP 导出 / CLI backup），可分别 `git revert`；导出回退后回到「只进程内互斥」现状，不产生数据迁移 |

### 4.5 新增 P0 候选（原审计未覆盖）

| 编号 | 问题 | 证据 | 定级建议 |
|---|---|---|---|
| **S1** | CLI `dcm backup` 全程零锁（无 `runWithMutationLock`、无 run 登记、无 journal），而同文件 `cli-restore:1153`、`cli-reinstall:865` 都过锁 | `cli/index.ts:1350-1427`（`:1368`、`:1422-1423`） | **P0 同级**，并入 D1/D4 的实现（Phase 4） |
| **S2'** | `restore` 侧对 SEC-01 零守卫：`grep isSelfImportBlocked\|SELF_IMPORT\|sync-config` 在 `core/restore.ts` 命中 0；快照目标按 `FILE_BASES.self` 拼路径（`backup.ts:140-166,200-249`），不看白名单 | 同左 | **P0 候选**；「旧快照是否真会写回」需真快照实测（`UNVERIFIED`）。是否补拦截由 §14 Q3 决定；若补，归 Phase 5 |

---

## 5. Detailed Root Cause Analysis

### 5.1 四条各自的根因

| P0 | 表层现象 | 直接原因 | **根本原因** |
|---|---|---|---|
| INV-FS-008 | 导入能写穿 home | 写口没有 lstat/realpath | 判定层只实现一次且**未下沉为共用层**；写口是基类共面，7 个分区继承同一缺口 |
| INV-RESTORE-007 | 部分失败记成功 | 尾操作不读 report/step | 判据**写了但没接线**（正确实现在零调用者的死代码里）——不是缺能力，是缺接线 |
| INV-COLLECTION-004 | CLI 包多两份文件 | CLI 清单停在 9 月 | 安全决定只在 adapter 层落地，**跨入口的清单/契约文档未同步**；测试与文档各自锁在旧语义 |
| INV-CONCURRENCY-003 | 导出产出混合态包 | HTTP 导出未取 GLOBAL 锁 | 同一动作在**四处各实现一遍**，锁接线只完成两处；无「新入口必须声明互斥类别」的类型/守卫 |

### 5.2 共同根因（三条，决定整改形态）

1. **一份规则多份实现**：路径判定 1 份（只有恢复侧）、终态判据 2 份（一份死代码）、白名单 2 份、锁接线 4 处 2 种待遇。→ 整改必须**先单点化再接入**，否则补丁会立刻漂走。
2. **缺省值站在宽松一侧**：`snapshotsRoot` 缺省不校验（`restore.ts:644`）、`isPathSafe` 缺省 `strict=false`、门面缺 `lstat` 能力时无约定。→ 默认值改一次胜过十条断言（D12 的「默认拒绝」正是这个方向）。
3. **失败之后的语义没人负责**：终态、history、prune 豁免、「哪个快照被消费过」四处不联动。→ 单点判据 + 单一出口映射。

### 5.3 原审计的三处表述修正（记录，不改原报告）

| 原表述 | 修正 | 反证 |
|---|---|---|
| FS-008「一点围栏都没有」 | 应为「没有**真实路径层**；字符串层有三道」 | `zip.ts:1183`、`paths.ts:187`、`extras.ts:80-99` |
| RESTORE-007「`phase3-host` 的 P0-23 是同形态已修版本」 | P0-23 修的是「引擎主动上报回滚」；恢复不上报，属另一分支。真正正确的判据在 `transaction-coordinator.ts:190-193`（死代码） | `grep recordRollback` 在 `restore.ts`/`route-support.ts` 零命中 |
| COLLECTION-004「包可决定同步目标」 | 攻击链不可达；真实风险是机密性外带 + 备份集≠可恢复集 | `self.ts:286-302`、`:308-313`；CLI 其余命令不写 home |

---

## 6. Cross-Module Dependency Map

### 6.1 八对依赖（任务书 §5 指定）

| 依赖对 | 关系 | 修复时的耦合点 |
|---|---|---|
| 路径安全 × 恢复 | 恢复是**唯一已有完整围栏**的一侧 | 抽共用围栏时必须以恢复侧行为为基准；`restore-target-symlink.test.ts` B-1..B-4 是等价性判据 |
| 路径安全 × 导入 | 导入是**缺口侧**，且写口是基类共面 | 围栏若只加在 `applyItem` 一处，`plugins`/`pluginFiles` 仍漏；必须收口到 `writeThroughFacade` |
| 收集规则 × Manifest | `sections.self` 标志会被下游当「该分区可完整恢复」 | D10 落地后 `sections.self` 仍 true（余 5 项）；若下游据此判断可恢复性，需一并评估 |
| Export × Snapshot | 导出与快照都写 `<dataDir>`，但快照写 `snapshots/`、导出写 `exports/` | 无共享互斥要求；但**导出会 `refreshVault` 写 vault**（S2），与恢复并发时 vault 镜像顺序无保护 |
| Restore × WAL | WAL 的 `attention` 是终态判据的**唯一可信输入** | P0-B 的修复只读 WAL，不改 WAL；`restore-wal.test.ts` 7 例是护栏 |
| Restore × Sync Apply | 两者都写 home、都持 GLOBAL（`snapshots.ts:105` / `sync.ts:1021,1426`） | 已互斥；但**恢复中的导出**不互斥（P0-D） |
| 并发锁 × 自动同步 | autosync 整轮持 GLOBAL（`autosync-scheduler.ts:854`），跨度可数分钟 | D1 落地后，autosync 长轮次期间导出恒 423——这是 D5 的直接后果，须在文案上说明 |
| 失败状态 × 快照生命周期 | `COMMITTED` → 不保护 → 被 prune（`journal.ts:604` → `backup.ts:879`） | **P0-B 的杀伤力全部来自这条耦合**；只修终态即可断开 |

### 6.2 五个问题（任务书 §5 指定）

| # | 问题 | 答案 |
|---|---|---|
| 1 | 修一个会不会引入另一个？ | 会，三处：① 围栏接入 → 导入失败项增多 → **更多恢复/导入进入 `NEEDS_ATTENTION`**（若 P0-B 未先修，这些失败会被记成 `COMMITTED`，后果更糟）；② D1 让导出被拒 → 用户改走 CLI `dcm backup` → 若 S1 未修，**混合态包从 HTTP 转移到 CLI**；③ D10 收窄 self → 若旧快照拦截（S2'）不补，恢复旧快照仍写回 |
| 2 | 是否有多模块重复实现同一安全规则？ | 是，4 组：路径判定（恢复独有）、终态判据（2 份，1 份死代码）、self 白名单（2 份）、锁接线（4 处 2 种） |
| 3 | 是否对同一状态有不同解释？ | 是：`COMMITTED` 在 journal 层=成功、在 prune 层=已消费、在 history 层=success、在 CLI 出口=exit code；`attention` 在 restore 域=真实失败、在 import 域=非致命告警 |
| 4 | 是否还有未被发现的 P0？ | 有 2 条候选（S1、S2'，§4.5）；另 1 条**否定**结论（sync 2.0 未引入裸写，§6.4） |
| 5 | 哪些修改必须共享同一底层机制？ | 5 条，见 §6.3 |

### 6.3 必须共享的五个底层机制

1. **目标侧围栏**（utils/target-safety.ts（拟建） 拟建）：恢复 + 导入 + 未来 v2 rollback 共面。
2. **终态判据谓词**（`restoreStepsUnproven`）：尾操作 + reconcile + Coordinator 三处同源。
3. **self 白名单与禁区常量**（schema/self-config-paths.ts（拟建） 拟建）：adapter + CLI + 未来的 restore 守卫。
4. **GLOBAL 锁入口**（`withMutationGate` / `runWithMutationLock`）：导出、导入、恢复、同步、备份、CLI 全部经此，不新建第二把。
5. **错误码映射**（`writeMutationError` + `lockSkipToken`）：423 家族单一出口。

### 6.4 Sync 2.0 交叉分析（含一条否定性结论）

**实测**（不是推测）：

| 检查项 | 结果 | 证据 |
|---|---|---|
| v2 恢复是否复用带围栏的执行器？ | **是** | `sync/v2/engine/host-restore.ts:30` import `executeRestorePlan` / `makeRestoreExecutor`（`routes/route-support.ts`） |
| v2 恢复是否在 GLOBAL 锁内？ | **是** | 文件头注释指向 `routes/sync-v2.ts:467` 的 `withMutationGate('sync-v2-restore', …)`；v2 层只做直通，不 double-acquire |
| v2 是否新增了无围栏的生产写盘？ | **否** | 唯一的裸 `writeFile` 在 `host-restore.ts:168-172` 的 `writeHomeFileForTest`，注释明写「仅测试用，不参与生产」 |
| v2 的 rollback 是否复查路径？ | **否** | `host-restore.ts:86` 经 `options.fs.writeFile` 回写旧字节，无写前复查 → 与 INV-FS-009 同类（TOCTOU），非新洞 |

**结论与落点约束**：sync 2.0 没有引入新的 P0，**但**它证明了一件事——围栏与锁必须落在**共享面**（`executeRestorePlan` / `makeRestoreExecutor` / `writeThroughFacade` / `withMutationGate`）。若 Phase 1 把围栏加在 v1 的 `applyItem` 调用点而漏掉写口，或 Phase 4 只给 HTTP 导出加锁，**v2 及后续新入口会各自再漏一次**。这直接决定了 §7 的四条方案都必须是「单点化 + 守卫」，而不是就地补丁。

### 6.5 修复顺序的相互触发（必须按序）

```text
P0-B（终态）──必须先于──> P0-A（围栏接入）
   理由：围栏会让更多项失败；若失败仍被记 COMMITTED，
         「修好路径安全」反而让「源快照被淘汰」更容易发生。

P0-D（导出入锁）──必须先于──> S1（CLI backup 入锁）
   理由：D1 让 HTTP 导出被拒后，用户会改用 CLI；
         若 S1 未修，混合态包转移到 CLI，问题只是搬家。

P0-C（self 收窄）──必须与──> S2'（旧快照守卫）同批评估
   理由：只收窄导出不补恢复侧，等于「新包干净、旧快照仍写回」。
```

> **与任务书默认阶段序的差异**：任务书列 Phase 1 = 文件系统安全、Phase 2 = 恢复状态。按上面的触发关系，**恢复状态应在前**。§8.2 给出裁决与理由。

---

## 7. Proposed Architecture Changes

### 7.1 四条方案（对应四条 P0）

| 方案 | 内容 | 收掉 | 落地方式 |
|---|---|---|---|
| **R1 目标侧围栏单点化** | 抽 utils/target-safety.ts（拟建）（拟建），`createTargetSafetyChecker(homeDir)` 行为逐字等价于 `restore.ts:333-380`；`restore` 与 `import` 共用；写口收口为 `writeImportFile(ctx, relPath, data)` | FS-008 | 两个提交：抽函数（零行为变化）→ 接入（行为变化） |
| **R2 终态判据单点化** | 抽 `restoreStepsUnproven(j)`；`runJournalTail` 成功分支前判 → `NEEDS_ATTENTION`；谓词与 `reconcile.ts:341`、`transaction-coordinator.ts:190-193` 同源；`runExternalIntent` 用独立判据（D9） | RESTORE-007 | 一个提交（+12~18 行，`restore.ts` 零改动） |
| **R3 白名单常量下沉 + 漂移守卫** | schema/self-config-paths.ts（拟建）（拟建）承载白名单/禁区/`isSelfImportBlocked`；`adapters/self.ts` re-export；`core/backup-plan.ts` 派生 | COLLECTION-004 | 两提交：常量下沉（零行为）→ CLI 收敛 + 测试反转 + 文档（D17） |
| **R4 导出复用 GLOBAL 锁** | `openExportRun` 改「先 L2 后 L1」，release L1→L2 幂等；`runBackup` 包锁 + DSH 运行时默认拒绝（D4）；`catch` 走 `writeMutationError` | CONCURRENCY-003、S1 | 两提交：HTTP 导出 → CLI backup |

### 7.2 统一操作入口与锁管理方案（D1 的技术展开）

**入口归一**：所有会「写 home」或「产出包」的操作必须经 `withMutationGate` / `runWithMutationLock`（现有实现，不新建）：

| 操作 | 现状 | 目标 |
|---|---|---|
| Import execute | ✅ gate | 不变 |
| Restore（GUI/CLI/model） | ✅ GLOBAL | 不变 |
| Restore（救援台 `dcm web`） | ✅ `checkWriteGates` | 不变（但**无 journal**，见 §13） |
| Sync push / apply / autosync | ✅ gate | 不变 |
| Sync v2 restore | ✅ `withMutationGate('sync-v2-restore')` | 不变 |
| Backup scheduler | ✅ GLOBAL | 不变 |
| **HTTP /export** | ❌ 只进程内 | **R4：加 GLOBAL（L2→L1）** |
| **CLI `dcm backup`** | ❌ 无锁 | **R4：加 GLOBAL；DSH 运行时默认拒绝（D4）** |
| Export-preview | ❌ | 保持只读、不取 GLOBAL（见下「粒度」） |

**锁粒度三分类**（任务书要求不得假设全部串行）：

| 类别 | 操作 | 判定 |
|---|---|---|
| **允许并行** | `GET /snapshots`、`GET /backup-files`、`/analyze`、`/plan`、`/export-preview`、`dcm verify`、`/sync/pull` 预览 | 只读或零写入；**但**「导出预览在恢复中会看到混合态计数」是已知代价（S4），不改 |
| **需要互斥** | 产出包（export / dcm backup / model backup / scheduler backup）、写 home（import execute / restore / sync apply / plugin 装删） | 都经 GLOBAL 锁；导出另需 L1 |
| **必须拒绝** | 同一目标双写（GLOBAL 已保证）、未解锁容器进入写流程（已有三闸）、**越界目标**（D12，Phase 1 落地）、DSH 运行时执行 `dcm backup`（D4，默认拒绝） | 拒绝要带机器码，不许静默降级 |

**锁的生命周期**（复用 `env-lock`，零新机制）：

```text
IDLE
 └(请求)→ ACQUIRING_L2(GLOBAL, 跨进程文件锁)
      ├ 他人持锁 → REJECTED(423 mutation-locked；L1 未取，零副作用)
      └ 成功 → ACQUIRING_L1(export/import 进程内锁，仅导出需要)
            ├ 被导入占用 → RELEASE_L2 → REJECTED(409 export-import-busy)
            └ 成功 → REGISTERED(run-registry) → 临界区（收集→打包→rename→vault）
                  ├ 成功/抛错 → TERMINAL → RELEASE_L1 → RELEASE_L2
                  └ 超时 → TERMINAL(failed) → settleThenRemove → RELEASE_L1 → RELEASE_L2
崩溃：进程死 → environment.lock 残留 → 下次启动只在结构性可证时回收
      ├ 可证 → 回收 → IDLE
      └ 不可证 → 恒 423，需显式 recovery / --recover-stale-lock
```

**为什么必须 L2 先**：Import 现有顺序是 L2（gate）→ L1（`import.ts:231`）。导出若 L1 先，在将来启用 `acquireTimeoutMs > 0` 时构成 L1↔L2 死锁。当前 `DEFAULT_ACQUIRE_TIMEOUT_MS = 0` 让死锁不可达，是**时序巧合，不是设计**。

### 7.3 为什么不做的事（明确排除）

| 排除项 | 理由 |
|---|---|
| 新建第二把「导出锁」 | 同一动作已在两处用 GLOBAL，新建即第四套语义 |
| 读写锁 / 共享读锁 | `env-lock` 是单文件独占所有权（`open('wx')`），跨进程共享读锁要重做协议（读者槽位/心跳/死读者回收），且与「只认结构性可证回收」冲突 |
| 排队方案 | 要 `acquireTimeoutMs>0` + run-registry `queued` 态 + 客户端长轮询，并放大 ADV-2（超时后仍在写）。D1 只要求「统一进入」，未要求「排队」 |
| 用 `commit.validated` 做判据 | 该字段生产零消费者（`reconcile.ts:132` 只读 `commit.at`）；实质杠杆是 `state` |
| 用「任一 attention step」做判据 | 导入的 `warning` 也记 attention（`analyzer.ts:949-957`），会误伤 |

---

## 8. Phased Remediation Roadmap

### 8.1 阶段划分

| 阶段 | 内容 | 出口条件 | 涉及模块 | 测试 |
|---|---|---|---|---|
| **Phase 0** | 基线确认与风险复核 | 基线、P0 漂移、在飞工作全部查清（**本轮已完成**，见 §2） | 无代码 | `git log` / `git status` / 逐文件 commit 计数 |
| **Phase 1** | 文件系统安全（INV-FS-008 + D12） | 判定函数单测 + 4 个导入用例 + 恢复 B-1..B-4 全绿 | `utils/`（新）、`core/restore.ts`、`adapters/file-collection.ts`、`adapters/test-helpers.ts`、i18n | `restore-target-symlink.test.ts`、新增导入围栏用例 |
| **Phase 2** | 恢复状态与失败处理（INV-RESTORE-007 + D6/D7/D8/D9） | 部分失败 → `NEEDS_ATTENTION`；history `failed`；全成功回归不变 | `core/phase3-host.ts`、`routes/snapshots.ts` | `restore-failure-state.test.ts`、`journal.test.ts`、`restore-wal.test.ts` |
| **Phase 3** | 收集规则一致性（INV-COLLECTION-004 + D10/D15/D17） | CLI self 面 = 5 项 + 漂移守卫绿 + 契约文档更新 | `schema/`（新）、`adapters/self.ts`、`core/backup-plan.ts`、contracts/evidence 两份 | `tests/cli/backup-verify.test.ts`、`self.test.ts`、漂移守卫 |
| **Phase 4** | 并发控制（INV-CONCURRENCY-003 + D1/D2/D4 + S1） | 导出入 GLOBAL、CLI backup 入锁且默认拒绝、SAFE MODE 下导出仍成功 | `routes/export-gate.ts`、`src/index.ts`、`cli/index.ts`、`core/export-import-lock.ts` | 新增 2 个测试文件 + 源码级断言 |
| **Phase 5** | 跨模块回归验证 | 四阶段合并后全量回归 + sync 2.0 交叉验证 + D15 第二批接入 | 全仓（只读验证为主） | `npm run typecheck`、`npm run check:all`、相关测试集、`depcruise` |

### 8.2 与任务书默认顺序的差异（及理由）

任务书建议 Phase 1 = 文件系统、Phase 2 = 恢复。但 §6.5 的触发关系显示：**围栏接入会让更多项失败**，若失败仍被记 `COMMITTED`，「修好路径安全」会把「源快照被淘汰」的概率推高。

**裁决**：按任务书顺序（FS 先），但把 P0-B 提前为**硬前置**——两阶段在同一次合入里交错，或用 feature flag 先合 P0-B 再开围栏。具体做法：

- **不交换阶段编号**（保留任务书语义，便于对照）；
- **交换合入顺序**：Phase 1 的「抽函数」先合（零行为），随后 Phase 2 完整合入，最后才开 Phase 1 的「接入」（行为变化）。
- 代价：Phase 1 被拆成两半，时间线略长；收益：不会出现「修了安全、丢了回退源」的中间窗口。

**其余顺序不需要调整**：Phase 3（收集）与 Phase 4（并发）互不依赖，可按人力并行；Phase 5 必须最后。

### 8.3 每阶段复杂度与风险

| 阶段 | 改动量（估） | 风险 | 可独立回滚 |
|---|---|---|---|
| Phase 1 | +190/−55 行（含新文件 110 行） | **最高**（7 个分区写口 + 门面桩） | 是（两个提交分开） |
| Phase 2 | +12~18 行 + 测试 60~80 行 | 中（判据写错会误伤导入） | 是 |
| Phase 3 | +45 行新文件 + 语义改动 <40 行 | 低（选错层会红，但红得早） | 是 |
| Phase 4 | +60/−14 行 + 测试 150 行 | 中高（改变并发行为，用户可感知 423） | 是 |

---

## 9. Testing and Failure Injection Plan

### 9.1 七类测试 × 四条 P0

| 测试类型 | FS-008 | RESTORE-007 | COLLECTION-004 | CONCURRENCY-003 |
|---|---|---|---|---|
| 正常路径 | 常规导入写 home 内普通文件 → 成功 | 全成功 → `COMMITTED` + `validated` | 5 个 self 文件都在 → 条目数 5 | 空闲时导出 → 成功 |
| 异常路径 | 目标为 symlink / 父级 junction 越界 → 拒绝 | 1 项失败 → `NEEDS_ATTENTION` | `EACCES` 的 self 文件 → 不再进 warnings | 恢复中导出 → 423 且零新文件 |
| 边界条件 | 目标 `ENOENT`（首次导入）→ **允许**；`EACCES` → 拒绝 | 0 项 / 全部失败 两界 | 空 home → 0 条且不报错 | 空导出目录 / 已存在同名产物（加 -1） |
| 并发测试 | 计划后执行前替换成 symlink | 失败后立即再执行 → `step-attention` 拒绝 | 两侧清单人为改不一致 → 漂移守卫红 | 两实例同时导出；导出超时后二次导出 |
| 崩溃恢复 | 写入中途 SIGKILL → 目标要么旧完整要么新完整 | COMMITTED 前 SIGKILL → reconcile 判 `needs-attention` | 不适用 | 导出中 SIGKILL → 锁残留 → 只有结构性可证才回收 |
| 跨平台 | Windows junction / 8.3 短名 / UNC；macOS `/var→/private/var` | 不适用 | 不适用（路径逻辑无平台分支） | 不适用 |
| 回归 | `restore-target-symlink.test.ts` B-1..B-4 | `journal`(23) + `restore-wal`(7) | `self.test.ts`(15) | `export-import-lock.test.ts` |

### 9.2 任务书指定的十个故障场景

| # | 场景 | 覆盖方式 | 状态 |
|---|---|---|---|
| 1 | Symlink 在路径验证后被替换 | 导入侧：判定 → 注入替换 → 写入前复查；残余窗口标注为 D14 未解 | 可测（残余窗口需真环境） |
| 2 | 导入目标突然变成越界路径 | 计划期/执行期两次判定 + fake fs 返回不同结果 | 可测 |
| 3 | 恢复过程中某个文件写入失败 | 同名目录占位 → `EISDIR` | 可测（`restore-failure-state` 夹具） |
| 4 | WAL 写入成功但实际文件写入失败 | 注入 `JournalIo` 成功 + 动作抛错 → 验 step 落 `attention` | 可测 |
| 5 | 进程在恢复中途被强制终止 | `phase3-prod-child.ts` SIGKILL | 需子进程（现有 harness，可跑但本轮不跑） |
| 6 | GUI 与 CLI 收集同一目录产生不同结果 | 机械差集 + 漂移守卫 | 可测（不需真 ZIP） |
| 7 | Export 与 Restore 同时操作 | 路由级并发用例 | 可测 |
| 8 | Sync Apply 与 Restore 同时操作 | GLOBAL 已互斥 → 断言第二个 423 | 可测 |
| 9 | 锁持有进程异常退出 | 保留 `environment.lock` + 停 heartbeat | 可测（需临时 dataDir） |
| 10 | 快照清理期间仍有恢复操作引用快照 | 造 `NEEDS_ATTENTION` journal + 满 11 个快照 → 断言源快照**不被**淘汰 | Phase 2 后转为可测（P0-B 修复前它是**必现失败**） |

### 9.3 本轮未验证（`UNVERIFIED`，不得视为通过）

| 项 | 原因 |
|---|---|
| 宿主 `fs.writeFile` 是否自带 realpath | 实现不在本仓（D14 立项范围） |
| TOCTOU 窗口的实际可利用性 | 需真实 junction 环境实测；本轮只做静态构造 |
| `backup-verify.test.ts` / `restore-failure-state.test.ts` 现状是否绿 | 写临时目录/真 ZIP，按副作用纪律未跑 |
| 旧快照经 `restore` 写回那两份的实际行为 | `restore.ts` 零命中是事实，「是否会写」需真快照实测 |
| `/export-preview` 在恢复中的 UI 呈现 | 未读 `src/client/export/**` |
| autosync 单轮实际时长与「导出被拒」的可感知频率 | 无实测数据 |
| 场景 5（SIGKILL）与场景 9（锁残留）的实际行为 | 需起子进程/伪造锁，本轮只做静态描述 |

---

## 10. Acceptance Criteria

### 10.1 全局门（四阶段合并后）

1. `npm run typecheck` → exit 0。
2. `npm run check:all` → 0 违规（含 `check-doc-paths` / `check-doc-versions` / `check-agents-budget` / depcruise）。
3. `npx depcruise src --config .dependency-cruiser.cjs --ignore-known` → `✔ no dependency violations found`。
4. 四条 P0 的专项验收全绿。
5. **反向验证**：每条新增测试在未打补丁的基线上必须是红的。

### 10.2 逐条

| P0 | 判定 | 期望 |
|---|---|---|
| FS-008 | `node --test src/core/restore-target-symlink.test.ts` | B-1..B-4 全绿（搬移等价） |
| | 新增导入用例 4 条 | 基线红 → 补丁后绿 |
| | 判定函数单测 | `realpath` 抛错→拒；`lstat ENOENT`→放行；`EACCES`→拒 |
| RESTORE-007 | `node --test src/core/restore-failure-state.test.ts` | 部分失败 → `state==='NEEDS_ATTENTION'`、`commit.at===null`、`validated!==true`；全成功仍 `COMMITTED + validated:true + scanActive()===[]` |
| | `journal`(23) + `restore-wal`(7) | 全绿 |
| | 手工 | `/snapshots` history=`failed`；`/recovery` 出现 incident |
| COLLECTION-004 | 机械判定 | self 前缀条目数 = 5 |
| | `node --test src/adapters/self.test.ts` | 15/15 不变 |
| | 漂移守卫 | 绿；人为改一侧必红 |
| CONCURRENCY-003 | `node --test tests/route/export-lock.test.ts` | 恢复中导出 423；导出中恢复 423；不允许双方都成功 |
| | 源码级断言 | `API.export` handler 体含 `runWithMutationLock` 或经新门禁；`runBackup` 非 dry-run 分支含 `runWithMutationLock` |
| | SAFE MODE 下导出（D2） | 成功（只互斥、不阻断） |

---

## 11. Compatibility and Migration Risks

| 面 | 变化 | 兼容性判断 | 需要的迁移动作 |
|---|---|---|---|
| 包格式 | CLI 包少 2 个 self 条目 | **向后兼容**：旧包导入仍是两条 `Warning`（`self.ts:286-301`）；新包可被旧版本读（少文件不是错误） | 无；`CHANGELOG` 写一条 |
| journal 状态 | 新增使用 `NEEDS_ATTENTION`（状态本身已存在） | **无 schema 变化** | 无；既有 `COMMITTED` 记录不重判 |
| 迁移历史 | 部分失败从 `success` 变 `failed` | 字段值域不变（`ui/overview-view.ts:58` 已含 `failed`） | 无 |
| CLI 契约 | `dcm backup` 在 DSH 运行时**默认拒绝**（D4） | **破坏性**（脚本化用法） | `CHANGELOG` + 帮助文案；若 §14 Q2 允许 `--force`，则提供显式覆盖 |
| HTTP 并发响应 | import 占锁时 export 的 `409 export-import-busy` 可能变 `423 mutation-locked` | 客户端 `http.ts:128-146` 保留 status/code 并能显示 423 | 若保留 409 需取锁前只读探测（§14 Q1 相关） |
| client 类型 | 无新增枚举 | **零变化** | 无 |
| sync 2.0 | 无直接改动；但围栏/锁落点必须共享 | 若落点错，v2 会绕过（§6.4） | Phase 5 交叉验证 |
| 依赖 | 无新增运行时依赖 | — | 无 |
| 版本号 | 四条都属修复 + 一处契约口径修正 | 按 SemVer 判 **PATCH**（`docs/contributing/versioning.md`）；`0.1.z` 只放修复 | 版本四处同步（`package.json` / `PLUGIN_VERSION` / lock / 兼容矩阵声明行） |

---

## 12. Rollback Strategy

| 层 | 策略 |
|---|---|
| 代码 | 每阶段**按提交粒度**独立可回退：Phase 1 两提交（抽函数 / 接入）、Phase 2 一提交、Phase 3 两提交（下沉 / 收敛+文档）、Phase 4 两提交（HTTP / CLI）。全部用 `git revert <sha>`，禁 `reset --hard` / `checkout --` / 批量格式化 |
| 数据 | 四阶段**都不涉及 schema 迁移**（D6 用既有状态、D8 用既有枚举）→ 无数据回滚需求 |
| 不可回滚面 | ① Phase 2 落地后新产生的 `NEEDS_ATTENTION`：回退代码**不会**把它们变回 `COMMITTED`（有意），需 `/recovery` 人工 resolve。② Phase 4 落地后若已产生 423 行为，回退即恢复旧并发语义，无残留。③ Phase 3 已生成的新包不受回退影响（少 2 条目仍可读） |
| 他人工作 | **绝不** `git add -A`、绝不 add 他人文件、绝不 stash / 切分支 / 清理工作区。当前工作区干净；Sync 2.0 的 122 个文件在 src/sync/v2，本轮零触碰 |
| 基线回退点 | `refs/agent-checkpoints/20261204-235732-ckpt`（`57276642` 时的状态）。**注意**：它不覆盖之后的 6 笔提交，只作审计起点回溯用，不得用于覆盖他人提交 |

---

## 13. Deferred Work

原本未进第一批收口范围、后续已由 **Wave 1–5** 全部闭环的延后项（状态详见 `docs/plans/2026-12-05-p0-remediation/p0-remediation-ledger.md` `E12`）：

| # | 内容 | 裁定与落盘状态 | 本地提交 |
|---|---|---|---|
| **W1** | **D14 宿主门面改造**：`FileSystemFacade.writeFile` / `writeHostFile` 增加 `{ symlink?: 'follow' \| 'reject' }` 并在 `writeImportFile` 传 `reject` | **已闭环** | `54f0329d` |
| **W2** | **S2' 旧快照 SEC-01 守卫**：`planRestore` 对 `sync-config.json` / `sync-autosync.json` / `sync-cloud-config.json`（含档案级路径）写回与删除一并跳过告警 | **已闭环（Q3 选「补」）** | `091ea1fc` |
| **W3** | 救援台恢复建 journal（`runSnapshotRestore` 获取 env-lock + 走 `Phase3Recovery.runJournaled` 传 `journal`） | **已闭环** | `3a498bf5` |
| **W4** | S6 两条小写入纳入锁保护：`backup-schedule` PUT 进 `withMutationGate`，`sync/pull` 尾写 `writeSyncConfig` 进 `runWithMutationLock` | **已闭环** | `3a498bf5` |
| **W5** | `sync-cloud-config.json`（含 `sync-profiles/<profile>/sync-cloud-config.json`）纳入 SEC-01 导入与恢复阻断、保持采集侧不收，同步契约文档 | **已闭环** | `091ea1fc` |
| **W6** | 227 条循环依赖清零并清空 `.dependency-cruiser-known-violations.json` 至 `[]`（`depcruise --no-ignore-known` exit 0 / 0 violations） | **已闭环（两批）** | `e311948b` → `2769c8e6` |
| **W7** | `safeExtractHardened` 保持导出并修正误导注释（`writeHostFile` 已于 `src/index.ts` 接线，注释回填实情） | **已闭环（W7a）** | `54f0329d` |
| **W8** | 离线 `dcm backup` 补齐文件分区明文脱敏，并将 `BackupCollection.secretsHandled` 透传到 `containsSecrets` | **已闭环** | `07f8a88b` |

---

## 14. Open Questions

按「不定就没法动手」排序。**本轮不自行选定**。

| # | 问题 | 选项 | 卡住 |
|---|---|---|---|
| **Q1** | D1（统一进入）+ D2（允许导出）在**锁残留**时冲突：`environment.lock` 未被结构性证明可回收时导出仍 423，与「事故后先导出自救」矛盾。是否给导出加只读旁路？ | **已由任务书 §1 裁定：选 A（不加只读旁路）**；Phase 4 已落（`2533b8f9` / `cd306754`） | Phase 4（已解除） |
| **Q2** | D4「默认拒绝」是否给显式覆盖（`--force` / `--allow-running`）？ | **已由任务书 §1 裁定：不给**（最安全）；Phase 4 已落（`cd306754`） | Phase 4（已解除） |
| **Q3** | S2' 旧快照 SEC-01 是否补拦截？ | **已由用户裁定：补**（封堵最后一条写回/删除入口）；W2 已落（`091ea1fc`） | W2（已解除） |
| **Q4** | D10「永不默认收录」是否允许**显式 opt-in**（默认不带 + 用户勾选 + 导入仍拒）？ | **允许**：保留迁移路径，但包内可能有该文件／**不允许**：彻底封死，迁移需手配 | Phase 3 |
| **Q5** | D12「默认拒绝」的「默认」是否蕴含显式放行口（如 `--allow-outside-home`）？ | **无放行口**（措辞应改「一律拒绝」）／**有放行口**（等于把 P0 降级为可绕过） | Phase 1 |
| **Q6** | D7「暂不自动触发」是否留可配置开关？ | **留**（要定默认值 + 暴露面）／**不留**（将来启用要改接口） | Phase 2（不阻塞） |
| **Q7** | D9「独立判据」的粒度：只判 ext step 的 `status`，还是也读 `report`？ | 前者简单；后者可能是死代码（调用方以抛错为主） | Phase 2（同批评估） |
| **Q8** | D8 用 `'failed'` 会让「部分失败」与「完全失败」在 history 里不可区分，是否接受？ | **接受**（零类型改动）／**不接受** → 需新增 `'partial'` 并改 client 类型 + 词典（触发 i18n 守卫） | Phase 2 |
| **Q9** | D2 的「允许」是否包含 `/export-preview`？（当前预览不进 GLOBAL，恢复中会返回混合态计数） | **包含**（一致性最好，但事故期连预览都做不了）／**不包含**（现状） | Phase 4 |
| **Q10** | D15 第二批（`pluginFiles` / `plugins`）是否与第一批**同一版本**发布？ | **同版本**（一次收干净）／**下版本**（改面更大，先看第一批回归） | Phase 5 |
| **Q11** | 是否需要把本文件 §5.3 的三处表述修正回写到 `architecture-invariants-audit.md`？（本轮禁止重写原报告） | **回写**（读者只看报告会被误导）／**不回写**（保留快照原貌，靠本文件交叉引用） | 不计入阶段 |

---

**边界声明**：本文件基于 `ce80ca8b` 的当前真实代码；四条 P0 的代码前提在 `5f56393a` 与 `ce80ca8b` 之间零漂移（13 个相关文件 0 次提交）。全文无推测性结论标注为事实；`UNVERIFIED` 项集中在 §9.3。本轮未修改任何生产代码、测试、类型、Schema、配置，未改或清理 Git 工作区，未切换分支，未覆盖他人文档；旧版计划保留在 git 历史 `ce80ca8b`。
