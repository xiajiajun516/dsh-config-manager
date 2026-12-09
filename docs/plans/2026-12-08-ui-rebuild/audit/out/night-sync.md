# sync-page 夜间收口 + 施工单

- 空间：`.tmp/design/sync-page`（13 屏）
- 工具：`docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space sync-page --settle 1500`
- 映射表：`audit/style-map.json`（本次 233 → 309 条组件，其中 25 条是本空间新增）
- 产出：`audit/out/f11-sync-<屏>.{json,md}` × 13 屏，全部为本次重跑
- 撰稿：同步页重构（只动夹具与映射，未碰 `*.module.css`、未动 `src/**`）

**结论先行：13 屏全部通（此前只有 11 屏）。「改」1224 行 / 折叠 688 条 / 唯一规则 267 条。**

上一轮报的 **633 是少测出来的数**，不是估算偏差 —— 差额 591 行，逐笔可核（见 §2.3）。

---

## 1. 屏清单与进入条件

`.tmp/design/sync-page/` 里共 19 个文件，其中 6 个是基建（`build-pages.mjs` / `dsh-shell.css` / `page-settings.json` / `README.md` / `sync-ui.css` / `_shell.html`），**实际 13 屏**。

| # | 屏 | 形态 | 夹具怎么进到这一屏 | 本屏参与映射 |
| ---: | --- | --- | --- | ---: |
| 1 | `sync-main` | 主面板 | 直接渲染 `SyncPanel` | 12 |
| 2 | `sync-banners` | 主面板 + 提示带 | 同上（提示带由 status 状态驱动） | 12 |
| 3 | `sync-channel-menu` | 卡头 ⋯ 菜单展开 | 渲染后点 `⋯` | 12 |
| 4 | `sync-workdir` | 工作副本卡 | 直接渲染 | 12 |
| 5 | `sync-v2-tasks` | Sync 2.0 任务区 | 直接渲染 | 12 |
| 6 | `sync-confirm` | 任务面板（确认） | 渲染前 `runStore.patch({ sync: { confirmSession } })` | 12 |
| 7 | `sync-conflict` | 任务面板（冲突） | 同上 + 点「看三方」 | 12 |
| 8 | `sync-settings` | 设置弹窗·同步内容页签 | 点「设置」 | 20 |
| 9 | `sync-autosync` | 设置弹窗·设置页签 | 点「设置」→ 点分段页签「设置」 | 24 |
| 10 | `sync-channel-config` | 通道配置弹窗 | 点卡头 `⋯` → 点「配置」 | 18 |
| 11 | `sync-diff` | 差异弹窗 | 点「先看差异」 | 12 |
| 12 | `sync-restore` | 回滚弹窗 | 点「回到某一版」 | 12 |
| 13 | `sync-push-preview` | 推送预览弹窗 | **渲染前 `runStore.patch({ sync: { pushPreview: { preview, open: true } } })`** | 25 |

### 1.1 之前差的两屏，差在哪（不是实现问题）

两屏在 `style-map.screens` 里 `impl: null`，`style-diff` 遇到 null 直接抛错，所以从来没出过数。补上之后又各卡一次：

| 屏 | 卡点 | 根因 | 修法 |
| --- | --- | --- | --- |
| `sync-autosync` | 停在「同步内容」页签，autosync 行一个字都没比到 | `DIALOG_TRIGGER` 第二步点「自动同步」，可弹窗里那个页签的文案是**「设置」**（`mode.tabAutosyncSecurity`） | 新增 `openAutosyncTab()`：第二级按 `[class*="segItem"]` 精确文案点，不用 `clickByText`（它按文档序取第一个，会命中遮罩后面的主区按钮） |
| `sync-push-preview` | 弹窗完全不出现（`[data-cm-dialog]` 计数 0） | `pushPreview.open` 在 **`sync` 切片内部**，我先写成了顶层键 `patch({ pushPreview })`，等于没写 | 改成 `patch({ sync: { pushPreview: { preview, open: true } } })`，且在 `render` **之前**注入 |

两次都是我自己的夹具写法错，各实测一次才发现。修完两屏分别为 199 行 / 152 行「改」。

---

## 2. 逐屏实测

### 2.1 逐屏数

| 屏 | 参与映射 | 「改」行 | 折叠后 | 缺 | 多 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `sync-settings` | 20 | **298** | 58 | 0 | 1 |
| `sync-autosync` | 24 | **199** | 102 | 0 | 5 |
| `sync-push-preview` | 25 | **152** | 130 | 0 | 4 |
| `sync-main` | 12 | 97 | 66 | 1 | 4 |
| `sync-channel-config` | 18 | 88 | 56 | 1 | 4 |
| `sync-diff` | 12 | 88 | 34 | 1 | 1 |
| `sync-restore` | 12 | 82 | 75 | 0 | 4 |
| `sync-channel-menu` | 12 | 52 | 46 | 0 | 4 |
| `sync-workdir` | 12 | 52 | 46 | 0 | 4 |
| `sync-conflict` | 12 | 41 | 16 | 4 | 1 |
| `sync-v2-tasks` | 12 | 35 | 35 | 0 | 2 |
| `sync-confirm` | 12 | 27 | 11 | 4 | 1 |
| `sync-banners` | 12 | 13 | 13 | 1 | 0 |
| **合计** | — | **1224** | **688** | **12** | **35** |

「参与映射」= 该屏实际参与比对的映射条目数（不是元素数）。元素级命中次数在每条声明里单独记（`命中` 列见 §3.2）。

### 2.2 唯一规则数（判据：屏数增、规则数不增 = 组件在复用）

| 指标 | 数 |
| --- | ---: |
| 「改」行 | 1224 |
| 折叠后（按 选择器+属性+稿值+实现值 去重） | 688 |
| **唯一规则（按 选择器对+属性 去重）** | **267** |
| 其中 reach ≥ 3 屏 | **68** |
| 其中 reach ≥ 5 屏 | **41** |

`restore-workload.md` §6.10 里记的历史值是 11 屏 633 行、reach≥3 停在 41 条。本轮 reach≥5 = 41，reach≥3 涨到 68 —— **涨的部分全部集中在两屏新增的组件族**（弹窗壳 / 分区行 / 设置行 / 复选框），不是既有组件在分叉。所以这条判据目前仍然成立。

### 2.3 633 → 1224 的 591 行差额，逐笔对账

| 来源 | 行数 | 为什么之前没算 |
| --- | ---: | --- |
| `sync-push-preview` 新通 | +152 | `impl: null`，从没测过 |
| `sync-autosync` 新通 | +199 | `impl: null` + 页签点错 |
| `sync-channel-config` 弹窗真正渲出来 | +82 | 两步点击链要约 700ms，`style-diff` 默认只等 300ms ⇒ 弹窗还没挂上就截图，弹窗内 7 条全记「缺」 |
| `sync-settings` 区段行映射纠错 | +146 | `.sy-sec-row` 被映射到 `settingsRow`（3 个），实际是 `sectionOptionRow`（12 个）⇒ 9 行 × 数十条属性漏比 |
| `sync-restore` hint 大小写 | +12 | `[class*="hint"]` 区分大小写，实现里是 `addChannelHint` |
| **合计** | **+591** | 633 + 591 = **1224** ✅ |

> 这条要单独提醒：**`--settle` 默认 300ms 对「两步以上点击」的夹具不够**。`style-diff.mjs` 已有 `--settle` 参数（环境夹具本晚加的），凡进入条件是「点 A 再点 B」的屏，必须 `--settle 1500`，否则会得到「弹窗内全缺」的假数据。

---

## 3. 施工单

两组分开：**A 组 = 改现有规则的值**（工兵可批量做，不新建选择器）；**B 组 = 缺的类要新增**。

### 3.1 A 组 · 影响 ≥3 屏的（68 条，按影响屏数降序）

表列：组件 / 稿选择器 / 实现选择器 / CSS 属性 / 期望值（稿）/ 当前值（实现）/ 影响屏数。
选择器均省略了公共前缀 `[data-slot="main"] `。

| 组件 | 稿 | 实现 | 属性 | 期望 | 当前 | 屏 |
| --- | --- | --- | --- | --- | --- | ---: |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | color | rgb(91, 96, 104) | rgb(143, 84, 6) | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | background-color | rgb(0, 0, 0 / 0) | rgb(143, 84, 6 / 0.1) | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | padding-right | 0px | 6px | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | padding-left | 0px | 6px | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | border-top-left-radius | 0px | 5px | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | border-top-right-radius | 0px | 5px | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | border-bottom-right-radius | 0px | 5px | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | border-bottom-left-radius | 0px | 5px | 9 |
| 页面栅格 | `.sy` | `[class*="viewBody"]` | padding-top | 10px | 0px | 8 |
| 页面栅格 | `.sy` | `[class*="viewBody"]` | row-gap | 12px | 10px | 8 |
| 页面栅格 | `.sy` | `[class*="viewBody"]` | column-gap | 12px | 10px | 8 |
| 页面栅格 | `.sy` | `[class*="viewBody"]` | display | grid | flex | 8 |
| 页面栅格 | `.sy` | `[class*="viewBody"]` | flex-direction | row | column | 8 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | white-space | normal | nowrap | 7 |
| 页副标题 | `.sy-meta` | `[class*="sectionSubtitle"]` | font-size | 13px | 11px | 7 |
| 页副标题 | `.sy-meta` | `[class*="sectionSubtitle"]` | line-height | 19.5px | 21px | 7 |
| 页副标题 | `.sy-meta` | `[class*="sectionSubtitle"]` | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 7 |
| 页头行 | `.sy-head` | `[class*="headRow"]` | row-gap | 12px | 8px | 7 |
| 页头行 | `.sy-head` | `[class*="headRow"]` | column-gap | 12px | 8px | 7 |
| 页头行 | `.sy-head` | `[class*="headRow"]` | align-items | flow-start | center | 7 |
| 页头行 | `.sy-head` | `[class*="headRow"]` | justify-content | space-between | normal | 7 |
| 页头行 | `.sy-head` | `[class*="headRow"]` | flex-wrap | nowrap | wrap | 7 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | font-family | sf mono, jetbrains mono, fira code, consolas, menlo, monospace | ui-monospace, sfmono-regular, menlo, consolas, monospace | 5 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | line-height | 18.75px | 21px | 5 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | text-overflow | ellipsis | clip | 5 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | overflow | hidden | visible | 5 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | font-size | 12.5px | 12px | 5 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | font-weight | 400 | 600 | 5 |
| 卡容器 | `.sy-card` | `[class*="card"]` | border-*-color（四边同向） | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 |
| 卡容器 | `.sy-card` | `[class*="card"]` | border-*-radius（四角同向） | 16px | 12px | 5 |
| 卡容器 | `.sy-card` | `[class*="card"]` | overflow | hidden | visible | 5 |
| 卡容器 | `.sy-card` | `[class*="card"]` | padding（四边同向） | 0px | 12px | 5 |
| 灰色说明 | `.sy-hint` | `[class*="hint"], [class*="Hint"]` | font-size | 12px | 11px | 4 |
| 灰色说明 | `.sy-hint` | `[class*="hint"], [class*="Hint"]` | line-height | 18px | 21px | 4 |
| 灰色说明 | `.sy-hint` | `[class*="hint"], [class*="Hint"]` | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 4 |
| 灰色说明 | `.sy-hint` | `[class*="hint"], [class*="Hint"]` | white-space | normal | nowrap | 4 |
| 灰色说明 | `.sy-hint` | `[class*="hint"], [class*="Hint"]` | text-overflow | clip | ellipsis | 4 |
| 灰色说明 | `.sy-hint` | `[class*="hint"], [class*="Hint"]` | overflow | visible | hidden | 4 |
| 卡标题 | `.sy-card-title` | `[class*="cardTitleRow"] [class*="groupLabel"]` | font-size | 15px | 11px | 4 |
| 卡标题 | `.sy-card-title` | `[class*="cardTitleRow"] [class*="groupLabel"]` | font-weight | 600 | 700 | 4 |
| 卡标题 | `.sy-card-title` | `[class*="cardTitleRow"] [class*="groupLabel"]` | line-height | 22.5px | 21px | 4 |
| 卡标题 | `.sy-card-title` | `[class*="cardTitleRow"] [class*="groupLabel"]` | letter-spacing | normal | 0.22px | 4 |
| 卡标题 | `.sy-card-title` | `[class*="cardTitleRow"] [class*="groupLabel"]` | color | rgb(15, 17, 21) | rgb(129, 133, 140) | 4 |
| 同步设置弹窗 | `.sy-dialog` | `[data-cm-dialog]` | border-*-width（四边同向） | 1px | 0px | 4 |
| 同步设置弹窗 | `.sy-dialog` | `[data-cm-dialog]` | border-*-color（四边同向） | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 4 |
| 同步设置弹窗 | `.sy-dialog` | `[data-cm-dialog]` | box-shadow | rgba(0, 0, 0, 0.28) 0 24px 64px | rgba(0,0,0,0.16) 0 0 0 0.5px, rgba(0,0,0,0.04) 0 3px 8px, rgba(0,0,0,0.05) 0 0 20px | 4 |
| 同步设置弹窗 | `.sy-dialog` | `[data-cm-dialog]` | overflow | hidden | visible | 4 |
| 弹窗正文 | `.sy-dialog-body` | `[class*="dialogBody"]` | font-size | 14px | 12.5px | 3 |
| 弹窗正文 | `.sy-dialog-body` | `[class*="dialogBody"]` | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 3 |
| 弹窗正文 | `.sy-dialog-body` | `[class*="dialogBody"]` | padding-top | 0px | 8px | 3 |
| 弹窗正文 | `.sy-dialog-body` | `[class*="dialogBody"]` | row-gap | 12px | normal | 3 |
| 弹窗正文 | `.sy-dialog-body` | `[class*="dialogBody"]` | column-gap | 12px | normal | 3 |
| 弹窗正文 | `.sy-dialog-body` | `[class*="dialogBody"]` | display | grid | block | 3 |

> 四边 / 四角 / 四向同值的已合并成一行，实际点数是 4 条声明；工兵按「一条 shorthand 或四条 longhand」自行决定，**值以本表为准**。逐条的 longhand 版在对应 `f11-sync-<屏>.md` 的「待改声明（折叠后）」表里。

### 3.2 A 组 · 单屏高收益（影响 <3 屏，按组件聚合）

这些不会带动别的屏，但是单屏内命中次数极高（同一组件多次出现），改一条顶一大片。

| 组件 | 屏 | 规则数 | 命中次数 |
| --- | --- | ---: | ---: |
| 设置行 | `sync-autosync`, `sync-settings` | 19 | **190** |
| 复选框 | `sync-settings` | 7 | **98** |
| 设置行标签 | `sync-autosync`, `sync-settings` | 5 | 48 |
| 分区行 | `sync-push-preview` | 16 | 38 |
| 行内次按钮 | `sync-autosync` | 16 | 36 |
| 提示条 | `sync-channel-config`, `sync-push-preview` | 10 | 30 |
| 下拉触发器 | `sync-autosync` | 8 | 24 |
| 提示带 | `sync-channel-config`, `sync-push-preview` | 8 | 20 |
| 输入框 | `sync-channel-config` | 10 | 20 |
| 表单标签 | `sync-channel-config` | 4 | 16 |
| 表单行 | `sync-channel-config` | 4 | 14 |
| 分区滚动区 | `sync-push-preview` | 13 | 13 |
| 取消按钮 | `sync-push-preview` | 10 | 10 |
| 确认推送按钮 | `sync-push-preview` | 10 | 10 |
| 总开关 | `sync-autosync` | 9 | 9 |
| 弹窗头行 | `sync-autosync`, `sync-push-preview` | 4 | 8 |
| 字段说明 | `sync-channel-config` | 6 | 6 |
| 强制推送勾选行 | `sync-push-preview` | 5 | 5 |
| 弹窗底行 | `sync-push-preview` | 4 | 4 |
| 弹窗标题 | `sync-channel-config`, `sync-settings` | 3 | 3 |
| 下拉文字 | `sync-autosync` | 1 | 3 |
| 关闭按钮 | `sync-push-preview` | 1 | 1 |

逐条的 稿值/实现值 在 `f11-sync-<屏>.md`；这里只给「值哪个组件、值几次」。

### 3.3 建议施工顺序（按「一条带动几屏」排）

1. **状态徽章 9 条**（`badge` 的 color / background-color / padding / 四角 radius / white-space）—— 9 屏同时受益，单项收益最高。
2. **页面栅格 5 条**（`viewBody` 的 display/flex-direction/gap/padding）—— 8 屏。**风险最高的一条**：`flex` → `grid` 会改变 8 个页面的排版算法，必须单独提交、单独验。
3. **页头行 5 条 + 页副标题 3 条** —— 各 7 屏，是同一块区域，建议同一次提交。
4. **卡容器 4 组**（border-color / radius / overflow / padding）—— 5 屏。
5. **等宽路径 6 条**（`mono` 的字体族/字号/字重/行高/溢出）—— 5 屏，其中改字体族会连带字宽变化，改完要复查溢出。
6. **卡标题 5 条** —— 4 屏，`font-size 11px → 15px` 是最大单项视觉差，改完标题可能换行，要复查。
7. **弹窗壳 4 组 + 弹窗正文 6 条** —— 4 屏 / 3 屏，两个弹窗族一起改。
8. 最后做 §3.2 的单屏项（设置行 190 次、复选框 98 次优先）。

---

## 4. B 组 · 缺的类要新增

**本空间「缺」共 12 条（去重 9 条），没有一条能归因到「实现少了一个需要新建样式的类」。**

| 组件 | 稿 | 实现 | 稿计数 | 实现计数 | 屏 |
| --- | --- | --- | ---: | ---: | --- |
| 页头行 | `.sy-head` | `[class*="headRow"]` | 1 | 0 | `sync-confirm`, `sync-conflict` |
| 页标题 | `.sy-title` | `h3[class*="sectionTitle"]` | 1 | 0 | `sync-confirm`, `sync-conflict` |
| 页副标题 | `.sy-meta` | `[class*="sectionSubtitle"]` | 1 | 0 | `sync-confirm`, `sync-conflict` |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | 5 | 0 | `sync-confirm` |
| 卡容器 | `.sy-card` | `[class*="card"]` | 3 | 0 | `sync-conflict` |
| 提示条 | `.sy-alert` | `[class*="banner"]` | 5 | 0 | `sync-banners` |
| 提示条 | `.sy-alert` | `[class*="banner"]` | 1 | 0 | `sync-main` |
| 字段说明 | `.sy-form-hint` | `[class*="hint"], [class*="Hint"]` | 2 | 1 | `sync-channel-config` |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | 6 | 5 | `sync-diff` |

逐类归因：

**(a) `sync-confirm` / `sync-conflict` 的 5 条 —— 夹具只渲染了任务体，没渲染页面外壳。**
这两屏的夹具走 `r.render(<TaskBody />)`，而设计稿把任务面板画在**整页里**（有 `.sy-head` / `.sy-title` / `.sy-meta`，还有卡容器和等宽路径）。所以「实现侧 0 命中」是我少渲染了外壳，不是实现少画东西。
⇒ **不进施工单。** 要拿全量得让夹具同时渲染 `SyncPanel` 外壳 + 任务体，属夹具改法问题，已记为 §6 的 NOT VERIFIED。

**(b) `sync-banners`（5 条）/ `sync-main`（1 条）提示条 —— 夹具没喂触发状态。**
实现侧 `Banner` 组件确实存在（`sync-push-preview` 上实测到 3 个 `banner`），但这两屏的 mock status 没有触发那几条提示的条件，所以一个都没渲染。
⇒ **不进施工单。** 属夹具状态缺口。

**(c) `sync-channel-config` 字段说明 2→1 —— 一个说明在实现里没有独立类名。**
两条说明中一条渲染成 `addChannelHint`（已匹配），另一条直接是父元素的文本节点，CSS 无法单独定位。
⇒ **不进施工单。** 属测量边界（视觉上有，类上没有）。

**(d) `sync-diff` 等宽路径 6→5 —— 少一个元素，粒度差异。**
⇒ 不进施工单，量级 1 条，等真机视觉复查时再看。

### 4.1 「稿有、实现故意不做」（不许进施工单）

沿用 `restore-workload.md` §6.9 已裁定的 3 条，本轮全部复核仍然有效（它们**根本没有进映射表**，所以在本轮 1224 行里不产生任何一条「改」或「缺」）：

| # | 稿元素 | 屏 | 实现为什么不放（原话） |
| --- | --- | --- | --- |
| 1 | `.sy-track-lg` / `.sy-fill`（确定态进度条） | 3 | 与 SY-01「确定态进度条不做」决议绑定：`7 / 12` 已给确定信息，填充条是视觉冗余 |
| 2 | 「看三方」按钮 | 1（conflict） | `SyncConflictDetail.tsx:64`：「入口通向一个恒空视图，比没有入口更糟」 |
| 3 | 目录级勾选（`.sy-pd-sum` / `.sy-pd-note` 族） | 1（push-preview） | `SyncSettingsDialog.tsx:177` / `sync-locales.ts:277`：「同步侧选择面只有分区级（无 includeItems），按目录勾选要扩契约，已裁不做」 |

本轮**没有新增**「故意不做」项 —— §4 的 9 条全部归因到夹具或测量边界，没有一条是「实现决定不做」。

### 4.2 「多」35 条为什么不进施工单

实现比稿多，全部是**映射粒度**或**两屏共用同一选择器**造成的，不是视觉差：

- `[class*="badge"]` 是全页通配，稿侧每屏只有 1 个 `.sy-ch-badge`，实现有 5–34 个 ⇒ 计数永远「多」。这些行的 **属性值差异已经单独计入 A 组**，不缺东西。
- `[class*="card"]` / `[class*="mono"]` 同理（稿写 1 张卡，实现有 5 张）。
- `sync-autosync` 的「设置行 8 vs 5」「总开关 1 vs 5」是**真结构差**：稿把自动同步 + 加密合成一列平铺行，实现拆成「自动同步 / 加密与密钥导出 / 解密密码 / 插件」四段分组。这是分层差异，不是缺类，要改得先裁「设计稿这一屏要不要跟着实现分组」，**已单独提给 Chief 裁定，不在本单内施工**。

---

## 5. 本轮改了什么（只动夹具与映射）

| 文件 | 改动 | 性质 |
| --- | --- | --- |
| `audit/harness/sync-page-screens.tsx` | 新增 `openAutosyncTab()`；新增 `pushPreview` 夹具常量；`sync-push-preview` 渲染前 patch `sync.pushPreview`；`sync-autosync` 改走 `openAutosyncTab` | 夹具 |
| `audit/style-map.json` | 两屏 `impl: null → *.html`；新增 25 条专属映射（`as.*` 12 条 / `pp.*` 13 条）；`dialogTitle → dialogHeader` 2 处；`[class*="hint"] → [class*="hint"], [class*="Hint"]` 8 处；`sync-set-row` 改 `sectionOptionRow`、`sync-set-row-label` 改 `categoryName` | 映射 |
| `audit/harness/harness.js` | `node audit/harness/build.mjs` 重新打包（该文件被 `.gitignore` 忽略，不入库） | 产物 |
| `audit/out/f11-sync-*.{json,md}` | 13 屏全部重跑（`--settle 1500`） | 实测产物 |

**没有**改 `*.module.css`、没有改 `src/**`、没有碰 `.tmp/design/**`。

---

## 6. 验证

### 6.1 实测命令与退出码

```
node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space sync-page --screen <屏> --settle 1500 --json … --md …
```

- 13/13 屏全部 `exit 0`（批跑一轮，failures=0，耗时 40s）
- `node .tmp/agg-sync.mjs` → `screens 13 changed 1224 folded 688 unique declarations 320`，`exit 0`
- `style-map.json` 每次写入后 `JSON.parse` 校验通过（components 309、13 屏 `impl` 全非 null、首页夹具的 `home-page/import-detail` 与本轮并行改动均在）

### 6.2 逐项判定

| 项 | 判定 | 依据 |
| --- | --- | --- |
| 13 屏能否逐屏出数 | **PASS** | 13/13 `exit 0`，每屏都有 `f11-sync-<屏>.json` |
| `sync-autosync` 进到「设置」页签 | **PASS** | DOM 探针实测 `settingsRow`×5、`settingsGroupTitle` =「自动同步」 |
| `sync-push-preview` 弹窗渲染 | **PASS** | DOM 探针实测 `[data-cm-dialog]`=1、标题「确认推送」 |
| `sync-channel-config` 弹窗渲染 | **PASS** | `--settle 1500` 后「缺」由 7 降到 1，弹窗内 44 条折叠声明可比 |
| 「改」总数 1224 的可复算性 | **PASS** | 633 + 591 = 1224，四笔差额逐条列在 §2.3 |
| 唯一规则数 | **PASS** | 267（reach≥3 68 条 / reach≥5 41 条） |
| 夹具外壳是否补齐（confirm/conflict） | **NOT VERIFIED** | 两屏夹具仍只渲染 `TaskBody`，页头三件套与卡容器未参与比对；要补得先改夹具装配，本轮未做 |
| `sync-banners` 提示带是否真缺 | **NOT VERIFIED** | 需喂 status 触发条件才能判，mock 未构造；现有「缺 5」不能当作实现差 |
| autosync 分组结构差是否要改 | **NOT VERIFIED** | 属设计口径问题（稿平铺 vs 实现四段分组），已提 Chief 裁定，本轮不施工 |
| `npm run typecheck` / `npm run build` | **NOT VERIFIED** | 本轮只改 `audit/`（夹具、映射、报告），未动 `src/**` 与 `*.module.css`；按下述纪律这两项应在**样式施工批次**跑，不在测量批次空跑 |

### 6.3 未做/未验的诚实交代

1. 上述 3 条 NOT VERIFIED 都不是「大概没问题」，是**确实没测到**，需要补夹具或补 mock 才能验。
2. `sync-banners` 的 13 行「改」全部来自 `errorBanner` 一条组件，**样本极少**；不要把它当独立屏结论用。
3. 267 条唯一规则里，reach=1 的有 199 条，几乎全在 `sync-settings`（58 条折叠）/ `sync-autosync`（102）/ `sync-push-preview`（130）三个弹窗族。这三屏是本轮新增覆盖，逐条还没有视觉复核。
4. `sync-settings` 的 298 行里有 28 条是尺寸类（`geometry`），改之前要先确认稿的列宽是不是真的要用（12 个区段行 × 文案长度差异会互相影响）。

---

**PASS**（13/13 出数、施工单可执行、差额可复算；3 项 NOT VERIFIED 已逐条写明原因与继续验法）

退出码：`style-diff` 13 屏全部 `0`；聚合脚本 `0`。
