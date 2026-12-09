# 还原映射表：稿类名 → 实现类名（2026-12-09）

> 目的：让「稿 `.lb-row`」与「实现 `li.H87Y1q_artifactRow`」在工具里配成一对，
> 于是差异能落到「改哪条声明」，而不是「看拼图猜」。
>
> **按组件组织，不按屏。** 同一个组件在 44 屏里出现，只登记一次；换屏只是换参与比对的那几行。

## 0 权威来源与再生成

机器可读的唯一源：`audit/style-map.json`。下表由它生成，**手改无效**：

```powershell
node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space library-page --screen library --emit-map
# → 重写 audit/style-map.generated.md；把它的表格段落覆盖到本文 §2
```

条目总数：**68 条组件**。三类按屏参与，互不重叠（`only` 字段）：
列表屏 26 条（列表、行、筛选、底栏）、弹窗壳 5 条（弹窗/头/标题/正文/底栏 + 按钮）、
每个弹窗屏各自的内部件（restore 恢复计划、consult 维度卡、inspect 分组、delete 正文、pull 进度）。
两类完全不重叠的原因见 §6 —— 同一空间里，列表屏与弹窗屏几乎不共用组件。

**先把工作量看一遍**：`restore-workload.md`（6 屏三分法分解 + 根因聚合 + 状态乘数）。

## 1 三条实现侧规则（不守就会配错、报假差异）

1. **哈希类名用 `[class*=…]` 匹配**：CSS Modules 出来的是 `H87Y1q_artifactRow`，哈希前缀每次构建都可能变。
2. **前缀互相包含的必须收紧**：`artifactRow` / `artifactRowHead`、`libraryFilter` / `libraryFilterRow` /
   `libraryFilters` / `libraryFilterCount` —— 不收的话 `[class*="artifactRow"]` 会数到 18 个（该是 9 个）。
   收紧手段：加标签名（`li[class*="artifactRow"]`）、加组件前缀（`button[class*="libraryFilter"]`）、或 `:not()`。
3. **稿侧必须 `:visible`**：稿把一屏 8 种状态写在同一个 DOM 里（`[data-for]` + `display:none`），
   不过滤的话 `.lb-row` 数到 31 个、`.lb-list` 数到 6 个。

## 2 映射表（生成物）

| 稿选择器 | 实现选择器 | 组件 | 尺寸比对 | 备注 |
| --- | --- | --- | --- | --- |
| `.lb-scroll` | `[data-scroll-region="artifact"]` | 列表滚动区 | 是 | 稿 .lb-scroll 包 .lb-list；实现合成一个 ul —— overflow / padding-bottom 差异在这里显形 |
| `.lb-row` | `li[class*="artifactRow"]` | 产物行（四源共用） | 是 | 稿 gap 10 / nowrap；实现 gap 0 10 + wrap（详情区要换到第二行，wrap 是刻意） |
| `.lb-axis` | `[class*="artifactAxis"]` | 时间线左列 | 是 |  |
| `.lb-dot` | `[class*="artifactDot"]` | 时间线轴点 | 是 |  |
| `.lb-head` | `[class*="artifactRowHead"]` | 行头 | 是 | min-height 42 + padding 5px 2px 5px 0 |
| `.lb-main` | `[class*="artifactMain"]` | 行主列 | 否 |  |
| `.lb-title` | `[class*="artifactTitle"]` | 标题行 | 否 |  |
| `.lb-tag` | `[class*="chip"]` | 来源标签（Chip） | 是 | 叶子只剩文本：display/align-items 是 blockify 噪音，不比 |
| `.lb-name:not(.lb-mono)` | `[class*="artifactName"]:not([class*="artifactNameMono"])` | 标题文本 | 否 | 14px/500：时间型标题 |
| `.lb-name.lb-mono` | `[class*="artifactNameMono"]` | 标题文本（文件名·等宽） | 否 | 12.5px/400 等宽：只该给文件名 |
| `.lb-chev` | `[class*="artifactExpand"]` | 展开键 | 是 |  |
| `.lb-meta` | `[class*="artifactMeta"]` | 元数据行 | 否 | 12.5px muted |
| `.lb-badges` | `[class*="artifactBadges"]` | 徽章组 | 否 |  |
| `.lb-badge-warn` | `[class*="badge"][data-kind="warn"]` | 徽章（warn） | 是 |  |
| `.lb-badge-ok` | `[class*="badge"][data-kind="ok"]` | 徽章（ok） | 是 |  |
| `.lb-acts` | `[class*="artifactActions"]` | 行内动作组 | 否 |  |
| `.lb-btn` | `[class*="artifactActions"] button[class*="ghostButton"], …[class*="dangerButton"]` | 行内主操作 | 是 | 稿 26 高 / 500 12.5px / color muted / border transparent；实现走 ghostButton 原语 |
| `.lb-icobtn` | `[class*="artifactActions"] button[class*="iconBtn"]` | 行内更多（⋯） | 是 | 稿 26×26 + border transparent；实现 iconBtn 28×28 无边框（库页另有覆盖到 26） |
| `.lb-filters` | `[class*="libraryFilters"]` | 筛选行 | 否 |  |
| `.lb-chip` | `button[class*="libraryFilter"]` | 筛选片 | 是 | 必须加 button：libraryFilterRow / libraryFilters / libraryFilterCount 都含 libraryFilter |
| `.lb-chip-n` | `[class*="libraryFilterCount"]` | 筛选片计数 | 是 |  |
| `.lb-sort` | `[class*="librarySort"]` | 排序键 | 是 | margin-left:auto 由布局算出来，不比 margin |
| `.lb-search` | `[class*="librarySearchWrap"]` | 搜索框 | 是 |  |
| `.lb-foot` | `[class*="libraryFooter"]` | 底栏 | 是 |  |
| `.lb-foot .sy-btn:not(.sy-btn-primary)` | `[class*="libraryFooter"] button[class*="ghostButton"]` | 底栏按钮 | 是 |  |
| `.lb-foot .sy-btn-primary` | `[class*="libraryFooter"] button[class*="primaryButton"]` | 底栏主按钮 | 是 |  |
| `.lb-dlg` | `[data-cm-dialog]` | 弹窗 | 是 | 只在弹窗屏比 |
| `.sy-dialog-head` | `[data-cm-dialog] [class*="dialogHead"], …[class*="dialogHeader"]` | 弹窗头 | 是 | 只在弹窗屏比 |

## 3 覆盖进度（library-page 6 屏）

| 屏 | 稿 | 夹具 | 状态 |
| --- | --- | --- | --- |
| `library` | `library.html` | `harness/library.html` | ✅ 66 行「改」→ **0**，`compare_design` 2.4% → **0.7%** |
| `restore` | `library-restore.html` | `harness/restore.html` | ✅ 已量：305 行 / 115 条声明 / 结构差 6 / 文案 12 |
| `consult` | `library-consult.html` | `harness/consult.html` | ✅ 已量：276 / 121 / 1 / 13 |
| `inspect` | `library-inspect.html` | `harness/inspect.html` | ✅ 已量：468 / 170 / 10 / 18 |
| `delete` | `library-delete.html` | `harness/delete.html` | ✅ 已量：64 / 64 / 2 / 1 |
| `pull` | `library-pull.html` | `harness/pull.html` | ✅ 已量：78 / 78 / 1 / 2 |

稿的 `library.html` 自己还声明了 8 种状态（`default` / `filtered` / `nomatch` / `empty` / `loading` /
`sourcefail` / `expanded` / `menu`），夹具目前只渲 `default` —— 其余 7 种状态没有可比的实现页，
这一条是「还没量」，不是「已达标」。

## 4 比对过程里确认的真差异（不是映射表问题，是要修的）

| # | 现象 | 状态 |
| --- | --- | --- |
| 1 | **市场条目被当成文件名走等宽**：稿 6 个非等宽标题 + 3 个等宽；实现是 5 + 4 | ✅ 已修：`ArtifactTitle` 文本型加 `mono?`，只备份文件置 true（`artifact-view.ts:118 / 262`），测试 `artifact-view.test.ts` 钉住 |
| 2 | 行内主按钮走 ghostButton 原语：稿 `color:#5b6068` / 边框透明，实现 `#0f1115` / `rgba(0,0,0,.12)` | ✅ 已修：`.artifactActions .rowPrimary` 补 `color: var(--cm-lib-muted)` + `border-color: transparent`（9 行 × 5 属性 = 45 行差异的来源） |
| 3 | 徽章间距：稿 4px，实现 2px | ✅ 已修：`.artifactBadges { gap: 4px }`（动作组仍 2px） |
| 4 | 分隔线色：稿 `--dsh-line` = rgba(0,0,0,.12)，实现 `--cm-line-1` = rgba(0,0,0,.04) | ✅ 已修：`.librarySort` 与 `.libraryFooter` 的 `border` 改用 `--cm-line-3` |
| 5 | 徽章色：稿 warn `#8f5406` / ok `#157a46`，实现 color-mix 出的 ≈`#94630f` / `#19743d` | ✅ 已修：`.badge[data-kind='ok'\|'warn']` 改用 `--cm-lib-ok/-warn`（含 soft tint），见 `DESIGN.md` §颜色 |
| 6 | 底栏按钮 `line-height`：稿 `13px/1`，原语 1.25 | ✅ 已修：`.libraryFooter .ghostButton/.primaryButton { line-height: 1 }` |
| 7 | ~~**`restore` 屏结构未实现**~~ **（2026-12-09 更正，误判）** 实际 `restorePlanCard` 分组卡、组头、行、行内 +/- **都在**；34% 来自弹窗宽度 514 vs 520、数据行数不同、壳与正文排版值 | ⬜ 已拆进 `restore-workload.md` §2/§7；真结构缺只有 `delete` 的两段正文 |

## 5 已知边界

- 只比 computed style 与盒模型，**不比字形栅格**（字体落到不同字体时的细微宽度差不在这里）。
- `width` / `height` 只对 `geometry: true` 的条目比：文本长度差异会改尺寸，那不是样式问题。
- 颜色比到通道 ±1、alpha ±0.02（`color-mix` 与 sRGB 取整会造成不到 1 级的差）。
- 边框**颜色**只在至少一侧有可见边框（宽度 > 0 且不透明）时才计入 —— 0 宽边框的颜色差改不出任何像素。
- 稿把一屏的多种状态写在同一 DOM（`<meta name="dsh-states">`），工具只比**默认状态**；其余状态要有夹具页。

## 6 跨屏复用实测（2026-12-09 第二批）

改完 library 的 6 组声明后，同一命令重跑两屏：

| 屏 | 改前「改」行 | 改后「改」行 | 折叠后 | 复用到的 |
| --- | --- | --- | --- | --- |
| `library` | 66 | **0** | 18 → **0** | 6 组声明全收敛（9 行的按钮 / 徽章 / 底栏同时归零） |
| `restore` | 318 | **316** | 128 → **126** | 只有 2 行：`.badge[data-kind]` 的 ok/warn 色（其余 126 条是弹窗与计划列表独有组件） |

**结论（与「44 屏 = 1 次组件对齐 + 43 次装配」的预期相反）**：这一批 18 条的收益 **1.6%** 跨屏，远低于 30%。
原因不是工具，是**组件词表**：稿的每个屏用的是自己那套块（列表屏 = 行/徽章/底栏；弹窗屏 = 弹窗壳/分组/行），
两屏之间只共用原语（Badge、Button、Chip）与 token。

真正的杠杆在**同屏内**：一条声明修掉 45 行（9 个行内按钮 × 5 个属性）。
所以「改得少」靠的是「一个组件在多处重复」，不是「一个组件在多屏出现」。
