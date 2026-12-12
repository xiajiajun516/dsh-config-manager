/**
 * 文件类分区共享 adapter 基类（skills / agentPresets / sessions 复用；
 * agentInstructions 因位于 homeDir 根、只能白名单收集，覆写 export 后复用本类其余逻辑）。
 * 基准目录与 core/backup.ts 的 FILE_BASES 保持一致（skills→'skills'、agentPresets→'.agent-presets'、sessions→'sessions'），
 * 保证引擎通用快照/回滚（resolveFileTarget）与 applyItem 的写入路径完全一致。
 *
 * 文件内容以真实文件进入 ZIP（custom/skills/… 等前缀由 exporter 按 SECTION_FILE_PREFIXES 处理）。
 * 幂等：相对路径 + 内容 SHA-256 hash 比对（重复导入 → Skip）。
 *
 * 导出的**单分区字节闸门**（审计 core-flow F-12 / sync#F-12）：累计到 MAX_FILE_SECTION_BYTES 后，
 * 放不下的单元**整块**剔除并写进告警（见 export()）。覆盖 skills / agentPresets / sessions；
 * agentInstructions（单文件 AGENTS.md）与 self（白名单配置小文件）各自覆写 export，不在本闸门射程内。
 */
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { sha256File, sha256Hex } from '../utils/hashing.ts';
import { existsSync } from 'node:fs';
import { BUNDLE_MAX_BYTES } from '../utils/zip.ts';
import { EXTERNAL_ENTRY_THRESHOLD } from '../core/bundle-memory.ts';
import { isReservedInternalRel, normalizePath, normalizePathIdentity, isSensitiveHomeRel } from '../utils/paths.ts';
import { isSensitiveFileName } from '../core/backup-plan.ts';
import { errnoCodeOf, isENOENT } from '../utils/guards.ts';
import { isRetryableLockCode } from '../utils/atomic-write.ts';
import { createTargetSafetyChecker } from '../utils/target-safety.ts';
import { msgOf, zhMsg } from '../core/messages.ts';
import type { MsgFunc } from '../core/messages.ts';
import { linkWarnings, listFilesDetailed } from './link-report.ts';
import { mapLimit } from '../utils/map-limit.ts';
import type { RecursiveListing } from '../utils/recursive-walk.ts';
import type { FilesSection, SectionId } from '../schema/types.ts';
import type {
  ApplyResult, ConfigAdapter, ExportOptions, ExportSection, ExportUnit, HostContext,
  ImportContext, PlanItem, Portability, SectionPreview, ValidationResult,
} from '../core/types.ts';
import { defaultUnitId, unitAllowed, unitsFromEntries, unitsFromFiles } from './units.ts';
import { validateJsonSection } from './json-section.ts';
import { osHomeDirOf, sectionFileRoot } from '../core/backup.ts';
import { homedir } from 'node:os';

/** 冲突文本预览单侧最大读取字节数：UI 单侧截断在 600 字符，2 KiB 足以覆盖且不把大文件塞进响应。 */
const TEXT_PREVIEW_SLICE_BYTES = 2048;

/**
 * 尝试把文件前段字节解码为可读 UTF-8 文本预览（纯展示用）。
 * 含 NUL 字节或非法 UTF-8（二进制 / 压缩文件）返回 undefined；超过 2 KiB 时回退掉末尾可能被截断的
 * 多字节 UTF-8 序列并加省略号，保证有效解码且不拖大计划响应。
 */
export function decodeTextPreview(bytes: Uint8Array): string | undefined {
  const truncated = bytes.byteLength > TEXT_PREVIEW_SLICE_BYTES;
  let end = truncated ? TEXT_PREVIEW_SLICE_BYTES : bytes.byteLength;
  for (let i = 0; i < end; i++) {
    if (bytes[i] === 0) return undefined;
  }
  if (truncated) {
    let back = 0;
    while (end > 0 && back < 3 && (bytes[end - 1]! & 0xc0) === 0x80) {
      end -= 1;
      back += 1;
    }
    if (end > 0 && (bytes[end - 1]! & 0x80) !== 0) {
      end -= 1;
    }
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, end));
    return truncated ? text + '…' : text;
  } catch {
    return undefined;
  }
}

/**
 * 文件类分区导出的**单分区累计字节闸门**：分区内文件内容合计放不下的单元整块剔除（见 export()）。
 *
 * 取值 = `BUNDLE_MAX_BYTES`（2 GiB，`src/utils/zip.ts` 的单一事实源）。单分区不可能大于整包，
 * 所以分区闸门与整包闸门同值 —— 用户要的是「整包 2 GiB」，若分区仍卡 256 MiB，sessions 这种
 * 独占大头的分区永远进不去，整包上限就成了空话。
 *
 * 改造前取 256 MiB 的四条依据，逐条说明为何不再成立（不是顺手放宽）：
 *  1) **对称性** —— 旧值与导入侧上传上限 256 MiB 对齐，避免「导出成功、传不回来」（审计 F-12）。
 *     现在上传上限同步抬到 2 GiB（`routes/import.ts` 的 `MAX_UPLOAD_BYTES = BUNDLE_MAX_BYTES`），
 *     对称性由「同一个常量」保证，而不是两个手抄的数字。
 *  2) **内存峰值** —— 旧值把「单分区常驻」钳在 256 MiB。2 GiB 的固定数**不能**再当内存保护用
 *     （不同机器空闲内存差一个数量级），改由运行期闸门判：`core/bundle-memory.ts` 按
 *     「已收集字节 × 2 > 空闲内存 × 60%」明确拒绝并建议分卷。
 *  3) **与同类上限同量级** —— 市场包 64 MiB / JSON 64 MiB / tarball 100 MiB 都是**外部输入**的
 *     信任边界；本闸门管的是**用户自己的数据**，两者没有必须同量级的理由。
 *  4) **按分区而不是按整包** —— 不变：超限信息必须能落到「哪个分区、哪些单元」才可执行。
 *
 * 超限时**绝不静默**：被整块剔除的单元清单进 ExportSection.warnings（导出报告可见）。
 */
export const MAX_FILE_SECTION_BYTES = BUNDLE_MAX_BYTES;

/** 字节闸门告警里最多列出的单元数（其余折叠成 "(+ N)"，避免大分区把报告撑爆；与 link-report 同口径） */
const MAX_UNITS_PER_GATE_WARNING = 5;

/**
 * 只读预览下文件条目的占位内容（长度 0）。
 *
 * 为什么可用空内容：预览产出的 `FilesSection` 只在内存里流转（选择器只需要 `relativePath`
 * 与体积），**绝不**进 ZIP / 快照 / 导入路径 —— 空内容一旦被误当导出产物，写出去的会是空文件。
 * 因此 `preview()` 的返回值在类型注释里明确标注「不是格式的一部分」（见 types.ts 的 SectionPreview）。
 */
const EMPTY_DATA = new Uint8Array(0);

/**
 * 告警文案里的体积（人类可读；纯数值格式化，不含用户可见散文）。
 *
 * 导出给子类：attachments 的体积可见性告警（`export.attachmentsLargeUnit/Total`）必须与这里
 * 同一套单位口径，否则同一份导出报告里会出现 "120.0 MiB" 与 "122880 KiB" 两种说法。
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/**
 * `analyzeImport` 并发预读的**累计驻留字节上限**：超过即停止预读，剩余条目退回串行读。
 *
 * 为什么需要：并发只该加速「读」，不该把整份分区同时钉在内存里。串行版的峰值是单条
 * （读完即判定即丢），无上限的并发读则可能一次驻留整个分区（分区闸门是 2 GiB）。
 *
 * 取值依据（32 MiB）：
 *  - 峰值增量 ≈ 本预算 + 一个并发窗口（≤ `previewStatConcurrency` = 16 条）；与 2 GiB 分区上限
 *    差两个数量级，又远大于「几千条 KB 级配置」的常规分区 —— 常见分区一路走并发，拿满收益；
 *  - 32 MiB / 16 ≈ 单条 2 MiB：平均条目一旦超过 2 MiB（会话日志、附件对象、大旁路文件），
 *    第一个窗口就会越阈值 ⇒ 后面的条目自动退回串行，正是「大条目并发读会顶高 RSS」的场景；
 *  - 取 2 的幂，便于按「窗口 × 单条」心算；测试用探针把它压到几十字节即可覆盖越阈值分支。
 *
 * 生产代码不覆写；测试走保护方法 `analyzeReadPrefetchBytes()` 降阈值（同 `sectionByteLimit()`）。
 */
const ANALYZE_READ_PREFETCH_BYTES = 32 * 1024 * 1024;

/** 单条本机读的结局：`readFile` 的两种结局收成一个值（字节 / 异常对象原样保留）。 */
type LocalRead = { kind: 'data'; data: Uint8Array } | { kind: 'error'; error: unknown };

/** 预读槽位：`defer` = 内存闸门已触发，留给判定循环按需单条串行读（读完即丢）。 */
type LocalReadSlot = LocalRead | { kind: 'defer' };

/**
 * 读一条本机文件，把异常收成值。
 *
 * 为什么不让它抛：预读走 `mapLimit`（全成功语义：任一项抛错整批拒绝），而这里的错误是**数据**
 * —— ENOENT 判 Create、其余 errno 判 Error，错误对象必须原样带给判定循环（`isENOENT` /
 * `errnoCodeOf` 读的都是它的 `code`）。
 */
async function readLocalEntry(fs: ImportContext['target']['fs'], relPath: string): Promise<LocalRead> {
  try {
    return { kind: 'data', data: await fs.readFile(relPath) };
  } catch (error) {
    return { kind: 'error', error };
  }
}

/**
 * 单分区字节闸门剔除的单元（`ExportSection.droppedUnits` 的元素，计划 §4 D4 / RT-53）。
 *
 * `paths` 只在「单元 id 反推不出成员清单」时才填 —— attachments 是唯一这样的分区：同一
 * `sha256:<hex>` 在附件库里可能折叠 `v1/file-objects/<sha>` 与 `v1/files/<sha>/<name>` 两条
 * 相对路径（字节还不同）。会话/技能这类单元 id 本身就是路径前缀，再抄一遍成员没有新信息。
 */
export interface DroppedUnit {
  unitId: string;
  paths?: string[];
}

/**
 * 把闸门剔除清单挂到分区产出上（空清单原样返回，不产出空数组字段）。
 *
 * 为什么要有结构化字段而不是只靠告警：告警文案把单元名折叠成 "(+ N)"（`MAX_UNITS_PER_GATE_WARNING`），
 * 机器侧（SSE 进度、同步报告）读 warnings 拿不到完整清单，用户也就没法知道「到底哪个单元没进包」。
 */
function withDroppedUnits<T extends object>(section: T, dropped: readonly DroppedUnit[]): T {
  if (dropped.length === 0) return section;
  return { ...section, droppedUnits: [...dropped] } as T;
}

/**
 * 导入写盘的**单一收口**：所有「把包内字节落到 home」的写入都必须经 `writeImportFile`。
 *
 * 为什么要收口：8 处 `ctx.target.fs.writeFile` 门面写点 + 3 处大条目裸 fs 分支各自为政
 * （台账 §10.2），围栏只能逐个补、漏一个就留一条写穿路径。收成一处后，判定只需存在一次，
 * 新写点也无法「忘记接围栏」——它拿不到别的写入口。
 *
 * **根必须由调用方显式给出**（台账 B11）：`pluginData` / `pluginAssets` 的根是**系统主目录**
 * （`sectionFileRoot() === 'osHome'`，`plugin-data.ts` 调 super 前把 `fs` 与 `osHomeDir` 一起换掉），
 * 其余分区是 `$DSH_HOME`。`ctx.target.fs` 只是「当前分区那一侧的」门面，它自己认不出这个
 * 相对路径该落在哪个根。统一拿 `ctx.target.homeDir` 判，会把两个 osHome 分区判成**假越界**
 * （或反过来假放行）。故本接口不接受「不给根」的调用。
 */
export interface ImportWriteRequest {
  /** 分区 id —— 只用于诊断（哪个分区被拒），不参与判定 */
  readonly section: SectionId;
  /**
   * 该分区文件目标的根（绝对路径）。
   * `osHome` 分区用 `osHomeDirOf(ctx.target)`，其余用 `ctx.target.homeDir`。
   */
  readonly root: string;
  /** 门面写入口径的路径：根内相对路径，或根内的绝对路径（与 `ctx.target.fs.writeFile` 完全一致） */
  readonly target: string;
  readonly data: Uint8Array;
}

/**
 * 经宿主门面写一个导入文件（**唯一写入口**）。
 *
 * 围栏（`root` 边界 + 父级 realpath 投影）**在写入的这一刻**跑，不是计划期跑一次就完：
 * 计划期判过、写入前目标被换成链接（junction / symlink）的窗口由这里合上（RV-06「执行前复查」）。
 *
 * 拒绝时抛带 `code` 的错误而不是返回 —— 本函数是写原语，没有「部分成功」可表达；
 * 适配器层（`applyItem`）另有同一道判定并把它翻成 `{ ok:false }`，两侧同步。
 */
export async function writeImportFile(ctx: ImportContext, request: ImportWriteRequest): Promise<void> {
  const { root, target, data } = request;
  const denied = importWriteDenial(root, target);
  if (denied !== null) throw importWriteEscapeError(ctx, target, denied);
  try {
    await ctx.target.fs.writeFile(target, data, { symlink: 'reject' });
  } catch (err) {
    const code = errnoCodeOf(err);
    if (isRetryableLockCode(code)) {
      const reason = code ?? (err instanceof Error ? err.message : String(err));
      // 文案换成能动作的人话，但**原始 errno 必须留在 `code` 上**：W2 刚给 `symlink:'reject'` 建立
      // 了可分类的码，换写入口不该把它丢掉。接线前这 7 处直连门面，锁码是裸 errno 上浮；
      // 若这里只留一句「被占用」，`mcp.ts` 那处裸抛的调用方/日志就连 EPERM 与 EBUSY 都分不开。
      const busyErr = new Error(ctx.msg('adapter.targetFileBusy', { path: target, reason })) as Error & { code?: string };
      if (code !== undefined) busyErr.code = code;
      throw busyErr;
    }
    throw err;
  }
}

/** 围栏拒绝的错误码（自定义值，**不占用 errno 名**；与 `atomic-write` 的 `SYMLINK_REJECTED` 同族不同源）。 */
export const IMPORT_WRITE_ESCAPE_CODE = 'IMPORT_PATH_ESCAPE';

/**
 * 导入写入目标的围栏判定：`null` = 允许，否则是机器码（`parent-escape` / `target-symlink` /
 * `target-unreadable` / `parent-unresolvable`）。
 *
 * `root` 必须是**该分区自己的根**（台账 B11：`pluginData`/`pluginAssets` 是系统主目录，其余是
 * `$DSH_HOME`）。判定本身只走 `utils/target-safety.ts` 的单一实现，写路径上不另抄一份。
 *
 * 每次调用都新建 checker ⇒ 祖先缓存只在一次判定内有效，**不跨条目复用**：跨条目缓存会把
 * 「上一条目的真实路径」当成这一条的，正是 TOCTOU 想挡的那种陈旧判断。
 */
export function importWriteDenial(root: string, target: string): string | null {
  return createTargetSafetyChecker(root)(path.resolve(root, target));
}

/**
 * 围栏拒绝的用户可见错误。
 *
 * 文案暂用 `restore.pathEscape`（同义、已有 zh/en）—— **导入侧专属键归 `计划期阻断`**
 * （i18n 字典独占），本批不自行加键；键到手后只改这一行。
 */
function importWriteEscapeError(ctx: ImportContext, target: string, reason: string): Error & { code: string } {
  const err = new Error(ctx.msg('restore.pathEscape', { path: target })) as Error & { code: string };
  err.code = IMPORT_WRITE_ESCAPE_CODE;
  return Object.assign(err, { cause: reason });
}

export abstract class FileCollectionAdapter implements ConfigAdapter<FilesSection> {
  /** 文件集合：`relativePath` 是身份而非配置 → 永不被导入时的前缀映射改写（见 ConfigAdapter.fileCollection） */
  readonly fileCollection = true;
  /**
   * P2：接受「超大条目落盘旁路」（`ImportContext.externalEntries`）。
   *
   * 文件类分区的身份就是字节（相对路径 + SHA-256）：比对可流式计算、写盘可 `copyFile`，
   * 全程不需要把整条内容放进内存。JSON / patch 类分区要解析内容，拿不到字节就没法工作 ⇒ 保持关闭。
   */
  readonly supportsExternalEntries: boolean = true;
  abstract readonly id: SectionId;
  abstract readonly displayName: string;
  abstract readonly defaultIncluded: boolean;
  abstract readonly portability: Portability;
  /** 相对 homeDir 的基准目录（与 core/backup.ts FILE_BASES 一致） */
  abstract readonly baseDir: string;

  /**
   * 预览阶段 `stat` 的并发上限（只在 `mode === 'size'` 用；内容读取仍按原顺序串行）。
   *
   * 为什么需要：预览对**每个文件**都要一次 `statInfo`，此前是纯串行 —— Windows 上单次
   * stat 常被 Defender 拦到 5–10 ms，会话树 400+ 文件、附件树数千对象就成了几秒的「加载慢」
   * （用户实测报障）。`stat` 之间无依赖、也不占内存，是并发收益最高的那一段。
   *
   * 取值依据：实测同一批 20k 次 stat，串行 2356 ms / 16 路 908 ms / 24 路 841 ms —— 16 路已拿到
   * 绝大部分收益，再往上对机械盘与网络盘反而更糟（磁盘队列拥塞）。也因此**不**做成配置项。
   */
  protected readonly previewStatConcurrency = 16;

  /**
   * 最小可拆单元的 id（相对 baseDir 的路径）。
   *
   * 缺省 = **首个路径段** —— 目录 bundle 整体成一个单元，这是技能/会话/预设的正确粒度
   * （拆开即失效）。平铺文件即自身。pluginFiles / self 覆写为「整条相对路径」：
   * 它们的白名单文件彼此独立，不构成 bundle。
   */
  protected unitIdOf(relativePath: string): string {
    return defaultUnitId(normalizePathIdentity(relativePath));
  }

  /** 清单里的路径 → 相对 baseDir 的路径（baseDir 为空表示整目录即根）。 */
  protected relPathOf(rel: string): string {
    if (this.baseDir === '') return rel;
    const prefix = this.baseDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return rel.replace(new RegExp('^' + prefix + '[\\\\/]'), '');
  }

  /**
   * 单分区累计字节上限（缺省 MAX_FILE_SECTION_BYTES = 2 GiB，见该常量注释）。
   *
   * 生产代码不覆写；留成受保护方法只为让测试能构造「超限」场景（真实阈值 256 MiB 无法在单测里
   * 造出来而不吃掉 256 MiB 内存）。若要给用户配置入口，应走 ExportOptions（src/core/types.ts），
   * 而不是在子类里飘一个隐式默认值。
   */
  protected sectionByteLimit(): number {
    return MAX_FILE_SECTION_BYTES;
  }

  /**
   * 闸门整块剔除某单元时要写进 `droppedUnits[].paths` 的相对路径（缺省 undefined = 不填）。
   *
   * 钩子而不是在基类硬算：只有子类知道「单元 id ↔ 成员路径」的口径（attachments 是附件库布局，
   * 会话/技能是路径前缀）。`relPaths` 是闸门判定时**已经分好组**的成员，零额外 I/O、零额外枚举。
   */
  protected droppedUnitPaths(_unitId: string, _relPaths: readonly string[]): string[] | undefined {
    return undefined;
  }

  /**
   * `analyzeImport` 并发预读的累计驻留字节上限（超过即退回串行读）。
   *
   * 生产代码不覆写；留成受保护方法只为让测试能构造「越阈值」场景 —— 真实 32 MiB 在单测里
   * 要么吃掉内存、要么得伪造体积，都不如直接把阈值压到几十字节（同 `sectionByteLimit()` 的理由）。
   */
  protected analyzeReadPrefetchBytes(): number {
    return ANALYZE_READ_PREFETCH_BYTES;
  }

  /**
   * 条目级选择（Phase 1）：只导出白名单命中的单元。
   *
   * 过滤发生在 readFile **之前** —— 未勾选的文件不读盘，大分区（sessions）取消勾选后
   * 导出耗时应显著下降。allow === undefined（键缺省）= 全量，与改造前完全一致。
   */
  /**
   * 单元级预筛选钩子（缺省 null = 不筛选）。
   *
   * 子类可据 `options` 与清单计算「允许导出的单元」子集（如 sessions 的「最新 N 个」，
   * 见 core/session-select.ts）；`keep: null` = 本次不施加单元级筛选（但仍可带告警）。
   * 在 readFile **之前**执行：未入选的文件不读盘。
   */
  protected async restrictUnits(
    _ctx: HostContext,
    _rels: readonly string[],
    _options: ExportOptions,
  ): Promise<{ keep: Set<string> | null; warnings: string[] } | null> {
    return null;
  }

  async export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<FilesSection>> {
    const collected = await this.collect(ctx, options, 'content');
    return withDroppedUnits<ExportSection<FilesSection>>({
      sectionId: this.id,
      data: { version: 1, files: collected.entries },
      counts: { files: collected.entries.length },
      warnings: collected.warnings,
    }, collected.droppedUnits);
  }

  /**
   * 只读预览（`/export-preview`）：与 `export()` **共用同一个内核**（`collect`），
   * 只把「读文件内容 + SHA-256」换成 `ctx.fs.statSize`。
   *
   * 为什么必须共用：预览说的「会带哪些单元、各多大」就是用户勾选的依据，一旦与真实导出
   * 分叉，用户会按预览勾选却拿到不同的包（`file-collection.test.ts` 逐项断言两者相等）。
   */
  async preview(ctx: HostContext, options: ExportOptions): Promise<SectionPreview<FilesSection>> {
    const collected = await this.collect(ctx, options, 'size');
    return {
      section: withDroppedUnits<ExportSection<FilesSection>>({
        sectionId: this.id,
        data: { version: 1, files: collected.entries },
        counts: { files: collected.entries.length },
        warnings: collected.warnings,
      }, collected.droppedUnits),
      sizeBytes: collected.totalBytes,
      items: unitsFromEntries(this.id, collected.sizes, (rel) => this.unitIdOf(rel)),
      // 本趟 stat 顺带取到的时间（宿主有 statInfo 时才有）：调用方据此省掉第二趟逐文件 stat。
      ...(collected.statTimes.size > 0 ? { statTimes: collected.statTimes } : {}),
    };
  }

  /**
   * 分区收集内核（`export` / `preview` 共用）。
   *
   * - `mode === 'content'`：读文件内容 + 算 SHA-256（真实导出）；
   * - `mode === 'size'`：只取字节数（`ctx.fs.statSize`），不解码、不哈希（预览）。
   *
   * 两种模式共用**同一套**单元分组、条目级白名单、单分区字节闸门与告警生成 ——
   * 因此「预览的单元 / 体积 / 告警」与「导出的单元 / 体积 / 告警」逐项相等。
   *
   * 返回值里的 `entries` **只含** `relativePath`/`data`/`contentHash` 三个字段：
   * `FilesSection` 是备份格式的一部分，多带内部字段会被序列化出去；体积走旁路 `sizes`。
   */
  private async collect(
    ctx: HostContext,
    options: ExportOptions,
    mode: 'content' | 'size',
  ): Promise<{
    entries: FilesSection['files'];
    sizes: { relativePath: string; sizeBytes: number }[];
    totalBytes: number;
    warnings: string[];
    /** 被闸门整块剔除的单元（`paths` 由 `droppedUnitPaths()` 决定；空 = 本趟没有剔除） */
    droppedUnits: DroppedUnit[];
    /** size 模式 + 宿主实现 statInfo 时：本趟真正 stat 过的文件（homeDir 相对路径 → mtime） */
    statTimes: Map<string, number>;
  }> {
    const files: FilesSection['files'] = [];
    const statTimes = new Map<string, number>();
    const sizes: { relativePath: string; sizeBytes: number }[] = [];
    const warnings: string[] = [];
    const allow = options.includeItems?.[this.id];
    // issue #37：用「跟随 junction/符号链接」的遍历，并把跟随/跳过的链接写进告警——
    // 此前链接目录及其全部内容被静默排除，备份仍报成功。
    // 枚举走 listRelPaths 钩子（单文件分区覆写它，避免对 home 根整目录递归）。
    let listing: RecursiveListing = { paths: [], skippedLinks: [], skippedDepDirs: [], followedLinks: 0, unreadableDirs: [] };
    try {
      listing = await this.listRelPaths(ctx);
    } catch (err) {
      // ADV-2：**只有 ENOENT 才是「空目录」**（目录真的不存在 = 本机没有该分区的数据）。
      // 其余 errno（EACCES / EPERM / EIO …）意味着「存在但读不出」——把它当空列表的后果是
      // 该分区以 files=0 进包：推送侧会把这当成「本机删光了」，用空分区覆盖远端（审计实测：
      // 一次 EACCES 就把远端唯一对象抹掉），且文案还谎报「共 0 个」。这里直接抛出，交给既有的
      // 分区失败通道（`sync.sectionFailed` / `export.sectionFailed`）——那条路已经保证失败分区
      // 不进入载荷、不进 `sectionIds`，远端一个字节都不会被写。
      if (!isENOENT(err)) {
        throw new Error(msgOf(ctx)('adapter.dirUnreadable', {
          type: this.displayName,
          code: errnoCodeOf(err) ?? 'EIO',
        }));
      }
    }
    // P0-4b / F3-02：链接目标的敏感复核。文件链接的内容由目标决定，进包的名字却是链接名
    // （`skills/keys/x` → `~/.dsh/.credentials.yaml`），只按名字判会整条漏出去（已实证）。这里把命中的
    // 链接从收集面整条拿掉（不读它的字节），并补一条 `skippedLinks{reason:'sensitive'}` ——
    // 下面的 `linkWarnings` 会把它变成报告里可见的一行，绝不静默。
    const sensitiveLinks = new Set(this.dropSensitiveLinks(listing));
    const rels = sensitiveLinks.size === 0
      ? listing.paths
      : listing.paths.filter((rel) => !sensitiveLinks.has(rel));
    // 单元级预筛选（issue #39 Feature 1：sessions 的「最新 N 个」）
    const restricted = await this.restrictUnits(ctx, rels, options);
    if (restricted !== null) warnings.push(...restricted.warnings);
    const keep = restricted?.keep ?? null;
    // ① 先按「单元」分组（零 I/O：只看路径）。单元的成员文件**不保证**在遍历结果里连续，
    //    必须整组一起判定，否则同一单元会被拦腰劈开（半个技能目录 / 半个会话目录）。
    //    `considered` 保序记录，收尾按它还原改造前的文件顺序（未触发闸门时逐项一致）。
    const considered: string[] = [];
    const unitOrder: string[] = [];
    const unitEntries = new Map<string, { rel: string; relPath: string }[]>();
    for (const rel of rels) {
      const relPath = this.relPathOf(rel);
      const unitId = this.unitIdOf(relPath);
      if (keep !== null && !keep.has(unitId)) continue;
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

    // ①.5 预览（size 模式）先把候选文件的体积并发量一遍：`stat` 之间无依赖、也不占内存，
    //      是这条链路上唯一能安全并发的 I/O。预算判定仍在 ② 里按**原顺序**逐单元累加 ——
    //      顺序、剔除集合、告警文案与串行版逐项相同，差别只是「② 里一次次等待的 stat」提前做完了。
    //      内容模式（真实导出）**不**预取：那会把整个分区的字节同时驻留内存，正是字节闸门要防的。
    type StatPrefetch = { sizeBytes: number; mtimeMs: number | null };
    const prefetched = mode === 'size' && considered.length > 1 && this.shouldPrefetchPreviewStat()
      ? new Map<string, StatPrefetch | null>(await mapLimit(considered, this.previewStatConcurrency, async (rel) => {
          try {
            const info = ctx.fs.statInfo !== undefined ? await ctx.fs.statInfo(rel) : null;
            if (info !== null) return [rel, { sizeBytes: info.size, mtimeMs: info.mtimeMs }] as const;
            const size = (await ctx.fs.statSize?.(rel)) ?? null;
            return [rel, size === null ? null : { sizeBytes: size, mtimeMs: null }] as const;
          } catch {
            // 读不出（权限 / 瞬时占用 / 恰好消失）：交回 ② 的 readMember 走原有降级路径（含 ENOENT 语义）
            return [rel, null] as const;
          }
        }))
      : null;

    // ② 逐单元读取 + 累计字节闸门（审计 core-flow F-12 / sync#F-12）。超出 sectionByteLimit() 的
    //    单元**整块**不进备份（仓库语义：单元不可拆分 —— 宁可少带，不可半带）；一旦判定该单元放不下，
    //    它的剩余文件不再读盘（省 I/O，也不为「统计精确」多吃内存）。放不下的单元跳过后**继续尝试
    //    后面的单元**：一个巨型会话不该把它之后的所有内容一起带走（后面的小单元仍可能入选）。
    const limit = this.sectionByteLimit();
    let usedBytes = 0;
    const droppedUnits: DroppedUnit[] = [];
    const keptByRel = new Map<string, { entry: FilesSection['files'][number]; sizeBytes: number }>();
    for (const unitId of unitOrder) {
      const room = limit - usedBytes;
      const pending: { rel: string; entry: FilesSection['files'][number]; sizeBytes: number }[] = [];
      let unitBytes = 0;
      for (const member of unitEntries.get(unitId) ?? []) {
        const pre = prefetched?.get(member.rel) ?? null;
        let read: { data: Uint8Array; sizeBytes: number; contentHash: string };
        if (pre !== null) {
          read = { data: EMPTY_DATA, sizeBytes: pre.sizeBytes, contentHash: '' };
        } else if (mode === 'content' && options.onBytes !== undefined && ctx.fs.statSize !== undefined) {
          // P2-8（F4-04）：收集途中先按 statSize 上报增量字节，超预算直接在 readFile 前停止。
          let probed: number | null = null;
          try {
            probed = await ctx.fs.statSize(member.rel);
          } catch {
            // 留给 readMember 走既有错误口径
          }
          if (probed !== null && unitBytes + probed <= room) options.onBytes(probed, probed);
          read = await this.readMember(ctx, member.rel, mode, statTimes);
          const delta = read.sizeBytes - (probed ?? 0);
          if (delta > 0 && unitBytes + read.sizeBytes <= room) options.onBytes(delta, read.sizeBytes);
        } else {
          read = await this.readMember(ctx, member.rel, mode, statTimes);
          if (mode === 'content' && options.onBytes !== undefined && unitBytes + read.sizeBytes <= room) {
            options.onBytes(read.sizeBytes, read.sizeBytes);
          }
        }
        if (pre !== null && pre.mtimeMs !== null) statTimes.set(member.rel, pre.mtimeMs);
        unitBytes += read.sizeBytes;
        if (unitBytes > room) break;
        // 身份字节（issue #127）：`comparableContent` 定义的「参与哈希的身份内容」同时作为
        // **导出载荷**写出。否则基线与包内字节的口径不一致 —— 子类剔掉的易变字段仍躺在载荷里，
        // hashSection 照样每轮都变（真机现场：self 分区因 sync-autosync.json 的运行态每 ~60s
        // 被判「本地有改动」，一天推 40+ 个内容几乎相同的快照）。
        // 缺省实现返回同一引用 → 其余分区字节/哈希逐字节不变（`files.test.ts` 的 contentHash 断言照旧）。
        const identity = mode === 'content' ? this.comparableContent(member.relPath, read.data) : read.data;
        pending.push({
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
      if (unitBytes > room) {
        // 剔除粒度是**整单元**：`paths` 取该单元分组时的全部成员（不是「读到 break 为止」的那部分），
        // 否则报告只会列出前半截文件，用户按它清理会漏。
        const paths = this.droppedUnitPaths(unitId, (unitEntries.get(unitId) ?? []).map((member) => member.relPath));
        droppedUnits.push(paths === undefined ? { unitId } : { unitId, paths });
        continue;
      }
      usedBytes += unitBytes;
      for (const p of pending) keptByRel.set(p.rel, { entry: p.entry, sizeBytes: p.sizeBytes });
    }
    // ③ 按 ① 的顺序落盘（未触发闸门时与改造前的文件顺序逐项一致）
    for (const rel of considered) {
      const kept = keptByRel.get(rel);
      if (kept === undefined) continue;
      files.push(kept.entry);
      sizes.push({ relativePath: kept.entry.relativePath, sizeBytes: kept.sizeBytes });
    }
    // 绝不静默：被整块剔除的单元写进告警（导出报告可见），并给出上限与实际保留量
    if (droppedUnits.length > 0) {
      const shown = droppedUnits.slice(0, MAX_UNITS_PER_GATE_WARNING).map((unit) => unit.unitId);
      const rest = droppedUnits.length - shown.length;
      warnings.push(msgOf(ctx)('adapter.fileSectionByteLimit', {
        type: this.displayName,
        limit: formatBytes(limit),
        kept: formatBytes(usedBytes),
        count: String(droppedUnits.length),
        detail: (rest > 0 ? [...shown, `(+ ${rest})`] : shown).join(', '),
      }));
    }
    if (rels.length === 0) warnings.push(msgOf(ctx)('adapter.dirEmpty', { type: this.displayName }));
    warnings.push(...linkWarnings(msgOf(ctx), this.displayName, listing));
    return { entries: files, sizes, totalBytes: usedBytes, warnings, droppedUnits, statTimes };
  }

  /**
   * 分区清单枚举（`export` / `preview` 共用；两者必须走同一份清单，否则预览与导出分叉）。
   *
   * **单文件分区必须覆写它**：`AgentInstructionsAdapter` 的 `baseDir` 是 ''（AGENTS.md 就放在
   * `$DSH_HOME` 根），走缺省实现会递归**整个 home** —— 实测 4016 个文件 / 242 MB / 4.8 s，而且
   * 选择器会把 `profiles/`、`sessions/`、`attachments/` 这些无关目录当成该分区的「单元」。
   */
  protected async listRelPaths(ctx: HostContext): Promise<RecursiveListing> {
    return listFilesDetailed(ctx.fs, this.baseDir);
  }

  /**
   * 链接目标的敏感复核（P0-4b / F3-02）。
   *
   * 为什么必须在收集侧再做一次：`isSensitiveHomeRel` / `isSensitiveFileName` 判的都是**名字**，
   * 而文件链接的「名字」是链接名、内容是目标字节 —— `skills/keys/x → ~/.dsh/.credentials.yaml`
   * 两边都不命中，凭据明文就会以 `x` 的名字进包（实测确认）。判据只从这里取，两份单一来源：
   * `utils/paths.ts` 的 `isSensitiveHomeRel`（凭据/token 形态）+ `core/backup-plan.ts` 的
   * `isSensitiveFileName`（凭据名 / 私钥证书形态）。
   *
   * 判定在 adapter（而不是 walker）里做的原因：敏感表在 core，`utils/` 不得反向依赖 core；
   * walker 只如实记录 `followedFileLinks`（链接名 → 目标），判定留给消费方。
   *
   * @returns 命中的链接自身的 homeDir 相对路径（调用方据此把它们从收集面剔除）
   */
  protected dropSensitiveLinks(listing: RecursiveListing): string[] {
    const hit: string[] = [];
    for (const link of listing.followedFileLinks ?? []) {
      if (!isSensitiveHomeRel(link.target) && !isSensitiveFileName(link.target)) continue;
      hit.push(link.path);
      // 报告可见性：与 loop / outside-home / broken 同一档（linkWarnings 逐条汇总，超出折叠）。
      listing.skippedLinks.push({ path: link.path, reason: 'sensitive' });
    }
    return hit;
  }

  /**
   * 读一个成员文件。
   *
   * - `content`：读内容并按需算 SHA-256（真实导出）；
   * - `size`：优先 `ctx.fs.statSize`（只 stat，不读内容）；门面未实现或返回 null（文件消失 /
   *   读不到）时**退回 readFile** —— 与改造前把「读不到」暴露成同一个错误，绝不把未知体积
   *   当成 0（0 会让字节闸门少算，把本该剔除的单元放进预览，预览与导出就分叉了）。
   *
   * 受保护而非私有（issue #71）：`SkillsAdapter` 的成员有一部分**不在磁盘上**
   * （来自 `ctx.skills` 技能服务的技能被重建成 `<name>/SKILL.md` 虚拟路径），
   * 需要在这里按路径分流 —— 覆写后基类的单元分组 / 字节闸门 / 告警 / 预览-导出一致性全部照旧。
   */
  protected async readMember(
    ctx: HostContext,
    rel: string,
    mode: 'content' | 'size',
    statTimes?: Map<string, number>,
  ): Promise<{ data: Uint8Array; sizeBytes: number; contentHash: string }> {
    if (mode === 'size') {
      // 优先 statInfo：一次 stat 同时拿体积与 mtime（sessions 的排序时间顺带就有了，
      // 省掉 unitActivityTimes 的第二趟逐文件 stat —— 实测会话树 983 个文件）。
      if (ctx.fs.statInfo !== undefined) {
        const info = await ctx.fs.statInfo(rel);
        if (info !== null) {
          statTimes?.set(rel, info.mtimeMs);
          return { data: EMPTY_DATA, sizeBytes: info.size, contentHash: '' };
        }
      }
      const size = (await ctx.fs.statSize?.(rel)) ?? null;
      if (size !== null) return { data: EMPTY_DATA, sizeBytes: size, contentHash: '' };
    }
    const data = await ctx.fs.readFile(rel);
    return { data, sizeBytes: data.byteLength, contentHash: mode === 'content' ? sha256Hex(data) : '' };
  }

  /**
   * 本机同一条目的摘要：能定位真实文件就分块哈希（内存 = 一块），否则退回整读。
   *
   * 2 GiB 会话日志在旁路分支上必须走前者 —— 否则「比对」这一步就把峰值拉回 2 GiB。
   */
  private async digestLocal(target: ImportContext['target'], relativePath: string): Promise<string> {
    const root = sectionFileRoot(this.id) === 'osHome'
      ? (target.osHomeDir ?? homedir())
      : target.homeDir;
    const abs = path.join(root, this.baseDir, relativePath);
    if (root !== '' && existsSync(abs)) return sha256File(abs);
    return sha256Hex(await target.fs.readFile(path.join(this.baseDir, relativePath)));
  }

  /** 单元清单（零 I/O：直接由 export 产物归并）。 */
  listUnits(section: ExportSection<FilesSection>): ExportUnit[] {
    // files 可能缺省（空分区 / 手写 section）：按空表处理，不抛错 —— 选择器对任何分区都会调 listUnits
    return unitsFromFiles(this.id, section.data.files ?? [], (rel) => this.unitIdOf(rel));
  }

  /**
   * **身份内容**（相对 baseDir 路径 + 盘上/包内字节 → 参与哈希与导出的字节）。
   *
   * 缺省 = **原字节**：对文件类分区来说「相对路径 + 内容哈希」就是身份语义，不得改动。
   * 覆写者只应用于剔除**不属于「配置身份」的易变字段**（见 SelfAdapter 的两个调度配置：
   * 运行态每轮都被改写，整文件哈希会恒判 Conflict —— issue #73；同一批字段还会让
   * 分区 hash 每轮都变 → 自动同步每轮真推一次 —— issue #127）。
   *
   * 用途有两处，且**必须共用同一份字节**，否则「判等」与「落地」分叉：
   *   1. analyzeImport 的幂等判定（包内 vs 盘上）；
   *   2. collect() 的导出载荷与 contentHash —— hashSection 按字节算分区 hash，
   *      载荷里留着易变字段就等于每轮都判「本地有改动」。
   * 两条契约：
   *   1. **必须收敛**：applyItem 写盘后再分析一次必须判 Skip，否则同步永不收敛；
   *   2. **未改写时返回同一引用** —— 调用方据此复用导入侧已算好的 contentHash，
   *      不给 sessions 这类大分区白算一遍哈希。
   * 判不出可比形态（解析失败等）时必须**原样返回**：绝不把「判不出来」当成「相同」或「不同」。
   */
  protected comparableContent(_relativePath: string, data: Uint8Array): Uint8Array {
    return data;
  }

  /**
   * 有界并发预读本机文件（**只做读**，不做任何判定、不产出任何计划项）。
   *
   * 并发度复用 `previewStatConcurrency`（16）：读之间无依赖，与预览的 `stat` 是同一类 I/O 洪峰
   * （实测 20k 次串行 2356 ms / 16 路 908 ms，见该字段注释），所以不另造第二个上限数字。
   *
   * 三条硬约束：
   *  1. **保序**：`返回[i]` 恒对应 `relPaths[i]` —— `mapLimit` 本身保序，槽位又按 index 归位；
   *     完成的先后不参与任何判定，冲突/创建/Skip 的顺序与串行版逐字相同。
   *  2. **内存有界**：每批（= 一个并发窗口）读完后把字节计入驻留量；一旦超过
   *     `analyzeReadPrefetchBytes()` 就停止预读，剩余条目返回 `defer`，由判定循环单条串行读
   *     （读完即丢）。越阈值既不失败、也不放成无上限并发。
   *  3. **不吞异常**：单条读的失败也是一条数据（`error` 槽位），交给判定循环按 errno 分流。
   */
  private async prefetchLocalEntries(relPaths: readonly string[], ctx: ImportContext): Promise<LocalReadSlot[]> {
    const out: LocalReadSlot[] = [];
    if (relPaths.length === 0) return out;
    const concurrency = Math.max(1, Math.trunc(this.previewStatConcurrency) || 1);
    const budget = this.analyzeReadPrefetchBytes();
    let retained = 0;
    for (let start = 0; start < relPaths.length; start += concurrency) {
      const batch = relPaths.slice(start, start + concurrency);
      const reads = await mapLimit(batch, concurrency, (rel) => readLocalEntry(ctx.target.fs, rel));
      for (const read of reads) {
        out.push(read);
        if (read.kind === 'data') retained += read.data.byteLength;
      }
      if (retained > budget) break;
    }
    // 预算耗尽：剩余条目不再预读，标记为 defer 交给判定循环按需单条读（那里读完即丢）。
    while (out.length < relPaths.length) out.push({ kind: 'defer' });
    return out;
  }

  async analyzeImport(data: FilesSection, ctx: ImportContext): Promise<PlanItem[]> {
    const msg = ctx.msg;
    const items: PlanItem[] = [];
    // 第一步：按 data.files 的原顺序定出「哪些条目要读本机文件」（内部保留路径 / 旁路条目都不读）。
    // 这份决定**只算一次**：判定循环按同一个数组推进 readCursor，两处各算一遍就会错位。
    const readPathOf = data.files.map((file) => {
      if (isReservedInternalRel(normalizePath(path.join(this.baseDir, file.relativePath)))) return null;
      if (ctx.externalEntries?.get(file.relativePath) !== undefined) return null;
      return path.join(this.baseDir, file.relativePath);
    });
    // 第二步：有界并发预读。并发只改变「读」的耗时，不改变判定的顺序（见 prefetchLocalEntries）。
    const prefetched: Array<LocalReadSlot | null> = await this.prefetchLocalEntries(
      readPathOf.filter((rel): rel is string => rel !== null),
      ctx,
    );
    let readCursor = 0;
    let identityIndex: Map<string, string> | null | undefined;
    const resolveIdentityRel = async (expectedRel: string): Promise<string | null> => {
      if (!/[^\u0000-\u007f]/.test(expectedRel)) return null;
      if (identityIndex === undefined) {
        try {
          const all = await ctx.target.fs.listRecursive(this.baseDir);
          const map = new Map<string, string>();
          for (const entry of all) {
            const key = normalizePathIdentity(entry);
            if (!map.has(key)) map.set(key, entry);
          }
          identityIndex = map;
        } catch {
          identityIndex = null;
        }
      }
      if (identityIndex === null) return null;
      const found = identityIndex.get(normalizePathIdentity(expectedRel));
      return found !== undefined && normalizePath(found) !== normalizePath(expectedRel) ? found : null;
    };
    for (let index = 0; index < data.files.length; index += 1) {
      const file = data.files[index] as FilesSection['files'][number];
      const id = `${this.id}:${file.relativePath}`;
      // Phase 2：声明最小可拆单元（与 listUnits 同一套 unitIdOf 规则）。
      // 计划项是逐文件的，但选择器要按「一个技能 bundle / 一次会话」勾选，两端因此对齐。
      const unitId = `${this.id}:${this.unitIdOf(file.relativePath)}`;
      // F23 修复：不可信 import 不得写内部 control-plane namespace。
      // 检查 baseDir+ref 解析后的 homeDir 相对路径（self 适配器 baseDir='dsh-config-manager' 是主投毒向量）。
      const resolvedRel = normalizePath(path.join(this.baseDir, file.relativePath));
      if (isReservedInternalRel(resolvedRel)) {
        items.push({
          id, unitId, kind: 'Error', adapter: this.id,
          description: msg('adapter.fileReserved', { path: file.relativePath }), severity: 'error',
        });
        continue;
      }
      // P2：超大条目已落盘（`file.data` 为空），比对改走盘上文件 —— 尺寸先判，
      // 只有尺寸相等才读回本机文件算精确哈希（不相等已经能判 Conflict，不必花一次全量读）。
      const external = ctx.externalEntries?.get(file.relativePath);
      if (external !== undefined) {
        let localSize: number | null = null;
        try {
          const probe = path.join(this.baseDir, file.relativePath);
          localSize = ctx.target.fs.statSize !== undefined
            ? await ctx.target.fs.statSize(probe)
            : (await ctx.target.fs.readFile(probe)).byteLength;
        } catch (error) {
          if (!isENOENT(error)) {
            items.push({
              id, unitId, kind: 'Error', adapter: this.id,
              description: msg('adapter.fileUnreadable', { type: this.displayName, path: file.relativePath, code: errnoCodeOf(error) ?? 'EIO' }),
              severity: 'error',
            });
            continue;
          }
          localSize = null;
        }
        if (localSize === null) {
          items.push({
            id, unitId, kind: 'Create', adapter: this.id,
            description: msg('adapter.fileCreate', { type: this.displayName, path: file.relativePath }), severity: 'info',
            target: { adapter: this.id, ref: file.relativePath },
          });
        } else if (
          localSize !== external.size
          || (await this.digestLocal(ctx.target, file.relativePath)) !== file.contentHash
        ) {
          items.push({
            id, unitId, kind: 'Conflict', adapter: this.id,
            description: msg('adapter.fileDiff', { path: file.relativePath }), severity: 'warning',
            target: { adapter: this.id, ref: file.relativePath },
          });
        } else {
          items.push({ id, unitId, kind: 'Skip', adapter: this.id, description: msg('adapter.fileSame', { path: file.relativePath }), severity: 'info' });
        }
        continue;
      }
      // 按原输入顺序消费预读槽位：`prefetched[readCursor]` 与当前条目一一对应（保序见
      // prefetchLocalEntries）。用后置 null 释放该槽位，让驻留量随循环下降 —— 峰值只剩
      // 「尚未消费的预读窗口」，而不是整份预读结果。
      const slot = readCursor;
      readCursor += 1;
      const prefetchedEntry = prefetched[slot] ?? { kind: 'defer' as const };
      prefetched[slot] = null;
      const expectedRel = readPathOf[index] ?? path.join(this.baseDir, file.relativePath);
      // `defer` = 预读因内存闸门提前收手：这里单条串行读，读完即丢（同一条读取路径）。
      let read = prefetchedEntry.kind === 'defer'
        ? await readLocalEntry(ctx.target.fs, expectedRel)
        : prefetchedEntry;
      if (read.kind === 'error' && isENOENT(read.error)) {
        const altRel = await resolveIdentityRel(expectedRel);
        if (altRel !== null) read = await readLocalEntry(ctx.target.fs, altRel);
      }
      let current: Uint8Array | null = null;
      if (read.kind === 'error') {
        // 为什么只放行 ENOENT：「读不出」不等于「不存在」。EACCES/EPERM/EBUSY/EIO 若也当成
        // Create，执行期文件一旦可读就会整份覆盖 —— 用户既没看到冲突，也丢了本机独有的事件。
        // Error 项不带 target，写入闸门（planItemWritesTarget）天然拦下，零写入无需另加判断。
        if (!isENOENT(read.error)) {
          items.push({
            id, unitId, kind: 'Error', adapter: this.id,
            description: msg('adapter.fileUnreadable', {
              type: this.displayName,
              path: file.relativePath,
              code: errnoCodeOf(read.error) ?? 'EIO',
            }),
            severity: 'error',
          });
          continue;
        }
        current = null;
      } else {
        current = read.data;
      }
      if (current === null) {
        items.push({
          id, unitId, kind: 'Create', adapter: this.id,
          description: msg('adapter.fileCreate', { type: this.displayName, path: file.relativePath }), severity: 'info',
          target: { adapter: this.id, ref: file.relativePath },
        });
      } else {
        // 幂等判定统一走 comparableContent（缺省 = 原字节）；包内文件未被改写时复用已算好的
        // contentHash，不给 sessions 这类大分区白算一遍哈希（盘上文件本来就要现算）。
        const importedComparable = this.comparableContent(file.relativePath, file.data);
        const importedHash = importedComparable === file.data ? file.contentHash : sha256Hex(importedComparable);
        if (sha256Hex(this.comparableContent(file.relativePath, current)) === importedHash) {
          items.push({ id, unitId, kind: 'Skip', adapter: this.id, description: msg('adapter.fileSame', { path: file.relativePath }), severity: 'info' });
        } else {
          const allowPreview = !isSensitiveFileName(file.relativePath) && !isSensitiveHomeRel(file.relativePath);
          const localText = allowPreview ? decodeTextPreview(current) : undefined;
          const remoteText = allowPreview ? decodeTextPreview(file.data) : undefined;
          items.push({
            id, unitId, kind: 'Conflict', adapter: this.id,
            description: msg('adapter.fileDiff', { path: file.relativePath }), severity: 'warning',
            ...(localText !== undefined || remoteText !== undefined
              ? {
                  conflictPreview: {
                    ...(localText !== undefined ? { local: localText } : {}),
                    ...(remoteText !== undefined ? { remote: remoteText } : {}),
                  },
                }
              : {}),
            target: { adapter: this.id, ref: file.relativePath },
          });
        }
      }
    }
    return items;
  }

  /**
   * 写入前是否拦截 `$DSH_HOME` 保留内部路径（profiles/、sessions/ 等）。
   * 缺省 true；`PluginDataAdapter` 对 `osHome` / `absolute` 根由自身按根精确拦截，避免误杀 `~/sessions` 等合法目录。
   */
  /**
   * 预览（size 模式）是否允许按 `ctx.fs` 预取 stat（P2-05：多根适配器如 `PluginDataAdapter`
   * 的 relPath 含 osHome / dshHome / absolute 三根，需覆写为 false 以走按根切换的 `readMember`）。
   */
  protected shouldPrefetchPreviewStat(): boolean {
    return true;
  }

  protected enforceReservedInternalRel(_item: PlanItem, _ctx: ImportContext): boolean {
    return true;
  }

  async applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    const msg = ctx.msg;
    const ref = item.target?.ref;
    if (!ref) return { ok: false, message: msg('adapter.missingTargetRef') };
    // F23 修复：apply 前拒绝写内部 control-plane namespace（纵深防御，analyzeImport 已标 Error）
    const resolvedRel = normalizePath(path.join(this.baseDir, ref));
    if (this.enforceReservedInternalRel(item, ctx) && isReservedInternalRel(resolvedRel)) {
      return { ok: false, message: msg('adapter.fileReserved', { path: ref }) };
    }
    // INV-FS-008 写入期围栏（执行前复查）：目标所在的目录段被换成链接、或目标本身是链接 ⇒ 整项拒绝。
    // 必须在**所有分支之前**判：下面既有门面写（`writeThroughFacade`），也有大条目的裸 fs 分支
    // （mkdir/copyFile/rename，不经 atomic primitive），一处漏判就是一条写穿路径。
    const rootAbs = this.sectionRootAbs(ctx);
    const denied = importWriteDenial(rootAbs, path.join(this.baseDir, ref));
    if (denied !== null) {
      return { ok: false, message: importWriteEscapeError(ctx, ref, denied).message };
    }
    const data = ctx.sections.get(this.id) as FilesSection | undefined;
    const file = data?.files.find((f) => f.relativePath === ref);
    if (!file) return { ok: false, message: msg('adapter.dataMissingFile', { ref }) };
    const external = ctx.externalEntries?.get(ref);
    if (external !== undefined) {
      // P2：内容在临时文件里（`file.data` 为空）。宿主门面没有流式写口，因此优先用真实路径
      // `copyFile`（不把整条读进内存）；拿不到真实路径或复制失败时退回 `writeFile`（行为与改造前一致）。
      const absolute = path.join(rootAbs, this.baseDir, ref);
      if (fsSync.existsSync(rootAbs)) {
        try {
          // 目标单元的父目录可能还不存在（新会话目录）—— copyFile 不会替你建，缺了会 ENOENT
          await fs.mkdir(path.dirname(absolute), { recursive: true });
          // 先复制到同目录 tmp 再 rename：直接 copyFile 到目标会让**正在读这份日志**的宿主
          // 看到半截文件（大日志尤其明显，写入要几百毫秒），也就是一次非原子覆盖。rename 在
          // 同卷上是原子的：目标要么旧完整、要么新完整，中间态不存在。
          const tmp = `${absolute}.cm-import-${process.pid}-${Date.now().toString(36)}.tmp`;
          try {
            await fs.copyFile(external.path, tmp);
            await fs.rename(tmp, absolute);
          } catch (err) {
            await fs.rm(tmp, { force: true }).catch(() => undefined);
            throw err;
          }
          return { ok: true };
        } catch {
          // 落到下面：门面写入（含测试用的内存 fs）
        }
      }
      // 大条目绝不能整读进内存当兜底（2 GiB 缓冲 + Node readFile 的 2 GiB 硬上限）；
      // 没有可用的真实写入口时明确失败，别把进程拖死、也别静默写坏。
      if (external.size > EXTERNAL_ENTRY_THRESHOLD) {
        throw new Error(msg('import.externalWriteUnsupported', { path: ref, size: String(Math.round(external.size / (1024 * 1024))) }));
      }
      await this.writeThroughFacade(ctx, path.join(this.baseDir, ref), await fs.readFile(external.path));
      return { ok: true };
    }
    await this.writeThroughFacade(ctx, path.join(this.baseDir, ref), file.data);
    return { ok: true };
  }

  /**
   * 经宿主门面写一个文件，并把「目标被占用」翻译成用户能动作的文案。
   *
   * 为什么单独包一层：门面写是「同目录 tmp + rename」，而 Windows 上目标只要有**任何打开的
   * 句柄**，rename 就恒返 EPERM，重试也用尽。此时真实原因是「DSH 正在用这份日志」，用户要做的
   * 是关掉 DSH 再重试；把裸 EPERM 抛上去只能得到一句 operation not permitted，还会在
   * `rollbackOnError=true` 下把整笔导入回滚掉。所以这里显式识别占用码并给出可动作的文案。
   */
  private async writeThroughFacade(ctx: ImportContext, relPath: string, data: Uint8Array): Promise<void> {
    return writeImportFile(ctx, {
      section: this.id,
      root: this.sectionRootAbs(ctx),
      target: relPath,
      data,
    });
  }

  /**
   * 本分区文件目标的根（绝对路径）。
   *
   * 台账 B11：`pluginData` / `pluginAssets` 的根是**系统主目录**，其余分区是 `$DSH_HOME`。
   * 根选择只走 `core/backup.ts` 的单一事实源（`sectionFileRoot` / `osHomeDirOf`），不在写路径上另猜。
   */
  private sectionRootAbs(ctx: ImportContext): string {
    return sectionFileRoot(this.id) === 'osHome' ? osHomeDirOf(ctx.target) : ctx.target.homeDir;
  }

  /**
   * 结构校验（5 个文件类分区共用：skills / agentPresets / agentInstructions / sessions / self）。
   *
   * **整段样板都接入共享骨架 `validateJsonSection`** —— t7 接入 version 守卫与形状检查收尾，t11 接入
   * object 守卫；dataVersion 由注册表按 `this.id` 派生，等价于此前的字面量 `!== 1`
   * （SECTION_DATA_VERSION = 1）。本类里已无手写样板。
   *
   * object 守卫的**文案**为什么还要参数：文件类分区历史上用的是**专用消息键**
   * `adapter.validate.fileSection`（'文件分区数据必须是对象'，不含 `{subject}` 占位符），与骨架缺省的
   * `adapter.validate.object` + `{subject}` 是**键**级差异 —— 第 5 参 subject 补不了它。t11 给骨架加了
   * 可选第 6 参 `objectMessageKey`，这里传专用键：5 个分区的用户可见报错文案与改造前**逐字相同**，
   * 同时不放任何手写样板。等价由 src/adapters/file-collection.test.ts 与 outputs/t7-equiv/ 的差分脚本钉住。
   */
  async validate(data: FilesSection, msg: MsgFunc = zhMsg): Promise<ValidationResult> {
    // 第 5 参 subject 传 this.id 即骨架缺省语义（专用键不含 {subject}，取值不影响输出）
    return validateJsonSection<FilesSection>(this.id, data, msg, (section, issues) => {
      if (!Array.isArray(section.files)) {
        issues.push({ path: 'files', message: msg('adapter.validate.array', { subject: 'files' }), severity: 'error' });
      } else {
        for (const f of section.files) {
          if (f === null || typeof f !== 'object' || typeof f.relativePath !== 'string' || f.relativePath === '') {
            issues.push({ path: 'files[]', message: msg('adapter.validate.fileRelativePath'), severity: 'error' });
          }
        }
      }
    }, this.id, 'adapter.validate.fileSection');
  }
}

