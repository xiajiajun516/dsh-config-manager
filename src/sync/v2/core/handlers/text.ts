/**
 * `text-3way` handler：行级三方文本合并。
 *
 * 复用 v1 的 `mergeBytesThreeWay`（`src/sync/text-merge.ts`）：v1 已经做了
 * 「二进制嗅探 / 超限保护 / 两侧都是合法 JSON 时优先走结构化」这些判断，
 * v2 在这里只做三件事——坐标翻译、策略串、以及把 v1 的 ok:false 分派到契约的四态。
 *
 * 注意一个如实记录的行为：v1 在「三段都解析成 JSON」时会走结构化合并并**重新序列化**，
 * 于是格式（缩进/键序保持，但空白与引号写法可能变）会和原文件不同。这条路径的 strategy
 * 会明确写出 `json-normalized`，不做隐瞒；`.json`/`.jsonc` 的正常路径分别由
 * `json-deep`（严格字段级、保留本机排版）与未知类型安全默认接管，不靠这条兜底。
 */
import type { MergeHandler, MergeOutcome, ObjectPath } from '../../contracts.ts';
import { mergeBytesThreeWay } from '../../../text-merge.ts';
import type { TextMergeConflict } from '../../../text-merge.ts';
import {
  buildConflictBundle,
  bytesContent,
  decodeTextStrict,
  parseTextLocation,
  encodeText,
} from './conflict.ts';
import type { ConflictDetail } from './conflict.ts';
import { TOML_DEGRADED_STRATEGY, isTomlPath } from './structured-text.ts';

export const TEXT_HANDLER_ID = 'text-3way';
/** 低于结构化 handler、高于二进制与未知兜底。 */
export const TEXT_HANDLER_PRIORITY = 80;

/** 明确按「文本」对待的扩展名。不在表里、mime 也不是 text/* 的一律交给 unknown-safe。 */
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.log',
  '.csv',
  '.tsv',
  '.ini',
  '.cfg',
  '.conf',
  '.env',
  '.properties',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.cts',
  '.jsonc',
  '.yaml',
  '.yml',
  '.toml',
]);

/** 取小写扩展名（含点）；没有扩展名返回空串。 */
export function extensionOf(path: ObjectPath): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return '';
  return name.slice(dot).toLowerCase();
}

function isTextMime(mime: string | undefined): boolean {
  if (mime === undefined) return false;
  const lower = mime.toLowerCase();
  return lower.startsWith('text/') || lower === 'application/xml' || lower === 'application/x-toml' || lower === 'application/toml';
}

/** v1 冲突原因 → 契约原因。`too-large` 与 `format` 的成因进 code。 */
function mapReason(conflict: TextMergeConflict | undefined, kind: 'text' | 'json' | 'binary' | 'too-large'): {
  reason: ConflictDetail['reason'];
  code: string;
} {
  if (kind === 'too-large') return { reason: 'both-modified-same-region', code: 'too-large' };
  if (kind === 'binary') return { reason: 'binary-conflict', code: 'binary' };
  if (kind === 'json') return { reason: 'unparseable', code: 'json-normalize-failed' };
  if (conflict === undefined) return { reason: 'both-modified-same-region', code: 'text-overlap' };
  switch (conflict.reason) {
    case 'overlap':
      return { reason: 'both-modified-same-region', code: 'text-overlap' };
    case 'array':
      return { reason: 'both-modified-same-region', code: 'json-array' };
    case 'format':
      return { reason: 'unparseable', code: 'text-format' };
    case 'binary':
      return { reason: 'binary-conflict', code: 'binary' };
    case 'too-large':
      return { reason: 'both-modified-same-region', code: 'too-large' };
    default: {
      const exhaustive: never = conflict.reason;
      throw new Error(`unknown v1 conflict reason: ${String(exhaustive)}`);
    }
  }
}

/** 文本冲突的坐标与内容：行区间来自 v1 的 `'line X-Y'`，内容给该侧片段字节。 */
function toDetail(path: ObjectPath, conflict: TextMergeConflict): ConflictDetail {
  const mapped = mapReason(conflict, 'text');
  const toBytes = (value: unknown): Uint8Array | undefined => {
    if (value === undefined) return undefined;
    return typeof value === 'string' ? encodeText(value) : encodeText(JSON.stringify(value));
  };
  return {
    reason: mapped.reason,
    code: mapped.code,
    path,
    location: parseTextLocation(conflict.path),
    content: bytesContent(toBytes(conflict.ancestor), toBytes(conflict.local), toBytes(conflict.remote)),
  };
}

/** 行级三方文本合并。 */
export function createTextHandler(): MergeHandler {
  return {
    id: TEXT_HANDLER_ID,
    priority: TEXT_HANDLER_PRIORITY,
    canHandle(path: ObjectPath, hint?: { mime?: string }): boolean {
      if (TEXT_EXTENSIONS.has(extensionOf(path))) return true;
      return isTextMime(hint?.mime);
    },
    async merge(input: {
      path: ObjectPath;
      base?: Uint8Array;
      local?: Uint8Array;
      remote?: Uint8Array;
    }): Promise<MergeOutcome> {
      const { path, base, local, remote } = input;
      if (local === undefined || remote === undefined) {
        return {
          kind: 'conflict',
          reason: 'delete-vs-modify',
          detail: buildConflictBundle(path, [
            {
              reason: 'delete-vs-modify',
              code: 'handler-precondition',
              path,
              location: { kind: 'whole-file' },
              content: bytesContent(base, local, remote),
            },
          ]),
        };
      }
      if (base === undefined) {
        return {
          kind: 'conflict',
          reason: 'both-modified-same-region',
          detail: buildConflictBundle(path, [
            {
              reason: 'both-modified-same-region',
              code: 'ancestor-missing',
              path,
              location: { kind: 'whole-file' },
              content: bytesContent(base, local, remote),
            },
          ]),
        };
      }

      const result = mergeBytesThreeWay(base, local, remote);
      if (result.ok && result.merged !== undefined) {
        const strategy = resolveStrategy(path, result.kind);
        return { kind: 'merged', bytes: result.merged, strategy };
      }

      if (result.kind === 'too-large' || result.kind === 'binary') {
        const mapped = mapReason(undefined, result.kind);
        return {
          kind: 'conflict',
          reason: mapped.reason,
          detail: buildConflictBundle(path, [
            {
              reason: mapped.reason,
              code: mapped.code,
              path,
              location: result.kind === 'binary' ? { kind: 'binary' } : { kind: 'whole-file' },
              content: bytesContent(base, local, remote),
            },
          ]),
        };
      }

      const conflicts = result.conflicts.length > 0
        ? result.conflicts.map((conflict) => toDetail(path, conflict))
        : [
            {
              reason: mapReason(undefined, result.kind).reason,
              code: mapReason(undefined, result.kind).code,
              path,
              location: { kind: 'whole-file' as const },
              content: bytesContent(base, local, remote),
            },
          ];
      const first = conflicts[0];
      if (first === undefined) throw new Error(`text-3way: ${path} failed to merge yet no conflict was recorded`);
      return { kind: 'conflict', reason: first.reason, detail: buildConflictBundle(path, conflicts) };
    },
  };
}

/** 策略串：必须能解释「用了什么合并、有没有被降级」。 */
function resolveStrategy(path: ObjectPath, kind: 'text' | 'json' | 'binary' | 'too-large'): string {
  if (isTomlPath(path)) return TOML_DEGRADED_STRATEGY;
  switch (kind) {
    case 'json':
      return 'text-3way: json-normalized (re-serialized after structural merge, key order kept)';
    case 'text':
      return 'text-3way: line-level three-way merge';
    case 'binary':
    case 'too-large':
      // 这两种 kind 不会走到 ok:true；保留分支只为穷尽。
      return `text-3way: ${kind} (should not happen)`;
    default: {
      const exhaustive: never = kind;
      throw new Error(`unknown merge kind: ${String(exhaustive)}`);
    }
  }
}

/** 供测试与上层诊断：本 handler 是否会把该路径当文本。 */
export function isTextPath(path: ObjectPath): boolean {
  return TEXT_EXTENSIONS.has(extensionOf(path));
}

/** 供测试：确认文本解码也走严格 UTF-8（非法字节应当由嗅探判成 binary）。 */
export function canDecodeAsText(bytes: Uint8Array): boolean {
  return decodeTextStrict(bytes) !== null;
}
