# sync-push-preview 夹具侧修复（banner kind + 映射配对）

- 基线 `HEAD 53c35fe3`；本轮没碰 `*.module.css`、没碰 `src/**`、`.tmp/design/**` 只读
- 触发：工兵判定那 105 条「不该写 CSS」，两条证据分别在夹具侧与映射侧

---

## 0. 三条结论

1. **`banner` 34 条 = kind 错配，已修**：稿画的是一条 `sy-alert-warn`，而实现只有在 `encrypted` / `credentialsIncluded` / 引擎告警 / 体积超限 时才渲染 `[data-kind="warn"]` 的 Banner。夹具原来喂 `encrypted:false` ⇒ 稿的 warn 带去比实现的 info 带，34 行全是 kind 错配。喂 `encrypted:true` 后 warn↔warn 1:1。
2. **`reportList li` 32 条不是「配对错位」，工兵的 `.reportItem` 假设对本组件不成立**：DOM 实测本屏 `[class*="reportItem"]` = **0**，`[class*="reportList"] li` = 3，且三个 `li` 的 `className` 都是**空串**。`.reportItem`（`config-manager.module.css:8540`）属别的报告列表，不在 `PushPreviewCard` 里。所以 `pp.item` 已**还原**为 `[class*="reportList"] li`——它指向真实元素，那 32 行是 `li` 的 `display:list-item` ↔ 稿 `.sy-item` 的 `flex` 的**真实样式差**，属实现/CSS 侧，不该在映射里藏掉。
3. **稿的弹窗屏「底页」是空白**：`sync-push-preview.html` 的 main 槽位只有 `.sy-veil` + `.sy-dialog`，没有底页内容；而夹具渲染的是**完整 SyncPanel**，透过半透明 `dialogMask` 露出「采纳远端历史 / 重新克隆工作副本 / 路径 / origin」。这几块（附图红块 2/3/5）是**稿的省略**造成的，不是实现差。**同类问题影响所有弹窗屏**（settings / channel-config / autosync / restore / push-preview），已写进口径表 §5.5 陷阱 3。

---

## 1. 改了什么

| 文件 | 改动 | 依据 |
| --- | --- | --- |
| `harness/sync-page-screens.tsx` | `pushPreview.encrypted: false → true`（附注释说明只是让**同一种带子**能对上） | 稿 1 条 warn 带；实现只有这两类字段会渲染 warn Banner（`PushPreviewCard.tsx:64-65`） |
| `audit/style-map.json` | `pp.alert` 的 impl：`[class*="banner"]` → `[class*="banner"][data-kind="warn"]`（1 行） | `Banner` 把 kind 写成 **`data-kind` 属性**，不是类名（`ui.tsx:269`） |
| 已还原 | `pp.item` 保持 `[class*="reportList"] li` | DOM 实测 `.reportItem` = 0（见 §0.2） |

映射改动 **1 行**（`git diff --cached` 核过：1 insertion / 1 deletion，无他人在内）。

---

## 2. 前后数字

### 2.1 style-diff（「改」条数）

| 状态 | 改 | 缺 | 说明 |
| --- | ---: | ---: | --- |
| 原夹具（`encrypted:false`）+ 旧映射 | 105 | 0 | `pp.alert` 34 行是 warn↔info 的 kind 错配 |
| 未喂 warn + 新映射（warn 匹配不到） | **87** | **1** | `pp.alert` 直接 0 命中记「缺」——**条数掉了，但那是把 18 条真差藏进一个「缺」里** |
| 喂 warn + 新映射（最终） | **105** | **0** | `pp.alert` 34 → **18**（真差），`pp.item` 32（真差），`缺` 归零 |

⇒ **「改」没降，但质量变了**：18 条从「一个缺」变成「逐条真差」。这正是工兵今晚撞两次的那件事的反面 —— **条数上升也可能是变好**。

最终按条目：`pp.alert` 18 / `pp.item` 32 / `sync-alert` 17（全局条目仍在，重复计数见 §3）/ `pp.list` 11 / `pp.hint` 7 / `pp.field` 5 / 弹窗骨架 9。

### 2.2 compare_design（像素）

| 状态 | 差异 |
| --- | ---: |
| 未喂 warn（`encrypted:false`，无底页遮挡差异以外不变） | **47.0%** |
| 喂 warn（最终） | **45.6%** |

**−1.4pp**，方向与 style-diff 相反（条数升、像素降）—— 因为条数说的是「配对上的元素差多少条」，像素说的是「整屏差多少」。

> ⚠ 该屏**此前从未量过像素**（工兵：`push-preview` 的 compare_design 未量）。所以 47.0% 不是「上一版」，是本次补测的对照值（同一天、同 HEAD、只差一个 `encrypted` 布尔）。

---

## 3. 仍未解决（不藏）

| 项 | 现状 | 归属 |
| --- | --- | --- |
| 全局 `sync-alert` 与我的 `pp.alert` **重复计数**（17 行） | 全局条目无 `only`，对 3 个 impl banner 全匹配 → 与设计 1 条比出「多」 | 映射结构问题：要改全局条目才能消，属共享条目，需裁定 |
| `pp.item` 32 行 | `li` 无类名、样式靠 `ul` 继承，`display:list-item` ↔ 稿 `flex` | **实现/CSS 侧**真差；但 `reportList` 是共享类，改它要作用域化（与 banner/reportList 批同一手法） |
| 底页差异（约 16% 面积） | 稿画的是空遮罩，实现是整页 | **稿缺陷/口径差**，不派给工兵 |

---

## 4. 判定

| 项 | 判定 | 依据 |
| --- | --- | --- |
| banner 进 warn 态 | **PASS** | DOM 实测 `[data-kind]` = info/info/**warn**；`pp.alert` 0 缺→1:1 |
| 映射指向真实元素 | **PASS** | `.reportItem` = 0、`reportList li` = 3、`li.className` 为空（推翻 `reportItem` 假设） |
| 「改」前后对比 | **PASS** | 105 / 87(缺1) / 105(缺0) 三态实测 |
| 像素前后对比 | **PASS** | 47.0% → **45.6%**（同 HEAD，只差 `encrypted`） |
| 工兵「`.reportItem` 配对错位」的假设 | **FAIL（不成立）** | 该屏 DOM 里该类为 0 |
| 重复计数与底页差异 | **NOT VERIFIED（未修）** | 都需动共享条目或改实现，不在本轮范围 |
