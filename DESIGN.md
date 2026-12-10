# 🎨 DESIGN.md — DSH Config Manager 视觉设计规范（Workbench Design System）

> **本文件是项目 UI / UX / Visual Style 的 Single Source of Truth。**
> **2026-10-06 UI v3 重做**（方案与迁移映射见 `docs/archive/2026-10-05-ui-redesign-v3.md`）。
> 任何开发者或 AI Agent 在创建、修改前端界面前必读；若本文件与代码冲突，以代码为准并更新本文件。
>
> **v2 章节作废声明**：`docs/archive/2026-10-02-ui-rebuild-v2-skeleton.md` 的 §4/§5/§7–§9
> 与本文 2026-10-06 之前的 §1、§1.1、§2、§3–§5、§9 **已被 v3 取代**（该文档仅作评审记录保留）。
> v3 的三处结构性变化：① 一级导航收敛为 4 页（市场退出导航、成流程）；
> ② 语义色改为 `--dsw-*` → `--cm-*` → 组件 的三层单向依赖；③ 字号/间距/圆角/层级有了**源级守卫**。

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

## 1. IA（信息架构，UI v3 2026-10-06）

Shell（`ConfigManagerSection`）：导航条 + 内容区（页面 / 流程面板）+ 状态栏。

- **一级导航（图标 + 短标签页签）**：首页 / 产物库 / 同步 / 环境（**v3 收敛为 4 项**）。
  **市场不再是一级页面** —— 它由 Task 面板承载（入口：产物库底栏「逛市场 / 发布到市场」+ ⌘K 两条命令）。
  页签数量**不随功能增长**：放不下的项由 `navLayout` 从末项起移进「更多 ▾」（见 §6 Shell）。
  v3 是「4 页签 + 4 图标」（⌘K / 活动 / 历史 / 关于），中英双语都留有余量。
- **容器判据（唯一规则，v3 三条）**：多阶段向导 → Task 面板；**只读浏览 → Task 面板**（同壳）；
  单次决策 + 报告 → Modal；其余常驻任务域 → 页面。**没有第四种容器。**
- **命令面板**：`⌘/Ctrl+K`，命令表 `src/ui/commands.ts`（21 条，2026-10-08 增「回滚点」；2026-10-10「检查点」整体改名为「工作区 + 会话回滚」）—— 增一个功能 = 注册一条命令。
- **状态栏（28px 圆角条）**：状态点 + 就绪/进行中/恢复待处理 + 进行中**任务名 + 不定态细进度条**
  （本层只有「在跑 / 没跑」的布尔，真实百分比住宿主 `/progress`；编一个百分比就是撒谎）；
  在跑时整句可点开「活动记录」；右侧是插件与 DSH 版本。
- **救援可达性（不变量，不得打折）**：全局 SAFE MODE 横幅常驻；命令面板里**「事故恢复」与「救援模式」两条命令**；
  环境页「维护与诊断」子视图是它们的共同落点（2026-10-08 起同族再加一条「回滚点（工作区 + 会话回滚）」命令，落点相同）。

### 1.1 v3 的页面构成（2026-10-06 重做，替代 v2 的五页签）

| 页面 | PanelId | 回答的问题 | 子视图 |
|---|---|---|---|
| **首页** | `home` | 这台机器现在怎么样？我下一步做什么？ | 无（状态条 + 工具栏 + 最近活动表） |
| **产物库** | `library` | 我手上有什么产物？能对它做什么？ | 源筛选（全部 + 四源） |
| **同步** | `sync` | 跨机同步这条管道通不通？怎么配？ | 无（每通道一张卡：Git / WebDAV / S3 / Gist） |
| **环境** | `environment` | 这台机器有哪些 DSH 实例？健康吗？ | 2 个：档案 / 维护与诊断 |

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

- **流程任务层（Task Mode，2026-10）**：导出 / 导入 / 逛市场 / 发布市场是**多阶段流程**，
  活动 / 历史 / 关于是**只读视图**，它们统一由内容区上的全宽侧滑面板 `.taskPanel` 承载；
  面板只在 `panel === task.origin` 时渲染（切走收起、切回续做），状态住 `runStore.task` 且**不持久化**。
- **容器判据（选容器的唯一依据）**：多阶段向导 → Task 面板；单次决策 + 报告 → Modal。
- **命令面板**：`⌘/Ctrl+K`，命令表在 `src/ui/commands.ts` —— 增一个功能 = 注册一条命令，
  不必再往 564px 的导航条里挤一个页签。
- **状态栏（28px 圆角条）**：状态点 + 就绪/进行中/恢复待处理 + 插件与 DSH 版本；
  与顶部页签条同款「圆角分段条」外观（四周留白 8px，不再通栏贴底）。
- 页内子视图切换一律用 `Segmented`（如备份页：安全快照 / 备份文件 / 定时备份 / 事故恢复）。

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

## 3. Colors（三层单向依赖：DSH token → `--cm-*` → 组件）

**方向不可逆**：组件规则只消费 `--cm-*`；`--dsw-*` 只允许出现在 `--cm-*` 的定义行里。

| 语义角色 | 中间层 token（组件只写这层） | 来源 |
|---|---|---|
| 主要 / 次级 / 弱化文字 | `--cm-text-1/2/3` | `--dsw-alias-label-primary/secondary/tertiary` |
| 主色按钮上的文字 | `--cm-text-on-accent` | `--dsw-alias-label-primary-foreground` |
| 页面 / 卡片表面、hover 底 | `--cm-surface-1/2`、`--cm-surface-hover` | `--dsw-alias-bg-layer-1/2`、`--dsw-alias-interactive-bg-hover` |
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

**2026-10-17 对齐原生**：上表新增的这些 token 全部取自 `dsh-client-ui-theme` **实际发布**的名字
（逐条比对本机 app.asar 的 411 个 `--dsw-*` 定义，脚本核对；插件引用的 59 个 token 里除宿主运行时自带的
`--dsh-content-font-*` / `--dsh-chat-content-width` 外全部命中）。三条硬约束继续成立：
① 组件规则只写 `--cm-*`；② 状态色 / 按钮填充只允许出现在 §1 定义行；③ **每个 `var(--dsw-*)` 都带兜底值** ——
老宿主缺 token 时退化为可读的近似色，而不是整条声明失效。

**修正（同轮发现）**：`--cm-info` 此前指向 `--dsw-alias-state-info-primary` —— **DSH 里没有这个 token**
（状态色只有 business / success / warn / error / idle）。自定义属性「无效于计算值」会让三个消费点
（任务面板底色、状态点、行首色条）静默退化成透明/继承色。现按同义别名接到 `--cm-accent`
（原生 Tag 的 info tone 用的也是 business 主色）。

- tint 一律 `color-mix(in srgb, var(--cm-*) <pct>%, transparent)`；**零硬编码色值**（扫描器已在 `ui-audit` 验证：命中全在注释）。
- 语义映射：成功=ok、业务信息=info、警告=warn、错误/危险=error。
- **执行者**：`src/client/css-token-guard.test.ts` —— 四态/主色 token 只允许出现在 §1 TOKENS 定义行；
  组件规则里出现裸 `--dsw-alias-state-*` / `--dsw-alias-button-info-*` 即红灯。
  结构类 token（label / border / bg / hover / input）**不受约束**：它们语义稳定，直用更短、更易读。
- **同一执行者也管 TSX 内联样式**：`var(--dsw-`、`fontSize` 字面量 px、`color`/`background` 字面量色值、
  `padding`/`margin`/`gap` 字面量 px 在 `src/client` 的 TSX 里出现即红灯（tsx-01）。
  例外只能进 `TSX_STYLE_WHITELIST`，每条写明「为什么它不能进 CSS」且带 `max` 上限（只许减不许增，
  迁干净后必须删条目 —— tsx-02 抓死条目）。`Modal.Body` 的 `maxHeight`、`gridColumn`、`width: auto`、
  `ProgressBar` 的动态宽度百分比、`Icon` 的 `style` 透传属于**合法最小补丁**，不是债。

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

---

## 5. Spacing & Shape

> **2026-12-09 按稿扩展（library-page 逐像素还原）**：设计稿（`.tmp/design/library-page`）**不是**按旧的 9 档间距 / 4 档字号 / 5 档圆角画的。
> 按「稿是视觉权威」把稿值**加进允许集**（扩展守卫，不是关守卫），每条都能回溯到设计稿实测值：
> 字号新增 **14px**（时间线行名）；圆角新增 **5px**（行内展开键 / 徽章）；行高新增 12.5 / 13.75 / 17 / 18 / 18.75 / 19 / 21px（稿给按钮、标签、元数据行写的是 px 行高）；
> **2026-12-09 第三轮（环境页指标卡）**：行高再增 **20px** —— 稿 `.ev-metric-line` 的说明行写死 20px（`env-ui.css`），实现是继承行高，实测这是 `.ev-body` 口径下 8.2pp 里的一块（来源 `audit/out/night-env.md` §十六 组 E）；同组的值行 27px 用比例 `1.5`（18px 值字号）表达，未新增档。
> 间距新增 **3 / 5 / 7 / 9 / 17 / 20**，另登记两条布局豁免：26px（库页展开态左缩进）、30px（搜索框放大镜留位）。
> 库页专属色另立一层 `--cm-lib-*`（稿的 --sy-* 实测色：muted #5b6068 / tag #4a4f57 / info #2a5d9e / ok #157a46 / warn #8f5406），宿主同角色 token 差 6–30 个通道值。
> **2026-12-09 第二轮**：`--cm-lib-ok` / `--cm-lib-warn`（含 `*-soft`）升为**四态徽章的 ok / warn 两档**——
> `.badge[data-kind='ok'|'warn']` 直接用它们，不再 `color-mix(--cm-ok|--cm-warn)`。理由：稿的徽章色就是
> `--sy-ok` / `--sy-warn`，而宿主 `#22c55e` / `#f59e0b` 比稿亮 6–30 通道（实测 `style-diff` 报 2 徽章 × 2 属性）。
> 边界：**只改徽章本体**，`--cm-ok` / `--cm-warn` 本身与 `--cm-*-label`（状态点、进度条、横幅文字）一个都没动。
> 旧台账 `audit/snap-ledger.md` 里「把稿值 snap 回旧档」的结论**作废** —— 那正是上一轮差距大的根因。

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
- 动效：**令牌统一** —— `body` 上定义 `--cm-motion-fast/base/slow`（120/180/300ms；
  slow 就是进度条的 300ms 推进；**2026-10-12 从 .section/:root 的旧位置修回 body** —— 那次 token 作用域
  迁移把它们整段丢掉了，全仓只剩 `var(--cm-motion-*)` 的引用 ⇒ 每一条 animation/transition-duration 都
  在 computed-value 阶段失效、全部动效静默退化成「瞬变」。定义回 body 与其余 `--cm-*` 同层，
  Portal 到 body 的弹窗才继承得到）、
  `--cm-motion-ease-out`（`cubic-bezier(0.16,1,0.3,1)`，入场用）、`--cm-motion-ease-in-out`
  （循环动效用）；各处只引用变量，不再各写一遍毫秒值。现有动效清单：
  颜色过渡 120ms ease（含状态点 / 步骤条的状态色）、进度条 300ms、面板滑入与通知入场 180ms、
  状态点脉冲 1.2s、
  **页面入场 180ms**（`.pagePad` 的 `pageEnter`：opacity + 4px 上浮；React 侧以 `key={panel}`
  重建节点，换页时重放一次）、**弹窗入场/退场**（`.dialogMask` 淡入 120ms + `.dialogContentCenter`
  **纯淡入** 180ms：`dialogIn` 的 keyframes 只写 opacity（2026-10-21 用户反馈「弹窗出现的时候有时候
  动画会发生形变」后，从「淡入 + 4px 上浮」改掉）—— **入场不得用 scale**（卡片靠 `translate(-50%,-50%)`
  自居中，scale 会改变可见尺寸/位置），**也不得用位移**（上浮让每帧落在非整数像素上，1px 外框与
  0.5px 分隔线逐帧重采样 ⇒ 观感是「形变/抖动」；且内滚条在动画中途才出现时会挤压宽度）；
  退场仍是 0.98 微缩。关闭走 `[data-state='closed']` 的
  `maskOut`/`dialogOut` ——
  Radix 的 Presence 会保持节点挂载并等 `animationend` 再卸载，所以退场只需写 CSS）、
  **折叠 180ms**（`.collapse`：`grid-template-rows` 0fr ⇄ 1fr，**展开与收起两端都有动画**；
  用法见 §6 的 `Collapse`）、**视图切换入场**（`.viewEnter`：`ViewSwitch` 的 key 重放）、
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

## 6. Components（config-manager.module.css 类）

### 与 DSH 原生组件的对齐（2026-10-17）

**复用优先的三层策略**（判据 = 稳定接口 + 回落可用）：

| 层 | 做法 | 现状 |
|---|---|---|
| ① **直接用原生组件** | 帧内惰取 `@deepseek-ai/dsh-client-ui-primitives`（`common/host-primitives.ts` 是**唯一出口**：三态缓存 + try/catch，老宿主回落本地实现） | **徽章 `Badge` → 原生 `Tag`**（tone 映射在 `src/ui/badge-tone.ts`，可单测）；另有 `FileTypeIcon`、`projectUserText` |
| ② **规格对齐（CSS 层）** | 原生组件 API 与本插件语义不匹配时（如 `Button` 没有 danger/loading/href、`Select` 需要自绘键盘与 ARIA、Modal 走 Radix 且 Portal 必须回收插件根容器），**不硬换组件**，而是把视觉规格逐值抄成原生取值 | 按钮 / 输入 / 下拉 / 复选 / 状态点 / 分段 / 卡片 / 表格 / 弹窗 / 通知 / 提示（下表） |
| ③ **自研** | 原生没有对应物（高密度数据表、内容选择树、恢复计划视图、步骤条、任务中心） | 保持不变 |

**逐组件规格（取自 `dsh-client-ui-primitives/lib/*.module.css` 实测值）**：

| 组件 | 原生取值（抄进本插件的部分） |
|---|---|
| Button | `.button.sm` = 28px 高 / `radius-sm` / `padding: 0 10px` / 12px 字 / 0.5px 透明边框；ghost 描边 `border-l3`、hover `interactive-bg-hover`、active `interactive-bg-active`；disabled `opacity: .4`；danger hover = `interactive-bg-hover-danger` |
| IconButton | 原生关闭钮 = **28×28** / `radius-sm` / 透明底 / hover `interactive-bg-hover`（小尺寸 18px 档保持不变：级联树的展开 chevron） |
| Input / Select 触发器 | 32px 高（本插件沿用紧凑 28px 档）/ `0.5px` `border-l4` / `radius-sm`；**聚焦只换描边色**（不再叠 box-shadow 环）；placeholder `label-dimmed`；disabled 用 `label-tertiary`（原生不用 opacity） |
| 复选 / 单选 | **16×16**（原 14）/ `accent-color: --cm-brand`（原生 `brand-primary`）/ 焦点环走原生配方 |
| Tag 语义（徽章 / 横幅） | 同色 **10%** tint 作底（warning 用 **12%**）+ 同色文字；药丸圆角（`corner-shape: round` 由宿主全局 `*` 规则提供） |
| 状态点 | 原生 `StateDot` 几何：**10px 槽位**里 `::after` 画 60% 实心核、色走 `currentColor`；idle 用 `state-idle-primary` |
| 分段控件 | 轨道 = `interactive-bg-hover`（无边框）+ 2px 内距；选中片 = `bg-layer-1` + `--cm-shadow-1`（原生指示片用 soft elevation） |
| 菜单 / 下拉弹层 | `--cm-menu-surface` + `--cm-menu-backdrop`；`radius-lg`；`border: 0`（边缘由 elevation-prominent 提供）；行 `radius-md`、hover `--cm-hover`、disabled `.4`、分隔线 `0.5px border-l2` |
| 弹窗 | 遮罩 `--cm-mask` + `--cm-mask-blur`；卡片 `bg-layer-2` + `--cm-shadow-2` + `radius-lg`（原生模态是 `radius-panel` 28px —— 那是**顶层**模态的档，本插件的弹窗嵌在设置面板里，取 MenuSurface 的 16px）；标题 500 字重；底部 `0.5px border-l2` 分隔线 |
| 通知（Toast） | 原生 toast 表面：`--cm-toast-bg` / `--cm-toast-fg`（**两个主题下都是深色**）、`radius-lg`、`--cm-shadow-2`、`padding: 12px 16px`、14px 字、仅用图标表达状态色（不再给整条加状态描边）、warn 文字用 `--cm-warn-label` |
| Tooltip 表面（自绘气泡时代遗留） | `--cm-tooltip-bg` / `--cm-tooltip-fg`（深色、两主题一致）、`radius-sm`、`--cm-shadow-1`；2026-11-14 起说明文字改挂原生 `title`，**这两个 token 与那条规则已无消费方**，保留仅为不误删历史定义 —— 新代码别用 |
| 数据表 | 行分隔线 `0.5px border-l2`（含全站 9 处行分隔线），表头 11px `label-tertiary` |
| 骨架 | `--cm-skeleton`（原生 skeleton 底色） |

**菜单里的分隔线（2026-12-09，同步页需求单 ①）**：`MoreMenu` 的危险动作分组前有一条 0.5px 发丝线。

- **分隔是数据，不是样式附属**。`MoreMenuItem` 是判别联合，其中一支是 `{ kind: 'separator' }`；
  调用方在 items 数组里放一条决定**线在哪**。`common/MoreMenu.tsx` 渲染成 `<div role="separator">`。
- **为什么不用 `[data-danger]::before` 伪元素**：伪元素会让**每一个** danger 项都带线，而线只在
  危险分组之前出现一次。用伪元素就必须再加一条「第一个 danger 项」的选择器（`:first-of-type`
  在混合项里不成立），等于把数据形状编码进 CSS 的后代组合里 —— CSS 没有能力知道哪个是「分组」。
- **`options` 必须从 `selectable`（过滤掉 separator 之后的集合）生成，不能从 `items`**：
  否则键盘 ↑/↓ 会停在分隔线上（它不可聚焦，高亮却不响应是死键），
  且 `commit(index)` 的索引会与真实项错位一档 —— 点「删除」执行的是上一项。
  过滤放在生成 options 的那一处，键盘导航 / `initialActiveIndex` / `commit` 就全部自动正确。
- **组件侧不变量由守卫钉住**：`common/controls/controls-guard.test.ts` 的 `C-06` 断言
  separator 行不带 `onClick` / `onMouseEnter` / `tabIndex` / `data-active` / `data-danger`，
  且 `options` 的来源是 `selectable`。

**徽章四态修复**：`ui.tsx` 原先拼的 `badgeOk/badgeInfo` 等类名在 CSS Modules 表里**从未存在**，
四态徽章长得一模一样；现在 ① 走原生 Tag 调色板（success/info/warning/danger），② 回落路径也补上了
`.badge[data-kind]` 的同口径 tint —— 两条路径语义来自同一张映射表。

**状态色当文字色：`--cm-*-label` 与实测对比度（2026-12-09）**

四态本体（`--cm-ok` / `--cm-warn` / `--cm-error` / `--cm-accent`）是**填充色**，直接当文字色在浅色主题下
大面积不达标。`--cm-*-label` = 本体向 `--cm-text-1` 混合（浅色压暗 / 深色提亮，两侧同向改善），
比例 55 / 80 / 85 / 58 是按「保留最多原色且仍 ≥ 4.5:1」解出的。**四态本体一个都没动** ——
`--cm-ok` 25 处消费、`--cm-error` 38 处、`--cm-accent` 75 处，动本体是全局地震。

`Stepper` 已完成点的「✓」是这条纪律的第一个案例（视觉冒烟 R1，浅色 1.99:1）：

| 主题 | 前景 | 点底色 | 对比度 |
|---|---|---|---|
| 浅 · 改前 `--cm-ok` | `rgb(34,197,94)` | `rgb(220,246,229)` | **1.99:1** ✗ |
| 浅 · 改后 `--cm-ok-label`(55%) | `rgb(25,116,61)` | 同上 | **5.09:1** ✓ |
| 暗 · 改前 `--cm-ok` | `rgb(34,197,94)` | `rgb(35,61,45)` | 5.19:1（本来就过）|
| 暗 · 改后 `--cm-ok-label`(55%) | `rgb(131,221,165)` | 同上 | **7.23:1** ✓ |

- 点底色 = `color-mix(in srgb, var(--cm-ok) 16%, transparent)` 叠页面底色（`--cm-surface-1`）。
  算的时候必须按合成后的实际值，不能拿 `--cm-ok` 本体当背景 —— 那样会把 1.99 算成「好像还行」。
- 最不利情形（父级是更亮的 `--cm-surface-2`，深色 `rgb(47,47,51)`）：改后 6.20:1，仍过。
- **「按合成值算」这条口径本身就是判据**：按 16% 合成后算出的改前浅色值**正好是 1.99:1**，
  与 `visual-smoke.md` 里无头浏览器独立实测的数字吻合 —— 模型对了才会复现别人的数。
  拿 `--cm-ok` 本体当背景会算出 1.6 / 2.2 之类的错数，那种结果反过来会误导人去改本来没问题的地方。
- **`.stepperConnector`（已完成段的连接线）不改，已评估 / 豁免**：它是
  `color-mix(... --cm-ok 45%, transparent)` 的 1.5px 细线，浅色约 2.3:1，低于非文字图形 3:1 门槛。
  判据：**信息已由圆点 + 标签文字承担**，细线是冗余装饰，不适用 3:1。下一个人不必再查一遍。
- **不许为了凑 4.5 把「✓」改成深灰**：那等于抹掉状态色，用户分不出已完成 / 待办。
  要走的是「本体向文字色混合」，保住色相与四态语义。
- 同一套文字档也用在 `.selectOption[data-danger]`（菜单「删除」）、`.dangerButton`、四态 chip、
  `.runsLogLine[data-k]`、`.runsSummaryItem`、`.runsProgressStatus[data-status]` —— 新写「状态色当字」
  的地方直接取 `--cm-*-label`，不要再裸用本体。

### Primitives（common/ui.tsx）

- `Button`（primary/ghost/danger × sm/md；`href` 外链同款外观）。**`loading=true` 时由原语自动前置
  `Spinner`**（同时自动 `disabled` + `aria-busy`）—— 调用方只给普通文案；既然图标由原语给，
  同一个按钮上**不要**再手写一个 `<Spinner/>`（会得到两个转圈）。此前「有没有加载图标」取决于
  每个调用点是否记得写，漏写处只换文案、没有任何进行中反馈（用户实测：任务中心的终止/确认、
  灾备页的撤销/重做、历史导出）。**新代码一律用 `loading`**；历史遗留的
  `{busy ? <Spinner label={…}/> : 文案}` 写法仍有图标，可读性略差、不必为它单独改一波。
- `IconButton`（`.iconBtn`；`active`/`danger` 修饰；必须 `aria-label`）
- `StatusDot`（idle/ok/info/warn/error + `pulse`）
- `Badge`（info / ok / warn / error → **原生 `Tag` 的 info / success / warning / danger tone**；
  原生包不可用时回落同口径的 `.badge[data-kind]`）。**只表达状态**：`BadgeKind` 就四态，不扩 `neutral`；
  拿不到语义的标签不要硬塞一个 tone。
  **尺寸档（2026-12-09，按 library-page 稿）**：稿有 3 档，用 `size` 变体表达，不另造组件；
  档位只改盒模型与数字对齐，四态色仍由 `kind` 决定 ——
  缺省（12/18、pad `0 6`、圆角 5，= 稿 `.lb-badge`）、
  `size="stat"`（12/17、pad `1 7`、圆角 6、`tabular-nums`，= 稿 `.lb-stat`：恢复计划统计 / 咨询统计 / 查看摘要）、
  `size="score"`（12.5、pad `0 6`、圆角 4、`tabular-nums`，= 稿 `.lb-dim-score`：咨询维度分）。
  宿主 `Tag` 路径只尽力透传 `data-size`，认不到就是宿主默认尺寸（比对走本仓库的 span 路径）。
- `Chip`（`.chip`，中性标签原语，2026-11）：19px 高 / pill / `--cm-fs-meta` / `--cm-hover` 底，
  与 `Badge` 同一条基线（同高、同内边距、同字号、同圆角），差别只在**无色** —— 语义维度上中性，
  视觉上不抢注意力。用于来源 / 适配器 / 产物类型 / 有无改动这类「分类而非状态」的标签。
  它是 `.kindTag` 那套第二视觉体系（16px / `r-1` / weight 600）的唯一替代：**已删除，不要再造第三套**
- `Banner`（四态；操作按钮一律**内嵌右侧**）
- `Segmented`（页内子视图切换；受控）
- `Card` / `Field` / `SectionTitle` / `Empty` / `Checkbox` / `Stepper`
- `InfoHint`（ⓘ 自绘气泡原语）**已整体下线（2026-11-14，用户要求）** —— 用户原话「把所有页面的 ! icon
  都替换成悬停能读到的 title」。71 处渲染点全部改挂**原生 `title`**：`Field` 的 `tooltip`、`SectionTitle` 的
  `tooltip`，以及逐处 `title={t('…Hint')}`；该组件文件、`.infoHint` / `.infoHintBtn` / `.infoHintBubble`
  一组 CSS、同名的守卫测试（含 `MOVE_PINS` 台账）与它的 Portal 依赖一并删除。
  现行判据（替代原「三通道 + 摆放」全部纪律）：**说明文字只有两个承载体 —— 原生 `title`（悬停可读、界面零图标）
  与常驻正文（用户当下必须看到才能做决定的那句）**；分界线仍是§7 那句「删掉这句用户还能不能做出同样的
  决定」。为什么不是自绘气泡：Portal 进插件根、宿主画布∪锚点夹紧、悬停/聚焦/点击固定四通道、Esc 不连带关
  外层弹窗、初始焦点不得抢 —— 这一整套只服务一个灰点图标，读起来还要用户先发现它。
- `Select`（`common/Select.tsx`，2026-09 替换**全部**原生 `<select>`，15 处）：自绘下拉。
  为什么必须自绘：`appearance: none` 只改触发器，**展开后的弹层仍是系统控件**（深色主题下是亮底
  系统菜单），且吃不到 `--dsw-*` token（§3 硬约束）。触发器复刻 `.input` 盒模型，弹层走
  layer-2 + 阴影 + 120ms 入场，chevron 180° 旋转标示展开态。
  自绘要多扛三件事，缺一不可：① **键盘语义**（↑/↓ 跳过禁用项并环绕、Home/End、Enter/Space 提交、
  Esc 关闭且必须 `stopPropagation`——它可能位于 Radix 弹窗 / 侧滑面板内，冒泡会连带关掉外层）、
  ② **ARIA**（combobox + listbox + option，`aria-expanded`/`aria-activedescendant`/`aria-selected`/`aria-disabled`）、
  ③ **贴边翻转**（`data-align`：右侧剩余不足 260px 时改右对齐，否则弹层会被 `.section` 的 overflow 裁掉）。
  可测的索引推导（初始高亮/移动/首尾）在 `src/ui/select-model.ts`（node 单测）；组件只装配。
  选中项**不用右侧对勾**（用户要求移除），改为「主色加粗 + 10% 主色底 + 左侧 2px 主色条」。
- `Spinner`（13px 转圈 + 可选文案）。**环是 SVG 几何**（两个 `<circle>`：底环 30% 对比度的完整圆
  - 25% 实色圆弧 `stroke-dasharray`，共用同一个 `@keyframes spin`）—— **不是**
  `border + border-radius: 50%`：13px 的盒子上 2px 边框占直径 15%，且只有 `border-top` 实色、
  其余三边仅 25% 不透明度，栅格化后视觉上只剩一条亮弧、形状读不出来（2026-09 用户实测反馈
  「加载的 icon 不是圆形」：像素测量显示形状**本来就是**近圆 20×19，问题在观感不在几何）。
  着色一律 **`currentColor`**（与 lucide 图标同一约定）：写死 `--dsw-alias-state-business-primary`
  会在**主色按钮**（蓝底）上变成蓝画蓝、图标「隐形」，用户只看到按钮莫名变宽（真机截图）。

- `Skeleton` / `SkeletonList` / `SkeletonTable` / `SkeletonRows`（`common/Skeleton.tsx`）：**整块内容首次加载**
  的骨架占位（列表 / 表格 / 详情）。与 `Spinner` 的分工是**硬的**：**有布局轮廓可给 → 骨架**
  （首屏列表、数据表、详情正文）；**没有轮廓可给 → Spinner**（按钮内联的 `Button loading`、
  大分区读取遮罩 `.pickerOverlay`、轮询中的小区域）。骨架先给出「这里将出现什么」，
  数据到货时页面不跳变；转圈则只表达「正在进行」。无障碍：视觉块统一 `aria-hidden`，
  加载语义由外框的 `role="status"` + `aria-busy` + `aria-label` 承担，**骨架不渲染任何可见文案**
  （2026-11-04 用户第二条：「删除骨架屏的所有关于加载的描述，骨架屏只保留骨架」—— 色块下面那行
  「加载中…」与 Spinner 的措辞重复，且会在数据到达时消失；`label` 继续复用调用点已有的 `xxx.loading`
  键，但**只做无障碍名**，不再落成可见文本）。着色只用「弱化文字色」的低透明 tint + 一条同色高光，
  不引入第二个色系；`prefers-reduced-motion: reduce` 下退化为静态占位块（§15）。
  形态：`line` 正文行 / `title` 区块标题 / `block` 区块 / `row` 行条目，
  多行时按 `nth-child` 做长短交错 + 逐条递进延迟（避免整块齐闪）。
  `SkeletonRows` 是**紧凑行**骨架：单行高度对齐真实行（产物库/回退点 52px，图标 20px、
  标题 38% / 说明 24% / 右侧动作 56×20），用于「行结构已知的密集列表」—— 行高对齐后
  数据到货不跳变，因此优先于 `SkeletonList` 的通用卡片块。
  **区域骨架 = 真实容器类的镜像**（2026-11-19，同步页通道区首个案例
  `client/sync/SyncChannelSkeleton.tsx`）：当整块内容由**多个已知组件**拼成
  （通道卡 = `.card` + `.cardTitleRow` + `.statRow` + `.factGrid` + `.actionRowTop` + 折叠体），
  骨架**照抄那套容器类**、只把文字与控件换成等高的 `.skc*` 占位块，不要另画一套灰条
  —— 盒模型（内边距 / 行距 / 间隙 / 按钮高度）与真实内容逐项同源，换装时高度才真的不变。
  「铺几张卡、哪张带展开体、有没有附加行」由 `src/ui/` 的**纯函数**给（与真实渲染共用同一条
  `channelRemoteReady` 判据，可单测），组件层只做映射；判不了形态的通道**宁可不铺**，
  也不铺一张随后被拆掉的假卡（骨架建了又消失比没有骨架更晃）。
  **判据（硬）**：页面 / 面板 / 弹窗**正文**的首次加载**一律骨架**，不得只留一个居中转圈
  （用户会先看到空页面再整页跳变；2026-10 全站统一过一次）。`Spinner` 只剩三种场合 ——
  按钮内联（`Button loading`）、`.pickerOverlay` 这类**读取遮罩**、以及
  **已有内容之上的局部刷新/轮询**（骨架会把已读内容清空，反而更差）。

- `Collapse` / `ViewSwitch`（`common/Motion.tsx`）：**内容出现/消失**的两个动效原语。
  - `Collapse`（折叠容器）：`grid-template-rows` 0fr ⇄ 1fr + 内层 `overflow: hidden`，
    展开/收起**两端**都有高度动画（`height: auto` 不可插值；`{open && …}` 只能做出现一侧）。
    硬约定：内容**始终挂载**（收起时有高度可插值才谈得上动画），收起态靠
    `visibility: hidden`（延迟到高度动画结束）退出 tab 序与绘制；容器 `id` 恒存在，
    触发器的 `aria-controls` 不再写 `open ? id : undefined`。
    代价：收起后内部 DOM 仍常驻（ContentPicker 单元行上限 1000 行、`RestorePlanView` 的
    diff 面板同理）—— 这是本仓库明确接受的取舍，换来两端都有动画。
    当前调用点：ContentPicker 的分区级与分组级、RestorePlanView 的「无动作」分组与行 diff。
  - `ViewSwitch`（视图切换入场）：带 `key` 的包装层，key 变化 = 重建节点 = 入场动画重放。
    **只用于「分支渲染不同组件」的视图级切换**（备份页 4 个子视图）。
    包装层透传纵向 flex 填充链（`.viewEnter` 自带 `flex: 1 1 auto` + column），
    否则子视图的 `flex: 1` 会失效、页面底部重新出现空洞。
    反例（禁用）：包住带 `useState` 的容器（如导入向导体）—— key 变化会把本地态归零（§9 #15）。

- `FoldToggle`（`common/ui.tsx`）：**卡头行尾的折叠开关**（图标按钮 + `ExpandChevron` 形变，
  2026-10-12 维护与诊断瘦身时抽出）。与 `Collapse` 成对使用：调用方自持 `open` 状态并用 `Collapse`
  包住正文，本原语只管触发器（`aria-expanded` + `aria-controls`，`aria-label`/`title` 取展开与收起
  两个方向的已翻译文案）。形态与 `ContentPicker` 分区行、`SyncChannelEntryCard` 完全一致。
  **摆放判据**：折叠只收**说明与明细**；卡头必须留下「收起后仍读得懂的摘要」——
  状态徽章、计数与主操作（含危险操作按钮）一律留在标题行，绝不藏进折叠体。
  **边界**：§7 KEEP 的 8 类文案（尤其安全与不可逆操作告警）不得只活在折叠体里 ——
  首屏看不到等于藏起来（救援模式卡即按此：危险按钮与机制说明在标题行下方常驻，
  折叠体只收「已开启时的生效状态」明细，且无明细时连开关都不渲染）。
  **不适用**：需要「收起即卸载」的内容（`Collapse` 契约是始终挂载，收起也要有高度可插值）；
  **固定高度 + 内滚视口**的卡（`.diskUsageCard` / `.fillCard` / `.fillViewport` 一类）——
  折叠容器是 flex 项、其自动最小尺寸 = 内容高度，会把卡盒撑破并把内滚容器从高度链里摘出去。

### 组件名册（一处可查，2026-12-09 立）

**判据：新组件先进本表再写实现。**「有现成的就扩展」只有靠这张表才可执行 —— 表里没有的才允许新建，
表里有的必须扩展。名称 → 文件 → 用途 → props → 详述位置，五列缺一不登记。

#### 原语层（`common/ui.tsx`，16 件，已落地）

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

#### 布局层（`common/layout/`，7 件，规划中 → 2026-12-09 起建）

**顺序即依赖顺序**：前三个是页面骨架三件套，每个页面第一眼就是它们；后四个是具体形态。
样式仍只进 `config-manager.module.css`，页面层只准布局属性（`css-layout-only-guard.test.ts`）。

| 序 | 名称 | 用途 | 关键 props（规划） | 状态 |
|---|---|---|---|---|
| 1 | `PageHeader` | 页面标题区（标题+描述+右侧动作） | `title` `description` `actions` `tooltip` | 待建 |
| 2 | `Toolbar` | 工具条（按钮组+筛选+搜索位） | `children` `filters` `search` `align` | 待建 |
| 3 | `SectionCard` | 内容区卡片（标题+动作+内容） | `title` `actions` `children` `subtitle` `tooltip` | 待建 |
| 4 | `TwoColumn` | 侧栏+正文两栏 | `sidebar` `children` `side`(left\|right) `width` | 待建 |
| 5 | `RowList` | 行列表（统一行高/密度/悬停/选中） | `rows` `selectedId` `onSelect` `density` | 待建 |
| 6 | `Drawer` | 右滑抽屉面板（Modal 薄壳） | `open` `onClose` `title` `children` `width` | 待建 |
| 7 | `DiffView` | 差异视图（DiffTable + 文件列表） | `hunks` `beforeLabel` `afterLabel` `title` | 待建 |

#### 控件层（`common/controls/`，3 件已建 / 2 件裁决不建，2026-12-09）

**复用判据先行**：建之前先查 `common/` 19 个 tsx + `ui.tsx` 16 原语。

| 名称 | 用途 | 关键 props | 状态 |
|---|---|---|---|
| `StatTile` / `StatTiles` | 指标磁贴（值在上、标签在下）+ 磁贴组 | `value` `label`；组 `children` | ✅ 已建 — 复用 `.factCell`/`.factValue`/`.factLabel`/`.factGrid` |
| `KeyValueList` | 键值清单（标签在前、值可等宽） | `items[]`（`label` `value` `mono?`） | ✅ 已建 — 同一套类 |
| `SearchInput` | 搜索框（放大镜 + 原生 `type=search`） | `value` `onChange` `placeholder?` `label` `disabled?` | ✅ 已建 — 复用 `.searchRow`/`.searchRowInput`（与历史页 `.historySearch` 并联同规则） |
| ~~`Table`~~ | ~~通用数据表~~ | — | ⛔ **不建**：`.dataTable` 已有 20+ 条规则与 6 种变体（sticky 表头 / 行悬停 / 选中 / 操作列 / 数字列 / 暗色列 / 首屏逐行入场）。再包一层只是给同一套 CSS 起第二个名字 |
| ~~`Tooltip`~~ | ~~悬停提示气泡~~ | — | ⛔ **不建**：§7 已裁决「说明文字只有原生 `title` 与常驻正文两个承载体」，且 2026-11-14 把 71 处 ⓘ 自绘气泡整体下线。再建等于把刚拆掉的那套装回来 |

### 第三方原语（2026-09 Visual Polish 引入，按 `DEVELOPERS.md` 「第三方 UI 库准入」评估落地）

仅引入**无样式/行为级**原语，视觉仍 100% 走 `--dsw-*` token + 本文件规范，不引入第二套视觉体系：

- **图标 = lucide-react**（`common/Icon.tsx`）：取代散落文本符号图标（跨平台字形/基线漂移）。
  统一描边 **1.75** / `currentColor` 继承父级语义色。尺寸 **4 档**（`size` prop 直传像素，2026-12-09 立档）：

  | 档 | 值 | 用在哪 | 实测 |
  |---|---|---|---|
  | `xs` | **12** | 徽章内、元数据行、密集表格单元格 | 14 处 |
  | `sm` | **13** | 与 base 正文（12.5px）**齐平**的行内图标：下拉 chevron、行内箭头 | 4 处 |
  | `md` | **14** | **缺省**。正文行内的语义图标、按钮内图标 | 32 处 |
  | `lg` | **16** | 独立图标动作按钮（刷新 / 探测）、区块级 | 2 处 |

  - **13 与 14 不是两套层级，是两个对齐目标**：13 跟 12.5px 正文齐平（输入框内的 chevron、行首指示箭头），
    14 跟 14px 行高齐平（段落内的语义图标）。选档先问「它要和哪条基线对齐」，不要按「大小差不多」挑。
  - 新增尺寸前先证明四档都不合适；要加第五档必须同时合并掉两档，理由写进本节（同字号档的纪律）。

  **体积纪律**：从各图标独立模块路径 `lucide-react/dist/esm/icons/<name>.mjs` 导入
  （非桶导出），保证 rolldown 在 cjs 单文件打包下精确 tree-shake（~18 图标仅 +12KB raw）；
  深路径无类型，由 `src/client/lucide-icons.d.ts` 全局 ambient 声明兜底
  （该文件刻意不含顶层 import，保持全局脚本态，否则 `declare module` 退化为 augmentation 而部分失效）。
  新增图标须同步登记 `Icon.tsx` 映射表 + `lucide-icons.d.ts`。
- **图标形变 = morphicons**（`common/Icon.tsx` 的 `ExpandChevron` / `CopyStateIcon` + `common/morph-icons.ts`）：
  MIT、零运行时依赖。它**不提供图标**，而是让状态切换时两个 stroke 图标做物理形变
  （2D Procrustes + 极坐标插值，旋转自动涌现）。体积：raw ≈ +40KB / gzip ≈ +13KB（**未压缩产物口径**；
  minified 约 8KB gzip —— 本仓库 bundle 不 minify，故按前者记账）。
  **收录判据（唯一判据，不得放宽）**：该 DOM 节点的图标会**随用户可见的状态变化而改变**，
  且形变让「状态变了」这件事被看见。**不满足判据的一律不套形变** —— 静态图标套形变是**纯亏**：
  要多打一份 vanilla `lucide` 数据，却永远不触发形变（§9 反模式 #13）。

  **当前全部落点（两对图标；折叠展开/收起 10 处 + 复制 2 处）**：
  ① **折叠展开/收起 chevron**（同一对 chevron-right ↔ chevron-down）：`ContentPicker` 分区行 + 分组行、
  `RestorePlanView` 分组头（无动作分组，默认折叠）+ 行内差异展开、`ArtifactRow` 产物行、
  `SyncChannelEntryCard` 通道卡、`ChatEntryView` 聊天内回退入口、`ConflictList` 决策分组头
  （分组名 + 计数 + 组内批量留在标题行，行体进 `Collapse`）、`ExecutableEntriesBlock` 只读清单头
  （导入预览页「包含可执行文件」清单，标题 + 计数留在 head 按钮、行体进 `Collapse`），以及 `FoldToggle`（`common/ui.tsx`；
  调用点 = 磁盘占用 / 会话体检 / 救援模式 / 工作区 + 会话回滚）。实测 θ 恒为 90°、lnSigma = 0。
  `RestorePlanView` 两处此前是**手写文本符号 ▸/▾**（§9 反模式 #9 的最后残留），已一并收归形变层。
  ② **复制 → 已复制**（2 处：`OverviewPanel` 的备份目录行与活动行，经 `common/CopyButton.tsx`）：
  空闲 copy ↔ 已复制 copy-check。

  **⚠ 复制对是特制几何，别「简化」它**：自然的 `copy`(2 条子路径) → `copy-check`(3 条) 是**拓扑不匹配** ——
  morphicons 只能把一条已有子路径复用给新对勾，实测那条要缩到 **0.20 倍**并转 **−159°**（`lnSigma = −1.62`、
  `res = 0.66`，对照 chevron 是 0/0），中途是一团乱线；整个 lucide「A + 对勾」家族同理（clipboard-check
  ×0.50、file-check ×0.72、square-check ×0.20，全部实测否决）。因此 `MORPH_ICONS.copy` 用的是
  `copy-check` 的结构 + 一个**退化的「隐藏对勾」**（绕 (8,15) 缩到 4%，落进矩形左边框的描边带里，
  被 round cap 的圆点吞掉 → 空闲态与 lucide `copy` 视觉一致）。拓扑 3↔3 后：矩形与后板 `lnSigma = 0`、
  `res = 0`（纹丝不动），对勾 `lnSigma = 3.22`、`res = 0`（纯生长、零旋转）。
  实测依据与三条断言见 `common/morph-icons.ts` 的 `HIDDEN_CHECK_D` 与 `morph-icons.test.ts`。

  **明确不适用（两类，别硬套）**：
  ① 无状态切换的语义图标（导航、删除、下载、信息…）—— 见上「纯亏」；
  ② `Spinner ↔ 图标` 的切换（`ExportView` 的「加载中 ↔ 预览」、`OverviewPanel` 的「备份中 ↔ 备份」）——
  MorphIcon 只做 **IconNode → IconNode** 的形变，跨组件（旋转环 ↔ 图形）不支持，且把环变成眼睛语义上也不对；
  这类用「条件渲染」+ 各自的静止态即可。

  新增一处形变的配方（两步 + 一步验证）：① 图标对若不在 `MORPH_ICONS` 里，先在 `common/morph-icons.ts` 登记
  （vanilla `lucide` 深路径 + `lucide-icons.d.ts` 补声明）；② 在 `common/Icon.tsx` 加一个**语义命名**的出口
  （如 `ExpandChevron`），不要在调用点裸传图标名 —— 语义出口才能让「为什么这里用形变」留在代码里；
  ③ 用 `morph-icons.test.ts` 的纯核心断言这对图标形变成立（能建出计划、端点落在两个图标上）。
  两条硬约定：`reducedMotion="user"`（morphicons 缺省 `"never"` = **无视**系统减弱动效设置，
  必须显式覆盖）、`spring={MORPH_SPRING}`（临界阻尼 ζ=1.0 **无过冲**，刚度 k=420 ≈ **1.6 倍速**；
  不用 morphicons 的 `smooth`（太慢）也不用 `snappy`（ζ=0.73 有回弹）；参数与理由见
  `common/morph-icons.ts`，由 `morph-icons.test.ts` 断言 ζ≈1 且 170 < k ≤ 700）。
  数据走 vanilla `lucide` 深路径（`lucide/dist/esm/icons/<name>.mjs`，导出的是 IconNode **数据**而非组件，
  因为 `MorphIcon` 只吃数据）；`lucide` 与 `lucide-react` **必须同版本**，否则静态/形变两套图形
  （`morph-icons.test.ts` 断言相等）；深路径类型同样由 `lucide-icons.d.ts` 兜底。
- **弹窗 = @radix-ui/react-dialog**（`common/Modal.tsx`）：统一原先两套弹窗
  （ConfirmDialog 手写 focus trap + 各页内联 `dialogMask` 无 trap）为一套，获得成熟
  focus trap / Esc / 初始焦点与关闭后焦点还原 / body 滚动锁 / Portal 渲染。
  `Modal`（容器，`open/onClose/title/wide/busy/cardStyle/onOpenAutoFocus`）+
  `Modal.Header`（标题行 + 可选关闭按钮 + trailing）/ `Modal.Body`（`scroll/innerRef/onScroll/style`）/
  `Modal.Footer`。Radix Content 用 `.dialogContentCenter` 自居中（Portal 下与 Overlay 平级）；
  旧 `.dialogMask/.dialogCard` 类保留供未迁移弹窗兼容。busy 时守卫 `onOpenChange` +
  `onEscapeKeyDown/onPointerDownOutside/onInteractOutside` 双保险禁闭。
  **已迁移（全部弹窗）**：ConfirmDialog、Profiles 切换预览、Market 条目详情、MyConfigs 上传向导 + 装回本地、
  Snapshots 恢复计划预览 + 备份查看、ReleaseNotes、关于页 `PluginUpdateDialog`（新版本 → 立即更新，2026-10）、
  **SyncSettingsView 全部 5 个弹窗**（通道配置 / 推送预览 /
  推送结果 / 拉取差异 / 一键同步确认 —— 实测为同级独立弹窗而非嵌套，逐个迁为 `<Modal>`，自定义宽度走
  `cardStyle`、限高走 `Modal.Body style`；通道配置弹窗的刷新快照按钮 `🔄` 亦改 Lucide `RefreshIcon`）。
  迁移后全仓再无手写 `dialogMask+dialogCard` 弹窗（`grep css.dialogMask` 仅余注释）。
  **Release 正文渲染是共享原语**（`src/client/about/ReleaseBody.tsx`）：ReleaseNotes 与新版本弹窗共用同一份
  纯文本 Markdown 分块 + 行内格式渲染（零 `dangerouslySetInnerHTML`），**不得各自实现一份**。
  样式同样只有一份（2026-11 收 inline style）：`.releaseBody`（根，纵向 gap 6 / 正文 13px）·
  `.releaseHeading`（+ `[data-level='1']` 更大的上边距）· `.releaseListItem`/`.releaseBullet`/`.releaseItemBody` ·
  `.releaseQuote` · `.releaseCode`（叠在 `.cliCommand` 上）· `.releaseRule` · `.releaseEmpty`；
  弹窗外壳用 `.releaseCard`/`.releaseCardHead`/`.releaseTitleRow`/`.releaseTitle`/`.releaseDate`/
  `.releaseNotesEmpty`/`.releaseNotesLoadingMore`/`.releaseNotesAllLoaded`/`.releaseNotesFoot`/`.releaseNotesFootActions`。
  **唯一留在内联样式里的东西**是标题三级字号 15/14/13px —— 14/15px 不在 §4 的四档内，写进 CSS 会让
  `scale-01` 直接变红；它登记在 `css-token-guard.test.ts` 的 `TSX_STYLE_WHITELIST`（`max: 1`）。
- **构建接线**：`tsdown.config.ts` 的 `deps.alwaysBundle: [/^lucide-react(\/.*)?$/, /^@radix-ui\//]`
  强制把二者打进单文件 cjs（否则被当 dependencies 外部化 → 运行时 `require` 命中 DSH loader
  「module table miss」崩溃）。注意 tsdown 0.22 读 `deps.alwaysBundle`，旧的顶层 `noExternal`
  从 config 根读取、放在 `deps` 内会被静默忽略。bundle 增量约 +136KB raw / +30KB gzip。
- **依赖归类**：二者已被内联进 `lib/client.js`，因此是**构建期依赖** → 放 `devDependencies`
  （放 `dependencies` 会迫使只想复用引擎的 headless 消费者安装整套 React UI 栈）。
  这条不变量由 `src/client/bundle-selfcontained.test.ts` 钉死（build 后跑）；消费方式见
  `docs/contracts/headless-consumption.md`。

### 数据展示

- **数据表**：`.tableWrap > .tableScroll > .dataTable`；变体 `.tableFixed`（固定布局 +
  th 显式宽度 + 内容 ellipsis）、`.tableCompact`（padding 8px）。行 hover 高亮、
  `data-selected` 选中淡底、数字列 `.num` 右对齐等宽、次级列 `.dim`。
  - **操作列**（`.cellActions`）：`overflow: visible; text-overflow: clip` 覆盖 `.tableFixed`
    给所有单元格加的省略号 —— 该列是按钮组，列宽略紧时浏览器会在按钮后补一个「…」
    （备份页两张表都出现过）。宁可略微溢出也不截断；并给 `.tableFixed` 单元格左右各留 12px。
- **磁盘占用卡**（备份页 → 备份文件子页，2026-09）：`.dataTable + .tableFixed + .tableCompact`（列 = 内容 /
  占用 / 文件数 / 回收策略）+ 下方 `.actionRow[data-inline]` 的「立即清理」行。三条约定：
  - **三档回收语义必须显式表达**：`可随时重建`（`Badge kind="ok"`，缓存/暂存）、`{保留期} 后自动回收`
    （`Badge kind="info"`，导出产物/定时备份）、`用户数据 / 安全网（不自动清理）`（`.dim` 文本，快照/同步）。
    可重建区**不显示保留期**（随时可清，给一个「7 天后自动回收」会误导）；到期的量另起一行
    `.cellMetaNoteText`（`其中 X 已到回收条件`）。
  - **未统计 ≠ 0 字节**：子区目录读不到时体积与文件数都留空并显示 `未统计`（`.dim`），顶部补一条
    「部分目录读不到，合计不含它们」—— 显示 0 会让用户以为盘是空的。
  - **数字同源**：卡里的合计、可回收量、按钮上的数字全部由**渲染出来的行现算**
    （`src/ui/disk-usage-view.ts`），不直接用接口的聚合字段；否则宿主聚合与明细一旦漂移，
    用户会按「可释放 600 B」点下去却只释放 0。清理是写操作：只清可重建区，导出产物必须显式勾选
    （`Checkbox`）且确认框转 `danger`；**快照与同步数据永不在候选集内**。
- **状态条**（Overview）：`.statStrip`（健康点 + 可点指标段，名词在前值加粗）。**单行 32px**；**必须带 `flex: none`** —— 它是页头行，绝不参与纵向收缩（`.viewBody` 是 column flex 容器，默认 `flex-shrink:1` 会把它压回 32px，折行的第二行就溢出到工具栏底下被按钮盖住；2026-10-08 真机两轮回归）。放不下时**折行**（不隐藏、不横向滚动）：折行靠 `row-gap: 6px` + 段内 `padding: 4px 8px` 保证两行不贴边框。
  **中英文都必须按 564px 画布实测收窄**：健康段 + 4 个指标段合计须 ≤ 527px（现测 en 441px / zh 491px；英文直译 688px、中文原文配 12px 内边距 547px ⇒ 都会折行）。复核口径：用 Segoe UI / Microsoft YaHei 11/12px 量文本宽度（与截图像素实测误差 2%）。
- **事实网格**：`.factGrid/.factCell/.factLabel/.factValue`（四列 label/value）。
  `[data-emph]` 把值提到 title 档 13px（`.factGrid[data-emph] .factValue`），**只给页面级概览用**
  （同步页四格，2026-12-09）。为什么不改 `.factValue` 本身：它被 12 处共用
  （`KeyValueList` / `StatTile` / `BackupScheduleCard`），改它等于全站动，而这是一屏的诉求；
  为什么不新开「指标数字」字号档：§4.1 已把 18px 裁到 13px，新档要走文档先行 + 改 4 条守卫。
- **键值行** `.kvRow`、**分区构成** `.sectionGrid/.sectionRow`（共享组件
  `common/SectionComposition.tsx`，总览卡的「分区构成」与**导出页的「本次将导出」数据块**共用；
  列用 `repeat(auto-fit, minmax(210px, 1fr))` 以便窄容器自动退化为单列）。
  组件带可选 `sectionLabel`（`SectionId → 文案`）：**用户可见场合一律传
  `sectionLabeler(t)`**（见 §7「分区显示名」），只有给开发者看的场合才允许省略。
  （旧文档里的「导出预览弹窗」已不存在，导出侧改由内容选择器 + 页内合计块承担。）
- **可点列表行 + 行内按钮**（通则，2026-09）：整张行是「打开详情」的点击目标（hover 描边），
  **但容器本身不加 `role="button"`/`tabIndex`** —— 里面还有删除等按钮，`role=button` 套 `button`
  是非法嵌套，且会与全局焦点环规则（`.section :is(button, a, …)`）打架。键盘/读屏走行内那颗
  `IconButton`（如 `InfoIcon`），同排按钮一律 `stopPropagation`。
  需要「整行可点 + 行内还有按钮」时照此办理，禁止给容器加 `role=button`。
  （原用例 = 灾备页快照卡；灾备页已于 2026-09 收敛下线，通则保留。）
- **只读详情弹窗**：`.kvRow/.kvKey/.kvValue` 是「只读键值行」的固定搭配（档案详情仍在使用），
  底部只放关闭（`Modal.Footer`），**不在详情里制造第二条执行通道**。
  （原灾备页「快照详情 · 分区明细」的 `.detailSectionList/.detailSectionRow/.detailSectionName`
  已随该页面删除。）
- **导出报告的分区清单**（2026-09 优化）：`.reportBody`（padding 8/12 + 纵向 flex，块间距
  由子块 `.groupLabel` 的 8px 下边距承担）+ 共享的 `.sectionGrid/.sectionRow`。
  **不再把 `renderExportReport` 的整块等宽文本直接铺在面板里** —— 那段文本的分区名是适配器 id、
  计数单位是英文键（namespaces/patchLines），与界面上别处的中文分区名自相矛盾。现在：
  分区名走 `sectionLabel`（`sectionLabeler(t)`），计数单位走 `report.unit.*` 字典
  （`exportCountsText`，未知键原样回退）。首行状态「备份已创建」用 `.reportHeadline` 保留
  （比区块标题高一级；结构化不能凭空丢掉这条状态）。`renderExportReport` 保留给非 UI 场合
  （文本报告 / `run-store` 记录），两者不是替代关系。
- **导出报告的顶部徽章行不贴框**（2026-11-24）：`.reportView` 自身不带内边距（内边距由 `.reportBody` /
  `.reportFooter` 各自补 8/12），徽章行若是卡片的**直接子级**就会贴着左边框（inset 仅 1px，即边框本身；
  与 `.consultScroll` 评分维度行同一个成因）。`.reportView > .statRow` 补左右 12px，与正文 / 页脚左缘对齐；
  导入分支的徽章行位于 `.reportBody` 内，子选择器保证不重复叠加。
- **报告 / 错误文本块**（`ReportView`/`ErrorBanner`/`ErrorList`）：纯文本用 `<pre>` 呈现时
  **必须**同时给 `white-space: pre-wrap` + `overflow-wrap: anywhere`，并置于
  `.reportScroll`（限高 380px，与 `planScroll` 同规则）之内；报告卡内的该容器由
  `.reportView .reportScroll` 去掉自带描边/圆角/底色（否则与卡片边框贴合成双线）。`<pre>` 的 UA 默认
  `white-space: pre` 会让长行（导入失败原因 / 回滚项 / 警告文本）横向溢出，再被卡片
  `overflow: hidden` 直接裁掉 —— 用户既看不到内容也滚不过去；且 `.errorLine` 上只写
  `overflow-wrap` 落在 `<pre>` 上是**无效声明**（换行未获允许）。
  同类已修点：`.cliCommand`（导入日志里的命令行，F-05）与 `SyncConfirmView` 的变更明细
  （原 `<pre className={css.conflictDetail}>`，现为普通块元素）。`.diffScroll` 例外 ——
  它是 diff 视图、容器自带横向滚动（内容不会被裁），保留 `<pre>` 对齐语义。
- **内容选择器**（ContentPicker，2026-09 Phase 1 条目级导出选择）：共享组件
  `common/ContentPicker.tsx` + 纯逻辑 `src/ui/selection-model.ts`（**全部选择语义在后者**，
  React 侧只装配，node 可测）。
  - 结构：`.pickerRoot`（纵向 flex）→ `.pickerToolbar`（搜索 + 全选/全不选）→
    `.pickerList`（**限高内滚**，与 `planScroll/reportScroll` 同规则，禁止把弹窗撑长）→
    `.pickerFooter`（实时合计）。类清单（全部登记于此，勿在别处另起）：
    `.pickerRoot / .pickerToolbar / .pickerList / .pickerGroup / .pickerRow / .pickerTreeRow /
    .pickerUnit / .pickerUnitName / .pickerUnitDetail / .pickerCount / .pickerMore / .pickerFooter /
    .pickerOverlay / .pickerChevronSpacer / .pickerSubgroup / .pickerSubgroupName / .pickerUnitNested /
    .pickerChildGroupRow`。
    其中 `.pickerTreeRow` = 级联树行（左侧固定宽度 chevron + 可伸缩勾选框；与 `.pickerRow` 的唯一区别
    是首子节点不可伸缩），`.pickerChevronSpacer` = 无子节点行/子单元行用来对齐树左缘的等宽占位，
    `.pickerChildGroupRow` = 会话行下面那两个**组行**（「子代理会话」/「附件」，整组可折叠也可整组勾选）。
    组行**不再有** `.pickerCheckboxSpacer`（第一版用 16px 占位撑同构，现在换成了真 `Checkbox`）。
    其中 `.pickerOverlay` = 大分区清单读取中的半透明遮罩 + 加载动画（列表仍可见但不可点，
    避免「读 sessions 很久」被当成卡死）；`.pickerUnitDetail` = 单元副标题
    （`max-width: 220px` + 省略号，与 `.pickerUnitName` 的 280px 分工：副标题更弱、更短）；
    `.pickerCount` = 「已选 n/m」「N 个文件」这类计数（`font-variant-numeric: tabular-nums`）。
  - 两级树：`.pickerTreeRow`（分区行；三态用「部分」徽章 + `已选 n/m` 表达 ——
    `Checkbox` 只支持二态，**不为三态改造共享原语**）；`.pickerUnit`（单元行，左缩进 18px 表示从属）。
  - **捆绑（lockedWith）**：必须与同组条目同进同出的项显示 `捆绑` 徽章（warn）+ tooltip
    （如 pnpm-workspace ↔ patch 文件，见 issue #35 与 `src/adapters/units.ts`）。
  - **不可细分分区**（`units: []`）不渲染展开按钮，自然退化为整体开关 —— 不写第二套分支。
  - **分区行三态（UI-07）**：`读取中…`（在途）/ `读取失败 · 将整体导出`（该分区清单没拿到，
    引擎按整体导出处理）/ `已选 n/m`。**没读到清单时绝不显示 0/0** —— 那会被读成「这一项没有内容」。
    失败分区逐分区记账（`failedSections: SectionId[]`，不是一个数字），顶部复用
    `picker.unitsUnavailable` 提示；`failedSections` 缺省为空数组。判定**不写在 React 壳里**：宿主
    `/export-preview` 除既有 `sectionsFailed`（计数，必填）外还回精确 id 列表 `failedSections?: SectionId[]`
    （可选字段，旧宿主缺失即回退）；客户端由 API 层 `resolveFailedSections(requested, response)`
    （`src/client/api.ts`，node 可测）把「宿主点名」与「请求了但没回来」的推断取并集（推断复用
    `src/ui/export-flow.ts` 的 `failedSectionsFromResponse`），保持 `requested` 顺序并忽略本次请求之外的 id。
  - **勾选态的唯一口径（2026-09 用户实测：点「全不选」后子项仍然打勾）**：稀疏表示下「不在 `excluded`
    里」只等于「没有显式排除」，**分区整体没勾时同样成立** —— 所以渲染层一律走
    `unitChecked(sel, section, unitId)`（先看分区、再看排除集），分组的三态与计数同口径
    （`groupPickState` / `groupSelectedCount` 必须传所属分区）。直接在组件里写
    `!sel.excluded.includes(u.id)` 会渲染出「分区 已选 0/13、13 个子项却全部打勾」的自相矛盾
    （`src/ui/selection-model.test.ts` 有专门回归）。
  - **设备相关 / 敏感徽章（UI-09）**：`SelectionSection.portability === 'deviceSpecific'` 渲染
    `设备相关` 徽章、`sensitive === true` 渲染 `敏感` 徽章（均 `Badge kind="warn"`）。
    勾选含设备相关分区时，调用方在页内与弹窗内就地渲染 `export.selectionWarnings` 提示
    （**非阻断**）：一键「全选」不得静默把 sessions / pluginFiles / credentialsStatus 勾上。
    portability 来自调用方的分类目录（导出侧 `ExportFlow.categories`）；来源未知时留空 = 不猜、不渲染徽章。
  - **大列表实测（2026-09，真实会话库）**：sessions 为 **631 个单元 / 369.6 MB**，
    整列表在 `.pickerList` 内滚动渲染正常（弹窗不撑长）。
  - **渐进披露（UI-15；2026-09 按用户反馈调整上限）**：`.pickerMore`（居中，「显示全部（共 N 条）」
    按钮，`picker.showAll`）仍在，但 `UNIT_RENDER_LIMIT` 由 **100 提到 1000** —— 真实会话库是
    660 个单元，100 的上限让用户展开后只看到前 100 条，被读成「只有这些 / 只选了这些」，
    必须再点一次才敢确认（用户实测反馈）。现在真实规模**展开即全量**，折叠只在异常大的分区上兜底。
    纯前端方案，**不引入第三方虚拟列表**（AGENTS.md 默认禁止新增第三方 UI 库）；判定下沉为纯函数
    `visibleUnits(units, showAll, limit)`（`src/ui/selection-model.ts`，node 可测）。
    单元数**上万**时再谈虚拟化（届时按 `DEVELOPERS.md` 的「第三方 UI 库准入」7 步流程评估）。
  - **二级分组 + 级联树（2026-09，两轮用户要求：先「按工作区分类」、再「级联展开 + 展开控件放左边」）**：
    `.pickerSubgroup` = 分组标题行（左缩进 18px；标题 `.pickerSubgroupName` 11.5px/600/secondary，
    同行带组内 `已选 n/m` 与「部分」徽章，整组可一键勾选/取消）+ `.pickerUnitNested` = 组内单元
    （勾选框与父分组勾选框同一左缘，标签与父标签对齐 —— 树形层级靠 chevron 与标签缩进表达）。
    **展开控件是左侧的 chevron 图标**（`.iconBtn[data-size="sm"]` 18px + `Icon` 的
    `chevronRight`/`chevronDown`，14px）：右对齐的文字按钮已全部取消（用户明确要求），
    `aria-expanded` / `aria-controls` / `aria-label` / `title` 一个不少（图标按钮必须有可访问名）。
    **级联语义（默认全部折叠）**：展开分区只列出工作区分组；点某个分组的 chevron **只展开这一棵子树**，
    不会一次铺开全部分组。折叠**只影响渲染**：收起的工作区里已勾选的会话保持勾选，
    分组行的勾选框在折叠状态下照常可整组选/取消（不必先展开）。
    约束与语义：① 分组名（工作区标题）与单元名同为**宿主直出字符串**，渲染前必须过 `redact()`；
    ② 分组**只影响展示**，勾选/导出契约仍只认单元 id，`ExportUnit.group` 缺省 = 平铺（skills /
    pluginFiles / self 等分区的渲染零变化）；③ 点一个分组 = **只勾这一组** —— 稀疏表示下
    `toggleUnitGroup` 必须在分区未勾选时把其余单元**显式排除**，否则「勾一个工作区」会静默变成
    「该分区全选」（`src/ui/selection-model.test.ts` 有专门回归）。
  - **分区组标题（2026-10）**：`.pickerGroupTitle` = 只在**分组变化处**插一行的组标题
    （`.pickerGroupTitleName` 11px/600/secondary、字距 0.02em、非首组带 1px 分隔线），与
    `CommandPalette` 的分组标题同一口径：**它不是选项**（更小更淡、不可选中，用 `span` 而不是
    `Checkbox`），否则会被读成「灰掉的选项」。标题顺序 = 调用方给的节点顺序（宿主目录已按
    `EXPORT_GROUPS` 排好，UI **不重排**；`SelectionSection.group` 缺省 = 不渲染标题，
    导入向导 / 市场通道零变化）。
  - **「插件与扩展」组内嵌的插件树（2026-10；同日按用户反馈从「视图切换 tab」改为内嵌）**：
    这一组里的四个插件分区（plugins / pluginFiles / pluginData / pluginAssets）合并成**一棵按插件
    分组的树**，只在其中**第一个出现**的分区处渲染一次（其余成员就地跳过）—— 顺序仍由调用方给的
    节点顺序决定，不引入第二个排序来源；`self`（配置管理器设置）**不在**那四项里，照旧按普通分区行
    渲染。**没有视图切换控件**（用户明确要求移除「按分区 / 按插件」的 tab）：树就是这一组的渲染方式，
    不引入第二个视图状态。搜索把树过滤空时**回落完整树** —— 分区名命中（如搜「插件数据目录」）应当
    仍能看到这一组，否则组标题下面会出现一句自相矛盾的「没有匹配」。
    树仍是**纯展示**：叶子是原来的单元 id，勾选仍走 `toggleUnit` / `toggleSection`；
    `PLUGIN_TREE_SECTIONS` / `isPluginTreeSection` / `pluginTree` / `filterPluginTree` /
    `pluginEntryPickState` / `togglePluginEntry` 住在 `src/ui/selection-model.ts`（node 可测）。
    **入口是一个「插件」区块（2026-10 同日按用户要求补）**：全部插件收在这一行下面，**默认折叠**
    （展开才列出插件；搜索时**自动展开**，否则结果会藏在折叠节点里看起来像「没有匹配」）。
    它的勾选框 = 所有插件名下**存在的**单元（逐个 `toggleUnit`），**不含**两个桶 ——
    桶里是「没人认领的东西」，不该被「全选所有插件」顺手带上。
    **计数与三态的分母用「已知」叶子**（存在 + 还没读到的区域声明，`pluginEntryTotalCount` /
    `pluginTreeTotalCount`）：否则折叠时 1/1、展开（触发了读取）后变 1/3 —— 用户看到的是「数字自己变了」
    （2026-10-17 实测反馈）。`absent`（注册表说有、盘上没有）不进分母，它永远不可勾。
    **勾选会补齐**：清单是惰性的，勾一级区块/插件时它名下可能还有区域没读到 —— 此刻先勾已知的、
    把没到齐的键入队（`applyPluginPendingChecks`），清单到货后自动补勾并出队；绝不「假装全选」。
    取消勾选会把队列里对应的请求一并撤掉（否则到货后又把它勾回来）。
    **桶只有两个**（都在「插件」区块之外、组内同级渲染）：插件分区的其他条目（补丁行 /
    pnpm-workspace.yaml）与 pluginFiles（无归属配置）。**桶有普通分区行同款的三态勾选框**
    （`toggleSection`，2026-10-17 用户要求补）+ 设备相关徽章 —— 整块带走/整块不带不必先展开逐条勾。**「未安装插件的遗留数据」不再单列**
    （用户 2026-10-17 明确要求：不需要看到）——那些单元仍会随该分区整体勾选导出，只是不占一行。
    **不给「读取该分区」按钮**（用户明确要求移除）：**展开就是读取入口**，与其他分区行同一套惰性
    语义；插件清单自己没读到时，展开「插件」区块也会触发读取（`pluginTreeUnreadSections`）。
    **四条语义**：
    ① 插件节点 = `plugin:<包名>` 单元 + 它**声明的**数据区域（宿主下发的 `relatedAreas`，
    静态知识、零数据目录 I/O）；② **不猜归属** —— pluginFiles（白名单文件 + `plugin-config/`）
    没有任何包名信息，整块进「未归属」桶；
    ③ 「注册表说它在哪儿」与「磁盘上真有」分开渲染：分区清单没读到 = `未读取`（不可勾，展开时才读），
    读到却没有该单元 = `无内容`（不可勾）—— 绝不产生幽灵勾选（引擎只带走清单里真实存在的单元）；
    ④ 树节点标签是宿主直出文本（包名 / home 相对路径），渲染前同样过 `redact()`，文案按 `kind` 映射字典键。
  - **树的层级必须「看得出来」（2026-10-17，两轮用户实测）**：只靠缩进不够 ——「未归属到插件的配置」
  下面的 `pet.json` 会被读成同级；而**只给叶子行加缩进也不够** —— 中间层（「插件」→ 某个插件 →
  它的数据目录）会没有竖线也没有缩进，只要有中间层层级就又看不出来。
  定案 = **容器式逐层缩进**：每个 `<Collapse>` 的内容外面包一层 `.pickerChildren`
  （`margin-left: 8px; padding-left: 4px; border-left: 1px solid var(--dsw-alias-border-l1)`），
  层级因此**逐层累加**：父行勾选框 22px → 子层 35px → 孙层 48px（**每层只推进 13px**），
  每层都有自己的竖线，竖线落在父行 chevron 的中线下。`.pickerUnitNested` 只保留 `gap: 4px`（左缘由容器给），
  **分区下的单元行也走这套子行样式** —— 原先用 `.pickerUnit` 的 16px 内缩、比父级勾选框（22px）
  还靠左，正是「看起来平级」的根因之一。
  **间距的第二轮定案（同日）**：第一版 padding-left 14px（每层 23px）被用户判为「子项离父项太远」——
  层级感由**竖线**承担，**不靠大间距**；间距只用 8 / 4 两档（`css-scale-guard` 只放行 §4 的节奏档）。
  **新增任何一层嵌套，必须把该层的 Collapse 内容包进 `.pickerChildren`**，否则那一层会「断开」。
  **组行也必须与单元行同构（2026-11-21，真机截图 + 浏览器实测）**：会话行展开后的「子代理会话」/「附件」
  是**组行**，第一版只放 chevron、不放勾选框 —— 父行勾选框会把文字推右 16+6px，而
  `.pickerChildren` 只推进 13px，组行标题反而比父行**左移 25px**（浏览器实测 80px → 55px），
  用户判为「看不出是对话的子集」。定案 = 组行用 `.pickerChildGroupRow`（`padding-left: 16px`，
  chevron 之后接一个真 `Checkbox`）。**为什么第一版是 18px、现在回到 16px**：父行文字前是
  `checkboxRow` 的 6px gap、组行是自身 flex 的 4px gap，差 2px —— 占位版靠 padding 补；换成真勾选框后
  label 自带 6px gap，收回 2px 才回到同一条对齐线。实测组行 +13.00px、孙行再 +13.00px，与上一条的
  「每层 13px」完全一致。
  **组行现在能勾选（同日第二轮，用户原话「勾选框没有了我需要他们有」）**：勾它 = 对组内每条逐次
  `toggleUnit`（分区成员 / 稀疏排除 / 取消收口 / 附件白名单一字不改，组这一层不另写语义），部分选中时
  `Checkbox` 显示 indeterminate（横线）。**indeterminate 不是 HTML 属性、点一下会被浏览器清空**，
  所以 `Checkbox` 原语里每次 `checked` 变化都重设一次。
  **勾子行连带父对话**：`applyChildUnitParentCoupling` 沿 `parentUnitIds` 向上补父链，父一被勾上就带它的
  全部子单元（与「勾会话带附件」同一口径，界面与包内容不会各说各话）；取消子行不动父。批量动作
  （分区 / 分组 / 全选）`change` 缺省时只做正向闭包，绝不取消任何东西。
- **单元行排版（UI-16）**：`.pickerUnitName` = 中段省略 + `title` 全文（`tailWeightedEllipsis(label, 44)`，
    保留尾部时间戳/版本等区分信息，见 §9 anti-pattern 5）+ `min-width:0 / max-width:280px /
    text-overflow: ellipsis` 兜底 —— 长路径/长会话标题不得撑宽列表产生横向滚动条。
    `.pickerUnitName` 的完整值进 `title`（值是脱敏后的）；`.pickerUnitDetail`（副标题）**只做 CSS 省略、不进 `title`**
    —— 两者分工不同，不要按「都进 title」理解。
  - **无障碍（UI-22）**：展开/收起是原生 `<button>`（复用 `.ghostButton[data-size="sm"]` 样式，
    共享 `Button` 原语不透传额外属性），带 `aria-expanded={open}` + `aria-controls`（指向单元列表容器
    `picker-units-<section>`）。
  - 与 **分区构成** 的分工：那个只读展示、这个可勾选，**禁止合并**。
  - **公告位恒定高度（2026-09，用户实测抖动后确立）**：提示类 Banner **不得**以「条件渲染」的方式直接插进内容流 —— 出现/消失会改变内容高度，垂直居中的弹窗与页面会跳。做法：把互斥的提示合并进同一个 `.noticeSlot`（`min-height` ≥ 单行 banner 盒高，并抵消 banner 自带 `margin`），提示文本用 `.noticeLine` 单行截断（完整文案放 `title`）。**底线：内容一旦会换行，不抖动的保证即失效。**
  - **三处复用同一个组件**（Phase 2 起导出/导入，2026-09 起含市场）：导出页（`mode="export"`，带体积）、
    导入向导 preview 步与**市场条目导入审阅**（均 `mode="import"`，**计划项没有体积，因此不渲染体积、
    也不要编一个数字**）。导入侧的单元由 `PlanItem.unitId`（适配器声明）归并 —— 与导出的 `listUnits()`
    同一套规则。**市场通道与导入页共用同一套选择语义**（默认全选、「全选」含高风险分区），
    差异只由调用方传入的 `highRisk` 回调表达（下一个要点）。
  - **高风险徽章（`highRisk?: (id: SectionId) => boolean`，2026-09 市场通道）**：命中时在分区行渲染
    `高风险` 徽章（`Badge kind="warn"`，`picker.highRisk`，tooltip 为 `picker.highRiskHint`）。
    **缺省不传 = 导出页/导入页零变化**（那两个调用点的分区风险由 portability/sensitive 表达，
    且没有「条目来自公共仓库」这层语义）。徽章**只是标记**：三态、全选、原子组联动仍全部由
    `selection-model.ts` 决定，**不得**在组件里为它写第二套勾选规则。
  - **单元级徽章（`unitBadge?: (section, unitId) => ReactNode`，2026-09 市场通道）**：渲染在单元行
    名称之后（市场传入「将改动 / 已一致 / 不导入」）。为什么开这个口子：市场审阅要在**树上**表达
    「这一项会不会写盘」；没有它，调用方只能在树旁边再铺一份逐项列表 —— 同一批条目渲染两遍正是
    「61 行挤爆弹窗」的根因。**缺省不传 = 导出页/导入页零变化**；文案与语义全部由调用方决定，
    组件不猜、也不为它推导任何勾选状态。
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
  执行者：`src/client/chat/rollback-entry-view.test.ts`（源级：恰好一颗选择框 / 统计块类 / 删除键 / 图标 / 打开成功关弹窗 /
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
- **Stepper**：紧凑圆点 17px + 连接线，只读指示器。
- **进度条**：`.progressTrack` 5px + 确定宽度过渡 / `.progressIndeterminate`。

### Shell 与 Overlays

- Shell：`.shellNav/.navStrip/.navTab/.navMore/.navActions/.shellContent/.shellMain/.pagePad/.statusBar`；
  **v3**：状态栏在执行期显示「任务名 + `.statusProgress` 不定态细条」（本层只有在跑/没跑的布尔，
  真实百分比住宿主 `/progress`；**绝不编造百分比**）；SAFE MODE 横幅槽位用 `.bannerSlot` 类
  （v2 的壳层内联 `style` 已删除）；语义 token 层定义在 `.section` 的 §1 TOKENS 块，由
  `css-token-guard.test.ts` 与 `css-scale-guard.test.ts` 钉住。
  `.shellMain` 与 `.pagePad` 构成纵向 flex 链，页面可伸展填充（`.fillCard/.fillViewport`）。
  - **导航容量（v2，取代 v1 的溢出遮罩）**：放不下就从**末项**开始移进「更多 ▾」，
    绝不把页签藏在视口外（v1 是隐藏滚动条 + 两侧渐隐遮罩，用户得按住 shift 才滚得动）。
    判定 = 纯函数 `navLayout(itemWidths, availWidth, moreWidth, gap) → { visible, overflow }`
    （`src/ui/nav-model.ts`，node 可测）；宽度由壳层用 `.navMeasure` 实测 —— 它是
    absolute + `visibility:hidden` 的**逐字节同构副本**（同一批 class、同一段文案），
    因为标签文案随语言变化，按字数估算必然失准。
    **度量不可信（未量到 / avail≤0）→ 一律全部可见**：宁可横向溢出这种视觉瑕疵，
    也绝不因为量不出来就藏页签 —— 那是功能丢失，不是外观问题。
    **分隔条不得裁剪**：`.navStrip` 不写 `overflow`（`.shellNav` 同样不写）—— 「更多 ▾」的弹层是它的
    后代（absolute 留在原地，不 portal），祖先一裁剪菜单就只剩下沿一条，表现为「点开什么都不显示」
    （2026-11-14 真机反馈，小视口下必现）。画布边界由 `.section` 的 `overflow: hidden` 兜住，
    量测失败时的横向溢出也仍被它裁在插件画布内，宿主布局不会破。守卫：`nav-menu-clip-guard.test.ts`。
    `.navMore` 与 `.navTab` **共用同一批 CSS 规则**（分组选择器）：同处一个分段条，
    必须长得一模一样，分成两套写必然会漂移；且根节点必须 `flex: none`
    （`.selectRoot` 缺省可收缩，空间一紧就被压扁，`navLayout` 的算账就白算了）。
    当前页被藏进「更多」时按钮高亮（`.navMore[data-active]`），否则用户看不出「我在哪」。
  - **动作区是三个纯图标按钮**（⌘K / 活动 / 关于）：v1 那两个文字按钮在英文界面下
    各吃掉约 90px，等于每加一个动作就压缩一格页签容量。
  - **`.shellNav` 不铺背景色**（与 `.statusBar` 一致）：宿主设置面板底色随主题变化，
    实测暗色下 `--dsw-alias-bg-base`=#151517 而面板底色=#2c2c2e，铺底色会在导航条两侧
    形成一条比面板更暗的通栏色块（亮色下两者同为 #fff 才看不出来）。页签分组感由
    `.navStrip` 自身的 `bg-layer-2` 底色 + 描边承担。
  - **面板级表面只能铺面板色（`.taskPanel` 是 `.shellNav` 的同一条坑，2026-11-28 用户反馈）**：
    宿主设置面板底色 = `--dsw-alias-bg-layer-2`（暗色 #2c2c2e；亮色 = #fff），而 layer-1 暗色是
    #232324（**深一档**）、bg-base 是 #151517。流程面板覆盖整个 `.shellContent`，铺 layer-1 就变成
    一条比面板更深的通栏暗带 —— 用户看到的正是「深色模式下很多页面有更深的背景色」。现取
    `--cm-surface-2`（面板色）：卡片与页面同色、靠 `border-l1` 分界，与宿主原生
    `settings-card-fill`（= layer-2）+ 卡描边同一口径，也与四个主页面的现状一致。
    该底色**必须不透明**（底下的页面不卸载，透明会露出下层页面）。
    **深色「井」不清除**：`.logScroll/.diffScroll/.reportScroll` 等 `bg-base` 滚动区是**卡内局部**，
    宿主自己也这么做（`TaskManagerPage` / `ToolRow` / `FilesBody`），与页面级表面是两件事。
- Dialog：`.dialogMask/.dialogCard(.dialogWide)/.dialogHeaderRow/.dialogHeader/.dialogBody(.dialogBodyScroll)
  / .dialogFooter`，遮罩点击/Esc/取消三途径关闭，busy 禁闭，focus trap，焦点还原。
  - **标题行缩进（UI-10）**：`.dialogHeader` 原本是**独立块级标题行**（自带 `padding: 12px 16px 0`），
    在 `.dialogHeaderRow`（flex 行）里复用时内边距会与父级叠加 → 标题比正文多缩进 16px、下沉 12px。
    归零规则：`.dialogHeaderRow .dialogHeader { padding: 0 }`，缩进统一由行容器提供
    （只传 title 的弹窗走独立块分支，缩进本就正确）。
  - **关闭按钮文案（UI-17）**：`Modal.Header` 的 `closeLabel`（aria-label）**必填于传了 `onClose` 的调用点**
    （联合类型由编译器强制），值一律是各自字典的 `common.close` —— 原先硬编码中文，英文界面下
    屏幕阅读器仍读中文。**底部动作一律走 `Modal.Footer`**（`.dialogFooter` 固定底栏；UI-23），
    不要放进 `Modal.Body` 的正文流（会随内容滚动、条目多时被裁到折线以下）。
  - **确认后的「进行中」必须有处可看（UI-25，2026-10-16 磁盘清理实测反馈）**：二选一 —— ① 弹窗自担 busy
    （`ConfirmDialog` 的 `busy`，或让 `onConfirm` 返回 Promise ⇒ 弹窗与确认按钮一起 loading、期间禁闭）；
    ② **点击那一刻就关窗**，把进度交给页面上那颗触发按钮（`Button loading` + 文案换「正在…」）。
    两者都不做 = 操作确实在跑，但屏幕上毫无变化，用户判定「点了没反应」（真机反馈原文）。选 ② 时**必须**
    保证页面不掉：不重载列表、不回骨架，成功与失败分别走 toast（清理磁盘占用即此档）。
  - **行内动作的 pending 必须落到那一刻的按钮上（UI-25 变体，2026-10-24 产物库实测反馈）**：
    列表行里的动作（产物库行内「恢复 / 导入 / 拉取 / 下载 / 咨询 / 删除」）没有确认弹窗可挂 busy，
    所以反馈只能落在**被点的那颗按钮**：① 若它是行内主按钮 → 直接传 `Button loading`（自带 Spinner + disabled
    - aria-busy，禁再手写）；② 若它藏在「⋯ 更多」里 → 菜单关闭后**把触发器换成 `Spinner` + 该动作的文案**
    （用户得知道「在等哪一件事」），因为那时按钮已经不在屏上了；③ 同一行的其余入口一律 `disabled`
    （`MoreMenu` 的 `disabled` prop、按钮的 `disabled`），杜绝连点重复提交；④ pending 是**行粒度**的
    （`{key, capability}`），由壳层持有 —— 面板与动作组件是兄弟节点，组件内自存 busy 就是一个**读不到**的状态
    （本次 bug 的成因：`useState(false)` 后 `void busy`）。**收尾必须清 null，成功与失败都要清**，
    否则行会永远转圈。执行者：`src/client/library/ArtifactRow.tsx` 的 `pending` 与
    `src/client/library/LibraryActions.tsx` 的 `reportPending`。
  - **尺寸**（2026-09 放大，长内容可读性）：`.dialogCard` = `min(640px, calc(100vw - 48px), 95%)`
    × `min(600px, calc(100vh - 64px), 92%)`；`.dialogWide` = `min(720px, …, 96%)` ×
    `min(620px, …, 92%)`；`.dialogBodyScroll` 限高 460px。旧值 380×480 在「配置更改明细 /
    分区构成」这类长内容下会被压成很窄一列且过早内滚。百分比上限用于兜底宿主导航占宽。
  **Portal 容器必须是插件根节点**（`ConfigManagerSection` 的 `#dsh-config-manager-root`，
  常量 `MODAL_ROOT_ID`）：宿主设置弹窗 overlay 为 `position: fixed; z-index: 1000`，
  弹窗若按 Radix 默认挂到 `document.body` 就成为它的兄弟节点、被 1000 层完全盖住而"隐形"，
  叠加 Radix modal 给 body 加的 `pointer-events: none` → 表现为"打开后整页点不动，
  必须先点一下屏幕"（那一下正是关掉隐形弹窗的外部点击）。挂回插件根节点即恢复
  与宿主同一层叠上下文（与迁移前内联 `dialogMask` 的层级语义一致）。
  **容器必须在渲染期同步解析，且不得回退 `document.body`**（2026-09 档案详情弹窗「先闪现在
  别处、再跳到页面中心」的真机根因）：Radix `Portal` 的容器为空时会回退到 `document.body`，
  而该回退判定发生在它的 layout effect（**首次绘制之前**）—— 若用 `useEffect` 去查根节点，
  查询发生在**绘制之后**，于是「弹窗与 `open=true` 同一次 commit 挂载」的路径（刷新后详情目标
  由 run-store 保留、切页签回来面板重挂、宿主重挂 section）会**先在 body 里画一帧**：
  `position:fixed` 此时相对视口居中而不是相对宿主面板，随后才被搬进插件根节点 = 可见的跳闪。
  三条纪律：① 惰性 `useState(() => 查根节点)`（渲染期同步命中）；② `useLayoutEffect` 兜底
  （同一 commit 内根节点尚未进 DOM 时，重解析在绘制前完成）；③ 容器未知时**不渲染 Portal**
  （宁可晚一帧，也绝不走 body 回退）。
- **Task 面板（Task Mode，2026-10，取代 v1 的 Drawer）**：`.taskPanel/.taskHead/.taskTitle/.taskBody`。
  删抽屉的四条理由与四条硬约束：
  ① **定位必须 `absolute; inset: 0`**（贴合 `.shellContent`，它 `position: relative`），
     不是 `fixed` —— 抽屉用 `fixed` 是相对**视口**解析的，才需要
     `@media (max-width:900px){ width: 100vw }` 那条错误补丁（已随抽屉删除）。
     层叠 `z-index: 90`（Modal 是 101）。
  ② **它不是模态**：不带遮罩、`role="region"`（**不是** `dialog`/`aria-modal`），
     导航条 / 全局横幅 / 状态栏全部保持可点 —— 横幅可见是急救可达性的硬要求。
  ③ **底下的页面保持挂载**：关闭是瞬时的，滚动位置、展开的那一行、已拉到的数据都还在。
  ④ **入场只做 24px 轻位移**（`.taskPanelIn`，180ms）：面板本身满宽（564px），
     「整幅滑入」要在 180ms 内扫过整屏，看着像闪一下。
  ④.1 **换视图不重挂外壳**：`TaskShell` 不按 `kind` 加 `key` —— 按 kind 重挂会「先卸载旧面板、
     再让新面板从 `opacity: 0` 入场」，两步之间露出的那一帧就是用户报告的闪烁。
     外壳只在「无面板 ⇄ 有面板」时挂载/卸载，`.taskPanelIn` 因此每次开面板只放一次；
     同一面板内的 kind 切换是**原地换内容**（头部、背景、层叠都不动）。
  关闭途径集中在容器里：`← 返回` 恒有；`escToClose` **只给只读视图** ——
  多阶段流程里可能有未保存的计划或已输入的密码，Esc 误退的代价太大。
  删抽屉的直接理由：① 它带遮罩却只占画布 71%（564px 里的 400px），遮罩之下那 164px 没有价值；
  ② 宽度绑的是**视口**而插件画布恒为 564px，同一个插件在不同窗口尺寸下是两副样子；
  ③ 运行中心与迁移历史都是数据表，400px 一直在挤。
- **MoreMenu**（`common/MoreMenu.tsx`）：导航条溢出的「更多 ▾」。四条实现契约**照抄 Select**
  （absolute 不 portal / Esc 必须 `stopPropagation` / mousedown 关闭外部点击 / 高亮移动走
  `ui/select-model.ts`）；差异只有语义：`aria-haspopup="menu"` + `role="menu"` +
  `role="menuitemradio"` + `aria-checked`。弹层样式与 Select **共用** `.selectMenu/.selectOption`
  （含 `[aria-checked='true']` 选中态），对齐量测共用 `common/menu-align.ts`
  —— 宿主设置弹窗恒比视口窄，按 window 宽度判断必然误判（弹层会被 `.section` 裁掉）。
- **CommandPalette**（`common/CommandPalette.tsx`）：`⌘/Ctrl+K`。命令表是**纯数据**
  （`src/ui/commands.ts` 的 `COMMANDS` + `filterCommands`，node 单测覆盖匹配优先级 / 跳过禁用 /
  稳定排序），组件只装配。走 `Modal`（Radix），focus trap / Esc / Portal 全部现成。
  空查询按**分组**渲染、有查询按**相关度**平铺（有查询还插分组标题会打乱排序语义）。
  **分组标题不是选项**：字号更小、更淡、不可选中，且非首组先起一条分隔线 ——
  否则它和「灰掉的选项」长得一模一样（真机反馈：用户把三个分组标题当成了点不动的灰条）。
  **目的地命令（页面 / 只读视图 / 流程面板）不设 `enabled`**：它们任何时候都能打开，
  面板自己渲染空状态；灰显这个口子只留给「当前上下文真的做不了」的动作，且必须给得出原因
  （`CommandItem.enabled`，今天没有一条命令用它）。
  五条实现纪律：① 渲染顺序与高亮顺序**必须是同一个数组**，否则方向键跳得莫名其妙；
  ② 快捷键**不抢输入框**里的 ⌘K（宿主别处也可能用它）；
  ③ **只注册壳层真能执行的命令**：命令表的 id 与壳层 `runCommand` 的 `case` 必须逐条对应
     （`commands.test.ts` 有双向源码守卫）—— 认不出的 id 会变成点了什么都不做的死选项；
  ④ **每次打开复位** query 与高亮（面板组件常驻，不复位会把上次的过滤结果带出来）；
  ⑤ **高亮必须滚进可视区**（列表限高，↑↓ 走到看不见的位置与键盘失灵没有区别）。
- **运行中心（2026-09，现为 task 面板的「进行中」）**：`.runsCenter/.runsSummary/.runsCardHead/
  .runsCardTitle/.runsCounts/.runsLogTail/.runsLogLine/.runsCardActions/.runsOption(.runsOptionTitle
  / .runsOptionDesc/.runsOptionTag)` + 状态栏入口 `.statusAction`。
  - **入口双点、正文一处**：状态栏那句「N 个任务进行中」（`.statusText`）在有任务时**整句变成按钮**
    （`.statusAction`，无边框无底色，只加 hover 下划线 + 焦点环 —— 它是状态文本，不该看起来像按钮），
    点开 **task 面板**的「进行中」；正文只有面板里的运行中心一份。**不新增一级页签**：
    运行任务跨页面，而页签容量早已由 `navLayout` 自动收敛。
  - **三段是三种 task kind，不再用 Segmented**：`runs`（瞬时态，`/runs?scope=recent`）/
    `history`（持久审计）/ `about`，由面板的 `key={kind}` 重挂承担切换动效。
    它们**不得合并成一个视图**：`runs` 的终态 30 分钟后会被宿主 prune，混进历史页会出现
    「刷新后历史里少了一半」的认知撕裂。
  - **决策框不是普通确认框**：`Modal` + `.runsOption` 单选卡（两个语义不同的出口：回滚 / 保留），
    代价数字（已应用 / 未执行）写在正文顶部，默认项带 `.runsOptionTag`「推荐」标记（推荐项跟随用户
    既有的「失败不回滚」偏好），底部动作走 `Modal.Footer`（`.statusSpacer` 推靠右）。
    「保留」下方**必须**带 `Banner kind="warn"`：审计只能压低 DSH 启动失败的概率，不能保证。
  - 长内容纪律：日志尾部 `.runsLogTail` 限高 108px 内滚（同 §2 长列表规则），卡片列表靠在面板
    自身的 `.taskBody` 滚动里，**不得**再嵌套一层滚动容器。
  - **进度轨道三态（真机 bug 修复，用户报告「定时备份 / 自动同步 一直在加载」）**：轨道形态由
    `progressBarMode(view, active)`（纯函数，`src/client/common/progress-view.ts`）决定 ——
    有百分比 → 定长；**无百分比且在跑** → `.progressIndeterminate` 不定态动画；
    **无百分比且已结束 → 静止满格条**（此前不看 `active`，只要没百分比就渲染无限动画，于是
    「已完成」的任务永远在滚动）。结束态默认 `.progressBarDone`（success 绿），失败时由
    ProgressBar 的 `failed` 换 `.progressBarFailed`（state-error）—— 失败的任务**不得**染成成功绿。
  - **阶段文案按 run 类型分开**（`src/client/run-store.ts` 的 `RUN_STAGE`）：备份 / 同步 / 快照恢复 /
    档案切换 / 事故恢复各有措辞（`progress.backingUp` / `syncing` / `restoring` / `switchingProfile` /
    `recovering`），**不得**再用导入的「正在应用配置…」兜住所有类型；已结束的 run 用
    `progress.done` / `progress.failed` 结论文案，不再显示进行时。
  - **终止等待必须可见（`.runsWarnNote`，2026-09）**：终止是**协作式**的（只在计划项边界生效），
    所以卡片必须写出「已请求终止：等当前计划项结束后暂停（已等待 N 分钟）」（`.hint` 灰底），
    超过 `CANCEL_STUCK_AFTER_MS`（2 分钟）升级为 `.runsWarnNote`（warn 描边 + warn tint）+
    `.runsWarnNoteDetail` 给出路：先「跳过当前插件」、否则重启 DSH。**绝不**留一个还能点、
    但点了没有任何新效果的「终止」按钮（已请求过就不再渲染该按钮）。
  - **环境锁卡片（同段，2026-09）**：残留锁此前只存在于「备份 → 事故恢复」，用户在运行中心里看不见它 ——
    而它正是「导入终止不了、写操作一直被 423」的当事者。三态语义必须分开：
    `FREE` **不渲染卡片**（空闲是常态）；`LOCKED` 渲染为 `Badge kind="info"`「使用中」**且不给回收按钮**
    （宿主按设计拒绝回收活锁，给按钮只会让人反复点）；其余（`STALE_LOCK_DETECTED` / `UNKNOWN_STATE` /
    IO/权限）渲染为 `Badge kind="warn"`「需要处理」+ 主按钮「回收残留锁」；失败/被拒必须如实提示
    （`runs.lock.recoverRefused` / `recoverFailed`），**不得**报成功。回收动作 `userConfirmed=true`
    只由用户点击表达。
  - **每张卡片带相对时间**（`.runsCardTime`，右贴）：没有它，「正在跑」与「几小时前就结束的僵尸卡片」
    在界面上完全一样。保留期说明（`runs.retentionHint`）属可悬停类（机制怎么工作 + 省事提示），
    挂成列表头部摘要行的 `title`（`runsSummaryTitle`）；空列表「为什么什么都没有」的**常驻**解释由
    `<Empty>`（`runs.empty`）承担，不得一并塞进 `title`。

### 远程合并弹窗（2026-10-21 重设计，替代页内联的旧裁决视图）

> **已下线（2026-12-09）**：合并裁决改由 `SyncMergeTask.tsx` 走 `TaskShell` 整页滚动，不再用弹窗。
> 对应 12 个 `.merge*` 类（`mergeOverview` / `mergeTile` / `mergeTileValue` / `mergeTileLabel` /
> `mergeIconLabel` / `mergeFooterSummary` / `mergeSection` / `mergeSectionHead` / `mergeActionActive` /
> `mergeConflictRow` / `mergeKind` / `mergeScroll`）随组件一并从 CSS 删除（-123 行，`check-css-orphans` 归零）。
> 下面这节保留为**设计推理档案**：四层结构、条件渲染判据、执行通道唯一性这些结论仍然成立，
> 只是承载它们的组件换了。要重做弹窗形态时按这里的判据来，但**不要再造同名类**。

结构层次（**四层，表面与间距逐层收窄，不靠颜色堆叠**）：概览指标 → 分区卡 → 冲突片 → 结果卡。

- **概览指标块**：4 等分 grid（gap 8）+ 四瓦片，瓦片按 `data-tone='ok'|'info'|'warn'|'error'` 分流
  - 数值行（fs-title / 600 / tabular-nums）+ 标签行（fs-meta）。
  **语义走 `data-tone` 而不是四个类名**（与 Badge/Banner 同一套四态词表）；着色只用
  `color-mix(in srgb, var(--cm-<tone>) 8%, transparent)` 底 + 40% 边框 —— 数字先被读到，颜色只做分级。
  概览是**决策依据**（可自动应用 / 待裁决 / 冲突 / 无变化），因此常驻在正文最上方，不折叠、不收进 `title`。
- **分区卡**：0.5px `--cm-line-1` 外框 + `--cm-r-3` + `--cm-surface-1`，
  相邻卡之间用 `margin-top: 8px` **而不是分隔线**（卡片化后分隔线会与卡边框叠成双层）。
  卡头：名称 + 裁决 Badge + `.statusSpacer` + 冲突/自动并入计数。
- **冲突片**：卡内第二层，用 `--cm-r-2` + `color-mix(in srgb, var(--cm-text-1) 4%)`
  抬一档明度（**不再用 `--dsw-alias-bg-layer-1`**：弹窗底色本就随主题变，叠宿主层色会脏）；
  冲突类型芯片是字号 11 / 行高 1.5（padding `0 6px` + 8% tint），只标注类型。
- **裁决片**：ghost-active 配方（`--cm-ghost-active-fill/border`）+ `font-weight:600`
  - 按钮内 12px `CheckIcon`。**当前裁决必须同时有底色、描边与对勾**：
  只靠底色在暗色主题下几乎看不出差别。
- **动作按可用性条件渲染，而不是「灰着不能点」**（2026-10-21）：分区行的「采用自动合并」只在
  该分区 `decision === 'merge'`（有 merged 载荷）时出现；批量的「全部采用自动合并」只在至少一个分区
  可用时出现。「冲突留到下次」只在还有待裁决分区时出现。灰按钮在这类弹窗里无法自证原因
  （用户实测提问「为什么自动合并按钮永远都是灰色的」—— 它其实只对可自动合并的分区有意义，
  对冲突分区永远不可用，于是整屏都是灰），判据能量化到行时就不要用 `disabled` 表达。
- **没有「跳过」这个动作**（2026-10-21 移除）：跳过既没有解决冲突，又与「什么都不点」在引擎侧完全
  等价（空草稿 = 未点名的分区不应用），多一个动作只会让人以为「已经处理过」。草稿缺省为空，
  待裁决分区由正文脚注如实告知（「还有 N 个分区待裁决：本次不会应用它们，下次同步仍会出现」）。
- **执行通道只有一条（UI-23 的强化用例）**：脚注进度（裁决进度 `merge.apply.summary`
  · 本次会应用的分区数 `merge.apply.willApply`，可收窄换行）+ `.statusSpacer` + 关闭 ghost +
  「执行合并」primary 三件套**固定在 `Modal.Footer`**；正文里不再出现第二个执行按钮，也不放「关闭」。
  primary 的 disabled 只由「在途 / 预览未就绪 / `hasApplicableSections(preview) === false`」决定 ——
  **不再看草稿是否写了 skip**（草稿为空不代表无事可做：可自动合并的分区不需要用户裁决）。
- **长列表在受控容器内滚动**：轻量列表仍走「长列表限高内滚」组（见本文对应节）。
  合并任务页整体**不走弹窗内滚** —— 滚动交给 `TaskShell` 的 `.taskBody` 整页滚（2026-11-30，见「一键同步差异确认」节）。
- **职责切分**：任务页壳 / 状态 / 请求 → `SyncMergeTask.tsx`；分区组与逐项决策的展示 → `SyncConfirmView.tsx`
  （纯展示，无请求无状态，便于单测与复用）。概览/分区/冲突的判定仍在 `merge-view.ts` 纯函数里。
- **在途活动条**（`.syncActivity` + `.syncActivityTrack` + `.syncActivityLabel`，`SyncActivityBar.tsx`）：
  一键同步的触发按钮 `loading` **之外**，整张卡上再加一条不定态细条 + 阶段文案（先「正在检查远端变更」、
  确认要同步后转「正在同步」）。规则属 UI-25 的加强版：凡「点击后要等几秒才有第一个可见结果」的操作，
  **必须**在等待期间给出阶段文案，且不定态进度**不得**因 `prefers-reduced-motion` 被关掉（它是状态）。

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

### 页面级模式

- **Overview 控制中心**：状态条 → 动作工具栏（主操作 + 活动入口右对齐）→
  最近活动（**首页最后一个数据块**：吃掉剩余高度、列表自身内滚 —— 用户真机反馈「太空旷」后由 fit-content 272px 上限改为填充）。**备份位置与配额整组下线**（首页与设置弹窗都没有，2026-10-06 用户要求；备份目录仍可从产物库行读到的路径得知）
  （fit-content 上限 8 行内滚；成功=绿点降噪，失败/跳过=徽章）。
  - **首用空态**（备份与快照均为空）不走上面这条流，而用 `Stepper`（`.emptySteps` 容器）给出
    **三步主线**：创建第一份备份 → 导出 ZIP 带走 → 在新机器导入回来。步骤序列来自纯函数
    `overviewFirstSteps()`（`ui/overview-view.ts`，有单测），组件不写死顺序与文案；
    首用恒为「第一步 current、其余 todo」——**不做状态推断**，推断属模型层职责。
- 状态条指标段**精确跳转**（v2 重写）：备份文件 / 安全快照 → **产物库并预置来源筛选**
  （`navMetric` 写 `panel: 'library'` + `library.sourceFilter`，只写 panel 会停在默认筛选）；
  定时备份 → **本页开设置弹窗**（它是设置不是对象，不必跳走）；远程同步 → 同步页。
- 健康段仅在「存在未解决恢复事项」时渲染为按钮，直达**环境页「维护与诊断」**；正常态是纯展示 span。
  - 活动行容器 `.activityRows` 取 `flex: 0 1 auto; min-height: 0`（**不可用 `flex: none`**）：
    页面被压缩时列表须随之收缩并自身内滚，否则内容溢出卡片边框（曾实测 274px 内容 vs 205px 卡片）。
- **产物库**（v2）：源筛选 Segmented（全部 / 本机快照 / 备份文件 / 远端快照 / 市场产物）+ **扁平列表**。
  行 = `Chip` 来源标签 + 标题 + 元信息 + 时间；展开态给详情对（`.artifactDetail`）。
  能力集合 `ArtifactCapability = restore|import|pull|install|inspect|download|consult|pin|unpin|delete`
  由 `src/ui/artifact-view.ts` 统一判定（四源共用一份模型），**行只冒泡能力，弹窗由页面级持有**。
  **不做批量操作**、排序只有时间/名称；「改备注」已砍（收益低、状态多）。
  - **高度契约（2026-10-04 用户要求）**：列表 `.artifactList` 与加载态 / 空态 `.libraryListState`
    都是 `flex: 1 1 auto`，**永远吃掉剩余高度**（哪怕只有一两行）；工具栏（`.libraryFilters` /
    `.librarySearch`）与底栏 `.libraryFooter` 是 `flex: none`。行数少时底栏恒贴底，不会吊在半空
    留一大片空洞；内容超出由列表**自身内滚**（页面不整页滚）。
  - **市场条目只有一个动作**：`install`（2026-10-04 用户要求）—— 它打开「逛市场」流程并**直达该条目**
    （下载 + 校验 + 免责 + 分步审阅），与它同入口的「查看与对比」是重复项，已从能力集合里移除。
- **环境**：Segmented 两子视图 ——「档案」（本机概况卡 + 档案列表；启动/停止/复制/删除沿用 v1 判定）
  与「维护与诊断」。
  - **维护与诊断（2026-10-12 重排，用户反馈「太杂乱」）**：顺序 = 崩溃归因 → **状态与待处理事项**
    （SAFE MODE 横幅 / 未解决事项 / 残留锁 / 空态；异常一律在诊断之前）→ 事故处置（救援模式）→
    复制残留 → **诊断三块**（会话体检与「工作区 + 会话回滚」**不折叠**（2026-10-12 用户要求）：卡上常驻标题 / 状态徽章 / 数字摘要 / 主操作，
    台账与体检结果各自搬进弹窗（`{open && …}` 条件挂载）；救援模式那一块仍有 `FoldToggle`，且只在真有明细时才渲染开关。
    **磁盘占用卡同样不参与折叠** —— 它是**固定高度 + 内滚视口**卡（`.diskUsageCard` 三值锁死高度、
    `.diskUsageScroll` 吃掉剩余高度）：折叠①会留下一个固定高的空盒，②会把内滚容器从纵向 flex 链里
    摘出去（`.collapse` 是 flex 项、自动最小尺寸 = 内容高度 ⇒ 撑破卡盒、内容溢出盖住后续卡片，
    2026-10-12 真机截图复现）。
    副标题只在**真有待处理事项**时渲染（`recoveryRequired` 口径）——健康态不再出现
    「检测到一次操作未正常完成…」这句假警报；空态只在**确知没有事项**时渲染（枚举失败 ≠ 没有）。
    页级副标题（档案说明）只在档案子视图下渲染。
- **恢复计划预览（git 风格，2026-09 用户要求）**：计划弹窗从「一行条流水账」改为
  「摘要条 → 状态分组 → 点开逐行对照」三级：
  - 摘要条（`.statRow` + `Badge`）：将被还原 / 新增 / 将被删除 / 卸载插件 / 需人工处理 /
    无动作（各自计数）+ 行数合计（`.diffStatAdd` 绿 / `.diffStatDel` 红）。
  - 分组顺序固定：`changes`（修改+新增）→ `deletes` → `plugins` → `hints` → `skips`；
    **`skips` 默认折叠**（`.diffGroupToggle`）—— 几十条「跳过」不再淹没真实变更。
  - 文件行（`.restorePlanRow`）：状态标签（四态走 `Badge`；`plugin`/`hint`/`skip` 这类非状态标签走 `Chip`）+ 等宽路径
    （`.restorePlanPath`，单行中段/尾部省略）+ 行数（`.restorePlanStat`）+ 展开箭头；
    不可展开的行（插件/提示/跳过）用 `.restorePlanRowStatic`（保留可读性，不置灰）。
  - 展开后为**左右双栏对照**（`.diffTable`：行号 + 内容 ×2，`table-layout: fixed`）：左=当前磁盘内容、
    右=快照内容；成对修改 = 左 `.diffCellDel` 红底 + 右 `.diffCellAdd` 绿底，单侧增/删只着色一侧；
    **行号栏同样按语义着色**（`.diffNoDel` / `.diffNoAdd`：红/绿行号 + 12% 底色），并用
    `box-shadow: inset 3px 0 0` 在**该栏左缘**画 3px 实心色条（左栏 = 整表左缘、右栏 = 两栏分界处）；
    块头 `@@ -a,b +c,d @@` 用 `.diffHunkRow`，**两栏各一格、同一段文本**（编辑器式单文件 diff 的观感）；
    两栏之间的竖线由 `.diffTable tbody td:nth-child(3)` + `.diffHunkRow td + td` 的左边框画（表头仍是
    `.diffNoHead + .diffNoHead`）——只画表头会让正文两栏看起来连成一片。
    **行节奏（2026-10-14 用户参考图）**：`font-size: 12px` + `line-height: 1.5` + 单元格上下 `1px` 内边距
    ⇒ 每行 **20px**。参考图是 22px，但 845px 宽的侧栏里 24 行会折成 35 个视觉行：22px 比宿主给的那一屏高
    一行 ⇒ 表格自己冒滚动条（用户两轮实测），故收到 20px 换掉它。
    块头与正文同档字号（`.diffHunkRow td` 不再单独写 11px），文件头 `.diffFileHead` 同 12px；
    列头 `.diffNoHead` 仍是 11px 的小字幕。正文仍 `pre-wrap` 折行（参考图是横向滚动不折行 ——
    `table-layout: fixed` 下改成不折行会让两栏互相挤压，不采用）。
    **不再截断渲染**（2026-10-15 用户：「为什么最多只能加载 400 行？我需要能完整的加载」）：宿主给多少行就画多少行 ——
    到渲染层的数据已被宿主侧的单文件字节上限收窄（回滚预览 1 MiB / 恢复计划 `maxSideBytes`），
    渲染层再砍一刀只会让同一份数据少半截、而用户无从看到剩下的（原先「最多 400 行对」的上限与
    「只画了前 N 行」话术连同字典键一起删除）。容器复用 `.diffScroll`，
    但**高度按上下文分两档**（2026-10-14 用户实测「22px 行高下一屏只剩 10 行」）：`.diffPane .diffScroll`
    吃满可用高度（`min(80vh, 800px)`，与市场审阅步内区同一上限），**弹窗内**
    （`.dialogCard .diffPane .diffScroll`）回落到列表那条 380px —— 卡片本身只有 600/620px 高，
    撑大会让正文溢出卡片边框。
  - **行号列宽 = 实际最宽行号的位数 + 18px 呼吸**（`maxLineDigits` → `.diffNoColW3/4/5/6` 四档 `calc(Nch + 18px)`，
    `<colgroup>` 固定；那 18px 落在色条与数字之间 —— 行号右对齐，不加时数字贴着 3px 语义色条）：
    fixed 布局下四列平分会让两条行号列吃掉一半宽度、代码列被挤到反复折行；行号列必须只占自身需要的宽度，
    剩余空间由两条代码列平分（`.diffPane` 左外边距归零，别在行号列左侧再留缩进）。
  - **行数统计一律分色**：`+N` 用 `.diffStatAdd`（绿）、`−M` 用 `.diffStatDel`（红）——单条
    `'+{added} −{removed}'` 字典文本无法分别着色，故该字典键已删除，改由 `RowStat` 两个 span 拼装。
  - **逐行差异是单列统一差异**（2026-12-08 用户定案，与同步页 `.sy-rs-diff` 同形）：红减绿增、等宽
    `--cm-fs-base`（12.5px）、左侧 20px 缩进、圆角描边（`.diffUnified` / `.diffUnifiedHead` /
    `.diffUnifiedLine` / `.diffUnifiedSign`，三档色由 `data-kind='del'|'add'|'ctx'` 承担）。
    实现是共享原语 `common/DiffTable.tsx` 的 `layout="unified"` 分支 —— **回滚点「查看」与聊天回退预览
    仍用缺省的 `side-by-side` 双栏**（同一个组件的两种布局，不是两套实现），改这个组件必须同时跑
    `src/ui/diff-view.test.ts` 与 `src/client/recovery/rollback-file-changes.test.ts`。
  - **分组头严格一行**（`.restorePlanGroupHead`）：`.groupLabel` 是卡内小节头（`display:block` +
    `margin-bottom:8px`），直接塞进 `.statRow` 会被下外边距顶得与徽章/行数不在同一视觉行，
    故分组头用独立类并复位 `.groupLabel` 的 `display`/外边距。
  - **弹窗不再内嵌「迁移前咨询」卡**（v3，用户要求）：恢复计划弹窗的职责是「这次恢复会改什么 +
    确认执行」，报告改由**独立入口**打开（产物库行 ⋯ 菜单 →「迁移前咨询」，走自己的弹窗）。
    原先的分割线类 `.sectionDivider` 随之删除（只剩这一处引用 = 死样式）。
  - 无法逐行对照时按原因给一句话（二进制 / 过大 / 不可读 / 快照缺内容 / 路径越界），
    两侧一致时显示「无逐行差异」——三种状态都占位，不出现空白面板。
  - 数据来源：宿主 `POST /restore`（dryRun）附带 `changeSummary`（轻量统计，带读取上限），
    单文件 hunks 由 `POST /snapshots/file-diff` 在点开时懒加载 —— 会话类快照几百个文件也不拖死弹窗。
  - 分层：分组/统计在 `src/ui/restore-plan-view.ts`、双栏对齐在 `src/ui/diff-view.ts`（纯函数 + node 单测）；
    行级 diff 内核 `src/utils/line-diff.ts`（零依赖 Myers，**超预算才**降级为整块替换）；
    **保真度预算**：编辑距离上限缺省 2000、回滚单文件按需查看 4000（400 那条老口径会让几千行文件的普通改动
    一律变成「整块替换」＝用户看到的假信号）；预算的时间与内存实测（≤115 ms / RSS ≤+175 MB）与取证见
    `docs/evidence/recovery-console.md`，再往上要换线性空间算法而不是继续加预算；
    组件 `src/client/library/RestorePlanView.tsx` 只装配（v3 随产物库归位搬移）。
  - **双栏表已抽成共享原语**（2026-10-12）：`src/client/common/DiffTable.tsx` —— 快照恢复计划与
    「回退预览 → 查看」共用同一副骨架（`.diffTable` / `.diffScroll` / `.diffCell*` / `.diffHunkRow` /
    `.diffNoColW*`），单元格文本**缺省即 redact**（`sanitize` 的缺省值就是 `redact`，调用方只能换成别的脱敏器）。
    **2026-10-14 起多一个可选文件头** `title`（`.diffFileHead` = 路径 + `+A`/`−R`，行数由 `diffLineCounts` 现算；
    **只画路径文字，不画文件类型图标** —— 曾经接过 `RollbackFileIcon`，同日用户改口径「文件路径前面不需要 icon」，
    整条链已撤掉；那颗图标改去画**芯片**（见 §「查看」的芯片段），别再加回文件头）：
    只在调用方**没在别处写过路径**时传 —— 回滚侧栏标签页与聊天/设置页的就地差异块传 path（它们原先各画一行
    `.hint.mono` 路径，已由该文件头顶掉）；恢复计划行自己那格已写路径，**不传**（同一路径不画两遍）。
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
- **冲突解决**（ConflictList）：选边卡片模式——每项一张卡（`Chip` 适配器 + 等宽描述），
  两个并排 `.choiceCard` 选边（radio 语义，选中高亮），**可见文案取字典**
  `import.conflicts.keepCurrent` / `useImported`（zh「保留当前 / 使用备份」、en「Keep current / Use backup」）；
  批量决策在顶部。每个分区组头右侧同一行另有本组两枚 ghost 按钮（整组保留当前 / 整组使用备份），
  标题超宽省略、按钮不换行，且按钮是折叠开关的兄弟节点（点它不折叠；危险组不再特判）。
  安全：不做值级 diff。冲突明细里的 `current=…` / `imported=…` 是**宿主拼装的标记 + 配置值**
  （settings / providers 已在适配器侧按 `redactSecrets` 掩码，但 MCP 的 `env` / `headers` 等由
  `extractMcpServers` 原样给出）—— 标记本身**从不作为文案显示**，因此**不得**把这一行读成
  「冲突项不含当前值」，UI 侧仍必须逐点过 `redact()`（依据见 §7）。
- **配置更改明细**（`.conflictDetail`）：host 拼接的 `[prefix] current=… imported=…` 单行文本，
  在纯展示层用 `splitConflictDetail` 切成 prefix / current / imported 三段（切分只依赖 host 的
  `current=` / `imported=` 字面标记，两标记互不干扰），渲染为两行（`.conflictLine` +
  `.conflictLine + .conflictLine` 的 border-top 分隔），长 JSON 用 `overflow-wrap: anywhere` 折行。
  **可见的行内标签不是 host 标记**，而是字典文案：`import.conflicts.detailCurrent` / `detailImported`
  （zh「当前 / 备份」、en「Current / Backup」）—— 与代码一致（`ConflictList.tsx` 直接 `t(...)` 渲染，
  host 的 `current=` / `imported=` 永不显示），改文案只改字典。
  **不再用 `<pre>`**：`white-space: pre` 会让长配置横向溢出、出现左右滚动条。
  注意 `.conflictDetail` 亦被 `SyncConfirmView` 的 `<details>` 复用（该处非 pre，不受影响）。
- **一键同步差异确认弹窗**（`SyncConfirmView`，2026-10-04 排版收敛）：
  - 顶部**两行**：状态 Banner（需人工决策 / 差异数）→ `.statRow` 徽章行（兼容性 + 差异数 + 采用数 +
    告警数，兼容性徽章并入本行，不再独占一行）；下面两行 `.hint`：勾选语义、**列表范围**
    （`syncflow.listScope`：列表逐项确认 N 项 / 其余 M 项自动采用 —— 摘要徽章统计全量差异、
    列表只渲染需人工决策项，必须把这个差集说出来，否则「共 57 项差异」而列表只有 1 行无解释）。
  - 批量按钮（`.actionRow`，**全部 ghost**）与说明文字**各占一行**：primary 只留给弹窗底部的「确认导入」；
    说明与按钮同排时换行位置随按钮文案乱跳。
  - 列表行 `.confirmItem`（分隔线代替间距，末行不画线）：首行 `.confirmItemHead` = 勾选 + 类型标签 +
    级别徽章 + `.confirmItemDesc`（`flex:1 1 200px` + `overflow-wrap:anywhere`，占满剩余宽度并允许折行）；
    冲突的解决方式（`.conflictItem`）**另起一行**（`.confirmItemHead + .conflictItem` 补 8px 上边距）——
    此前整条挤在一个 flex 行里，描述被压成窄列、勾选框被撑高的冲突块顶到垂直居中。
  - 判定与数字全部来自 `src/client/sync/sync-view.ts` 的纯函数（`reviewItems` / `isListedItem` /
    `confirmListSummary` / `hasBulkDecidable`），组件只装配。
  - **整页承载（2026-11-30 第三轮，用户要求「和导出页面一样」）**：差异确认不再是弹窗 ——
    由 `TaskShell` 的 `task.kind = 'sync-merge'` 面板承载（`SyncMergeTask` 只装配，会话/决策/开关
    仍在 run-store 的 sync 切片）。因此**没有深色卡片底、没有 `85vh` 卡体、没有 `72vh` 正文盒**：
    正文走 `.viewBody`（纵向 flex + 10px gap），滚动交给 `.taskBody` 整页滚，底部操作栏是
    `.actionRow.resultFooter`（`flex:none` + 上边框，恒贴面板底部）。`.wizardStepperBar` 随弹窗一起删除
    （那是给 `.dialogCard` 无内边距补的，页面里 `.taskBody` 已有边距）。
  - **分步向导（2026-11-30，与导入页同一套）**：4 步 —— 逐项确认 → 确认 → 执行 → 完成，
    步骤条复用 `Stepper`（`.wizardStepperRow`）。
    步骤输入 = `ui/sync-confirm-stepper.ts` 的 `syncConfirmStepperModel({ stage, phase })`：前两步由
    用户在屏上的 `stage` 决定，`applying` → 执行、`done`/`failed` → 完成（`phase` 接管），`cancelling`
    停在用户所在屏不推进。**这条流程对每一次「从远端合并到本机」都生效**（不再只在新机器第一次
    出现：`SyncPanel.dispatchSmartSync` 的 `merge` 分支直接进向导，`MergeModal` 没有挂载入口了）。
    **执行结果不另开屏**，落在「确认」屏的结果区（执行中刷新仍能看到失败明细与回滚入口）。
    （第 2 步原为「迁移前检查」，2026-11-30 第二轮按用户要求整步移除：`ConsultCard` 不再嵌进这里。）
  - **逐项确认按分区聚合**（与导入决策页 `ConflictList` 同一套口径，**容器也是** `.conflictList`）：
    分组容器必须用 `.conflictList`（`display:flex; column; gap:8px`、无边框无底色）—— 此前用
    `.confirmScroll`，那个类同时带 `max-height:380px` + 边框 + `bg-base` 底色、且**没有 gap**，
    于是「组与组贴在一起」+「黑底 + 限高」三条症状一起出现（用户 2026-11-30 报的就是这个）。分组来自
    `ui/sync-confirm-groups.ts` 的 `groupSyncConfirmItems`（`SECTION_IDS` = applyOrder → unknown →
    danger，空组不产出；`danger` = `severity === 'error'` 的不可批量项，固定排最后）。组头是折叠
    按钮（`ExpandChevron` + `.conflictGroup*` 外壳，缺省展开、`<Collapse>` 收组体），组头右侧是
    组内未采纳数（`syncflow.groupPending`）与两枚 `size="sm"` ghost「全部保留本机 / 全部用远端」
    （组内没有可批量项时禁用）。**为什么分组**：十几项平铺时用户分不清哪条属于哪个分区、哪几条
    能一起批量；导入决策页早就按分区聚合，两处同一件事两套读法。
  - **一项只留一行，勾选就是「保留当前 / 使用备份」**：行内容 = 勾选框 + 类型 + 级别 + 描述；冲突项
    不再另起一块展示 `current=` / `imported=` 正文，也没有「保留当前 / 使用备份」两枚单选
    （用户 2026-11-30 要求移除）。语义单一：勾上 = 用远端那份写本机，不勾 = 保留本机 —— 选择只由
    勾选表达，服务端要的 `resolution` 在提交时按勾选派生（`useRemote` / `keepLocal`），不读界面
    状态。此前一个决定挂在两套控件上，还让一屏只剩三条。
  - **整体回滚开关落在确认屏**：`syncflow.rollbackOnError`（缺省开）—— 与导入向导 `ConfirmStage`
    的同一个 `Checkbox` 语义；关掉后服务端按分区部分落地，结果卡改说「已保留 N 个已写入分区」而
    不是「已整体回滚」。**失败项逐条列名**（`syncflow.importFailedItems` + `.warnList`，`itemId`
    经 `sectionName` 翻成分区名，`message` 渲染前过 `redact()`）：此前只有一句「导入失败」，
    用户无法判断是哪个配置项坏了、要不要关掉回滚重试。
- **路径映射**（`PathMappingForm`）：每条 issue 一块 `.pathRow`，**纵向**堆叠 ——
  「原路径」块（标题 + 等宽路径 + kind）在上、「新路径」块（标题 + input）在下，各自整宽。
  两个块内的标题用块级元素（`.fieldLabel` 无 display 时是行内元素，会与 input 挤同一行）；
  `.pathValue` 须 `white-space: pre-wrap`（长路径折行）。
- **迁移前咨询卡**（`ConsultCard`）：`.consultSection` 包裹「将应用 / 评分维度」两个小节
  （小节间距 10px）；「建议依据」用 `.reasonList`（`flex-basis: 100%`，在 `.banner` 的
  flex+wrap 中独占整行）+ `.reasonLine`（每条一行，重复项以 `×N` 徽章标注，去重见
  `consultReasonGroups`）。`.consultScroll` 带左右 6px 内边距 —— **评分维度行的徽章胶囊
  原本紧贴容器左边框**（实测 inset 仅 1px，即边框本身），必须留内边距。
  - **咨询是独立一页（2026-09，用户要求）**：导入预览拆成两页 —— 第 1 页「迁移前咨询」
    （`ConsultCard` + 「下一步：选择要导入的内容」），第 2 页才是内容选择面板（`ContentPicker`）。
    结论徽章旁恒显示**硬阻断 N 项 / 需处理 N 项**两个计数（`consult.blockers` / `consult.attention`），
    让「为什么是 review / block」可直接核对，而不是只有一个分数 —— 用户实测抱怨过
    「健康评分 89 / 建议：阻止执行」这种自相矛盾的展示（根因：结论曾由分数阈值决定，
    现在只由证据决定，见 `src/core/migration-consult.ts` 的 `HARD_BLOCKER_CODES`）。
- **导出页（Export）**：工具栏（只放「选择要导出的内容」与导出按钮，无图标）→ **安全选项**（`.groupLabel` = `export.security`）→
  **命名行**（`.groupLabel` = `export.naming`）→ 进度/报告 → **「本次将导出」构成卡**
  （最后一个数据块，`Card.fillViewport` + `.compositionViewport` 内滚；合计口径与选择器 footer
  同源 = 同一个 `pickerSummary`，构成行只列真正会导出的分区）。
  - **模式提示已删除**（2026-10 收进提示层 → 2026-11-14 连提示层一起删）：`export.hint`（默认导出推荐分区 + 去哪儿
    调整勾选）只是复述下面「本次将导出」构成卡已逐分区列出的内容，见 §7 t13。
  - **分组标题（UI-11）**：两组输入区（安全选项 / 文件名与备注）外观相同，必须各有分组标题，
    否则读不出边界；文件名的规则说明（UI-12 的 `export.fileNameHint`）挂字段标签的 `title`，备注说明
    （`export.noteHint`，只讲备注存在哪）已于 2026-11-14 删除 —— **常驻的只有非法时的 `.formError`**（`export.fileNameInvalid`，KEEP ①，
    它本身重申了允许的字符集）。UI-12 的「先说明规则后报错」随之改写为「出错时由错误文案重申规则」。
  - **并排字段间距（UI-21）**：`.secretFields` 双列栅格内的 `.field` 归零下边距
    （`.secretFields .field { margin-bottom: 0 }`），分组说明行用 `.groupHintRow`（10px）
    —— 不得用内联 `style` 覆盖（AGENTS.md：style 属性只允许极小修补）。
  - 该卡承担 Canvas 纪律（消灭底部空洞），且**恒常渲染**：无勾选时块内显示
    `export.compositionEmpty`（「无内容可导出」本身就是需要用户看到的状态，整块消失 = 空洞回归）。
  - **未读取的分区不显示 0**（F-03）：`SectionComposition` 的行带 `state`（loading / failed），
    未读到的行显示 `读取中…` / `读取失败 · 将整体导出` + 体积 `—`；只要存在未读取分区，
    合计改用 `export.compositionPartial`（「已读取 … 约 …（含未读取分区，实际不少于该值）」）。
    勾选状态是唯一事实（无「快速/自定义」第二套流程）。
- **导入向导**：6 阶段 Stepper + 分步页面；导入执行页含命令日志面板（`.logPanel`，
  智能贴底滚动 + 「↓ 新输出」提示）。稀疏步骤（选择 ZIP）用 `.sparseFill` **顶部对齐**
  （`justify-content: flex-start`）：内容贴顶、紧跟步骤条，不再垂直居中悬在页面中段。
  - **步骤条的阶段输入（2026-09 修复）**：向导 `step` 一旦进入 `importing`/`result`，它就压过
    `phase`（规则 = `ui/import-stepper.ts` 的 `importStepperSource`）。原因：`phase` 会**停在最后一道
    闸门 `confirm`**（向导流程不回退，也没有「执行/完成」这两个 `FlowPhase`），只看 `phase` 会让
    步骤条在执行中与导入完成后都卡在「4 确认」——用户报告的原始现场。
  - **执行日志面板（.logPanel，2026-09 可读性改造）**：宿主 `RunRegistry.log` 是扁平行流水
    （`▶ item` / `$ dsh plugin …` / `✓|⚠|✗|–|⏭ item`），由纯函数 `ui/import-log.ts`
    （`buildImportLogModel` / `filterImportLogEntries`）**按 itemId 合并成一条记录**：状态行
    按级别着色（`.logLine[data-level='fail'|'warn'|'ok'|'skip'|'running']`），命令与说明缩进为
    `.logDetail`（`data-kind='command'|'text'`），表头显示计数（`.logCounts`：
    成功/跳过/警告/失败）并提供 `.logFilterButton`「只看问题」（警告+失败+进行中）。
    组件在 `import/ImportLogPanel.tsx`；两条脱敏登记点随之指向该文件
    （`plan-text-redaction.test.ts` 的 `import-log-*`）。
  - **兼容性页·可执行文件清单（T2，2026-11）**：分析包内可执行条目（`.exe/.bat/.cmd/.sh/.ps1/
    .dll/.so/.dylib/.bin/.jar`）不再逐条进 `analysis.warnings`（114 个条目的备份会把这一页撑成
    三屏，且同一句话逐条重复）。改为结构化 `executableEntries`（`core/executable-entries.ts`：
    扩展名与分区归属的单一来源，`zip-security` 的解压拦截同源）+ 一个**默认折叠**的块
    （`import/ExecutableEntriesBlock.tsx`）：标题行 = 那句安全说明 + `（N 个）`，整行是 button
    （`aria-expanded`/`aria-controls`，命中面大于单个 chevron）；展开后按分区 applyOrder 分组
    （`sectionLabeler`，未归属组用独立字典键），组头带小计数，组内**只列路径**（`.mono` +
    `redact()`，脱敏登记点 `import-executable-entries`）。样式只用既有档位：
    `.executablesBlock`（1px `--cm-line-1` 框 + `--cm-r-3` + `--cm-surface-1`）、
    `.executablesHead`、`.executablesScroll`（**限高内滚 220px**，与 `*Scroll` 同族，禁止撑长整页）、
    `.executablesGroup(-Head)`、`.executablesPath`（`overflow-wrap: anywhere`，长 node_modules
    路径不撑横向滚动条）。**安全文案留在标题行、不搬进折叠体**（§7 KEEP 类不允许藏在收起态之后）。
  - **结果页布局纪律（用户报告「导入完成后没有完成按钮」）**：结果正文（报告卡 + 收尾清单）
    独占一个滚动区 `.resultScroll`（`flex: 1 1 auto; min-height: 0; overflow-y: auto`），
    收尾操作栏 `.resultFooter`（`flex: none`）固定在底部。**不得**把报告卡与操作按钮放在同一个
    受挤压的 flex 列里：`.reportView` 是 `overflow: hidden` 的 flex 项（自动最小尺寸为 0），
    被压缩后会把底部的动作行**整行裁掉** —— 特征现象是「内容都在、按钮凭空消失」。
    同类清单（收尾清单 `.nextStepsList`）按 §第 8 条限高内滚，避免把结果页撑成长页。
  - **导入结果报告（2026-09 结构化）**：`ReportView` 的 import 分支渲染
    总览徽章（`importTotals`：✓/≈/⚠/✗ 四个数）+「需要你关注」清单（`importProblems`：
    分区 + 计划项 id + 原因，限高内滚）+ 分区明细（`importSectionStats` + `sectionLabeler(t)`，
    不再让用户看见 `pluginFiles` 这类适配器 id）+ 回滚块 + **完整文本报告**（`<details>` 渐进披露，
    仍走 `renderImportReport` 过 `redact()`）。分区显示名走 `report.other` 兜底未知前缀。
    **动作按钮不在报告卡里**：导入的收尾动作（完成/重试）属于向导的 `.resultFooter`。
  - **空选择守卫（UI-05）**：预览步勾选被清空时，`Banner kind="warn"`（`import.nothingSelected`）
    就地提示并禁用「下一步」，确认页的「确认导入」同样禁用 —— 与导出侧 `nothingSelected`
    同一套语义（空选择不推进、也不允许执行成一次「成功但什么都没做」的导入）。
  - **补录密钥页是受控表单（UI-06）**：输入值直接来自 store 的 `secretInputs`（组件不持有输入
    状态），单字段改动经 `mergeSecretInput`（`src/ui/import-wizard.ts`）合并 ——
    该页可来回切换、组件会卸载重挂，**看到什么就提交什么**；否则会出现「回到该页输入框全空
    但旧值仍被提交」与「编辑一个字段丢掉其它 ref 的值」。
  - **确认页（UI-13/UI-14）**：提示语随「失败时整体回滚」勾选状态切换
    （`import.confirm.warning` / `import.confirm.warningNoRollback`）—— 复选框可取消，
    取消后仍承诺「失败时整体回滚」是自相矛盾的文案。确认页同时给出一行
    「将导入 N 个分区 · M 个条目」（`picker.summaryImport`，与预览步选择器**同源**）
    - 被取消项数（`import.excludedByUser`）：最后一道闸门必须能核对。
  - **路径映射页是中性提示（UI-18）**：留空 = 跳过该路径是合法操作且不拦截「下一步」，
    因此计数横幅用 `Banner kind="info"`（文案含「留空将跳过」），**不用 warn** ——
    黄色横幅在首屏会被读成「出错了」（§9 anti-pattern 3），与相邻「解决冲突」页的
    「未决策则禁用下一步」行为刻意不同。
- **配置市场 · 条目导入审阅（MarketImportReview，2026-09）**：浏览条目详情 与「我的配置 → 装回本地」
  **共用同一个组件**（两处此前各写一套平铺分区批准表 + 导入执行 —— 即 AGENTS.md 明确要消灭的
  「同样的勾选框不一样的行为」）。
  - **页面级分步向导（P1 分步 + P2 换载体，2026-09 用户要求）**：`预览 → 选择内容 →（冲突）→ 确认 → 结果`，
    步骤条复用 `Stepper`（`.wizardStepperRow`），步骤序列由纯函数 `marketReviewSteps(hasConflicts)` 给出
    （**有冲突才有「冲突」步**），`nextMarketStep` / `prevMarketStep` 负责前后移动（首尾夹紧）。
    起因是实测 3 分区 / 61 个计划项：「警示 + 级联树 + 逐项摘要 + 冲突 + 按钮」同屏会出现
    **三重滚动**（弹窗自身 + 树内滚 320px + 摘要内滚 380px）。
    **载体是页面，不是弹窗（P2）**：市场侧「列表 → 点「查看详情」→ 免责确认 → 进入向导页」，
    我的配置侧「已上传列表 → 装回本地 → 进入向导页」；两侧都由父页给出**页头 = 标题 + 返回列表**
    （`.headRow` + `Button`），列表视图整块让位（我的配置侧用提前 return 实现，所有 hooks 仍在
    提前 return 之前声明）。Tab 栏（浏览市场 / 我的配置）保留，随时可切走。
  - **步内内容区的高度（2026-09 用户要求，自适应版；2026-10-04 修正 shrink）**：`.marketReviewPage`
    （`flex: 1 0 auto; min-height: 200px`）吃满 `.viewBody` 的剩余高度；**所有步骤的内容区共用同一条高度规则** ——
    `flex: 1 1 auto; min-height: 200px; max-height: 800px; overflow: auto`，适用对象是
    「预览 / 冲突 / 结果 / 确认」的 `.marketReviewScroll` 与「选择内容」的
    `.marketReviewPage .pickerList`（**不改导出页选择器弹窗与导入页的既有规则**）。
    要点：① 高度**随可用空间自适应**，200px 是硬下限（选择步的树曾因纯 flex 收缩压到 ~85px）、
    800px 是上限（超长内容不把步骤撑爆）；② 外层 `.marketReviewPage .pickerRoot` 保持
    `flex: 1 1 auto` 且**不写 `min-height: 0`** —— 保留 flex 项的自动最小尺寸（= 内容），
    否则空间不足时树会溢出根盒、把底部按钮顶到重叠位置；③ 空间不足时**整页由 `.shellMain` 滚动**
    （溢出的后代内容仍可达，不会被裁掉）；④ **`.marketReviewPage` 的 `flex-shrink` 必须为 0**
    （`flex: 1 0 auto`）：shrink:1 会在空间不足时把本页压得比内容矮，内容**视觉溢出**自己的盒子，
    最后一行按钮正好盖住 `.viewBody` 末尾那块 8px 呼吸区 —— 表现为「上一步 / 下一步」贴住底部
    状态栏、零间距（2026-10-04 用户实测截图定位）。
  - **分区小结的行间节奏**：小结卡片复用冲突卡的 `.conflictItem` + `.conflictHead`，**必须**包在
    `.conflictList` 容器里 —— 间距由容器的 `gap: 8px` 提供，`.conflictItem` 自己不带上外边距，
    直接并排会贴在一起（2026-09 实测反馈）。
  - **逐项摘要降维（同一批条目只渲染一遍）**：摘要不再铺 61 行，而是`marketSectionSummaries` 的
    **分区级小结**（一行一个分区：分区名 + 已选 n/m 个条目 + 将改动 / 已一致 + 高风险徽章）；
    逐项信息回到树上 —— `ContentPicker.unitBadge(section, unitId)` 在单元行渲染
    「将改动 / 已一致 / 不导入」。三处判定同源：`marketUnitIndex` / 筛选 / 执行都读同一个
    `isPlanItemExcluded`。
  - **选择步筛选**：复用 `Segmented`（全部 / 将改动 / 高风险 / 未勾选，带计数）。
    **筛选只影响渲染**，不改变勾选语义：`selectAll` 本来就作用于当前可见集合；
    不可细分分区（`units: []`）在任何筛选下都保留 —— 它没有单元可判断，藏起来只会让人以为分区消失。
  - **风险默认态与导入页一致（用户 2026-09 决策）**：默认**全选**（含 plugins / mcp / agentPresets /
    agentInstructions 等高风险分区），原「高风险分区默认不勾、须逐项批准」（`MarketApprovals` 布尔批准表）
    已删除。风险改由三层承担：**就地警示**（已勾选的高风险分区名 + 后果，`review.highRiskHint`）、
    进入向导页前的**免责确认**、以及**导入前快照 + 导入后一键回滚**。
  - **冲突决策**：决策变化后由**宿主重算计划**（`createImportPlan`，与导入向导 `execute()` 同一路径），
    **不在前端改 `planItem.kind`** —— 那等于把 `analyzer.applyItemResolution` 抄一份进 UI。
    未决策的冲突按「保留本机」处理（引擎记为 skipped，不覆盖）。
  - **回滚入口**：`ImportResult.snapshotId`（引擎在导入第一步创建）非空时给 `variant="danger"` 按钮，
    `ConfirmDialog danger` 二次确认后调 `restoreSnapshot(id, false)`，结果列恢复/卸载/失败计数；
    **没有快照就如实说明「无法回滚」，不给假入口**（结果步里呈现）。
  - 状态归属：勾选（`selectionState`，绑 `zipPath` 失效）与冲突决策（`conflictResolutions`）进
    run-store 市场切片（切 tab / 刷新不丢）；旧持久化载荷缺这两个字段时回落默认（全选 / 无决策）。
    **步骤与筛选是纯瞬态**（组件自持，刷新回到第一步 —— 勾选与决策不丢）。
- **事故恢复**：仅在 `recoveryRequired === true` 时显示红色 SAFE MODE 横幅；
  正常态（无待处理事项）不渲染任何横幅——「已恢复正常，可继续操作」绿灯提示已移除
  （恢复成功后的确认由操作结果本身承载，常驻绿灯属冗余噪音）。
- **档案（Profiles，2026-09 语义替换）**：页面 = **DSH 自带 profile** 的管理器
  （`$DSH_HOME/profiles/<name>`），不再是插件自有的「配置快照」。四段垂直结构：
  ①**运行状态卡**（`.kvRow` 显示当前 profile；下接**在跑的实例**清单 —— 数据源是「台账 ∪ 心跳」的合并视图，
  所以手动 `dsh web` 起来的实例也在这里：每条 = 档案名 `.mono` + 「端口 N」（心跳没端口就省略）+ 来源标签
  （`当前实例` / `本插件启动` / `其他实例`）+ `打开`（`Button href` 新窗口，**只有本插件启动的才有带 token 的 URL**）
- `停止`（**当前实例禁用**：停自己会死在响应途中，tooltip 指向「关窗口」）；没有实例时一行 `.hint` 说明
  「点档案行的启动会另起一个独立实例」）；**没有实例 = 空态提示，绝不显示悬空的「下次启动」标记**
  （2026-09 移除：DSH 根本没有「默认 profile」状态，那个标记只会让用户以为切换成功了）；
  卡下是**启动/停止的反馈横幅**：非 web 形态被点「启动」→ `Banner kind="warn"` + 等宽终端命令
  `dsh --profile <name>` + 复制（**不静默失败**：发按钮却不告诉用户为什么不行最糟）；
  新实例就绪 → `Banner kind="ok"` + 「打开新实例」+ 复制带 token 的 URL；未就绪 → `Banner kind="warn"`
  - 逐条告警 + 日志路径（`.kvRow` + `.mono`），绝不谎报成功；
  ②**新建卡**（name `.input` + 模板 `.select` + primary 按钮，非空即内联 `.formError` 校验）；
  ③**列表**（`.listHeaderRow` = 标题（`title` = `profiles.list.hint`）+ 统计 + 刷新 —— 2026-10 迁移后
  **不再下接一行 `.hint`**；同一键仍保留在行内可点信息区的 `title=`（KEEP ⑥ 防截断全量提示）；
  行 = `.profileRow` 内 `.profileRowHeader`：左为**整块可点信息区** `button.profileRowMain`（两行：
  `.profileRowTitle` = 档案名 `.profileRowName` + `.badgeRow` 徽章组（当前运行 / `:端口 运行中` / 形态 / 损坏），
  `.profileRowMeta` = **计数摘要**「N 个层 · patch M 条 · 依赖 K」+ node_modules + patchReload + 更新时间），
  右为 `.actionRow[data-inline]` 操作组（**启动 / 停止 / 当前运行** 三态之一 / 复制 / 重命名 / danger 删除）；
  **同一个位置按运行状态换形态**（判据 `profileRowAction`，UI 不得各写一份）：该档案没有实例 → `启动`
  （primary，唯一真正生效的切换动作，见 README「档案」节的根因说明）；有实例在跑且**不是自己** → `停止`
  （ghost，先 `ConfirmDialog`：本插件启动的说「会中断那个实例里的会话」，别的实例/手动启动的说「停止会关闭那个实例」）；
  **就是当前这个实例** → `当前运行`（禁用，tooltip 指向关窗口）——**绝不给第二次「启动」**（同名多开是用户报过的 bug）；
  **进行中态是页面级状态**（`launching/stopping/creating/renaming/deleting` 住在 run-store 的档案切片里，见 `AGENTS.md` 状态管理）：
  按钮就地换成 `Spinner`（`启动中…` / `停止中…` / `创建中…`），同一时刻其余启动/停止按钮一律 `disabled`；
  **切页签（组件卸载重挂）不丢**（模块级单例 + 订阅），**刷新不恢复**（发起请求的页面已随刷新销毁——重放一个等不到回执的转圈只会骗人）；
  启动回执横幅（带认证 URL）同理只在内存，须由用户点「关闭」收起；
  **复制档案**（行内 `复制`，源档案在跑也能复制）→ `ConfirmDialog`：副本名 `.input`（预填 `suggestCopyName` =
  `<name>-copy`，被占用顺延 `-copy-2`…；超长只截前缀，免得一打开就吃 tooLong）+ 源档案有 node_modules 时给
  `Checkbox`「同时复制 node_modules」（默认勾选；`.hint` 如实写代价：与源档案同体积、实测 285 MB ≈ 30 秒；
  不勾选则只搬清单与 patch、秒级完成）；回执走 `Banner`：无告警 `ok`，缺依赖 `warn` + 安装命令
  `dsh plugin --profile <副本> install` + 复制按钮（**副本不能启动必须当场说清**，不静默成功）；
  **行内绝不铺开包名清单**：web 档案 13 个 bundle 名的实测回归会把元信息挤成窄列；
  完整清单只在详情弹窗展开（`profileRowFacts` 只给计数）。
  ④**详情弹窗**（`.detailLines` 逐行列 bundle 层（带序号 = patch 应用顺序）与依赖（按包名排序），
  概览徽章组给形态 / 层数 / patch 条目与体积 / patchReload / node_modules / 更新时间 + 目录 kv +
  损坏告警；其后是只读原文：`package.json` 与 `cordis.patch.yml` 进 `.reportScroll` + `<pre class="reportText">`，
  **两处原文均先过 `redact()`**，见 §7）。
  - 新增原语类：`.listHeaderRow`（表头行：`.groupLabel` 归零下边距、`.cellMeta` 占余宽）、
    `.badgeRow`（`inline-flex; flex: none`，徽章不与档案名抢宽）、`.actionRow[data-inline]`（同排操作组，去块级外边距）、
    `.profileRowTitle` / `.profileRowName`（名字省略，徽章不压缩）、`.profileRowMeta`（单行省略的计数摘要）、
    `.detailLines`（详情弹窗内清单：flex column + 等宽）。
  - 删除 = **物理删除目录**（含 node_modules，不可恢复）→ `ConfirmDialog danger`；目标为当前运行中的
    profile 时额外渲染 `Checkbox`（`profiles.deleteCurrentConfirm`），未勾选点确认只就地报错、不执行。
  - 旧的「切换预览」弹窗（计划项 diff + 咨询卡）随该功能一并移除；
    `ConsultCard` 仍在导入向导使用。

- **离线救急台（`dcm web`，2026-11 迭代，独立于 DSH 设置弹窗）**：这是**唯一不挂在 DSH GUI 内的界面** ——
  DSH 都起不来时它要在浏览器里可用，所以它**不消费 `--dsw-*` token、也不走 CSS Modules**：样式内联在
  `src/cli/web/page.ts` 的 `STYLE` 常量里，由**服务端直出 HTML + 一段 sha256 钉住的内联脚本**（CSP `default-src 'none'`）。
  仍遵守本文件的精神与结构：
  - **颜色与阶梯色板（2026-11）**：13 个语义色 token（`--fg/--muted/--bg/--card/--surface/--line/--accent/--accent-hover/--on-accent/--ok/--warn/--bad/--scrim`）
    - 2 个亮色专属圆角 token（`--radius: 8px` 卡片、`--radius-sm: 6px` 按钮与输入），暗色通过 `@media (prefers-color-scheme:dark)`
    与 `:root[data-theme="dark"]` 两处逐字同源覆盖并由 `R3-02` 守卫（两套全项 AA ≥ 5.3:1）。
  - **设计与视觉刻度（迁移说明见 `docs/architecture/cli-rescue-console.md`）**：
    ① **自研阶梯色板 + 保留 Carbon 交互无障碍纪律**（2px `--accent` 焦点环、40px 按钮高度、无框底线输入框、句首自然表头、系统字体栈）与 Raycast 三阶底色思路；
    ② **层次靠阶梯与留白，不靠边框**：取消卡片 / 动作卡 / 页脚 / 主题开关外框，全样式表仅保留页头底线与表行底线两处纯分隔边框（≤10），`.banner`/`.gateCard` 用 4px 内嵌左侧提示条；
    ③ **收敛尺度**：字号严格 4 档（12 / 13 / 15 / 20px，行高 1.5–1.55），边距严格 6 档（4 / 8 / 12 / 16 / 24 / 32px），同屏至多 1 个 `.btnPrimary` 主色按钮；
    ④ **三态主题（自动 / 浅色 / 深色）**：页头三方按钮 + cookie `dcm-theme`（不用 `localStorage`），首帧前 `<head>` 内脚本落盘 `[data-theme]`，禁用 JS 时 `:root[data-dcm-js="1"]` 隐藏开关；
    ⑤ **加载与微反馈**：表单提交按钮内联 `.btnSpinner`（`执行中…`），路径与 CLI 命令带 `[data-dcm-copy]` 一键复制微反馈，跨页切换走 CSS `@view-transition{navigation:auto}` 与 180ms 展开过渡；全部尊重 `prefers-reduced-motion: reduce`。
  - **结构与处境分组导航**：顶层 `<nav class="sitNav">` 按用户处境归为 3 组（`状态总览` / `救援动作` / `检查`，全部由 `CONSOLE_PAGE_NAV` 单一事实源派生，禁用 JS 时原生 `<details>` 仍可展开）；
    首页**第一屏**只回答「DSH 现在能不能起」+ 最多 3 张按当前症状排序、带「什么情况下点它」说明的建议卡；能力边界、全量 8 入口清单、快照/备份产物与环境路径详情折叠进**第二屏** `<details class="foldCard" data-dcm-persist>`；390px 窄屏下布局自动单列/横向表滚动且不溢出。
  - **写动作三阶段与安全门**：所有写动作页顶部渲染 `① 预览与前置检查 → ② 显式确认 → ③ 执行结果` 步进条，服务端直出 `<details open>` + `<form method="post">` + 一次性 token（有 JS 时渐进升级为 `<dialog>`；禁用 JS 原样可提交），结果页按 `ok`/`bad` 分色；展示文本恒经 `esc()` 先 `redact()` 再转义（仅能力 URL 例外走 `escCapability()`）。

### 2026-11 照稿重构新增类（`.stitch-refactor` 设计稿落地）

本轮按 54 份设计稿逐屏重构，新类**一律私有**（单屏前缀 + 单处引用），共享原语（`.card`/`.actionRow`/`.statRow`/`.statusSpacer`/`.iconBtn`/`.reportList`）本体零改动；跨屏需要的新形态先在本节登记再复用。

| 屏 | 类 | 意图 |
| --- | --- | --- |
| 活动（RunsCenter） | `.runsCenter` `.runsCardStack` `.runsProgressRow` `.runsProgressStatus` `.runsLockDesc` `.runsLogLine` | 卡片内元素零外边距；进度条与状态字同排；锁卡说明降级；日志尾部单行省略、末行主色 |
| 迁移历史 | `.historyTightCard` `.historyControlRow` `.historyControlRowEnd` `.historySearch` `.historySearchInput` `.historyGroup` `.historyGroupHead` `.historyGroupTitle` `.historyGroupRule` `.historyGroupCount` | 组头自 2026-12-09 起是「小标题 + 细线 + 计数」（稿 `hiGroup`）：此前两枚 `info` 徽章并排，蓝底药丸把分组名画成了状态、读起来像筛选器；计数是分类不是状态 ⇒ 灰字 `--cm-text-3`，不借四态色。策略/过滤两卡压成两行；搜索框外壳化（描边在框上，focus-within 整框变色），不再内嵌滚动盒 |
| 同步 | `.channelCompactRow` `.confirmMessage` `.addChannelCard` `.addChannelLabel` `.addChannelHint` `.channelPickList` `.channelPickRow` `.channelPickLabel` `.channelPickDesc` | 未配置通道单行矮态（覆盖 `.cardTitleRow` 的 baseline+8px）；2026-11-14 起页面只渲染已配置的通道卡，其余收进末尾的虚线「添加通道」卡（`AddChannelCard`：整宽 button + 选通道弹窗，行内两段文字），`.channelCompactRow` 只作为未配置通道的兜底形态保留 |
| 同步·设置弹窗（D-39，2026-11-14 二次收口） | ~~`.settingsTabs` `.settingsTab` `.settingsTabOn`~~（2026-12-09 已删：页签改用 `Segmented` 原语）`.settingsPage` `.settingsGroup` `.settingsGroupHead` `.settingsGroupTitle` `.settingsRow` `.settingsRowMain` `.settingsRowLabel` `.settingsRowControl` `.settingsSelect` `.settingsInput` `.settingsNote` `.settingsGroupFoot` | 两页签「同步内容 / 设置」（2026-11-14 第三轮：页签「自动同步与密码」改名「设置」，两页的 ⓘ **全部移除** —— 界面只留设置本身；2026-11-14 第六轮起全站 ⓘ 下线，本弹窗的说明文字改挂各标签的 `title`；第七轮补齐：四个段名与设置页每一行标签都带 `title`，说明回到悬停可读）：页签条 44 高（padding 4 + 项高 34）、项 13px、选中项白底 + 1px 描边（白底必须落在灰条上，否则选中态只剩字重差异，远看分不出当前页）。策略页按 D-39 行式重排成四段（自动同步 / 加密与密钥导出 / 解密密码 / 插件·跟随远端删除）：段头是 11px/500/0.04em 小标题，**右角不挂控件**（2026-11-14 第五轮：`.settingsGroupAction` 已删，「加密备份」原是贴在段头右侧，用户要求它单独一行 ⇒ 段名与控件名不共行；自动同步的总开关仍在段头，因为它就是段名的开关，没有第二行可放）；段内每行「左标签 / 右控件」高 34、行间 0.5px 细线、最后一行无线；行内控件宽度统一 240（`.input` 自带高 28，行里不带 `.field` ⇒ 不会被 `.field > .input` 的 100% 覆盖）。原 `.dialogSection`/`.dialogSectionDivide`/`.syncSubBlock`/`.subBlockHead`/`.toggleRow` 已随结构删除；`.snapshotPickerRow` 快照行按用户要求仍留在通道卡内。2026-11-28 第九轮：本弹窗的三个视图（分区目录 / 会话逐项勾选 / 自动应用分区）共用**同一个** Modal —— 切视图只换 Header 标题与 Body/Footer 内容，根元素恒为 `<Modal>`，子视图组件不得自渲染 Modal（否则 Radix 整棵重挂、遮罩与卡片入场动画重播 = 「先关掉设置弹窗再开一个」的闪现）；同轮删掉「失败时整体回滚」下的整段常驻说明与「自动应用分区」里的两段白名单说明，边界改挂标签 `title`。2026-11-28 第十轮（用户要求「同类控件放到一起」）：段结构不变，只在段内按控件类型排序 —— 自动同步段：开关（本地改动即时同步 / 失败时整体回滚）→ 下拉（兜底轮询间隔 / 双侧都改时）→ 按钮（自动应用分区）；加密与密钥导出段：两个开关（加密备份 / 导出密钥）相邻，密码输入与随它出现的提示排在其后（「取消勾选会删密码」留在密码块末尾：夹在两个开关之间会把它们拆开）|
| 导入 | `.dropZone` `.dropZoneIcon` `.conflictBulk` | 选文件拖放区（虚线 `line-2` + `r-3`）；冲突项批量操作纵向成组 |
| 导入·其它 agent 打包态（2026-12-09） | 复用 `.pullMeta` `.pullStatus` `.groupHeader` `.groupLabel` + `ProgressBar` 不定态 | 产包是宿主一次 RPC，**不回报打包进度** ⇒ 只表达「在动」、不编百分比；包名要等产包返回才知道，产包前不写占位文件名；不给「取消」（宿主无中止能力，画一颗点了没用的按钮是假承诺） |
| 市场 | `.marketView` `.marketListCard(Fill)` `.marketItem(List/Head/Main/Desc/Meta)` `.marketSearchBox` `.marketSearchInput` `.marketFilterMeta` `.marketRepoRow` `.marketLoginCard` `.marketLoginRow` `.marketUploadCard` `.marketMyListCard` `.marketMyListHead` `.marketMyItem*` `.myconfigsView` | 页签为作用域内独立胶囊（不动共享 `.modeTabs`）；筛选卡定高吃满剩余高度；条目「名称/说明/元信息」三段；我的配置限高内滚 |
| 产物库·快照弹窗（D-02/D-05/D-06/D-07） | `.diffUnified` `.diffUnifiedHead` `.diffUnifiedLine` `.diffUnifiedSign` `.restorePlanCard` `.restorePlanStatBadge` `.inspectItem` `.inspectDot` `.inspectAdapter` `.inspectDesc` `.inspectItemsScroll` `.inspectSubGroup` `.inspectBadge` `.reportItem` `.reportItemPath` `.reportGroupTitle` `.confirmNote` `.confirmNoteIcon` | 分组卡片化（组头 30px 铺顶边、行 30px 表行 + 细分隔线）；摘要徽章 4px 方角细描边；条目「圆点 + 等宽 accent adapter + 描述」三段；「路径 + 原因」两段报告行；删除确认的基线注意句独立成 warn tint 盒 |
| 产物库·列表（时间线，2026-12-08 用户定案） | `.artifactRow` `.artifactAxis` `.artifactDot` | 四源合一的混合列表是**时间线**：左列 12px 竖轴（`.artifactAxis::before`，1px `--cm-line-1`）+ 来源色轴点（7px 实心圆，`data-kind` 决定颜色：快照 info / 备份 ok / 远端 warn / 市场 accent），首末行把竖线内缩到轴点高度。**分隔线由竖轴取代 ⇒ 行不再画 `border-bottom`**。相对时间并入元数据行首项（不再单开一列）；展开 chevron 在名称之后、`opacity .45`，悬停行或展开态才亮到 1 |
| 产物库·拉取下载（D-04） | `.pullMeta` `.pullStatus` `.pullBadge` `.pullName` `.pullTrack` `.pullBar` | 状态与文件名同排（文件名等宽省略）；标题行「同步中」徽章；复用 `.progressIndeterminate` 做不定态进度（宿主无分区级进度，禁编百分比） |
| 迁移咨询（D-03） | `.consultWillApply` `.consultDimensionRow` `.consultDimensionName` `.consultDimensionScroll` `.reasonLine::before` | 维度名纯文本 + 分数按档位分色（`consultScoreBadgeKind`）；建议依据行首 3px 圆点；维度区去共享滚框形态只留滚动 |
| 内容选择器（D-14b） | `.pickerToolbarCount` | 工具条末尾常驻「已选 N / M」（`picker.selectedOf` + `pickerSummary.totalUnits`），合计仍在页脚 |
| 同步·通道区首屏骨架（2026-11-19） | `.skcCardTitle` `.skcInline` `.skcBadge` `.skcFactLabel` `.skcFactValue` `.skcBtn` `.skcIconSm` `.skcIcon` `.skcGroupLabel` `.skcCategoryDesc` `.skcSelect` `.skcAddIcon` `.skcAddLabel` `.skcAddHint` | `SyncChannelSkeleton` 的占位块：**只给宽高**（+ 圆角），颜色与 shimmer 全来自 `.skeletonBar`；容器一律复用真实类（`.card`/`.cardTitleRow`/`.statRow`/`.factGrid`/`.actionRowTop`/`.syncChannelBody`/`.collapseInner`/`.sectionPickerRow`/`.actionRow[data-split]`/`.snapshotPickerRow`/`.addChannelCard`），高度取自行盒（`.section` 的 `line-height: 1.5` × 各档字号 ⇒ 11px→16.5、12px→18、12.5px→18.75；控件 28、徽章 19、`.iconBtn[data-size='sm']` 18）。**这一组不声明颜色与字号**（`css-token-guard` / `css-scale-guard` 恒定通过，也避免出现第二个色系） |
| 原语·弹性开关（2026-11-14） | `.switchRoot` `.switchRootDisabled` `.switchInput` `.switchTrack` `.switchKnob` | `common/ui.tsx` 的 `Switch`：32×18 轨道 + 12px 圆点，拨动时圆点用 CSS `transition` 弹簧滑到另一端（240ms、`cubic-bezier(.34,1.28,.6,1)` 过冲约 0.4px，轨道 `overflow: hidden` 把过冲裁在胶囊内 —— 撞边挤压，不是露到轨道外）；**只动 `transform`，且不上 keyframes** ——（a）`left`/`width` 是布局属性，逐帧改会重排掉帧；（b）浏览器在 click 当帧就翻好 `input.checked`，而 React 的提交晚一帧，keyframes 只能从 0% 重播 ⇒ 圆点先瞬移到终点再倒回来（左右横跳），且中段位移钉死只放大 `scaleX` 会读出「中途停顿」（实测 `.tmp/switch-probe.html`：keyframes 版首帧 16 → 0.9 → 1.9…、8px 处停 6 帧；transition 版 0 → 1.4 → … 单调到 16）；仍是原生 `<input type=checkbox role=switch>` + `opacity:0` 覆盖层，键盘/`label htmlFor`/`disabled` 语义全部由浏览器给；挂载首帧不播动画（transition 不从初始样式计算触发），`prefers-reduced-motion` 下退化为瞬时切换 |
| 环境 | `.duRowNote` `.duRowPolicy` `.cleanupLines` `.cleanupScope` `.cleanupOption` `.cleanupAction` | 磁盘占用每分区一行（名称·过期量·占用·策略），文件数并入 `title`；清理块三行一套（清什么 / 连带回收过期备份 / 释放多少 + 按钮）：统一 6px 行距、体量徽章**紧跟它管辖的那句文案**、卡右缘只留一颗按钮。改前三行各自是 `.actionRow[data-inline]`（`margin:0`）⇒ 零行距、勾选框贴上一行下沿，且两枚徽章一枚靠文字一枚被 spacer 顶到右缘，读成两种摆法 |
| 恢复 | `.recoveryEmptyBar` `.factBox` | 空态条；事实格带框（与 `.factGrid` 同类名并联，不新增包裹层） |
| 备份 | `.retentionCard` `.retentionCardLabel` | 保留策略三张数字卡（输入右对齐、单位提示贴格尾） |
| 命令面板 | `.paletteInput` `.paletteList` `.paletteHint` | 顶部浮层：输入条 44 高只留底边线、列表吃满剩余高度、提示行吸底 |
| Modal | `.dialogTop`（+`dialogOutTop`） | `placement="top"` 的定位与退场；缺省仍居中，退出动画必须跟随定位类（否则关闭帧瞬移到屏幕中央） |

纪律（本轮踩到过的，逐条都是返工换来的）：

- `.marketListCard` 必须 `overflow: visible`，否则卡内 Select 弹层被裁；定高靠外层 `.marketListCardFill`。
- `.factBox` 与 `.factGrid` 并联而非新包裹层；`.rollbackWarnings` 复用现成私有类，不新建 `.previewHintBox`。
- 共享滚动容器（`.reportScroll`/`.consultScroll`）要「只留滚动」时，叠一枚屏私有类把描边/圆角/底色/限高逐项复位，不改共享规则本体；`.badge`/`.chip` 新增可选 `className` 只透传形态修饰类（方角、细描边），四态语义色仍由 `kind` 决定。
- `.paletteInput` 的底边线落在 `.dialogBody` 16px 内距内：贴卡边需负 margin，会被 `css-scale-guard` 的间距白名单拦（只放行 `-4px` 一次），按「不破守卫」保留内缩。
- **开关还是勾选框看「它是什么」**：设置型 / 模式型的单一布尔、拨动即生效（自动同步、本地改动即时同步、定时备份启用、加密备份、导出密钥）用 `Switch`；列表多选（分区、文件、逐条采纳）、执行前选项、危险确认仍用 `Checkbox` —— 前者的勾是「这台机器的状态」，后者的勾是「这次要做的事」。弹性动画是装饰，减弱动效时只留瞬时切换，状态信息不受影响。
- **标签与控件分成两列时，label 必须 `htmlFor` 指到控件 id**（2026-11-14 行式设置行）：勾选框时代标签与控件共处一个 `<label>`，点文字就能切；重排成「左标签 / 右控件」后这层包裹没了，缺 `htmlFor` 会让「点文字」变成死区 —— 行式页里每个开关/输入都要 `useId()` 配一次绑定。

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
  - **分区显示名**：`SectionId → 文案` 的单一映射是 `common/section-labels.ts`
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

### 聊天内入口：接管 `conversation.chat.node` / user（2026-10-10）

**定位**：本插件在 ui-chat 聊天流里渲染的那条**用户消息气泡 + 「回退」按钮**。它渲染在会话消息流里、不在插件设置页子树内（§1 的 token 挂在 `body` 上本就会继承；`.chatEntryScope` 再就地声明一次，是为了不依赖宿主把聊天流渲染在哪个根下）——
重声明的那一小撮（`--cm-text-1/2/3`、`--cm-surface-2`、`--cm-chat-bubble`、`--cm-line-1/2`、`--cm-fs-*`、`--cm-lh-*`、`--cm-sp-*`、`--cm-r-*` + 2026-10-17 起那组**宿主活值镜像**：`--cm-r-chat` / `--cm-r-act` / `--cm-chat-action` / `--cm-chat-glyph` / `--cm-chat-card-bg` / `--cm-chat-hover-bg` / `--cm-fs-second` / `--cm-fs-card` / `--cm-lh-second` / `--cm-lh-ref` / `--cm-lh-card` / `--cm-lh-meta`），**不新增任何 scale 档位**（间距/圆角新档位必须先改 §3–§5；`--cm-chat-bubble` 是 §3 的语义色，不是 scale 档）。**判据：凡是「宿主自己就是这么写的」的取值，一律以镜像 token 的形式带宿主兜底值落在这里，而不是把数字抄进组件规则**（红色禁令：组件规则里不得出现裸 `--dsw-*`）。其中**字号 / 行高 / 限宽是「宿主活值的镜像」，不是我们的档位**（2026-10-17 issue #93）：`--cm-fs-base` = `var(--dsh-content-font-size,14px)`、`--cm-lh-base` = `calc(22px + var(--dsh-content-font-delta,0px))`、气泡列 `max-width` = `min(calc(var(--dsh-chat-content-width,748px) * .702), 82%)` —— 三条与宿主 `.bubble` / `.userStack` 逐字同式。类清单 = `config-manager.module.css` §15b。

- **接管是唯一路径**：宿主 `conversation.chat.node` 的 `user` key 是 keyed 遮蔽位且**没有 children 表**，framework 没有「往每条用户消息里追加 UI」的位子；我们以 `priority -1` 遮蔽宿主的 `UserMessageNodeView`
  （同一 cell 的同一 priority 再注册会抛，故 -1 是与宿主并存的唯一合法值），并**复刻**那条气泡的外观（宿主组件与其 CSS Modules 是 ui-chat 私有的，不可导入）。图片**必须**走 owner 给的
  `renderMessageImages`（逐张一次调用，与宿主 `attachments.map` 同形），本仓库不自己实现图片渲染。
- **错误边界是 class 组件**（`ChatEntryErrorBoundary`）：React 18 只有 class 能声明 `getDerivedStateFromError` / `componentDidCatch` —— 这是本仓「函数组件 + hooks，无 class」规范的
  **唯一显式例外**，**不得**照此扩大范围。降级 = **纯文本气泡**（`.chatFallbackBubble`，左侧一条警示线 + `data-chat-entry-fallback` 标记 + ASCII `console.warn`），语义是「用户消息绝不消失」。
- **动作行的三颗图标 = DSH 原生的那三颗（2026-10-17 用户要求「复制 icon 和 icon 动画也使用 DSH 原生的」）**：经 `common/host-primitives.ts` 的 `hostIcon()`（**唯一出口**，闭集 `DshIconName`）取 `IconCopyOutlineRegular` / `IconCheckOutlineRegular` / `IconRefreshOutlineRegular`；拿不到（老宿主没有那份模块表 / 未来改名）一律回落本仓库的 `CopyStateIcon`（morphicons）与 `RefreshIcon`（lucide）——**绝不出现空白按钮**。宿主口径（ui-primitives 抽出）：三颗都是普通 `(props) => svg` 组件（`size` 缺省 16、`…OutlineRegular` = 1px 描边、`currentColor`）；宿主的复制反馈是 `IconCopyOutlineRegular → IconCheckOutlineRegular` 的**直接换图**（`.action svg` 没有任何 transition/animation）——宿主图标路径上**不播形变动画**，形变只留给回落路径的 `CopyStateIcon`。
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
- **宿主原语复用（2026-10-15；全仓唯一入口 `src/client/common/host-primitives.ts`）**：正文与文件图标**优先用宿主自己的** `projectUserText` / `FileTypeIcon`（ui-primitives），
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
9. 手写文本符号图标（▣⇥⇤⟳◷⭳⌕✕⧉→ 等）——统一用 `common/Icon.tsx`（lucide-react）。
   **已有防线**：`src/client/icon-layer-guard.test.ts` 扫全部 UI 源码的**字符串字面量**（注释与测试夹具除外），
   发现形状符号即失败 —— 这条规则此前只是散文，`RestorePlanView` 的 `▸/▾` 因此长期没被发现。
10. 新建弹窗用手写 `dialogMask+dialogCard` 而无 focus trap——统一用 `common/Modal.tsx`（Radix Dialog）。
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
    （守卫 `src/client/common/skeleton-guard.test.ts`）。判据见 §6 的 `Skeleton` 条。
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

## CSS 注释归档（module.css 压缩搬迁，2026-12-09）

> `module.css` 有 9115 行硬上限，而长注释块占了大量行数。
> 这里保存从 `module.css` 搬出的**原文**（每条在 CSS 里只留「是什么 + 指针」两行）。
> 需要历史推演、事故经过、被否决的替代方案时查本节。

### 简洁版回退预览：被回退文件列表（图标 + 目录/文件名 + 右对齐的 ±行数 / 「删除」）

```css
/* —— 简洁版回退预览：被回退文件列表（图标 + 目录/文件名 + 右对齐的 ±行数 / 「删除」）——
   版式对齐 Cursor「Confirm Undo」（用户 2026-10-12 第 2/6/7 条），**2026-10-12 第二轮加列对齐**。
   为什么改成 grid（旧版是 flex，用户截图反馈「太丑」）：flex 下每行各自独立排版 ——
   文件名长短不一 ⇒ 统计列跟着左右乱跳、数字位数不一样 ⇒ 纵向扫读不成一列；文件名只画基名 ⇒
   `.git/index` / `.git/HEAD` 读不出「在哪」。现在三列固定：图标 | 路径（目录弱化+基名） | 统计（右对齐）；
   给了「逐行勾选」的调用点（设置页回滚卡）在前面再加一格勾选框 ⇒ 四列，见 .rollbackFileRowSelectable。
   **平铺清单**（2026-10-12 用户要求「移除列表的边框」→ 2026-10-13「移除列表的黑色背景色」）：
   容器**没有底色、没有圆角、没有描边**，行与行之间也**不画分隔线** —— 清单感只由「左侧 2px 语义色条」承担，
   列表因此与上方标题行**共用同一条左缘**（不再套一层比对话框更暗的块）。
   文件名过长截断（完整路径在 title 里），统计列 grid 自动定宽 ⇒ 永不被挤没。 */
```

### 减弱动效：prefers-reduced-motion: reduce

```css
/* 减弱动效：prefers-reduced-motion: reduce
 *
 * 只关掉**装饰性**动效（入场 + 状态点脉冲）——它们是纯粹的观感修饰，关掉信息不丢。
 *
 * **刻意保留** `.spinner`（spin）与 `.progressIndeterminate`（indet）：它们承载
 * 「正在进行」这个状态本身，关掉会让用户以为界面卡死（无障碍实践里的常见反例）。
 *
 * 形变层（common/Icon.tsx 的 ExpandChevron）不在此处兜底：SVG 内部的属性插值由
 * morphicons 的 reducedMotion="user" 处理（在组件上显式指定），CSS 选择器管不到。
 */
```

### 

```css
/* ------------------------------------------------------------------
   市场导入审阅向导（页面级分步，P2 2026-09）：统一高度的步内内容区
   为什么：市场条目实测 3 分区 / 61 个计划项，「警示 + 级联树 + 逐项摘要 + 冲突 + 按钮」同屏
   会产生三重滚动。现在它是**页面**（不再是弹窗），滚动只发生在步内那一个区域。
   高度（2026-09 用户要求：所有步骤 min 200px / max 800px，且各步观感一致）：
   每个步骤的**内容区**（预览/确认/冲突/结果的 .marketReviewScroll，选择步的 .pickerList）
   共用同一条规则：`flex: 1 1 auto; min-height: 200px; max-height: 800px` ——
   **高度随可用空间自适应**，下限 200px 保证它永远不会再被压成一条缝（选择步的树此前被 flex
   收缩压到 ~85px），上限 800px 防止超长内容把步骤撑爆。
   空间不足时整页由 .shellMain 滚动（溢出内容仍可达，不会被裁掉）。
   类清单（勿在别处另起）：.marketReviewPage / .marketReviewScroll
   ------------------------------------------------------------------ */
```

### 页面主体（.viewBody = 纵向 flex）统一区块间距 10px（DESIGN §5「区块间距统一 10px」）

```css
/* 页面主体（.viewBody = 纵向 flex）统一区块间距 10px（DESIGN §5「区块间距统一 10px」）。
 *
 * 为什么必须由容器接管：flex 容器**不折叠**外边距，而各区块自带的下外边距（.card/.banner/
 * .actionRow/.statRow = 10px）只在上一个元素恰好有下外边距时才产生间距 —— 于是
 * 「小节标题 → 面板」「说明文字 → 横幅」「列表首个子块 → 面板」这些位置恒为 0，
 * 表现为面板/按钮紧贴上面的内容（用户实测：导入页路径映射的蓝色提示条贴着副标题、
 * 多个页面的卡片直接顶在小节标题下）。
 *
 * 三条规则的分工：
 *   ① gap 提供**唯一**的 10px 间距；
 *   ② 直接子元素的上/下外边距归零（否则 gap + margin 双倍成 20px）；
 *      .statRow 的 `:not(:last-child)` 特异性更高，必须单独点名；
 *   ③ ::after 是一个**真实的盒子**：页面底部此前只剩「末元素的下外边距」，而
 *      .pagePad/.viewBody 是 `flex:1 1 auto + min-height:0`（缩到视口高），
 *      它们的 padding/外边距不进入滚动溢出区 —— 内容一长，最后一排按钮就被压到底部状态栏上
 *      （用户实测：导入页「重新选择 / 下一步」与底部栏没有间距）。末尾放一个 8px 实盒，
 *      它必然计入滚动溢出，滚动到底时恒留 10(gap) + 8 = 18px 呼吸区。
 *
 * 本块必须留在组件规则之后（同特异性的 margin 归零靠源序胜出）。 */
```

### 最近活动骨架：与真实表同一几何（2026-11-04 用户要求「占位条宽高与真实内容一致、

```css
/* —— 最近活动骨架：与真实表同一几何（2026-11-04 用户要求「占位条宽高与真实内容一致、
   原位替换、布局不跳」）——
   旧骨架是通用「图标 + 两行 + 动作位」行（52px），真实态却是一张 4 列日志表（行高 38.5px、
   带静态列头）⇒ 数据一到整块的高度、列位、滚动条都会跳一下。这里把真实行的
   grid / gap / padding / 行高 / 分隔线整套照抄，只把 4 列内容换成占位条：
     · 时间列 44px（真实 mono 时间 "20:31:04" 的宽度档，右对齐与 .activityTime 一致）
     · 事件列 72px（≤ 定宽 96px 列，留出 ellipsis 的余量）
     · 详情列 62%（弹性列按比例给，右边空出来正好是 CopyButton 的落点）
     · 结果列 44px（徽章宽度档，右对齐）
   骨架行装在 .activityRows 里（同一个滚动容器 ⇒ 滚动条槽占位也一致），
   配色与 shimmer 复用 .skeletonBar（§15 已覆盖 reduced-motion 下的静默）。 */
```

### 磁盘明细：单行式分区行（2026-11-14，替换 11-04 的两行式）

```css
/* —— 磁盘明细：单行式分区行（2026-11-14，替换 11-04 的两行式）——
 *
 * 为什么再改：这张卡现在渲染的是**13 个真实分区**（不是稿里的 6 组合并行），两行式在
 * 564px 画布下每行 44px ⇒ 一屏只放得下 8 行左右，且「比大小」被拆到两行（占用在首行、
 * 策略徽章在次行），扫读顺序变成 Z 字。单行式把同一个决定压缩进一行：
 *
 *   区域名（省略号，全名进 title）· 过期量 · 占用 · 回收策略徽章
 *
 * 文件数不再逐行渲染：它不改变「能不能删」的决定，逐行重复 13 次只是噪声；
 * 总数与占用合计一起放在卡头下面那行（"合计 X · N 个文件"），逐行全量仍在 title 里。
 * 行高 28px（padding 6px + 13px 行盒子）≈ 两行式的 2/3，13 行不必滚也能读完；
 * 固定卡高（--cm-disk-card-h）不变，明细区照旧是唯一的滚动区。 */
```

### 磁盘占用卡（固定高度；内部滚动）

```css
/* —— 磁盘占用卡（固定高度；内部滚动） ——
 *
 * 需求（用户实测）：磁盘占用卡必须**高度固定**，且与下方的备份文件卡之间有间距。
 * 为什么用固定高度而不是「内容自适应」：这张卡的行数是**变量**（分区数量随使用变化），
 * 自适应会让下方的备份文件列表在每次体检后上下跳动 —— 用户正在看的列表被推走；
 * 而且卡内已经有「清理与回收」操作区，内容一多就把它挤到折叠线以下（要点两次才看得到按钮）。
 *
 * 实现要点：
 *  ① 卡片本身固定高（--cm-disk-card-h），内部纵向 flex；
 *  ② **只有明细表滚动**（.planScroll 已有 overflow:auto），头部统计/说明/清理操作区恒在视野内 ——
 *     滚动区不吞掉操作按钮，这是「固定高度」能成立的前提；
 *  ③ height / min-height / max-height 三者同值：flex 父容器的默认 `min-height:auto`
 *     会让固定高度被子元素撑破，只有显式锁死才真正固定；
 *  ④ 与备份文件卡的间距由 .viewEnter 的 gap 提供（两张卡是兄弟节点）。 */
```

### 弹窗卡片入场：**只淡入，零几何位移**。

```css
/* 弹窗卡片入场：**只淡入，零几何位移**。
     为什么连 translateY 也去掉（2026-10-21 用户反馈「弹窗出现的时候有时候动画会发生形变」）：
     ① scale 会改变可见尺寸（真机「先在偏下出现再闪到中心」的根因，早已去掉）；
     ② 4px 上浮虽然不改中心，但它让**每一帧**都落在一个非整数像素位置上 —— 卡片内容
        （1px 边框、0.5px 分隔线、11~13px 字）在这些亚像素位置上重采样，边框会一会儿粗一点、
        一会儿糊一点，看起来就是「形变」；帧率抖动时尤其明显（不是每次都复现）。
     ③ 弹窗尺寸由内容 + max-height 决定，入场期间若内滚条出现/消失，宽度还会跳一次 ——
        这条交给滚动容器上的 scrollbar-gutter: stable 解决（见 .dialogBodyScroll）。
     纯 opacity 的合成层变化不触碰布局与栅格，按下即最终位置，任何帧率下都不形变。
     注：keyframes 里的 translate 已移除，静止态定位仍由本类的 transform 负责。 */
```

### 

```css
/*
 * 加载环走 **SVG 几何**（见 ui.tsx 的 Spinner 注释）：旧实现是 13px 盒 + 2px 边框 +
 * border-radius: 50%，边框占直径 15% 且只有 border-top 实色 —— 栅格化后形状读不出来
 * （用户：「加载的 icon 不是圆形」）。改为两个 <circle>，几何与分辨率/DPR 无关。
 *
 * 颜色一律 **currentColor**（与 lucide 图标同一约定）：
 * 此前写死 business-primary 蓝 —— 在**主色按钮**（蓝底）上等于用蓝色画蓝色，转圈完全看不见，
 * 用户看到的只是「按钮变宽了却没有加载图标」（真机截图）。currentColor 让它在任意底色的
 * 上下文（主色/危险/幽灵按钮、卡片）里都取该处的语义前景色。
 */
```

### 弹性开关（2026-11-14 用户要求）

```css
/* —— 弹性开关（2026-11-14 用户要求）——
   拨动时圆点从一端滑到另一端，弹簧缓动收尾（cubic-bezier 过冲约 0.4px），行进中不做变形。

   为什么是 transition 不是 keyframes：浏览器在 click 那一刻就把 input.checked 翻好了，
   React 的提交要晚一帧 —— keyframes 只能从 0% 重播，于是「先瞬移到终点、再倒回起点重跑」，
   就是用户实测到的「圆点左右横跳」；而且 52% 那帧把位移钉在 8px、只放大 scaleX，
   约 100ms 位移不前进，观感就是「中途停顿」。transition 没有起点重播，晚一帧同样从当前
   位置插值，中途反向也只是从当前位置改道。实测对照见 .tmp/switch-probe.html：同一份 CSS 下
   keyframes 版首帧 16 → 0.9 → 1.9 … 且 8px 处停 6 帧；transition 版 0 → 1.4 → … 单调到 16。

   几何：轨道 32×18（1px 边框 + 2px 内缩，内宽 30），圆点 12×12，行程 16px；
   轨道 overflow: hidden 把弹簧过冲裁在胶囊内（撞边挤压，不是出界）。 */
```

### 勾选框自绘 + 勾形描边（2026-11-04 用户要求）

```css
/* —— 勾选框自绘 + 勾形描边（2026-11-04 用户要求）——
   为什么要自绘：原生 checkbox 的勾选过程由 UA 决定（Chrome/Edge 只有一次淡入），
   ::before/::after 也画不进去 —— 「勾从左下角一路画到右上角」在原生控件里落不了地。

   柱子怎么搭：appearance:none 接管盒子 → 勾形是一张 SVG 笔画的 **mask**（stroke 圆头），
   再对 ::after 做 clip-path 从左往右揭开。视觉上笔尖正好从勾最左下的起笔点开始，
   扫到最右上的收笔点，与真实手写的方向一致。

   · 16×16 + **显式 border-box**：本仓库没有全局 `*{box-sizing}` 复位（见黑块溢出那条注释），
     漏写就吃 UA 的 content-box ⇒ 18×18，行高被顶起来。
   · 居中用 `inset: 2px` 而不是 `margin: auto`：scale 守卫只放行
     padding/margin/gap ∈ {0,1,2,4,6,8,10,12,14,16,24}，`auto` 会被拦（css-scale-guard scale-05）。
   · 不用 `opacity` 表达「未勾选」：clip-path 收到 0 宽即可，这样勾形始终在树里，
     动画每次都从同一个基点起跑（勾选 → 取消 → 再勾选，动画能重放）。
   · 单选（radio）保持原生：圆点的「描边」与打勾不是同一件事，硬套会像图钉。 */
```

### Select 的 portal 变体（相对弹层容器绝对定位）

```css
/* —— Select 的 portal 变体（相对弹层容器绝对定位） ——
   挂载点 = 弹窗内：弹窗卡片（Modal.tsx 的 data-cm-dialog）；否则：插件根容器 #dsh-config-manager-root。
   为什么弹窗内**必须**进卡片（2026-10-04 用户反馈「位置偏移 / 选项点不动」，radix 源码实证）：
   ① @radix-ui/react-dismissable-layer 在弹窗打开时执行 `body.style.pointerEvents = "none"`，
      只给自己那一层（Dialog.Content）写回 `auto` —— 挂在卡片外的菜单会继承 none，
      **整个弹层收不到任何指针事件**（点不动、也没有 hover 高亮）；
   ② 卡片外的元素在 radix 眼里就是「点到了弹窗外」，点击会顺手把弹窗关掉；
   ③ radix 的 RemoveScroll 只放行弹窗内容子树（shards=[contentRef]）→ 卡片外的长菜单滚不动；
   ④ 坐标基准：卡片是 fixed 且相对**窗口**居中，插件画布（.section）在宿主设置弹窗里靠右 ——
      拿画布当夹紧基准会把卡片左半边的菜单整块推进画布（用户截图：触发器 x≈18、菜单被推到 x≈185）。
   进卡片后菜单的包含块就是卡片（包含块链不经过 .section ⇒ 不被画布的 overflow 裁剪），
   夹紧基准改用**视口**。 */
```

### 按压回弹（2026-11-04 用户要求：按下缩到 96%，松手过冲一点再落回 100%）

```css
/* —— 按压回弹（2026-11-04 用户要求：按下缩到 96%，松手过冲一点再落回 100%）——
   为什么用 transition 的**逐属性列表**而不是再写一条 transition 简写：简写会整体顶掉上面那条
   三色过渡的 property/duration/timing（同一元素上后写的简写覆盖整个列表），hover 变色就没了。
   这里只把 transform 那一条换成更长的弹簧曲线，三色仍是 120ms ease；按下态再把本条的
   timing 换回 ease-out（跟手、不飘）—— 时长仍是 --cm-motion-fast，松手时自动回到弹簧那条。
   弹簧曲线用 linear()：它允许进度**超过 1**，过冲量才读得出来；三次贝塞尔 curve 的过冲只有
   行程的 ~10%（4% 行程 ⇒ 0.4% 尺寸，28px 按钮上不到 0.2px，等于看不见）。峰值 1.58 ⇒ 落回
   102% 左右，正是「略超过原尺寸」。
   触发面 = 原生 <button> + 带 data-pressable 的外链按钮（common/ui.tsx 的 Button href 分支）：
   正文里的行内 <a> 不参与 —— 否则聊天/报告里点个链接整行都会抖一下。
   prefers-reduced-motion 下整条关掉（见 §15）。 */
```

## CSS 注释归档（第二批，2026-12-09）

### 正文基准**跟随宿主「内容字号」**（2026-10-17 修 issue #93）。宿主同一条气泡写的就是

```css
/* 正文基准**跟随宿主「内容字号」**（2026-10-17 修 issue #93）。宿主同一条气泡写的就是
     var(--dsh-content-font-size,14px)（ui-chat 的 .bubble），而 --dsh-content-font-size 由
     ui-layout 的 ThemePresenter 写在 **body** 上 ⇒ 聊天流里直接继承得到，这里消费即可。
     此前写死 12.5px（= §1 的面板基准），后果是 DSH 的「内容字号」设置**在用户自己的消息上完全失效**：
     真机（内容字号 21 / 深浅色无关）同一张截图量字形高 —— 助手正文 19px、我们的气泡 11px，比例 0.58。
     兜底 14px = 宿主缺档时的同一取值（**不能**兜回 12.5px：那是面板档，会让这里重新脱钩）。
     ⚠️ 只有这**一处**改：§1 body 的 --cm-fs-base 仍是 12.5px（插件面板基准），一动就全站字号地震。
     --cm-fs-meta 也不动（时间戳 / 动作标签 / 文件卡仍是 11px 档，pinned by 本文件 §15b 的其余规则）。 */
```

### 

```css
/* ------------------------------------------------------------------
   公告位（导出页 + 选内容弹窗共用）
   为什么需要它：原先「未勾选任何内容」和「含设备相关分区」是两个各自条件渲染的 Banner，
   出现/消失时内容流高度变化 —— 垂直居中的弹窗与页面会**跳**（用户实测反馈的抖动）。
   做法：① 两者互斥，共用一个槽位；② 槽位恒定高度（min-height ≥ 单行 banner 的盒高 ≈ 33px）；
   ③ 内容保持单行（.noticeLine 截断 + title 全文），高度因此可预测。
   底线：**如果哪天内容会换行，这条不抖动的保证就失效** —— 换行前先改这里。
   ------------------------------------------------------------------ */
```

### 选择器弹窗的**固定高度容器**（用户实测抖动后的根治做法）。

```css
/* 选择器弹窗的**固定高度容器**（用户实测抖动后的根治做法）。
   为什么不能逐个元素做恒高：只要对话框高度由内容决定，任何一个内部元素（错误 Banner、
   读取失败提示、合计文案换行、列表条目增减、滚动条出现）变高变矮，垂直居中的对话框都会
   整体位移 —— 那是打地鼠。这里把外层高度钉死，让会变的内容只吃内部弹性空间：
     · .pickerRoot 撑满剩余高度（它本身是 flex column）；
     · .pickerList 在容器内自行滚动（不再是固定 max-height）；
     · .noticeSlot 恒高。
   高度用 min(420px, 62vh)：vh 不随勾选变化，所以仍然稳定。 */
```

### 清理块（2026-11-14 用户要求重排「文字与按钮的位置和间距」）

```css
/* —— 清理块（2026-11-14 用户要求重排「文字与按钮的位置和间距」）——
 *
 * 改前：三行各自是一条 `.actionRow[data-inline]`（`margin: 0`）⇒ 行间零垂直间距，
 * 勾选框贴着上一行标题的下沿，读起来像两句话挤成一段；体量徽章一个紧跟文字（3.0 MB）、
 * 一个被 `.statusSpacer` 顶到卡右缘（0 B），同一块里两种摆法；下面那行还有个按钮也贴着右缘 ⇒ 右缘两个东西错开高度，成锯齿。
 *
 * 改后：三行收进一个纵向栈（统一 6px 行距），徽章一律紧跟它管辖的那句文案，
 * 卡右缘只留「立即清理」这一颗按钮（右缘一条竖线）。
 * 只多花 14px 高：这张卡是固定高度（--cm-disk-card-h），多出来的高度由明细表让出（它是唯一可压缩子项）。 */
```

### 弹层：留白 4px 的紧凑面板（与触发器同宽起步，标签长时最宽 260px）。

```css
/* 弹层：留白 4px 的紧凑面板（与触发器同宽起步，标签长时最宽 260px）。
   两种挂载（**都是 absolute**，差别只在「谁提供定位上下文」）：
     · 留在原地（相对 .selectRoot）—— 导航条的 MoreMenu 用；
       前提是**祖先链不得裁剪**：.navStrip / .shellNav 都不写 overflow（详见 .navStrip 的注释，
       2026-11-14 因 .navStrip 的 overflow: hidden 把「更多」弹层切没了）；
     · portal 进弹层容器（相对容器绝对定位）—— Select 用（见 .selectMenuPortal）：
       弹窗内进弹窗卡片、否则进插件根容器；坐标由组件按「触发器 − 容器」的差值写入内联样式，
       容器自带 overflow 的场合（插件画布 .section）靠 placement 夹紧保证不越界 ⇒ 不裁剪也不飘。
   top / left / min-width / max-height 一律由组件量测后写入内联样式（动态坐标无法用静态类表达）。 */
```

### 字号 scale（4 档）—— **全部取自 DSH 原生字体 token**（2026-10-17 对齐原生

```css
/* 字号 scale（4 档）—— **全部取自 DSH 原生字体 token**（2026-10-17 对齐原生）：
     · meta / table / title = 原生 11 / 12 / 13 档（--dsw-font-xxxs-11 / xxs-12 / xs-13），
       与 §3 的 4 档一一对应，取值未变（换的是来源，不是数值）；
     · base = 12.5px —— **本插件唯一一处刻意低于原生档的字号**：原生最小正文档是 13px
       （--dsw-font-xs-13），而插件画布只有 564×720、要装下高密度表格与清单，
       故取「比原生最小正文再密半档」。它**不跟随**宿主的「内容字号」轴：那条轴属于
       宿主正文档位（默认 14），面板正文跟着放大反而会撑破画布。
       （聊天内回退入口是另一回事：那里镜像宿主气泡，必须跟随宿主轴 —— 见 §15b。）
       改这一档 = 全站字号地震，非必要不动（chat-entry-view.test.ts ③ 钉住了这一点）。 */
```

### 聊天流「用户消息气泡」的底色（2026-10-15 修「浅色主题下气泡看不见」）：

```css
/* 聊天流「用户消息气泡」的底色（2026-10-15 修「浅色主题下气泡看不见」）：
     **必须跟随宿主自己的那一档** —— 宿主同一条气泡写的就是 --dsw-specific-bubble
     （浅色 = --dsw-static-deepseek-50 = #edf3fe；深色 = --dsw-static-neutral-bluish-850）。
     此前我们复刻时借用了 --cm-surface-2（= --dsw-alias-bg-layer-2），浅色下它 = #fff，
     而页面底色 --dsw-alias-bg-base 也是 #fff ⇒ 气泡与页面同色、看起来「没有气泡」；
     深色下两者恰好同值（bluish-850）所以只在浅色暴露。
     兜底**不能**再用 bg-layer-2（浅色下它也是 #fff ⇒ 气泡照样消失，等于没兜底）：改成一档
     中性 scrim（label 色的 12% tint，两个主题下都看得见）—— 做法抄 dsh-turn-rewind 生态里的
     同款兜底 `var(--dsw-specific-bubble, rgba(127,127,127,.14))`，只是按本仓规则走 color-mix + token。 */
```

## CSS 注释归档（第三批：短块，2026-12-09）

### ── Sync 2.0 视图层（WS-F：概览 / 真实进度 / 设备）──────────────

```css
/* ── Sync 2.0 视图层（WS-F：概览 / 真实进度 / 设备）───────────────────────────────
   规则来源：DESIGN.md（唯一权威）+ docs/evidence/sync-v2-audit-ui.md §4.1。
   · 颜色只写 --cm-*，tint 一律 color-mix；字号/圆角/间距只取既有档位（css-scale-guard）。
   · 进度条高度 6px 属布局尺寸（守卫不覆盖宽高），颜色按数据面状态分档：
     determinate = 主色、settled = 成功色、indeterminate = 主色 18% 底（**不画填充块**，
     所以「比例未知」不会被读成 0%）。
   · 长列表（设备）限高 240px 内滚，禁止把整页撑长。 */
```

### ══════════════════════════════════════════════════

```css
/* ═══════════════════════════════════════════════════════════════════════════
   W7「产物库 P-02」六弹窗 + D-14b —— 视觉稿落地（.stitch-refactor/out/D-0*.html）
   ---------------------------------------------------------------------------
   全部是**屏私有**修饰类：共享原语（.hint / .groupLabel / .actionRow / .statRow /
   .reportList / .reportScroll / .ghostButton / .inspectGroup / .card / .dialogCard /
   .dialogWide / .badge / .chip / .diffTable）本体一处未改，需要不同形态时叠加在下面。
   ═══════════════════════════════════════════════════════════════════════════ */
```

### 勾选列版式（2026-11-14 用户要求「每行文件 icon 的位置要一样」）：

```css
/* 勾选列版式（2026-11-14 用户要求「每行文件 icon 的位置要一样」）：
   给了判断回调时行内多出「勾选」这一格，三列版式放不下 ⇒ 第四项被自动摆进**隐式第二行第一列**，
   ① ±行数掉到勾选框下面，② 第一列被「行数未统计」撑宽 ⇒ 图标整列右移。
   现在改成四列：第一格钉死 16px（勾选框本身 16×16，见 .section input[type='checkbox']），
   改动行放勾选框、删除行放同宽空占位（删除集不可勾，见 RollbackFileChanges），
   图标因此每一行都落在同一条竖线上。**顺序要紧**：这条必须排在三列的 .rollbackFileRow 之后
   （同特异性，靠后者取胜）。 */
```

### 子树容器：**每一层子树都自带竖线 + 缩进**（逐层累加）。

```css
/* 子树容器：**每一层子树都自带竖线 + 缩进**（逐层累加）。
   为什么必须是「容器」而不是给叶子行加缩进（2026-10-17 用户实测两轮）：
   只给叶子行加时，中间层（「插件」→ 某个插件 → 它的数据目录）没有竖线也没有缩进 ——
   只要有中间层，层级就又看不出来了。容器在每个 Collapse 内部，层级因此自动逐层累加。
   几何（2026-10-17 第二轮按用户反馈收紧）：margin-left 8px 让竖线落在父行 chevron 的中线下，
   padding-left **4px** —— 每层只推进 13px（父行勾选框 22px → 子层 35px → 孙层 48px）。
   第一版用 14px（每层 23px）被用户判为「子项离父项太远」：层级感由**竖线**承担，不靠大间距。 */
```

### 

```css
/* ------------------------------------------------------------------
   内容选择器（ContentPicker · Phase 1 条目级导出选择）
   两级树：分区（可折叠）→ 最小可拆单元。与只读的「分区构成」网格
   （SectionComposition）是兄弟关系 —— 那个只展示，这个可勾选，禁止合并。
   长列表纪律：`.pickerList` 限高内滚（与 planScroll/reportScroll 同规则），
   禁止把弹窗撑长。
   ------------------------------------------------------------------ */
```

### 

```css
/*
 * T15：套了「限高内滚」的会话体检列表。
 * 该容器自带 1px 描边 + 8px 圆角，若列表直接贴边，第一行/最后一行的卡片会与容器边线粘住
 * （用户反馈「顶部、左右和底部挤在一起」）。这里给容器补上下 10px、左右 10px 的内边距，
 * 并去掉列表自身的 margin-bottom（留白由容器负责，避免底部出现双份空白）。
 * padding-right 额外留 2px 给滚动条，卡片不会压在滚动条上。
 */
```

### v1 的右侧抽屉（.drawerMask/.drawerPanel/.drawerHeader/.d

```css
/* v1 的右侧抽屉（.drawerMask/.drawerPanel/.drawerHeader/.drawerTitle/.drawerBody + drawerIn 关键帧）
   已随 §5.9 整体删除：活动 / 历史 / 关于改由内容区上的 .taskPanel 承载。
   删它的直接理由是三条 —— ① 它带遮罩却只占画布 71%（564px 里的 400px），
   遮罩之下那 164px 没有实际价值；② 宽度绑的是**视口**（fixed + 媒体查询 100vw），
   而插件画布恒为 564px，同一个插件在不同窗口尺寸下是两副样子；
   ③ 运行中心与迁移历史都是数据表，400px 一直在挤。 */
```

### 右滑抽屉（layout/Drawer，2026-12-09）

```css
/* —— 右滑抽屉（layout/Drawer，2026-12-09） ——
   与居中弹窗共用 .dialogCard 的表面 / 阴影 / flex 列，只换定位与尺寸：贴右缘、满高、固定宽。
   宽度跟 TwoColumn 同一套档位思路（sm 180 / md 200 / lg 240），抽屉默认取「一栏表单」的 380。
   入场**做位移**，与居中弹窗「零几何位移」的决定相反 —— 理由不同：
   抽屉从边缘滑入本身就是它的语义（「从右边拉出来的一层」），且它贴边不居中，
   不会像居中弹窗那样让每一帧落在非整数像素上把 1px 边框糊掉。 */
```

### 库页弹窗（稿 .lb-dlg / .lb-dlg-wide）：520 宽、最高 692、头 16 2

```css
/* 库页弹窗（稿 .lb-dlg / .lb-dlg-wide）：520 宽、最高 692、头 16 20 10、正文 0 20 16、标题 15px/1.5 600。
   只作用于产物库那 5 个弹窗（Modal 的 className 透传），不动全局 .dialogCard 的 640 宽。

   2026-12-09 第三批（照稿 .sy-dialog）：壳整套换稿件值 —— 1px 描边、16 圆角、0 24 64 .28 阴影、裁剪溢出。
   **宽度冲突的根因是消费者同时挂了 `wide` 与 `dialogLibrary` 两个宽度规则**（见 LibraryActions 注释），
   修法是去掉 `wide`，让这里唯一的 520 生效；delete 420 / pull 460 是稿的两种窄壳，各给一个类。 */
```

### 弹窗尺寸（2026-09 放大）：旧值 380×480 在长内容（配置更改明细 / 分区构成）

```css
/* 弹窗尺寸（2026-09 放大）：旧值 380×480 在长内容（配置更改明细 / 分区构成）
     下可读性差 —— 内容被压成很窄的一列、且正文很早就开始内滚。
     现按宿主设置弹窗的可见范围（min(800px, 100vw-48px)）取整：宽 640、高 600
     （接近插件画布 564×720 的观感），并给长行留足横向余量。
     说明：Radix Portal 落在插件根节点内，而插件在宿主 800px 面板中，
     因此 vw/vh 基准约等于面板尺寸；乘以 0.95/0.92 后再减去宿主导航余量兜底。 */
```

### 通道区首屏骨架（client/sync/SyncChannelSkeleton.tsx）

```css
/* —— 通道区首屏骨架（client/sync/SyncChannelSkeleton.tsx）——
   形状由**真实容器类**给出（.card / .cardTitleRow / .statRow / .factGrid / .actionRowTop /
   .syncChannelBody / .sectionPickerRow / .snapshotPickerRow / .addChannelCard 原样复用），
   这里只补每个「文字 / 控件」占位块的宽高。高度取自真实元素的**行盒**：
   .section 的 line-height: 1.5 是数字（按各自 font-size 相乘）⇒ 11px 文本 16.5px、
   12px 文本 18px、12.5px 文本 18.75px；控件沿用 §3 的三档高度（--cm-h-md / 28px）
   与 .badge 的 19px。于是骨架卡与真实卡的每一行同高 —— 数据到货时页面不抖。 */
```

### 中性分类片（Chip，tech-debt #10 / 2026-11）

```css
/* —— 中性分类片（Chip，tech-debt #10 / 2026-11） ——
   职责划分：**Badge = 状态语义**（四态只由 src/ui/badge-tone.ts 的 BadgeKind 定义）；
   **Chip = 中性分类**（来源 / 形态 / 适配器 / 分区数 —— 没有轻重缓急，也不该有颜色）。
   此前这条是第二套徽章 .kindTag（16px / r-1 / weight 600），与 .badge（19px / pill / 500）
   并存 ⇒ 同屏两套「小片子」，用户读不出差别。现在两者盒模型逐字对齐，只有色调与职责不同：
   分类片用中性灰底 + 次级文字色，状态片用四态 color-mix 淡底（见上方 .badge[data-kind]）。 */
```

### 输入框只负责命中、键盘焦点与原生切换，视觉全交给同级轨道。

```css
/* 输入框只负责命中、键盘焦点与原生切换，视觉全交给同级轨道。

   选择器为什么带 .section .switchRoot 前缀：全局 .section input[type='checkbox']
   的特异度是 (0,2,1)，会把勾选框画成 16px 方块并 position: relative，直接压过单类
   选择器 (0,1,0) —— 后果是输入框退回文档流、把 label 撑宽 16px，禁用态还会露出
   半个半透明勾选框。这里用 (0,3,0) / (0,4,0) 把它逐项复位成「铺满 label 的透明
   命中层」，勾形 ::after 也跟着 input 一起不可见。 */
```

### 吃掉剩余高度：列表**永远占满**可用空间（哪怕只有一两行），底栏因此恒贴底；

```css
/* 吃掉剩余高度：列表**永远占满**可用空间（哪怕只有一两行），底栏因此恒贴底；
     否则行数少时底栏吊在半空，下面留一大片空洞（用户实测）。
     上面那条「工具栏/底栏 flex:none」的约定与本条是成对的：只有列表参与伸展。
     内容超出时由它自己滚动（overflow-y:auto + min-height:0），页面不整页滚。
     2026-12-09 还原（稿）：basis 必须写 0（1 1 auto 以内容高为基准，实测只吃掉剩余空间的
     一部分 —— 底栏因此比稿高 18px，页脚整条错位）。 */
```

### 2026-12-09 还原（library-page）：稿自带一套更深的语义色（--sy-*），宿主

```css
/* 2026-12-09 还原（library-page）：稿自带一套更深的语义色（--sy-*），宿主同角色 token 差得远
     （稿 muted #5b6068 / tag #4a4f57 / info #2a5d9e / ok #157a46 / warn #8f5406）。
     实测差 6–30 个通道值，逐像素比会整片偏色，所以给库页一组专属层。
     **ok / warn 两档随后被四态徽章复用**（2026-12-09 第二轮）：稿的徽章色就是 --sy-ok / --sy-warn，
     与宿主 #22c55e / #f59e0b 不同；只改徽章本体不动 --cm-ok（状态点 / 进度条仍走宿主档）。
     稿是视觉权威，取整回宿主档会让还原再次失真。 */
```

### 磁盘占用卡的固定高度：

```css
/* 磁盘占用卡的固定高度：
     取「标题 + 统计行 + 定位行 + 分区表 + 清理操作区」的高度。插件画布 564×720。
     **2026-10-03 由 300px 提到 420px**：真机反馈「列表高度太少，要滑很久」——
     分区行本身不长，但因为卡矮，一屏只看得到 5 行左右，而「维护与诊断」页在它上面
     只有本机概况卡，纵向余量足够。420px 下可视行数约 9 行，且清理按钮仍在卡内。
     见 §7 的 .diskUsageCard（为什么用固定高度而不是自适应）。 */
```

## CSS 注释归档（第四批：12-10 上限回补，2026-12-10）

### 同步设置对话框的行（2026-12-09 夜间批 · 稿 .sy-auto-row）。

```css
/* 同步设置对话框的行（2026-12-09 夜间批 · 稿 .sy-auto-row）。
   稿：flex / center / gap 10 / padding 0 / 13px，行间**无分隔线**，内容左起排（justify 缺省）。
   实现原来是 space-between + 8px gap + 0.5px 底线 —— 控件靠右是靠 space-between 实现的，
   所以改成 flex-start 时必须给 .settingsRowControl 补 margin-left:auto，否则控件会贴到标签右边。
   .settingsRow 只有 SyncSettingsDialog 一个消费方（同步页专属），不影响其它空间。 */
```

### 条目行徽章 18 → 19（2026-12-10 夜间批；稿 computed 实测，见 night

```css
/* —— 条目行徽章 18 → 19（2026-12-10 夜间批；稿 computed 实测，见 night-market-row78.md）——
   稿 `.mc-badge{height:19}`，实现基类 `.badge{height:18}` ⇒ meta 行 18（−1）。
   这条是**真实收益**：只改它，整槽位 18.75 → **17.71（−1.04pp）**。
   **同时证伪了「行高 79→78」这条路**：把 head 的 line-height 压到稿的 18.75 后，
   行高确实回到 78，但整槽位反而 **20.07（+1.32pp）**——head 内的字号 12.5 基线随之下移，
   字形错位大于省下那 1px。⇒ 行高差是**基线差的副产物**，不是可独立消除的项。
   作用域：只收在 `.marketItem` 内（卡头也有 badge，涨 1px 会把整张列表下移 1px，实测 +0.81）。 */
```

### 条目行 79 → 78（2026-12-10 夜间批；稿 computed 实测，规格见 night

```css
/* —— 条目行 79 → 78（2026-12-10 夜间批；稿 computed 实测，规格见 night-market-row78.md）——
   稿的纵向栈：head 19 + mt2 + desc 18 + mt4 + meta 19 = **62** ⇒ item 62 + pad16 = **78**；
   实现是 head **21** + 2 + 18 + 4 + meta **18** = 63 ⇒ 79。
   **是 +2/−1 的组合差，不是单一值差**：
   ① 稿 .mc-item-name{font-size:12.5; line-height:18.75} + head{align-items:center}
      ⇒ head = max(18.75, badge 19) = 19；实现 head 继承根行高 21 ⇒ 21（+2）。
   ② 稿 .mc-badge{height:19}；实现基类 .badge{height:18} ⇒ meta 行 18（−1）。
   作用域只 .marketView：不动 .marketItemHead 基类（myconfigs 同用），
   也不动下方与 .myconfigsView 共用的那条 badge 声明。 */
```

### 卡头 chrome 145 → 156（2026-12-10 夜间批；稿 tree-probe 逐层

```css
/* —— 卡头 chrome 145 → 156（2026-12-10 夜间批；稿 tree-probe 逐层实测，见 night-market-chrome.md）——
   11px 落在**两层**，都不是 1px 级差：
   ① 筛选格 3 行每行矮 2px（搜索 28↔30、两块下拉各 28↔30）⇒ 106 vs 100（−6）；
   ② meta 行 24 vs 29：徽章 18↔19（−1）+ 底内距 6↔10（−4）⇒ −5。
   作用域只 .marketView：.selectTrigger 与 .badge 都是全站原语，不裸改。 */
```

### ══════════════════════════════════════════════════

```css
/* ═══════════════════════════════════════════════════════════════════════════
   T-04「配置市场」/ T-05「市场·我的配置」—— 视觉稿（.stitch-refactor）落地
   ---------------------------------------------------------------------------
   全部是本波两屏的自有类；共享原语（.primaryButton / .card / .badge /
   .selectTrigger / .conflictHead）不覆写全局值，需要收紧盒模型的都挂在自己的类上。
   ═══════════════════════════════════════════════════════════════════════════ */
```

### 同步空间弹窗壳（稿 `.sy-dialog`，7 屏）

```css
/* —— 同步空间弹窗壳（稿 `.sy-dialog`，7 屏）——
   520 宽 / 最高 740 / 1px 描边 .12 / 16 圆角 / 0 24 64 .28 阴影 / 裁剪。
   与 library 那批同构：**必须同时**去掉消费者的 `wide`（否则 .dialogWide 同特异度胜）
   并取消 `.dialogCard` 的 max-width 钳制（562 视口下会把 520 夹成 514）。
   正文**不切 grid** —— library 那批实测 grid 会把卡片压到不足内容高（见 §CSS 注释归档），
   同步弹窗里同样是成块的设置行，保留块级流 + 各自 margin。 */
```

### 市场空间作用域：条目徽章（2026-12-09 夜间批）

```css
/* —— 市场空间作用域：条目徽章（2026-12-09 夜间批）——
   稿 `.mc-badge`（market-chat-ui.css:66）是**药丸**：19 高 / pad 0 8 / r999 / 500 / 12px 行高 1.25。
   实现 `.badge` 是 18 / pad 0 6 / r5 / 400 / 行高 18 —— 所以**不是**压平，是把药丸参数对齐。
   `.badge` 基类不动（sync 用文字态、env 用 8 圆角，各在各的作用域里）。
   覆盖 market-browse 26 个徽章实例 + market-myconfigs 23 个。 */
```

### 四张卡等高、等宽（2026-12-09 组 E 修栅格）：

```css
/* 四张卡等高、等宽（2026-12-09 组 E 修栅格）：
   `.metricGrid` 用 `1fr` 两列，而 `1fr` 的隐含最小值是 `auto` —— 组 E 给说明行加了
   `white-space:nowrap` 后每张卡的 min-content 被撑大，栅格按内容分列，实测变成
   225/305 不等宽（环境夹具四档实测：现状 15.9% → minmax 14.5% → minmax+169 等高 **13.6%**）。
   所以列宽要显式 `minmax(0,1fr)`，行高钉 169px（稿实测卡高）。 */
```

### 状态带（band，2026-12-09 夜间批；值由环境夹具实测，见 `night-env-band

```css
/* 状态带（band，2026-12-09 夜间批；值由环境夹具实测，见 `night-env-band.md` §9.4）：
   稿 health 542×33 / attention 542×38 —— 高度由内容自然得到，**不写死**。
   描边取 tone 色 35%、底取 10%（ok）/ 8%（alert），字与圆点同色。
   ok 色就是 `--cm-lib-ok`（#157a46，与稿 rgb(21,122,70) 逐位相同）；
   alert 稿是 #ad2119，仓库没有等价 token，取 `--cm-error` 家族（差 1 档，见报告）。 */
```

### 分段条的下边距（2026-12-09 夜间批，环境夹具实测）：`.segGroup` 与 `.mod

```css
/* 分段条的下边距（2026-12-09 夜间批，环境夹具实测）：`.segGroup` 与 `.modeTabs` 共用
   `margin: 0 0 10px`，而环境页稿的块间距来自 `.ev-body` 的 `row-gap:12px` ——
   **间距被写了两遍**，整页因此比稿低 10px，350px 高的指标网格也跟着低 10px。
   环境夹具用 `.actionRow{height:28px}` 硬压验证过：bin 到完全相同的 7.94 / 12.80，
   证明那 10px 只有这一条来源。只在环境页根下清掉，.modeTabs 与其它空间不动。 */
```

### 导出页顶部内距（2026-12-10 夜间批）

```css
/* —— 导出页顶部内距（2026-12-10 夜间批）——
   稿 `hm-page { padding: 12px }`：内容从 y=12 起；实现的 `viewBody` 没有上下内距 ⇒ 整块比稿高 12px。
   实测 11.73 → **10.92%（−0.81pp）**。
   作用域用**页级类 `.exportPage`**（`ExportView` 根节点加的 1 个类）：`.viewBody` 是全站基类，
   直接给它加 padding 会波及所有页面。 */
```

### 导出页「分区构成」作用域（2026-12-09 夜间批；值取自稿 computed，见 `night

```css
/* —— 导出页「分区构成」作用域（2026-12-09 夜间批；值取自稿 computed，见 `night-export-breakdown.md` §4）——
   这一块占该屏差异的 77%（9.61pp / 12.46），而且**没有缺元素，全是值差**：
   行 `4px 0 → 6px 14px`、`grid → flex`、gap `10 → 12`、字号 `12 → 12.5` / 行高 `21 → 18.75`、
   行间边框方向反了；此外**稿是「名字系统栈 + 两个数字列等宽」，实现正好反了**。
   作用域用容器属性选择器（`[class*="compositionViewport"]` 已存在），不动任何基类。 */
```

### market browse 的七项纵向尺寸（2026-12-10；值逐条取自稿，规格见 `night

```css
/* —— market browse 的七项纵向尺寸（2026-12-10；值逐条取自稿，规格见 `night-market-list.md` / `c3944679`）——
   算式：44（页头）+ 10 + 30（分段条）+ 10 + 32（筛选行）+ 10 = **136**，与稿的卡顶边逐位吻合。
   只改前三条会停在 139（页头多 1、卡片 mt 多 2），所以五条必须一起。
   作用域：`.segGroup/.segItem/.modeTabs` 是设置弹窗与环境页共用的，**一律加 `.marketView` 前缀**；
   本批只覆盖 browse（myconfigs 根是 `myconfigsView`），有意为之。 */
```

### 推送预览卡的明细行（2026-12-09 夜间批，规格由同步页重构给）：

```css
/* 推送预览卡的明细行（2026-12-09 夜间批，规格由同步页重构给）：
   稿那 3 行是**圆角行卡**（实测 padding 7/12、gap 10、flex、center、border-top 1px、四角 16），
   实现是 `display:list-item` 的裸 li —— 肉眼可见的真差。
   `.reportList` 有 12+ 处调用 / 8 个模块、`.planScroll` 也共享，所以基类不动，
   靠 PushPreviewCard 根上新加的 `.pushPreviewCard` 做作用域。 */
```

### 回滚点加载骨架（2026-11-14）

```css
/* —— 回滚点加载骨架（2026-11-14）——
 * 骨架复用真实容器（.rollbackToolbar / .rollbackLedger / .rollbackSessions /
 * .rollbackLedgerMain / .rollbackGroup），只有占位条尺寸在此定义。
 * 旧骨架是三张 SkeletonList 卡（≈210px），真实卡只有一行工具栏（≈26px）+ 一行说明 ⇒
 * 卡片从 210 缩到 ~100，环境页整页往上跳（用户反馈「卡片大小与占位动画不符」）。 */
```

### 「查看」= **路径那一格本身**（2026-10-12 用户要求：移除尾部独立按钮，点文件名直接跳

```css
/* 「查看」= **路径那一格本身**（2026-10-12 用户要求：移除尾部独立按钮，点文件名直接跳转）。
   为什么按钮不是整行：整行做热区会把右侧 `+N −M` 也变成可点区域，鼠标停在统计上像是要点它；
   这里只有名字/目录可点。
   无障碍：它是真 `<button>`（留在 tab 序里、Enter/Space 可触发），去掉了默认边框与内边距，
   只在悬停/聚焦时把文字换成强调色 —— 一眼看出这行能点，又不喧宾夺主。 */
```

### 动作行的显现语义（宿主 MessageIconActions 同一条规则）：

```css
/* 动作行的显现语义（宿主 MessageIconActions 同一条规则）：
   在支持 hover 的设备上，**后面还有用户/steering 消息**的那几条默认把动作行藏起来（opacity 0），
   指针进入或键盘焦点落到这一行时显现；最后一条用户消息的动作行则常亮。
   用宿主自己的 `data-chat-flow-kind` 祖先属性表达「后面还有一条」——本节点就渲染在那个行的内部，
   所以这条选择器与宿主对自家 .actions 用的是同一套结构（绝不自己数 DOM 节点）。 */
```

### 文件卡：与宿主 .fileCard **逐值同式**（2026-10-17「完全一致」）

```css
/* 文件卡：与宿主 .fileCard **逐值同式**（2026-10-17「完全一致」）——
   宿主 = flex:0 0 240px + width:240px + min-height:64px + padding:8px 12px + gap:10px +
   radius `--dsw-radius-xl`(20px) + border .5px `--dsw-alias-border-l2` + 底 `--dsw-specific-input-major`；
   内部 = 28px 类型图标 + 右列（文件名 14px/500/22px、元信息 12px/15px）。
   类型图标**优先宿主的 FileTypeIcon**（帧内惰取）；拿不到才回落 .chatFileExt 扩展名徽标。 */
```

### 用户气泡：与宿主 .bubble **逐值同式**（background / border-radi

```css
/* 用户气泡：与宿主 .bubble **逐值同式**（background / border-radius / max-width / padding /
   white-space / word-break；字号与行高由 .chatEntryScope 的同名镜像给出）。
   2026-10-17（用户要求「完全一致」）：① 圆角改成宿主那一档 `--dsw-radius-xl`（= 20px，不是此前登记的
   8px 近似档）；② **去掉此前的 `display:flex; flex-direction:column; gap:6px`** —— 宿主那条气泡是**块**，
   正文与技能/引用 chip 在同一行内流；flex 列会把每个 chip 挤成独立一行（消息一带技能就明显变形）。 */
```

### 2026-10-17：与宿主的 MessageItem / MessageIconActions *

```css
/* —— 2026-10-17：与宿主的 MessageItem / MessageIconActions **逐值对齐**（用户要求「完全一致」）。
     取值全部从本机 app.asar 的 ui-chat 产物抽出（MessageItem：.userRow/.userStack/.bubble/
     .attachmentRow/.fileCard/.fileIcon/.fileContent/.fileName/.fileMeta/.referenceSummary；
     MessageIconActions：.actions/.timeStart/.action）。与上一条同一条纪律：**这些是「宿主活值的镜像」，
     不是我们的新 scale 档位**；凡 `--dsw-*` 只出现在本定义块里（三层单向依赖）。
     宿主 radius 档（ui-theme 抽出）：xs 4 / sm 8 / md 12 / lg 16 / **xl 20** —— 气泡与文件卡用的是 xl。 */
```

### 迁移历史加载骨架（2026-11-14）

```css
/* —— 迁移历史加载骨架（2026-11-14）——
 * 骨架**复用真实页的容器类**（.statRow / .historyTightCard / .historyControlRow /
 * .historyGroup / .historyRow / .historyMeta），这里只定义占位条的宽高。
 * 为什么这么做：旧骨架是独立的 SkeletonTable（3 列 5 行的表格盒），而真实页是
 * 「徽章行 + 两张单行控件卡 + 分组两行式行卡」—— 两套几何 ⇒ 数据到货时整页重排
 * （用户反馈「占位动画大小不对、加载后页面形变」）。容器类共用后几何不可能再漂移。 */
```

### 侧栏标签页（fill）的正文高度：**必须排在 .diffPane .diffScroll 之后**

```css
/* 侧栏标签页（fill）的正文高度：**必须排在 .diffPane .diffScroll 之后** —— 两者特异性都是 (0,2,0)，
   顺序决定胜负；写在前面时那条 min(80vh, 800px) 会把这里的 max-height 盖掉，
   侧栏比 800px / 80vh 高时差异区就停在那儿、不跟侧栏走（2026-10-15 用户：预览高度不随侧栏）。
   这里只留「宿主没给高度」的视口兜底：宿主定高时 flex:1 自己吃满，max-height 不参与（100vh 减标签条
   与面板内边距 ≈ 90px，与 .dialogCard 的 vh 口径同一风格）。 */
```

### 导出摘要徽章行（「已包含 n / 未包含 n / 不含密钥 / n 项已脱敏」）：

```css
/* 导出摘要徽章行（「已包含 n / 未包含 n / 不含密钥 / n 项已脱敏」）：
   徽章行是卡片的**直接子级**，而 `.reportView` 自身不带内边距（内边距由正文
   `.reportBody` 与页脚 `.reportFooter` 各自补），于是徽章胶囊贴着卡片左边框
   （inset 仅 1px，即边框本身；与 `.consultScroll` 评分维度行的已修点同因）。
   左右补 12px，与正文 / 页脚的左缘对齐；上下仍由 `.statRow` 自己的 margin 控制。
   只命中直接子级 —— 导入分支的徽章行在 `.reportBody` 之内，已有内边距，不得重复叠加。 */
```

### 决策页分组（T3，2026-11-28）

```css
/* —— 决策页分组（T3，2026-11-28）——
   为什么分组成块而不是给平铺列表加分隔线：一次导入几十条冲突时，用户真正要判断的是「这个
   分区整体怎么办」，而平铺流把分区信息压成一个 Chip，读一屏也建立不起分区边界。分组后组头
   = 分区名 + 计数 + 折叠开关；可执行面单独成组并固定最后（定序见 `src/ui/conflict-groups.ts`）。
   折叠体 padding 挂在内层 `.conflictGroupBody`：Collapse 的 0fr 收缩靠 `.collapseInner` 裁剪，
   padding 若落在 Collapse 元素上，收起态仍会留一条 12px 空带。 */
```

### 「子代理会话」/「附件」这类**组行**：chevron + 勾选框 + 标题，与单元行同构。

```css
/* 「子代理会话」/「附件」这类**组行**：chevron + 勾选框 + 标题，与单元行同构。
   （2026-11-21 用户实测两轮）第一版组行只有 chevron、没有勾选框，.pickerChildren 的 13px 推进
   抵不过父行勾选框的 16px + gap 6px，标题反而比父行**左移 25px**（实测 80px → 55px），
   看起来成了父级的兄弟行 —— 用户原话「看不出是对话的子集」；第二版补等宽占位后 +13px 合格，
   但用户要求组行**真的能勾选**，占位因此换成真勾选框（Checkbox 自带 16px + label 内 gap 6px，
   比占位版少 2px 行内 gap，padding-left 相应从 18px 收到 16px，实测仍差一层 13px）。 */
```

### 每列至少要装得下「分区名 + 计数 + 大小」三个字段（2026-11-01）：

```css
/* 每列至少要装得下「分区名 + 计数 + 大小」三个字段（2026-11-01）：
     原先 210px 的列在两列布局里只剩 ~107px 给名字，11px 等宽下只放得下 16 个字符 ——
     "Config Manager settings"、"Agent Instructions" 全被截成前半截，
     而右半边页面下方空着一大片（app-screens §4.2 的死空间）。
     260px 起跳后 540px 画布上刚好只排一列，名字完整、计数与大小仍共用同一条右边缘。 */
```

### 同步页渠道卡的标题（2026-12-09 夜间批 · 稿 .sy-card-title）：

```css
/* 同步页渠道卡的标题（2026-12-09 夜间批 · 稿 .sy-card-title）：
   同一个 .groupLabel 在别处是「分区小节标签」（11px/700/0.22em 灰），
   在渠道卡里却是**卡标题**（稿 15px/600/1.5/无字距/正文黑）。
   .cardTitleRow 只有同步页的 3 个卡在用（SyncChannelEntryCard / Skeleton / SyncV2Section），
   所以覆写挂在这个容器上，不动共享的 .groupLabel 本体。 */
```

### 列数跟内容走（2026-11-01）：原来写死 4 列，而事实行实际只有「上次同步 / 可同步分区」

```css
/* 列数跟内容走（2026-11-01）：原来写死 4 列，而事实行实际只有「上次同步 / 可同步分区」
     两项 —— 内容只占左边一半，右边是一列永远空着的轨道，整张卡被读成「右边还没加载完」。
     app-screens §4.2 把「grid 不适配数据造成的死空间」列为最常见的版面失败。
     auto-fit + 最小列宽让两格平分整行；只剩一格时（无 statusInfo）它独占整行也不会挤成窄条。
     远端 URL 那格仍是 gridColumn: 1 / -1，跨满全部自动列。 */
```

### D-01 事实网格的**外框**（2026-11-14 设计稿「带框卡格」）：

```css
/* D-01 事实网格的**外框**（2026-11-14 设计稿「带框卡格」）：
   .factGrid 被 4 个文件共用（备份位置 / 同步通道 / 同步总开关 / 工作目录），给它加描边会连带
   改掉那三张卡 —— 所以框只挂在 home 定时备份卡这一处，作为私有类与 .factGrid 并联使用
   （同一个元素两个类，不为一个边框新增包裹层）。
   前两格不再各自跨两列：外框定了边界之后，两格平分整行才是设计稿的比例。 */
```

### 2026-11-01 视觉 pass：去掉列表自带的 1px 外框与 bg-base 深底。

```css
/* 2026-11-01 视觉 pass：去掉列表自带的 1px 外框与 bg-base 深底。
     卡已经是 .card（一层 1px 外框 + 表面色），列表再套一层 = 双圈边框；
     而 bg-base 比卡片表面深一档，8 行记录下方的空余区被读成「表格还没加载完」
     （app-screens §4.2：卡内 >40px 的空带读作未完成）。现在列表直接坐在卡片表面上，
     只有行分隔线划分行。滚动条槽固定，避免滚动条出现时整行宽度跳一下。 */
```

### 首页最近活动卡：**恒吃满剩余高度**（2026-11-14 用户反馈「骨架只铺到页面一半，数据到货

```css
/* 首页最近活动卡：**恒吃满剩余高度**（2026-11-14 用户反馈「骨架只铺到页面一半，数据到货后
   卡片长高、整页往下推」）—— 骨架 / 空态 / 已加载三种状态同一个盒子，列表在内部滚动，
   卡片边界不动，页面因此不发生位移。
   为什么单开一个类而不是给 .activityCard 加 grow：那张类卡同时被 .diskUsageCard 复用
   （环境页磁盘占用卡是**固定高度**，语义相反），grow 会溢出它的高度契约。 */
```

### 放不下就**换行**，绝不隐藏：v1 的「隐藏滚动条 + 渐隐遮罩」已被真机判定为不可发现

```css
/* 放不下就**换行**，绝不隐藏：v1 的「隐藏滚动条 + 渐隐遮罩」已被真机判定为不可发现
     （导航条因此改成「更多 ▾」）。状态条只有 5 段，换行是最诚实的处理
     （2026-10-08 实测：英文 5 段 688px > 可用 530px，必然折行 —— 真机反馈「英文下该面板变形」）。
     折行时两行**必须有呼吸**：row-gap + 段内上下 padding；否则两行文字会被挤进 32px 的框里、
     第二行贴着下边框（原实现如此）。放得下时（单行）这两条都不生效，观感不变。 */
```

### 独占一行的分段/页签行：与上方说明文案分行，自身作为独立行块。

```css
/* 独占一行的分段/页签行：与上方说明文案分行，自身作为独立行块。
   （2026-09：同步页的「默认 / 高级」模式分段已移除 —— 分区恒为手动勾选；本类当前无调用点，
   保留为原语，供后续需要独占一行的分段控件使用。）
   注意：本类必须**自带分段控件外壳**（border/radius/padding/bg-base），
   否则 `.modeTab[data-active]` 的选中底色（layer-2）会与 Card 底色相同而「隐形」。 */
```

### 行列表（layout/RowList，2026-12-09）

```css
/* —— 行列表（layout/RowList，2026-12-09） ——
   与 .activityRow 的分工：那是首页活动表专用的四列 grid（72/96/描述/动作，列宽写死），
   只有两列的列表用它会左侧空一大片。这里是 flex 行：内容吃剩余宽度、动作贴右。
   行高由 padding 给（§5「密度按行高 + 内边距一起调，不单独缩字号」）：
   normal 8px 纵内边距 ≈ 36 行、compact 4px ≈ 28 行。 */
```

### 两栏（layout/TwoColumn，2026-12-09）

```css
/* —— 两栏（layout/TwoColumn，2026-12-09） ——
   环境页 / 同步页的骨架：左窄列（分区、通道）+ 右正文（当前项详情）。
   宽度只有三档，不接受像素值 —— 一旦允许传数字，每个调用点都会挑一个「看着合适」的宽度，
   两栏节奏立刻散掉（同字号 4 档、字重 4 档的纪律）。
   纵向 gap 分两档：侧栏 8（卡片之间）、正文 10（区块之间，与 .viewBody 一致）——
   正文那栏本身就是「一个页面」，不跟侧栏共用节奏。 */
```

### 日志行级别着色（设计稿 tp-rl[data-k]，2026-12-09）：词表来自 `src/ui

```css
/* 日志行级别着色（设计稿 tp-rl[data-k]，2026-12-09）：词表来自 `src/ui/runs-view.ts`
   的 `RunLogLineKind`，本文件只给 4 个**有语义**的级别上色。
   `skip` / `step` / 
ote` 刻意留空 —— 「跳过 / 正在做 / 普通输出」不需要第三种红绿，
   全部继承 .runsLogTail 的次级文字色；给它们上色会让一屏日志变成彩色噪声。
   注意词表里是 `err` 不是 `fail`（与设计稿同字，改词表要同步 runs-view 的单测）。 */
```

### 

```css
/* ------------------------------------------------------------------
   运行中心（task 面板的「进行中」视图，2026-09）
   为什么在这里：运行任务是**跨页面**的 —— 状态栏那句「N 个任务进行中」现在可点
   （.statusAction），task 面板的「进行中」是正文。二者共用同一入口语义，样式也共用一套。
   长列表纪律：日志尾部限高内滚（runsLogTail），禁止把面板撑成整页长条。
   ------------------------------------------------------------------ */
```

### 顶部锚定变体（<Modal placement="top">，2026-11-14 D-30 命令面

```css
/* 顶部锚定变体（<Modal placement="top">，2026-11-14 D-30 命令面板）：
   与默认的居中定位互斥 —— Modal 按 placement 二选一装配类名，所以这里**自带**整套定位与
   入场动画，不依赖 .dialogContentCenter 的属性（两者叠挂会争同一批属性）。
   顶距 80px：浮层贴画布上部、下方仍露出压暗的页面，读起来是「从顶部落下的一层面板」，
   而不是又一个居中弹窗。max-height 按顶距留出下沿余量，矮窗口也不会顶出视口。 */
```

### 一行式状态行（2026-11-04）

```css
/* —— 一行式状态行（2026-11-04）——
 * 「暂无恢复事项」这类**已知为空**的结论只需要一行字 + 一个状态点，不需要虚线空框：
 * 空框有 24px 上下内边距 + 边框，视觉上读作「这里本该有内容却没加载出来」，
 * 而且它会把下面的磁盘占用 / 会话体检 / 回滚点整块推到首屏之外。
 * 用 .empty 的空态（如列表没数据、需要引导）继续用 .empty；只表达状态时用本类。 */
```

### 徽章尺寸档（2026-12-09 第三批）：稿有 3 档，实现原来只有「中档」一档。

```css
/* 徽章尺寸档（2026-12-09 第三批）：稿有 3 档，实现原来只有「中档」一档。
   档位只改盒模型与数字对齐，颜色仍由 data-kind 决定 —— 所以是变体，不是新组件。
   - stat  ← 稿 .lb-stat（12/17、pad 1 7、r6、表格数字）：恢复计划统计、咨询统计、查看摘要
   - score ← 稿 .lb-dim-score（12.5、pad 0 6、r4、表格数字）：咨询维度分
   中档（12/18、pad 0 6、r5）= 稿 .lb-badge，已对齐，不动。 */
```

### 产物库（UI v2 §6）

```css
/* —— 产物库（UI v2 §6）——
   一张混合平铺列表：四源共用一个行结构，动作由 capabilities 分派。
   三层必须分离（DESIGN.md「可点列表行 + 行内按钮」通则）：
   整行只响应鼠标点击展开、**不加 role/tabIndex**；展开按钮是键盘与读屏的唯一入口；
   行内动作全部 stopPropagation，否则会出现「想展开却删了」。 */
```

### 自定义下拉（common/Select.tsx）

```css
/* —— 自定义下拉（common/Select.tsx） ——
   为什么不是原生 <select>：`appearance: none` 只改触发器，**展开后的弹层仍是系统控件**
   （深色主题下是亮底系统菜单），且它吃不到 --dsw-* token（§3 硬约束）。
   这里全部自绘：触发器复刻 .input 的盒模型（28px / 6px 圆角 / input-major 底 / border-l2 描边），
   弹层用 layer-2 底 + 阴影，选中项对勾 + 主色、高亮项走 hover 底。 */
```

### 底色 = **面板色**（`--cm-surface-2` = `--dsw-alias-bg-la

```css
/* 底色 = **面板色**（`--cm-surface-2` = `--dsw-alias-bg-layer-2`），与 `.shellNav` 同一条坑：
   暗色下 layer-1 = #232324 而宿主设置面板 = #2c2c2e，铺 layer-1 会让整块内容区比周围深一档
   （2026-11-28 用户反馈「很多页面有更深的背景色」）。卡片与面板同色、靠 `border-l1` 分界，
   与宿主原生 `settings-card-fill`（= layer-2）+ 卡描边同口径。
   必须是**不透明**色：底下的页面不卸载（见 TaskShell 头注释），透明会露出下层页面。 */
```

### 折叠容器（common/Motion.tsx 的 Collapse）

```css
/* —— 折叠容器（common/Motion.tsx 的 Collapse）——
   展开/收起两端都要有高度动画：`height: auto` 不可插值，所以走 grid-template-rows
   0fr ⇄ 1fr，内层 overflow: hidden 裁剪。内容因此**始终挂载**（组件注释里有代价说明）。
   visibility 也参与过渡：展开时立即可见，收起时**延迟到高度动画结束**才隐藏 ——
   否则收起过程会看到内容先消失、空白再塌陷。 */
```

### 不得裁剪（不写 overflow: hidden）**：「更多 ▾」的弹层是它的后代（留在原地的 a

```css
/* **不得裁剪（不写 overflow: hidden）**：「更多 ▾」的弹层是它的后代（留在原地的 absolute，
     见 common/MoreMenu.tsx 契约①）—— 分隔条一裁剪，菜单就只剩分隔条下沿那一条，
     用户看到的是「点开『更多』什么都不显示」（2026-11-14 真机反馈，小视口下必现）。
     溢出兜底改由 .section 的 overflow: hidden 承担（画布右边界仍然兜得住宿主布局）；
     放不下的页签本来由 ui/nav-model.ts 移进「更多 ▾」，正常路径下这里不会溢出。 */
```

### 顶部导航条：左侧页签（圆角分段条），右侧图标动作

```css
/* —— 顶部导航条：左侧页签（圆角分段条），右侧图标动作 ——
   刻意**不铺背景色**：宿主设置面板底色随主题变化（暗色面板 = #2c2c2e，
   而 --dsw-alias-bg-base = #151517），铺底色会在导航条两侧形成一条比面板更暗的
   通栏色块（亮色下两者同为 #fff 才看不出来）。页签分组感由 .navStrip 自身的
   底色 + 描边承担，与底部 .statusBar 的「不铺底色」保持一致。 */
```

### 动效（3 档时长 + 2 条曲线；DESIGN.md §4「动效令牌统一」）

```css
/* 动效（3 档时长 + 2 条曲线；DESIGN.md §4「动效令牌统一」）
     **2026-10-12 补齐**：这五个令牌在 token 作用域从 .section/:root 迁到 body 的那一次改动里被丢掉了
     （全仓只剩 `var(--cm-motion-*)` 的引用、没有任何定义 ⇒ 每一条 `animation`/`transition-duration`
     都在 computed-value 阶段失效：声明被丢掉、动效一律退化成「瞬变」——弹窗入场、页面入场、
     折叠、通知全都静默不动）。定义回 body（与其余 --cm-* 同层，Portal 到 body 的弹窗才继承得到）。 */
```

### 焦点环 = 宿主全局 :focus-visible 规则的**同一枚 token**：

```css
/* 焦点环 = 宿主全局 :focus-visible 规则的**同一枚 token**：
     宿主在指针输入模态下把 --dsw-focus-ring-color 置为 transparent
     （html[data-input-modality=pointer] body :focus-visible:not(:read-write)），
     所以鼠标点击不画环、键盘导航才画 —— 与原生组件完全一致；
     老宿主没有该 token 时回落主色 2px 环，不会丢掉可见焦点（可访问性兜底）。 */
```

### 2026-10-17 修正：DSH 主题**没有** --dsw-alias-state-info-

```css
/* 2026-10-17 修正：DSH 主题**没有** --dsw-alias-state-info-primary 这个 token
     （已对 ui-theme 产物逐条核对：四态只有 business / success / warn / error / idle）。
     原来指向它 ⇒ 自定义属性「无效于计算值」⇒ 三处 var(--cm-info) 消费点（任务面板底色、
     状态点、行首色条）静默退化成 unset/currentColor。DSH 的 info 语义就是 business 主色
     （原生 Tag 的 info tone 用的也是 --dsw-alias-state-business-primary），故按同义别名接线。 */
```

## CSS 注释归档（第五批：≥3 行短块，2026-12-10）

### ── 行式设置页（D-39）：几段各自成 .settingsGroup，段头是 11px 小标题（右

```css
/* ── 行式设置页（D-39）：几段各自成 .settingsGroup，段头是 11px 小标题（右侧可挂开关或状态），
   段内每行是「左标签（+ⓘ） / 右控件」；行高 34、行间 0.5px 细线、最后一行无线。
   为什么是行式而不是卡内竖排：这一页有 8 个以上设置，竖排 .field（label 上、控件下）会占掉
   480px 以上，而且每行控件宽度不一；行式把右边界对齐成一条竖线，扫读成本低一半。 */
```

### 表单族（稿 `.sy-sec-row` / `.sy-check` / `.sy-sec-name`

```css
/* 表单族（稿 `.sy-sec-row` / `.sy-check` / `.sy-sec-name`）——只在 sync 弹窗里生效：
   弹窗走 Portal，不在 `.syncPage` 之内，所以作用域用 `.dialogSync`。
   `sectionOptionRow` / `categoryName` / 原生 checkbox 都是**全站共用**（export / market / import 也在用），
   因此一律不碰原语，只在这一层覆盖。 */
```

### 等宽路径：稿 `.sy-file` 是一条**自足**的文字样式（`400 12.5px/1.5` 

```css
/* 等宽路径：稿 `.sy-file` 是一条**自足**的文字样式（`400 12.5px/1.5` + 代码栈 + 单行省略），
   而实现 `.mono` 只给 font-family —— 字号/字重/行高/溢出都是从父容器继承来的，
   于是同一段路径在同步页里是 12px/600/21px 且不省略。在空间根下补成稿的形态。
   日志时间列 `.syncLogTime` 有自己的 11px 档（且已 nowrap），排除掉。 */
```

### 状态徽章：稿里同步页的徽章是**只着色、不铺底**（迹：稿侧 background 实测 trans

```css
/* 状态徽章：稿里同步页的徽章是**只着色、不铺底**（迹：稿侧 background 实测 transparent，
   只有 `.sy-tag-add` 这类「添加」标签才带 soft 底）。实现原语 `.badge` 是药丸
   （18 高 / padding 0 6 / r5 / data-kind 上色），21 个 tsx 共用，不能动本体 ——
   只在本空间根下压回文字态，四态颜色仍由 `.badge[data-kind]` 给。 */
```

### sync 空间作用域（2026-12-09 第三批，A 方案）

```css
/* —— sync 空间作用域（2026-12-09 第三批，A 方案）——
   稿的按钮/页头是**空间专属值**，与 library（按钮 26 高 / pad 0 9）、environment 不同，
   所以不升级原语，只在本空间根（`.syncPage`）下覆盖；原语保持各自的既有值。
   → DESIGN.md（sync 空间作用域） */
```

### 指标卡内排版（2026-12-09 组 E，环境夹具 `.ev-body` 口径实测最大一块 8.2

```css
/* 指标卡内排版（2026-12-09 组 E，环境夹具 `.ev-body` 口径实测最大一块 8.2pp）：
   卡外盒在两边逐像素相同（265×169 / gap 12 / 两列），差的是**文字密集区**——
   稿内距 14/16、值行高 27、说明行 20、进入行 18 + 不换行；实现是 8/12、行高随继承。
   四条都挂 `.envPage` 后代，不动基类（sync / market / library 都在用 .metricCard）。 */
```

### 行仍用网格（2026-12-10）：改成 flex + space-between 后，自由空间按每

```css
/* 行仍用网格（2026-12-10）：改成 flex + space-between 后，自由空间按每行自己的
   名字宽度均分 ⇒ 「21 项」落在 275px、「2075 项」落在 318px，一列数字左边缘参差。
   三列要么全对齐要么看着像手写清单；数字列定宽 76/64 装得下 en 的 "2075 items"
   与 "166.0 KB"，名字列 minmax(0,1fr) 吸收宽度差。 */
```

### 环境页空间作用域（2026-12-09 夜间批，`.envPage` 挂点由环境夹具 `caf33a

```css
/* —— 环境页空间作用域（2026-12-09 夜间批，`.envPage` 挂点由环境夹具 `caf33aa9` 加在根上）——
   稿 `.ev-shell` 与 `.viewBody` 的基线不同（13px/19.5 行高/左右 10 内距/gap 12/自滚），
   但 `.viewBody` 被 19 个 tsx 共用，所以只在环境页根下覆盖。
   清单与逐条命中数 → `audit/out/night-env.md` §十四。 */
```

### 数据口径块（未深度校验 / 被隐藏的正常会话 / 超上限 / 读不出条目 / 截断）：

```css
/* 数据口径块（未深度校验 / 被隐藏的正常会话 / 超上限 / 读不出条目 / 截断）：
   与上面的数字用一条分隔线分开 —— 它们是「这次统计覆盖了多少」，不是待办。
   2026-11-04：四条口径原先**竖排**（≈92px），把列表头挤出 620px 弹窗首屏；
   改成横向 wrap 后同样四条事实只占 1~2 行。 */
```

### 台账弹窗的左右分栏（2026-10-12 用户要求：左边选「拥有回滚点的对话」，右边看该对话自己的回

```css
/* 台账弹窗的左右分栏（2026-10-12 用户要求：左边选「拥有回滚点的对话」，右边看该对话自己的回滚点）。
   左侧固定宽、自身内滚（选中的对话恒在视野内）；右侧吃掉剩余宽度，列表再限高内滚 —— 两侧都不撑长弹窗。
   **高度锁死 340px**（2026-10-12 用户第二条反馈）：切换对话 / 选中一条只有一两个点的会话时，
   弹窗高度必须不变 —— 否则弹窗居中重排，视觉上就是「整个页面抖动」。 */
```

### 目录段在**悬停/聚焦**时也跟着变强调色（2026-10-12 用户反馈：只有基名变蓝、目录不变，

```css
/* 目录段在**悬停/聚焦**时也跟着变强调色（2026-10-12 用户反馈：只有基名变蓝、目录不变，
   看起来像「只有一半能点」）。整格都是同一个按钮 ⇒ 整格一起变色，
   但**静止态仍保持弱化**（这是「目录一眼可辨」的那半句答案，见上面的块注释）；
   :disabled 时不变色（忙态 / 还没有可写目标 —— 那时整行都点不了，不该给可点的暗示）。 */
```

### 动作行：宿主 MessageIconActions = .actions（height 28px+d

```css
/* 动作行：宿主 MessageIconActions = .actions（height 28px+delta / gap 8px）+ MessageItem 的
   .actions（margin-top:4px / margin-left:-6px，用负外边距把图标行与气泡右缘对齐）。
   ⚠️ 这块**不能**用 --cm-r-* / --cm-sp-* 的近似档：宿主写的是 calc(28px + --dsh-content-font-delta)，
   内容字号放大时图标行跟着长高，写死 28px 会在 21px 字号下比宿主矮 7px。 */
```

### 气泡列：限宽 —— 与宿主 .userStack 同一条公式（2026-10-17 修 issue 

```css
/* 气泡列：限宽 —— 与宿主 .userStack 同一条公式（2026-10-17 修 issue #93）。
   旧值是固定近似 min(620px, 82%)：字号调大后 620px 会明显早于宿主换行（宿主同宽度下按
   --dsh-chat-content-width * .702 算，默认 748 * .702 ≈ 525px）。兜底 748px = 宿主缺档时的同一取值。
   ⚠️ 变量定义在 ui-conversation 的聊天 body（.body / .embeddedBody）上，本节点恒在它之下。 */
```

### 只许长大、不许被压扁**（flex: 1 0 auto）。为什么 shrink 必须是 0：本页内容

```css
/* **只许长大、不许被压扁**（flex: 1 0 auto）。为什么 shrink 必须是 0：本页内容超出可用高度时，
     shrink:1 会让它被压到比内容矮，内容于是**视觉溢出**自己的盒子 —— 溢出的最后一行按钮正好盖住
     .viewBody 末尾那个 8px 呼吸区（::after），滚动到底时按钮就贴着底部状态栏（用户实测：市场页
     「上一步 / 下一步」与状态栏零间距）。shrink:0 时盒子始终包住内容，末尾呼吸区照常生效。 */
```

### 更新日志（ReleaseBody 结构化 Markdown 块 / ReleaseNotesDial

```css
/* —— 更新日志（ReleaseBody 结构化 Markdown 块 / ReleaseNotesDialog 卡片流） ——
   2026-11（tech-debt #11）：此前这些样式全写在组件的 style={{…}} 里（11 处裸 var(--dsw-*) +
   一排字面量 px），CSS 侧的 token/scale 守卫完全看不见。现在逐条迁到类，
   颜色只走 --cm-text-* / --cm-line-*，字号只走 --cm-fs-*，间距只取 9 档。 */
```

### 分析页「备份包含可执行文件」清单（T2）

```css
/* —— 分析页「备份包含可执行文件」清单（T2）——
   为什么整块限高内滚：实测 114 个条目的备份会把这一块撑成三屏，把下方的路径映射/密钥/冲突
   全挤到首屏之外。标题行本身承载那句安全说明，所以**折叠态**下用户仍然看得到
   「本插件不会执行它」——安全文案不允许只活在折叠体里（DESIGN §7 KEEP 类）。 */
```

### 行号列宽档位（ch = 等宽字符宽）：只占「实际最宽行号」需要的宽度，

```css
/* 行号列宽档位（ch = 等宽字符宽）：只占「实际最宽行号」需要的宽度，
   剩余空间全部给两侧代码列 —— 固定 4 等分会让行号吃掉一半宽度。
   每档另加 18px 呼吸：行号**右对齐**，所以多出来的宽度全落在「左缘那条 3px 语义色条」与数字之间 ——
   2026-10-14 用户实测：不加时两者只隔 9px，数字像贴在色条上（参考图里这段约 38px）。 */
```

### 差异正文的高度：**吃满可用高度**，不再套列表那条 380px 限高

```css
/* 差异正文的高度：**吃满可用高度**，不再套列表那条 380px 限高
   （2026-10-14 用户实测：22px 行高下一屏只看到 10 行 —— 380px 是给「清单」定的量级，
   差异视图是这一屏的主内容，尺寸本该随窗口走）。上限 800px 与市场审阅步内区同一档，
   防止超长内容把宿主面板撑长；内容比上限高时仍由自己内滚。 */
```

### 一键同步差异确认：单条待确认项（2026-10）

```css
/* —— 一键同步差异确认：单条待确认项（2026-10）——
   首行 = 勾选 + 类型 + 级别 + 描述，冲突的解决方式另起一行：此前整条挤在一个 flex 行里，
   描述被压成窄列、勾选框被撑高的冲突块顶到垂直居中（真机截图）。行间用分隔线替代间距，
   列表本身已有 .confirmScroll 的边框，避免盒中盒。 */
```

### 黑块溢出面板的根因：本仓库**没有**全局 `*{box-sizing:border-box}` 复

```css
/* 黑块溢出面板的根因：本仓库**没有**全局 `*{box-sizing:border-box}` 复位，而这块是
     width:100% + padding 4/8px + border 1px 的 content-box ⇒ 实际外框比父内容盒宽 18px，
     深色底块右缘冲出 .pathRow 约 7px（实测卡片 39..570 vs 内部块 51..577）。
     声明式修法：本块自己算 border-box（与 .input 的既有做法一致）。 */
```

### 计数列定宽（2026-11-01）：原来是 auto —— 每行按自己的内容算宽，

```css
/* 计数列定宽（2026-11-01）：原来是 auto —— 每行按自己的内容算宽，
     于是 "19 item(s)" 与 "941 item(s)" 的右边缘相差 20px，一列数字看起来
     像没对齐（app-screens §7.4：一列数字共用一条右边缘）。72px 容得下
     "941 items" 这种最长形态，zh 侧「941 项」更短。 */
```

### 与 .activityCard 成对：卡片吃掉剩余高度后，由本容器**填满卡片并自己内滚

```css
/* 与 .activityCard 成对：卡片吃掉剩余高度后，由本容器**填满卡片并自己内滚**
     （2026-11-14 用户要求「骨架与真实态都铺满整页、加载完成不位移」：
     原 460px 限高会让卡片比可用空间矮，页底空出一大片，数据到货时又长高）。
     scrollbar-gutter 保留：滚动条出现/消失时行宽不跳。 */
```

### 卡片固定高度（420px）下，除明细表外的子项一律不参与压缩（2026-11-01 实测）：

```css
/* 卡片固定高度（420px）下，除明细表外的子项一律不参与压缩（2026-11-01 实测）：
   内容一多（比如出现「有目录读不到」的提示行）时，flex 会按比例压扁每个子项，
   .cellMeta 被压到 4px、文字被 overflow:hidden 裁成半个字 —— 读起来像「这行坏了」。
   设计意图写在上面的注释②：只有明细表滚动，其余恒在视野内。 */
```

### 2026-11-01：与首页活动列表同一个毛病 —— 卡片已有外框，滚动区再套一层

```css
/* 2026-11-01：与首页活动列表同一个毛病 —— 卡片已有外框，滚动区再套一层
     border + radius 就是双圈；它的 bg-base 又比卡面深一档，整块读作「卡片里挖了个洞」
     （附带的边框线还让表头看起来像一条深色填充带，app-screens §7.2 明令无填充表头带）。
     卡内滚动区应当是透明的：卡片面连续，只有滚动条提示「内容还没完」。 */
```

### 绝不参与纵向收缩（2026-10-08 真机回归）：.viewBody 是 column flex 

```css
/* 绝不参与纵向收缩（2026-10-08 真机回归）：.viewBody 是 column flex 容器，子项默认 flex-shrink:1，
     面板内容一高，本状态条就被压回 min-height(32px)，折行的第二行于是溢出到工具栏底下被按钮盖住
     （改前的折行内容恰好 30px 能塞进 32px，所以只显拥挤不显裁切；加行距/内边距后立刻暴露）。
     状态条是页头行：必须按内容撑高，空间不够时由下方内容滚动，而不是把它压扁。 */
```

### 关闭退场：Radix Dialog 的 Presence 在 present=false 时**保持

```css
/* 关闭退场：Radix Dialog 的 Presence 在 present=false 时**保持节点挂载**并等动画结束
   （它读 computed animation-name 后监听 animationend），所以只要给 data-state='closed'
   一条动画，关闭就有淡出；不支持时退化为原来的瞬时关闭，功能不受影响。
   注意这些规则的特异性高于基础类，prefers-reduced-motion 块里必须**再点名一次**。 */
```

### 分隔线（.kvRow 的下边框）之后紧跟的操作行：补 8px 上间距。

```css
/* 分隔线（.kvRow 的下边框）之后紧跟的操作行：补 8px 上间距。
   此前 .actionRow 只有下外边距、.kvRow 没有下外边距 → 两者相邻时按钮紧贴分隔线
   （用户实测：档案页「运行状态」里那个「停止」按钮贴着上面的横线）。 */
```

### 产物详情的键值组容器（`library/ArtifactDetail.tsx`）：只是一列 `kvR

```css
/* 产物详情的键值组容器（`library/ArtifactDetail.tsx`）：只是一列 `kvRow`，没有自己的视觉。
   之前这个类在 TSX 里被引用、CSS 里不存在 —— `className={undefined}` 不报错也不渲染，
   表现是详情行紧贴在产物行下方、没有行距。`css-ref-guard` 的 ref-01 就是为这类缺口建的。 */
```

### 操作列内容优先完整展示：.tableFixed 给所有单元格都加了

```css
/* 操作列内容优先完整展示：.tableFixed 给所有单元格都加了
   `overflow:hidden; text-overflow:ellipsis`，列宽略紧时行内操作按钮后会被
   浏览器补一个「…」省略号（备份页两张表都出现过）。操作列是按钮组，
   宁可略微溢出也不截断，故这里单独放开省略号。 */
```

### 恢复页的空态行（P-05）：一句话结论落在**有边框的一行**里，而不是裸文字

```css
/* 恢复页的空态行（P-05）：一句话结论落在**有边框的一行**里，而不是裸文字 ——
   它下面紧跟磁盘/体检/回滚三张卡，裸文字会被读成「第一张卡的标题」，看不出这是一条状态。
   只做描边 + 内边距（不做 .empty 那种虚线大空框：那会把三张诊断卡推到首屏之外）。
   私有类，不覆写共享的 .statusLine 本体（它还被会话体检与回滚卡复用）。 */
```

### 区块标题（页面内二级标题）。

```css
/* 区块标题（页面内二级标题）。
   下外边距 = DESIGN §5「区块间距统一 10px」：标题块与紧随其后的面板/横幅在**嵌套容器**
   （卡片、面板小节）里此前是 0 间距（面板贴着标题吃进去）；页面主体内该外边距由
   .viewBody 的 gap 统一接管（见文末「页面主体区块间距」块，那里会把直接子元素的下外边距归零）。 */
```

### 控件成一行（弹窗表单：下拉/输入框旁的行容器）。

```css
/* 控件成一行（弹窗表单：下拉/输入框旁的行容器）。
   控件按自身收缩宽度（默认 flex: 0 1 auto，长内容可缩），间隙与其它区块行统一 10px。
   首个使用点：通道配置弹窗的 WebDAV 预设下拉。 */
```

### 同步分区弹窗里「分区勾选行 + 该分区专属参数」（历史会话的「最新 N 个」）的纵向容器。

```css
/* 同步分区弹窗里「分区勾选行 + 该分区专属参数」（历史会话的「最新 N 个」）的纵向容器。
   必须包在 Checkbox **之外**：Checkbox 内部是 <label> 元素，把输入控件放进 label 里会让
   「点输入框」也切换勾选状态。布局沿用 .groupItems 的纵向间距纪律。 */
```

### Skeleton（加载骨架；common/Skeleton.tsx）

```css
/* —— Skeleton（加载骨架；common/Skeleton.tsx）——
   场景：**整块内容的首次加载**（列表 / 表格 / 详情）。骨架先给出布局轮廓，数据到货时
   不会整页跳动；按钮内联的进行中态仍用 Spinner —— 那里没有轮廓可给，转圈才是对的反馈。
   着色只用「弱化文字色」的低透明 tint + 一条同色更亮的高光，不引入第二个色系。 */
```

### 静默自动保存的「已保存」回执（ChannelConfigDialog footer）

```css
/* —— 静默自动保存的「已保存」回执（ChannelConfigDialog footer） ——
   四通道共用的输入防抖自动保存成功后闪一次：入场 180ms 淡入 + 轻微上浮，2.4s 后由组件隐藏。
   本类**只管动画**，盒模型完全由里面的 .badge 提供（不在此重复字号/间距，避免第二套徽章）。 */
```

### 2026-12-09 还原（library-page 稿）：徽章是 18 高 / pad 0 6 /

```css
/* 2026-12-09 还原（library-page 稿）：徽章是 18 高 / pad 0 6 / r5 / 12px/18 的方角小标签，
   不是 19 高的药丸。稿在所有用到徽章的地方（当前基线、加密、来源档案）都是这一档，
   所以改原语本身，页面里不再各写一份。 */
```

### 指标卡（稿 .p-metric-card / -v / -line / -act）

```css
/* —— 指标卡（稿 .p-metric-card / -v / -line / -act）——
   健康段四个摘要入口：2 列栅格、12 间隔；主数值 18px/600；副行 12.5px、行高 1.5；去向链接贴内容不贴底。
   整卡可点 = 导航，卡内不执行任何动作（状态机在 RecoveryPanel 内部）。 */
```

### 部分选中（子树只勾了一部分）：与勾选同一套自绘管线，只把勾形换成一条粗横线。

```css
/* 部分选中（子树只勾了一部分）：与勾选同一套自绘管线，只把勾形换成一条粗横线。
   为什么不用灰色方块：灰色会被读成「禁用」，而这里是「可点的第三种状态」——
   背景仍是 brand 色，与勾选态同一强度，差别只在形（横线 vs 勾）。 */
```

### 分组标题：**只在空查询时出现**（按组浏览）；有查询时是相关度排序的平铺结果，

```css
/* 分组标题：**只在空查询时出现**（按组浏览）；有查询时是相关度排序的平铺结果，
   再插分组标题会打乱排序语义。
   **它必须一眼看出不是可选项**（历史反馈：用户把这些灰标题当成「灰掉了点不动的选项」）：
   所以比条目更小、更淡、不可选中，且每个非首组先起一条分隔线 —— 标题与条目不再同节奏排列。 */
```

### 限高内滚：与 planScroll / reportScroll / pickerList 同一条长

```css
/* 限高内滚：与 planScroll / reportScroll / pickerList 同一条长列表纪律。
   D-30：列表是浮层 Body（flex column）里唯一可伸缩的一段 —— 撑满输入条与底部提示之间，
   浮层高度由内容决定时它按 280px 上限收口；上下各留 8px，提示行吸底后不会贴住最后一行。 */
```

### D-30（2026-11-14 设计稿）：浮层顶部的**无框**输入条 —— 只留一条底边分隔线。

```css
/* D-30（2026-11-14 设计稿）：浮层顶部的**无框**输入条 —— 只留一条底边分隔线。
   原先是一个完整描边输入框（h32 + 1px 边框 + 圆角 + 输入底色），放进 420 宽的顶部浮层后
   读起来像「小浮层里又嵌了一个搜索框」；设计稿要的是「浮层本身就是一条搜索栏」。 */
```

### 行内主操作常态 ghost，悬停/展开才升 primary（稿 26 高、pad 0 9、12.5p

```css
/* 行内主操作常态 ghost，悬停/展开才升 primary（稿 26 高、pad 0 9、12.5px/1）。
   稿常态是 `color: var(--sy-muted)` + `border: 1px solid transparent`：平时**没有边框**，
   悬停/展开才升主色。上一版直接复用 ghostButton 原语，常态就带 --cm-line-3 描边和主文字色，
   9 行 × 5 个属性 = 45 行差异，全在这一条。 */
```

### 空态卡吃满剩余高度（2026-11-14 用户要求）：.libraryListState 已经「吃掉

```css
/* 空态卡吃满剩余高度（2026-11-14 用户要求）：.libraryListState 已经「吃掉剩余高度」，
   但子项 .empty 只有内容高（≈76px）居中 —— 余下的几百像素全空着，整页读成「这里坏了」。
   只在本页把空态拉满，**不改共享 .empty 本体**（它被 30+ 处当紧凑条用）。 */
```

### 2026-11-01 视觉 pass：滚动条槽固定 + 末行留 4px 呼吸。

```css
/* 2026-11-01 视觉 pass：滚动条槽固定 + 末行留 4px 呼吸。
     此前滚动条出现/消失会让整行宽度跳 5px，末行又紧贴底栏的 1px 横线，
     读起来像「这一行被界面切断了」。 */
```

### 只淡入 + 4px 轻位移，不缩放**：scale 会在动画期间改变弹层的可见尺寸，

```css
/* **只淡入 + 4px 轻位移，不缩放**：scale 会在动画期间改变弹层的可见尺寸，
     视觉上就是「一打开大小在缩放」（与 .dialogContentCenter 入场同一条教训，真机反馈）。
     与动画无关的信息一个字都不变（reduced-motion 下按下面的规则整体关掉动画）。 */
```

### 不要写 min-width:100% —— portal 后它相对 **.section** 解析（

```css
/* 不要写 min-width:100% —— portal 后它相对 **.section** 解析（实测弹层宽 521px），
     而组件的内联 minWidth 已是「触发器宽度」，那才是想要的。
     z-index 取 110：高于弹窗卡片(101)与遮罩(100)，低于通知层(120)。 */
```

### 满宽仅限**纵向**容器内的字段（.field 是 column flex，需要拉满）：

```css
/* 满宽仅限**纵向**容器内的字段（.field 是 column flex，需要拉满）：
   不可全局设 width:100% —— 那会让行内 flex 容器里的每个 select 各占一整行
   （市场页筛选、同步页快照下拉都曾被撑成整行）。 */
```

### 状态栏的细进度条：**恒为不定态** —— 本层只有「在跑 / 没跑」，真实百分比住在宿主

```css
/* 状态栏的细进度条：**恒为不定态** —— 本层只有「在跑 / 没跑」，真实百分比住在宿主
   /progress 的轮询结果里。编一个百分比或画成静止满格都是在撒谎（未知不显示 0 同理）。
   prefers-reduced-motion 下**刻意保留**：它承载「正在进行」这个状态本身。 */
```

### 流程任务层的侧滑面板（UI v2 §5.8）

```css
/* —— 流程任务层的侧滑面板（UI v2 §5.8）——
   覆盖 .shellContent（不是整个画布）：导航条 / 全局横幅 / 状态栏保持可见可点。
   定位必须用 absolute —— .shellContent 是 position: relative，inset: 0 自动贴合内容区；
   用 fixed 会相对**视口**解析（v1 抽屉的 100vw 补丁就是那么来的）。 */
```

### 包装层也是**纵向 flex 容器**，所以它同样要提供区块间距 —— 否则「同一子视图里的多个区块

```css
/* 包装层也是**纵向 flex 容器**，所以它同样要提供区块间距 —— 否则「同一子视图里的多个区块」
     （备份页 files：磁盘占用卡 → 备份文件卡）会紧贴在一起：这两张卡是不同的组件、各自有自己的
     .viewBody，兄弟关系发生在**这一层**，只有这里能给出间距（用户实测：两卡之间没有间距）。 */
```

### 视图切换入场（页内子视图 / 向导步骤）：调用方给**已有容器**加 key（key 变化 = Re

```css
/* 视图切换入场（页内子视图 / 向导步骤）：调用方给**已有容器**加 key（key 变化 = React
   重建节点 = 动画重放），刻意不新增包装层 —— 包装 div 会切断
   .shellMain/.pagePad/.viewBody 的纵向 flex 填充链（页面会不再撑满视口）。 */
```

### 列表数据到货入场（卡片列表 / 数据表）：前 4 项逐项递进 24ms，第 5 项起统一 96ms

```css
/* 列表数据到货入场（卡片列表 / 数据表）：前 4 项逐项递进 24ms，第 5 项起统一 96ms ——
   逐项递增会让长列表的尾巴拖很久，统一延迟既能读出「一条条出现」的节奏又不会拖尾。
   只在元素**创建**时播放：轮询刷新复用同一 DOM 节点，不会反复闪。 */
```

### 页面入场（首次打开设置 / 切页签）：opacity + 4px 上浮。

```css
/* 页面入场（首次打开设置 / 切页签）：opacity + 4px 上浮。
     React 侧以 key={panel} 重建本节点，因此每次换页重放一次；
     只动 opacity/transform 且**不写 forwards**，动画结束即回到基础样式（无残留 transform）。 */
```

### 宽度实测容器（`src/ui/nav-model.ts` 的输入就来自它）：

```css
/* 宽度实测容器（`src/ui/nav-model.ts` 的输入就来自它）：
   absolute + 移出视口，完全不参与布局，也不可点。
   里面必须放**与真实页签逐字节同构**的副本（同一批 class、同一段文案），
   否则量出来的宽度不是真实宽度 —— 布局判定就建立在假数据上。 */
```

### 页签：分段条内的圆角药丸，激活态 = 主色淡底 + 主色描边。

```css
/* 页签：分段条内的圆角药丸，激活态 = 主色淡底 + 主色描边。
   `.navMore`（「更多 ▾」）与它**共用下面全部四条规则** —— 它们同处一个分段条，必须长得一模一样；
   分成两套写必然会漂移。 */
```

### 按压回弹的弹簧曲线（2026-11-04）：**只有按压回弹用它**，别扩散到其它过渡。

```css
/* 按压回弹的弹簧曲线（2026-11-04）：**只有按压回弹用它**，别扩散到其它过渡。
     linear() 允许进度超过 1 —— 这是 CSS 里唯一能表达「过冲到目标之外再回来」的缓动形态
     （三次贝塞尔的过冲量只有行程的 ~10%，在 28px 按钮上不到 0.2px，肉眼无感）。
     峰值 1.58 = 落回时先到 102% 再回 100%。见 §3「按压回弹」。 */
```

### 描边的缓动也单独一支，**只给 checkStroke 用**（2026-11-04 实测三组进度）

```css
/* 描边的缓动也单独一支，**只给 checkStroke 用**（2026-11-04 实测三组进度）：
     `ease-out` 前 60ms 就画完 82%，看上去仍像"啪"地出现；`ease-in-out` 前 60ms 只画 6%，
     像先卡住再猛跳。这一支在 60/85/170/255ms 分别是 13%/23%/64%/91% —— 起笔立刻动、
     中段匀速、收笔收敛，才读得出是"画"出来的。 */
```

### 勾形描边的专用时长（2026-11-04 用户实测「没有动画、或者太快」）：

```css
/* 勾形描边的专用时长（2026-11-04 用户实测「没有动画、或者太快」）：
     180ms 的 base 放在 16px 方框上只是一闪，读不出「一路画过去」的行程；340ms 才看得见笔尖移动。
     **只给 checkStroke 用**，别扩散到其它过渡（其它动效的克制靠 fast/base/slow 三档）。 */
```

### 原生表面与交互态 token（2026-10-17 对齐原生）

```css
/* —— 原生表面与交互态 token（2026-10-17 对齐原生）——
     浮层表面（菜单/提示/通知/遮罩）与交互态（hover/active/danger/ghost-active）
     一律取 DSH 原生同源 token：原生把这些语义各自发布了独立 token，
     直用它们才能在主题/皮肤切换时与宿主同步，而不是自己 mix 一个近似色。 */
```

### 圆角 scale（5 档）—— 派生自原生 control-radius scale（--dsw-r

```css
/* 圆角 scale（5 档）—— 派生自原生 control-radius scale（--dsw-radius-*），按**角色**挑档：
     r-1 小标记（原生 radius-xs 4px）· r-2 紧凑控件（原生 radius-sm 8px，= 原生 .button.sm）·
     r-3 行/卡片/输入（原生 radius-md 12px，= 原生菜单项与设置页输入框）·
     r-surface 浮层表面（原生 radius-lg 16px，= 原生 MenuSurface）· r-pill 药丸。 */
```

### Toast 视口的定位上下文（见 §6 Overlays 的 .toastViewport）：

```css
/* Toast 视口的定位上下文（见 §6 Overlays 的 .toastViewport）：
     通知层必须留在插件自己的层叠上下文内（宿主 overlay z-index 1000），
     故用绝对定位贴合本根节点，而非 Portal 到 body。 */
```
