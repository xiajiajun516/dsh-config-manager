# Walkthrough — 自定义数据多规则 · 后端先行

> 状态：进行中

## 1 改动

- 用户中途明确「不必要兼容旧格式，相关代码可删除」，已回写计划：不做旧 `{ dataDirsVersion, dataDirs }` 文件迁移，不做旧 `/custom-data` 扁平 API 兼容，旧页面由后续 UI 计划替换。
- T1 `src/core/custom-data-rules.ts`：改为 `{ rules: [{ id, name, dataDirsVersion?, dataDirs }] }` 单文件多规则；每规则一个来源（`custom-data-<ruleId>`、`groupLabel = name`）；规则元数据（id/name 唯一、版本、dataDirs 数组）校验与 `ruleErrors`；跨规则同根重叠（相等或互为前缀）后者区域剔除 + `duplicate-rule-path` 诊断；`read`/`readSync`/`write` 同步新形状；`src/core/plugin-data-registry.ts` 增加可选 `PluginDataSource.groupLabel`。
- T2 `src/routes/custom-data.ts`：GET 只返回 `{ rules, diagnostics }`；PUT 只接收 `{ rules }`，规则级错误/跨规则重复 400 且零写入；POST 扫描按全部规则的已收集区域认领顶层目录；删除旧扁平字段/旧式 PUT；新增 `tests/route/custom-data-routes.test.ts`。
- T3 `src/adapters/index.ts` 返回全部规则来源；`src/adapters/plugin-data.ts` 的 `attachUnitGroups` 优先使用 `groupLabel`；`src/sync/v2/engine/absolute-area-authority.ts` 遍历全部规则来源；补多规则分组/选择/绝对路径授权测试。
- 文档：重写 `docs/contracts/custom-data.md`（多规则文件/API/分区/同步约束）、改 `docs/contracts/plugin-data-declaration.md` 的用户规则形状说明；重生成 `docs/audits/agent-context-inventory.generated.md`。
- 未改动（已知中间态）：`src/client/custom-data/CustomDataPage.tsx` 与 `src/client/api.ts` 仍是旧单规则 API 形状，对当前后端不可用，等后续 UI 计划替换。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| T1 核心单测 | `node --test src/core/custom-data-rules.test.ts` | PASS — 5/5 |
| T2 路由单测 | `node --test tests/route/custom-data-routes.test.ts` | PASS — 4/4 |
| T3 适配器/同步/选择模型 | `node --test src/adapters/plugin-data.test.ts src/sync/v2/engine/absolute-area-authority.test.ts src/core/selection-model.test.ts src/ui/selection-model.test.ts src/client/common/data/content-picker-indeterminate.test.ts` | PASS — 149/149 |
| 关联回归 | `node --test src/core/custom-data-scan.test.ts tests/route/route-parity.test.ts tests/route/route-fence.test.ts` | PASS — 15/15 |
| 全量门禁 | `npm run check:all` | PASS — shape/architecture/docs/css/layout/typecheck 全通过（首次因 audit-context inventory 过期失败，重生成后通过） |
| 测试类型检查 | `npm run typecheck:tests` | FAIL（基线既有，与本次改动无关）— `tests/integration/sync-v2-golden-path.test.ts(303,5): 'extras' does not exist in type 'Record<SectionId, SectionDigest>'` |
| 依赖安装 | `npm ci --legacy-peer-deps` | 依赖已安装；其 `prepare` 的 `npm run build` 因 tsdown dts 生成到 `%TEMP%` 的路径权限失败（`rolldown-plugin-dts-*/Projects` Access is denied），未取得 build 证据 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 只认新格式 | PASS | 源码只保留 `rules[]` 读取/写入与 `{ rules, diagnostics }` API；路由测试断言写盘文件无顶层 `dataDirs`、无旧扁平响应字段 |
| AC2 多规则存储与诊断 | PASS | `src/core/custom-data-rules.test.ts` 5/5：多规则来源/分组、空规则、规则级 `ruleErrors`、跨规则重叠、读写往返 |
| AC3 冲突与 fail-closed | PASS | 路由测试：规则级错误/跨规则重复 400 且文件字节不变；读侧重叠后者剔除诊断；绝对路径授权测试 2 条规则 rootKey 映射且无原始路径 |
| AC4 选择器归组 | PASS | 适配器测试：两规则单元 `group` 为规则名、预览与导出一致、按单元 id 只导出一条规则文件；选择模型测试 149 项通过 |
| AC5 导出包规则声明 | NOT VERIFIED | 属 Phase 2（T4） |
| AC6 导入分组与缺失规则创建 | NOT VERIFIED | 属 Phase 2（T5） |
| AC7 验证与记录 | NOT VERIFIED | Phase 1 的 typecheck/check:all 已通过；README/CHANGELOG/架构规则与完整构建待 Phase 2 收尾；`typecheck:tests` 有上述基线失败未消除 |

## 4 决策 / 偏差（Ruling）

- Ruling: 删除旧格式兼容（旧单列表文件、旧扁平 API、旧默认规则身份）— 用户 2026-12-25 明确不需要旧格式兼容且相关代码可删 — 代价：旧 `custom-data.json` 不迁移，旧页面在新 UI 计划前不可用。
- Ruling: 跨规则冲突按「同根下路径相等或互为前缀」判定（不只相等）— 避免两条规则分别声明父目录与子目录导致同一批文件被重复采集 — 代价：父子路径分属两条规则的合法愿望会被拒绝，需归并到一条规则。
- Ruling: 全部规则来源 id 统一为 `custom-data-<ruleId>`（不再保留 `custom-data` 单规则来源身份）— 用户确认不兼容旧格式后最简、身份不串 — 代价：旧选择白名单不再命中新规则单元。
- Ruling: 规则元数据错误（id/name/dataDirs/version）归 `ruleErrors` 并跳过该规则；`dataDirs` 内部无效条目沿用协议诊断并保留原文 — 保存时前者 400、后者允许保存并回显诊断 — 代价：read API 只返回有效规则，手改文件里的非法规则元数据需改文件修复。

## 5 未验证 / 遗留

- Phase 2（T4/T5）未开始：`manifest.customDataRules`、导入缺失规则创建、快照/回滚与导出/导入端到端夹具。
- 旧页面 `CustomDataPage.tsx`/`api.ts` 未适配新 API，当前不可用；需 UI 计划（先 mockup）。
- `npm run typecheck:tests` 的 `extras` 基线错误未处理；`npm run build` 因环境 temp 路径权限未取得证据（Phase 2 收尾前需换 `TEMP`/`TMP` 或环境修复后重跑）。
