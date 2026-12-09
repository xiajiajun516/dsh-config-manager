# `dialogInline` 规格 + 四屏取证（含对「同一处根因」的修正）

- 只读取证，未改 `src/**` / `*.module.css` / `.tmp/design/**`
- 基线 `HEAD 071e952f`
- 供分片官方案（`night-dialog-family.md`）与工兵实现使用

---

## 0. 先说结论：四屏不是同一类，只有 2 屏需要 `inline`

| 分类 | 屏 | 稿 | 实现 | `inline` 有用吗 |
| --- | --- | --- | --- | --- |
| **甲：两边都是模态** | `sync-push-preview` | `.sy-veil` **全窗 1280×800**（rgba(15,17,21,.32)）+ `.sy-dialog` **520×341 @ y=143** | `.dialogMask` 562×664 + `[data-cm-dialog]` **522×537 @ (-49,-33)** | **无用**。差在几何与高度，不是容器类型 |
| **乙：稿是纯页、实现是模态** | `env-rollback` | **没有任何 dialog/drawer/scrim**：`ev-shell / ev-nav / ev-body / ev-card`（卡片 542 宽 @ x=34） | 514×400 @ (24,132) + 全屏 mask | **有用**，且是唯一真正「页内化」的场景 |
| **丙：稿是页内右侧抽屉、实现是居中弹窗** | `env-profile-drawer` | `.p-drawerwrap` **542×530 @ (10,84)** + `.p-drawer` **340×530 @ (212,84)**（右对齐，无全屏遮罩） | 514×583 @ (24,41) + 全屏 mask | **有用**，但要按 340 宽右对齐重排 |
| **丁：两边都没有弹窗** | `env-incident-drawer` | `.p-drawerwrap` 542×466 @ (10,84)，**缺 `.p-drawer` 本体** | **既无 `[data-cm-dialog]` 也无 mask** | **无意义**。27.8% 是「缺抽屉容器 + 背板」，属结构缺，不是 mask |

> 这条修正很重要：群里「五个空间撞在同一处：稿画页内弹窗、实现全屏遮罩」**只对乙、丙成立**。
> 甲类（sync 的四个弹窗屏）其实是**两边都是模态**，只是稿的弹窗在 **1280 窗里居中**（`position:fixed; left:50%`），映到 562 宽的槽位里 x 变成负数、左半边出画——那是**几何/测量**问题，不是「稿是页内」。

---

## 1. 甲类：`sync-push-preview`（不需要 `inline`）

| 项 | 稿 | 实现 | 差 |
| --- | --- | --- | --- |
| 遮罩 | 有（全窗 1280×800） | 有（562×664） | — |
| 弹窗 width | **520** | 522 | 2px |
| 弹窗 height | **341** | **537** | **+196px** |
| 弹窗 x | 居中于 1280 ⇒ 槽位内 **−73** | −49 | 24px |
| 弹窗 y | **143** | −33 | 176px |

**结论**：它和 `sync-settings`（520×740）、`sync-autosync`（520×519）、`sync-channel-config`（520×470）一样，**稿的高度各不相同**，实现是同一个 `.dialogSync`。真正该做的是**按屏给高度**（`sync-settings` 已用 `min-height:740px` 拿到 −13.5pp，同一手法），不是页内化。
`inline` 若套到这屏，会把它从 522×537 的模态变成页内块，**反而偏离稿**（稿有全屏遮罩）。

**建议**：从试点里移除。要动就走「按屏高度」，与 settings 同批。

---

## 2. 乙类：`env-rollback`（真正的页内化，建议作为试点 1）

稿在这屏**完全没有弹窗**，回滚点台账就是页面内容。实现弹一个 514×400 的居中模态盖住整屏。

### `dialogInline` 规格（乙类）

| 项 | 值 | 依据 |
| --- | --- | --- |
| 遮罩 | **不渲染** `Dialog.Overlay` | 稿无 veil/scrim |
| `position` | `static` | 稿内容在流内 |
| `left` / `top` / `transform` | **全部不设**（`auto` / `none`） | 同上 |
| `width` | `100%`（随容器） | 稿卡片 542 宽 = `ev-body` 562 − 左右各 10px 内距 |
| `max-height` | `none`（撑开页面，不限高内滚） | 稿无内滚容器 |
| 卡片外观 | **保留**（白底 + 圆角），与稿 `ev-card` 一致 | 稿卡片有白底 |
| 内容是否重排 | **不需要**：稿卡片就是 542 宽，与 `ev-body` 内宽一致 | 实测两侧宽度同源 |

> 注：这屏的 52.76%（`.ev-body` 口径）里 **36.5pp 是 mask**（环境夹具注入实验实测），页内化后这部分直接归零；剩下是容器内距与卡片细节。

---

## 3. 丙类：`env-profile-drawer`（页内右侧抽屉，试点 2 候选）

| 项 | 稿 | 实现 |
| --- | --- | --- |
| 外层背板 | `.p-drawerwrap` **542×530 @ (10,84)**（在 `ev-body` 内，**不是全屏**） | 无（全屏 `dialogMask` 562×664） |
| 抽屉本体 | `.p-drawer` **340×530 @ (212,84)**，右对齐 | 514×583 @ (24,41)，居中 |
| 内容内距 | head 306 宽 @ x=229、acts 306×24 @ y=575 | — |

### `dialogInline` 规格（丙类）

| 项 | 值 |
| --- | --- |
| 遮罩 | **不渲染**；背板由 `.p-drawerwrap` 等效容器承担（542 宽，在页内） |
| 容器 | `position:static; width:100%`（`ev-body` 内宽 542） |
| 抽屉本体 | `width:340px; margin-left:auto`（右对齐） |
| 高度 | `height:530px`（稿实测） |
| 垂直起点 | 距 `ev-body` 顶 40px（稿 y=84，`ev-body` 起于 y=44） |
| **内容是否重排** | **需要**。实现正文是按「居中 514 宽」排的，压到 340 宽会换行。这正是 环境夹具实测「按稿盒子摆反而 −3.6pp」的原因 ⇒ **只改容器不够，内容要按 340 重排**（属实现改造，不只是 CSS） |

**建议**：试点 2 若选它，必须先确认「340 宽下正文怎么排」；否则会重演 −3.6pp。

---

## 4. 丁类：`env-incident-drawer`（不是弹窗问题）

- 稿有 `.p-drawerwrap`（542×466）但**没有 `.p-drawer` 本体**（只有 `p-dialog-acts` 306×24 @ y=326）。
- 实现侧**既没有 `[data-cm-dialog]` 也没有 mask**（DOM 实测两者皆 null）。
⇒ 27.8% 是「两侧都缺抽屉容器 + 背板」，属**结构缺**，`inline` 帮不上。

---

## 5. 给分片官的三条修改建议

1. **试点换掉 `sync-push-preview`**：它是甲类（稿也是模态），`inline` 会把它推离稿。试点用 **`env-rollback`**（乙类，mask 36.5pp，规格最干净）。
2. **`env-profile-drawer` 从「按 mask 值 14.9pp 排第 4」降到更后**：它的 14.9pp 里含「内容要按 340 重排」，成本比 rollback 高一档。
3. **sync 四屏（settings/autosync/channel-config/push-preview）单列一条**：它们的共同点是**稿的弹窗高度各不相同**（740/519/470/341 vs 实现同一个 `.dialogSync`），走「按屏高度」而不是页内化——`sync-settings` 的 `min-height:740px` 已经证明这条值 13.5pp。

---

## 6. 本轮第二件：`sync-autosync` 回归的取证（28.3 无法复现）

**已排除两个假设**（都有 DOM 实测）：

| 假设 | 证据 | 结论 |
| --- | --- | --- |
| 夹具时序（260ms 点击晚于抓图 ⇒ `dialogSyncSettings` 误挂） | 弹窗 classList = `dialogContentCenter / dialogCard / dialogSync`，**没有** `dialogSyncSettings`；`min-height: 0px` | **不成立** |
| 态错配（`on` vs `off`） | `state=on`（baked）= **31.3%**；`state=off` = **31.4%** | **不成立**（两档都 ~31.3） |

**当前实测：31.3% / 31.4%**，`28.3%` 在我这里复现不出来。

**已做**：把 `openAutosyncTab` 的两级时序从 260 / 400 ms 压到 **40 / 120 ms**（与本项目「点击必须落在首帧」那条陷阱一致，属**潜在**缺陷的修复），实测数字不变——说明 `compare_design` 的抓图晚于 660ms，260/400 那版本来就赶上了。

**副产品（修正我自己写的陷阱）**：`compare_design` 的抓图窗口可收紧为「**≲700ms 的点击链能赶上；≳1.4s 赶不上**」（前者由本屏 260+400 实测命中，后者由 `sync-restore-objects` 300/1100 实测错过）。已可写回 `measurement-protocol.md` §5.5。

**要工兵/分片官提供**：`28.3%` 是哪个 sha、哪个 `state`、哪次提交上测的。在拿到之前，**autosync 当前值按 31.3% 记**，不按 28.3%。

---

## 7. 附：`28.3%` 溯源结论 —— **来源不明，作废**

Chief 要求查清 `sync-autosync = 28.3%` 的出处（分片官在 `188beb9e` 附近测得、工兵早前也引过）。查了四条线，**都指向「无法复现、无法归因」**：

| 排查 | 证据 | 结论 |
| --- | --- | --- |
| ① 夹具弹窗坐标是否被改回 | `sync-autosync.html` 当前仍是 `-49 / +54`（`73e56fa5` 那版的值），其余弹窗是 `-49/-33`，channel-config 是 `-49/+78` | **没被改回** |
| ② `.dialogSync` 规则是否变过 | `git show 73e56fa5:…css` 与 HEAD 逐行对比：`width:520 / max-width:none / max-height:740` 与全部后代规则（`dialogHeaderRow` / `dialogBody` / `dialogFooter` / `sectionOptionRow` / `checkbox 14×14` / `pickerTreeRow` / 按钮四件套）**逐字相同**；唯一新增是 `.dialogSyncSettings{min-height:740}`，而它**只挂 `tab==='content'`**，autosync 在「设置」页签 ⇒ 不适用 | **CSS 侧排除** |
| ③ 是不是我改的映射（`fdea2b76` banner 拆条 / `8d46f4b2` 文档） | **`compare_design` 根本不读 `style-map.json`**，它只截两个页面比像素 ⇒ 任何映射改动**按构造不可能**改变百分比 | **映射侧排除（按构造）** |
| ④ 是不是我改的夹具时序（260/400 → 40/120） | 工兵修复前后**截图 hash 完全相同**；我修复后实测同为 **31.3%** | **时序侧排除** |

**剩下唯一未排除的候选**：底页。遮罩是半透明（`rgba(15,17,21,.32)`），底页（完整 `SyncPanel`）透出来，而 `.syncPage` 作用域批（`.mono` / `.badge`）在 28.3 之后落过货 ⇒ 底页像素变了，整屏差异随之变。**未验证**（要在夹具里隐藏底页做 A/B，属夹具改动）。

但即便这个假设成立，它也是「底页口径」问题，不是 autosync 自身回归。

**结论**：`28.3%` **作废**。当前可引用值：**`on`（baked）= 31.3%、`off` = 31.4%，HEAD `14f91872`**。
口径表已加一条硬规矩（§6）：**引用历史数字必须带 sha + 档位 + 当时的映射/夹具版本；查不到来源的数不许引用。**

> 顺带自查：这一轮我用 PowerShell 的 `Get-Content -Raw | Set-Content` 改夹具，**把中文写坏了**（`BUILD=1`），已用备份 `.tmp/tsx-backup.tsx` 立刻恢复并 `git status` 核过与 HEAD 一致。**这条不要再犯第三次**——改含中文的文件只用 `edit` / `write`。

---

## 8. 判定

| 项 | 判定 |
| --- | --- |
| 四屏稿盒子实测 | **PASS**（slot 原点 + padding + 逐个容器 box，脚本 `.tmp/probe-inline-spec.mjs`） |
| 实现盒子实测 | **PASS**（`[data-cm-dialog]` / `dialogMask` 逐个） |
| 「同一处根因」修正 | **PASS**（甲/乙/丙/丁四类，只有 2 类需要 `inline`） |
| `dialogInline` 规格 | **PASS**（乙类可直接照写；丙类标明「内容要重排」） |
| autosync 回归归因 | **FAIL（未复现）**：31.3%/31.4% 两档实测，两个假设均被 DOM 推翻 |
| `28.3%` 的来源 | **NOT VERIFIED**：需对方给 sha + state |
| 页内化后的真实像素 | **NOT VERIFIED**：未实现，`inline` 未做 POC |
