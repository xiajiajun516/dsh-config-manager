/**
 * v1 快照（本地散文件目录 `localSnapshotsDir/<id>/`）→ 迁移事实。
 *
 * 只读、只描述可观察事实：分区级 hash、条目数、是否外置引用、是否有脱敏记录。
 * **不产出 home 路径**（那需要宿主给的分区基准，见 `manifest-build.ts`），也不把内容明文带出。
 *
 * 复用而不是重写 v1 的目录语义：
 * - `listSnapshotFiles`（`../layout.ts`）负责枚举且对符号链接 fail-closed —— 被入侵的快照
 *   放一个指向快照外的链接时，迁移绝不把它读成「本机内容」；
 * - `decryptSectionsPayload`（`../../snapshot-crypto.ts`）负责解密，密码错误/密文被篡改抛错；
 * - `hashSection`（`../sync-state.ts`）负责 JSON 分区的声明 hash 复核。
 *
 * 按代际分流（drill 实测依据）：真实机器的 `sync/snapshots/` 里同时存在 v1 同步快照
 * （`sync-<uuid>`，顶层 id/createdAt/manifest/sectionHashes）与 `src/core/backup.ts` 的
 * 备份快照（裸 uuid，顶层 schemaVersion/snapshotId/entryCount/blobHashes/metadataHash）。
 * 后者不是损坏、也不属本次迁移：判 `foreign`，只记账、不迁、不删、不进目标清单。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { errnoCodeOf, isENOENT, isRecord as isPlainObject } from '../../utils/guards.ts';
import { sha256Hex } from '../../utils/hashing.ts';
import { SECTION_FILE_PREFIXES, SECTION_IDS, SECTION_JSON_PATHS } from '../../schema/section-registry.ts';
import type { SectionData, SectionId } from '../../schema/types.ts';
import { isBlobRefsSection, isFilesSectionLike } from '../blob-store.ts';
import { createSnapshotFs } from '../fs.ts';
import {
  listSnapshotFiles,
  SNAPSHOT_KEEP_CONTENT,
  SNAPSHOT_KEEP_FILE,
  SNAPSHOT_MANIFEST_FILE,
} from '../layout.ts';
import { decryptCredentials } from '../../security/encryption.ts';
import { parseJsonSafe } from '../../utils/json.ts';
import { sectionsFromJsonSafe } from '../snapshot-json.ts';

async function decryptSectionsPayload(
  payload: EncryptedSections['encrypted'],
  password: string,
): Promise<Partial<Record<SectionId, SectionData>>> {
  if (password === '') throw new Error('decrypt password required');
  const plain = await decryptCredentials(Buffer.from(payload.data, 'base64'), payload.info, password);
  const parsed = parseJsonSafe(plain);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('encrypted content invalid');
  }
  return sectionsFromJsonSafe(parsed) as Partial<Record<SectionId, SectionData>>;
}
import { hashSection } from '../sync-state.ts';
import type { EncryptedSections } from '../transport.ts';
type SnapshotReadStatus = 'ok' | 'missing' | 'unreadable' | 'corrupt' | 'foreign' | 'locked';

export interface SnapshotSectionFact {
  readonly section: SectionId;
  readonly declaredHash: string | null;
  readonly entryCount: number;
  readonly contentAddressed: boolean;
  readonly hashVerified: boolean;
  readonly redactedPaths: readonly string[];
  readonly excludedPaths: readonly string[];
}

export interface SnapshotFileFact {
  readonly section: SectionId;
  readonly relativePath: string;
  readonly contentHash: string | null;
  readonly sizeBytes: number | null;
}

export interface MigratedSnapshotFacts {
  readonly dir: string;
  readonly status: SnapshotReadStatus;
  readonly id: string | null;
  readonly createdAt: string | null;
  readonly encrypted: boolean;
  readonly encryptionInfo: Readonly<Record<string, unknown>> | null;
  readonly manifest: Readonly<Record<string, unknown>> | null;
  readonly sectionIds: readonly SectionId[];
  readonly unknownSections: readonly string[];
  readonly sectionFacts: readonly SnapshotSectionFact[];
  readonly files: readonly SnapshotFileFact[];
  readonly detail: string | null;
}

const SNAPSHOT_ENCRYPTED_FILE = 'sections.encrypted.json';
const JSON_SECTION_FILE_ENCODING = 'utf8';
/** v1 同步快照目录名的固定前缀（`localSnapshotsDir/sync-<uuid>/`）。 */
const V1_SNAPSHOT_DIR_PREFIX = 'sync-';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asSectionId(value: string): SectionId | null {
  return (SECTION_IDS as readonly string[]).includes(value) ? (value as SectionId) : null;
}

/** 快照根 manifest（`SnapshotDirManifest`）的最小校验视图。 */
interface SnapshotDirManifestView {
  readonly id: string;
  readonly createdAt: string;
  readonly manifest: Record<string, unknown>;
  readonly sectionHashes: Record<string, string>;
}

type ManifestRead =
  | { readonly kind: 'missing' }
  | { readonly kind: 'unreadable'; readonly errno: string; readonly detail: string }
  | { readonly kind: 'corrupt'; readonly detail: string }
  | { readonly kind: 'foreign'; readonly detail: string }
  | { readonly kind: 'ok'; readonly value: SnapshotDirManifestView };

async function readSnapshotManifest(dir: string): Promise<ManifestRead> {
  const abs = path.join(dir, SNAPSHOT_MANIFEST_FILE);
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(abs);
  } catch (error) {
    if (isENOENT(error)) return { kind: 'missing' };
    return { kind: 'unreadable', errno: errnoCodeOf(error) ?? 'UNKNOWN', detail: messageOf(error) };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString('utf8')) as unknown;
  } catch (error) {
    return { kind: 'corrupt', detail: `${SNAPSHOT_MANIFEST_FILE}: ${messageOf(error)}` };
  }
  if (!isPlainObject(parsed)) return { kind: 'corrupt', detail: `${SNAPSHOT_MANIFEST_FILE} is not an object` };
  const id = parsed['id'];
  const createdAt = parsed['createdAt'];
  const manifest = parsed['manifest'];
  const sectionHashes = parsed['sectionHashes'];
  if (typeof id !== 'string' || typeof createdAt !== 'string') {
    // 按代际分流（drill 实测依据：`sync/snapshots/` 下混着 `src/core/backup.ts` 的备份快照，
    // 其 manifest.json 顶层是 schemaVersion/snapshotId/entryCount/blobHashes/metadataHash）。
    // v1 同步快照恒为 `sync-<uuid>`：同名缺身份就是真损坏，绝不放过（否则整代快照静默丢失）；
    // 其它名字缺身份 = 外来代际，原样留在原地。
    if (path.basename(path.resolve(dir)).startsWith(V1_SNAPSHOT_DIR_PREFIX)) {
      return { kind: 'corrupt', detail: `${SNAPSHOT_MANIFEST_FILE} lacks id/createdAt` };
    }
    return {
      kind: 'foreign',
      detail: `not a v1 sync snapshot shape: ${SNAPSHOT_MANIFEST_FILE} lacks id/createdAt and the dir name `
        + `does not start with ${V1_SNAPSHOT_DIR_PREFIX}`,
    };
  }
  if (!isPlainObject(manifest) || !isPlainObject(sectionHashes)) {
    return { kind: 'corrupt', detail: `${SNAPSHOT_MANIFEST_FILE}: manifest/sectionHashes is not an object` };
  }
  const hashes: Record<string, string> = {};
  for (const [key, value] of Object.entries(sectionHashes)) {
    if (typeof value !== 'string') {
      return { kind: 'corrupt', detail: `${SNAPSHOT_MANIFEST_FILE}: sectionHashes.${key} is not a string` };
    }
    hashes[key] = value;
  }
  return { kind: 'ok', value: { id, createdAt, manifest, sectionHashes: hashes } };
}

/** 快照 manifest 摘要里的文件分区脱敏记录（未在 `ManifestSummary` 类型里声明，按可选结构化读）。 */
interface RedactionIndex {
  readonly redacted: Readonly<Record<string, readonly string[]>>;
  readonly excluded: Readonly<Record<string, readonly string[]>>;
}

function readRedactionIndex(manifest: Record<string, unknown>): RedactionIndex {
  const raw = manifest['fileSectionRedactions'];
  const redacted: Record<string, string[]> = {};
  const excluded: Record<string, string[]> = {};
  if (!Array.isArray(raw)) return { redacted, excluded };
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    const section = entry['section'];
    const filePath = entry['path'];
    const action = entry['action'];
    if (typeof section !== 'string' || typeof filePath !== 'string') continue;
    if (action === 'redacted') {
      (redacted[section] ??= []).push(filePath);
    } else if (action === 'excluded') {
      (excluded[section] ??= []).push(filePath);
    }
  }
  return { redacted, excluded };
}

/** 枚举快照里某个文件类分区的相对路径；目录缺失 → 空数组（由声明 hash 决定这是不是错误）。 */
async function listSectionFiles(prefix: string, baseAbs: string, section: SectionId): Promise<string[]> {
  try {
    return await listSnapshotFiles(createSnapshotFs(), baseAbs, { prefix });
  } catch (error) {
    throw new Error(`snapshot section ${section} (${prefix}) unreadable: ${messageOf(error)}`);
  }
}

interface SectionProbe {
  readonly fact: SnapshotSectionFact;
  readonly files: readonly SnapshotFileFact[];
  readonly error: string | null;
}

/** JSON 分区：读文件、解析、用 v1 的 `hashSection` 复核声明 hash。 */
async function probeJsonSection(
  dir: string,
  section: SectionId,
  rel: string,
  declaredHash: string | null,
  redactions: RedactionIndex,
): Promise<SectionProbe> {
  const abs = path.join(dir, rel);
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(abs);
  } catch (error) {
    return {
      fact: {
        section,
        declaredHash,
        entryCount: 0,
        contentAddressed: false,
        hashVerified: false,
        redactedPaths: redactions.redacted[section] ?? [],
        excludedPaths: redactions.excluded[section] ?? [],
      },
      files: [],
      error: `${section} (${rel}) unreadable: ${isENOENT(error) ? 'file missing' : messageOf(error)}`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString(JSON_SECTION_FILE_ENCODING)) as unknown;
  } catch (error) {
    return {
      fact: {
        section,
        declaredHash,
        entryCount: 0,
        contentAddressed: false,
        hashVerified: false,
        redactedPaths: redactions.redacted[section] ?? [],
        excludedPaths: redactions.excluded[section] ?? [],
      },
      files: [],
      error: `${section} (${rel}) is not valid JSON: ${messageOf(error)}`,
    };
  }
  const actual = hashSection(parsed as SectionData);
  const verified = declaredHash === null || declaredHash === actual;
  return {
    fact: {
      section,
      declaredHash,
      entryCount: 1,
      contentAddressed: false,
      hashVerified: verified,
      redactedPaths: redactions.redacted[section] ?? [],
      excludedPaths: redactions.excluded[section] ?? [],
    },
    files: [],
    error: verified
      ? null
      : `${section} declared hash does not match content (declared ${declaredHash ?? 'none'}, recomputed ${actual})`,
  };
}

/** 文件类分区：外置引用形态读 `.blobs.json`，内联形态枚举文件（git 占位文件不算内容）。 */
async function probeFileSection(
  dir: string,
  section: SectionId,
  prefix: string,
  declaredHash: string | null,
  redactions: RedactionIndex,
): Promise<SectionProbe> {
  const refsAbs = path.join(dir, `${section}.blobs.json`);
  const files: SnapshotFileFact[] = [];
  try {
    const refsBytes = await fs.readFile(refsAbs);
    const parsed = JSON.parse(refsBytes.toString('utf8')) as unknown;
    if (!isBlobRefsSection(parsed)) {
      throw new Error(`${section}.blobs.json is not in the external-reference shape`);
    }
    for (const ref of parsed.blobRefs) {
      if (typeof ref.relativePath !== 'string' || typeof ref.blobHash !== 'string') {
        throw new Error(`${section}.blobs.json contains an invalid reference entry`);
      }
      files.push({
        section,
        relativePath: ref.relativePath,
        contentHash: ref.blobHash,
        sizeBytes: typeof ref.sizeBytes === 'number' ? ref.sizeBytes : null,
      });
    }
    return {
      fact: {
        section,
        declaredHash,
        entryCount: files.length,
        contentAddressed: true,
        // 外置引用的逐文件 hash 由 blob 仓保证；这里没读仓，绝不声称已核过整段 hash
        hashVerified: false,
        redactedPaths: redactions.redacted[section] ?? [],
        excludedPaths: redactions.excluded[section] ?? [],
      },
      files,
      error: null,
    };
  } catch (error) {
    if (!isENOENT(error)) {
      return {
        fact: {
          section,
          declaredHash,
          entryCount: 0,
          contentAddressed: true,
          hashVerified: false,
          redactedPaths: redactions.redacted[section] ?? [],
          excludedPaths: redactions.excluded[section] ?? [],
        },
        files: [],
        error: `${section} external references unreadable: ${messageOf(error)}`,
      };
    }
  }

  const baseAbs = path.join(dir, prefix);
  let rels: string[];
  try {
    rels = await listSectionFiles(prefix, baseAbs, section);
  } catch (error) {
    return {
      fact: {
        section,
        declaredHash,
        entryCount: 0,
        contentAddressed: false,
        hashVerified: false,
        redactedPaths: redactions.redacted[section] ?? [],
        excludedPaths: redactions.excluded[section] ?? [],
      },
      files: [],
      error: messageOf(error),
    };
  }

  for (const rel of rels) {
    const abs = path.join(baseAbs, ...rel.split('/'));
    // git 通道的空分区占位（名 + 内容同时匹配才算，避免吞用户真实同名文件）
    if (path.posix.basename(rel) === SNAPSHOT_KEEP_FILE) {
      try {
        const keepBytes = await fs.readFile(abs);
        if (keepBytes.toString('utf8') === SNAPSHOT_KEEP_CONTENT) continue;
      } catch {
        // 读不出就按普通文件处理（下面的 stat 会给结论）
      }
    }
    try {
      const stat = await fs.stat(abs);
      if (stat.isDirectory()) continue;
      const bytes = await fs.readFile(abs);
      files.push({
        section,
        relativePath: rel,
        contentHash: sha256Hex(bytes),
        sizeBytes: stat.size,
      });
    } catch (error) {
      return {
        fact: {
          section,
          declaredHash,
          entryCount: files.length,
          contentAddressed: false,
          hashVerified: false,
          redactedPaths: redactions.redacted[section] ?? [],
          excludedPaths: redactions.excluded[section] ?? [],
        },
        files,
        error: `${section} (${prefix}${rel}) unreadable: ${messageOf(error)}`,
      };
    }
  }

  return {
    fact: {
      section,
      declaredHash,
      entryCount: files.length,
      contentAddressed: false,
      // 内联形态不逐字节比声明 hash：git 检出的 EOL 改写会让合法快照必然不符（layout 注释 AL-1）
      hashVerified: false,
      redactedPaths: redactions.redacted[section] ?? [],
      excludedPaths: redactions.excluded[section] ?? [],
    },
    files,
    error: null,
  };
}

/**
 * F10：只取密文载荷的 `info`（格式/KDF/盐等非秘密参数），`data` 一律剥掉。
 * 读不出就返回 null（「读不出」≠「没有」这句话由 facts.status 单独表达）。
 */
async function readEncryptionInfo(dir: string): Promise<Readonly<Record<string, unknown>> | null> {
  const abs = path.join(dir, SNAPSHOT_ENCRYPTED_FILE);
  let parsed: unknown;
  try {
    parsed = JSON.parse((await fs.readFile(abs)).toString('utf8')) as unknown;
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  const envelope = parsed['encrypted'];
  if (!isPlainObject(envelope)) return null;
  const info = (envelope as Record<string, unknown>)['info'];
  if (!isPlainObject(info)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(info as Record<string, unknown>)) {
    if (key === 'data') continue;
    out[key] = value;
  }
  return out;
}

/** 解密载荷 → 分区 → 事实（加密快照没有分区级 hash，`hashVerified` 恒 false）。 */
async function probeEncryptedSections(
  dir: string,
  sectionIds: readonly SectionId[],
  password: string,
): Promise<{ facts: SnapshotSectionFact[]; files: SnapshotFileFact[]; error: string | null }> {
  const abs = path.join(dir, SNAPSHOT_ENCRYPTED_FILE);
  let parsed: unknown;
  try {
    parsed = JSON.parse((await fs.readFile(abs)).toString('utf8')) as unknown;
  } catch (error) {
    return { facts: [], files: [], error: `${SNAPSHOT_ENCRYPTED_FILE} unreadable: ${messageOf(error)}` };
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed['encrypted'])) {
    return { facts: [], files: [], error: `${SNAPSHOT_ENCRYPTED_FILE} is not a sealed payload` };
  }
  let sections: Partial<Record<SectionId, SectionData>>;
  try {
    sections = await decryptSectionsPayload(
      (parsed as unknown as EncryptedSections).encrypted,
      password,
    );
  } catch (error) {
    return { facts: [], files: [], error: `decryption failed: ${messageOf(error)}` };
  }

  const facts: SnapshotSectionFact[] = [];
  const files: SnapshotFileFact[] = [];
  for (const section of sectionIds) {
    const data = sections[section];
    if (data === undefined) continue;
    if (isFilesSectionLike(data)) {
      for (const file of data.files) {
        files.push({
          section,
          relativePath: file.relativePath,
          contentHash: typeof file.contentHash === 'string' ? file.contentHash : null,
          sizeBytes: file.data.byteLength,
        });
      }
      facts.push({
        section,
        declaredHash: null,
        entryCount: data.files.length,
        contentAddressed: false,
        hashVerified: false,
        redactedPaths: [],
        excludedPaths: [],
      });
      continue;
    }
    facts.push({
      section,
      declaredHash: null,
      entryCount: 1,
      contentAddressed: false,
      hashVerified: false,
      redactedPaths: [],
      excludedPaths: [],
    });
  }
  return { facts, files, error: null };
}

/**
 * 读一份 v1 快照目录的事实。
 *
 * @param dir 快照根（`localSnapshotsDir/<id>/`）
 * @param opts.password 加密快照的解密密码；缺省 ⇒ 状态 `locked`（不可迁移，绝不猜内容）
 */
export async function readSnapshotFacts(
  dir: string,
  opts: { readonly password?: string } = {},
): Promise<MigratedSnapshotFacts> {
  const base: MigratedSnapshotFacts = {
    dir,
    status: 'missing',
    id: null,
    createdAt: null,
    encrypted: false,
    encryptionInfo: null,
    manifest: null,
    sectionIds: [],
    sectionFacts: [],
    files: [],
    detail: null,
    unknownSections: [],
  };

  const manifestRead = await readSnapshotManifest(dir);
  if (manifestRead.kind === 'missing') return base;
  if (manifestRead.kind === 'unreadable') {
    return { ...base, status: 'unreadable', detail: `${manifestRead.errno}: ${manifestRead.detail}` };
  }
  if (manifestRead.kind === 'corrupt') {
    return { ...base, status: 'corrupt', detail: manifestRead.detail };
  }
  if (manifestRead.kind === 'foreign') {
    return { ...base, status: 'foreign', detail: manifestRead.detail };
  }

  const { id, createdAt, manifest, sectionHashes } = manifestRead.value;
  const redactions = readRedactionIndex(manifest);

  const declaredRaw = Array.isArray(manifest['sectionIds'])
    ? manifest['sectionIds'].filter((value): value is string => typeof value === 'string')
    : [];
  const known: SectionId[] = [];
  const unknownSections: string[] = [];
  for (const raw of declaredRaw) {
    const sid = asSectionId(raw);
    if (sid === null) unknownSections.push(raw);
    else known.push(sid);
  }
  // 声明 hash 里出现、但 manifest.sectionIds 没列的分区同样要覆盖（两份声明都要读）
  for (const raw of Object.keys(sectionHashes)) {
    const sid = asSectionId(raw);
    if (sid === null) {
      if (!unknownSections.includes(raw)) unknownSections.push(raw);
      continue;
    }
    if (!known.includes(sid)) known.push(sid);
  }

  const encryptedAbs = path.join(dir, SNAPSHOT_ENCRYPTED_FILE);
  const encrypted = await fs
    .stat(encryptedAbs)
    .then((stat) => stat.isFile())
    .catch(() => false);

  // F10：加密快照的非秘密参数随事实一起带出（不含密文本体）。
  const encryptionInfo = encrypted ? await readEncryptionInfo(dir) : null;

  const header = {
    dir,
    id,
    createdAt,
    encrypted,
    encryptionInfo,
    manifest,
    sectionIds: known,
    unknownSections,
  } as const;

  if (encrypted) {
    const password = opts.password ?? '';
    if (password === '') {
      return {
        ...base,
        ...header,
        status: 'locked',
        detail: 'encrypted snapshot without a password: contents unreadable, marked for rescan only',
      };
    }
    const probed = await probeEncryptedSections(dir, known, password);
    return {
      ...base,
      ...header,
      status: probed.error === null ? 'ok' : 'corrupt',
      sectionFacts: probed.facts,
      files: probed.files,
      detail: probed.error,
    };
  }

  const facts: SnapshotSectionFact[] = [];
  const files: SnapshotFileFact[] = [];
  const errors: string[] = [];
  for (const section of known) {
    const declaredHash = sectionHashes[section] ?? null;
    const jsonRel = SECTION_JSON_PATHS[section];
    const prefix = SECTION_FILE_PREFIXES[section];
    let probe: SectionProbe;
    if (jsonRel !== undefined) {
      probe = await probeJsonSection(dir, section, jsonRel, declaredHash, redactions);
    } else if (prefix !== undefined) {
      probe = await probeFileSection(dir, section, prefix, declaredHash, redactions);
    } else {
      errors.push(`${section} is neither a JSON section nor a file-prefix section: migration cannot determine its payload shape`);
      continue;
    }
    facts.push(probe.fact);
    files.push(...probe.files);
    if (probe.error !== null) errors.push(probe.error);
  }

  return {
    ...base,
    ...header,
    status: errors.length === 0 ? 'ok' : 'corrupt',
    sectionFacts: facts,
    files,
    detail: errors.length === 0 ? null : errors.join('; '),
  };
}
