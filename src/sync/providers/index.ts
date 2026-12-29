/**
 * sync/providers 目录的最小公共出口：只重导出该目录外部调用方实际引用的符号。
 */
export { CHUNKED_POINTER_SCHEMA, SYNC_V2_CHUNKS_PREFIX, SYNC_V2_CHUNK_SIZE_BYTES } from './chunked-provider.ts';
export { isProviderConflict, providerConflict } from './errors.ts';
export { GIT_V2_DEFAULT_BRANCH, GitProvider } from './git-provider.ts';
export type { RemoteCommitTreeViewProvider } from './git-provider.ts';
export { isManagedV2Workdir, normalizeGitRepoUrl, parseLsTreeZ, readWorkIdentity, runGitBytes, writeWorkIdentity } from './git-remote-view.ts';
export type { GitBytesExecFn, GitBytesOptions, GitBytesResult } from './git-remote-view.ts';
export { listOk } from './listing.ts';
export type { ObjectListOutcome } from './listing.ts';
export { SYNC_V2_MANIFEST_KEY, observeRemote } from './observe.ts';
export type { CapabilityAwareObserver } from './observe.ts';
export { createProvider } from './provider-factory.ts';
export type { ProviderSpec } from './provider-factory.ts';
export { WebDavProvider } from './webdav-provider.ts';
export { resolveMirrorWriteStrategy, writeGuarded } from './write-guard.ts';
