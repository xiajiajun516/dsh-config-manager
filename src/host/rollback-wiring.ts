/**
 * 宿主回合自动留点引擎与事件订阅装配（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import { join } from 'node:path'

import { ROLLBACK_ACTIVITY_FILE_NAME, RollbackSessionActivity } from '../core/rollback-activity.ts'
import { ROLLBACK_ATTRIBUTION_FILE_NAME, RollbackWriteAttribution } from '../core/rollback-attribution.ts'
import { isRollbackEnabled, onRollbackEnabledChange } from '../core/rollback-gate.ts'
import {
  ROLLBACK_POINTS_DIR_NAME,
  RollbackAutoTracker,
  RollbackPointEngine,
  rollbackSessionBindingOf,
  rollbackTrackedEventOf,
  type RollbackForkCarrier,
} from '../core/rollback-point.ts'
import type { HostContext } from '../core/types.ts'

export interface HostRollbackWiringDeps {
  dataDir: string
  homeDir: string
  host: HostContext
  subscribeSessionEvent: (listener: (session: unknown, event: unknown) => void) => () => boolean
}

export function createHostRollbackWiring(deps: HostRollbackWiringDeps): {
  rollbackEngine: RollbackPointEngine
  setupEffect: () => () => void
} {
  const { dataDir, homeDir, host, subscribeSessionEvent } = deps
  const forkPort = host.sessions as unknown as RollbackForkCarrier

  const rollbackAttribution = new RollbackWriteAttribution({
    file: join(dataDir, ROLLBACK_POINTS_DIR_NAME, ROLLBACK_ATTRIBUTION_FILE_NAME),
    warn: (line) => host.log.warn(line),
  })
  void rollbackAttribution.load()

  const rollbackActivity = new RollbackSessionActivity({
    file: join(dataDir, ROLLBACK_POINTS_DIR_NAME, ROLLBACK_ACTIVITY_FILE_NAME),
    warn: (line) => host.log.warn(line),
  })
  void rollbackActivity.load()

  const rollbackEngine = new RollbackPointEngine({
    dataDir,
    homeDir,
    log: (line) => host.log.warn(line),
    attribution: rollbackAttribution,
    activity: rollbackActivity,
    fork: async ({ sessionId, boundarySeq }) => {
      const forkSession = forkPort.forkSession
      if (typeof forkSession !== 'function') {
        return { ok: false as const, code: 'session-fork-unavailable' as const, detail: 'facade has no forkSession' }
      }
      const result = await forkSession.call(forkPort, sessionId, boundarySeq)
      if (result !== null && typeof result === 'object' && 'childSessionId' in result) {
        return result.warning !== undefined
          ? { ok: true as const, childSessionId: result.childSessionId, warning: result.warning }
          : { ok: true as const, childSessionId: result.childSessionId }
      }
      return { ok: false as const, code: 'fork-failed' as const, detail: result.error }
    },
  })

  const rollbackTracker = new RollbackAutoTracker({
    engine: rollbackEngine,
    log: (line) => host.log.warn(line),
    attribution: rollbackAttribution,
    activity: rollbackActivity,
  })

  const setupEffect = (): (() => void) => {
    let chain: Promise<unknown> = Promise.resolve()
    const chunklessLogged = new Set<string>()
    const inertSessionsLogged = new Set<string>()
    const listener = (session: unknown, event: unknown): void => {
      if (!isRollbackEnabled()) return
      try {
        const bindingResult = rollbackSessionBindingOf(session)
        if (!bindingResult.ok) {
          if (bindingResult.code === 'subagent-session') {
            if (!inertSessionsLogged.has(bindingResult.detail)) {
              inertSessionsLogged.add(bindingResult.detail)
              host.log.warn('rollback auto point skipped: ' + bindingResult.code + ' ' + bindingResult.detail)
            }
            return
          }
          host.log.warn('rollback auto point skipped: ' + bindingResult.code + ' ' + bindingResult.detail)
          return
        }
        const binding = bindingResult.binding
        if (bindingResult.chunkless !== null && !chunklessLogged.has(binding.sessionId)) {
          chunklessLogged.add(binding.sessionId)
          host.log.warn('rollback auto point: session ' + binding.sessionId + ' ' + bindingResult.chunkless + ' → 该点只留会话态（incomplete）')
        }
        const eventResult = rollbackTrackedEventOf(binding.sessionId, event)
        if (!eventResult.ok) {
          host.log.warn('rollback auto point skipped: ' + eventResult.code + ' ' + eventResult.detail)
          return
        }
        rollbackTracker.registerSession(binding)
        const tracked = eventResult.event
        chain = chain.then(async () => { await rollbackTracker.noteEvent(tracked) }).catch((error: unknown) => {
          host.log.warn('rollback auto point failed: ' + (error instanceof Error ? error.message : String(error)))
        })
      } catch (error) {
        host.log.warn('rollback auto point listener failed: ' + (error instanceof Error ? error.message : String(error)))
      }
    }
    let off: (() => boolean) | null = null
    const attach = (): void => {
      if (off !== null) return
      try {
        off = subscribeSessionEvent(listener)
      } catch (error) {
        off = null
        host.log.warn('rollback auto point subscribe failed: ' + (error instanceof Error ? error.message : String(error)))
      }
    }
    const detach = (): void => {
      const current = off
      off = null
      if (current === null) return
      try { current() } catch { /* 解绑失败不影响卸载 */ }
    }
    if (isRollbackEnabled()) attach()
    const unlisten = onRollbackEnabledChange((on) => { if (on) attach(); else detach() })
    return () => {
      unlisten()
      detach()
      rollbackTracker.stop()
      void rollbackActivity.dispose()
    }
  }

  return { rollbackEngine, setupEffect }
}
