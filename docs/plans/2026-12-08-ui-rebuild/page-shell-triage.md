# PAGE_SHELL 逐类归组（DS-S2 第四轮）

> **只出判据与清单，不实现守卫、不改 `module.css`。**
> 数据来源：`.tmp/ds-triage.mjs`（逐类声明明细 + 调用点）、`src/client/common/ui.tsx` 原语签名、`module.css` 的 `[data-tone]` / `[data-kind]` 取值、`.tmp/ds-triage-verify.mjs`（四组回查自证）。
> 前序：`design-system-skeleton.md` §2.0 的 `PAGE_SHELL` 定义（页面入口 css ∩ 非 `common/` = 60 类 / 136 处）。

---

## 0. 三个数（你要的「起步违规」）

| 组 | 类数 | 起步违规 | 守卫能否一次立 |
|---|---|---|---|
| **A 真外壳**（`LAYOUT_ONLY`） | **27** | **0 条** | 能，不用棘轮——现有声明里只有 `min-height: 0` / `height: 8px`，都不是控件档 |
| **B 应换原语**（移出白名单） | **12** | 不判（不计入） | 移出即 0 违规，但每类要处理「原语缺什么」（见 §2） |
| **C 排版块**（`TYPO_BLOCK`） | **17** | **13 条**（全 `color`） | 需棘轮：先登记 13，只许降 |
| **D 容器状态底色**（`SURFACE`） | **4** | **4 条**（2 条 `color` + 1 条 `font-weight:500` + 1 条 `min-height:32px` 命中控件档） | 需棘轮：先登记 4 |
| 合计 | **60** | **17 条** | A 组可立刻立绿 |

四组数由 `.tmp/ds-triage-verify.mjs` 回查实测声明自证：`A=27 / B=12 / C=17 / D=4`，去重 60；A 违规 **0**、C 的 `color` **13**、D 违规 **4**。第一次我手数 D 组是 3，漏了 `profileRowMain` 的 `font-weight:500`，被自证脚本抓出来。

**A 组 0 违规是这一轮最重要的发现**：`LAYOUT_ONLY` 不必等棘轮、不必改造，27 个类现在就已经合规。三分组真正要付代价的只有 C 的 13 条 + D 的 4 条。

---

## 1. 四组而不是三组（实测多出 D 组）

你给的 A/B/C 覆盖不了 `statStrip` / `profileRow` / `profileRowMain` / `libraryFilters`：

- 它们**不是控件**（B 不成立）
- 但也不是「文字排版」（C 不成立）
- 它们要的是**容器底色与状态底色**（`.statStrip` 在 error/warn 态换 `color-mix` 底；`.profileRow` 选中态上 accent 7% 底）

这正是你提的那个备选口径（「放宽到布局 + 背景分区色」）**对一小撮成立**。加第 4 组 `SURFACE`：允许 `background*` / `border-radius` / `min-height`（但 `min-height` 命中 24/28/32 仍算违规），禁 `font-*` / `line-height` / `color`。

---

## 2. 60 个类逐类归组

「用」= TSX 调用点数。理由列是**它的非布局声明**（这就是它归这组的唯一依据）。

### A 真外壳 —— 27 个，`LAYOUT_ONLY`

| 类 | 用 | 非布局声明 | 理由 |
|---|---|---|---|
| `activityCard` | 3 | `min-height:0` | 只有 flex 项最小高度 |
| `activityCardFill` | 2 | — | 纯布局 |
| `activityHeader` | 1 | — | 纯布局 |
| `activityRows` | 2 | `min-height:0` | 列表容器 |
| `activitySummaryText` | 1 | — | 纯布局 |
| `artifactList` | 1 | `min-height:0` | 限高内滚容器 |
| `badgeRow` | 2 | — | 徽章行排布 |
| `cellMetaNoteText` | 2 | — | 纯布局 |
| `emptySteps` | 1 | — | 空态步骤排布 |
| `kvValue` | 10 | — | 键值行右侧 |
| `libraryEmptyFill` | 1 | — | 空态填充 |
| `libraryFilterRow` | 1 | — | 筛选行排布 |
| `libraryFooter` | 1 | — | 底栏排布 |
| `libraryListState` | 2 | `min-height:0` | 加载/空态容器 |
| `librarySkeletonRegion` | 1 | — | 骨架区 |
| `listHeaderRow` | 1 | — | 列头排布 |
| `pickerAction` | 3 | — | 选择器动作位 |
| `pickerBtn` | 2 | — | 选择器按钮位 |
| `profileRowName` | 1 | — | 档案名格 |
| `profileRowTitle` | 1 | — | 档案标题格 |
| `sectionPickerRow` | 2 | — | 分区选择行 |
| `snapshotList` | 10 | — | 快照列表（`gap: 10` 单一来源） |
| `snapshotPickerRow` | 2 | — | 快照选择行 |
| `splitBtn` | 4 | — | 分裂按钮容器 |
| `syncChannelBody` | 2 | — | 通道卡正文 |
| `toolRow` | 1 | — | 工具行 |
| `viewBody` | 30 | `min-height:0` `height:8px` | 页面主体（8px 是分隔线高度，非控件档） |

### B 应换原语 —— 12 个（移出 `PAGE_SHELL`）

| 类 | 用 | 现在的非布局声明 | 该用哪个原语 | 原语缺什么 |
|---|---|---|---|---|
| `libraryFilter` | 1 | `height:24px` `border-radius:r-2` + 三态（`[data-active]` 底色 / `color:accent` / `fw:600`） | `Chip`（`ui.tsx:244`） | **缺 `active` prop**：`Chip({ children, title, className })` 无状态位；且 Chip 现为 19px pill，需接受 24px 档 → 扩 `Chip` 加 `active?` + `size?`（不新建） |
| `libraryFilterCount` | 1 | `fs:meta` `color:tertiary` + `[data-active]` 内 `color:inherit` | `Chip` 内嵌文本 | 缺「跟父色继承」的计数形态；`Badge` 无数字窄 pill → 用 Chip 内 `<span>` + `color:inherit`，**不需要新原语** |
| `librarySearch` | 1 | `height:28px` `border-radius:r-2` `background:input-major` `fs:base` `color:primary` | `Field` + `.input`（`ui.tsx:350`） | **不缺**：`Field({ label, hint, tooltip, children })` + 现有 `.input` 全对得上（28px 就是 `--cm-h-md`） |
| `librarySort` | 1 | `height:30px` `border-radius:r-3` `background:layer-2` `fs:table` `color:secondary` + hover | `Select`（`common/Select.tsx`） | **缺档位对齐**：现 30px，控件档只有 28 → 传 28，视觉差 2px 记进已知偏差 |
| `statHealthAction` | 1 | `background:none` `fs:table` `fw:600` + hover 底 + `r-2` | `Button variant="ghost" size="sm"`（`ui.tsx:46`，签名有 `variant`/`size`/`className`） | **不缺** |
| `activityRowAction` | 1 | `background:none` `color:inherit` + accent 8% tint | `IconButton`（`ui.tsx:115`，有 `active`/`danger`）或 `Button ghost` | **不缺** |
| `statSeg` | 1 | 6 条：`background:none` `fs:meta` 三态色 `bg:hover` `fw:700` | `Segmented`（`ui.tsx:522`，`items`/`active`/`onChange`，已用 `data-active`） | **缺 `dim` 项态**：`.statSegDim` 的降权项 Segmented 没有 → 扩 item 加 `dim?: boolean` |
| `statSegDim` | 1 | `color:tertiary` | 并入上一条的 `dim` 项态 | 同上 |
| `statValueSkeleton` | 1 | `height:12px` `border-radius:r-1` | `Skeleton`（`common/Skeleton.tsx`） | **不缺** |
| `activityBadge` | 1 | `line-height:1.5` | `Badge`（`ui.tsx:213`，`kind` 4 态） | **不缺**（行高归 Badge 内部） |
| `activityEmpty` | 1 | `fs:meta` `color:tertiary` | `Empty`（`ui.tsx:408`） | **缺次要说明槽**：`Empty({ children })` 只有一个 children，无 `desc`/副色 → 扩 `Empty` 加 `desc?: ReactNode` |
| `formError` | 14 | `fs:meta` `color:error` | `Field` 的 error 槽 / `ErrorList`（`common/ErrorBanner.tsx`） | **缺行内表单错误**：`ErrorBanner` 是块级；`Field` 无 `error` prop → 扩 `Field` 加 `error?: ReactNode`（扩展优先于新建） |

**12 个的能力账**：不缺能力 **5**（`librarySearch` `statHealthAction` `activityRowAction` `statValueSkeleton` `activityBadge`）；需扩现有原语 **5**（`Chip.active/size`、`Segmented` 项 `dim`、`Empty.desc`、`Field.error`、`Select` 档位对齐）；不需新原语只需内嵌文本 **1**（`libraryFilterCount`）；需核 **1**（`statSeg` 是否真该整组换 `Segmented`——若 `dim` 不实现就换成「`Chip` 组」）。

> **没有一条需要「新建原语」**。全部是给 `common/ui.tsx` 已有组件加一个可选 prop。

### C 排版块 —— 17 个，`TYPO_BLOCK`（允许 `font-*` / `line-height`，禁 `color` / `background` / `border-radius`）

| 类 | 用 | 保留（字号类） | `color`（需外推） |
|---|---|---|---|
| `activityHead` | 1 | `fs:table` `lh:1.25` | `tertiary` |
| `activityKind` | 1 | `lh:1.5` `fs:meta` | `tertiary` |
| `activityResultOk` | 1 | `lh:1.5` `fs:meta` | `tertiary` |
| `activityRow` | 2 | `fs:table` `lh:1.5` | — |
| `activitySummary` | 1 | `lh:1.5` `mono` `fs:meta` | `secondary` |
| `activityTime` | 1 | `lh:1.5` `mono` `fs:meta` | `tertiary` |
| `activityTitle` | 1 | `fs:meta` `fw:700` | `tertiary` |
| `categoryDesc` | 3 | `fs:meta` | `tertiary` |
| `cellMeta` | 8 | `fs:meta` | `tertiary` |
| `detailLines` | 2 | `fs:meta` | — |
| `kvKey` | 12 | `fs:meta` | `tertiary` |
| `kvRow` | 12 | `fs:table` | — |
| `libraryCount` | 1 | `fs:table` | `secondary` |
| `profileRowHeader` | 1 | `fs:table` | — |
| `profileRowMeta` | 1 | `fs:meta` `fw:400` | `tertiary` |
| `statHealth` | 2 | `fs:table` `fw:600` | `primary` |
| `warnList` | 8 | `fs:meta` | `secondary` |

### D 容器状态底色 —— 4 个，`SURFACE`（允许 `background*` / `border-radius` / `min-height`，禁 `font-*` / `line-height` / `color`）

| 类 | 用 | 现在的声明 | 理由 |
|---|---|---|---|
| `libraryFilters` | 1 | `border-radius:r-3` `background:layer-2` | 筛选条容器底（分区色，属外壳职责） |
| `profileRow` | 1 | `border-radius:r-3` `background:layer-2` + accent 7% 选中底 | 行容器 + 选中态底 |
| `profileRowMain` | 1 | `font-weight:500` `background:none` `color:primary` `color:accent`（选中） | **3 条起步违规**，见 §4 |
| `statStrip` | 1 | `min-height:32px` `border-radius:r-3` `background:layer-2` + error 7% / warn 6% 底 | **`min-height:32` 命中控件档 = 1 条起步违规**；三态底色属分区状态色 |

---

## 3. C 组的 13 条 `color` 去向（逐条）

| # | 现类 | 现在的 `color` | 该由谁承担 | 现成有没有 |
|---|---|---|---|---|
| 1 | `activityHead` | `label-tertiary` | 列头文字色 | **无**。`.listHeaderRow` 只管排布；`data-display` 节没有「表头文字」语义类 → 需要 |
| 2 | `activityKind` | `label-tertiary` | 类别文字 | **无**。它不是状态，是分类，四态 tone 里没有对应位 |
| 3 | `activityResultOk` | `label-tertiary` | 结果文字 | **无文字版**。`.statusDot[data-kind='ok']` 是点，不是文字 |
| 4 | `activitySummary` | `label-secondary` | 上提到共同父级 | **可**，但见注 |
| 5 | `activityTime` | `label-tertiary` | 同 #4 | **可**，但见注 |
| 6 | `activityTitle` | `label-tertiary` | 同 #4 | **可**，但见注 |
| 7 | `categoryDesc` | `label-tertiary` | 上提父容器 | **可**（父 `.sectionOptionRow` 只有一个文字层） |
| 8 | `cellMeta` | `label-tertiary` | 上提行容器 | **可**（`.cellMeta` 是行内唯一次要文字） |
| 9 | `kvKey` | `label-tertiary` | 上提 `.kvRow` | **可**（值 `.kvValue` 无 color ⇒ 继承父级，需给值显式 primary） |
| 10 | `libraryCount` | `label-secondary` | 计数文字 | **无**。`Badge` 无文字版 |
| 11 | `profileRowMeta` | `label-tertiary` | 上提 `.profileRowMain` | **可**（主名 primary 需显式） |
| 12 | `statHealth` | `label-primary` | 删（继承 `body` 的 primary） | **可，直接删** |
| 13 | `warnList` | `label-secondary` | 上提父容器 | **可**（整块只有一种文字色） |

**结论：**

- **可直接删 1 条**：#12（`body` 已设 `color: label-primary`）。
- **可上提父容器的 8 条**：#4–#9、#11、#13。
  **但 #4/#5/#6 有前提**：三条同族里 #4 是 `secondary`、#5/#6 是 `tertiary` ⇒ **不能共用同一个父色**，要拆两级（父容器 secondary + `.activityTime`/`.activityTitle` 保留 tertiary）。所以严格说**无痛上提是 6 条**（#7 #8 #9 #11 #13 + #4），另 2 条（#5 #6）需要一个共同父级并保留一条 `color`。
- **没有现成对应、且不该造 tone 的 4 条**：#1 `activityHead`、#2 `activityKind`、#3 `activityResultOk`、#10 `libraryCount`。它们都是「次要文字在无明显共同父级色的位置」。
  **建议**：在 `primitives` 加一个**语义文字类**（`.metaText { color: var(--cm-text-3) }`），4 条全换成它——这是**扩展一个类**，不是新建一套。若不批，这 4 条留在基线里，只许减不许增。

**`[data-tone]` 现有取值只有 4 个**：`ok` / `info` / `warn` / `error`（`.badge[data-kind]` 与 `.statusDot[data-kind]` 各 4 态）。**没有「中性/次要」tone**，所以 #1/#2/#3/#10 不可能靠现有 tone 承担——这也是「不要造」的依据：造第五个 tone 会污染四态语义。

---

## 4. D 组的 4 条起步违规

| # | 类 | 声明 | 为什么算违规 | 处置建议 |
|---|---|---|---|---|
| 1 | `profileRowMain` | `font-weight: 500` | `SURFACE` 禁 `font-*` | 删（字重交给 `.profileRowName` 那层，或由行原语给） |
| 2 | `profileRowMain` | `color: label-primary` | `SURFACE` 禁 `color` | 删（继承 `body` primary） |
| 3 | `profileRowMain` | `color: var(--cm-accent)`（选中态） | 同上 | 改由 `.profileRow[data-selected]` 的**后代选择器**承担（主语换成 `.profileRow`），或接受这条进基线 |
| 4 | `statStrip` | `min-height: 32px` | 命中 `CONTROL_TIER`（24/28/32） | 它是**容器**不是控件，32px 是视觉高度。二选一：改 `min-height: 30px`（布局档）/ 给 `SURFACE` 加「`min-height` 一律视为布局」的例外 |

`profileRowMain` 一个类占了 3 条——它同时是「可点行主体 + 选中态」。若按 #3 的建议把选中色改挂 `.profileRow[data-selected]`，这一个类就降到 0 违规。

---

## 5. 守卫落地顺序（建议，本轮未实现）

1. **先立 A 组 `LAYOUT_ONLY`**——27 类、**0 违规**，一次立绿，立刻能抓新写的页面自绘。
2. **再立 C/D 组并记基线**：C = 13 条 `color`、D = 4 条。棘轮口径同 `CEILINGS`（只许减，到 0 删条目）。
3. **B 组从白名单移除**，与「扩原语」一起做：5 个原语加可选 prop（`Chip.active/size`、`Segmented` 项 `dim`、`Empty.desc`、`Field.error`、`Select` 档位），**不新建任何原语组件**。
4. `PAGE_SHELL` 的推导要进守卫脚本（从 TSX 现算 60 类），**不能写死清单**——写死会随重构漂移。

---

## 6. 本轮改动

- 新建 `docs/plans/2026-12-08-ui-rebuild/page-shell-triage.md`（本文件）。
- `design-system-skeleton.md`：补「14 个保留类的作废待办」+ 指向本文件。
- **未改** `src/client/config-manager.module.css`、`tests/**`、`DESIGN.md`、`src/**`。
