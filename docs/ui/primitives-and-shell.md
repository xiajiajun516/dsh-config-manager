# 原语、第三方组件、通用数据展示与 Shell / Overlays

> 定位：UI 组件、交互模式与文案约束 ｜ 真源：src/client/ 与 DESIGN.md ｜ 最后核对：2026-12-27
>
> 全局设计系统、token 表与组件名册见仓库根 `DESIGN.md`。本文件收录通用原语、`lucide-react` / `morphicons` 约束、表格/报告块与 Shell / 弹层细则。

## Primitives（common/primitives/ui.tsx）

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
  拿不到语义的标签不要硬塞一个 tone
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
- `Select`（`common/primitives/Select.tsx`，2026-09 替换**全部**原生 `<select>`，15 处）：自绘下拉。
  为什么必须自绘：`appearance: none` 只改触发器，**展开后的弹层仍是系统控件**（深色主题下是亮底
  系统菜单），且吃不到 `--dsw-*` token（§3 硬约束）。触发器复刻 `.input` 盒模型，弹层走
  layer-2 + 阴影 + 120ms 入场，chevron 180° 旋转标示展开态。
  自绘要多扛三件事，缺一不可：① **键盘语义**（↑/↓ 跳过禁用项并环绕、Home/End、Enter/Space 提交、
  Esc 关闭且必须 `stopPropagation`——它可能位于 Radix 弹窗 / 侧滑面板内，冒泡会连带关掉外层）、
  ② **ARIA**（combobox + listbox + option，`aria-expanded`/`aria-activedescendant`/`aria-selected`/`aria-disabled`）、
  ③ **贴边翻转**（`data-align`：右侧剩余不足 260px 时改右对齐，否则弹层会被 `.section` 的 overflow 裁掉）。
  可测的索引推导（初始高亮/移动/首尾）在 `src/ui/select-model.ts`（node 单测）；组件只装配。
  选中项**不用右侧对勾**（用户要求移除），改为「主色加粗 + 选中底色」。
- `Spinner`（13px 转圈 + 可选文案）。**环是 SVG 几何**（两个 `<circle>`：底环 30% 对比度的完整圆
  - 25% 实色圆弧 `stroke-dasharray`，共用同一个 `@keyframes spin`）—— **不是**
  `border + border-radius: 50%`：13px 的盒子上 2px 边框占直径 15%，且只有 `border-top` 实色、
  其余三边仅 25% 不透明度，栅格化后视觉上只剩一条亮弧、形状读不出来（2026-09 用户实测反馈
  「加载的 icon 不是圆形」：像素测量显示形状**本来就是**近圆 20×19，问题在观感不在几何）。
  着色一律 **`currentColor`**（与 lucide 图标同一约定）：写死 `--dsw-alias-state-business-primary`
  会在**主色按钮**（蓝底）上变成蓝画蓝、图标「隐形」，用户只看到按钮莫名变宽（真机截图）。
  **无障碍**：独立 `Spinner`（无确定内容形状的等待）缺省渲染 `role="status"`（无可见 `label` 时可传 `ariaLabel`），加载完成后随条件渲染移除；嵌在已带 `aria-busy="true"` 的按钮内联位或紧凑状态栏时传 `decorative`（`aria-hidden="true"`，避免嵌套 live region）。
- `ProgressRing`（确定态圆形进度环，`common/primitives/ui.tsx`）与 **进度指示器三分口径**（`ProgressBar` / `SyncActivityBar` / `LibraryActions` / `SyncRestoreDialog`）：
  1. **剩余工作未知 → 不定态 `Spinner`**（按钮内联、状态栏、接口拉取等无总量场景）；
  2. **剩余工作已知且空间紧凑 → 确定态 `ProgressRing`**（与 `Spinner` 共用 24×24 SVG 网格、`r=9`，12 点钟起顺时针填充圆弧；显式挂 `role="progressbar"` + `aria-valuenow` / `aria-valuemin={0}` / `aria-valuemax={100}`，可见百分比与 `aria-valuenow` 取同一个 `clampProgressPercent()` 整数）；
  3. **有可读水平轨道空间 → 原生 HTML `<progress>` 线性条**（`ProgressBar` / `SyncActivityBar` / `LibraryActions`）：有百分比时传 `value={percent} max={100}`（与可见 `{percent}%` 同值），未知进度时省略 `value` 进入原生 `:indeterminate`（绝不编造百分比）。任何自定义进度填充（如 `ProgressFill`）也必须挂 `role="progressbar"` 与 `aria-valuenow`。

- `Skeleton` / `SkeletonList` / `SkeletonTable` / `SkeletonRows`（`common/feedback/Skeleton.tsx`）：**整块内容首次加载**
  的骨架占位（列表 / 表格 / 详情）。与 `Spinner` 的分工是**硬的**：**有布局轮廓可给 → 骨架**
  （首屏列表、数据表、详情正文、已知结构的卡片如同步页概览四格卡 / 定时备份卡）；**没有轮廓可给 → Spinner（带 `role="status"`）**（按钮内联的 `Button loading`、
  大分区读取遮罩 `.pickerOverlay`、轮询中的小区域）。加载中的区域（含 `Card`/`SectionCard` 的 `busy` 属性）标注 `aria-busy="true"`，数据到货后原位替换指示器并清除 `aria-busy`。骨架先给出「这里将出现什么」，
  数据到货时页面不跳变；转圈则只表达「正在进行」。无障碍：视觉块统一 `aria-hidden`，
  加载语义由外框的 `role="status"` + `aria-busy` + `aria-label` 承担，**骨架不渲染任何可见文案**
  （2026-11-04 用户第二条：「删除骨架屏的所有关于加载的描述，骨架屏只保留骨架」—— 色块下面那行
  「加载中…」与 Spinner 的措辞重复，且会在数据到达时消失；`label` 继续复用调用点已有的 `xxx.loading`
  键，但**只做无障碍名**，不再落成可见文本）。着色只用「弱化文字色」的低透明 tint + 一条同色高光，
  不引入第二个色系；**200ms 出现延迟**（`--cm-motion-skeleton-delay: 200ms` + `skeletonReveal` opacity 渐显，保留几何同时避免 <200ms 加载闪屏）；**扫光放进 `.skeletonBar::after` 走 GPU 合成 `transform: translateX`** + `contain: layout style paint`（不再逐帧重绘 `background-position`，避免大量占位条拖慢滚动）；`prefers-reduced-motion: reduce` 下关掉动画与 `::after` 退化为静态占位块（§15）。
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

- `Collapse` / `ViewSwitch`（`common/primitives/Motion.tsx`）：**内容出现/消失**的两个动效原语。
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

- `FoldToggle`（`common/primitives/ui.tsx`）：**卡头行尾的折叠开关**（图标按钮 + `ExpandChevron` 形变，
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

---

## 第三方原语（2026-09 Visual Polish 引入，按 `DEVELOPERS.md` 「第三方 UI 库准入」评估落地）

仅引入**无样式/行为级**原语，视觉仍 100% 走 `--dsw-*` token + 本文件规范，不引入第二套视觉体系：

- **图标 = lucide-react**（`common/primitives/Icon.tsx`）：取代散落文本符号图标（跨平台字形/基线漂移）。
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
- **图标形变 = morphicons**（`common/primitives/Icon.tsx` 的 `ExpandChevron` / `CopyStateIcon` + `common/primitives/morph-icons.ts`）：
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
  （导入预览页「包含可执行文件」清单，标题 + 计数留在 head 按钮、行体进 `Collapse`），以及 `FoldToggle`（`common/primitives/ui.tsx`；
  调用点 = 磁盘占用 / 会话体检 / 救援模式 / 工作区 + 会话回滚）。实测 θ 恒为 90°、lnSigma = 0。
  `RestorePlanView` 两处此前是**手写文本符号 ▸/▾**（§9 反模式 #9 的最后残留），已一并收归形变层。
  ② **复制 → 已复制**（2 处：`OverviewPanel` 的备份目录行与活动行，经 `common/primitives/CopyButton.tsx`）：
  空闲 copy ↔ 已复制 copy-check。

  **⚠ 复制对是特制几何，别「简化」它**：自然的 `copy`(2 条子路径) → `copy-check`(3 条) 是**拓扑不匹配** ——
  morphicons 只能把一条已有子路径复用给新对勾，实测那条要缩到 **0.20 倍**并转 **−159°**（`lnSigma = −1.62`、
  `res = 0.66`，对照 chevron 是 0/0），中途是一团乱线；整个 lucide「A + 对勾」家族同理（clipboard-check
  ×0.50、file-check ×0.72、square-check ×0.20，全部实测否决）。因此 `MORPH_ICONS.copy` 用的是
  `copy-check` 的结构 + 一个**退化的「隐藏对勾」**（绕 (8,15) 缩到 4%，落进矩形左边框的描边带里，
  被 round cap 的圆点吞掉 → 空闲态与 lucide `copy` 视觉一致）。拓扑 3↔3 后：矩形与后板 `lnSigma = 0`、
  `res = 0`（纹丝不动），对勾 `lnSigma = 3.22`、`res = 0`（纯生长、零旋转）。
  实测依据与三条断言见 `common/primitives/morph-icons.ts` 的 `HIDDEN_CHECK_D` 与 `morph-icons.test.ts`。

  **明确不适用（两类，别硬套）**：
  ① 无状态切换的语义图标（导航、删除、下载、信息…）—— 见上「纯亏」；
  ② `Spinner ↔ 图标` 的切换（`ExportView` 的「加载中 ↔ 预览」、`OverviewPanel` 的「备份中 ↔ 备份」）——
  MorphIcon 只做 **IconNode → IconNode** 的形变，跨组件（旋转环 ↔ 图形）不支持，且把环变成眼睛语义上也不对；
  这类用「条件渲染」+ 各自的静止态即可。

  新增一处形变的配方（两步 + 一步验证）：① 图标对若不在 `MORPH_ICONS` 里，先在 `common/primitives/morph-icons.ts` 登记
  （vanilla `lucide` 深路径 + `lucide-icons.d.ts` 补声明）；② 在 `common/primitives/Icon.tsx` 加一个**语义命名**的出口
  （如 `ExpandChevron`），不要在调用点裸传图标名 —— 语义出口才能让「为什么这里用形变」留在代码里；
  ③ 用 `morph-icons.test.ts` 的纯核心断言这对图标形变成立（能建出计划、端点落在两个图标上）。
  两条硬约定：`reducedMotion="user"`（morphicons 缺省 `"never"` = **无视**系统减弱动效设置，
  必须显式覆盖）、`spring={MORPH_SPRING}`（临界阻尼 ζ=1.0 **无过冲**，刚度 k=420 ≈ **1.6 倍速**；
  不用 morphicons 的 `smooth`（太慢）也不用 `snappy`（ζ=0.73 有回弹）；参数与理由见
  `common/primitives/morph-icons.ts`，由 `morph-icons.test.ts` 断言 ζ≈1 且 170 < k ≤ 700）。
  数据走 vanilla `lucide` 深路径（`lucide/dist/esm/icons/<name>.mjs`，导出的是 IconNode **数据**而非组件，
  因为 `MorphIcon` 只吃数据）；`lucide` 与 `lucide-react` **必须同版本**，否则静态/形变两套图形
  （`morph-icons.test.ts` 断言相等）；深路径类型同样由 `lucide-icons.d.ts` 兜底。
- **弹窗 = @radix-ui/react-dialog**（`common/primitives/Modal.tsx`）：统一原先两套弹窗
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
  推送结果 / 拉取差异 / 一键同步确认 —— 实测为同级独立弹窗而非嵌套，逐个迁为 `<Modal>`；通道配置弹窗的
  刷新快照按钮 `🔄` 亦改 Lucide `RefreshIcon`）。
  **尺寸只走 `<Modal size>` 三档（2026-12-11）**：`sm` 420（确认框 / 单列选择 / 命令面板，`ConfirmDialog` 固定此档）·
  `md` 640（缺省）· `lg` 720（计划预览 / 差异 / 分区勾选），由 `.dialogCard[data-size]` 承载；高度只由卡片
  `max-height`（md/lg 680、sm 480）收口，正文 flex 填满。调用点**不得**再写内联宽高（旧 `cardStyle` 已删、
  `Modal.Body` 不写 `maxHeight`），守卫见 `src/client/common/primitives/modal-layout.test.ts`。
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

---

## 通用数据展示（表格 / KV / 报告 / Stepper / 进度条）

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
  `export/SectionComposition.tsx`，总览卡的「分区构成」与**导出页的「本次将导出」数据块**共用；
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
- **Stepper**：紧凑圆点 17px + 连接线，只读指示器。
- **进度条**：`.progressTrack` 5px + 确定宽度过渡 / `.progressIndeterminate`。

---

## Shell 与 Overlays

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
  - **`.shellNav` 不铺背景色**（与 `.statusBar` 一致）：页面根 `.section` 透明（透出宿主 DSH
    设置面板底色），导航条透明即可与内容区连成一片。
  - **DS Bot 设置页宿主兼容**：DS Bot 的 `settings.section` 把插件放进
    `.bt-settings-scroll > .bt-dsh-section`（外层整页滚动、高度 auto），插件根 `.section` 的
    `height:100%` 会退化成 auto。`shell.css` 用只匹配 `#dsh-config-manager-root` 的 `:has`
    规则把外层滚动交给插件的 `.shellMain`，使列表内滚与底部状态栏在 DS Bot 中同样成立；
    DSH 原生设置壳没有这些 class，规则不命中。
  - **插件背景跟随宿主（2026-12-16 起）**：`871b5116` 曾让 `.section` 显式铺
    `--cm-bg-base`（`#151517`）并把 `--cm-surface-2` 改成 `bg-base`，导致插件比宿主设置面板
    暗一档。现 `.section` 不铺背景，直接透出宿主面板底色；
    `--cm-surface-2` 恢复为 `--dsw-alias-bg-layer-2`（兜底 `--dsw-alias-bg-base`），
    卡片/表格与宿主表面同层、只靠 `border-l1` 分界。
    **`.taskPanel` 也不铺底色**（2026-12-17）：透明直接透出宿主背景（DSH / DS Bot 都一致）；
    底下的页面不卸载，所以任务打开（`[data-state='open']`）期间用
    `.shellContent:has(> .taskPanel[data-state='open']) > .shellMain { visibility: hidden }`
    把底页及**全部后代**一起藏起来（只藏不卸载，保留滚动与展开态；只藏 `.shellMain` 自身会被
    展开态 `.collapse[data-open]` 的 `visibility: visible` 覆盖而穿透）；关闭（`[data-state='closed']`）后底页立刻可见，
    并由 `.shellContent:has(> .taskPanel[data-state='closed']) > .shellMain` 复用 `pageEnterBackward`
    做 180ms 淡入回场（reduced-motion 下关掉）。
    **深色「井」不清除**：`.logScroll/.diffScroll/.reportScroll` 等 `bg-base` 滚动区是**卡内局部**，
    宿主自己也这么做（`TaskManagerPage` / `ToolRow` / `FilesBody`），与页面级表面是两件事。
- Dialog：`.dialogMask/.dialogCard([data-size=sm|lg])/.dialogHeaderRow/.dialogHeader/.dialogBody(.dialogBodyScroll)
  / .dialogFooter`，遮罩点击/Esc/取消三途径关闭，busy 禁闭，focus trap，焦点还原。
  标题 / 正文 / 底栏左右内边距同为 16px；确认框正文用 `.confirmStack`（说明与附加控件纵向 gap 10）。
  - **标题行缩进（UI-10）**：`.dialogHeader` 原本是**独立块级标题行**（自带 `padding: 14px 16px 0`），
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
  ③ **底下的页面保持挂载**：面板透明后，打开期间用 `visibility: hidden` 把 `.shellMain` 及其后代
     一起藏起来（不卸载；后代一起压住是因为 `.collapse[data-open]` 等会显式 `visibility: visible`），
     关闭即恢复；滚动位置、展开的那一行、已拉到的数据都还在，也不会透出下层内容。
  ④ **入场只做 24px 轻位移 + 淡入**（`.taskPanelIn`，180ms）：面板本身满宽（564px），
     「整幅滑入」要在 180ms 内扫过整屏，看着像闪一下。关闭走“内容互换”：`[data-state='closed']`
     立即 `visibility: hidden` + `pointer-events: none`，底页立刻占位并复用 `pageEnterBackward`
     以 180ms 淡入回场（与面板入场对称；reduced-motion 下关掉），面板不再播退场淡出
     （透明面板淡出会与底页叠字）。
  ④.1 **换视图不重挂外壳**：`TaskShell` 不按 `kind` 加 `key` —— 按 kind 重挂会「先卸载旧面板、
     再让新面板从 `opacity: 0` 入场」，两步之间露出的那一帧就是用户报告的闪烁。
     外壳只在「无面板 ⇄ 有面板」时挂载/卸载，`.taskPanelIn` 因此每次开面板只放一次；
     同一面板内的 kind 切换是**原地换内容**（头部、背景、层叠都不动）。
  关闭途径集中在容器里：`← 返回` 恒有；`escToClose` **只给只读视图** ——
  多阶段流程里可能有未保存的计划或已输入的密码，Esc 误退的代价太大。
  删抽屉的直接理由：① 它带遮罩却只占画布 71%（564px 里的 400px），遮罩之下那 164px 没有价值；
  ② 宽度绑的是**视口**而插件画布恒为 564px，同一个插件在不同窗口尺寸下是两副样子；
  ③ 运行中心与迁移历史都是数据表，400px 一直在挤。
- **MoreMenu**（`common/primitives/MoreMenu.tsx`）：导航条溢出的「更多 ▾」。四条实现契约**照抄 Select**
  （absolute 不 portal / Esc 必须 `stopPropagation` / mousedown 关闭外部点击 / 高亮移动走
  `ui/select-model.ts`）；差异只有语义：`aria-haspopup="menu"` + `role="menu"` +
  `role="menuitemradio"` + `aria-checked`。弹层样式与 Select **共用** `.selectMenu/.selectOption`
  （含 `[aria-checked='true']` 选中态），对齐量测共用 `common/primitives/floating-bounds.ts`
  —— 宿主设置弹窗恒比视口窄，按 window 宽度判断必然误判（弹层会被 `.section` 裁掉）。
- **CommandPalette**（`common/primitives/CommandPalette.tsx`）：`⌘/Ctrl+K`。命令表是**纯数据**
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
    `progressBarMode(view, active)`（纯函数，`src/client/common/feedback/progress-view.ts`）决定 ——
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
  - **自动同步轮在活动页的可见口径（2026-12-17）**：运行中的同步轮（含定时 / 远端轮询 / 本地改动
    触发的后台轮）一律显示，卡片带真实对象进度与阶段；终态只保留用户发起（手动 / 重试 / 启用触发）
    或真正有改动 / 失败的轮次 30 分钟，后台空转与跳过轮不占卡片。`/runs` 两种 scope 共用
    `isHiddenAutosyncRun` 一个判据，活动页与底部状态栏不得各自过滤。
  - **同步卡片的结果口径（2026-12-17）**：同步类 run 的卡片不显示由 `run.log` 解析出的
    `counts`（日志有 500 行上限，截断尾部不是全量结果）；真实结果只读宿主
    `result.syncOutcome`。有失败分区 / 已重试任务时宿主把 run 落为 `failed`，卡片徽章显示
    「失败」并在进度行下给出「失败分区：… · 未裁决冲突 N 条」；未读出冲突数时只写失败分区，
    不编造 0。成功轮仍为 `done`。
  - **每张卡片带相对时间**（`.runsCardTime`，右贴）：没有它，「正在跑」与「几小时前就结束的僵尸卡片」
    在界面上完全一样。保留期说明（`runs.retentionHint`）属可悬停类（机制怎么工作 + 省事提示），
    挂成列表头部摘要行的 `title`（`runsSummaryTitle`）；空列表「为什么什么都没有」的**常驻**解释由
    `<Empty>`（`runs.empty`）承担，不得一并塞进 `title`。
