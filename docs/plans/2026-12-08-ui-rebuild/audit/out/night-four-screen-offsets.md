# 四屏「错位清单」：workdir / conflict / export / confirm

> 2026-12-10 夜间批。纯测量 + 注入诊断，**未改源文件、未改 CSS**。
> 方法：`tree-probe` 两侧逐层比块顶/块高 → 对候选改动逐个 `--inject` 量「改一处能消几 pp」。

## 0 四屏基线（同一次构建，`--settle 1600`，整槽位）

| 屏 | blank（画白） | 当前 cur | gap |
| --- | ---: | ---: | ---: |
| `sync-workdir` | 9.30 | **10.42** | 0.42 |
| `sync-conflict` | 5.88 | **10.45** | 0.45 |
| `export` | 7.77 | **11.73** | 1.73 |
| `sync-confirm` | 8.37 | **12.86** | 2.86 |

## 1 `sync-conflict`：两处最便宜的错位只值 0.49，**4pp 是分散的**

| 候选改动 | 消多少 | 性质 |
| --- | ---: | --- |
| 藏 `wizardStepperRow`（25 高，稿没有） | −0.10 | 需 tsx（进度条是产品件） |
| 去 TaskPanel 外壳（`taskHead` 45 + `taskBody` pad 12/16） | **−0.39** | 口径差（见 §4） |
| 二者叠加（外壳口径下的真值） | 10.06 | — |

**结构对照**：稿 = `sy-head` 49.5 @10 + `sy-conf3` **484.8** @71.5 + `sy-acts` 53 @568；
实现 = `blockStack` **693** @35 + `resultFooter` 39 @748。
⇒ 稿是「头 + 一块 485 的三方对比 + 底条」，实现是「一个 693 的堆叠 + 底条」。
**「需三卡结构」的定性维持**：净损 4.57pp 不是一两处偏位，而是整块布局不同；
但**注意它当前只差 0.45pp**——因为稿的墨稀（blank 5.88），所以「什么都不改也能到 10.45」。

## 2 `sync-workdir`：gap 小是**稿的墨稀**，不是结构接近

| 候选改动 | 消多少 | 性质 |
| --- | ---: | --- |
| 藏掉稿没有的 6 块（`actionRow` / `factGrid` / `syncChannelBody` / `addChannelCard` / `v2Card` / `errorBanner`） | **−4.62（10.42 → 5.80）** | 不可用：等于删功能 |

**结构对照**：稿 = `sy-head` 49.5 + 一张 **285** 高的 `sy-card`，总高 **356.5**（不填满视口）；
实现 = `headRow` 57.5 + `actionRow` 32 + `factGrid` 94 + `card` **26** + `collapse` **430** + `addChannelCard` 47 + `errorBanner` 56 + `v2Card` 36.5，**总高 805（溢出视口）**。
⇒ 完全不同的两个页面。gap 0.42 是**墨稀的副产品**（blank 9.30），不是「差一点点」。

**顺带发现夹具缺陷**：`sync-workdir.html` 渲染出 `errorBanner`「操作失败 **Cannot read properties**」——
mock 数据缺字段导致运行时异常，这条 banner 本身就是「画错的墨」，且不属于产品行为。**建议记夹具 P0**（不是本轮能修的）。

## 3 `export`：唯一一条**干净可吃的 CSS**（−0.81pp）

| 候选改动 | 消多少 | 性质 |
| --- | ---: | --- |
| **`viewBody` 补 `padding-top: 12`**（稿 `hm-page` pad `12 12`） | **−0.81（11.73 → 10.92）** | **CSS 可吃**（需先定作用域，见下） |
| 藏 `secretFields`（自定义文件名/备注，106 高） | −1.14（→ 10.59） | 需 tsx/产品（稿里没这块？待核） |

**结构对照**：稿 = `hm-page` pad 12 + `hm-b` **640** @12；
实现 = `actionRow` 28 @**0** + `noticeSlot` @38 + `optionsRow` 21 @48 + `secretFields` 106 @85 + `card` 445 @201。
⇒ 实现**顶部没有 12 内距**，整块内容比稿高 12px（这就是 −0.81 的来源，且是第一处「整块偏位」）。

**作用域问题**：export 的根只有 `viewBody`（没有像 `marketView` / `syncPage` 那样的页级类），
直接写 `.viewBody{padding-top:12}` 会波及全部页面 ⇒ 需要先加页级作用域（tsx 一行或 `:has()`）。**本轮未落地。**

## 4 一条影响判据口径的发现：confirm / conflict 的实现套了 **TaskPanel 外壳**

两屏的 impl DOM 都是：

```
section.taskPanel (562×664)
  header.taskHead  562×45           ← 「← 返回同步 从远端合并到本机」
  div.taskBody     562×619  pad 12/16   ← 内容实际宽 530、起点 y=57
```

而**稿只画了 body**（`div.sy` / `div.sy-conf` 从 y=0 起、宽 562）。
⇒ 与 env 的 `.ev-nav + .ev-status = 11.14pp` **同型**：稿把外壳画进了槽位，产品里外壳由 TaskShell 渲染。
**这两屏的读数被外壳抬高**：去掉后 conflict **10.45 → 10.06**、confirm **12.86 → 12.45**（各 −0.4pp）。
⇒ **口径建议**：这两屏的「实现差」应在 `taskBody` 区域量（像 env 用 `.ev-body`），否则 0.4pp 永远算在实现头上。

## 5 结论：四屏排序（按「改一处的性价比」）

| 屏 | 最便宜的一处 | 消多少 | 标签 |
| --- | --- | ---: | --- |
| **`export`** | `padding-top: 12` | **−0.81** | ✅ CSS 可吃（差作用域） |
| `sync-conflict` | 去 TaskPanel 外壳（口径） | −0.39 | ⚖️ 口径差，非实现差 |
| `sync-confirm` | 同上 | −0.41 | ⚖️ 口径差，非实现差 |
| `sync-workdir` | 无（要删 6 块才 −4.62） | 0 | ❌ 需 tsx/改稿 |

**一句话**：**只有 `export` 有一处干净的 CSS 可吃（补 12 内距，−0.81pp，之后 10.92 仍差 0.92）**；
`conflict` / `confirm` 差的 0.4pp 是**外壳口径**不是实现，`workdir` 的小 gap 是**稿墨稀的假象**。
「I 型 11 屏画白就能过门」这个结论**只说明它们有可能，不说明它们接近** —— 这条要写进台账。
