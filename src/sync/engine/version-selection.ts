/**
 * 「所选版本」的归属证据（D5-B）：读一份版本的清单并校验待恢复对象属于它。
 *
 * 只接受 Sync v2 版本 ID（v1 快照已从「从某一版恢复对象」移除）：
 * - `v2git:<sha>` → 该提交的 ManifestV2 投影；
 * - `v2hist:<file>` → 历史归档清单（包装或旧格式）投影。
 *
 * 读不出 / 形状非法一律按失败码返回，绝不退化成空清单。
 */
import type { ContentHash, ObjectPath } from '../contracts.ts'
import type { SnapshotObjectsRead } from './snapshot-objects.ts'
import {
  isRemoteV2VersionId,
  readHostRemoteV2VersionObjects,
} from '../timeline/remote-timeline.ts'
import type { HostCredentialPort } from './host-diff.ts'

export type VersionSelectionSource = 'git' | 'archive'

export type VersionSelectionRead =
  | {
      readonly kind: 'ok'
      readonly snapshotId: string
      readonly source: VersionSelectionSource
      readonly objects: ReadonlyMap<ObjectPath, ContentHash>
    }
  | { readonly kind: 'error'; readonly code: string; readonly detail?: string }

export interface SelectionItem {
  readonly path: ObjectPath
  readonly hash: ContentHash
}

export async function readVersionSelection(options: {
  readonly syncDir: string
  readonly snapshotsDir?: string
  readonly credentials?: HostCredentialPort
  readonly snapshotId: string
}): Promise<VersionSelectionRead> {
  if (!isRemoteV2VersionId(options.snapshotId)) {
    return { kind: 'error', code: 'snapshot-id-invalid', detail: 'v1-local-snapshot-removed' }
  }
  const read: SnapshotObjectsRead = await readHostRemoteV2VersionObjects({
    syncDir: options.syncDir,
    credentials: options.credentials ?? { resolve: async () => undefined },
    snapshotId: options.snapshotId,
  })
  if (read.kind !== 'ok') {
    return read.detail === undefined
      ? { kind: 'error', code: read.code }
      : { kind: 'error', code: read.code, detail: read.detail }
  }
  const objects = new Map<ObjectPath, ContentHash>()
  for (const object of read.data.objects) objects.set(object.path, object.hash)
  return {
    kind: 'ok',
    snapshotId: options.snapshotId,
    source: options.snapshotId.startsWith('v2hist:') ? 'archive' : 'git',
    objects,
  }
}

/** 全部条目都在所选版本清单里且 hash 一致才算通过；返回第一个不匹配的路径。 */
export function firstUnmatchedSelectionItem(
  selection: Extract<VersionSelectionRead, { kind: 'ok' }>,
  items: readonly SelectionItem[],
): ObjectPath | null {
  for (const item of items) {
    if (selection.objects.get(item.path) !== item.hash) return item.path
  }
  return null
}
