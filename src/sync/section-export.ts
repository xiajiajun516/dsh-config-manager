/**
 * 分区导出编排（计划 `docs/plans/2026-11-28-sync-attachments.md` D1/D2 的下沉模块）。
 *
 * 为什么单独成模块：这套编排要被 push / merge() 本地侧 / 落地后重导 / hasLocalChanges 四个入口共用，
 * 且每个入口都必须遵守同两条纪律 ——
 *  ① 伴随分区（`attachments`）只按 **D2 白名单**导出：白名单输入必须是「本机那份 sessions 产物」，
 *    绝不允许裸 `adapter.export(ctx, { includeSecrets: false })`（那会把整个附件库都装进载荷）；
 *  ② 白名单不许**二次导出** sessions：push 循环里 sessions 先于 attachments 产出，产物顺着参数传下来；
 *    没有同源产物可传的入口（settle / merge / hasLocalChanges）在这里自己导**一次**。
 *
 * ③ 载荷自洽（ADV-1）：sessions 载荷真正引用的附件对象必须都在附件载荷里。引用面索引按
 *   `mtime + size` 采信缓存，等长改写看不出来 —— 这里用**即将入包的那份字节**复核一次，并在
 *   必要时只重导一次（见 `reconcileRefs`）。
 *
 * 边界：只依赖 `src/core/**` 的纯函数与类型、`src/schema/**`、本目录的两个纯模块
 * （`companion-sections.ts` 的派生/白名单、`round-export-cache.ts` 的单轮缓存），以及
 * `src/adapters/**` 里**纯解析/纯索引**的三件（`refsOfLogBytes`、附件引用索引、会话单元 id）。
 * 不 import `src/index.ts`，不碰 client 端，也不持有引擎状态 —— 引擎只把当下环境交进来。
 */
import type { ConfigAdapter, ExportOptions, ExportSection, HostContext, SecretScanner } from '../core/types.ts';
import type { MsgFunc } from '../core/messages.ts';
import { redactFileSectionSecrets } from '../core/exporter.ts';
import { sanitizeSectionData } from '../core/section-sanitize.ts';
import { declareBundledSessionsInWorkspaces } from '../core/session-select.ts';
import { isFileSection } from '../schema/config.ts';
import type {
  FileSectionSecretManifestEntry,
  FileSectionSecretRecord,
  FilesSection,
  SectionData,
  SectionId,
} from '../schema/types.ts';
import { refsOfLogBytes, resetAttachmentsScanCache } from '../adapters/attachments.ts';
import { loadAttachmentRefCache, saveAttachmentRefCache } from '../adapters/attachment-index-cache.ts';
import { sessionUnitIdOf } from '../adapters/session-units.ts';
import { toPosixRel } from '../adapters/units.ts';
import { attachmentIdOfRelPath } from '../utils/attachment-refs.ts';
import type { AttachmentRefMeta } from '../utils/attachment-refs.ts';
import { CONTENT_ADDRESSED_SECTIONS, attachmentWhitelist, isCompanionSection } from './companion-sections.ts';
import { assertPluginDataSectionBytes } from './plugin-data-limit.ts';
import { createHash } from 'node:crypto';

import type { RoundExportCache } from './round-export-cache.ts';

/** 可选分区（sessions）的导出参数：显式勾选清单优先于「最新 N 个」。 */
export interface SessionsExportOption {
  limit?: number;
  include?: string[];
}

/**
 * 一个分区**实际会进载荷**的字节（#165：同步侧与导出侧同一套判定）。
 *
 * 为什么必须在这里统一：AGENTS.md 的硬规则是「『本地有改动』与导出载荷必须是同一份字节」——
 * 只要有一条入口还拿未脱敏的 `section.data` 去算 hash（或去上行），脱敏本身就会让 hash 每轮都变，
 * 自动同步退化成「每轮真推一次」。所以 push / merge 本地侧 / 落地后重导 / hasLocalChanges
 * 四个入口都走这一个函数。
 *
 * 语义：
 * - `includeSecrets=true`（凭据值保留、随后整体加密）→ 原样返回，不做任何改写；
 * - 文件类分区 → `redactFileSectionSecrets`（#164 的唯一实现：文本级脱敏 + 默认排除 + 二进制跳过）；
 *   它返回 null（不是 files 形状）时原样返回，绝不猜；
 * - 其它分区 → `sanitizeSectionData`（issue #136，剥值 + 标 `redactedPaths`）。
 */
export function packageSectionData(args: {
  adapter: ConfigAdapter;
  data: SectionData;
  includeSecrets: boolean;
  scanner: SecretScanner;
}): { data: SectionData; redactions: FileSectionSecretRecord[] } {
  const { adapter, data, scanner } = args;
  if (args.includeSecrets) return { data, redactions: [] };
  if (!isFileSection(adapter.id)) {
    return { data: sanitizeSectionData(adapter, scanner, data).sanitized as SectionData, redactions: [] };
  }
  const outcome = redactFileSectionSecrets(scanner, data);
  if (outcome === null) return { data, redactions: [] };
  const redactions: FileSectionSecretRecord[] = [
    ...outcome.redactedPaths.map((path) => ({ path, action: 'redacted' as const })),
    ...outcome.excluded.map((e) => ({ path: e.path, action: 'excluded' as const, reason: e.reason })),
  ];
  if (redactions.length === 0) return { data, redactions: [] };
  return { data: outcome.data as SectionData, redactions };
}

/**
 * 把文件类分区的脱敏/排除清单变成用户可见告警：**只有路径与原因码，绝不带值**。
 *
 * 目标机据此判断「这一行被剥空」还是「本来就没有」；一处一行，不聚合成摘要（聚合会把路径藏起来）。
 */
export function fileSectionRedactionWarnings(
  msg: MsgFunc,
  section: SectionId,
  redactions: readonly FileSectionSecretRecord[],
): string[] {
  return redactions.map((r) => (r.action === 'excluded'
    ? msg('sync.fileSectionSecretExcluded', { section, path: r.path, reason: r.reason ?? '' })
    : msg('sync.fileSectionSecretRedacted', { section, path: r.path })));
}

/** 引擎交给编排器的当下环境（每次调用现取，绝不缓存引擎状态）。 */export interface SectionExportEnv {
  ctx: HostContext;
  /** 顺序即 adapters 注册顺序（`sessions` 恒在 `attachments` 之前）。 */
  adapters: readonly ConfigAdapter[];
  scanner: SecretScanner;
  /** 单轮缓存（null = 停用：外部手动 API 不走缓存）。 */
  cache: RoundExportCache | null;
  /** 文案（引擎注入，保证告警键与其它路径同源）。 */
  msg: MsgFunc;
  /** pluginData 区域白名单（`pluginData:<relPath>`；缺省/空 = 不带任何区域，绝不退化成全量）。 */
  pluginDataInclude?: readonly string[];
  /** pluginAssets 区域白名单（`pluginAssets:<relPath>`；缺省/空 = 不带任何区域，绝不退化成全量）。 */
  pluginAssetsInclude?: readonly string[];
  /** customData 区域白名单（`customData:<区域身份>`；缺省/空 = 不带任何区域）。 */
  customDataInclude?: readonly string[];
}

export class SectionExporter {
  /** 引擎交给编排器的当下环境（每次调用现取）。 */
  private readonly env: SectionExportEnv;
  /** 同一次编排内的导出复用（AUD-E1；实例寿命 = 一次入口调用，故不会跨轮）。 */
  private readonly reused = new Map<string, ExportSection>();

  constructor(env: SectionExportEnv) {
    this.env = env;
  }

  /**
   * sessions 分区的导出选项（opt-in 分区）：显式勾选清单优先于「最新 N 个」。
   *
   * 为什么 include 非空时必须让 limit 失效：adapter 里 restrictUnits（最新 N 个）先于
   * includeItems 白名单执行 —— 两者叠加得到的是交集，用户要的是他勾中的那些。
   * 返回值直接展开进 adapter.export 的 options，其余分区恒返回 {}（零变化）。
   */
  static sessionOptions(
    sectionId: SectionId,
    sessions: SessionsExportOption | undefined,
  ): { sessions?: { limit?: number }; includeItems?: Partial<Record<SectionId, string[]>> } {
    if (sectionId !== 'sessions' || sessions === undefined) return {};
    const include = (sessions.include ?? []).filter((id) => typeof id === 'string' && id !== '');
    if (include.length > 0) return { sessions: {}, includeItems: { sessions: include } };
    return { sessions: sessions.limit === undefined ? {} : { limit: sessions.limit } };
  }

  /**
   * pluginData 分区的导出选项（区域级白名单，与 v2 `scan-scope.ts` 同口径）：
   * 缺省/空数组 = `includeItems: { pluginData: [] }`（一个区域都不带，绝不退化成全量导出）。
   */
  static pluginDataOptions(
    sectionId: SectionId,
    pluginDataInclude: readonly string[] | undefined,
  ): { includeItems?: Partial<Record<SectionId, string[]>> } {
    if (sectionId !== 'pluginData') return {};
    return { includeItems: { pluginData: [...(pluginDataInclude ?? [])] } };
  }

  /** pluginAssets 分区导出选项（区域级白名单，与 pluginData 同口径：空/缺省 = 不带任何区域）。 */
  static pluginAssetsOptions(
    sectionId: SectionId,
    pluginAssetsInclude: readonly string[] | undefined,
  ): { includeItems?: Partial<Record<SectionId, string[]>> } {
    if (sectionId !== 'pluginAssets') return {};
    return { includeItems: { pluginAssets: [...(pluginAssetsInclude ?? [])] } };
  }

  /** customData 分区导出选项（区域级白名单，与 pluginData 同口径：空/缺省 = 不带任何区域）。 */
  static customDataOptions(
    sectionId: SectionId,
    customDataInclude: readonly string[] | undefined,
  ): { includeItems?: Partial<Record<SectionId, string[]>> } {
    if (sectionId !== 'customData') return {};
    return { includeItems: { customData: [...(customDataInclude ?? [])] } };
  }

  /** 合并单分区导出选项（sessions + pluginData + pluginAssets，其余分区恒为空对象）。 */
  static sectionOptions(
    sectionId: SectionId,
    sessions: SessionsExportOption | undefined,
    pluginDataInclude: readonly string[] | undefined,
    pluginAssetsInclude?: readonly string[] | undefined,
    customDataInclude?: readonly string[] | undefined,
  ): { sessions?: { limit?: number }; includeItems?: Partial<Record<SectionId, string[]>> } {
    if (sectionId === 'sessions') return SectionExporter.sessionOptions(sectionId, sessions);
    if (sectionId === 'pluginData') return SectionExporter.pluginDataOptions(sectionId, pluginDataInclude);
    if (sectionId === 'pluginAssets') return SectionExporter.pluginAssetsOptions(sectionId, pluginAssetsInclude);
    if (sectionId === 'customData') return SectionExporter.customDataOptions(sectionId, customDataInclude);
    return {};
  }

  /** 伴随分区 adapter（当前只有 attachments；由 `isCompanionSection` 判定，不看 portability）。 */
  companions(): ConfigAdapter[] {
    return this.env.adapters.filter((a) => isCompanionSection(a.id));
  }

  /**
   * 本机 sessions 导出产物 = 伴随分区（attachments）白名单的**唯一**来源（D2）。
   *
   * `fresh` = 绕开单轮缓存：基线/落地结算要的是本机此刻的字节，吃到写盘前的缓存会把基线记成旧内容。
   * 拿不到（adapter 缺失 / 导出抛错）返回 `null`，由调用方解释成「白名单为空」——少带对象，
   * 绝不因此把整轮同步变成硬失败，也绝不退回「整库导出」。
   */
  async localSessions(fresh = false, sessions?: SessionsExportOption): Promise<ExportSection | null> {
    const adapter = this.env.adapters.find((a) => a.id === 'sessions');
    if (adapter === undefined) return null;
    // 与「即将入包的那一份」**同参**（AUD-E2）：`limit` / `include` 必须一起带上。否则受限推送的基线
    // 只是一份子集，比对时却拿全量 sessions 的引用面 ⇒ sessions 字节与附件白名单都和基线不同源，
    // 每轮轮询都判「有改动」并真推一次（违反「同一份字节」硬规则）。
    const opts: ExportOptions = { includeSecrets: false, ...SectionExporter.sessionOptions('sessions', sessions) };
    try {
      return await this.exportOnce(adapter, opts, fresh);
    } catch {
      return null;
    }
  }

  /**
   * 单个分区的导出（**唯一**入口）：伴随分区必须按 D2 白名单导出，绝不允许裸 `adapter.export`。
   *
   * `sessionsExport` 三种取值（同源纪律，审计看这个）：
   *  - 具体产物：调用方**刚刚**导出的那一份（push 循环里 sessions 先于 attachments 产出）；
   *  - `null`：本轮确定没有 sessions 产物（被扣下 / 未选中 / 导出失败）⇒ 白名单为空（0 对象）；
   *  - `undefined`：调用方没有同源产物可传（settle / merge / hasLocalChanges）⇒ 这里按 `fresh`
   *    的口径自己导一次，绝不第二次导出「另一个 opts 的 sessions」来凑白名单。
   */
  async forTarget(
    adapter: ConfigAdapter,
    opts: ExportOptions,
    sessionsExport?: ExportSection | null,
    fresh = false,
    sessions?: SessionsExportOption,
  ): Promise<ExportSection> {
    if (!isCompanionSection(adapter.id)) return this.exportOnce(adapter, opts, fresh);
    const source = sessionsExport === undefined ? await this.localSessions(fresh, sessions) : sessionsExport;
    // 白名单的输入必须是**已经入包的那一份** sessions 产物（形状不合法 ⇒ `[]`，不抛）
    const whitelist = source === null ? [] : attachmentWhitelist(source.data as unknown as FilesSection);
    const includeItems: Partial<Record<SectionId, string[]>> = { ...(opts.includeItems ?? {}), sessions: whitelist };
    const section = await this.exportOnce(adapter, { ...opts, includeItems }, fresh);
    // ADV-1：内容寻址分区要复核「载荷自洽」（引用面索引看不见等长改写）
    if (!CONTENT_ADDRESSED_SECTIONS.has(adapter.id)) return section;
    return this.reconcileRefs(adapter, opts, source, section, whitelist, fresh);
  }

  /**
   * 载荷自洽（ADV-1）：sessions 载荷真正引用的对象必须都在附件载荷里。
   *
   * 为什么需要这一层：引用面索引（`src/adapters/attachments.ts` 的 `scanRefIndex`）按
   * `mtime + size` 采信缓存条目 —— 等长改写同一份日志（时间与大小都不变）在它眼里「没变」，
   * 于是推出去的快照里会话引用了 X、附件载荷却没带 X（悬空引用），而且零告警。
   *
   * 口径（三条，都是「宁可多带、不可静默少带」）：
   *  ① 引用集只从**即将入包的那份字节**算（`refsOfLogBytes`），不二次导出 sessions；
   *  ② 解不出引用面的日志（帧损坏 ⇒ `null`）**不扩集、只告警** —— 绝不当成「零引用」；
   *  ③ 差集并进白名单后**只重导一次**（防死循环）；扩集后仍缺 = 对象不在本机 ⇒ 告警但不阻断推送。
   */
  private async reconcileRefs(
    adapter: ConfigAdapter,
    opts: ExportOptions,
    source: ExportSection | null,
    section: ExportSection,
    whitelist: readonly string[],
    fresh: boolean,
  ): Promise<ExportSection> {
    const logs = filesOfSection(source?.data);
    if (logs === null || logs.files.length === 0) return section;
    const carried = carriedRefIds(section.data);
    // ADV-10：先按**内容** digest 查有界记忆 —— 同一份 sessions 载荷在「预览 + 推送」、多轮轮询里
    // 会被反复复核，逐份解压会把「索引命中」变成每轮全量解压（120 日志 × 300 帧实测 0.56–0.68 s/轮）。
    const probeKey = refProbeKey(logs);
    const cachedProbe = refProbeGet(probeKey);
    const probe = cachedProbe ?? collectRefUnits(logs);
    if (cachedProbe === null) refProbeSet(probeKey, probe);
    /** 引用到了、但本次载荷里没有的对象 → 引用它的会话单元（用于扩白名单）。 */
    const missing = new Map<string, string[]>();
    for (const [id, units] of probe.refUnits) if (!carried.has(id)) missing.set(id, [...units]);
    const extra: string[] = [];
    if (probe.unreadable > 0) extra.push(this.env.msg('sync.attachmentsRefUnreadable', { count: String(probe.unreadable) }));
    if (missing.size === 0) {
      return extra.length === 0 ? section : { ...section, warnings: [...section.warnings, ...extra] };
    }
    // 命中记忆 ⇒ 字节与上次一字不差，索引已按同一份事实校准过，不必再扫一遍（ADV-10）
    if (cachedProbe === null) await this.correctRefIndex(probe.proofs);
    const expanded = [...whitelist];
    for (const units of missing.values()) {
      for (const unit of units) if (!expanded.includes(unit)) expanded.push(unit);
    }
    const retry = await this.exportOnce(
      adapter,
      { ...opts, includeItems: { ...(opts.includeItems ?? {}), sessions: expanded } },
      fresh,
      // 必须 `force`：白名单是**单元级**的，扩集后常常与原来一模一样（引用的就是同一个会话单元），
      // 而引用索引与单轮缓存按「同一组参数」采信旧结果 —— 不强制重导就会拿回旧载荷，
      // 把「索引看不见的等长改写」误报成「对象不在本机」。
      true,
    );
    const retryCarried = carriedRefIds(retry.data);
    const stillIds = [...missing.keys()].filter((id) => !retryCarried.has(id));
    const added = missing.size - stillIds.length;
    if (added > 0) extra.push(this.env.msg('sync.attachmentsRefExpanded', { count: String(added) }));
    // ADV-9：重导后仍没带出要分两种 —— 被闸门整单元剔除的是「这次带不动」，不是「不在本机」，
    // 两句同时在报告里会自相矛盾（审计实测：16 B 对象 + 10 B 上限 ⇒ 「整块未进备份」与「不在本机」并存）。
    const excludedIds = droppedRefIds(retry);
    const excluded = stillIds.filter((id) => excludedIds.has(id)).length;
    if (excluded > 0) extra.push(this.env.msg('sync.attachmentsRefExcluded', { count: String(excluded) }));
    const absent = stillIds.length - excluded;
    if (absent > 0) extra.push(this.env.msg('sync.attachmentsRefMissing', { count: String(absent) }));
    return { ...retry, warnings: [...retry.warnings, ...extra] };
  }

  /**
   * 用载荷字节校准持久化引用索引（ADV-1 的写入侧）。
   *
   * 索引条目是 `posix 路径 → mtime + size → 引用了谁`；同一份日志「时间与大小都没变、内容却变了」
   * 时它答错。这里把这一批日志的真实引用面按**当前 stat** 写回（缓存自己的契约就是「键相等才采信」，
   * 我们只是把值换成事实），再丢掉进程内那份按同一把键采信的记忆 —— 否则本次重导仍读旧表。
   */
  private async correctRefIndex(proofs: readonly LogRefProof[]): Promise<void> {
    if (proofs.length > 0) {
      const merged = new Map(await loadAttachmentRefCache(this.env.ctx));
      let touched = false;
      for (const proof of proofs) {
        const stat = await logStatOf(this.env.ctx, proof.posix);
        if (stat === null) continue;
        merged.set(proof.posix, { ...stat, refs: Object.fromEntries(proof.refs) });
        touched = true;
      }
      if (touched) await saveAttachmentRefCache(this.env.ctx, merged);
    }
    resetAttachmentsScanCache();
  }

  /**
   * `hasLocalChanges()` 口径：与**最近一次基线**同参导出（AUD-E2）。
   *
   * 基线可能来自受限推送（`sessions.limit` / `include`）—— 比对时若用全量 sessions 的引用面，
   * 附件白名单与 sessions 字节都会和基线不同源，于是永远「有改动」。这里把当时那份选项一起带上，
   * 白名单来源（`localSessions`）与 sessions 自身的导出因此吃到同一组参数。
   */
  async forBaseline(
    adapter: ConfigAdapter,
    sessions?: SessionsExportOption,
    withSessions = false,
  ): Promise<ExportSection> {
    const section = await this.forTarget(
      adapter,
      { includeSecrets: false, ...SectionExporter.sectionOptions(adapter.id, sessions, this.env.pluginDataInclude, this.env.pluginAssetsInclude, this.env.customDataInclude) },
      undefined,
      false,
      sessions,
    );
    if (adapter.id !== 'workspaces' || !withSessions) return section;
    const sessionsSource = await this.localSessions(false, sessions);
    if (sessionsSource === null) return section;
    return {
      ...section,
      data: withDeclaredSessions(section.data as SectionData, sessionsSource.data as SectionData),
    };
  }

  /**
   * push：按「伴随分区排末尾」的稳定顺序逐个导出并脱敏。
   *
   * 顺序是硬要求（D2 同源纪律）：`attachments` 的白名单要吃**同一轮**刚导出的 sessions 产物，
   * 所以伴随项压到末尾，且 sessions 产物只在循环里传下去 —— **绝不**为拿白名单再导一次 sessions
   * （§5 硬要求 1：一次 push 中 sessions 的 `export` 调用计数恒为 1）。
   * 单项失败只告警跳过（§34.17），是否「全部失败」由调用方判定。
   */
  async pushSections(
    targets: readonly ConfigAdapter[],
    opts: { includeSecrets: boolean; sessions?: SessionsExportOption; pluginDataInclude?: readonly string[]; pluginAssetsInclude?: readonly string[]; customDataInclude?: readonly string[] },
  ): Promise<{
    sections: Partial<Record<SectionId, SectionData>>;
    warnings: string[];
    failed: SectionId[];
    /**
     * 文件类分区被脱敏/排除的条目（只路径 + 动作 + 原因码）。
     * 目标机据此判断「这份载荷里的某文件是被剥空还是本来就没有」—— 文件类分区的载荷是**字节**，
     * 塞不进 `redactedPaths`（哈希会被改），故随 manifest 走（issue #165）。
     */
    fileSectionRedactions: FileSectionSecretManifestEntry[];
  }> {
    const sections: Partial<Record<SectionId, SectionData>> = {};
    const warnings: string[] = [];
    const fileSectionRedactions: FileSectionSecretManifestEntry[] = [];
    /** ADV-12：本轮**导不出**的分区（读不出≠该分区没了；调用方据此判断上传会不会抹掉远端那份）。 */
    const failed: SectionId[] = [];
    const ordered = [...targets].sort(
      (a, b) => Number(isCompanionSection(a.id)) - Number(isCompanionSection(b.id)),
    );
    let sessionsExport: ExportSection | null = null;
    for (const adapter of ordered) {
      let section: ExportSection;
      try {
        section = await this.forTarget(
          adapter,
          { includeSecrets: opts.includeSecrets, ...SectionExporter.sectionOptions(adapter.id, opts.sessions, opts.pluginDataInclude ?? this.env.pluginDataInclude, opts.pluginAssetsInclude ?? this.env.pluginAssetsInclude, opts.customDataInclude ?? this.env.customDataInclude) },
          isCompanionSection(adapter.id) ? sessionsExport : undefined,
        );
        // v1 旧路径同样守 pluginData 的 64 MiB 分区闸门：此前超限会被基类「整单元剔除」= 静默少收
        // （报告里只剩一条告警，远端那份就被少带）。**必须在 try 内抛** —— catch 把它落成
        // `failed + sync.sectionFailed`（reason 带码 `plugin-data-too-large`），载荷一个字节都不写。
        assertPluginDataSectionBytes(adapter.id, (section.files ?? []).map((entry) => entry.data.byteLength));
      } catch (err) {
        failed.push(adapter.id);
        warnings.push(this.env.msg('sync.sectionFailed', {
          adapter: adapter.id,
          reason: err instanceof Error ? err.message : String(err),
        }));
        continue;
      }
      if (adapter.id === 'sessions') sessionsExport = section;
      warnings.push(...section.warnings);
      // includeSecrets=true：凭据值保留（随后整体加密）；否则过 SecretScanner 剥离（默认安全）
      // issue #136 C / #165：与 exporter 同走一套判定（文件类分区同样是**载荷字节**，
      // 先前这里用 `isFileSection(...) ? section.data : ...` 显式跳过 ⇒ 明文 token 会被推到远端）。
      // `sanitizeSectionData` 会给 patch 行标 `redactedPaths`，`redactFileSectionSecrets` 会给文件类
      // 分区产出脱敏/排除清单（只路径与原因码）—— 目标机据此判断「哪一行被剥空」。
      const packaged = packageSectionData({
        adapter,
        data: section.data as SectionData,
        includeSecrets: opts.includeSecrets === true,
        scanner: this.env.scanner,
      });
      warnings.push(...fileSectionRedactionWarnings(this.env.msg, adapter.id, packaged.redactions));
      for (const record of packaged.redactions) {
        fileSectionRedactions.push({ section: adapter.id, ...record });
      }
      sections[adapter.id] = packaged.data;
    }
    if (sections.workspaces !== undefined && sections.sessions !== undefined) {
      sections.workspaces = withDeclaredSessions(sections.workspaces, sections.sessions);
    }
    return { sections, warnings, failed, fileSectionRedactions };
  }

  /**
   * merge() 的本地侧：一次导出「会参与合并的分区」。
   *
   * 伴随分区的白名单只能来自本机 sessions 产物（D2），所以点到了 sessions 或伴随分区时先导一次；
   * 单项失败照旧跳过（两方/三方合并会把缺失侧当「无」）。
   */
  async localSections(ids: ReadonlySet<SectionId>, sessions?: SessionsExportOption): Promise<{
    sections: Partial<Record<SectionId, SectionData>>;
    /**
     * 本机被单分区字节闸门**整单元剔除**的条目数（`ExportSection.droppedUnits` 的长度，按分区）。
     * 合并预览要如实报「本机有 N 个对象没能入包」，这份数是唯一来源：载荷里已经看不到它们，
     * 事后从 `sections` 反推不出来。未剔除的分区不出现该键。
     */
    dropped: Partial<Record<SectionId, number>>;
  }> {
    const sections: Partial<Record<SectionId, SectionData>> = {};
    const dropped: Partial<Record<SectionId, number>> = {};
    // D1 第六处接入：伴随分区的白名单只能来自本机 sessions 产物（一次导出，不裸导整库）
    const needSessions = this.env.adapters.some((a) => ids.has(a.id) && (a.id === 'sessions' || isCompanionSection(a.id)));
    const sessionsSource = needSessions ? await this.localSessions(false, sessions) : null;
    for (const adapter of this.env.adapters.filter((a) => ids.has(a.id))) {
      let section: ExportSection;
      try {
        // AUD-E1：`sessionsSource` 就是「这一份」——点开 sessions 时它经 `exportOnce` 复用，绝不再导第二次
        // AUD-E2：sessions 自身的导出同样带该次选项 —— 否则它与白名单来源是**两份不同口径**的 sessions
        //（一份受限、一份全量），既多导一次，又让「本地侧字节」与「白名单」不同源。
        section = await this.forTarget(
          adapter,
          { includeSecrets: false, ...SectionExporter.sectionOptions(adapter.id, sessions, this.env.pluginDataInclude, this.env.pluginAssetsInclude, this.env.customDataInclude) },
          sessionsSource,
          false,
          sessions,
        );
      } catch {
        continue;
      }
      sections[adapter.id] = packageSectionData({
        adapter,
        data: section.data as SectionData,
        includeSecrets: false,
        scanner: this.env.scanner,
      }).data;
      const droppedCount = section.droppedUnits?.length ?? 0;
      if (droppedCount > 0) dropped[adapter.id] = droppedCount;
    }
    if (sections.workspaces !== undefined && sections.sessions !== undefined) {
      sections.workspaces = withDeclaredSessions(sections.workspaces, sections.sessions);
    }
    return { sections, dropped };
  }

  /**
   * 重新导出**已应用**的分区（F-2，2026-10）：基线的唯一正确来源是「实际落地的本机内容」。
   *
   * 口径与 merge() 的本地侧导出一致（文件类分区直接取 data，其余过 SecretScanner 剥离），
   * 但走 `fresh = true` 裸导出：这里要的是**写盘之后**的本机字节，吃到写盘前的单轮缓存会把基线
   * 记成旧内容（下一轮假冲突）。含伴随分区时同样按 D2 白名单导出，白名单来源只导一次 sessions。
   * 任一分区导出失败 → 返回 null（调用方**不推进基线**并明确告警）：绝不写半个基线。
   */
  async appliedSections(ids: readonly SectionId[], sessions?: SessionsExportOption): Promise<Record<string, SectionData> | null> {
    const wanted = new Set<SectionId>(ids);
    const out: Record<string, SectionData> = {};
    // D1 第五处接入：含伴随分区时必须按 D2 白名单导出；`sessions` 是否写进 `out` 只看 `ids` 有没有点它。
    const needSessions = this.env.adapters.some((a) => wanted.has(a.id) && (a.id === 'sessions' || isCompanionSection(a.id)));
    // AUD-E1：两次请求（入包 + 白名单）都 fresh，靠 `exportOnce` 的实例内复用得 1 次 —— 缓存吸收不了 fresh。
    const sessionsSource = needSessions ? await this.localSessions(true, sessions) : null;
    if (needSessions && sessionsSource === null) return null;
    for (const adapter of this.env.adapters) {
      if (!wanted.has(adapter.id)) continue;
      try {
        const section = await this.forTarget(
          adapter,
          { includeSecrets: false, ...SectionExporter.sectionOptions(adapter.id, sessions, this.env.pluginDataInclude, this.env.pluginAssetsInclude, this.env.customDataInclude) },
          sessionsSource,
          true,
          sessions,
        );
        out[adapter.id] = packageSectionData({
          adapter,
          data: section.data as SectionData,
          includeSecrets: false,
          scanner: this.env.scanner,
        }).data;
      } catch {
        return null;
      }
    }
    if (out.workspaces !== undefined && out.sessions !== undefined) {
      out.workspaces = withDeclaredSessions(out.workspaces, out.sessions);
    }
    return out;
  }

  /**
   * 唯一导出入口：同一次编排内按「分区 + 参数字面量 + `fresh`」复用（AUD-E1）。
   *
   * 为什么必须复用：sessions 既是**一个分区**、又是**白名单来源** —— 点开 sessions 与伴随分区时，
   * 同一份 sessions 会被请求两次（一次入包、一次算白名单）。不复用就是每次多导一遍全量会话日志
   * （手动 API 路径 `cache === null` 时尤其明显）；`appliedSections` 的两次还都是 `fresh`，
   * 单轮缓存按设计旁路，同样吸收不了。实例寿命 = 一次入口调用，故复用不会跨轮吃到旧字节。
   */
  private exportOnce(adapter: ConfigAdapter, opts: ExportOptions, fresh: boolean, force = false): Promise<ExportSection> {
    const key = `${force ? 'force' : fresh ? 'fresh' : 'cached'}\u0001${adapter.id}\u0001${JSON.stringify(opts)}`;
    const hit = this.reused.get(key);
    if (hit !== undefined) return Promise.resolve(hit);
    // `force` = 连单轮缓存一起旁路：调用方刚用事实校准过引用索引，要的就是重算后的载荷。
    const run = force || fresh || this.env.cache === null
      ? adapter.export(this.env.ctx, opts)
      : this.env.cache.getOrExport(adapter, this.env.ctx, opts);
    return run.then((section) => {
      this.reused.set(key, section);
      return section;
    });
  }
}

/**
 * 同步侧让 workspaces 与本轮带走的 sessions 自洽（与 Exporter 的 issue #45 ③ 同口径）：
 * 浅拷贝 workspaces 记录数组与每条记录的 sessionIds 后补声明，避免污染单轮缓存里的对象。
 * 四个同步出口（pushSections / localSections / appliedSections / forBaseline）共用本函数，
 * 保证「推送载荷」「合并本地侧」「落地基线」「hasLocalChanges」字节 100% 同源。
 */
function withDeclaredSessions(workspacesData: SectionData, sessionsData: SectionData | undefined): SectionData {
  if (sessionsData === undefined || workspacesData === null || typeof workspacesData !== 'object') {
    return workspacesData;
  }
  const raw = workspacesData as { workspaces?: unknown };
  if (!Array.isArray(raw.workspaces)) return workspacesData;
  const cloned = {
    ...workspacesData,
    workspaces: raw.workspaces.map((entry) => {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      const rec = entry as Record<string, unknown>;
      return {
        ...rec,
        ...(Array.isArray(rec.sessionIds) ? { sessionIds: [...rec.sessionIds] } : {}),
      };
    }),
  } as SectionData;
  declareBundledSessionsInWorkspaces(sessionsData, cloned);
  return cloned;
}

/**
 * 预览侧体积口径（计划 D4）：该分区**本趟真正入包的那一份载荷**的字节数。
 *
 * 与 push 的载荷同源（调用方传进来的就是刚刚导出的 `data`）—— 附件因此天然是「白名单集合」
 * 而不是整库，也**不需要**为算体积再导一次 sessions（§5 硬要求 1 的探针恒为 1 次）。
 *
 *  - 文件类分区：`files[].data.byteLength` 合计（条目 data 就是入包字节）；
 *  - JSON 类分区：`JSON.stringify` 的 UTF-8 字节数（与导出载荷同一份对象，不另造）；
 *  - 无载荷（分区为空 / 未导出）：`0` —— 界面按数值分支，故不给 `undefined`。
 */
export function sectionPayloadBytes(sectionId: SectionId, data: SectionData): number {
  if (isFileSection(sectionId)) {
    const files = (data as FilesSection | null | undefined)?.files;
    if (!Array.isArray(files)) return 0;
    return files.reduce((sum, file) => sum + (file?.data?.byteLength ?? 0), 0);
  }
  try {
    return Buffer.byteLength(JSON.stringify(data ?? null), 'utf8');
  } catch {
    return 0;
  }
}

/**
 * 一组分区告警 → 一行展示文案（`'; '` 分隔，与 push 报告同一风格）。
 *
 * 空集返回 `undefined`，**不是** `''`：预览侧把 `message` 直接当 `hint` 渲染，
 * 空串会被界面当成「有话说」从而多出一条空提示（ADV-3：空就是没有告警）。
 */
export function sectionWarningsText(warnings: readonly string[]): string | undefined {
  const kept = warnings.filter((w) => typeof w === 'string' && w.length > 0);
  return kept.length === 0 ? undefined : kept.join('; ');
}

/** 一份入包日志的引用面（`posix` = home 相对路径，与索引的键同构）。 */
interface LogRefProof {
  posix: string;
  refs: Map<string, AttachmentRefMeta>;
}

/** 分区载荷窄化：只认真正的 files 分区，别的形态一律当「没有」（不猜）。 */
function filesOfSection(data: unknown): FilesSection | null {
  if (typeof data !== 'object' || data === null) return null;
  const files = (data as { files?: unknown }).files;
  return Array.isArray(files) ? (data as FilesSection) : null;
}

/** 已入包的附件对象 id 集合（路径里那段 64 位 hex 反推；不是附件对象就没有 id）。 */
function carriedRefIds(data: unknown): Set<string> {
  const out = new Set<string>();
  for (const file of filesOfSection(data)?.files ?? []) {
    const id = attachmentIdOfRelPath(file.relativePath);
    if (id !== null) out.add(id);
  }
  return out;
}

/**
 * 日志的缓存失效键（`mtime + size`，与 `src/adapters/attachments.ts` 的 `statOfLog` **同口径**）。
 *
 * 口径必须逐字一致：校准写入的条目要在下一次扫描里被当作「同一条」命中，否则等于白写。
 * 两条门面能力都缺 / 读不到 → `null` = 该条不落缓存（下一次照常整份解码，答案不会错）。
 */
async function logStatOf(ctx: HostContext, posix: string): Promise<{ mtimeMs: number; size: number } | null> {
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

/** ADV-10：引用面记忆的容量（预览、推送、两条基线比对并发时最多同时活四份）。 */
const REF_PROBE_CACHE_LIMIT = 4;
/** 键前缀：解析口径一变必须换版本，否则旧值会冒充新语义。 */
const REF_PROBE_CACHE_VERSION = 'refs-v1';
/** 附件单元 id 的形状（`droppedUnits[].unitId` 的附件口径就是它）。 */
const ATTACHMENT_UNIT_ID_SHAPE = /^sha256:[a-f0-9]{64}$/;

interface RefProbe {
  /** 对象 id → 引用它的会话单元（**载体无关**：与本次带了谁无关，才能跨调用复用）。 */
  refUnits: Map<string, string[]>;
  /** 解不出引用面的日志份数（帧损坏）。 */
  unreadable: number;
  /** 逐份日志的引用面（只有真正解压过才有；命中记忆时为空数组，正好用来跳过索引校准）。 */
  proofs: LogRefProof[];
}

const refProbeCache = new Map<string, RefProbe>();
let refProbeDecodes = 0;

/**
 * 键 = sessions 载荷**内容**的 sha256（带版本前缀）。
 *
 * 为什么不是 mtime/size：ADV-1 的全部教训就在这 —— 「时间与大小都没变、内容却变了」正是索引失效的
 * 充要条件，用同一把尺子当缓存键只会把同一个 bug 复制到这一层。流式 update，不拼大数组。
 */
function refProbeKey(logs: FilesSection): string {
  const hash = createHash('sha256');
  hash.update(REF_PROBE_CACHE_VERSION);
  for (const file of logs.files) {
    hash.update('\u0000');
    hash.update(toPosixRel(file.relativePath));
    hash.update('\u0000');
    hash.update(file.data);
  }
  return hash.digest('hex');
}

function refProbeGet(key: string): RefProbe | null {
  const hit = refProbeCache.get(key);
  if (hit === undefined) return null;
  refProbeCache.delete(key); // LRU：命中即挪到队尾
  refProbeCache.set(key, hit);
  return hit;
}

function refProbeSet(key: string, probe: RefProbe): void {
  refProbeCache.delete(key);
  refProbeCache.set(key, probe);
  while (refProbeCache.size > REF_PROBE_CACHE_LIMIT) {
    const oldest = refProbeCache.keys().next().value;
    if (oldest === undefined) break;
    refProbeCache.delete(oldest);
  }
}

/** 测试用：清空引用面记忆（模块级状态，跨用例会互相干扰）。 */
export function resetRefProbeCache(): void {
  refProbeCache.clear();
}

/** 测试用：本进程内累计解压过的日志份数（ADV-10 的计数探针，不用时间做判据）。 */
export function refProbeDecodeCount(): number {
  return refProbeDecodes;
}

/** 逐份日志求引用面 → 「对象 id → 引用它的会话单元」，顺带收集索引校准用的证据。 */
function collectRefUnits(logs: FilesSection): RefProbe {
  const refUnits = new Map<string, string[]>();
  const proofs: LogRefProof[] = [];
  let unreadable = 0;
  for (const file of logs.files) {
    const rel = toPosixRel(file.relativePath);
    refProbeDecodes += 1;
    const refs = refsOfLogBytes(file.data);
    if (refs === null) {
      // 解不出（帧损坏）⇒ 不扩集、不当零引用，只计数告警
      unreadable += 1;
      continue;
    }
    proofs.push({ posix: `sessions/${rel}`, refs });
    const unit = sessionUnitIdOf(rel);
    for (const id of refs.keys()) {
      const units = refUnits.get(id) ?? [];
      if (!units.includes(unit)) units.push(unit);
      refUnits.set(id, units);
    }
  }
  return { refUnits, unreadable, proofs };
}

/** 本趟导出被单分区闸门**整单元**剔除的附件对象 id（ADV-9：剔除 ≠ 不在本机）。 */
function droppedRefIds(section: ExportSection): Set<string> {
  const ids = new Set<string>();
  for (const unit of section.droppedUnits ?? []) {
    for (const rel of unit.paths ?? []) {
      const id = attachmentIdOfRelPath(rel);
      if (id !== null) ids.add(id);
    }
    if (ATTACHMENT_UNIT_ID_SHAPE.test(unit.unitId)) ids.add(unit.unitId);
  }
  return ids;
}
