/**
 * 外部 agent 来源选择（t17）—— 导入任务的**第一个页面级步骤**。
 *
 * 为什么是页面级步骤而不是 Modal：既有导入向导是「面板内的多阶段流程」（Select ZIP →
 * Analyzing → … → Result），把来源选择做成弹窗就成了「弹窗套向导」。而且仓库既有注释
 * 明确记录过：把发起动作的 Modal 渲染进 task 面板，**定位基准会变成那块侧滑区域**
 * （见 ConfigManagerSection 的 libraryAction 注释）。所以本组件是普通页面内容，
 * 只有「单次决策」类交互才用 Modal。
 *
 * 职责（严格按 AGENTS.md 的 UI 分层铁律）：
 *  · **本组件只装配**：判定与文案映射全在 `src/ui/foreign-view.ts` 的纯函数里（node 可测）；
 *  · **数据访问只走类型化 api 类**（`api.foreignSources` / `api.foreignImport`），组件内**不 fetch**；
 *  · 产出的 zipPath 经 `onReady` 上抛给既有导入向导（**绝不**新建第二套向导）。
 *
 * 三条交互纪律：
 *  ① **未检测到的来源也列出来**（置灰、不可选）：用户才知道「本机确实没有这个工具」，
 *     而不是「这个功能没做」；
 *  ② **空来源不可选**（found 但读不到任何内容）：点进去必然空手，禁用比报错友好；
 *  ③ **失败必须说清**：产包失败按宿主回的机器码映射文案，绝不静默留在原页；
 *  ④ **输入一变，旧结果立刻作废**（F-3，照 dsh-movein 的 resetPreview 语义）：切换来源或
 *     重新检测都会清掉上一次的产包结果与失败横幅，并在页面上留下可见反馈 —— 否则屏幕上
 *     留着的是**上一个来源**的结果（用户会以为它就是刚选的那个来源的）。
 *
 * 另有 F-5 的「三类已知有损」：它们在**导入前**就摆明（文件类分区不剥离明文 / 条目名中段
 * 反斜杠的跨平台落点 / prompts 的 systemPrompt 形状变化），只做可见性，不改引擎语义。
 */
import { useEffect, useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { ConfigManagerApi, ForeignImportResponse } from '../api.ts'
import type { UiT } from '../../ui/i18n.ts'
import {
  foreignAgentPrompt,
  foreignImportFailure,
  foreignLossyRows,
  foreignPathsText,
  foreignProducedSkips,
  foreignSourcesViewModel,
  type ForeignImportFailure,
  type ForeignSourceRow,
} from '../../ui/foreign-view.ts'
import { Badge, Banner, Button, Card, SectionTitle, Spinner, StatusDot, Stepper } from '../common/primitives/ui.tsx'
import { importStepperModel, type ImportStageKey } from '../../ui/import-stepper.ts'
import { ExpandChevron } from '../common/primitives/Icon.tsx'
import { Collapse } from '../common/primitives/Motion.tsx'
import { ProgressBar } from '../common/feedback/ProgressBar.tsx'
import { CopyButton } from '../common/primitives/CopyButton.tsx'
import { SkeletonList } from '../common/feedback/Skeleton.tsx'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { redact } from '../../security/redaction.ts'
import { beginFlight, isInFlight, useFlight } from '../in-flight.ts'
import { sectionLabeler } from '../common/data/section-labels.ts'
import css from '../config-manager.module.css'

export interface ForeignImportViewProps {
  api: ConfigManagerApi
  t: TranslateNS<'config-manager'>
  /** 渲染模型层的翻译器（来源名 / skip 码文案在那本字典里，见 t16） */
  uiT: UiT
  /**
   * 产包成功：把 zipPath 交给**既有导入向导**。
   *
   * 由上层（ConfigManagerSection）负责「写进 runStore.library.pendingZip 并切到导入面板」——
   * 复用产物库「一键导入」那条已被验证的通道（它连容器形态一起带过去），
   * 而不是在这里再造一条 seed 路径。
   */
  onReady: (result: ForeignImportResponse) => void
}

/** 阶段标签映射（复用导入向导 6 阶段标签，确保视觉连贯）。 */
function foreignStageLabels(t: TranslateNS<'config-manager'>): Record<ImportStageKey, string> {
  return {
    select: t('import.stage.select'),
    analyze: t('import.stage.analyze'),
    decide: t('import.stage.decide'),
    confirm: t('import.stage.confirm'),
    execute: t('import.stage.execute'),
    done: t('import.stage.done'),
  }
}

/** 来源表的一行：左勾选框 + 来源名，右主路径（完整命中路径放 title 悬停可见）。 */
function SourceRow(props: {
  row: ForeignSourceRow
  selected: boolean
  disabled: boolean
  uiT: UiT
  onSelect: (id: string) => void
}) {
  const { row, selected, disabled, uiT, onSelect } = props
  const allPaths = foreignPathsText(row, uiT)
  const primaryPath = row.paths.length > 0 ? redact(row.paths[0] as string) : allPaths
  return (
    <button
      type="button"
      className={css.sourceRow}
      data-selected={selected ? '' : undefined}
      data-disabled={disabled ? '' : undefined}
      disabled={disabled}
      aria-pressed={selected}
      title={allPaths}
      onClick={() => { onSelect(row.id) }}
    >
      <span className={css.sourceRowHead}>
        <span className={css.sourceCheck} data-checked={selected ? '' : undefined} aria-hidden="true" />
        <span className={css.sourceRowName}>{row.label}</span>
      </span>
      <span className={css.sourcePaths}>{primaryPath}</span>
    </button>
  )
}

/** 一条未迁移项：稳定机器码 + 人话（码本身可见，便于用户搜索 / 上报） */
function SkipLine(props: { code: string; text: string; meta: string }) {
  return (
    <li className={css.skipRow}>
      <span className={css.skipCode}>{props.code}</span>
      <span className={css.skipText}>{props.text}</span>
      {props.meta !== '' && <span className={css.skipMeta}>{props.meta}</span>}
    </li>
  )
}

/**
 * 来源选择页。
 *
 * 加载态与错误态都是**首屏**状态：检测失败时不留空白页，而是给出可重试的红色横幅
 * （否则用户看到的是一张空列表，会以为「本机什么都没装」——那是**假结论**）。
 */
export function ForeignImportView({ api, t, uiT, onReady }: ForeignImportViewProps) {
  const [vm, setVm] = useState<ReturnType<typeof foreignSourcesViewModel>>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  /**
   * 产包（`POST /foreign-import`）的在途态：**宿主写**（读外部 agent 目录 + 落一份 ZIP 到受控临时区），
   * 可能跑几十秒。切页会重建整棵面板，本地 state 一消失就能对同一份来源再点一次产包；
   * 所以走 `in-flight`（跨挂载保留、刷新即清）。结果经 `onReady` 写进 runStore，
   * 离页后到达也照样把导入向导接上——这正是「不能消失」的那一环。
   */
  const importing = useFlight('import.foreign')
  /**
   * 上一次导入失败（#134）：**带机器码**而不是一句 message。
   *
   * 宿主的 400 会带 `code`，字典里早有对应文案（`sessions-not-migrated` 等）——
   * 只显示 err.message 会让用户永远看不到「为什么这里没有会话」。
   */
  const [importFailure, setImportFailure] = useState<ForeignImportFailure | null>(null)
  /** 最近一次产包结果的跳过项与凭据引用（产包成功后仍显示，供用户在进向导前先看到） */
  const [produced, setProduced] = useState<ForeignImportResponse | null>(null)
  /** F-3：上一次的产包结果因输入变化被作废 —— 重置必须在 UI 上有反馈（绝不静默） */
  const [previewReset, setPreviewReset] = useState(false)
  const [showUndetected, setShowUndetected] = useState(false)
  const [lossyOpen, setLossyOpen] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    api.foreignSources().then(
      (res) => {
        if (cancelled) return
        setVm(foreignSourcesViewModel(res, uiT))
        setLoading(false)
      },
      (err: unknown) => {
        if (cancelled) return
        setLoadError(err instanceof Error ? err.message : String(err))
        setLoading(false)
      },
    )
    return () => { cancelled = true }
  }, [api, uiT, tick])

  const rows = vm?.rows ?? []
  const detectedRows = rows.filter((r) => r.found && !r.empty)
  const undetectedRows = rows.filter((r) => !r.found || r.empty)
  const selectedRow = rows.find((r) => r.id === selected) ?? null
  const stepperModel = importStepperModel(importing ? 'analyzing' : 'select')
  const stageLabelMap = foreignStageLabels(t)
  const currentStage = stepperModel.steps[stepperModel.index]!
  const producedSkips = foreignProducedSkips(produced?.skipped, uiT)
  /**
   * 三类已知有损的展示行（F-5）：尚未产包时 applicable=null（界面不渲染适用性徽章），
   * 产包后按包内分区逐条标注是否适用。判定全在 src/ui/foreign-view.ts 的纯函数里。
   */
  const lossyRows = foreignLossyRows(produced?.sections ?? null, uiT)

  /**
   * 作废上一次的产包结果（F-3）：任何输入变化都走这里。
   *
   * 「上一次的产包结果」与「上一次的失败横幅」都属于上一次输入 —— 只清 produced 而留着
   * 失败横幅，用户会把上一个来源的失败读成刚选的这个来源的失败。
   */
  const resetProduced = (): void => {
    if (produced !== null) setPreviewReset(true)
    setProduced(null)
    setImportFailure(null)
  }

  /** 切换来源：同一个来源重复点击不算输入变化（不重置，免得谎报「已作废」）。 */
  const handleSelect = (id: string): void => {
    if (id === selected) return
    setSelected(id)
    resetProduced()
  }

  /** 重新检测：检测结果本身也是输入（来源可能新增/消失），与切换来源同档作废旧结果。 */
  const handleRefresh = (): void => {
    resetProduced()
    setTick((n) => n + 1)
  }

  /** 产包 → 交给既有导入向导。 */
  const runImport = async (): Promise<void> => {
    if (selected === null || isInFlight('import.foreign')) return
    const endImport = beginFlight('import.foreign')
    setImportFailure(null)
    setProduced(null)
    setPreviewReset(false)
    try {
      const result = await api.foreignImport(selected)
      setProduced(result)
      // 交给上层 → 写进 runStore.library.pendingZip → 导入面板消费（复用既有通道）
      onReady(result)
    } catch (err) {
      // 码 → 字典文案（同一本 UiT 字典）；翻不出才回落后端 message（绝不吞掉原因）
      setImportFailure(foreignImportFailure(err, uiT))
    } finally {
      endImport()
    }
  }

  if (loading) {
    return (
      <div className={css.viewBody}>
        <div className={css.wizardStepperRow}>
          <Stepper
            steps={stepperModel.steps.map((s) => ({ key: s.key, label: stageLabelMap[s.key], state: s.state }))}
            ariaLabel={t('import.stepper.label', {
              current: stepperModel.index + 1,
              total: stepperModel.steps.length,
              label: stageLabelMap[currentStage.key],
            })}
          />
        </div>
        <SectionTitle title={t('foreign.source.title')} />
        <div className={css.foreignSubtitle}>
          <StatusDot kind="ok" />
          <span>{t('foreign.source.subtitle')}</span>
        </div>
        <div className={css.marketReviewPage}>
          {/* 来源卡还没到货：按来源卡（卡片列表）的形状铺骨架，不再只给一个居中转圈 */}
          <SkeletonList count={4} label={t('foreign.source.loading')} />
        </div>
      </div>
    )
  }

  return (
    <div className={css.viewBody}>
      <div className={css.wizardStepperRow}>
        <Stepper
          steps={stepperModel.steps.map((s) => ({ key: s.key, label: stageLabelMap[s.key], state: s.state }))}
          ariaLabel={t('import.stepper.label', {
            current: stepperModel.index + 1,
            total: stepperModel.steps.length,
            label: stageLabelMap[currentStage.key],
          })}
        />
      </div>

      <SectionTitle title={t('foreign.source.title')} tooltip={t('foreign.source.hint')} />

      <div className={css.foreignSubtitle}>
        <StatusDot kind="ok" />
        <span>{t('foreign.source.subtitle')}</span>
      </div>

      {loadError !== null && (
        <ErrorBanner
          error={loadError}
          onRetry={() => { setTick((n) => n + 1) }}
          t={uiT}
        />
      )}

      {loadError === null && vm !== null && !vm.anyFound && (
        <Banner kind="info">{t('foreign.source.empty')}</Banner>
      )}

      <div className={css.marketReviewPage}>
        <div className={css.sourceCard}>
          <div className={css.sourceCardHead}>
            <span className={css.sourceCardTitle}>{t('foreign.source.detectedTitle')}</span>
            <span className={css.sourceCardCount}>
              {t('foreign.source.detectedCount', { count: String(detectedRows.length) })}
            </span>
          </div>
          {detectedRows.length > 0 && (
            <div className={css.sourceList}>
              {detectedRows.map((row) => (
                <SourceRow
                  key={row.id}
                  row={row}
                  selected={selected === row.id}
                  disabled={false}
                  uiT={uiT}
                  onSelect={handleSelect}
                />
              ))}
            </div>
          )}
          {undetectedRows.length > 0 && (
            <div className={css.sourceUndetected}>
              <button
                type="button"
                className={css.sourceDisclosureBtn}
                aria-expanded={showUndetected}
                onClick={() => { setShowUndetected((prev) => !prev) }}
              >
                <ExpandChevron open={showUndetected} />
                <span>{t('foreign.source.undetectedToggle', { count: String(undetectedRows.length) })}</span>
              </button>
              <Collapse open={showUndetected}>
                <div className={css.sourceList}>
                  {undetectedRows.map((row) => (
                    <SourceRow
                      key={row.id}
                      row={row}
                      selected={false}
                      disabled={true}
                      uiT={uiT}
                      onSelect={handleSelect}
                    />
                  ))}
                </div>
              </Collapse>
            </div>
          )}
        </div>
      </div>

      {/* 三类已知有损（F-5）：默认收折成一行紧凑披露条，不把「重新检测 / 开始导入」挤出首屏；
          点开查看三条逐项说明，产包后逐条标注是否适用。 */}
      <div className={css.sourceDisclosure}>
        <button
          type="button"
          className={css.sourceDisclosureBtn}
          aria-expanded={lossyOpen}
          title={t('foreign.lossy.hint')}
          onClick={() => { setLossyOpen((prev) => !prev) }}
        >
          <ExpandChevron open={lossyOpen} />
          <span>{t('foreign.lossy.title')}</span>
        </button>
        <Collapse open={lossyOpen}>
          <ul className={css.skipList}>
            {lossyRows.map((row) => (
              <li key={row.kind} className={css.skipRow}>
                {row.applicable !== null && (
                  <Badge kind={row.applicable ? row.severity : 'info'}>
                    {row.applicable ? t('foreign.lossy.applies') : t('foreign.lossy.notApplies')}
                  </Badge>
                )}
                <span className={css.skipText} title={redact(row.detail)}>
                  <strong>{redact(row.title)}</strong>{' '}
                  {redact(row.detail)}
                </span>
              </li>
            ))}
          </ul>
          {vm !== null && vm.conflictPolicy !== null && (
            <div className={css.hint}>{t('foreign.conflict.policy')}</div>
          )}
        </Collapse>
      </div>

      {/* 选中来源的未迁移项：**在选它之后**才展开，避免六来源的码堆在一起淹没有效信息 */}
      {(() => {
        const row = selectedRow
        if (row === null || row.skips.length === 0) return null
        return (
          <Card>
            <div className={css.headRow}>
              <div className={css.groupLabel}>
                {t('foreign.skipped', { count: String(row.skips.length) })}
              </div>
              <span className={css.statusSpacer} />
              <CopyButton
                text={foreignAgentPrompt({ label: row.label, paths: row.paths, skips: row.skips }, uiT)}
                label={t('foreign.copyAgentPrompt')}
                t={t}
              />
            </div>
            <ul className={css.skipList}>
              {row.skips.map((s, i) => (
                <SkipLine
                  key={s.code + '-' + String(i)}
                  code={s.code}
                  // 文案来自字典（机器码 → 人话），渲染前过 redact 兜底（路径可能含用户名）
                  text={redact(s.text)}
                  meta={s.count !== undefined ? String(s.count) : ''}
                />
              ))}
            </ul>
          </Card>
        )
      })()}

      {/* F-3 的重置反馈：旧结果被输入变化作废时**必须说出来**，否则用户以为结果丢了 */}
      {previewReset && <Banner kind="info">{t('foreign.previewReset')}</Banner>}

      {/* 产包结果（成功后才出现）：让用户在进向导前先看到「包里有什么」 */}
      {produced !== null && (
        <Card>
          <div className={css.groupLabel}>{t('foreign.previewTitle')} <span className={css.hint}>{t('foreign.previewDryRun')}</span></div>
          <div className={css.statRow}>
            <Badge kind="ok">
              {t('foreign.previewSections', { sections: produced.sections.map(sectionLabeler(t)).join(' · ') })}
            </Badge>
            {produced.credentialRefs.length > 0
              ? <Badge kind="warn">{t('foreign.credentialRefs', { count: String(produced.credentialRefs.length) })}</Badge>
              : <Badge kind="info">{t('foreign.credentialRefsNone')}</Badge>}
          </div>
          {producedSkips.length > 0 && (
            <>
              <div className={css.headRow}>
                <div className={css.groupLabel}>
                  {t('foreign.skipped', { count: String(producedSkips.length) })}
                </div>
                <span className={css.statusSpacer} />
                <CopyButton
                  text={foreignAgentPrompt({
                    label: selectedRow?.label ?? redact(produced.source),
                    paths: produced.detectedPaths,
                    skips: producedSkips,
                  }, uiT)}
                  label={t('foreign.copyAgentPrompt')}
                  t={t}
                />
              </div>
              <ul className={css.skipList}>
                {producedSkips.map((s, i) => (
                  <SkipLine
                    key={s.code + '-' + String(i)}
                    code={s.code}
                    text={redact(s.text)}
                    meta={s.origin !== undefined ? redact(s.origin) : (s.count !== undefined ? String(s.count) : '')}
                  />
                ))}
              </ul>
            </>
          )}
        </Card>
      )}

      {importFailure !== null && (
        <Banner kind="error">
          {t('foreign.importFailed', { reason: redact(importFailure.text) })}
          {/* 稳定码保留给排查/上报：文案是人话，码是可搜索的锚点（未知码时它就是唯一信息） */}
          {importFailure.code !== null && <span className={css.skipCode}>{importFailure.code}</span>}
          {selectedRow !== null && (
            <>
              <span className={css.statusSpacer} />
              <CopyButton
                text={foreignAgentPrompt({
                  label: selectedRow.label,
                  paths: selectedRow.paths,
                  skips: selectedRow.skips,
                  failure: importFailure,
                }, uiT)}
                label={t('foreign.copyAgentPrompt')}
                t={t}
              />
            </>
          )}
        </Banner>
      )}

      {/* 打包中（稿 D 的 `packing` 态）：产包是**宿主写**，可能跑几十秒。
          此前除了按钮转圈没有任何页面级反馈，用户看不出「正在生成包」这件事发生过。
          与 library-pull 同一口径：宿主不回报打包进度（一次 RPC），所以只表达「在动」，
          **不编百分比**；包名也要等产包返回才知道（`result.name`），产包前不写占位文件名。
          不给「取消」——宿主没有中止能力，画一颗点了没用的按钮是假承诺。 */}
      {importing && (
        <Card>
          <div className={css.groupHeader}>
            <span className={css.groupLabel}>{t('foreign.packing.title')}</span>
            <span className={css.statusSpacer} />
            <Badge kind="info">{t('foreign.packing.badge')}</Badge>
          </div>
          <div className={css.pullMeta}>
            <span className={css.pullStatus}>
              <Spinner label={t('foreign.packing.title')} />
              <span>{selectedRow?.label ?? ''}</span>
            </span>
          </div>
          <ProgressBar event={null} active t={uiT} />
          <div className={css.hint}>{t('foreign.packing.hint')}</div>
        </Card>
      )}

      <div className={css.actionRow}>
        <Button onClick={handleRefresh} disabled={importing}>
          {t('foreign.action.refresh')}
        </Button>
        <span className={css.statusSpacer} />
        <Button variant="primary" loading={importing} onClick={() => { void runImport() }} disabled={selected === null}>
          {t('foreign.action.import')}
        </Button>
      </div>
    </div>
  )
}
