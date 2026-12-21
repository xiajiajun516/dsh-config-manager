/**
 * T3（方案 B）：**完整性校验与分区提取合成一次遍历**。
 *
 * 为什么单列成模块：`core/analyzer.ts` 有体量棘轮（`tests/file-size-ratchet.test.ts`），
 * 而这次搬进来的是「整包逐条解压」这条最重的路径 + 它的全部判定 —— 塞回分析器等于把棘轮顶爆。
 *
 * 为什么必须合并（实测，判据见 `docs/evidence/sessions-import-export.md`）：
 * 合并前同一次 `analyzeBundle` 把整包**解压了两遍** —— `readEntryDigest` 一遍（完整性摘要，
 * `unverified-file-blocks.ts` 的 `scanArchiveIntegrity`）+ `readEntry` 一遍（`extractSections`）。
 * large 档（103 MiB 包 / 841 MiB 解压）实测 20 998 ms + 6 421 ms = 单次分析 97.6% 的时间。
 * 合并后每条目只 inflate 一次：要落盘的流式写盘（`readEntryToFile` 顺带给出摘要）、要整条驻留的
 * 拼成一块 Buffer（`readEntryStream` 逐块消费，摘要算在这块内存上）、其余只算摘要
 * （`readEntryDigest`）。**不再存在第二条解压路径**。
 *
 * 失败语义（T3#3，不可回退）——旧行为是两个阶段各自出错：
 *  - integrity：逐条 `catch → 当 missing` 继续扫完，最终由 `import.integrityFailed` 汇总；
 *  - extract：`readEntry` 直接抛（zlib 原始错误）。
 * 合并后统一成「先扫完、再按固定顺序抛」：
 *   ① `import.integrityFailed`（正向校验不符）—— **绝不让 zlib 原始错误抢先冒出来**；
 *   ② 分区结构错误（`import.sectionParseFailed` / `import.sectionInvalid`，文案与旧实现逐字一致）；
 *   ③ 条目读取失败（原始 `ZipSafetyError`）—— 只有完整性通过、分区也解析成功时才轮到它。
 * 为什么把 ③ 排在最后：读失败是「包坏了」的最模糊形态，而 ② 是带分区名与具体问题的可操作文案；
 * 双故障（坏条目 + 坏 JSON 载荷）时先说 ②。单故障场景下三者与旧实现的可见结果完全一致。
 *
 * 反向覆盖（SEC-05）与告警语义原样保留：
 *  - `checksums.json` 缺失/为空 ⇒ 不做整包 digest（旧实现同样不读，见 `scanArchiveIntegrity`
 *    的 `Object.keys(table).length > 0` 守卫），只发 `import.checksumsMissing`；
 *  - 表外条目（`import.extraEntries`）仍由 `scanUnverifiedEntries` 算出，喂给
 *    `applyUnverifiedFileBlocks` 与 `analyzeImport` 的唯一一条告警 —— 判定仍只有 security 侧一份。
 */
import path from 'node:path';

import {
  SECTION_FILE_PREFIXES, SECTION_IDS, SECTION_JSON_PATHS, isFileSection, validateSectionData,
} from '../schema/config.ts';
import { CHECKSUMS_FILE, MANIFEST_FILE } from '../schema/manifest.ts';
import type { FilesSection, Manifest, SectionId } from '../schema/types.ts';
import { scanUnverifiedEntries } from '../security/unverified-file-blocks.ts';
import { sha256Hex, verifyChecksumsByDigest } from '../utils/hashing.ts';
import type { ChecksumVerifyResult } from '../utils/hashing.ts';
import { MAX_OWN_PAYLOAD_JSON_BYTES, parseJsonSafe } from '../utils/json.ts';
import type { ZipArchive, ZipEntryMeta } from '../utils/zip.ts';
import { STREAM_CHUNK_BYTES } from '../utils/zip.ts';
import { EXTERNAL_ENTRY_THRESHOLD, ResidentBudget } from './bundle-memory.ts';
import type { SectionExtraction } from './bundle-types.ts';
import type { MsgFunc } from './msg-types.ts';

/** 每处理多少条把事件循环让出去一次（T3#5：任何连续同步段 ≤ 200 ms 的硬保证）。 */
const YIELD_EVERY = 64;

/** 反向核对告警里每个分区最多列几个示例条目（旧口径：防一条告警撑爆界面）。 */
const MAX_SAMPLES = 3;

/** 声明解压大小为 0 时的初始收集块（正常条目按声明大小预分配，不留 2× 拼接峰值）。 */
const INITIAL_COLLECT_BYTES = 64 * 1024;

/**
 * 整条驻留的条目上限：**小于等于**这个字节数走同步 `readEntry`，超过才逐块流式拼接。
 *
 * 为什么不一概用 `readEntryStream`（实测数据，small 档 8998 条目 / 94.12 MiB）：
 *  - 同步 `readEntry`（inflate + CRC）：188 ms（20.9 µs/条）
 *  - `readEntryStream` + concat：1174 ms（130.5 µs/条）—— 每条目建
 *    `Readable → InflateRaw → PassThrough → AsyncChunkQueue` 一套管线的固定开销
 *    在「上万个小条目」的包上完全盖过解压本身；`readEntryDigest` 同理 1230 ms。
 *  - 因此「全走流式」的合并实现只能到 ~1500 ms，达不到 1140 ms 的目标。
 * 落盘路径（`readEntryToFile`）不受此影响：它本来就是流式，且天然只服务 >64 MiB 的条目。
 *
 * 同步段长度由两道约束管住（见 `SYNC_SLICE_BYTES`）：单条上限 8 MiB ⇒ 最坏 ~30 ms；
 * 累计到 8 MiB 或 64 条就 `setImmediate` 让出，任一连续同步段远低于 200 ms。
 */
const SYNC_INFLATE_MAX = 8 * 1024 * 1024;

/** 同步读取累计到这么多字节就无条件让出事件循环（size 加权，大条目不会把切片拉长）。 */
const SYNC_SLICE_BYTES = 8 * 1024 * 1024;

/**
 * 文件分区「ZIP 前缀 → 分区 id」，按前缀长度降序。
 *
 * 长前缀优先 = 旧实现的反向核对判据（`FILE_SECTION_PREFIX_ENTRIES.find`）；当前 10 个前缀两两
 * 互不为前缀（`scripts/check-prefix-overlap.mjs` 已静态证实），因此「每分区各扫一遍 names()」
 * 与「一条目归一个桶」逐条等价。将来若真的出现嵌套前缀，这里按最长前缀只归一个分区，
 * 而不会把同一条目录写进两个分区。
 */
const FILE_PREFIX_ENTRIES: readonly (readonly [SectionId, string])[] = Object.entries(SECTION_FILE_PREFIXES)
  .filter((entry): entry is [SectionId, string] => typeof entry[1] === 'string' && entry[1] !== '')
  .sort((a, b) => b[1].length - a[1].length);

/** JSON 分区「ZIP 内路径 → 分区 id」（文件分区前缀与 JSON 路径是两个互不相交的命名空间）。 */
const JSON_PATH_ENTRIES: readonly (readonly [SectionId, string])[] = Object.entries(
  SECTION_JSON_PATHS as Record<string, string | undefined>,
)
  .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '')
  .map(([id, jsonPath]) => [id as SectionId, jsonPath] as const);

/**
 * 备份包 JSON 分区（`SECTION_JSON_PATHS`）的解析上限。
 *
 * 备份包是本插件**自己产出**的载荷（例如 plugins 分区的 `localTarballs[].base64`），
 * 与同步自产载荷同档用 `MAX_OWN_PAYLOAD_JSON_BYTES`（512 MiB），不是外部不可信输入的
 * 缺省 64 MiB；导入侧两处解析（captured 字节 / `readEntryJson` 回退）都必须用它。
 */
export const BACKUP_SECTION_JSON_MAX_BYTES = MAX_OWN_PAYLOAD_JSON_BYTES;

/** 校验表读取所需的归档子集（结构子集，`ZipArchive` 可赋值）。 */
export interface ChecksumsSource {
  has(name: string): boolean;
  readEntryText(name: string): string;
}

/**
 * 读 `integrity/checksums.json` 原文（`null` = 表缺失或不可解析）。
 *
 * 为什么留在读入侧：`Bundle` 仍要携带**表本身**（纯数据，缓存安全），而「逐条解压比对」下沉到
 * 本模块 —— 两件事都不再需要第二次整包遍历。判据与旧 `scanArchiveIntegrity` 逐字一致：
 * `has` 判存在、`parseJsonSafe` 容错解析（非法 JSON → null → 按「表缺失」口径告警 + fail-closed）。
 */
export function readChecksumsTable(archive: ChecksumsSource): Record<string, string> | null {
  if (!archive.has(CHECKSUMS_FILE)) return null;
  return parseJsonSafe(archive.readEntryText(CHECKSUMS_FILE)) as Record<string, string> | null;
}

/**
 * 文件分区条目字节的**旁路消费者**（第二消费者，仍只有一次 inflate）。
 *
 * 为什么需要：咨询要逐行扫文件分区的文本，分析要算摘要 / 落地大条目；两个各自读一遍包，墙钟
 * 就是相加（493 MB 的包实测 16 s + 19.6 s）。这里让读出方在解压当口把字节再喂一份，判据
 * 「扫哪些条目」仍由 `plan.fileTargets` 决定 —— 与咨询侧原来的扫描面同一份。
 */
export interface EntryByteSink {
  push(chunk: Uint8Array): void;
  end(): void;
}

export interface EntryByteTap {
  /** 为一条文件分区条目开 sink；返回 null = 这条不关心（仍走同一次 inflate）。 */
  begin(name: string, uncompressedSize: number): EntryByteSink | null;
}

export interface MergedExtractionInput {
  archive: ZipArchive;
  manifest: Manifest;
  /** `readChecksumsTable` 的产出（表原文；null → 不做正向校验，只发 `import.checksumsMissing`） */
  checksums: Record<string, string> | null;
  /** 落盘旁路目录（文件后端才有）；null = 全部驻留内存 */
  externalDir: string | null;
  /** 允许落盘旁路的分区 id（适配器声明了 `supportsExternalEntries`） */
  externalizable: ReadonlySet<string>;
  msg: MsgFunc;
  /** 让出事件循环的间隔（缺省 64 条；测试可调小以观察分片） */
  yieldEvery?: number;
  /** 同步 inflate 的字节上限（缺省 `SYNC_INFLATE_MAX`；测试可调 0 强制走流式路径） */
  syncInflateMax?: number;
  /** 文件分区条目字节的旁路消费者（缺省 null = 只做提取与校验） */
  tap?: EntryByteTap | null;
  /** 可选已知分区白名单注入点（缺省 = `SECTION_IDS`；用于模拟旧版本读新分区包） */
  knownSectionIds?: readonly string[];
  /** JSON 分区解析上限（缺省 `BACKUP_SECTION_JSON_MAX_BYTES`；测试可注入小值验证边界） */
  jsonMaxBytes?: number;
}

/** 合并扫描的产出：分区提取结果 + 完整性结论 + 反向覆盖名单。 */
export interface MergedExtraction extends SectionExtraction {
  /** 正向校验结果（失败已在函数内抛出；此处只供诊断与用例断言） */
  integrity: ChecksumVerifyResult;
  /** 表外条目（反向覆盖）—— `applyUnverifiedFileBlocks` 与告警文案的唯一输入 */
  unverified: string[];
  /** 完整性告警（目前只有「校验表缺失」）；调用方拼在 `zipWarnings` **最前**，与旧顺序一致 */
  integrityWarnings: string[];
  /**
   * 本次扫描已算出的 SHA-256（条目名 → 十六进制；未做正向校验时为空）。
   *
   * 为什么要露出来：摘要是在同一次 inflate 里顺手算的（`inflateEntry` 无条件算），咨询侧若
   * 再自己算一遍就是白读第二遍整包。
   */
  digests: ReadonlyMap<string, string>;
}

/** 文件分区提取目标（前缀互不相交 ⇒ 一个条目最多一个目标）。 */
interface FileTarget {
  section: SectionId;
  /** 归档内相对路径（分区前缀之后的部分） */
  rel: string;
  /** 落盘旁路目标路径；undefined = 驻留内存 */
  externalPath?: string;
}

/** 一次 `entries()` 扫描得出的全部**元数据**结论（零 IO）。 */
interface ScanPlan {
  /** 归档条目名（保持归档顺序；`scanUnverifiedEntries` 的输入口径与旧 `archive.names()` 一致） */
  names: string[];
  presentNames: Set<string>;
  /** 归档条目名 → 文件分区提取目标 */
  fileTargets: Map<string, FileTarget>;
  /** 前缀 → 该前缀下的**文件条目名**（归档顺序；目录标记条目已剔除） */
  byPrefix: Map<SectionId, string[]>;
  /** 需要整条驻留的条目名（驻留文件目标 + JSON 载荷） */
  buffered: Set<string>;
  /** JSON 载荷路径 → 分区 id（仅「manifest 声明包含」且「包内确有该文件」） */
  jsonTargets: Map<string, SectionId>;
  /** 未声明却带着内容的分区 → 示例条目（键序 = 归档内首次出现的顺序） */
  undeclaredSamples: Map<SectionId, string[]>;
  /** manifest 声明包含、且本版本认识的 JSON 分区 id */
  declaredJsonSections: Set<string>;
  /** manifest 声明启用、但本版本不认识的 id（顺序 = manifest 序） */
  unsupportedSections: string[];
}

/**
 * 单遍 `entries()` 的元数据规划：manifest 分桶 + 提取目标 + 反向核对样例。
 *
 * 旧实现把同一个全量遍历做了三遍（提取时**每个文件分区一次** `archive.names()`、反向核对再一次）。
 * 这里一次分桶，之后所有「哪些条目属于哪个分区」的问题都查桶（T3#4）。
 */
function planScan(
  entries: readonly ZipEntryMeta[],
  manifest: Manifest,
  externalDir: string | null,
  externalizable: ReadonlySet<string>,
  knownIds: ReadonlySet<string>,
): ScanPlan {
  const names = entries.map((m) => m.name);
  const presentNames = new Set(names);
  const declaredFileSections = new Set<string>();
  const declaredJsonSections = new Set<string>();
  const unsupportedSections: string[] = [];
  for (const [sectionId, enabled] of Object.entries(manifest.sections) as [string, boolean][]) {
    if (!enabled) continue;
    // G-01/G-02/G-03：manifest.sections 的键可能来自更新的 DSH（本版本不认识的分区）。
    // 未知分区单独收集 → 由本模块产出独立告警；**绝不**落进 missingSections，
    // 且绝不能送进 `isFileSection`（注册表里没有它，会抛）。
    if (!knownIds.has(sectionId)) {
      unsupportedSections.push(sectionId);
      continue;
    }
    if (isFileSection(sectionId as SectionId)) {
      if (SECTION_FILE_PREFIXES[sectionId as SectionId] !== undefined) declaredFileSections.add(sectionId);
      continue;
    }
    if (SECTION_JSON_PATHS[sectionId as SectionId] !== undefined) declaredJsonSections.add(sectionId);
  }

  const sizes = new Map(entries.map((m) => [m.name, m.uncompressedSize] as const));
  const byPrefix = new Map<SectionId, string[]>();
  const undeclaredSamples = new Map<SectionId, string[]>();
  for (const meta of entries) {
    const name = meta.name;
    // 目录标记条目不是内容（旧提取与旧反向核对都跳过它；所有分区前缀都以 '/' 结尾 ⇒
    // 「裸前缀名」也被这一条覆盖）。
    if (name === '' || name.endsWith('/')) continue;
    let owner: SectionId | undefined;
    for (const [id, prefix] of FILE_PREFIX_ENTRIES) {
      if (name.startsWith(prefix)) {
        owner = id; // 长前缀优先（等价于旧反向核对的 FILE_SECTION_PREFIX_ENTRIES.find）
        break;
      }
    }
    if (owner === undefined || !knownIds.has(owner)) continue;
    const bucket = byPrefix.get(owner);
    if (bucket === undefined) byPrefix.set(owner, [name]);
    else bucket.push(name);
    // t14 / core-F3：包内**实际带着**某文件分区的条目、而 manifest 没把它声明为包含 ⇒ 静默忽略。
    // 与 extraEntries（未登记进校验表）同风格：告警可见、不阻断导入。
    if (!declaredFileSections.has(owner)) {
      const sample = undeclaredSamples.get(owner) ?? [];
      if (sample.length < MAX_SAMPLES) sample.push(name);
      undeclaredSamples.set(owner, sample);
    }
  }

  const fileTargets = new Map<string, FileTarget>();
  const buffered = new Set<string>();
  let externalCount = 0;
  for (const [id, bucket] of byPrefix) {
    const prefix = SECTION_FILE_PREFIXES[id];
    if (prefix === undefined || !declaredFileSections.has(id)) continue;
    for (const name of bucket) {
      const rel = name.slice(prefix.length);
      if (rel === '') continue;
      const declared = sizes.get(name) ?? 0;
      // P2：解压后超过阈值的条目流式落盘（不在内存里留整条）。`files[].data` 置空 +
      // 旁路表交给适配器；`contentHash` 用流式计算的结果（与内存路径同一个值）。
      if (externalDir !== null && declared > EXTERNAL_ENTRY_THRESHOLD && externalizable.has(id)) {
        fileTargets.set(name, {
          section: id,
          rel,
          externalPath: path.join(externalDir, `${externalCount}-${sha256Hex(name).slice(0, 12)}.bin`),
        });
        externalCount += 1;
        continue;
      }
      fileTargets.set(name, { section: id, rel });
      buffered.add(name);
    }
  }

  const jsonTargets = new Map<string, SectionId>();
  for (const id of declaredJsonSections) {
    const jsonPath = SECTION_JSON_PATHS[id as SectionId];
    if (jsonPath === undefined || !presentNames.has(jsonPath)) continue; // 声明包含但文件缺失 → 调用方记 missingSections
    jsonTargets.set(jsonPath, id as SectionId);
    buffered.add(jsonPath); // JSON 载荷随同一次解压一起拿下，不再为它单独 inflate 一遍
  }

  return {
    names, presentNames, fileTargets, byPrefix, buffered, jsonTargets,
    undeclaredSamples, declaredJsonSections, unsupportedSections,
  };
}

/**
 * 把一条条目解成整块 Buffer（`readEntryStream` 逐块消费）。
 *
 * 只服务**大条目**（> `SYNC_INFLATE_MAX`）：小条目走同步 `readEntry` 快 6 倍（实测见该常量）。
 * 为什么按声明大小预分配：块数组 + `Buffer.concat` 会瞬时占 2× 条目字节；`inflateEntry` 的
 * `acceptMeta` 会强制「实际 == 声明」，所以正常条目正好一次分配、零拷贝收尾。
 * 为什么不复用 `readEntryToFile` 的 onChunk：那条路要落盘，`collectEntry` 不落盘（旁路消费者
 * 走 `MergedExtractionInput.tap`，与这里的两条读取路径平级）。
 */
async function collectEntry(archive: ZipArchive, name: string, declared: number): Promise<Uint8Array> {
  let buf = Buffer.allocUnsafe(declared > 0 ? declared : INITIAL_COLLECT_BYTES);
  let filled = 0;
  // 必须消费到流结束：`readEntryStream` 的生产侧在队列满时会等消费者（提前 break 会挂住 inflate）。
  for await (const chunk of archive.readEntryStream(name)) {
    if (filled + chunk.length > buf.length) {
      const grown = Buffer.allocUnsafe(Math.max(buf.length * 2, filled + chunk.length));
      buf.copy(grown, 0, 0, filled);
      buf = grown;
    }
    chunk.copy(buf, filled);
    filled += chunk.length;
  }
  return filled === buf.length ? buf : buf.subarray(0, filled);
}

/**
 * 提取 + 完整性校验的**唯一**入口：一次遍历同时产出「给 extract 的整条 Buffer / 落盘文件」
 * 与「给 integrity 的增量摘要」。
 */
export async function extractSectionsMerged(input: MergedExtractionInput): Promise<MergedExtraction> {
  const { archive, manifest, checksums, externalDir, externalizable, msg } = input;
  const yieldEvery = input.yieldEvery ?? YIELD_EVERY;
  const syncInflateMax = input.syncInflateMax ?? SYNC_INFLATE_MAX;
  const jsonMaxBytes = input.jsonMaxBytes ?? BACKUP_SECTION_JSON_MAX_BYTES;
  const knownIds: ReadonlySet<string> = new Set<string>(input.knownSectionIds ?? SECTION_IDS);
  const entries = archive.entries();
  const plan = planScan(entries, manifest, externalDir, externalizable, knownIds);
  /** 表存在且非空才做正向校验 —— 旧实现同样如此（空表 ⇒ 一次整包解压都不做）。 */
  const verifying = checksums !== null && Object.keys(checksums).length > 0;

  const digests = new Map<string, string>();
  /** 只暂存 JSON 载荷字节（随取随解析随释放）；文件字节直接进 `fileData`，不额外留一份。 */
  const captured = new Map<string, Uint8Array>();
  const fileData = new Map<SectionId, FilesSection['files']>();
  const externalEntries = new Map<string, { path: string; size: number }>();
  const externalSectionIds = new Set<SectionId>();
  const resident = new ResidentBudget(msg);
  let firstReadFailure: unknown = null;
  let processed = 0;
  /** 上次让出以来同步 inflate 的累计字节（size 加权切片，见 `SYNC_SLICE_BYTES`）。 */
  let syncBytes = 0;

  const pushFile = (section: SectionId, entry: FilesSection['files'][number]): void => {
    const list = fileData.get(section);
    if (list === undefined) fileData.set(section, [entry]);
    else list.push(entry);
  };

  /**
   * 只把「归档读取」纳入失败记录：内存预算（`ResidentBudget.add`）等判定必须在当场抛出，
   * 不能被推迟到扫完之后（否则 2 GiB 包会先扫完全部条目才拒绝）。
   */
  const readOrRecord = async <T>(name: string, read: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await read();
    } catch (err) {
      // 与旧 integrity 同口径：读不出来的条目当 missing（不在 digests 里），继续扫完
      digests.delete(name);
      captured.delete(name);
      if (firstReadFailure === null) firstReadFailure = err;
      return undefined;
    }
  };

  for (const meta of entries) {
    const name = meta.name;
    // 结构文件不参与正向校验（旧 scanArchiveIntegrity 的口径：manifest 与校验表自身不入表）
    if (name === MANIFEST_FILE || name === CHECKSUMS_FILE) continue;
    const target = plan.fileTargets.get(name);
    // 旁路消费者只对文件分区条目开口（与咨询侧原来的扫描面同一份判据）；json / digest-only
    // 条目不会被喂，所以这里不能放宽成「所有条目」。
    const tapSink = target !== undefined && input.tap != null ? input.tap.begin(name, meta.uncompressedSize) : null;
    if (target?.externalPath !== undefined) {
      const dest = target.externalPath;
      const written = await readOrRecord(name, () => archive.readEntryToFile(
        name, dest, STREAM_CHUNK_BYTES, tapSink === null ? undefined : (chunk) => { tapSink.push(chunk); },
      ));
      if (written !== undefined) {
        externalEntries.set(target.rel, { path: dest, size: written.size });
        externalSectionIds.add(target.section);
        resident.add(Math.min(written.size, EXTERNAL_ENTRY_THRESHOLD));
        pushFile(target.section, {
          relativePath: target.rel, data: new Uint8Array(0), contentHash: written.sha256,
        });
        if (verifying) digests.set(name, written.sha256);
      }
    } else if (plan.buffered.has(name)) {
      // 小条目走同步 inflate（快 6 倍，见 `SYNC_INFLATE_MAX` 的实测），大条目走流式拼接；
      // 两条路径产出的 bytes 与 `sha256Hex(bytes)` 完全一致（`analyzer-integrity.test.ts` 有对照）。
      const sync = meta.uncompressedSize <= syncInflateMax;
      const bytes = await readOrRecord(name, () => (sync
        ? Promise.resolve(archive.readEntry(name))
        : collectEntry(archive, name, meta.uncompressedSize)));
      if (bytes !== undefined) {
        const sha = sha256Hex(bytes);
        if (verifying) digests.set(name, sha);
        if (plan.jsonTargets.has(name)) captured.set(name, bytes);
        if (target !== undefined) {
          resident.add(bytes.length);
          pushFile(target.section, { relativePath: target.rel, data: bytes, contentHash: sha });
          tapSink?.push(bytes);
        }
      }
      if (sync) syncBytes += meta.uncompressedSize;
    } else if (verifying) {
      const digest = await readOrRecord(name, () => archive.readEntryDigest(name));
      if (digest !== undefined) digests.set(name, digest.sha256);
    }
    // 不管读出成败都要收尾：`end()` 把最后一段不够一片的行刷出去，读失败也保持 sink 干净
    // （那种情况上层会因完整性/首读失败整体抛出，融合路径退回「咨询自己读」的老路）。
    tapSink?.end();
    processed += 1;
    // T3#5：每 64 条**或**累计 8 MiB 同步解压就让出一次（`setImmediate` 走 macrotask，
    // 定时器/IO 都能插进来）；两条判据都保留 —— 小条目靠条数，大条目靠字节数。
    if (processed % yieldEvery === 0 || syncBytes >= SYNC_SLICE_BYTES) {
      syncBytes = 0;
      await new Promise<void>((resolve) => { setImmediate(resolve); });
    }
  }

  const integrity: ChecksumVerifyResult = verifying && checksums !== null
    ? verifyChecksumsByDigest(digests, checksums)
    : { ok: true, mismatches: [], missing: [] };
  // ① 完整性不符优先（T3#3）：这里是 `import.integrityFailed` 的唯一出口，文案与旧实现逐字一致。
  if (!integrity.ok) {
    throw new Error(msg('import.integrityFailed', {
      entries: [...integrity.mismatches, ...integrity.missing].map((m) => `"${m}"`).join(', '),
    }));
  }

  /* ---------------- 分区装配（顺序 = manifest 序，与旧实现同） ---------------- */
  const sections = new Map<SectionId, unknown>();
  const unsupportedVersions: { section: SectionId; version: number }[] = [];
  const warnings: string[] = [];
  const unsupported = new Set<string>(plan.unsupportedSections);
  for (const [sectionId, enabled] of Object.entries(manifest.sections) as [string, boolean][]) {
    if (!enabled || unsupported.has(sectionId) || !knownIds.has(sectionId)) continue;
    const id = sectionId as SectionId;
    if (isFileSection(id)) {
      sections.set(id, { version: 1, files: fileData.get(id) ?? [] });
      continue;
    }
    const jsonPath = SECTION_JSON_PATHS[id];
    if (jsonPath === undefined) continue; // secrets 分区无 JSON 文件
    if (!plan.presentNames.has(jsonPath)) continue;
    const bytes = captured.get(jsonPath);
    captured.delete(jsonPath); // 解析后立刻释放（大 settings.json 不留在内存里等下一次遍历）
    let data: unknown;
    if (bytes !== undefined) {
      data = parseJsonSafe(Buffer.from(bytes).toString('utf8'), { maxBytes: jsonMaxBytes });
    } else {
      // 只有「同一条目已被落盘旁路消费」这种理论上不可达的形态才会走到这里：退回整条读取，
      // 错误文案与旧实现一致（读失败 ⇒ `import.sectionParseFailed`）。
      try {
        data = archive.readEntryJson(jsonPath, jsonMaxBytes);
      } catch (err) {
        throw new Error(msg('import.sectionParseFailed', {
          section: id, reason: err instanceof Error ? err.message : String(err),
        }));
      }
    }
    // G-05：分区数据 version 高于本版本支持的 1 → 跳过该分区（warning，不阻断整个 bundle）。
    // 判定前置在此（不改 schema/config.ts 的校验语义）：只有「数字且 > 1」才跳过；
    // version < 1、非数字或缺失仍交由 validateSectionData 记硬错误（数据损坏语义不变）。
    const rawVersion = (data !== null && typeof data === 'object')
      ? (data as Record<string, unknown>)['version']
      : undefined;
    if (typeof rawVersion === 'number' && rawVersion > 1) {
      unsupportedVersions.push({ section: id, version: rawVersion });
      warnings.push(msg('import.unsupportedSectionVersion', { section: id, version: String(rawVersion) }));
      continue;
    }
    const issues = validateSectionData(id, data);
    const errors = issues.filter((i) => i.severity === 'error');
    if (errors.length > 0) {
      throw new Error(msg('import.sectionInvalid', {
        section: id, issues: errors.map((e) => e.message).join('; '),
      }));
    }
    sections.set(id, data);
  }

  /* ---------------- 反向核对：包内带着内容、manifest 却没声明（两个方向） ---------------- */
  const undeclared = new Map<SectionId, string[]>(plan.undeclaredSamples);
  // t41 / R1：**JSON 载荷**方向同样要核对。文件方向已在上面的分桶里同时完成（零额外遍历）；
  // JSON 路径按**整条命中**判定，与文件前缀匹配互不干扰。
  for (const [sectionId, jsonPath] of JSON_PATH_ENTRIES) {
    if (plan.declaredJsonSections.has(sectionId)) continue; // 已声明 → 不冤枉
    if (!plan.presentNames.has(jsonPath)) continue; // 包内没有该载荷 → 不误报
    const sample = undeclared.get(sectionId) ?? [];
    if (sample.length < MAX_SAMPLES) sample.push(jsonPath);
    undeclared.set(sectionId, sample);
  }
  if (undeclared.size > 0) {
    const ids = [...undeclared.keys()];
    warnings.push(msg('import.undeclaredSectionContent', {
      sections: ids.join(', '),
      entries: ids.flatMap((id) => undeclared.get(id) ?? []).map((name) => '"' + name + '"').join(', '),
    }));
  }
  // 未知分区汇总告警（放在版本告警之后：一条消息列出全部被跳过的未知分区）
  if (plan.unsupportedSections.length > 0) {
    warnings.push(msg('import.unsupportedSections', { sections: plan.unsupportedSections.join(', ') }));
  }

  // ③ 走到这里说明完整性通过、分区也解析成功 —— 现在才允许原始读取失败发声音。
  if (firstReadFailure !== null) throw firstReadFailure;

  return {
    sections,
    unsupportedSections: plan.unsupportedSections,
    unsupportedVersions,
    warnings,
    externalEntries,
    externalSectionIds,
    integrity,
    // 反向覆盖只出条目名，文案统一由 analyzeImport 发一条（RV1-F11：同一事实不重复告警）。
    unverified: scanUnverifiedEntries(plan.names, checksums),
    integrityWarnings: verifying ? [] : [msg('import.checksumsMissing')],
    digests,
  };
}
