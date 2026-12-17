/**
 * Sync v2 分区级未落地与连续未落地轮数台账（#178）。
 *
 * 落盘路径：`<syncDir>/v2/unlanded.json`。
 * - 与 v1 `sync-state.json` 零耦合（不读不写）；
 * - `ENOENT` 才算 `missing`，解析/结构损坏一律报 `corrupt`（绝不把损坏伪装成「新鲜」）；
 * - 损坏台账**不得当空台账重写覆盖**（T10 / S-23）：`recordRound` 读到 corrupt 直接抛
 *   `SyncV2UnlandedStoreError('unlanded-corrupt')`，保留原文件字节与可诊断原因；
 * - 写入经 `atomicWriteFile` 与可选跨进程状态写锁。
 */
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { SectionId } from '../../../schema/types.ts';
import { atomicWriteFile } from '../../../utils/atomic-write.ts';
import { isENOENT } from '../../../utils/guards.ts';
import { normalizeUnlandedSections } from '../../baseline/unlanded-shape.ts';
import type { StateWriteLockGuard } from './state-lock.ts';

export const V2_UNLANDED_SCHEMA = 'dcm-sync-v2-unlanded-v1' as const;
export const V2_UNLANDED_FILE = 'unlanded.json' as const;

export interface V2SectionLandingOutcome {
  readonly sectionId: SectionId;
  readonly landed: boolean;
}

export interface V2UnlandedSnapshot {
  readonly schema: typeof V2_UNLANDED_SCHEMA;
  readonly updatedAt: number;
  readonly unlandedSections: readonly SectionId[];
  readonly unlandedRounds: Readonly<Partial<Record<SectionId, number>>>;
}

export type V2UnlandedReadResult =
  | { readonly kind: 'ok'; readonly snapshot: V2UnlandedSnapshot }
  | { readonly kind: 'missing' }
  | { readonly kind: 'corrupt' };

/** `SyncV2UnlandedStoreError.code`：损坏台账（沿用 state store 的 `<domain>-corrupt` 语义族）。 */
export type V2UnlandedStoreErrorCode = 'unlanded-corrupt';

/** 未落地台账的显式失败：带机器可读 code，绝不静默把损坏文件当空台账重写。 */
export class SyncV2UnlandedStoreError extends Error {
  readonly code: V2UnlandedStoreErrorCode;
  readonly filePath: string;

  constructor(
    code: V2UnlandedStoreErrorCode,
    detail: string,
    options: { readonly filePath: string; readonly cause?: unknown },
  ) {
    super(
      `sync-v2-unlanded:${code}: ${detail}`,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = 'SyncV2UnlandedStoreError';
    this.code = code;
    this.filePath = options.filePath;
  }
}

export interface V2UnlandedStoreOptions {
  readonly syncDir: string;
  readonly now?: () => number;
  readonly writeLock?: StateWriteLockGuard;
}

export interface V2UnlandedStore {
  read(): Promise<V2UnlandedReadResult>;
  recordRound(outcomes: readonly V2SectionLandingOutcome[]): Promise<V2UnlandedSnapshot>;
}

/**
 * 按本轮各分区落地结论推进 Sync v2 未落地台账（纯函数，无 IO）。
 *
 * 与 v1 `nextUnlandedRounds` 同一时间轴（issue #178）：
 * - 同一分区在本轮有多条任务结论时只算一个结论：全部 landed=true 才算落地，任一 false 即未落地；
 * - 本轮没碰过但上一轮仍记在未落地集合里的分区继续 +1 —— 数的是「基线停了几轮」，不是「失败了几次」；
 * - 干净落地（本轮全部成功）的分区从清单与轮数表里一起删除，绝不写 0。
 */
export function advanceV2UnlandedLedger(
  prev: V2UnlandedSnapshot | null,
  outcomes: readonly V2SectionLandingOutcome[],
  updatedAt = Date.now(),
): V2UnlandedSnapshot {
  const landedThisRound = new Set<SectionId>();
  const unlandedThisRound = new Set<SectionId>();
  for (const outcome of outcomes) {
    if (outcome.landed && !unlandedThisRound.has(outcome.sectionId)) {
      landedThisRound.add(outcome.sectionId);
    } else {
      unlandedThisRound.add(outcome.sectionId);
      landedThisRound.delete(outcome.sectionId);
    }
  }

  const nextSections = new Set<SectionId>(unlandedThisRound);
  for (const id of prev?.unlandedSections ?? []) {
    if (!landedThisRound.has(id)) nextSections.add(id);
  }

  const ordered = normalizeUnlandedSections([...nextSections]);
  const cleanedRounds: Partial<Record<SectionId, number>> = {};
  for (const id of ordered) {
    const current = prev?.unlandedRounds[id];
    const base = typeof current === 'number' && Number.isInteger(current) && current >= 0 ? current : 0;
    cleanedRounds[id] = base + 1;
  }

  return {
    schema: V2_UNLANDED_SCHEMA,
    updatedAt,
    unlandedSections: ordered,
    unlandedRounds: cleanedRounds,
  };
}

type SnapshotParseResult =
  | { readonly ok: true; readonly snapshot: V2UnlandedSnapshot }
  | { readonly ok: false; readonly reason: string };

type DetailedReadResult =
  | { readonly kind: 'ok'; readonly snapshot: V2UnlandedSnapshot }
  | { readonly kind: 'missing' }
  | { readonly kind: 'corrupt'; readonly reason: string; readonly cause?: unknown };

function parseSnapshot(raw: string): SnapshotParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: `${V2_UNLANDED_FILE} is not valid JSON` };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: `${V2_UNLANDED_FILE} must be a JSON object` };
  }
  const record = parsed as Record<string, unknown>;
  if (record['schema'] !== V2_UNLANDED_SCHEMA) {
    return { ok: false, reason: `unexpected schema (expected ${V2_UNLANDED_SCHEMA})` };
  }
  const rawSections = record['unlandedSections'];
  if (!Array.isArray(rawSections)) {
    return { ok: false, reason: 'unlandedSections must be an array' };
  }
  for (let index = 0; index < rawSections.length; index += 1) {
    const item = rawSections[index];
    if (typeof item !== 'string' || item === '') {
      return { ok: false, reason: `unlandedSections[${index}] must be a non-empty string` };
    }
  }
  const rawRounds = record['unlandedRounds'];
  if (rawRounds === null || typeof rawRounds !== 'object' || Array.isArray(rawRounds)) {
    return { ok: false, reason: 'unlandedRounds must be an object' };
  }

  const sections = normalizeUnlandedSections(rawSections);
  const rounds: Partial<Record<SectionId, number>> = {};
  for (const [key, value] of Object.entries(rawRounds as Record<string, unknown>)) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
      return { ok: false, reason: `unlandedRounds[${JSON.stringify(key)}] must be a positive integer` };
    }
    rounds[key as SectionId] = value;
  }
  const rawUpdatedAt = record['updatedAt'];
  if (rawUpdatedAt !== undefined && (typeof rawUpdatedAt !== 'number' || !Number.isFinite(rawUpdatedAt))) {
    return { ok: false, reason: 'updatedAt must be a finite number' };
  }
  return {
    ok: true,
    snapshot: {
      schema: V2_UNLANDED_SCHEMA,
      updatedAt: rawUpdatedAt ?? 0,
      unlandedSections: sections,
      unlandedRounds: rounds,
    },
  };
}

function describeReadError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' && code !== '' ? `${code}: ${error.message}` : error.message;
  }
  return String(error);
}

/** 内部细化读取：给 `recordRound` 提供可诊断原因，公开结果形状保持不变。 */
async function readV2UnlandedLedgerDetailed(syncDir: string): Promise<DetailedReadResult> {
  const filePath = join(syncDir, 'v2', V2_UNLANDED_FILE);
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if (isENOENT(error)) return { kind: 'missing' };
    return {
      kind: 'corrupt',
      reason: `cannot read ${V2_UNLANDED_FILE}: ${describeReadError(error)}`,
      cause: error,
    };
  }
  const parsed = parseSnapshot(raw);
  return parsed.ok ? { kind: 'ok', snapshot: parsed.snapshot } : { kind: 'corrupt', reason: parsed.reason };
}

/** 只读探测 `<syncDir>/v2/unlanded.json`（供状态路由使用）。 */
export async function readV2UnlandedLedger(syncDir: string): Promise<V2UnlandedReadResult> {
  const result = await readV2UnlandedLedgerDetailed(syncDir);
  if (result.kind === 'corrupt') return { kind: 'corrupt' };
  return result;
}

export function createV2UnlandedStore(options: V2UnlandedStoreOptions): V2UnlandedStore {
  const v2Dir = join(options.syncDir, 'v2');
  const filePath = join(v2Dir, V2_UNLANDED_FILE);
  const now = options.now ?? Date.now;

  const writeSnapshot = async (snapshot: V2UnlandedSnapshot): Promise<void> => {
    await mkdir(v2Dir, { recursive: true });
    await atomicWriteFile(filePath, `${JSON.stringify(snapshot, null, 2)}\n`);
  };

  return {
    async read(): Promise<V2UnlandedReadResult> {
      return await readV2UnlandedLedger(options.syncDir);
    },

    async recordRound(outcomes: readonly V2SectionLandingOutcome[]): Promise<V2UnlandedSnapshot> {
      const run = async (): Promise<V2UnlandedSnapshot> => {
        const prevRead = await readV2UnlandedLedgerDetailed(options.syncDir);
        if (prevRead.kind === 'corrupt') {
          // S-23：损坏台账不是空台账。抛带码错误并保留原文件字节（不写入、不重建）。
          throw new SyncV2UnlandedStoreError(
            'unlanded-corrupt',
            `${V2_UNLANDED_FILE}: ${prevRead.reason} (corrupt ledger preserved, not overwritten)`,
            {
              filePath,
              ...(prevRead.cause === undefined ? {} : { cause: prevRead.cause }),
            },
          );
        }
        const prev = prevRead.kind === 'ok' ? prevRead.snapshot : null;
        const next = advanceV2UnlandedLedger(prev, outcomes, now());
        await writeSnapshot(next);
        return next;
      };
      if (options.writeLock !== undefined) {
        return await options.writeLock(run);
      }
      return await run();
    },
  };
}
