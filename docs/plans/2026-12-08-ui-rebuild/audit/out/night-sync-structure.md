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
