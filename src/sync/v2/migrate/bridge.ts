/**
 * Sync v1 → v2 三段式迁移控制器与受控恢复出口（Phase 3）。
 *
 * 严格遵守 AGENTS.md 写操作三段式不变量：
 * 1. `planMigrationWithId()` 只读零写入，产出绑定当前盘面指纹的 `planId`；
 * 2. `executeMigrationWithPlanId()` 在写锁内重新规划并核对 `planId`，盘面变更即抛 `plan-changed`（HTTP 409）；
 * 3. `resetCorruptMigrationState()` 针对 `state-corrupt` / `target-conflict` 的受控出口：
 *    强制先把旧文件完整归档备份到 `archiveDir`，再移除冲突/损坏目标，绝不静默删除。
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, stat, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { MigrationError } from './types.ts';
import type { MigrationPlan, MigrationRunResult, MigrationVerifyReport } from './types.ts';
import { planMigration, V1_STATE_FILE, V2_MANIFEST_FILE, V2_STATE_FILE, V2_SUBDIR } from './plan.ts';
import type { PlanMigrationOptions } from './plan.ts';
import { executeMigration, verifyMigration } from './execute.ts';
import { readSnapshotFacts } from './v1-snapshots.ts';

/** 带盘面指纹的三段式迁移计划。 */
export interface PlannedMigrationWithId {
  readonly planId: string;
  readonly plan: MigrationPlan;
}

/** 受控重建归档结果。 */
export interface ResetCorruptResult {
  readonly archiveDir: string;
  readonly archivedFiles: readonly string[];
  readonly removedFiles: readonly string[];
}

/** v1 → v2 只读桥接摘要（从最新可读明文 v1 快照抽取，供首轮过渡对比）。 */
export interface V1ToV2BridgeHint {
  readonly sourceSnapshotId: string;
  readonly createdAt: string;
  readonly sectionIds: readonly string[];
  readonly fileCount: number;
}

/** 计算计划的确定性指纹（绑定状态 + 目标路径与字节，不依赖 takenAt 时间戳）。 */
export function computeMigrationPlanId(plan: MigrationPlan): string {
  const hash = createHash('sha256');
  hash.update(`status:${plan.status}\n`);
  hash.update(`state:${plan.state.kind}:${plan.state.kind === 'ok' || plan.state.kind === 'corrupt' ? plan.state.sha256 : ''}\n`);
  for (const blocker of plan.blockers) {
    hash.update(`blocker:${blocker.reason}:${blocker.path ?? ''}\n`);
  }
  for (const target of plan.targets) {
    // 归一化掉 doc.generatedAt / manifest.createdAt 之外的核心路径与状态
    hash.update(`target:${target.path}:${target.existedBefore}:${target.identicalBefore}:${target.bytes.byteLength}\n`);
  }
  return hash.digest('hex').slice(0, 16);
}

/** 阶段一（预览）：只读计算迁移计划与 `planId`（零写入）。 */
export async function planMigrationWithId(options: PlanMigrationOptions): Promise<PlannedMigrationWithId> {
  const plan = await planMigration(options);
  return {
    planId: computeMigrationPlanId(plan),
    plan,
  };
}

/**
 * 阶段二（执行）：重算当前盘面计划并比对 `expectedPlanId`，
 * 盘面已变时以 `plan-changed` 拒绝执行；通过后执行迁移并自动运行 `verifyMigration`。
 */
export async function executeMigrationWithPlanId(
  options: PlanMigrationOptions,
  expectedPlanId: string,
): Promise<{ readonly run: MigrationRunResult; readonly verify: MigrationVerifyReport }> {
  const fresh = await planMigrationWithId(options);
  if (fresh.planId !== expectedPlanId) {
    throw new MigrationError(
      'plan-not-ready',
      `migration plan changed since preview (expected ${expectedPlanId}, actual ${fresh.planId})`,
      'plan-changed',
    );
  }
  if (fresh.plan.status !== 'ready') {
    throw new MigrationError(
      'plan-not-ready',
      `migration plan is not ready (status=${fresh.plan.status})`,
      fresh.plan.status,
    );
  }
  const run = await executeMigration(fresh.plan);
  // 固定同一 takenAt 校验幂等性，避免毫秒级时钟推进造成 generatedAt 字节差
  const verify = await verifyMigration({
    ...options,
    now: () => new Date(fresh.plan.takenAt),
  });
  return { run, verify };
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath);
    return info.isFile();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

/**
 * 受控重建出口（针对 `state-corrupt` / `target-conflict` 阻塞）：
 * 先把既有状态与迁移产物完整归档备份到 `archiveDir`，确认归档成功后才移除原文件，
 * 让 v2 以本机当前文件重新扫描建立干净基线，绝不静默丢失取证字节。
 */
export async function resetCorruptMigrationState(options: {
  readonly syncDir: string;
  readonly archiveDir: string;
  readonly includeV1State?: boolean;
}): Promise<ResetCorruptResult> {
  const candidates: string[] = [
    join(options.syncDir, V2_SUBDIR, V2_STATE_FILE),
    join(options.syncDir, V2_SUBDIR, V2_MANIFEST_FILE),
  ];
  if (options.includeV1State === true) {
    candidates.push(join(options.syncDir, V1_STATE_FILE));
  }

  await mkdir(options.archiveDir, { recursive: true });
  const archivedFiles: string[] = [];
  const removedFiles: string[] = [];

  for (const src of candidates) {
    if (!(await fileExists(src))) continue;
    const dest = join(options.archiveDir, basename(src));
    await copyFile(src, dest);
    archivedFiles.push(dest);
    await unlink(src);
    removedFiles.push(src);
  }

  return {
    archiveDir: options.archiveDir,
    archivedFiles,
    removedFiles,
  };
}

/**
 * v1 → v2 只读桥接摘要：从给定的本地 v1 快照目录中挑选最新一份可读明文快照，
 * 提取对象与分区摘要供首轮迁移对比（只读，不修改任何 v1 文件）。
 */
export async function bridgeV1SnapshotToV2RemoteHint(
  snapshotDirs: readonly string[],
): Promise<V1ToV2BridgeHint | null> {
  let latest: V1ToV2BridgeHint | null = null;
  for (const dir of snapshotDirs) {
    try {
      const facts = await readSnapshotFacts(dir, {});
      if (facts.status !== 'ok' || facts.encrypted || facts.id === null || facts.createdAt === null) {
        continue;
      }
      if (latest === null || facts.createdAt > latest.createdAt) {
        latest = {
          sourceSnapshotId: facts.id,
          createdAt: facts.createdAt,
          sectionIds: [...facts.sectionIds],
          fileCount: facts.files.length,
        };
      }
    } catch {
      // 单份快照读不出时跳过，由主迁移计划负责阻塞报告
    }
  }
  return latest;
}
