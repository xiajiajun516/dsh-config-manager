/**
 * Sync 2.0 冲突三段式裁决模块（BUG-11）。
 *
 * 三段式硬约束：
 * 1. `list()` / `preview` 产出确定性 `planId`（覆盖 `path` + `reason` + 三侧 hash）；
 * 2. `resolve({ path, choice, planId })` 必须在写门内重读 `conflictStore`、重算 `planId` 并比对；
 *    盘面变化即抛 `conflict-plan-changed`（路由翻 HTTP 409），绝不把旧确认套到新盘面；
 * 3. `use-remote` 经 `restoreVersion(path, remoteHash, { current: localHash })` 带前置条件写盘，
 *    `delete` 经 `removeLocalObject(path, localHash)` 带前置条件删除，
 *    `keep-local` 校验本机侧存在后解除冲突标记（下一轮 push 即可同步本机版本）。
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
  SyncV2RestoreResult,
} from '../view-types.ts';
import type { StoredConflictRecord, SyncV2ConflictStore } from './conflict-store.ts';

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

export interface SyncV2ConflictResolverDeps {
  readonly conflictStore: SyncV2ConflictStore;
  readonly restoreVersion?: (
    path: ObjectPath,
    hash: ContentHash,
    expected?: { readonly current: ContentHash | null },
  ) => Promise<SyncV2RestoreResult>;
  readonly removeLocalObject?: (path: ObjectPath, expectedHash: ContentHash) => Promise<void>;
  readonly now?: () => number;
}

export interface SyncV2ConflictResolver {
  list(): Promise<readonly SyncV2ConflictSummary[]>;
  resolve(input: {
    readonly path: ObjectPath;
    readonly choice: SyncV2ConflictResolutionChoice;
    readonly planId: string;
  }): Promise<SyncV2ConflictResolveResult>;
}

export function planIdOfStoredConflict(record: StoredConflictRecord): string {
  return computeConflictPlanId({
    path: record.path,
    reason: record.reason,
    ancestorHash: record.ancestor?.hash ?? null,
    localHash: record.local?.hash ?? null,
    remoteHash: record.remote?.hash ?? null,
  });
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
      }));
    },

    async resolve(input): Promise<SyncV2ConflictResolveResult> {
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

      const localHash = stored.local?.hash ?? null;
      const remoteHash = stored.remote?.hash ?? null;
      let restoreResult: SyncV2RestoreResult | undefined;

      if (input.choice === 'keep-local') {
        if (localHash === null) {
          throw new SyncV2ConflictResolveError(
            'conflict-choice-invalid',
            `${input.path}: cannot keep-local when local side is absent`,
          );
        }
      } else if (input.choice === 'use-remote') {
        if (remoteHash === null) {
          throw new SyncV2ConflictResolveError(
            'conflict-choice-invalid',
            `${input.path}: cannot use-remote when remote side is absent`,
          );
        }
        if (deps.restoreVersion === undefined) {
          throw new SyncV2ConflictResolveError(
            'conflict-resolve-unavailable',
            `${input.path}: restoreVersion is not wired`,
          );
        }
        restoreResult = await deps.restoreVersion(input.path, remoteHash, { current: localHash });
      } else if (input.choice === 'delete') {
        if (localHash !== null) {
          if (deps.removeLocalObject === undefined) {
            throw new SyncV2ConflictResolveError(
              'conflict-resolve-unavailable',
              `${input.path}: removeLocalObject is not wired`,
            );
          }
          await deps.removeLocalObject(input.path, localHash);
        }
      } else {
        const exhaustive: never = input.choice;
        throw new SyncV2ConflictResolveError('conflict-choice-invalid', `unsupported choice: ${String(exhaustive)}`);
      }

      await deps.conflictStore.resolve(input.path);
      return {
        path: input.path,
        choice: input.choice,
        planId: currentPlanId,
        resolvedAt: new Date(now()).toISOString(),
        ...(restoreResult === undefined ? {} : { restore: restoreResult }),
      };
    },
  };
}
