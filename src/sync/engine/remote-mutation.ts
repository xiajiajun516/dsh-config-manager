/**
 * `RemoteMutationSet` 的运行时实现（T5 / R-8 / S-07）。
 *
 * 唯一职责：从本轮的 `landed` 记录 + 执行前观测到的远端清单 + 本机基线，**纯函数**推导
 * 远端到底发生了什么变化、要不要提交 manifest / 推进本地基线。不读盘、不写盘、不调用 provider。
 *
 * 判据（§2.7 分类表）：
 * - `manifestRequired` 只由对象变更 / 墓碑推进 / 远端清单不存在时的 bootstrap 决定，
 *   **绝不由 `direction !== 'pull'` 推导**；无变化轮永远不 bootstrap、不提交；
 * - `metadataRequired` 是「分区元数据可能需要补写」的信号（如远端清单缺少该分区摘要），
 *   按 §2.7 的公式它**不**单独触发 manifest 提交（metadata-only 仍需 tombstone/bootstrap 才提交）；
 * - 函数签名与冻结契约 `DeriveRemoteMutationSet` 结构一致（由测试做 type-only 赋值断言）。
 *   本文件不 import `repair-contracts.ts`：它会 type-only import `runtime.ts`，而 runtime
 *   又以值依赖本文件，dependency-cruiser 对 type-only 也会判出环（arch:check）。
 */
import type { ContentHash, ManifestV2, ObjectPath } from '../contracts.ts';
import type { LandedObjectRecord } from '../coordinator/types.ts';

type LocalManifestReason =
  | 'remote-object-changed'
  | 'tombstone-advance'
  | 'section-metadata'
  | 'manifest-bootstrap';

type LocalRemoteObjectMutation =
  | { readonly kind: 'put'; readonly path: ObjectPath; readonly hash: ContentHash }
  | { readonly kind: 'delete'; readonly path: ObjectPath; readonly priorHash: ContentHash | null };

function priorHashOf(
  observed: ManifestV2 | null,
  baseline: ManifestV2 | null,
  path: ObjectPath,
): ContentHash | null {
  return observed?.objects[path]?.hash ?? baseline?.objects[path]?.hash ?? null;
}

function seenBefore(
  observed: ManifestV2 | null,
  baseline: ManifestV2 | null,
  path: ObjectPath,
): boolean {
  return observed?.objects[path] !== undefined || baseline?.objects[path] !== undefined;
}

function tombstoneKnown(
  observed: ManifestV2 | null,
  baseline: ManifestV2 | null,
  path: ObjectPath,
): boolean {
  return observed?.tombstones[path] !== undefined || baseline?.tombstones[path] !== undefined;
}

export const deriveRemoteMutationSet = (input: {
  readonly groupId: string;
  readonly sectionId: import('../../schema/types.ts').SectionId;
  readonly landed: readonly LandedObjectRecord[];
  readonly observed: ManifestV2 | null;
  readonly baseline: ManifestV2 | null;
}) => {
  const { groupId, sectionId, landed, observed, baseline } = input;

  /** 按 path 去重（后者覆盖前者），保持首次插入顺序让结果确定。 */
  const mutations = new Map<ObjectPath, LocalRemoteObjectMutation>();
  const putMutation = (path: ObjectPath, hash: ContentHash): void => {
    mutations.set(path, { kind: 'put', path, hash });
  };
  const deleteMutation = (path: ObjectPath, priorHash: ContentHash | null): void => {
    mutations.set(path, { kind: 'delete', path, priorHash });
  };

  let tombstonesChanged = false;
  let metadataRequired = false;

  for (const record of landed) {
    if (record.action === 'skipped') continue;
    const path = record.path;
    switch (record.action) {
      case 'pushed': {
        const hash = record.remoteHash ?? record.localHash;
        if (hash !== null) putMutation(path, hash);
        // 路径复活：已提交清单/基线里的同名墓碑必须被撤销。
        if (tombstoneKnown(observed, baseline, path)) tombstonesChanged = true;
        break;
      }
      case 'removed-remote': {
        deleteMutation(path, priorHashOf(observed, baseline, path));
        if (seenBefore(observed, baseline, path) && observed?.tombstones[path] === undefined) {
          tombstonesChanged = true;
        }
        break;
      }
      case 'merged': {
        if (record.remoteHash === null) {
          // 聚合删除（merged-delete）：远端对象真的消失时才产生 delete + 墓碑推进。
          if (seenBefore(observed, baseline, path)) {
            deleteMutation(path, priorHashOf(observed, baseline, path));
            if (observed?.tombstones[path] === undefined) tombstonesChanged = true;
          }
          break;
        }
        const observedHash = observed?.objects[path]?.hash;
        // mergedHash == remoteHash（或 pull 保留本机）时远端没有新内容，不得凭空 put。
        if (observedHash !== record.remoteHash) putMutation(path, record.remoteHash);
        if (tombstoneKnown(observed, baseline, path)) tombstonesChanged = true;
        break;
      }
      case 'pulled': {
        // 正常场景 observed 已等于 remoteHash（零远端变更）；仅当远端 manifest 与真实对象已漂移时
        // 记入 putMutation，让可写轮（bidirectional）顺手自愈 manifest，避免收敛后仍见幽灵差异。
        if (
          record.localHash !== null
          && record.remoteHash !== null
          && record.localHash === record.remoteHash
          && observed !== null
          && observed.objects[path]?.hash !== record.remoteHash
        ) {
          putMutation(path, record.remoteHash);
        }
        if (observed?.tombstones[path] !== undefined) tombstonesChanged = true;
        break;
      }
      case 'removed-local':
        // 只动本机：远端对象与清单都不动。
        break;
      case 'in-sync': {
        if (record.localHash !== null && record.remoteHash !== null && record.localHash === record.remoteHash) {
          // 对象已收敛，但执行前观测到的清单可能还没引用这个新内容（例如上一轮对象写成功、
          // 清单 CAS 崩溃/未提交，pending 收口后本轮只报 in-sync）：观测清单与最终远端
          // 内容不一致 ⇒ 必须补交清单，否则远端对象永远成为无清单引用的孤儿（B1/B2）。
          if (observed?.objects[path]?.hash !== record.remoteHash) {
            putMutation(path, record.remoteHash);
          }
          if (observed?.tombstones[path] !== undefined) tombstonesChanged = true;
        } else if (record.localHash === null && record.remoteHash === null) {
          // 双方都不存在（both-null）：曾见过就必须推进墓碑，否则僵尸基线条目清不掉。
          if (seenBefore(observed, baseline, path) && observed?.tombstones[path] === undefined) {
            tombstonesChanged = true;
          }
        }
        break;
      }
      default:
        break;
    }
  }

  const objectMutations = [...mutations.values()];
  const manifestBootstrapNeeded =
    observed === null && (objectMutations.length > 0 || tombstonesChanged);

  // 分区元数据缺口信号：本轮确有收敛记录，但远端清单里没有该分区的摘要。
  // 按 §2.7 公式它不单独让 manifestRequired=true（metadata-only 仍需 tombstone/bootstrap）。
  const hasConverged = landed.some(
    (record) =>
      record.action !== 'skipped'
      && record.localHash !== null
      && record.localHash === record.remoteHash,
  );
  if (observed !== null && hasConverged && observed.sections[sectionId] === undefined) {
    metadataRequired = true;
  }

  const reasons: LocalManifestReason[] = [];
  if (objectMutations.length > 0) reasons.push('remote-object-changed');
  if (tombstonesChanged) reasons.push('tombstone-advance');
  if (metadataRequired) reasons.push('section-metadata');
  if (manifestBootstrapNeeded) reasons.push('manifest-bootstrap');

  const manifestRequired =
    objectMutations.length > 0 || tombstonesChanged || manifestBootstrapNeeded;

  return {
    groupId,
    sectionId,
    objectMutations,
    tombstonesChanged,
    metadataRequired,
    manifestRequired,
    reasons,
    landed: [...landed],
  };
};
