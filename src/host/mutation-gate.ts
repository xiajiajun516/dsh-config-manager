/**
 * 宿主路由写操作门控（Phase 2 跨进程锁 + Phase 3 SAFE MODE/journal + 运行中心登记）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'

import { runTrackedMutation } from '../core/env-lock-lifecycle.ts'
import type { JournalRunContext, Phase3Recovery } from '../core/phase3-host.ts'
import type { RunRegistry } from '../core/run-registry.ts'
import type { HostContext } from '../core/types.ts'
import { writeMutationError } from '../routes/kit.ts'
import { bindSyncV2LockContext, type configureSyncV2QueueLocks } from '../sync/v2/engine/queue-registry.ts'
import type { MutationLockContext, MutationLockPort } from '../utils/env-lock.ts'

export interface MutationGateDeps {
  runs: RunRegistry
  host: HostContext & {
    mutationLock?: MutationLockPort
    safeModeIsBlocked?: () => boolean
    phase3Recovery?: Phase3Recovery
  }
  syncV2LockScope: ReturnType<typeof configureSyncV2QueueLocks>
}

export type WithMutationGateFn = (
  op: string,
  handler: (req: IncomingMessage, res: ServerResponse, lockCtx?: MutationLockContext, journalCtx?: JournalRunContext) => Promise<void>,
  opts?: { journaled?: boolean; deferredSnapshot?: boolean; tracked?: boolean },
) => (req: IncomingMessage, res: ServerResponse) => Promise<void>

export function createWithMutationGate(deps: MutationGateDeps): WithMutationGateFn {
  const { runs, host, syncV2LockScope } = deps
  return (op, handler, opts) => {
    return async (req, res) => {
      try {
        await runTrackedMutation(
          opts?.tracked === false ? undefined : runs,
          host.mutationLock,
          { op, isBlocked: () => host.safeModeIsBlocked?.() ?? false },
          async (lockCtx) => await bindSyncV2LockContext(syncV2LockScope, lockCtx, async () => {
            if (host.phase3Recovery !== undefined && (opts?.journaled ?? true) && lockCtx !== null) {
              await host.phase3Recovery.runJournaled({
                operationType: op,
                lockCtx,
                deferredSnapshot: opts?.deferredSnapshot ?? false,
                fn: async (journalCtx) => { await handler(req, res, lockCtx, journalCtx) },
              })
            } else {
              await handler(req, res, lockCtx ?? undefined, undefined)
            }
          }),
          () => (res.statusCode >= 400 ? `HTTP ${res.statusCode}` : null),
        )
      } catch (error) {
        if (writeMutationError(res, host, error)) return
        throw error
      }
    }
  }
}
