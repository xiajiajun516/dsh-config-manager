/**
 * 基准剪裁的确定性 fixture：**9000 条目 / ~100 MB 解压量 / 逐字节可复现**的备份包。
 *
 * 为什么自己造包：导入性能的地基是 ZIP 工具层（`openZipFile` → `has()` → `readEntry()`），
 * 而这一层的成本取决于「条目数、条目大小分布、解压总量、压缩率」四个量。真实备份包不可控、
 * 不可复现，改前/改后就没法比较，所以这里用固定 seed 的伪随机内容把四个量钉死。
 *
 * 可复现的两个前提（缺一不可）：
 *   1. 内容与名字都由名字派生（`mulberry32(crc32(name))`），与生成顺序、进程、时间无关；
 *   2. ZIP 里唯一的时间来源是 DOS 时间戳，而 `writeZip()`（src/utils/zip.ts:297）用的是
 *      `new Date()` 且不接受注入 ⇒ 写完把每条目的本地头/中央目录 time+date 覆写成固定常量。
 *      断言「每个条目都改到了、改完仍是合法 ZIP」，否则抛错（宁可失败，不许静默产出不可复现的包）。
 *
 * 包形状（9000 = 8997 文件条目 + settings JSON + manifest + checksums）：
 *   custom/skills/skill-XXXX/SKILL.md            文本
 *   custom/skills/skill-XXXX/assets/data-K.dat   文本 + 6% 不可压缩伪随机字节
 *   config/settings.json                         JSON 分区（走 readEntryJson 路径）
 *   manifest.json                                必需
 *   integrity/checksums.json                     必需（缺了每条目都会判 unverified）
 *
 * 内容构成：约 94% 可压缩文本行（日志/JSON 风格），6% 不可压缩随机字节 ——
 * 条目级压缩比 ≈ 12，远低于 `ZipSafetyLimits.maxRatio`（200，逐条目判定），
 * 同时让「解压 100 MB」这件事真的花掉 100 MB 的解压 CPU 与内存。
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { crc32, writeZip } from '../src/utils/zip.ts';
import { SECTION_IDS } from '../src/schema/config.ts';

/** 包内条目总数（基准契约钉死）。 */
export const FIXTURE_ENTRY_COUNT = 9000;
/** 文件类条目数 = 总数 − settings.json − manifest.json − checksums.json。 */
const FILE_ENTRY_COUNT = FIXTURE_ENTRY_COUNT - 3;
/** 每个技能目录的文件数（第 0 个是 SKILL.md，其余是 assets）。 */
const FILES_PER_SKILL = 10;
/** 每条目里不可压缩字节的占比（≈ 条目级压缩比上界的倒数）。 */
const BINARY_FRACTION = 0.06;

/**
 * 尺寸档位：只改「每条多大」，条目数恒为 `FIXTURE_ENTRY_COUNT`（9000）。
 *
 *   small  已冻结基线（sha 557fe95f…）：解压 ≈ 95 MiB / 包 ≈ 17.8 MiB ⇒ 走**内存后端**（parseZip）。
 *   large  专门覆盖**文件后端**：包体必须 > `EXTERNAL_ENTRY_THRESHOLD`（64 MiB，
 *          src/core/bundle-memory.ts:119），否则 `loadBundle` 仍走内存路径，
 *          真实大包上最贵的 integrity digest 曲线就测不到。
 *
 * 分桶语义：`[upTo, min, span]` —— 落点 = `min + floor(rnd() * span)`（与原实现逐字节等价，
 * 因为原实现就是 `2048 + floor(rnd() * 8192)`；把 span 误当上界会把 small 档 sha 改掉）。
 */
export const FIXTURE_TIERS = ['small', 'large'];
const SIZE_BUCKETS = {
  small: [[0.9, 2048, 8192], [0.99, 10240, 40960], [1, 102400, 409600]],
  // large 档实测压缩比约 7.7（文本模板复用度高）⇒ 解压 ≈ 890 MiB 才够包体 ≈ 110 MiB，
  // 既超过 64 MiB 的文件后端阈值，也留出 80 MiB 下界的余量。
  large: [[0.9, 36864, 57344], [0.99, 131072, 262144], [1, 720896, 2097152]],
};
/** large 档的下界：达不到就直接失败，不许静默产出一份测不到文件后端的「large」。 */
const LARGE_MIN_ZIP_BYTES = 80 * 1024 * 1024;
const LARGE_MIN_UNCOMPRESSED_BYTES = 300 * 1024 * 1024;
const MIB = 1024 * 1024;

/** 固定 DOS 时间戳：2020-01-01 00:00:00（time = 0，date = (40<<9)|(1<<5)|1）。 */
const FIXED_DOS_TIME = 0;
const FIXED_DOS_DATE = (40 << 9) | (1 << 5) | 1;

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

const ENCODER = new TextEncoder();

/** 结构文件：不参与完整性校验（`STRUCTURAL_FILES`，src/security/unverified-file-blocks.ts:69）。 */
const STRUCTURAL_ENTRIES = new Set(['manifest.json', 'integrity/checksums.json']);

/** 32 位确定性 PRNG（mulberry32）—— 同 seed 同序列，不依赖 Math.random。 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 文本行模板：日志/JSON 风格，多模板混合以逼近真实文本的熵（而不是单一字符串重复）。 */
const TEXT_LINES = [
  '{"ts":"2026-01-01T00:00:00.000Z","level":"info","msg":"turn started","seq":%SEQ%}',
  '{"ts":"2026-01-01T00:00:01.000Z","level":"debug","msg":"tool call","name":"read_file","seq":%SEQ%}',
  '{"ts":"2026-01-01T00:00:02.000Z","level":"info","msg":"message appended","role":"user","seq":%SEQ%}',
  '{"ts":"2026-01-01T00:00:03.000Z","level":"warn","msg":"retry scheduled","attempt":2,"seq":%SEQ%}',
  '{"ts":"2026-01-01T00:00:04.000Z","level":"info","msg":"session forked","parent":"s-0001","seq":%SEQ%}',
  '- 步骤 %SEQ%：读取配置分区，校验指纹，写入目标路径',
  '- 步骤 %SEQ%：快照落盘完成，继续下一个条目（源：%NAME%）',
  '# 说明\n\n本文件由基准 fixture 生成，用于测量 ZIP 工具层与端到端分析的成本。条目 %SEQ%。',
  'const value = compute(%SEQ%); // 注释：伪随机但可复现的文本内容',
  'skill: %NAME%',
  'assets/note-%SEQ%.md: 版本 1，校验通过，无告警',
];

/**
 * 条目内容尺寸：按档位分桶。
 * small 档的取值序列与分档前逐字节一致（同一次 `rnd()`、同阈值、同 min+floor(rnd()*(max−min))），
 * 这是已冻结基线 sha 仍然可复现的前提 —— 改这里就等于作废 557fe95f… 那组数字。
 */
function contentSizeOf(name, tier) {
  const rnd = mulberry32(crc32(ENCODER.encode(`size:${name}`)));
  const buckets = SIZE_BUCKETS[tier] ?? SIZE_BUCKETS.small;
  const pick = rnd();
  for (const [upTo, min, span] of buckets) {
    if (pick < upTo) return min + Math.floor(rnd() * span);
  }
  const last = buckets[buckets.length - 1];
  return last[1] + Math.floor(rnd() * last[2]);
}

/** 条目内容：文本行铺满 (1 − BINARY_FRACTION) 段，末尾拼接不可压缩伪随机字节。 */
function contentOf(name, size) {
  const rnd = mulberry32(crc32(ENCODER.encode(name)));
  const data = Buffer.alloc(size);
  const binaryBytes = Math.max(16, Math.floor(size * BINARY_FRACTION));
  const textBytes = size - binaryBytes;
  let offset = 0;
  let seq = 0;
  while (offset < textBytes) {
    const template = TEXT_LINES[Math.floor(rnd() * TEXT_LINES.length) % TEXT_LINES.length];
    const line = Buffer.from(`${template.replaceAll('%SEQ%', String(seq)).replaceAll('%NAME%', name)}\n`, 'utf8');
    seq += 1;
    const take = Math.min(line.length, textBytes - offset);
    line.copy(data, offset, 0, take);
    offset += take;
  }
  let i = 0;
  for (; i + 4 <= binaryBytes; i += 4) data.writeUInt32LE(Math.floor(rnd() * 0x100000000), textBytes + i);
  for (; i < binaryBytes; i += 1) data[textBytes + i] = Math.floor(rnd() * 0x100);
  return data;
}

/** 文件类条目的名字（技能目录结构，`custom/skills/` 是注册表里的文件分区前缀）。 */
function fileEntryNames() {
  const names = [];
  for (let i = 0; i < FILE_ENTRY_COUNT; i += 1) {
    const skill = Math.floor(i / FILES_PER_SKILL);
    const slot = i % FILES_PER_SKILL;
    const dir = `custom/skills/skill-${String(skill).padStart(4, '0')}`;
    names.push(slot === 0 ? `${dir}/SKILL.md` : `${dir}/assets/data-${slot}.dat`);
  }
  return names;
}

/** settings 分区载荷（形状见 src/adapters/settings.ts 的 validate：namespaces.revision + value）。 */
function settingsPayload() {
  /** @type {Record<string, unknown>} */
  const namespaces = {};
  for (let i = 0; i < 12; i += 1) {
    namespaces[`ns-${i}`] = {
      value: { enabled: i % 2 === 0, label: `namespace ${i}`, limit: i * 10 },
      revision: i + 1,
      secrets: [],
    };
  }
  return { version: 1, namespaces };
}

/** manifest：只声明 settings + skills 两个分区（其余全 false，且键集合 = 注册表全集）。 */
function manifestPayload() {
  /** @type {Record<string, boolean>} */
  const sections = {};
  for (const id of SECTION_IDS) sections[id] = id === 'settings' || id === 'skills';
  return {
    schemaVersion: 1,
    exporter: { name: 'dsh-config-manager-bench', version: '0.0.0' },
    source: { dshVersion: '0.1.0-rc.6', platform: 'win32', arch: 'x64' },
    exportedAt: '2026-01-01T00:00:00.000Z',
    sections,
    security: { containsSecrets: false, encrypted: false, encryption: null },
  };
}

/**
 * 生成 fixture 的全部条目（与写盘无关，便于单测/复算）。
 * @param {'small' | 'large'} [tier]
 * @returns {{ entries: { name: string, data: Uint8Array }[], totalUncompressedBytes: number }}
 */
export function buildFixtureEntries(tier = 'small') {
  assertTier(tier);
  /** @type {{ name: string, data: Uint8Array }[]} */
  const entries = [];
  let total = 0;
  for (const name of fileEntryNames()) {
    const data = contentOf(name, contentSizeOf(name, tier));
    total += data.length;
    entries.push({ name, data });
  }
  /** @type {[string, unknown][]} */
  const jsonParts = [
    ['config/settings.json', settingsPayload()],
    ['manifest.json', manifestPayload()],
  ];
  for (const [name, payload] of jsonParts) {
    const data = Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    total += data.length;
    entries.push({ name, data });
  }
  // checksums 必须覆盖「除 manifest/checksums 之外」的全部条目，否则每个条目都会被判 unverified；
  // 反过来，表里**绝不能**登记 manifest/checksums —— 结构文件不参与完整性校验（会被判 missing）。
  /** @type {Record<string, string>} */
  const checksums = {};
  for (const entry of entries) {
    if (STRUCTURAL_ENTRIES.has(entry.name)) continue;
    checksums[entry.name] = createHash('sha256').update(entry.data).digest('hex');
  }
  const checksumData = Buffer.from(`${JSON.stringify(checksums, null, 2)}\n`, 'utf8');
  total += checksumData.length;
  entries.push({ name: 'integrity/checksums.json', data: checksumData });
  return { entries, totalUncompressedBytes: total };
}

/** 倒着找 EOCD（无注释时就在末尾 22 字节，注释最长 65535）。 */
function findEocdOffset(buf) {
  const min = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i;
  }
  return -1;
}

/**
 * 把 ZIP 里每条目的 DOS 时间戳覆写成固定常量（唯一消除时间依赖的步骤）。
 * 只改 time/date 两个 u16，其余字节（含 CRC/尺寸/名字/压缩数据）原样保留。
 * @returns {Promise<number>} 实际改写的条目数
 */
export async function normalizeZipTimestamps(zipPath) {
  const buf = await readFile(zipPath);
  const eocd = findEocdOffset(buf);
  if (eocd < 0) throw new Error('fixture: EOCD 未找到（ZIP 结构异常）');
  const entryCount = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize !== eocd) throw new Error('fixture: 中央目录布局与预期不符（可能存在 ZIP64 或附加数据）');
  let cursor = cdOffset;
  let patched = 0;
  for (let i = 0; i < entryCount; i += 1) {
    if (buf.readUInt32LE(cursor) !== SIG_CENTRAL) throw new Error(`fixture: 第 ${i} 条中央目录签名不符`);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    buf.writeUInt16LE(FIXED_DOS_TIME, cursor + 12);
    buf.writeUInt16LE(FIXED_DOS_DATE, cursor + 14);
    if (buf.readUInt32LE(localOffset) !== SIG_LOCAL) throw new Error(`fixture: 第 ${i} 条本地头签名不符`);
    // bit 3 = 数据描述符：那种布局下尺寸在数据之后，时间戳仍是可改的，但先断言我们没走到未知形态。
    if ((buf.readUInt16LE(localOffset + 6) & 0x08) !== 0) throw new Error('fixture: writeZip 输出了数据描述符布局，需重新核对 patch 偏移');
    buf.writeUInt16LE(FIXED_DOS_TIME, localOffset + 10);
    buf.writeUInt16LE(FIXED_DOS_DATE, localOffset + 12);
    patched += 1;
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  await writeFile(zipPath, buf);
  return patched;
}

/** 文件 sha256（流式，`--zip` 指向任意大小文件时都不会整包读入内存）。 */
export function sha256OfFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * 在 `zipPath` 生成 fixture（覆盖写）并返回它的身份信息。
 * @param {string} zipPath
 * @param {'small' | 'large'} [tier]
 * @returns {Promise<{ zipPath: string, tier: string, sha256: string, entryCount: number, zipBytes: number, totalUncompressedBytes: number, patchedEntries: number }>}
 */
export async function buildFixture(zipPath, tier = 'small') {
  assertTier(tier);
  const { entries, totalUncompressedBytes } = buildFixtureEntries(tier);
  if (entries.length !== FIXTURE_ENTRY_COUNT) {
    throw new Error(`fixture: 条目数 ${entries.length} != ${FIXTURE_ENTRY_COUNT}`);
  }
  await writeZip(zipPath, entries);
  const patchedEntries = await normalizeZipTimestamps(zipPath);
  if (patchedEntries !== FIXTURE_ENTRY_COUNT) {
    throw new Error(`fixture: 时间戳覆写 ${patchedEntries} 条 != ${FIXTURE_ENTRY_COUNT}`);
  }
  const sha256 = await sha256OfFile(zipPath);
  const { size } = await stat(zipPath);
  if (tier === 'large') {
    // 这两条下界是 large 档存在的理由：够不上就等于没覆盖文件后端，退化成一份更慢的 small。
    if (size <= 64 * MIB) {
      throw new Error(`fixture[large]: 包体 ${(size / MIB).toFixed(2)} MiB 未超过 64 MiB 阈值，analyzeImport 仍会走内存后端`);
    }
    if (size < LARGE_MIN_ZIP_BYTES) {
      throw new Error(`fixture[large]: 包体 ${(size / MIB).toFixed(2)} MiB < ${LARGE_MIN_ZIP_BYTES / MIB} MiB 下界`);
    }
    if (totalUncompressedBytes < LARGE_MIN_UNCOMPRESSED_BYTES) {
      throw new Error(
        `fixture[large]: 解压总量 ${(totalUncompressedBytes / MIB).toFixed(2)} MiB < ${LARGE_MIN_UNCOMPRESSED_BYTES / MIB} MiB 下界`,
      );
    }
  }
  return { zipPath, tier, sha256, entryCount: entries.length, zipBytes: size, totalUncompressedBytes, patchedEntries };
}

/** 档位校验：写错档位名要立刻失败，不能悄悄回落成 small。 */
function assertTier(tier) {
  if (!FIXTURE_TIERS.includes(tier)) {
    throw new Error(`未知 tier：${tier}（只支持 ${FIXTURE_TIERS.join(' / ')}）`);
  }
}

/** CLI 参数解析：`--zip <path>` + `--tier <small|large>`（两个 bench 脚本共用同一套语义）。 */
export function parseArgs(argv) {
  /** @type {{ zip?: string, tier: 'small' | 'large' }} */
  const out = { tier: 'small' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--zip') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error('--zip 需要一个文件路径');
      out.zip = value;
      i += 1;
    } else if (arg === '--tier') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error('--tier 需要 small 或 large');
      assertTier(value);
      out.tier = value;
      i += 1;
    } else {
      throw new Error(`未知参数：${arg}（只支持 --zip <path> / --tier <small|large>）`);
    }
  }
  return out;
}
