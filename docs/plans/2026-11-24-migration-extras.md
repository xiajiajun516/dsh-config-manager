# 迁移完整性闭环：覆盖体检 + 附加文件分区 + 缺口清单 + 目标机对账

Status: proposed（redteam **20 轮已裁决**：findings 138 条全 accept，P0 31 条；语义分界与波浪表见 §3p，逐轮账本见 §8；**4 项待用户裁决** ESC-1/2/3/4）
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
- 路由只经 `endpoint()`；新增一条会改到 **7 个位置**：① `src/routes/kit.ts` 头注释 ② `src/routes/index.ts` 头注释 ③ `src/index.ts` 窗口守卫段 ④ `AGENTS.md` 计数叙述 ⑤ `DEVELOPERS.md:385` 的「75 条 / 合计 82 条」⑥ `tests/route/route-parity.test.ts`（3 个断言）⑦ `tests/route/route-fence.test.ts:183/185/228`（`routes.length`/`paths.size` 75、声明数 82）。**不手抄清单**：落地后先跑 `npm test`，让红灯自己点名，逐处改到 76/83（`docs/overview.md` 不含计数，已从清单删除）。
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

**D4 目标机默认 `skipExisting`，冲突逐条裁决；命中 `BOOT_CRITICAL_RELS` 或 extras 高风险表的项 `severity:'error'` 且**默认决议 = 跳过**，必须 `ConfirmDialog` 二次确认后才可 `useImported`（`planItemWritesTarget()` 只按 `kind` 判，所以「不写」由默认决议保证，而不是靠 `severity` 或 `kind:'Error'`——见 §3o RT17-1 与 §3p RT20-1）；批量确认的判定集合同时排除 `kind==='Error'` 与 `severity==='error'`。**
**语义同源路径留在 extras，但标「部分覆盖」并给显式选择**：`settings.yaml`/`settings.json`/`cordis.patch.yml` 在 `COVERAGE_ROOTS` 里标 `partiallyCoveredBy: 'settings' | 'plugins'`（结构化分区只覆盖已注册 namespace 与 patch 行，注释、未注册键、裸 `!!js` 不覆盖）。它们**仍是 extras 单元**，默认不覆盖，界面给「原样搬（二次确认）/ 跳过」逐条选择；采纳后同时产出一条 `partialCoverage` 缺口 + 一条 `needsRestart`（raw 写绕过了 settings revision 通道）。**不得**把它们判成 `covered` 就把未搬内容记成已覆盖。`profiles/**` 不在此列（见 §3o RT16-2）。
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
归一化 `/`（`src/utils/paths.ts:9-11`）、大小写不敏感平台折叠比较（**计划期做 `targetKey` 去重，不只口头口径**）、8.3 短名不展开、**不跟随 junction/符号链接**（自带 `lstat` 即停的 walker，不复用会跟随的 `src/utils/recursive-walk.ts:2`）、盘符与 UNC 直接拒；写回走与恢复同一套 FS 门面（`ctx.fs`，不自造绝对路径端口）。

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
| S4 | 写入安全 + 缺口接线：`isPathSafe` 复用、**`PlanItem.target` 形状（`{adapter:'extras', ref:<裸 home 相对路径>}`）**、`targetKey` 折叠去重、原子写与 `planId` TTL/指纹、`collectMigrationGaps()`、analyzer 挂 `gaps/skippedExisting`、跨分区同路径单写者、导出/导入互斥判锁、救援激活期写入门禁、空目录剪枝、缓存失效两处 | `src/utils/paths.ts`、`src/utils/paths.test.ts`、`src/security/security.test.ts`、`src/core/migration-gaps.ts`、`src/core/migration-gaps.test.ts`、`src/core/analyzer.ts`、`src/core/types.ts`、`src/core/import-gaps.test.ts`、`src/core/export-import-lock.test.ts`、`src/core/rollback.ts`、`src/core/exporter.ts`、`src/routes/prefs.ts` | S0,S3 | 9h | `node --test src/utils/paths.test.ts src/security/security.test.ts src/core/migration-gaps.test.ts src/core/import-gaps.test.ts src/core/export-import-lock.test.ts` 0，含「`target.ref` 不含 `extras:` 前缀」「`Foo.json`+`foo.json` 撞 key 出 Error 项」「救援激活期拒写」「回滚后不残留新建空目录」 |
| S5 | 端点 + 计数同步（7 处，靠 `npm test` 点名）+ **版本五处同步（`package.json`/`package-lock.json`/`PLUGIN_VERSION`/`docs/contracts/compat-matrix.md`/`docs/contributing/versioning.md:7`）**；两层断言：core 判锁（S4 覆盖）+ 本条断 HTTP 形状（含 409 `import-in-progress`） | `src/routes/audit.ts`、`src/routes/audit.test.ts`、`src/routes/import.ts`、`src/routes/index.ts`、`src/routes/kit.ts`、`src/index.ts`、`package.json`、`package-lock.json`、`docs/contracts/compat-matrix.md`、`docs/contributing/versioning.md`、`AGENTS.md`、`DEVELOPERS.md`、`tests/route/route-parity.test.ts`、`tests/route/route-fence.test.ts` | S2,S4 | 4.5h | `node --test src/routes/audit.test.ts tests/route/route-parity.test.ts tests/route/route-fence.test.ts src/core/export-import-lock.test.ts` 0；`node --test tests/packaging-contract.test.ts` 0；`node scripts/check-doc-versions.mjs` 0 |
| S6 | CLI：`dcm audit`（`--json/--deep/--out/--absolute/--compare`）、flag 白名单、help 三列、`backup --sections extras` **明确拒绝并给可执行提示**（`OFFLINE_EXCLUDED_SECTIONS`）、命令级正反守卫、README 离线 CLI 章节 | `src/cli/index.ts`、`src/cli/help.ts`、`src/cli/audit.test.ts`、`src/cli/index-guards.test.ts`、`tests/cli/help.test.ts`、`README.md` | S2,S5 | 5.5h | `node --test src/cli/audit.test.ts src/cli/index-guards.test.ts` 0；`node --test tests/cli/help.test.ts` 0；`grep -q "dcm audit" README.md` 且 `grep -q "\-\-sections extras" README.md` 均 0 |
| S7 | 客户端 API + 视图模型（三计数、空态） | `src/client/api.ts`、`src/client/common/routes.ts`、`src/client/common/client-route-parity.test.ts`、`src/ui/coverage-audit-view.ts`、`src/ui/coverage-audit-view.test.ts` | S0,S5 | 3h | `node --test src/client/common/client-route-parity.test.ts src/ui/coverage-audit-view.test.ts` 0 |
| S8 | 诊断卡 + 跨页带入（内存态） | `src/client/recovery/CoverageAuditCard.tsx`、`src/client/recovery/RecoveryPanel.tsx`、`src/client/config-manager.module.css`、`src/client/run-store.ts`、`src/client/run-store.test.ts` | S7 | 4h | `node --test src/client/run-store.test.ts` 0；`npm run build` 0 |
| S9 | 导出/导入界面：预勾选中、冲突、结果页缺口（`ReportView` 只加可选 props） | `src/client/export/ExportView.tsx`、`src/client/import/ImportWizardView.tsx`、`src/client/import/import-wizard-steps.tsx`、`src/client/common/ReportView.tsx` | S8 | 3h | `npm run build` 0；`node --test src/client/bundle-selfcontained.test.ts` 0（build 后） |
| S10 | 契约与文档：bundle 格式两节、已知限制、分区口径、审查记录 | `docs/contracts/bundle-format-v1.md`、`docs/known-issues/known-limits.md`、`DEVELOPERS.md`、`docs/plans/2026-11-24-migration-extras.md` | S3,S4,S5 | 1.5h | `grep -q "extras/" docs/contracts/bundle-format-v1.md` 0 且 `grep -q "report/audit.json" docs/contracts/bundle-format-v1.md` 0 且 `grep -q "extrasSkipped" docs/contracts/bundle-manifest.schema.json` 0 |
| S11 | 往返 conformance：GUI/CLI 清单一致、未知分区只告警、越界路径被拒 | `tests/conformance/extras-roundtrip.test.ts` | S3,S4,S6 | 3h | `node --test tests/conformance/extras-roundtrip.test.ts` 0 |
| S13 | 路径硬化（前置、独立提交）：`isPathSafe` 规则表 + 用例矩阵 + 既有分区等价 conformance；不合规则降为仅新分区启用 | `src/utils/paths.ts`、`src/utils/paths.test.ts`、`src/schema/config.ts`、`src/utils/zip.ts`、`src/utils/zip.test.ts`、`tests/conformance/paths-tightening.test.ts` | S1 | 3h | `node --test src/utils/paths.test.ts src/utils/zip.test.ts tests/conformance/paths-tightening.test.ts` 0，含「旧 bundle 收紧前后导出/导入等价」与保留名/尾点/尾空格/`.`/`~n` 矩阵 |
| S12 | 批量确认排除：`ConflictCollector.resolveAll()` 同时跳过 `kind:'Error'` 与 `severity:'error'`（后者=须逐条二次确认，见 D4） | `src/ui/conflict-view.ts`、`src/ui/conflict-view.test.ts` | S4 | 1.5h | `node --test src/ui/conflict-view.test.ts` 0，含「Error 项不在批量集合」「severity=error 项不在批量集合」「普通 Conflict 仍在」三断言 |

互斥已逐文件核对：共享文件集中在 S0/S1/S13（**同一个人串行**），`src/utils/paths.ts` 与 `src/utils/zip.ts` 的改动**只属 S13**，S3/S4 只消费其结果、不再改这两个文件；`src/index.ts` 归 S5（含版本五处），S5 一次性完成计数变更（无中间红）。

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
| `configSnapshot` | `false` | **说明**：该字段当前无消费者（`src/schema/section-registry.ts:530-533` 原文「当前无消费者」），故它**不构成**任何快照保护；真实的 extras→快照开销见 §3o RT17-2（`createSnapshot` 逐文件整读并落 `blobs/`），保护手段是「Create 项用 `existed:false` 轻量条目 + 独立上限 + 报告记 `snapshot.skipped`」 |

「扫描未归属顶层」不是 payload 语义，由 `src/adapters/extras.ts` 承担；`manifest.extrasSkipped` 与 `extras/symlinks.json` 均为新增、可缺省。

## 6. 交付物与验收标准

- [ ] `npm run typecheck` 退出码 0，无 TS2741/TS2322。
- [ ] `node --test src/schema/registry.test.ts src/schema/manifest-schema.test.ts src/core/backup-plan.test.ts src/market/market.test.ts src/client/common/section-labels.test.ts` 退出码 0（含 `applyOrder` 连续、`x-section-ids` 与副本一致、`HOME_ROOT_SECTIONS` 含 extras）。
- [ ] `node --test src/schema/coverage-map.test.ts` 退出码 0；断言「每分区有映射」「`.env`→unknown」「`profiles/x`→`skipped/other-profile`」。
- [ ] `node --test src/core/coverage-audit.test.ts` 退出码 0；断言四桶、`partial`、第二次调用命中缓存。
- [ ] `node --test src/adapters/extras.test.ts` 退出码 0；断言前缀恒 `extras/`、字节相等、链接只在 `extras/symlinks.json`、`profiles/` 无单元、>`100 MiB` 进 `extrasSkipped`、含该字段的 manifest 通过 `validateManifest`。
- [ ] `node --test src/utils/paths.test.ts src/security/security.test.ts src/core/migration-gaps.test.ts src/core/import-gaps.test.ts` 退出码 0；恶意路径 ≥20 条被拒且既有 Zip Slip 断言不变。
- [ ] `src/core/import-gaps.test.ts` 断言：含 `cordis.patch.yml` 的 extras 计划项 `severity === 'error'`、默认决议为 `skip`、未裁决时目标零变化，且同时产出一条 `partialCoverage` 缺口；`extrasSkipped` 非空时结果 `gaps` 含对应条目。
- [ ] **两类拒绝的语义分界（§3p）**：结构上不可写（路径撞 key、越界、非法名）用 `kind:'Error'`；可写但危险（要害文件、可执行面）用 `severity:'error'` + 默认 `skip` + 二次确认。
- [ ] `node --test src/ui/conflict-view.test.ts` 退出码 0；批量集合不含 `severity:'error'` 项。
- [ ] `node --test src/core/backup-plan.test.ts` 退出码 0；`--sections extras` 返回可执行提示而非 `unknownSections` 硬失败（extras 在 `OFFLINE_EXCLUDED_SECTIONS`）。
- [ ] `src/core/import-gaps.test.ts`（S4 拥有）断言：导出成功与 `executeImportPlan` 成功后缓存各失效一次（调用计数，不用时间猜）；该断言不进 S2 的测试文件。
- [ ] `node --test src/routes/audit.test.ts` 与 `node --test tests/route/route-parity.test.ts` 退出码 0（计数 83）。
- [ ] `node --test src/cli/audit.test.ts src/cli/index-guards.test.ts` 与 `node --test tests/cli/help.test.ts` 退出码 0；`--compare` 输出含 `added`/`missing`/`resized`。
- [ ] `node --test src/ui/coverage-audit-view.test.ts` 退出码 0；断言「带走 N / 超限 K / 已存在 M」三计数与缺口为空时不渲染区块。
- [ ] `node --test src/client/run-store.test.ts` 退出码 0；`pendingExportItems` 不在 `toPersistedState()` 输出中。
- [ ] `npm run build` 退出码 0；随后 `node --test src/client/bundle-selfcontained.test.ts` 退出码 0。
- [ ] `node --test tests/conformance/extras-roundtrip.test.ts` 退出码 0；GUI/CLI 清单逐字相同；**互操作三段**（§3g）：① 合成未知 id `x-future-section` ⇒ 只产 `import.unsupportedSections` warning 且其余分区照常应用；② 旧版本读带 extras 的包 ⇒ 零计划项 + **恰好一条** `import.unsupportedSections` 警告（含 `extras`，见 §3o RT16-3）；③ 新版读无 extras 键的旧包 ⇒ `warnings` 为空。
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
| **extras 专有高风险表（追加，不替代 `BOOT_CRITICAL_RELS`）**：`.env*`、`.npmrc`、`*.pem/.key/.keystore`、`cordis.patch.yml`、`plugins/*/package.json`（含 `scripts`）、`*.bat/.cmd/.ps1/.exe`；命中项 `severity:'error'` + 默认决议 `skip` + `ConfirmDialog` 二次确认 | S1 常量、S4 判定 | `node --test src/schema/coverage-map.test.ts` 断言：`.npmrc` 在表内、`cordis.patch.yml` 命中判 `severity:'error'`；`node --test src/core/import-gaps.test.ts` 断言未裁决时零写；`src/core/boot-paths.ts:13-19` 的 5 项仍在判据里。**`profiles/**` 不在本表也不产单元**（§3o RT16-2，服从 ESC-2） |
| **撤销可断言**：导入后回滚，本次新建的 extras 文件必须消失、被覆盖的原文件字节还原（复用 `src/core/rollback.ts:94-108` 的 `!entry.existed` 分支） | S4 journal 记录、S11 conformance | `node --test tests/conformance/extras-roundtrip.test.ts` 断言：导入 → 回滚 → 新建文件数与字节全部复原 |
| **S1 作用域纠正**（收口 RT4-10）：`src/schema/coverage-map.ts`、`src/schema/coverage-map.test.ts`、**`src/schema/audit-report.ts`**、**`src/schema/audit-report.test.ts`**；验收跑这两条测试 | S1 | `node --test src/schema/audit-report.test.ts` 退出码 0（形状校验 + 拒绝码） |

## §3f 第 8 轮修正（失败/中断/幂等/并发；与 §3d/§3e 同级）

| 约束 | 落点 | 验收（可运行） |
|---|---|---|
| **崩溃与断电**：extras 半写 + journal 非终态 ⇒ 进 `RECOVERY_REQUIRED` + SAFE MODE（`src/core/transaction-coordinator.ts:282` 既定语义），界面给可执行恢复入口；半截文件由快照回滚清理，并写进恢复台文案 | S4 journal、S8 卡片 | `node --test tests/conformance/extras-roundtrip.test.ts` 断言：写第 2 个文件时 kill → 目标机进入 `RECOVERY_REQUIRED`，恢复后台账里出现该 journal |
| **幂等拆分**：`existingTarget` 分两态——用**包内 `contentHash`** 比盘上重算哈希（`FileEntry` 无 mtime，`atomic-write` 不还原 mtime，故 mtime 不可作判据，见 §3o RT18-1）；相等 ⇒ `Skip`（`--deep` 时才标 `sameContent`）；不同 ⇒ `kind:'Conflict'` | S4 判定 | `node --test src/core/import-gaps.test.ts` 断言：导入后再次 `analyzeImport` 全部 `Skip`（收敛性）；不同内容 → Conflict；失败后重跑同一包能补齐 |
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
| 原子写：`applyItem` 走 `ctx.fs.writeFile(relPath)`（内部 `atomicWriteFile`：同目录 tmp + fsync + rename），rename 前不碰既有文件 | S4 | `node --test src/core/import-gaps.test.ts` 断言：桩在第 N 字节失败 → 目标文件不存在或完整（长度+hash 对得上），无 `.tmp` 残留 |
| **互操作两半**（替代 L148 的旧断言）：① 合成未知 id `x-future-section` ⇒ 只产 `import.unsupportedSections` warning，其余分区照常应用；② 旧版本读带 extras 的包 ⇒ 零计划项 + **恰好一条** `unsupportedSections` 警告（含 `extras`）；③ 新版读无 extras 的旧包 ⇒ `warnings` 为空 | S11 conformance | `node --test tests/conformance/extras-roundtrip.test.ts` 三条断言 |
| **MINOR 判定落依据**：引用 `docs/contracts/compat-matrix.md:346` 规则 M7（插件自身新增分区/UI tab = minor）与 `:330-333` M5 不触发的原因（未知分区仅 warning、未知条目静默忽略，实测口径写进契约文档） | S10 | `grep -q "M7" docs/contracts/bundle-format-v1.md` 退出码 0 |
| **修契约文档自身的版本行**：`docs/contracts/bundle-format-v1.md:9` 的「适用版本：`…@0.1.85`」改成「适用插件版本：`<当前版本>`」，并让 `scripts/check-doc-versions.mjs` 覆盖「适用版本」写法 | S10（脚本改动同属 S10） | `node scripts/check-doc-versions.mjs` 退出码 0；把版本行改错后该命令必须非 0（自测一次） |
| **新公开资产的出口**：`parseAuditReport()` 与报告类型从 `src/core/index.ts`（手写 barrel，**已进 S1 作用域**）导出；`docs/contracts/headless-consumption.md` 的导出位表与 `docs/contracts/README.md` 索引同步 | S1、S10 | `node -e "import('./lib/core/index.js').then(m=>process.exit(String(typeof m.parseAuditReport)!=='function'?1:0))"` 退出码 0（构建后；`./lib/index.js` 无此导出，见 §3o RT19-4） |
| **CLI 对外叙述**：README 的离线 CLI 章节进 S6 作用域，补 `dcm audit` 与 `--sections extras` 的拒绝说明；计划显式写明「contracts/ 无 CLI 命令表，故不进 contracts」 | S6 | `grep -q "audit" README.md` 且 `grep -q "extras" README.md` 退出码 0 |
| **加规则走证据流程**：新增判据（extras 只保证文件到达、不保证生效；新增分区必须同步 registry 头注释清单）先写 `docs/evidence/` 对应域，再在 `AGENTS.md`「技术限制」补一行 + 计数叙述同步 | S10 | `node scripts/check-agents-budget.mjs` 退出码 0；`grep -c "^## 技术限制" AGENTS.md` 仍为 1 |

## §3h 第 10 轮修正（性能/规模/内存/缓存）

| 约束 | 落点 | 验收（可运行） |
|---|---|---|
| **触顶要逐条表达**：预算改为 `maxMs 30_000` / `maxEntries 200_000` / `maxDepth 8`（依据：`src/client/home/HomePanel.tsx:259-261` 实测导出预览 12–30 s 遍历全部默认分区）；触顶后 `totals.unscanned` 列出未扫目录 + `partialReason:'budget'`，不得只给一句 `partial:true` | S2 引擎 | `node --test src/core/coverage-audit.test.ts` 断言：注入 `now()` 使超时 ⇒ `partialReason:'budget'` 且 `totals.unscanned` 非空（**不在** `audit-report.test.ts`，该文件归 S1 且无 fs 注入点，见 §3o RT19-5） |
| **体检不读字节**：条目 digest 只在 extras 侧由导出/写回时复用（`src/utils/hashing.ts:12-18` 的 `buildChecksums` 只算传入字节）；体检阶段只记 `mtime+size`；`--compare` 对「同尺寸」默认标 `contentUnverified`，只有 `--deep` 才读内容算出 `changed` | S2、S6 | `node --test src/core/coverage-audit.test.ts` 断言：体检在桩 fs 上零 `readFile` 调用（spy 计数 0） |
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

// 故障注入口（仅供测试）：生产走既有 ctx.fs.writeFile + atomicWriteFile
export interface ExtrasIoPort { writeFile(relPath: string, bytes: Uint8Array): Promise<void> }
export interface ExtrasAtomicSeam { atomicWrite(absPath: string, bytes: Uint8Array): Promise<void> }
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

**本表已被 §3p 的波浪表取代**（原表 B/C 互锁：B 的 S5 等 C 的 S3，C 的 S6 等 B 的 S5）。保留此行只为说明演进，执行以 §3p 为准。

只许单人做：S0、S1（接口冻结）、S13（`paths.ts`/`zip.ts` 全仓单源）、S10 的版本行与证据流程、任何跨 M1/M2/M3 的 `types.ts` 字段合并。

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
| **B2 写侧端口** | 不再另造绝对路径端口：写盘复用 `ctx.fs.writeFile(relPath)`（家目录围栏 + `atomicWriteFile`），故障注入只做测试 seam `ExtrasIoPort.writeFile(relPath, bytes)`，且与 `FileSystemFacade` 同签名以免双源判据；`REF` 一律裸 home 相对路径 | S3 定 seam、S4 消费 | `node --test src/core/import-gaps.test.ts src/core/export-import-lock.test.ts` 各含一次注入失败用例 |
| **B3 版本同步（口径=五处，见 §3p.4）** | 版本同步只在 S5（S5 拥有 `src/index.ts` 与 parity 测试），S0 不碰 `src/index.ts` | S5 | `node --test tests/packaging-contract.test.ts` + `node scripts/check-doc-versions.mjs` 均 0 |

三条 P1 的处置：①「`planId` 指纹含文件内容摘要」→ 采 §3h 口径（只 `mtime+size`，`--deep` 才读内容），文档写明「同尺寸同 mtime 的改写可能漏判」；②「`unscanned` 只到目录粒度」→ 明确为目录名 + 该目录内未扫条目数；③「CLI 不提供 `--force-overwrite`」→ 保留，覆盖只走导入决议字段（GUI 与 CLI 同口径）。

## §3n 已接受缺口（R12 提出、本轮明确不做，附理由）

| 缺口 | 决定 | 理由 |
|---|---|---|
| 没有「解析失败报告」的固定样本文件 | 不做 fixture，改断言 | `parseAuditReport()` 的失败分支由单测期望失败覆盖，不需要磁盘样本 |
| `S12`（批量排除 error）未在 §2 | 已在 §2 声明（S12 行存在，依赖 S4） | 落点明确即可，无需新步骤 |
| 缺口类别缺少「跳转到对应分区」 | 不做 | 需要跨页导航，收益低于成本；结果页已给逐条路径 |
| 批次 A 内 S0/S1 并行 | 保持单人串行 | S1 依赖 S0 的类型与字典，且同改 `src/schema/types.ts` |

## §3o 第 16–19 轮修正（用户旅程 / 既有机制 / 字节保真 / 可执行性）

四条独立红队（新上下文，只读）分域攻击，共 22 条全部 accept；以下是**改了哪些计划承诺**，逐条落到步骤或本文件其它章节。

**P0（4 条，全部改写设计）**

| 编号 | 事实 | 改法 |
|---|---|---|
| RT19-1 | extras 写侧从未规定 `PlanItem.target`：`src/core/backup.ts:236-237` 用 `path.join(homeDir, FILE_BASES[adapter] ?? '', ref)`，若 ref 带 `extras:` 前缀则真写到 `$DSH_HOME/extras:xxx`，快照/回滚也跟着记错路径（`rollback.ts:96-101` 的 `!entry.existed` 分支无条目可删） | **硬规定**：每个可写 extras 项 `target = { adapter: 'extras', ref: <裸 home 相对路径> }`，`FILE_BASES.extras = ''`；S3 断言 `resolveFileTarget(stub,'extras',ref)` 不含 `extras:`；S4 断言失败回滚后目录逐字节等于导入前 |
| RT19-2 | 路由计数清单写错：`docs/overview.md` 无计数（虚项），而 `tests/route/route-fence.test.ts:183/185/228` 与 `DEVELOPERS.md:385` 三处实数漏列 —— `/coverage-audit` 落地即红，且修复文件不在任何人作用域 | 计数清单改 7 处并**不手抄**：落地后跑 `npm test` 让红灯点名；S5 作用域补 `tests/route/route-fence.test.ts` 与 `DEVELOPERS.md` |
| RT18-1 | `FileEntry`（`src/schema/types.ts:337-341`）无 mtime，`atomic-write.ts` 不 `utimes` ⇒ 用 `size+mtimeMs` 做幂等永远不收敛：要么每轮重复 Conflict，要么退化成只比 size 把「同尺寸不同内容」判成零写 | 幂等判据改**包内 `contentHash` 比盘上重算哈希**；`FileEntry` 不强加 mtime；验收加「导入后再次 `analyzeImport` 全部 Skip」（对齐 `file-collection.ts:355-358` 的既有收敛契约） |
| RT16-2 | `profiles/` 在 §2 L29「整棵不进单元」与 §6 L230「`profiles/*/cordis.patch.yml` 仍是单元」互相否定，S1/S3 必有一边红 | 统一为**只报告不产单元**（服从 ESC-2）；L230 的 profile patch 断言删除 |

**P1（14 条）**

| 编号 | 事实 | 改法 |
|---|---|---|
| RT17-1 | `planItemWritesTarget()`（`src/core/backup.ts:58-73`）只读 `kind`，`severity` 一次没读；`resolveAll()`（`src/ui/conflict-view.ts:35-42`）无过滤 ⇒ 一次「全部覆盖」就能整文件替换 `cordis.patch.yml` | **按 §3p 的语义分界**：要害项 `severity:'error'` + 默认决议 `skip` + 二次确认（不用 `kind:'Error'`，否则「逐条确认后原样搬」永远写不进）；`resolveAll` 同时排除 `kind:'Error'` 与 `severity:'error'`；D4/L140/L183/L214/L231 全部改同一口径 |
| RT17-2 | 导入前快照把 extras 全量抄进 `snapshots/`（`analyzer.ts:858`），`blobs/` 用 uuid 不去重、`cache-cleaner.ts:14-15` 明确不回收 ⇒ N 次导入 N 份副本；`configSnapshot:false` 无消费者，挡不住任何东西 | Create 项改 `existed:false` 轻量条目（只记「不存在」，回滚按删除处理）；extras 进快照设独立上限并写 `snapshot.skipped`；删掉假的「快照预算」论证 |
| RT17-3 | `executeImportPlan` 无救援态门禁；`exitRescueMode`（`boot-rescue.ts:735-758`）只校验备份存在就整文件覆盖 ⇒ 救援期导入的结果会被「退出救援」静默抹掉/反向污染 | S4 入口加 `isRescueActiveSync()` 门禁（同 `plugin-cli.ts:248` 判据），命中即拒写并给码；`exitRescueMode` 增 `target-changed` 分支（mtime/hash 与进入时不一致就拒绝覆盖） |
| RT18-2 | 计划说要「不跟随链接」，但打算复用的 `src/utils/recursive-walk.ts:2` 明写「跟随 junction / 符号链接」，`zz-junction-link` 这类会被复制成真实目录并先撞上限 | extras **自带** `lstat` 即停的 walker，链接只进 `extras/symlinks.json`；断言「含 junction 的树里包内无 `extras/<link>/`」；目标机同名处已有真实目录时禁止逐文件 merge |
| RT18-3 | 自造 `ExtrasIoPort{writeFile(absPath), fsync, rename}` 绕过 `src/index.ts:1485-1498` 的家目录围栏与 `atomicWriteFile`，跨卷 rename 会 `EXDEV`，且与 `atomic-write.ts:13-14`「Windows 不保证掉电持久」的诚实口径冲突 | 删掉绝对路径端口：写盘走 `ctx.fs.writeFile(relPath)`；故障注入 seam 只保留 `writeFile(relPath, bytes)`；文档写「进程崩溃原子、Windows 不保证掉电」 |
| RT18-4 | `normalizePath` 不小写化、`isPathSafe` 放行 `.` 与空段 ⇒ 包内 `Foo.json` 与 `foo.json`、`a/./b` 与 `a/b` 可落同一 NTFS 目标，后者覆盖前者而报告写「已处理 2 条」 | 计划期建 `targetKey = foldCase(normalizePath(rel))`（仅 win32 折叠）并做唯一性断言，撞 key 出 `kind:'Error'`；验收加真实 tmpdir 的 `Foo.json`+`foo.json` 用例 |
| RT18-6 | 四类拒绝改的是**全仓单源** `isPathSafe`（`src/utils/paths.ts:33-42`，被 `zip.ts:206/245/503`、`src/schema/config.ts:139/166`、`backup-plan.ts:312` 共用）⇒ Linux 上合法的 `a:b`/`x. `/`X~1` 会从「能恢复」变成「导出即抛」 | 拆成**独立前置步骤 S13**：先给完整规则表与用例矩阵（保留名全表含多扩展名、`CONIN$`/`COM0`、尾点尾空格、`~n`），既有分区跑「收紧前后同一 bundle 等价」conformance；不合规则降为仅对新分区启用 |
| RT16-1 | `settings.yaml` 未进跨分区同路径判定：settings（`applyOrder:1`）写完后 extras（19）原样覆写，两条计划项都报成功 | D10 同路径集合补 `settings.yaml`/`settings.json` 及全部 `partiallyCoveredBy` 落点，**同一目标只许一个写者**；`import-gaps.test.ts` 加「两分区同选 → 目标字节等于结构化结果」 |
| RT16-3 | 「extras 包被旧式分析读到零告警」与现行语义相反（`analyzer.ts:359-361/444-446` 一律 push `unsupportedSections` + warning） | 断言改「零计划项 + **恰好一条** `unsupportedSections` 警告」 |
| RT16-4 | `needsRestart`（`analyzer.ts:760`）只由 `kind==='Install'`/mcp 推导；raw 写 `settings.yaml` 绕过 revision 通道 ⇒ 报成功但宿主仍持旧配置 | 每个 `partiallyCoveredBy` 的 raw 写项产一条 `needsRestart` 缺口（带路径）；S9 给重启 CTA；测试断言 `settings.yaml`/`cordis.patch.yml` 各一条 |
| RT16-5 | 写侧只定义 4 个 errno 且假定门面错误带 `.code`（`plugin-files.ts:99-101` 明写形状不统一，`rollback-point.test.ts:2207` 实测含 `ELOOP/ENOTDIR/UNKNOWN`） | `writeDenied` 必带原始 message + 可选 code；补 `ENOSPC`/`EIO`/`ENOENT`/`ENAMETOOLONG` 文案与 `writeFailed` 兜底；断言「无 code / `UNKNOWN` 各产一条 `writeFailed`」 |
| RT19-3 | 版本不是四处是**五处**：`scripts/check-doc-versions.mjs:30-34` 扫到 `docs/contributing/versioning.md:7`，S5 自己会红而该文件无人拥有 | S5 作用域补 `docs/contributing/versioning.md`；验收按脚本报错清单逐条改 |
| RT19-4 | 公开出口写错：`src/index.ts` 无 `export * from './core/index.ts'`，入口是 `./lib/core/index.js`；且 `src/core/index.ts` 不在任何步骤作用域 | 命令改 `./lib/core/index.js`；`src/core/index.ts` 进 S1 作用域 |
| RT19-6 | 分层断言的第二半缺席：S5 依赖只写 S2，验收无锁测试与 409 断言（`export-import-lock.test.ts` 与「409 `import-in-progress`」无人验） | S5 依赖补 S4，验收补锁测试与一条 409 HTTP 形状断言 |

**P2（4 条）**

| 编号 | 事实 | 改法 |
|---|---|---|
| RT18-5 | 长路径无预算：`paths.ts` 不处理 `\\?\`，全仓无 `ENAMETOOLONG`；四码表与 `maxDepth 8` 都管不到名字长度 | 计划期按 `homeDir.length + 1 + rel.length` 判 `too-long` 进 `extrasSkipped`；写侧补 `ENAMETOOLONG`/`ENOENT` 文案 |
| RT16-6 | 一个 extras 单元 = 一次点击授权整棵顶层目录（`units.ts:24-28` 取首段，`ContentPicker.tsx:478-487` 只显示计数） | S9 对 >200 文件或 >50 MiB 的单元弹 `ConfirmDialog`（列文件数/体积/前 N 条路径）；视图模型加阈值断言 |
| RT17-4 | 回滚只删文件不删目录（`rollback.ts:94-101`/`restore.ts:1073-1080`）⇒ 撤销后留空目录树、`restored` 仍报成功、下次体检把它算未归属 | 删除后按快照 ref 前缀向上剪「本次创建且 `readdir` 为空」的父目录（不越 home、不进已归属前缀）；断言「导入前不存在的顶层目录，回滚后也不存在」 |
| RT16-2 余项 | 见上表 P0 | — |

**本轮新增步骤**：`S13 路径硬化`（RT18-6，独立提交 + bundle 契约变更 + 既有分区等价 conformance），其余全部并入既有 S1/S3/S4/S5/S9/S11。

**已核实无缺口（避免后续重复攻击）**：同步侧 `deviceSpecific` + `syncOptIn:'off'` 确实被 `src/index.ts:2175-2176` 与 `src/routes/sync.ts:1219` 挡住；`SYNC_ROOT_DIRS` 实为 `src/sync/git/git-transport.ts:1613 syncDirs()`；缓存「第四处」不存在（key 含顶层 mtime 摘要，`/restore` 与救援进出会自动换 key）；GUI/定时备份因 `defaultIncluded:false` 天然不含 extras。

## §3p 第 20 轮结算（终局裁决的 3 条 P0 与波浪表；与前文冲突以本节为准）

### §3p.1 三类拒绝的语义分界（RT20-1 的唯一答案）

前文在 §3o 里把懂事文件写成 `kind:'Error'`、在 D4 里又要求「逐条确认后可原样搬」——两者互斥：`planItemWritesTarget()`（`src/core/backup.ts:58-73`）只认 `kind`，`Error` 永不写，于是「确认」永远无效。定死三分法，全文档按此口径：

| 情形 | 建模 | 默认 | 界面 | 能否最终写 |
|---|---|---|---|---|
| 结构上不可写（包内路径撞 key、越 home、非法名、超长、symlink 出界） | `kind:'Error'` | 不写 | 只读行 + 原因码 | **否** |
| 可写但危险（`BOOT_CRITICAL_RELS` 命中、`cordis.patch.yml`、`.env*`、`.npmrc`、`*.pem/.key/keystore`、`plugins/*/package.json` 含 `scripts`、`*.bat/.cmd/.ps1/.exe`） | `kind:'Conflict'` + `severity:'error'` | 决议 `skip` | `ConfirmDialog` 二次确认后才可 `useImported` | **是（逐条）** |
| 普通冲突 | `kind:'Conflict'` + `severity:'warn'/'info'` | `skipExisting` | 列表可批量采纳 | 是 |

`resolveAll()`（`src/ui/conflict-view.ts:35-42`）的批量集合 = `kind==='Conflict' && severity!=='error'`——`severity:'error'` 不进批量，必须逐条二次确认；`kind:'Error'` 根本不进集合。S12 的断言按这一句写。

### §3p.2 波浪表（取代 §3k.3 原表，解除 B/C 互锁）

| 波 | 成员 | 步骤 | 开工条件 | 收口命令 |
|---|---|---|---|---|
| W1 | M0（单人） | S0 → S1（含 §3k.1 接口冻结）→ S13 | — | `npm run typecheck && npm run typecheck:tests && node --test src/schema/*.test.ts src/utils/paths.test.ts src/utils/zip.test.ts src/core/backup-plan.test.ts src/market/market.test.ts tests/conformance/paths-tightening.test.ts` |
| W2 | M1 / M3 | M1：S2；M3：S3 | W1 全绿 | `node --test src/core/coverage-audit.test.ts src/routes/audit.test.ts` / `node --test src/adapters/extras.test.ts src/utils/zip.test.ts` |
| W3 | M2 / M5 | M2：S4 → S12；M5：S10 骨架（只写文档与版本行，验收留到 W6） | S3 合入（`ExtrasIoPort` 冻结） | `node --test src/core/import-gaps.test.ts src/core/export-import-lock.test.ts src/ui/conflict-view.test.ts && node --test tests/route/route-parity.test.ts` |
| W4 | M1 | S5（含路由计数 7 处 + 版本五处） | S2、S4 合入 | `node --test src/routes/route-parity.test.ts tests/route/route-fence.test.ts && npm run typecheck` |
| W5 | M3 / M4 | M3：S6；M4：S7 | S5 合入 | `node --test src/cli/audit.test.ts tests/cli/help.test.ts` / `node --test src/ui/coverage-audit-view.test.ts` |
| W6 | M4 / M3 / M5 | M4：S8 → S9；M3：S11；M5：S10 收口 | S6、S7 合入 | `npm run build && node --test src/client/bundle-selfcontained.test.ts src/client/common/client-route-parity.test.ts tests/i18n-hardcoded-guard.test.ts tests/conformance/extras-roundtrip.test.ts` |
| W7 | 队长（我） | 全量验收 + 抽帧审查 + 账本落定 | W1–W6 全绿 | `npm run typecheck && npm test && npm run build && npm run smoke` |

依赖边校验（逐条可证）：S13←S1、S2←S1、S3←S1+S13、S4←S0,S3、S5←S2,S4、S6←S2,S5、S7←S0,S5、S8←S7、S9←S8、S10←S3,S4,S5、S11←S3,S4,S6、S12←S4。**无环**；同一波内成员作用域不相交（M1 只碰 `src/core/coverage-audit.ts`/`src/routes/audit.ts`，M2 只碰 `src/core/import-gaps.ts`/`export-import-lock.ts`/`rollback.ts`/`src/ui/conflict-view.ts`，M3 只碰 `src/adapters/extras.ts`/`src/core/extras-io.ts`/`src/cli/*`，M4 只碰 `src/client/**`/`src/ui/coverage-audit-view.ts`，M5 只碰 `docs/**`）。

### §3p.3 R20 三条 P0 的处置

| 编号 | 原判 | 处置 |
|---|---|---|
| RT20-1 `kind:'Error'` 与「确认后原样搬」互斥 | 真 P0 | 按 §3p.1 三分法定死；已同步改 D4、L140、L183、L214、L231、L256、S12、§3o 的 RT17-1 行 |
| RT20-2 互操作②仍写「零告警」 | 真 P0 | 已改「零计划项 + 恰好一条 `unsupportedSections` 警告」 |
| RT20-3 批次表未随 §3o 重切 | 真 P0 | 原表作废，改 §3p.2 波浪表；S13 归 M0/W1 |

### §3p.4 状态

rounds.redteam = 20；findings 累计 138（R1–R20 全部 accept，其中 P0 31 条）；phase = `AWAITING-DECISIONS`（4 个 ESC 待用户裁决，不阻塞开工的只有 ESC-4）。除 §3n 列出的四条已接受缺口外，无未处置发现。

**口径覆盖声明**：前文凡写「版本四处同步」处（§3k 的 RT13-1 行、§3l 的 RT14-6 行、§3m 的 B3 行）一律读作**五处**——第五处是 `docs/contributing/versioning.md:7`，由 `scripts/check-doc-versions.mjs:30-34` 扫描（RT19-3）。同理凡写「6 处计数/5 处手抄常量」处以 §3o 的 RT19-2 行为准（7 处：`src/routes/kit.ts` 注释、`src/routes/index.ts` 注释、`src/index.ts` 窗口守卫段、`AGENTS.md`、`DEVELOPERS.md:385`、parity 的 3 个断言合一、`tests/route/route-fence.test.ts:183/185/228`）。

### §3p.5 用户裁决（2026-11-24，原话：「ESC 全按默认」）

| ESC | 裁决 | 落地点 |
|---|---|---|
| ESC-1 | 上限内全带走 + `extrasSkipped` 计数 | S3（预算）、S4（`extrasSkipped` 缺口）、S6（CLI 输出） |
| ESC-2 | `profiles/**` 不进单元，报告与结果页列清单 | S1（地图）、S8（结果页清单） |
| ESC-3 | 需重启清单，不自动重启 | S4（`needsRestart` 缺口）、S9（CTA） |
| ESC-4 | `machineState` 不进 `report/audit.json`，只进 S9 手工清单 + S10 文档 | S6/S9/S10 |

裁决后 phase 由 `AWAITING-DECISIONS` 转 `EXECUTING`，按 §3p.2 从 W1 开工。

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
- 现账本口径：**rounds.redteam = 20，findings 累计 138 条，全 accept**；ESC 集中定义见 §3m.2 / §8 末条，ESC-1 `ZIP 上限 vs 全部带走`、ESC-2 `profiles/ 不搬`、ESC-3 `第三方插件生效需重启`、ESC-4 `machineState 是否进报告`。
- 已按 §3d 回改全部 6 条 + 收口 3 条遗留：端点名改回真实的 `POST /api/dsh-config-manager/plan`（RT6-1）、「原样搬」改建模为 `kind:'Conflict'`（RT6-2）、S9 拥有导入向导源码（RT6-3）、分页加 `planId` 缓存与单次 analyze 断言（RT6-4）、POST body 64 MiB 上限（RT6-5）、S5←S1（RT6-6）、压缩预算断言（RT4-2）、`coverage` 字段表达部分覆盖（RT4-3）、`src/schema/audit-report.ts` 独立落点（RT4-10）。
- Round 12–15（我第一轮之后续通知）：R12 i18n/UI/DESIGN 6 条 → §3j；R13 依赖图/并行度 6 条 → §3k；R14 需求覆盖复检 6 条 → §3l；R15 最终一致性 3 P0（B1/B2/B3）+ 3 P1 → §3m。R16 用户旅程 6 条、R17 既有机制 4 条、R18 字节保真 6 条、R19 可执行性 6 条 → §3o；R20 终局裁决 3 P0 → §3p。账本 phase=`AWAITING-DECISIONS`。
- **开工前置**：R15 的 B1/B2/B3 三条阻塞项必须先在 S0/S4 落地（`AuditFs` 契约、`ExtrasIoPort` 契约、版本五处归属），CLI 侧另需删除未注册 flag；§3i 的两条静态断言需真实现 `/plan` 才能转绿。执行顺序按 §3p.2 的波浪 W1→W7（W1 必须 M0 单人：S0→S1→S13）。

## §3q 载体路径修正（S3 落地实测，全文档口径覆盖）

**一句话**：本文所有把 `extras/symlinks.json` / `extras/excluded.json` 当作**载体路径**的表述，一律读作 `meta/extras/symlinks.json` / `meta/extras/excluded.json`；`EXTRAS_META_BASENAMES` 只用于识别包内载体，**不参与**「顶层条目是否可收」的判定。

- **缺陷形状（S3 回报属实且更硬）**：extras 的包内相对路径与 home 相对路径是 1:1 的，载体若也落在 `extras/` 下，用户 home 里真存在一个顶层 `symlinks.json` 就会生成**同名 zip 条目** —— 谁覆盖谁取决于读侧去重顺序，两个方向都错（用户文件丢失，或载体被顶掉导致链接结构不还原）。RT5-7/§3b 的「按固定相对路径识别」只在「载体与用户文件不同名」时成立，原方案没满足这条前提。
- **修正**：`src/schema/coverage-map.ts` 新增 `PACKAGE_META_PREFIX = 'meta/'`；`src/core/exporter.ts` 把 `ExportSection.metaFiles` 写成 zip 根的 `meta/<sectionId>/<name>`（不属任何分区前缀，故永不与用户内容同名，仍在 `integrity/checksums.json` 里逐条校验）；`isExtrasEligibleTopLevel()` 去掉 `EXTRAS_META_BASENAMES` 排除；`src/adapters/extras.ts` 的 `EXTRAS_LINKS_REL` / `EXTRAS_META_PATHS` 语义改为「包内 `meta/extras/` 下的相对名」。
- **验收**：`node --test src/core/extras-package-meta.test.ts`（真实 `Exporter` 出包 + 真实 `parseZip` 读回）断言四条并存：条目名唯一、`extras/symlinks.json` 是用户字节、`meta/extras/symlinks.json` 是载体、两者都在 checksums 里；`node --test src/schema/coverage-map.test.ts` 钉住「顶层 `symlinks.json`/`excluded.json` 可收」。
- **附带修掉的真缺陷（S3 落地后暴露）**：`ExtrasAdapter` 的遍历端口缺省是 node:fs（生产正确），但测试夹具用的是内存门面 ⇒ `new ExtrasAdapter()` 在单测里读真实磁盘上不存在的 `/home/me`，`tests/conformance/paths-tightening.test.ts` 的「extras 导出→导入字节等价」因此恒为空数组。修法：夹具新增 `memFsExtrasIo(fs)` 并让该用例注入；适配器契约（`ExtrasIoPort`）不变，生产侧仍走 node:fs（`FileSystemFacade` 只有 `listRecursive*` 且**跟随 junction**，正是 extras 禁止的语义，故不能改走门面）。

### §3q.2 体检报告的 home 口径（裁决，S2 落地时暴露的 §6 冲突）

`AuditReport.home` **保持被体检 home 的绝对路径**（引擎只产数据）：它同时是「溯源」与缓存 key 的输入，脱敏放在**接口/渲染层**。HTTP 响应把 home 折成 `<dsh-home>`（客户端不需要它，包内 `report/audit.json` 也按同一规则写），CLI 的 `audit --json` 只输出相对路径与 `<dsh-home>` 占位，`--absolute` 才给绝对路径。理由：引擎若自己脱敏，缓存 key 与 `--compare` 的跨机对账都会失真（两台机器永远不相等）。

## §3r 执行期修正（W3 落地实测：体量棘轮 + 批量排除 + 偏差裁决）

1. **体量棘轮回正**（我冷验证 `npm test` 抓到的真回归）：`a15692b` 让 `src/index.ts` 3820 > 3796、`src/core/analyzer.ts` 1526 > 1440 —— 两个文件在 S4 之前**已经顶格**（正好等于上限），所以 S4 的 24 / 86 行必须靠下沉消化。修法**不上调上限**（规则写明上调要写 tech-debt 并给拆解计划）：
   - 新增 `src/routes/export-gate.ts`：`openExportRun(res,msg,runs)` → `{runId,release}|null`、`beginExportRead(res,msg)` → `release|null`；409 body、取锁在 `runs.register` 之前、register 抛错即放锁、release 必走 finally —— 四条语义逐字节不变，调用点压成两行。
   - 新增 `src/core/extras-import-hooks.ts`：`extrasWriteGate` / `refusalOutcome`（`status:'warning'` 语义与理由原样）/ `extrasGapLines`（收窄条件 + symlinks 三态）；**不 import 任何 adapters**。
   - 新增 `src/core/bundle-types.ts`：`Bundle` / `SectionExtraction` / `AnalyzedBundle` 纯类型下沉（零运行时）。
   - 结果：`src/index.ts` 3796、`src/core/analyzer.ts` 1417。判据 `node --test tests/file-size-ratchet.test.ts`。
2. **R17-1 落地（批量确认）**：`ConflictCollector.batchEligible` 排除 `severity === 'error'`，`resolveAll()` 只作用于它；`viewItems()` 增 `requiresPerItem`；`ConflictList` 的批量按钮改以 `batchable` 禁用，危险行显示「需逐项确认」Chip（i18n 追加 `import.conflicts.perItemOnly`）。判据 `node --test src/ui/conflict-view.test.ts`。
   - **残留（记录，不假装已解决）**：`ImportDecisions` 只有 `resolutions` 表，core 的 `applyItemResolution` 对所有 `useImported` 一律标 `decidedBy:'item'` —— 因此「批量 vs 逐项」在**服务端不可区分**。强制点 = collector（不给批量机会）+ 适配器二次拒写（`applyItem` 仍要求 `decidedBy==='item'`）。要服务端强判，须给 `ImportDecisions` 增 `confirmedIds`（跨端契约变更，S9 前评估，不在本轮）。
3. **S4 自报偏差的裁决**（四条全 accept）：
   - (a) 缺口清单挂 `warnings` 而不新增 `ImportResult` 字段 —— 接受。`warnings` 是既有「用户可见、非致命、不改 ok」通道；新字段要动客户端 / journal / `docs/contracts/`，若 S9 的界面确实需要结构化分组再加。
   - (b) 敏感文件归 `kind:'Error'` 而非 `Conflict`+`severity:'error'` —— 接受。写侧永远拒写，给「二次确认后可写」入口就是点不动的死按钮；`.env` 同时命中「敏感」与「危险」两表时取更严的一档。
   - (c) `/plan` 不加导出/导入互斥 —— 接受。纯读、不写 home，不存在撕裂读；plan→apply 的陈旧由 `planId` TTL + 锁内重比指纹负责。
   - (d) `/export`、`/export-preview`、`/execute` 的接线由 S4 完成 —— 接受；S5 因此**不再改入口**，只新增路由组与计数/版本文本。
4. **新的表面风险**：`src/index.ts` 现在**正好等于上限（零余量）**。下一次动 `/export` 附近之前，先把 `API` 常量表与路由装配段下沉，否则必然再次触顶（tech-debt 候补，等 S5 完成后一并评估）。

## §3s 执行期修正（W4/W5 交付后的口径裁钉）

W4（S5 端点/计数）、W5（S6 CLI、S7 客户端 API+视图模型）已落地并全绿。三处「两个执行者各写一套」的口径在此钉死，S8/S9/S10 一律照此，不许再分叉。

1. **compare 四桶的最终命名 = `added` / `removed` / `changed` / `unchanged`（+ `unknowns`）**。计划 §3c/§3d 早先写的 `missing` / `resized` 作废：`removed` 即旧称 `missing`，`resized` 归入 `changed` 并附 `sizeChanged:true`。视图模型（`src/ui/coverage-audit-view.ts`）对旧命名做宽松归一，但**输出只有这一套**。`clean` 的判据是 `differences === 0 && !unverifiable` —— 有「判不了」的条目时**不许**说「没有差异」。
2. **`--deep` 的内容摘要落在侧车 `<报告>.hashes.json`**（顶层 `kind:'dcm-audit-hashes'`，含每条的 `relPath` + `sha256` + `sizeBytes` + `truncation`）。理由：`CoverageEntry` 在 `src/schema/audit-report.ts` 里冻结且 `parseAuditReport` 拒绝未知字段，报告本体必须保持 schema 纯净。`--compare` 自动读同名侧车；侧车坏了 → exit 2，绝不静默按「无摘要」降级。**这是 CLI 本地契约，不进 bundle 格式**；S10 只需在 README 与 `known-limits` 各写一句。
3. **`--deep` 的取样范围 = 任何带 `sizeBytes` 的条目**（不再限定 `bucket === 'covered'`）。理由：体检会把没有分区归属的真实文件判成 `unknown` 桶，只哈希 covered 就永远判不出它的内容变化 —— 那正是「自建房搬不全」的核心场景。代价由 `DEEP_LIMITS`（20k 文件 / 256 MiB / 60 s，超限记 `truncation` 并在摘要行点名）兜住。
4. **结构行不进 `unknowns`**：形如 `sessions` 这种 `covered` + `coverage:'partial'` 且没有 `sizeBytes` 的条目不是文件、没有内容可比，只做结构档比较（bucket/sectionId/skipCode/coverage）。把它报成「判不了内容」是噪音。
5. **`backup --sections extras` 的拒绝不重复实现**：S3 的 `parseSectionsArg` 已交（`OFFLINE_EXCLUDED_SECTIONS` + `core.backupPlan.sectionNotOffline`，提示指向 GUI），S6 只补 README 说明。S10 复核时不要把它记成缺口。
6. **`--absolute` 与 compare 的输入路径**：报告内 `home` 缺省折成 `<dsh-home>`（§3q.2），只有 `--absolute` 才输出绝对路径；`--compare --json` 的 `left.path` / `right.path` 是**用户自己给的输入路径原文**，不折行、不脱敏（不是本机探测结果）。
7. **两份 `AuditFs` 实现共存**（宿主 `src/routes/audit-fs.ts` 用 `node:fs`、CLI `src/cli/audit-fs-node.ts` 用 `node:fs/promises`）：单一来源是冻结的**接口**而不是实现，两份的语义（链接优先判、读不出如实抛、单向围栏）各由自己的测试钉住。合并它们需要把 `FileSystemFacade` 扩出单层 `readdir` + `lstat`，属宿主能力变更，不在本计划内（tech-debt 候补）。
8. **已接受的两个可见性缺口（不假装解决）**：
   - 宿主只回全量 `buckets` + **切片后**的 `entries`，没有 per-`skipCode` 的全量汇总。所以「跳过原因」分组只能是**本页**口径，视图模型用 `scope:'page'` + `scopeNoteKey` 逐层标注，禁止把「本页 3 个」说成「全机 3 个」。要全量明细得给宿主加 `skipTotals` 并动冻结 schema，S8 若确实需要再评估。
   - `src/cli/index.ts` 现 1472 行 / 上限 1478（余 6 行）。S6 已把 `pathExists`/`randomHex4` 下沉到 `src/cli/cli-fs.ts` 换取空间；再加命令前必须先搬，不许上调上限。
9. **S7 的 `CoverageAuditRequest` 只带 `offset`/`limit`**：宿主 POST body 另支持 `includeSessions`，S8 需要时加一个可选字段即可，不必改宿主。

## §3t S11 往返 conformance 交付与 R-1 修复（W6）

`m3-conf` 交付 `tests/conformance/extras-roundtrip.test.ts`（736 行，8 PASS / 1 SKIP）与 README §3.3/§3.4，提交 `a3eb1155`。它把一个「能搬」的声明变成了**可反复跑的门禁**：字节等价、载体不撞名、跳过清单与包内容互补、永久不可写、危险目标逐项确认、幂等、partial 口径、互操作，八条各钉一件用户能感受到的事。

### §3t.1 R-1：嵌套私钥曾静默进包（已修）

S11 的 **EX-10** 抓到一个真泄漏：`isExtrasMemberRel('notes/id.pem') === true` 而 `isSensitiveFileName('notes/id.pem') === true` —— 收集侧只走 `isSensitiveHomeRel()`（`src/utils/paths.ts:208`，只认顶层凭据文件名与 `vault/` 段），管不到任意层级的 `*.pem`/`*.key`/`*.p12`/`*.pfx`/`*.keystore`。后果是最坏的组合：**私钥进了包、目标机又拒写**，两头不成，且在清单上完全看不见。

修法（判据分两层，别合成一个）：

1. `isExtrasMemberRel()` = 顶层未被认领 + 严格路径规则 —— 只回答「能不能进包」；
2. `isExtrasSensitiveRel()` = 上面两条 + （`isSensitiveHomeRel` ∪ `isSensitiveFileName`）—— 回答「允许搬但内容绝不出门」；
3. 收集内核在**单元分组之前**判第 2 层，命中就写一条 `reason:'sensitive'` 的跳过项并 `continue`：**不读、不 stat**，所以清单里的 `bytes` 恒 0（0 = 没量过，不是空文件，与 `too-long` 同口径）；
4. 告警分两类发：预算类走 `adapter.fileSectionByteLimit`（「带不下」），敏感类走新键 `adapter.sensitiveSkipped`（「不许带」）。混报会让人以为私钥是因为体积才没进包，于是去调上限 —— 反向补救。

为什么必须「可见」而不是静默剔除：`meta/extras/excluded.json` 是离线可查的排除清单；一条被悄悄吞掉的私钥，用户永远不知道它曾差点进包。

`EX-03` 的互补断言随之改口径（走查全集必须包含敏感文件，且它落在跳过清单那一侧）；`README §3.4` 的 R-1 行标为已修并写明修法。

### §3t.2 R-2：`§3i ②`（旧版本读新包）登记为**能力缺口**，不是缺陷

`EX-09` 仍是 `test.skip`。`src/core/analyzer.ts` 的 `knownIds = new Set<string>(SECTION_IDS)` 是**编译期常量**，不随 adapter 列表变化 —— 「去掉 extras adapter」的结果是 extras 分区被正常解出却没人消费（**静默丢弃**，比旧版本更糟），而不是产 `unsupportedSections`。要在进程内构造「认识 18 个分区、不认识 extras 的读侧」，必须先有显式的 `knownSectionIds?: readonly string[]` 注入点或读侧版本闸门。本计划**不引入**该注入点：它会把「哪些分区是已知的」从编译期事实降成运行期参数，风险面比这一条断言大。缺口登记在 `tests/conformance/README.md §3.4 R-2`。

### §3t.3 S11 附带查出的两处口径（已写进 README §3.3）

- `APPLY_ORDER` 数组末位是 `self` 而非 `extras`（相位分层所致）；**注册表**里 `extras.applyOrder === 19` 才是末位，两个「末位」不是同一个东西。
- 结构类 `kind:'Error'` 的缺口**没有 `path`**（计划期就没有 `target`），敏感类因为保留 `target.ref` 才有 `path`；断言「每个缺口都有路径」会错。
- 预算四类只构造了 `too-many-entries` 与 `ratio-too-high`（`single-too-large` 与 `total-too-large` 的内存代价对 CI 不合理），四类共用同一份 `DEFAULT_ZIP_SAFETY_LIMITS` 派生，README 已写明「不装懂」。

### §3t.4 验证

`node --test tests/conformance/extras-roundtrip.test.ts` 9 pass / 0 fail / 1 skip；`node --test "tests/conformance/*.test.ts"` 31 pass / 0 fail；`src/adapters/extras.test.ts` + `src/core/engine-locale.test.ts` 30/0；targeted 回归 290/0/1 skip；`npm run typecheck` 0。全量 `npm test` 6292 例里 1 条 `workdir-lock` 失败，单跑绿 —— 与本次改动无关的负载抖动（同 §3r 记录过一次同类）。

## §3u 实机反馈修正（W7 之后：体检误报 413 + 附加文件预览慢）

真机（本机 home：56,863 个未归属条目 / 492 MB）交付后立刻暴露两条，都属于「规格里写对了、实测口径不对」：

### §3u.1 `coverage audit report too large`（P0，功能在真机上完全不可用）

- **现象**：环境页的覆盖面体检固定显示「操作失败」，且在任何文件较多的机器上必然出现。
- **根因**：`src/routes/audit.ts` 在回包前用 `report.totals.entries > 50_000` 直接 413（早期 §3d.4 的「不偷偷截断」被写成了「总数超限就拒绝」）。但**响应体本来就只发一页**（≤ `AUDIT_PAGE_LIMIT_MAX` = 200 条），总量再大也不会撑爆传输 —— 这是拿一个不会被发出去的体积去拒绝请求。
- **修正**：删掉该闸门（常量 `AUDIT_MAX_REPORT_ENTRIES` 一并删除），`partial` / `partialReason` / `totals` 原样透传；「预算一条都没扫到」仍回 `ok:false` + `audit-budget`。用例由「超 50k → 413」改为「总数 5.6 万仍 200 + 只发一页 + totals 如实」。
- **口径**：`audit-too-large` 从此只表示**请求体**超限（POST body > 64 MiB），不再表示报告太大；`src/ui/types.ts` 的注释同步改。

### §3u.2 附加文件预览 7.4 s → 1.7 s（并加 3 s 记忆）

实测拆解（本机，Windows）：`walkExtrasTree` 串行 `readdir` 递归 904 ms；56,863 个成员逐个串行 `stat` 约 6.6 s；合计约 7.4 s —— 而「选择要导出的内容」**每次打开**都会跑一遍预览（`/export-preview` 对每个分区调 `preview()`）。

三处修正：

1. **目录遍历按层并发**（`mapLimit(16)`，BFS 逐层推进）：904 → 184 ms；集合不变、出口排序，产物逐字节等价。
2. **收集拆三段**：并行量体积（`stat`，24 路；实测 20k 次 2356 ms → 841 ms）→ **串行走预算**（纯算术，账目与顺序一字未改）→ 并行读取（8 路，仅 `content` 模式）。顺带修掉一处白付的 I/O：`size` 模式原本每个成员在 `sizeOf` 之后又进 `readMember` 再 `stat` 一次，现在直接用已量到的体积（载荷 `EMPTY_BYTES`、`contentHash:''`，与基类同口径）。
3. **预览短 TTL 记忆（3 s）**：键 = `homeDir` + `includeItems` 指纹；`export()` 主动清空（导出前必现算，绝不拿旧体积下预算），TTL 到点即失效。关掉再打开选择器不再重付整棵树。

结果：`preview` 1.66 s（56,863 files / 30 units / 492.4 MB），TTL 内为 0。

### §3u.3 新增并发原语（`src/utils/map-limit.ts`）

零依赖、保序、有界、全成功语义。放 `utils/` 而不是 `adapters/extras.ts` 里：目录遍历、体积统计、内容读取三处都要用，且它是**纯函数**（有独立 6 条护栏：保序 / 上限真的夹住 / 空输入不启 worker / 抛错必须整体拒绝 / 索引与输入对齐）。不引第三方 `p-limit`（仓库零新增依赖的既有约束）。
