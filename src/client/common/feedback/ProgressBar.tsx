/**
 * 进度条（规范 §29 + m3 真实进度）。
 *
 * 数据流：
 *  - 控制器（ExportFlow / ImportWizard）onProgress 发出普通 ProgressEvent
 *    （阶段文案 + step/total），走兼容路径；
 *  - m3：store 经 /runs + /progress 轮询得到的 RunState 映射为 RunProgress
 *    （额外携带 section/sectionTotal/item/itemTotal/detail），渲染为
 *    「分区徽章（settings · 3/12）+ 内部计数徽章（plugins · 6/18）+ 当前项名」。
 *
 * 所有换算逻辑在 progress-view.ts 的 computeProgressView()（纯函数，可单测）；
 * 本组件只做渲染。未知阶段回退显示 id 本身。
 */
import { clampProgressPercent, computeProgressView, progressBarMode } from './progress-view.ts'
import type { RunProgress } from './progress-view.ts'
import type { UiT } from '../../../ui/i18n.ts'
import { redact } from '../../../security/redaction.ts'
import css from '../../config-manager.module.css'

export interface ProgressBarProps {
  /** 当前进度事件（null = 未开始）；普通 ProgressEvent 亦兼容 */
  event: RunProgress | null
  /** 是否正在执行（false 时显示为结束态；无百分比时**不再渲染无限动画**） */
  active: boolean
  /** 已结束且结论为失败：结束态不得渲染成「成功绿」（导出页不传，行为不变） */
  failed?: boolean
  /**
   * 展示层翻译器（**必传**：阶段文案要按当前语言渲染；英文界面不得回落中文）。
   * 此前组件内隐式用 zhUiT 缺省值，切到英文后进度文案恒为中文。
   */
  t: UiT
}

export interface ProgressFillProps {
  /** 填充百分比（0–100）。调用方给的一定是**已定稿**的数，本组件只做边界收敛 */
  percent: number
  /** 填充的样式类（缺省是标准进度条主色；v2 任务行用自己的细条类，换原语不改视觉） */
  className?: string
  /** 可选无障碍名称（自定义进度条暴露与可见百分比一致的 aria-valuenow） */
  ariaLabel?: string
}

/**
 * 自定义线性填充原语（宽度 + 样式类 + `role="progressbar"` 与 `aria-valuenow`）。
 *
 * 常规线性进度条应优先用原生 HTML `<progress>`（`ProgressBar` 已迁原生）；
 * 本原语留给需要自定义样式轨道的调用点，并保证 `aria-valuenow` 与可见百分比一致。
 */
export function ProgressFill({ percent, className, ariaLabel }: ProgressFillProps) {
  const clamped = clampProgressPercent(percent)
  return (
    <div
      className={className ?? css.progressBar}
      style={{ width: `${String(clamped)}%` }}
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={ariaLabel}
    />
  )
}

/**
 * 线性进度条：阶段文字 + 分区/内部计数徽章 + 当前项名 + 百分比 + 原生 HTML `<progress>`。
 *
 * 轨道形态由 `progressBarMode`（纯函数，可单测）决定：
 * - `determinate`：`<progress value={percent} max={100}>`（与可见 `{view.percent}%` 同值）；
 * - `indeterminate`：`<progress max={100}>`（不传 `value`，原生不定态语义，绝不编造百分比）；
 * - `settled`：`<progress value={100} max={100}>`（已结束且无计数上报 → 满格静止条，绿/红随结论）。
 */
export function ProgressBar({ event, active, failed, t }: ProgressBarProps) {
  const view = computeProgressView(event, t)
  const mode = progressBarMode(view, active)
  const stateAttr = active ? undefined : failed === true ? 'failed' : 'done'
  const accessibleLabel = view.label !== '' ? redact(view.label) : undefined
  const value = mode === 'indeterminate' ? undefined : mode === 'settled' ? 100 : (view.percent ?? 0)

  return (
    <div className={css.progressBlock}>
      {/* G-03：进度里的阶段文案 / 分区名 / 当前项名都是**宿主经 /progress 下发的文本**
          （当前来源是计划项 id 与常量消息，但规则统一：展示前一律 redact —— 不留例外，
          否则以后换了数据源就成了静默缺口）。 */}
      <div className={css.progressMeta}>
        <span className={css.progressLabel}>{redact(view.label)}</span>
        {view.sectionBadge !== null && (
          <span className={`${css.progressBadge} ${css.progressBadgeSection}`}>
            {redact(view.sectionBadge.label)} · {view.sectionBadge.current}/{view.sectionBadge.total}
          </span>
        )}
        {view.countBadge !== null && (
          <span className={`${css.progressBadge} ${css.progressBadgeCount}`}>
            {view.countBadge.label !== '' ? `${redact(view.countBadge.label)} · ` : ''}
            {view.countBadge.current}/{view.countBadge.total}
          </span>
        )}
        {view.detail !== null && <span className={css.progressDetail}>{redact(view.detail)}</span>}
        {view.percent !== null && <span className={css.progressPercent}>{view.percent}%</span>}
      </div>
      <progress
        className={css.progressNative}
        value={value}
        max={100}
        data-state={stateAttr}
        aria-label={accessibleLabel}
        aria-valuetext={view.percent !== null ? `${String(view.percent)}%` : undefined}
      />
    </div>
  )
}
