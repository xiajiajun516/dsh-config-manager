/**
 * `src/sync/v2/migrate/` 的对外入口：v1 本机状态 → v2 基线的迁移器。
 *
 * 只做一件事：把**能证明的** v1 事实折成 v2 基线，并把不能证明的部分显式记账。
 * 读侧应当同时看 `plan.rescanRequired`：清单只覆盖真正产出对象的分区，缺口在那边。
 */
export * from './types.ts';
export { readV1StateFile } from './v1-state.ts';
export { readSnapshotFacts } from './v1-snapshots.ts';
export { defaultHomeBaseOf, resolveHomeBase } from './home-base.ts';
export type { HomeBaseResolution } from './home-base.ts';
export {
  asContentHash,
  buildMigratedManifest,
  joinObjectPath,
  planManifestFromSnapshots,
} from './manifest-build.ts';
export type { ManifestSourceOptions, MigratedManifestInput } from './manifest-build.ts';
export {
  V1_STATE_FILE,
  V2_MANIFEST_FILE,
  V2_STATE_FILE,
  V2_SUBDIR,
  checkPlan,
  planMigration,
  serializeMigratedDoc,
} from './plan.ts';
export type { PlanMigrationOptions } from './plan.ts';
export {
  executeMigration,
  fingerprintFiles,
  rollbackMigration,
  verifyMigration,
} from './execute.ts';
