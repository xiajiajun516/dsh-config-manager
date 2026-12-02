/**
 * v1 本机状态（`sync-state.json`）的**严格读取器**。
 *
 * 为什么不复用 v1 `loadSyncState`：那个入口把「文件不存在」与「字段缺失」都折叠成空状态，
 * 迁移器需要四态（missing / unreadable / corrupt / ok）—— 「读不出」被当成「空」就是静默降级，
 * 迁移会把一台真有基线数据的机器迁成零基线（审计 §3 R-03 的同一条原则）。
 *
 * 归一化只做两件事：字段缺失统一成 null（不猜），`ancestorId` 按 v1 自身的 v2→v3 迁移规则折算：
 * `ancestorId ?? (schemaVersion < 3 ? lastSnapshotId : '')`，空串即 null（`src/sync/sync-state.ts`）。
 * 其余字段原样搬运，不重新解释。
 */
import fs from 'node:fs/promises';
import { errnoCodeOf, isENOENT } from '../../../utils/guards.ts';
import { sha256Hex } from '../../../utils/hashing.ts';
import type {
  V1NormalizedState,
  V1PendingMerge,
  V1SectionRecord,
  V1StateCorruptReason,
  V1StateRead,
} from './types.ts';

/** v1 出现过 1/2/3 三个 schemaVersion；其它值一律视为未知格式（不猜、不降级）。 */
const KNOWN_SCHEMA_VERSIONS: readonly number[] = [1, 2, 3];

type Validated<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: V1StateCorruptReason; readonly detail: string };

function fail(reason: V1StateCorruptReason, detail: string): Validated<never> {
  return { ok: false, reason, detail };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 字符串字段：缺失 → null；存在但非字符串 → 形状错误（区分「没写过」与「写坏了」）。 */
function readOptionalString(
  raw: Record<string, unknown>,
  key: string,
): Validated<string | null> {
  const value = raw[key];
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string') return fail('field-invalid', `${key} is not a string`);
  return { ok: true, value };
}

/** 字符串数组字段：缺失 → null；存在但形状不对 → 形状错误。 */
function readOptionalStringArray(
  raw: Record<string, unknown>,
  key: string,
): Validated<readonly string[] | null> {
  const value = raw[key];
  if (value === undefined || value === null) return { ok: true, value: null };
  if (!Array.isArray(value)) return fail('field-invalid', `${key} is not an array`);
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return fail('field-invalid', `${key} contains a non-string element`);
    out.push(item);
  }
  return { ok: true, value: out };
}

/** 分区 hash 表：缺失 → 空表；任一条值不是 `{hash: string}` → 形状错误。 */
function readSections(
  raw: Record<string, unknown>,
): Validated<Record<string, V1SectionRecord>> {
  const value = raw['sections'];
  if (value === undefined || value === null) return { ok: true, value: {} };
  if (!isPlainObject(value)) return fail('sections-invalid', 'sections is not an object');
  const out: Record<string, V1SectionRecord> = {};
  for (const [section, entry] of Object.entries(value)) {
    if (!isPlainObject(entry)) return fail('sections-invalid', `sections.${section} is not an object`);
    const hash = entry['hash'];
    if (typeof hash !== 'string') return fail('sections-invalid', `sections.${section}.hash is not a string`);
    const updatedAt = entry['updatedAt'];
    if (updatedAt !== undefined && updatedAt !== null && typeof updatedAt !== 'string') {
      return fail('sections-invalid', `sections.${section}.updatedAt is not a string`);
    }
    out[section] = { hash, updatedAt: typeof updatedAt === 'string' ? updatedAt : null };
  }
  return { ok: true, value: out };
}

function readTransport(
  raw: Record<string, unknown>,
): Validated<{ type: string; ref: string } | null> {
  const value = raw['transport'];
  if (value === undefined || value === null) return { ok: true, value: null };
  if (!isPlainObject(value)) return fail('field-invalid', 'transport is not an object');
  const type = value['type'];
  const ref = value['ref'];
  if (typeof type !== 'string' || typeof ref !== 'string') {
    return fail('field-invalid', 'transport.type / transport.ref is not a string');
  }
  return { ok: true, value: { type, ref } };
}

function readPendingMerge(raw: Record<string, unknown>): Validated<V1PendingMerge | null> {
  const value = raw['pendingMerge'];
  if (value === undefined || value === null) return { ok: true, value: null };
  if (!isPlainObject(value)) return fail('field-invalid', 'pendingMerge is not an object');
  const remoteSnapshotId = value['remoteSnapshotId'];
  if (typeof remoteSnapshotId !== 'string' || remoteSnapshotId === '') {
    return fail('field-invalid', 'pendingMerge.remoteSnapshotId is not a non-empty string');
  }
  const sectionsRaw = value['sections'];
  const sections: string[] = [];
  if (sectionsRaw !== undefined && sectionsRaw !== null) {
    if (!Array.isArray(sectionsRaw)) return fail('field-invalid', 'pendingMerge.sections is not an array');
    for (const item of sectionsRaw) {
      if (typeof item !== 'string') return fail('field-invalid', 'pendingMerge.sections contains a non-string element');
      sections.push(item);
    }
  }
  const since = value['since'];
  if (since !== undefined && since !== null && typeof since !== 'string') {
    return fail('field-invalid', 'pendingMerge.since is not a string');
  }
  return {
    ok: true,
    value: {
      remoteSnapshotId,
      sections,
      since: typeof since === 'string' ? since : null,
    },
  };
}

function readStringMap(
  raw: Record<string, unknown>,
  key: string,
): Validated<Record<string, string> | null> {
  const value = raw[key];
  if (value === undefined || value === null) return { ok: true, value: null };
  if (!isPlainObject(value)) return fail('field-invalid', `${key} is not an object`);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v !== 'string') return fail('field-invalid', `${key}.${k} is not a string`);
    out[k] = v;
  }
  return { ok: true, value: out };
}

/**
 * 把已解析的 JSON 校验并归一化成 `V1NormalizedState`。
 *
 * 逐字段 fail-fast：第一个不合法处即返回原因（不收集全部），因为迁移只需要一句可执行的原因。
 */
function normalizeV1State(parsed: unknown): Validated<V1NormalizedState> {
  if (!isPlainObject(parsed)) return fail('not-object', 'root is not an object');
  const schemaVersionRaw = parsed['schemaVersion'];
  if (typeof schemaVersionRaw !== 'number' || !KNOWN_SCHEMA_VERSIONS.includes(schemaVersionRaw)) {
    return fail('schema-unsupported', `schemaVersion=${String(schemaVersionRaw)} is not one of 1/2/3`);
  }
  const schemaVersion = schemaVersionRaw as 1 | 2 | 3;

  const lastSyncAt = readOptionalString(parsed, 'lastSyncAt');
  if (!lastSyncAt.ok) return lastSyncAt;
  const sections = readSections(parsed);
  if (!sections.ok) return sections;
  const transport = readTransport(parsed);
  if (!transport.ok) return transport;
  const lastSnapshotId = readOptionalString(parsed, 'lastSnapshotId');
  if (!lastSnapshotId.ok) return lastSnapshotId;
  const rawAncestorId = readOptionalString(parsed, 'ancestorId');
  if (!rawAncestorId.ok) return rawAncestorId;
  const deviceId = readOptionalString(parsed, 'deviceId');
  if (!deviceId.ok) return deviceId;
  const deviceName = readOptionalString(parsed, 'deviceName');
  if (!deviceName.ok) return deviceName;
  const pendingMerge = readPendingMerge(parsed);
  if (!pendingMerge.ok) return pendingMerge;
  const unlandedSections = readOptionalStringArray(parsed, 'unlandedSections');
  if (!unlandedSections.ok) return unlandedSections;
  const applyingSections = readOptionalStringArray(parsed, 'applyingSections');
  if (!applyingSections.ok) return applyingSections;
  const lastRemoteSections = readStringMap(parsed, 'lastRemoteSections');
  if (!lastRemoteSections.ok) return lastRemoteSections;

  // v1 自身的 v2→v3 折算规则（`loadSyncState`）：老版本把「最后推过的快照」当祖先。
  const ancestorRaw = rawAncestorId.value ?? (schemaVersion < 3 ? lastSnapshotId.value : null);

  return {
    ok: true,
    value: {
      schemaVersion,
      lastSyncAt: lastSyncAt.value,
      sections: sections.value,
      transport: transport.value,
      lastSnapshotId: lastSnapshotId.value,
      ancestorId: ancestorRaw === null || ancestorRaw === '' ? null : ancestorRaw,
      deviceId: deviceId.value,
      deviceName: deviceName.value,
      pendingMerge: pendingMerge.value,
      unlandedSections: unlandedSections.value,
      applyingSections: applyingSections.value,
      lastRemoteSections: lastRemoteSections.value,
      sessionUnits: parsed['sessionUnits'] ?? null,
      deletedSessions: parsed['deletedSessions'] ?? null,
    },
  };
}

/**
 * 读取 v1 状态文件。四态：
 * - `missing`：ENOENT —— 真的没有（可 nothing-to-migrate）
 * - `unreadable`：其它 errno（权限、占用）—— 带 errno，绝不当作空
 * - `corrupt`：JSON 解析失败或形状不合规 —— 带原因码
 * - `ok`：归一化结果 + 原始字节 sha256（供事后证明「迁移没改 v1 文件」）
 */
export async function readV1StateFile(absPath: string): Promise<V1StateRead> {
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(absPath);
  } catch (error) {
    if (isENOENT(error)) return { kind: 'missing', path: absPath };
    return {
      kind: 'unreadable',
      path: absPath,
      errno: errnoCodeOf(error) ?? 'UNKNOWN',
      detail: messageOf(error),
    };
  }

  const sha256 = sha256Hex(bytes);
  const byteLength = bytes.byteLength;
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString('utf8')) as unknown;
  } catch (error) {
    return {
      kind: 'corrupt',
      path: absPath,
      reason: 'not-json',
      detail: messageOf(error),
      sha256,
      byteLength,
    };
  }

  const normalized = normalizeV1State(parsed);
  if (!normalized.ok) {
    return {
      kind: 'corrupt',
      path: absPath,
      reason: normalized.reason,
      detail: normalized.detail,
      sha256,
      byteLength,
    };
  }
  return { kind: 'ok', path: absPath, sha256, byteLength, state: normalized.value };
}
