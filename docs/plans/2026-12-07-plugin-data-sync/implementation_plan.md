# 插件数据（pluginData）纳入同步 + 离线 CLI 收录 — 方案

日期：2026-12-07 ｜ 状态：切片 1 已落；切片 2 的**离线侧**已落（T3/T4/T5，HEAD `c93ba609`），**同步侧（T6）规划中**
相关：`src/adapters/plugin-data.ts`、`src/adapters/plugin-data-declared.ts`、`src/core/backup-plan.ts`、`src/schema/section-registry.ts`

## 1 目标

1. 同步设置里能勾选插件数据，**细到单个插件**（用户可能只想同步其中一部分插件的配置）。
2. 离线 CLI 也收录插件数据，取消「CLI 不收集 pluginData」这条旧规则。

## 2 现状（证据）

- `pluginData` 适配器：`portability='deviceSpecific'`、`defaultIncluded=false`（`src/adapters/plugin-data.ts:310-311`）；
  注册表另有 `syncOptIn: 'off'`、`payload.kind='files'`、`filePrefix='plugin-data/'`（`src/schema/section-registry.ts`）。
- 同步面口径：`portable ∪ OPT_IN_SYNC_SECTION_IDS`（`src/schema/section-catalog.ts:46`）⇒ `pluginData` 进不来，所以同步设置页没有它的勾选框。
- 备份/导入侧**已经**支持区域级勾选：`includeItems.pluginData = ['pluginData:.mnemon/data', …]`（`src/sync/backup-schedule-config.ts`）。
- 离线 CLI：`OFFLINE_EXCLUDED_SECTIONS = ['pluginData','pluginAssets','extras']`（`src/core/backup-plan.ts:90`），
  文件头给出的理由是「区域表由注册表 + 插件声明推导，判定住在 adapter（HostContext），而 CLI 绝不 import DSH 门面，手抄会漂移」。

## 3 已裁定的决策（用户 2026-12-07）

| # | 决策 | 落点 |
|---|---|---|
| D1 | 白名单**继承备份那份的键形与粒度**，但**同步存自己的一份副本**，不与备份共用 | 同步侧新字段 `pluginDataInclude: string[]`（键 `pluginData:<relPath>`）；首启从备份 `includeItems` 复制一次，之后互不影响 |
| D2 | **自动同步不带**插件数据 | `autoSyncEligible=false`（与 sessions 同档）；手动勾选才带 |
| D3 | 勾掉后**远端那份保留**，不新增按钮 | 删除只走既有「跟随远端删除」；勾掉时行尾给只读提示「远端仍保留 N 个目录」 |
| D4 | 体积：备份仍 2 GiB；同步单包 **64 MiB 硬上限**，超限报码而非静默缩 | 采集面优先优化：区域级白名单默认不选 → 只收声明目录 → 同内容去重 → 超阈值才生成 checksums |

## 4 粒度

| 级 | 单位 | 键 | 备注 |
|---|---|---|---|
| L1 | 分区 | `pluginData` | 同步设置里一行 |
| L2 | 插件（npm 包名） | 包名 | 组头勾选 = 全选该插件目录 |
| L3 | 目录（`dsh.dataDirs` 条目） | `pluginData:<relPath>` | 与备份同一套键，可互认 |
| ✗ | 单文件 | — | 不做：目录内是任意二进制，合并/回退会爆 |

## 5 改动面（按依赖顺序）

1. **扫描器去门面依赖**（✅ 已落）：`plugin-data-declared.ts` 抽出 `DeclaredReadPort`，新增
   `scanDeclaredDataSourcesVia(read, profile, max)` / `readProfileDependenciesVia(...)`，
   GUI 用 `ctx.fs.readFile` 包装、旧导出签名不变。CLI 可直接传 `node:fs/promises`，**不再需要抄区域表**。
2. **离线采集**（待做）：`backup-plan.ts` 给 `SectionCollectSpec` 加动态目录来源，`pluginData` 走
   `scanDeclaredDataSourcesVia` + 逐区域递归；`pluginData` 从 `OFFLINE_EXCLUDED_SECTIONS` 移入 `OPT_IN_BACKUP_SECTIONS`。
3. **CLI 参数**（待做）：`--sections pluginData` 选中即收该 profile 全部声明区域；`--include-items pluginData:<relPath>`
   按白名单收窄（缺省=全部声明区域）。
4. **同步接入**（待做）：注册表 `syncOptIn` 由 `'off'` 改成手工可选档；`pluginDataInclude` 进同步选择模型；
   载荷按区域整块哈希（不做三方合并，冲突整区域取舍）。
5. **规则**（最后做）：`AGENTS.md:143` 那行 199 B，文件离硬上限只剩 46 B ⇒ 必须**同字节替换**，不删其它规则。

## 6 切片 2 的两个语义阻塞（必须先定，不能猜）

1. **归档路径要不要带 root 段**：区域身份是 `root + relPath`（`osHome` / `dshHome` / `absolute`），
   而 ZIP 前缀只有 `plugin-data/`。两个 root 下同名 `relPath` 会在包内撞名；
   要么归档写 `<root>/<relPath>/…`（改契约），要么离线只收 `dshHome` 根并对其它 root 告警。
2. **环境变量覆盖判定**：adapter 会跳过被 `DSH_*` 覆盖的区域；离线侧要读同一批环境变量并给同样的告警，否则两边收录面不同。

## 7 不做

- 单文件级勾选；`pluginAssets`（只走 GUI）；插件数据参与自动同步。
