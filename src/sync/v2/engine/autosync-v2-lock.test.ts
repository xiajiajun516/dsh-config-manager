/**
 * T4A · REPRO-1 转正：v2 自动轮真正获取 GLOBAL；
 * 另一真实进程持 GLOBAL 期间，第二轮次（含 host-run + host-autosync 映射）零文件写入。
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import type { HostContext } from '../../../core/types.ts'
import { EnvironmentLockManager, EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts'
import type { MutationLockPort, MutationLockToken } from '../../../utils/env-lock.ts'
import type { SyncTask } from '../contracts.ts'
import { createSyncV2LockScope } from '../coordinator/lock-scope.ts'
import { makeHostV2AutosyncRunner } from '../coordinator/host-autosync.ts'
import { createSyncV2RunHost } from './host-run.ts'
import type { SyncV2RunRuntime } from './host-run.ts'

const HERE = resolve(fileURLToPath(import.meta.url), '..')
const WORKER = join(resolve(HERE, '../../../..'), 'tests', 'helpers', 'sync-v2-lock-worker.ts')
const STUB_HOST = {} as HostContext
const GIT_CONFIG = {
  schemaVersion: 2 as const,
  transport: 'git' as const,
  git: { repoUrl: 'https://github.com/acme/sync.git' },
}

function countingPort(real: EnvironmentLockManager, ops: string[]): MutationLockPort & { readonly acquires: () => number } {
  let acquires = 0
  return {
    acquires: () => acquires,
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
}

function fakeRuntime(record: { enqueued: number; ran: number }): SyncV2RunRuntime {
  return {
    async enqueue(): Promise<SyncTask[]> {
      record.enqueued += 1
      return []
    },
    async runOnce() {
      record.ran += 1
      return { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle' }
    },
  }
}

async function snapshotTree(syncDir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const walk = async (rel: string): Promise<void> => {
    const dir = rel === '' ? syncDir : join(syncDir, rel)
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        if (child === 'locks') continue // holder 的锁心跳由 holder 维护，不属于本轮写入
        await walk(child)
        continue
      }
      const full = join(syncDir, child)
      const bytes = await readFile(full)
      const info = await stat(full)
      out[child] = `${info.size}:${info.mtimeMs}:${bytes.toString('base64')}`
    }
  }
  await walk('')
  return out
}

async function spawnGlobalHolder(dataDir: string): Promise<{ readonly release: () => Promise<void>; readonly stop: () => void }> {
  const child = spawn(process.execPath, [WORKER, 'hold', dataDir, 'autosync-other-process'], {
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

test('REPRO-1/T4A：v2 自动轮经 host-run 真正 acquire GLOBAL（次数 ≥1）并释放', async () => {
  const syncDir = await mkdtemp(join(tmpdir(), 'dcm-v2-autosync-lock-'))
  try {
    const real = new EnvironmentLockManager({ dataDir: syncDir })
    const ops: string[] = []
    const port = countingPort(real, ops)
    const lockScope = createSyncV2LockScope(port)
    const record = { enqueued: 0, ran: 0 }
    const runHost = createSyncV2RunHost({
      syncDir,
      adapters: [],
      host: STUB_HOST,
      credentials: { resolve: async () => undefined },
      lockScope,
      runtimeFactory: async () => fakeRuntime(record),
    })
    const runner = makeHostV2AutosyncRunner({
      syncDir,
      readConfig: async () => GIT_CONFIG,
      selectedSections: () => ['settings'],
      runHost,
    })

    const outcome = await runner('git', { reason: 'timer' })
    assert.deepEqual(outcome, { status: 'success' })
    assert.equal(record.enqueued, 1)
    assert.equal(record.ran, 1)
    assert.ok(port.acquires() >= 1, 'v2 自动轮必须真实 acquire GLOBAL')
    assert.ok(ops.includes('sync-v2-run'), `自动轮必须走 sync-v2-run 锁入口，实际 ops=${ops.join(',')}`)
    assert.equal(real.isHolding, false, '自动轮结束必须释放 GLOBAL')
  } finally {
    await rm(syncDir, { recursive: true, force: true })
  }
})

test('T4A：另一进程持 GLOBAL 期间，轮次不写任何文件并映射 skipped/mutation-locked', async () => {
  const syncDir = await mkdtemp(join(tmpdir(), 'dcm-v2-autosync-busy-'))
  const holder = await spawnGlobalHolder(syncDir)
  try {
    const real = new EnvironmentLockManager({ dataDir: syncDir })
    const port = countingPort(real, [])
    const lockScope = createSyncV2LockScope(port)
    const record = { enqueued: 0, ran: 0 }
    const runHost = createSyncV2RunHost({
      syncDir,
      adapters: [],
      host: STUB_HOST,
      credentials: { resolve: async () => undefined },
      lockScope,
      runtimeFactory: async () => fakeRuntime(record),
    })
    const before = await snapshotTree(syncDir)

    await assert.rejects(
      () => runHost.runOnce(),
      (error: unknown) => error instanceof EnvironmentLockUnavailableError && error.reason === 'locked',
    )
    assert.equal(record.ran, 0)
    assert.deepEqual(await snapshotTree(syncDir), before, '锁忙时 runOnce 不得写任何文件')

    const runner = makeHostV2AutosyncRunner({
      syncDir,
      readConfig: async () => GIT_CONFIG,
      selectedSections: () => ['settings'],
      runHost,
    })
    const outcome = await runner('git', { reason: 'timer' })
    assert.deepEqual(outcome, { status: 'skipped', skipReason: 'mutation-locked', idle: true })
    assert.equal(record.enqueued, 0, '拿不到 GLOBAL 时连入队都不得执行')
    assert.equal(record.ran, 0, '拿不到 GLOBAL 不得进入真实同步轮')
    assert.deepEqual(await snapshotTree(syncDir), before, 'GLOBAL 被另一进程持有期间整轮不得产生任何文件写入')
  } finally {
    await holder.release().catch(() => undefined)
    holder.stop()
    await rm(syncDir, { recursive: true, force: true })
  }
})
