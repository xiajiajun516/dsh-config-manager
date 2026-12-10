/**
 * 路由组：导出侧的 HTTP 脚手架（计划 §3g / §3k.2 + P0-D INV-CONCURRENCY-003）。
 *
 * 判定在 `src/core/export-import-lock.ts`（L1 进程内互斥）与 `src/utils/env-lock.ts`
 * （L2 跨进程 GLOBAL 互斥）；这里负责真导出的取锁顺序 **L2 → L1 → `runs.register`**、
 * 冲突映射（423 `mutation-locked` / 409 `export-import-busy`）、以及 **L1 → L2** 释放。
 *
 * 三条硬约束在这里钉死，改接线时不许动：
 *
 *  1. **L2 必须先于 L1（与 `POST /import/execute` 同序）**：否则启用等待超时时构成 L1↔L2 死锁；
 *     L1 忙碌或 `runs.register` 失败时必须**立即释放已拿到的 L2**，绝不泄漏环境锁。
 *  2. **SAFE MODE 下导出仍须成功（D2）**：取 L2 时**刻意省略 `isBlocked`**（导出不写配置）。
 *  3. **超时后不提前释放锁（Q16-A / RV-08）**：若后台 `exportDone` 仍在跑，必须等其落定
 *     （含硬上限兜底告警 + 补删晚落盘明文 ZIP）后再按 L1 → L2 释放，防并发写 `exports/`。
 */

import fs from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import type { MsgFunc } from '../core/messages.ts'
import type { RunRegistry } from '../core/run-registry.ts'
import {
  EXPORT_IMPORT_BUSY_CODE,
  exportImportBusyMessage,
  tryAcquireExportLock,
  tryAcquireExportReadLock,
} from '../core/export-import-lock.ts'
import {
  EnvironmentLockUnavailableError,
  withMutationLock,
  type MutationLockPort,
} from '../utils/env-lock.ts'
import { writeJson, writeMutationError } from './kit.ts'

/** Q16-A 硬上限兜底（5 分钟）：路由超时后继续持锁等后台落定，超过上限才告警放锁避免永久卡死。 */
export const DEFAULT_EXPORT_SETTLE_HARD_CAP_MS = 5 * 60_000

/** `openExportRun` 所需的最小宿主能力（不耦合完整 RoutesEnv）。 */
export interface ExportGateHost {
  mutationLock?: MutationLockPort
  log: { warn(message: string): void }
}

/** 导出 run 的门禁句柄：`runId` 给进度埋点，`release` 交 finally。 */
export interface ExportRunGate {
  runId: string
  /**
   * 幂等释放（L1 → L2）：若后台 `pending` 仍在跑（如路由已超时），先等其落定
   * （受 `hardCapMs` 上限保护）并补删 `lateCleanupPath` 后再放锁。
   */
  release: (pending?: Promise<unknown>, lateCleanupPath?: string) => Promise<void>
}

/** 检测 promise 此刻是否已落定（利用注册顺序在微任务内一次判清，并吞掉拒绝避免未处理异常）。 */
async function isSettledNow(pending: Promise<unknown>): Promise<boolean> {
  let done = false
  void pending.then(() => { done = true }, () => { done = true })
  await Promise.resolve()
  return done
}

/** 等后台 promise 落定，最多等到 `hardCapMs`；返回 `'settled'` 或 `'timed-out'`。 */
async function waitUntilSettledOrCap(pending: Promise<unknown>, hardCapMs: number): Promise<'settled' | 'timed-out'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const cap = new Promise<'timed-out'>((resolve) => {
    timer = setTimeout(() => resolve('timed-out'), hardCapMs)
  })
  try {
    return await Promise.race([
      pending.then(() => 'settled' as const, () => 'settled' as const),
      cap,
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** 409 = 「另一边正在跑」。body 形状与响应码是机器契约（客户端按 code 分支），别在这里改。 */
function writeBusy(res: ServerResponse, msg: MsgFunc): void {
  writeJson(res, 409, { error: exportImportBusyMessage(msg, 'export'), code: EXPORT_IMPORT_BUSY_CODE })
}

/**
 * 真导出（`POST /export`）的门禁：L2 GLOBAL 锁 → L1 进程内锁 → 登记 run。
 *
 * 返回 null = **已经写好 423/409**，调用方直接 `return`（不要自己再写一次响应）。
 */
export async function openExportRun(
  res: ServerResponse,
  msg: MsgFunc,
  runs: RunRegistry,
  host?: ExportGateHost,
  options: { hardCapMs?: number } = {},
): Promise<ExportRunGate | null> {
  // D2：导出受 GLOBAL 互斥约束、不受 SAFE MODE 阻断（不传 isBlocked）。
  const l2 = await withMutationLock(host?.mutationLock, { op: 'export' })
  if (host?.mutationLock !== undefined && l2.context === null) {
    const err = new EnvironmentLockUnavailableError('export', l2.reason ?? 'locked', l2.detail)
    writeMutationError(res, host, err)
    return null
  }
  const lock = tryAcquireExportLock('export')
  if (!lock.ok) {
    await l2.release()
    writeBusy(res, msg)
    return null
  }
  let runId: string
  try {
    runId = runs.register('export').runId
  } catch (error) {
    // 同 kind 已有进行中任务：run 没建立，按 L1 → L2 放锁。
    lock.release()
    await l2.release()
    writeJson(res, 409, { error: error instanceof Error ? error.message : String(error) })
    return null
  }
  const hardCapMs = options.hardCapMs ?? DEFAULT_EXPORT_SETTLE_HARD_CAP_MS
  let releasePromise: Promise<void> | null = null
  const release = (pending?: Promise<unknown>, lateCleanupPath?: string): Promise<void> => {
    if (releasePromise !== null) return releasePromise
    releasePromise = (async () => {
      try {
        if (pending !== undefined && !(await isSettledNow(pending))) {
          host?.log.warn('export timed out while background write is still in flight; holding lock until settled')
          const outcome = await waitUntilSettledOrCap(pending, hardCapMs)
          if (outcome === 'settled') {
            if (lateCleanupPath !== undefined) {
              await fs.rm(lateCleanupPath, { force: true }).catch(() => undefined)
            }
          } else {
            host?.log.warn(`export background settle exceeded hardCapMs=${String(hardCapMs)}; releasing lock`)
            if (lateCleanupPath !== undefined) {
              void pending.finally(() => {
                void fs.rm(lateCleanupPath, { force: true }).catch(() => undefined)
              })
            }
          }
        }
      } finally {
        lock.release()
        await l2.release()
      }
    })()
    return releasePromise
  }
  return { runId, release }
}

/**
 * 只读导出（`POST /export-preview`）的门禁：使用只读共享锁 ——
 * 导入 / 恢复持锁期一律 409（不排队），多个预览之间及预览与真导出之间允许共存，
 * **保持只读不进 GLOBAL 锁**。返回 null = 已写好 409。
 */
export function beginExportRead(res: ServerResponse, msg: MsgFunc): (() => void) | null {
  const lock = tryAcquireExportReadLock()
  if (!lock.ok) {
    writeBusy(res, msg)
    return null
  }
  return lock.release
}
