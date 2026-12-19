/**
 * 磁盘占用卡（维护与诊断 → 「磁盘占用与清理」）：「我的备份到底占了多少盘、哪些能清」。
 *
 * 为什么放在这里：本插件的备份产物（导出 ZIP）、导入前快照、同步工作副本、市场缓存与临时暂存
 * 全在 `$DSH_HOME/dsh-config-manager` 下，后台虽有每日自动清理，但界面上此前**没有任何数字**。
 *
 * 交互与安全边界：
 *  - 体检（GET /disk-usage）只读；
 *  - 「立即清理」缺省只清**可重建**的缓存/暂存（清理逻辑见 core/cache-cleaner 的 includeRecent）；
 *  - 回收过期备份文件是**显式勾选**的第二档 —— 那是用户的备份文件，未勾选就不动，且走 danger 确认；
 *  - 快照（导入前安全网）与同步数据**永不在候选集内**，界面文案如实说明。
 *
 * 业务判定全在 `src/ui/disk-usage-view.ts`（node 可测）；本组件只做装配与状态。
 *
 * 本文件是**从构建产物（lib/client.js，2026-10-02T23:33Z）还原**的：一次误用的通配删除
 * 把它连同两个仍在使用的组件一起删掉了，而它在 git 里从未被跟踪（一直是 `??`），
 * 没有可 `git show` 的版本。还原时按编译产物逐段翻译 —— 逻辑、文案键、CSS 类与调用顺序
 * 与原实现一致，**排版与注释措辞是重建的**。教训见 AGENTS.md「常见坑」的通配套。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cleanupOutcome, diskUsageViewModel } from '../../ui/disk-usage-view.ts'
import { formatBytes } from '../../ui/report.ts'
import { redact } from '../../security/redaction.ts'
import type { ConfigManagerApi } from '../api.ts'
import type { DiskUsageReport } from '../../core/disk-usage.ts'
import { Badge, Banner, Button, Card, Checkbox, IconButton } from '../common/primitives/ui.tsx'
import { ProgressBar } from '../common/feedback/ProgressBar.tsx'
import { useOperationProgress } from '../common/feedback/use-operation-progress.ts'
import { SkeletonRows } from '../common/feedback/Skeleton.tsx'
import { ConfirmDialog } from '../common/primitives/ConfirmDialog.tsx'
import { RefreshIcon } from '../common/primitives/Icon.tsx'
import { toast } from '../common/feedback/toast-store.ts'
import { WRITE_KEY, useRecoveryWriteKeys, withRecoveryWrite } from './use-recovery-write.ts'
import css from '../config-manager.module.css'

export interface DiskUsageCardProps {
  api: ConfigManagerApi
  /** 回收过期备份文件后通知外层刷新备份列表（否则产物库会短暂显示已删条目） */
  onBackupsChanged?: () => void
  /** 独立「空间」子视图模式：吃满剩余画布高度，消除底部空洞。 */
  fillViewport?: boolean
  /** 外层清理动作完成后递增：绕过缓存重新扫描（fresh）。 */
  refreshToken?: number
  /**
   * 空间页底部合并卡的第二分区（同步账本与祖先缓存）。
   * 只挂在同一张 `.envCleanupCard` 内、由分隔线隔开，不再作为独立第三张卡参与高度竞争。
   */
  cleanupExtra?: ReactNode
}

export function DiskUsageCard({ api, onBackupsChanged, fillViewport = false, refreshToken, cleanupExtra }: DiskUsageCardProps) {
  const t = api.t
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<DiskUsageReport | null>(null)
  const writeKeys = useRecoveryWriteKeys()
  const cleanupBusy = writeKeys.includes(WRITE_KEY.diskCleanup)
  const cleanupProgress = useOperationProgress(api, 'disk-usage-cleanup', cleanupBusy)
  /** 族级互斥（env-I11）：只有本族（`disk`）在飞才挡刷新与清理；别的族写的是别的持久态，不挡这张卡。 */
  const busy = cleanupBusy
  const [includeExpired, setIncludeExpired] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const mountedRef = useRef(true)

  /**
   * 挂载标记：只在**卸载**时置 false，并在每次挂载时显式写回 true。
   * 必须写回：React 18 StrictMode 会走 `effect → cleanup → effect` 双调用，只挂 cleanup 的话
   * 第二次挂载后标记永远是 false ⇒ 清理请求的 resolve/reject 被整段吞掉，
   * 表现就是「点了清理，弹窗不关、按钮一直在转」。
   */
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  /**
   * `fresh`：是否让宿主**跳过缓存重扫**。
   *
   * - 挂载（切页签回来/首次打开）传 false：宿主有缓存就立即回，过期了也是「先给旧值再后台续扫」
   *   —— 用户看到的是数字，不是骨架；
   * - 「刷新」按钮与加载失败后的「重试」传 true：用户明确要现在的数字，等一轮真扫描是应该的。
   */
  const load = (fresh = false): void => {
    setStatus('loading')
    setError(null)
    api.getDiskUsage(fresh).then(
      (next) => {
        if (!mountedRef.current) return
        setReport(next)
        setStatus('ready')
      },
      (err) => {
        if (!mountedRef.current) return
        setStatus('error')
        setError(err instanceof Error ? err.message : String(err))
      },
    )
  }
  useEffect(load, [api])
  const lastRefreshToken = useRef(refreshToken)
  useEffect(() => {
    if (lastRefreshToken.current === refreshToken) return
    lastRefreshToken.current = refreshToken
    if (refreshToken !== undefined) load(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken])

  const vm = diskUsageViewModel(report, { t, formatBytes })

  /** 导出产物的保留期（天）；宿主没给（旧宿主/字段缺失）→ null（整句不提，不编数字） */
  const retentionMs = report?.areas.exports.retentionMs
  const exportRetentionDays = retentionMs === undefined ? null : Math.round(retentionMs / 86_400_000)

  const tmpMarket = vm?.clean.actions.find((a) => a.id === 'tmp-market')
  const expiredExports = vm?.clean.actions.find((a) => a.id === 'expired-exports')
  /**
   * 可回收量的算账口径：**由渲染出的行现算**，不用接口的聚合字段 ——
   * 否则会出现「按钮说能释放 600 B、实际清出 0」（AGENTS.md 的硬边界 ④）。
   */
  const reclaimTargets = (tmpMarket?.bytes ?? 0) + (includeExpired ? expiredExports?.bytes ?? 0 : 0)
  const nothingToReclaim = reclaimTargets === 0

  /**
   * 清理：**点确认的那一刻就关掉弹窗**，进度交给卡片上的「立即清理」按钮承载
   * （loading 图标 + 文案「正在清理…」，见下方按钮）。
   *
   * 为什么不把 busy 留在弹窗里转圈：清理可能耗时数秒，而弹窗正好盖住卡片 ——
   * 用户既看不到按钮进入 loading，也看不到释放量从有变没，观感就是「点了没反应」。
   * 关窗**不等于操作可取消**：`busy` 期间刷新与清理按钮一律禁用、不会重复提交；
   * 失败走 toast（卡片保持 ready，不重载列表、不掉回骨架）。
   */
  const runCleanup = (): void => {
    if (busy) return
    setConfirmOpen(false)
    // categories 是**分区白名单**：没勾过期导出就一个导出文件都不碰（硬边界 ②）
    const categories: Array<'tmp' | 'expired-exports'> = ['tmp']
    if (includeExpired) categories.push('expired-exports')
    void withRecoveryWrite(WRITE_KEY.diskCleanup, () => api.cleanupDiskUsage(categories)).then(
      (run) => {
        if (!run.ran) return
        if (!mountedRef.current) return
        const result = run.value
        setReport(result.report)
        if (includeExpired) onBackupsChanged?.()
        // e2e-F3：呈现判定在 ui/disk-usage-view.ts（「目录不存在」不是失败）；组件只按 kind 挑 toast
        const outcome = cleanupOutcome(
          { removed: result.removed, freedBytes: result.freedBytes, errors: result.errors, report: result.report, requested: result.requested },
          { t, formatBytes },
        )
        if (outcome.okText !== '') toast.ok(outcome.okText)
        if (outcome.warnText !== '') {
          if (outcome.warnKind === 'error') toast.error(outcome.warnText)
          else toast.warn(outcome.warnText)
        }
      },
      (err) => {
        if (!mountedRef.current) return
        toast.error(redact(err instanceof Error ? err.message : String(err)))
      },
    )
  }

  const cleanupBlock = vm !== null && (
    <>
      <div className={css.duCleanupHead}>
        <span className={css.groupLabel} title={t('diskUsage.clean.hint')}>{t('diskUsage.clean.title')}</span>
      </div>

      {/* 清理块三行一套（2026-11-14 用户要求重排位置与间距）：清什么 / 是否连带回收过期备份 /
          释放多少 + 动手按钮。徽章一律紧跟它管辖的文案，卡右缘只留「立即清理」一颗按钮。 */}
      <div className={css.cleanupLines}>
        {tmpMarket !== undefined && (
          <div className={css.cleanupScope}>
            <span>{tmpMarket.label}</span>
            <Badge kind={tmpMarket.bytes > 0 ? 'info' : 'ok'}>{tmpMarket.size}</Badge>
          </div>
        )}

        {expiredExports !== undefined && (
          <div className={css.cleanupOption}>
            <Checkbox
              checked={includeExpired}
              onChange={(next) => { setIncludeExpired(next) }}
              label={t('diskUsage.clean.includeExpired')}
            />
            {/* 勾选框已经说明了「回收什么」，这里只补可回收量；紧挨着它管辖的那句话，不顶到右缘 */}
            <Badge kind={expiredExports.bytes > 0 ? 'warn' : 'ok'}>{expiredExports.size}</Badge>
          </div>
        )}
      </div>

      <div className={css.cleanupAction}>
        <span className={css.cellMeta}>{t('diskUsage.clean.reclaimableLabel')}</span>
        <span className={css.duReclaimValue + ' ' + css.mono}>{formatBytes(reclaimTargets)}</span>
        <span className={css.statusSpacer} />
        <Button
          variant={includeExpired ? 'danger' : 'primary'}
          disabled={busy || nothingToReclaim}
          loading={cleanupBusy}
          title={nothingToReclaim ? t('diskUsage.clean.nothing') : undefined}
          onClick={() => { setConfirmOpen(true) }}
        >
          {cleanupBusy ? t('diskUsage.clean.cleaning') : t('diskUsage.clean.now')}
        </Button>
      </div>
      {cleanupBusy && <ProgressBar event={cleanupProgress} active t={t} />}
    </>
  )

  const usageCard = (
    <Card className={css.activityCard + ' ' + css.diskUsageCard + (fillViewport ? ' ' + css.envSpaceCard : '')} busy={status === 'loading'}>
      <div className={css.duHeader}>
        <span
          className={css.groupLabel}
          title={exportRetentionDays !== null
            ? t('diskUsage.backupRetention', {
              count: String(report?.backupRetention.keepLast ?? 0),
              days: String(exportRetentionDays),
            })
            : undefined}
        >{t('diskUsage.title')}</span>
        {/* 合计（总占用 + 文件数）直接进卡头提亮展示；统计根路径属恒定上下文，进 title 不占行。 */}
        {status === 'ready' && vm !== null && (
          <span
            className={css.duTotalSummary}
            title={redact(vm.summary.dataDir)}
            aria-label={t('diskUsage.total', { size: vm.summary.total, files: vm.summary.files })}
          >
            <span className={css.duTotalSize}>{vm.summary.total}</span>
            <span className={css.duTotalFiles}>{vm.summary.files}</span>
          </span>
        )}
        <span className={css.statusSpacer} />
        <IconButton
          icon={<RefreshIcon size={14} />}
          label={t('diskUsage.refresh')}
          disabled={status === 'loading' || busy}
          onClick={() => { load(true) }}
        />
      </div>

      {status === 'loading' && <SkeletonRows count={6} label={t('diskUsage.loading')} />}

      {status === 'error' && (
        <Banner kind="error">
          {t('diskUsage.loadFailed')}
          {error !== null && <span className={css.cellMetaNoteText}>{redact(error)}</span>}
          <Button variant="primary" onClick={() => { load(true) }}>{t('commonRetry')}</Button>
        </Banner>
      )}

      {status === 'ready' && vm !== null && (
        <>
          {/* 读不到的子区如实说明：既不显示 0，也不整卡报错（硬边界：unreadable ≠ 0） */}
          {vm.summary.anyUnreadable && <div className={css.hint}>{t('diskUsage.partial')}</div>}

          {/*
           * 三列对齐单行式分区表（名称 | 右对齐体积 | 策略）：
           *  - 列表已按占用大小降序排列（未统计排末尾），大头首屏可见；
           *  - 体积与策略定宽对齐，扫读各分区大小不再左右锯齿；
           *  - protected 策略精简为短标签，完整说明进 hover title。
           */}
          <div className={css.planScroll + ' ' + css.diskUsageScroll + ' ' + css.duList} role="list">
            {vm.rows.map((row) => (
              <div
                key={row.id}
                className={css.duRow}
                role="listitem"
                title={row.unreadable ? row.desc : `${row.desc} · ${row.files}`}
              >
                <span className={css.duRowMain}>
                  <span className={css.duRowName} title={row.label}>{row.label}</span>
                  {row.expired !== null && (
                    <span className={css.duRowNote}>{t('diskUsage.expiredHint', { size: row.expired })}</span>
                  )}
                </span>
                <span className={css.duRowSize}>
                  {row.unreadable ? t('diskUsage.unreadable') : row.size}
                </span>
                <span className={css.duRowPolicyCell}>
                  {row.policy === 'regenerable' && <Badge kind="ok">{t('diskUsage.policy.regenerable')}</Badge>}
                  {row.policy === 'retained' && <Badge kind="info">{t('diskUsage.policy.retained', { retention: row.retention })}</Badge>}
                  {row.policy === 'protected' && (
                    <span className={css.duRowPolicy} title={t('diskUsage.policy.protected')}>
                      {t('diskUsage.policy.protectedShort')}
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>

          {/*
           * 遗留数据（env-D01）：单独分隔区块，不并入上方合计；
           * 顶部 1px 分隔线将它与上方滚动列表视觉隔开，避免截断行粘连。
           */}
          {vm.legacy.length > 0 && (
            <div className={css.duLegacySection}>
              <div className={css.duLegacyHead}>
                <span className={css.duSubLabel} title={t('diskUsage.legacy.hint')}>
                  {t('diskUsage.legacy.title')}
                </span>
                <span className={css.duLegacyHint}>{t('diskUsage.legacy.hint')}</span>
              </div>
              <div className={css.duList} role="list">
                {vm.legacy.map((row) => (
                  <div
                    key={row.id}
                    className={css.duRow}
                    role="listitem"
                    /* 行名是相对路径（`checkpoints` 这类「在哪儿」）：id 只作 key，绝不进文案 */
                    title={`${row.label} · ${row.relPath}`}
                  >
                    <span className={css.duRowMain}>
                      <span className={css.duRowName + ' ' + css.mono} title={row.relPath}>{row.relPath}</span>
                    </span>
                    <span className={css.duRowSize}>
                      {row.unreadable ? t('diskUsage.unreadable') : row.size}
                    </span>
                    <span className={css.duRowPolicyCell}>
                      <span className={css.duRowPolicy} title={t('diskUsage.policy.protected')}>
                        {t('diskUsage.policy.protectedShort')}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!fillViewport && <div className={css.duInlineCleanup}>{cleanupBlock}</div>}
        </>
      )}

      {/* 非 fillViewport 模式弹窗挂卡内；fillViewport 模式挂双卡容器内（两处只渲染一次） */}
      {!fillViewport && (
        <ConfirmDialog
          open={confirmOpen}
          title={t('diskUsage.clean.confirmTitle')}
          message={t('diskUsage.clean.confirmMessage')}
          confirmLabel={t('diskUsage.clean.confirm')}
          cancelLabel={t('commonCancel')}
          danger={includeExpired}
          onConfirm={runCleanup}
          onCancel={() => { if (!cleanupBusy) setConfirmOpen(false) }}
        />
      )}
    </Card>
  )

  if (!fillViewport) return usageCard

  const showCleanup = status === 'ready' && vm !== null
  return (
    <>
      {usageCard}

      {(showCleanup || cleanupExtra !== undefined) && (
        <Card className={css.envCleanupCard} busy={status === 'loading' || busy}>
          {showCleanup && cleanupBlock}
          {showCleanup && cleanupExtra !== undefined && (
            <div className={css.envCleanupDivider} role="separator" />
          )}
          {cleanupExtra}
        </Card>
      )}

      {/* 清理二次确认（勾了过期导出 → danger；那是用户的备份文件） */}
      <ConfirmDialog
        open={confirmOpen}
        title={t('diskUsage.clean.confirmTitle')}
        message={t('diskUsage.clean.confirmMessage')}
        confirmLabel={t('diskUsage.clean.confirm')}
        cancelLabel={t('commonCancel')}
        danger={includeExpired}
        onConfirm={runCleanup}
        onCancel={() => { if (!cleanupBusy) setConfirmOpen(false) }}
      />
    </>
  )
}
