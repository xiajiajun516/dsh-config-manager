/**
 * Sync v2 分区级未落地与连续未落地轮数台账（#178）。
 *
 * 落盘路径：`<syncDir>/v2/unlanded.json`。
 * - 与 v1 `sync-state.json` 零耦合（不读不写）；
 * - `ENOENT` 才算 `missing`，解析/结构损坏一律报 `corrupt`（绝不把损坏伪装成「新鲜」）；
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

function parseSnapshot(raw: string): V2UnlandedSnapshot | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record['schema'] !== V2_UNLANDED_SCHEMA) return null;
  if (!Array.isArray(record['unlandedSections'])) return null;
  const rawRounds = record['unlandedRounds'];
  if (rawRounds === null || typeof rawRounds !== 'object' || Array.isArray(rawRounds)) return null;

  const sections = normalizeUnlandedSections(record['unlandedSections']);
  const rounds: Partial<Record<SectionId, number>> = {};
  for (const [key, value] of Object.entries(rawRounds as Record<string, unknown>)) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) return null;
    rounds[key as SectionId] = value;
  }
  const updatedAt = typeof record['updatedAt'] === 'number' && Number.isFinite(record['updatedAt'])
    ? record['updatedAt']
    : 0;
  return {
    schema: V2_UNLANDED_SCHEMA,
    updatedAt,
    unlandedSections: sections,
    unlandedRounds: rounds,
  };
}

/** 只读探测 `<syncDir>/v2/unlanded.json`（供状态路由使用）。 */
export async function readV2UnlandedLedger(syncDir: string): Promise<V2UnlandedReadResult> {
  const filePath = join(syncDir, 'v2', V2_UNLANDED_FILE);
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if (isENOENT(error)) return { kind: 'missing' };
    return { kind: 'corrupt' };
  }
  const snapshot = parseSnapshot(raw);
  return snapshot === null ? { kind: 'corrupt' } : { kind: 'ok', snapshot };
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
        const prevRead = await readV2UnlandedLedger(options.syncDir);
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
