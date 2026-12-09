/**
 * 「我的配置」上传 / 更新向导 —— **页面级**（定稿裁决 3：不用 Modal）。
 *
 * t49 物理拆分时它还是弹窗；M-4 定稿（2026-12-09）改成整块页面：与「装回本地」同形态，
 * 由 `MyConfigsView` 在 `uploadOpen` 时整块取代列表视图。五步 = 选包 → 校验 → 表单 → 上传 → 完成
 * （稿 `market-upload.html` 的 6 态：pick / invalid / form / update / updating / done）。
 *
 * 本文件只做编排 + 渲染；「条目信息」表单段在 `MyConfigsWizardForm.tsx`（`my-configs-split.test.ts`
 * 钉死每个子组件 < 320 行）。向导全量状态是受控 prop，所有状态迁移与请求（校验/上传/更新/重试收录）
 * 都在 MyConfigsView.tsx；PR 链接来源优先级复用 ../../ui/overview/my-configs-view.ts 的 myPrLinkSource。
 *
 * 诚实占位（2026-12-09，稿未覆盖实现能力）：`meUpload` 是**一次请求**，宿主不回报分区级进度，
 * 因此 updating 态只显示「上传中」与一句说明 —— 不画分区进度条与执行日志（那会是假控件）。
 */
import { useState } from 'react'
import type { ChangeEvent } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { ListingStatusResponse } from '../../market/my-repo.ts'
import { redact } from '../../security/redaction.ts'
import { myPrLinkSource } from '../../ui/overview/my-configs-view.ts'
import { Badge, Banner, Button, SectionTitle, Spinner, Stepper } from '../common/primitives/ui.tsx'
import { myConfigFormValid } from './my-configs-view.ts'
import type { AutoFieldBadge, MyConfigForm, MyWizardState } from './my-configs-view.ts'
import { MyConfigsWizardForm } from './MyConfigsWizardForm.tsx'
import css from '../config-manager.module.css'

/** 五步（顺序即 Stepper 顺序；稿 `market-upload.html` 的步骤条逐字）。 */
const STEP_KEYS = ['pick', 'validate', 'form', 'upload', 'done'] as const
type WizardStepKey = (typeof STEP_KEYS)[number]

/** 步骤 → 字典键（渲染处不拼字符串，拼错在编译期就红）。 */
const STEP_LABEL: Record<WizardStepKey, 'myconfigs.wizard.step.pick' | 'myconfigs.wizard.step.validate' | 'myconfigs.wizard.step.form' | 'myconfigs.wizard.step.upload' | 'myconfigs.wizard.step.done'> = {
  pick: 'myconfigs.wizard.step.pick',
  validate: 'myconfigs.wizard.step.validate',
  form: 'myconfigs.wizard.step.form',
  upload: 'myconfigs.wizard.step.upload',
  done: 'myconfigs.wizard.step.done',
}

export interface MyConfigsWizardProps {
  /** 向导全量状态（受控：容器经 restoreMyWizard/myWizardRef 装配） */
  wizard: MyWizardState
  /** 收录任务实时状态（结果卡的 pending/failed 分支 + PR 链接优先来源） */
  listingStatus: ListingStatusResponse | null
  /** 市场字典（与 MyConfigsView 同一个 t） */
  t: TranslateNS<'config-manager-market'>
  /** 隐藏 file input（选 zip；由容器持有） */
  fileInput: { current: HTMLInputElement | null }
  /** 系统自动字段徽章（容器用 autoFieldBadges 装配） */
  autoBadges: readonly AutoFieldBadge[]
  /** 关闭向导（返回列表；容器负责重置向导会话） */
  onClose: () => void
  /** 选完 zip（容器负责上传 + 自动校验） */
  onPickFile: (file: File | undefined) => void
  /** 表单字段更新 + 实时校验 */
  onFormField: (field: keyof MyConfigForm, value: string) => void
  /** 一键上传 / 一键更新 */
  onRunUpload: () => void
  /** 取消更新：向导回到「一键上传」初始态（页面保持打开） */
  onCancelUpdate: () => void
  /**
   * 结果卡「重新收录」。**返回 Promise**：重试是一次网络往返 + 重新轮询，
   * 本组件要等它结束才放开按钮（此前返回 void，调用方只能 `void onRelist(...)`，
   * 点击后按钮毫无变化，用户会以为没点上而连点）。
   */
  onRelist: (itemId: string) => Promise<void>
  /** 重选 zip：update 轻量重置（保留预填表单）/ upload 完全重置 */
  onReset: () => void
}

export function MyConfigsWizard({
  wizard, listingStatus, t, fileInput, autoBadges,
  onClose, onPickFile, onFormField, onRunUpload, onCancelUpdate, onRelist, onReset,
}: MyConfigsWizardProps) {
  /**
   * 「重新收录」的在途态。是**一次点击的瞬时 UI 态**，不是向导的领域状态
   * （向导状态仍全部归容器），所以留在本组件里；等 Promise 落定即放开。
   */
  const [relisting, setRelisting] = useState(false)
  const runRelist = (itemId: string): void => {
    if (relisting) return
    setRelisting(true)
    // 失败文案由容器统一走常驻 Toast（runRelist 内部已 catch），这里只管收尾
    void onRelist(itemId).finally(() => { setRelisting(false) })
  }

  /** PR 链接（优先实时任务状态；收录完成后由轮询补上，或直接取同步结果） */
  const prLink = ((): { url: string; label: string } | null => {
    // 来源优先级（实时任务状态 → 向导结果）在 src/ui/overview/my-configs-view.ts 的 myPrLinkSource
    const source = myPrLinkSource(listingStatus, wizard.result)
    if (source === null) return null
    return {
      url: source.url,
      label: source.number !== null
        ? t('myconfigs.result.pr', { number: String(source.number) })
        : t('myconfigs.result.openPr'),
    }
  })()

  const done = wizard.result !== null && wizard.result.ok
  /** 当前步骤索引（done 优先：结果卡一旦落地，步骤条就停在「完成」） */
  const stepIndex = done ? 4
    : wizard.running ? 3
      : wizard.step === 'form' ? 2
        : wizard.step === 'validate' ? 1
          : 0
  const stepperSteps = STEP_KEYS.map((key, index) => ({
    key,
    label: t(STEP_LABEL[key]),
    state: (index < stepIndex ? 'done' : index === stepIndex ? 'current' : 'todo') as 'done' | 'current' | 'todo',
  }))

  /** 标题块（稿每个状态一个 sy-head；标题随状态走，不写死） */
  const heading = ((): { title: string; meta: string } => {
    if (done) {
      return {
        title: t('myconfigs.wizard.done.title'),
        meta: t('myconfigs.wizard.done.meta', { name: wizard.form.name, version: wizard.result?.version ?? '' }),
      }
    }
    if (wizard.running) {
      return { title: t('myconfigs.wizard.updating.title'), meta: t('myconfigs.wizard.updating.meta', { name: wizard.fileName ?? '' }) }
    }
    if (wizard.step === 'form' && wizard.mode === 'update') {
      return { title: t('myconfigs.wizard.update.title'), meta: t('myconfigs.wizard.update.meta', { name: wizard.form.name }) }
    }
    if (wizard.step === 'form') {
      return { title: t('myconfigs.wizard.form.title'), meta: t('myconfigs.wizard.form.meta', { name: wizard.fileName ?? '' }) }
    }
    if (wizard.validationError !== null) {
      return { title: t('myconfigs.wizard.invalid.title'), meta: t('myconfigs.wizard.invalid.meta', { name: wizard.fileName ?? '' }) }
    }
    return { title: t('myconfigs.wizard.pick.title'), meta: t('myconfigs.wizard.pick.meta') }
  })()

  const busy = wizard.running || wizard.validating
  /** 隐藏 file input（选包步与 update 表单步共用同一个 ref） */
  const filePicker = (
    <input
      ref={fileInput}
      type="file"
      accept=".zip,application/zip"
      className={css.hiddenFile}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        const picked = event.target.files?.[0]
        event.target.value = ''
        onPickFile(picked)
      }}
    />
  )

  return (
    <div className={css.marketReviewPage}>
      <div className={css.wizardStepperRow}>
        <Stepper
          steps={stepperSteps}
          ariaLabel={t('review.stepAria', { current: String(stepIndex + 1), total: String(STEP_KEYS.length) })}
        />
      </div>
      <div className={css.marketReviewScroll}>
        <SectionTitle title={heading.title} subtitle={heading.meta} />

        {/* pick：选包（稿 pick 态） */}
        {!done && !wizard.running && wizard.step === 'select' && (
          <>
            {filePicker}
            <div className={css.actionRow}>
              <Button
                variant="primary"
                disabled={wizard.running}
                onClick={() => { fileInput.current?.click() }}
                title={t('myconfigs.upload.selectHint')}
              >
                {t('myconfigs.upload.select')}
              </Button>
            </div>
            <Banner kind="info">{t('myconfigs.wizard.pick.info')}</Banner>
          </>
        )}

        {/* validate：校验中 / 校验未通过（稿 invalid 态） */}
        {!done && !wizard.running && wizard.step === 'validate' && (
          <>
            {wizard.validating ? (
              <div className={css.statRow}>
                <Spinner label={t('myconfigs.wizard.validate.running')} />
                <span className={css.hint}>{t('myconfigs.wizard.validate.running')}</span>
              </div>
            ) : (
              wizard.validationError !== null && (
                <>
                  <Banner kind="error">
                    {t('myconfigs.wizard.invalid.banner', { reason: redact(wizard.validationError) })}
                  </Banner>
                  <span className={css.hint}>{t('myconfigs.upload.validateSecrets')}</span>
                </>
              )
            )}
          </>
        )}

        {/* form / update：条目信息（表单段已拆到 MyConfigsWizardForm） */}
        {!done && !wizard.running && wizard.step === 'form' && (
          <MyConfigsWizardForm
            wizard={wizard}
            t={t}
            busy={busy}
            autoBadges={autoBadges}
            fileInput={fileInput}
            onPickFile={onPickFile}
            onFormField={onFormField}
            onReset={onReset}
          />
        )}

        {/* updating：上传中（稿 updating 态；实现只有一次请求，不画分区进度与日志） */}
        {!done && wizard.running && (
          <div className={css.statRow}>
            <Spinner label={t('myconfigs.wizard.updating.title')} />
            <span className={css.hint}>{t('myconfigs.upload.run')}</span>
          </div>
        )}

        {/* done：上传完成（稿 done 态：结果卡 + 打开 PR / 完成） */}
        {done && wizard.result !== null && (
          <>
            <div className={css.statRow}>
              <Badge kind="ok">{t('myconfigs.result.version', { version: wizard.result.version })}</Badge>
              <Badge kind="info">{t('myconfigs.result.sha256', { hash: wizard.result.sha256 })}</Badge>
              <Badge kind="info">{t('myconfigs.result.sections', { sections: wizard.result.sections.join(', ') })}</Badge>
            </div>
            {/* 收录状态：pending=后台处理中（轮询中）；failed=失败可重试；done=已提交（PR 链接）。
                R-16：失败**原因**改由常驻 Toast 送达（见 notifyListingFailure），此处保留徽章 + 重试按钮 */}
            {wizard.result.listing === 'pending' && (
              <div className={css.statRow}>
                {listingStatus !== null && listingStatus.listing === 'failed' ? (
                  <>
                    <Badge kind="error">{t('myconfigs.result.listingFailed')}</Badge>
                    <Button variant="danger" loading={relisting} onClick={() => { runRelist(wizard.result!.itemId) }}>
                      {t('myconfigs.result.relist')}
                    </Button>
                  </>
                ) : (
                  <Badge kind="info">{t('myconfigs.result.listingPending')}</Badge>
                )}
              </div>
            )}
            <div className={css.actionRow}>
              <Badge kind="info">{t('myconfigs.result.repo')}</Badge>
              <Button href={wizard.result.repoUrl}>{t('myconfigs.result.openRepo')}</Button>
              {prLink !== null && <Button href={prLink.url}>{prLink.label}</Button>}
            </div>
          </>
        )}
      </div>

      {/* 动作行（稿每态一条；「返回我的配置」是共同出口） */}
      <div className={css.actionRow}>
        {wizard.step === 'select' && !done && !wizard.running && (
          <Button onClick={onClose}>{t('myconfigs.wizard.back')}</Button>
        )}
        {wizard.step === 'validate' && !done && !wizard.running && (
          <>
            <Button disabled={busy} onClick={onReset}>{t('myconfigs.upload.reselect')}</Button>
            <span className={css.statusSpacer} />
            <Button onClick={onClose}>{t('myconfigs.wizard.back')}</Button>
          </>
        )}
        {wizard.step === 'form' && !done && !wizard.running && (
          <>
            {wizard.mode === 'update'
              ? <Button disabled={busy} onClick={onCancelUpdate}>{t('common.cancel')}</Button>
              : <Button disabled={busy} onClick={onReset}>{t('myconfigs.upload.reselect')}</Button>}
            <span className={css.statusSpacer} />
            <Button
              variant="primary"
              loading={wizard.running}
              disabled={
                wizard.validated !== true || wizard.zipPath === null
                || !myConfigFormValid(wizard.formErrors)
              }
              onClick={() => { onRunUpload() }}
            >
              {wizard.mode === 'update' ? t('myconfigs.update.run') : t('myconfigs.upload.run')}
            </Button>
          </>
        )}
        {wizard.running && (
          <>
            <span className={css.statusSpacer} />
            <Button disabled loading>{t('myconfigs.wizard.step.upload')}</Button>
          </>
        )}
        {done && (
          <>
            <span className={css.statusSpacer} />
            <Button variant="primary" onClick={onClose}>{t('myconfigs.wizard.done.finish')}</Button>
          </>
        )}
      </div>
    </div>
  )
}
