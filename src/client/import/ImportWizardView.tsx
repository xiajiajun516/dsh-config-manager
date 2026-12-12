/**
 * 导入九步向导（规范 §9 / §10 / §28，绑 src/ui/import-wizard.ts 的 ImportWizard 控制器）。
 *
 * 步骤（对齐 ui/types.ts 的 ImportStep）：
 *   Select ZIP → Analyzing → Compatibility → Preview
 *   → Resolve Conflicts（若有）→ Path Mapping（若有）→ Secrets 补录（若有）
 *   → Confirm → Importing → Result
 *
 * 安全/正确性约束（来自 ImportWizard 与 core）：
 *   - analyzeImport / createImportPlan 零写入（Dry Run 复用）；
 *   - executeImportPlan 必须 confirm=true（core 安全阀）；
 *   - 秘密补录值仅内存（secretInputs），经 HTTPS 请求体传给 Host，绝不落日志/落盘，
 *     **也绝不进入 sessionStorage**（m2 白名单剔除，刷新后 secrets 阶段要求重输）；
 *   - 默认整体回滚（rollbackOnError=true），用户在 Confirm 步可切换；
 *   - 整体加密容器（DCA1）密码只输入一次：选完 ZIP 即进入「解锁加密备份」
 *     （decrypt-archive）输入密码，Host 解锁时顺带解出内部凭据覆盖清单（refs）；
 *     该密码同时作为解密密码交给向导，无第二个密码校验页面（decrypt-archive 回归）。
 *
 * 数据流：本地文件 → api.upload → zipPath → wizard.selectZip/confirmCompatibility/
 *   setResolutions/setPathMappings/setSecretInputs → wizard.execute。
 * 中间阶段（conflicts/path-mapping/secrets）是 UI 层流程页，wizard 的 decisions 由
 * 对应组件收集后写入。
 *
 * m2：全部 UI 状态由模块级 runStore 持有（切 tab/关面板不重建、刷新恢复），
 * 控制器实例（ImportWizard）由 store 缓存复用；每次 wizard 动作后 syncWizard()
 * 把控制器快照镜像进 store（非敏感字段持久化）。
 */
import { useRef, useSyncExternalStore } from 'react'
import { importStepperModel, importStepperSource, type ImportStageKey } from '../../ui/import-stepper.ts'
import {
  importBasePathNotices, importItemCount, importPreviewStageAfter, isSkippablePluginInstall, pendingSecretRequests,
} from '../../ui/import-wizard.ts'
import { pickerSummary, sectionsFromPlan, type Selection } from '../../ui/selection-model.ts'
import { ReadOnlyPlanCard } from './import-gap-panels.tsx'
import {
  sessionFormatSkippedItems,
  type SessionFormatDisposition,
  type SessionFormatFacts,
} from '../../ui/session-format-disposition.ts'
import { sessionCompareFactsFromAnalysis } from '../../ui/session-compare-facts.ts'
import type { ImportPreviewSummary } from '../../ui/types.ts'
import type { ImportPlan } from '../../core/types.ts'
import type { UiT } from '../../ui/i18n.ts'
import type { ConfigManagerApi } from '../api.ts'
import type { TranslateNS } from '../client-types.ts'
import { runStore } from '../run-store.ts'
import { Badge, Banner, Button, Card, SectionTitle, Stepper } from '../common/primitives/ui.tsx'
import { PageFooter } from '../common/layout/index.ts'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { ContentPicker } from '../common/data/ContentPicker.tsx'
import { sectionLabeler } from '../common/data/section-labels.ts'
import { redact } from '../../security/redaction.ts'
import { fileSelectModel, shouldRenderSelect } from './import-file-select.ts'
import {
  AnalyzingStep, ConflictsStage, ConfirmStage, ConsultStage, DecryptArchiveStep,
  PathMappingStage, SecretsStage, SelectStep, SessionFormatDispositionField,
} from './import-wizard-steps.tsx'
import { CompatibilityStep, ImportingStep, ResultStep } from './import-wizard-outcome-steps.tsx'
import { useImportWizardController } from './use-import-wizard-controller.ts'
import css from '../config-manager.module.css'
export interface ImportWizardViewProps {
  api: ConfigManagerApi
  t: TranslateNS<'config-manager'>
}

/** 预览步第 1 页：迁移前咨询（只读结论 + 依据）。 */
function ContentSelectStage(props: {
  summary: ImportPreviewSummary
  /** 已自动重定基的基础路径（导出机 → 本机）；空 = 本次没有跨机重定基，不显示提示行 */
  rebaseNotices: { from: string; to: string }[]
  isEncrypted: boolean
  hasPlan: boolean
  nothingSelected: boolean
  selectionNodes: ReturnType<typeof sectionsFromPlan>
  selectionValue: Selection
  onSelectionChange: (next: Selection) => void
  error: string | null
  readOnlyPlan: ImportPlan | null
  /** T1：会话格式处置（选择 / 事实 / 是否已被宿主按 abort 拦下 / 实际跳过的会话条数） */
  sessionFormatDisposition: SessionFormatDisposition
  onSessionFormatDispositionChange: (next: SessionFormatDisposition) => void
  sessionFormatFacts: SessionFormatFacts | null
  sessionFormatBlocked: boolean
  sessionFormatSkipped: number
  onNext: () => void
  /** 阻断后重新生成计划（与「下一步」同一个动作，语义不同所以按钮文案不同） */
  onRetryPlan: () => void
  onReset: () => void
  apiT: UiT
  t: TranslateNS<'config-manager'>
}) {
  const {
    summary, rebaseNotices, isEncrypted, hasPlan, nothingSelected, selectionNodes, selectionValue, onSelectionChange,
    error, onNext, onReset, apiT, t, readOnlyPlan,
    sessionFormatDisposition, onSessionFormatDispositionChange, sessionFormatFacts, sessionFormatBlocked,
    sessionFormatSkipped, onRetryPlan,
  } = props
  return (
    <div className={css.viewBody}>
      <SectionTitle title={t('import.picker.title')} tooltip={t('import.picker.hint')} />
      <div className={css.statRow}>
        <Badge kind={summary.willChange > 0 ? 'info' : 'ok'}>{t('import.preview.willChange', { count: String(summary.willChange) })}</Badge>
        {summary.unchanged > 0 && <Badge kind="ok">{t('import.preview.unchanged', { count: String(summary.unchanged) })}</Badge>}
        {summary.settingsUpdates > 0 && <Badge kind="info">{t('import.preview.settings', { count: String(summary.settingsUpdates) })}</Badge>}
        {summary.pluginsToInstall > 0 && <Badge kind="info">{t('import.preview.plugins', { count: String(summary.pluginsToInstall) })}</Badge>}
        {summary.mcpAdds > 0 && <Badge kind="info">{t('import.preview.mcp', { count: String(summary.mcpAdds) })}</Badge>}
        {/* UI-25：提示词维度此前漏渲染（模型 ImportPreviewSummary.prompts 与字典 import.preview.prompts 都在） */}
        {summary.prompts > 0 && <Badge kind="info">{t('import.preview.prompts', { count: String(summary.prompts) })}</Badge>}
        {summary.pathMappingsNeeded > 0 && <Badge kind="warn">{t('import.preview.paths', { count: String(summary.pathMappingsNeeded) })}</Badge>}
        {summary.secretsNeeded > 0 && !isEncrypted && <Badge kind="warn">{t('import.preview.secrets', { count: String(summary.secretsNeeded) })}</Badge>}
        {summary.conflicts > 0 && <Badge kind="error">{t('import.preview.conflicts', { count: String(summary.conflicts) })}</Badge>}
        {isEncrypted && <Badge kind="error">🔒 {t('import.decrypt.badge')}</Badge>}
      </div>
      {isEncrypted && <Banner kind="warn">{t('import.decrypt.previewHint')}</Banner>}
      {/* T1：会话格式处置 —— 本机读不了的会话必须由用户显式决定（中止 / 跳过 / 仅提示） */}
      <SessionFormatDispositionField
        disposition={sessionFormatDisposition}
        onDispositionChange={onSessionFormatDispositionChange}
        facts={sessionFormatFacts}
        blocked={sessionFormatBlocked}
        t={t}
      />
      {sessionFormatSkipped > 0 && (
        <Banner kind="info">{t('import.sessionFormat.skipped', { count: String(sessionFormatSkipped) })}</Banner>
      )}
      {/* issue #45：跨机基础路径不同时自动重定基 —— 如实告诉用户「这一步不需要手工映射」 */}
      {rebaseNotices.map((notice) => (
        <Banner key={notice.from} kind="info">
          {t('import.preview.rebase', { from: redact(notice.from), to: redact(notice.to) })}
        </Banner>
      ))}
      {summary.needsRestart && <Banner kind="warn">{t('import.preview.restart')}</Banner>}
      <ReadOnlyPlanCard plan={readOnlyPlan} t={t} />
      {error !== null && <ErrorBanner error={error} onRetry={onNext} t={apiT} />}
      {hasPlan && (
        <Card className={css.optionsCard}>
          <ContentPicker
            nodes={selectionNodes}
            value={selectionValue}
            onChange={onSelectionChange}
            t={t}
            sectionLabel={sectionLabeler(t)}
            mode="import"
          />
        </Card>
      )}
      <PageFooter leading={<Button variant="ghost" onClick={onReset}>{t('common.back')}</Button>}>
        {/* 阻断态下「下一步」不再是导航，而是「按新处置重新生成计划」——同一个动作，
            但按钮文案必须说清楚，否则用户会以为点了它会带着 abort 继续往下走。 */}
        <Button
          variant="primary"
          disabled={nothingSelected}
          title={nothingSelected ? t('import.nothingSelected') : undefined}
          onClick={sessionFormatBlocked ? onRetryPlan : onNext}
        >
          {sessionFormatBlocked ? t('import.sessionFormat.retryPlan') : t('common.next')}
        </Button>
      </PageFooter>
    </div>
  )
}

function ImportWizardBody({ api, t }: ImportWizardViewProps) {
  const {
    imp,
    wizard,
    step,
    phase,
    progress,
    error,
    uploading,
    uploadPercent,
    uploadDone,
    running,
    rollbackOnError,
    conflictCollector,
    pathMappings,
    workspaceRoot,
    secretInputs,
    decryptRefs,
    isEncrypted,
    selectedPlan,
    selectionNodes,
    selectionValue,
    applicableIssues,
    excludedCount,
    nothingSelected,
    applyImportSelection,
    fileInput,
    setPhase,
    nextPhase,
    onPickFile,
    cancelPick,
    goPreview,
    backToCompatibility,
    planning,
    enterConflicts,
    finishConflicts,
    finishPathMapping,
    finishSecrets,
    onUnlockArchive,
    execute,
    skipCurrent,
    resetWizard,
    unlocking,
    archiveUnlockError,
    setArchiveUnlockError,
    archivePassword,
    setArchivePassword,
    consultReport,
    consultLoading,
    previewStage,
    setPreviewStage,
    sessionFormatDisposition,
    setSessionFormatDisposition,
    sessionFormatFacts,
    sessionFormatBlocked,
  } = useImportWizardController(api, t)

  /**
   * T1 的「实际跳过了几条会话」：
   *  - 只认 skip 处置（guide 下用户自己取消勾选不算「被处置跳过」，不能混为一谈）；
   *  - 口径与选择模型**同源**（sessionFormatSkippedItems 逐条筛「读不了 且 被排除」），
   *    所以界面上的数字与真正没导入的条目永远一致。
   */
  const sessionFormatSkipped = sessionFormatDisposition === 'skip'
    ? sessionFormatSkippedItems(imp.plan, selectionValue).length
    : 0

  // P3：逐会话比对事实（口径全在纯函数里；null = 没比对过，确认页整块不渲染）
  const sessionCompareFacts = sessionCompareFactsFromAnalysis(imp.analysis)

  // 计算当前渲染视图的唯一 key 与顺序，驱动步骤切换时的方向性滑入动效
  const viewMeta: { key: string; order: number } = shouldRenderSelect(step, phase)
    ? { key: 'select', order: 0 }
    : phase === 'decrypt-archive'
      ? { key: 'decrypt-archive', order: 1 }
      : step === 'analyzing'
        ? { key: 'analyzing', order: 2 }
        : step === 'compatibility'
          ? { key: 'compatibility', order: 3 }
          : step === 'preview' && phase === 'preview'
            ? (previewStage === 'consult' ? { key: 'preview:consult', order: 4 } : { key: 'preview:select', order: 5 })
            : phase === 'conflicts' && step === 'preview'
              ? { key: 'conflicts', order: 6 }
              : phase === 'path-mapping' && step === 'preview'
                ? { key: 'path-mapping', order: 7 }
                : phase === 'secrets' && step === 'preview'
                  ? { key: 'secrets', order: 8 }
                  : phase === 'confirm' && step === 'preview'
                    ? { key: 'confirm', order: 9 }
                    : step === 'importing'
                      ? { key: 'importing', order: 10 }
                      : { key: 'result', order: 11 }
  const transitionRef = useRef<{ key: string; order: number; dir: 'forward' | 'backward' | 'none' }>({
    key: viewMeta.key,
    order: viewMeta.order,
    dir: 'none',
  })
  // 同一视图 key 后续重渲染（如 consultLoading / planning 状态变化）必须保持同一 data-dir，
  // 否则 animation-name 从 forward 切回 none 会让已挂载节点重新从 opacity:0 闪播一次。
  if (transitionRef.current.key !== viewMeta.key) {
    const dir: 'forward' | 'backward' | 'none' =
      viewMeta.order > transitionRef.current.order
        ? 'forward'
        : viewMeta.order < transitionRef.current.order
          ? 'backward'
          : 'none'
    transitionRef.current = { key: viewMeta.key, order: viewMeta.order, dir }
  }
  const enterDir = transitionRef.current.dir

  const wrapStep = (node: JSX.Element): JSX.Element => (
    <div className={css.wizardStepStage}>
      <div key={viewMeta.key} className={css.wizardStepEnter} data-dir={enterDir}>
        {node}
      </div>
    </div>
  )

  /* ---------- 各步骤渲染 ---------- */

  // decrypt-archive（解锁整体加密容器）发生在任何分析之前（step 仍可能是 select）：
  // shouldRenderSelect 保证此时渲染解锁页而非文件选择页（import-decrypt-archive-render 回归）。
  if (shouldRenderSelect(step, phase)) {
    // 换选模型：由 store 的 selectedFileName/uploading 推导（import-file-reselection）
    return wrapStep(
      <SelectStep
        fileInput={fileInput}
        selectModel={fileSelectModel(imp.selectedFileName, uploading)}
        uploading={uploading}
        uploadPercent={uploadPercent}
        uploadDone={uploadDone}
        error={error}
        onCancel={cancelPick}
        onPickFile={(file) => { void onPickFile(file) }}
        onReset={resetWizard}
        apiT={api.t}
        t={t}
      />,
    )
  }

  if (step === 'analyzing') {
    return wrapStep(
      <AnalyzingStep
        progress={progress}
        error={error}
        errors={imp.errors}
        onReset={resetWizard}
        apiT={api.t}
      />,
    )
  }

  if (step === 'compatibility') {
    const analysis = imp.analysis
    if (analysis === null) return null
    return wrapStep(
      <CompatibilityStep
        analysis={analysis}
        itemCount={importItemCount(imp.plan)}
        sizeBytes={imp.selectedSize}
        error={error}
        busy={planning}
        onNext={() => { void goPreview() }}
        onReset={resetWizard}
        apiT={api.t}
        t={t}
      />,
    )
  }

  if (step === 'preview' && phase === 'preview') {
    /**
     * 摘要基于**裁剪后的子计划**（用户本次真的会导入的项）：徽章必须随勾选实时变化，
     * 否则「将变更 N 项」会与选择器 footer 的合计自相矛盾。路径数改用与 path-mapping
     * 阶段同一份数据（applicableIssues），不是整包的探测结果。
     */
    const summary: ImportPreviewSummary = {
      ...wizard.previewSummary(selectedPlan),
      pathMappingsNeeded: applicableIssues.length,
    }
    /**
     * 第 1 页：迁移前咨询（只读）—— 用户要求咨询**单独成页**，看完结论点「下一步」
     * 才进入「选择要导入的内容」。因此这里把咨询卡从内容选择页挪出来。
     */
    if (previewStage === 'consult') {
      return wrapStep(
        <ConsultStage
          consultLoading={consultLoading}
          consultReport={consultReport}
          error={error}
          onNext={() => { setPreviewStage(importPreviewStageAfter('next', previewStage)) }}
          onReset={backToCompatibility}
          apiT={api.t}
          t={t}
        />,
      )
    }
    return wrapStep(
      <ContentSelectStage
        summary={summary}
        rebaseNotices={importBasePathNotices(imp.plan)}
        isEncrypted={isEncrypted}
        hasPlan={imp.plan !== null}
        nothingSelected={nothingSelected}
        selectionNodes={selectionNodes}
        selectionValue={selectionValue}
        onSelectionChange={applyImportSelection}
        error={error}
        readOnlyPlan={imp.plan}
        sessionFormatDisposition={sessionFormatDisposition}
        onSessionFormatDispositionChange={setSessionFormatDisposition}
        sessionFormatFacts={sessionFormatFacts}
        sessionFormatBlocked={sessionFormatBlocked}
        sessionFormatSkipped={sessionFormatSkipped}
        onNext={() => {
          const next = nextPhase('preview')
          setPhase(next)
          if (next === 'conflicts') enterConflicts()
        }}
        onRetryPlan={() => { void goPreview() }}
        onReset={() => { setPreviewStage(importPreviewStageAfter('back', previewStage)) }}
        apiT={api.t}
        t={t}
      />,
    )
  }

  // 流程阶段页只在 wizard.step === 'preview' 时渲染：execute 开始后 step 变
  // importing/result，若 phase 仍是 confirm，必须让位给导入中/结果页（否则点「导入」
  // 无反应——confirm 页一直挡着，要回退一步才露出结果）。
  // 解密容器阶段（decrypt-archive）：发生在任何分析之前（step 可能仍是 select）。
  if (phase === 'decrypt-archive') {
    return wrapStep(
      <DecryptArchiveStep
        password={archivePassword}
        onPasswordChange={(next) => {
          setArchivePassword(next)
          setArchiveUnlockError(null)
        }}
        unlockError={archiveUnlockError}
        unlocking={unlocking}
        onUnlock={() => { void onUnlockArchive() }}
        onReset={resetWizard}
        apiT={api.t}
        t={t}
      />,
    )
  }

  if (phase === 'conflicts' && step === 'preview') {
    if (conflictCollector === null || imp.plan === null) return null
    return wrapStep(
      <ConflictsStage
        collector={conflictCollector}
        onChanged={() => {
          // 逐项决策实时持久化（非敏感），切 tab/刷新后可由 plan + 决策重建 collector
          if (imp.conflictCollector !== null) {
            runStore.patch({ import: { conflictResolutions: imp.conflictCollector.toResolutions() } })
          }
        }}
        onBack={() => { setPhase('preview') }}
        onNext={finishConflicts}
        t={t}
      />,
    )
  }

  if (phase === 'path-mapping' && step === 'preview') {
    return wrapStep(
      <PathMappingStage
        issues={applicableIssues}
        mappings={pathMappings}
        onMappingsChange={(mappings) => { runStore.patch({ import: { pathMappings: mappings } }) }}
        rootDir={workspaceRoot}
        onRootChange={(next) => { runStore.patch({ import: { workspaceRoot: next } }) }}
        onBack={() => { setPhase('preview') }}
        onNext={finishPathMapping}
        t={t}
        api={api}
      />,
    )
  }

  if (phase === 'secrets' && step === 'preview') {
    // 加密备份：解密已覆盖的凭据（decryptRefs）由备份密码恢复，不再要求补录
    // Phase 2：只补录**仍会导入**的凭据 —— 用户取消的插件不该再索要它的密钥
    return wrapStep(
      <SecretsStage
        missing={pendingSecretRequests(selectedPlan, decryptRefs)}
        value={secretInputs}
        onValueChange={(inputs) => { runStore.patch({ import: { secretInputs: inputs } }) }}
        onBack={() => { setPhase('preview') }}
        onNext={finishSecrets}
        t={t}
      />,
    )
  }

  if (phase === 'confirm' && step === 'preview') {
    /**
     * UI-14：确认页是最后一道闸门，必须能核对「将导入什么」——
     * 口径与选择器 footer **同源**（同一个 pickerSummary + 同一份 selectionNodes/selectionValue）。
     */
    return wrapStep(
      <ConfirmStage
        rollbackOnError={rollbackOnError}
        onRollbackChange={(v) => {
          wizard.setRollbackOnError(v)
          runStore.patch({ import: { rollbackOnError: v } })
        }}
        isEncrypted={isEncrypted}
        decryptRefs={decryptRefs}
        summary={pickerSummary(selectionValue, selectionNodes)}
        excludedCount={excludedCount}
        running={running}
        nothingSelected={nothingSelected}
        error={error}
        sessionFormatDisposition={sessionFormatDisposition}
        onSessionFormatDispositionChange={setSessionFormatDisposition}
        sessionFormatFacts={sessionFormatFacts}
        sessionFormatBlocked={sessionFormatBlocked}
        sessionFormatSkipped={sessionFormatSkipped}
        sessionCompareFacts={sessionCompareFacts}
        onBack={() => { setPhase('preview') }}
        onExecute={() => { void execute() }}
        apiT={api.t}
        t={t}
      />,
    )
  }

  if (step === 'importing') {
    // 执行日志与跳过按钮的判定已下沉（ui/import-wizard.ts）：
    // 跳过 = 宿主 kill 该插件子进程 + 清理半装状态 → 该项标记 user-skipped → 继续其余项。
    return wrapStep(
      <ImportingStep
        progress={progress}
        isPluginInstall={isSkippablePluginInstall(progress?.detail, running, imp.skipRequested)}
        skipRequested={imp.skipRequested}
        running={running}
        error={error}
        errors={imp.errors}
        onSkip={() => { void skipCurrent() }}
        onRetry={() => { void execute() }}
        apiT={api.t}
        t={t}
      />,
    )
  }

  if (step === 'result') {
    const result = imp.result
    if (result === null) return null
    // 重试：只重跑「失败 + 用户跳过」的项（ReportView 内联报告已有明细）。
    // plan 传**裁剪后的子计划**：收尾清单（需重启 / 需补录）只列本次真的导入的项 ——
    // 整份计划会让用户看到自己取消掉的分区。
    return wrapStep(
      <ResultStep
        result={result}
        plan={selectedPlan}
        retryable={wizard.retryableCount()}
        running={running}
        excludedCount={excludedCount}
        error={error}
        onReset={resetWizard}
        onRetry={() => { void execute({ retry: true }) }}
        apiT={api.t}
        t={t}
      />,
    )
  }

  return null
}

/* ---------- 外层包装：向导步骤条（2026-09 UX 重构） ---------- */

/** 阶段标签映射（import.stage.* 字典键；key 来自 import-stepper.ts 的 ImportStageKey）。 */
function stageLabels(t: TranslateNS<'config-manager'>): Record<ImportStageKey, string> {
  return {
    select: t('import.stage.select'),
    analyze: t('import.stage.analyze'),
    decide: t('import.stage.decide'),
    confirm: t('import.stage.confirm'),
    execute: t('import.stage.execute'),
    done: t('import.stage.done'),
  }
}

/**
 * 导入向导（外层包装）：顶部步骤条（用户视角 6 阶段：选择→分析→预览与决策→确认→执行→完成）
 * + 原向导体（ImportWizardBody 零改动）。步骤条为只读指示器：跟随 wizard.step/phase
 * 推进（映射纯函数 importStepperModel，node 单测覆盖），不提供点击跳转。
 */
export function ImportWizardView(props: ImportWizardViewProps) {
  const { t } = props
  const state = useSyncExternalStore(runStore.subscribe, runStore.getSnapshot)
  const imp = state.import
  // 阶段输入的选择规则见 ui/import-stepper.ts（step 进 importing/result 时以 step 为准，
  // 否则执行中与完成后都会卡在「4 确认」——用户报告）
  const model = importStepperModel(importStepperSource(imp.step, imp.phase))
  const labels = stageLabels(t)
  const current = model.steps[model.index]!
  return (
    <>
      <div className={css.wizardStepperRow}>
        <Stepper
          steps={model.steps.map((s) => ({ key: s.key, label: labels[s.key], state: s.state }))}
          ariaLabel={t('import.stepper.label', {
            current: model.index + 1,
            total: model.steps.length,
            label: labels[current.key],
          })}
        />
      </div>
      <ImportWizardBody {...props} />
    </>
  )
}
