/**
 * 市场条目导入审阅面板（MarketImportReview）—— 浏览条目详情 与 我的配置→装回本地 **共用同一个组件**。
 *
 * 为什么存在：市场通道此前两处（MarketPanel / MyConfigsView）各写一套「平铺分区批准表 + 导入执行
 * + Toast」，与导入页的级联树是两套勾选语义。现在市场通道与导入页共用 `ContentPicker` +
 * `src/ui/selection/selection-model.ts` 的 Selection 内核（默认全选、全选含高风险分区）。
 *
 * P1 + P2（2026-09，用户要求）：**页面级分步向导** —— 预览 → 选择内容 →（冲突）→ 确认 → 结果。
 * 起因是实测的 3 分区 / 61 个计划项：「供应链警示 + 级联树 + 逐项摘要 + 冲突 + 按钮」同屏
 * 会产生**三重滚动**（弹窗自身 + 树内滚 320px + 摘要内滚 380px）。
 *
 *   P1 = 把内容拆成分步，逐项摘要降维成**分区级小结**（一行一个分区），逐项信息回到树上
 *        （`ContentPicker.unitBadge`）—— 同一批条目只渲染一遍；
 *   P2 = 载体从「列表上的弹窗」改为**页面**：本组件吃满 `.viewBody` 的剩余高度
 *        （`.marketReviewPage`，min-height 320px 防塌陷），由父页给出「标题 + 返回列表」页头，
 *        列表视图整块让位。滚动只发生在步内那一个区域（`.marketReviewScroll`）或选择步的树列表里。
 *
 * M-2 定稿（2026-12-09）：每步顶部补上稿里的标题块（`SectionTitle`，稿 `sy-head`），
 * 预览步与确认步的「安装内容 / 本次导入」明细卡复用 `common/controls` 的 `KeyValueList`
 * （`.factGrid` 键值网格）。**不新建视觉类**：产品侧没有稿里 `.hm-comp-row` 那种单列明细行，
 * 形态差已登记为待裁决项（见 DESIGN.md 名册），不在这里自造。
 *
 * 状态归属：本组件**受控**（selection / resolutions / result 全由父组件持有并持久化进 runStore
 * 切片），因为这两个父页面都要求「切 tab / 刷新后勾选不丢」。步骤与筛选是纯瞬态（组件自持）。
 *
 * 冲突决策走**宿主重算**（`createImportPlan`，与导入向导 execute() 同一路径），不在前端手改
 * planItem.kind —— 那等于把 analyzer.applyItemResolution 抄一份到 UI，两处必然漂移。
 */
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { ImportPlan, ImportResult, ItemResolution } from '../../core/types.ts'
import type { RestoreReport } from '../../core/restore.ts'
import type { ConfigManagerApi } from '../api.ts'
import type { TranslateNS } from '../client-types.ts'
import type { SectionId } from '../../schema/types.ts'
import { ConflictCollector } from '../../ui/sync/conflict-view.ts'
import { buildSelectedPlan, isHighRiskAdapter, type Selection } from '../../ui/selection/selection-model.ts'
import {
  filterPickerNodes, marketChangeRows, marketConflictItems, marketDecisions, marketPickerNodes,
  marketReviewSteps, marketSectionSummaries, marketSelectionSummary, marketUnitIndex,
  nextMarketStep, prevMarketStep, selectedHighRiskSections,
  type MarketPickerFilter, type MarketReviewStep,
} from '../../ui/import/market-import.ts'
import { redact } from '../../security/redaction.ts'
import { Badge, Banner, Button, Card, Empty, SectionTitle, Segmented, Stepper } from '../common/primitives/ui.tsx'
import { KeyValueList } from '../common/controls/index.ts'
import type { KeyValueItem } from '../common/controls/index.ts'
import { ContentPicker } from '../common/data/ContentPicker.tsx'
import { ConflictList } from '../import/ConflictList.tsx'
import { ConfirmDialog } from '../common/primitives/ConfirmDialog.tsx'
import { sectionLabeler } from '../common/data/section-labels.ts'
import { toast } from '../common/feedback/toast-store.ts'
import { runStore } from '../run-store.ts'
import css from '../config-manager.module.css'

/** 步骤标签用到的 market 字典键（窄联合：拼错或漏配会在编译期报错）。 */
type MarketStepLabelKey =
  | 'review.step.preview' | 'review.step.select' | 'review.step.conflicts'
  | 'review.step.confirm' | 'review.step.result'

/** 步骤 id → market 字典键（渲染处不写 switch）。 */
const STEP_LABEL: Record<MarketReviewStep, MarketStepLabelKey> = {
  preview: 'review.step.preview',
  select: 'review.step.select',
  conflicts: 'review.step.conflicts',
  confirm: 'review.step.confirm',
  result: 'review.step.result',
}

/**
 * 条目来源与供应链（**只有市场通道有**：装回本地的内容是用户自己上传的，没有「非官方审核」这层语义）。
 *
 * 这些字段来自宿主 `MarketItemDetail`（`repo` / `downloadedAt` / `author` / `description` /
 * `version` / `warnings`）。不传 = 预览步不渲染「来源与审核」卡，行为与改造前一致。
 */
export interface MarketReviewSource {
  /** 宿主给出的供应链警示（恒展示；invalid 时叠加 errors） */
  warnings: string[]
  /** 本次下载实际读取的仓库 URL */
  repoUrl: string
  /** 下载 / 校验时间（宿主 ISO 或本地化文本，原样展示） */
  downloadedAt: string
  /** 作者自述（`author · description`，由调用方拼好；空串 = 该行不显示） */
  authorNote: string
  /** 条目版本号（空串 = 该行不显示） */
  version: string
}

export interface MarketImportReviewProps {
  /** 主 ConfigManagerApi（createImportPlan / executeImportPlan / restoreSnapshot） */
  importApi: ConfigManagerApi
  /** 市场文案字典（本组件自己的文案） */
  t: TranslateNS<'config-manager-market'>
  /**
   * config-manager 字典（级联树文案 + 分区显示名 + 冲突决策列表）。
   * 必须是这个命名空间的翻译器：`picker.*` / `section.*` / `import.conflicts.*` 键都在它里面
   * —— 市场面板的 `api.t` 是框架无关 UiT（另一套键空间），传错会渲染成裸 key。
   */
  cmT: TranslateNS<'config-manager'>
  /** 宿主受控临时 ZIP 路径（market/download 落盘的那份） */
  zipPath: string
  plan: ImportPlan
  selection: Selection
  onSelectionChange: (next: Selection) => void
  /** 逐项冲突决策（持久化；重算计划与刷新后重建决策列表都靠它） */
  resolutions: Record<string, ItemResolution>
  onResolutionsChange: (next: Record<string, ItemResolution>) => void
  /** 宿主重算后的计划回写（父组件持久化 detail.plan） */
  onPlanChange: (plan: ImportPlan) => void
  importing: boolean
  onImportingChange: (value: boolean) => void
  result: ImportResult | null
  onResultChange: (result: ImportResult) => void
  /** 错误文本回写（父组件仅作失败标记；Toast 已另行送达） */
  onErrorChange: (message: string | null) => void
  /** 条目展示名（回滚确认文案用） */
  itemName: string
  /** 条目来源与供应链（市场通道传入；装回本地不传） */
  source?: MarketReviewSource
  /** 返回列表（页面级；不传 = 动作行没有「返回列表」/「完成」） */
  onBack?: () => void
}

export function MarketImportReview({
  importApi, t, cmT, zipPath, plan, selection, onSelectionChange, resolutions,
  onResolutionsChange, onPlanChange, importing, onImportingChange, result, onResultChange,
  onErrorChange, itemName, source, onBack,
}: MarketImportReviewProps) {
  /** 当前步骤（瞬态：不进持久化，刷新回到第一步 —— 勾选与决策本身不丢） */
  const [step, setStep] = useState<MarketReviewStep>('preview')
  /** 选择步的筛选档（只影响渲染） */
  const [filter, setFilter] = useState<MarketPickerFilter>('all')
  const [noSelectionHint, setNoSelectionHint] = useState(false)
  const [rollbackOpen, setRollbackOpen] = useState(false)
  const [rollbackReport, setRollbackReport] = useState<RestoreReport | null>(null)

  /** 分区显示名（与导入页同一个装配器；市场字典没有 section.* 键，显示名走 config-manager 字典） */
  const labelOf = sectionLabeler(cmT)
  const nodes = useMemo(() => marketPickerNodes(plan), [plan])
  const summary = marketSelectionSummary(plan, selection)
  const rows = marketChangeRows(plan, selection)
  const unitIndex = useMemo(() => marketUnitIndex(plan, selection), [plan, selection])
  const sectionSummaries = marketSectionSummaries(plan, selection)
  const riskSections = selectedHighRiskSections(plan, selection)
  const conflictItems = marketConflictItems(plan)
  const hasConflicts = conflictItems.length > 0
  const excludedCount = rows.filter((r) => !r.selected).length
  /** 计划里的插件安装项数（`PlanItemKind` 的 Install；与执行侧同一份计划） */
  const pluginInstallCount = plan.items.filter((item) => item.kind === 'Install').length

  /**
   * 冲突决策收集器：从持久化的决策表重建（刷新后勾选与决策都不丢）。
   * 与导入向导共用 `src/ui/sync/conflict-view.ts`，不另写一份决策模型。
   */
  const collector = useMemo(() => {
    const c = new ConflictCollector(plan)
    for (const [id, resolution] of Object.entries(resolutions)) c.resolve(id, resolution)
    return c
  }, [plan, resolutions])

  /** 有效步骤：重算计划后冲突可能消失（steps 变短），此时回落到第一步而不是渲染空白。 */
  const steps = marketReviewSteps(hasConflicts)
  const active: MarketReviewStep = steps.includes(step) ? step : 'preview'
  const stepIndex = steps.indexOf(active)
  const stepperSteps = steps.map((s, i) => ({
    key: s,
    label: t(STEP_LABEL[s]),
    state: (i < stepIndex ? 'done' : i === stepIndex ? 'current' : 'todo') as 'done' | 'current' | 'todo',
  }))
  const visibleNodes = useMemo(
    () => filterPickerNodes(nodes, unitIndex, filter),
    [nodes, unitIndex, filter],
  )
  const filterItems = [
    { id: 'all', label: t('review.filter.all'), count: nodes.reduce((n, node) => n + node.units.length, 0) },
    { id: 'willChange', label: t('review.filter.willChange'), count: filterPickerNodes(nodes, unitIndex, 'willChange').reduce((n, node) => n + node.units.length, 0) },
    { id: 'highRisk', label: t('review.filter.highRisk'), count: filterPickerNodes(nodes, unitIndex, 'highRisk').reduce((n, node) => n + node.units.length, 0) },
    { id: 'unselected', label: t('review.filter.unselected'), count: filterPickerNodes(nodes, unitIndex, 'unselected').reduce((n, node) => n + node.units.length, 0) },
  ]

  const go = (next: MarketReviewStep): void => {
    setNoSelectionHint(false)
    setStep(next)
  }

  const applyResolutions = (): void => {
    onResolutionsChange(collector.toResolutions())
  }

  /** 执行导入：用最终决策重算计划（与 Dry Run 同一路径）→ 按当前勾选裁剪 → 执行。 */
  const runImport = async (): Promise<void> => {
    if (!summary.canImport) {
      setNoSelectionHint(true)
      return
    }
    setNoSelectionHint(false)
    onErrorChange(null)
    onImportingChange(true)
    try {
      // 会话格式处置显式用 'guide'：市场/「我的配置」的复核页**没有**「中止 / 跳过 / 引导」的
      // 决策界面（它是逐分区批准模型），沿用缺省 abort 会让这类包在这里被 409 挡住而没有出路；
      // 该分区的内容警告仍由计划与报告如实呈现（T1 的阻断只发生在导入向导/一键同步这两条
      // 有决策界面的路径上）。
      const fresh = await importApi.createImportPlan(zipPath, marketDecisions(resolutions), { sessionFormatDisposition: 'guide' })
      onPlanChange(fresh)
      const sub = buildSelectedPlan(fresh, selection)
      const executed = await importApi.executeImportPlan(zipPath, sub, {
        confirm: true, rollbackOnError: true, sessionFormatDisposition: 'guide',
      })
      onResultChange(executed)
      setStep('result')
      const okCount = executed.executed.filter((e) => e.status === 'ok').length
      const failedCount = executed.executed.filter((e) => e.status === 'failed').length
      const restartSuffix = executed.needsRestart ? ' · ' + t('import.needsRestart') : ''
      if (executed.ok) toast.ok(t('import.done', { count: String(okCount) }) + restartSuffix)
      else toast.error(t('import.failed', { count: String(failedCount) }) + restartSuffix)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      onErrorChange(message)
      toast.error(redact(message))
    } finally {
      onImportingChange(false)
    }
  }

  /** 回滚到本次导入前的快照（引擎在 executeImportPlan 第一步创建，id 随结果回传）。 */
  const runRollback = async (snapshotId: string): Promise<void> => {
    setRollbackOpen(false)
    runStore.watchRunning('restore', 500)
    try {
      const res = await importApi.restoreSnapshot(snapshotId, false)
      setRollbackReport(res.report ?? null)
      toast.ok(t('review.rollbackDone'))
    } catch (err) {
      toast.error(redact(err instanceof Error ? err.message : String(err)))
    } finally {
      runStore.stopRunWatch('restore')
    }
  }

  /** 计数徽章行（预览步的「将改动 / 已一致 / 冲突 / 已取消 / 需重启」）。 */
  const countBadges = (
    <div className={css.statRow}>
      <Badge kind="info">{t('review.changeCount', { selected: String(summary.selected), total: String(summary.total) })}</Badge>
      {summary.willChange > 0 && <Badge kind="info">{t('review.changeWillChange', { count: String(summary.willChange) })}</Badge>}
      {summary.unchanged > 0 && <Badge kind="ok">{t('review.changeUnchanged', { count: String(summary.unchanged) })}</Badge>}
      {summary.conflicts > 0 && <Badge kind="error">{t('detail.impact.conflicts', { count: String(summary.conflicts) })}</Badge>}
      {excludedCount > 0 && <Badge kind="info">{t('review.excludedCount', { count: String(excludedCount) })}</Badge>}
      {plan.needsRestart && <Badge kind="warn">{t('import.needsRestart')}</Badge>}
    </div>
  )

  /** 预览步的「安装内容」明细（稿：版本 / 分区 / 条目 / 插件待安装 / 路径需映射 / 冲突 / 密钥待补录）。 */
  const contentItems: KeyValueItem[] = [
    ...(source !== undefined && source.version !== ''
      ? [{ label: t('review.content.version'), value: source.version, mono: true }]
      : []),
    { label: t('review.content.sections'), value: String(sectionSummaries.length) },
    { label: t('review.content.items'), value: String(plan.items.length) },
    { label: t('review.content.plugins'), value: String(pluginInstallCount) },
    { label: t('review.content.paths'), value: String(plan.pathMappings.length) },
    { label: t('review.content.conflicts'), value: String(summary.conflicts) },
    { label: t('review.content.secrets'), value: String(plan.missingSecrets.length) },
  ]

  /** 单元行徽章（树内表达「会不会写盘」；与筛选共用同一份 unitIndex 判定）。 */
  const unitBadge = (section: SectionId, unitId: string): ReactNode => {
    const info = unitIndex.get(unitId)
    if (info === undefined) return null
    if (!info.selected) return <Badge kind="info">{t('review.rowExcluded')}</Badge>
    if (info.willChange > 0) return <Badge kind="info">{t('review.rowWillChange')}</Badge>
    return <Badge kind="ok">{t('review.rowUnchanged')}</Badge>
  }

  return (
    <div className={css.marketReviewPage}>
      <div className={css.wizardStepperRow}>
        <Stepper
          steps={stepperSteps}
          ariaLabel={t('review.stepAria', { current: String(stepIndex + 1), total: String(steps.length) })}
        />
      </div>

      {active === 'preview' && (
        <>
          <div className={css.marketReviewScroll}>
            {/* 稿：Stepper 之下是 sy-head（标题 + 副标题），再才是内容 */}
            <SectionTitle
              title={t('review.preview.title')}
              subtitle={t('review.preview.meta', { name: redact(itemName) })}
            />
            {/* 供应链警示：结论一句（宿主原文的警告逐条跟在下面，恒展示 —— 安全硬约束） */}
            <Banner kind="warn"><strong>{t('detail.needReview')}</strong></Banner>
            {source !== undefined && source.warnings.length > 0 && (
              <ul className={css.warnList}>
                {source.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
              </ul>
            )}
            {source !== undefined && (
              <Card>
                <SectionTitle title={t('review.source.title')} />
                <KeyValueList items={[
                  { label: t('review.source.review'), value: t('review.source.reviewValue') },
                  { label: t('review.source.repo'), value: source.repoUrl, mono: true },
                  { label: t('review.source.downloadedAt'), value: source.downloadedAt },
                  ...(source.authorNote !== ''
                    ? [{ label: t('review.source.authorNote'), value: source.authorNote }]
                    : []),
                ]} />
              </Card>
            )}
            <Card>
              <SectionTitle title={t('review.content.title')} />
              <KeyValueList items={contentItems} />
            </Card>
            {countBadges}
            {riskSections.length > 0 && (
              <Banner kind="warn">
                {t('review.highRiskHint', { sections: riskSections.map(labelOf).join(' / ') })}
              </Banner>
            )}
          </div>
          <div className={css.actionRow}>
            {onBack !== undefined && <Button onClick={onBack}>{t('detail.back')}</Button>}
            <span className={css.statusSpacer} />
            <Button variant="primary" onClick={() => { go('select') }}>{t('review.next')}</Button>
          </div>
        </>
      )}

      {active === 'select' && (
        <>
          <SectionTitle title={t('review.select.title')} />
          {/* 稿：选择步的 chip 行（将变更 / 已一致 / 插件待安装 / 需重启）—— 与预览步同一份计数口径 */}
          {countBadges}
          <Segmented
            items={filterItems}
            active={filter}
            onChange={(id) => { setFilter(id as MarketPickerFilter) }}
            ariaLabel={t('review.filterAria')}
          />
          {visibleNodes.length === 0
            ? <Empty>{t('review.filterEmpty')}</Empty>
            : (
              <ContentPicker
                nodes={visibleNodes}
                value={selection}
                onChange={onSelectionChange}
                t={cmT}
                sectionLabel={labelOf}
                mode="import"
                highRisk={isHighRiskAdapter}
                unitBadge={unitBadge}
              />
            )}
          <div className={css.actionRow}>
            <Button onClick={() => { go(prevMarketStep(active, hasConflicts)) }}>{t('review.back')}</Button>
            <span className={css.statusSpacer} />
            <Button variant="primary" onClick={() => { go(nextMarketStep(active, hasConflicts)) }}>{t('review.next')}</Button>
          </div>
        </>
      )}

      {active === 'conflicts' && (
        <>
          <SectionTitle
            title={t('review.conflict.title')}
            subtitle={t('review.conflict.meta', { count: String(conflictItems.length) })}
          />
          <div className={css.marketReviewScroll}>
            <ConflictList collector={collector} t={cmT} onChanged={applyResolutions} />
          </div>
          <div className={css.actionRow}>
            <Button onClick={() => { go(prevMarketStep(active, hasConflicts)) }}>{t('review.back')}</Button>
            <span className={css.statusSpacer} />
            <Button variant="primary" onClick={() => { go(nextMarketStep(active, hasConflicts)) }}>{t('review.next')}</Button>
          </div>
        </>
      )}

      {active === 'confirm' && (
        <>
          <div className={css.marketReviewScroll}>
            <SectionTitle
              title={t('review.confirm.title')}
              subtitle={t('review.confirm.meta', { write: String(summary.willChange), skip: String(summary.unchanged) })}
            />
            <Card>
              <SectionTitle title={t('review.confirm.cardTitle')} />
              <KeyValueList items={[
                { label: t('review.confirm.write'), value: String(summary.willChange) },
                { label: t('review.confirm.skip'), value: String(summary.unchanged) },
                { label: t('review.confirm.plugins'), value: String(pluginInstallCount) },
                { label: t('review.confirm.secrets'), value: String(plan.missingSecrets.length) },
                { label: t('review.confirm.paths'), value: String(plan.pathMappings.length) },
              ]} />
            </Card>
            {/* 快照是安全保证（"能不能回滚"），属状态而不是说明：进徽章行，不做成假勾选框
                （引擎恒创建快照，没有"不创建"这条路径 —— 给一个勾了不生效的控件等于骗人） */}
            <div className={css.statRow}>
              <Badge kind="info">{t('review.confirmHint')}</Badge>
            </div>
          </div>
          {noSelectionHint && !summary.canImport && <Banner kind="error">{t('review.nothingSelected')}</Banner>}
          <div className={css.actionRow}>
            <Button onClick={() => { go(prevMarketStep(active, hasConflicts)) }}>{t('review.back')}</Button>
            <span className={css.statusSpacer} />
            <Button
              variant="primary"
              loading={importing}
              disabled={!summary.canImport}
              onClick={() => { void runImport() }}
            >
              {t('detail.import')}
            </Button>
          </div>
        </>
      )}

      {active === 'result' && (
        <>
          <div className={css.marketReviewScroll}>
            {result === null
              ? <Empty>{t('review.changeEmpty')}</Empty>
              : (() => {
                const okCount = result.executed.filter((e) => e.status === 'ok').length
                const skippedCount = result.executed.filter((e) => e.status === 'skipped').length
                const failedCount = result.executed.filter((e) => e.status === 'failed').length
                return (
                  <>
                    <SectionTitle
                      title={t('review.result.title')}
                      subtitle={t('review.result.meta', {
                        write: String(okCount), skip: String(skippedCount), failed: String(failedCount),
                      })}
                    />
                    <Card>
                      <SectionTitle title={t('review.result.cardTitle')} />
                      <KeyValueList items={[
                        { label: t('review.result.write'), value: String(okCount) },
                        { label: t('review.result.skipped'), value: String(skippedCount) },
                        { label: t('review.result.failedCount'), value: String(failedCount) },
                      ]} />
                    </Card>
                    {result.needsRestart && <Banner kind="warn">{t('import.needsRestart')}</Banner>}
                    {rollbackReport !== null && (
                      <>
                        <div className={css.groupLabel}>{t('review.rollbackReport')}</div>
                        <ul className={css.warnList}>
                          <li>{t('review.rollbackRestored', { count: String(rollbackReport.restored.length) })}</li>
                          <li>{t('review.rollbackRemovedPlugins', { count: String(rollbackReport.removedPlugins.length) })}</li>
                          {rollbackReport.failed.length > 0 && (
                            <li className={css.warnText}>{t('review.rollbackFailed', { count: String(rollbackReport.failed.length) })}</li>
                          )}
                          {rollbackReport.manualHints.length > 0 && (
                            <li className={css.warnText}>{t('review.rollbackManual', { count: String(rollbackReport.manualHints.length) })}</li>
                          )}
                        </ul>
                      </>
                    )}
                  </>
                )
              })()}
          </div>
          {result !== null && (
            <div className={css.actionRow}>
              {/* 定稿裁决 4：说明文字在最左，`完成`（primary）在左、`一键回滚`（danger）在它右侧 */}
              <span className={css.hint}>
                {result.snapshotId !== null ? t('review.rollbackHint') : t('review.snapshotMissing')}
              </span>
              <span className={css.statusSpacer} />
              {onBack !== undefined && (
                <Button variant="primary" disabled={importing} onClick={onBack}>{t('review.result.done')}</Button>
              )}
              {result.snapshotId !== null && (
                <Button variant="danger" disabled={importing} onClick={() => { setRollbackOpen(true) }}>
                  {t('review.rollback')}
                </Button>
              )}
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={rollbackOpen}
        danger
        title={t('review.rollbackConfirmTitle')}
        // itemName 来自市场条目 manifest（外部文本）→ 渲染前过 redact（§7 安全不变量）
        message={t('review.rollbackConfirmMessage', { item: redact(itemName), id: result?.snapshotId ?? '' })}
        confirmLabel={t('review.rollbackConfirm')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => { const id = result?.snapshotId; if (id !== undefined && id !== null) return runRollback(id) }}
        onCancel={() => { setRollbackOpen(false) }}
      />
    </div>
  )
}
