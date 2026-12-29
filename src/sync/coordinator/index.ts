/**
 * sync/coordinator 目录的最小公共出口：只重导出该目录外部调用方实际引用的符号。
 */
export { makeHostV2AutosyncRunner } from './host-autosync.ts';
export { createSyncV2LockScope } from './lock-scope.ts';
export type { RemoteObservation } from './safety-gate.ts';
export { createSyncGroup } from './sync-group.ts';
export type { RetrySink, SectionExecutionContext, SyncRunResult } from './sync-group.ts';
export { hashOf, makeManifest } from './test-fixtures.ts';
export type { LandedObjectRecord, SectionPlanItem } from './types.ts';
