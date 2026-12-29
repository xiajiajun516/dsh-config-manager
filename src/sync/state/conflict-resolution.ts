/**
 * Sync 2.0 冲突三段式裁决模块（BUG-11 / T3）。
 *
 * 三段式硬约束（T3 改造后）：
 * 1. `list()` / `preview` 产出确定性 `planId`（覆盖 `path` + `reason` + 三侧 hash）；
 * 2. `resolve({ path, choice, planId })` 必须在写门内重读冲突记录、重算 `planId` 并比对；
 *    随后用冻结契约的 `LocalObjectIndex.query(path)` 复核当前本机事实仍等于记录三元组，
 *    给出远端观测时同样复核远端事实；任一侧变化即抛 `conflict-plan-changed`
 *    （路由翻 HTTP 409），绝不把旧确认套到新盘面；
 * 3. resolve **只写 durable intent**（`resolved-pending`）并返回 `state:'pending'`，
 *    不做任何用户文件/远端写入 —— 真正的本机/远端/manifest 变更由执行器下一轮
 *    re-observe / reconcile 消费 pending 时经 landed + manifest CAS 完成（§2.4）。
 *
 * 状态转移（record / setPending / convergePath）全部在 `conflict-store` 的串行写门内完成；
 * 本模块只做校验与意图组装。
 */
import type { ContentHash, ObjectPath } from '../contracts.ts';
import {
  SyncV2NotFoundError,
  computeConflictPlanId,
} from '../view-types.ts';
import type {
  SyncV2ConflictBatchChoice,
  SyncV2ConflictBatchFailed,
  SyncV2ConflictBatchItem,
  SyncV2ConflictBatchResult,
  SyncV2ConflictResolutionChoice,
  SyncV2ConflictResolveResult,
  SyncV2ConflictSummary,
} from '../view-types.ts';
import type {
  ConflictResolutionIntent,
  StoredConflictRecordV2,
  SyncV2ConflictStore,
} from './conflict-store.ts';

/**
 * 本模块只需要 `LocalObjectIndex.query` 的判别事实子集；与冻结契约的
 * `LocalObjectObservation` / `LocalObjectIndex` 结构性兼容，但不直接 import
 * `repair-contracts.ts`（避免 state → repair-contracts → engine → state 的依赖环）。
 */
export type ConflictLocalObservation =
  | { readonly kind: 'found'; readonly hash: ContentHash }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'inaccessible'; readonly reason: string }
  | { readonly kind: 'invalid-path'; readonly reason: string }
  | { readonly kind: 'scan-failed'; readonly reason: string };

export interface ConflictLocalIndex {
  query(path: string): Promise<ConflictLocalObservation>;
}

export type SyncV2ConflictResolveErrorCode =
  | 'conflict-plan-changed'
  | 'conflict-choice-invalid'
  | 'conflict-resolve-unavailable';

export class SyncV2ConflictResolveError extends Error {
  readonly code: SyncV2ConflictResolveErrorCode;

  constructor(code: SyncV2ConflictResolveErrorCode, detail: string, options?: { cause?: unknown }) {
    super(`sync-v2-conflict:${code}: ${detail}`, options);
    this.name = 'SyncV2ConflictResolveError';
    this.code = code;
  }
}

/**
 * 当前远端事实（用于 resolve 写门内的三元组复核）。
 *
 * 缺省（未注入）时 resolve 只复核本机事实；执行器下一轮消费 pending 时仍会 re-observe
 * 远端并在变化时 supersede 重开（§2.4），绝不覆盖新远端。
 */
export type ConflictRemoteObservation =
  | { readonly kind: 'found'; readonly hash: string }
  | { readonly kind: 'absent' }
  | { readonly kind: 'undetermined'; readonly reason?: string };

/** 一次批量裁决的远端快照：整批只观察一次。 */
export type ConflictRemoteSnapshot =
  | { readonly kind: 'ok'; readonly hashes: ReadonlyMap<ObjectPath, string | null> }
  | { readonly kind: 'undetermined'; readonly reason?: string };

export type ConflictResolvedState = 'pending' | 'converged';

export interface SyncV2ConflictResolverDeps {
  readonly conflictStore: SyncV2ConflictStore;
  /** T2 冻结契约的本机事实源；缺省时 resolve 以 `conflict-resolve-unavailable` 失败（fail-closed）。 */
  readonly localObjectIndex?: ConflictLocalIndex;
  /** 可选远端观测：给出后 resolve 会校验远端事实仍等于记录 remote 侧。 */
  readonly observeRemote?: (path: ObjectPath) => Promise<ConflictRemoteObservation>;
  /** 批量远端快照：一次观测覆盖整批路径（resolveMany 优先使用；缺省时退回逐路径 observeRemote）。 */
  readonly observeRemoteSnapshot?: (paths: readonly ObjectPath[]) => Promise<ConflictRemoteSnapshot>;
  /** 可选写门（T4A 合入后由 lock scope 注入；缺省依赖 route 写门 + store 自身写锁）。 */
  readonly withLock?: <T>(operation: string, run: () => Promise<T>) => Promise<T>;
  /**
   * 当前仅由技能服务提供、不在磁盘的旧虚拟技能对象路径（issue #220 后续）：
   * v0.17.0 把这批虚拟技能当成真实 local 对象写进了冲突记录；v2 物理收窄后本地索引
   * 只能读出 not-found，旧 open 记录会永久卡在 plan-changed（点裁决无反应）。
   * list/resolve 时清理这批旧记录，让下一轮同步按 #220 把它作为远端条目物化。
   */
  readonly listIgnoredVirtualSkillPaths?: () => Promise<ReadonlySet<ObjectPath>>;
  readonly now?: () => number;
}

export interface SyncV2ConflictResolver {
  list(): Promise<readonly SyncV2ConflictSummary[]>;
  resolve(input: {
    readonly path: ObjectPath;
    readonly choice: SyncV2ConflictResolutionChoice;
    readonly planId: string;
  }): Promise<
    SyncV2ConflictResolveResult & {
      readonly state: ConflictResolvedState;
      readonly conflictId: string;
    }
  >;
  /** 批量裁决：一次锁/一次远端快照/一次冲突库写；逐项返回 applied/failed。 */
  resolveMany(input: {
    readonly items: readonly SyncV2ConflictBatchItem[];
    readonly choice: SyncV2ConflictBatchChoice;
  }): Promise<SyncV2ConflictBatchResult>;
}

export function planIdOfStoredConflict(record: {
  readonly path: ObjectPath;
  readonly reason: StoredConflictRecordV2['reason'];
  readonly ancestor?: StoredConflictRecordV2['ancestor'];
  readonly local?: StoredConflictRecordV2['local'];
  readonly remote?: StoredConflictRecordV2['remote'];
}): string {
  return computeConflictPlanId({
    path: record.path,
    reason: record.reason,
    ancestorHash: record.ancestor?.hash ?? null,
    localHash: record.local?.hash ?? null,
    remoteHash: record.remote?.hash ?? null,
  });
}

function observationHash(observation: ConflictLocalObservation, path: string): string | null {
  if (observation.kind === 'found') return observation.hash;
  if (observation.kind === 'not-found') return null;
  const detail =
    observation.kind === 'inaccessible'
      ? `inaccessible:${observation.reason}`
      : observation.kind === 'invalid-path'
        ? `invalid-path:${observation.reason}`
        : `scan-failed:${observation.reason}`;
  throw new SyncV2ConflictResolveError(
    'conflict-resolve-unavailable',
    `${path}: local object fact is undetermined (${detail})`,
  );
}

function isLocalFactAcceptable(
  choice: SyncV2ConflictResolutionChoice,
  currentLocalHash: string | null,
  recordedLocalHash: string | null,
): boolean {
  if (currentLocalHash === recordedLocalHash) return true;
  // issue #247：keep-local 的权威方是本机；只要远端未变且本机仍是非空文件（未发生存在性反转），
  // 允许本机内容更新（L -> L2），以当前本机最新态作为目标态。
  return choice === 'keep-local' && recordedLocalHash !== null && currentLocalHash !== null;
}

function buildPendingIntent(
  stored: StoredConflictRecordV2,
  choice: SyncV2ConflictResolutionChoice,
  planId: string,
  currentLocalHash: string | null,
  requestedAt: string,
): ConflictResolutionIntent {
  const localSide =
    currentLocalHash === (stored.local?.hash ?? null)
      ? stored.local
      : currentLocalHash === null
        ? undefined
        : { hash: currentLocalHash as ContentHash, modifiedAt: stored.local?.modifiedAt ?? null };
  return {
    choice,
    planId,
    conflictId: stored.conflictId,
    recordedTriple: {
      reason: stored.reason,
      ancestor: stored.ancestor,
      local: localSide,
      remote: stored.remote,
    },
    requestedAt,
  };
}

function assertChoiceValid(
  record: StoredConflictRecordV2,
  choice: SyncV2ConflictResolutionChoice,
): void {
  // 目标状态语义：keep-local 的目标是本机记录状态（可能是 absent → 删远端），
  // use-remote 的目标是远端记录状态（可能是 absent → 删本机），delete 的目标恒为 absent。
  // 单侧缺席不是拒绝理由；三种 choice 都在任意真实冲突上定义了明确目标。
  if (choice === 'keep-local' || choice === 'use-remote' || choice === 'delete') return;
  throw new SyncV2ConflictResolveError(
    'conflict-choice-invalid',
    `${record.path}: unsupported choice: ${String(choice)}`,
  );
}

export function createSyncV2ConflictResolver(deps: SyncV2ConflictResolverDeps): SyncV2ConflictResolver {
  const now = deps.now ?? Date.now;
  const ignoredVirtualPaths = async (): Promise<ReadonlySet<ObjectPath>> => {
    if (deps.listIgnoredVirtualSkillPaths === undefined) return new Set();
    try {
      return await deps.listIgnoredVirtualSkillPaths();
    } catch {
      // 服务读不出时不得误清记录：退化为没有忽略集合，交给正常状态机处理
      return new Set();
    }
  };
  const isStaleVirtualSkillConflict = (
    record: StoredConflictRecordV2,
    ignored: ReadonlySet<ObjectPath>,
  ): boolean => record.state === 'open' && ignored.has(record.path);

  return {
    async list(): Promise<readonly SyncV2ConflictSummary[]> {
      let records = await deps.conflictStore.list();
      const ignored = await ignoredVirtualPaths();
      const stale = records.filter((record) => isStaleVirtualSkillConflict(record, ignored));
      if (stale.length > 0) {
        for (const record of stale) await deps.conflictStore.resolve(record.path);
        records = await deps.conflictStore.list();
      }
      return records.map((rec): SyncV2ConflictSummary => ({
        path: rec.path,
        reason: rec.reason,
        detectedAt: rec.detectedAt,
        planId: planIdOfStoredConflict(rec),
        ancestorHash: rec.ancestor?.hash ?? null,
        localHash: rec.local?.hash ?? null,
        remoteHash: rec.remote?.hash ?? null,
        conflictId: rec.conflictId,
        state: rec.state,
        ...(rec.sectionId === undefined ? {} : { sectionId: rec.sectionId }),
      }));
    },

    async resolve(input) {
      const execute = async () => {
        const stored = await deps.conflictStore.get(input.path);
        if (stored === null) {
          throw new SyncV2NotFoundError(`sync-v2-conflict:not-found: ${input.path}`);
        }
        if (isStaleVirtualSkillConflict(stored, await ignoredVirtualPaths())) {
          await deps.conflictStore.resolve(input.path);
          throw new SyncV2NotFoundError(`sync-v2-conflict:not-found: ${input.path}`);
        }
        const currentPlanId = planIdOfStoredConflict(stored);
        if (currentPlanId !== input.planId) {
          throw new SyncV2ConflictResolveError(
            'conflict-plan-changed',
            `${input.path}: expected ${input.planId}, actual ${currentPlanId}`,
          );
        }
        assertChoiceValid(stored, input.choice);

        if (deps.localObjectIndex === undefined) {
          throw new SyncV2ConflictResolveError(
            'conflict-resolve-unavailable',
            `${input.path}: localObjectIndex is not wired`,
          );
        }
        let observation: ConflictLocalObservation;
        try {
          observation = await deps.localObjectIndex.query(input.path);
        } catch (error) {
          throw new SyncV2ConflictResolveError(
            'conflict-resolve-unavailable',
            `${input.path}: local object fact query failed`,
            { cause: error },
          );
        }
        const currentLocalHash = observationHash(observation, input.path);
        const recordedLocalHash = stored.local?.hash ?? null;
        if (!isLocalFactAcceptable(input.choice, currentLocalHash, recordedLocalHash)) {
          throw new SyncV2ConflictResolveError(
            'conflict-plan-changed',
            `${input.path}: local object no longer matches the recorded conflict triple`,
          );
        }

        if (deps.observeRemote !== undefined) {
          let remote: ConflictRemoteObservation;
          try {
            remote = await deps.observeRemote(input.path);
          } catch (error) {
            throw new SyncV2ConflictResolveError(
              'conflict-resolve-unavailable',
              `${input.path}: remote object observation failed`,
              { cause: error },
            );
          }
          let currentRemoteHash: string | null;
          if (remote.kind === 'found') currentRemoteHash = remote.hash;
          else if (remote.kind === 'absent') currentRemoteHash = null;
          else {
            throw new SyncV2ConflictResolveError(
              'conflict-resolve-unavailable',
              `${input.path}: remote object fact is undetermined (${remote.reason ?? 'unknown'})`,
            );
          }
          if (currentRemoteHash !== (stored.remote?.hash ?? null)) {
            throw new SyncV2ConflictResolveError(
              'conflict-plan-changed',
              `${input.path}: remote object no longer matches the recorded conflict triple`,
            );
          }
        }

        const requestedAt = new Date(now()).toISOString();
        const intent = buildPendingIntent(stored, input.choice, currentPlanId, currentLocalHash, requestedAt);
        const result = await deps.conflictStore.setPending(input.path, intent, {
          planId: currentPlanId,
        });
        if (result.kind === 'not-found') {
          throw new SyncV2NotFoundError(`sync-v2-conflict:not-found: ${input.path}`);
        }
        if (result.kind === 'plan-changed') {
          throw new SyncV2ConflictResolveError(
            'conflict-plan-changed',
            `${input.path}: expected ${input.planId}, actual ${result.actualPlanId}`,
          );
        }
        return {
          path: input.path,
          choice: input.choice,
          planId: currentPlanId,
          resolvedAt: requestedAt,
          state: 'pending' as const,
          conflictId: result.record.conflictId,
        };
      };

      if (deps.withLock === undefined) return await execute();
      return await deps.withLock('sync-v2-conflict-resolve', execute);
    },

    async resolveMany(input) {
      const execute = async (): Promise<SyncV2ConflictBatchResult> => {
        const choice = input.choice;
        if (choice !== 'keep-local' && choice !== 'use-remote') {
          throw new SyncV2ConflictResolveError('conflict-choice-invalid', `unsupported batch choice: ${String(choice)}`);
        }
        if (deps.localObjectIndex === undefined) {
          throw new SyncV2ConflictResolveError('conflict-resolve-unavailable', 'localObjectIndex is not wired');
        }
        const requestedAt = new Date(now()).toISOString();
        const storedList = await deps.conflictStore.list();
        const byPath = new Map(storedList.map((record) => [record.path, record] as const));
        const ignored = await ignoredVirtualPaths();
        const failed: SyncV2ConflictBatchFailed[] = [];

        // 整批只取一份远端快照；观察失败/不可判定整批 fail-closed，零写入。
        let remoteHashes: ReadonlyMap<ObjectPath, string | null> | undefined;
        const needRemote = deps.observeRemoteSnapshot !== undefined || deps.observeRemote !== undefined;
        if (needRemote) {
          if (deps.observeRemoteSnapshot !== undefined) {
            const snapshot = await deps.observeRemoteSnapshot(input.items.map((item) => item.path));
            if (snapshot.kind !== 'ok') {
              throw new SyncV2ConflictResolveError(
                'conflict-resolve-unavailable',
                `remote object facts are undetermined (${snapshot.reason ?? 'remote-observe-failed'})`,
              );
            }
            remoteHashes = snapshot.hashes;
          } else if (deps.observeRemote !== undefined) {
            const map = new Map<ObjectPath, string | null>();
            for (const item of input.items) {
              const observation = await deps.observeRemote(item.path);
              if (observation.kind === 'undetermined') {
                throw new SyncV2ConflictResolveError(
                  'conflict-resolve-unavailable',
                  `${item.path}: remote object facts are undetermined (${observation.reason ?? 'remote-observe-failed'})`,
                );
              }
              map.set(item.path, observation.kind === 'found' ? observation.hash : null);
            }
            remoteHashes = map;
          }
        }

        const toWrite: Array<{
          path: ObjectPath;
          intent: ConflictResolutionIntent;
          expected: { readonly planId: string };
          choice: SyncV2ConflictResolutionChoice;
        }> = [];
        const seen = new Set<ObjectPath>();
        for (const item of input.items) {
          if (seen.has(item.path)) {
            failed.push({ path: item.path, reason: 'plan-changed' });
            continue;
          }
          seen.add(item.path);
          const stored = byPath.get(item.path);
          if (stored === undefined) {
            failed.push({ path: item.path, reason: 'not-found' });
            continue;
          }
          if (isStaleVirtualSkillConflict(stored, ignored)) {
            await deps.conflictStore.resolve(item.path);
            failed.push({ path: item.path, reason: 'not-found' });
            continue;
          }
          const currentPlanId = planIdOfStoredConflict(stored);
          if (currentPlanId !== item.planId) {
            failed.push({ path: item.path, reason: 'plan-changed' });
            continue;
          }
          try {
            assertChoiceValid(stored, choice);
          } catch {
            failed.push({ path: item.path, reason: 'choice-invalid' });
            continue;
          }
          let observation: ConflictLocalObservation;
          try {
            observation = await deps.localObjectIndex.query(item.path);
          } catch {
            failed.push({ path: item.path, reason: 'unavailable' });
            continue;
          }
          let currentLocalHash: string | null;
          try {
            currentLocalHash = observationHash(observation, item.path);
          } catch {
            failed.push({ path: item.path, reason: 'unavailable' });
            continue;
          }
          if (!isLocalFactAcceptable(choice, currentLocalHash, stored.local?.hash ?? null)) {
            failed.push({ path: item.path, reason: 'plan-changed' });
            continue;
          }
          if (remoteHashes !== undefined) {
            const remoteKnown = remoteHashes.has(item.path);
            const currentRemoteHash = remoteKnown ? (remoteHashes.get(item.path) ?? null) : null;
            if (!remoteKnown || currentRemoteHash !== (stored.remote?.hash ?? null)) {
              failed.push({ path: item.path, reason: 'plan-changed' });
              continue;
            }
          }
          toWrite.push({
            path: item.path,
            choice,
            expected: { planId: currentPlanId },
            intent: buildPendingIntent(stored, choice, currentPlanId, currentLocalHash, requestedAt),
          });
        }

        const applied: Array<{ path: ObjectPath; planId: string }> = [];
        if (toWrite.length > 0) {
          const writeResult = await deps.conflictStore.setPendingMany(
            toWrite.map((entry) => ({ path: entry.path, intent: entry.intent, expected: entry.expected })),
          );
          for (const entry of writeResult.applied) {
            applied.push({ path: entry.path, planId: entry.record.intent?.planId ?? '' });
          }
          for (const entry of writeResult.failed) {
            failed.push({ path: entry.path, reason: entry.reason });
          }
        }
        return { choice, requestedAt, applied, failed };
      };
      if (deps.withLock === undefined) return await execute();
      return await deps.withLock('sync-v2-conflict-resolve-batch', execute);
    },
  };
}
