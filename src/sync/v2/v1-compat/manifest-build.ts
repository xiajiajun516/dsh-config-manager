/**
 * 从 v1 快照事实生成 v2 `ManifestV2`（**有边界的**生成器）。
 *
 * 边界来自两处硬事实，不是保守选择：
 * 1. v1 只有分区级 hash，没有逐对象 hash ⇒ 对象条目只能从**文件类分区**的真实文件算出来；
 *    JSON 分区（settings/ui/providers/mcp/prompts/plugins/workspaces）在 v2 里没有「对象」形态，
 *    一律进 `rescanRequired`，绝不折算成一个假的 objectCount。
 * 2. v1 快照写入磁盘前做过凭据脱敏（`fileSectionRedactions`）⇒ 该分区字节描述的是脱敏后的内容。
 *    用它的 hash 建 v2 基线，等于把脱敏值钉成「本机真实内容」，下一次同步会把脱敏结果推回去。
 *    这类分区同样进 `rescanRequired`。
 *
 * 因此清单可能只覆盖一部分分区。这是**如实覆盖**：`manifest.sections` 只列真正产出了对象的
 * 分区，缺口全部出现在 `rescanRequired` 里，读侧不会看到「看起来完整、实际缺一半」的清单。
 *
 * 生成结果一律过 `validateManifestV2`（model/ 层的唯一校验器），不在这里另写一套规则。
 */
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts';
import type { ManifestV2, ObjectEntry, ProviderCapability } from '../contracts.ts';
import { assertObjectPath, validateManifestV2 } from '../model/manifest.ts';
import type { SectionId } from '../../../schema/types.ts';
import type {
  ManifestSourceResult,
  MigratedSnapshotFacts,
  RescanRequirement,
  SnapshotSectionFact,
} from './types.ts';
import type { HomeBaseResolution } from './home-base.ts';

/** v2 清单生成用到的通道能力：读一份对象清单至少要能 list + read。 */
const MIGRATION_CAPABILITIES: readonly ProviderCapability[] = ['list', 'read'];

/**
 * 把 v1 的裸 sha256 hex（`hashSection` 的产物）或已带前缀的字符串统一成 `sha256:<64 hex>`。
 * 形状不合规 → null（调用方据此跳过该分区，不编造 hash）。
 */
export function asContentHash(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw === '') return null;
  const value = raw.startsWith('sha256:') ? raw.slice('sha256:'.length) : raw;
  return /^[0-9a-f]{64}$/.test(value) ? `sha256:${value}` : null;
}

/**
 * 拼一个 v2 对象路径（相对 DSH_HOME 的 POSIX 路径）。
 *
 * `base` 由调用方按分区给（如 skills → `skills`、agentPresets → `.agent-presets`）；
 * 拼完立刻过 `assertObjectPath`，穿越/绝对路径在这一步就失败，不会带进清单。
 */
export function joinObjectPath(base: string, relativePath: string): string {
  const normBase = base.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  const normRel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const joined = normBase === '' ? normRel : `${normBase}/${normRel}`;
  assertObjectPath(joined, 'migrate.objectPath');
  return joined;
}

export interface MigratedManifestInput {
  readonly groupId: string;
  readonly deviceId: string;
  readonly providerId: string;
  readonly createdAt: string;
  readonly objects: readonly ObjectEntry[];
  readonly sections: Readonly<Record<string, { hash: string; objectCount: number; encrypted: boolean }>>;
}

/**
 * 组一份**新的** generation=1 清单（v2 首个 generation 只能从 1 起，`parentGeneration=null`）。
 *
 * 不提供 generation 参数是刻意的：迁移出来的清单若允许指定 generation，就能凭参数跳过连续性
 * 约束（R-11：generation 必须与祖先内容一一对应），而迁移没有任何 v2 祖先可继承。
 */
export function buildMigratedManifest(input: MigratedManifestInput): ManifestV2 {
  const objects: Record<string, ObjectEntry> = {};
  for (const entry of input.objects) objects[entry.path] = entry;
  const candidate: ManifestV2 = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: input.groupId,
    providerId: input.providerId,
    deviceId: input.deviceId,
    createdAt: input.createdAt,
    generation: 1,
    parentGeneration: null,
    objects,
    tombstones: {},
    sections: input.sections as ManifestV2['sections'],
    capabilitiesUsed: [...MIGRATION_CAPABILITIES],
  };
  return validateManifestV2(candidate);
}

/** 挑选「最可信的那一份」快照：最新的、明文可读的（加密快照的字节可能仍含脱敏语义，不用）。 */
function pickSourceSnapshot(
  snapshots: readonly MigratedSnapshotFacts[],
): MigratedSnapshotFacts | null {
  const usable = snapshots
    .filter((snapshot) => snapshot.status === 'ok' && !snapshot.encrypted && snapshot.id !== null)
    .sort((left, right) => {
      const a = left.createdAt ?? '';
      const b = right.createdAt ?? '';
      if (a === b) return 0;
      return a < b ? 1 : -1;
    });
  return usable[0] ?? null;
}

export interface ManifestSourceOptions {
  readonly groupId: string;
  readonly deviceId: string;
  readonly providerId: string;
  readonly createdAt: string;
  /**
   * 分区 → home 相对基准目录。三态语义见 `home-base.ts`：
   * `string`（含 `''` = home 根）可用；`undefined` = 该分区在 v1 里不是文件类分区；
   * `null` = 是文件类分区但基准未知。
   */
  readonly homeBaseOf: (section: SectionId) => HomeBaseResolution;
}

/** 一个分区的对象条目生成结论（供 `rescanRequired` 记账）。 */
type SectionObjects =
  | { readonly kind: 'ok'; readonly objects: readonly ObjectEntry[]; readonly sectionHash: string }
  | { readonly kind: 'skip'; readonly reason: RescanRequirement };

function objectsOfSection(
  snapshot: MigratedSnapshotFacts,
  fact: SnapshotSectionFact,
  homeBase: string,
): SectionObjects {
  const section = fact.section;
  if (fact.redactedPaths.length > 0 || fact.excludedPaths.length > 0) {
    return {
      kind: 'skip',
      reason: {
        section,
        reason: 'redaction-may-alter-bytes',
        detail: `snapshot records ${fact.redactedPaths.length} redacted / ${fact.excludedPaths.length} excluded paths for this section: `
          + 'bytes are no longer local originals, so they cannot back a v2 baseline',
      },
    };
  }
  const declaredHash = asContentHash(fact.declaredHash);
  if (declaredHash === null) {
    return {
      kind: 'skip',
      reason: {
        section,
        reason: 'no-object-level-hash',
        detail: 'snapshot declares no hash for this section: v2 cannot trust a section hash',
      },
    };
  }
  const files = snapshot.files.filter((file) => file.section === section);
  if (files.length === 0) {
    return {
      kind: 'skip',
      reason: {
        section,
        reason: 'no-object-level-hash',
        detail: 'section has no file entries in the snapshot (empty sections yield no objects, never an empty set that overrides the local tree)',
      },
    };
  }
  const objects: ObjectEntry[] = [];
  for (const file of files) {
    const hash = asContentHash(file.contentHash);
    if (hash === null) {
      return {
        kind: 'skip',
        reason: {
          section,
          reason: 'no-object-level-hash',
          detail: `file ${file.relativePath} has no trusted content hash`,
        },
      };
    }
    objects.push({
      path: joinObjectPath(homeBase, file.relativePath),
      hash,
      size: file.sizeBytes ?? 0,
      kind: 'file',
    });
  }
  return { kind: 'ok', objects, sectionHash: declaredHash };
}

/**
 * 由快照事实生成 v2 清单。
 *
 * 返回 `manifest: null` 的三种情形都会给出 `skipped` 原因：没有可用快照、没有调用方基准、
 * 或一个对象都没能产出（空清单会声称「本机没有内容」，那是假的）。
 */
export function planManifestFromSnapshots(
  snapshots: readonly MigratedSnapshotFacts[],
  opts: ManifestSourceOptions,
): ManifestSourceResult {
  const skipped: RescanRequirement[] = [];
  const source = pickSourceSnapshot(snapshots);
  if (source === null) {
    const locked = snapshots.some((snapshot) => snapshot.status === 'locked');
    skipped.push({
      section: null,
      reason: locked ? 'encrypted-without-password' : 'snapshot-missing',
      detail: locked
        ? 'the only snapshot is encrypted and no password was supplied: section contents unreadable'
        : 'no readable plaintext snapshot (migration never reads the remote, and never reads the derived latest/ view)',
    });
    return { manifest: null, objects: [], skipped, sourceSnapshotId: null };
  }

  const objects: ObjectEntry[] = [];
  const sections: Record<string, { hash: string; objectCount: number; encrypted: boolean }> = {};
  for (const fact of source.sectionFacts) {
    const homeBase = opts.homeBaseOf(fact.section);
    if (homeBase === undefined) {
      // v1 里不是文件类分区（JSON / 无载荷）：v2 没有对象形态，绝不用 v1 分区 hash 折算 objectCount
      skipped.push({
        section: fact.section,
        reason: 'no-object-level-hash',
        detail: 'not a file section in v1: v2 has no object form, rescan required',
      });
      continue;
    }
    if (homeBase === null) {
      skipped.push({
        section: fact.section,
        reason: 'home-base-unknown',
        detail: 'file section without a resolved home base: object paths cannot be derived safely',
      });
      continue;
    }
    const built = objectsOfSection(source, fact, homeBase);
    if (built.kind === 'skip') {
      skipped.push(built.reason);
      continue;
    }
    for (const entry of built.objects) objects.push(entry);
    sections[fact.section] = {
      hash: built.sectionHash,
      objectCount: built.objects.length,
      encrypted: false,
    };
  }

  if (objects.length === 0) {
    if (skipped.length === 0) {
      skipped.push({
        section: null,
        reason: 'no-object-level-hash',
        detail: 'snapshot carries no file sections; a v2 manifest would degenerate to an empty inventory (not generated)',
      });
    }
    return { manifest: null, objects: [], skipped, sourceSnapshotId: source.id };
  }

  const manifest = buildMigratedManifest({
    groupId: opts.groupId,
    deviceId: opts.deviceId,
    providerId: opts.providerId,
    createdAt: opts.createdAt,
    objects,
    sections,
  });
  return { manifest, objects, skipped, sourceSnapshotId: source.id };
}
