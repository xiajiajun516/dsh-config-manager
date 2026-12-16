/**
 * Sync 2.0 对象级冲突事实存储（F-3 / T3）：`<syncDir>/v2/conflicts.json`。
 *
 * 职责：
 * - 执行器遇到对象级冲突时，把真实 `(ancestor, local, remote)` 三侧摘要落盘为 `open` 记录；
 * - 用户裁决只写 durable intent（`resolved-pending`），由执行器下一轮 re-observe / reconcile；
 * - 状态转移全部在本模块的串行写门内做读—改—写（record / setPending / convergePath），
 *   调用方不持有「读到旧记录 → 再写」的第二段窗口；
 * - 旧 v1 文件（`dcm-sync-v2-conflicts-v1`）按 `open` 读入；首次写回升级为 v2 之前先原子备份
 *   一份 `conflicts.v1.bak`。损坏文件（JSON 或 schema 不符）一律抛 `conflicts-corrupt`，
 *   且绝不覆盖原文件（R-03）。
 *
 * 记录形状来自冻结契约 `repair-contracts.ts` 的 `StoredConflictRecordV2`；
 * `StoredConflictRecord` 保留为旧调用/执行器上报用的输入形状（仅三侧事实）。
 */
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { atomicWriteFile } from '../../../utils/atomic-write.ts';
import { isENOENT } from '../../../utils/guards.ts';
import type { ContentHash, DeviceId, MergeConflictReason, ObjectPath } from '../contracts.ts';
import { computeConflictPlanId } from '../view-types.ts';
import type { StateWriteLockGuard } from './state-lock.ts';

/*
 * 下列冲突状态类型与冻结契约 `repair-contracts.ts` §3.2 逐字段一致（结构性兼容）。
 * 为什么不在本文件 import repair-contracts：该模块按 T0 契约反向 `import type` 了
 * `engine/runtime.ts` / `engine/executor.ts` / `engine/runner.ts`，state 层若引用它会在
 * depcruise 里形成 runtime → executor → conflict-store → repair-contracts → runtime 的环
 * （T0 自身注释也记录了同类环）。这里只复述形状，不改变冻结契约；类型兼容由测试保证。
 */
export type ConflictResolutionChoice = 'keep-local' | 'use-remote' | 'delete';
export interface ConflictSideRef {
  readonly hash: ContentHash | null;
  readonly modifiedAt: string | null;
}
export interface ConflictTripleRef {
  readonly reason: MergeConflictReason;
  readonly ancestor: ConflictSideRef | undefined;
  readonly local: ConflictSideRef | undefined;
  readonly remote: ConflictSideRef | undefined;
}
export interface ConflictResolutionIntent {
  readonly choice: ConflictResolutionChoice;
  readonly planId: string;
  readonly conflictId: string;
  readonly recordedTriple: ConflictTripleRef;
  readonly requestedAt: string;
  readonly requestedBy?: DeviceId;
}
export interface StoredConflictRecordV2 {
  readonly schemaVersion: 2;
  readonly conflictId: string;
  readonly path: ObjectPath;
  readonly reason: MergeConflictReason;
  readonly detectedAt: string;
  readonly ancestor?: ConflictSideRef;
  readonly local?: ConflictSideRef;
  readonly remote?: ConflictSideRef;
  readonly state: 'open' | 'resolved-pending';
  readonly intent?: ConflictResolutionIntent;
  readonly superseded?: {
    readonly choice: ConflictResolutionChoice;
    readonly planId: string;
    readonly at: string;
    readonly cause: 'state-changed' | 'new-conflict';
  };
}

export const CONFLICTS_FILE_NAME = 'conflicts.json' as const;
export const CONFLICTS_SCHEMA = 'dcm-sync-v2-conflicts-v2' as const;
/** 旧 v1 schema（兼容读入，不再是写出格式）。 */
export const CONFLICTS_SCHEMA_V1 = 'dcm-sync-v2-conflicts-v1' as const;
export const CONFLICTS_V1_BACKUP_FILE_NAME = 'conflicts.v1.bak' as const;

/** 旧调用/执行器上报用的冲突输入形状（三侧事实；落盘后补齐 v2 字段）。 */
export interface StoredConflictRecord {
  readonly path: ObjectPath;
  readonly reason: MergeConflictReason;
  readonly detectedAt: string;
  readonly ancestor?: ConflictSideRecord;
  readonly local?: ConflictSideRecord;
  readonly remote?: ConflictSideRecord;
}

export interface ConflictSideRecord {
  readonly hash: ContentHash | null;
  readonly modifiedAt: string | null;
}

/** 记录时把「旧 pending intent 记为 superseded」的原因（§3.2 冻结枚举）。 */
export type ConflictSupersedeCause = 'state-changed' | 'new-conflict';

/** `onPathConverged` 证据：本轮落地后两侧的真实摘要（null = 该侧不存在）。 */
export interface ConflictConvergenceEvidence {
  readonly localHash: ContentHash | null;
  readonly remoteHash: ContentHash | null;
  readonly reason?: string;
  /** 本轮收敛来自消费 durable intent（供 runtime 决定是否补远端 manifest 收尾）。 */
  readonly pending?: boolean;
  /** 该裁决是否可能改动远端（keep-local / delete 远端侧）。 */
  readonly remoteMayChange?: boolean;
}

export type SetPendingResult =
  | { readonly kind: 'ok'; readonly record: StoredConflictRecordV2 }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'plan-changed'; readonly actualPlanId: string };

export interface ConvergeResult {
  readonly cleared: boolean;
  /** 保留原因：pending 目标未达成 / 证据未收敛。 */
  readonly kept?: 'pending-target-not-reached' | 'not-converged';
}

interface StoredConflictsFileV2 {
  readonly schema: typeof CONFLICTS_SCHEMA;
  readonly updatedAt: string;
  readonly conflicts: Readonly<Record<ObjectPath, StoredConflictRecordV2>>;
}

export class SyncV2ConflictStoreError extends Error {
  readonly code: 'conflicts-corrupt';

  constructor(detail: string, options?: { cause?: unknown }) {
    super(`sync-v2-conflicts:conflicts-corrupt: ${detail}`, options);
    this.name = 'SyncV2ConflictStoreError';
    this.code = 'conflicts-corrupt';
  }
}

export interface SyncV2ConflictStoreOptions {
  readonly syncDir: string;
  readonly now?: () => number;
  /** BUG-20：跨进程状态写锁守卫（复用 `src/utils/env-lock.ts`）。 */
  readonly writeLock?: StateWriteLockGuard;
}

export interface RecordConflictOptions {
  /** 明确指定 supersede 原因；缺省按「新三元组覆盖旧 pending」记 `new-conflict`。 */
  readonly supersedeCause?: ConflictSupersedeCause;
}

export interface SyncV2ConflictStore {
  get(path: ObjectPath): Promise<StoredConflictRecordV2 | null>;
  list(): Promise<readonly StoredConflictRecordV2[]>;
  /** 记录一次冲突检测（open）；遇到既有 pending 且三元组不同 → supersede 后重开 open。 */
  record(entry: StoredConflictRecord, options?: RecordConflictOptions): Promise<StoredConflictRecordV2>;
  /** 写入 durable intent（`resolved-pending`）：在写门内重校当前记录 planId。 */
  setPending(
    path: ObjectPath,
    intent: ConflictResolutionIntent,
    expected: { readonly planId: string },
  ): Promise<SetPendingResult>;
  /** 收敛收口：按证据/意图目标判断是否清除记录；保留时返回 kept 原因。 */
  convergePath(path: ObjectPath, evidence?: ConflictConvergenceEvidence): Promise<ConvergeResult>;
  /** 无条件清除一条记录（旧调用/显式清理）。 */
  resolve(path: ObjectPath): Promise<void>;
}

const VALID_REASONS = new Set<string>([
  'both-modified-same-region',
  'delete-vs-modify',
  'both-renamed-differently',
  'type-changed',
  'unparseable',
  'binary-conflict',
]);

const VALID_CHOICES = new Set<string>(['keep-local', 'use-remote', 'delete']);
const VALID_CAUSES = new Set<string>(['state-changed', 'new-conflict']);

function parseSide(raw: unknown, where: string): ConflictSideRef | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SyncV2ConflictStoreError(`${where} is not an object`);
  }
  const rec = raw as Record<string, unknown>;
  const hash = rec['hash'];
  const modifiedAt = rec['modifiedAt'];
  if (hash !== null && typeof hash !== 'string') {
    throw new SyncV2ConflictStoreError(`${where}.hash must be string or null`);
  }
  if (modifiedAt !== null && typeof modifiedAt !== 'string') {
    throw new SyncV2ConflictStoreError(`${where}.modifiedAt must be string or null`);
  }
  return { hash, modifiedAt };
}

function parseTripleRef(raw: unknown, where: string): ConflictTripleRef {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SyncV2ConflictStoreError(`${where} is not an object`);
  }
  const rec = raw as Record<string, unknown>;
  const reason = rec['reason'];
  if (typeof reason !== 'string' || !VALID_REASONS.has(reason)) {
    throw new SyncV2ConflictStoreError(`${where}.reason invalid`);
  }
  const ancestor = parseSide(rec['ancestor'], `${where}.ancestor`);
  const local = parseSide(rec['local'], `${where}.local`);
  const remote = parseSide(rec['remote'], `${where}.remote`);
  return {
    reason: reason as MergeConflictReason,
    ancestor,
    local,
    remote,
  };
}

function parseIntent(raw: unknown, where: string): ConflictResolutionIntent {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SyncV2ConflictStoreError(`${where} is not an object`);
  }
  const rec = raw as Record<string, unknown>;
  const choice = rec['choice'];
  if (typeof choice !== 'string' || !VALID_CHOICES.has(choice)) {
    throw new SyncV2ConflictStoreError(`${where}.choice invalid`);
  }
  const planId = rec['planId'];
  const conflictId = rec['conflictId'];
  const requestedAt = rec['requestedAt'];
  if (typeof planId !== 'string' || planId === '') {
    throw new SyncV2ConflictStoreError(`${where}.planId invalid`);
  }
  if (typeof conflictId !== 'string' || conflictId === '') {
    throw new SyncV2ConflictStoreError(`${where}.conflictId invalid`);
  }
  if (typeof requestedAt !== 'string') {
    throw new SyncV2ConflictStoreError(`${where}.requestedAt invalid`);
  }
  const requestedBy = rec['requestedBy'];
  if (requestedBy !== undefined && typeof requestedBy !== 'string') {
    throw new SyncV2ConflictStoreError(`${where}.requestedBy invalid`);
  }
  const recordedTriple = parseTripleRef(rec['recordedTriple'], `${where}.recordedTriple`);
  return {
    choice: choice as ConflictResolutionChoice,
    planId,
    conflictId,
    recordedTriple,
    requestedAt,
    ...(requestedBy === undefined ? {} : { requestedBy }),
  };
}

function parseSuperseded(
  raw: unknown,
  where: string,
): NonNullable<StoredConflictRecordV2['superseded']> | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SyncV2ConflictStoreError(`${where} is not an object`);
  }
  const rec = raw as Record<string, unknown>;
  const choice = rec['choice'];
  const planId = rec['planId'];
  const at = rec['at'];
  const cause = rec['cause'];
  if (typeof choice !== 'string' || !VALID_CHOICES.has(choice)) {
    throw new SyncV2ConflictStoreError(`${where}.choice invalid`);
  }
  if (typeof planId !== 'string' || planId === '') {
    throw new SyncV2ConflictStoreError(`${where}.planId invalid`);
  }
  if (typeof at !== 'string') {
    throw new SyncV2ConflictStoreError(`${where}.at invalid`);
  }
  if (typeof cause !== 'string' || !VALID_CAUSES.has(cause)) {
    throw new SyncV2ConflictStoreError(`${where}.cause invalid`);
  }
  return {
    choice: choice as ConflictResolutionChoice,
    planId,
    at,
    cause: cause as ConflictSupersedeCause,
  };
}

function sidesOf(rec: {
  readonly ancestor?: ConflictSideRef;
  readonly local?: ConflictSideRef;
  readonly remote?: ConflictSideRef;
}): {
  ancestor?: ConflictSideRef;
  local?: ConflictSideRef;
  remote?: ConflictSideRef;
} {
  return {
    ...(rec.ancestor === undefined ? {} : { ancestor: rec.ancestor }),
    ...(rec.local === undefined ? {} : { local: rec.local }),
    ...(rec.remote === undefined ? {} : { remote: rec.remote }),
  };
}

export function conflictIdOfRecord(rec: {
  readonly path: ObjectPath;
  readonly reason: MergeConflictReason;
  readonly ancestor?: ConflictSideRef;
  readonly local?: ConflictSideRef;
  readonly remote?: ConflictSideRef;
}): string {
  return computeConflictPlanId({
    path: rec.path,
    reason: rec.reason,
    ancestorHash: rec.ancestor?.hash ?? null,
    localHash: rec.local?.hash ?? null,
    remoteHash: rec.remote?.hash ?? null,
  });
}

function parseRecord(
  key: string,
  raw: unknown,
  where: string,
  schema: 'v1' | 'v2',
): StoredConflictRecordV2 {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SyncV2ConflictStoreError(`${where} is not an object`);
  }
  const rec = raw as Record<string, unknown>;
  const reason = rec['reason'];
  const detectedAt = rec['detectedAt'];
  if (typeof reason !== 'string' || !VALID_REASONS.has(reason)) {
    throw new SyncV2ConflictStoreError(`${where}.reason invalid`);
  }
  if (typeof detectedAt !== 'string') {
    throw new SyncV2ConflictStoreError(`${where}.detectedAt invalid`);
  }
  const ancestor = parseSide(rec['ancestor'], `${where}.ancestor`);
  const local = parseSide(rec['local'], `${where}.local`);
  const remote = parseSide(rec['remote'], `${where}.remote`);
  const base = {
    schemaVersion: 2 as const,
    path: key as ObjectPath,
    reason: reason as MergeConflictReason,
    detectedAt,
    ...(ancestor === undefined ? {} : { ancestor }),
    ...(local === undefined ? {} : { local }),
    ...(remote === undefined ? {} : { remote }),
  };
  if (schema === 'v1') {
    return {
      ...base,
      conflictId: conflictIdOfRecord(base),
      state: 'open',
    };
  }
  if (rec['schemaVersion'] !== 2) {
    throw new SyncV2ConflictStoreError(`${where}.schemaVersion must be 2`);
  }
  const storedPath = rec['path'];
  if (typeof storedPath !== 'string') {
    throw new SyncV2ConflictStoreError(`${where}.path invalid`);
  }
  const conflictId = rec['conflictId'];
  if (typeof conflictId !== 'string' || conflictId === '') {
    throw new SyncV2ConflictStoreError(`${where}.conflictId invalid`);
  }
  const state = rec['state'];
  if (state !== 'open' && state !== 'resolved-pending') {
    throw new SyncV2ConflictStoreError(`${where}.state invalid`);
  }
  const intent = rec['intent'] === undefined ? undefined : parseIntent(rec['intent'], `${where}.intent`);
  if (state === 'resolved-pending' && intent === undefined) {
    throw new SyncV2ConflictStoreError(`${where}.intent is required for resolved-pending`);
  }
  if (state === 'open' && intent !== undefined) {
    throw new SyncV2ConflictStoreError(`${where}.intent must be absent while open`);
  }
  const superseded = parseSuperseded(rec['superseded'], `${where}.superseded`);
  return {
    ...base,
    conflictId,
    state,
    ...(intent === undefined ? {} : { intent }),
    ...(superseded === undefined ? {} : { superseded }),
  };
}

function parseMap(
  mapRaw: unknown,
  where: string,
  schema: 'v1' | 'v2',
): Record<ObjectPath, StoredConflictRecordV2> {
  if (typeof mapRaw !== 'object' || mapRaw === null || Array.isArray(mapRaw)) {
    throw new SyncV2ConflictStoreError(`${where}.conflicts must be an object`);
  }
  const out: Record<ObjectPath, StoredConflictRecordV2> = {};
  for (const [key, value] of Object.entries(mapRaw as Record<string, unknown>)) {
    out[key] = parseRecord(key, value, `${where}.conflicts[${key}]`, schema);
  }
  return out;
}

interface ParsedRaw {
  readonly schema: 'none' | 'v1' | 'v2';
  readonly conflicts: Record<ObjectPath, StoredConflictRecordV2>;
  /** v1 原始字节（升级写回前必须原子备份）。 */
  readonly rawV1?: string;
}

function parseConflictsFile(raw: string, where: string): ParsedRaw {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new SyncV2ConflictStoreError(`${where} is not valid JSON`, { cause: err });
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SyncV2ConflictStoreError(`${where} is not an object`);
  }
  const obj = parsed as Record<string, unknown>;
  const schema = obj['schema'];
  if (schema === CONFLICTS_SCHEMA) {
    return {
      schema: 'v2',
      conflicts: parseMap(obj['conflicts'], where, 'v2'),
    };
  }
  if (schema === CONFLICTS_SCHEMA_V1) {
    return {
      schema: 'v1',
      conflicts: parseMap(obj['conflicts'], where, 'v1'),
      rawV1: raw,
    };
  }
  throw new SyncV2ConflictStoreError(`${where} schema mismatch`);
}

function sameSides(a: StoredConflictRecordV2, b: StoredConflictRecordV2): boolean {
  return (
    a.reason === b.reason
    && (a.ancestor?.hash ?? null) === (b.ancestor?.hash ?? null)
    && (a.local?.hash ?? null) === (b.local?.hash ?? null)
    && (a.remote?.hash ?? null) === (b.remote?.hash ?? null)
  );
}

function evidenceConverged(evidence: ConflictConvergenceEvidence): boolean {
  const local = evidence.localHash;
  const remote = evidence.remoteHash;
  if (local === null && remote === null) return true;
  return local !== null && remote !== null && local === remote;
}

/** pending 意图的「目标终态」是否已由证据证明达成（§2.4 表）。 */
function pendingTargetReached(
  record: StoredConflictRecordV2,
  evidence: ConflictConvergenceEvidence,
): boolean {
  const intent = record.intent;
  if (intent === undefined) return false;
  const local = evidence.localHash;
  const remote = evidence.remoteHash;
  const recordedLocal = intent.recordedTriple.local?.hash ?? null;
  const recordedRemote = intent.recordedTriple.remote?.hash ?? null;
  switch (intent.choice) {
    case 'keep-local':
      return recordedLocal !== null && local === recordedLocal && remote === recordedLocal;
    case 'use-remote':
      return recordedRemote !== null && local === recordedRemote && remote === recordedRemote;
    case 'delete':
      return local === null && remote === null;
  }
}

export function createSyncV2ConflictStore(options: SyncV2ConflictStoreOptions): SyncV2ConflictStore {
  const dir = join(options.syncDir, 'v2');
  const filePath = join(dir, CONFLICTS_FILE_NAME);
  const backupPath = join(dir, CONFLICTS_V1_BACKUP_FILE_NAME);
  const now = options.now ?? Date.now;
  const nowIso = (): string => new Date(now()).toISOString();
  // P2-03 + BUG-20：进程内串行写链 + 跨进程环境锁，避免并发 record/resolve 丢失更新。
  let writeChain: Promise<void> = Promise.resolve();
  const serialize = <T>(fn: () => Promise<T>): Promise<T> => {
    const guarded = options.writeLock === undefined ? fn : () => options.writeLock!(fn);
    const next = writeChain.then(guarded, guarded);
    writeChain = next.then(() => undefined, () => undefined);
    return next;
  };

  async function readRaw(): Promise<ParsedRaw> {
    let raw: string;
    try {
      raw = await readFile(filePath, 'utf8');
    } catch (err) {
      if (isENOENT(err)) return { schema: 'none', conflicts: {} };
      throw err;
    }
    return parseConflictsFile(raw, filePath);
  }

  async function writeAll(
    parsed: ParsedRaw,
    conflicts: Record<ObjectPath, StoredConflictRecordV2>,
  ): Promise<void> {
    await mkdir(dirname(filePath), { recursive: true });
    // 旧 v1 首次升级写回前：原子备份原字节（不触碰损坏文件 —— 损坏在 readRaw 已抛错）。
    if (parsed.schema === 'v1' && parsed.rawV1 !== undefined) {
      await atomicWriteFile(backupPath, parsed.rawV1);
    }
    const payload: StoredConflictsFileV2 = {
      schema: CONFLICTS_SCHEMA,
      updatedAt: nowIso(),
      conflicts,
    };
    await atomicWriteFile(filePath, `${JSON.stringify(payload, null, 2)}\n`);
  }

  const inputToRecord = (entry: StoredConflictRecord): StoredConflictRecordV2 => {
    const base = {
      path: entry.path,
      reason: entry.reason,
      ...sidesOf(entry),
    };
    return {
      schemaVersion: 2,
      conflictId: conflictIdOfRecord(base),
      path: entry.path,
      reason: entry.reason,
      detectedAt: entry.detectedAt,
      ...sidesOf(entry),
      state: 'open',
    };
  };

  return {
    async get(path: ObjectPath): Promise<StoredConflictRecordV2 | null> {
      const parsed = await readRaw();
      return parsed.conflicts[path] ?? null;
    },

    async list(): Promise<readonly StoredConflictRecordV2[]> {
      const parsed = await readRaw();
      return Object.values(parsed.conflicts).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    },

    async record(
      entry: StoredConflictRecord,
      recordOptions?: RecordConflictOptions,
    ): Promise<StoredConflictRecordV2> {
      return await serialize(async () => {
        const parsed = await readRaw();
        const all = { ...parsed.conflicts };
        const incoming = inputToRecord(entry);
        const existing = all[entry.path];
        let next: StoredConflictRecordV2;
        if (existing === undefined) {
          next = incoming;
        } else if (existing.state === 'resolved-pending' && existing.intent !== undefined) {
          if (sameSides(existing, incoming) && existing.intent.planId === incoming.conflictId) {
            // 同一三元组再次检测：保持 pending 与 intent，只刷新 detectedAt（不丢已确认意图）。
            next = {
              ...existing,
              detectedAt: incoming.detectedAt,
              ...sidesOf(incoming),
            };
          } else {
            const cause: ConflictSupersedeCause =
              recordOptions?.supersedeCause ?? 'new-conflict';
            next = {
              ...incoming,
              state: 'open',
              superseded: {
                choice: existing.intent.choice,
                planId: existing.intent.planId,
                at: nowIso(),
                cause,
              },
            };
          }
        } else {
          // 旧 open 记录：同三元组刷新；三元组变化时用新记录覆盖，保留既有 superseded 审计字段。
          next = {
            ...incoming,
            ...(existing.superseded !== undefined ? { superseded: existing.superseded } : {}),
          };
        }
        all[entry.path] = next;
        await writeAll(parsed, all);
        return next;
      });
    },

    async setPending(
      path: ObjectPath,
      intent: ConflictResolutionIntent,
      expected: { readonly planId: string },
    ): Promise<SetPendingResult> {
      return await serialize(async () => {
        const parsed = await readRaw();
        const all = { ...parsed.conflicts };
        const existing = all[path];
        if (existing === undefined) return { kind: 'not-found' };
        const actualPlanId = conflictIdOfRecord(existing);
        if (actualPlanId !== expected.planId || intent.planId !== actualPlanId) {
          return { kind: 'plan-changed', actualPlanId };
        }
        if (intent.conflictId !== existing.conflictId) {
          return { kind: 'plan-changed', actualPlanId };
        }
        if (existing.state === 'resolved-pending' && existing.intent !== undefined) {
          const sameIntent =
            existing.intent.choice === intent.choice
            && existing.intent.planId === intent.planId
            && existing.intent.conflictId === intent.conflictId;
          if (sameIntent) {
            return { kind: 'ok', record: existing };
          }
          // pending 期间改 choice：先 supersede 旧意图，再以新意图保持 pending（§2.4）。
          const next: StoredConflictRecordV2 = {
            ...existing,
            state: 'resolved-pending',
            intent,
            superseded: {
              choice: existing.intent.choice,
              planId: existing.intent.planId,
              at: nowIso(),
              cause: 'state-changed',
            },
          };
          all[path] = next;
          await writeAll(parsed, all);
          return { kind: 'ok', record: next };
        }
        const next: StoredConflictRecordV2 = {
          ...existing,
          state: 'resolved-pending',
          intent,
        };
        all[path] = next;
        await writeAll(parsed, all);
        return { kind: 'ok', record: next };
      });
    },

    async convergePath(
      path: ObjectPath,
      evidence?: ConflictConvergenceEvidence,
    ): Promise<ConvergeResult> {
      return await serialize(async () => {
        const parsed = await readRaw();
        const all = { ...parsed.conflicts };
        const existing = all[path];
        if (existing === undefined) return { cleared: false };
        if (existing.state === 'resolved-pending') {
          if (evidence === undefined || !pendingTargetReached(existing, evidence)) {
            return { cleared: false, kept: 'pending-target-not-reached' };
          }
        } else if (evidence !== undefined && !evidenceConverged(evidence)) {
          return { cleared: false, kept: 'not-converged' };
        }
        delete all[path];
        await writeAll(parsed, all);
        return { cleared: true };
      });
    },

    async resolve(path: ObjectPath): Promise<void> {
      await serialize(async () => {
        const parsed = await readRaw();
        const all = { ...parsed.conflicts };
        if (all[path] === undefined) return;
        delete all[path];
        await writeAll(parsed, all);
      });
    },
  };
}
