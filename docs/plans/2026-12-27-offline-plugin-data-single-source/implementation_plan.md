# 离线 CLI 与宿主端 `pluginData` 单一事实源根治（implementation plan）

**Goal:** 将 `pluginData` 的来源发现、过滤、路径编码（`encodeRootRef`）、文件分区白名单与 ZIP 装配/清单生成收口到 `core/` 单一事实源，让离线 CLI 产出的备份 ZIP 与宿主端 100% 同构且可直接经宿主恢复（解决 `flizzywine/dsh-tavern#2320`）。

**依据：** `flizzywine/dsh-tavern#2320`（`v0.19.1` 复测反馈）、`docs/contracts/plugin-data-declaration.md`、`AGENTS.md`、`docs/architecture/core.md`。

## 0 已核实事实

- `src/core/backup-plan.ts:563` 离线导出 `pluginData` 时手拼了 `${prefix}${area.root}/${norm}`（产出 `plugin-data/dshHome/...`）；而宿主端 `src/adapters/plugin-data.ts:1731` 与 `src/core/exporter.ts:533` 使用 `encodeRootRef(area.root, rel)`（`dshHome` 编码为 `@$/<rel>`、`osHome` 为裸 `<rel>`，产出 `plugin-data/@$/...`）。
- `src/adapters/plugin-data.ts:2301` 导入规划调用 `splitRootRef(ref)`（`src/core/plugin-data-registry.ts:919-947`）解码：`dshHome/...` 因不以 `@$/` 开头被判成 `root: 'osHome'`，随后在 `areaOfPath` 校验失败（`area === null`），触发 `adapter.pluginDataPathNotAllowed`，导致离线 ZIP 14 项全被拒绝、写入 0 项。
- `src/core/backup-plan.ts:412`（`resolvePluginDataAreas`）仅调用 `scanDeclaredDataSourcesVia`，未合并 `BUILTIN_PLUGIN_DATA_SOURCES`、C 预留根（`$DSH_HOME/plugin-data/<pkg>/`）与 `resolveDeclaredOverlaps`，与 `PluginDataAdapter` 的收集范围不一致。
- `src/cli/backup-run.ts:124-140` 自行调用 `buildChecksums` / `buildManifest` / `writeZip`，未复用 `src/core/exporter.ts:488-558` 的文件分区出厂敏感兜底与 `manifest.areas[]` 生成。
- `src/core/backup-plan.ts:204-246` 单独定义了 `SELF_OFFLINE_FILES`、`PLUGIN_FILES_OFFLINE_FILES` 及静态 `SECTION_SPECS`，与 `src/adapters/self.ts` / `src/adapters/plugin-files.ts` 分离。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 抽纯 `core/` `pluginData` 收集引擎（端口注入 `fs`/环境），供 `PluginDataAdapter` 与 `backup-plan.ts` 共用 | 满足 CLI 不引入 DSH 宿主门面与 `depcruise` 分层约束，同时消除来源合并、过滤、编码的双份实现 |
| 2 | 在 `backup-plan.ts` 与 `pluginData` 引擎中统一调用 `encodeRootRef(area.root, norm)`，不在导入端对 `dshHome/...` 做兼容猜测 | `osHome` 下可能存在真实 `~/dshHome/...` 目录，保持 `encodeRootRef`/`splitRootRef` 的无歧义可逆性 |
| 3 | 将文件分区 ZIP 装配（出厂敏感兜底 + `SECTION_FILE_PREFIXES` 拼装 + `checksums` + `manifest.areas[]`）下沉为 `core/` 共享函数，供 `exporter.ts` 与 `cli/backup-run.ts` 共用 | 保证离线与宿主端产出的 ZIP 字节结构、脱敏兜底与 `manifest` 字段完全一致 |
| 4 | 将静态文件白名单与目录规格（`SELF_CONFIG_FILES`、`DEFAULT_PLUGIN_FILE_WHITELIST` 等）收口到 `core/` 单一常量，移除离线镜像数组 | 从结构上消除双份白名单漂移风险 |
| 5 | 新增「离线 CLI 导出 ZIP → 宿主端 `analyze` + `PluginDataAdapter.plan()` + `restore` 落盘」端到端集成测试 | 补齐跨端契约闭环，防止未来任意一侧改动导致不兼容 |

## 2 改动面

- `src/schema/backup-specs.ts`（新）：文件类分区静态规格与白名单单一事实源（`SELF_BASE_DIR`、`SELF_CONFIG_FILES`、`DEFAULT_PLUGIN_FILE_WHITELIST`、`PLUGIN_FILES_DEFAULT_COLLECT_DIR`）。
- `src/core/plugin-data-declared.ts`：新增共享 `pluginData` 来源合并、预留根收集、`encodeRootRef` 编码与 `ManifestArea[]` 构建函数（`isReservedSelfPackage`、`collectReservedRootSourcesVia`、`mergePluginDataSources`、`encodePluginDataArchiveEntry`、`buildPluginDataAreaManifest`）。
- `src/core/backup-plan.ts`：消费 `src/schema/backup-specs.ts` 与 `src/core/plugin-data-declared.ts`，并新增 `finalizeBackupEntries` 统一 ZIP 尾部 `checksums.json` + `manifest.json`（含 `areas[]`）装配。
- `src/adapters/plugin-data.ts`、`src/adapters/self.ts`、`src/adapters/plugin-files.ts`：改为消费上述单一事实源。
- `src/cli/backup-run.ts`、`src/core/exporter.ts`：改为调用 `finalizeBackupEntries` 统一装配归档。
- `src/core/backup-plan.test.ts`、`src/core/plugin-data-offline.test.ts`、`tests/conformance/data-dirs-dsh-home.test.ts`：更新路径断言并新增「离线 CLI 导出 ZIP → 宿主端 `extractSectionsMerged` + `PluginDataAdapter.analyzeImport` + `applyItem` 恢复」端到端闭环测试。
- 文档面：无（内部重构对齐既有 `docs/contracts/plugin-data-declaration.md` 契约，不改对外协议）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 离线 `collectBackupEntries` 对 `dshHome` 与 `osHome` 区域产出的 ZIP 条目名与 `encodeRootRef` 一致（`plugin-data/@$/...` 与 `plugin-data/<rel>`），不再出现 `plugin-data/dshHome/...` / `plugin-data/osHome/...` |
| AC2 | 离线 CLI 导出包含 `dsh-tavern` 风格 `dsh.dataDirs`（`dshHome` + `cache` 子目录 + `exclude`）的 ZIP 后，经宿主端 `analyze` → `PluginDataAdapter.plan()` → `restore` 可正常写入全部预期文件且保留冲突/排除语义 |
| AC3 | 离线与宿主端共享同一套 `pluginData` 来源合并（内置来源 + C 预留根 + `dsh.dataDirs` + 重叠收敛）、静态文件白名单与 ZIP 装配/出厂敏感兜底，`manifest.areas[]` 一致生成 |
| AC4 | `npm run check:all` 0 违规，`npm run typecheck:tests`、`npm test`、`npm run smoke` 全部通过 |

## 4 边界 / 风险

- `PluginDataAdapter` 独有的宿主能力（`absolute` 根 `absoluteFsOf`、SQLite WAL 快照、`targetUnreadable` 写前探测）仍保留在适配器层或通过可选端口注入，离线端继续安全跳过 `absolute` 与 `envOverrides` 区域。
- `src/adapters/plugin-data.ts` 与 `src/core/backup-plan.ts` 需注意文件体积棘轮（`check:shape` / `tests/file-size-ratchet.test.ts`），下沉拆分恰好有助于降低单文件体积。

## 5 非目标

- 不在导入端添加对旧版 `v0.19.1` 离线错误路径 `plugin-data/dshHome/...` 的猜测兼容。
- 不在本轮新增离线 CLI 从 ZIP 恢复整包的独立命令（恢复入口仍为宿主端导入）。
