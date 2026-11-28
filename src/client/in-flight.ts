/**
 * 跨挂载在途态（in-flight）注册表。
 *
 * ## 为什么需要它
 *
 * 设置页的每个页面由 `ConfigManagerSection` 以 `key={panel}` 挂载，切页 = 卸载整棵页面、
 * 切回来 = 全新挂载。于是「点了下一步，正在规划」这种**请求还在宿主侧跑**的状态，只要
 * 存进组件 `useState` 就会随卸载消失：用户切回来看到的是「还没点」，再点一次就是重复请求。
 *
 * ## 为什么不是 sessionStorage
 *
 * 这里只登记「本 JS 上下文里还有人在等」这一件事，不是可恢复的领域状态：
 *  - 刷新后宿主侧的请求仍在，但**没有可重连的任务句柄**（这些请求是同步调用的 fetch），
 *    把 `true` 存进 sessionStorage 只会在刷新后留下一个永远转圈的按钮；
 *  - 真正的可恢复状态（导入/导出的 run、导演示 wizard）归 `run-store.ts`，那里才持久化。
 * 所以本模块**只活在内存里**：跨挂载保留，刷新即清 —— 与「刷新即清」的语义正好一致。
 *
 * ## 并发策略：token 集合，而不是布尔或计数
 *
 * 同一个 key 可能有两个互不相识的发起方（典型：同一次导入里「规划」被两处触发，或用户在
 * 两个子页各拉起一次解锁）。策略是 **token 集合**：
 *  - `beginFlight(key, detail?)` 生成一枚新 token 放进该 key 的集合，返回的 `end()` 只删自己那枚，
 *    且 `end()` **幂等**（重复调用、在别人开始后再调用，都不会动别人的 token）；
 *  - `isInFlight(key)` 为真 ⇔ 集合非空 —— 因此「任一 end 提前清掉别人」在结构上不可能发生；
 *  - 集合清空即删除该 key，注册表不会随 key 数量无限增长（key 是有限字面量联合类型，
 *    写错的 key 由类型检查拦住）。
 *
 * ## 可选的载荷（detail）
 *
 * 有些 key 只有一个在途请求，但界面还要知道**是哪一个对象**在跑（典型：市场「我的配置」
 * 删除 —— 卸载时只知道「有删除在跑」不够，行级 spinner 必须落回同一条目）。`beginFlight`
 * 因此接受一个可选的字符串载荷，随 token 一起登记；`flightDetail(key)` 返回该 key 下
 * **最近一枚带载荷的在途 token** 的载荷（无人在途或都没带载荷时为 `null`）。
 * 语义是「后进先出」：最新那枚结束后回落到更早一枚的载荷 —— 单一载荷的调用方（现有全部
 * 调用点）永远只看得到自己那一枚。载荷只用于**展示**，防重入一律读 `isInFlight`。
 */
import { useSyncExternalStore } from 'react'

/**
 * 需要跨挂载保留的在途态。只列**宿主写操作或长请求、且离页后仍在跑**的那几个：
 * 判定线与逐项审计见 `docs/plans/2026-11-28-loading-audit.md`。
 */
export type FlightKey =
  | 'import.plan'
  | 'import.unlock'
  | 'import.consult'
  | 'import.foreign'
  | 'home.backup'
  | 'schedule.backup'
  /** 市场「我的配置」删除（`/me/delete`；宿主写）—— 载荷 = 正在删除的条目 id */
  | 'market.delete'

/**
 * key → 该 key 当前所有在途 token（Map 的插入序 = 开始顺序，`flightDetail` 靠它取"最近"）；
 * 载荷为 `string | null`（未带载荷的 token 记 `null`）。集合空即删除自身
 * （`isInFlight` 只认非空集合）。
 */
const flights = new Map<FlightKey, Map<symbol, string | null>>()
const listeners = new Set<() => void>()

const emit = (): void => {
  // 复制一份再遍历：listener 里可能同步 begin/end（例如用它在 effect 里收敛），
  // 直接遍历会被迭代期间的增删打乱。
  for (const listener of [...listeners]) listener()
}

/**
 * 标记某个 key 进入在途态，返回**幂等**的 `end()`。
 * 调用方必须在 `finally` 里调它：异常路径漏掉 = 按钮永远转圈。
 *
 * `detail` 是可选展示载荷（见文件头「可选的载荷」）：只在同一 key 需要区分"哪一个对象"时给，
 * 防重入不要读它，一律用 `isInFlight`。
 */
export function beginFlight(key: FlightKey, detail?: string): () => void {
  const token = Symbol(key)
  const live = flights.get(key)
  if (live === undefined) flights.set(key, new Map([[token, detail ?? null]]))
  else live.set(token, detail ?? null)
  emit()
  let ended = false
  return () => {
    if (ended) return
    ended = true
    const current = flights.get(key)
    if (current === undefined) return
    current.delete(token)
    if (current.size === 0) flights.delete(key)
    emit()
  }
}

/** 该 key 此刻是否还有人在等。同步读，可在事件处理里当防重入用。 */
export function isInFlight(key: FlightKey): boolean {
  const live = flights.get(key)
  return live !== undefined && live.size > 0
}

/**
 * 该 key 下**最近一枚带载荷的在途 token** 的载荷；无人在途（或都没带载荷）为 `null`。
 *
 * 后进先出：最新那枚结束后回落到更早一枚的载荷。只用于展示，不参与防重入判定。
 */
export function flightDetail(key: FlightKey): string | null {
  const live = flights.get(key)
  if (live === undefined) return null
  // Map 迭代顺序 = 插入顺序：后写入的覆盖前者，最终留下"最近一个非空载荷"。
  let detail: string | null = null
  for (const value of live.values()) {
    if (value !== null) detail = value
  }
  return detail
}

/** 订阅任意 key 的进出变化（`useFlight` 的订阅源；也供非 React 调用方使用）。 */
export function subscribeFlights(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 组件侧读取：切页后重新挂载也能看到仍在跑的那个 key。
 *
 * `getServerSnapshot` 恒 `false`：服务端渲染没有「客户端在途请求」这回事，真值会在水合后
 * 由 `getSnapshot` 补上；返回 `true` 反而会让首屏渲染出一个不存在的加载态。
 */
export function useFlight(key: FlightKey): boolean {
  return useSyncExternalStore(
    subscribeFlights,
    () => isInFlight(key),
    () => false,
  )
}

/**
 * 组件侧读取载荷（`flightDetail` 的订阅版）：切页重挂载后仍能看到"是哪一项在跑"。
 *
 * 与 `useFlight` 同源、同一种订阅语义：React 在卸载时自动退订，且 `getServerSnapshot`
 * 恒 `null`（服务端没有客户端在途请求，返回旧载荷会画出不存在的行级 spinner）。
 */
export function useFlightDetail(key: FlightKey): string | null {
  return useSyncExternalStore(
    subscribeFlights,
    () => flightDetail(key),
    () => null,
  )
}
