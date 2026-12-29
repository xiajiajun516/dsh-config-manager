/**
 * t42 物理拆分（从 SyncSettingsView.tsx 拆出的渲染段，同领域目录平铺；v2 第 5 步主文件改名 SyncPanel.tsx）。
 *
 * 约定：只接收「渲染所需的数据 + 回调」；React 状态、副作用与网络调用仍由
 * SyncPanel 持有（单一状态源）；可测纯逻辑在 src/ui/sync-settings-view.ts。
 */
import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { UiT } from '../../ui/i18n.ts'
import { Badge, Banner, Button, Checkbox } from '../common/primitives/ui.tsx'
import { Modal } from '../common/primitives/Modal.tsx'
import { Select } from '../common/primitives/Select.tsx'
import { SYNC_CREDENTIAL_REF, SYNC_WEBDAV_CREDENTIAL_REF } from './sync-api.ts'
import type { SyncApi, SyncStatusResponse } from './sync-api.ts'
import { SyncRepositoryPicker } from './SyncRepositoryPicker.tsx'
import {
  cloudIssueKey, cloudSecretRefName, GIT_HOST_PRESETS, gitHostPresetById, gitHostPresetIdForUrl,
  isGitHubRepoUrl, presetById, presetIdForUrl, privateRepoHint,
  S3_PROVIDER_LABEL_KEY, SYNC_CHANNEL_LABEL_KEY, WEBDAV_PRESETS,
} from './sync-view.ts'
import { GIST_LARGE_SECTION_HINT_KEY } from './sync-view.ts'
import type { GithubLoginView } from './sync-view.ts'
import { S3_PROVIDERS, validateGitBranchInput } from '../../ui/sync-settings-view.ts'
import type { CloudFormIssue, SyncFormSnapshot } from '../../ui/sync-settings-view.ts'
import css from '../config-manager.module.css'

/**
 * 静默自动保存的「已保存」徽章在弹窗里停留多久（ms）。
 * 入场 180ms 淡入（--cm-motion-base），2.4s 是「够看清、又不碍着继续输入」的停留长度。
 */
const SAVED_TICK_MS = 2400

/** 通道配置弹窗的表单字段补丁（onFormChange 入参：git/webdav + 云端点两组）。 */
export type ChannelFormPatch = {
  repoUrl?: string
  gitSubdir?: string
  gitBranch?: string
  token?: string
  webdavUrl?: string
  webdavUsername?: string
  webdavPassword?: string
  s3Provider?: string
  s3Endpoint?: string
  s3Region?: string
  s3Bucket?: string
  s3Prefix?: string
  s3AccessKeyId?: string
  s3PathStyle?: boolean
  s3Secret?: string
  gistId?: string
  gistApiBaseUrl?: string
  gistFilePrefix?: string
  gistToken?: string
}

/**
 * 通道配置弹窗（**按打开它的通道**渲染 git / webdav / s3 / gist 四选一表单 + GitHub 登录 + 保存）。
 * 弹窗内不再提供通道切换（子 tab 已移除）：换通道 = 回页面上点另一张通道卡的「配置」。
 * 拆出的职责单元只接收「渲染所需数据 + 回调」：`onFormChange` 由父组件实现为
 * 「patch 表单 + 防抖自动保存」—— 防抖定时器与卸载 flush 仍归父组件（单一状态源）。
 */
export function ChannelConfigDialog({ open, onClose, api, t, uiT, form, cloudIssues, busy, savingConfig, statusInfo, githubSignedIn, saveTick, githubView, onFormChange, onGithubStart, onGithubCancel }: {
  open: boolean
  onClose: () => void
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  uiT: UiT
  /**
   * 当前激活通道的**完整表单快照**（git / webdav / s3 / gist 四组字段都在内）。
   * 为什么整份传入而不是逐个 prop：加一条通道就要在 props 里再铺 7~10 行，弹窗与壳层同时膨胀；
   * `SyncFormSnapshot` 是 ui 层既有契约（组装与校验都以它为准），这里只做渲染。
   */
  form: SyncFormSnapshot
  /** 云端点表单的校验问题（git/webdav 恒为空表）：内联横幅逐条给出可读原因，绝不渲染裸码 */
  cloudIssues: readonly CloudFormIssue[]
  busy: boolean
  savingConfig: boolean
  statusInfo: SyncStatusResponse | null
  githubSignedIn: boolean | null
  /**
   * 静默自动保存的成功计数（父组件每次保存成功 +1）。
   * 为什么用计数而不是布尔：连续改字段会连着保存多次，每次都要重新闪一次徽章；
   * 布尔在「已经显示」的状态下无法区分第二次保存。
   */
  saveTick: number
  githubView: GithubLoginView
  onFormChange: (patch: ChannelFormPatch) => void
  onGithubStart: () => void
  onGithubCancel: () => void
}) {
  const channel = form.channel
  const {
    repoUrl, gitSubdir, gitBranch, token, webdavUrl, webdavUsername, webdavPassword,
    s3Provider, s3Endpoint, s3Region, s3Bucket, s3Prefix, s3AccessKeyId, s3PathStyle, s3Secret,
    gistId, gistApiBaseUrl, gistFilePrefix, gistToken,
  } = form
  /** 密钥槽位引用名（与宿主 cloudSecretRef 同构；只用于提示文案，值从不经过前端） */
  const cloudSecretRef = cloudSecretRefName(channel)
  /** 分支草稿是否非法（与后端 normalizeGitBranch 同规则）；非法时内联红字并停止自动保存。 */
  const gitBranchInvalid = channel === 'git' && !validateGitBranchInput(gitBranch).ok
  const [gitPresetOverride, setGitPresetOverride] = useState<string | null>(null)
  const inferredGitPreset = gitHostPresetIdForUrl(repoUrl)
  const activeGitPreset = repoUrl.trim() === '' ? (gitPresetOverride ?? inferredGitPreset) : inferredGitPreset
  const activeGitPresetMeta = gitHostPresetById(activeGitPreset)
  const showGitHubAuth = isGitHubRepoUrl(repoUrl) && (repoUrl.trim() !== '' || activeGitPreset === 'github' || activeGitPreset === 'custom')
  const activeGitTokenHintKey = activeGitPresetMeta.tokenHintKey
  const activeGitPlaceholder = activeGitPresetMeta.placeholder

  /**
   * 静默自动保存的可见回执（四通道共用）：每来一个新的 saveTick 就闪一次「已保存」，SAVED_TICK_MS 后隐藏。
   * 用 ref 记住已消费的 tick —— 弹窗关着时到达的 tick 不会在下次打开时误闪，窗口内重复保存只重置计时。
   */
  const [savedVisible, setSavedVisible] = useState(false)
  // 初始值取挂载瞬间的 tick：弹窗关着时到达的保存不会在下次打开时误闪
  const consumedTickRef = useRef(saveTick)
  useEffect(() => {
    if (saveTick <= 0 || saveTick === consumedTickRef.current) return
    consumedTickRef.current = saveTick
    setSavedVisible(true)
    const timer = setTimeout(() => { setSavedVisible(false) }, SAVED_TICK_MS)
    return () => { clearTimeout(timer) }
  }, [saveTick])
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('channel.title')}
      size="lg"
      busy={savingConfig}
    >
      <Modal.Header
        title={t('channel.title')}
        closeLabel={t('common.close')}
        onClose={onClose}
        closeDisabled={savingConfig}
        // 通道身份徽章 + 弹窗级说明：贴在标题右边，不单独成行
        // （子 tab 已移除，弹窗只配置**打开它的那条通道** —— 通道切换在页面的两张通道卡上做）
        trailing={<>
          <Badge kind="info">{t(SYNC_CHANNEL_LABEL_KEY[channel])}</Badge>
          {/* 自动保存的可见回执：改动即存此前完全静默；徽章只闪 2.4s，不占正文行
              （原「立即保存」按钮与它的 ⓘ 已删：表单本来就自动保存，重复的凭据说明已在各密钥字段旁） */}
          {savedVisible && <span className={css.savedTick}><Badge kind="ok">{t('config.savedTick')}</Badge></span>}
        </>}
      />
      <Modal.Body scroll>

    {/* 私有仓库强制提示：仅 git 通道适用 */}
    {channel === 'git' && <Banner kind="warn">{privateRepoHint(uiT)}</Banner>}

      {/* git 通道分支 */}
      {channel === 'git' && (
        <>
          <span className={css.groupLabel}>{t('config.title')}</span>
          {/* Git 托管方预设（custom / GitHub / GitCode）：不改持久化 schema，以 repoUrl 为唯一真值 */}
          <div className={css.controlRow}>
            <Select
              value={activeGitPreset}
              disabled={busy}
              ariaLabel={t('git.hostPreset')}
              onChange={(next) => {
                setGitPresetOverride(next)
                const preset = gitHostPresetById(next)
                if (preset.url !== '' && gitHostPresetIdForUrl(repoUrl) !== next) {
                  onFormChange({ repoUrl: preset.url })
                } else if (next === 'github' && !isGitHubRepoUrl(repoUrl)) {
                  onFormChange({ repoUrl: '' })
                }
              }}
              options={GIT_HOST_PRESETS.map((preset) => ({ value: preset.id, label: t(preset.labelKey) }))}
            />
          </div>
          {/* 仓库选择器：仅 GitHub 托管方适用（手填地址仍保留在下方 —— ssh、本地路径、不在列表里的仓库都得能填） */}
          {showGitHubAuth && (
            <SyncRepositoryPicker
              open={open}
              api={api}
              t={t}
              repoUrl={repoUrl}
              signedIn={githubSignedIn}
              busy={busy}
              onPick={(cloneUrl) => { onFormChange({ repoUrl: cloneUrl }) }}
            />
          )}
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('config.repoUrlHint')}>{t('config.repoUrl')}</span>
            <input aria-label={t('config.repoUrl')}
              type="text"
              className={css.input}
              value={repoUrl}
              placeholder={activeGitPlaceholder}
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                setGitPresetOverride(null)
                onFormChange({ repoUrl: e.target.value }) // 改动自动保存（防抖；关闭设置页不丢输入）
              }}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('config.gitSubdirHint')}>{t('config.gitSubdir')}</span>
            <input aria-label={t('config.gitSubdir')}
              type="text"
              className={css.input}
              value={gitSubdir}
              placeholder={t('config.gitSubdirPlaceholder')}
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                onFormChange({ gitSubdir: e.target.value }) // 改动自动保存（防抖；空 = 仓库根）
              }}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('config.gitBranchHint')}>{t('config.gitBranch')}</span>
            <input aria-label={t('config.gitBranch')}
              type="text"
              className={css.input}
              value={gitBranch}
              placeholder={t('config.gitBranchPlaceholder')}
              disabled={busy}
              autoComplete="off"
              aria-invalid={gitBranchInvalid || undefined}
              aria-describedby={`${channel}-git-branch-note`}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                onFormChange({ gitBranch: e.target.value }) // 改动自动保存（非法值在 buildSyncConfigBody 处拦截）
              }}
            />
            {gitBranchInvalid
              ? <div id={`${channel}-git-branch-note`} className={css.formError} role="alert">{t('config.gitBranchInvalid')}</div>
              : <div id={`${channel}-git-branch-note`} className={css.hint} title={t('config.gitBranchHint')}>{t('config.gitBranchHint')}</div>}
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('config.tokenHint', { ref: SYNC_CREDENTIAL_REF })}>
              {t('config.token')}
              {' '}
              {statusInfo?.credentialConfigured === true && <Badge kind="ok">{t('config.tokenSaved')}</Badge>}
            </span>
            <input aria-label={t('config.token')}
              type="password"
              className={css.input}
              value={token}
              autoComplete="off"
              placeholder={t('config.tokenPlaceholder')}
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                onFormChange({ token: e.target.value })
              }}
            />
            {activeGitTokenHintKey !== undefined && <div className={css.hint}>{t(activeGitTokenHintKey)}</div>}
          </div>

          {/* GitHub OAuth 登录（device flow）：仅 GitHub 托管方（或未填地址时）显示，避免非 GitHub token 误报失效 */}
          {showGitHubAuth && githubSignedIn === false && (
            <>
              {statusInfo?.credentialConfigured === true && (
                <Banner kind="warn">{t('github.tokenInvalid')}</Banner>
              )}
              <span className={css.groupLabel} title={t('github.description')}>{t('github.title')}</span>
              {githubView.showCode && (
                <div className={css.statRow}>
                  <Badge kind="info">{t('github.userCode')}{t('common.labelSeparator')}<strong>{githubView.userCode}</strong></Badge>
                  <a
                    className={css.ghostButton}
                    href={githubView.verificationUri}
                    target="_blank"
                    rel="noreferrer"
                    style={{ textDecoration: 'none' }}
                  >
                    {t('github.openAuth')}
                  </a>
                </div>
              )}
              <div className={css.actionRow}>
                <Button
                  variant="primary"
                  disabled={!githubView.canStart || busy}
                  onClick={() => { void onGithubStart() }}
                >
                  {githubView.startLabel}
                </Button>
                {githubView.canCancel && (
                  <Button disabled={busy} onClick={() => { void onGithubCancel() }}>
                    {t('github.cancel')}
                  </Button>
                )}
              </div>
              <div className={css.statRow}>
                <Badge kind={githubView.phase === 'success' ? 'ok' : githubView.phase === 'error' ? 'error' : 'warn'}>
                  {githubView.statusText}
                </Badge>
              </div>
            </>
          )}
        </>
      )}

      {/* webdav 通道分支 */}
      {channel === 'webdav' && (
        <>
          <span className={css.groupLabel}>{t('webdav.title')}</span>
          {/* 常见 WebDAV 服务器预设：选择后填充 url 模板（含占位符待替换）。
              原来跟一颗解释「点了会填地址」的 ⓘ —— 那是把按钮名换句话，2026-11-14 删除。 */}
          <div className={css.controlRow}>
            <Select
              value={presetIdForUrl(webdavUrl)}
              disabled={busy}
              ariaLabel={t('webdav.title')}
              onChange={(next) => {
                const preset = presetById(next)
                onFormChange({ webdavUrl: preset.url })
              }}
              options={WEBDAV_PRESETS.map((preset) => ({ value: preset.id, label: t(preset.labelKey) }))}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('webdav.urlHint')}>{t('webdav.url')}</span>
            <input aria-label={t('webdav.url')}
              type="text"
              className={css.input}
              value={webdavUrl}
              placeholder="https://dav.example.com/dav/config"
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                onFormChange({ webdavUrl: e.target.value })
              }}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel}>
              {t('webdav.username')}
              {' '}
              {statusInfo?.webdav?.usernameConfigured === true && <Badge kind="ok">{t('config.tokenSaved')}</Badge>}
            </span>
            <input aria-label={t('webdav.username')}
              type="text"
              className={css.input}
              value={webdavUsername}
              autoComplete="off"
              placeholder="alice"
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                onFormChange({ webdavUsername: e.target.value })
              }}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('webdav.passwordHint', { ref: SYNC_WEBDAV_CREDENTIAL_REF })}>
              {t('webdav.password')}
              {' '}
              {statusInfo?.webdav?.passwordConfigured === true && <Badge kind="ok">{t('webdav.passwordSaved')}</Badge>}
            </span>
            <input aria-label={t('webdav.password')}
              type="password"
              className={css.input}
              value={webdavPassword}
              autoComplete="off"
              placeholder={t('webdav.passwordPlaceholder')}
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                onFormChange({ webdavPassword: e.target.value })
              }}
            />
          </div>
        </>
      )}

      {/* s3 通道分支（S3 兼容系五家共用一条通道；密钥只写 DSH 凭据槽位） */}
      {channel === 's3' && (
        <>
          <span className={css.groupLabel}>{t('cloud.s3Title')}</span>
          {/* 兼容商：五家共用同一套 SigV4 实现，差异只在端点与寻址风格 */}
          <div className={css.controlRow}>
            <Select
              value={s3Provider}
              disabled={busy}
              ariaLabel={t('cloud.provider')}
              onChange={(next) => { onFormChange({ s3Provider: next }) }}
              options={S3_PROVIDERS.map((p) => ({ value: p, label: t(S3_PROVIDER_LABEL_KEY[p]) }))}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('cloud.endpointHint')}>{t('cloud.endpoint')}</span>
            <input aria-label={t('cloud.endpoint')}
              type="text"
              className={css.input}
              value={s3Endpoint}
              placeholder="https://s3.us-east-1.amazonaws.com"
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { onFormChange({ s3Endpoint: e.target.value }) }}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('cloud.regionHint')}>{t('cloud.region')}</span>
            <input aria-label={t('cloud.region')}
              type="text"
              className={css.input}
              value={s3Region}
              placeholder="us-east-1"
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { onFormChange({ s3Region: e.target.value }) }}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('cloud.bucketHint')}>{t('cloud.bucket')}</span>
            <input aria-label={t('cloud.bucket')}
              type="text"
              className={css.input}
              value={s3Bucket}
              placeholder="dsh-config-manager"
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { onFormChange({ s3Bucket: e.target.value }) }}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('cloud.prefixHint')}>{t('cloud.prefix')}</span>
            <input aria-label={t('cloud.prefix')}
              type="text"
              className={css.input}
              value={s3Prefix}
              placeholder="dsh-config-manager"
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { onFormChange({ s3Prefix: e.target.value }) }}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('cloud.accessKeyIdHint')}>{t('cloud.accessKeyId')}</span>
            <input aria-label={t('cloud.accessKeyId')}
              type="text"
              className={css.input}
              value={s3AccessKeyId}
              autoComplete="off"
              placeholder="AKIA…"
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { onFormChange({ s3AccessKeyId: e.target.value }) }}
            />
          </div>
          <div className={css.controlRow} title={t('cloud.pathStyleHint')}>
            <Checkbox
              checked={s3PathStyle}
              disabled={busy}
              label={t('cloud.pathStyle')}
              onChange={(next) => { onFormChange({ s3PathStyle: next }) }}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('cloud.secretHint', { ref: cloudSecretRef })}>
              {t('cloud.secret')}
              {' '}
              {statusInfo?.s3?.secretStored === true && <Badge kind="ok">{t('cloud.secretSaved')}</Badge>}
            </span>
            <input aria-label={t('cloud.secret')}
              type="password"
              className={css.input}
              value={s3Secret}
              autoComplete="off"
              placeholder={t('cloud.secretPlaceholder')}
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { onFormChange({ s3Secret: e.target.value }) }}
            />
          </div>
        </>
      )}

      {/* gist 通道分支（GitHub Gist：走 REST，token 只写 DSH 凭据槽位） */}
      {channel === 'gist' && (
        <>
          {/* G-34：gist 刻意不外置 blob（一次 GET 全量 / 单文件超限截断 / 文件数上限）⇒ 大分区不适合走 gist；
              该说明属机制类，收进标题 ⓘ（2026-10-12 用户要求） */}
          <span className={css.groupLabel} title={t(GIST_LARGE_SECTION_HINT_KEY)}>{t('cloud.gistTitle')}</span>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('cloud.gistIdHint')}>{t('cloud.gistId')}</span>
            <input aria-label={t('cloud.gistId')}
              type="text"
              className={css.input}
              value={gistId}
              autoComplete="off"
              placeholder="0123456789abcdef"
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { onFormChange({ gistId: e.target.value }) }}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('cloud.apiBaseUrlHint')}>{t('cloud.apiBaseUrl')}</span>
            <input aria-label={t('cloud.apiBaseUrl')}
              type="text"
              className={css.input}
              value={gistApiBaseUrl}
              placeholder="https://api.github.com"
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { onFormChange({ gistApiBaseUrl: e.target.value }) }}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('cloud.filePrefixHint')}>{t('cloud.filePrefix')}</span>
            <input aria-label={t('cloud.filePrefix')}
              type="text"
              className={css.input}
              value={gistFilePrefix}
              placeholder="dsh-sync"
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { onFormChange({ gistFilePrefix: e.target.value }) }}
            />
          </div>
          <div className={css.field}>
            <span className={css.fieldLabel} title={t('cloud.tokenHint', { ref: cloudSecretRef })}>
              {t('cloud.token')}
              {' '}
              {statusInfo?.gist?.secretStored === true && <Badge kind="ok">{t('cloud.tokenSaved')}</Badge>}
            </span>
            <input aria-label={t('cloud.token')}
              type="password"
              className={css.input}
              value={gistToken}
              autoComplete="off"
              placeholder={t('cloud.tokenPlaceholder')}
              disabled={busy}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { onFormChange({ gistToken: e.target.value }) }}
            />
          </div>
        </>
      )}

      {/* 云端点表单校验：逐条给出可读原因（码 → 字典键唯一映射，绝不渲染裸码） */}
      {cloudIssues.length > 0 && (
        <Banner kind="error">
          {t('cloud.invalidTitle')}{' '}
          {cloudIssues.map((issue) => t(cloudIssueKey(issue.code) ?? 'cloud.invalidTitle')).join(' · ')}
        </Banner>
      )}

      </Modal.Body>
      <Modal.Footer>
        <Button variant="primary" onClick={onClose} disabled={busy}>{t('mode.pickerDone')}</Button>
      </Modal.Footer>
    </Modal>
  )
}
