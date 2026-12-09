# 状态盘点：一屏的真实工作量 = 屏数 × 可见状态数（2026-12-09）

> **这条改变了工期估计的口径。** 之前按「57 屏」估，实测 **57 屏 = 206 个夹具**（3.6 倍）。
> 起因：`sync-channel-config` 补完第三套映射后只有 13 行 / 6 改，而 `sync-settings` 有 157 行 / 152 改。
> 查下去发现稿把 **6 种通道态写在同一个 DOM**（`data-for` + `display:none`），`:visible` 过滤后默认态只露少数。
> 硬证据：`sy-input` 稿 18 个 ↔ 实现 `input` 18 个（**1:1 对上**）——映射是对的，可见的少。

## 0 口径（可复现）

对 `.tmp/design/` 下 6 个空间（**排除 `.backup-*`**）、每份 `.html`（**排除 `_shell` / `index`**）扫两处：

| 字段 | 取法 |
| --- | --- |
| `<meta name="dsh-states" content="k1:描述, k2:描述">` | 逗号分隔，取 `k` 的个数 |
| `data-for="a b"` | 空格分隔 = **该元素在这些状态下可见**，取唯一 token 集合 |
| **状态数** | `max(meta 个数, data-for token 数, 1)` —— 单态屏两者都不写，算 1；DOM 更细时以 DOM 为准 |

复现脚本：`.tmp/stage5/state-inventory2.mjs`（纯只读）。原始结果：`.tmp/stage5/state-inventory.json`。

**校准**：本表算出 `sync-page = 46`，与手工盘点的 46（main 8 / settings 5 / restore 5 / channel-config 6 /
v2-tasks 6 / confirm 3 / conflict 3 / workdir 3 / autosync 3 / 其余单态 4）**逐项吻合**。

## 1 汇总（六空间）

| 空间 | 屏数 | 状态数 = 1 | 状态数 > 1 | **夹具总量** |
| --- | ---: | ---: | ---: | ---: |
| `home-page` | 7 | 0 | 7 | **36** |
| `market-chat` | 12 | 0 | 12 | **66** |
| `sync-page` | 13 | 4 | 9 | **46** |
| `three-pages` | 7 | 1 | 6 | **25** |
| `library-page` | 6 | 0 | 6 | **20** |
| `environment-page` | 12 | 11 | 1 | **13** |
| **合计** | **57** | **16** | **41** | **206** |

**夹具总量 206 = 57 屏的 3.6 倍。**

按空间排序（工作量）：market-chat 66 > sync 46 > home 36 > three-pages 25 > library 20 > environment 13。

## 2 状态黑洞 top 8（这些是夹具黑洞）

| 状态数 | 屏 |
| ---: | --- |
| 9 | `home-page/home.html` |
| 8 | `library-page/library.html` |
| 8 | `market-chat/market-detail.html` |
| 8 | `market-chat/market-detail-dark.html` |
| 8 | `sync-page/sync-main.html` |
| 7 | `home-page/export.html` |
| 7 | `market-chat/market-myconfigs.html` |
| 6 | `home-page/import.html` |

**这四个 8–9 态的屏占 33 个夹具**（16% 的屏、16% 的夹具量）。若要裁，先看它们内部的态是否结构不同。

## 3 `data-for` 与 `dsh-states` 不一致（4 处，都在稿侧）

| 屏 | 不一致 | 影响 |
| --- | --- | --- |
| `environment-page/env-cleanup.html` | meta 声明 `confirm` / `done` 两态，但**全页没有一个 `data-for`** | 稿声明了却没接上，实际只能靠交互复现（`env-cleanup` 的夹具就是靠"替用户点一下"打开的） |
| `three-pages/about-release-notes.html` | meta 只写 1 态，DOM 用了 4 态（`loading` / `error` / `available` / `upToDate`） | **按 meta 会少算 3 态**；本表已按 DOM 取 4 |
| `three-pages/about-update.html` | 同上（`loading` / `error` / `upToDate`） | 少算 3 |
| `three-pages/activity-cancel.html` | 同上（`attention` / `empty` / `error`） | 少算 3 |

**结论：`dsh-states` 不能单独作为口径**，必须与 `data-for` 取大值。这三屏如果按 meta 算，`three-pages` 的夹具量会少算 9 个（25 → 16）。

## 4 `environment-page` 的特殊口径

12 份稿里 **10 份完全没有 `dsh-states` 与 `data-for`** —— 它用「一屏一文件」表达状态
（`env-health` 与 `env-health-attention` 是两份文件，`env-repair` / `env-repair-layout` /
`env-repair-sessions` 三份）。

所以本表算出 13，而 `环境夹具` 实盘是 **20 态** —— 差的 7 个是**夹具自己补的状态页**（稿里没有独立文件）。
两个数都对，口径不同：**本表 = 稿声明的态；环境夹具的 20 = 稿文件 + 它补的态**。

## 5 判断：206 是**上界**，不是下限

`sync-page` 的实测反驳了「一态一页」的必要性：

| 单元 | 状态数 | 我实际造的夹具 | 原因 |
| --- | ---: | ---: | --- |
| `SyncPanel` 主栈 | 5 屏共 23 态（main 8 / banners 1 / channel-menu 1 / workdir 3 / v2-tasks 6 …） | **5 页** | 8 种态是**同一棵树**，只换 `status` 数据 |
| `SyncSettingsDialog` | 3 屏共 14 态 | **1 页**（settings 那页） | 页签与通道态都只是数据/局部 state |

**判据**：态与态之间**组件树是否相同**。
- 相同 ⇒ 换数据，**1 页覆盖 N 态**（sync-main 的 8 态就是这样）
- 不同 ⇒ 才加页（sync 的弹窗 6 屏各是不同组件，才真的要 6 页）

按这个判据，206 的**下界**大约 = 各空间「不同组件树」的屏数之和。sync 实测：13 屏 → 6 个单元 → 我造了 11 页（含每单元 1 页 + 个别态）。

## 6 三种做法的工作量差

| 做法 | 页数 | 相对 | 代价 |
| --- | ---: | ---: | --- |
| **全做**（一态一页） | **206** | 100% | 大部分页只是换数据，且要造 41 次新数据 |
| **每屏 1 页（只 default）** | **57** | 28% | 状态差异（如 main 的 `failed` / `syncing`）完全不可见，验收会说"没实现" |
| **每屏 1 页 + 只补「组件树不同」的态** | **约 110–130** | 55–63% | 要每屏判一次"态是否同树"，判一次 1–2 分钟 |

**建议走第三种**，理由是 `sync-page` 的实测：11 页覆盖了 13 屏 / 46 态（24% 的页数拿到 100% 的屏）。
如果全按 206 做，多出来的 90 页里大部分会重演 `sync-main` 的情况 —— 同一棵树只换数据。

**要裁的话，先裁这四个黑洞的次要态**（home 9 / library 8 / market-detail 8×2）：
它们的态里如果有 3–4 个是「同树换数据」，一个屏就能省 3–4 页。

## 7 这条判据怎么用

1. 报价 / 排期：**别用屏数**，用「不同组件树的单元数」（sync 是 13 屏 → 6 单元）
2. 验收：一屏"做完"= 它的**主要态**都能出数字，不是"有多少态全做了"
3. 裁范围：只裁「同树换数据」的态，不裁「不同组件」的屏 —— 后者裁掉等于少做一个屏
