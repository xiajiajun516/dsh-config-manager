/**
 * 路由组：导出侧的 HTTP 脚手架（计划 §3g / §3k.2 —— 导出 / 导入互斥的接线层）。
 *
 * 判定在 `src/core/export-import-lock.ts`（core 不知道 HTTP）；这里只做路由层那三件事：
 * 取锁 → 冲突写 409 → 登记 run，以及配套的释放。抽出来是为了把 `src/index.ts` 的
 * 体量棘轮（`tests/file-size-ratchet.test.ts`）压回上限：入口只留「两行 + finally 释放」。
 *
 * 两条硬约束在这里钉死，改接线时不许动：
 *
 *  1. **取锁必须在 `runs.register` 之前**。反序的话，导入持锁期这里会先登记一个 run 再 409，
 *     `/progress` 就会留一个永远不会 finish 的幽灵 running 导出（前端会一直转圈等它）。
 *  2. **释放必须无条件**（成功 / 失败 / 超时 / 抛错同一条路径）。所以 release 交回调用方，
 *     由既有的 `finally` 调一次（release 幂等，多调无副作用）。本模块自己只在一种情况下释放：
 *     `register` 抛错 —— 那时 run 没建立，调用方拿到的是 null，没有别的释放点。
 */

import type { ServerResponse } from 'node:http'
import type { MsgFunc } from '../core/messages.ts'
import type { RunRegistry } from '../core/run-registry.ts'
import {
  EXPORT_IMPORT_BUSY_CODE,
  exportImportBusyMessage,
  tryAcquireExportLock,
} from '../core/export-import-lock.ts'
import { writeJson } from './kit.ts'

/** 导出 run 的门禁句柄：`runId` 给进度埋点，`release` 交 finally。 */
export interface ExportRunGate {
  runId: string
  /** 幂等释放：调用方在 finally 里无条件调一次。 */
  release: () => void
}

/** 409 = 「另一边正在跑」。body 形状与响应码是机器契约（客户端按 code 分支），别在这里改。 */
function writeBusy(res: ServerResponse, msg: MsgFunc): void {
  writeJson(res, 409, { error: exportImportBusyMessage(msg, 'export'), code: EXPORT_IMPORT_BUSY_CODE })
}

/**
 * 真导出（`POST /export`）的门禁：取锁 + 登记 run。
 *
 * 返回 null = **已经写好 409**，调用方直接 `return`（不要自己再写一次响应）。
 */
export function openExportRun(res: ServerResponse, msg: MsgFunc, runs: RunRegistry): ExportRunGate | null {
  const lock = tryAcquireExportLock('export')
  if (!lock.ok) {
    writeBusy(res, msg)
    return null
  }
  try {
    const run = runs.register('export')
    return { runId: run.runId, release: lock.release }
  } catch (error) {
    // 同 kind 已有进行中任务：run 没建立，这里必须自己放锁。
    lock.release()
    writeJson(res, 409, { error: error instanceof Error ? error.message : String(error) })
    return null
  }
}

/**
 * 只读导出（`POST /export-preview`）的门禁：预览与真导出同属「导出侧」，
 * 导入持锁期一律 409（不排队）。返回 null = 已写好 409。
 */
export function beginExportRead(res: ServerResponse, msg: MsgFunc): (() => void) | null {
  const lock = tryAcquireExportLock('export')
  if (!lock.ok) {
    writeBusy(res, msg)
    return null
  }
  return lock.release
}
