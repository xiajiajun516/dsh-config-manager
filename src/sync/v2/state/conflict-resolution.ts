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

export type ConflictResolvedState = 'pending' | 'converged';

export interface SyncV2ConflictResolverDeps {
  readonly conflictStore: SyncV2ConflictStore;
  /** T2 冻结契约的本机事实源；缺省时 resolve 以 `conflict-resolve-unavailable` 失败（fail-closed）。 */
  readonly localObjectIndex?: ConflictLocalIndex;
  /** 可选远端观测：给出后 resolve 会校验远端事实仍等于记录 remote 侧。 */
  readonly observeRemote?: (path: ObjectPath) => Promise<ConflictRemoteObservation>;
  /** 可选写门（T4A 合入后由 lock scope 注入；缺省依赖 route 写门 + store 自身写锁）。 */
  readonly withLock?: <T>(operation: string, run: () => Promise<T>) => Promise<T>;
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

function assertChoiceValid(
  record: StoredConflictRecordV2,
  choice: SyncV2ConflictResolutionChoice,
): void {
  const localHash = record.local?.hash ?? null;
  const remoteHash = record.remote?.hash ?? null;
  if (choice === 'keep-local') {
    if (localHash === null) {
      throw new SyncV2ConflictResolveError(
        'conflict-choice-invalid',
        `${record.path}: cannot keep-local when local side is absent`,
      );
    }
    return;
  }
  if (choice === 'use-remote') {
    if (remoteHash === null) {
      throw new SyncV2ConflictResolveError(
        'conflict-choice-invalid',
        `${record.path}: cannot use-remote when remote side is absent`,
      );
    }
    return;
  }
  if (choice === 'delete') return;
  throw new SyncV2ConflictResolveError('conflict-choice-invalid', `unsupported choice: ${String(choice)}`);
}

export function createSyncV2ConflictResolver(deps: SyncV2ConflictResolverDeps): SyncV2ConflictResolver {
  const now = deps.now ?? Date.now;

  return {
    async list(): Promise<readonly SyncV2ConflictSummary[]> {
      const records = await deps.conflictStore.list();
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
      }));
    },

    async resolve(input) {
      const execute = async () => {
        const stored = await deps.conflictStore.get(input.path);
        if (stored === null) {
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
        if (currentLocalHash !== recordedLocalHash) {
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
        const intent: ConflictResolutionIntent = {
          choice: input.choice,
          planId: currentPlanId,
          conflictId: stored.conflictId,
          recordedTriple: {
            reason: stored.reason,
            ancestor: stored.ancestor,
            local: stored.local,
            remote: stored.remote,
          },
          requestedAt,
        };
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
  };
}
