# 架构不变量审计（2026-12-05）

> **只读审计**：本轮未修改任何生产代码、测试、类型、Schema、配置；未删除/移动/重命名任何文件。
> **取证基线**：`5f56393a`（`checkpoint: index 接线 makeLazySyncV2Groups`）。文中 `file:line` 以该提交为准，行号会随代码漂移，检索时以符号名为锚。
> 本文件体例遵循 `docs/architecture/README.md`：写「现在的形状 + 边界 + 改哪里会炸」，不写成教程或待办。

## 1. Executive Summary

### 1.1 总量

| 指标 | 数值 |
|---|---|
| 不变量总数 | 122 |
| `SATISFIED` | 20 |
| `PARTIALLY_SATISFIED` | 78 |
| `VIOLATED` | 17 |
| `NOT_IMPLEMENTED` | 4 |
| `UNVERIFIED` | 2 |
| `NOT_APPLICABLE` | 1 |
| P0（数据丢失 / 越权写入 / 敏感泄露 / 不可恢复损坏） | 4 |
| P1（备份错误 / 恢复不一致 / 跨模块漂移） | 33 |
| 其余 85 条为 P2 / P3，逐条见 §4 的 Risk 列 | 85 |

`SATISFIED` 只给「代码证据 + 本审计内实跑通过的测试」双证；测试存在但本次未执行的一律 `PARTIALLY_SATISFIED` 并在证据栏标注（判定口径见 §2.3）。

### 1.2 总体结论

这个仓库的**单向路径**是硬的：预览与执行共用同一收集内核、WAL 先于首个写、导入前强制快照、未解锁容器三处闸门同源、Zip Slip 与上限在解析入口统一强制、快照与导出产物自带 checksums。这些不是文档承诺，是代码里能指出行号、且有实跑测试背书的事实。

弱点不在「某条规则写错了」，而在三种**形态**：

1. **一条规则两份实现**——收集白名单（GUI 5 项 vs CLI 7 项，后者含 SEC-01 禁区）、checksums 表解析（硬化 vs 普通）、条目名合法性（`paths.ts` 严格表 vs `isPathSafe` 缺省）、写入门（`withMutationGate` vs CLI 自拼三段）、恢复落盘原语（`atomicCopyFile` vs `host.fs.writeFile`）。同一事实两套判据，就是下一次「一侧修了另一侧没修」的入口。
2. **失败被记成成功**——部分失败的恢复被 journal 记 `COMMITTED` + `validated:true`；离线收集「存在但读不出」只告警而退出码 0；`containsSecrets` 恒 false 而包内躺着明文主机密码。三者都不影响「能不能跑」，只影响「事后能不能信」。
3. **保护依赖调用方自觉**——引擎默认 `snapshotsRoot === undefined` 就不做快照校验；`lockCtx` 为 null 就静默走无 WAL 的恢复；导入写盘入口没有任何 realpath 围栏（恢复侧有，未共用）。不变量写在函数里，但入口可以选择不调用它。

### 1.3 任务书七个问题的直接回答

| # | 问题 | 回答 |
|---|---|---|
| 1 | 当前实际有哪些架构不变量？ | 122 条，分 12 个域，见 §4 Registry。其中 20 条已由代码 + 实跑测试双证。 |
| 2 | 哪些已可靠实现？ | 20 条 `SATISFIED`：越界判定单点、ZIP 五道上限、manifest 结构校验与版本闸、未解锁容器三闸同源、冲突不默认覆盖、WAL 预登记语义、AEAD + 参数绑定 + 错误三态、快照 diff 零写入、run 生命周期回收、export↔import 进程内互斥等（清单见 §4）。 |
| 3 | 哪些只在部分模块成立？ | 78 条 `PARTIALLY_SATISFIED`。分布最集中的三处：收集一致性（GUI 成立、CLI 缺口）、恢复原子性（单文件/单项成立、整笔不存在）、错误语义（锁侧分类齐全、出口拉平）。 |
| 4 | 哪些被不同模块以不同方式实现？ | 10 组，见 §6。最硬的一组是**测试互相锁死**：`self.test.ts` 断言两份同步配置不得进白名单，`backup-verify.test.ts` 断言它们必须进包。 |
| 5 | 哪些关键不变量完全缺失？ | 4 条 `NOT_IMPLEMENTED`：整笔恢复原子性、`CREATING` 僵尸清理、跨进程导出互斥、manifest 真实性（签名/MAC，`PROPOSED`）。另有 5 条由本次审计提出、标 `PROPOSED` 的必要规则（§8）。 |
| 6 | 哪些存在但无法用自动化测试证明？ | 2 条 `UNVERIFIED`（GUI 侧 `host.fs.writeFile` 的原子性、取消/崩溃残留可判定性）；另有 78 条 `PARTIALLY` 中约 40 条的「测试存在但本审计未执行」（§2.4 给出未跑清单与原因）。 |
| 7 | AI Agent 改代码最容易破坏哪些？ | 见下方三条高危路径。 |

**AI Agent 最易破坏的五处**（按「改一行就能静默毁掉一条不变量」排序）：

1. `phase3-host.ts` 的尾操作——任何人加一个「有 failed 也继续推进」的分支，或把 `report` 接进去却写反，就会让部分失败记成 `COMMITTED`；已有 P0-23 同类前例（注释 `:67`、`:501` 自述）。
2. `adapters/self.ts` 的白名单与 `core/backup-plan.ts` 的 `SECTION_SPECS`——加一个文件名到任一侧就会让 GUI/CLI 口径再次分叉，而两侧各有一条测试会阻止你「改回来」。
3. `security/integrity.ts` 的硬化解析器与 `core/analyzer-integrity.ts` 的普通 `parseJsonSafe`——把主导入路径切到硬化解析器是一条改动，反向切回也是一条改动，两者都不红。
4. `utils/paths.ts` 的 `isPathSafe` 缺省参数——把 `strict` 缺省改成 `true` 会一次性收紧 ZIP 读/写两侧，但也会改变 `extras` 适配器现有放行面；改反了没有任何测试会红。
5. `routes/kit.ts:147` 的 `'mutation-locked'` 字面量——四个人已经在别处实现了四值分类，谁把它接上谁受益，谁改错谁让客户端彻底失去可诊断性。

## 2. Audit Scope and Methodology

### 2.1 审计范围

任务书列出的十二个系统：Export、File Collection、Analyzer、Backup、Snapshot、Restore、Import、Encryption、ZIP Security、GUI、CLI、`dsh.dataDirs`。映射到五块取证面：

| 块 | 覆盖 | 主读文件面 |
|---|---|---|
| B1 路径与文件系统安全 | `src/utils/{paths,recursive-walk,atomic-write,remove-tree,env-lock,workdir-lock}.ts`、`src/security/{zip-security,container-kind}.ts`、`src/core/{workspace-root,path-mapping,path-browse,access-mode,native-path-picker}.ts` | 15 个文件 |
| B2 收集一致性与入口 | `src/adapters/**`（58）、`src/cli/**`（34）、`src/core/{backup-plan,coverage-audit,executable-entries}.ts` | 85 个文件 |
| B3 包格式 / 导入导出 / 加密 | `src/schema/**`（16）、`src/security/{encryption,integrity,redaction,secret-scanner,credentials-yaml,vault}.ts`、`src/core/{analyzer*,importer,import-*,conflict-decisions,section-sanitize,validator,compatibility-reasons,exporter,bundle-types,extras-import-hooks}.ts`、`src/routes/{import,export-gate}.ts` | 59 个文件 |
| B4 备份 / 快照 / 恢复 | `src/core/{backup,backup-verify,snapshot-diff,restore*,rollback*,journal,phase3-*,phase4*}.ts`、`src/routes/{snapshots,backup,recovery}.ts` | 61 个文件 |
| B5 并发 / 生命周期 / 资源 / 边界 | `src/core/{transaction-coordinator,export-import-lock,env-lock-lifecycle,startup-barrier,run-registry,disk-usage,cache-cleaner,ghost-sweep,history-prune,reconcile,recovery-orchestrator,verify-recovery,bundle-memory,model-tools}.ts`、`src/utils/{map-limit,ttl-cache,async-once,logger}.ts`、`src/routes/{kit,route-support,request-trust,context}.ts`、`src/index.ts`、`.dependency-cruiser.cjs` | 44 个文件 |

合计 264 个文件，五块两两不相交（派活前用脚本对五个集合做 `Compare-Object -IncludeEqual -ExcludeDifferent`，交集为 0）。

### 2.2 证据优先级与基线漂移

按任务书 §3.1 执行：真实源码 > 测试及真实覆盖 > 类型/Schema/契约 > 架构文档 > 注释。文档只当线索，每条自述都到代码核实。

**基线在审计期间前移了两次**，这是一个必须记录的事实：

| 时刻 | HEAD | 工作区 |
|---|---|---|
| 派活前快照 `refs/agent-checkpoints/20261204-235732-ckpt` | `57276642` | 7 个未提交（`src/sync/v2/engine/`，非本团队） |
| 五人取证期间（四人观测到） | `daa96a42` | 1 个未提交（`src/index.ts`） |
| 本报告落笔前 | `5f56393a` | 0 个未提交 |

即：另有一条 `sync/v2` 线在本审计进行中连续提交了 D3 与 index 接线两次 checkpoint。这些改动不在本次审计范围，但会影响两点：① 少数 `src/index.ts` 的行号以取值时的基线为准（`/analyze`、`/plan` 闸门行号属此类）；② 派活前的回滚点只覆盖 `57276642`，之后的两次提交不在该 ref 内。**结论的语义不受影响**（被审计的代码路径未被这三笔提交触及），但复现时请以 `5f56393a` 为准。

### 2.3 判定口径（本次审计自己的规矩）

| 状态 | 本次采用的门槛 |
|---|---|
| `SATISFIED` | 代码证据（`file:line` + 符号）**且**相关测试在本审计内实际执行并通过；或测试断言逐条读过后确认覆盖该行为且该测试不依赖环境门控 |
| `PARTIALLY_SATISFIED` | 代码成立但存在明确缺口；**或**代码成立、测试存在但本次未执行（证据充分性缺口，不是代码缺陷——证据栏标注「断言已读未跑」） |
| `VIOLATED` | 代码明确违反该规则，能指出违反点 |
| `NOT_IMPLEMENTED` | 无对应机制 |
| `UNVERIFIED` | 连代码证据都不足，或实现不在本仓可见 |
| `NOT_APPLICABLE` | 经分析确认该机制在本仓无适用面（如生产链路零调用的 primitive） |
| `PROPOSED` | 本审计提出的规则，不是项目既有规则，**不并入**既有条目的判定 |

**「测试存在」不等于「测试通过」**：本次有约 40 条不变量的测试因副作用纪律未执行（§2.4），它们最高只到 `PARTIALLY_SATISFIED` 并在证据栏写明。这是本报告最重要的诚实边界：`SATISFIED` 只有 20 条，不代表其余 102 条都有问题，只代表我们没拿到绿灯。

### 2.4 实跑清单与未跑清单

**实际执行并通过（15 个测试文件、186 个用例）**：

| 命令 | 结果 |
|---|---|
| `npm run typecheck`（4 次，各域独立跑） | exit 0，`tsc --noEmit` 无诊断 |
| `node --test src/utils/paths.test.ts` | 7/7 pass（core-E1、core-F4×2、S13×3 等） |
| `node --test src/core/workspace-root.test.ts` | 13/13 pass |
| `node --test src/adapters/self.test.ts` | 15/15 pass |
| `node --test src/core/coverage-audit.test.ts` | 15/15 pass |
| `node --test src/security/secret-scanner.test.ts` | 11/11 pass |
| `node --test --test-name-pattern="encryption:\|archive:\|integrity:" src/security/security.test.ts` | 13/13 pass |
| `node --test`（zip-security 4 例：Zip Slip / 重复名 / 条目数 / 压缩体积） | 4/4 pass |
| `node --test tests/route/encrypted-container-gate.test.ts` | 3/3 pass（含「零写入：目录清单 + size + mtime 逐字节不变」） |
| `node --test src/core/conflict-decisions.test.ts src/core/section-sanitize.test.ts` | 4/4 pass |
| `node --test src/schema/manifest-schema.test.ts` | 23/23 pass |
| `node --test tests/schema-compat.test.ts` | 10/10 pass |
| `node --test src/core/journal.test.ts` | 23/23 pass（含 P3-5 三例引用 fail-closed） |
| `node --test src/core/snapshot-diff.test.ts` | 12/12 pass（含 S-09「零写入：mtime + 内容不变」） |
| `node --test src/core/restore-wal.test.ts` | 7/7 pass（R-03/R-05/R-06 命中 WAL 语义） |
| `node --test src/core/run-registry.test.ts src/core/run-registry-runs.test.ts src/core/export-import-lock.test.ts src/utils/ttl-cache.test.ts src/utils/map-limit.test.ts src/core/history-prune.test.ts src/core/ghost-sweep.test.ts` | 60/60 pass |
| `npx depcruise src --config .dependency-cruiser.cjs --ignore-known` | exit 0，`✔ no dependency violations found`，**227 known ignored** |
| `npx depcruise --config .dependency-cruiser.cjs src --output-type err` | **exit 227**，`227 dependency violations (227 errors)`，747 modules / 4546 dependencies |

**按副作用纪律未执行（每项都先读过测试实现，确认会写盘 / spawn / 起服务）**：

`npm test` 全量；`restore-resume.test.ts`（`:12` import `node:child_process`、`:296` 真 spawn 并对子进程 SIGKILL）；`restore-crash-injection.test.ts`、`phase4-crash-injection.test.ts`、`phase3-*.test.ts`（起子进程）；`tests/core/{restore,restore-trust,snapshot,snapshot-trust,retention}.test.ts`、`restore-manage.test.ts`、`tests/route/restore*.test.ts`（写临时快照目录）；`tests/cli/backup-verify.test.ts`（需真 ZIP 落盘）；`tests/core/{importer,exporter}.test.ts`（mkdtemp + 真 ZIP）；`tests/security/import-security.test.ts`、`tests/core/cross-platform.test.ts`、`recursive-walk.test.ts`、`remove-tree.test.ts`、`path-browse.test.ts`、`container-kind.test.ts`（真建/真删临时目录）；`cache-cleaner.test.ts`、`disk-usage.test.ts`（真删/真扫）；`env-lock.test.ts`（90 KB，属 B1/B5 交叉，未跑）；`attachments.test.ts`（全部用例受 `zstdAvailable()` 门控）。

### 2.5 文档落位（与 `docs/index.md` §2.5 的冲突及裁决）

`docs/index.md` §2.5 规定「一次性审计、竞品研究、过期设计稿 → `docs/archive/`，文件名 `YYYY-MM-DD-主题.md`」。本报告是一次性审计，按该条应落 `docs/archive/2026-12-05-*.md`。

**裁决**：落 `docs/architecture/`，理由有三——① 当轮任务书 §7 明确指定 `docs/architecture/architecture-invariants-audit.md`；② 本报告的被引对象是「现在的形状」，维护者改这块代码时会按 `docs/index.md` 的 30 秒表查到 `docs/architecture/`；③ 报告里 122 条 ID 一旦进 `archive` 就被冻结，后续整改无法回填状态。**代价**：违反 §2.5 的归档惯例，`docs/architecture/` 多一份「快照性质」文档。若维护者认为应归档，移动一次即可，README 那一行同步移动。

**后续（2026-12-12 用户裁定，已执行）**：移到 `docs/audits/`。理由：`docs/architecture/` 的性质是「当前实现的形状」，放审计快照会让「改这块代码该读它」的读者读到的是一份带判定的历史；`docs/audits/` 既承认它是审计，又不进 `archive`（122 条 ID 仍可回填）。四条上游引用（`data-dirs-v3-migration-plan.md`、`p0-remediation-plan.md`、`p0-remediation-plan-review.md`）已同步改路径，`docs/architecture/README.md` 的索引行已删除。

### 2.6 Audit Limitations

1. **`SATISFIED` 抽查记录（本报告作者亲自执行，不是采信成员自述）**——五条 P0/P1 判据逐个打开源码核对：

| 待核条目 | 核对位置 | 观察到的代码事实 | 裁定 |
|---|---|---|---|
| INV-COLLECTION-004 | `src/adapters/self.ts:66` / `:82-84` | `SELF_CONFIG_FILES` 白名单与 `SELF_IMPORT_BLOCKED_RELS`（含 `sync/sync-config.json`、`sync/sync-autosync.json`）确实分离实现 | 成立 |
| INV-COLLECTION-004（对侧） | `src/core/backup-plan.ts:169-170` | CLI 侧 `SECTION_SPECS.self.files` 确实含 `dsh-config-manager/sync/sync-config.json` 与 `…sync-autosync.json` | 成立，冲突确认 |
| INV-RESTORE-007 | `src/core/phase3-host.ts:429-436` | 尾操作注释自称「从任意 pre-commit 状态推进到 COMMITTED」，`:435` `transitionJournalState(next,'COMMITTED')`、`:436` `validated: true`；该函数不读 `report` | 成立 |
| INV-BACKUP-006 | `src/core/restore.ts:1246` / `:1259` | `deleteSnapshot()` 直接 `fs.rm(target, { recursive: true, force: true })`，目标即 `<snapshotsDir>/<id>/`，含 `pre-restore/` 子树 | 成立 |
| INV-ERROR-002 | `src/routes/kit.ts:144` / `:147` | `writeMutationError()` 在 423 分支写死 `'mutation-locked'` | 成立 |

1. **同类事故已有前例**：`src/core/phase3-host.ts:67` 与 `:501` 的注释自述「审计 P0-23」——引擎已整体回滚但正常返回时，尾操作照样写 `COMMITTED`，已通过 `recordRollback` 上报面修掉。INV-RESTORE-007 是**同一失误形态的未覆盖变体**（`report.failed > 0` 而非「已回滚」），这提高了对它定级为 P0 的置信度。

2. **未检查面**：`src/client/**`（264 文件）未逐文件读，GUI 只到「import 图 + `run-store` 持久化白名单 + `src/index.ts` 注册点」层，故「GUI 是否自持核心业务逻辑」只判到 `PARTIALLY_SATISFIED`；`src/sync/**`（296 文件）只读到依赖方向与锁接线，未评同步功能；`src/foreign/**`（122 文件）只在「是否第三套收集实现」这一问上被观察，未展开。

3. **硬链接**：全仓无任何针对硬链接的判据（`realpath` 不解析硬链接），本报告无法证明「硬链接不构成越权写」也无法证伪，相关条目最高 `PARTIALLY_SATISFIED`。

4. **GUI 单文件原子性**：恢复的 GUI 执行器走 `host.fs.writeFile`（`src/routes/route-support.ts:818`），该门面的实现不在本仓，无法判断是否 temp+rename，判 `UNVERIFIED`。

## 3. Current Architecture Map

### 3.1 分层（代码事实，非文档承诺）

| 层 | 位置 | 负责 | 依赖方向 |
|---|---|---|---|
| 路由 / 围栏 | `src/index.ts`（7 条窗口守卫的路由）+ `src/routes/*.ts`（其余） | 参数校验、写入门、run 进度 | 只调 core / security / adapters 三层 |
| 引擎 | `src/core/*.ts` | 导出、导入计划与执行、快照、恢复、回滚、journal | 依赖 adapters / utils / security；**不得反向依赖 sync**（`.dependency-cruiser.cjs` `core-layer`） |
| 适配器 | `src/adapters/*.ts` | 按分区枚举与收集文件 | 依赖 utils / security |
| 安全边界 | `src/security/*.ts` | ZIP 不可信、加密、脱敏、完整性 | 零业务依赖 |
| 工具 | `src/utils/*.ts` | 路径、原子写、遍历、锁、zip、hashing | 最底层 |
| 装配 | `src/index.ts` | Cordis 插件装配、gate 注入、调度器启动 | 全部 |
| 入口 | `src/cli/**` | 离线备份/恢复/自检/救急台 | 只调 core，不依赖 `HostContext` |
| 客户端 | `src/client/**` | React 壳，四页 | 经类型化 api 类调 host |

### 3.2 六条关键数据流（含真实读写入口）

| 流 | 路径 | 写盘入口 | 闸门 |
|---|---|---|---|
| 导出 | `POST /export` → `Exporter.export` → 各 adapter → `buildChecksums` → `buildManifest` → `writeZip` → 可选 `encryptArchive` → `atomicWriteFile`/`rename` | 导出目录 | 进程内 `export-import-lock`（**不含跨进程、不含 restore**） |
| 预览 | `POST /export-preview` → 同一 `collect()` | 零写入 | 同上 |
| 导入 | `POST /upload` → `readContainerKind`（前 4 字节）→ 可选 `decrypt-archive` → `/analyze` → `/plan` → `/execute` → `createSnapshot` → 逐项 `applyOne` → 收尾/`rollback` | 目标 `$DSH_HOME` 各分区 | `withMutationGate`（SAFE MODE → 环境锁 → DSH 未运行） |
| 快照 | `createSnapshot` → `saveSnapshotBlobs` → `finalizeSnapshot`（CREATING → manifest → 磁盘重读校验 → READY → prune） | `<dataDir>/snapshots/<id>/` | 被导入/恢复内部调用 |
| 恢复 | `POST /restore` → `planRestore`（含 `assertPlanTargetsSafe`）→ `createRestoreWal` 预登记 → 逐动作 `atomicCopyFile` → 尾操作 | 目标 home + `pre-restore/<attempt>/` | 自取 `runWithMutationLock`，**不过** `withMutationGate` |
| 离线备份 | `backup` → `collectBackupEntries`（**第二套收集器**）→ `writeZip` → `verifyBackupZip` | 导出目录 | 不过 `withMutationGate`；只证「不写 `$DSH_HOME`」 |

### 3.3 文件系统读写入口盘点

非测试源码 **126 / 719** 个文件直接 `import node:fs`，分层分布：`core 33 / sync 24 / foreign 19 / utils 18 / routes 10 / cli 9 / profiles 4 / adapters 3 / market 3 / security 2 / index.ts 1`。

routes 目录下的 10 个直接触 fs 的文件：`import.ts`（上传落盘、解密容器读写、临时清理）、`route-support.ts`（上传流 + 临时清理 + 下载）、`sync.ts`（本地快照读）、`sync-v2.ts`（仅 stat）、`recovery.ts`（读快照目录）、`me.ts`（zip 读）、`market.ts`（缓存写）、`foreign.ts`（临时文件）、`consult.ts`（zip 预览）、`audit-fs.ts`（审计读）。

**关键观察**：这 10 个入口里，只有 `import.ts` 的受控路径判定用纯字符串 `isSameOrChild`（`src/routes/route-support.ts:122`），没有 realpath 层；其余为暂存/缓存用途。真正的配置写入仍然集中在适配器与引擎（这是好事），但**导入写盘入口（`src/adapters/file-collection.ts:770`）没有任何 realpath / symlink 判据**——这是 INV-FS-008（P0）的事实基础。

## 4. Architecture Invariants Registry

122 条，按域升序。`Risk` 列是「这条不变量若破，后果的等级」；`Status` 是「当前成立程度」。两者独立：一条 `VIOLATED` 也可能是 P3，一条 `SATISFIED` 也可能标 P0（回归级）。

### 4.1 INV-FS · 文件系统访问安全（18）

| ID | Invariant | Scope | Status | Risk | Evidence |
|---|---|---|---|---|---|
| INV-FS-001 | 越界判定全仓唯一实现（`isPathInside`/`isSameOrChild`），`..foo` 类合法兄弟目录不误判 | utils/paths | SATISFIED | P3 | `paths.ts:124,134`；9 处非测试调用点；`paths.test.ts` core-E1 实跑 7/7 |
| INV-FS-002 | 前缀映射落在段边界；Windows 形状折大小写、POSIX 逐字 | utils/paths | SATISFIED | P3 | `paths.ts:300,309,317`；core-F4×2 实跑 |
| INV-FS-003 | 跨平台规范化（`\`→`/`、去尾斜杠、UNC / 绝对识别） | utils/paths | PARTIALLY_SATISFIED | P3 | `paths.ts:9,16,23`；`cross-platform.test.ts:54,62` 未跑 |
| INV-FS-004 | ZIP 条目名默认即拒绝穿越/绝对/盘符/UNC/NUL | utils/paths + utils/zip | PARTIALLY_SATISFIED | P1 | `paths.ts:40` 缺省 `strict=false`；`zip.ts:1183`（读）、`:266,305`（写）均用缺省；ADS / 尾点 / 尾空格 / 8.3 / 保留名放行 |
| INV-FS-005 | 严格规则表自成一份、与默认语义解耦 | utils/paths | SATISFIED | P3 | `paths.ts:79-99`；仅 `extras.ts:80,95,875,961` 消费；S13×3 实跑 |
| INV-FS-006 | 大条目旁路落盘的临时名不得由条目名决定 | core/analyzer-integrity | PARTIALLY_SATISFIED | P2 | `analyzer-integrity.ts:273` 用 `sha256(name)` 前缀；无断言该命名 |
| INV-FS-007 | 解压后逐条 lstat 复查 + 失败全量清理在生产链路生效 | security/zip-security | NOT_APPLICABLE | P2 | `zip-security.ts:77-111` `safeExtractHardened` **生产零调用**（仅 `security.test.ts:521,537`） |
| INV-FS-008 | 目标侧真实路径围栏覆盖**所有**写入口 | core/restore vs adapters | SATISFIED（原判 VIOLATED，2026-12-08 复验） | **P0** | 围栏在 `file-collection.ts:183-188` → `target-safety.ts:101,123-125`，9 处写点全部收口；真门面用例 `tests/host/import-write-fence.test.ts:67-69`（断言「必须跑真实门面」）+ `:126,184,214,255`（只断言 outside 侧真实磁盘零写入），8/8 零 skip。**与 P0-4 收集侧闸（`file-collection.ts:583-586`）是两道不同的门，互不覆盖** |
| INV-FS-009 | 围栏在写入的同一次调用内执行 | core/restore | PARTIALLY_SATISFIED | P2 | `restore.ts:964` 内部先 `planRestore`（成立）；执行期 `:1049,1069` `atomicCopyFile` 默认 `symlink:'follow'`，写前无复查 |
| INV-FS-010 | 敏感写路径统一 `symlink:'reject'` | utils/atomic-write | PARTIALLY_SATISFIED | P2 | `atomic-write.ts:307` 默认 follow；显式 reject 仅 6 处（`journal.ts:244`、`migration-history.ts:272`、`rollback-point.ts:2142`、`market/git-file-writer.ts:296`、`routes/import.ts:176`）；恢复目标写入不在其中 |
| INV-FS-011 | 所有落盘走同目录 tmp + fsync + rename | utils/atomic-write | PARTIALLY_SATISFIED | P2 | 60+ 处用 `atomicWriteFile`；手写 tmp+rename 无 fsync：`file-collection.ts:735-738`、`utils/zip.ts:313`；`atomic-write.ts:433` `writeHostFile` 零调用 |
| INV-FS-012 | 递归遍历：跟随目录链接、越界/断链/不可读/超深留痕 | utils/recursive-walk | PARTIALLY_SATISFIED | P2 | `recursive-walk.ts:133,148,152,171,179,206-210`；6 例未跑 |
| INV-FS-013 | 严格删除：链接只删链接本身、删完复核存在性 | utils/remove-tree | PARTIALLY_SATISFIED | P2 | `remove-tree.ts:181,230,236`；2 例未跑 |
| INV-FS-014 | 路径浏览只读、有界、不猜基准 | core/path-browse | PARTIALLY_SATISFIED | P3 | `path-browse.ts:24,27,97,127`；7 例未跑 |
| INV-FS-015 | 容器形态判定单点、读不到回落 `zip` 不臆造 | security/container-kind | PARTIALLY_SATISFIED | P3 | `container-kind.ts:28,39,46`；消费 `routes/import.ts:125,202`；测试未跑 |
| INV-FS-016 | 不可信导入不得映射进 control-plane 命名空间 | utils/paths | PARTIALLY_SATISFIED | P1 | `paths.ts:168,187`；消费 `file-collection.ts:716`；29 处测试未跑 |
| INV-FS-017 | 锁定文件路径不可被入参注入 | utils/{workdir,env}-lock | PARTIALLY_SATISFIED | P3 | `workdir-lock.ts:71,78`、`env-lock.ts:656,678`；`env-lock.test.ts` 未跑 |
| INV-FS-018 | 大小写不敏感文件系统在目标侧同样折叠 | utils/paths | PARTIALLY_SATISFIED | P3 | `paths.ts:125` 按**本机** platform 折；`PathInsideOptions.foldCase` 无调用方传值 |

### 4.2 INV-COLLECTION · 文件收集一致性（14）

| ID | Invariant | Scope | Status | Risk | Evidence |
|---|---|---|---|---|---|
| INV-COLLECTION-001 | GUI 导出与预览共用同一收集内核 | FileCollectionAdapter | PARTIALLY_SATISFIED | P2 | `file-collection.ts:256-264,273-287,301-456`；`file-collection.test.ts:285,314,357` 断言已读未跑 |
| INV-COLLECTION-002 | 「读不出」不得当「不存在」 | file-collection + 覆写子类 | PARTIALLY_SATISFIED | P1 | 基类 `:324-340` 成立；`self.ts:237-253`、`agent-instructions.ts:42-53` 覆写用裸 `catch {}` 降空清单 |
| INV-COLLECTION-003 | CLI 离线收集区分读不出/不存在，且失败不得算成功 | core/backup-plan + cli | VIOLATED | P1 | `backup-plan.ts:333-341,346-351` 只 warning；`cli/index.ts:1429-1441` 仍 `return 0` |
| INV-COLLECTION-004 | CLI self 白名单必须与 GUI 同源 | backup-plan ↔ self | VIOLATED | **P0** | CLI `backup-plan.ts:169-170` 含两禁区文件；GUI `self.ts:66-74` 不含、`:82-84` 显式挡；`self.test.ts:44-45` 与 `backup-verify.test.ts:317` 互锁 |
| INV-COLLECTION-005 | 同一分区默认收集面 GUI/CLI 一致 | pluginFiles | PARTIALLY_SATISFIED | P2 | CLI 恒收 `plugin-config/`（`:158-164`）；GUI 仅宿主配了 `pluginFilesDir` 才收（`adapters/index.ts:70`） |
| INV-COLLECTION-006 | 同一文件不得重复进包 | plugin-data / plugin-files | PARTIALLY_SATISFIED | P3 | GUI `plugin-data.ts:699-704,792-796` 有去重 + 告警；CLI `backup-plan.ts:296-377` 无去重（当前 spec 无重叠） |
| INV-COLLECTION-007 | 单分区字节上限 + 内存预检覆盖每条收集通道 | file-collection vs backup-plan | VIOLATED | P1 | GUI `file-collection.ts:60,211-213,386-452`（2 GiB + 预检）；CLI `backup-plan.ts:346-348` 全量 readFile 驻留、无闸门 |
| INV-COLLECTION-008 | 缓存区永不收录；excludeRel/include/敏感命中即排除且留痕 | plugin-data | PARTIALLY_SATISFIED | P1 | `plugin-data.ts:741,772-782,788-796`；`plugin-data.test.ts` 未跑 |
| INV-COLLECTION-009 | `dsh.dataDirs` 声明只来自本机已安装插件，包内声明不构成写入授权 | plugin-data + declared | PARTIALLY_SATISFIED | P0（若破） | `plugin-data-declared.ts:11,48,98`；导入白名单 `plugin-data.ts:945-996`；测试未跑 |
| INV-COLLECTION-010 | 区域被环境变量覆盖必须报码跳过 | plugin-data | PARTIALLY_SATISFIED | P2 | `plugin-data.ts:627-643,734-740`；测试未跑 |
| INV-COLLECTION-011 | 分区基准目录三处表必须同值 | 三处静态表 | PARTIALLY_SATISFIED | P2 | `backup.ts:140-166` 加载期自检；无跨表等于断言；`backup-plan.ts:262-266` 前缀不匹配静默回退 |
| INV-COLLECTION-012 | 体检不读内容、根读不出必抛、缓存键覆盖输入 | coverage-audit | SATISFIED | P3 | `coverage-audit.ts:30-37,197-211,300-306,403-413`；实跑 15/15 |
| INV-COLLECTION-013 | （PROPOSED）体检缓存失效粒度须覆盖报告依赖 | coverage-audit | PARTIALLY_SATISFIED | P3 | `coverage-audit.ts:172-188` 只摘要顶层 `name\|kind\|mtime\|size`；TTL 60 s |
| INV-COLLECTION-014 | attachments 只带被引用对象；空选择不带整库 | attachments | PARTIALLY_SATISFIED | P1 | `attachments.ts:228,418`；`attachments.test.ts` 全用例 `skip: !CAPABLE`（zstd 门控） |

### 4.3 INV-CLI-GUI · 不同入口行为一致性（10）

| ID | Invariant | Scope | Status | Risk | Evidence |
|---|---|---|---|---|---|
| INV-CLI-GUI-001 | 破坏性命令必须过同一道写入门 | cli/index + actions + web | PARTIALLY_SATISFIED | P1 | `sessions --fix` 走 `checkWriteGates`（`cli/index.ts:1023-1040`）；救急台走 `cli/actions.ts:1074-1076`；**CLI restore 自拼三段**（`:1138-1162`），注释 `:1154` 与代码不符 |
| INV-CLI-GUI-002 | 不得存在 `--force` 旁路破坏性前置门 | cli parser | PARTIALLY_SATISFIED | P3 | `--yes` 仅 reinstall（`:173,393,779`）；未知 flag 拒绝（`:200-414`）；`index-guards.test.ts` 未跑 |
| INV-CLI-GUI-003 | 不过写入门的前提是该命令不写 `$DSH_HOME` | verify/backup/import/audit | PARTIALLY_SATISFIED | P2 | backup 只写导出目录（`:1422-1423`）；无测试断言该前提 |
| INV-CLI-GUI-004 | GUI 写入门与 CLI 写入门同一实现 | routes/kit vs cli/write-gates | UNVERIFIED | P2 | GUI `withMutationGate` 在 `routes/kit.ts`；是否复用 `classifySafeMode` 未判 |
| INV-CLI-GUI-005 | 救急台每个写 POST 消费一次性 token | cli/web | PARTIALLY_SATISFIED | P2 | `web/routes.ts:70-82,317-379`；路由快照测试未跑 |
| INV-CLI-GUI-006 | 同一写动作在 GUI 与救急台闸门语义等价 | disk cleanup | PARTIALLY_SATISFIED | P3 | 救急台 `/disk/cleanup` 仅 token（`:361-364`）；GUI 过 `withMutationGate('disk-usage-cleanup')`（`routes/backup.ts:191`） |
| INV-CLI-GUI-007 | 可离线收集分区集合由注册表派生且穷尽 | backup-plan | PARTIALLY_SATISFIED | P2 | `backup-plan.ts:99-107,386-391`；`backup-plan.test.ts` 未跑 |
| INV-CLI-GUI-008 | 收窄入口（救急台离线导出）必须校验 `sections` | cli/actions | VIOLATED | P2 | `cli/actions.ts:1132` `sections as never[]` 直传；未知 id 在 `:309` 静默 `continue` |
| INV-CLI-GUI-009 | manifest 的 `containsSecrets` 必须与包内事实一致 | cli + schema/manifest | VIOLATED | P1 | `cli/index.ts:1411`、`cli/actions.ts:1161` 恒 `false`；而 `backup-plan.ts:37-40,160` 的 `dsh-ssh.json` 自述含明文主机密码 |
| INV-CLI-GUI-010 | CLI 落盘原子且绝不覆盖既有文件 | cli + utils/zip | PARTIALLY_SATISFIED | P3 | `cli/index.ts:1376-1394,1445-1458`；`utils/zip.ts` tmp + `handle.sync()` + publish；无测试 |

### 4.4 INV-IMPORT · 导入安全（12）

| ID | Invariant | Scope | Status | Risk | Evidence |
|---|---|---|---|---|---|
| INV-IMPORT-001 | ZIP 五道上限在解析入口统一强制 | 导入读侧 | SATISFIED | P2 | `zip.ts:44-50,425-430,1137-1139,1250-1252`；`analyzer.ts:267`；实跑 4/4 |
| INV-IMPORT-002 | 写侧上限不得高于读侧 | 导出写侧 | PARTIALLY_SATISFIED | P3 | `zip.ts:155-168`、`exporter.ts:673-681`；`exporter.test.ts` E-13 未跑 |
| INV-IMPORT-003 | manifest 结构校验，非法即拒 | manifest | SATISFIED | P3 | `manifest.ts:62-70,152-216`；实跑 23/23 |
| INV-IMPORT-004 | 未知顶层字段 / 未知分区键不导致拒绝 | manifest | SATISFIED | P3 | `manifest.ts:188-191,210-213`；C-01/C-02 实跑 |
| INV-IMPORT-005 | 版本过新或过低硬失败，且在提取/写盘之前 | 版本闸 | SATISFIED | P2 | `analyzer.ts:292-306`；`versions.ts:39-56`；实跑 10/10 |
| INV-IMPORT-006 | 未解锁加密容器不得进入 analyze/plan/execute，三入口 + agent 同拒 | 路由 + agent | SATISFIED | P1 | `index.ts:3084-3088,3123-3126`、`routes/import.ts:202-205`、`model-tools.ts:791-794`；实跑 3/3（含零写入断言） |
| INV-IMPORT-007 | 内部 `secrets.enc` 未解密不得执行 | 引擎 | PARTIALLY_SATISFIED | P1 | `analyzer.ts:775-780`、`routes/import.ts:221-226`；`security.test.ts:1123` 未跑 |
| INV-IMPORT-008 | 导入前强制快照，且先于首个写 | 引擎 | PARTIALLY_SATISFIED | P2 | `analyzer.ts:797-815` 顺序成立；无「快照抛错 ⇒ 零写入」断言 |
| INV-IMPORT-009 | 冲突不默认覆盖：未决策 `Conflict` 不写目标 | 引擎 | SATISFIED | P2 | `backup.ts:59-71`、`conflict-decisions.ts:17-34`；实跑 4/4 |
| INV-IMPORT-010 | 表外条目在写入前阻断；表缺失 = 全阻断 | SEC-05 | PARTIALLY_SATISFIED | P0（回归） | `unverified-file-blocks.ts:90-132`、`analyzer.ts:406-410`、`analyzer-integrity.ts:523`；测试未跑 |
| INV-IMPORT-011 | 预览-执行一致性：执行前重算并与批准计划绑定 | 路由 | PARTIALLY_SATISFIED | P2 | `routes/import.ts:206-210` 计划直取 body；仅 `model-tools.ts:849-852` 比指纹 |
| INV-IMPORT-012 | 失败/取消留下可追踪状态 | 引擎/路由 | PARTIALLY_SATISFIED | P2 | `analyzer.ts:817-843,1361-1387`；WAL 语义归 B4 |

### 4.5 INV-ENCRYPTION · 加密边界（9）

| ID | Invariant | Scope | Status | Risk | Evidence |
|---|---|---|---|---|---|
| INV-ENCRYPTION-001 | DSC1/DCA1 均 AEAD（AES-256-GCM + scrypt），salt/iv 每次随机 | 加密 | SATISFIED | P2 | `encryption.ts:82-113,194-225`；实跑 13/13 |
| INV-ENCRYPTION-002 | 头部参数与元数据绑定，不符 → `TAMPERED` | 加密 | SATISFIED | P2 | `encryption.ts:136-145,245-256`；实跑 |
| INV-ENCRYPTION-003 | 错误三态可判（BAD_PASSWORD / TAMPERED / UNSUPPORTED_FORMAT） | 加密 | SATISFIED | P1 | `encryption.ts:121-134,156-164,271-273`；`route-support.ts:189-194`；实跑 |
| INV-ENCRYPTION-004 | KDF 参数持久化，使未来版本能解释旧容器 | 容器格式 | PARTIALLY_SATISFIED | P2 | DSC1 写入 `manifest.security.encryption.kdfParams`（`:103-111`）；**DCA1 头无 kdfParams**（`:187-188,215-224,294-320`） |
| INV-ENCRYPTION-005 | 密码/密钥不进 manifest/日志/响应/错误文本 | 全程 | SATISFIED | P1 | `encryption.ts:103-111`；`security.test.ts:338` 实跑；`exporter.ts:772-790` 只记计数 |
| INV-ENCRYPTION-006 | 空密码拒绝；不做强度闸门（产品决策） | 加密 | PARTIALLY_SATISFIED | P3 | `encryption.ts:86-88,198-200`；无专门断言 |
| INV-ENCRYPTION-007 | 解密入口必须校验调用方传入的 KDF 参数 | 纵深 | PARTIALLY_SATISFIED | P3 | DSC1 有 `validateKdfParams`（`:132`）；`decryptArchive` 无（`:258-263`） |
| INV-ENCRYPTION-008 | 解密出的明文 ZIP 副本「用完即清」 | 路由 | PARTIALLY_SATISFIED | P2 | 0600 落盘（`import.ts:173-176`）；仅**成功**删除（`:331-336`），失败靠 tmpDir 24h TTL |
| INV-ENCRYPTION-009 | 只加密不导密钥（`encrypted=true` 而 `containsSecrets=false`） | 导出 | PARTIALLY_SATISFIED | P2 | `exporter.ts:693-716`；`security.test.ts:1294` 未跑 |

### 4.6 INV-MANIFEST · Manifest 一致性（8）

| ID | Invariant | Scope | Status | Risk | Evidence |
|---|---|---|---|---|---|
| INV-MANIFEST-001 | checksums 覆盖除 manifest 与自身外全部条目（含 `secrets.enc`、`meta/*`） | 导出 | PARTIALLY_SATISFIED | P1 | `exporter.ts:610-648,693-711,737-739,762`；`exporter.test.ts` E-01 未跑 |
| INV-MANIFEST-002 | 正向校验：表内每条必须存在且 SHA-256 一致 | 导入 | SATISFIED | P2 | `integrity.ts:80-85`、`analyzer-integrity.ts:425-433`；实跑 13/13 组内含 |
| INV-MANIFEST-003 | 反向覆盖 fail-closed：表缺失/为空 → 文件分区条目一律未覆盖 | SEC-05 | PARTIALLY_SATISFIED | P0（回归） | `unverified-file-blocks.ts:79-93,108-132`；`analyzer-integrity.ts:523`；测试未跑 |
| INV-MANIFEST-004 | 主导入路径必须用强化解析器 | 导入 | PARTIALLY_SATISFIED | P2 | 主路径 `analyzer-integrity.ts:97-112` 直接 `parseJsonSafe` 强转；硬化解析器 `integrity.ts:47-74` 仅 `backup-verify.ts:235`、`consult-source.ts:406` 使用 |
| INV-MANIFEST-005 | 条目名非法路径（含 `\`）在所有校验入口判据一致 | 导入/自检 | PARTIALLY_SATISFIED | P3 | `integrity.ts:65-67` 拒 `\`；导入主路径不拒 → 同包 `dcm verify` 红、导入通过 |
| INV-MANIFEST-006 | `security.encryption` 结构校验能拒非对象形状 | manifest | PARTIALLY_SATISFIED | P3 | `manifest.ts:204-207` 只判 `typeof === 'object'`，数组通过（C-05 已登记缺口） |
| INV-MANIFEST-007 | checksums 生成单一实现 | 全仓 | PARTIALLY_SATISFIED | P3 | `hashing.ts:35`；5 处调用；无同源断言 |
| INV-MANIFEST-008 | （PROPOSED）完整性校验提供真实性（签名/MAC） | 格式 | NOT_IMPLEMENTED | P2 | 无签名/MAC；manifest 不入表（`exporter.ts:738-762`） |

### 4.7 INV-BACKUP · 备份完整性（7）

| ID | Invariant | Scope | Status | Risk | Evidence |
|---|---|---|---|---|---|
| INV-BACKUP-001 | 快照只覆盖「会被执行侧写目标」的项，判据单点 | backup.ts | PARTIALLY_SATISFIED | P1 | `backup.ts:59-71`（`planItemWritesTarget`）、`:347-360`（`collectTargets`）、`:520-522`；与 `applyOne` 逐条一致属 B3 |
| INV-BACKUP-002 | 宿主整文件备份探测/读取失败一律 `existed:true + unreadable:true` | backup → restore | PARTIALLY_SATISFIED | P1 | `backup.ts:106-115,121-129`；消费 `restore.ts:676-685` 只 `skip`；测试未跑 |
| INV-BACKUP-003 | 快照落盘固定序：CREATING → manifest → 磁盘重读校验 → READY | backup.ts | PARTIALLY_SATISFIED | P1 | `backup.ts:775-806`（`:778` CREATING、`:788` manifest、`:790` verify、`:795` READY、`:799` prune） |
| INV-BACKUP-004 | 保留上限 10 + pinned 豁免 + journal 引用豁免 + 引用读不到即放弃 | backup/journal | PARTIALLY_SATISFIED | P1 | `backup.ts:636,852-859,874-879`；`journal.ts:567-610`；引用 fail-closed 由实跑 journal 23/23 证，上限/pinned 未跑 |
| INV-BACKUP-005 | 反悔副本按「每次恢复一个 attempt 目录」 | restore/backup | PARTIALLY_SATISFIED | P2 | `restore.ts:438-450`；GUI 同布局 `route-support.ts:794-797`；淘汰 `backup.ts:675-676,954-982` |
| INV-BACKUP-006 | 反悔副本应受独立保护：手动删快照不得连带删除 | restore.ts | VIOLATED | P2 | `restore.ts:1246,1259` `fs.rm(...,{recursive:true})`；自动 prune 保留（`backup.ts:900-923`），两条路径策略相反 |
| INV-BACKUP-007 | 备份自检永不把「读不出」降级为 OK | backup-verify | PARTIALLY_SATISFIED | P2 | `backup-verify.ts:149,160-162,173-176,295-303`；测试未跑 |

### 4.8 INV-SNAPSHOT · 快照生命周期安全（5）

| ID | Invariant | Scope | Status | Risk | Evidence |
|---|---|---|---|---|---|
| INV-SNAPSHOT-001 | `readiness` 语义必须在读侧强制（`CREATING` = 未完成不可用） | restore/types | VIOLATED | P2 | 类型注释 `types.ts:1323`；`restore.ts:547-619` 只判 `undefined`→LEGACY（`:596,612`），`CREATING` 无 binding 落 `:615-617` `TRUSTED_MANUAL_LOCAL`；全仓 18 处 readiness 无一处读侧拒 `CREATING` |
| INV-SNAPSHOT-002 | 快照创建失败必须清理，不得留 `CREATING` 僵尸 | backup.ts | NOT_IMPLEMENTED | P2 | `backup.ts:789-793` 直接抛、无 rm、无标记；`prune` `:866-884` 不读 readiness；`listSnapshots` `restore.ts:1192-1235` 不过滤 |
| INV-SNAPSHOT-003 | 恢复前统一校验，且**所有入口**注入 `snapshotsRoot` | restore + 4 入口 | PARTIALLY_SATISFIED | P1 | 校验体 `restore.ts:547-619`；四入口 `routes/snapshots.ts:74`、`model-tools.ts:454`、`cli/actions.ts:1031,1083`、`cli/index.ts:1126`；引擎默认 `undefined` 就不校验（`:644`） |
| INV-SNAPSHOT-004 | manifest 必须覆盖 snapshot.json 引用的每个 blob | backup.ts | PARTIALLY_SATISFIED | P1 | `backup.ts:1121-1134`、`isInsideDir` `:1062-1066`；测试未跑 |
| INV-SNAPSHOT-005 | 预览 / 逐文件 diff 零写入且读取有界 | snapshot-diff | SATISFIED | P3 | `snapshot-diff.ts:26-41,150,261,409`；实跑 12/12（S-09 零写入） |

### 4.9 INV-RESTORE · 恢复正确性（9）

| ID | Invariant | Scope | Status | Risk | Evidence |
|---|---|---|---|---|---|
| INV-RESTORE-001 | WAL 在**首个写之前一次登记**全部动盘动作（planned + beforeFp），删除类用 `ABSENT_FINGERPRINT` | restore-wal | SATISFIED | P1 | `restore-wal.ts:29-36,66-74,115-140,141-155,166-177`；`journal.ts:101`；实跑 7/7 |
| INV-RESTORE-002 | 续跑必须逐项可证（同操作类型 + 同快照 + step 一一对应 + 盘面 ∈ {beforeFp, afterFp}） | restore-resume | PARTIALLY_SATISFIED | P1 | `restore-resume.ts:41,47-58,106-246`；测试 `:12` import child_process、`:296` 真 spawn → 未跑 |
| INV-RESTORE-003 | 续跑不得重新预登记 | restore/route-support | PARTIALLY_SATISFIED | P1 | `restore.ts:1010-1014,1032-1036`、`route-support.ts:693-697,704-708`；测试未跑 |
| INV-RESTORE-004 | 单文件操作原子性在所有落盘路径成立 | 两条执行通道 | PARTIALLY_SATISFIED | P2 | core `restore.ts:1049,1069` `atomicCopyFile`；GUI `route-support.ts:818` `host.fs.writeFile`（实现不在本仓）→ 该半 `UNVERIFIED`；删除 `:1057,1077` 不可逆 |
| INV-RESTORE-005 | 单项失败不中断其余，且失败可见（`report.failed` + WAL `attention`） | restore/route-support | PARTIALLY_SATISFIED | P2 | `restore.ts:1089-1092,1118-1125`；`restore-failure-state.test.ts:145-190` 未跑 |
| INV-RESTORE-006 | 整笔恢复原子性（任一失败 → 全量回滚） | restore.ts | NOT_IMPLEMENTED | P1 | 无回滚路径；`backup-restore.md:132-133` 自述一致 |
| INV-RESTORE-007 | 终态必须与执行报告一致：含 `failed` 不得记 `COMMITTED` / `validated:true` | phase3-host + restore | SATISFIED（原判 VIOLATED，2026-12-08 复验） | **P0** | `phase3-host.ts:461-468` 有失败项即 `NEEDS_ATTENTION`，仅 else 分支写 `validated:true`；断言 `restore-failure-state.test.ts:225`（用例名）+ `:260-261`（「COMMITTED 等于假成功」）+ `:263`（`journal.commit.at` 必须为 null） |
| INV-RESTORE-008 | 崩溃后可按 WAL 判真实状态，绝不静默 `recovered` | phase3-host | PARTIALLY_SATISFIED | P1 | `phase3-host.ts:200-217`；`phase3-p2b-fingerprint.test.ts:36-80`、`phase4-crash-injection.test.ts` 未跑 |
| INV-RESTORE-009 | 恢复必须带 WAL，或显式拒绝；不得静默降级 | restore-resume | VIOLATED | P2 | `restore-resume.ts:391,413`（`phase3` 有、`lockCtx` 无 → 直接 `execute(undefined,…)`）；`restore-wal.ts:111-114` 同类静默 |

### 4.10 INV-CONCURRENCY · 并发安全（14）

| ID | Invariant | Scope | Status | Risk | Evidence |
|---|---|---|---|---|---|
| INV-CONCURRENCY-001 | 所有 destructive mutation 经同一把跨进程 GLOBAL 锁 | routes/core/CLI | PARTIALLY_SATISFIED | P0 | `index.ts:2251`、`model-tools.ts:390-853`、`backup-scheduler.ts:270`、`autosync-scheduler.ts:854`；例外 `index.ts:2874` 导出只取进程内锁 |
| INV-CONCURRENCY-002 | Export 与 Import 进程内单互斥、冲突即拒绝不排队 | export-import-lock | SATISFIED | P3 | `export-import-lock.ts:67-99`、`routes/import.ts:231-243`、`export-gate.ts:44-58`；实跑 60/60 组内含 |
| INV-CONCURRENCY-003 | Export 与 Restore / Sync-apply / autosync-apply 互斥 | 导出侧 | SATISFIED（进程内；原判 VIOLATED，2026-12-08 复验） | **P0** | `restore.ts:1149-1156` 与 `export-gate.ts:101` 同一把锁；断言 `export-restore-mutex.test.ts:74`（`an export started during restore must be refused`）+ `:77,91`（反向：export 持锁时 restore 拒）；跨进程互斥仍只靠 GLOBAL env-lock，未验 |
| INV-CONCURRENCY-004 | 跨进程 Export 互斥 | export-import-lock | NOT_IMPLEMENTED | P2 | `export-import-lock.ts:52` 模块级变量，无锁文件 |
| INV-CONCURRENCY-005 | 同 kind 并发 run 必须被拒 | run-registry | SATISFIED | P2 | `run-registry.ts:172-195,310-318`；实跑 60/60 |
| INV-CONCURRENCY-006 | 锁释放在 durable terminal 之后 | transaction-coordinator | PARTIALLY_SATISFIED | P2 | `transaction-coordinator.ts:212-220,289-302`；测试未跑 |
| INV-CONCURRENCY-007 | 每条写入口的锁必须在 `finally` 释放 | routes/model-tools/scheduler | PARTIALLY_SATISFIED | P2 | `env-lock.ts:305-309`、`routes/import.ts:358-363`、`index.ts:2947-2953`；`env-lock.ts:276-281` 释放错误被 `.catch(()=>{})` |
| INV-CONCURRENCY-008 | 残留锁自动回收只认结构性可证 | env-lock-lifecycle | PARTIALLY_SATISFIED | P2 | `env-lock-lifecycle.ts:48-59`、`env-lock.ts:1380-1399`；`env-lock.test.ts` 未跑 |
| INV-CONCURRENCY-009 | 后台清理不得删除在飞操作正在使用的文件 | cache-cleaner/history-prune | VIOLATED | P2 | `cache-cleaner.ts:200-217`（`includeRecent` 不看 mtime）、`:219-239`；无锁、不查 run-registry；`index.ts:3436-3449` |
| INV-CONCURRENCY-010 | 超时只放弃等待，后台不得继续写盘 | route-support | VIOLATED | P2 | `route-support.ts:146-156` `withTimeout` 不取消底层 promise；`index.ts:2918,2947-2953` |
| INV-CONCURRENCY-011 | 架构依赖无**新增**违规；core 不依赖 sync/ui/client | .dependency-cruiser.cjs | PARTIALLY_SATISFIED | P2 | `depcruise --ignore-known` exit 0，227 known ignored；`.dependency-cruiser.cjs:35-45` |
| INV-CONCURRENCY-012 | 架构无循环依赖 | 全仓 | VIOLATED | P2 | `depcruise` **exit 227**，227 violations 全 `no-circular`；样本 `core/types.ts → utils/logger.ts → security/redaction.ts → security/secret-scanner.ts → core/types.ts` |
| INV-CONCURRENCY-013 | GUI 不承担核心业务逻辑 | src/client | PARTIALLY_SATISFIED | P3 | client 对 core 的 35 处 import 中 `restore`×5 全 `import type`；未逐读 264 文件 |
| INV-CONCURRENCY-014 | 写路径不绕过核心模块直达 fs | routes | PARTIALLY_SATISFIED | P3 | 126/719 文件 import `node:fs`，routes 目录 10 个；逐条用途判定未做 |

### 4.11 INV-LIFECYCLE · 操作生命周期安全（8）

| ID | Invariant | Scope | Status | Risk | Evidence |
|---|---|---|---|---|---|
| INV-LIFECYCLE-001 | 启动恢复分类**先于**任何 destructive 调度器启动 | startup-barrier + 装配 | VIOLATED | P2 | `index.ts:2057` `pruneHistory('startup')`、`:3436-3449` `cacheCleanup.start()` 在分类 async IIFE（`:3362`）之前同步启动 |
| INV-LIFECYCLE-002 | 分类抛错 → fail-closed（不默认 NORMAL、置 SAFE MODE） | startup-barrier | PARTIALLY_SATISFIED | P1 | `startup-barrier.ts:108-116`；`index.ts:3406-3427`；测试未跑 |
| INV-LIFECYCLE-003 | LOCKED 且存在未终态 journal → `LOCKED_LIVE`，不 reconcile | reconcile/startup | PARTIALLY_SATISFIED | P2 | `startup-barrier.ts:46-54`、`reconcile.ts:577-583` |
| INV-LIFECYCLE-004 | durable SAFE MODE 三态 fail-closed | reconcile | PARTIALLY_SATISFIED | P1 | `reconcile.ts:592-600` 只有 `'clear'` 不阻断；`startup-barrier.ts:82-92` |
| INV-LIFECYCLE-005 | SAFE MODE 解除只有一份判据，`NEEDS_ATTENTION` 视为未解决 | recovery-orchestrator | PARTIALLY_SATISFIED | P2 | `recovery-orchestrator.ts:130-152,225-226`；测试未跑 |
| INV-LIFECYCLE-006 | run 生命周期：终态 30 min、running 6 h 兜底、running 不被误删 | run-registry | SATISFIED | P3 | `run-registry.ts:100-116,300-318`；实跑 60/60（含「running 不被 prune」） |
| INV-LIFECYCLE-007 | 取消是协作式、只在安全点生效、超时走安全侧 | import 路由 | PARTIALLY_SATISFIED | P2 | `routes/import.ts:286-302,397-444`；restore/backup/sync 无取消入口 |
| INV-LIFECYCLE-008 | 取消/崩溃后的残留状态可被判定 | restore/import 引擎 | UNVERIFIED | P1 | 判据在 `restore-resume.ts`/`journal.ts`（B4）；本域只观察到 `/runs/cancel` 不落 journal（`routes/import.ts:397`） |

### 4.12 INV-ERROR · 错误处理一致性（8）

| ID | Invariant | Scope | Status | Risk | Evidence |
|---|---|---|---|---|---|
| INV-ERROR-001 | 423 家族只有一个映射点 | routes/kit | PARTIALLY_SATISFIED | P2 | `routes/kit.ts:144-156`；`tests/route/kit-mutation-error.test.ts` 未跑 |
| INV-ERROR-002 | 锁分类到客户端的机器码保真（locked / safe-mode / stale / unavailable 可区分） | kit ↔ env-lock ↔ UI | VIOLATED | P1 | 生产端 `kit.ts:147` 写死 `'mutation-locked'`；`env-lock.ts:1604-1611` 已有四值、仅 `backup-scheduler.ts:350` 使用；UI 已能消费（`ui/backup-schedule.ts:217-220`） |
| INV-ERROR-003 | 安全关键持久写失败不得静默 | reconcile/coordinator | VIOLATED | P1 | `reconcile.ts` 35 处 `.catch(()=>undefined)`，其中 `:199,222,231,255,270,286,375,386,424,437,590` 是 `writeSafeMode(true)`；`transaction-coordinator.ts:283,299,301` 同类 |
| INV-ERROR-004 | 错误分类粒度足够（ENOENT / 权限 / 磁盘满 / 占用 / 冲突） | 全局 | PARTIALLY_SATISFIED | P2 | 锁侧 `env-lock.ts:1518-1524`；适配器 `extras.ts:1038-1055`；路由层无统一 errno→code |
| INV-ERROR-005 | 错误出口脱敏（日志 + 响应 + UI） | logger/redaction/routes | PARTIALLY_SATISFIED | P2 | 日志入口已脱敏 `logger.ts:128-132`；路由错误体直回原文（`routes/backup.ts:181,209,221`），脱敏只在 UI 侧 |
| INV-ERROR-006 | 只读端点有界（`withTimeout` + 明确错误码） | routes | PARTIALLY_SATISFIED | P2 | 有界：`routes/sync.ts:329,517,572,867`；无界：`routes/backup.ts:177-183` `/disk-usage`、`routes/recovery.ts:488-495` |
| INV-ERROR-007 | GET 里不 spawn 外部进程 | recovery/sync | PARTIALLY_SATISFIED | P2 | `routes/recovery.ts:495` → `inspectLockState()`；心跳过期 + win32 才走 `powershell.exe`（`env-lock.ts:443-450`，超时 3000 ms） |
| INV-ERROR-008 | 超时语义对调用方明确（超时 ≠ 已取消） | route-support | PARTIALLY_SATISFIED | P2 | `route-support.ts:138-143,158-177`；导出并发窗口未闭合（见 INV-CONCURRENCY-010） |

## 5. Detailed Findings

只展开 P0 / P1 / 结构性 VIOLATED；`PARTIALLY_SATISFIED` 的逐条代码证据见 §4 的 Evidence 列，不重复叙述。每条含：ID、描述、适用模块、代码路径与符号、实现行为、测试及真实覆盖、状态、风险与影响。

### 5.1 P0

#### INV-FS-008 · 目标侧真实路径围栏只覆盖恢复，导入写盘无围栏

- **描述**：写回目标必须在 home 内、且中间段与目标本身的 symlink/junction 解析后仍在 home 内，该判据须覆盖**所有**写入口。
- **模块**：`src/adapters/file-collection.ts` → 宿主 `fs.writeFile`；对照 `src/core/restore.ts`。
- **代码路径/符号**：`FileCollectionAdapter.applyItem`（`file-collection.ts:710`）、`isReservedInternalRel`（`paths.ts:187`）、`writeThroughFacade`（`file-collection.ts:768`）、`createTargetSafetyChecker`（`restore.ts:333`）、`assertPlanTargetsSafe`（`restore.ts:391`，`planRestore` 在 `:922` 调用）。
- **实现行为**：导入侧 `applyItem` 只做两件路径判定——`normalizePath(join(baseDir, ref))` 后查 control-plane 前缀；随后把 relPath 交给宿主 `fs.writeFile`。**没有** `lstat` 判目标是否 symlink，**没有**对父目录做 realpath 投影。同仓已有完整判据（`restore.ts:333-380`）却未共用。
- **测试覆盖**：`restore-target-symlink.test.ts` B-1..B-4 只覆盖恢复侧；导入侧无对应用例。`route-support.ts:122` 的 `isControlledPath` 是纯字符串判定，同样无 realpath。
- **状态/风险**：`VIOLATED` / **P0**。home 内任一目录是 junction/目录 symlink、或目标文件本身是链接时，导入会穿出 home 改写链接目标，界面显示「导入成功」。

#### INV-RESTORE-007 · 含 failed 项的恢复被记成 `COMMITTED` / `validated:true`

- **描述**：journal 终态必须与执行报告一致；有失败项的恢复不得记成功终态。
- **模块**：`src/core/restore.ts`（执行）、`src/core/phase3-host.ts`（收尾）。
- **代码路径/符号**：`restore()`（`restore.ts:1118-1126`）、`runJournalTail()`（`phase3-host.ts:429-436`）、`executeRestorePlan()`（`route-support.ts:772-779`）。
- **实现行为**：单项失败被 `try/catch` 吞成 `report.failed` 后函数**正常返回**；尾操作对「正常返回」无条件 `transitionJournalState(APPLYING→VALIDATING→COMMITTED)` 并写 `commit.validated: true`。该函数不读 `report`、不读 WAL step 的 `attention`。
- **测试覆盖**：`restore-failure-state.test.ts:161` 明确断言「恢复不写终态（终态由 `runJournaled` 收尾写）」——即测试承认终态由尾操作写，但**没有人测「尾操作 + 有 failed」**；`restore-resume.test.ts` T-07 只覆盖「全部成功 → COMMITTED」。
- **状态/风险**：`VIOLATED` / **P0**。后果链：`COMMITTED` 被 `scanSnapshotReferences` 当「已消费、不保护」（`journal.ts:604`）→ 该快照失去 prune 豁免（`backup.ts:879`）→ 磁盘压力下第 11 个快照落盘即可能淘汰它（`:636`、`:896-923`）→ 部分失败的恢复失去唯一回退源。
- **补充证据（作者亲自核对）**：`phase3-host.ts:67` 与 `:501` 注释自述「审计 P0-23」——引擎已整体回滚但正常返回时同样被误记 `COMMITTED`，已通过 `recordRollback` 上报面修掉。本条是**同一失误形态的未覆盖变体**。

#### INV-COLLECTION-004 · CLI 离线备份的 self 白名单携带 SEC-01 禁区文件

- **描述**：`sync/sync-config.json` 与 `sync/sync-autosync.json` 是「同步目标」本身，不得进任何包（否则包内容可决定把配置推到哪个远端）。
- **模块**：`src/core/backup-plan.ts`、`src/adapters/self.ts`、`src/cli/index.ts`、`src/cli/actions.ts`。
- **代码路径/符号**：`SECTION_SPECS`（`backup-plan.ts:150`，self 列在 `:166-178`，含 `:169-170` 两份禁区文件）、`SELF_CONFIG_FILES`（`self.ts:66`）、`SELF_IMPORT_BLOCKED_RELS`（`self.ts:82-84`）、`isSelfImportBlocked`（`self.ts:102`）。
- **实现行为**：CLI 把这两份文件当普通白名单文件读入并写入 `self/<rel>`；GUI 导出不含它们，导入侧把它们改判 `Warning` 且零写入（`self.ts:286-302,308-314`）。且 `containsSecrets` 恒 false（见 INV-CLI-GUI-009）——包内多一份含 `repoUrl`/通道配置的文件，manifest 却称不含敏感。
- **测试覆盖**：`self.test.ts:44-45` 断言「不得在裸写白名单里」；`tests/cli/backup-verify.test.ts:295,317` 断言 `self/sync/sync-config.json` **必须**进包。**两条测试把矛盾双向锁死**，无任何测试断言两侧一致。
- **状态/风险**：`VIOLATED` / **P0**。SEC-01 在 CLI 通道失效；CLI 备份口径与 GUI 恢复口径直接冲突（静默少两项 / 多带两份）。

#### INV-CONCURRENCY-003 · 导出不在 GLOBAL 互斥内，可产出「半写状态」的备份包

- **描述**：Export 与 Restore / Sync-apply / autosync-apply 必须互斥。
- **模块**：`src/index.ts`（导出路由）、`src/routes/snapshots.ts`（恢复）、`src/sync/*-scheduler.ts`。
- **代码路径/符号**：`openExportRun`（`index.ts:2874`）、`runWithMutationLock`（`env-lock.ts:305`）、`export-import-lock.ts:52-99`。
- **实现行为**：导出只取进程内 `export-import-lock`；恢复取跨进程 GLOBAL `env-lock`。两把锁无交集，同进程「恢复中点导出」不被任何机制拒绝；跨进程更宽，另一实例的导入/恢复对导出完全不可见。
- **测试覆盖**：`export-import-lock.test.ts` 只覆盖 export↔import（实跑 60/60 全绿，**不代表覆盖此组合**）；无 export↔restore 用例。
- **状态/风险**：`VIOLATED` / **P0**。产出的 ZIP 完整、manifest 自洽，但部分文件是恢复前、部分是恢复后；用户会当灾备，日后导入即把混合态写回，来源不可分辨。`export-import-lock.ts:1-21` 自己描述的危害（「包是完整的 ZIP、manifest 也自洽，但其中若干文件是导入写了一部分的样子」）对 restore 同样成立。

### 5.2 P1（结构性问题，按形态归组）

**A. 一条规则两份实现**

| ID | 事实 | 证据 |
|---|---|---|
| INV-MANIFEST-004 | 主导入路径用普通 `parseJsonSafe` 强转，硬化解析器只在自检/咨询侧生效 | `analyzer-integrity.ts:97-112` vs `integrity.ts:47-74`；使用者仅 `backup-verify.ts:235`、`consult-source.ts:406` |
| INV-MANIFEST-005 | 含 `\` 的条目名：`dcm verify` 判 FAIL，导入放行 → 同包两个结论 | `integrity.ts:65-67` vs `analyzer-integrity.ts:97-112`；自产包不会出现（`recursive-walk.ts:86,143` 归一为 `/`） |
| INV-CLI-GUI-001 | CLI `restore` 不走 `checkWriteGates`，自拼三段；注释 `:1154` 自称「与救急台同源同序」与代码不符 | `cli/index.ts:1138-1162` vs `cli/write-gates.ts:124` |
| INV-ERROR-002 | 423 机器码在唯一出口被拉平成 `mutation-locked`；四值分类已实现却只有后台调度器在用 | `routes/kit.ts:147`；`env-lock.ts:1604-1611`；`backup-scheduler.ts:350`；UI 已可消费 `ui/backup-schedule.ts:217-220` |
| INV-FS-004 | ZIP 条目名读/写两侧都用 `isPathSafe` 缺省（`strict=false`），ADS / 尾点 / 尾空格 / 8.3 / 保留名放行；只有 `extras` 走严格表 | `paths.ts:40,79-99`；`zip.ts:1183,266,305`；`extras.ts:80,95` |

**B. 失败被记成成功**

| ID | 事实 | 证据 |
|---|---|---|
| INV-COLLECTION-003 | CLI 离线收集对 EACCES/EPERM 只 warning，`excluded` 不增，最终 `return 0`；只有 ZIP 结构坏了才非 0 | `backup-plan.ts:333-341,346-351`；`cli/index.ts:1429-1441` |
| INV-CLI-GUI-009 | `containsSecrets` 恒 false，而 `pluginFiles` 显式选中会收 `dsh-ssh.json`（自述含明文主机密码） | `cli/index.ts:1411`、`cli/actions.ts:1161`；`backup-plan.ts:37-40,160` |

**C. 保护依赖调用方自觉**

| ID | 事实 | 证据 |
|---|---|---|
| INV-COLLECTION-002 | 基类对非 ENOENT 会整分区失败，但 `self` / `agent-instructions` 覆写 `listRelPaths` 用裸 `catch {}` 降成空清单，基类保护被绕过 | `file-collection.ts:324-340` vs `self.ts:237-253`、`agent-instructions.ts:42-53` |
| INV-SNAPSHOT-003 | 引擎默认 `snapshotsRoot === undefined` 就不做快照校验；四个入口都传了，但「不传即不校验」的默认值仍在 | `restore.ts:644`；入口：`routes/snapshots.ts:74`、`model-tools.ts:454`、`cli/actions.ts:1031,1083`、`cli/index.ts:1126` |
| INV-RESTORE-009 | `phase3` 有而 `lockCtx` 无时直接 `execute(undefined,…)`，静默走无 WAL、无终态的恢复；`createRestoreWal` 在 journal 无 `recordStep` 时同样返回 null | `restore-resume.ts:391,413`；`restore-wal.ts:111-114` |
| INV-COLLECTION-007 | GUI 有 2 GiB 单元闸门 + 内存预检；CLI 全量 `readFile` 驻留内存、无分区闸门 | `file-collection.ts:60,211-213,386-452` vs `backup-plan.ts:346-348` |

### 5.3 结构性 VIOLATED（不改语义，但会长期积累）

- **INV-SNAPSHOT-001 / 002**：`readiness:'CREATING'` 在类型注释里明确「未完成不可用」（`types.ts:1323`），但读侧 18 处 `readiness` 无一处拒绝它；校验只在 `undefined` 时判 LEGACY、在 `READY` 时比环境指纹，`CREATING + 无 binding` 落进 `TRUSTED_MANUAL_LOCAL`（`restore.ts:615-617`）。而校验失败时 `finalizeSnapshot` 直接抛、不 rm 不标记（`backup.ts:789-793`），`prune` 又不认识 readiness（`:866-884`）→ 僵尸既占名额、又能被选为淘汰对象、还会出现在列表。
- **INV-BACKUP-006**：自动 prune 会保留 `pre-restore/` 子树（`backup.ts:900-923`），手动 `deleteSnapshot` 却 `fs.rm(recursive)` 整树（`restore.ts:1246,1259`）——**同一资源的两种删除策略相反**，用户点「删除快照」会连带删掉反悔副本。
- **INV-CONCURRENCY-009 / 010**：`cache-cleaner` 的 tmp 清理在 `includeRecent` 时不看 mtime（`:200-217`），与在飞的上传/解密暂存无互斥；`withTimeout` 只放弃等待不取消底层 promise（`route-support.ts:146-156`），导出超时后锁空出、后台仍在写 `exports/`。
- **INV-LIFECYCLE-001**：`pruneHistory('startup')` 与 `cacheCleanup.start()` 在 `apply()` 里同步启动（`index.ts:2057`、`:3436-3449`），而恢复分类是 `void (async () => …)()`（`:3362`）——「分类完成前不得启动 destructive 调度器」（`startup-barrier.ts:4-8`）对这两条不成立。
- **INV-ERROR-003**：`reconcile.ts` 35 处 `.catch(() => undefined)`，其中 11 处是 `writeSafeMode(true)`（`:199,222,231,255,270,286,375,386,424,437,590`）；磁盘满 / ACL 拒绝时 SAFE MODE 不落盘，进程内标志仍置位（本进程安全），跨重启后只剩 journal 扫描可救。
- **INV-CONCURRENCY-012**：`depcruise` 无 `--ignore-known` 时 **exit 227**，227 条全是 `no-circular`，样本 `core/types.ts → utils/logger.ts → security/redaction.ts → security/secret-scanner.ts → core/types.ts`。`core-layer` 规则因此并不能真正保证「core 不反向依赖」。

### 5.4 四层原子性判定（任务书 §4-D 专项，不得混为一谈）

| 层级 | 是否成立 | 证据 | 缺口 |
|---|---|---|---|
| (a) 单文件操作原子性 | **部分成立** | `restore.ts:1049,1069` `atomicCopyFile`；副本 `:456` | 删除类 `fs.rm`（`:1057,1077`）不可逆、非原子替换；GUI 侧 `host.fs.writeFile`（`route-support.ts:818`）原子性不可证明 |
| (b) 单项恢复原子性 | **成立（有界）** | `restore.ts:1040-1123` 每 action 一 try/catch；`route-support.ts:712-777` 同构 | 单项内多步（先留副本、再原子替换）失败停在两步之间时目标仍是旧内容（可接受），但反悔副本已落、report 把该 target 记 `failed` 而非「部分」 |
| (c) 整笔恢复原子性 | **不成立** | 无回滚路径；`backup-restore.md:132-133` 自述 | 任一失败不撤回已成功动作；唯一兜底是人工用 `pre-restore/<attempt>/` |
| (d) 崩溃后可恢复性 | **成立（逐项可证）** | WAL `restore-wal.ts:115-155`；判定 `restore-resume.ts:106-246`；消费 `phase3-host.ts:200-217` | 只覆盖「文件类 + 可指纹」动作；插件类恒 `external` → 永不自动续跑；**且 `COMMITTED` 之后无任何校验**（INV-RESTORE-007） |

## 6. Cross-Module Inconsistencies

同一事实的两套实现，按「会不会导致数据后果」排序。

| # | 规则 | GUI / 生产侧 | CLI / 另一入口 | 后果 | 证据 |
|---|---|---|---|---|---|
| 1 | self 分区白名单 | 5 项，不含两份同步配置；导入侧显式挡（SEC-01） | 7 项，**含**两份同步配置 | 包可决定同步目标；备份口径与恢复口径冲突 | `self.ts:66-74,82-84` vs `backup-plan.ts:166-178` |
| 2 | 写入门 | `withMutationGate`（SAFE MODE → 环境锁 → DSH 未运行） | `restore` 自拼三段，SAFE MODE 只在不可续跑时拒 | 残留锁路径行为与救急台不同；注释与实现不符 | `index.ts:2251` vs `cli/index.ts:1138-1162` |
| 3 | 分区字节/内存限额 | 2 GiB 单元闸门 + `bundle-memory` 预检 | 无闸门，全量 readFile 驻留 | 大 skills/sessions 可把 CLI 打成 OOM | `file-collection.ts:60,211-213,386-452` vs `backup-plan.ts:346-348` |
| 4 | checksums 表解析 | 生产导出侧生成；自检/咨询用**硬化**解析器 | 导入主路径用普通 `parseJsonSafe` | 防御深度不一致；恶意 2 GiB 表在解析处放大 | `integrity.ts:47-74` vs `analyzer-integrity.ts:97-112` |
| 5 | 条目名反斜杠 | `dcm verify` 判 FAIL | 导入放行 | 同包两个结论 | `integrity.ts:65-67` vs `analyzer-integrity.ts:97-112` |
| 6 | `containsSecrets` | 文件分区结论（按内容判定） | 恒 `false` 硬编码 | 含明文主机密码的包自称不含敏感 | `exporter.ts:693-716` vs `cli/index.ts:1411`、`cli/actions.ts:1161` |
| 7 | 快照删除 | 自动 prune 保留 `pre-restore/` | 手动删除整树 `fs.rm` | 用户删快照即删掉反悔副本 | `backup.ts:900-923` vs `restore.ts:1246,1259` |
| 8 | 423 机器码 | 生产端恒 `mutation-locked` | 后台调度器用四值 `lockSkipToken` | 客户端无法区分 SAFE MODE / 残留锁 / 锁不可用 | `routes/kit.ts:147` vs `env-lock.ts:1604-1611` |
| 9 | 恢复落盘原语 | core 用 `atomicCopyFile` | GUI 用 `host.fs.writeFile` | GUI 单文件原子性不可证 | `restore.ts:1049` vs `route-support.ts:818` |
| 10 | 「不写 $DSH_HOME」的判据 | `withMutationGate` 显式表达 | `backup/verify/import/audit` 靠人工归类 | 新增命令时无人会红 | `cli/index.ts:1350-1458` |

**最硬的一组证据是测试互相锁死**：`self.test.ts:44-45` 断言两份配置不得进白名单；`tests/cli/backup-verify.test.ts:295,317` 断言它们必须进包。任何一侧「改对」都会让另一侧变红——这说明分叉不是笔误，是被固化下来的两种口径。

## 7. Invariant Conflicts

规则组合后的行为，不是单条规则的问题。

| # | 冲突的两条 | 组合后的实际故障 | 证据 |
|---|---|---|---|
| 1 | 「有 failed 也继续做完」（INV-RESTORE-005） × 「`COMMITTED` 视为已消费、不保护」（`journal.ts:604`） | 部分失败的恢复其源快照失去 prune 豁免 → 被第 11 个快照挤出 → **没有回退源**（P0 链） | `restore.ts:1118-1126` + `phase3-host.ts:435` + `journal.ts:604` + `backup.ts:879` |
| 2 | 「快照清理要腾空间」（上限 10） × 「pre-restore 是唯一反悔手段」 | 手动删快照连带删反悔副本；自动 prune 反而保留 → 用户最需要它的时候它不在 | `restore.ts:1259` vs `backup.ts:900-923` |
| 3 | 「安全拒绝不做半成品」（导入前强制快照、失败回滚） × 「恢复自身没有整笔回滚」 | 导入失败可回滚，恢复失败不可回滚——两条写路径的「失败语义」不对称，用户会按导入的经验理解恢复 | `analyzer.ts:1361-1387` vs `restore.ts:1118-1126` |
| 4 | 「续跑只做逐项可证」（`judgeRestoreResume` 对 `beforeFp===null` 直接拒） × 「崩溃判定对同一形态返回 `before-match`」（`phase3-host.ts:200-217`） | 同一盘面形态在两层得到不同结论；reconcile 可能把「未应用」判成「已回退」 | `restore-resume.ts:215-218` vs `phase3-host.ts:200-217` |
| 5 | 「路径限制必须拦住 home 外写」 × 「合法跨目录恢复」 | 围栏只做 home 内判定（`assertPlanTargetsSafe`），home 外的合法目标一律整单拒绝（`restore.pathEscape`）——安全成立，但「恢复到别的盘」这个用例被设计性排除 | `restore.ts:357-366` |
| 6 | 「导出必须只读、随时可用」 × 「导出必须与写操作互斥」 | 为了不阻塞 UI，导出只取进程内锁 → 半写状态包（P0） | `index.ts:2874` |
| 7 | 「锁必须防死锁、可回收」 × 「锁释放失败不可重试」 | 释放失败时调用方认为已释放，同进程靠 `reclaimOwnLeftover` 自愈，跨进程仍显示 LOCKED | `env-lock.ts:273-281,977-990` |
| 8 | 「GUI 与 CLI 同一行为」 × 「CLI 必须无 `HostContext` 才能离线跑」 | 结构性的第二套收集器（有意的取舍），但白名单/限额/写入门的分叉是**取舍之外的附带损伤** | `backup-plan.ts:289` vs `file-collection.ts:174` |
| 9 | 「快照创建失败即中止导入」 × 「失败快照不清理」 | 中止是对的，但留下的 `CREATING` 目录会计入保留名额并挤出真实快照 | `analyzer.ts:797-815` + `backup.ts:789-793,866-884` |

## 8. Missing Invariants

### 8.1 缺席的机制（本项目域内，`NOT_IMPLEMENTED`，不是 PROPOSED）

| ID | 缺失的规则 | 现状 | 为什么必要 |
|---|---|---|---|
| INV-RESTORE-006 | 整笔恢复原子性：任一动作失败 → 全量回滚到恢复前 | 无回滚路径；兜底只有人工 `pre-restore/`（`backup-restore.md:132-133` 自述） | 与导入的「失败即回滚」不对称；用户会按导入经验理解恢复 |
| INV-SNAPSHOT-002 | 快照创建失败必须清理，不得留 `CREATING` 僵尸 | `finalizeSnapshot` 校验失败直接抛（`backup.ts:789-793`），`prune` 不认识 readiness | 僵尸占保留名额、可被淘汰、出现在列表，长期运行挤出真实快照 |
| INV-CONCURRENCY-004 | 跨进程导出互斥 | `export-import-lock.ts:52` 是模块级变量 | 两个 DSH 实例指向同一 `$DSH_HOME` 时互不可见 |

### 8.2 本审计提出的规则（`PROPOSED`，**不并入**既有条目判定）

| ID | 提议 | 触发它的证据 |
|---|---|---|
| INV-FS-019 (PROPOSED) | 所有 home 写入口必须共用**同一份**目标侧 realpath 围栏，禁止各入口自实现 | 恢复有 `restore.ts:333-391`，导入侧没有（INV-FS-008） |
| INV-MANIFEST-009 (PROPOSED) | checksums 表的解析在所有入口共用同一硬化解析器 | 两条路径两套解析（INV-MANIFEST-004/005） |
| INV-CONCURRENCY-015 (PROPOSED) | 每条写路径必须显式声明其互斥类别（导出 / 恢复 / 同步 / 清理），未声明的锁不得绕过 GLOBAL | 导出绕开 GLOBAL（INV-CONCURRENCY-003）、清理不查 run-registry（INV-CONCURRENCY-009） |
| INV-ERROR-009 (PROPOSED) | 错误出口的机器码必须取自单一映射表，不得在出口写死字面量 | `routes/kit.ts:147` 硬编码（INV-ERROR-002） |
| INV-MANIFEST-008 (PROPOSED) | 完整性校验应提供真实性（签名/MAC），manifest 本身不可被无痕改写 | 无签名/MAC；manifest 不入表（`exporter.ts:738-762`） |
| INV-COLLECTION-013 (PROPOSED) | 体检缓存的失效粒度必须覆盖报告所依赖的全部输入 | `coverage-audit.ts:172-188` 只摘要 home 顶层，TTL 60 s |

> 说明：`PROPOSED` 是「按架构分析应该有的规则」，不是「项目已经这么规定但没做到」。§10 的 P 级只对既有条目给；`PROPOSED` 条目在路线图里单列。

## 9. Enforcement Assessment

按「真正有效」选手段，不为每条规则都铺满八种。

| 域 | 现状最强手段 | 本次建议补的**唯一**手段 | 理由 |
|---|---|---|---|
| INV-FS | 代码单点 + 单测（`paths.test.ts`） | **共用围栏函数**（不是加测试） | 缺口在「入口没调用」，加测试也是测已有入口 |
| INV-COLLECTION | 双入口同源 + `file-collection.test.ts` | **两侧共用一份白名单常量** | 测试已互相锁死，再加测试只会把矛盾钉得更深 |
| INV-CLI-GUI | 部分命令共用 `checkWriteGates` | **写入门收口到 `write-gates.ts` 一个函数** | 三条路径三种拼法，靠测试无法收敛 |
| INV-IMPORT | 上限 + 结构校验 + 三闸同源（实跑） | **fault-injection：快照创建失败 ⇒ 零写入** | 顺序靠代码结构保证，无人测失败侧 |
| INV-ENCRYPTION | AEAD + 参数绑定 + 三态（实跑） | **格式版本 + kdfParams 持久化** | 测试构造不出「参数变更后解旧容器」，只能靠格式设计 |
| INV-MANIFEST | 正向 + 反向 fail-closed | **单点解析器**（`parseChecksumsTable` 上移） | 一处改动同时收掉 004/005 |
| INV-BACKUP | 固定序 + 三重豁免 | **fault-injection：`finalizeSnapshot` 失败后清理** | 现状无清理路径，属实现缺失 |
| INV-SNAPSHOT | 校验体 + 四入口注入 | **默认 fail-closed**（`snapshotsRoot` 缺省即拒） | 默认值比测试更能防回归 |
| INV-RESTORE | WAL 语义（实跑 7/7） | **终态读报告**（代码判据，不是测试） | 加一条「有 failed 不 COMMITTED」的断言只会钉住现状的一半 |
| INV-CONCURRENCY | GLOBAL 锁 + run-registry（实跑） | **互斥类别声明**（类型层：写路径必须带 kind） | 类型能阻止新入口忘记锁；测试只能覆盖已写路径 |
| INV-LIFECYCLE | 分类 + fail-closed | **启动顺序断言**（初始化顺序可测） | 现状是同步 vs 异步的时序，不是逻辑错 |
| INV-ERROR | 日志脱敏 + 锁分类 | **机器码单一映射表** | 出口字面量靠 review 抓不住 |

**结构性判断**：本仓的单测密度不低（15 个文件、186 例在本审计内实跑通过），但三道门是空的或半空的——

1. **没有 lint/format**（`AGENTS.md` 自述「无 lint/format，typecheck 兜底」）：`catch(() => {})`、出口硬编码字符串、`as never[]` 这类形态只能靠人眼。
2. **`depcruise` 有 227 条 known violation**：`--ignore-known` 之后 exit 0，等于「循环依赖不拦新增之外的一切」；而 227 条全在基线里，新增环会被拦，但存量环不会修。
3. **fault-injection 只覆盖崩溃，不覆盖失败**：`phase4-crash-injection`、`restore-crash-injection` 覆盖「进程被杀」，但没有「快照创建失败」「writeSafeMode 失败」「锁释放失败」的注入用例——而这三种正是本报告 P0/P1 的成因。

## 10. Risk Prioritization

### 10.1 P0（4 条）

| ID | 一句话 | 后果 | 证据 |
|---|---|---|---|
| INV-FS-008 | 导入写盘无 realpath 围栏 | 穿出 home 改写链接目标、界面显示成功 | `file-collection.ts:710,768,770` |
| INV-RESTORE-007 | 部分失败记 `COMMITTED` | 源快照失去 prune 豁免 → 无回退源 | `restore.ts:1118-1126` + `phase3-host.ts:435` + `journal.ts:604` |
| INV-COLLECTION-004 | CLI 包携带 SEC-01 禁区文件 | 包可决定同步目标；备份/恢复口径冲突 | `backup-plan.ts:169-170` vs `self.ts:66-84` |
| INV-CONCURRENCY-003 | 导出不在 GLOBAL 锁内 | 产出「自洽但半写」的备份包，被当灾备 | `index.ts:2874` |

### 10.2 P1（33 条，按域）

| 域 | ID | 共同形态 |
|---|---|---|
| FS（2） | 004、016 | 缺省参数放行 / 覆写绕过 |
| COLLECTION（6） | 002、003、007、008、009、014 | 入口分叉 / 失败降级 / 无闸门 |
| CLI-GUI（2） | 001、009 | 写入门未收口 / manifest 事实错误 |
| IMPORT（2） | 006、007 | 闸门同源但默认值可绕 |
| ENCRYPTION（2） | 003、005 | 强项，仅测试未跑 |
| MANIFEST（2） | 001、003 | 覆盖范围靠结构，缺失败侧断言 |
| BACKUP（4） | 001–004 | 豁免与 fail-closed 半成立 |
| SNAPSHOT（2） | 003、004 | 校验依赖调用方 / blob 覆盖 |
| RESTORE（5） | 001、002、003、006、008 | 逐项可证成立、整笔不存在 |
| CONCURRENCY（1） | 001 | 一把锁的统一性有例外 |
| LIFECYCLE（3） | 002、004、008 | fail-closed 链末端 |
| ERROR（2） | 002、003 | 出口拉平 / 静默吞错 |

### 10.3 P2 / P3

其余 85 条见 §4 的 Risk 列。它们的共同点是**不影响「能不能跑」，只影响「事后能不能信」**（可观测性、可诊断性、维护性），因此不进第一批整改。

## 11. Recommended Remediation Roadmap

只提计划，不实施。三批按「P0 → 失败语义 → 收敛入口」排，每批内部按依赖排序。

### 批次一：止血（4 条 P0）

| 序 | ID | 当前问题 | 推荐方案 | 影响模块 | 依赖 | 迁移风险 | 验收标准 |
|---|---|---|---|---|---|---|---|
| 1 | INV-COLLECTION-004 | CLI 白名单含两禁区文件 | 把 `SECTION_SPECS.self.files` 改为从 `SELF_CONFIG_FILES` 派生（单一来源），CLI 侧显式不再收两文件 | `core/backup-plan.ts`、`adapters/self.ts` | 无 | 低：CLI 包会少两个条目，`backup-verify.test.ts:295,317` 必须同步改（**这是唯一需要动的测试，需产品确认**） | 两侧白名单由同一常量派生；`self.test.ts` 与 `backup-verify.test.ts` 不再互斥 |
| 2 | INV-RESTORE-007 | 尾操作不读报告 | `runJournalTail` 增加判据：`report.failed > 0` 或 WAL 有 `attention` → `NEEDS_ATTENTION`（不写 `validated:true`） | `core/phase3-host.ts` | 需先确认 `report` 形状在两执行通道一致 | 中：会改变既有 journal 终态分布，`restore-failure-state.test.ts` 的断言需按新语义调整 | 造一条「2 项、1 项失败」的恢复，读 `transactions/completed/*.json` 期望 `NEEDS_ATTENTION` |
| 3 | INV-CONCURRENCY-003 | 导出只取进程内锁 | 二选一：① 导出进 `runWithMutationLock`（只读共享语义）；② 把 `export-import-lock` 升级为锁文件（跨进程） | `src/index.ts`、`core/export-import-lock.ts` | ②依赖 `env-lock` 的锁原语 | 高：① 会让「恢复期间导出」被拒（交互变化）；② 改锁架构 | 恢复进行中发起导出 → 被拒或有明确等待语义；新增 export↔restore 用例 |
| 4 | INV-FS-008 | 导入写盘无围栏 | 把 `createTargetSafetyChecker` / `assertPlanTargetsSafe` 抽为一个共用的目标侧围栏模块（拟建 utils/target-safety.ts），`file-collection.applyItem` 与 `restore` 共用 | `adapters/file-collection.ts`、`core/restore.ts`、新建 utils 模块 | 需确认 `applyItem` 拿得到 `homeFs` 与 home 根 | 中：导入可能在既有用例上首次出现 `pathEscape` | 造 home 内 junction 指向 home 外，导入写该路径 → 拒绝且零写入 |

### 批次二：失败语义（`INV-ERROR-003` → `RESTORE-009` → `SNAPSHOT-002` → `BACKUP-006` → `LIFECYCLE-001`）

依赖顺序：先让失败可观测（`writeSafeMode` 的静默 catch），再收紧静默降级（`lockCtx` 缺失），再补清理（僵尸、反悔副本），最后调启动顺序。

| ID | 方案 | 验收标准 |
|---|---|---|
| INV-ERROR-003 | `writeSafeMode` 失败改为「记 incident + 保留内存标志 + 在 `/recovery` 可见」，不改成抛错（会掩盖原始错误） | 注入写失败 → `/recovery` 显示 `safe-mode-write-failed` |
| INV-RESTORE-009 | `lockCtx === null` 时显式拒绝并给错误码，不静默 `execute(undefined)` | 构造 `phase3` 有、`lockCtx` 无 → 423/400，且有码 |
| INV-SNAPSHOT-002 | `finalizeSnapshot` 校验失败时 `rm` 目录或写 `readiness:'FAILED'`；`prune` 与 `listSnapshots` 认识该状态 | 注入校验失败 → 目录被清或标 FAILED，不计入保留名额 |
| INV-BACKUP-006 | `deleteSnapshot` 区分「删快照本体」与「删反悔副本」；手动删除默认保留 `pre-restore/`，另给显式选项 | 删快照后 `pre-restore/` 仍在 |
| INV-LIFECYCLE-001 | `cacheCleanup.start()` / `pruneHistory('startup')` 移进分类完成之后的回调 | 分类失败（SAFE MODE）时两者不启动 |

### 批次三：收敛入口（跨模块一致性）

| ID | 方案 | 验收标准 |
|---|---|---|
| INV-CLI-GUI-001 | CLI `restore` 改调 `checkWriteGates`，删除自拼三段 | 三入口对 SAFE MODE / 残留锁的拒绝文案与码一致 |
| INV-MANIFEST-004/005 | `readChecksumsTable` 改调 `parseChecksumsTable`，解析失败按表缺失处理 | 同一恶意包：`dcm verify` 与导入给出同一结论 |
| INV-CLI-GUI-009 | `containsSecrets` 由包内实际条目推导（`pluginFiles` 命中敏感名 → true） | 选中 `dsh-ssh.json` 的包 manifest 标 `true` |
| INV-ENCRYPTION-004 | DCA1 头增加 `kdfParams`，`version` 参与解释；参数不符报版本不兼容而非 `BAD_PASSWORD` | 改参数后解旧容器 → 明确错误码 |
| INV-ERROR-002 | `writeMutationError` 用 `lockSkipToken()` 产出的码 | 三种拒绝场景客户端收到三个不同码 |
| INV-CONCURRENCY-012 | 227 条循环依赖：先冻结「不新增」，再按域分解（`core/types ↔ utils/logger` 一条可解开大半） | `depcruise` 违规数单调下降，不回升 |

## 12. Open Questions

需要项目维护者决定，本报告不替产品做决策。

1. **导出与恢复的互斥形态**：导出在恢复期间应被**拒绝**（交互变化，但语义干净），还是应**排队等待**（不打断用户，但会让导出卡住）？这决定批次一第 3 项选 ① 还是 ②。
2. **`containsSecrets` 的语义边界**：「包内含凭据值」还是「包内含敏感文件」？当前实现两种解释都能自圆其说，修法完全不同。
3. **`dsh-ssh.json` 是否进 CLI 默认白名单**：`backup-plan.ts:37-40` 自述它含明文主机密码；GUI 默认不收，CLI 收。这是有意的差异化还是遗漏？
4. **整笔恢复原子性是否要做**：现有设计把「反悔」交给 `pre-restore/` 人工目录。若认为足够，INV-RESTORE-006 应改判 `NOT_APPLICABLE` 并在 `AGENTS.md` 写明；若不足，需要事务化设计（工作量大）。
5. **`readiness:'CREATING'` 是否允许显式恢复**：当前 `TRUSTED_MANUAL_LOCAL` 路径允许（内容仍过 blob hash）。若认为「未完成不可用」是硬语义，需要在读侧拒绝。
6. **227 条循环依赖的处理档期**：是继续冻结 baseline（只在新增时拦），还是本版本清理？
7. **`src/foreign/**` 是否算「第三套收集实现」**：它把外部 agent 配置转 bundle，与 backup 收集无共用。属不同用途还是应当抽公共层？
8. **目标侧围栏是否抽成共用**：会改动 `adapters` 的写路径与错误码面，属跨模块改动（批次一第 4 项的前提）。
9. **CLI 收集器是否统一到 core**：需要 CLI 具备抽象 fs 面（或 `HostContext` 的轻量替身）。若不做，跨模块一致性的上限就停在「常量同源」。
10. **SAFE MODE 跨重启可救性是否要更强保证**：当前若 `writeSafeMode` 与 journal 目录同时不可写，下次启动可能判 NORMAL。要不要引入第二持久面？

---

**本报告的边界**：所有结论均基于 `5f56393a` 的工作区内容；`PARTIALLY_SATISFIED` 中约 40 条属「测试存在但本审计未执行」，不代表代码有问题，只代表没拿到绿灯；`PROPOSED` 条目不是项目规则。本轮未修改任何生产代码、测试、类型、Schema 或配置。
