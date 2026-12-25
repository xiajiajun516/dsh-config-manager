/**
 * m-sync-selection：远程同步分区选择持久化（sync-selection.json）。
 *
 * 与 sync-config.json / sync-autosync.json 并列独立文件：语义清楚、schema 演进独立。
 * schemaVersion:2 —— 按同步通道拆分（git / webdav 各自独立的模式与分区勾选）：
 * ```
 * { "schemaVersion": 2,
 *   "channels": {
 *     "git":    { mode: 'default'|'advanced', sections: SectionId[], sessionsLimit, encrypt, includeSecrets },
 *     "webdav": { ... } } }
 * ```
 * - mode='default'（快速导出）：推送/自动同步使用全部 portable 推荐分区（sections 可空）；
 * - mode='advanced'（自定义导出）：推送/自动同步只处理勾选的 sections（非 portable 由
 *   SyncEngine portableAdapters 过滤兜底；空 sections 回退全量，避免自动同步卡死）。
 * v1（顶层单通道）→ 读取时归一为 v2 的 git 通道（webdav 回退缺省）。
 *
 * 原子写（临时文件 + rename），损坏/不支持 schema 回退缺省（mode='default', sections=[]）。
 * 持久化原因：自动同步调度器运行于 Host 进程（浏览器关闭也在跑），必须从磁盘读
 * 用户选择，而不是依赖浏览器 localStorage。
 */
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { SectionId } from '../schema/types.ts';
import { AUTO_SYNC_OPT_IN_SECTION_IDS, OPT_IN_SYNC_SECTION_IDS } from '../schema/section-registry.ts';
import { channelMap } from './sync-config.ts';
import type { SyncTransportType } from './sync-config.ts';
import { parseJsonSafe, stringifyJsonSafe } from '../utils/json.ts';
import { atomicWriteFile } from '../utils/atomic-write.ts';

export const SYNC_SELECTION_FILE = 'sync-selection.json';
export const SYNC_SELECTION_SCHEMA_VERSION = 2;

/** 远程同步分区选择模式：default = 快速导出（全量推荐分区）；advanced = 自定义勾选。 */
export type SyncSelectionMode = 'default' | 'advanced';

/** 远程同步分区选择（持久化面；单通道）。 */
export interface SyncSelection {
  schemaVersion: number;
  mode: SyncSelectionMode;
  /** 高级模式勾选分区；default 模式可为空数组 */
  sections: SectionId[];
  /**
   * sessions（历史会话）分区同步的「最新 N 个会话」上限。
   * 仅在 sections 里显式勾选 sessions 时生效；缺省 5（见 DEFAULT_SYNC_SESSIONS_LIMIT）。
   * 0 = 勾了但不带任何会话；负数非法（读盘时按缺省处理）。
   */
  sessionsLimit: number;
  /**
   * 显式勾选的会话单元 id（形如 sessions:<projectKey>/<sessionId>；空数组 = 用
   * sessionsLimit 的「最新 N 个」）。
   *
   * 为什么必须有它：sessionsLimit 只能说「最新几条」，用户无法点名要哪几次对话，也无法
   * 把某次敏感对话排除在外（同步页补齐导出页早已有的逐会话勾选）。**非空时优先于
   * sessionsLimit** —— 见 SyncPushOptions.sessions.include 的语义说明。
   */
  sessionsInclude: string[];
  /**
   * 插件数据分区（pluginData）同步的**区域白名单**，键形 `pluginData:<relPath>`（与备份的
   * `includeItems.pluginData` 同一形状、**两份独立副本**）。
   *
   * 三态语义（都必须是可区分的，别用 `?? []` 抹平）：
   *  - `undefined` = 尚未播种 —— 首次启用时由 `seedPluginDataIncludeFromBackup()` 从备份的
   *    `includeItems.pluginData` **复制一次**；
   *  - `[]` = 用户显式清空 —— 此后改备份**不再**影响同步侧（否则用户清空后每次同步都被备份复活）；
   *  - 非空 = 只带这些区域。
   *
   * 为什么必须存自己一份（而不直接读备份配置）：备份是「这台机器的整包快照」，同步是「跨机配置」，
   * 两者的收窄意图会各自演进（用户可能想备份 8 个区域、只同步 2 个）。共用一个数组等于让改备份
   * 悄悄改同步面。
   *
   * 与 `sessionsInclude` 的差别：那个由用户逐次同步时点名，本字段是**长期勾选面**，由同步设置页维护。
   */
  pluginDataInclude?: string[];
  /**
   * 插件资产分区（pluginAssets）同步的区域白名单，键形 `pluginAssets:<relPath>`（与备份的
   * `includeItems.pluginAssets` 同形、独立副本；三态语义与 `pluginDataInclude` 完全一致）。
   */
  pluginAssetsInclude?: string[];
  /**
   * 自定义数据分区（customData）同步的区域白名单，键形 `customData:<区域身份>`（三态语义与
   * `pluginDataInclude` 相同：undefined = 尚未播种、[] = 用户显式清空、非空 = 仅带这些区域）。
   * absolute（主目录外）区域必须显式出现在这里才参与同步；仅勾选分区不会自动带入。
   */
  customDataInclude?: string[];
  /** 手动推送默认加密快照（开关持久化；密码本体存 DSH credentials，见 sync/selection 路由） */
  encrypt: boolean;
  /** 手动推送默认导出真实凭据值（安全：必须同时 encrypt；自动同步恒 false） */
  includeSecrets: boolean;
  /**
   * 恢复时安装/升级插件（issue #152；缺省 **true** = 既有行为逐字不变）。
   *
   * 开 = 恢复（合并落地 / apply-items）按导入计划尽力 `dsh plugin install / update`，这就是
   * 改造前的行为；关 = 恢复只写配置、不碰插件环境（本机插件保持现状，由用户自己装）。
   *
   * **方向与 deletePlugins 刻意相反**（D-5）：这条是「既有行为的延续」，缺字段的旧文件必须读成
   * 开；那条是「破坏性动作」，缺字段的旧文件必须读成关。两条各自解析，绝不共用 `?? true/false`
   * 一类助手 —— 共用一个方向助手等于把其中一条的语义钉错。
   */
  installPlugins: boolean;
  /**
   * 跟随远端删除插件（issue #132；缺省 **false** = 既有行为逐字不变）。
   *
   * 打开后：祖先快照里有、远端快照里没有、且本机未改过的插件，手动合并与自动同步都会执行
   * `dsh plugin remove`（开关本身就是用户的显式授权，见 docs/known-issues/known-gaps.md G-20）。
   * 关闭时一律不删（候选降级为 `switch-off`，报告里逐项写明原因）。
   */
  deletePlugins: boolean;
}

/** 全通道选择视图（v2 文件直接读取；status 路由一次返回两个通道的选择）。 */
export type SyncSelectionByChannel = Record<SyncTransportType, SyncSelection>;

/**
 * 显式勾选才允许进入同步通道的「可选分区」。
 *
 * **单一事实源 = 分区注册表**（\`SectionMeta.syncOptIn !== 'off'\`）。本文件此前手写
 * \`['sessions']\`，与 \`section-registry.ts\` 的同名字段是**两份字面量、零护栏**
 * （改一处漏一处不会报错）—— issue #78 收敛为派生视图，并在测试里钉住。
 *
 * 当前 = mcp（'auto'，命令 / 路径可能机器相关）
 *      + workspaces（'manual'，路径与机器绑定，但会话要显示在工作区里就必须随行）
 *      + sessions（'manual'，内容敏感 + 设备相关）。
 * 凭据 / 密钥分区不在此列（结构性拒绝，永不进同步）。
 */
export const OPT_IN_SYNC_SECTIONS: readonly SectionId[] = OPT_IN_SYNC_SECTION_IDS;

/**
 * 「可选分区」里**允许参与自动同步**的子集（当前 = mcp）。
 *
 * 手动与自动的差别只在这里：sessions 是内容隐私 / 设备相关、workspaces 与本机路径绑定，
 * 两者自动同步绝不带（「会话绝不悄悄下行」从注释变成可测断言）；mcp 只是命令 / 路径可能与
 * 目标机不同，用户显式勾选后手动与自动都带。
 */
export const AUTO_SYNC_OPT_IN_SECTIONS: readonly SectionId[] = AUTO_SYNC_OPT_IN_SECTION_IDS;

/** sessions 分区默认同步「最新 N 个会话」（用户可在弹窗里改；0 = 不带）。 */
export const DEFAULT_SYNC_SESSIONS_LIMIT = 5;

/**
 * 插件数据区域的单元 id 前缀（`pluginData:<relPath>`）。
 *
 * 与备份 `includeItems.pluginData` 的键形**同一口径**（复用 `unitIdOf()` 的产物），
 * 绝不另起一套命名 —— 两套键形意味着「备份里勾的」与「同步里勾的」永远对不上。
 */
export const PLUGIN_DATA_UNIT_PREFIX = 'pluginData:';
export const PLUGIN_ASSETS_UNIT_PREFIX = 'pluginAssets:';
export const CUSTOM_DATA_UNIT_PREFIX = 'customData:';

/** sessionsLimit 归一化：非整数 / 缺失 / 负数 → 默认值；超大 → 上限钳制。 */
export function normalizeSessionsLimit(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return DEFAULT_SYNC_SESSIONS_LIMIT;
  return Math.min(value, 10000);
}

/** 缺省配置（首次无文件 / 损坏 / 不支持 schema 时回退） */
export function defaultSyncSelection(): SyncSelection {
  return {
    schemaVersion: SYNC_SELECTION_SCHEMA_VERSION,
    mode: 'default',
    sections: [],
    sessionsLimit: DEFAULT_SYNC_SESSIONS_LIMIT,
    sessionsInclude: [],
    encrypt: false,
    includeSecrets: false,
    // 缺省开 = 维持现状（改造前恢复就尽力装/升级插件）；见 SyncSelection.installPlugins
    installPlugins: true,
    deletePlugins: false,
  };
}

/**
 * sessionsInclude 归一化：非数组 → []；元素必须是非空字符串；按首次出现去重保序；
 * 上限 5000 条（防止被篡改的持久化文件把 UI/请求体撑爆）。
 *
 * 只做形状归一化，不校验单元是否真实存在 —— 清单是执行期的输入，勾选是计划期的意图，
 * 会话可能在两次同步之间被本机删掉（此时 adapter 的 includeItems 白名单自然匹配不到它，
 * 结果是「少带一次对话」而不是报错）。
 */
export function normalizeSessionsInclude(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string' || item === '') continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= 5000) break;
  }
  return out;
}

/**
 * pluginData 区域白名单归一化：只留形如 `pluginData:<relPath>` 的字符串；
 * 裸 `relPath` 一律**丢弃**（绝不在读盘路径上替用户猜前缀 —— 猜错就是同步了别的区域）；
 * 按首次出现去重保序；上限 5000 条（同 `normalizeSessionsInclude` 的防篡改理由）。
 *
 * 只做形状归一化，不校验区域是否真实存在：区域可能在两次同步之间被插件卸载掉，
 * 此时 adapter 的白名单自然匹配不到它（结果 = 少带一次，而不是整轮报错）。
 */
export function normalizePluginDataInclude(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    if (!item.startsWith(PLUGIN_DATA_UNIT_PREFIX)) continue;
    if (item.length === PLUGIN_DATA_UNIT_PREFIX.length) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= 5000) break;
  }
  return out;
}

/**
 * 首次启用时把备份的 `includeItems.pluginData` **复制一次**进同步选择。
 *
 * 只播种 `pluginDataInclude === undefined`（= 从没播种过）的通道；已经有值（含 `[]`）一律原样返回。
 * 这就是「同步存自己一份」的落地口径：复制发生在首次，之后两边各自演进、互不影响。
 */
export function seedPluginDataIncludeFromBackup(
  sel: SyncSelection,
  backupItems: readonly string[] | undefined,
): SyncSelection {
  if (sel.pluginDataInclude !== undefined) return sel;
  return { ...sel, pluginDataInclude: normalizePluginDataInclude(backupItems ?? []) };
}

/** pluginAssets 区域白名单归一化：只留 `pluginAssets:<relPath>` 键形，去重保序，上限 5000。 */
export function normalizePluginAssetsInclude(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    if (!item.startsWith(PLUGIN_ASSETS_UNIT_PREFIX)) continue;
    if (item.length === PLUGIN_ASSETS_UNIT_PREFIX.length) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= 5000) break;
  }
  return out;
}

/** customData 区域白名单归一化：只留 `customData:<区域身份>`，去重保序，上限 5000。 */
export function normalizeCustomDataInclude(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    if (!item.startsWith(CUSTOM_DATA_UNIT_PREFIX)) continue;
    if (item.length === CUSTOM_DATA_UNIT_PREFIX.length) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= 5000) break;
  }
  return out;
}

/** 首次启用 customData 时从定时备份的 `includeItems.customData` 复制一次。 */
export function seedCustomDataIncludeFromBackup(
  sel: SyncSelection,
  backupItems: readonly string[] | undefined,
): SyncSelection {
  if (sel.customDataInclude !== undefined) return sel;
  return { ...sel, customDataInclude: normalizeCustomDataInclude(backupItems ?? []) };
}

/** 首次启用 pluginAssets 时从定时备份的 `includeItems.pluginAssets` 复制一次。 */
export function seedPluginAssetsIncludeFromBackup(
  sel: SyncSelection,
  backupItems: readonly string[] | undefined,
): SyncSelection {
  if (sel.pluginAssetsInclude !== undefined) return sel;
  return { ...sel, pluginAssetsInclude: normalizePluginAssetsInclude(backupItems ?? []) };
}

/**
 * 生效的同步分区范围：
 * - mode='advanced' 且 sections 非空 → sections（自定义导出）；
 * - 其余（default / advanced 但未勾选）→ undefined（= 全部 portable 推荐分区）。
 */
export function effectiveSections(sel: SyncSelection): SectionId[] | undefined {
  if (sel.mode === 'advanced' && sel.sections.length > 0) return [...sel.sections];
  return undefined;
}

/** 从单通道对象解析（v1 顶层或 v2 channels 命名空间共用；非法字段回退缺省）。 */
function parseChannelSelection(obj: Record<string, unknown>): SyncSelection {
  const sel = defaultSyncSelection();
  if (obj['mode'] === 'advanced' || obj['mode'] === 'default') sel.mode = obj['mode'];
  if (Array.isArray(obj['sections'])) {
    sel.sections = obj['sections'].filter(
      (s): s is SectionId => typeof s === 'string' && s !== '',
    );
  }
  sel.sessionsLimit = normalizeSessionsLimit(obj['sessionsLimit']);
  sel.sessionsInclude = normalizeSessionsInclude(obj['sessionsInclude']);
  // pluginDataInclude 必须区分「键缺失」(= 从未播种) 与「空数组」(= 用户显式清空)：
  // 只在键真的是数组时才落值，缺键保持 undefined（否则「首启从备份复制一次」永远不会发生）。
  if (Array.isArray(obj['pluginDataInclude'])) {
    sel.pluginDataInclude = normalizePluginDataInclude(obj['pluginDataInclude']);
  }
  if (Array.isArray(obj['pluginAssetsInclude'])) {
    sel.pluginAssetsInclude = normalizePluginAssetsInclude(obj['pluginAssetsInclude']);
  }
  if (Array.isArray(obj['customDataInclude'])) {
    sel.customDataInclude = normalizeCustomDataInclude(obj['customDataInclude']);
  }
  if (typeof obj['encrypt'] === 'boolean') sel.encrypt = obj['encrypt'];
  if (typeof obj['includeSecrets'] === 'boolean') sel.includeSecrets = obj['includeSecrets'];
  // issue #152：缺字段 = 旧文件 = **开**（维持现状：改造前恢复就是尽力装/升级插件，
  // 旧文件的用户期待「和以前一样」，不该因为本版本新增了开关就静默不装插件）。
  // 与下面的 deletePlugins 方向刻意相反、各写一条 —— 无人共用的 `?? true/false` 助手会把其中一条钉错。
  // 非 boolean 视为「未设置」而非用户意图：落上面的缺省（开），文件层不猜开/关（严格类型判定在路由层，见 docs/evidence/sync-channel.md）。
  if (typeof obj['installPlugins'] === 'boolean') sel.installPlugins = obj['installPlugins'];
  // issue #132：缺字段 = 旧文件 = 关（绝不把「没这个字段」解释成「用户同意删插件」）
  if (typeof obj['deletePlugins'] === 'boolean') sel.deletePlugins = obj['deletePlugins'];
  // 安全兜底：持久化数据被篡改导致 includeSecrets 但未 encrypt → 强制关掉导出密钥
  if (sel.includeSecrets && !sel.encrypt) sel.includeSecrets = false;
  return sel;
}

/** 解析持久化文本（v1/v2、损坏、不支持 schema 全在这里归一）；同步/异步两条读取路径共用这一份。 */
function parseSelectionFile(raw: string): SyncSelectionByChannel {
  let parsed: unknown;
  try {
    parsed = parseJsonSafe(raw);
  } catch {
    return channelMap(() => defaultSyncSelection());
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return channelMap(() => defaultSyncSelection());
  }
  const obj = parsed as Record<string, unknown>;
  // schemaVersion：缺省视为 v1；非缺省但 != 2 → 回退缺省
  const ver = typeof obj['schemaVersion'] === 'number' ? obj['schemaVersion'] : 1;
  if (ver !== 1 && ver !== SYNC_SELECTION_SCHEMA_VERSION) {
    return channelMap(() => defaultSyncSelection());
  }
  if (ver === 1) {
    // v1 迁移：顶层字段 → git 通道（webdav 缺省；首次按 v2 写回时持久化）
    return channelMap((ch) => (ch === 'git' ? parseChannelSelection(obj) : defaultSyncSelection()));
  }
  const channels = obj['channels'];
  const ch = channels !== null && typeof channels === 'object' && !Array.isArray(channels)
    ? channels as Record<string, unknown>
    : {};
  return channelMap((channel) => {
    const ns = ch[channel];
    return ns !== null && typeof ns === 'object' && !Array.isArray(ns)
      ? parseChannelSelection(ns as Record<string, unknown>)
      : defaultSyncSelection();
  });
}

/** 读取全部通道的分区选择配置；文件不存在 / 损坏 / 不支持 schema → 缺省值（不抛错）。 */
export async function readAllSyncSelections(dir: string): Promise<SyncSelectionByChannel> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(dir, SYNC_SELECTION_FILE), 'utf8');
  } catch {
    return channelMap(() => defaultSyncSelection());
  }
  return parseSelectionFile(raw);
}

/**
 * 同步读取全部通道的分区选择（apply 期「同步种入缓存」用，2026-11「C6」）。
 *
 * 为什么必须是同步：`apply()` 是同步的，而缓存消费者（调度器首轮 / 手动 push 路由 /
 * model tool）都**同步**读缓存。异步种入会留下一个窗口：窗口内 `selectionCache[ch]` 是
 * undefined ⇒ 引擎兜底 `defaultSyncSelection()` ⇒ `effectiveSections` 返回 undefined
 * （全部 portable），用户 advanced 勾的收窄在那一轮被吞掉（探针
 * `.tmp/probe-c6-race.ts` 复现：同一 tick 读到 undefined，20ms 后才变 `["settings"]`）。
 * 解析与 `readAllSyncSelections` 完全同一份（`parseSelectionFile`），不是第二套口径。
 */
export function readAllSyncSelectionsSync(dir: string): SyncSelectionByChannel {
  let raw: string;
  try {
    raw = readFileSync(path.join(dir, SYNC_SELECTION_FILE), 'utf8');
  } catch {
    return channelMap(() => defaultSyncSelection());
  }
  return parseSelectionFile(raw);
}

/** 读取指定通道的分区选择配置；文件不存在 / 损坏 / 不支持 schema → 缺省值（不抛错）。 */
export async function readSyncSelection(dir: string, channel: SyncTransportType): Promise<SyncSelection> {
  const all = await readAllSyncSelections(dir);
  return all[channel];
}

/** 写入指定通道的分区选择配置（原子写：临时文件 + rename；保留另一通道；自动创建目录）。 */
export async function writeSyncSelection(dir: string, channel: SyncTransportType, sel: SyncSelection): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  const existing = await readAllSyncSelections(dir);
  const channels = channelMap((ch) => (ch === channel ? sel : existing[ch]));
  const payload: Record<string, unknown> = {
    schemaVersion: SYNC_SELECTION_SCHEMA_VERSION,
    channels: channelMap((ch) => ({
      mode: channels[ch].mode,
      sections: channels[ch].sections,
      sessionsLimit: channels[ch].sessionsLimit,
      // P0-3：显式点名的会话单元（空数组 = 「最新 N 个」模式）—— 落盘白名单必须含它，
      // 否则写回时被静默丢掉（读回永远是空 = 用户点名白点了）
      sessionsInclude: channels[ch].sessionsInclude,
      // pluginData 区域白名单：缺省（undefined = 尚未播种）**不写**键 —— 写成 [] 会把
      // 「从没播种过」变成「用户清空过」，首启的复制从此永不发生。
      ...(channels[ch].pluginDataInclude === undefined
        ? {}
        : { pluginDataInclude: channels[ch].pluginDataInclude }),
      ...(channels[ch].pluginAssetsInclude === undefined
        ? {}
        : { pluginAssetsInclude: channels[ch].pluginAssetsInclude }),
      ...(channels[ch].customDataInclude === undefined
        ? {}
        : { customDataInclude: channels[ch].customDataInclude }),
      encrypt: channels[ch].encrypt,
      includeSecrets: channels[ch].includeSecrets,
      // issue #132：落盘白名单漏写 = 用户勾了开关、重启后静默变回关（P0-3 的同一类错）
      deletePlugins: channels[ch].deletePlugins,
      // issue #152：同一类错，但这条的丢字段后果更隐蔽 —— 关掉插件的用户会静默恢复成「装插件」
      installPlugins: channels[ch].installPlugins,
    })),
  };
  const target = path.join(dir, SYNC_SELECTION_FILE);
  const data = stringifyJsonSafe(payload, { space: 2 });
  await atomicWriteFile(target, data, { mode: 0o600 });
}
