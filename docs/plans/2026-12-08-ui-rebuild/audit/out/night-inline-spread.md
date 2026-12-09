# 乙类铺开预测表（实测分类 + 总账）

- 只读取证；基线 `HEAD 3c531164`（band CSS 落盘后）
- 方法：打开每屏稿，找 `dialog/modal/drawer/veil/scrim` 类元素，判两件事 —— **① 有没有全窗遮罩（≥1200 宽或 ≥780 高）；② 弹窗是否在 1280 窗里居中（`x ≈ (1280−w)/2`，容差 4px）**
- 判据说明：稿写的是 `position:fixed; left:50%; transform:translateX(-50%)`，所以「居中于 1280」+「全窗遮罩」= **稿本身是模态**；映到 562 槽位会出画（见口径表陷阱 1b）

---

## 0. 结论先行：**`inline` 的铺开面只剩 1 屏**

| 类 | 屏数 | 屏 | `inline` |
| --- | ---: | --- | --- |
| **甲：两边都是模态** | **11** | sync 4（settings/autosync/channel-config/push-preview）+ **library 5**（restore/consult/inspect/delete/pull）+ **about-release-notes** + **activity-cancel** | **无用**（会把它推离稿）。真正要改的是**按屏宽高** |
| **乙：稿纯页 / 实现模态** | 2 | `env-rollback`、`env-rollback-preview` | **已做**（−36.86 / −33.37pp） |
| **丙：稿页内抽屉 / 实现居中弹窗** | 1 | `env-profile-drawer` | 有用，但**要重排内容** |
| **丁：两边都没弹窗** | 1 | `env-incident-drawer` | **无意义** |

> **台账里「library 5 屏 = Portal 模态 ↔ 页内区块」这条要改**：实测稿的五屏**都有 `.sy-veil` 全窗遮罩 + 居中弹窗**（`x` 分别是 380/380/380/430/410，全部等于 `(1280−w)/2`）。它们和 sync 同族，属甲类。

---

## 1. 逐屏表（七行 → 实际 11 屏）

| 屏 | 类 | 稿的容器（实测） | 实现 | `inline` | 预测收益 |
| --- | --- | --- | --- | --- | --- |
| `env-rollback` | 乙 | **无任何弹窗**（纯 `ev-shell` + 卡片 542） | 514×400 + 全屏 mask | **已用** | **已兑现 −36.86pp** → 15.90%（`.ev-body`） |
| `env-rollback-preview` | 乙 | 同上 | 同族 | **已用** | **已兑现 −33.37pp** → 22.01% |
| `env-profile-drawer` | **丙** | `.p-drawerwrap` 542×530 @(10,84) + `.p-drawer` **340×530 右对齐**，**无全屏遮罩** | 514×583 居中 + 全屏 mask | 有用 | **推算 ≈28%**（42.66 − 14.9），**仍不进门** |
| `env-incident-drawer` | **丁** | `p-drawerwrap` 542×466 有、**`.p-drawer` 本体缺失** | **既无 dialog 也无 mask** | **无意义** | — |
| `about-release-notes` | **甲**（改判） | `.tp-veil` fixed **1280×800** + `.tp-dialog` **522×497 @ x=379（居中）** | 全屏 mask + 居中弹窗 | 无用 | 按屏高度，见 §3 |
| `activity-cancel` | **甲**（改判） | 同上，`.tp-dialog` **522×375 @ x=379** | 同上 | 无用 | 同上 |
| `library-restore` | **甲** | `.sy-veil` 1280×800 + `.sy-dialog.lb-dlg` **520×692 @ x=380** | 522×532 + mask | 无用 | 高度差 **160px** |
| `library-consult` | **甲** | 同上 **520×516** | 522×595 | 无用 | 高度差 **+79px** |
| `library-inspect` | **甲** | 同上 **520×588** | 522×595 | 无用 | 差 7px（**可能本来就接近门**） |
| `library-delete` | **甲** | **420×184** | 422×199 | 无用 | 差 15px |
| `library-pull` | **甲** | **460×219** | 462×191 | 无用 | 差 28px |
| `sync-settings` / `autosync` / `channel-config` / `push-preview` | **甲** | 520×740 / 520×519 / 520×470 / 520×341 | 同一 `.dialogSync` | 无用 | settings 已用**按屏高度**兑现 **−13.5pp** |

---

## 2. 丙类：要重排哪些块（`env-profile-drawer`）

稿的抽屉内宽 **306**（`p-drawer` 340 − padding），而实现正文按 **514 − 内距 ≈ 482** 排。**这正是「按稿盒子摆反而 −3.6pp」的原因**：容器换了、内容没换，长标签与值在 306 里换行，反而更差。

要重排的三类块：

| 块 | 现状（482 宽排） | 抽屉内（306 宽）要改成 |
| --- | --- | --- |
| 头部一行（名称 + 关闭） | 一行放得下 | 名称可能换行，需 `min-width:0` + `text-overflow` |
| 表单/事实行（label + value） | 左右两列 | 改**上下两行**（label 在上、value 在下），否则 value 被压到 20px |
| 动作行（`p-drawer-acts` 306×24 @ y=575） | 底部右对齐 | 可沿用，但按钮可能要缩 `size="sm"` |

⇒ **丙类不是「传一个 prop」的活**，是「inline + 三类块重排」。成本比乙类高一档，收益推算只到 ~28%（**仍不进门**）。

---

## 3. 甲类 11 屏：真正该铺开的是「按屏宽高」

甲类的共同点：**两边都是模态**，差在**宽/高**（稿每个屏尺寸都不同，实现共用一个类）。这与 `sync-settings` 的兑现同型 —— 工兵给它加 `.dialogSyncSettings{min-height:740px}`，**单批 −13.5pp**。

**改造面（纯 CSS，不动原语、不动 tsx）**：每屏一个尺寸类（`dialogLibraryRestore{height:692px}` 之类），共 **11 处 CSS**；若把「宽度同类」的合并，实际约 **6–8 条规则**。

**明天铺开预计**：
- 高度差大的先做：`library-restore`（160px）、`sync-push-preview`（537 vs 341）、`sync-settings`（已做）、`library-consult`（79px）
- 差得小的可能本来就接近门：`library-inspect`（7px）、`library-delete`（15px）、`library-pull`（28px）、`activity-cancel`（375 vs ?）、`about-release-notes`（497 vs ?）

---

## 4. 总账（可决策）

| 问 | 答 |
| --- | --- |
| 明天全铺 `inline`，几屏能进门？ | **0 屏**。乙类 2 屏已做完，仍在 15.90 / 22.01（剩余是内容差，工兵已拆：**50% 是文字参数**）；丙类推算 ~28%；丁类无效；甲类 11 屏 `inline` 会**推离稿**。 |
| `inline` 总改几处？ | 已完成 **1 处原语 + 2 行传参**；再铺只剩 **1 屏（丙）**，且需 3 类块重排。 |
| 该铺的是什么？ | **甲类 11 屏的「按屏宽高」**：纯 CSS、约 6–8 条规则、已验证同法（settings −13.5pp）。 |
| 甲类哪些最可能先进门？ | 高度差最小的三屏：`library-inspect`（7px）、`library-delete`（15px）、`library-pull`（28px）——**先量这三屏的当前像素**，若已在 12–15%，一条高度规则就可能推过去。 |
| 丁类怎么办？ | 补 `.p-drawer` 容器 + 背板（结构缺），与 `inline` 无关。 |

---

## 5. 判定

| 项 | 判定 |
| --- | --- |
| 七屏分类（含 library 5 拆开共 11 屏） | **PASS**：全部 DOM 实测（veil 全窗 + `x≈(1280−w)/2` 居中判据） |
| `about-release-notes` / `activity-cancel` 的甲类判定 | **PASS**：`.tp-veil` fixed 1280×800 + `.tp-dialog` x=379（= (1280−522)/2） |
| library 5 屏改判（甲，非「页内区块」） | **PASS**：`.sy-veil` 全窗 + 五个弹窗 x 全部等于 `(1280−w)/2` |
| 丙类重排清单 | **PASS**（三类块 + 为什么 −3.6pp） |
| 丁类理由 | **PASS**（稿缺 `.p-drawer`，实现也无 dialog/mask） |
| 预测收益 | **NOT VERIFIED**：丙类 ~28%、甲类各屏均未实测；`inline` 不再铺开 |
