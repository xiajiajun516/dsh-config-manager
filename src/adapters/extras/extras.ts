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
import {
  extrasRiskReason, isReservedInternalRel, isSensitiveHomeRel, normalizePath, normalizePathCollapsed, pathRuleViolations,
} from '../../utils/paths.ts';
import { DEFAULT_ZIP_SAFETY_LIMITS } from '../../utils/zip.ts';
import { linkWarnings } from '../link-report.ts';
import type { RecursiveListing, SkippedDepDir, SkippedLink } from '../../utils/recursive-walk.ts';
import type {
  ApplyResult, HostContext, ImportContext, PlanItem, SectionPreview, ExportOptions, ExportSection, ExportUnit,
} from '../../core/types.ts';
import type { FileEntry, FilesSection, ManifestExtrasSkipped } from '../../schema/types.ts';
import { sha256Hex } from '../../utils/hashing.ts';
import { mapLimit } from '../../utils/map-limit.ts';
import { msgOf } from '../../core/messages.ts';
import { engineMsg } from '../../core/messages-core.ts';
import { isBootCriticalRel, isRawRestartRel } from '../../core/boot-paths.ts';
import { isSensitiveFileName } from '../../core/backup-plan.ts';
import { noteCreatedDirs } from '../../core/rollback.ts';
import { sectionMeta } from '../../schema/section-registry.ts';
import { claimedDshHomeTopLevels } from '../../core/plugin-data-registry.ts';
import { isExtrasEligibleTopLevel } from '../../schema/coverage-map.ts';
import { FileCollectionAdapter, writeImportFile } from '../files/file-collection.ts';
import { defaultUnitId, unitAllowed, unitsFromEntries } from '../units.ts';

/** 路径的顶层段（POSIX 分隔；空 = 根本身） */
function topSegment(rel: string): string {
  const idx = rel.indexOf('/');
  return idx < 0 ? rel : rel.slice(0, idx);
}

/**
 * 这条 home 相对路径是否允许作为 extras 成员。
 *
 * 两件事：顶层条目未被别的分区认领（含 `profiles/`）、**通过严格路径规则**
 * （S13：Windows 保留名/尾点尾空格/ADS/8.3/超长 —— 只对这个分区生效，既有分区逐字节不变）。
 * 大小写折叠交给平台语义：登记表里的名字都是 DSH 自己创建的小写形态，原样比较即可。
 *
 * 敏感文件（凭据 / 私钥）**不在这里判** —— 见 `isExtrasSensitiveRel`。分开判的理由：这一层是
 * 「能不能进包」的形态判据，那一层要产出**可见的跳过条目**（`reason:'sensitive'`），而
 * `listRelPaths()` 的返回形状没有地方挂原因（计划 §3b「跳过项必须可见」）。
 */
export function isExtrasMemberRel(rel: string): boolean {
  const top = topSegment(rel);
  if (!isExtrasEligibleTopLevel(top)) return false;
  return pathRuleViolations(rel).length === 0;
}

/**
 * 这条 home 相对路径是否「允许搬、但内容绝不该离开源机」：凭据形态（`isSensitiveHomeRel`：
 * `.env*` / `credentials*` / `secrets.*` / `auth.json` / `vault/`）+ 私钥证书形态
 * （`isSensitiveFileName`：`*.pem`/`*.key`/`id_rsa`/`keystore` 一类，**任意层级**）。
 *
 * 为什么两个判据都要：前者只认顶层凭据文件名，管不到 `notes/id.pem` 这种嵌套私钥；后者是写侧
 * 的唯一判据（`core/backup-plan.ts`），收集侧不跟它对齐就会「源机私钥进包、目标机拒写」——
 * 那是最坏的组合：泄漏了、也没搬成，且清单上看不见。
 */
export function isExtrasSensitiveRel(rel: string): boolean {
  const top = topSegment(rel);
  if (!isExtrasEligibleTopLevel(top)) return false;
  if (pathRuleViolations(rel).length > 0) return false;
  return isSensitiveHomeRel(rel) || isSensitiveFileName(rel);
}

/* ---------------- 预算与阈值（唯一来源：读侧默认值） ---------------- */

/**
 * 本分区的预算 = **读侧默认值**（计划 §3h / §5「预算唯一来源」）。
 *
 * 不做成可配置：导出侧上限一旦比读侧宽，就会出现「导出成功却导不回」——那正是 t36 在条目数上
 * 已经堵掉的缺口。要放宽必须先改读侧默认值（`DEFAULT_ZIP_SAFETY_LIMITS`），而不是在这里飘一个数。
 *
 * 2026-11 整包上限抬到 2 GiB（BUNDLE_ZIP_LIMITS）后这里**刻意不变**：extras 是第三方插件数据，
 * 既不受本插件控制、也不是用户点「备份」时的主要体积来源；跟着放大只会让「随手导出到一半失败」
 * 的概率变高。它按默认 100 MiB/文件、500 MiB/总分区的保守预算继续走 DEFAULT（判据 →
 * docs/evidence/sessions-import-export.md「整包上限 256 MiB → 2 GiB」）。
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
  | 'ratio-too-high'
  /**
   * 凭据形态 / 私钥 / 证书（`isSensitiveFileName` + `isSensitiveHomeRel` 命中）。
   *
   * 与预算类原因的区别：这一类**连 stat 都不做**（不摸 mtime、不量体积），所以清单里的 `bytes`
   * 恒为 0 —— 0 在这里表示「没有量过」，不是「文件是空的」。判据来自 S11 的 EX-10：
   * `notes/id.pem` 这类**嵌套**私钥不会被顶层排除规则挡住，必须由本分区自己拦。
   */
  | 'sensitive';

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

/** 目录层内并发（Windows 上 16 路足以打满 readdir，再高收益递减且会撞句柄上限） */
const EXTRAS_WALK_CONCURRENCY = 16;

/** 体积测量并发：`stat` 是最贵的一步（本机实测 20k 次串行 2.36 s → 24 路 0.84 s） */
const EXTRAS_STAT_CONCURRENCY = 24;

/** 内容读取并发：比 stat 低一档，避免几万文件同时进内存/占句柄 */
const EXTRAS_READ_CONCURRENCY = 8;

/**
 * 预览记忆 TTL（只读预览，真实落盘以 `export()` 为准；见 `preview()` 注释）。
 *
 * 从 3 s 提到 30 s 的原因：一次预览要遍历整个 home（本机 56,863 个文件、约 1.7–2.9 s），
 * 而用户在界面上「切页 / 关掉再打开 / 改别的分区勾选再看」的间隔普遍超过 3 s —— 记忆等于没生效，
 * 每次回来看附加文件都要重新走一遍遍历。30 s 覆盖的是一次连续操作的全部停留时间，
 * 又短到「用户改了磁盘上的东西再回来」时不会看到明显陈旧值（且 `export()` 永远现算并清空记忆，
 * 真实导出前的体积判定绝不会命中这份记忆）。
 */
const EXTRAS_PREVIEW_MEMO_MS = 30_000;

/** 只读预览里每个成员的载荷（与 `size` 模式同口径：不读内容 ⇒ 空载荷） */
const EMPTY_BYTES = new Uint8Array(0);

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

  /**
   * 按**层**推进（BFS），每层内部有界并发。
   *
   * 串行递归在 macOS/Linux 上还能忍，在 Windows 上不行：实测本机 home 树 56,863 个文件，
   * 串行 `readdir` 递归要 904 ms；而「选择要导出的内容」每次打开都会跑一遍预览。
   * 层内并发只改变**顺序**，不改变集合：`paths` 在出口处排序，因此产物逐字节等价。
   */
  const collectLevel = async (queue: readonly { rel: string; depth: number }[]): Promise<{ rel: string; depth: number }[]> => {
    const nextLevel: { rel: string; depth: number }[] = [];
    await mapLimit(queue, EXTRAS_WALK_CONCURRENCY, async (job) => {
      if (job.depth > MAX_WALK_DEPTH) {
        unreadableDirs.push(job.rel);
        return;
      }
      const abs = job.rel === '' ? homeDir : path.join(homeDir, job.rel);
      let entries: ExtrasDirEntry[];
      try {
        entries = await io.readdir(abs);
      } catch {
        unreadableDirs.push(job.rel);
        return;
      }
      for (const entry of entries) {
        const childRel = job.rel === '' ? entry.name : `${job.rel}/${entry.name}`;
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
        nextLevel.push({ rel: childRel, depth: job.depth + 1 });
      }
    });
    return nextLevel;
  };

  let level: { rel: string; depth: number }[] = [{ rel: '', depth: 0 }];
  while (level.length > 0) level = await collectLevel(level);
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
  // 旁路只交给「读整份字节做身份投影」的分区自己决定：extras 的收集要 comparableContent(data)
  // 再算 contentHash，拿不到内存字节就只能猜 —— 因此**刻意不接管**，继续走自己的 DEFAULT 预算。
  override readonly supportsExternalEntries: boolean = false;

  /**
   * 遍历端口。生产用 node:fs（`NODE_EXTRAS_IO`），测试注入内存实现 —— 这条缝让
   * 「junction 不被跟随」「链接目标读不到」可以在不碰真实磁盘的前提下被断言。
   */
  /** 遍历端口（构造注入；缺省 = 生产实现 `NODE_EXTRAS_IO`） */
  private readonly io: ExtrasIoPort;

  /** 已被 pluginData 认领的 DSH home 顶层段（A 方案）：extras 不重复收录，但必须留痕 */
  private readonly claimedTopLevel: readonly string[] | ((ctx: HostContext) => readonly string[]);

  constructor(
    io: ExtrasIoPort = NODE_EXTRAS_IO,
    options: { claimedTopLevel?: readonly string[] | ((ctx: HostContext) => readonly string[]) } = {},
  ) {
    super();
    this.io = io;
    this.claimedTopLevel = options.claimedTopLevel ?? claimedDshHomeTopLevels();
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
   * 基类的 2 GiB 单分区闸门（BUNDLE_MAX_BYTES）对既有分区仍在生效（一行不碰）；把两套阈值塞进基类会让
   * skills/sessions 的既有行为随之漂移。
   */
  override async export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<FilesSection>> {
    // 导出前必须清掉预览记忆：预算与清单以本次现算为准，绝不拿旧体积决定包内容
    this.previewMemo = null;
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

  /** 只读预览的短 TTL 记忆（见 `preview()` 的注释）。键 = homeDir + includeItems 指纹。 */
  private previewMemo: { key: string; at: number; value: SectionPreview<FilesSection> } | null = null;

  /** 清空预览记忆（测试用；`export()` 也会自己清） */
  clearPreviewMemo(): void {
    this.previewMemo = null;
  }

  /**
   * 只读预览：与 `export()` **共用同一个内核**（`collectExtras`），只换读取模式。
   *
   * 为什么要短 TTL 记忆（默认 3 s）：选择器每次打开都会对**每个分区**调一次 `preview()`，
   * 而本分区要遍历整个 home（本机 56,863 个文件）。并行化后一次约 1.7 s，但用户「关掉再打开」
   * 通常只隔一两秒，重复付同样的代价没有意义。三条边界：
   *  1) 只记忆 `preview()`，`export()` 永远现算并**主动清空**记忆（导出前必有刷新，不会拿旧体积下预算）；
   *  2) 键含 `includeItems` 指纹：勾选面变了就是另一份结果，不会把窄集合的结果复用给宽集合；
   *  3) TTL 极短且不带磁盘监视：预览本来就只用于「看看会带什么」，真实落盘以 `export()` 为准。
   */
  override async preview(ctx: HostContext, options: ExportOptions): Promise<SectionPreview<FilesSection>> {
    const key = `${ctx.homeDir}\u0000${JSON.stringify(options.includeItems?.[this.id] ?? null)}`;
    const now = Date.now();
    const memo = this.previewMemo;
    if (memo !== null && memo.key === key && now - memo.at <= EXTRAS_PREVIEW_MEMO_MS) {
      return memo.value;
    }
    const collected = await this.collectExtras(ctx, options, 'size');
    const value: SectionPreview<FilesSection> = {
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
    this.previewMemo = { key, at: now, value };
    return value;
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
    // 认领集可以按本机现算：`$DSH_HOME` 落在系统家目录里时，petty 顶层名与 `.dsh/xxx` 是同一块数据，
    // 必须一并让位（审计 AU-4）；静态数组形态保留给不关心 ctx 的场景与旧调用点。
    const claimedTopLevel = typeof this.claimedTopLevel === 'function'
      ? this.claimedTopLevel(ctx)
      : this.claimedTopLevel;

    // ① 单元分组（零 I/O：只看路径）
    const unitOrder: string[] = [];
    const unitEntries = new Map<string, { rel: string; relPath: string }[]>();
    const considered: string[] = [];
    const yielded = new Set<string>();
    for (const rel of listing.paths) {
      const relPath = this.relPathOf(rel);
      // A 方案：dshHome 侧的条目由 pluginData 认领（storages / bot / plugin-data/…）——
      // 这里逐条让位并记名，绝不让「谁都不收」变成静默空洞。
      const top = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : rel;
      if (claimedTopLevel.includes(top)) {
        yielded.add(top);
        continue;
      }
      // 敏感文件（凭据 / 私钥 / 证书）：**不进单元、不读、不 stat**，但必须可见 —— 记一条
      // `reason:'sensitive'` 的跳过项（S11 EX-10：`notes/id.pem` 这类嵌套私钥曾静默进包）。
      if (isExtrasSensitiveRel(rel)) {
        skipped.push({ path: relPath, bytes: 0, reason: 'sensitive' });
        continue;
      }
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

    if (yielded.size > 0) {
      const names = [...yielded].sort();
      warnings.push(engineMsg('adapter.extrasYielded', {
        count: String(names.length),
        sample: names.slice(0, 5).join(', '),
      }));
      // AU-5：聚合告警只说「有 N 个被认领」，用户看不到具体是谁认领的、也不确定对方这次
      // 到底导没导。所以逐条补一句（最多 10 条）：
      //  · 认领者本次也参与导出 → extrasYieldedUnclaimed（认领即归属，不重复收）
      //  · 认领者本次没参与导出 → extrasClaimedUnavailable（更严重：这块数据这次谁都没导）
      // 当前只有 pluginData 会认领 dshHome 侧顶层名（claimedDshHomeTopLevels 的来源就是它的
      // 内置/声明/保留区），所以这里的 section 恒为 pluginData —— 不猜别的分区。
      const pluginDataExported = options.includeItems === undefined
        || options.includeItems.pluginData !== undefined;
      for (const name of names.slice(0, 10)) {
        warnings.push(engineMsg(pluginDataExported ? 'adapter.extrasYieldedUnclaimed' : 'adapter.extrasClaimedUnavailable', {
          path: name,
          section: 'pluginData',
        }));
      }
    }

    // ② 预算复核 + 读取
    //
    // 拆成三段，只为了把 I/O 并行起来 —— **判定顺序与预算账目一字未改**：
    //   A) 并行量体积（长路径先剔，不进 stat）；
    //   B) 串行走预算（纯算术，零 I/O）；
    //   C) 并行读留下来的成员（`size` 模式不读内容，体积已由 A 得到）。
    // 之所以敢并行 A：预算的每个判断只依赖 `size` 与**顺序**，与 I/O 完成顺序无关。
    const homeChars = this.homeOf(ctx).length;
    let usedBytes = 0;
    let usedEntries = 0;
    const kept = new Map<string, { entry: FileEntry; sizeBytes: number }>();

    /** A) 体积（并行）。`too-long` 在这一步判掉：超长路径连 stat 都不该做。 */
    const candidates: { rel: string; relPath: string; unitId: string }[] = [];
    for (const unitId of unitOrder) {
      for (const member of unitEntries.get(unitId) ?? []) {
        if (homeChars + 1 + member.relPath.length > EXTRAS_MAX_HOME_PATH_CHARS) {
          skipped.push({ path: member.relPath, bytes: 0, reason: 'too-long' });
          continue;
        }
        candidates.push({ rel: member.rel, relPath: member.relPath, unitId });
      }
    }
    const measured = new Map<string, number>();
    await mapLimit(candidates, EXTRAS_STAT_CONCURRENCY, async (candidate) => {
      measured.set(candidate.rel, await this.sizeOf(ctx, candidate.rel, mode, statTimes));
    });

    /** B) 预算（串行、按枚举顺序，账目与并行前逐一对应） */
    const pendingReads: { rel: string; relPath: string; sizeBytes: number }[] = [];
    for (const unitId of unitOrder) {
      const members = unitEntries.get(unitId) ?? [];
      let unitBytes = 0;
      let unitSkipped: ExtrasSkipReason | null = null;
      const unitKept: { rel: string; relPath: string; sizeBytes: number }[] = [];
      for (const member of members) {
        // 长路径已在 A 段记过跳过项，这里不再重复记
        if (!measured.has(member.rel)) continue;
        const size = measured.get(member.rel) as number;
        if (size > EXTRAS_BUDGET.maxSingleBytes) {
          skipped.push({ path: member.relPath, bytes: size, reason: 'single-too-large' });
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
        unitKept.push({ rel: member.rel, relPath: member.relPath, sizeBytes: size });
        unitBytes += size;
      }
      if (unitSkipped !== null) {
        // 单元原子：放不下就整块不进包（与基类字节闸门同口径）。
        // 注意**整单元**都要记进跳过清单 —— 只记「后面没读到的」会让已读进 unitKept 的成员凭空消失。
        for (const member of members) {
          if (!measured.has(member.rel)) continue;
          skipped.push({ path: member.relPath, bytes: measured.get(member.rel) as number, reason: unitSkipped });
        }
        continue;
      }
      usedBytes += unitBytes;
      usedEntries += unitKept.length;
      pendingReads.push(...unitKept);
    }

    /** C) 读取（并行）。`size` 模式不读内容：体积已量过，`contentHash` 按基类口径为空串。 */
    if (mode === 'content') {
      const read = new Map<string, { data: Uint8Array; sizeBytes: number; contentHash: string }>();
      await mapLimit(pendingReads, EXTRAS_READ_CONCURRENCY, async (item) => {
        read.set(item.rel, await this.readMember(ctx, item.rel, mode, statTimes));
      });
      for (const item of pendingReads) {
        const got = read.get(item.rel);
        if (got === undefined) continue;
        const identity = this.comparableContent(item.relPath, got.data);
        kept.set(item.rel, {
          sizeBytes: got.sizeBytes,
          entry: {
            relativePath: item.relPath,
            data: identity,
            contentHash: identity === got.data ? got.contentHash : sha256Hex(identity),
          },
        });
      }
    } else {
      for (const item of pendingReads) {
        kept.set(item.rel, {
          sizeBytes: item.sizeBytes,
          entry: { relativePath: item.relPath, data: EMPTY_BYTES, contentHash: '' },        });
      }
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
    // 两类跳过原因分开报：预算类是「带不下」，敏感类是「不许带」。混在一条消息里会让人以为
    // 私钥是因为体积才没进包，于是去调预算上限 —— 那是相反方向的补救。
    const budgetSkipped = skipped.filter((s) => s.reason !== 'sensitive');
    const sensitiveSkipped = skipped.filter((s) => s.reason === 'sensitive');
    if (budgetSkipped.length > 0) {
      // 绝不静默：超限项必须在导出报告里可见（界面另有「超限 K」计数）
      warnings.push(msgOf(ctx)('adapter.fileSectionByteLimit', {
        type: this.displayName,
        limit: formatLimit(),
        kept: `${usedBytes} B`,
        count: String(budgetSkipped.length),
        detail: budgetSkipped.slice(0, 5).map((s) => `${s.path} (${s.reason})`).join(', ')
          + (budgetSkipped.length > 5 ? ` (+ ${budgetSkipped.length - 5})` : ''),
      }));
    }
    if (sensitiveSkipped.length > 0) {
      warnings.push(msgOf(ctx)('adapter.sensitiveSkipped', {
        type: this.displayName,
        count: String(sensitiveSkipped.length),
        detail: sensitiveSkipped.slice(0, 5).map((s) => s.path).join(', ')
          + (sensitiveSkipped.length > 5 ? ` (+ ${sensitiveSkipped.length - 5})` : ''),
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
   * 导入侧同一道围栏（S13），并按计划 §3p.1 做**三分法**：
   *
   *  1) **结构上不可写** → `kind:'Error'`（永不写，也不占「需你决定」的名额）：
   *     路径规则命中（越界 / 非法名 / 超长 / ADS / 保留名）、内部 control-plane 前缀、
   *     敏感文件（凭据 / 密钥：任何决议都不该让它们原样落盘）、
   *     大小写撞名（`Foo.json` 与 `foo.json` 在大小写不敏感的目标机上写同一个目标）。
   *  2) **可写但危险** → `kind:'Conflict'` + `severity:'error'` + **不带** `conflict` 决议
   *     （= 缺省不写，须逐项确认后才写）：启动关键文件（`BOOT_CRITICAL_RELS`）、
   *     `.env*` / `.npmrc` / 私钥 / 可执行脚本 / `plugins/<name>/package.json`（含 `scripts`）。
   *  3) **普通条目** → 沿用基类结论（`Create` / `Skip`（内容一致）/ `Conflict`（内容不同））。
   *
   * 包内元数据（`meta/extras/symlinks.json` / `excluded.json`）**根本不在 `FilesSection.files` 里**
   * （导出侧走 `metaFiles`），所以这里不需要按名字剔除 —— 也不能剔除：顶层用户文件 `symlinks.json`
   * 是普通单元，按 basename 过滤会把它一起吞掉（计划 §3b）。这里只做纵深防御：万一归档把
   * `meta/extras/<name>` 塞进 files（旧包 / crafted 归档），按**固定路径**识别并拒绝，而不是按 basename。
   */
  override async analyzeImport(data: FilesSection, ctx: ImportContext): Promise<PlanItem[]> {
    const items = await super.analyzeImport(data, ctx);
    const byId = new Map(items.map((item) => [item.id, item]));
    const fileByRel = new Map(data.files.map((file) => [file.relativePath, file]));
    // 大小写折叠后的撞名分组：只有「两个以上条目落到同一目标」才算撞（Windows/macOS 缺省盘面）。
    const collisions = new Map<string, string[]>();
    for (const file of data.files) {
      const folded = file.relativePath.toLowerCase();
      const bucket = collisions.get(folded) ?? [];
      bucket.push(file.relativePath);
      collisions.set(folded, bucket);
    }

    const out: PlanItem[] = [];
    for (const file of data.files) {
      const rel = file.relativePath;
      // 纵深防御：包内载体路径永不成项、永不写回目标机（§3q）
      if (isExtrasCarrierRel(rel)) continue;
      const item = byId.get(`${this.id}:${rel}`);
      if (item === undefined) continue;

      const structural = structuralReason(rel, collisions.get(rel.toLowerCase()) ?? [rel]);
      if (structural !== undefined) {
        out.push({
          ...item,
          kind: 'Error',
          severity: 'error',
          target: undefined,
          description: structural,
        });
        continue;
      }

      // 敏感文件（凭据 / 私钥，`isSensitiveFileName` 为全仓唯一判据）：**永不写**，
      // 因此归第一类（Error）而不是「可写但危险」—— 后者会给界面一个「二次确认后可写」的
      // 入口，而写侧永远拒绝，就成了点不动的按钮。`.env` 同时命中「敏感」与「危险」两张表，
      // 这里按更严的那张判（敏感优先）。
      if (isSensitiveFileName(rel)) {
        out.push({
          ...item,
          kind: 'Error',
          severity: 'error',
          // 保留 target：Error 项永不被写（`planItemWritesTarget` 先按 kind 短路），
          // 但缺口清单/界面要靠 ref 定位到是哪份文件被剔除了。
          target: { adapter: this.id, ref: rel },
          description: ctx.msg('core.extras.sensitiveTarget', { path: rel }),
        });
        continue;
      }

      if (isDangerousTarget(rel, fileByRel.get(rel)?.data)) {
        // 危险目标（§3p.1 第二类）：写了会改启动行为 / 会被执行。
        // 2026-11-28 起**恢复为可决策项**：本机同名时保持基线的 `Conflict` 并升成
        // `severity:'error'`，描述换成「需逐项确认」口径 —— 决策页把它单独成组
        // （「包含可执行文件」）逐项选边；写侧仍要求 `conflict.resolution === 'useImported'`
        // （见 `overwriteRequested` / `applyItem` ③），不靠 `strategy:'replace'` 隐式放行。
        // 本机不存在 = 基线 `Create`（没有可选边，直接写；可见性由可执行条目清单负责）。
        if (item.kind !== 'Conflict') {
          out.push(item);
          continue;
        }
        out.push({
          ...item,
          severity: 'error',
          target: { adapter: this.id, ref: rel },
          description: ctx.msg('core.extras.dangerousTarget', { path: rel }),
        });
        continue;
      }

      // 普通条目：基类已给 Create / Skip / Conflict；这里只补齐「写目标」的形状，
      // 并确保 ref 是**裸 home 相对路径**（不带 extras: 前缀 —— FILE_BASES.extras === ''）。
      out.push(item.target === undefined ? item : { ...item, target: { adapter: this.id, ref: rel } });
    }
    return out;
  }

  /**
   * 写侧（计划 §3e / §3p.1 / RT18-5）。
   *
   * 硬约束：
   *  - 只经导入写盘的单一收口 `writeImportFile(ctx, …)` 落盘（它再委托宿主门面：同目录 tmp +
   *    fsync + rename，并在写入那一刻跑 home 围栏）；
   *    绝不自己拼绝对路径、绝不自己 rename/fsync —— 否则「原子写」与「home 围栏」就出现第二份实现；
   *  - 已存在目标**缺省不覆盖**（与 `skipExisting` 同口径）；`useImported` 才写；
   *  - 危险目标（`isDangerousTarget`）覆盖已存在文件时还要**逐项 `useImported`**：
   *    全局 `replace` / `Update` 一律不算许可（`needsConfirm` 文案回给界面）；
   *  - 幂等判据是 `contentHash`（重算包内字节，不信 `contentHash` 字段的自述），**不**用 size+mtimeMs
   *    （`FileEntry` 根本不带 mtime，atomic-write 也不还原 mtime —— 用它判等就是必然误判）；
   *  - errno 逐个归一（EACCES/EPERM/EBUSY/EROFS/ENOSPC/ENAMETOOLONG/EXDEV 各有文案），未知错误
   *    **绝不**当成功；门面错误形状不统一 ⇒ 同时看 `code` 与 message 文本。
   */
  override async applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    const msg = ctx.msg;
    const ref = item.target?.ref;
    if (ref === undefined || ref === '') return { ok: false, message: msg('adapter.missingTargetRef') };

    // ① 结构围栏（纵深防御：即便调用方绕开计划直接执行某项）
    const rule = pathRuleViolations(ref)[0];
    if (rule !== undefined) return { ok: false, message: msg('adapter.extrasUnsafePath', { path: ref, rule }) };
    const resolvedRel = normalizePath(path.join(this.baseDir, ref));
    if (isReservedInternalRel(resolvedRel)) {
      return { ok: false, message: msg('adapter.fileReserved', { path: ref }) };
    }
    if (isExtrasCarrierRel(ref)) return { ok: false, message: msg('adapter.fileReserved', { path: ref }) };

    // ② 敏感文件：任何决议都不写（写侧独立判定；收集与打包侧各有同一道）
    if (isSensitiveFileName(ref)) {
      return { ok: false, message: msg('core.extras.sensitiveTarget', { path: ref }) };
    }

    const data = ctx.sections.get(this.id) as FilesSection | undefined;
    const file = data?.files.find((f) => f.relativePath === ref);
    if (file === undefined) return { ok: false, message: msg('adapter.dataMissingFile', { ref }) };
    const imported = file.data;
    // 幂等判据：重算包内字节的哈希（`FileEntry.contentHash` 是自述，归档不可信 ⇒ 只当参考）
    const importedHash = sha256Hex(imported);

    // ③ 危险目标（会改启动行为 / 会被执行）：**只在确有覆盖许可时写**。
    //    许可 = 本项 `conflict.resolution === 'useImported'`（逐项选边，或顶栏/组内批量写成的逐项
    //    resolution；用户 2026-11-28 拍板）。`strategy:'replace'` 产出的 `Update` **不算**许可 ——
    //    否则一次全局覆盖就把 boot-critical 文件静默写掉。本机不存在时走 ④「不存在」分支直接写
    //    （Create 没有可选边）；本机一致时走 sameContent。判据放在 ④ 内、`exists` 为真之后。

    // ④ 已存在目标：内容一致 → 无需写；否则按决议（缺省不覆盖）
    const exists = await ctx.target.fs.exists(resolvedRel);
    if (exists) {
      let current: Uint8Array | null = null;
      try {
        current = await ctx.target.fs.readFile(resolvedRel);
      } catch {
        current = null; // 读不出 ≠ 相同；下面按「不同」处理（保守）
      }
      if (current !== null && sha256Hex(current) === importedHash) {
        // 目标已经与备份逐字节一致 ⇒ 这是**真 ok**（无需任何后续动作），不带 `warning`：
        // 执行侧按 `warning` 判「未生效」（analyzer 的 status 口径），带 warning 会把
        // 「本来就是对的」显示成「没写成功」，反过来制造假告警。
        return { ok: true, message: msg('core.extras.sameContent', { path: ref }) };
      }
      if (isDangerousTarget(ref, imported) && !overwriteRequested(item)) {
        // 危险目标未获逐项确认：不写，也不退化成「普通跳过」文案（用户要能看出为什么没写）。
        // `warning:true` 让执行侧记成 'warning'（不是 'ok'）—— 盘面一个字节都没动。
        return { ok: true, warning: true, message: msg('core.extras.needsConfirm', { path: ref }) };
      }
      if (!overwriteRequested(item)) {
        return { ok: true, warning: true, message: msg('core.extras.existingSkipped', { path: ref }) };
      }
    }

    // ⑤ 记录「本次写入会创建哪些目录」——回滚据此剪掉自己造的空目录（绝不动已有目录）
    const createdDirs: string[] = [];
    for (const dir of ancestorDirs(resolvedRel)) {
      if (!(await safeExists(ctx, dir))) createdDirs.push(dir);
    }

    try {
      await writeImportFile(ctx, { section: 'extras', root: ctx.target.homeDir, target: resolvedRel, data: imported });
    } catch (err) {
      return { ok: false, message: writeFailureMessage(ctx, ref, err) };
    }
    if (createdDirs.length > 0) noteCreatedDirs(createdDirs);

    // ⑥ 启动关键文件按原样写 → 必须重启才生效（D4：raw 写绕过 revision 通道）。
    //    判定走 boot-paths 的折叠 API：`Settings.JSON` 在目标机上就是 `settings.json`，
    //    按大小写敏感比较会漏掉这条「需重启」提示。
    const needsRestart = isRawRestartRel(resolvedRel);
    return needsRestart ? { ok: true, needsRestart: true } : { ok: true };
  }
}

/* ---------------- 写侧判据（与 import-gaps / 计划 §3p.1 共用 boot-paths 的同一份表） ---------------- */

/** 包内载体路径（§3q：`meta/extras/<name>`）—— 永不成项、永不写回 */
function isExtrasCarrierRel(rel: string): boolean {
  const norm = normalizePathCollapsed(rel);
  return norm.startsWith('meta/');
}

/**
 * 结构上不可写的原因（已渲染文案）；可写返回 undefined。
 *
 * `siblings` = 大小写折叠后落到同一目标的全部条目：长度 > 1 即「撞 key」。
 */
function structuralReason(rel: string, siblings: readonly string[]): string | undefined {
  const rule = pathRuleViolations(rel)[0];
  if (rule !== undefined) return engineMsg('adapter.extrasUnsafePath', { path: rel, rule });
  if (siblings.length > 1) {
    const other = siblings.find((s) => s !== rel) ?? rel;
    return engineMsg('core.extras.caseCollision', { path: rel, other });
  }
  return undefined;
}

/**
 * 危险目标（§3p.1 第二类）：写了会改启动行为 / 会被执行。
 *
 * 三份来源合并：
 *  1) `BOOT_CRITICAL_RELS`（core/boot-paths.ts，与启动自洽审计同一份清单）；
 *  2) `extrasRiskReason()`（utils/paths.ts：`.env*` / `.npmrc` / 私钥 / 可执行脚本 / 插件清单路径）；
 *  3) `plugins/<name>/package.json` **且内容含 `scripts`**（内容判定需要字节，只有这里能判）。
 *
 * 边界：等价写法（尾点 / 尾空格 / 8.3 短名 / `::$DATA` / `./` / `../` / 双斜杠）由
 * `pathRuleViolations` 与 `structuralReason` 兜底，本函数只判**已规范写法**的语义危险。
 */
function isDangerousTarget(rel: string, data: Uint8Array | undefined): boolean {
  // 大小写/路径折叠判定（`Settings.JSON` = `settings.json`）：Windows/macOS 落盘同一目标，
  // 折叠是保守侧 —— 宁多一次决策，不少一次（判据 → boot-paths.ts 的 `isBootCriticalRel`）。
  if (isBootCriticalRel(rel)) return true;
  const reason = extrasRiskReason(rel);
  if (reason === null) return false;
  if (reason !== 'plugin-manifest') return true;
  return pluginManifestHasScripts(data);
}

/** `plugins/<name>/package.json` 是否声明了 `scripts`（解析失败按「有」处理：保守侧） */
function pluginManifestHasScripts(data: Uint8Array | undefined): boolean {
  if (data === undefined) return true;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(data));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return true;
    const scripts = (parsed as Record<string, unknown>)['scripts'];
    return scripts !== undefined && scripts !== null;
  } catch {
    return true; // 解不出结构 ⇒ 不能断言「没有 scripts」，按危险处理
  }
}

/**
 * 覆盖许可：**只认逐项 `useImported`，且来源必须是逐项决策**（`decidedBy:'item'`）。
 *
 * 为什么不再认 `kind === 'Update'`：全局 `strategy:'replace'` 会把每个 Conflict 改判成
 * `Update` 并**不写** `conflict`（`core/conflict-decisions.ts`），认它等于让一次全局覆盖
 * 静默写掉 boot-critical 文件（D2）。旧 sessionStorage 计划里被降级的 `Update+warning`
 * 危险项因此也退回「未获逐项确认」——重新生成计划即可拿到可决策的 Conflict。
 *
 * 为什么要 `decidedBy:'item'`：同步侧的分区级裁决会注入 `resolution:'useImported'` 并标
 * `decidedBy:'section'`（`sync/merge-apply-plan.ts`），那是「这个分区要不要应用」而不是
 * 「这个人确认过这一行」。缺字段（旧计划）同样按未确认处理 —— 与 `adapters/plugin/plugins.ts`
 * 第 1256-1259 行的写回守卫同一口径（防御纵深：两个分区各守一道）。
 */
function overwriteRequested(item: PlanItem): boolean {
  return item.conflict?.resolution === 'useImported' && item.conflict?.decidedBy === 'item';
}

/** 从最浅到最深的祖先目录（不含文件自身；不含 '.'；以 `/` 分隔的 home 相对路径） */
function ancestorDirs(rel: string): string[] {
  const segs = normalizePathCollapsed(rel).split('/').filter((s) => s !== '');
  const out: string[] = [];
  for (let i = 1; i < segs.length; i += 1) out.push(segs.slice(0, i).join('/'));
  return out;
}

async function safeExists(ctx: ImportContext, rel: string): Promise<boolean> {
  try {
    return await ctx.target.fs.exists(rel);
  } catch {
    return true; // 判不了就当「已存在」：宁可少删一个目录，也不删别人的
  }
}

/**
 * 写失败文案（errno 归一）。
 *
 * 门面错误形状不统一（`Error` / `{ code }` / 字符串），所以 `.code` 与 message 双保险：
 * 先看结构化 code，再在 message 里找 `EXXXX` 形态。两者都判不出 → 未知错误（**绝不当成功**）。
 */
function writeFailureMessage(ctx: ImportContext, rel: string, err: unknown): string {
  const code = errnoOf(err);
  if (code === undefined) return ctx.msg('core.extras.writeFailedUnknown', { path: rel });
  const known = KNOWN_ERRNOS[code];
  if (known === undefined) return ctx.msg('core.extras.writeFailed', { path: rel, code });
  return ctx.msg('core.extras.writeDenied', { path: rel, code });
}

/** 已知 errno（有独立文案的那些；其余仍带码上报，不静默） */
const KNOWN_ERRNOS: Readonly<Record<string, true>> = {
  EACCES: true, EPERM: true, EBUSY: true, EROFS: true,
  ENOSPC: true, ENAMETOOLONG: true, EXDEV: true,
};

function errnoOf(err: unknown): string | undefined {
  if (err === null || err === undefined) return undefined;
  if (typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code !== '') return code;
    const errno = (err as { errno?: unknown }).errno;
    if (typeof errno === 'string' && errno !== '') return errno;
  }
  const text = err instanceof Error ? err.message : String(err);
  const match = /\b([A-Z][A-Z0-9_]{2,})\b/.exec(text);
  return match?.[1];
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
