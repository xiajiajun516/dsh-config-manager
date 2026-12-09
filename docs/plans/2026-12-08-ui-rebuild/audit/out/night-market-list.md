# night-market-list · market 列表行结构清单（DOM 实测）

作者：首页夹具
时间：2026-12-09 夜 第十一轮
范围：`market-browse`（25.4%），主块 = 列表行整列错位 + 筛选/描述串位

---

## 0 结论先说

| 判断 | 结论 |
| --- | --- |
| 行的**内部结构** | **几乎一致**（flex row / gap 8 / padding 8px 0 / 三段文本行），CSS 可改的只剩 **2px 级** |
| 「整列错位」的真因 | **稿有 `.mc-head` 页头（44px），实现没有** ⇒ 下方整体**纵偏 62px**（§2.1） |
| 「筛选与描述串位」 | 同上，被页头缺失推上去了；筛选格自身只差 **6px 高** + 控件 **2px ×2** |
| 行右侧宽度差 12px | **徽章文案**：稿「官方配置」84 宽 ↔ 实现「官方」40 宽（文案差，不是 CSS） |
| 能靠 CSS 收多少 | **1–2pp（推算）**；主块 62px 纵偏只能靠加页头（结构） |

---

## 1 逐块定位（DOM 实测，坐标已按槽位内容区对齐）

### 1.1 行容器：结构同构

| 项 | 稿 `.mc-item` | 实现 `.marketItem` | 差 |
| --- | --- | --- | --- |
| 尺寸 | 536×78 | 536×79 | 高 1px |
| display / 方向 | flex / row | flex / row | 同 |
| gap | 8 / 8 | 8 / 8 | 同 |
| padding | `8px 0` | `8px 0` | 同 |
| 圆角 / 边框 | 0 / 0 | 0 / 0 | 同 |
| 条目数 | 6 | 5 | **稿多 1 条**（稿画 6，我夹具 5 条数据） |

### 1.2 行内三段文本：2px 级

| 项 | 稿 | 实现 | 差 | 归类 |
| --- | --- | --- | --- | --- |
| 主体宽 | 446 | 458 | +12 | 见 §1.4 徽章文案 |
| head 行 | 438×**19**，gap **6** | 450×**21**，gap **8** | 高 +2 / gap +2 | **CSS** |
| desc 行 | 438×18 | 450×18 | 0 | — |
| meta 行 | 438×**19**，gap **4** | 450×**18**，gap **2** | 高 −1 / gap −2 | **CSS** |

### 1.3 卡片与筛选：页头缺失造成的整体位移

| 项 | 稿（槽位内容区坐标） | 实现 | 差 |
| --- | --- | --- | --- |
| 卡片 y | **136** | **74** | **−62** |
| 卡片 padding | `12px 12px 10px` | `12px 12px 0` | 下内距 −10 |
| 筛选格 y / h | **149 / 106** | **87 / 100** | −62 / −6 |
| 搜索框 | 30 高，pad `0 10`，gap 8 | 28 高，pad `0 8`，gap 6 | 2px 级 |
| 下拉 | 30 高，pad `0 10`，radius 8 | 28 高，pad `0 8`，radius 8 | 2px 级 |

**纵向账**（把 62px 拆开，逐项实测）：

| 来源 | 稿 | 实现 | 差 |
| --- | --- | --- | ---: |
| 页头 `.mc-head` | 44 高（返回产物库 / 配置市场） | **不存在** | **44** |
| 页头与分段条间距 | page gap 10 | viewBody gap 8 | 2 |
| 分段条 | 30 高 | 28 高 | 2 |
| 分段条与仓库行间距 | 10 | 8 | 2 |
| 仓库行 | 32 高 | 28 高 | 4 |
| 仓库行与卡片间距 | 10 | 8 | 2 |
| 卡片上 margin | 0 | 2 | 2 |
| **合计** | | | **58–62** |

### 1.4 徽章：文案差，不是样式差

| 项 | 稿 `.mc-badge` | 实现 `.badge` | 判 |
| --- | --- | --- | --- |
| 高度 / 圆角 / 内距 | 19 / 999px / `0 8` | 18 / 999px / `0 8` | 已一致（高 1px 可 CSS） |
| 宽度 | **84**（文案「官方配置」） | **40**（文案「官方」） | **文案差**（字典口径，不是 CSS） |

---

## 2 差在哪一层（逐项分栏）

| # | 差异 | 量 | 归类 | 依据 |
| --- | --- | --- | --- | --- |
| 1 | 缺 `.mc-head` 页头 | 44px + 牵动 62px 纵偏 | **结构（tsx）** | 实现 DOM 里没有任何 head 等价物；段条直接顶在 y=0 |
| 2 | 卡片下内距 `10` vs `0` | 10px | **CSS** | `.marketListCard` 作用域 |
| 3 | 搜索/下拉高 30 vs 28 | 2px ×2 行 | **CSS** | 作用域内写 height 或 min-height |
| 4 | 搜索/下拉左右内距 10 vs 8、gap 8 vs 6 | 2px | **CSS** | 同上 |
| 5 | head 行高 21 vs 19、gap 8 vs 6 | 2px | **CSS** | `.marketView .marketItemHead` |
| 6 | meta 行高 18 vs 19、gap 2 vs 4 | 1–2px | **CSS** | `.marketView .marketItemMeta` |
| 7 | 徽章文案「官方配置」↔「官方」 | 44px 宽 | **文案（字典）** | 不是 CSS，也不是结构 |
| 8 | 条目数 6 vs 5 | 1 条 | **夹具** | 稿画 6 条，我喂 5 条（可补第 6 条） |
| 9 | 页头/间距的 8 vs 10 gap | 2px ×3 | **CSS（依附 #1）** | 加页头时一并定 |

---

## 3 最小改法

### 3.1 纯 CSS 批（作用域 `.marketView`，不动基类）

```css
/* 行内 2px 级 + 卡片下内距 + 筛选控件 */
.marketView .marketListCard { padding-bottom: 10px; }
.marketView .marketItemHead { min-height: 19px; column-gap: 6px; row-gap: 6px; }
.marketView .marketItemMeta { min-height: 19px; column-gap: 4px; row-gap: 4px; }
.marketView .marketSearchBox,
.marketView .selectTrigger { min-height: 30px; padding-left: 10px; padding-right: 10px; column-gap: 8px; }
```

**注意**：`selectTrigger` / `marketSearchBox` 是 market 面板自己的类（不是全站 Select 原语），但为稳妥仍走 `.marketView` 后代作用域。

### 3.2 结构批（tsx，1 处）

在 `MarketPanel` 的 browse 子视图顶部加一条页头（等价稿 `.mc-head`）：
面包屑「← 返回产物库」+ 标题「配置市场」，高 44px；同时把 `viewBody` 的 gap 从 8 调到 10。

**判据**：稿 `.mc-page` 的 gap=10、`.mc-head` 44 高；实现 `viewBody` gap=8、无 head。这一处改动会让**下面所有内容整体下移 62px**，
也就是说：**它才是 25.4% 的主块**，而不是行样式。

### 3.3 文案批（字典，1 处）

`官方配置` / `个人配置` 这两个徽章文案（实现目前是「官方」）。属 i18n 字典，不是 CSS。

### 3.4 夹具批（可选）

补第 6 条条目（稿画 6 条），让行数与稿一致 —— 只影响「多 1 / 缺 1」这类计数差，不影响主块。

---

## 4 预期（推算，标注清楚）

| 步骤 | market-browse 预期 | 依据 |
| --- | ---: | --- |
| 现状 | 25.4% | 工兵实测 |
| 只做 §3.1 纯 CSS | **23.5–24.5%（推算）** | 行内 2px 级 + 控件 2px，面积小；按 `sync-workdir` 那类「2px 级改动 ≈ 0.5–1pp」的经验估 1–2pp |
| 再加 §3.2 页头（结构） | **8–12%（推算）** | 62px 纵偏是整块位移，占列表区约 1/6 高度；参照 env `band`（33px 值 5.7pp）与 sync 弹窗位置（34–36pp）的比例，62px 在 664 高里约 9–12pp 的等效位移 |
| 再加 §3.3 文案 | 再 −0.5~1pp | 徽章宽 44px × 5 行 |

**结论给明天用**：**market 两屏值不值得动，取决于愿不愿意加页头（tsx）**。只做 CSS 最多 1–2pp，进不了门；加页头才有 10% 量级的可能。

---

## 5 判定

| 项 | 判定 | 证据 |
| --- | --- | --- |
| 两块主单元的 DOM 对照 | **PASS** | §1（行容器/三段文本/卡片/筛选，全部给实测盒） |
| 62px 纵偏拆账 | **PASS** | §1.3 七项来源，合计 58–62 |
| CSS / 结构分栏 | **PASS** | §2 九项逐条归类 |
| 最小改法 | **PASS** | §3 作用域 CSS + 1 处 tsx + 字典 + 夹具 |
| 预期百分比 | **NOT VERIFIED（推算）** | §4 标了推算与依据，未实施 |
| 页头方案的真实百分比 | **NOT VERIFIED** | 需先做 §3.2 才能测 |

实测工具：`build.mjs` 打包夹具 + Chromium 直读 `getBoundingClientRect` / `getComputedStyle`（两侧同一脚本，坐标已按槽位内容区对齐）。

---

## 6 页头规格（可直接照抄）

### 6.1 稿 `.mc-head` 完整结构（DOM 实测，三屏一致）

| 项 | 值（**稿实测**） |
| --- | --- |
| 盒 | **562 × 44**，`padding: 0`，`column-gap: 8`，`align-items: center` |
| 底边 | `border-bottom: 1px rgba(0, 0, 0, 0.12)` |
| 子 1：返回链 | `button.sy-link-btn`，**85×26**（install 屏是 97 宽，文案「返回我的配置」），`font-size 12.5 / weight 500 / line-height 12.5`，`padding: 0 10`，`border: 1px` |
| 子 2：标题 | `span.mc-head-title`，**60×23**，`font-size 15 / weight 600 / line-height 22.5`，x 相对页头起点 = 93（=85+8 gap） |
| 子 3：填充 | `span.mc-spacer`，`flex: 1`（把右侧留白吃掉） |

**三屏文案差**：browse 是「返回产物库 / 配置市场」、install 是「返回我的配置 / 配置市场」、detail 与 browse 同。

### 6.2 实现侧挂在哪

- 挂点：`MarketPanel` 的 **browse / detail / install 三种子视图的根容器内部、第一子节点位置**（即现在 `marketView` / `marketReviewPage` 的第一个孩子）。
- **不要改 `viewBody` 的 gap**：`viewBody` 被全站 19 处共用（含 myconfigs 分支）。稿的 gap 10 只在 market 页面上成立，所以写**作用域** `.marketView { row-gap: 10px }`，不碰基类。
- myconfigs 分支（`myconfigsView`）本轮**不动**：它的稿页头还没核过，等核完再决定是否同款。

### 6.3 JSX 骨架（照抄，补字典键）

```tsx
{/* 页头：稿 .mc-head 562×44，见 night-market-list.md §6.1 */}
<div className={css.marketHead}>
  <button type="button" className={css.marketHeadBack} onClick={onBackToLibrary}>
    {t('myconfigs.install.back')}          {/* 文案键需按实际字典核对（i18n 守卫会拦硬编码） */}
  </button>
  <span className={css.marketHeadTitle}>{t('section.label')}</span>
  <span className={css.statusSpacer} />
</div>
```

> 两个字典键的现值我没核（本轮只读不改），**属推断**；实装前用 `grep` 在 `market-locales.ts` 里确认，没有就补键（en 也要补）。

### 6.4 作用域 CSS（标「实测 / 推断」）

```css
/* 稿实测：562×44 / gap 8 / 底边 1px 12% */
.marketView .marketHead,
.marketReviewPage .marketHead {
  display: flex; align-items: center;
  column-gap: 8px; row-gap: 8px;
  min-height: 44px; padding: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--cm-line-1) 12%, transparent);
}
/* 稿实测：15 / 600 / lh 22.5 */
.marketView .marketHeadTitle,
.marketReviewPage .marketHeadTitle {
  font-size: 15px; font-weight: 600; line-height: 22.5px;
}
/* 稿实测：26 高 / pad 0 10 / 12.5 / 500 / lh 12.5 / 边 1px（圆角与配色走 --cm-*，值待定 = 推断） */
.marketView .marketHeadBack,
.marketReviewPage .marketHeadBack {
  min-height: 26px; padding: 0 10px;
  font-size: 12.5px; font-weight: 500; line-height: 12.5px;
}
/* 稿实测：mc-page gap 10（作用域，不动 viewBody 基类） */
.marketView { row-gap: 10px; column-gap: 10px; }
```

`22.5px` 若被 `css-scale-guard` 拦（它要求走档位），按「扩档 + DESIGN.md 记来源」的老路处理（工兵已有先例）。

### 6.5 风险：加页头后底部会被挤出可视区

| 项 | 稿 | 实现（现状） | 加页头后（推算） |
| --- | --- | --- | --- |
| 列表卡顶边 y | 136 | 74 | 74 + 62 = **136**（对齐） |
| 列表卡高 | 528 | **574** | 574 |
| 列表卡底边 | 136+528 = **664**（正好铺满） | 648 | **710** |

⇒ **会超出槽位 46px**：实现的卡比稿高 46px（行高/内距累积），对齐顶边后底部约 1 行会被裁到视口外。
**两条应对**（二选一，都要产品/设计点头）：
1. 接受滚动（与稿「正好铺满」的观感不同，但内容不丢）；
2. 先收卡片内距（§3.1 那批 CSS，能压 10~20px）+ 行高，再上页头。

**结论**：页头不是纯加法 —— 它把「62px 位移」换成「46px 溢出」。页面顶上对齐了、底部要单独处理。

### 6.6 三屏共用同一个页头（一处改动救三屏）

DOM 实测，三个市场屏的稿**都有同一个 `.mc-head`**（562×44、gap 8、底边 1px 12%），实现侧**三屏都没有**：

| 屏 | 稿 head | 实现根容器 | 有 head？ |
| --- | --- | --- | --- |
| `market-browse` | ✅ 562×44 | `viewBody marketView marketFill` | ❌ |
| `market-detail` | ✅ 562×44 | `marketReviewPage` | ❌ |
| `market-install` | ✅ 562×44（链路文案不同） | `marketReviewPage` | ❌ |

⇒ **优先级应往上提**：一处页头（+ 作用域 gap）可同时作用于三屏。
差异只在「返回链的文案与宽」（85 vs 97）与目标（产物库 / 我的配置），用同一个组件传参即可。

**未核**：`market-myconfigs` 与两个 dark 屏的稿页头（本轮没量），若同款则是 5–6 屏共用。

---

## 7 页头实测补全：**六屏同款**（含两个 dark）

| 屏 | `.mc-head` | 返回链 | 标题 | 底边 | 判定 |
| --- | --- | --- | --- | --- | --- |
| `market-browse` | 562×44，gap 8 | 「返回产物库」85×26 / 12.5·500 | 「配置市场」60×23 / 15·600 | `1px rgba(0,0,0,.12)` | 同款 |
| `market-detail` | 同 | 同 | 同 | 同 | 同款 |
| `market-install` | 同 | **「返回我的配置」97×26** | 同 | 同 | 同款（文案/宽度不同） |
| `market-myconfigs` | 同 | 「返回产物库」85×26 | 「配置市场」60×23 | 同 | **同款** |
| `market-browse-dark` | 同 | 同 | 同 | **`1px rgba(255,255,255,.16)`** | **同款**（暗色 token 不同） |
| `market-detail-dark` | 同 | 同 | 同 | 同上 | **同款** |

⇒ **一处页头救 6 屏**（四屏亮色 + 两屏暗色），差异只有两处：
1. **返回链文案**（「返回产物库」85 ↔ 「返回我的配置」97）—— 传参解决；
2. **底边色**（亮 `rgba(0,0,0,.12)` / 暗 `rgba(255,255,255,.16)`）—— 走 `--cm-line-1` 之类的 token，暗色自动跟随。

**这条应升到明天队列第一**：六屏共用一个组件 + 一组作用域 CSS。

---

## 8 「卡高 574 vs 528」的 46px 构成（DOM 拆解）

| 卡片内子块 | 稿 | 实现 | 差 | 性质 |
| --- | --- | --- | ---: | --- |
| padding-top | 12 | 12 | 0 | — |
| 上边框 | 1 | 1 | 0 | — |
| 筛选格 | **106** | **100** | **−6** | CSS（控件 30↔28 ×2 行 + gap） |
| 筛选格 margin-bottom | 8 | 8 | 0 | — |
| 筛选结果计数行 | **29** | **24** | **−5** | CSS（行高/内距） |
| **列表区** | **361** | **428** | **+67** | **结构（见下）** |
| padding-bottom | **10** | **0** | **−10** | CSS |
| 下边框 | 1 | 1 | 0 | — |
| **合计** | **528** | **574** | **+46** | — |

**+67 的来源（关键）**：稿的列表区**不是自然高度**，是**被卡片剩余空间压住并滚动的**：

```
稿 .mc-items: 562 卡内，computed height 361 / scrollHeight 376 / overflow: auto / flex: 1 1 auto
稿卡片是 flex column，列表区 flex 填充剩余高度 ⇒ 6 条内容(376)放不下就滚
```

实现侧 `marketItemList` 高 **428**（自然高度、`overflow` 不封顶、`flex` 未参与压缩），所以卡片自己撑到 574。

⇒ **「收卡高」不是填一个数字，而是同样用「flex 填充 + 滚动」的机制**。

---

## 9 三个选项对比（加页头后底部怎么不裁）

| 选项 | 做法 | 效果 | 代价 |
| --- | --- | --- | --- |
| ① 接受滚动 | 只加页头 | 卡底边 710 > 664，底部约 1 行出视口 | 与稿「正好铺满」的观感不同 |
| ② 先收 CSS（§3.1 那批） | 卡片下内距 10、筛选 106、计数行 29 | 可收 **21px**（46 → 25） | 仍差 25px，不够 |
| **③ 收卡高 = flex 滚动（推荐）** | 卡片 flex column + 列表区 `flex:1 1 auto; min-height:0; overflow-y:auto` | 卡高回到 **528**，加页头后 136+528 = **664 正好铺满** | 需要 3–4 条作用域声明；截图里列表可滚（与稿一致） |

**选项 ③ 的作用域 CSS 骨架**（值来自稿的实测机制，不是估的）：

```css
/* 卡片：flex column（稿 .mc-list-card 就是这样，列表区才能被压住） */
.marketView .marketListCard,
.marketReviewPage .marketListCard {
  display: flex; flex-direction: column;
  min-height: 0;
  padding-bottom: 10px;           /* 稿实测 */
}
/* 列表区：flex 填充 + 滚动（稿 .mc-items: flex 1 1 auto / overflow auto） */
.marketView .marketItemList {
  flex: 1 1 auto;
  min-height: 0;                  /* 不加这条，flex 子项不会小于内容高度，压不住 */
  overflow-y: auto;
}
/* 另两条（属于选项②，但做 ③ 时一并写才正好 664） */
.marketView .marketFilterGrid { row-gap: 8px; }        /* 现 8，差在控件高 */
.marketView .marketSearchBox,
.marketView .selectTrigger { min-height: 30px; }
.marketView .marketFilterMeta { min-height: 29px; }
```

**组合结论**：**页头（§6）+ 选项 ③** 才是完整方案 —— 顶上对齐 62px、卡片回到 528、底部正好 664，不需要接受裁切。
只做页头会裁 46px；只做 ③ 顶部仍偏 62px。

**风险**：`min-height: 0` 是 flex 压缩的必要条件，漏了就等于没写（卡片仍撑到 574）——这条在实现时要专门验一次「卡高是否真的变成 528」。

---

## 10 实施清单（工兵可一次照抄）

> 先看一条**本次改动方向的既有约定**：`MarketImportReview.tsx:15` 的注释写着
> 「**由父页给出「标题 + 返回列表」页头**」—— 也就是说复核页本来就设计成「页头在父层」。
> 所以页头**不要**塞进 `MarketImportReview` 内部，而是由 `MarketPanel` / `MyConfigsView` 给。
> 这也正好让 detail 与 install 共用同一个页头组件、只换返回链文案。

### 10.1 新组件

**路径**：`src/client/market/MarketPageHead.tsx`（与 `MarketPanel.tsx` 同目录，按仓库流程分目录惯例属 `market` 流程）

```tsx
export interface MarketPageHeadProps {
  /** 返回链文案（browse/detail/myconfigs 是「返回产物库」，install 是「返回我的配置」） */
  backLabel: string
  onBack: () => void
  /** 标题，缺省「配置市场」（稿三屏都是这个） */
  title?: string
}

export function MarketPageHead({ backLabel, onBack, title }: MarketPageHeadProps) { … }
```

结构（对应稿 `.mc-head`）：`<div className={css.pageHead}><button className={css.pageHeadBack}>{backLabel}</button><span className={css.pageHeadTitle}>{title ?? …}</span><span className={css.statusSpacer} /></div>`

**文案来源**：三个字符串都必须走字典（i18n 守卫会拦硬编码）。`statusSpacer` 是仓库既有的弹性占位类，直接复用，不要新建。

### 10.2 六屏挂载点（逐屏给锚点）

| # | 屏 | 挂载文件 : 位置 | 传参 |
| --- | --- | --- | --- |
| 1 | `market-browse` | `MarketPanel.tsx:430` 那个根 `div` 内、**`<Segmented>`（:435）之前**（第一个孩子） | `backLabel=返回产物库`，`onBack=返回产物库的动作` |
| 2 | `market-detail` | `MarketPanel.tsx:567` 渲染 `<MarketImportReview>` 的**父层容器内、复核组件之前**（不在复核组件里面） | `backLabel=返回产物库`，`onBack=closeDownload`（已有） |
| 3 | `market-install` | `MyConfigsView` 里渲染 `MyConfigsInstall` 的父层，同 #2 位置 | **`backLabel=返回我的配置`**（97 宽那条），`onBack=closeInstall` |
| 4 | `market-myconfigs` | `MyConfigsView.tsx:111` 组件根 `div` 内第一孩子 | `backLabel=返回产物库` |
| 5 | `market-browse-dark` | **同 #1**（同一组件，暗色只换 token） | 同 #1 |
| 6 | `market-detail-dark` | **同 #2** | 同 #2 |

⇒ 实际只有 **4 处 JSX 插入**（browse / detail / install / myconfigs），暗色两屏自动跟随。

### 10.3 CSS 全量声明（交工兵写；值全部来自稿实测）

```css
/* 作用域：market 三种根 */
.marketView .pageHead,
.marketReviewPage .pageHead,
.myconfigsView .pageHead {
  display: flex; align-items: center;
  column-gap: 8px; row-gap: 8px;        /* 稿实测 gap 8 */
  min-height: 44px;                     /* 稿实测 562×44 */
  padding: 0;
  /* 底边：亮 rgba(0,0,0,.12) / 暗 rgba(255,255,255,.16) 都等于 --cm-line-1（= --dsw-alias-border-l1）
     ⇒ 用 token，暗色自动跟随，不要写两个色值。12% 是我按 --cm-line-1 观感对齐的档（推断） */
  border-bottom: 1px solid color-mix(in srgb, var(--cm-line-1) 100%, transparent);
}

/* 返回链：稿实测 85×26（install 97）/ 12.5 / 500 / lh 12.5 / padding 0 10 / border 1px */
.marketView .pageHeadBack,
.marketReviewPage .pageHeadBack,
.myconfigsView .pageHeadBack {
  min-height: 26px; padding: 0 10px;
  font-size: 12.5px; font-weight: 500; line-height: 12.5px;
}

/* 标题：稿实测 60×23 / 15 / 600 / lh 22.5；x 相对起点 93 = 85 + 8 gap（由 flex gap 自然得到，不用写） */
.marketView .pageHeadTitle,
.marketReviewPage .pageHeadTitle,
.myconfigsView .pageHeadTitle {
  font-size: 15px; font-weight: 600; line-height: 22.5px;
}

/* 页面纵向 gap：稿 .mc-page gap 10；作用域写，不动 viewBody（见 §10.6） */
.marketView { row-gap: 10px; column-gap: 10px; }
```

**档位提醒**：`12.5px` 与 `22.5px` 若被 `css-scale-guard` 拦，按**既有档位取最近的合法档**并同步 `DESIGN.md` 记来源，**不要为了过守卫取整回旧档**（工兵有先例）。

### 10.4 flex 滚动四条（「收卡高」的全部）

```css
.marketView .marketListCard,
.marketReviewPage .marketListCard {      /* 复核页若有列表卡，同款 */
  display: flex; flex-direction: column;
  min-height: 0;                          /* 关键：不加则列表压不住 */
  padding-bottom: 10px;                   /* 稿实测 */
}
.marketView .marketItemList {
  flex: 1 1 auto;
  min-height: 0;                          /* 关键：必须写 */
  overflow-y: auto;                       /* 稿 .mc-items 就是 overflow:auto */
}
```

**`min-height: 0` 漏了等于没写**：flex 子项的默认最小尺寸是内容高度，只有显式置 0 才允许被压缩。实装后必须专门验「卡高是否真的变成 528」。

### 10.5 验证步骤（每屏照做）

| # | 验什么 | 期望值 | 判据来源 |
| --- | --- | --- | --- |
| 1 | 页头盒 | 562×44，底边 1px | 稿实测 |
| 2 | 卡顶边 y | **136**（现状 74，+62） | §6.5 |
| 3 | 卡高 | **528**（现状 574） | §8 |
| 4 | 卡底边 | **664**（= 槽位高，正好铺满，**不出滚动条**） | §8/§9 |
| 5 | 列表区 | 出现内部滚动（`scrollHeight > clientHeight`，scrollHeight≈376） | 稿 `.mc-items` 实测 |
| 6 | 暗色底边 | 与亮色**不同色**（跟随 token），不是硬编码黑 | 稿 `rgba(255,255,255,.16)` |
| 7 | 返回链宽 | browse/detail/myconfigs **85**，install **97** | 稿实测 |
| 8 | 像素 | 六屏各自 `compare_design` 前后 | — |

### 10.6 一条硬约束

**`viewBody` 的 `row-gap` 不许动。** 它被全站 19 处共用（含 myconfigs 之外的 library / sync / home 等），
稿的 gap 10 只在 market 页面上成立 ⇒ 只能写作用域 `.marketView { row-gap: 10px }`。
`myconfigsView` 的 gap 值本轮**没量**（稿上 myconfigs 的页间距未核），所以 §10.3 里没有给 `.myconfigsView` 的 gap —— 实装 myconfigs 时先量再补，别照抄 10。

---

## 11 补测与两处修正（§10 的收尾）

### 11.1 `myconfigsView` 的 gap：**两侧都是 10，不用改**

| 项 | 稿 | 实现 | 结论 |
| --- | --- | --- | --- |
| 根容器 | `.mc-page` | `viewBody myconfigsView` | — |
| `row-gap` / `column-gap` | **10 / 10** | **10 / 10** | **已一致，不需要任何 gap 声明** |
| padding | 0 | 0 | 同 |

**子块序列对照**：

| 位置 | 稿 | 实现 |
| --- | --- | --- |
| 页头 | `.mc-head` **44** @ y=0 | **无**（`marketView` 根里只有 `segGroup`，`myconfigsView` 首孩子 y=38） |
| 内容区 | `.mc-b` 610 @ y=54（=44+10） | `marketLoginCard` 93 / `marketUploadCard` 50 / `marketMyListCard` 299 |

⇒ myconfigs 与 browse 同构：**只缺页头，不缺 gap**。§10.3 里「`.myconfigsView { row-gap: 10 }`」这条**可以删掉**（它本来就相等，写了也是空转）。

### 11.2 挂载点修正：**2 处，不是 4 处**

实测结构：`MarketPanel` 只有**一个根 div**（`:430`，`subView==='browse'` 时多加 `marketFill`），
`Segmented`、`myconfigsView`、以及 detail 的 `<MarketImportReview>`（`:567`）**都在这个根里**。

| 挂载点 | 覆盖屏 | 返回链 |
| --- | --- | --- |
| `MarketPanel.tsx:430` 根 div 内、`<Segmented>`（:435）之前 | `market-browse` / `market-myconfigs` / `market-detail`（+ 两个 dark）= **5 屏** | 返回产物库（85） |
| `MyConfigsView.tsx:740` 渲染 `<MyConfigsInstall>` 的父层 | `market-install` = **1 屏** | **返回我的配置（97）** |

⇒ **2 处 JSX + 1 个组件**覆盖 6 屏。§10.2 那张 4 行表可以合并成这 2 行（detail 与 myconfigs 都被 MarketPanel 根覆盖）。

### 11.3 detail / install 的共用关系：**同一个组件、不同父层**

| 事实 | 证据 |
| --- | --- |
| detail 与 install **都渲染 `<MarketImportReview>`** | `MarketPanel.tsx:567`、`MyConfigsInstall.tsx:83` |
| install 的父层是 `MyConfigsInstall`，它由 `MyConfigsView.tsx:740` 渲染 | 同上 |
| ⇒ 页头组件只需 `backLabel` + `onBack` **两个 props**，不需要再抽一层 | — |

### 11.4 约定提醒（写给工兵）：**不要推翻 `MarketImportReview.tsx:15` 的约定，但要看清它指哪一层**

- 那条注释写的是「**由父页给出「标题 + 返回列表」页头**」⇒ 指的是**页级面包屑头（稿 `.mc-head`）**，确实该在父层画。
- 但 `MarketImportReview` **内部已经有自己的标题块**：`:265` 的 `wizardStepperRow`（步骤条）+ `:272` 的
  `<SectionTitle title="分析结果" subtitle="<条目名> · 只读解析完成">` —— 它对应稿的 **`sy-head`（步骤标题 + 副标题）**，不是 `.mc-head`。
- ⇒ **父层加 `.mc-head` 不会重复画**：稿上这两块是并存的（面包屑在上、步骤标题在下）。**别把 `SectionTitle` 当成页头删掉，也别把 `.mc-head` 塞进复核组件内部**——那会让 detail 与 install 各画一遍，而且和步骤条抢位置。

---

## 12 改前验收基线表（工兵改完照这张表对照）

### 12.1 六屏当前像素（`compare_design`，main 槽位 562×664）

| 屏 | 当前 | 档位 | 备注 |
| --- | ---: | --- | --- |
| `market-browse` | **25.4%** | 页面态（稿 `data-for` = 0，无多态） | 红块 1 = 560×656 整块列表卡（上移 62px） |
| `market-myconfigs` | **29.5%** | 页面态 | 红块 1 = 560×576 列表卡；红块 2 = 单条 `mc-myitem` |
| `market-detail` | **22.2%** | 页面态 | 红块 1 = 复核滚动区；另有步骤条 5 步 ↔ 4 步、KV 行 ↔ fact 栅格 |
| `market-install` | **12.9%** | 页面态 | 红块 1 = 卡片；另有步骤条 6 步 ↔ 4 步、任务行/进度条缺失 |
| `market-browse-dark` | **98.5%** | 页面态 | **不可作基线**：实现渲染亮色 token，整屏配色不同 |
| `market-detail-dark` | **99.6%** | 页面态 | 同上 |

**深色两屏怎么用**：像素差 **不是 25% 量级的问题，是「整屏亮/暗」**（红块覆盖 562×664 全屏）。
它们的可比数据只有 `style-diff` 的**尺寸/结构行**（browse-dark 267 / detail-dark 369 可信行，见 `night-mc4.md` §1）。
**页头改完后深色两屏的像素仍会是 95%+**，除非先补暗色 `--dsw-*` 快照 —— 别拿它当「改动无效」的证据。

**共同主块**（四屏亮色）：红块 1 都是「整块内容上移 62px」，也就是 **§6 的缺页头**。
detail / install 另外各差一项：**步骤条步数**（5/6 ↔ 4）与**内容形态**（KV 行 ↔ fact 栅格），那两块不在页头批次里。

### 12.2 8 项验收：当前值 → 期望值

| # | 项 | 当前（实测） | 改后期望 | 判据 |
| --- | --- | --- | --- | --- |
| 1 | 页头 | **不存在**（`[class*="pageHead"]` = false） | **562×44**，底边 1px | §6.1 |
| 2 | 卡顶边 y | **74** | **136**（+62） | §6.5 |
| 3 | 卡高 | **574** | **528** | §8 |
| 4 | 卡底边 | **648** | **664**（= 槽位高，正好铺满） | §8/§9 |
| 5 | 是否出滚动条 | 卡片**不出**；列表 `overflow-y: auto` 但 `scrollH 428 = clientH 428`（内容刚好放下，**无内部滚动**） | 列表出现内部滚动：`scrollHeight ≈ 376 > clientHeight ≈ 361` | §8（稿 `.mc-items` 实测 361/376） |
| 6 | 根 `row-gap` | **8**（`marketView`） | **10** | 稿 `.mc-page` gap 10 |
| 7 | 返回链宽度 | **不存在** | browse/detail/myconfigs **85**；install **97** | §7 |
| 8 | 暗色底边色 | 不适用（无页头） | 暗色下与亮色**不同**（走 `--cm-line-1`，稿 `rgba(255,255,255,.16)`） | §7 |

**特别注意第 5 项**：现在列表「没有滚动」是因为它自然高度 428 把所有内容铺开了；改成 flex 滚动后**必须**出现内部滚动
（内容 376 > 可视 361）。**这是判断 `min-height:0` 是否真生效的第二个证据**（第一个是卡高 528）。

### 12.3 一条提醒：`SectionTitle` / 步骤条不要动

`market-detail` 与 `market-install` 内部的 `SectionTitle`（「分析结果」+ 副标题）与 `Stepper`（步骤条）
**对应稿的 `sy-head` 与步骤条，与 `.mc-head` 是并存的两块**。
加页头时**只加上面那一行面包屑**，不要合并、不要替换、不要删除 `SectionTitle`。
另外它们的**步骤条步数**（稿 5 / 6 步 ↔ 实现 4 步）属结构差、**不在页头批次**，别顺手改。
