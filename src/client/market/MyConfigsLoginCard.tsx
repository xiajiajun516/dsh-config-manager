/**
 * 「我的配置」登录卡 —— t49 物理拆分：从 MyConfigsView.tsx 的 renderLoginCard 段（含
 * renderDeviceCode 片段）原样提取，行为/视觉不变。device flow 状态机在
 * ../../ui/overview/my-configs-view.ts（t44 下沉），请求编排与定时器仍在 MyConfigsView.tsx。
 * 本文件无状态、不发起请求：只按 loginView / github 渲染，并把「开始 / 取消」上抛给容器。
 */
import type { ReactNode } from 'react'
import type { TranslateNS } from '../client-types.ts'
import { MARKET_UPSTREAM_OWNER, MARKET_UPSTREAM_REPO } from '../../market/upstream.ts'
import { computeGithubLoginView } from '../sync/store/sync-view.ts'
import type { UiT } from '../../ui/i18n/i18n.ts'
import type { MyGithubFlowState } from '../../ui/overview/my-configs-view.ts'
import { Badge, Banner, Button, Card, Chip } from '../common/primitives/ui.tsx'
import { Skeleton } from '../common/feedback/Skeleton.tsx'
import type { LoginView } from './my-configs-view.ts'
import css from '../config-manager.module.css'

export interface MyConfigsLoginCardProps {
  /** 登录视图（加载中 / 未登录 / 已登录 / token 失效），由容器 deriveLoginState 装配 */
  loginView: LoginView
  /** device flow 状态（只读 phase / userCode / verificationUri / error） */
  github: MyGithubFlowState
  /** 市场字典（与 MyConfigsView 同一个 t） */
  t: TranslateNS<'config-manager-market'>
  /** 展示层翻译器（computeGithubLoginView 用；= meApi.t） */
  uiT: UiT
  /** 发起 GitHub device flow 登录 */
  onStart: () => void
  /** 取消进行中的 device flow */
  onCancel: () => void
}

export function MyConfigsLoginCard({ loginView, github, t, uiT, onStart, onCancel }: MyConfigsLoginCardProps) {
  /** GitHub 登录卡渲染模型（复用 sync-view 纯函数：状态行 / 按钮态 / 展示设备码） */
  const githubView = computeGithubLoginView(github.phase, github.userCode, github.verificationUri, github.error, uiT)
  /** 固定目标仓库（只读展示） */
  const targetRepo = `${MARKET_UPSTREAM_OWNER}/${MARKET_UPSTREAM_REPO}`

  /** 设备码 + 授权页链接展示（waiting/polling 时） */
  const renderDeviceCode = (): ReactNode => (
    <div className={css.marketLoginRow}>
      <Badge kind="info">{t('myconfigs.login.userCode', { code: githubView.userCode })}</Badge>
      <a className={css.ghostButton} href={githubView.verificationUri} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
        {t('myconfigs.login.openAuth')}
      </a>
    </div>
  )

  if (loginView.kind === 'loading') {
    return (
      <Card className={css.marketLoginCard}>
        <Skeleton count={2} label={t('myconfigs.login.checking')} />
      </Card>
    )
  }
  if (loginView.kind === 'logged-out' || loginView.kind === 'token-invalid') {
    return (
      <Card className={css.marketLoginCard}>
        <div className={css.marketLoginRow}>
          <Button variant="primary" disabled={!githubView.canStart} onClick={() => { onStart() }} title={t('myconfigs.login.hint')}>
            {githubView.startLabel}
          </Button>
          {githubView.canCancel && (
            <Button disabled={github.phase === 'starting'} onClick={() => { onCancel() }}>
              {t('myconfigs.login.cancel')}
            </Button>
          )}
        </div>
        {loginView.kind === 'token-invalid' && <Banner kind="warn">{t('myconfigs.error.loadStatus')}</Banner>}
        {githubView.showCode && renderDeviceCode()}
        <div className={css.marketLoginRow}>
          <Badge kind={githubView.phase === 'error' ? 'error' : 'warn'}>{githubView.statusText}</Badge>
        </div>
        {/* R-18：失败详情已由 failGithub() 走全局 Toast；此处保留状态行 Badge（持续状态展示，非回执） */}
      </Card>
    )
  }
  // logged-in：@login + 固定目标仓库（只读）+ 配置仓库状态
  return (
    /* 视觉稿 T-05：三行徽章等距（gap 6、px16 py12），不再借用 actionRow/statRow 的行距 */
    <Card className={css.marketLoginCard}>
      <div className={css.marketLoginRow}>
        <Badge kind="ok">{t('myconfigs.login.loggedInAs', { login: loginView.login })}</Badge>
      </div>
      {/* 中间行是**固定事实**（收录目标永远是官方市场仓库），不是状态 → 用中性 `Chip`（灰底），
          与上下两行的绿 `Badge` 区分开。稿里三行是「绿 · 蓝灰 · 绿」；此前写 `kind="info"` 会读成
          「这一行是某种状态」，三行同色反而让层级消失。Chip 与 Badge 盒模型逐字对齐（19px pill）。 */}
      <div className={css.marketLoginRow}>
        <Chip>{t('myconfigs.login.targetRepo', { repo: targetRepo })}</Chip>
      </div>
      <div className={css.marketLoginRow}>
        {loginView.repoExists
          ? <Badge kind="ok">{t('myconfigs.login.repoReady', { repo: loginView.repoUrl })}</Badge>
          : <Badge kind="warn">{t('myconfigs.login.repoMissing')}</Badge>}
      </div>
    </Card>
  )
}
