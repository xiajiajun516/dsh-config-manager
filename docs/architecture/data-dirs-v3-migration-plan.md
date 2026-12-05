# `dsh.dataDirs` v3 架构审计与迁移计划

> **状态**：第 1–2 章已定稿；第 3–11 章按第 4 节的分批计划落盘，未写章节在此处显式标 `TBD`，不以「待补」搪塞。
>
> **基线**：`HEAD 45bc12e3`（`checkpoint: P0 台账 E6——波2 冻结`）。工作区含他人 4 个 `M` + 3 个 `??`（`file-collection.ts`/`analyzer.ts`/`engine-locale.test.ts`/`messages.ts`、`target-fence.ts`/`analyzer-target-fence.test.ts`/`tests/host/import-write-fence.test.ts`），均属《P0 整改》在飞，本文件一律不碰。本文件为新增，未改动任何既有文件。
>
> **增量口径（用户 2026-12-05 裁定：方案 B）**：本文件**叠加**在 `docs/architecture/architecture-invariants-audit.md`（80 KB / 12 章 / ≈120 条不变量）与 `docs/architecture/p0-remediation-ledger.md`（39 KB / 393 行）之上。重叠项只引用、不复述；本文件只对 `dsh.dataDirs` 独有的事实与新发现出结论。

---

## 0. 本文件的阅读方式

### 0.1 与既有文档的关系

| 既有文档 | 它已经回答的 | 本文件不重复的 |
|---|---|---|
| `architecture-invariants-audit.md` | 12 个系统域的约 120 条不变量，判定口径 `SATISFIED / PARTIALLY_SATISFIED / VIOLATED / NOT_IMPLEMENTED`；`dsh.dataDirs` 在 `INV-COLLECTION-006/009` 等条目下已被覆盖 | 全仓不变量清单、判定方法论、其他 11 个系统的结论 |
| `p0-remediation-plan.md` / `p0-remediation-ledger.md` | 4 条 P0、33 条 P1 的整改计划与执行台账；`B9`/`B10`/`B11` 三条直接落在文件收集与围栏上 | P0 的阶段划分、Q14/Q15 裁定、波次与提交链 |
| `docs/contracts/plugin-data-declaration.md` | `dsh.dataDirs` 的**对外承诺**（32 KB，§1–§6） | 不复述字段表；只判「承诺 vs 实现」的差 |
| `docs/contracts/plugin-data-reserved-root.md` | `$DSH_HOME/plugin-data/<pkg>/` 预留根的形状约定 | 不复述三段式目录形状 |

**一句话**：既有审计回答「全仓有哪些不变量被破」，本文件回答「`dsh.dataDirs` 这份契约承诺了什么、代码做到哪一步、差的那几步怎么补、补的时候会不会破坏已发布兼容」。

### 0.2 证据口径

1. 每条结论带真实 `file:line` 与符号名。不凭文件名推断实现，不凭注释推断行为。
2. 代码与文档不一致时给**五件事**：预期行为 / 实际行为 / 影响 / 建议以哪个为准 / 有无已发布兼容风险。
3. 无法确认标 `UNVERIFIED` 并写明缺什么；没有实现标 `PROPOSED`，不写成已实现。
4. 数字一律取自代码或实测，不取自文档。理由：`p0-remediation-ledger.md` 的 `B9` 已记录「计划/审查的数字与代码不符」，`§10.4` 专门列了「8 / 13 / 7」三个数字的失效情况。本文件引用数字时附取证位置。

### 0.3 增量关系表（本文件 ID ↔ P0 台账）

| 本文件 ID | 对应的 P0 条目 | 关系 | 说明 |
|---|---|---|---|
| `V3-A-01` 声明没有数据身份，只有路径投影 | 无对应 | **新增** | P0 审计未覆盖身份模型；`INV-COLLECTION-009` 只管「声明来源合法」，不管「区域身份是否稳定」 |
| `V3-D-01` 父子扣除在代码里不存在 | `INV-COLLECTION-006`（同一文件不得重复进包） | **补证 + 加重** | 审计判 `PARTIALLY_SATISFIED`，未定位到根因；本文件给出根因位置与契约条款对撞 |
| `V3-E-01` 恢复八步里 Stage 完全缺失 | 无对应 | **新增** | P0 恢复侧只审了「门面写点是否唯一」，未审阶段完整性 |
| `V3-E-02` 合法大包被判 `CORRUPT` | 无对应 | **新增（P0 候选）** | 自检工具误报，用户可复现 |
| `V3-H-01` 契约 §4 的失败文案在界面 0 覆盖 | 无对应 | **新增** | 开发者体验面此前无人审 |
| `V3-B-01` 越界判定与写入坐标系可能不同源 | `B11`（`writeThroughFacade` 手上没有分区的根）、`B10`（围栏在单测里恒放行） | **同源** | 直接引用 `B10`/`B11`，不重复论证；本文件只补「对 `pluginData`/`pluginAssets` 的后果」 |
| `V3-F-01` 同步面是否含 `pluginData` 无法证明 | 无对应 | **新增 + `UNVERIFIED`** | 见 §3 的 `F-SYNC-1` |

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

1. **`V3-E-02`：官方自检工具会把合法大包判成 `CORRUPT`。** `core/backup-verify.ts:180` 调用 `createHardenedZipParser()` 时**一个参数都没传**，即未传 `defaultLimits`，于是自家产出的 2 GiB 备份包会撞上外部来源的限额。用户拿工具校验自己刚做的备份，得到「损坏」。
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

```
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
| 已安装插件自述 `dsh.dataDirs` | `adapters/plugin-data-declared.ts` + `adapters/plugin-data.ts` | 只读**当前 profile 实际安装**的那份 `package.json`；包内声明不构成写入授权 |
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

`TBD`：本章按 11 字段（ID / 问题名 / 严重度 / 当前实现 / 预期行为 / 复现条件 / 实际影响 / 根本原因 / 推荐方案 / 兼容性影响 / 相关代码与测试位置）成条。已确定的条目见 §1.1 与 §0.3，待并入的素材来自五份只读审计报告（声明 / 区域 / 路径 / 恢复 / 界面）。

## 4. Proposed Architecture

`TBD`

## 5. Contract Changes

`TBD`（只提建议，`docs/contracts/plugin-data-declaration.md` 与 `plugin-data-reserved-root.md` 归 `配置组长` 团队维护，本文件不改）

## 6. Migration Strategy

`TBD`

## 7. Implementation Roadmap

`TBD`（P0/P1/P2 排序，每阶段 9 项）

## 8. Testing Strategy

`TBD`（9 类：单元 / 集成 / 安全 / 跨平台 / 兼容 / 恢复故障注入 / 断电与崩溃 / 并发 / 标准测试向量）

## 9. Developer Experience

`TBD`（素材：`V3-H-01` 与界面审计报告）

## 10. Risks and Open Questions

`TBD`（已定条目：`F-SYNC-1` = `UNVERIFIED`、预留根写侧 = `PROPOSED`、真实插件样本为零）

## 11. Acceptance Criteria

`TBD`

---

## 附录 A：落盘计划（本文件自身）

| 批次 | 章节 | 素材来源 | 状态 |
|---|---|---|---|
| 1 | §0、§1、§2 | 队长亲核的代码事实 + P0 台账结构 | **已落盘** |
| 2 | §3 | 五份审计报告（W38 声明 / W39 区域 / W40 路径 / W41 恢复 / 界面） | 待落盘 |
| 3 | §4、§5 | §3 的根因 + 两份契约的条款对照 | 待落盘 |
| 4 | §6、§7 | §4 的架构 + P0 台账的阶段口径 | 待落盘 |
| 5 | §8、§9、§10、§11 | 五份报告的 UNVERIFIED 清单 + 恢复侧测试现状 | 待落盘 |
