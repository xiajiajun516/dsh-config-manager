/**
 * 恢复计划的**执行层**（SYNC-BUSY-05：从 `src/routes/route-support.ts` 下沉，实现逐字搬移）。
 *
 * 为什么搬：`src/sync/v2/engine/host-restore.ts` 只为 `executeRestorePlan` / `makeRestoreExecutor`
 * import 了路由层，触发 `impl-layers-no-routes`（实现层不得依赖 src/routes —— 路由是上层装配，
 * 下层依赖上层会破坏「adapters 可独立测试」的边界）。这两个函数与 `RestoreExecutor` 都是
 * **纯执行逻辑**，不碰任何路由状态，本来就不该长在路由层。
 *
 * 语义零改动：函数体与 `RestoreExecutor` 接口逐字搬自 route-support.ts；路由侧改为 re-export，
 * 既有调用方与测试的 import 面不变。
 */
import fs from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { fsForSection, osHomeDirOf } from '../backup.ts'
import { engineMsg } from '../engine-locale.ts'
import { msgOf } from '../messages.ts'
import { resolveProfileDir, runDshPlugin } from '../plugin-cli.ts'
import { createPreRestoreAttemptDir } from '../restore.ts'
import type { RestoreAction, RestorePlan, RestoreReport } from '../restore.ts'
import { collectRestoreWalEntries, createRestoreWal, isExternalPluginKind, restoreActionStepId, restoreWalHandlesFromSteps } from '../restore-wal.ts'
import type { RestoreJournalPort, RestoreWalHandle, RestoreWalSettleStatus } from '../restore-wal.ts'
import type { RestoreResumeHint } from '../restore-resume.ts'
import type { HostContext } from '../types.ts'
import { isSameOrChild } from '../../utils/paths.ts'

/**
 * 宿主侧恢复动作执行器（真实执行 restore 计划）：
 * 整文件/文件还原与删除走 ctx.fs（home-relative facade，越界由 facade 再拦一道），
 * blob 读取与 pre-restore 副本走快照目录（node fs），插件卸载走官方 dsh plugin CLI。
 */
export interface RestoreExecutor {
  /** 读快照目录内 blob（相对 snapshotDir） */
  readBlob(blobPath: string): Promise<Uint8Array>
  /** 把当前 home 文件内容复制到 <snapshotDir>/pre-restore/<本次 attempt>/（覆盖/删除前的双保险） */
  savePreRestore(relPath: string, targetRoot?: RestoreAction['targetRoot']): Promise<void>
  /** 本次执行的 pre-restore attempt 目录（未发生任何备份 → null）；用于报告如实回填 */
  preRestoreDir?(): Promise<string | null>
  existsHome(relPath: string, targetRoot?: RestoreAction['targetRoot']): Promise<boolean>
  writeHome(relPath: string, data: Uint8Array, targetRoot?: RestoreAction['targetRoot']): Promise<void>
  removeHome(relPath: string, targetRoot?: RestoreAction['targetRoot']): Promise<void>
  /** 卸载插件（官方通道）；失败返回 { ok:false, message } */
  uninstallPlugin(name: string): Promise<{ ok: boolean; message?: string }>
  /** 装回跟远端删掉的插件（官方通道，issue 132 的反向）；失败返回 { ok:false, message } */
  installPlugin(name: string, target: string): Promise<{ ok: boolean; message?: string }>
  /**
   * home 相对路径 → 磁盘绝对路径（逐动作 WAL 用：journal 的 ref 必须是绝对路径，
   * reconcile 的 verifyStepFingerprint 直接拿它读盘算指纹）。缺省 = 不登记 WAL。
   */
  absPath?(relPath: string, targetRoot?: RestoreAction['targetRoot']): string
}

/**
 * 按计划执行恢复动作（纯执行器；逐项 try/catch 不拖垮其余），
 * 返回与 CLI 一致的诚实报告。顺序 = 计划顺序（整文件 → 插件 → file 补偿）。
 * @param onAction - 每项动作执行回调（宿主路由埋点：更新 RunRegistry 进度；
 *   index/1-based、total=计划动作数、detail=动作描述）
 */
export async function executeRestorePlan(
  plan: RestorePlan,
  exec: RestoreExecutor,
  onAction?: (info: { index: number; total: number; detail: string }) => void,
  journal?: RestoreJournalPort,
  resumeHint?: RestoreResumeHint,
): Promise<RestoreReport> {
  const report: RestoreReport = {
    snapshotId: plan.snapshotId,
    restored: [],
    removedPlugins: [],
    installedPlugins: [],
    manualHints: [],
    failed: [],
    skipped: [],
  }
  // 逐动作 WAL（与 core/restore.ts 同一实现，见 core/restore-wal.ts）：**首个写之前**预登记全部
  // 动盘动作（planned + beforeFp），执行完逐项 done/attention（+ afterFp）。崩溃后 reconcile 才能
  // 判出「哪些还原了、哪些没动」，而不是整笔不透明。没有 absPath = 不登记（旧行为）。
  const wal = createRestoreWal(journal)
  const walByAction = new Map<(typeof plan.actions)[number], RestoreWalHandle | undefined>()
  const resume = resumeHint
  const absOf = (action: (typeof plan.actions)[number]): string | null =>
    isExternalPluginKind(action.kind) || action.target === undefined || exec.absPath === undefined
      ? null
      : exec.absPath(action.target, action.targetRoot)
  if (wal !== null && exec.absPath !== undefined) {
    const { mutating, entries } = collectRestoreWalEntries(plan.actions, absOf)
    if (resume === undefined) {
      const bindSnapshot = journal?.bindSnapshot
      if (bindSnapshot !== undefined) await bindSnapshot(plan.snapshotId)
      const markApplying = journal?.markApplying
      if (markApplying !== undefined) await markApplying()
      const handles = await wal.preRegister(entries)
      mutating.forEach((a, i) => { walByAction.set(a, handles[i]) })
    } else {
      // 续跑：只复原句柄，绝不重新 preRegister（与 core/restore.ts 同一口径）
      const handles = restoreWalHandlesFromSteps(entries, resume.steps)
      mutating.forEach((a, i) => { walByAction.set(a, handles[i]) })
    }
  }
  const total = plan.actions.length
  let index = 0
  for (const action of plan.actions) {
    index += 1
    onAction?.({ index, total, detail: action.description })
    if (resume !== undefined && resume.skipStepIds.has(restoreActionStepId(action, absOf(action)))) {
      // 已证明上次就写成了这个动作的终态 —— 重做只会再覆盖一次（对删除类还会误删用户新放回的文件）
      report.skipped.push(engineMsg('restore.resumedSkip', { description: action.description }))
      continue
    }
    const walHandle = walByAction.get(action)
    let settleStatus: RestoreWalSettleStatus = 'done'
    let settleMessage: string | null = null
    try {
      switch (action.kind) {
        case 'hostFileRestore':
        case 'fileRestore': {
          if (action.target === undefined || action.blobPath === undefined) {
            throw new Error(engineMsg('restore.missingTargetBlob'))
          }
          if (await exec.existsHome(action.target, action.targetRoot)) {
            await exec.savePreRestore(action.target, action.targetRoot)
          }
          await exec.writeHome(action.target, await exec.readBlob(action.blobPath), action.targetRoot)
          report.restored.push(action.target)
          break
        }
        case 'hostFileRemove':
        case 'fileRemove': {
          if (action.target === undefined) throw new Error(engineMsg('restore.missingTarget'))
          if (await exec.existsHome(action.target, action.targetRoot)) {
            await exec.savePreRestore(action.target, action.targetRoot)
            await exec.removeHome(action.target, action.targetRoot)
          }
          report.restored.push(action.target)
          break
        }
        case 'pluginRemove': {
          if (action.pluginName === undefined) throw new Error(engineMsg('restore.missingPluginName'))
          const result = await exec.uninstallPlugin(action.pluginName)
          if (result.ok) {
            report.removedPlugins.push(action.pluginName)
          } else {
            const reason = result.message ?? engineMsg('restore.pluginRemoveFailed')
            report.failed.push({ item: `plugin:${action.pluginName}`, reason })
            // 外部副作用没做成 → attention（绝不记 done）
            settleStatus = 'attention'
            settleMessage = reason
          }
          break
        }
        case 'pluginInstall': {
          const name = action.pluginName
          const target = action.pluginTarget ?? name
          if (name === undefined || target === undefined) throw new Error(engineMsg('restore.missingPluginName'))
          const result = await exec.installPlugin(name, target)
          if (result.ok) {
            report.installedPlugins.push(target)
          } else {
            const reason = result.message ?? engineMsg('restore.pluginInstallFailed')
            report.failed.push({ item: `plugin:${name}`, reason })
            settleStatus = 'attention'
            settleMessage = reason
          }
          break
        }
        case 'credentialHint':
          report.manualHints.push(action.manualHint ?? action.description)
          break
        case 'skip':
          report.skipped.push(action.description)
          break
        default:
          report.skipped.push(engineMsg('restore.unknownAction', { kind: String(action.kind), description: action.description }))
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      report.failed.push({ item: action.target ?? action.pluginName ?? action.description, reason })
      settleStatus = 'attention'
      settleMessage = reason
    }
    // WAL 终态：持久化失败向上抛（fail-closed，与 core/restore.ts 同口径）
    if (wal !== null && walHandle !== undefined) await wal.settle(walHandle, settleStatus, settleMessage)
  }
  if (exec.preRestoreDir !== undefined) {
    const dir = await exec.preRestoreDir()
    if (dir !== null) report.preRestoreDir = dir
  }
  return report
}

export interface MakeRestoreExecutorOptions {
  /** §34：按相对路径自定义目标文件系统门面（`targetRoot === 'osHome'` 恒走 `fsForSection(host, 'pluginData')`）。 */
  readonly fsForPath?: (relPath: string) => Pick<HostContext['fs'], 'readFile' | 'writeFile' | 'remove' | 'exists'>
}

/** 宿主 restore 执行器装配：按 `targetRoot` 分流 `$DSH_HOME`（`host.fs`）与系统 home（`host.homeFs`）。 */
export function makeRestoreExecutor(
  snapshotDir: string,
  host: HostContext,
  profile: string,
  options?: MakeRestoreExecutorOptions,
): RestoreExecutor {
  const profileDir = resolveProfileDir(host.homeDir, profile)
  const fsForTarget = (relPath: string, targetRoot?: RestoreAction['targetRoot']) => {
    if (targetRoot === 'osHome') return fsForSection(host, 'pluginData')
    return options?.fsForPath !== undefined ? options.fsForPath(relPath) : host.fs
  }
  let seq = 0
  // D5：本次执行的 attempt 目录（惰性创建；与 core/restore.ts 同一命名实现，绝不另写一套）
  let preDir: string | null = null
  const ensurePreDir = async (): Promise<string> => {
    if (preDir === null) preDir = await createPreRestoreAttemptDir(join(snapshotDir, 'pre-restore'))
    return preDir
  }
  return {
    readBlob: async (blobPath) => {
      const target = resolve(snapshotDir, blobPath)
      if (!isSameOrChild(target, snapshotDir)) throw new Error(msgOf(host)('host.restoreBlobEscape', { blob: blobPath }))
      return fs.readFile(target)
    },
    savePreRestore: async (relPath, targetRoot) => {
      const data = await fsForTarget(relPath, targetRoot).readFile(relPath)
      seq += 1
      const safe = relPath.replace(/[\\/:*?"<>|]/g, '_')
      const dir = await ensurePreDir()
      // 反悔副本必须一次落盘成功：先写旁路再 rename，避免半写文件被当成可用副本
      const target = join(dir, `${String(seq).padStart(4, '0')}-${safe}`)
      const tmp = `${target}.tmp-${process.pid}-${seq}`
      await fs.writeFile(tmp, data)
      await fs.rename(tmp, target)
    },
    preRestoreDir: async () => preDir,
    absPath: (relPath, targetRoot) => join(targetRoot === 'osHome' ? osHomeDirOf(host) : host.homeDir, relPath),
    existsHome: (relPath, targetRoot) => fsForTarget(relPath, targetRoot).exists(relPath),
    writeHome: (relPath, data, targetRoot) => fsForTarget(relPath, targetRoot).writeFile(relPath, data),
    removeHome: (relPath, targetRoot) => fsForTarget(relPath, targetRoot).remove(relPath),
    uninstallPlugin: async (name) => {
      const result = await runDshPlugin(profileDir, profile, ['remove', name])
      if (result.exitCode === 0) return { ok: true }
      const output = `${result.stderr}\n${result.stdout}`.trim()
      const tail = output.split('\n').slice(-8).join('\n') || msgOf(host)('host.restoreNoOutput')
      return { ok: false, message: msgOf(host)('host.restoreUninstallFailed', { name, code: String(result.exitCode), tail }) }
    },
    installPlugin: async (name, target) => {
      const result = await runDshPlugin(profileDir, profile, ['add', target])
      if (result.exitCode === 0) return { ok: true }
      const output = `${result.stderr}\n${result.stdout}`.trim()
      const tail = output.split('\n').slice(-8).join('\n') || msgOf(host)('host.restoreNoOutput')
      return { ok: false, message: engineMsg('restore.installFailedExit', { name, code: String(result.exitCode), tail }) }
    },
  }
}
