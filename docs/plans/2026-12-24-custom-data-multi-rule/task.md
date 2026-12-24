# 任务清单 — 自定义数据多规则 · 后端先行

执行节奏：Phase 1 = T1–T3；Phase 1 通过类型检查与相关单测并等用户验收后，再做 Phase 2 = T4–T5。

- [x] T1 多规则模型与存储：在 `src/core/custom-data-rules.ts` 实现 `rules[]` 新形状（不读旧单列表）、规则来源（`custom-data-<ruleId>`、`groupLabel`）、规则元数据校验与诊断、跨规则重复物理区域检测；在 `src/core/plugin-data-registry.ts` 给 `PluginDataSource` 增加可选 `groupLabel`；扩写 `src/core/custom-data-rules.test.ts` 并更新 `docs/contracts/custom-data.md`｜验证：`node --test src/core/custom-data-rules.test.ts` → 5/5 PASS
  - 接口：Consumes 无；Produces `CustomDataRulesSnapshot`（含 `rules` / `sources` / 结构化诊断）、`parseCustomDataRules`、`writeCustomDataRules`；`PluginDataSource.groupLabel?`
  - 阻塞：无
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T2 规则 API（只新形状）：在 `src/routes/custom-data.ts` 实现 GET 返回 `rules` + `diagnostics`、PUT 只接受 `{ rules }`、规则元数据/跨规则重复冲突 400 零写入、POST 扫描按全部规则来源计算；删除旧扁平字段/旧式 PUT；新增 `tests/route/custom-data-routes.test.ts`，更新 `docs/contracts/custom-data.md` 与路由测试夹具/计数快照（如命中）｜验证：`node --test tests/route/custom-data-routes.test.ts tests/route/route-parity.test.ts tests/route/route-fence.test.ts` → 4/4 + 15/15 PASS
  - 接口：Consumes T1 的 `CustomDataRulesSnapshot`；Produces GET/PUT/POST `/api/dsh-config-manager/custom-data` 的新形状与 400 诊断
  - 阻塞：T1
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T3 适配器归组、来源与同步授权：改 `src/adapters/index.ts` 让 customData 动态来源返回全部规则来源；改 `src/adapters/plugin-data.ts` 的 `attachUnitGroups` 优先用 `groupLabel`（并确认导出/预览/备份/同步单元带的 group 正确）；改 `src/sync/v2/engine/absolute-area-authority.ts` 遍历全部规则来源；补 `src/adapters/plugin-data.test.ts`、`src/sync/v2/engine/absolute-area-authority.test.ts` 的多规则分组/规则作用域单元身份/无本地规则 fail-closed 用例｜验证：`node --test src/adapters/plugin-data.test.ts src/sync/v2/engine/absolute-area-authority.test.ts src/core/selection-model.test.ts src/ui/selection-model.test.ts src/client/common/data/content-picker-indeterminate.test.ts` → 149/149 PASS
  - 接口：Consumes T1 的规则来源与 `groupLabel`；Produces 按规则名的 `ExportUnit.group`、多规则绝对路径授权集合、规则作用域来源 id 下的单元身份
  - 阻塞：T1
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T4 导出包携带规则声明：在 `src/core/types.ts` / `src/schema/manifest.ts` / `src/core/exporter.ts` / `src/adapters/plugin-data.ts`（或适配器可选能力）加入 `manifest.customDataRules`，只写本次实际导出文件中涉及的规则声明；字段缺省合法但不为带 customData 的旧单规则包补兼容；补导出夹具测试（双规则只选一条、预算/过滤掉文件的规则不入清单、无 customData 时无该字段）；更新 `docs/contracts/bundle-format-v1.md`、`docs/contracts/custom-data.md`、`docs/contracts/plugin-data-declaration.md`｜验证：`node --test tests/core/custom-data-rules-export.test.ts` → 3/3 PASS；`npm run typecheck` PASS
  - 接口：Consumes T1/T3 的规则来源与 area/unit 清单；Produces `Manifest.customDataRules` 与导出侧过滤规则
  - 阻塞：T1, T3
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T5 导入按规则分组与缺失规则创建：在 `src/adapters/plugin-data.ts`（及 `src/core/backup.ts` 的根表修正）实现导入分析时合并「本地规则 + 包内缺失规则声明」建立临时白名单、plan item 的 `group`、每缺失规则一个可勾选创建项（target 为 `@$/dsh-config-manager/custom-data.json`、`mergeTarget`）、apply 时合并规则（保留其它规则、同 id 不覆盖、唯一名）、数据项在规则未创建时安全失败；self 分区在包带 `customDataRules` 且含 customData 时跳过 `custom-data.json` 整文件导入；覆盖缺失规则创建、同 id 本地规则、self 跳过、合并写冲突守卫、快照回滚、重叠拒绝等测试；适配器级双规则导出/导入夹具已覆盖（完整 Importer E2E 未跑，记录在 walkthrough）；更新 `docs/contracts/custom-data.md`、`docs/contracts/bundle-format-v1.md`、`docs/contracts/bundle-manifest.schema.json`、`docs/contracts/sync-channel-v1.md`、`docs/architecture/sessions-import-export-rules.md`、`docs/evidence/sessions-import-export.md`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md` 的 Unreleased｜验证：`node --test tests/adapters/custom-data-rule-import.test.ts` → 7/7 PASS；相关 node:test 73/73、同步回归 65/65；`npm run typecheck` PASS；`npm run check:all` 见 walkthrough
  - 接口：Consumes T4 的 `Manifest.customDataRules` 与 T1 的规则解析/写形状；Produces 导入计划创建项类型/语义、规则合并写入、快照 target
  - 阻塞：T4
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
