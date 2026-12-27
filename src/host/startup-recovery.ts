/**
 * 宿主 Phase 3 启动恢复探测与异步分类 barrier（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import { FileSnapshotStore, verifySnapshot } from '../core/index.ts'
import { StartupClassifyTimeoutError, withBootTimeout, type createBootStateLifecycle } from '../core/crash-report.ts'
import { reclaimStaleLockAtStartup } from '../core/env-lock-lifecycle.ts'
import type { HostLifecycle, StartupVerdict } from '../core/host-schedulers/lifecycle-hooks.ts'
import { Phase3Recovery, mapLockStateForStartup } from '../core/phase3-host.ts'
import { isValidSnapshotId } from '../core/restore.ts'
import { classifyStartup, FAIL_CLOSED_STARTUP, resolveStartupSafeMode } from '../core/startup-barrier.ts'
import type { EnvironmentLockManager } from '../utils/env-lock.ts'
import type { Logger } from '../utils/logger.ts'

export interface StartupRecoveryDeps {
  dataDir: string
  snapshotsDir: string
  pluginVersion: string
  envLockManager: EnvironmentLockManager
  bootState: ReturnType<typeof createBootStateLifecycle>
  log: Logger
  lifecycleRef: { current: HostLifecycle | null }
  startupVerdictRef: { value: StartupVerdict | null }
}

export function installStartupRecovery(deps: StartupRecoveryDeps): Phase3Recovery {
  const {
    dataDir,
    snapshotsDir,
    pluginVersion,
    envLockManager,
    bootState,
    log,
    lifecycleRef,
    startupVerdictRef,
  } = deps

  const phase3Recovery = new Phase3Recovery({
    dataDir,
    packageVersion: pluginVersion,
    snapshotExists: async (snapshotId, binding) => {
      if (snapshotId === null || snapshotId === '') return false
      if (!isValidSnapshotId(snapshotId)) return false
      const v = await verifySnapshot(snapshotsDir, snapshotId)
      if (!v.ok) return false
      const snap = await new FileSnapshotStore({ dir: snapshotsDir }).load(snapshotId).catch(() => null)
      if (snap === null) return false
      if (snap.readiness !== 'READY') return false
      if (binding?.operationId !== undefined && snap.operationId !== binding.operationId) return false
      if (binding?.ownerInstanceId !== undefined && snap.ownerInstanceId !== binding.ownerInstanceId) return false
      if (binding?.environmentFingerprint !== undefined && snap.environmentFingerprint !== binding.environmentFingerprint) return false
      return true
    },
  })

  phase3Recovery.probeSafeModeSync()
  if (phase3Recovery.safeModeActive) {
    log.warn('Phase 3 SAFE MODE 激活：存在未恢复的 transaction，destructive 操作被阻断（如需恢复请先显式处理）')
  }

  void (async () => {
    try {
      await phase3Recovery.initFingerprint()
      const lockInsp = await envLockManager.inspectLockState()
      const staleOwnerId = lockInsp.state === 'STALE_LOCK_DETECTED' || lockInsp.state === 'UNKNOWN_STATE'
        ? await phase3Recovery.captureStaleOwnershipInstanceId()
        : null
      const startupState = classifyStartup({
        store: phase3Recovery.store,
        hooks: phase3Recovery.recoveryHooks,
        env: {
          environmentFingerprint: phase3Recovery.recoveryEnvFingerprint,
          isLiveOwner: async () => false,
          ...(staleOwnerId ? { expectedOwnershipInstanceId: staleOwnerId } : {}),
        },
        lockState: mapLockStateForStartup(lockInsp.state),
      })
      const { state } = await withBootTimeout(startupState.classify(), bootState.timeoutMs)
      const effectiveLockState = await reclaimStaleLockAtStartup({ kind: state.kind, inspected: lockInsp.state, lock: envLockManager, log })
      const safeModeVerdict = resolveStartupSafeMode({
        kind: state.kind,
        lockState: effectiveLockState,
        currentlyBlocked: phase3Recovery.safeModeActive,
      })
      phase3Recovery.safeModeActive = safeModeVerdict.blocked
      if (safeModeVerdict.clearStaleMarker) {
        await phase3Recovery.clearSafeMode().catch(() => undefined)
        log.info('Phase 3 启动分类 NORMAL：上一轮遗留的 SAFE MODE 标记已复位（无未决事务、无活锁者）')
      }
      const verdict: StartupVerdict = state.kind === 'NORMAL' ? 'NORMAL' : 'BLOCKED'
      startupVerdictRef.value = verdict
      if (state.kind === 'RECOVERY_REQUIRED' || state.kind === 'NEEDS_ATTENTION') {
        log.warn(`Phase 3 ${state.kind}：上次 destructive operation 崩溃残留，需显式恢复；destructive 调度器未启动（read-only host 存活）`)
      }
      lifecycleRef.current?.onStartupClassified(verdict)
      await bootState.markOk()
      bootState.settle()
    } catch (err) {
      startupVerdictRef.value = FAIL_CLOSED_STARTUP.startSchedulers ? 'NORMAL' : 'BLOCKED'
      if (FAIL_CLOSED_STARTUP.safeModeRequired) {
        phase3Recovery.safeModeActive = true
        await phase3Recovery.store.writeSafeMode(true).catch(() => undefined)
      }
      await bootState.markOk()
      bootState.settle()
      if (err instanceof StartupClassifyTimeoutError) {
        log.warn('启动分类超时（fail-closed：调度器不启动、SAFE MODE 按既有语义置起；boot-state 已置 ok:true）', { timeoutMs: bootState.timeoutMs, code: err.code })
      }
      log.warn('Phase 3 启动 reconcile 失败（fail-closed：SAFE MODE 已置、destructive 路由与调度器均被阻断）', {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  })()
    .catch((error: unknown) => {
      try {
        log.warn('Phase 3 启动分类收尾异常（fail-closed 结论已尽力落地）', { error: error instanceof Error ? error.message : String(error) })
      } catch {
        /* 日志通道也失败时保持静默 */
      }
    })
    .finally(() => {
      bootState.settle()
      void bootState.markOk().catch(() => undefined)
    })

  return phase3Recovery
}
