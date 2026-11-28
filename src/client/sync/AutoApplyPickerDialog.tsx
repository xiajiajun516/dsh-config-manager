/**
 * 「自动应用分区」选择器（2026-11-28）。
 *
 * 为什么不是独立 Modal：它由 `SyncSettingsDialog` 作为**同层视图**（`view === 'autoApply'`）
 * 渲染 —— 同一次交互再叠一层 Radix 遮罩会和宿主 overlay 互相打架（弹窗被遮成隐形、`body`
 * 的 pointer-events 还会残留失效）。照 `sessions` 视图的既有做法：同一个 Modal 里换内容，
 * 且 Esc / 遮罩 / X 一律「回上一层」，与 sections 之外的另一级视图同一套语义。
 *
 * 语义（白名单一旦存在即权威）：
 *  - 不出现：`autoSyncEligible !== true` 的分区 —— 那是宿主判定的「不候选」（manual-only /
 *    high 风险 / 旧宿主缺字段），不是本组件的判断；
 *  - 置灰：还没在「同步内容」里放行的分区 —— 勾了也不会随同步走动，先勾内容才有意义；
 *    它即使已在名单里（同步内容被取消勾选后的存量）也只显示一行说明，**不显示为已勾选**；
 *  - 保存时**不剔除当前仍可选**的项（否则「取消同步内容」会连带清空白名单）；已不再
 *    `autoSyncEligible` 的存量会被宿主 `normalizeAutoApplySections` 在落盘时剪掉，本体不复刻；
 *  - 全选 = 勾上所有 `selectable` **并保留草稿里已有的非 selectable 存量**（否则点「全选」再
 *    「完成」会顺手删掉 hidden/disabled 的存量，而最后一屏已经看不到它们）；全不选 = 空集。`[]`（一个都不自动）与「未设置」
 *    （宿主仍按风险等级分流）是两种语义，这里只在保存时落成显式 `[]`，绝不合并；
 *  - 「取消」不写盘；「完成」才回写白名单，写盘失败留在本层并内联报错（不静默退回去）。
 *
 * 约定同其余渲染段（t42）：只接收渲染所需的数据 + 回调，状态与网络调用仍在壳层。
 */
import { useId, useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { SectionId } from '../../schema/types.ts'
import { Badge, Button, Switch } from '../common/ui.tsx'
import { Modal } from '../common/Modal.tsx'
import { autoApplyHiddenPicked, autoApplyOptionState, autoApplyScopeSummary, autoApplySelectableIds, autoApplyVisibleOptions } from './sync-view.ts'
import type { SyncSectionOption } from './sync-view.ts'
import type { AutosyncAutoApplyTier } from './sync-api.ts'
import css from '../config-manager.module.css'

/** 风险徽章：只有 low / medium 会进候选面，high 已被宿主判成不候选 —— 不画一个永不出现的档。 */
function riskBadge(option: SyncSectionOption, t: TranslateNS<'config-manager-sync'>): JSX.Element | null {
  if (option.riskTier === 'low') return <Badge kind="info">{t('autosync.autoApplyRiskLow')}</Badge>
  if (option.riskTier === 'medium') return <Badge kind="warn">{t('autosync.autoApplyRiskMedium')}</Badge>
  return null
}

export interface AutoApplyPickerDialogProps {
  t: TranslateNS<'config-manager-sync'>
  /** 本层是否可见（由壳层的 `view` 决定）；`false` 时不渲染任何东西 */
  open: boolean
  /** 分区展示名（与「同步内容」页同一取词口径） */
  sectionName: (id: SectionId) => string
  /** 全部分区（含不可候选；过滤规则只在 autoApplyOptionState 里） */
  catalog: readonly SyncSectionOption[]
  /** 「同步内容」已放行的分区：未在其中的行置灰 */
  selectedSyncSections: readonly SectionId[]
  /**
   * 当前已保存的白名单；`undefined` = 还没设置过（宿主仍按 `autoApplyTier` 分流）。
   * 打开时以「已保存的白名单」或「当前所有可选项」为草稿。
   */
  autoApplySections: SectionId[] | undefined
  /** 白名单未设置时宿主的分流阈值 —— 说明文字要具体到它（low 档按「完成」= 放宽范围） */
  autoApplyTier: AutosyncAutoApplyTier
  /** 完成：回写白名单（`[]` = 一个都不自动）；`false` = 写盘失败，留在本层 */
  onSave: (next: SectionId[]) => Promise<boolean>
  /** 取消：不写盘 */
  onCancel: () => void
}

export function AutoApplyPickerDialog({
  t, open, sectionName, catalog, selectedSyncSections, autoApplySections, autoApplyTier, onSave, onCancel,
}: AutoApplyPickerDialogProps): JSX.Element | null {
  const selectable = autoApplySelectableIds(catalog, selectedSyncSections)
  const [draft, setDraft] = useState<readonly SectionId[]>(autoApplySections ?? selectable)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const idPrefix = useId()
  const visible = autoApplyVisibleOptions(catalog, selectedSyncSections)
  /**
   * 审计 AC2-2：白名单里有、但当前不在候选面（旧宿主不给 `riskTier` / high / manual-only）的分区。
   * 不渲染出来 ⇒ 用户看不见也取消不掉这条存量。**只读披露**：不给勾选框，也不在保存时剔除。
   */
  const hiddenPicked = autoApplyHiddenPicked(catalog, selectedSyncSections, autoApplySections)
  /** 空态要分清两种：宿主缺风险数据（旧宿主 / 只给 riskTier 不给候选位）vs 真的没有可自动应用的分区。
   *  FC-2：只看 `riskTier` 会把「给了 riskTier、没给 autoSyncEligible」的宿主误判成「有候选但没勾内容」，
   *  进而给出错误处方（让人去「同步内容」勾选 —— 与真正的原因无关）。 */
  const hostHasNoRiskTier = catalog.length > 0
    && catalog.every((o) => o.riskTier === undefined || o.autoSyncEligible === undefined)
  const toggle = (id: SectionId, checked: boolean): void => {
    setDraft((prev) => (checked ? [...prev.filter((x) => x !== id), id] : prev.filter((x) => x !== id)))
  }
  /** 提交：pending 期间 Modal（busy）连 Esc/遮罩一起封住；失败留在本层内联报错。 */
  const submit = async (): Promise<void> => {
    setPending(true)
    setFailed(false)
    const ok = await onSave([...draft])
    setPending(false)
    if (!ok) setFailed(true)
  }
  // 关闭态不渲染任何东西（父级 effect 复位只是兜底，不该由它决定本层是否挂出 Portal）
  if (!open) return null
  return (
    <Modal open={open} onClose={onCancel} title={t('autosync.autoApplyPickerTitle')} wide busy={pending}>
      <Modal.Header title={t('autosync.autoApplyPickerTitle')} closeLabel={t('common.close')} onClose={onCancel} />
      <Modal.Body scroll style={{ maxHeight: '66vh' }}>
        <div className={css.settingsPage}>
          <div className={css.settingsGroup}>
            <div className={css.settingsGroupHead}>
              {/* 摘要按**草稿 + 当前 tier** 现算：与外壳那颗按钮同一套判据（autoApplyEffectiveIds） */}
              <span className={css.settingsGroupTitle}>
                {autoApplyScopeSummary(catalog, selectedSyncSections, draft, autoApplyTier, t)}
              </span>
            </div>
            <span className={css.hint}>{t('autosync.autoApplyScopeHint')}</span>
            {/* 白名单未设置时，说明必须具体到当前 tier：low 档按「完成」等于放宽范围，medium 档等价 */}
            {autoApplySections === undefined && (
              <span className={css.hint}>
                {autoApplyTier === 'low' ? t('autosync.autoApplyUnsetNoteLow') : t('autosync.autoApplyUnsetNote')}
              </span>
            )}
            {failed && <span className={css.warnText}>{t('toast.autosyncUpdateFailed')}</span>}
            {visible.length === 0 && (
              <span className={css.hint}>
                {hostHasNoRiskTier ? t('autosync.autoApplyNoRiskTier') : t('autosync.autoApplyEmpty')}
              </span>
            )}
            {hiddenPicked.length > 0 && (
              <span className={css.hint}>
                {t('autosync.autoApplyHiddenPicked', {
                  n: String(hiddenPicked.length),
                  sections: hiddenPicked.map(sectionName).join(t('common.listSeparator')),
                })}
              </span>
            )}
            {visible.map((option) => {
              const state = autoApplyOptionState(option, selectedSyncSections)
              const switchId = `${idPrefix}-${option.id}`
              const name = sectionName(option.id)
              // 置灰行即便在名单里也不算「已勾选」：勾选态只表示「会生效」，否则界面自证矛盾
              const checked = state === 'selectable' && draft.includes(option.id)
              const stale = state === 'disabled' && draft.includes(option.id)
              return (
                <div key={option.id} className={css.settingsRow}>
                  <span className={css.settingsRowMain}>
                    <label className={css.settingsRowLabel} htmlFor={switchId}>{name}</label>
                    {riskBadge(option, t)}
                    {state === 'disabled' && (
                      <span className={css.hint}>{t('autosync.autoApplyDisabledHint')}</span>
                    )}
                    {stale && <span className={css.hint}>{t('autosync.autoApplyStaleNote')}</span>}
                  </span>
                  <span className={css.settingsRowControl}>
                    <Switch
                      id={switchId}
                      checked={checked}
                      disabled={state === 'disabled' || pending}
                      label={name}
                      onChange={(next) => { toggle(option.id, next) }}
                    />
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      </Modal.Body>
      <Modal.Footer>
        {/* 全选 / 全不选与「完成 / 取消」同一行（计划 §4.7 定的底部动作组）：前两个只改草稿，
            后两个才决定写不写盘 —— 全不选 = 空集（一个都不自动），不是「恢复默认」。
            FC-3：全选**并集**而非重置 —— 直接 `setDraft(selectable)` 会悄悄丢掉 hidden/disabled 的
            存量（它们这一屏本就看不见），点「完成」等于把它们从白名单里删掉。 */}
        <Button size="sm" disabled={pending} onClick={() => { setDraft((prev) => [...new Set([...selectable, ...prev])]) }}>
          {t('autosync.autoApplySelectAll')}
        </Button>
        <Button size="sm" disabled={pending} onClick={() => { setDraft([]) }}>
          {t('autosync.autoApplySelectNone')}
        </Button>
        {/* 左侧「批量选择」与右侧「写不写盘」分开：全选不是提交，不该和「完成」并排贴在一起 */}
        <span className={css.statusSpacer} />
        <Button disabled={pending} onClick={onCancel}>{t('autosync.autoApplyCancel')}</Button>
        <Button variant="primary" disabled={pending} loading={pending} onClick={() => { void submit() }}>
          {t('autosync.autoApplyDone')}
        </Button>
      </Modal.Footer>
    </Modal>
  )
}
