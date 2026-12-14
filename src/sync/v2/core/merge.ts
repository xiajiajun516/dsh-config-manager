/**
 * Sync 2.0 合并引擎（WS-B）：按分区/文件类型选 handler，按对象路径做三方合并。
 *
 * 分层（为什么这么切）：
 * - **引擎级守卫**（本文件）：只处理"结构性"判定——两侧相同、单侧改动、单侧删除、
 *   祖先缺失。这一层不解析内容、不认识扩展名，所以它的结论对任何格式都成立。
 *   特别是 `delete-vs-modify` 与 `ancestor-missing` 在这里就地定格，**不下发给 handler**：
 *   下发了就必然有某个 handler 想"顺手猜一个"，而那正是 R-07 明确禁止的静默降级。
 * - **handler**（`core/handlers/`）：三侧都在、且都有实质改动时才被调用，负责内容级合并。
 *
 * R-04（叶级裁决不得整区吞掉）在本文件的落点是 `mergeFileSet`：逐路径独立裁决、
 * 独立记冲突；某个文件冲突时**只**把它自己从 `files` 里排除，其余文件照常产出合并结果。
 * 不存在"整区有一个冲突就整区不落盘"的回退路径。
 */
import type { MergeConflictReason, MergeHandler, MergeOutcome, ObjectPath } from '../contracts.ts';
import { buildConflictBundle, bytesContent, hashBytes } from './handlers/conflict.ts';
import type { ConflictDetail, MergeConflictBundle } from './handlers/conflict.ts';
import { createJsonFieldsHandler } from './handlers/json-fields.ts';
import { createYamlHandler } from './handlers/structured-text.ts';
import { createTextHandler } from './handlers/text.ts';
import { createBinaryHandler } from './handlers/binary.ts';
import { createUnknownHandler } from './handlers/unknown.ts';
import { createPluginsJsonHandler, createWorkspacesJsonHandler } from './handlers/section-json.ts';
import type { GranularMergeHooks } from '../../workspace-merge.ts';

export type { ConflictDetail, MergeConflictBundle } from './handlers/conflict.ts';
export { hashBytes } from './handlers/conflict.ts';

/** 引擎级判定用的 pseudo handler id（handler 未参与时用）。 */
export const ENGINE_HANDLER_ID = 'engine';

/** 引擎级策略串（都必须是"可解释"的：说明为什么不用合并内容）。 */
export const ENGINE_STRATEGY = {
  identical: 'identical: both sides have the same bytes, adopt as-is',
  localOnlyChange: 'local-only-change: remote unchanged, use local',
  remoteOnlyChange: 'remote-only-change: local unchanged, use remote',
  noChange: 'no-change: all three sides are identical',
  oneSidedAdd: 'one-sided-add: only one side added, adopt as-is',
  followDelete: 'follow-delete: one side deleted while the other is unchanged, follow the delete',
} as const;

/** 一次对象合并的结果：谁裁决的 + 裁决本身。 */
export interface MergeObjectResult {
  handlerId: string;
  outcome: MergeOutcome;
}

/** 合并请求。 */
export interface MergeRequest {
  path: ObjectPath;
  base?: Uint8Array;
  local?: Uint8Array;
  remote?: Uint8Array;
  hint?: { mime?: string };
}

function isDefined(value: Uint8Array | undefined): value is Uint8Array {
  return value !== undefined;
}

function bytesEqualLoose(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * 默认 handler 链：按 priority 降序。
 *
 * 顺序即语义：`.json` 必须先于 `text-3way`（否则字段级冲突会被行级合并糊成"能合"），
 * `unknown-safe` 必须最后（它无条件 claim）。`unmergeable` 不再往下落——
 * "解析失败"是终点结论，不是"换个 handler 再试"。
 */
export function createDefaultHandlerChain(options?: {
  readonly pluginsMergeHooks?: GranularMergeHooks;
}): MergeHandler[] {
  return [
    createWorkspacesJsonHandler(),
    createPluginsJsonHandler(options?.pluginsMergeHooks),
    createJsonFieldsHandler(),
    createYamlHandler(),
    createTextHandler(),
    createBinaryHandler(),
    createUnknownHandler(),
  ].sort((a, b) => b.priority - a.priority);
}

/** 选中第一个能处理该路径的 handler；链为空或无匹配时抛错（不静默跳过文件）。 */
export function selectHandler(chain: readonly MergeHandler[], path: ObjectPath, hint?: { mime?: string }): MergeHandler {
  for (const handler of chain) {
    if (handler.canHandle(path, hint)) return handler;
  }
  throw new Error(`no handler in the merge chain can handle ${path} (the chain must include the unknown-safe fallback)`);
}

/**
 * 合并单个对象。
 *
 * 守卫顺序是刻意的：先判"两侧相同"（最便宜且永远正确），再判单侧改动，
 * 再判删除，最后才承认"双方都改了"并交给 handler。
 */
export async function mergeObject(
  request: MergeRequest,
  chain: readonly MergeHandler[] = createDefaultHandlerChain(),
): Promise<MergeObjectResult> {
  const { path, base, local, remote, hint } = request;

  if (!isDefined(local) && !isDefined(remote)) {
    return { handlerId: ENGINE_HANDLER_ID, outcome: { kind: 'deleted' } };
  }

  if (isDefined(local) && isDefined(remote) && bytesEqualLoose(local, remote)) {
    return { handlerId: ENGINE_HANDLER_ID, outcome: { kind: 'merged', bytes: local, strategy: ENGINE_STRATEGY.identical } };
  }

  if (!isDefined(local) || !isDefined(remote)) {
    // 上面已排除「两侧都缺」，所以这里恰好只有一侧缺席。
    const present = local === undefined ? remote : local;
    if (present === undefined) {
      // 不可达（两侧都缺已在前面返回）；写成显式分支而不是断言，避免把类型收窄当运行时保证。
      return { handlerId: ENGINE_HANDLER_ID, outcome: { kind: 'deleted' } };
    }
    const absentSide: 'local' | 'remote' = local === undefined ? 'local' : 'remote';
    if (!isDefined(base)) {
      // 一侧新增、另一侧没有：直接采用（没有"合并"这回事）。
      return {
        handlerId: ENGINE_HANDLER_ID,
        outcome: { kind: 'merged', bytes: present, strategy: ENGINE_STRATEGY.oneSidedAdd },
      };
    }
    if (bytesEqualLoose(present, base)) {
      // 缺席的一方删掉了，留下的一方没动过 ⇒ 跟随删除。
      return { handlerId: ENGINE_HANDLER_ID, outcome: { kind: 'deleted' } };
    }
    const detail = buildDeleteVsModifyDetail(path, base, local, remote, absentSide);
    return {
      handlerId: ENGINE_HANDLER_ID,
      outcome: { kind: 'conflict', reason: 'delete-vs-modify', detail },
    };
  }

  // 到这里两侧都在。
  if (isDefined(base)) {
    const localUnchanged = bytesEqualLoose(local, base);
    const remoteUnchanged = bytesEqualLoose(remote, base);
    if (localUnchanged && remoteUnchanged) {
      return { handlerId: ENGINE_HANDLER_ID, outcome: { kind: 'merged', bytes: local, strategy: ENGINE_STRATEGY.noChange } };
    }
    if (localUnchanged) {
      return { handlerId: ENGINE_HANDLER_ID, outcome: { kind: 'merged', bytes: remote, strategy: ENGINE_STRATEGY.remoteOnlyChange } };
    }
    if (remoteUnchanged) {
      return { handlerId: ENGINE_HANDLER_ID, outcome: { kind: 'merged', bytes: local, strategy: ENGINE_STRATEGY.localOnlyChange } };
    }
  } else {
    // 两侧都新增且内容不同：没有共同祖先，按 R-07 显式报冲突，绝不做"两方合并"。
    const detail: MergeConflictBundle = buildConflictBundle(path, [
      {
        reason: 'both-modified-same-region',
        code: 'ancestor-missing',
        path,
        location: { kind: 'whole-file' },
        content: bytesContent(undefined, local, remote),
      },
    ]);
    return {
      handlerId: ENGINE_HANDLER_ID,
      outcome: { kind: 'conflict', reason: 'both-modified-same-region', detail },
    };
  }

  const handler = selectHandler(chain, path, hint);
  const outcome = await handler.merge({ path, base, local, remote });
  return { handlerId: handler.id, outcome };
}

function buildDeleteVsModifyDetail(
  path: ObjectPath,
  base: Uint8Array,
  local: Uint8Array | undefined,
  remote: Uint8Array | undefined,
  absentSide: 'local' | 'remote',
): MergeConflictBundle {
  const detail: ConflictDetail = {
    reason: 'delete-vs-modify',
    code: `delete-vs-modify:${absentSide}`,
    path,
    location: { kind: 'whole-file' },
    content: bytesContent(base, local, remote),
  };
  return buildConflictBundle(path, [detail]);
}

// ─────────────────────────────────────────────────────────────
// 批量合并（含重命名移动）
// ─────────────────────────────────────────────────────────────

/** 三方文件集合；`undefined` 表示该侧没有这个对象。 */
export interface MergeFileSetInput {
  base: ReadonlyMap<ObjectPath, Uint8Array>;
  local: ReadonlyMap<ObjectPath, Uint8Array>;
  remote: ReadonlyMap<ObjectPath, Uint8Array>;
}

/** 识别出的重命名。 */
export interface DetectedRename {
  from: ObjectPath;
  to: ObjectPath;
  side: 'local' | 'remote' | 'both';
}

/** 单个文件的裁决记录。 */
export interface MergeFileOutcome {
  path: ObjectPath;
  handlerId: string;
  outcome: MergeOutcome;
}

/** 批量合并结果。 */
export interface MergeSetResult {
  /** 可以落盘的合并结果（冲突/不可合并的路径**不在这里**，但别的路径不受影响，R-04）。 */
  files: Map<ObjectPath, Uint8Array>;
  outcomes: MergeFileOutcome[];
  conflicts: MergeFileOutcome[];
  unmergeable: MergeFileOutcome[];
  renames: DetectedRename[];
  deleted: ObjectPath[];
}

/**
 * 单侧重命名识别：base 有的路径在该侧消失，同时该侧出现一个 base 里没有、
 * 且内容 hash 与 base 那份**完全相同**的新路径。
 *
 * 只在"唯一候选"时认定：一个 hash 对上多个新路径时不猜（重命名无法确定），
 * 交给后续按"删除 + 新增"处理。
 */
function detectRenames(
  base: ReadonlyMap<ObjectPath, Uint8Array>,
  side: ReadonlyMap<ObjectPath, Uint8Array>,
): DetectedRename[] {
  const addedByHash = new Map<string, ObjectPath[]>();
  for (const [path, bytes] of side) {
    if (base.has(path)) continue;
    const hash = hashBytes(bytes);
    const list = addedByHash.get(hash);
    if (list === undefined) addedByHash.set(hash, [path]);
    else list.push(path);
  }
  const removedByHash = new Map<string, ObjectPath[]>();
  for (const [path, bytes] of base) {
    if (side.has(path)) continue;
    const hash = hashBytes(bytes);
    const list = removedByHash.get(hash);
    if (list === undefined) removedByHash.set(hash, [path]);
    else list.push(path);
  }
  const renames: DetectedRename[] = [];
  for (const [hash, removedPaths] of removedByHash) {
    // BUG-19：必须满足 1-to-1 双射（唯一源 + 唯一目标）；多源同哈希时不猜谁改名成了谁。
    if (removedPaths.length !== 1) continue;
    const candidates = addedByHash.get(hash);
    if (candidates === undefined || candidates.length !== 1) continue;
    const from = removedPaths[0];
    const target = candidates[0];
    if (from === undefined || target === undefined) continue;
    renames.push({ from, to: target, side: 'local' });
  }
  return renames;
}

/**
 * 把已确认无碰撞的重命名应用到三方映射上（BUG-19）：
 * - 发起重命名的一侧已经把对象放在 `to`、移除了 `from`；
 * - 因此对齐需要把 `baseSide` 以及**对侧**（单侧重命名时）的 `from` 搬到 `to`，
 *   后续逐路径 `mergeObject` 才能在同一 `to` 路径上把对侧的内容修改合并进来。
 */
function applyRenames(
  baseSide: Map<ObjectPath, Uint8Array>,
  localSide: Map<ObjectPath, Uint8Array>,
  remoteSide: Map<ObjectPath, Uint8Array>,
  renames: readonly DetectedRename[],
): void {
  const moveEntry = (map: Map<ObjectPath, Uint8Array>, from: ObjectPath, to: ObjectPath): void => {
    if (!map.has(from) || map.has(to)) return;
    const bytes = map.get(from);
    map.delete(from);
    if (bytes !== undefined) map.set(to, bytes);
  };
  for (const rename of renames) {
    moveEntry(baseSide, rename.from, rename.to);
    if (rename.side === 'local') {
      moveEntry(remoteSide, rename.from, rename.to);
    } else if (rename.side === 'remote') {
      moveEntry(localSide, rename.from, rename.to);
    }
  }
}

/**
 * 批量三方合并。
 *
 * 步骤：①两侧各识别重命名；②同一 base 路径被两侧改到不同目标 ⇒ `both-renamed-differently`
 * 冲突（并按"未裁决"处理，不参与后续逐文件合并）；③把两侧映射按重命名对齐后，逐路径调用
 * `mergeObject`；④逐条记录结果。
 *
 * 重要性质（R-04 的落点）：第 ③ 步是**逐路径独立**的。某个文件冲突只会让该路径缺席
 * `files`，不会影响其他路径的合并结果，也不会把整个分区回退成"不落盘"。
 */
export async function mergeFileSet(
  input: MergeFileSetInput,
  chain: readonly MergeHandler[] = createDefaultHandlerChain(),
): Promise<MergeSetResult> {
  const localRenames = detectRenames(input.base, input.local);
  const remoteRenames = detectRenames(input.base, input.remote);

  const renames: DetectedRename[] = [];
  const blocked = new Set<ObjectPath>();
  const renameConflicts: MergeFileOutcome[] = [];

  const byFrom = new Map<ObjectPath, { local?: ObjectPath; remote?: ObjectPath }>();
  for (const rename of localRenames) {
    const entry = byFrom.get(rename.from) ?? {};
    entry.local = rename.to;
    byFrom.set(rename.from, entry);
  }
  for (const rename of remoteRenames) {
    const entry = byFrom.get(rename.from) ?? {};
    entry.remote = rename.to;
    byFrom.set(rename.from, entry);
  }

  for (const [from, targets] of byFrom) {
    if (targets.local !== undefined && targets.remote !== undefined) {
      if (targets.local === targets.remote) {
        renames.push({ from, to: targets.local, side: 'both' });
        continue;
      }
      const baseBytes = input.base.get(from);
      const localBytes = input.local.get(targets.local);
      const remoteBytes = input.remote.get(targets.remote);
      // 三个路径都要进冲突明细：裁决者需要同时看到"原路径被谁删了、两个目标各在哪一侧"，
      // 只记 from 会让 l.md / r.md 在 review 里凭空出现又无解释。
      const detail = buildConflictBundle(from, [
        {
          reason: 'both-renamed-differently',
          code: 'rename-target-diverged:origin',
          path: from,
          location: { kind: 'whole-file' },
          content: bytesContent(baseBytes, localBytes, remoteBytes),
        },
        {
          reason: 'both-renamed-differently',
          code: 'rename-target-diverged:target',
          path: targets.local,
          location: { kind: 'whole-file' },
          content: bytesContent(undefined, localBytes, undefined),
        },
        {
          reason: 'both-renamed-differently',
          code: 'rename-target-diverged:target',
          path: targets.remote,
          location: { kind: 'whole-file' },
          content: bytesContent(undefined, undefined, remoteBytes),
        },
      ]);
      renameConflicts.push({
        path: from,
        handlerId: ENGINE_HANDLER_ID,
        outcome: { kind: 'conflict', reason: 'both-renamed-differently', detail },
      });
      blocked.add(from);
      blocked.add(targets.local);
      blocked.add(targets.remote);
      continue;
    }
    const to = targets.local ?? targets.remote;
    if (to === undefined) continue;
    renames.push({ from, to, side: targets.local !== undefined ? 'local' : 'remote' });
  }

  // BUG-19：目标碰撞校验（两不同源撞同一目标，或单侧重命名目标已被对侧独立文件占用）
  const byTo = new Map<ObjectPath, DetectedRename[]>();
  for (const rename of renames) {
    const list = byTo.get(rename.to);
    if (list === undefined) byTo.set(rename.to, [rename]);
    else list.push(rename);
  }
  const effectiveRenames: DetectedRename[] = [];
  for (const [to, group] of byTo) {
    if (group.length > 1) {
      const details: ConflictDetail[] = group.map((item) => ({
        reason: 'both-renamed-differently',
        code: 'rename-target-collision:origin',
        path: item.from,
        location: { kind: 'whole-file' },
        content: bytesContent(
          input.base.get(item.from),
          item.side === 'local' ? input.local.get(to) : input.local.get(item.from),
          item.side === 'remote' ? input.remote.get(to) : input.remote.get(item.from),
        ),
      }));
      details.push({
        reason: 'both-renamed-differently',
        code: 'rename-target-collision:target',
        path: to,
        location: { kind: 'whole-file' },
        content: bytesContent(input.base.get(to), input.local.get(to), input.remote.get(to)),
      });
      renameConflicts.push({
        path: to,
        handlerId: ENGINE_HANDLER_ID,
        outcome: { kind: 'conflict', reason: 'both-renamed-differently', detail: buildConflictBundle(to, details) },
      });
      blocked.add(to);
      for (const item of group) blocked.add(item.from);
      continue;
    }
    const only = group[0]!;
    const occupiedOnOtherSide =
      (only.side === 'local' && input.remote.has(to))
      || (only.side === 'remote' && input.local.has(to));
    if (occupiedOnOtherSide) {
      const detail = buildConflictBundle(to, [
        {
          reason: 'both-renamed-differently',
          code: 'rename-target-collision:origin',
          path: only.from,
          location: { kind: 'whole-file' },
          content: bytesContent(
            input.base.get(only.from),
            input.local.get(only.from),
            input.remote.get(only.from),
          ),
        },
        {
          reason: 'both-renamed-differently',
          code: 'rename-target-collision:occupied',
          path: to,
          location: { kind: 'whole-file' },
          content: bytesContent(input.base.get(to), input.local.get(to), input.remote.get(to)),
        },
      ]);
      renameConflicts.push({
        path: to,
        handlerId: ENGINE_HANDLER_ID,
        outcome: { kind: 'conflict', reason: 'both-renamed-differently', detail },
      });
      blocked.add(only.from);
      blocked.add(to);
      continue;
    }
    effectiveRenames.push(only);
  }

  const baseSide = new Map(input.base);
  const localSide = new Map(input.local);
  const remoteSide = new Map(input.remote);
  applyRenames(baseSide, localSide, remoteSide, effectiveRenames);

  const paths = new Set<ObjectPath>([...baseSide.keys(), ...localSide.keys(), ...remoteSide.keys()]);
  const outcomes: MergeFileOutcome[] = [];
  const conflicts: MergeFileOutcome[] = [...renameConflicts];
  const unmergeable: MergeFileOutcome[] = [];
  const files = new Map<ObjectPath, Uint8Array>();
  const deleted: ObjectPath[] = [];
  for (const rename of effectiveRenames) {
    if (!localSide.has(rename.from) && !remoteSide.has(rename.from)) {
      deleted.push(rename.from);
    }
  }

  for (const path of [...paths].sort()) {
    if (blocked.has(path)) continue;
    const result = await mergeObject(
      { path, base: baseSide.get(path), local: localSide.get(path), remote: remoteSide.get(path) },
      chain,
    );
    const entry: MergeFileOutcome = { path, handlerId: result.handlerId, outcome: result.outcome };
    outcomes.push(entry);
    switch (result.outcome.kind) {
      case 'merged':
        files.set(path, result.outcome.bytes);
        break;
      case 'deleted':
        deleted.push(path);
        break;
      case 'conflict':
        conflicts.push(entry);
        break;
      case 'unmergeable':
        unmergeable.push(entry);
        break;
      default: {
        const exhaustive: never = result.outcome;
        throw new Error(`unknown merge outcome: ${String(exhaustive)}`);
      }
    }
  }

  return { files, outcomes, conflicts, unmergeable, renames: effectiveRenames, deleted };
}

/** 从 outcomes 里取某条路径的裁决（诊断/测试用）。 */
export function outcomeFor(result: MergeSetResult, path: ObjectPath): MergeFileOutcome | undefined {
  return result.outcomes.find((entry) => entry.path === path);
}

/** 冲突的契约原因（便于上层只关心 reason）。 */
export function conflictReasonOf(entry: MergeFileOutcome): MergeConflictReason | undefined {
  return entry.outcome.kind === 'conflict' ? entry.outcome.reason : undefined;
}
