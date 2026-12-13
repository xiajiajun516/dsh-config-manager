# UI / 设计系统 —— 证据与取证方法

> 规则（必须/绝不 + 判据）在 `AGENTS.md` §🎨 与 `DESIGN.md`（UI 唯一权威）；本文件只放「为什么」与可复现的取数方法。

## DSH 原生设计资源的取证方法（2026-10-17 对齐原生的取数口径）

DSH 桌面版把宿主前端整包放在 `<install>/resources/app.asar`。**asar 不是目录**，用下面的最小解析器即可读出任意文件
（头部 16 字节里第 12 字节起 4 字节是 JSON 目录长度），不需要装 `asar`：

```js
// .tmp/dshui-extract2.mjs（工作区临时脚本，勿入库）
const fd = fs.openSync('D:/Apps/DSH/resources/app.asar', 'r');
const head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0);
const n = head.readUInt32LE(12);                    // JSON 目录长度
const buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, 16);
const dir = JSON.parse(buf.toString('utf8'));       // { files: { ... } } 树
// 逐段下钻 files 拿 { offset, size }；文件内容从 (16 + n + offset) 开始读 size 字节
```

本次取到的三份「原生事实」：

| 产物 | 内容 | 用途 |
|---|---|---|
| `@deepseek-ai/dsh-client-ui-theme/lib/client.js` | **411 个 `--dsw-*` 定义**（`body` 亮色 / `body[data-ds-dark-theme]` 暗色）+ 全局 `:focus-visible` 规则 + 全局滚动条规则 + `@supports` 下的 `*` 级 `corner-shape: superellipse(1.5)` | 校验插件引用的每个 token 是否存在、是否随主题翻转 |
| `@deepseek-ai/dsh-client-ui-primitives/lib/*.module.css` | 原生组件的**真实规格**（Button 36/28px、Input 32-34px、Menu item、Tag tone、Tooltip、Modal、Toast、StateDot、SegmentedControl…） | 组件级「逐值对齐」的取值来源 |
| `@deepseek-ai/dsh-client-ui-primitives/lib/index.js` | 原生组件导出（`Tag`/`Pill`/`StateDot`/`Switch`/`Button`/`Tooltip`…） | 判断哪些组件可以直接复用（帧内惰取 + 回落） |

**核对 token 的存在性必须逐条比对，不能凭命名猜**。本次方法：从主题产物里抽取 `--[a-z-]+(?=\s*:)` 得定义集，
再从插件 CSS 抽取 `var(\((?:--dsw|--dsh)-…\)` 得引用集，做差。

## 坑：DSH **没有** `--dsw-alias-state-info-primary`

2026-10-17 用上面的差集发现：插件引用的 59 个 token 里，`--cm-info` 指向的 `--dsw-alias-state-info-primary`
**在 411 个原生定义里根本不存在**（原生状态色只有 business / success / warn / error / idle）。

后果不是「编译报错」，而是**静默失效**：自定义属性值无效 ⇒ 消费点（任务面板底色、状态点、行首色条）
在 computed-value 阶段整条声明作废，退化 `unset`/继承色 —— 用户看到的只是「这里没有蓝色」，没有任何报错，
typecheck / 构建 / 字号·间距守卫全绿。

判据与修法：

- **凡新增 `--cm-*` 定义行，都要能指出它引用的 `--dsw-*` 来自 411 个定义集里的哪一个**（差集为空才算通过）；
- 语义别名优先（本仓 `--cm-info` 接到 `--cm-accent`，因为原生 Tag 的 info tone 用的就是 business 主色）；
- 守卫 `css-token-guard.test.ts` 的受约束 token 表**不得**收录原生不存在的名字（本次已移除该条）。

## 已知的、刻意保留的偏离

| 项 | 原生 | 本插件 | 理由 |
|---|---|---|---|
| 正文字号 | 13px（`--dsw-font-xs-13`） | **12.5px** | 画布 564×720、高密度表格与清单需更密半档；例外逐条登记在 `css-scale-guard.test.ts` 的 `FONT_TOKEN_EXCEPTIONS` |
| 弹窗圆角 | `radius-panel` 28px | `radius-lg` 16px（= MenuSurface） | 本插件弹窗是**设置面板内**的嵌套弹层，28px 是顶层模态的档 |
| Tooltip 内边距/字号 | 3px 7px / 13px | 8px 10px / 12px | 这里装多行机制说明（1–3 段），原生一行短提示的内边距会挤成一团 |

## 视觉核验方法（无真机安装时的替代）

改 UI 但**不能重启 DSH / 不能重装档案**时（插件改动要重启才生效，而重启会杀掉当前会话），
用「编译产物 + 原生主题 CSS + 手写标记」在浏览器里做**取证级冒烟**：

1. `npm run build` 后从 `lib/client.js` 抽出内联的 `const css = "…"`（CSS Modules 已编译、类名带 hash）；
2. 从 asar 抽出主题 CSS（含 `data-ds-dark-theme` 那一支）；
3. 拼一个静态页：主题 CSS + 原生 `Tag.module.css` + 插件 CSS + 用**真实 hash 类名**写的代表性标记，
   分别以带/不带 `data-ds-dark-theme` 的 `body` 各渲染一次；
4. 用浏览器工具截图，肉眼核验两个主题下的按钮 / 徽章 / 横幅 / 状态点 / 表格 / 通知 / 弹窗 / 提示气泡。

**能证明什么**：token 链真的解析（不是 invalid 值）、两个主题都翻转、文字与底色对比度可读、控件盒模型正常。
**不能证明什么**：真实 React 树的分页交互、溢出行情、Portal/层叠顺序 —— 那些必须在真机上再看一遍。
`file://` 直开会报 `Navigating to local URL is not allowed`，需起一个本地 http 服务。

---

## 与 DSH 原生组件的对齐（2026-10-17）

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
| Tooltip 表面（`common/primitives/Tooltip.tsx`） | `--cm-tooltip-bg` / `--cm-tooltip-fg`（深色、两主题一致）、`radius-sm`（`--cm-r-2`）、`--cm-shadow-1`、`pointer-events: none`；仅用于简短、非交互的悬停/聚焦提示（`role="tooltip"` + `aria-describedby`），锚定触发器并支持 Escape / 点击外部 / 失焦关闭 |
| Popover 富内容浮层（`common/primitives/Popover.tsx`） | `--cm-menu-surface` + `--cm-menu-backdrop`、`radius-lg`（`--cm-r-surface`）、`--cm-shadow-2`；使用原生 HTML `popover="auto"` 属性 + `popoverTarget`，用于点击触发的富内容/含交互控件浮层，锚定触发器并支持 Escape（还焦）/ 点击外部 / 失焦关闭 |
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

---

## 2026-11 照稿重构新增类（`.stitch-refactor` 设计稿落地）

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
