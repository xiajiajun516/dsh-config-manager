/**
 * `createSwrCache` 的护栏：它是两条只读体检唯一的「不重复扫」保证，错一点就是
 * 「缓存住了但永远不更新」或「每次都扫两遍」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSwrCache } from './scan-cache.ts'

/** 可控时钟 + 计数扫描桩 */
function harness(ttlMs = 1_000) {
  let clock = 0
  let runs = 0
  let failNext = false
  const cache = createSwrCache<number>({
    ttlMs,
    now: () => clock,
    run: async () => {
      runs += 1
      if (failNext) {
        failNext = false
        throw new Error('scan failed')
      }
      return runs
    },
  })
  return {
    cache,
    advance: (ms: number) => { clock += ms },
    get runs() { return runs },
    failNext: () => { failNext = true },
  }
}

test('空缓存：第一次 read 等真实扫描，之后 ttl 内不再扫', async () => {
  const h = harness()
  const first = await h.cache.read()
  assert.equal(first.fromCache, false)
  assert.equal(first.value, 1)
  assert.equal(h.runs, 1)

  h.advance(10)
  const second = await h.cache.read()
  assert.equal(second.fromCache, true)
  assert.equal(second.value, 1)
  assert.equal(h.runs, 1, 'ttl 内不得再扫')
})

test('过期但有旧值：立即返回旧值（不等待），并在后台续一轮', async () => {
  const h = harness()
  await h.cache.read()
  h.advance(1_500)

  const stale = await h.cache.read()
  assert.equal(stale.value, 1, '过期读取拿到的必须是旧值')
  assert.equal(stale.refreshing, true, '必须标明后台在续')
  assert.equal(h.runs, 2, '过期读必须排一轮续扫')

  await new Promise((resolve) => { setImmediate(resolve) })
  assert.equal(h.cache.peek(), 2, '后台续扫完成后新值必须落地')
})

test('单飞：并发读共用同一次扫描', async () => {
  const h = harness()
  const [a, b, c] = await Promise.all([h.cache.read(), h.cache.read(), h.cache.read()])
  assert.equal(h.runs, 1, '三路并发只许扫一次')
  assert.deepEqual([a.value, b.value, c.value], [1, 1, 1])
})

test('force 绕过 ttl：即便刚扫过也重算', async () => {
  const h = harness()
  await h.cache.read()
  const forced = await h.cache.force()
  assert.equal(forced, 2)
  assert.equal(h.runs, 2)
})

test('后台续扫失败：旧值仍然可用、不上抛', async () => {
  const errors: unknown[] = []
  let clock = 0
  let runs = 0
  const cache = createSwrCache<string>({
    ttlMs: 100,
    now: () => clock,
    run: async () => {
      runs += 1
      if (runs > 1) throw new Error('boom')
      return 'first'
    },
    onBackgroundError: (error) => { errors.push(error) },
  })
  await cache.read()
  clock += 200
  const stale = await cache.read()
  assert.equal(stale.value, 'first', '续扫失败不得把旧值清掉')
  await new Promise((resolve) => { setImmediate(resolve) })
  assert.equal(errors.length, 1, '失败必须走通知')
  assert.equal(cache.peek(), 'first')
})

test('冷却：冷却期内不重复排后台续扫', async () => {
  const h = harness(100)
  await h.cache.read()
  h.advance(150)
  await h.cache.read() // 排一次续扫
  await new Promise((resolve) => { setImmediate(resolve) })
  const after = h.runs
  // 立刻再过期（重置时间靠 advance，还在冷却窗内）
  await h.cache.read()
  assert.equal(h.runs, after, '冷却窗内不得再排续扫')
})

test('seed / clear：写操作后立刻作废旧值，也能喂新值', async () => {
  const h = harness()
  await h.cache.read()
  h.cache.seed(42)
  assert.equal(h.cache.peek(), 42)
  const read = await h.cache.read()
  assert.equal(read.value, 42)
  assert.equal(h.runs, 1, 'seed 之后 ttl 内不该再扫')

  h.cache.clear()
  assert.equal(h.cache.peek(), null)
  await h.cache.read()
  assert.equal(h.runs, 2)
})
