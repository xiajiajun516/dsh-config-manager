/**
 * 「这一轮同步是谁触发的」——扫描作用域要靠它区分手动 / 自动档。
 *
 * 为什么需要一条环境通道（而不是把 trigger 一路当参数传）：触发档由**队列里的任务**决定
 * （`task.payload.trigger`），而扫描发生在很深的调用链里（diff → host-diff → scanLocal → scope），
 * 中间每一层都不该为了一个只读档位改签名。`AsyncLocalStorage` 让「这条任务在执行」这件事
 * 跟着异步调用走，不会串到并发的另一条任务上。
 *
 * 语义（与注册表一致）：
 *  - `manual` = 用户显式点的手动同步 → 可选分区（含 pluginData）可以带；
 *  - 其它一切来源（timer / startup / remote-change / watch …）= **自动档** → 只放行
 *    `syncOptIn === 'auto'` 的可选分区，pluginData / sessions / workspaces 一律剥掉。
 *
 * 缺省是 `manual`：没有环境上下文时（直接调 scan 的测试、单次预览）不该被当成自动同步，
 * 否则「用户手动勾了插件数据却什么都没带」会变成一个查不出来的静默缺陷。
 */
import { AsyncLocalStorage } from 'node:async_hooks'

import type { TriggerSource } from '../coordinator/types.ts'

/** 扫描侧只认两档：手动 / 自动（触发来源的细分只影响文案，不影响放行面）。 */
export type ScanTriggerMode = 'manual' | 'auto'

const store = new AsyncLocalStorage<ScanTriggerMode>()

/** 触发来源 → 扫描档位（**唯一**映射处；`manual` 之外一律自动档）。 */
export function scanTriggerOf(source: TriggerSource | null | undefined): ScanTriggerMode {
  return source === 'manual' ? 'manual' : 'auto'
}

/** 当前异步上下文里的档位；没有上下文 = 手动（见文件头的理由）。 */
export function currentScanTrigger(): ScanTriggerMode {
  return store.getStore() ?? 'manual'
}

/** 在给定档位下执行（同步回调；异步请用 `withScanTriggerAsync`）。 */
export function withScanTrigger<T>(mode: ScanTriggerMode, run: () => T): T {
  return store.run(mode, run)
}

/** 同上，异步版本（`runPending` 那条路径用这个）。 */
export async function withScanTriggerAsync<T>(mode: ScanTriggerMode, run: () => Promise<T>): Promise<T> {
  return await store.run(mode, run)
}
