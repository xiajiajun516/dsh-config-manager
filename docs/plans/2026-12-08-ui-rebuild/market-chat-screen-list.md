# market / chat 设计稿屏清单（第三版，2026-12-09）

设计空间：`.tmp/design/market-chat/`（第 6 个设计空间，独立目录）。

**进度：9 屏 / 48 个状态 + 3 屏暗色版（18 态）= 12 个 HTML 文件、66 个「屏×状态」实例，
全部 `check_design` 量过（1280×800），全部 `look_design` 抽查实看。**

## 0 冲突与有意偏离

**冲突 1（已按本轮口径）**：`market-chat-screen-gap.md` §三.1 写画幅 `564×720`；本轮要求
`1280×800`（槽位 `610×688`），本次按 `1280×800`。

**偏离 1（裁决 1：真实位置优先）**：chat 三屏画在**会话区 / 右侧栏**（外壳的 `.dsh-chat`），
并把设置弹窗收起。chat 的真实曲面不是 `settings.section`，是 `conversation.chat.node` 与
`sidebar.right.pane.tab`；塞进设置槽位虽能让 checker 归零，但画出来不是用户看到的样子。

**偏离 2**：导入页 6 态含「选择文件」与「执行中」，市场复核 5 步没有这两步
（文件由市场下载、执行与确认同一动作）。每屏的`provenance` 注释都写了这一行。

## 1 已知豁免（checker 命中，但不改画面）

`check_design` 对这 5 个文件报「外壳被改动」（`div.dsh-app` 的结构里多了内容节点）。
判定标准未降低 —— 这是**已知豁免**，逐条如下：

| 文件 | 命中状态数 | 为什么是有意偏离 |
|---|---|---|
| `chat-entry.html` | 6 | 用户消息节点渲染在 `.dsh-chat`（`conversation.chat.node` 槽位），不在设置分区 |
| `chat-rollback-preview.html` | 5 | 回退预览是盖在会话上的弹窗，背后必须是会话区 |
| `chat-rollback-diff.html` | 4 | 「查看差异」进 `sidebar.right.pane.tab`（右侧栏形态）或弹在会话上 |
| `chat-rollback-preview-dark.html` | 5 | 同上（暗色副本） |
| **合计** | **20** | 全部为「动作行 / 回退对话框 / 差异栏不在设置槽位里」这一件事 |

实现侧依据：外壳文件一行未改（`_shell.html` 原样读入），只在本空间的 chat 屏里用一条
`html[data-surface="chat"] .dsh-scrim/.dsh-modal { display:none }` 收起弹窗，并把内容放进 `.dsh-chat`。

## 2 共用源待改（不是我的私有权）

1. **`sync-ui.css` 的 `.sy-btn-danger` 暗色对比度不足**：白字压 `var(--sy-danger)`，暗色下
   `--sy-danger = #ff9d94`，实测 **2:1**（要求 ≥ 4.5:1）。本空间已加私有补丁
   `[data-theme="dark"] [data-slot="main"] .sy-btn-danger { color:#2b0d0a }`，**源头仍要修**；
   产物库等用同一套类的空间同样受影响。
   产品侧等价物（`Button variant="danger"` / `.dangerButton`）是否同一个问题，需要设计系统官查。

## 3 待办（登记，不在本批）

- **`.hm-chip` 收敛到 `Badge`**：两种徽章形态并存（`Badge` 19px pill / `.hm-chip` 12px 方角 6px）。
  收敛方向是 `.hm-chip` → `Badge`（`Badge` 有守卫、有 DESIGN.md 名册；`.hm-chip` 是导入页私有类）。
  属导入页重构，不在本批；市场条目行**保持 `Badge`，不改**。

## 4 九屏 / 48 状态

| # | 文件 | 屏名 | 状态数 | 状态 | 依据 |
|---|---|---|---|---|---|
| M-1 | `market-browse.html` | 配置市场 · 浏览 | **5** | 有数据 / 分区筛选生效 / 读取中骨架 / 市场为空 / 目录读取失败 | Stitch `T-04` + `MarketPanel.tsx` |
| M-2 | `market-detail.html` | 条目详情 · 导入复核 | **8** | 分析结果 / 选择内容 / 解决冲突 / 确认导入 / 导入结果 / 下载并校验中 / 校验未通过 / 下载失败 | **照导入页**：`import.html` analyze·decide·confirm·done + `picker.html` + `import-detail.html` |
| M-3 | `market-myconfigs.html` | 我的配置 | **7** | 有数据 / 行内更多菜单 / 登录检查中 / 未登录 / 等待设备授权 / 已登录但空 / 列表拉取失败 | Stitch `T-05` + 三个子组件 |
| M-4 | `market-upload.html` | 上传 / 更新向导（页面级） | **6** | 选包 / 校验未通过 / 填表 / 更新模式 / 上传中 / 上传完成 | `MyConfigsWizard.tsx`；页面级 = 裁决 3 |
| M-5 | `market-install.html` | 装回本地 | **3** | 下载中 / 下载失败 / 五步对映 | `MyConfigsInstall.tsx`；6 步 = 下载 + 同一套五步 |
| M-6 | `market-dialogs.html` | 免责 / 删除确认 | **4** | 下载前免责 / 装回本地前免责 / 删除确认 / 删除中 | `ConfirmDialog` + Stitch `D-38` |
| C-1 | `chat-entry.html` | 用户消息 · 回退入口 | **6** | 可点 / 读取中 / 无点可回 / 回合未结束 / 收尾状态未知 / 渲染失败兜底 | `ChatEntryView.tsx` 动作行 + 六个禁用码；**无既有稿** |
| C-2 | `chat-rollback-preview.html` | 回退预览对话框 | **5** | 预览 / 无点可回 / 回退中 / 失败 / 已回退 | `RollbackReviewDialog.tsx`；Stitch `D-24` 近似 |
| C-3 | `chat-rollback-diff.html` | 回滚差异 | **4** | 右侧栏形态 / 弹窗形态有差异 / 无差异 / 差异过大截断 | `RollbackDiffTab.tsx` + `RollbackDiffPane`；Stitch `D-05` 近似 |

暗色：`market-browse-dark.html`（5）、`market-detail-dark.html`（8）、`chat-rollback-preview-dark.html`（5）。

## 5 2026-12-09 第二轮裁决的落地

| 裁决 | 落地 |
|---|---|
| 1 真实位置优先 | 见 §1；20 条「外壳被改动」登记为已知豁免 |
| 2 供应链警示用明细行 | `market-detail.html` 的 `preview` 态：`sy-alert-warn` 只留一句结论，下面用 `.hm-comp-row` 四行（审核 / 来源 / 下载时间 / 作者自述） |
| 3 徽章不收敛 | 条目行保持 `Badge`（`.mc-badge`）；`.hm-chip` 收敛登记为待办（§3） |
| 4 一键回滚右移 | `result` 态：`完成`（primary）在左、`一键回滚`（danger）在它右侧，说明文字先出现在最左 |

**C-1 可评审性修复**（本轮必修）：设置弹窗收起 → 会话区 + 输入区完整可见；顶部一行图例说明动作行由
「时刻 + 复制 + ↺」组成；两条用户消息对照（更早的那条用虚线占位写「动作行（悬停才显）」）；
右对齐标注指着 ↺ 说「最后一条常亮、↺ 就是回退入口」。

**C-3 形态补齐**：新增 `sidebar` 态（右侧栏 `sidebar.right.pane.tab`，不弹窗）；
`files / empty / truncated` 保留弹窗形态（背后模糊）。

## 6 导入页样式复用（硬约束）

`build-pages.mjs` 生成三份共享样式，唯一源都在别的空间：
`dsh-shell.css` / `sync-ui.css` ← `.tmp/design/sync-page/`；**`home-ui.css` ← `.tmp/design/home-page/`**。

M-2 / M-4 / M-5 的每一块都用 `home-ui.css` 现成类，私有层没重画一件：
`.hm-wire-steps`（步骤条）/ `.sy-head`（标题块）/ `.hm-card*`（卡片）/ `.hm-comp-row`（明细行，
含供应链警示的四行）/ `.hm-chip-row`（摘要芯片）/ `.hm-tree`+`.hm-tgroup/.hm-trow/.hm-tchild`（勾选树）/
`.hm-conflict`+`.hm-choice`（冲突）/ `.hm-run-*`+`.hm-log*`（进度与日志）/ `.hm-action-row` / `.hm-drop` /
`.hm-field`（表单）。

私有层只剩市场与聊天独有的：仓库行、条目行、登录卡、上传卡、我的配置行、免责弹窗修饰、
聊天动作行 / 图例 / 评审标注 / 宿主渲染位、文件清单、diff 块、右侧栏、深色危险按钮补丁。

## 7 组件对映（实现里真有的那几个）

| 实现原语 | 稿里画成 |
|---|---|
| `Badge` | `.mc-badge`（19px pill，四态色） |
| `Banner` | `.sy-alert`（warn / danger / info） |
| `Button` | `.sy-btn` / `-primary` / `-danger` / `.sy-link-btn` |
| `Chip` | `.hm-chip`（导入页摘要芯片） |
| `Empty` | `.hm-empty` / `.mc-empty` |
| `Segmented` | `.mc-seg`（两个描边胶囊） |
| `Stepper` | `.hm-wire-steps`（**以导入页稿为准**；实现需把 `Stepper` 的渲染对齐这套外观） |
| `ContentPicker` | `.hm-tree` |
| `ConflictList` | `.hm-conflict` + `.hm-choice` |

## 8 排稿口径

- 画幅 `dshplugin 1280x800`，槽位 `610×688`，内容区 `562×666`。
- 多状态一律 `<meta name="dsh-states">` + `[data-state] [data-for~=…]` 分流，不拆文件。
- 样式三份全部生成（勿手改）+ 一份私有；私有层每条选择器以 `[data-slot="main"]` 开头，
  颜色只走 `--sy-*` / `--dsh-*`。
- 暗色：`<html data-theme="dark">`。
