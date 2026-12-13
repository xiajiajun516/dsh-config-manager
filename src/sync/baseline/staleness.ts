/**
 * issue #178 基线过期判定（**薄转发**，SYNC-BUSY-04）。
 *
 * 实现在 `src/ui/sync-v2/baseline-staleness.ts` —— 浏览器安全、纯函数、零 node 依赖。
 *
 * 为什么必须搬走：客户端 `src/client/sync/use-sync-panel-controller.ts` 值导入了
 * `evaluateBaselineStaleness`，而本文件值导入 `../unlanded.ts` → `./state-writes.ts`
 * → `../../../utils/atomic-write.ts`，整条写盘链被拖进浏览器包（source map 实测 22 个模块）。
 *
 * 保留本文件只为宿主既有 import 不变；新增代码请直接 import `src/ui/sync-v2/baseline-staleness.ts`。
 */
export * from '../../ui/sync-v2/baseline-staleness.ts'
