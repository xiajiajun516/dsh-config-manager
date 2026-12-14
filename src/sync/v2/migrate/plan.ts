/**
 * 迁移计划（**只读**）：把 v1 本机状态 + 本地快照读成一份计划，不写任何字节。
 *
 * 计划与执行分离是这条任务的第一条硬判据（dry-run 零写入）。所以本文件里没有任何写调用：
 * 期望字节在内存里算好，落盘只发生在 `execute.ts`。
 *
 * 结论只有四种，都不含糊：
 * - `ready`：有东西要写，blocker 为空；
 * - `up-to-date`：目标已是期望字节（幂等重跑，不写）；
 * - `nothing-to-migrate`：v1 没有 `sync-state.json`（干净机器，不造产物）；
 * - `blocked`：读不出/损坏/目标冲突/未知分区 —— 显式失败，绝不降级成空状态。
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SectionId } from '../../../schema/types.ts';
import {
  MIGRATED_STATE_SCHEMA,
  MIGRATED_STATE_VERSION,
  MigrationError,
} from './types.ts';
import type {
  ManifestSourceResult,
  MigratedBaseline,
  MigratedSnapshotFacts,
  MigratedSnapshotRef,
  MigratedStateDoc,
  MigrationBlocker,
  MigrationCheck,
  MigrationPlan,
  MigrationStatus,
  MigrationTarget,
  MigrationWarning,
  RescanRequirement,
  V1NormalizedState,
  V1StateRead,
} from './types.ts';
import { readV1StateFile } from './v1-state.ts';
import { readSnapshotFacts } from './v1-snapshots.ts';
import { planManifestFromSnapshots } from './manifest-build.ts';
import { defaultHomeBaseOf } from './home-base.ts';
import type { HomeBaseResolution } from './home-base.ts';

/** v1 状态文件名（`src/sync/sync-state.ts` 的落点名）。 */
export const V1_STATE_FILE = 'sync-state.json';
/** v2 交接产物的落点目录（在 v1 同一个 syncDir 下的子目录，不覆盖任何 v1 文件）。 */
export const V2_SUBDIR = 'v2';
export const V2_STATE_FILE = 'migrated-state.json';
export const V2_MANIFEST_FILE = 'migrated-manifest.json';

export interface PlanMigrationOptions {
  /** v1 状态目录（`syncDir`） */
  readonly syncDir: string;
  /** 本地快照目录清单（`localSnapshotsDir/<id>/`）；缺省 = 不读任何快照 */
  readonly snapshotDirs?: readonly string[];
  /** 加密快照密码（仅内存，绝不落盘/落日志） */
  readonly password?: string;
  /** v2 清单的组身份；缺省 ⇒ 不产出清单（并发一条 rescan 原因，不造假清单） */
  readonly groupId?: string | null;
  readonly providerId?: string | null;
  /** 设备身份；缺省回落 v1 状态里的 `deviceId` */
  readonly deviceId?: string | null;
  /**
   * 分区 → home 相对基准目录；缺省用 `defaultHomeBaseOf()`（唯一事实源 = `src/core/backup.ts`
   * 的 `FILE_BASES`）。注入点保留，是为了让「基准未知」这一态可被断言。
   */
  readonly homeBaseOf?: (section: SectionId) => HomeBaseResolution;
  readonly now?: () => Date;
}

/**
 * 序列化交接文档。
 *
 * 键序由构造时的字面量顺序决定（本模块只构造一次、不重排），缩进 2 + 尾换行；这样同一份输入
 * 重跑得到逐字节相同的产物，dry-run / 幂等断言才有意义。
 */
export function serializeMigratedDoc(doc: MigratedStateDoc): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(doc, null, 2)}\n`);
}

async function readExistingTarget(path: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(path));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return null;
    throw new MigrationError(
      'targets-unreadable',
      `cannot read migration target: ${path}`,
      `${code ?? 'unknown'}: ${String(error)}`,
    );
  }
}

/**
 * 已存在的 `v2/migrated-state.json` 是否是本迁移器此前写下的交接文档。
 *
 * 本文件是逐字节重算的交接快照：只要目标写出后 v1 状态或快照集合有变，期望字节就会不同。
 * 那是「本机自己的旧产物需要刷新」，不是「外来文件需要人工确认」—— 只有 schema 属于本迁移器
 * 且版本受支持的目标才放行覆盖（外来/损坏的仍按 target-conflict 阻断）。执行前仍会由
 * `executeMigration` 落事务快照，旧字节可回滚。
 */
function isOwnMigratedStateDoc(bytes: Uint8Array): boolean {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const record = parsed as Record<string, unknown>;
    return record['schema'] === MIGRATED_STATE_SCHEMA
      && record['schemaVersion'] === MIGRATED_STATE_VERSION;
  } catch {
    return false;
  }
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function sectionKeys(record: Readonly<Record<string, unknown>>): string[] {
  return Object.keys(record);
}

interface DocBuildInput {
  readonly takenAt: string;
  readonly statePath: string;
  readonly syncDir: string;
  readonly stateSha256: string;
  readonly state: V1NormalizedState;
  readonly snapshots: readonly MigratedSnapshotFacts[];
  readonly manifest: ManifestSourceResult | null;
  readonly manifestRescan: readonly RescanRequirement[];
}

interface DocBuildResult {
  readonly doc: MigratedStateDoc;
  readonly warnings: readonly MigrationWarning[];
  readonly rescan: readonly RescanRequirement[];
}

/**
 * 组交接文档。
 *
 * 三条不许省的东西：
 * - `baseline.provenance`：v1 的「基线」不是共同祖先（审计 §3 R-05），出身必须写在产物里；
 * - `baseline.generation = null`：v1 没有 generation 概念，填 1 会让 v2 误以为有可继承的祖先（R-11）；
 * - `tombstones: []`：显式空数组表示「确知没有墓碑」，省略会被读成「未知」（R-13）。
 */
function buildDoc(input: DocBuildInput): DocBuildResult {
  const { state, snapshots, manifest, manifestRescan, takenAt } = input;
  const warnings: MigrationWarning[] = [];
  const rescan: RescanRequirement[] = [...manifestRescan];

  const ancestorId = state.ancestorId;
  const ancestorFact = ancestorId === null
    ? undefined
    : snapshots.find((snapshot) => snapshot.id === ancestorId && snapshot.status !== 'missing');
  const hasBaseline = state.lastSnapshotId !== null || sectionKeys(state.sections).length > 0;
  const provenance: MigratedBaseline['provenance'] = ancestorFact === undefined
    ? 'v1-local-push'
    : 'v1-ancestor-copy';

  if (ancestorId !== null && ancestorFact === undefined) {
    warnings.push({
      code: 'ancestor-copy-missing',
      section: null,
      detail: `v1 records ancestorId=${ancestorId} but no local snapshot dir exists: ancestor content unavailable, `
        + 'treated as the last locally pushed section set; v2 must rescan to build the ancestor on its first run',
    });
  }

  const baseline: MigratedBaseline | null = hasBaseline
    ? {
        snapshotId: state.lastSnapshotId,
        ancestorSnapshotId: ancestorId,
        sections: state.sections,
        provenance,
        generation: null,
        ancestorGeneration: null,
      }
    : null;

  if (baseline !== null) {
    if (provenance === 'v1-local-push') {
      warnings.push({
        code: 'baseline-is-local-push',
        section: null,
        detail: 'v1 baseline means "sections this machine last pushed", not the common ancestor (R-05): '
          + 'v2 must never inherit it as an ancestor; the first run must rescan and compare',
      });
    }
    warnings.push({
      code: 'generation-unknown',
      section: null,
      detail: 'no generation or ancestor generation in v1 (R-11): the document keeps null; v2 recomputes on its first run, never a default fill of 1',
    });
    warnings.push({
      code: 'tombstones-empty',
      section: null,
      detail: 'no file tombstones in v1 (R-13): the document carries an explicit `[]` (known empty), not "unknown"; '
        + 'the first v2 run must rescan to obtain real tombstones',
    });
  }

  if (state.pendingMerge !== null) {
    warnings.push({
      code: 'pending-merge-preserved',
      section: null,
      detail: `v1 has an unresolved pendingMerge (remote ${state.pendingMerge.remoteSnapshotId}, `
        + `${state.pendingMerge.sections.length} sections): carried verbatim, migration never rewrites adjudication state`,
    });
  }
  const unlanded = state.unlandedSections ?? [];
  if (unlanded.length > 0) {
    warnings.push({
      code: 'unlanded-preserved',
      section: null,
      detail: `v1 has ${unlanded.length} unlanded sections (unlandedSections): carried verbatim, `
        + 'migration never treats them as landed',
    });
  }
  warnings.push({
    code: 'channel-settings-left-in-place',
    section: null,
    detail: 'sync-config.json / sync-selection.json / sync-autosync.json stay where they are: '
      + 'migration hands over sync state and baseline only, never channel settings',
  });

  for (const snapshot of snapshots) {
    if (snapshot.status !== 'locked') continue;
    rescan.push({
      section: null,
      reason: 'encrypted-without-password',
      detail: `encrypted snapshot ${snapshot.id ?? snapshot.dir} has no password: content unreadable; `
        + 'migration neither guesses its sections nor treats it as a peer',
    });
  }

  const snapshotRefs: MigratedSnapshotRef[] = [];
  for (const snapshot of snapshots) {
    if (snapshot.id === null || snapshot.createdAt === null) continue;
    if (snapshot.status !== 'ok' && snapshot.status !== 'locked') continue;
    const sectionHashes: Record<string, string> = {};
    for (const fact of snapshot.sectionFacts) {
      if (fact.declaredHash !== null) sectionHashes[fact.section] = fact.declaredHash;
    }
    snapshotRefs.push({
      dir: snapshot.dir,
      id: snapshot.id,
      createdAt: snapshot.createdAt,
      encrypted: snapshot.encrypted,
      encryptionInfo: snapshot.encryptionInfo,
      sectionHashes,
    });
  }

  // 清单没覆盖到的分区必须逐个记账：v1 只有分区级 hash，这些面只能由 v2 首轮重扫。
  const coveredSections = new Set<string>(
    manifest === null ? [] : Object.keys(manifest.manifest?.sections ?? {}),
  );
  for (const section of sectionKeys(state.sections)) {
    if (coveredSections.has(section)) continue;
    rescan.push({
      section: section as SectionId,
      reason: 'no-object-level-hash',
      detail: 'v1 carries section-level hashes only, no per-object hash or content: the v2 object inventory must come from the first-run scan',
    });
  }

  if (manifest !== null && manifest.manifest === null && manifestRescan.length === 0) {
    rescan.push({
      section: null,
      reason: 'snapshot-missing',
      detail: 'this plan produces no v2 manifest: no readable plaintext snapshot',
    });
  }

  const doc: MigratedStateDoc = {
    schema: MIGRATED_STATE_SCHEMA,
    schemaVersion: MIGRATED_STATE_VERSION,
    generatedAt: takenAt,
    source: {
      statePath: input.statePath,
      stateSha256: input.stateSha256,
      v1SchemaVersion: state.schemaVersion,
      syncDir: input.syncDir,
    },
    device: {
      deviceId: state.deviceId,
      deviceName: state.deviceName,
    },
    baseline,
    lastRemoteSections: state.lastRemoteSections,
    pendingMerge: state.pendingMerge,
    unlandedSections: unlanded,
    applyingSections: state.applyingSections,
    lastSyncAt: state.lastSyncAt,
    sessionUnits: state.sessionUnits,
    deletedSessions: state.deletedSessions,
    legacyTransport: state.transport,
    tombstones: [],
    snapshots: snapshotRefs,
    requiresRescan: rescan,
    warnings,
  };
  return { doc, warnings, rescan };
}

async function planTarget(
  path: string,
  bytes: Uint8Array,
): Promise<MigrationTarget> {
  const existing = await readExistingTarget(path);
  return {
    path,
    bytes,
    existedBefore: existing !== null,
    identicalBefore: existing !== null && bytesEqual(existing, bytes),
  };
}

/**
 * 产出迁移计划（零写入）。
 *
 * 任何一步读不出都进 blockers，不会「跳过继续」：静默降级在这条任务里等于丢数据。
 */
export async function planMigration(options: PlanMigrationOptions): Promise<MigrationPlan> {
  const now = options.now ?? (() => new Date());
  const takenAt = now().toISOString();
  const syncDir = options.syncDir;
  const statePath = join(syncDir, V1_STATE_FILE);
  const blockers: MigrationBlocker[] = [];
  // 快照侧告警（别代目录等）在文档组装之前就产生，故单独攒后合并。
  const snapshotWarnings: MigrationWarning[] = [];

  const state: V1StateRead = await readV1StateFile(statePath);
  if (state.kind === 'unreadable') {
    blockers.push({
      reason: 'state-unreadable',
      path: state.path,
      detail: `v1 state file exists but is unreadable (${state.errno}): ${state.detail}`,
    });
  }
  if (state.kind === 'corrupt') {
    blockers.push({
      reason: 'state-corrupt',
      path: state.path,
      detail: `v1 state file corrupt (${state.reason}): ${state.detail}; `
        + `raw bytes sha256=${state.sha256}, ${state.byteLength} bytes (migration must never degrade to an empty state)`,
    });
  }

  const snapshots: MigratedSnapshotFacts[] = [];
  const snapshotDirs = options.snapshotDirs ?? [];
  let rescanNoSnapshot: RescanRequirement | null = null;
  for (const dir of snapshotDirs) {
    let facts: MigratedSnapshotFacts;
    try {
      facts = await readSnapshotFacts(dir, options.password === undefined ? {} : { password: options.password });
    } catch (error) {
      // 解密失败（密码错/载荷被篡改）不走 MigrationError：如实记成 snapshot-unreadable。
      const detail = error instanceof Error ? error.message : String(error);
      blockers.push({
        reason: 'snapshot-unreadable',
        path: dir,
        detail: `snapshot read failed (including decryption): ${detail}`,
      });
      continue;
    }
    snapshots.push(facts);
    if (facts.status === 'unreadable') {
      blockers.push({
        reason: 'snapshot-unreadable',
        path: dir,
        detail: `snapshot dir exists but is unreadable: ${facts.detail ?? ''}`,
      });
    }
    if (facts.status === 'corrupt') {
      blockers.push({
        reason: 'snapshot-corrupt',
        path: dir,
        detail: `snapshot corrupt: ${facts.detail ?? ''} (migration never skips it as if it were absent)`,
      });
    }
    if (facts.status === 'foreign') {
      // 别代/外来目录（drill 实测：sync/snapshots/ 里混着 core/backup.ts 的备份快照）。
      // 不是损坏 ⇒ 只记账，绝不阻塞整次迁移；三件事写清：不迁、不删、不进目标清单。
      snapshotWarnings.push({
        code: 'snapshot-foreign-generation',
        section: null,
        detail: `snapshot dir ${dir}: ${facts.detail ?? 'unknown shape'}; foreign generation, left in place `
          + 'untouched: not migrated, not deleted, not included in the target manifest',
      });
    }
    if (facts.unknownSections.length > 0) {
      blockers.push({
        reason: 'unknown-section',
        path: dir,
        detail: `snapshot declares sections the current registry does not know: ${facts.unknownSections.join(', ')}; `
          + 'migration cannot take those over, extend the registry first',
      });
    }
  }

  if (snapshots.length === 0) {
    rescanNoSnapshot = {
      section: null,
      reason: 'snapshot-missing',
      detail: 'caller supplied no local snapshot dir: state is migratable, but no v2 object inventory can be produced',
    };
  }

  const manifestDir = join(syncDir, V2_SUBDIR);
  const manifestPath = join(manifestDir, V2_MANIFEST_FILE);
  const deviceId = options.deviceId ?? (state.kind === 'ok' ? state.state.deviceId : null);
  const groupId = options.groupId ?? null;
  const providerId = options.providerId ?? null;
  // home 基准不再算「身份」：它有唯一事实源（FILE_BASES）与确定的缺省实现，
  // 缺了它属于「某分区映射不出对象路径」（记 home-base-unknown），不是「清单缺身份」。
  const homeBaseOf = options.homeBaseOf ?? defaultHomeBaseOf();

  let manifestResult: ManifestSourceResult | null = null;
  const identityRescan: RescanRequirement[] = [];
  const identityMissing: string[] = [];
  if (groupId === null) identityMissing.push('groupId');
  if (providerId === null) identityMissing.push('providerId');
  if (deviceId === null) identityMissing.push('deviceId');

  if (identityMissing.length > 0) {
    identityRescan.push({
      section: null,
      reason: 'manifest-identity-missing',
      detail: `missing ${identityMissing.join(' / ')}: a v2 manifest requires these identities; with one missing no manifest is produced (never an empty shell)`,
    });
  } else if (state.kind === 'ok') {
    try {
      manifestResult = planManifestFromSnapshots(snapshots, {
        groupId: groupId as string,
        deviceId: deviceId as string,
        providerId: providerId as string,
        createdAt: takenAt,
        homeBaseOf,
      });
    } catch (error) {
      blockers.push({
        reason: 'snapshot-corrupt',
        path: null,
        detail: `building the v2 manifest from snapshots failed (manifest or path validation rejected): `
          + `${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  if (state.kind !== 'ok') {
    // missing = 干净机器（没有 v1 状态可迁，不造产物）；unreadable/corrupt 必有 blocker ⇒ blocked。
    return {
      status: blockers.length > 0 ? 'blocked' : 'nothing-to-migrate',
      takenAt,
      syncDir,
      state,
      snapshots,
      doc: null,
      targets: [],
      manifestPath: null,
      blockers,
      warnings: [...snapshotWarnings],
      rescanRequired: rescanNoSnapshot === null ? identityRescan : [rescanNoSnapshot, ...identityRescan],
    };
  }

  const built = buildDoc({
    takenAt,
    statePath,
    syncDir,
    stateSha256: state.sha256,
    state: state.state,
    snapshots,
    manifest: manifestResult,
    manifestRescan: [...(manifestResult?.skipped ?? []), ...identityRescan],
  });

  const targets: MigrationTarget[] = [];
  const stateTargetPath = join(manifestDir, V2_STATE_FILE);
  if (built.doc !== null) {
    targets.push(await planTarget(stateTargetPath, serializeMigratedDoc(built.doc)));
  }
  let resolvedManifestPath: string | null = null;
  if (manifestResult !== null && manifestResult.manifest !== null) {
    resolvedManifestPath = manifestPath;
    const manifestBytes = new TextEncoder().encode(
      `${JSON.stringify(manifestResult.manifest, null, 2)}\n`,
    );
    targets.push(await planTarget(manifestPath, manifestBytes));
  }

  for (const target of targets) {
    if (target.existedBefore && !target.identicalBefore) {
      // 本机自己写过的交接文档：允许按当前 v1 状态刷新（旧字节由执行前事务快照保全）。
      if (target.path === stateTargetPath) {
        const existing = await readExistingTarget(target.path);
        if (existing !== null && isOwnMigratedStateDoc(existing)) continue;
      }
      blockers.push({
        reason: 'target-conflict',
        path: target.path,
        detail: 'target already exists with different bytes: migration never overwrites other artifacts, confirm by hand first',
      });
    }
  }

  let status: MigrationStatus;
  if (blockers.length > 0) status = 'blocked';
  else if (targets.length === 0) status = 'nothing-to-migrate';
  else if (targets.every((target) => target.existedBefore && target.identicalBefore)) status = 'up-to-date';
  else status = 'ready';

  return {
    status,
    takenAt,
    syncDir,
    state,
    snapshots,
    doc: built.doc,
    targets,
    manifestPath: resolvedManifestPath,
    blockers,
    warnings: [...built.warnings, ...snapshotWarnings],
    rescanRequired: built.rescan,
  };
}

/** 计划自检（dry-run 报告用）：只读，不写**任何**字节，也不改变任何状态。 */
export function checkPlan(plan: MigrationPlan): readonly MigrationCheck[] {
  const checks: MigrationCheck[] = [];
  checks.push({
    name: 'plan.status',
    ok: plan.status === 'ready' || plan.status === 'up-to-date' || plan.status === 'nothing-to-migrate',
    detail: `status=${plan.status}`,
  });
  checks.push({
    name: 'plan.blockers',
    ok: plan.blockers.length === 0,
    detail: plan.blockers.length === 0
      ? 'no blockers'
      : plan.blockers.map((blocker) => `${blocker.reason}${blocker.path === null ? '' : `@${blocker.path}`}`).join('; '),
  });
  checks.push({
    name: 'plan.targets-unique',
    ok: new Set(plan.targets.map((target) => target.path)).size === plan.targets.length,
    detail: `${plan.targets.length} targets`,
  });
  checks.push({
    name: 'plan.rescan-declared',
    ok: plan.status === 'nothing-to-migrate' || plan.rescanRequired.length > 0,
    detail: `${plan.rescanRequired.length} rescan items (v1 has no per-object hash; this is expected honest accounting)`,
  });
  if (plan.doc !== null && plan.status !== 'blocked') {
    checks.push({
      name: 'doc.baseline-generation-null',
      ok: plan.doc.baseline === null || plan.doc.baseline.generation === null,
      detail: 'R-11: v1 has no generation, the document keeps null, never a default fill of 1',
    });
    checks.push({
      name: 'doc.tombstones-explicit',
      ok: Array.isArray(plan.doc.tombstones) && plan.doc.tombstones.length === 0,
      detail: 'R-13: explicit empty tombstone array (known empty), not a missing field (unknown)',
    });
    checks.push({
      name: 'doc.source-sha256',
      ok: /^[0-9a-f]{64}$/.test(plan.doc.source.stateSha256),
      detail: 'the document records the source state byte sha256 (rollback and forensics)',
    });
  }
  return checks;
}
