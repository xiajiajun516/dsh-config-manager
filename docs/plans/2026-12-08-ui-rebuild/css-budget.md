# CSS 预算报告 + 锚点归属缺口（DS-S2 第三轮）

> 只读分析，**本轮未改 `module.css` 一个字节**（环境页重构在做 Phase B）。
> 全部数字用 `.mjs` + node 现算，不用 PowerShell。脚本在 `.tmp/ds-budget.mjs` / `.tmp/ds-orphan.mjs`（被 `.gitignore` 忽略）。
> 取值时点：`92ff83bb`（分节重排后）。

---

## 0. 一句话结论（先给你要的三个数）

| 问题 | 数字 |
|---|---|
| **安全可回收** | **213 行**（212 孤岛规则 + 1 死声明），占 9231 的 **2.3%** |
| **需要多少** | Mockup 5 空间私有层 **2508 行**；同时页面重写能替掉 **2698 行**现有页面样式 |
| **能不能覆盖** | **能，但只够「重写」不够「叠加」**：重写富余 **+403 行**；叠加缺口 **2295 行** |

**判定：能（重写口径）/ 不能（叠加上限口径）。** 403 行的富余比任何一个单空间需求都小（env 一处 753 行），所以真正要管的不是上限，是**并行节奏**——详见 §4.4。

---

## 1. 基线（现算）

| 指标 | 值 |
|---|---|
| `lineCount()` | **9231** |
| 纯注释行 | **1455（15.8%）** |
| 内容行（非注释） | 7776 |
| 规则数（含 `@media` 内层） | 1153 |
| 声明总数 | 4344 |
| 有定义的类名 | 778 |
| TSX 直接引用的类名 | 745 |
| 引用 `--cm-*` / `--dsw-*` 去重 | 86 / 53 |

---

## 2. 活 1-①：可回收体积（逐项给依据）

### 2.1 死规则（被同选择器后声明完全覆盖）—— **0 条**

判据：同一「`@media` 条件 + 选择器」内，后出现的同名属性覆盖先出现的；一条规则的**全部**声明都被后面覆盖才算整条死。

实测：整条死 **0 条**；部分死 **1 条**（1 个声明）。可回收 **≈1 行**。

原因：这个文件被持续维护过，历史上能收敛的都收敛了。

### 2.2 重复声明（同属性同值多次）—— **0 处**

同一规则内「同属性 + 同值」重复：**0 处**。

### 2.3 完全相同选择器被重复定义 —— 真重复 **4 对**，可回收 **≈0 行**

解析器先报「19 组 / 57 处」，逐条看下去有 **16 处是假命中**：`@keyframes` 的 `from` / `to` / `0%` / `100%` 步进被当成了规则（`from ×9`、`to ×14`、`0% ×2`、`100% ×2`）。

真重复只有 4 对：`.section :is(button,[data-pressable]):not(:disabled):active`、`.pagePad`、`.collapse`、`.taskPanel` 各 1 对。都在 `@media` 之外后段追加，删除前必须确认级联顺序，**不建议动**。

> ⚠️ **顺带更正上一轮骨架里的一处错口径**：我写过「**167 个类 / 508 处定义**（`.section` ×18、`.dataTable` ×18…）」。那个统计抓的是「行首 `.类名` 后面接任意内容再 `{`」，所以把 `.section .foo {`（`.section` 当祖先选择器）也算成了「`.section` 被重复定义」。**真重复是 4 对，不是 167 个类**。骨架里那行已改。

### 2.4 孤岛类（**唯一安全的删行来源**）—— 30 个类 / 37 条规则 / **212 行**

判据：一个类「可达」= ① 被 TSX 以 `css.x` 或 `css['x']` 引用，**或** ② 与某个可达类出现在同一条选择器里（传递闭包）。二者皆不满足 = 孤岛。

| 项 | 数量 |
|---|---|
| 有定义类 | 778 |
| TSX 直接引用 | 745 |
| 含同台传递后可达 | 750 |
| **孤岛类** | **30** |
| 涉及规则 | 37 条 |
| **占行** | **212** |

孤岛类清单（30 个，全在 `merge-market` 与 `primitives` 两节）：

- `mergeView` `mergeOverview` `mergeTile` `mergeTileValue` `mergeTileLabel` `mergeToolbar` `mergeToolbarLabel` `mergeIconLabel` `mergeResult` `mergeFooterSummary` `mergeSection` `mergeSectionHead` `mergeSectionName` `mergeMeta` `mergeActions` `mergeActionActive` `mergeConflictRow` `mergeConflictPath` `mergeKind` `mergeConflictReason` `mergeCols` `mergeCol` `mergeColLabel` `mergeColValue`（26 条规则，L7972–8120 区段）
- `settingsTabs` `settingsTab` `settingsTabOn`
- `groupNote`（L2149–2152）、`rowActions`（L2404–2408）、`modeHint`（L2553–2557）

**但这 30 个不能盲删**：`merge*` 一族是 `SyncMergeTask.tsx` 的候选类名——它现在可能用 `sync-merge` 那套类，也可能这些是「上一版合并面板」的遗留。删之前必须确认 `SyncMergeTask.tsx` 里没有字符串拼接或 `css[变量]` 用法。**这条属于环境页重构的 Phase B 前置核查，不是我能替他做的判断。**

### 2.5 纯注释行 —— 1455 行，**不建议整体删**

它占 15.8%，但里面是这份文件唯一的证据链：每条「为什么这么写」背后是用户反馈日期、真机复现、DESIGN.md 行号。删它换行数是拿可维护性换体量，我不推荐，也**没把它算进 213 行里**。

真要压，只有一类可以无痛压：文件头那段历史说明与已退役做法的对照（约 40–60 行）。可压量 **≤60 行**，且需要你逐条点头。

### 2.6 汇总

| 来源 | 可回收 |
|---|---|
| 死规则 | 0 行 |
| 重复声明 | 0 行 |
| 完全重复选择器 | ≈0 行 |
| **孤岛类** | **212 行** |
| 部分死声明 | 1 行 |
| **安全合计** | **213 行（2.3%）** |
| 注释（不建议） | ≤60 行（仅文件头那段） |

---

## 3. 活 1-②：每节声明密度（20 个锚点节）

「非布局声明」= `color` / `background*` / `font-size` / `font-weight` / `font-family` / `line-height` / `border-radius` / `height` / `min-height` / `max-height`。

| num | id | 行 | 规则 | 声明 | 非布局 | 占比 |
|---|---|---|---|---|---|---|
| 1 | tokens | 20 | 1 | 10 | 6 | 60% |
| 1a | host-tokens | 200 | 8 | 95 | 3 | 3% |
| 2 | shell | 483 | 63 | 234 | 67 | 29% |
| 3 | primitives | 1392 | 187 | 654 | 202 | 31% |
| 4 | surfaces | 170 | 20 | 81 | 28 | 35% |
| 5 | data-display | 485 | 70 | 227 | 83 | 37% |
| 6 | overlays | 664 | 87 | 294 | 77 | 26% |
| 7 | home | 773 | 87 | 347 | 107 | 31% |
| 8 | backups | 113 | 13 | 56 | 11 | 20% |
| 9 | export-import | 1712 | 222 | 812 | 240 | 30% |
| 10-13 | legacy-views | 486 | 67 | 243 | 67 | 28% |
| 9b | view-spacing | 40 | 4 | 7 | 1 | 14% |
| 14 | responsive | 59 | 6 | 17 | 5 | 29% |
| 15 | motion | 80 | 11 | 14 | 1 | 7% |
| 16 | foreign-import | 139 | 14 | 63 | 19 | 30% |
| 15b | chat-entry | 536 | 53 | 245 | 69 | 28% |
| 17 | rollback | 279 | 32 | 144 | 43 | 30% |
| 16b | consult | 315 | 39 | 156 | 44 | 28% |
| 18 | merge-market | 954 | 123 | 500 | 167 | 33% |
| 19 | coverage | 312 | 46 | 145 | 48 | 33% |
| — | **合计** | **9212** | **1153** | **4344** | **1288** | **30%** |

读数：

- **非布局声明整体占 30%**，没有一节低于 7%。也就是说「页面只准写布局」若真的立起来，全文件有 **1288 条声明**处于被约束范围，其中至少一半不在页面节里 → 这个规则的自然落点不是「页面节」，见活 2。
- 两节明显异常：`tokens` 60%（它本来就是 token 定义，合理）、`merge-market` 33% 且 954 行（它装了三件事，见骨架 §8 待搬清单）。
- `export-import` 1712 行 / 222 规则 / 812 声明，是最大单节，也是唯一一个「页面 + 冲突 + 差异 + 报告 + 日志 + 恢复 + 可执行文件」七族混装。

---

## 4. 活 1-③：能不能腾出 5 个空间的预算

### 4.1 需求侧（实测，不是你估的 +200~400）

5 个设计空间的私有 CSS：

| 空间 | 私有 CSS | 行数 |
|---|---|---|
| home-page | `home-ui.css` | 358 |
| library-page | `library-ui.css` | 253 |
| three-pages | `tp-ui.css` + `tp-x1.css` | 714 + 71 = **785** |
| environment-page | `env-ui.css` | **753** |
| sync-page | 无私有层（全在共享） | 0 |
| **私有合计** | | **2508** |
| 共享层（`sync-ui.css` + `dsh-shell.css`，只算一次） | | 319（`dsh-shell` 是宿主外框，不进来） |

**全量收进 = 2508 行**（共享的 319 已被现有 §3/§4 原语部分覆盖，不能简单相加）。

### 4.2 会被替换掉的现有页面样式（实测，口径要说清）

判据：**只被那 9 个页面空间引用、且不被 `common/` / `chat` / `task` / `consult` / `recovery` 引用的类**，再取「规则里**全部**类都满足该条件」的规则——这批才是随页面重写真正会被替掉的样式。

| 口径 | 数量 |
|---|---|
| 9 个页面空间引用的类（并集） | 429 |
| 其它空间（`common`/`chat`/`task`/`consult`/`recovery`）并集 | 366 |
| **只被页面用、不会被别的空间拖住**的类 | **363** |
| 完全由这些类构成的规则 | **442 条** |
| **这 442 条规则占的行数** | **2698 行** |

（`common/` 那 211 个共享原语类不在其中——页面重写不会删掉原语，所以 2508 这个需求里也没把它们算进去。）

### 4.3 判定：分两个口径，结论不一样

**口径 A「重写」（新布局替换旧布局，旧类一起删）：**

```text
上限                9231
可回收              +213
页面样式可替换      +2698
Mockup 私有层需要    −2508
──────────────────────────
净                   −190      ← 富余 190 行
加可回收后富余        403 行
```

**判定：能覆盖，但余量薄——403 行。**

**口径 B「叠加」（旧样式留着、新样式并存，页面双跑期）：**

```text
可用                213
需要               −2508
──────────────────────────
缺口               2295 行
```

**判定：不能。** 差一个数量级。

### 4.4 结论（给 Chief 的那句话）

**能，但只够「重写」，不够「叠加」；而且 403 行的富余比任何单个空间的需求都小（env 一处就要 753 行）。**

推论有三条，比数字本身重要：

1. **必须「拆一个删一个」，不能「先加后删」**。任何一次「新样式先落地、旧样式下轮再清」，都会当场顶破棘轮（叠加上限余量只有 213）。
2. **403 行富余经不起一次误判**。若某个空间的实际体量比 Mockup 私有层大（例如 env 的 753 行里没算抽屉改 Modal 的重构），余量立刻归零。
3. **§8 待搬清单仍然是前置条件**。2638→2698 这个可替换量只在「按页面收敛」时成立；现在 363 个页面类散在 10+ 个节里（活 2 那张表），不搬就没法整体替换。

**所以给 Chief 的结论**：不是「上限给多少都会被吃掉」，而是「**上限够重写一轮，不够两轮并行**」。真正的风险是并行——5 个人同时改、旧样式又不敢删，就会变成口径 B。**收敛节奏比上限更关键。**

---

## 5. 活 2-①：三个空间的页面级布局落在哪（逐空间表）

方法：TSX 里 `css.x` 引用 → 类名 → 该类在 `module.css` 的定义行 → 落在哪个锚点节。

### `environment` —— 93 规则行，散在 14 个节

| 锚点节 | 规则行 | 去重类 |
|---|---|---|
| `home` | 22 | 17 |
| `legacy-views` | 15 | 12 |
| `data-display` | 11 | 9 |
| `export-import` | 7 | 5 |
| `primitives` | 7 | 1 |
| `surfaces` | 6 | 5 |
| `overlays` | 6 | 2 |
| `shell` | 6 | 2 |
| `view-spacing` | 4 | 1 |
| `consult` | 3 | 3 |
| `merge-market` | 2 | 1 |
| `backups` | 2 | 2 |
| `host-tokens` | 1 | 1 |
| `motion` | 1 | 1 |

最大单节占比 **22/93 = 24%**。

### `sync` —— 241 规则行，散在 14 个节

| 锚点节 | 规则行 | 去重类 |
|---|---|---|
| `export-import` | 50 | 37 |
| `primitives` | 43 | 19 |
| `data-display` | 31 | 17 |
| `merge-market` | 29 | 24 |
| `coverage` | 25 | 22 |
| `shell` | 18 | 6 |
| `home` | 14 | 12 |
| `surfaces` | 11 | 10 |
| `overlays` | 7 | 4 |
| `view-spacing` | 4 | 2 |
| `legacy-views` | 3 | 3 |
| `consult` | 2 | 2 |
| `host-tokens` | 2 | 2 |
| `motion` | 2 | 3 |

最大单节占比 **50/241 = 21%**。

### `library` —— 136 规则行，散在 14 个节

| 锚点节 | 规则行 | 去重类 |
|---|---|---|
| `primitives` | 40 | 25 |
| `export-import` | 32 | 22 |
| `merge-market` | 21 | 19 |
| `data-display` | 14 | 11 |
| `overlays` | 6 | 2 |
| `home` | 5 | 3 |
| `view-spacing` | 4 | 2 |
| `surfaces` | 4 | 3 |
| `motion` | 3 | 3 |
| `legacy-views` | 2 | 2 |
| `consult` | 2 | 2 |
| `host-tokens` | 1 | 1 |
| `backups` | 1 | 1 |
| `shell` | 1 | 1 |

最大单节占比 **40/136 = 29%**。

### 对照：`home` 是唯一有「自己名字的节」的空间

`home` 137 规则行里 **53 行（39%）落在 `home` 节**，其余散在 13 个节。**只有它一个有页面节**，因为 §7 当初就是按「控制中心这一页」建的。

---

## 6. 活 2-②：结论 —— 这是**缺陷**，不是「本来如此」

**一句话：`environment` / `sync` / `library` 三个空间根本没有页面级布局节，它们的样式最大单块也只占 21–29%，所以「页面只准写布局」按锚点切，现在够不到这三个空间（占 4 个页 id 里的 3 个）。**

依据（三条，都是实测）：

1. **不存在任何节能代表这三个空间的页面**。逐空间最大单节占比 21% / 24% / 29%，且那个最大节往往还是别人家的（`sync` 的最大节是 `export-import`，`library` 的最大节是 `primitives`，`environment` 的最大节是 `home`）。
2. **它们的类跑到了别人的节里**。`env` 的 17 个类定义在 `home` 节；`sync` 的 37 个类定义在 `export-import` 节；`library` 的 25 个类定义在 `primitives` 节。这不是「偶然」，是因为**这份文件从建立起就只有「组件 / 浮层 / 若干页面」三种节，从没有为 sync / library / environment 建过节**——它们当初是塞进已有节的。
3. **锚点能切的只是「当初切对了的那几个」**。`PAGE_ONLY` 的 5 个 id 之所以存在，是因为那 5 个节当初恰好是按页切的（`home` / `backups` / `export-import` / `legacy-views` / `foreign-import`）。这不是规则奏效，是历史巧合。

**为什么算缺陷而不是「接受现状」**：守卫的目的是拦「页面自绘」。如果它只能覆盖 1 个页 id（`home`）而覆盖不到另外 3 个，那它上线第一天就是「4 个页面里 3 个不受约束」——这种守卫会产生虚假安全感，比没有更糟（`scale-07` 那次静默失效就是同类）。

**另一个可能性我摆出来但否掉**：能不能**补 3 个新锚点节**、把散落的类搬进去？
→ 技术上可以，但那正是骨架 §8 待搬清单要做的事，且它**会动声明块**（本轮授权外）。更重要的是：搬完之后 `library` 也未必有「页面节」，因为它的 25 个类里有 13 个是与 `artifact` 交错的共用类。**先搬再切**，不能靠切节制造边界。

---

## 7. 活 2-③：补法 —— 第四种切法：**按「页面外壳类清单」**

### 7.1 三种切法的判定

| 切法 | 判定 | 依据 |
|---|---|---|
| ① 按类名前缀 | **不可行** | `env-` 全文件 0 处、`home` 前缀仅 1 处（`.homeIndicator`，还是 iOS 安全区）；页面类叫 `activity/stat/disk/libraryFilter` |
| ② 按锚点节 | **只够到 1 个页 id** | 见 §6，3 个空间没有页面节 |
| ③ 按 TSX 目录 | **可行但过宽** | 页面入口组件直接引用 `iconBtn`/`input`/`card` 等共享原语，会把组件拉进「只准布局」 |
| **④ 按「页面外壳类清单」** | **推荐** | 见 7.2 |

### 7.2 第四种切法：从代码反推「页面外壳类」，再对这批类做布局-only 断言

**推导规则（可机读，不靠人判）**：

```text
PAGE_SHELL = ⋃(4 个页面入口组件的 css 引用)  −  ⋃(src/client/common/** 的 css 引用)
```

即：页面入口会引用共享原语，原语本身要写颜色，所以减掉 `common/` 那一侧。

**实测结果**：页面入口并集 **74 类**，`common/` 并集 **211 类**，相减剩 **60 类纯页面外壳类**：

```text
activityBadge activityCard activityCardFill activityEmpty activityHead activityHeader
activityKind activityResultOk activityRow activityRowAction activityRows activitySummary
activitySummaryText activityTime activityTitle artifactList badgeRow categoryDesc cellMeta
cellMetaNoteText detailLines emptySteps formError kvKey kvRow kvValue libraryCount
libraryEmptyFill libraryFilter libraryFilterCount libraryFilterRow libraryFilters
libraryFooter libraryListState librarySearch librarySkeletonRegion librarySort
listHeaderRow pickerAction pickerBtn profileRow profileRowHeader profileRowMain
profileRowMeta profileRowName profileRowTitle sectionPickerRow snapshotList
snapshotPickerRow splitBtn statHealth statHealthAction statSeg statSegDim statStrip
statValueSkeleton syncChannelBody toolRow viewBody warnList
```

这 60 个类在 CSS 里作为行首选择器出现 **136 处**。

**守卫规格（本轮只写，不实现）**：

```js
// PAGE_SHELL 由脚本从 TSX 现算，不写死（写死会随重构漂移）
// 断言：这 60 个类的每一条规则，只准出现布局属性
for (const cls of PAGE_SHELL) {
  for (const rule of rulesOf(cls)) {
    for (const d of rule.decls) {
      if (BAN.has(d.prop)) → 计入基线（棘轮，只许减）
      if (HEIGHT.test(d.prop) && CONTROL_TIER.has(d.value)) → 计入基线
    }
  }
}
```

**为什么这是唯一站得住的切法**：它问的是「这个类**只被页面壳用**吗」，而页面壳的职责就是排版。而前缀法问「名字像不像页面」（不成立）、锚点法问「躺的位置像不像页面」（只对 1 个页成立）。

**这条的代价要说清**：60 个类里有 `activityRow` / `statSeg` / `libraryFilter` 这类**行内排版类**，它们现在写着 `color` / `font-size`（正是「页面自绘」的证据）。断言一上线，这 60 个类会立刻报出一批命中 —— 那正是要治的病，但**必须按棘轮口径起步**（记基线、只许减），不能一立就要求零。

### 7.3 本轮不切，写进骨架待办

已写进 `design-system-skeleton.md` 的 §2.0 白名单表下方与 §7 待办：`PAGE_ONLY` 现有 5 个 id 保留，新增 `PAGE_SHELL`（60 类）作为**第四种切法**，等 `environment` 试点跑完、且骨架 §8 的 10 条搬完后一起立。**本轮不切任何锚点。**

---

## 8. 给环境页重构的两条交接（他正在改这个文件）

1. **`merge*` 26 个孤岛类别当垃圾删**。它们可能是 `SyncMergeTask.tsx` 的候选类名（旧版合并面板残留）。删前请 grep `SyncMergeTask.tsx` 与 `sync-merge` 相关文件，确认无字符串拼接 / `css[变量]`。若确认是遗留，**这 26 条规则 ≈ 160 行是你最好的净额来源**，比我算的 213 行里归你更多。
2. **净行数预算（修订，比我上午的口径宽松）**：`module.css` 可回收 213 行 + 页面样式可替换 2698 行 = 你的净额空间约 **2911 行**，`env-ui.css` 私有层 753 行装得下。**前提是「拆一个删一个」**：env 的旧布局类必须与 `env-ui.css` 的新结构同轮替换，不能「先加新样式、下轮再清旧样式」——那样每轮都顶破棘轮（叠加余量只有 213）。这是 §4.3 口径 A 与 B 的差别，别踩。

---

## 9. 本轮改动

- 新建 `docs/plans/2026-12-08-ui-rebuild/css-budget.md`（本文件）。
- `design-system-skeleton.md`：§2.0 增 `PAGE_SHELL` 第四种切法、§7 待办加两条、**更正「167 个类 / 508 处定义」的错误口径**（真重复 4 对）。
- **未改** `src/client/config-manager.module.css`、`DESIGN.md`、`src/**`、`tests/**`。
