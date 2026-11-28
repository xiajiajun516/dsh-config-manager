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
 * 边界：只依赖 `src/core/**` 的纯函数与类型、`src/schema/**`、以及本目录的两个纯模块
 * （`companion-sections.ts` 的派生/白名单、`round-export-cache.ts` 的单轮缓存）。不 import `src/index.ts`，
 * 不碰 client 端，也不持有引擎状态 —— 引擎只把当下环境（ctx/adapters/scanner/缓存/文案）交进来。
 */
import type { ConfigAdapter, ExportOptions, ExportSection, HostContext, SecretScanner } from '../core/types.ts';
import type { MsgFunc } from '../core/messages.ts';
import { sanitizeSectionData } from '../core/section-sanitize.ts';
import { isFileSection } from '../schema/config.ts';
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';
import { attachmentWhitelist, isCompanionSection } from './companion-sections.ts';
import type { RoundExportCache } from './round-export-cache.ts';

/** 可选分区（sessions）的导出参数：显式勾选清单优先于「最新 N 个」。 */
export interface SessionsExportOption {
  limit?: number;
  include?: string[];
}

/** 引擎交给编排器的当下环境（每次调用现取，绝不缓存引擎状态）。 */
export interface SectionExportEnv {
  ctx: HostContext;
  /** 顺序即 adapters 注册顺序（`sessions` 恒在 `attachments` 之前）。 */
  adapters: readonly ConfigAdapter[];
  scanner: SecretScanner;
  /** 单轮缓存（null = 停用：外部手动 API 不走缓存）。 */
  cache: RoundExportCache | null;
  /** 文案（引擎注入，保证告警键与其它路径同源）。 */
  msg: MsgFunc;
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
    return this.exportOnce(adapter, { ...opts, includeItems }, fresh);
  }

  /**
   * `hasLocalChanges()` 口径：与**最近一次基线**同参导出（AUD-E2）。
   *
   * 基线可能来自受限推送（`sessions.limit` / `include`）—— 比对时若用全量 sessions 的引用面，
   * 附件白名单与 sessions 字节都会和基线不同源，于是永远「有改动」。这里把当时那份选项一起带上，
   * 白名单来源（`localSessions`）与 sessions 自身的导出因此吃到同一组参数。
   */
  forBaseline(adapter: ConfigAdapter, sessions?: SessionsExportOption): Promise<ExportSection> {
    return this.forTarget(
      adapter,
      { includeSecrets: false, ...SectionExporter.sessionOptions(adapter.id, sessions) },
      undefined,
      false,
      sessions,
    );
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
    opts: { includeSecrets: boolean; sessions?: SessionsExportOption },
  ): Promise<{ sections: Partial<Record<SectionId, SectionData>>; warnings: string[] }> {
    const sections: Partial<Record<SectionId, SectionData>> = {};
    const warnings: string[] = [];
    const ordered = [...targets].sort(
      (a, b) => Number(isCompanionSection(a.id)) - Number(isCompanionSection(b.id)),
    );
    let sessionsExport: ExportSection | null = null;
    for (const adapter of ordered) {
      let section: ExportSection;
      try {
        section = await this.forTarget(
          adapter,
          { includeSecrets: opts.includeSecrets, ...SectionExporter.sessionOptions(adapter.id, opts.sessions) },
          isCompanionSection(adapter.id) ? sessionsExport : undefined,
        );
      } catch (err) {
        warnings.push(this.env.msg('sync.sectionFailed', {
          adapter: adapter.id,
          reason: err instanceof Error ? err.message : String(err),
        }));
        continue;
      }
      if (adapter.id === 'sessions') sessionsExport = section;
      warnings.push(...section.warnings);
      // includeSecrets=true：凭据值保留（随后整体加密）；否则过 SecretScanner 剥离（默认安全）
      // issue #136 C：与 exporter 同走 `sanitizeSectionData`（脱敏 + 归属标注一次完成），
      // 否则推送载荷里没有 `redactedPaths`，目标机无从判断哪一行被剥空。
      const data = isFileSection(adapter.id) || opts.includeSecrets
        ? section.data
        : sanitizeSectionData(adapter, this.env.scanner, section.data).sanitized;
      sections[adapter.id] = data as SectionData;
    }
    return { sections, warnings };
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
          { includeSecrets: false, ...SectionExporter.sessionOptions(adapter.id, sessions) },
          sessionsSource,
          false,
          sessions,
        );
      } catch {
        continue;
      }
      sections[adapter.id] = (isFileSection(adapter.id)
        ? section.data
        : sanitizeSectionData(adapter, this.env.scanner, section.data).sanitized) as SectionData;
      const droppedCount = section.droppedUnits?.length ?? 0;
      if (droppedCount > 0) dropped[adapter.id] = droppedCount;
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
          { includeSecrets: false, ...SectionExporter.sessionOptions(adapter.id, sessions) },
          sessionsSource,
          true,
          sessions,
        );
        out[adapter.id] = (isFileSection(adapter.id)
          ? section.data
          : sanitizeSectionData(adapter, this.env.scanner, section.data).sanitized) as SectionData;
      } catch {
        return null;
      }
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
  private exportOnce(adapter: ConfigAdapter, opts: ExportOptions, fresh: boolean): Promise<ExportSection> {
    const key = `${fresh ? 'fresh' : 'cached'}\u0001${adapter.id}\u0001${JSON.stringify(opts)}`;
    const hit = this.reused.get(key);
    if (hit !== undefined) return Promise.resolve(hit);
    const run = fresh || this.env.cache === null
      ? adapter.export(this.env.ctx, opts)
      : this.env.cache.getOrExport(adapter, this.env.ctx, opts);
    return run.then((section) => {
      this.reused.set(key, section);
      return section;
    });
  }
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
