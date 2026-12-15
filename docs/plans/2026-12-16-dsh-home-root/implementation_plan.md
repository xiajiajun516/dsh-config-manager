# 为 dsh.dataDirs 增加 dshHome 根（implementation plan）

**Goal:** 以协议 v2 为目标署名 `dsh.dataDirsVersion: 2` 增加 `root: "dshHome"`，使声明区域与内置 `dshHome` 区域同构（`@$/` 包内 ref、`@$` 单元身份、按目标机 `$DSH_HOME` 跨机恢复），同时保持 v1 行为不变并堵住 `$DSH_HOME` 控制面认领。

## 0 已核实事实

- 协议门禁在 `src/core/plugin-data-registry.ts:1963-1973`（`parseDeclaredAreas`）：当前 `DATA_DIRS_PROTOCOL_VERSION = 1`，非 1 整份丢弃 `unsupported-protocol-version`；v1 解析出的所有区域硬编码 `root: 'osHome'`（`:2160-2161`）。
- 内部数据模型与读写链**已经支持 `dshHome` 根**：`PluginDataArea.root`、`areaKey` / `encodeRootRef` / `splitRootRef`（registry `:647-834`）、`applyPosition` 按 `(root, relPath)` 换门面（`src/adapters/plugin-data.ts:802-810`）、离线归档 `plugin-data/<root>/<relPath>/...`（`src/core/backup-plan.ts:536-539`）、同步 v2 的 `@$/` 路径与 root 段（`src/sync/v2/engine/section-scan.ts`、`docs/contracts/sync-channel-v1.md` §8.1）。新增声明的 `dshHome` 区域可复用全部现有编码，不需要第二套身份或载荷版本。
- `resolveAreaPosition`（registry `:591-633`）只按 OS 主目录归类，不认识 `$DSH_HOME`；`applyPosition` 只对带 `env`/`resolve` 的来源跑位置计算（`plugin-data.ts:635-639`）。
- 内置 `dshHome` 来源已有 `storages/*`、`bot`（registry `:221-255`）与预留根 `plugin-data/<pkg>`（`:1658-1678`）；内置优先阴影由 `resolveDeclaredOverlaps` 实现（`:1540-1600`）。
- 其它分区在 `$DSH_HOME` 的静态根与敏感文件清单来自 `src/schema/coverage-map.ts:66-96`、`src/utils/paths.ts:206-223,282-294`。
- 离线校验器与 `dcm doctor` 都把 `dataDirsVersion !== 1` 当不支持（`scripts/check-plugin-data-declaration.mjs:54-58`、`src/cli/doctor.ts:186-199`）；现有测试把版本 2 当作未知版本样本（`tests/conformance/data-dirs-mvp.test.ts:194,1509`），升版后需改样本为 3。
- JSON Schema 的根是 `dataDirs` 数组，看不到同级 `dataDirsVersion`，无法表达版本与 `root` 的联动；现由离线语义校验器/运行时强制（`docs/contracts/plugin-data-declaration.md` §5.11）。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | `DATA_DIRS_PROTOCOL_VERSION = 2`，新增 `SUPPORTED_DATA_DIRS_VERSIONS = [1, 2]`；省略版本仍按 1；v1 声明逐字不变 | v2 是 v1 超集；旧宿主/旧校验器看到 2 整份拒绝 `unsupported-protocol-version`，避免忽略未知 `root` 后按 OS home 错位 |
| 2 | 字段名 `root: "osHome" \| "dshHome"`，只在 v2 合法；顶层缺省 `osHome`；`children` 省略 `root` 随父继承，显式写另一根即脱离父（无 `parentIndex`，不从父扣除，照常走非父子重叠检测） | 与内部 `PluginDataArea.root` 同名；与「位置随父」语义一致。v1 里出现 `root` 按未知键告警忽略；离线校验器/doctor 明确报 `root-requires-v2` |
| 3 | v2 的 `env`/`resolve` 先求出物理路径再归类：落在 `$DSH_HOME` ⇒ `dshHome`、否则落在 OS home ⇒ `osHome`、其余 ⇒ `absolute`（按现有规则要 `allowOutsideHome` + `id`）。两根嵌套时更具体的 `$DSH_HOME` 优先，两权重合取 `dshHome`；相对值按声明 `root` 的基准解析。v1 保持原口径（即使在 `$DSH_HOME` 内仍记 `osHome`） | 同一物理目录不因 `DSH_HOME` 搬移换身份；只对 v2 启用避免改 v1 行为 |
| 4 | `$DSH_HOME` 禁认领集合：`settings.yaml`、`cordis.patch.yml`、`AGENTS.md`、`.credentials.yaml`；目录 `profiles`、`sessions`、`credentials`、`storages`、`attachments`、`skills`、`.agent-presets`、`dsh-config-manager`、`sync`、`market`、`exports`、`plugin-data`、`node_modules`、`.git`、`cache`、`logs`、`tmp`、`.tmp`。解析期（`dshHome` 声明）、运行时（含 `$DSH_HOME` 嵌在 OS home 时 `osHome` 声明映射命中）、导入白名单检查与离线收集都按同一判据拒绝；被内置来源认领的路径继续由内置优先阴影处理。判定只作用于**插件自述声明**（内置/预留来源照旧可认领 `storages` 等） | 安全边界必须早于扫描；OS home 下的 `.dsh/profiles` 在默认 `DSH_HOME=~/.dsh` 时同样落到 `$DSH_HOME`，不能漏；敏感文件判据与 `isReservedInternalRel` 闸门原样保留；内置 `storages` 区域在现有测试与真机导入中必须继续可用 |
| 5 | 身份/包内格式沿用既有 `dshHome` 编码（`areaKey` → `@$rel`、`encodeRootRef` → `@$/rel`、`manifest.areas[].root = dshHome`），不改载荷版本、不改归档结构；`bundle-format-v1.md` / `sync-channel-v1.md` 只补口头说明 | 现有内置 `dshHome` 已走通导出/导入/离线/同步，无需新增格式；跨机恢复本就按 `$DSH_HOME` 相对路径重算 |
| 6 | 离线 `includeItems` 键对 `dshHome` 声明用 `areaKey`（`pluginData:@$rel`），与 GUI 单元 id 一致 | 与选择器口径一致，避免离线收窄时整块漏收 |
| 7 | JSON Schema 增加 `root` 枚举与 `DataDirsVersion` 枚举 [1,2]；版本-字段联动由离线语义校验器/doctor/运行时强制 | Draft 2020-12 的根节点是数组，无法引用同级版本；不为此破坏现有 schema 入口 |

## 2 改动面

- `src/core/plugin-data-registry.ts`：协议版本常量与支持集、`KNOWN_DECLARED_AREA_KEYS` 加 `root`、`PluginDataSource.protocolVersion`、v2 `root` 解析与继承/脱离、`isForbiddenDshHomeRel` / `isForbiddenDshHomeClaim`、`resolveAreaPosition` 的 v2 归类选项、新 drop reason（`invalid-root`、`reserved-dsh-path`）。
- `src/adapters/plugin-data.ts`：`applyPosition` 全量处理声明来源、传 `$DSH_HOME` 与 v2 标记、位置后过滤禁认领路径并出诊断；导入 `analyzeImport` / `applyItem` 增加禁认领路径纵深检查；消息键更新。
- `src/adapters/messages.ts`：新增 drop reason 文案（中/英）与版本支持措辞。
- `src/core/backup-plan.ts`：离线区域过滤禁认领路径；`includeItems` 键用 `areaKey`；归档仍带 root 段。
- 同步：对象/归档都经 adapter 导出（声明已被过滤），v2 写侧已有 `isReservedInternalRel` 与状态目录闸门；本轮仅核对并同步契约措辞，不改同步引擎代码。
- `scripts/check-plugin-data-declaration.mjs`、`src/cli/doctor.ts`：支持版本 1/2、`root` 枚举与 v1 禁用、`dshHome` 禁认领错误码；schema 同步。
- 测试：新增 `tests/conformance/data-dirs-dsh-home.test.ts`（①–⑤ 端到端、三套 DSH_HOME、离线与 doctor/schema），更新 `tests/conformance/data-dirs-mvp.test.ts` 把「未知版本」样本从 2 改 3，补充 registry/schema/doctor 断言。
- 文档面：`docs/contracts/plugin-data-declaration.md`、`docs/contracts/plugin-data-declaration.en.md`、`docs/contracts/plugin-data-declaration.schema.json`、`docs/contracts/bundle-format-v1.md`、`docs/contracts/sync-channel-v1.md`、`CHANGELOG.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 版本与兼容 | v1（省略或 1）行为不变；`dataDirsVersion: 2` 可声明 `root`；版本 3/非整数三端整份拒绝 `unsupported-protocol-version`；v1 写 `root` 运行时告警忽略、离线校验器/doctor 报 `root-requires-v2` |
| AC2 dshHome 声明语义 | `{path:"dsh-pet",root:"dshHome"}` 解析为 `dshHome/dsh-pet`；单元键 `@$dsh-pet`、ref `@$/dsh-pet/...`；children 继承/跨根脱离、父子扣除、cache 洞、非父子重叠、内置优先阴影与 v1 同口径 |
| AC3 env/resolve 归类 | v2 的 env/resolve 结果按物理包含归 `dshHome`/`osHome`/`absolute`；嵌套时 `$DSH_HOME` 优先、两权重合取 `dshHome`；v1 仍按 OS home |
| AC4 安全边界 | `dshHome` 禁认领路径在解析/离线校验/导出/导入/离线收集都拒绝（只作用于自述声明，不误伤内置 `storages`）；v1 `.dsh/profiles` 在默认 DSH_HOME 下也被运行时与离线拒绝；敏感文件在导出与导入两侧不可穿过；导入白名单按 `(root, rel)` 精确匹配 |
| AC5 跨机往返 | 三套 `DSH_HOME`（OS home 外、默认位置、自定义位置）A 机导出、B 机恢复到 B 的 `$DSH_HOME` 下，不写 A 的路径、不写 OS home 顶层；包内无本机绝对路径 |
| AC6 离线/工具面 | 离线收集产出 `plugin-data/dshHome/...` 且不含禁认领/敏感文件；`dcm doctor`、离线校验器、Schema 对 v2 正反例判定一致 |
| AC7 质量门 | 按序 `npm run typecheck`、相关测试、`npm run check:all`（每轮最多一次）；`check-plans`、`check-doc-paths` 通过；CHANGELOG 写入 `[Unreleased]` |

## 4 非目标

- 不迁移任何插件存量数据、不改第三方插件。
- 不改 `docs/audits/` 历史快照。
- 不新增分区、不改包载荷版本/归档结构、不改内置来源与预留根行为、不改 `pluginData`/`pluginAssets` 默认不进自动备份的语义。
- 不顺手重构无关代码；不 commit/push。
