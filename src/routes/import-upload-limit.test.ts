/**
 * 上传体硬上限（整包上限 2 GiB 的第二道闸，2026-11）。
 *
 * 为什么单独钉：整包抬到 2 GiB 后若只放宽导出侧，用户会得到「导出成功、传不回来」——
 * 上传是**第一道**会被撞到的闸。这里用真实路由 handler 验 2 GiB 边界（只声明 content-length，
 * 不真的传 2 GiB 字节），再单独验 `writeRequestBodyToFile` 的流式语义：
 * 越界在**跨过上限的那一块**就 destroy，绝不先把整包读进内存。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { importRoutes } from './import.ts'
import { routeSpecOf } from './kit.ts'
import { writeRequestBodyToFile } from './route-support.ts'
import { BUNDLE_MAX_BYTES } from '../utils/zip.ts'

const UPLOAD_PATH = '/api/dsh-config-manager/upload'

interface FakeResponse {
  res: ServerResponse
  status: number
  body: string
}

function fakeResponse(): FakeResponse {
  const state = { status: 0, body: '' }
  const res = {
    headersSent: false,
    writeHead(status: number) {
      state.status = status
      this.headersSent = true
      return this
    },
    end(payload?: string) {
      state.body = payload ?? ''
      return this
    },
    destroy() {
      this.headersSent = true
    },
  }
  return {
    res: res as unknown as ServerResponse,
    get status() { return state.status },
    get body() { return state.body },
  }
}

/** POST 上传请求桩：真实 Readable（路由用 req.pipe）+ 只给 content-length，空体。 */
function fakeUpload(declared: number): IncomingMessage {
  const stream = Readable.from([])
  return Object.assign(stream, {
    method: 'POST',
    url: UPLOAD_PATH,
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3080', 'content-length': String(declared) },
  }) as unknown as IncomingMessage
}

async function upload(declared: number): Promise<{ status: number; body: { error?: string; sizeBytes?: number } }> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-upload-'))
  try {
    const routes = importRoutes({
      tmpDir,
      // 只给构造期解构所需的最小桩：上传路径实际只消费 tmpDir
      withMutationGate: (_kind: string, handler: unknown) => handler,
    } as never)
    const route = routes.find((r) => routeSpecOf(r)?.path === UPLOAD_PATH)
    assert.notEqual(route, undefined, 'upload 路由必须存在且经 kit 的 endpoint() 声明')
    const res = fakeResponse()
    await route!.handler(fakeUpload(declared), res.res)
    return { status: res.status, body: JSON.parse(res.body || '{}') as { error?: string; sizeBytes?: number } }
  } finally {
    // Windows: 被 destroy 的写流可能还在关句柄（ENOTEMPTY/EPERM）⇒ 交给 rm 重试，别让清理把用例判红
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
}

test('upload 闸门：声明恰 2 GiB 放行，2 GiB + 1 立即 413（不读请求体）', async () => {
  assert.equal(BUNDLE_MAX_BYTES, 2 * 1024 * 1024 * 1024)
  const exact = await upload(BUNDLE_MAX_BYTES)
  assert.equal(exact.status, 200, '恰好 2 GiB 必须放行（> 才拒）')
  assert.equal(exact.body.sizeBytes, 0, '空体 ⇒ 暂存 0 字节')

  const over = await upload(BUNDLE_MAX_BYTES + 1)
  assert.equal(over.status, 413, '2 GiB + 1 必须 413')
  assert.match(over.body.error ?? '', /超过|exceeds/, '超限错误必须给出可读说明')
});

test('upload 流式写入：越过上限的那一块立刻 destroy（不整读请求体）', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-upload-stream-'))
  try {
    const CHUNK = 1024
    const source = (chunks: number, counter: { produced: number }): IncomingMessage => new Readable({
      read() {
        if (counter.produced >= chunks) { this.push(null); return }
        counter.produced += 1
        this.push(Buffer.alloc(CHUNK, counter.produced & 0xff))
      },
    }) as unknown as IncomingMessage

    // ① 恰好等于上限（8 块 / 8 KiB）：全部写盘成功
    const okCounter = { produced: 0 }
    const okPath = path.join(tmpDir, 'ok.bin')
    const okBytes = await writeRequestBodyToFile(source(8, okCounter), okPath, 8 * CHUNK)
    assert.equal(okBytes, 8 * CHUNK, '恰好 8 KiB 必须通过（> 才拒）')
    assert.equal((await fs.stat(okPath)).size, 8 * CHUNK)
    assert.equal(okCounter.produced, 8, '恰好到上限时一块都不多读')

    // ② 上限 8 KiB、体 200 KiB：必须在跨过上限的那一块就停（不会先读完整包）
    const overCounter = { produced: 0 }
    const overPath = path.join(tmpDir, 'over.bin')
    await assert.rejects(
      () => writeRequestBodyToFile(source(200, overCounter), overPath, 8 * CHUNK),
      /upload body exceeds 8192 bytes/,
    )
    // Readable 会预读一个 highWaterMark（16 KiB = 16 块）：允许 8 + 16 + 少量 的抖动，
    // 但**远小于** 200 块就是「没有整读」的证据
    assert.ok(overCounter.produced < 40, `拒绝时只消费了 ${overCounter.produced}/200 块（已证明未整读）`)
    // 上限在 open 完成前就被越过时目标文件可能都没建出来（destroy 早于 open 落地）⇒ ENOENT 等价于 0 字节
    const overSize = await fs.stat(overPath).then((s) => s.size, (err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err
      return 0
    })
    assert.ok(overSize <= 8 * CHUNK, `拒绝时落盘量 ${String(overSize)} 不得越过上限`)
  } finally {
    // Windows: 被 destroy 的写流可能还在关句柄（ENOTEMPTY/EPERM）⇒ 交给 rm 重试，别让清理把用例判红
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
});
