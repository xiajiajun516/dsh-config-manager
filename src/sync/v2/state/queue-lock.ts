/**
 * Sync V2 队列独立跨进程锁（T4A，R-2）：保护 `<syncDir>/v2/tasks.json` 与
 * `tasks.journal.jsonl`，与 GLOBAL mutation lock 相互独立（控制动作只取它，不取 GLOBAL）。
 *
 * 复用 `utils/env-lock.ts` 的独占创建 + 心跳 + 陈旧判定模式；通过 remap io 把
 * `environment.lock` 落到 `<syncDir>/v2/locks/queue.lock`。同一异步调用链（ALS）
 * 比对 port+token 复用，绝不使用进程级 `isHolding`。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs/promises'
import path from 'node:path'

import { EnvironmentLockManager, EnvironmentLockUnavailableError, runWithMutationLock } from '../../../utils/env-lock.ts'
import type { EnvLockHandle, EnvLockIo, MutationLockPort, MutationLockToken, ProcessIdentityProbe } from '../../../utils/env-lock.ts'

/** 队列锁在 env-lock 里登记的默认操作名（诊断用）。 */
export const SYNC_V2_QUEUE_LOCK_OP = 'sync-v2-queue-write'

const QUEUE_LOCK_FILE = 'queue.lock'

function remapOwnershipPath(p: string): string {
  return path.basename(p) === 'environment.lock' ? path.join(path.dirname(p), QUEUE_LOCK_FILE) : p
}

function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'
}

/** 只把 ownership 文件名换成 `queue.lock`；heartbeat/recovering 保留 env-lock 既有模式。 */
function queueLockIo(): EnvLockIo {
  return {
    async mkdir(dir, opts) {
      await fs.mkdir(dir, opts)
    },
    async open(p, flag, mode) {
      return await fs.open(remapOwnershipPath(p), flag as Parameters<typeof fs.open>[1], mode) as unknown as EnvLockHandle
    },
    async rename(from, to) {
      await fs.rename(remapOwnershipPath(from), remapOwnershipPath(to))
    },
    async unlink(p) {
      await fs.unlink(remapOwnershipPath(p))
    },
    async stat(p) {
      try {
        return await fs.stat(remapOwnershipPath(p))
      } catch (error) {
        if (isEnoent(error)) return null
        throw error
      }
    },
    async readFileText(p) {
      return await fs.readFile(remapOwnershipPath(p), 'utf8')
    },
    async lstat(p) {
      try {
        return await fs.lstat(remapOwnershipPath(p))
      } catch (error) {
        if (isEnoent(error)) return null
        throw error
      }
    },
    async listLocksDir(dir) {
      try {
        return await fs.readdir(dir)
      } catch (error) {
        if (isEnoent(error)) return []
        throw error
      }
    },
  }
}

/**
 * 轻量进程探针：队列锁持有时间短，避免每次进程首次 acquire 都 spawn PowerShell；
 * 无 OS identity 时 env-lock 退回保守的 alive/心跳判据（绝不误删活跃 owner）。
 */
function lightweightProbe(): ProcessIdentityProbe {
  return {
    canGetOsIdentity: () => false,
    async probe(pid: number) {
      try {
        process.kill(pid, 0)
        return { alive: true, osProcessStartIdentity: null }
      } catch (error) {
        const code = (error as { code?: unknown }).code
        if (code === 'ESRCH') return { alive: false, osProcessStartIdentity: null }
        if (code === 'EPERM') return { alive: true, osProcessStartIdentity: null }
        throw error
      }
    },
  }
}

export interface SyncV2QueueLockOptions {
  /** 控制动作短等待上限（缺省 2s）；0 = 不等待。 */
  readonly acquireTimeoutMs?: number
  /** 心跳间隔（缺省 100ms，便于短锁快速交接）。 */
  readonly heartbeatIntervalMs?: number
  readonly lockVersion?: string
}

export interface SyncV2QueueLock {
  readonly port: MutationLockPort
  readonly guard: <T>(fn: () => Promise<T>) => Promise<T>
  runExclusive<T>(op: string, fn: () => Promise<T>): Promise<T>
}

const held = new AsyncLocalStorage<{ readonly port: MutationLockPort; readonly token: MutationLockToken }>()
const locks = new Map<string, SyncV2QueueLock>()

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function createSyncV2QueueLock(syncDir: string, options: SyncV2QueueLockOptions = {}): SyncV2QueueLock {
  const manager = new EnvironmentLockManager({
    locksDir: path.join(syncDir, 'v2', 'locks'),
    io: queueLockIo(),
    probe: lightweightProbe(),
    acquireTimeoutMs: options.acquireTimeoutMs ?? 2_000,
    heartbeatIntervalMs: options.heartbeatIntervalMs ?? 100,
    ...(options.lockVersion === undefined ? {} : { lockVersion: options.lockVersion }),
  })
  /**
   * env-lock 的独占创建是 `open('wx')` 后再写 ownership 内容：高并发两进程交接的瞬间，
   * 另一进程可能读到「ownership 存在但内容为空」并归类 `UNKNOWN_STATE`（env-lock 保守不删）。
   * 这是极短创建窗口，不是真损坏：有界重试让随后读到有效 owner 或释放后的空闲锁。
   * 永久损坏/未知态在重试上限后仍按 fail-closed 返回（不自动删除）。
   */
  const port: MutationLockPort = {
    async acquire(opts) {
      let result = await manager.acquire(opts)
      for (let attempt = 0; attempt < 40 && result.state === 'UNKNOWN_STATE'; attempt += 1) {
        await sleep(15)
        result = await manager.acquire(opts)
      }
      return result
    },
    async release(token) {
      await manager.release(token)
    },
    validate(value): value is MutationLockToken {
      return manager.validate(value)
    },
  }
  const lock: SyncV2QueueLock = {
    port,
    guard: async <T>(fn: () => Promise<T>): Promise<T> => await lock.runExclusive(SYNC_V2_QUEUE_LOCK_OP, fn),
    async runExclusive<T>(op: string, fn: () => Promise<T>): Promise<T> {
      const current = held.getStore()
      if (current !== undefined && current.port === port && port.validate(current.token)) {
        return await fn()
      }
      return await runWithMutationLock(port, { op }, async (ctx) => {
        if (ctx === null) {
          throw new EnvironmentLockUnavailableError(op, 'unavailable', 'queue lock context unavailable')
        }
        return await held.run({ port, token: ctx.token }, fn)
      })
    },
  }
  return lock
}

/** 按 syncDir 复用同一队列锁实例（同进程内 ALS 复用成立）。 */
export function getSyncV2QueueLock(syncDir: string, options: SyncV2QueueLockOptions = {}): SyncV2QueueLock {
  const existing = locks.get(syncDir)
  if (existing !== undefined) return existing
  const lock = createSyncV2QueueLock(syncDir, options)
  locks.set(syncDir, lock)
  return lock
}
