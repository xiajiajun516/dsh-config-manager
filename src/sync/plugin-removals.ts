/**
 * #132 / #145：同步「跟随远端删除插件」的**唯一判据**，以及 plugins 分区的按键三方合并。
 *
 * 为什么必须单独一个模块：
 *  1. 删除判定是纯逻辑（开关 × 祖先 × 远端 × 本机），散进引擎里既测不了也说不清；
 *  2. plugins 分区不能走通用 JSON 合并 —— `merge.ts` 的 `mergeJsonValues` 对数组一律「两侧都改
 *     且不逐字相等 → 冲突」，而本分区的日常形态恰恰是「A 机卸载了 X、B 机新装了 Y」，通用路径
 *     会把它报成整分区冲突，于是删除永远进不了自动应用（issue #132 的行为表 A→B 走不通）。
 *
 * issue #145 把两件事彻底解耦（本条是 #132 的语义修正）：
 *  - **合并恒参与**：开关不再决定钩子是否介入。以前关着开关 = 整个分区交回通用 JSON 合并，
 *    于是与卸载无关的改动（patch 行新增一行）也会因为「数组两侧都改」而整分区冲突；
 *  - **开关只管删除**：`deletePlugins` 只决定「远端删了、本机未改的条目要不要真的删」，关着就
 *    保留本机条目（包还在盘上，删了也只会下一轮复活）。
 *  - 外壳条目（patch 行 / 本地 tarball / patch 文件）同一口径：跟随三方合并，删除也受同一个开关。
 *
 * 删除判据（缺一不可，全部满足才删）：
 *  - 开关打开（`SyncSelection.deletePlugins`，缺省关）；
 *  - **祖先**里有它（A 机那轮同步见过的状态）——没有祖先就没有「谁删了它」的证据；
 *  - **远端**没有它（= 有人在另一台机器上卸载了）；
 *  - **本机装着**（卸载才有意义）；
 *  - 本机版本**仍等于祖先版本**（本地改过 = 用户在自己这台机器上动过它，绝不替用户做决定，
 *    报 `version-changed` 冲突交人裁决）；
 *  - 不是本插件自己、不是 bundlesOnly 条目（后者由 DSH 自身安装位置解析，`dsh plugin remove`
 *    对它无意义，见 `core/plugin-cli.ts` 的 `isBundlesOnlyEntry`）。
 *
 * 纯函数、零 I/O：引擎调用它拿计划，UI 调用它拿「将删除」清单。
 */
import type { LocalPluginTarball, PatchLine, PluginEntry, PluginsSection, PnpmPatchFile, SectionData, SectionId } from '../schema/types.ts';
import type { ExecutedItem, ImportIneffectiveItem, ImportPlan } from '../core/types.ts';
import type { MsgFunc } from '../core/msg-types.ts';
import { registerMessageCatalog } from '../core/engine-locale.ts';
import { planItemsNeedRestart } from '../core/analyzer-ineffective.ts';
import { PLUGIN_NPM_ITEM_PREFIX } from '../adapters/plugins.ts';
import type { MergeConflict } from './merge-types.ts';
import type { GranularMergeHooks, GranularMergeOutcome } from './workspace-merge.ts';
import { isBundlesOnlyEntry } from '../core/plugin-cli.ts';
import { mergeKeyedList } from './merge-keyed.ts';
import { patchIdentityContext, patchLineIdentity } from './patch-line-identity.ts';
import type { PatchIdentityContext } from './patch-line-identity.ts';
import { mergeJsonValues } from './text-merge.ts';

/** 一条「该卸载」的结论（version = 祖先/本机一致的版本，用于报告与回滚重装目标）。 */
export interface PluginRemoval {
  name: string;
  version: string;
  /** 祖先条目里的安装源（github:/git+/file:/link: 等）；重装目标要用它，否则装不回同一来源 */
  spec?: string;
}

/** 未删的原因：每一条都要能对用户解释（报告里逐项列出，绝不静默跳过）。 */
export type PluginRemovalKeptReason = 'still-in-remote' | 'self' | 'bundles-only' | 'not-installed' | 'switch-off';

/**
 * 一条「考察过但没删」的记录（issue #176：界面要能回答「为什么没删这个插件」）。
 *
 * 版本字段是**可选且只在能证明时出现**：
 *  - `ancestorVersion` = 祖先快照里该条目的版本；
 *  - `localVersion` = 本机已装版本（`not-installed` 时本机没有这个包，于是**没有**该字段 ——
 *    绝不拿远端版本或空串顶替）。
 * 两者相等时也照实带上（数据层不替展示层决定「要不要画箭头」，那是 `ui/plugin-kept-view.ts` 的事）；
 * 版本方向（`0.5.1 → 0.5.3`）只可能来自本机改过版本的情形，那些条目按判据落 `conflicts`，
 * 见 `PluginRemovalConflict`。
 */
export interface PluginRemovalKept {
  name: string;
  reason: PluginRemovalKeptReason;
  ancestorVersion?: string;
  localVersion?: string;
}

export interface PluginRemovalConflict {
  name: string;
  reason: 'version-changed';
  ancestorVersion: string;
  localVersion: string;
}

/**
 * 一条「尝试卸载但失败」的记录（issue #154）。
 *
 * 计划期（`planPluginRemovals`）**永远不产生**它 —— 没执行前「会不会失败」不可知。
 * 执行层拿到 `ok:false` 后回填进 `failedRemovals`，引擎再把它转成
 * `ImportIneffectiveItem`（`category:'plugin-remove'`、`sectionId:'plugins'`），
 * 于是「插件环境没恢复」成为可判定的结论，而不是埋在告警串里。
 */
export interface PluginRemovalFailure {
  name: string;
  /** 卸载失败的原因（宿主/CLI 的原始错误文本） */
  message?: string;
}

export interface PluginRemovalPlan {
  /** 该执行 `dsh plugin remove` 的插件（顺序 = 祖先顺序，便于报告比对） */
  removals: PluginRemoval[];
  /** 本机改过、远端删了 → 交人裁决（不删也不静默保留） */
  conflicts: PluginRemovalConflict[];
  /** 考察过但不删的条目及原因 */
  kept: PluginRemovalKept[];
  /**
   * 尝试卸载但失败的项（缺省/空 = 没有失败，或还没执行）。
   *
   * 与 `removals` 的关系：这些条目**仍在 `removals` 里**（计划没变，是执行没成功）——
   * 改计划会让「计划 = 预览」失真；失败是执行事实，故单独一条线记。
   * 成功卸载的项**不会**出现在这里（撤销记录逻辑只看 `removals`，逐字不变）。
   */
  failedRemovals?: PluginRemovalFailure[];
}

/**
 * 把执行层的卸载结果里**失败**的那些记进计划（成功项不记）。
 *
 * 为什么放在本模块而不是执行层：`sync/plugin-removal-apply.ts` 只负责跑命令并返回
 * `{ name, ok, message }`，它不需要知道「未生效项」长什么样；把「哪些算失败」的判据
 * 收在计划类型旁边，引擎与测试共用同一份语义，也就不会出现两处口径不一致。
 *
 * 追加语义：多次调用会累积（去重按 name，后到的 message 覆盖先到的同一条），
 * 不改 `removals` / `conflicts` / `kept`。
 */
export function recordPluginRemovalFailures(
  plan: PluginRemovalPlan,
  results: readonly { name: string; ok: boolean; message?: string }[],
): PluginRemovalPlan {
  const failed = results.filter((r) => !r.ok && typeof r.name === 'string' && r.name !== '');
  if (failed.length === 0) return plan;
  const merged = new Map<string, PluginRemovalFailure>();
  for (const f of plan.failedRemovals ?? []) merged.set(f.name, f);
  for (const f of failed) merged.set(f.name, { name: f.name, ...(f.message === undefined ? {} : { message: f.message }) });
  plan.failedRemovals = [...merged.values()];
  return plan;
}

/**
 * 判据只需要这几个字段：`PluginEntry` 与宿主的 `PluginInfo`（listInstalled 的返回值）都能直接传入，
 * 不必为了调用它先拼一个完整的分区条目。
 */
export interface PluginRemovalEntry {
  name: string;
  version: string;
  spec?: string;
  bundlesOnly?: boolean;
}

export interface PluginRemovalInput {
  /** 同步选择里的开关（缺省关）；关 = 一个都不删 */
  enabled: boolean;
  /** 共同祖先快照里的插件清单（undefined = 没有祖先副本） */
  ancestor: readonly PluginRemovalEntry[] | undefined;
  /** 远端快照里的插件清单（undefined = 远端没有该分区） */
  remote: readonly PluginRemovalEntry[] | undefined;
  /** 本机当前已装（plugins 分区导出的口径） */
  local: readonly PluginRemovalEntry[];
  /** 本插件自己的包名（永不删） */
  selfName: string | undefined;
}

function byName<T extends { name: string }>(list: readonly T[] | undefined): Map<string, T> {
  const map = new Map<string, T>();
  for (const p of list ?? []) {
    if (p !== null && typeof p === 'object' && typeof p.name === 'string' && p.name !== '') map.set(p.name, p);
  }
  return map;
}

/**
 * 一条 kept 记录（issue #176）：版本只在「这一侧确实有这个值」时带上。
 * 空串是 adapter 对「版本未知」的既有表示（见 `pluginEntriesOf`），不算证据，一律不带。
 */
function keptOf(
  ancestor: PluginRemovalEntry,
  reason: PluginRemovalKeptReason,
  local?: PluginRemovalEntry,
): PluginRemovalKept {
  const localVersion = local?.version;
  return {
    name: ancestor.name,
    reason,
    ...(typeof ancestor.version === 'string' && ancestor.version !== '' ? { ancestorVersion: ancestor.version } : {}),
    ...(typeof localVersion === 'string' && localVersion !== '' ? { localVersion } : {}),
  };
}

/** 判定「该不该删」。调用方只在 `applied` 含 plugins 时才真正执行。 */
export function planPluginRemovals(input: PluginRemovalInput): PluginRemovalPlan {
  const plan: PluginRemovalPlan = { removals: [], conflicts: [], kept: [] };
  if (input.ancestor === undefined) return plan; // 没有祖先：无删除语义（无法区分「对方删了」与「本机独有」）
  const remote = byName(input.remote);
  const local = byName(input.local);
  for (const a of input.ancestor) {
    const name = a.name;
    if (typeof name !== 'string' || name === '') continue;
    if (remote.has(name)) { plan.kept.push(keptOf(a, 'still-in-remote')); continue; }
    if (input.selfName !== undefined && name === input.selfName) { plan.kept.push(keptOf(a, 'self', local.get(name))); continue; }
    const l = local.get(name);
    if (isBundlesOnlyEntry(a) || (l !== undefined && isBundlesOnlyEntry(l))) {
      plan.kept.push(keptOf(a, 'bundles-only', l));
      continue;
    }
    if (l === undefined) { plan.kept.push(keptOf(a, 'not-installed')); continue; }
    if (!input.enabled) { plan.kept.push(keptOf(a, 'switch-off', l)); continue; }
    if (l.version !== a.version) {
      plan.conflicts.push({ name, reason: 'version-changed', ancestorVersion: a.version, localVersion: l.version });
      continue;
    }
    plan.removals.push({ name, version: a.version, ...(a.spec === undefined ? {} : { spec: a.spec }) });
  }
  return plan;
}

/* --------------------------------------------------------------- 分区级三方合并 */

/** 形状闸门：不认识就交回通用路径（畸形数据由通用路径拒绝，这里不另造一套判定）。 */
function asPlugins(data: SectionData | undefined): PluginsSection | undefined {
  if (data === null || typeof data !== 'object') return undefined;
  const obj = data as { version?: unknown; plugins?: unknown };
  if (obj.version !== 1 || !Array.isArray(obj.plugins)) return undefined;
  return data as PluginsSection;
}

/** 决定「同一个插件是否还是同一个东西」的身份字段（version + 来源 spec + bundlesOnly 形态）。 */
function entryKey(e: PluginEntry): string {
  return [e.version ?? '', e.spec ?? '', e.bundlesOnly === true ? '1' : '0'].join('\u0000');
}

/** patch 行的键分隔符：file 与 lineId 各自可能含任意字符，用 NUL 才不会撞键。 */
const PATCH_KEY_SEP = '\u0000';

/** patch 行的身份键 = file + lineId（同一文件里 lineId 才是行身份；issue #145）。 */
function patchLineKey(line: PatchLine): string {
  return [line.file ?? '', line.lineId ?? ''].join(PATCH_KEY_SEP);
}

/** 本地 tarball 的身份（同包名 = 同一条目；内容变了才算改过）。 */
function tarballIdentity(t: LocalPluginTarball): string {
  return JSON.stringify({ version: t.version ?? '', relativePath: t.relativePath ?? '', base64: t.base64 ?? '' });
}

/** patch 文件的身份（同相对路径 = 同一条目）。 */
function patchFileIdentity(f: PnpmPatchFile): string {
  return JSON.stringify({ relativePath: f.relativePath ?? '', base64: f.base64 ?? '' });
}

/**
 * plugins 分区的按键三方合并（`merge.ts` 的 `GRANULAR_MERGES.plugins`）。
 *
 * 逐条规则见 `merge-keyed.ts`；本函数只负责「四条有序集合各用什么键与身份」以及
 * `pnpmWorkspace` 原文的三方（两侧都改且不同 → overlap 交人工，与通用 JSON 合并同口径）。
 *
 * 形状不认识（`version !== 1` 或缺 plugins 数组）时返回 `undefined`：畸形数据交回通用路径的
 * 形状闸门，这里不另造第二套拒绝逻辑。
 */
export function mergePluginsSection(
  local: SectionData,
  remote: SectionData,
  ancestor: SectionData | undefined,
  hooks: GranularMergeHooks = {},
): GranularMergeOutcome | undefined {
  const l = asPlugins(local);
  const r = asPlugins(remote);
  if (l === undefined || r === undefined) return undefined;
  const a = ancestor === undefined ? undefined : asPlugins(ancestor);
  if (ancestor !== undefined && a === undefined) return undefined;

  // 开关只决定「远端删了要不要真删」，不再决定钩子是否介入（issue #145 解耦）。
  const followDelete = hooks.deletePlugins === true;
  const selfName = hooks.selfPluginName ?? '';

  const plugins = mergeKeyedList<PluginEntry>({
    local: l.plugins,
    remote: r.plugins,
    ancestor: a?.plugins,
    spec: {
      keyOf: (p) => (typeof p.name === 'string' ? p.name : ''),
      identityOf: (p) => entryKey(p),
      pathOf: (name) => `plugins.${name}`,
      followDelete,
      // 自身条目永不删、永不报冲突：删了等于把正在跑的宿主插件卸掉。
      keepLocal: (p) => selfName !== '' && p.name === selfName,
      // 版本/来源听远端（本机没改过它才走这条分支），启停是本机 UI 态 —— 恒留本机，
      // 否则远端升一次版本就把用户在本机关掉的插件改回启用（复审 P0-2）。
      compose: (local, remote) => ({ ...remote, enabled: local.enabled }),
    },
  });
  const patch = mergeKeyedList<PatchLine>({
    local: l.patch ?? [],
    remote: r.patch ?? [],
    ancestor: a?.patch,
    spec: {
      keyOf: patchLineKey,
      // 身份按三侧 redactedPaths 并集归一化：本机被剥空、远端明文的同一行算「没改过」（门②）。
      // 并集路径每键只解析一次（上下文），三侧各自比较时复用 —— 行多时不再逐次重解析。
      identityContextOf: (peers) => patchIdentityContext(peers),
      identityOf: (line, peers, context) => patchLineIdentity(line, peers, context as PatchIdentityContext | undefined),
      // 冲突路径带 lineId：同一文件里两行各自冲突时必须能分辨（复审 P2）。
      pathOf: (key) => {
        const [file = '', lineId = ''] = key.split(PATCH_KEY_SEP);
        return `patch.${file}#${lineId}`;
      },
      // 外壳列表**不跟随删除**：deletePlugins 的语义是「远端删了插件」，不是「远端删了 MCP 配置」
      // —— 跟着删会把本机还在用的 patch 行 / tarball 一起丢掉（复审 P1-1）。
      followDelete: false,
    },
  });
  const tarballs = mergeKeyedList<LocalPluginTarball>({
    local: l.localTarballs ?? [],
    remote: r.localTarballs ?? [],
    ancestor: a?.localTarballs,
    spec: {
      keyOf: (t) => (typeof t.packageName === 'string' ? t.packageName : ''),
      identityOf: (t) => tarballIdentity(t),
      pathOf: (key) => `localTarballs.${key}`,
      followDelete: false, // 同上：开关只管插件清单（复审 P1-1）
    },
  });
  const files = mergeKeyedList<PnpmPatchFile>({
    local: l.patchFiles ?? [],
    remote: r.patchFiles ?? [],
    ancestor: a?.patchFiles,
    spec: {
      keyOf: (f) => (typeof f.relativePath === 'string' ? f.relativePath : ''),
      identityOf: (f) => patchFileIdentity(f),
      pathOf: (key) => `patchFiles.${key}`,
      followDelete: false, // 同上：开关只管插件清单（复审 P1-1）
    },
  });

  // 形状不支持按键合并（同键重复 / 非对象条目 / 无身份键）：交回通用路径，
  // 绝不在这里「留一条丢一条」（复审 P1-2）。
  if (plugins.malformed || patch.malformed || tarballs.malformed || files.malformed) return undefined;

  const conflicts: MergeConflict[] = [
    ...plugins.conflicts,
    ...patch.conflicts,
    ...tarballs.conflicts,
    ...files.conflicts,
  ];
  let mergePoints = plugins.mergePoints + patch.mergePoints + tarballs.mergePoints + files.mergePoints;

  // pnpm-workspace 原文：标量/对象三方。两侧都改且不同 → overlap（不猜用哪一份）。
  // null 与「没有这个键」在语义上是同一件事（adapter 没有 patch 组时导出 null），
  // 但三方合并之后必须按**原始形态**写回：本机原本带这个键就继续写 null，不能抹成缺键（复审 P0-1）。
  const wsCarried = 'pnpmWorkspace' in l || 'pnpmWorkspace' in r;
  const wsLocal = l.pnpmWorkspace ?? null;
  const wsRemote = r.pnpmWorkspace ?? null;
  const wsAncestor = a?.pnpmWorkspace ?? null;
  const ws = mergeJsonValues(wsAncestor, wsLocal, wsRemote, 'pnpmWorkspace');
  const wsMerged = ws.ok ? (ws.merged as string | null | undefined) : undefined;
  if (!ws.ok) {
    for (const _ of ws.conflicts) {
      conflicts.push({
        path: 'pnpmWorkspace',
        kind: 'key',
        reason: 'overlap',
        autoMergeAttempted: true,
        local: wsLocal ?? null,
        remote: wsRemote ?? null,
        ancestor: wsAncestor ?? null,
      });
    }
  } else if (wsMerged !== wsLocal) {
    mergePoints += 1;
  }

  if (conflicts.length > 0) return { merged: l as SectionData, conflicts, mergePoints };

  // 以远端为底再盖本机：远端独有的未知/将来字段被采纳，而不是被本机形状悄悄吞掉（复审 P2）。
  const next: PluginsSection & Record<string, unknown> = { ...r, ...l };
  next.plugins = plugins.merged;
  next.patch = patch.merged;
  // 可选字段只在「本机或合并结果里确实有」时写回：不擅自在载荷里新增空字段。
  if (l.localTarballs !== undefined || tarballs.merged.length > 0) next.localTarballs = tarballs.merged;
  else delete next.localTarballs;
  if (l.patchFiles !== undefined || files.merged.length > 0) next.patchFiles = files.merged;
  else delete next.patchFiles;
  // 只有「两侧都没带这个键、合并也没产出值」才删键；否则原样写回（含 null）。
  // 把 null 抹成缺键会让合并结果与两侧都不等 ⇒ 每轮都判「已合并」，永不收敛（复审 P0-1）。
  if (wsMerged === undefined || (wsMerged === null && !wsCarried)) delete next.pnpmWorkspace;
  else next.pnpmWorkspace = wsMerged;
  return { merged: next as SectionData, conflicts: [], mergePoints };
}

/* ------------------------------------------- issue #154：应用报告里的「没落地 / 跳过」 */

/**
 * 一个计划项是否走 **npm 安装/升级通道**（issue #152 / D-6 的唯一判据，审计 AUD-D2-1）。
 *
 * `plugin:<pkg>` 是 `PluginsAdapter.applyItem` 自己用来分派到安装分支的既有形状
 * （`adapters/plugins.ts` 导出的 `PLUGIN_NPM_ITEM_PREFIX`），这里复用同一个常量、不另立第二套前缀判断。
 * 插件分区里还有两种**非 npm** 的 `Update`，绝不能连带摘掉（它们是配置写入）：
 * - `patch:<lineId>` → 写 `cordis.patch.yml` 的行（adapter 也按 `patch:` 前缀分派）；
 * - `plugins:pnpm-workspace` → 写 `pnpm-workspace.yaml`；
 * - `plugins:patch:<file>` → 写 profile 的 `patches/*.patch`（前缀带 s，天然不匹配）。
 * `bundlesOnly` 项虽然也是 `plugin:<pkg>`，但它是 `Create`（只声明 `dsh.profile.bundles`），
 * 不在 `Install` / `Update` 里 —— D-6 的硬边界由此同时成立。
 */
function isNpmInstallItem(item: ImportPlan['items'][number]): boolean {
  return item.id.startsWith(PLUGIN_NPM_ITEM_PREFIX) && (item.kind === 'Install' || item.kind === 'Update');
}

/**
 * 安装开关关闭时，把 **npm 安装/升级计划项**摘成 `Skip`（issue #152 / D-6）。
 *
 * 为什么在计划层摘、而不是在适配器里拦：`Skip` 是 `planItemWritesTarget()`（`core/backup.ts`）
 * 既有的「不写目标」口径 —— 执行侧据此**不调 `applyItem`**（于是 `plugins.install` 一次都不会
 * 被调），报告侧 `projectApplyReport()` 又把它记成 `ApplyReport.skipped`（用户选择，不是未生效，
 * 也不产生重启信号）。`needsRestart` 用 `planItemsNeedRestart` 按**摘完之后的 items** 重算 ——
 * 否则 `executeImportPlan` 会拿计划里的旧种子继续报「需要重启」（审计 AUD-R4-1）。
 * 判据因此只有一处，两条执行路径（merge / applyItems）各接一行。
 * 删除通道不归它管：那归 `deletePlugins`。
 */
export function gatePluginInstalls(plan: ImportPlan, installPlugins: boolean): ImportPlan {
  if (installPlugins) return plan;
  const items = plan.items.map((item) => (isNpmInstallItem(item) ? { ...item, kind: 'Skip' as const } : item));
  return { ...plan, items, needsRestart: planItemsNeedRestart(items) };
}

/**
 * 本轮是否**真的**装/升级成功了 npm 插件 —— 只有成功才该提示重启（审计 AUD-D2-3）。
 *
 * 用执行结果的 `ok` 而不是计划里的 `Install`：开关关闭（此时计划项已被摘成 `Skip`）、安装失败、
 * 版本不符的 warning 都不算。`plugin:` 前缀保证不会把 patch 行 / pnpm-workspace 的写入算进来。
 */
export function pluginInstallsLanded(items: ImportPlan['items'], executed: ExecutedItem[] | undefined): boolean {
  const npmIds = new Set(items.filter((item) => isNpmInstallItem(item)).map((item) => item.id));
  return (executed ?? []).some((entry) => entry.status === 'ok' && npmIds.has(entry.itemId));
}

/**
 * 报告里单个「引擎跳过项」（`ApplyReport.skipped` 的元素，issue #154 / D-7）。
 *
 * 与「未生效项」的区别：跳过不是失败、也不算「没落地」（例如安装开关关闭时的 npm 通道项、
 * 未采纳的冲突、无值凭据）。`skippedByUser=true`（用户点了「跳过当前插件」）不进报告
 * —— 那是用户的决定，不是引擎跳过的。
 */
export interface SkippedApplyItem {
  itemId: string;
  adapter: string;
  sectionId?: SectionId;
}

// issue #154：未生效项按类别分句（逐项原因照旧，这条只说清规模）。
// 第四档 `bundle-declare`（宿主自带层只声明、不进 npm 通道）来自 `src/adapters/plugins.ts` 的
// `BUNDLE_DECLARE_CATEGORY`：同值两处；该常量未随适配器导出，这里保留本地副本。
const BUNDLE_DECLARE_CATEGORY = 'bundle-declare';
const zh = {
  'sync.pluginEnvNotRestored': '插件环境未恢复：{installs} 个安装失败、{updates} 个更新失败、{removes} 个删除失败',
  'sync.pluginEnvNotRestoredOther': '、另有 {other} 个 bundle 声明未生效',
};
const en: Record<keyof typeof zh, string> = {
  'sync.pluginEnvNotRestored': 'The plugin environment was not restored: {installs} install failure(s), {updates} update failure(s), {removes} removal failure(s)',
  'sync.pluginEnvNotRestoredOther': ', plus {other} bundle declaration(s) not applied',
};
registerMessageCatalog({ id: 'sync-plugin-apply-report', zh, en });

export interface ApplyReportProjectionInput {
  /** Importer 的逐项执行结果（引擎跳过项从这里来） */
  executed?: readonly ExecutedItem[];
  /** 本轮计划项：`sectionId` 只从这里取（`PlanItem.adapter` 是真分区），绝不从 itemId 前缀猜 */
  items: readonly { id: string; adapter: SectionId }[];
  /** Importer 已经报的未生效项（原样保留，只在其后追加卸载失败项） */
  ineffective?: readonly ImportIneffectiveItem[];
  /** 本轮卸载计划（undefined = 没有计划 / 读不到三方输入） */
  removalPlan?: PluginRemovalPlan;
  /** 执行层的逐项卸载结果（只有 `ok:false` 的进 failedRemovals） */
  removalResults?: readonly { name: string; ok: boolean; message?: string }[];
  msg: MsgFunc;
}

/**
 * 把「未生效项」「引擎跳过项」「插件环境汇总句」算成一份报告字段（issue #154）。
 *
 * 为什么在这里而不在引擎里：口径（哪种类别、哪个真分区、什么算跳过）必须单点可测，
 * 而 `sync-engine.ts` 受体量棘轮约束 —— 仓库既定解法就是下沉到领域模块。
 */
export function projectApplyReport(input: ApplyReportProjectionInput): {
  ineffective: ImportIneffectiveItem[];
  skipped: SkippedApplyItem[];
  warnings: string[];
} {
  const failures = input.removalPlan === undefined
    ? []
    : recordPluginRemovalFailures(input.removalPlan, input.removalResults ?? []).failedRemovals ?? [];
  const ineffective: ImportIneffectiveItem[] = [
    ...(input.ineffective ?? []),
    // itemId 用 `plugin-remove:<name>`（安装项是 `plugin:<name>`）：同一个包可能既有安装失败、
    // 又有卸载失败，id 撞车会让「逐项可定位」失效；真分区由 sectionId 给出。
    ...failures.map((f): ImportIneffectiveItem => ({
      itemId: `plugin-remove:${f.name}`,
      adapter: 'plugin',
      ...(f.message === undefined ? {} : { message: f.message }),
      category: 'plugin-remove',
      sectionId: 'plugins',
    })),
  ];
  const skipped: SkippedApplyItem[] = [];
  const sectionOf = new Map(input.items.map((i) => [i.id, i.adapter] as const));
  for (const e of input.executed ?? []) {
    if (e.status !== 'skipped' || e.skippedByUser === true) continue;
    const sectionId = sectionOf.get(e.itemId);
    skipped.push({
      itemId: e.itemId,
      // 展示分类沿用既有 ineffective 口径（itemId 前缀）；真分区由 sectionId 单独给出
      adapter: e.itemId.split(':')[0] ?? e.itemId,
      ...(sectionId === undefined ? {} : { sectionId }),
    });
  }
  const count = (category: string): number => ineffective.filter((i) => i.category === category).length;
  const installs = count('plugin-install');
  const updates = count('plugin-update');
  const removes = count('plugin-remove');
  // 第四档只在真出现时**追加**一句：为 0 时整句不出现（不写「0 个 bundle 声明」这种噪声）。
  const others = count(BUNDLE_DECLARE_CATEGORY);
  const pluginFailures = installs + updates + removes;
  return {
    ineffective,
    skipped,
    // 触发条件仍是「插件通道确实有失败」（纯声明失败不凑「0 个安装失败」，逐项 warning 已说明原因）；
    // 一旦有，第四档按实际条数补在后面，于是句子里的数字与 `ineffective` 长度对得上。
    warnings: pluginFailures === 0
      ? []
      : [input.msg('sync.pluginEnvNotRestored', { installs, updates, removes })
        + (others === 0 ? '' : input.msg('sync.pluginEnvNotRestoredOther', { other: others }))],
  };
}
