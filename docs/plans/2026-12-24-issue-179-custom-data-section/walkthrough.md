# Walkthrough — issue #179 自定义数据分区（替换 extras，删除覆盖体检）

> 状态：done

## 1 改动

- **分区换血（T1）**：`SectionId` 移除 `extras`、新增 `customData`；registry 新条目（`custom-data/` 前缀、applyOrder 20、手动同步、默认不包含、设备相关、high risk）；市场禁止分区改为 `customData`；manifest 的 `extrasSkipped` 改为可选 `customDataSkipped`（旧 `extrasSkipped` 忽略）。
- **用户规则（T2）**：新增 `src/core/custom-data-rules.ts`，规则文件 `$DSH_HOME/dsh-config-manager/custom-data.json` 内容为 `{ dataDirsVersion?, dataDirs }`，直接复用 `parseDeclaredAreas` 解析完整 `dsh.dataDirs` 协议（含 `env` / `resolve` / `children` / `allowOutsideHome`、文件/目录同形）；非法条目逐条诊断；加入 `SELF_CONFIG_FILES`；`plugin-data-declaration.md` 修正文件/目录同形并注明用户规则复用。
- **采集与发现（T3）**：`customData` 复用 `PluginDataAdapter`（第三个实例，`dynamicSources` 从规则文件生成来源）；`role:'config'` / `'assets'` 都进 customData，`cache` 与 `backup:'skip'` 不采集；新增 `src/core/custom-data-scan.ts` 顶层目录发现清单（只读、预算、不跟链接、不读内容）；`customDataSkipped` 写入 manifest 并在导出结果页显示。
- **选择与同步（T4）**：新增 `customDataInclude` 三态字段，贯通 `sync-selection`、`section-export`、`sync-engine`、`scan-scope`、routes、客户端同步状态、run-store 持久化与同步弹窗；`customData` 区域树支持选择；absolute 单元在分区级「全选」时被排除（必须逐个显式勾选）；Gist(v1) 同步不支持 customData（`isSectionUnsupportedOnChannel` + 后端 opt-in 过滤）；`backup-schedule` 的 includeItems 兼容 customData。
- **删除 extras（T5）**：删除 `extras` adapter/hooks/视图/测试；旧备份 ZIP 的 `extras/` 依赖未知分区 warning 与未知前缀忽略；sync v2 的旧 v1 快照 `extras` section id 显式忽略（其它未知 section 仍 corrupt）。
- **删除覆盖体检（T6）**：删除引擎、schema、路由、CLI、UI 卡片、CSS、测试；清理 client api/routes、环境页预热、locale、RecoveryPanel、文档引用；`dcm audit` 命令与帮助移除；CLI 审计/覆盖体检整套不在可达路径。
- **页面与入口（T7）**：新增 `src/routes/custom-data.ts`（GET/PUT 规则、POST 只读发现扫描）、`src/client/custom-data/CustomDataPage.tsx`（JSON 规则编辑、手输路径/原生目录选择、「加入」候选、保存诊断）、task kind `custom-data`、命令 `customData.open`；导出/定时备份/同步内容选择器增加「管理自定义数据…」入口；导出结果展示 `customDataSkipped`。
- **绝对路径同步（T10）**：新增 `src/sync/v2/engine/absolute-area-authority.ts`，absolute 区域同步对象路径为 `@abs/<rootKey>[/<rel>]`（`rootKey` = 规范化绝对规则路径 SHA-256 前 32 hex；文件规则为 `@abs/<rootKey>`，目录规则为 `@abs/<rootKey>/<rel>`）；`object-path-resolver` 默认以 `reserved` 拒绝 `@abs/`；authority 仅接受本地 customData 规则（rootKey 匹配）并走 `absoluteFsOf(root)` 受限门面；接入 section scan、executor 文件读写、host-restore 目标解析/安全断言、local-object-index 查询/分区扫描、version-catalog；无规则/路径不符/链接/禁区 fail-closed（返回 null / 拒绝，不写盘）。
- **文档（T8）**：更新 README、README.zh-CN、DEVELOPERS、AGENTS 路由表脚本、契约（bundle format/manifest schema/sync channel/market index/plugin-data declaration）、架构规则、known-limits、evidence 索引与相关证据；新增 `docs/contracts/custom-data.md`；删除 `docs/evidence/coverage-audit.md`；历史 plans/audits/archive 不改；CHANGELOG Unreleased 中英条目已加。
- **计划更新**：§6 写入 1B 绝对路径同步设计（仅 sync v2、`@abs` 命名空间、fail-closed 授权、显式勾选）；task.md 新增 T10。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| Typecheck | `npm run typecheck` | PASS（0 error） |
| 全量门禁 | `npm run check:all` | PASS（0 违规；含架构、文档、CSS/i18n、布局、typecheck） |
| 构建 | `$env:TEMP=.tmp/buildtmp; $env:TMP=.tmp/buildtmp; npm run build` | PASS（Build complete） |
| client 自包含 | `node --test src/client/bundle-selfcontained.test.ts` | PASS（1/1） |
| 新单测 | `node --test src/core/custom-data-rules.test.ts src/core/custom-data-scan.test.ts src/sync/v2/engine/absolute-area-authority.test.ts src/sync/v2/model/manifest.test.ts` | PASS |
| 计划守卫 | `node scripts/check-plans.mjs` | PASS（59 个计划目录） |
| 文档路径/索引 | `node scripts/check-doc-paths.mjs` | PASS（missing=0, partition-unlisted=0） |
| 全量测试 | `npm test` | PASS（tests 9456 / pass 9452 / fail 0 / skipped 4，最终代码） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS（代码与测试） | `extras` 从 SectionId/registry 移除；旧 extras ZIP/旧 v1 快照处理；registry/manifest 测试与全量测试覆盖 |
| AC2 | PASS | 规则解析复用 `parseDeclaredAreas`（规则单测覆盖 config/assets/cache/skip/非法条目/坏 JSON/保存回读）；self 白名单；契约文档更新 |
| AC3 | PASS（绝对路径导出/导入依赖既有 PluginDataAdapter 与 conformance 机制） | `PluginDataAdapter('customData')` 复用区域解析/受限绝对通道；发现扫描单测；`customDataSkipped` 导出结果展示 |
| AC4 | PASS | `customDataInclude` 全链路、区域树、三态；Gist 不支持；备份 includeItems、同步弹窗入口；同步弹窗对 absolute 单元全选排除 |
| AC5 | PASS | 规则页自定义数据 task view；手输/原生目录选择（绝对路径自动 `allowOutsideHome`+id）；JSON 全协议编辑；发现候选「加入」；三处 picker 入口 + 命令面板 |
| AC6 | PASS | 覆盖体检/`dcm audit` 删除；`check:all` 通过；route parity 更新为 99 条（coverage-audit 路由移除、custom-data 路由加入）；CLI/UI/文档清理 |
| AC7 | PASS | typecheck、全量 `npm test`（9452 pass / 0 fail）、build、client 自包含、check:all 均 PASS；CHANGELOG 已加 |
| AC8 | 部分：单测 PASS / 端到端未实盘验证 | `absoluteRootKey` 与 `object-path-resolver` 默认拒绝单测；authority 的 scan/executor/host-restore/local-index/version-catalog 接入已完成；Git/WebDAV/S3 绝对路径往返未做端到端实盘测试（见 §5） |

## 4 决策 / 偏差（Ruling）

- **复用 `PluginDataAdapter` 而非新写 adapter**：`customData` 通过 `dynamicSources` 注入规则来源，协议、绝对路径、大小/跳过、单元身份与现有 pluginData 机制共用一份；代价是 `customData` 的 meta/预算语义随 pluginData 适配器，而不是独立实现（与计划的文件/目录同形、协议复用一致）。
- **规则解析通过 `{ dsh: declaration }` 包装复用 `parseDeclaredAreas`**：未再抽出独立公共纯函数，但解析/诊断/字段语义完全同一份实现。
- **直接绝对路径扩展（v2）**：为让规则页手选主目录外目录可用，顶层规则允许直接写绝对 `path`（必须同时 `allowOutsideHome: true` + 固定 `id`、过关卡禁区校验）；子区域仍只允许相对路径或 `resolve`/`env`。已同步写入两份契约文档与协议测试（125 项协议测试 PASS）。
- **`@abs` 文件规则对象路径**：文件区域用 `@abs/<rootKey>`（无 rel），目录区域用 `@abs/<rootKey>/<rel>`；`rootKey` 取 SHA-256 前 32 hex；原始绝对路径不进对象路径。
- **absolute 单元选择**：同步弹窗「分区级全选」排除 `dataRoot === 'absolute'` 的单元；必须逐个勾选；后端 `customDataInclude` 为空/缺省时 `PluginDataAdapter` 不输出任何区域，fail-closed。
- **删除的 extras-only 测试**：`tests/conformance/paths-tightening.test.ts`、extras 专属 conformance、`bundle-limits-wiring` 的 EXTRAS 预算用例、import-write-wiring 的 A1/A1b 用例随 extras 删除；`tests/host/import-write-wiring.test.ts` 其余写点守卫保留。
- **旧 v1 同步快照**：只为旧 `extras` section id 做忽略特判，不放宽其它未知 section。
- **环境页证据文档**：`docs/evidence/environment-ui-wiring.md` 保留历史记录并加「覆盖体检/extras 已删除」标注，而不是重写整份历史取证。
- **路由计数**：coverage-audit 路由移除、custom-data 路由加入，parity 快照仍为 99 条（单 path 三方法）。

## 5 未验证 / 遗留

- **绝对路径同步端到端**：未在 Git/WebDAV/S3 真实环境做 absolute 区域的往返、跨机无规则/路径不一致、远端注入未授权对象、undo/版本恢复授权测试；当前以 authority 单测、resolver 默认拒绝单测与代码路径核对为准。需要至少在 Windows 非禁区盘 + 一台目标机环境实测后才能把 AC8 标为完全 PASS。
- **`env` / `resolve` 与绝对路径同步**：authority 以规则声明的绝对路径计算 rootKey；若规则用 `env`/`resolve` 把落点移到另一绝对路径，同步映射可能找不到匹配规则而 fail-closed 跳过（不误写）；这一边缘组合未做端到端验证。
- **旧 extras ZIP 的专门回归**：旧 `extras/` 依赖未知分区/未知前缀的既有宽容处理；本轮没有新增专门的旧 extras fixture 测试（sync v1 快照旧 extras 已有新单测）。
- **catalog / 运行时实机**：未在真实 DSH web profile 里手工打开新规则页/同步弹窗/定时备份弹窗做交互验收；build 与 client 自包含测试通过。
