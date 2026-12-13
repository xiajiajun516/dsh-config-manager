/**
 * 未落地清单的**纯形状**层（SYNC-BUSY-04）。
 *
 * 为什么单独成文件：`src/sync/unlanded.ts` 值导入 `state-writes.ts`（→ `atomic-write.ts`），
 * 而判定层 `src/sync/baseline/staleness.ts` 只需要「把一份清单归一化」这一件事。
 * 让它经 `unlanded.ts` 取值，就把整条写盘链拖进了**浏览器包**（客户端要调 staleness 的判定）。
 *
 * 本文件**零运行时依赖**：不 import `fs` / `state-writes` / `atomic-write`，只有一条 `import type`。
 * 它是 `sync` 层内部的纯工具，不是 `src/ui/`（实现层禁止依赖 ui，见架构门 `impl-layers-no-ui-no-react`）。
 */
import type { SectionId } from '../../schema/types.ts'

/**
 * 归一化 unlanded 清单：只留非空字符串、去重、排序。
 *
 * 排序不是为了好看：state 文件是人工可读的（真机排障直接看 sync-state.json），
 * 且测试与台账要靠稳定顺序比对。形状不符（损坏/被篡改）一律当空集 —— 诊断字段绝不抛错。
 *
 * 单一真相在此：`unlanded.ts` 从这里 re-export，判定层直接 import 本文件。
 */
export function normalizeUnlandedSections(raw: unknown): SectionId[] {
  if (!Array.isArray(raw)) return []
  const out = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string' || item === '') continue
    out.add(item)
  }
  return [...out].sort() as SectionId[]
}
