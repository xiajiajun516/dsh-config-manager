/**
 * 重建工作副本后的 busy 守卫（SYNC-BUSY-03 的下沉）。
 *
 * 为什么单独成模块：
 *  - `inspectWorkDir` 在 SYNC-LOCK-08 之后撞锁**不再抛错**，改为返回一份带 `busy` 的 facts；
 *    而 rebuild 的唯一调用方（`routes/sync.ts`）拿到返回值只做 `writeJson(200, {ok:true,…})`，
 *    于是「受保护、根本没读到的工作副本」会被说成「重建好了」。
 *  - 那段判定必须与路由的 catch 同源，但宿主入口 `src/index.ts` 受巨型文件棘轮约束
 *    （`tests/file-size-ratchet.test.ts`，只许降），不能继续长在这里。
 *
 * 判据只认 `facts.busy`：busy 时 `exists / match / ahead` 一条都不可信 —— 这次自检
 * 根本没拿到锁，一条 git 命令都没跑过。
 */
import type { MsgFunc } from '../../core/messages.ts'
import { GitTransportError, busyMessageParams, type GitWorkDirFacts } from '../git/git-transport.ts'
import { readWorkdirLockHolder, WorkdirLockError } from '../../utils/workdir-lock.ts'

/** 重建模式：relink 非破坏；adopt 合并远端历史；reclone 删目录重克隆（调用方必须先取得用户确认）。 */
export type WorkdirRebuildMode = 'relink' | 'adopt' | 'reclone'

/** 本模块只需要这两件事，便于单测注入假 transport（不需要真起 git 进程）。 */
export interface WorkdirRebuildTransport {
  rebuildWorkDir(mode: WorkdirRebuildMode): Promise<void>
  inspectWorkDir(): Promise<GitWorkDirFacts>
}

/**
 * 执行重建并做收尾自检；自检撞锁时抛**可判别**错误（`code='workdir-busy'`）。
 *
 * 为什么抛错而不是返回 busy 标记：唯一调用方拿到返回值只会写 200，标记会被原样吞掉、
 * 界面照样报成功；抛错走的是路由与客户端**已经存在**的 catch（路由 500 + busy 文案、
 * 客户端错误 toast），零新增返回形状。错误形状与 v1 写路径
 * （`git/git-transport.ts` 的 `GitTransportError` + `workdirBusy` 文案）同口径。
 */
export async function rebuildWorkdirChecked(
  transport: WorkdirRebuildTransport,
  mode: WorkdirRebuildMode,
  t: MsgFunc,
): Promise<GitWorkDirFacts> {
  await transport.rebuildWorkDir(mode)
  const facts = await transport.inspectWorkDir()
  if (facts.busy === undefined) return facts
  // 尽力补上「谁在占」：锁可能在这两步之间被释放，读不到就让文案退化成「未知」，绝不因此抛错。
  const holder = await readWorkdirLockHolder(facts.path)
  const lockError = new WorkdirLockError(facts.path, facts.busy.waitedMs, holder)
  throw new GitTransportError(
    t('sync.git.workdirBusy', busyMessageParams(facts.path, lockError)),
    { kind: 'conflict', retryable: true, code: 'workdir-busy' },
  )
}
