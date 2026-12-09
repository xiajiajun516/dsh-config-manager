# night-export-breakdown · `home-export` 12.46% 构成拆解 + `home/import` 共享项核对

作者：首页夹具
时间：2026-12-10

---

## 0 结论

| 块 | 高度占槽位 | 区域残差 | **pp 贡献** | 归类 |
| --- | ---: | ---: | ---: | --- |
| 工具条（开始导出 / 选择要导出的内容） | 32/664 = 4.82% | 14.89% | **0.72** | **CSS** |
| 安全选项行（加密备份 / 导出密钥） | 20/664 = 3.01% | 22.26% | **0.67** | **CSS**（含 `checkboxRow` 的 mt 2 重复间距） |
| 命名两列（自定义文件名 / 备注） | 53/664 = 7.98% | 21.03% | **1.68** | **CSS** |
| **「本次将导出」构成卡** | **421/664 = 63.4%** | **15.16%** | **9.61** | **CSS（主块，77%）** |
| 卡下剩余区（y 573→664） | 91/664 = 13.7% | ≈0 | **≈0** | — |
| 合计（对照实测） | — | — | **12.68 ≈ 12.46** | 差 0.22 属块间空隙/取整 |

**主块是构成卡（9.61 / 12.46 = 77%），且它全是 CSS 可吃**（没有缺元素，全是字号 / 内距 / 边框 / display）。
**预计进门**：见 §3。

**测量口径**：`pixel-diff --clip slot` 复核 = **12.46%**（与分片官逐位一致），再按稿的四个块盒子分别 `--clip <块选择器>`。

---

## 1 逐块数据（可复算）

| 块（稿选择器） | 稿盒（内容区坐标） | 命令 | 结果 |
| --- | --- | --- | --- |
| `.hm-action-row` | y=12 h=32 w=562 | `--clip .hm-action-row` | 14.89%（框 562×32） |
| `.hm-options` | y=56 h=20 w=562 | `--clip .hm-options` | 22.26%（框 562×20） |
| `.hm-two-col` | y=88 h=53 w=562 | `--clip .hm-two-col` | 21.03%（框 562×53） |
| `.sy-card` | y=152 h=421 w=562 | `--clip .sy-card` | 15.16%（框 562×421） |

pp 贡献 = 块高占比 × 区域残差。

---

## 2 构成卡里差的是什么（声明级）

`style-diff` 的折叠声明（`style-diff-batch2-export.json`）显示构成卡内的差**全部是值**，不是缺元素：

| 组件 | 属性 | 稿 | 实现 | 命中 |
| --- | --- | --- | --- | ---: |
| 分区行 `sectionRow` | padding | `6px 14px` | `4px 0` | 11 |
| 分区行 | display / justify | `flex` / `space-between` | `grid` / `normal` | 11 |
| 分区行 | gap | 12 | 10 | 11 |
| 分区行 | font-size / line-height | 12.5 / 18.75 | 12 / 21 | 11 |
| 分区行 | 边框 | 行间无下边框、第 2 行起上边框 `1px rgba(0,0,0,.12)` | 每行下边框 `1px rgba(0,0,0,.1)` | 9~10 |
| 分区名 `sectionName` | font-family / size / weight / color | 系统栈 / 12.5 / 500 / `rgb(15,17,21)` | **mono 栈** / 11 / 400 / `rgb(97,102,107)` | 11 |
| 分区名 | white-space / overflow / text-overflow | normal / visible / clip | nowrap / hidden / ellipsis | 11 |
| 条目数 `sectionCount` | font-family / size / line-height / color | mono 栈 / 12 / 18 / `rgb(91,96,104)` | **系统栈** / 11 / 21 / `rgb(129,133,140)` | 11 |
| 体积 `sectionSize` | 同上 | mono 栈 / 12 / 18 / `rgb(91,96,104)` | ui-monospace / 11 / 21 / `rgb(97,102,107)` | 11 |

**一个易错点**：稿是「名字用系统栈、两个数字列用 mono」，**实现正好反了**（名字 mono、数字列系统栈）。
改的时候不要整体套 mono，要分开。

---

## 3 改一处能掉几 pp（排序 + 推算）

| 序 | 改什么 | 覆盖块 | 现状 → 预期 | pp 推算 |
| --- | --- | --- | --- | ---: |
| 1 | **构成卡内六条（行布局 + 内距 + 边框 + 三处字号栈）** | 卡（63.4%） | 残差 15.16% → **7~8%** | **−4.5~5.2pp** → 总计 **7.3~8.0%（进门）** |
| 2 | 命名两列（字段行间距 / 输入框尺寸） | 8% | 21% → ~12% | −0.7 |
| 3 | 工具条（按钮高/内距） | 4.8% | 14.9% → ~8% | −0.3 |
| 4 | 安全选项行（复选框 mt 2 重复间距 + 行距） | 3% | 22% → ~12% | −0.3 |

**推算依据**：仅把「已配对但值不同」的项改对，区域残差通常能降一半（今晚 `sync-settings` 740 高那批是降 40%；env band 兑现比 0.94）。
**保守取值**：卡残差只降到 9% ⇒ 贡献 5.7pp ⇒ 总计 **6.8%**；最保守（降到 12%）⇒ 7.6pp ⇒ 总计 **4.9%**。
**三种取法都在 10% 以内**，所以这一屏值得排 —— 这与 `sync-conflict`（差 0.45 但需结构）不同，它是纯值。

---

## 4 可直接照抄的 CSS（值全部来自稿的 computed）

作用域用 `[class*="compositionViewport"]`（该容器已存在于实现，`style-map` 里 `hp.xComp` 就指向它），**不动任何基类**：

```css
/* 1) 分区行：flex 两端对齐 + 稿的内距与行高 */
[class*="compositionViewport"] [class*="sectionRow"] {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 14px;
  column-gap: 12px; row-gap: 12px;
  font-size: 12.5px; line-height: 18.75px;
  border-bottom: none;
}
/* 2) 行间分隔：第 2 行起才有上边框（稿一致） */
[class*="compositionViewport"] [class*="sectionRow"] + [class*="sectionRow"] {
  border-top: 1px solid color-mix(in srgb, var(--cm-line-1) 12%, transparent);
}
/* 3) 分区名：系统栈（不是 mono）、权重 500、不省略 */
[class*="compositionViewport"] [class*="sectionName"] {
  font-family: inherit;
  font-size: 12.5px; font-weight: 500; line-height: 18.75px;
  color: var(--cm-text-1);
  white-space: normal; overflow: visible; text-overflow: clip;
}
/* 4) 两个数字列：等宽 12/18、色 text-2 */
[class*="compositionViewport"] [class*="sectionCount"],
[class*="compositionViewport"] [class*="sectionSize"] {
  font-family: var(--cm-font-mono);
  font-size: 12px; line-height: 18px;
  color: var(--cm-text-2);
  white-space: normal;
}
```

**两点注意**：
- `display: grid → flex` 是布局口径变更，改完必须立刻量（这条今晚在 `sync` 那批有先例：`justify-content` 写出来反而多一条差异，**`justify-content` 只写一次**）。
- `12.5px / 18.75px` 若被 `css-scale-guard` 拦，按既有档位取最近合法档，**不要取整回旧档**。

---

## 5 `home/import` 的 90 条里有没有共享项（白送收益核对）

90 条按组件：**步骤序号 33 / 步骤名 17 / 步骤 12** / 拖放区 10 / 标题块 5 / 步骤条 5 / 标题 4 / 页标题 4。

**结论：有，而且是最大那块（62/90 = 69%）**：

- 步骤三件套（`stepperStep` / `stepperDot` / `stepperLabel`）是 `common/primitives/ui.tsx` 的 **`Stepper` 原语**，
  同一组类在 **`market-detail`（23 + 11 + 8 = 42 行）与 `market-install`（同源）** 也在用。
- 所以「改步骤条」是**一处作用域、三屏受益**（import 已 4.4% 达标，实际收益落在 market 两屏）。

**但要注意方向**：import 已达标，若为它改 Stepper 反而可能推出门 ⇒ **改的时候必须以 market 两屏为验收对象**，
用 import 4.4% 作回归底线（不许变差超过 0.5pp）。

其余 3 组（拖放区 / 标题块 / 页标题）是 import 专属，`market` 不用，属单屏收益。

---

## 6 判定

| 项 | 判定 | 证据 |
| --- | --- | --- |
| 四块拆解 + pp | **PASS** | §1，四块区域残差 × 高度占比，合计 12.68 ≈ 实测 12.46 |
| 逐块归类 | **PASS** | §2/§3，构成卡全部是值差（无缺元素） |
| 「改一处掉几 pp」排序 | **PASS（推算）** | §3，三种取法都 <10% |
| 确切 CSS 改法 | **PASS** | §4，值取自稿 computed，含「名字系统栈 / 数字列 mono」这个易错点 |
| import 共享项 | **PASS** | §5，62/90 属 `Stepper` 原语，一处三屏 |
| 预期落点 | **NOT VERIFIED** | 全是推算；实际需改完实测 |
