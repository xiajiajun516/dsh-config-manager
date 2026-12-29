/**
 * sync/namespace 目录的最小公共出口：只重导出该目录外部调用方实际引用的符号。
 */
export { SyncV2NamespaceError, applySyncV2BaselineReset, applySyncV2NamespaceMigration, previewSyncV2BaselineReset, previewSyncV2NamespaceMigration, readSyncV2Namespace } from './api.ts';
export type { SyncV2NamespaceApiOptions } from './api.ts';
export type { SyncV2NamespaceChannel } from './types.ts';
