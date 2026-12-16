/**
 * T4B · 跨进程队列恢复 / 取消（S-04/S-05/S-09/S-13）：
 * - 长驻协调器 reloadQueue 后能回收另一崩溃实例的 running（回收在 GLOBAL 内）；
 * - 另一活实例持 GLOBAL 时不回收、磁盘队列不变；释放后 reload 才回收；
 * - A 真实子进程持 GLOBAL 跑长任务，B 真实子进程取消同一 taskId → B 得 cancel-requested，
 *   A 在对象边界停止、任务最终 cancelled、无残留 running。
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { EnvironmentLockManager } from '../../../utils/env-lock.ts'
import type { HostContext } from '../../../core/types.ts'
import { createSyncV2LockScope } from './lock-scope.ts'
import { createSyncV2RunCoordinator } from './run-coordinator.ts'
import type { SyncV2RunCoordinator } from './run-coordinator.ts'
import { getSyncV2Queue } from '../engine/queue-registry.ts'
import { TASK_SNAPSHOT_FILE } from '../state/task-queue.ts'

const HERE = resolve(fileURLToPath(import.meta.url), '..')
const REPO_ROOT = resolve(HERE, '../../../..')
const SRC = join(REPO_ROOT, 'src')
const LOCK_WORKER = join(REPO_ROOT, 'tests', 'helpers', 'sync-v2-lock-worker.ts')
const HOST = {} as HostContext

function moduleUrl(rel: string): string {
  return pathToFileURL(join(SRC, rel)).href
}

async function writeWorker(dir: string, name: string, source: string): Promise<string> {
  const file = join(dir, name)
  await writeFile(file, source, 'utf8')
  return file
}

function spawnNode(file: string, args: readonly string[]): ReturnType<typeof spawn> {
  return spawn(process.execPath, [file, ...args], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
}

async function waitForOutput(child: ReturnType<typeof spawn>, needle: string, timeoutMs = 15_000): Promise<string> {
  let stdout = ''
  let stderr = ''
  await new Promise<void>((resolveDone, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${needle}: ${stderr}`)), timeoutMs)
    const onData = (chunk: Buffer): void => {
      stdout += chunk.toString('utf8')
      if (stdout.includes(needle)) {
        clearTimeout(timer)
        resolveDone()
      }
    }
    child.stdout?.on('data', onData)
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      if (!stdout.includes(needle)) {
        clearTimeout(timer)
        reject(new Error(`child exited early (${String(code)}) waiting for ${needle}: ${stderr}`))
      }
    })
  })
  return stdout
}

async function closeChild(child: ReturnType<typeof spawn>): Promise<{ stdout: string; code: number | null }> {
  let stdout = ''
  child.stdout?.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8')
  })
  const code = await new Promise<number | null>((resolveDone) => {
    if (child.exitCode !== null) {
      resolveDone(child.exitCode)
      return
    }
    child.on('close', (exitCode) => resolveDone(exitCode))
  })
  return { stdout, code }
}

function crashClaimWorkerSource(): string {
  return `
import { join } from 'node:path'
import { PersistentTaskQueue } from '${moduleUrl('sync/v2/state/task-queue.ts')}'
const syncDir = process.argv[2]
const queue = new PersistentTaskQueue({ dir: join(syncDir, 'v2') })
await queue.enqueue({ kind: 'sync', groupId: 'default', providerId: 'p1', priority: 1, idempotencyKey: 'crash-running', payload: { sectionId: 'settings', trigger: 'manual' } })
const claimed = await queue.claim()
process.stdout.write('CLAIMED:' + JSON.stringify({ id: claimed && claimed.id, state: claimed && claimed.state }) + '\\n')
setInterval(() => {}, 1000)
`
}

function cancelRunnerWorkerSource(): string {
  return `
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EnvironmentLockManager } from '${moduleUrl('utils/env-lock.ts')}'
import { createSyncV2LockScope } from '${moduleUrl('sync/v2/coordinator/lock-scope.ts')}'
import { createSyncV2RunCoordinator } from '${moduleUrl('sync/v2/coordinator/run-coordinator.ts')}'
import { enqueueSyncTask } from '${moduleUrl('sync/v2/engine/runner.ts')}'
const syncDir = process.argv[2]
const objectsDir = join(syncDir, 'objects')
await mkdir(objectsDir, { recursive: true })
const lockScope = createSyncV2LockScope(new EnvironmentLockManager({ dataDir: syncDir }))
let queue
const coordinator = createSyncV2RunCoordinator({
  syncDir, adapters: [], host: {}, credentials: { resolve: async () => undefined }, lockScope, taskCancelPollMs: 10,
  runtimeFactory: async () => ({
    enqueue: async (intent) => await enqueueSyncTask(queue, { groupId: 'default', providerId: 'p1', sections: intent.sections, trigger: intent.trigger, direction: intent.direction }),
    runOnce: async (options = {}) => {
      const task = await queue.claim()
      if (task === null) return { claimed: 0, succeeded: 0, failed: 0, retried: 0, stopped: 'idle' }
      const control = options.control
      const signal = control && control.onTaskActive(task)
      process.stdout.write('ACTIVE:' + task.id + '\\n')
      let processed = 0
      for (let i = 0; i < 120; i += 1) {
        if (signal && signal.aborted) break
        await new Promise((resolve) => setTimeout(resolve, 20))
        if (signal && signal.aborted) break
        await writeFile(join(objectsDir, 'obj-' + i + '.txt'), 'x' + i)
        processed += 1
      }
      if (control) control.onTaskInactive(task.id)
      if (signal && signal.aborted) {
        await queue.cancel(task.id)
        process.stdout.write('PROCESSED:' + processed + '\\n')
        return { claimed: 1, succeeded: 0, failed: 0, retried: 0, stopped: 'aborted' }
      }
      await queue.complete(task.id)
      process.stdout.write('PROCESSED:' + processed + '\\n')
      return { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle' }
    },
  }),
})
queue = coordinator.queue
const [task] = await coordinator.enqueue({ sections: ['settings'], trigger: 'manual', direction: 'push' })
process.stdout.write('TASK:' + task.id + '\\n')
const outcome = await coordinator.runOnce({ trigger: 'manual' })
process.stdout.write('OUTCOME:' + JSON.stringify(outcome) + '\\n')
`
}

function cancelRequesterWorkerSource(): string {
  return `
import { createSyncV2RunCoordinator } from '${moduleUrl('sync/v2/coordinator/run-coordinator.ts')}'
const syncDir = process.argv[2]
const taskId = process.argv[3]
const coordinator = createSyncV2RunCoordinator({
  syncDir, adapters: [], host: {}, credentials: { resolve: async () => undefined },
  runtimeFactory: async () => { throw new Error('not used') },
})
const decision = await coordinator.requestCancel(taskId)
process.stdout.write('DECISION:' + JSON.stringify(decision) + '\\n')
`
}

function makeCoordinator(syncDir: string, lockScope: ReturnType<typeof createSyncV2LockScope>): SyncV2RunCoordinator {
  return createSyncV2RunCoordinator({
    syncDir,
    adapters: [],
    host: HOST,
    credentials: { resolve: async () => undefined },
    lockScope,
    runtimeFactory: async () => ({
      enqueue: async () => [],
      runOnce: async () => ({ claimed: 0, succeeded: 0, failed: 0, retried: 0, stopped: 'idle' }),
    }),
  })
}

async function spawnLockHolder(syncDir: string): Promise<{ readonly release: () => Promise<void>; readonly stop: () => void }> {
  const child = spawnNode(LOCK_WORKER, ['hold', syncDir, 't4b-holder'])
  const stderrChunks: string[] = []
  child.stderr?.on('data', (chunk: Buffer) => stderrChunks.push(chunk.toString('utf8')))
  await new Promise<void>((resolveLocked, reject) => {
    let stdout = ''
    const timer = setTimeout(() => reject(new Error(`holder timed out: ${stderrChunks.join('')}`)), 10_000)
    child.stdout?.on('data', (chunk: Buffer) => {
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
      reject(new Error(`holder exited early (${String(code)}): ${stderrChunks.join('')}`))
    })
  })
  return {
    async release() {
      if (child.exitCode !== null) return
      child.stdin?.write('RELEASE\n')
      child.stdin?.end()
      await new Promise<void>((resolveExit) => child.on('close', () => resolveExit()))
    },
    stop() {
      if (child.exitCode === null) child.kill()
    },
  }
}

test('S-09 重载恢复：长驻协调器 reloadQueue 回收另一崩溃实例的残留 running（需先持 GLOBAL）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-v2-reload-recover-'))
  try {
    const syncDir = join(root, 'sync')
    const lockMgr = new EnvironmentLockManager({ dataDir: syncDir })
    const lockScope = createSyncV2LockScope(lockMgr)
    const coordinator = makeCoordinator(syncDir, lockScope)
    // 长驻实例先加载过空队列（recoverySettled=true），随后另一实例崩溃留下 running。
    assert.deepEqual(await coordinator.queue.list(), [])
    const worker = await writeWorker(root, 'crash-claim.ts', crashClaimWorkerSource())
    const crashed = spawnNode(worker, [syncDir])
    const out = await waitForOutput(crashed, 'CLAIMED:')
    const claimed = JSON.parse(out.slice(out.indexOf('CLAIMED:') + 'CLAIMED:'.length).split('\n')[0]!) as { id: string; state: string }
    assert.equal(claimed.state, 'running')
    crashed.kill('SIGKILL')
    await new Promise<void>((resolveExit) => crashed.on('close', () => resolveExit()))

    await coordinator.reloadQueue()
    const recovered = await coordinator.queue.peek(claimed.id)
    assert.equal(recovered?.state, 'queued', 'reload 后必须回收崩溃实例的 running')
    assert.equal(recovered?.attempts, 1)
    // GLOBAL 已释放（可再次取到）。
    const acquired = await lockMgr.acquire({ op: 'after-reload' })
    assert.equal(acquired.state, 'ACQUIRED')
    if (acquired.token !== null) await lockMgr.release(acquired.token)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('S-09 活实例持 GLOBAL：reloadQueue 不回收、磁盘队列不变；释放后 reload 才回收', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-v2-reload-live-'))
  let holder: { release(): Promise<void>; stop(): void } | undefined
  try {
    const syncDir = join(root, 'sync')
    const lockMgr = new EnvironmentLockManager({ dataDir: syncDir })
    const lockScope = createSyncV2LockScope(lockMgr)
    const coordinator = makeCoordinator(syncDir, lockScope)
    await coordinator.queue.list()
    const worker = await writeWorker(root, 'crash-claim.ts', crashClaimWorkerSource())
    const crashed = spawnNode(worker, [syncDir])
    const out = await waitForOutput(crashed, 'CLAIMED:')
    const claimed = JSON.parse(out.slice(out.indexOf('CLAIMED:') + 'CLAIMED:'.length).split('\n')[0]!) as { id: string }
    crashed.kill('SIGKILL')
    await new Promise<void>((resolveExit) => crashed.on('close', () => resolveExit()))

    holder = await spawnLockHolder(syncDir)
    const tasksPath = join(syncDir, 'v2', TASK_SNAPSHOT_FILE)
    const before = await readFile(tasksPath)
    await coordinator.reloadQueue()
    assert.equal((await coordinator.queue.peek(claimed.id))?.state, 'running', '另一活实例持锁时绝不把 running 当僵尸回收')
    assert.deepEqual(await readFile(tasksPath), before, '锁忙侧不得改写 tasks.json')

    await holder.release()
    holder = undefined
    await coordinator.reloadQueue()
    assert.equal((await coordinator.queue.peek(claimed.id))?.state, 'queued')
  } finally {
    await holder?.release().catch(() => undefined)
    holder?.stop()
    await rm(root, { recursive: true, force: true })
  }
})

test('S-04/S-13 两真实子进程：A 持 GLOBAL 跑长任务，B 取消同一 taskId → B 得 cancel-requested，A 在对象边界停止并 cancelled', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-v2-cancel-mp-'))
  let runner: ReturnType<typeof spawn> | undefined
  try {
    const syncDir = join(root, 'sync')
    const runnerWorker = await writeWorker(root, 'cancel-runner.ts', cancelRunnerWorkerSource())
    const requesterWorker = await writeWorker(root, 'cancel-requester.ts', cancelRequesterWorkerSource())

    runner = spawnNode(runnerWorker, [syncDir])
    let runnerStdout = ''
    runner.stdout?.on('data', (chunk: Buffer) => {
      runnerStdout += chunk.toString('utf8')
    })
    const startOut = await waitForOutput(runner, 'ACTIVE:')
    const taskId = startOut.slice(startOut.indexOf('TASK:') + 'TASK:'.length).split('\n')[0]!.trim()
    assert.ok(taskId.length > 0)

    // A 正在持 GLOBAL：同目录另一 manager 取锁必须 LOCKED。
    const probe = new EnvironmentLockManager({ dataDir: syncDir })
    const blocked = await probe.acquire({ op: 'probe-a-holds-global' })
    assert.equal(blocked.state, 'LOCKED', 'A 的长任务必须在 GLOBAL 内执行')

    // B 是另一个真实进程：只经队列控制面请求取消。
    const requester = spawnNode(requesterWorker, [syncDir, taskId])
    const decisionOut = await waitForOutput(requester, 'DECISION:')
    const decision = JSON.parse(decisionOut.slice(decisionOut.indexOf('DECISION:') + 'DECISION:'.length).split('\n')[0]!) as { kind: string; taskId: string }
    assert.equal(decision.kind, 'cancel-requested', 'B 非 active 只能写 cancelRequestedAt 并返回 cancel-requested')
    assert.equal(decision.taskId, taskId)
    await closeChild(requester)

    const runnerResult = await closeChild(runner)
    runner = undefined
    assert.equal(runnerResult.code, 0)
    assert.match(runnerStdout, /"stopped":"aborted"/)
    const processedMatch = /PROCESSED:(\d+)/.exec(runnerStdout)
    assert.ok(processedMatch !== null)
    const processed = Number.parseInt(processedMatch[1]!, 10)
    assert.ok(processed < 120, 'A 必须在取消后的下一对象边界停止领新对象，而不是把 120 个对象跑完')

    const queue = getSyncV2Queue(syncDir)
    const finalTask = await queue.peek(taskId)
    assert.equal(finalTask?.state, 'cancelled')
    assert.equal(typeof finalTask?.cancelRequestedAt, 'string')
    assert.equal((await queue.list({ state: 'running' })).length, 0, '不得残留 running')
    const journal = await readFile(join(syncDir, 'v2', 'tasks.journal.jsonl'), 'utf8')
    assert.ok(journal.includes('"op":"cancel-request"'))
    assert.ok(journal.includes('"op":"cancel"'))
    assert.ok((await readdir(join(syncDir, 'objects'))).length <= processed + 2)
  } finally {
    boardStop(runner)
    await rm(root, { recursive: true, force: true })
  }
})

function boardStop(child: ReturnType<typeof spawn> | undefined): void {
  if (child !== undefined && child.exitCode === null) child.kill()
}
