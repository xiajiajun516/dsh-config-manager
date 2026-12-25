/**
 * Q15（计划期阻断）的**唯一**判定点：把「目标路径会写穿 home（或经链接指向别处）」的文件集合分区
 * 计划项，在**生成计划时**就地标成 `Error`。
 *
 * 为什么不是第三种阻断语义 —— 与 SEC-05（`security/unverified-file-blocks.ts`）同一形态：
 *  - 判定在计划期（adapterItems 刚产出），命中项就地 `kind='Error'` / `severity='error'`；
 *  - 执行侧 `Analyzer.applyOne` 对 `kind==='Error'` 是「如实记 failed、**不调用 applyItem**（也不写目标）」，
 *    包内其余项照写 —— 这就是 A′（判据 → `docs/plans/2026-12-05-p0-remediation/p0-remediation-phase1b-dispatch.md` §0.4、
 *    台账 §12.2）。恢复侧仍是「整单拒绝」，两侧差异有意为之。
 *  - 越界判定本体复用 1a 抽出的共用围栏（`utils/target-safety.ts` 的 `createTargetSafetyChecker`），
 *    不在这里写第二份越界判据（审查 A1 点名的环）。
 *
 * 根按「写入路径自己的那一条」取：`resolveFileTarget` 只对 `@$/` 前缀换到 `$DSH_HOME`，其余
 * `pluginData` / `pluginAssets` 落在**系统 home**。判定必须与写入同坐标系，否则会假越界或假放行
 * （台账 B11）。路径解析与快照/回滚同源（`core/backup.ts`），不另抄一份。
 *
 * 覆盖面 = **文件类分区**（注册表 `isFileSection`，与 `core/backup.ts` 的 `FILE_BASES` 同一集合，
 * 含 `pluginFiles`）。`plugins` 的 `patchFile:` / `pnpm-workspace.yaml` 等非文件类分区目标在写入期
 * 由写点收口把关，不在这里靠 ref 形状猜。
 */
import path from 'node:path';
import {
  osHomeDirOf, resolveFileTarget, resolveFileTargetRel, sectionFileRoot,
} from './backup.ts';
import { isForbiddenAbsolutePath, splitRootRef, storedAbsoluteToOsPath } from './plugin-data-registry.ts';
import { isFileSection } from '../schema/section-registry.ts';
import { checkAncestorSymlinks, createTargetSafetyChecker, nearestExistingRealpath } from '../utils/target-safety.ts';
import type { SectionId } from '../schema/types.ts';
import type { ExecutedItem, HostContext, ImportPlan } from './types.ts';
import type { MsgFunc } from './msg-types.ts';

/**
 * 本模块需要的计划项字段（结构子集）。刻意不 import `PlanItem`：
 * 只读改写这几个字段，契约越窄越不容易与计划项其它语义纠缠。
 */
export interface FenceableItem {
  adapter: string;
  kind: string;
  severity?: string;
  detail?: string;
  description?: string;
  target?: { ref?: string } | undefined;
  /** 合并式写入：读已有目标后追加/合并，不覆盖整文件；同目标的多个合并写项可放行。 */
  mergeTarget?: boolean;
}

/** `detail` 的可分类前缀（诊断用；用户可见文案走字典键，不拼机器码）。 */
const TARGET_FENCE_CODE = 'target-fence';
/** 用户可见文案键（zh 逐字保留、en 补齐；缺失时 messages 回退键名、绝不抛错）。 */
const TARGET_FENCE_KEY = 'import.targetFence';

/** 会写目标的 kind（Skip / Warning 本来就不写，改成 Error 只会把无害 no-op 显示成失败）。 */
const WRITING_KINDS = new Set(['Create', 'Update', 'Conflict']);

/**
 * 该计划项的目标基准目录 —— 与 `resolveFileTarget` 的分支逐条对齐：
 * `@$/` 前缀 ⇒ `$DSH_HOME`；`//` 绝对 ref ⇒ 目标父目录；系统 home 分区（无前缀）⇒ 系统 home；其余 ⇒ `$DSH_HOME`。
 */
function rootOf(ctx: HostContext, adapter: SectionId, ref: string): string {
  if (sectionFileRoot(adapter) !== 'osHome') return ctx.homeDir;
  const parsed = splitRootRef(ref);
  if (parsed?.root === 'dshHome') return ctx.homeDir;
  if (parsed?.root === 'absolute') {
    const osPath = storedAbsoluteToOsPath(parsed.rel);
    if (osPath !== null) return path.dirname(path.resolve(osPath));
  }
  return osHomeDirOf(ctx);
}

/** 绝对 ref 的额外禁区与祖先链接检查：目标本身、祖先段链接或实际解析落点落入系统禁区/主目录祖先时直接阻断。 */
function absoluteTargetForbidden(absTarget: string, osHome: string): string | null {
  if (isForbiddenAbsolutePath(absTarget, osHome)) return 'forbidden-absolute';
  const anc = checkAncestorSymlinks(absTarget);
  if (anc !== null) return anc;
  const nearestReal = nearestExistingRealpath(path.dirname(absTarget));
  if (nearestReal !== null && isForbiddenAbsolutePath(nearestReal, osHome)) return 'parent-escape';
  return null;
}

/**
 * 把命中「目标越界 / 目标不可读 / 目标本身是链接」的文件类分区计划项升级为 Error。
 *
 * 为什么要它：文件类分区按 `target.ref` 原样落盘，而目标侧的字符串前缀检查挡不住
 * home 内目录是 junction、或目标文件本身是 symlink 的写穿（D4）。计划期判一次，用户在执行前就能
 * 看到「哪一条为什么不导」，而不是写到一半才发现。
 *
 * @param ctx 宿主上下文（只用到路径基准与档案名，不碰门面/凭据）
 * @param items 计划项（就地改写命中的那几条）
 * @param text 消息翻译器（引擎语言在取文案那一刻解析）
 * @returns 被阻断项的目标（root-relative 路径，按计划项顺序；供调用方诊断/日志）
 */
export function applyTargetFence(
  ctx: HostContext,
  items: FenceableItem[],
  text: MsgFunc,
): string[] {
  const checkers = new Map<string, (absTarget: string) => string | null>();
  const blocked: string[] = [];
  for (const item of items) {
    const adapter = item.adapter as SectionId;
    if (!isFileSection(adapter) || !WRITING_KINDS.has(item.kind)) continue;
    const ref = item.target?.ref;
    if (ref === undefined || ref === '') continue;
    const root = rootOf(ctx, adapter, ref);
    let check = checkers.get(root);
    if (check === undefined) {
      check = createTargetSafetyChecker(root);
      checkers.set(root, check);
    }
    const absTarget = resolveFileTarget(ctx, adapter, ref);
    let reason = check(absTarget);
    if (reason === null && sectionFileRoot(adapter) === 'osHome' && splitRootRef(ref)?.root === 'absolute') {
      reason = absoluteTargetForbidden(absTarget, osHomeDirOf(ctx));
    }
    if (reason === null) continue;
    const rel = resolveFileTargetRel(adapter, ref, ctx.profile);
    item.kind = 'Error';
    item.severity = 'error';
    item.detail = `${TARGET_FENCE_CODE}:${reason}`;
    item.description = text(TARGET_FENCE_KEY, { path: rel });
    blocked.push(rel);
  }
  return blocked;
}

/**
 * 恢复前目标路径冲突检测（P0-4）：同一导入计划内若有多条写入项解析到同一个物理目标路径
 * （例如旧包或畸形包中 `pluginData` 与 `pluginAssets` 含同一文件），在计划期全部标成 `Error`
 * 以防后写静默覆盖先写。
 */
export function applyDuplicateTargetBlocks(
  ctx: HostContext,
  items: FenceableItem[],
  text: MsgFunc,
): string[] {
  const byTarget = new Map<string, { rel: string; items: FenceableItem[] }>();
  for (const item of items) {
    const adapter = item.adapter as SectionId;
    if (!isFileSection(adapter) || !WRITING_KINDS.has(item.kind)) continue;
    const ref = item.target?.ref;
    if (ref === undefined || ref === '') continue;
    const abs = path.resolve(resolveFileTarget(ctx, adapter, ref));
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
    const rel = resolveFileTargetRel(adapter, ref, ctx.profile);
    const group = byTarget.get(key);
    if (group === undefined) byTarget.set(key, { rel, items: [item] });
    else group.items.push(item);
  }
  const blocked: string[] = [];
  for (const { rel, items: group } of byTarget.values()) {
    if (group.length < 2) continue;
    // 同一文件上的多个「合并写」项（例如按规则逐条创建 customData 规则）共享同一条计划目标；
    // 它们都声明保留已有内容，故不是互相覆盖，允许共存（执行时各自在锁内读-合并-写）。
    if (group.every((item) => item.mergeTarget === true)) continue;
    for (const item of group) {
      item.kind = 'Error';
      item.severity = 'error';
      item.detail = `target-conflict:${rel}`;
      item.description = text('adapter.pluginDataTargetConflict', { path: rel });
    }
    blocked.push(rel);
  }
  return blocked;
}

/**
 * Q15 的第二半（用户可见结论）：本次导入有项没写成时，必须能读出「N 项失败、M 项已写入」。
 *
 * 为什么不能只给一个总数：用户若以为整包都没写，会去手工回滚，反而把已经写好的 M 项弄坏。
 * **只在正常返回路径调用** —— 失败整体回滚 / 终止并回滚两条路径会整笔撤销，那时说「其余已写入」是假话。
 * 计数只认 `plan.items`：`finalize` / `finalizeImport` 的伪结果项不在计划里，天然不会被算成「已写入」。
 *
 * @returns 没有失败项时 null（此时不该多一句话）
 */
export function planWriteOutcomeLine(
  plan: ImportPlan,
  executed: readonly ExecutedItem[],
  text: MsgFunc,
): string | null {
  const status = new Map(executed.map((e) => [e.itemId, e.status]));
  const failed = plan.items.filter((i) => status.get(i.id) === 'failed').length;
  if (failed === 0) return null;
  const written = plan.items.filter((i) => status.get(i.id) === 'ok').length;
  return text('import.partialWriteOutcome', { failed: String(failed), written: String(written) });
}
