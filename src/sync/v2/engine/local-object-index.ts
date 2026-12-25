/**
 * LocalObjectIndex（T2）：按对象路径查询**真实本机事实**，不受当前 sync selection 收窄影响。
 *
 * 事实形状来自冻结契约 `repair-contracts.ts` 的 `LocalObjectObservation`（五分支互斥）。
 * 本模块只读、不写盘、不读取 `readScanScope`；文件类分区直接按该分区自己的根做逐段 lstat
 * （不跟随链接），JSON 分区按 adapter.export 的规范导出口径判定。
 *
 * 分类纪律：
 * - `not-found` 只用于「按该分区口径确认不存在」（ENOENT / JSON 导出明确无 data）；
 * - 权限、IO、链接、非常规文件、扫描失败各有自己的分支，绝不折成 `not-found`；
 * - 目录、设备、非普通文件不是「没有这个对象」，属于 `inaccessible`。
 */
import { lstat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

import type { ConfigAdapter, HostContext } from '../../../core/types.ts';
import type { SectionId } from '../../../schema/types.ts';
import type { ContentHash } from '../contracts.ts';
import type {
  InvalidPathReason,
  LocalObjectIndex as FrozenLocalObjectIndex,
  LocalObjectObservation,
} from '../repair-contracts.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { resolveHomeBase } from '../v1-compat/home-base.ts';
import { canonicalJsonBytes, extractSectionObjects, mapSectionObjectPaths } from './section-scan.ts';
import { resolveObjectPath, type ObjectPathRoot } from './object-path-resolver.ts';
import { ABSOLUTE_OBJECT_PREFIX, createAbsoluteAreaAuthority } from './absolute-area-authority.ts';

export interface LocalObjectIndexFsStat {
  isSymbolicLink(): boolean;
  isDirectory(): boolean;
  isFile(): boolean;
}

/** 可注入的底层 fs 端口（真实实现走 node:fs/promises；测试可注入 errno 故障）。 */
export interface LocalObjectIndexFs {
  lstat(absPath: string): Promise<LocalObjectIndexFsStat>;
  readFile(absPath: string): Promise<Uint8Array>;
}

export interface LocalObjectIndexOptions {
  readonly host: HostContext;
  readonly adapters: readonly ConfigAdapter<unknown>[];
  readonly fs?: LocalObjectIndexFs;
}

export type InspectedSectionEntry = {
  readonly hash: ContentHash;
  readonly size: number;
  readonly storage: 'file' | 'json-section';
};

export type InspectSectionResult =
  | { readonly kind: 'ok'; readonly entries: Readonly<Record<string, InspectedSectionEntry>> }
  | { readonly kind: 'scan-failed'; readonly reason: string };

/** ADR-003：`inspectSection` 是 T2 内部扩展，冻结面仍只有 `query`。 */
export interface LocalObjectIndex extends FrozenLocalObjectIndex {
  query(path: string): Promise<LocalObjectObservation>;
  inspectSection(sectionId: SectionId): Promise<InspectSectionResult>;
}

const defaultFs: LocalObjectIndexFs = {
  lstat: async (absPath) => await lstat(absPath),
  readFile: async (absPath) => new Uint8Array(await readFile(absPath)),
};

function errnoCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function reasonText(error: unknown): string {
  const code = errnoCode(error);
  if (code !== undefined && code !== '') return code;
  return error instanceof Error ? error.message : String(error);
}

function invalidPath(rawPath: string, reason: InvalidPathReason): LocalObjectObservation {
  return { kind: 'invalid-path', path: rawPath, reason };
}

export function createLocalObjectIndex(options: LocalObjectIndexOptions): LocalObjectIndex {
  const fs = options.fs ?? defaultFs;
  const host = options.host;
  const adapterById = new Map<SectionId, ConfigAdapter<unknown>>();
  for (const adapter of options.adapters) adapterById.set(adapter.id, adapter);

  const inaccessibleFrom = (
    rawPath: string,
    sectionId: SectionId,
    error: unknown,
  ): LocalObjectObservation => {
    const code = errnoCode(error);
    if (code === 'ENOENT') {
      return { kind: 'not-found', path: rawPath as never, sectionId };
    }
    if (code === 'ENAMETOOLONG') {
      return invalidPath(rawPath, 'too-long');
    }
    if (code === 'EACCES' || code === 'EPERM') {
      return {
        kind: 'inaccessible',
        path: rawPath as never,
        sectionId,
        reason: 'permission',
        ...(code === undefined ? {} : { code }),
      };
    }
    return {
      kind: 'inaccessible',
      path: rawPath as never,
      sectionId,
      reason: 'io',
      ...(code === undefined ? {} : { code }),
    };
  };

  const queryJsonSection = async (
    rawPath: string,
    sectionId: SectionId,
  ): Promise<LocalObjectObservation> => {
    const adapter = adapterById.get(sectionId);
    if (adapter === undefined) {
      return { kind: 'scan-failed', sectionId, reason: 'adapter-missing' };
    }
    let exported: Awaited<ReturnType<ConfigAdapter<unknown>['export']>>;
    try {
      exported = await adapter.export(host, { includeSecrets: false });
    } catch (error) {
      return { kind: 'scan-failed', sectionId, reason: reasonText(error) };
    }
    if (exported.data === undefined) {
      return { kind: 'not-found', path: rawPath as never, sectionId };
    }
    const bytes = canonicalJsonBytes(exported.data);
    return {
      kind: 'found',
      path: rawPath as never,
      sectionId,
      storage: 'json-section',
      hash: hashBytes(bytes),
      size: bytes.byteLength,
    };
  };

  const queryFileSection = async (
    rawPath: string,
    sectionId: SectionId,
    root: ObjectPathRoot,
    diskRelativePath: string,
  ): Promise<LocalObjectObservation> => {
    // 根由解析结果决定：`@$/rel` 落 `$DSH_HOME`，裸 pluginData / pluginAssets /
    // sharedAgents 路径落系统 home；不得对所有 pluginData 对象固定用 osHome。
    const rootRaw = root === 'osHome'
      ? (host.osHomeDir !== undefined && host.osHomeDir !== '' ? host.osHomeDir : homedir())
      : host.homeDir;
    if (typeof rootRaw !== 'string' || rootRaw === '') {
      return { kind: 'scan-failed', sectionId, reason: 'home-dir-unknown' };
    }
    const rootAbs = path.resolve(rootRaw);

    const segments = diskRelativePath.split('/');
    if (diskRelativePath === '' || segments.some((segment) => segment === '')) {
      return { kind: 'scan-failed', sectionId, reason: 'empty-relative-path' };
    }

    let current = rootAbs;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index] as string;
      current = path.join(current, segment);
      let stat: LocalObjectIndexFsStat;
      try {
        stat = await fs.lstat(current);
      } catch (error) {
        return inaccessibleFrom(rawPath, sectionId, error);
      }
      if (stat.isSymbolicLink()) {
        return {
          kind: 'inaccessible',
          path: rawPath as never,
          sectionId,
          reason: 'symlink',
        };
      }
      const isLast = index === segments.length - 1;
      if (!isLast) {
        if (!stat.isDirectory()) {
          return {
            kind: 'inaccessible',
            path: rawPath as never,
            sectionId,
            reason: 'io',
            code: 'ENOTDIR',
          };
        }
        continue;
      }
      if (stat.isDirectory()) {
        return {
          kind: 'inaccessible',
          path: rawPath as never,
          sectionId,
          reason: 'unknown',
          code: 'EISDIR',
        };
      }
      if (!stat.isFile()) {
        return {
          kind: 'inaccessible',
          path: rawPath as never,
          sectionId,
          reason: 'unknown',
          code: 'ENOTREG',
        };
      }
    }

    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await fs.readFile(current));
    } catch (error) {
      return inaccessibleFrom(rawPath, sectionId, error);
    }
    return {
      kind: 'found',
      path: rawPath as never,
      sectionId,
      storage: 'file',
      hash: hashBytes(bytes),
      size: bytes.byteLength,
    };
  };

  const query = async (rawPath: string): Promise<LocalObjectObservation> => {
    if (rawPath === '@abs' || rawPath.startsWith(ABSOLUTE_OBJECT_PREFIX)) {
      const authority = createAbsoluteAreaAuthority(host);
      const target = authority.resolve(rawPath);
      if (target === null) return invalidPath(rawPath, 'reserved');
      let stat: LocalObjectIndexFsStat;
      try {
        stat = await fs.lstat(target.targetAbs);
      } catch (error) {
        return inaccessibleFrom(rawPath, 'customData', error);
      }
      if (stat.isSymbolicLink()) {
        return { kind: 'inaccessible', path: rawPath as never, sectionId: 'customData', reason: 'symlink' };
      }
      if (stat.isDirectory() || !stat.isFile()) {
        return { kind: 'inaccessible', path: rawPath as never, sectionId: 'customData', reason: 'unknown', code: stat.isDirectory() ? 'EISDIR' : 'ENOTREG' };
      }
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await fs.readFile(target.targetAbs));
      } catch (error) {
        return inaccessibleFrom(rawPath, 'customData', error);
      }
      return {
        kind: 'found',
        path: rawPath as never,
        sectionId: 'customData',
        storage: 'file',
        hash: hashBytes(bytes),
        size: bytes.byteLength,
      };
    }
    const resolved = resolveObjectPath(rawPath);
    if (!resolved.ok) return invalidPath(rawPath, resolved.reason);
    if (resolved.storage === 'json-section') {
      return await queryJsonSection(resolved.path, resolved.sectionId);
    }
    return await queryFileSection(
      resolved.path,
      resolved.sectionId,
      resolved.root,
      resolved.diskRelativePath,
    );
  };

  const inspectSection = async (sectionId: SectionId): Promise<InspectSectionResult> => {
    const adapter = adapterById.get(sectionId);
    if (adapter === undefined) return { kind: 'scan-failed', reason: 'adapter-missing' };
    let exported: Awaited<ReturnType<ConfigAdapter<unknown>['export']>>;
    try {
      exported = await adapter.export(host, { includeSecrets: false });
    } catch (error) {
      return { kind: 'scan-failed', reason: reasonText(error) };
    }
    let extracted: Map<string, Uint8Array>;
    try {
      extracted = mapSectionObjectPaths(sectionId, extractSectionObjects(sectionId, exported), host);
    } catch (error) {
      return { kind: 'scan-failed', reason: reasonText(error) };
    }
    const base = resolveHomeBase(sectionId);
    const normalizedBase = typeof base === 'string'
      ? base.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
      : '';
    const isJson = resolveObjectPath([...extracted.keys()][0] ?? '').ok
      && (resolveObjectPath([...extracted.keys()][0] ?? '') as { storage?: string }).storage === 'json-section';
    const entries: Record<string, InspectedSectionEntry> = {};
    for (const [key, bytes] of extracted) {
      if (key === '@abs' || key.startsWith(ABSOLUTE_OBJECT_PREFIX)) {
        const authority = createAbsoluteAreaAuthority(host);
        if (authority.resolve(key) !== null) {
          entries[key] = { hash: hashBytes(bytes), size: bytes.byteLength, storage: 'file' };
        }
        continue;
      }
      const candidate = isJson
        ? key
        : (normalizedBase === '' ? key : `${normalizedBase}/${key}`);
      const resolved = resolveObjectPath(candidate);
      if (!resolved.ok || resolved.sectionId !== sectionId) continue;
      entries[candidate] = {
        hash: hashBytes(bytes),
        size: bytes.byteLength,
        storage: resolved.storage,
      };
    }
    return { kind: 'ok', entries };
  };

  return { query, inspectSection };
}
