# night-stepper · market 两屏 `Stepper` 作用域规格（只出规格，不改代码）

作者：首页夹具
时间：2026-12-10

---

## 0 结论先说（含一条与预期相反的判断）

| 项 | 结论 |
| --- | --- |
| 作用域写法 | 可行，**7 条作用域规则**覆盖 dot / label / connector / step 间距 + 三态色 |
| 62 条「步骤」类差异 | **全部是值差**（无缺元素）；缺步骤（detail 5↔4、install 6↔4）是**另一批**，不在 CSS |
| 三屏基线 | `market-detail` **22.2%** / `market-install` **12.9%** / `home/import` **4.4%**（回归底线） |
| **`market-install` 能否进门** | **不能。** Stepper 整条带只有 21px（占槽位 **3.16%**），即使全对齐最多收 ≈1.9pp、现实 ≤1pp ⇒ 12.9 → **≥11.9%**，仍差 1.9pp 以上 |

**所以这个批次的定位是**：三屏共同受益的**低风险小收益**（≈0.5~1pp × 3 屏），不是「让 market-install 进门」的手段。
`market-install` 的门还在别处（步骤条**步数** 6↔4 的结构差 + 内容形态），别把希望压在这批上。

---

## 1 `Stepper` 原语在哪、类名是什么

`src/client/common/primitives/ui.tsx`：

```tsx
export function Stepper({ steps, ariaLabel }) {
  return (
    <div className={css.stepper} role=…>
      <span className={css.stepperStep} data-state={step.state}>      // done | current | todo
        <span className={css.stepperDot} data-state={step.state} aria-hidden="true">{done ? '✓' : i+1}</span>
        <span className={css.stepperLabel}>{step.label}</span>
        {i < steps.length - 1 && <span className={css.stepperConnector} aria-hidden="true" />}
      </span>
    </div>
  )
}
```

- 三态通过 **`data-state="done" | "current" | "todo"`** 暴露（dot 与 step 都带）⇒ 作用域里可以直接按态写，**不需要改 tsx**。
- market 两屏的根：`MarketImportReview` 的 **`[class*="marketReviewPage"]`**（detail 与 install 共用同一个组件）。
- import 的根是 `viewBody`（与全站共用）⇒ **只用 `marketReviewPage` 作用域，import 天然不受影响**（正好符合「import 只当回归底线」）。

**选择器用属性前缀，不用类名**（CSS Modules 哈希，字面类名匹配不到）：

```css
[class*="marketReviewPage"] [class*="stepperStep"] { … }
[class*="marketReviewPage"] [class*="stepperDot"] { … }
[class*="marketReviewPage"] [class*="stepperDot"][data-state="current"] { … }
[class*="marketReviewPage"] [class*="stepperLabel"] { … }
[class*="marketReviewPage"] [class*="stepperConnector"] { … }
```

---

## 2 两侧实测对照（同一脚本，2026-12-10）

| 项 | 稿（`.hm-wire-*`） | 实现（`stepper*`） | 差 | 性质 |
| --- | --- | --- | --- | --- |
| step（单个步骤盒） | h **20**，gap **6** | h **21**，gap **4** | 高 1 / gap 2 | 值 |
| dot 尺寸 | **20×20** | **19×19** | 1px | 值 |
| dot 字号 / 字重 | **12 / 600** | **11 / 700** | 值 | 值 |
| dot 行高 | **18** | **21** | 3px | 值 |
| dot 圆角 | 50% | 50% | 同 | — |
| dot `current` 底色 | **深色 `--dsh-btn`**（实测 `rgb(15,17,21)`） | **品牌蓝** `rgb(61,110,213)` | **色差** | 值 |
| dot `done` 底色 | `--sy-ok-soft` + 色 `--sy-ok` | （未对齐） | 值 | 值 |
| label 字号 / 行高 | **12.5 / 18.75** | **11 / 21** | 值 | 值 |
| label 权重 | 默认 400；`.is-on` 时 **600** | 恒 600 | 值 | 值 |
| connector 高 / 色 | **1px** / `--dsh-line`（实测 `rgba(0,0,0,.12)`） | **2px** / `rgba(0,0,0,.1)` | 值 | 值 |

**稿的三态（`home-ui.css:313-317` 原文）**：
- 默认（todo）：`.hm-wire-n` 透明底 + muted 字
- `.is-on`（current）：`.hm-wire-n` = `var(--dsh-btn)` 底 + `--dsh-btn-fg` 字；`.hm-wire-t` = `--dsh-fg` + **weight 600**
- `.is-done`：`.hm-wire-n` = `var(--sy-ok-soft)` 底 + `--sy-ok` 字；`.hm-wire-t` = `--dsh-fg`

---

## 3 可直接照抄的作用域 CSS（值全部稿实测）

```css
/* 1) 步骤盒间距 4 → 6（稿 .hm-wire-step gap 6） */
[class*="marketReviewPage"] [class*="stepperStep"] { column-gap: 6px; row-gap: 6px; }

/* 2) 圆点尺寸与字号：19→20 / 11→12 / 700→600 / lh 21→18 */
[class*="marketReviewPage"] [class*="stepperDot"] {
  width: 20px; height: 20px; min-width: 20px;
  font-size: 12px; font-weight: 600; line-height: 18px;
  border-radius: 50%;
}

/* 3) 三态底色（稿：todo 透明 / current 深色 / done ok-soft） */
[class*="marketReviewPage"] [class*="stepperDot"][data-state="todo"] {
  background: transparent;
  color: var(--cm-text-2);
}
[class*="marketReviewPage"] [class*="stepperDot"][data-state="current"] {
  background: var(--cm-text-1);        /* 稿 --dsh-btn 实测 rgb(15,17,21) —— 语义走「主实心」token */
  color: var(--cm-surface-1);
}
[class*="marketReviewPage"] [class*="stepperDot"][data-state="done"] {
  background: color-mix(in srgb, var(--cm-lib-ok) 12%, transparent);   /* 稿 --sy-ok-soft */
  color: var(--cm-lib-ok);
}

/* 4) 文字：12.5 / 18.75；current 时 600 */
[class*="marketReviewPage"] [class*="stepperLabel"] {
  font-size: 12.5px; line-height: 18.75px; font-weight: 400;
  color: var(--cm-text-2); white-space: nowrap;
}
[class*="marketReviewPage"] [class*="stepperStep"][data-state="current"] [class*="stepperLabel"] {
  font-weight: 600; color: var(--cm-text-1);
}
[class*="marketReviewPage"] [class*="stepperStep"][data-state="done"] [class*="stepperLabel"] {
  color: var(--cm-text-1);
}

/* 5) 连接线：2px→1px，色 .1→.12 */
[class*="marketReviewPage"] [class*="stepperConnector"] {
  height: 1px; min-height: 1px;
  background: color-mix(in srgb, var(--cm-line-1) 100%, transparent);
}
```

**三处要注意**：
1. **`current` 的底色是「深色实心」不是品牌蓝** —— 实现现在是 `rgb(61,110,213)`，稿是 `rgb(15,17,21)`。找不到等价 token 时按 DESIGN.md 记一次来源，**不要直接写 `rgb(15,17,21)`**（token 守卫会拦）。
2. `12.5px / 18.75px` 若被 `css-scale-guard` 拦，取最近合法档并记来源，**不要取整回旧档**。
3. `[class*="stepperDot"]` 前缀安全（只有 `stepperDot` 匹配）；但 `[class*="stepper"]` 会同时命中 Step/Dot/Label/Connector，**别用裸 `stepper`**。

---

## 4 62 条里多少是值差、多少是结构差

| 组 | 条数 | 性质 | 说明 |
| --- | ---: | --- | --- |
| 步骤序号（dot） | **33** | **值差** | 尺寸 2 + 字号/字重/行高 3 + 三态色 1×2 |
| 步骤名（label） | **17** | **值差** | 字号/行高/权重/色 |
| 步骤（step） | **12** | **值差** | gap、行高 |
| **合计值差** | **62** | — | 全部可由 §3 覆盖 |
| 缺步骤（detail 5↔4、install 6↔4） | **不在 62 内** | **结构差** | 稿多画 1~2 步，要改 tsx 的 `steps` 数组，**不属这批** |

---

## 5 收益推算（含「market-install 进不了门」的依据）

- 步骤条整条带高 **21px**，占槽位 **21/664 = 3.16%**。
- 即使整条全部对齐（100% 匹配），最多收 **3.16pp**；按今晚兑现比（0.3~0.94）的现实区间，**实际 1~2pp**。
- 但步骤条**只有中间几个字符位置不同**（圆点 1~2px、字号 1.5px），不是整条错位 ⇒ **现实落点 0.5~1pp**。

| 屏 | 现在 | 改后（推算） | 是否进门 |
| --- | ---: | ---: | --- |
| `home/import` | 4.4% | 4.3~4.4%（本就达标） | 已达标，作回归底线（**不许差 >0.5pp**） |
| `market-detail` | 22.2% | 21.4~21.7% | 仍远，**主块是步骤数 5↔4 + 内容形态** |
| `market-install` | **12.9%** | **12.0~12.4%** | **仍不进（差 2.0~2.4pp）** |

**结论**：这批值得做（三屏共享、零结构风险、纯值），但**不构成任何一屏的进门路径**。`market-install` 的门在：步数 6↔4（结构）+ 任务行/进度条缺失（结构），不是 Stepper 的字号。

---

## 6 判定

| 项 | 判定 | 证据 |
| --- | --- | --- |
| 作用域写法 | **PASS** | §1，原语源码 + `data-state` 三态 + 属性前缀选择器 |
| 三屏基线 | **PASS** | 22.2 / 12.9 / 4.4（前两屏本轮 `compare_design` 亲测，import 沿用 sweep） |
| 值差 / 结构差分栏 | **PASS** | §4，62 条全是值差；缺步骤另属结构 |
| `market-install` 能否进门 | **PASS（结论：不能）** | §5，21px 带只占 3.16%，现实 0.5~1pp |
| 改后真实像素 | **NOT VERIFIED** | 本轮只出规格，未改 CSS |
