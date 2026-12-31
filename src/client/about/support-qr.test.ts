/**
 * 支持作者素材守卫：README 整卡与关于页裁码必须存在、是 PNG，且尺寸 / 体积在约定上限内。
 *
 * 为什么需要：两张图由原始赞赏码确定性派生，体积决定 README 加载成本与客户端 bundle 增量；
 * 换图后若忘了控制尺寸，体积会无声增长，所以用测试钉住上限。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function pngInfo(path: string): { width: number; height: number; bytes: number } {
  const buf = readFileSync(path)
  assert.ok(buf.subarray(0, 8).equals(PNG_SIGNATURE), `${path} 必须是 PNG`)
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length }
}

test('支持作者素材：README 整卡为 600×600 PNG 且 ≤120 KB', () => {
  const info = pngInfo('assets/wechat-tip-card.png')
  assert.equal(info.width, 600)
  assert.equal(info.height, 600)
  assert.ok(info.bytes <= 120 * 1024, `整卡过大：${info.bytes} B`)
})

test('支持作者素材：关于页裁码为 420×420 PNG 且 ≤60 KB', () => {
  const info = pngInfo('src/client/about/assets/wechat-tip-qr.png')
  assert.equal(info.width, 420)
  assert.equal(info.height, 420)
  assert.ok(info.bytes <= 60 * 1024, `裁码过大：${info.bytes} B`)
})
