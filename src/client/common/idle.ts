/**
 * 把「不挡画面」的只读请求挪出首屏那一拍。
 *
 * 为什么需要：浏览器对同一源只开 6 条 HTTP/1.1 连接，而配置管理器挂载时会一口气发 9 个只读请求
 * （首屏 3 个 + 同步状态 + 最近活动 + Star 引导 + 更新说明 + 运行中心 + 恢复状态）。超出的会排队，
 * 于是「本来就该先到的」首屏数据被自己的次要请求挤在后面。星标引导、更新说明这两个弹窗判定只是
 * 「进页面后顺手问一句」，晚 200~800 ms 没有任何区别 —— 让它们排在首屏之后发。
 *
 * 实现：`requestIdleCallback` 优先（浏览器空闲时），没有就退回 `setTimeout`（旧环境 / 测试）。
 * 不使用 `requestAnimationFrame`：它在后台标签页会被完全暂停，弹窗判定就永远不发生了。
 */
export interface IdleOptions {
  /** 兜底上限（ms）：浏览器一直繁忙也必须在这个时间内发出去 */
  timeoutMs?: number
  /** 没有 `requestIdleCallback` 时的固定延迟（ms） */
  fallbackDelayMs?: number
}

/** 在空闲时执行一次任务（只执行一次，不重试）。 */
export function runWhenIdle(task: () => void, options: IdleOptions = {}): void {
  const timeoutMs = options.timeoutMs ?? 800
  const fallbackDelayMs = options.fallbackDelayMs ?? 200
  const ric = (globalThis as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
  }).requestIdleCallback
  if (typeof ric === 'function') {
    ric(() => { task() }, { timeout: timeoutMs })
    return
  }
  setTimeout(() => { task() }, fallbackDelayMs)
}
