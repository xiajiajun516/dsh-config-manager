/**
 * 一键同步的**入场分派**判据（纯函数，node:test 覆盖）。
 *
 * 2026-11-30 起「从远端合并到本机」只有一条路径：`SyncConfirmView` 的分步向导
 * （逐项确认 → 确认 → 执行 → 完成）。原先与之并存的 `MergeModal` + `MergePreviewView`
 * （分区级独立预览 + 叶级 diff 的裁决弹窗）按用户决定一并删除，本文件因此只剩
 * 编排层真正用得到的两件事：
 *
 *   - `hasMergeBaseline`：有没有共同基准（`sync-entry.ts` 用它决定能不能走三方分派）；
 *   - `decideSyncEntry`：这次点「一键同步」该走哪条路（同处用它分派）。
 *
 * 被删掉的那批（分区行投影、裁决草稿、批量语义、结果归一化）都只服务那两个组件，
 * 留在这里就是没有调用方的死码 —— 需要那套更细的裁决时，从 git 历史取回即可
 * （`git log --diff-filter=D -- src/client/sync/MergePreviewView.tsx`）。
 *
 * 本文件只依赖类型：既能直接在 node:test 里跑，也不会把宿主 node 模块带进浏览器 bundle。
 */
import type { MergePreviewResponse } from '../api/sync-api.ts'

/** 分区级合并决策（与 `src/sync/merge.ts` 的 `MergeDecision` + `'conflict'` 同口径）。 */
export type MergeDecision = 'useRemote' | 'keepLocal' | 'merge' | 'skip' | 'conflict'

/**
 * 未知/非法决策一律归 `'conflict'`（fail-closed）：宁可让用户看一眼，
 * 也不静默当成 `skip`（会漏同步）或 `useRemote`（会覆盖本机）。
 */
export function normalizeDecision(value: unknown): MergeDecision {
  if (value === 'useRemote' || value === 'keepLocal' || value === 'merge' || value === 'skip' || value === 'conflict') return value
  return 'conflict'
}

/**
 * 是否可按「有基线」走三方裁决：**只有 boolean true 算**（缺省 undefined / 旧宿主 / 非法值一律 false）。
 * 单一判据来源 —— `decideSyncEntry` 与 `sync-entry` 的编排共用它，避免两处判据漂移。
 */
export function hasMergeBaseline(value: unknown): boolean {
  return value === true
}

/**
 * 一键同步入口分派（方案 A）。**纯函数、无副作用**，判据冻结：
 *   - `hasBaseline` 非 `true`（未知 / 缺省 / 旧宿主）→ `'fallback'`；
 *   - 预览缺失 / `ok !== true` → `'fallback'`（绝不挡住老路径）；
 *   - 无分区，或**全部分区 `decision === 'skip'`** → `'upToDate'`（远端与本地一致，不必同步）；
 *   - 其余 → `'merge'`（进差异确认向导；调用方复用已取到的 preview，绝不二次请求）。
 */
export function decideSyncEntry(
  hasBaseline: unknown,
  preview: Pick<MergePreviewResponse, 'ok' | 'sections'> | null | undefined,
): 'fallback' | 'merge' | 'upToDate' {
  if (!hasMergeBaseline(hasBaseline)) return 'fallback'
  if (preview === null || preview === undefined || preview.ok !== true) return 'fallback'
  const sections = preview.sections ?? []
  if (sections.length === 0) return 'upToDate'
  return sections.every((s) => normalizeDecision(s.decision) === 'skip') ? 'upToDate' : 'merge'
}
