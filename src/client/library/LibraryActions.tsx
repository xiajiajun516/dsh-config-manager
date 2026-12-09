/**
 * 产物库的动作层（UI v2 §6.4 / §6.5）—— 产物库面板的**兄弟节点**，不是子节点。
 *
 * 为什么必须在面板外面：**动作会开 Modal，而 Modal 必须留在面板外面**。
 * 已经踩过一次：`ConsultCard` 一开始挂在「导入向导」这个 task 面板**内部**，于是它的提示气泡
 * 经 Portal 进了 #dsh-config-manager-root ——气泡相对 root 定位，而向导又渲染在相对 root
 * 定位的侧滑面板里，实时位置算出来是 service 斜的，只好临时把浮层容器从 root 改到面板。
 * 弹窗挂进面板也会遇到同一类「定位基准不是你以为的那个」问题。
 * 结论：面板只负责**排版**，弹窗与动作归本组件（渲染在 `.shellContent` 里、`.taskPanel` 之外）。
 *
 * 另一条纪律：**动作实现只有一份**。恢复的 dry-run 计划 / 执行 / 报告、备份的查看与对比、
 * 删除与置顶——这些逻辑在 v1 的 snapshots 面板里已经过真机验证，本组件只做**分派**，
 * 不重新实现（同 §6.3「动作由 capabilities 分派，不由 kind 分派」）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RestoreReport } from '../../core/restore.ts'
import type { ConsultReport } from '../../core/migration-consult.ts'
import type { ArtifactCapability, ArtifactRow } from '../../ui/library/artifact-view.ts'
import { remoteSnapshotFileName } from '../../ui/library/artifact-view.ts'
import { planHasExecutableActions } from '../../ui/backup/snapshots-view.ts'
import {
  buildSyncChannelBody, channelRemoteReady, cloudFormFromStatus,
  type SyncFormSnapshot, type SyncPushBody,
} from '../../ui/sync/sync-settings-view.ts'
import { isClientChannel, SYNC_CHANNEL_ORDER, type SyncChannel } from '../sync/store/sync-view.ts'
import type { SyncStatusResponse } from '../sync/api/sync-api.ts'
import { runStore } from '../run-store.ts'
import type { ConfigManagerApi, BackupInspectResult } from '../api.ts'
import type { SyncApi } from '../sync/api/sync-api.ts'
import { formatDateTimeFull } from '../sync/store/history-model.ts'
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Empty, Spinner } from '../common/primitives/ui.tsx'
import { Icon } from '../common/primitives/Icon.tsx'
import { Skeleton, SkeletonList, SkeletonTable } from '../common/feedback/Skeleton.tsx'
import { ConfirmDialog } from '../common/primitives/ConfirmDialog.tsx'
import { Modal } from '../common/primitives/Modal.tsx'
import { toast } from '../common/feedback/toast-store.ts'
import { ConsultCard } from '../consult/ConsultCard.tsx'
import type { ArtifactPendingAction } from './ArtifactRow.tsx'
import { RestorePlanView } from './RestorePlanView.tsx'
import { BackupInspectView } from './BackupInspectView.tsx'
import { redact } from '../../security/redaction.ts'
import css from '../base.module.css'
import page from '../page-library.module.css'

/**
 * 宿主/错误文本渲染前统一过 redact（AGENTS.md §UI 硬性规则 7；client-F4）。
 * 单列成一行：plan-text-redaction.test.ts 的「按渲染点」登记表需要一个唯一锚点。
 */
const redactErrorText = (err: unknown): string => redact(err instanceof Error ? err.message : String(err))

/**
 * 删除快照的失败文案：宿主用**码**区分两种拒绝（被事故恢复引用 / 引用清单读不出来），
 * 界面必须映射成本地化文案 —— 裸码上屏等于「用户看不懂为什么删不掉」。
 * 未知错误仍走 redactErrorText（脱敏不放松）。
 */
const snapshotDeleteErrorText = (err: unknown, t: TranslateNS<'config-manager'>): string => {
  const raw = err instanceof Error ? err.message : String(err)
  if (raw.includes('snapshot-referenced-by-recovery')) return t('library.snapshotReferencedByRecovery')
  if (raw.includes('recovery-reference-unreadable')) return t('library.snapshotReferenceUnreadable')
  return redactErrorText(err)
}

/** 一次待执行的行内动作（由 LibraryPanel 冒泡上来）。 */
export interface LibraryActionTarget {
  capability: ArtifactCapability
  row: ArtifactRow
}

export interface LibraryActionsProps {
  api: ConfigManagerApi
  /** 远端快照的「拉取」与咨询都要通道地址 → 需要 SyncApi（与同步页同源） */
  syncApi: SyncApi
  t: TranslateNS<'config-manager'>
  /** 哪一行触发了动作（null = 没有在进行的动作） */
  target: { capability: ArtifactCapability; row: ArtifactRow } | null
  /** 动作收尾（关闭弹窗 + 刷新列表 + 清忙态） */
  onDone: () => void
  /** 「这里是快照的恢复流程」不是「一次性的删除」——执行完成后要刷新产物列表 */
  onChanged: () => void
  /**
   * 导入 / 逛市场是**多阶段流程** → 交给壳层的 Task 面板，不在本组件里开 Modal。
   * marketId：市场条目的「安装」要**直达该条目**（面板就绪后自动进入它的下载/审阅），
   * 经壳层转成 Task 入参；其余入口不带（= 打开市场列表）。
   */
  onOpenTask: (kind: 'import' | 'market', marketId?: string) => void
  /**
   * 把「哪一行的哪个动作正在跑」上报给壳层（DESIGN §8.11「行内动作 pending」）。
   *
   * 为什么必须上报：本组件是产物库面板的**兄弟节点**（见文件头），行的读点在面板里。
   * 此前这里是 `const [busy, setBusy] = useState(false)` + `void busy` —— 写了一个
   * **读不到**的状态：行内按钮既不转圈也不禁用，同一个动作可以连点。
   */
  onPendingChange: (pending: ArtifactPendingAction | null) => void
}

/** 恢复计划弹窗的本地态（dry-run 结果 + 咨询报告） */
interface PlanState {
  snapshotId: string
  loading: boolean
  plan: Awaited<ReturnType<ConfigManagerApi['restoreSnapshot']>>['plan'] | null
  changeSummary: Awaited<ReturnType<ConfigManagerApi['restoreSnapshot']>>['changeSummary'] | undefined
  /** 预览时宿主给的计划指纹：执行时回传，让宿主发现「确认后磁盘又变了」（旧宿主不返回 → undefined） */
  planFingerprint: string | undefined
  error: string | null
}

/**
 * 「先拉取再做事」的进行中态（远端快照的两种动作共用）。
 * `mode` 决定标题与进度文案：pull = 落地后进导入向导（拉取即导入）；download = 落地后交浏览器下载。
 */
interface PullState {
  row: ArtifactRow
  mode: 'pull' | 'download'
  phase: 'running' | 'failed'
  error: string | null
}

export function LibraryActions({ api, syncApi, t, target, onDone, onChanged, onOpenTask, onPendingChange }: LibraryActionsProps) {
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  const [plan, setPlan] = useState<PlanState | null>(null)
  /**
   * 迁移前咨询：`null` = 弹窗关闭。
   * 带 row 是为了在标题里点名「咨询的是哪一份」——用户可能连点几行，不能只有一个孤零零的报告。
   */
  const [consult, setConsult] = useState<{ row: ArtifactRow; loading: boolean; error: string | null; report: ConsultReport | null } | null>(null)
  /**
   * 远端快照的**需要先拉取**的动作进行中态（拉取即导入 / 下载）。`null` = 弹窗关闭。
   * 用 Modal 而不是 Toast：拉取可能持续数秒，用户需要**看得见的进度**，
   * 且期间必须不能操作别处（Modal 的遮罩 + focus trap 正好提供了这一点）。
   * `mode` 只影响标题与进度文案 —— 两条路的差别在成功之后（进导入向导 / 交浏览器下载）。
   */
  const [pull, setPull] = useState<PullState | null>(null)
  const [running, setRunning] = useState(false)
  const [report, setReport] = useState<RestoreReport | null>(null)
  const [confirmRestore, setConfirmRestore] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<ArtifactRow | null>(null)
  const [inspect, setInspect] = useState<{ name: string; loading: boolean; error: string | null; result: BackupInspectResult | null } | null>(null)
  /**
   * 行内 pending 的统一出口：本组件不再自存忙态（自存就是上一个 bug 的成因），
   * 一律写进壳层，由壳层传回面板（`ArtifactRowView.pending`）。
   * 传 null = 这一行的动作收尾（成功或失败都要清，否则行会永远转圈）。
   */
  const reportPending = useCallback((key: string, capability: ArtifactCapability | null): void => {
    onPendingChange(capability === null ? null : { key, capability })
  }, [onPendingChange])

  /** 每次触发动作递增：快速连点时作废在途的 dry-run 响应（防晚到结果覆盖新选择）。 */
  const generation = useRef(0)

  /** 用户点了某个动作（由 LibraryPanel 向上冒泡过来）。 */
  const dispatch = useCallback(async (capability: ArtifactCapability, row: ArtifactRow): Promise<void> => {
    const gen = generation.current + 1
    generation.current = gen
    switch (capability) {
      case 'restore': {
        setPlan({ snapshotId: row.ref.snapshotId ?? '', loading: true, plan: null, changeSummary: undefined, planFingerprint: undefined, error: null })
        // dry-run 是网络往返：弹窗里已有骨架，行上也标出来（两份反馈不冲突，各自回答一个问题）
        reportPending(row.key, 'restore')
        // v3（用户要求）：恢复计划弹窗**不再内嵌「迁移前咨询」卡** —— 那个弹窗的职责是
        // 「这次恢复会改什么 + 确认执行」；咨询报告有自己的入口（产物库行 ⋯ 菜单 →「迁移前咨询」），
        // 想看报告的人可以单独打开。顺带省掉一次重量级请求（consult 要读快照内容做评分）。
        api.restoreSnapshot(row.ref.snapshotId ?? '', true).then(
          (res) => {
            if (!mounted.current || gen !== generation.current) return
            setPlan({ snapshotId: row.ref.snapshotId ?? '', loading: false, plan: res.plan ?? null, changeSummary: res.changeSummary, planFingerprint: res.planFingerprint, error: null })
            reportPending(row.key, null)
          },
          (err) => {
            if (!mounted.current || gen !== generation.current) return
            setPlan({ snapshotId: row.ref.snapshotId ?? '', loading: false, plan: null, changeSummary: undefined, planFingerprint: undefined, error: redactErrorText(err) })
            reportPending(row.key, null)
          },
        )
        return
      }
      /** 执行恢复（确认后）。宿主侧 RunRegistry 才是防重的权威，前端 running 只是 UX 镜像。 */
      case 'import': {
        // 加密备份必须先解锁 → 由导入向导的 decrypt 阶段承担；这里只把 zipPath 与形态带过去
        runStorePatchImport(row)
        onOpenTask('import')
        onDone()
        return
      }
      /**
       * 远端快照「拉取」= **拉取即导入**（用户定案）：
       * 宿主把该快照落地成本机 ZIP → 直接交给导入向导。
       *
       * 为什么走导入向导而不是「直接写配置」：导入向导已有解锁加密备份、选内容、
       * 冲突决策、执行前快照与回滚 —— 另造一条写入通道等于把这五件事重做一遍且更难回滚。
       *
       * 进度可见性：整个拉取期间是一个**阻塞式 Modal**（Radix 的遮罩 + focus trap
       * 天然禁用页面其余部分），按钮进加载态；成功后自动进入导入侧拉面板。
       */
      case 'pull': {
        setPull({ row, mode: 'pull', phase: 'running', error: null })
        void runRemoteDownload(row, syncApi).then(
          (result) => {
            if (!mounted.current) return
            // 把落地好的 ZIP 交给导入向导（与产物库行「导入」同一份载荷形态）
            runStorePatchImport({ ...row, ref: { ...row.ref, path: result.zipPath } } as ArtifactRow)
            setPull(null)
            onChanged()
            onOpenTask('import')
            onDone()
          },
          (err) => {
            const message = redactErrorText(err)
            if (mounted.current) setPull({ row, mode: 'pull', phase: 'failed', error: message })
            toast.error(message)
          },
        )
        return
      }
      /**
       * 市场条目的安装 = **打开「逛市场」流程并直达该条目**（下载 + 校验 + 免责 + 分步审阅）。
       * 为什么不在这里自己调 marketApi.download：那条路要重做解锁/免责/冲突决策/回滚四件事，
       * 而市场面板里已经有一份完整实现（MarketImportReview）；此处只负责把 itemId 带过去。
       */
      case 'install': {
        onOpenTask('market', row.ref.marketId)
        onDone()
        return
      }
      case 'inspect': {
        // 市场条目不再有这个动作（只有「安装」，见 ui/artifact-view.ts 的 marketRow）：
        // 原先它和安装同入口（都是开市场流程），是重复项。
        if (row.badges.includes('encrypted')) {
          setInspect({ name: fileNameOf(row), loading: false, error: t('backupFiles.inspectEncrypted'), result: null })
          return
        }
        // 展示名 = **实际文件名**：备份文件是磁盘上的名字，远端快照是本步即将落地成的名字
        const name = fileNameOf(row)
        setInspect({ name, loading: true, error: null, result: null })
        void (async () => {
          try {
            // 远端快照本机没有文件：先落地成本机 ZIP（与「拉取」同一条 /sync/download），
            // 再走备份文件那条只读分析 —— 「查看与对比」在两种来源上是**同一份实现**（§6.8 ②）。
            const zipPath = row.kind === 'remote-snapshot'
              ? (await runRemoteDownload(row, syncApi)).zipPath
              : (row.ref.path ?? '')
            const result = await api.inspectBackup(zipPath)
            if (mounted.current && gen === generation.current) setInspect({ name, loading: false, error: null, result })
          } catch (err) {
            if (mounted.current && gen === generation.current) {
              setInspect({ name, loading: false, error: redactErrorText(err), result: null })
            }
          }
        })()
        return
      }
      case 'download': {
        if (row.kind === 'remote-snapshot') {
          // 远端快照本机没有文件：先拉取落地（阻塞式 Modal 给进度，与「拉取」同一份体验），
          // 再把落地的 ZIP 交给**备份文件那条**下载通道 —— 两种来源的「下载」只有一份实现。
          // 落地文件名按快照时间生成（宿主默认叫 snapshot.zip，落进「下载」目录会分不清哪一份）。
          setPull({ row, mode: 'download', phase: 'running', error: null })
          void runRemoteDownload(row, syncApi).then(
            (staged) => {
              if (!mounted.current) return
              setPull(null)
              void api.download(staged.zipPath)
                .catch((err) => { toast.error(redactErrorText(err)) })
                .finally(() => { if (mounted.current) onDone() })
            },
            (err) => {
              const message = redactErrorText(err)
              if (mounted.current) setPull({ row, mode: 'download', phase: 'failed', error: message })
              toast.error(message)
            },
          )
          return
        }
        // 本机备份的下载**没有弹窗**（Blob + <a download>，立即），所以反馈只能落在行上：
        // 点击那颗按钮立刻转圈，直到浏览器收下这份文件（此前这里 setBusy 后无人读 ⇒ 零反馈）。
        reportPending(row.key, 'download')
        // 用户要求：直接走浏览器下载（落到「下载」目录），不弹系统保存对话框 ——
        // 备份文件是**可再生成的产物**，多一步选路径没有收益。
        // api.download 缺省即此语义（Blob + <a download>）；不要传 saveDialog: true。
        void api.download(row.ref.path ?? '')
          .catch((err) => { toast.error(redactErrorText(err)) })
          .finally(() => { if (mounted.current) { reportPending(row.key, null); onDone() } })
        return
      }
      case 'delete': {
        setConfirmDelete(row)
        return
      }
      case 'consult': {
        // 四种可迁移源共用一个入口（§6.8 ②）：咨询永远进 ⋯，不按来源造分叉。
        //
        // **先开弹窗、再去取参数**（顺序不能反）：consultInput 对远端快照要走 /sync/status
        // 拿通道地址（网络），旧顺序是「先 await 再开弹窗」⇒ 那一段页面完全没反应；
        // 而且它会**抛错**（无通道地址时 'sync channel address is unavailable'），
        // 先 await 的写法会让异常直接逃出 dispatch，弹窗永远不出现。
        setConsult({ row, loading: true, error: null, report: null })
        reportPending(row.key, 'consult')
        void (async () => {
          try {
            const input = await consultInput(row, syncApi)
            if (!mounted.current) return
            const rep = await api.consult(input)
            if (mounted.current) setConsult({ row, loading: false, error: null, report: rep })
          } catch (err) {
            const message = redactErrorText(err)
            if (mounted.current) setConsult({ row, loading: false, error: message, report: null })
            // Toast 与弹窗内错误都给：弹窗可能被立刻关掉，Toast 保证反馈不丢
            toast.error(message)
          } finally {
            if (mounted.current) { reportPending(row.key, null); onDone() }
          }
        })()
        return
      }
      default:
        onDone()
    }
  }, [api, t, onDone, onChanged, onOpenTask, reportPending])

  /**
   * 供 LibraryPanel 调用：把点击转进来。用 ref 暴露，避免面板每次渲染重建回调。
   *
   * **必须只消费一次**：此前的守卫把 `Date.now()` 拼进 key，而 `target` 对象在父层被复用，
   * 面板任何一次重渲染（例如**展开某一行**）都会让 key 变化 ⇒ 守卫失效 ⇒ 同一个动作被重复派发
   * （真机表现：点开「查看与对比」后再点行展开，弹窗又弹一次）。
   * 现在按 **`target` 的引用身份**记账：同一个对象只派发一次，父层把它置回 null 才允许下一次。
   */
  const consumed = useRef<LibraryActionTarget | null>(null)
  useEffect(() => {
    if (target === null) { consumed.current = null; return }
    if (consumed.current === target) return
    consumed.current = target
    void dispatch(target.capability, target.row)
  }, [target, dispatch])

  const execute = (): void => {
    const snapshotId = plan?.snapshotId
    if (snapshotId === undefined || running) return
    setRunning(true)
    setConfirmRestore(false)
    runStoreWatch()
    // 带上预览时的计划指纹：磁盘在这中间变了 → 宿主 409 plan-changed（绝不静默执行另一套动作）
    api.restoreSnapshot(snapshotId, false, plan?.planFingerprint).then(
      (res) => { if (mounted.current) { setRunning(false); setReport(res.report ?? null); setPlan(null); onChanged() } },
      (err) => {
        if (mounted.current) { setRunning(false); setPlan(null) }
        const raw = err instanceof Error ? err.message : String(err)
        if (raw.includes('plan-changed')) {
          // 环境已变化：说清并让用户重新预览（比执行一套没确认过的动作安全）
          toast.error(t('snapshots.planChanged'))
          return
        }
        toast.error(redactErrorText(err))
      },
    ).finally(() => { runStoreStopWatch() })
  }

  /**
   * 执行删除。**返回 Promise 是有意的**（DESIGN UI-25 ①档）：ConfirmDialog 只在 onConfirm
   * 返回 Promise 时自管 busy —— 这样弹窗在删除期间转圈、确认键与取消/遮罩/Esc 全禁用，
   * 用户不会在还在删的时候点第二下（此前的 void 版本：弹窗一动不动，可重复提交）。
   * 远端行还多一步 remotePayload（要通道地址），更要挡住重复点击。
   * 失败时**关窗 + toast**：错误文案在弹窗里既没人读，也会被下一次打开冲掉。
   */
  const doDelete = async (): Promise<void> => {
    const row = confirmDelete
    if (row === null) return
    const done = (): void => { if (mounted.current) { setConfirmDelete(null); onChanged(); onDone() } }
    try {
      if (row.kind === 'snapshot') {
        await api.deleteSnapshot(row.ref.snapshotId ?? '')
        toast.ok(t('snapshots.deleted'))
        done()
        return
      }
      if (row.kind === 'backup-file') {
        await api.deleteBackupFile(fileNameOf(row))
        toast.ok(t('backupFiles.deleted', { name: fileNameOf(row) }))
        done()
        return
      }
      if (row.kind === 'remote-snapshot') {
        // 删的是**远端那一份**（只动远端，见宿主 SyncEngine.deleteSnapshot）：需要通道 + 地址，
        // 与拉取/咨询同源取（prepareSync 只认 repoUrl/url）。
        const payload = await remotePayload(syncApi)
        await syncApi.deleteSnapshot({ ...payload, snapshotId: row.ref.remoteId ?? '' })
        toast.ok(t('library.remoteDeleted'))
        done()
      }
    } catch (err) {
      if (mounted.current) setConfirmDelete(null)
      // 快照删除有两条可映射的宿主码（被事故恢复引用 / 清单读不出），其余走脱敏原文
      toast.error(row.kind === 'snapshot' ? snapshotDeleteErrorText(err, t) : redactErrorText(err))
    }
  }

  return (
    <>
      {/* 迁移前咨询：单次决策 + 报告（§1 容器判据）→ Modal。
          与「恢复计划预览」分开：来源与时机都不同，混在一个弹窗里会让人以为咨询是恢复的前置步骤。

          **不要加 `wide`**（2026-12-09）：`wide` = `.dialogWide`（min(720, 100vw-48, 96%)），
          与 `.dialogLibrary` 的 520 是同特异度的两条宽度规则，后者在文件里更靠前 ⇒ 永远是 wide 赢，
          稿的 520 从没生效（实测 562 视口下 = 514）。库页 5 个弹窗统一走 className 里的稿宽度。 */}
      <Modal
        open={consult !== null}
        onClose={() => { if (consult?.loading !== true) setConsult(null) }}
        title={api.t('consult.title')}
        className={css.dialogLibrary}
        busy={consult?.loading === true}
      >
        <Modal.Header
          title={api.t('consult.title')}
          closeLabel={t('common.close')}
          onClose={() => { setConsult(null) }}
          closeDisabled={consult?.loading === true}
        />
        <Modal.Body scroll>
          {consult !== null && (
            <>
              <div className={css.hint}>{fileNameOf(consult.row)}</div>
              {/* 迁移前咨询：正文块（多段报告）→ 按行铺骨架 */}
              {consult.loading && <Skeleton shape="line" count={5} label={api.t('consult.loading')} />}
              {consult.error !== null && <Banner kind="error">{consult.error}</Banner>}
              {consult.report !== null && <ConsultCard report={consult.report} t={api.t} />}
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button disabled={consult?.loading === true} onClick={() => { setConsult(null) }}>{t('common.close')}</Button>
        </Modal.Footer>
      </Modal>

      {/* 远端快照的「先拉取」动作（拉取即导入 / 下载）：进行中 / 失败。
          用 Modal 是因为拉取可能数秒，用户需要看得见的进度，且期间必须不能操作别处
          （遮罩 + focus trap 天然满足）。标题与进度文案按 mode 分（见 pullTitle / pullProgressLabel）。 */}
      <Modal
        open={pull !== null}
        onClose={() => { if (pull?.phase !== 'running') setPull(null) }}
        title={pullTitle(pull, t)}
        className={`${css.dialogLibrary} ${css.dialogLibraryCompact}`}
        busy={pull?.phase === 'running'}
      >
        <Modal.Header
          title={pullTitle(pull, t)}
          closeLabel={t('common.close')}
          onClose={() => { setPull(null) }}
          closeDisabled={pull?.phase === 'running'}
          trailing={pull?.phase === 'running'
            ? <Badge kind="info" className={css.pullBadge}>{t('library.pullBadge')}</Badge>
            : undefined}
        />
        <Modal.Body scroll>
          {pull !== null && (
            <>
              {/* 稿 D-04:215-226：左侧 Spinner + 主文案，右侧文件名（等宽、省略）。
                  文件名不是「说明文字」：它是这次操作唯一能区分对象的标识，必须与状态同排可见。 */}
              <div className={css.pullMeta}>
                <span className={css.pullStatus}>
                  {pull.phase === 'running' && (
                    <>
                      <Spinner label={pullProgressLabel(pull.mode, t)} />
                      <span>{pullProgressLabel(pull.mode, t)}</span>
                    </>
                  )}
                </span>
                <span className={css.pullName} title={fileNameOf(pull.row)}>{fileNameOf(pull.row)}</span>
              </div>
              {/* 不定态进度条：宿主不回报分区级进度（/sync/pull 是一次 RPC），
                  所以只表达「在动」，不编造百分比（稿上的 12/18 与 68% 无数据来源）。 */}
              {pull.phase === 'running' && (
                <span
                  className={css.progressTrack + ' ' + css.pullTrack}
                  role="progressbar"
                  aria-valuetext={pullProgressLabel(pull.mode, t)}
                >
                  <span className={css.progressBar + ' ' + css.progressIndeterminate + ' ' + css.pullBar} />
                </span>
              )}
              {pull.phase === 'failed' && pull.error !== null && (
                <>
                  <Banner kind="error">{pull.error}</Banner>
                  {/* 失败后的**边界声明**（稿 D-04 失败态）：只说错误码等于让用户自己猜
                      「是不是已经写了半个包 / 动过我的配置」。文案的边界按宿主实现校准过：
                      `SyncEngine.downloadSnapshot` 先在临时目录打包、最后才 rename 到目标目录，
                      所以失败时**至少**没有产出可用的备份文件；配置侧全程只读。
                      因此这里写「没有产出可用的备份文件 + 本机配置与同步基线没变」，
                      而**不写**「没有落地任何文件」—— copyFile 中途失败可能留下半包，
                      那句话客户端证明不了（AGENTS.md「两侧诚实」）。 */}
                  <div className={css.hint}>{t('library.pullFailedNoWrite')}</div>
                </>
              )}
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button disabled={pull?.phase === 'running'} onClick={() => { setPull(null) }}>{t('common.close')}</Button>
        </Modal.Footer>
      </Modal>

      {/* 恢复计划预览：dry-run 结果（只读）。v3：不再内嵌迁移前咨询卡（用户要求）。 */}
      <Modal
        open={plan !== null}
        onClose={() => { if (!running) setPlan(null) }}
        title={t('snapshots.planTitle')}
        className={css.dialogLibrary}
        busy={running}
      >
        <Modal.Header
          title={t('snapshots.planTitle')}
          closeLabel={t('common.close')}
          onClose={() => { setPlan(null) }}
          closeDisabled={running}
        />
        <Modal.Body scroll>
          {/* 恢复计划预览：结果是一张「文件 → 动作」表 → 按表格铺骨架 */}
          {plan?.loading === true && <SkeletonTable rows={6} label={t('common.loading')} />}
          {plan?.error !== null && plan?.error !== undefined && <Banner kind="error">{plan.error}</Banner>}
          {plan?.plan != null && plan.plan.actions.length === 0 && <Empty>{t('snapshots.noActions')}</Empty>}
          {plan?.plan != null && plan.plan.actions.length > 0 && (
            <RestorePlanView
              key={plan.snapshotId}
              api={api}
              t={t}
              snapshotId={plan.snapshotId}
              plan={plan.plan}
              changeSummary={plan.changeSummary}
            />
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button disabled={running} onClick={() => { setPlan(null) }}>{t('common.cancel')}</Button>
          <Button
            variant="danger"
            disabled={running || !planHasExecutableActions(plan?.plan ?? null)}
            loading={running}
            onClick={() => { setConfirmRestore(true) }}
          >
            {running ? t('snapshots.executing') : t('snapshots.execute')}
          </Button>
        </Modal.Footer>
      </Modal>

      {/* 执行恢复二次确认 */}
      <ConfirmDialog
        open={confirmRestore}
        title={t('snapshots.confirmTitle')}
        message={t('snapshots.confirmRestore')}
        confirmLabel={t('snapshots.execute')}
        cancelLabel={t('common.cancel')}
        danger
        busy={running}
        onConfirm={execute}
        onCancel={() => { setConfirmRestore(false) }}
      />

      {/* 删除二次确认（快照 / 备份文件 / **远端快照**；三者都不可恢复）
          —— 远端那条多两句：删的是**远端仓库里的文件**，命中当前基线时如实提示后果。 */}
      <ConfirmDialog
        open={confirmDelete !== null}
        title={confirmDelete === null ? t('snapshots.deleteConfirmTitle')
          : confirmDelete.kind === 'backup-file' ? t('backupFiles.deleteConfirmTitle')
            : confirmDelete.kind === 'remote-snapshot' ? t('library.remoteDeleteTitle')
              : t('snapshots.deleteConfirmTitle')}
        message={confirmDelete === null ? undefined
          : confirmDelete.kind === 'backup-file'
            ? t('backupFiles.deleteConfirm')
            : confirmDelete.kind === 'remote-snapshot'
              ? t('library.remoteDeleteConfirm', { time: timeText(confirmDelete) })
              : t('snapshots.deleteConfirm', { time: timeText(confirmDelete) })}
        /* 稿的删除确认是三段：结论 → 等宽对象名 → 边界说明。
           对象名单独成行（等宽、可整段读），不再塞进结论句里 —— 文件名长时那句话会被折成两行。 */
        description={confirmDelete !== null && confirmDelete.kind === 'backup-file' ? (
          <>
            <code>{fileNameOf(confirmDelete)}</code>
            <div className={css.hint}>{t('backupFiles.deleteBoundary')}</div>
          </>
        ) : undefined}
        cardClassName={`${css.dialogLibrary} ${css.dialogLibraryNarrow}`}
        confirmLabel={confirmDelete === null ? t('snapshots.delete')
          : confirmDelete.kind === 'backup-file' ? t('backupFiles.delete')
            : confirmDelete.kind === 'remote-snapshot' ? t('library.delete')
              : t('snapshots.delete')}
        cancelLabel={t('common.cancel')}
        danger
        onConfirm={doDelete}
        onCancel={() => { setConfirmDelete(null) }}
      >
        {/* 「命中当前基线」不是附注，而是会给用户带来后果的一句事实（稿 D-07:214-219）：
            从 message 里拆出来做成警告盒，正文只留「删什么、为什么不可恢复」。 */}
        {confirmDelete !== null && confirmDelete.kind === 'remote-snapshot' && confirmDelete.badges.includes('current') && (
          <div className={page.confirmNote}>
            <span className={page.confirmNoteIcon} aria-hidden="true"><Icon name="warn" size={14} /></span>
            <span>{t('library.remoteDeleteBaseline')}</span>
          </div>
        )}
      </ConfirmDialog>

      {/* 查看与对比（只读，零写入） */}
      <Modal open={inspect !== null} onClose={() => { setInspect(null) }} title={t('backupFiles.inspect')} className={css.dialogLibrary}>
        <Modal.Header title={t('backupFiles.inspect')} closeLabel={t('common.close')} onClose={() => { setInspect(null) }} />
        <Modal.Body scroll>
          {inspect !== null && <div className={css.hint} data-testid="inspect-backup-name">{inspect.name}</div>}
          {inspect?.loading === true && <SkeletonList count={3} label={t('backupFiles.inspectLoading')} />}
          {inspect?.error != null && <Banner kind="error">{inspect.error}</Banner>}
          {inspect !== null && !inspect.loading && inspect.result === null && inspect.error === null && <Empty>{t('backupFiles.inspectEmpty')}</Empty>}
          {inspect?.result != null && <BackupInspectView result={inspect.result} t={t} />}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="ghost" onClick={() => { setInspect(null) }}>{t('common.close')}</Button>
        </Modal.Footer>
      </Modal>

      {/* 执行恢复的报告（一次性回执，必须给显式退出入口） */}
      <Modal open={report !== null} onClose={() => { setReport(null) }} title={t('snapshots.reportTitle')} className={css.dialogLibrary}>
        <Modal.Header title={t('snapshots.reportTitle')} closeLabel={t('common.close')} onClose={() => { setReport(null) }} />
        <Modal.Body scroll>
          {report !== null && (
            <>
              {report.preRestoreDir !== undefined && report.preRestoreDir !== '' && (
                <div className={css.hint}>{t('snapshots.preRestoreDir', { dir: redact(report.preRestoreDir) })}</div>
              )}
              {reportLine(t('snapshots.restored'), report.restored, t)}
              {reportLine(t('snapshots.removedPlugins'), report.removedPlugins, t)}
              {reportLine(t('snapshots.manualHints'), report.manualHints, t, true)}
              {reportLine(t('snapshots.failed'), report.failed.map((f) => ({ path: f.item, text: f.reason })), t, true)}
              {reportLine(t('snapshots.skipped'), report.skipped, t)}
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="primary" onClick={() => { setReport(null) }}>{t('snapshots.reportDone')}</Button>
        </Modal.Footer>
      </Modal>

    </>
  )
}

/* ------------------------------------------------------------------ 内部工具 */

/** 行的可读名字（弹窗标题 / 确认文案里用它，不重复拼 kind 标签） */
function titleText(row: ArtifactRow): string {
  return row.title.kind === 'text' ? row.title.value : row.title.iso
}

/**
 * 行的**文件名**（弹窗标题行 / 删除确认 / 落地名都用它）。
 *  - 备份文件 = 磁盘上的名字（删除接口按**文件名**而不是路径收 · 宿主侧只认 exports 目录内的 .zip）；
 *  - 远端快照 = 本机即将产出的落地名（由快照时间生成，见 remoteSnapshotFileName）；
 *  - 其余（本机快照）退回行标识。
 */
function fileNameOf(row: ArtifactRow): string {
  if (row.kind === 'remote-snapshot') return remoteSnapshotFileName(row.at ?? '', row.ref.remoteId ?? '')
  const text = titleText(row)
  return text.split(/[\\/]/).pop() ?? text
}

/** 弹窗文案里的时间：走与列表行同一份格式化（绝不把裸 ISO 甩给用户）。 */
function timeText(row: ArtifactRow): string {
  return row.title.kind === 'time' ? formatDateTimeFull(row.title.iso) : ''
}

/** 拉取/下载弹窗的标题（同一个 Modal 承载两条路，只有文案分叉）。 */
function pullTitle(pull: PullState | null, t: TranslateNS<'config-manager'>): string {
  return pull?.mode === 'download' ? t('library.downloadTitle') : t('library.pullTitle')
}

/** 进行中的一句话：说清后半程（拉取之后是**导入**还是**下载**），别让用户以为只是比对差异。 */
function pullProgressLabel(mode: PullState['mode'], t: TranslateNS<'config-manager'>): string {
  return mode === 'download' ? t('library.downloading') : t('library.pulling')
}

/**
 * 远端动作所需的**通道载荷**（transport + 地址）：宿主 `prepareSync` 要地址，
 * 只给快照 id 会被 400 `repoUrl is required` 挡回（真机反馈）。
 * 咨询 / 拉取 / 下载 / 删除四条远端动作共用这一份判定，避免各写一份而分叉。
 * 地址从 /sync/status 现取，与产物库加载远端列表同源。
 */
/**
 * 从 /sync/status 响应解析当前可用的远端通道与请求载荷（覆盖 git/webdav/s3/gist 四通道）。
 * 优先取 lastSyncChannel 或 transport.type；若首选通道未就绪，按 SYNC_CHANNEL_ORDER 顺延找第一个已就绪通道。
 */
export function resolveRemoteChannelPayload(
  status: SyncStatusResponse,
): { channel: SyncChannel; payload: SyncPushBody } | null {
  const preferred: SyncChannel = isClientChannel(status.lastSyncChannel)
    ? status.lastSyncChannel
    : isClientChannel(status.transport?.type)
      ? status.transport.type
      : 'git'
  const candidates: SyncChannel[] = [
    preferred,
    ...SYNC_CHANNEL_ORDER.filter((ch) => ch !== preferred),
  ]
  const cloud = cloudFormFromStatus(status)
  for (const ch of candidates) {
    const form: SyncFormSnapshot = {
      channel: ch,
      repoUrl: status.repoUrl ?? '',
      gitSubdir: status.subdir ?? '',
      token: '',
      webdavUrl: status.webdav?.url ?? '',
      webdavUsername: status.webdav?.username ?? '',
      webdavPassword: '',
      ...cloud,
      s3Secret: '',
      gistToken: '',
    }
    if (channelRemoteReady(form)) {
      return { channel: ch, payload: buildSyncChannelBody(form) }
    }
  }
  return null
}

async function remotePayload(syncApi: SyncApi): Promise<SyncPushBody> {
  // 只要通道与地址，不要工作副本的 ahead/dirty/远端快照（省 5 次 git 子进程启动）
  const status = await syncApi.status({ workDirDetail: false })
  const resolved = resolveRemoteChannelPayload(status)
  if (resolved === null) throw new Error('sync channel address is unavailable')
  return resolved.payload
}

/**
 * 「迁移前咨询」的输入：**四种可迁移源统一走这一个入口**（§6.8 ②）。
 * 每种的 id 语义不同（快照 id / 备份路径 / 远端快照 id），照 consult 路由的契约给。
 */
async function consultInput(
  row: ArtifactRow,
  syncApi: SyncApi,
): Promise<SyncPushBody & { type: 'export-zip' | 'local-snapshot' | 'remote-snapshot'; id: string; snapshotId?: string }> {
  if (row.kind === 'snapshot') return { type: 'local-snapshot', id: row.ref.snapshotId ?? '', snapshotId: row.ref.snapshotId }
  if (row.kind === 'remote-snapshot') {
    // 远端来源**必须**带通道与地址（与拉取/下载/删除共用 remotePayload 那一份判定）
    const remote = await remotePayload(syncApi)
    return { ...remote, type: 'remote-snapshot', id: row.ref.remoteId ?? '', snapshotId: row.ref.remoteId }
  }
  return { type: 'export-zip', id: row.ref.path ?? '' }
}

/**
 * 远端快照「拉取即导入」：取通道与地址 → 调 /sync/download 让宿主**落地成本机 ZIP**。
 *
 * 为什么不能只传 id：宿主 `prepareSync` 需要 transport + 地址（repoUrl / url），
 * 只传 id 会被 400 `repoUrl is required` 挡回 —— 远端咨询踩的是同一个坑。
 * 地址从 /sync/status 现取，与产物库加载远端列表同源（同一份判定，不分叉）。
 *
 * 为什么用 /sync/download 而不是 /sync/pull：pull 只回**差异预览**（临时 ZIP 用完即删），
 * 拿不到可导入的文件；download 把 ZIP 留在宿主的 incoming 目录并回传路径。
 */
async function runRemoteDownload(row: ArtifactRow, syncApi: SyncApi): Promise<{ ok: boolean; zipPath: string; snapshotId: string }> {
  const payload = await remotePayload(syncApi)
  // name：宿主的落地默认名是 snapshot.zip，落进「下载」目录会分不清是哪一份快照
  // （见 remoteSnapshotFileName）；导入向导显示的也是这同一个名字。
  return await syncApi.download({ ...payload, snapshotId: row.ref.remoteId ?? '', name: fileNameOf(row) })
}

/** 把备份交给导入向导：它消费 runStore.library.pendingZip，连容器形态一起带过去（issue #55）。 */
function runStorePatchImport(row: ArtifactRow): void {
  const path = row.ref.path ?? ''
  const name = fileNameOf(row)
  // 不再写 panel：导入不是页面（导航里已无该项）。写 panel='import' 会把页面区切到
  // 一个不存在的页（真机：闪一下 + tab 高亮全灭），并把随后 openTask 的 origin 记成 'import'。
  runStore.patch({
    library: {
      pendingZip: {
        zipPath: path,
        name,
        ...(row.badges.includes('encrypted') ? { containerType: 'encrypted' as const } : {}),
      },
    },
  })
}

function runStoreWatch(): void { runStore.watchRunning('restore', 500) }
function runStoreStopWatch(): void { runStore.stopRunWatch('restore') }

/** 报告条目：纯文本，或「路径 + 原因」两段（路径等宽，原因沿用行字色） */
type ReportLineItem = string | { path: string; text: string }

function reportLine(title: string, items: ReportLineItem[], t: TranslateNS<'config-manager'>, warn = false) {
  if (items.length === 0) return null
  return (
    <div className={page.inspectGroup} key={title}>
      <div className={css.groupHeader}>
        {/* 组标题用正文档字号 + 600（.reportGroupTitle）：裸 <strong> 在 11px 小节头里比条目还小 */}
        <strong className={warn ? `${css.reportGroupTitle} ${css.warnText}` : css.reportGroupTitle}>{title}{t('common.parens', { text: String(items.length) })}</strong>
      </div>
      <div className={css.reportScroll}>
        <ul className={css.reportList}>
          {items.map((item, i) => (
            <li key={`${title}-${i}`} className={css.reportItem}>
              {typeof item === 'string' ? item : (
                <>
                  <span className={css.reportItemPath}>{item.path}:</span>
                  <span>{item.text}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
