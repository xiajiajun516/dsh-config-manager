# 甲类尺寸类规格（11 屏）—— 按屏宽高

- 只出规格，不动代码。基线 `HEAD 98502c34`（`.envPage .segGroup` 落盘后）
- 取证方式：Playwright 打开稿（1280×800）与夹具（562×664），逐屏读 `.sy-dialog` / `.lb-dlg` / `.tp-dialog` 与 `[data-cm-dialog]` 的 `getBoundingClientRect()` + `getComputedStyle()`（`width` / `height` / `maxHeight` / `box-sizing`）+ 正文体的 `scrollHeight / clientHeight`
- 探针：`.tmp/probe-dialog-size.mjs`、`.tmp/probe-dlg-classes.mjs`（一次性，未入库）

---

## 0. 结论先行：两条与本批假设相反的事实

**① 稿的三个弹窗基类都只写 `max-height: 740px`，没有一条写 `height`。**
`sync-ui.css:229`（`.sy-dialog`）、`library-ui.css`（`.lb-dlg`，`max-height:740`）、`tp-ui.css:555`（`.tp-dialog`）—— 所以量到的稿高是**内容自然高**，不是固定尺寸。复算常数可以印证：逐屏 `Hd − Cd`（稿外框高 − 稿正文内容高）恒为 **106 / 111 / 113**（tp / sync / library），就是「head + foot + 正文内距 + 边框」的净高。

**② 因此 `min-height` 只在「稿顶到 740 上限」时才是正确翻译，11 屏里只有 1 屏符合（`sync-settings`，且已做）。**
其余 10 屏稿高 < 740 ⇒ 稿高 = 内容高 ⇒ 给实现补 `min-height` 只能补**空白**，补不到内容；可收的只是「盒边/阴影多对齐一条边」，收益必须实测，不能按面积推算。反过来，实现比稿高的 5 屏（consult / autosync / push-preview / inspect / delete）要的是 `max-height` 收，而稿的正文体全部 `scrollHeight == clientHeight`（**稿不滚**）—— 收下来会在实现里**造出稿没有的内滚条**，并裁掉稿里画着的内容。

**⇒ 「按屏宽高」真正缺的地方只有两处，都不在高度上：**
- `about-release-notes` / `activity-cancel`：实现宽 **514**，被 `.dialogCard{max-width: calc(100vw − 48px)}` 钳住（562 视口 ⇒ 514）。稿是 522 外框。**一条子类修两屏**。
- `library-restore`：调用点**同时挂了 `wide` 与 `library`**，`.dialogWide`（CSS:2771）写在 `.dialogLibrary`（CSS:2744）之后、同特异性 ⇒ computed `max-height` 读回 `min(620px, 600px, 92%)`，**`.dialogLibrary` 的 692 没生效**。先修这条，再加尺寸类才有意义。

---

## 1. 现有类名体系（照抄用，别新造一套）

装配点在 `src/client/common/primitives/Modal.tsx:142`：

```
`${inline ? dialogInline : placement==='top' ? dialogTop : placement==='drawer' ? dialogDrawer : dialogContentCenter} ${dialogCard}${wide ? dialogWide : ''}${className ? ' '+className : ''}`
```

| 层 | 类 | 位置 | 关键声明 |
| --- | --- | --- | --- |
| 定位 | `.dialogContentCenter` | CSS:2625 | fixed 居中 + `translate(-50%,-50%)` |
| 定位 | `.dialogTop` / `.dialogDrawer` / `.dialogInline` | CSS:2781 / 2800 / 2639 | 顶锚 / 右抽屉 / 页内（**本轮默认值不许动**） |
| 基类 | `.dialogCard` | CSS:2678 | `width: min(640px, 100vw−48, 95%)`、`max-width: calc(100vw−48)`、`max-height: min(600px, 100vh−64, 92%)` |
| 宽变体 | `.dialogWide` | CSS:2771 | `width: min(720px,…)`、`max-height: min(620px, …)` —— **写在 `.dialogLibrary` 之后，同特异性会赢** |
| 库页 | `.dialogLibrary` | CSS:2744 | `width:520px`、`max-width:none`、`max-height:692px`、1px 描边 |
| 库页窄壳 | `.dialogLibraryNarrow` / `.dialogLibraryCompact` | CSS:2756 / 2757 | 420 / 460（delete、pull **已有**，不需要新造） |
| 同步 | `.dialogSync` | CSS:8123 | 520 宽、`max-height:740` |
| 同步设置页签 | `.dialogSyncSettings` | CSS:8142 | `min-height:740px`（唯一已兑现的尺寸类，−13.5pp） |

**命名规则**：按「空间 + 屏」驼峰，`dialog` 前缀；同空间同尺寸可共用一个（不必逐屏一个）。承重变体（`wide`）与尺寸子类**不许同挂**——这就是 `restore` 当前的问题。

---

## 2. 11 屏逐屏规格

> 「稿内容 / 实现内容」= 正文体 `scrollHeight`；「滚」= 该侧 `scrollHeight > clientHeight`。
> 「面积上限」= `宽 × 高差 ÷ (562×664)`，是像素百分比的理论上界，**不是预测收益**。

| # | 屏 | 稿（外框 W×H） | 实现（外框 W×H） | 宽差 | 高差 | 稿内容 | 实现内容 | 面积上限 | 性质判定 |
| ---: | --- | --- | --- | ---: | ---: | --- | --- | ---: | --- |
| 1 | `activity-cancel` | **522×375** | **514×372** | **−8** | −3 | 269 不滚 | 269 不滚 | 1.22pp | **内容完全一致**，只差宽 8 + 净框 3 ⇒ 唯一「一条规则就该到位」的屏 |
| 2 | `about-release-notes` | 522×497 | 514×481 | −8 | −16 | 391 不滚 | 376 不滚 | 3.31pp | 内容少 15 + 宽 8 ⇒ 同一条宽规则 |
| 3 | `library-delete` | 420×184 | 422×199 | +2 | +15 | 71 | 80 | 1.69pp | 内容多 9 + 净框 +6（119 vs 113）|
| 4 | `library-pull` | 460×219 | 462×191 | +2 | −28 | 106 | 72 | 3.45pp | **内容少 34** + 净框 +6 |
| 5 | `library-restore` | 520×692 | 522×532 | +2 | −160 | 579 | **1260 滚** | 22.3pp | **类冲突（wide）** + 内容多 681 |
| 6 | `library-consult` | 520×516 | 522×595 | +2 | +79 | 403 | 672 滚 | 11.0pp | 内容多 269 |
| 7 | `library-inspect` | 520×588 | 522×595 | +2 | +7 | 475 | **7012 滚** | 0.98pp | **假小差**：7px 是总数，内容多 15 倍，收高无意义 |
| 8 | `sync-settings` | 520×740 | 522×742 | +2 | +2 | 630（顶格）| 1402 滚 | 0.28pp | **已对齐**（`dialogSyncSettings` 已兑现 −13.5pp）|
| 9 | `sync-autosync` | 520×519 | 522×571 | +2 | +52 | 408 | 514 滚 | 7.25pp | 内容多 106 |
| 10 | `sync-channel-config` | 520×470 | 522×452 | +2 | −18 | 359 | 398 | 2.51pp | **缺 footer**（净框 54 vs 111）+ 内容多 39 |
| 11 | `sync-push-preview` | 520×341 | 522×537 | +2 | +196 | 230 | 416 | 27.3pp | 内容多 186（清单行）|

**已挂类（实测 classList，去掉哈希前缀）**

| 屏 | 现有类 |
| --- | --- |
| restore | `dialogContentCenter / dialogCard / dialogWide / dialogLibrary` ← **冲突** |
| consult / inspect | `dialogContentCenter / dialogCard / dialogLibrary` |
| delete / pull | `… / dialogLibrary / dialogLibraryNarrow` ｜ `… / dialogLibraryCompact` |
| sync-settings | `… / dialogSync / dialogSyncSettings` |
| autosync / channel-config / push-preview | `… / dialogSync` |
| about-release-notes / activity-cancel | `dialogContentCenter / dialogCard` ← **无尺寸子类** |

### 2.1 建议子类与声明（按「该不该做」排序，不是按差量）

| 序 | 屏 | 建议类名 | 声明 | 判定 |
| ---: | --- | --- | --- | --- |
| A | `about-release-notes` + `activity-cancel` | `dialogTp`（两屏共用） | `width: 520px; max-width: none;` | **该做**：getComputedStyle 实测 width 514 = `.dialogCard` 钳制，与 `.dialogLibrary:2746` 注释里记的同一个坑。实现是 content-box，520 内容 + 2 描边 = 522 外框，与稿吻合 |
| B | `library-restore` | 先删调用点的 `wide` | —（tsx 1 行） | **必须先做**：`dialogWide` 同特异性后置，实测 computed `max-height` = `min(620px,600px,92%)`。删后再量，才轮到高度 |
| B′ | 若不能动 tsx | `.dialogLibrary.dialogLibraryRestore` | `max-height: 692px` | 兜底：抬高特异性压过 `.dialogWide`。两法择一，**不许两条都上** |
| C | `sync-push-preview` | `dialogSyncPushPreview` | `max-height: 341px` | **可试，须实测**：内容 416 > 可用 341 ⇒ 会新增内滚（稿不滚），只对齐上半段 |
| D | `sync-autosync` | `dialogSyncAutosync` | `max-height: 519px` | 同上，收益上限 7.25pp，裁 52px |
| E | `sync-channel-config` | 不加尺寸类 | — | 差在**缺 footer**（净框 54 vs 111），属结构差；高度类只能补白 |
| F | `library-consult` / `library-inspect` | 不加尺寸类 | — | 内容多 269 / 7012，收高只裁内容 |
| G | `library-delete` / `library-pull` | 暂不加 | — | delete 差 15px（内容 +9、净框 +6）；pull 差 28px 但**内容少 34** ⇒ min-height 只补白 |
| H | 全部库页 | 不加 | — | 宽 +2px 来自 `box-sizing`（稿 border-box 520 = 518 内容；实现 content-box 520 = 522 外框）。**不要为此改全局 `box-sizing`**，2px 不可能解释 12–15% |

**合并后规则数**：A 一条、B/B′ 一条、C/D 各一条 ⇒ **3–4 条**，比 Chief 估的 6–8 条少。

---

## 3. `min-height` 还是 `height`：判定规则（可直接照做）

三个量全从 computed style 与 `scrollHeight/clientHeight` 取，不靠猜：

1. **读稿的盒高声明**（该屏弹窗的 CSS 规则，不是量出来的盒子）：只写 `max-height` ⇒ 进入第 2 条；写了 `height` ⇒ 直接翻译成 `height`（本批 11 屏**没有一屏**这一条）。
2. **判「稿是否顶格」**：`Hd == max-height`（本例 740）且稿正文体 `scrollHeight > clientHeight` ⇒ **顶格**。此时稿高是「上限」而非「内容」⇒ `min-height` 正确（`sync-settings` = 唯一一屏，已做）。
3. **稿未顶格** ⇒ `Hd == Cd + 净框`，净框实测恒为 **106–113px**。此时：
   - 实现 `Hi < Hd` 且 `Ci ≈ Cd`（±10）⇒ 差在**净框内距**，修 head/foot 内距，**不要用 min-height 盖住**；
   - 实现 `Hi < Hd` 且 `Ci < Cd − 10` ⇒ 实现内容真少 ⇒ `min-height` 只补白，收益 ≈ 0，记内容差；
   - 实现 `Hi > Hd` ⇒ 实现内容多 ⇒ 若要收只能用 `max-height`，且先验「稿正文不滚、实现会滚」这条新差是否比高度差更贵。
4. **净框常数**（本轮实测，可直接当常量用）：library **113** / sync **111** / tp **106**。逐屏 `Hi − body.clientHeight` 落在这三个值附近 ±6px 即「盒模型正确」；偏离 > 15px 就是缺/多了一个块（`channel-config` 54 → 缺 footer 57px）。

---

## 4. 风险与验法

### 4.1 折行风险（改宽高会不会让内容重排）

- **本轮没有一屏需要收窄**（最小 delete 420 已对上；`about/activity` 是 514 → 522 **变宽 8px**）。收窄才是折行主因，变宽只在**临界宽度**的长标签上把 2 行压成 1 行 —— 那会让净高变小，把刚对齐的 3/16px 又推开。
- **验法三条**（改前改后各跑一次，逐条给数）：
  1. 逐文字块 `getBoundingClientRect().height` 前后 diff —— 只比 `p, span, code, [class*=row]`，高度变了就是重排；
  2. 弹窗正文体 `scrollHeight` 前后不变（变 = 内容被挤/松）；
  3. `pixel-diff --clip` 与 `style-diff` 的「改」条数：加了尺寸类而「改」条数**上升** ⇒ 折行副作用大于收益，退回。

### 4.2 内滚风险（`max-height` 类独有）

判据一行：`body.scrollHeight > body.clientHeight` 由 **false → true** = 新增内滚条。稿 11 屏**全部 false**（实测）。所以：

- C（push-preview）/ D（autosync）落地后**必然** true ⇒ 该项要接受「多一条稿里没有的内滚」，并确认它不是新的一大块差；
- 若不能接受，这两屏按内容差处理，不上 `max-height`。

### 4.3 类冲突（`restore` 独有）

`wide` + `library` 同挂已实测：computed `max-height` 读回 `min(620px,600px,92%)`。**先删 `wide`**，否则任何高度类都要靠特异性硬压，`dialogWide` 的 720 宽也会在别的屏复发。

### 4.4 一处未解释，须在调用点核（NOT VERIFIED）

`library-restore` 实测外框高 **532**，而 computed `max-height` = `min(620px, 600px, 92%×664=610.9)` = 600 —— 之间还有 **68px 未解释**。这不是尺寸类要解决的问题，但会让「删 `wide` 后高度落到哪」不可预测；**落地时先量、别先写 692**。

---

## 5. 顺序建议（与 Chief 的 ①② 顺序不同）

Chief 给的顺序是 `inspect → delete → pull → consult → restore → push-preview`（按「差最小、最可能进门」）。实测后建议改成：

| 新序 | 屏 | 为什么换 |
| ---: | --- | --- |
| 1 | `activity-cancel` | **内容 269 == 稿 269**，只差宽 8 + 净框 3 ⇒ 先量它的当前像素：若已在 12–13%，一条 `dialogTp` 就可能推过去 |
| 2 | `about-release-notes` | 同一类、同一条规则；内容差 15px 是次要项 |
| 3 | `library-restore` | 先删 `wide` 这一条（1 行），高度差 160px 才有得谈 |
| 4 | `sync-push-preview` / `sync-autosync` | `max-height` 收，须接受新增内滚 |
| 5 | 其余 | `inspect`（内容 15 倍）/ `consult` / `channel-config`（缺 footer）都属内容或结构差，尺寸类无效 |

`inspect` 的「7px」是**假小差**：总差小是因为稿 588 与实现 595 的盒子相近，而内部一是 475、一是 7012（滚）。盒子对齐也救不了内容。

---

## 6. 判定

| 项 | 判定 |
| --- | --- |
| 类名体系（装配点 + 三类 + 已有子类） | **PASS**（Modal.tsx:142 + CSS 行号，实测 classList 逐屏列出） |
| 11 屏逐屏规格（稿/实现/差/内容/面积上限） | **PASS**（两侧 computed style + scrollHeight 全实测） |
| `min-height` vs `height` 判定规则 | **PASS**（三条判据 + 净框常数 106/111/113 可复算） |
| 折行 / 内滚 / 类冲突三条验法 | **PASS**（每条给可执行判据与前后对比项） |
| 「按屏高度」能救 11 屏 | **FAIL（假设不成立）**：稿三基类只写 `max-height`，10 屏稿高是内容高；真正缺的只有 `about/activity` 的 8px 宽与 `restore` 的类冲突 |
| `restore` 删 `wide` 后的落点 | **NOT VERIFIED**（532 与 max-height 600 之间 68px 未解释，须落地时先量） |
| C/D 两屏 `max-height` 后的真实像素 | **NOT VERIFIED**（会新增内滚，收益只有面积上限） |
| 面积上限 = 预测收益 | **不支持**：本表「面积上限」只在「差异整块落在盒边上」时成立；内容差屏不适用 |

---

## 7. 测量补正（`harness.js` @ 00:23:50，锁定 mtime 后重跑）

> 本轮前两次读数踩在 `harness.js` 重建窗口里（同屏宽一度 514/520 跳变），已在新包上重跑，下表每个数都出自同一份包。

### 7.1 两屏基线（`--clip slot`，等价 compare_design 口径）

| 屏 | 稿档 | 基线 | 隐藏底页后 | 底页占比 | **补 94px 投影偏移后** |
| --- | --- | ---: | ---: | ---: | ---: |
| `activity-cancel` | baked `live` | **44.72%** | 43.06% | **1.66pp** | **37.31%（−7.41）** |
| `about-release-notes` | `upToDate` | **38.07%** | 36.48% | **1.59pp** | **27.94%（−10.13）** |

底页只有 1.6pp 量级 ⇒ 不是主因，与「删真实元素换数字」的取舍无关。

### 7.2 这两个数不能进台账：夹具缺投影偏移（94px），实测

- 稿 `[data-slot="main"]` = (429,87,610,688)，内容区原点 **x=453**；稿弹窗 x=379、宽 522 ⇒ 槽位内中心 **187**。
- 实现 `.dialogContentCenter{position:fixed;left:50%}` ⇒ 视口 562 中心 **281**。
- ⇒ **水平错位 94px**（两侧同值，两屏同值）。

其余空间的夹具把这条偏移**钉进 html 覆盖块**：`restore.html:19` `[data-cm-dialog]{position:absolute!important;left:-73px!important;top:-33px!important;...}`（sync 是 −49，库页各屏 −73/−23/−43）。**`activity-cancel.html` 与 `about-release-notes.html` 没有这一块**（只有 `html,body` 与 `#root` 两条规则）。

⇒ 判读：
1. 这两屏的现基线**比同族高 7–10pp**，加偏移即回落；
2. **修 8px 宽对这两个数几乎无效**（宽 8px 面积上界 1.07pp）；真正的第一动作是给这两个 html 补同款覆盖块；
3. 补块前，任何「`dialogTp` 让 activity-cancel 从 44.7 大降」的预期都不成立 —— 先补夹具再谈实现。

### 7.3 `library-restore` 的 68px 与结论（已排除两条）

| 量 | 稿 | 实现 |
| --- | --- | --- |
| 外框 | **692** | **532** |
| 正文内容 `scrollHeight` | **579（不滚）** | **1260（滚，可见 476）** |
| 净框（head+foot+内距+框） | 113 | 56（head 54 + 描边 2，**无 footer**）

两次运行时实验（只改 DOM，不碰源码）：

| 实验 | max-height | 盒高 |
| --- | --- | ---: |
| 现状（`wide` + `library` 同挂） | `min(620px,600px,92%)` | 532 |
| **移除 `dialogWide`** | **692px** | **532（不变）** |
| 再放开 `max-height:none` | none | **532（不变）** |

⇒ **已排除 `max-height`、已排除 `wide`**：「删 `wide` 后盒子自动到 692」**不成立**。532 与 600 之间那 68px 的约束**未定位**（NOT VERIFIED；已可排除上面两条，剩下与「正文被压成 definite 476」的来源有关）。

**结论**：`restore` 归**内容差** —— 正文 **1260 vs 稿 579（2.18×）**，稿的 692 是「内容少且不滚」的结果，实现无论盒高怎么设都补不到内容。
- 删 `wide` **仍应做**：它把 `.dialogLibrary` 的 `max-height` 语义整条压掉，并把 720 宽规则带进这屏，是错挂。
- 但**不要期待它降像素**（实测盒高一分未动），也不要再加高度类。

---

## 8. `restore` 的 68px 定位完毕：正文的 `.dialogBodyScroll{max-height:460px}`

上一节把 `max-height` 与 `wide` 都排除了。这一轮继续用运行时实验逐条逼近，找到了：

| 实验（只改 DOM，不碰源码） | 卡高 | 外框 | 说明 |
| --- | ---: | ---: | --- |
| 现状 | 530 | **532** | `head 54 + body 476 + 描边 2` |
| `body.style.maxHeight = none` | 600 | **602** | 撞上卡片 600 上限 |
| 再移除 `dialogWide` | 692 | **694** | 撞上 `.dialogLibrary` 的 692 |

**根因**：`restore` 的正文用了 `scroll` 变体 ⇒ `.dialogBodyScroll { max-height: 460px }`（`config-manager.module.css:2737`），把正文夹到 460（+上下 padding = 476），卡高因此停在 532，**既没到 600 也没到 692**。这就是那 68px。

**两步（都只是几何，不降内容差）**：

```css
/* ① 放开正文的 460 夹子（只作用于库页弹窗，不动其它空间） */
.dialogLibrary .dialogBodyScroll { max-height: none; }
/* ② 删调用点的 wide（上游已删，`LibraryActions.tsx` 有注释「不要加 wide」） */
```

结果：外框 **694**，与稿 **692** 只差 **2px** —— 正是 `box-sizing` 那 2px（稿 border-box 692 ⇒ 内容 690；实现 content-box 692 + 2 描边）。

**但这不是「修好了」**：正文内容 **1260 vs 稿 579（2.18×）**，盒高对齐后内部仍有 638 vs 579 的可滚区差异。**像素能降多少未测**（这是下一轮唯一值得量的数）；若降幅 < 2pp，则该屏记「盒对齐、内容差主导」。

**记录一条通用教训**：`.dialogBodyScroll` 的 `max-height:460` 是**全仓共享**的夹子，凡「卡片比稿矮、但 `max-height` 已放开仍不变」的屏，先查正文是不是挂了 `scroll` 变体 —— 卡高被正文夹子锁住时，改卡片的任何高度规则都无效。
