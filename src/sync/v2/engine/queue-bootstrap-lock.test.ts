/**
 * T4A · 首开 GET `/tasks` 崩溃回收锁协议：
 * - GLOBAL 空闲：首次列表持 GLOBAL（+ queue lock）回收残留 running；
 * - 另一真实进程持 GLOBAL：列表正常返回、零写盘、记 deferred；释放后下一次 claim 自愈。
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { EnvironmentLockManager } from '../../../utils/env-lock.ts'
import type { MutationLockPort, MutationLockToken } from '../../../utils/env-lock.ts'
import type { SyncTask } from '../contracts.ts'
import { PersistentTaskQueue } from '../state/task-queue.ts'
import { getSyncV2Queue } from './queue-registry.ts'
import { createSyncV2Engine } from './port.ts'
import { createSyncV2LockScope } from '../coordinator/lock-scope.ts'

const HERE = resolve(fileURLToPath(import.meta.url), '..')
const WORKER = join(resolve(HERE, '../../../..'), 'tests', 'helpers', 'sync-v2-lock-worker.ts')

function taskInput(key: string): Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'> {
  return {
    kind: 'sync',
    groupId: 'g1',
    providerId: 'p1',
    priority: 1,
    idempotencyKey: key,
    payload: { sectionId: 'settings', trigger: 'manual' },
  }
}

async function seedCrashedRunning(syncDir: string, key: string): Promise<{ id: string }> {
  const crashed = new PersistentTaskQueue({ dir: join(syncDir, 'v2') })
  const enqueued = await crashed.enqueue(taskInput(key))
  const claimed = await crashed.claim()
  assert.equal(claimed?.id, enqueued.id)
  assert.equal(claimed?.state, 'running')
  return { id: enqueued.id }
}

async function spawnGlobalHolder(dataDir: string): Promise<{ readonly release: () => Promise<void>; readonly stop: () => void }> {
  const child = spawn(process.execPath, [WORKER, 'hold', dataDir, 'other-process'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8')
  })
  await new Promise<void>((resolveLocked, reject) => {
    let stdout = ''
    const timer = setTimeout(() => reject(new Error(`holder timed out: ${stderr}`)), 10_000)
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
      if (stdout.includes('LOCKED:')) {
        clearTimeout(timer)
        resolveLocked()
      }
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      reject(new Error(`holder exited early (${String(code)}): ${stderr}`))
    })
  })
  return {
    async release() {
      if (child.exitCode !== null) return
      child.stdin.write('RELEASE\n')
      child.stdin.end()
      await new Promise<void>((resolveExit) => child.on('close', () => resolveExit()))
    },
    stop() {
      if (child.exitCode === null) child.kill()
    },
  }
}

test('T4A 首开 GET /tasks（GLOBAL 空闲）：持 GLOBAL 回收残留 running，settled 后不再取锁', async () => {
  const syncDir = await mkdtemp(join(tmpdir(), 'dcm-v2-bootstrap-free-'))
  try {
    const { id } = await seedCrashedRunning(syncDir, 'bootstrap-free')
    const real = new EnvironmentLockManager({ dataDir: syncDir })
    const ops: string[] = []
    let acquires = 0
    const port: MutationLockPort = {
      async acquire(opts) {
        acquires += 1
        ops.push(opts.op)
        return await real.acquire(opts)
      },
      async release(token) {
        await real.release(token)
      },
      validate(value): value is MutationLockToken {
        return real.validate(value)
      },
    }
    const scope = createSyncV2LockScope(port)
    const queue = getSyncV2Queue(syncDir, { lockScope: scope })
    const engine = createSyncV2Engine({ queue })

    const tasks = await engine.listTasks()
    assert.equal(tasks.length, 1)
    assert.equal(tasks[0]?.id, id)
    assert.equal(tasks[0]?.state, 'queued', '首次 GET /tasks 必须在持 GLOBAL 时回收残留 running')
    assert.equal(tasks[0]?.attempts, 1)
    assert.equal(acquires, 1)
    assert.deepEqual(ops, ['sync-v2-queue-recover'])
    assert.equal(real.isHolding, false, '回收完成后必须释放 GLOBAL')
    const journal = await readFile(join(syncDir, 'v2', 'tasks.journal.jsonl'), 'utf8')
    assert.ok(journal.includes('"op":"recover"'), '回收必须写进队列账本')

    await engine.listTasks()
    assert.equal(acquires, 1, 'recoverySettled 后普通读不再重复取 GLOBAL')
  } finally {
    await rm(syncDir, { recursive: true, force: true })
  }
})

test('T4A 首开 GET /tasks（另一进程持 GLOBAL）：零写盘返回只读列表，释放后下一轮 claim 自愈', async () => {
  const syncDir = await mkdtemp(join(tmpdir(), 'dcm-v2-bootstrap-busy-'))
  const holder = await spawnGlobalHolder(syncDir)
  try {
    const { id } = await seedCrashedRunning(syncDir, 'bootstrap-busy')
    const tasksPath = join(syncDir, 'v2', 'tasks.json')
    const journalPath = join(syncDir, 'v2', 'tasks.journal.jsonl')
    const beforeTasks = await readFile(tasksPath)
    const beforeJournal = await readFile(journalPath)
    const beforeTasksStat = await stat(tasksPath)
    const beforeJournalStat = await stat(journalPath)

    const real = new EnvironmentLockManager({ dataDir: syncDir })
    const scope = createSyncV2LockScope(real)
    const queue = getSyncV2Queue(syncDir, { lockScope: scope })
    const engine = createSyncV2Engine({ queue })

    const tasks = await engine.listTasks()
    assert.equal(tasks.length, 1, 'GLOBAL 忙时只读列表必须正常返回')
    assert.equal(tasks[0]?.id, id)
    assert.equal(tasks[0]?.state, 'running', '拿不到 GLOBAL 绝不把持久化 running 当僵尸回收')
    assert.equal(queue.lastRecoveryDeferral, 'locked')
    assert.deepEqual(await readFile(tasksPath), beforeTasks, '锁忙侧不得写 tasks.json')
    assert.deepEqual(await readFile(journalPath), beforeJournal, '锁忙侧不得追加 journal')
    assert.equal((await stat(tasksPath)).mtimeMs, beforeTasksStat.mtimeMs)
    assert.equal((await stat(journalPath)).mtimeMs, beforeJournalStat.mtimeMs)
    // 再次列表仍只读、不写盘
    assert.equal((await engine.listTasks())[0]?.state, 'running')
    assert.deepEqual(await readFile(tasksPath), beforeTasks)
    assert.deepEqual(await readFile(journalPath), beforeJournal)

    await holder.release()

    // 释放后下一轮 claim 在 GLOBAL 内先回收僵尸任务，再把它 claim 出来。
    const claimed = await queue.claim()
    assert.equal(claimed?.id, id, '释放 GLOBAL 后下一轮 claim 必须自愈并取到僵尸任务')
    assert.equal(claimed?.attempts, 2)
    assert.equal(queue.lastRecoveryDeferral, null)
    const afterJournal = await readFile(journalPath, 'utf8')
    assert.ok(afterJournal.includes('"op":"recover"'))
  } finally {
    await holder.release().catch(() => undefined)
    holder.stop()
    await rm(syncDir, { recursive: true, force: true })
  }
})
