# market / chat 设计稿屏清单（2026-12-09，第一版）

设计空间：`.tmp/design/market-chat/`（第 6 个设计空间，独立目录；CSS 由 `build-pages.mjs` 从
`../sync-page` 生成，唯一源仍是同步页）。

**当前进度：market 已排 3 屏 / 17 个状态；market 还剩 3 屏；chat 3 屏未排。**

## 0 冲突声明

**冲突：`market-chat-screen-gap.md` §三.1 要求画幅 `564×720` / 本轮要求 `1280×800`（槽位 `610×688`），本次按 `1280×800`。**
理由：564×720 是旧口径，按它打开会裁掉 DSH 外壳；`[data-slot="main"]` 实测 610×688 与外框
（`.dsh-modal` 800×752 − 侧栏 − `.dsh-stop` 62 − 底边距 24）自洽，其余 5 个空间也都在这个画幅上。

## 1 market（6 屏）

| # | 屏名 | 进屏路径 | 结构摘要 | 状态数 | 依据 |
|---|---|---|---|---|---|
| M-1 | 配置市场 · 浏览 | 产物库「逛市场」→ `openTask('market')`，`subView='browse'` | 任务面板头（返回 + 标题）→ 子视图页签（两个描边胶囊）→ 区块标题 → 市场仓库行（拉取最新 / 浏览）→ 筛选卡（搜索跨两列 + 4 下拉两两一行 → 计数徽章 → 条目列表卡内滚） | **5**（已排） | Stitch `T-04`；结构以 `MarketPanel.tsx` 的 browse 分支为准 |
| M-2 | 条目详情 · 导入复核 | 列表「查看详情」→ 免责 → `downloadOpen=true`（页面级，不是弹窗） | 页头（条目详情 + 名称 + 返回列表）→ 供应链警示（恒展示，第 1 条恒 warn）→ 校验/分区/版本徽章行 → 影响摘要徽章行 → 五步指示 → 分步审阅（预览 / 选择内容 / 冲突 / 确认 / 结果） | **6**（已排） | Stitch `D-37`（确认步）+ `D-34`（免责）；五步取自 `MarketImportReview.tsx` 的 `Stepper` |
| M-3 | 我的配置 | 同页签第二个 | 任务面板头 → 页签（我的配置）→ 区块标题 → 登录卡（检查中 / 未登录 / 设备码 / 已登录三行徽章）→ 上传卡（单按钮）→ 已上传列表卡（卡头计数 + 刷新 + 行：名称版本 / 动作 / 徽章行） | **6**（已排） | Stitch `T-05`；结构以 `MyConfigsView` + `MyConfigsLoginCard` + `MyConfigsList` 为准 |
| M-4 | 上传 / 更新向导 | 我的配置「上传配置包」/ 行「更新」 | **弹窗**：选 zip → 校验 → 表单（名称 / 描述 / 类别 / 发布模式）→ 上传中 → 结果（含覆盖已有 / 收录 PR 链接） | 6（待排） | Stitch `D-36`；结构以 `MyConfigsWizard.tsx` 为准。**形态待确认**：它是 Modal，而同一条流程的前后两屏都是页面级 |
| M-5 | 装回本地向导 | 行「装回本地」→ 免责 → 整块取代列表 | 页头 → 下载 + 级联树勾选 + 冲突 + 执行导入（复用市场同一套 `MarketImportReview`） | 5（待排） | 无对应 Stitch 稿（`T-05` 只有列表）→ 按 `MyConfigsInstall.tsx` + `MarketImportReview` 推 |
| M-6 | 免责声明 / 删除确认 | 三个操作首次触发 / 行「删除」 | `ConfirmDialog` + 「不再提示」勾选（下载 / 上传 / 装回三个 key 分开记）；删除确认含 busy 防重 | 4（待排） | Stitch `D-38`（删除条目确认）→ 按现有 `ConfirmDialog` 形态重排 |

## 2 chat（3 屏）

| # | 屏名 | 进屏路径 | 结构摘要 | 状态数 | 依据 |
|---|---|---|---|---|---|
| C-1 | 用户消息 · 回退入口（行内） | 聊天里每条用户消息的动作行 | **只画动作行**：时刻 / 复制 / ↺ 回退。正文是**宿主接管位**（`renderFactorySlot('conversation.chat.user.content', …)`），稿里必须标「宿主渲染」 | 5（待排：可点 / 读取中 / 无点可回 / 回合未结束 / 收尾状态未知 / 渲染失败兜底） | **无 Stitch 稿** → 按 `chat-entry-view.ts` 的 6 个禁用码 + `ChatEntryView.tsx` 动作行推 |
| C-2 | 回退预览对话框 | 点 C-1 | 标题「回退预览」→ 勾选框（连文件一起回退）+ 范围汇总 → 文件清单（+ 行内差异） → 不可回退原因 → 点级告警 → 页脚（取消 / 回退） | 5（待排：预览 / 无点可回 / 执行中 / 失败 / 结果） | Stitch `D-24`（近似）；结构以 `RollbackReviewDialog.tsx` 为准 |
| C-3 | 回滚差异（查看差异） | C-2 文件行「查看差异」（有右侧栏时进右侧栏，没有则弹窗） | 差异表：文件头 + 统一 diff 行（红减绿增） | 3（待排：有差异 / 无差异 / 过大截断） | Stitch `D-05`（近似）；结构以 `RollbackDiffTab.tsx` + `RollbackDiffPane` 为准 |

## 3 本轮已排的 3 屏 / 17 状态

| 文件 | 状态 | 说明 |
|---|---|---|
| `market-browse.html` | 5 | default 有数据 / filtered 分区筛选生效 / loading 骨架 / empty 市场为空 / loadfail 目录读取失败 |
| `market-detail.html` | 6 | select 级联勾选 / confirm 确认导入 / result 导入结果 / loading 下载并校验 / invalid 校验未通过 / failed 下载失败 |
| `market-myconfigs.html` | 6 | list 有数据 / loading 登录检查中 / logged-out 未登录 / device 等待设备授权 / empty 已登录但空 / listfail 列表拉取失败 |

每屏都已用 `look_design` 逐状态实看，并核对 `<meta name="dsh-states">` 里每个状态在 CSS 里都有分流规则。

## 4 待确认（排下一批前请用户定）

1. **「配置市场」同屏出现三次**：侧栏入口标签 / 任务面板标题 / 区块标题。建议删掉区块标题那一行
   （M-1 的「配置市场」h3），但这是删可见元素，需要用户点头。现按实现原样保留。
2. **我的配置列表每行一个实心红「删除」**：4 行 4 个红块，是这一屏最抢眼的东西。建议改描边危险态
   或收进 ⋯ 菜单（`MoreMenu` 已经是原语）。现按实现原样保留。
3. **上传/更新向导是弹窗，前后两屏是页面级**：同一条流程两种形态。M-4 排稿前定统一成哪一种。
4. **M-2 与 M-5 共用同一个 `MarketImportReview`**：五步结构完全一样，是否合成一屏（两个入口、一套五步），
   省掉 5 个状态。
5. chat 的 C-1 只画动作行 —— 气泡正文不是我们的。若用户希望稿里连气泡一起看，需要说明那是宿主渲染，
   不是我们的实现依据。

## 5 排稿口径（给下一批和实现方）

- 画幅 `dshplugin 1280x800`，槽位 `610×688`，每屏 `<meta name="dsh-design" content="dshplugin 1280x800">`。
- 多状态一律 `<meta name="dsh-states">` + `[data-state] [data-for~=…]` 分流，不拆文件。
- 样式：`sync-ui.css`（生成，勿手改）+ `market-chat-ui.css`（本空间私有，每条选择器以
  `[data-slot="main"]` 开头，颜色只走 `--sy-*` / `--dsh-*`）。
- 组件对应实现名册：`Badge` / `Chip` / `Banner` / `Empty` / `Skeleton` / `Select` / `Modal` /
  `ConfirmDialog` / `ContentPicker` / `Stepper` / `TaskShell`（布局三件套 `PageHeader` / `Toolbar` /
  `SectionCard` 仍「待建」，稿里按它们的目标形态画并在实现时标注）。
- 稿里出现的每一块要么照 Stitch 稿，要么按已实现结构推；两者都不是的新画面，在 HTML 注释里写
  「此屏无既有稿，按 XX 推」。
