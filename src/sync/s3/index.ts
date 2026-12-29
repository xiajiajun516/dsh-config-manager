/**
 * sync/s3 目录的最小公共出口：只重导出该目录外部调用方实际引用的符号。
 */
export { S3Transport } from './s3-transport.ts';
export type { S3RequestFn, S3Response } from './s3-transport.ts';
