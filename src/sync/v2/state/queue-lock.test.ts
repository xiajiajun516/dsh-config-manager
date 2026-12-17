/**
 * T4A · 独立跨进程队列锁（queue lock）验证：
 * - 两个真实子进程共享临时 syncDir 交替 enqueue/claim/complete 无丢更新；
 * - queue lock 与 GLOBAL mutation lock 相互独立，可同时分别持有。
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { EnvironmentLockManager, EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts'
import { getSyncV2QueueLock } from './queue-lock.ts'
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
