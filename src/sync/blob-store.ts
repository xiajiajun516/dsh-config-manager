/**
 * m-blob-store：内容寻址的**大文件外置仓**（P1-4）。
 *
 * 问题：历史会话（sessions）是同步通道里唯一「大且多数 push 不变」的内容。此前每次 push
 * 都把选中的会话**整份字节**写进新快照 —— WebDAV 通道每次复制一遍（10 个快照 = 最多 10 份），
 * git 通道虽按 blob 去重，但工作树每次仍被整份重写。
 *
 * 方案：把这类分区的文件按 **sha256 内容哈希**存进通道根下的共享 blob 仓，快照里只留引用
 * （`<section>.blobs.json` / WebDAV 的 JSON 载荷里的 blobRefs）。内容没变 = 同一个哈希 =
 * 已在仓里 = 不再传输。快照保留策略裁剪快照时，无人引用的 blob 由 GC 回收。
 *
 * 兼容性（**这是对外格式变更**，必须同步 docs/contracts/）：
 *  - 外置只发生在**通道侧**：只有 transport 传了 BlobSink 才启用；引擎/导出/导入看到的
 *    仍是普通 FilesSection（含 data）。本地散文件副本、加密快照、加密载荷一律不外置。
 *  - 旧版插件读新格式：`<section>.blobs.json` 不是 FilesSection，旧版 layout 会当成
 *    「文件分区目录缺失」—— git 通道 missingFileDir='empty' 会降级为空分区（丢内容但不崩），
 *    WebDAV 通道 blobRefs 也认不出。因此 /sync/status 不下发版本协商，**跨版本混用不被支持**：
 *    两端插件版本应当一致（与既有「同步通道不做协议协商」的定位一致，见 docs/contracts/）。
 */
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { GC_SKIP_REFERENCE_MISSING, GC_SKIP_REFERENCE_UNREADABLE, GC_SKIP_SNAPSHOT_UNPARSABLE } from './gc-skip.ts';
import type { GcSkipCode } from './gc-skip.ts';
import { engineMsg } from './messages.ts';

/**
 * 文件相对路径安全检查：拒绝空/'.'/'..'、绝对路径、Windows 盘符、反斜杠、
 * 含 '..' 或 '.' 片段（防穿越快照根目录）。
 *
 * 为什么定义在这里而不是 layout：`refsToSection` 的读路径也要用它（审计 ADV-5），
 * 而 layout 依赖本模块，反向 import 会成环。layout 仍原样 `export { isSafeRelPath }`，
 * 既有调用点与 `layout.test.ts` 的 import 不变。
 */
export function isSafeRelPath(rel: string): boolean {
  if (rel === '' || rel === '.' || rel === '..') return false;
  if (rel.startsWith('/') || /^[A-Za-z]:[\\/]/.test(rel)) return false;
  if (rel.includes('\\')) return false;
  const parts = rel.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return false;
  return true;
}

/**
 * 走内容寻址外置的分区。
 *
 * 放 sessions 与 attachments：两者的身份**就是内容本身**（会话日志按字节、附件按 `sha256` 命名），
 * 单对象可达数十 MB，且连续两次 push 的绝大多数字节完全相同 ⇒ 去重收益最大。
 * attachments 的键天然是内容哈希（`sha256:<hex>` 去前缀即 blob 键），外置后同一张图片在多次快照间
 * 只占一份字节；加密快照仍不外置（明文进单一密文载荷，见各通道 externalize 的加密短路）。
 * skills / pluginFiles 这类分区的条目小且改动频繁，外置只会增加往返次数而无实际收益
 * （故**不**放进来自动生效）。
 */
export const BLOB_SECTIONS: readonly SectionId[] = ['sessions', 'attachments'];

/** 单个外置文件的引用。 */
export interface BlobRef {
  /** 分区内的相对路径（与 FilesSection.files[].relativePath 同口径，**身份**不是配置） */
  relativePath: string;
  /** sha256（hex）内容哈希 = blob 仓里的键 */
  blobHash: string;
  /** 字节数（GC/报告用；不参与寻址） */
  sizeBytes: number;
}

/** 外置引用形态：替换 FilesSection 出现在快照载荷里（**没有** data 字段）。 */
export interface BlobRefsSection {
  version: 1;
  blobRefs: BlobRef[];
}

/** duck-typing：是不是外置引用形态（version===1 + blobRefs 数组）。 */
export function isBlobRefsSection(v: unknown): v is BlobRefsSection {
  if (v === null || typeof v !== 'object') return false;
  const o = v as { version?: unknown; blobRefs?: unknown };
  return o.version === 1 && Array.isArray(o.blobRefs);
}

/** duck-typing：普通文件分区（version===1 + files 数组）。 */
export function isFilesSectionLike(v: unknown): v is FilesSection {
  if (v === null || typeof v !== 'object') return false;
  const o = v as { version?: unknown; files?: unknown };
  return o.version === 1 && Array.isArray(o.files);
}

/** blob 仓端口：由各通道按自己的存储实现（本地目录 / WebDAV 集合）。 */
export interface BlobSink {
  /** 写入 blob（已存在则跳过）；实现必须按哈希幂等。 */
  put(hash: string, bytes: Uint8Array): Promise<void>;
  /** 读取 blob；不存在 → null（调用方必须据此**硬失败**，绝不静默降级为空分区）。 */
  get(hash: string): Promise<Uint8Array | null>;
  /** 删除 blob（不存在视为成功）。 */
  delete(hash: string): Promise<void>;
  /** 列出仓内全部 blob（GC 用；含写入时间，供保护窗口判定）。 */
  list(): Promise<{ hash: string; mtimeMs: number }[]>;
}

/** FilesSection → 外置引用形态（逐个写入 sink；内容不变则 sink 内部幂等跳过）。 */
export async function sectionToBlobRefs(section: FilesSection, sink: BlobSink): Promise<BlobRefsSection> {
  const blobRefs: BlobRef[] = [];
  for (const file of section.files) {
    const actualHash = sha256Hex(file.data);
    const declared = file.contentHash;
    // 声明的 contentHash **就是** blob 的键，因此必须在写入前与字节比对（审计 AUD-S2）。
    // 不比对的话有两条真实故障路径：① 键与字节不符 ⇒ 本次写进去的 blob 在**读回时必然自证失败**
    // （refsToSection 报 blobCorrupt / layoutAttachmentHashMismatch），报错点离故障点隔着整个网络往返；
    // ② 同一份内容挂在不同键下 ⇒ 内容寻址的去重与 GC 判据同时失真。所以这里是硬失败而不是纠正：
    // 声明错了就说明上游算哈希的地方有 bug，替它改键只会把 bug 藏起来。
    if (declared !== undefined && declared !== '' && declared !== actualHash) {
      throw new Error(engineMsg('sync.blobContentHashMismatch', {
        path: file.relativePath,
        hash: declared,
        actual: actualHash,
      }));
    }
    const hash = declared !== undefined && declared !== '' ? declared : actualHash;
    await sink.put(hash, file.data);
    blobRefs.push({ relativePath: file.relativePath, blobHash: hash, sizeBytes: file.data.byteLength });
  }
  return { version: 1, blobRefs };
}

/** 引用自证失败时报什么错。 */
export interface BlobRefMismatchInfo {
  /** 引用里声明的哈希（= blob 键 = 分区内的 contentHash） */
  hash: string;
  /** 分区内相对路径 */
  path: string;
  /** 取回字节的真实 sha256 */
  actualHash: string;
  /** 取回字节的字节数 */
  sizeBytes: number;
}

/** `refsToSection` 的可选项。 */
export interface RefsToSectionOptions {
  /**
   * 引用自证（sha256 / 字节数）不符时的错误工厂；缺省 `sync.blobCorrupt`。
   *
   * 为什么要能换：`attachments` 分区的逐文件校验必须在**读回阶段**给出自己的错误码
   * （`sync.layoutAttachmentHashMismatch`），而这个自证发生在本函数里、早于 layout 的
   * section 级 `sectionHashes` 检查。错误码要是由调用方给不了，分区专属的错误码就永远到不了
   * 用户眼前（成了死代码，审计 RT-25 的原始诉求）。缺省值保持既有语义：sessions 等分区仍报
   * `sync.blobCorrupt`。
   */
  mismatchError?: (info: BlobRefMismatchInfo) => Error;
}

/**
 * 外置引用形态 → FilesSection（逐个取回字节）。
 *
 * 任一 blob 取不到 → **抛错**：那说明远端仓被清理坏/被手工删过。静默降级成空分区会
 * 让「同步成功但对话没了」重演（issue #45 的老问题形态），必须硬失败。
 */
export async function refsToSection(
  refs: BlobRefsSection,
  sink: BlobSink,
  opts: RefsToSectionOptions = {},
): Promise<FilesSection> {
  const files: FilesSection['files'] = [];
  for (const ref of refs.blobRefs) {
    // ADV-5：`.blobs.json` 与 blob 仓同样是**不可信输入**（远端快照一律不可信）。写路径早有
    // isSafeRelPath 预校验（layout 写前扫全部 relativePath），读路径此前直接透传：一份自洽的
    // 引用（blobHash 与 sectionHashes 全对）可以带 `../etc/passwd`，取回后被拼到 baseDir
    // 写成快照之外的文件。这里 fail-closed，且用专用码 —— 默认码会把「恶意引用」说成
    // 「仓损坏」，排查方向完全不同。
    if (!isSafeRelPath(ref.relativePath)) {
      throw new Error(engineMsg('sync.blobRefPathUnsafe', {
        path: ref.relativePath,
        hash: ref.blobHash,
      }));
    }
    const data = await sink.get(ref.blobHash);
    if (data === null) {
      throw new Error(engineMsg('sync.blobMissing', { hash: ref.blobHash, path: ref.relativePath }));
    }
    // 内容寻址仓的引用自带 sha256（+ 字节数），取回后必须自证（审计 P6-3）。
    // 注释承诺「远端仓被清理坏/被手工删过」必须硬失败，但此前只覆盖「删了」：
    // 内容被改、半截写、base64 传输丢字符都会畅通无阻地把错误字节当成会话原样写回，
    // 而「静默损坏」比「硬失败」更糟 —— 用户看不到任何错误，只发现对话内容变了。
    const actualHash = sha256Hex(data);
    if (actualHash !== ref.blobHash || (ref.sizeBytes !== undefined && data.byteLength !== ref.sizeBytes)) {
      const info: BlobRefMismatchInfo = {
        hash: ref.blobHash,
        path: ref.relativePath,
        actualHash,
        sizeBytes: data.byteLength,
      };
      if (opts.mismatchError !== undefined) throw opts.mismatchError(info);
      throw new Error(engineMsg('sync.blobCorrupt', {
        hash: ref.blobHash,
        path: ref.relativePath,
        actual: actualHash,
        size: String(data.byteLength),
      }));
    }
    files.push({ relativePath: ref.relativePath, data, contentHash: ref.blobHash });
  }
  return { version: 1, files };
}

/** 从快照载荷收集「被引用的全部 blob 哈希」（GC 用；只认外置形态）。 */
export function referencedBlobHashes(sectionData: unknown): Set<string> {
  const out = new Set<string>();
  if (!isBlobRefsSection(sectionData)) return out;
  for (const ref of sectionData.blobRefs) {
    if (typeof ref.blobHash === 'string' && ref.blobHash !== '') out.add(ref.blobHash);
  }
  return out;
}

/** GC 默认保护窗口：10 分钟内的新 blob 一律不删（避免与并发 push 竞态）。 */
export const BLOB_GC_MIN_AGE_MS = 10 * 60 * 1000;

/**
 * 回收无人引用的 blob（best-effort）：
 *  - 只删「不在 referenced 集合里」且**写入时间早于保护窗口**的 blob；
 *  - 保护窗口是并发安全阀：另一台机器可能正在上传引用该 blob 的快照，删除会让它的下载硬失败；
 *  - 返回被删列表供上层写告警/日志（绝不静默）。
 */
export async function gcBlobs(opts: {
  sink: BlobSink;
  referenced: ReadonlySet<string>;
  nowMs: number;
  minAgeMs?: number;
}): Promise<string[]> {
  const minAgeMs = opts.minAgeMs ?? BLOB_GC_MIN_AGE_MS;
  const deleted: string[] = [];
  for (const { hash, mtimeMs } of await opts.sink.list()) {
    if (opts.referenced.has(hash)) continue;
    if (opts.nowMs - mtimeMs < minAgeMs) continue;
    await opts.sink.delete(hash);
    deleted.push(hash);
  }
  return deleted;
}

/** 将快照中属于 `BLOB_SECTIONS` 的明文文件分区外置为引用形态（需由调用方跳过加密快照）。 */
export async function externalizeSectionMap(
  plain: Partial<Record<SectionId, SectionData>>,
  getSink: () => Promise<BlobSink>,
): Promise<Partial<Record<SectionId, SectionData>> | null> {
  const targets = BLOB_SECTIONS.filter((sid) => isFilesSectionLike(plain[sid]));
  if (targets.length === 0) return null;
  const sink = await getSink();
  const next: Partial<Record<SectionId, SectionData>> = { ...plain };
  for (const sid of targets) {
    const refs = await sectionToBlobRefs(plain[sid] as FilesSection, sink);
    next[sid] = refs as unknown as SectionData;
  }
  return next;
}

/** 将快照中属于 `BLOB_SECTIONS` 的引用形态还原为文件分区（缺 blob → 硬失败）。 */
export async function rehydrateSectionMap(
  plain: Partial<Record<SectionId, SectionData>>,
  sink: BlobSink,
): Promise<Partial<Record<SectionId, SectionData>> | null> {
  const targets = BLOB_SECTIONS.filter((sid) => isBlobRefsSection(plain[sid]));
  if (targets.length === 0) return null;
  const next: Partial<Record<SectionId, SectionData>> = { ...plain };
  for (const sid of targets) {
    const files = await refsToSection(plain[sid] as unknown as BlobRefsSection, sink);
    next[sid] = files as unknown as SectionData;
  }
  return next;
}

/** 通用远端 blob GC 编排（SYN-04：404 / 读失败 / 解析失败任一即整体放弃并返回对应放弃码）。 */
export async function gcRemoteBlobStore(opts: {
  readonly remainingIds: readonly string[];
  readonly fetchSnapshotText: (id: string) => Promise<{ status: number; ok: boolean; text(): Promise<string> }>;
  readonly deserializeSections: (raw: string) => Partial<Record<SectionId, unknown>>;
  readonly sink: BlobSink;
  readonly nowMs: number;
}): Promise<{ gcSkip: GcSkipCode | null; deleted: string[] }> {
  const referenced = new Set<string>();
  for (const id of opts.remainingIds) {
    const res = await opts.fetchSnapshotText(id);
    if (res.status === 404) return { gcSkip: GC_SKIP_REFERENCE_MISSING, deleted: [] };
    if (!res.ok) return { gcSkip: GC_SKIP_REFERENCE_UNREADABLE, deleted: [] };
    let plain: Partial<Record<SectionId, unknown>>;
    try {
      plain = opts.deserializeSections(await res.text());
    } catch {
      return { gcSkip: GC_SKIP_SNAPSHOT_UNPARSABLE, deleted: [] };
    }
    for (const sid of BLOB_SECTIONS) {
      for (const hash of referencedBlobHashes(plain[sid])) referenced.add(hash);
    }
  }
  const deleted = await gcBlobs({ sink: opts.sink, referenced, nowMs: opts.nowMs });
  return { gcSkip: null, deleted };
}
