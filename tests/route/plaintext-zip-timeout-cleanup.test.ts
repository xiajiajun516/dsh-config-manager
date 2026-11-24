/**
 * ADV-2 回归：导出超时后，临时明文 ZIP **不得**被后台任务重新写回。
 *
 * 旧行为（`src/index.ts` 的 finally）：`fs.rm(plainZipPath)` 在超时返回时立刻执行，而后台
 * `exporter.export()` 仍在跑 —— 它内部的「写 tmp → rename」会把刚删掉的路径重新落回。
 * 实测：超时后 3 s 出现一个 304,508 B 的含明文包；连续超时会累积到 tmp 保留期。
 *
 * 修复口径：清理前先等后台任务落地（`settleThenRemove`），并给 2 s 兜底避免「超时变永久等待」。
 * 这里测的是**机制本身**（时序 + 删除），路由接线由 `tests/host/export-plaintext-cleanup-wiring.test.ts`
 * 以源码级守卫钉住 —— 宿主导出端点没有运行时 harness，源码守卫是本仓库既有做法。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { settleThenRemove, withTimeout } from '../../src/routes/route-support.ts'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function tmpFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcm-plain-zip-'))
  return path.join(dir, 'export-plain-test.zip')
}

test('ADV-2：超时后后台才写出的明文包 → 等它落地再删，最终不存在（旧实现会复活）', async () => {
  const zipPath = tmpFile()
  // 后台导出：50 ms 后才把明文包写出来（模拟超时先返回、写盘发生在之后）
  const exportPromise = (async () => {
    await sleep(50)
    fs.writeFileSync(zipPath, Buffer.alloc(1024, 0x41))
    return 'ok'
  })()

  // 超时先返回（5 ms），此时文件还不存在
  await assert.rejects(withTimeout(exportPromise, 5, '导出超时（测试）'), /导出超时（测试）/u)
  assert.equal(fs.existsSync(zipPath), false, '超时返回时后台还没写出文件')

  await settleThenRemove(exportPromise, zipPath)

  assert.equal(fs.existsSync(zipPath), false, '后台落地之后也不得留下明文包');

  // 对照：旧实现「立刻删」会在同样的时序下留下文件（证明这条用例真的抓得住缺陷）
  const zipPath2 = tmpFile()
  const exportPromise2 = (async () => {
    await sleep(50)
    fs.writeFileSync(zipPath2, Buffer.alloc(1024, 0x41))
  })()
  fs.rmSync(zipPath2, { force: true })
  await exportPromise2
  assert.equal(fs.existsSync(zipPath2), true, '旧实现（立刻删）确实会复活明文包');
  fs.rmSync(zipPath2, { force: true })
})

test('ADV-2：后台永不 resolve → 兜底宽限到点照删，不把超时变成永久等待', async () => {
  const zipPath = tmpFile()
  fs.writeFileSync(zipPath, Buffer.alloc(16, 0x42))
  const hanging = new Promise<void>(() => undefined)

  const started = Date.now()
  await settleThenRemove(hanging, zipPath, 150)
  const elapsed = Date.now() - started

  assert.equal(fs.existsSync(zipPath), false, '宽限到点必须删掉明文包')
  assert.ok(elapsed >= 140 && elapsed < 2000, `应在宽限附近返回，实际 ${elapsed} ms`)
})

test('ADV-2：默认宽限为 2 s（后台挂死时请求仍能收尾，不会等满 5 分钟）', async () => {
  const zipPath = tmpFile()
  fs.writeFileSync(zipPath, Buffer.alloc(16, 0x43))
  const hanging = new Promise<void>(() => undefined)

  const started = Date.now()
  await settleThenRemove(hanging, zipPath)
  const elapsed = Date.now() - started

  assert.equal(fs.existsSync(zipPath), false)
  assert.ok(elapsed >= 1900 && elapsed < 4000, `默认宽限应约 2 s，实际 ${elapsed} ms`)
})

test('ADV-2：后台拒绝（导出失败）也要删干净，且不把 rejection 抛给调用方', async () => {
  const zipPath = tmpFile()
  fs.writeFileSync(zipPath, Buffer.alloc(16, 0x44))
  const failing = (async () => {
    await sleep(10)
    throw new Error('导出失败（测试）')
  })()

  await settleThenRemove(failing, zipPath)
  assert.equal(fs.existsSync(zipPath), false)
})
