/**
 * `json-deep` handler：字段级 JSON 三方合并。
 *
 * 复用 v1 的 `mergeJsonValues`（`src/sync/text-merge.ts`，计划 §10 A8 指定口径）——
 * 不重写一份字段合并逻辑，避免 v1/v2 对同一份配置给出不同裁决。
 *
 * 本文件只多做三件事：
 * 1. **严格解析**：任一侧不是合法 JSON ⇒ `unmergeable('unparseable')`，绝不退化成整份覆盖。
 * 2. **叶级坐标**：把 v1 的点号路径翻成 `$.a.b`，并携带 base/local/remote 三方叶值。
 * 3. **保留本机排版**：合并成功时按 local 的缩进/换行/结尾换行回写，只换内容不换格式。
 */
import type { MergeHandler, MergeOutcome, ObjectPath } from '../../contracts.ts';
import { mergeJsonValues, tryParseJson } from '../../../text-merge.ts';
import type { TextMergeConflict } from '../../../text-merge.ts';
import {
  buildConflictBundle,
  bytesContent,
  encodeText,
  jsonFieldLocation,
  serializeLeaf,
} from './conflict.ts';
import type { ConflictDetail } from './conflict.ts';

export const JSON_FIELDS_HANDLER_ID = 'json-deep';
/** 高优先级：`.json` 必须由结构化合并处理，不能被文本合并抢走。 */
export const JSON_FIELDS_PRIORITY = 100;

/** 结构化合并成功时的策略串（进 UI 与日志，必须能解释自己）。 */
export const JSON_FIELDS_STRATEGY = 'json-deep: field-level three-way merge, keeping local indentation and key order';

/** handler 前置条件不满足（某一侧缺失）时的成因码。 */
const PRECONDITION_CODE = 'handler-precondition';

interface JsonStyle {
  indent: string;
  eol: '\n' | '\r\n';
  trailingNewline: boolean;
}

/** 从 local 文本里读出排版习惯：缩进字符、换行风格、是否以换行结尾。 */
function detectJsonStyle(text: string): JsonStyle {
  const eol: '\n' | '\r\n' = text.includes('\r\n') ? '\r\n' : '\n';
  let indent = '  ';
  for (const line of text.split(/\r?\n/)) {
    const match = /^([ \t]+)\S/.exec(line);
    if (match !== null) {
      indent = match[1] ?? '  ';
      break;
    }
  }
  return { indent, eol, trailingNewline: text.endsWith('\n') };
}

/** 按给定排版序列化（`JSON.stringify` 的缩进只认字符串，tab 也合法）。 */
function stringifyWithStyle(value: unknown, style: JsonStyle): Uint8Array {
  const body = JSON.stringify(value, null, style.indent) ?? 'null';
  const text = style.eol === '\n' ? body : body.replace(/\n/g, style.eol);
  return encodeText(style.trailingNewline ? text + style.eol : text);
}

/** v1 冲突原因 → 契约原因（`MergeConflictReason` 不改，细因进 code）。 */
function mapConflictReason(conflict: TextMergeConflict): { reason: ConflictDetail['reason']; code: string } {
  switch (conflict.reason) {
    case 'array':
      return { reason: 'both-modified-same-region', code: 'json-array' };
    case 'overlap':
      return { reason: 'both-modified-same-region', code: 'json-leaf-overlap' };
    case 'format':
      return { reason: 'unparseable', code: 'json-format' };
    case 'binary':
      return { reason: 'binary-conflict', code: 'json-binary' };
    case 'too-large':
      return { reason: 'both-modified-same-region', code: 'too-large' };
    default: {
      const exhaustive: never = conflict.reason;
      throw new Error(`unknown v1 conflict reason: ${String(exhaustive)}`);
    }
  }
}

/** 把一条 v1 叶级冲突翻成带三方内容与坐标的记录。 */
function toConflictDetail(path: ObjectPath, conflict: TextMergeConflict): ConflictDetail {
  const mapped = mapConflictReason(conflict);
  const content = bytesContent(
    serializeLeaf(conflict.ancestor),
    serializeLeaf(conflict.local),
    serializeLeaf(conflict.remote),
  );
  return {
    reason: mapped.reason,
    code: mapped.code,
    path,
    location: jsonFieldLocation(conflict.path),
    content,
  };
}

/**
 * JSON 字段级合并。
 *
 * 前置条件：三侧都必须存在（删除/新增语义由 `core/merge.ts` 的引擎级守卫先裁决，
 * 走到 handler 的一定是「三侧都在」）；不满足时按 `delete-vs-modify` 报冲突而不是猜。
 */
export function createJsonFieldsHandler(): MergeHandler {
  return {
    id: JSON_FIELDS_HANDLER_ID,
    priority: JSON_FIELDS_PRIORITY,
    canHandle(path: ObjectPath, hint?: { mime?: string }): boolean {
      if (path.toLowerCase().endsWith('.json')) return true;
      return hint?.mime === 'application/json';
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
              code: PRECONDITION_CODE,
              path,
              location: { kind: 'whole-file' },
              content: bytesContent(base, local, remote),
            },
          ]),
        };
      }
      if (base === undefined) {
        // 引擎级守卫本该拦下「两侧新增且内容不同」；走到这里说明没有共同祖先，
        // 按 R-07 显式报冲突，不做两方合并。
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

      const decode = (bytes: Uint8Array): string | null => {
        try {
          return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
          return null;
        }
      };
      const baseText = decode(base);
      const localText = decode(local);
      const remoteText = decode(remote);
      if (baseText === null || localText === null || remoteText === null) {
        return { kind: 'unmergeable', reason: 'unparseable' };
      }

      const baseParsed = tryParseJson(baseText);
      const localParsed = tryParseJson(localText);
      const remoteParsed = tryParseJson(remoteText);
      if (!baseParsed.ok || !localParsed.ok || !remoteParsed.ok) {
        return { kind: 'unmergeable', reason: 'unparseable' };
      }

      const result = mergeJsonValues(baseParsed.value, localParsed.value, remoteParsed.value);
      if (!result.ok || result.conflicts.length > 0) {
        const details = result.conflicts.map((conflict) => toConflictDetail(path, conflict));
        return { kind: 'conflict', reason: details[0]?.reason ?? 'both-modified-same-region', detail: buildConflictBundle(path, details) };
      }

      const style = detectJsonStyle(localText);
      return { kind: 'merged', bytes: stringifyWithStyle(result.merged, style), strategy: JSON_FIELDS_STRATEGY };
    },
  };
}
