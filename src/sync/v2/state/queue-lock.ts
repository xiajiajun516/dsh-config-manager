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
import type { EnvLockHandle, EnvLockIo, LockState, MutationLockPort, MutationLockToken, ProcessIdentityProbe } from '../../../utils/env-lock.ts'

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
  /**
   * B-17 / ADR-018：显式回收「可证明已失效」的队列锁（死进程 / OS identity 不符的 PID 复用）。
   *
   * 只允许显式调用：常规 `acquire` / `guard` / `runExclusive` 永不经此、绝不自动删锁。
   * 保持 fail-closed：`UNKNOWN_STATE`（含损坏 ownership）、活跃 owner、以及只靠长过期
   * 启发式「像残留」的锁一律拒绝回收并返回明确状态；可证 stale 才移除。
   */
  reclaimProvableStaleLock(): Promise<SyncV2QueueLockRecoveryResult>
}

/** 显式恢复的结论原因（机器可判定；详细人读原因在 `detail`）。 */
export type SyncV2QueueLockRecoveryReason =
  | 'reclaimed'
  | 'not-reclaimable'
  | 'not-provable'
  | 'reclaim-failed'

/** 显式恢复的结构化结果。 */
export interface SyncV2QueueLockRecoveryResult {
  /** 是否实际移除了盘上的队列锁（stale ownership 已被原子捕获并 unlink）。 */
  readonly reclaimed: boolean
  /** 判定/回收后的锁状态；拒绝时如实给出当前状态（LOCKED / UNKNOWN_STATE / …）。 */
  readonly state: LockState
  readonly reason: SyncV2QueueLockRecoveryReason
  readonly detail?: string
  readonly removedOwner?: { readonly op: string; readonly pid: number }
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
    async reclaimProvableStaleLock(): Promise<SyncV2QueueLockRecoveryResult> {
      // 先只读判定：非「确定为 stale」直接如实返回，绝不对 LOCKED/FREE/UNKNOWN_STATE 动手。
      const before = await manager.inspectLockState()
      if (before.state !== 'STALE_LOCK_DETECTED') {
        return {
          reclaimed: false,
          state: before.state,
          reason: 'not-reclaimable',
          ...(before.detail === undefined ? {} : { detail: before.detail }),
        }
      }
      // env-lock 的自动回收入口只承认结构性可证 stale（死进程 / PID 复用），不承认长过期启发式；
      // 返回 null 表示不可证（或锁已在此期间被释放）。绝不降级成无条件删除。
      const recovered = await manager.reclaimProvableStaleLock()
      if (recovered === null) {
        const after = await manager.inspectLockState()
        const detail = after.detail ?? before.detail
        return {
          reclaimed: false,
          state: after.state,
          reason: after.state === 'STALE_LOCK_DETECTED' ? 'not-provable' : 'not-reclaimable',
          ...(detail === undefined ? {} : { detail }),
        }
      }
      return {
        reclaimed: recovered.removed,
        state: recovered.state,
        reason: recovered.removed ? 'reclaimed' : 'reclaim-failed',
        ...(recovered.detail === undefined ? {} : { detail: recovered.detail }),
        ...(recovered.removedOwner === undefined ? {} : { removedOwner: recovered.removedOwner }),
      }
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
