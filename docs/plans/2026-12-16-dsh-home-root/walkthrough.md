# Walkthrough — 为 dsh.dataDirs 增加 dshHome 根

> 状态：done

## 1 改动

- **协议与解析**（`src/core/plugin-data-registry.ts`）：`DATA_DIRS_PROTOCOL_VERSION = 2`、`SUPPORTED_DATA_DIRS_VERSIONS = [1, 2]`、`isSupportedDataDirsVersion`；`KNOWN_DECLARED_AREA_KEYS` 增加 `root`；`PluginDataSource.protocolVersion`；`parseDeclaredAreas` 支持 v2 `root` 解析（顶层缺省 `osHome`、children 继承父根、显式跨根脱离父、非法值 `invalid-root`）、v1 写 `root` 按未知键告警忽略、`dshHome` 路径命中禁认领清单报 `reserved-dsh-path`；`resolveAreaPosition` 增加 v2 归类选项（落在 `$DSH_HOME` ⇒ `dshHome`、OS home ⇒ `osHome`、其余 ⇒ `absolute`；嵌套更具体根优先，重合取 `dshHome`；相对值按声明根基准）；新增 `FORBIDDEN_DSH_HOME_PATHS`、`isForbiddenDshHomeRel`、`isForbiddenDshHomeClaim`。
- **运行时导出/导入**（`src/adapters/plugin-data.ts`、`src/adapters/messages.ts`）：`applyPosition` 全量处理声明来源、按 v2 归类 env/resolve、位置解析后过滤禁认领路径（含 `osHome` 声明经本机前缀映射命中）并产出 `declaration.reserved-dsh-path` 诊断；`analyzeImport` / `applyItem` 对自述声明区域再查禁认领路径；补齐中英文 drop reason 文案与版本措辞。
- **离线与同步核对**（`src/core/backup-plan.ts`、`src/cli/help.ts`）：离线收集复用 `isForbiddenDshHomeClaim` 过滤并留告警；`includeItems` 键改用 `areaKey`（`dshHome` 区域为 `pluginData:@$<rel>`）；帮助文案同步。同步 v2 经 adapter 导出已过滤声明，写侧沿用既有 `isReservedInternalRel` / v2 状态目录闸门，未改同步引擎。
- **工具面**（`scripts/check-plugin-data-declaration.mjs`、`src/cli/doctor.ts`、`docs/contracts/plugin-data-declaration.schema.json`）：支持版本 1/2、schema 增加 `root` 枚举与 `DataDirsVersion` 枚举 `[1, 2]`、离线校验器/doctor 报 `root-requires-v2` / `invalid-root` / `reserved-dsh-path`，doctor 版本支持文案改为 1、2。
- **契约与变更记录**：`docs/contracts/plugin-data-declaration.md`、`plugin-data-declaration.en.md`（新增 2.13 `root`、5.13 禁认领清单，更新版本、根、身份、导入校验、诊断码与能力矩阵）、`bundle-format-v1.md`、`sync-channel-v1.md`、`CHANGELOG.md` 的 `## [Unreleased]`；`docs/audits/agent-context-inventory.generated.md` 由 `node scripts/audit-agent-context.mjs` 重新生成。
- **测试**：新增 `tests/conformance/data-dirs-dsh-home.test.ts`（13 条：协议版本、dshHome 解析/身份/父子/缓存洞/阴影/重叠、env/resolve 归类、三套 `DSH_HOME` 端到端往返、禁认领/敏感双侧、离线归档、Schema/doctor/离线校验器）；更新 `tests/conformance/data-dirs-mvp.test.ts` 的未知版本样本由 2 改为 3。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 类型检查（源码） | `npm run typecheck` | PASS（exit 0） |
| 类型检查（测试） | `npm run typecheck:tests` | PASS（exit 0） |
| 新增 dshHome 契约回归 | `node --test tests/conformance/data-dirs-dsh-home.test.ts` | PASS（13/13） |
| 既有 plugin-data 相关套件 | `node --test src/core/plugin-data-registry.test.ts src/adapters/plugin-data.test.ts src/core/plugin-data-offline.test.ts src/schema/plugin-data-declaration-schema.test.ts src/cli/doctor.test.ts tests/conformance/data-dirs-mvp.test.ts tests/conformance/plugin-data-vectors.test.ts tests/conformance/data-dirs-dsh-home.test.ts` | PASS（当时 145/145；后补 V2-13 后单跑新套件 13/13） |
| 相关 locale / CLI / 插件数据迁移 | `node --test src/core/engine-locale.test.ts tests/i18n-locale-runtime.test.ts tests/cli/cli.test.ts tests/cli/backup-cli.test.ts tests/cli/flags-plugin-data.test.ts tests/core/plugin-data-areas-manifest.test.ts tests/core/plugin-data-root-resolution.test.ts tests/e2e/plugin-data-migration.test.ts` | PASS（65/65） |
| 文档格式 | `npm run docs:lint` | PASS（0 issues） |
| 计划与文档路径自检 | `node scripts/check-plans.mjs`、`node scripts/check-doc-paths.mjs` | PASS（plans OK；missing=0；unlisted=0） |
| 全量门禁 | `npm run check:all` | 首次 FAIL：仅 `audit-agent-context --check` 报 `docs/audits/agent-context-inventory.generated.md` 过期；运行 `node scripts/audit-agent-context.mjs` 重新生成后重跑 PASS（exit 0，含 shape / architecture / docs / css / layout / typecheck） |

未运行：全量 `npm test`（按要求只跑相关测试；已覆盖 plugin-data 全部相关单测/契约/迁移/E2E 与 locale/CLI 文案）；`npm run build` 与 `src/client/bundle-selfcontained.test.ts`（未改 client 或样式，无需重打产物）；`npm run smoke`。

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 版本与兼容 | PASS | V2-01：`DATA_DIRS_PROTOCOL_VERSION=2`；v2+root 通过；v1 行为不变；v1+root 运行时告警忽略 + 离线校验器/doctor 报 `root-requires-v2`；版本 3 三端拒绝 |
| AC2 dshHome 声明语义 | PASS | V2-02/V2-03/V2-04：`root: dshHome` 解析、`@$` 身份与 ref、children 继承/跨根脱离、父子扣除、cache 洞、内置优先阴影、非父子重叠 |
| AC3 env/resolve 归类 | PASS | V2-05/V2-06/V2-13：v2 物理包含归 `dshHome`/`osHome`/`absolute`、嵌套与重合规则、相对值基准、v1 旧口径不变 |
| AC4 安全边界 | PASS | V2-08/V2-09/V2-11/V2-13：禁认领清单覆盖 25 个路径/子路径三端拒绝；v1 `.dsh/profiles` 默认 DSH_HOME 运行时与离线拒绝；敏感文件双侧不可穿过；导入按 `(root, rel)` 精确匹配且 applyItem 复核；内置 `storages` 等来源未被误伤（既有套件 145/145） |
| AC5 跨机往返 | PASS | V2-07：三套 `DSH_HOME`（OS home 外 / 默认 / 自定义）A 机导出、B 机恢复到 B 的 `$DSH_HOME`；包内 ref 为 `@$/dsh-pet/...`、`manifest.areas[].root=dshHome`，不写源机绝对路径 |
| AC6 离线/工具面 | PASS | V2-10 离线归档 `plugin-data/dshHome/...`、`includeItems` `pluginData:@$dsh-pet`；V2-12 Schema `DataDirsVersion` 枚举 `[1,2]`、`AreaRoot` 枚举与两个区域定义引用、v2 正反例离线一致 |
| AC7 质量门 | PASS | `npm run check:all` 最终 exit 0（见上表；首次生成的 inventory 过期已重新生成）；CHANGELOG `[Unreleased]` 已写入新增与安全条目；未 commit/push |

## 4 未验证 / 遗留

- 未在真实 DSH 宿主上安装第三方插件做真机导出/恢复（本仓审计口径同此限制；测试均基于隔离临时目录的真实磁盘门面）。
- 同步 v2 的远端拉取写侧仍沿用既有 `isReservedInternalRel` / v2 状态目录闸门，未为 `pluginData`/`pluginAssets` 增加额外逐对象声明白名单；本轮声明侧禁认领过滤已保证导出对象不含禁认领路径，若后续需要防「恶意远端清单直接写控制面」需另立安全项（也需避免误伤内置 `storages` 同步）。
- 未跑全量 `npm test` / `npm run build` / `npm run smoke`（原因见第 2 节）。
