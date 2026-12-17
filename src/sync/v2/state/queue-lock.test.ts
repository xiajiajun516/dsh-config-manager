/**
 * T4A · 独立跨进程队列锁（queue lock）验证：
 * - 两个真实子进程共享临时 syncDir 交替 enqueue/claim/complete 无丢更新；
 * - queue lock 与 GLOBAL mutation lock 相互独立，可同时分别持有。
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  EnvironmentLockManager,
  EnvironmentLockUnavailableError,
  HEARTBEAT_PREFIX,
  LOCK_SCHEMA_VERSION,
} from '../../../utils/env-lock.ts'
import { createSyncV2QueueLock, getSyncV2QueueLock } from './queue-lock.ts'
import { PersistentTaskQueue } from './task-queue.ts'

const HERE = resolve(fileURLToPath(import.meta.url), '..')
const REPO_ROOT = resolve(HERE, '../../../..')

function fileUrl(rel: string): string {
  return pathToFileURL(join(REPO_ROOT, rel)).href
}

function runChild(script: string, args: readonly string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolveDone, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', reject)
    child.on('close', (code) => resolveDone({ code, stdout, stderr }))
  })
}

test('T4A queue-lock：两真实子进程交替 enqueue/claim/complete 无丢更新', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-v2-queue-lock-'))
  const syncDir = join(root, 'sync')
  await mkdir(syncDir, { recursive: true })
  const workerPath = join(root, 'queue-worker.mjs')
  const script = [
    `import { join } from 'node:path';`,
    `const { PersistentTaskQueue } = await import(${JSON.stringify(fileUrl('src/sync/v2/state/task-queue.ts'))});`,
    `const { getSyncV2QueueLock } = await import(${JSON.stringify(fileUrl('src/sync/v2/state/queue-lock.ts'))});`,
    `const { EnvironmentLockUnavailableError } = await import(${JSON.stringify(fileUrl('src/utils/env-lock.ts'))});`,
    `const [syncDir, tag, roundsArg] = process.argv.slice(2);`,
    `const rounds = Number(roundsArg);`,
    `const lock = getSyncV2QueueLock(syncDir, { acquireTimeoutMs: 5000 });`,
    `const queue = new PersistentTaskQueue({`,
    `  dir: join(syncDir, 'v2'),`,
    `  withWriteLock: lock.guard,`,
    `  withRecoveryLock: async () => { throw new EnvironmentLockUnavailableError('worker-recover', 'locked'); },`,
    `});`,
    `let completed = 0;`,
    `// Windows CI 负载下，另一进程短暂持有/释放锁时会返回 unavailable（保守不删锁）；`,
    `// 这是调用方应重试的瞬态锁忙，重试后仍验证「两进程并发无丢更新」的最终事实。`,
    `const retryBusy = async (fn) => {`,
    `  const until = Date.now() + 20000;`,
    `  for (;;) {`,
    `    try { return await fn(); } catch (e) {`,
    `      if (!(e instanceof EnvironmentLockUnavailableError) || Date.now() > until) throw e;`,
    `      await new Promise((r) => setTimeout(r, 25));`,
    `    }`,
    `  }`,
    `};`,
    `for (let i = 0; i < rounds; i += 1) {`,
    `  await retryBusy(() => queue.enqueue({ kind: 'sync', groupId: 'g1', providerId: 'p1', priority: 1, idempotencyKey: tag + '-' + i, payload: { sectionId: 'settings', trigger: 'manual' } }));`,
    `  const claimed = await retryBusy(() => queue.claim());`,
    `  if (claimed !== null) { await retryBusy(() => queue.complete(claimed.id)); completed += 1; }`,
    `}`,
    `for (let i = 0; i < rounds; i += 1) {`,
    `  const claimed = await retryBusy(() => queue.claim());`,
    `  if (claimed !== null) { await retryBusy(() => queue.complete(claimed.id)); completed += 1; }`,
    `}`,
    `process.stdout.write(JSON.stringify({ pid: process.pid, completed }));`,
  ].join('\n')
  await writeFile(workerPath, script, 'utf8')

  try {
    const rounds = 8
    const [a, b] = await Promise.all([
      runChild(workerPath, [syncDir, 'proc-a', String(rounds)]),
      runChild(workerPath, [syncDir, 'proc-b', String(rounds)]),
    ])
    assert.equal(a.code, 0, `proc-a failed: ${a.stderr}`)
    assert.equal(b.code, 0, `proc-b failed: ${b.stderr}`)
    const resultA = JSON.parse(a.stdout) as { pid: number; completed: number }
    const resultB = JSON.parse(b.stdout) as { pid: number; completed: number }
    assert.notEqual(resultA.pid, resultB.pid, '必须是两个独立真实进程')
    assert.ok(resultA.completed + resultB.completed >= rounds, '两进程必须都真正消费了队列任务')

    const inspect = new PersistentTaskQueue({
      dir: join(syncDir, 'v2'),
      withRecoveryLock: async () => {
        throw new EnvironmentLockUnavailableError('inspect-recover', 'locked')
      },
    })
    const tasks = await inspect.list()
    const expected = Array.from({ length: rounds }, (_, i) => [`proc-a-${i}`, `proc-b-${i}`]).flat().sort()
    assert.deepEqual(tasks.map((task) => task.idempotencyKey).sort(), expected, '两个子进程的写入都不得丢失')
    assert.equal(tasks.filter((task) => task.state === 'running').length, 0, '完成后不得残留 running')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T4A queue-lock：queue lock 与 GLOBAL mutation lock 相互独立、可分别持有', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-v2-queue-lock-independent-'))
  const syncDir = join(root, 'sync')
  await mkdir(syncDir, { recursive: true })
  const globalA = new EnvironmentLockManager({ dataDir: syncDir })
  const globalB = new EnvironmentLockManager({ dataDir: syncDir })
  const queueLock = getSyncV2QueueLock(root, { acquireTimeoutMs: 0, heartbeatIntervalMs: 50 })
  try {
    const acquiredGlobal = await globalA.acquire({ op: 'global-holder' })
    assert.equal(acquiredGlobal.state, 'ACQUIRED')
    assert.ok(acquiredGlobal.token !== null)
    const acquiredQueue = await queueLock.port.acquire({ op: 'queue-holder' })
    assert.equal(acquiredQueue.state, 'ACQUIRED', '持有 GLOBAL 时仍可独立取得 queue lock')
    assert.ok(acquiredQueue.token !== null)
    try {
      assert.ok(existsSync(join(root, 'v2', 'locks', 'queue.lock')), '队列锁文件应为 v2/locks/queue.lock')
      assert.equal((await globalB.acquire({ op: 'contender' })).state, 'LOCKED', 'GLOBAL 确实被持有')
      const queue = new PersistentTaskQueue({
        dir: join(root, 'v2'),
        withWriteLock: async (run) => await run(),
      })
      assert.equal((await queue.list()).length, 0)
    } finally {
      await queueLock.port.release(acquiredQueue.token)
      await globalA.release(acquiredGlobal.token)
    }

    // 反过来：queue lock 被占时 GLOBAL 仍可取得。
    const heldQueue = await queueLock.port.acquire({ op: 'queue-only-holder' })
    assert.equal(heldQueue.state, 'ACQUIRED')
    assert.ok(heldQueue.token !== null)
    try {
      const acquired = await globalB.acquire({ op: 'global-with-queue-held' })
      assert.equal(acquired.state, 'ACQUIRED', 'queue lock 被占不得阻塞独立 GLOBAL')
      if (acquired.token !== null) await globalB.release(acquired.token)
    } finally {
      await queueLock.port.release(heldQueue.token)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/* ------------------------------------------------------------------ B-17 / ADR-018 显式恢复 */

/** 取一个确证已退出的真实子进程 pid（用于「owner 已死」的可证 stale 夹具）。 */
function deadPid(): number {
  const out = execFileSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], {
    encoding: 'utf8',
  })
  const pid = Number(out)
  assert.ok(Number.isInteger(pid) && pid > 0, `unexpected dead pid: ${out}`)
  return pid
}

/** 直接摆一份 queue.lock ownership + heartbeat（不经过 acquire，避免测试自身持有锁）。 */
async function seedQueueOwnership(
  syncDir: string,
  seed: {
    readonly instanceId: string
    readonly pid: number
    readonly heartbeatAt: number
    readonly osProcessStartIdentity?: string | null
  },
): Promise<{ readonly lockPath: string; readonly heartbeatPath: string }> {
  const locksDir = join(syncDir, 'v2', 'locks')
  await mkdir(locksDir, { recursive: true })
  const lockPath = join(locksDir, 'queue.lock')
  const heartbeatPath = join(locksDir, `${HEARTBEAT_PREFIX}${seed.instanceId}`)
  await writeFile(
    lockPath,
    JSON.stringify({
      schemaVersion: LOCK_SCHEMA_VERSION,
      owner: {
        instanceId: seed.instanceId,
        instanceStartedAt: 1,
        pid: seed.pid,
        hostname: 'queue-lock-test-host',
        osProcessStartIdentity: seed.osProcessStartIdentity ?? null,
      },
      op: 'queue-holder',
      target: 'queue',
      acquiredAt: 1,
      lockVersion: '0.1.0',
      journalId: null,
    }),
  )
  await writeFile(
    heartbeatPath,
    JSON.stringify({ ownerInstanceId: seed.instanceId, heartbeatAt: seed.heartbeatAt, seq: 1 }),
  )
  return { lockPath, heartbeatPath }
}

test('B-17 显式恢复：可证 stale（owner 确证死亡）成功回收；常规 acquire 不自动删锁', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-v2-queue-lock-reclaim-'))
  const syncDir = join(root, 'sync')
  const dead = deadPid()
  const seeded = await seedQueueOwnership(syncDir, {
    instanceId: 'stale-dead-owner',
    pid: dead,
    heartbeatAt: Date.now() - 60_000,
  })
  const lock = createSyncV2QueueLock(syncDir, { acquireTimeoutMs: 0, heartbeatIntervalMs: 50 })
  try {
    // 常规 acquire 只报告 stale、绝不删除（fail-closed）。
    const regular = await lock.port.acquire({ op: 'regular-before-reclaim' })
    assert.equal(regular.state, 'STALE_LOCK_DETECTED', '常规 acquire 必须如实报告 stale、不自动回收')
    assert.equal(regular.token, null)
    assert.equal(existsSync(seeded.lockPath), true, '常规 acquire 不得删除 queue.lock')

    const result = await lock.reclaimProvableStaleLock()
    assert.equal(result.reclaimed, true)
    assert.equal(result.reason, 'reclaimed')
    assert.equal(result.state, 'STALE_LOCK_DETECTED')
    assert.equal(result.removedOwner?.pid, dead)
    assert.equal(existsSync(seeded.lockPath), false, '显式回收成功后 ownership 必须被移除')
    assert.equal(existsSync(seeded.heartbeatPath), false, '显式回收成功后被回收 owner 的 heartbeat 必须清理')

    const acquired = await lock.port.acquire({ op: 'after-reclaim' })
    assert.equal(acquired.state, 'ACQUIRED', '回收后可正常取得队列锁')
    assert.ok(acquired.token !== null)
    if (acquired.token !== null) await lock.port.release(acquired.token)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('B-17 显式恢复：活跃 owner 不回收（LOCKED 保留原锁，竞争 acquire 仍 LOCKED）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-v2-queue-lock-active-'))
  const syncDir = join(root, 'sync')
  const holder = createSyncV2QueueLock(syncDir, { acquireTimeoutMs: 0, heartbeatIntervalMs: 50 })
  const other = createSyncV2QueueLock(syncDir, { acquireTimeoutMs: 0, heartbeatIntervalMs: 50 })
  const lockPath = join(syncDir, 'v2', 'locks', 'queue.lock')
  const acquired = await holder.port.acquire({ op: 'active-owner' })
  assert.equal(acquired.state, 'ACQUIRED')
  try {
    // acquire 返回后心跳首写可能仍在异步落盘链上；等它可见，确保测的是「活跃 owner」而非空窗。
    await new Promise((resolve) => setTimeout(resolve, 200))
    const result = await other.reclaimProvableStaleLock()
    assert.equal(result.reclaimed, false)
    assert.equal(result.state, 'LOCKED')
    assert.equal(result.reason, 'not-reclaimable')
    assert.equal(existsSync(lockPath), true, '活跃 owner 的锁必须保留')

    const blocked = await other.port.acquire({ op: 'contender' })
    assert.equal(blocked.state, 'LOCKED')
    assert.equal(blocked.token, null)
    assert.equal(existsSync(lockPath), true, '竞争 acquire 也不得删除活跃 owner 的锁')
  } finally {
    if (acquired.token !== null) await holder.port.release(acquired.token)
    await rm(root, { recursive: true, force: true })
  }
})

test('B-17 显式恢复：UNKNOWN_STATE / 损坏 ownership 拒绝回收并保留原字节', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-v2-queue-lock-corrupt-'))
  const syncDir = join(root, 'sync')
  const locksDir = join(syncDir, 'v2', 'locks')
  await mkdir(locksDir, { recursive: true })
  const lockPath = join(locksDir, 'queue.lock')
  await writeFile(lockPath, '{"schemaVersion":1,"owner":')
  const before = await readFile(lockPath)
  const lock = createSyncV2QueueLock(syncDir, { acquireTimeoutMs: 0 })
  try {
    const result = await lock.reclaimProvableStaleLock()
    assert.equal(result.reclaimed, false)
    assert.equal(result.state, 'UNKNOWN_STATE')
    assert.equal(result.reason, 'not-reclaimable')
    assert.deepEqual(await readFile(lockPath), before, '损坏锁文件必须原字节保留，不得被清理')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('B-17 显式恢复：仅长过期启发式的 stale 不可证 ⇒ 拒绝回收（not-provable）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-v2-queue-lock-heuristic-'))
  const syncDir = join(root, 'sync')
  // 活跃 pid（当前进程）+ 无 OS identity + heartbeat 超过 30 分钟：inspect 会按启发式报
  // STALE_LOCK_DETECTED，但结构性判据无法证明 owner 已死 ⇒ 显式恢复必须拒绝。
  const seeded = await seedQueueOwnership(syncDir, {
    instanceId: 'stale-heuristic-owner',
    pid: process.pid,
    heartbeatAt: Date.now() - 31 * 60_000,
    osProcessStartIdentity: null,
  })
  const lock = createSyncV2QueueLock(syncDir, { acquireTimeoutMs: 0 })
  try {
    const result = await lock.reclaimProvableStaleLock()
    assert.equal(result.reclaimed, false)
    assert.equal(result.reason, 'not-provable')
    assert.equal(result.state, 'STALE_LOCK_DETECTED')
    assert.equal(existsSync(seeded.lockPath), true, '不可证 stale 的锁必须保留')

    const regular = await lock.port.acquire({ op: 'regular-heuristic' })
    assert.equal(regular.state, 'STALE_LOCK_DETECTED')
    assert.equal(regular.token, null)
    assert.equal(existsSync(seeded.lockPath), true, '常规 acquire 同样不得删除')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
