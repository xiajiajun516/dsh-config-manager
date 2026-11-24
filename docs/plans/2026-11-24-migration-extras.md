# 迁移完整性闭环：覆盖体检 + 附加文件分区 + 缺口清单 + 目标机对账

Status: proposed（redteam 6 轮已裁决；第 6 轮新出 2 P0 + 4 P1 已按 §3d 回改，未再复查；3 项待用户裁决 ESC-1/2/3）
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
- 验证顺序：`npm run typecheck` → `npm test` → `npm run build` → `npm run smoke`。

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
| `entries[]` | `sha256` | 内容摘要（复用 `buildChecksums()` 口径）；只写前 16 hex，够 compare 用、不落整值 |

写入顺序：`report/audit.json` 必须在 `buildChecksums()` **之前**进入 entries，否则每个新包都恒定带一条 `unverifiedEntries` 告警。

`--compare A.json B.json` 输出四组：`added` / `missing` / `resized` / `changed`（尺寸相同但 `sha256` 不同），每组条目含 `path`、两侧 `sizeBytes` 与 `sha256`。

**D7 只加 1 条路由 `GET /coverage-audit`，其余复用 `/export-preview`、`/export`、`/import-plan`。**

**D8 体积上限与 `src/utils/zip.ts` 对齐。**
extras 可用预算 = 读侧默认值减去其它分区实际占用：**解压总 ≤ 500 MiB、压缩后累计 ≤ 200 MiB、单文件 ≤ 100 MiB、单文件压缩比 ≤ 200、条目 ≤ 10 000**。超限项进 `manifest.extrasSkipped`（路径 + 体积 + 原因），预览与结果页显示「将带走 N / 超限 K / 目标机已存在 M」。

**D9 extras 逐字节原样、不脱敏。**
导出侧 `scanFileSectionText()` 只报告不改写（`src/core/exporter.ts:110-175`）；扫描顺序由 `this.adapters` 数组顺序决定（`exporter.ts:331`，**不是** `applyOrder`），故由 S3 在 `createAdapters()` 里把 extras 适配器**追加到数组末位**；16 MiB 预算在每次 `scanFileSectionText` 调用内重置（`:156`），不存在跨分区共享，不拿「不抢占预算」当论据。

**D10 跨分区同路径冲突在计划生成期判定（`extras` 相位 0 vs `plugins` 相位 2），命中即升冲突项或强制排除。**

**D11 体检带短 TTL 缓存。**
key = `homeDir + profile + 顶层 mtime 摘要`，TTL 60s；遍历预算 `maxEntries 50_000 / maxMs 8_000 / maxDepth 8`，任一触顶即 `partial: true` 并带错误码 `audit-budget`，冷缓存同样有界。失效调用点写在三处：`src/core/exporter.ts` 导出成功后、`src/core/analyzer.ts` 的 `executeImportPlan()` 成功后、`src/routes/prefs.ts` 设置写入后。

**D12 Windows 口径固定。**
归一化 `/`（`src/utils/paths.ts:9-11`）、大小写不敏感平台折叠比较、8.3 短名不展开、junction 不跟随、盘符与 UNC 直接拒；写回走与恢复同一套 FS 门面。

**假设**
- `Assumption:` extras 被勾选时默认全选所有未归属单元，超限项按 D8 显式列出。
- `Assumption:` 体检卡在「环境 → 维护与诊断」缺省收起。
- `Assumption:` `pendingExportItems` 只存内存、不进 `toPersistedState()` 白名单。

## 4. 执行计划

| # | 步骤 | 写作用域 | 依赖 | 预计(草案) | 验收 |
|---|------|----------|------|-----------|------|
| S0 | 共享强制点：SectionId、注册表条目（§5）、`FILE_BASES`、4 生产点、4 夹具、5 处手抄常量、`manifest.extrasSkipped` 类型与校验、两套字典、市场禁入表、CHANGELOG | `src/schema/types.ts`、`src/schema/section-registry.ts`、`src/schema/manifest.ts`、`src/schema/registry.test.ts`、`src/schema/manifest-schema.test.ts`、`docs/contracts/bundle-manifest.schema.json`、`src/core/backup.ts`、`src/core/backup-plan.ts`、`src/core/backup-plan.test.ts`、`src/client/common/section-labels.ts`、`src/ui/export-flow.ts`、`src/adapters/test-helpers.ts`、`src/sync/transport.test.ts`、`src/ui/test-helpers.ts`、`src/client/locales.ts`、`src/client/locales/`、`src/ui/i18n.ts`、`src/market/types.ts`、`src/market/market.test.ts`、`CHANGELOG.md` | — | 2.5h | `npm run typecheck` 0；`node --test src/schema/registry.test.ts src/schema/manifest-schema.test.ts src/core/backup-plan.test.ts src/market/market.test.ts src/client/common/section-labels.test.ts` 0 |
| S1 | 覆盖地图：根表 + 非文件类落点表 + 跳过表（含 `other-profile` 载体）+ `classifyPath()` | `src/schema/coverage-map.ts`、`src/schema/coverage-map.test.ts` | S0 | 3h | `node --test src/schema/coverage-map.test.ts` 0，含「每分区有映射」「`.env`→unknown」「`profiles/x`→skipped/other-profile」 |
| S2 | 体检引擎：`AuditFs` + `runCoverageAudit()` + 预算三档 + TTL 缓存 | `src/core/coverage-audit.ts`、`src/core/coverage-audit.test.ts` | S1 | 4h | `node --test src/core/coverage-audit.test.ts` 0，含四桶/`partial`/缓存命中 |
| S3 | extras 适配器：单元枚举（排除 profiles）、includeItems、原样字节、链接写 `extras/symlinks.json`、预算对齐、`extrasSkipped` 产出 | `src/adapters/extras.ts`、`src/adapters/extras.test.ts`、`src/adapters/index.ts` | S1,S2 | 5h | `node --test src/adapters/extras.test.ts` 0，含「>100 MiB 单文件进 skipped」「manifest 含 extrasSkipped 时 `validateManifest` 通过」「extras 适配器在 `createAdapters()` 返回数组末位」 |
| S4 | 写入安全 + 缺口接线：`isPathSafe` 复用与专有语义、`collectMigrationGaps()`、analyzer 挂 `gaps/skippedExisting`、跨分区同路径判定、缓存失效两处 | `src/utils/paths.ts`、`src/utils/paths.test.ts`、`src/security/security.test.ts`、`src/core/migration-gaps.ts`、`src/core/migration-gaps.test.ts`、`src/core/analyzer.ts`、`src/core/types.ts`、`src/core/import-gaps.test.ts`、`src/core/exporter.ts`、`src/routes/prefs.ts` | S0 | 6h | `node --test src/utils/paths.test.ts src/security/security.test.ts src/core/migration-gaps.test.ts src/core/import-gaps.test.ts` 0 |
| S5 | 端点 + 计数同步（6 个位置逐项） | `src/routes/audit.ts`、`src/routes/audit.test.ts`、`src/routes/index.ts`、`src/routes/kit.ts`、`src/index.ts`、`AGENTS.md`、`docs/overview.md`、`tests/route/route-parity.test.ts` | S2 | 3h | `node --test src/routes/audit.test.ts` 0；`node --test tests/route/route-parity.test.ts` 0 |
| S6 | CLI：`dcm audit`（`--json/--deep/--out/--absolute/--compare`）、flag 白名单、help 三列、`backup --sections extras` **明确拒绝并给可执行提示**（extras 列入 `OFFLINE_EXCLUDED_SECTIONS`）、命令级正反守卫 | `src/cli/index.ts`、`src/cli/help.ts`、`src/cli/audit.test.ts`、`src/cli/index-guards.test.ts`、`tests/cli/help.test.ts` | S2,S5 | 5h | `node --test src/cli/audit.test.ts src/cli/index-guards.test.ts` 0；`node --test tests/cli/help.test.ts` 0 |
| S7 | 客户端 API + 视图模型（三计数、空态） | `src/client/api.ts`、`src/client/common/routes.ts`、`src/client/common/client-route-parity.test.ts`、`src/ui/coverage-audit-view.ts`、`src/ui/coverage-audit-view.test.ts` | S0,S5 | 3h | `node --test src/client/common/client-route-parity.test.ts src/ui/coverage-audit-view.test.ts` 0 |
| S8 | 诊断卡 + 跨页带入（内存态） | `src/client/recovery/CoverageAuditCard.tsx`、`src/client/recovery/RecoveryPanel.tsx`、`src/client/config-manager.module.css`、`src/client/run-store.ts`、`src/client/run-store.test.ts` | S7 | 4h | `node --test src/client/run-store.test.ts` 0；`npm run build` 0 |
| S9 | 导出/导入界面：预勾选中、冲突、结果页缺口（`ReportView` 只加可选 props） | `src/client/export/ExportView.tsx`、`src/client/import/ImportWizardView.tsx`、`src/client/import/import-wizard-steps.tsx`、`src/client/common/ReportView.tsx` | S8 | 3h | `npm run build` 0；`node --test src/client/bundle-selfcontained.test.ts` 0（build 后） |
| S10 | 契约与文档：bundle 格式两节、已知限制、分区口径、审查记录 | `docs/contracts/bundle-format-v1.md`、`docs/known-issues/known-limits.md`、`DEVELOPERS.md`、`docs/plans/2026-11-24-migration-extras.md` | S3,S4,S5 | 1.5h | `grep -q "extras/" docs/contracts/bundle-format-v1.md` 0 且 `grep -q "report/audit.json" docs/contracts/bundle-format-v1.md` 0 且 `grep -q "extrasSkipped" docs/contracts/bundle-manifest.schema.json` 0 |
| S11 | 往返 conformance：GUI/CLI 清单一致、未知分区只告警、越界路径被拒 | `tests/conformance/extras-roundtrip.test.ts` | S3,S4,S6 | 3h | `node --test tests/conformance/extras-roundtrip.test.ts` 0 |
| S12 | 批量确认排除：`ConflictCollector.resolveAll()` 跳过 `severity:'error'` 项 | `src/ui/conflict-view.ts`、`src/ui/conflict-view.test.ts` | S4 | 1.5h | `node --test src/ui/conflict-view.test.ts` 0，含「error 项不在批量集合」与「非 error 项仍在」两断言 |

互斥已逐文件核对；共享文件全部集中 S0，S5 一次性完成计数变更（无中间红）。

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
- [ ] `node --test tests/conformance/extras-roundtrip.test.ts` 退出码 0；GUI/CLI 清单逐字相同；含 extras 的包读取时未知分区只产生 `warning` 且其余分区照常应用。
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
| R5 体检慢/过期值 | `/coverage-audit` 超 8s，或导出后仍读到旧值 | D11 缓存 + 三处失效；断言用调用计数 |
| R6 跨分区同路径双写 | 同一目标同时被 extras 与 plugins 命中 | 计划生成期判定并升冲突；不靠相位顺序兜底 |
| R7 CLI 与 GUI 漂移 | `extras-roundtrip` 报清单不一致 | 共用 `coverage-map` 与同一 walker |
| R8 市场包夹带未归类数据 | `BANNED_MARKET_SECTIONS` 未含 extras | S0 追加 + `market.test.ts` 断言 |

## 8. 审查记录

- Round 1（redteam）：20 条（P0 6 / P1 9 / P2 5），全部 accept。
- Round 2（redteam）：10 条（P0 2 / P1 4 / P2 4），全部 accept；上一轮 20/20 判定 RESOLVED。
- Round 3（redteam）：RT2 10 条中 8 条 RESOLVED，2 条 STILL-OPEN（RT2-5 批量确认落点、RT2-6 缓存失效断言归属）；本轮新出 3 条（RT3-1 P1 / RT3-2 P2 / RT3-3 P2），全部 accept。
- 第 3 轮后已按轮次上限停止复查。以下 5 条回改**未经第 4 轮验证**：RT2-5（新增 S12 + `src/ui/conflict-view.ts`）、RT2-6（断言移到 S4 拥有的 `src/core/import-gaps.test.ts`）、RT3-1（extras 列入 `OFFLINE_EXCLUDED_SECTIONS`）、RT3-2（D9 依据改为适配器数组末位 + S3 断言）、RT3-3（D6 补 `report/audit.json` 字段表）。执行前请由用户或审计门复核这 5 条。
- 待用户确认（不阻塞）：D8 把「全部带走」限定为「ZIP 可读回上限内 + 超限项显式计数」；若要求真正无上限，另立分包导出（+3 天）。
- 待用户确认（不阻塞）：**ESC-3 `profiles/` 整棵不进单元**。默认只做「报告 + 结果页列出 profile 内未搬文件清单（仅路径/体积，按 profile 分组）」；替代方案是按白名单子路径带出（如 `profiles/<p>/cordis.patch.yml`、`profiles/<p>/package.json`，排除 `node_modules`/`.tmp`/`.scratch`/缓存），代价是目标机 profile 结构可能被半覆盖。

## §3b 第 4 轮新增约束（RT4-n 的落点与验收）

| 约束 | 归属步骤 | 验收（可运行） |
|---|---|---|
| 包内元数据**按固定相对路径**识别（`extras/symlinks.json`、`extras/excluded.json`、`report/audit.json`），不按 basename；同名用户文件不被遮蔽 | S1 常量；S3 注入 entries 时不经单元；S4 按常量剔除 id | `node --test src/adapters/extras.test.ts` 断言：导出条目里**有** `extras/symlinks.json` 但**无**对应单元；`node --test src/core/import-gaps.test.ts` 断言：导入后目标机无 `extras/symlinks.json`，且计划项不含它；顶层用户文件 `symlinks.json` 仍作为普通单元出现 |
| `--compare` 增 `changed` 桶（尺寸同、`sha256` 不同） | S2 算摘要；S6 输出 | `node --test src/cli/audit.test.ts` 断言：同尺寸不同内容进 `changed` 而非漏报 |
| 结构化分区覆盖不到的**同源内容**也要可解释：`settings.yaml` 的注释/未注册 namespace/`!!js` 块、`cordis.patch.yml` 的裸 `!!js` 由 `plugins` 只搬 patch 行 | S1 地图标 `partiallyCoveredBy`；S4 每个文件一条 `partialCoverage` 缺口 | `node --test src/schema/coverage-map.test.ts` 断言：`settings.yaml` → `covered` 且带 `partiallyCoveredBy:'settings'`；`node --test src/core/import-gaps.test.ts` 断言：包内含 `cordis.patch.yml` 时产出 `partialCoverage` 缺口且 `severity==='error'`（不自动覆盖、但在界面上给「原样搬 / 跳过」逐条选择） |
| 体检端点有界：`maxEntries 50_000 / maxMs 8_000 / maxDepth 8`，触顶 `partial:true` + `audit-budget` | S2 引擎；S5 端点 | `node --test src/routes/audit.test.ts` 断言：注入慢 fs 桩后端点在有界时间返回 `partial:true`，不挂住 |
| 10k 条目：**同一路径分页**（`GET /coverage-audit` 与 `POST /coverage-audit` 用同一 path 的 method 分发，满足 D7 单路由）；`/import-plan` 返回摘要 + 首页（`limit=200`），逐条裁决按 `offset` 续取 | S5 端点；S7 视图模型；S9 界面 | `node --test src/routes/import.test.ts` 断言：10k 计划首屏响应 < 2 MiB 且 `nextOffset` 正确；`node --test src/ui/coverage-audit-view.test.ts` 断言：摘要行 ≤ 200 且含「已折叠 N 项」 |
| 「已复制但未生效」独立一类：`needsInstall`（命中 `plugins/` 等已知需安装目录） | S4 缺口；S9 结果页 | `node --test src/core/import-gaps.test.ts` 断言：含 `plugins/` 单元的包产出一条 `needsInstall` 而非「成功且零告警」 |
| 「已存在（skipExisting）」进缺口清单，逐条带 `path` + 目标机 `sizeBytes`/`sha256` | S4 缺口；S9 结果页 | `node --test src/core/import-gaps.test.ts` 断言：目标机已存在 3 个文件时产出 3 条 `existingTarget` 缺口，不是只有一个计数 |
| `report/audit.json` 在 `buildChecksums()` 之前入包 | S2 产出；S3 打包顺序 | `node --test src/core/import-gaps.test.ts` 断言：`analyzeImport()` 返回的 `unverifiedEntries.length === 0`（该字段在 `src/core/analyzer.ts:334` 构造，断言必须在 core 层） |
| `FILE_BASES.extras = ''` + `HOME_ROOT_SECTIONS` 加 extras | S0 | `node --test src/core/backup-plan.test.ts` 断言：extras 目标解析为 `${homeDir}/<rel>` |

## §3c 第 5 轮结构性裁决（覆盖 S 表依赖列与版本/界面缺口）

**依赖列更正**（S 表原值不足，按此表执行）：S4 追加 `S1`、S6 追加 `S1`、S9 追加 `S4`、S10 追加 `S6`、S8 追加 `S5`（对账复用同一 path 的 POST）。其余依赖不变。

**版本 = MINOR**（新增公开分区 + 公开路由方法 + 公开 CLI 命令 = 兼容新增）。四处同步由 S0 拥有并验收：`package.json.version` ≡ `src/index.ts` 的 `PLUGIN_VERSION` ≡ `package-lock.json` 根 `version` 与 `packages[""].version` ≡ `docs/contracts/compat-matrix.md` 顶部声明行；前三处由 `tests/packaging-contract.test.ts` 的 V-1 钉住，声明行由 `scripts/check-doc-versions.mjs` 钉住。S0 作用域追加这四个文件 + `docs/contracts/compat-matrix.md`。

**目标机对账进界面**：`/coverage-audit` 单 path 双方法——`GET` 出本机体检，`POST { mode:'compare', a, b }` 吃两份 `report/audit.json` 文本返回 `added/missing/resized/changed`。`CoverageAuditCard` 内两个文件选择器（用户手动挑两台机器的报告）+ 差异表。S8 作用域含该卡与其视图模型函数，验收 `node --test src/ui/coverage-audit-view.test.ts` 断言「同尺寸不同内容进 `changed`」。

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
6. **S0 验收补两条命令**：`node --test tests/packaging-contract.test.ts`（V-1 钉三处版本）与 `node scripts/check-doc-versions.mjs`（钉 `compat-matrix.md` 声明行）；`docs/contracts/bundle-manifest.schema.json` 里「17 个分区」的描述改为「由 `SECTION_IDS` 派生」，该文件进 S0 作用域。
7. **`--compare` 四桶**：§6 里旧的 `added/missing/resized` 三桶表述作废，一律为四桶（含 `changed`）。
8. **压缩预算有断言**（RT4-2 收口）：用 250 MiB 不可压缩内容跑导出→导入闭环，断言导出侧要么拒绝要么写入 `extrasSkipped`，且导入侧不抛 `utils.zip.compressedTotalExceeded`；另断言单文件压缩比 > 200 走同一条路径。
9. **`coverage` 字段是「部分覆盖」的唯一表达**（RT4-3 收口）：`class` 闭集仍是 `covered|skipped|unknown`，部分覆盖用 `entries[].coverage:'partial'` + `coveredBy/partiallyCoveredBy`；任何下游不得把 `class==='covered'` 直接当「已完整迁移」。

## §8 追加：Round 4

- Round 4（redteam）：上轮遗留 5 条判定 **5/5 RESOLVED**；新出 10 条（RT4-1…RT4-10，P0 2 / P1 5 / P2 3），全部 accept，已落 §3b 与 D3/D4/D6/D8/D11。
- 新增两条 P0：包内元数据被当单元写回（RT4-1）、`maxCompressedBytes 200 MiB` 未纳入预算（RT4-2）。

## §8 追加：Round 5

- Round 5（redteam）：Round 4 十条判定 **5/10 RESOLVED，5 条仍开放**（RT4-1 导出侧无断言、RT4-2 压缩预算无验收、RT4-3 验收对象写错且 `covered` 语义越界、RT4-5 分页与 2 MiB 互斥、RT4-10 解析器无落点）；新出 10 条（RT5-1…RT5-10，P0 1 / P1 5 / P2 4）。
- 已回改：包内元数据改按固定相对路径识别（RT5-7）；`/coverage-audit` 改 GET+POST 双方法承载对账与分页（RT5-5、RT4-5）；`settings.yaml`/`cordis.patch.yml` 从「判成 covered」改为「留在 extras + `partiallyCoveredBy` + `partialCoverage` 缺口 + 逐条原样搬/跳过」（RT5-1、RT4-3）；「已存在」进逐条缺口（RT5-6）；版本 MINOR + 四处同步（RT5-3）；依赖列补 5 条边（RT5-2）；i18n 键归属清单（RT5-10）；断言移回 core 层（RT5-9）；状态行与 compare 断言同步（RT5-8）。
- 未回改（待第 6 轮判定是否需要）：RT5-4 的 `profiles/` 范围已升为 **ESC-3** 交用户裁决，不自行扩大搬迁面。

## §8 追加：Round 6（最后一轮）

- Round 6（redteam）：RT4 重开 5 条解决 **2/5**（仍开放 RT4-2 压缩预算无断言、RT4-3 `covered` 语义、RT4-10 解析器落点）；RT5 解决 **8/10**（仍开放 RT5-3 S0 验收缺命令、RT5-8 compare 三桶残留）；新出 6 条 P0/P1（RT6-1…RT6-6）。
- 已按 §3d 回改全部 6 条 + 收口 3 条遗留：端点名改回真实的 `POST /api/dsh-config-manager/plan`（RT6-1）、「原样搬」改建模为 `kind:'Conflict'`（RT6-2）、S9 拥有导入向导源码（RT6-3）、分页加 `planId` 缓存与单次 analyze 断言（RT6-4）、POST body 64 MiB 上限（RT6-5）、S5←S1（RT6-6）、压缩预算断言（RT4-2）、`coverage` 字段表达部分覆盖（RT4-3）、`src/schema/audit-report.ts` 独立落点（RT4-10）。
- 轮次上限已到，按用户指令停止复查。**未经第 7 轮验证**的就是 §3d 这 9 条修正本身；执行第一件事应是跑 §3d 里点名的 4 条 `node --test` 把口径钉住，再开工。
