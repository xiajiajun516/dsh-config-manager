/**
 * sync/engine 目录的最小公共出口：只重导出该目录外部调用方实际引用的符号。
 */
export { createHostRemoteChangeProbe, createSyncV2RunHost, makeHostPluginPolicy, makeHostRestoreVersion, makeHostV2AutosyncRunner, makeLocalObjectIndex, makeScanScope, makeSectionScanLocal, makeSyncV2Engine } from './assemble.ts';
export { baselineOriginFor, baselineOriginOf, baselineStatusOf, collectBaselineKeepHashes, createBaselineStore, legacyBaselinePath, originBaselinePath } from './baseline-store.ts';
export { classifyRemoteDiff, createSyncV2DiffSource } from './diff-source.ts';
export { DEFAULT_OBJECT_CONCURRENCY, configuredObjectConcurrency, createSectionExecutor, evaluateRemoteDeletion, pathBelongsToSection } from './executor.ts';
export type { DetailedLister, LocalSectionSnapshot, LocalSectionSource } from './executor.ts';
export { makeSyncV2Groups } from './groups.ts';
export { createHostRemoteReader, createLazyHostDiffSource, makeHostDiffDeps, resolveHostChannelCipher, resolveHostChannelEncryption, resolveHostProviderSpec } from './host-diff.ts';
export type { HostCredentialPort } from './host-diff.ts';
export { advanceLocalBaseline, buildRemoteManifest, projectSectionDigest, tombstoneFloorOf } from './landed-baseline.ts';
export type { SectionDigest } from './landed-baseline.ts';
export { resolveObjectPath } from './object-path-resolver.ts';
export { SyncV2EngineError, createSyncV2Engine, isSafeFailureSummary, sanitizeFailureSummary } from './port.ts';
export type { SyncV2EnginePort } from './port.ts';
export { bindSyncV2LockContext, configureSyncV2QueueLocks } from './queue-registry.ts';
export { createHostPinnedRemoteCommitTreeSource } from './remote-commit-tree-source.ts';
export { makeSyncV2Runtime } from './runtime.ts';
export { makeSectionSurfaceOf } from './section-scan.ts';
export { listSnapshotObjects } from './snapshot-objects.ts';
export type { SnapshotObjectsFailureCode } from './snapshot-objects.ts';
