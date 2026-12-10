# night-home · home-page 7 屏夹具与施工单

作者：首页夹具（只造夹具与测量，不改任何 CSS、不改 `src/**`）
时间：2026-12-09 夜
数据来源：`audit/out/style-diff-*.json`（7 份，可复跑，命令见 §9）

---

## 0 结论摘要

1. **7 / 7 屏全部出数**。上一轮卡住的 `import-detail` 已解开（根因与修法见 §5）。
2. 合计「改」**2 375 行**（样式 2 267 / 尺寸 108），折叠成 **656 条待改声明**。
3. 结构差：缺 **16**、多 **3**。其中 6 条「缺」是映射表自身缺陷（§7），不是实现问题。
4. 文案差 **108** 条（工具 md 口径，不进 CSS 施工）。
5. 施工单按收益排序 §4：前 6 组覆盖 **1 128 行（47%）**，跨屏最大一组是 `pickerTreeRow`（284 行 / 2 屏）。

---

## 1 屏清单

`.tmp/design/home-page/` 共 7 个 html，屏名以文件名为准：

| 屏 | 稿声明状态 | 本夹具覆盖 | 渲染的真实组件 | 夹具页 |
| --- | --- | --- | --- | --- |
| `home` | 9（default / never / synctimeout / conflict / loading / empty / loadfail / access / schedule） | default | `HomePanel` | `audit/harness/home.html` |
| `picker` | 3（tree / search / none） | tree | `ContentPicker` + `Modal` | `picker.html` |
| `schedule` | 3（sections / area / cron） | sections | `BackupSectionsPicker` | `schedule.html` |
| `export` | 7（default / warn / encrypt / empty / running / done / confirm） | default | `ExportView` | `export.html` |
| `import` | 6（select / analyze / decide / confirm / running / done） | select | `ImportWizardView` | `import.html` |
| `import-detail` | 3（conflicts / mapping / secrets） | conflicts | `ImportWizardView`（决策阶段分支） | `import-detail.html` |
| `foreign` | 5（sources / selected / loading / empty / packing） | sources | `ForeignImportView` | `foreign.html` |

稿共声明 36 种状态，本批覆盖 7 种（每屏默认态）。其余 29 种要另建夹具页才能比。

---

## 2 逐屏数字

口径定义（避免和别处的「节点数」混用）：

- **节点数** = `style-map.json` 在本屏实际命中的组件条目数（`entries.length`）
- **规则命中行** = 逐元素 × 属性比对行数（`results.length`），含 ✓
- **改行** = 其中判为「改」的行数；括号内为 样式 / 尺寸
- **折叠** = 改行按「组件 + 属性 + 期望值 + 当前值」去重后的条数，即施工单可执行条数

| 屏 | 节点数 | 规则命中行 | 改行 | 折叠 | 缺 | 多 | 文案差 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| home | 20 | 531 | 531（517 / 14） | 118 | 0 | 0 | 11 |
| picker | 14 | 447 | 441（429 / 12） | 110 | 4 | 2 | 28 |
| schedule | 9 | 345 | 343（307 / 36） | 83 | 1 | 1 | 15 |
| export | 29 | 440 | 436（426 / 10） | 110 | 4 | 0 | 33 |
| foreign | 23 | 397 | 395（373 / 22） | 113 | 2 | 0 | 16 |
| import | 19 | 92 | 90（88 / 2） | 43 | 2 | 0 | 0 |
| import-detail | 22 | 142 | 139（127 / 12） | 79 | 3 | 0 | 5 |
| **合计** | **136** | **2 394** | **2 375（2 267 / 108）** | **656** | **16** | **3** | **108** |

单屏「改」最多：home 531；最少：import 90（该屏稿内容本来就少，只有步骤条 + 拖放区）。
**口径提醒**：合计含 8 行重复映射（import 的 `hp.iTitle` 与 `sync-title` 指向同一元素，见 §7.4），去重后净 2 367 行。

---

## 3 三分法

| 类别 | 数量 | 说明 |
| --- | --- | --- |
| 样式差 | 2 267 行 / 656 条声明 | 改 CSS 值即可 |
| 尺寸差 | 108 行 | 宽高 / 内边距 / gap，同样改 CSS，但会改布局 |
| 结构差 | 19（缺 16 / 多 3） | 元素数不一致；6 条是映射表缺陷、3 条疑夹具、其余为实现真差（§6） |
| 文案差 | 108 | 改数据或字典，不进 CSS |

---

## 4 施工单（按收益排序）

收益 = 「改」行数（× 影响屏数）。同一 `impl` 选择器的组一次改完所有屏。

### S1 `pickerTreeRow` —— 分区行 / 树行 · **284 行 · 2 屏**

picker 120 + schedule 164。同一实现类，改一次两屏同时受益。

| 屏幕 | 稿选择器 | 实现选择器 | 属性 | 期望 | 当前 |
| --- | --- | --- | --- | --- | --- |
| schedule | `.sy-sec-row` | `[class*="pickerTreeRow"]` | font-size | 13px | 14px |
| schedule | `.sy-sec-row` | `[class*="pickerTreeRow"]` | line-height | 19.5px | 21px |
| schedule | `.sy-sec-row` | `[class*="pickerTreeRow"]` | padding | 0 12px | 4px 0 |
| schedule | `.sy-sec-row` | `[class*="pickerTreeRow"]` | gap | 10px | 4px |
| schedule | `.sy-sec-row` | `[class*="pickerTreeRow"]`(第 2 行起) | border-top | 1px `rgb(0 0 0 / .12)` | 0 / `rgb(15 17 21)` |
| picker | `.hm-trow` | `[class*="pickerTreeRow"]` | line-height | 18.75px | 21px |
| picker | `.hm-trow` | `[class*="pickerTreeRow"]` | color | `rgb(15 17 21)` | `rgb(97 102 107)` |
| picker | `.hm-trow` | `[class*="pickerTreeRow"]` | padding | 0 12px（子行 34px） | 4px 0 |
| picker | `.hm-trow` | `[class*="pickerTreeRow"]` | gap | 8px | 4px |
| picker | `.hm-trow` | `[class*="pickerTreeRow"]`(第 4 行起) | border-top | 1px `rgb(0 0 0 / .12)` | 0 |

> 注意：两屏同一 impl 类的期望值不完全相同（gap 8 vs 10、lh 18.75 vs 19.5）。**不要合并成一条值**，按 `.sy-sec-row` / `.hm-trow` 各自的语义分支处理，或先确认稿是否有两个行高体系。

### S2 home 活动表 —— **272 行 · 1 屏**

| 组件 | 稿 | 实现 | 属性 | 期望 | 当前 | 行 |
| --- | --- | --- | --- | --- | --- | --- |
| 活动行 | `.hm-row` | `[class*="activityRow"]` | font-size | 12.5px | 12px | 12 |
| 活动行 | 同上 | 同上 | line-height | 18.75px | 18px | 12 |
| 活动行 | 同上 | 同上 | padding | 7px 14px | 10px | 12 |
| 活动行 | 同上 | 同上 | border | 行间无下边框、第 2 行起上边框 `rgb(0 0 0 / .12)` | 相反（每行下边框 `rgb(0 0 0 / .1)`） | 22 |
| 活动结果列 | `.hm-badge` | `[class*="activityBadge"]` | font-size | 12.5px | 12px | 12 |
| 活动结果列 | 同上 | 同上 | line-height | 18.75px | 18px | 12 |
| 活动结果列 | 同上 | 同上 | gap | 4px | normal | 24 |
| 活动结果列 | 同上 | 同上 | white-space | nowrap | normal | 12 |
| 活动动作 | `.hm-kind` | `[class*="activityKind"]` | font-size / lh / color | 12.5 / 18.75 / `rgb(91 96 104)` | 11 / 16.5 / `rgb(129 133 140)` | 36 |
| 活动详情 | `.hm-sum` | `[class*="activitySummary"]` | font-family / size / lh | SF Mono 栈 / 12.5 / 18.75 | ui-monospace 栈 / 11 / 16.5 | 36 |

### S3 `sourceRow` 外部来源行 —— **201 行 · 1 屏 · ⚠ 映射可疑**

| 屏幕 | 稿选择器 | 实现选择器 | 属性 | 期望 | 当前 | 行 |
| --- | --- | --- | --- | --- | --- | --- |
| foreign | `.hm-comp-row` | `[class*="sourceRow"]:not(...)` | font-family | `-apple-system, …` | `arial` | 8 |
| foreign | 同上 | 同上 | font-size | 13px | 13.3333px | 8 |
| foreign | 同上 | 同上 | line-height | 19.5px | normal | 8 |
| foreign | 同上 | 同上 | color | `rgb(15 17 21)` | `rgb(255 255 255)` | 8 |
| foreign | 同上 | 同上 | background-color | transparent | `rgb(255 255 255)` | 8 |
| foreign | 同上 | 同上 | padding | 0 12px | 8px 10px | 24 |

> **先核实再改**：`arial` + 白字 + 白底 + `13.33px` 是浏览器给表单控件的默认值，不是行容器的继承值。这 8 个命中点很可能落在 `<select>` / `<input>` 之类上，而不是行元素。若照单改 `sourceRow`，改的是控件而不是行。**这一组在核实前不要动。**

### S4 `sectionRow` 导出分区行 —— **148 行 · 1 屏**

| 稿选择器 | 实现选择器 | 属性 | 期望 | 当前 | 行 |
| --- | --- | --- | --- | --- | --- |
| `.hm-comp-row` | `[class*="sectionRow"]` | font-size | 12.5px | 12px | 11 |
| 同上 | 同上 | line-height | 18.75px | 21px | 11 |
| 同上 | 同上 | padding | 6px 14px | 4px 0 | 33 |
| 同上 | 同上 | gap | 12px | 10px | 22 |
| 同上 | 同上 | display | flex | grid | 11 |
| 同上 | 同上 | justify-content | space-between | normal | 11 |
| 同上 | 同上 | border | 行间无下边框、第 2 行起上边框 | 相反 | 19 |
| 同上 | 同上 | 行数 | 12 行（含「凭据状态」0 条） | 11 行 | 见 §6 |

> `display: grid → flex` 是布局口径变更，不是纯值差。理由：稿是三段（名 / 计数 / 体积）两端对齐，grid 也能做，先确认改 flex 是否会破坏 `sectionName` 的省略。

### S5 `categoryName` 分区名 —— **111 行 · 2 屏**

| 屏幕 | 稿 | 实现 | 属性 | 期望 | 当前 |
| --- | --- | --- | --- | --- | --- |
| schedule | `.sy-sec-name` | `[class*="categoryName"]` | font-size | 13px | 12.5px |
| schedule | 同上 | 同上 | font-weight | 400 | 500 |
| schedule | 同上 | 同上 | line-height | 19.5px | 21px |
| picker | `.hm-tname` | `[class*="categoryName"]` | 见 `style-diff-picker.md` 待改声明表（同为字号/字重/行高/颜色四项） | — | — |

### S6 import-detail 决策页 —— **112 行 · 1 屏**（本轮新测出）

| 组件 | 稿 | 实现 | 属性 | 期望 | 当前 | 行 |
| --- | --- | --- | --- | --- | --- | --- |
| 选边按钮 | `.hm-choice .sy-btn` | `[class*="choiceCard"]` | font-size | 12.5px | 12px | 4 |
| 选边按钮 | 同上 | 同上 | 字重 / 行高 / 内边距 / 边框 / 圆角 / 背景 | 见 `style-diff-import-detail.md` | — | 42 |
| 冲突卡 | `.hm-conflict` | `[class*="conflictItem"]` | 间距 / 边框 / 圆角 / 背景 | — | — | 16 |
| 冲突卡名 | `.hm-comp-name` | `[class*="conflictGroupTitle"]` | font-size / 字重 / 颜色 | — | — | 14 |
| 冲突卡说明行 | `.hm-comp-meta` | `[class*="conflictId"]` | font-family / size / color | — | — | 14 |
| 冲突徽章 | `.sy-pd-badge` | `[class*="severityError"]` | 字号 / 内边距 / 圆角 / 背景 / 颜色 | — | — | 11 |
| 决策页主按钮 | `.hm-action-row .sy-btn-primary` | `[class*="actionRow"] button[class*="primaryButton"]` | 高度 / 内边距 / 字号 / 背景 | — | — | 11 |
| 决策页次按钮 | `.hm-action-row .sy-btn:not(.sy-btn-primary)` | `[class*="actionRow"] button[class*="ghostButton"]` | 同上 | — | — | 10 |

### S7 import 步骤条 —— **62 行 · 1 屏**

| 组件 | 稿 | 实现 | 属性 | 期望 | 当前 | 行 |
| --- | --- | --- | --- | --- | --- | --- |
| 步骤序号 | `.hm-wire-n` | `[class*="stepperDot"]` | font-size | 12px | 11px | 6 |
| 步骤序号 | 同上 | 同上 | font-weight | 600 | 700 | 6 |
| 步骤序号 | 同上 | 同上 | line-height | 18px | 21px | 6 |
| 步骤序号（未到步骤） | 同上 | `[class*="stepperDot"]`（第 2 起） | color | `rgb(91 96 104)` | `rgb(129 133 140)` | 5 |
| 步骤序号（未到步骤） | 同上 | 同上 | background-color | transparent | `rgb(255 255 255)` | 5 |
| 步骤序号（当前步骤） | 同上 | `[class*="stepperDot"]`（第 1 个） | background-color | `rgb(15 17 21)` | `rgb(61 110 213)` | 1 |
| 步骤序号（当前步骤） | 同上 | 同上 | border-color | transparent | `rgb(65 118 230)` | 4 |
| 步骤名 | `.hm-wire-t` | `[class*="stepperLabel"]` | font-size | 12.5px | 11px | 6 |
| 步骤名 | 同上 | 同上 | line-height | 18.75px | 21px | 6 |
| 步骤名（未到步骤） | 同上 | `[class*="stepperLabel"]`（第 2 起） | color | `rgb(91 96 104)` | `rgb(129 133 140)` | 5 |
| 步骤 | `.hm-wire-step` | `[class*="stepperStep"]` | gap | 6px | 4px | 12 |
| 步骤条 | `.hm-wire-steps` | `[class*="stepper"]` | gap / padding / overflow | 6 / 0 / visible | normal / 2px / auto | 6 |

> 当前步骤的强调色是**蓝 → 黑**（稿用 `rgb(15 17 21)`，实现用品牌蓝 `rgb(61 110 213)`）。这是设计语言差异，改之前先确认 @U 是否允许；不改则「当前步骤」在视觉上永远偏蓝。

### S8 `checkboxRow` 分区勾选框 —— **51 行 · 1 屏**

| 稿 | 实现 | 属性 | 期望 | 当前 | 行 |
| --- | --- | --- | --- | --- | --- |
| `.sy-sec-id.hm-check` | `[class*="checkboxRow"] input` | width / height | 14px | 16px | 34 |
| 同上 | 同上 | color（勾选标记） | `rgb(91 96 104)` | `rgb(255 255 255)` | 17 |

> **口径待确认**：稿的勾选框是 14×14 的自绘方框（`color` 用于勾），实现是 16×16 的原生 `input`。改 `width/height` 只能让它变小，勾的颜色靠 `accent-color` 或原生主题，`color` 不生效。这条要么改结构（自绘），要么承认「原生控件」不同口径 —— **建议先归入「故意不做」清单**。

---

## 5 `import-detail` 解卡记录（本轮唯一新增能力）

**症状**：夹具页渲染出来的是「选择备份文件」页，不是稿的「解决冲突」。

**根因**（两处，缺一不可）：

1. `use-import-wizard-controller.ts` 里 `const step = imp.step` —— 读的是 **runStore**，不是 `ImportWizard` 实例的私有 `step`。上一版夹具只设了实例字段，store 仍是 `'select'`。
2. 渲染分支真条件是 `phase === 'conflicts' && step === 'preview'`，且 `conflictCollector === null || imp.plan === null` 时组件直接 `return null`。

**修法**（只改夹具 `audit/harness/home-page-screens.tsx`）：

```
实例字段（防 syncWizard 覆盖）→ syncWizard() → store.patch({ step: 'preview', phase: 'conflicts', plan, conflictCollector: new ConflictCollector(plan) })
```

顺序不能反：`syncWizard()` 会用实例快照覆盖 `store.step`。

**验证**：页面 `innerText` 首行为「解决冲突」；`pageerror` 0 条；文案差由 1 降到 0（标题原文对齐稿）。

---

## 6 结构差：实现真差 / 疑夹具 / 映射缺陷

| 屏 | 缺/多 | 选择器 | 稿 / 实现 | 判定 |
| --- | --- | --- | --- | --- |
| export | 缺 | `.hm-comp-row` → `sectionRow` | 12 / 11 | **实现真差**：稿把「凭据状态（0 条，只记配没配）」也列出来，实现把 0 条分区滤掉 |
| import-detail | 缺 | `.hm-choice .sy-btn` → `choiceCard` | 6 / 4 | **实现真差**：稿每卡 3 个按钮（保留当前 / 使用备份 / **稍后决定**），实现只有 2 个 |
| picker | 缺 | `.hm-tchild` → `pickerUnit` | 6 / 0 | **疑夹具**：插件分组的 6 个子行渲染成空文本行（`onRequestUnits` 传了 no-op，单元名没喂进去），不是实现缺 |
| picker | 多 | `.hm-tools` → `pickerToolbar` | 1 / 2 | **疑夹具/实现**：实现多出一个工具条容器层 |
| picker | 多 | `.hm-tgroup` → `pickerGroupTitle` | 8 / 16 | **实现结构差**：稿 8 组，实现 16 个分组标题节点（每组两个节点，可能 title + 折叠头），需人工看 DOM |
| schedule | 缺 | `.sy-list` → `pickerList` | 3 / 1 | **疑夹具**：稿三个分区列表（默认推荐 / 跨平台注意 / 仅本机），实现只渲染 1 个容器；夹具只喂了 `pluginData` 预览，另两组没有数据 |
| schedule | 多 | `.sy-sec-title` → `pickerGroupTitle` | 3 / 16 | **实现结构差**：同 picker，分组标题节点数不一致 |
| foreign / import / import-detail | 缺 | `.sy-head` → `headRow` | 1 / 0 | **映射缺陷**（见 §7） |
| foreign / import / import-detail | 缺 | `.sy-meta` → `sectionSubtitle` | 1 / 0 | **映射缺陷**（见 §7） |

结论：**16 条「缺」里，真正属于实现差的是 2 条**（export 凭据状态行、import-detail 第三颗按钮）；6 条是映射表缺陷；3 条疑夹具；其余是实现的分组节点数问题（不算缺失，是结构形态不同）。

---

## 7 映射表：本轮改动与待修

### 已加（`audit/style-map.json`，10 条，全部 `only: ["import-detail"]`）

`idt.card` / `idt.cardHead` / `idt.cardName` / `idt.cardMeta` / `idt.badge` / `idt.choices` / `idt.choiceBtn` / `idt.footer` / `idt.footerPrimary` / `idt.footerGhost`
—— 另加 `home-page.screens["import-detail"] = { design: "import-detail.html", impl: "import-detail.html" }`。

### 待修（不属于我改，写在这里由映射表负责人处理）

1. `sync-head`（`[data-slot="main"] .sy-head` ↔ `[class*="headRow"]`）与 `sync-meta`（`.sy-meta` ↔ `[class*="sectionSubtitle"]`）**没有 `only` 白名单**，于是对每一屏都跑。home-page 的 foreign / import / import-detail 三屏因此各多出 2 条假「缺」。
   建议：加 `only: ["sync-*"]`，或把 impl 改成 `[class*="sectionTitleBlock"]` / `[class*="sectionSubtitle"]` 的真实对应。
2. `sync-title`（`.sy-title` ↔ `h3[class*="sectionTitle"]`）**语义错位**：稿的 `.sy-title` 是页面级标题（18px / 600 / lh 27），实现里 `h3.sectionTitle` 是区块标题组件（13px / 700 / lh 19.5）。这不是 4 条 CSS 值差，而是「缺页面标题组件」。
   影响：foreign / import / import-detail 三屏各 4 行「改」都是这一条。**在确认组件形态前，这 12 行不要照单改** —— 把 `sectionTitle` 拉到 18px 会连带改掉所有区块标题。
3. `hp.fRow`（外部来源行）的 impl 选择器疑似落在表单控件上（见 S3），需重定候选选择器。
4. **重复映射**：`hp.iTitle`（导入·标题）与 `sync-title`（页标题）在 import 屏指向同一个 `h3.sectionTitle`，同一 4 条声明被记了两遍 —— import 屏 90 行「改」里 8 行是这么来的。建议删掉 `hp.iTitle`，统一用 `sync-title`（并顺手修 §7.2 的语义错位）。

---

## 8 跳过清单（别人的未提交改动，一律没碰）

`git status --porcelain` 在动手时显示以下文件已被他人修改或未跟踪，我全部跳过：

- 已修改：`AGENTS.md`、`docs/plans/2026-12-08-ui-rebuild/state-inventory.md`、`src/client/**` 下 16 个 `*.module.css` 与 4 个 `.tsx`（`MoreMenu.tsx`、`ArtifactDetail.tsx`、`ArtifactRow.tsx`、`LibraryPanel.tsx`）
- 未跟踪：`src/client/page-library.module.css`、`audit/out/` 下 100+ 个 sync / env 系列产物（`f11-*`、`fin-*`、`g11-*`、`s12-*`、`sync-*`、`env-*`、`set.*`、`cc.*`）

本次提交只含：`night-home.md`、`style-diff-import-detail.{md,json}`、`home-page-screens.tsx`、`style-map.json`。

---

## 9 复跑命令与判定

```powershell
# 夹具打包
node docs/plans/2026-12-08-ui-rebuild/audit/harness/build.mjs

# 单屏（本轮新增的这一屏）
node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space home-page --screen import-detail `
  --json docs/plans/2026-12-08-ui-rebuild/audit/out/style-diff-import-detail.json `
  --md   docs/plans/2026-12-08-ui-rebuild/audit/out/style-diff-import-detail.md
```

| 项 | 判定 | 证据 |
| --- | --- | --- |
| 7 屏夹具可渲染、无 console error | **PASS** | `build.mjs` 退出码 0（`BUILD OK ["harness.js"]`）；`import-detail` 页 `pageerror` 0 条 |
| 7 屏 style-diff 出数 | **PASS** | 7 份 json/md 落盘；本轮 `import-detail` 退出码 **0** |
| 结构差归因（真差 / 夹具 / 映射） | **PASS** | §6，逐条给出判据 |
| 施工单可直接执行 | **NOT VERIFIED** | S3（来源行）、S5（分区名）、S7（步骤条）的 impl 选择器未逐条人工核 DOM；S1 两屏期望值冲突未裁决；`sync-title` 语义错位未定 |
| 稿的 29 个未覆盖状态 | **NOT VERIFIED** | 每屏只建了默认态夹具页，其余状态无法比 |

**PASS / FAIL / NOT VERIFIED：PASS（夹具与测量）；施工可执行性 NOT VERIFIED（见上表两行）。**

实测退出码：

- `node audit/harness/build.mjs` → `0`
- `node audit/style-diff.mjs --space home-page --screen import-detail` → `0`
- 其余 6 屏为前几轮既有产物（同名 json/md 在 `audit/out/`），本轮未重跑，数字以盘上文件为准。


---

## 10 12-10 复测修订（本节取代 §2 / §4 的数字）

**口径**：2026-12-10 19:22，以当前工作区 `module.css` 为准（工作区还有 market / sync 未提交改动，不涉本空间 7 屏的类）。
命令（一次启动跑完 7 屏）：`node audit/style-diff.mjs --space home-page --screens home,picker,schedule,export,import,import-detail,foreign --md out/home-final.md`

| 屏 | 改 | 折叠 | 缺/多 | 文案 | 与 12-09 比 |
| --- | --- | --- | --- | --- | --- |
| home | 544 | 131 | 0/0 | 11 | 持平 |
| picker | 441 | 110 | 4/2 | 28 | 持平 |
| schedule | 343 | 83 | 1/1 | 16 | −3 |
| **export** | **122** | 81 | 4/0 | 33 | **−314（−29）** ← 已施工，页级 `.exportPage` + 内距/行档 |
| import | 90 | 43 | 2/0 | 0 | 持平 |
| import-detail | 139 | 79 | 3/0 | 5 | 持平 |
| foreign | 395 | 113 | 2/0 | 16 | 持平 |
| **合计** | **2 074** | **640** | **16 / 3** | **109** | 改 −317 |

640 条折叠声明按「属性 + 稿值 + 实现值」去重 = **252 条规则候选**（12-09 是 254）。

### 收益前 7 组（按规则命中行数，共 800 行 = 38.6%）

| 命中 | 组件 | 屏 |
| --- | --- | --- |
| 201 | 外部来源·来源行 | foreign |
| 164 | 分区行 | schedule |
| 120 | 树行 | picker |
| 116 | 活动行 | home |
| 79 | 树分组标题 | picker |
| 60 | 活动结果列 | home |
| 60 | 树行名 | picker |

### 施工顺序（更新）

1. **5 个 token 值**（二级文本色 / 正文字号 / 行高 / 卡片描边 / 卡片 overflow）——约 300 行一起消，且同值也出现在 sync / env 空间
2. **行盒模型**（`padding 14 → 10` + 行高）→ 吃 表里 4 组行（来源行 / 分区行 / 树行 / 活动行）约 600 行
3. **卡片壳**（radius 16 / border .12 / overflow hidden）→ 覆盖 5 屏
4. 各屏独有块最后做

§4 的「前 6 组 1 128 行（47%）」是 12-09 口径（含已施工的 export 436 行），已不适用于当前代码。
