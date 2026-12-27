/**
 * 宿主运行期调度器与备份引擎装配（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import { mkdirSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'

import { cleanupCaches } from '../core/cache-cleaner.ts'
import { beginBootState, createBootStateLifecycle, resolveStartupClassifyTimeoutMs } from '../core/crash-report.ts'
import { createCacheCleanupScheduler } from '../core/host-schedulers/cache-cleanup.ts'
import { MIGRATION_HISTORY_DIR, type MigrationStore } from '../core/migration-history.ts'
import type { Phase3Recovery } from '../core/phase3-host.ts'
import type { RunRegistry } from '../core/run-registry.ts'
import type { ConfigAdapter, HostContext, SecretScanner } from '../core/types.ts'
import { AUTO_BACKUP_PREFIX } from '../sync/backup-files.ts'
import { BackupScheduler } from '../sync/backup-scheduler.ts'
import type { MutationLockPort } from '../utils/env-lock.ts'

export function initHostBootDirs(deps: {
  dataDir: string
  syncDir: string
  homeDir: string
  timeoutEnv: string | undefined
  onTimeoutWarn: (waitedMs: number) => void
}) {
  const { dataDir, syncDir, homeDir, timeoutEnv, onTimeoutWarn } = deps
  const exportsDir = join(dataDir, 'exports')
  const tmpDir = join(dataDir, 'tmp')
  const snapshotsDir = join(dataDir, 'snapshots')
  const marketDir = join(dataDir, 'market')
  const historyDir = join(dataDir, MIGRATION_HISTORY_DIR)
  mkdirSync(exportsDir, { recursive: true })
  const bootStateDir = join(dataDir, 'boot-state')
  const legacyBootStateDir = join(dataDir, 'config-snapshots')
  const bootState = createBootStateLifecycle({
    dir: bootStateDir,
    pid: process.pid,
    timeoutMs: resolveStartupClassifyTimeoutMs(timeoutEnv),
    onFire: ({ waitedMs }) => onTimeoutWarn(waitedMs),
  })
  void bootState.enqueue(() => beginBootState({ dir: bootStateDir, legacyDir: legacyBootStateDir, pid: process.pid, homeDir }))
  mkdirSync(tmpDir, { recursive: true })
  mkdirSync(snapshotsDir, { recursive: true })
  mkdirSync(syncDir, { recursive: true })
  mkdirSync(marketDir, { recursive: true })
  mkdirSync(historyDir, { recursive: true })
  return { exportsDir, tmpDir, snapshotsDir, marketDir, historyDir, bootState }
}

export function resolveSelfBackupDir(homeDir: string, dataDir: string, host: HostContext): string {
  const selfRel = relative(homeDir, dataDir)
  const selfDir = !selfRel.startsWith('..') && !isAbsolute(selfRel) && selfRel !== '' ? selfRel : ''
  if (selfDir === '') {
    host.log.warn(`dataDir 不在 ~/.dsh 之下（${dataDir}），self 分区（插件自身配置备份）不挂载`)
  }
  return selfDir
}

export function createHostCacheCleanup(deps: {
  tmpDir: string
  exportsDir: string
  marketDir: string
  intervalMs: number
  host: HostContext
}) {
  const { tmpDir, exportsDir, marketDir, intervalMs, host } = deps
  const cacheCleanup = createCacheCleanupScheduler({
    cleanup: () => cleanupCaches({
      tmpDir,
      exportsDir,
      exportsExemptPrefix: AUTO_BACKUP_PREFIX,
      marketCacheRoot: join(marketDir, 'cache'),
      marketWorkRoot: join(marketDir, 'work'),
    }),
    intervalMs,
    log: host.log,
  })
  cacheCleanup.start()
  return cacheCleanup
}

export function createHostBackupScheduler(deps: {
  syncRootDir: string
  exportsDir: string
  host: HostContext & {
    msg: NonNullable<HostContext['msg']>
    mutationLock?: MutationLockPort
    safeModeIsBlocked?: () => boolean
    phase3Recovery?: Phase3Recovery
  }
  adapters: ConfigAdapter[]
  runs: RunRegistry
  pluginVersion: string
  scanner: SecretScanner
  historyStore: MigrationStore
}): BackupScheduler {
  const { syncRootDir, exportsDir, host, adapters, runs, pluginVersion, scanner, historyStore } = deps
  return new BackupScheduler({
    syncDir: syncRootDir,
    exportsDir,
    host,
    adapters,
    runs,
    msg: host.msg,
    exporterVersion: pluginVersion,
    scanner,
    mutationLock: host.mutationLock,
    isBlocked: () => host.safeModeIsBlocked?.() ?? false,
    phase3Recovery: host.phase3Recovery,
    appendHistoryFn: async (entry) => { await historyStore.append(entry) },
  })
}
