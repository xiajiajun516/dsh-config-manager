# 信息架构（IA）、文案安全与细则台账

> 定位：UI 组件、交互模式与文案约束 ｜ 真源：src/client/ 与 DESIGN.md ｜ 最后核对：2026-12-27
>
> 全局视觉设计系统（8 段式规范与 Token/Scale 定义）见仓库根 `DESIGN.md`。
> 本文件承接从 `DESIGN.md` 拆出的非纯视觉硬约束与演进细节：信息架构（原 §1）、布局行原语与表单宽度（原 §6 细则）、动效实现细节（原 §5 细则）、文案克制与脱敏闸门（原 §7）、响应式细则（原 §8）以及反模式完整判据（原 §9）。

---

## 1. IA（信息架构，UI v3）

Shell（`ConfigManagerSection`）：导航条 + 内容区（页面 / 流程面板）+ 状态栏。

- **一级导航（图标 + 短标签页签）**：首页 / 产物库 / 同步 / 环境（收敛为 4 项）。
  **市场不再是一级页面** —— 它由 Task 面板承载（入口：产物库底栏「逛市场 / 发布到市场」+ ⌘K 两条命令）。
  页签数量**不随功能增长**：放不下的项由 `navLayout` 从末项起移进「更多 ▾」（见 `docs/ui/primitives-and-shell.md`）。
  v3 是「4 页签 + 4 图标」（⌘K / 活动 / 历史 / 关于），中英双语都留有余量。
- **容器判据（唯一规则，三条）**：多阶段向导 → Task 面板；**只读浏览 → Task 面板**（同壳）；
  单次决策 + 报告 → Modal；其余常驻任务域 → 页面。**没有第四种容器。**
- **命令面板**：`⌘/Ctrl+K`，命令表 `src/ui/commands.ts` —— 增一个功能 = 注册一条命令。
- **状态栏（28px 圆角条）**：状态点 + 就绪/进行中/恢复待处理 + 进行中**任务名 + 不定态 `Spinner`**
  （本层只有「在跑 / 没跑」的布尔、且 28px 矮条内没有可读轨道空间，真实百分比住宿主 `/progress`；编一个百分比就是撒谎）；
  在跑时整句可点开「活动记录」；右侧是插件与 DSH 版本。
- **救援可达性（不变量，不得打折）**：全局 SAFE MODE 横幅常驻；命令面板里**「事故恢复」「救援模式」「回滚点（工作区 + 会话回滚）」**三条命令；
  环境页「维护与诊断」子视图是它们的共同落点。

### 1.1 页面构成

| 页面 | PanelId | 回答的问题 | 子视图 |
|---|---|---|---|
| **首页** | `home` | 这台机器现在怎么样？我下一步做什么？ | 无（状态条 + 工具栏 + 最近活动表） |
| **产物库** | `library` | 我手上有什么产物？能对它做什么？ | 源筛选（全部 + 四源） |
| **同步** | `sync` | 跨机同步这条管道通不通？怎么配？ | 无（每通道一张卡：Git / WebDAV / S3 / Gist） |
| **环境** | `environment` | 这台机器有哪些 DSH 实例？健康吗？占了多少空间？ | 3 个：健康（2×2 诊断概览 + 页内下钻）/ 档案 / 空间 |

三条**不得回退**的结构原则：

1. **对象 vs 日志分离**：产物库放「东西」，同步页只留「发生过什么」。两个问题的答案不共用一张表。
2. **每页 ≤2 个并列子视图，且必须同域**：跨域一律 Task / Modal / 独立页面（禁止跨域）。
3. **未知值不显示 0**：读不到就是读不到；磁盘未统计的子区标 `unreadable`，进度未知显示占位。

**同步：一切按通道，且只在通道卡内**（`autosync` / `sync-selection` / 加密 / 解密都按通道独立）。
四个通道（git / webdav / s3 / gist）**恒显示**，未配置走 56px 矮态：页面结构不随配置状态变化，配置入口永远在同一位置。
**已配置的通道卡可折叠**（缺省展开活跃通道，行尾 chevron 切换，带 `aria-expanded` + `aria-controls`）——
4 个通道全部展开会超过 564×720 画布；**加密 / 解密 / 远端快照告警都在这张卡自己的折叠体内**。

- **流程任务层（Task Mode）补充**：多阶段流程与只读浏览统一由内容区全宽侧滑面板 `.taskPanel` 承载，仅在 `panel === task.origin` 时渲染（切走收起、切回续做），状态住 `runStore.task` 且不持久化；页内子视图切换一律用 `Segmented`。`.taskPanel` **不铺底色**（透明透出宿主背景）；打开期间把底页 `.shellMain` 及其全部后代用 `visibility: hidden` 隐藏、不卸载（保留滚动与展开态；后代也必须压住，否则展开态 Collapse 自带的 `visibility: visible` 会穿透），关闭即恢复。

---

## 2. 布局与动效实现细则

### 2.1 布局容器与底部呼吸区

- **容器统一供距**：`.viewBody`（页面主体，纵向 flex）显式 `gap: 10px`，并把**直接子元素**的上/下外边距归零（flex 容器不折叠 margin，不归零会变 20px）。归零规则留在 CSS §9b 组件规则之后。
- **底部呼吸区**：`.viewBody::after`（8px 实盒）作底部呼吸区——`.pagePad/.viewBody` 是 `flex:1 1 auto + min-height:0`，padding/外边距不进滚动溢出区，伪元素是真实盒子，确保长内容底排按钮不被压到状态栏上。
- **嵌套标题**：嵌套容器（卡片、面板小节）的小节标题自带 `margin-bottom: 10px`（`.sectionTitleBlock`）。
- **Canvas 纪律**：任何页面必须消灭底部空洞——内容不足时用真实数据块填充，或让最后一个数据块成为内部滚动视口（`.fillCard` / `.fillViewport`）。
- **列表密度**：564px 画布下按「行高 + 内边距」一起调（`.activityRow` 40px、`.diskUsageScroll` 行高由内边距给），不单独缩字号。
- **列表列头**：无自释语义的形状列（如绿点）必须有列头（12px、`label-tertiary`、句首大写、0.5px 下边框）。列头与数据行是两个独立 grid 容器时，定宽列写死 `px`，弹性列两边都写 `minmax(0, 1fr)`（`.activityHead` / `.activityRow`）。

### 2.2 布局行原语与表单宽度

- `.actionRow`：通用操作行（`margin: 0 0 10px`）。
- `.actionRowTop`：上方紧跟说明文案的操作行（上边距 10px）。
- `.actionRowSpaced`：`.actionRow` 的上间距修饰（`margin-top: 8px`），定义排在 `.actionRow` 之后，禁止另造 12px 档。
- `.tabRow`：独占一行的分段/页签行（`.modeTabs` 是 inline-flex）。
- `.headRow`：卡头单行（标题左、动作/徽章右，`.headRow .groupLabel { margin-bottom: 0 }`，右侧推靠用 `.statusSpacer`）。
- `.authorRow`：标签 + 值的居中行（`.groupLabel { margin-bottom: 0 }`）。
- `.statRowStack` / `.statRowWrap`：`.statRow` 的纵向堆叠修饰（gap 4px）与折行修饰（gap 8px）。
- `.blockStack`：块级纵向堆叠（column，gap 12px）。
- `.sectionOptionRow`：同步分区弹窗里「分区勾选行 + 专属参数」纵向容器，**必须包在 `Checkbox` 之外**。
- `.kvRow + .actionRow`：分隔线之后紧跟操作行补 `margin-top: 8px`。
- `.historyRow`：`padding: 6px 8px`（防止文字紧贴 `.historyScroll` 左边框）。
- **字段并排归零**：`.field` 自带 `margin-bottom: 10px`，并排对齐容器（如 `.snapshotPickerRow .field`）须将 margin 归零。
- **表单宽度纪律**：`.input/.select` 不得全局 `width: 100%`；满宽仅在纵向容器内按需生效（`.field > .input/.selectRoot { width: 100% }`、`.pathOld/.pathNew`）；市场筛选用 `.marketFilterGrid` + `.marketFilterSearch` + `.marketFilterMeta`。

### 2.3 动效令牌与降级细节

- `body` 上定义 `--cm-motion-fast/base/slow`（150/180/300ms）与四条曲线（`--cm-motion-ease`、`--cm-motion-ease-out`、`--cm-motion-ease-in`、`--cm-motion-ease-in-out`），各处只引用变量（仅连续匀速循环如 `spin` 保留 `linear`）。
- **页面与面板**：`.pagePad` 按 `key={panel}` + `data-dir` 播 `pageEnter` / `pageEnterForward` / `pageEnterBackward`；`.taskPanel` 入场 `taskPanelIn`，关闭由 `.shellMain` 复用 `pageEnterBackward`，面板内换视图播 `.taskBodyEnter`。
- **弹窗与抽屉**：`.dialogMask` 淡入 `150ms`、`dialogContentCenter` **纯淡入** `180ms`（`dialogIn` 只写 `opacity`，禁止 scale 与位移，避免亚像素重采样抖动）；退场 `maskOut` / `dialogOut` / `dialogOutTop`（150ms）与 `drawerOut`（180ms，入场 `drawerIn` 300ms）。含内滚列表弹窗（`.dialogBodyScroll`、`.mergeScroll`）加 `scrollbar-gutter: stable`。
- **其他动效**：`.collapse`（`grid-template-rows` 0fr ⇄ 1fr）、`.viewEnter`（`ViewSwitch`）、列表递进（`.snapshotList > *`、`.dataTable tbody tr`、`.pickerUnit`、`.restorePlan`、`.banner`、`.empty`）、`.skeletonBar` shimmer（1.3s）、`.savedTick`（`savedTickIn`）。
- **按压回弹（`--cm-press-spring`）**：`.section :is(button, [data-pressable])` 显式写 `transition-property: background-color, color, transform`（禁止 `transition` 简写），`:active` 压到 `scale(0.96)`；正文行内 `<a>` 不加 `data-pressable`。守卫：`src/client/css-motion-guard.test.ts`。
- **勾选框描边**：`input[type='checkbox']` 显式 `box-sizing: border-box`，`::after` 的 `mask-image` 配合 `checkStroke`（`--cm-motion-draw: 340ms` + `--cm-motion-ease-draw`）。
- **`prefers-reduced-motion: reduce`**：关掉装饰性入场、脉冲、自动保存回执、骨架 shimmer 与按压缩放；勾选框补终态 `clip-path: inset(0 0 0 0)`；**保留**旋转与不定态进度（避免用户以为卡死）；`morphicons` 须显式传 `reducedMotion="user"`。

### 2.4 响应式与表格

- 弹窗收缩（视口 `<900px`，弹窗 `100vw - 48px`）：`.ovGrid` 单列、统计/快捷网格 2 列、`.secretFields` 单列、`.pagePad` padding 12px。
- 表格列宽：`th` 显式宽度 + `table-layout: fixed` + 内容 ellipsis；先压缩次级列，最后主列；固定开销（时间/操作列）优先于内容列。

---

## 3. 文案与安全呈现

### 3.1 文案克制与结构替代

- **文案克制**：页面/预览/弹窗/卡片只留用户要判断或操作的信息。判据：**删掉这句后用户还能不能做出同样的决定**——能，就删。
- **结构替代顺序**：① 同一事实只留一处；② 状态 + 动作取代操作说明（如 `ContentPicker` 用 `未读取` 徽章 + `重试` 按钮）；③ 可点段已能到达的目的地不再给同名按钮；④ 后果写进动作名/徽章；⑤ 同屏禁止复述按钮名的说明与复述标题的副标题。
- **自动保存**：表单防抖自动保存时不放「立即保存」按钮，仅留 2.4s 的「已保存」徽章，失败弹 toast。
- **不可逆边界**：贴在面板标题右侧（`.hint` 与标题同行），不藏进悬停提示。

### 3.2 悬停 `title` vs 常驻正文

- **唯一两类承载体**（原 `InfoHint` ⓘ 气泡已下线）：
  1. **悬停 `title`**：用户从名字读不出来的补充信息（机制/边界/输入规则/凭据去向/静默后台行为），通过 `Field.tooltip`、`SectionTitle.tooltip` 或 `title={t('…Hint')}` 挂载到可见文字元素或按钮本身。归属不清时改分组标题（如 `.retentionSection`），不加常驻说明。
  2. **常驻正文（8 类不动）**：① 动态校验错误 / 失败原因（`css.formError`、`ErrorBanner`、`ErrorList`、`ReportView`）；② 动态安全与不可逆告警；③ 状态 / 进度 / 等待文本；④ 禁用原因 `title=`；⑤ 空态解释；⑥ 行内防截断 `title=`；⑦ `SectionTitle.subtitle` / `css.cellMeta`（仅动态或元数据）；⑧ `ConfirmDialog` / `Modal` 内危险操作说明。

### 3.3 i18n 与文本截断

- **双字典**：React 壳（`src/client/`）走 `t()`（`ConfigManagerKey`）；`src/ui/*` 与 `src/client/common/*` 渲染器走 `UiT`（`src/ui/i18n.ts`）。动作 id 渲染前须映射字典键；分区显示名统一走 `common/data/section-labels.ts`（`sectionLabeler(t)`）。
- **复数与标点**：英文用 `{n, plural, <one>|<other>}`（名词与动词一起进段），禁止 `(s)` / `(ies)`；中文统一全角标点，插入语用 `line-break: strict`（如 `.quickActionHint`）。
- **截断四种方式**（并补 `title` 全文）：单行（`ellipsis` + flex 子项 `min-width: 0`，如 `.snapshotSelectCompact`）；多行（`-webkit-line-clamp: 2`）；中段省略（`midEllipsis` 保留扩展名/尾部时间戳）；柔边渐隐（`mask-image: linear-gradient(to right, black 70%, transparent)`）。

### 3.4 安全脱敏闸门（`redact()`）

- 错误/报告/历史摘要渲染前必须过 `redact()`；`[REDACTED]` 在展示层可读化为「（文件名已脱敏）」；损坏备注显示「（备注不可读）」。
- **计划 / 分析文本渲染闸门**：宿主回传的 `PlanItem.description` / `detail`、档案原文、差异文本可能含本地明文密钥，UI 是最后一道闸门。以下渲染点受源码守卫 `src/client/common/plan-text-redaction.test.ts` 按渲染点断言约束（新增须登记 `RENDER_POINTS`）：
- `ConflictList`（先整体脱敏再 `splitConflictDetail`）
- `ImportWizardView`、`ProfilesPanel`、`SnapshotsPanel`、`SyncConfirmView`、`MarketImportReview`
- `ContentPicker`（单元副标题与单元名：**先 `redact()`、后 `midEllipsis()`**）
- `ProgressBar`（`view.label` / `view.detail` / 徽章 label）
- **凭据零落盘**：密码绝不进 `sessionStorage`、绝不回显（`run-store` 白名单）；导出/备份密码仅内存用完即弃；同步加密/解密密码存 DSH credentials 独立槽位，UI 仅拿 `configured` 布尔。
- **字典不留死键**：zh / en 两侧同步删除无引用键（`import.conflicts.review` 为刻意保留例外，动态键族须逐模板核对）。

---

## 4. Anti-patterns（32 条禁忌完整判据）

1. 零值/纯状态装饰卡（为填格子而存在的 KPI 卡）。
2. 与一级导航重复的第二套入口卡。
3. warn/error 语义色用于建议性/营销性内容。
4. 无标签的 utility 图标混在导航行（图标按钮必须 `aria-label` + `title`）。
5. 尾部截断文件名/时间戳（区分信息在后缀时用中段省略）。
6. 固定高度容器内容不满（空黑块）——用 fit-content 或真实内容填充。
7. 全同徽章列（同一状态重复 n 次）——降级为状态点。
8. 同屏术语漂移（同一概念多个名字）。
9. 手写文本符号图标（▣⇥⇤⟳◷⭳⌕✕⧉→ 等）——统一用 `common/primitives/Icon.tsx`（`src/client/icon-layer-guard.test.ts`）。
10. 新建弹窗用手写 `dialogMask+dialogCard` 而无 focus trap——统一用 `common/primitives/Modal.tsx`（Radix Dialog）。
11. 加载中按钮只换文案无图标，或手写 `{busy ? <Spinner /> : …}` 吞掉动作名——统一用 `Button loading`。
12. 用形变/动画装饰静态图标，或新增 `ExpandChevron` 时忘传 `reducedMotion="user"`。
13. 给没有状态切换的静态图标套 Morphicons。
14. 骨架与转圈用反，或在骨架旁加「加载中…」可见文案（`src/client/common/feedback/skeleton-guard.test.ts`）。
15. 给需要保状态的容器套 `ViewSwitch`（切 `key` 会卸载重挂清零本地态），或 `Collapse` 收起时卸载内容。
16. 绕过 `--cm-*` 直接写 `--dsw-alias-state-*` / `--dsw-alias-button-info-*`（`css-token-guard.test.ts`）。
17. 在 scale 之外新造字号 / 间距 / 圆角 / z-index（`css-scale-guard.test.ts`）。
18. 把隐式全局状态做成看起来全局的控件——控件必须与作用实体同屏。
19. 卡套卡 / 列表套框（双圈边框）——卡内滚动区一律 `border: none; border-radius: 0; background: transparent`。
20. 卡内留 `>40px` 的纯空带（panel-void）——卡片高度随内容，留白交给页面层级。
21. 同一排控件混高（如 28px 输入框配 24px 按钮）——同排同高，次要性由 `variant="ghost"` 承担。
22. 同一张卡里放两个填充主按钮——一屏一个主行动，其余降 `ghost`。
23. 把「当前 / 已选中」表达成禁用的动作按钮——没有动作就是没有动作，状态交给徽章或行内文字。
24. 表格列不给宽度就指望浏览器分对（`table-layout: fixed`）——显式给 `th` 宽度，内容列允许换行，数值列不省略。
25. 并排多个等宽含义不同的文字按钮宽度参差——要么 `.actionRow[data-split]` 平分，要么低频动作收成 28px 图标按钮。
26. 按钮文案带尾随省略号（`配置…`）——省略号仅用于文本截断与进行时。
27. 悬停 `title` 只解释「没得选的事」——不改变下一步动作就删。
28. 英文文案写 `(s)` / `(ies)` 括号式复数——使用 `{n, plural, ...}`。
29. 同一个数在相邻两处各说一遍——合并或只留一处。
30. 同一族弹窗里「取消」位置不一致——主操作恒在最右、取消紧邻其左，危险操作靠 `variant="danger"` 表达。
31. 把小节标题下的开关拆成独立一行「☑ 启用」——开关是整块主语就并入 `.settingsGroupHead`；纯清单才用 `.settingsRow`；`<label>` 不包可点元素。
32. 一次性的成功回执做成常驻面板块——瞬时回执用 `toast.ok`，常驻块只留给需持续可见或需用户动手的状态。
