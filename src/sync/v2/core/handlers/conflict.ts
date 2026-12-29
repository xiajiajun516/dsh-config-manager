/**
 * 冲突记录的形状与构造helper（WS-B）。
 *
 * 为什么单独一个文件：五个 handler 都要产出「base/local/remote 三方内容 + 可定位坐标」，
 * 如果每个 handler 各写一套，坐标格式迟早分叉（JSON 用点号路径、文本用行号区间，
 * 消费方就得猜）。这里把形状固定一次，`core/merge.ts` 与 UI 都只认这一份。
 *
 * 与冻结契约的关系：`MergeOutcome.conflict.detail` 的类型是 `unknown`（§6.5 没规定 detail 形状），
 * 所以本文件的 `MergeConflictBundle` 是 detail 的**实现内约定**，不新增 `MergeConflictReason` 成员——
 * 更细的成因一律进 `ConflictDetail.code`（例如 too-large / ancestor-missing / unknown-type）。
 */
import type { ContentHash, MergeConflictReason, MergeOutcome, ObjectPath } from '../../contracts.ts';
import { sha256Hex } from '../../../../utils/hashing.ts';

/** 对象摘要（二进制与大文件不把字节塞进冲突记录，只给摘要）。 */
export interface ObjectDescriptor {
  hash: ContentHash;
  size: number;
}

/**
 * 冲突坐标。四选一，覆盖所有 handler：
 * - `json-field`：点号路径，根为 `$`（与 v1 `mergeJsonValues` 的 `''` 根对应）。
 * - `text-lines`：1-based 闭区间（v1 文本合并给的是 base 上的行区间）。
 * - `whole-file`：整文件级（格式不可解析、过大、类型不明）。
 * - `binary`：二进制对象冲突，看 hash 而不是内容。
 */
export type ConflictLocation =
  | { kind: 'json-field'; jsonPath: string }
  | { kind: 'text-lines'; lineStart: number; lineEnd: number }
  | { kind: 'whole-file' }
  | { kind: 'binary' };

/** 三方内容。文本/JSON 直接给字节，二进制给摘要。 */
export type ConflictContent =
  | { kind: 'bytes'; base?: Uint8Array; local?: Uint8Array; remote?: Uint8Array }
  | { kind: 'descriptor'; base?: ObjectDescriptor; local?: ObjectDescriptor; remote?: ObjectDescriptor };

/** 一条可定位的冲突。 */
export interface ConflictDetail {
  reason: MergeConflictReason;
  /** 精细成因，进日志与 UI 提示；不参与契约联合。 */
  code: string;
  path: ObjectPath;
  location: ConflictLocation;
  content: ConflictContent;
}

/** `MergeOutcome.conflict.detail` 的实际形状：一个文件可能同时有多条叶级冲突。 */
export interface MergeConflictBundle {
  reason: MergeConflictReason;
  path: ObjectPath;
  conflicts: ConflictDetail[];
}

/** 内容摘要的唯一算法（D-3）。 */
export function hashBytes(bytes: Uint8Array): ContentHash {
  return `sha256:${sha256Hex(bytes)}`;
}

/** 构造摘要描述。 */
export function describeBytes(bytes: Uint8Array): ObjectDescriptor {
  return { hash: hashBytes(bytes), size: bytes.byteLength };
}

/**
 * 三方字节内容。缺省的一侧不进字段（区别于「显式空内容」）。
 * `exactOptionalPropertyTypes` 未开启，但这里仍按条件写入，避免存出 `undefined` 键。
 */
export function bytesContent(
  base: Uint8Array | undefined,
  local: Uint8Array | undefined,
  remote: Uint8Array | undefined,
): ConflictContent {
  const content: ConflictContent = { kind: 'bytes' };
  if (base !== undefined) content.base = base;
  if (local !== undefined) content.local = local;
  if (remote !== undefined) content.remote = remote;
  return content;
}

/** 三方摘要内容（二进制/大文件）。 */
export function descriptorContent(
  base: Uint8Array | undefined,
  local: Uint8Array | undefined,
  remote: Uint8Array | undefined,
): ConflictContent {
  const content: ConflictContent = { kind: 'descriptor' };
  if (base !== undefined) content.base = describeBytes(base);
  if (local !== undefined) content.local = describeBytes(local);
  if (remote !== undefined) content.remote = describeBytes(remote);
  return content;
}

/** 把多条叶级冲突收成一个 bundle；`reason` 取第一条（契约只有一个 reason 位）。 */
export function buildConflictBundle(path: ObjectPath, conflicts: ConflictDetail[]): MergeConflictBundle {
  const first = conflicts[0];
  if (first === undefined) {
    throw new Error(`buildConflictBundle: ${path} has no conflict yet a bundle was requested`);
  }
  return { reason: first.reason, path, conflicts };
}

/** 严格 UTF-8 解码；非法字节返回 null（不允许用替换字符把坏文件当文本合并）。 */
export function decodeTextStrict(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** 文本 → 字节。 */
export function encodeText(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * 解析 v1 文本合并给出的冲突坐标：`'line 12-14'` / `'line 7'` / `''`。
 * v1 的坐标是 1-based、在 base 上的闭区间；解析不出来就退回整文件级。
 */
export function parseTextLocation(rawPath: string): ConflictLocation {
  const match = /^line (\d+)(?:-(\d+))?$/.exec(rawPath);
  if (match === null) return { kind: 'whole-file' };
  const start = Number(match[1]);
  const endRaw = match[2];
  const end = endRaw === undefined ? start : Number(endRaw);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1) return { kind: 'whole-file' };
  return { kind: 'text-lines', lineStart: start, lineEnd: Math.max(start, end) };
}

/** 把 v1 的点号路径翻成可读坐标（根是 `$`）。 */
export function jsonFieldLocation(rawPath: string): ConflictLocation {
  return { kind: 'json-field', jsonPath: rawPath === '' ? '$' : `$.${rawPath}` };
}

/** 把叶子值序列化成字节，供冲突记录携带（`undefined` = 该侧没有这个键）。 */
export function serializeLeaf(value: unknown): Uint8Array | undefined {
  if (value === undefined) return undefined;
  return encodeText(JSON.stringify(value));
}

/** 单条冲突的 MergeOutcome 快捷构造（避免五个 handler 重复 14 行模板）。 */
export function singleConflictOutcome(
  path: ObjectPath,
  reason: MergeConflictReason,
  code: string,
  location: ConflictLocation,
  content: ConflictContent,
): MergeOutcome {
  return {
    kind: 'conflict',
    reason,
    detail: buildConflictBundle(path, [{ reason, code, path, location, content }]),
  };
}
