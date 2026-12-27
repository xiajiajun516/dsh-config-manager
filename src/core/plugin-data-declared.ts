/**
 * 「已安装插件自述数据目录（dsh.dataDirs）」的**单一扫描实现**。
 *
 * 为什么单独一个模块：这份扫描有两个消费者 ——
 *  - \`pluginData\` / \`pluginAssets\` adapter（决定要收集哪些区域）；
 *  - \`plugins\` adapter（导出选择器「按插件看」需要知道**每个插件自己声明的数据区域**，
 *    才能在不读任何数据目录的前提下画出树骨架）。
 * 两处各写一份必然漂移（同一条铁律：同一事实只有一份实现）。
 *
 * 语义（与改造前 plugin-data.ts 的私有实现逐字一致）：
 *  - 读的是 **profile 实际安装**的那份 manifest（\`profiles/<profile>/node_modules/<pkg>/package.json\`），
 *    不是全局目录 —— 同一个包在不同 profile 可以是不同版本，声明必须取本 profile 装的；
 *  - 读不到（未安装 / 无声明 / 形状非法）一律跳过：本机制是**附加**信息，绝不因为一个包读不出来
 *    就影响内置来源或整次导出；
 *  - 本函数**不缓存**（缓存策略由调用方决定：pluginData 有实例级 TTL 缓存，plugins 有模块级缓存）。
 */
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MAX_TOTAL_DECLARED_AREAS, parseDeclaredAreas } from './plugin-data-registry.ts';
import type {
  PluginDataDeclaredWarning, PluginDataDroppedArea, PluginDataSource,
} from './plugin-data-registry.ts';
import type { HostContext } from './types.ts';
import { listRecursiveFollowingLinks, type ListRecursiveOptions, type RecursiveListing } from '../utils/recursive-walk.ts';
import { checkAncestorSymlinks, createTargetSafetyChecker } from '../utils/target-safety.ts';
import { isENOENT } from '../utils/guards.ts';

/** 单次扫描最多读取多少个已安装插件的 manifest（防御性上限：profile 依赖数量异常时不无限读） */
export const MAX_DECLARED_PACKAGES = 300;

/**
 * 解析声明时用的 profile 目录名。
 *
 * 与 DSH 的 profile 解析同口径：空 / undefined = \`web\`（与改造前的私有实现一致）。
 */
export function declaredProfileName(profile: string | undefined): string {
  return profile !== undefined && profile !== '' ? profile : 'web';
}

/**
 * 读 profile 相对路径的最小端口：GUI 传 `ctx.fs.readFile`，离线 CLI 传 `node:fs/promises`。
 *
 * 为什么抽出这一层：CLI 的硬约束是**绝不 import DSH 门面**，但「哪些插件声明了哪些数据目录」
 * 这件事只能有一份实现（同一事实一处实现）。把读取收窄成一个函数，两边共用同一套扫描逻辑，
 * 就不用为了离线再抄一份区域表（抄一份必然与注册表漂移）。
 */
export type DeclaredReadPort = (relPath: string) => Promise<Uint8Array>

/** 扫描本机已安装插件自述的数据目录声明（零副作用；读不到的一律跳过）。 */
/**
 * 读本 profile 的 `dependencies` 键（C 的包白名单）。
 *
 * 与 `scanDeclaredDataSources` 同一份读取口径：只读本 profile 装的 manifest、读不到就是空；
 * 上限与声明扫描同一个 `maxPackages`（异常 manifest 不放大读取成本）。
 */
export async function readProfileDependencies(
  ctx: HostContext,
  maxPackages: number = MAX_DECLARED_PACKAGES,
): Promise<string[]> {
  return (await readProfileDependenciesVia((rel) => ctx.fs.readFile(rel), ctx.profile, maxPackages)).deps
}

/** 读本 profile 的 `dependencies` 键并返回是否超限截断（AUD-15：绝不静默截断）。 */
export async function readProfileDependenciesDetailed(
  ctx: HostContext,
  maxPackages: number = MAX_DECLARED_PACKAGES,
): Promise<{ readonly deps: string[]; readonly truncated: number }> {
  return readProfileDependenciesVia((rel) => ctx.fs.readFile(rel), ctx.profile, maxPackages)
}

/** 端口版：`readProfileDependenciesDetailed` 的唯一实现（GUI 与离线 CLI 共用）。 */
export async function readProfileDependenciesVia(
  read: DeclaredReadPort,
  profile: string | undefined,
  maxPackages: number = MAX_DECLARED_PACKAGES,
): Promise<{ readonly deps: string[]; readonly truncated: number }> {
  const base = 'profiles/' + declaredProfileName(profile);
  try {
    const raw = await read(base + '/package.json');
    const parsed: unknown = JSON.parse(new TextDecoder().decode(raw));
    const dep = (parsed as { dependencies?: unknown } | null)?.dependencies;
    if (dep === null || typeof dep !== 'object') return { deps: [], truncated: 0 };
    const sorted = Object.keys(dep as Record<string, unknown>)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return { deps: sorted.slice(0, maxPackages), truncated: Math.max(0, sorted.length - maxPackages) };
  } catch {
    return { deps: [], truncated: 0 };
  }
}

/** 一条被忽略的区域声明：包名 + 声明的原始 path + 机器原因码 */
export interface DeclaredDrop {
  readonly packageName: string;
  readonly path: string;
  readonly reason: PluginDataDroppedArea['reason'];
}

/** 一条「写了但不生效」的单项：包名 + 所在区域 relPath + 字段 + 原值 */
export interface DeclaredPatternWarning {
  readonly packageName: string;
  readonly path: string;
  readonly field: PluginDataDeclaredWarning['field'];
  readonly value: string;
}

/** 扫描结果：可用来源 + 被忽略的逐区域明细 + 不生效的单项（调用方负责把它们变成告警文案） */
export interface DeclaredScanResult {
  readonly sources: PluginDataSource[];
  readonly dropped: DeclaredDrop[];
  /** 区域仍然有效、只是其中某个 `include` / `exclude` / `env` 项不生效 */
  readonly warnings: DeclaredPatternWarning[];
  /** 解析阶段超过上限被截断的告警条数（绝不静默截断） */
  readonly warningsOverflow: number;
  /** P2-11：因单包/全局区域上限而被截断的声明区域数 */
  readonly areasTruncated: number;
  /** P1-6：逐包截断明细（按 packageName 字典序确定性产出） */
  readonly truncatedPackages: readonly { readonly packageName: string; readonly truncated: number }[];
  /** AUD-15：因超过 MAX_DECLARED_PACKAGES 上限而未扫描的依赖包数量 */
  readonly packagesTruncated: number;
}

/**
 * 扫描本机已安装插件自述的数据目录声明（零副作用；读不到的一律跳过）。
 *
 * **逐区域**：某条区域写坏了只丢那一条，同一声明的其它区域照常返回，坏的那条进 dropped
 * 让调用方点名（旧实现走 parseDeclaredDataDirs，一条坏声明作废整个插件的数据 —— 审计 A4）。
 */
export async function scanDeclaredDataSources(
  ctx: HostContext,
  maxPackages: number = MAX_DECLARED_PACKAGES,
): Promise<DeclaredScanResult> {
  return scanDeclaredDataSourcesVia((rel) => ctx.fs.readFile(rel), ctx.profile, maxPackages)
}

/** 端口版：`scanDeclaredDataSources` 的唯一实现（GUI 与离线 CLI 共用同一套扫描语义）。 */
export async function scanDeclaredDataSourcesVia(
  read: DeclaredReadPort,
  profile: string | undefined,
  maxPackages: number = MAX_DECLARED_PACKAGES,
): Promise<DeclaredScanResult> {
  const base = 'profiles/' + declaredProfileName(profile);
  const sources: PluginDataSource[] = [];
  const dropped: DeclaredDrop[] = [];
  const warnings: DeclaredPatternWarning[] = [];
  let warningsOverflow = 0;
  let areasTruncated = 0;
  let totalAreasKept = 0;
  const truncatedPackages: { packageName: string; truncated: number }[] = [];
  const { deps, truncated: packagesTruncated } = await readProfileDependenciesVia(read, profile, maxPackages);
  for (const name of deps) {
    try {
      const raw = await read(base + '/node_modules/' + name + '/package.json');
      const manifest: unknown = JSON.parse(new TextDecoder().decode(raw));
      const parsed = parseDeclaredAreas(name, manifest);
      let pkgTruncated = parsed.areasTruncated;
      if (parsed.source !== null) {
        const room = MAX_TOTAL_DECLARED_AREAS - totalAreasKept;
        if (room <= 0) {
          pkgTruncated += parsed.source.areas.length;
        } else if (parsed.source.areas.length > room) {
          pkgTruncated += parsed.source.areas.length - room;
          sources.push({ ...parsed.source, areas: parsed.source.areas.slice(0, room) });
          totalAreasKept += room;
        } else {
          sources.push(parsed.source);
          totalAreasKept += parsed.source.areas.length;
        }
      }
      if (pkgTruncated > 0) {
        areasTruncated += pkgTruncated;
        truncatedPackages.push({ packageName: name, truncated: pkgTruncated });
      }
      for (const d of parsed.dropped) dropped.push({ packageName: name, path: d.path, reason: d.reason });
      for (const w of parsed.warnings) warnings.push({ packageName: name, ...w });
      warningsOverflow += parsed.warningsOverflow;
    } catch {
      // 未安装 / 无 manifest → 无声明，跳过
    }
  }
  return { sources, dropped, warnings, warningsOverflow, areasTruncated, truncatedPackages, packagesTruncated };
}

import type { ManifestArea } from '../schema/types.ts';
import {
  areaOfPath,
  buildIdentityTable,
  encodeRootRef,
  reservedRootSources,
  resolveDeclaredOverlaps,
  splitRootRef,
  type IdentityTable,
  type PluginDataArea,
  type PluginDataRoot,
} from './plugin-data-registry.ts';

/** 本插件的包名：预留根与自述声明里自己的目录永不被当作第三方插件数据收走。 */
const SELF_PACKAGES: readonly string[] = ['dsh-config-manager'];

/** 判断包名是否为本插件自身保留包名。 */
export function isReservedSelfPackage(name: string): boolean {
  return SELF_PACKAGES.includes(name);
}

/**
 * 读取 C 类预留根（`$DSH_HOME/plugin-data/<pkg>/` = 磁盘存在 ∩ 本 profile `dependencies`）。
 */
export async function collectReservedRootSourcesVia(
  exists: (rel: string) => Promise<boolean>,
  read: (rel: string) => Promise<Uint8Array>,
  profile?: string,
): Promise<{ readonly sources: PluginDataSource[]; readonly deps: readonly string[] }> {
  const { deps } = await readProfileDependenciesVia(read, profile);
  const present: string[] = [];
  for (const name of deps) {
    if (isReservedSelfPackage(name)) continue;
    if (await exists('plugin-data/' + name)) present.push(name);
  }
  return { sources: reservedRootSources(present), deps };
}

/**
 * 合并内置来源、自述声明与 C 类预留根，并消解与内置来源的重叠。
 */
export function mergePluginDataSources(
  builtin: readonly PluginDataSource[],
  declared: readonly PluginDataSource[],
  reserved: readonly PluginDataSource[],
  dshHomePrefix: string | null,
): {
  readonly sources: PluginDataSource[];
  readonly shadowed: ReturnType<typeof resolveDeclaredOverlaps>['shadowed'];
} {
  const external = declared.filter((s) => !s.packages.some((name) => isReservedSelfPackage(name)));
  const resolved = resolveDeclaredOverlaps(builtin, external, dshHomePrefix);
  return {
    sources: [...builtin, ...resolved.kept, ...reserved],
    shadowed: resolved.shadowed,
  };
}

/**
 * 将 `(root, normRel)` 编码为归档相对路径与 ZIP 条目名（单一事实源：`encodeRootRef`）。
 */
export function encodePluginDataArchiveEntry(
  prefix: string,
  root: PluginDataRoot,
  normRel: string,
): { readonly ref: string; readonly zipName: string } | null {
  const ref = encodeRootRef(root, normRel);
  if (ref === null) return null;
  return { ref, zipName: `${prefix}${ref}` };
}

/**
 * 根据实际产出的文件列表与来源表生成 `manifest.areas[]`。
 */
export function buildPluginDataAreaManifest(
  sectionId: ManifestArea['section'],
  entries: readonly { readonly source: PluginDataSource; readonly area: PluginDataArea }[],
  files: readonly { readonly relativePath: string }[],
  identityTable?: IdentityTable,
): ManifestArea[] {
  if (files.length === 0) return [];
  const hitKeys = new Set<string>();
  for (const file of files) {
    const decoded = splitRootRef(file.relativePath);
    if (decoded === null) continue;
    const hit = areaOfPath(entries, decoded.root, decoded.rel);
    if (hit !== null) hitKeys.add(`${hit.source.id}\0${hit.area.root}\0${hit.area.relPath}`);
  }
  if (hitKeys.size === 0) return [];
  const table = identityTable ?? (() => {
    const seen = new Set<string>();
    const sources: PluginDataSource[] = [];
    for (const entry of entries) {
      if (seen.has(entry.source.id)) continue;
      seen.add(entry.source.id);
      sources.push(entry.source);
    }
    return buildIdentityTable(sources);
  })();
  const out: ManifestArea[] = [];
  for (const record of table.records) {
    if (!hitKeys.has(`${record.sourceId}\0${record.root}\0${record.relPath}`)) continue;
    out.push({
      section: sectionId,
      pkg: record.identity.packageName,
      areaId: record.identity.areaId,
      root: record.root,
      relPath: record.relPath,
      identity: record.identity.key,
    });
  }
  return out;
}

import { isReservedInternalRel, isSensitivePluginFile, normalizePath } from '../utils/paths.ts';
import {
  isDeductedRel,
  isExcludedByDeclaration,
  isExcludedRel,
  isIncludedByDeclaration,
  isUnderCacheHole,
  isWithinAnyPrefix,
  type PluginDataCacheHole,
} from './plugin-data-registry.ts';

export type PluginDataFileVerdict =
  | 'keep'
  | 'deducted'
  | 'excluded'
  | 'not-included'
  | 'cache-hole'
  | 'sensitive'
  | 'reserved-internal';

/**
 * 统一判定 `pluginData` 区域内单个文件是否应收入包内（单一事实源）。
 */
export function classifyPluginDataFile(
  area: PluginDataArea,
  root: PluginDataRoot,
  rootRel: string,
  innerRel: string,
  holes: readonly PluginDataCacheHole[],
): PluginDataFileVerdict {
  if (isDeductedRel(area, rootRel) && !isExcludedByDeclaration(area, rootRel)) return 'deducted';
  if (isExcludedRel(area, rootRel)) return 'excluded';
  const included = root === 'absolute'
    ? isWithinAnyPrefix(innerRel, area.includeRel ?? [])
    : isIncludedByDeclaration(area, rootRel);
  if (!included) return 'not-included';
  if (isUnderCacheHole(root, rootRel, holes)) return 'cache-hole';
  if (isReservedInternalRel(rootRel)) return 'reserved-internal';
  if (isSensitivePluginFile(rootRel)) return 'sensitive';
  return 'keep';
}

export type PluginDataRootSafetyResult =
  | { readonly safe: true }
  | { readonly safe: false; readonly reason: 'outside-home' | 'link' | 'unreadable'; readonly rawReason: string };

/**
 * 校验 `pluginData` 区域根及祖先段在真实磁盘上是否安全（P0-3：拒绝符号链接 / Windows junction / 路径逃逸）。
 * 宿主端与离线 CLI 共用同一判据，防止双端在跨盘链接目录上出现行为漂移。
 */
export function checkPluginDataRootSafety(rootAbs: string, rel: string): PluginDataRootSafetyResult {
  if (rootAbs === '' || !fsSync.existsSync(rootAbs)) return { safe: true };
  const targetAbs = path.resolve(rootAbs, rel);
  const ancDenied = checkAncestorSymlinks(targetAbs, rootAbs);
  const denied = ancDenied ?? createTargetSafetyChecker(rootAbs)(targetAbs);
  if (denied === null) return { safe: true };
  const reason = denied === 'parent-escape' ? 'outside-home' : denied === 'target-symlink' ? 'link' : 'unreadable';
  return { safe: false, reason, rawReason: denied };
}

export type SafePluginDataAreaScanResult =
  | { readonly kind: 'unsafe'; readonly reason: 'outside-home' | 'link' | 'unreadable'; readonly rawReason: string }
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'dir'; readonly listing: RecursiveListing };

/**
 * 离线侧 `pluginData` 区域安全扫描（与宿主端 P0-3 口径对齐）：
 *  1. 区域根与祖先段过 `checkPluginDataRootSafety`（拒绝符号链接 / Windows junction / 越界）；
 *  2. 单文件区域直接按常规文件返回（不走 `readdir`）；
 *  3. 目录区域强制 `followLinks: false`，并透传 `deductedRel` 剪枝子树。
 */
export async function scanSafePluginDataArea(
  area: PluginDataArea,
  rootAbs: string,
  options: Omit<ListRecursiveOptions, 'followLinks' | 'pruneDirs'> = {},
): Promise<SafePluginDataAreaScanResult> {
  const rel = normalizePath(area.relPath);
  const safety = checkPluginDataRootSafety(rootAbs, rel);
  if (!safety.safe) {
    return { kind: 'unsafe', reason: safety.reason, rawReason: safety.rawReason };
  }
  const targetAbs = path.join(rootAbs, ...rel.split('/'));
  try {
    const st = await fs.lstat(targetAbs);
    if (st.isSymbolicLink()) {
      return { kind: 'unsafe', reason: 'link', rawReason: 'target-symlink' };
    }
    if (st.isFile()) {
      return { kind: 'file', path: rel };
    }
  } catch (err) {
    if (isENOENT(err)) {
      return {
        kind: 'dir',
        listing: { paths: [], skippedLinks: [], skippedDepDirs: [], followedLinks: 0, unreadableDirs: [] },
      };
    }
    return { kind: 'unsafe', reason: 'unreadable', rawReason: 'target-unreadable' };
  }
  const pruneDirs = (area.deductedRel ?? []).map((d) => (rel === '' ? d : `${rel}/${d}`));
  const listing = await listRecursiveFollowingLinks(targetAbs, rootAbs, {
    ...options,
    followLinks: false,
    ...(pruneDirs.length > 0 ? { pruneDirs } : {}),
  });
  return { kind: 'dir', listing };
}
