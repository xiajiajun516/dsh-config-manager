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

## 1. 现状实测：19 个顶层分节

`config-manager.module.css` 里 `^/\* =====` 形态的顶层分节头共 **19 个**（不是文件头索引写的 15 个）。

| 现行标题 | 行区间 | 行数 | 顶层类/唯一 | 类名族（前几位） |
|---|---|---|---|---|
| §1 Tokens & Base | 26–45 | 20 | 1 / 1 | section=1 |
| §1a 设计 token 的宿主作用域（body） | 46–246 | 201 | 7 / 3 | section=5 mono=1 sync=1 |
| §2 Shell | 247–729 | 483 | 61 / 29 | nav=15 status=13 icon=8 snapshot=5 data=5 task=4 |
| §3 Primitives | 730–2121 | 1392 | 196 / 97 | skeleton=36 artifact=24 select=19 library=16 skc=14 section=13 palette=12 |
| §4 Surfaces | 2122–2291 | 170 | 20 / 19 | group=5 section=5 field=2 empty=2 |
| §5 Data Display | 2292–2776 | 485 | 83 / 47 | data=14 stepper=13 progress=13 table=9 kv=6 |
| §6 Overlays | 2777–3440 | 664 | 77 / 50 | runs=31 dialog=15 toast=9 action=5 market=5 |
| §7 Page: Overview（控制中心） | 3441–4213 | 773 | 93 / 57 | activity=31 stat=15 section=12 du=7 disk=5 |
| §8 Page: Backups | 4214–4326 | 113 | 13 / 10 | snapshot=10 reason=3 |
| §9 Page: Export / Import | 4327–6038 | 1712 | 226 / 172 | picker=33 conflict=30 diff=29 report=19 log=16 |
| §10-13 过渡页样式 | 6039–6524 | 486 | 65 / 54 | **history=25 release=20 profile=7 about=4** |
| §9b 页面主体区块间距 | 6525–6564 | 40 | 4 / 1 | view=4 |
| §14 Responsive | 6565–6623 | 59 | 5 / 2 | **market=5** |
| §15 Motion | 6624–6703 | 80 | 0 / 0 | （只改属性/媒体查询） |
| §16 Page: Foreign agent import | 6704–6842 | 139 | 14 / 11 | source=9 skip=5 |
| §15b Chat entry | 6843–7378 | 536 | 53 / 38 | chat=24 rollback=23 preview=5 |
| §17 Rollback points | 7379–7657 | 279 | 32 / 27 | rollback=32 |
| §16 会话体检弹窗 | 7658–7972 | 315 | 43 / 27 | sh=42 |
| T-ui-merge（远程合并裁决） | 7973–8927 | 955 | 126 / 101 | market=35 merge=30 settings=20 inspect=7 |
| §? 覆盖面体检卡（S8） | 8928–9240 | 313 | 44 / 40 | v=25 coverage=19 |

全文件基数（后续所有「统一了」的比对基准）：

| 指标 | 实测值 |
|---|---|
| 唯一顶层类名 | **771** |
| 含后代/伪类的类名全集 | 778 |
| 顶层规则数 | 1101 |
| **重复定义的顶层类** | **167 个类 / 508 处定义**（`.section` ×18、`.dataTable` ×18、`.iconBtn` ×8、`.artifactRow` ×8、`.statusDot` ×7…） |
| 引用 `--dsw-*` 去重 | 53 |
| `--cm-*` 定义 / 引用 | **92 / 86**（被引用但无定义 = **0**，无静默失效） |
| `--cm-*` 定义但零引用（死 token） | **6**：`--cm-h-sm`、`--cm-h-lg`、`--cm-menu-icon`、`--cm-surface-hover`、`--cm-tooltip-bg`、`--cm-tooltip-fg` |
| 真·硬编码色值 | **0** |
| 行数 | 9239 |

**死 token 里最要命的是 `--cm-h-sm` / `--cm-h-lg`**：控件高度三档只定义了，**从不被消费** —— 全文件 28px 是 13 处字面量。这正是 `docs/evidence/ui-consistency-audit.md` §7 说的「变量建起来了，但刻度没接住」在控件高度上的原样重演。后果：控件高度**当前无法靠 token 约束**，只能靠字面量判据（所以 §4.2 的 `CONTROL_TIER` 必须按字面量认，按 token 认会永远绿）。

### 三处已经硬坏掉的地方（不是审美问题）

1. **文件头索引与内容漂移**。`:9-23` 的索引写「§10 Page: Sync / §11 Page: Market / §12 Page: Profiles / §13 Page: History·About」，但 `:6039` 那一节的实际内容是 `history=25 / release=20 / profile=7 / about=4` —— **Sync 和 Market 在这一节里一个类都没有**。索引里的 §10 / §11 是空的。
2. **编号重复且乱序**。两个 `§16`（`:6704` foreign agent import、`:7658` 会话体检弹窗）；`§15b` 在 `§16` 之后（`:6843`）；`§9b` 在 `§9` 之后 487 行处（`:6525`）；`T-ui-merge`（`:7973`）和 `§? 覆盖面体检卡`（`:8928`）根本没有编号。
3. **页面私有的样式寄生在公共节里**。`§3 Primitives`（1392 行）里塞着 `artifact=24 / library=16 / skc=14 / palette=12`；`§6 Overlays` 里塞着 `runs=31 / market=5`；`§14 Responsive` 的 5 处**全是 market**。原语节已经不再是原语节。

> 这三条是「样式只进一个文件」这条硬规则长期演化的必然欠账，不是某个人写错了。修它只需要动注释与移动规则，不动任何声明。

---

## 2. ① 分区清单与顺序

### 2.1 新分区表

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
//    ⚠️ 这里的锚点是 §2.1 新表的标题，必须先落「编号重排」（纯注释改动）才能用。
//    重排落地前，先按现行标题写锚点：'§7 Page: Overview（控制中心）' / '§8 Page: Backups' /
//    '§9 Page: Export / Import' / '§10-13 过渡页样式' / '§16 Page: Foreign agent import'。
const PAGE_SECTIONS = [
  { id: 'home',        start: '§7 Page: Home',          end: '§8 Page: Export / Import' },
  { id: 'export',      start: '§8 Page: Export / Import', end: '§8a Widget: Conflict & Diff' },
  { id: 'sync',        start: '§9 Page: Sync',          end: '§10 Page: Environment' },
  { id: 'environment', start: '§10 Page: Environment',  end: '§11 Page: Library' },
  { id: 'library',     start: '§11 Page: Library',      end: '§12 Widget: Rollback points' },
]
// 锚点找不到 ⇒ 直接 assert 失败（「守卫静默失效」比违规更危险，同 scale-07 的教训）

// 2) 属性三分
const ALLOW = new Set([...见 3.1 允许表])
const BAN   = new Set(['color','background','background-color','background-image',
                       'border-radius','font-size','font-weight','font-family','line-height',
                       'box-shadow','transition','animation','transition-duration','animation-name'])
const HEIGHT = /^(min-|max-)?height$/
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
| 6 | 新分区表的编号重排（纯注释改动） | **等派工单批准**：一次改完，不动任何声明。本轮未动 |

---

## 8. 本轮与本文件相关的改动

- `tests/file-size-ratchet.test.ts`：`CEILINGS` 新增 `'src/client/config-manager.module.css': 9239`（活 1，已验）。
- 本文件：`docs/plans/2026-12-08-ui-rebuild/design-system-skeleton.md`。
- **本轮未改** `src/client/config-manager.module.css`、`DESIGN.md`、任何 `src/**`。
