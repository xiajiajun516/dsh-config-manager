/**
 * `binary` handler：二进制对象只做 hash 判定 + 版本替换，绝不做内容合并。
 *
 * 语义边界（别在这里加"聪明"逻辑）：
 * - 两侧字节相同 ⇒ 直接采用（`merged`），这是唯一能自动收敛的情形。
 * - 两侧不同 ⇒ `conflict('binary-conflict')`，冲突记录里只放 **摘要**（hash + size），
 *   不把整份二进制塞进 detail：冲突记录会进 journal / review 队列 / UI，
 *   大对象塞进去会把这三处一起拖垮。真正的"选哪一侧"由 review 队列的用户裁决完成，
 *   本 handler 不做方向性选择。
 */
import type { MergeHandler, MergeOutcome, ObjectPath } from '../../contracts.ts';
import { descriptorContent, singleConflictOutcome } from './conflict.ts';
import { bytesEqual } from '../../../../utils/guards.ts';
export { bytesEqual };
import { extensionOf } from './text.ts';

export const BINARY_HANDLER_ID = 'binary';
/** 低于文本合并、高于未知兜底：明确是二进制的对象不该落到 unknown-safe 的通用措辞里。 */
export const BINARY_HANDLER_PRIORITY = 20;

export const BINARY_STRATEGY_IDENTICAL = 'binary: both sides have the same bytes, adopt as-is';

/** 明确按二进制对待的扩展名（不含 `.json`/`.yaml` 等结构化类型）。 */
const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
  '.avif',
  '.pdf',
  '.zip',
  '.gz',
  '.tgz',
  '.bz2',
  '.xz',
  '.7z',
  '.tar',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.wasm',
  '.node',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.dat',
  '.db',
  '.sqlite',
  '.sqlite3',
  '.mp3',
  '.mp4',
  '.wav',
  '.ogg',
  '.webm',
  '.mov',
]);

function isBinaryMime(mime: string | undefined): boolean {
  if (mime === undefined) return false;
  const lower = mime.toLowerCase();
  if (lower.startsWith('text/')) return false;
  return (
    lower.startsWith('image/') ||
    lower.startsWith('audio/') ||
    lower.startsWith('video/') ||
    lower.startsWith('font/') ||
    lower === 'application/octet-stream' ||
    lower === 'application/zip' ||
    lower === 'application/pdf' ||
    lower === 'application/wasm'
  );
}

/** 该路径是否被明确判定为二进制。 */
export function isBinaryPath(path: ObjectPath): boolean {
  return BINARY_EXTENSIONS.has(extensionOf(path));
}

export function createBinaryHandler(): MergeHandler {
  return {
    id: BINARY_HANDLER_ID,
    priority: BINARY_HANDLER_PRIORITY,
    canHandle(path: ObjectPath, hint?: { mime?: string }): boolean {
      if (isBinaryPath(path)) return true;
      return isBinaryMime(hint?.mime);
    },
    async merge(input: {
      path: ObjectPath;
      base?: Uint8Array;
      local?: Uint8Array;
      remote?: Uint8Array;
    }): Promise<MergeOutcome> {
      const { path, base, local, remote } = input;
      if (local === undefined && remote === undefined) return { kind: 'deleted' };
      if (local === undefined || remote === undefined) {
        return singleConflictOutcome(path, 'delete-vs-modify', 'binary-delete-vs-modify', { kind: 'binary' }, descriptorContent(base, local, remote));
      }
      if (bytesEqual(local, remote)) {
        return { kind: 'merged', bytes: local, strategy: BINARY_STRATEGY_IDENTICAL };
      }
      return singleConflictOutcome(path, 'binary-conflict', 'binary-not-mergeable', { kind: 'binary' }, descriptorContent(base, local, remote));
    },
  };
}

/** 诊断用：本该走到 binary 却拿到了未定义内容时的说明（引擎级守卫的断言锚点）。 */
