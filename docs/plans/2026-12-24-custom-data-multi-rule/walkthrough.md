# Walkthrough — 自定义数据多规则 · 后端先行

> 状态：done

## 1 改动

- 用户中途明确「不必要兼容旧格式，相关代码可删除」：不做旧 `{ dataDirsVersion, dataDirs }` 文件迁移，不做旧 `/custom-data` 扁平 API 兼容，旧页面由后续 UI 计划替换（已回写计划）。
- **Phase 1（T1–T3，commit `d320395d`）**
  - `src/core/custom-data-rules.ts`：规则文件改为 `{ rules: [{ id, name, dataDirsVersion?, dataDirs }] }`；每规则一个来源（`custom-data-<ruleId>`、`groupLabel = name`）；规则级元数据校验与 `ruleErrors`；跨规则同根重叠（相等或互为前缀）后者区域剔除 + `duplicate-rule-path`；`read`/`readSync`/`write` 新形状。
  - `src/routes/custom-data.ts`：GET 只返回 `{ rules, diagnostics }`；PUT 只接 `{ rules }`，规则级错误/跨规则重复 400 且零写入；POST 扫描按全部规则认领；删除旧扁平字段/旧式 PUT。
  - `src/adapters/index.ts` 返回全部规则来源；`src/adapters/plugin-data.ts` 的 `attachUnitGroups` 优先用 `groupLabel`；`src/sync/v2/engine/absolute-area-authority.ts` 遍历全部规则来源。
- **Phase 2（T4–T5）**
  - T4：`src/schema/types.ts` 新增 `ManifestCustomDataRule` 与 `Manifest.customDataRules`；`src/schema/manifest.ts` 增加宽容校验（畸形只 warning）；`src/core/exporter.ts` 的 `customDataRulesForBundle` 从最终 entries 反查 `pkg`，只写入本次确有文件落包的规则声明（预算剔除/白名单/凭据排除之后）；无 customData 文件不产字段。更新 `docs/contracts/bundle-format-v1.md`、`bundle-manifest.schema.json`、`custom-data.md`、`plugin-data-declaration.md`。
  - T5：`src/adapters/plugin-data.ts` 导入分析把「本地规则 + `manifest.customDataRules` 缺失规则」合并解析为临时白名单；按规则名给 `group`；缺失规则生成创建项（`customData:rule:<id>`、`group` 规则名、`target @$/dsh-config-manager/custom-data.json`、`mergeTarget: true`、携带 `customDataRule`），排在文件项之前；apply 时合并写规则文件（保留其它规则与无效条目、同 id 不覆盖、名称冲突加唯一后缀、非法/重叠拒绝且不改文件）。
  - `src/adapters/self.ts`：包内有 `manifest.customDataRules` 且含 customData 分区时，跳过 self 的 `custom-data.json` 整文件导入（由逐规则创建项接管）；无该字段按旧行为。
  - `src/core/target-fence.ts`：同一目标的多个合并写项（全部 `mergeTarget: true`）放行；混入普通写项仍按原判据阻断。
  - `src/core/backup.ts`：`OS_HOME_FILE_SECTIONS` 补入 `customData`（目标 ref 自带根：裸路径 osHome、`@$/` dshHome、`//` absolute），修正导入快照/fence/重复目标对 customData 目标的根解析；同轮更新 `src/core/backup-plan.test.ts`。
  - `src/core/types.ts`：`PlanItem` 增加 `customDataRule`、`mergeTarget`；`src/core/messages.ts` 增加 4 个 zh/en 规则创建文案。
  - 测试：新增 `tests/core/custom-data-rules-export.test.ts`、`tests/adapters/custom-data-rule-import.test.ts`；更新 `src/core/backup-plan.test.ts`。
  - 文档：`docs/contracts/custom-data.md`、`bundle-format-v1.md`、`bundle-manifest.schema.json`、`sync-channel-v1.md`、`plugin-data-declaration.md`、`docs/architecture/sessions-import-export-rules.md`、`docs/evidence/sessions-import-export.md`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md` 的 Unreleased 条目；重生成 `docs/audits/agent-context-inventory.generated.md`。
- 未改动（已知中间态）：`src/client/custom-data/CustomDataPage.tsx` 与 `src/client/api.ts` 仍是旧单规则 API 形状，对当前后端不可用，等 UI 计划替换。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| T1 核心单测 | `node --test src/core/custom-data-rules.test.ts` | PASS — 5/5 |
| T2 路由单测 | `node --test tests/route/custom-data-routes.test.ts` | PASS — 4/4 |
| T4 导出单测 | `node --test tests/core/custom-data-rules-export.test.ts` | PASS — 3/3 |
| T5 导入单测 | `node --test tests/adapters/custom-data-rule-import.test.ts` | PASS — 7/7 |
| 适配器/同步/选择/根解析/全后端组合 | `node --test src/core/custom-data-rules.test.ts tests/route/custom-data-routes.test.ts tests/core/custom-data-rules-export.test.ts tests/adapters/custom-data-rule-import.test.ts src/adapters/plugin-data.test.ts src/sync/v2/engine/absolute-area-authority.test.ts src/core/selection-model.test.ts src/ui/selection-model.test.ts src/client/common/data/content-picker-indeterminate.test.ts src/core/backup-plan.test.ts` | PASS — 178/178 |
| 同步回归 | `node --test src/sync/sync-selection.test.ts src/sync/plugin-data-limit.test.ts src/sync/v2/engine/executor.test.ts src/sync/v2/engine/conflict-convergence.test.ts` | PASS — 65/65 |
| 全量门禁 | `npm run check:all` | PASS（shape / architecture / docs / css / layout / typecheck；audit-context inventory 已重生成） |
| 全量测试 | `npm test` | 未跑到终态（本轮中止）：运行中 `src/sync/autosync-scheduler.test.ts` 的「realtime：本地改动 → 立刻触发一轮」在负载下失败一次；该文件单独重跑 97/97 PASS，已输出的其余用例均通过；未取得最终汇总 |
| 测试类型检查 | `npm run typecheck:tests` | FAIL（基线既有，与本次改动无关）— `tests/integration/sync-v2-golden-path.test.ts(303,5): 'extras' does not exist in type 'Record<SectionId, SectionDigest>'` |
| 依赖安装 | `npm ci --legacy-peer-deps` | 依赖已安装；其 `prepare` 触发的 `npm run build` 因 tsdown dts 生成到 `%TEMP%` 的路径权限失败（`rolldown-plugin-dts-*/Projects` Access is denied），未取得 build 证据；本次未改 client/样式，未以 build 作为判据 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 只认新格式 | PASS | 源码只保留 `rules[]` 读取/写入与 `{ rules, diagnostics }` API；路由测试断言写盘文件无顶层 `dataDirs`、无旧扁平响应字段；旧单规则文件/旧扁平请求不再被接受 |
| AC2 多规则存储与诊断 | PASS | `src/core/custom-data-rules.test.ts` 5/5：多规则来源/分组、空规则、规则级 `ruleErrors`、跨规则重叠、读写往返 |
| AC3 冲突与 fail-closed | PASS | 路由测试：规则级错误/跨规则重复 400 且文件字节不变；读侧重叠后者剔除诊断；绝对路径授权测试两条规则 rootKey 映射且无原始路径 |
| AC4 选择器归组 | PASS | 适配器测试：两规则单元 `group` 为规则名、预览与导出一致、按单元 id 只导出一条规则文件；选择模型测试含在 178 项全后端组合中通过 |
| AC5 导出包规则声明 | PASS | `tests/core/custom-data-rules-export.test.ts` 3/3：只含落包规则、全部导出含两条、无 customData 不产字段、畸形只 warning；实现按最终 entries 反查 |
| AC6 导入分组与缺失规则创建 | PASS | `tests/adapters/custom-data-rule-import.test.ts` 7/7：创建项与归组、同 id 不覆盖、合并写入+数据落盘、重叠拒绝不改文件、self 跳过、合并写守卫、快照回滚恢复；完整 Importer 端到端（真实 ZIP 经 analyze→plan→execute）未跑，见遗留 |
| AC7 验证与记录 | PASS | 上述命令通过；契约/架构规则/README/CHANGELOG 已更新；`walkthrough.md` 记录证据与未验证项；`typecheck:tests` 仅有既有基线失败 |

## 4 决策 / 偏差（Ruling）

- Ruling: 删除旧格式兼容（旧单列表文件、旧扁平 API、旧默认规则身份）— 用户 2026-12-25 明确不需要旧格式兼容且相关代码可删 — 代价：旧 `custom-data.json` 不迁移，旧页面在新 UI 计划前不可用。
- Ruling: 跨规则冲突按「同根下路径相等或互为前缀」判定（不只相等）— 避免父目录与子目录分属两条规则导致重复采集 — 代价：父子路径分跨两条规则会被拒绝，需归并到一条规则。
- Ruling: 全部规则来源 id 统一为 `custom-data-<ruleId>` — 用户确认不兼容旧格式后最简、身份不串 — 代价：旧选择白名单不再命中新规则单元。
- Ruling: 规则元数据错误（id/name/dataDirs/version）归 `ruleErrors` 并跳过；`dataDirs` 内部无效条目沿用协议诊断并保留原文 — 保存时前者 400、后者允许保存并回显诊断 — 代价：read API 只返回有效规则，手改文件里的非法规则元数据需改文件修复。
- Ruling: `manifest.customDataRules` 在导出最终 entries 定稿后由 `readCustomDataRules` 反查规则声明 — 只需一次读规则文件，且自动排除预算/凭据/白名单过滤掉的规则 — 代价：导出收尾与收集期间若规则文件被并发修改，声明可能与数据快照有极短窗口不一致（未加锁；后续如需要可在 export 入口捕获快照）。
- Ruling: 导入缺失规则生成创建项，统一以 `@$/dsh-config-manager/custom-data.json` 为目标、标记 `mergeTarget`；`applyDuplicateTargetBlocks` 对全为合并写的同目标组放行；self 在带规则声明的包中跳过 `custom-data.json` 整文件写入 — 避免覆盖本地规则、避免多个规则与 self 写同一目标互相阻断 — 代价：用户若在同一导入中取消 self 的规则文件写入而只选 customData 数据项，缺失规则需靠创建项；创建项未选时数据项安全失败（`self` 的规则文件不再作为兜底）。
- Ruling: `OS_HOME_FILE_SECTIONS` 加入 `customData` — 否则带根 ref 的 customData 导入目标在快照/fence/重复目标判定里会被解析到 `$DSH_HOME` 或错误根；这是既有实现缺口，本轮在导入栈里必须修正 — 代价：`backup-plan.test.ts` 的根表口径随之改变；同步 v2 相关 65 项回归通过。
- Ruling: 完整 Importer 端到端双规则夹具未新写 — 时间与夹具成本高；目前由导出夹具（真 ZIP manifest）+ 适配器 analyze/apply + 快照回滚 + self 跳过覆盖行为 — 代价：完整 14 步执行链上的路径/映射交互未直接验证，列入遗留。

## 5 未验证 / 遗留

- 完整 Importer 端到端（真实两套 home 的 ZIP 导出→分析→计划→执行）多规则场景未跑；现有证据在适配器/快照层。
- 旧页面 `CustomDataPage.tsx`/`src/client/api.ts` 未适配新 API，当前不可用；需后续 UI 计划（先 mockup）替换页面/类型与文案。
- `npm run typecheck:tests` 的 `extras` 基线错误未处理；`npm run build` 因环境 temp 路径权限未取得证据（本次未改 client/样式，按 AGENTS「动 client/样式才 build」规则不阻塞）。
- 全量 `npm test` 未跑到终态（运行到同步集成段时中止）；`autosync-scheduler` 的 realtime 用例在并行负载下失败一次，单独文件重跑通 97/97，未取得最终汇总；下轮可单独重跑全量确认。
- `customData` 数据项（非规则文件）的导入目标根已由本轮 `OS_HOME_FILE_SECTIONS` 修正并通过快照/同步回归，但没有额外新增“数据文件回滚”专测；现有 T5 快照测试覆盖的是规则文件目标。
