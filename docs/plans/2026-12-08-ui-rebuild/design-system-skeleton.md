# Design System 分节骨架（DS-S2）

> 唯一样式载体：`src/client/config-manager.module.css`（实测 `lineCount()` = **9239**，已于 2026-12-08 登记进 `tests/file-size-ratchet.test.ts` 的 `CEILINGS`，上限 9239，只许下调）。
> 本文件**只出方案**，本轮不改任何声明。`DESIGN.md` / CSS / `tests/file-size-ratchet.test.ts` 由设计系统官独占。
> 采集方式：全部用 `.mjs` + node 读，不用 PowerShell 统计（同一文件 PowerShell 会读出 8683 等错值）。

---

## 0. 先说四处「派工单口径与仓库实况不符」

不先纠正这四处，后面五个人会按错的规则干活。

| # | 派工单说法 | 仓库实况（带证据） | 处理 |
|---|---|---|---|
| 1 | 「`--dsw-*` 只准出现在 `--cm-*` 的定义行」 | **真实判据窄得多**：`css-token-guard.test.ts:29-38` 的 `GUARDED_DSW` 只有 **6 个**语义 token（state-business / state-success / state-warn / state-error / button-info-fill / button-info-hover）；该文件 `:9` 明写「结构类 token（label / border / bg / hover / input / font）**不受约束**，它们语义稳定、直用更短」。实测本文件 `--dsw-*` 在定义行外出现 **382 处**，按现有守卫**全部合法**。 | 骨架按**真实判据**写。若照派工单原文立守卫，382 处合法用法会立刻变红，等于逼人乱改。 |
| 2 | 「`DESIGN.md:212` 给 IconButton **26**，要取其 28 删其 26」 | **今天已经删了**。`:212` 现文：「输入/选择 28px、图标按钮 **28px（取 md 档；2026-12-08 裁决，此前误写的旧档已删）**」；`:314` 也是「原生关闭钮 = **28×28**」。全文已无 26px 的控件档（唯一 `26px` 在 `:1195`，讲的是预览高度）。 | 这条 blocker **不是 blocker 了**，不需要裁决。 |
| 3 | 「布局档 20/26/30/34/40/44 单列，不归 `--cm-h-*` 管」 | **已在文档里成文**：`DESIGN.md:214-216`「**三档不约束布局高度**：行高 / 条高 / 表格行高按内容与密度另行定（表格行 ~32px、活动列表行 40px、数据表行 44px、设置页签项 34px、快照弹窗表行 30px），**不因不在 24 / 28 / 32 之内被判超纲**（2026-12-08 补此边界：此前把 30 / 34 / 40 / 44 读成「破档」）」。 | 直接引用，不需要新裁决。 |
| 4 | 「现状只有 5 处硬编码色值，不许增加」 | **实测 0 处**。去注释后 `#hex` = 0、`rgba?(` = 0。含 hex 的 12 行全部是注释里的说明文字（如 `:80` 讲 `--dsw-static-deepseek-50 = #edf3fe`）。 | 基线写 **0**。这条从「不许增加」升级为「不许从 0 变 1」。 |

另两处口径修正（不算偏差，但要写清）：

- `ALLOWED_SPACING` 不是「9 档」，是 **11 个值**：`css-scale-guard.test.ts:29` = `0 / 1 / 2 / 4 / 6 / 8 / 10 / 12 / 14 / 16 / 24`。其中 `--cm-sp-1..9` = **2/4/6/8/10/12/14/16/24**（9 档），`0` 和 `1px` 是「无间距」与「发丝线」单列。
- `DESIGN.md:128` 说「插件引用的 **59** 个 token」，实测 CSS 里 `var(--dsw-*)` 去重 = **53 个**（差 6）。**待查**：可能算上了 TSX 侧或宿主运行时自带的几个，本轮不猜。

---

## 1. 现状实测：20 个分节（**已加机读锚点，行号为重排后**）

`config-manager.module.css` 里 `^/\* =====` 形态的顶层分节头共 **20 个**（不是文件头索引原先写的 15 个）。

> **行号变更**：2026-12-08 分节重排后全文件 9239 → **9231**（净 −8，只改注释）。表格里的行号**全部是新的**。
> 手上有重排前行号的，按下表位移换算：**旧 L26–246 → −6**、**旧 L247–8927 → −7**、**旧 L8928 起 → −8**。
> `screen-map.md` / `screen-map.json` 里 `module.css` 命中 **0 处**（实测），审计的两份交付不受影响。

| num · id | kind | 新行区间 | 行数 | 顶层类/唯一 | 类名族（前几位） |
|---|---|---|---|---|---|
| §1 · `tokens` | base | 20–39 | 20 | 1 / 1 | section=1 |
| §1a · `host-tokens` | base | 40–239 | 200 | 7 / 3 | section=5 mono=1 sync=1 |
| §2 · `shell` | base | 240–722 | 483 | 61 / 29 | nav=15 status=13 icon=8 snapshot=5 data=5 task=4 |
| §3 · `primitives` | base | 723–2114 | 1392 | 196 / 97 | skeleton=36 artifact=24 select=19 library=16 skc=14 section=13 palette=12 |
| §4 · `surfaces` | base | 2115–2284 | 170 | 20 / 19 | group=5 section=5 field=2 empty=2 |
| §5 · `data-display` | base | 2285–2769 | 485 | 83 / 47 | data=14 stepper=13 progress=13 table=9 kv=6 |
| §6 · `overlays` | base | 2770–3433 | 664 | 77 / 50 | runs=31 dialog=15 toast=9 action=5 market=5 |
| §7 · `home` | page | 3434–4206 | 773 | 93 / 57 | activity=31 stat=15 section=12 du=7 disk=5 |
| §8 · `backups` | page | 4207–4319 | 113 | 13 / 10 | snapshot=10 reason=3 |
| §9 · `export-import` | page | 4320–6031 | 1712 | 226 / 172 | picker=33 conflict=30 diff=29 report=19 log=16 |
| §10-13 · `legacy-views` | legacy | 6032–6517 | 486 | 65 / 54 | **history=25 release=20 profile=7 about=4** |
| §9b · `view-spacing` | base | 6518–6557 | 40 | 4 / 1 | view=4 |
| §14 · `responsive` | base | 6558–6616 | 59 | 5 / 2 | **market=5** |
| §15 · `motion` | base | 6617–6696 | 80 | 0 / 0 | （只改属性/媒体查询） |
| §16 · `foreign-import` | page | 6697–6835 | 139 | 14 / 11 | source=9 skip=5 |
| §15b · `chat-entry` | mirror | 6836–7371 | 536 | 53 / 38 | chat=24 rollback=23 preview=5 |
| §17 · `rollback` | widget | 7372–7650 | 279 | 32 / 27 | rollback=32 |
| §16b · `consult` | widget | 7651–7965 | 315 | 43 / 27 | sh=42 |
| §18 · `merge-market` | widget | 7966–8919 | 954 | 126 / 101 | market=35 merge=30 settings=20 inspect=7 |
| §19 · `coverage` | widget | 8920–9231 | 312 | 44 / 40 | v=25 coverage=19 |

全文件基数（后续所有「统一了」的比对基准）：

| 指标 | 实测值 |
|---|---|
| 唯一顶层类名 | **755**（删孤岛类前 771） |
| 含后代/伪类的类名全集 | 778 → **762**（选择器类总数，删 16） |
| 顶层规则数 | **1085**（删前 1101） |
| 完全相同的选择器被重复定义 | **真重复 4 对**（`.pagePad` / `.collapse` / `.taskPanel` / 一条 `.section :is(...)` 伪类组合）。⚠️ 更正：上一轮这里写的「167 个类 / 508 处定义」是**错口径**——它把 `.section .foo {`（`.section` 当祖先）也算成了「`.section` 被重复定义」，真重复只有 4 对，见 `css-budget.md` §2.3 |
| 死规则 / 孤岛类 | 死规则 **0 条**｜孤岛类原 30 个（37 规则 / 212 行）→ **已删 16 个（−107 行），留 14 个**（代码零引用但 `DESIGN.md:997-1019`、`:1478` 在按它们描述合并面板与设置页签，属「文档在描述的实现」，待裁） |
| 引用 `--dsw-*` 去重 | 53 |
| `--cm-*` 定义 / 引用 | **92 / 86**（被引用但无定义 = **0**，无静默失效） |
| `--cm-*` 定义但零引用（死 token） | **6**：`--cm-h-sm`、`--cm-h-lg`、`--cm-menu-icon`、`--cm-surface-hover`、`--cm-tooltip-bg`、`--cm-tooltip-fg` |
| 真·硬编码色值 | **0** |
| 行数 | **9124**（分节重排 −8，删孤岛类 −107；登记上限同步下调到 9124） |

**死 token 里最要命的是 `--cm-h-sm` / `--cm-h-lg`**：控件高度三档只定义了，**从不被消费** —— 全文件 28px 是 13 处字面量。这正是 `docs/evidence/ui-consistency-audit.md` §7 说的「变量建起来了，但刻度没接住」在控件高度上的原样重演。后果：**`CONTROL_TIER` 必须按字面量认档**（按 token 认会永远绿，因为那两档 token 根本没有消费点）。

### 三处硬坏掉的地方——**两条本轮已修，一条留给下一轮**

1. ~~**文件头索引与内容漂移**~~ —— **已修**。原索引写「§10 Page: Sync / §11 Page: Market / §12 Profiles / §13 History·About」，但那一节的实际内容是 `history=25 / release=20 / profile=7 / about=4`，**Sync 与 Market 一个类都没有**。新索引按 `id` 重写，并显式标注 `legacy-views`「无 Sync、无 Market」。
2. ~~**编号重复且乱序**~~ —— **已修**。原有两个 `§16`（foreign-import / 会话体检弹窗）→ 后者改 `§16b`；无编号的 `T-ui-merge` → `§18`；无编号的 `§? 覆盖面体检卡` → `§19`。**其余编号一律不动**（理由见 §2.1 末尾）。
3. **页面私有的样式寄生在公共节里** —— **未修（留待搬）**。`§3 primitives`（1392 行）里塞着 `artifact=24 / library=16 / skc=14 / palette=12`；`§6 overlays` 里塞着 `runs=31 / market=5`；`§14 responsive` 的 5 处**全是 market**；`§18 merge-market` 里同时装了合并裁决、同步在途活动条与配置市场。见 §9《待搬清单》。

> 前两条是「样式只进一个文件」这条硬规则长期演化的必然欠账，不是某个人写错了。第三条同理，但它需要**移动声明块**，超出本轮「只改注释」的授权。

---

## 2. ① 分区清单与顺序

### 2.0 锚点格式（**已落地**，守卫按这张表切）

20 个分节的首行已统一成这一种形态，全文件只有这一种：

```text
/* ==== @section kind=<kind> id=<slug> num=<编号> title=<自由文本> ==== */
```

四种 kind 的取值固定为 `base` / `page` / `widget` / `legacy` / `mirror`（五值，`kind` 只做粗分类，**判据一律看 `id`**）。

**解析正则**（`id` 是唯一身份，`num` 只用于显示）：

```js
const ANCHOR = /^\/\* ={4} @section kind=(\w+) id=([\w-]+) num=([\w.-]+) title=(.+?) ={2,4}(?: \*\/)?$/;
```

末尾的 `*/`（注释闭合符）可有可无：单行节头以 `==== */` 收尾；多行节头（下面是长篇理由）以 `====` 收尾、注释在稍后才闭合。**两种都能被同一个正则接受**，这是刻意的（否则多行节头得额外加一行，净行数会涨）。

**切节算法**：扫全文件拿到全部锚点行 → 每节的区间 = 本锚点行 .. 下一锚点行 − 1（最后一节到文件末）。**任何一节锚点缺失 ⇒ 守卫直接红**，不做降级（锚点被挪走却静默跳过的守卫，等于没守卫——`scale-07` 的教训）。

**⚠️ 锚点只够到 1 个页 id（2026-12-08 实测评出，见 `css-budget.md` §5–6）**：`environment` / `sync` / `library` 三个空间**没有页面级布局节**，它们的类分别有 17 / 37 / 25 个定义在别人家的节里（`home` / `export-import` / `primitives`），最大单节占比只有 24% / 21% / 29%。所以下面这张白名单里的 `PAGE_ONLY` 5 个 id **实际只覆盖 `home` 这个页**。这是缺陷不是现状，补法见本节末尾的「第四种切法」。

**分节白名单**（`css-layout-only-guard` 的依据）：

| 类别 | id | 判定 |
|---|---|---|
| `PAGE_ONLY` —— **只准写布局** | `home` `backups` `export-import` `legacy-views` `foreign-import` | 出现 `color/background*/border-radius/font-size/font-weight/font-family/line-height/box-shadow/transition/animation` → 计数；`height` 命中 `{24,28,32}px` → 计数 |
| `COMPONENT` —— 允许颜色、字号、控件档 | `shell` `primitives` `surfaces` `data-display` `overlays` `rollback` `consult` `merge-market` `coverage` | 不判（组件就是定义外观的地方） |
| `MIRROR` —— 组件 + 唯一允许局部重定义 `--cm-*` | `chat-entry` | 允许；但全文件**不允许出现第二个**镜像节 |
| `FOUNDATION` —— token / 全局布局契约 / 动效 / 响应式 | `tokens` `host-tokens` `view-spacing` `responsive` `motion` | 只判 `--cm-*` 定义位置（除 `tokens` 的 `body` 块与 `chat-entry` 外，别处不得定义 `--cm-fs-*/--cm-r-*/--cm-sp-*/--cm-h-*`） |

**与派工单括号内列举的一处不同，请队长复核对错**：派工单把 `§17`（现 `rollback`）归进「基础节」，我把它归进 `COMPONENT`。理由：它是 `.rollback*` 32 个类的**组件规则集**（行卡、分组卡、时间线、徽章），要求它只写布局等于把它变成写不出颜色的空壳；而 `PAGE_ONLY` 的意图是拦「页面自绘」，回滚点台账不是页面。同理 `§16`（`foreign-import`）虽是「外来源导入界面」，但它在文件里就是一组 `source-*/skip-*` 组件类，**我仍按派工单归 PAGE_ONLY**，若试点发现它其实是组件集，再降级为 `COMPONENT` 并在本表改一行。

#### 第四种切法：`PAGE_SHELL`（**待办，本轮不切**）

上面按锚点切只覆盖 1 个页（见本节开头的警示）。第四种切法**不按位置、不按名字**，按代码反推：

```text
PAGE_SHELL = ⋃(4 个页面入口组件的 css 引用)  −  ⋃(src/client/common/** 的 css 引用)
```

页面入口 = `home/HomePanel.tsx`、`library/LibraryPanel.tsx`、`sync/SyncPanel.tsx`、`environment/EnvironmentPanel.tsx`。

实测：并集 74 类，`common/` 211 类，相减剩 **60 个纯页面外壳类**（`activityRow` `statSeg` `libraryFilter` `kvRow` `viewBody` … 全表在 `css-budget.md` §7.2），在 CSS 里作为行首选择器出现 **136 处**。

断言口径与 `PAGE_ONLY` 相同（`BAN` 属性 + `height` 命中 `{24,28,32}px`），但**必须按棘轮起步**（记基线、只许减）：这 60 个类里有 `activityRow` / `statSeg` 这类行内排版类现在就写着 `color` / `font-size`，一立就要求零会立刻红一片。

**为什么这个切法站得住**：它问「这个类**只被页面壳用**吗」——页面壳的职责就是排版。前缀法问「名字像不像页面」（`env-` 0 处，不成立）；锚点法问「躺的位置像不像页面」（只对 `home` 成立）。

#### `PAGE_SHELL` 判据必须三分，不能一刀切（实测归因）

60 个类（**规则里全部类都在白名单内**的那些）共 **109 条非布局声明**，走 token 75 / 字面量 34。按属性：`color` **30**、`font-size` **25**、`background` **19**、`border-radius` 8、`font-weight` 7、`line-height` 7、`min-height` 6、`height` 5、`font-family` 2。

把它们分成三类，各有不同的承担者：

| 组 | 代表类（括号内是它的非布局声明条数） | 现有声明 | **该由谁承担** | 判据 |
|---|---|---|---|---|
| **A 真·外壳（只排布）** | `viewBody` `activityRows` `libraryFilters` `snapshotList` `artifactList` `statStrip` `listHeaderRow` | 0–2 条，多为 `min-height: 0` | 不承担任何视觉；颜色/字号来自子组件 | `LAYOUT_ONLY`：禁全部 `BAN` 属性 |
| **B 页面自组的控件** | `libraryFilter`(10) `librarySort`(6) `librarySearch`(5) `splitBtn` `pickerBtn` `pickerAction` | `height: 24 / 28 / 30px`（命中 `CONTROL_TIER`）+ `background: none` + `font-weight: 600` | **原语**（`.input` / `.selectTrigger` / `.button`）。它们出现在页面入口，是因为页面**自己拼了控件** | **移出 `PAGE_SHELL`，归 `COMPONENT`** |
| **C 页面内的排版块** | `statSeg`(9) `statHealthAction`(5) `activityTime`(4) `activitySummary`(4) `profileRowMain`(4) `activityTitle`(3) `activityKind`(3) | `color` 30 条 / `font-size` 25 条 / `line-height` 7 条 | **字号留在这里**（层级就是页面的职责）；**`color` 交给状态类或原语**（`.badge` / `.statusDot` / `[data-tone]`） | `TYPO_BLOCK`：允许 `font-*` / `line-height`，禁 `color` / `background` / `border-radius` |

**一句话判断**：**`color` 的承担者是状态类 / 原语，不是页面外壳；`font-size` 的承担者是排版块自己，不该外推给组件。**

依据：30 条 `color` 里 `.libraryFilter[data-active] .libraryFilterCount { color: inherit }`、`.statHealthAction { background: none }` 这类是**在页面类里重写状态**——同一件事 `.badge` / `.statusDot` / `[data-tone]` 已经有实现（§3 / §5 各有 3 套）。把它们外推给原语，`PAGE_SHELL` 才只剩排布。反过来说字号：`.activityTitle` / `.activityTime` / `.activitySummary` 构成「最近活动」的三级文字层级，**只有页面知道这一块要几级**，外推给组件反而要新增 3 个变体。

**所以改造量不是 60 个类全改**：A 组直接合规、B 组移出白名单换成复用原语、C 组只禁 `color` / `background` 而字号保留。**`font-size` 一条都不用动**——真正要改的是约 22 条 `color` 与约 12 条 `background`。逐类归组已在 [`page-shell-triage.md`](page-shell-triage.md) 落地（60 类逐个 A/B/C/D + B 组替换对照表 + C 组 13 条 `color` 去向 + 起步违规数）。

### 2.1 新分区表（**目标态，本轮未落**）

**先说清楚本轮落了什么、没落什么**，否则这张表会被当成现实：

- **已落**：20 个 `@section` 机读锚点（`id` 为唯一身份）、修掉重复的 §16 与两个无编号节、修掉文件头错索引、`legacy-views` 节名改成与内容相符。
- **未落**：下面这张表里的**全量重新编号**。原因不是懒——本文件正文里有 **19 处**对自己的 `§N` 交叉引用（如「由 §9b 统一提供」「控件沿用 §3 的三档高度」「见 §15」「pinned by 本文件 §15b」）。全量重编号会让这 19 处同时失准，而改它们属于「改写非锚点注释」，超出本轮「只改锚点」的授权。**守卫与派工单一律按 `id` 走，编号只是显示**，所以不重编号不影响任何可执行判据。

编号**单调递增、不留字母后缀**（`§1a/§1b` 只作子节）。顺序 = 从底层到表层：token → 外框 → 原语 → 容器 → 数据 → 浮层 → 页面 → 镜像/特例 → 退役区。

| 新编号 | 名称 | 来源 | 行数 | 性质（**只允许这类声明**） |
|---|---|---|---|---|
| §1 | Tokens & Base | 原 §1 + §1a + §9b | 261 | token 定义 + `body` 基础排印 + `.section`/`.viewBody` 全局布局契约。**禁止**任何组件选择器。 |
| §2 | Shell | 原 §2 | 483 | 导航条 / 页签条 / 状态栏 / 内容区。允许颜色、控件尺寸、布局。 |
| §3 | Primitives | 原 §3 的**纯原语部分** | ~900（估算） | Button / Input / Select / Checkbox / Switch / Badge / Banner / Spinner / Tag / Chip / IconButton。允许颜色、字号、控件高度、圆角。**禁止页面布局**（`flex`/`grid` 只用于组件内部排列）。 |
| §4 | Surfaces | 原 §4 | 170 | Card / 分组 / 字段 / 空态。 |
| §5 | Data Display | 原 §5 | 485 | 表格 / 统计块 / 键值行 / Stepper / 进度。 |
| §6 | Overlays | 原 §6 去掉 runs/market | ~590 | Dialog / Drawer / Toast / 遮罩。 |
| §3b | Page-private widgets | 原 §3 里 `artifact/library/skc/palette` 抽出来 | ~490（估算） | 产物库行、同步通道卡、调色板等**只在某一页出现的部件**。允许颜色/字号/控件高度（它们是组件，不是页面）。 |
| §7 | Page: Home | 原 §7 + §8 | 886 | **页面布局**（见 §3 的规则）。 |
| §8 | Page: Export / Import | 原 §9 的页面布局部分 | 待拆 | 页面布局。 |
| §8a | Widget: Conflict & Diff | 原 §9 的 `conflict=30 / diff=29` | 待拆 | 冲突裁决三列 / 差异视图。组件性质，允许颜色字号。 |
| §8b | Widget: Report & Log | 原 §9 的 `report=19 / log=16 / restore=15 / executables=10` | 待拆 | 报告 / 日志 / 恢复 / 可执行文件清单。 |
| §9 | Page: Sync | 新增（现在没有独立节） | 待建 | 页面布局。 |
| §10 | Page: Environment | 新增（`env-` 前缀在本文件 **0 处**，环境页样式散在 §3b/§10B 里） | 待建 | 页面布局。 |
| §11 | Page: Library | 新增（同上，`lib` 族寄生在 §3） | 待建 | 页面布局。 |
| §12 | Widget: Rollback points | 原 §17 | 279 | 回滚时间线。 |
| §13 | Widget: Consultation（体检） | 原 §16 会话体检弹窗 + §? 覆盖面体检卡 | 628 | 会诊弹窗 / 覆盖面体检卡。 |
| §14 | Widget: Merge resolve | 原 T-ui-merge | 955 | 远程合并裁决。**先拆**：`market=35 / settings=20` 不属于它。 |
| §15 | Motion | 原 §15 | 80 | 只允许 `@media (prefers-reduced-motion)` 与 `animation/transition` 覆盖。 |
| §16 | Responsive | 原 §14 + 各节 `@media` | 59+ | 只允许 `@media` 内的**布局**覆盖。`market` 那 5 处随组件搬走。 |
| §17 | Chat entry（宿主镜像） | 原 §15b | 536 | **唯一允许局部重定义 token 的节**（见 2.3）。 |
| §18 | Legacy: History / About / Profile | 原 §10-13 重命名 | 486 | **退役区**：只在对应页面重建前保留，重建完逐条删。 |

合计仍落在同一个文件、9239 行以内。

### 2.2 每节的硬性边界（写进守卫的判据来源）

- **原语节只放组件类，禁页面布局**：判定 = 该节内出现 `flex`/`grid` 是可以的（组件内部排列），但**不得出现 `width: 100%` 之外的页面级尺寸**（`min-height: 100%`、`flex: 1`、`order`、`grid-template-*` 属于页面节）。这条作为软约束写进 DESIGN.md，不进守卫（无法可靠判定）。
- **页面节只放布局，禁颜色 / 字号 / 字重 / 行高 / 圆角 / 控件高度**：见 §3 的守卫规格。
- **退役区（新 §18）不得新增任何规则**：守卫判定 = 该节的规则数只许减；新增即红。

### 2.3 `§17 Chat entry` 是唯一豁免：局部重定义 token

它复刻宿主气泡的**活值**，所以在本节作用域内重定义了 11 个 token：

```css
--cm-fs-meta: 11px;                        (与 §1 同值，镜像)
--cm-fs-base: var(--dsh-content-font-size, 14px);
--cm-r-chat / --cm-r-act / --cm-fs-second / --cm-fs-card
--cm-r-2: 6px;  --cm-r-3: 8px;
--cm-sp-2: 4px; … --cm-sp-6: 12px; --cm-sp-8: 16px;
```

`css-scale-guard.test.ts:60-65` 已经为此设了 `GLOBAL_TOKENS`（只取第一个 `body { }` 块），所以这些镜像不进 scale 断言。**规则**：全文件**只有这一节**可以局部重定义 `--cm-*`；新增第二个即红（守卫判据 = 除 §1 的 `body` 块与 §17 作用域外，不允许出现 `--cm-fs-* / --cm-r-* / --cm-sp-* / --cm-h-*` 的定义行）。

---

## 3. ② 「页面 CSS 只准写布局」的成文规则与可检出判定

### 3.1 成文规则（草案，写进 `DESIGN.md` 新 §3b）

> **页面节（§7 / §8 / §9 / §10 / §11）只准写布局。**
> 允许：`display` `position` 及其 `top/right/bottom/left/inset` `flex*` `grid*` `gap` `row-gap` `column-gap` `align-*` `justify-*` `order` `width` `min-width` `max-width` `flex-basis` `overflow*` `padding*` `margin*` `box-sizing` `visibility` `text-align` `text-overflow` `white-space` `aspect-ratio` `z-index`（仅 `var(--cm-z-*)`）。
> 禁止：`color` `background*` `border-radius` `font-size` `font-weight` `font-family` `line-height` `box-shadow` `transition` `animation` `height`/`min-height`/`max-height` 取控件档值（24 / 28 / 32 px）。
> **高度例外**：`height` / `min-height` / `max-height` 的取值**不在 {24px, 28px, 32px} 时视为布局高度**，放行（依据 `DESIGN.md:214-216` 的成文边界）。命中控件档 = 违规（说明在页面里自造了控件）。
> **理由**：页面只负责「东西放哪、多宽、怎么排」；「长什么样」由组件节决定。实测 5 个页面节共 **3223 行**（773+113+1712+486+139）里有 **277 处**视觉声明：`font-size` **95**、`color` **141**、`border-radius` **41**（另有 `background*` **60** 处）—— 页面在自绘，不是在排版。

### 3.2 可检出判定——为什么不能用「选择器前缀」

实测：**页面节里的类名不带页面前缀**。`home` 前缀在全文件只有 **1 处**（`:603` 的 `.homeIndicator`，还是 iOS 安全区的）；首页的类叫 `activity / stat / disk / du / fact / retention`。`env-` 前缀 **0 处**。`lib` 族（40 处）全部寄生在 `§3 Primitives` 里。

⇒ **按类名前缀切页面节在本仓库不可行**（谁按前缀写守卫都会写出一条永远绿的假守卫）。

可行的判定只有一种：**按分节边界锚点**。且锚点必须用字符串、不能用行号（行号每次编辑都会漂移，守卫会静默失效）。

### 3.3 守卫规格：`src/client/css-layout-only-guard.test.ts`（本轮只写规格，不实现）

```ts
// 1) 页面节清单：锚点用分节头的标题字符串，不用行号
//    ✅ 锚点已落地（2026-12-08），直接按 id 切，不再依赖行号或标题文本。
//    切法见 §2.0：扫 ANCHOR 正则 → 本节区间 = 本行 .. 下一锚点行 − 1。
const ANCHOR = /^\/\* ={4} @section kind=(\w+) id=([\w-]+) num=([\w.-]+) title=(.+?) ={2,4}(?: \*\/)?$/;

// PAGE_ONLY 白名单（§2.0 的表；判据只看 id，不看 num）
const PAGE_SECTIONS = ['home', 'backups', 'export-import', 'legacy-views', 'foreign-import']
// 锚点找不到 / 某个 id 缺席 ⇒ 直接 assert 失败（「守卫静默失效」比违规更危险，同 scale-07 的教训）

// 2) 属性三分
const ALLOW = new Set([...见 3.1 允许表])
const BAN   = new Set(['color','background','background-color','background-image',
                       'border-radius','font-size','font-weight','font-family','line-height',
                       'box-shadow','transition','animation','transition-duration','animation-name'])
const HEIGHT = /^(min-|max-)?height$/
// 控件档**按字面量认**，不按 token 认：--cm-h-sm / --cm-h-lg 实测零消费（见 §1 死 token），
// 28px 全是 13 处字面量。若按 token 认，这条判据会永远绿。
const CONTROL_TIER = new Set(['24px','28px','32px'])   // --cm-h-sm/md/lg，DESIGN.md:211

// 3) 判定（逐条声明，用 css-scale-guard.test.ts:38 的 declarations() 同口径）
//    - prop ∈ BAN                       → 计入该节该维度
//    - prop 命中 HEIGHT 且 值 ∈ CONTROL_TIER → 计入 controlHeight
//    - prop 命中 HEIGHT 且 值 ∉ CONTROL_TIER → 放行（布局高度）
//    - z-index 只认 var(--cm-z-*)        → 否则计入 zIndexLiteral

// 4) 棘轮（关键：本轮不做成硬零）
//    每节记 baseline: { fontSize, fontWeight, lineHeight, color, background, borderRadius, controlHeight }
//    实测基线（见 §5 表）先填进去；断言 count <= baseline[dim]
//    修一处就同轮下调 baseline；某维度到 0 就删掉该键（死条目必须删，同 tsx-02 的口径）
//    **不许抬高 baseline**：与 CEILINGS 同一纪律

// 5) 反自检（沿用 scale-06 / token-05 / tsx-03 惯例，防正则失效后永远绿灯）
//    注入 font-size: 13px  → 该节 fontSize 必红
//    注入 height: 28px     → 必须被 controlHeight 抓到
//    注入 height: 44px     → 必须**不被**误报（否则规则会被「连布局高度一起判红」废掉）
```

### 3.4 配套的第二条守卫（可选，但强烈建议）

**重复定义守卫**：同一个顶层类名在同一分节之外重复定义 ⇒ 报数并钉基线。现状 **167 个类 / 508 处定义**（`.section` 18 次、`.dataTable` 18 次），这是「同一组件多实现」在类名层的量化。规则：新出现的重复类名即红，已有重复只许减。

---

## 4. ③ 刻度格（lattice）

### 4.1 五个维度的允许集与越界处理

| 维度 | 守卫常量（实测行号） | 允许集 | Mockup 越界值 → 处理 |
|---|---|---|---|
| 字号 | `ALLOWED_FONT_SIZE`（`css-scale-guard.test.ts:25`） | `11px` / `12px` / `12.5px` / `13px` | `--ev-fs-metric` **18px → 13px**（`--cm-fs-title`），层级用字重+留白补（Chief 已批）；11.5 → 11 或 12 |
| 圆角 | `ALLOWED_RADIUS`（`:26`） | `0` / `4px` / `6px` / `8px` / `999px` / `50%` + `var(--cm-r-*)` | 5px → 4 或 6；2px → 0 |
| 行高 | `ALLOWED_LINE_HEIGHT`（`:27`） | `1.25` / `1.5`（或 `var()`） | 1.4 → 1.5；`--cm-lh-*` 是 calc 活值，不经此断言 |
| 间距 | `ALLOWED_SPACING`（`:29`） | `0 / 1 / 2 / 4 / 6 / 8 / 10 / 12 / 14 / 16 / 24`（9 档 + 0 + 1px 发丝线） | 3 → 2 或 4；5 → 4 或 6；18 → 16 或 24；20 → 16 或 24 |
| z-index | `scale-04`（`:123-128`） | 仅 `var(--cm-z-{raise,sticky,task,mask,modal,pop,toast})` | 字面量一律违规 |
| 控件高度 | `--cm-h-sm/md/lg` = **24 / 28 / 32**（`config-manager.module.css:131`；`DESIGN.md:211-213`） | 三档，约束**可点击控件** | 26 → **28**（已在 `DESIGN.md:212` 裁决）；其余见 4.2 |

### 4.2 布局高度：不受 24/28/32 约束（`DESIGN.md:214-216` 已成文）

实测 `height:` 字面量分布（本文件全部）：

| 值 | 处数 | 归属 |
|---|---|---|
| **28px** | **13** | 控件档（`--cm-h-md`），占绝对多数 |
| 24px | 4 | 控件档（`--cm-h-sm`） |
| **26px** | **2** | **待清 → 28**（`DESIGN.md:212` 已裁决，剩这两处） |
| 30px | 5 | 布局档（表格行 / 快照弹窗表行） |
| 34px | 2 | 布局档（设置页签项） |
| 40px | 0（以 padding 给） | 布局档（活动列表行） |
| 42px | 1 | 布局档 |
| 44px | 2 | 布局档（数据表行） |
| 46px | 1 | 布局档（骨架块） |
| 340px | 1 | 布局档（`.rollbackLedger` 锁死高度） |
| 3/4/5/6/8/10/11/12/13/14/16/17/18/19/20px | 各 1–8 | 图标 / 点 / 骨架条，属图形尺寸 |

**判定规则**：页面节里 `height` 命中 `{24,28,32}px` = 在页面里自造控件 → 违规；其余一律放行。

### 4.3 字号 token 的来源纪律（`scale-01` 已强制）

`--cm-fs-*` 必须取自 `--dsw-font-*`，**唯一例外** `--cm-fs-base: 12.5px`（`FONT_TOKEN_EXCEPTIONS`，`:89-91`：原生最小正文档是 13px，564×720 画布需要更密半档，改它 = 全站字号地震）。

新档位先改 `DESIGN.md` §4 再用 —— 这一条 `scale-01` 的报错文案里已经写着。

---

## 5. ④ 跨层映射表（44 条，不是 220 条）

### 5.1 为什么是 44 条

实测 5 个设计空间各自的 CSS 构成：

| 设计空间 | css 文件数 | `--sy-` | `--dsh-` | `--tp-` | `--ev-` |
|---|---|---|---|---|---|
| sync-page | 2（`dsh-shell` + `sync-ui`） | 182 | 304 | 0 | 0 |
| home-page | 3（+`home-ui`） | 207 | 277 | 0 | 0 |
| library-page | 3（+`library-ui`） | 159 | 267 | 0 | 0 |
| three-pages | 5（+`tp-ui` +`tp-x1`） | 237 | 365 | 43 | 0 |
| environment-page | 3（+`env-ui`） | 149 | 275 | 0 | 101 |

`--sy-*` 与 `--dsh-*` 是**同一份共享副本**（`sync-ui.css` / `dsh-shell.css`，由 `build-pages.mjs` 生成、文件头自证「勿手改」），5 个空间**逐名一致**：`--sy-` 11 个名、`--dsh-` 18 个名，完全同一套。

⇒ **去重后 44 个 token**：`--sy-` 11 + `--dsh-` 18 + `--tp-` 5 + `--ev-` 10。不存在「5 个空间 5 套」。这也正是「5 个副本被数 5 次」那个坑的根：按文件数会得到 220。

另注：`hm-` / `lb-` 是**类名前缀不是变量**，`--hm-*` / `--lb-*` 变量在本仓库 **0 个**；`p-` 前缀同理。

### 5.2 映射规则（三条，先于表）

1. **语义类 → `--cm-*`**：四态（ok / warn / error / info）+ 主色，必须经 `--cm-*`（`GUARDED_DSW` 那 6 个）。
2. **结构类 → 原生 token 直用**：label / border / bg / hover / input / font 这六族按 `css-token-guard.test.ts:9` 的规定**可以直接写 `--dsw-*`**，不必包一层 `--cm-*`。所以表里有些「落点」写的是 `--dsw-alias-bg-base`，那是**正确答案**，不是偷懒。
3. **tint 一律 `color-mix`**：`--sy-*-soft` 这类带透明度的语义底，落点是 `color-mix(in srgb, var(--cm-*) <pct>%, transparent)`，不许新增 hex/rgba。

### 5.3 表：`--sy-*` → `--cm-*`（11 条，共享层）

| Mockup token | 实测值（浅/暗） | 落点 | 最终原生 token |
|---|---|---|---|
| `--sy-muted` | `#5b6068` / `#a6acb4` | `--cm-text-2` | `--dsw-alias-label-secondary` |
| `--sy-tag` | `#4a4f57` / `#c3c9d1` | `--cm-text-2`（中性标签文字） | `--dsw-alias-label-secondary` |
| `--sy-ok` | `#157a46` / `#4ec98a` | `--cm-ok` | `--dsw-alias-state-success-primary` |
| `--sy-ok-soft` | `rgba(21,122,70,.10)` / `rgba(78,201,138,.14)` | `color-mix(in srgb, var(--cm-ok) 14%, transparent)` | 派生自上面那一个 |
| `--sy-warn` | `#8f5406` / `#e2a53c` | `--cm-warn` | `--dsw-alias-state-warn-primary` |
| `--sy-warn-soft` | `rgba(143,84,6,.10)` / `rgba(226,165,60,.14)` | `color-mix(in srgb, var(--cm-warn) 14%, transparent)` | 派生 |
| `--sy-danger` | `#ad2119` / `#ff9d94` | `--cm-error` | `--dsw-alias-state-error-primary` |
| `--sy-danger-soft` | `rgba(173,33,25,.08)` / `rgba(255,157,148,.12)` | `color-mix(in srgb, var(--cm-error) 12%, transparent)` | 派生 |
| `--sy-info` | `#2a5d9e` / `#8ab4f8` | `--cm-info` | **`--cm-accent` → `--dsw-alias-state-business-primary`** ⚠️ 见 5.7 |
| `--sy-info-soft` | `rgba(42,93,158,.08)` / `rgba(138,180,248,.14)` | `color-mix(in srgb, var(--cm-info) 14%, transparent)` | 派生 |
| `--sy-ease` | `cubic-bezier(.23,1,.32,1)` | **`--cm-motion-ease-out`**（`cubic-bezier(.16,1,.3,1)`） | 本仓已有曲线，**弃用 Mockup 值**（差 0.07 无视觉意义，统一更重要） |

> 值写成「浅/暗」两套不是冲突：`sync-ui.css:17` 有 `[data-theme="dark"] [data-slot="main"]` 块。逐名比对得到交替值，是同一 token 的亮暗两档。

### 5.4 表：`--dsh-*` → `--cm-*` / 原生（18 条，共享层）

| Mockup token | 实测值（浅/暗） | 落点 | 最终原生 token |
|---|---|---|---|
| `--dsh-bg` | `#ffffff` / `#151517` | `--dsw-alias-bg-base`（结构直用） | 页面底色，`--cm-*` 层无对应（现文件也是直用） |
| `--dsh-side` | `#f9fafb` / `#1b1b1c` | `--dsw-alias-bg-layer-1`（结构直用） | 侧栏底 |
| `--dsh-card` | `#ffffff` / `#1f1f22` | `--cm-surface-2` | `--dsw-alias-bg-layer-2` |
| `--dsh-fg` | `#0f1115` / `#f9fafb` | `--cm-text-1` | `--dsw-alias-label-primary` |
| `--dsh-muted` | `#81858c` / `#adb2b8` | `--cm-text-3` | `--dsw-alias-label-tertiary` |
| `--dsh-line` | `rgba(0,0,0,.12)` / `rgba(255,255,255,.16)` | `--cm-line-1` | `--dsw-alias-border-l1` |
| `--dsh-hover` | `#ebeef2` / `#2c2c2f` | `--cm-hover` | `--dsw-alias-interactive-bg-hover` |
| `--dsh-accent` | `#4176e6` / `#7aaaff` | `--cm-accent` | `--dsw-alias-state-business-primary` |
| `--dsh-folder` | `#4176e6` / `#7aaaff` | `--cm-accent`（图标色） | 同上 |
| `--dsh-btn` | `#0f1115` / `#f9fafb` | `--cm-primary-fill` | `--dsw-alias-button-primary-fill`（兜底 `--cm-accent-fill` = `--dsw-alias-button-info-fill`） |
| `--dsh-btn-fg` | `#ffffff` / `#0f1115` | `--cm-text-on-accent` | `--dsw-alias-label-primary-foreground` |
| `--dsh-scrim` | `rgba(15,17,21,.24)` / `rgba(0,0,0,.56)` | `--cm-mask` | `--dsw-alias-bg-mask-1`（兜底 color-mix） |
| `--dsh-radius-sm` | `8px` | `--cm-r-2` | `--dsw-radius-sm` |
| `--dsh-radius-md` | `12px` | `--cm-r-3` | `--dsw-radius-md` |
| `--dsh-radius-lg` | `16px` | `--cm-r-surface` | `--dsw-radius-lg` |
| `--dsh-font` | 系统字体栈 | `--dsw-font-family`（结构直用） | 系统栈，已一致 |
| `--dsh-font-brand` | `"Montserrat", var(--dsh-font)` | **不接** | 插件不得引第二套字体（AGENTS.md：图标只 lucide、不引第二套视觉体系）；品牌字体是 DSH 外壳的，不是插件的 |
| `--dsh-font-code` | `"SF Mono"…monospace` | **待查** | 需确认原生是否有等宽字体 token（`--dsw-font-family-*` 家族）；**不按命名猜** |

### 5.5 表：`--tp-*` → `--cm-*`（5 条，three-pages 私有层）

| Mockup token | 实测值 | 落点 | 最终原生 token |
|---|---|---|---|
| `--tp-card` | `var(--dsh-card)` | `--cm-surface-2` | `--dsw-alias-bg-layer-2` |
| `--tp-line` | `var(--dsh-line)` | `--cm-line-1` | `--dsw-alias-border-l1` |
| `--tp-r` | `var(--dsh-radius-lg)` = 16px | `--cm-r-surface` | `--dsw-radius-lg` |
| `--tp-gap` | `12px` | `--cm-sp-6` | 本仓字面量档（12 在 `ALLOWED_SPACING` 内） |
| `--tp-pad` | `16px` | `--cm-sp-8` | 同上 |

> `--tp-*` 是**纯转发**（5 条里 3 条直接 `var(--dsh-*)`，2 条是 12/16 字面量），与审计 §7「`--tp-r` 纯转发到 lg 16 后，16 处声明全是 16」完全一致。**这一层不需要新 token，映射完就删**。

### 5.6 表：`--ev-*` → `--cm-*`（10 条，environment-page 私有层）

| Mockup token | 实测值 | 落点 | 最终原生 token |
|---|---|---|---|
| `--ev-accent` | `var(--dsh-accent)` | `--cm-accent` | `--dsw-alias-state-business-primary` |
| `--ev-line` | `var(--dsh-line)` | `--cm-line-1` | `--dsw-alias-border-l1` |
| `--ev-fs-meta` | `12px` | `--cm-fs-table` | `--dsw-font-xxs-12-font-size` |
| `--ev-fs-table` | `12.5px` | `--cm-fs-base` | 无原生（`FONT_TOKEN_EXCEPTIONS` 唯一例外） |
| `--ev-fs-base` | `13px` | `--cm-fs-title` | `--dsw-font-xs-13-font-size` |
| `--ev-fs-metric` | **`18px`** | **`--cm-fs-title`（13px）** | `--dsw-font-xs-13-font-size`。**snap，不新增档**；层级塌了用字重 + 留白补（Chief 已批，不许把字号加回去） |
| `--ev-r-1` | `8px` | `--cm-r-2` | `--dsw-radius-sm` |
| `--ev-r-2` | `12px` | `--cm-r-3` | `--dsw-radius-md` |
| `--ev-r-3` | `16px` | `--cm-r-surface` | `--dsw-radius-lg` |
| `--ev-ease` | `cubic-bezier(.23,1,.32,1)` | `--cm-motion-ease-out` | 本仓已有曲线，弃用 Mockup 值 |

### 5.7 一个必须写死的坑：`--dsw-alias-state-info-primary` 不存在

原生 411 个 `--dsw-*` 定义里**没有** `--dsw-alias-state-info-primary`（状态色只有 business / success / warn / error / idle —— `docs/evidence/ui-design-system.md:24,34`）。

后果不是报错，是**静默失效**：`var()` 解析到不存在的自定义属性 ⇒ 整条声明在 computed-value 阶段作废，而 typecheck / build / 全部守卫都绿。`--cm-info` 曾经就是这样死的，现在按同义别名接 `--cm-accent`（`css-token-guard.test.ts:32-33` 的注释就是这次的墓碑）。

⇒ 映射表里**一个字都不能凭命名猜**。`--sy-info` 的正确落点是 `--cm-info`，而 `--cm-info` 指向 **business** 色，不是它名字暗示的那个「info 色」。

---

## 6. 给后面五个人的操作口径

1. **要落样式，先查 §5 的表**：Mockup 的 token 名 → 表里的落点。表里没有的，说明是新东西，先提出需求单，不要自己造 `--cm-*`。
2. **控件高度只有 24 / 28 / 32**；行高、条高、表格行高属布局高度，不受这三档约束，但**必须在页面节或组件节里各自成文**。
3. **字号只有 4 档**；18px 这类大数字走 `--cm-fs-title` + `font-weight`，不许新增 `--cm-fs-*`（`scale-01` 会红，且新档位必须先改 `DESIGN.md` §4）。
4. **tint 只用 `color-mix`**，不许新增 hex/rgba（现状 0 处，从 0 变 1 就是破功）。
5. **新加文案进字典**，样式里不留可见文字（`i18n-hardcoded-guard` 在跑）。

---

## 7. 待复核 / 待查

| # | 事项 | 状态 |
|---|---|---|
| 1 | IconButton 取 28、删 26 | **已闭环**（`DESIGN.md:212` 今日已改，全文无 26px 控件档） |
| 2 | 布局档 20/26/30/34/40/44 单列 | **已闭环**（`DESIGN.md:214-216` 已成文） |
| 3 | `--ev-fs-metric` 18px → 13px 是否塌层级 | **待试点实测**（环境页 12 屏是试点）。塌了就报队长，用字重/留白补，不许加回字号 |
| 4 | 原生是否仅有等宽字体 token（`--dsh-font-code` 的落点） | **待查**：需按 `docs/evidence/ui-design-system.md` 的 asar 解析法查 411 个定义，本轮不猜 |
| 5 | `DESIGN.md:128`「引用 59 个 token」vs 实测 53 | **待查**：差 6，可能是算上了 TSX 侧或宿主运行时自带 |
| 6 | `rollback`（§17）归 `COMPONENT` 而非派工单括号里的「基础节」 | **待复核**：理由见 §2.0 表下说明（它是 32 个 `.rollback*` 组件类，不是页面） |
| 7 | 全量重新编号 | **不落（有意）**：正文 19 处自引用 `§N` 会同时失准，改它们超出「只改锚点」授权。守卫按 `id`，不受影响 |
| 8 | `PAGE_SHELL` 第四种切法（60 个页面外壳类） | **待办**：等 environment 试点跑完 + §8 的 10 条搬完，再与 `PAGE_ONLY` 合并立守卫。规格见 §2.0 末尾，实测数据见 `css-budget.md` §7.2 |
| 9 | 30 个孤岛类 | **已删 16 个 / −107 行**。剩 **15 个**（三页组 2026-12-08 实测订正：原记 14 个，**漏了 `mergeScroll`**；合计 22 个规则块 / 127 行声明，分布在 `L7954–L8076`(123 行) + `L8708–L8741`(34 行) ⇒ **可回收 157 行**，不是 −90）：`mergeOverview` `mergeTile` `mergeTileValue` `mergeTileLabel` `mergeIconLabel` `mergeFooterSummary` `mergeSection` `mergeSectionHead` `mergeActionActive` `mergeConflictRow` `mergeKind` `mergeScroll` `settingsTabs` `settingsTab` `settingsTabOn`。**订正后的前提**：`:997-1019` **只删类名、4 条判据必留**（判据仍在用；`:1024`「`.mergeScroll` 已并入限高内滚组」那句是假的——L2729–L2733 的组里没有它）；`:1478` **只删页签那一句**（另外 12 个 `settings*` 类是活的：`settingsPage`/`settingsGroup`/`settingsRow*` 在 `AutoSyncCard`/`SyncSecuritySection`/`SyncSettingsDialog` 里被调用，页签已换成 `Segmented`）。时点不变（同步页收口那轮）。**现在不要动 `DESIGN.md:997-1019` / `:1478`。** |
| 11 | 孤儿类**常驻检查** | **已建** `scripts/check-css-orphans.mjs`（报告模式、不阻断；`--fail` 可升阻断）。首次报告：**15 个孤儿，全部「文档在描述」，0 个可随时删**。已接进 `npm run check:css`（进而进 `check:all`） |
| 12 | 状态色「文字档」token | **已建**（2026-12-09 视觉冒烟 R1–R4）：`--cm-ok-label` / `--cm-error-label` / `--cm-accent-label` + 重定义 `--cm-warn-label`，全部 = 本体向 `--cm-text-1` 混合（55/80/85/58）。**四态本体（--cm-ok 25 处消费 / --cm-error 38 / --cm-accent 75）一个都没动** |
| 10 | `PAGE_SHELL` 60 类逐类归组 | **已完成**，见 [`page-shell-triage.md`](page-shell-triage.md)：A 真外壳 **27**（起步违规 **0**，可一次立绿）/ B 应换原语 **12**（5 个原语需加可选 prop，**零新建**）/ C 排版块 **17**（起步违规 **13** 条 `color`）/ D 容器状态底色 **4**（起步违规 **3**）。三组不够——`statStrip`/`profileRow` 这类「容器状态底色」需第 4 组 `SURFACE` |

---

## 8. 待搬清单（下一轮单独做，**本轮一块都没搬**）

搬 = 移动声明块，会改变 `file:line`，所以本轮只登记。行号是**重排后**的。

| # | 块 | 当前行 | 目标节 id | 理由 |
|---|---|---|---|---|
| 1 | `lib*` 16 处 + `artifact*` 24 处（两族在 1028–1342 内**互相穿插**） | `primitives` L1028–1342 | 新建 `library` | 产物库的组件寄生在**原语节**；两族交错说明是同一屏的两套命名，搬的时候必须一起搬、并按一套命名收敛 |
| 2 | `palette*` 12 处 | `primitives` L1351–1444 | `overlays` | 是 `⌘K` 命令面板，浮层性质，不是原语 |
| 3 | `skc*` 14 处（同步通道卡） | `primitives` L2025–2100 | 新建 `sync` | 同步页的通道卡趴在原语节末尾 |
| 4 | `runs*` 31 处（最近运行） | `overlays` L3104–3314 | `home` | 首页最后一块数据，属首页不在浮层节 |
| 5 | `market*` 45 处（跨 `overlays` 与 `merge-market`）+ `responsive` 里 5 处 | `overlays` L3401–…、`resp` 全节 | 新建 `market` | 市场不是页面（AGENTS.md），是 Task 面板；现在散在两个节里 |
| 6 | `profile*` 7 处 | `legacy-views` L6218–6280 | 新建 `environment` | 档案是环境页的子视图，不是「退役页」 |
| 7 | `syncActivity` 3 处 | `merge-market` L8187–8198 | 新建 `sync` | 同步在途活动条躺在合并裁决节里 |
| 8 | `settings*` 20 + `channel*` 7 + `pull*` 6 + `inspect*` 8 处 | `merge-market` L8557–8914、`export-import` L5536 | 新建 `sync` | 都是同步页的设置/通道/拉取/检查部件 |
| 9 | `consult*` 11 处（散在三处：2750 / 5929 / 8546） | `data-display` / `export-import` / `merge-market` | `consult` | 同一套会诊组件被拆到三个节 |
| 10 | `merge*` 31 处 | `merge-market` L7972–8178 | 留在本节，节改名 `merge` | 搬走 7/8 之后本节只剩合并裁决，`merge-market` 这个名字就该退掉 |

搬完后应新增 4 个节（`library` / `sync` / `environment` / `market`），`merge-market` 改名 `merge`，`primitives` 缩回纯原语。**这是把 771 个类名往下压的主要手段**——目标不是「类名变少」，是「同一个东西只有一处定义」（现在 167 个类被重复定义 508 次）。

---

## 9. 环境陷阱（2026-12-08 亲历，两条都要记住）

**① PowerShell 的 `Set-Content` / `Out-File` 会毁掉已存在的中文 UTF-8 文件。**
我为了改一个数字用了 `Set-Content -Encoding utf8 -NoNewline`，PowerShell 5.1 把原文件按 **CP936** 读进来、再按 UTF-8 写出去：整篇变乱码、加了 BOM、末尾换行丢了、出现 U+FFFD。可逆还原试过、有损（丢字），最后只能整篇重写。
**后果比编译错误更难发现**：`markdownlint` 报的是「代码块里有多余空格」这类**乱码症状**，不是「文件编码坏了」，很容易误判成格式问题。
**规矩：改写已存在的 UTF-8 中文文件，只用 `edit` / `write` 工具或 node 的 `writeFileSync`；禁用 PowerShell 的 `Set-Content` / `Out-File` / `>` 重定向。** 统计/解析同理（这个仓库早有的教训：`Get-Content -Raw` 会把 9239 行读成 8683）。

**② 分组/计数必须由脚本或守卫重算，不能手工抄表。**
我手抄 C 组时只抄了 13 个带 `color` 的类，漏了 4 个「只写字号、零违规」的（`activityRow` / `detailLines` / `kvRow` / `profileRowHeader`）——它们掉回 A 组被 `LAYOUT_ONLY` 判死。**是新守卫第一次跑就把这个疏漏抓出来的**。
同一轮我还手数错过 D 组（3 → 实际 4，漏了 `font-weight:500`），也是自证脚本抓的。
**规矩：任何「分组 / 基线 / 计数」都要有一步用脚本对实测重算并断言；手写的表只作为展示，不作为判据。**

---

## 10. 本轮改动（DS-S2 第三轮）

| 文件 | 改动 |
|---|---|
| `src/client/css-layout-only-guard.test.ts` | **新建**：`layout-01..05` 五条断言。类清单从 TSX 推导（`PAGE_SHELL = 页面入口 ∩ ¬common` = 60），A 组 = 减去例外表 = **27，零违规**；C 17 / D 4 记基线（合计 17 条） |
| `page-shell-triage.md` | §5 改成「已实现」+ 基线登记值；新增 §5.1 `.metaText` 复用检查结论（**4 条都要建、`[data-tone]` 一条都上不了**，本轮不建） |
| 本文件 | 本条 + §9 环境陷阱 |

**`module.css` 本轮零改动**（9124 不变）——守卫不需要改样式就能立绿，这正是 A 组「起步违规 0」的意义。

---

## 11. 视觉冒烟 R1–R5 处置（DS-S2 第四轮，2026-12-09）

### 11.1 R1–R4 对比度：**全部达标**（16 个测量点、双主题、0 项不达标）

做法：**不动状态色本体**（`--cm-ok` 25 处消费 / `--cm-error` 38 / `--cm-accent` 75 / `--cm-warn` 24，动本体是全局地震），改为在 §1 增三档**文字档** token，并对 `--cm-warn-label` 重定义。文字档 = 本体向 `--cm-text-1` 混合 —— 浅色下压暗、深色下提亮，**两个主题同向改善**。

| 站点 | 改前（浅/深） | 改后（浅/深） |
|---|---|---|
| `.stepperDot[done]`（R1） | **1.99** / 4.63 | **5.08** / 6.44 |
| `.badge[ok]` | **2.09** / 5.17 | **5.34** / 7.20 |
| `.badge[warn]` | **1.96** / 5.21 | **4.73** / 6.99 |
| `.badge[error]` | **3.82** / **3.76** | **5.34** / **4.65** |
| `.stepperDot[current]`（R2） | **4.23** / 8.12 | **4.78** / 8.70 |
| `.selectOption[danger]`（R3） | **4.44** / **4.05** | **6.21** / 5.01 |
| `.dangerButton`（R3） | 4.50 / **4.24** | **6.29** / 5.24 |
| `.badge[info]`（R4） | **3.75** / 5.00 | **4.73** / 5.69 |

**比审计多查出 2 项**：`.badge[ok]` 2.09（浅）、`.badge[warn]` 1.96（浅）——审计只标了 `badge[info]` 深色 4.44，我这两个是按真实 `token-resolved.json` + 声明做 alpha 合成算的。

比例由计算器解出（保留最多原色、仍 ≥4.5）：`ok 55%` / `error 80%` / `accent 85%` / `warn 58%`；`stepperDot[current]` 底色 `accent 92%`。**净行数 0**（注释压成行内），`lineCount` 仍 **9124**。

### 11.2 R5 `.viewBody` 加 `overflow`：**不做**（前提在真实链上不成立）

真实 flex 链是**有界**的：

```text
.section{height:100%; min-height:0; overflow:hidden}
  └ .shellContent{flex:1 1 auto; min-height:0; display:flex}
      └ .shellMain{flex:1 1 auto; min-height:0; overflow-y:auto}   ← 滚动容器在这里
          └ .pagePad{flex:1 1 auto; min-height:0}
              └ .viewBody{flex:1 1 auto; min-height:0}             ← 不加 overflow
```

用**真实嵌套**重造 harness（审计那版少了 `shellContent`/`shellMain`/`pagePad` 三层）实测：

- `check_design` 564×690：**「页面高 690（一屏放得下）；里面有 1 块能单独滚的区域」** ⇒ 只有一个滚动区，**没有双滚动条**。
- 它同时报「状态栏与内容文字叠在一起」——这是**矩形假象**：滚动容器外的元素 rect 仍与 footer 相交，但已被 `overflow` 裁掉。
- `look_design` 滚到底的真实截图：**状态栏干净、内容在其上方滚动，无叠压**。

⇒ 给 `.viewBody` 加 `overflow-y:auto` 会在 `.shellMain` 里**套出第二个滚动容器**（正是要避免的双滚动条）。**结论：不加。** 审计那条是 harness 结构造成的假象，不是产品缺陷。

### 11.3 孤儿类常驻检查 + 15 类待办订正

`scripts/check-css-orphans.mjs`：

- **报告模式**（恒 exit 0），`--fail` 升阻断，`--json` 机读
- 判据：可达 = ① `css.<name>` / `css['<name>']` 被引用，或 ② 与可达类在**同一选择器分支**内构成祖先/后代
- **踩过一个假阴性**：起初把 `.tableScroll, .mergeScroll, …` 这种**逗号组**也当传染 —— 逗号组是独立选择器，导致 `mergeScroll` 被判可达、只报 14 个。改成「只在同一分支内传染」后报 **15 个**，与三页组实测一致
- 首次报告：**15 个孤儿，全部「文档在描述」，0 个「可随时删」** ⇒ 现在一个都不该删

已接进 `check:all`：`check:css` = 四条 CSS 守卫 + 孤儿报告。

---

## 12. 15 个死类到期处置（DS-S2 第五轮，2026-12-09）

**结论：删除已由 `85b3e2fc` 完成（不是我删的），我复核 + 补 `DESIGN.md` + 下调棘轮。**

### 12.1 死亡验证（删后复核，不是信别人）

| 项 | 实测 |
|---|---|
| 15 个类在 CSS 里 | **全部已不存在** |
| 15 个类的 `css.<name>` 全仓引用 | **全部 0** |
| `scripts/check-css-orphans.mjs` | **孤儿 0 类**（定义 755 / 引用 763 / 闭包后可达 766） |
| `lineCount()` | **9115**（登记时 9124） |

### 12.2 `DESIGN.md` 改了什么（只动合并面板节，逐条：删类名 / 判据全留）

| 位置 | 删 | 留 |
|---|---|---|
| 概览指标块 | `.mergeOverview`、`.mergeTile[data-tone]`、`.mergeTileValue`、`.mergeTileLabel` | 「4 等分 grid gap 8」「数值行 fs-title/600/tabular-nums + 标签行 fs-meta」「语义走 `data-tone` 而非四个类名」「tint 8% + 边框 40%」「概览是决策依据、常驻不折叠」 |
| 分区卡 | `.mergeSection`、`.mergeSection + .mergeSection`、`.mergeSectionHead` | 「0.5px line-1 + r-3 + surface-1」「相邻卡 `margin-top: 8px` 而不是分隔线（会与卡边框叠成双层）」「卡头 = 名称 + 裁决 Badge + `.statusSpacer` + 冲突/自动并入计数」 |
| 冲突片 | `.mergeConflictRow`、`.mergeKind` | 「卡内第二层 `r-2` + `color-mix(text-1 4%)`」「不用 `bg-layer-1`（叠宿主层色会脏）」「类型芯片 11px/1.5、padding `0 6px` + 8% tint、只标类型」 |
| 裁决片 | `.mergeActionActive`、`.mergeIconLabel` | 「ghost-active 配方 + `font-weight:600`」「按钮内 12px `CheckIcon`」「当前裁决必须同时有底色、描边与对勾」 |
| 执行通道 | `.mergeFooterSummary` | 整条判据全留（单执行通道、`statusSpacer` + ghost + primary 三件套固定、disabled 三条件） |
| 长列表滚动 | 「`.mergeScroll` 已并入限高内滚组」**整句删掉**（它是假的） | 「轻量列表仍走限高内滚组」+「合并任务页走 `TaskShell.taskBody` 整页滚」 |
| `.syncActivity*` 在途活动条（L1127–1130） | 未动 | **全留**（`SyncActivityBar.tsx` 仍在用） |

`DESIGN.md:1577` 的页签那一句（`settingsTabs`/`settingsTab`/`settingsTabOn`）**已由他人划掉**并注明「2026-12-09 已删：页签改用 `Segmented` 原语」——我只核了状态，没再动。另外 12 个 `settings*` 类（`settingsPage`/`settingsGroup`/`settingsRow*`/`settingsNote`…）**是活的，未碰**。

### 12.3 一处遗留，需一句裁决

`DESIGN.md:310`（「含内滚列表的弹窗给滚动容器加 `scrollbar-gutter: stable`」）仍举 `.mergeScroll` 作例子，而该类已删。这一行**不在本轮授权的两处之内**（队长明确「`DESIGN.md` 只许改这两处」），所以我只报不改。改法是一句话：把 `.mergeScroll` 换成 `.dialogBodyScroll`／`.logScroll` 之一。

### 12.4 棘轮

`9124 → 9115`（跟随实测下调）。`node --test tests/file-size-ratchet.test.ts` → **exit 0，3 pass**。

`DESIGN.md:310` 那一句已在 §13 同轮改掉（举例从 `.mergeScroll` 换成 `.dialogBodyScroll`）。

---

## 13. 预算规则改判（2026-12-09，总队长裁定）

### 13.1 旧口径与它的问题

早先的口头规则是「后续一律复用现有类、不新增」。一刀切禁新增在 Phase B 会逼出坏取舍：
同步页 14015 行、环境页既有结构都在改面上，为了不新增类而把两个语义不同的东西硬塞进同一个类，
比多一行 CSS 的代价大得多 —— 后面没人能再拆开。

### 13.2 新口径（判据）

> 上限 **9115 不动**。新增类必须**同轮删等量或更多行（净 ≤ 0）**。孤儿已是 0，
> 可删空间只剩「压短规则 + 合并重复声明」。真腾不出来就**报数字给总队长**，
> 不许自己抬上限、不许先提交再补。

为什么允许「压短规则」：行数上限约束的是**文件规模**，不是**每行写一个属性**这一风格。
短规则单行化（`.statusSpacer { flex: 1 1 auto; }`、`.runsProgressStatus[data-status='ok'] { color: … }`）
在仓库里本来就有先例，压它不损失信息。

### 13.3 两个已走通的实例（这条路是可执行的，不是理论）

| 轮次 | 腾预算手段 | 数字 |
|---|---|---|
| `85b3e2fc` | 删 16 个已验证零引用的死类（`.merge*` 12 + `.settingsTab*` 3 + `.mergeScroll` 1），再建 layout 七件 | −163 / +154 |
| `8afac5fe` + 本轮 | 压 runs 区 5 处短规则为单行、删 `.runsLogLine:last-child`、把 `.previewScopeOff`/`.coverageDot` 并入新建的 `.metaText` | 9111 → 9110 |

### 13.4 `.metaText` 落地（任务 1 结果）

`page-shell-triage.md` §5.1 论证过的 4 处共用类已建：`.metaText { color: var(--cm-text-3) }`。
同时把声明逐字相同的 `.previewScopeOff` / `.coverageDot` 并进同一条规则（回收 2 份重复声明）。
剩下 2 处（`activityResultOk` 等）**本轮不改 JSX** —— 按总队长裁定「随页落地」：
哪页 Phase B 重写到那处，哪页负责换 `className`。

### 13.5 `scripts/split-css-hunks.mjs`（CSS 分拣工具，正规化）

**机制原因，不是流程偏好**：`git commit <单个文件>` 提交的是**整个文件状态**，不是几个 hunk。
`config-manager.module.css` 是多人共享的工作区 —— 产物库组写时间线类、历史页组写组头类、
同步页写在途的类，全落在同一个文件里，且常常过不了守卫（`scale-04` / `scale-05`）。

所以「我改了三处、直接 add 整文件」= 把别人的半成品一起提交，且没有 authorship 记录。
2026-12-09 的 `a5fc28d7` 就是这么把 12 个别人的文件带进我的提交的。

**做法**：以 HEAD 为基线，逐条应用「本轮我的改动」，写出只含我改动的版本 → 提交 →
从备份恢复别人的版本（他们的改动仍在工作区，只是已经有一份进了 HEAD）。

```bash
node scripts/split-css-hunks.mjs --patches .tmp/my-patches.json --check     # 先验证命中
node scripts/split-css-hunks.mjs --patches .tmp/my-patches.json             # 写工作区
node scripts/split-css-hunks.mjs --patches … --restore .tmp/backup.css      # 提交后还回别人的版本
```

每条 patch 在基线里必须**恰好命中一次**：命中 0 次说明 HEAD 变了（别人先提交），
命中多次说明锚点太短 —— 都中止，不猜。

### 13.6 收编口径与报告纪律

别人往 `module.css` 里写 CSS **不算违规**（那是需求单的草稿形态），但要同时给一条需求单；
我负责过守卫、归位、提交。

**每轮报告必须列「本轮收编了谁的哪些类」** —— 否则这些类永远不知道自己被谁提交了。

数值实例：`a1f4f120`（产物库组）自提交了史页组头 4 类，本轮 `ref-01` 复测缺失 0；
本轮真正收编的是 `artifactDetail`（产物库组漏的一个容器类，补 1 行）。
