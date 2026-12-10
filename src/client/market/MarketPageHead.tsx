import css from '../config-manager.module.css'

/**
 * 市场页头（2026-12-10 夜间批）—— 等价稿 `.mc-head`：**562×44**、gap 8、底边 1px。
 *
 * 为什么单独立组件：稿在 browse / detail / install **三屏都有同一条页头**，而实现三屏都没有，
 * 导致下方内容整体上移 40~79px（首页夹具 DOM 实测：步骤条 −54、标题 −32、警示 −40、事实卡 −40）。
 * 位移扫描最优 40px ⇒ 22.72% → 17.34%（−5.38pp），这块就是那个位移。
 *
 * 文案走 props（不在组件里拼字符串，i18n 守卫会拦）；标题用调用方的 `t('section.label')`。
 */
export interface MarketPageHeadProps {
  /** 返回链文案（browse/detail 是「返回产物库」85 宽；install 是「返回我的配置」97 宽） */
  backLabel: string
  onBack: () => void
  /** 右侧标题，稿是「配置市场」15/600 */
  title: string
}

export function MarketPageHead({ backLabel, onBack, title }: MarketPageHeadProps) {
  return (
    <div className={css.marketHead}>
      <button type="button" className={css.marketHeadBack} onClick={onBack}>{backLabel}</button>
      <span className={css.marketHeadTitle}>{title}</span>
      <span className={css.statusSpacer} />
    </div>
  )
}
