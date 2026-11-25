/**
 * ADV-2 接线守卫（源码级）：导出路由的 finally 必须「等后台落地再删」，不能回到立刻 `fs.rm`。
 *
 * 为什么用源码级断言：宿主导出端点由 `src/index.ts` 组合根内的 `endpoint()` 内联定义，
 * 没有运行时 harness（`tests/host/export-item-selection.test.ts` 等同目录守卫也是这个做法）。
 * 机制本身（时序 + 删除 + 2 s 兜底）由 `tests/route/plaintext-zip-timeout-cleanup.test.ts` 真跑覆盖。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..', '..')
const source = fs.readFileSync(path.join(root, 'src/index.ts'), 'utf8')

/** 取导出执行端点之后的一段源码（路由块很长，取足以覆盖 handler 的窗口）。 */
function exportBlock(): string {
  const start = source.indexOf('path: API.export,')
  assert.ok(start > 0, '未找到导出执行路由')
  return source.slice(start, start + 9000)
}

test('ADV-2 接线：export promise 提到变量、withTimeout 用它、finally 走 settleThenRemove', () => {
  const block = exportBlock()
  assert.match(block, /const exportPromise = exporter\.export\(\{/u, '导出 promise 必须提成变量')
  assert.match(block, /exportDone = exportPromise/u, 'finally 需要拿到同一个 promise')
  // 超时文案的分钟数由常量现算（2026-11 上限 5 → 15 分钟后文案不能写死，见 tests/route-timeout-parity.test.ts）
  assert.match(
    block,
    /withTimeout\(exportPromise, ROUTE_TIMEOUT_MS, msg\('host\.exportTimeout', \{ minutes: Math\.round\(ROUTE_TIMEOUT_MS \/ 60_000\) \}\)\)/u,
  )
  assert.match(block, /await settleThenRemove\(exportDone, plainZipPath\)/u)
  assert.doesNotMatch(block, /fs\.rm\(plainZipPath/u, '不许回到「超时立刻删」的旧写法')
})

test('ADV-2 接线：settleThenRemove 仍在 route-support 里导出（组合根据此 import）', () => {
  assert.match(source, /import \{[^}]*settleThenRemove[^}]*\} from '\.\/routes\/route-support\.ts'/u)
  const support = fs.readFileSync(path.join(root, 'src/routes/route-support.ts'), 'utf8')
  assert.match(support, /export async function settleThenRemove\(pending: Promise<unknown>, filePath: string, graceMs = 2000\)/u)
})
