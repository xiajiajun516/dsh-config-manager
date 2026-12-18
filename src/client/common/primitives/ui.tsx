/**
 * Config Manager 基础 UI 原语 —— Workbench Design System（2026-09 Full UI Rebuild）。
 * 全部走 DSH Design System 的 --dsw-* token，不另造视觉体系；类名来自
 * config-manager.module.css，无业务逻辑。
 *
 * 本文件是重建后的原语层：在既有 API（Button/Badge/Banner/Card/Spinner/Field/
 * SectionTitle/Empty/Checkbox/Stepper）完全兼容的前提下，新增：
 *   - Button size（'sm' 密集场景）
 *   - IconButton（导航/工具栏图标动作）
 *   - StatusDot（状态栏/行内状态点）
 *   - Segmented（页内子视图分段切换）
 */
import { useEffect, useRef } from 'react'
import type { ChangeEvent, CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from 'react'
import { ExpandChevron } from './Icon.tsx'
import { Tooltip } from './Tooltip.tsx'
import { badgeTone, type BadgeKind } from '../../../ui/badge-tone.ts'
import { hostTag } from './host-primitives.ts'
import { clampProgressPercent } from '../feedback/progress-view.ts'
import { stepperActiveIndex, stepperKeyTarget, stepperProgressRatio, stepperTransitionPlan } from './stepper-timeline.ts'
import css from '../../config-manager.module.css'

/* ---------------- Button ---------------- */

export type ButtonVariant = 'primary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md'

export interface ButtonProps {
  variant?: ButtonVariant
  /** 尺寸：sm = 表格行内/密集工具栏（24px）；md = 常规（28px，缺省） */
  size?: ButtonSize
  disabled?: boolean
  /** 进行中态：自动 disabled + aria-busy + **自动前置加载图标**（children 只给普通文案） */
  loading?: boolean
  onClick?: () => void
  children: ReactNode
  title?: string
  className?: string
  /** 外链 URL：存在时渲染 <a>（新窗口 + noreferrer，防 tabnabbing），否则渲染 <button> */
  href?: string
  /** 是否新窗口打开（仅 href 存在时生效；默认 true） */
  newTab?: boolean
}

/**
 * 统一按钮（primary=主操作 / ghost=次操作 / danger=危险操作）。
 * 带 href 时渲染同款按钮类的外链 <a>；loading=true 时自动禁用并标注 aria-busy。
 */
export function Button({ variant = 'ghost', size, disabled, loading = false, onClick, children, title, className, href, newTab = true }: ButtonProps) {
  const cls =
    variant === 'primary' ? css.primaryButton
      : variant === 'danger' ? css.dangerButton
        : css.ghostButton
  const effectiveDisabled = disabled === true || loading
  const sizeProps = size === 'sm' ? { 'data-size': 'sm' as const } : {}
  /**
   * 进行中态一律**自动**带加载图标（调用方只管文案，不必手写 <Spinner/>）。
   *
   * 为什么由原语负责：此前「有没有转圈」取决于每个调用点是否记得写 <Spinner/>，
   * 漏写的地方（任务中心的终止/确认、灾备页的撤销/重做…）只把文案换掉却没有任何进行中
   * 反馈，用户看到的是「按钮状态怪怪的」。图标走 Spinner 的 currentColor —— 主色按钮上
   * 的蓝色转圈压在蓝色底上等于看不见（本仓库实测过）。
   */
  const content = loading ? (<><Spinner decorative />{children}</>) : children
  if (href !== undefined) {
    return (
      <a
        className={className !== undefined ? `${cls} ${className}` : cls}
        href={href}
        target={newTab ? '_blank' : undefined}
        rel={newTab ? 'noreferrer' : undefined}
        title={title}
        aria-busy={loading || undefined}
        onClick={onClick}
        // 按钮类无 text-decoration 规则，<a> 默认下划线破坏按钮外观
        style={{ textDecoration: 'none' }}
        // 按压回弹的选择器是 `button, [data-pressable]`：外链按钮渲染成 <a>，靠这个属性进同一套
        // :active 缩放（正文里的行内 <a> 不加，否则报告/聊天里的链接点一下整行都抖）。
        data-pressable=""
        {...sizeProps}
      >
        {content}
      </a>
    )
  }
  return (
    <button
      type="button"
      className={className !== undefined ? `${cls} ${className}` : cls}
      disabled={effectiveDisabled}
      title={title}
      aria-busy={loading || undefined}
      onClick={onClick}
      {...sizeProps}
    >
      {content}
    </button>
  )
}

/* ---------------- IconButton ---------------- */

export interface IconButtonProps {
  /** 图标/符号（文本符号；aria-label 必填描述用途） */
  icon: ReactNode
  /** 无障碍名称（必填：图标按钮没有可见文本） */
  label: string
  onClick?: () => void
  disabled?: boolean
  /** 高亮态（如侧滑面板打开时对应按钮 active） */
  active?: boolean
  /** 危险语义（红色；用于行内删除等破坏性动作的视觉隔离） */
  danger?: boolean
  title?: string
}

/** 图标按钮（导航条/工具栏图标动作；26px 触达区）。 */
export function IconButton({ icon, label, onClick, disabled, active, danger, title }: IconButtonProps) {
  return (
    <Tooltip content={title ?? label}>
      {(tip) => (
        <button
          {...tip}
          type="button"
          className={css.iconBtn}
          aria-label={label}
          data-active={active === true ? '' : undefined}
          data-danger={danger === true ? '' : undefined}
          disabled={disabled === true}
          onClick={onClick}
        >
          {icon}
        </button>
      )}
    </Tooltip>
  )
}

/* ---------------- FoldToggle ---------------- */

export interface FoldToggleProps {
  /** 展开态（同时决定 aria-expanded 与 chevron 朝向） */
  open: boolean
  /** 折叠体 id（aria-controls）。折叠体必须始终存在 —— 见 common/Motion.tsx 的 Collapse */
  controls: string
  onToggle: () => void
  /** 可访问名（展开 / 收起两个方向各一份，调用方给已翻译文案） */
  expandLabel: string
  collapseLabel: string
}

/**
 * 卡头行尾的折叠开关（图标按钮 + chevron 形变）。
 *
 * 形态与 ContentPicker 的分区行、同步页的通道卡**完全一致**：原生 button + aria-expanded +
 * aria-controls，图标走 ExpandChevron 形变（折叠展开是它的合法用途，见 DESIGN.md §6）。
 * 折叠体由调用方用 Collapse 包住 —— 本原语只管开关，不管内容。
 */
export function FoldToggle({ open, controls, onToggle, expandLabel, collapseLabel }: FoldToggleProps) {
  const label = open ? collapseLabel : expandLabel
  return (
    <Tooltip content={label}>
      {(tip) => (
        <button
          {...tip}
          type="button"
          className={css.iconBtn}
          data-size="sm"
          aria-expanded={open}
          aria-controls={controls}
          aria-label={label}
          onClick={onToggle}
        >
          <ExpandChevron open={open} size={14} />
        </button>
      )}
    </Tooltip>
  )
}

/* ---------------- StatusDot ---------------- */

export type StatusDotKind = 'idle' | 'ok' | 'info' | 'warn' | 'error'

export interface StatusDotProps {
  kind?: StatusDotKind
  /** 进行中脉冲动画 */
  pulse?: boolean
}

/** 状态点（状态栏/行内状态指示）。 */
export function StatusDot({ kind = 'idle', pulse }: StatusDotProps) {
  return (
    <span
      className={css.statusDot}
      data-kind={kind === 'idle' ? undefined : kind}
      data-pulse={pulse === true ? '' : undefined}
      aria-hidden="true"
    />
  )
}

/* ---------------- Badge ---------------- */

export type { BadgeKind }

export interface BadgeProps {
  kind?: BadgeKind
  children: ReactNode
  /** 悬停提示（可选） */
  title?: string
  /** 屏幕私有修饰类（可选）：只叠加形态（描边/方角），不替换四态语义色 */
  className?: string
}

/**
 * 状态徽章（info=业务色 / ok=成功 / warn=警告 / error=错误）。
 *
 * **优先复用宿主的 `Tag`**（DSH 原生只读标签，与设置页/插件清单里那枚同源）：四态映射到
 * 原生调色板的 success / info / warning / danger（映射表在 `src/ui/badge-tone.ts`，可单测）。
 * 拿不到原生包（老宿主）时回落本仓库的 `.badge[data-kind]` —— 两条路径的语义由**同一张表**给出。
 * 原生 Tag 没有 title 入参：需要悬停提示时套一层 inline-flex 的 wrapper，不改变布局。
 */
export function Badge({ kind = 'info', children, title, className }: BadgeProps) {
  const DshTag = hostTag()
  if (DshTag !== null) {
    // className 透传给宿主 Tag（见 host-primitives 的 DshTagProps）：屏私有修饰类在两分支都生效
    const tag = <DshTag tone={badgeTone(kind)} className={className}>{children}</DshTag>
    return title === undefined ? tag : <span className={css.badgeHost} title={title}>{tag}</span>
  }
  return <span className={className === undefined ? css.badge : `${css.badge} ${className}`} data-kind={kind} title={title}>{children}</span>
}

/* ---------------- Chip ---------------- */

export interface ChipProps {
  children: ReactNode
  /** 悬停提示（可选） */
  title?: string
  /** 屏幕私有修饰类（可选）：只叠加形态，不改中性色 */
  className?: string
}

/**
 * 中性分类片：**没有状态语义**的短标签（来源 / 形态 / 适配器 / 分区数）。
 *
 * 为什么不复用 `<Badge>`：Badge 的 kind 是四态**语义**（info/ok/warn/error），
 * 传一个「中性」进去会逼着 `src/ui/badge-tone.ts` 再造第五档，四态表立刻失去
 * 「一档一义」的约束；而这里要表达的是「分类，不分轻重」。所以拆成独立组件：
 *   - Badge = 状态（颜色编码，四态唯一来源）
 *   - Chip  = 分类（中性灰底，与 Badge 同盒模型基线）
 * 盒模型由 `.chip` 与 `.badge` 逐字对齐保证（同高 19px / 同药丸圆角 / 同 11px 字号），
 * 差别只在色调 —— 同屏混排时它们读起来是「同一套小片子的两种用法」。
 */
export function Chip({ children, title, className }: ChipProps) {
  return <span className={className === undefined ? css.chip : `${css.chip} ${className}`} title={title}>{children}</span>
}

/* ---------------- Banner ---------------- */

export type BannerKind = 'ok' | 'error' | 'info' | 'warn'

export interface BannerProps {
  kind?: BannerKind
  children: ReactNode
}

/** 说明横幅（ok/error/info/warn 四态） */
export function Banner({ kind = 'info', children }: BannerProps) {
  return <div className={css.banner} data-kind={kind}>{children}</div>
}

/* ---------------- Card ---------------- */

export interface CardProps {
  children: ReactNode
  className?: string
  /** 少量布局微调（flex 填充等）；常规布局仍走 CSS 类 */
  style?: CSSProperties
  /** 加载中：在卡片区域本身标注 `aria-busy="true"`，加载完成后自动移除 */
  busy?: boolean
  /** 加载态或卡片区域的无障碍名（可选） */
  ariaLabel?: string
  /** 可点击卡片的语义角色（如 'button'） */
  role?: string
  /** 键盘聚焦顺序（可点击卡片传 0） */
  tabIndex?: number
  onClick?: (event: MouseEvent<HTMLDivElement>) => void
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
}

/** 卡片容器（页面底色 + 细边框） */
export function Card({ children, className, style, busy, ariaLabel, role, tabIndex, onClick, onKeyDown }: CardProps) {
  return (
    <div
      className={className !== undefined ? `${css.card} ${className}` : css.card}
      style={style}
      aria-busy={busy === true ? 'true' : undefined}
      aria-label={ariaLabel}
      role={role}
      tabIndex={tabIndex}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  )
}

/* ---------------- Spinner ---------------- */

export interface SpinnerProps {
  label?: string
  /** 无可见 `label` 时的无障碍名（挂 `aria-label`，配合 `role="status"`） */
  ariaLabel?: string
  /** 仅装饰（如按钮内联：外层 `<button>` 已带 `aria-busy="true"` 与自身名称，避免嵌套 `role="status"`） */
  decorative?: boolean
}

/**
 * 加载指示（旋转环 + 可选文案）。
 *
 * 为什么用 **SVG 圆**而不是「border + border-radius: 50%」的经典 CSS 转圈
 * ---------------------------------------------------------------
 * 2026-09 用户反馈「加载的 icon 不是圆形」。实测（对截图做像素几何测量）：形状**本来就是**
 * 近圆（外缘 20×19），真正的问题是观感 —— 13px 的盒子上压 2px 边框（占直径 15%），
 * 且只有 `border-top` 是实色、其余三边仅 25% 不透明度，栅格化后视觉上只剩左上一条亮弧，
 * 「圆」读不出来，看着像圆角方块的一个角。
 * 改用两个 `<circle>`：几何由路径保证（与分辨率/DPR 无关），描边细一档（≈1.63px），
 * 底环有足够对比度 → 形状一眼可辨。
 *
 * 颜色仍走 `currentColor`（与 lucide 图标同一约定），在主色/危险/幽灵任意底色上都取该处
 * 语义前景色；此前写死 business-primary 蓝会在**主色按钮**（蓝底）上变成蓝画蓝、转圈完全看不见。
 * 动画仍是同一个 `@keyframes spin`，且**刻意不在 prefers-reduced-motion 下停掉**（CSS §15）：
 * 它承载「正在进行」这个状态本身，停掉会让用户以为界面卡死。
 */
/** 圆的半径（24 网格内）；圆心固定 12,12。 */
const SPINNER_R = 9
/** 可见扫掠段占整圈的比例（与旧实现的 border-top = 1/4 圈一致）。 */
const SPINNER_ARC_RATIO = 0.25
/** 弧长按 2πr 现算 —— 改 `SPINNER_R` 时 `stroke-dasharray` 自动跟随，
 *  不会像手写常量那样与半径悄悄漂移（此前是 CSS 里手写的 `14.14 42.41`）。 */
const SPINNER_CIRCUMFERENCE = 2 * Math.PI * SPINNER_R
const SPINNER_ARC_LENGTH = SPINNER_CIRCUMFERENCE * SPINNER_ARC_RATIO
const SPINNER_GAP_LENGTH = SPINNER_CIRCUMFERENCE - SPINNER_ARC_LENGTH

export function Spinner({ label, ariaLabel, decorative = false }: SpinnerProps) {
  return (
    <span
      className={css.spinnerWrap}
      role={decorative ? undefined : 'status'}
      aria-hidden={decorative ? 'true' : undefined}
      aria-label={!decorative && label === undefined ? ariaLabel : undefined}
    >
      <svg className={css.spinner} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle className={css.spinnerTrack} cx="12" cy="12" r={SPINNER_R} />
        <circle
          className={css.spinnerArc}
          cx="12"
          cy="12"
          r={SPINNER_R}
          strokeDasharray={SPINNER_ARC_LENGTH.toFixed(2) + ' ' + SPINNER_GAP_LENGTH.toFixed(2)}
        />
      </svg>
      {label !== undefined && <span className={css.spinnerLabel}>{label}</span>}
    </span>
  )
}

/* ---------------- ProgressRing ---------------- */

export interface ProgressRingProps {
  /** 确定进度百分比（0–100，自动收敛并取整；与可见百分比及 aria-valuenow 恒同值）。 */
  value: number
  /** 可选随行文案（紧凑行内状态）。 */
  label?: string
  /** 是否在行内展示百分比数字（与 aria-valuenow 同一数值）。 */
  showPercent?: boolean
  /** 无障碍名称（未提供时回落 label）。 */
  ariaLabel?: string
  /** 可选无障碍值文本（缺省为 `{percent}%`）。 */
  ariaValueText?: string
}

/**
 * 确定态圆形进度环（compact circular determinate indicator）。
 *
 * 与 Spinner 共用 24×24 SVG 网格与 r=9 几何：
 * - 剩余工作未知 → 用 `Spinner`（不定态旋转）；
 * - 剩余工作已知且空间紧凑 → 用 `ProgressRing`（12 点钟起顺时针填充圆弧）；
 * - 有足够水平轨道空间 → 用原生 HTML `<progress>`（`ProgressBar` / `SyncActivityBar`）。
 *
 * 无障碍：显式挂 `role="progressbar"` + `aria-valuenow` / `aria-valuemin` / `aria-valuemax`，
 * 可见百分比与 `aria-valuenow` 取同一个 `percent` 值，杜绝视觉与读屏分叉。
 */
export function ProgressRing({
  value,
  label,
  showPercent = false,
  ariaLabel,
  ariaValueText,
}: ProgressRingProps) {
  const percent = clampProgressPercent(value)
  const offset = SPINNER_CIRCUMFERENCE * (1 - percent / 100)
  return (
    <span
      className={css.progressRingWrap}
      role="progressbar"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={ariaLabel ?? label}
      aria-valuetext={ariaValueText ?? `${String(percent)}%`}
    >
      <svg className={css.progressRing} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle className={css.progressRingTrack} cx="12" cy="12" r={SPINNER_R} />
        <circle
          className={css.progressRingArc}
          cx="12"
          cy="12"
          r={SPINNER_R}
          strokeDasharray={SPINNER_CIRCUMFERENCE.toFixed(2)}
          strokeDashoffset={offset.toFixed(2)}
        />
      </svg>
      {label !== undefined && <span className={css.spinnerLabel}>{label}</span>}
      {showPercent && <span className={css.progressRingPercent}>{percent}%</span>}
    </span>
  )
}

/* ---------------- Field ---------------- */

export interface FieldProps {
  label: string
  /**
   * 常驻说明：只留给**动态/元数据**文案（校验失败重申、当前值、计数）。纯说明性文案走 `tooltip`。
   */
  hint?: string
  /**
   * 说明性文案的**悬停承载**（2026-11-14 用户要求「把所有页面的 ⓘ 都换成悬停能读到的 title」）：
   * 传原 ⓘ 的那句话，组件把它挂成标签的 `title`，界面不再有图标。
   */
  tooltip?: string
  children: ReactNode
}

/**
 * 表单字段（标签 + 控件 + 常驻说明）。
 *
 * 外壳恒为 `<label>`（点标签文字即聚焦控件）。历史上带 ⓘ 时外壳被迫降级成 `<div>`，
 * 因为 `<label>` 会把「指针在标签区域 / 点击」转发给控件，而 ⓘ 是个按钮；2026-11-14
 * 起 ⓘ 全部换成标签上的 `title`，那条转发又变回想要的行为，于是外壳统一回 `<label>`。
 * 控件自己的无障碍名不靠这层标签：本仓库的控件一律由调用点给 `aria-label` / `ariaLabel`。
 */
export function Field({ label, hint, tooltip, children }: FieldProps) {
  return (
    <label className={css.field}>
      <Tooltip content={tooltip}>
        {(tip) => <span {...tip} className={css.fieldLabel}>{label}</span>}
      </Tooltip>
      {children}
      {hint !== undefined && <span className={css.hint}>{hint}</span>}
    </label>
  )
}

/* ---------------- SectionTitle ---------------- */

export interface SectionTitleProps {
  title: string
  /**
   * 常驻副标题：只留给**动态/元数据**文案（当前项名、计数、状态说明、必须看到的下一步指引）。
   * 纯说明性文案（机制 / 边界 / 背景 / 输入规则）一律走 `tooltip`。
   */
  subtitle?: string
  /**
   * 说明性文案的**悬停承载**（2026-11-14 用户要求「把所有页面的 ⓘ 都换成悬停能读到的 title」）：
   * 挂成标题的 `title` —— 鼠标停在这行标题上就能读到机制/边界/背景那几句话，界面不再有图标。
   */
  tooltip?: string
  /** 标题旁的内联状态徽章或计数（可选） */
  badge?: ReactNode
  /**
   * 标题行右端的动作控件（刷新 / 体检这类「只作用于本区块」的按钮）。
   * 2026-11-14：此前调用点只能把按钮塞进 `info` 槽并自己补 `statusSpacer`（见 SyncLogList），
   * 槽位语义被借用；现在显式给一个 action 槽，内部自带推右的 spacer。
   * 不传即旧行为（DOM 与之前逐字一致）。
   */
  action?: ReactNode
}

/** 区块标题（页面内二级标题 + 可选副标题 / 悬停说明 / 徽章 / 右侧动作） */
export function SectionTitle({ title, subtitle, tooltip, badge, action }: SectionTitleProps) {
  return (
    <div className={css.sectionTitleBlock}>
      <div className={css.sectionTitleRow}>
        <Tooltip content={tooltip}>
          {(tip) => <h3 {...tip} className={css.sectionTitle}>{title}</h3>}
        </Tooltip>
        {badge}
        {action !== undefined && (
          <>
            <span className={css.statusSpacer} />
            {action}
          </>
        )}
      </div>
      {subtitle !== undefined && <p className={css.sectionSubtitle}>{subtitle}</p>}
    </div>
  )
}

/* ---------------- Empty / Loading ---------------- */

export interface EmptyProps {
  children: ReactNode
  /** 补充说明（弱化灰字，紧跟主文案下方） */
  hint?: ReactNode
}

/** 空状态占位 */
export function Empty({ children, hint }: EmptyProps) {
  return (
    <div className={css.empty}>
      <div>{children}</div>
      {hint !== undefined && <div className={css.hint}>{hint}</div>}
    </div>
  )
}

/* ---------------- Checkbox ---------------- */

export interface CheckboxProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
  /** 无可见标签文本时给输入框的无障碍名（如列表行复选框）。 */
  ariaLabel?: string
  disabled?: boolean
  /**
   * 部分选中（子树只勾了一部分）。只驱动原生的 indeterminate 视觉，**不改 checked 语义**：
   * 勾选框仍是「未全选」，点它按 checked=false → 用户的动作是「再点一次 = 全选」。
   */
  indeterminate?: boolean
}

/** 复选框行（勾选 + 标签） */
export function Checkbox({ checked, onChange, label, ariaLabel, disabled, indeterminate }: CheckboxProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  /**
   * indeterminate 不是 HTML 属性，只能在 DOM 节点上赋值；而且**点一下就没了**（浏览器在
   * 用户交互后清空它，React 再提交 checked 也不会写回）—— 所以每次 checked 变化都要重设，
   * 否则「勾一个子行 → 组行变部分选中」只在首帧显示，之后又变回空框。
   */
  useEffect(() => {
    if (inputRef.current !== null) inputRef.current.indeterminate = indeterminate === true
  }, [indeterminate, checked])
  return (
    <label className={css.checkboxRow}>
      <input
        ref={inputRef}
        type="checkbox"
        aria-label={ariaLabel}
        checked={checked}
        disabled={disabled}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          const next = event.target.checked
          event.target.indeterminate = indeterminate === true
          onChange(next)
        }}
      />
      <span>{label}</span>
    </label>
  )
}

/* ---------------- Switch（弹性开关） ---------------- */

export interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  /** 无障碍名：可见标题在外部时不重复渲染，读屏用它播报 */
  label: string
  disabled?: boolean
  /** 与外部 <label htmlFor> 配对的 id（点标题也能拨动） */
  id?: string
}

/**
 * 弹性开关（拨动时圆点先拉长成胶囊、前缘到位后后缘追上，收尾轻微回弹）。
 *
 * 与 Checkbox 的分工（判据见 DESIGN.md §6）：**设置型 / 模式型的单一布尔、拨动即生效**用它；
 * 列表多选、执行前选项、危险确认仍用 Checkbox —— 那些勾选是「这次要做的事」，不是「这台机器的状态」。
 *
 * 为什么仍是 <input type=checkbox>：原生控件自带 checked / disabled / 键盘空格切换以及
 * <label htmlFor> 联动，`role="switch"` 只把读屏播报换成「开关 开/关」。视觉件（轨道 + 圆点）
 * 放在同级 span 里，输入框本身 opacity:0 —— 于是它还能接键盘焦点与原生切换逻辑。
 */
export function Switch({ checked, onChange, label, disabled, id }: SwitchProps) {
  // 动画由 CSS transition 驱动（不上 keyframes）：浏览器在 click 当帧就翻好了 input.checked，
  // 而 React 的提交晚一帧，keyframes 只会从 0% 重播 ⇒ 圆点先瞬移到终点再倒回来（横跳）。
  // transition 没有起点重播，晚一帧、中途反向都从当前位置插值；挂载首帧也不会播动画。
  return (
    <label className={disabled === true ? `${css.switchRoot} ${css.switchRootDisabled}` : css.switchRoot}>
      <input
        id={id}
        className={css.switchInput}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          onChange(event.target.checked)
        }}
      />
      <span className={css.switchTrack} aria-hidden="true">
        <span className={css.switchKnob} />
      </span>
    </label>
  )
}

/* ---------------- Segmented ---------------- */

export interface SegmentedItem {
  id: string
  label: string
  /** 计数徽标（可选；如市场分区筛选计数） */
  count?: number
}

export interface SegmentedProps {
  items: SegmentedItem[]
  active: string
  onChange: (id: string) => void
  ariaLabel?: string
}

/**
 * 分段控件（页内子视图切换 / 筛选；受控）。
 *
 * ARIA 口径：这是**按钮组**（role=group + aria-pressed），不是 tabs —— 两个调用点
 * （环境页子视图、市场筛选）都没有 tabpanel 容器，用 role=tab 会让读屏用户听到
 * 「标签页 2/2」却找不到对应面板（全仓 grep 无 role="tabpanel"）。要升级成真 tabs，
 * 必须先给内容容器补 role=tabpanel + id 配对（导航条已按此实现）。
 */
export function Segmented({ items, active, onChange, ariaLabel }: SegmentedProps) {
  return (
    <div className={css.segGroup} role="group" aria-label={ariaLabel}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={item.id === active}
          data-active={item.id === active ? '' : undefined}
          className={css.segItem}
          onClick={() => { onChange(item.id) }}
        >
          {item.label}
          {item.count !== undefined && <span aria-hidden="true">{item.count}</span>}
        </button>
      ))}
    </div>
  )
}

/* ---------------- Stepper ---------------- */

export type StepperStepState = 'done' | 'current' | 'todo'

export interface StepperStep {
  /** 步骤唯一 key（React list key）。 */
  key: string
  label: string
  state: StepperStepState
}

export interface StepperProps {
  steps: StepperStep[]
  /** 可访问性说明（如「第 2 步，共 6 步」）；存在时容器带 role=group + aria-label */
  ariaLabel?: string
  /** 可选交互回调：传入时允许点击节点或按方向键切换步骤；省略时保持只读指示器语义。 */
  onStepSelect?: (index: number, key: string) => void
}

/**
 * 横向步骤时间线：
 * - 已完成（done）：主色实心圆 + 白色描边对勾；
 * - 当前（current）：主色描边 + 中心主色圆点 + 呼吸光环；
 * - 待开始（todo）：灰描边 + 步骤序号；
 * - 连续连线以 scaleX 平滑推进（0.35s + 每多跨一步 0.25s），沿途节点按到达时刻依次点亮/反向熄灭。
 * state 由调用方的纯函数模型给出；组件不做任何状态推断。
 */
export function Stepper({ steps, ariaLabel, onStepSelect }: StepperProps) {
  const activeIndex = stepperActiveIndex(steps)
  const prevIndexRef = useRef(activeIndex)
  const plan = stepperTransitionPlan(prevIndexRef.current, activeIndex)
  useEffect(() => {
    prevIndexRef.current = activeIndex
  }, [activeIndex])

  const ratio = stepperProgressRatio(activeIndex, steps.length)
  const trackInsetPct = steps.length > 0 ? 100 / (steps.length * 2) : 0
  const interactive = onStepSelect !== undefined

  const handleKeyDown = (index: number) => (e: KeyboardEvent<HTMLButtonElement>): void => {
    if (!interactive) return
    const next = stepperKeyTarget(e.key, index, steps.length)
    if (next === null || next === index) return
    e.preventDefault()
    const target = steps[next]
    if (target !== undefined) onStepSelect(next, target.key)
  }

  return (
    <div className={css.stepper} role={ariaLabel !== undefined ? 'group' : 'list'} aria-label={ariaLabel}>
      {steps.length > 1 && (
        <div
          className={css.stepperTrack}
          style={{ left: `${trackInsetPct}%`, right: `${trackInsetPct}%` }}
          aria-hidden="true"
        >
          <div
            className={css.stepperTrackFill}
            style={{
              transform: `scaleX(${ratio})`,
              transitionDuration: plan.durationMs > 0 ? `${plan.durationMs}ms` : undefined,
            }}
          />
        </div>
      )}
      {steps.map((step, i) => {
        const delayMs = plan.nodeDelaysMs.get(i) ?? 0
        const nodeDelayStyle = delayMs > 0 ? { transitionDelay: `${delayMs}ms` } : undefined
        const content = (
          <>
            <span
              className={css.stepperDot}
              data-state={step.state}
              style={nodeDelayStyle}
              aria-hidden="true"
            >
              {step.state === 'done' ? (
                <svg viewBox="0 0 12 12" width="11" height="11" className={css.stepperCheck}>
                  <path
                    className={css.stepperCheckPath}
                    d="M2.4 6.2 4.9 8.7 9.6 3.5"
                    style={delayMs > 0 ? { animationDelay: `${delayMs}ms` } : undefined}
                  />
                </svg>
              ) : step.state === 'current' ? (
                <span className={css.stepperCurrentCore} />
              ) : (
                i + 1
              )}
            </span>
            <span className={css.stepperLabel} style={nodeDelayStyle} title={step.label}>
              {step.label}
            </span>
          </>
        )
        if (interactive) {
          return (
            <button
              key={step.key}
              type="button"
              className={`${css.stepperStep} ${css.stepperStepButton}`}
              data-state={step.state}
              aria-current={step.state === 'current' ? 'step' : undefined}
              onClick={() => { onStepSelect(i, step.key) }}
              onKeyDown={handleKeyDown(i)}
            >
              {content}
            </button>
          )
        }
        return (
          <span
            key={step.key}
            role="listitem"
            className={css.stepperStep}
            data-state={step.state}
            aria-current={step.state === 'current' ? 'step' : undefined}
          >
            {content}
          </span>
        )
      })}
    </div>
  )
}
