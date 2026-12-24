# issue #179：新增「自定义数据」分区，彻底移除 extras 与覆盖体检（implementation plan）

**Goal:** 用一个用户自声明的「自定义数据」分区（独立规则页 + 未声明目录的发现清单）取代 `extras` 兜底，并彻底删除 `extras` 分区与覆盖体检整套（引擎、CLI、schema、UI、测试、活文档）；旧备份里的 `extras/` 导入时忽略。**绝对路径（`allowOutsideHome`）数据支持同步**（按 §6 的 sync v2 设计）。

**依据：** issue #179；用户 2026-12-24 的决策（独立新分区 / 彻底删除 extras 与覆盖体检 / 旧 extras 忽略 / 发现清单 / 规则页入口为三个内容选择器 + 命令面板、不放环境页 / 规则直接复用完整 `dsh.dataDirs` 协议 v1/v2 含 `env`、`resolve`、`allowOutsideHome` / **1B：另开设计实现绝对路径同步** / 2A：接受删覆盖体检后的诊断降级 / 3A：发现清单只列顶层目录 / 4A：以本计划作为 #179 的替代方向收口）；可行性验证（2026-12-24，见 §0 与 `.tmp/spike-179/` 临时 spike）；适用规则见 `AGENTS.md`、`docs/architecture/sessions-import-export-rules.md`、`docs/architecture/client-ui-rules.md`、`docs/architecture/sync-rules.md`、`docs/contracts/plugin-data-declaration.md`。

## 0 已核实事实

- 现状分区：`SectionId`（`src/schema/types.ts:18-27`）含 `extras`；`section-registry.ts` 的 `extras` 为 applyOrder 20、`deviceSpecific`、`syncOptIn:'off'`、`defaultIncluded:false`、`riskTier:'high'`、payload `files`（`extras/`）。`pluginData`/`pluginAssets` 已按 `dsh.dataDirs` 区域 + 内置来源提供区域大小/勾选（`src/core/plugin-data-registry.ts`、`src/ui/backup-schedule.ts:223-300`）；`pluginData` 已是 `syncOptIn:'manual'`。
- `extras` 实现分散在 adapter（`src/adapters/extras.ts` 及测试）、core（`exporter.ts`、`backup.ts`、`backup-plan.ts`、`import-gaps.ts`、`extras-import-hooks.ts`、`executable-entries.ts`、`core/types.ts` 的 `ManifestExtrasSkipped`/`extrasSkipped`）、sync v2（`contracts.ts`、`object-path-resolver.ts`、`executor.ts`、`runtime.ts` 等）、UI（`extras-confirm-view.ts`、`import-extras-view.ts`、`selection-model.ts`、locales、`ConflictList.tsx` 等）、market（`BANNED_MARKET_SECTIONS` 含 `extras`）、docs/contracts/evidence 与多处测试（含 `tests/conformance/extras-roundtrip.test.ts`）。`src`+`tests` 中提及 `extras` 的文件共 **99** 个。
- 覆盖体检：引擎 `src/core/coverage-audit.ts`、schema `src/schema/coverage-map.ts` / `src/schema/audit-report.ts`、路由 `src/routes/audit.ts` / `audit-fs.ts`、CLI `src/cli/audit.ts` / `audit-fs-node.ts` / `audit-compare.ts`、UI `src/client/recovery/CoverageAuditCard.tsx`（挂在「环境 › 健康」下钻 `RecoveryPanel.tsx:206-216`）/ `src/ui/coverage-audit-view.ts` / `src/client/styles/widgets/coverage.css`、环境页预热 `src/client/environment/use-environment-profiles.ts:21`、client api/routes 常量、locale `coverageAudit.*`、测试与文档（`docs/evidence/coverage-audit.md` 等）。相关引用还出现在 `src/client/recovery/use-environment-health.ts`、`src/core/analyzer.ts:34,1006` 与 `src/core/exporter.ts:48,645`（`clearCoverageAuditCache`）、`src/core/exporter.ts:18`（`PACKAGE_META_PREFIX` 来自 coverage-map）、`src/core/boot-paths.ts`、`src/routes/kit.ts`、`src/routes/recovery.ts`、`src/utils/cache/scan-cache.ts`、`src/sync/text-merge.test.ts`、`src/routes/env-scan-cache.test.ts`、`src/cli/index.ts:164-166`（audit 专属 flags）等；`src`+`tests` 相关文件共 **46** 个。
- `self` 分区是固定白名单 `SELF_CONFIG_FILES`（`src/adapters/self.ts`：`sync/sync-selection.json`、`sync/ui-prefs.json`、`sync/backup-schedule.json`、`market/market-config.json`、`exports/.backup-notes.json`），`defaultIncluded:true`、`portable`、`syncOptIn:'off'`；规则文件加入该白名单即可随自身配置默认导出。
- 选择模型：导出/定时备份用 `includeItems`（`src/core/types.ts:39`）按区域单元白名单；同步选择用按分区字段（`pluginDataInclude` / `pluginAssetsInclude`，`src/sync/sync-selection.ts`、`src/routes/sync.ts`）；`ContentPicker` 被导出、定时备份、同步内容共用。
- 页面模式：主导航固定 4 项（`src/client/shell/use-nav-overflow.ts` 的 `NAV_ITEMS`：home/library/sync/environment）；导出/导入/市场/历史/关于都是 task view（`runStore` + `ConfigManagerSection.openTask`，命令面板 `src/ui/commands.ts`）。环境页只有健康/档案/空间三子视图；覆盖体检卡在健康下钻里。
- `dsh.dataDirs` 协议已由 `src/core/plugin-data-registry.ts` 的 `parseDeclaredAreas`（`:2100`）/ `parseDeclaredDataDirs`（`:2384`）实现，支持 v1/v2 字段：`root`、`id`、`label`、`path`、`include`、`exclude`、`children`、`env`、`resolve`、`required`、`backup`、`role`、`allowOutsideHome`；离线校验脚本 `scripts/check-plugin-data-declaration.mjs` 与 `docs/contracts/plugin-data-declaration.md` 是其契约。`allowOutsideHome` 走宿主受限绝对路径通道；包内绝对路径写成 `//...`；`env`/`resolve`/`path` 的优先级与环境变量覆盖跳过规则都在该协议中。
- 可行性 spike（`.tmp/spike-179/parse-spike.mjs`）：`parseDeclaredAreas` 对 issue #179 的五个目录（`dshHome` root v2）→ 5/5 areas、无 dropped/warnings；单文件 `.gitconfig`（`osHome`）解析成功；`env`+`allowOutsideHome`+`children` 解析成功；`../escape` 只丢该条（`dropped: invalid-path`）且合法条目保留。**协议函数目前只接受插件 `package.json` 的 `{ dsh: {...} }` 形状，用户规则文件需要抽出共用纯函数。**
- 文件/目录：`PluginDataArea` 注释与 adapter 实现支持「文件或目录同形」（`src/adapters/plugin-data.ts:1609-1620` 的 `isRegularFile(facade, scanRoot)` 分支；`tests/conformance/data-dirs-mvp.test.ts:1378` 有单文件 absolute 用例），但契约文档写「每个元素描述一个目录」（`docs/contracts/plugin-data-declaration.md:15`）——需要同轮把文档对齐到实现，否则自定义规则的单文件用途没有契约依据。
- 绝对路径能力：导出/备份/跨机恢复有 conformance 全链路（`tests/conformance/data-dirs-mvp.test.ts:1197`，目标机路径不同判 Error/零写入在 `:1289-1305`，符号链接/系统禁区拒绝在 `:1326`；宿主 `absoluteFsOf` 在 `src/index.ts:632`）。**现有同步 v2 不支持绝对路径**：`src/sync/v2/engine/object-path-resolver.ts:26` 只有 `dshHome|osHome`，`:108` 直接拒绝以 `/` 开头的路径；spike 实测 `//D:/GameData/media/x.bin` → `{ok:false,reason:'absolute'}`；恢复侧抛 `unsafe object path`（`src/sync/v2/engine/host-restore.ts:161`）；`src/sync` 内无 `allowOutsideHome`/`absoluteFsOf` 支持。同步 v2 的路径解析/目标解析/版本恢复/undo 都经 `resolveObjectPath`（`host-restore.ts:161,217`、`local-object-index.ts`、`version-catalog.ts`），是新增绝对路径能力的集中改造点。
- 旧 extras 容错：v1 备份 manifest 对未知分区只给 warning（`src/schema/manifest.ts:190`），提取侧对未知 `manifest.sections` 记 `unsupportedSections`、对无归属前缀的归档条目 `continue`（`src/core/analyzer-integrity.ts:231-257`）→ 旧 ZIP 的 extras 忽略可行；但 **sync v2 的 v1 快照读取会把未注册 section id 当 corrupt**（`src/sync/v2/model/manifest.ts:558`），旧 sync 快照需要专门特判。
- 跳过项可见性：现有 `extrasSkipped` 只在 manifest/exporter/extras-import-hooks 使用，导入侧出告警（`src/core/extras-import-hooks.ts:87-110`），导出结果 UI 未见直接展示；`customDataSkipped` 需要在导出结果/结果页新增呈现接线，不能只写 manifest。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 新增独立分区 `customData`（中文「自定义数据」/英文 "Custom data"），在 SectionId 与 registry 中替换 `extras`；放在 `extensions` 组、payload `files`（前缀 `custom-data/`）、沿用 applyOrder 20、`deviceSpecific` / `syncOptIn:'manual'` / `defaultIncluded:false` / `riskTier:'high'` / `configSnapshot:false` | 用户选「独立自定义分区」；不并入 pluginData/pluginAssets |
| 2 | 规则文件 `$DSH_HOME/dsh-config-manager/custom-data.json` 加入 `SELF_CONFIG_FILES`，内容使用 **完整 `dsh.dataDirs` 协议**：`{ dataDirsVersion: 1\|2, dataDirs: [...] }`，字段、校验、诊断与插件 `package.json` 的 `dsh.dataDirs` 完全同一套；解析复用 `parseDeclaredAreas` / `parseDeclaredDataDirs` 的逻辑（抽出「解析一份 dsh.dataDirs 声明」的公共纯函数，供插件包与用户规则共用，不复制第二套解析/校验）；单条非法只跳过该条并给结构化诊断 | 用户确认按完整协议；规则可原样复制插件条目；避免两套规则语言 |
| 3 | 规则归属固定为 `customData` 分区，不按 `role` 分到 pluginData/pluginAssets：`role:'config'` 与 `role:'assets'` 的规则区域都进 `customData`；`role:'cache'` 与 `backup:'skip'` 仍按协议不采集；`role` 只作展示/默认提示。协议字段全部按原语义：`root`、`env`、`resolve`、`children`、`include`、`exclude`、`required`、`backup`、`allowOutsideHome`；**文件或目录区域同形**（单文件规则按实现语义支持，并同步修正契约文档） | 用户确认完整协议；spike/现有 conformance 已验证单文件与高级字段可表达；保持与插件声明同一语义，仅分区归属不同 |
| 4 | 规则页为独立 task view（kind `custom-data`）；主入口 = 导出 / 定时备份 / 同步内容三个内容选择器中 `customData` 分区组头的「管理自定义数据…」；次入口 = 命令面板 `customData.open`；不加主导航 tab、不在环境页放入口 | 用户要求独立页面；入口放在使用点；环境页保持干净 |
| 5 | 页面包含：手选目录（图形化目录选择器，支持选到主目录外并在规则里自动设 `allowOutsideHome:true` + 必填 `id`；单文件可手写规则添加）、手写规则（按协议编辑全部字段，`env`/`resolve`/`children` 可展开）、发现清单（扫描未声明目录 → 每行「加入」生成规则）；规则保存前按协议校验 | 用户明确要发现候选清单 + 手写规则 + 手选目录；单文件已验证可表达但发现清单只列目录 |
| 6 | 发现清单由只读扫描接口完成：扫 `osHome` 与 `dshHome` **顶层目录**中未被已知分区/pluginData 区域/已有规则认领的条目（顶层单文件不自动列入，用户可手写规则表达），忽略表（原 extras/coverage-map 的顶层排除与敏感文件判定）迁入新扫描模块；带时间/条目/深度预算，只出 path/root/bytes/fileCount，不写盘、不读内容、不跟随链接 | 用户选 3A；替代被删除的覆盖体检“发现未归属数据”的作用；不误带任何东西；单文件走手写规则 |
| 7 | 每个协议区域（含 `children`，文件/目录）是一个 unit（`customData:<区域身份>`）；导出/备份走 `includeItems.customData`，**导出/备份/导入支持 `allowOutsideHome` 绝对路径**（`//…` 包内编码 + 受限绝对通道；跨机路径不一致整块拒绝）；**同步按 §6 设计**：仅 sync v2（Git/WebDAV/S3）支持 `osHome`/`dshHome`/绝对路径区域，`@abs/<rootKey>/<rel>` 命名空间 + 本地规则授权；Gist(v1) 同步不支持 `customData`；同步只允许手动、绝不自动；`customDataInclude` 与 `pluginDataInclude` 同三态语义 | 用户选 1B：实现绝对路径同步（独立设计见 §6），复用 `absoluteFsOf` 与跨机路径校验 |
| 8 | 彻底删除 `extras`：SectionId/registry/adapter/hooks/视图/标签/打包/同步/市场禁用清单/文档/测试；删除 `manifest.extrasSkipped`，新增可选 `manifest.customDataSkipped`（同形：path+bytes+reason）用于跳过报告；**旧包里的 `extras/` 在读取时忽略（不报错、不写入）**：v1 备份 ZIP 靠未知分区 warning/未知前缀忽略；sync v2 读取旧 v1 快照时对旧 `extras` section id 做显式「旧分区忽略」特判（不放宽其它未知 section 的校验） | 用户要求彻底删除 + 旧包忽略；保留旧包可读性且不扩大安全面的放宽 |
| 9 | 彻底删除覆盖体检：引擎/schema/路由/CLI `dcm audit`/UI 卡片与下钻/CSS/locale/环境页预热/client API 常量/测试/活文档；历史 plans、audits、archive 不改写；route parity 快照更新 | 用户要求连体检引擎、CLI、schema/测试/文档一起删 |
| 10 | 诊断替代口径：`customDataSkipped` 必须在导出完成结果/结果页可见（不只写 manifest）；发现清单展示顶层候选；各分区既有 skipped/failed/warnings 继续呈现；**不再提供覆盖体检那种全 home 递归的 covered/skipped/unknown 总览（用户选 2A，明确接受）**；同步跳过项（无授权/路径不符/Gist 不支持等）在同步预览/结果中报告 | 删覆盖体检的能力取舍要写清，避免「又变成静默省略」 |
| 11 | 不改插件版本号、不发版；CHANGELOG Unreleased 同轮更新；issue #179 修复后回评论、标 `awaiting-release`、登记台账；推送/PR 只在用户明确要求时做 | 仓库发布与 issue 流程规则 |
| 12 | 绝对路径同步按 §6 实施：仅 sync v2、`@abs/<rootKey>/<rel>` 对象路径、本地规则 fail-closed 授权、absolute unit 必须显式列入 `customDataInclude`；Gist/v1 同步不支持 `customData` | 用户选 1B；复用 `absoluteFsOf` 与跨机路径校验，不把原始绝对路径暴露到远端对象路径 |

## 2 改动面

- schema / 注册表：`src/schema/types.ts`（SectionId 换 `extras`→`customData`；删 `ManifestExtrasSkipped` / `extrasSkipped`；加 `ManifestCustomDataSkipped` / `customDataSkipped`）、`src/schema/section-registry.ts`（新分区条目、复合标签/分组、白名单与同步口径）、`src/schema/manifest.ts`、`src/schema/registry.test.ts`、`docs/contracts/bundle-manifest.schema.json`、`docs/contracts/bundle-format-v1.md`。
- 规则存储与协议复用：新增 `src/core/custom-data-rules.ts`（读 `custom-data.json`、协议校验诊断、保存/序列化）；把 `src/core/plugin-data-registry.ts` 的 `dsh.dataDirs` 声明解析抽成可共用纯函数（插件 `package.json` 与用户规则共用同一份 schema/诊断/亲和规则）；`src/adapters/self.ts` 的 `SELF_CONFIG_FILES` 加 `custom-data.json` 并更新 self 测试/文档；`docs/contracts/plugin-data-declaration.md` 修正「每个元素描述一个目录」为文件/目录同形（与实现及单文件 conformance 对齐）。
- 采集与导入：新增 `src/adapters/custom-data.ts` + 测试（按协议解析区域：`root`/`env`/`resolve`/`children`/`include`/`exclude`/`required`/`backup`/`allowOutsideHome`；复用 pluginData 的区域解析/受限绝对路径通道；`role:'cache'` 与 `backup:'skip'` 不采集、`config`/`assets` 都进 `customData`；文件与目录区域同形；lstat-only、敏感排除、预算、单元大小/缺失、导入不默认覆盖）；新增 `src/core/custom-data-scan.ts` + 测试（顶层目录候选清单扫描、排除表与预算）；接线 `src/adapters/index.ts`、`src/core/exporter.ts`、`src/core/backup.ts`、`src/core/backup-plan.ts`、`src/core/import-gaps.ts`、`src/core/executable-entries.ts`、`src/core/types.ts`、`src/ui/import-gaps-view.ts` 与导出结果 UI（`customDataSkipped` 可见）等。
- 删除 extras：删 `src/adapters/extras.ts`、`src/core/extras-import-hooks.ts`、`src/ui/extras-confirm-view.ts`、`src/ui/import-extras-view.ts`、`tests/conformance/extras-roundtrip.test.ts` 与所有 `extras` 分支/测试/标签；`src/market/types.ts` 的 `BANNED_MARKET_SECTIONS` 由 `extras` 换 `customData`；`manifest` 读取兼容旧 `extras/`、`sections.extras`、`extrasSkipped`（忽略并测试）；按 **99 个** `extras` 引用文件逐一销账（含 `src/core/backup.ts`、`analyzer.ts`、`exporter.ts`、`import-gaps.ts`、`executable-entries.ts`、`src/ui/extras-confirm-view.ts`、`src/ui/import-extras-view.ts`、`src/ui/selection-model.ts`、`src/ui/import-gaps-view.ts`、`src/client/common/data/ConflictList.tsx`、`src/client/import/*`、locales 与各测试）。
- sync v2（home 区域）：`src/sync/v2/contracts.ts`、`engine/section-scan.ts`、`scan.ts` 等接入 `customData` 的 `osHome` 路径与 `@$/…` 编码；`src/sync/sync-selection.ts` / `src/routes/sync.ts` / `src/client/sync/*` 增加 `customDataInclude` 三态归一与回显（absolute unit 必须显式列入）；**Gist/v1 同步不支持 `customData`**（按通道不支持处理/跳过报告）；旧 v1 快照中 `extras` section 显式忽略（`src/sync/v2/model/manifest.ts` 附近），其它未知 section 维持原校验。
- sync v2（绝对路径同步，§6）：新增授权模块（如 `src/sync/v2/engine/absolute-area-authority.ts`）与 `@abs/<rootKey>/<rel>` 对象路径命名空间；在 `object-path-resolver` 保持默认拒绝 `@abs/` 的前提下提供受控解析入口；接入 `scan.ts`、`object-path-resolver` 调用方、`executor.ts`、`runtime.ts`、`local-object-index.ts`、`version-catalog.ts`、`host-restore.ts`、undo/ledger 等目标读写点；宿主 runtime 注入由 `customData` 规则生成的 authority（`allowOutsideHome:true` + 固定 `id` + rootKey 匹配，经 `absoluteFsOf(root)` 受限门面）；绝对 unit 必须显式列入 `customDataInclude` 才进入同步对象面；无匹配规则/路径不一致/符号链接或系统禁区 → 拒绝并跳过报告、零写入；同步对象路径不含原始绝对路径；同步预览/结果列出被跳过的 absolute 规则与原因。
- 覆盖体检删除（按 **46 个**引用文件销账）：删 `src/core/coverage-audit.ts`（+测试）、`src/schema/coverage-map.ts`（+测试）、`src/schema/audit-report.ts`（+测试）、`src/routes/audit.ts` / `audit-fs.ts`（+测试）、`src/cli/audit.ts` / `audit-fs-node.ts` / `audit-compare.ts`（+测试）、`src/ui/coverage-audit-view.ts`（+测试）、`src/client/recovery/CoverageAuditCard.tsx`（+测试）、`src/client/styles/widgets/coverage.css`；清理 `RecoveryPanel.tsx` 的 coverage 下钻、`src/client/recovery/use-environment-health.ts` 的 coverage 状态/请求、`use-environment-profiles.ts` 预热、client api/routes 的 `runCoverageAudit`/`coverageAudit`、`src/cli/index.ts` 的 `audit` 子命令与专属 flags（`:41`、`:60`、`:164-166`、`:287`、`:290`、`:990-991`）、locale `coverageAudit.*`、`src/ui/environment/health-view.ts` 相关文案/测试、`src/ui/types.ts`、`src/routes/kit.ts` 注释与 body limit 分支、`src/routes/recovery.ts` 注释/缓存、`src/core/analyzer.ts` 与 `src/core/exporter.ts` 的 `clearCoverageAuditCache` 调用（`:34,1006` / `:48,645`）、`src/core/exporter.ts:18` 的 `PACKAGE_META_PREFIX`（迁入通用模块或随 extras 删除）、`src/core/boot-paths.ts`、`src/utils/cache/scan-cache.ts`、`src/routes/env-scan-cache.test.ts`、`src/sync/text-merge.test.ts` 等；把仍被 scanner/安全校验引用的根清单/常量迁入新模块。
- 路由与 API：新增 host 路由 `src/routes/custom-data.ts`（规则读取/保存（协议校验诊断）、候选扫描——只读、有预算）；`src/routes/index.ts` 注册；更新 `tests/route/route-parity.test.ts` 快照与 route-fence 测试；删除 audit 路由后同步 `src/client/common/infra/routes.ts`、`src/client/api.ts`。
- 客户端页面与入口：新增 `src/client/custom-data/CustomDataPage.tsx`（+纯函数 `src/ui/custom-data-view.ts` + 测试、样式）；`src/client/run-store.ts` 增 task kind `custom-data` 与打开/状态；`src/client/shell/TaskShell.tsx` / `ConfigManagerSection.tsx` 渲染与 `openTask('custom-data')`；`src/ui/commands.ts` 加 `customData.open` 并在 `ConfigManagerSection` 分派；三个选择器（`ExportView.tsx` 内容选择、定时备份内容树 `BackupSectionsPicker`/`BackupScheduleCard`、`SyncSettingsDialog.tsx` 同步内容）在 `customData` 组头加「管理自定义数据…」并可返回刷新；`src/ui/selection-model.ts` / `src/ui/export-flow.ts` / `src/ui/backup-schedule.ts` 支持 customData 单元；导出完成结果/结果页展示 `customDataSkipped`；同步弹窗对 absolute unit 显示「需显式勾选」与 Gist 不支持 customData 的提示，并列出跳过原因；`src/client/locales/*.ts`、`src/ui/i18n.ts` 新文案（保持界面克制，不堆说明）。
- CLI 与文档：删 CLI audit 用法与 README/DEVELOPERS 说明；更新 `docs/contracts/bundle-format-v1.md`、`bundle-manifest.schema.json`、`sync-channel-v1.md`（customData 分区/osHome/dshHome/导出导入 `//` 编码/跳过字段；同步对象 `@abs/<rootKey>/<rel>` 与授权语义；Gist/v1 不支持 customData）、`market-index-v1.md`（禁止分区换 customData）、新增规则文件与分区契约（`docs/contracts/custom-data.md`，规则部分引用 `dsh.dataDirs` 协议、§6 绝对路径同步契约）；更新 `docs/contracts/plugin-data-declaration.md`（用户规则复用同协议、仅归属不同；文件/目录同形）；更新 `docs/architecture/sessions-import-export-rules.md`、`profiles-and-packaging-rules.md`、`docs/known-issues/known-limits.md`、`docs/evidence/README.md`（删/改 `coverage-audit.md` 与各 evidence 的 extras/audit 描述）、`README.md`、`README.zh-CN.md`、`docs/index.md`、`scripts/ablation-agent-docs.mjs` 中 extras/coverage 引用（若仍保留）；`docs/audits/agent-context-inventory.generated.md` 重生成。
- 文档面：`docs/contracts/bundle-format-v1.md`、`docs/contracts/bundle-manifest.schema.json`、`docs/contracts/sync-channel-v1.md`、`docs/contracts/market-index-v1.md`、`docs/contracts/plugin-data-declaration.md`、`docs/contracts/custom-data.md`、`docs/architecture/sessions-import-export-rules.md`、`docs/architecture/profiles-and-packaging-rules.md`、`docs/known-issues/known-limits.md`、`docs/evidence/sessions-import-export.md`、`docs/evidence/plugin-data-sync.md`、`docs/evidence/sync-channel.md`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`；计划三件套在本目录。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `customData` 替换 `extras` 出现在 SectionId / registry / 导出/备份/同步选择器；新导出无 `extras` 分区与 `extrasSkipped`；旧包含 `extras/` 的包导入成功且 extras 被忽略（v1 ZIP 与 sync v1 快照各有 fixture 回归） |
| AC2 | 规则文件按 `dsh.dataDirs` 完整协议（v1/v2，含 `root`/`env`/`resolve`/`children`/`include`/`exclude`/`required`/`backup`/`role`/`allowOutsideHome`，文件与目录区域同形）校验并加入 self 白名单，默认导出包含它；与插件包声明共用同一解析/诊断；非法规则只跳过自身并给诊断；根/路径/`allowOutsideHome`/敏感/链接边界有单测；契约文档已改为文件/目录同形 |
| AC3 | customData adapter 按协议收集（文件/目录、`env`/`resolve`/`children`/`include`/`exclude`/`allowOutsideHome`、lstat-only、不跟链接、敏感排除、预算、缺失路径报告）；`role:'cache'` 与 `backup:'skip'` 不采集、config/assets 都进 customData；被预算/敏感/链接挡下的条目进入 `customDataSkipped` 并在导出完成结果中可见；导入不默认覆盖；绝对路径导出/备份/恢复与跨机路径不一致整块拒绝有测试 |
| AC4 | 导出/备份的 `includeItems.customData` 与同步的 `customDataInclude` 生效（三态语义一致）；每个协议区域（含 `children`、文件/目录）是一个 unit、unit 大小/缺失在 picker 正确显示；customData 默认不勾选、只手动同步；Gist/v1 同步不支持 customData 并给出报告 |
| AC5 | 独立自定义数据页从三个内容选择器的「管理自定义数据…」与命令面板均可打开并返回；页面可手选目录（含主目录外路径自动 `allowOutsideHome`+`id`）、按协议手写规则（含高级字段与单文件）、扫描未声明顶层目录并把候选「加入」为规则，返回后选择器刷新；主导航无新 tab、环境页无新入口 |
| AC6 | 覆盖体检整套与 `dcm audit` 不可达：引擎/schema/路由/CLI（含 `--compare`/`--deep`/`--absolute` 与命令分支）/UI 卡片/CSS/locale/预热/测试/活文档删除或更新；`git grep` 按 99 个 extras 引用与 46 个 coverage 引用销账无残留；route parity、i18n guard、文档索引/路径守卫通过；`customDataSkipped` 有导出结果展示；旧同步快照 extras 忽略有回归 |
| AC7 | `npm run typecheck`、`npm test`（0 fail；若遇已知 Windows EBUSY flake 如实记录并复跑）、`npm run build`、`npm run check:all` 通过；`node scripts/check-plans.mjs` 通过；CHANGELOG Unreleased 中英条目、issue #179 评论/标签/台账收尾完成（PR 按用户确认） |
| AC8 | 绝对路径同步（§6，仅 sync v2）：临时绝对目录可经 `@abs/<rootKey>/<rel>` 在 Git/WebDAV/S3 同步往返；目标机无匹配规则/路径不同/符号链接或系统禁区一律跳过并报告且零写入；远端注入未授权的 `@abs/` 对象不读不写；absolute unit 未显式列入 `customDataInclude` 时不同步；同步对象路径不含原始绝对路径；undo/版本恢复同样受授权约束；Gist/v1 报告不支持 customData |

## 4 边界 / 风险

- **删除波及面大**：`SectionId` 是多个 `Record<SectionId, …>` 的键；TypeScript 抓一部分，`git grep` 抓另一部分。按实测 99 个 extras 引用、46 个 coverage 引用逐一销账；T5/T6 必须用全仓 grep + 全量测试收口，不能只删文件。
- **旧包兼容**：v1 备份 ZIP 的 `sections.extras` / `extrasSkipped` / `extras/` 靠未知分区 warning + 未知前缀忽略；sync v2 的 v1 快照要把旧 `extras` section id 特判为「已忽略旧分区」，不能把其它未知 section 也放宽。回归测试用旧形状 fixture；旧 extras 数据不会被恢复（用户已决）。
- **规则安全（完整协议）**：规则来自本地文件，也可能随后续备份导入；加载/保存/导出/导入都必须走同一协议校验。默认只允许 `osHome`/`dshHome`；`allowOutsideHome: true` 才可主目录外（必须有固定 `id`、复用受限绝对路径通道、系统禁区/盘根/主目录上级/符号链接根拒绝、跨机解析路径不同则整块拒绝 0 字节写入）。`env`/`resolve` 命中越权或环境变量覆盖时按协议不回落、跳过并给诊断；敏感文件不进入收集。
- **发现清单隐私与预算**：只读目录结构与 size/fileCount，不读文件内容；只扫顶层目录、带时间/条目预算；结果仅本机回传；不自动写规则/不自动导出。忽略表从原 extras/coverage-map 迁移，避免把系统目录/敏感目录列成候选；顶层单文件不进自动清单（手写规则可表达）。
- **绝对路径同步安全（§6）**：`@abs/<rootKey>/<rel>` 只是对象键，不等于授权；所有读/写/恢复/undo 必须经本地 customData 规则 authority + `absoluteFsOf(root)` 受限门面。没有本地匹配规则（含目标机路径不同）一律 fail-closed：跳过并报告、零写入；绝不能因为远端对象路径写了一个 rootKey 就去读/写某个绝对目录；系统禁区/符号链接/junction/盘根一律拒绝；同步对象路径不出现原始绝对路径。`customDataInclude` 必须显式包含该 absolute unit，整区勾选不会自动带上 absolute 单元。
- **同步通道边界**：`customData` 仅 sync v2（Git/WebDAV/S3）支持；Gist/v1 不支持 `customData`（按通道不支持处理并报告）。`osHome`/`dshHome` 区域沿用现有对象编码；absolute 区域只走 `@abs/` 命名空间，不复用 `//` 到同步对象面。
- **同步新分区**：`customData` 是设备相关、手动同步；跨机路径不存在按现有缺失/跳过语义；绝不写到未授权路径。
- **协议只维护一份**：`parseDeclaredAreas`/`parseDeclaredDataDirs` 抽公共函数后，插件包与用户规则共用；`dsh.dataDirsVersion` 演进跟随 `DATA_DIRS_PROTOCOL_VERSION`；文件/目录语义与契约文档对齐。
- **覆盖体检残留与诊断能力下降**：`coverage-map` 被 extras 与体检共用；删除时需先把仍被其它模块依赖的常量/类型（`PACKAGE_META_PREFIX`、根清单）迁走或随功能一起删；`clearCoverageAuditCache` 调用点、CLI flags、路由 body-limit 分支等按 46 个引用文件清单销账。删除后不再有全 home 递归 covered/skipped/unknown 报告（用户选 2A，明确接受），替代为发现清单 + `customDataSkipped` 导出结果 + 既有分区告警。
- **i18n guard 白名单**：删除覆盖体检/extras 的 UI 中文会减少命中数，需同步 `tests/helpers/i18n-scan.ts` 计数并写进计划；不要因编译通过就跳过。
- **提示文案克制**：新页面遵循用户偏好——只保留必要控件与字段，不插入解释性长文；错误原因就地显示。

## 5 非目标

- 不修改 `dsh.dataDirs` 协议本身或新增协议版本（沿用 v1/v2 与现有解析/离线校验语义）；只修正契约文档与实现不一致处（文件/目录同形）。
- **绝对路径同步只做 sync v2（Git/WebDAV/S3）**；Gist/v1 同步不支持 customData；不把 `//…` 原始绝对路径编码用于同步对象（同步用 §6 的 `@abs/<rootKey>/<rel>`）。
- 不新增全 home 递归覆盖诊断（覆盖体检已删）；发现清单只扫顶层目录，顶层单文件需手写规则。
- 不自动为未声明目录设定体积阈值/默认排除（候选只提示，用户点选；超预算跳过会报告）；不改 `pluginData`/`pluginAssets` 现有阈值与同步行为。原 issue #179 的自动阈值/默认排除与 pluginData 同步优化不在本计划内（用户选 4A，以本计划作为 #179 的替代方向收口）。
- 不允许自定义数据发布到市场（`customData` 加入市场禁止分区）。
- 不新增主导航 tab、不在环境页加入口。
- 不改写历史 `docs/plans`、`docs/audits`、`docs/archive`；不 bump 版本号、不发版。

## 6 绝对路径同步设计（1B，仅 sync v2）

**范围/通道**：只对 sync v2（Git/WebDAV/S3）实现；Gist(v1) 的同步内容不提供 `customData`（按现有按通道不支持机制处理并在预览/结果报告）。导出/备份/导入行为不变。

**对象路径**：自定义数据的 absolute 区域在同步对象面使用 `@abs/<rootKey>/<rel>`：

- `rootKey` = 规范化后的绝对区域根的 SHA-256 前缀/完整 hex（不把原始绝对路径写进同步对象路径；具体长度实现时定并写进契约）；
- `<rel>` = 该区域根内的相对路径；
- `osHome`/`dshHome` 区域继续用现有 home-relative / `@$/…` 编码；
- `//…` 只保留在导出/导入 ZIP 契约里，不进入同步对象路径。

**授权（fail-closed）**：

- `object-path-resolver` 默认继续拒绝 `@abs/`；新增受控解析入口，只能由持有本地 customData 规则 authority 的 sync 宿主路径调用。
- authority 来自当前 `custom-data.json` 的规则：必须 `allowOutsideHome: true`、有固定 `id`，解析出的绝对根与对象路径的 `rootKey` 匹配，且目标落点在该根内；实际读写一律经 `absoluteFsOf(root)` 受限门面。
- 无匹配规则、目标机路径不同、符号链接/junction、系统禁区/盘根 → 该对象拒绝/跳过并报告（不读不写、零写入）。
- 读取/写入/版本恢复/undo/ledger 的所有目标解析点都走同一 authority；不允许哪条分支绕过。
- 用户规则随 `self` 配置导出/导入；目标机没有对应规则时 absolute 区域跳过并报告，绝不写到另一个绝对路径。

**选择与可见性**：

- absolute 区域的 unit 必须**显式出现在 `customDataInclude`** 才参与同步；仅勾选 `customData` 分区不会默认把 absolute unit 带入（home 区域按现有 `customDataInclude` 三态语义）。
- 同步预览/执行结果显示被跳过的 absolute unit 与原因（无授权/路径不一致/未显式勾选/Gist 不支持）。

**集成点**：sync v2 的 scan / diff / executor / runtime / local-object-index / version-catalog / host-restore / undo/ledger 路径解析与目标解析；`object-path-resolver` 保持纯函数默认拒绝、新增受控入口；宿主 runtime 注入 authority（由 customData 规则生成）；Gist/v1 通道不支持 `customData` 的按通道过滤与提示。

**测试**：临时绝对目录在 sync v2 的 Git/WebDAV/S3 往返；目标机无规则/不同路径/符号链接/系统禁区跳过且零写入；远端注入未授权 `@abs/` 对象不读不写；未显式列入 `customDataInclude` 不同步；同步对象路径不含原始绝对路径；undo/版本恢复同样受授权约束；Gist/v1 报告不支持 customData。
