/**
 * sync/git 目录的最小公共出口：只重导出该目录外部调用方实际引用的符号。
 */
export { clearDirContents, credentialHeaderEnv, isCredentialExecFailure, isEmptyDir } from './credential-auth.ts';
export { GitTransport, GitTransportError } from './git-transport.ts';
export type { GitAuthor, GitCredentialProvider, GitExecFn, GitExecResult, GitWorkDirFacts } from './git-transport.ts';
export { GitHostRepoError, createGitHostRepoAdapter, createGitHubRepoAdapter, parseSupportedGitRepoHost, resolveGitHostId } from './repo-adapter.ts';
