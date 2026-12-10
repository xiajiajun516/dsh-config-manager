# home-page 7 屏测量汇总（2026-12-10 19:22 复测 · 只算不改）

> 口径：以**当前工作区**的 `src/client/config-manager.module.css` 为准（21:00 后 `还原工兵` 已落 export 页改动；
> 工作区还有 market / sync 的未提交改动，但都不在这 7 屏的类里）。
> 命令（一次启动跑完 7 屏，逐屏产物 `home-final-<屏>.md`）：
> `node audit/style-diff.mjs --space home-page --screens home,picker,schedule,export,import,import-detail,foreign --md out/home-final.md`

## 1 逐屏（含 12-09 → 12-10 的变化）

| 屏 | 实现树 | 「改」行 | 折叠声明 | 缺/多 | 文案差 | 与 12-09 比 |
| --- | --- | --- | --- | --- | --- | --- |
| home（HP-01） | `HomePanel` | 544 | 131 | 0/0 | 11 | 持平（未施工） |
| picker（HP-04） | `ContentPicker`+`Modal` | 441 | 110 | 4/2 | 28 | 持平 |
| schedule（HP-02） | `BackupSectionsPicker` | 343 | 83 | 1/1 | 16 | −3（-3） |
| export（HP-03） | `ExportView` | 122 | 81 | 4/0 | 33 | **−314（−29）** ← 已施工 |
| import（HP-05） | `ImportWizardView`(select) | 90 | 43 | 2/0 | 0 | 持平 |
| import-detail（HP-06） | `ImportWizardView`(conflicts) | 139 | 79 | 3/0 | 5 | 持平 |
| foreign（HP-07） | `ForeignImportView` | 395 | 113 | 2/0 | 16 | 持平 |
| **合计** | 4 棵真实树 | **2074** | **640** | **16/3** | **109** | 改 −317 |

export 的 436 → 122 是**真施工结果**（页级 `.exportPage` + 内距/行档），不是夹具缩水：
该屏「缺 4」（稿 12 行 vs 实现 11 行，`credentialsStatus` 空分区不渲染）在复测里仍然存在。

## 2 声明 → 规则

640 条折叠声明按「属性 + 稿值 + 实现值」去重 = **252 条规则候选**。前 10 条：

| 处 | 规则 | 屏数 |
| --- | --- | --- |
| 13 | `color rgb(91,96,104) → rgb(129,133,140)` | 5 |
| 13 | `font-size 12px → 11px` | 5 |
| 12 | `overflow hidden → visible` | 5 |
| 11 | `line-height 18px → 21px` | 4 |
| 10×3 | `border-*-color rgba(0,0,0,.12) → .04` | 5 |
| 9×2 | `padding-left/right 14px → 10px` | 4 |
| 9 | `color rgb(91,96,104) → rgb(97,102,107)` | 4 |

**一半左右的声明来自 5 个 token 值差**（二级文本色 / 正文字号 / 行高 / 卡片描边 / 卡片 overflow）——
改 `--cm-*` 定义比逐类改组件省一个数量级。

## 3 结构差 16 缺 / 3 多（按性质）

| 屏 | 差 | 判定 |
| --- | --- | --- |
| schedule | 稿 520×740 弹窗 vs 实现同层 Card | 承载口径（待裁决） |
| schedule | 稿按可移植性 3 组 vs 实现按导出分类 9 组 | 分组口径（待裁决） |
| picker | 稿「插件数据」独立成行 vs 实现并入插件树 | 实现有意合并 |
| export | 缺 4：`credentialsStatus`（0 条目）分区行 | 真差（一处过滤条件） |
| import / foreign | 各缺 2：稿有页头 `.sy-head`（标题 + meta 行） | 真差（同一处） |
| import-detail | 缺 3：冲突卡说明行/徽章粒度 | 真差 |
| foreign | 排序 + 「已检测到」徽章 + 「命中路径：」前缀 | 行内结构差 |

## 4 像素抽检（12-09 读数，未复测）

`compare_design`（1280×800 → main 槽位 562×664）：home 差 **16.8%**。
style-diff 报 0 结构差，但状态条换行了（`flex-wrap nowrap → wrap` + `height 30 → 64`）——
**0 结构差 ≠ 视觉没问题**，关键屏要用 `compare_design` 复核。

## 5 稿自身数字不自洽（照抄，未抹平）

- picker：工具条 308/314 vs 逐行相加 284/290；「插件 23/23」但只列 6 个插件行
- export：头行 1 482 条目 vs 逐行 660；合计 12.4 MB vs 逐行 24.5 MB
