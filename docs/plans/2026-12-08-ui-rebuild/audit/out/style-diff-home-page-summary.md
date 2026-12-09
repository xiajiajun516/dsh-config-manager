# home-page 7 屏测量汇总（2026-12-09 · 只算不改）

> 一条命令跑完 7 屏（一次 `browser.launch()`）：
> `node audit/style-diff.mjs --space home-page --screens home,picker,schedule,export,import,import-detail,foreign`
> 逐屏明细在 `style-diff-home-all-<屏>.md`。本文件只是把 7 屏并成一张表 + 规则级聚合。

## 1 逐屏

| 屏 | 实现树 | 「改」行 | 折叠声明 | 缺 | 多 | 文案差 |
| --- | --- | --- | --- | --- | --- | --- |
| home（HP-01） | `HomePanel` | 544 | 131 | 0 | 0 | 11 |
| picker（HP-04） | `ContentPicker` + `Modal` | 441 | 110 | 4 | 2 | 28 |
| schedule（HP-02） | `BackupSectionsPicker` | 346 | 86 | 1 | 2 | 16 |
| export（HP-03） | `ExportView` | 436 | 110 | 4 | 0 | 33 |
| import（HP-05） | `ImportWizardView`（select） | 90 | 43 | 2 | 0 | 0 |
| import-detail（HP-06） | `ImportWizardView`（conflicts） | 139 | 79 | 3 | 0 | 5 |
| foreign（HP-07） | `ForeignImportView` | 395 | 113 | 2 | 0 | 16 |
| **合计** | 4 棵真实树 | **2391** | **672** | **16** | **4** | **109** |

去重后**唯一待改声明 628 条**（同一组件不同屏只算一次）。

## 2 声明 → 规则

672 条折叠声明按「属性 + 稿值 + 实现值」去重 = **254 条规则候选**。命中屏数最多的前 12 条：

| 处数 | 规则 | 命中屏 |
| --- | --- | --- |
| 16 | `font-size: 12px → 11px` | 6 屏 |
| 15 | `color: rgb(91,96,104) → rgb(129,133,140)` | 6 屏 |
| 13 | `line-height: 18px → 21px` | 5 屏 |
| 12 | `overflow: hidden → visible` | 5 屏 |
| 10 ×4 | `border-*-color: rgba(0,0,0,.12) → rgba(0,0,0,.04)` | 5 屏 |
| 9 ×2 | `padding-left/right: 14px → 10px` | 4 屏 |
| 9 | `border-top-width: 1px → 0px` | 5 屏 |
| 9 | `border-radius: 16px → 12px` | 6 屏 |

**结论：约一半声明来自 5 个 token 值差**（二级文本色、正文字号、行高、卡片描边/圆角、卡片 overflow）——改 `--cm-*` 定义比逐类改组件省一个数量级。

## 3 结构差 20 处（缺 16 / 多 4）按性质

| 屏 | 差 | 判定 |
| --- | --- | --- |
| schedule | 稿 520×740 弹窗 vs 实现同层 Card | 承载口径（待裁决） |
| schedule | 稿按可移植性 3 组 vs 实现按导出分类 9 组 | 分组口径（待裁决） |
| picker | 稿「插件数据」独立成行 vs 实现并入插件树 | 实现有意合并 |
| export | 缺 4：`credentialsStatus`（count 0）行，稿列出、实现不渲染空分区 | 真差（一处过滤条件） |
| import / foreign | 各缺 2：稿有页头 `.sy-head`（标题 + meta 行），实现只有 `sectionTitle` | 真差（两屏同一处） |
| import-detail | 缺 3：冲突卡的说明行/徽章粒度差异 | 真差 |
| foreign | 排序 + 「已检测到」徽章 + 「命中路径：」前缀 | 行内结构差 |

## 4 像素抽检（style-diff 的盲区检查）

`compare_design`（1280×800，只比 main 槽位 562×664）：**home 差 16.8%**。

- style-diff 报 0 结构差，但视觉上状态条**换行**了：`flex-wrap: nowrap → wrap` + `height: 30px → 64px`（这 2 条在 131 条里）
- 换行把工具条和整张活动表往下推，末行溢出 → 16.8% 的主因就是这 2 条声明，不是几十条字号差
- 结论：**0 结构差 ≠ 视觉没问题**；关键屏（home / export）要配 `compare_design` 复核

## 5 稿自身数字不自洽（照抄，未抹平）

- picker：工具条 308/314 vs 逐行相加 284/290
- export：头行 1 482 条目 vs 逐行 660；合计 12.4 MB vs 逐行 24.5 MB
- picker：「插件 23/23」但只列 6 个插件行（各 1/1）
