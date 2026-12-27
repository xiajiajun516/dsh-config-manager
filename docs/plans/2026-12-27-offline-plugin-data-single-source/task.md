# 任务清单 — 离线 CLI 与宿主端 `pluginData` 单一事实源根治

- [x] T1 收口静态文件分区规格与白名单到 `core/`，让 `adapters/*` 与 `src/core/backup-plan.ts` 共用同一份常量
  - 接口：Produces `core/` 静态分区规格与白名单常量；Consumes `adapters/self.ts`、`adapters/plugin-files.ts`、`core/backup-plan.ts`
  - 阻塞：无
  - 步骤：提取共享常量 → 替换适配器与离线侧镜像定义 → 跑 `collection-drift-guard` 与相关单测确认通过
- [x] T2 下沉 `pluginData` 收集与 `encodeRootRef` 编码管线到 `core/`，统一来源合并、过滤与 `ManifestArea[]` 产出
  - 接口：Produces `collectPluginDataEntries`（端口注入 `fs` / `env`）；Consumes `BUILTIN_PLUGIN_DATA_SOURCES`、`scanDeclaredDataSourcesVia`、`encodeRootRef`、`resolveDeclaredOverlaps`
  - 阻塞：无
  - 步骤：写失败测试（断言 `plugin-data/@$/...` 与内置/C 预留根一致收集）→ 下沉实现并接入 `PluginDataAdapter` 与 `backup-plan.ts` → 跑 `plugin-data*` 与 `backup-plan` 单测通过
- [x] T3 下沉 ZIP 装配与出厂敏感兜底出口到 `core/`，让 `exporter.ts` 与 `cli/backup-run.ts` 共用同一装配器
  - 接口：Produces `assembleBackupArchive`；Consumes `SECTION_FILE_PREFIXES`、`isSensitiveHomeRel`、`isSensitiveFileName`、`buildChecksums`、`buildManifest`
  - 阻塞：T2
  - 步骤：抽出共享装配器 → 接入 `exporter.ts` 与 `cli/backup-run.ts` → 验证离线产包携带 `manifest.areas[]` 且出厂脱敏口径一致
- [x] T4 补齐「离线 CLI 导出 ZIP → 宿主端 `analyze` / `PluginDataAdapter.plan()` / `restore` 落盘」端到端集成测试并跑全量门禁
  - 接口：Consumes T1, T2, T3 产出
  - 阻塞：T1, T2, T3
  - 步骤：写跨端恢复集成测试（覆盖 `dsh-tavern` 风格声明 + `osHome` + `cache`/敏感排除）→ 跑 `npm run check:all`、`npm run typecheck:tests`、`npm test`、`npm run smoke` 全绿
