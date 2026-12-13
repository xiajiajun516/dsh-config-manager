/**
 * Sync v1 → v2 主动迁移协调器（Phase 2，方案 A 后台自动触发）。
 *
 * 把「本机 v1 状态转化」与「远端 v2 首次初始化」收成一条安全、幂等、三段式的闭环：
 *  1. `probeAutoMigration()` 只读零写入，产出确定性 `planId` 与状态（`needed / running / done / not-needed / blocked`）；
 *  2. `runAutoMigration()` 必须在写锁内执行，先核对 `planId`（盘面变化即以 `plan-changed` 拒绝），
 *     先转化本机 v1 状态（绝不删除原 v1 文件），再按远端观测决定是否做首次 v2 批量推送
 *     （若远端已有他机写入的 v2 对象，绝不覆盖，直接交回正常 v2 对比/合并）；
 *  3. `resetAutoMigration()` 对 `blocked`（损坏/冲突）提供受控归档重建出口。
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { SectionId } from '../../../schema/types.ts';
import { readSyncConfig } from '../../sync-config.ts';
import type { SyncConfig } from '../../sync-config.ts';
import type { SyncV2DiffEntry } from '../view-types.ts';
import { DEFAULT_BASELINE_GROUP } from '../engine/baseline-store.ts';
import { executeMigrationWithPlanId, planMigrationWithId, resetCorruptMigrationState } from './bridge.ts';
import type { ResetCorruptResult } from './bridge.ts';
import { MigrationError } from './types.ts';

/** 进程内正在执行迁移的 syncDir 集合（并发防重）。 */
const runningDirs = new Set<string>();

export type AutoMigrationStatus =
  | {
      readonly status: 'needed';
      readonly planId: string;
      readonly needsLocalMigration: boolean;
      readonly needsRemoteBootstrap: boolean;
    }
  | { readonly status: 'running' }
  | { readonly status: 'done'; readonly planId: string }
  | { readonly status: 'not-needed'; readonly reason: 'channel-unsupported' | 'no-v1-state' }
  | { readonly status: 'blocked'; readonly planId: string; readonly blockers: readonly string[] };

export interface AutoMigrationRunResult {
  readonly status: 'done' | 'running';
  readonly localMigrated: boolean;
  readonly remoteBootstrapped: boolean;
  readonly remoteAlreadyPresent?: boolean;
}

export interface AutoMigrationDiffPort {
  previewDiff(groupId?: string | null): Promise<readonly SyncV2DiffEntry[]>;
}

export interface AutoMigrationRunPort {
  enqueue(intent: {
    readonly sections: readonly string[];
    readonly trigger?: 'manual' | 'timer';
    readonly direction?: 'pull' | 'push' | 'bidirectional';
  }): Promise<readonly { readonly id: string }[]>;
  runOnce(options?: { readonly maxTasks?: number }): Promise<
    { readonly kind: 'ran'; readonly report: { readonly failed: number; readonly retried: number } }
    | { readonly kind: 'busy' }
  >;
}

export interface AutoMigrationOptions {
  readonly syncDir: string;
  readonly snapshotsDir?: string;
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>;
}

export interface RunAutoMigrationOptions extends AutoMigrationOptions {
  readonly sections: readonly SectionId[];
  readonly diffPort?: AutoMigrationDiffPort;
  readonly runPort?: AutoMigrationRunPort;
}

async function listSnapshotDirs(snapshotsDir: string | undefined): Promise<string[]> {
  if (snapshotsDir === undefined || snapshotsDir.trim() === '') return [];
  try {
    const entries = await readdir(snapshotsDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(snapshotsDir, entry.name))
      .sort();
  } catch {
    return [];
  }
}

async function hasV2Baseline(syncDir: string): Promise<boolean> {
  try {
    const info = await stat(join(syncDir, 'v2', 'baseline', `${DEFAULT_BASELINE_GROUP}.json`));
    return info.isFile();
  } catch {
    return false;
  }
}

/**
 * 若 `v2/migrated-state.json` 已存在且含合法 `generatedAt`，复算计划时锚定同一时间戳，
 * 避免毫秒级时钟推进造成 `generatedAt` 字节差而被误判成 `target-conflict`。
 * 文件损坏或无 `generatedAt` 时返回 `undefined`，交由 `planMigration` 正常报 `blocked`。
 */
async function readExistingGeneratedAt(syncDir: string): Promise<Date | undefined> {
  try {
    const raw = await readFile(join(syncDir, 'v2', 'migrated-state.json'), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const ts = (parsed as Record<string, unknown>)['generatedAt'];
    if (typeof ts !== 'string' || ts.trim() === '') return undefined;
    const date = new Date(ts);
    return Number.isNaN(date.getTime()) ? undefined : date;
  } catch {
    return undefined;
  }
}

async function probeInternal(options: AutoMigrationOptions): Promise<AutoMigrationStatus> {
  const readCfg = options.readConfig ?? ((dir: string) => readSyncConfig(dir));
  const cfg = await readCfg(options.syncDir);
  if (cfg === null || cfg.transport === 'gist') {
    return { status: 'not-needed', reason: 'channel-unsupported' };
  }
  const snapshotDirs = await listSnapshotDirs(options.snapshotsDir);
  const anchoredAt = await readExistingGeneratedAt(options.syncDir);
  const planned = await planMigrationWithId({
    syncDir: options.syncDir,
    ...(snapshotDirs.length > 0 ? { snapshotDirs } : {}),
    ...(anchoredAt === undefined ? {} : { now: () => anchoredAt }),
  });
  const baselinePresent = await hasV2Baseline(options.syncDir);

  if (planned.plan.status === 'blocked') {
    return {
      status: 'blocked',
      planId: planned.planId,
      blockers: planned.plan.blockers.map((b) => b.reason),
    };
  }
  if (planned.plan.status === 'ready') {
    return {
      status: 'needed',
      planId: planned.planId,
      needsLocalMigration: true,
      needsRemoteBootstrap: !baselinePresent,
    };
  }
  if (planned.plan.status === 'up-to-date') {
    if (!baselinePresent) {
      return {
        status: 'needed',
        planId: planned.planId,
        needsLocalMigration: false,
        needsRemoteBootstrap: true,
      };
    }
    return { status: 'done', planId: planned.planId };
  }
  return { status: 'not-needed', reason: 'no-v1-state' };
}

/** 只读探测当前同步目录是否需要执行 v1 → v2 主动迁移。 */
export async function probeAutoMigration(options: AutoMigrationOptions): Promise<AutoMigrationStatus> {
  if (runningDirs.has(options.syncDir)) return { status: 'running' };
  return await probeInternal(options);
}

/**
 * 执行三段式 v1 → v2 主动迁移（必须在宿主写锁内调用）：
 *  1. 校验 `expectedPlanId`，盘面变化即抛 `plan-changed`；
 *  2. 执行本机 v1 状态转化（不删原 v1 文件）；
 *  3. 若本机尚无 v2 基线且远端 v2 为空，自动执行首轮 v2 批量推送完成远端对齐；
 *     若远端已有他机写入的 v2 对象，绝不覆盖，交由常规 v2 对比/合并处理。
 */
export async function runAutoMigration(
  options: RunAutoMigrationOptions,
  expectedPlanId: string,
): Promise<AutoMigrationRunResult> {
  if (runningDirs.has(options.syncDir)) {
    return { status: 'running', localMigrated: false, remoteBootstrapped: false };
  }
  runningDirs.add(options.syncDir);
  try {
    const fresh = await probeInternal(options);
    if (fresh.status === 'running') {
      return { status: 'running', localMigrated: false, remoteBootstrapped: false };
    }
    if (fresh.status === 'done' || fresh.status === 'not-needed') {
      return { status: 'done', localMigrated: false, remoteBootstrapped: false };
    }
    if (fresh.status === 'blocked') {
      throw new MigrationError(
        'plan-not-ready',
        `migration is blocked (${fresh.blockers.join(', ')})`,
        'blocked',
      );
    }
    if (fresh.planId !== expectedPlanId) {
      throw new MigrationError(
        'plan-not-ready',
        `migration plan changed since preview (expected ${expectedPlanId}, actual ${fresh.planId})`,
        'plan-changed',
      );
    }

    let localMigrated = false;
    if (fresh.needsLocalMigration) {
      const snapshotDirs = await listSnapshotDirs(options.snapshotsDir);
      await executeMigrationWithPlanId(
        {
          syncDir: options.syncDir,
          ...(snapshotDirs.length > 0 ? { snapshotDirs } : {}),
        },
        expectedPlanId,
      );
      localMigrated = true;
    }

    let remoteBootstrapped = false;
    let remoteAlreadyPresent = false;
    if (
      fresh.needsRemoteBootstrap
      && options.diffPort !== undefined
      && options.runPort !== undefined
      && options.sections.length > 0
    ) {
      const entries = await options.diffPort.previewDiff(null);
      let localOnly = 0;
      let remotePresence = 0;
      for (const entry of entries) {
        if (entry.class === 'local-only' || entry.class === 'new') localOnly += 1;
        else if (entry.class === 'remote-only' || entry.class === 'both' || entry.class === 'conflict') {
          remotePresence += 1;
        }
      }
      if (remotePresence > 0) {
        // 远端已有他机写入的 v2 数据：绝不盲目覆盖，交给正常 v2 差异/合并处理。
        remoteAlreadyPresent = true;
      } else if (localOnly > 0) {
        await options.runPort.enqueue({
          sections: options.sections,
          trigger: 'manual',
          direction: 'push',
        });
        const outcome = await options.runPort.runOnce({
          maxTasks: Math.max(options.sections.length, 16),
        });
        remoteBootstrapped = outcome.kind === 'ran' && outcome.report.failed === 0 && outcome.report.retried === 0;
      }
    }

    return {
      status: 'done',
      localMigrated,
      remoteBootstrapped,
      ...(remoteAlreadyPresent ? { remoteAlreadyPresent: true } : {}),
    };
  } finally {
    runningDirs.delete(options.syncDir);
  }
}

/** 受控归档并重置损坏/冲突的迁移目标文件（不删原 v1 数据）。 */
export async function resetAutoMigration(syncDir: string): Promise<ResetCorruptResult> {
  const archiveDir = join(syncDir, 'v2', '.migration-archive', String(Date.now()));
  return await resetCorruptMigrationState({
    syncDir,
    archiveDir,
    includeV1State: false,
  });
}
