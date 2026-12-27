# 回滚点台账、聊天内入口与会话体检弹窗

> 定位：UI 组件、交互模式与文案约束 ｜ 真源：src/client/ 与 DESIGN.md ｜ 最后核对：2026-12-27
>
> 全局设计系统见仓库根 `DESIGN.md`；恢复与回滚点规则见 `docs/architecture/recovery-rules.md`。本文件收录回滚点台账、聊天内用户消息接管、回退预览/右侧栏 diff 与会话体检弹窗的 UI 细则。

## 回滚点时间线、聊天内回退预览与会话体检弹窗

- **回滚点时间线**（环境 → 维护与诊断 → 「工作区 + 会话回滚」卡上的「查看回滚点」，2026-10-11 重排、2026-10-12 台账整块搬进弹窗；用户反馈「UI 太丑」+「要能一眼看到有回滚点的对话」）：
  卡内 = `.rollbackToolbar`（`.rollbackSummary` 数字摘要「共 N 个回滚点 · M 个会话」+ 主操作「查看回滚点」）；
  **卡不再折叠**（摘要与入口常驻可见）。台账本体在 `Modal`（`rollback.dialog.title` = 「回滚点台账」，`{open && …}` 条件挂载）里：
  弹窗标题行（`Modal.Header` 的 `trailing` = 留存口径文字 + 刷新；原 ⓘ 已于 2026-11-14 下线）→ `.rollbackToolbar`（同一份数字摘要）
  → **左右分栏**（2026-10-12 用户要求「左边是侧边栏、右边是列表」）：`.rollbackLedger`（**高度锁死 340px** —— 切换对话不得让弹窗高度变化，
  否则居中重排 = 整页抖动，用户同日第二条反馈）= `.rollbackSessions`（左栏：**拥有回滚点的对话**，
  `.rollbackSessionItem` 两行式 = `.rollbackSessionId` **优先显示对话标题**（拿不到才回落等宽会话 id）+ `.rollbackSessionMeta` 计数/最新时间；
  默认**新 → 旧**，顺序由 `rollbackPointGroups` 定死；选中态 `data-active` = 主色描边 + layer-2 底）+ `.rollbackLedgerMain`（右栏：选中那条对话的
  `.rollbackGroup` 组头 = `.rollbackGroupTitle` **优先显示标题** + 计数 `Badge` + `.rollbackGroupUnit` 右对齐省略的工作区路径 →
  `.rollbackPointsScroll`（`flex:1` + 自身内滚）内的 `.rollbackPoints`）→ `.rollbackPoint` 行卡。
  标题来源 = 宿主侧 `applySessionTitles`（与 `/recovery/sessions` **同一份**索引），三层依次兜底、**只增不改**：
  ① 聚合缓存 `storages/session_projcache.json` → ② **逐会话投影** `storages/session_projcache/sessions/<名>.json`（按需读、mtime 缓存）
  → ③ **会话日志的 `session/title` 事件**（`core/session-title.ts`：只读日志前缀 1 MiB、按 mtime+size 缓存、一次请求最多补 24 个会话）。
  三层都读不到就不带该字段，界面回落显示会话 id —— **绝不从首条消息编造标题**。
  硬约定两条：① 行卡是**两行式**（`.rollbackPointTop` = 回合号 + 来源/告警徽章 + 右对齐的 `.rollbackPointActions`；
  `.rollbackPointMeta` = 时间 / 文件数 / 会话游标 / `.rollbackPointNote`），左侧 2px 语义色条按 `data-kind` 区分来源
  （`auto` = `--cm-ok` / `guard` = `--cm-info` / `unknown` = `--cm-text-3`）；② **长句只进 `title`**，屏上只放短标签键
  （`rollback.kind.guardShort` / `rollback.row.sessionShort` / `rollback.row.workspaceShort` / `rollback.row.notice.skippedShort`…），
  完整句仍在原键里 —— 旧实现把整句逐行重复，正是「一坨灰字」的根因。
  行内危险动作（删除回滚点）用 `IconButton danger`（禁用原因进 `title`），不再常驻一颗 danger 文本按钮。
  执行者：`src/client/recovery/recovery-panel-layout.test.ts`（禁止退回 `.actionRow[data-inline]`；并钉住「两块诊断卡退出折叠 + 回滚台账在条件挂载的弹窗内」）。
- **聊天内「回退预览」弹窗**（每条用户消息气泡里的「↺ 回退」；2026-10-12 按 Cursor「Confirm Undo」对齐，用户七条要求；
  同日第二轮按用户「弹窗太丑」反馈做了列对齐 + 汇总 + 目录前缀）：
  版式自上而下 = **汇总选择行** `.previewChoiceRow`（左侧 `Checkbox` 原语 `chat.preview.revertFiles`「回退文件的更改」——
  勾 = `files+session`、取消 = `session`，工作区态没有可用记录时**禁用**；该行**右对齐**跟一条汇总 `.previewScope`）
  → 文件清单 `.rollbackFileList`（**平铺清单**：无容器描边、无圆角、**无底色**、无行间分隔线，
  清单感只由每行左侧 2px 语义色条承担；行内容与上方标题行**共用同一条左缘**（左内边距只留色条那一档）——
  2026-10-12 用户要求「移除列表的边框」，2026-10-13 追加「移除黑色背景色 + 调整与边框的间距」）
  → 底部 `.dialogFooter`（主按钮「回退」+「取消」，恒两颗）。
  ⚠️ 说明行 `.previewSummary` 已于 2026-10-12 **删除渲染**（DESIGN §7：只留能改变决定的信息），类名一并下线；
  源级守卫钉住「`chat.preview.summary` 不得回到对话框」。
  硬约定六条：
  ① 文件行 = 文件类型图标 · **目录（弱化 `.rollbackFileDir`）+ 基名（主色）** · **右对齐**的 ±行数 或「删除」：
     行是 `display: grid` 三列（`auto minmax(0,1fr) auto`），统计列 `justify-self: end` ⇒
     数字位数不同也不跳、纵向扫读成一列（第二轮修的就是「文件名长短不一把统计列挤得左右乱跳」）；
     完整路径仍进 `title`（信息不丢）。
     **给了逐行勾选（设置页回滚卡）时前插 16px 勾选列 ⇒ 四列**（`.rollbackFileRowSelectable`）：
     子项比列多一格时 grid 会把统计挤进**隐式第二行第一列**、第一列又被「行数未统计」撑宽 ⇒
     图标整列右移、±行数掉到勾选框下面（2026-11-14 用户截图）。现在改动行放勾选框、**删除行放同宽空占位**
     （`.rollbackFileToggleSlot`，删除集不可勾）⇒ 每行图标落在同一条竖线上；
     路径与归属提示合成一格 `.rollbackFilePathCell`（并列会把统计再挤下一行）；
    行**不带右内边距**、左内边距只留语义色条那一档（无框清单要与上方标题行共用同一条左缘），
    所以装进**有框**的限高容器（`.planScroll`）时由容器补左右内边距（`.planScrollPadded`，4px / 8px）——
    否则勾选框贴左边框、±行数贴右边框，读成「表格被裁掉了」（2026-11-14 用户第二张截图）；
  ② **整文件删除写「删除」**（`.rollbackDeleted` / `rollback.preview.file.deleted`），**不写 `+0 −N`** ——
     那是「把文件清空」的意思；数据源 = `preview.workspace.removals`（引擎 `planCreatedRemovals` 的产物，
     与**执行阶段同一个函数** ⇒ 预览列出的 = 实际删的；`leftovers` 含永不删除的拒删项，**不得**拿它当删除清单）；
  ③ 文件图标 `RollbackFileIcon`：装了 `dsh-better-sidebar` 用它的 `betterSidebar.fileIcon`，
     否则惰取 DSH 自带的 `FileTypeIcon`（`@deepseek-ai/dsh-client-ui-primitives`，DSH 文件树同一颗），
     两条都不通才用本地极简 SVG（`currentColor`）。**绝不在模块顶层 import 那个包**：老宿主没有模块表 seed 时
     顶层 require 会让整个浏览器半加载失败；
  ④ 「查看」= **路径那一格本身**（2026-10-12 用户要求：移除尾部独立按钮，**点文件名直接跳转**）。
     它是真 `<button>`（留在 tab 序、Enter/Space 可触发），无边框无内边距，悬停/聚焦把**整格**（目录段 + 基名）
     一起换成 `--cm-accent` —— 只让基名变蓝会看起来「只有一半能点」（2026-10-12 用户反馈）；
     静止态目录段仍保持弱化；
     **热区只覆盖名字与目录，不覆盖右侧 `+N −M`**（整行做热区会让鼠标停在统计上像是要点它）。
     删除行的文件名**不是**按钮（引擎的 file-diff 读不出该路径 ⇒ 不给假入口）；
     **打开成功即关闭弹窗**，侧栏不可用时降级为弹窗内展示同一份差异（两种原因两句话）；
  ⑤ 选择框关掉时**不再**把整份清单降透明度（旧 `.reasonList[data-off]` 已下线 —— 半透明清单会被读成
     「弹窗坏了」）：改成汇总条 `.previewScope[data-off='true']` 降为弱化色 + 改写一句
     `chat.preview.scope.off`「只回退对话，文件不改动」；清单本身保持满可读（行序/图标/路径不丢）。
  ⑥ **汇总** `.previewScope` = `{n} 个文件 · +A · −D · {n} 项删除`（`chat.preview.scope.*`，等宽数字、右对齐）：
     这一屏的**第一决策信息** —— 用户先判规模、再逐行核文件。三个数字与文件行**同一份口径**
     （`src/ui/rollback-view.ts` 的 `rollbackPreviewScope`）：行数只累加两侧都可信的（null 不计成 0）、
     删除集单独计数。语义色条 `.rollbackFileRow::before`（2px：create 绿 / overwrite 蓝 / delete 红）
     只在 `data-kind` 可判定时上色。
  执行者：`src/client/rollback/rollback-entry-view.test.ts`（源级：恰好一颗选择框 / 统计块类 / 删除键 / 图标 / 打开成功关弹窗 /
  第二轮版式六条）+ `src/ui/rollback-view.test.ts`（`splitRollbackPath`、`rollbackPreviewScope` 的逐条口径）。
- **会话体检弹窗**（环境 → 维护与诊断 → 会话体检，2026-10-12 重排，同一条用户反馈「UI 太丑」）：
  弹窗标题行（`Modal.Header` 的 `trailing` = 说明文字 + 主操作「开始体检 / 重新体检」）
  → `.shSummary`（`.shMetrics` 数字 tiles：会话总数 / 需要处理 / 会话格式 → `.shSeverities` 严重级 chips
  → `.shNotes` 数据口径：未深度校验 / 被隐藏的正常会话 / 超上限 / 读不出条目）
  → `.shSectionHead`（`.shSectionTitle` 13px 区块标题 + 计数 `Badge` + 右对齐主操作）
  → `.snapshotList`+`.reportScroll`+`.shScroll`（限高内滚）内的 `.shRow`。
  硬约定四条：① 行卡是**两行式**（`.shRowTop` = 严重级短标签 `Badge` + 等宽会话 id + 右对齐 `.shRowActions`；
  `.shRowMeta` = 问题 chip（最多 2 条 + 「还有 N 条」，全文进 `title`）+ `.shRowFacts` 版本/体积/时间），
  左侧 2px 语义色条按 `data-severity` 上色（`blocksStartup`/`unloadable` = `--cm-error`、
  `nextRequestFails`/`invisible` = `--cm-warn`）；② **长句只进 `title`**，屏上只放短标签键
  （`sessions.severityShort.*` / `sessions.issues.more` / `sessions.hidden.healthyShort`…），完整句仍在原键里；
  ③ 摘要 chips 与行徽章走**同一个短标签出口**（`sessionSeverityShortKey` 纯函数）—— 两处各判一次必然术语漂移；
  ④ 机制散文（布局归位的 3 段、应用内可修的完整说明、操作指引）挂 `title`，或只在**真有动作可执行时**常驻，
  安全口径（运行时写入门 / 隔离目录不删会话 / 禁用原因）**一个字都不删**，只换承载位置。
  执行者：`src/client/recovery/session-dialog-mount.test.ts` 的 T15/T16。

---

## 回退预览弹窗与右侧栏差异视图

- **回退预览弹窗（Cursor「Confirm Undo」式，2026-10-12 用户要求）**：底盘沿用 `.dialogCard` 宽版，
  正文顺序固定 = 汇总选择行（`.previewChoiceRow` + `.previewScope`，见 §「聊天内回退预览弹窗」）→
  会被回退的文件列表（`.rollbackFileList` 内的 `.rollbackFileRow`）→ 可选的原因/告警；
  底部**恰好两颗**按钮（回退 / 取消）。说明行 `.previewSummary` **已下线**（删渲染）。
  - 文件行 = **可点的等宽路径**（`.rollbackFilePath` 是 `<button>`，内部 = 弱化目录 `.rollbackFileDir` + 基名）
    - `+N`（`.rollbackAdded` 绿）/ `−M`（`.rollbackRemoved` 红）；**点文件名即打开该文件差异**（无独立「查看」按钮）。
  - 「查看」把该文件的差异开进 **DSH 右侧栏**（本插件注册自己的 tab 类型 `cm-rollback-diff`）；
    本客户端没有侧栏能力时降级为弹窗内展示（`.inlineDiffBox`）并说明为什么在这里看 —— 不出现空白面板、不假装打开过。
    **芯片（标签条上那颗标签）由我们自己画**：`sidebar.right.pane.tab.title`（keyed，key 同正文位）
    = `RollbackDiffTabTitle` → 「文件类型图标 + 文件名」（`.rollbackTabIcon`，与 better-sidebar 的 `.chipIcon`
    同档：inline-flex + 右 6px）。为什么必须自己画：**宿主的 tab 类型定义没有 icon 字段**（芯片只由 title
    文字画出来，dsh-better-sidebar 的 tab-adapter 注释写明）；形态探测不过 ⇒ 不注册，芯片退回宿主画的标题文字。
    侧栏正文**撑满宿主给的那一屏**（`RollbackDiffPane` 的 `fill` 档 / `.diffPaneFill`：`height: 100%` +
    表格 `flex: 1 1 auto`，flex 链每环 `min-height: 0`，且 **`margin: 0`** —— `.diffPane` 那 2px+8px 落在
    100% 之外会让宿主面板自己冒一条滚动条，真机截图实测「我们的滚动条在容器内、宿主那条贯穿整窗」）：
    不再自己留一道 vh/px 上限（2026-10-14 用户要求「容器的大小 === 侧边栏的大小」）；
    **`.diffPaneFill .diffScroll` 那条限高必须写在 `.diffPane .diffScroll` 之后**（两条特异性同为 (0,2,0)，
    **顺序决定胜负**：写在前面时列表量级的 `min(80vh, 800px)` 会盖掉它，侧栏比它高时差异区就停在 800px ——
    2026-10-15 用户复现「预览高度不跟侧栏走」；headless 用仓库真实 CSS 实测：修前 726px、修后 778px = 那一屏减文件头）；
    撑满档下**加载 / 一致 / 看不了 / 读失败四种状态也套同一个整块容器**，否则状态切换时一屏高度会跳。
    弹窗内的就地差异**不给 fill**（卡片高度不是它那一屏）。
  - **不引入**无功能的勾选框：回退是整体语义，放一个取消不掉的勾选框只是装饰（诚实性优先于形似）。

---

## 聊天内入口：接管 `conversation.chat.node` / user（2026-10-10）

**定位**：本插件在 ui-chat 聊天流里渲染的那条**用户消息气泡 + 「回退」按钮**。它渲染在会话消息流里、不在插件设置页子树内（§1 的 token 挂在 `body` 上本就会继承；`.chatEntryScope` 再就地声明一次，是为了不依赖宿主把聊天流渲染在哪个根下）——
重声明的那一小撮（`--cm-text-1/2/3`、`--cm-surface-2`、`--cm-chat-bubble`、`--cm-line-1/2`、`--cm-fs-*`、`--cm-lh-*`、`--cm-sp-*`、`--cm-r-*` + 2026-10-17 起那组**宿主活值镜像**：`--cm-r-chat` / `--cm-r-act` / `--cm-chat-action` / `--cm-chat-glyph` / `--cm-chat-card-bg` / `--cm-chat-hover-bg` / `--cm-fs-second` / `--cm-fs-card` / `--cm-lh-second` / `--cm-lh-ref` / `--cm-lh-card` / `--cm-lh-meta`），**不新增任何 scale 档位**（间距/圆角新档位必须先改 §3–§5；`--cm-chat-bubble` 是 §3 的语义色，不是 scale 档）。**判据：凡是「宿主自己就是这么写的」的取值，一律以镜像 token 的形式带宿主兜底值落在这里，而不是把数字抄进组件规则**（红色禁令：组件规则里不得出现裸 `--dsw-*`）。其中**字号 / 行高 / 限宽是「宿主活值的镜像」，不是我们的档位**（2026-10-17 issue #93）：`--cm-fs-base` = `var(--dsh-content-font-size,14px)`、`--cm-lh-base` = `calc(22px + var(--dsh-content-font-delta,0px))`、气泡列 `max-width` = `min(calc(var(--dsh-chat-content-width,748px) * .702), 82%)` —— 三条与宿主 `.bubble` / `.userStack` 逐字同式。类清单 = `config-manager.module.css` §15b。

- **接管是唯一路径**：宿主 `conversation.chat.node` 的 `user` key 是 keyed 遮蔽位且**没有 children 表**，framework 没有「往每条用户消息里追加 UI」的位子；我们以 `priority -1` 遮蔽宿主的 `UserMessageNodeView`
  （同一 cell 的同一 priority 再注册会抛，故 -1 是与宿主并存的唯一合法值），并**复刻**那条气泡的外观（宿主组件与其 CSS Modules 是 ui-chat 私有的，不可导入）。图片**必须**走 owner 给的
  `renderMessageImages`（逐张一次调用，与宿主 `attachments.map` 同形），本仓库不自己实现图片渲染。
- **错误边界是 class 组件**（`ChatEntryErrorBoundary`）：React 18 只有 class 能声明 `getDerivedStateFromError` / `componentDidCatch` —— 这是本仓「函数组件 + hooks，无 class」规范的
  **唯一显式例外**，**不得**照此扩大范围。降级 = **纯文本气泡**（`.chatFallbackBubble`，左侧一条警示线 + `data-chat-entry-fallback` 标记 + ASCII `console.warn`），语义是「用户消息绝不消失」。
- **动作行的三颗图标 = DSH 原生的那三颗（2026-10-17 用户要求「复制 icon 和 icon 动画也使用 DSH 原生的」）**：经 `common/primitives/host-primitives.ts` 的 `hostIcon()`（**唯一出口**，闭集 `DshIconName`）取 `IconCopyOutlineRegular` / `IconCheckOutlineRegular` / `IconRefreshOutlineRegular`；拿不到（老宿主没有那份模块表 / 未来改名）一律回落本仓库的 `CopyStateIcon`（morphicons）与 `RefreshIcon`（lucide）——**绝不出现空白按钮**。宿主口径（ui-primitives 抽出）：三颗都是普通 `(props) => svg` 组件（`size` 缺省 16、`…OutlineRegular` = 1px 描边、`currentColor`）；宿主的复制反馈是 `IconCopyOutlineRegular → IconCheckOutlineRegular` 的**直接换图**（`.action svg` 没有任何 transition/animation）——宿主图标路径上**不播形变动画**，形变只留给回落路径的 `CopyStateIcon`。
- **入口 = 只有图标（icon-only，2026-10-10 用户第二条要求）**：复用 `.chatActionBtn` 24px 无边框图标位 + `RefreshIcon`，与时间戳 / 复制图标同一行；**按钮内不得出现可见文字标签**，文案只走 `aria-label` / `title`。语义 = ghost（回退不是删除，不用 danger）；禁用原因走原生 `title`（`InfoHint` 的 Portal 钉在插件设置页根节点，聊天区不存在）。
- **差距 ①② 已于 2026-10-15 收回**（生态既有做法：宿主模块表可以 `require` 到 ui-primitives，见下方那一条）：① 引用 / 技能 chip —— 正文交给宿主自己的 `projectUserText`（`openFile` / `openSkill` 在时可点开）；② 文件类型图标 —— 用宿主 `FileTypeIcon`，拿不到才回落 `.chatFileExt` 扩展名徽标。
  **2026-10-17（用户要求「与 DSH 原生气泡完全一致」）：上一版登记的近似档全部收回** —— 圆角 `--cm-r-3`=8px（宿主 `--dsw-radius-xl`=**20px**，旧注释里的「14px」是错的）、动作行 24px（宿主 28px+delta）、时刻 11px（宿主次级 13px 档）、附件行 gap 4px（宿主 8px）、文件卡「小 chip」（宿主 240×64 卡）、`.chatBubble` 的 `display:flex` 列（宿主是**块**，flex 会把技能/引用 chip 挤成独立行）。现在这些位置**逐值消费宿主的同一条变量**：`--cm-r-chat` = `var(--dsw-radius-xl,20px)`、`--cm-r-act` = `var(--dsw-radius-sm,8px)`、`--cm-chat-action` = `calc(28px + var(--dsh-content-font-delta,0px))`、`--cm-chat-glyph` = `calc(15px + …)`、`--cm-chat-card-bg` = `var(--dsw-specific-input-major,transparent)`、`--cm-chat-hover-bg` = `var(--dsw-alias-interactive-bg-hover, …)`、`--cm-fs-second` = `var(--dsh-content-font-size-secondary,13px)`、文件卡 `240px / min-height 64px / padding 8px 12px / gap 10px`；**动作行的显现语义**也照抄宿主（`:is([data-chat-flow-kind=user],…):has(~ :is(…)) ⟹ 默认`opacity:0`，`:hover`/`:focus-within` 才显）—— 即「后面还有用户消息的那几条默认收起，最后一条常亮」。
  **仍未做（如实登记）**：③ 时间**文案**只显示时刻、不做宿主那种「今天 / 昨天」自动切换（需要宿主 `clock.*` 词典，我们没有）；④ rest 块的 `JsonBlock` 外观仍是我们的 `<details>`；⑤ 无宿主同款 tooltip；⑥ 崩溃降级只保留正文。宿主`--dsw-radius-*` 档位（ui-theme 抽出）= xs 4 / sm 8 / md 12 / lg 16 / xl 20 —— 镜像 token 一律写宿主兜底值，宿主换档时自动跟随。
- **字号 / 行高 / 限宽跟随宿主的「内容字号」而不是我们的字号档（2026-10-17 修 issue #93，收回上一版登记的「正文 12.5px 近似档」）**：宿主 `.bubble` = `font-size: var(--dsh-content-font-size,14px)` + `line-height: calc(22px + var(--dsh-content-font-delta,0px))`，`.userStack` = `max-width: min(calc(var(--dsh-chat-content-width,748px) * .702), 82%)`（三处取值都是**从本机 `app.asar` 抽出的宿主产物**，见 `docs/known-issues/known-gaps.md` G-39 增量（七））。
  我们此前写死 `--cm-fs-base: 12.5px` + `line-height: 1.5` + `min(620px, 82%)` —— 那不是「近似」，而是**用户设置完全失效**：DSH 的「内容字号」（10–22）对用户自己发出的消息没有任何作用（真机 21px 下助手正文字形高 19px / 气泡 11px，比例 0.58），且换行位置与宿主不一致。
  `--cm-fs-meta` 11px 档仍在（扩展名徽标等我们自己的小字）；但**时刻 / 引用行 / 文件卡上屏文字已改成宿主的档**（`--cm-fs-second`、`--cm-fs-card`、12px 元信息），见上面 2026-10-17 那一条。护栏 = `src/client/chat/chat-entry-view.test.ts` 的两条：①「气泡字号/行高/限宽跟随宿主内容字号」；②「气泡与动作行逐值对齐宿主：圆角 xl(20px) / 内边距 10·16 / 动作行 28+delta / 文件卡 240·64」。
- **气泡底色不再算近似档（2026-10-15，用户报「浅色主题下气泡看不见」）**：宿主的用户气泡底是 `--dsw-specific-bubble`，本仓库 token 层此前没有这一档，于是借用了 `--cm-surface-2`（= `--dsw-alias-bg-layer-2`）
  —— **浅色主题下它 = `#fff`，而页面底 `--dsw-alias-bg-base` 也是 `#fff`** ⇒ 气泡与页面同色、用户消息看起来「没有气泡」（深色下两者恰好同为 bluish-850，所以只在浅色暴露）。
  现在新增 `--cm-chat-bubble`（§3 表）指向宿主那一档，带 `--dsw-alias-bg-layer-2` 兜底：宿主换主题/换档时自动跟随，宿主删档时不至于变透明。
  **同轮把文件卡描边也对齐到宿主那一档**：`.5px` + `--cm-line-2`（= `--dsw-alias-border-l2`，浅色 ≈10% 黑；此前用 `--cm-line-1` = ≈4% 黑，比宿主淡一档），`.chatEntryScope` 据此补声明 `--cm-line-2`。
- **宿主原语复用（2026-10-15；全仓唯一入口 `src/client/common/primitives/host-primitives.ts`）**：正文与文件图标**优先用宿主自己的** `projectUserText` / `FileTypeIcon`（ui-primitives），
  这样会话引用 / 技能 chip 与文件类型图标天然与 DSH 同款（G-39 差距①②据此收回）。**只能是帧内惰取 + try/catch + 回落**：该包由 DSH shell 的模块表作为 static module seed 预置（较新宿主才有），
  顶层 `import` 会被打包器改写成模块体顶层的 `require` —— 老宿主一抛就是**整个浏览器半加载失败**（设置页一起没）。取证：生态里 dsh-reedit / dsh-better-sidebar / dsh-agent-teams / dsh-mnemon 都这么做；
  本仓 `RollbackFileIcon` 自 2026-10-12 起也这么做。回落链：正文 → 我们自己的 `projectChatEntryText` 纯文本投影；图标 → `.chatFileExt` 扩展名徽标 → 本地极简 SVG。白名单登记 = `src/utils/bundle-scan.ts`。
- **key=user 是单占位：别人先占就让位（2026-10-15）**：`conversation.chat.node` 是 keyed 遮蔽位，语义是「**最低的 priority 渲染**」，而该 key **没有 children 表**
  ⇒ 两个插件**不可能**同时渲染同一条用户消息（框架层不支持）。因此登记前先读 `ctx.slots.entriesOfSlot` 的赢家：若它比我们（-1）更低，**让位并打一条 ASCII 告警**（不抢格、不静默 —— 静默失效是框架默认行为）；
  同优先级冲突仍由登记处的 `try/catch` 兜住（宿主会抛错并点名占用者）。老宿主没有 `entriesOfSlot` 时不做探测，行为与之前一致。
- **只有一种形态：每条用户消息一颗**（2026-10-12 用户要求）：**「整回合」档整体删除** —— 偏好模块 chat-entry-pref（含 localStorage 键 `dcm.chat-entry-mode`）、同源挂载 chat-entry-mount 与回合尾入口组件 RollbackTurnEntry（槽位 `conversation.chat.turnTail`）一并下线（三者均已从仓库删除），设置页回滚卡上那颗两档开关（`.rollbackChatEntry` + `Segmented`）与 `rollback.chatEntry.*` 五个键同步删除。
  装配点因此退回最简形态：`ctx.slots.inject(CHAT_NODE_SLOT, () => registerChatNodeEntry({ probe, register }))` —— 单入口没有「切档互斥」问题（T13）也不再需要为后到的槽位声明补试（T17 的有界补试随双入口一起消失）。
- **回退预览对话框 = 简洁版（2026-10-10 用户第三条要求）**：标题固定「回退预览」；正文只有**会被回退的文件**（路径 + 「+N 行」/「−M 行」；内容已一致的一项都不列，空数组显示「工作区与该回退点一致，无需恢复」；行数算不出来显示「行数未统计」而**不是 0**）；底部只有主按钮「回退」与「取消」。**没有**三选一 mode 单选、二次确认勾选、`allowPartial` 勾选、工作区 / 会话计数面板、救援点说明段、逐段结果详情面板、留点期 notice 面板 —— 这是**有意替换**（点「回退」即确认，对话框本身就是「预览 + 确认」两步）。视觉复用既有 `dialogMask` / `dialogCard` / `dialogWide` / `dialogBodyScroll` / `actionRow` 类，**不新增样式档位**；设置页 `RollbackCard` 的预览弹窗仍保留完整能力。**描述性文案清零（2026-10-12 用户第 8 条「移除回退弹窗中的所有描述」）**：说明行「这次回退会做以下改动：」与「这些文件的行数没有统计出来…」整段都不再渲染 —— 弹窗只留能改变决定的信息（§7）；`.previewSummary` 样式随之删除，逐文件那格的「行数未统计」保留。
- **升级风险**：宿主改用户消息渲染器 / 槽位契约 → 复刻老旧或错位。软失败：声明形态不是 `keyed` 就**跳过注册**（只丢这一个入口），回合号取不到就**如实禁用按钮**（每个禁用原因有自己的字典键）。
  风险与差距登记 = `docs/known-issues/known-gaps.md` G-39。
