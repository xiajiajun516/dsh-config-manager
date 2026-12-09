/**
 * attachments 分区 adapter（P1，默认关）：只带走**被对话真正引用过**的附件。
 *
 * 为什么不整目录搬：本机实测 `$DSH_HOME/attachments` 233 MB / 1374 个对象，其中 68 MB 是
 * 没有任何会话引用的**孤儿**（删除会话后留下的对象）。整库备份会把孤儿一起搬去新机，
 * 用户付出体积与拷贝时间却得不到任何可看的东西。
 *
 * 判据来源：会话日志里的 `"attachmentId":"sha256:<64hex>"`（见 `utils/attachment-refs.ts`）。
 * 只看**日志文本**，不看文件时间、不看最近使用 —— 「用过」是唯一可复现的口径。
 *
 * 收窄范围：`options.includeItems.sessions`（与 sessions adapter 同一份单元 id
 * `<projectKey>/<sessionId>`）：
 *  - 空数组（用户把会话分区清空）⇒ 本分区一条都不带并告警（与基类 allow 语义一致）；
 *  - 键缺省（没指定会话范围）⇒ 按**全部会话**算引用面，并如实告警，
 *    既不能静默当成「只用了选中会话」，也不能当成「没有附件」。
 * `export.sessions.limit`（最新 N 个）**不重复实现**：那是按 mtime 排序的选择，本分区
 * 不复刻排序规则，而是如实告警「按全部会话收集，未按最新 N 个收窄」——宁可多带。
 *
 * 失败方向：会话日志读不出来 / zstd 解不开 ⇒ **退回整库 + 明确告警**（keep=null）。
 * 宁可多带 233 MB，也不静默交出一个「备份成功但图片全丢」的包。
 */
import { FileCollectionAdapter, formatBytes } from '../files/file-collection.ts';
import { listFilesDetailed } from '../link-report.ts';
import { msgOf } from '../../core/messages.ts';
import { iterateLogTextFromFile } from '../../core/session-stream.ts';
import '../messages.ts';
import { isSessionLogFileName, normalizeSessionLimit, sessionIdKey } from '../../core/session-select.ts';
import { attachmentIdOfRelPath, extractAttachmentRefs, type AttachmentRefMeta } from '../../utils/attachment-refs.ts';
import { decodeZstdFrame, scanZstdFrames, zstdAvailable } from '../../utils/zstd-frame.ts';
import {
  loadAttachmentRefCache,
  saveAttachmentRefCache,
  type AttachmentRefCache,
} from './attachment-index-cache.ts';
import type {
  ExportOptions,
  ExportSection,
  ExportUnit,
  HostContext,
  ImportContext,
  PlanItem,
  SectionPreview,
} from '../../core/types.ts';
import type { FilesSection } from '../../schema/types.ts';
import { toPosixRel } from '../units.ts';

/** 逐批并发读日志的批大小：会话库可能有上千个日志，一次性开满会打爆 libuv 线程池。 */
const READ_BATCH = 8;

/**
 * 单对象体积**可见性**阈值（计划 §4 D4：不设硬上限，只加可见性）。
 *
 * 为什么是 100 MiB：附件库里绝大多数是几十 KB 的截图，单个对象破 100 MiB 只可能是视频/大压缩包，
 * 它会让整包体积与导出耗时明显跳一档，用户值得提前知道。
 * 为什么不设硬闸：附件是「会话引用过的用户数据」，静默丢掉一个 200 MiB 的视频比慢更糟 ——
 * 这里只保证「慢」是可知的。
 */
export const ATTACHMENT_WARN_UNIT_BYTES = 100 * 1024 * 1024;

/** 附件总量可见性阈值（同 D4：只可见、不阻断）。500 MiB ≈ 常规附件库的 2 倍，超过即提示收窄范围。 */
export const ATTACHMENT_WARN_TOTAL_BYTES = 500 * 1024 * 1024;

/** 体积告警里最多列出的对象数（与闸门告警 `MAX_UNITS_PER_GATE_WARNING` 同口径，避免把报告撑爆）。 */
const MAX_OVER_UNITS_SHOWN = 5;

/** `FilesSection.files` 的字节合计（`data` 已是入包字节，零额外 I/O）。 */
function totalFileBytes(files: readonly { data: Uint8Array }[]): number {
  let total = 0;
  for (const file of files) total += file.data.byteLength;
  return total;
}

/**
 * 附件单元的短展示名：`sha256:abcd1234…`。
 *
 * 64 位 hex 对用户没有信息量，但完全省略又会让「这张图和那张图」无法区分，
 * 所以只保留前 8 位 —— 足够在同一会话内分辨，又不至于把哈希塞满整行。
 */
function shortAttachmentId(ref: string): string {
  const hex = ref.startsWith('sha256:') ? ref.slice('sha256:'.length) : ref;
  return hex.length <= 8 ? ref : `sha256:${hex.slice(0, 8)}…`;
}

/** 前 4 字节是否为 zstd 帧魔数（小端 0x28 0xb5 0x2f 0xfd）。 */
function hasZstdMagic(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  return bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd;
}

/**
 * 引用面扫描的短 TTL 缓存：导出预览与真实导出对同一批日志各扫一遍（本机实测 336 个日志 / 225 MB）。
 * 键 = 每个日志的「路径:mtime」；任何一条拿不到 mtime（宿主没暴露 mtimeMs / stat 失败）就整批不缓存 ——
 * 缓存必须能被证伪，宁可多读一遍，也不交出过期的引用面。
 */
/**
 * 引用面索引：attachmentId → 谁用过它（以及日志里声明的类型/字节数）。
 *
 * 为什么记「谁」而不只是「有没有」：导出选择器要把附件挂在**使用它的那条会话**下面（G5），
 * 归属关系只有读会话日志才算得出来；而适配器的 `listUnits()` 是零 I/O 纯函数，拿不到这份关系。
 */
export interface AttachmentRefEntry {
  /** 引用它的会话单元裸键（`<projectKey>/<sessionDir>`，与 sessions 单元 id 同构） */
  units: string[]
  mediaType?: string
  bytes?: number
  /** 附件真名（日志里声明的原始文件名；取不到就没有，界面退回 MIME/短哈希） */
  name?: string
}
export type AttachmentRefIndex = Map<string, AttachmentRefEntry>;

const SCAN_CACHE_TTL_MS = 60_000;
interface ScanCache {
  key: string;
  at: number;
  index: AttachmentRefIndex;
}
let scanCache: ScanCache | null = null;

/**
 * 宿主 fs 门面的进程内身份（WeakMap 自增号）。
 *
 * 为什么缓存键除了 `homeDir` 还要它：同一个 `homeDir` 字符串可以配不同门面（单测的内存 fs、
 * 宿主按分区给出的不同视图），而不同档案也可能出现同一段文本形态。把门面身份并进键，命中就只
 * 发生在「确实是同一份物理存储」时 —— 缓存是加速器，宁可少命中，绝不能答错人。
 */
const fsIdentities = new WeakMap<object, number>();
let nextFsIdentity = 0;
function identityOf(fs: object): number {
  const known = fsIdentities.get(fs);
  if (known !== undefined) return known;
  nextFsIdentity += 1;
  fsIdentities.set(fs, nextFsIdentity);
  return nextFsIdentity;
}

/** 预热只排期一次（见 `scheduleAttachmentRefWarmup`）：多档案/多实例共享同一进程时不叠加。 */
let warmupScheduled = false;

/**
 * 归属扫描的日志条数上限（预览富化用）。
 *
 * 富化必须**有界**：它挂在只读预览端点上，超出上限就放弃归属（界面退回扁平渲染），
 * 绝不让一次预览因为几千个会话日志卡住。真实导出不受这条限制 —— 那里按用户勾选收窄。
 */
const ENRICH_MAX_LOGS = 2000;

async function scanKeyOf(ctx: HostContext, logs: readonly string[]): Promise<string | null> {
  const mtime = ctx.fs.mtimeMs;
  const statInfo = ctx.fs.statInfo;
  /**
   * 键的取法（同一份语义，两条通道）：`mtimeMs` 优先，缺它就退回 `statInfo` 的 `mtime+size`。
   *
   * 为什么必须有退路：宿主门面的 `mtimeMs` 是**可选**能力（types.ts 的 FileSystemFacade）。
   * 它缺席时旧实现直接返回 `null` ⇒ 进程内 TTL 记忆与「mtime 未变就跳过解码」同时失效，
   * 于是**每次**预览都要重新解压整库日志（本机实测 8.7 s，用户报障「历史对话分区加载慢」）。
   * `statInfo` 是另一条可选能力，绝大多数宿主都有；两条都没有才真的没法算键。
   *
   * 键里**必须**带 home 维度：`logs` 是 home 相对路径，`scanCache` 却是进程级单例 ——
   * 两套 home 下同名日志的「相对路径 + mtime + size」可以逐项相同（复制档案后尤其常见），
   * 只按相对路径拼键会让第二个 home 直接复用第一个 home 的索引，把「谁引用哪个附件」答成
   * 别人的（引用面会因此整分区空掉）。落盘缓存不受影响：它在 home 内的
   * `dsh-config-manager/cache/` 下，天然按 home 隔离。
   */
  if (mtime === undefined && statInfo === undefined) return null;
  const parts: string[] = [];
  const keyOf = async (posix: string): Promise<string | null> => {
    try {
      if (statInfo !== undefined) {
        const info = await statInfo.call(ctx.fs, posix);
        return info === null ? null : `${posix}:${String(info.mtimeMs)}:${String(info.size)}`;
      }
      return `${posix}:${String(await mtime!.call(ctx.fs, posix))}`;
    } catch {
      return null;
    }
  };
  for (let i = 0; i < logs.length; i += READ_BATCH) {
    const batch = logs.slice(i, i + READ_BATCH);
    const times = await Promise.all(batch.map(async (rel) => keyOf(toPosixRel(rel))));
    for (const part of times) {
      if (part === null) return null;
      parts.push(part);
    }
  }
  return `${ctx.homeDir}\u0000${String(identityOf(ctx.fs))}\u0000${parts.join('|')}`;
}

/** 测试用：清空引用面缓存。生产失效只靠 mtime 键与 TTL，不靠这里。 */
export function resetAttachmentsScanCache(): void {
  scanCache = null;
}

/**
 * 挂载后在**后台**把引用面索引建好（一次会话库全扫），让用户第一次点开预览就走增量通道。
 *
 * 为什么需要：抽引用面必须整份解压日志（本机 301 MB / 42 万帧约 7–9 s，纯 CPU），
 * 而这份索引恰恰是预览里最慢的一段 —— 用户第一次打开「历史对话」要等它。落盘缓存只保证
 * **第二次**起变快，第一次仍要等；在挂载后空闲时先算一遍，就把这 7–9 s 挪到了用户看不见的地方。
 *
 * 四条纪律：
 * 1. **延后 + 让路**：延迟 `delayMs`（缺省 10 s）才动手，避开插件挂载时的启动高峰；
 *    `timer.unref()` 不让它拖住进程退出。
 * 2. **只做一次**：进程内一个布尔锁；重复挂载（多档案/多实例）不叠加。
 * 3. **绝不失败**：任何异常都吞掉（缓存只是加速，不是事实来源）；读不到日志就什么也不做。
 * 4. **可关**：`DCM_DISABLE_PREVIEW_WARMUP=1` 直接不排期（测试与排查时用）。
 */
export function scheduleAttachmentRefWarmup(ctx: HostContext, delayMs = 10_000): void {
  if (warmupScheduled) return;
  warmupScheduled = true;
  if (process.env['DCM_DISABLE_PREVIEW_WARMUP'] === '1') return;
  const timer = setTimeout(() => {
    void (async () => {
      try {
        const listing = await listFilesDetailed(ctx.fs, 'sessions');
        const logs = listing.paths.filter((rel) => isSessionLogFileName(toPosixRel(rel).split('/').pop() ?? ''));
        if (logs.length === 0 || logs.length > ENRICH_MAX_LOGS) return;
        await loadRefIndex(ctx, logs);
      } catch {
        /* 预热失败不影响任何功能：预览仍会自己扫一遍 */
      }
    })();
  }, delayMs);
  // 不让排队中的预热拖住建进程退出（Node 与宿主都不该等它）
  (timer as unknown as { unref?: () => void }).unref?.();
}

/**
 * 日志字节 → 该文件引用的附件（损坏 / 解不开返回 null，由调用方降级）。
 *
 * 纯函数是**有意的**：导出侧从本机盘读日志、导入侧从备份包里的同一个文件字节解析 ——
 * 两条路径共用这一份解析口径。写两份，迟早出现「导出时算得出归属、导入时算不出」，
 * 界面与包内容又会分叉。
 */
export function refsOfLogBytes(bytes: Uint8Array): Map<string, AttachmentRefMeta> | null {
  const out = new Map<string, AttachmentRefMeta>();
  // 「有没有 zstd 魔数」必须**先判**、再决定走哪条解析：`scanZstdFrames` 对非空、非 zstd 的
  // 输入直接抛 `invalid frame magic`（它别处也吃这个契约，不改），于是下面那层 catch 会把
  // 任何历史明文的会话日志判成「读不出」⇒ 引用面整库降级（不丢对象但载荷虚高，还多一条
  // `sync.attachmentsRefUnreadable` 告警）。魔数在 = 交帧扫描；不在 = 明文层级，直接按文本抽。
  if (!hasZstdMagic(bytes)) {
    for (const [id, meta] of extractAttachmentRefs(Buffer.from(bytes).toString('utf8'))) {
      out.set(id, { ...meta });
    }
    return out;
  }
  let scan: ReturnType<typeof scanZstdFrames>;
  try {
    scan = scanZstdFrames(bytes);
  } catch {
    return null; // 帧头损坏：该文件判为不可读，交由调用方降级（绝不当成「零引用」）
  }
  const frames = scan.frames;
  if (frames.length === 0) {
    // 有 zstd 魔数却一帧都切不出来 = 日志损坏。**不能**当成「零引用」：
    // 那会让一次坏日志静默缩小备份范围（用户看到「成功」而图片没进包）。
    return null;
  }
  for (const frame of frames) {
    try {
      const text = decodeZstdFrame(bytes.subarray(frame.start, frame.end)).toString('utf8');
      for (const [id, meta] of extractAttachmentRefs(text)) {
        // 同一日志多帧可能重复引用同一附件：保留首个非空声明（后写的重试不该覆盖首次声明）
        const prev = out.get(id);
        out.set(id, {
          ...(prev?.mediaType !== undefined ? { mediaType: prev.mediaType } : meta.mediaType !== undefined ? { mediaType: meta.mediaType } : {}),
          ...(prev?.bytes !== undefined ? { bytes: prev.bytes } : meta.bytes !== undefined ? { bytes: meta.bytes } : {}),
          ...(prev?.name !== undefined ? { name: prev.name } : meta.name !== undefined ? { name: meta.name } : {}),
        });
      }
    } catch {
      // 单帧解不开：该文件整体判为不可读（不拿半份引用当「完整」）
      return null;
    }
  }
  return out;
}

/** 日志文件 → 该文件引用的附件（读不出 / 解不开返回 null，由调用方降级）。 */
async function refsOfLog(ctx: HostContext, homeRel: string): Promise<Map<string, AttachmentRefMeta> | null> {
  let bytes: Uint8Array;
  try {
    bytes = await ctx.fs.readFile(homeRel);
  } catch {
    return null;
  }
  return refsOfLogBytes(bytes);
}

/** 日志文件（旁路临时文件）→ 引用附件：逐帧流式解析，不把整份日志读进内存。
 *
 * 与 refsOfLogBytes 的合并语义逐条对齐（同一附件保留首个非空声明）；解不开返回 null ——
 * 调用方必须按「归属不可知」降级，绝不把一次失败当成「零引用」。
 */
async function refsOfLogFile(filePath: string): Promise<Map<string, AttachmentRefMeta> | null> {
  const out = new Map<string, AttachmentRefMeta>();
  try {
    for await (const text of iterateLogTextFromFile(filePath)) {
      for (const [id, meta] of extractAttachmentRefs(text)) {
        const prev = out.get(id);
        out.set(id, {
          ...(prev?.mediaType !== undefined ? { mediaType: prev.mediaType } : meta.mediaType !== undefined ? { mediaType: meta.mediaType } : {}),
          ...(prev?.bytes !== undefined ? { bytes: prev.bytes } : meta.bytes !== undefined ? { bytes: meta.bytes } : {}),
          ...(prev?.name !== undefined ? { name: prev.name } : meta.name !== undefined ? { name: meta.name } : {}),
        });
      }
    }
  } catch {
    return null;
  }
  return out;
}
/** 日志的相对路径 → 会话单元裸键（`<projectKey>/<sessionDir>`，与 sessions 单元的 id 同构）。 */
function unitKeyOfLog(rel: string): string | null {
  const parts = toPosixRel(rel).split('/');
  return parts.length >= 3 ? `${parts[1]}/${parts[2]}` : null;
}

/** 分区载荷窄化：分析阶段的 `ctx.sections` 是 `unknown`，只认真正的 files 分区（不猜其它形态）。 */
function isFilesSection(value: unknown): value is FilesSection {
  return typeof value === 'object' && value !== null && Array.isArray((value as { files?: unknown }).files);
}

/** 把一份日志的引用并进索引（同一附件被多条会话引用时记多个 owner）。 */
function addRefs(index: AttachmentRefIndex, unitKey: string, refs: Map<string, AttachmentRefMeta>): void {
  for (const [id, meta] of refs) {
    const prev = index.get(id);
    if (prev === undefined) {
      index.set(id, { units: [unitKey], ...meta });
      continue;
    }
    if (!prev.units.includes(unitKey)) prev.units.push(unitKey);
    if (prev.mediaType === undefined && meta.mediaType !== undefined) prev.mediaType = meta.mediaType;
    if (prev.bytes === undefined && meta.bytes !== undefined) prev.bytes = meta.bytes;
    if (prev.name === undefined && meta.name !== undefined) prev.name = meta.name;
  }
}

/** 日志文件的 `mtime + size`（缓存失效键）；读不到任一项返回 null = 该条不缓存。 */
async function statOfLog(ctx: HostContext, posix: string): Promise<{ mtimeMs: number; size: number } | null> {
  const info = ctx.fs.statInfo;
  if (info !== undefined) {
    try {
      const got = await info.call(ctx.fs, posix);
      return got === null ? null : { mtimeMs: got.mtimeMs, size: got.size };
    } catch {
      return null;
    }
  }
  const mtimeMs = ctx.fs.mtimeMs;
  const statSize = ctx.fs.statSize;
  if (mtimeMs === undefined || statSize === undefined) return null;
  try {
    const time = await mtimeMs.call(ctx.fs, posix);
    const size = await statSize.call(ctx.fs, posix);
    if (time === null || size === null) return null;
    return { mtimeMs: time, size };
  } catch {
    return null;
  }
}

/**
 * 逐批读日志建索引；failed = 读不出/解不开的日志条数（>0 时调用方不许当成完整引用面）。
 *
 * 每条日志先看持久化缓存（`mtime + size` 都相等才采信），命中就不解压 —— 本机冷启 7 s、
 * 命中后 0.05 s。缓存与本次结果合并后 best-effort 写回（写失败不影响正确性）。
 */
async function scanRefIndex(ctx: HostContext, logs: readonly string[]): Promise<{ index: AttachmentRefIndex; failed: number }> {
  const index: AttachmentRefIndex = new Map();
  const cached = await loadAttachmentRefCache(ctx);
  const merged: AttachmentRefCache = new Map(cached);
  let failed = 0;
  for (let i = 0; i < logs.length; i += READ_BATCH) {
    const batch = logs.slice(i, i + READ_BATCH);
    const results = await Promise.all(batch.map(async (rel) => {
      const posix = toPosixRel(rel);
      const key = unitKeyOfLog(posix);
      if (key === null) return { key, refs: null, posix: null, stat: null };
      const stat = await statOfLog(ctx, posix);
      const prev = cached.get(posix);
      if (stat !== null && prev !== undefined && prev.mtimeMs === stat.mtimeMs && prev.size === stat.size) {
        return { key, refs: new Map(Object.entries(prev.refs)), posix, stat };
      }
      return { key, refs: await refsOfLog(ctx, posix), posix, stat };
    }));
    for (const result of results) {
      if (result.refs === null || result.key === null) {
        failed += 1;
        continue;
      }
      addRefs(index, result.key, result.refs);
      if (result.posix !== null && result.stat !== null) {
        merged.set(result.posix, { ...result.stat, refs: Object.fromEntries(result.refs) });
      }
    }
  }
  await saveAttachmentRefCache(ctx, merged);
  return { index, failed };
}

/** 扫描结果：成功给索引，失败给告警文案（调用方据此降级到整库 / 退回扁平）。 */
type RefIndexResult = { ok: true; index: AttachmentRefIndex } | { ok: false; warning: string };

/** 取引用面索引（命中缓存就不重读）。导出与预览富化共用这一条路径，口径不会分叉。 */
async function loadRefIndex(ctx: HostContext, logs: readonly string[]): Promise<RefIndexResult> {
  const msg = msgOf(ctx);
  if (!zstdAvailable() && logs.length > 0) return { ok: false, warning: msg('export.attachmentsNoZstd') };
  const cacheKey = await scanKeyOf(ctx, logs);
  const hit = cacheKey !== null && scanCache !== null
    && scanCache.key === cacheKey && Date.now() - scanCache.at < SCAN_CACHE_TTL_MS ? scanCache : null;
  if (hit !== null) return { ok: true, index: hit.index };
  const { index, failed } = await scanRefIndex(ctx, logs);
  if (failed > 0) return { ok: false, warning: msg('export.attachmentsScanFailed', { count: String(failed) }) };
  if (cacheKey !== null) scanCache = { key: cacheKey, at: Date.now(), index };
  return { ok: true, index };
}

export class AttachmentsAdapter extends FileCollectionAdapter {
  readonly id = 'attachments' as const;
  readonly displayName = 'Attachments';
  readonly defaultIncluded = false;
  readonly portability = 'deviceSpecific' as const;
  readonly baseDir = 'attachments';

  /** 单元 = 一个附件对象（路径里那段 64 位 hex 反推出的 attachmentId）。 */
  protected override unitIdOf(relativePath: string): string {
    return attachmentIdOfRelPath(toPosixRel(relativePath)) ?? toPosixRel(relativePath);
  }

  /**
   * 附件单元的剔除清单必须带**全部** relativePath（`ExportSection.droppedUnits[].paths`，计划 §4 D4）。
   *
   * 为什么只有这里要填：同一 `sha256:<hex>` 在附件库里可能折叠多条相对路径
   * （`v1/file-objects/<sha>` 与 `v1/files/<sha>/<name>`，字节还不同），单元 id 反推不出成员；
   * 会话/技能这类单元 id 本身就是路径前缀，再抄一遍成员没有新信息。
   */
  protected override droppedUnitPaths(_unitId: string, relPaths: readonly string[]): string[] {
    return [...relPaths];
  }

  /** 单对象体积可见性阈值（生产不覆写；测试用子类压低，同 `sectionByteLimit()` 的理由）。 */
  protected attachmentWarnUnitBytes(): number {
    return ATTACHMENT_WARN_UNIT_BYTES;
  }

  /** 附件总量可见性阈值（同上）。 */
  protected attachmentWarnTotalBytes(): number {
    return ATTACHMENT_WARN_TOTAL_BYTES;
  }

  /**
   * 体积可见性告警（D4：**不设硬上限，只让体积可见**）。
   *
   * 统计口径 = **将入包**的对象（`units` 来自导出产物本身），不扫全库：库里还有大量本轮不进包的
   * 孤儿对象（没有任何会话引用），把它们算进来只会让告警失真。
   */
  private sizeWarnings(ctx: HostContext, units: readonly ExportUnit[], totalBytes: number): string[] {
    const msg = msgOf(ctx);
    const out: string[] = [];
    const unitLimit = this.attachmentWarnUnitBytes();
    const over = units
      .filter((unit) => unit.sizeBytes > unitLimit)
      .sort((a, b) => b.sizeBytes - a.sizeBytes);
    if (over.length > 0) {
      const shown = over
        .slice(0, MAX_OVER_UNITS_SHOWN)
        .map((unit) => `${unit.label} (${formatBytes(unit.sizeBytes)})`);
      const rest = over.length - shown.length;
      out.push(msg('export.attachmentsLargeUnit', {
        count: String(over.length),
        limit: formatBytes(unitLimit),
        max: formatBytes(over[0]?.sizeBytes ?? 0),
        detail: (rest > 0 ? [...shown, `(+ ${rest})`] : shown).join(', '),
      }));
    }
    const totalLimit = this.attachmentWarnTotalBytes();
    if (totalBytes > totalLimit) {
      out.push(msg('export.attachmentsLargeTotal', {
        total: formatBytes(totalBytes),
        limit: formatBytes(totalLimit),
      }));
    }
    return out;
  }

  /** 导出：补体积可见性告警（`super.export` 的单元与字节数就是入包口径，不重复读盘）。 */
  override async export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<FilesSection>> {
    const section = await super.export(ctx, options);
    const extra = this.sizeWarnings(ctx, this.listUnits(section), totalFileBytes(section.data.files ?? []));
    if (extra.length === 0) return section;
    return { ...section, warnings: [...section.warnings, ...extra] };
  }

  /** 预览：告警必须与导出逐字相同 —— 预览说的「会带多大」就是用户勾选的依据。 */
  override async preview(ctx: HostContext, options: ExportOptions): Promise<SectionPreview<FilesSection>> {
    const view = await super.preview(ctx, options);
    const extra = this.sizeWarnings(ctx, view.items, view.sizeBytes);
    if (extra.length === 0) return view;
    return { ...view, section: { ...view.section, warnings: [...view.section.warnings, ...extra] } };
  }

  /**
   * 导入侧富化（2026-11-21 用户要求「导入功能也适配」）：把包内附件对象挂到**引用它的会话**
   * 下面，并显示会话日志里记下的真实文件名。
   *
   * 为什么必须在这一层做：「谁引用过这个附件」只存在于会话日志里。导出侧由 `enrichUnits()`
   * 读本机盘算归属；导入时目标盘上还没有这些会话，只能读**包内** sessions 分区的日志字节 ——
   * 同一份 `refsOfLogBytes()` 解析口径，不复刻第二套。归属算得出来，「勾会话带附件」
   * （`applySessionAttachmentCoupling`）才会自动生效，全选也不会把被引用的附件落下。
   *
   * 失败方向与导出侧一致：算不出归属就退回扁平（不填 parentUnitIds），孤儿附件照旧以分区行
   * 可见可勾，绝不因为一次坏日志把整批附件藏起来，也不拦下导入。
   */
  override async analyzeImport(data: FilesSection, ctx: ImportContext): Promise<PlanItem[]> {
    const items = await super.analyzeImport(data, ctx);
    if (items.length === 0) return items;
    const index = await this.refsFromPackage(ctx);
    if (index === null) return items;
    const prefix = this.id + ':';
    return items.map((item) => {
      const ref = item.unitId !== undefined && item.unitId.startsWith(prefix)
        ? item.unitId.slice(prefix.length)
        : null;
      const entry = ref === null ? undefined : index.get(ref);
      if (ref === null || entry === undefined || entry.units.length === 0) return item;
      const shortId = shortAttachmentId(ref);
      const displayName = entry.name ?? entry.mediaType ?? shortId;
      return {
        ...item,
        label: displayName,
        ...(displayName !== shortId && item.detail === undefined ? { detail: shortId } : {}),
        parentUnitIds: entry.units.map((key) => `sessions:${key}`),
      };
    });
  }

  /**
   * 包内引用面：读 `ctx.sections` 里的 sessions 分区（分析阶段已在内存里，不碰盘）。
   *
   * 返回 null = 归属不可知，调用方退回扁平：任一引用了附件的日志解不开（半份引用当不得完整），
   * 或日志条数超出预览上限。降级方向只能往「少嵌套」，绝不能往「少显示」。
   */
  private async refsFromPackage(ctx: ImportContext): Promise<AttachmentRefIndex | null> {
    const sessions = ctx.sections.get('sessions');
    if (!isFilesSection(sessions)) return null;
    const logs: Array<{ key: string; rel: string; data: Uint8Array; external?: { path: string; size: number } }> = [];
    for (const file of sessions.files) {
      // 分区内相对路径不带 `sessions/` 前缀，补上再走 unitKeyOfLog —— 与导出侧（homeRel）同构。
      const rel = toPosixRel(file.relativePath);
      const key = unitKeyOfLog(`sessions/${rel}`);
      if (key !== null) logs.push({ key, rel, data: file.data, external: ctx.externalEntries?.get(rel) });
    }
    if (logs.length === 0 || logs.length > ENRICH_MAX_LOGS) return null;
    const index: AttachmentRefIndex = new Map();
    for (const log of logs) {
      // 命中会话扫描摘要、且摘要说这条日志**零引用** ⇒ 结果与「解出来得到空表」逐字相同，
      // 不必再解一遍（同一份日志在一次分析里被第三遍解码，实测 6.28 s）。
      // 只在「零引用」时短路：摘要里没有每个引用的 mediaType/name，有引用时仍要自己解，
      // 否则导入树上的真名会退化成 sha 短哈希。未命中 / 没有摘要一律照旧解码 ——
      // 没有共享数据 ≠ 这条日志没有引用。
      if (ctx.sharedLogScan?.get(log.rel)?.attachmentIds.size === 0) continue;
      const refs = log.external !== undefined ? await refsOfLogFile(log.external.path) : refsOfLogBytes(log.data);
      if (refs === null) return null;
      addRefs(index, log.key, refs);
    }
    return index;
  }

  protected override async restrictUnits(
    ctx: HostContext,
    rels: readonly string[],
    options: ExportOptions,
  ): Promise<{ keep: Set<string> | null; warnings: string[] } | null> {
    const msg = msgOf(ctx);
    const present = new Set<string>();
    for (const rel of rels) present.add(this.unitIdOf(this.relPathOf(rel)));

    // ① 选中会话：键缺省 = 全量（如实告警）；空数组 = 该分区一条都不带（与基类 allow 语义一致）。
    const sessionAllow = options.includeItems?.['sessions'];
    if (Array.isArray(sessionAllow) && sessionAllow.length === 0) {
      return { keep: new Set<string>(), warnings: [msg('export.attachmentsNoSessions')] };
    }
    const warnings: string[] = [];
    // 未指定会话范围 = 按**全部会话**算引用面。这条必须连同真实数字一起明说，
    // 所以推迟到 ④ 之后（届时 keep / present / missing 才齐）。
    const allSessions = sessionAllow === undefined;
    const limit = normalizeSessionLimit(options.sessions?.limit);
    if (limit !== undefined && limit >= 0 && !Array.isArray(sessionAllow)) {
      warnings.push(msg('export.attachmentsLimitIgnored'));
    }
    // includeItems 的单元 id 带分区前缀（sessions:<projectKey>/<sessionId>），先剥前缀再归一
    const unitOf = (raw: string): string => {
      const stripped = raw.startsWith('sessions:') ? raw.slice('sessions:'.length) : raw;
      return sessionIdKey(stripped);
    };
    const allowedUnits = Array.isArray(sessionAllow) ? new Set(sessionAllow.map(unitOf)) : null;

    // ② 枚举会话日志（home 相对 'sessions/…'），按会话单元收窄
    let logs: string[];
    try {
      const listing = await listFilesDetailed(ctx.fs, 'sessions');
      logs = listing.paths.filter((rel) => isSessionLogFileName(toPosixRel(rel).split('/').pop() ?? ''));
      if (allowedUnits !== null) {
        logs = logs.filter((rel) => {
          const parts = toPosixRel(rel).split('/');
          return parts.length >= 3 && allowedUnits.has(sessionIdKey(`${parts[1]}/${parts[2]}`));
        });
      }
    } catch {
      return { keep: null, warnings: [msg('export.attachmentsScanUnreadable')] };
    }

    // ③ 读日志抽引用（不可读 / 不可解压 ⇒ 整批退回全库，绝不静默少带）
    const scanned = await loadRefIndex(ctx, logs);
    if (!scanned.ok) return { keep: null, warnings: [scanned.warning] };
    const referenced = new Set<string>(scanned.index.keys());

    // ④ 只留「被引用 且 本机确实存在」的对象
    const keep = new Set<string>();
    let missing = 0;
    for (const id of referenced) {
      if (present.has(id)) keep.add(id);
      else missing += 1;
    }
    warnings.push(msg('export.attachmentsReferenced', {
      count: String(keep.size),
      total: String(present.size),
      missing: String(missing),
    }));
    if (allSessions) {
      warnings.push(msg('export.attachmentsAllSessions', {
        count: String(keep.size),
        total: String(present.size),
        missing: String(missing),
      }));
    }
    return { keep, warnings };
  }

  /**
   * 预览富化（G5）：给附件单元补「哪些会话用过它」，选择器据此把附件挂到会话行下面。
   *
   * 返回 `null` = 这次算不出归属（日志读不出/解不开、条数超上限）—— 界面按扁平渲染，
   * **绝不猜归属**：把附件挂错会话，用户会以为「这个包里有那张图」而实际没有。
   * 未变化的单元原样返回（缺字段 ≠ 空数组：没有归属就是不知道，不是「属于零条会话」）。
   */
  async enrichUnits(ctx: HostContext, units: readonly ExportUnit[]): Promise<ExportUnit[] | null> {
    if (units.length === 0) return [...units];
    let logs: string[];
    try {
      const listing = await listFilesDetailed(ctx.fs, 'sessions');
      logs = listing.paths.filter((rel) => isSessionLogFileName(toPosixRel(rel).split('/').pop() ?? ''));
    } catch {
      return null;
    }
    const keyed = logs.filter((rel) => unitKeyOfLog(toPosixRel(rel)) !== null);
    if (keyed.length === 0) return [...units];
    if (keyed.length > ENRICH_MAX_LOGS) return null;
    const scanned = await loadRefIndex(ctx, keyed);
    if (!scanned.ok) return null;
    return units.map((unit) => {
      // 单元 id = attachments:<attachmentId>；剥前缀查索引（形状不符 = 不是附件对象，原样返回）
      const ref = unit.id.startsWith('attachments:') ? unit.id.slice('attachments:'.length) : unit.id;
      const entry = scanned.index.get(ref);
      if (entry === undefined) return unit;
      const shortId = shortAttachmentId(ref);
      /**
       * 展示名三级回落：**真名** → MIME → 短哈希。
       *
       * 真名是用户唯一能认出来的东西（`P-01-after.png` 比 `image/png` 有用得多），
       * 而 64 位哈希对谁都没有信息量。三级都是日志里的既有事实，绝不编「附件 1」这类序号 ——
       * 序号会随勾选范围变化，用户二次打开时对不上号。
       */
      const displayName = entry.name ?? entry.mediaType ?? shortId;
      return {
        ...unit,
        label: displayName,
        // label 已经是短哈希时不必把同一个值再写一遍
        ...(displayName !== shortId && unit.detail === undefined ? { detail: shortId } : {}),
        ...(entry.units.length > 0 ? { parentUnitIds: entry.units.map((key) => `sessions:${key}`) } : {}),
      };
    });
  }
}
