/**
 * `extras`（附加文件）分区 adapter —— 2026-11-24 extras 计划 §5 / D3 / D9 / §3o。
 *
 * 收集面 = **未被其它分区归属的 home 顶层条目**（`profiles/` 一律不产单元）；单元 id 形如
 * `extras:<home 相对路径>`（缺省 `unitIdOf` = 首段，顶层目录整块成一个单元）。
 *
 * 四处容易写错、这里钉住的地方：
 *  1) **`baseDir = ''` 但包内前缀恒 `extras/`**：`baseDir` 是「相对 home 读哪里」（与
 *     `core/backup.ts` 的 `FILE_BASES.extras = ''` 一致），包内目录由注册表
 *     `payload.filePrefix = 'extras/'` 决定（`core/exporter.ts` 按 `SECTION_FILE_PREFIXES` 拼）。
 *     把 `baseDir` 写成 `'extras'` 会让所有路径静默落到 `$DSH_HOME/extras/` 下。
 *  2) **字节原样**：`comparableContent` 保持基类恒等实现 —— extras 不做脱敏、不改写、不折叠。
 *  3) **排除表只有一份**：`COVERAGE_ROOTS` 派生出的 `EXTRAS_EXCLUDED_TOP_LEVEL`（其它分区静态根 +
 *     `profiles` + 结构性噪声目录）+ `isSensitiveHomeRel`（凭据/`.env` 一类，绝不因「未归属」
 *     就整包带走）。
 *  4) **不跟随链接**（计划 §3o RT18-2）：本分区自带 `lstat` 即停的 walker（`walkExtrasTree`），
 *     junction / 符号链接**只记进包内载体 `meta/extras/symlinks.json`**，绝不把 `zz-junction-link`
 *     复制成真实目录。
 *     不复用 `utils/recursive-walk.ts` —— 它的头注释明写「跟随 junction / 符号链接」，那是既有分区
 *     的正确语义，却是本分区的错误语义。
 *
 * 包内元数据（`meta/extras/symlinks.json`、`meta/extras/excluded.json`）**不是单元**（计划 D3/§3b）：
 * 它们走 `ExportSection.metaFiles`（`relativePath` 只在 `extras/` 语义内取值），由 exporter 组装成
 * zip 根的 `meta/extras/<name>`，不产单元、也不进导入计划。落 `meta/` 而不是 `extras/` 是因为
 * extras 的包内路径与 home 相对路径 1:1 —— 用户顶层 `symlinks.json` 会与载体撞成同名 zip 条目。
 * 顶层**用户文件** `symlinks.json` 仍是普通单元（判据是固定相对路径，不是 basename）。
 *
 * 预算（计划 §3h「预算唯一来源」）：单文件 ≤ 100 MiB、本分区累计 ≤ 500 MiB、条目 ≤ 10 000、
 * 压缩比 ≤ 200 —— 数值一律从 `DEFAULT_ZIP_SAFETY_LIMITS` 派生（读侧默认值即预算），**不在这里
 * 另抄一份**。超限项进 `manifest.extrasSkipped`（path + bytes + 原因码，无内容）；写侧压缩比复核
 * 在 `utils/zip.ts` 的 `planZipWrite()`（压缩比只有压完才知道，本 adapter 判不了）。
 *
 * 市场禁入：`BANNED_MARKET_SECTIONS` 已含 `extras`（任意文件直通 + 无内容过滤）。
 */
import { readdir, readlink } from 'node:fs/promises';
import path from 'node:path';
import { isSensitiveHomeRel, pathRuleViolations } from '../utils/paths.ts';
import { DEFAULT_ZIP_SAFETY_LIMITS } from '../utils/zip.ts';
import { linkWarnings } from './link-report.ts';
import type { RecursiveListing, SkippedDepDir, SkippedLink } from '../utils/recursive-walk.ts';
import type {
  ApplyResult, HostContext, ImportContext, PlanItem, SectionPreview, ExportOptions, ExportSection, ExportUnit,
} from '../core/types.ts';
import type { FileEntry, FilesSection, ManifestExtrasSkipped } from '../schema/types.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { msgOf } from '../core/messages.ts';
import { sectionMeta } from '../schema/section-registry.ts';
import { isExtrasEligibleTopLevel } from '../schema/coverage-map.ts';
import { FileCollectionAdapter } from './file-collection.ts';
import { defaultUnitId, unitAllowed, unitsFromEntries } from './units.ts';

/** 路径的顶层段（POSIX 分隔；空 = 根本身） */
function topSegment(rel: string): string {
  const idx = rel.indexOf('/');
  return idx < 0 ? rel : rel.slice(0, idx);
}

/**
 * 这条 home 相对路径是否允许作为 extras 成员。
 *
 * 三件事：顶层条目未被别的分区认领（含 `profiles/`）、不是凭据形态、**通过严格路径规则**
 * （S13：Windows 保留名/尾点尾空格/ADS/8.3/超长 —— 只对这个分区生效，既有分区逐字节不变）。
 * 大小写折叠交给平台语义：登记表里的名字都是 DSH 自己创建的小写形态，原样比较即可。
 */
export function isExtrasMemberRel(rel: string): boolean {
  const top = topSegment(rel);
  if (!isExtrasEligibleTopLevel(top)) return false;
  if (isSensitiveHomeRel(rel)) return false;
  return pathRuleViolations(rel).length === 0;
}

/* ---------------- 预算与阈值（唯一来源：读侧默认值） ---------------- */

/**
 * 本分区的预算 = **读侧默认值**（计划 §3h / §5「预算唯一来源」）。
 *
 * 不做成可配置：导出侧上限一旦比读侧宽，就会出现「导出成功却导不回」——那正是 t36 在条目数上
 * 已经堵掉的缺口。要放宽必须先改读侧默认值（`DEFAULT_ZIP_SAFETY_LIMITS`），而不是在这里飘一个数。
 */
export const EXTRAS_BUDGET = {
  maxSingleBytes: DEFAULT_ZIP_SAFETY_LIMITS.maxSingleBytes,
  maxTotalBytes: DEFAULT_ZIP_SAFETY_LIMITS.maxTotalBytes,
  maxEntries: DEFAULT_ZIP_SAFETY_LIMITS.maxEntries,
  maxRatio: DEFAULT_ZIP_SAFETY_LIMITS.maxRatio,
} as const;

/**
 * 单元授权粒度阈值（计划 §3o RT16-6）：一个 extras 单元 = 一次点击授权整棵顶层目录，
 * 所以「> 200 文件」或「> 50 MiB」的单元必须在 `listUnits()` / `preview()` 侧带上**可判定的标记**，
 * 由 S8/S9 决定要不要弹确认框。本 adapter **不弹窗**（host 侧不该碰界面）。
 */
export const EXTRAS_UNIT_CONFIRM = { maxFiles: 200, maxBytes: 50 * 1024 * 1024 } as const;

/**
 * 单条 home 相对路径的字符上限判据（计划 §3o RT18-5）。
 *
 * 判据是**整条绝对路径**：`homeDir.length + 1 + rel.length > 259` —— Win32 的 MAX_PATH 是 260
 * （含结尾 NUL），超过它的路径在未启用长路径前缀的机器上写不出来，`paths.ts` 的 4096 段上限管不到
 * 这一层。这里只做**计划期**判定（写侧另有 `ENAMETOOLONG` 文案兜底，见计划 RT18-5）。
 */
export const EXTRAS_MAX_HOME_PATH_CHARS = 259;

/** 被预算剔除的原因码（机器码；界面/报告按码翻译） */
export type ExtrasSkipReason =
  | 'too-long'
  | 'single-too-large'
  | 'total-too-large'
  | 'too-many-entries'
  | 'ratio-too-high';

/** `manifest.extrasSkipped` 的条目（`reason` 收窄成本分区的原因码） */
export interface ExtrasSkipped extends ManifestExtrasSkipped {
  reason: ExtrasSkipReason;
}

/**
 * 包内链接结构载体的**包内相对路径**：`meta/extras/symlinks.json`（见 `PACKAGE_META_PREFIX`）。
 *
 * 为什么不落在 `extras/<name>`（S3 实测撞名）：extras 的包内相对路径与 home 相对路径是 1:1 的，
 * 用户 home 里真有一个顶层 `symlinks.json` 时，载体与它就会撞成同名 zip 条目。`meta/` 不在任何
 * 分区前缀下，于是「载体」与「用户内容」按构造不可能同名，且载体仍进 checksums 受校验。
 */
export const EXTRAS_LINKS_REL = 'symlinks.json';
/** 包内排除清单的包内相对路径（`meta/extras/excluded.json`） */
export const EXTRAS_EXCLUDED_REL = 'excluded.json';
/**
 * 包内元数据的固定相对路径表（**按路径识别，不按 basename**）。
 *
 * 判据是「`meta/extras/<name>` 这**一条固定路径**」，而顶层用户文件 `symlinks.json` 是普通单元
 * —— 若按 basename 识别，用户那个文件会被当成载体悄悄吞掉（计划 §3b）。
 */
export const EXTRAS_META_PATHS: readonly string[] = [EXTRAS_LINKS_REL, EXTRAS_EXCLUDED_REL];

/* ---------------- 自带 walker（lstat 即停） ---------------- */

/** 目录项（只关心三种；其余（设备/FIFO）按不可读处理） */
export interface ExtrasDirEntry {
  name: string;
  kind: 'file' | 'dir' | 'link';
}

/**
 * 遍历 IO 端口（计划 B1「ExtrasIoPort 冻结」）。
 *
 * 只读两件事：列目录、读链接目标。**写盘不在这里** —— 写走 `ctx.fs.writeFile(relPath)`（计划
 * RT18-3：自造绝对路径写端口会绕过 `src/index.ts` 的家目录围栏与原子写）。测试注入内存实现即可
 * 覆盖 junction / 断链 / 不可读三种分支，无需在磁盘上造真实 junction。
 */
export interface ExtrasIoPort {
  /** 列一个**绝对**目录；不存在 / 读不到即抛（由 walker 转成 unreadableDirs） */
  readdir(absPath: string): Promise<ExtrasDirEntry[]>;
  /** 读链接目标（绝对路径；失败即抛） */
  readlink(absPath: string): Promise<string>;
}

/** 生产实现：node:fs/promises（与 `utils/recursive-walk.ts` 同一条「绝对路径 + 真文件系统」路线） */
export const NODE_EXTRAS_IO: ExtrasIoPort = {
  async readdir(absPath: string): Promise<ExtrasDirEntry[]> {
    const dirents = await readdir(absPath, { withFileTypes: true });
    return dirents.map((d) => ({
      name: d.name,
      kind: d.isSymbolicLink() ? 'link' : (d.isDirectory() ? 'dir' : 'file'),
    }));
  },
  async readlink(absPath: string): Promise<string> {
    return readlink(absPath);
  },
};

/** 一条被跳过的链接（结构载体的一行） */
export interface ExtrasLink {
  /** home 相对路径（链接本身） */
  path: string;
  /** 链接目标（`readlink` 原样；读不到时为空串 + 记进 unreadableDirs） */
  target: string;
}

/** walker 产出 */
export interface ExtrasWalkResult {
  /** home 相对、`/` 分隔、已排序的普通文件路径 */
  paths: string[];
  /** 跳过的链接（带 target）：只进包内载体 `meta/extras/symlinks.json`，内容绝不复制 */
  links: ExtrasLink[];
  /** 运行时依赖目录（`node_modules`）—— 整棵跳过并在报告里可见 */
  skippedDepDirs: SkippedDepDir[];
  /** 读不到的目录（**读不到 ≠ 没有**：必须可见，绝不静默当空） */
  unreadableDirs: string[];
}

/** 深度上限（与 `utils/recursive-walk.ts` 同量级；防病态深树把导出拖死） */
const MAX_WALK_DEPTH = 64;

/**
 * 遍历 home，**遇到链接即停**。
 *
 * 与 `utils/recursive-walk.ts` 的三条差异（每一条都是本分区的语义要求）：
 *  1) 链接不跟随：`link` 只记 `{path, target}`，**不读它的内容**（RT18-2：`zz-junction-link`
 *     曾被复制成真实目录，然后先撞条目上限）；
 *  2) 顶层先按「未归属」筛一遍：其它分区的静态根（`sessions/`、`skills/`…）**整棵不进 walker**，
 *     于是 `followedLinks` 这类计数天然精确到本分区（旧实现是 home 全量遍历后的上界）；
 *  3) `node_modules` 仍在任意深度整棵跳过（可重建，不属于用户配置），但记进 `skippedDepDirs`。
 */
export async function walkExtrasTree(
  homeDir: string,
  io: ExtrasIoPort = NODE_EXTRAS_IO,
): Promise<ExtrasWalkResult> {
  const paths: string[] = [];
  const links: ExtrasLink[] = [];
  const skippedDepDirs: SkippedDepDir[] = [];
  const unreadableDirs: string[] = [];

  const walk = async (rel: string, depth: number): Promise<void> => {
    if (depth > MAX_WALK_DEPTH) {
      unreadableDirs.push(rel);
      return;
    }
    const abs = rel === '' ? homeDir : path.join(homeDir, rel);
    let entries: ExtrasDirEntry[];
    try {
      entries = await io.readdir(abs);
    } catch {
      unreadableDirs.push(rel);
      return;
    }
    for (const entry of entries) {
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const top = topSegment(childRel);
      // 顶层就筛掉：别的分区归属（含 profiles）、包内元数据名、结构性噪声目录
      if (!isExtrasEligibleTopLevel(top)) continue;
      if (EXTRA_DEP_DIR_NAMES.includes(entry.name)) {
        skippedDepDirs.push({ path: childRel, files: null });
        continue;
      }
      if (entry.kind === 'link') {
        let target = '';
        try {
          target = await io.readlink(path.join(homeDir, childRel));
        } catch {
          // 读不到目标：仍然记一条（「这里有个链接，内容没带走」必须可见）
          unreadableDirs.push(childRel);
        }
        links.push({ path: childRel, target });
        continue;
      }
      if (entry.kind === 'file') {
        paths.push(childRel);
        continue;
      }
      await walk(childRel, depth + 1);
    }
  };

  await walk('', 0);
  paths.sort();
  links.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { paths, links, skippedDepDirs, unreadableDirs };
}

/** 运行时依赖目录名（与 `utils/recursive-walk.ts` 的 `EXCLUDED_DEP_DIR_NAMES` 同义，
 * 但本模块**只依赖值、不依赖它的遍历实现**；两处必须同时改，由 extras.test.ts 断言对齐） */
const EXTRA_DEP_DIR_NAMES: readonly string[] = ['node_modules'];

/* ---------------- adapter ---------------- */

/** 收集内核的产出（export / preview 共用，绝不两份逻辑） */
interface ExtrasCollected {
  entries: FileEntry[];
  sizes: { relativePath: string; sizeBytes: number }[];
  totalBytes: number;
  warnings: string[];
  skipped: ExtrasSkipped[];
  metaFiles: { relativePath: string; data: Uint8Array }[];
  statTimes: Map<string, number>;
}

export class ExtrasAdapter extends FileCollectionAdapter {
  readonly id = 'extras' as const;
  // 元数据唯一来源 = 注册表（与 pluginFiles / skills 同一口径：不在 adapter 里另写一份）
  readonly displayName = sectionMeta('extras').displayName;
  readonly defaultIncluded = sectionMeta('extras').defaultIncluded;
  readonly portability = sectionMeta('extras').portability;
  /** home 根：extras 的成员本身就是 home 相对路径 */
  readonly baseDir = '';

  /**
   * 遍历端口。生产用 node:fs（`NODE_EXTRAS_IO`），测试注入内存实现 —— 这条缝让
   * 「junction 不被跟随」「链接目标读不到」可以在不碰真实磁盘的前提下被断言。
   */
  /** 遍历端口（构造注入；缺省 = 生产实现 `NODE_EXTRAS_IO`） */
  private readonly io: ExtrasIoPort;

  constructor(io: ExtrasIoPort = NODE_EXTRAS_IO) {
    super();
    this.io = io;
  }

  /**
   * 只枚举「未归属的顶层条目」下的文件：**先筛顶层、再造子树**。
   *
   * 覆写理由：基类缺省会对 `baseDir`（这里是 home 根）整目录递归，而 `utils/recursive-walk.ts`
   * **会跟随 junction / 符号链接** —— 对本分区是错的（§3o RT18-2）。这里换成本分区自带的
   * `lstat` 即停 walker：链接只进 `links`（→ `meta/extras/symlinks.json`），内容一个字节都不带走。
   * 于是 `followedLinks` 恒为 0 且**精确**（不再是从 home 全量遍历里借来的上界）。
   */
  protected override async listRelPaths(_ctx: HostContext): Promise<RecursiveListing> {
    const walk = await walkExtrasTree(this.homeOf(_ctx), this.io);
    const skippedLinks: SkippedLink[] = walk.links.map((link) => ({
      path: link.path,
      reason: 'link',
      target: link.target,
    }));
    return {
      paths: walk.paths.filter(isExtrasMemberRel),
      skippedLinks: skippedLinks.filter((link) => isExtrasMemberRel(link.path)),
      skippedDepDirs: walk.skippedDepDirs.filter((dir) => isExtrasMemberRel(dir.path)),
      // 本分区**从不跟随链接**（这是语义要求，不是上界）：恒 0
      followedLinks: 0,
      unreadableDirs: walk.unreadableDirs.filter((dir) => isExtrasMemberRel(dir) || dir === ''),
    };
  }

  /** homeDir 取值（`HostContext.homeDir` 是绝对路径；缺省回落到空串，让 walker 自然读不到） */
  private homeOf(ctx: HostContext): string {
    return ctx.homeDir;
  }

  /**
   * 导出：预算复核 + 包内元数据注入，其余（单元分组、includeItems、字节原样、哈希）与基类同口径。
   *
   * 为什么整段覆写而不是改基类：预算是**本分区独有**的（单文件 100 MiB / 累计 500 MiB / 条目 10k），
   * 基类的 256 MiB 单分区闸门对既有分区仍在生效（一行不碰）；把两套阈值塞进基类会让
   * skills/sessions 的既有行为随之漂移。
   */
  override async export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<FilesSection>> {
    const collected = await this.collectExtras(ctx, options, 'content');
    return {
      sectionId: this.id,
      data: { version: 1, files: collected.entries },
      counts: { files: collected.entries.length },
      warnings: collected.warnings,
      metaFiles: collected.metaFiles,
      ...(collected.skipped.length > 0 ? { extrasSkipped: collected.skipped } : {}),
    };
  }

  /** 只读预览：与 `export()` **共用同一个内核**（`collectExtras`），只换读取模式 */
  override async preview(ctx: HostContext, options: ExportOptions): Promise<SectionPreview<FilesSection>> {
    const collected = await this.collectExtras(ctx, options, 'size');
    return {
      section: {
        sectionId: this.id,
        data: { version: 1, files: collected.entries },
        counts: { files: collected.entries.length },
        warnings: collected.warnings,
        metaFiles: collected.metaFiles,
        ...(collected.skipped.length > 0 ? { extrasSkipped: collected.skipped } : {}),
      },
      sizeBytes: collected.totalBytes,
      items: this.markConfirm(unitsFromEntries(this.id, collected.sizes, (rel) => this.unitIdOf(rel))),
      ...(collected.statTimes.size > 0 ? { statTimes: collected.statTimes } : {}),
    };
  }

  /**
   * 收集内核：枚举 → 单元分组 → 预算复核（长路径 / 单文件 / 单元累计 / 条目数）→ 读内容。
   *
   * 顺序是刻意的：**先 stat、再读**。单文件上限 100 MiB 若在读完 2 GB 之后才判，内存已经付过账；
   * 这里先用 `statSize` 量体积，超限的条目根本不会被 `readFile`。
   */
  private async collectExtras(
    ctx: HostContext,
    options: ExportOptions,
    mode: 'content' | 'size',
  ): Promise<ExtrasCollected> {
    const entries: FileEntry[] = [];
    const sizes: { relativePath: string; sizeBytes: number }[] = [];
    const warnings: string[] = [];
    const skipped: ExtrasSkipped[] = [];
    const statTimes = new Map<string, number>();

    let listing: RecursiveListing = { paths: [], skippedLinks: [], skippedDepDirs: [], followedLinks: 0, unreadableDirs: [] };
    try {
      listing = await this.listRelPaths(ctx);
    } catch {
      // 目录不存在视为空（与基类同一条容错口径）
    }
    const allow = options.includeItems?.[this.id];

    // ① 单元分组（零 I/O：只看路径）
    const unitOrder: string[] = [];
    const unitEntries = new Map<string, { rel: string; relPath: string }[]>();
    const considered: string[] = [];
    for (const rel of listing.paths) {
      const relPath = this.relPathOf(rel);
      const unitId = this.unitIdOf(relPath);
      if (!unitAllowed(allow, `${this.id}:${unitId}`)) continue;
      let members = unitEntries.get(unitId);
      if (members === undefined) {
        members = [];
        unitEntries.set(unitId, members);
        unitOrder.push(unitId);
      }
      members.push({ rel, relPath });
      considered.push(rel);
    }

    // ② 预算复核 + 读取
    const homeChars = this.homeOf(ctx).length;
    let usedBytes = 0;
    let usedEntries = 0;
    const kept = new Map<string, { entry: FileEntry; sizeBytes: number }>();
    for (const unitId of unitOrder) {
      const members = unitEntries.get(unitId) ?? [];
      const unitKept: { rel: string; entry: FileEntry; sizeBytes: number }[] = [];
      /** 本单元内已单独记过跳过原因的成员（长路径 / 单文件超限），单元整体剔除时不再重复记 */
      const noted = new Set<string>();
      /** 已量过的体积（单元被整块剔除时，跳过项仍要带真实 bytes，而不是 0） */
      const measured = new Map<string, number>();
      let unitBytes = 0;
      let unitSkipped: ExtrasSkipReason | null = null;
      for (const member of members) {
        // 长路径（计划 §3o RT18-5）：`homeDir.length + 1 + rel.length` 超 Win32 MAX_PATH 判 too-long
        if (homeChars + 1 + member.relPath.length > EXTRAS_MAX_HOME_PATH_CHARS) {
          skipped.push({ path: member.relPath, bytes: 0, reason: 'too-long' });
          noted.add(member.rel);
          continue;
        }
        const size = await this.sizeOf(ctx, member.rel, mode, statTimes);
        measured.set(member.rel, size);
        if (size > EXTRAS_BUDGET.maxSingleBytes) {
          skipped.push({ path: member.relPath, bytes: size, reason: 'single-too-large' });
          noted.add(member.rel);
          continue;
        }
        if (usedEntries + unitKept.length + 1 > EXTRAS_BUDGET.maxEntries) {
          unitSkipped = 'too-many-entries';
          break;
        }
        if (usedBytes + unitBytes + size > EXTRAS_BUDGET.maxTotalBytes) {
          unitSkipped = 'total-too-large';
          break;
        }
        const read = await this.readMember(ctx, member.rel, mode, statTimes);
        unitBytes += read.sizeBytes;
        const identity = mode === 'content' ? this.comparableContent(member.relPath, read.data) : read.data;
        unitKept.push({
          rel: member.rel,
          sizeBytes: read.sizeBytes,
          entry: {
            relativePath: member.relPath,
            data: identity,
            contentHash: mode === 'content'
              ? (identity === read.data ? read.contentHash : sha256Hex(identity))
              : read.contentHash,
          },
        });
      }
      if (unitSkipped !== null) {
        // 单元原子：放不下就整块不进包（与基类字节闸门同口径）。
        // 注意**整单元**都要记进跳过清单 —— 只记「后面没读到的」会让已读进 unitKept 的成员凭空消失。
        for (const member of members) {
          if (noted.has(member.rel)) continue;
          skipped.push({ path: member.relPath, bytes: measured.get(member.rel) ?? 0, reason: unitSkipped });
        }
        continue;
      }
      usedBytes += unitBytes;
      usedEntries += unitKept.length;
      for (const k of unitKept) kept.set(k.rel, { entry: k.entry, sizeBytes: k.sizeBytes });
    }

    // ③ 按枚举顺序落盘（未触发预算时与基类顺序逐项一致）
    for (const rel of considered) {
      const row = kept.get(rel);
      if (row === undefined) continue;
      entries.push(row.entry);
      sizes.push({ relativePath: row.entry.relativePath, sizeBytes: row.sizeBytes });
    }

    // ④ 包内元数据：链接结构载体 + 排除清单（**不进 files、不产单元**，计划 §3b）
    const metaFiles = this.metaEntries(listing, skipped);
    if (entries.length === 0) warnings.push(msgOf(ctx)('adapter.dirEmpty', { type: this.displayName }));
    if (skipped.length > 0) {
      // 绝不静默：超限项必须在导出报告里可见（界面另有「超限 K」计数）
      warnings.push(msgOf(ctx)('adapter.fileSectionByteLimit', {
        type: this.displayName,
        limit: formatLimit(),
        kept: `${usedBytes} B`,
        count: String(skipped.length),
        detail: skipped.slice(0, 5).map((s) => `${s.path} (${s.reason})`).join(', ')
          + (skipped.length > 5 ? ` (+ ${skipped.length - 5})` : ''),
      }));
    }
    warnings.push(...linkWarnings(msgOf(ctx), this.displayName, listing));
    return { entries, sizes, totalBytes: usedBytes, warnings, skipped, metaFiles, statTimes };
  }

  /** 体积（`size` 模式走 stat；`content` 模式也先 stat，避免为大文件白白读盘） */
  private async sizeOf(
    ctx: HostContext,
    rel: string,
    mode: 'content' | 'size',
    statTimes: Map<string, number>,
  ): Promise<number> {
    if (mode === 'size' && ctx.fs.statInfo !== undefined) {
      const info = await ctx.fs.statInfo(rel);
      if (info !== null) {
        statTimes.set(rel, info.mtimeMs);
        return info.size;
      }
    }
    const size = (await ctx.fs.statSize?.(rel)) ?? null;
    if (size !== null) return size;
    // 门面没有 statSize（旧宿主）：只能读一次拿长度。这里**不读内容再读一遍** ——
    // 调用方会跟着 `readMember` 再读一次，代价是旧宿主的双读，换来「大文件不进内存」。
    return (await ctx.fs.readFile(rel)).byteLength;
  }

  /**
   * 包内元数据条目（固定相对路径 `symlinks.json` / `excluded.json`）。
   *
   * **不进 `ExportSection.files`**：`files` 的名字就是用户文件的名字，若载体也落在 `extras/` 下，
   * 顶层用户文件 `symlinks.json` 就会与它撞成同名 zip 条目（计划 §3b「同名用户文件不被遮蔽」）。
   * 它们走 `metaFiles`，由 exporter 组装成 zip 根的 `meta/extras/<name>`，不产单元、也不进导入计划。
   */
  private metaEntries(listing: RecursiveListing, skipped: ExtrasSkipped[]): { relativePath: string; data: Uint8Array }[] {
    const links = {
      schemaVersion: 1,
      links: listing.skippedLinks
        .filter((link) => link.reason === 'link')
        .map((link) => ({ path: link.path, target: link.target ?? '' })),
    };
    const excluded = {
      schemaVersion: 1,
      skipped: skipped.map((s) => ({ path: s.path, bytes: s.bytes, reason: s.reason })),
    };
    const out: { relativePath: string; data: Uint8Array }[] = [];
    for (const [relPath, payload] of [
      [EXTRAS_LINKS_REL, links],
      [EXTRAS_EXCLUDED_REL, excluded],
    ] as const) {
      out.push({ relativePath: relPath, data: new TextEncoder().encode(JSON.stringify(payload, null, 2)) });
    }
    return out;
  }

  /** 单元清单：给超大单元挂可判定标记（RT16-6）；元数据不在 `files` 里，天然不成单元 */
  override listUnits(section: ExportSection<FilesSection>): ExportUnit[] {
    const files = section.data.files ?? [];
    return this.markConfirm(unitsFromEntries(
      this.id,
      files.map((f) => ({ relativePath: f.relativePath, sizeBytes: f.data.byteLength })),
      (rel) => this.unitIdOf(rel),
    ));
  }

  /** 超大单元标记（> 200 文件 或 > 50 MiB）：S8/S9 据此决定是否弹确认，本层不弹窗 */
  private markConfirm(units: ExportUnit[]): ExportUnit[] {
    return units.map((unit) => {
      const files = unit.fileCount ?? 0;
      if (files <= EXTRAS_UNIT_CONFIRM.maxFiles && unit.sizeBytes <= EXTRAS_UNIT_CONFIRM.maxBytes) return unit;
      return { ...unit, needsConfirm: { fileCount: files, sizeBytes: unit.sizeBytes } };
    });
  }

  /**
   * 导入侧同一道围栏（S13）。
   *
   * 包内元数据（`symlinks.json` / `excluded.json`）**根本不在 `FilesSection.files` 里**（导出侧走
   * `metaFiles`），所以这里不需要按名字剔除 —— 也不能剔除：顶层用户文件 `symlinks.json` 是普通单元，
   * 按 basename 过滤会把它一起吞掉（计划 §3b）。
   */
  override async analyzeImport(data: FilesSection, ctx: ImportContext): Promise<PlanItem[]> {
    const items = await super.analyzeImport(data, ctx);
    const byId = new Map(items.map((item) => [item.id, item]));
    const out: PlanItem[] = [];
    for (const file of data.files) {
      const item = byId.get(`${this.id}:${file.relativePath}`);
      if (item === undefined) continue;
      const rule = pathRuleViolations(file.relativePath)[0];
      if (rule === undefined) {
        out.push(item);
        continue;
      }
      out.push({
        ...item,
        kind: 'Error',
        severity: 'error',
        target: undefined,
        description: ctx.msg('adapter.extrasUnsafePath', { path: file.relativePath, rule }),
      });
    }
    return out;
  }

  /** 纵深防御：即便调用方绕开计划直接执行某项，也不写命中严格规则的路径 */
  override async applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    const ref = item.target?.ref;
    const rule = ref === undefined ? 'empty' : pathRuleViolations(ref)[0];
    if (rule !== undefined) {
      return { ok: false, message: ctx.msg('adapter.extrasUnsafePath', { path: ref ?? '', rule }) };
    }
    return super.applyItem(item, ctx);
  }
}

/** 预算的人类可读上限（告警行里用；纯数值格式化） */
function formatLimit(): string {
  const mib = EXTRAS_BUDGET.maxTotalBytes / (1024 * 1024);
  return `${mib} MiB`;
}

/** 单元 id 的缺省实现（导出给测试与 S4 复用；与基类 `defaultUnitId` 同一函数） */
export function extrasUnitId(rel: string): string {
  return defaultUnitId(rel);
}
