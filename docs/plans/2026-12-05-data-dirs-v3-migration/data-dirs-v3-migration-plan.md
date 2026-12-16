# `dsh.dataDirs` v3 架构审计与迁移计划

> **状态**：第 0–11 章全部落盘（2026-12-05，任务书第二阶段），无未完成章节。
>
> **落地状态更新（2026-12-15）**：§1–§6 的「当前实现 / 缺口」判断保留 2026-12-05 审计时的快照语义；计划中的 P0 / P1 / P2 已基本落地，逐条现状、缺省开关与代码证据见 §0.4「落地状态对照」。读现状以 §0.4 为准，§3 的 Findings 是历史审计记录。
>
> **基线**：任务书给的基线是 `45bc12e3`；落盘时实际 HEAD 为 `898081e9`（随后又有 `e39f12cb`）。漂移已由用户裁定「按新基线继续」，漂移内容与三处矛盾记录见 §10 的 X-1 / X-2 / X-3。写作期间工作区含他人未提交改动（`file-collection.ts` 等），本文件一律不碰。
>
> **本轮改动面**：只改本文件。未改任何生产代码、测试、配置、Schema、契约；未 `git add` / `commit` / `push`（任务书 §2.2 明令禁止提交）。
>
> **增量口径（用户 2026-12-05 裁定：方案 B）**：本文件**叠加**在 `docs/audits/architecture-invariants-audit.md`（80 KB / 12 章 / ≈120 条不变量）与 `docs/plans/2026-12-05-p0-remediation/p0-remediation-ledger.md`（39 KB / 393 行）之上。重叠项只引用、不复述；本文件只对 `dsh.dataDirs` 独有的事实与新发现出结论。

---

## 0. 本文件的阅读方式

### 0.1 与既有文档的关系

| 既有文档 | 它已经回答的 | 本文件不重复的 |
|---|---|---|
| `architecture-invariants-audit.md` | 12 个系统域的约 120 条不变量，判定口径 `SATISFIED / PARTIALLY_SATISFIED / VIOLATED / NOT_IMPLEMENTED`；`dsh.dataDirs` 在 `INV-COLLECTION-006/009` 等条目下已被覆盖 | 全仓不变量清单、判定方法论、其他 11 个系统的结论 |
| `docs/plans/2026-12-05-p0-remediation/p0-remediation-plan.md` / `p0-remediation-ledger.md` | 4 条 P0、33 条 P1 的整改计划与执行台账；`B9`/`B10`/`B11` 三条直接落在文件收集与围栏上 | P0 的阶段划分、Q14/Q15 裁定、波次与提交链 |
| `docs/contracts/plugin-data-declaration.md` | `dsh.dataDirs` 的**对外承诺**（32 KB，§1–§6） | 不复述字段表；只判「承诺 vs 实现」的差 |
| `docs/contracts/plugin-data-reserved-root.md` | `$DSH_HOME/plugin-data/<pkg>/` 预留根的形状约定 | 不复述三段式目录形状 |

**一句话**：既有审计回答「全仓有哪些不变量被破」，本文件回答「`dsh.dataDirs` 这份契约承诺了什么、代码做到哪一步、差的那几步怎么补、补的时候会不会破坏已发布兼容」。

### 0.2 证据口径

1. 每条结论带真实 `file:line` 与符号名。不凭文件名推断实现，不凭注释推断行为。
2. 代码与文档不一致时给**五件事**：预期行为 / 实际行为 / 影响 / 建议以哪个为准 / 有无已发布兼容风险。
3. 无法确认标 `UNVERIFIED` 并写明缺什么；没有实现标 `PROPOSED`，不写成已实现。
4. 数字一律取自代码或实测，不取自文档。理由：`docs/plans/2026-12-05-p0-remediation/p0-remediation-ledger.md` 的 `B9` 已记录「计划/审查的数字与代码不符」，`§10.4` 专门列了「8 / 13 / 7」三个数字的失效情况。本文件引用数字时附取证位置。

### 0.3 增量关系表（本文件 ID ↔ P0 台账）

| 本文件 ID | 对应的 P0 条目 | 关系 | 说明 |
|---|---|---|---|
| `V3-A-01` 声明没有数据身份，只有路径投影 | 无对应 | **新增** | P0 审计未覆盖身份模型；`INV-COLLECTION-009` 只管「声明来源合法」，不管「区域身份是否稳定」 |
| `V3-D-01` 父子扣除在代码里不存在 | `INV-COLLECTION-006`（同一文件不得重复进包） | **补证 + 加重** | 审计判 `PARTIALLY_SATISFIED`，未定位到根因；本文件给出根因位置与契约条款对撞 |
| `V3-E-01` 恢复八阶段职责与缺口 | 无对应 | **新增** | P0 恢复侧只审了「门面写点是否唯一」，未审阶段职责（本文件已修订：`Stage` 无同名函数 ≠ 无等价能力） |
| `V3-E-02` 超 500 MiB 合法包被判 `CORRUPT` | 无对应 | **新增（P0 候选）** | 自检工具误报，用户可复现；分叉只在解压总量上限 |
| `V3-H-01` 契约 §4 的失败文案在界面 0 覆盖 | 无对应 | **新增** | 开发者体验面此前无人审 |
| `V3-B-01` 越界判定与写入坐标系可能不同源 | `B11`（`writeThroughFacade` 手上没有分区的根）、`B10`（围栏在单测里恒放行） | **同源** | 直接引用 `B10`/`B11`，不重复论证；本文件只补「对 `pluginData`/`pluginAssets` 的后果」 |
| `V3-F-01` 同步面是否含 `pluginData` 无法证明 | 无对应 | **新增 + `UNVERIFIED`** | 见 §3 的 `F-SYNC-1` |

### 0.4 落地状态对照（2026-12-15 对照最新代码）

本节按当前 HEAD（`574a4e18`，v0.16.0）逐条核对 §7 Roadmap 的 P0 / P1 / P2。判定口径：**已落地** = 代码与测试均在主干且默认生效；**已实现、缺省关闭** = 能力已在代码里但缺省开关为关；**未落地** = 当前代码无对应实现。§3 Findings 中的「代码里没有」等表述是 2026-12-05 的审计快照，不再代表现状。

**P0 · 发布阻断集（5/5 已落地）**

| ID | 现状 | 代码 / 测试证据 |
|---|---|---|
| P0-1 `verifyBackupZip` 限额 | 已落地 | `backup-verify.ts` 调 `createHardenedZipParser(BUNDLE_ZIP_LIMITS)` |
| P0-2 父子扣除 | 已落地（固定生效，`ownerDeduction` 开关已删） | `plugin-data-registry.ts` 的 `parentDeductions` / `ownerOfRef` / `deductedRel`；`plugin-data.ts` 扫描期剪枝 |
| P0-3 恢复前完整性校验缺省开启 | 已落地 | `restore-integrity-gate.test.ts` 的 `IG-01`（不传 `snapshotsRoot` 仍拒 `CORRUPT`） |
| P0-4 敏感判据统一出口 | 已落地 | `exporter.ts` 统一过 `isSensitiveFileName` / `isSensitiveHomeRel`；`file-collection.ts` 链接目标复核 |
| P0-5 `disposition` 参与收集决策 | 已落地 | `applyPosition` 对 `not-allowed` / `forbidden` 收集 0 个文件，不回退 `path` |

**P1 · 契约承诺补齐（11 条已落地、1 条部分落地；其中 2 条已实现但缺省关闭）**

| ID | 现状 | 代码 / 测试证据 |
|---|---|---|
| P1-1 身份稳定（`V3-A-01`） | 已实现、缺省关闭 | `PluginDataAdapter` 的 `stableIdentity` 缺省 `false`（`src/adapters/index.ts` 未开启）；`identityOf` / `identityAliasesOf`、勾选迁移预览已接线 |
| P1-2 全来源 owner 收敛 | 已落地 | `resolveDeclaredOverlaps` + `COVERAGE_PRECEDENCE`（builtin < declared < absolute） |
| P1-3 包内 `areas[]` | 已落地 | `ManifestArea`、`areaManifestOf`、`judgeBundleAreas` |
| P1-4 区域级 staging + Verify | 已实现、缺省关闭 | `RestoreOptions.stagedWrite` 缺省 `false`；`restore-staging.test.ts` |
| P1-5 revert plan | 已落地 | `restore.ts` 的 `revertRestore`；`restore-revert.test.ts` |
| P1-6 执行期复查目标 | 已落地 | `restore.ts` 在写盘前按目标根 `lstat` 复查 |
| P1-7 导出 / 恢复互斥 | 已落地 | `export-import-lock.ts` 的 `ExportImportKind` 含 `'restore'`；`export-restore-mutex.test.ts` |
| P1-8 恢复元数据 | 已落地 | `mode` / `mtimeMs` 采集与还原（不进 `metadataHash`）；`restore-metadata.test.ts` |
| P1-9 漂移四分类 + 卸载可见 | 已落地 | `plugin-data-drift.ts` 四分类与卸载后数据可见告警 |
| P1-10 声明读法统一 | 已落地 | 未知键差集告警与静态/运行时分层的统一读法 |
| P1-11 `resolve` 七因告警 | 已落地 | `plugin-data.ts` 的 `resolve` 原因联合与默认路径回退 |
| P1-12 UI 三条可动作提示 | 部分落地 | 生产端已发 `droppedRule` / `notAuthorized` / `envOverride`（`plugin-data.ts`），`DataDirHints.tsx` 与 `ReportView` 插槽已有；但 `ExportView` 与导入结果步骤均未把 `hints` 传给 `ReportView` 的 `dataDirHints`，界面暂不显示 |

**P2 · 开发者体验与长期兼容（11/11 已落地，P2-7 按需启用）**

| ID | 现状 | 代码 / 测试证据 |
|---|---|---|
| P2-1 机器码进报告 | 已落地 | 导出报告结构化 `diagnostics` |
| P2-2 `shadowedBy` 与告警溢出可见 | 已落地 | `shadowedBy` 带 root，告警带溢出计数 |
| P2-3 JSON Schema 与离线校验 | 已落地 | `docs/contracts/plugin-data-declaration.schema.json`、`scripts/check-plugin-data-declaration.mjs` |
| P2-4 `dcm doctor` | 已落地 | `src/cli/doctor.ts` |
| P2-5 文案射程修正 | 已落地 | `adapters/messages.ts` 限定作用域 |
| P2-6 / P2-10 Unicode 归一并统一 UNC / 大小写口径 | 已落地 | `paths.ts` / `file-collection.ts` 的 NFC 身份归一与 UNC、大小写分支统一 |
| P2-7 超时与中断 | 已落地（可选，缺省关） | `ioTimeoutMs` / `signal` 贯穿 `backup-plan.ts`、`exporter.ts`、`restore.ts` |
| P2-8 内存闸门前移 | 已落地 | 收集期 `onBytes` 钩子 |
| P2-9 台账读写纠正 | 已落地 | `plugin-data-drift.ts` 读不截断、按 `at` 淘汰 |
| P2-11 面积上限与规模探针 | 已落地 | 探针 `scripts/bench-area-scale.mjs` + 实测支撑的面积上限常量 |

**剩余缺口**：① P1-1 的 `stableIdentity` 与 P1-4 的 `stagedWrite` 在 `src/adapters/index.ts` / 恢复调用链里均未打开——属于「已实现、缺省关闭」，不是缺失；若要作为默认行为发布，需要单独验收（勾选迁移预览、staging 磁盘占用翻倍）后再改缺省值。② P1-12 的界面接线未完成：`ExportView` 与导入结果步骤未把 `hints` 汇总传入 `ReportView`。

---

## 1. Executive Summary

### 1.1 判断一：是否建议推出 v3？

**建议推出，但 v3 的定义要改。**

任务书按「重写一版声明体系」的口气写。实测结论是：当前实现不是一套坏掉的体系，而是**一套跑得通的体系缺了三块承诺**：

1. **契约承诺了「父子扣除」，代码里没有扣除动作**（`V3-D-01`）。契约 `plugin-data-declaration.md:361`（§5.1 第 7 步）、`:373-377`（§5.3 整节）、`:381`（§5.4）、`:411`（§5.8）、`:439`（术语表）五处都写了；代码 `core/plugin-data-registry.ts:1324` 只把 `d.excludes` 搬成 `excludeRel`，没有任何 subtraction。
2. **契约承诺了「主目录外路径首次收集时显示实际绝对路径、由用户确认」**（`:307` §2.12 末段、`:360` §5.1 第 6 步）。界面对这一条 **0 命中**：`src/ui/i18n.ts` 对 `dataDirs` / `outsideHome` / `保留前缀` grep 全空，`src/client/**` 对 `outsideHome` / `allowOutside` / `主目录外` 同样全空。
3. **契约 §4 列了 18 条失败情形，界面字典 0 条覆盖**（`V3-H-01`）。声明写错时开发者只能去读宿主报告，界面不会把「哪一条被丢弃、为什么」呈现为可操作提示。

所以 v3 的正确定义是：**补齐这三块承诺 + 落地恢复侧的区域级事务**，不是重写声明格式。声明格式本身（`path`/`role`/`id`/`parent`/`env`/`resolve`/`exclude`/`include`/`required`/`backup`/`allowOutsideHome` 十二个字段）在实现里都有对应处理，没有需要推翻的设计。

同时必须写清一条**任务书假设与现状不符**的地方：任务书要求「不要假设整个文件系统恢复操作可以实现真正的全局原子事务，必须设计区域级事务、日志和崩溃恢复策略」。实测 `MutationTransactionCoordinator`（`core/transaction-coordinator.ts:90`，262 行，`CoordinatorStepSpec` / `CoordinatedStepResult` / `CoordinatorResult` 三型齐备）**已经存在**，`restore-wal.ts`（182 行）也已存在。所以 v3 在恢复侧不是**从零设计**，而是**判它覆盖到哪一步、缺哪一步**：

| 阶段 | 现状 | 依据 |
|---|---|---|
| Prepare | 无命名符号 | 全 11 个 E 面文件 `prepare` 命中 0；`createPreRestoreAttemptDir`（`restore.ts:345`）可能承担，待判 |
| Validate | 存在 | `restore.ts:454 validateSnapshotForRestore`；`transaction-coordinator.ts` validate 命中 5 |
| Preview | 无命名符号 | 全 11 文件 `preview` 命中 0；`planRestore`（`restore.ts:546`）可能承担，待判 |
| Snapshot | 存在 | `backup.ts` snapshot 命中 152 |
| Stage | **无命名符号** | 全 11 文件 `stage` 命中 0；coordinator 内 snapshot 命中 24，是否等价待判 |
| Verify | 存在 | `backup-verify.ts:140 verifyBackupZip`，verify 命中 17 |
| Commit | 存在 | `journal.ts` commit 命中 12 + `transaction-coordinator.ts` commit 命中 14 |
| Rollback | 存在 | `rollback.ts` rollback 命中 23 + coordinator 命中 20 |

**五步有实现、三步无命名符号、三处等价性待判。** 这不是「三步缺失」——本文件早前一版曾误判为缺失（只数了 4 个文件、漏了 `transaction-coordinator.ts` / `restore-wal.ts` / `backup-verify.ts`），此处保留更正记录，§3 以本节为准。

### 1.2 判断二：是否需要阻止当前版本正式发布？

**建议阻断 `0.14.0` 的正式发布，直到两条修完。**

事实基础：`package.json:3` `version` = `0.14.0`，`src/index.ts:209` `export const PLUGIN_VERSION = '0.14.0'`，而 `git tag --list 'v*'` 最新是 **`v0.13.0`** —— `0.14.0` **尚未发布**，仍有阻断窗口。

两条阻断理由（都属于「用户会直接踩到、且事后无法自证」的类型）：

1. **`V3-E-02`：超过 500 MiB 的合法备份包会被官方自检判成 `CORRUPT`。** `core/backup-verify.ts:180` 调 `createHardenedZipParser()` 时**一个参数都没传**，走 `DEFAULT_ZIP_SAFETY_LIMITS` 的 500 MiB 解压总量上限；而导出侧允许 2 GiB + 64 MiB（`BUNDLE_ZIP_LIMITS` 只覆盖 `maxTotalBytes`，`utils/zip.ts:86-89`）。低于 500 MiB 的包不受影响，压缩比与条目数不是分叉点。
2. **`V3-D-01`：父子扣除不存在，同一批文件会既进父区域又进子区域。** 这不是观感问题：契约 `:381` 明确「声明成 `cache` 的子目录不需要父区域再写一遍 `exclude`——扣除是自动的」，用户按契约写就必然重复进包；而 P0 台账 `INV-COLLECTION-006`「同一文件不得重复进包」本就判 `PARTIALLY_SATISFIED`。

**不建议阻断的理由也要写明**：`0.14.0` 的其余改动与 `dataDirs` 无关，若产品侧有发布窗口压力，最小阻断集是这两条，不需要等 v3 全部落地。

### 1.3 一句话结论

> `dsh.dataDirs` 的实现是「声明解析完整、身份模型缺失、扣除承诺落空、恢复事务半成品、开发者可见面为零」。v3 应按四条补齐、按区域级事务的现状增量设计，并在 `0.14.0` 发布前先修两条数据级缺陷。

### 1.4 本文件明确不覆盖的面

- **同步面**：`src/sync/v2/**` 被列为禁区（他人未提交改动，读到的可能是半成品）。`pluginData`/`pluginAssets` 是否在同步分区面内判 `UNVERIFIED`，见 `F-SYNC-1`。
- **真实第三方插件行为**：本机 0 个插件使用 `dsh.dataDirs`（`docs/archive/2026-11-29-plugin-data-abc.md:17`），一切「插件开发者体验」结论只能由 fixture 与文档推演。
- **macOS / Linux 运行行为**：取证环境只有 Windows（`docs/contracts/compat-matrix.md:5`），跨平台结论限于静态阅读。

---

## 2. Current Architecture

### 2.1 模块与数据流

```text
package.json 的 dsh.dataDirs
        │
        ▼
adapters/plugin-data-declared.ts (87)        声明条目 → 区域（逐条裁决，丢弃项进 dropped）
        │
        ▼
core/plugin-data-registry.ts (1084)          来源注册表：内置表 + 声明 + 预留根；区域身份与扣除规则
        │
        ├── schema/section-registry.ts (438) 分区定义；pluginData/pluginAssets 的 payload 形状
        ├── schema/coverage-map.ts (225)     分区 ↔ 覆盖面的映射
        └── core/plugin-data-drift.ts (142)  声明漂移台账（declarations.json）
        │
        ▼
adapters/plugin-data.ts (971)                采集：遍历、过滤、载荷生成、台账写入
        ├── adapters/file-collection.ts (615) 文件类分区的通用遍历与去重
        └── adapters/extras.ts (842)          extras 的排除法认领（谁认领 plugin-data/ 条目）
        │
        ▼
core/backup.ts (901) 的 fsForSection()        分区根解析：pluginData/pluginAssets 换根到系统 home
        │
        ▼
包（bundle）→ 导入/恢复
        ├── core/import-gaps.ts (321)        导入侧差异与缺口
        ├── core/restore.ts (976)            恢复执行
        ├── core/transaction-coordinator.ts (262) 区域级事务协调
        └── core/restore-wal.ts (182)        逐动作 WAL
```

### 2.2 三类来源

| 来源 | 实现位置 | 白名单条件 |
|---|---|---|
| 内置来源表 | `core/plugin-data-registry.ts` 的 `BUILTIN_PLUGIN_DATA_SOURCES` | 只覆盖已知插件；`docs/evidence/plugin-data-migration.md:20` 记「未取证的插件一律不进内置表」 |
| 已安装插件自述 `dsh.dataDirs` | `core/plugin-data-declared.ts` + `adapters/plugin-data.ts` | 只读**当前 profile 实际安装**的那份 `package.json`；包内声明不构成写入授权 |
| `$DSH_HOME/plugin-data/<pkg>/` 预留根 | `core/plugin-data-registry.ts:932 reservedRootSources()`、`:930 RESERVED_ROOT_MAX_ENTRIES = 1000`；读侧 `adapters/plugin-data.ts:275-313` | 磁盘上存在 **∩** 本 profile `dependencies`；超限发 `adapter.pluginDataReservedTruncated` |

**预留根不是纸面约定**：`schema/section-registry.ts:399` 已有 `payload: { kind: 'files', filePrefix: 'plugin-data/' }`。契约 `plugin-data-reserved-root.md:1` 自述「DSH 尚未落地」，指的是 DSH 宿主侧的约定尚未发布，**不是本仓库没有实现**——收集侧实现齐全，按实现判。契约 §5「收集与写侧的边界（接线后生效）」的**写侧**在 `src/` 内未找到实现，该子项判 `PROPOSED`。

### 2.3 两个分区的根

`pluginData` 与 `pluginAssets` 的 `baseDir` 是 `''`，根是**系统主目录**（`HostContext.osHomeDir` / `homeFs`），不是 `$DSH_HOME`。换根只有一处实现：`core/backup.ts` 的 `fsForSection()`。缺 `homeFs` 时必须显式报码，不得退回 `ctx.fs`。

推论（与 P0 的 `B11` 同源）：任何「手上只有 `ctx.fs`」的写入点都没有这两个分区的根，越界判定会与写入坐标系错开。本文件不重复论证，只补 `pluginData`/`pluginAssets` 的后果，见 §3 `V3-B-01`。

### 2.4 身份模型

单元 id 有两种形态（`adapters/plugin-data.ts:837-840`）：已有 `id` 时用 `id:<pkg>/<areaId>`，否则用 `areaKey(root, relPath)`。包内不携带区域身份——`FilesSection` 只有 `relativePath`。

后果：**路径一变，勾选身份就变**。`resolve` 让路径随配置变化时，契约 `:156`（§2.4）承诺「`id` 保证用户的勾选不会因为路径变了就丢失」，但这条只对有 `id` 的区域成立；无 `id` 的区域一旦换路径，勾选状态无从对应。这是 `V3-A-01` 的根。

### 2.5 版本与格式

| 项 | 值 | 取证 |
|---|---|---|
| 插件版本 | `0.14.0` | `package.json:3`、`src/index.ts:209` |
| 最新发布 tag | `v0.13.0` | `git tag --list 'v*' --sort=-v:refname` |
| Export schema 版本 | `1` | `src/schema/versions.ts:18 CURRENT_SCHEMA_VERSION = 1` |
| 版本判定函数 | `isCurrent` / `needsMigration` / `isTooNew` / `isSupported` | `src/schema/versions.ts:34-55` |
| compat-matrix 声明行 | `dsh-config-manager@0.14.0`（自带 `package.json:3` 取证） | `docs/contracts/compat-matrix.md:4` |

### 2.6 已知在飞改动对基线的污染

以下改动不属于本团队，但会改变审计基线，必须在阅读本文件时一并考虑：

| 文件 | 状态 | 对 `dsh.dataDirs` 的影响 |
|---|---|---|
| `src/adapters/file-collection.ts` | `M`，已 `import { createTargetSafetyChecker }`（:24）、`:222` 在用 | 越界判定正在被统一；本文件对「坐标系不同源」的结论以 `HEAD` 为准 |
| `src/core/analyzer.ts` | `M`，`import { applyTargetFence, planWriteOutcomeLine } from './target-fence.ts'` | 计划期阻断；与区域归属有交集 |
| `src/core/target-fence.ts` | `??`，未追踪、无提交 | 来源见 P0 台账 §7 E6；本团队未写、未采用 |

---

## 3. Audit Findings

### 3.0 本章口径

**素材来源**（五份只读审计报告，逐份读过原文，不按报告编号推测内容）：

| 报告 | 实际文件 | 大小 | 作用域 | 报告内条目 |
|---|---|---|---|---|
| 声明审计员 | `Answer from 声明审计员.txt` | 53,357 B | 契约两份 + `plugin-data.ts` + `plugin-data-declared.ts` + `schema/types.ts` + `schema/versions.ts` | 15（F1-01…F1-15） |
| 区域审计员 | `Answer from 区域审计员.txt` | 47,235 B | `plugin-data-registry.ts` + `plugin-data-drift.ts` + `section-registry.ts` + `coverage-map.ts` + `selection-model.ts` + `import-gaps.ts` + `coverage-audit.ts` | 14（F2-01…F2-14） |
| 路径审计员 | `Answer from 路径审计员.txt` | 47,480 B | `file-collection.ts`（按 `HEAD 58ef4635`）+ `utils/paths.ts` + `security/zip-security.ts` + `extras.ts` + `messages.ts` | 18（F3-01…F3-18） |
| 恢复审计员 | `Answer from 恢复审计员.txt` | 46,063 B | 11 个文件，跑 14 个测试文件 115 例全绿 | 16（F4-01…F4-16） |
| 界面审计员 | 群内消息正文 | — | `ui/i18n.ts` / `client/**` / `routes/**` / `cli/**` / `index.ts` / `migrations/**` / `compat-matrix.md` | 12（H1–H7 / F1–F3 / G1–G2） |

**基线换算**（不换算会误判「已修/未修」）：

- 五份报告取证时 HEAD ≤ `45bc12e3`；本文件写作时 HEAD 已推进到 `898081e9`，随后又到 `e39f12cb`。
- `45bc12e3..898081e9` **没有**任何提交触碰 `plugin-data*.ts` / `plugin-data-registry.ts` / `plugin-data-drift.ts` / `restore*.ts` / `backup*.ts` / `journal.ts` / `i18n.ts` ⇒ F1 / F2 / F4 / 界面四组行号仍然有效。
- **触碰过的是** `file-collection.ts`（+123）、`analyzer.ts`、`messages.ts`、`engine-locale.test.ts`，新增 `target-fence.ts` 与 `tests/host/import-write-fence.test.ts` ⇒ **F3 组落在 `file-collection.ts` 的条目必须按「P0 已落地」重判**：

| 报告条目 | 报告结论 | HEAD 实际 | 本文件判定 |
|---|---|---|---|
| F3-03 导入写路径绕开围栏 | High | `file-collection.ts:158` 新增 `writeImportFile` 作为「导入写盘单一收口」；`:192` 实现；`:222` `createTargetSafetyChecker(root)(path.resolve(root, target))`；`:856` `applyItem` 已改调它 | **已由 P0 波2 W3 修复**，残留面见 `V3-B-01` |
| F3-04 TOCTOU 判定/使用不绑定 | High | 写侧窗口收窄；读侧仍无 fd 绑定，`recursive-walk` 只带路径字符串 | **部分修复**，读侧进 `V3-B-02` 邻域 |

**ID 与严重度**：沿用 7 个必答 ID（`V3-A-01` / `V3-B-01` / `V3-D-01` / `V3-E-01` / `V3-E-02` / `V3-H-01` / `F-SYNC-1`），其余沿用报告原 ID。严重度按任务书定义归一，**不因报告写 Critical 就记 P0**：

| 报告原级 | 本文件 | 依据 |
|---|---|---|
| Critical 且造成数据损坏/丢失/安全边界失效/恢复不可信 | **P0** | 任务书 §4 |
| Critical/High 但只是「功能承诺落空」 | **P1** | 同上 |
| Medium | **P2** | 兼容性 / 开发者体验 / 可维护性 |
| Low | **P3** | 优化建议 |

**与 P0 台账的关系**：重叠项只写指针（`INV-COLLECTION-006` / `INV-COLLECTION-009` / `B9` / `B10` / `B11`），不另立第二套台账。

**证据等级**（每条 finding 必须落四级之一；判定依据是「我实际跑过什么」）：

| 等级 | 定义 | 本文件的用法 |
|---|---|---|
| `VERIFIED` | 代码 + 运行/测试证实 | 只给真正跑过的结论（如 `restore` 系 115 例实测、限额参数实测） |
| `PARTIALLY_VERIFIED` | 实现存在，完整行为未证实 | **本文件绝大多数 find 落此级**：静态读代码 + 类型约束，未跑复现 |
| `UNVERIFIED` | 证据不足 | 同步面、真机跨平台、真断电 |
| `PROPOSED` | 建议设计，尚未实现 | `areas[]`、`collectionFailures[]`、`doctor`、面积上限 |

**逐条证据等级**（P0/P1 全列；未列的 P2/P3 一律 `PARTIALLY_VERIFIED`）：

| ID | 等级 | 依据 |
|---|---|---|
| `V3-A-01` | PARTIALLY_VERIFIED | 代码路径已核；无「路径变→身份不变」的实测（现无该用例） |
| `F2-06` | PARTIALLY_VERIFIED | 同上 |
| `V3-B-01` | **VERIFIED**（写侧收口）/ PARTIALLY_VERIFIED（`digestLocal` 残留） | `file-collection.ts:158/192/222/856` 已按 HEAD 逐行核 |
| `F1-04` | **VERIFIED** | `facadeOf` 对 `absolute` 恒 `undefined`，静态可读且无其他路径 |
| `F3-04` | PARTIALLY_VERIFIED | 读侧无 fd 绑定已核；竞态未实测 |
| `F3-05` | PARTIALLY_VERIFIED | 校验位置已核；schema 校验是否阻断属调用链，未验 |
| `F2-03` | PARTIALLY_VERIFIED | 归一缺失已核；两平台碰撞未实测 |
| `F3-01` | **VERIFIED**（判据缺失）/ PARTIALLY_VERIFIED（实际泄漏路径） | `exporter.ts:630` 只有 `isSensitiveHomeRel`，`file-collection.ts` 全文无判据 |
| `F3-02` | PARTIALLY_VERIFIED | 链接跟随已核；POSIX 行为未实测 |
| `F1-01` | **VERIFIED** | `plugin-data.ts:370-383` 只告警不 `continue`，`registry.ts:473/497/498` 返回 fallback |
| `F1-03` | **VERIFIED** | `DROP_REASON_KEYS` 类型上仅 10 项，`invalid-field` 不可能存在 |
| `F3-06` | PARTIALLY_VERIFIED | 基类无折叠比较已核；跨平台覆盖未实测 |
| `V3-D-01` | **VERIFIED** | 契约五处逐行核 + 全仓 `扣除\|subtract\|parentArea` 0 命中 + `excludeRel` 仅两来源 |
| `F2-05` | **VERIFIED** | manifest 形状与导入侧本机重算均已核 |
| `F2-02` | **VERIFIED** | `resolveDeclaredOverlaps` 注释自认单向 + 只由 `builtinCoverage` 生成 cover |
| `F4-09` | PARTIALLY_VERIFIED | 计划期无按 abs 去重已核；覆盖实际发生未实测 |
| `F2-04` | PARTIALLY_VERIFIED | 调用点只在现存包上跑已核；卸载场景未实测 |
| `V3-E-02` | **VERIFIED**（限额差）/ PARTIALLY_VERIFIED（真实大包） | 见 §3.5 修订说明：实测 `BUNDLE_ZIP_LIMITS` 只覆盖 `maxTotalBytes`，且限额在**读取条目时**生效 |
| `F4-01` | **VERIFIED** | `restore.ts:552` 的 `validateSnapshotForRestore` 只在传 `snapshotsRoot` 时调用 |
| `V3-E-01` | PARTIALLY_VERIFIED | 八阶段职责逐项核到函数；无阶段级的崩溃恢复实测 |
| `F4-03` | **VERIFIED** | `ExportImportKind` 只有 export/import，`restore()` 不取该锁 |
| `F4-06` | **VERIFIED** | `assertPlanTargetsSafe` 只在 `planRestore` 末尾调用 |
| `F4-07` | **VERIFIED** | `copyToPreRestore` 无消费者，`prune` 按份数/天数删 |
| `F4-08` | **VERIFIED** | `atomicCopyFile` 不传 `mode`，全库无 `utimes` 恢复调用 |
| `F1-05` | **VERIFIED** | `parseDeclaredAreas` 无 `version` 读取；`versions.ts` 只管另两轴 |
| `V3-H-01` / `H-H7` | **VERIFIED** | `i18n.ts` 与 `client/**` 的关键词 grep 0 命中 |
| `F-SYNC-1`（= `V3-F-01`） | **UNVERIFIED** | 见 §3.6 |

### 3.1 A · 数据身份与区域模型

| ID | 问题名 | 严重度 | 证据 |
|---|---|---|---|
| **V3-A-01** | 声明没有稳定的数据身份，只有路径投影 | **P1** | `plugin-data.ts:837-840`；`schema/types.ts:394-400`；`registry.ts:514-521` |
| F2-06 | 无 `areaId` 时身份 = 解析后的当前路径 | P1 | `registry.ts:468-500`、`:514-522`、`:1305-1309` |
| F2-07 | 陈旧 unit id 静默失效，勾选 fail-open | P2 | `selection-model.ts:135-138`、`:317-330`、`:503-559` |
| F2-08 | 父无 `id` 时整棵子树身份继承断链 | P2 | `registry.ts:1284-1288`、`:1158-1159` |
| F2-10 | 漂移比对识别不了「同数据换 ID」，`role` 变更不可见 | P2 | `plugin-data-drift.ts:86-98`、`:40-44` |
| F1-08 | `parent` 同担身份继承 + 路径约束 + 数据归属 | P2 | `registry.ts:1253-1316`；`plugin-data.ts:741,777,990,1099` |

**V3-A-01 · 没有稳定的数据身份，只有路径投影**

- **当前实现**：单元 id 只有两形态——`'id:' + pkg + '/' + areaId`，否则 `areaKey(root, relPath)`（`plugin-data.ts:837-840`；`areaKey` 对 `dshHome` 加 `@$`，`registry.ts:514-521`）；未写 `id` 时由父路径派生（`:1283-1287`）。包内 `FilesSection = { version: 1; files: FileEntry[] }`、`FileEntry = { relativePath, data, contentHash }`（`schema/types.ts:394-400`）——**没有区域表、没有 areaId、没有声明快照**。
- **预期行为**：任务书 §6 原则 3「区域身份不应无条件依赖易变物理路径」；契约 §2.4（`:156`）承诺「`id` 保证勾选不会因为路径变了就丢失」。
- **复现条件**：无 `id` 区域把 `path` 从 `a` 改 `b` → 单元 id 从 `a` 变 `b`，勾选与台账归属全丢；插件改名 → 全变；源机导出后插件删掉某区域 → 目标机 `areaOfPath` 返回 `null`，该批文件整片 `pluginDataPathNotAllowed`（`plugin-data.ts:985-996`）。静态推断，未运行。
- **实际影响**：勾选（认 `areaId`）、漂移台账（认 `pkg`，`plugin-data-drift.ts:55-62`）、包内清单（只认 `relativePath`）三处对身份的假设互不一致；跨机恢复要求目标机先装同版本插件且声明不变，否则数据不可恢复（安全但不可用）。
- **根本原因**：身份是运行期派生量，从未提升为持久化实体。
- **推荐方案**：四概念分离——`AreaId`（显式）/ `ParentId`（只做结构）/ `PhysicalPath`（每轮解析）/ `DataIdentity = (pkg, AreaId)`；包内新增可选 `manifest.areas[]` 让身份随包走。
- **兼容性影响**：**破坏性**（无 `id` 区域 id 形状变化 + bundle 结构变更需 `CURRENT_SCHEMA_VERSION` 1→2）；已发布兼容风险为零，因为 `0.14.0` 尚未打 tag（§1.2）。
- **相关代码与测试位置**：`plugin-data.ts:827-841`、`:890-894`；`registry.ts:514-521`、`:1283-1287`；`schema/types.ts:394-400`；测试 `plugin-data.test.ts:418` 只钉「两插件同 id 不撞单元」。

**F2-06 · 无 `areaId` 时身份 = 当前解析路径**

- **当前实现**：`resolveAreaPosition` 把 `resolve`/`env` 结果拼回 `relPath`（`registry.ts:468-500`），单元 id 由它算出；子区域派生 id 建立在父的解析结果上（`:1279`）。
- **预期**：身份与落点解耦。
- **复现**：插件在配置里把 `dataDir` 从 `~/.p/data` 改到 `~/data-p`，声明一字未改，单元 id 全变。
- **影响**：勾选、台账、`relatedAreas` 叶子身份全随路径漂移；同一插件在两台机器配置不同 → 同一逻辑区域两套身份。
- **根因**：`id` 只在手写时生效，只有 `allowOutsideHome` 强制 `id-required`（`:1305-1309`）。
- **推荐**：`areaId` 升为必填并进包；缺 id 时按「包名 + 声明序号」生成一次性 id 并告警，禁止收集期派生。
- **兼容**：MAJOR，需迁移器与双身份并存期。
- **位置**：`registry.ts:104-113`、`:462-500`、`:514-522`、`:1263-1295`；`selection-model.ts:1346-1375`；测试 `plugin-data-registry.test.ts:700-737`。

### 3.2 B · 路径解析与安全边界

| ID | 问题名 | 严重度 | 证据 |
|---|---|---|---|
| **V3-B-01** | 越界判定与写入坐标系不同源（P0 已修大半，残留三处） | **P1** | `file-collection.ts:158/192/222/856`；`restore.ts:42` → P0 台账 `B10`/`B11` |
| F1-04 | `allowOutsideHome` 整条链路无实现 | P1 | `plugin-data.ts:257-260`、`:719-723`、`:979-984`、`:1083-1091` |
| F3-04 | 枚举与读取之间无 fd 级绑定（TOCTOU） | P1 | `file-collection.ts:326/372-384/401/500`；`zip-security.ts:87-113` |
| F3-05 | `files[].relativePath` 穿越校验在 schema 层，adapter 只查非空 | P1 | `file-collection.ts:794-807`；`paths.ts:168-194`；`schema/config.ts:166` |
| F2-03 | 区域身份与排除判定按大小写敏感字符串比较 | P1 | `registry.ts:334-343`、`:503-505`、`:514-538`、`:692-708` |
| F1-11 | `@$/` 根对声明不可用，与契约 §5.2 冲突 | P2 | `registry.ts:1172-1175`；契约 `:329` |
| F3-10 | 大小写折叠口径三处不一致 | P2 | `paths.ts:104-136`、`:283-324`；`zip-security.ts:91`；`recursive-walk.ts:148,207` |
| F3-15 | `pathRuleViolations` 的 `unc` 分支不可达 | P3 | `paths.ts:85-87` |
| F3-17 | 挂载点/网络盘/移动盘不可见 | P3 | `recursive-walk.ts:126-161`；`target-safety.ts:36-105` |

**V3-B-01 · 越界判定与写入坐标系不同源（残留三处）**

- **当前实现**：`file-collection.ts:158-192` 的 `writeImportFile` 是导入写盘唯一收口，`:222` 用 `createTargetSafetyChecker(root)`；`applyItem` 已在 `:856` 改调它。**未收口三处**：`digestLocal`（`:509-516`）仍 `existsSync` + `sha256File` 直连真实 fs、可读 home 外文件哈希；大条目流式写口仍不存在（`:724` 注释自述）；`ctx.target.fs.*` 门面自身是否围栏属宿主 seam（`NOT VERIFIED`）。
- **预期行为**：任何「读/写 home」的入口与 `restore.ts:42` 同强度。
- **复现条件**：`digestLocal` 被喂一条指向 home 外的 ref → 读到外部文件哈希。静态推断。
- **实际影响**：写侧已闭；读侧仍有一条不设防的元数据读取口（只取哈希，不取内容）。
- **根本原因**：与 P0 台账 `B11` 同源——文件类适配器手上没有统一的根与围栏；`B10` 记录过「围栏在单测里恒放行」的假覆盖。
- **推荐方案**：`digestLocal` 与 `sha256File` 调用点统一走同款 checker；长期请宿主补流式写口。
- **兼容性影响**：收紧，无破坏。
- **相关代码与测试位置**：`file-collection.ts:158-192`、`:222`、`:509-516`、`:856`；`target-safety.ts:41-43`；`restore.ts:42`；对照 `extras.ts:855-944`。

**F1-04 · `allowOutsideHome` 整条链路无实现**

- **当前实现**：`facadeOf` 对 `root === 'absolute'` 恒返回 `undefined`（`plugin-data.ts:257-260`）；收集期报 `pluginDataAbsoluteUnsupported` 后 `continue`（`:719-723`）；`analyzeImport` 判 `Error`（`:979-984`）；`applyItem` 再拒（`:1083-1091`）。唯一持久化状态是声明台账（`:113`），**无授权记录**。
- **预期**：契约 §2.12（`:307`）「首次收集显示实际绝对路径、由用户确认后才收」；§5.7 定义包内 `//` 前缀与「本机无授权 ⇒ 跳过并提示」。
- **复现**：任何 `allowOutsideHome: true` 声明在本仓导出/导入都报码跳过。静态可读。
- **影响**：外置盘/NAS 迁移场景完全不可用；「路径变了要不要重授权」「撤销授权后已有备份怎么办」**无对象可答**。
- **根因**：宿主门面只提供 `osHome`/`dshHome` 两个根，契约按三个根设计。
- **推荐**：二选一——(a) 收窄契约到两个根，`allowOutsideHome` 只保留「解析期拒绝 + 报码」；(b) 补宿主绝对目录门面 + 授权台账（键 `pkg + areaId + 归一绝对路径`）。**建议 (a) 先收窄**。
- **兼容**：(a) 文档删减零风险；(b) additive。
- **位置**：`plugin-data.ts:257-260`、`:719-723`、`:979-984`、`:1083-1091`；契约 `:281-307`、`:401-407`、`:426`；测试 `plugin-data.test.ts:682` 只钉「只出告警不静默吞」。

**F3-04 · 枚举与读取之间无 fd 级绑定**

- **当前实现**：导出 `listRelPaths`（`file-collection.ts:326`）→ 边界判定（`recursive-walk.ts:148/207`）→ `restrictUnits`（`:343`）→ `mapLimit` 并发 `stat`（`:372-384`）→ `readMember`（`:401`）→ `readFile`（`:500`）；无 `O_NOFOLLOW`、无 `openat`、无 `fstat` 校验。
- **预期**：判定与使用绑定同一 inode。
- **复现**：枚举后读取前把 `skills/a.md` 换成 junction。
- **影响**：可绕过敏感判据与 home 边界；`followedLinks`/`skippedLinks` 失真。
- **根因**：`RecursiveListing` 只带路径字符串（`recursive-walk.ts:22-40`）。
- **推荐**：读侧 `open(O_RDONLY|O_NOFOLLOW)` + `fstat`；Windows 无 `O_NOFOLLOW`，用 `lstat(p).ino === fstat(fh).ino && !lstat(p).isSymbolicLink()`；`RecursiveListing` 增 `dev/ino`（枚举期已 stat）。
- **兼容**：无。
- **位置**：`file-collection.ts:301-456`、`:481-502`；`zip-security.ts:87-113`；无竞态用例。

### 3.3 C · 文件收集与过滤

| ID | 问题名 | 严重度 | 证据 |
|---|---|---|---|
| **F3-01** | 基类文件分区无敏感判据，默认全量收集可把私钥写进明文 ZIP | **P0** | `exporter.ts:625-630`；`file-collection.ts`（无判据）；`paths.ts:204-229` |
| **F3-02** | 导出侧跟随 home 内符号链接读目标内容，按名判据失效 | **P0** | `recursive-walk.ts:193-218`；`file-collection.ts:465-467`、`:481-502` |
| **F1-01** | 未授权/禁区路径静默回落继续收集 | **P0** | `plugin-data.ts:344-391`、`:370-383`；`registry.ts:468-500` |
| F1-03 | 无效枚举值静默取默认，`invalid-field` 不存在 | P1 | `registry.ts:1183-1185`、`:972-978`；`plugin-data.ts:128-139` |
| F3-06 | 恢复时大小写碰撞静默覆盖（extras 有检测，基类没有） | P1 | `file-collection.ts:346-365`、`:393`、`:432`；`extras.ts:955-968` |
| F1-07 | `resolve` 失败七因塌缩成零告警 | P2 | `plugin-data.ts:394-437`、`:344-391`；`registry.ts:462-466` |
| F1-09 | 未知字段与拼错字段静默忽略 | P2 | `registry.ts:1184-1245` |
| F1-10 | 自述声明的区域永不进默认导出，契约未述 | P2 | `plugin-data.ts:150-157`、`:193-200` |
| F3-12 | Hard Link 对按名判据天然免疫 | P2 | `recursive-walk.ts:189-218`；`paths.ts:204-216` |
| F3-13 | extras walker 把 FIFO/socket/设备当普通文件，可挂死导出 | P2 | `extras.ts:176-208`、`:297-322` |
| F3-14 | 文案承诺射程超出实现射程 | P2 | `messages.ts:41-56`；`exporter.ts:625-630` |

**F3-01 · 基类文件分区无敏感判据**

- **当前实现**：`FileCollectionAdapter` 全文不 import `isSensitiveHomeRel`/`isSensitiveFileName`；`collect()`（`:301-456`）唯一排除是 `linkWarnings` 与字节闸门。全局兜底 `exporter.ts:630` 只有 `isSensitiveHomeRel`，**缺 `isSensitiveFileName`**（`*.pem`/`*.key`/`id_rsa`/keystore 不判）。收集侧两处（`plugin-data.ts:815`、`extras.ts:96`）用完整组合。
- **预期**：敏感判据分区无关。
- **复现**：`skills/keys/id_rsa` 随 skills 分区导出。
- **影响**：私钥进包而 `manifest.containsSecrets` 仍 false——与 `paths.ts:199-203` 记载的历史事故同型。
- **根因**：判据按分区挂而非按载荷挂；`paths.ts:204` 注释声称两处共用，实际缺一侧的一半。
- **推荐**：`exporter.ts:630` 补 `|| isSensitiveFileName(rel)`；把判定移到 exporter 统一出口，使基类分区自动覆盖。全局层只做「排除 + 可见告警」，不做整分区失败（否则 `self` 分区合法 `auth.json` 会把既有备份从成功变失败）。
- **兼容**：收紧，需 CHANGELOG。
- **位置**：`exporter.ts:625-630`；`plugin-data.ts:815`；`extras.ts:92-97`；`paths.ts:204-229`；测试 `paths.test.ts:100-114` 只测名字判定。

**F3-02 · 符号链接让按名判据失效**

- **当前实现**：`listFilesDetailed` → `recursive-walk.ts:193-218` 跟随链接，只判目标是否在 home 内，不判形态；`readMember` 用链接名读目标内容。
- **预期**：读取前按 realpath 再判敏感形态。
- **复现**：`ln -s ~/.dsh/.credentials.yaml ~/skills/notes.txt` 后导出 skills。
- **影响**：包内字节即凭据明文；`contentHash` 是凭据内容的 SHA-256（离线校验 oracle）。射程＝走 `recursive-walk` 的分区；extras 不受影响（链接即停）。
- **根因**：判据作用在声明路径，采样作用在解析后路径。
- **推荐**：`readMember` 前 `realpath`，`path.relative(osHomeDir, real)` 再喂判据；命中记 `skippedSensitive`。与 F3-04 的 fd 绑定合并实施。
- **兼容**：少收「用链接组织、目标恰为凭据形态」的条目。
- **位置**：`paths.ts:204-229`；`recursive-walk.ts:193-218`；`file-collection.ts:465-467`、`:481-502`。

**F1-01 · 未授权/禁区路径静默回落继续收集**

- **当前实现**：`applyPosition` 在 `disposition === 'not-allowed' | 'forbidden'` 时只 `patternWarnings.push(...)`（`plugin-data.ts:370-383`），随后照常 `areas.push`；`resolveAreaPosition` 对这两种状态返回 `{...fallback, disposition}`，`fallback = { root: area.root, relPath: area.relPath }`（`registry.ts:473,497,498`）。
- **预期**：契约 §2.6「设了就以它为准，不会回落」；§5.1 第 6 步「主目录外 ⇒ 必须 `allowOutsideHome` + `id`，否则跳过」。
- **复现**：声明 `{ path: ".config/x", env: ["X_HOME"] }`，用户设 `X_HOME=D:/data`（主目录外、未授权）→ 收 `<home>/.config/x` 而非 `D:/data`。
- **影响**：真实数据一个字节没进包，包内是过时目录；报告只说「不允许的路径」，代码做的是「换了目录收」；恢复再写回旧位置，固化错误位置。
- **根因**：`disposition` 只作文案分流，未参与「是否收集」决策；`fallback` 把「值本来就空」与「拒绝越界」压成同形。
- **推荐**：`not-allowed`/`forbidden` ⇒ 本轮零 ref 并保留告警；`fallback` 收窄为「值空/非法」。
- **兼容**：非破坏（声明格式不变），备份体积可能下降。
- **位置**：`plugin-data.ts:344-391`、`:370-383`；`registry.ts:468-500`；测试 `plugin-data.test.ts:670` 只钉内置来源，「声明来源的 not-allowed 分支零测试」。

**F1-03 · 无效枚举值静默取默认**

- **当前实现**：`role`/`backup`/`required` 走三元兜底（`registry.ts:1184,1185,1243`）；`PluginDataDroppedArea['reason']` 只有 10 项（`:972-978`），`DROP_REASON_KEYS` 同 10 项（`plugin-data.ts:128-139`）——**类型上不可能存在 `invalid-field`**。
- **预期**：契约 §5.1 第 2 步「取值不在枚举内 ⇒ 丢弃（`invalid-field`）」；§4（`:341`）「非法值不会猜一个」。
- **复现**：`{ "path": "logs", "role": "assets", "backup": "none" }` → 静默按 `take` 进包。
- **影响**：写错反而得到更危险的默认（本想 `skip` 的大目录被收进包），报告零提示。
- **根因**：同一解析函数并存「容忍兜底」与「严格告警」两套读法。
- **推荐**：二选一并与契约对齐——建议「字段级 warning + 采用默认」并改契约 §5.1。
- **兼容**：改判丢弃会让部分声明从「能收」变「不能收」；warning 方案零行为变化。
- **位置**：`registry.ts:1183-1185`、`:972-978`；`plugin-data.ts:128-139`；测试 `plugin-data-improvements.test.ts:123` 只覆盖 `id` 非法。

### 3.4 D · 父子区域、重叠与所有权

| ID | 问题名 | 严重度 | 证据 |
|---|---|---|---|
| **V3-D-01** | 父子扣除承诺与实现不一致（实现里没有扣除） | **P0** | `registry.ts:1324`、`:309-320`、`:692-708`；契约 `:361/:373-377/:381/:411/:439`；→ `INV-COLLECTION-006` |
| F2-05 | 包内无区域身份，导入归属由本机重算 | P1 | `schema/types.ts:152`；`plugin-data.ts:962-968` |
| F2-02 | 声明与声明之间重叠无判定，产生幽灵单元 | P1 | `registry.ts:846-885`、`:843-844` |
| F4-09 | 同一目标多 entry 命中无去重无检测，后写覆盖且都记成功 | P1 | `restore.ts:694-747`；对照 `backup.ts:347-360` |
| F2-09 | 声明覆盖内置的反向重叠不消解 | P2 | `registry.ts:826-829`、`:846-885` |
| F2-13 | `resolveDeclaredOverlaps` 不区分 `root === 'absolute'` | P2 | `registry.ts:863-876`、`:811-824` |
| F2-04 | 卸载后区域消失，台账不识别「消失」，数据变孤儿 | P1 | `plugin-data-drift.ts:76-104`、`:154-166`；`plugin-data.ts:507-543` |
| F2-14 | shadow 缺 root/裁决依据，告警 20 条静默截断 | P3 | `registry.ts:798-808`、`:1040-1063` |

**V3-D-01 · 父子扣除承诺与实现不一致**

- **当前实现**：`parseDeclaredAreas` 只把 `d.excludes` 原样搬成 `excludeRel`（`registry.ts:1324`），**没有**从父区域收集面减去子区域；全仓 `grep 扣除|subtract|parentArea` **0 命中**（本轮复核：`excludeRel` 的写入来源只有内置表硬编码 `:189/:222/:235/:275/:945` 与声明 `:1324`，**没有第三来源 = 子路径**）。收集面由 `areasForSection` 全量返回（`:309-320`），排除只看本条区域自己的 `excludeRel`（`isExcludedRel`，`:692-708`）。
- **预期行为**：契约五处——`:361`（§5.1 第 7 步「子区域从父区域里划走」）、`:373-377`（§5.3 整节）、`:381`（§5.4「声明成 `cache` 的子目录不需要父再写一遍 `exclude`——扣除是自动的」）、`:411`（§5.8「构成父子关系的按 5.3 扣除」）、`:439`（术语表「父子扣除」）。
- **复现条件**：契约自带夹具即可复现——`plugin-data-registry.test.ts:590-611` 声明父 `.pkg-a`（config）与子 `.pkg-a/media/assets`（assets），父无 `excludeRel`，两区域都存活 ⇒ `.pkg-a/media/assets/*` 同时落在父（pluginData）与子（pluginAssets）两个收集面。
- **实际影响**：① 同分区重叠 → 第二个区域的同 ref 被去重吞掉，只剩一条计数告警；② 跨分区重叠（父 config / 子 assets 最常见）→ 同一文件两份字节进两个 zip 前缀，恢复时两个计划项写同一目标、无仲裁（与 F4-09 同链）；③ 用户按契约写就必然重复，而 P0 台账 `INV-COLLECTION-006` 早判「同一文件不得重复进包」为 `PARTIALLY_SATISFIED`。
- **根本原因**：把「区域」当收集单位而非归属单位；归属器 `areaOfPath`（`:762-795`）只在查询时用，收集时不据此剪枝。
- **推荐方案**：新增纯函数 `ownerOfRef(root, rel, areas)`（最长前缀 + 排除 + 同长度按声明顺序后到者优先），收集期按 owner 剪枝；`parent` 自动生成扣除项并与手写 `excludeRel` 求并。**不新增必填字段**。
- **兼容性影响**：无 MAJOR；修复后收的文件**变少**（原来重复），需 CHANGELOG 明说「重复副本不再产生」。内置表行为不变。
- **相关代码与测试位置**：`registry.ts:1130-1331`、`:309-320`、`:692-708`、`:747-750`、`:762-795`；测试 `plugin-data-registry.test.ts:590-611`、`:139-148`。

**F2-05 · 包内无区域身份，导入归属由本机重算**

- **当前实现**：manifest 的 `sections` 是 `Record<SectionId, boolean>`（`schema/types.ts:152`），无按区域清单；包内文件以 `plugin-data/<ref>`、`plugin-assets/<ref>` 存在（`section-registry.ts:395-414`、`:449-461`）；导入侧单元 id 由**本机** `sources` 铺作用域后归区域（`plugin-data.ts:962-968`，注释明写「用本机白名单表铺作用域」）。
- **预期**：包内记录「ref 属于哪个区域、哪份声明」，导入时据此校验。
- **复现**：A 机 `id:'main', path:'.p'` 备份；B 机升级后 `path:'.p2'`；导入 A 包 → 文件落 `.p`，单元归属按 B 机算 → 不属于任何区域或落到别的区域。
- **影响**：① 目标机未装插件 → 文件照样落盘且无归属，报告只说「写成功」；② 声明已改 → 包与清单对不上却无人发现；③ 不可信包可放任意 ref，缺「是否属于声明区域」的校验点。这是本次审计唯一**同时影响正确性与安全边界**的缺口。
- **根因**：把区域当纯派生内存结构，反推依赖目标机声明，而两边声明无契约约束。
- **推荐**：manifest 增可选 `areas` 段；导入校验三条——① 每个 ref 必须映射到一条 `areas`；② `areas` 每条在包内必须有文件或显式 `empty`；③ 与本机声明不一致时「包内为准 + 告警」。缺 `areas` 的老包走今天行为并标 `UNVERIFIED`。
- **兼容**：additive；一旦开始校验需「先报告、后拒绝」两阶段，否则 MAJOR。
- **位置**：`schema/types.ts:152`；`section-registry.ts:395-414`、`:449-461`、`:492-500`；`plugin-data.ts:827-839`、`:949-990`。

**F2-02 · 声明与声明之间重叠无判定**

- **当前实现**：`resolveDeclaredOverlaps(builtin, declared, prefix)` 的 `cover` 只由 `builtinCoverage(builtin)` 生成（`registry.ts:811-824`），声明集合内部两两不比较；唯一调用点 `plugin-data.ts:478`；注释明确承认不在范围内（`:843-844`）。
- **预期**：两个来源声明同一目录（或一方包含另一方）时要有确定性裁决并可见。
- **复现**：插件 A 与 B 声明同一 `path` 且同 `id` → 两者都 `kept`。
- **影响**：单元 id 含包名 discriminator，界面两个开关，但底层 ref 相同 → 勾 A 不勾 B 仍会被带走，取消 A 也带不走，勾选与包内容脱钩。
- **根因**：重叠消解实现为「内置权威 + 声明让位」，不是全来源集合上的所有权收敛。
- **推荐**：对全部来源做一次 owner 收敛，同 ref 多 owner 时补 `shadowedBy`，`unitIdOf` 只对 owner 返回单元；声明之间用确定性 tiebreak 并写进契约。
- **兼容**：行为收窄（一个插件从界面消失，不丢数据），需契约说明 + MAJOR 提示；老备份不受影响。
- **位置**：`registry.ts:798-808`、`:811-885`；`selection-model.ts:1346-1375`；`plugin-data.ts:827-839`。

**F4-09 · 同一目标多 entry 命中，后写覆盖且两条都记成功**

- **当前实现**：`planRestore` 按 `snapshotEntries` 顺序逐条生成 action（`restore.ts:694-747`），**不按目标路径去重**，也不检测「两个 adapter 解析到同一 abs」。对照：导入前快照侧有去重键 `adapter\0file\0ref`（`backup.ts:347-360`）。
- **预期**：任务书 §3D 要求「多区域恢复到同一目标的处理」；至少**检测并报告**冲突。
- **复现**：`pluginData` 两区域声明同一物理路径，或 `pluginData` 与 `extras` 都认领同一 home 顶层条目 → 两条解析到同一 abs，执行时后者覆盖前者。
- **影响**：结果取决于 entries 顺序（不稳定）；`restored` 里同一路径出现两次，用户看不出只有最后一份生效。
- **根因**：恢复计划逐 entry 映射而无目标维度聚合；区域所有权语义未下沉到引擎。
- **推荐**：计划期按 `abs` 建索引，同 abs 多条 → 一条 `conflict` 动作（`skip` 的兄弟 kind），报「N 个区域指向同一文件，未执行」并附各 entry 的 `adapter`/`ref`。
- **兼容**：`RestoreActionKind` 新增成员，UI 可先复用 `skip` 展示。
- **位置**：`restore.ts:694-747`；`backup.ts:347-360`。

### 3.5 E · 备份恢复与事务

| ID | 问题名 | 严重度 | 证据 |
|---|---|---|---|
| **V3-E-02** | 合法大包被官方自检判 `CORRUPT` | **P0** | `backup-verify.ts:180`；`utils/zip.ts:44-49,53,88-89` |
| **F4-01** | 恢复前完整性校验缺省关闭 | **P0** | `restore.ts:551-561`、`:870-871` |
| **V3-E-01** | 八步阶段完整性 + 区域级事务覆盖 | **P1** | §1.1 八步表；逐项行号见本条 |
| F4-03 | 导出与恢复不互斥 | P1 | `export-import-lock.ts:25,52,67-82`；`restore.ts:870-1051` |
| F4-06 | 目标安全检查只在计划期做一次 | P1 | `restore.ts:294-310`、`:829`、`:936-1033` |
| F4-07 | 恢复不可自动撤销，`pre-restore` 只是明文副本且会被淘汰 | P1 | `restore.ts:345-364`、`:891-900`；`backup.ts:675-676,954-982` |
| F4-08 | 不恢复权限/时间戳/只读位/ACL | P1 | `restore.ts:949-988`；`backup.ts:363-477`；`atomic-write.ts:322-343` |
| F4-05 | 备份包无一致性时点 | P1 | `exporter.ts:502-518`、`:610-657`；`backup-plan.ts:236-259` |
| F4-10 | 部分备份失败只降级为 warnings，包上无「缺件」标记 | P2 | `backup-plan.ts:346-351`、`:364-372`；`exporter.ts:742-754` |
| F4-13 | `pre-restore` 把将被覆盖的原文明文复制进快照目录 | P2 | `restore.ts:359-364`、`:951,963,971,983` |
| F4-14 | 回滚 WAL 写失败被静默吞掉 | P2 | `rollback.ts:235-238`；对照 `restore-wal.ts:104-105,141-155` |
| F4-15 | journal 断电窗口的目录 fsync 未证实（UNVERIFIED） | P2 | `journal.ts:244`、`:422-428`；`atomic-write.ts:275-320` |

**V3-E-02（修订）· 超 500 MiB 的合法备份包会被自检判 `CORRUPT`**

> **纠错（本轮）**：上一版写「任一条目压缩比 > 200 也会误杀」，**不成立**。实测 `BUNDLE_ZIP_LIMITS` 只覆盖 `maxTotalBytes`（`utils/zip.ts:88-89`），`maxEntries` 与 `maxRatio` **明确不动**（同文件 `:86` 注释：「`maxEntries` / `maxRatio` 不动（zip bomb 防护靠这两条）」）。写侧 `planZipWrite` 也用同一 `maxRatio` 拦（`:473`），所以导出侧根本产不出 ratio > 200 的条目。**唯一分叉是解压总量上限**：读侧默认 500 MiB（`DEFAULT_ZIP_SAFETY_LIMITS.maxTotalBytes`，`:46`）vs 本插件包 2 GiB + 64 MiB（`BUNDLE_MAX_TOTAL_BYTES`，`:63`）。

- **当前实现**：`backup-verify.ts:180` 调 `createHardenedZipParser()(buf)`，**不传 `defaultLimits`** ⇒ `parseZip` 合并成 `DEFAULT_ZIP_SAFETY_LIMITS`（`utils/zip.ts:1118`）；限额不在 parse 时判，而在**逐条读取解压时**判（`totalUncompressed > maxTotalBytes` 于 `:941`；`ratio > maxRatio` 于 `:947`）。导出写包用 `BUNDLE_ZIP_LIMITS`（`exporter.ts:366`）。
- **预期**：自家产物按 `BUNDLE_ZIP_LIMITS` 校验（与 AGENTS.md「本插件产物 = BUNDLE_ZIP_LIMITS」同口径）。
- **复现条件（精确）**：包内**解压后累计字节 > 500 MiB**（`524,288,000`）且 ≤ 2,214,592,512 时，`verifyBackupZip` 在读取条目阶段抛 `ZipSafetyError` → `catch`（`:181-184`）→ `verdict: 'CORRUPT'`，文案为「cannot open zip」。**低于 500 MiB 的包不受影响**。压缩比与条目数不是分叉点（读写两侧同值）。
- **实测证据（本轮跑的）**：用 `zipToBuffer` 造 1 KiB 单条目包 → `parseZip(buf, BUNDLE_ZIP_LIMITS)` 正常返回；把 `maxTotalBytes` 压到 100 时 **parse 阶段不抛**（证明限额在读取期而非解析期生效）。据此：机制层面 `VERIFIED`，**真实 >500 MiB 包端到端未跑** ⇒ 该条整体 `PARTIALLY_VERIFIED`。
- **实际影响**：这是 `exports/` 里备份的**唯一只读校验入口**（模块头注释 `:2-6` 自述）。超过 500 MiB 备份的用户（含 `sessions` + `pluginData` 的常见组合）会被告知「损坏」，进而重导或放弃备份。
- **根本原因**：`createHardenedZipParser` 的缺省参数被当成「通用安全默认」复用，未区分包族；而 `BUNDLE_ZIP_LIMITS` 当初只放宽了总量（`:86` 记录了理由），没有对应的读侧入口。
- **推荐方案**：`:180` 改传 `createHardenedZipParser(BUNDLE_ZIP_LIMITS)`；**不要**顺手放宽 `maxRatio`（两侧本就一致，放宽等于削弱 zip bomb 防护）。
- **兼容性影响**：只放宽读侧总量上限，产物字节与格式零变化。
- **相关代码与测试位置**：`backup-verify.ts:140-184`、`:180`；`utils/zip.ts:44-49`、`:63`、`:86-89`、`:473`、`:941`、`:947`、`:1118`；**该模块无 `*.test.ts`**（glob 已确认）。

**V3-E-01（重写）· 恢复八阶段职责与缺口**

> **纠错（本轮）**：本文件上一版把这一条写成「Stage 缺失」。表述不准确——**没有名为 `Stage` 的函数，不等于没有 Stage 等价能力**。`MutationTransactionCoordinator`（286 行）、`restore-wal.ts`（182 行）、`journal.ts`（697 行）、`backup-verify.ts`（250 行）、`rollback.ts`（204 行）都已存在。下面逐阶段给出「实际执行的函数或机制」，再判缺口。

| 阶段 | 实际函数/机制 | 输入 → 输出 | 持久化 | 崩溃恢复 | 回滚 | 覆盖 pluginData/Assets | 测试证据 | 尚存缺口 |
|---|---|---|---|---|---|---|---|---|
| **Prepare** | `planRestore`（`restore.ts:546-841`）+ `RestoreOptions` | 快照目录 + homeDir + profile → `RestorePlan` | 否（纯内存计划） | 不适用（零写入） | 不适用 | 是（按 `snapshotEntries` 逐 entry 映射，含两个文件分区） | `restore-manage.test.ts` 5 例 | 核心引擎**不取锁**，两笔恢复可同时规划，只靠 journal `active≤1` 拦（`F4-03` 邻域） |
| **Validate** | `validateSnapshotForRestore`（`restore.ts:454-526`）→ `verifySnapshot`（`backup.ts:1068-1136`） | 快照路径 + `snapshotsRoot` → 校验结论/抛错 | 否 | 否 | 否 | 是（校验覆盖 manifest 全部 `blobHashes`，不区分分区） | `restore-failure-state.test.ts` 1 例 | **仅在传 `snapshotsRoot` 时调用**（`restore.ts:552`），缺省入口不校验 → `F4-01` |
| **Preview** | `RestorePlan`（`restore.ts:79-107`）+ `summarizeActions`（`:843-861`） | 计划 → 人类可读摘要 | 否 | 否 | 否 | 是 | `restore-manage.test.ts` | 只有整批确认粒度，**无逐项开关**（`RestoreOptions` 无 per-action confirm） |
| **Snapshot** | pre-restore：`createPreRestoreAttemptDir`（`:345-357`）+ `copyToPreRestore`（`:360-364`）；导入前：`createSnapshot`（`backup.ts:520-601`） | 目标文件 → `pre-restore/<stamp>/<seq>-<safe>` | **是**（明文副本） | 是（目录在盘上） | 只存字节不存语义 | 是（按 entry 逐个复制，不判敏感） | `backup.test.ts` 21 例（快照侧） | ① **惰性**：只在「将被覆盖/删除」时复制；② 无 staging 副本；③ 敏感目标明文落盘（`F4-13`） |
| **Stage** | **无同名函数**。最接近的等价物是 `transaction-coordinator.ts` 的 `MutationTransactionCoordinator`（`CoordinatorStepSpec` / `CoordinatedStepResult` / `CoordinatorResult`，`:26/35/61/90`）+ `restore-wal.ts` 的「首个写之前登记全部动盘动作 + `beforeFp`」（`:99-103`、`:111-140`） | 动作序列 → 逐步结果 | **是**（WAL `planned` 记录） | **是**（WAL 是崩溃恢复的唯一证据） | 是（`CoordinatorResult` 带失败分支） | 是（动作级，不按区域聚合） | `transaction-coordinator.test.ts` 8 例、`restore-wal.test.ts` 7 例、`restore-crash-injection.test.ts` 4 例 | **缺「区域作为提交单元」**：动作级 WAL 可证明单动作，但无法按区域整体提交/整体放弃；无 per-area staging 目录 ⇒ 失败必然留混合态 |
| **Verify** | 快照本体：`verifySnapshot`（`backup.ts:1068-1136`，全量 blob hash）；逐动作：`restore-wal.ts:141-155` 的 `settle` 写 `afterFp` | 写后状态 → `done`/`attention` | **是** | 是 | 否 | 是 | 同上 | **恢复写完后不对目标复核**：`afterFp` 记的是「我以为写成了什么」，不是「读完目标算出的 hash」；唯一近似是 ghost-session 报告（`restore.ts:1038-1048`） |
| **Commit** | journal `COMMITTED`（`transaction-coordinator.ts:211-220`：`store.moveToCompleted` + `releaseLock`） | journal 状态迁移 | **是**（`journal.ts` 原子持久化） | **是**（`judgeRestoreResume`） | 否 | 是（操作级，不分分区） | `journal.test.ts` 23 例 | **直接调 `restore()` 时无 terminal 记录**（`restore()` 自身不写 commit），崩溃后只能靠 WAL 推断 |
| **Rollback** | `rollback.ts:215-246`（导入补偿，逆序 + `entryDone`） | 导入前快照 entries → 部分恢复 | 部分（`entryDone` 为 best-effort，`F4-14`） | 是（journal `rollback` 段） | **是**（这是它本身） | 是（导入侧） | `rollback.test.ts` 6 例 | **恢复侧没有等价物**：恢复不产生 `snapshot.entries`，`rollback.ts` 不在其能力面内 ⇒ 误恢复只能手工拷回（`F4-07`） |

**本条的准确结论（替换上一版「Stage 缺失」）**：

1. 八阶段里 **Prepare / Validate / Preview / Snapshot / Verify / Commit / Rollback 都有对应实现**（`Stage` 无同名函数，但 `MutationTransactionCoordinator` + WAL 承担了「登记—执行—结算」的职责）。
2. 真正的缺口只有两处：**（a）没有「区域」这个提交粒度**——现有能力是动作级，不是区域级；（b）**Verify-after-write 缺位**——写完不读目标复核。
3. 因此「区域级事务」的落点不是新建 Stage，而是：给 `CoordinatorStepSpec` 增加「区域」这一层的分组与批提交语义，并在 `settle` 之后补一次目标侧 hash 复核。见 §4 Q8。
4. 证据等级：`PARTIALLY_VERIFIED`（职责逐项核到函数与行号；无阶段级崩溃恢复实测）。

**F4-01 · 恢复前完整性校验缺省关闭**

- **当前实现**：`planRestore` 只在 `opts.snapshotsRoot !== undefined` 时调 `validateSnapshotForRestore`（`restore.ts:551-561`）；`restore()` 直接 `planRestore(opts)`（`:871`）。不传时 `metadataHash` 与全部 `blobHashes` **一个都不算**，只做字符串越界检查（`:257-261`、`:277-281`）。
- **预期**：任何写盘前必须证明「快照字节 == 元数据声明的字节」，不可证即拒绝。
- **复现**：本地快照 `blobs/<uuid>` 被截断或改 1 字节 → 调 `restore({ snapshotDir, homeDir, profile })` → 坏字节写进目标，计划里无任何告警。
- **影响**：损坏的回滚点静默覆盖真实文件，`report.restored` 记为「已还原」；唯一退路 `pre-restore` 也只有这份坏数据。
- **根因**：`snapshotsRoot` 是可选参数（为兼容旧 CLI 保留），`restore()` 没有「从 `snapshotDir` 推导父目录」的兜底。
- **推荐**：`planRestore` 缺省从 `path.dirname(snapshotDir)` 推导并强制校验；仅 `LEGACY_REQUIRES_CONFIRMATION` 允许显式确认后放行（分支已有，`:503-505`、`:519-521`）。
- **兼容**：行为收紧、调用形状不变；「手改过 snapshot.json 的老快照」会从「能恢复」变「拒绝」，需写进变更说明。
- **位置**：`restore.ts:546-561`、`:870-871`；`backup.ts:1068-1136`；测试 `restore-failure-state.test.ts`（1 例，未覆盖「缺省不校验」）。

**F4-03 · 导出与恢复不互斥**

- **当前实现**：`export-import-lock.ts` 是进程内单互斥，`kind` 只有 `'export' | 'import'`（`:25`、`:52`、`:67-82`）；`restore()` 全程不取该锁，靠 env-lock + journal（`restore-resume.ts:326-338`）。
- **预期**：模块注释（`:4-8`）明确要防「导出半写状态的包」；恢复写盘强度与导入同级。
- **复现**：同进程内启动 `restore()`（分钟级），期间从 GUI/CLI 发起导出 → 导出成功，包内部分是恢复中间态。
- **影响**：包自洽、事后无从分辨，正是注释描述的那场灾难。
- **根因**：互斥种类没有 `'restore'`，恢复走另一条锁，两条锁的交接面无人负责。
- **推荐**：`ExportImportKind` 扩为 `'export' | 'import' | 'restore'`，`restore()` 入口取锁；或恢复期间写「维护中」标记让导出 fail-fast。
- **兼容**：`EXPORT_IMPORT_BUSY_CODE` 语义不变，新增 holder 值，客户端文案补一键。
- **位置**：`export-import-lock.ts:25,52,67-82`；`restore.ts:870-1051`；测试 `export-import-lock.test.ts` 6 例未覆盖 restore。

**F4-06 · 目标安全检查只在计划期做一次**

- **当前实现**：`assertPlanTargetsSafe`（`restore.ts:298-310`）在 `planRestore` 末尾调用（`:829`）；执行循环（`:936-1033`）只做 `homeAbs` 字符串越界，不再复查真实路径。
- **预期**：每个写动作落地前，目标及父链的「非 symlink / 非 junction / 仍可解析」必须重新成立。
- **复现**：计划后、确认前（GUI 上可能隔数分钟）在 home 内把目标父目录换成 junction → 执行时 tmp 建在攻击者指定目录、`rename` 覆盖到外部目标。
- **影响**：home 内可写载体（第三方插件数据目录、`pluginFiles`）可把恢复加载点重定向到 home 外。
- **根因**：安全判定被当作「计划属性」而非「每个写动作的前置条件」。
- **推荐**：把 `check(abs)` 移进执行循环，每个写动作前一次 `lstat`；不一致 → 该动作 `attention` + 跳过，不整批失败（与 WAL 的 attention 语义对齐）。
- **兼容**：行为收紧，只影响「计划后目标被改」。
- **位置**：`restore.ts:294-310`、`:829`、`:936-1033`；测试 `restore-target-symlink.test.ts` 5 例**只覆盖计划期**。

**F4-07 · 恢复不可自动撤销**

- **当前实现**：覆盖/删除前 `copyToPreRestore`（`restore.ts:951,963,971,983`）落到 `<snapshotDir>/pre-restore/<stamp>/<seq>-<safe>`（`:360-364`）；**没有任何函数消费它做反向恢复**；`rollback.ts` 只处理导入前 `snapshot.entries`（`:215-246`）。保留策略 `PRE_RESTORE_KEEP_ATTEMPTS = 5` / `PRE_RESTORE_KEEP_DAYS = 30`（`backup.ts:675-676`），`prune` 按份数/天数删（`:954-982`）。
- **预期**：任务书 §3E「恢复操作的撤销和回滚」——逆操作应是一等公民。
- **复现**：误选快照覆盖 200 个文件 → 只能人工进 `pre-restore/` 逐个拷回，30 天后目录被删。
- **影响**：最需要撤销的场景恰好没有撤销工具；`rollback.ts` 的「full/partial 诚实报告」能力无法复用。
- **根因**：`pre-restore` 是「防御性旁路副本」而非「事务的一部分」——只存字节，不存语义。
- **推荐**：升级为反向计划——`pre-restore/<stamp>/plan.json` 记 `{target, priorExisted, priorBlob, priorMode}`，新增 `revertRestore(attemptDir)` 走同一套 WAL/lock；`prune` 对「有 plan 且未标记已 revert」的 attempt 不淘汰。
- **兼容**：additive；旧快照无 `plan.json` 时只保留手工路径。
- **位置**：`restore.ts:345-364`、`:891-900`；`rollback.ts:215-246`；`backup.ts:675-676,954-982`。

**F4-08 · 不恢复权限/时间戳/文件属性**

- **当前实现**：`hostFileRestore`/`fileRestore` 用 `atomicCopyFile(blob, abs)`（`restore.ts:956`、`:976`），不传 `mode`；`atomicCopyFile` 仅在调用方给 mode 时 `chmod`（`atomic-write.ts:328`、`:341-343`）。全库无 `utimes`/xattr 恢复调用。
- **预期**：任务书 §3E 明确列了「权限、时间戳和文件属性」；至少还原 `mode`，其余「不还原 + 报告说明」。
- **复现**：原 `settings.yaml` 为 `0600` → 恢复后 `0644`；Windows 只读/隐藏位丢失；`mtime` 变恢复时刻。
- **影响**：POSIX 上受限配置权限被放宽；依赖 `mtime` 的增量同步/构建看到虚假变更；「恢复」与事实不符。
- **根因**：快照只存内容（`backup.ts:363-477` 只记 `contentHash`），不存元数据。
- **推荐**：`SnapshotEntry` 增可选 `mode`/`mtimeMs`，恢复时 `atomicCopyFile(..., { mode })` 并补 `utimes`；**新字段不得参与 `metadataHash`**（`backup.ts:1036-1043`），否则旧快照一律 CORRUPT。
- **兼容**：snapshot schema additive，但 hash 口径必须守住。
- **位置**：`restore.ts:949-988`；`backup.ts:363-477`、`:1036-1043`；`atomic-write.ts:322-343`。

### 3.6 F · 同步与远程存储

| ID | 问题名 | 严重度 | 证据 |
|---|---|---|---|
| **F-SYNC-1** | `pluginData` / `pluginAssets` 是否在同步分区面内——无法证明 | **UNVERIFIED** | `syncSectionCatalog` / `syncDirs` / `optInSections` 在非 v2 源码 0 命中；唯一相关 `autosync-scheduler.ts:984` 注释 |

**F-SYNC-1 · 同步面是否含 `pluginData`**

- **当前实现**：`src/sync/` 顶层（v2 之外）grep `pluginData|pluginAssets` 只命中一条注释——`autosync-scheduler.ts:984`「（类型上限即 medium：secrets/credentialsStatus/pluginData/pluginFiles 根本不在同步面内）」；分区清单符号 `syncSectionCatalog` / `syncDirs` / `optInSections` 在非 v2 源码 **0 命中**。
- **预期行为**：任务书 §3F 要求判定 `pluginData` 是否参与同步。
- **复现条件**：不可复现——需 `src/sync/v2/` 实现才能判。
- **实际影响**：无法证明「插件数据会不会被推到远端」；`deviceSpecific` 声明（`backup-plan.ts:158-164` 把 `dsh-ssh.json` 列为明文凭据）在同步侧没有对应证据。
- **根本原因**：分区清单实际位置落在 `src/sync/v2/`（他人未提交改动中），读到的是半成品。
- **推荐方案**：`PROPOSED`——v2 合入后重跑同一条 grep：`Get-ChildItem src/sync -File -Include *.ts | Select-String 'pluginData|pluginAssets'`。命中即改判，未命中仍判 `UNVERIFIED`（注释不是行为）。
- **兼容性影响**：判定本身不影响代码。
- **相关代码与测试位置**：`src/sync/autosync-scheduler.ts:984`；`src/sync/v2/**`（本轮禁区，未读）。

### 3.7 G · Schema 与版本兼容

| ID | 问题名 | 严重度 | 证据 |
|---|---|---|---|
| **F1-05** | 声明没有 Schema 版本，也没有迁移器 | P1 | `registry.ts:1130-1135`；`plugin-data-declared.ts:87-108`；`schema/versions.ts:18-21,69-86` |
| F2-05（交叉） | 包内无区域清单 ⇒ 结构变更无版本闸门 | P1 | 见 §3.4 |
| F1-14 | 契约内部矛盾：目录不存在到底报不报 | P3 | 契约 `:193` vs `:420`；`plugin-data.ts:788-790` |
| H-F2（已核 PASS） | `compat-matrix` 版本声明行与代码一致（`0.14.0`） | PASS | `package.json:3`、`index.ts:209`、`compat-matrix.md:4` |
| H-F1（已核 PASS） | 迁移链不触 payload 形状 | PASS | `migrations/v1-to-v2.ts:10-16`；`migrations/index.ts:45-72` |

**F1-05 · 声明无版本化、无迁移器**

- **当前实现**：`parseDeclaredAreas` 只从 `dsh.dataDirs` 取数组（`registry.ts:1130-1135`），对 `version` 无任何读取；`schema/versions.ts` 只管两轴——bundle/Export `CURRENT_SCHEMA_VERSION = 1`（`:18-21`）与分区载荷版本（`:69-86`），与 `dataDirs` 无关；`schema/types.ts` 全文无 `dataDirs` 类型。
- **预期**：任务书 §3-F「是否存在正式 Schema Version / v1 v2 兼容 / 是否需要声明迁移器」。
- **复现**：向 `dataDirs` 加 `{ version: 2 }` → 因缺 `path` 判 `invalid-path`；改成 `{ version: 3, areas: [...] }` → 不是数组，形状检查直接返回空（`plugin-data-declared.ts:100-102`），**整包零区域、零告警**。
- **影响**：① 未来破坏性语义变更无法区分新老声明；② 旧 DSH 读新声明 = 静默按缺省收集（危险方向）；③ 无迁移器挂载点。
- **根因**：解析按「字段独立可选」设计，天然不需要版本；引入路径无关身份后必然需要。
- **推荐**：**不首选外层包裹**。若必须版本化，用「数组内每元素可选 `v`」——老 DSH 把 `v` 当未知键忽略，退化行为仍是「按老语义收集」；外层包裹会让老 DSH 读到非数组 ⇒ 零区域零告警。迁移器标 `PROPOSED`（`core/plugin-data-migrate.ts`：纯函数、幂等、只做字段级映射、不做 IO）。 <!-- doc-path-ignore -->
- **兼容**：additive；但**必须同时实现「未知版本 ⇒ 整条声明集丢弃 + 机器码」**，否则版本字段只是装饰。
- **位置**：`registry.ts:1130-1135`；`plugin-data-declared.ts:87-108`；`schema/versions.ts:18-21,69-86`；`schema/types.ts:394-400`；声明层版本化**无任何测试**。

### 3.8 H · 开发者体验与诊断

| ID | 问题名 | 严重度 | 证据 |
|---|---|---|---|
| **V3-H-01** | 契约 §4 的失败情形在界面没有有效覆盖 | **P2** | `ui/i18n.ts` 对 `dataDirs/outsideHome/保留前缀` **0 命中**；`messages.ts:36-40,57-80,114-157` |
| H-H7 | `allowOutsideHome` 的「首次确认」界面 0 文案 0 流程 | P1 | 契约 `:307`；`client/**` 对 `outsideHome/allowOutside/主目录外` 0 命中 |
| F1-15 | 10 个 drop reason 是稳定机器码，但不进报告、不进 CLI | P3 | `plugin-data.ts:128-139`、`:452-471`；`registry.ts:961-999` |
| F2-14 | shadow 缺 root/裁决依据，告警 20 条静默截断 | P3 | `registry.ts:798-808`、`:1040-1063` |
| F3-14 | 文案承诺射程超出实现射程 | P2 | `messages.ts:41-56` |
| H-H5 | 错误码插入字典句子的边界一处 | P3 | `client/chat/RollbackReviewDialog.tsx:522` |

**V3-H-01 · 契约 §4 的失败情形在界面没有有效覆盖**

- **当前实现**：`src/ui/i18n.ts` 对 `dataDirs` / `outsideHome` / `保留前缀` / `声明不是` grep **全空**；宿主消息键（`adapters/messages.ts:36-40,57-80,114-157`）覆盖约 14 条，其余无专属键。`pluginData` 在界面可勾选（按插件树渲染，`client/common/data/ContentPicker.tsx:229,839`），「缓存绝不收录」有文案（`i18n.ts:508` 一带），「环境变量覆盖即跳过」只有报告消息 `adapter.pluginDataEnvOverridden`（`messages.ts:39`），导出前无说明。
- **预期**：契约 §4 列的每种情形，在用户/作者可见处都能读到「哪一条被丢弃、为什么、怎么改」。
- **复现**：写一条 `role: "assets "`（尾空格）的声明 → 静默按 `config` 收（F1-03），界面零提示。
- **影响**：开发者只能读宿主报告；普通用户看到「声明生效了」，而行为已被静默改写。
- **根因**：诊断只落在「宿主消息」一个通道，UI 面从未接过 `pluginData` 的失败语义。
- **推荐**：见 §9——按「宿主日志 / CLI 诊断 / UI 提示 / 插件作者可见验证错误」四通道分工；UI 只接「用户能改的」那部分。
- **兼容**：纯新增文案；改既有 zh 值会命中 `engine-locale.test.ts` 键指纹冻结（AGENTS.md「只许追加」），需授权白名单。
- **位置**：`ui/i18n.ts`（0 命中）；`client/common/data/ContentPicker.tsx:229,839`；`client/common/data/section-labels.ts:37-46`；`adapters/messages.ts:36-40,57-80,114-157`。

**H-H7 · 「首次确认」界面 0 文案 0 流程**

- **当前实现**：契约 `:307` 承诺「首次收集时会把这个区域的实际绝对路径显示给用户，由用户确认后才收」；`client/**` 对 `outsideHome` / `allowOutside` / `主目录外` **0 命中**；`client/export/ExportView.tsx:611` 只把 `result.report` 交给渲染器。
- **预期**：同上。
- **复现**：任何 `allowOutsideHome: true` 声明——本仓走不到确认这一步（F1-04 已判无实现）。
- **影响**：契约里唯一一条「需要用户交互授权」的承诺，在软件里没有落点。
- **根因**：授权语义整体未实现（F1-04）。
- **推荐**：若 §5 采纳「收窄契约」，本条改判为「文档删减」；若补授权台账，UI 需独立「外部路径授权」面板，而不是把确认塞进导出流程。
- **兼容**：取决于 §5 选择。
- **位置**：契约 `:307`、`:360`；`client/export/ExportView.tsx:611`。

### 3.9 I · 资源限制与跨平台行为

| ID | 问题名 | 严重度 | 证据 |
|---|---|---|---|
| F4-04 | 内存闸门在分区收完之后才结算，单分区可先 OOM | P1 | `exporter.ts:502-589`；`bundle-memory.ts:27,67-101` |
| F4-11 | 备份与恢复全链路无任何超时 | P2 | 11 文件内 `withTimeout/setTimeout/AbortSignal` 0 命中 |
| F4-12 | 大目录扫描无中断、无断点续扫 | P2 | `backup-plan.ts:236-259`、`:296-377` |
| F2-12 | 台账读取期按 50 条截断，被截条目下轮报「新增」；淘汰按插入序 | P2 | `plugin-data-drift.ts:145`、`:154-166` |
| F3-09 | Unicode 文件名零归一化（NFC/NFD） | P2 | `paths.ts:9-13`、`:168-194` |
| F4-16 | 最大区域数量无任何限制（PROPOSED） | P3 | `backup-plan.ts:150-179`；`exporter.ts:456-467` |
| F3-16 | `MAX_REL_PATH_CHARS = 4096` 与 Windows 可写性不符 | P3 | `paths.ts:69-71`、`:88`、`:96` |
| F3-13 | extras walker 把 FIFO/socket 当普通文件（可挂死） | P2 | `extras.ts:176-208` |
| F3-18 | 「超深目录」两处分类不同 + 依赖目录名单两处硬编码 | P3 | `recursive-walk.ts:149-153`；`extras.ts:230-231,334-336` |

**资源限制实测表（数值取自代码，不取自文档）**

| 限制项 | 值 | 依据 | 判定 |
|---|---|---|---|
| 最大区域数量 | 无 | — | **PROPOSED**（F4-16，须先取真实分布） |
| 最大文件数量 | 无显式上限 | `backup-plan.ts:296-377`；ZIP 条目读侧 10 000（`utils/zip.ts:45`） | 缺失 |
| 单次导出凭据扫描 | 1 MiB / 累计 16 MiB | `exporter.ts:128`、`:131` | 已存在 |
| 整包上限 | 2 GiB / 解压累计 2 GiB + 64 MiB | `utils/zip.ts:53`、`:63`；写侧硬失败 `exporter.ts:676-681` | 已存在 |
| 条目数 / 压缩比 | 10 000 / 200 | `utils/zip.ts:45`、`:49` | 已存在；**`backup-verify` 误用**（V3-E-02） |
| 扫描深度 | 64 | `recursive-walk.ts:75` | 已存在 |
| 超时 | **无** | 11 文件 0 处 | 缺失（F4-11） |
| 内存闸门 | 空闲 × 0.6；单条目峰值系数 3.5 | `bundle-memory.ts:27`、`:37` | 已存在，结算偏晚（F4-04） |
| 快照保留 | 10 份 | `backup.ts:636` | 已存在 |
| 反悔副本保留 | 5 份 / 30 天 | `backup.ts:675-676` | 已存在（F4-07） |
| journal 保留 | completed 50 / history 200 | `journal.ts:669` | 已存在 |
| 孤儿 tmp 回收 | 60 分钟 | `journal.ts:347` | 已存在（F4-15） |
| 预留根区域上限 | 1000 条 | `registry.ts:930` | 已存在 |
| 声明台账上限 | 200 包 / 50 区域 | `plugin-data-drift.ts:47-48` | 已存在；**读取期截断有缺陷**（F2-12） |

**F4-04 · 内存闸门结算时机偏晚**

- **当前实现**：`for (const adapter of this.adapters)` 内 `adapter.export()` 返回完整 `section`（`exporter.ts:512`），随后才 `residentBytes += sectionBytesOf(sanitized)` 并 `assertBundlePeakBytes(...)`（`:586-588`）；收集期无增量上限。
- **预期**：应在读下一个文件**之前**就拦住。
- **复现**：含 200k 小文件的 `pluginData` 区域，`adapter.export()` 期间 RSS 冲高。
- **影响**：不是「报错拒绝」，而是**进程被 OOM killer 干掉**，叠加 F4-15（无超时）与 F4-12（无断点）：用户看到导出窗口自己关掉、无诊断。
- **根因**：闸门是分区级结算，收集器也是分区级返回，没有流式回压接口。
- **推荐**：给 `ConfigAdapter.export` 增可选分块回调（`onBytes`），让 `BundleMemoryBudget` 能在收集途中抛错。
- **兼容**：接口加可选字段，不破坏现有实现。
- **位置**：`exporter.ts:502-589`；`bundle-memory.ts:27,67-101,148-155`。

**F3-09 · Unicode 文件名零归一化**

- **当前实现**：`normalizePath` 只做 `\`→`/` 与去尾斜杠（`paths.ts:9-13`）；`normalizePathCollapsed` 只折叠 `.`/`..`（`:168-182`）；无 `normalize('NFC')`；`unitIdOf` / `contentHash` / `comparableContent` 全以原字节路径为键。
- **预期**：同一逻辑文件名在 NFC/NFD 下映射到同一单元与同一幂等判定。
- **复现**：macOS（APFS 保留 NFD）导出 `sessions/…/café.json`，Linux（NFC）恢复。
- **影响**：① 恢复后并列两份或一方覆盖（静默覆盖）；② `hashSection` 恒判「有改动」，每轮同步真推一次；③ Skip/Conflict 判定不可复现。
- **根因**：把路径字符串直接当身份字节。
- **推荐**：`normalizePath` 增可选 `nfc`，**只用于单元 id 归并与幂等判定，不进 `relativePath` 载荷**。
- **兼容**：不写进载荷即 additive。
- **位置**：`paths.ts:9-13`、`:168-194`；`file-collection.ts:193-195`、`:509-516`、`:542-544`；测试 `paths.test.ts` 全 ASCII。

### 3.10 全量统计

| 域 | P0 | P1 | P2 | P3 | UNVERIFIED/PROPOSED | 合计 |
|---|---|---|---|---|---|---|
| A 数据身份与区域模型 | 0 | 2 | 4 | 0 | 0 | 6 |
| B 路径解析与安全边界 | 0 | 5 | 2 | 2 | 0 | 9 |
| C 文件收集与过滤 | 3 | 2 | 6 | 0 | 0 | 11 |
| D 父子/重叠/所有权 | 1 | 4 | 2 | 1 | 0 | 8 |
| E 备份恢复与事务 | 2 | 5 | 5 | 0 | 0 | 12 |
| F 同步与远程 | 0 | 0 | 0 | 0 | 1 | 1 |
| G Schema 与版本 | 0 | 2 | 0 | 1 | 0 | 3 |
| H 开发者体验与诊断 | 0 | 1 | 2 | 3 | 0 | 6 |
| I 资源限制与跨平台 | 0 | 1 | 4 | 4 | 1 | 10 |
| **合计** | **6** | **22** | **25** | **11** | **2** | **66** |

> 计数单位是「条目」；同一根因跨域出现时（如 `F2-05` 同属 D 与 G）只在主域计一次。五份报告合计 75 条，去重合并后 66 条（`F3-03` 已由 P0 修复不计；`F3-04` 收窄为残留面；跨域交叉项不重复计）。

## 4. Proposed Architecture

**设计总纲**：优先扩展现有架构。结论是「现有抽象够用，缺的是三处语义（身份 / 扣除 / 授权）与两步事务（Stage / Verify-after-write）」，因此 §4 全部落在已有模块上补语义——**不新增第二套身份系统、不新增第二套事务系统、不重写声明格式**。

### 4.1 十条必答

**Q1 区域身份是否应独立于物理路径？——应该。** 现状身份＝路径投影（`V3-A-01`），代价实测：路径变 → 勾选丢、台账与包内清单对不上、跨机恢复要求声明一字不变。

**Q2 `id` / `parent` / 区域路径 / 逻辑身份各承担什么？**

| 概念 | 定义 | 谁写 | 可变性 | 承载 |
|---|---|---|---|---|
| `AreaId` | 作者命名空间内的稳定键 | 插件作者 | 不该变 | 勾选、台账、包内 `areas[]` |
| `ParentId` | 只表达路径与结构（子必须是父的严格子路径） | 插件作者 | 可改 | 结构校验 + 路径基准 |
| `PhysicalPath` | `(root, relPath)`，每轮由 `env` > `resolve` > `path` 求出 | DSH 解析器 | 每轮可变 | 读哪个目录 |
| `DataIdentity` | `(pkg, AreaId)` 的规范化串 | 派生 | 唯一稳定量 | 三处唯一认它 |

`parent` 不再参与身份派生（废止 `registry.ts:1283-1287` 的 `父areaId + '/' + seg`），也不再表达数据归属（`F1-08` 三职责拆分）。

**Q3 父子扣除应在哪个阶段实现？——声明解析后、收集前，一次算完，收集期只查表。** `ownerOfRef` 是纯函数；放收集期逐文件判会把 O(区域数) 摊到每个文件，放恢复期则要求恢复器跨分区可见（现无此能力，`F4-09`）。

**Q4 非父子重叠怎么处理？——全来源一次 owner 收敛，内置 > 声明，声明之间确定性 tiebreak。** `builtinCoverage` 改为 `Record<PluginDataRoot, string[]>` 三分组，消解改为对「内置 ∪ 全部声明」求 owner；同 ref 多 owner 时 `shadowedBy` 记被谁挡、在哪个 root 下（`F2-02`/`F2-09`/`F2-13`/`F2-14`）。

**Q5 文件重复归属如何检测？——三条不变量 + 一个校验器。** ① 每个 ref 在**每个分区**内恰好一个 owner；② 同一 ref 允许进两个分区（不同 zip 前缀），但每个副本必须标注 owner；③ 恢复前按「目标 abs → owner 集合」校验，>1 即拒绝该路径（不是拒绝整包）并点名两个 owner。校验器复用 `areaOfPath`（`:762-795`）+ 新 `ownerOfRef`。

**Q6 外部路径授权如何与实际 fs 访问保持一致？——先收窄，再演进。** 现状 `absolute` 根无门面（`plugin-data.ts:257-260`）、无授权台账（`F1-04`）。建议 **(a) 收窄到两个根**：`allowOutsideHome` 只保留「解析期拒绝 + 报码」，删 §2.12 的确认与 §5.7 的 `//` 比对；把「外置盘迁移」列 v4（需宿主补绝对目录门面 + 授权台账，键 = `pkg + areaId + 归一绝对路径`）。**不可用时明确不可用，好过假装可用。**

**Q7 四层如何共享统一区域模型？——一个 `AreaResolver` 出口。** 目标：`AreaResolver.resolve(ctx) → ResolvedArea[]`（含 `identity` / `root` / `relPath` / `role` / `backup` 与 `ownerOfRef` 闭包），解析/扫描/备份/恢复四层消费同一份；adapter 不再自己 `applyPosition`（该函数迁进 resolver）。

**Q8 现有 `MutationTransactionCoordinator` 与 WAL 如何复用？——把「区域」变成 step 粒度，不新建事务系统。**

| 缺的步 | 用什么补 | 落点 |
|---|---|---|
| **Stage** | `pre-restore/<stamp>/` 升级为 per-area staging：一个区域的全部文件先写进 `staging/<areaId>/`，全成功再逐文件 `rename` 到目标 | `restore.ts` 执行循环 |
| **Verify-after-write** | 提交后对每个落点算 `contentHash` 与包内 `checksums` 比对；不一致 → 该区域 `attention` | 复用 `exporter.ts:738 buildChecksums` 与 `backup-verify.ts:250 verifyChecksums` 的算法 |
| **区域级 Rollback** | `pre-restore/plan.json` 记 `{target, priorExisted, priorBlob, priorMode}`，新增 `revertRestore(attemptDir)` 走同一套 WAL/lock | `F4-07` 推荐方案 |

**Q9 如何避免引入第二套事务系统？——三条硬约束。** ① 恢复侧只允许调 `MutationTransactionCoordinator` 与 `restore-wal.ts`；② 导入侧继续用 `rollback.ts`，两侧共享「WAL 写入 fail-closed」口径（`rollback.ts:236-238` 的 `catch {}` 需改，`F4-14`）；③ 锁只扩 `ExportImportKind` 加 `'restore'`（`F4-03`），不造第三种锁。

**Q10 如何不破坏已有声明？——四道保险。** ① 新增字段全部可选（`id` 必填是唯一例外，两阶段：先告警、后拒绝）；② 老包无 `areas` → 走今天行为并标 `UNVERIFIED`；③ 单元 id 变更有别名映射表，保留一个版本周期；④ `CURRENT_SCHEMA_VERSION` 1→2 时 `isSupported`（`versions.ts:39-56`）区间语义不变，旧包仍可读。

### 4.2 目标模块职责

| 模块 | 现在 | 目标 | 增量 |
|---|---|---|---|
| `core/plugin-data-registry.ts` | 声明解析 + 来源表 + 单向重叠消解 + `areaOfPath` | 增加 `AreaResolver.resolve()`、`ownerOfRef()`、三分组 `builtinCoverage`、`identityKey()` | 扩展现有文件 |
| `core/plugin-data-declared.ts` | 形状检查 | 增加已知键差集检测（`F1-09`）、`v` 读取（若采纳） | 扩展 |
| `adapters/plugin-data.ts` | 收集 + 位置求解 + 单元 id | 位置求解迁入 resolver；`disposition` 参与收集决策；`unitIdOf` 改用 `DataIdentity` | 收窄职责 |
| `schema/types.ts` | `FilesSection { version, files[] }` | 增 `Manifest.areas?` / `Manifest.collectionFailures?` / `SnapshotEntry.mode?`（**均不参与 `metadataHash`**） | additive |
| `core/plugin-data-drift.ts` | added/removed/moved | 增 `reidentified` / `rekeyed` / `reclassified` / `unclaimed`；上限移到写入期并按 `at` 淘汰 | 扩展 |
| `core/restore.ts` | 直写目标 | per-area staging + 提交后 Verify + revert plan | 扩展（不重写） |
| `ui/i18n.ts` + `client/**` | 仅「可勾选 + 缓存不收录」 | 接「哪条被丢弃 / 缺什么 / 外部路径未授权」三条用户可动作提示 | 增键 |

### 4.3 关键数据模型（PROPOSED，除标注外均未实现）

```ts
// PROPOSED：解析结果（四层共享）
type ResolvedArea = {
  identity: string;       // `${pkg}\u0000${areaId}` 规范化
  areaId: string;
  pkg: string;
  root: 'osHome' | 'dshHome' | 'absolute';
  relPath: string;        // 每轮解析结果，不是身份
  role: 'config' | 'assets' | 'cache';
  backup: 'take' | 'skip';
  disposition: 'resolved' | 'fallback' | 'not-allowed' | 'forbidden';
};

// PROPOSED：包内区域清单（pkg 可选，内置来源无 pkg）
type BundleAreasEntry = {
  section: 'pluginData' | 'pluginAssets';
  pkg?: string;
  areaId?: string;
  root: 'osHome' | 'dshHome';
  relPath: string;
  empty?: true;
};
```

### 4.4 核心数据流（目标态）

```text
package.json (dsh.dataDirs)
  → parseDeclaredAreas        （形状 + 字段读法统一 + 未知键差集）
  → AreaResolver.resolve      （env > resolve > path；disposition 参与决策）
  → ownerOfRef                （最长前缀 + 排除 + 同长按声明顺序）
  → areasForSection(剪枝后)   （同一 ref 只归一个 owner）
  → 收集（读侧 fd 绑定 / 敏感判据）
  → 包（manifest.areas[] + checksums + collectionFailures[]）
  → 恢复（planRestore 按 abs 聚合 → conflict 检测 → per-area staging → 提交 → Verify → revert plan）
```

### 4.5 关键不变量（每条有可执行判据）

| 编号 | 不变量 | 判据 |
|---|---|---|
| INV-V3-1 | 同一 ref 在同一分区内恰好一个 owner | `ownerOfRef` 对任意 `(root, rel)` 只返回一个 owner；双 owner 时测试失败 |
| INV-V3-2 | 同一 ref 的每个副本在包内都带 owner | `manifest.areas[]` 覆盖全部 `plugin-data/*`、`plugin-assets/*` 条目 |
| INV-V3-3 | `disposition ∉ {resolved, fallback}` ⇒ 该区域零 ref | 单测断言返回 0 条且有一条告警 |
| INV-V3-4 | 身份与路径无关 | 改 `path`/`env`/`resolve` 后 `DataIdentity` 不变 |
| INV-V3-5 | 敏感判据与分区无关 | 任意 `FilesSection.files[]` 条目都过 `isSensitiveHomeRel \|\| isSensitiveFileName` |
| INV-V3-6 | 恢复写前必校验、写后必复核 | 每个写动作前有 `lstat`，提交后有 `contentHash` 比对 |
| INV-V3-7 | 单区域失败可整体回退 | `pre-restore/<stamp>/plan.json` 存在且 `revertRestore` 可执行 |
| INV-V3-8 | 版本未知 ⇒ 拒绝而非降级收集 | `v > CURRENT` 时整条声明集丢弃并出机器码 |

### 4.6 错误处理五原则

1. **不可用要明说**：做不到的能力在契约里写「不支持」，不用「尽量」。
2. **机器码与人话同现**：报告条目带稳定 `code` + `detail`，文案走字典（`F1-15`）。
3. **静默回落禁止**：解析失败二选一——「按 fallback 继续 + 显式告警」或「跳过 + 显式告警」，不得两者都无（`F1-01`/`F1-07` 恰好都是「两者都无」）。
4. **失败要进产物**：收集期失败写进 `manifest.collectionFailures`，不只留在当次 `warnings`（`F4-10`）。
5. **fail-closed 优先**：WAL 写失败 fail-closed（对齐 `restore-wal.ts:104-105`），不学 `rollback.ts:236-238` 的静默吞。

### 4.7 与现有模块的映射

| 目标能力 | 现有实现 | 复用/改造 | 新建 |
|---|---|---|---|
| 身份 | `unitIdOf`（`plugin-data.ts:827-841`）+ `areaKey`（`registry.ts:514-521`） | 改造为 `DataIdentity` | 无 |
| 归属 | `areaOfPath`（`registry.ts:762-795`） | 复用，前移到收集期 | `ownerOfRef`（纯函数） |
| 重叠消解 | `resolveDeclaredOverlaps`（`:846-885`） | 扩展为全来源 + 三分组 | 无 |
| 事务 | `transaction-coordinator.ts` + `restore-wal.ts` | 复用，区域作 step 粒度 | 无 |
| 反向恢复 | `rollback.ts`（导入补偿） | 复用其「full/partial 诚实报告」形态 | `revertRestore` |
| 敏感判据 | `isSensitiveHomeRel` + `isSensitiveFileName` | 收敛为单一出口 | 无 |
| 版本闸门 | `schema/versions.ts` | 复用 `isSupported` 区间 | 声明层 `v`（PROPOSED） |

### 4.8 明确不做的四件事

1. **不重写声明格式**：12 个字段都有对应实现，§5 只加 `id` 必填（分阶段）与可选字段。
2. **不新建第二套事务**：见 Q9 三条硬约束。
3. **不为未验证的同步能力设计架构**：`F-SYNC-1` 未解前，`pluginData` 的同步语义留空。
4. **不做全局原子**：任务书明确要求区域级；本设计只承诺「动作级可证明 + 区域级可回退」。

## 5. Contract Changes

> **权限边界**：`docs/contracts/plugin-data-declaration.md` 与 `plugin-data-reserved-root.md` 由 `配置组长` 团队维护。本章只出建议，**不改文件**；每条都是「建议」。

### 5.1 六类改动分类

| 类别 | 条目 | 需插件作者介入 |
|---|---|---|
| **必须修改的契约内容**（与实现矛盾） | C-01 父子扣除、C-02 `@$/` 根、C-03 目录不存在报不报、C-04 `resolve`「三态」 | 否（改文档） |
| **可保持兼容的内容** | 12 个字段名与语义、`role`/`backup`/`required` 缺省值、`exclude`/`include` 语法 | 否 |
| **需要新增的可选字段** | C-05 `manifest.areas[]`、C-06 `collectionFailures[]`、C-07 `SnapshotEntry.mode`/`mtimeMs`、C-08 声明元素级 `v` | 否 |
| **需要新增的强制约束** | C-09 `id` 必填（两阶段）、C-10 `parent` 必须指向有稳定身份的区域、C-11 未知 `v` 整条丢弃 | **是**（第二阶段） |
| **需明确但不一定加字段的行为** | C-12 `disposition` 参与收集决策、C-13 外部路径「不可用」措辞、C-14 默认选择口径 | 否 |
| **纯内部实现，不进公开契约** | staging 布局、`ownerOfRef` 算法、WAL 字段、`atomicCopyFile` 的 `mode` 传递、`identityKey` 归一规则 | 否 |

### 5.2 逐条建议（六字段）

**C-01 · 父子扣除**

| 项 | 内容 |
|---|---|
| 当前契约 | `:361`（§5.1 第 7 步）、`:373-377`（§5.3）、`:381`（§5.4）、`:411`（§5.8）、`:439`（术语表）五处承诺「子区域从父区域里划走」 |
| 建议修改 | 二选一：(a) 实现扣除（推荐，见 §7 P0-2）；(b) 五处全改成「父子区域互不扣除，作者需自行写 `exclude`」，删掉 §5.4「扣除是自动的」 |
| 理由 | 契约与实现不一致五处；实现侧 `grep 扣除\|subtract\|parentArea` 0 命中。留着做不到的承诺，用户按文档写就必然重复进包 |
| 兼容性影响 | (a) 修复后收的文件变少（原来重复），需 CHANGELOG，声明格式不变；(b) 纯文档，把麻烦推给作者 |
| 是否需要迁移 | (a) 不需要；(b) 需要作者补 `exclude` |
| 是否需作者介入 | (a) 否；(b) 是 |

**C-02 · `@$/` 根**

| 项 | 内容 |
|---|---|
| 当前契约 | §5.2「DSH 家目录：写 `@$/xxx`」；§4 表格行（`:329`）「只有 `@$/` 表示 DSH 自己的家目录」 |
| 建议修改 | 以代码为准：明确写「`@$` 仅供 DSH 内部编码，插件声明不可使用；声明统一相对系统主目录」；若确实需要，另立新语法（`root: "dshHome"`）标 `PROPOSED` |
| 理由 | 代码对任何 `@$` 前缀一律丢弃（`registry.ts:1172-1175`），该能力从未可用 |
| 兼容性影响 | 零代码风险，只改文档 |
| 是否需要迁移 | 不需要 |
| 是否需作者介入 | 只有已按文档写过 `@$/` 的作者需要删（本来没生效） |

**C-03 · 目录不存在报不报**

| 项 | 内容 |
|---|---|
| 当前契约 | §2.6「在报告里提示目录不存在」（`:193`）vs §5.9「目录不存在本身不是错误：静默跳过，只有 `required: true` 才报」（`:420`） |
| 建议修改 | 以 §5.9 为准，删 §2.6 那半句，把「想被告知就写 `required: true`」提到 §2.6 显眼处 |
| 理由 | 代码站在 §5.9 一边（`plugin-data.ts:788-790`），且「缺目录不是错误」是更好的默认 |
| 兼容性影响 | 纯文档 |
| 是否需要迁移 | 不需要 |
| 是否需作者介入 | 否 |

**C-04 · `resolve` 的「三态」**

| 项 | 内容 |
|---|---|
| 当前契约 | §5.6「三态：成功 / 值不成立（退回 `path` 并提示）/ 读不到（退回 `path` 并提示）」 |
| 建议修改 | 改为七种失败原因：`missing` / `unreadable` / `too-large` / `not-regular` / `bad-json` / `key-absent` / `empty`，每种一条提示 |
| 理由 | 实现里失败面有 7 类（`plugin-data.ts:394-437`），现在全部折叠成 `null` 且**零告警**（`F1-07`） |
| 兼容性影响 | 纯新增告警；需按 `MAX_LISTED_PATHS`（`:96`）截断 |
| 是否需要迁移 | 不需要 |
| 是否需作者介入 | 否（首次会看到告警变多） |

**C-05 · 包内 `manifest.areas[]`**

| 项 | 内容 |
|---|---|
| 当前契约 | manifest 只有 `sections: Record<SectionId, boolean>`（`schema/types.ts:152`）；`bundle-format-v1.md:600` 只规定分区前缀 |
| 建议修改 | 增可选 `areas[]`：`{ section, pkg?, areaId?, root, relPath, empty? }`；导出写入、导入读取并校验三条（§3.4 F2-05） |
| 理由 | 没有它，「文件原属哪个区域」在包内无法回答；目标机未装插件时落盘无归属；不可信包无校验点 |
| 兼容性影响 | additive；老包缺该段走今天行为并标 `UNVERIFIED`。校验必须两阶段（先报告、后拒绝） |
| 是否需要迁移 | 旧包不需要改 |
| 是否需作者介入 | 否 |

**C-06 · `manifest.collectionFailures[]`**

| 项 | 内容 |
|---|---|
| 当前契约 | 未提；`manifest.sections` 只有布尔 |
| 建议修改 | 增 `collectionFailures: [{ section, path, reason }]`，任一收集失败即写入；`backup-verify` 见非空即报 warning |
| 理由 | 现状失败只进当次 `ExportReport.warnings`，产物里看不出缺件（`F4-10`） |
| 兼容性影响 | additive |
| 是否需要迁移 | 不需要 |
| 是否需作者介入 | 否 |

**C-07 · `SnapshotEntry.mode` / `mtimeMs`**

| 项 | 内容 |
|---|---|
| 当前契约 | 快照段只记 `before.contentHash` 与 `blobs/*` 字节 |
| 建议修改 | 增可选 `mode` / `mtimeMs`，恢复时写入；**这两个字段不得参与 `metadataHash`**（`backup.ts:1036-1043`） |
| 理由 | 现在恢复后权限被 umask 改写（`0600`→`0644`），Windows 只读/隐藏位丢失，`mtime` 变恢复时刻（`F4-08`） |
| 兼容性影响 | 若参与 hash，旧快照一律 `CORRUPT`——**硬红线** |
| 是否需要迁移 | 不属于版本升级；旧快照缺字段时报告显式列「元数据未还原」 |
| 是否需作者介入 | 否 |

**C-08 · 声明元素级 `v`（PROPOSED）**

| 项 | 内容 |
|---|---|
| 当前契约 | 无版本概念（§5.10「`dataDirs` 是一个数组，数组本身不嵌套」） |
| 建议修改 | 每个元素允许可选 `v`（缺省 1）；**不采用**外层 `{ version, areas }` |
| 理由 | 外层包裹让老 DSH 读到非数组 ⇒ 零区域零告警（`plugin-data-declared.ts:100-102`），最坏方向；元素级 `v` 只 3 处触点，老 DSH 当未知键忽略 |
| 兼容性影响 | additive |
| 是否需要迁移 | 不需要 |
| 是否需作者介入 | 否 |

**C-09 · `id` 必填（两阶段）**

| 项 | 内容 |
|---|---|
| 当前契约 | `id` 可选；只有 `allowOutsideHome: true` 强制（§2.12、`:148`） |
| 建议修改 | 阶段一（MINOR）：无 `id` 出「将变为必填」告警；阶段二（MAJOR）：缺 `id` ⇒ `id-required` 丢弃 |
| 理由 | 身份必须与路径解耦（`V3-A-01`）；不强制就永远有路径派生身份 |
| 兼容性影响 | 阶段二对作者破坏性，需一年期与迁移器 |
| 是否需要迁移 | 是：自动补 id + 双身份并存期 |
| 是否需作者介入 | 是（阶段二） |

**C-10 · `parent` 必须指向有稳定身份的区域**

| 项 | 内容 |
|---|---|
| 当前契约 | `parent` 的值是父区域的 `id`；父无 `id` 时子写 `parent` 会 `unknown-parent` |
| 建议修改 | 明确「`parent` 只表达路径与结构，不派生身份」；父无 `id` 而子写 `parent` ⇒ 新 reason `parent-unstable` |
| 理由 | `parent` 现在同担三职责（`F1-08`），父 `id` 改一个字母整棵子树身份作废 |
| 兼容性影响 | 加严后「写了 parent 但父无 id」的子区域被丢（今天已是 `unknown-parent` 被丢），实际影响小；新错误码属对外契约 |
| 是否需要迁移 | 不需要 |
| 是否需作者介入 | 是（补父 `id`） |

**C-11 · 未知 `v` 整条丢弃**

| 项 | 内容 |
|---|---|
| 当前契约 | 无 |
| 建议修改 | `v > CURRENT` ⇒ 整条声明集丢弃 + 机器码 `declaration-version-unsupported`；不得按缺省继续收集 |
| 理由 | 旧读端按缺省收集新声明最危险（可能把 `cache` 当 `config` 收） |
| 兼容性影响 | 新语义，只在采纳 C-08 时生效 |
| 是否需要迁移 | 不需要 |
| 是否需作者介入 | 否 |

**C-12 · `disposition` 参与收集决策**

| 项 | 内容 |
|---|---|
| 当前契约 | §2.6「设了就以它为准，不会回落」；§5.1 第 6 步「主目录外 ⇒ 必须 `allowOutsideHome` + `id`，否则跳过并提示」 |
| 建议修改 | 补「`not-allowed`/`forbidden` 时该区域本轮不产生任何文件；`fallback` 仅表示『值空/非法』的正常回落」 |
| 理由 | 实现把两种状态混进 `fallback` 后照常收集（`F1-01`），与「不会回落」直接冲突 |
| 兼容性影响 | 描述已成文语义，不改声明格式 |
| 是否需要迁移 | 不需要 |
| 是否需作者介入 | 否 |

**C-13 · 外部路径「不可用」措辞**

| 项 | 内容 |
|---|---|
| 当前契约 | §2.12 首次确认；§5.7 `//` 前缀与「本机无授权 ⇒ 跳过」；§5.10 包内记 `//` |
| 建议修改 | **(a) 收窄（建议）**：删 §2.12 确认与 §5.7/§5.10 的 `//` 比对，明确「当前宿主只提供系统主目录与 DSH 家目录两个根；主目录外区域不可收集，报码跳过」。**(b) 保留并标注「依赖宿主能力，尚未提供」** |
| 理由 | `facadeOf` 对 `absolute` 恒 `undefined`（`plugin-data.ts:257-260`），整条链路无对象可实现 |
| 兼容性影响 | (a) 文档删减零风险；(b) 把落差写在明面上 |
| 是否需要迁移 | 不需要 |
| 是否需作者介入 | 否 |

**C-14 · 默认选择口径**

| 项 | 内容 |
|---|---|
| 当前契约 | §1 例 A「用户备份时这些文件会被打包」 |
| 建议修改 | 补「默认选择」一节：自述声明区域**默认不进定时备份与不点名分区的导出**；想进默认集需显式申请（新增可选 `defaultIncluded`，PROPOSED） |
| 理由 | `narrowByDefaultSelection` 只放行 `role === 'memory'`（`plugin-data.ts:150-157`），声明来源 `role` 只可能是 config/assets/cache，全部落在默认集外（`F1-10`） |
| 兼容性影响 | 补文档零风险；`defaultIncluded` 需选择模型支持单元级默认排除 |
| 是否需要迁移 | 不需要 |
| 是否需作者介入 | 否 |

**C-15 · `env` / `resolve` / `path` 的优先级与「同值」语义**

| 项 | 内容 |
|---|---|
| 当前承诺 | §2.6「`env` 的优先级最高——设了且非空就按它走，`resolve` 与 `path` 都不再参与」；§2.7 顺序「`env` > `resolve` > `path`」 |
| 建议变化 | 补两句：①「变量值解析结果与 `path` 解析结果相同时，视为未设置」（现 `envPositionOf` 的 `expanded !== defaultAbs` 才算出覆盖，`plugin-data.ts:627-643`）；②「内置来源被环境变量覆盖 ⇒ 跳过并报码（已取证来源，不跟随）；自述声明 ⇒ 跟随新位置」——这条分叉现在只存在于代码，契约只字未提 |
| 设计理由 | 同一字段在两类来源上行为不同，而契约只描述了声明侧；作者与审读者都无法从文档预测内置来源的行为 |
| 兼容性 | 纯文档修正；代码不动 |
| 迁移需求 | 无 |
| 是否需作者介入 | 否 |

**C-16 · `include` / `exclude` 的语义边界**

| 项 | 内容 |
|---|---|
| 当前承诺 | §5.5 `exclude` 语法（`*` 单层、`**` 跨层、无 `?`/`[...]`/`{a,b}`/`!`）、「排除是硬的：`include` 不能把它加回来」 |
| 建议变化 | ① 补「匹配是**区域相对路径 + 文件名两种语义**」（不含 `/` 的模式按文件名在任意层级命中）；② 补「父区域 `exclude` 与子区域声明冲突时以谁为准」（现在父 `exclude` 压过子区域声明，见 `F1-08`）；③ 明确「本插件不实现 glob 库，匹配器是自有实现」——避免作者按 POSIX glob 预期写 |
| 设计理由 | 契约 §5.5 的语法描述与实现一致，但「两种语义」与「父子冲突优先级」没写；后者是 C-01 扣除的孪生问题 |
| 兼容性 | 纯文档补充；若 C-01 选实现扣除，则第 ② 条需同步改成「已声明子区域不受父 `exclude` 影响」 |
| 迁移需求 | 无 |
| 是否需作者介入 | 否 |

**C-17 · 错误码与诊断格式**

| 项 | 内容 |
|---|---|
| 当前承诺 | 只有 §4「失败会怎样」的散文表格；10 个 `drop reason` 是内部枚举，**不出现在报告里**（`plugin-data.ts:128-139` 只把它映射成 i18n 键） |
| 建议变化 | ① 公开一份稳定错误码表（`declaration-dropped` / `declaration-field-ignored` / `declaration-version-unsupported` / `resolve-failed:<reason>` 等），码值进报告条目 `code` 字段；② 明确「人话必须同时给」——码不替代文案 |
| 设计理由 | 作者需要按码检索、写自动化断言；当前只有本地化散文，跨语言直接失去定位能力（`F1-15`） |
| 兼容性 | 报告结构 additive（新增 `code`）；若 `warnings` 仍是 `string[]`，需要提升为结构化条目——**这是本清单里唯一会动报告形状的一条** |
| 迁移需求 | 报告消费方（UI / CLI）需同步读新结构；旧读者可忽略新字段 |
| 是否需作者介入 | 否（但对作者是净收益） |

## 6. Migration Strategy

### 6.1 十二条必须考虑的情形

| # | 情形 | 现状 | v3 处理 | 依据 |
|---|---|---|---|---|
| 1 | 已有无 `id` 的声明 | 身份 = `areaKey(root, relPath)` | 自动补派生 id + 双身份别名表保留一版；阶段一只告警 | `V3-A-01`、`F2-06` |
| 2 | 已有带 `id` 的声明 | 身份 = `id:<pkg>/<areaId>` | 升为 `DataIdentity`，别名表登记自身，无需用户动作 | 同上 |
| 3 | 已有父子区域 | 有结构校验，无扣除 | 扣除上线后收的文件变少；只影响包内条目数 | `V3-D-01` |
| 4 | 已有重叠区域 | 同分区被 ref 去重、跨分区双份 | owner 收敛后其中一个从界面消失，**不丢数据**，需一条报告 | `F2-02`、`F2-09` |
| 5 | `resolve` 动态路径 | 每轮重解析，路径变即身份变 | 身份与解析解耦后只改 `PhysicalPath` | `F2-06` |
| 6 | `env` 路径 | 声明跟随、内置跳过 | 保持分叉但写进契约；`not-allowed` 改为不收集 | `F1-12`、`F1-01` |
| 7 | 外部路径授权记录 | **不存在** | 收窄后无记录可迁；若选 (b) 键 = `pkg + areaId + 归一绝对路径` | `F1-04` |
| 8 | 历史备份包 | 无 `areas` / `collectionFailures` | 走今天行为 + 标 `UNVERIFIED`；**不拒绝旧包** | `versions.ts:39-56` |
| 9 | 旧版本导入新版本包 | 撞上未知字段 | 新增字段全可选 + 未知键忽略，与今天一致 | C-08 |
| 10 | 新版本导入旧版本包 | 无区域清单 | 回退到本机白名单重算，报告标「该包无区域清单」 | `F2-05` |
| 11 | 插件升级/卸载/重装 | 卸载后区域消失且静默 | 台账对端改为「本次声明 ∪ 台账全部 key」，产出 `unclaimed` | `F2-04` |
| 12 | 多设备迁移 | 依赖目标机同版本 + 声明不变 | `areas[]` 随包走；声明不一致时「包内为准 + 告警」 | `F2-05`、`V3-A-01` |

### 6.2 四个必经决策点

| 决策 | 选项 | 建议 | 理由 |
|---|---|---|---|
| 是否自动迁移 | 自动 / 预览后确认 / 不迁移 | **预览后确认** | 身份变更影响勾选，自动迁移等于替用户做了他看不见的决定 |
| 是否需要迁移预览 | 需要 / 不需要 | **需要**：列出「N 个区域将获新身份、M 个勾选将映射、K 个无法映射」 | 与 C-09 两阶段配套 |
| 迁移失败如何回滚 | 部分回滚 / 整体放弃 | **整体放弃 + 保持旧身份**：别名表是单文件原子写，失败即不生效 | 半个身份表比没有更糟 |
| 如何避免旧数据静默丢失 | 三条禁止 | ① 不允许「迁移失败但继续收集」；② 不允许「包内无 `areas` 就按本机全收」；③ 不允许「身份映射不上就丢条目」——一律进 `review` | 任务书 §5 原则 6/7 |

### 6.3 三个真实迁移场景

**场景一：无 `id` → 派生 `id`（最常见）**

| | 迁移前 | 迁移后 |
|---|---|---|
| 声明 | `{ "path": ".mnemon/data" }` | 字面不变（阶段一）；阶段二要求 `"id": "data"` |
| 单元 id | `pluginData:.mnemon/data`（`areaKey`） | `pluginData:id:mnemon/data`（`DataIdentity`） |
| 别名表 | — | `.mnemon/data` → `id:mnemon/data` |
| 用户勾选 | `excluded: ["pluginData:.mnemon/data"]` | 旧串保留 + 新增 `excludedStale` 标注，渲染时映射到新 id |
| 包 | 无 `areas` | `areas: [{ section:'pluginData', pkg:'mnemon', areaId:'data', root:'osHome', relPath:'.mnemon/data' }]` |

**场景二：`resolve` 让路径搬家**

| | 迁移前 | 迁移后 |
|---|---|---|
| 声明 | `{ "path": ".p/data", "id": "main", "resolve": { "from": ".p/config.json", "key": "dataDir" } }` | 不变 |
| `PhysicalPath` | `~/.p/data`（T1）→ `~/data-p`（T2） | 同左 |
| `DataIdentity` | `id:p/main` | `id:p/main`（**不变**） |
| 勾选 | 路径变则丢（现状） | 不丢（认 `DataIdentity`） |
| 漂移报告 | `removed` + `added`（误报） | `moved`（同一 identity，路径变化） |

**场景三：父子 + 跨分区（父 config、子 assets）**

| | 迁移前 | 迁移后 |
|---|---|---|
| 声明 | 父 `{ "path": ".pkg-a", "id": "main" }`；子 `{ "path": "media/assets", "parent": "main", "role": "assets" }` | 不变 |
| 收集面 | `.pkg-a/media/assets/*` 同时进 `pluginData` 与 `pluginAssets` | 只进 `pluginAssets`；父收集面自动扣除该子树 |
| 包内 | 两个前缀各一份 | 仅 `plugin-assets/...` |
| 恢复 | 两计划项写同一目标，后写覆盖且都报成功（`F4-09`） | 单项；历史包仍带两份时，计划期聚合为一条 `conflict` 并点名两个 owner |

## 7. Implementation Roadmap

> 每个任务可独立交给一个实施 Agent（明确的涉及文件、验收命令、回滚方式）。**不承诺工作量与日期。**

### 7.1 P0 · 发布阻断集（只含 `0.14.0` 前必须修的）

**P0-1 · 修 `verifyBackupZip` 的限额（`V3-E-02`）**

| 项 | 内容 |
|---|---|
| 目标 | 自家产物用 `BUNDLE_ZIP_LIMITS` 校验，合法大包不再被判 `CORRUPT` |
| 前置条件 | 无 |
| 具体任务 | `backup-verify.ts:180` 改传 `createHardenedZipParser(BUNDLE_ZIP_LIMITS)`；确认 `maxRatio` 是否随包族放宽并在 `utils/zip.ts` 统一 |
| 涉及文件 | `src/core/backup-verify.ts`、`src/utils/zip.ts`（只读确认） |
| 依赖关系 | 无 |
| 预期产出 | 一行参数 + 一条回归测试文件 |
| 测试要求 | 新建 `backup-verify.test.ts`：① >500 MiB 合法包 `OK`；② 高压缩比合法包 `OK`；③ 真损坏包 `CORRUPT`；④ 截断包 `MISSING` |
| 验收标准 | 4 例全绿；`node --test src/core/backup-verify.test.ts` 退出码 0 |
| 回滚方案 | 回退该行；无数据面影响 |
| 风险 | `maxRatio` 放宽后对真炸弹拦截变弱——保留 `maxEntries` 与总量闸 |

**P0-2 · 父子扣除落地（`V3-D-01`）**

| 项 | 内容 |
|---|---|
| 目标 | 同一 ref 在同一分区内只归一个区域；跨分区不重复进包 |
| 前置条件 | 无（先在 `registry` 加 `ownerOfRef` 纯函数） |
| 具体任务 | ① 新增 `ownerOfRef(root, rel, areas)`（最长前缀 + 自身 `excludeRel` + 同长度按声明顺序后到者优先）；② `areasForSection` 返回前按 owner 剪枝；③ `parent` 自动向父追加扣除项并与手写 `excludeRel` 求并；④ 报告加「N 个文件因归属收敛不再重复」 |
| 涉及文件 | `src/core/plugin-data-registry.ts`、`src/adapters/plugin-data.ts` |
| 依赖关系 | 无（不改声明格式） |
| 预期产出 | 纯函数 + 剪枝 + 报告条目 + 单测 |
| 测试要求 | ① 契约夹具（`plugin-data-registry.test.ts:590-611`）断言子区文件只出现一次；② 跨分区父子用例；③ 同长重叠按声明顺序用例 |
| 验收标准 | 3 例全绿；双 owner 时 `ownerOfRef` 抛测试失败；`grep 扣除\|subtract` 不再 0 命中 |
| 回滚方案 | ~~剪枝开关默认关（保留旧行为一版），观察无回归再开~~ **已失效（2026-12-08）**：`ownerDeduction` 开关随 `7b1fcb2e` 一并删除（`src/` 现 0 命中），无开关可关；要回退只剩 `git revert` 对应提交。`.pluginDataOwnerConvergeable` 文案键因此成死键（`messages.ts` 的 `adapter.pluginDataOwnerConvergeable` 键，全仓零引用） |
| 风险 | 修复后包体积下降，用户会以为丢数据——CHANGELOG 与报告必须说明「重复副本不再产生」 |

**P0-3 · 恢复前完整性校验缺省开启（`F4-01`）**

| 项 | 内容 |
|---|---|
| 目标 | 任何写盘前都证明「快照字节 == 元数据」 |
| 前置条件 | 无 |
| 具体任务 | `planRestore` 缺省从 `path.dirname(snapshotDir)` 推导 `snapshotsRoot` 并强制 `validateSnapshotForRestore`；`LEGACY_REQUIRES_CONFIRMATION` 保留为显式放行 |
| 涉及文件 | `src/core/restore.ts` |
| 依赖关系 | 无 |
| 预期产出 | 缺省推导 + 校验 + 一条「缺省即校验」用例（**实际落在 `src/core/restore-integrity-gate.test.ts:71` 的 `IG-01`，不在 `restore-failure-state.test.ts`**） |
| 测试要求 | ① 坏 blob 缺省参数下拒绝且零写入；② 显式确认分支仍可通过；③ 非标准目录结构的快照给出明确错误码 |
| 验收标准 | `node --test src/core/restore-failure-state.test.ts src/core/restore-manage.test.ts src/core/restore-integrity-gate.test.ts` 全绿，且 `restore-integrity-gate.test.ts` 的 `IG-01`（`:89` 断言「不传 `snapshotsRoot` 仍必须拒 `CORRUPT`」）覆盖「缺省即校验」。**2026-12-08 订正**：原命令缺第三个文件，只跑前两个会绿但跑不到该语义，是假绿 |
| 回滚方案 | 恢复为可选参数（今天行为），同时关掉文档里的「必校验」表述 |
| 风险 | 手改过 `snapshot.json` 的老快照从「能恢复」变「拒绝」 |

**P0-4 · 敏感判据统一出口（`F3-01`、`F3-02`）**

| 项 | 内容 |
|---|---|
| 目标 | 任何进入 `FilesSection.files[]` 的条目都过 `isSensitiveHomeRel \|\| isSensitiveFileName`；链接目标按 realpath 再判 |
| 前置条件 | 无 |
| 具体任务 | ① `exporter.ts:630` 补 `isSensitiveFileName`；② 判定移到 exporter 统一出口（分区无关）；③ `file-collection.ts:481-502` 的 `readMember` 前 `realpath` 再判；④ 判据只在 `utils/paths.ts` 一处 |
| 涉及文件 | `src/core/exporter.ts`、`src/adapters/file-collection.ts`、`src/utils/paths.ts` |
| 依赖关系 | 无 |
| 预期产出 | 统一出口 + 链接复核 + 用例 |
| 测试要求 | ① `skills/keys/id_rsa` 不进包；② `ln -s` 指向 `.credentials.yaml` 不进包（POSIX）；③ `self` 分区合法 `auth.json` 仍进包；④ `containsSecrets` 与事实一致 |
| 验收标准 | 4 例在 Windows 与至少一个 POSIX 环境全绿 |
| 回滚方案 | 保留「只排除 + 告警」的温和档 |
| 风险 | 少数用户有意把 `tokens.json` 放进 skills，会从进包变不进包 |

**P0-5 · `disposition` 参与收集决策（`F1-01`）**

| 项 | 内容 |
|---|---|
| 目标 | 未授权/禁区路径不再静默回落到 `path` 收集 |
| 前置条件 | 无 |
| 具体任务 | `applyPosition` 在 `not-allowed`/`forbidden` 时该区域本轮零 ref，保留告警；`fallback` 收窄为「值空/非法」 |
| 涉及文件 | `src/adapters/plugin-data.ts`、`src/core/plugin-data-registry.ts` |
| 依赖关系 | 与 P0-2 同文件族，**需串行**（先 P0-2 后 P0-5） |
| 预期产出 | 一处 `continue` + 三条用例 |
| 测试要求 | ① 声明来源 `not-allowed` ⇒ 零 ref + 一条告警；② `env` 值空 ⇒ 正常回落且无告警；③ 内置来源被覆盖 ⇒ 仍跳过 |
| 验收标准 | 3 例全绿；既有 4 个 adapter 测试文件无回归 |
| 回滚方案 | 恢复为「收集 + 告警」，同时把契约改成「会回落」 |
| 风险 | 用户第一次发现外置盘根本没被备份——文案写「未授权，已跳过」而非「已拒绝」 |

### 7.2 P1 · 契约承诺补齐（v3 主体）

| ID | 目标 | 具体任务 | 涉及文件 | 依赖 | 预期产出 | 测试要求 | 验收标准 | 回滚方案 | 风险 |
|---|---|---|---|---|---|---|---|---|---|
| P1-1 | 身份稳定（`V3-A-01`） | `DataIdentity` + 别名表 + `unitIdOf` 改造 | `plugin-data.ts`、`registry.ts`、`selection-model.ts` | P0-2 | 四概念分离 + 映射表 | §6.3 三场景用例 | 三场景全绿 | 旧 `unitIdOf` 并行一版 | 勾选丢失需预览确认 |
| P1-2 | 全来源 owner 收敛 | `builtinCoverage` 三分组 + 全来源收敛 | `registry.ts` | P0-2 | 收敛器 + 报告 | 内置/声明/absolute 三组用例 | 双 owner 可解释 | 内置优先级保留 | 有插件从界面消失 |
| P1-3 | 包内 `areas[]` | manifest 段 + 导入三条校验 | `schema/types.ts`、`exporter.ts`、`plugin-data.ts` | P1-1 | 段 + 校验 | 老包降级/未装插件/声明已变 | 三例全绿且老包不拒 | 两阶段上线 | 老包误报 |
| P1-4 | 区域级 staging + Verify | per-area staging + 批提交 + 写后哈希 | `restore.ts`、`transaction-coordinator.ts` | P0-3 | staging + 复核 | 中途失败不留混合态 | 单区域失败可整体回退 | staging 开关默认关 | 磁盘占用翻倍 |
| P1-5 | revert plan | `plan.json` + `revertRestore` | `restore.ts`、`backup.ts` | P1-4 | 反向执行 | 误恢复一键回退；敏感目标不落明文 | 两例全绿 | 保留手工路径 | 反向执行本身失败 |
| P1-6 | 执行期复查目标 | 执行循环内 `lstat` | `restore.ts` | 无 | 逐动作检查 | 计划后换 junction ⇒ attention | 用例全绿 | 关闭复查 | 少数链接布局被拦 |
| P1-7 | 导出/恢复互斥 | 锁种类加 `restore` | `export-import-lock.ts`、`restore.ts` | 无 | 枚举扩展 | 恢复期导出必须 busy | 用例全绿 | 回退枚举 | 客户端文案缺键 |
| P1-8 | 恢复元数据 | `mode`/`mtimeMs`（不进 hash） | `backup.ts`、`restore.ts` | P0-3 | 元数据写入 | 0600 保持；旧快照不 CORRUPT | 两例全绿 | 关闭元数据写入 | hash 口径错会让旧快照全坏 |
| P1-9 | 漂移四分类 + 卸载可见 | `reidentified`/`rekeyed`/`reclassified`/`unclaimed` | `plugin-data-drift.ts` | P1-1 | 分类 + 报告 | 卸载后备份出「数据仍在」 | 用例全绿 | 保留三分类 | 告警变多 |
| P1-10 | 声明读法统一 | 统一策略 + 未知键差集 | `registry.ts`、`plugin-data.ts` | 无 | 一致性 + 差集 | 错值/错键各一例 | 用例全绿 | 保留静默兜底 | 老声明出现新告警 |
| P1-11 | `resolve` 七因告警 | 返回原因联合 + 7 键 | `plugin-data.ts` | 无 | 联合类型 + 文案 | 7 因各一例 | 用例全绿 | 回退为 `null` | 告警噪音 |
| P1-12 | UI 三条可动作提示 | 丢弃原因/环境变量覆盖/未授权 | `ui/i18n.ts`、`client/**` | P0-5 | 文案 + 渲染点 | 三类文案各一例 | 不出现裸枚举 | 保留英文回退 | 键指纹冻结需授权 |

### 7.3 P2 · 开发者体验与长期兼容

| ID | 任务 | 涉及文件 | 预期产出 | 验收标准 | 风险 |
|---|---|---|---|---|---|
| P2-1 | 机器码进报告（`F1-15`） | `plugin-data.ts`、`registry.ts` | `{ code, detail }` 条目 | 可按码检索 | 报告格式变更影响 UI |
| P2-2 | `shadowedBy` 与告警溢出可见（`F2-14`） | `registry.ts` | shadow 带 root + 计数 | 30 条告警显示「+10」 | 无 |
| P2-3 | JSON Schema（PROPOSED） | `docs/contracts/`、`scripts/` | 声明 schema + 校验脚本 | 错键/错值可离线查出 | 需与契约同步维护 |
| P2-4 | `dcm doctor`（PROPOSED） | `src/cli/**` | 声明体检命令 | 输出机器码 + 人话 | 新增命令面 |
| P2-5 | 文案射程修正（`F3-14`） | `adapters/messages.ts` | 限定作用域 | 不再有绝对量词 | 键指纹冻结 |
| P2-6 | Unicode 归一（`F3-09`） | `paths.ts`、`file-collection.ts` | `nfc` 仅用于身份与幂等 | NFC/NFD 同判 | 写进载荷会让 hash 全变 |
| P2-7 | 超时与中断（`F4-11`/`F4-12`） | `restore.ts`、`exporter.ts`、`backup-plan.ts` | `ioTimeoutMs` + `signal` | 挂起可中断、可续扫 | 默认关 |
| P2-8 | 内存闸门前移（`F4-04`） | `exporter.ts` | `onBytes` 钩子 | 收集途中可抛 | adapter 接口变更 |
| P2-9 | 台账读写纠正（`F2-12`） | `plugin-data-drift.ts` | 读不截断 + 按 `at` 淘汰 | 60 区域用例不再假报新增 | 状态文件变大 |
| P2-10 | 大小写/UNC 口径统一（`F3-10`/`F3-15`） | `paths.ts` | 形状推断 + 分支顺序 | 跨平台同判 | 判定变化需回归 |
| P2-11 | 面积上限与规模探针（`F4-16`，PROPOSED） | 脚本 + `backup-plan.ts` | P99 实测后定值 | 有数据支撑的常量 | 无数据不许拍数字 |

## 8. Testing Strategy

> 每类给「输入 / 预期行为 / 失败条件 / 相关测试文件 / 自动化程度 / 平台需求」。**现有 115 例全绿只证明既有行为未被破坏，不证明本节任何新语义已实现。**

### 8.1 单元测试

| 项 | 内容 |
|---|---|
| 测试输入 | 声明夹具（12 字段 × 合法/非法值）；`ownerOfRef` 的 ref 与区域集合 |
| 预期行为 | 解析结果与 owner 唯一性符合 §4.5 的 INV-V3-1/2/3 |
| 失败条件 | 任一 ref 得到 0 或 ≥2 个 owner；非法值被静默采用 |
| 相关测试文件 | `src/core/plugin-data-registry.test.ts`、新增 `plugin-data-declared.test.ts`（PROPOSED） <!-- doc-path-ignore --> |
| 自动化程度 | 全自动 |
| 平台需求 | 任意 |

### 8.2 集成测试

| 项 | 内容 |
|---|---|
| 测试输入 | 两个 home 之间的完整迁移（扩展 `tests/e2e/plugin-data-migration.test.ts`，265 行，用 `mkdtemp(os.tmpdir())`） |
| 预期行为 | ① 父子树只进一个分区；② `areas[]` 覆盖全部条目；③ 目标机未装插件时落盘并标归属 |
| 失败条件 | 出现重复条目；`areas[]` 缺条目；落盘无归属且无告警 |
| 相关测试文件 | `tests/e2e/plugin-data-migration.test.ts` |
| 自动化程度 | 全自动 |
| 平台需求 | 任意（真实磁盘） |

### 8.3 安全测试

| 项 | 内容 |
|---|---|
| 测试输入 | ① `skills/keys/id_rsa`；② `ln -s` 指向 `.credentials.yaml`；③ 恶意 ZIP（`../`、`con.txt`、`a:b`、超长名）；④ 计划后把父目录换成 junction |
| 预期行为 | 全部拒绝或跳过并可见；`containsSecrets` 与事实一致 |
| 失败条件 | 任一凭据进包；越界写成；包内文件名与落盘名不符 |
| 相关测试文件 | `src/utils/paths.test.ts`、`tests/conformance/paths-tightening.test.ts`、`src/core/restore-target-symlink.test.ts`、新增 `backup-verify.test.ts` |
| 自动化程度 | 全自动（含一次真实 symlink） |
| 平台需求 | POSIX 必需（符号链接）；Windows 用 junction 测等价场景 |

### 8.4 跨平台测试

| 项 | 内容 |
|---|---|
| 测试输入 | ① 同一声明在 win32/darwin/linux 下的 `identityKey`；② Windows 归档导入 Linux（`a:b`、`con.txt`）；③ macOS NFD vs Linux NFC |
| 预期行为 | 同一逻辑路径在三平台得到同一身份与同一越界结论 |
| 失败条件 | 两平台判定相反；`contentHash` 因归一形式不同而恒判有改动 |
| 相关测试文件 | `src/utils/paths.test.ts`、`tests/conformance/paths-tightening.test.ts`、新增 `identity-key.test.ts`（PROPOSED） <!-- doc-path-ignore --> |
| 自动化程度 | 半自动（需三平台 CI 矩阵） |
| 平台需求 | **需要真实 Windows / macOS / Linux**；本轮只有 Windows 取证 |

### 8.5 向后兼容测试

| 项 | 内容 |
|---|---|
| 测试输入 | ① 无 `areas` 的老包；② 无 `id` 的老声明；③ `v` 缺失与 `v` 超前；④ 0.13 时代快照（无 `mode`） |
| 预期行为 | 老包照常导入并标 `UNVERIFIED`；老声明获派生身份；`v` 超前整条丢弃 |
| 失败条件 | 老包被拒；旧快照因新字段进 `metadataHash` 而 `CORRUPT` |
| 相关测试文件 | `tests/conformance/roundtrip.test.ts`（1101 行）、`tests/schema-compat.test.ts`、`tests/core/snapshot-trust.test.ts` |
| 自动化程度 | 全自动 |
| 平台需求 | 任意 |

### 8.6 恢复故障注入测试

| 项 | 内容 |
|---|---|
| 测试输入 | 每个写动作前后注入 `ENOSPC` / `EPERM` / `EBUSY` / `rename` 失败 / 目标被替换 |
| 预期行为 | 单区域失败不产生混合态；`attention` 进 WAL；报告点名失败动作 |
| 失败条件 | 失败后目标出现「半个区域」；报告记成功 |
| 相关测试文件 | `src/core/restore-crash-injection.test.ts`（4 例）、`src/core/restore-failure-state.test.ts`（1 例） |
| 自动化程度 | 全自动（进程内注入） |
| 平台需求 | 任意 |

### 8.7 断电与进程崩溃测试

| 项 | 内容 |
|---|---|
| 测试输入 | ① `rename` 后、目录 fsync 前 kill -9；② journal 写入中 kill；③ WAL `settle` 前 kill |
| 预期行为 | 重启后 `judgeRestoreResume` 给出「可续跑 / 必须人工」；无「有一笔变更但看不见」的窗口 |
| 失败条件 | 崩溃后既无可续跑判据也无 `UNKNOWN_STATE` |
| 相关测试文件 | `src/core/restore-resume.test.ts`（8 例）、`src/core/journal.test.ts`（23 例，含 `t65-O1` 边界） |
| 自动化程度 | 半自动（真 kill 子进程；`rename→fsync` 窗口只能靠 mock fs 排序模拟） |
| 平台需求 | 任意；**真断电不可测**，只能测「进程被杀」 |

### 8.8 并发与竞态测试

| 项 | 内容 |
|---|---|
| 测试输入 | ① 恢复中发起导出；② 两笔恢复同时规划；③ 扫描期间另一进程持续追加 `sessions/*.jsonl`；④ 枚举后读取前替换目标 |
| 预期行为 | ① 导出 `busy`；② journal `active≤1` 拦住；③ 被改文件进 `staleEntries` 并告警；④ `attention` 跳过 |
| 失败条件 | 导出出半写包；两笔恢复交错写；被改文件静默进包 |
| 相关测试文件 | `src/core/export-import-lock.test.ts`（6 例）、`src/core/transaction-coordinator.test.ts`（8 例）、新增 `exporter-stale-entries.test.ts`（PROPOSED） <!-- doc-path-ignore --> |
| 自动化程度 | 半自动（竞态需可注入的 fs 门面） |
| 平台需求 | 任意 |

### 8.9 标准测试向量

| 项 | 内容 |
|---|---|
| 测试输入 | 固定声明 + 目标文件树 + 期望包内条目清单（golden 文件） |
| 预期行为 | 同一向量在任何版本、任何平台产出同一 `areas[]` 与同一 `checksums` |
| 失败条件 | 条目集合或 hash 变化而无版本号变更 |
| 相关测试文件 | `tests/conformance/corpus.ts`、新增 `tests/conformance/plugin-data-vectors.test.ts`（PROPOSED） |
| 自动化程度 | 全自动 |
| 平台需求 | 任意；向量文件进仓库，跨平台只比结构不比 `mtime` |

### 8.10 现有覆盖空白（本轮实测，非推断）

| 空白 | 证据 |
|---|---|
| `resolve` / `allowOutsideHome` / `parent:` 在三个 adapter 测试中**零命中** | grep 只命中 `plugin-data.test.ts:58,60` 的 `Promise` 形参 |
| `backup-verify.ts` **无任何测试文件** | glob 确认不存在 `backup-verify.test.ts` |
| `restore-target-symlink.test.ts` 5 例**只覆盖计划期** | F4-06 |
| 基类分区**无大小写碰撞用例**（extras 有） | F3-06 |
| 无「路径变化后身份/勾选迁移」用例 | `V3-A-01` |
| 无 hardlink / FIFO / 挂载点用例 | F3-12 / F3-13 / F3-17 |

## 9. Developer Experience

### 9.1 四通道分工（不把诊断全塞进 UI）

| 通道 | 承担 | 不承担 | 落点 |
|---|---|---|---|
| **宿主日志** | 全量事实：每条 drop 的 reason、每个文件的敏感跳过、每次归属收敛 | 面向人的措辞 | `adapters/messages.ts` + `engineMsg` |
| **CLI 诊断** | 机器码 + 人话双列；可脚本化断言；`dcm doctor`（PROPOSED） | 交互式确认 | `src/cli/**` |
| **UI 提示** | **只有用户能改的**：哪条被丢弃及怎么改、外部路径未授权、缓存不收录、恢复结果与冲突 | 作者级字段细节 | `ui/i18n.ts` + `client/**` |
| **作者可见验证错误** | 字段级错误（错键/错值/父子不成立）+ JSON Schema（PROPOSED） | 运行时权限错误 | 契约文档 + schema |

### 9.2 插件开发者

| 需求 | 现状 | v3 方案 | 依据 |
|---|---|---|---|
| 声明校验 | 只有运行时 drop | 离线 JSON Schema + 错键差集告警 | `F1-09`、`F1-15` |
| 错误定位 | 只有本地化散文 | 报告条目带稳定 `code` + `detail.reason` | `F1-15` |
| 字段文档 | 32 KB 契约，4 处内部矛盾 | 修 C-01/C-02/C-03/C-04 | §5 |
| 示例 | §1 三个例子 | 补「父子+扣除」「resolve 换路径」「重叠」三例 | `V3-D-01`、`F2-06` |
| 本地调试 | 无 | `dcm doctor`：给定 `package.json` 直接输出解析结果与丢弃原因 | P2-4 |
| 兼容性诊断 | 无 | `v` 超前明确报码；升级前给「将变为必填」告警 | C-09、C-11 |
| 声明预览 | 无 | GUI 展示「这条声明解析到哪个路径、属哪个区域、会不会被扣除」 | `F2-05` |
| 为什么某目录被忽略 | 只能读源码 | 报告里 `shadowedBy` + `drop reason` + 「被父扣除」三类可解释条目 | `F2-14`、`V3-D-01` |

### 9.3 普通用户

| 需求 | 现状 | v3 方案 | 依据 |
|---|---|---|---|
| 外部路径授权 | 无（整链未实现） | 收窄契约后**明确告知不可用**；若走 (b) 则独立授权面板 | `F1-04`、`H-H7` |
| 备份预览 | 分区级勾选 | 补「本次共 N 个区域、M 个文件、其中 K 个因重叠被合并」 | `V3-D-01` |
| 区域选择 | 单元勾选，路径变即丢 | 身份稳定后勾选不丢；陈旧排除项显式提示 | `V3-A-01`、`F2-07` |
| 数据缺失提示 | 只有当次 `warnings` | 进 `manifest.collectionFailures`，**包里可见** | `F4-10` |
| 恢复冲突 | 无（后写覆盖） | 计划期聚合为 `conflict` 并点名两个 owner | `F4-09` |
| 恢复结果 | 逐项 `ok/failed`，无目标复核 | 提交后哈希复核 + 单区域可回退 | `V3-E-01`、`F4-07` |
| 操作日志 | journal + WAL（内部） | 面板上「这次恢复改了哪些文件、能不能撤」 | `F4-07` |

## 10. Risks and Open Questions

> **凡需用户或 `配置组长` 裁定的，不替你决定**；每条给建议默认，但标注待裁定。

| # | 问题 | 当前已知事实 | 缺失证据 | 风险 | 需要谁决策 | 不决策会阻塞什么 | 建议默认 |
|---|---|---|---|---|---|---|---|
| R-1 | **`F-SYNC-1`：同步面是否含 `pluginData`** | 非 v2 源码只有一条注释（`autosync-scheduler.ts:984`）；分区清单符号 0 命中 | `src/sync/v2/` 实际实现（禁区） | 可能把插件数据推到远端，也可能完全没推 | 用户（是否解禁读 v2） | §4.4 同步段、§11 兼容性判定 | 保持 `UNVERIFIED`，v3 不为同步做设计 |
| R-2 | **预留根写侧** | 收集侧已实现（`registry.ts:888-939`、`plugin-data.ts:275-313`、`section-registry.ts:399`）；写侧只 grep 到读侧与 `filePrefix` | 写侧实现 | 契约 §5「接线后生效」无对象 | `配置组长` | §5 C-05 的预留根分支 | 标 `PROPOSED`，不写实现 |
| R-3 | **真实第三方插件样本为零** | `docs/archive/2026-11-29-plugin-data-abc.md:17`「本机 0 个插件使用」 | 真实声明与目录形态 | 「开发者体验」只能 fixture 推演 | 用户（提供样本或授权调研） | §9 的实证强度 | 全部标「fixture 推演」 |
| R-4 | **macOS/Linux 无真机验证** | `compat-matrix.md:5` 取证环境只有 Windows | 另两平台实跑 | 跨平台判定可能相反 | 用户（提供环境） | §11 跨平台判定 | 静态结论 + `UNVERIFIED` |
| R-5 | **在飞 P0 改动对基线的影响** | `45bc12e3..898081e9` 已落 W3/W5；写作时工作区仍有他人 `M` | 下一波会改哪些文件 | §3 的 F3 组行号可能再次漂移 | `P0 整改`队长 | 无（只影响引用精度） | 合并后重跑 §8.10 的 grep |
| R-6 | **历史备份包兼容性** | `isSupported` 支持 `MIN..CURRENT`；老包无 `areas` | 真实历史包样本 | 新校验上线后老包可能被拒 | 用户 | P1-3 两阶段上线 | 「先报告、后拒绝」，老包永不直接拒 |
| R-7 | **用户授权数据的生命周期** | 无授权记录（`F1-04`） | 授权台账设计 | 撤销后已有备份怎么办无对象可答 | 用户 + `配置组长` | §5 C-13 的 (a)/(b) | 选 (a) 收窄，台账推 v4 |
| R-8 | **外部路径的安全边界** | `FORBIDDEN_ABSOLUTE_SEGMENTS` 存在（`registry.ts:393-403`）；`facadeOf` 对 `absolute` 恒 `undefined` | 宿主是否有绝对目录门面 | 将来补门面时越界判定必须与写入同源 | 用户 + 宿主 | §4 Q6 | 收窄；不在本仓自造门面 |
| R-9 | **区域身份迁移策略** | 无 `id` 声明占多数 | 用户实际勾选分布 | 强制 `id` 会让大批勾选丢失 | 用户 | P1-1 的迁移器形态 | 先告警一版，再拒绝 |
| R-10 | **契约修改权限归属** | 两份契约归 `配置组长` | 其排期 | §5 全部建议无法落地 | `配置组长` | v3 的 C-01…C-14 | 本文件只提建议，不动文件 |

**三处矛盾记录**（任务书 §7：新证据推翻 §0–§2 时记在此处，不直接覆盖已定稿内容）：

| 编号 | 已定稿内容 | 新证据 | 处理 |
|---|---|---|---|
| X-1 | §2.6 表把 `file-collection.ts`/`analyzer.ts`/`messages.ts`/`target-fence.ts` 列为在飞 `M`/`??` | 这些已被 `46e98f51`、`6dd96a3e` 提交进 HEAD；写作时工作区是另一批文件 | 本文件不改 §2.6；阅读 §2.6 时以本条为准 |
| X-2 | §1.1 / §2.1 写 `transaction-coordinator.ts` 262 行 | 那是**非空行数**；总行数 286（`Get-Content` 实测） | 行数口径问题，不影响结论；后续统一用总行数 |
| X-3 | §1.1 把「Stage 缺失」的后果简述为「无 staging」 | 恢复审计员给出更准确的后果链：无 staging ⇒ 无法整批切换，失败必然留混合态；且 `Commit` 只在 journal 路径存在，直接调 `restore()` 时无 terminal 记录 | 结论方向不变，**细则以 §3.5 V3-E-01 为准** |
| X-4 | §1.2 / §0.3 / §3.5 曾把 `V3-E-01` 写成「Stage 完全缺失」、把 `V3-E-02` 写成「合法大包（含压缩比路径）一律误判」 | ① `MutationTransactionCoordinator` / `restore-wal.ts` / `journal.ts` / `backup-verify.ts` / `rollback.ts` 均存在，「无 Stage 函数」只是缺同名实现；② 实测 `BUNDLE_ZIP_LIMITS` 只覆盖 `maxTotalBytes`，`maxRatio` 与 `maxEntries` 两侧同值，**压缩比不是分叉点** | 已按本轮任务书要求重写 §3.5 两条（含八阶段八属性表与实测说明），并把 §1.2、§0.3 的表述改为精确条件；本条记录纠错来源，不删除 |

## 11. Acceptance Criteria

> 每条都是「给定输入 + 操作 → 可判定的预期结果」。不使用「功能完善 / 运行正常 / 安全可靠 / 体验良好 / 兼容优秀」这类词。

### 11.1 数据正确性

| 编号 | 判据 |
|---|---|
| AC-D1 | 声明父 `.pkg-a` 与子 `.pkg-a/media/assets`（子 role=assets）后，`.pkg-a/media/assets/x.txt` 在包内**只出现一次**，且只在 `plugin-assets/` 下 |
| AC-D2 | 同一声明两次导出，条目集合与 `checksums` 逐字相同 |
| AC-D3 | 任一 `FilesSection.files[]` 条目都满足 `isSensitiveHomeRel \|\| isSensitiveFileName` |

### 11.2 身份稳定性

| 编号 | 判据 |
|---|---|
| AC-I1 | 声明不变、`resolve` 读出的路径从 `~/a` 变 `~/b`，单元 id 不变 |
| AC-I2 | 用户排除某单元后改动 `path`，该单元仍处排除态（不静默回落全选） |
| AC-I3 | 别名表生效：旧 id 与新 id 映射到同一单元，一个版本周期内不丢 |

### 11.3 路径安全

| 编号 | 判据 |
|---|---|
| AC-P1 | `skills/keys/id_rsa` 与 `skills/notes.txt → .credentials.yaml` 两种形态都不进包，`containsSecrets` 与事实一致 |
| AC-P2 | 计划后把目标父目录换成 junction，执行期该动作 `attention` 且**零写入** |
| AC-P3 | ZIP 内 `../x`、`con.txt`、`a:b`、尾点、尾空格条目在 Windows 上全部拒绝 |
| AC-P4 | 同一 ref 跨分区出现两次时，恢复计划给出 `conflict` 并点名两个 owner，**不执行写入** |

### 11.4 收集正确性

| 编号 | 判据 |
|---|---|
| AC-C1 | `env` 解析到主目录外且未授权 ⇒ 该区域**零文件进包**，报告有一条告警 |
| AC-C2 | `resolve` 文件不存在 / 坏 JSON / 超 64 KiB / 键缺失 四种情形各产生**一条具体告警** |
| AC-C3 | 声明 `backup: "none"`（非法值）时，行为与契约 §5.1 修订后的口径一致且报告可见 |

### 11.5 父子与重叠语义

| 编号 | 判据 |
|---|---|
| AC-O1 | 任意 `(root, rel)` 经 `ownerOfRef` 恰好一个 owner；双 owner 时测试失败 |
| AC-O2 | 声明覆盖内置（声明 `.mnemon`，内置 `.mnemon/data`）时报告出现 `shadowedBy`，界面只有一个开关 |
| AC-O3 | `absolute` 根区域之间的重叠可判（不再落入 osHome 分组漏判） |

### 11.6 备份完整性

| 编号 | 判据 |
|---|---|
| AC-B1 | 单文件 `readFile` 失败时 `manifest.collectionFailures` 必含该条目；读侧不看 `warnings` 也能知道 |
| AC-B2 | `verifyBackupZip` 对 2 GiB 合法包判 `OK`；截断包判 `MISSING`；改字节包判 `CORRUPT` |
| AC-B3 | 导出期间被改动的文件进 `staleEntries` 并在报告里可见 |

### 11.7 恢复可靠性

| 编号 | 判据 |
|---|---|
| AC-R1 | 缺省参数调用 `restore()`（不传 `snapshotsRoot`）时，坏 blob 被拒且**零写入** |
| AC-R2 | 单区域恢复中途失败后，目标目录不存在「半个区域」；staging 保留且可重试 |
| AC-R3 | 误恢复后 `revertRestore(attemptDir)` 能把被改文件恢复到恢复前状态（含 `mode`） |
| AC-R4 | 恢复进行中发起导出，导出返回 `busy`（携带 `restore` holder） |

### 11.8 兼容性

| 编号 | 判据 |
|---|---|
| AC-X1 | 无 `areas` 段的老包导入成功，报告标注「该包无区域清单」 |
| AC-X2 | 0.13 时代快照（无 `mode`/`mtimeMs`）恢复后 `verifySnapshot` 不报 `CORRUPT` |
| AC-X3 | 声明带 `v: 99` 时整条声明集丢弃并出 `declaration-version-unsupported`，**不按缺省收集** |

### 11.9 开发者体验

| 编号 | 判据 |
|---|---|
| AC-DX1 | 每条 drop 在报告里同时有稳定 `code` 与本地化文案；按 `code` 可 grep 定位实现 |
| AC-DX2 | `dcm doctor`（PROPOSED）对一份坏声明输出「第 N 条、哪个字段、什么原因、怎么改」四要素 |
| AC-DX3 | 界面不出现裸枚举；错误码只以文案 + 可展开详情呈现 |

### 11.10 可观测性

| 编号 | 判据 |
|---|---|
| AC-OB1 | 30 条声明告警时报告显示 20 条 + 「+10 more」，无静默截断 |
| AC-OB2 | 恢复面板能回答「这次改了哪些文件、哪些失败、能不能撤」三问 |
| AC-OB3 | `shadowed` 条目能回答「被哪个来源的哪条区域、在哪个 root 下挡掉」 |

### 11.11 跨平台

| 编号 | 判据 |
|---|---|
| AC-PF1 | Windows 归档（含 `a:b`、`con.txt`）导入 Linux 时行为与在 Windows 上一致（按目标平台选判据） |
| AC-PF2 | `C:/Users/A/x` 与 `c:/users/a` 在 Linux 上判为同路径（按路径形状推断，不按执行机平台） |
| AC-PF3 | macOS 导出的 NFD 文件名在 Linux 恢复后不出现两份、不静默覆盖 |

### 11.12 判定口径

| 状态 | 含义 | 本文件用法 |
|---|---|---|
| `PASS` | 有命令 + 输出证据 | 验收时逐条给 |
| `PARTIALLY_VERIFIED` | 实现存在但覆盖不清 | 用于「有实现、无测试」条目 |
| `UNVERIFIED` | 证据不足 | 用于 R-1、R-4 与真断电 |
| `PROPOSED` | 尚未实现 | 用于 `doctor`、JSON Schema、`areas[]` 等 |

---

## 附录 A：落盘计划（本文件自身）

| 批次 | 章节 | 素材来源 | 状态 |
|---|---|---|---|
| 1 | §0、§1、§2 | 队长亲核的代码事实 + P0 台账结构 | **已落盘** |
| 2 | §3（九个域 / 66 条） | 五份审计报告原文（声明 53,357 B / 区域 47,235 B / 路径 47,480 B / 恢复 46,063 B / 界面群内消息） | **已落盘** |
| 3 | §4、§5 | §3 的根因 + 两份契约逐条对照 | **已落盘** |
| 4 | §6、§7 | §4 的架构 + P0 台账的阶段口径 | **已落盘** |
| 5 | §8、§9、§10、§11 | 五份报告的 UNVERIFIED 清单 + 恢复侧测试现状（14 文件 115 例实测） | **已落盘** |

**落盘基线**：`HEAD 898081e9`（写作中途推进到 `e39f12cb`）。任务书给的 `45bc12e3` 已漂移，处理方式见 §10 的 X-1 / X-2 / X-3。
