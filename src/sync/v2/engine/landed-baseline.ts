/**
 * 「本机基线更新器」与「远端 manifest 构造器」的**分家契约**（R1-0 冻结；BUG-02 / BUG-05 / BUG-07 的接口）。
 *
 * 为什么必须分家：今天 `runtime.ts` 的 `computeNextBaseline` 一个函数同时回答两个**不同的问题**，
 * 三条 P0 全部由此而来：
 * - BUG-02：`pull` 之后又 `local.scan()` 重扫本机，把「本机现状」当成「双端已收敛的基线」。
 *   未推送的本机新建/编辑因此进基线；下一轮 pull 见 `local === baseline && remote === undefined`
 *   就删本机新建，见 `local === baseline && remote !== baseline` 就把本机改动回滚成远端旧版。
 * - BUG-05：同一个函数在 `prev === null` 时回落成远端整份 manifest，把本机**本轮没参与**的分区
 *   也写进本机基线；下一轮同步那个本机为空的分区，就按「本机全删、远端未改」把远端清空。
 * - BUG-07：同一个函数里 `prev ?? observed` 优先本机基线，却用它去派生**远端**新清单，
 *   而 CAS 期望值是执行后重读的实时远端 —— 期望值与内容同时错位，CAS 形同虚设。
 *
 * 分家后两者的输入面互不相交，混用会立刻编译不过：
 * - `advanceLocalBaseline`：只吃「旧本机基线」+「本轮逐对象落地记录」。
 *   **不读远端整份 manifest，也不再扫本机。**
 * - `buildRemoteManifest`：只吃「执行前原子捕获的远端已提交 manifest」+「本轮已提交对象」。
 *   本机基线只用于墓碑与分区摘要比较，不参与 objects 派生。
 *
 * 本轮（R1-0）只冻结类型与签名：两个语义函数是**显式空壳**，抛 `not-implemented`
 * （`coordinator/errors.ts` 的 `UNSUPPORTED_HINTS` 已收录该码 ⇒ 归 `unsupported`、非可重试，
 * 不会变成无限重试）。语义由 BUG-02 / BUG-05 / BUG-07 按 TDD 逐个接上：先写红测，再换实现。
 * 空壳在接通前不得被任何生产路径调用。
 */
import type { SectionId } from '../../../schema/types.ts';
import { createHash } from 'node:crypto';
import { SyncTransportError } from '../../transport.ts';
import { asContentHash } from '../v1-compat/manifest-build.ts';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts';
import type {
  ContentHash,
  DeviceId,
  ManifestV2,
  ObjectEntry,
  ObjectPath,
  ProviderCapability,
} from '../contracts.ts';
import type { LandedObjectRecord } from '../coordinator/types.ts';
import { enforceTombstoneLimit, tombstoneWatermarkOf, validateManifestV2 } from '../model/manifest.ts';

/** 分区摘要（`ManifestV2.sections` 的值；构造清单时原样带上）。 */
export interface SectionDigest {
  readonly hash: ContentHash;
  readonly objectCount: number;
  readonly encrypted: boolean;
}

/**
 * 分区摘要的**投影**（T5 / S-18）：写前扫描条目 + 本轮 landed 记录 ⇒ 收尾摘要。
 *
 * 写前缓存的摘要（`cachedSectionDigest`）只代表扫描那一刻；pull / merge / remove 写完之后
 * 本机文件已变，若直接拿旧摘要当最终值，manifest.sections 就会与最终文件不一致（S-18）。
 * 投影规则与分类表一致：被 landed 改写的路径按最终 `localHash` 替换（`null` = 删除），
 * `skipped` 保持扫描条目不变。分区 hash 算法与 `scan.ts` 的 `sectionHashOf` 逐字一致
 * （`sync-v2-section:v1\0` + 按 path 排序的 `path\0hash` 对）。
 */
export function projectSectionDigest(
  scanEntries: Readonly<Record<ObjectPath, ObjectEntry>>,
  landed: readonly LandedObjectRecord[],
  encrypted = false,
): SectionDigest {
  const entries = new Map<ObjectPath, ObjectEntry>();
  for (const [path, entry] of Object.entries(scanEntries)) entries.set(path, entry);

  for (const record of landed) {
    if (record.action === 'skipped') continue;
    if (record.localHash === null) {
      entries.delete(record.path);
      continue;
    }
    const existing = entries.get(record.path);
    const next: ObjectEntry = {
      path: record.path,
      hash: record.localHash,
      size: record.size ?? existing?.size ?? 0,
      kind: record.kind ?? existing?.kind ?? 'file',
      ...(record.mode === undefined
        ? existing?.mode === undefined ? {} : { mode: existing.mode }
        : { mode: record.mode }),
      ...(record.mtimeMs === undefined
        ? existing?.mtimeMs === undefined ? {} : { mtimeMs: existing.mtimeMs }
        : { mtimeMs: record.mtimeMs }),
      ...(record.sectionId === undefined
        ? existing?.sectionId === undefined ? {} : { sectionId: existing.sectionId }
        : { sectionId: record.sectionId }),
    };
    entries.set(record.path, next);
  }

  const ordered = [...entries.values()].sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
  const body = ordered
    .map((entry) => `${entry.path}\u0000${entry.hash}`)
    .sort()
    .join('\u0001');
  const digest = createHash('sha256')
    .update(new TextEncoder().encode(`sync-v2-section:v1\u0000${body}`))
    .digest('hex');
  const hash = asContentHash(digest);
  if (hash === null) {
    throw new SyncTransportError('projected section digest did not normalize to a content hash', {
      kind: 'protocol',
      retryable: false,
      code: 'manifest-invalid',
    });
  }
  return {
    hash,
    objectCount: ordered.length,
    encrypted,
  };
}

/**
 * 本机基线是否需要推进（T5 / S-07）：只有「本轮确有收敛变化」或「分区摘要变化」才写盘。
 *
 * 无变化轮（全部 in-sync / skipped 且摘要一致）返回 false，调用方不得调用
 * `advanceLocalBaseline` —— 后者每次都 `generation + 1`，写盘会让无变化轮产生字节变化。
 */
export function hasLocalBaselineChange(input: {
  readonly previous: ManifestV2 | null;
  readonly sectionId: SectionId;
  readonly digest?: SectionDigest;
  readonly landed: readonly LandedObjectRecord[];
}): boolean {
  const { previous, sectionId, digest, landed } = input;
  if (previous === null) {
    if (digest !== undefined && digest.objectCount > 0) return true;
    return landed.some(
      (record) =>
        record.action !== 'skipped'
        && (record.localHash === record.remoteHash || record.localHash === null || record.remoteHash === null),
    );
  }

  const previousDigest = previous.sections[sectionId];
  if (digest !== undefined) {
    if (
      previousDigest === undefined
      || previousDigest.hash !== digest.hash
      || previousDigest.objectCount !== digest.objectCount
      || previousDigest.encrypted !== digest.encrypted
    ) {
      return true;
    }
  }

  for (const record of landed) {
    if (record.action === 'skipped') continue;
    const path = record.path;
    if (record.localHash === null && record.remoteHash === null) {
      if (previous.objects[path] !== undefined || previous.tombstones[path] === undefined) return true;
      continue;
    }
    const converged =
      record.localHash !== null && record.remoteHash !== null && record.localHash === record.remoteHash;
    if (!converged) continue;
    const prior = previous.objects[path];
    if (prior === undefined || prior.hash !== record.localHash || previous.tombstones[path] !== undefined) {
      return true;
    }
  }
  return false;
}

/**
 * 本机基线更新器的输入（BUG-02 / BUG-05）。
 *
 * 语义边界：`previous === null` 表示本机**从未与远端收敛过任何东西**，此时基线只记录
 * 本轮 `landed` 里的对象 —— 远端其它分区的条目一条都不许抄进来（BUG-05）。
 */
export interface LocalBaselineAdvanceInput {
  readonly groupId: string;
  /** 旧本机基线（`null` = 首次配对）；本次更新的唯一历史来源。 */
  readonly previous: ManifestV2 | null;
  /** 本轮逐对象落地记录；基线推进的唯一增量来源。 */
  readonly landed: readonly LandedObjectRecord[];
  readonly deviceId: DeviceId;
  readonly deviceName?: string;
  readonly providerId: string;
  readonly capabilitiesUsed: readonly ProviderCapability[];
  /** 本轮提交时间（ISO-8601），由调用方注入以保证可复现。 */
  readonly at: string;
  /** 本轮涉及分区的摘要；缺省 = 该分区摘要不发生变更。 */
  readonly sections?: Readonly<Partial<Record<SectionId, SectionDigest>>>;
}

/**
 * 远端 manifest 构造器的输入（BUG-07 / BUG-08）。
 *
 * 语义边界：`observed` 必须是**执行前**原子捕获的那份已提交清单（连同它的字节哈希/ETag 一起
 * 用作 CAS 期望值）；`committed` 只含本轮真正写成功的对象。执行结束后不许重读远端来补这两个值。
 */
export interface RemoteManifestBuildInput {
  readonly groupId: string;
  /** 执行前捕获的远端已提交 manifest（`null` = 远端尚无清单）。 */
  readonly observed: ManifestV2 | null;
  /** 本机基线；仅用于墓碑与分区摘要比较，不参与 objects 派生。 */
  readonly baseline: ManifestV2 | null;
  /** 本轮已提交到远端的对象（写成功且应当进清单的那些）。 */
  readonly committed: readonly LandedObjectRecord[];
  readonly deviceId: DeviceId;
  readonly providerId: string;
  readonly capabilitiesUsed: readonly ProviderCapability[];
  readonly at: string;
  /** 本轮已提交对象的分区摘要。 */
  readonly sections: Readonly<Partial<Record<SectionId, SectionDigest>>>;
  /** 本轮墓碑截断后的水位；缺省不写该字段（见 `tombstoneFloorOf`）。 */
  readonly minTombstoneGeneration?: number;
}

/**
 * 旧本机基线 + 本轮落地记录 ⇒ 新的本机基线。
 *
 * 推进规则只有四条，其余一律「基线不动」：
 * 1. `skipped`：方向/能力不允许，本对象没动过 ⇒ 基线不动（R-08）。
 * 2. 双侧都无（`localHash === null && remoteHash === null`）⇒ 落墓碑、从 objects 移除。
 * 3. 双侧有且相等 ⇒ 这才叫「双端一致」，写进基线（形状面 `size`/`kind` 缺失则 fail-closed）。
 * 4. 其余（单侧为 null、或两侧不等）⇒ 未收敛，基线保持上一轮的旧值。
 *
 * 第 4 条是 BUG-02 的核心：以前用「事后 `local.scan()`」造基线，等于把「本机现状」
 * 冒充「双端一致」，未推送的本机新建/编辑因此进基线，下一轮就被当成删除/回滚处理。
 */
export function advanceLocalBaseline(input: LocalBaselineAdvanceInput): ManifestV2 {
  const previous = input.previous;
  const generation = (previous?.generation ?? 0) + 1;
  const objects: Record<ObjectPath, ObjectEntry> = { ...(previous?.objects ?? {}) };
  const tombstones: ManifestV2['tombstones'] = { ...(previous?.tombstones ?? {}) };

  for (const record of input.landed) {
    if (record.action === 'skipped') continue;

    const goneBothSides = record.localHash === null && record.remoteHash === null;
    if (goneBothSides) {
      delete objects[record.path];
      tombstones[record.path] = { at: input.at, deviceId: input.deviceId, generation };
      continue;
    }

    const converged =
      record.localHash !== null && record.remoteHash !== null && record.localHash === record.remoteHash;
    if (!converged) continue;

    if (record.size === undefined || record.kind === undefined) {
      throw new SyncTransportError(
        `landed object ${record.path} is converged but carries no manifest shape (size/kind)`,
        { kind: 'protocol', retryable: false, code: 'landed-object-shape-missing' },
      );
    }
    objects[record.path] = {
      path: record.path,
      hash: record.localHash as ContentHash,
      size: record.size,
      kind: record.kind,
      ...(record.mode === undefined ? {} : { mode: record.mode }),
      ...(record.mtimeMs === undefined ? {} : { mtimeMs: record.mtimeMs }),
      // BUG-06：落地记录带了分区就写进基线；没带就不写（读侧按「未知」回退路径前缀）。
      ...(record.sectionId === undefined ? {} : { sectionId: record.sectionId }),
    };
    // 路径重新出现 ⇒ 撤销旧墓碑
    delete tombstones[record.path];
  }

  const sections = { ...(previous?.sections ?? {}) } as ManifestV2['sections'];
  for (const [sectionId, digest] of Object.entries(input.sections ?? {})) {
    if (digest !== undefined) sections[sectionId as SectionId] = digest;
  }

  const capabilities = new Set<ProviderCapability>([
    ...(previous?.capabilitiesUsed ?? []),
    ...input.capabilitiesUsed,
  ]);

  return validateManifestV2({
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: input.groupId,
    generation,
    parentGeneration: previous?.generation ?? null,
    createdAt: input.at,
    deviceId: input.deviceId,
    ...(input.deviceName === undefined ? {} : { deviceName: input.deviceName }),
    providerId: input.providerId,
    objects,
    tombstones: enforceTombstoneLimit(tombstones).kept,
    sections,
    capabilitiesUsed: [...capabilities],
  });
}

/**
 * 执行前捕获的远端清单 + 本轮已提交对象 ⇒ 待 CAS 提交的远端新清单。
 *
 * 规则只有四条，objects **只**由 `observed` 与 `committed` 派生（本机基线一条都不抄）：
 * 1. `skipped`：没写远端 ⇒ 清单不动。
 * 2. `remoteHash !== null`：远端确实有这个内容 ⇒ 写进 objects，并撤销同名旧墓碑。
 * 3. `remoteHash === null` 且该路径在 `observed`/`baseline` 里出现过 ⇒ 从 objects 移除并落墓碑。
 * 4. `remoteHash === null` 且两侧都没见过 ⇒ 只保证不在 objects 里，不凭空造墓碑。
 *
 * `generation` 在**远端自己的代次链**上推进（`observed.generation + 1`），
 * 不用本机基线的代次：两者是不同设备的代次，混用会把对端的链读断。
 */
export function buildRemoteManifest(input: RemoteManifestBuildInput): ManifestV2 {
  const observed = input.observed;
  const generation = (observed?.generation ?? 0) + 1;
  const objects: Record<ObjectPath, ObjectEntry> = { ...(observed?.objects ?? {}) };
  const tombstones: ManifestV2['tombstones'] = { ...(observed?.tombstones ?? {}) };

  for (const record of input.committed) {
    if (record.action === 'skipped') continue;

    if (record.remoteHash === null) {
      const known =
        observed?.objects[record.path] !== undefined || input.baseline?.objects[record.path] !== undefined;
      delete objects[record.path];
      if (known) {
        tombstones[record.path] = { at: input.at, deviceId: input.deviceId, generation };
      }
      continue;
    }

    if (record.size === undefined || record.kind === undefined) {
      throw new SyncTransportError(
        `committed object ${record.path} carries no manifest shape (size/kind)`,
        { kind: 'protocol', retryable: false, code: 'landed-object-shape-missing' },
      );
    }
    objects[record.path] = {
      path: record.path,
      hash: record.remoteHash,
      size: record.size,
      kind: record.kind,
      ...(record.mode === undefined ? {} : { mode: record.mode }),
      ...(record.mtimeMs === undefined ? {} : { mtimeMs: record.mtimeMs }),
      // BUG-06：远端清单必须带归属，否则对端读回来只能靠路径前缀猜（四面同根会串台）。
      ...(record.sectionId === undefined ? {} : { sectionId: record.sectionId }),
    };
    // 路径重新出现 ⇒ 撤销旧墓碑
    delete tombstones[record.path];
  }

  const sections = { ...(observed?.sections ?? {}) } as ManifestV2['sections'];
  for (const [sectionId, digest] of Object.entries(input.sections)) {
    if (digest !== undefined) sections[sectionId as SectionId] = digest;
  }

  const capabilities = new Set<ProviderCapability>([
    ...(observed?.capabilitiesUsed ?? []),
    ...input.capabilitiesUsed,
  ]);

  // 水位只由 `enforceTombstoneLimit` 算（它知道到底丢了哪几条）；调用方给的是**下界提示**，
  // 取两者较大值，绝不回落到 0 去赦免真复活。
  const previousFloor = Math.max(
    tombstoneWatermarkOf(observed),
    input.minTombstoneGeneration ?? 0,
  );
  const limited = enforceTombstoneLimit(tombstones, undefined, previousFloor);

  return validateManifestV2({
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: input.groupId,
    generation,
    parentGeneration: observed?.generation ?? null,
    createdAt: input.at,
    deviceId: input.deviceId,
    providerId: input.providerId,
    objects,
    tombstones: limited.kept,
    sections,
    capabilitiesUsed: [...capabilities],
    minTombstoneGeneration: limited.minTombstoneGeneration,
  });
}

/**
 * 读远端清单的墓碑保留水位（`minTombstoneGeneration`）。
 *
 * 唯一职责：给执行侧的 `remoteTombstones.minTombstoneGeneration` 填值。
 * 口径（`docs/contracts/compat-matrix.md` §5.2，故意与写侧不对称）：
 * - 合法整数 ≥ 0 ⇒ 返回该值（`0` = 从未淘汰，照实返回 0，不折成 null）；
 * - 字段缺失 / 类型不合法 ⇒ `null` = **水位未知**，调用方按「可能已被截断」保守处理，
 *   **绝不得当成 0**（那等于宣称「从没截断过」，正是 PROBE-10 的入口）；
 * - `manifest === null`（远端尚无清单）⇒ `null`。
 *
 * 删除判定本身不在本文件：执行期唯一口径是 `executor.ts` 的 `evaluateRemoteDeletion`。
 */
export function tombstoneFloorOf(manifest: ManifestV2 | null): number | null {
  if (manifest === null) return null;
  const raw: unknown = manifest.minTombstoneGeneration;
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : null;
}
