/**
 * 导入失败补偿（import rollback；规范 §17 / 设计 §8.2）：导入失败时逆序执行快照条目的补偿动作。
 *
 * 注意：这里的 rollback 是**导入失败补偿**，与「对话回退 / 回滚点」
 * （`rollback-point.ts` 与 `rollback/` 子目录）不是同一个域。
 *
 * 诚实原则：
 *  - 尽力回滚：单项失败不停止其余补偿，最终如实报告 full / partial；
 *  - credential 值 DSH 永不回读 → existed=true 的凭据无法自动恢复原值，
 *    如实标记 failed + manualHint（人工补录）；
 *  - settings 回滚仍走 expectedRevision 乐观锁，避免覆盖导入后用户的新修改。
 *
 * 目录回收（计划 §3o RT17-4）：回滚此前只删**文件**，于是「导入新建的 `notes/` 目录」在回滚后
 * 变成空壳留在盘上 —— 用户看到的是一个凭空出现的空目录。删除导入新建的文件之后，必须把
 * **本次写入自己造出来的**空父目录一并剪掉；已有目录一个都不动。
 *
 * 为什么用进程内登记而不是去盘上猜：`exists(existed:false)` 只证明**文件**原本不存在，
 * 证明不了父目录。若靠「删完是空的就删」，就会删掉「本来就有、恰好只装了这一个导入文件」的目录
 * （用户手建的目录被回滚悄悄吃掉）。因此 `createdDirs` 由写侧在**写之前**用 `exists()` 探测得到
 * （`ExtrasAdapter.applyItem` → `noteCreatedDirs`），寄存器只对同一进程内的这次导入有效；
 * 跨进程 journal 恢复（`verify-recovery` / reconcile）不剪目录 —— 保守侧：多留一个空目录，
 * 绝不误删一个用户的目录。
 */
import { resolveFileTargetWithFs } from './backup.ts';
import { isPatchLayerRel, USER_PATCH_FILE } from './patch-layers.ts';
import { msgOf } from './messages.ts';
import { normalizePathCollapsed } from '../utils/paths.ts';
import type {
  ConfigAdapter, HostContext, RollbackReport, Snapshot, SnapshotEntry, SnapshotStore,
} from './types.ts';

/**
 * 本次进程里「由我们的写入创建」的目录（home 相对路径，`/` 分隔）。
 *
 * 只由写侧（`ExtrasAdapter.applyItem`）在写盘**之前**探测后登记：那一刻 `exists()` 为 false
 * 的祖先必然是这次 `writeFile` 建出来的（宿主门面会按需建目录）。
 */
const createdDirs = new Set<string>();

/** 写侧登记：本次写入将创建这些目录（顺序无关；只会被回滚消费，不会被任何人清空式删除） */
export function noteCreatedDirs(dirs: readonly string[]): void {
  for (const dir of dirs) {
    const norm = normalizePathCollapsed(dir);
    if (norm !== '') createdDirs.add(norm);
  }
}

/** 测试专用：清空登记表（生产路径不需要 —— 回滚会消费掉命中的那些） */
export function resetCreatedDirNotes(): void {
  createdDirs.clear();
}

/** 当前登记表（只读快照；诊断/测试用） */
export function createdDirNotes(): readonly string[] {
  return [...createdDirs].sort();
}

/**
 * 剪掉「本次创建且已经空掉」的父目录（由深到浅）。
 *
 * 四道闸门，缺一不删：
 *  1) 只剪**登记过**的目录（`createdDirs`），已有目录根本不在表里；
 *  2) `listRecursive(dir)` 必须为空 —— 宿主门面的 `remove()` 是**递归删除且缺失即成功**，
 *     不先证明为空就等于 `rm -rf` 一个目录，可能连带删掉兄弟文件；
 *  3) 不越 home（`..` / 绝对路径在登记时已被归一折叠，这里再判一次空段）；
 *  4) 不进保留前缀（`profiles/`、`dsh-config-manager/` 等）——那些目录的归属不在别处。
 */
async function pruneCreatedDirs(
  fsFacade: HostContext['fs'],
  relPath: string,
  ctx: HostContext,
): Promise<void> {
  const segments = normalizePathCollapsed(relPath).split('/').filter((s) => s !== '');
  // 由深到浅：先 file 的直接父目录，再往上
  for (let depth = segments.length - 1; depth >= 1; depth -= 1) {
    const dir = segments.slice(0, depth).join('/');
    if (!createdDirs.has(dir)) continue;
    if (FORBIDDEN_PRUNE_PREFIXES.some((prefix) => dir === prefix.slice(0, -1) || dir.startsWith(prefix))) {
      // 禁区：即使本次创建过也不剪（归属不在本引擎），只留一条 warn 供排查
      ctx.log.warn(msgOf(ctx)('core.rollback.pruneSkipped', { dir }));
      return;
    }
    try {
      const listed = await fsFacade.listRecursive(dir);
      if (listed.length > 0) return; // 还有别的内容 → 到此为止（更上层必然非空）
      await fsFacade.remove(dir);
      createdDirs.delete(dir);
    } catch (err) {
      // 剪目录失败不翻转回滚结论（文件已恢复；只多一个空目录），但必须留痕，不许静默
      ctx.log.warn(msgOf(ctx)('core.rollback.pruneFailed', {
        dir, reason: err instanceof Error ? err.message : String(err),
      }));
      return;
    }
  }
}

/** 剪目录的禁区（与 `isReservedInternalRel` 同源：这些目录即使空掉也不归本次写入所有） */
const FORBIDDEN_PRUNE_PREFIXES: readonly string[] = [
  'profiles/',
  'dsh-config-manager/',
  'sessions/',
  'skills/',
  'storages/',
  'attachments/',
];

export interface RollbackOptions {
  ctx: HostContext;
  snapshot: Snapshot;
  store?: SnapshotStore;
  adapters?: ConfigAdapter[];
  /** 回滚 WAL（Phase 3）：每补偿完一条 entry 调用，供 Coordinator 记录 rollback.entryDone；
   *   crash during rollback 后 reconcile 从 WAL 判定已补偿/未补偿，避免盲目从头重做。 */
  entryDone?: (entryIndex: number) => Promise<void>;
}

/** 逆序补偿单条快照条目；返回 null=成功，否则为失败原因 */
async function compensateOne(
  entry: SnapshotEntry,
  ctx: HostContext,
  store: SnapshotStore | undefined,
): Promise<{ reason: string; manualHint?: string } | null> {
  switch (entry.kind) {
    case 'settingsNamespace': {
      try {
        if (!entry.existed) {
          // 原目标不存在该 namespace：若导入已创建它，DSH settings 无删除语义 → 无法恢复「不存在」
          let current: unknown = null;
          try {
            current = await ctx.settings.describe(entry.ref);
          } catch {
            current = null;
          }
          if (current === null) return null; // 本来就没有且未创建 → 无需恢复
          return {
            reason: msgOf(ctx)('rollback.ns.createdNoDelete'),
            manualHint: msgOf(ctx)('rollback.ns.manualHint', { ref: entry.ref }),
          };
        }
        // 用当前 revision 作乐观锁基准：读时即锁，冲突则如实失败（不覆盖并发修改）
        const current = await ctx.settings.describe(entry.ref);
        await ctx.settings.replace(entry.ref, entry.before, current.revision);
        return null;
      } catch (err) {
        return { reason: err instanceof Error ? err.message : String(err), manualHint: msgOf(ctx)('rollback.ns.conflictHint', { ref: entry.ref }) };
      }
    }
    case 'credential': {
      if (entry.existed) {
        // 值不可回读：无法自动恢复原值
        return {
          reason: msgOf(ctx)('rollback.cred.noReadback'),
          manualHint: msgOf(ctx)('rollback.cred.manualHint', { ref: entry.ref }),
        };
      }
      try {
        await ctx.credentials.unset(entry.ref);
        return null;
      } catch (err) {
        return { reason: err instanceof Error ? err.message : String(err) };
      }
    }
    case 'patchLine': {
      try {
        // issue #71：patch 行有两层（home / profile），回滚必须写回**原行所在层**，否则会
        // 在另一层留下一份「复活的旧值」，而原层仍是导入后的新值。
        // entry.file 来自快照 JSON（可能被改）→ 只接受合法层路径；缺省 = 用户层（旧快照）。
        // 切勿把 lineId 当文件名（否则宿主门面抛「仅支持管理 …」）。
        const file = entry.file !== undefined && isPatchLayerRel(entry.file) ? entry.file : USER_PATCH_FILE;
        const lineId = entry.ref;
        await ctx.patchFile.applyPatchChanges(file, [
          { lineId, raw: entry.before, action: entry.before === null ? 'remove' : 'update' },
        ]);
        return null;
      } catch (err) {
        return { reason: err instanceof Error ? err.message : String(err), manualHint: msgOf(ctx)('rollback.patch.manualHint', { ref: entry.ref }) };
      }
    }
    case 'file': {
      try {
        // 门面跟 ref 的根走（pluginData 的 @$/ 前缀在 $DSH_HOME；见 backup.ts 的 resolveFileTargetWithFs）
        const fileTarget = resolveFileTargetWithFs(ctx, entry.adapter, entry.ref);
        const fsFacade = fileTarget.fs;
        const abs = fileTarget.abs;
        if (entry.existed && entry.copiedTo && store) {
          const data = await store.readBlob(entry.snapshotId ?? '', entry.copiedTo);
          await fsFacade.writeFile(abs, data);
        } else if (!entry.existed) {
          // 原文件不存在 → 删除导入写入的文件
          if (await fsFacade.exists(abs)) await fsFacade.remove(abs);
          // 再剪掉「本次写入创建、且已经空掉」的父目录（RT17-4：只删自己造的，已有目录绝不动）
          await pruneCreatedDirs(fsFacade, fileTarget.rel, ctx);
        }
        return null;
      } catch (err) {
        return { reason: err instanceof Error ? err.message : String(err), manualHint: msgOf(ctx)('rollback.file.manualHint', { ref: entry.ref }) };
      }
    }
    case 'workspaceRecord': {
      try {
        if (entry.before === null) {
          await ctx.workspace.removeRecord?.(entry.ref);
        } else {
          await ctx.workspace.writeRecord(entry.before as never);
        }
        return null;
      } catch (err) {
        return { reason: err instanceof Error ? err.message : String(err), manualHint: msgOf(ctx)('rollback.workspace.manualHint', { ref: entry.ref }) };
      }
    }
    default:
      return { reason: msgOf(ctx)('rollback.unknownEntry', { kind: entry.kind }) };
  }
}

/** 回滚：逆序补偿全部条目；返回诚实报告（full / partial） */
export async function rollback(opts: RollbackOptions): Promise<RollbackReport> {
  const { ctx, snapshot, store, adapters } = opts;
  const restored: string[] = [];
  const failed: RollbackReport['failed'] = [];

  // 逆序遍历；adapter 自带的 rollback? 优先，否则引擎通用补偿
  const entries = [...snapshot.entries].reverse();
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    const adapter = adapters?.find((a) => a.id === entry.adapter);
    let error: { reason: string; manualHint?: string } | null = null;
    if (adapter?.rollback) {
      try {
        await adapter.rollback([entry], ctx);
      } catch (err) {
        error = { reason: err instanceof Error ? err.message : String(err) };
      }
    } else {
      error = await compensateOne(entry, ctx, store);
    }
    // 回滚 WAL：每补偿一项记 entryDone（crash 后可判定进度）
    try {
      await opts.entryDone?.(index);
    } catch { /* WAL 写失败不阻断回滚（best-effort） */ }
    if (error === null) {
      restored.push(`${entry.adapter}:${entry.ref}`);
    } else {
      failed.push({ item: `${entry.adapter}:${entry.ref}`, reason: error.reason, manualHint: error.manualHint });
    }
  }

  return { full: failed.length === 0, restored, failed };
}
