/**
 * 「关于（About）」面板（设置页第 6 个 tab 内容，docs/archive/2026-08-19-about-tab-design.md §4）。
 *
 * 纯静态展示视图 + 外链，无表单 / 无写操作 / 无新增依赖：
 * - 项目信息卡：插件名 + 官方 Badge；版本 / DSH / 平台 Badge（运行时信息，经 api.status() 获取）；
 *   卡片末尾是「复制环境信息」—— 版本 / DSH / 平台（+ 诊断位）经纯函数拼成可粘贴的 Markdown，
 *   提 issue 时不必手抄版本号（prompt：反馈摩擦越小，用户越愿意提）；
 * - 相关链接卡：Star 主按钮（外链）+ 仓库 / 文档 / Issues 链接行 + 作者行；
 * - 支持作者卡：GitHub Sponsors 外链按钮 + 内嵌微信赞赏码（图片随客户端打包，离线可用）；
 * - 公开元数据（名称 / 仓库 / 作者 / 链接）全部来自 ./about-view.ts 的 ABOUT_META / ABOUT_LINKS
 *   （静态常量，单一来源，node 单测覆盖）；
 * - 状态行格式化委托 ./about-view.ts 的 aboutStatusRows 纯函数（组件不实现可测试业务逻辑）；
 * - 版本号不在此重复维护 —— 展示值一律来自 status()（AGENTS.md §版本号三处同步教训）。
 *
 * 安全：无任何输入表单（无 secret 泄漏面）、无配置写操作（仅把环境信息写入剪贴板）；
 * 外链一律 target="_blank" + rel="noreferrer"
 * （防 tabnabbing）；错误文本渲染前经 redact() 兜底（安全不变量）。
 * 状态组件内自持（低频静态视图，同 Snapshots/Sync/Market 策略，不进 sessionStorage）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { ConfigManagerApi } from '../api.ts'
import { Badge, Banner, Button, Card } from '../common/primitives/ui.tsx'
import { SectionCard } from '../common/layout/index.ts'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { Skeleton } from '../common/feedback/Skeleton.tsx'
import { CopyButton } from '../common/primitives/CopyButton.tsx'
import { ABOUT_CLI, ABOUT_DISCORD, ABOUT_LINKS, ABOUT_META, ABOUT_SUPPORT, aboutStatusRows, aboutUpdateView, buildFeedbackSnippet } from './about-view.ts'
import type { AboutStatusRows, AboutUpdateView } from './about-view.ts'
import wechatTipQr from './assets/wechat-tip-qr.png'
import { ReleaseNotesDialog } from './ReleaseNotesDialog.tsx'
import { PluginUpdateDialog } from './PluginUpdateDialog.tsx'
import { redact } from '../../security/redaction.ts'
import css from '../config-manager.module.css'

/**
 * 「已安装、待重启」版本的持久化键（about-A2）。
 *
 * 为什么必须持久化：这个值原先只活在组件 state，关掉面板就丢 —— 重开后再点「检查更新」，
 * 宿主仍报「有新版本」（新版本要重启才生效），于是又自动弹「立即更新」；用户照点一次，
 * 走的是一遍注定失败的安装（同版本已在盘上）。键前缀沿用本仓 localStorage 的既有风格
 * （`market/disclaimer.ts`、`sync/sync-view.ts`），带产品前缀避免与其他页面撞名。
 */
const APPLIED_VERSION_KEY = 'dsh-cm-about.appliedVersion'

/** 浏览器 localStorage（SSR / 被禁用时返回 null）：只在调用时取，模块加载期不碰 window。 */
function localStore(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/** 读回待重启版本；存储不可用/为空一律 null（下次仍会提示，安全侧保守）。 */
function readAppliedVersion(storage: Pick<Storage, 'getItem'> | null): string | null {
  if (storage === null) return null
  try {
    const raw = storage.getItem(APPLIED_VERSION_KEY)
    return raw === null || raw === '' ? null : raw
  } catch { return null }
}

/** 记住待重启版本；存储不可用则静默降级（本会话内仍按 state 走，绝不打断更新流程）。 */
function writeAppliedVersion(version: string, storage: Pick<Storage, 'setItem'> | null): void {
  if (storage === null) return
  try {
    storage.setItem(APPLIED_VERSION_KEY, version)
  } catch { /* 隐私模式/禁用：忽略，行为退回旧语义（关面板即丢） */ }
}

export interface AboutPanelProps {
  api: ConfigManagerApi
  t: TranslateNS<'config-manager'>
  /**
   * 打开「环境 → 维护与诊断」子视图（由壳层注入，与命令面板 `maintenance.open` 同一条路径）。
   * 不传 → 那颗钮不渲染（老调用方零改动）。
   * 为什么放在「访问范围」卡：换入口读不到数据时，用户下一站就是维护与诊断（issue #126 的排查路径）。
   */
  onOpenMaintenance?: () => void
}

interface AboutUiState {
  loading: boolean
  /** 已 redact 的错误文本（status() 失败时） */
  loadError: string | null
  /** 版本 / DSH / 平台展示行（aboutStatusRows 纯函数输出） */
  rows: AboutStatusRows | null
}

const initial: AboutUiState = { loading: true, loadError: null, rows: null }

export function AboutPanel({ api, t, onOpenMaintenance }: AboutPanelProps) {
  const [state, setState] = useState<AboutUiState>(initial)
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false)
  const patch = (p: Partial<AboutUiState>): void => setState((s) => ({ ...s, ...p }))
  /** 版本更新检查（只读探测 npm；低频动作，状态自持，与 status 同策略） */
  const [updateChecking, setUpdateChecking] = useState(false)
  const [updateView, setUpdateView] = useState<AboutUpdateView | null>(null)
  /** 「立即更新」弹窗开关（检测到新版本时自动打开） */
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false)
  /** 本会话已安装完成、等待重启的版本（不重复弹窗，且卡片改显成功态；跨挂载从 localStorage 读回） */
  const [appliedVersion, setAppliedVersion] = useState<string | null>(() => readAppliedVersion(localStore()))
  const appliedVersionRef = useRef<string | null>(appliedVersion)
  /**
   * 上次检查结果的时间与来源（about-A6）：`force=false` 走宿主 10 分钟缓存，
   * 不写清「什么时候查的、是不是缓存」，用户无法判断「已是最新」是不是 9 分钟前的旧结论。
   */
  const [updateChecked, setUpdateChecked] = useState<{ at: number; cached: boolean } | null>(null)
  const mountedRef = useRef(true)
  useEffect(() => () => { mountedRef.current = false }, [])

  /** 读取运行时版本信息（pluginVersion / dshVersion / platform+arch → 展示行） */
  const loadStatus = useCallback(async (): Promise<void> => {
    patch({ loading: true, loadError: null })
    try {
      const status = await api.status()
      patch({ loading: false, rows: aboutStatusRows(status) })
    } catch (err) {
      patch({ loading: false, loadError: err instanceof Error ? err.message : String(err) })
    }
  }, [api])

  /**
   * 检查更新（`force=true` 走宿主 ?force=1 绕过 10 分钟缓存 —— 用户点「重新检查」的语义）。
   * 失败一律落成 `failed` 视图（带原因、可重试），**绝不显示成「已是最新」**。
   */
  const runUpdateCheck = useCallback((force: boolean): void => {
    setUpdateChecking(true)
    api.checkUpdate(force).then(
      (result) => {
        if (!mountedRef.current) return
        const view = aboutUpdateView(result, { profile: state.rows?.diagnostics?.profile })
        setUpdateView(view)
        // about-A6：缓存命中时 checkedAt 是「首查时间」，配合 cached 一起展示才算诚实。
        setUpdateChecked(result.ok ? { at: result.checkedAt, cached: result.cached } : null)
        // 有新版本 → 自动弹出「更新到 vX」弹窗（GitHub 发布说明 + 一键更新）。
        // 两个前提下不弹：① command 为 null（desktop / 未知档案，注定装不了，走卡片提示）；
        // ② 本会话已经更新过同一版本（等待重启）——避免每次重新检查都打断用户。
        if (view.kind === 'available' && view.command !== null && view.latest !== appliedVersionRef.current) {
          setUpdateDialogOpen(true)
        }
        setUpdateChecking(false)
      },
      (err) => {
        if (!mountedRef.current) return
        setUpdateView({
          kind: 'failed',
          current: state.rows?.version ?? '',
          error: err instanceof Error ? err.message : String(err),
        })
        // 失败没有可信的检查时间（请求本身没完成）→ 不显示「上次检查」，避免误导
        setUpdateChecked(null)
        setUpdateChecking(false)
      },
    )
  }, [api, state.rows?.diagnostics?.profile, state.rows?.version])

  useEffect(() => {
    void loadStatus()
    // api 为注入单例（注册时创建），生命周期内稳定；仅挂载时加载一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className={css.viewBody}>
      {/* 项目信息卡：插件名 + 官方 Badge；版本 / DSH / 平台（动态，经 status()） + 查看更新内容 */}
      <Card busy={state.loading}>
        {state.loading && <Skeleton count={3} label={t('about.loading')} />}
        {state.loadError !== null && (
          <ErrorBanner error={redact(state.loadError)} onRetry={() => { void loadStatus() }} t={api.t} />
        )}
        {state.rows !== null && (
          <div className={css.statRow}>
            <Badge kind="ok">{t('about.official')}</Badge>
            <Badge kind="info">{t('about.version', { version: state.rows.version })}</Badge>
            <Badge kind="info">{t('about.dshVersion', { version: state.rows.dsh })}</Badge>
            <Badge kind="info">{state.rows.platform}</Badge>
          </div>
        )}

        {/* issue #28 诊断位：插件清单实际读的目录 / profile / 识别到的插件数。
            用于自查「装了插件却没被备份识别到」——此前用户完全无从查看。 */}
        {state.rows?.diagnostics != null && (
          <div className={css.statRow + ' ' + css.statRowStack}>
            <span className={css.groupLabel} title={t('about.diag.hint')}>{t('about.diag.label')}</span>
            <span>{t('about.diag.profileDir', { path: state.rows.diagnostics.profileDir })}</span>
            <span>{t('about.diag.profile', { profile: state.rows.diagnostics.profile })}</span>
            <span>{t('about.diag.pluginCount', { count: String(state.rows.diagnostics.pluginCount) })}</span>
            {state.rows.diagnostics.manifestUnreadable && (
              <Banner kind="warn">{t('about.diag.manifestUnreadable')}</Banner>
            )}
          </div>
        )}

        {/* 反馈摩擦最小化：把版本 / DSH / 平台（+ 诊断位）拼成一段可直接粘贴的文本。
            拼接规则是 ./about-view.ts 的纯函数，组件只装配（AGENTS.md §UI 分层铁律）。 */}
        {state.rows !== null && (
          <div className={css.actionRow}>
            <CopyButton
              text={buildFeedbackSnippet(state.rows, t)}
              label={t('about.copyEnv')}
              t={t}
            />
          </div>
        )}
      </Card>

      {/* 插件版本更新检查（2026-09）：只读探测 npm latest + 给一条可复制的升级命令。
          为什么放在「关于」页：这是用户唯一会主动查看「我装的是哪一版」的地方；
          检查失败如实显示原因并允许重试，绝不显示成「已是最新」。 */}
      <SectionCard title={t('about.update.title')} tooltip={t('about.update.offline')}>
        <div className={css.statRow}>
          {state.rows !== null && (
            <Badge kind="info">{t('about.update.current', { version: state.rows.version })}</Badge>
          )}
          {updateView?.kind === 'upToDate' && <Badge kind="ok">{t('about.update.upToDate')}</Badge>}
          {updateView?.kind === 'available' && updateView.latest === appliedVersion && (
            <Badge kind="ok">{t('about.update.applied', { version: appliedVersion ?? '' })}</Badge>
          )}
          {updateView?.kind === 'available' && updateView.latest !== appliedVersion && (
            <Badge kind="warn">
              {t('about.update.available', { latest: updateView.latest, current: updateView.current })}
            </Badge>
          )}
          {updateView?.kind === 'failed' && (
            <Badge kind="error">{t('about.update.failed', { error: updateView.error })}</Badge>
          )}
        </div>

        {updateView?.kind === 'available' && updateView.command !== null && updateView.latest !== appliedVersion && (
          <div className={css.actionRow}>
            <Button variant="primary" onClick={() => setUpdateDialogOpen(true)}>{t('about.update.apply')}</Button>
          </div>
        )}

        {updateView?.kind === 'available' && (
          updateView.command !== null ? (
            <>
              <div className={css.hint}>{t('about.update.commandHint')}</div>
              <pre className={css.cliCommand}>{updateView.command}</pre>
              <div className={css.actionRow}>
                <CopyButton text={updateView.command} label={t('about.update.copyCommand')} t={t} />
              </div>
            </>
          ) : (
            <div className={css.hint}>{t('about.update.noCommand')}</div>
          )
        )}

        <div className={css.actionRow}>
          <Button
            onClick={() => { runUpdateCheck(updateView !== null) }}
            loading={updateChecking}
            disabled={updateChecking}
          >
            {updateView === null ? t('about.update.check') : t('about.update.recheck')}
          </Button>
        </div>

        {/* about-A6：「已是最新」必须能自证是哪一刻的结论 —— force=false 走宿主 10 分钟缓存，
            缓存命中时 checkedAt 是首查时间，所以要同时标出来源（刚查 / 缓存）。 */}
        {updateChecked !== null && (
          <div className={css.hint}>
            {t('about.update.checkedAt', { time: new Date(updateChecked.at).toLocaleTimeString() })}
            {' · '}
            {updateChecked.cached ? t('about.update.sourceCached') : t('about.update.sourceFresh')}
          </div>
        )}
      </SectionCard>

      {/* 相关链接卡：Star 主按钮 + 仓库/文档/Issues 链接行 + 作者行（全部外链） */}
      <SectionCard title={t('about.links')}>
        <div className={css.actionRow}>
          {/* 只有一颗 primary 的纪律：本页的 primary 属于「立即更新」（更新卡），
              Star 是外链邀请、与更新抢同一层强调时，用户会先看见「去点赞」而错过更新。
              2026-11-13 随设计稿落地改为 ghost（0.5px 描边），行为与落点不变。 */}
          <Button href={ABOUT_LINKS.starUrl}>{t('about.star')}</Button>
        </div>
        <div className={css.aboutLinkRow}>
          <Button href={ABOUT_LINKS.repoUrl}>{t('about.repo')}</Button>
          <Button href={ABOUT_LINKS.docsUrl}>{t('about.docs')}</Button>
          <Button href={ABOUT_LINKS.issuesUrl}>{t('about.issues')}</Button>
          <Button href={ABOUT_DISCORD.inviteUrl}>{t('about.discord')}</Button>
          <Button onClick={() => setReleaseNotesOpen(true)}>{t('about.releaseNotes')}</Button>
        </div>
        <div className={css.authorRow}>
          <span className={css.groupLabel}>{t('about.authorLabel')}</span>
          <a
            className={css.aboutAuthor}
            href={ABOUT_META.authorUrl}
            target="_blank"
            rel="noreferrer"
          >
            {ABOUT_META.author}
          </a>
        </div>
      </SectionCard>

      {/* 支持作者（2026-12）：GitHub Sponsors 外链按钮 + 微信赞赏码（二维码随客户端打包，离线可用）。
          不设 primary：本页唯一 primary 属更新卡（见上）。 */}
      <SectionCard title={t('about.support.title')}>
        <div className={css.hint}>{t('about.support.hint')}</div>
        <div className={css.actionRow}>
          <Button href={ABOUT_SUPPORT.githubSponsorsUrl}>{t('about.support.githubSponsors')}</Button>
        </div>
        <img
          className={css.supportQr}
          src={wechatTipQr}
          width={220}
          height={220}
          alt={t('about.support.wechatAlt')}
        />
        <div className={css.hint}>{t('about.support.wechatScan')}</div>
      </SectionCard>

      {/* P1-⑩：CLI 救援工具引导卡（GUI 里唯一能发现 CLI 的地方；独立安装、DSH 挂了也能用） */}
      <SectionCard title={t('about.cli.title')} tooltip={t('about.cli.hint')}>
        <pre className={css.cliCommand}>{ABOUT_CLI.installCommand}</pre>
        {/* A3：约 60 字符的安装命令此前只能手选；复制按钮与「复制升级命令」同款原语 */}
        <div className={css.actionRow}>
          <CopyButton text={ABOUT_CLI.installCommand} label={t('about.cli.copyInstall')} t={t} />
        </div>
        <ul className={css.reportList}>
          {ABOUT_CLI.commands.map((c) => (
            <li key={c.command}>
              <code className={css.cliName}>{c.command}</code>
              {/* A4：复制的是**命令本身**（不含描述），所以紧贴命令而不是行尾 */}
              <CopyButton text={c.command} label={t('about.cli.copyCommand')} t={t} />
              {' — '}{t(c.descriptionKey)}
            </li>
          ))}
        </ul>
        <div className={css.actionRow}>
          <Button href={ABOUT_CLI.docsUrl}>{t('about.cli.docs')}</Button>
        </div>
      </SectionCard>

      {/* issue #126：访问范围（宿主 --host 局域网地址 / 反代 → 页面能开、数据读不到）。
          放在 CLI 卡之后：两者回答同一个问题「换个入口还能不能用」，用户排查时一起看到。 */}
      <SectionCard title={t('about.access.title')}>
        <div className={css.hint}>{t('about.access.hint')}</div>
        {/* 稿上的「去维护与诊断」：换入口读不到数据时，下一站就是维护与诊断（磁盘 / 会话体检 / 救援）。
            去向必须是**维护子视图**，只把用户送到环境页的档案列表等于没送到（§4.4 同一条纪律）。 */}
        {onOpenMaintenance !== undefined && (
          <div className={css.actionRow}>
            <Button onClick={onOpenMaintenance}>{t('about.access.open')}</Button>
          </div>
        )}
      </SectionCard>

      {/* 版本更新内容弹窗（支持向下无限滚动加载） */}
      <ReleaseNotesDialog
        open={releaseNotesOpen}
        onClose={() => setReleaseNotesOpen(false)}
        onConfirm={() => {
          setReleaseNotesOpen(false)
          if (state.rows?.version) {
            void api.saveReleaseNotesPrompt({ lastSeenVersion: state.rows.version }).catch(() => {})
          }
        }}
        onNeverShow={() => {
          setReleaseNotesOpen(false)
          void api.saveReleaseNotesPrompt({ dismissed: true, lastSeenVersion: state.rows?.version }).catch(() => {})
        }}
        t={t}
      />

      {/* 新版本弹窗：「检查更新 → 有新版本」自动打开；GitHub 发布说明 + 一键更新（装完提示重启）。
          只在 command 可用（非 desktop / 已识别档案）时挂载 —— 否则卡片给「插件页更新」提示。 */}
      {updateView?.kind === 'available' && updateView.command !== null && (
        <PluginUpdateDialog
          open={updateDialogOpen}
          current={updateView.current}
          latest={updateView.latest}
          api={api}
          t={t}
          onClose={() => setUpdateDialogOpen(false)}
          onUpdated={(version) => {
            appliedVersionRef.current = version
            setAppliedVersion(version)
            // about-A2：跨挂载保留 —— 重开面板不该再弹一次「立即更新」
            writeAppliedVersion(version, localStore())
          }}
        />
      )}
    </div>
  )
}
