/**
 * P0-D 并发控制回归（INV-CONCURRENCY-003 / D1 / D2 / Q16-A / RV-08）：
 *  - `POST /export` 经 `openExportRun` 统一进 GLOBAL 互斥锁（L2→L1，释放 L1→L2）；
 *  - SAFE MODE 激活下导出仍放行（D2）；
 *  - L1 忙碌回 409 时必须立即释放刚取得的 L2，绝不泄漏环境锁；
 *  - Q16-A / RV-08：导出路由超时后不提前释放锁，必须等后台导出落定（或硬上限告警）并清理晚落盘明文 ZIP 后再释放；
 *  - `/export-preview` 保持只读，不取 GLOBAL 锁；
 *  - `src/index.ts` `API.export` 接线守卫。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import fssync from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ServerResponse } from 'node:http'

import { beginExportRead, openExportRun } from '../../src/routes/export-gate.ts'
import { RunRegistry } from '../../src/core/run-registry.ts'
import { zhMsg } from '../../src/core/messages.ts'
import {
  EXPORT_IMPORT_BUSY_CODE,
  isExportImportBusy,
  resetExportImportLockForTests,
  tryAcquireExportLock,
} from '../../src/core/export-import-lock.ts'
import { EnvironmentLockManager } from '../../src/utils/env-lock.ts'

interface FakeRes {
  res: ServerResponse
  status: number
  body: Record<string, unknown> | null
}

function makeFakeRes(): FakeRes {
  const state: FakeRes = {
    res: null as unknown as ServerResponse,
    status: 0,
    body: null,
  }
  const res = {
    headersSent: false,
    writeHead(status: number) {
      state.status = status
      this.headersSent = true
      return this
    },
    end(payload?: string) {
      state.body = payload !== undefined && payload !== '' ? JSON.parse(payload) as Record<string, unknown> : null
      return this
    },
  }
  state.res = res as unknown as ServerResponse
  return state
}

async function makeTempEnv(t: test.TestContext): Promise<{
  dir: string
  locksDir: string
  lockHolder: EnvironmentLockManager
  lockExport: EnvironmentLockManager
  runs: RunRegistry
  warnings: string[]
  log: { warn(message: string): void }
}> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-export-lock-'))
  t.after(async () => {
    resetExportImportLockForTests()
    await fs.rm(dir, { recursive: true, force: true })
  })
  resetExportImportLockForTests()
  const locksDir = path.join(dir, 'locks')
  const lockHolder = new EnvironmentLockManager({ locksDir, op: 'restore', target: 'snap-1', lockVersion: '0.1.0' })
  const lockExport = new EnvironmentLockManager({ locksDir, op: 'export', target: 'bundle', lockVersion: '0.1.0' })
  const warnings: string[] = []
  return {
    dir,
    locksDir,
    lockHolder,
    lockExport,
    runs: new RunRegistry(),
    warnings,
    log: { warn: (m: string) => { warnings.push(m) } },
  }
}

test('T-EL-1 L2 互斥：恢复/导入占 GLOBAL 锁时导出 423 拒绝（且不取 L1、不登记 run）', async (t) => {
  const env = await makeTempEnv(t)
  const held = await env.lockHolder.acquire({ op: 'restore', target: 'snap-1' })
  assert.equal(held.state, 'ACQUIRED')
  assert.ok(held.token !== null)
  try {
    const fake = makeFakeRes()
    const gate = await openExportRun(fake.res, zhMsg, env.runs, { mutationLock: env.lockExport, log: env.log })
    assert.equal(gate, null, 'GLOBAL 锁被占用时导出必须被拒')
    assert.equal(fake.status, 423)
    assert.equal(fake.body?.['code'], 'mutation-locked')
    assert.equal(isExportImportBusy(), false, 'L2 被拒时不得触碰 L1')
    assert.equal(env.runs.listActive().length, 0, 'L2 被拒时不得留下幽灵 run')
  } finally {
    await env.lockHolder.release(held.token!).catch(() => undefined)
  }
})

test('T-EL-2 反向互斥：导出持锁期间恢复被 GLOBAL 锁拒绝，release 后恢复可用', async (t) => {
  const env = await makeTempEnv(t)
  const fake = makeFakeRes()
  const gate = await openExportRun(fake.res, zhMsg, env.runs, { mutationLock: env.lockExport, log: env.log })
  assert.ok(gate !== null, '空闲时导出应取得锁')

  const blocked = await env.lockHolder.acquire({ op: 'restore', target: 'snap-1' })
  assert.equal(blocked.state, 'LOCKED', '导出持锁期间恢复必须拿到 LOCKED')
  assert.equal(blocked.token, null)

  await gate.release()
  env.runs.finish(gate.runId, {})

  const after = await env.lockHolder.acquire({ op: 'restore', target: 'snap-1' })
  assert.equal(after.state, 'ACQUIRED', '导出释放后 GLOBAL 锁必须恢复可用')
  if (after.token !== null) await env.lockHolder.release(after.token)
})

test('T-EL-3 D2：SAFE MODE 激活下导出仍成功（不被 SAFE MODE 阻断）', async (t) => {
  const env = await makeTempEnv(t)
  const safeMarker = path.join(env.dir, 'transactions', 'safe-mode')
  await fs.mkdir(path.dirname(safeMarker), { recursive: true })
  await fs.writeFile(safeMarker, '{"blocked":true}\n', 'utf8')

  const fake = makeFakeRes()
  const gate = await openExportRun(fake.res, zhMsg, env.runs, {
    mutationLock: env.lockExport,
    log: env.log,
  })
  assert.ok(gate !== null, 'SAFE MODE 激活时导出仍须放行')
  await gate.release()
  env.runs.finish(gate.runId, {})
})

test('T-EL-4 L2→L1 顺序：L1 被占用时回 409 且立即释放已取得的 L2，不泄漏 GLOBAL 锁', async (t) => {
  const env = await makeTempEnv(t)
  const l1 = tryAcquireExportLock('import')
  assert.equal(l1.ok, true)
  try {
    const fake = makeFakeRes()
    const gate = await openExportRun(fake.res, zhMsg, env.runs, { mutationLock: env.lockExport, log: env.log })
    assert.equal(gate, null)
    assert.equal(fake.status, 409)
    assert.equal(fake.body?.['code'], EXPORT_IMPORT_BUSY_CODE)

    // 若未释放 L2，这里会返回 LOCKED（锁泄漏）
    const probe = await env.lockHolder.acquire({ op: 'probe', target: 'after-409' })
    assert.equal(probe.state, 'ACQUIRED', 'L1 冲突返回 409 前必须释放刚拿到的 L2')
    if (probe.token !== null) await env.lockHolder.release(probe.token)
  } finally {
    if (l1.ok) l1.release()
  }
})

test('T-EL-5 Q16-A / RV-08：超时后后台导出仍在写时不释放 L2/L1，落定并清晚落盘明文后再释放', async (t) => {
  const env = await makeTempEnv(t)
  const plainZipPath = path.join(env.dir, 'export-plain-late.zip')
  let resolveExport!: () => void
  const exportDone = new Promise<void>((resolve) => { resolveExport = resolve })

  const fake = makeFakeRes()
  const gate = await openExportRun(fake.res, zhMsg, env.runs, { mutationLock: env.lockExport, log: env.log })
  assert.ok(gate !== null)

  let releaseSettled = false
  const releasing = gate.release(exportDone, plainZipPath).then(() => {
    releaseSettled = true
  })

  // 后台仍在写期间等待 30 ms：必须仍然持锁
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(releaseSettled, false, '后台未落定前 release() 不得提前完成')
  assert.equal(isExportImportBusy(), true, '后台仍在写时 L1 必须继续持有')
  const concurrent = await env.lockHolder.acquire({ op: 'export', target: 'second' })
  assert.equal(concurrent.state, 'LOCKED', '后台仍在写时二次导出/恢复必须被 GLOBAL 锁挡住')

  // 模拟后台导出在超时后才把明文 ZIP 写入磁盘，随后落定
  await fs.writeFile(plainZipPath, Buffer.from('late-plaintext-zip-bytes', 'utf8'))
  resolveExport()
  await releasing
  env.runs.finish(gate.runId, {})

  assert.equal(fssync.existsSync(plainZipPath), false, '晚落盘明文 ZIP 必须在锁释放前被清理')
  assert.equal(isExportImportBusy(), false, '后台落定后 L1 必须释放')
  const after = await env.lockHolder.acquire({ op: 'export', target: 'after-settle' })
  assert.equal(after.state, 'ACQUIRED', '后台落定后 GLOBAL 锁必须释放')
  if (after.token !== null) await env.lockHolder.release(after.token)
})

test('T-EL-6 Q16-A 硬上限兜底：后台永不落定时到 hardCapMs 告警并释放，不永久死锁', async (t) => {
  const env = await makeTempEnv(t)
  const plainZipPath = path.join(env.dir, 'export-plain-hanging.zip')
  const hanging = new Promise<void>(() => undefined)

  const fake = makeFakeRes()
  const gate = await openExportRun(
    fake.res,
    zhMsg,
    env.runs,
    { mutationLock: env.lockExport, log: env.log },
    { hardCapMs: 80 },
  )
  assert.ok(gate !== null)

  const started = Date.now()
  await gate.release(hanging, plainZipPath)
  const elapsed = Date.now() - started
  env.runs.finish(gate.runId, {})

  assert.ok(elapsed >= 70, `应在到达 hardCapMs 附近才释放，实际 ${elapsed} ms`)
  assert.ok(env.warnings.length >= 1, '触达硬上限等待时必须写警告日志')
  assert.equal(isExportImportBusy(), false, '到达硬上限后 L1 必须释放')
  const after = await env.lockHolder.acquire({ op: 'probe', target: 'after-cap' })
  assert.equal(after.state, 'ACQUIRED', '到达硬上限后 L2 必须释放')
  if (after.token !== null) await env.lockHolder.release(after.token)
})

test('T-EL-7 /export-preview 保持只读不进 GLOBAL 锁，允许并发预览与导出共存，仅在导入/恢复期 409', async (t) => {
  const env = await makeTempEnv(t)
  const held = await env.lockHolder.acquire({ op: 'restore', target: 'snap-1' })
  assert.equal(held.state, 'ACQUIRED')
  try {
    const fake1 = makeFakeRes()
    const fake2 = makeFakeRes()
    const releasePreview1 = beginExportRead(fake1.res, zhMsg)
    const releasePreview2 = beginExportRead(fake2.res, zhMsg)
    assert.ok(releasePreview1 !== null, 'GLOBAL 锁被占用时 /export-preview 仍保持只读放行')
    assert.ok(releasePreview2 !== null, '并发 /export-preview 不得互相 409')
    releasePreview1()
    releasePreview2()
  } finally {
    if (held.token !== null) await env.lockHolder.release(held.token).catch(() => undefined)
  }

  // 导入持 L1 期间 /export-preview 必须回 409，并提示导入正在进行
  const imp = tryAcquireExportLock('import')
  assert.equal(imp.ok, true)
  try {
    const blocked = makeFakeRes()
    assert.equal(beginExportRead(blocked.res, zhMsg), null)
    assert.equal(blocked.status, 409)
    assert.equal(blocked.body?.['code'], EXPORT_IMPORT_BUSY_CODE)
    assert.match(String(blocked.body?.['error'] ?? ''), /导入正在进行/)
  } finally {
    if (imp.ok) imp.release()
  }
})

test('T-EL-8 源码接线守卫：API.export 传 host 给 openExportRun 且 finally 传 exportDone, plainZipPath', async () => {
  const source = (await fs.readFile(new URL('../../src/index.ts', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
  const start = source.indexOf('path: API.export,')
  const end = source.indexOf('path: API.exportPreview,', start)
  assert.ok(start > 0 && end > start, '应定位到 API.export 到 API.exportPreview 的区间')
  const block = source.slice(start, end)
  assert.match(block, /const gate = await openExportRun\(res, msg, runs, host\)/, 'openExportRun 必须接入 host 且 await')
  assert.match(block, /await gate\.release\(exportDone, plainZipPath\)/, 'finally 必须等待 gate.release(exportDone, plainZipPath)')
})
