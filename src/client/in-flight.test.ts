/**
 * in-flight 注册表单测（纯逻辑，不挂 React 渲染）。
 *
 * 覆盖验收要求：
 *  - `beginFlight` 返回的 `end()` 幂等；
 *  - 同 key 并发 begin 用 token 集合：任一 `end()` 不得提前清掉别人；
 *  - `isInFlight` 只在有 token 时为真，key 之间互不干扰；
 *  - `subscribeFlights` 通知进出变化，退订后不再通知；
 *  - 不碰 sessionStorage（刷新即清 = 刷新后不残留假的「仍在跑」）；
 *  - `useFlight` 确实接在 `useSyncExternalStore` 上，`getServerSnapshot` 返回 false；
 *  - 可选载荷：`beginFlight(key, detail)` / `flightDetail` / `useFlightDetail` 的设置、读取、
 *    收尾清空与「同 key 多枚 token 读最近一枚」语义（`market.delete` 的行级 spinner 靠它跨挂载）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { beginFlight, flightDetail, isInFlight, subscribeFlights } from './in-flight.ts'

const SOURCE = readFileSync(new URL('./in-flight.ts', import.meta.url), 'utf8')

/** 每个用例自带 key 隔离：注册表是模块级单例，跨用例只靠 token 自己收尾。 */
test('beginFlight → isInFlight 为真；end() → 为假', () => {
  const key = 'import.plan' as const
  assert.equal(isInFlight(key), false, '初始状态必须是无人在途')
  const end = beginFlight(key)
  assert.equal(isInFlight(key), true)
  end()
  assert.equal(isInFlight(key), false)
})

test('end() 幂等：重复调用不抛错、不改变最终状态', () => {
  const key = 'import.unlock' as const
  const end = beginFlight(key)
  end()
  assert.equal(isInFlight(key), false)
  end()
  end()
  assert.equal(isInFlight(key), false, '重复 end 不得复活或再次通知变化')
})

test('同 key 并发：先开始的 end 不得清掉后开始的 token（token 集合策略）', () => {
  const key = 'import.consult' as const
  const endFirst = beginFlight(key)
  const endSecond = beginFlight(key)

  endFirst()
  assert.equal(isInFlight(key), true, '还有第二个发起方在等，必须仍是在途')

  endFirst()
  assert.equal(isInFlight(key), true, '幂等的第一次 end 重复调用也不得影响第二次')

  endSecond()
  assert.equal(isInFlight(key), false, '最后一个 token 收尾才回落')
})

test('过期的 end 不会清掉后来者的在途态', () => {
  const key = 'home.backup' as const
  const stale = beginFlight(key)
  stale()
  assert.equal(isInFlight(key), false)

  const fresh = beginFlight(key)
  stale() // 上一轮的 end 被误调用（例如旧请求的 finally 迟到）
  assert.equal(isInFlight(key), true, '旧 token 的 end 只能删自己那枚')
  fresh()
  assert.equal(isInFlight(key), false)
})

test('key 之间互不干扰', () => {
  const a = beginFlight('import.plan')
  const b = beginFlight('schedule.backup')
  assert.equal(isInFlight('import.plan'), true)
  assert.equal(isInFlight('schedule.backup'), true)
  assert.equal(isInFlight('import.foreign'), false)
  a()
  assert.equal(isInFlight('import.plan'), false)
  assert.equal(isInFlight('schedule.backup'), true, '另一个 key 不得被牵连')
  b()
  assert.equal(isInFlight('schedule.backup'), false)
})

test('subscribeFlights：进出都通知，退订后不再通知', () => {
  const key = 'import.foreign' as const
  let calls = 0
  const unsubscribe = subscribeFlights(() => { calls += 1 })

  const end = beginFlight(key)
  assert.equal(calls, 1, 'begin 必须通知（重新挂载的组件才知道要显示加载态）')
  end()
  assert.equal(calls, 2, 'end 必须通知（否则按钮停在转圈）')

  unsubscribe()
  const again = beginFlight(key)
  assert.equal(calls, 2, '退订后不得再收通知')
  again()
  assert.equal(calls, 2)
})

test('listener 在通知里同步 begin/end：遍历走快照，不丢 listener、不递归爆栈', () => {
  const key = 'import.plan' as const
  const log: string[] = []
  let reentered = false
  const unsubscribeA = subscribeFlights(() => {
    log.push(`a:${String(isInFlight(key))}`)
    if (reentered || !isInFlight(key)) return
    // 第一个 listener 在通知里又改了状态：遍历必须走快照（复制一份再轮询），
    // 否则迭代期间的增删会让后面的 listener 收到半截状态。
    reentered = true
    const inner = beginFlight(key)
    inner()
  })
  const unsubscribeB = subscribeFlights(() => { log.push(`b:${String(isInFlight(key))}`) })

  const end = beginFlight(key)
  end()
  unsubscribeA()
  unsubscribeB()

  assert.ok(log.includes('b:true'), 'B 在嵌套变更后仍必须收到真通知')
  assert.deepEqual(log.slice(-2), ['a:false', 'b:false'], '收尾一轮两个 listener 都读到假')
})

test('不碰 sessionStorage：模块状态只在内存，刷新即清', () => {
  const bag = new Map<string, string>()
  let touched = 0
  const stub = {
    getItem: (k: string): string | null => { touched += 1; return bag.get(k) ?? null },
    setItem: (k: string, v: string): void => { touched += 1; bag.set(k, v) },
    removeItem: (k: string): void => { touched += 1; bag.delete(k) },
    clear: (): void => { touched += 1; bag.clear() },
    key: (): string | null => { touched += 1; return null },
    get length(): number { touched += 1; return bag.size },
  }
  const holder = globalThis as unknown as { sessionStorage?: unknown }
  const previous = holder.sessionStorage
  holder.sessionStorage = stub
  try {
    const end = beginFlight('schedule.backup')
    void isInFlight('schedule.backup')
    end()
  } finally {
    holder.sessionStorage = previous
  }
  assert.equal(touched, 0, '注册表只活在内存里；落盘会在刷新后留下永远转圈的按钮')
  assert.equal(bag.size, 0)
})

test('useFlight 接在 useSyncExternalStore 上，getServerSnapshot 恒 false', () => {
  assert.match(SOURCE, /export function useFlight\(key: FlightKey\): boolean \{[\s\S]{0,200}?useSyncExternalStore\(/)
  assert.match(SOURCE, /useSyncExternalStore\(\s*subscribeFlights,\s*\(\) => isInFlight\(key\),\s*\(\) => false,?\s*\)/)
  // 注释里会提到「为什么不用 sessionStorage」，所以只禁止**调用**，不禁止提到名字。
  assert.doesNotMatch(SOURCE, /(?:sessionStorage|localStorage)\s*\.\s*(?:getItem|setItem|removeItem|clear|key)\b/,
    '实现里不得调用任何浏览器存储 API')
})

/* --------------------------------------------------- 可选载荷（detail，展示信息） */

test('带载荷：beginFlight(key, detail) 挂上载荷，end() 清空', () => {
  const key = 'market.delete' as const
  assert.equal(flightDetail(key), null, '没人发起时必须返回 null')
  const end = beginFlight(key, 'entry-a')
  assert.equal(flightDetail(key), 'entry-a', '载荷让重挂载的界面知道是哪一行在忙')
  assert.equal(isInFlight(key), true, '载荷不参与在途判定')
  end()
  assert.equal(flightDetail(key), null, '收尾必须把载荷一并清掉，否则 spinner 永远落在那一行')
  assert.equal(isInFlight(key), false)
})

test('同 key 两枚载荷：读最近一枚（后进先出），收尾后回落到仍在途的那一枚', () => {
  const key = 'market.delete' as const
  const endFirst = beginFlight(key, 'entry-a')
  const endSecond = beginFlight(key, 'entry-b')
  assert.equal(flightDetail(key), 'entry-b', '界面只该给最近一次发起点亮行内 spinner')

  endSecond()
  assert.equal(flightDetail(key), 'entry-a', '后来者收尾后，仍在途的那枚重新可见')
  endFirst()
  assert.equal(flightDetail(key), null)
})

test('后一枚不带载荷不覆盖已有载荷（载荷是展示信息，不是第二份真相）', () => {
  const key = 'market.delete' as const
  const withDetail = beginFlight(key, 'entry-a')
  const bare = beginFlight(key)
  assert.equal(flightDetail(key), 'entry-a', '后一枚没带载荷 ⇒ 仍读得到前一枚的 id')
  bare()
  assert.equal(flightDetail(key), 'entry-a')
  withDetail()
  assert.equal(flightDetail(key), null)
})

test('没有载荷 / 没人在途 / 别的 key 一律返回 null', () => {
  assert.equal(flightDetail('home.backup'), null, '没人发起')
  const end = beginFlight('home.backup')
  assert.equal(flightDetail('home.backup'), null, '发起但没带载荷')
  assert.equal(flightDetail('import.plan'), null, 'key 之间互不串载荷')
  end()
  assert.equal(flightDetail('home.backup'), null)
})

test('载荷变化也走同一份订阅（否则重挂载的行内 spinner 不会亮）', () => {
  const key = 'market.delete' as const
  let calls = 0
  const unsubscribe = subscribeFlights(() => { calls += 1 })
  const end = beginFlight(key, 'entry-a')
  assert.equal(calls, 1, 'begin 必须通知')
  end()
  assert.equal(calls, 2, 'end 必须通知')
  unsubscribe()
})

test('useFlightDetail 与 useFlight 同源：useSyncExternalStore + getServerSnapshot 返回 null', () => {
  assert.match(SOURCE,
    /export function useFlightDetail\(key: FlightKey\): string \| null \{[\s\S]{0,200}?useSyncExternalStore\(/)
  assert.match(SOURCE,
    /useSyncExternalStore\(\s*subscribeFlights,\s*\(\) => flightDetail\(key\),\s*\(\) => null,?\s*\)/)
})
