/**
 * ZIP 读写封装：node:zlib（deflate raw）+ 自实现 CRC32，零依赖。
 * **ZIP 安全的第一道防线，且默认为最严版本**（规范 §19）：
 *   - 条目名 isPathSafe（拒绝 ../、绝对路径、盘符、UNC、NUL）
 *   - 重复条目名拒绝（防读取歧义）、symlink 条目拒绝（external attrs 的 S_IFLNK）
 *   - 本地文件头越界检查（localOffset + 30 必须落在 ZIP 内）
 *   - 条目数 / 压缩体积 / 解压体积 / 单条 / 压缩比（zip bomb）上限（唯一来源 DEFAULT_ZIP_SAFETY_LIMITS）
 *   - 写出侧条目数上限与读侧同源（assertZipEntryCount），杜绝「导出成功却导不回」
 *   - 解压时逐条 CRC32 与尺寸校验，损坏即整体拒绝
 * 解压只允许写入受控目标目录（safeExtract），绝不落任意路径。
 * security/zip-security.ts 只在其上做解压落盘强化（lstat 复查 + 失败清理）与可执行名告警，
 * 不再复制解析器 —— 默认值（未注入 parseZipOverride）即具备上述全部强化检查。
 */
import { createHash, randomBytes } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { parseJsonSafe } from './json.ts';
import { isPathSafe, isSameOrChild } from './paths.ts';
import { utilsMsg } from './messages-utils.ts';

export interface ZipEntryMeta {
  name: string;
  method: number; // 0=store, 8=deflate
  compressedSize: number;
  uncompressedSize: number;
  crc32: number;
  isDirectory: boolean;
  /** 本地文件头在 ZIP 字节流中的偏移 */
  localOffset: number;
}

export interface ZipSafetyLimits {
  maxEntries?: number;
  maxTotalBytes?: number;      // 解压后累计字节上限
  maxCompressedBytes?: number; // ZIP 内压缩数据累计上限
  maxSingleBytes?: number;     // 单条目解压后上限
  maxRatio?: number;           // 单条目解压/压缩比上限（zip bomb 检测）
}

export const DEFAULT_ZIP_SAFETY_LIMITS: Required<ZipSafetyLimits> = {
  maxEntries: 10_000,
  maxTotalBytes: 500 * 1024 * 1024,
  maxCompressedBytes: 200 * 1024 * 1024,
  maxSingleBytes: 100 * 1024 * 1024,
  maxRatio: 200,
};

/** 整包上限：2 GiB（`BUNDLE_ZIP_LIMITS` 的单一事实源，也是各闸门注释里的引用点）。 */
export const BUNDLE_MAX_BYTES = 2 * 1024 * 1024 * 1024;
/**
 * 解压数据累计上限 = 2 GiB + 64 MiB。
 *
 * 为什么不是 2 GiB：整包上限说的是 **ZIP 文件字节数**，而解压总量 = 包内各条目明文之和。
 * 一个 2 GiB 的包必然包含 payload 2 GiB **加上** manifest / checksums / 元数据，所以解压累计
 * 一定略超 2 GiB（实测 2 GiB payload 包：payload 2 147 483 648 B + 元数据若干 KB）。
 * 64 MiB 也给「多条目 + 元数据」的 2 GiB 包留足余量，同时仍然挡住真·解压炸弹（200× 上限
 * 由 `maxRatio` 守，条目数由 `maxEntries` 守）。
 */
export const BUNDLE_MAX_TOTAL_BYTES = BUNDLE_MAX_BYTES + 64 * 1024 * 1024;
/**
 * 压缩数据累计上限 = 2 GiB + 64 MiB。
 *
 * 为什么不是 2 GiB：deflate 对**不可压缩**数据会略微膨胀（每 64 KiB 块 5 B + 头），实测
 * 2 GiB 随机 payload 的单条目包 2 148 139 857 B（比明文多 656 209 B ≈ +0.03%）。把压缩闸也钉在
 * 2 GiB 会让「2 GiB 的包」在 parse 阶段就被拒（`compressedTotalExceeded`），而解压侧闸才是
 * 真正限制内存的那道。64 MiB 覆盖 2 GiB 级包的全部膨胀余量，仍能挡住「压缩流远大于声明」的怪包。
 */
export const BUNDLE_MAX_COMPRESSED_BYTES = BUNDLE_MAX_BYTES + 64 * 1024 * 1024;

/**
 * 本插件**备份包**这条路径专用的 ZIP 限额（导出写侧 / 导入读侧 / 加密容器解锁共用）。
 *
 * 为什么另立一份而不是改 `DEFAULT_ZIP_SAFETY_LIMITS`：后者是「外部来源 ZIP」的读侧默认值 ——
 * 市场包（`market/prepare.ts`、`market/security.ts`）、恢复包、外部来源合成（`consult-source.ts`）、
 * CLI 审计都靠它守 500/200/100 MiB。把这些外部包一起放宽到 2 GiB 等于单方面扩大攻击面，
 * 而本插件自己的备份包是**用户自己的数据、由自己导出**，才有「整包 2 GiB」的需求。
 *
 * 三个值的取法（缺一条都会把 >256 MiB 的包判死）：
 *  - `maxTotalBytes`：解压后累计 —— 2 GiB 包 = payload + 元数据，必然略超 2 GiB（留 64 MiB）；
 *  - `maxCompressedBytes`：ZIP 内压缩数据累计 —— 旧值 200 MiB 必拒；2 GiB 级包再留 64 MiB 膨胀余量；
 *  - `maxSingleBytes`：单条目解压后上限 —— 单个大会话日志可超 100 MiB。
 * `maxEntries` / `maxRatio` **不动**（zip bomb 防护靠这两条，与体积上限无关）。
 */
export const BUNDLE_ZIP_LIMITS: ZipSafetyLimits = {
  maxTotalBytes: BUNDLE_MAX_TOTAL_BYTES,
  maxCompressedBytes: BUNDLE_MAX_COMPRESSED_BYTES,
  maxSingleBytes: BUNDLE_MAX_BYTES,
};

export class ZipSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipSafetyError';
  }
}

/* ---------------- CRC32（表驱动） ---------------- */

let crcTable: Uint32Array | null = null;
function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  crcTable = table;
  return table;
}

export function crc32(data: Uint8Array): number {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = table[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/* ---------------- 写入 ---------------- */

function dosDateTime(): { time: number; date: number } {
  const now = new Date();
  const time = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const date = (((now.getFullYear() - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);
  return { time, date };
}

export interface ZipWriteEntry { name: string; data: Uint8Array; }

/**
 * 写出前校验条目数（导出侧上限）。
 * - **写侧上限恒不高于读侧默认上限**（t36）：`limits.maxEntries` 只允许**收紧**，传入更大的值会被
 *   钳到 `DEFAULT_ZIP_SAFETY_LIMITS.maxEntries`。改动前只与 UInt16 物理上限取 min，于是显式传
 *   `maxEntries: 20_000` 的调用方能写出 10001 条的 ZIP —— 而默认读侧解析器（10_000）必然拒绝它，
 *   即「导出成功却导不回」（市场通道的测试此前正是靠这个不对称缺口构造样本）。
 * - 再与 UInt16 物理上限取 min：EOCD 的条目数字段只有 16 位，越过它会落到
 *   `Buffer.writeUInt16LE` 的裸 RangeError（无上下文、非 ZipSafetyError）。当前 10_000 < 0xFFFF，
 *   故该项**恒由读侧上限先行决定** —— 但它**不是死代码，勿删**：保留为防御性第二因子，万一读侧
 *   默认上限被调高到 16 位之上，仍不会写出物理上非法的 ZIP（该大小关系由 zip.test.ts 的
 *   `ZIP_MAX_WRITABLE_ENTRIES > DEFAULT_ZIP_SAFETY_LIMITS.maxEntries` 断言钉住）。
 * - 超限抛 ZipSafetyError（可读文案，含实际条目数与上限）。
 */
export function assertZipEntryCount(count: number, limits: ZipSafetyLimits = {}): void {
  const readSideMax = DEFAULT_ZIP_SAFETY_LIMITS.maxEntries;
  const max = Math.min(limits.maxEntries ?? readSideMax, readSideMax, ZIP_MAX_WRITABLE_ENTRIES);
  if (count > max) {
    throw new ZipSafetyError(
      utilsMsg('utils.zip.entryCountWriteExceeded', { count, max }),
    );
  }
}

/* ---------------- 写出侧布局片段（zipToBuffer 与 writeZip 共用，避免两份布局漂移） ----------------
 * 三条 helper 的字段写入顺序与取值**必须与历史 zipToBuffer 逐字一致** —— 产物格式是对外契约
 * （docs/contracts/bundle-format-v1.md），zip.test.ts 有一条「zipToBuffer 与 writeZip 产物等价」的用例钉住。 */

/** 本地文件头（30 字节；不含紧随其后的文件名与压缩数据）。 */
function buildLocalHeader(nameLen: number, crc: number, compressedSize: number, size: number, time: number, date: number): Buffer {
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6); // UTF-8 文件名
  local.writeUInt16LE(8, 8);     // deflate
  local.writeUInt16LE(time, 10);
  local.writeUInt16LE(date, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(compressedSize, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(nameLen, 26);
  local.writeUInt16LE(0, 28);
  return local;
}

/** 中央目录记录（46 字节；不含紧随其后的文件名）。 */
function buildCentralHeader(nameLen: number, crc: number, compressedSize: number, size: number, offset: number, time: number, date: number): Buffer {
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0);
  cen.writeUInt16LE(20, 4);
  cen.writeUInt16LE(20, 6);
  cen.writeUInt16LE(0x0800, 8);
  cen.writeUInt16LE(8, 10);
  cen.writeUInt16LE(time, 12);
  cen.writeUInt16LE(date, 14);
  cen.writeUInt32LE(crc, 16);
  cen.writeUInt32LE(compressedSize, 20);
  cen.writeUInt32LE(size, 24);
  cen.writeUInt16LE(nameLen, 28);
  cen.writeUInt16LE(0, 30);
  cen.writeUInt16LE(0, 32);
  cen.writeUInt16LE(0, 34);
  cen.writeUInt16LE(0, 36);
  cen.writeUInt32LE(0, 38);
  cen.writeUInt32LE(offset, 42);
  return cen;
}

/** 中央目录结束记录 EOCD（22 字节）。 */
function buildEocd(entryCount: number, cdSize: number, cdOffset: number): Buffer {
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entryCount, 8);
  eocd.writeUInt16LE(entryCount, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20);
  return eocd;
}

/**
 * 异步 deflate（t46）：交给 libuv 线程池，**不阻塞事件循环**。
 * 与 `zlib.deflateRawSync` 是同一 zlib 实现、同一默认参数（level/chunkSize 等均取缺省），
 * 因此对同一输入产出**逐字节相同**的压缩流 —— 这是「格式不变」的前提，由 zip.test.ts 的等价用例钉住。
 */
function deflateRawAsync(data: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zlib.deflateRaw(data, (err, out) => { if (err) reject(err); else resolve(out); });
  });
}

/**
 * 异步 inflate（读侧）：与 `zlib.inflateRawSync` 是同一 zlib 实现、同一 `maxOutputLength` 语义，
 * 但交给 libuv 线程池 —— 读侧唯一的整段阻塞点就在这里（导入时逐条校验全部条目）。
 */
function inflateRawAsync(data: Buffer, maxOutputLength: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zlib.inflateRaw(data, { maxOutputLength }, (err, out) => { if (err) reject(err); else resolve(out); });
  });
}

/** 组装 ZIP 字节（全部条目 method=8 deflate，UTF-8 文件名，含中央目录与 EOCD）。
 *  `limits.maxEntries` 缺省 = 读侧默认上限（10_000），且**只允许收紧**：传入更大值会被钳到该上限，
 *  确保产物恒能被默认解析器读回（t36）。 */
export function zipToBuffer(entries: ZipWriteEntry[], limits: ZipSafetyLimits = {}): Uint8Array {
  assertZipEntryCount(entries.length, limits);
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const { time, date } = dosDateTime();

  for (const entry of entries) {
    if (!isPathSafe(entry.name)) {
      throw new ZipSafetyError(utilsMsg('utils.zip.unsafeEntryNameWrite', { name: entry.name }));
    }
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const compressed = zlib.deflateRawSync(data);
    const crc = crc32(data);

    const local = buildLocalHeader(nameBuf.length, crc, compressed.length, data.length, time, date);
    chunks.push(local, nameBuf, compressed);
    central.push(buildCentralHeader(nameBuf.length, crc, compressed.length, data.length, offset, time, date), nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const cd = Buffer.concat(central);
  return Buffer.concat([...chunks, cd, buildEocd(entries.length, cd.length, offset)]);
}

/**
 * 写出 ZIP 文件（t46：**流式 + 异步压缩**）。
 *
 * 改动前是 `zipToBuffer(entries) → atomicWriteFile(zipPath, buf)`，两个已复核的问题：
 *  1. **整块驻留**：整个 ZIP（本地头 + 压缩数据 + 中央目录）先拼进内存再落盘 —— 输入 N 字节时
 *     峰值约 3N（entries 本身 + chunks 数组 + Buffer.concat 的成品），大 home 下即「整块载荷同时驻留」；
 *  2. **阻塞事件循环**：deflateRawSync 是全仓唯一的同步压缩点（本机 32MB 夹具实测阻塞 583ms）。
 * 现在：逐条 `await deflateRaw`（libuv 线程池）→ 顺序写入**目标同目录的 tmp 文件**，内存里只留中央目录
 * 与当前这一条；全部写完 fsync 后 rename 原子发布。
 *
 * 原子性与权限语义与改动前的 atomicWriteFile 一致：同目录 tmp → fsync → rename（带重试）→
 * 父目录 best-effort fsync；目标已存在则继承其权限位，并跟随符号链接（等价 symlink:'follow'）。
 * 未直接复用 atomic-write.ts：它不在 t46 inScope，且只接受「整块字节」、不支持流式写入。
 *
 * 限额口径与 zipToBuffer 完全相同（assertZipEntryCount：写侧上限恒 ≤ 读侧上限）。
 */
export async function writeZip(zipPath: string, entries: ZipWriteEntry[], limits: ZipSafetyLimits = {}): Promise<void> {
  assertZipEntryCount(entries.length, limits);
  // 先全量校验条目名：不安全的名字在**落任何字节之前**拒绝（与 zipToBuffer 的拒绝顺序一致）
  const prepared = entries.map((entry) => {
    if (!isPathSafe(entry.name)) throw new ZipSafetyError(utilsMsg('utils.zip.unsafeEntryNameWrite', { name: entry.name }));
    return {
      nameBuf: Buffer.from(entry.name, 'utf8'),
      data: Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data),
    };
  });

  const { time, date } = dosDateTime();
  // 跟随符号链接（等价 atomic-write 的 symlink:'follow'）：已有链接指向哪就写哪
  let target = zipPath;
  try { target = await fs.realpath(zipPath); } catch { /* 目标尚不存在 → 用原路径 */ }
  const dir = path.dirname(target);
  await fs.mkdir(dir, { recursive: true });
  const existing = await fs.stat(target).catch(() => null);
  const tmp = path.join(dir, path.basename(target) + '.tmp-' + process.pid.toString(36) + '-' + randomBytes(6).toString('hex'));

  const central: Buffer[] = [];
  let offset = 0;
  let handle: Awaited<ReturnType<typeof fs.open>> | null = null;
  try {
    handle = await fs.open(tmp, 'wx', existing?.mode ?? 0o666);
    for (const item of prepared) {
      // 异步压缩：不阻塞事件循环；与 deflateRawSync 同参数同输出
      const compressed = await deflateRawAsync(item.data);
      const crc = crc32(item.data);
      const local = buildLocalHeader(item.nameBuf.length, crc, compressed.length, item.data.length, time, date);
      // FileHandle.writeFile 从当前位置顺序写入（多次调用即追加），无需自己处理部分写
      await handle.writeFile(local);
      await handle.writeFile(item.nameBuf);
      await handle.writeFile(compressed);
      central.push(buildCentralHeader(item.nameBuf.length, crc, compressed.length, item.data.length, offset, time, date), item.nameBuf);
      offset += local.length + item.nameBuf.length + compressed.length;
    }
    const cd = Buffer.concat(central);
    await handle.writeFile(cd);
    await handle.writeFile(buildEocd(prepared.length, cd.length, offset));
    await handle.sync();
    await handle.close();
    handle = null;
    await publishTmp(tmp, target);
  } catch (err) {
    if (handle !== null) { try { await handle.close(); } catch { /* 关闭失败不掩盖原始错误 */ } }
    try { await fs.rm(tmp, { force: true }); } catch { /* 尽力清理；原错误优先 */ }
    throw err;
  }
  // 父目录 fsync（POSIX 强持久化；Windows 上打开目录句柄会失败 → 直接跳过）
  try {
    const dh = await fs.open(dir, 'r');
    try { await dh.sync(); } finally { await dh.close(); }
  } catch { /* best-effort，与 atomic-write 的 fsyncDir 同姿态 */ }
}

/** tmp → 目标的原子发布（rename）；Windows 上杀毒/索引器短暂占用会 EBUSY/EPERM，故重试几次。 */
async function publishTmp(tmp: string, target: string): Promise<void> {
  let delay = 25;
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(tmp, target);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      const retriable = code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
      if (attempt >= 2 || !retriable) throw err;
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay *= 2;
    }
  }
}

/* ---------------- 写出侧体积复核（extras 计划 §3h / RT4-2） ---------------- */

/** 写侧复核的跳过原因码（机器码；人不读这些串，界面/报告按码翻译）。 */
export type ZipBudgetSkipReason =
  | 'single-too-large'
  | 'ratio-too-high'
  | 'compressed-total-too-large'
  | 'uncompressed-total-too-large'
  | 'too-many-entries';

/** 一个被写侧复核剔除的**预算单元**（单元原子：任一条超限则整单元不进包）。 */
export interface ZipBudgetSkip {
  /** 触发剔除的代表条目名（`name` 原样，调用方按需剥前缀） */
  name: string;
  /** 该条目所属的预算单元（`unitOf` 的返回值） */
  unit: string;
  /** 该单元原始字节合计 */
  bytes: number;
  /** 原因码 */
  reason: ZipBudgetSkipReason;
}

/** `planZipWrite` 的产出 = 保留的条目 + 剔除清单 + 复核后的累计量。 */
export interface ZipWritePlan {
  kept: ZipWriteEntry[];
  skipped: ZipBudgetSkip[];
  /** 保留条目的解压后累计字节 */
  bytes: number;
  /** 保留条目的压缩数据累计字节 */
  compressedBytes: number;
}

/** 条目 → 预算单元；返回 `undefined` 表示该条目**不受预算约束**（既有分区用这个形态）。 */
export type ZipUnitOf = (name: string) => string | undefined;

/**
 * 写侧预算复核（计划 §3h / RT4-2）：把「默认解析器读不回」的单元在**组装 manifest / checksums
 * 之前**剔掉，让包仍然可交付、可 `parseZip` 读回。
 *
 * 为什么需要一次额外的压缩度量：压缩比只有压完才知道，而 manifest 与 checksums 必须在写盘前定稿
 * （读侧按 checksums 逐条校验，少一条就是坏包）。代价 = 被复核的条目压缩两遍（本函数度量一遍、
 * `writeZip` 写一遍）；调用方**只在本包真的含 extras 条目时**才调用，既有分区零开销。
 *
 * 边界语义（三条，缺一条就会改坏既有行为）：
 *  1) `unitOf(name) === undefined` 的条目**永不剔除**，但仍计入累计体积 / 条目数 —— 否则
 *     「别的分区已经吃满 500 MiB」会被复核当成 0，再把 extras 塞进去凑出读不回的包；
 *  2) 单元原子：单元内任一条超限 ⇒ 整单元剔除（与 `FileCollectionAdapter` 的字节闸门同口径）；
 *  3) 上限 = `DEFAULT_ZIP_SAFETY_LIMITS` 叠加调用方 `limits`（`...DEFAULT, ...limits` 覆盖式合并）：
 *     读侧必须用**同一份** `limits` 才读得回 —— 本插件备份包传 `BUNDLE_ZIP_LIMITS`，
 *     外部来源（市场包 / 恢复包 / 审计）保持 DEFAULT。
 */
export async function planZipWrite(
  entries: ZipWriteEntry[],
  limits: ZipSafetyLimits = {},
  unitOf: ZipUnitOf = () => undefined,
): Promise<ZipWritePlan> {
  const max = { ...DEFAULT_ZIP_SAFETY_LIMITS, ...limits };
  interface Group { unit: string | undefined; items: ZipWriteEntry[]; sizes: number[]; compressed: number[]; bytes: number }
  const groups: Group[] = [];
  const byUnit = new Map<string, Group>();
  for (const entry of entries) {
    const unit = unitOf(entry.name);
    if (unit === undefined) {
      groups.push({ unit: undefined, items: [entry], sizes: [], compressed: [], bytes: 0 });
      continue;
    }
    let group = byUnit.get(unit);
    if (group === undefined) {
      group = { unit, items: [], sizes: [], compressed: [], bytes: 0 };
      byUnit.set(unit, group);
      groups.push(group);
    }
    group.items.push(entry);
  }
  // 度量：逐条压缩只为拿 compressedSize，压缩结果**不留存**（否则整包驻留内存，退回到 t46 之前）
  for (const group of groups) {
    for (const item of group.items) {
      const data = Buffer.isBuffer(item.data) ? item.data : Buffer.from(item.data);
      group.sizes.push(data.length);
      group.bytes += data.length;
      group.compressed.push((await deflateRawAsync(data)).length);
    }
  }

  const kept: ZipWriteEntry[] = [];
  const skipped: ZipBudgetSkip[] = [];
  let bytes = 0;
  let compressedBytes = 0;
  let count = 0;
  for (const group of groups) {
    const unitBytes = group.bytes;
    const unitCompressed = group.compressed.reduce((sum, n) => sum + n, 0);
    let reason: ZipBudgetSkipReason | null = null;
    let index = 0;
    if (group.unit !== undefined) {
      for (let i = 0; i < group.items.length; i += 1) {
        const size = group.sizes[i] ?? 0;
        const compressed = group.compressed[i] ?? 0;
        if (size > max.maxSingleBytes) { reason = 'single-too-large'; index = i; break; }
        if (compressed > 0 && size / compressed > max.maxRatio) { reason = 'ratio-too-high'; index = i; break; }
      }
      if (reason === null) {
        if (count + group.items.length > max.maxEntries) reason = 'too-many-entries';
        else if (bytes + unitBytes > max.maxTotalBytes) reason = 'uncompressed-total-too-large';
        else if (compressedBytes + unitCompressed > max.maxCompressedBytes) reason = 'compressed-total-too-large';
      }
    }
    if (reason !== null && group.unit !== undefined) {
      const sample = group.items[index] ?? group.items[0]!;
      skipped.push({ name: sample.name, unit: group.unit, bytes: unitBytes, reason });
      continue;
    }
    for (const item of group.items) kept.push(item);
    bytes += unitBytes;
    compressedBytes += unitCompressed;
    count += group.items.length;
  }
  return { kept, skipped, bytes, compressedBytes };
}

/* ---------------- 读取 ---------------- */

const EOCD_SIG = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
/** 尾窗大小：EOCD（22 B）+ ZIP 注释上限（65535 B）。 */
const EOCD_SCAN_BYTES = 22 + 65535;
const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
/** Unix 文件类型掩码（中央目录 external attrs 的高 16 位） */
const S_IFMT = 0xf000;
/** 符号链接（ZIP 内 symlink 条目是逃逸向量：解压后可能指向 destDir 之外） */
const S_IFLNK = 0xa000;
/**
 * 单个 ZIP 的条目数物理上限：EOCD 条目数字段是 UInt16（任何限额都不得越过它）。
 *
 * ⚠ **不要当死代码删除**（t36 复核意见）：读侧默认上限 10_000 < 0xFFFF，故在 assertZipEntryCount
 * 里它当前恒不先于读侧上限生效；它是**防御性第二因子** —— 若将来有人把读侧默认上限调高越过 16 位，
 * 它仍能挡住物理非法的 ZIP。该大小关系由 zip.test.ts 的断言钉住，删它会同时红。
 */
export const ZIP_MAX_WRITABLE_ENTRIES = 0xffff;

/** 流式解压的 I/O 块大小（与单条目上限无关，只决定一次驻留多少字节）。 */
export const STREAM_CHUNK_BYTES = 64 * 1024 * 1024;

/** 增量 CRC32（与 `crc32()` 共用同一张表），供流式解压逐块累积。 */
class Crc32Stream {
  private crc = 0xffffffff;

  update(data: Uint8Array): void {
    const table = getCrcTable();
    let crc = this.crc;
    for (let i = 0; i < data.length; i++) {
      crc = table[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
    }
    this.crc = crc;
  }

  digest(): number {
    return (this.crc ^ 0xffffffff) >>> 0;
  }
}

/**
 * 极简异步队列：生产者逐块 push（带高水位背压），消费者 `for await` 逐块取。
 *
 * 为什么不用 `setTimeout` 轮询：轮询既拖慢吞吐，也会在「生产者已结束但队列非空」时
 * 制造与关闭顺序相关的偶发空等。
 */
class AsyncChunkQueue {
  private readonly items: Buffer[] = [];
  private readonly highWater: number;
  private waiter: (() => void) | null = null;
  private spacer: (() => void) | null = null;
  private closed = false;
  private failure: unknown = null;

  constructor(highWater = 2) {
    this.highWater = highWater;
  }

  async push(item: Buffer): Promise<void> {
    this.items.push(item);
    const w = this.waiter;
    this.waiter = null;
    if (w !== null) w();
    while (this.items.length >= this.highWater && !this.closed) {
      await new Promise<void>((resolve) => {
        this.spacer = resolve;
      });
    }
  }

  fail(error: unknown): void {
    this.failure = error;
    this.closed = true;
    const w = this.waiter;
    this.waiter = null;
    if (w !== null) w();
  }

  close(): void {
    this.closed = true;
    const w = this.waiter;
    this.waiter = null;
    if (w !== null) w();
  }

  async *drain(): AsyncGenerator<Buffer> {
    while (true) {
      const item = this.items.shift();
      if (item !== undefined) {
        const s = this.spacer;
        this.spacer = null;
        if (s !== null) s();
        yield item;
        continue;
      }
      if (this.closed) break;
      await new Promise<void>((resolve) => {
        this.waiter = resolve;
      });
    }
    if (this.failure !== null) throw this.failure;
  }
}

/** 内存 ZIP 归档：构造时校验全部条目名与上限；读取时逐条解压 + CRC/尺寸/比预算校验 */
export class ZipArchive {
  private readonly buf: Buffer;  private readonly metas: ZipEntryMeta[];
  readonly limits: Required<ZipSafetyLimits>;
  private totalUncompressed = 0;
  /** 已计入 `totalUncompressed` 的条目名：同一 entry 被重读时**不再**累加（见 accept 的注释）。 */
  private readonly countedEntries = new Set<string>();
  /**
   * 文件后端（`openZipFile` 构造）：整包字节**不在内存里**，每次按需从盘上读区间。
   *
   * 为什么要有它：2 GiB 包的整包 Buffer 本身就是 2 GiB 常驻，与「条目流式落盘」叠加后
   * 峰值下不来。内存后端（`parseZip`）保持不变 —— 小包（≤64 MiB）仍走它，文件后端只用于大包。
   */
  private readonly source?: { filePath: string; byteLength: number };

  constructor(buf: Uint8Array, metas: ZipEntryMeta[], limits: Required<ZipSafetyLimits>, source?: { filePath: string; byteLength: number }) {
    this.buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    this.metas = metas;
    this.limits = limits;
    if (source !== undefined) this.source = source;
  }

  /** 归档总字节（内存后端 = buffer 长度；文件后端 = 盘上文件大小）。 */
  private get byteLength(): number {
    return this.source === undefined ? this.buf.length : this.source.byteLength;
  }

  /** 文件后端标记：调用方据此决定大条目是否走落盘旁路（内存后端全在内存，无需落盘）。 */
  get isFileBacked(): boolean {
    return this.source !== undefined;
  }

  /** 读取归档内的一段原始字节（内存后端 subarray；文件后端按需 pread，不整包驻留）。 */
  private readRange(offset: number, length: number): Buffer {
    if (this.source === undefined) return this.buf.subarray(offset, offset + length);
    const fd = fsSync.openSync(this.source.filePath, 'r');
    try {
      const out = Buffer.allocUnsafe(length);
      let got = 0;
      while (got < length) {
        // 单次 `read` 的 length 必须是 int32 正数：2 GiB 压缩段（不可压缩数据）会越过 2^31-1
        // ⇒ 按 STREAM_CHUNK_BYTES 切块，否则报 `length is out of range ... Received -2146...`。
        const want = Math.min(length - got, STREAM_CHUNK_BYTES);
        const n = fsSync.readSync(fd, out, got, want, offset + got);
        if (n <= 0) break;
        got += n;
      }
      return got === length ? out : out.subarray(0, got);
    } finally {
      fsSync.closeSync(fd);
    }
  }

  /**
   * 中央目录声明的解压总量（**不读数据、不解压**）。
   *
   * 用途：内存峰值估算的真实口径是 `包字节 + Σ解压字节`，而 `maxRatio` 是**条目级**闸
   * ⇒ Σ 可达 200×包字节。只有 parse 之后的这个值才能给出上界；调用方（Analyzer）在
   * 解压任何条目之前用它做内存判据。
   */
  get declaredUncompressedTotal(): number {
    let total = 0;
    for (const meta of this.metas) total += meta.uncompressedSize;
    return total;
  }

  /**
   * 中央目录里**最大单条目**的声明解压字节（不读数据、不解压）。
   *
   * 用途：单条目解码时压缩输入与解压输出同时驻留，实测 2 GiB 单条目导入的峰值 RSS 是
   * `包字节 + Σ解压` 的 2.57×（8×256 MiB 只有 1.22×）⇒ 内存估算必须单列这一项，
   * 见 `src/core/bundle-memory.ts` 的 `BUNDLE_MEMORY_SINGLE_ENTRY_FACTOR`。
   */
  get maxEntryUncompressed(): number {
    let max = 0;
    for (const meta of this.metas) if (meta.uncompressedSize > max) max = meta.uncompressedSize;
    return max;
  }

  names(): string[] {
    return this.metas.map((m) => m.name);
  }

  entries(): ZipEntryMeta[] {
    return this.metas.map((m) => ({ ...m }));
  }

  has(name: string): boolean {
    return this.metas.some((m) => m.name === name);
  }

  /** 读取并解压单条目（带 CRC32 / 尺寸 / 体积预算 / 压缩比校验） */
  readEntry(name: string): Uint8Array {
    const meta = this.metaOf(name);
    if (meta.isDirectory) return Buffer.alloc(0);
    const raw = this.rawBytes(name, meta);
    let out: Buffer;
    if (meta.method === 0) {
      out = raw;
    } else if (meta.method === 8) {
      try {
        out = zlib.inflateRawSync(raw, { maxOutputLength: this.limits.maxSingleBytes });
      } catch (err) {
        throw new ZipSafetyError(utilsMsg('utils.zip.entryInflateFailed', { name, reason: err instanceof Error ? err.message : String(err) }));
      }
    } else {
      throw new ZipSafetyError(utilsMsg('utils.zip.unknownCompression', { name, method: meta.method }));
    }
    return this.accept(name, meta, out);
  }

  /**
   * `readEntry` 的**异步**版本：同一套判据（本地文件头 / 越界 / 尺寸 / CRC / 预算 / 压缩比），
   * 逐字节同结果，只是解压交给 libuv 线程池。
   *
   * 为什么必须有它：`inflateRawSync` 会整段阻塞事件循环 —— 实测本机 29 MiB 归档全量解压
   * 阻塞 108 ms（导入向导 analyze→plan→execute 会各来一次，大备份就是几秒的界面冻结）。
   * 导入的完整性校验是**唯一**需要逐条解压全部条目的地方，它必须走这条异步路径。
   */
  async readEntryAsync(name: string): Promise<Uint8Array> {
    const meta = this.metaOf(name);
    if (meta.isDirectory) return Buffer.alloc(0);
    const raw = this.rawBytes(name, meta);
    let out: Buffer;
    if (meta.method === 0) {
      out = raw;
    } else if (meta.method === 8) {
      try {
        out = await inflateRawAsync(raw, this.limits.maxSingleBytes);
      } catch (err) {
        throw new ZipSafetyError(utilsMsg('utils.zip.entryInflateFailed', { name, reason: err instanceof Error ? err.message : String(err) }));
      }
    } else {
      throw new ZipSafetyError(utilsMsg('utils.zip.unknownCompression', { name, method: meta.method }));
    }
    return this.accept(name, meta, out);
  }

  /** 条目元数据查找（不存在 → 抛错）。解压前后的判据由调用方共享。 */
  private metaOf(name: string): ZipEntryMeta {
    const meta = this.metas.find((m) => m.name === name);
    if (!meta) throw new ZipSafetyError(utilsMsg('utils.zip.entryMissing', { name }));
    return meta;
  }

  /** 本地文件头校验 + 定位压缩字节区间（越界 → 抛错）。 */
  private rawBytes(name: string, meta: ZipEntryMeta): Buffer {
    const lhOffset = meta.localOffset;
    const lh = this.readRange(lhOffset, 30);
    if (lh.length < 30 || lh.readUInt32LE(0) !== LOCAL_SIG) {
      throw new ZipSafetyError(utilsMsg('utils.zip.localHeaderCorrupt', { name }));
    }
    const nameLen = lh.readUInt16LE(26);
    const extraLen = lh.readUInt16LE(28);
    const dataStart = lhOffset + 30 + nameLen + extraLen;
    if (dataStart + meta.compressedSize > this.byteLength) {
      throw new ZipSafetyError(utilsMsg('utils.zip.dataOutOfRange', { name }));
    }
    return this.readRange(dataStart, meta.compressedSize);
  }

  /** 压缩字节区间起点与长度（流式读取用；与 `rawBytes` 同一套本地文件头校验）。 */
  private dataRange(name: string, meta: ZipEntryMeta): { start: number; length: number } {
    const lh = this.readRange(meta.localOffset, 30);
    if (lh.length < 30 || lh.readUInt32LE(0) !== LOCAL_SIG) {
      throw new ZipSafetyError(utilsMsg('utils.zip.localHeaderCorrupt', { name }));
    }
    const nameLen = lh.readUInt16LE(26);
    const extraLen = lh.readUInt16LE(28);
    const start = meta.localOffset + 30 + nameLen + extraLen;
    if (start + meta.compressedSize > this.byteLength) {
      throw new ZipSafetyError(utilsMsg('utils.zip.dataOutOfRange', { name }));
    }
    return { start, length: meta.compressedSize };
  }

  /** 逐条解压的公共验收：尺寸 → CRC32 → 解压总量预算 → 压缩比（zip bomb）。 */
  private acceptMeta(name: string, meta: ZipEntryMeta, size: number, crc: number): void {
    if (size !== meta.uncompressedSize) {
      throw new ZipSafetyError(utilsMsg('utils.zip.sizeMismatch', { name, actual: size, expected: meta.uncompressedSize }));
    }
    if (crc !== meta.crc32) {
      throw new ZipSafetyError(utilsMsg('utils.zip.crcMismatch', { name }));
    }

    // 累计解压量按「**不同条目**的解压后总量」记账：同一 entry 被重读（Analyzer 的完整性校验
    // 一遍 + extractSections 一遍）不应重复计入 —— 否则 `maxTotalBytes` 对整包导入的实际可用量
    // 只剩一半（2 GiB 闸对 2 GiB 包 = 必拒，实测 2047 MiB 包在第二遍就超）。
    // 重读本身的成本由 `maxRatio` 与调用次数（包内条目数）约束，不靠这条累计量兜。
    if (!this.countedEntries.has(name)) {
      this.countedEntries.add(name);
      this.totalUncompressed += size;
      if (this.totalUncompressed > this.limits.maxTotalBytes) {
        throw new ZipSafetyError(utilsMsg('utils.zip.totalUncompressedExceeded'));
      }
    }
    if (meta.compressedSize > 0) {
      const ratio = size / meta.compressedSize;
      if (ratio > this.limits.maxRatio) {
        throw new ZipSafetyError(utilsMsg('utils.zip.ratioExceeded', { name, ratio: ratio.toFixed(1) }));
      }
    }
  }

  /** 解压后的验收：尺寸 → CRC32 → 解压总量预算 → 压缩比（zip bomb）。两处解压路径共用同一套判据。 */
  private accept(name: string, meta: ZipEntryMeta, out: Buffer): Buffer {
    this.acceptMeta(name, meta, out.length, crc32(out));
    return out;
  }

  /** 压缩字节流（文件后端按需 pread；内存后端按块切）。 */
  private async *compressedChunks(meta: ZipEntryMeta, start: number, length: number, chunkBytes: number): AsyncGenerator<Buffer> {
    if (this.source === undefined) {
      for (let off = 0; off < length; off += chunkBytes) {
        yield this.buf.subarray(start + off, start + Math.min(off + chunkBytes, length));
      }
      return;
    }
    const handle = await fs.open(this.source.filePath, 'r');
    try {
      const buf = Buffer.allocUnsafe(chunkBytes);
      let off = 0;
      while (off < length) {
        const want = Math.min(chunkBytes, length - off);
        const { bytesRead } = await handle.read(buf, 0, want, start + off);
        if (bytesRead <= 0) throw new ZipSafetyError(utilsMsg('utils.zip.dataOutOfRange', { name: meta.name }));
        off += bytesRead;
        // 必须交出独立副本：`buf` 在下一轮会被覆写，而下游（Readable.from / inflate）是异步消费的。
        yield Buffer.from(buf.subarray(0, bytesRead));
      }
    } finally {
      await handle.close();
    }
  }

  /**
   * 流式解压一个条目：分块 inflate → 逐块回调（可写盘 / 算摘要），全程只驻留一个块。
   *
   * 为什么不复用 `readEntryAsync`：后者把整条解压结果放进一个 Buffer（`maxOutputLength`），
   * 2 GiB 条目就是 2 GiB 常驻 —— 这正是要压掉的峰值来源。
   *
   * `chunkBytes` 只是 I/O 块大小，与 `maxSingleBytes`（单条目总量上限）无关：
   * 输出累计超过上限即中止，绝不为「先把整条解出来再比」而放大内存。
   */
  private async inflateEntry(
    name: string,
    onChunk: (chunk: Buffer) => Promise<void> | void,
    chunkBytes = STREAM_CHUNK_BYTES,
  ): Promise<{ size: number; sha256: string }> {
    const meta = this.metaOf(name);
    const hash = createHash('sha256');
    if (meta.isDirectory) {
      this.acceptMeta(name, meta, 0, 0);
      return { size: 0, sha256: hash.digest('hex') };
    }
    const { start, length } = this.dataRange(name, meta);
    const inflate = zlib.createInflateRaw();
    const sink = new PassThrough();
    const source = Readable.from(this.compressedChunks(meta, start, length, chunkBytes));
    const done = pipeline(source, inflate, sink);
    let size = 0;
    let crc = 0xffffffff;
    let crcState: Crc32Stream | null = null;
    try {
      for await (const chunk of sink) {
        const piece = chunk as Buffer;
        size += piece.length;
        if (size > this.limits.maxSingleBytes) {
          throw new ZipSafetyError(utilsMsg('utils.zip.totalUncompressedExceeded'));
        }
        crcState ??= new Crc32Stream();
        crcState.update(piece);
        hash.update(piece);
        await onChunk(piece);
      }
      crc = crcState === null ? 0 : crcState.digest();
      await done;
    } catch (error) {
      sink.destroy();
      inflate.destroy();
      source.destroy();
      await done.catch(() => undefined);
      if (error instanceof ZipSafetyError) throw error;
      throw new ZipSafetyError(utilsMsg('utils.zip.entryInflateFailed', { name, reason: (error as Error).message }));
    }
    this.acceptMeta(name, meta, size, crc);
    return { size, sha256: hash.digest('hex') };
  }

  /** 流式解压到文件（`pipeline` 语义），返回落盘字节数与 SHA-256。 */
  async readEntryToFile(name: string, destPath: string, chunkBytes = STREAM_CHUNK_BYTES): Promise<{ size: number; sha256: string }> {
    const handle = await fs.open(destPath, 'w');
    try {
      return await this.inflateEntry(
        name,
        async (chunk) => {
          let off = 0;
          while (off < chunk.length) {
            const { bytesWritten } = await handle.write(chunk, off, chunk.length - off);
            off += bytesWritten;
          }
        },
        chunkBytes,
      );
    } finally {
      await handle.close();
    }
  }

  /** 流式解压并只返回摘要（不落盘、不留整条）：完整性校验用。 */
  async readEntryDigest(name: string, chunkBytes = STREAM_CHUNK_BYTES): Promise<{ size: number; sha256: string }> {
    return this.inflateEntry(name, () => undefined, chunkBytes);
  }

  /** 流式解压成只读块序列（调用方逐块消费；验收在流结束后做，失败即抛）。 */
  async *readEntryStream(name: string, chunkBytes = STREAM_CHUNK_BYTES): AsyncGenerator<Buffer> {
    const queue = new AsyncChunkQueue();
    const producer = this.inflateEntry(
      name,
      (chunk) => queue.push(chunk),
      chunkBytes,
    ).then(
      () => queue.close(),
      (error: unknown) => queue.fail(error),
    );
    for await (const chunk of queue.drain()) {
      yield chunk;
    }
    await producer;
  }

  readEntryText(name: string): string {
    return Buffer.from(this.readEntry(name)).toString('utf8');
  }

  /** 读取并深度保护解析 JSON 条目 */
  readEntryJson(name: string): unknown {
    return parseJsonSafe(this.readEntryText(name));
  }
}

/**
 * 解析 ZIP —— **默认即最严解析器**（无需调用方注入强化版）。
 * 安全校验：条目名 isPathSafe / 重复条目名 / symlink 条目 / 本地文件头越界 /
 * 条目数与压缩体积上限（DEFAULT_ZIP_SAFETY_LIMITS 唯一来源）。
 * 任何一项不满足即 throw ZipSafetyError（整体拒绝，不部分接受）。
 */
export function parseZip(buf: Uint8Array, limits: ZipSafetyLimits = {}): ZipArchive {
  const merged: Required<ZipSafetyLimits> = { ...DEFAULT_ZIP_SAFETY_LIMITS, ...limits };
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (b.length < 22) throw new ZipSafetyError(utilsMsg('utils.zip.tooSmall'));

  // EOCD 只会出现在末尾 22 + 65535（注释上限）字节内，所以只扫尾窗 —— 这同时避开 Node 的
  // `Buffer#lastIndexOf` 在 >2 GiB 缓冲上返回 int32 截断下标的问题：实测 2 GiB 包
  // （2148139857 B）返回 -2146827461，`< 0` 被误判成「缺少中央目录结束记录」，整包读不回。
  const eocdTail = b.subarray(Math.max(0, b.length - EOCD_SCAN_BYTES));
  const eocdRel = eocdTail.lastIndexOf(EOCD_SIG);
  const eocdIdx = eocdRel < 0 ? -1 : b.length - eocdTail.length + eocdRel;
  if (eocdIdx < 0 || eocdIdx + 22 > b.length) {
    throw new ZipSafetyError(utilsMsg('utils.zip.missingEocd'));
  }
  const totalEntries = b.readUInt16LE(eocdIdx + 10);
  const cdSize = b.readUInt32LE(eocdIdx + 12);
  const cdOffset = b.readUInt32LE(eocdIdx + 16);
  if (cdOffset + cdSize > b.length) {
    throw new ZipSafetyError(utilsMsg('utils.zip.centralDirOutOfRange'));
  }
  if (totalEntries > merged.maxEntries) {
    throw new ZipSafetyError(utilsMsg('utils.zip.entryCountReadExceeded', { count: totalEntries, max: merged.maxEntries }));
  }

  const cd = b.subarray(cdOffset, cdOffset + cdSize);
  const metas = parseCentralDirectory(cd, totalEntries, merged, b.length);
  return new ZipArchive(b, metas, merged);
}

/**
 * 解析中央目录（`parseZip` 与 `openZipFile` 共用）。
 *
 * `sizeLimit` = 整包总字节：内存后端传 buffer 长度，文件后端传盘上文件大小。
 * 它只用于 localOffset 越界判断 —— 文件后端不把整包读进内存，不能拿 buffer 长度当上界。
 */
function parseCentralDirectory(
  cd: Buffer,
  totalEntries: number,
  merged: Required<ZipSafetyLimits>,
  sizeLimit: number,
): ZipEntryMeta[] {
  const metas: ZipEntryMeta[] = [];
  /** 已见条目名：重复条目会让「按名读取」产生歧义（读取到哪一个取决于遍历顺序） */
  const seenNames = new Set<string>();
  let pos = 0;
  let compressedTotal = 0;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > cd.length) throw new ZipSafetyError(utilsMsg('utils.zip.centralEntryOutOfRange'));
    if (cd.readUInt32LE(pos) !== CENTRAL_SIG) throw new ZipSafetyError(utilsMsg('utils.zip.centralSignatureCorrupt'));
    const method = cd.readUInt16LE(pos + 10);
    const crc = cd.readUInt32LE(pos + 16);
    const compSize = cd.readUInt32LE(pos + 20);
    const uncompSize = cd.readUInt32LE(pos + 24);
    const nameLen = cd.readUInt16LE(pos + 28);
    const extraLen = cd.readUInt16LE(pos + 30);
    const commentLen = cd.readUInt16LE(pos + 32);
    const externalAttrs = cd.readUInt32LE(pos + 38);
    const localOffset = cd.readUInt32LE(pos + 42);
    const name = cd.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');

    if (!isPathSafe(name)) throw new ZipSafetyError(utilsMsg('utils.zip.unsafeEntryName', { name }));
    // —— 以下三项原属 security/zip-security.ts 的 parseZipHardened，现并入默认解析器 ——
    // （默认值即最严：未注入 parseZipOverride 的调用方不再拿到「弱版」）
    if (seenNames.has(name)) throw new ZipSafetyError(utilsMsg('utils.zip.duplicateEntryName', { name }));
    seenNames.add(name);
    if (((externalAttrs >>> 16) & S_IFMT) === S_IFLNK) {
      throw new ZipSafetyError(utilsMsg('utils.zip.symlinkEntryRejected', { name }));
    }
    if (localOffset + 30 > sizeLimit) {
      throw new ZipSafetyError(utilsMsg('utils.zip.localHeaderOutOfRange', { name }));
    }

    compressedTotal += compSize;
    if (compressedTotal > merged.maxCompressedBytes) {
      throw new ZipSafetyError(utilsMsg('utils.zip.compressedTotalExceeded'));
    }
    metas.push({
      name,
      method,
      compressedSize: compSize,
      uncompressedSize: uncompSize,
      crc32: crc,
      isDirectory: name.endsWith('/'),
      localOffset,
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return metas;
}

/**
 * 打开盘上的 ZIP：只读 **EOCD + 中央目录**，不把整包读进内存。
 *
 * 为什么需要它：2 GiB 包的整包 Buffer 本身就是 2 GiB 常驻；大包导入峰值要压到 1.5 GiB
 * 以下，整包必须先不做 Buffer。条目读取改走 `readEntryStream` / `readEntryToFile` /
 * `readEntryDigest`（分块 pread + 流式 inflate）。
 *
 * 校验项与内存后端**完全一致**（同一 `parseCentralDirectory`）：条目名安全、重复名、
 * symlink、localOffset 越界、条目数、压缩总量。`localOffset` 上界用文件大小而不是 buffer 长度。
 */
export function openZipFile(filePath: string, limits: ZipSafetyLimits = {}): ZipArchive {
  const merged: Required<ZipSafetyLimits> = { ...DEFAULT_ZIP_SAFETY_LIMITS, ...limits };
  const fd = fsSync.openSync(filePath, 'r');
  try {
    const size = fsSync.fstatSync(fd).size;
    if (size < 22) throw new ZipSafetyError(utilsMsg('utils.zip.tooSmall'));
    const readAt = (offset: number, length: number): Buffer => {
      const out = Buffer.allocUnsafe(length);
      let got = 0;
      while (got < length) {
        const want = Math.min(length - got, STREAM_CHUNK_BYTES);
        const n = fsSync.readSync(fd, out, got, want, offset + got);
        if (n <= 0) break;
        got += n;
      }
      return got === length ? out : out.subarray(0, got);
    };
    const tailLen = Math.min(size, EOCD_SCAN_BYTES);
    const tail = readAt(size - tailLen, tailLen);
    // 尾窗扫描而不是对整包 lastIndexOf：后者在 >2 GiB 缓冲上返回 int32 截断下标（见 parseZip 注释）。
    const rel = tail.lastIndexOf(EOCD_SIG);
    if (rel < 0) throw new ZipSafetyError(utilsMsg('utils.zip.missingEocd'));
    const eocdPos = size - tailLen + rel;
    if (eocdPos + 22 > size) throw new ZipSafetyError(utilsMsg('utils.zip.missingEocd'));
    const totalEntries = tail.readUInt16LE(rel + 10);
    const cdSize = tail.readUInt32LE(rel + 12);
    const cdOffset = tail.readUInt32LE(rel + 16);
    if (cdOffset + cdSize > size) throw new ZipSafetyError(utilsMsg('utils.zip.centralDirOutOfRange'));
    if (totalEntries > merged.maxEntries) {
      throw new ZipSafetyError(utilsMsg('utils.zip.entryCountReadExceeded', { count: totalEntries, max: merged.maxEntries }));
    }
    const cd = readAt(cdOffset, cdSize);
    const metas = parseCentralDirectory(cd, totalEntries, merged, size);
    return new ZipArchive(Buffer.alloc(0), metas, merged, { filePath, byteLength: size });
  } finally {
    fsSync.closeSync(fd);
  }
}

/**
 * 安全解压到受控目录（对齐设计 §13.4 safeExtract 签名）。
 * 返回条目相对路径列表；任何越界/损坏即整体拒绝（不部分落盘）。
 * m4 的 zip-security 可替换/强化本实现。
 */
export async function safeExtract(
  zipPath: string,
  destDir: string,
  limits: ZipSafetyLimits = {},
): Promise<string[]> {
  const data = await fs.readFile(zipPath);
  const archive = parseZip(data, limits);
  const extracted: string[] = [];
  for (const meta of archive.entries()) {
    if (meta.isDirectory) continue;
    const target = path.join(destDir, ...meta.name.split('/'));
    if (!isSameOrChild(target, destDir)) {
      throw new ZipSafetyError(utilsMsg('utils.zip.extractTargetOutOfRange', { name: meta.name }));
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, archive.readEntry(meta.name));
    extracted.push(meta.name);
  }
  return extracted;
}
