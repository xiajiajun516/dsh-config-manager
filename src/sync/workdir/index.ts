/**
 * sync/workdir 目录的最小公共出口：只重导出该目录外部调用方实际引用的符号。
 */
export { rebuildWorkdirChecked } from './rebuild-guard.ts';
export type { WorkdirRebuildMode, WorkdirRebuildTransport } from './rebuild-guard.ts';
export { V2GitWorkDir } from './v2-workdir.ts';
