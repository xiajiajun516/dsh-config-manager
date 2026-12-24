# 自定义数据多规则 · 后端先行（implementation plan）

**Goal:** 在独立工作树 `custom-data-multi-rule`（分支 `custom-data-multi-rule`）里，把 `customData` 从「一份全局 `dataDirs` 列表」升级为「多条可独立创建、独立选择、可随包导入的规则」，先完成全部非 UI 部分；**不做旧格式兼容**（用户 2026-12-25 明确：旧格式与相关代码可删除），新规则文件只认 `rules[]`，旧页面由后续 UI 计划替换。

**依据：** 用户 2026-12-24 需求与决策（按推荐默认值）：规则分组 + 规则内区域下钻；单文件 `rules[]`；规则声明随包、缺失规则预览确认后创建；稳定 id、默认不覆盖；导出/导入/定时备份/同步同口径；规则只装手动声明的 `dsh.dataDirs`；跨规则同路径拒绝。用户另要求本轮先做后端。适用规则指针：`AGENTS.md`、`docs/plans/README.md`、`docs/architecture/sessions-import-export-rules.md`、`docs/architecture/sync-rules.md`、`docs/architecture/profiles-and-packaging-rules.md`、`docs/contracts/custom-data.md`、`docs/contracts/plugin-data-declaration.md`、`docs/contracts/bundle-format-v1.md`、`docs/contracts/sync-channel-v1.md`。

**执行节奏：** Phase 1 = T1–T3（规则模型/存储、API 与扫描、适配器归组与同步授权）；Phase 1 跑完类型检查与相关单测、等你验收后再做 Phase 2 = T4–T5（导出包规则声明、导入分组与缺失规则创建）。每段不跨段预写。

## 0 已核实事实

- 现有规则文件只接受一份声明：`src/core/custom-data-rules.ts` 的 `CustomDataDeclaration` / `parseCustomDataDeclaration` 把 `{ dataDirsVersion?, dataDirs }` 包成 `{ dsh }` 交给 `parseDeclaredAreas`，快照只有一个 `source`；读失败/坏 JSON 走 `fileError`，不抛错。
- `src/adapters/index.ts:76-83` 把 `snapshot.source` 作为**唯一**动态来源交给 `PluginDataAdapter('customData')`；`src/adapters/plugin-data.ts:1925-1938` 的 `attachUnitGroups` 目前用 `source.packages[0] ?? source.id` 作分组名，所以 customData 的所有单元当前都落在同一个 `custom-data` 分组下。
- 单元身份由「根 + 路径」或区域固定 id 派生；`src/core/plugin-data-registry.ts` 的 `packageNamespaceOf` 对非 `declared:` 来源取 `source.id`。固定区域 id 时单元身份形如 `id:<pkg>/<areaId>`，旧的单规则 customData 的 `pkg` 是 `custom-data`；`docs/contracts/custom-data.md` 规定单元 id 为 `customData:<区域身份>`。
- 选择 UI 已支持二级分组与子组三态：`ExportUnit.group`（`src/core/types.ts:253`）、`PlanItem.group`（同文件 949 行）；`src/client/common/data/ContentPicker.tsx` 已有 `groupUnits` / `groupPickState` / `toggleUnitGroup`；`src/ui/selection-model.ts` 的 `sectionsFromPlan` 会把计划项的 `group` 透传给导入选择器。白名单仍是区域单元 id：导出/备份/定时备份用 `includeItems.customData`，同步用 `customDataInclude`（`src/sync/sync-selection.ts`，`customData:` 前缀）。
- 导入白名单只认「本机现有区域」：`src/adapters/plugin-data.ts` 的 `analyzeImport` 用 `allowedEntries(target)` 建立区域表，`applyItem` 再次用同一本地表复核；路径不属于任何本机区域即 `Error`，不会写盘。当前「目标机缺规则」时没有创建规则的路径。
- 同步绝对路径授权 `src/sync/v2/engine/absolute-area-authority.ts` 只读 `readCustomDataRulesSync(...).source` 一个来源；多条规则时需遍历全部来源。
- 改造前 `/custom-data` 路由（`src/routes/custom-data.ts`）GET/PUT 以单份 `{ dataDirsVersion, dataDirs }` 为请求/响应形状，POST 扫描用 `snapshot.source` 计算已认领的顶层目录；旧页面 `src/client/custom-data/CustomDataPage.tsx` 依赖这些形状。用户已确认不兼容旧格式：本计划删除旧扁平 API 与旧单列表形状，旧页面在新 UI 计划落地前不再是可验收入口。
- 快照只收集计划项的 `target`（`src/core/backup.ts` 的 `collectTargets`）；`FILE_BASES.self = 'dsh-config-manager'`，`resolveFileTarget(ctx, 'self', 'custom-data.json')` 正好是规则文件路径。`self` 的 `applyOrder` 是 15，`customData` 是 20（`src/schema/section-registry.ts`），因此两者同包导入时 self 先写。
- 新工作树当前没有 `node_modules`；开工前需在本工作树执行 `npm ci`，之后才能跑 typecheck / node:test。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 一条规则 = 一个分组（`group` 展示名 = 规则名）；选择单元仍是区域，规则内仍可下钻、仍可整组三态勾选；白名单与同步对象身份不改成规则级 | 复用现有 ContentPicker 子组三态与区域白名单；「整条规则选」由子组全选实现；单元 id 改由规则作用域来源派生 |
| 2 | 规则文件直接采用 `{ "rules": [ { "id", "name", "dataDirsVersion"?, "dataDirs" } ] }`，**不读旧单列表 `{ dataDirsVersion, dataDirs }`**；每条规则的来源 id 为 `custom-data-<ruleId>`（区域身份自动带规则作用域） | 单文件写入仍可沿用 mutation lock 与原子写；新规则身份不会彼此撞；用户明确不做旧格式兼容，旧文件不迁移、相关读取/回写代码删除 |
| 3 | 新增可选 `PluginDataSource.groupLabel` 供 `attachUnitGroups` 使用（优先于 `packages[0]`）；规则名只作展示，稳定身份是规则 id | 不把规则名塞进 `packages` 污染既有诊断/pkg 语义；插件声明来源行为不变 |
| 4 | 规则 id 校验为 `[a-z0-9][a-z0-9._-]{0,39}` 且唯一；name 非空且唯一（保存时重复直接 400）；读侧对缺 id/name/重复 id/重复 name 的规则跳过并给诊断 | 规则名是选择器分组的键，同名会把两组 UI 合并；保存时拦住比事后静默丢好 |
| 5 | 同一物理区域被两条规则声明：读侧先声明者生效、后者该区域跳过并诊断；保存（PUT）时整次 400 且零写入 | 符合 D7「保存时拒绝」；读侧仍 fail-safe，不因历史脏文件破坏用户其它规则 |
| 6 | 导出勾选规则时把该规则的声明（id/name/dataDirsVersion/dataDirs）写入 `manifest.customDataRules`；只写本次实际有文件落包的规则；该字段缺省合法（不涉及 customData 的包不产出）。导入时缺失的规则生成可勾选的「创建规则」计划项，以规则文件为 target 进快照；本地同 id 规则定义永不覆盖；同步不自动建规则 | D3 已确认；把规则声明随数据带上是「新机器只拿数据包也能按规则恢复」的前提；target 走 self 规则文件才能被快照/回滚覆盖 |
| 7 | `/custom-data` GET/PUT 只使用 `{ rules, diagnostics }` 新形状；删除旧扁平字段、旧式 PUT 与默认规则兼容分支；页面/客户端类型在后续 UI 计划同步 | 用户确认不兼容旧格式；后端先行期间旧页面不作为验收对象，避免为临时页面保留两套 API |
| 8 | 导出、导入、定时备份、同步内容选择统一按规则分组；备份/同步白名单格式保持区域级不变（D5） | 同源选择模型只改归组元数据，不改持久白名单格式 |

## 2 改动面

- `src/core/custom-data-rules.ts`：多规则文件形状解析（只认 `rules[]`）、每规则一个来源（`id` = `custom-data-<ruleId>`、`groupLabel` = 规则名、保留 `protocolVersion`）、规则元数据校验与诊断、跨规则重复物理区域检测、写文件形状。
- `src/core/plugin-data-registry.ts`：`PluginDataSource` 增加可选 `groupLabel`（只作展示，不进身份/不进包）。
- `src/routes/custom-data.ts`：GET 返回 `rules` + 诊断；PUT 只接收 `{ rules }`，规则元数据错误/跨规则重复返回 400 零写入；POST 扫描按全部规则 source 计算已认领目录；旧扁平字段与旧式 PUT 删除。
- `src/adapters/index.ts`：customData 动态来源返回全部规则 source。
- `src/adapters/plugin-data.ts`：`attachUnitGroups` 优先 `groupLabel`；导入计划项按来源带 `group`（T5 接入包内规则声明时的 staging 与创建项）。
- `src/sync/v2/engine/absolute-area-authority.ts`：从全部规则 source 收集绝对路径根，保持现有受限门面与 fail-closed 判据。
- `src/core/exporter.ts`、`src/schema/types.ts`、`src/schema/manifest.ts`：`manifest.customDataRules` 的产出/类型/宽容校验；只包含至少有一个文件落包的被选规则。
- `src/core/analyzer.ts` 及 `src/adapters/plugin-data.ts`（T5）：导入分析用「本地规则 + 包内缺失规则声明」建立临时区域表，产出每规则一个的可选创建项；apply 时把规则合并进 `custom-data.json`（保留其他规则、同 id 不覆盖、按需生成唯一名称），数据项在缺少规则时安全失败。
- 测试：`src/core/custom-data-rules.test.ts`（扩展现有）、新 `tests/route/custom-data-routes.test.ts`、`src/adapters/plugin-data.test.ts`（或新增同目录 customData 测试）、`src/sync/v2/engine/absolute-area-authority.test.ts`、导出/导入的端到端夹具测试（双规则只选一条、导入缺规则创建与快照回滚）；`src/ui/selection-model.test.ts`、`src/client/common/data/content-picker-indeterminate.test.ts` 若现有 group 行为需要补 customData 用例。
- UI 文件本轮不改：`src/client/custom-data/CustomDataPage.tsx` 与 `src/client/api.ts` 的旧形状在新 API 下不再可用（已知中间态，UI 计划替换页面/类型）；新多规则页面、mockup、客户端文案、command/picker 的规则展示在后续 UI 计划做。

- 文档面：`docs/contracts/custom-data.md`、`docs/contracts/bundle-format-v1.md`、`docs/contracts/plugin-data-declaration.md`、`docs/contracts/sync-channel-v1.md`、`docs/architecture/sessions-import-export-rules.md`、`docs/evidence/sessions-import-export.md`、`CHANGELOG.md`、`README.md`、`README.zh-CN.md`

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 只认新格式 | 不再存在旧单列表 `{ dataDirsVersion, dataDirs }` 的读取/迁移/回写分支；`custom-data.json` 只写 `{ rules }`；`/custom-data` 只用 `{ rules, diagnostics }` 新形状（旧扁平 GET/PUT 删除）；旧页面不再作为本阶段验收对象。 |
| AC2 多规则存储与诊断 | 新 `{ rules }` 支持任意多条规则；每条规则独立解析/诊断，坏规则不拖累其它规则；缺 id/非法 id/重复 id/重复 name 有明确 `code` 与定位；规则来源 id、groupLabel、protocolVersion 正确；读-写-再读一致。 |
| AC3 冲突与 fail-closed | 同物理区域跨规则声明时 PUT 返回 400 且文件零变化；读侧后者区域被跳过并报告；区域白名单/绝对路径声明等既有安全判据保持原样；越界/禁区/无本地规则 absolute 同步仍跳过零写入。 |
| AC4 选择器归组 | 导出、定时备份、同步列出的 customData 单元带 `group = 规则名`，规则内含多个区域时仍可整组三态全选/取消、组内可下钻；白名单仍按现有单元 id 生效，不改变 `includeItems.customData` / `customDataInclude` 的键形；单测覆盖 `group` 透传与三态。 |
| AC5 导出包规则声明 | 导出选中规则后 `manifest.customDataRules` 含且仅含本次有文件落包的规则声明；无 customData 的包不产出该字段且 schema 不因缺字段报错；带 customData 但缺规则声明的旧单规则包不做兼容，按无规则声明拒绝/跳过；manifest 声明不改变 ZIP 内 `custom-data/` 文件路径。 |
| AC6 导入分组与缺失规则创建 | 导入分析能按包内规则分组 data 文件；缺失规则生成可选创建项；选中创建项后 apply 把规则合入规则文件并保留其他规则，且该文件进快照可回滚；不选创建项时数据项安全失败/零写入；本地同 id 规则定义不被覆盖；不自动改 name 冲突（生成唯一名或报告）；absolute/禁区保持显式确认与拒绝。 |
| AC7 验证与记录 | 改完按顺序跑 `npm run typecheck`、相关单测、`npm run build`（若动 client 才需要）与 `npm run check:all`，均通过且 0 违规；契约/架构规则/README/CHANGELOG 同轮更新；`walkthrough.md` 逐条给出 AC 的 PASS/FAIL/NOT VERIFIED 与命令输出证据。 |

## 4 边界 / 风险

- **跨分区副作用**：customData 导入创建规则会改 `self` 的 `custom-data.json`。两者同包时 self 先执行（15 < 20），创建项必须按 apply 时盘面合并、不整文件覆盖；风险在快照/回滚与并发写，T5 必须覆盖「同包选 self + customData」「只选 customData」「创建项被取消」三条测试。
- **不可信包**：`manifest.customDataRules` 来自包内，必须按与本地规则同一套解析/安全判据校验；绝对路径与禁区、overlap、重复区域一律拒绝或跳过，不得因「先创建规则再写数据」放宽既有白名单。
- **身份稳定**：每条规则的 `source.id = custom-data-<ruleId>`，区域单元身份因此带规则作用域。改规则 id 等同于新建规则，会让该规则旧勾选失效；后续 UI 应把 id 设为不可编辑，删除/重建规则需要重新勾选。
- **分组名冲突**：规则名是同组 UI 的 key，保存时拒绝重名；历史文件如已重名，读侧保留但诊断且组内文字需后续 UI 处理（本阶段不静默重命名数据）。
- **旧页面中间态**：后端先行期间旧页面/旧客户端类型与新 API 不匹配，页面暂不可用；UI 计划会替换页面与 API 类型前，不能把本分支当作可发布版本。新规则单元 id 随规则稳定 id 生成，旧白名单/旧勾选不保证延续（用户已确认不要旧格式兼容）。
- **范围控制**：不把插件自带的 `dsh.dataDirs` 合并进用户规则（D6）；同步（D5）只做选择归组，不自动创建规则（D3 只针对导出/导入包）。

## 5 非目标

- 不重做自定义数据页面、不重新出 mockup、不改 React 组件/文案/i18n、不指导后续 UI 的布局（另起 UI 计划，先 mockup 逐屏确认）。
- 不新增规则 CRUD 端点（继续 PUT 整份规则文档；新 UI 计划如需端点再出计划）。
- 不新增数据采集来源、不自动把插件声明的数据目录纳入用户规则、不做市场导入/发布、不做离线 CLI、不改加密/凭据。
- 不改变 `customData` 默认不勾选、仅手动同步、设备相关、风险 high 的安全口径。
