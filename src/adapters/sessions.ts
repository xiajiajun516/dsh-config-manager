/**
 * sessions 分区 adapter（默认关，设计 §3.3/§15）：
 * 数据源 = ~/.dsh/sessions/<projectKey>/<sessionId>/…（zstd jsonl，含敏感信息）。
 * defaultIncluded=false：Quick Export 不包含，用户显式勾选才导出（v1 文件级复制）。
 * 研究报告 §4.9：DSH 无会话批量导出 API，逐会话文件复制是唯一通道。
 *
 * issue #39 Feature 1：支持按数量筛选（`ExportOptions.sessions.limit`），挑选规则与排序在
 * core/session-select.ts（单位 = 会话目录、文件名判据不写死、按日志最新 mtime 倒序）。
 */
import { FileCollectionAdapter } from './file-collection.ts';
import { listFilesDetailed } from './link-report.ts';
import { msgOf } from '../core/messages.ts';
// t6：注册 adapters 域追加目录（本模块只消费注入的 msg，故只引它的注册副作用）。
import './messages.ts';
import { groupSessionUnits, isSessionLogFileName, normalizeSessionLimit, pickLatestSessionUnits, sessionIdKey } from '../core/session-select.ts';
import { projectKeyOf } from '../core/session-meta.ts';
import { applyPathMapping } from '../core/path-mapping.ts';
import { toNativePath } from '../utils/paths.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { stat } from 'node:fs/promises';
import { readLogHeaderFromBytes, readLogHeaderFromFile, type SessionLogHeader } from '../utils/session-log.ts';
import { isNoGainReason, repackSessionLogZstd, type RepackReason } from '../utils/zstd-repack.ts';
import { aggregateSessionRows, compareEventStreamsStreamingAsync, type EventStreamDiff } from '../core/session-compare.ts';
import { iterateCanonicalLines, iterateCanonicalLinesFromFile, scanLog, scanLogFromFile } from '../core/session-stream.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** 同步迭代器 → 异步迭代器（比对统一走异步版；内存路径不复制数据）。 */
async function* asAsyncLines(lines: Iterable<string>): AsyncGenerator<string> {
  yield* lines;
}
import type {
  ApplyResult, ExportOptions, ExportSection, HostContext, ImportContext, PlanItem,
  SessionCompareRow, SessionCompareSummary,
} from '../core/types.ts';
import type { FilesSection } from '../schema/types.ts';
import { toPosixRel } from './units.ts';

/** 逐批并发 stat 的批大小：会话树可能有上千个日志文件，一次性开满 Promise 会打爆 libuv 线程池 */
const MTIME_BATCH = 16;

/**
 * 「本次导入真正写入了几个会话文件」的计数（T2）。
 *
 * 为什么用 WeakMap<ImportContext, number> 而不是适配器实例字段：宿主**每个插件进程只
 * createAdapters 一次**（makeImporter() 复用同一批适配器实例），实例字段会跨导入累积 ——
 * 第二次导入即使一个会话都没勾，也会因为「上次写过」而提示「需重启 DSH」。
 * ImportContext 是**每次导入新建**的，用它当键天然按导入隔离；WeakMap 不阻止回收，
 * 请求结束后计数随之消失（不会把会话内容或路径长期留在内存里）。
 */
const writtenSessionFiles = new WeakMap<ImportContext, number>();

/**
 * 本次导入**真正写过的会话单元**（`<项目键>/<会话目录>`，与 `unitIdOf` 同一口径）。
 *
 * 为什么需要它（ui-F1）：`finalizeApply` 拿到的是**整份分区载荷**，而用户可以在确认页
 * 逐条取消勾选（`buildSelectedPlan` 只裁 `plan.items`，载荷不受影响）。按载荷做归位判定时，
 * 「用户取消勾选、盘上根本没有」的会话会以 `relocateDir → unavailable` 收场，被记成**硬失败**
 * → `anyFailed` → 在 `rollbackOnError=true`（向导默认、同步通道恒 true）下**整笔导入回滚**。
 * 与 `writtenSessionFiles` 同样以 ImportContext 为键：宿主每个进程只建一次 adapters。 */
const writtenSessionUnits = new WeakMap<ImportContext, Set<string>>();

/** 比对预算：条数 + 总字节（体检是分析阶段的附加只读动作，不许把导入前分析拖成分钟级）。 */
const COMPARE_MAX_UNITS = 200;
const COMPARE_MAX_BYTES = 64 * 1024 * 1024;

export class SessionsAdapter extends FileCollectionAdapter {
  readonly id = 'sessions' as const;
  readonly displayName = 'Sessions';
  readonly defaultIncluded = false;
  readonly portability = 'deviceSpecific' as const;
  readonly baseDir = 'sessions';

  /**
   * 接管落盘旁路（P3）：>64 MiB 的会话日志由 analyzer 落到临时文件，这里**流式**读它 ——
   * 首帧 header / 逐行比对 / 附件引用 / cwd 都有文件版本，绝不把 2 GiB 日志读进内存。
   * 旁路缺失时（老路径、内存 fs、导出侧）逐字回落原来的字节路径。
   */
  override readonly supportsExternalEntries: boolean = true;

  /**
   * 单元 = `<projectKey>/<sessionId>`。
   *
   * 不能用基类默认的「首个路径段」——那会把**整个项目的所有会话**捆成一个单元，
   * 粒度粗到用户无法只挑几次会话；也不能取全部路径段，那会把一次会话的文件拆散
   * （jsonl / 附件 / 索引必须同进同出）。
   */
  protected override unitIdOf(relativePath: string): string {
    const parts = toPosixRel(relativePath).split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : toPosixRel(relativePath);
  }

  /**
   * 「最新 N 个会话」预筛选（issue #39 Feature 1）。
   *
   * 语义与 `ExportOptions.sessions.limit` 一致：缺省 / 负数 = 不筛选；0 = 一个都不带；
   * 正数 = 最新 N 个（按会话目录下最新一份会话日志的 mtime 倒序）。
   * 宿主门面不提供 `mtimeMs`（或整棵树的日志都读不到时间）时**退回全量 + 告警** ——
   * 绝不把「时间未知」当成「最旧」，那会静默丢掉最近的会话。
   */
  protected override async restrictUnits(
    ctx: HostContext,
    rels: readonly string[],
    options: ExportOptions,
  ): Promise<{ keep: Set<string> | null; warnings: string[] } | null> {
    const limit = normalizeSessionLimit(options.sessions?.limit);
    if (limit === undefined || limit < 0) return null;
    const msg = msgOf(ctx);
    // baseDir 相对路径 → homeDir 相对路径（FileSystemFacade 只认后者）
    const homeRelOf = new Map<string, string>();
    const relPaths: string[] = [];
    for (const rel of rels) {
      const relPath = toPosixRel(this.relPathOf(rel));
      homeRelOf.set(relPath, rel);
      relPaths.push(relPath);
    }
    const logRels = relPaths.filter((p) => isSessionLogFileName(p.split('/').pop() ?? ''));
    if (ctx.fs.mtimeMs === undefined) {
      return { keep: null, warnings: [msg('export.sessionsLimitNoMtime')] };
    }
    const mtimes = await this.logMtimes(ctx, logRels, homeRelOf);
    const units = groupSessionUnits(relPaths, (rel) => mtimes.get(rel) ?? null);
    // 一个会话的日志时间都读不到 → 排序无意义，退回全量（宁可多带，不可静默少带）
    if (units.length > 0 && units.every((u) => u.latestMtimeMs === null)) {
      return { keep: null, warnings: [msg('export.sessionsLimitNoMtime')] };
    }
    const keep = pickLatestSessionUnits(units, limit);
    const warnings = limit === 0
      ? [msg('export.sessionsNone')]
      : [msg('export.sessionsLimited', { count: String(keep.size), total: String(units.length) })];
    return { keep, warnings };
  }

  /**
   * 本机**全部**会话单元 id（P1-5 会话删除墓碑的「本机现存集合」）。
   *
   * 只做「列目录 + 按单元分组」，**不 stat 时间**（时间只用于排序，这里只要集合）——比
   * restrictUnits 少一轮 stat，扫描千级会话库的代价可接受。目录不可读 → 空数组：调用方
   * 据此**跳过**本轮删除检测（把「读不到」当成「全删了」会误标一大片墓碑）。
   */
  async listAllUnitIds(ctx: HostContext): Promise<string[]> {
    let listing: Awaited<ReturnType<typeof listFilesDetailed>>;
    try {
      listing = await listFilesDetailed(ctx.fs, this.baseDir);
    } catch {
      return [];
    }
    const relPaths = listing.paths.map((rel) => toPosixRel(this.relPathOf(rel)));
    // mtime 恒 null：只要「哪些单元存在」，排序规则在此无意义（绝不因此丢单元）
    return groupSessionUnits(relPaths, () => null).map((u) => `${this.id}:${u.unitId}`);
  }

  /**
   * 会话日志文件 → mtime（毫秒；读不到 = null）。批量并发 stat，避免一次性开满 Promise 打爆 libuv 线程池。
   *
   * 两个调用方共用同一实现（口径不许漂移）：
   *  - `restrictUnits`：「最新 N 个会话」预筛选（issue #39 Feature 1）；
   *  - `unitActivityTimes`：导出选择器「历史对话按最新到最旧排序」的时间来源。
   *
   * @param rels 调用方的键（这里一律是 baseDir 相对路径）；@param homeRelOf 把它们映射到
   *   FileSystemFacade 认的 homeDir 相对路径（缺省 = 键本身就是 homeDir 相对路径）。
   */
  private async logMtimes(
    ctx: HostContext,
    rels: readonly string[],
    homeRelOf: ReadonlyMap<string, string> = new Map(),
  ): Promise<Map<string, number | null>> {
    const mtimeMs = ctx.fs.mtimeMs;
    const out = new Map<string, number | null>();
    if (mtimeMs === undefined) {
      for (const rel of rels) out.set(rel, null);
      return out;
    }
    for (let i = 0; i < rels.length; i += MTIME_BATCH) {
      const batch = rels.slice(i, i + MTIME_BATCH);
      const read = await Promise.all(batch.map(async (rel): Promise<number | null> => {
        try {
          return await mtimeMs.call(ctx.fs, homeRelOf.get(rel) ?? rel);
        } catch {
          return null;
        }
      }));
      batch.forEach((rel, idx) => out.set(rel, read[idx] ?? null));
    }
    return out;
  }

  /**
   * 导出选择器的排序时间源（宿主 `/export-preview` 调用）：会话裸键 → 该会话**最新一份**日志的 mtime。
   *
   * 为什么需要它：会话标题与活跃时间来自 DSH 的 `storages/session_projcache.json`，而那份缓存只覆盖
   * **一部分**会话（真机实测：同一项目 731 个会话目录里 347 个不在缓存内）。这些会话拿不到时间，
   * 只能按 uuid 字典序排在组尾 —— 用户看到的就是「历史对话没有按最新到最旧排序」。会话日志 mtime
   * 对每个会话都存在，且与「最新 N 个会话」预筛选（restrictUnits）**同一口径**（同一门面、同一批大小）。
   *
   * 返回键 = `sessionIdKey(目录名)`（`session-<uuid>` 与裸 `<uuid>` 归一化成同一个会话，取较大者）；
   * 时间读不到的会话**不进 Map**（调用方按「时间未知」处理，绝不把未知当成 0 —— 那会把它排到最旧）。
   * 宿主不提供 `mtimeMs` 门面 → 返回空 Map（调用方退回元数据缓存时间，行为与改造前一致）。
   *
   * @param precomputed 预览**顺带**取到的时间（`SectionPreview.statTimes`：homeDir 相对路径 → mtime）。
   *   给了就**不再逐文件 stat**（这正是「合并成一次 stat」的落点）；只认那些确实是会话日志的路径。
   *   缺省（旧宿主 / 未实现 `statInfo`）→ 走原来的逐文件 `mtimeMs`。
   */
  async unitActivityTimes(
    ctx: HostContext,
    section: ExportSection<FilesSection>,
    precomputed?: ReadonlyMap<string, number>,
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const logRels: string[] = [];
    const homeRelOf = new Map<string, string>();
    const keyOfRel = new Map<string, string>();
    for (const file of section.data.files) {
      const relPath = toPosixRel(file.relativePath);
      const name = relPath.split('/').pop() ?? '';
      if (!isSessionLogFileName(name)) continue;
      const dir = toPosixRel(this.unitIdOf(relPath)).split('/')[1] ?? '';
      if (dir === '') continue;
      logRels.push(relPath);
      homeRelOf.set(relPath, toPosixRel(this.baseDir + '/' + relPath));
      keyOfRel.set(relPath, sessionIdKey(dir));
    }
    // 预览已 stat 过 → 直接按 homeRel 取时间（过滤掉非日志路径），不再发起第二趟 I/O。
    const mtimes = precomputed !== undefined
      ? new Map<string, number | null>(
          logRels.map((rel) => {
            const at = precomputed.get(homeRelOf.get(rel) ?? rel);
            return [rel, at === undefined ? null : at];
          }),
        )
      : await this.logMtimes(ctx, logRels, homeRelOf);
    for (const [rel, at] of mtimes) {
      if (at === null) continue;
      const key = keyOfRel.get(rel);
      if (key === undefined) continue;
      const prev = out.get(key);
      if (prev === undefined || at > prev) out.set(key, at);
    }
    return out;
  }

  /**
   * 分区收尾（issue #45）：把用户填的路径映射**同时**作用到会话日志首帧 cwd 与目录位置。
   *
   * 为什么必须做：DSH 判定工作区成员要求 realpath(会话首帧 cwd) == workspace.path 且 id 在
   * sessionIds 里；跨机恢复时 header 还是源机路径，attachSession 必然被拒 —— 这正是
   * 「会话数据恢复了却显示不出来」。workspace.path 侧已由 analyzer 应用了同一份映射，
   * 这里补上会话侧，两边共用同一个 applyPathMapping（口径不许漂移）。
   *
   * 顺序与一致性（DSH 启动时校验「日志位置 == projectKeyOf(header.cwd)/id」，不一致直接拒绝启动）：
   *   ① 先改写首帧（全部 generation）→ ② 再按映射后的 cwd 归位目录 → ③ 目录搬不动就回滚首帧。
   * 任何一步失败都如实报告，绝不留「header 与位置不一致」的半套状态；回滚也失败时按硬失败上报
   * （宁可让 rollbackOnError 把这次导入整体回滚，也不要悄悄留下坏状态）。
   *
   * 没有命中映射时退回原有护栏：只校验「目录段 == projectKeyOf(首帧 cwd)」，不一致就归位。
   * 读不出 cwd（非日志 / 非 zstd / 首帧不完整）→ 跳过该单元：不猜、不动、也不谎报通过。
   */
  /**
   * 导出收尾：选中子代理会话时**连带它的父对话**（真机事故：导入全部成功，工作区里却看不见）。
   *
   * 为什么（DSH 客户端源码 dsh-client-ui-workspace 的 sessionVisible）：
   *   session.origin !== "subagent" && ...
   * —— 工作区列表**只显示** origin !== 'subagent' 的会话；子代理会话只在**父对话之下**出现。
   * 于是「只导出子会话、不带父对话」的包在导入侧一切成功（文件落盘、workspace.json 也登记了），
   * 用户在 DSH 工作区里却一条都看不到（真机：用户勾了 4 条子代理会话导出再导入，全无踪影）。
   * 所以导出侧按父链补齐（父对话本身也可能是子代理会话 → 继续往上追），并在报告里如实说明；
   * 追不到（本机没有 / 超出分区上限）也绝不静默。
   */
  override async export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<FilesSection>> {
    const section = await super.export(ctx, options);
    const coupled = await this.coupleSessionParents(ctx, section);
    return await this.repackSessionLogs(ctx, options, coupled);
  }

  /**
   * 导出收尾（重打包，`ExportOptions.compressSessions === true` 才生效）。
   *
   * 为什么在适配器收尾而不是在 Exporter 里做：日志字节到这里才刚被读出来，且必须**在**父对话
   * 补齐之后 —— 连带补进来的父对话日志也要一起重打包，否则同一个包里一半大帧一半小帧。
   *
   * 三条不变量：
   *  - 只动会话**日志**文件（`isSessionLogFileName`，与比对/标题同一套判据），其余文件逐字节不变；
   *  - `contentHash` 必须跟着新字节重算 —— 它同时是包内身份与幂等判据（`analyzeImport` 比它）；
   *  - 任何降级都不影响导出：整文件原样搬运 + 计数，收益与降级条数只进 `warnings`，
   *    `counts.files` 口径不变（文件数按「导出了几份」，与体积无关）。
   *
   * 计数口径：`before`/`after`/`saved` 只统计**真的重打包了**的那些文件（逐份相加），被降级与
   * 「压不动」的份数分别计数；一份都没重打包时只说一句「本次未能重打包」（不谎报 0 字节收益）。
   */
  private async repackSessionLogs(
    ctx: HostContext,
    options: ExportOptions,
    section: ExportSection<FilesSection>,
  ): Promise<ExportSection<FilesSection>> {
    if (options.compressSessions !== true) return section;
    const files = section.data.files;
    if (!Array.isArray(files) || files.length === 0) return section;
    const msg = msgOf(ctx);
    let repacked = 0;
    let keptNoGain = 0;
    let keptDegraded = 0;
    let bytesBefore = 0;
    let bytesAfter = 0;
    // 降级明细：只收「降级」reason（`no-gain` 是压不动，不是降级）。按 reason 聚合，
    // 记下该 reason 第一份日志的相对路径，供报告指名到文件（ADV-6）。
    const degraded = new Map<RepackReason, { count: number; firstRel: string }>();
    for (const file of files) {
      const name = toPosixRel(file.relativePath).split('/').pop() ?? '';
      if (!isSessionLogFileName(name)) continue;
      let result;
      try {
        result = await repackSessionLogZstd(file.data);
      } catch {
        // 重打包自身出意外（理论上所有失败都已折成 reason）：按降级处理，绝不中断导出
        keptDegraded += 1;
        continue;
      }
      if (result.reason !== undefined) {
        if (isNoGainReason(result.reason)) keptNoGain += 1;
        else {
          keptDegraded += 1;
          const reason = result.reason;
          const prev = degraded.get(reason);
          degraded.set(reason, {
            count: (prev?.count ?? 0) + 1,
            firstRel: prev?.firstRel ?? toPosixRel(file.relativePath),
          });
        }
        continue;
      }
      file.data = result.data;
      file.contentHash = sha256Hex(result.data);
      repacked += 1;
      bytesBefore += result.bytesBefore;
      bytesAfter += result.bytesAfter;
    }
    // 每个降级 reason 各一条（条数降序、同数按 reason 名升序 ⇒ 输出稳定），指名到一份文件。
    // reason 直接给代码标识符：用户可拿它去搜文档，不为 13 条各造一句翻译。
    const degradedRows = [...degraded.entries()].sort((left, right) => (
      right[1].count - left[1].count || (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0)
    ));
    if (repacked > 0) {
      // 六个参数都是原始整数（`MsgParams` 接受 number，插值侧自己字符串化）：AUD-5 的字面口径
      section.warnings.push(msg('export.sessionsRepacked', {
        files: repacked,
        before: bytesBefore,
        after: bytesAfter,
        saved: bytesBefore - bytesAfter,
        keptNoGain,
        keptDegraded,
      }));
    } else if (keptNoGain + keptDegraded > 0) {
      section.warnings.push(msg('export.sessionsRepackSkipped'));
    }
    // 收益行在前、降级明细在后（ADV-6）：先给结论，再给「为什么、哪一份」
    for (const [reason, detail] of degradedRows) {
      section.warnings.push(msg('export.sessionsRepackDegraded', {
        count: detail.count,
        reason,
        path: detail.firstRel,
      }));
    }
    return section;
  }

  /** 一个会话单元的 header（取该单元第一份日志；读不出 → undefined，不猜）。 */
  private async firstUnitHeader(
    files: readonly FilesSection['files'][number][],
    external?: ReadonlyMap<string, { path: string; size: number }>,
  ): Promise<SessionLogHeader | undefined> {
    for (const file of files) {
      const name = toPosixRel(file.relativePath).split('/').pop() ?? '';
      if (!isSessionLogFileName(name)) continue;
      const ext = external?.get(toPosixRel(file.relativePath));
      // 旁路只在表里真有这条时生效；否则逐字走原来的字节路径（绝不当空内容）
      const header = ext !== undefined ? await readLogHeaderFromFile(ext.path) : readLogHeaderFromBytes(file.data);
      if (header !== undefined) return header;
    }
    return undefined;
  }

  /**
   * 按「父会话 id」在本机找它的会话目录（两种命名形态 + 子会话所在项目键优先）。
   * 只认「目录里真有会话日志」的候选：空目录 / 同名目录不算命中（不猜）。
   */
  private async findSessionDir(
    ctx: HostContext,
    parentId: string,
    childKey: string,
    otherKeys: readonly string[],
  ): Promise<string | null> {
    const bare = sessionIdKey(parentId);
    const names = parentId.startsWith('session-') ? [parentId, bare] : ['session-' + bare, bare];
    for (const key of [childKey, ...otherKeys]) {
      if (key === '') continue;
      for (const name of names) {
        if (name === '') continue;
        const dirRel = this.baseDir + '/' + key + '/' + name;
        let listing;
        try {
          listing = await listFilesDetailed(ctx.fs, dirRel);
        } catch {
          continue;
        }
        if (listing.paths.some((p) => isSessionLogFileName(p.split(/[\\/]/).pop() ?? ''))) return dirRel;
      }
    }
    return null;
  }

  /**
   * 目标机上是否已有该父对话。
   *
   * 探测面 = 两种目录命名形态（`session-<uuid>` / 裸 `<uuid>`）× 目录本身 + 三种已知日志文件名：
   * 目录级探测在真实宿主上就够，文件级探测则让内存 fs（单测）与「日志名不按常见形态」的机器也能命中。
   * 探针异常按「不知道」处理 —— 宁可多告警一条（可解释），也不静默放过。
   */
  private async parentExistsLocally(ctx: ImportContext, parentId: string, key: string): Promise<boolean> {
    if (key === '') return false;
    const bare = sessionIdKey(parentId);
    const names = parentId.startsWith('session-') ? [parentId, bare] : ['session-' + bare, bare];
    const probes: string[] = [];
    for (const name of names) {
      if (name === '') continue;
      const dir = this.baseDir + '/' + key + '/' + name;
      probes.push(dir);
      for (const file of ['session.jsonl.zstd', 'session.v3.jsonl.zstd', 'session.jsonl']) probes.push(dir + '/' + file);
    }
    for (const rel of probes) {
      try {
        if (await ctx.target.fs.exists(rel)) return true;
      } catch {
        // 探测失败继续试下一个候选
      }
    }
    return false;
  }

  /**
   * 导出侧会话族补齐：**只向上补父对话**（选中子代理会话 → 连带它的父对话，否则 DSH 工作区列表里
   * 一条都看不见）。追不到（本机没有 / 超出分区上限）一律进报告，绝不静默。
   *
   * **引擎为什么不再向下展开**（历史上这里还有一条「勾父带子」）：条目级白名单是**用户意图的唯一事实**，
   * 而引擎看不到「界面为什么没勾这条子会话」—— 一旦自己向下补，「用户在界面上单独取消某条子代理会话」
   * 就会被无声地加回包里（真机事故：只勾 2 条，导出 41 个会话目录）。所以「勾父带子」改由**界面**在
   * 勾选时联动完成（`src/ui/selection-model.ts` 的 `applySessionParentCoupling`：勾父自动勾上它的子代理
   * 会话、勾子自动带上父、取消父连带取消子），引擎只保留这条「不让用户吃亏」的**向上**兜底
   * （父对话缺席 = 导入后在工作区里完全看不见）。
   */
  private async coupleSessionParents(
    ctx: HostContext,
    section: ExportSection<FilesSection>,
  ): Promise<ExportSection<FilesSection>> {
    const files = section.data.files;
    if (!Array.isArray(files) || files.length === 0) return section;
    const msg = msgOf(ctx);
    const byUnit = new Map<string, FilesSection['files']>();
    for (const file of files) {
      const unit = toPosixRel(this.unitIdOf(file.relativePath));
      const list = byUnit.get(unit) ?? [];
      list.push(file);
      byUnit.set(unit, list);
    }
    const present = new Set<string>();
    const headers = new Map<string, SessionLogHeader>();
    for (const [unit, members] of byUnit) {
      const header = await this.firstUnitHeader(members);
      if (header === undefined) continue;
      headers.set(unit, header);
      present.add(sessionIdKey(header.id ?? unit.split('/')[1] ?? ''));
    }
    const allKeys = [...new Set([...byUnit.keys()].map((unit) => unit.split('/')[0] ?? '').filter((key) => key !== ''))];
    /** 待补齐的父对话（key 只用于「优先在同一项目里找」）。 */
    const queue: { sessionId: string; key: string }[] = [];
    // 向上：子代理会话缺父对话 → 补（父对话本身也可能是子代理会话 → 循环里继续往上追）
    for (const [unit, header] of headers) {
      if (header.origin !== 'subagent') continue;
      const parentId = header.parentSessionId;
      if (parentId === undefined || parentId === '') continue;
      if (present.has(sessionIdKey(parentId))) continue;
      queue.push({ sessionId: parentId, key: unit.split('/')[0] ?? '' });
    }
    if (queue.length === 0) return section;
    const addedParents: string[] = [];
    const uncoupled: string[] = [];
    const limit = this.sectionByteLimit();
    let usedBytes = files.reduce((n, file) => n + file.data.byteLength, 0);
    while (queue.length > 0) {
      const next = queue.shift();
      if (next === undefined) break;
      if (present.has(sessionIdKey(next.sessionId))) continue;
      const dirRel = await this.findSessionDir(ctx, next.sessionId, next.key, allKeys);
      if (dirRel === null) {
        uncoupled.push(msg('adapter.sessionUncoupledNote', { id: next.sessionId, reason: msg('export.sessionRelationNotFound') }));
        continue;
      }
      const listing = await listFilesDetailed(ctx.fs, dirRel);
      const loaded: FilesSection['files'] = [];
      let unitBytes = 0;
      let tooLarge = false;
      for (const rel of listing.paths) {
        const data = await ctx.fs.readFile(rel);
        unitBytes += data.byteLength;
        if (usedBytes + unitBytes > limit) { tooLarge = true; break; }
        loaded.push({ relativePath: this.relPathOf(rel), data, contentHash: sha256Hex(data) });
      }
      if (tooLarge || loaded.length === 0) {
        uncoupled.push(msg('adapter.sessionUncoupledNote', { id: next.sessionId, reason: msg('export.sessionParentTooLarge') }));
        continue;
      }
      usedBytes += unitBytes;
      const unit = toPosixRel(this.unitIdOf(this.relPathOf(dirRel)));
      for (const file of loaded) files.push(file);
      byUnit.set(unit, loaded);
      const header = await this.firstUnitHeader(loaded);
      const bare = sessionIdKey(header?.id ?? unit.split('/')[1] ?? '');
      present.add(bare);
      addedParents.push(unit);
      // 连带进来的父对话自己还可能是子代理会话（父链多层）→ 继续向上追
      if (header?.origin === 'subagent' && header.parentSessionId !== undefined && !present.has(sessionIdKey(header.parentSessionId))) {
        queue.push({ sessionId: header.parentSessionId, key: unit.split('/')[0] ?? '' });
      }
    }
    if (addedParents.length > 0) {
      section.counts.files = files.length;
      section.warnings.push(msg('export.sessionParentsCoupled', { count: String(addedParents.length) }));
    }
    if (uncoupled.length > 0) {
      section.warnings.push(msg('export.sessionParentsUncoupled', {
        count: String(uncoupled.length),
        detail: uncoupled.slice(0, 5).join(', '),
      }));
    }
    return section;
  }

  /**
   * 导入侧：子代理会话的父对话**既不在本包内、本机也没有** → 一条 warning。
   *
   * 为什么要探测「本机有没有」：目标机本来就有该父对话时（例如把旧包导回同机），子会话会正常
   * 挂在本地父对话之下 —— 无脑告警会把正常情况说成「看不到」，比不告警更糟。
   */
  private async orphanSubagentWarnings(
    ctx: ImportContext,
    byUnit: Map<string, FilesSection['files']>,
  ): Promise<ApplyResult[]> {
    const imported = new Set<string>();
    const headers = new Map<string, SessionLogHeader>();
    for (const [unit, files] of byUnit) {
      const header = await this.firstUnitHeader(files, ctx.externalEntries);
      if (header === undefined) continue;
      headers.set(unit, header);
      imported.add(sessionIdKey(header.id ?? unit.split('/')[1] ?? ''));
    }
    const orphans: string[] = [];
    for (const [unit, header] of headers) {
      if (header.origin !== 'subagent') continue;
      const parentId = header.parentSessionId;
      if (parentId === undefined || parentId === '') continue;
      if (imported.has(sessionIdKey(parentId))) continue;
      if (await this.parentExistsLocally(ctx, parentId, unit.split('/')[0] ?? '')) continue;
      orphans.push(unit.split('/')[1] ?? unit);
    }
    if (orphans.length === 0) return [];
    return [{
      ok: false,
      warning: true,
      message: ctx.msg('import.subagentSessionsWithoutParents', {
        count: String(orphans.length),
        units: orphans.slice(0, 5).join(', '),
      }),
    }];
  }

  /** 本机同名会话目录（两种命名形态都试）；都没有 → null（= 包内是新增会话）。 */
  private async localSessionDir(ctx: HostContext, unit: string): Promise<string | null> {
    const parts = toPosixRel(unit).split('/');
    const key = parts[0] ?? '';
    const dir = parts[1] ?? '';
    if (key === '' || dir === '') return null;
    const bare = sessionIdKey(dir);
    const names = dir.startsWith('session-') ? [dir, bare] : ['session-' + bare, bare];
    for (const name of names) {
      if (name === '') continue;
      const rel = this.baseDir + '/' + key + '/' + name;
      try {
        if (await ctx.fs.exists(rel)) return rel;
      } catch {
        // 探测失败 → 继续试下一个候选形态（不因一次 stat 失败就断言「本机没有」）
      }
    }
    return null;
  }

  /**
   * P3「逐条会话比对」：包内会话 vs **本机同名会话**（只读，零写入）。
   *
   * 判据（详见 core/session-compare.ts 文件头）：同名 = 同一 projectKey + 同一会话目录
   * （两种目录命名形态都试）；按**日志文件名**配对比较事件流，同一单元多份日志取最严重结论。
   *
   * 三条不猜的边界：
   *  - 包内日志解不出（容器损坏 / 缺 zstd 能力）→ 该单元不比对，绝不当作「新增」；
   *  - 本机目录在、但没有任何可配对的日志 → verdict=`unreadable`（不是 new）；
   *  - 本机读失败 → `unreadable`；只有「目录形态都探不到」才是 `new`。
   *
   * 预算：条数与字节双上限（超限的单元计入 skipped，报告必须写明「另有 N 条未比对」）。
   * 附件引用统计覆盖**全部**可解码单元（缺口数不能因预算被截断而少报）。
   */
  async compareSessions(
    ctx: HostContext,
    data: FilesSection,
    external?: ReadonlyMap<string, { path: string; size: number }>,
  ): Promise<SessionCompareSummary | null> {
    const files = Array.isArray(data.files) ? data.files : [];
    if (files.length === 0) return null;
    const byUnit = new Map<string, { relativePath: string; data: Uint8Array; external?: { path: string; size: number } }[]>();
    for (const file of files) {
      const rel = toPosixRel(file.relativePath);
      const name = rel.split('/').pop() ?? '';
      if (!isSessionLogFileName(name)) continue;
      const unit = toPosixRel(this.unitIdOf(rel));
      const list = byUnit.get(unit) ?? [];
      list.push({ relativePath: rel, data: file.data, external: external?.get(rel) });
      byUnit.set(unit, list);
    }
    if (byUnit.size === 0) return null;
    const units = [...byUnit.keys()].sort();
    const referenced = new Set<string>();
    const rows: SessionCompareRow[] = [];
    let skipped = 0;
    let bytes = 0;
    for (const unit of units) {
      const logs = (byUnit.get(unit) ?? []).slice()
        .sort((a, b) => a.relativePath.localeCompare(b.relativePath));
      const packStreams: { name: string; size: number; bytes?: Uint8Array; path?: string }[] = [];
      let packEvents = 0;
      // 第一遍：数事件条数 + 收集附件引用（同一轮解码；解不出 ⇒ 整条日志作废，与旧实现同义）。
      // 只留字节，不再留明文/行数组 —— 单条目 2 GiB 的包里那一份就是 7 GiB 的省。
      for (const log of logs) {
        const size = log.external?.size ?? log.data.byteLength;
        bytes += size;
        let scanned: { events: number; attachmentIds: Set<string> };
        try {
          // 旁路条目落盘了：一遍流过临时文件收条数与附件 id（不物化明文）
          scanned = log.external !== undefined ? await scanLogFromFile(log.external.path) : scanLog(log.data);
        } catch {
          continue;
        }
        for (const id of scanned.attachmentIds) referenced.add(id);
        packEvents += scanned.events;
        packStreams.push({
          name: log.relativePath.split('/').pop() ?? '',
          size,
          ...(log.external !== undefined ? { path: log.external.path } : { bytes: log.data }),
        });
      }
      if (packStreams.length === 0) {
        // 解不出（容器损坏 / 缺 zstd 能力）：不比对，绝不谎报 new；但必须计入未比对，
        // 否则报告会静默少一条会话（「没结论」与「比对过且一致」必须分开）。
        skipped += 1;
        continue;
      }
      if (rows.length >= COMPARE_MAX_UNITS || bytes > COMPARE_MAX_BYTES) {
        skipped += 1;
        continue;
      }
      const localDir = await this.localSessionDir(ctx, unit);
      if (localDir === null) {
        rows.push({ unitId: unit, verdict: 'new', packEvents, localEvents: 0 });
        continue;
      }
      let localNames: string[];
      try {
        localNames = (await listFilesDetailed(ctx.fs, localDir)).paths
          .map((entry) => entry.split(/[\\/]/).pop() ?? '')
          .filter((name) => isSessionLogFileName(name))
          .sort();
      } catch {
        rows.push({ unitId: unit, verdict: 'unreadable', packEvents, localEvents: 0 });
        continue;
      }
      if (localNames.length === 0) {
        // 目录在、却没有会话日志：不是「新增」，也不是「一致」——如实说读不出可比对内容
        rows.push({ unitId: unit, verdict: 'unreadable', packEvents, localEvents: 0 });
        continue;
      }
      let pairs = packStreams.filter((stream) => localNames.includes(stream.name));
      // 未配对的本地日志（本机多出一份代际日志）**必须参与判定**：只比同名文件会把
      // 「本机整份日志都是新增」误判成 identical / packAhead，从而少报覆盖风险。
      if (pairs.length < packStreams.length || pairs.length < localNames.length) {
        if (packStreams.length === localNames.length) {
          // 份数相同、名字不同（代际命名差异）⇒ 排序后一一对应，两侧内容都进比对
          const sortedPack = [...packStreams].sort((a, b) => a.name.localeCompare(b.name));
          pairs = sortedPack.map((stream, index) => (
            { ...stream, name: localNames[index] ?? '' }
          ));
        } else {
          // 份数都对不上（本机多/少一份日志）：无从对应，绝不猜成「一致」
          rows.push({ unitId: unit, verdict: 'unreadable', packEvents, localEvents: 0 });
          continue;
        }
      }
      const diffs: EventStreamDiff[] = [];
      let unreadable = false;
      for (const pair of pairs) {
        const localRel = localDir + '/' + pair.name;
        try {
          const localAbs = this.absoluteLogPath(ctx, localRel);
          // 两侧都能落盘读时走文件流：2 GiB 日志的 public 前缀比对也不占内存
          if (pair.path !== undefined && localAbs !== null) {
            bytes += (await stat(localAbs)).size;
            diffs.push(await compareEventStreamsStreamingAsync(
              iterateCanonicalLinesFromFile(pair.path),
              iterateCanonicalLinesFromFile(localAbs),
            ));
            continue;
          }
          const localBytes = await ctx.fs.readFile(localRel);
          bytes += localBytes.byteLength;
          // 第二遍：逐条比对。两侧都是迭代器 —— 只有「公共前缀 + 与差异条数相关」的状态驻留内存。
          const packLines = pair.path !== undefined && pair.bytes === undefined
            ? iterateCanonicalLinesFromFile(pair.path)
            : asAsyncLines(iterateCanonicalLines(pair.bytes as Uint8Array));
          diffs.push(await compareEventStreamsStreamingAsync(packLines, asAsyncLines(iterateCanonicalLines(localBytes))));
        } catch {
          unreadable = true;
          break;
        }
      }
      if (unreadable) {
        rows.push({ unitId: unit, verdict: 'unreadable', packEvents, localEvents: 0 });
        continue;
      }
      rows.push(aggregateSessionRows(unit, diffs));
    }
    return {
      rows,
      skipped,
      attachmentsReferenced: referenced.size,
      attachmentsMissing: [...referenced].sort(),
    };
  }

  /** 会话文件的绝对路径（只在 $DSH_HOME 真实存在时给出；内存 fs / 测试环境返回 null）。 */
  private absoluteLogPath(ctx: HostContext, rel: string): string | null {
    if (typeof ctx.homeDir !== 'string' || ctx.homeDir === '') return null;
    try {
      const abs = join(ctx.homeDir, rel);
      return existsSync(abs) ? abs : null;
    } catch {
      return null;
    }
  }

  override async applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    const result = await super.applyItem(item, ctx);
    // 只累计「本次导入（同一 ImportContext）」写成功的数量 —— 见 writtenSessionFiles 的说明。
    if (result.ok) {
      writtenSessionFiles.set(ctx, (writtenSessionFiles.get(ctx) ?? 0) + 1);
      const ref = item.target?.ref;
      if (ref !== undefined && ref !== '') {
        let units = writtenSessionUnits.get(ctx);
        if (units === undefined) {
          units = new Set<string>();
          writtenSessionUnits.set(ctx, units);
        }
        units.add(toPosixRel(this.unitIdOf(ref)));
      }
    }
    return result;
  }

  /**
   * 目标机上是否存在该会话单元的**任何文件**（ui-F1 的判据）。
   *
   * 用途：归位失败且宿主报 `unavailable` 时，区分「目录不存在（本次没写它）」与「真的搬不动」。
   * 目录列表都读不到（门面抛错）按「不确定」处理 → 返回 true：保守地保留原有的硬失败上报，
   * 绝不把一次真实的搬迁失败悄悄降级成成功。
   */
  private async unitOnTargetDisk(ctx: ImportContext, unit: string): Promise<boolean> {
    try {
      const listing = await listFilesDetailed(ctx.target.fs, this.baseDir + '/' + unit);
      return listing.paths.length > 0;
    } catch {
      return true;
    }
  }

  async finalizeApply(ctx: ImportContext): Promise<ApplyResult[]> {
    const data = ctx.sections.get('sessions') as FilesSection | undefined;
    if (data === undefined || !Array.isArray(data.files)) return [];
    // T2：DSH 的会话列表在**启动期**读取（会话注册表 + 工作区投影都在进程启动时建立），
    // 所以写入会话后必须显式提示「重启 DSH 才会出现」。生态同类插件（dsh-chatsync）同结论。
    // 位置放在收尾结果的最前：它是本次会话导入的**唯一必读提示**，不该被逐会话明细淹没。
    const writtenCount = writtenSessionFiles.get(ctx) ?? 0;
    const restartNotice: ApplyResult[] = writtenCount > 0
      ? [{
          ok: true,
          needsRestart: true,
          message: ctx.msg('import.sessionsNeedRestart', { count: String(writtenCount) }),
        }]
      : [];
    const byUnit = new Map<string, FilesSection['files']>();
    for (const file of data.files) {
      const unit = toPosixRel(this.unitIdOf(file.relativePath));
      const list = byUnit.get(unit) ?? [];
      list.push(file);
      byUnit.set(unit, list);
    }
    // 父对话缺席的子代理会话：先如实告警（这是数据层面的结论，与本机有没有归位能力无关）
    const results: ApplyResult[] = [...restartNotice, ...await this.orphanSubagentWarnings(ctx, byUnit)];
    const store = ctx.target.sessions;
    if (store?.readLogCwd === undefined || store.relocateDir === undefined) return results;
    const mappings = ctx.pathMappings ?? [];
    const rewrite = store.rewriteLogDir;
    const reindex = store.reindexSessionHeader;
    // ui-F1：本次没有写过的单元（用户取消勾选 / 未进计划）不做归位与改写判定 ——
    // 「目录不存在」是它的正常形态，不是失败。appliedUnits 缺省（整批都没走 applyItem，
    // 例如用户取消全部会话或单测直接调用）时保持既有行为：按载荷逐单元判定。
    const appliedUnits = writtenSessionUnits.get(ctx);
    for (const [unit, files] of byUnit) {
      if (appliedUnits !== undefined && !appliedUnits.has(unit)) continue;
      let cwd: string | undefined;
      for (const file of files) {
        const name = toPosixRel(file.relativePath).split('/').pop() ?? '';
        if (!isSessionLogFileName(name)) continue;
        const external = ctx.externalEntries?.get(toPosixRel(file.relativePath));
        try {
          // 旁路条目没有内存字节：首帧 cwd 从临时文件读（仍只读首帧窗口）
          cwd = external !== undefined
            ? (await readLogHeaderFromFile(external.path))?.cwd
            : store.readLogCwd(file.data);
        } catch {
          cwd = undefined;
        }
        if (cwd !== undefined && cwd !== '') break;
      }
      if (cwd === undefined || cwd === '') continue;
      const parts = unit.split('/');
      const current = parts[0] ?? '';
      const sessionDir = parts[1] ?? '';
      if (current === '' || sessionDir === '') continue;
      const dirRel = current + '/' + sessionDir;
      // ① 命中路径映射 → 同一条映射也改会话首帧（用户只填一次）
      const mapped = applyPathMapping(cwd, mappings);
      if (mapped !== null) {
        // 写进首帧的 cwd 必须与 DSH 工作区记录里的 path **逐字一致**（issue #45 不变量）：
        // 工作区一侧由 DSH 按 realpath 落库（Windows 上是反斜杠原生形），而 applyPathMapping 的
        // 输出统一是正斜杠 —— 直接写进去两边只差分隔符，如今全靠 DSH 的 realpath 兜着
        // （真机实测：能列出、重启不被剪，但任何按字符串比较的校验都会判不一致）。
        const mappedNative = toNativePath(mapped, ctx.targetPlatform);
        const expectedMapped = projectKeyOf(mappedNative);
        if (rewrite === undefined) {
          results.push({ ok: false, warning: true, message: ctx.msg('import.sessionRewriteFailed', { unit, reason: 'unavailable' }) });
          continue;
        }
        const rewritten = await rewrite.call(store, dirRel, mappedNative);
        if (!rewritten.ok) {
          results.push({ ok: false, warning: true, message: ctx.msg('import.sessionRewriteFailed', { unit, reason: rewritten.reason ?? 'unavailable' }) });
          continue;
        }
        // ② 目录必须跟着 header 一起归位
        if (current !== expectedMapped) {
          const moved = await store.relocateDir(dirRel, expectedMapped);
          if (!moved.moved && moved.reason !== 'already-there') {
            // ③ 搬不动 → 回滚首帧，绝不留半套
            let back: { ok: boolean } = { ok: false };
            try {
              back = await rewrite.call(store, dirRel, cwd);
            } catch {
              back = { ok: false };
            }
            results.push({
              ok: false,
              ...(back.ok ? { warning: true } : {}),
              message: ctx.msg(back.ok ? 'import.sessionRewriteRolledBack' : 'import.sessionRewriteRollbackFailed', { unit, reason: moved.reason ?? 'unavailable' }),
            });
            continue;
          }
        }
        // 注册表内存里可能仍是旧 cwd（改写后 attachSession 会拿旧值校验）→ 尽力刷新，失败不谎报
        if (reindex !== undefined) {
          try {
            await reindex.call(store, sessionDir);
          } catch {
            // 尽力而为：不影响已完成的改写与归位
          }
        }
        results.push({ ok: true, message: ctx.msg('import.sessionRewritten', { unit, from: cwd, to: mappedNative, key: expectedMapped }) });
        continue;
      }
      // ② 未命中映射 → 原有位置护栏（只搬目录，不改内容）
      const expected = projectKeyOf(cwd);
      if (current === expected) continue;
      const moved = await store.relocateDir(dirRel, expected);
      if (moved.moved) {
        results.push({ ok: true, message: ctx.msg('import.sessionRelocated', { unit, from: current, to: expected }) });
      } else if (moved.reason === 'unavailable' && !(await this.unitOnTargetDisk(ctx, unit))) {
        // ui-F1：目录在目标机上根本不存在 ⇒ 本次没有它的数据（用户取消勾选 / 未写盘）。
        // 没有可归位的东西，绝不能记硬失败（会 no-op 地触发 rollbackOnError 整体回滚）。
        continue;
      } else {
        results.push({ ok: false, message: ctx.msg('import.sessionRelocateFailed', { unit, reason: moved.reason ?? 'unavailable' }) });
      }
    }
    return results;
  }
}
