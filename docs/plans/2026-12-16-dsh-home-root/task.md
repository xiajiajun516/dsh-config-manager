# 任务清单 — 为 dsh.dataDirs 增加 dshHome 根

- [x] T1 先写失败测试：`tests/conformance/data-dirs-dsh-home.test.ts` 覆盖版本升级/旧版拒绝、`dshHome` 解析/身份/父子/重叠/cache 洞/阴影、三套 `DSH_HOME` 导出导入往返、禁认领与敏感双侧、离线归档与 doctor/schema；更新 `tests/conformance/data-dirs-mvp.test.ts` 的未知版本样本为 3。验证：`node --test tests/conformance/data-dirs-dsh-home.test.ts` 先红。
- [x] T2 协议与解析：`src/core/plugin-data-registry.ts` 实现 `DATA_DIRS_PROTOCOL_VERSION = 2`、`SUPPORTED_DATA_DIRS_VERSIONS`、`root` 解析与继承/脱离、`isForbiddenDshHomeRel` / `isForbiddenDshHomeClaim`、`resolveAreaPosition` v2 归类、新 drop reason 与 `PluginDataSource.protocolVersion`。验证：`node --test src/core/plugin-data-registry.test.ts tests/conformance/data-dirs-dsh-home.test.ts`。
- [x] T3 运行时导出/导入：`src/adapters/plugin-data.ts` 与 `src/adapters/messages.ts` 接入 `applyPosition` 全量处理与禁认领过滤、导入双侧检查、文案。验证：`node --test src/adapters/plugin-data.test.ts tests/conformance/data-dirs-dsh-home.test.ts`。
- [x] T4 离线与同步核对：`src/core/backup-plan.ts` 禁认领过滤与 `includeItems` 键；核对同步 v2 的 `@$/` 路径与写入闸门，不改同步引擎代码。验证：`node --test src/core/plugin-data-offline.test.ts tests/conformance/data-dirs-dsh-home.test.ts`。
- [x] T5 工具面与 Schema：`scripts/check-plugin-data-declaration.mjs`、`src/cli/doctor.ts`、`docs/contracts/plugin-data-declaration.schema.json` 支持 v2、`root` 与禁认领校验。验证：`node --test src/schema/plugin-data-declaration-schema.test.ts src/cli/doctor.test.ts`。
- [x] T6 契约与变更记录：更新 `docs/contracts/plugin-data-declaration.md`、`plugin-data-declaration.en.md`、`bundle-format-v1.md`、`sync-channel-v1.md` 与 `CHANGELOG.md` 的 `## [Unreleased]`。验证：`node scripts/check-doc-paths.mjs`、`node scripts/check-plans.mjs`。
- [x] T7 收尾验证与 walkthrough：按序 `npm run typecheck` → 相关测试 → `npm run check:all`，完成 `docs/plans/2026-12-16-dsh-home-root/walkthrough.md` 与 AC 判定。
