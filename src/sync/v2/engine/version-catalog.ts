/**
 * VersionCatalog（T2）：`(path, hash)` 版本归属的**只读证据视图**（不新建持久化索引）。
 *
 * 四类证据源：
 * - `local-snapshot`：本机已提交快照（经 `local-readers` 的同一套 `(path, hash)` 匹配）；
 * - `committed-ledger`：带 `.done` 的账本事务记录中 `path` 与 `beforeHash/afterHash`；
 * - `baseline-manifest`：`<syncDir>/v2/baseline/<group>.json` 的 `objects[path].hash`；
 * - `remote-commit-tree`：固定 pin 的远端提交树（由 T1 提供，测试/装配注入 pin 树事实）。
 *
 * 三态结论：找到任一证据 → `proven`；所有可用证据源完整读完且未找到 → `absent`；
 * 任一证据源读不出且无 `proven` → `undetermined`。**读不出绝不折成 absent**。
 * `remote-commit-tree` 在真实固定 pin 源接入前由装配处显式注入 unavailable 源；
 * 即使调用方漏传，本模块也默认按显式 unavailable 计入（绝不静默跳过等同 absent）。
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import type { SectionId } from '../../../schema/types.ts';
import type { ContentHash, ObjectPath } from '../contracts.ts';
import type {
  VersionCatalog,
  VersionEvidence,
  VersionResolution,
} from '../repair-contracts.ts';
import { BASELINE_DIR, createBaselineStore, parseBaselineManifest, type BaselineStore } from './baseline-store.ts';
import { createSyncV2Ledger, type SyncV2Ledger } from '../state/ledger.ts';
import { createSyncV2LocalReaders, type SyncV2LocalReaders } from './local-readers.ts';
import { resolveObjectPath } from './object-path-resolver.ts';
import { ABSOLUTE_OBJECT_PREFIX } from './absolute-area-authority.ts';

const HASH_SHAPE = /^sha256:[0-9a-f]{64}$/;

export interface PinnedRemoteCommitTreeSource {
  readonly sourceId: string;
  readTree(): Promise<
    | {
        readonly kind: 'ok';
        readonly entries: readonly { readonly path: ObjectPath; readonly hash: ContentHash }[];
      }
    | { readonly kind: 'missing' }
    | { readonly kind: 'unavailable'; readonly reason: string }
  >;
}

export const UNWIRED_REMOTE_COMMIT_TREE_SOURCE_ID = 'remote-commit-tree';
export const UNWIRED_REMOTE_COMMIT_TREE_REASON = 'remote-commit-tree fixed-pin source not wired';

/**
 * 真实固定 pin 源接入前的显式 unavailable 源：读到它即把该源计为 undetermined，
 * 而不是把「未接入」当作「确认没有这一版」。
 */
export function createUnavailableRemoteCommitTreeSource(
  sourceId: string = UNWIRED_REMOTE_COMMIT_TREE_SOURCE_ID,
  reason: string = UNWIRED_REMOTE_COMMIT_TREE_REASON,
): PinnedRemoteCommitTreeSource {
  return {
    sourceId,
    readTree: async () => ({ kind: 'unavailable', reason }),
  };
}

export interface VersionCatalogOptions {
  readonly syncDir: string;
  readonly readers?: SyncV2LocalReaders;
  readonly ledger?: SyncV2Ledger;
  readonly baselineStore?: Pick<BaselineStore, 'read'>;
  readonly remoteCommitTree?: PinnedRemoteCommitTreeSource;
}

export interface VersionCatalogWithCache extends VersionCatalog {
  clearCache(): void;
}

interface EvidenceAccumulator {
  readonly evidence: VersionEvidence[];
  readonly undeterminedSources: string[];
  readonly undeterminedReasons: string[];
}

function addEvidence(
  accumulator: EvidenceAccumulator,
  kind: VersionEvidence['kind'],
  sourceId: string,
  sectionId: SectionId,
): void {
  const duplicate = accumulator.evidence.some(
    (entry) => entry.kind === kind && entry.sourceId === sourceId && entry.sectionId === sectionId,
  );
  if (!duplicate) accumulator.evidence.push({ kind, sourceId, sectionId });
}

function addUndetermined(accumulator: EvidenceAccumulator, sourceId: string, reason: string): void {
  if (!accumulator.undeterminedSources.includes(sourceId)) accumulator.undeterminedSources.push(sourceId);
  accumulator.undeterminedReasons.push(`${sourceId}: ${reason}`);
}

function isENOENT(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

function errorReason(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code !== '') return code;
  }
  return error instanceof Error ? error.message : String(error);
}

export function createSyncV2VersionCatalog(options: VersionCatalogOptions): VersionCatalogWithCache {
  const readers = options.readers ?? createSyncV2LocalReaders({ syncDir: options.syncDir });
  const ledger = options.ledger ?? createSyncV2Ledger({ syncDir: options.syncDir });
  const baselineStore = options.baselineStore ?? createBaselineStore({ syncDir: options.syncDir });
  const baselineDir = join(options.syncDir, 'v2', BASELINE_DIR);
  const remoteSource = options.remoteCommitTree ?? createUnavailableRemoteCommitTreeSource();
  const cache = new Map<string, Promise<VersionResolution>>();
  let remoteTreeMemo: Promise<Awaited<ReturnType<PinnedRemoteCommitTreeSource['readTree']>>> | null = null;

  const proven = (
    path: ObjectPath,
    hash: ContentHash,
    sectionId: SectionId,
    accumulator: EvidenceAccumulator,
  ): VersionResolution => ({
    kind: 'proven',
    path,
    hash,
    sectionId,
    evidence: [...accumulator.evidence],
  });

  const collectLocalSnapshot = async (
    path: ObjectPath,
    hash: ContentHash,
    sectionId: SectionId,
    accumulator: EvidenceAccumulator,
  ): Promise<void> => {
    try {
      const result = await readers.resolveVersionEvidence(path, hash);
      if (result.kind === 'proven') {
        addEvidence(accumulator, 'local-snapshot', result.sourceId, sectionId);
        return;
      }
      if (result.kind === 'undetermined') {
        addUndetermined(accumulator, 'local-snapshot', result.reason);
      }
    } catch (error) {
      addUndetermined(accumulator, 'local-snapshot', errorReason(error));
    }
  };

  const collectCommittedLedger = async (
    path: ObjectPath,
    hash: ContentHash,
    sectionId: SectionId,
    accumulator: EvidenceAccumulator,
  ): Promise<void> => {
    let txIds: readonly string[];
    try {
      txIds = await ledger.listCommittedTxIds();
    } catch (error) {
      addUndetermined(accumulator, 'committed-ledger', errorReason(error));
      return;
    }
    for (const txId of txIds) {
      let records: readonly import('../contracts.ts').ChangeRecord[] | null;
      try {
        records = await ledger.readRecords(txId);
      } catch (error) {
        addUndetermined(accumulator, `committed-ledger:${txId}`, errorReason(error));
        continue;
      }
      if (records === null) continue;
      for (const record of records) {
        if (record.path !== path) continue;
        if (record.beforeHash === hash || record.afterHash === hash) {
          addEvidence(accumulator, 'committed-ledger', txId, sectionId);
          break;
        }
      }
    }
  };

  const collectBaselineManifest = async (
    path: ObjectPath,
    hash: ContentHash,
    sectionId: SectionId,
    accumulator: EvidenceAccumulator,
  ): Promise<void> => {
    let names: string[];
    try {
      names = await readdir(baselineDir);
    } catch (error) {
      if (isENOENT(error)) return;
      addUndetermined(accumulator, 'baseline-manifest', errorReason(error));
      return;
    }
    names.sort();
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const groupId = name.slice(0, -'.json'.length);
      let manifest: import('../contracts.ts').ManifestV2 | null;
      try {
        // origin 文件 `<group>.<originHash>.json` 是 v2 基线；旧文件走注入的 baselineStore（兼容测试替身）。
        manifest = /^.+?\.[0-9a-f]{32}$/.test(groupId)
          ? parseBaselineManifest(await readFile(join(baselineDir, name), 'utf8'), name)
          : await baselineStore.read(groupId);
      } catch (error) {
        addUndetermined(accumulator, `baseline-manifest:${name}`, errorReason(error));
        continue;
      }
      if (manifest === null) continue;
      const entry = manifest.objects[path];
      if (entry !== undefined && entry.hash === hash) {
        addEvidence(accumulator, 'baseline-manifest', name, sectionId);
      }
    }
  };

  const collectRemoteCommitTree = async (
    path: ObjectPath,
    hash: ContentHash,
    sectionId: SectionId,
    accumulator: EvidenceAccumulator,
  ): Promise<void> => {
    const source = remoteSource;
    try {
      // 同一操作（clearCache 之间）内只列一次固定 pin 树：批量恢复多项时不得每项重读全树。
      remoteTreeMemo ??= source.readTree();
      const tree = await remoteTreeMemo;
      if (tree.kind === 'unavailable') {
        addUndetermined(accumulator, source.sourceId, tree.reason);
        return;
      }
      if (tree.kind === 'missing') return;
      for (const entry of tree.entries) {
        if (entry.path === path && entry.hash === hash) {
          addEvidence(accumulator, 'remote-commit-tree', source.sourceId, sectionId);
          break;
        }
      }
    } catch (error) {
      addUndetermined(accumulator, source.sourceId, errorReason(error));
    }
  };

  const resolveUncached = async (path: ObjectPath, hash: ContentHash): Promise<VersionResolution> => {
    if (!HASH_SHAPE.test(hash)) {
      return {
        kind: 'undetermined',
        reason: `invalid content hash: ${String(hash)}`,
        undeterminedSources: ['input'],
      };
    }
    const isAbsoluteObject = path.startsWith(ABSOLUTE_OBJECT_PREFIX);
    const resolved = isAbsoluteObject
      ? ({ ok: true as const, sectionId: 'customData' as const })
      : resolveObjectPath(path);
    if (!resolved.ok) {
      return {
        kind: 'undetermined',
        reason: `invalid object path: ${resolved.reason}`,
        undeterminedSources: ['object-path'],
      };
    }
    const sectionId = resolved.sectionId;
    const accumulator: EvidenceAccumulator = {
      evidence: [],
      undeterminedSources: [],
      undeterminedReasons: [],
    };
    await collectLocalSnapshot(path, hash, sectionId, accumulator);
    if (accumulator.evidence.length > 0) return proven(path, hash, sectionId, accumulator);
    await collectCommittedLedger(path, hash, sectionId, accumulator);
    if (accumulator.evidence.length > 0) return proven(path, hash, sectionId, accumulator);
    await collectBaselineManifest(path, hash, sectionId, accumulator);
    if (accumulator.evidence.length > 0) return proven(path, hash, sectionId, accumulator);
    await collectRemoteCommitTree(path, hash, sectionId, accumulator);

    if (accumulator.evidence.length > 0) {
      return proven(path, hash, sectionId, accumulator);
    }
    let retentionExpired = false;
    try {
      const retention = await ledger.readRetention();
      retentionExpired = retention.evictedAny;
    } catch (error) {
      // 水位读不出 = 不知道有没有发生过淘汰；绝不能折成「从未存在」。
      addUndetermined(accumulator, 'ledger-retention', errorReason(error));
    }
    if (accumulator.undeterminedSources.length > 0) {
      return {
        kind: 'undetermined',
        reason: accumulator.undeterminedReasons.join('; '),
        undeterminedSources: [...accumulator.undeterminedSources],
      };
    }
    return retentionExpired ? { kind: 'absent', retentionExpired: true } : { kind: 'absent' };
  };

  return {
    async resolve(path: ObjectPath, hash: ContentHash): Promise<VersionResolution> {
      const key = `${path}\u0000${hash}`;
      const cached = cache.get(key);
      if (cached !== undefined) return await cached;
      const pending = resolveUncached(path, hash);
      cache.set(key, pending);
      return await pending;
    },
    clearCache(): void {
      cache.clear();
      remoteTreeMemo = null;
    },
  };
}
