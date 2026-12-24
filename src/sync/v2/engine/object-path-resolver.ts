/**
 * ObjectPath 解析器（T2，ADR-003 内部类型）：把 home 相对 POSIX 对象路径解析成
 * `{ sectionId, relativePath, storage }`，并在解析任何分区之前执行规范化/保留路径围栏。
 *
 * 纪律：
 * - 唯一事实源是 `schema/section-registry.ts` 与既有 `FILE_BASES`（经 `resolveHomeBase`），
 *   本文件不维护第二张分区/根目录表；
 * - 逐字节匹配、大小写不放宽：Windows 大小写不敏感文件系统上的另一种写法不是同一对象，
 *   能命中已知根的大小写别名按 `not-canonical` 拒绝，避免把写入引到另一路径；
 * - `dsh-config-manager/**` 与顶层 `sync/**` 是内部状态/控制面，先于分区解析按 `reserved` 拒绝。
 */
import type { SectionId } from '../../../schema/types.ts';
import { SECTION_IDS, SECTION_JSON_PATHS } from '../../../schema/section-registry.ts';
import { sectionFileRoot } from '../../../core/backup.ts';
import type { ObjectPath } from '../contracts.ts';
import type { InvalidPathReason } from '../repair-contracts.ts';
import { resolveHomeBase } from '../v1-compat/home-base.ts';

export type ObjectSectionId = SectionId;

/**
 * 对象路径物理根（对应 `core/backup.ts` 的 `sectionFileRoot` 口径）：
 * - `dshHome` = `$DSH_HOME`（宿主的 `fs` 根）；
 * - `osHome` = 系统 home（宿主的 `homeFs` 根）。
 */
export type ObjectPathRoot = 'dshHome' | 'osHome';

export interface ObjectPathResolution {
  readonly ok: true;
  /** 对外仍保留输入时的编码语义（例如 `@$/storages/x` 不被改写）。 */
  readonly path: ObjectPath;
  readonly sectionId: ObjectSectionId;
  /** 解码后、相对该分区基准目录（`resolveHomeBase`）的路径。 */
  readonly relativePath: string;
  readonly root: ObjectPathRoot;
  /** 解码后、相对物理根（`$DSH_HOME` 或系统 home）的磁盘相对路径。 */
  readonly diskRelativePath: string;
  readonly storage: 'file' | 'json-section';
}

export type ObjectPathRejection = {
  readonly ok: false;
  readonly reason: InvalidPathReason;
};

/** 对象路径的硬上限（UTF-8 字节）：超过即不可能在任何受支持平台上可靠落盘。 */
export const MAX_OBJECT_PATH_BYTES = 4096;
export const MAX_OBJECT_SEGMENT_BYTES = 255;

const CONTROL_CHAR = /[\u0000-\u001f\u007f]/;
const DRIVE_PREFIX = /^[A-Za-z]:/;

/** 内部状态/控制面根段（大小写不敏感，Windows 上别名同样命中同一目录）。 */
const RESERVED_ROOT_SEGMENTS = new Set<string>(['dsh-config-manager', 'sync']);

const JSON_PATH_TO_SECTION: ReadonlyMap<string, SectionId> = new Map(
  Object.entries(SECTION_JSON_PATHS).map(([sectionId, rel]) => [rel as string, sectionId as SectionId]),
);

/** 非空 `FILE_BASES` 根（长前缀优先，保证匹配确定）。 */
const FILE_ROOT_ENTRIES: readonly { readonly base: string; readonly sectionId: SectionId }[] = SECTION_IDS
  .flatMap((sectionId) => {
    const base = resolveHomeBase(sectionId);
    if (typeof base !== 'string' || base === '') return [];
    const normalized = base.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
    return normalized === '' ? [] : [{ base: normalized, sectionId }];
  })
  .sort((left, right) => right.base.length - left.base.length);

/** 根目录为 home 的通用文件分区（`base === ''`，路径本身无法再细分归属，沿用既有读入器口径）。 */
const GENERIC_HOME_SECTION: SectionId = 'pluginData';
const AGENT_INSTRUCTION_SECTION: SectionId = 'agentInstructions';
const AGENT_INSTRUCTION_PATHS: ReadonlySet<string> = new Set(['AGENTS.md', 'CLAUDE.md']);
const GENERIC_HOME_SECTION_IDS: ReadonlySet<string> = new Set([
  'pluginData',
  'pluginFiles',
  'pluginAssets',
  'extras',
]);

const KNOWN_SECTION_IDS: ReadonlySet<string> = new Set<string>(SECTION_IDS);

function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

function rootOf(sectionId: SectionId): ObjectPathRoot {
  return sectionFileRoot(sectionId) === 'osHome' ? 'osHome' : 'dshHome';
}

function joinDiskPath(base: string, relativePath: string): string {
  return base === '' ? relativePath : `${base}/${relativePath}`;
}

function reject(reason: InvalidPathReason): ObjectPathRejection {
  return { ok: false, reason };
}

/**
 * 解析一个 ObjectPath。
 *
 * 返回 `ok:false` 时只带稳定原因；调用方绝不继续拿原字符串去拼盘面路径。
 */
export function resolveObjectPath(path: string): ObjectPathResolution | ObjectPathRejection {
  if (typeof path !== 'string' || path === '') return reject('empty');
  if (CONTROL_CHAR.test(path)) return reject('control-char');
  if (DRIVE_PREFIX.test(path)) return reject('drive');
  if (path.startsWith('/')) return reject('absolute');
  // `@abs/...` 是 customData 绝对路径同步的保留命名空间：必须经本地规则授权 +
  // `absoluteFsOf` 受限门面解析（见 absolute-area-authority.ts），默认解析器一律拒绝。
  if (path === '@abs' || path.startsWith('@abs/')) return reject('reserved');
  if (path.includes('\\')) return reject('backslash');
  if (utf8ByteLength(path) > MAX_OBJECT_PATH_BYTES) return reject('too-long');

  const segments = path.split('/');
  for (const segment of segments) {
    if (segment === '') return reject('not-canonical');
    if (segment === '.' || segment === '..') return reject('dot-segment');
    if (utf8ByteLength(segment) > MAX_OBJECT_SEGMENT_BYTES) return reject('too-long');
  }

  const firstLower = (segments[0] ?? '').toLowerCase();

  // `@$/rel` 是 `$DSH_HOME` 根引用（pluginData 的 dshHome 区域）；除 `@$/rel` 外的
  // `@$` 形状一律是畸形编码，按无效路径拒绝，绝不回退成 osHome 路径。
  if (path.startsWith('@$')) {
    if (!path.startsWith('@$/')) return reject('not-canonical');
    const rel = path.slice(3);
    if (rel === '') return reject('not-canonical');
    const relFirstLower = (rel.split('/')[0] ?? '').toLowerCase();
    if (RESERVED_ROOT_SEGMENTS.has(relFirstLower)) return reject('reserved');
    return {
      ok: true,
      path: path as ObjectPath,
      sectionId: GENERIC_HOME_SECTION,
      relativePath: rel,
      root: 'dshHome',
      diskRelativePath: rel,
      storage: 'file',
    };
  }

  if (RESERVED_ROOT_SEGMENTS.has(firstLower)) return reject('reserved');

  const jsonSection = JSON_PATH_TO_SECTION.get(path);
  if (jsonSection !== undefined) {
    return {
      ok: true,
      path: path as ObjectPath,
      sectionId: jsonSection,
      relativePath: path,
      root: 'dshHome',
      diskRelativePath: path,
      storage: 'json-section',
    };
  }

  // 大小写别名：能命中已知 JSON 路径或显式文件根、但不是逐字节原样 → not-canonical。
  const lowerPath = path.toLowerCase();
  for (const knownJsonPath of JSON_PATH_TO_SECTION.keys()) {
    if (knownJsonPath.toLowerCase() === lowerPath) return reject('not-canonical');
  }

  for (const entry of FILE_ROOT_ENTRIES) {
    const prefix = `${entry.base}/`;
    if (path.startsWith(prefix)) {
      const relativePath = path.slice(prefix.length);
      return {
        ok: true,
        path: path as ObjectPath,
        sectionId: entry.sectionId,
        relativePath,
        root: rootOf(entry.sectionId),
        diskRelativePath: joinDiskPath(entry.base, relativePath),
        storage: 'file',
      };
    }
    if (entry.base.toLowerCase() === firstLower || lowerPath.startsWith(`${entry.base.toLowerCase()}/`)) {
      return reject('not-canonical');
    }
  }

  if (AGENT_INSTRUCTION_PATHS.has(path)) {
    return {
      ok: true,
      path: path as ObjectPath,
      sectionId: AGENT_INSTRUCTION_SECTION,
      relativePath: path,
      root: rootOf(AGENT_INSTRUCTION_SECTION),
      diskRelativePath: path,
      storage: 'file',
    };
  }
  if (path.toLowerCase() === 'agents.md' || path.toLowerCase() === 'claude.md') {
    return reject('not-canonical');
  }

  const firstSegment = segments[0] ?? '';
  // 已知分区 id 的大小写别名（如 Settings/x）：不是规范路径。
  for (const sectionId of SECTION_IDS) {
    if (sectionId.toLowerCase() === firstLower && sectionId !== firstSegment) {
      if (!GENERIC_HOME_SECTION_IDS.has(sectionId)) return reject('not-canonical');
    }
  }
  // 已知分区 id 的根但不是合法 JSON 对象路径、也没有文件根：按未知分区拒绝。
  if (KNOWN_SECTION_IDS.has(firstSegment) && !GENERIC_HOME_SECTION_IDS.has(firstSegment)) {
    return reject('unknown-section');
  }

  return {
    ok: true,
    path: path as ObjectPath,
    sectionId: GENERIC_HOME_SECTION,
    relativePath: path,
    root: rootOf(GENERIC_HOME_SECTION),
    diskRelativePath: path,
    storage: 'file',
  };
}
