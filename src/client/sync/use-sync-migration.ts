/**
 * Sync v1 → v2 主动迁移的界面编排（Phase 2 方案 A）：进页探测 → 需要则自动执行 →
 * 阻塞时给出持久状态与受控归档重置出口。
 *
 * 为什么单独成文件：这段状态与异步流程不再压进主控制器（装配层有体量棘轮），
 * 阻塞原因不再被 join 成裸机器码 toast；是否可重置由视图层按 blocker 决定。
 */
import { useEffect, useRef, useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { SectionId } from '../../schema/types.ts'
import { toast } from '../common/feedback/toast-store.ts'
import { redact } from '../../security/redaction.ts'
import type { SyncApi } from './sync-api.ts'
import { unavailableReasonText } from './v2/v2-labels.ts'

export interface SyncMigrationControl {
  /** 阻塞时的 blocker 码；null = 未阻塞（或尚未探测） */
  readonly blocked: readonly string[] | null
  /** 受控出口：归档并重置冲突/损坏的迁移目标，成功后重新探测 */
  readonly reset: () => Promise<void>
}

export function useSyncMigration(
  api: SyncApi,
  t: TranslateNS<'config-manager-sync'>,
  eligible: boolean,
  getSections: () => readonly SectionId[],
  onMigrated: () => Promise<void>,
): SyncMigrationControl {
  const [blocked, setBlocked] = useState<readonly string[] | null>(null)
  const attemptedRef = useRef(false)
  const aliveRef = useRef(true)
  useEffect(() => () => { aliveRef.current = false }, [])

  const probeAndRun = async (): Promise<void> => {
    try {
      const probe = await api.getSyncV2Migration()
      if (!aliveRef.current || !probe.available) return
      if (probe.data.status === 'blocked') {
        setBlocked(probe.data.blockers)
        return
      }
      setBlocked(null)
      if (probe.data.status !== 'needed') return
      const res = await api.runSyncV2Migration(probe.data.planId, getSections())
      if (!aliveRef.current) return
      if (!res.available) {
        toast.error(t('toast.syncV2Unavailable', { reason: unavailableReasonText(res.reason, res.detail, t) }))
        return
      }
      if (res.data.status === 'done' && (res.data.localMigrated || res.data.remoteBootstrapped)) {
        await onMigrated()
      }
    } catch (err) {
      if (aliveRef.current) {
        toast.error(t('toast.syncV2Unavailable', { reason: redact(err instanceof Error ? err.message : String(err)) }))
      }
    }
  }

  useEffect(() => {
    if (!eligible || attemptedRef.current) return
    attemptedRef.current = true
    void probeAndRun()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligible])

  const reset = async (): Promise<void> => {
    try {
      const res = await api.resetSyncV2Migration()
      if (!aliveRef.current) return
      if (!res.available) {
        toast.error(t('migration.resetFailed') + t('common.labelSeparator') + redact(unavailableReasonText(res.reason, res.detail, t)))
        return
      }
      setBlocked(null)
      toast.ok(t('migration.resetDone'))
      await probeAndRun()
    } catch (err) {
      if (aliveRef.current) {
        toast.error(t('migration.resetFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
      }
    }
  }

  return { blocked, reset }
}
