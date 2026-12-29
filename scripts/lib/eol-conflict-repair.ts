/**
 * 换行假冲突一次性修复（2026-12-17-git-byte-transparent-sync T3）。
 *
 * 背景：Windows 本地 CRLF 与 git blob LF 在字节哈希下被判定成 delete-vs-modify。
 * 本模块只处理**可证明仅换行差异**的冲突：
 *   - 冲突为非 open 之外的 ignore；只认 `delete-vs-modify` 且基线、本机删除状态一致；
 *   - 归档原文哈希等于基线祖先；归档原文 CRLF→LF 归一后与远端 blob 字节完全一致；
 *   - 真正内容不同的冲突一律进 skipped，不触碰、不关闭。
 *
 * 默认只读（planEolRepair）给出修复计划；applyEolRepair 必须由调用方显式传入方向：
 *   - `delete-remote`：删除远端对象 + 清单落墓碑 + 基线移除（以当前本机 122 个技能为准）；
 *   - `restore-local`：按远端 blob 字节恢复本机文件 + 清单哈希对齐实际字节 + 基线对齐。
 * 两种方向都会先做时间戳快照（冲突库、基线、旧远端清单与 commit）再写。
 */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { hashBytes } from '../../src/sync/v2/core/handlers/conflict.ts';
import type { ContentHash, ManifestV2, ObjectEntry, ObjectPath } from '../../src/sync/v2/contracts.ts';
import type { SectionId } from '../../src/schema/types.ts';
import { readManifestV2, writeManifestV2 } from '../../src/sync/v2/model/manifest.ts';
import { createSyncV2ConflictStore } from '../../src/sync/v2/state/conflict-store.ts';
import { baselineOriginFor, createBaselineStore, originBaselinePath } from '../../src/sync/v2/engine/baseline-store.ts';
import { advanceLocalBaseline, buildRemoteManifest, projectSectionDigest } from '../../src/sync/v2/engine/landed-baseline.ts';
import type { LandedObjectRecord } from '../../src/sync/v2/coordinator/types.ts';
import { GitProvider } from '../../src/sync/v2/providers/git-provider.ts';
import type { GitExecFn } from '../../src/sync/git/git-transport.ts';
import type { GitBytesExecFn } from '../../src/sync/v2/providers/git-remote-view.ts';
import { isENOENT } from '../../src/utils/guards.ts';
import { isSyncTransportError } from '../../src/sync/transport.ts';
import { pathBelongsToSection } from '../../src/sync/v2/engine/executor.ts';
import {
  isManagedV2Workdir,
  normalizeGitRepoUrl,
  readWorkIdentity,
} from '../../src/sync/v2/providers/git-remote-view.ts';

export type EolRepairDirection = 'delete-remote' | 'restore-local';

export interface EolRepairOptions {
  readonly syncDir: string;
  /** 缺省 `default`。 */
  readonly groupId?: string | null;
  /** 缺省 `skills`。 */
  readonly sectionId?: SectionId;
  /** 缺省 `<syncDir>/v2/work`。 */
  readonly workdir?: string;
  /**
   * 缺省从 `<syncDir>/sync-config.json` 的 `git.subdir` 推出 `<subdir>/objects`，
   * 否则用 `objects`（与 host-diff 的真实 v2 口径一致）。
   */
  readonly objectsRoot?: string;
  readonly repoUrl?: string;
  readonly branch?: string;
  /** 本机分区根目录（例如 `~/.dsh/skills`）。 */
  readonly localDir: string;
  /** 旧内容来源目录（例如 `~/.dsh/skills-archive`），用于证明「仅换行差异」。 */
  readonly archiveDir: string;
  readonly now?: () => number;
  readonly exec?: GitExecFn;
  readonly execBytes?: GitBytesExecFn;
}

export interface EolRepairCandidate {
  readonly path: ObjectPath;
  readonly conflictId: string;
  readonly ancestorHash: ContentHash;
  /** 远端实际 blob 字节的哈希。 */
  readonly remoteHash: ContentHash;
  /** 远端 manifest 记录的哈希（可能因旧写路径而失真）。 */
  readonly manifestHash: ContentHash | null;
  readonly remoteSize: number;
}

export type EolRepairSkipReason =
  | 'not-delete-vs-modify'
  | 'local-present'
  | 'ancestor-missing'
  | 'ancestor-mismatch'
  | 'remote-missing'
  | 'source-missing'
  | 'not-eol-only'
  | 'already-converged';

export interface EolRepairSkipped {
  readonly path: ObjectPath;
  readonly reason: EolRepairSkipReason;
}

export interface EolRepairPlan {
  readonly groupId: string;
  readonly sectionId: SectionId;
  readonly totalOpenConflicts: number;
  readonly candidates: readonly EolRepairCandidate[];
  readonly skipped: readonly EolRepairSkipped[];
  /** 候选中远端 manifest 哈希与实际 blob 哈希不一致的条数。 */
  readonly manifestMismatchCount: number;
}

export interface EolRepairApplyOptions extends EolRepairOptions {
  readonly direction: EolRepairDirection;
}

export interface EolRepairResult {
  readonly direction: EolRepairDirection;
  readonly snapshotDir: string;
  readonly repairedCount: number;
  readonly paths: readonly ObjectPath[];
  readonly manifestGeneration: number;
  readonly baselineGeneration: number;
}

interface Inspection {
  readonly plan: EolRepairPlan;
  readonly provider: GitProvider;
  readonly remoteManifest: ManifestV2;
  readonly manifestBytes: Uint8Array;
  readonly baseline: ManifestV2;
  readonly conflictStore: ReturnType<typeof createSyncV2ConflictStore>;
  readonly pinOid: string;
  readonly origin: string;
}

export class EolRepairError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(`sync-v2-eol-repair:${code}: ${message}`, options);
    this.name = 'EolRepairError';
    this.code = code;
  }
}

/** 归一只把 CRLF 变成 LF（二进制/孤立 CR 原样保留），用于证明两边「仅换行不同」。 */
export function normalizeEolBytes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.byteLength);
  let write = 0;
  for (let index = 0; index < bytes.byteLength; index += 1) {
    if (bytes[index] === 0x0d && bytes[index + 1] === 0x0a) continue;
    out[write] = bytes[index] as number;
    write += 1;
  }
  return out.subarray(0, write);
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

async function readOptionalBytes(path: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(path));
  } catch (err) {
    if (isENOENT(err)) return null;
    throw err;
  }
}

function relativeToSection(sectionId: SectionId, path: ObjectPath): string | null {
  const prefix = `${sectionId}/`;
  if (!path.startsWith(prefix)) return null;
  const rel = path.slice(prefix.length);
  const segments = rel.split('/');
  if (segments.length === 0 || segments.some((seg) => seg === '' || seg === '.' || seg === '..')) return null;
  return rel;
}

/**
 * 归档里找与祖先哈希完全一致的旧内容。
 * 先查原路径；旧版本归档可能把扁平技能放在 `_flat-md/`（`foo.md` 或 `foo/SKILL.md` 的旧形态），
 * 仅当其字节哈希等于基线祖先时才采用。
 */
async function findArchiveSource(
  archiveDir: string,
  rel: string,
  ancestorHash: ContentHash,
): Promise<{ readonly kind: 'ok'; readonly bytes: Uint8Array } | { readonly kind: 'missing' | 'ancestor-mismatch' }> {
  const exact = join(archiveDir, ...rel.split('/'));
  const exactBytes = await readOptionalBytes(exact);
  if (exactBytes !== null) {
    return hashBytes(exactBytes) === ancestorHash
      ? { kind: 'ok', bytes: exactBytes }
      : { kind: 'ancestor-mismatch' };
  }
  const flatCandidates: string[] = [];
  if (rel.endsWith('.md')) flatCandidates.push(join(archiveDir, '_flat-md', ...rel.split('/')));
  if (rel.endsWith('/SKILL.md')) {
    flatCandidates.push(join(archiveDir, '_flat-md', `${rel.slice(0, -'/SKILL.md'.length)}.md`));
  }
  let sawMismatch = false;
  for (const candidate of flatCandidates) {
    const bytes = await readOptionalBytes(candidate);
    if (bytes === null) continue;
    if (hashBytes(bytes) === ancestorHash) return { kind: 'ok', bytes };
    sawMismatch = true;
  }
  return { kind: sawMismatch ? 'ancestor-mismatch' : 'missing' };
}

function sectionEntriesFor(
  objects: Readonly<Record<ObjectPath, ObjectEntry>>,
  sectionId: SectionId,
): Record<ObjectPath, ObjectEntry> {
  const out: Record<ObjectPath, ObjectEntry> = {};
  for (const [path, entry] of Object.entries(objects)) {
    const owned = entry.sectionId === sectionId
      || (entry.sectionId === undefined && pathBelongsToSection(path, sectionId));
    if (owned) out[path] = entry;
  }
  return out;
}

async function inspect(options: EolRepairOptions): Promise<Inspection> {
  const groupId = options.groupId ?? 'default';
  const sectionId = options.sectionId ?? 'skills';
  const workdir = options.workdir ?? join(options.syncDir, 'v2', 'work');
  const objectsRoot = await resolveObjectsRoot(options, workdir);
  const now = options.now ?? Date.now;
  const conflictStore = createSyncV2ConflictStore({ syncDir: options.syncDir, now });
  const identityForOrigin = await readWorkIdentity(workdir).catch(() => ({ kind: 'absent' as const }));
  const repoUrlForOrigin = options.repoUrl ?? (identityForOrigin.kind === 'ok' ? identityForOrigin.identity.repoUrlNormalized : '');
  let configuredBranch = '';
  try {
    const raw = await readFile(join(options.syncDir, 'sync-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { git?: { branch?: unknown } };
    if (typeof parsed.git?.branch === 'string') configuredBranch = parsed.git.branch.trim();
  } catch { /* 无配置：按 auto（与 runtime/namespace 一致） */ }
  const origin = baselineOriginFor({
    channel: 'git',
    repoUrl: repoUrlForOrigin,
    branch: configuredBranch === '' ? 'auto' : configuredBranch,
    objectsRoot,
  });
  const baselineStore = createBaselineStore({ syncDir: options.syncDir, now, origin });

  const baseline = await baselineStore.read(groupId);
  if (baseline === null) {
    throw new EolRepairError('baseline-missing', `no baseline for group ${JSON.stringify(groupId)} in ${options.syncDir}`);
  }
  // 预检身份，绝不把配置不一致的专属工作副本交给 provider 的隔离重建路径（那会改名工作副本）。
  if (isManagedV2Workdir(workdir)) {
    const identity = await readWorkIdentity(workdir);
    if (identity.kind === 'corrupt') {
      throw new EolRepairError('workdir-identity-corrupt', `workdir identity is unreadable: ${workdir}`);
    }
    if (identity.kind === 'ok') {
      if (identity.identity.objectsRoot !== objectsRoot) {
        throw new EolRepairError(
          'workdir-config-mismatch',
          `workdir objectsRoot ${JSON.stringify(identity.identity.objectsRoot)} != resolved ${JSON.stringify(objectsRoot)}; pass --objects-root or fix sync-config.json`,
        );
      }
      if (options.branch !== undefined && identity.identity.branch !== options.branch) {
        throw new EolRepairError(
          'workdir-config-mismatch',
          `workdir branch ${JSON.stringify(identity.identity.branch)} != requested ${JSON.stringify(options.branch)}`,
        );
      }
      if (options.repoUrl !== undefined
        && identity.identity.repoUrlNormalized !== normalizeGitRepoUrl(options.repoUrl)) {
        throw new EolRepairError('workdir-config-mismatch', 'workdir repoUrl does not match --repo-url');
      }
    }
  }
  const provider = new GitProvider({
    workdir,
    objectsRoot,
    ...(options.repoUrl === undefined ? {} : { repoUrl: options.repoUrl }),
    ...(options.branch === undefined ? {} : { branch: options.branch }),
    ...(options.exec === undefined ? {} : { exec: options.exec }),
    ...(options.execBytes === undefined ? {} : { execBytes: options.execBytes }),
    id: `git:${workdir}`,
  });
  await provider.connect();
  const pin = provider.defaultReadPin;
  if (pin?.kind !== 'git-commit') {
    throw new EolRepairError('remote-pin-unavailable', 'provider did not establish a git commit pin');
  }
  const manifestBytes = await provider.read({ key: 'manifest.json' });
  const parsedManifest = readManifestV2(manifestBytes);
  if (parsedManifest.kind !== 'ok') {
    throw new EolRepairError('manifest-unreadable', `remote manifest is ${parsedManifest.kind}`);
  }
  const remoteManifest = parsedManifest.manifest;

  const allOpen = (await conflictStore.list()).filter((record) => record.state === 'open');
  const scopedOpen = allOpen.filter((record) => {
    if (record.sectionId !== undefined) return record.sectionId === sectionId;
    return pathBelongsToSection(record.path, sectionId);
  });

  const candidates: EolRepairCandidate[] = [];
  const skipped: EolRepairSkipped[] = [];
  let manifestMismatchCount = 0;
  for (const record of scopedOpen) {
    if (record.reason !== 'delete-vs-modify') {
      skipped.push({ path: record.path, reason: 'not-delete-vs-modify' });
      continue;
    }
    if ((record.local?.hash ?? null) !== null) {
      skipped.push({ path: record.path, reason: 'local-present' });
      continue;
    }
    const ancestorHash = record.ancestor?.hash ?? null;
    if (ancestorHash === null) {
      skipped.push({ path: record.path, reason: 'ancestor-missing' });
      continue;
    }
    const baselineEntry = baseline.objects[record.path];
    if (baselineEntry === undefined || baselineEntry.hash !== ancestorHash) {
      skipped.push({ path: record.path, reason: 'ancestor-mismatch' });
      continue;
    }
    const rel = relativeToSection(sectionId, record.path);
    if (rel === null) {
      skipped.push({ path: record.path, reason: 'source-missing' });
      continue;
    }
    const localBytes = await readOptionalBytes(join(options.localDir, ...rel.split('/')));
    if (localBytes !== null) {
      // 冲突记录声称本地已删除；磁盘上文件又出现了 → 不自动处理，交还人工/正常同步
      skipped.push({ path: record.path, reason: 'local-present' });
      continue;
    }
    const archiveSource = await findArchiveSource(options.archiveDir, rel, ancestorHash);
    if (archiveSource.kind !== 'ok') {
      skipped.push({
        path: record.path,
        reason: archiveSource.kind === 'missing' ? 'source-missing' : 'ancestor-mismatch',
      });
      continue;
    }
    const archiveBytes = archiveSource.bytes;
    let remoteBytes: Uint8Array;
    try {
      remoteBytes = await provider.read({ key: record.path });
    } catch (err) {
      if (isSyncTransportError(err) && err.kind === 'notfound') {
        skipped.push({ path: record.path, reason: 'remote-missing' });
        continue;
      }
      throw err;
    }
    const remoteHash = hashBytes(remoteBytes);
    if (remoteHash === ancestorHash) {
      skipped.push({ path: record.path, reason: 'already-converged' });
      continue;
    }
    if (!bytesEqual(normalizeEolBytes(archiveBytes), normalizeEolBytes(remoteBytes))) {
      skipped.push({ path: record.path, reason: 'not-eol-only' });
      continue;
    }
    const manifestHash = remoteManifest.objects[record.path]?.hash ?? null;
    if (manifestHash !== null && manifestHash !== remoteHash) manifestMismatchCount += 1;
    candidates.push({
      path: record.path,
      conflictId: record.conflictId,
      ancestorHash,
      remoteHash,
      manifestHash,
      remoteSize: remoteBytes.byteLength,
    });
  }
  candidates.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const plan: EolRepairPlan = {
    groupId: String(groupId),
    sectionId,
    totalOpenConflicts: scopedOpen.length,
    candidates,
    skipped,
    manifestMismatchCount,
  };
  return { plan, provider, remoteManifest, manifestBytes, baseline, conflictStore, pinOid: pin.oid, origin };
}

/** 与 host-diff 同口径：`sync-config.json` 的 git.subdir → `<subdir>/objects`，否则 `objects`。 */
async function resolveObjectsRoot(options: EolRepairOptions, workdir: string): Promise<string> {
  if (options.objectsRoot !== undefined && options.objectsRoot.trim() !== '') {
    return options.objectsRoot.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  }
  try {
    const raw = await readFile(join(options.syncDir, 'sync-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { git?: { subdir?: unknown } };
    const subdir = typeof parsed.git?.subdir === 'string'
      ? parsed.git.subdir.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
      : '';
    if (subdir !== '') return `${subdir}/objects`;
  } catch (err) {
    if (!isENOENT(err)) {
      throw new EolRepairError('sync-config-unreadable', `cannot read sync-config.json: ${String(err)}`, { cause: err });
    }
  }
  void workdir;
  return 'objects';
}

/** 只读：计算可修复的换行假冲突计划（不修改冲突库、基线、本机文件或远端）。 */
export async function planEolRepair(options: EolRepairOptions): Promise<EolRepairPlan> {
  return (await inspect(options)).plan;
}

/** 执行修复；先快照，再按显式方向写入远端与本地状态。 */
export async function applyEolRepair(options: EolRepairApplyOptions): Promise<EolRepairResult> {
  if (options.direction !== 'delete-remote' && options.direction !== 'restore-local') {
    throw new EolRepairError('invalid-direction', `unsupported direction: ${String(options.direction)}`);
  }
  const groupId = options.groupId ?? 'default';
  const sectionId = options.sectionId ?? 'skills';
  const nowMs = (options.now ?? Date.now)();
  const at = new Date(nowMs).toISOString();
  const inspection = await inspect(options);
  const { plan, provider, remoteManifest, manifestBytes, baseline, conflictStore, pinOid } = inspection;
  if (plan.candidates.length === 0) {
    throw new EolRepairError('nothing-to-repair', 'no provable EOL-only delete-vs-modify conflicts found');
  }

  const snapshotDir = join(options.syncDir, 'v2', 'backups', `eol-repair-${nowMs}`);
  await mkdir(snapshotDir, { recursive: true });
  const copyOptional = async (from: string, name: string): Promise<void> => {
    try {
      await copyFile(from, join(snapshotDir, name));
    } catch (err) {
      if (!isENOENT(err)) throw err;
    }
  };
  await copyOptional(join(options.syncDir, 'v2', 'conflicts.json'), 'conflicts.json');
  await copyOptional(originBaselinePath(options.syncDir, groupId, inspection.origin), 'baseline.json');
  await writeFile(join(snapshotDir, 'remote-manifest.json'), manifestBytes);
  await writeFile(join(snapshotDir, 'plan.json'), `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
  await writeFile(
    join(snapshotDir, 'meta.json'),
    `${JSON.stringify({
      at,
      direction: options.direction,
      groupId: String(groupId),
      sectionId,
      previousRemoteHead: pinOid,
      previousManifestGeneration: remoteManifest.generation,
      candidateCount: plan.candidates.length,
      skippedCount: plan.skipped.length,
    }, null, 2)}\n`,
    'utf8',
  );

  const records: LandedObjectRecord[] = [];
  const nextObjects: Record<ObjectPath, ObjectEntry> = { ...baseline.objects };
  for (const candidate of plan.candidates) {
    if (options.direction === 'restore-local') {
      records.push({
        path: candidate.path,
        action: 'pulled',
        localHash: candidate.remoteHash,
        remoteHash: candidate.remoteHash,
        size: candidate.remoteSize,
        kind: 'file',
        sectionId,
      });
      nextObjects[candidate.path] = {
        path: candidate.path,
        hash: candidate.remoteHash,
        size: candidate.remoteSize,
        kind: 'file',
        sectionId,
      };
    } else {
      records.push({ path: candidate.path, action: 'removed-remote', localHash: null, remoteHash: null, sectionId });
      delete nextObjects[candidate.path];
    }
  }
  const nextSectionEntries = sectionEntriesFor(nextObjects, sectionId);
  const nextDigest = projectSectionDigest(nextSectionEntries, [], baseline.sections[sectionId]?.encrypted === true);
  const nextBaseline = advanceLocalBaseline({
    groupId: String(groupId),
    previous: baseline,
    landed: records,
    deviceId: baseline.deviceId,
    providerId: baseline.providerId,
    capabilitiesUsed: baseline.capabilitiesUsed,
    at,
    sections: { [sectionId]: nextDigest },
  });
  const nextRemote = buildRemoteManifest({
    groupId: String(groupId),
    observed: remoteManifest,
    baseline,
    committed: records,
    deviceId: baseline.deviceId,
    providerId: provider.id,
    capabilitiesUsed: remoteManifest.capabilitiesUsed,
    at,
    sections: { [sectionId]: nextDigest },
  });
  const manifestBytesNext = writeManifestV2(nextRemote);

  // 远端写入：delete-remote 用单批提交（删对象 + 写新清单）；restore-local 只提交新清单。
  if (options.direction === 'delete-remote') {
    await provider.beginBatch();
    try {
      for (const candidate of plan.candidates) await provider.remove(candidate.path);
      await provider.write('manifest.json', manifestBytesNext);
      await provider.flushBatch(`eol repair: delete remote (${String(plan.candidates.length)} objects)`);
    } catch (err) {
      await provider.abortBatch();
      throw err;
    }
  } else {
    await provider.write('manifest.json', manifestBytesNext);
  }

  // 本机恢复（远端写入成功后）
  if (options.direction === 'restore-local') {
    const baselineStore = createBaselineStore({ syncDir: options.syncDir, now: () => nowMs, origin: inspection.origin });
    for (const candidate of plan.candidates) {
      const rel = relativeToSection(sectionId, candidate.path);
      if (rel === null) throw new EolRepairError('path-out-of-section', candidate.path);
      const bytes = await provider.read({ key: candidate.path });
      if (hashBytes(bytes) !== candidate.remoteHash) {
        throw new EolRepairError('remote-changed', `${candidate.path} changed since plan was computed`);
      }
      const target = join(options.localDir, ...rel.split('/'));
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
    }
    await baselineStore.write(groupId, nextBaseline);
  } else {
    const baselineStore = createBaselineStore({ syncDir: options.syncDir, now: () => nowMs, origin: inspection.origin });
    await baselineStore.write(groupId, nextBaseline);
  }

  for (const candidate of plan.candidates) {
    await conflictStore.resolve(candidate.path);
  }

  return {
    direction: options.direction,
    snapshotDir,
    repairedCount: plan.candidates.length,
    paths: plan.candidates.map((candidate) => candidate.path),
    manifestGeneration: nextRemote.generation,
    baselineGeneration: nextBaseline.generation,
  };
}
