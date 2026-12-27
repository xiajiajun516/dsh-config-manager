# customData 分区与用户规则契约（多规则版）

> 定位：对外数据格式与协议契约 ｜ 真源：src/schema/ 与 tests/conformance/ ｜ 最后核对：2026-12-27

## 规则文件

- 位置：`$DSH_HOME/dsh-config-manager/custom-data.json`
- 形状：`{ "rules": [ { "id": "...", "name": "...", "dataDirsVersion"?: 1 | 2, "dataDirs": [ ... ] } ] }`
- 规则元数据：`id` 必须匹配 `[a-z0-9][a-z0-9._-]{0,39}` 且全局唯一；`name` 去首尾空白后非空、≤ 80 字符且全局唯一；`dataDirsVersion` 缺省按 `2`，只接受 `1` / `2`；`dataDirs` 必须是数组（允许空数组，表示尚未声明区域的规则）。规则级元数据不合法的项在 `ruleErrors` 里定位并跳过自身，不影响其他规则。
- 每条规则的 `dataDirs` 元素使用插件的 `dsh.dataDirs` 协议（v1/v2 全部字段：`root`、`id`、`label`、`path`、`include`、`exclude`、`children`、`env`、`resolve`、`required`、`backup`、`role`、`allowOutsideHome`），解析/校验/诊断与 `package.json` 的 `dsh.dataDirs` 共用 `parseDeclaredAreas`。文件与目录区域同形；单条坏条目只跳过自身，诊断带所属 `ruleId`。
- 顶层规则可直接写绝对 `path`（v2；必须 `allowOutsideHome: true` + 固定 `id`），用于图形化手选主目录外目录；禁区/盘根拒绝，运行时走受限绝对路径通道。**这是 DCM `customData` 私有扩展**（通过 `parseDeclaredAreas(..., { allowDirectAbsolutePath: true })` 仅对规则文件开启），不属于上游公共 `dsh.dataDirs` 插件协议（[`xiajiajun516/dsh-data-dirs`](https://github.com/xiajiajun516/dsh-data-dirs)）。
- `role: 'config'` 与 `role: 'assets'` 的规则都进入 `customData`；`role: 'cache'` 与 `backup: 'skip'` 不采集。`role` 只作展示。
- 同一物理区域（同根、路径相等或互为包含）被多条规则声明时：读取侧先声明者生效，后来规则的该区域被剔除并记 `dropped`（`ruleId` + `path` + `reason: 'duplicate-rule-path'`）；保存（PUT）遇到规则级错误或跨规则重叠直接返回 400 且不写文件。
- 只接受上面的 `rules[]` 新形状；旧的单列表 `{ dataDirsVersion, dataDirs }` 不读取、不迁移、不回写（用户 2026-12-25 明确不做旧格式兼容）。
- 规则文件在 `SELF_CONFIG_FILES` 白名单内，随 `self` 分区默认导出/导入。规则文件不含凭据。
- 入口：导出、定时备份、同步内容选择器的 customData 分组「管理自定义数据…」；命令面板 `customData.open`。规则页为独立 task view。

## 规则来源、分区与单元

- 每条规则解析为一个 `PluginDataSource`：`id = custom-data-<ruleId>`、`packages = [custom-data-<ruleId>]`、`evidence = 'measured'`、`groupLabel = 规则名`；`dataDirsVersion: 2` 时保留 `protocolVersion: 2`。
- `customData` 是独立分区（`SectionId`），payload 为 `files`，ZIP 前缀 `custom-data/`；默认不包含、仅手动同步、设备相关。
- 单元 = 协议区域（含 `children`；文件/目录）。单元 id 沿用 `customData:<区域身份>`；区域身份由「规则作用域来源 id + 根/路径或固定区域 id」生成，因此不同规则的同名区域 id 不会互相串选。导出/备份/同步选择器里单元的 `group` 为规则名，规则内多个区域可整组三态勾选、也可下钻到单个区域。
- 发现清单只读扫描 `osHome` / `dshHome` 的顶层目录，排除已知分区、规则与敏感/结构目录；带总时间/条目预算，不读内容、不跟随链接；顶层单文件不自动列出。扫描时按**全部规则**的已收集区域认领顶层目录。

## HTTP API（`/api/dsh-config-manager/custom-data`）

- `GET`：`{ ok: true, rules: [{ id, name, dataDirsVersion, dataDirs }], diagnostics: { fileError?, ruleErrors: [{ index, ruleId?, reason }], dropped: [{ ruleId, path, reason }], warnings: [{ ruleId, path, field, value }], areasTruncated } }`。`rules` 只含元数据有效的规则；规则级错误在 `ruleErrors`（`reason`：`not-an-object` / `invalid-rule-id` / `duplicate-rule-id` / `invalid-rule-name` / `duplicate-rule-name` / `invalid-data-dirs` / `invalid-data-dirs-version`）；`dropped` / `warnings` 均带 `ruleId`。
- `PUT`：请求体 `{ rules: [{ id, name, dataDirsVersion, dataDirs }] }`。规则级错误或跨规则重叠 → 400（`{ error, diagnostics? }`）且不写盘；合法时在 mutation lock 内写文件、重读并返回与 GET 相同的形状（无效 `dataDirs` 条目保留在规则原文里，诊断随响应返回）。不再接受旧扁平请求体。
- `POST`：只读发现扫描，返回与之前相同的 `{ ok: true, candidates }`；认领集合包含全部规则声明的顶层目录。

## 导出 / 导入 / 备份

- `includeItems.customData` 仍是区域单元白名单（键形不随规则改变）；`customDataSkipped` 记录被预算/安全规则挡下的条目（`path`、`bytes`、`reason`）。
- 绝对路径（`allowOutsideHome`）区域导出/备份/导入沿用现有 `//…` 包内编码与受限绝对路径通道；跨机解析路径不一致整块拒绝（零写入）。导入缺省不覆盖。
- 选择器的规则归组来自单元的 `group`（规则名），不改变白名单语义。
- 导出：`manifest.customDataRules` 携带**本次确有文件落包**的规则声明（`{ id, name, dataDirsVersion, dataDirs }`）；没有 customData 文件时不写该字段；字段缺省合法，畸形只告警。带 customData 但缺规则声明的旧单规则包不做兼容（按无规则声明处理）。
- 导入：`manifest.customDataRules` 与本机规则一起参与导入分析。本机已有同 id 规则时不改其定义；缺失且本次有可导入文件的规则生成一个可勾选的创建项（`customData:rule:<ruleId>`，`group` 为该规则名，`target` 为 `@$/dsh-config-manager/custom-data.json`，`mergeTarget: true`），排在文件项之前。选中并执行创建项时，把规则合并进 `custom-data.json`（保留其它规则与无效条目；同 id 不覆盖；名称与本机冲突时追加唯一后缀；与现有声明重叠或非法则拒绝且不改文件）；未选中创建项时，依赖该规则的文件项按既有导入白名单安全失败、零写入。
- 规则文件作为创建项的目标进入导入快照，可随导入回滚恢复。
- 包内含 `manifest.customDataRules` 且含 `customData` 分区时，`self` 分区不再整文件导入 `custom-data.json`（由 customData 的逐规则创建项接管，避免覆盖本机其它规则）；没有该字段时 `self` 照旧导入。

## 同步（sync v2）

- 仅 sync v2 通道（Git / WebDAV / S3）支持 `customData`；Gist(v1) 同步不支持，按通道不支持处理并报告。
- `osHome`/`dshHome` 区域沿用现有 home 对象路径；absolute 区域使用 `@abs/<rootKey>[/<rel>]`：
  - `rootKey = sha256(规范化后的绝对规则路径)` 的前 32 位十六进制；
  - 文件区域的对象路径是 `@abs/<rootKey>`，目录区域是 `@abs/<rootKey>/<rel>`；
  - 原始绝对路径不出现在同步对象路径中。
- `object-path-resolver` 默认拒绝 `@abs/`；只有本地 `customData` 规则（`allowOutsideHome: true`、`id` 固定、解析后绝对路径的 rootKey 匹配）生成的 authority 才能解析，并通过 `absoluteFsOf(root)` 受限门面读写。本地规则集合为全部规则来源；无匹配规则/路径不同/符号链接/junction/系统禁区 → 跳过并报告、零写入。版本恢复与 undo 同样受约束。
- absolute 单元必须显式出现在 `customDataInclude`；仅勾选分区不自动带入 absolute 单元。同步预览/结果报告被跳过的单元及原因。
- 目标机需有同一绝对路径的规则（随 `self` 规则导入或手动添加）；否则跳过并报告。同步不自动创建规则。
