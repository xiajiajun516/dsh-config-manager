/**
 * sync/security 目录的最小公共出口：只重导出该目录外部调用方实际引用的符号。
 */
export { createPasswordSnapshotCipher } from './encrypted-provider.ts';
export { composeProviderStack } from './provider-stack.ts';
export { openWithKey, sealWithKey } from './sealed-blob.ts';
