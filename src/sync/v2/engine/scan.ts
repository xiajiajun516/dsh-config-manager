/**
 * 本机对象扫描器：把「本机当前内容」变成一份 v2 `ManifestV2`（#W29）。
 *
 * 为什么需要它：`engine/sources.ts` 的 `diff` 只能看分区级 `lastRemoteSections`，因为本机从来没有
 * 对象级清单；`ManifestV2` 此前唯一的生产者是 `migrate/manifest-build.ts`，而那是从**历史快照**
 * 生成的（还带脱敏语义），生产代码里零消费者。
 *
 * 三条纪律（逐条可在测试里验）：
 * 1. **不重写收集逻辑**：目录遍历语义（忽略规则、单文件分区收窄、二进制策略）全在本模块之外 ——
 *    `deps.surfaceOf(section)` 交进来的就是 v1 `src/adapters/files/file-collection.ts` 的
 *    `listRelPaths()` / `comparableContent()` 那条面。这里只做「遍历 + 逐文件 hash + 组装 ObjectPath」。
 * 2. **「存在但读不出」必须显式**：只有 `ENOENT` 算「不存在」（文件在列举与读取之间消失）。
 *    `EACCES` / `EBUSY` / 解析失败一律进 `unreadable`，绝不当零文件（R-03 的根因就是
 *    「读不出」被当成「没有」）。
 * 3. **本模块不碰文件系统模块**：不 import Node 的 fs（含 fs/promises），读文件 / 列目录全由 `deps` 注入
 *    （生产由装配点接 v1 适配器，测试接假面）。
 *
 * 关于 hash 输入：`ObjectEntry.hash` 算的是**落盘字节**，不是明文。明文分区两者相同；加密分区
 * （`sessions` / `attachments` 落 blob，CAP-2）`deps` 交进来的字节就是密文，于是这里算出来的是
 * **密文的 sha256**（R-02：清单对加密分区也只能描述密文，否则改明文不动密文会让 hash 变而远端不变）。
 *
 * 关于 `manifest.sections`：只列**本次真的产出过对象的那几个分区**（含 0 对象的空分区，其
 * `objectCount: 0` 是事实而非占位）。JSON / 非文件类分区在 v2 里没有对象形态，调用方不该点名它们；
 * 点了（`surfaceOf` 返回 `undefined`）本模块**报错**而不是静默丢 —— 冻结的 `LocalScanResult` 里
 * 没有「跳过原因」的位置，静默丢就等于伪造「本机没有这些内容」。
 */
import { createHash } from 'node:crypto';

import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts';
import type { ContentHash, DeviceId, ManifestV2, ObjectEntry, ObjectPath } from '../contracts.ts';
import { validateManifestV2 } from '../model/manifest.ts';
import { asContentHash, joinObjectPath } from '../migrate/manifest-build.ts';
import { resolveHomeBase } from '../migrate/home-base.ts';
import type { SectionId } from '../../../schema/types.ts';

/** 扫描器错误码（ASCII，供上层映射人话）。 */
export type LocalScanErrorCode =
  | 'section-unsupported'
  | 'home-base-unknown'
  | 'listing-failed'
  | 'object-path-invalid'
  | 'duplicate-object-path'
  | 'manifest-invalid';

export class LocalScanError extends Error {
  readonly code: LocalScanErrorCode;

  constructor(code: LocalScanErrorCode, detail: string) {
    super(`sync-v2-scan:${code}: ${detail}`);
    this.name = 'LocalScanError';
    this.code = code;
  }
}

/**
 * 一个分区的「表面」：列相对路径 + 读某条相对路径的字节。
 *
 * 实现方必须是 v1 适配器那条面（复用 `listRelPaths()` 的收窄规则），不是另写一套 `readdir`：
 * 收窄规则一旦复制就会漂移，而漂移的后果是「按另一条路径算 hash」，等于把本机内容描述错。
 */
export interface LocalScanSectionSurface {
  readonly section: SectionId;
  /** 该分区落盘字节是否已加密（sessions/attachments → blob）。true 时 `readBytes` 给密文。 */
  readonly encrypted: boolean;
  /** 相对路径清单（POSIX 分隔符，相对 home 基准目录）。 */
  listRelPaths(): Promise<readonly string[]>;
  /** 读一条相对路径的落盘字节；不存在时抛 `code === 'ENOENT'` 的错误。 */
  readBytes(relativePath: string): Promise<Uint8Array>;
}

export interface LocalScanDeps {
  /** v2 清单必填字段：这三个身份不来自本机内容，只能由装配点给。 */
  readonly groupId: string;
  readonly providerId: string;
  readonly generation?: number;
  readonly parentGeneration?: number | null;
  /** 分区 → 面。返回 `undefined` = 该分区在 v2 里没有对象形态（JSON 分区）。 */
  readonly surfaceOf: (section: SectionId) => LocalScanSectionSurface | undefined;
  /**
   * 分区 → home 相对基准目录（三态，缺省 `resolveHomeBase`）。
   * 缺省实现直接读 `src/core/backup.ts` 的 `FILE_BASES`（单一事实源），本模块不复制那张表。
   */
  readonly homeBaseOf?: (section: SectionId) => string | null | undefined;
  /** 时间源（测试注入固定值；缺省取当前时刻的 ISO-8601）。 */
  readonly now?: () => string;
}

export interface LocalScanOptions {
  readonly deviceId: DeviceId;
  readonly sections: readonly SectionId[];
}

export interface LocalScanResult {
  readonly manifest: ManifestV2;
  /** 清单里写得到、却读不出明文的路径（存在但读不出）；不参与「零对象」判定，但必须外露。 */
  readonly unreadable: readonly ObjectPath[];
  /** 只给日志 / UI，不参与任何判定。 */
  readonly stats: { readonly objects: number; readonly bytes: number };
}

export interface LocalScanner {
  scan(options: LocalScanOptions): Promise<LocalScanResult>;
}

/** 只认 ENOENT 是「不存在」；其余 errno 与解析失败都是「读不出」（R-03）。 */
function isMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const code = (error as { code?: unknown }).code;
  return code === 'ENOENT';
}

function sha256ContentHash(bytes: Uint8Array): ContentHash {
  const digest = createHash('sha256').update(bytes).digest('hex');
  const hash = asContentHash(digest);
  if (hash === null) {
    // 不可能发生（64 hex 一定合规）；保留显式失败而不是回落到别的算法。
    throw new LocalScanError('manifest-invalid', 'sha256 digest did not normalize to a content hash');
  }
  return hash;
}

/**
 * 分区 hash：对该分区全部 `path\0hash` 对按 path 排序后取 sha256。
 *
 * 为什么不用 v1 的 `hashSection`：那是分区级算法，输入是 `SectionData`（要么 JSON 分区对象、
 * 要么整份 files 数组）。扫描器手里只有「逐文件字节 hash」，用它的口径拼会与远端 v1 分区 hash
 * 不可比；v2 的分区 hash 只需在 v2 内部自洽（同一份内容同一 hash），因此这里定一个更窄的口径并
 * 写死在测试里（`sections hash 只由 path＋hash 决定`）。
 */
function sectionHashOf(entries: readonly ObjectEntry[]): ContentHash {
  const body = entries
    .map((entry) => `${entry.path}\u0000${entry.hash}`)
    .sort()
    .join('\u0001');
  return sha256ContentHash(new TextEncoder().encode(`sync-v2-section:v1\u0000${body}`));
}

interface ScannedSection {
  readonly section: SectionId;
  readonly encrypted: boolean;
  readonly objects: readonly ObjectEntry[];
  readonly unreadable: readonly ObjectPath[];
}

async function scanSection(
  deps: LocalScanDeps,
  section: SectionId,
  surface: LocalScanSectionSurface,
  homeBase: string,
): Promise<ScannedSection> {
  let relPaths: readonly string[];
  try {
    relPaths = await surface.listRelPaths();
  } catch (error) {
    // 列目录失败 = 这个分区「读不出」，但它没有单条路径可报；外露成带 section 的错误而不是空清单。
    const detail = error instanceof Error ? error.message : String(error);
    throw new LocalScanError('listing-failed', `${section}: ${detail}`);
  }

  const objects: ObjectEntry[] = [];
  const unreadable: ObjectPath[] = [];
  const seen = new Set<string>();

  for (const relPath of relPaths) {
    const path = joinObjectPath(homeBase, relPath);
    if (seen.has(path)) {
      // 两条相对路径拼出同一个对象路径（大小写折叠盘符、`a/../b` 之类）：无法一一路径到对象，
      // 编一个胜出者会让 diff 反复抖动，因此报错。
      throw new LocalScanError('duplicate-object-path', `${section}: ${path}`);
    }
    seen.add(path);

    let bytes: Uint8Array;
    try {
      bytes = await surface.readBytes(relPath);
    } catch (error) {
      if (isMissing(error)) continue; // 列举后消失：真的不存在，不算「读不出」
      unreadable.push(path);
      continue;
    }
    objects.push({
      path,
      hash: sha256ContentHash(bytes),
      size: bytes.byteLength,
      kind: 'file',
    });
  }

  return { section, encrypted: surface.encrypted, objects, unreadable };
}

/**
 * 造一个扫描器。`scan()` 每次独立执行、不缓存任何东西：清单要描述「此刻的本机树」，
 * 缓存会让两次扫描之间的差异被吞掉（diff 的依据就是它）。
 */
export function createLocalScanner(deps: LocalScanDeps): LocalScanner {
  const homeBaseOf = deps.homeBaseOf ?? ((section: SectionId) => resolveHomeBase(section));
  const now = deps.now ?? (() => new Date().toISOString());

  return {
    async scan(options: LocalScanOptions): Promise<LocalScanResult> {
      const scanned: ScannedSection[] = [];
      for (const section of options.sections) {
        const surface = deps.surfaceOf(section);
        if (surface === undefined) {
          throw new LocalScanError(
            'section-unsupported',
            `${section} has no object form in v2 (not a file section): pass only file sections`,
          );
        }
        const homeBase = homeBaseOf(section);
        if (homeBase === null || homeBase === undefined) {
          throw new LocalScanError(
            'home-base-unknown',
            `${section} has no resolved home base: object paths cannot be derived`,
          );
        }
        scanned.push(await scanSection(deps, section, surface, homeBase));
      }

      const objects: ObjectEntry[] = [];
      const unreadable: ObjectPath[] = [];
      const sections: Record<string, { hash: ContentHash; objectCount: number; encrypted: boolean }> = {};
      let bytes = 0;

      for (const section of scanned) {
        // 确定性排序：对象按 ObjectPath 字典序（清单可复现，diff 才稳）。
        const ordered = [...section.objects].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
        for (const entry of ordered) {
          objects.push(entry);
          bytes += entry.size;
        }
        unreadable.push(...section.unreadable);
        sections[section.section] = {
          hash: sectionHashOf(ordered),
          objectCount: ordered.length,
          encrypted: section.encrypted,
        };
      }

      // 跨分区再排一次：分区声明顺序由调用方给，清单顺序不该随它变。
      objects.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
      unreadable.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

      const byPath: Record<string, ObjectEntry> = {};
      for (const entry of objects) byPath[entry.path] = entry;

      const candidate: ManifestV2 = {
        schema: MANIFEST_V2_SCHEMA,
        schemaVersion: MANIFEST_V2_VERSION,
        groupId: deps.groupId,
        providerId: deps.providerId,
        deviceId: options.deviceId,
        createdAt: now(),
        generation: deps.generation ?? 1,
        parentGeneration: deps.parentGeneration ?? null,
        objects: byPath,
        tombstones: {},
        sections: sections as ManifestV2['sections'],
        capabilitiesUsed: ['list', 'read'],
      };

      let manifest: ManifestV2;
      try {
        manifest = validateManifestV2(candidate);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new LocalScanError('manifest-invalid', detail);
      }

      return {
        manifest,
        unreadable,
        stats: { objects: objects.length, bytes },
      };
    },
  };
}
