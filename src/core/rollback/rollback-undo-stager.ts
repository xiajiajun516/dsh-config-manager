/**
 * 回滚点写锁、回退前像暂存器（UndoStager）、字节闸门与路径身份键。
 *
 * 从 `rollback-point.ts` 拆出，保持单向依赖（不 import `rollback-point.ts`）。
 */
import fs from 'node:fs/promises'
import path from 'node:path'

import { findInterruptedUndos, readUndoJournal, replayUndoJournal, UndoJournalWriter, type InterruptedUndo, type UndoJournalEntry } from '../rollback-undo-journal.ts'
import { ROLLBACK_UNDO_DIR_NAME } from '../rollback-ledger.ts'

export function errorDetail(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string' && code !== '') return code + ': ' + error.message
    return error.message
  }
  return String(error)
}

/**
 * 进程内台账写队列，按 `ledgerPath` 串行化写入；前一个写者失败不阻断后续写者。
 * 与磁盘排他锁配合，分别负责进程内并发与跨进程并发。
 */
const ledgerWriteChain = new Map<string, Promise<void>>()

export function withLedgerWriteLock<T>(ledgerPath: string, task: () => Promise<T>): Promise<T> {
  const previous = ledgerWriteChain.get(ledgerPath) ?? Promise.resolve()
  const run = previous.then(task, task)
  const tail: Promise<void> = run.then(() => undefined, () => undefined)
  ledgerWriteChain.set(ledgerPath, tail)
  void tail.then(() => {
    if (ledgerWriteChain.get(ledgerPath) === tail) ledgerWriteChain.delete(ledgerPath)
  })
  return run
}

/**
 * 回退前像暂存器：**字节落盘、索引随栈**。
 *
 * 生命周期：`stage()` 逐条写前像 → 成功则 `dispose()`；中途失败则 `rollback()` 写回再 `dispose()`。
 * 目录名带 pid，崩溃残留由 rollback-ledger 的 `cleanupOrphanTempFiles` 在下次启动回收。
 */
export class UndoStager {
  private readonly dir: string
  private readonly journal: UndoJournalWriter

  constructor(dir: string, journal: UndoJournalWriter) {
    this.dir = dir
    this.journal = journal
  }

  /**
   * 记一条前像：`bytes === null` = 该路径当时**不存在**（回滚时删掉它）。
   */
  async stage(target: string, bytes: Uint8Array | null, after: { sha256: string } | { deleted: true }): Promise<void> {
    await this.journal.record(target, bytes, after)
  }

  /**
   * 全部写入 / 删除都成功之后才调用：落 `done` 标记 ⇒ 这条前像不再算「中断的回退」。
   */
  async finish(): Promise<void> {
    await this.journal.finish()
  }

  /**
   * 逐条写回（**逆序**：同一路径被 stage 两次时，最后一次 stage 记的是最早状态，必须最后写）。
   * 返回失败清单 —— 回滚失败绝不静默。
   */
  async rollback(writer: (target: string, bytes: Uint8Array) => Promise<void>): Promise<string[]> {
    let entries: UndoJournalEntry[]
    try {
      const snapshot = await readUndoJournal(this.dir)
      entries = snapshot === null ? [] : snapshot.entries
    } catch (error) {
      return ['undo-journal-unreadable ' + errorDetail(error)]
    }
    const failed: string[] = []
    for (const entry of [...entries].reverse()) {
      try {
        if (entry.bin === null) await fs.rm(entry.path, { force: true })
        else await writer(entry.path, await fs.readFile(path.join(this.dir, entry.bin)))
      } catch (error) {
        failed.push(entry.path + ' ' + errorDetail(error))
      }
    }
    return failed
  }

  /** 前像目录用完即清（best-effort：清理失败不该把回退报成失败）。 */
  async dispose(): Promise<void> {
    try {
      await fs.rm(this.dir, { recursive: true, force: true })
    } catch {
      /* best-effort */
    }
  }
}

/**
 * 路径身份键：dev:ino:size:mtimeNs:ctimeNs:mode（全 BigInt 字符串化）。
 */
export function fileIdentityOf(stat: {
  dev: bigint
  ino: bigint
  size: bigint
  mtimeNs: bigint
  ctimeNs: bigint
  mode: bigint
}): string {
  return [
    String(stat.dev),
    String(stat.ino),
    String(stat.size),
    String(stat.mtimeNs),
    String(stat.ctimeNs),
    String(stat.mode & 0o777n),
  ].join(':')
}

/**
 * 单文件字节闸门：保证「同时在飞（已读入、尚未落仓）的内容字节」≤ limit。
 */
export class ByteGate {
  private used = 0
  private readonly waiters: (() => void)[] = []
  private readonly limit: number

  constructor(limit: number) {
    this.limit = limit
  }

  async acquire(bytes: number): Promise<void> {
    const need = Math.max(0, Math.min(bytes, this.limit))
    while (this.used + need > this.limit && this.used > 0) {
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve)
      })
    }
    this.used += need
  }

  release(bytes: number): void {
    this.used = Math.max(0, this.used - Math.max(0, Math.min(bytes, this.limit)))
    const next = this.waiters.shift()
    if (next !== undefined) next()
  }
}

export async function findInterruptedRollbacks(root: string, warn: (line: string) => void): Promise<InterruptedUndo[]> {
  try {
    return await findInterruptedUndos(path.join(root, ROLLBACK_UNDO_DIR_NAME))
  } catch (error) {
    warn('rollback interrupted scan failed: ' + errorDetail(error))
    return []
  }
}

export async function recoverInterruptedRollbackDir(
  root: string,
  dir: string,
  deps: {
    readFileBytes: (target: string) => Promise<Uint8Array>
    writeFile: (target: string, bytes: Uint8Array) => Promise<void>
    warn: (line: string) => void
  },
): Promise<{ ok: boolean; restored: number; skipped: string[]; failed: string[]; detail: string }> {
  const pathKeyFn = (v: string): string => (process.platform === 'win32' ? path.resolve(v).toLowerCase() : path.resolve(v))
  const list = await findInterruptedRollbacks(root, deps.warn)
  const hit = list.find((item) => pathKeyFn(item.dir) === pathKeyFn(dir))
  if (hit === undefined) return { ok: false, restored: 0, skipped: [], failed: [], detail: 'not-an-interrupted-rollback' }
  let result: { restored: number; skipped: string[]; failed: string[] }
  try {
    result = await replayUndoJournal(hit, {
      readCurrent: async (target) => {
        try {
          return await deps.readFileBytes(target)
        } catch (error) {
          if ((error as { code?: unknown }).code === 'ENOENT') return null
          throw error
        }
      },
      write: (target, bytes) => deps.writeFile(target, bytes),
    })
  } catch (error) {
    return { ok: false, restored: 0, skipped: [], failed: [], detail: errorDetail(error) }
  }
  const ok = result.failed.length === 0 && result.skipped.length === 0
  if (ok) {
    try {
      await fs.rm(dir, { recursive: true, force: true })
    } catch {
      /* 清理失败不影响恢复结果 */
    }
  }
  return {
    ok,
    restored: result.restored,
    skipped: result.skipped,
    failed: result.failed,
    detail: 'restored=' + String(result.restored) + ' skipped=' + String(result.skipped.length) + ' failed=' + String(result.failed.length),
  }
}
