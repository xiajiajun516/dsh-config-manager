/**
 * 整包级内存预算闸门（导出收集 / 导入解析共用）。
 *
 * 为什么需要：整包上限抬到 2 GiB 后，峰值驻留 = **包字节 + 解压后驻留字节**：
 * 整包一次性读入的 Buffer（`readFileChunked` / `writeZip` 的 deflate 输入）加解压出来的分区数据。
 * 宿主进程没有内存配额，一次大包在空闲内存不足的机器上会被 OOM kill：用户拿不到任何错误，
 * 只看到「插件没了」。所以先算再干，超了给**可行动**的拒绝（分卷导出），不赌进程活着。
 *
 * 判据（`>` 语义，临界机不误杀）：`peak > freeBytes × ratio` ⇒ 拒绝。
 * ratio 缺省 0.6 —— 给宿主自身、Node 堆外分配和并发请求留 40%。
 *
 * 峰值口径（唯一来源）：`peak = 包字节 B + min(包内声明的解压总量 ΣU, maxTotalBytes)`。
 * 为什么不是 `2 × B`：`maxRatio: 200` 是**条目级**闸 ⇒ ΣU 最多可达 200×B，
 * 用 2×B 会低估两个数量级（实测：13 MB 包声明 2.25 GB 解压，2×B 只估 26 MB）；只算 B + ΣU 又会漏掉
 * 单条目解码的额外驻留（实测单条目 2 GiB 是 B + ΣU 的 2.57×），故再加 `BUNDLE_MEMORY_SINGLE_ENTRY_FACTOR × maxSingle`。
 * 为什么 `min(ΣU, maxTotalBytes)`：读侧不会接受超过 `maxTotalBytes` 的 ΣU（`accept` 的累计闸），
 * 所以超过闸的那部分不可能真的同时驻留。
 *
 * 注入点只有一处口径：`BundleMemoryBudget` 由 Analyzer / Exporter 的构造选项透传，
 * 缺省读 `os.freemem()`；测试用极小 `freeBytes` 触发，无需真的吃掉 2 GiB 内存。
 */
import os from 'node:os';
import type { MsgFunc } from './messages.ts';
import { BUNDLE_ZIP_LIMITS } from '../utils/zip.ts';

/** 允许占用的空闲内存比例（缺省）。 */
export const BUNDLE_MEMORY_HEADROOM_RATIO = 0.6;

/**
 * 单条目解码时的额外驻留系数（缺省）：`峰值 = 包字节 + Σ解压 + 3.5 × 最大单条目`。
 *
 * 为什么需要这一项：单条目解码时压缩输入与解压输出同时驻留，实测（2 GiB 整包三例，见
 * docs/evidence/sessions-import-export.md）峰值 RSS 分别是 `包字节 + Σ解压` 的
 * 2.57×（单条目 2 GiB）/ 1.22×（8×256 MiB）/ 1.22×（2047 MiB）。3.5 是按这三例拟合的
 * **保守上界**，不是理论值；三例都必须 `estimate ≥ 实测`，不许把系数调小。
 */
export const BUNDLE_MEMORY_SINGLE_ENTRY_FACTOR = 3.5;

/** 内存预算注入点（缺省字段各自回落常量 / `os.freemem()`）。 */
export interface BundleMemoryBudget {
  /** 可用内存（bytes）；缺省 `os.freemem()`。测试注入小阈值用。 */
  freeBytes?: number;
  /** 可用内存占比上限；缺省 `BUNDLE_MEMORY_HEADROOM_RATIO`。 */
  ratio?: number;
}

/** 判据结果（超限时返回，供错误文案取数）。 */
export interface BundleMemoryVerdict {
  /** 估算峰值（bytes）= 包字节 + min(声明解压总量, maxTotalBytes) + 3.5 × 最大单条目 */
  peakBytes: number;
  /** 判据用的可用内存（bytes） */
  freeBytes: number;
  /** 允许的峰值上限（bytes）= freeBytes × ratio */
  limitBytes: number;
  /** 判据用的比例（0..1，文案里的百分比由它算） */
  ratio: number;
}

/**
 * 峰值估算（唯一口径；导出与导入两侧都走它）。
 *
 * @param bundleBytes 包字节数（导出侧 = 已收集分区数据的序列化字节数）
 * @param declaredUncompressedTotal 包内中央目录声明的解压总量；导出侧传已驻留字节（其自身）
 * @param maxEntryUncompressed 最大单条目的声明解压字节；导出侧传已收集数据里最大的单文件。
 *   单条目解码会让压缩输入与解压输出同时驻留，必须按 `BUNDLE_MEMORY_SINGLE_ENTRY_FACTOR` 计入。
 */
export function estimateBundlePeakBytes(
  bundleBytes: number,
  declaredUncompressedTotal = 0,
  maxEntryUncompressed = 0,
): number {
  const bundle = Number.isFinite(bundleBytes) && bundleBytes > 0 ? bundleBytes : 0;
  const declared = Number.isFinite(declaredUncompressedTotal) && declaredUncompressedTotal > 0
    ? declaredUncompressedTotal
    : 0;
  const maxEntry = Number.isFinite(maxEntryUncompressed) && maxEntryUncompressed > 0 ? maxEntryUncompressed : 0;
  return bundle + Math.min(declared, BUNDLE_ZIP_LIMITS.maxTotalBytes as number) + BUNDLE_MEMORY_SINGLE_ENTRY_FACTOR * maxEntry;
}

/**
 * 判据：超限返回 verdict，未超限返回 `null`（不抛错 —— 调用方决定抛什么错 / 是否只告警）。
 */
export function bundleMemoryVerdict(
  bundleBytes: number,
  declaredUncompressedTotal: number,
  maxEntryUncompressed: number,
  budget: BundleMemoryBudget | undefined,
): BundleMemoryVerdict | null {
  const freeBytes = budget?.freeBytes ?? os.freemem();
  const ratio = budget?.ratio ?? BUNDLE_MEMORY_HEADROOM_RATIO;
  const peakBytes = estimateBundlePeakBytes(bundleBytes, declaredUncompressedTotal, maxEntryUncompressed);
  const limitBytes = Math.max(0, freeBytes) * ratio;
  return peakBytes > limitBytes ? { peakBytes, freeBytes, limitBytes, ratio } : null;
}

/**
 * 判据 + 抛错（Analyzer / Exporter 的单行调用点）。
 *
 * @param kind `import` 在解析前后（包字节 + 声明解压量已知），`export` 在收集后（已驻留字节已知）。
 */
export function assertBundleMemory(
  bundleBytes: number,
  declaredUncompressedTotal: number,
  maxEntryUncompressed: number,
  budget: BundleMemoryBudget | undefined,
  msg: MsgFunc,
  kind: 'import' | 'export',
): void {
  const verdict = bundleMemoryVerdict(bundleBytes, declaredUncompressedTotal, maxEntryUncompressed, budget);
  if (verdict !== null) throw bundleMemoryError(verdict, msg, kind);
}

/**
 * 超大条目落盘阈值：解压后超过它的文件条目**流式落盘**，不整条驻留内存。
 *
 * 为什么是 64 MiB：与 `VERIFIED_CACHE_MAX_ARCHIVE_BYTES`（64 MiB）同量级 —— 小包/小文件仍走
 * 内存路径（零临时文件、零落盘开销），只有真正会撑爆峰值的大条目才落盘。
 */
export const EXTERNAL_ENTRY_THRESHOLD = 64 * 1024 * 1024;

/**
 * 流式导入峰值（P2 口径，整包不驻留 + 大条目落盘之后）：
 *   常驻 = 仍在内存里的小条目 + 单条目解码的压缩输入/输出并存 + 若干 I/O 块。
 *
 * 与旧口径的区别：旧口径把 `B`（整包字节）和**全部** ΣU 都算成常驻 —— P2 之后整包不再是
 * Buffer、大条目也不再驻留，再按旧口径算就会把合法的 2 GiB 单条目包误拒（实测 F12 复现）。
 * `EXTERNAL_ENTRY_THRESHOLD` 以上的条目按「落盘 + 一块流式缓冲」计，不再按解压体积计。
 */
export function estimateStreamedImportPeakBytes(entrySizes: Iterable<number>): number {
  let small = 0;
  let maxEntry = 0;
  for (const size of entrySizes) {
    if (!Number.isFinite(size) || size <= 0) continue;
    if (size > maxEntry) maxEntry = size;
    if (size <= EXTERNAL_ENTRY_THRESHOLD) small += size;
  }
  // 小条目解码时压缩输入与解压输出并存（×2）；大条目只剩一块流式缓冲（再计 4 块做 I/O 余量）。
  return small + Math.min(maxEntry, EXTERNAL_ENTRY_THRESHOLD) * 2 + 4 * 64 * 1024 * 1024;
}

/**
 * 导出峰值（P2 之后仍是「收集数据 + deflate 输出并存」）：
 *   `已收集字节 + 最大单文件字节` —— `writeZip` 逐条 `deflateRawAsync`，压缩输出与原始条目同时驻留。
 *
 * 为什么不带 `BUNDLE_MEMORY_SINGLE_ENTRY_FACTOR`：那个 3.5 是**导入侧单条目解码**的拟合系数；
 * 导出侧复用它会误拒合法导出（实测 2 GiB 单条目：估算 11264 MiB > 上限 9747 MiB）。
 */
export function estimateExportPeakBytes(collectedBytes: number, maxEntryBytes: number): number {
  const collected = Number.isFinite(collectedBytes) && collectedBytes > 0 ? collectedBytes : 0;
  const maxEntry = Number.isFinite(maxEntryBytes) && maxEntryBytes > 0 ? maxEntryBytes : 0;
  return collected + maxEntry;
}

/** 判据 + 抛错（峰值已由调用方算好时用，例如导出侧与文件后端的导入侧）。 */
export function assertBundlePeakBytes(
  peakBytes: number,
  budget: BundleMemoryBudget | undefined,
  msg: MsgFunc,
  kind: 'import' | 'export',
): void {
  const freeBytes = budget?.freeBytes ?? os.freemem();
  const ratio = budget?.ratio ?? BUNDLE_MEMORY_HEADROOM_RATIO;
  const limitBytes = Math.max(0, freeBytes) * ratio;
  if (peakBytes > limitBytes) {
    throw bundleMemoryError({ peakBytes, freeBytes, limitBytes, ratio }, msg, kind);
  }
}

/** 内存预算超限错误（P2-8：在 catch 中识别并直接上抛，不得吞成 sectionFailed） */
export class BundleMemoryBudgetError extends Error {
  readonly code = 'MEMORY_BUDGET_EXCEEDED' as const;
}

/**
 * 把 verdict 变成用户可读错误（分卷建议 + 三个数字，便于用户自己判断该缩多少）。
 */
export function bundleMemoryError(verdict: BundleMemoryVerdict, msg: MsgFunc, kind: 'import' | 'export'): Error {
  const mib = (bytes: number): number => Math.max(1, Math.round(bytes / (1024 * 1024)));
  return new BundleMemoryBudgetError(msg(kind === 'import' ? 'import.memoryBudgetExceeded' : 'export.memoryBudgetExceeded', {
    peak: mib(verdict.peakBytes),
    free: mib(verdict.freeBytes),
    limit: mib(verdict.limitBytes),
    percent: Math.round(verdict.ratio * 100),
  }));
}

/**
 * 解压期间的实际驻留复核（`extractSections` 每读一条调一次）。
 *
 * 为什么还要它：`declaredUncompressedTotal` 来自中央目录，是**声明值**；坏包可以少报。
 * 累计到 `maxTotalBytes` 就立即停手并报「已读多少 / 上限多少」，不依赖声明是否诚实。
 */
export class ResidentBudget {
  private used = 0;
  private readonly msg: MsgFunc;
  private readonly limitBytes: number;

  /**
   * @param msg 文案函数
   * @param limitBytes 允许驻留的解压字节上限；缺省整包读侧上限（测试注入小值用）
   */
  constructor(msg: MsgFunc, limitBytes: number = BUNDLE_ZIP_LIMITS.maxTotalBytes as number) {
    this.msg = msg;
    this.limitBytes = limitBytes;
  }

  /** 记录一条已解压数据的字节数；超限抛 `import.readBudgetExceeded`（拒绝的那次不计入）。 */
  add(bytes: number): void {
    const delta = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
    const next = this.used + delta;
    if (next > this.limitBytes) {
      const mib = (n: number): number => Math.max(1, Math.round(n / (1024 * 1024)));
      throw new Error(this.msg('import.readBudgetExceeded', { read: mib(next), limit: mib(this.limitBytes) }));
    }
    this.used = next;
  }
}

/**
 * 分区数据在内存里的字节数（导出侧累计用）。
 *
 * 文件分区读 `files[].data`（Uint8Array）；结构化分区按序列化后的 UTF-8 长度估 ——
 * 两者都只在**已经驻留**之后调用，所以这里只做加法，不再深拷贝。
 */
/**
 * 已收集分区里最大的单个文件字节数（导出侧内存估算的第三项）。
 *
 * 与 `sectionBytesOf` 同口径：文件类分区看 `files[].data`；JSON 分区整体视作一个条目。
 */
export function maxSectionEntryBytes(data: unknown): number {
  if (data === null || typeof data !== 'object') return 0;
  const files = (data as { files?: unknown }).files;
  if (Array.isArray(files)) {
    let max = 0;
    for (const file of files) {
      const buf = (file as { data?: unknown } | null)?.data;
      if (buf instanceof Uint8Array && buf.length > max) max = buf.length;
    }
    return max;
  }
  try {
    return Buffer.byteLength(JSON.stringify(data), 'utf8');
  } catch {
    return 0;
  }
}

export function sectionBytesOf(data: unknown): number {
  if (data === null || typeof data !== 'object') return 0;
  const files = (data as { files?: unknown }).files;
  if (Array.isArray(files)) {
    let total = 0;
    for (const file of files) {
      const bytes = (file as { data?: unknown } | null)?.data;
      if (bytes instanceof Uint8Array) total += bytes.length;
    }
    return total;
  }
  try {
    return Buffer.byteLength(JSON.stringify(data) ?? '', 'utf8');
  } catch {
    return 0;
  }
}
