/**
 * `groupId → SyncGroup` 的注册表（运行时与装配点共用）。
 *
 * 为什么单独一个模块：`assemble.ts` 要转出它、`runtime.ts` 要构造它，
 * 留在 `assemble.ts` 里会让 `runtime → assemble → runtime` 成环。
 *
 * 为什么按 groupId 缓存实例：`runSync` 靠 `runKey` 做在飞去重，组实例若每次新建，
 * 「同一组的两轮」会拿到两个互不知情的执行器，暂停/取消作用不到正在跑的那一轮。
 */
import type { ContentHash, ManifestV2, ObjectPath, SyncProvider } from '../contracts.ts'
import { createSyncGroup, type SyncGroup } from '../coordinator/sync-group.ts'
import type { GroupMode } from '../coordinator/types.ts'
import type { StoredConflictRecord } from '../state/conflict-store.ts'
import {
  createSectionExecutor,
  type LocalObjectChangeEvent,
  type LocalSectionSource,
  type SectionProgressEvent,
} from './executor.ts'

export interface SyncV2GroupsOptions {
  readonly providers: readonly SyncProvider[]
  readonly local: LocalSectionSource
  /** 缺省 `independent`：本机 → 每个通道各推一份，互不等待。 */
  readonly mode?: GroupMode
  /** 对象键前缀（相对 provider 的对象根），缺省空串。 */
  readonly objectsPrefix?: string
  /** 读取当前同步组的基线清单（用于三方合并与删除传播）。 */
  readonly getBaseline?: (groupId: string) => Promise<ManifestV2 | null>
  /** 读取祖先字节（双方均改时供内容级三方合并）。 */
  readonly readBaseBytes?: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>
  /** 本机变更回调（写撤销账本）。 */
  readonly onLocalChange?: (event: LocalObjectChangeEvent) => Promise<void>
  /** 对象级冲突持久化回调。 */
  readonly onConflict?: (record: StoredConflictRecord) => Promise<void>
  /** 路径收敛回调（清除旧冲突）。 */
  readonly onPathConverged?: (path: ObjectPath) => Promise<void>
  /** 逐对象进度（由运行时把它接到「当前任务」上；见 `runtime.ts` 的 attachProgress）。 */
  readonly onProgress?: (event: SectionProgressEvent) => void
}

export function makeSyncV2Groups(options: SyncV2GroupsOptions): (groupId: string) => SyncGroup | undefined {
  const executor = createSectionExecutor({
    providers: options.providers,
    local: options.local,
    ...(options.objectsPrefix === undefined ? {} : { objectsPrefix: options.objectsPrefix }),
    ...(options.getBaseline === undefined ? {} : { getBaseline: options.getBaseline }),
    ...(options.readBaseBytes === undefined ? {} : { readBaseBytes: options.readBaseBytes }),
    ...(options.onLocalChange === undefined ? {} : { onLocalChange: options.onLocalChange }),
    ...(options.onConflict === undefined ? {} : { onConflict: options.onConflict }),
    ...(options.onPathConverged === undefined ? {} : { onPathConverged: options.onPathConverged }),
    ...(options.onProgress === undefined ? {} : { onProgress: options.onProgress }),
  })
  const groups = new Map<string, SyncGroup>()
  return (groupId: string): SyncGroup => {
    const existing = groups.get(groupId)
    if (existing !== undefined) return existing
    const group = createSyncGroup({
      groupId,
      mode: options.mode ?? 'independent',
      providers: options.providers,
      executor,
    })
    groups.set(groupId, group)
    return group
  }
}
