/**
 * 上传 / 更新向导的「条目信息」面板（M-4 页面版，2026-12-09 从 MyConfigsWizard.tsx 抽出）。
 *
 * 为什么单独成文件：`my-configs-split.test.ts` 钉死每个子组件 < 320 行 —— 向导从 Modal 改成
 * 页面级之后多了 Stepper / 标题块 / 动作行，表单段必须独立，否则又长回单体。
 *
 * 本文件只渲染表单（含 update 模式的「选择新 ZIP」入口）与系统自动字段徽章；状态与校验全在容器。
 */
import type { ChangeEvent } from 'react'
import type { TranslateNS } from '../client-types.ts'
import { redact } from '../../security/redaction.ts'
import { Badge, Banner, Button, Field } from '../common/primitives/ui.tsx'
import type { AutoFieldBadge, MyConfigForm, MyWizardState } from './my-configs-view.ts'
import css from '../config-manager.module.css'

export interface MyConfigsWizardFormProps {
  /** 向导全量状态（只读：step 恒为 'form' 时由容器装配进来） */
  wizard: MyWizardState
  /** 市场字典 */
  t: TranslateNS<'config-manager-market'>
  /** 校验中 / 上传中：字段与按钮一并禁用 */
  busy: boolean
  /** 系统自动字段徽章 */
  autoBadges: readonly AutoFieldBadge[]
  /** 隐藏 file input（update 模式的「选择新 ZIP」用同一个 ref） */
  fileInput: { current: HTMLInputElement | null }
  /** 选完 zip（容器负责上传 + 自动校验） */
  onPickFile: (file: File | undefined) => void
  /** 表单字段更新 + 实时校验 */
  onFormField: (field: keyof MyConfigForm, value: string) => void
  /** 重选 zip（upload 轻量重置 / update 保留预填） */
  onReset: () => void
}

export function MyConfigsWizardForm({
  wizard, t, busy, autoBadges, fileInput, onPickFile, onFormField, onReset,
}: MyConfigsWizardFormProps) {
  return (
    <>
      {/* update 模式：表单页内嵌「选择新 ZIP」入口（选中自动校验，通过后才可一键更新） */}
      {wizard.mode === 'update' && (
        <>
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
          <div className={css.actionRow}>
            <Button variant="primary" disabled={busy} onClick={() => { fileInput.current?.click() }}>
              {t('myconfigs.update.selectZip')}
            </Button>
            {wizard.zipPath !== null && (
              <Button disabled={busy} onClick={onReset}>{t('myconfigs.upload.reselect')}</Button>
            )}
          </div>
          {wizard.fileName !== null && wizard.zipPath !== null && (
            <div className={css.statRow}>
              <Badge kind="info">{t('myconfigs.upload.selected', { name: wizard.fileName })}</Badge>
            </div>
          )}
          <Banner kind="info">{t('myconfigs.wizard.update.info')}</Banner>
        </>
      )}
      {wizard.validated && (
        <div className={css.statRow}>
          <Badge kind="ok">{t('myconfigs.upload.validateOk')}</Badge>
          {wizard.fileName !== null && <Badge kind="info">{wizard.fileName}</Badge>}
        </div>
      )}
      {wizard.validationError !== null && <Banner kind="error">{redact(wizard.validationError)}</Banner>}
      {/* 说明文案走 Field 的 tooltip（挂在标签上），不塞进字段体内：塞进去等于放进 <label>，
          悬停/点击标签会连带作用到说明上。 */}
      <Field label={t('myconfigs.upload.form.name')}>
        <input
          className={css.input}
          aria-label={t('myconfigs.upload.form.name')}
          value={wizard.form.name}
          onChange={(event) => { onFormField('name', event.target.value) }}
        />
        {wizard.formErrors.name !== null && <span className={css.formError}>{redact(wizard.formErrors.name)}</span>}
      </Field>
      <Field label={t('myconfigs.upload.form.description')}>
        <textarea className={css.input} value={wizard.form.description} onChange={(event) => { onFormField('description', event.target.value) }} />
      </Field>
      <Field label={t('myconfigs.upload.form.categories')}>
        <input className={css.input} value={wizard.form.categories} onChange={(event) => { onFormField('categories', event.target.value) }} />
      </Field>
      {/* F6 发布模式：迁移（全带）/ 分享（自动排除敏感分区 + 强制隐私拦截）—— 复用既有 conflictOptions/radioLabel 单选样式 */}
      <Field
        label={t('myconfigs.upload.mode.title')}
        tooltip={wizard.form.publishMode === 'share'
          ? t('myconfigs.upload.mode.shareHint')
          : undefined}
      >
        <div className={css.conflictOptions}>
          {([
            ['migrate', t('myconfigs.upload.mode.migrate')],
            ['share', t('myconfigs.upload.mode.share')],
          ] as const).map(([value, label]) => (
            <label key={value} className={css.radioLabel}>
              <input
                type="radio"
                name="my-config-publish-mode"
                checked={wizard.form.publishMode === value}
                disabled={busy}
                onChange={() => { onFormField('publishMode', value) }}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </Field>
      {/* 系统自动字段（id/author/version/updatedAt 徽章，无需填写） */}
      <span className={css.groupLabel}>{t('myconfigs.upload.form.autoTitle')}</span>
      <div className={css.statRow}>
        {autoBadges.map((badge) => (
          <Badge key={badge.field} kind="info">{badge.label}{t('common.labelSeparator')}{badge.autoText}</Badge>
        ))}
      </div>
    </>
  )
}
