# customData 分区与用户规则契约（issue #179）

## 规则文件

- 位置：`$DSH_HOME/dsh-config-manager/custom-data.json`
- 形状：`{ "dataDirsVersion"?: 1 | 2, "dataDirs": [ ... ] }`
- 每个 `dataDirs` 元素使用插件的 `dsh.dataDirs` 协议（v1/v2 全部字段：`root`、`id`、`label`、`path`、`include`、`exclude`、`children`、`env`、`resolve`、`required`、`backup`、`role`、`allowOutsideHome`），解析/校验/诊断与 `package.json` 的 `dsh.dataDirs` 共用 `parseDeclaredAreas`。文件与目录区域同形。
- 顶层规则可直接写绝对 `path`（v2；必须 `allowOutsideHome: true` + 固定 `id`），用于图形化手选主目录外目录；禁区/盘根拒绝，运行时走受限绝对路径通道。
- `role: 'config'` 与 `role: 'assets'` 的规则都进入 `customData`；`role: 'cache'` 与 `backup: 'skip'` 不采集。`role` 只作展示。
- 规则文件在 `SELF_CONFIG_FILES` 白名单内，随 `self` 分区默认导出/导入。单条无效规则只跳过自身并给诊断，不影响其它规则。
- 入口：导出、定时备份、同步内容选择器的 customData 分组「管理自定义数据…」；命令面板 `customData.open`。规则页为独立 task view。

## 分区与单元

- `customData` 是独立分区（`SectionId`），payload 为 `files`，ZIP 前缀 `custom-data/`；默认不包含、仅手动同步、设备相关。
- 单元 = 协议区域（含 `children`；文件/目录）。单元 id 沿用 `pluginData` 约定的 `customData:<区域身份>`（由协议身份生成，含固定 `id` 时优先用 id）。
- 发现清单只读扫描 `osHome` / `dshHome` 的顶层目录，排除已知分区、规则与敏感/结构目录；带总时间/条目预算，不读内容、不跟随链接；顶层单文件不自动列出。

## 导出 / 导入 / 备份

- `includeItems.customData` 是区域白名单；`customDataSkipped` 记录被预算/安全规则挡下的条目（`path`、`bytes`、`reason`），在导出结果页可见。
- 绝对路径（`allowOutsideHome`）区域导出/备份/导入沿用现有 `//…` 包内编码与受限绝对路径通道；跨机解析路径不一致整块拒绝（零写入）。导入缺省不覆盖。

## 同步（sync v2）

- 仅 sync v2 通道（Git / WebDAV / S3）支持 `customData`；Gist(v1) 同步不支持，按通道不支持处理并报告。
- `osHome`/`dshHome` 区域沿用现有 home 对象路径；absolute 区域使用 `@abs/<rootKey>[/<rel>]`：
  - `rootKey = sha256(规范化后的绝对规则路径)` 的前 32 位十六进制；
  - 文件区域的对象路径是 `@abs/<rootKey>`，目录区域是 `@abs/<rootKey>/<rel>`；
  - 原始绝对路径不出现在同步对象路径中。
- `object-path-resolver` 默认拒绝 `@abs/`；只有本地 `customData` 规则（`allowOutsideHome: true`、`id` 固定、解析后绝对路径的 rootKey 匹配）生成的 authority 才能解析，并通过 `absoluteFsOf(root)` 受限门面读写。无匹配规则/路径不同/符号链接/junction/系统禁区 → 跳过并报告、零写入。版本恢复与 undo 同样受约束。
- absolute 单元必须显式出现在 `customDataInclude`；仅勾选分区不自动带入 absolute 单元。同步预览/结果报告被跳过的单元及原因。
- 目标机需有同一绝对路径的规则（随 `self` 规则导入或手动添加）；否则跳过并报告。
