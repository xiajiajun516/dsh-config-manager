# sync-diff / sync-restore 结构差方案（只出方案，不动代码）

- 取证脚本：`audit/sync-structure-probe.mjs`（读两侧 DOM，判据 `[role="dialog"]` / `[data-cm-dialog]` / `[class*="dialogMask"]`）
- 取证时间：2026-12-09 22:2x，`git log -1` = `c793695a`
- 本轮**零代码改动**：没碰 `*.module.css`、没碰 `src/**`、没碰 `.tmp/design/**`

---

## 0. 一句话结论

**两屏不是同一类问题，工兵那句「两屏都是模态框结构差」只对了一半：**

| 屏 | 稿是不是弹窗 | 实现是不是弹窗 | 判定 |
| --- | --- | --- | --- |
| `sync-diff` | **不是**（全态都没有遮罩/弹窗，是页内区块 562×558） | 是（`[role=dialog]` 1 个，514×398，外覆 562×664 遮罩） | **真结构差** |
| `sync-restore` | **是**（`data-state=files` 时遮罩 + 弹窗 520×661） | 是（514×222） | **口径差 + 内容差**，结构本身没错 |

所以：
- `sync-diff` → 值得做结构改造（方案 A）。
- `sync-restore` → **先别改结构**。它的 80% 里有一大块是「拿实现弹窗去比稿的默认态页面」，先把比对口径和内容行数修对，可能就到 40% 以内。

---

## 1. 现状取证

### 1.1 `sync-diff`：稿是页内区块，实现是模态框

**稿**（`.tmp/design/sync-page/sync-diff.html`，1280×800 视口下槽位）：

```
[data-slot="main"] > .sy                      562 × 558，x=453 y=87
                     ├ .sy-head               （.sy-title「差异预览」+ .sy-meta + 关闭图标）
                     ├ .sy-chips              （7 个筛选 chip：全部/新增/双方都有/仅本地/仅远端/冲突/不可比）
                     └ .sy-diff-list
                          └ .sy-diff-group × N（.sy-diff-gh 组头 + .sy-ch-badge + .sy-diff-row）
                               └ .sy-diff-row（.sy-file 等宽路径 + .sy-diff-meta + .sy-btn）
```

- `.sy-veil` = **0 个**，`.sy-dialog` = **0 个**（对 5 种 `data-state` 全试过，见 §1.3）。
- 可见标记实测：`sy-chip` **7** / `sy-diff-row` **6** / `sy-file` **6**。

**实现**：

| 环节 | 位置 |
| --- | --- |
| 谁打开 | `SyncPanel.tsx:1230` `const [diffOpen, setDiffOpen] = useState(false)`；`:1305` `onOpenDiff={() => setDiffOpen(true)}` |
| 谁渲染 | `SyncPanel.tsx:1425` `<SyncDiffDialog open={diffOpen} … />`（**挂在 `SyncPanel` 的根 div 里**，不是路由） |
| 弹窗组件 | `src/client/sync/dialogs/SyncDiffDialog.tsx` → `<Modal open wide>`（`Modal.tsx:124` `Dialog.Overlay className={css.dialogMask}`，`:141` `data-cm-dialog`）→ 内部 `SyncDiffView` |
| 覆盖关系实测 | `[role="dialog"]` **1**；`[data-cm-dialog]` **514×398 @(-49,-33)**；`[class*="dialogMask"]` **562×664 @(0,0)** ⇒ 遮罩铺满整个槽位，内容居中盖住页面 |

弹窗里已用的类：`dialogContentCenter` / `dialogCard` / `dialogWide` / `dialogHeaderRow` / `segItem`（筛选写成分段控件，稿是 7 个 chip）/ `statRow` / `card` / `reportList` / `dialogFooter`。
内容行数：实现 5 行 vs 稿 6 行（`sy-diff-row`）。

**结论**：稿没有任何「遮罩 + 居中卡片」的语义，实现整屏盖住。这是**容器语义不同**，不是样式值问题 —— 样式改不到（遮罩始终 100% 覆盖）。

### 1.2 `sync-restore`：两边都是弹窗，但比的是两个不同的东西

**稿**（同一文件里有 5 个态：`pick` / `files` / `filesdiff` / `confirm` / `result`，靠 `data-state` 切换）：

| 稿的 `data-state` | 遮罩 | `.sy-dialog` 盒子 | 可见内容 |
| --- | --- | --- | --- |
| （未设置，即 style-diff 现在拿到的） | 否 | **0×0（不渲染）** | 页面 562×591：3 个 `.sy-rs-item`（快照列表）+ 2 个 `.sy-file` |
| `pick` | 否 | 0×0 | 同上 |
| **`files`** | **是** | **520×661 @(380,70)** | 9 个 `.sy-rs-frow`（文件行） |
| **`filesdiff`** | **是** | **520×740 @(380,30)** | 9 个 `.sy-rs-frow` + 展开的差异行 |
| `confirm` / `result` | 是 | 另一组 `.sy-dialog`（`.sy-dialog` 共 15 处，含 head/body/foot 变体） | — |

**实现**：`SyncPanel.tsx:1235` `restoreOpen` → `:1428` `<SyncRestoreDialog>` → `<Modal>`；实测 `[data-cm-dialog]` **514×222**，内容 5 行。

**结论**：`restore` 在稿里**本来就是弹窗**。80% 的主要成因不是「稿是页内区块」，而是：

1. **口径错配**：style-diff 载入设计稿时**从不设置 `data-state`**，于是拿到的是「页面态（快照列表）」，而夹具点「回到某一版」开的是「弹窗态」——两边量的是两个不同的界面。
2. **内容差**：稿 `files` 态弹窗高 661、9 个文件行；实现弹窗高 222、5 行。高度差 3 倍。

### 1.3 一条系统性问题（影响面比这两屏大）

`style-diff.mjs` 载入设计稿的流程（`:217-219`）是 `goto` + `waitForTimeout(300)`，**没有给设计稿设 `data-state`**。而 design 的状态分流全部写成：

```css
[data-slot="main"] [data-for] { display: none; }
[data-state="files"] [data-slot="main"] [data-for~="files"] { display: flex; }
```

⇒ 凡是 `data-for` 门控的稿内容，**现在已经全部测不到**（不是这两屏独有）。`sync-restore` 只是第一个被它坑到 80% 的屏。

第一次尝试用 `?state=files` 查询参数无效（页面里没有读 URL 的脚本），必须 `document.documentElement.dataset.state = 'files'` 才生效 —— 这一点已实测确认（`p1..p5` 那套 token 是别的页的规则，不要照抄）。

---

## 2. 改造方案

### 2.1 `sync-diff`：两个备选

#### 方案 A：模态框 → 页内区块（推荐）

- **做法**：把 `SyncDiffDialog` 从 `Modal` 里拆出来，`SyncPanel` 直接渲染成「页内子视图」：
  1. `SyncDiffDialog.tsx` 去掉 `<Modal>` 壳，只留数据获取（`previewDiff` / loading / failed）与内层 `SyncDiffView`，改名 `SyncDiffPanel`（或保留文件名，只改壳）；
  2. `SyncPanel.tsx:1425` 改成条件渲染 —— 打开期间用 `.sy` 等价容器（复用现有 `viewBody` 或其同步页作用域类）铺在页面上，顶部给 `headRow` + 关闭按钮；
  3. 关闭路径仍是 `setDiffOpen(false)`，不需要路由。
- **要动的 tsx**：`sync/dialogs/SyncDiffDialog.tsx`（拆壳，约 −20 行）、`sync/views/SyncPanel.tsx`（1 处挂载 + 1 个容器）。
- **要动的 CSS 类**：**尽量 0 个新类** —— 顶部头用 `headRow` / `sectionTitle` / `sectionSubtitle`，列表沿用 `card` / `reportList`（现在弹窗里已经在用）。如果确实需要容器，加 1 个同步页作用域类（与工兵这轮 ①②③ 的作用域类同一思路）。
- **影响几屏**：只 1 屏（`sync-diff`）。不影响其他任何页面。
- **能否分批**：能。第一批「拆壳 + 页内挂载」就能出图；第二批再调 chips（7 个 chip vs 现在的 `segItem` 分段控件）与行数。
- **参考先例**：仓库里已有完全同型的做法 —— `TaskShell`（`task/TaskShell.tsx`）就是「全宽侧滑面板 + `.taskHead` + `.taskBody`」，`role="region"` 而不是 `role="dialog"`，注释里写明「不用 role=dialog：导航条仍可点，这不是模态对话」。**照它写，焦点/回退语义都是现成的。**

#### 方案 B：保留模态框，只让它「看起来像区块」

三种低成本变体与各自上限：

| 变体 | 做法 | 还原度上限（推算） |
| --- | --- | --- |
| B1 自动打开 | 进差异页即开 —— **已经是这样**（点「先看差异」就开），等于没改 | 不变 |
| B2 撑满槽位 | `cardStyle` 改成 `width: 100%; height: 100%`，去掉居中留白；遮罩背景改透明 | 能消掉「四周露出底页」的差，但 `.sy` 的 562×558 与遮罩的 562×664 仍差 106px，且圆角/阴影语义不合 |
| B3 去遮罩 | `Modal` 换掉遮罩层（改 `Modal` 会波及 21 个调用方，**不可取**） | — |

**方案 B 的硬上限**：`compare_design` 是按像素算的，遮罩与卡片阴影/圆角的差异始终存在；且 `Modal` 自带 `role="dialog"` + `aria-modal` + 焦点陷阱，视觉上改不掉「这是个弹窗」。**推算天花板约 25–35%**，到不了门。

#### 推荐：方案 A（diff）

理由三条：
1. 稿的语义就是「只读预览页」，不是「打断式确认」——`dialogMask` 覆盖整屏是在为一个只读内容付模态代价。
2. 仓库已有 `TaskShell` 这个同型先例，不需要发明交互。
3. 改动面小（2 个 tsx、0–1 个 CSS 类），且**影响面只有 1 屏**，风险可控。

### 2.2 `sync-restore`：先修口径，别急着改结构

**结论：本轮不建议做结构改造。** 按下面两步走，第 1 步几乎零风险、且能立刻量出还剩多少是真差。

#### 第 1 步（必做，成本最低）：把比对口径修对

- `style-diff` 加一个 `--design-state <token>` 参数：载入设计稿后 `document.documentElement.dataset.state = token`，再开始量。
- 对 `sync-restore` 用 `--design-state files`（或 `filesdiff`），对 `sync-confirm`/`sync-conflict` 等有 `data-for` 的屏同样需要各自的 token。
- 这**不是**为了让数字好看：现在拿「页面态」比「弹窗态」，任何 CSS 改动都测不出真实效果。

#### 第 2 步（视第 1 步结果决定）：内容补齐，而不是改结构

稿 `files` 态弹窗 661 高、9 个文件行；实现 222 高、5 行。差异在**内容量与分组**，不在「弹窗 vs 区块」。

- 要动的地方：`SyncRestoreDialog` / `SyncRestoreViews`（快照 → 文件行的展开层级）。
- 这一步是「加内容 / 加分组的渲染」，可能与 `night-sync.md` §5 的 C 系列（结构差）同类，属实现改造清单，不是 CSS 单。

**为什么不推荐把 restore 也改成页内区块**：稿自己就是弹窗（520×661、有遮罩），改成页内区块等于**离开稿**。工兵那句「稿画成页内区块」对 restore 不成立。

---

## 3. 风险与回滚

### 3.1 改结构会动到的交互（逐条）

| 风险 | 现在谁提供 | 改成页内后 | 处置 |
| --- | --- | --- | --- |
| ESC 关闭 | Radix `Dialog` 内置 | 失去 | 照 `TaskShell` 的 `onKeyDown` + `escToClose` 写（只读视图可开） |
| 焦点陷阱 | Radix `Dialog` | 失去 | 只读预览不需要陷阱；用 `tabIndex={-1}` + 打开时 `focus()`（TaskShell 现成） |
| 点遮罩关闭 | Radix `Dialog` | 失去（没遮罩了） | 页内视图改为「顶部关闭按钮 + 返回」，与 `TaskShell` 一致 |
| `aria-modal` / `role=dialog` | Radix | 变为 `role="region"` | 与 TaskShell 同口径；屏幕阅读器语义从「模态」变「区域」，属于**语义变更**，要写进 CHANGELOG |
| body 滚动锁定 | Radix | 失去 | 页内视图本身在 `SyncPanel` 的滚动容器里，不需要锁 |
| `onClose` 调用方 | `setDiffOpen(false)` | 不变 | 不用改 |
| 差异数据每次打开重取 | `useEffect([open])` | 需要改成「进入子视图时取」 | 保留同一语义：`view === 'diff'` 时取一次 |

### 3.2 一次提交可回退的切分建议

| 批次 | 内容 | 可单独回退 | 验证 |
| --- | --- | --- | --- |
| **D1** | 只加 `style-diff --design-state`（审计工具，不碰产品代码） | 是 | 用 `sync-restore --design-state files` 重跑，看「改」条数变化 |
| **D2** | `SyncDiffDialog` 拆壳 + `SyncPanel` 页内挂载（`sync-diff` 1 屏） | 是（`git revert` 单提交） | `compare_design` 量 `sync-diff`；`typecheck`/`build`/`check:css` |
| **D3** | diff 的 chips 换成 7 个 chip、行数补齐 | 是 | 同上 |
| **D4** | restore 内容补齐（文件行/分组），**不改结构** | 是 | `--design-state files` 重跑 + `compare_design` |

**回滚口径**：D2 是唯一的结构改动，单提交、单屏，`git revert <sha>` 即回到模态框；D1/D3/D4 都是加法，可独立回退。

---

## 4. 量的预期（**推算，不是实测**）

| 屏 | 现状（工兵实测） | 预计 | 依据 |
| --- | --- | --- | --- |
| `sync-diff` | **67.9%** | 方案 A 落地后 **12–20%** | 遮罩 562×664 整屏覆盖的差会归零；尺寸从 514×398 变 562×558，与稿 562×558 一致；剩余差来自 chips 形状（7 chip vs segItem）、行内容、等宽字体（`mono` 作用域类这轮已在做） |
| `sync-restore` | **80.0%** | 只做第 1 步（口径）：**40–55%**；再加第 2 步（内容补齐）：**20–30%** | 弹窗盒子 514×222 vs 稿 520×661；9 行 vs 5 行。口径修正消掉「页面 vs 弹窗」的整块错配，内容补齐再消高度与行数差 |

**这两行都是推算**，算式只用上面实测到的盒子/行数，没有跑过 `compare_design`。D1 之后可以立刻拿真实数字替换。

---

## 5. 与 `night-sync.md` §5 的交叉引用（不重复正文）

| 条目 | 与本文关系 |
| --- | --- |
| §5-C1 `sync-confirm`/`conflict` 计数摘要无独立元素 | 同属「稿有语义块、实现用一行 hint 代替」；与本文 §2.2 的「内容补齐」同一类解决路径（加渲染，不加选择器） |
| §5-C2 `sync-confirm` 缺 5 条文件路径 | 与 §2.2 第 2 步同源：实现的任务体里 `[class*="mono"]` 为 0，缺的是路径信息本身 |
| §5-C3 `sync-conflict` 用扁平行代替 3 张卡 | 同类容器语义差；若将来做，可复用本文 D2 的「拆壳 + 页内挂载」手法 |
| §5-A1 `sync-autosync` 平铺 8 行 vs 四段分组 | 无关，属分段容器取舍 |
| §5-A2 「待归位」计数口径 | 无关，属计数函数 |

**新增一条待办（本文独有）**：`style-diff` 缺少 `--design-state`，导致所有 `data-for` 门控的稿内容测不到。这条影响的不止 sync 空间，环境页 / 首页的 `data-for` 屏要用之前都得先修。

---

## 5.5 `sync-conflict` 结构方案（2026-12-09 第二轮补，只出方案）

**现况 11.1%，差 1.1pp 进门**；本轮先把夹具数据修对，实测 **↓10.4%**（详见下）。

### 5.5.1 现状取证（DOM 实测，不是看代码猜）

**稿**（`sync-conflict.html` @ `data-state="view"`）：

```
[data-slot="main"] .sy
  ├ header.sy-head          标题「冲突详情」+ .sy-meta（config/settings.json · 两边改了同一段）+ 关闭
  └ .sy-conf3                grid，实测 grid-template-columns: 562px（**单列**）
       ├ section.sy-card     562×155 @ y=159   ← head 560×37（.sy-ch-name「本地」 + .sy-ch-badge「sha256:4b1d…」）
       │                                        + pre.sy-code 560×116（4 行 JSON）
       ├ section.sy-card     562×155 @ y=323   ← 「远端」+ sha256:9f3c…
       └ section.sy-card     562×155 @ y=488   ← 「共同祖先」+ sha256:2a0e…
  （卡间距实测 9–10px；底部 .sy-acts「只读，不在这里做选择 / 返回差异」）
```

**实现**（`SyncConflictDetail.tsx`，被 `SyncConfirmView` 内联渲染在**合并任务面板**里）：

```
section.taskPanel（TaskShell：返回同步 / 从远端合并到本机）
  ├ 步骤条 stepper（逐项确认 → 确认 → 执行 → 完成）
  ├ 兼容性徽章行（兼容性：优秀 / 需人工决策 / 采用远端 8/9 / 警告×1）
  ├ hint 行（勾选 = 导入该项…）
  ├ 批量按钮行（全部保留当前配置 / 全部使用备份配置）
  ├ 分组头 .conflictGroupHead（设置 11 项未采纳 / 全部保留本机 / 全部用远端）
  └ .conflictDetail  484×330 @ (39,299)   ← **card 数 = 0**
       ├ .conflictPreviewRow  460×58   ← .conflictPreviewLabel「本地」 + pre.conflictPreviewText
       ├ .conflictPreviewRow  460×59   ← 「远端」
       ├ .conflictPreviewRow  460×59   ← 「共同祖先」
       ├ .conflictPreviewRow  460×78   ← 「差异」
       └ .conflictPreviewRow  462×56   ← 「对象级逐字段对比」+ hint「暂无数据源…」
```

**三处差，按面积排序**：

| # | 差 | 量级（实测） |
| --- | --- | --- |
| 1 | **容器**：稿是**专用页**（头 + meta + 3 卡占满 562 宽）；实现是**合并任务面板**（步骤条/徽章/hint/批量按钮/分组头 + 冲突块缩在 484 宽里） | 宽度 484 vs 562（左右各内缩 ~39px）、外加 4 段稿里没有的 chrome |
| 2 | **形态**：稿 3 张卡（head 37 + code 116）；实现 3 条扁行（label 与 pre 同排） | 每条 58 vs 155 高；x 从 61 起 vs 稿 16 |
| 3 | **散装件**：稿有 `sha256:…` 徽章（3 个）、`sy-acts` 底条；实现有「差异」「对象级逐字段对比」两条稿里没有的行 | 徽章无数据源（见 5.5.3） |

### 5.5.2 本轮先修的那件（夹具数据，已做）

稿的 `.sy-code` 是**四行 JSON**（116px），而夹具原来喂单行字符串（`'"theme": "light"'`）⇒ 实现侧 `pre` 只有 **19px**，卡片/行怎么对齐都差 97px/侧。**这种「夹具文本形状与稿不同」会伪装成结构差。**

改法（只动 harness）：`local/remote/ancestor` 改成 `JSON.stringify({ theme, fontSize, codeFontSize }, null, 2)`。
实测：实现 `pre` 19 → **96px**，`compare_design` **11.1% → 10.4%**（−0.7pp）。`style-diff` 条数不变（56，因为比的是声明不是位置）。

### 5.5.3 改造方案（三个备选，推荐 C）

| 方案 | 做法 | 要动 | 推算结果 |
| --- | --- | --- | --- |
| **A 专用页** | 冲突详情从任务面板里独立成一屏（头 + meta + `.sy-conf3` 三卡），任务面板只留入口 | `SyncConflictDetail.tsx` 重写容器 + `SyncConfirmView` 拆出 `view` 态 + 1 个新挂载点 + 新 CSS 类（卡/网格/代码块）+ 需要 `sha256` 数据源 | **可能进门**（<10%） |
| **B 只换卡** | 保留任务面板，把 3 条扁行改成 3 张卡（head + code），加 sha 徽章 | `SyncConflictDetail.tsx`（~30 行）+ 3–5 个 CSS 类 | **进不了门**：宽度仍 484（任务体有内距）、卡在 panel 内偏左 39px；且徽章无数据源 |
| **C 记结构差、不占队位**（推荐） | 不动实现，把它记进「结构差清单」 | — | 10.4% 保留在册 |

**推荐 C 的理由（用数字，不是判断）**：
1. 现在差的 0.4pp 不是「三张卡」造成的 —— B 做完，卡宽仍是 **484 vs 562**，横向整体错位 ~39px，这一块比卡形态本身更大。
2. 稿的 head 右侧是 `sha256:…` 徽章，而 `ConflictPreviewInput` 只有 `{local, remote, ancestor, diff}`（`src/ui/sync/sync-conflict-preview.ts:12-17`），**没有 hash 字段**；要补徽章得往上扩数据契约（到 engine 的 `pendingMerge`），不是渲染层能解决的。
3. 同一份数据在实现里被两处消费（`SyncConfirmView` 内联 + 冲突详情），改渲染会同时影响 `sync-confirm`——一屏的 0.4pp 要牵两屏，性价比不成立。

⇒ **「这三张卡救不了这屏」**：真正的门是「专用页 vs 任务面板」的容器选择，那是产品级决定（要不要为冲突单独开一屏），不该在夜里动。

### 5.5.4 风险（若将来走 A）

| 风险 | 说明 |
| --- | --- |
| 数据分组逻辑 | `conflictPreviewSections()` 是纯函数（`src/ui/sync/sync-conflict-preview.ts`），**同一份数据换渲染**，不涉及取数；风险低 |
| 与 `sync-confirm` 的耦合 | 冲突块内联在 `SyncConfirmView` 里（`view` 态由点击「看三方」进入），拆成独立页要同时改 `SyncConfirmView` 的态机 |
| 与 `sync-diff` / `sync-main` | 只共享 `conflictPreviewSections` 与 CSS 类，**不动这两屏的渲染**；`sync-main` 的冲突徽章计数不受影响 |
| 最小可逆切分 | 可先做「2 张卡」看效果（本地/远端），确认方向后再加祖先卡；单屏单提交，`git revert` 即回 |

---

## 5.6 顺带：sync 侧映射状态（结论：已清理干净）

14 屏里剩下的「缺」共 8 条，逐条看过，**没有一条是映射写错**：

| 屏 | 缺 | 性质 |
| --- | --- | --- |
| `sync-conflict` | `sync-meta` 1→0、`sync-card` 3→0 | 元素不存在（专用页的头/三卡）→ 结构差 |
| `sync-confirm` | `sync-meta` 1→0、`sync-file` 5→0 | 同上（头 + 路径行，见 §5-C1/C2） |
| `sync-main` | `sync-alert-warn` 1→0、`sync-badge` 4→2 | 前者=夹具没喂失败态；后者=**真实计数差**（稿 4 徽章、实现 2） |
| `sync-diff` | `sync-badge` 5→4、`sync-file` 6→5 | 真实计数差（各少 1 个元素），不是选择器问题 |
| `sync-banners` | `sync-alert` 3→0 / `sync-alert-soft` 2→0 | 提示带目录屏，实现不渲染（已判「假缺」） |
| `sync-channel-config` | `sync-alert-soft` 1→0 | 稿的信息带在实现里无同类（实现那条是 warn） |

⇒ **sync 侧映射已清理干净**，剩下的都是「元素不存在」或「真实计数差」，改映射只会把真差藏起来。

---

## 6. 验证与判定
| 项 | 判定 | 依据 |
| --- | --- | --- |
| `sync-diff` 是否为真结构差 | **PASS（是）** | 5 种 `data-state` 全试，`.sy-veil` / `.sy-dialog` 计数均为 0；实现侧遮罩 562×664 覆盖整槽位 |
| `sync-restore` 是否为结构差 | **PASS（否，是口径差）** | `data-state=files` 下稿有遮罩 + 520×661 弹窗；两边都是弹窗 |
| 覆盖关系（`[role=dialog]` 判据） | **PASS** | diff/restore 各 `[role=dialog]`=1、`[data-cm-dialog]` 各 1 |
| 稿弹窗态的可测性 | **PASS** | `documentElement.dataset.state='files'` 后 `.sy-dialog` 由 0×0 变 520×661 |
| 方案 A 的改造面 | **PASS（已列清）** | 2 个 tsx、0–1 个 CSS 类、1 屏 |
| 量的预期 | **NOT VERIFIED（推算）** | 只用盒子/行数推算，没跑 `compare_design`；D1 后可替换为实测 |
| 交互风险是否穷尽 | **NOT VERIFIED** | 只按 Radix `Dialog` 与 `TaskShell` 的差异列了 7 条；深链 / 浏览器后退行为没验（当前实现无路由，理论上不受影响，但没实测） |

**本轮零代码改动**：`git status` 里 `*.module.css` / `src/**` / `.tmp/design/**` 均为 0 命中。

**PASS**（取证 + 方案 + 风险 + 回滚切分齐备；一条关键结论纠正了「两屏同型」的前提）
**NOT VERIFIED**（两处量的预期为推算；交互风险未做真机验证 —— 按 Chief 指示本轮不动代码，等用户看方案）

---

## 7. `sync-conflict` 10.45% 的构成重估（夹具修正后，只读）

- 基线 `HEAD 4d03a0ab`；`pixel-diff --space sync-page --screen sync-conflict --clip slot`，默认 280ms 与 `--settle 1600` **同为 10.45%**（无入场动画，稳定帧）
- 稿 baked 档 `view`（`<html data-state="view">`，`dsh-states` 声明 `view / resolve / norender`）

### 7.1 四块构成（按稿的块切带，两侧同坐标，加总 = 10.45）

| 块 | 稿的盒子 | 占屏 | 残差 | **pp** |
| --- | --- | ---: | ---: | ---: |
| `sy-head`（冲突详情头） | y=10 h=50 | 7.53% | 14.00% | **1.05** |
| `sy-conf3`（三卡区：本地 / 远端 / 共同祖先 + `pre.sy-code`） | y=72 h=485 | 73.04% | 10.58% | **7.73** |
| `sy-acts`（只读提示 + 返回差异） | y=568 h=53 | 7.98% | 9.81% | **0.78** |
| 块外（空隙/未覆盖） | — | 11.45% | — | **0.89** |
| 合计 | | | | **10.45** ✅ |

### 7.2 差的那 0.45pp 落在哪：**不在口径，在 `sy-conf3` 的结构差**

逐条排除，都有实测：

| 候选 | 实测 | 结论 |
| --- | --- | --- |
| 底页口径差（陷阱 3） | 两侧**都没有** `[data-cm-dialog]`（页面态），实现 `hasDialog=false` | **不成立** |
| 遮罩口径差 | 稿有 `.dsh-scrim` 全窗 `rgba(15,17,21,.24)`，但它在内容**之下**：6 个取样点两侧**全是 `255,255,255`** | **不成立** |
| 整体位移 | `translateY` 扫描：+6 → **10.16**、+10 → 10.30、+14 → 10.28、−6 → 10.38 | 最优只值 **0.29pp**，**不够**（且位移是诊断，不是修法） |
| 字号 | `taskBody{font-size:13px}` → **10.45（0.00pp）** | 不成立 |
| 文字是否偏深/偏粗 | `#root{opacity:.5}` → **8.99%（−1.46pp）** | 说明**实现文字比稿更深/更实**，这一层不是一条规则能补 |

`sy-conf3` 的 7.73pp 是**结构差**：稿是 **三张卡**（本地 / 远端 / 共同祖先，各 562×155，含 `sha256:…` 徽章 + `pre.sy-code` 四行 JSON）；实现是 **`TaskShell` 合并任务面板**（`taskHead` 45 + `taskBody` 619：步骤条 1–4、兼容性徽章、hint 行、批量按钮），三卡根本不存在。

### 7.3 结论

| 问 | 答 |
| --- | --- |
| 是不是「只差 0.45pp 的快达标屏」 | **不是**。0.45 是「总差剪掉整数门」的差，残差实际分布在 485px 高的结构块里 |
| 有没有一条 CSS 能补 0.45 | **没有**：位移上限 0.29pp、字号 0.00pp、口径项全不成立 |
| 有口径差要剔除吗 | **没有**——这屏两侧都是页面态，不含底页/遮罩口径差，10.45 是**干净的真实差** |
| 进门的唯一路径 | 把三卡（含 `pre.sy-code`）作为渲染单元补进 `SyncConflictDetail`（§5.5 的方案 C 反向）→ 属结构改造，需用户点头 |
| 建议 | **记「结构差、不排」**。它不是「差 0.45 的快达标」，而是「10.45 里 7.73 都在一个不存在的三卡结构上」 |

### 7.4 判定

| 项 | 判定 |
| --- | --- |
| 四块构成（加总对上 10.45） | **PASS**（1.05+7.73+0.78+0.89） |
| 0.45pp 归属 | **PASS**：不在口径，在 `sy-conf3` 结构差 |
| 三条口径候选排除 | **PASS**（无弹窗 / scrim 在内容下且取样全白 / 位移上限 0.29 / 字号 0.00） |
| 一条 CSS 进门 | **FAIL**：最优位移 10.16，仍差 0.16pp，且不是合法修法 |
| 补三卡后的真实像素 | **NOT VERIFIED**（未实现，属结构改造） |
