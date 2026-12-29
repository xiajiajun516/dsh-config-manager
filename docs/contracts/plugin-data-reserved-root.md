# `$DSH_HOME/plugin-data/<pkg>/` 预留根契约（v1，**DSH 尚未落地**）

> 定位：对外数据格式与协议契约 ｜ 真源：src/schema/ 与 tests/conformance/ ｜ 最后核对：2026-12-27
>
> 本文件回答一个问题：**如果**某个插件的用户数据出现在 `$DSH_HOME/plugin-data/<包名>/` 下，配置管理器按什么规则解释它。
>
> - 状态：**预留根（spec-first）**。DSH 自身**尚未创建**该目录、也**尚未**把它作为插件数据的默认位置；
>   本契约只固定「一旦它存在，规则是什么」，不宣称它是 DSH 的官方目录。
> - 本仓实现状态（两阶段）：
>   - **本插件读侧已接线并验证**：`src/core/plugin-data-registry.ts` 的 `reservedRootSources()` 已在 `PluginDataAdapter`（`src/adapters/plugin-data.ts`）接入来源表，会按当前 profile 的 `dependencies` 白名单扫描 `$DSH_HOME/plugin-data/<pkg>/`（受条目上限 `RESERVED_ROOT_MAX_ENTRIES` 保护，过滤敏感文件名并产出 `adapter.pluginDataReservedUnknownPackage` / `adapter.pluginDataReservedTruncated` 告警；已卸载插件目录由 `PluginDataAdapter` 的未知/悬空目录逻辑报告）。
>   - **DSH 宿主写侧仍待落地**：DSH 本体目前尚未普遍把插件数据写入 `$DSH_HOME/plugin-data/<pkg>/`；在该目录为空或不存在时，本通道静默不产生文件、不报错也不阻塞导出。
> - 取证基线：当前实现基线为 `dsh-config-manager@0.20.0`。
> - 相关契约：[`plugin-data-declaration.md`](./plugin-data-declaration.md)（本仓消费者说明与 `@$` 身份前缀；公共 `dsh.dataDirs` 权威规范见 [`xiajiajun516/dsh-data-dirs`](https://github.com/xiajiajun516/dsh-data-dirs)）、`docs/contracts/bundle-format-v1.md`（文件类分区的落盘形态）。

## 1. 为什么要有这个根

第三方插件的数据目前只有两条路进备份：**内置来源表**（只覆盖已知插件）或**插件自己声明**（`dsh.dataDirs`）。
两条路都要求「有人先知道位置」。`$DSH_HOME/plugin-data/<包名>/` 是第三条路：**约定优于声明** ——
插件把用户数据放进这个按包名分目录的位置，配置管理器就能按同一套规则识别，不需要每个插件都写声明。

代价是**不能猜**：包名要拼进磁盘路径，所以只认合法 npm 包名；`..`、反斜杠、绝对路径形态一律丢弃而不是「修一下」。

## 2. 目录形状（三段，固定）

对每个合法包名 `<pkg>`，`reservedRootSources()` 产出三条**同源**区域（`root: 'dshHome'`，即相对 `$DSH_HOME`）：

| 区域路径 | `role` | 进哪个分区 | 说明 |
|---|---|---|---|
| `plugin-data/<pkg>` | `config` | `pluginData` | 并排除 `assets` / `cache` 两棵子树（避免同一批文件被两个角色重复收） |
| `plugin-data/<pkg>/assets` | `assets` | `pluginAssets` | 大体积用户数据 |
| `plugin-data/<pkg>/cache` | `cache` | **都不进** | 可再生产物；只作为调研信息出现 |

- 三段是**同一个来源**（`id = 'reserved:' + <pkg>`，`packages = [<pkg>]`），不是三个独立来源：同一插件的三个角色一起出现、一起消失。
- `cache` 区域与 `config` 区域的 `exclude` 是**两道**独立的闸：前者让 `assets`/`cache` 不被算进 `config` 单元，后者让整棵 `cache` 子树永不进包。
- 证据标记为 `fixture`：本仓**没有**实测样本证明某个插件真的在用这个布局（DSH 未落地），不得把它写成 `measured`。

## 3. 包名合法性（唯一的输入校验）

包名来自「当前 profile 实际安装的依赖」（`profiles/<profile>/package.json` 的 `dependencies` 与 `node_modules/<pkg>/package.json`），
但仍要按形状过滤，因为它会被拼进磁盘路径（`src/core/plugin-data-registry.ts` 的 `isNpmPackageName`）：

- 拒绝含 `..` 的串、拒绝含反斜杠的串（路径逃逸与 Windows 分隔符形态）；
- 只接受 `^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$`：**全小写**，可带一层 `@scope/`；
- 非法包名**整条丢弃**（不进来源表、不告警为「未知包」，因为它的形状根本不该出现在这里）；
- 同名包按**首次出现**去重（后出现的重复项忽略，不合并、不覆盖）。

## 4. 身份与引用

沿用 `docs/contracts/plugin-data-declaration.md` 的 `@$` 身份前缀（上游公共协议规范见 [`xiajiajun516/dsh-data-dirs`](https://github.com/xiajiajun516/dsh-data-dirs)），不新增第二套编码：

- 单元 id = `<分区>:<身份键>`，`dshHome` 区域的身份键带 `@$`：`pluginData:@$plugin-data/<pkg>`、`pluginAssets:@$plugin-data/<pkg>/assets`。
- 包内引用 = `@$/plugin-data/<pkg>/…`（`encodeRootRef`），导入侧用 `splitRootRef` 还原成「`$DSH_HOME` 相对路径」。
- `@$` 是保留前缀：声明通道里以 `@$` 开头的 `path` 一律拒绝（`parseDeclaredAreas` 的 `reserved-prefix`），
  所以**外部声明无法伪造** `plugin-data/…` 的身份，也无法把 `@$` 形的路径塞进包内引用。

## 5. 收集与写侧的边界

下面四条是本契约规定的**规则**：包名合法性（§3）、身份编码（§4）以及本插件读侧采集与告警已接入 `PluginDataAdapter`；DSH 本体侧尚未普遍落盘该目录，因此目录下有真实插件数据时的端到端宿主产包行为取决于 DSH 写入侧何日落地。

- **收录条件**：包必须在当前 profile 的 `dependencies` 里（与 `dsh.dataDirs` 声明通道同一条白名单：只读当前 profile 实际安装的那份 `package.json`）。
  未安装的包即使 `plugin-data/<pkg>/` 存在，也不收录、不建立白名单。
- **未认领与超限告警**（已在 `PluginDataAdapter` 接入）：`adapter.pluginDataReservedUnknownPackage`（目录存在但包未安装，最多列出前 10 个未认领包名）与 `adapter.pluginDataReservedTruncated`（目录总条目超过 `RESERVED_ROOT_MAX_ENTRIES` 上限时告警截断）；文案键 `adapter.pluginDataReservedSkipped` 保留在文案表中供单区域跳过提示使用（目录整体不存在或不可读时静默跳过）。
- **敏感值**：命中敏感文件名/敏感路径形状的条目在收集期剔除并计数（与其它插件数据区域同一判据），预留根不是绕过通道。
- **写入**：导入时只有「本机已安装包」对应的预留区域在白名单内；包里的 `plugin-data/…` 路径**本身不构成授权**。
  这一点与 `dsh.dataDirs` 一致，理由相同：不能让一个恶意备份包决定它能写哪里。

## 6. 版本与兼容（本批零变更）

- **不新增分区、不改载荷版本**：`pluginData` / `pluginAssets` 仍是文件类分区，包内没有它们的 JSON 载荷，
  `version` 由接收侧重建（`{version:1, files}`，见 `bundle-format-v1.md` 的「两类分区的落盘形态差异」）。本契约不引入任何 schema 变更或迁移。
- **反向兼容是逐条路径裁决**：0.13 导入本批产出的包时，`@$/plugin-data/…` 逐条判 `adapter.pluginDataPathNotAllowed`，
  **不落盘、不覆盖**，该分区不恢复；包内其余分区照常导入（边界 → `docs/known-issues/known-limits.md` 的「0.13 无法恢复第三方插件数据」）。
- **不承诺跨版本可读**：`@$` 只解决「同一路径在两种根下互相冒充」的身份问题，不是兼容层。DSH 若将来把 `plugin-data/` 定成官方位置，
  届时以 DSH 的语义为准，本契约作废（不静默改写，标「已被取代」）。
- **声明通道照旧**：插件可以继续用 `dsh.dataDirs` 声明自己的目录；两条路的白名单与安全检查相同，`plugin-data/` 只是「不用声明也能被认出来」的约定。

## 7. 非目标

- 不定义 DSH 何时创建、谁来创建 `plugin-data/<pkg>/`，也不定义权限、清理与配额 —— 那是 DSH 侧的事，**当前未落地**。
- 不把 `plugin-data/` 写进任何「已支持」清单：本契约落地前，配置管理器对它不收集、不告警、不声明。
- 不覆盖「声明区域反向覆盖内置区域」的情形（例如某插件声明整个 `.dsh`）：那需要新的采集语义，不在本契约内。
