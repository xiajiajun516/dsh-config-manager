# 🎨 DESIGN.md — DSH Config Manager 视觉设计规范（Workbench Design System）

> **本文件是项目全局 UI / UX / Visual Style 的 Single Source of Truth。**
> 任何开发者或 AI Agent 在创建、修改前端界面前必读本文件；若本文件与代码冲突，以代码为准并更新本文件。
> 为控制上下文体积，本文件只保留全局设计系统与通用约束；**模块级组件与页面细则按需查阅 `docs/ui/`**，历史对齐推导与取证记录在 `docs/evidence/ui-design-system.md`。

| 按需查阅（改哪块再读哪份） | 路径 |
|---|---|
| 原语 / 第三方图标 / 通用数据展示 / Shell 与 Overlays | `docs/ui/primitives-and-shell.md` |
| ContentPicker（条目级内容选择器与插件树） | `docs/ui/content-picker.md` |
| 同步、远程合并弹窗与差异确认（`SyncConfirmView`） | `docs/ui/sync-and-merge.md` |
| 回滚点台账、聊天内入口、回退预览与会话体检弹窗 | `docs/ui/rollback-and-chat.md` |
| 页面级模式（首页 / 产物库 / 环境 / 导入导出 / 市场 / 档案 / 离线救急台） | `docs/ui/pages-and-wizards.md` |
| 原生 411 token 取证、对比度合成推导与 `.stitch-refactor` 落地台账 | `docs/evidence/ui-design-system.md` |

---

## 0. 定位：DSH 设置弹窗内的「内嵌工作台」

本项目 UI 挂在 DSH GUI 的 **`settings.section`**（「备份与迁移」）内。宿主约束（不可更改）：

- **画布固定 ≈ 564 × 720px**：设置弹窗 800×800（`width:800px; max-width:calc(100vw-48px)`），
  减去宿主导航 188px 与页边距后，插件内容区约 564px 宽、720px 高。
- 不拥有全局外壳/主题/字体栈：颜色字体全部消费 `--dsw-*` token（亮/暗主题与皮肤自适应）。
- 设计语言：**高密度开发者工具**（参考 Linear / Raycast / VS Code settings 的信息密度）。
  禁止：营销文案腔、大卡片堆砌、大留白、装饰性图标、纯填充用的零值 KPI 卡。

**Canvas 纪律**：任何页面都必须消灭「底部空洞」——内容不足时用真实数据块
（如首页的最近活动）填充，或让最后一个数据块成为内部滚动视口
（`.fillCard` / `.fillViewport`），禁止出现无意义的纯背景色区域。

---

---

## 1. IA（信息架构，UI v3 2026-10-06）

Shell（`ConfigManagerSection`）：导航条 + 内容区（页面 / 流程面板）+ 状态栏。

- **一级导航（图标 + 短标签页签）**：首页 / 产物库 / 同步 / 环境（**v3 收敛为 4 项**）。
  **市场不再是一级页面** —— 它由 Task 面板承载（入口：产物库底栏「逛市场 / 发布到市场」+ ⌘K 两条命令）。
  页签数量**不随功能增长**：放不下的项由 `navLayout` 从末项起移进「更多 ▾」（见 §6 Shell）。
  v3 是「4 页签 + 4 图标」（⌘K / 活动 / 历史 / 关于），中英双语都留有余量。
- **容器判据（唯一规则，v3 三条）**：多阶段向导 → Task 面板；**只读浏览 → Task 面板**（同壳）；
  单次决策 + 报告 → Modal；其余常驻任务域 → 页面。**没有第四种容器。**
- **命令面板**：`⌘/Ctrl+K`，命令表 `src/ui/commands.ts`（21 条，2026-10-08 增「回滚点」；2026-10-10「检查点」整体改名为「工作区 + 会话回滚」）—— 增一个功能 = 注册一条命令。
- **状态栏（28px 圆角条）**：状态点 + 就绪/进行中/恢复待处理 + 进行中**任务名 + 不定态 `Spinner`**
  （本层只有「在跑 / 没跑」的布尔、且 28px 矮条内没有可读轨道空间，真实百分比住宿主 `/progress`；编一个百分比就是撒谎）；
  在跑时整句可点开「活动记录」；右侧是插件与 DSH 版本。
- **救援可达性（不变量，不得打折）**：全局 SAFE MODE 横幅常驻；命令面板里**「事故恢复」与「救援模式」两条命令**；
  环境页「维护与诊断」子视图是它们的共同落点（2026-10-08 起同族再加一条「回滚点（工作区 + 会话回滚）」命令，落点相同）。

### 1.1 v3 的页面构成（2026-10-06 重做，替代 v2 的五页签）

| 页面 | PanelId | 回答的问题 | 子视图 |
|---|---|---|---|
| **首页** | `home` | 这台机器现在怎么样？我下一步做什么？ | 无（状态条 + 工具栏 + 最近活动表） |
| **产物库** | `library` | 我手上有什么产物？能对它做什么？ | 源筛选（全部 + 四源） |
| **同步** | `sync` | 跨机同步这条管道通不通？怎么配？ | 无（每通道一张卡：Git / WebDAV / S3 / Gist） |
| **环境** | `environment` | 这台机器有哪些 DSH 实例？健康吗？占了多少空间？ | 3 个：健康（2×2 诊断概览 + 页内下钻）/ 档案 / 空间 |

三条**不得回退**的结构原则（v2 保留 + v3 修订）：

1. **对象 vs 日志分离**：产物库放「东西」，同步页只留「发生过什么」。两个问题的答案不共用一张表。
2. **每页 ≤2 个并列子视图，且必须同域**：跨域一律 Task / Modal / 独立页面
   （v2 的「≤3」改成更本质的「禁止跨域」——数字限制拦不住「一页四种心智」，域归属才拦得住）。
3. **未知值不显示 0**：读不到就是读不到；磁盘未统计的子区标 `unreadable`，进度未知显示占位。

**同步：一切按通道，且只在通道卡内**（`autosync` / `sync-selection` / 加密 / 解密都按通道独立）——
v3 删掉了页面级那张绑定「隐式当前通道」的分区卡（它此前在页面级与通道卡内**重复渲染**两次），
分区选择现在只存在于它所属的通道卡内。四个通道（git / webdav / s3 / gist）**恒显示**，未配置走 56px 矮态：
页面结构不随配置状态变化，配置入口永远在同一位置。
**已配置的通道卡可折叠**（缺省展开活跃通道，行尾 chevron 切换，带 `aria-expanded` + `aria-controls`）——
4 个通道全部展开会超过 564×720 画布；**加密 / 解密 / 远端快照告警都在这张卡自己的折叠体内**
（v3 之前它们挂在页面级、绑定一个由「点某张卡的按钮」悄悄切换的隐式当前通道 —— 用户会以为四个通道共用一份设置）。

---

- **流程任务层（Task Mode）补充**：多阶段流程与只读浏览统一由内容区全宽侧滑面板 `.taskPanel` 承载，仅在 `panel === task.origin` 时渲染（切走收起、切回续做），状态住 `runStore.task` 且不持久化；页内子视图切换一律用 `Segmented`。`.taskPanel` **不铺底色**（透明透出宿主背景）；打开期间把底页 `.shellMain` 及其全部后代用 `visibility: hidden` 隐藏、不卸载（保留滚动与展开态；后代也必须压住，否则展开态 Collapse 自带的 `visibility: visible` 会穿透），关闭即恢复。

---

## 2. Design Principles

| 原则 | 含义 |
|---|---|
| **Token 驱动，零硬编码** | 颜色/字体/阴影全部 `--dsw-*`；tint 用 `color-mix(in srgb, <token> <pct>, transparent)` |
| **薄壳渲染，逻辑下沉** | React 只装配；渲染模型/状态判定在 `src/ui/` 纯函数（node 单测） |
| **密度优先** | 基准字号 12.5px；行高 1.5；卡片 padding 12px；页面 padding 16px；区块间距 10px |
| **状态即语义** | ok/info/warn/error 四态贯穿 Badge/Banner/StatusDot/choiceCard。**Badge 只装状态**；中性分类（来源/适配器/产物类型/有无改动）一律 `Chip`，不借 Badge 的四态色，也不另起第二套徽章 |
| **危险操作隔离** | 删除/恢复恒 `danger` 变体或 `data-danger` 图标 + ConfirmDialog 二次确认；行内用 `.rowDivider` 与安全操作分隔 |
| **开发者排版** | 路径/文件名/时间戳/命令一律等宽栈（`.mono`）；长文件名**中段省略**（保留尾部时间戳）+ `title` 全文 |
| **无障碍** | 所有交互元素 `:focus-visible` 双环；图标按钮必须 `aria-label`；表格行选择支持 Enter/Space |

---

---

## 3. Colors（三层单向依赖：DSH token → `--cm-*` → 组件）

**方向不可逆**：组件规则只消费 `--cm-*`；`--dsw-*` 只允许出现在 `--cm-*` 的定义行里。

| 语义角色 | 中间层 token（组件只写这层） | 来源 |
|---|---|---|
| 主要 / 次级 / 弱化文字 | `--cm-text-1/2/3` | `--dsw-alias-label-primary/secondary/tertiary` |
| 主色按钮上的文字 | `--cm-text-on-accent` | `--dsw-alias-label-primary-foreground` |
| 页面 / 卡片表面、hover 底 | `--cm-surface-1/2`、`--cm-surface-hover` | `--dsw-alias-bg-layer-1`、`--dsw-alias-bg-layer-2`（`--cm-surface-2` 跟随宿主设置面板底色；页面根透明透出宿主背景）、`--dsw-alias-interactive-bg-hover` |
| 描边 L1 / L2 | `--cm-line-1/2` | `--dsw-alias-border-l1/l2` |
| 输入框背景 | `--cm-input-bg` | `--dsw-specific-input-major` |
| 聊天流用户消息气泡底 | `--cm-chat-bubble` | `--dsw-specific-bubble`（缺档回落 `color-mix(in srgb, var(--cm-text-1) 12%, transparent)` —— **兜底必须是可见色**，bg-layer-2 在浅色 = #fff 等于没兜底） |
| 主色（focus / 选中 / 进度） | `--cm-accent` | `--dsw-alias-state-business-primary` |
| 主按钮填充 / hover | `--cm-accent-fill` / `--cm-accent-hover` | `--dsw-alias-button-info-fill/hover`（保留原语义别名） |
| 四态 ok / info / warn / error | `--cm-ok` `--cm-info` `--cm-warn` `--cm-error` | `--dsw-alias-state-{success,warn,error}-primary`；**info = `--cm-accent` 同义别名**（DSH **没有** `--dsw-alias-state-info-primary`，见下） |
| 原生主按钮填充 / hover | `--cm-primary-fill` / `--cm-primary-hover` | `--dsw-alias-button-primary-fill/hover`（= 原生 `.button.primary`） |
| 交互态 hover / active / 危险 hover | `--cm-hover` `--cm-active` `--cm-hover-danger` | `--dsw-alias-interactive-bg-hover/active/-hover-danger` |
| 幽灵选中态（页签 / 分段 / 下拉选中） | `--cm-ghost-active-fill` / `--cm-ghost-active-border` | `--dsw-alias-button-ghost-active-fill/border`（= 原生 Pill 的 active） |
| 弹层/菜单表面 + 背板模糊 | `--cm-menu-surface` / `--cm-menu-backdrop` | `--dsw-menu-surface-fill` / `--dsw-menu-backdrop-filter` |
| 菜单图标色 | `--cm-menu-icon` | `--dsw-alias-menu-icon` |
| Tooltip 气泡底 / 前景（ⓘ 已下线，无消费方） | `--cm-tooltip-bg` / `--cm-tooltip-fg` | `--dsw-alias-tooltip-bg` / `--dsw-static-neutral-bluish-00` |
| 通知（Toast）底 / 前景 | `--cm-toast-bg` / `--cm-toast-fg` | `--dsw-alias-toast-bg` / `--dsw-alias-toast-label`（原生 toast 两个主题下都是深色） |
| 深色 toast 上的警示文字 | `--cm-warn-label` | `--dsw-alias-state-warn-label` |
| 弹窗遮罩 / 背板模糊 | `--cm-mask` / `--cm-mask-blur` | `--dsw-alias-bg-mask-1` / `--dsw-mask-blur` |
| 骨架底色 | `--cm-skeleton` | `--dsw-alias-bg-skeleton` |
| 中性/空转状态点、品牌色（复选框） | `--cm-idle` / `--cm-brand` | `--dsw-alias-state-idle-primary` / `--dsw-alias-brand-primary` |
| 正文字体 | `--dsw-font-family`（基础层直用）；等宽栈 `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` | — |

**三条硬约束**：① 组件规则只写 `--cm-*`；② 状态色 / 按钮填充只允许出现在 §1 定义行；③ **每个 `var(--dsw-*)` 都带兜底值**（老宿主缺 token 时退化为可读近似色；原生 411 个 `--dsw-*` 逐条核对口径与 `--cm-info` 修正过程见 `docs/evidence/ui-design-system.md`）。

- tint 一律 `color-mix(in srgb, var(--cm-*) <pct>%, transparent)`；**零硬编码色值**（扫描器已在 `ui-audit` 验证：命中全在注释）。
- 语义映射：成功=ok、业务信息=info、警告=warn、错误/危险=error。
- **执行者**：`src/client/css-token-guard.test.ts` —— 四态/主色 token 只允许出现在 §1 TOKENS 定义行；
  组件规则里出现裸 `--dsw-alias-state-*` / `--dsw-alias-button-info-*` 即红灯。
  结构类 token（label / border / bg / hover / input）**不受约束**：它们语义稳定，直用更短、更易读。
- **同一执行者也管 TSX 内联样式**：`var(--dsw-`、`fontSize` 字面量 px、`color`/`background` 字面量色值、
  `padding`/`margin`/`gap` 字面量 px 在 `src/client` 的 TSX 里出现即红灯（tsx-01）。
  例外只能进 `TSX_STYLE_WHITELIST`，每条写明「为什么它不能进 CSS」且带 `max` 上限（只许减不许增，
  迁干净后必须删条目 —— tsx-02 抓死条目）。`gridColumn`、`width: auto`、
  `ProgressBar` 的动态宽度百分比、`Icon` 的 `style` 透传属于**合法最小补丁**，不是债。
  **弹窗宽高不在此列**：只走 `<Modal size="sm|md|lg">` 三档（420 / 640 / 720），高度由卡片收口、正文填满，
  调用点禁写内联宽高（2026-12-11，`modal-layout.test.ts`）。

---

## 4. Typography（**4 档**，唯一允许的 scale）

**档位身份取自 DSH 原生字体 token**（2026-10-17 对齐原生）：不再由我们自定 px，而是逐档映射到
`dsh-client-ui-theme` 发布的那套字体 token —— 原生调档时这三档跟着动。

| 档 | 字号 | 原生来源 | 用途 |
|---|---|---|---|
| meta | **11px** | `--dsw-font-xxxs-11-font-size` | 徽章 / hint / 元数据 / 等宽值 / 日志 |
| table | **12px** | `--dsw-font-xxs-12-font-size` | 数据表 / 密集列表 / 行内名称与值 |
| base | **12.5px** | **无原生对应档（唯一刻意的偏离）** | 正文 / 按钮 / 输入 / 标签（基准） |
| title | **13px** | `--dsw-font-xs-13-font-size` | 页面与区块标题 |

- **base 为什么不是原生档**：原生最小正文档是 13px（`--dsw-font-xs-13`，即我们的 title 档），
  而插件画布只有 564×720、要装下高密度表格与清单，正文取「比原生最小正文再密半档」。
  它也**不跟随**宿主的「内容字号」轴（`--dsh-content-font-size`，默认 14px）——那条轴属于宿主正文档位，
  跟着放大只会撑破画布；**镜像宿主气泡的 `.chatEntryScope` 例外**（见下条）。
  改这一档 = 全站字号地震；例外逐条登记在 `css-scale-guard.test.ts` 的 `FONT_TOKEN_EXCEPTIONS`。
- 同理：`font-size` 一律消费 `var(--cm-fs-*)`（全表已无裸字面量），守卫同时断言每个 `--cm-fs-*`
  **必须**取自 `--dsw-font-*`（例外表之外一律红灯）。

行高 **2 档**：**1.25**（标题）/ **1.5**（正文）。**唯一例外** = 聊天流用户气泡的 `.chatEntryScope`（`--cm-lh-base`）：那一处不是我们自己的排版，而是**复刻宿主气泡**，用宿主同一条活公式 `calc(22px + var(--dsh-content-font-delta,0px))`（字号那一处同理镜像 `var(--dsh-content-font-size,14px)`）—— 写死 1.5 会在「内容字号」调大后与助手正文脱节（2026-10-17 issue #93）。
v3 收敛记录：9.5 / 10 / 10.5 → 11；14 → 13；30 随死类删除；11.5px（28 处）逐条归类为
「次级文本 → 11、内容/名称/值（表内数字、单元名、恢复计划路径…）→ 12」（见 v3 文档 §12.8）。
**执行者**：`css-scale-guard.test.ts`（font-size 越界即红灯）。

**字重 4 档**（`font-weight` 唯一允许的取值，2026-12-09 立档）：

| 档 | 值 | 用途 |
|---|---|---|
| body | **400** | 正文、表格单元格、说明文字（缺省，不必显式写） |
| label | **500** | 字段名、表头、次级标签、次要强调 |
| strong | **600** | 按钮文字、徽章、控件文字、需要一眼抓住的数值 |
| heavy | **700** | 标题强调与关键计数，**仅限白名单选择器** |

- `heavy` 走**白名单**（`css-scale-guard.test.ts` 的 `FONT_WEIGHT_HEAVY`，模式同间距豁免表：只减不增 + 反自检）。
  当前 10 处：`.taskTitle` / `.groupLabel` / `.sectionTitle` / `.stepperDot` / `.statSeg b` /
  `.activityTitle` / `.logFilterButton[data-active]` / `.diffGroupToggle` / `.executablesGroupHead` /
  `.coverageCountValue`。
- 新代码要在标题上加重，**先用 `strong`（600）**：11–13px 下 600 与 700 的差别只够做「已经选了」这类状态标记，
  不够撑起第二套层级。要进白名单必须先删一条旧的。
- 为什么 700 不整体取消：现有 10 处里 7 处是 `--cm-fs-meta`（11px）—— 小字不加粗在深色主题下读不清。
  这是尺寸补偿，不是层级选择，所以允许它存在，但只在这 10 个位置。

- 数字一律 `font-variant-numeric: tabular-nums`（`.section` 全局启用）。
- 中文文案统一全角标点；插入语遵循 `line-break: strict`（`.quickActionHint` 等）。
- 禁止营销语气（「更省心」类）；状态描述使用名词在前（「定时备份 已开启」）。

### 4.1 文本截断规范（Text Truncation）

长名称（快照名、文件路径、URL、按钮/下拉标签）禁止撑破容器或意外换行，按场景选用以下四种截断方式，并在触发器上补 `title` 保留全文：

- **单行截断（Single line）**：
  `overflow: hidden; white-space: nowrap; text-overflow: ellipsis;`
  （放在 flex 容器内时必须配 `min-width: 0`，按需给控件设 `max-width`，如通道动作行右端的 `.snapshotSelectCompact`）。
- **多行截断（Multi-line）**：
  `display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden;`
  （无前缀的 `line-clamp` 尚未在所有浏览器安全可用，继续使用 `-webkit-line-clamp`）。
- **保留后缀/尾部的中段截断（Middle truncation）**：
  Web 端通过 JS 辅助函数实现（如 `midEllipsis`，保留文件名扩展名或尾部时间戳）；原生 macOS 对应 `lineBreakMode = .byTruncatingMiddle`。
- **无省略号的柔边渐隐（Soft fade-out）**：
  需要渐隐而非 `…` 时使用 `mask-image: linear-gradient(to right, black 70%, transparent);`（配合 `overflow: hidden; white-space: nowrap;`）。

---

## 5. Spacing & Shape

- 间距网格（**9 档**）：2 / 4 / 6 / 8 / 10 / 12 / 14 / 16 / 24；区块间距统一 10px。
  `14` 与 `24` 是数据挣来的档位（前者被 `session-dialog-mount.test.ts` 硬钉、是用户实测「挤在一起」后定的值；
  后者用于空态 hero 大内边距与宽间距）。**布局偏移**（`-4px` 图标对齐、`22px/38px` 深层缩进）走显式豁免白名单，
  不污染节奏档 —— 豁免逐条写在 `css-scale-guard.test.ts` 里并注明理由与上限。
  **落地方式（2026-09 修正）**：区块间距由**容器**统一提供，不靠各区块自带外边距 ——
  `.viewBody`（页面主体，纵向 flex）显式 `gap: 10px`，并把**直接子元素**的上/下外边距归零
  （flex 容器不折叠 margin，不归零就变成 20px）。此前间距靠「上一个元素恰好的下外边距」，
  于是「小节标题 → 面板」「说明文字 → 横幅」「列表首个子块 → 面板」这些位置恒为 0，
  表现为面板/按钮紧贴上面的内容。规则块见 CSS §9b（必须留在组件规则之后，源序决定归零胜负）。
  页面末尾另有 `.viewBody::after`（8px 实盒）作**底部呼吸区**：`.pagePad/.viewBody` 是
  `flex:1 1 auto + min-height:0`（缩到视口高），它们的 padding/外边距**不进滚动溢出区** ——
  内容一长，最后一排按钮就被压到底部状态栏上（用户实测）。伪元素是真实盒子，必然计入溢出。
- 嵌套容器里的小节标题（卡片、面板小节）自带 `margin-bottom: 10px`（`.sectionTitleBlock`）；
  页面主体内该外边距被上面的归零规则接管。
- 圆角（**5 档**，2026-10-17 改由**原生 control-radius scale** 派生，按角色挑档）：
  `--cm-r-1` = 原生 `radius-xs` 4px（小标记）、`--cm-r-2` = `radius-sm` 8px（紧凑控件 = 原生 `.button.sm`）、
  `--cm-r-3` = `radius-md` 12px（行 / 卡片 / 输入 = 原生菜单项与设置页输入框）、
  `--cm-r-surface` = `radius-lg` 16px（菜单 / 弹窗 / 通知等浮层表面 = 原生 MenuSurface）、`--cm-r-pill` 999px；
  另有 `0` 与 `50%`（圆形）两个结构性豁免。`border-radius` 一律写 `var(--cm-r-*)`（守卫断言）。
  **激活态统一用原生 Pill 的配方**：`--cm-ghost-active-fill` 底 + `--cm-ghost-active-border` 内描边
  （`.navStrip` 页签、页内分段、下拉选中项、图标按钮同款语言）。
- **描边粗细分两档（原生惯例）**：**控件与行分隔线 0.5px**（原生 `.button.outline` / 输入框 / Tag / 菜单分隔线 /
  设置页字段分隔线全是 0.5px 发丝线），**卡片与表格外框 1px**。控件描边色改用原生的 `border-l3`（按钮）/
  `border-l4`（输入框），而不是自己挑的 `border-l2`。
- **浮层边缘由 elevation 承担**：菜单 / 弹窗 / 通知 / 提示气泡不再自带 1px 边框，改
  `box-shadow: var(--cm-shadow-1|2)` —— 原生 elevation token 内已含 `0 0 0 .5px` 的发丝描边，
  跟着主题走（`--dsw-elevation-stroke-color`）。
- 控件高度（**3 档** `--cm-h-sm/md/lg` = 24 / 28 / 32，**约束的是可点击控件**）：按钮 28px（sm 24）、
  输入/选择 28px、图标按钮 28px（取 md 档；2026-12-08 裁决，此前误写的旧档已删）、活动行 28px、
  状态栏 28px、顶部页签条 32px（条内页签 24px）、状态条 32px。
- **三档不约束布局高度**：行高 / 条高 / 表格行高按内容与密度另行定（表格行 ~32px、活动列表行 40px、
  数据表行 44px、设置页签项 34px、快照弹窗表行 30px），不因不在 24 / 28 / 32 之内被判超纲
  （2026-12-08 补此边界：此前把 30 / 34 / 40 / 44 读成「破档」）。
- **列表密度按「行高 + 内边距」一起调，不单独缩字号**（2026-11-01 视觉 pass）：564px 画布下 13px 正文
  已是上限，再想「更紧」只能在行距上做 —— 活动列表行从 32px 提到 40px（`.activityRow` padding 4→10）、
  数据表行从 32px 提到 44px（`.diskUsageScroll` 行高由内边距给）。**只缩字号**会让整块从「紧凑」变成
  「缩小版」：字变小、行距不变，密度看起来没变，可读性却掉了。反方向同理：行距放大而字号不动 =
  看得见的松散。判据是「这一屏的信息量有没有真的变」。
- **列表要不要列头**：一行的右侧是绿点/徽章这类**无自释语义**的形状时必须有列头 —— 8 行活动记录里
  那串绿点，没有 "Result" 这个表头没人知道它是什么。列头规则：12px、灰（`label-tertiary`）、
  句首大写、无填充带、下边框只 0.5px 且与行分隔线同款；**列头与数据行是两个独立 grid 容器**，
  所以只要某一列的宽度由内容决定，表头就压不准数据 —— 定宽列写死 `px`，弹性列两边都写
  `minmax(0, 1fr)`（`.activityHead` / `.activityRow` 的 `72px 96px minmax(0,1fr) auto`）。
- 层级（**6 档语义** `--cm-z-*`）：raise 1 / sticky 2 / task 90 / mask 100 / modal 101 / pop 110 / toast 120。
- 阴影（**2 档**，取自原生 elevation）：`--cm-shadow-1` = `--dsw-elevation-soft`（浮层 Select/MoreMenu、
  分段控件选中片、Tooltip）、`--cm-shadow-2` = `--dsw-elevation-prominent`（弹窗卡片、菜单、通知）；
  **不得再写一次性阴影值**。
- **焦点环（1 档）改为宿主全局规则的同一枚 token**：`--cm-focus-width` / `--cm-focus-color` =
  `--dsw-focus-ring-width` / `--dsw-focus-ring-color`（兜底主色）。宿主在**指针输入模态**下把
  `--dsw-focus-ring-color` 置为 transparent（`html[data-input-modality=pointer] body :focus-visible`），
  于是**鼠标点击不画环、键盘导航才画** —— 与原生控件完全一致（此前插件自己写死 2px 主色环，
  鼠标点一下也亮，比宿主所有控件都"吵"）。老宿主没有该 token 时回落主色环，可访问性不丢。
- **执行者**：`css-scale-guard.test.ts` 同时钉住 border-radius / line-height / z-index（z-index 必须走 `--cm-z-*`，不得写字面量）。
- 动效：**令牌统一** —— `body` 上定义 `--cm-motion-fast/base/slow`（150/180/300ms，界面过渡统一收口在 150–300ms；
  slow 用于进度条与右侧抽屉入场；**2026-10-12 从 .section/:root 的旧位置修回 body** —— 那次 token 作用域
  迁移把它们整段丢掉了，全仓只剩 `var(--cm-motion-*)` 的引用 ⇒ 每一条 animation/transition-duration 都
  在 computed-value 阶段失效、全部动效静默退化成「瞬变」。定义回 body 与其余 `--cm-*` 同层，
  Portal 到 body 的弹窗才继承得到）、
  `--cm-motion-ease`（`cubic-bezier(0.4, 0, 0.2, 1)`，UI 状态/位移动效用：快启柔落，替代默认/裸 `ease`）、
  `--cm-motion-ease-out`（`cubic-bezier(0.16, 1, 0.3, 1)`，入场用）、
  `--cm-motion-ease-in`（`cubic-bezier(0.4, 0, 1, 1)`，退场用）、
  `--cm-motion-ease-in-out`（`cubic-bezier(0.4, 0, 0.6, 1)`，脉冲/骨架/不定态循环动效用）；
  各处只引用变量，不再各写一遍毫秒值或裸 `ease`/`linear`（仅连续匀速循环如 `spin` 保留 `linear`）。现有动效清单：
  颜色与状态过渡 150ms `--cm-motion-ease`（含状态点 / 步骤条 / 按钮 / 表格行 / 选项卡）、进度条 300ms `--cm-motion-ease`、
  面板滑入与通知入场 180ms `--cm-motion-ease-out`、状态点脉冲 1.2s `--cm-motion-ease-in-out`、
  **页面入场 180ms**（`.pagePad`：首次打开走 `pageEnter` opacity + 6px 上浮，切页签按左右顺序走 `pageEnterForward`/`pageEnterBackward` opacity + ±14px 轻滑，与顶栏 `.navIndicator` 方向联动；React 侧以 `key={panel}` + `data-dir` 重建节点，换页时重放一次并回顶）、**任务面板开合与换页**（`.taskPanel` 透明，入场 `taskPanelIn` 180ms `--cm-motion-ease-out`；关闭 `[data-state='closed']` 立即 `visibility: hidden` + `pointer-events: none` 让底页占位，底页 `.shellMain` 随即复用 `pageEnterBackward` 180ms `--cm-motion-ease-out` 淡入回场（与入场对称，无退场淡出）；面板内换视图不重挂外壳，正文容器按 `resetKey` 播 `.taskBodyEnter`）、**弹窗入场/退场**（`.dialogMask` 淡入 150ms `--cm-motion-ease-out` + `.dialogContentCenter`
  **纯淡入** 180ms `--cm-motion-ease-out`：`dialogIn` 的 keyframes 只写 opacity（2026-10-21 用户反馈「弹窗出现的时候有时候
  动画会发生形变」后，从「淡入 + 4px 上浮」改掉）—— **入场不得用 scale**（卡片靠 `translate(-50%,-50%)`
  自居中，scale 会改变可见尺寸/位置），**也不得用位移**（上浮让每帧落在非整数像素上，1px 外框与
  0.5px 分隔线逐帧重采样 ⇒ 观感是「形变/抖动」；且内滚条在动画中途才出现时会挤压宽度）；
  退场仍是 0.98 微缩，走 `--cm-motion-ease-in` 加速离场。关闭走 `[data-state='closed']` 的
  `maskOut`/`dialogOut`/`dialogOutTop`（150ms `--cm-motion-ease-in`）与 `drawerOut`（180ms `--cm-motion-ease-in`；入场 `drawerIn` 为 300ms `--cm-motion-ease-out`）——
  Radix 的 Presence 会保持节点挂载并等 `animationend` 再卸载，所以退场只需写 CSS）、
  **折叠 180ms**（`.collapse`：`grid-template-rows` 0fr ⇄ 1fr，展开 `--cm-motion-ease-out`、收起 `--cm-motion-ease-in`，**展开与收起两端都有动画**；
  用法见 §6 的 `Collapse`）、**视图切换入场**（`.viewEnter`：`ViewSwitch` 的 key 重放，支持 `direction` 方向感知 ±10px 轻滑淡入，已接入环境页与市场页子视图）、
  **列表/条目入场**（`.snapshotList > *`、`.dataTable tbody tr`、`.pickerUnit`、`.restorePlan`、
  `.banner`、`.empty`，前 4 项各递进 24ms）、**骨架 shimmer 1.3s**（`.skeletonBar`）、
  **自动保存回执 180ms**（`.savedTick`：`savedTickIn` 只写 opacity + 2px 上浮，2.4s 后由组件隐藏 ——
  四通道共用的「输入防抖自动保存」此前成功后完全静默，这枚徽章是它唯一的可见证据；本类只管动画，
  盒模型由里面的 `.badge` 提供，不得在此另写字号/间距）。
  图标形变仅限 `ExpandChevron`（折叠展开/收起；临界阻尼、无过冲，见 §6 第三方原语）。
- **按压回弹（2026-11-04 用户要求）**：全部按钮与链接按钮按下时缩到 **96%**，松手用弹簧动画
  先放大到**略超原尺寸**再回 100%。实现 = `--cm-press-spring`（`linear(0, 0.26 22%, 0.62 42%, 0.88 58%,
  1.12 70%, 1.58 82%, 1.24 90%, 1.06 96%, 1 100%)`：中段过冲到 >1 再落回 1，所以回弹有「弹一下」的观感）
  - `.section :is(button, [data-pressable])` 上的 transform 过渡；`:active` 用 `ease-out` 压到
  `transform: scale(0.96)`（按下要跟手，不用弹簧）。**`transition-property` 必须写显式列表**
  （`background-color, color, transform`），**不得退回 `transition` 简写** —— 简写会整体顶掉列表，
  把 hover 变色一起冲掉。正文里的行内 `<a>`（报告/聊天的链接）**不加** `data-pressable`：
  点一次链接整段文字都跟着抖；`Button` 的 href 分支例外（按钮形态的 `<a>` 靠 `data-pressable=""`
  拿到同一份反馈）。守卫：`src/client/css-motion-guard.test.ts` 的 t13。
- **勾选框的勾形描边（同上）**：`input[type='checkbox']` 走 `appearance: none` 自绘，勾形由 `::after`
  的 `mask-image`（内联 SVG，path `M4 13.2 9.4 18.6 20 6.4`：起笔左下、收笔右上）承载；勾选时
  `@keyframes checkStroke` 把 `clip-path` 从 `inset(0 100% 0 0)` 收到 `inset(0 0 0 0)` ——
  观感就是「从左下角画到右上角」。**`box-sizing: border-box` 必须显式写**（仓库没有全局 `*` 复位）。
  时长与缓动各有一支专用令牌：**`--cm-motion-draw: 340ms`** + **`--cm-motion-ease-draw:
  cubic-bezier(0.3, 0.05, 0.5, 1)`**。180ms 的 `base` 放在 16px 方框上只是一闪（用户实测「没有动画、
  或者太快」）；缓动同样得挑 —— 实测 60/85/170/255ms 的画出比例：`ease-out` 是 82%/87%/98%/100%
  （前 60ms 画完八成，仍像瞬间出现），`ease-in-out` 是 6%/13%/50%/87%（像先卡住再猛跳），
  `ease-draw` 是 13%/23%/64%/91%（起笔立刻动、中段推进、收笔收敛）。**两者都只给 checkStroke 用**，
  别扩散到其它过渡。
  **`prefers-reduced-motion: reduce` 下关掉装饰性动效**（页面/弹窗/面板/通知入场、状态点脉冲、自动保存回执、
  骨架 shimmer —— 骨架退化为静态占位块，信息不丢；**按压回弹退化成无缩放**：`:active` 的
  `transform: none`；**勾形描边退化成直接显示**：`animation: none` **且必须补终态**
  `clip-path: inset(0 0 0 0)` —— 只关动画会把勾形永远裁在 0 宽度里）——
  旋转与不定态进度**刻意保留**：它们承载「正在进行」这个状态本身，关掉会让用户以为界面卡死。
  形变侧由 morphicons 的 `reducedMotion="user"` 承担（CSS 选择器管不到 SVG 内的属性插值）。
  两条实现约束：页面/弹窗入场**不写 `forwards`**（动画结束回到基础样式，不留残影）；
  `dialogIn` 的 keyframes **只碰 `opacity`**，自居中位移留给 `.dialogContentCenter` 自己的
  `transform: translate(-50%, -50%)`（动画与定位在同一元素上，keyframes 里再写 transform 会接管定位；
  位移本身还会引入上面那条亚像素重采样）。
  **含内滚列表的弹窗给滚动容器加 `scrollbar-gutter: stable`**（`.dialogBodyScroll`、`.mergeScroll`）：
  入场瞬间内容尚未测量完，滚动条可能在动画中途才出现、占掉 8–15px 宽度 ⇒ 整卡片横向跳一下。

---

## 6. Components（全局名册与布局纪律）

> 详细组件配方与页面级交互已按模块拆至 `docs/ui/`（见顶部索引表）；与 DSH 原生组件的逐项对齐推导、对比度合成核验与 `.stitch-refactor` 落地台账见 `docs/evidence/ui-design-system.md`。

- **与 DSH 原生对齐底线**：`MoreMenu` 分隔线用数据项 `{ kind: 'separator' }` 而非伪元素（`controls-guard.test.ts` `C-06` 守卫）；状态色前景对比度按实际合成底色核算，不得为凑 4.5 抹掉状态色语义。
- **第三方原语底线**：图标只用 `lucide-react`（经 `common/primitives/Icon.tsx` 封装），形变动画只允许 `ExpandChevron` / `CopyStateIcon`（`morphicons`，`reducedMotion="user"`），二者均属 `devDependencies`（内联进 `lib/client.js`）；细则见 `docs/ui/primitives-and-shell.md`。

### 组件名册（一处可查，2026-12-09 立）

**判据：新组件先进本表再写实现。**「有现成的就扩展」只有靠这张表才可执行 —— 表里没有的才允许新建，
表里有的必须扩展。名称 → 文件 → 用途 → props → 详述位置，五列缺一不登记。

#### 原语层（`common/primitives/ui.tsx`，16 件，已落地）

| 名称 | 用途 | 关键 props | 详述 |
|---|---|---|---|
| `Button` | 主/次/危险动作 | `variant`(primary\|ghost\|danger) `size`(sm\|md) `loading` `href` `newTab` `title` `className` | 上 §Primitives |
| `IconButton` | 纯图标动作（导航/工具条） | `icon` `label`(必填) `active` `danger` `title` | 上 §Primitives |
| `FoldToggle` | 卡头折叠开关（配 `Collapse`） | `open` `controls` `onToggle` `expandLabel` `collapseLabel` | 上 §Primitives |
| `StatusDot` | 状态点（行内/状态栏） | `kind`(idle\|ok\|info\|warn\|error) `pulse` | 上 §Primitives |
| `Badge` | **状态**徽章（四态语义） | `kind`(info\|ok\|warn\|error) `title` `className` | 上 §Primitives |
| `Chip` | **分类**标签（无色中性） | `title` `className` | 上 §Primitives |
| `Banner` | 说明横幅（四态） | `kind`(ok\|error\|info\|warn) | 上 §Primitives |
| `Card` | 卡片容器 | `className` `style` | 上 §Primitives |
| `Spinner` | 加载转圈（内联/遮罩） | `label` | 上 §Primitives |
| `Field` | 表单字段（标签+控件+说明） | `label` `hint` `tooltip` | 上 §Primitives |
| `SectionTitle` | 区块标题行 | `title` `subtitle` `tooltip` `action` | 上 §Primitives |
| `Empty` | 空状态占位 | `children` | 上 §Primitives |
| `Checkbox` | 多选/执行前选项 | `checked` `onChange` `label` `disabled` `indeterminate` | 上 §Primitives |
| `Switch` | 设置型单一布尔 | `checked` `onChange` `label`(必填) `disabled` `id` | 上 §Primitives |
| `Segmented` | 页内子视图切换 | `items` `active` `onChange` `ariaLabel` | 上 §Primitives |
| `Stepper` | 向导步骤（只读指示） | `steps` `ariaLabel` | 上 §Primitives |

#### 与名册并列的其他共享件（`common/*.tsx`，非 ui.tsx，各有专节）

`Select`（自绘下拉，15 处）、`Skeleton`/`SkeletonList`/`SkeletonTable`/`SkeletonRows`（首次加载骨架）、
`Collapse`/`ViewSwitch`（出现/消失动效）、`Modal`/`ConfirmDialog`（弹层）、`MoreMenu`（⋮ 菜单）、
`ErrorBanner`（错误链末端）、`ProgressBar`、`ReportView`、`DiffTable`（双栏差异）、`CopyButton`、
`ContentPicker`（内容选择）、`CommandPalette`、`RunsCenter`、`SectionComposition`。
查它们去各自的 §6 小节 —— 本表只钉「叫什么、在哪、干什么」。

#### 布局层（`common/layout/`，5 件已建）

**顺序即依赖顺序**：前三个是页面骨架三件套，每个页面第一眼就是它们；后两个是列表与底栏形态。
样式仍只进 `src/client/styles/**/*.css`（经 `config-manager.module.css` 清单汇入），页面层只准布局属性（`css-layout-only-guard.test.ts`）。

| 序 | 名称 | 用途 | 关键 props | 状态 |
|---|---|---|---|---|
| 1 | `PageHeader` | 页面/下钻标题区（可选返回+标题+描述+右侧动作） | `title` `description` `tooltip` `onBack` `backLabel` `actions` | ✅ 已建 |
| 2 | `Toolbar` | 工具条（按钮组+筛选+右侧搜索/尾随控件） | `children` `filters` `search` `trailing` `inline` | ✅ 已建 |
| 3 | `SectionCard` | 内容区卡片（标题+徽章+动作+内容+可选视口填充） | `title` `subtitle` `tooltip` `badge` `actions` `fill` `busy` `children` | ✅ 已建 |
| 4 | `RowList` | 行列表（统一行高/密度/悬停/选中） | `items` `selectedId` `onSelect` `density` `empty` | ✅ 已建 |
| 5 | `PageFooter` | 固定底栏（左状态/次要动作 + 右主次按钮组） | `leading` `children` `className` | ✅ 已建 |

#### 控件层（`common/controls/`，3 件已建 / 2 件裁决不建，2026-12-09）

**复用判据先行**：建之前先查 `common/` 19 个 tsx + `ui.tsx` 16 原语。

| 名称 | 用途 | 关键 props | 状态 |
|---|---|---|---|
| `StatTile` / `StatTiles` | 指标磁贴（值在上、标签在下）+ 磁贴组 | `value` `label`；组 `children` | ✅ 已建 — 复用 `.factCell`/`.factValue`/`.factLabel`/`.factGrid` |
| `KeyValueList` | 键值清单（标签在前、值可等宽） | `items[]`（`label` `value` `mono?`） | ✅ 已建 — 同一套类 |
| `SearchInput` | 搜索框（放大镜 + 原生 `type=search`） | `value` `onChange` `placeholder?` `label` `disabled?` | ✅ 已建 — 复用 `.searchRow`/`.searchRowInput`（与历史页 `.historySearch` 并联同规则） |
| ~~`Table`~~ | ~~通用数据表~~ | — | ⛔ **不建**：`.dataTable` 已有 20+ 条规则与 6 种变体（sticky 表头 / 行悬停 / 选中 / 操作列 / 数字列 / 暗色列 / 首屏逐行入场）。再包一层只是给同一套 CSS 起第二个名字 |
| ~~`Tooltip`~~ | ~~悬停提示气泡~~ | — | ⛔ **不建**：§7 已裁决「说明文字只有原生 `title` 与常驻正文两个承载体」，且 2026-11-14 把 71 处 ⓘ 自绘气泡整体下线。再建等于把刚拆掉的那套装回来 |

### 布局行原语（2026-09 补：把「行」的语义与间距集中定义，禁止各处内联 margin）

- `.actionRow`：通用操作行（flex + nowrap→wrap，`margin: 0 0 10px`）。
- `.actionRowTop`：上方紧跟说明文案的操作行（同 `.actionRow` 但**上边距 10px**），
  用于「hint / 计数行之后才是按钮」的场景（同步页「配置同步通道」与「选择同步分区」）。
  **普通 `.actionRow` 没有上边距** —— 直接跟在文字后面会把按钮与文字贴在一起（实测过）。
- `.actionRowSpaced`：`.actionRow` 的**上间距修饰**（`margin-top: 8px`）—— 用于「紧跟在卡片/结果块
  后面的收尾操作行」。定义必须排在 `.actionRow` **之后**：两条都是单类选择器，`.actionRow` 写的是
  `margin: 0 0 10px` 简写，写在前面会被它盖掉。**只有这一个上间距修饰**：以前各处写
  `style={{ marginTop: '12px' }}`，现在统一到它（8px），不要再造 12px 的第二档。
- `.tabRow`：**独占一行**的分段/页签行（`.modeTabs` 是 inline-flex，直接跟在文案后
  会与文案同行）。**当前无调用点**：同步页的「默认 / 高级」模式分段已移除（分区恒由用户
  手动勾选），本类保留为原语，供后续需要独占一行的分段控件使用。
- `.headRow`：卡头单行（标题左、动作/徽章右）。与 `.groupHeader` 的区别：不做
  baseline 对齐（按钮组需居中），且 `.headRow .groupLabel { margin-bottom: 0 }`，
  否则标题的 8px 下边距会把整行撑高。右侧推靠用既有的 `.statusSpacer`。
- `.authorRow`：标签 + 值的居中行（关于页作者行），同样带 `.groupLabel{margin-bottom:0}`。
- `.statRowStack`：`.statRow` 的**纵向堆叠修饰**（`flex-direction: column; align-items: flex-start`，
  gap 4px）。窄栏里「一个大数字 + 一句说明」并排会挤成两行折字，堆叠后读起来是一条。
- `.statRowWrap`：`.statRow` 的**折行修饰**（`flex-wrap: wrap`，gap 8px）。徽章行条目数不定时用它，
  窄栏里折行而不是溢出卡片（导入页「来源」徽章行）。
- `.blockStack`：**块级纵向堆叠**（column，gap 12px）—— 一屏里几个彼此独立的块（Banner / 徽章行 /
  动作行）之间的统一节奏。与 `.statRowStack` 的分工：后者是「同一条事实的多个字段」（4px）。
- `.sectionOptionRow`：同步分区弹窗里「分区勾选行 + 该分区专属参数」（历史会话的「最新 N 个」）
  的纵向容器。**必须包在 `Checkbox` 之外** —— `Checkbox` 内部是 `<label>` 元素，
  把输入控件放进去会让「点输入框」也切换勾选状态。
- `.kvRow + .actionRow`：**分隔线之后紧跟操作行**必须补 `margin-top: 8px`
  （`.kvRow` 只有下边框、没有下外边距，`.actionRow` 没有上外边距 → 按钮紧贴分隔线；
  用户实测：档案页「运行状态」里的「停止」按钮贴在横线上）。
- `.historyRow`：`padding: 6px 8px`（左右各 8px）。行位于带边框的滚动容器 `.historyScroll` 内，
  此前只有纵向 padding → 时间/摘要文字紧贴容器左边框（实测仅 1px = 边框本身）。
- **教训（本轮踩到）**：`.field` 自带 `margin-bottom:10px`，任何用 `align-items:flex-end`
  把「字段」与「按钮」并排的对齐都会因此差 10px（实测 select 底 1042 / 按钮底 1052）。
  在并排容器里必须把该字段的 margin 归零（见 `.snapshotPickerRow .field`）。

### 表单宽度纪律（本轮修正的回归）

`.input/.select` **不得**全局 `width:100%`：它们大量出现在行内 flex 容器里
（市场筛选、同步快照下拉），全局满宽会让每个控件各占一整行。
满宽只在**纵向**容器内按需生效：`.field > .input/.selectRoot { width:100% }`
（`.selectRoot` = 自定义下拉的根节点，见 §6 `Select`）
（`.field` 是 column flex），路径映射则用 `.pathOld/.pathNew { display:flex;
flex-direction:column }` 让内部 input 拉满。市场筛选用 `.marketFilterGrid`
（2 列 grid）+ `.marketFilterSearch`（跨列）+ `.marketFilterMeta`（元信息行）。

---

## 7. 文案与安全呈现

- **文案克制（2026-10-12 用户要求；2026-10-21 扩到整页）**：**页面** / 预览 / 弹窗 / 卡片只留**用户要判断或操作**的信息。
  机制、范围、内部判据的解释（「留点时记录了 N 个目录」这类）**不铺陈** —— 要解释就挂 `title` 或文档；
  同一屏不重复同一件事。判据：**删掉这句后用户还能不能做出同样的决定**
  —— 能，就删。
- **删掉文案后先改结构，别把说明加回来（2026-10-27 全仓文案审计落地顺序）**：判定「删了这句用户
  做不出同样决定」之后，按此顺序补**结构**：①**同一事实只留一处**（页脚 `shell.version` 删掉 ——
  「关于」页的版本徽章是唯一出口；`BackupScheduleCard` 卡头与事实行各挂一枚同一徽章时删卡头那枚）；
  ②**状态 + 动作**取代操作说明（`ContentPicker` 插件清单未读到：`未读取` 徽章 + `重试` 按钮，
  不再是「先读取某个分区」的句子；读取中用 `读取中`）；③可点段已能到达的目的地不再给同名按钮
  （首页工具栏与状态条、侧栏三处都进「远程同步」时删工具栏那颗）；④**后果写进动作名/徽章**
  （`rollback.switch.diverged` 由长句改「开关旁徽章 + 一次点击生效」）；⑤同一屏禁止「按钮名 + 复述
  按钮名的说明」与「标题 + 复述标题的副标题」。禁用原因 `title`、防截断 `title`、说明性 `title` 里的
  机制说明**不在**本条的删除范围内（那是替代载体，不是重复文案）。
- **页面保持简洁（2026-10-21 用户要求）**：新增页面 / 区块先做减法 —— 功能背景介绍、说明段落、
  重复的区块标签、装饰性副标题**一律不加**；能在既有区块承载的内容不新开区块；每个新增元素
  必须能回答「它改变了用户哪个决定或操作」，答不上来就不加。
- **`title` 只放「用户从名字读不出来」的东西（2026-11-14 用户要求；原 ⓘ 台账 83 → 67，现随组件整体下线）**：
  判定顺序 ①删：把控件名/按钮名换成一句话（「点了会填地址」「点行看详情」「预填文件名可改」）、
  动作回执（点了自然会看到结果）、事实已在本屏可见（勾选态/徽章/占位符已经说了）。②留：不可逆或破坏性
  后果（卸载本机插件、覆盖已存密码）、凭据去向（只进 DSH 凭据槽、不进同步文件与日志）、静默后台行为
  （自动删除旧备份、错过的时间点不补跑、置顶快照豁免清理）、输入规则（桶名 3-63 位、别把 token 拼进 URL）、
  无法从界面推断的边界（「公开仓库会公开配置内容」「自动同步遇到加密快照会跳过」）。**同一事实只挂一处**：
  会话体检的机制说明只在弹窗标题行，入口卡片不再复述同一段。
- **表单自动保存时不要「立即保存」按钮（2026-11-14）**：保存本来就自动（防抖 + 卸载补发），按钮既不能改变
  结果也不产生新信息 —— 用户退出弹窗再进，值还在，这就是回执；成功只留 2.4 s 的「已保存」徽章，失败照常弹 toast。
- **不可逆边界改写成标题后缀，默认参与状态写进徽章（2026-11-14 第二轮；提示层台账 67 → 61）**：
  「只读预览 · 零写入 · 确认后才执行」这类**一句话边界**贴在面板标题右侧（`.hint` 与标题同行），
  恢复 / 回退 / 会话整理计划 / 外部导入预览四处不再藏进提示层 —— 它决定「现在点下去会不会改盘」，
  属于决策依据而不是补充信息。同理，同步分区选择器把「默认同步 / 默认不同步」直接写进
  `mode.sectionPortable / PlatformSpecific / DeviceSpecific` 徽章，弹窗级那颗说明图标随之下线。
- 全部用户可见文案走 i18n 字典（zh 源 / en 镜像；`ConfigManagerKey` 编译校验）。
  - **两套字典各管一段**：React 壳（`src/client/`）走 `t()`（`config-manager` namespace，
    `ConfigManagerKey`）；`src/ui/*` 与 `src/client/common/*` 的渲染器走 `UiT`
    （`src/ui/i18n.ts`，`UiTextKey`）。报告/错误/进度文本属于后者 —— 传给渲染器的
    `t` 必须一路带下去（`renderExportReport(report, t)`），否则英文界面里报告正文会是中文。
  - **动作 id 不是文案**：`suggestedActions()` 之类返回的是动作 id（`done`/`fixIssues`），
    渲染前必须映射到字典键（导入结果页的收尾按钮走 `import.done`），禁止把 id 直接渲染进按钮。
  - **分区显示名**：`SectionId → 文案` 的单一映射是 `common/data/section-labels.ts`
    （`SECTION_LABEL_KEY` / `sectionLabel(id, t)` / `sectionLabeler(t)`，`Record<SectionId, …>`
    全量覆盖 ⇒ 新增分区忘配文案会编译失败）。导出选择器、导入选择器、兼容性页分区网格、
    分区构成卡一律传同一个 `sectionLabeler(t)`；`ExportFlow.categories[].label` 保留给
    报告/日志等非 UI 场合，**不再**作为界面显示名（同屏术语漂移见 §9 anti-pattern 8）。
    配套：`ExportFlow.validateSelection()` 返回**结构化结果**（`{ valid, unknown, deviceSpecific }`），
    不再拼中文警告文本 —— 纯逻辑层只说「哪些分区有问题」，文案与分区名由展示层走 i18n 组装。
- 错误/报告/历史摘要渲染前 `redact()`；历史条目中的 `[REDACTED]` 在展示层
  可读化为「（文件名已脱敏）」。
- **计划 / 分析文本同样是「展示文本」**（t6 评审登记的 high）：宿主把 `analyzeImport` /
  `export-preview` 的结果直接回传浏览器，`PlanItem.description` / `detail` 可能含**未脱敏的本地明文值**
  （实测 MCP 的 env / headers，如 `env.MCP_TOKEN`、`headers.Authorization`），全仓没有 plan 级脱敏
  —— UI 是最后一道闸门。渲染点必须逐个过 `redact()`：`ConflictList`（description + detail，
  先整体脱敏再 `splitConflictDetail` 切分）、`ImportWizardView` 收尾清单、`ProfilesPanel` 档案原文
  （`package.json` / `cordis.patch.yml` 文本，patch 里可能内联字面量密钥）、
  `SnapshotsPanel` 恢复计划 / 差异查看、`SyncConfirmView`（description / detail / diff）、
  `ContentPicker` 单元副标题（`u.detail`）、市场条目导入审阅面板（`MarketImportReview`：
  逐项摘要的条目名与明细，两处调用点共用该组件故只需登记一处）。
  `ContentPicker` 的**单元名**同样要过 `redact()`：**先脱敏、后中段省略**（顺序不可反 —— 先截断会让
  被切掉的密钥不再匹配值形状模式而漏网），`title` 用脱敏后的值；`ProgressBar` 的 `view.label` /
  `view.detail` / 徽章 label 亦按同一规则处理（评审 G-01 / G-03 登记后已落地）。
  该组渲染点由源码守卫 `src/client/common/plan-text-redaction.test.ts` 钉死，且已按评审 G-09 升级为
  **按渲染点断言**（原先是文件级 `contains`：同文件里去掉某一处 `redact()` 仍会绿灯 —— 例如只断言
  `description`、`detail`/`diff` 裸渲染照样通过）。现在 `RENDER_POINTS` 表里每个渲染点两条断言
  （已脱敏写法**恰好出现 1 次** + 裸写法**不得出现**），并校验每个登记文件都真的 import 了 `redact`
  ⟹ **去掉任意一处 `redact()` 都会红灯**（24/24 逐点变异验证通过，恢复后全绿）。
  维护约定：新增「宿主文本 → JSX」的渲染点**必须**登记进 `RENDER_POINTS`（该表是这类渲染点的单一登记表）；
  本守卫仍是源码级（组件无测试框架），不覆盖运行时行为，也不覆盖未登记的新渲染点。
- 备注等自由文本若编码损坏（全问号）显示「（备注不可读）」。
- 密码/凭据绝不落 sessionStorage、绝不回显（run-store 白名单单一出口）。
  - **导出/备份密码**：仅内存传入，用完即弃。
  - **同步通道的加密/解密密码**（product requirement）：勾选「加密备份」后保存到 DSH credentials
    的独立槽位（值永不进 sync-*.json / 响应 / 日志 / 备份），取消勾选即删除；解密密码只在
    拉取的快照**确实加密**时被使用。UI 只拿得到 `configured` 布尔，据此显示
    「密码已保存到本机 / 留空即沿用」与危险语义的「删除已保存密码」按钮（`variant="danger"`）。
- **字典不留死键**（UI-24）：描述**已不存在交互**的键必须删除或接线；确认死键后再删，
  zh / en 两侧同时删（`Record<keyof typeof zh, string>` 保证键集合一致，漏删一侧即编译失败）。
  刻意例外：`import.conflicts.review` 保留无引用态（`ConflictList` 有注释说明：
  Review 会被收集器计为 unresolved → 「下一步」永久禁用，属死路，故不提供该选项）。
  **`overview.*` 死键清理（评审 G-08，2026-09 已完成）**：删除 16 个零引用键
  （`overview.subtitle` / `overview.loading` / `overview.running` / `overview.quick.{title,export,import,
  exportHint,importHint,syncHint,backupHint,backupFailed}` / `overview.suggest.{title,schedule,sync}` /
  `overview.activity.viewAll` / `overview.location.scheduleOn`，zh/en 同步删）。
  **动态键族必须保留**（复核方法：逐个模板串 + 键类型联合）：`overview.${health.textKey}`
  （`overview.health.*`，4 个）、`overview.kind.${e.kind}`（`KNOWN_KINDS` 的 13 个 + `kind.other`）、
  `overview.metric.<OverviewMetricKey>`、`overview.meta.<OverviewMetaKey>`、`overview.state.on/off`
  —— 这些键在源码里没有 `'overview.x'` 字面量，**不是**死键。
  配套已清理（t15）：`overviewSuggestions()` 及其类型（`src/ui/overview-view.ts`）曾无 UI 消费者，
  随 `overview.suggest.*` 死键一并删除（全仓 grep 确认零引用，含字符串/动态引用；对应单测同步移除），
  `src/ui/overview-view.ts` 不再产出 `overview.suggest.*` 键。

### 说明文字：悬停 title vs 常驻正文（2026-11-14 起）

**承载体只有两个**（原 `InfoHint`（ⓘ 自绘气泡）已于 2026-11-14 整体下线，71 处渲染点全部改挂
原生 `title`；组件文件、`.infoHint*` CSS、同名守卫测试与 `MOVE_PINS` 台账一并删除）：

1. **悬停 `title`** —— 用户从名字读不出来的补充信息：机制怎么工作 / 边界与限制 / 输入规则 / 省事提示 /
   凭据去向 / 静默后台行为。落地形态：`Field.tooltip`（渲在字段标签那个 `<span title>` 上）、
   `SectionTitle.tooltip`（渲在 `<h3 title>` 上），其余逐处 `title={t('…Hint')}`，挂在**它说明的那个
   标题 / 标签 / 按钮 / 行容器**上。**不得挂到没有可见文字的东西上**：一个 `<span>` 只装控件时先找它左边
   那行标签，找不到就挂按钮本身（`SyncProbeRow` 的「测试连接」、`WorkDirCard` 的「收养」）；
2. **常驻正文** —— 用户**当下**必须看到才能安全决策的那句（判据见下）。这类文案不许降级成 `title`
   —— 没悬停就等于没写。

**常驻不动（原 KEEP 八类，仍然逐字适用）**：① 动态校验错误 / 失败原因（`css.formError`、`ErrorBanner`、
`ErrorList`、`ReportView` 失败文本）；② 动态安全与不可逆告警（锁定中 / SAFE MODE 生效中 / 恢复失败 /
「取消勾选会删除已保存的密码」/ 隔离与回滚的逐条后果）；③ 状态 / 进度 / 等待文本；④ 禁用原因（`title=`
上的解释 —— 它本就是 title，但必须**当场**可读）；⑤ 空态解释；⑥ 行内防截断 `title=`；
⑦ `SectionTitle.subtitle` / `css.cellMeta` 只承载动态或元数据；⑧ `ConfirmDialog` / `Modal` 内的
危险操作说明。

**分界线仍是那一句**：**删掉这句，用户还能不能做出同样的决定？** 能 → 要么删，要么挂 `title`；
不能 → 常驻。

**归属不清时改标题，不加常驻说明**（issue #143，2026-11-14）：用户怀疑「这份设置到底管不管 X」时，
那个怀疑本身就是决定的一部分 —— 但它不该变成一段常驻正文，也不该只活在悬停里。做法是让**分组标题**
说出覆盖面（`retention.titleScoped` =「保留策略（快照 + 定时备份）」），外面套一段 `.retentionSection`
（0.5px 发丝线 + 12px 内距）把它从相邻设置里划出来；边界细则（置顶快照 / 未收敛恢复点恒豁免）仍留在
悬停 `title`。跨页指路同理只写进既有 `title`：`autosync.retentionNotice` 按阅读顺序用空格接在
`autosync.description` 后面，告诉同步页读者「远端快照也按它裁剪、入口在首页」——不新开页面、不加常驻块。

**输出形态**：`title` 挂的是**纯字符串**（`t('…Hint')`），不是节点；多句要拼就按阅读顺序用空格连
（`title={t('merge.scopeNotice') + ' ' + t('merge.bulk.hint')}`）。`Field` / `SectionTitle` 删掉了
`info?: ReactNode` 入口（改 `tooltip?: string`），组件因此**恒渲染 `<label>`** —— 没有 ⓘ 按钮就不存在
「点 label 转发到按钮」的问题（t12 那条纪律随之失效）。

**为什么不用自绘气泡**（记判据，别再试第二版）：要把气泡渲染稳，需要 Portal 进插件根容器、宿主画布 ∪ 锚点
夹紧、悬停/聚焦/点击固定三通道、Esc 不得连带关外层弹窗、初始焦点不得抢、量测前不绘制 —— 这一整套
只服务一个灰点图标，而用户得先发现它才可能读到；原生 `title` 零实现、零守卫、浏览器自带可达性。

**迁移台账（2026-11-14，71 处，逐键见 git 与 `docs/archive/2026-10-info-hint-migration.md` 的 t1–t15 历史）**：

- 页面级副标题 → `SectionTitle.tooltip`：`section.description`（同步页 + 市场页）、`profiles.subtitle`、
  `merge.subtitle`、`rollback.desc`、`foreign.source.hint`、`import.{select,consult,decryptArchive,paths,secrets,
  compatibility,picker}.hint`；
- 段头 / 字段标签 → 同一元素 `title`：通道配置弹窗 13 处、`workdir.title`、`diskUsage.clean.hint`、
  `profiles.create.hint`、`about.{diag.hint,update.offline,cli.hint}`、首页备份卡 4 处、`history.retention.hint`、
  `export.{encryptHint,includeSecretsHint,fileNameHint}`、`authosync.*` 等；
- 按钮 / 行容器：`probe.hint`（测试连接按钮）、`workdir.adoptHint`（收养按钮）、`cloud.pathStyleHint`（S3 行）、
  `merge.scopeNotice + merge.bulk.hint`（工具栏标签）；
- 弹窗级说明（原 `Modal.Header.trailing` 的 ⓘ）：`mode.sessionsPickHint` / `sessions.desc` / `sessions.layout.desc`
  改挂各自标题或页签、标题行文字；
- 2026-11-14 前四轮（t13–t15）已删的键**照旧不恢复**（同步设置弹窗那 12 处、`export.hint` 等）。

---

---

## 8. Responsive

- 弹窗收缩（视口 <900px，弹窗变 100vw-48px）：`.ovGrid` 单列、统计/快捷网格 2 列、
  `.secretFields` 单列、`.pagePad` padding 12px。
- 表格列宽用 th 显式宽度 + `table-layout: fixed` + 内容 ellipsis；先压缩次级列，
  最后主列；固定开销（时间/操作列）优先于内容列。

---

## 9. Anti-patterns（禁止）

1. 零值/纯状态装饰卡（为填格子而存在的 KPI 卡）。
2. 与一级导航重复的第二套入口卡。
3. warn/error 语义色用于建议性/营销性内容。
4. 无标签的 utility 图标混在导航行（图标按钮必须 aria-label + title）。
5. 尾部截断文件名/时间戳（区分信息在后缀时用中段省略）。
6. 固定高度容器内容不满（空黑块）——用 fit-content 或真实内容填充。
7. 全同徽章列（同一状态重复 n 次）——降级为状态点。
8. 同屏术语漂移（同一概念多个名字）。
9. 手写文本符号图标（▣⇥⇤⟳◷⭳⌕✕⧉→ 等）——统一用 `common/primitives/Icon.tsx`（lucide-react）。
   **已有防线**：`src/client/icon-layer-guard.test.ts` 扫全部 UI 源码的**字符串字面量**（注释与测试夹具除外），
   发现形状符号即失败 —— 这条规则此前只是散文，`RestorePlanView` 的 `▸/▾` 因此长期没被发现。
10. 新建弹窗用手写 `dialogMask+dialogCard` 而无 focus trap——统一用 `common/primitives/Modal.tsx`（Radix Dialog）。
11. 加载中的按钮**只把文案换掉（没有加载图标）**——进行中态必须给出可见的加载图标，
    新调用点直接传 `Button loading`（原语自动渲染图标 + 禁用 + aria-busy）。
    自造状态会让「有没有图标」「按钮多宽」随调用点漂移（用户实测：同一排按钮有的转圈有的不转）。
    反向同样禁止：**手写 `{busy ? <Spinner /> : t('…')}` 把文案吞掉**（只剩一个圈，读不出点的是什么、
    读屏也丢了动作名）。该换文案只在原文案本身是进行时分词时使用（如「导出中…」），且只能出现在
    `loading` 已经给了图标之后 —— 判据是「加载中有没有丢动作名」，不是「有没有转圈」。
12. 用形变/动画**装饰静态图标**，或把形变铺到导航与语义图标上——形变是「状态确实变化」的可见化
    手段，仅限 `ExpandChevron`（折叠展开/收起）。新调用点**必须显式传 `reducedMotion="user"`**
    （morphicons 缺省 `"never"`，会无视系统减弱动效设置）。
13. **给没有状态切换的静态图标套 Morphicons**（或为「以后可能要形变」预先登记数据）——形变的收益只在
    「同一个 DOM 节点换了图标」时兑现；静态图标套形变 = 多打一份 vanilla `lucide` 数据却永远不触发，
    是纯体积亏损。判据见 §6。
14. 骨架与转圈用反：用骨架替换**按钮内联 / 遮罩**里的进行中反馈（那里没有布局轮廓可给），
    或给整块首屏加载只留一个居中转圈（用户先看到一个空页面再整页跳变）。另外别把「加载中…」
    这类文案加回骨架旁边：骨架只留骨架，语义走 `role="status"` + `aria-busy` + `aria-label`
    （守卫 `src/client/common/feedback/skeleton-guard.test.ts`）。判据见 §6 的 `Skeleton` 条。
15. 给「视图级切换」加动画却用 key 重建了**需要保状态**的容器（把带 `useState` 的向导主体、
    带进行中态的卡片塞进 key 变化的包装层）—— key 变化会卸载重挂整棵子树，本地态归零
    （与 AGENTS.md「进行中操作也算状态」是同一个坑）。判据：只对**分支渲染不同组件**的视图用
    `ViewSwitch`；容器内部有要保留的状态时改用 `Collapse`（不重建，只改高度）。
    `Collapse` 侧的同款红线：**不得**为省 DOM 在收起时卸载内容 —— 那条路只能得到展开侧动画
    （被卸载的子树没有高度可插值，收起必然瞬塌）。
16. **绕过 `--cm-*` 直接写 `--dsw-alias-state-*` / `--dsw-alias-button-info-*`**（v3）——
    四态与主色必须经语义中间层，否则改一次语义要扫全文件（v2 实测 140 处散落、四态 5 份实现）。
    执行者：`css-token-guard.test.ts`。
17. **在 scale 之外新造字号 / 间距 / 圆角 / z-index**（v3）—— 先改 §3–§5 的档位表与守卫白名单，再改代码；
    就地写一个「差不多」的值是这条规范此前失效的唯一原因（实测 10 档字号 / 9 档圆角 / 10 档 gap）。
    执行者：`css-scale-guard.test.ts`（含反自检：注入越界值必须被抓到）。
18. **把隐式全局状态做成看起来全局的控件**（v3）—— 例：页面级的「加密与密钥 / 解密密码」卡绑定一个
    被别的按钮悄悄切换的「当前通道」。控件必须与它**作用的实体同屏**（在通道卡内 / 或在以该通道为题的弹窗内），
    否则用户会以为两个通道共用一份设置（不变量 §3-19）。
19. **卡套卡 / 列表套框（双圈边框）**（2026-11-01 视觉 pass）—— `.card` 已经给了 1px 外框 + 表面色，
    卡内再放一个自带 `border` + `radius` + 更深底色的容器（`.activityRows`、`.diskUsageScroll` 曾经的
    写法）会得到两圈同心框，而更深的那层底色被读成「卡片里挖了个洞」。卡内滚动区一律
    `border:none; border-radius:0; background:transparent`，只用行分隔线划分。判据是「这一层边框
    在描述什么边界」—— 答不出就是多余的。
20. **卡内留 >40px 的纯空带**（panel-void）—— 典型来源是「让最后一张卡吃掉剩余高度」：8 行数据撑到
    400px 后，下方 150px 纯卡面被读成「表格还没加载完」。正确做法是**卡片高度随内容**
    （`.activityRows` 用 `max-height` 限高内滚），把留白交给页面层级 —— 页底留白读起来是「这一页
    就这么长」，卡内留白读起来是「还没渲染完」。
21. **同一排控件混高**（如 28px 输入框配 24px 按钮）—— 右边缘参差、视觉重量错乱。同排一律同高，
    次要性由 `variant="ghost"` 承担，不用 `size` 缩小。执行者：视觉复查（`npm run build` 之后看截图）。
22. **同一张卡里放两个填充主按钮** —— 一屏只能有一个主行动。偶尔并列的入口（Configure… / Merge from
    remote）里，主行动由状态决定（`pickSyncPrimary`），其余降 ghost。
23. **把「当前 / 已选中」表达成禁用的动作按钮**（如当前档案位上灰掉的 Stop）—— 禁用按钮读作
    「这里有个坏掉的东西」。没有动作这件事的正确表达是**没有动作**，状态交给徽章或行内文字。
24. **表格列不给宽度就指望浏览器分对**（`table-layout: fixed`）—— 浏览器按首行内容分配，后出现的长值
    会被挤到只剩省略号，而那一列往往正是唯一的答案列（Cleanup policy）。显式给 `th` 宽度，
    内容列 `white-space: normal` 允许换行，数值列 `overflow: visible; text-overflow: clip`（数值不该省略）。
25. **并排多个等宽含义不同的文字按钮，宽度各随文案**（2026-11-01 同步页）—— 三个按钮左对齐成一排时，
    宽窄差形成锯齿、右边缘全不齐，而每个都像主行动。同一逻辑组里的并列动作要么**平分整行**
    （`.actionRow[data-split] > * { flex: 1 1 0; min-width: 0 }`，主次只靠 variant），要么
    **低频诊断动作收成图标按钮**（28px，与同排控件同高，`aria-label` + `title` 给全名）。
26. **按钮文案带尾随省略号**（`配置…` / `选择…` / `Configure…`，2026-11-01 同步页）—— 省略号在本仓
    只用于**文本截断**（§8 mid-ellipsis）与**进行时**（`正在同步…`），不承担「点了会打开对话框」的暗示：
    按钮形状、▾ 已经说明有下一步，加省略号只让按钮更宽、更犹豫。
27. **悬停提示只解释「你没得选的事」**——「改动会即时保存」「关闭即完成」给不了任何决策依据：用户没有
    「不保存」这个选项，读完不改变任何动作。`title` 的准入是**能改变下一步动作**的信息（凭据写哪儿、
    覆盖谁、冲突怎么办、失败能否重试），不满足就删，不缩成一行小字安慰自己。
28. **英文文案写 `(s)` / `(ies)` 括号式复数**（`1 file(s)`、`3 day(ies)`，2026-11-01 全站）—— 单数时读作
    「渲染漏了」，复数时多打一对括号白占宽。插值层已有 `{n, plural, <one>|<other>}`（`src/ui/i18n.ts` 的
    `makeUiT`，`|n| === 1` 取 one），**名词与动词一起进段**（`{n, plural, item was|items were}`）——
    只把名词段化会留下 `3 item were skipped`。中文不写这段。
29. **同一个数在相邻两处各说一遍**（`Syncable sections 9` 与 `9 selected`，2026-11-01 同步页）—— 两处
    永远同源，读者却要判断「这俩是不是一回事」。一个数字只出现一次，需要分母就写成 `9 / 12 selected`
    放在真正做决定的那个控件旁边，事实格只留别的维度。
30. **同一族弹窗里「取消」的位置不一致**（2026-11-01 恢复弹窗）—— 主操作恒在最右、取消紧邻其左；
    危险操作用 `variant="danger"` 表达，**不靠把按钮搬到左边**。位置不一致时用户的手指会按经验点，
    结果点中的是「回退」。
31. **把小节标题下的开关拆成独立一行「☑ 启用」**（2026-11-01 自动同步卡）—— 标题已经说明了这块是什么，
    再把同一件事写成一行「启用」等于让它和下面的子设置（间隔、作用域、冲突策略）平级，读起来像四个
    互不相干的选项。判据：**开关是这一整块的主语就并入标题行**（标题 + `statusSpacer` + 右侧开关，
    `.settingsGroupHead`），只有「一行一开关」的纯清单才用 `.settingsRow`（左 label 右控件）。开关的
    `<label>` 只包文字、不包任何可点元素 —— 否则「点提示」会变成「改设置」；没有可见文字时用
    `aria-label` 补齐，别为了放下文字再加一行。
32. **一次性的成功回执做成常驻面板块**（2026-11-01 环境页启动档案）—— 启动成功这种「发生完就结束」的
    事实，若同时走 toast 又留一块行内 Banner，用户关不掉、还以为是需要处理的状态。**瞬时回执用
    `toast.ok`**；常驻块只留给 `pending` / `warning` 这类**需要持续可见或需要用户动手**的状态
    （warn 横幅 + 日志路径 + 关闭按钮已经够）。拆 Banner 时逐项核对**能力有没有丢**：带 token 的
    「打开实例」链接要由常驻的「运行状态」卡承接（`Open` 按钮），不能随横幅一起消失。
