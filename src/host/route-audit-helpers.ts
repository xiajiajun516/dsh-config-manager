/**
 * 宿主路由审计、历史记录与启动自洽审计辅助（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import fs from 'node:fs/promises'
import { join } from 'node:path'

import { engineMsg } from '../core/engine-locale.ts'
import { createHistoryPruner } from '../core/history-prune.ts'
import type { MigrationKind, MigrationResult, MigrationStore } from '../core/migration-history.ts'
import type { HostContext } from '../core/types.ts'
import { readUiPrefs } from '../sync/ui-prefs.ts'

export interface RouteAuditHelpersDeps {
  host: HostContext
  history: MigrationStore
  syncDir: string
}

export interface RouteAuditHelpers {
  tryAppendHistory: (raw: {
    kind: MigrationKind
    result: MigrationResult
    sections: string[]
    operationId?: string
    snapshotId?: string
    runId?: string
    source: 'api' | 'autosync' | 'backup-scheduler' | 'recovery' | 'cli' | 'internal'
    summary: string
    error?: string
  }) => Promise<string | undefined>
  snapshotEntrySections: (snapshotDir: string) => Promise<string[]>
  tryAppendSnapshotPrune: (removedIds: string[]) => Promise<void>
}

export function createRouteAuditHelpers(deps: RouteAuditHelpersDeps): RouteAuditHelpers {
  const { host, history, syncDir } = deps

  const pruneHistory = createHistoryPruner({
    history,
    log: host.log,
    readRetentionLimit: async () => (await readUiPrefs(syncDir)).historyRetentionMaxEntries,
  })
  void pruneHistory('startup')

  const tryAppendHistory: RouteAuditHelpers['tryAppendHistory'] = async (raw) => {
    try {
      const res = await history.append(raw)
      if (!res.ok) {
        host.log.warn('迁移历史写入失败', { kind: raw.kind, error: res.error })
        return res.error
      }
      void pruneHistory('append')
      return undefined
    } catch (error) {
      host.log.warn('迁移历史写入异常', { kind: raw.kind, error: error instanceof Error ? error.message : String(error) })
      return error instanceof Error ? error.message : String(error)
    }
  }

  const snapshotEntrySections = async (snapshotDir: string): Promise<string[]> => {
    try {
      const raw = await fs.readFile(join(snapshotDir, 'snapshot.json'), 'utf8')
      const parsed = JSON.parse(raw) as { entries?: Array<{ adapter?: string }> } | null
      if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.entries)) return []
      return Array.from(new Set(parsed.entries.map((e) => e.adapter).filter((s): s is string => typeof s === 'string' && s !== '')))
    } catch {
      return []
    }
  }

  const tryAppendSnapshotPrune = async (removedIds: string[]): Promise<void> => {
    if (removedIds.length === 0) return
    try {
      await history.append({
        kind: 'snapshot-prune',
        result: 'success',
        sections: [],
        source: 'api',
        summary: engineMsg('host.snapshotPruneSummary', { count: removedIds.length }),
      })
    } catch (error) {
      host.log.warn('快照保留清理历史写入失败（best-effort）', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  return {
    tryAppendHistory,
    snapshotEntrySections,
    tryAppendSnapshotPrune,
  }
}
