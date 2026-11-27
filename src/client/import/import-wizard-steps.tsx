/**
 * 导入向导的各步骤视图（每个步骤一个具名子组件）
 *
 * t45 物理拆分：从 client/import/ImportWizardView.tsx 抽出。
 * 职责：只做渲染与交互接线（业务派生在 src/ui/import-wizard.ts，状态在 use-import-wizard-controller.ts）。
 * 行为与视觉保持不变（JSX 逐字搬运，仅参数化）。
 */
import type { ChangeEvent, MutableRefObject } from 'react'
import { useEffect, useRef, useState } from 'react'
import { ConflictCollector } from '../../ui/conflict-view.ts'
import {
  dangerConflicts,
  defaultDangerResolutions,
  pendingDangerAdoptions,
  resolveDangerAdoptions,
} from '../../ui/import-extras-view.ts'
import type { DangerConflictView } from '../../ui/import-extras-view.ts'
import { mergeSecretInput } from '../../ui/import-wizard.ts'
import type { ImportAnalysis, ImportPlan, PathMapping } from '../../core/types.ts'
import type { ConsultReport } from '../../core/migration-consult.ts'
import type { TranslateNS } from '../client-types.ts'
import type { UiT } from '../../ui/i18n.ts'
import type { PathBrowsePort } from './PathPickerDialog.tsx'
import {
  Badge, Banner, Button, Card, Checkbox, Empty, SectionTitle,
} from '../common/ui.tsx'
import { Skeleton } from '../common/Skeleton.tsx'
import { ImportIcon } from '../common/Icon.tsx'
import { ErrorBanner, ErrorList } from '../common/ErrorBanner.tsx'
import { CopyButton } from '../common/CopyButton.tsx'
import {
  SESSION_FORMAT_DOCTOR_COMMAND,
  sessionFormatNewest,
  type SessionFormatFacts,
} from '../../ui/session-format-disposition.ts'
import type { SessionFormatDisposition } from '../../core/types.ts'
import type { SessionCompareFacts } from '../../ui/session-compare-facts.ts'
import { ProgressBar } from '../common/ProgressBar.tsx'
import type { RunProgress } from '../common/progress-view.ts'
import { ConflictList } from './ConflictList.tsx'
import { ConfirmDialog } from '../common/ConfirmDialog.tsx'
import { PathMappingForm } from './PathMappingForm.tsx'
import { ConsultCard } from '../consult/ConsultCard.tsx'
import { browseLabelKey, consumePickedFile } from './import-file-select.ts'
import { redact } from '../../security/redaction.ts'
import css from '../config-manager.module.css'
/**
 * 密钥补录表单（仅内存收集，值不外泄；onChange 写入 store 的仅内存字段）。
 *
 * 受控组件（UI-06）：输入值直接来自 store 的 `secretInputs` —— 本组件**不自己持有**输入
 * 状态。原因：该页是可来回切换的中间步骤，组件会随阶段切换卸载重挂；若以本地 state 为准，
 * 「上一步」再回来会显示空输入框而提交集合里仍是旧值（看到的值 ≠ 提交的值），
 * 且在空表上编辑任一字段会把其它 ref 已填的值丢掉。合并一律经 mergeSecretInput（src/ui）。
 */
export function SecretsForm({
  missing,
  value,
  t,
  onChange,
}: {
  missing: { ref: string; required: boolean }[]
  /** 当前提交集合（store 的 secretInputs；唯一事实） */
  value: Record<string, string>
  t: TranslateNS<'config-manager'>
  onChange: (inputs: Record<string, string>) => void
}) {
  const setRef = (ref: string, next: string): void => {
    onChange(mergeSecretInput(value, ref, next))
  }
  return (
    <div className={css.secretsList}>
      {missing.length === 0 && <Empty>{t('import.secrets.none')}</Empty>}
      {missing.map((s) => (
        <label key={s.ref} className={css.field}>
          <span className={css.fieldLabel}>
            {s.ref} {s.required ? t('import.secrets.required') : t('import.secrets.optional')}
          </span>
          <input
            type="password"
            className={css.input}
            autoComplete="off"
            value={value[s.ref] ?? ''}
            onChange={(e: ChangeEvent<HTMLInputElement>) => { setRef(s.ref, e.target.value) }}
          />
        </label>
      ))}
    </div>
  )
}

/**
 * 导入执行日志面板（importing 步骤进度条下方）：展示导入过程中执行的命令
 * （逐计划项操作 `▶/✓/⚠/✗/–` + 子进程命令行 `$ dsh plugin …`）。
 * - 数据来自 Host RunRegistry（经 /progress 轮询回传），行文本仅非敏感内容，
 *   渲染前再过 redact() 兜底（安全不变量：UI 展示文本先脱敏）；
 * - 限高内滚（logScroll）；**智能自动滚动**：仅当用户贴近底部时跟随最新行；
 *   用户向上滚动查看历史时不强制拉回，改显示「↓ 新输出」提示，点击再滚到底部；
 * - memo 自定义比较：lines 数组为同一引用被 append（RunState.log push 不换引用），
 *   按引用浅比较无法感知新行 —— 比较长度 + t 引用，避免整页轮询反复重渲染整个列表。
 */
export function SelectStep(props: {
  fileInput: MutableRefObject<HTMLInputElement | null>
  selectModel: { selectedName: string | null }
  uploading: boolean
  error: string | null
  onCancel: () => void
  onPickFile: (file: File | undefined) => void
  onReset: () => void
  apiT: UiT
  t: TranslateNS<'config-manager'>
}) {
  const { fileInput, selectModel, uploading, error, onCancel, onPickFile, onReset, apiT, t } = props
  return (
    <div className={`${css.viewBody} ${css.sparseFill}`}>
      <SectionTitle title={t('import.select.title')} tooltip={t('import.select.hint')} />
      <input
        ref={fileInput}
        type="file"
        accept=".zip,application/zip"
        className={css.hiddenFile}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          // 恒清空 input value → 同一文件再次选择也会触发 onChange（同文件换选）
          const file = consumePickedFile(e.target.files?.[0], e.target)
          void onPickFile(file)
        }}
      />
      {/* 投放容器（W3 R-1）：只承载图标与主按钮，不做拖拽（宿主没有 drop 能力，
          写「拖拽到此处」就是承诺做不到的事）；点击目标仍是那颗唯一的主按钮。 */}
      <div className={css.dropZone}>
        <ImportIcon size={22} className={css.dropZoneIcon} />
        <Button
          variant="primary"
          loading={uploading}
          onClick={() => { fileInput.current?.click() }}
        >
          {t(browseLabelKey(selectModel.selectedName !== null))}
        </Button>
      </div>
      {selectModel.selectedName !== null && (
        /* 已选文件是**值**，不是说明：用徽章承载（原先是一句「已选择：xxx」），
           data-testid 保持不变以便既有守卫继续定位。 */
        <div className={css.statRow} data-testid="import-selected-file">
          <Badge kind="info">{t('import.select.file', { name: selectModel.selectedName })}</Badge>
        </div>
      )}
      {selectModel.selectedName !== null && (
        <div className={css.actionRow} style={{ marginBottom: 0 }}>
          <Button variant="ghost" onClick={onCancel}>
            {t('import.select.cancel')}
          </Button>
        </div>
      )}
      {error !== null && <ErrorBanner error={error} onRetry={onReset} t={apiT} />}
    </div>
  )
}

/** 分析中（step=analyzing）：进度条 + 错误。 */
export function AnalyzingStep(props: {
  progress: RunProgress | null
  error: string | null
  errors: string[]
  onReset: () => void
  apiT: UiT
}) {
  const { progress, error, errors, onReset, apiT } = props
  return (
    <div className={css.viewBody}>
      <ProgressBar event={progress} active t={apiT} />
      {error !== null && <ErrorBanner error={error} onRetry={onReset} t={apiT} />}
      <ErrorList errors={errors} />
    </div>
  )
}

/** 兼容性结论（step=compatibility）。 */
export function ConsultStage(props: {
  consultLoading: boolean
  consultReport: ConsultReport | null
  error: string | null
  onNext: () => void
  onReset: () => void
  apiT: UiT
  t: TranslateNS<'config-manager'>
}) {
  const { consultLoading, consultReport, error, onNext, onReset, apiT, t } = props
  return (
    <div className={css.viewBody}>
      <SectionTitle title={t('import.preview.title')} tooltip={t('import.consult.hint')} />
      {consultLoading && <Skeleton shape="line" count={5} label={apiT('consult.loading')} />}
      {consultReport !== null && <ConsultCard report={consultReport} t={apiT} />}
      {!consultLoading && consultReport === null && error === null && (
        <Banner kind="info">{t('import.consult.unavailable')}</Banner>
      )}
      {error !== null && <ErrorBanner error={error} onRetry={onNext} t={apiT} />}
      <div className={css.actionRow}>
        <Button variant="ghost" onClick={onReset}>{t('import.select.reselect')}</Button>
        <Button variant="primary" onClick={onNext}>
          {t('common.next')}
        </Button>
      </div>
    </div>
  )
}

/** 预览步第 2 页：选择要导入的内容（分区 → 最小单元）+ 预览摘要徽章。 */
export function DecryptArchiveStep(props: {
  password: string
  onPasswordChange: (next: string) => void
  unlockError: string | null
  unlocking: boolean
  onUnlock: () => void
  onReset: () => void
  apiT: UiT
  t: TranslateNS<'config-manager'>
}) {
  const { password, onPasswordChange, unlockError, unlocking, onUnlock, onReset, apiT, t } = props
  return (
    <div className={css.viewBody}>
      {/* 解锁卡（W3 R-3）：徽章 / 标题 / 密码 / 动作收进同一张卡，屏幕上只剩一个黑底主按钮。
          机制句只进标题 title（DESIGN §7：说明性文案不进正文）。 */}
      <Card className={css.optionsCard}>
        <div className={css.statRow}>
          <Badge kind="error">🔒 {t('import.decrypt.badge')}</Badge>
        </div>
        <SectionTitle title={t('import.decryptArchive.title')} tooltip={t('import.decryptArchive.hint')} />
        <input
          type="password"
          className={css.input}
          autoComplete="off"
          placeholder={t('import.decryptArchive.passwordPlaceholder')}
          value={password}
          onChange={(e: ChangeEvent<HTMLInputElement>) => { onPasswordChange(e.target.value) }}
        />
        {unlockError !== null && <ErrorBanner error={unlockError} t={apiT} />}
        <div className={css.actionRow} style={{ marginBottom: 0 }}>
          <Button variant="ghost" onClick={onReset}>{t('import.select.reselect')}</Button>
          <Button
            variant="primary"
            loading={unlocking}
            disabled={password === ''}
            onClick={onUnlock}
          >
            {t('import.decryptArchive.unlock')}
          </Button>
        </div>
      </Card>
    </div>
  )
}

/** 冲突解决（phase=conflicts）。 */
export function ConflictsStage(props: {
  /** 当前导入计划（危险目标与缺省跳过都从计划项读，判据在 src/ui/import-extras-view.ts） */
  plan: ImportPlan | null
  collector: ConflictCollector
  onChanged: () => void
  onBack: () => void
  onNext: () => void
  t: TranslateNS<'config-manager'>
}) {
  const { plan, collector, onChanged, onBack, onNext, t } = props
  /**
   * 危险目标 = `Conflict` + `severity:'error'`：**缺省跳过**，改成写入必须逐项确认（§3p.1）。
   * 这里在挂载时就把缺省决策显式落下 —— 冲突页的「下一步」以 `hasUnresolved` 为闸门，
   * 留空会让用户被迫为每个危险项点一下才知道它被跳过了；而「什么都不做 = 安全的那一边」。
   *
   * 2026-11-27 起宿主把它们降级成 `Update` + `warning`（`core.extras.dangerousTargetNotice`），
   * 冲突页不再出现这些行 ⇒ `dangerViews` 通常为空。留着这套分支只为旧计划（升级前生成、
   * 仍留在持久化状态里）还能照旧逐项确认。
   */
  const dangerViews = dangerConflicts(plan)
  useEffect(() => {
    const defaults = defaultDangerResolutions(plan)
    let applied = false
    for (const [id, resolution] of Object.entries(defaults)) {
      // 只补未决策的：用户已选「使用备份」（或上一轮回填）时不覆盖
      if (collector.decisionOf(id) === null) {
        collector.resolve(id, resolution)
        applied = true
      }
    }
    if (applied) onChanged()
    // 只在进入本步时落缺省；之后用户的每次改动都由 ConflictList 自己上报
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 已在弹窗里放行过的危险项（避免「下一步」反复弹同一个窗） */
  const confirmedRef = useRef<Set<string>>(new Set())
  /** 待确认的危险写入（null = 弹窗未打开） */
  const [adopting, setAdopting] = useState<DangerConflictView[] | null>(null)
  /** 弹窗内逐条勾选（缺省全勾：用户是主动选了「使用备份」才走到这里的） */
  const [checks, setChecks] = useState<Record<string, boolean>>({})

  const handleNext = (): void => {
    const pending = pendingDangerAdoptions(
      dangerViews,
      (id) => collector.decisionOf(id),
      confirmedRef.current,
    )
    if (pending.length === 0) {
      onNext()
      return
    }
    setChecks(Object.fromEntries(pending.map((v) => [v.itemId, true])))
    setAdopting(pending)
  }

  const bootCriticalCount = adopting?.filter((v) => v.bootCritical).length ?? 0

  return (
    <div className={css.viewBody}>
      <SectionTitle title={t('import.conflicts.title')} />
      <ConflictList
        collector={collector}
        t={t}
        onChanged={onChanged}
      />
      <div className={css.actionRow}>
        <Button variant="ghost" onClick={onBack}>{t('common.back')}</Button>
        <Button variant="primary" disabled={collector.hasUnresolved} onClick={handleNext}>
          {t('common.next')}
        </Button>
      </div>

      {/* 可执行面的二次确认（§3j）：逐条勾选，缺省全勾；danger 样式，取消不写任何东西 */}
      <ConfirmDialog
        open={adopting !== null}
        danger
        title={t('import.extras.danger.title', { count: String(adopting?.length ?? 0) })}
        message={t('import.extras.danger.message', {
          count: String(adopting?.length ?? 0),
          bootCritical: String(bootCriticalCount),
        })}
        confirmLabel={t('import.extras.danger.confirm')}
        cancelLabel={t('common.cancel')}
        closeLabel={t('common.close')}
        onCancel={() => { setAdopting(null) }}
        onConfirm={() => {
          if (adopting === null) return
          const outcome = resolveDangerAdoptions(
            adopting.map((v) => ({ itemId: v.itemId, checked: checks[v.itemId] !== false })),
          )
          for (const id of outcome.reverted) collector.resolve(id, 'keepCurrent')
          for (const id of outcome.adopted) confirmedRef.current.add(id)
          onChanged()
          setAdopting(null)
          onNext()
        }}
      >
        <div className={css.checkboxRow}>
          {adopting?.map((v) => (
            <div key={v.itemId} className={css.reportProblemHead}>
              <Checkbox
                checked={checks[v.itemId] !== false}
                onChange={(next) => { setChecks((prev) => ({ ...prev, [v.itemId]: next })) }}
                label={v.path}
              />
              {v.bootCritical && <Badge kind="warn">{t('import.extras.danger.bootCritical')}</Badge>}
              <span className={css.hint}>{redact(v.description)}</span>
            </div>
          ))}
        </div>
      </ConfirmDialog>
    </div>
  )
}

/** 路径映射（phase=path-mapping）。 */
export function PathMappingStage(props: {
  issues: ImportAnalysis['pathIssues']
  mappings: PathMapping[]
  onMappingsChange: (next: PathMapping[]) => void
  /** 「导入到 <目录>」（P4；空串 = 不推导） */
  rootDir: string
  onRootChange: (next: string) => void
  onBack: () => void
  onNext: () => void
  t: TranslateNS<'config-manager'>
  /** 「选择本机路径」弹窗的数据源（宿主只读列举端点） */
  api: PathBrowsePort
}) {
  const { issues, mappings, onMappingsChange, rootDir, onRootChange, onBack, onNext, t, api } = props
  return (
    <div className={css.viewBody}>
      <SectionTitle title={t('import.paths.title')} tooltip={t('import.paths.hint')} />
      <PathMappingForm
        issues={issues}
        initial={mappings}
        rootDir={rootDir}
        onRootChange={onRootChange}
        t={t}
        onChange={onMappingsChange}
        api={api}
      />
      <div className={css.actionRow}>
        <Button variant="ghost" onClick={onBack}>{t('common.back')}</Button>
        <Button variant="primary" onClick={onNext}>{t('common.next')}</Button>
      </div>
    </div>
  )
}

/** 凭据补录（phase=secrets）。 */
export function SecretsStage(props: {
  missing: { ref: string; required: boolean }[]
  value: Record<string, string>
  onValueChange: (next: Record<string, string>) => void
  onBack: () => void
  onNext: () => void
  t: TranslateNS<'config-manager'>
}) {
  const { missing, value, onValueChange, onBack, onNext, t } = props
  return (
    <div className={css.viewBody}>
      <SectionTitle title={t('import.secrets.title')} tooltip={t('import.secrets.hint')} />
      <SecretsForm
        missing={missing}
        value={value}
        t={t}
        onChange={onValueChange}
      />
      <div className={css.actionRow}>
        <Button variant="ghost" onClick={onBack}>{t('common.back')}</Button>
        <Button variant="primary" onClick={onNext}>{t('common.next')}</Button>
      </div>
    </div>
  )
}

/**
 * 会话格式处置三选一（T1）—— 导入预览页与最终确认页**共用同一个组件**。
 *
 * 为什么必须有它：DSH 读到「非本 build 的会话格式版本」会**静默跳过**（不报错、不在工作区
 * 列表里），而本插件是逐字节搬运，所以用户必须能在导入前显式决定：中止（缺省，零写入）/
 * 跳过这些会话（其余照常导入）/ 仅提示照常导入。三选一 + 结果回显缺一不可。
 *
 * 判据全部来自 `src/ui/session-format-disposition.ts`（与宿主 409 判定同一个纯函数）：
 * 组件只做渲染，不自己判断「读不了」。
 */
export function SessionFormatDispositionField(props: {
  disposition: SessionFormatDisposition
  onDispositionChange: (next: SessionFormatDisposition) => void
  /** 单元级事实（本机版本未知 / 没有读不了的会话 → null：整个控件不渲染） */
  facts: SessionFormatFacts | null
  /** 宿主已按 abort 拒绝过本次计划生成（渲染阻断态说明） */
  blocked: boolean
  t: TranslateNS<'config-manager'>
}) {
  const { disposition, onDispositionChange, facts, blocked, t } = props
  if (facts === null) return null
  const newest = sessionFormatNewest(facts) ?? facts.target
  const options: { value: SessionFormatDisposition; label: string; hint: string }[] = [
    { value: 'abort', label: t('import.sessionFormat.option.abort'), hint: t('import.sessionFormat.hint.abort') },
    { value: 'skip', label: t('import.sessionFormat.option.skip'), hint: t('import.sessionFormat.hint.skip') },
    { value: 'guide', label: t('import.sessionFormat.option.guide'), hint: t('import.sessionFormat.hint.guide') },
  ]
  return (
    <Card className={css.optionsCard}>
      <div className={css.groupLabel}>{t('import.sessionFormat.title')}</div>
      {blocked && <Banner kind="error">{t('import.sessionFormat.blocked')}</Banner>}
      <Banner kind="warn">
        {t('import.sessionFormat.summary', {
          count: String(facts.unreadable.length),
          newer: String(newest),
          target: String(facts.target),
        })}
      </Banner>
      {facts.unsampled !== undefined && facts.unsampled > 0 && (
        <div className={css.hint}>
          {t('import.sessionFormat.sampled', { checked: String(facts.inspected ?? 0), skipped: String(facts.unsampled) })}
        </div>
      )}
      <div className={css.conflictOptions}>
        {options.map((opt) => (
          <label key={opt.value} className={css.radioLabel}>
            <input
              type="radio"
              name="session-format-disposition"
              checked={disposition === opt.value}
              onChange={() => { onDispositionChange(opt.value) }}
            />
            <span>{opt.label}</span>
          </label>
        ))}
      </div>
      <div className={css.hint}>{options.find((o) => o.value === disposition)?.hint ?? ''}</div>
      {/* 升级/重导出的指引 + 可复制命令：三种处置下都摆出来（guide 不阻塞，但也需要它）。
          两条 <li> 自身就是完整指令，不再加「怎么让这些对话可见」这层分组标题。 */}
      <ul className={css.reportList}>
        <li>{t('import.sessionFormat.guide.upgrade', { newer: String(newest), target: String(facts.target) })}</li>
        <li>{t('import.sessionFormat.guide.doctor')}</li>
      </ul>
      <div className={css.actionRow}>
        <code className={css.hint}>{SESSION_FORMAT_DOCTOR_COMMAND}</code>
        <CopyButton text={SESSION_FORMAT_DOCTOR_COMMAND} label={t('import.sessionFormat.guide.copy')} t={t} />
      </div>
    </Card>
  )
}

/**
 * 会话逐条比对（P3）的确认页摘要 —— 只回答一句：**这次导入会覆盖掉本机多少新内容**。
 *
 * 为什么不做成「每条会话一行」的清单：确认页要让人一眼做决定，明细在下方内容选择器里
 * （每条会话项已带 verdict 标记）。这里只摆数字：比对了多少、几态各多少、会覆盖多少、
 * 包内缺哪些附件。facts=null（旧包/未选会话/适配器不提供）时**整块不渲染** ——
 * 「没比过」绝不能显示成「全部一致」。
 */
export function SessionCompareField(props: {
  facts: SessionCompareFacts | null
  t: TranslateNS<'config-manager'>
}) {
  const { facts, t } = props
  if (facts === null || facts.compared === 0) return null
  const { counts, overwrite } = facts
  const missing = facts.attachmentsMissing
  return (
    <Card className={css.optionsCard}>
      <div className={css.groupLabel}>{t('import.sessionCompare.title')}</div>
      <div className={css.hint}>
        {t('import.sessionCompare.summary', {
          compared: String(facts.compared),
          identical: String(counts.identical),
          packAhead: String(counts.packAhead),
          localAhead: String(counts.localAhead),
          diverged: String(counts.diverged),
          fresh: String(counts.fresh),
        })}
      </div>
      {/* 这句是本功能存在的理由：数字必须具体到「几条会话、几条消息」 */}
      {overwrite.units > 0 && (
        <Banner kind="warn">
          {t('import.sessionCompare.overwrite', {
            units: String(overwrite.units),
            events: String(overwrite.events),
          })}
        </Banner>
      )}
      {missing.length > 0 && (
        <Banner kind="warn">
          {t('import.sessionCompare.attachmentsMissing', {
            count: String(missing.length),
            ids: missing.slice(0, 3).map((id) => id.slice(0, 19)).join(', '),
          })}
        </Banner>
      )}
      {counts.unreadable > 0 && (
        <div className={css.hint}>
          {t('import.sessionCompare.unreadable', { count: String(counts.unreadable) })}
        </div>
      )}
      {facts.skipped > 0 && (
        <div className={css.hint}>
          {t('import.sessionCompare.sampled', { compared: String(facts.compared), skipped: String(facts.skipped) })}
        </div>
      )}
      <div className={css.hint}>{t('import.sessionCompare.hint')}</div>
    </Card>
  )
}

/** 确认（最后一道闸门，phase=confirm）。 */
export function ConfirmStage(props: {
  rollbackOnError: boolean
  onRollbackChange: (next: boolean) => void
  isEncrypted: boolean
  decryptRefs: string[]
  summary: { sections: number; units: number }
  excludedCount: number
  running: boolean
  nothingSelected: boolean
  error: string | null
  /** T1：会话格式处置（当前选择 / setter / 事实 / 是否被宿主按 abort 拦过） */
  sessionFormatDisposition: SessionFormatDisposition
  onSessionFormatDispositionChange: (next: SessionFormatDisposition) => void
  sessionFormatFacts: SessionFormatFacts | null
  sessionFormatBlocked: boolean
  /** skip 处置下**实际未导入**的会话条数（与选择模型同源；>0 时逐条回显） */
  sessionFormatSkipped: number
  /** P3：逐会话比对摘要（null = 没比对过，整块不渲染） */
  sessionCompareFacts: SessionCompareFacts | null
  onBack: () => void
  onExecute: () => void
  apiT: UiT
  t: TranslateNS<'config-manager'>
}) {
  const {
    rollbackOnError, onRollbackChange, isEncrypted, decryptRefs, summary, excludedCount,
    running, nothingSelected, error,
    sessionFormatDisposition, onSessionFormatDispositionChange, sessionFormatFacts, sessionFormatBlocked,
    sessionFormatSkipped, sessionCompareFacts,
    onBack, onExecute, apiT, t,
  } = props
  return (
    <div className={css.viewBody}>
      <Card className={css.optionsCard}>
        {/* UI-13：提示语必须随「失败时整体回滚」勾选状态切换 ——
            该复选框可取消，取消后仍承诺「失败时整体回滚」是自相矛盾的文案 */}
        <Banner kind="info">
          {rollbackOnError ? t('import.confirm.warning') : t('import.confirm.warningNoRollback')}
        </Banner>
        {isEncrypted && decryptRefs.length > 0 && (
          <Banner kind="ok">{t('import.confirm.encrypted', { count: String(decryptRefs.length) })}</Banner>
        )}
        {/* UI-14：将导入的合计 + 被取消勾选的项数 —— 两个**计数**，做成并列徽章
            （原先两行说明句；计数属结构化信息，不需要句子外壳）。 */}
        <div className={css.statRow}>
          <Badge kind="info">
            {t('picker.summaryImport', {
              sections: String(summary.sections),
              units: String(summary.units),
            })}
          </Badge>
          {excludedCount > 0 && (
            <Badge kind="warn">{t('import.excludedByUser', { count: String(excludedCount) })}</Badge>
          )}
        </div>
        {/* T1：确认页是最后一道闸门 —— 处置选择在这里仍可改（改完点「确认导入」时会用新处置
            重新生成计划，abort 仍然在计划阶段被拦住）。 */}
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
        {/* P3：本机同名会话逐条比对（会覆盖多少 / 包内缺哪些附件） */}
        <SessionCompareField facts={sessionCompareFacts} t={t} />
        <Checkbox
          checked={rollbackOnError}
          onChange={onRollbackChange}
          label={t('import.rollbackOnError')}
        />
        <div className={css.actionRow}>
          <Button variant="ghost" onClick={onBack}>{t('common.back')}</Button>
          {/* m3-lock：进行中禁用「确认导入」，防止重复启动；
              空选择同样禁用（UI-05：不让「什么都没勾」走完最后一道闸门） */}
          <Button variant="primary" disabled={running || nothingSelected} onClick={onExecute}>
            {t('import.confirm.execute')}
          </Button>
        </div>
      </Card>
      {error !== null && <ErrorBanner error={error} onRetry={onExecute} t={apiT} />}
    </div>
  )
}

