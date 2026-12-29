/**
 * sync/engine/apply 目录的最小公共出口：只重导出该目录外部调用方实际引用的符号。
 */
export { applyJsonSectionPayload } from './json-apply.ts';
export { applySyncV2PluginRemovals, makeHostPluginPolicy } from './plugin-policy.ts';
export type { SyncV2PluginPolicy, SyncV2PluginPolicyProvider, SyncV2PluginSyncSummary } from './plugin-policy.ts';
