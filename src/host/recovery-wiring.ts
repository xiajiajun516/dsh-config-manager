/**
 * 宿主 Phase 5 事故恢复编排与执行器装配（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import { join } from 'node:path'

import { FileSnapshotStore } from '../core/index.ts'
import { JournalStore } from '../core/journal.ts'
import type { MsgFunc } from '../core/messages.ts'
import type { Phase3Recovery } from '../core/phase3-host.ts'
import { createRecoveryOrchestrator, type RecoveryExecutorFns } from '../core/recovery-orchestrator.ts'
import { planRestore } from '../core/restore.ts'
import { rollback as performRollback } from '../core/import-rollback.ts'
import type { RunRegistry } from '../core/run-registry.ts'
import type { ConfigAdapter, HostContext } from '../core/types.ts'
import { executeRestorePlan, makeRestoreExecutor } from '../routes/route-support.ts'
import type { EnvironmentLockManager, MutationLockPort } from '../utils/env-lock.ts'

export interface HostRecoveryWiringDeps {
  dataDir: string
  snapshotsDir: string
  runs: RunRegistry
  host: HostContext & {
    phase3Recovery?: Phase3Recovery
    mutationLock?: MutationLockPort
  }
  adapters: ConfigAdapter[]
  msg: MsgFunc
}

export function createHostRecoveryWiring(deps: HostRecoveryWiringDeps): {
  recoveryOrchestrator: ReturnType<typeof createRecoveryOrchestrator>
  makeRecoveryExecutors: (runId: string) => RecoveryExecutorFns
} {
  const { dataDir, snapshotsDir, runs, host, adapters, msg } = deps

  const recoveryOrchestrator = createRecoveryOrchestrator({
    store: host.phase3Recovery?.store ?? new JournalStore({ transactionsDir: join(dataDir, 'transactions') }),
    runs,
    snapshotsDir,
    host,
    msg,
    snapshotExists: async (snapshotId, binding) => {
      if (host.phase3Recovery === undefined) return false
      return host.phase3Recovery.recoveryHooks.snapshotExists(snapshotId, binding)
    },
    getEnvironmentFingerprint: () => host.phase3Recovery?.recoveryEnvFingerprint ?? 'unknown',
    clearSafeMode: async () => {
      if (host.phase3Recovery !== undefined) await host.phase3Recovery.clearSafeMode()
    },
    safeModeBlocked: () => host.phase3Recovery?.safeModeActive === true,
    inspectLockState: async () => {
      const port = host.mutationLock as EnvironmentLockManager | undefined
      if (port === undefined) return { state: 'FREE' }
      const insp = await port.inspectLockState()
      return {
        state: insp.state,
        ...(insp.detail !== undefined ? { detail: insp.detail } : {}),
        ...(insp.ownerInstanceId !== undefined ? { ownerInstanceId: insp.ownerInstanceId } : {}),
      }
    },
    recoverStaleLock: async () => {
      const port = host.mutationLock as EnvironmentLockManager | undefined
      if (port === undefined) return { ok: false, removed: false, state: 'FREE', detail: 'no lock port configured' }
      return port.recoverStaleLock()
    },
  })

  const makeRecoveryExecutors = (runId: string): RecoveryExecutorFns => ({
    performRestore: async (snapshotId) => {
      const dir = join(snapshotsDir, snapshotId)
      const restoreOpts = {
        snapshotDir: dir,
        homeDir: host.homeDir,
        profile: host.profile ?? 'web',
        settingsPath: undefined,
        msg,
        snapshotsRoot: snapshotsDir,
        environmentFingerprint: host.phase3Recovery?.recoveryEnvFingerprint ?? 'unknown',
        requireOperationBound: true,
        currentDshVersion: host.dshVersion,
      }
      const plan = await planRestore(restoreOpts)
      const report = await executeRestorePlan(plan, makeRestoreExecutor(dir, host, host.profile ?? 'web'), (info) => {
        runs.update(runId, { section: 'recovery', item: info.index, itemTotal: info.total, detail: info.detail })
      })
      return { full: report.failed.length === 0, failed: report.failed.map((f) => f.item) }
    },
    performRollback: async (snapshotId) => {
      const store = new FileSnapshotStore({ dir: snapshotsDir })
      const snap = await store.load(snapshotId)
      const report = await performRollback({ ctx: host, snapshot: snap, store, adapters })
      return { full: report.full, failed: report.failed.map((f) => f.item) }
    },
  })

  return { recoveryOrchestrator, makeRecoveryExecutors }
}
