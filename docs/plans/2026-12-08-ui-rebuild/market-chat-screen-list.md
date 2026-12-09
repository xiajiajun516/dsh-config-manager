# market / chat 设计稿屏清单（第二版，2026-12-09）

设计空间：`.tmp/design/market-chat/`（第 6 个设计空间，独立目录）。

**进度：9 屏 / 47 个状态全排完，另出 3 屏暗色版（同一份内容 + `data-theme="dark"`）。
12 个 HTML 文件，实测 65 个「屏 × 状态」实例全部量过。**

## 0 冲突与偏离（先说清）

**冲突 1（已按本轮口径）**：`market-chat-screen-gap.md` §三.1 写画幅 `564×720`；本轮要求
`1280×800`（槽位 `610×688`），本次按 `1280×800`。564×720 会裁掉外壳。

**偏离 1（有意，需用户确认）**：chat 三屏（`chat-entry` / `chat-rollback-preview` /
`chat-rollback-diff`）**画在会话区**（外壳的 `.dsh-chat`），并把设置弹窗收起。
理由：回退入口的真实宿主位置是 `conversation.chat.node` 槽位，不在设置分区里；画在设置槽位里是错的曲面。
代价：`check_design` 会对这三屏报「外壳被改动」（外壳结构里多了内容节点），这是**预期**，不是缺陷。
若要求 checker 零命中，只能改画在设置槽位里 —— 那就不是真实位置了，需要用户二选一。

**偏离 2（有意，已标注）**：导入页 6 态含「选择文件」与「执行中」，市场复核 5 步没有这两步
（文件由市场下载、执行与确认同一动作）。稿里每一屏的 provenance 注释都写了这行差异。

## 1 九屏 / 47 状态

| # | 文件 | 屏名 | 状态数 | 状态 | 依据 |
|---|---|---|---|---|---|
| M-1 | `market-browse.html` | 配置市场 · 浏览 | **5** | 有数据 / 分区筛选生效 / 读取中骨架 / 市场为空 / 目录读取失败 | Stitch `T-04` + `MarketPanel.tsx` browse 分支 |
| M-2 | `market-detail.html` | 条目详情 · 导入复核 | **8** | 分析结果 / 选择内容 / 解决冲突 / 确认导入 / 导入结果 / 下载并校验中 / 校验未通过 / 下载失败 | **全部照导入页**：`import.html` analyze·decide·confirm·done + `picker.html` + `import-detail.html` conflicts |
| M-3 | `market-myconfigs.html` | 我的配置 | **7** | 有数据 / 行内更多菜单 / 登录检查中 / 未登录 / 等待设备授权 / 已登录但空 / 列表拉取失败 | Stitch `T-05` + `MyConfigsView`/`LoginCard`/`List` |
| M-4 | `market-upload.html` | 上传 / 更新向导（页面级） | **6** | 选包 / 校验未通过 / 填表 / 更新模式 / 上传中 / 上传完成 | `MyConfigsWizard.tsx`；页面级是裁决 3 后的新形态 |
| M-5 | `market-install.html` | 装回本地 | **3** | 下载中 / 下载失败 / 五步对映 | `MyConfigsInstall.tsx`；五步不重画，指向 M-2（裁决 4） |
| M-6 | `market-dialogs.html` | 免责 / 删除确认 | **4** | 下载前免责 / 装回本地前免责 / 删除确认 / 删除中 | `ConfirmDialog` 三处免责 + 删除二次确认；Stitch `D-38` |
| C-1 | `chat-entry.html` | 用户消息 · 回退入口 | **6** | 可点 / 读取中 / 无点可回 / 回合未结束 / 收尾状态未知 / 渲染失败兜底 | `ChatEntryView.tsx` 动作行 + `chat-entry-view.ts` 六个禁用码；**无既有稿** |
| C-2 | `chat-rollback-preview.html` | 回退预览对话框 | **5** | 预览 / 无点可回 / 回退中 / 失败 / 已回退 | `RollbackReviewDialog.tsx`；Stitch `D-24` 近似 |
| C-3 | `chat-rollback-diff.html` | 回滚差异 | **3** | 有差异 / 无差异 / 差异过大截断 | `RollbackDiffTab.tsx` + `RollbackDiffPane`；Stitch `D-05` 近似 |

暗色版：`market-browse-dark.html`（5 态）、`market-detail-dark.html`（8 态）、
`chat-rollback-preview-dark.html`（5 态），都是同一份 body + `<html data-theme="dark">`。

## 2 导入页样式复用（用户 2026-12-09 硬约束）

`build-pages.mjs` 现在生成**三份**共享样式，唯一源都在别的空间：

| 生成文件 | 唯一源 |
|---|---|
| `dsh-shell.css` | `.tmp/design/sync-page/dsh-shell.css` |
| `sync-ui.css` | `.tmp/design/sync-page/sync-ui.css` |
| `home-ui.css` | **`.tmp/design/home-page/home-ui.css`（本轮新增）** |

M-2 / M-4 / M-5 的每一块都直接用 `home-ui.css` 的现成类，私有层里**没有一件重画**：

| 画面 | 用的类 | 出处 |
|---|---|---|
| 步骤条 | `.hm-wire-steps` / `.hm-wire-step.is-on/.is-done` / `.hm-wire-n` / `.hm-wire-t` / `.hm-wire-line` | `import.html` |
| 页面标题块 | `.sy-head` / `.sy-title` / `.sy-meta` + `.sy-dot` | `import.html` |
| 卡片 | `.sy-card.hm-card.hm-card-auto` + `.hm-card-head/-title/-hint/-foot` | `import.html` |
| 明细行 | `.hm-comp-row` / `.hm-comp-name` / `.hm-comp-meta` | `import.html` |
| 摘要芯片 | `.hm-chip-row` / `.hm-chip` / `.hm-chip-info` / `.hm-chip-ok` | `import.html` |
| 勾选树 | `.hm-tools` / `.hm-rows.hm-rows-cap` / `.hm-tgroup` / `.hm-trow` / `.hm-tchild` / `.hm-chev` / `.hm-tname` / `.hm-tmeta` | `picker.html` |
| 冲突决策 | `.hm-scroll` / `.hm-conflict` / `.hm-conflict-head` / `.hm-choice` / `.hm-choice-on` | `import-detail.html` |
| 进度与日志 | `.hm-run-head` / `.hm-run-row2` / `.hm-run-bar` / `.hm-run-mark` / `.hm-log` / `.hm-log-line` | `import.html` running |
| 动作行 | `.hm-action-row` | `import.html` |
| 拖放区 | `.hm-drop` | `import.html` select |
| 表单 | `.hm-field` / `.hm-field-label` / `.hm-input` / `.sy-input` | `home-ui.css` |

私有层 `market-chat-ui.css` 只剩市场与聊天独有的块：仓库行、条目行（5 类徽章）、登录卡、上传卡、
我的配置行、免责弹窗修饰、聊天动作行、宿主渲染位、文件清单、diff 块。

## 3 组件必须是实现里真有的那几个

`MarketImportReview.tsx` 现用：`Badge` / `Banner` / `Button` / `Chip` / `Empty` / `Segmented` /
`Stepper` / `ContentPicker` / `ConflictList`。稿里的对应关系：

| 实现原语 | 稿里画成 |
|---|---|
| `Badge` | `.mc-badge`（19px pill，四态色）+ `.hm-chip`（导入页的摘要芯片） |
| `Banner` | `.sy-alert`（warn / danger / info） |
| `Button` | `.sy-btn` / `.sy-btn-primary` / `.sy-btn-danger` / `.sy-link-btn` |
| `Chip` | `.hm-chip` / `.mc-badge`（中性） |
| `Empty` | `.hm-empty` / `.mc-empty` |
| `Segmented` | `.mc-seg`（T-04/T-05 的描边胶囊） |
| `Stepper` | `.hm-wire-steps`（导入页的步骤条） |
| `ContentPicker` | `.hm-tree`（`.hm-tgroup/.hm-trow/.hm-tchild`） |
| `ConflictList` | `.hm-conflict` + `.hm-choice` |

**注意**：导入页稿的步骤条是 `.hm-wire-steps`，不是 `common/ui.tsx` 的 `Stepper` 原语形态 ——
按用户约束「以导入页稿为准」，稿里画 `hm-wire-steps`，并在 `market-detail.html` 的注释里标了
「实现需把 `Stepper` 的渲染对齐这套外观（或 `Stepper` 输出同结构的类）」。

## 4 待确认

1. **chat 三屏画在会话区**（设置弹窗收起）→ `check_design` 报「外壳被改动」。要真实位置还是要 checker 零命中？
2. **供应链警示的逐条来源行**（非官方审核 / 来源 URL / 下载时间 / 作者自述）导入页无对应块 ——
   稿里只画了 `sy-alert-warn` 横幅，逐条清单的载体要定（卡片？明细行？）
3. **`.mc-badge`（19px pill）** 与导入页 `.hm-chip`（12px/18px 方角 6px）是两种徽章形态。
   市场条目行沿用 `Badge` 原语 → 保留 pill；若要求全套统一成 `hm-chip`，条目行要重排。
4. **`result` 态的一键回滚是实心红**（`Button variant="danger"`），导入页 done 态没有这颗按钮 ——
   它是市场安全管道独有的回滚入口，位置与形态要不要压到次要层？

## 5 排稿口径

- 画幅 `dshplugin 1280x800`，槽位 `610×688`，内容区 `562×666`。
- 多状态一律 `<meta name="dsh-states">` + `[data-state] [data-for~=…]` 分流，不拆文件。
- 样式三份全部生成（勿手改）+ 一份私有；私有层每条选择器以 `[data-slot="main"]` 开头，
  颜色只走 `--sy-*` / `--dsh-*`。
- 暗色：`<html data-theme="dark">`（`dsh-shell.css` 与 `sync-ui.css` 都有对应覆盖，
  `home-ui.css` 全部消费变量，无需额外规则）。

---

## 6 定稿（2026-12-09，用户确认）

**用户原话：「market + chat 已经可以了，这个版本可以定稿了。」**

定稿对象：`.tmp/design/market-chat/` 的 **9 屏 + 3 暗色 = 12 个 HTML / 47 浅色态 + 18 暗色态**。
从这一刻起，这些稿是 market / chat 两页**实现的唯一视觉依据**；要改必须先经用户同意。

### 已验收的 5 处修复（本轮）

| 修复 | 证据 |
| --- | --- |
| 删掉两处区块 `h3`（「配置市场」/「我的配置」） | 页签已表明当前视图，只剩面包屑 → 页签 → 内容三段 |
| 每行实心红「删除」收进 `⋯` | 行内只留 更新 / 装回本地 / `⋯`；4 个红块消失 |
| 上传 / 更新向导改页面级 | 5 步页面级，不用 Modal |
| M-2 与 M-5 不合并，五步只画一次 | `market-install.html` 的 `same` 态即对映表 |
| C-1 只画动作行，气泡不画 | 稿里标注正文是宿主 `renderFactorySlot` 渲染 |

另 3 处自查修复也已验收：列表卡底边不再切半行、空作者不留孤立 `·`、登录卡三行改为 ok·中性·ok 有层级。

### 一条未结的技术债（不影响定稿，影响实现）

**`chat-entry.html` 的稿面在评审截图里仍不可读**：设置弹窗占满左侧，chat 内容只剩右侧的时间戳与两个图标。
稿内的结构（6 个状态、动作行三元素）是对的，但**视觉排布看不出来**。

处理方式：不重画稿，改为**把 C-1 的动作行规格写死成文字**，实现按文字 + 稿内结构走：

- 元素与顺序：`时刻` → `复制` → `回退`（↺），横排
- 间距：三元素之间 8px；动作行与正文间距 6px
- 尺寸：图标按钮 18px（`IconButton` 的 `sm` 档），时刻用 `--cm-fs-meta`
- 6 个状态各自置灰哪一个：`pending` 全灰 / `nopoint` 只剩复制 / `turnopen` 只剩复制 / `sessionunknown` 只剩复制 / `fallback` 全灰 + 一行兜底文案

**实现方按这段文字 + `ChatEntryView.tsx` 现有结构落地**，不再等新的稿。
