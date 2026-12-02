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
      `读取迁移目标失败：${path}`,
      `${code ?? 'unknown'}: ${String(error)}`,
    );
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
      detail: `v1 记了 ancestorId=${ancestorId} 但本地没有对应快照目录：祖先内容不可得，`
        + '按「本机最后推送的分区集合」处理，v2 首轮必须重扫建祖先',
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
        detail: 'v1 基线的语义是「本机最后推的那批分区」，不是双方共同祖先（R-05）：'
          + 'v2 不得把它当祖先直接继承，首轮必须重扫比对',
      });
    }
    warnings.push({
      code: 'generation-unknown',
      section: null,
      detail: 'v1 无 generation/祖先 generation（R-11）：产物里恒为 null，v2 首轮重算，禁止默认填 1',
    });
    warnings.push({
      code: 'tombstones-empty',
      section: null,
      detail: 'v1 没有文件墓碑（R-13）：产物里显式 `[]`（确知为空），不是「未知」；'
        + 'v2 首轮必须重扫才能得到真实墓碑',
    });
  }

  if (state.pendingMerge !== null) {
    warnings.push({
      code: 'pending-merge-preserved',
      section: null,
      detail: `v1 有未裁决的 pendingMerge（远端 ${state.pendingMerge.remoteSnapshotId}，`
        + `${state.pendingMerge.sections.length} 个分区）：原样搬运，迁移不改写裁决状态`,
    });
  }
  const unlanded = state.unlandedSections ?? [];
  if (unlanded.length > 0) {
    warnings.push({
      code: 'unlanded-preserved',
      section: null,
      detail: `v1 有 ${unlanded.length} 个未落地的分区（unlandedSections）：原样搬运，`
        + '迁移不把它们当已落地',
    });
  }
  warnings.push({
    code: 'channel-settings-left-in-place',
    section: null,
    detail: 'sync-config.json / sync-selection.json / sync-autosync.json 保持原位不动：'
      + '迁移只交接同步状态与基线，不搬运通道配置',
  });

  for (const snapshot of snapshots) {
    if (snapshot.status !== 'locked') continue;
    rescan.push({
      section: null,
      reason: 'encrypted-without-password',
      detail: `加密快照 ${snapshot.id ?? snapshot.dir} 没有密码：内容不可读，`
        + '迁移不猜它的分区，也不把它当伙伴',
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
      detail: 'v1 只有分区级 hash，没有逐对象 hash/内容：v2 对象清单必须由首轮扫描生成',
    });
  }

  if (manifest !== null && manifest.manifest === null && manifestRescan.length === 0) {
    rescan.push({
      section: null,
      reason: 'snapshot-missing',
      detail: '本计划不产出 v2 清单：没有可读的明文快照',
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

  const state: V1StateRead = await readV1StateFile(statePath);
  if (state.kind === 'unreadable') {
    blockers.push({
      reason: 'state-unreadable',
      path: state.path,
      detail: `v1 状态文件存在但读不出（${state.errno}）：${state.detail}`,
    });
  }
  if (state.kind === 'corrupt') {
    blockers.push({
      reason: 'state-corrupt',
      path: state.path,
      detail: `v1 状态文件损坏（${state.reason}）：${state.detail}；`
        + `原始字节 sha256=${state.sha256}，${state.byteLength} 字节（迁移不得降级成空状态）`,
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
        detail: `快照读取失败（含解密失败）：${detail}`,
      });
      continue;
    }
    snapshots.push(facts);
    if (facts.status === 'unreadable') {
      blockers.push({
        reason: 'snapshot-unreadable',
        path: dir,
        detail: `快照目录存在但读不出：${facts.detail ?? ''}`,
      });
    }
    if (facts.status === 'corrupt') {
      blockers.push({
        reason: 'snapshot-corrupt',
        path: dir,
        detail: `快照损坏：${facts.detail ?? ''}（迁移不跳过它假装没这回事）`,
      });
    }
    if (facts.unknownSections.length > 0) {
      blockers.push({
        reason: 'unknown-section',
        path: dir,
        detail: `快照声明了当前注册表不认识的分区：${facts.unknownSections.join(', ')}；`
          + '迁移无法接手这些面，先补注册表再迁',
      });
    }
  }

  if (snapshots.length === 0) {
    rescanNoSnapshot = {
      section: null,
      reason: 'snapshot-missing',
      detail: '调用方没有提供本地快照目录：状态可迁移，但 v2 对象清单无法产出',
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
      detail: `缺少 ${identityMissing.join(' / ')}：v2 清单必填这些身份，缺一个就不产出（不造空清单）`,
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
        detail: `从快照生成 v2 清单失败（清单校验或路径校验拒绝）：`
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
      warnings: [],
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
  if (built.doc !== null) {
    targets.push(await planTarget(join(manifestDir, V2_STATE_FILE), serializeMigratedDoc(built.doc)));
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
      blockers.push({
        reason: 'target-conflict',
        path: target.path,
        detail: '目标已存在且字节与本次期望不同：迁移不覆盖别人的产物，先人工确认再迁',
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
    warnings: built.warnings,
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
      ? '无 blocker'
      : plan.blockers.map((blocker) => `${blocker.reason}${blocker.path === null ? '' : `@${blocker.path}`}`).join('; '),
  });
  checks.push({
    name: 'plan.targets-unique',
    ok: new Set(plan.targets.map((target) => target.path)).size === plan.targets.length,
    detail: `${plan.targets.length} 个目标`,
  });
  checks.push({
    name: 'plan.rescan-declared',
    ok: plan.status === 'nothing-to-migrate' || plan.rescanRequired.length > 0,
    detail: `${plan.rescanRequired.length} 条需重扫项（v1 无逐对象 hash，这是预期的如实记账）`,
  });
  if (plan.doc !== null && plan.status !== 'blocked') {
    checks.push({
      name: 'doc.baseline-generation-null',
      ok: plan.doc.baseline === null || plan.doc.baseline.generation === null,
      detail: 'R-11：v1 无 generation，产物恒 null，禁止默认填 1',
    });
    checks.push({
      name: 'doc.tombstones-explicit',
      ok: Array.isArray(plan.doc.tombstones) && plan.doc.tombstones.length === 0,
      detail: 'R-13：显式空墓碑数组（确知为空），不是缺字段（未知）',
    });
    checks.push({
      name: 'doc.source-sha256',
      ok: /^[0-9a-f]{64}$/.test(plan.doc.source.stateSha256),
      detail: '产物记住了来源状态字节的 sha256（回滚/取证用）',
    });
  }
  return checks;
}
