# DESIGN.md — DSH Config Manager Visual Design System

> **Single Source of Truth for UI / UX / Visual Style.**
> 结构遵循 `google-labs-code/design.md` 的 8 段式规范（确定性 YAML Token + 精炼设计原则），同时保留本仓作为 **DSH 宿主内嵌插件** 的运行时 `--dsw-*` → `--cm-*` 三层单向依赖约束。
> **按需查阅**：信息架构（IA）、文案脱敏闸门、布局行/动效实现细则及 32 条反模式完整判据见 [`docs/ui/ia-and-copy.md`](docs/ui/ia-and-copy.md)；模块级组件与页面细则见 [`docs/ui/`](docs/ui/README.md)；原生 token 取证与对比度核验见 [`docs/evidence/ui-design-system.md`](docs/evidence/ui-design-system.md)。

---

## Overview

本项目 UI 挂载于 DeepSeek Harness（DSH）GUI 的 **`settings.section`**（「备份与迁移」）内，是一个**高密度开发者工作台**（参考 Linear / Raycast / VS Code settings 的信息密度）。

- **画布约束**：设置弹窗 `800×800px`（`max-width: calc(100vw - 48px)`），扣除宿主侧栏 `188px` 与页边距后，插件内容区固定约 **`564 × 720px`**。
- **宿主自适应**：不拥有全局外壳、主题或字体栈，颜色与字体全部消费宿主 `--dsw-*` token（亮/暗主题与皮肤自适应）。
- **核心原则**：
  1. **Token 驱动，零硬编码**：颜色、字号、圆角、阴影、层级一律走语义 token 与 `color-mix()`。
  2. **薄壳渲染，逻辑下沉**：React 仅负责装配；渲染模型与状态判定收口在 `src/ui/` 纯函数（node 单测）。
  3. **状态即语义**：`ok / info / warn / error` 四态贯穿 `Badge`、`Banner`、`StatusDot`；中性分类一律走 `Chip`。
  4. **危险操作隔离**：删除/恢复恒用 `variant="danger"` 或 `data-danger` + `ConfirmDialog` 二次确认，行内用 `.rowDivider` 分隔。
  5. **开发者排版与无障碍**：路径/文件名/时间戳/命令一律等宽栈（`.mono`）+ `tabular-nums`；交互元素 `:focus-visible` 双环，图标按钮必须 `aria-label`。

---

## Colors

**三层单向依赖（不可逆）**：DSH 宿主 `--dsw-*` → 插件中间层 `--cm-*`（定义于 `body`）→ 组件规则。组件只允许消费 `--cm-*`；`--dsw-*` 状态色与主按钮填充只允许出现在 token 定义行；每个 `var(--dsw-*)` 必须带可读兜底值。

```yaml
colors:
  text:
    primary: "var(--dsw-alias-label-primary)"        # -> --cm-text-1
    secondary: "var(--dsw-alias-label-secondary)"    # -> --cm-text-2
    tertiary: "var(--dsw-alias-label-tertiary)"      # -> --cm-text-3
    on_accent: "var(--dsw-alias-label-primary-foreground)" # -> --cm-text-on-accent
  surface:
    layer_1: "var(--dsw-alias-bg-layer-1)"           # -> --cm-surface-1
    layer_2: "var(--dsw-alias-bg-layer-2)"           # -> --cm-surface-2 (宿主设置面板底色)
    hover: "var(--dsw-alias-interactive-bg-hover)"   # -> --cm-surface-hover / --cm-hover
    active: "var(--dsw-alias-interactive-bg-active)" # -> --cm-active
    hover_danger: "var(--dsw-alias-interactive-bg-hover-danger)" # -> --cm-hover-danger
    input_bg: "var(--dsw-specific-input-major)"      # -> --cm-input-bg
    chat_bubble: "var(--dsw-specific-bubble)"        # -> --cm-chat-bubble (fallback: color-mix 12%)
    skeleton: "var(--dsw-alias-bg-skeleton)"         # -> --cm-skeleton
  border:
    line_1: "var(--dsw-alias-border-l1)"             # -> --cm-line-1
    line_2: "var(--dsw-alias-border-l2)"             # -> --cm-line-2
  semantic:
    accent: "var(--dsw-alias-state-business-primary)" # -> --cm-accent
    accent_fill: "var(--dsw-alias-button-info-fill)"  # -> --cm-accent-fill
    accent_hover: "var(--dsw-alias-button-info-hover)" # -> --cm-accent-hover
    primary_fill: "var(--dsw-alias-button-primary-fill)" # -> --cm-primary-fill
    primary_hover: "var(--dsw-alias-button-primary-hover)" # -> --cm-primary-hover
    ok: "var(--dsw-alias-state-success-primary)"     # -> --cm-ok
    info: "var(--cm-accent)"                         # -> --cm-info (DSH 无 state-info-primary)
    warn: "var(--dsw-alias-state-warn-primary)"      # -> --cm-warn
    error: "var(--dsw-alias-state-error-primary)"    # -> --cm-error
    idle: "var(--dsw-alias-state-idle-primary)"      # -> --cm-idle
    brand: "var(--dsw-alias-brand-primary)"          # -> --cm-brand
  overlays:
    ghost_active_fill: "var(--dsw-alias-button-ghost-active-fill)"     # -> --cm-ghost-active-fill
    ghost_active_border: "var(--dsw-alias-button-ghost-active-border)" # -> --cm-ghost-active-border
    menu_surface: "var(--dsw-menu-surface-fill)"     # -> --cm-menu-surface
    menu_backdrop: "var(--dsw-menu-backdrop-filter)" # -> --cm-menu-backdrop
    menu_icon: "var(--dsw-alias-menu-icon)"          # -> --cm-menu-icon
    toast_bg: "var(--dsw-alias-toast-bg)"            # -> --cm-toast-bg
    toast_fg: "var(--dsw-alias-toast-label)"         # -> --cm-toast-fg
    warn_label: "var(--dsw-alias-state-warn-label)"  # -> --cm-warn-label
    mask: "var(--dsw-alias-bg-mask-1)"               # -> --cm-mask
    mask_blur: "var(--dsw-mask-blur)"                # -> --cm-mask-blur
```

- **Tint 配方**：统一使用 `color-mix(in srgb, var(--cm-*) <pct>%, transparent)`，禁止硬编码 Hex / RGB / RGBA。
- **自动化守卫**：`src/client/css-token-guard.test.ts`（同时禁止 TSX 内联样式中的硬编码色值、字号与间距）。

---

## Typography

字号、行高与字重全部收敛为固定档位（`font-variant-numeric: tabular-nums` 在 `.section` 全局启用）。

```yaml
typography:
  font_family:
    sans: "var(--dsw-font-family)"
    mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
  scale:
    meta:  { size: "11px",   token: "--dsw-font-xxxs-11-font-size", role: "徽章 / hint / 元数据 / 等宽值 / 日志" }
    table: { size: "12px",   token: "--dsw-font-xxs-12-font-size",  role: "数据表 / 密集列表 / 行内名称与值" }
    base:  { size: "12.5px", token: null,                           role: "正文 / 按钮 / 输入 / 标签（唯一刻意偏离原生 13px 的基准档）" }
    title: { size: "13px",   token: "--dsw-font-xs-13-font-size",   role: "页面与区块标题" }
  line_height:
    title: 1.25
    body: 1.5
    chat_bubble_exception: "calc(22px + var(--dsh-content-font-delta, 0px))" # .chatEntryScope 镜像宿主气泡
  weights:
    body: 400
    label: 500
    strong: 600
    heavy: 700 # 仅限 css-scale-guard.test.ts FONT_WEIGHT_HEAVY 白名单（10 处小字尺寸补偿）
```

- **自动化守卫**：`src/client/css-scale-guard.test.ts`（`font-size` 越界、非法字重、新增未登记 `heavy` 选择器即红灯）。
- **截断与文案规范**：单行省略、多行 `-webkit-line-clamp: 2`、中段省略（`midEllipsis`）及 `redact()` 脱敏规则见 [`docs/ui/ia-and-copy.md`](docs/ui/ia-and-copy.md)。

---

## Layout

高密度紧凑布局，容器统一供距（`.viewBody` `gap: 10px` + 直接子元素上下 margin 归零 + `::after` 8px 底部呼吸区）。

```yaml
layout:
  canvas:
    width: "564px"
    height: "720px"
    dialog_max: "800px"
    breakpoint_compact: "<900px"
  spacing_scale: [2, 4, 6, 8, 10, 12, 14, 16, 24] # px；区块间距统一 10px，页面 padding 16px，卡片 padding 12px
  control_heights:
    sm: "24px" # 紧凑按钮 / 顶栏页签
    md: "28px" # 标准按钮 / 输入框 / 选择框 / 图标按钮 / 状态栏
    lg: "32px" # 顶部页签条 / 状态条
  modal_sizes:
    sm: "420px"
    md: "640px"
    lg: "720px"
  z_index:
    raise: 1
    sticky: 2
    task: 90
    mask: 100
    modal: 101
    pop: 110
    toast: 120
```

- **边界说明**：`control_heights` 仅约束可点击控件；数据行高（30–44px）按内容与密度另行定义。布局偏移豁免须登记在 `css-scale-guard.test.ts`。
- **页面层约束**：页面组件仅允许布局属性（`css-layout-only-guard.test.ts`）；弹窗禁止调用点内联宽高，只走 `<Modal size="sm|md|lg">`（`modal-layout.test.ts`）。
- **IA 与布局行原语**：4 页签结构、Task/Modal 容器判据、`.actionRow*` 等行原语与响应式细节见 [`docs/ui/ia-and-copy.md`](docs/ui/ia-and-copy.md)。

---

## Elevation

浮层边缘由阴影内的发丝描边承担，不再额外叠加 `1px` 边框；动效统一收口在 `150–300ms`。

```yaml
elevation:
  shadows:
    soft: "var(--dsw-elevation-soft)"         # -> --cm-shadow-1 (Select / MoreMenu / 分段选中片 / Tooltip)
    prominent: "var(--dsw-elevation-prominent)" # -> --cm-shadow-2 (Modal / 菜单 / 通知)
  focus_ring:
    width: "var(--dsw-focus-ring-width)"      # -> --cm-focus-width
    color: "var(--dsw-focus-ring-color)"      # -> --cm-focus-color (指针模式下宿主置 transparent)
  motion:
    fast: "150ms"
    base: "180ms"
    slow: "300ms"
    draw: "340ms"                             # 仅限 checkbox 勾形描边
    easing:
      standard: "cubic-bezier(0.4, 0, 0.2, 1)"
      enter: "cubic-bezier(0.16, 1, 0.3, 1)"
      exit: "cubic-bezier(0.4, 0, 1, 1)"
      pulse: "cubic-bezier(0.4, 0, 0.6, 1)"
```

- **`prefers-reduced-motion: reduce`**：关闭装饰性入场、脉冲、骨架 shimmer 与按压缩放；保留旋转与不定态进度，防止用户误判卡死。细则见 [`docs/ui/ia-and-copy.md`](docs/ui/ia-and-copy.md)。

---

## Shapes

圆角派生自宿主原生 `control-radius` 体系，描边严格区分控件发丝线与容器外框。

```yaml
shapes:
  radius:
    r_1: "var(--dsw-radius-xs, 4px)"    # --cm-r-1: 小标记
    r_2: "var(--dsw-radius-sm, 8px)"    # --cm-r-2: 紧凑控件
    r_3: "var(--dsw-radius-md, 12px)"   # --cm-r-3: 行 / 卡片 / 输入框
    surface: "var(--dsw-radius-lg, 16px)" # --cm-r-surface: 菜单 / 弹窗 / 通知浮层
    pill: "999px"                       # --cm-r-pill: 徽章 / 分段 / 药丸按钮
  borders:
    control_and_divider: "0.5px"        # 控件 / 输入框(border-l4) / 按钮(border-l3) / 行分隔线
    card_and_table: "1px"               # 卡片与表格外框
```

- **激活态统一配方**：`--cm-ghost-active-fill` 底色 + `--cm-ghost-active-border` 内描边（页签、分段、下拉选中项共用）。

---

## Components

**准入铁律**：新组件先查名册、能扩展不新建，新建必须先登记再写代码。第三方视觉依赖仅限 `lucide-react`（经 `common/primitives/Icon.tsx` 封装）与 `morphicons`（仅 `ExpandChevron` / `CopyStateIcon`，须传 `reducedMotion="user"`）。

### 原语层（`common/primitives/ui.tsx`）

| 组件 | 用途 | 关键 Props |
|---|---|---|
| `Button` | 主/次/危险动作 | `variant`(primary\|ghost\|danger) `size`(sm\|md) `loading` `href` `newTab` `title` |
| `IconButton` | 纯图标动作（导航/工具条） | `icon` `label`(必填) `active` `danger` `title` |
| `FoldToggle` | 卡头折叠开关（配 `Collapse`） | `open` `controls` `onToggle` `expandLabel` `collapseLabel` |
| `StatusDot` | 状态点（行内/状态栏） | `kind`(idle\|ok\|info\|warn\|error) `pulse` |
| `Badge` / `Chip` | 状态徽章（四态）/ 中性分类标签（无色） | `Badge`: `kind` `title`；`Chip`: `title` |
| `Banner` | 说明横幅（四态，操作内嵌右侧） | `kind`(ok\|error\|info\|warn) |
| `Card` / `Empty` | 卡片容器 / 空状态占位 | `Card`: `className` `style`；`Empty`: `children` |
| `Spinner` | 加载转圈（内联/遮罩，不用于首屏） | `label` |
| `Field` / `SectionTitle` | 表单字段 / 区块标题行 | `Field`: `label` `hint` `tooltip`；`SectionTitle`: `title` `subtitle` `tooltip` `action` |
| `Checkbox` / `Switch` | 多选或执行前选项 / 设置型单一布尔 | `checked` `onChange` `label` `disabled` (`Checkbox`: `indeterminate`) |
| `Segmented` / `Stepper` | 页内子视图切换 / 向导只读步骤指示 | `Segmented`: `items` `active` `onChange` `ariaLabel`；`Stepper`: `steps` `ariaLabel` |

### 布局层与控件层（`common/layout/` & `common/controls/`）

| 分类 | 组件 | 用途 |
|---|---|---|
| 布局骨架 | `PageHeader` / `Toolbar` / `SectionCard` / `RowList` / `PageFooter` | 页面五件套（详见 [`docs/ui/primitives-and-shell.md`](docs/ui/primitives-and-shell.md)） |
| 通用控件 | `StatTile` / `StatTiles` / `KeyValueList` / `SearchInput` | 指标磁贴、键值清单、搜索框 |
| 共享模块 | `Select` / `Skeleton*` / `Collapse` / `ViewSwitch` / `Modal` / `ConfirmDialog` / `MoreMenu` / `ErrorBanner` / `ProgressBar` / `ReportView` / `DiffTable` / `CopyButton` / `ContentPicker` / `CommandPalette` / `RunsCenter` / `SectionComposition` | 专题细则见 [`docs/ui/`](docs/ui/README.md) |
| **裁决不建** | ~~`Table`~~ / ~~`Tooltip`~~ | 数据表直接复用 `.dataTable`；说明文字仅用原生 `title` 与常驻正文（禁止自绘气泡） |

---

## Do's and Don'ts

> 以下为高频核心红线；完整 32 条反模式判据与历史推导见 [`docs/ui/ia-and-copy.md`](docs/ui/ia-and-copy.md)。

- **Do — 走三层 Token 与标准 Scale**：颜色经 `--cm-*`，字号/间距/圆角/z-index 严格落在定义档位内（`css-token-guard.test.ts`、`css-scale-guard.test.ts`）。
- **Do — 首次加载用骨架，局部/按钮用 Spinner**：页面与弹窗首屏用 `Skeleton*`（禁止加「加载中…」可见文案，`skeleton-guard.test.ts`）；按钮加载传 `Button loading`。
- **Do — 展示宿主/分析文本前必过 `redact()`**：`PlanItem`、`ContentPicker`、报告与错误文本渲染前须脱敏，中段省略必须在 `redact()` 之后（`plan-text-redaction.test.ts`）。
- **Do — 保持状态与位置一致性**：弹窗取消按钮紧邻最右主操作之左；`Collapse` 收起不卸载 DOM；需保状态的容器禁止套 `ViewSwitch`。
- **Don't — 禁止硬编码视觉值与手写符号图标**：禁止十六进制颜色、裸 `z-index`、TSX 内联字号/边距及 Unicode 形状符号 `▸/▾/✕`（`icon-layer-guard.test.ts`）。
- **Don't — 禁止双框嵌套、卡内空洞与控件混高**：卡内滚动区去边框与底色；卡片高度随内容（消除 `>40px` 空带）；同排按钮/输入框同高。
- **Don't — 禁止隐式全局状态与冗余说明**：同步设置必须与通道卡同屏；按钮不加尾随 `…`；能删掉而不影响用户决策的说明文字一律删除或收进 `title`。
