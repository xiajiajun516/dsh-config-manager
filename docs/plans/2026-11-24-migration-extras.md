# 迁移完整性闭环：覆盖体检 + 附加文件分区 + 缺口清单 + 目标机对账

Status: proposed（redteam **15 轮已裁决**，findings 与处置见 §8 账本表；3 项待用户裁决 ESC-1/2/3，定义见 §9）
Date: 2026-11-24
Owner: lead（队长）
Slug: 2026-11-24-migration-extras

## 1. 背景与目标

自建 DSH 的用户换机时，`dsh-config-manager` 只搬白名单分区（`src/schema/section-registry.ts` 的 18 个），白名单外的路径从不被枚举、也不报缺失；收进去的东西还可能因插件需重启、MCP 只能合 patch 行、路径重定基失败而不生效。用户看到的「迁移不全」是这两件事叠加，而报告显示成功。

目标（可观察）：`~/.dsh` 下有 20+ 个非标准顶层目录的机器，能在界面里**看到**未归属路径、**逐项勾选带走**、在目标机**默认不覆盖**地写回、并在结果页**读到仍需手工完成的清单、没带走的计数与原因**；两台机器各跑一次体检可出差异。

## 2. 约束与非目标

**硬约束**
- 运行时依赖只有 `js-yaml`；不新增依赖。
- 新增分区必须同步「4 个生产强制点 + 4 处测试夹具」（`section-registry.ts` 注释 §a 的权威清单）：`SectionId` 联合、注册表条目、`core/backup.ts` 的 `const unhandled: never` 穷尽 switch、`client/common/section-labels.ts` 的 `SECTION_LABEL_KEY`、`ui/export-flow.ts` 的 `CATEGORY_DESCRIPTIONS`；夹具 = `adapters/test-helpers.ts`、`sync/transport.test.ts`、`ui/test-helpers.ts`（两处）。`tsconfig.json` 只 include `src/**`，夹具也在 typecheck 内。
- **另有 5 处手抄常量闸门**（不属于 tsc 强制点，但新增分区必红，必须同批改）：`src/schema/registry.test.ts`（`SECTION_IDS.length === 18`、`applyOrder` 连续且从 1 起、`HISTORICAL_SECTION_IDS`/`HISTORICAL_JSON_PATHS`/`HISTORICAL_FILE_PREFIXES`/`HISTORICAL_RISK_TIERS` 的 `deepEqual`）、`src/schema/manifest-schema.test.ts`（同款 18 与 K-04 副本一致性）、`docs/contracts/bundle-manifest.schema.json` 的 `x-section-ids`、`src/core/backup-plan.test.ts` 的 `HOME_ROOT_SECTIONS`。
- 文件类分区必须在 `src/core/backup.ts` 的 `FILE_BASES` 补基准目录，否则**进程启动即抛错**（加载期自检）。
- 路由只经 `endpoint()`；新增一条要同步 **6 个位置**：① `src/routes/kit.ts` 头注释 ② `src/routes/index.ts` 头注释 ③ `src/index.ts` 窗口守卫段 ④ `AGENTS.md` 计数叙述 ⑤ `docs/overview.md` 计数叙述 ⑥ `tests/route/route-parity.test.ts`（3 个断言：`expected.length`/`actual.length`/真实声明总数，均 82 → 83）。
- 文案：`src/client/locales*`（`ConfigManagerKey`）与 `src/ui/i18n.ts`（`UiTextKey`）是两个目录，各补一处；`tests/i18n-hardcoded-guard.test.ts` 必须 0 命中。
- ZIP 上限是硬边界：`src/utils/zip.ts:41-47` `maxEntries 10_000` / `maxTotalBytes 500 MiB` / `maxSingleBytes 100 MiB`；写出侧不得高于读侧默认值。
- 写回前强制快照；冲突不默认覆盖；ZIP 视为不可信；Zip Slip 判定单一来源（`isPathSafe`）。
- 验证顺序：`npm run typecheck` → `npm run typecheck:tests` → `npm test` → `npm run build` → `npm run smoke`。

**非目标**
- 不搬 `node_modules`、`.git`、`cache`、`logs`、`tmp`/`.tmp`/`.scratch`。
- **`profiles/` 整棵不进 extras 单元**（已被 plugins 部分占有：`patchFile:` 前缀、`package.json`、`pnpm-workspace.yaml`；且混着 `node_modules` 与缓存）——只进报告，条目带 `skipCode: 'other-profile'`。
- 不重建符号链接 / junction，不写 home 之外任何路径。
- extras 不进同步（`syncOptIn: 'off'`），不进市场包（`BANNED_MARKET_SECTIONS` 追加并有断言）。
- 不改 bundle `schemaVersion`。

## 3. 决策

**D1 `src/schema/coverage-map.ts` 为单一事实源，体检与 extras 共用；含两张表。**
表一 `COVERAGE_ROOTS: Record<SectionId, CoverageRoots>`；表二「非文件类分区的磁盘落点」（`settings` 载荷是 `namespaces`，`cordis.patch.yml`/`settings.yaml` 不由分区根派生）。不选「每个适配器自声明根」：18 处分散声明必与体检漂移。

**D2 新增分区 `extras`，原样打包，不替换白名单。**
不选「全量 tar home」：丢可解释、可回滚、可部分迁移三个性质。

**D3 单元 = 未归属顶层条目（`profiles/` 除外），`id = extras:<home 相对路径>`。**
与 `ExportUnit.id` / `PlanItem.unitId` / `includeItems` 同一套 id 规则（`src/adapters/units.ts`）。
包内元数据（`extras/symlinks.json`、`extras/excluded.json`、`report/audit.json`、`manifest.json`、`checksums.json`）**不属于任何单元**：单一常量 `EXTRAS_META_BASENAMES` 放在 `src/schema/coverage-map.ts`，导出侧不为它们生成单元，导入侧按同一常量剔除 id（否则 `extras/symlinks.json` 会被当普通单元写回 `$DSH_HOME/symlinks.json`）。

**D4 目标机默认 `skipExisting`，冲突逐条裁决；命中 `BOOT_CRITICAL_RELS` 升 `severity:'error'`，且批量确认的可判定集合必须排除它。**
**语义同源路径留在 extras，但标「部分覆盖」并给显式选择**：`settings.yaml`/`settings.json`/`cordis.patch.yml`/`profiles/*/cordis.patch.yml` 在 `COVERAGE_ROOTS` 里标 `partiallyCoveredBy: 'settings' | 'plugins'`（结构化分区只覆盖已注册 namespace 与 patch 行，注释、未注册键、裸 `!!js` 不覆盖）。它们**仍是 extras 单元**，默认 `severity:'error'` 不自动覆盖，界面给「原样搬 / 跳过」逐条选择；导入结果同时产出一条 `partialCoverage` 缺口，说明哪部分没被结构化迁移。**不得**把它们判成 `covered` 就把未搬内容记成已覆盖。
**落点**：`FILE_BASES.extras = ''`（home 根，与 `pluginFiles` 同形），同批把 `extras` 加进 `HOME_ROOT_SECTIONS`；写错会静默落到 `$DSH_HOME/extras/` 子目录。
不选「默认覆盖」：extras 是用户自己都没归类过的文件。

**D5 缺口清单是纯函数，输入 = `PlanItem[]` + `manifest.skipped` + `manifest.extrasSkipped` + 包内 `extras/symlinks.json`。**
链接信息**不在** manifest 里（`src/schema/manifest.ts` 无 symlink 字段），载体是包内文件；读不到即产出一条 `unreadable` 缺口，绝不退化成「没有链接」。不选「成功度评分」：无法逐条证明。

**D6 对账 = 包内 `report/audit.json` + `dcm audit --compare`。**
`report/audit.json` 最小形状（由 S2 产出，由 S1 新增的 `src/schema/audit-report.ts` 里 `parseAuditReport()` 校验，S6 的 `--compare` 与 `POST /coverage-audit` 共用同一解析器）：

| 位置 | 字段 | 取值 |
|---|---|---|
| 顶层 | `schemaVersion` / `createdAt` / `dshVersion` / `pluginVersion` / `home`（脱敏为 `<dsh-home>`）/ `partial` | — |
| 顶层 | `totals` | `{ entries, bytes }`（只统计实测过的路径） |
| `entries[]` | `path` | home 相对路径，`/` 分隔 |
| `entries[]` | `class` | `covered` \| `skipped` \| `unknown` |
| `entries[]` | `sectionId` | `class==='covered'` 时必有 |
| `entries[]` | `skipCode` | `class==='skipped'` 时必有（`nodeModules`/`other-profile`/`cache`/`log`/`tmp`/`symlink`/`unreadable`/`envOverride`） |
| `entries[]` | `sizeBytes` | 实测值；未展开为 `null`（不得填 0） |
| `entries[]` | `coverage` | `'full'` \| `'partial'`；`partial` 时同时给 `coveredBy`/`partiallyCoveredBy`（如 `settings`、`plugins`），说明结构化分区只覆盖了一部分 |
> **字段名唯一来源 = §3k.1 的 `CoverageEntry`**：本表里的 `class` 读作 `bucket`、`path` 读作 `relPath`、`sha256` 不属体检报告（只来自导出侧 checksums）；`envOverride` 仍留在 `SkipCode` 闭集内。`coverage:'partial'` 之外不再有 `coveredBy`/`partiallyCoveredBy` 两个字段，改为 `sectionId` + `coverage`。

写入顺序：`report/audit.json` 必须在 `buildChecksums()` **之前**进入 entries，否则每个新包都恒定带一条 `unverifiedEntries` 告警。

`--compare A.json B.json` 输出四组：`added` / `missing` / `resized` / `changed`；**`changed` 的唯一数据来源是包内 `checksums`（导出时已算）或显式 `--deep`（读字节，慢）**，体检报告自身不提供摘要；两者都没有时该桶为空并置 `contentUnverified` 提示，绝不冒充 `changed`（收口 RT15-2）。

**D7 只加 1 个 path（`/coverage-audit`）承载 GET（体检）与 POST（对账/分页），其余复用 `/export-preview`、`/export`、`POST /api/dsh-config-manager/plan`。**

**D8 体积上限与 `src/utils/zip.ts` 对齐。**
extras 可用预算 = 读侧默认值减去其它分区实际占用：**解压总 ≤ 500 MiB、压缩后累计 ≤ 200 MiB、单文件 ≤ 100 MiB、单文件压缩比 ≤ 200、条目 ≤ 10 000**。超限项进 `manifest.extrasSkipped`（路径 + 体积 + 原因），预览与结果页显示「将带走 N / 超限 K / 目标机已存在 M」。

**D9 extras 逐字节原样、不脱敏。**
导出侧 `scanFileSectionText()` 只报告不改写（`src/core/exporter.ts:110-175`）；扫描顺序由 `this.adapters` 数组顺序决定（`exporter.ts:331`，**不是** `applyOrder`），故由 S3 在 `createAdapters()` 里把 extras 适配器**追加到数组末位**；16 MiB 预算在每次 `scanFileSectionText` 调用内重置（`:156`），不存在跨分区共享，不拿「不抢占预算」当论据。

**D10 跨分区同路径冲突在计划生成期判定（`extras` 相位 0 vs `plugins` 相位 2），命中即升冲突项或强制排除。**

**D11 体检带短 TTL 缓存。**
key = `homeDir + profile + 顶层 mtime 摘要`，TTL 60s；遍历预算**唯一来源 = §3h（`maxMs 30_000 / maxEntries 200_000 / maxDepth 8`）**，任一触顶即 `partial: true` + `partialReason` + 错误码 `audit-budget`，并逐条列 `totals.unscanned`，冷缓存同样有界。失效调用点写在三处：`src/core/exporter.ts` 导出成功后、`src/core/analyzer.ts` 的 `executeImportPlan()` 成功后、`src/routes/prefs.ts` 设置写入后。

**D12 Windows 口径固定。**
归一化 `/`（`src/utils/paths.ts:9-11`）、大小写不敏感平台折叠比较、8.3 短名不展开、junction 不跟随、盘符与 UNC 直接拒；写回走与恢复同一套 FS 门面。

**假设**
- `Assumption:` extras 被勾选时默认全选所有未归属单元，超限项按 D8 显式列出。
- `Assumption:` 体检卡在「环境 → 维护与诊断」缺省收起。
- `Assumption:` `pendingExportItems` 只存内存、不进 `toPersistedState()` 白名单。

## 4. 执行计划

| # | 步骤 | 写作用域 | 依赖 | 预计(草案) | 验收 |
|---|------|----------|------|-----------|------|
| S0 | 共享强制点：SectionId、注册表条目（§5）、`FILE_BASES`、4 生产点、4 夹具、5 处手抄常量、`manifest.extrasSkipped` 类型与校验、两套字典、市场禁入表、CHANGELOG | `src/schema/types.ts`、`src/schema/section-registry.ts`、`src/schema/manifest.ts`、`src/schema/registry.test.ts`、`src/schema/manifest-schema.test.ts`、`docs/contracts/bundle-manifest.schema.json`、`src/core/backup.ts`、`src/core/backup-plan.ts`、`src/core/backup-plan.test.ts`、`src/client/common/section-labels.ts`、`src/ui/export-flow.ts`、`src/adapters/test-helpers.ts`、`src/sync/transport.test.ts`、`src/ui/test-helpers.ts`、`src/client/locales.ts`、`src/client/locales/`、`src/ui/i18n.ts`、`src/market/types.ts`、`src/market/market.test.ts`、`CHANGELOG.md` | — | 2.5h | `npm run typecheck && npm run typecheck:tests` 0；`node --test src/schema/registry.test.ts src/schema/manifest-schema.test.ts src/core/backup-plan.test.ts src/market/market.test.ts src/client/common/section-labels.test.ts` 0 |
| S1 | 覆盖地图 + 报告类型：根表 + 非文件类落点表 + 跳过表（含 `other-profile` 载体）+ `classifyPath()` + `AuditReport` 类型与其形状夹具 | `src/schema/coverage-map.ts`、`src/schema/coverage-map.test.ts`、`src/schema/audit-report.ts`、`src/schema/audit-report.test.ts` | S0 | 3.5h | `node --test src/schema/coverage-map.test.ts src/schema/audit-report.test.ts` 0，含「每分区有映射」「`.env`→unknown」「`profiles/x`→skipped/other-profile」；类型层不导入 `src/core/**` |
| S2 | 体检引擎：`AuditFs`（fs **+ 可注入 clock/条目计数**）+ `runCoverageAudit()` + 预算三档 + TTL 缓存 + 「零字节读」「budget 触顶逐条」断言 | `src/core/coverage-audit.ts`、`src/core/coverage-audit.test.ts` | S1 | 4.5h | `node --test src/core/coverage-audit.test.ts` 0，含四桶/`partialReason`/`totals.unscanned`（注入 `now()` 使第 3 次调用超 30 s）/`readFile` spy 为 0/缓存命中 |
| S3 | extras 适配器：单元枚举（排除 profiles）、includeItems、原样字节、链接写 `extras/symlinks.json`、预算对齐、`extrasSkipped` 产出；**写侧体积复核**改 `src/utils/zip.ts` | `src/adapters/extras.ts`、`src/adapters/extras.test.ts`、`src/adapters/index.ts`、`src/utils/zip.ts`、`src/utils/zip.test.ts` | S1,S2 | 6h | `node --test src/adapters/extras.test.ts src/utils/zip.test.ts` 0，含「>100 MiB 单文件进 skipped」「压缩比超 200 的单元落 `extrasSkipped` 且包仍可 `parseZip` 读回」「manifest 含 extrasSkipped 时 `validateManifest` 通过」「适配器在 `createAdapters()` 末位」 |
| S4 | 写入安全 + 缺口接线：`isPathSafe` 复用与四类拒绝、`ExtrasIoPort`（含失败注入）、原子写与 `planId` TTL/指纹、`collectMigrationGaps()`、analyzer 挂 `gaps/skippedExisting`、跨分区同路径、导出/导入互斥判锁、缓存失效两处 | `src/utils/paths.ts`、`src/utils/paths.test.ts`、`src/security/security.test.ts`、`src/core/migration-gaps.ts`、`src/core/migration-gaps.test.ts`、`src/core/analyzer.ts`、`src/core/types.ts`、`src/core/import-gaps.test.ts`、`src/core/export-import-lock.test.ts`、`src/core/exporter.ts`、`src/routes/prefs.ts` | S0 | 7h | `node --test src/utils/paths.test.ts src/security/security.test.ts src/core/migration-gaps.test.ts src/core/import-gaps.test.ts src/core/export-import-lock.test.ts` 0 |
| S5 | 端点 + 计数同步（6 个位置逐项）+ **版本四处同步（`package.json`/`package-lock.json`/`PLUGIN_VERSION`/`compat-matrix.md`）**；两层断言：core 判锁（S4 覆盖）+ 本条断 HTTP 形状（`/export` 与 `/export-preview` 在 `src/index.ts` 的 7 条里） | `src/routes/audit.ts`、`src/routes/audit.test.ts`、`src/routes/import.ts`、`src/routes/index.ts`、`src/routes/kit.ts`、`src/index.ts`、`package.json`、`package-lock.json`、`docs/contracts/compat-matrix.md`、`AGENTS.md`、`docs/overview.md`、`tests/route/route-parity.test.ts` | S2 | 4.5h | `node --test src/routes/audit.test.ts` 0；`node --test tests/route/route-parity.test.ts` 0；`node --test tests/packaging-contract.test.ts` 0；`node scripts/check-doc-versions.mjs` 0 |
| S6 | CLI：`dcm audit`（`--json/--deep/--out/--absolute/--compare`）、flag 白名单、help 三列、`backup --sections extras` **明确拒绝并给可执行提示**（`OFFLINE_EXCLUDED_SECTIONS`）、命令级正反守卫、README 离线 CLI 章节 | `src/cli/index.ts`、`src/cli/help.ts`、`src/cli/audit.test.ts`、`src/cli/index-guards.test.ts`、`tests/cli/help.test.ts`、`README.md` | S2,S5 | 5.5h | `node --test src/cli/audit.test.ts src/cli/index-guards.test.ts` 0；`node --test tests/cli/help.test.ts` 0；`grep -q "dcm audit" README.md` 且 `grep -q "\-\-sections extras" README.md` 均 0 |
| S7 | 客户端 API + 视图模型（三计数、空态） | `src/client/api.ts`、`src/client/common/routes.ts`、`src/client/common/client-route-parity.test.ts`、`src/ui/coverage-audit-view.ts`、`src/ui/coverage-audit-view.test.ts` | S0,S5 | 3h | `node --test src/client/common/client-route-parity.test.ts src/ui/coverage-audit-view.test.ts` 0 |
| S8 | 诊断卡 + 跨页带入（内存态） | `src/client/recovery/CoverageAuditCard.tsx`、`src/client/recovery/RecoveryPanel.tsx`、`src/client/config-manager.module.css`、`src/client/run-store.ts`、`src/client/run-store.test.ts` | S7 | 4h | `node --test src/client/run-store.test.ts` 0；`npm run build` 0 |
| S9 | 导出/导入界面：预勾选中、冲突、结果页缺口（`ReportView` 只加可选 props） | `src/client/export/ExportView.tsx`、`src/client/import/ImportWizardView.tsx`、`src/client/import/import-wizard-steps.tsx`、`src/client/common/ReportView.tsx` | S8 | 3h | `npm run build` 0；`node --test src/client/bundle-selfcontained.test.ts` 0（build 后） |
| S10 | 契约与文档：bundle 格式两节、已知限制、分区口径、审查记录 | `docs/contracts/bundle-format-v1.md`、`docs/known-issues/known-limits.md`、`DEVELOPERS.md`、`docs/plans/2026-11-24-migration-extras.md` | S3,S4,S5 | 1.5h | `grep -q "extras/" docs/contracts/bundle-format-v1.md` 0 且 `grep -q "report/audit.json" docs/contracts/bundle-format-v1.md` 0 且 `grep -q "extrasSkipped" docs/contracts/bundle-manifest.schema.json` 0 |
| S11 | 往返 conformance：GUI/CLI 清单一致、未知分区只告警、越界路径被拒 | `tests/conformance/extras-roundtrip.test.ts` | S3,S4,S6 | 3h | `node --test tests/conformance/extras-roundtrip.test.ts` 0 |
| S12 | 批量确认排除：`ConflictCollector.resolveAll()` 跳过 `severity:'error'` 项 | `src/ui/conflict-view.ts`、`src/ui/conflict-view.test.ts` | S4 | 1.5h | `node --test src/ui/conflict-view.test.ts` 0，含「error 项不在批量集合」与「非 error 项仍在」两断言 |

互斥已逐文件核对：共享文件集中在 S0/S1，`src/index.ts` 归 S5（含版本四处），S5 一次性完成计数变更（无中间红）。

## 5. extras 分区元数据（S0 逐字段落地）

| 字段 | 取值 | 理由 |
|---|---|---|
| `id` / `displayName` | `extras` / 附加文件 | — |
| `group` | 与 `pluginFiles` 同组 | 文件类 |
| `payload` | `{ kind: 'files', filePrefix: 'extras/' }` | 注册表真实分支（`section-registry.ts:109`）；`SECTION_FILE_PREFIXES` 由此派生 |
| `dataVersion` | `SECTION_DATA_VERSION` | 由注册表统一 |
| `applyOrder` | **19** | 新增即末位：既满足「连续且从 1 起」，又让写回与文本扫描位于最后 |
| `riskTier` | `high` | 目标路径不确定 |
| `portability` | `deviceSpecific` | 绝对路径/机器相关 |
| `syncOptIn` | `'off'` | 不同步 |
| `defaultIncluded` | `false` | 显式勾选 |
| `configSnapshot` | `false` | 避免 1 GiB 级数据进快照预算（512 MiB/20k 上限） |

「扫描未归属顶层」不是 payload 语义，由 `src/adapters/extras.ts` 承担；`manifest.extrasSkipped` 与 `extras/symlinks.json` 均为新增、可缺省。

## 6. 交付物与验收标准

- [ ] `npm run typecheck` 退出码 0，无 TS2741/TS2322。
- [ ] `node --test src/schema/registry.test.ts src/schema/manifest-schema.test.ts src/core/backup-plan.test.ts src/market/market.test.ts src/client/common/section-labels.test.ts` 退出码 0（含 `applyOrder` 连续、`x-section-ids` 与副本一致、`HOME_ROOT_SECTIONS` 含 extras）。
- [ ] `node --test src/schema/coverage-map.test.ts` 退出码 0；断言「每分区有映射」「`.env`→unknown」「`profiles/x`→`skipped/other-profile`」。
- [ ] `node --test src/core/coverage-audit.test.ts` 退出码 0；断言四桶、`partial`、第二次调用命中缓存。
- [ ] `node --test src/adapters/extras.test.ts` 退出码 0；断言前缀恒 `extras/`、字节相等、链接只在 `extras/symlinks.json`、`profiles/` 无单元、>`100 MiB` 进 `extrasSkipped`、含该字段的 manifest 通过 `validateManifest`。
- [ ] `node --test src/utils/paths.test.ts src/security/security.test.ts src/core/migration-gaps.test.ts src/core/import-gaps.test.ts` 退出码 0；恶意路径 ≥20 条被拒且既有 Zip Slip 断言不变。
- [ ] `src/core/import-gaps.test.ts` 断言：含 `cordis.patch.yml` 的 extras 计划项 `severity === 'error'` 且同时产出一条 `partialCoverage` 缺口；`extrasSkipped` 非空时结果 `gaps` 含对应条目。
- [ ] `node --test src/ui/conflict-view.test.ts` 退出码 0；批量集合不含 `severity:'error'` 项。
- [ ] `node --test src/core/backup-plan.test.ts` 退出码 0；`--sections extras` 返回可执行提示而非 `unknownSections` 硬失败（extras 在 `OFFLINE_EXCLUDED_SECTIONS`）。
- [ ] `src/core/import-gaps.test.ts`（S4 拥有）断言：导出成功与 `executeImportPlan` 成功后缓存各失效一次（调用计数，不用时间猜）；该断言不进 S2 的测试文件。
- [ ] `node --test src/routes/audit.test.ts` 与 `node --test tests/route/route-parity.test.ts` 退出码 0（计数 83）。
- [ ] `node --test src/cli/audit.test.ts src/cli/index-guards.test.ts` 与 `node --test tests/cli/help.test.ts` 退出码 0；`--compare` 输出含 `added`/`missing`/`resized`。
- [ ] `node --test src/ui/coverage-audit-view.test.ts` 退出码 0；断言「带走 N / 超限 K / 已存在 M」三计数与缺口为空时不渲染区块。
- [ ] `node --test src/client/run-store.test.ts` 退出码 0；`pendingExportItems` 不在 `toPersistedState()` 输出中。
- [ ] `npm run build` 退出码 0；随后 `node --test src/client/bundle-selfcontained.test.ts` 退出码 0。
- [ ] `node --test tests/conformance/extras-roundtrip.test.ts` 退出码 0；GUI/CLI 清单逐字相同；**互操作三段**（§3g）：① 合成未知 id `x-future-section` ⇒ 只产 `import.unsupportedSections` warning 且其余分区照常应用；② extras 条目被旧式分析读到 ⇒ 零计划项零告警；③ 新版读无 extras 键的旧包 ⇒ `warnings` 为空。
- [ ] `node --test tests/i18n-hardcoded-guard.test.ts` 退出码 0。
- [ ] `npm test` 退出码 0；`npm run smoke` 退出码 0。

组件层不新增渲染测试设施（仓库无 `.test.tsx`/jsdom）；界面以视图模型单测 + build + smoke 手工冒烟为准，S9 报告须注明此限制。

## 7. 风险与应对

| 风险 | 触发条件 | 应对 |
|---|---|---|
| R1 包超 ZIP 读侧上限 | 预览显示总 > 500 MiB 或单文件 > 100 MiB | 进 `extrasSkipped` 并计数；断言上线文案含「超限」；不「报码后照导出」 |
| R2 覆盖用户数据 | 计划出现同名路径 | 默认 `skipExisting`；`BOOT_CRITICAL_RELS` 升 error 且批量集合排除；导入前强制快照 |
| R3 分区强制点漏改 | typecheck TS2741/TS2322，或启动抛 `fileSectionBaseMissing` | 按 §2 清单逐项核对；S0 验收含 5 个测试文件 |
| R4 `ReportView` 波及同步页 | `npm test` 里 sync 用例失败或同步页异常 | 只加可选 props，默认分支原样；失败即改在新组件内渲染并撤回 |
| R5 体检慢/过期值 | `/coverage-audit` 超过 §3h 的 `maxMs`（30 s），或导出后仍读到旧值 | D11 缓存 + 三处失效；断言用调用计数 |
| R6 跨分区同路径双写 | 同一目标同时被 extras 与 plugins 命中 | 计划生成期判定并升冲突；不靠相位顺序兜底 |
| R7 CLI 与 GUI 漂移 | `extras-roundtrip` 报清单不一致 | 共用 `coverage-map` 与同一 walker |
| R8 市场包夹带未归类数据 | `BANNED_MARKET_SECTIONS` 未含 extras | S0 追加 + `market.test.ts` 断言 |

## 8. 审查记录

- Round 1（redteam）：20 条（P0 6 / P1 9 / P2 5），全部 accept。
- Round 2（redteam）：10 条（P0 2 / P1 4 / P2 4），全部 accept；上一轮 20/20 判定 RESOLVED。
- Round 3（redteam）：RT2 10 条中 8 条 RESOLVED，2 条 STILL-OPEN（RT2-5 批量确认落点、RT2-6 缓存失效断言归属）；本轮新出 3 条（RT3-1 P1 / RT3-2 P2 / RT3-3 P2），全部 accept。
- ~~第 3 轮后已按轮次上限停止复查~~（**作废**：用户追加 9 轮，R4–R15 已逐轮复查，见 §8 账本表）。
- 待用户确认（不阻塞）：D8 把「全部带走」限定为「ZIP 可读回上限内 + 超限项显式计数」；若要求真正无上限，另立分包导出（+3 天）。
- 待用户确认（不阻塞）：**ESC-2 `profiles/` 整棵不进单元**。默认只做「报告 + 结果页列出 profile 内未搬文件清单（仅路径/体积，按 profile 分组）」；替代方案是按白名单子路径带出（如 `profiles/<p>/cordis.patch.yml`、`profiles/<p>/package.json`，排除 `node_modules`/`.tmp`/`.scratch`/缓存），代价是目标机 profile 结构可能被半覆盖。

## §3b 第 4 轮新增约束（RT4-n 的落点与验收）

| 约束 | 归属步骤 | 验收（可运行） |
|---|---|---|
| 包内元数据**按固定相对路径**识别（`extras/symlinks.json`、`extras/excluded.json`、`report/audit.json`），不按 basename；同名用户文件不被遮蔽 | S1 常量；S3 注入 entries 时不经单元；S4 按常量剔除 id | `node --test src/adapters/extras.test.ts` 断言：导出条目里**有** `extras/symlinks.json` 但**无**对应单元；`node --test src/core/import-gaps.test.ts` 断言：导入后目标机无 `extras/symlinks.json`，且计划项不含它；顶层用户文件 `symlinks.json` 仍作为普通单元出现 |
| `--compare` 增 `changed` 桶（尺寸同、内容不同） | S2 只在 extras 侧复用导出 checksums；S6 `--deep` 用 `--deep` 才读内容算摘要 | `node --test src/cli/audit.test.ts` 断言：`--deep` 下同尺寸不同内容进 `changed`；无 `--deep` 时进 `contentUnverified` 而非 `changed` |
| 结构化分区覆盖不到的**同源内容**也要可解释：`settings.yaml` 的注释/未注册 namespace/`!!js` 块、`cordis.patch.yml` 的裸 `!!js` 由 `plugins` 只搬 patch 行 | S1 地图标 `partiallyCoveredBy`；S4 每个文件一条 `partialCoverage` 缺口 | `node --test src/schema/coverage-map.test.ts` 断言：`settings.yaml` → `covered` 且带 `partiallyCoveredBy:'settings'`；`node --test src/core/import-gaps.test.ts` 断言：包内含 `cordis.patch.yml` 时产出 `partialCoverage` 缺口且 `severity==='error'`（不自动覆盖、但在界面上给「原样搬 / 跳过」逐条选择） |
| 体检端点有界：预算取 §3h 的常量（`maxMs 30_000 / maxEntries 200_000 / maxDepth 8`），触顶 `partial:true` + `partialReason` + `audit-budget` + `totals.unscanned` | S2 引擎；S5 端点 | `node --test src/routes/audit.test.ts` 断言：注入慢 fs 桩后端点在有界时间返回 `partial:true`，不挂住 |
| 10k 条目：**同一 path 分页**（`GET /coverage-audit` 与 `POST /coverage-audit` 用同一 path 的 method 分发，满足 D7 单路由）；`POST /api/dsh-config-manager/plan` 返回摘要 + 首页（`limit=200`），逐条裁决按 `offset` 续取 | S5 端点；S7 视图模型；S9 界面 | `node --test src/core/import-gaps.test.ts` 断言：10k 计划首屏响应 < 2 MiB 且 `nextOffset` 正确（**不写 `src/routes/import.test.ts`，该文件不存在**）；`node --test src/ui/coverage-audit-view.test.ts` 断言：摘要行 ≤ 200 且含「已折叠 N 项」 |
| 「已复制但未生效」独立一类：`needsInstall`（命中 `plugins/` 等已知需安装目录） | S4 缺口；S9 结果页 | `node --test src/core/import-gaps.test.ts` 断言：含 `plugins/` 单元的包产出一条 `needsInstall` 而非「成功且零告警」 |
| 「已存在（skipExisting）」进缺口清单，逐条带 `path` + 目标机 `sizeBytes`/`mtimeMs`（体检不读字节，见 §3l「`--deep`」） | S4 缺口；S9 结果页 | `node --test src/core/import-gaps.test.ts` 断言：目标机已存在 3 个文件时产出 3 条 `existingTarget` 缺口，不是只有一个计数 |
| `report/audit.json` 在 `buildChecksums()` 之前入包 | S2 产出；S3 打包顺序 | `node --test src/core/import-gaps.test.ts` 断言：`analyzeImport()` 返回的 `unverifiedEntries.length === 0`（该字段在 `src/core/analyzer.ts:334` 构造，断言必须在 core 层） |
| `FILE_BASES.extras = ''` + `HOME_ROOT_SECTIONS` 加 extras | S0 | `node --test src/core/backup-plan.test.ts` 断言：extras 目标解析为 `${homeDir}/<rel>` |

## §3c 第 5 轮结构性裁决（覆盖 S 表依赖列与版本/界面缺口）

**依赖列更正**（S 表原值不足，按此表执行）：S4 追加 `S1`、S6 追加 `S1`、S9 追加 `S4`、S10 追加 `S6`、S8 追加 `S5`（对账复用同一 path 的 POST）。其余依赖不变。

**版本 = MINOR**（新增公开分区 + 公开路由方法 + 公开 CLI 命令 = 兼容新增，依据 `docs/contracts/compat-matrix.md:346` 规则 M7；M5 不触发的原因见 §3g）。四处同步**由 S5 拥有并验收**：`package.json.version` ≡ `src/index.ts` 的 `PLUGIN_VERSION` ≡ `package-lock.json` 根 `version` 与 `packages[""].version` ≡ `docs/contracts/compat-matrix.md` 顶部声明行；前三处由 `tests/packaging-contract.test.ts` 的 V-1 钉住，声明行由 `scripts/check-doc-versions.mjs` 钉住。S5 作用域已含这四个文件。

**目标机对账进界面**（§3l C1 的降级取舍：**不做双文件选择器**，`POST` 分页只服务导入向导的冲突表）：`/coverage-audit` 单 path 双方法——`GET` 出本机体检，`POST { mode:'compare', a, b }` 吃两份 `report/audit.json` 文本返回 `added/missing/resized/changed/contentUnverified`；GUI 的 compare 入口只解析自身体检摘要（单机自查），跨机差异由 CLI `dcm audit --compare` 承担。S8 作用域含该卡与视图模型，验收见 §3l C1 三条断言。

**i18n 键归属清单**（新增键必须 zh/en 双写，zh 逐字保留）：

| 文案 | 目录 | 键 |
|---|---|---|
| 体检卡标题/四桶/`partial` 提示 | 客户端 | `coverageAudit.title`、`.covered`、`.skipped`、`.unknown`、`.partial`、`.budget` |
| 超限/已存在/未生效/部分覆盖四类缺口 | 客户端 | `importGaps.limitExceeded`、`.existingTarget`、`.needsInstall`、`.partialCoverage` |
| 逐条选择（原样搬 / 跳过） | 客户端 | `importGaps.choice.copy`、`.choice.skip` |
| 对账差异四桶 | 客户端 | `coverageAudit.compare.added`、`.missing`、`.resized`、`.changed` |
| 引擎侧错误码文案（`audit-budget`、`audit-unreadable`、`extras-limit`） | engine（`engineMsg`） | 追加到 `src/ui/i18n.ts` 的 `UiTextKey` |

验收：`node --test tests/i18n-hardcoded-guard.test.ts` 退出码 0；`src/client/common/composition-summary.test.ts` 的键集合相等断言保持绿（en 由 `Record<keyof typeof zh, string>` 兜住）。

## §3d 第 6 轮修正（实现口径，优先级最高；与前文冲突时以本节为准）

1. **端点名纠正**：真实存在的是 `POST /api/dsh-config-manager/plan`（声明在 `src/index.ts:280` 的 7 条窗口守卫路由之一，body `{ zipPath, decisions }`，见 `src/client/api.ts:16`）。计划里所有 `/import-plan` 一律读作该端点；分页参数 `offset/limit` 加在 **body**，不新增路由，82→83 的计数只来自 `/coverage-audit`。验收不写 `src/routes/import.test.ts`（该文件不存在），改在 S4 拥有的 `src/core/import-gaps.test.ts` 断言 `analyzeImport()` 支持 `offset/limit` 且 `nextOffset` 正确。
2. **「可选原样搬」必须建模为 `kind:'Conflict'`**，带 `conflict.resolution`（缺省未裁决）。依据：`src/core/backup.ts:58-69` 的 `planItemWritesTarget()` 只看 `kind` 与 `conflict.resolution`，**不看 `severity`**；`kind:'Error'` 表示永不写。断言两条：`resolution==='useImported'` ⇒ 目标文件字节被写；未裁决 ⇒ 目标零变化。
3. **分页稳定性**：服务端按 `(zipPath, decisions)` 缓存最近一次 `analyzeImport` 结果并回传 `planId`，`offset` 只切已算好的 items。断言：第 2 页与第 1 页同一 `itemId` 的 conflict 状态一致；10k 条目整轮分页只触发 **1 次** `analyzeImport`。
4. **POST 边界**：`POST /coverage-audit` 的 body ≤ 64 MiB（复用 `src/utils/json.ts:10` 的 `DEFAULT_MAX_JSON_BYTES`）、条目 ≤ 50k，超限返回 `audit-too-large`；该分支**不写盘、不过 mutation gate**。D7 表述统一为「1 个 path、`GET`+`POST` 两个方法」。
5. **依赖再补**：S5←S1（compare 用 `parseAuditReport()`）；S9 拥有 `src/client/import/ImportWizardView.tsx`、`src/client/import/import-wizard-steps.tsx`、`src/client/api.ts`（分页 UI 与跨页裁决状态此前无人拥有）。
6. **版本四条命令归 S5**（不在 S0）：`node --test tests/packaging-contract.test.ts`、`node scripts/check-doc-versions.mjs`；`docs/contracts/bundle-manifest.schema.json` 里「17 个分区」的描述改为「由 `SECTION_IDS` 派生」，该文件进 S0 作用域。
7. **`--compare` 四桶**：§6 里旧的 `added/missing/resized` 三桶表述作废，一律为四桶（含 `changed`）。
8. **压缩预算有断言**（RT4-2 收口）：用 250 MiB 不可压缩内容跑导出→导入闭环，断言导出侧要么拒绝要么写入 `extrasSkipped`，且导入侧不抛 `utils.zip.compressedTotalExceeded`；另断言单文件压缩比 > 200 走同一条路径。
9. **`coverage` 字段是「部分覆盖」的唯一表达**（RT4-3 收口）：`class` 闭集仍是 `covered|skipped|unknown`，部分覆盖用 `entries[].coverage:'partial'` + `coveredBy/partiallyCoveredBy`；任何下游不得把 `class==='covered'` 直接当「已完整迁移」。

## §3e 第 7 轮修正（安全边界与不可逆写入；与 §3d 同级，冲突以本节为准）

| 约束 | 落点 | 验收（可运行） |
|---|---|---|
| **敏感文件不得「原样搬」**：收集与写回各调一次 `isSensitiveFileName()`（`src/core/backup-plan.ts:111-127`：`.credentials.yaml/.yml/.json`、`.env*`、`secrets.yaml/.yml`；`.pem/.key/.p12/.pfx/.keystore`），命中标 `skipCode:'sensitive'` | S2 收集、S4 写回（两侧独立，ZIP 不可信） | `node --test src/core/import-gaps.test.ts` 断言：包内 `.credentials.yaml` 被拒且计划项 `skipCode==='sensitive'`，目标机该文件零变化 |
| **可执行面二次确认**：`cordis.patch.yml` 的 `!!js` 表达式（`src/utils/patch-yaml.ts:7-8`）、`.env` 的 `NODE_OPTIONS`/`NODE_PATH`/`PATH`、`plugins/*/package.json` 的 `scripts` 归为 `executableSurface`，原样搬须二次确认，文案注明「会在目标机下次启动/安装时执行」 | S1 常量、S4 判定、S9 文案 | `node --test src/core/import-gaps.test.ts` 断言：含 `!!js` 的 patch 文件产出一条 `executableSurface` 且默认不写 |
| **路径围栏四类拒绝**：段含 `:`（ADS）、Windows 保留名（含带扩展名形态）、段尾空格或点、8.3 短名；写回前对最终绝对路径再 `isPathInside(abs, homeDir)`（`src/utils/paths.ts:33-42` 现有六条不够） | S4（GUI 与 CLI 同一条） | `node --test src/utils/paths.test.ts` 断言：`a:b`、`CON`、`con.txt`、`x. `、`X~1` 五类全部拒绝；`isPathInside` 在 realpath 两侧各自解析 |
| **写侧失败四码**：`EACCES`/`EPERM`/`EBUSY`/`EROFS` 各有文案键；单条失败不中断整批，结果页逐条列出，终态不得「成功且零告警」 | S4 引擎、S9 结果页 | `node --test src/core/import-gaps.test.ts` 断言：只读目标产出一条 `writeDenied` 且其余项仍写入 |
| **extras 专有高风险表（追加，不替代 `BOOT_CRITICAL_RELS`）**：`.env*`、`.npmrc`、`*.pem/.key/.keystore`、`cordis.patch.yml` 及 `profiles/*/cordis.patch.yml`、`plugins/*/package.json`（含 `scripts`）、`*.bat/.cmd/.ps1/.exe` | S1 常量、S4 判定 | `node --test src/schema/coverage-map.test.ts` 断言：`.npmrc` 与 `profiles/x/cordis.patch.yml` 均在表内；`src/core/boot-paths.ts:13-19` 的 5 项仍在判据里 |
| **撤销可断言**：导入后回滚，本次新建的 extras 文件必须消失、被覆盖的原文件字节还原（复用 `src/core/rollback.ts:94-108` 的 `!entry.existed` 分支） | S4 journal 记录、S11 conformance | `node --test tests/conformance/extras-roundtrip.test.ts` 断言：导入 → 回滚 → 新建文件数与字节全部复原 |
| **S1 作用域纠正**（收口 RT4-10）：`src/schema/coverage-map.ts`、`src/schema/coverage-map.test.ts`、**`src/schema/audit-report.ts`**、**`src/schema/audit-report.test.ts`**；验收跑这两条测试 | S1 | `node --test src/schema/audit-report.test.ts` 退出码 0（形状校验 + 拒绝码） |

## §3f 第 8 轮修正（失败/中断/幂等/并发；与 §3d/§3e 同级）

| 约束 | 落点 | 验收（可运行） |
|---|---|---|
| **崩溃与断电**：extras 半写 + journal 非终态 ⇒ 进 `RECOVERY_REQUIRED` + SAFE MODE（`src/core/transaction-coordinator.ts:282` 既定语义），界面给可执行恢复入口；半截文件由快照回滚清理，并写进恢复台文案 | S4 journal、S8 卡片 | `node --test tests/conformance/extras-roundtrip.test.ts` 断言：写第 2 个文件时 kill → 目标机进入 `RECOVERY_REQUIRED`，恢复后台账里出现该 journal |
| **幂等拆分**：`existingTarget` 分两态——`size+mtimeMs` 相同 ⇒ 静默 Skip（`sameContent` 仅在 `--deep` 下由摘要确认）；不同 ⇒ `kind:'Conflict'`，可逐条选「用包内版本覆盖」 | S4 判定 | `node --test src/core/import-gaps.test.ts` 断言：同内容 → Skip 且零写；不同内容 → Conflict；**失败后重跑同一包能补齐** |
| **取消两分支**：`cancel=rollback` ⇒ 本次新建 extras 全删；`cancel=keep` ⇒ 结果页逐条列「已写 N/M、半截 K 条」，终态 `ok:false` + `keptPartial:true` | S4、S9 | `node --test src/core/import-gaps.test.ts` 断言两条分支（复用 `src/core/analyzer.ts:1087-1108`、`src/core/types.ts:1096-1102` 的既有字段） |
| ~~导出与导入互斥~~ | 已被 §3g（一律 409 不排队）与 §3i（两层断言）取代 | — | — |
| ~~原子写~~ | 已被 §3g（`ExtrasIoPort` 注入）与 §3i（真实 tmpdir）取代 | — | — |
| **planId 防 TOCTOU**：TTL + 锁内重比目标机指纹；不符返回 `plan-stale` 并强制重算 | S4 缓存 | `node --test src/core/import-gaps.test.ts` 断言：预览后外部创建同名文件 → 执行返回 `plan-stale` 且不覆盖 |

## §3g 第 9 轮修正（契约/版本/文档 + §3f 未收口的 4 条）

**故障注入 seam（收口 RT8-1/RT8-5 的可测性）**：仓库没有现成注入钩子。S3/S4 各加一个仅测试用的端口——`ExtrasIoPort { writeFile, rename, fsync }`，测试桩可在第 N 字节抛 `ENOSPC`/`EIO` 或直接中止；生产实现直通。断言用桩，不靠真 kill。

| 约束 | 落点 | 验收（可运行） |
|---|---|---|
| 崩溃恢复的「清理半截文件」可断言：journal 非终态 ⇒ `RECOVERY_REQUIRED` + SAFE MODE；恢复台列出该 journal 与半截路径；清理动作只由快照回滚或显式恢复执行 | S4（journal + 恢复台文案）、S8 | `node --test tests/conformance/extras-roundtrip.test.ts` 断言：桩在第 2 个文件写入时抛错 → 状态 `RECOVERY_REQUIRED`，恢复后台账含该 journal，且恢复执行后半截文件消失 |
| 导出/导入互斥**只取一种行为**：导入持锁期 `/export` 与 `/export-preview` 一律 409 `import-in-progress`（不排队） | S4 锁、S5（`src/index.ts` 7 条之一） | `node --test src/core/export-import-lock.test.ts` 断言：持锁时两个入口都 409；释放后 200 |
| `planId` TTL **120s**；`/execute` 在锁内重比目标机指纹，不符返回 `plan-stale`；`src/routes/import.ts` 与 `src/index.ts` 进 S5 作用域 | S4 缓存、S5 端点 | `node --test src/core/import-gaps.test.ts` 断言：过期或指纹变化 → `plan-stale`，零写入 |
| 原子写：`applyItem` 走 `ExtrasIoPort` 的 temp+fsync+rename，rename 前不碰既有文件 | S3 | `node --test src/adapters/extras.test.ts` 断言：桩在第 N 字节失败 → 目标文件不存在或完整（长度+hash 对得上），无 `.tmp` 残留 |
| **互操作两半**（替代 L148 的旧断言）：① 合成未知 id `x-future-section` ⇒ 只产 `import.unsupportedSections` warning，其余分区照常应用；② extras 包被旧式分析读到时零计划项零告警；③ 新版读无 extras 的旧包 ⇒ `warnings` 为空 | S11 conformance | `node --test tests/conformance/extras-roundtrip.test.ts` 三条断言 |
| **MINOR 判定落依据**：引用 `docs/contracts/compat-matrix.md:346` 规则 M7（插件自身新增分区/UI tab = minor）与 `:330-333` M5 不触发的原因（未知分区仅 warning、未知条目静默忽略，实测口径写进契约文档） | S10 | `grep -q "M7" docs/contracts/bundle-format-v1.md` 退出码 0 |
| **修契约文档自身的版本行**：`docs/contracts/bundle-format-v1.md:9` 的「适用版本：`…@0.1.85`」改成「适用插件版本：`<当前版本>`」，并让 `scripts/check-doc-versions.mjs` 覆盖「适用版本」写法 | S10（脚本改动同属 S10） | `node scripts/check-doc-versions.mjs` 退出码 0；把版本行改错后该命令必须非 0（自测一次） |
| **新公开资产的出口**：`parseAuditReport()` 与报告类型从 `src/core/index.ts` 导出；`docs/contracts/headless-consumption.md` 的导出位表与 `docs/contracts/README.md` 索引同步 | S10 | `node -e "import('./lib/index.js').then(m=>process.exit(String(typeof m.parseAuditReport)!=='function'?1:0))"` 退出码 0（构建后） |
| **CLI 对外叙述**：README 的离线 CLI 章节进 S6 作用域，补 `dcm audit` 与 `--sections extras` 的拒绝说明；计划显式写明「contracts/ 无 CLI 命令表，故不进 contracts」 | S6 | `grep -q "audit" README.md` 且 `grep -q "extras" README.md` 退出码 0 |
| **加规则走证据流程**：新增判据（extras 只保证文件到达、不保证生效；新增分区必须同步 registry 头注释清单）先写 `docs/evidence/` 对应域，再在 `AGENTS.md`「技术限制」补一行 + 计数叙述同步 | S10 | `node scripts/check-agents-budget.mjs` 退出码 0；`grep -c "^## 技术限制" AGENTS.md` 仍为 1 |

## §3h 第 10 轮修正（性能/规模/内存/缓存）

| 约束 | 落点 | 验收（可运行） |
|---|---|---|
| **触顶要逐条表达**：预算改为 `maxMs 30_000` / `maxEntries 200_000` / `maxDepth 8`（依据：`src/client/home/HomePanel.tsx:259-261` 实测导出预览 12–30 s 遍历全部默认分区）；触顶后 `totals.unscanned` 列出未扫目录 + `partialReason:'budget'`，不得只给一句 `partial:true` | S2 引擎、S1 类型 | `node --test src/schema/audit-report.test.ts` 断言：桩 fs 在第 N 条抛 `audit-budget` 时 `totals.unscanned` 非空且含目录名 |
| **体检不读字节**：条目 digest 只在 extras 侧由导出/写回时复用（`src/utils/hashing.ts:12-18` 的 `buildChecksums` 只算传入字节）；体检阶段只记 `mtime+size`；`--compare` 对「同尺寸」默认标 `contentUnverified`，只有 `--deep` 才读内容算出 `changed` | S2、S6 | `node --test src/schema/audit-report.test.ts` 断言：体检在桩 fs 上零 `readFile` 调用（spy 计数 0） |
| **内存上限写死**：extras 走内存路径时总量 ≤ **100 MiB**、单文件 ≤ **50 MiB**；超限条目落 `skipCode:'too-large'` 并计数，绝不静默丢；导出后按 `process.memoryUsage().heapUsed` 断言峰值 | S3、D8 修订 | `node --test src/adapters/extras.test.ts` 断言：101 MiB 输入 → 有 `too-large` 计数且堆峰值 < 600 MiB |
| **写侧体积复核**：`src/utils/zip.ts` 与其测试进 S3 作用域；写完复核 `compressedBytes` 与 `maxRatio 200`，超限则剔除该单元、写 `extrasSkipped`，包仍可交付 | S3 | `node --test src/utils/zip.test.ts` 断言：高压缩比输入产出 `extrasSkipped` 且 zip 可被 `parseZip` 读回 |
| **清单分页渲染**（仓库无虚拟滚动，236 文件 grep 0 命中）：未归属清单与 `existingTarget` 每页 200 条、服务端 `offset` 续取；首屏渲染行数 ≤ 250 | S7、S9 | 组件测试断言：首次渲染 `rows.length <= 250`；`node --test src/ui/coverage-audit-view.test.ts` 覆盖分页切片 |
| **大 plan 不落 sessionStorage**：`toPersistedState()` 只留 `planId` + 三计数；10k items 时持久化载荷 < 32 KB（依据 `src/client/run-store.ts:1399-1403` 的整份序列化开销） | S8 | `node --test src/client/run-store.test.ts` 断言：注入 10k items 后持久化字符串长度 < 32768 |

## §3i 第 11 轮修正（验收可运行性；**凡是跑不出来的断言一律改掉或删掉**）

| 约束 | 落点 | 验收（可运行） |
|---|---|---|
| **不做渲染测试**：仓库无 `.test.tsx`/jsdom（`src/**/*.test.tsx` 0 命中），「首屏行数」断言改到视图模型——`src/ui/coverage-audit-view.ts` 导出 `pageRows(total, offset, size)` 切片函数 | S7 | `node --test src/ui/coverage-audit-view.test.ts` 断言：`pageRows(10_000, 0, 200).length === 200`、`pageRows(10_000, 9_900, 200).length === 100` |
| **分层断言**：锁判定在 core（`src/core/export-import-lock.test.ts`），HTTP 形状在 S5（`/export`、`/export-preview` 属 `src/index.ts` 7 条）；S4 落点补 `src/core/export-import-lock.test.ts`，S5 落点补 `src/routes/import.ts` | S4、S5 | 两条命令分别 0（见 §4 表内验收） |
| **内存断言换判据**：不用 `heapUsed`（`Uint8Array` 计入 external/RSS，见 `docs/evidence/recovery-console.md:616-617`；`lib/utils/env-lock.js:235` 写明 rss 抖动）；改断 `sum(files[].byteLength) === 期望`、`files.length`，并加引擎内部在堆字节计数上限 | S3 | `node --test src/adapters/extras.test.ts` 断言：101 MiB 输入时 `sum(byteLength) <= 100 MiB` 且 `inFlightBytes <= 20 MiB` |
| **读侧端口带时钟**：`AuditFs` 含 `readFile/stat/readdir` + `now()` + `entryCounter`；预算由引擎计数与注入时钟触发，不由 fs 抛错 | S2 | `node --test src/core/coverage-audit.test.ts` 断言：注入 `now()` 序列使耗时 > 30 s → `partialReason:'budget'` + `totals.unscanned` 非空 |
| **conformance 用真实 tmpdir**：`fs.mkdtemp(os.tmpdir()/dsh-cm-conformance-)` + `try/finally fs.rm(recursive)`，home 落真实盘；恢复态断言数据结构（journal 台账），不依赖 UI 渲染 | S11 | `node --test tests/conformance/extras-roundtrip.test.ts` 0，且跑完 `os.tmpdir()` 无残留目录 |
| **验证阶梯补 `typecheck:tests`**：`npm run typecheck` 只 include `src/**`（`tsconfig.json:25`），`tests/**` 由 `typecheck:tests`（`tsconfig.tests.json`）覆盖，CI 阶梯已含（`.github/workflows/ci.yml:12`） | §2、S0、S11 | `npm run typecheck && npm run typecheck:tests` 均 0 |
| **先红顺序**（TDD）：先写 S1 类型夹具、S2 预算断言、S3 `zip.test.ts` 新案例并确认 `typecheck:tests` + `node --test` 红，再实现 | §7 | 执行者逐步记录红→绿各一次 |
| **断言去恒真**：README 断言改为「`dcm audit` 段落存在」+「`--sections extras` 拒绝说明存在」（`README.md:295` 已有 `Export extras` 字样，单独 grep `extras` 恒真）；`M7` 断言改为同段含 `M7` 与 `M5` 与「仅 warning」三处 | S6、S10 | `grep -c "M5" docs/contracts/bundle-format-v1.md` ≥ 1 |

## §3j 第 12 轮修正（i18n / UI 闭环 / DESIGN 合规）

**卡片形态改为「不可折叠」**：`DESIGN.md:418-421`（计数与主操作必须留在标题行）+ `:424-425`（固定高度内滚视口的卡不适用折叠容器）⇒ 体检卡**卡头常驻**「未归属 N / 附加文件 M / 已跳过 K」+ 一个主操作（查看清单 / 重新体检），明细区是限高内滚，**整卡不给 `FoldToggle`**。§89 的选用断言作废，改为 S8 源码断言：`recovery-panel-layout.test.ts` 同族写法断言该卡卡头无 `FoldToggle`。若实现者坚持折叠，折叠体只许放「说明与口径」，计数与按钮不得进体。

| 约束 | 落点 | 验收 |
|---|---|---|
| **缺口→动作四列表**（类别 / 文案键 / 动作 id / 终态）：`needsInstall`（去安装说明）、`needsRestart`（重启提示）、`credentials`（重填入口）、`existingTarget`（逐条裁决）、`writeDenied`（重试）、`too-large`/`sensitive`/`budget`（查看原因）、`contentUnverified`（标内容未校验） | S9 结果区、S7 视图模型 | `node --test src/ui/coverage-audit-view.test.ts` 断言：每类映射到唯一 `actionId`；`ReportView` 新增 props 名与顺序写进计划 |
| **四空态各有 CTA**：① 三计数全 0 ⇒「真的没有未归属（已扫 X 条，覆盖 Y%）」+ 重新体检；② `partial` ⇒「只扫了 X/Y，未扫：…」+ 缩小范围重扫；③ 目标机无冲突 ⇒「无冲突，可直接执行」+ 开始导入；④ extras 全跳过 ⇒「N 条因敏感/超限/未裁决未搬」+ 查看原因 | S7、S8、S9 | 同上测试断言四个 `ctaId` 各不相同；文案必须区分「0 = 真没有」与「没扫到」 |
| **二次确认形态**：可执行面（`!!js`/`NODE_OPTIONS`/`scripts`）= `ConfirmDialog`（`src/client/common/ConfirmDialog.tsx:59`）标题「这 N 个文件会在目标机启动/安装时执行」+ 主按钮 `variant="danger"`；逐条采纳 = 行内 `Checkbox`（`ui.tsx:427`），error 项不进批量（S12） | S9、S12 | 组件不测渲染 ⇒ 在视图模型断言「未确认时计划项不写」，`ConfirmDialog` 文案键进字典 |
| **i18n 键覆盖全部码**：`sensitive`/`too-large`/`budget`/`contentUnverified`/`writeDenied`(+`EACCES/EPERM/EBUSY/EROFS`)/`plan-stale`/`import-in-progress`/`audit-too-large`/`audit-unreadable`/`extras-limit` 逐码写归属（客户端 `ConfigManagerKey` 或 engine `UiTextKey`）与落地步骤；engine 侧键与 zh/en 同批进 S0 | §3c 表扩写、S0 | `node --test src/core/engine-locale.test.ts` 0（en 缺失即红）；再加「计划点名的每个码 grep 到字典键」的脚本断言 |
| **窄窗形态**：≤420px 三计数堆叠单列（2×2 或竖排），清单表格横向滚动（`DESIGN.md:1389`）或卡片化；390px 不溢出写成设计记录硬项 | S8、S9 | 自动不了 ⇒ 标 `NOT VERIFIED`，给 390px 截图口径与人工冒烟步骤（同 §152 手工冒烟段） |
| **分页焦点与滚动**：翻页后保持清单容器滚动位置与焦点（复用 `*Scroll` 限高原语，`DESIGN.md` 长列表要求） | S9 | `node --test src/ui/coverage-audit-view.test.ts` 断言 `pageRows` 返回 `{rows, offset, hasPrev, hasNext}`，组件按 offset 复原 |

## §3k 第 13 轮修正（依赖图 / 并行度 / 接口冻结）

### §3k.1 接口冻结（S1 先合入「签名 + 空实现」，其余步骤只读；缺一项即 S1 未完成）

```ts
// src/schema/coverage-map.ts
export type CoverageBucket = 'covered' | 'skipped' | 'unknown' | 'dynamic';
export type SkipCode = 'sensitive' | 'too-large' | 'budget' | 'unreadable' | 'symlink'
  | 'nodeModules' | 'otherProfile' | 'cache' | 'log' | 'tmp' | 'dotGit' | 'envOverride' | 'sameContent';
export interface CoverageEntry { relPath: string; bucket: CoverageBucket; sectionId?: SectionId;
  skipCode?: SkipCode; sizeBytes?: number; mtimeMs?: number; coverage?: 'full' | 'partial'; contentUnverified?: boolean }
export const COVERAGE_ROOTS: Record<SectionId, { roots: string[]; profileScoped?: boolean } | { dynamic: string }>;
export function classifyPath(relPath: string, opts: { otherProfiles: string[] }): { bucket: CoverageBucket; sectionId?: SectionId; skipCode?: SkipCode };

// src/core/coverage-audit.ts  —— 读侧端口同时承载时钟与条目计数
export interface AuditFs { readdir(rel: string): Promise<{ name: string; kind: 'file' | 'dir' | 'symlink' }[]>; stat(rel: string): Promise<{ sizeBytes: number; mtimeMs: number }> }
export interface AuditClock { now(): number }
export interface AuditLimits { maxMs: number; maxEntries: number; maxDepth: number }
export async function runCoverageAudit(fs: AuditFs, clock: AuditClock, limits: AuditLimits,
  opts: { otherProfiles: string[]; includeSessions: boolean }): Promise<AuditReport>;

// src/schema/audit-report.ts
export interface AuditReport { schemaVersion: 1; createdAt: string; home: string; partial: boolean;
  partialReason?: 'budget'; totals: { entries: number; bytes: number; unscanned: string[] };
  buckets: Record<CoverageBucket, number>; sections: Record<SectionId, { covered: boolean; partialCoverage?: boolean }>;
  entries: CoverageEntry[] }
export function parseAuditReport(text: string): { ok: true; report: AuditReport } | { ok: false; code: 'audit-invalid' };

// src/core/extras-io.ts（S3 产出，S4 消费）
export interface ExtrasIoPort { writeFile(absPath: string, bytes: Uint8Array): Promise<void>;
  fsync(absPath: string): Promise<void>; rename(from: string, to: string): Promise<void>; unlink(absPath: string): Promise<void> }
```

### §3k.2 重叠与归属修正
| 修正 | 做法 | 依据 |
|---|---|---|
| `src/index.ts` 双写（RT13-1，P0） | **版本四处同步从 S0 挪进 S5**（S5 已拥有该文件与 parity 测试，且 S5←S2←S1←S0 ⇒ 天然在 S0 之后）；S0 只碰 schema/registry/adapters 登记/夹具/字典，不再碰 `src/index.ts` | 消除唯一无依赖边的同文件双写 |
| S3→S4 契约（RT13-2） | 加依赖 **S4←S3**；`ExtrasIoPort` 落 `src/core/extras-io.ts`（S3 产、S4 消费），`skipCode` 闭集落 S1 | 两者共享适配器契约 |
| 互斥锁实现无主（RT13-3） | **`src/core/export-import-lock.ts` 归 S4**（含测试）；S5 只做 HTTP 接线与端点断言 | 避免「S4 测 S5 的产物」 |
| 字典后置回写（RT13-4 / RT15-3） | **「一次登记齐全」只约束文案键**（`sensitive`/`too-large`/`budget`/`contentUnverified`/`writeDenied`+4 errno/`plan-stale`/`import-in-progress`/`audit-too-large`/`audit-unreadable`/`extras-limit`/`sameContent`/`otherProfile` 的 zh+en 在 S0 一次写齐，后续步骤不得改这两个字典文件）；**枚举成员不受此约束**，`SkipCode` 闭集由 S1 落 `src/schema/coverage-map.ts` 且 §3k.1 是唯一来源（含 `sameContent`/`envOverride`） | 字典单写者，但枚举与文案是两类东西 |
| 脚本与证据无主（RT13-5） | `scripts/check-doc-versions.mjs` 与 `docs/evidence/`（导入域新增一节）归 **S10**；自测用固定坏样本文件 `docs/evidence/fixtures/bad-version-line.md`（S10 造），断言该命令对样本非 0、对真实文件 0 | AGENTS.md 加规则流程 |
| `types.ts` / `api.ts` 字段分界（P2） | `src/core/types.ts`：S0 建 `SectionId` 与 manifest 字段，S4 加 `PlanItem`/`ImportResult` 相关字段（S4←S0 已有边）；`src/client/api.ts`：S7 加 `getCoverageAudit()`，S9 加 `getPlanPage()`/`postPlan()`（S9←S7 已有边） | 同文件按步切分 |

### §3k.3 并行批次与成员（按 `agent-team-delivery` 派 5 人）

| 批 | 成员 | 步骤 | 收口命令 |
|---|---|---|---|
| A | M0（**必须单人**，我或队长） | S0 + S1（含接口冻结） | `npm run typecheck && npm run typecheck:tests && node --test src/schema/*.test.ts src/core/backup-plan.test.ts src/market/market.test.ts` |
| B | M1 读侧 / M2 写侧 | M1：S2→S5；M2：S4（S4←S3 需等 C 线 S3）→S12 | `node --test src/core/coverage-audit.test.ts src/routes/audit.test.ts src/core/import-gaps.test.ts src/core/export-import-lock.test.ts src/ui/conflict-view.test.ts && node --test tests/route/route-parity.test.ts` |
| C | M3 包与 CLI | S3→S11；S6 | `node --test src/adapters/extras.test.ts src/utils/zip.test.ts tests/cli/help.test.ts src/cli/audit.test.ts` |
| D | M4 前端 / M5 文档 | M4：S7→S8→S9；M5：S10（待 B/C 产出后） | `npm run build && node --test src/client/bundle-selfcontained.test.ts tests/conformance/extras-roundtrip.test.ts` + `node --test tests/i18n-hardcoded-guard.test.ts` |

只许单人做：S0、S1（接口冻结）、S10 的版本行与证据流程、任何跨 M1/M2/M3 的 `types.ts` 字段合并。**S4 必须等 S3 的 `ExtrasIoPort` 合入**（否则 M2 空等，可先做 `paths.ts`/锁模块）。

## §3l 第 14 轮修正（需求覆盖复检，对照用户原话）

**边界声明（写进 §1 与产品文案）**：本版搬迁范围 = **`~/.dsh` 内的文件 + 白名单落点**（settings/ui/providers/plugins/mcp/prompts/skills/agentPresets/agentInstructions/workspaces/credentials 状态/secrets 元数据/pluginFiles/pluginData/pluginAssets/self/sessions/attachments/extras）。机器级非文件物件**不进包**，进「必须手工」清单。

| 约束 | 落点 | 验收 |
|---|---|---|
| **四类非文件物件进清单**（RT14-1，P0）：① 环境变量（`NODE_OPTIONS`、`PATH` 追加段、`DSH_*`、`ELECTRON_*`，来源 `.env` 与用户补充）；② 计划任务/开机项（Windows `schtasks /query /fo LIST`、macOS `launchctl list`、Linux `systemctl --user list-timers`，命令随清单给出）；③ 外部 CLI 与运行时版本（`node`/`pnpm`/`git`/`gh`/`python` 的版本与安装方式）；④ 每个 profile 的插件清单（从 `profiles/*/package.json` 依赖与 `cordis.yml` 的 `bundles` 派生） | S9 清单区 + S10 文档一节（**待 ESC-4 裁决**：进报告则新增 `MachineProbePort` 落 `src/core/machine-probe.ts` 归 S6，只由 CLI/后台调用、GET 只读缓存，遵守「只读端点不 spawn 外部进程」） | 二选一：进报告 ⇒ `node --test src/core/coverage-audit.test.ts` 断言 `machineState` 三段；只进清单 ⇒ 文档条目数断言 |
| **`otherProfile` 有动作**（RT14-2）：按 profile 列插件清单 + patch 文件清单 + 「在目标机按此清单重装」指引 | S7 视图模型、S9 结果区 | `node --test src/ui/coverage-audit-view.test.ts` 断言 `otherProfile → actionId:'reinstallPlugins'` |
| **集中「不会带走」清单**（RT14-3）：结果页一节 + 文档一节，列全：ZIP 三档上限、extras 100/50 MiB、`profiles/`、敏感文件、凭据值、`node_modules`/`.git`/cache/logs/tmp、符号链接、四类非文件物件；每类带原因 + 手工替代步骤 | S9、S10 | `grep -c "不会带走" docs/contracts/bundle-format-v1.md` ≥ 1；该节条目数用 `grep -c "^- "`（一次性 shell 断言，不新增脚本）≥ 10 |
| **`sameContent` 单独成码**（RT14-4）：`SkipCode` 增该值；结果页「内容一致未改动」独立计数与文案，可逐条「强制覆盖」 | S1 闭集、S4 判定、S9 文案 | `node --test src/schema/audit-report.test.ts src/core/import-gaps.test.ts` 断言：同内容返回 `sameContent` 且零写；`conflict.resolution==='useImported'` 时写入（**CLI 不提供 `--force-overwrite`**，以决议字段为准） |
| **动作文本要求**（RT14-5）：`needsInstall`/`needsRestart`/`credentials` 每类必须含「目标路径或命令 + 成功判据 + 失败怎么办」，事实源指向 README/known-limits/evidence 对应节 | S9、S10；断言落 **S7 视图模型** | `node --test src/ui/coverage-audit-view.test.ts` 断言每类动作键存在且 `hintKey` 非空；文案内容属人工冒烟，标 `NOT VERIFIED` |
| **版本四处归属统一**（RT14-6）：**归 S5**，S5 作用域补 `package.json`、`package-lock.json`、`docs/contracts/compat-matrix.md`；§3c 的旧说法（S0 拥有）就地改 | S5、§3c | `node --test tests/packaging-contract.test.ts` 0；`node scripts/check-doc-versions.mjs` 0 |

**采纳的降级（RT14-C1）**：GUI 对账降级为「结果页只显示与包内 `report/audit.json` 的新增/缺失/变化计数摘要」，逐条差异只在 `dcm audit --compare`；代价=装机现场逐条核对需开终端。
**不采纳的降级**：`contentUnverified` 四桶保留（否则会把「同尺寸」误报成「一致」，与「诚实」冲突）；`planId` 缓存保留（去掉即回到 TOCTOU）。

## §3m 第 15 轮结算（三条阻塞项与已接受缺口）

R15 的三个 P0 都是「契约/归属未闭合」，本轮逐条钉死归属，作为开工前置：

| 阻塞项 | 冻结做法 | 归属 | 验收 |
|---|---|---|---|
| **B1 读侧端口** | `AuditFs` 只做 `readdir`/`stat`；时钟与条目计数由独立 `AuditClock` 注入、由引擎自增，**不由 fs 抛错**（否则预算断言跑不出） | S1 定签名、S2 实现 | `node --test src/core/coverage-audit.test.ts` 断言注入 `now()` 使超时 ⇒ `partialReason:'budget'` 且 `totals.unscanned` 非空 |
| **B2 写侧端口** | `ExtrasIoPort` 由 **S3 产出**（`src/core/extras-io.ts`），S4 消费并做失败注入；S4←S3 依赖边已在 §2 | S3 / S4 | `node --test src/core/import-gaps.test.ts src/core/export-import-lock.test.ts` 各含一次注入失败用例 |
| **B3 版本四处** | 版本同步只在 S5（S5 拥有 `src/index.ts` 与 parity 测试），S0 不碰 `src/index.ts` | S5 | `node --test tests/packaging-contract.test.ts` + `node scripts/check-doc-versions.mjs` 均 0 |

三条 P1 的处置：①「`planId` 指纹含文件内容摘要」→ 采 §3h 口径（只 `mtime+size`，`--deep` 才读内容），文档写明「同尺寸同 mtime 的改写可能漏判」；②「`unscanned` 只到目录粒度」→ 明确为目录名 + 该目录内未扫条目数；③「CLI 不提供 `--force-overwrite`」→ 保留，覆盖只走导入决议字段（GUI 与 CLI 同口径）。

## §3n 已接受缺口（R12 提出、本轮明确不做，附理由）

| 缺口 | 决定 | 理由 |
|---|---|---|
| 没有「解析失败报告」的固定样本文件 | 不做 fixture，改断言 | `parseAuditReport()` 的失败分支由单测期望失败覆盖，不需要磁盘样本 |
| `S12`（批量排除 error）未在 §2 | 已在 §2 声明（S12 行存在，依赖 S4） | 落点明确即可，无需新步骤 |
| 缺口类别缺少「跳转到对应分区」 | 不做 | 需要跨页导航，收益低于成本；结果页已给逐条路径 |
| 批次 A 内 S0/S1 并行 | 保持单人串行 | S1 依赖 S0 的类型与字典，且同改 `src/schema/types.ts` |

## §8 追加：Round 4

- Round 4（redteam）：上轮遗留 5 条判定 **5/5 RESOLVED**；新出 10 条（RT4-1…RT4-10，P0 2 / P1 5 / P2 3），全部 accept，已落 §3b 与 D3/D4/D6/D8/D11。
- 新增两条 P0：包内元数据被当单元写回（RT4-1）、`maxCompressedBytes 200 MiB` 未纳入预算（RT4-2）。

## §8 追加：Round 5

- Round 5（redteam）：Round 4 十条判定 **5/10 RESOLVED，5 条仍开放**（RT4-1 导出侧无断言、RT4-2 压缩预算无验收、RT4-3 验收对象写错且 `covered` 语义越界、RT4-5 分页与 2 MiB 互斥、RT4-10 解析器无落点）；新出 10 条（RT5-1…RT5-10，P0 1 / P1 5 / P2 4）。
- 已回改：包内元数据改按固定相对路径识别（RT5-7）；`/coverage-audit` 改 GET+POST 双方法承载对账与分页（RT5-5、RT4-5）；`settings.yaml`/`cordis.patch.yml` 从「判成 covered」改为「留在 extras + `partiallyCoveredBy` + `partialCoverage` 缺口 + 逐条原样搬/跳过」（RT5-1、RT4-3）；「已存在」进逐条缺口（RT5-6）；版本 MINOR + 四处同步（RT5-3）；依赖列补 5 条边（RT5-2）；i18n 键归属清单（RT5-10）；断言移回 core 层（RT5-9）；状态行与 compare 断言同步（RT5-8）。
- 未回改（待后续轮判定）：RT5-4 的 `profiles/` 范围已升为 **ESC-2** 交用户裁决，不自行扩大搬迁面。

## §8 追加：Round 6 – Round 11

- Round 6（redteam）：RT4 重开 5 条解决 **2/5**（仍开放 RT4-2 压缩预算无断言、RT4-3 `covered` 语义、RT4-10 解析器落点）；RT5 解决 **8/10**（仍开放 RT5-3 S0 验收缺命令、RT5-8 compare 三桶残留）；新出 6 条 P0/P1（RT6-1…RT6-6）。
- Round 7（安全边界）：6 条（P0 3）→ §3e；Round 8（失败/幂等/并发）：6 条（P0 2）→ §3f；Round 9（契约/版本/文档）：6 条（P1 6）→ §3g；Round 10（性能/规模）：6 条（P1 6）→ §3h；Round 11（验收可运行性）：6 条（P0 1）→ §3i。
- 现账本口径：**rounds.redteam = 15，findings 累计 111 条，全 accept**；ESC 集中定义见 §3m.2 / §8 末条，ESC-1 `ZIP 上限 vs 全部带走`、ESC-2 `profiles/ 不搬`、ESC-3 `第三方插件生效需重启`、ESC-4 `machineState 是否进报告`。
- 已按 §3d 回改全部 6 条 + 收口 3 条遗留：端点名改回真实的 `POST /api/dsh-config-manager/plan`（RT6-1）、「原样搬」改建模为 `kind:'Conflict'`（RT6-2）、S9 拥有导入向导源码（RT6-3）、分页加 `planId` 缓存与单次 analyze 断言（RT6-4）、POST body 64 MiB 上限（RT6-5）、S5←S1（RT6-6）、压缩预算断言（RT4-2）、`coverage` 字段表达部分覆盖（RT4-3）、`src/schema/audit-report.ts` 独立落点（RT4-10）。
- Round 12–15（我第一轮之后续通知）：R12 i18n/UI/DESIGN 6 条 → §3j；R13 依赖图/并行度 6 条 → §3k；R14 需求覆盖复检 6 条 → §3l；R15 最终一致性 3 P0（B1/B2/B3）+ 3 P1 → §3m。账本 phase=`SIGN-OFF`。
- **开工前置**：R15 的 B1/B2/B3 三条阻塞项必须先在 S0/S4 落地（`AuditFs` 契约、`ExtrasIoPort` 契约、版本四处归属），CLI 侧另需删除未注册 flag；§3i 的两条静态断言需真实现 `/plan` 才能转绿。执行顺序按 §3k.3 的批次 A→B→C→D，五成员切分见同节。
