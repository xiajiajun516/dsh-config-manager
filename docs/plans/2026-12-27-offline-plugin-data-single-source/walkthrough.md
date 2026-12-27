# Walkthrough — 离线 CLI 与宿主端 `pluginData` 单一事实源根治

> 状态：done

## 1 改动

- 新增 [backup-specs.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/schema/backup-specs.ts) 作为 `SELF_BASE_DIR`、`SELF_CONFIG_FILES`、`DEFAULT_PLUGIN_FILE_WHITELIST`、`PLUGIN_FILES_DEFAULT_COLLECT_DIR` 的单一事实源；[self.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/adapters/self.ts)、[plugin-files.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/adapters/plugin-files.ts) 与 [backup-plan.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/core/backup-plan.ts) 统一引用。
- 在 [plugin-data-declared.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/core/plugin-data-declared.ts) 中沉淀共享函数：`isReservedSelfPackage`、`collectReservedRootSourcesVia`、`mergePluginDataSources`、`encodePluginDataArchiveEntry`、`buildPluginDataAreaManifest`，由 [plugin-data.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/adapters/plugin-data.ts) 与 [backup-plan.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/core/backup-plan.ts) 共同复用。
- 在 [backup-plan.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/core/backup-plan.ts) 中新增共享 `finalizeBackupEntries`，由 [exporter.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/core/exporter.ts) 与 [backup-run.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/cli/backup-run.ts) 共同复用，统一产出 `checksums.json`、`manifest.json` 及 `manifest.areas[]`。
- 更新 [backup-plan.test.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/core/backup-plan.test.ts)、[plugin-data-offline.test.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/core/plugin-data-offline.test.ts) 与 [data-dirs-dsh-home.test.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/tests/conformance/data-dirs-dsh-home.test.ts)，并在 [plugin-data-offline.test.ts](file:///D:/Projects/personal/dsh-config-manager-offline-plugin-data/src/core/plugin-data-offline.test.ts) 新增离线导出 ZIP 经宿主端 `extractSectionsMerged` + `PluginDataAdapter.analyzeImport` + `applyItem` 恢复的端到端测试。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 全量门禁 | `npm run check:all` | PASS（0 违规，含 `check:shape`、`check:architecture`、`check:docs`、`check:css`、`check:layout`、`typecheck`） |
| 测试类型检查 | `npm run typecheck:tests` | PASS（0 错误） |
| 冒烟测试 | `npm run smoke` | PASS（12/12 通过） |
| 全量单测 | `npm test` | PASS（9532 条测试：9528 pass，0 fail，4 skipped） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `backup-plan.test.ts`、`plugin-data-offline.test.ts`、`data-dirs-dsh-home.test.ts` 均验证产出 `plugin-data/@$/...` 与 `plugin-data/<rel>` |
| AC2 | PASS | `plugin-data-offline.test.ts`「跨端闭环」用例验证离线 ZIP 经 `extractSectionsMerged` + `PluginDataAdapter.analyzeImport` + `applyItem` 完整落盘且跳过 `cache`/排除文件 |
| AC3 | PASS | `backup-plan.ts`、`plugin-data.ts`、`exporter.ts`、`backup-run.ts` 统一复用 `core/` 与 `schema/backup-specs.ts` 单一事实源 |
| AC4 | PASS | `npm run check:all`、`npm run typecheck:tests`、`npm run smoke`、`npm test` 全部通过 |

## 4 决策 / 偏差（Ruling）

- `Ruling: 将静态白名单放在 src/schema/backup-specs.ts、将共享 pluginData 收集/装配函数合并进既有 src/core/plugin-data-declared.ts 与 src/core/backup-plan.ts，而不是在 src/core/ 新建 3 个平铺文件 — 受 check:layout 对 src/core 平铺文件数上限（234）的棘轮约束，且现有模块职责天然承接 — 若未合并则 check:layout 阻断失败。`

## 5 未验证 / 遗留

- 无
