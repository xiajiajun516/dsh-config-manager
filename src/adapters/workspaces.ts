/**
 * workspaces 分区 adapter（设计 §3.3/§11）：
 * 数据源 = ~/.dsh/storages/workspace.json 的 tables.workspaces（经 ctx.workspace 门面）。
 * workspace.path 为绝对路径 → 跨设备必须 PathMapping（analyzeImport 生成 PathMapping 项，
 * 映射由引擎 PathMapper 先行应用到 sections，applyItem 拿到的已是映射后数据）。
 */
import { isDeepStrictEqual } from 'node:util';
import { normalizePath } from '../utils/paths.ts';
import { zhMsg } from '../core/messages.ts';
import type { MsgFunc } from '../core/messages.ts';
// t6：注册 adapters 域追加目录；导出侧没有注入 msg（HostContext.msg 可选），故用本域 engineMsg。
import { engineMsg } from './messages.ts';
import type { WorkspaceRecord, WorkspacesSection } from '../schema/types.ts';
import type {
  ApplyResult, ClearLocalResult, ConfigAdapter, ExportOptions, ExportSection, ExportUnit, HostContext,
  ImportContext, PlanItem, ValidationResult,
} from '../core/types.ts';
import { validateJsonSection } from './json-section.ts';
// issue #45 勾选联动第二判据：工作区 path 的 cwd 目录键（DSH 就是按它把会话显示在工作区下的）
import { projectKeyOf } from '../core/session-meta.ts';
// issue #45 ③：本次导入**真正带数据**的会话（按 cwd 目录键归属到工作区）
import { bundledSessionDirs, sessionIdKey } from '../core/session-select.ts';
import { resolvedSessionProjectKeys } from './sessions.ts';

/**
 * 可安全创建的绝对目录路径（issue #45 已知缺口①）。
 *
 * 路径来自备份 = **不可信输入**，所以只放行「完全限定 + 不含 `..` 段」的路径：
 * 相对路径会跟随进程 cwd，`..` 段则可能把目录建到预期之外的位置。
 */
export function isCreatableWorkspacePath(path: string, platform: string = process.platform): boolean {
  if (path === '') return false;
  if (path.split(/[\\/]+/).includes('..')) return false;
  return platform === 'win32' ? /^[a-zA-Z]:[\\/]/.test(path) : path.startsWith('/');
}

/** 系统保留前缀命中的规则名（ASCII 机器名，进文案；i18n 专用键到手后只改那一行）。 */
export const SYSTEM_RESERVED_RULE = 'system-reserved-prefix';

/** 命中一条系统保留前缀。 */
export interface SystemReservedHit {
  /** 规则名（见 `SYSTEM_RESERVED_RULE`） */
  readonly rule: string;
  /** 命中的保留前缀（回显给用户，便于判断是哪个前缀拒的） */
  readonly prefix: string;
}

/**
 * Windows 保留段（**首段匹配**，大小写不敏感）。故意不收的见下方 `isSystemReservedPath` 的说明。
 */
const WINDOWS_RESERVED_SEGMENTS: readonly (readonly string[])[] = [
  ['windows'],
  ['program files'],
  ['program files (x86)'],
  ['programdata'],
  ['recovery'],
  ['boot'],
  ['efi'],
  ['perflogs'],
  ['$recycle.bin'],
  ['system volume information'],
];

/** POSIX 保留段（首段匹配，大小写敏感 —— POSIX 文件系统就是大小写敏感）。 */
const POSIX_RESERVED_SEGMENTS: readonly (readonly string[])[] = [
  ['etc'],
  ['usr'],
  ['bin'],
  ['sbin'],
  ['lib'],
  ['lib64'],
  ['boot'],
  ['dev'],
  ['proc'],
  ['sys'],
  ['root'],
];

/** 把绝对路径拆成「根 + 段」（段已剔除空段，便于按段比较而不按字符串前缀比较）。 */
function splitAbsolutePath(path: string, platform: string): { root: string; segments: string[] } | null {
  if (platform === 'win32') {
    const m = /^([a-zA-Z]):[\\/]*(.*)$/.exec(path);
    if (m === null) return null;
    return { root: `${m[1]}:`, segments: (m[2] ?? '').split(/[\\/]+/).filter((s) => s !== '') };
  }
  if (!path.startsWith('/')) return null;
  return { root: '/', segments: path.split('/').filter((s) => s !== '') };
}

/**
 * 该绝对路径是否落在**系统保留前缀**下（是则拒绝为它建目录）。
 *
 * 为什么需要这一层（用户裁定 A，2026-12-05）：`workspaces[].path` 来自备份 = 不可信输入，而这个
 * 功能的本意是「换机后把项目目录在它原来的绝对路径上重建」——合法场景**本来就在 home 外**
 * （`C:\Users\alice\projects`、`/home/bob/ops`），所以**不能**套 `isSameOrChild(home)`：那会把
 * 功能废掉。可建的代价是「包内容能触发 `mkdir -p`」，因此只把**系统关键前缀**划出去。
 *
 * 匹配规则：按**段**比较而不是字符串前缀（`C:\WindowsApps` 不是 `C:\Windows`，`/etcetera` 不是
 * `/etc`）；win32 大小写不敏感，POSIX 敏感。根（`C:\`、`/`）单独命中。
 *
 * **收进清单**（以及理由）：
 *  - win32：`\Windows`（系统目录，写进去等于替换系统组件）、`\Program Files` / `\Program Files (x86)`
 *    （已安装程序）、`\ProgramData`（全机配置）、`\Recovery` / `\Boot` / `\EFI`（引导与恢复）、
 *    `\PerfLogs`、`\$Recycle.Bin`、`\System Volume Information`（系统管理目录），以及驱动器根
 *    `X:\`（在盘根建项目目录几乎总是误操作，且会污染所有分区的根）。
 *  - POSIX：`/etc`（系统配置）、`/usr` `/bin` `/sbin` `/lib` `/lib64`（系统程序与库）、`/boot`
 *    （引导）、`/dev` `/proc` `/sys`（内核与设备伪文件系统，往里建目录毫无意义）、`/root`
 *    （管理员家目录，普通用户建不了、也不该建），以及 `/`。
 *
 * **故意不收**（以及理由，免得以后没人敢改这张表）：
 *  - `/home`、`C:\Users`：**换机重建的主战场**，收了就把功能砍掉一半；
 *  - `/var`、`/srv`、`/opt`、`/mnt`、`/media`、`/tmp`：应用数据、服务目录、挂载点与第三方安装位，
 *    用户完全可能把项目放这里；
 *  - 其它盘符下的普通目录（`D:\projects`）：与 `C:\Users` 同性质，是个人的数据盘。
 *
 * 这一层只管「建目录」这一件事（本 adapter 不会写文件、不会覆盖内容），破坏力有限；它的价值是挡住
 * 「一次导入在 `C:\Windows` 里 `mkdir -p` 出一棵目录树」这种不可解释的副作用。
 */
export function isSystemReservedPath(
  path: string,
  platform: string = process.platform,
): SystemReservedHit | null {
  const parts = splitAbsolutePath(path, platform);
  if (parts === null) return null;
  const reserved = platform === 'win32' ? WINDOWS_RESERVED_SEGMENTS : POSIX_RESERVED_SEGMENTS;
  const fold = (s: string): string => (platform === 'win32' ? s.toLowerCase() : s);
  const segments = parts.segments.map(fold);
  const rootPrefix = platform === 'win32' ? `${parts.root}\\` : '/';
  // 根自身（`C:\` / `/`）：没有任何段 ⇒ 直接命中（清单里没有「空段」这种写法）
  if (segments.length === 0) return { rule: SYSTEM_RESERVED_RULE, prefix: rootPrefix };
  for (const entry of reserved) {
    if (entry.length > segments.length) continue;
    if (!entry.every((seg, i) => segments[i] === seg)) continue;
    const shown = parts.segments.slice(0, entry.length);
    const prefix = platform === 'win32' ? `${parts.root}\\${shown.join('\\')}` : `/${shown.join('/')}`;
    return { rule: SYSTEM_RESERVED_RULE, prefix };
  }
  return null;
}

/** 错误 → 单行原因（消息里带原始文本，便于排查；不抛错）。 */
function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 按记录 id 归并工作区记录（audit-foreign foreign-F2；与上游内核 FIX-foreign 同一口径）。
 *
 * 为什么必须归并：记录 id 由 `projectKeyOf(path)` 派生（多对一 —— 分隔符 run 会被折叠），
 * 同一目录的两种写法（Windows 反斜杠/正斜杠、posix `/a/b` 与 `/a//b`）会产出**同一个 id 的两条记录**。
 * 不归并的话：计划里出现同 id 的两条 Create（一次决策命中两条）、applyItem 按 id 只能取到第一条
 * → 第二条记录的 path/title/sessionIds 静默消失（analysis.valid 仍为 true，零告警）。
 *
 * 归并规则：`sessionIds` 取**并集**（按 `sessionIdKey` 裸键去重，保持先到顺序；两种命名形态
 * 指向同一条会话时只留一条），`path`/`title` 取**先到者**（与内核侧一致）。
 * 返回顺序 = 首次出现顺序；`duplicateCount` 供调用方在计划里显式标注（绝不静默）。
 */
function mergeWorkspaceRecordsById(
  records: readonly WorkspaceRecord[],
): Array<{ rec: WorkspaceRecord; duplicateCount: number }> {
  const order: string[] = [];
  const byId = new Map<string, { rec: WorkspaceRecord; duplicateCount: number }>();
  for (const rec of records) {
    // 纵深防御（t73 的 F2）：非对象记录直接跳过。第三方包可能带 null；validate 已拒（workspaces[]），
    // 生产不可达 —— 但归并是**新增**调用点，不让它成为又一条内部 TypeError 的来源。
    const raw: unknown = rec;
    if (raw === null || typeof raw !== 'object') continue;
    // 只接受字符串元素（t73 的 F1）：`sessionIdKey` 的入参契约是字符串，数字/null 元素会让它抛
    // TypeError（base 上这些元素根本不经过 sessionIdKey —— 归并去重是新增调用点）。非法元素丢弃。
    const ids = Array.isArray(rec.sessionIds)
      ? rec.sessionIds.filter((sid): sid is string => typeof sid === 'string')
      : [];
    const hit = byId.get(rec.id);
    if (hit === undefined) {
      byId.set(rec.id, { rec: { ...rec, sessionIds: [...ids] }, duplicateCount: 1 });
      order.push(rec.id);
      continue;
    }
    hit.duplicateCount += 1;
    const seen = new Set(hit.rec.sessionIds.map((s) => sessionIdKey(s)));
    for (const sid of ids) {
      const key = sessionIdKey(sid);
      if (seen.has(key)) continue;
      seen.add(key);
      hit.rec.sessionIds.push(sid);
    }
  }
  return order.map((id) => byId.get(id)!);
}

export class WorkspacesAdapter implements ConfigAdapter<WorkspacesSection> {
  readonly id = 'workspaces' as const;
  readonly displayName = 'Workspaces';
  readonly defaultIncluded = true;
  readonly portability = 'platformSpecific' as const;

  async export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<WorkspacesSection>> {
    const listed = typeof ctx.workspace.listRecordsWithWarnings === 'function'
      ? await ctx.workspace.listRecordsWithWarnings()
      : { records: await ctx.workspace.listRecords(), warnings: [] };
    const records = listed.records;
    // Phase 1 条目级选择：单元 = 一条工作区记录（id 与导入侧 `workspace:<id>` 一致）
    const allow = options.includeItems?.['workspaces'];
    const kept = allow === undefined ? records : records.filter((r) => allow.includes('workspace:' + r.id));
    const archived = await readSessionIdSet(ctx, kept, 'archive');
    const pinned = await readSessionIdSet(ctx, kept, 'pin');
    return {
      sectionId: 'workspaces',
      data: {
        version: 1,
        workspaces: kept,
        // 宿主没有归档/置顶能力 ⇒ 不带字段（「读不到」与「确实为空」必须分开）
        ...(archived.ids === undefined ? {} : { archivedSessionIds: archived.ids }),
        ...(pinned.ids === undefined ? {} : { pinnedSessionIds: pinned.ids }),
      },
      counts: { workspaces: kept.length },
      warnings: [...listed.warnings, ...archived.warnings, ...pinned.warnings],
    };
  }

  /** 单元清单（零 I/O）：一条工作区记录 = 一个单元；标题缺失时退回 id。 */
  listUnits(section: ExportSection<WorkspacesSection>): ExportUnit[] {
    // workspaces 可能缺省（空分区 / 手写 section）：按空表处理，不抛错 —— 选择器对任何分区都会调 listUnits
    return (section.data.workspaces ?? []).map((rec) => ({
      id: `workspace:${rec.id}`,
      label: rec.title !== undefined && rec.title !== '' ? rec.title : rec.id,
      detail: rec.path,
      sizeBytes: 0,
      // issue #45：把「本工作区拥有的会话 id」带给选择器（会话↔工作区联动勾选）
      ...(rec.sessionIds.length > 0 ? { sessionIds: rec.sessionIds } : {}),
      // issue #45 第二判据：sessionIds 覆盖不到的会话靠「cwd 目录键相同」认领（与 DSH 的显示分组同口径）
      projectKey: projectKeyOf(rec.path),
    }));
  }

  async analyzeImport(data: WorkspacesSection, ctx: ImportContext): Promise<PlanItem[]> {
    const msg = ctx.msg;
    const items: PlanItem[] = [];
    // audit-foreign foreign-F2（适配器侧加固）：同一 id 的多条记录（同一目录的多种写法 → 同一个
    // 派生 id）必须先**归并**再规划。否则会产出同 id 的两条 Create（用户一次决策命中两条，
    // 逐条决策语义错乱），且 applyItem 按 id 只能取到第一条 → 第二条记录的 path/title/sessionIds
    // 静默消失。归并口径与上游内核一致：sessionIds 取并集（按裸键去重），path/title 取先到者。
    for (const { rec, duplicateCount } of mergeWorkspaceRecordsById(data.workspaces)) {
      const id = `workspace:${rec.id}`;
      /** issue #45：本工作区拥有的会话 id 随计划项带上（导入选择器据此联动勾选会话） */
      const ownedSessions = {
        ...(rec.sessionIds.length > 0 ? { sessionIds: rec.sessionIds } : {}),
        // 第二判据：sessionIds 覆盖不到的会话按「cwd 目录键相同」认领（与导出侧同一口径）
        projectKey: projectKeyOf(rec.path),
      };
      // 归并发生时的可见标注（raw key=value，与既有 detail 的 current=/imported= 同风格；
      // 绝不静默：计划里看得见「这条是被归并过的」）
      const mergeDetail = duplicateCount > 1
        ? `duplicateIdRecords=${duplicateCount} mergedSessionIds=${rec.sessionIds.length}`
        : '';
      const existing = (await ctx.target.workspace.listRecords()).find((r) => r.id === rec.id);
      if (!existing) {
        items.push({
          id, kind: 'Create', adapter: 'workspaces',
          ...ownedSessions,
          ...(mergeDetail !== '' ? { detail: mergeDetail } : {}),
          description: msg('adapter.workspaceCreate', { title: rec.title ?? rec.id, path: rec.path }), severity: 'info',
          target: { adapter: 'workspaces', ref: rec.id },
        });
      } else if (isDeepStrictEqual(existing, rec)) {
        items.push({
          id, kind: 'Skip', adapter: 'workspaces', ...ownedSessions,
          ...(mergeDetail !== '' ? { detail: mergeDetail } : {}),
          description: msg('adapter.workspaceSame', { id: rec.id }), severity: 'info',
        });
      } else {
        items.push({
          id, kind: 'Conflict', adapter: 'workspaces',
          ...ownedSessions,
          description: msg('adapter.workspaceDiff', { id: rec.id }),
          detail: (`current=${JSON.stringify(existing)} imported=${JSON.stringify(rec)}`
            + (mergeDetail !== '' ? ' ' + mergeDetail : '')).slice(0, 200),
          conflictPreview: { local: existing, remote: rec },
          severity: 'warning', target: { adapter: 'workspaces', ref: rec.id },
        });
      }
      // 绝对路径 → 路径映射提示（oldPrefix 先用整条路径占位，newPrefix 由 UI 确认）
      if (rec.path.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(rec.path)) {
        items.push({
          id: `${id}:path`, kind: 'PathMapping', adapter: 'workspaces',
          description: msg('adapter.workspacePathMapping', { path: rec.path }), severity: 'warning',
          pathMapping: { oldPrefix: rec.path, newPrefix: '', appliesTo: ['workspaces'] },
          target: { adapter: 'workspaces', ref: rec.id },
        });
      }
    }
    return items;
  }

  async applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    // PathMapping 项：数据已由 PathMapper 应用到 sections，无需额外写入
    if (item.kind === 'PathMapping') return { ok: true };
    const ref = item.target?.ref;
    if (!ref) return { ok: false, message: ctx.msg('adapter.missingTargetRef') };
    const data = ctx.sections.get('workspaces') as WorkspacesSection | undefined;
    // audit-foreign foreign-F2（适配器侧加固）：同一 id 可能有多条记录（同一目录的多种写法派生同一 id）。
    // 此前 find() 恒取第一条 → 第二条记录的 path/title/sessionIds 静默丢失（analysis.valid 仍为 true、
    // 零告警）。这里取**全部**同 id 记录并按同一口径归并后写入 —— 绝不静默丢弃。同 id 的两条计划项
    // 即便都执行，也只是重复写同一条归并结果（幂等）。
    // t73 的 F2（纵深防御，两入口行为一致）：非数组 / 含 null 记录的畸形载荷一律不当成记录集 ——
    // `r.id` 直接取会在 null 上抛（validate 已拒 ⇒ 生产不可达，但这里也不让它成为新的内部 TypeError 来源）。
    const allRecords = data === undefined || !Array.isArray(data.workspaces) ? [] : data.workspaces;
    const sameIdRecords = allRecords.filter((r) => {
      const raw: unknown = r;
      return raw !== null && typeof raw === 'object' && r.id === ref;
    });
    const rec = sameIdRecords.length === 0 ? undefined : mergeWorkspaceRecordsById(sameIdRecords)[0]?.rec;
    if (rec === undefined) return { ok: false, message: ctx.msg('adapter.workspaceMissing', { ref }) };
    const notes: string[] = [];
    // issue #45 已知缺口①：备份里的工作区路径在本机不存在时，DSH registry.create() 的
    // realpath 直接 ENOENT → 只留一句非致命警告，工作区（以及它的会话归属）全丢。
    // 这里先在**可安全创建的绝对路径**下把缺失目录建出来；失败仍退回原有非致命警告。
    const ensureDir = ctx.target.fs.ensureDir;
    if (ensureDir !== undefined) {
      // 判据顺序（用户裁定 A）：先「形状」（完全限定 + 无 `..`），再「系统保留前缀」，两者都过才建。
      // 形状这层语义一字未动 —— `isCreatableWorkspacePath` 仍负责它原来的那两件事。
      const creatable = isCreatableWorkspacePath(rec.path, ctx.targetPlatform);
      const reserved = creatable ? isSystemReservedPath(rec.path, ctx.targetPlatform) : null;
      if (!creatable) {
        notes.push(ctx.msg('adapter.workspaceDirUnsafe', { path: rec.path }));
      } else if (reserved !== null) {
        // 走同一条非致命警告（不新造错误路径）；文案点明是哪个前缀规则拒的。
        // 专用键 `adapter.workspaceDirReserved`（i18n 已补）：只传事实，不再用 `workspaceDirFailed`
        // 的「创建失败」措辞——我们**没有尝试**建，说「失败」会误导用户以为试过。
        notes.push(ctx.msg('adapter.workspaceDirReserved', {
          path: rec.path,
          prefix: reserved.prefix,
          rule: reserved.rule,
        }));
      } else {
        try {
          const created = await ensureDir.call(ctx.target.fs, rec.path);
          if (created.length > 0) notes.push(ctx.msg('adapter.workspaceDirCreated', { dirs: created.join(' / ') }));
        } catch (error) {
          notes.push(ctx.msg('adapter.workspaceDirFailed', { path: rec.path, msg: reasonOf(error) }));
        }
      }
    }
    try {
      await ctx.target.workspace.writeRecord(rec);
    } catch (err) {
      // 目标端无法写入（如路径 realpath 失败/目录不存在）→ 非致命警告（§34.17），
      // 不触发整体回滚——否则一个失效路径会拖垮已成功导入的其余配置。
      const reason = err instanceof Error ? err.message : String(err);
      const detail = notes.length > 0
        ? ctx.msg('adapter.workspaceNotesParen', { notes: notes.join(ctx.msg('adapter.listSeparator')) })
        : '';
      return {
        ok: false,
        warning: true,
        message: ctx.msg('adapter.workspaceWriteFailed', { ref, msg: reason }) + detail,
      };
    }
    return { ok: true, ...(notes.length > 0 ? { message: notes.join(ctx.msg('adapter.listSeparator')) } : {}) };
  }

  /**
   * 全部分区收尾之后（finalizeImport）：把本次导入的工作区记录里声明的会话登记进工作区（issue #45 缺口②）。
   *
   * 为什么要等所有分区收尾：DSH 的 attachSession 要读会话日志的 header 并按 cwd 的 realpath 校验，
   * 而 workspaces 在 APPLY_ORDER 里排在 sessions 之前 —— 在 applyItem 里登记等于「会话还没写完/还没
   * 按映射改写」就去登记，必然被拒。所以这条动作必须等会话分区写完且首帧改写/归位完成之后。
   *
   * 登记目标 = 备份记录声明的 sessionIds **∪ 本包真正带数据的会话**（后者是 issue #45 ③ 的兜底：
   * 注册表 sessionIds 覆盖率极低，旧包甚至完全不含用户勾选那几次对话的 id）。
   *
   * 结果如实上报：**带数据却登记不上**（含 attach 能力缺失 / 找不到工作区实体）→ warning 并给出真实原因；
   * 只是「备份声明了、本次没带数据」的包外会话不计入失败（路径映射救不了它，误导用户去改映射更糟）。
   * 绝不静默失败（导入不因会话登记失败而整体失败，但报告里必须看得见）。
   */
  async finalizeImport(ctx: ImportContext): Promise<ApplyResult[]> {
    const data = ctx.sections.get('workspaces') as WorkspacesSection | undefined;
    if (data === undefined || !Array.isArray(data.workspaces)) return [];
    // issue #45 ③：备份里工作区记录的 sessionIds 覆盖率极低（真机实测 570 条会话里只有 23 条在里面），
    // 旧构建导出的包更是**根本不含**用户勾选那几次对话的 id —— 只按记录的 sessionIds 登记，那几次对话在
    // 目标机上就永远显示不出来（真机复现：3 次对话导入后全部不可见）。所以这里额外按「包内实际带了数据的
    // 会话」登记一遍，属于对旧包/第三方导出器的向后兼容兜底。
    const bundled = resolveBundledSessionDirs(ctx.sections.get('sessions'), resolvedSessionProjectKeys(ctx));
    const results: ApplyResult[] = [];
    for (const rec of data.workspaces) {
      const note = await registerImportedSessions(ctx, rec, bundled.get(projectKeyOf(rec.path)));
      if (note === undefined) continue;
      results.push({
        ok: note.failed === 0,
        ...(note.failed > 0 ? { warning: true } : {}),
        message: note.message,
      });
    }
    // P2：显示顺序与归档状态都在「工作区与会话都已落地」之后恢复
    const order = await restoreWorkspaceOrder(ctx, data);
    if (order !== undefined) results.push(order);
    // 置顶必须排在归档之前：宿主「归档即掉置顶」，所以两边都点了同一个会话时以归档为准
    results.push(...(await restorePinSet(ctx, data)));
    results.push(...(await restoreArchiveSet(ctx, data)));
    return results;
  }

  /**
   * 结构化清空本机 workspaces：删除全部本机工作区记录。
   *
   * 归档/置顶是注册表级状态，当前 WorkspaceFacade 没有「反归档 / 取消置顶」原语：
   * 导出里若存在任何归档或置顶条目就**拒绝并零写入**（不删记录、也不谎称清空）；
   * 导出告警（有状态读不到）同样拒绝。空集合 / 宿主不支持该能力时删记录即可。
   */
  async clearLocal(ctx: HostContext): Promise<ClearLocalResult> {
    const exported = await this.export(ctx, { includeSecrets: false });
    if (exported.warnings.length > 0) {
      throw new Error(`workspaces: cannot clear local section safely: ${exported.warnings.join('; ')}`);
    }
    const archivedCount = exported.data.archivedSessionIds?.length ?? 0;
    const pinnedCount = exported.data.pinnedSessionIds?.length ?? 0;
    if (archivedCount > 0 || pinnedCount > 0) {
      throw new Error('workspaces: host workspace facade cannot clear archived/pinned session state');
    }
    const records = await ctx.workspace.listRecords();
    if (records.length > 0 && typeof ctx.workspace.removeRecord !== 'function') {
      throw new Error('workspaces: host workspace facade does not support removing records');
    }
    let cleared = 0;
    for (const record of records) {
      await ctx.workspace.removeRecord?.(record.id);
      cleared += 1;
    }
    return { cleared };
  }

  async validate(data: WorkspacesSection, msg: MsgFunc = zhMsg): Promise<ValidationResult> {
    return validateJsonSection<WorkspacesSection>('workspaces', data, msg, (section, issues) => {
      if (!Array.isArray(section.workspaces)) {
        issues.push({ path: 'workspaces', message: msg('adapter.validate.array', { subject: 'workspaces' }), severity: 'error' });
      } else {
        for (const w of section.workspaces as WorkspaceRecord[]) {
          if (w !== null && typeof w === 'object' && typeof w.id === 'string' && w.path === undefined) {
            issues.push({
              path: 'workspaces[]',
              message: msg('adapter.validate.workspaceMissingPath', { id: w.id }),
              severity: 'error',
            });
            continue;
          }
          if (w === null || typeof w !== 'object' || typeof w.id !== 'string' || typeof w.path !== 'string') {
            issues.push({ path: 'workspaces[]', message: msg('adapter.validate.workspaceIdentity'), severity: 'error' });
            continue;
          }
          // ui-F3：sessionIds 是会话可见性的必需字段（docs/contracts/bundle-format-v1.md §6），
          // 而 analyzeImport / finalizeImport 直接读 rec.sessionIds.length —— 缺它有两条后果：
          // ① validate 放过后 analyzeImport 抛内部 TypeError → 整包被拦下且文案不可行动；
          // ② 即便绕过，工作区记录也失去会话归属。这里按「必需数组」显式报出字段名。
          if (!Array.isArray(w.sessionIds)) {
            issues.push({ path: `workspaces.${String(w.id)}.sessionIds`, message: msg('adapter.validate.array', { subject: 'sessionIds' }), severity: 'error' });
          } else {
            // t73 的 F1：**元素级**校验 —— 归并去重会对每个元素调 sessionIdKey（字符串契约），
            // 非字符串元素会让 analyzeImport / applyItem 抛内部 TypeError（validate 放行 ⇒ 整包被拦、文案不可行动）。
            // 这里显式报出下标，让这种包在 validate 阶段就被拦下。
            w.sessionIds.forEach((sid, i) => {
              if (typeof sid !== 'string') {
                issues.push({
                  path: `workspaces.${String(w.id)}.sessionIds[${i}]`,
                  message: msg('adapter.validate.string', { subject: `sessionIds[${i}]` }),
                  severity: 'error',
                });
              }
            });
          }
        }
      }
      // P2 / P2-pin：两个**注册表级**会话集合同样来自不可信 ZIP。导入侧会对元素调
      // sessionIdKey() 再逐个 archiveSession / pinSession，非字符串元素会在执行期抛内部
      // TypeError（整包被拦、文案不可行动），所以在这里就按「元素必须是字符串」拦下。
      for (const [field, value] of [
        ['archivedSessionIds', (section as WorkspacesSection).archivedSessionIds],
        ['pinnedSessionIds', (section as WorkspacesSection).pinnedSessionIds],
      ] as const) {
        if (value === undefined) continue;
        if (!Array.isArray(value)) {
          issues.push({ path: field, message: msg('adapter.validate.array', { subject: field }), severity: 'error' });
          continue;
        }
        value.forEach((id, i) => {
          if (typeof id !== 'string') {
            issues.push({ path: `${field}[${i}]`, message: msg('adapter.validate.string', { subject: `${field}[${i}]` }), severity: 'error' });
          }
        });
      }
    });
  }
}

/**
 * 结合本次导入会话收尾（SessionsAdapter.finalizeApply）实际改写/归位后的 projectKey，
 * 把包内会话的归属映射对齐到目标机路径，避免跨路径映射后 `bundled.get(projectKeyOf(rec.path))` 查空。
 */
function resolveBundledSessionDirs(
  sessionsData: unknown,
  relocated: ReadonlyMap<string, string> | undefined,
): Map<string, Map<string, string>> {
  const byProject = bundledSessionDirs(sessionsData);
  if (relocated === undefined || relocated.size === 0) return byProject;
  for (const [unit, nextKey] of relocated) {
    const slash = unit.indexOf('/');
    if (slash <= 0) continue;
    const prevKey = unit.slice(0, slash);
    const dirName = unit.slice(slash + 1);
    if (prevKey === nextKey || dirName === '') continue;
    const bare = sessionIdKey(dirName);
    const fromBucket = byProject.get(prevKey);
    const actualDir = fromBucket?.get(bare) ?? dirName;
    if (fromBucket !== undefined) {
      fromBucket.delete(bare);
      if (fromBucket.size === 0) byProject.delete(prevKey);
    }
    const toBucket = byProject.get(nextKey) ?? new Map<string, string>();
    toBucket.set(bare, actualDir);
    byProject.set(nextKey, toBucket);
  }
  return byProject;
}

/** 一个待登记会话：同一会话在注册表与日志 header 里可能写成两种形态，两种都要试。 */
interface SessionTarget {
  /** 先试的形态（备份记录声明的优先，其次日志侧目录名） */
  primary: string;
  /** 兜底形态（另一种命名写法 / 日志侧目录名） */
  fallbacks: string[];
  /** 本包是否真的带了它的数据（决定失败算不算问题） */
  inBundle: boolean;
}

/** 同一会话的另一种命名形态（`<uuid>` ↔ `session-<uuid>`）。 */
function otherIdForm(sessionId: string): string {
  const bare = sessionIdKey(sessionId);
  return sessionId === 'session-' + bare ? bare : 'session-' + bare;
}

/**
 * 组装登记目标：备份记录声明的 ∪ 本包带数据的，按**裸键**去重（同一条会话只登记一次）。
 *
 * 为什么要按裸键去重：注册表写 `session-<uuid>`，而日志目录名/header id 两种形态并存——同一个会话
 * 若两种写法都进 targets，会在工作区里出现两次。
 */
function sessionTargets(declared: readonly string[], units: ReadonlyMap<string, string> | undefined): SessionTarget[] {
  const targets: SessionTarget[] = [];
  const byBare = new Map<string, SessionTarget>();
  for (const id of declared) {
    if (id === '') continue;
    const key = sessionIdKey(id);
    if (byBare.has(key)) continue;
    const dir = units?.get(key);
    const fallbacks = [...new Set([
      ...(dir !== undefined && dir !== id ? [dir] : []),
      otherIdForm(id),
    ])].filter((candidate) => candidate !== id);
    const target: SessionTarget = { primary: id, fallbacks, inBundle: dir !== undefined };
    byBare.set(key, target);
    targets.push(target);
  }
  for (const [key, dir] of units ?? []) {
    if (byBare.has(key)) continue;
    const target: SessionTarget = {
      primary: dir,
      fallbacks: [otherIdForm(dir)].filter((candidate) => candidate !== dir),
      inBundle: true,
    };
    byBare.set(key, target);
    targets.push(target);
  }
  return targets;
}

/**
 * 依次试候选 id 登记；成功返回 undefined，全失败返回**第一次**失败原因。
 *
 * 为什么必须试两种形态（真机复现）：DSH 会话日志首帧 header 的 `id` 就是注册表认的 id，而它有
 * `session-<uuid>` 与裸 `<uuid>` 两种并存形态，**与目录名同形但备份记录未必这么写**。旧包（以及
 * 我们按目录名推导的 id）有一半概率与 header 不同形，attach 会以
 * `session persistence holds no such session` 被拒 —— 用户看到的就是「导入后对话不显示」。
 * 试一次另一种写法即可覆盖，且不需要把会话日志容器格式带进 core。
 */
async function attachSessionByCandidates(
  attach: (workspaceId: string, sessionId: string) => Promise<void>,
  facade: unknown,
  workspaceId: string,
  target: SessionTarget,
): Promise<string | undefined> {
  let firstReason: string | undefined;
  for (const candidate of [target.primary, ...target.fallbacks]) {
    try {
      await attach.call(facade, workspaceId, candidate);
      return undefined;
    } catch (error) {
      if (firstReason === undefined) firstReason = reasonOf(error);
    }
  }
  return firstReason ?? '';
}

/**
 * 把备份记录里声明的会话登记进目标机工作区（issue #45 已知缺口②）。
 *
 * 为什么必须补这一步：DSH `workspaceRegistry.create(path, title)` **不接收** sessionIds
 * （成员关系由 registry 自己按 header cwd 维护），所以只导入工作区记录时，那些「文件已恢复、
 * 只存在于备份记录 sessionIds 里」的会话不会出现在任何工作区下 —— 正是报告人看到的
 * 「会话数据恢复了却显示不出来」。
 *
 * 做法：按 path 找到目标工作区实体，对「备份声明的 ∪ 本包带数据的」逐个调 `attachSession`
 * （DSH 自己读 header、按 cwd 的 realpath 校验后才落库；跨机 cwd 不可解析的会被拒），结果如实计数成
 * 一条说明，并把**第一条真实失败原因**带进文案（此前被 `catch {}` 吞掉，报告里只剩一句猜测）。
 * 绝不抛错、绝不静默失败（导入不因会话登记失败而整体失败）。
 */
async function registerImportedSessions(
  ctx: ImportContext,
  rec: WorkspaceRecord,
  units: ReadonlyMap<string, string> | undefined,
): Promise<{ message: string; failed: number } | undefined> {
  const targets = sessionTargets(rec.sessionIds.filter((id) => id !== ''), units);
  if (targets.length === 0) return undefined;
  const attach = ctx.target.workspace.attachSession;
  if (attach === undefined) {
    return { message: ctx.msg('adapter.workspaceSessionsManual', { count: String(targets.length) }), failed: targets.length };
  }
  let owner: WorkspaceRecord | undefined;
  try {
    const records = await ctx.target.workspace.listRecords();
    owner = records.find((r) => normalizePath(r.path) === normalizePath(rec.path)) ?? records.find((r) => r.id === rec.id);
  } catch {
    owner = undefined;
  }
  if (owner === undefined) {
    return { message: ctx.msg('adapter.workspaceSessionsOwnerMissing', { count: String(targets.length) }), failed: targets.length };
  }
  let attached = 0;
  // 失败必须**按「这次有没有带它的数据」分类**，不能靠错误文本猜：
  //  - 带数据却登记不上 = 真问题（要报出原因，用户才能修映射/归位）；
  //  - 没带数据 = 包外会话（目标机本来也没有）—— 路径映射救不了它，把用户支去改映射反而更糟
  //    （真机复现：旧包把它误报成 156 条「cwd 未映射」，用户按提示改映射永远无效）。
  let bundledFailed = 0;
  let outsideFailed = 0;
  let firstReason = '';
  for (const target of targets) {
    const reason = await attachSessionByCandidates(attach, ctx.target.workspace, owner.id, target);
    if (reason === undefined) {
      attached += 1;
      continue;
    }
    if (target.inBundle) {
      bundledFailed += 1;
      if (firstReason === '') firstReason = reason;
    } else {
      outsideFailed += 1;
    }
  }
  const outsideNote = outsideFailed > 0
    ? ctx.msg('adapter.workspaceSessionsOutsideBundle', { count: String(outsideFailed) })
    : '';
  const compose = (head: string): string => (outsideNote === '' || head === '' ? head + outsideNote : head + ctx.msg('adapter.listSeparator') + outsideNote);
  if (bundledFailed > 0) {
    return {
      message: compose(ctx.msg('adapter.workspaceSessionsPending', {
        ok: String(attached), count: String(bundledFailed), reason: firstReason,
      })),
      failed: bundledFailed,
    };
  }
  const head = attached > 0 ? ctx.msg('adapter.workspaceSessionsAttached', { count: String(attached) }) : '';
  return { message: compose(head), failed: 0 };
}

/**
 * P2：读注册表级归档集，并收窄到「本次真的带着记录的工作区所声明的会话」。
 *
 * 收窄的理由：归档集是全局的，用户可能只勾了其中几个工作区。若把这些工作区之外的
 * 归档 id 也写进包，导入侧就会去归档本机根本不该被这次导入碰到的会话 —— 失败告警还
 * 会把人引向无关的排查方向。
 *
 * 宿主没有该能力 ⇒ ids 为 undefined（调用方据此**不写**字段），与「确实为空」区分开：
 * 后者要写成 []，让缺字段 = 老包（导入侧不做任何归档动作）这个语义可辨。
 */
/**
 * P2：读一个**注册表级**会话集合（归档集 / 置顶集），并收窄到本次真正导出的工作区。
 *
 * 为什么要收窄：两个集合都是全局的，若原样写进包，导入侧会去动「本机这条备份根本
 * 没包含的工作区里的会话」——那是用户没授权的写入。只保留 kept 记录声明过的 sessionIds，
 * 孤儿会话与未勾选工作区的会话一律不写进包。
 *
 * 收窄的另一面：记录的 sessionIds 覆盖率本来就低（真机 570 条会话只有 23 条在记录里），
 * 所以包内可能比本机少 —— 这是「如实少带」，不是读失败。
 */
async function readSessionIdSet(
  ctx: HostContext,
  kept: readonly WorkspaceRecord[],
  kind: 'archive' | 'pin',
): Promise<{ ids: string[] | undefined; warnings: string[] }> {
  const read = kind === 'archive' ? ctx.workspace.listArchivedSessionIds : ctx.workspace.listPinnedSessionIds;
  if (read === undefined) return { ids: undefined, warnings: [] };
  try {
    const raw = await read.call(ctx.workspace);
    // undefined = 宿主有这个端口但读不到集合（getter 不存在 / 形状不认识）
    if (raw === undefined) return { ids: undefined, warnings: [] };
    const declared = new Map<string, string>();
    for (const rec of kept) {
      for (const sid of rec.sessionIds) {
        const key = sessionIdKey(sid);
        if (!declared.has(key)) declared.set(key, sid);
      }
    }
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const id of raw) {
      const key = sessionIdKey(id);
      const local = declared.get(key);
      if (local === undefined || seen.has(key)) continue;
      seen.add(key);
      ids.push(local);
    }
    return { ids, warnings: [] };
  } catch (error) {
    const key = kind === 'archive' ? 'adapter.workspaceArchiveUnreadable' : 'adapter.workspacePinUnreadable';
    return { ids: undefined, warnings: [engineMsg(key, { msg: reasonOf(error) })] };
  }
}

/**
 * P2：把工作区显示顺序恢复成包里的顺序。
 *
 * 顺序不是数据：能力缺失或只有一条时什么都不做，失败也只告警（不该因为排序让整轮导入
 * 变成「部分失败」）。未知 id 由门面自己过滤。
 */
async function restoreWorkspaceOrder(ctx: ImportContext, data: WorkspacesSection): Promise<ApplyResult | undefined> {
  const reorder = ctx.target.workspace.reorderWorkspaces;
  if (reorder === undefined) return undefined;
  const want = (data.workspaces ?? []).filter(
    (rec): rec is WorkspaceRecord => rec !== null && typeof rec === 'object' && typeof rec.path === 'string',
  );
  if (want.length < 2) return undefined;
  // 包内 id 在新机上**不存在**：宿主 workspaceRegistry.create(path, title) 不接受 id，
  // 新建记录必然是新 id。所以先把包内记录对齐到真实记录再排序 —— path（已过映射，与
  // applyItem 落盘同源）优先，title 兜底；一条都对不上就如实告警，绝不静默当成功。
  let actual: WorkspaceRecord[];
  try {
    actual = await ctx.target.workspace.listRecords();
  } catch (error) {
    return { ok: false, warning: true, message: ctx.msg('adapter.workspaceReorderFailed', { msg: reasonOf(error) }) };
  }
  const byPath = new Map<string, string>();
  const byTitle = new Map<string, string>();
  for (const rec of actual) {
    byPath.set(normalizePath(rec.path), rec.id);
    const title = rec.title ?? '';
    if (title !== '' && !byTitle.has(title)) byTitle.set(title, rec.id);
  }
  const ids: string[] = [];
  for (const rec of want) {
    const id = byPath.get(normalizePath(rec.path)) ?? byTitle.get(rec.title ?? '');
    if (id === undefined || ids.includes(id)) continue;
    ids.push(id);
  }
  if (ids.length < 2) {
    return { ok: false, warning: true, message: ctx.msg('adapter.workspaceReorderSkipped', { count: String(ids.length) }) };
  }
  try {
    await reorder.call(ctx.target.workspace, ids);
    return undefined;
  } catch (error) {
    return { ok: false, warning: true, message: ctx.msg('adapter.workspaceReorderFailed', { msg: reasonOf(error) }) };
  }
}

/**
 * P2-pin：把置顶集恢复到目标机。
 *
 * 三个硬口径：
 *  1. **倒序逐条置顶**：DSH 的 `pinSession()` 是前插（最近置顶排最前），包内顺序也是
 *     「最近置顶在前」，所以必须从末尾往前置顶，落库后顺序才与包内一致。
 *  2. **归档优先**：同一个会话同时出现在两个集合里（只可能来自手改或旧包），跳过置顶 ——
 *     宿主「归档会掉置顶」，按归档处理才是宿主认可的终态。
 *  3. 缺字段（老包）/ 空数组 ⇒ 一条动作都不做；宿主没有置顶能力 ⇒ 一条 warning，绝不静默。
 */
async function restorePinSet(ctx: ImportContext, data: WorkspacesSection): Promise<ApplyResult[]> {
  const ids = data.pinnedSessionIds;
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const pin = ctx.target.workspace.pinSession;
  if (pin === undefined) {
    return [{ ok: false, warning: true, message: ctx.msg('host.workspacePinUnavailable') }];
  }
  const archived = new Set<string>();
  for (const id of data.archivedSessionIds ?? []) {
    if (typeof id === 'string' && id !== '') archived.add(sessionIdKey(id));
  }
  const want = ids.filter((id): id is string => typeof id === 'string' && id !== '' && !archived.has(sessionIdKey(id)));
  let pinned = 0;
  const failed: string[] = [];
  let firstReason = '';
  for (const id of [...want].reverse()) {
    try {
      await pin.call(ctx.target.workspace, id);
      pinned += 1;
    } catch (error) {
      failed.push(id);
      if (firstReason === '') firstReason = reasonOf(error);
    }
  }
  const results: ApplyResult[] = [];
  if (pinned > 0) {
    results.push({ ok: true, message: ctx.msg('adapter.workspacePinRestored', { count: String(pinned) }) });
  }
  if (failed.length > 0) {
    results.push({
      ok: false,
      warning: true,
      message: ctx.msg('adapter.workspacePinFailed', {
        ids: failed.slice(0, 5).join(', '),
        count: String(failed.length),
        msg: firstReason,
      }),
    });
  }
  return results;
}

/**
 * P2：把归档集恢复到目标机。
 *
 * 缺字段（老包）或空数组 ⇒ 一条动作都不做：绝不「对齐成空集」去反归档。
 * 宿主没有归档能力 ⇒ 一条 warning（不是静默跳过），因为用户勾了这个能力就该知道没生效。
 */
async function restoreArchiveSet(ctx: ImportContext, data: WorkspacesSection): Promise<ApplyResult[]> {
  const ids = data.archivedSessionIds;
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const archive = ctx.target.workspace.archiveSession;
  if (archive === undefined) {
    return [{ ok: false, warning: true, message: ctx.msg('host.workspaceArchiveUnavailable') }];
  }
  let archived = 0;
  const failed: string[] = [];
  let firstReason = '';
  for (const id of ids) {
    if (typeof id !== 'string' || id === '') continue;
    try {
      await archive.call(ctx.target.workspace, id);
      archived += 1;
    } catch (error) {
      failed.push(id);
      if (firstReason === '') firstReason = reasonOf(error);
    }
  }
  const results: ApplyResult[] = [];
  if (archived > 0) {
    results.push({ ok: true, message: ctx.msg('adapter.workspaceArchiveRestored', { count: String(archived) }) });
  }
  if (failed.length > 0) {
    results.push({
      ok: false,
      warning: true,
      message: ctx.msg('adapter.workspaceArchiveFailed', {
        ids: failed.slice(0, 5).join(', '),
        count: String(failed.length),
        msg: firstReason,
      }),
    });
  }
  return results;
}

