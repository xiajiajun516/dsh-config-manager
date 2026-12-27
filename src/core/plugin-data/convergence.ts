import type { PluginDataArea, PluginDataRoot, PluginDataSource } from './types.ts';
import { BUILTIN_PLUGIN_DATA_SOURCES, sectionOfRole } from './builtin-sources.ts';
import { dshHomeRelOfOsHomeRel, isRelWithin, normalizeHomeRel, normalizeStoredAbsolute } from './paths.ts';

export interface NonParentOverlapConflict {
  readonly sourceId: string;
  readonly pkg: string;
  readonly area: PluginDataArea;
  readonly otherSourceId: string;
  readonly otherPath: string;
  readonly reason: 'same-path' | 'unlinked-nesting' | 'realpath-overlap' | 'realpath-unverifiable';
}

export function detectNonParentOverlaps(
  sources: readonly PluginDataSource[],
  resolveRealPath?: (area: PluginDataArea) => { ok: true; real: string | null } | { ok: false; reason: string },
): {
  readonly conflicts: readonly NonParentOverlapConflict[];
  readonly conflictAreas: ReadonlySet<PluginDataArea>;
} {
  interface Item {
    readonly source: PluginDataSource;
    readonly pkg: string;
    readonly area: PluginDataArea;
    readonly normKey: string;
    readonly realKey?: string;
  }

  const indexByArea = new Map<PluginDataArea, number>();
  for (const source of sources) {
    for (let i = 0; i < source.areas.length; i += 1) {
      indexByArea.set(source.areas[i]!, i);
    }
  }

  const isLegitParentChild = (a: Item, b: Item): boolean => {
    if (a.source.id !== b.source.id) return false;
    if (!a.source.id.startsWith('declared:')) {
      // 内置 / 预留来源：同源同根严格嵌套（如 ds-bot、reserved）属既有合法父子
      return a.area.root === b.area.root
        && (a.area.relPath.startsWith(b.area.relPath + '/') || b.area.relPath.startsWith(a.area.relPath + '/'));
    }
    const aIdx = indexByArea.get(a.area);
    const bIdx = indexByArea.get(b.area);
    if (aIdx === undefined || bIdx === undefined) return false;
    const isDescendant = (childIdx: number, ancIdx: number): boolean => {
      let curIdx: number | undefined = a.source.areas[childIdx]?.parentIndex;
      const seen = new Set<number>([childIdx]);
      while (curIdx !== undefined) {
        if (curIdx === ancIdx) return true;
        if (seen.has(curIdx)) return false;
        seen.add(curIdx);
        curIdx = a.source.areas[curIdx]?.parentIndex;
      }
      return false;
    };
    return isDescendant(aIdx, bIdx) || isDescendant(bIdx, aIdx);
  };

  const items: Item[] = [];
  const conflicts: NonParentOverlapConflict[] = [];
  const conflictAreas = new Set<PluginDataArea>();
  const caseFold = process.platform === 'win32';
  const fold = (p: string): string => (caseFold ? p.toLowerCase() : p);

  for (const source of sources) {
    const pkg = source.packages[0] ?? source.id;
    for (const area of source.areas) {
      let realKey: string | undefined;
      if (resolveRealPath !== undefined) {
        const res = resolveRealPath(area);
        if (!res.ok) {
          conflictAreas.add(area);
          conflicts.push({
            sourceId: source.id,
            pkg,
            area,
            otherSourceId: source.id,
            otherPath: area.relPath,
            reason: 'realpath-unverifiable',
          });
          continue;
        }
        if (res.real !== null) realKey = fold(res.real.replace(/\\/g, '/').replace(/\/+$/, ''));
      }
      items.push({
        source,
        pkg,
        area,
        normKey: fold(area.relPath),
        ...(realKey !== undefined ? { realKey } : {}),
      });
    }
  }

  items.sort((a, b) => {
    if (a.source.id !== b.source.id) return a.source.id < b.source.id ? -1 : 1;
    if (a.area.root !== b.area.root) return a.area.root < b.area.root ? -1 : 1;
    if (a.normKey !== b.normKey) return a.normKey < b.normKey ? -1 : 1;
    return 0;
  });

  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i]!;
      const b = items[j]!;
      if (isLegitParentChild(a, b)) continue;

      let reason: NonParentOverlapConflict['reason'] | null = null;
      if (a.area.root === b.area.root) {
        if (a.normKey === b.normKey) {
          reason = 'same-path';
        } else if (a.normKey.startsWith(b.normKey + '/') || b.normKey.startsWith(a.normKey + '/')) {
          reason = 'unlinked-nesting';
        }
      }
      if (reason === null && a.realKey !== undefined && b.realKey !== undefined) {
        if (
          a.realKey === b.realKey
          || a.realKey.startsWith(b.realKey + '/')
          || b.realKey.startsWith(a.realKey + '/')
        ) {
          reason = 'realpath-overlap';
        }
      }
      if (reason !== null) {
        if (!conflictAreas.has(a.area)) {
          conflictAreas.add(a.area);
          conflicts.push({
            sourceId: a.source.id,
            pkg: a.pkg,
            area: a.area,
            otherSourceId: b.source.id,
            otherPath: b.area.relPath,
            reason,
          });
        }
        if (!conflictAreas.has(b.area)) {
          conflictAreas.add(b.area);
          conflicts.push({
            sourceId: b.source.id,
            pkg: b.pkg,
            area: b.area,
            otherSourceId: a.source.id,
            otherPath: a.area.relPath,
            reason,
          });
        }
      }
    }
  }

  return { conflicts, conflictAreas };
}

/**
 * dshHome 相对 OS home 的前缀（规划术语：`dshHomePrefixInOsHome`）。
 *
 * 只认同一个目录边界：`C:/Users/x` 与 `C:/Users/x/.dsh` → `.dsh`；`C:/Users/x2/.dsh` → null。
 * dshHome 不在 OS home 内、或任一参数缺失 → null（调用方据此判定「不是 A 声明场景」）。
 * 两者相等（dshHome === osHome）→ 空串（合法前缀：声明路径就是 dshHome 相对路径）。
 * Windows 形态路径按大小写不敏感比较（NTFS），返回的后缀保留 dshHomeDir 的原始大小写。
 */

export interface PluginDataShadow {
  readonly pkg: string;
  readonly path: string;
  readonly root: PluginDataRoot;
  readonly shadowedBy: {
    readonly sourceId: string;
    readonly root: PluginDataRoot;
    readonly relPath: string;
  };
}

/** 重叠消解结果：保留下来的声明来源 / 整条被挡掉的来源 / 逐区域命中明细 */
export interface PluginDataOverlapResult {
  readonly kept: PluginDataSource[];
  readonly dropped: PluginDataSource[];
  readonly shadowed: PluginDataShadow[];
}

interface BuiltinCoverEntry {
  readonly sourceId: string;
  readonly root: PluginDataRoot;
  readonly relPath: string;
}

/** 内置区域的覆盖集：按 root 分组，只收「可收集」角色（cache 不产生覆盖） */
function builtinCoverage(builtin: readonly PluginDataSource[]): {
  osHome: BuiltinCoverEntry[];
  dshHome: BuiltinCoverEntry[];
  absolute: BuiltinCoverEntry[];
} {
  const cover = {
    osHome: [] as BuiltinCoverEntry[],
    dshHome: [] as BuiltinCoverEntry[],
    absolute: [] as BuiltinCoverEntry[],
  };
  for (const source of builtin) {
    for (const area of source.areas) {
      // 内置 cache 是「知道但不带」，不得挡住用户对同一路径的声明（计划 D2a）。
      if (sectionOfRole(area.role) === null) continue;
      if (area.root === 'absolute') {
        cover.absolute.push({ sourceId: source.id, root: 'absolute', relPath: area.relPath });
        continue;
      }
      const rel = normalizeHomeRel(area.relPath);
      if (rel === null) continue;
      const entry: BuiltinCoverEntry = { sourceId: source.id, root: area.root, relPath: rel };
      if (area.root === 'dshHome') cover.dshHome.push(entry);
      else cover.osHome.push(entry);
    }
  }
  return cover;
}

/** rel 是否被任一同 root 的内置区域覆盖（含其子树），命中返回命中的内置来源 */
function coveredBy(rel: string, bases: readonly BuiltinCoverEntry[]): BuiltinCoverEntry | null {
  for (const base of bases) {
    if (isRelWithin(rel, base.relPath)) return base;
  }
  return null;
}

/* ---------------------------------------------- P1-2 全来源 owner 收敛 */

/** 来源类别：内置 / 插件自述声明 / 主目录外绝对路径 */
export type CoverageClass = 'builtin' | 'declared' | 'absolute';

/** 一组覆盖集：osHome 与 dshHome 必须分开（同名路径是两个物理目录） */
export interface CoverageSet {
  readonly osHome: readonly string[];
  readonly dshHome: readonly string[];
  readonly absolute: readonly string[];
}

/** 三分组覆盖集：内置 / 声明 / absolute，各自独立（这一层只做归类，不做优先级） */
export interface OwnerCoverage {
  readonly builtin: CoverageSet;
  readonly declared: CoverageSet;
  readonly absolute: CoverageSet;
}

/** 区域属于哪一类：绝对路径优先（它可能来自任何来源），其余按来源是否自述 */
export function coverageClassOf(source: PluginDataSource, area: PluginDataArea): CoverageClass {
  if (area.root === 'absolute') return 'absolute';
  return source.id.startsWith('declared:') ? 'declared' : 'builtin';
}

/**
 * 覆盖集三分组（`P1-2`）。
 *
 * 与旧的 `builtinCoverage` 的差别：那个只回答「内置挡住了哪些声明」，把「声明之间也互相
 * 重叠」「absolute 区域既可能来自内置也可能来自声明」两种情况丢在了视野外。这里先按类别把
 * 覆盖面摊平，优先级由 `convergeOwners` 单独决定 —— 归类与裁决分开，报告才能解释「谁盖了谁」。
 *
 * 只收「可收集角色」（cache 不产生覆盖）：cache 是「知道但不带」，不得挡住别人对同一路径的声明。
 */
export function ownerCoverage(sources: readonly PluginDataSource[]): OwnerCoverage {
  const empty = (): { osHome: string[]; dshHome: string[]; absolute: string[] } =>
    ({ osHome: [], dshHome: [], absolute: [] });
  const out = { builtin: empty(), declared: empty(), absolute: empty() };
  for (const source of sources) {
    for (const area of source.areas) {
      if (sectionOfRole(area.role) === null) continue;
      const bucket = out[coverageClassOf(source, area)];
      if (area.root === 'absolute') {
        const abs = normalizeStoredAbsolute(area.relPath);
        if (abs !== null) bucket.absolute.push(abs);
        continue;
      }
      const rel = normalizeHomeRel(area.relPath);
      if (rel === null) continue;
      if (area.root === 'dshHome') bucket.dshHome.push(rel);
      else bucket.osHome.push(rel);
    }
  }
  return out;
}

/** 一条被收敛掉的区域（报告用：谁被谁盖了，不静默挑一个） */
export interface OwnerConvergenceDrop {
  readonly sourceId: string;
  readonly pkg: string;
  readonly root: PluginDataRoot;
  readonly relPath: string;
  readonly class: CoverageClass;
  /** 胜出者的来源 id（报告必须点名，用户才知道数据去了哪） */
  readonly claimedBy: string;
}

/** 收敛结果：存活来源 / 整条消失的来源 / 逐区域明细 */
export interface OwnerConvergenceResult {
  readonly kept: PluginDataSource[];
  readonly dropped: PluginDataSource[];
  readonly drops: readonly OwnerConvergenceDrop[];
}

/** 优先级：内置 > 声明 > absolute（同组内按 source.id 字典序确定性裁决，不依赖输入顺序） */
const COVERAGE_PRECEDENCE: Record<CoverageClass, number> = { builtin: 0, declared: 1, absolute: 2 };

/**
 * 全来源 owner 收敛（`P1-2` / P1-1）。
 *
 * 规则：同一 `root + relPath` 只留一个来源，先按 `COVERAGE_PRECEDENCE` 裁决（内置 > 声明 > absolute），
 * 同类别内按 `source.id` 升序（码点字典序）确定性裁决，**绝不依赖对象/数组遍历顺序**。
 * **每一次丢都产出一条 `OwnerConvergenceDrop`**，点名胜出者 —— 计划要求「双 owner 可解释」，
 * 静默挑一个会让同一份数据在两台机器上进不同分区，且用户看不到它去哪了。
 *
 * 注意：`ownerOfRef` 遇到跨来源同路径会抛错（那是收集期的最后一道保险）。收敛器负责在
 * **收集之前**把这种重复消解掉，两者配合而不是互相替代。
 */
export function convergeOwners(sources: readonly PluginDataSource[]): OwnerConvergenceResult {
  const winner = new Map<string, { source: PluginDataSource; area: PluginDataArea; class: CoverageClass }>();
  const drops: OwnerConvergenceDrop[] = [];
  const droppedKeys = new Set<string>();
  for (const source of sources) {
    for (const area of source.areas) {
      const key = area.root + '\u0000' + area.relPath;
      const cls = coverageClassOf(source, area);
      const current = winner.get(key);
      if (current === undefined) {
        winner.set(key, { source, area, class: cls });
        continue;
      }
      if (current.source.id === source.id) continue;
      const challengerWins = COVERAGE_PRECEDENCE[cls] < COVERAGE_PRECEDENCE[current.class]
        || (COVERAGE_PRECEDENCE[cls] === COVERAGE_PRECEDENCE[current.class] && source.id < current.source.id);
      const loser = challengerWins
        ? { source: current.source, area: current.area, class: current.class, sourceId: current.source.id }
        : { source, area, class: cls, sourceId: source.id };
      if (challengerWins) winner.set(key, { source, area, class: cls });
      drops.push({
        sourceId: loser.sourceId,
        pkg: loser.source.packages[0] ?? loser.sourceId,
        root: area.root,
        relPath: area.relPath,
        class: loser.class,
        claimedBy: winner.get(key)!.source.id,
      });
      droppedKeys.add(loser.sourceId + '\u0000' + area.root + '\u0000' + area.relPath);
    }
  }
  const kept: PluginDataSource[] = [];
  const dropped: PluginDataSource[] = [];
  for (const source of sources) {
    const areas = source.areas.filter((area) =>
      !droppedKeys.has(source.id + '\u0000' + area.root + '\u0000' + area.relPath));
    if (areas.length === 0 && source.areas.length > 0) dropped.push(source);
    else kept.push(areas.length === source.areas.length ? source : { ...source, areas });
  }
  return { kept, dropped, drops };
}

/**
 * 内置区域已覆盖路径上的声明消解（计划 §3.1 D2a）。
 *
 * 规则：同一物理目录不得被两个来源同时认领 —— 内置已覆盖的路径上，用户声明的区域丢弃并
 * 记一条 shadow；只有「可收集角色」（sectionOfRole !== null）的内置区域产生覆盖，内置
 * cache 不挡声明。声明相对 OS home 时，若 `prefix` 已知（dshHome 在 OS home 内的相对前缀），
 * 先换算到 dshHome 再比；换算不命中（`.dshx/...`、段边界外）就保留，绝不按字符串前缀猜。
 *
 * 返回值采用「kept / dropped / shadowed」三态：
 *  - kept：至少还有一个区域存活的声明来源（areas 已剥掉被挡区域）；
 *  - dropped：所有区域都被挡掉、整条不再出现的声明来源；
 *  - shadowed：逐区域的命中明细（pkg = 首个包名，path = 用户声明的原始 relPath）。
 * 声明区域覆盖内置区域的反向情况（例如声明整个 `.dsh`）不在本函数拆分范围 —— 计划只要求
 * 处理「内置已覆盖路径上的声明」，拆子树需要新的采集语义，留给后续步骤。
 */
export function resolveDeclaredOverlaps(
  builtin: readonly PluginDataSource[],
  declared: readonly PluginDataSource[],
  prefix: string | null = null,
): PluginDataOverlapResult {
  const cover = builtinCoverage(builtin);
  const prefixRel = prefix === null ? null : prefix === '' ? '' : normalizeHomeRel(prefix);
  const kept: PluginDataSource[] = [];
  const dropped: PluginDataSource[] = [];
  const shadowed: PluginDataShadow[] = [];
  for (const source of declared) {
    const pkg = source.packages[0] ?? source.id;
    const remaining: PluginDataArea[] = [];
    for (const area of source.areas) {
      let covered: BuiltinCoverEntry | null = null;
      if (area.root === 'absolute') {
        covered = coveredBy(area.relPath, cover.absolute);
      } else {
        const rel = normalizeHomeRel(area.relPath);
        if (rel !== null) {
          if (area.root === 'dshHome') {
            covered = coveredBy(rel, cover.dshHome);
            if (covered === null && prefixRel !== null) {
              const asOsHome = prefixRel === '' ? rel : prefixRel + '/' + rel;
              covered = coveredBy(asOsHome, cover.osHome);
            }
          } else {
            covered = coveredBy(rel, cover.osHome);
            if (covered === null && prefixRel !== null) {
              // A 声明落在 $DSH_HOME 内：换算成 dshHome 相对再看内置是否已覆盖。
              const mapped = dshHomeRelOfOsHomeRel(prefixRel, rel);
              if (mapped !== null && mapped !== '') covered = coveredBy(mapped, cover.dshHome);
            }
          }
        }
      }
      if (covered !== null) {
        shadowed.push({
          pkg,
          path: area.relPath,
          root: area.root,
          shadowedBy: {
            sourceId: covered.sourceId,
            root: covered.root,
            relPath: covered.relPath,
          },
        });
      } else {
        remaining.push(area);
      }
    }
    if (remaining.length === 0) dropped.push(source);
    else kept.push({ ...source, areas: remaining });
  }
  return { kept, dropped, shadowed };
}

/**
 * C 类（第三方插件自带、落在 `$DSH_HOME/plugin-data/<pkg>/` 下）的预留根来源。
 *
 * 形状固定为三段：`plugin-data/<pkg>` 是 config（并排除 assets/cache 子树）、
 * `.../assets` 是 assets、`.../cache` 是 cache（只报告不收录）。包名必须是合法 npm 名
 * （小写、可带 @scope/），非法包名直接丢弃 —— 包名要拼进磁盘路径，`..`、反斜杠与绝对
 * 路径形态一律不猜。同名包按首次出现去重。
 */
/**
 * dshHome 根下被内置来源认领的顶层目录名（S3：extras 让位的静态依据）。
 *
 * 纯函数、只看内置来源表：动态声明的区域要等扫描后才知，不能进这条静态判据。
 */
/** C 方案的预留根（DSH home 下的顶层目录名）：pluginData 的区域族，不是任何插件的数据目录 */
export const RESERVED_PLUGIN_DATA_ROOT = 'plugin-data';
/**
 * extras 必须让位的 `$DSH_HOME` 顶层段。
 *
 * `prefix` 是本机「OS home → $DSH_HOME」的相对前缀（`dshHomePrefixInOsHome` 的结果）：
 * 传了就**同时**把 osHome 区域换算进 dshHome 命名空间 —— 当 `$DSH_HOME` 落在系统家目录
 * 里面时（默认 `~/.dsh` 就是），`.dsh/xxx` 与 `xxx` 指的是同一块数据；只认 dshHome 区域
 * 会让 pluginData 收 `xxx`、extras 又收一遍 `.dsh/xxx`（审计 AU-4 的双收）。
 * 缺省 null = 不换算（静态清单口径，供源码级守卫与本机无关的场景用）。
 */
export function claimedDshHomeTopLevels(
  sources: readonly PluginDataSource[] = BUILTIN_PLUGIN_DATA_SOURCES,
  prefix: string | null = null,
): string[] {
  // C 方案的预留根不是「来源区域」，但同样归 pluginData 管：一并让位，别让它落进 extras。
  const out = new Set<string>([RESERVED_PLUGIN_DATA_ROOT]);
  for (const source of sources) {
    for (const area of source.areas) {
      const rel = area.root === 'dshHome'
        ? area.relPath
        : (prefix === null ? null : dshHomeRelOfOsHomeRel(prefix, area.relPath));
      if (rel === null) continue;
      const top = rel.split('/')[0];
      if (top !== undefined && top !== '') out.add(top);
    }
  }
  return [...out].sort();
}

/**
 * `$DSH_HOME` 下插件自述声明**不可认领**的路径（顶层段或具体文件，按完整段边界命中）。
 *
 * 来源分三类：
 *  ① DSH 宿主/控制面：profiles / sessions / credentials / settings.yaml / .credentials.yaml /
 *    cordis.patch.yml / storages / attachments / skills / .agent-presets / AGENTS.md；
 *  ② 本插件自身控制面与预留根：dsh-config-manager（含 snapshots/transactions/locks 等内部）、
 *    sync / market / exports、plugin-data；
 *  ③ 结构性噪声：node_modules / .git / cache / logs / tmp / .tmp（extras 排除表同源）。
 *
 * 只限制**自述声明**；内置来源与预留根仍可合法认领 storages / bot 等路径。
 * 大小写不敏感比较（与 `isReservedInternalRel` 同口径，防 Windows 大小写绕过）。
 */
export const FORBIDDEN_DSH_HOME_PATHS: readonly string[] = Object.freeze([
  'settings.yaml', 'cordis.patch.yml', 'AGENTS.md', '.credentials.yaml',
  'profiles', 'sessions', 'credentials', 'storages', 'attachments', 'skills', '.agent-presets',
  'dsh-config-manager', 'sync', 'market', 'exports', 'plugin-data',
  'node_modules', '.git', 'cache', 'logs', 'tmp', '.tmp',
]);

/** `relPath`（`dshHome` 相对）是否命中 `$DSH_HOME` 禁认领集合。 */
export function isForbiddenDshHomeRel(relPath: string): boolean {
  const norm = normalizeHomeRel(relPath);
  if (norm === null) return false;
  const lower = norm.toLowerCase();
  return FORBIDDEN_DSH_HOME_PATHS.some((prefix) => {
    const p = prefix.toLowerCase();
    return lower === p || lower.startsWith(p + '/');
  });
}

/**
 * 任意根下的区域是否构成「对 `$DSH_HOME` 禁认领路径的认领」。
 *
 * - `dshHome`：直接看 rel 是否命中禁认领集合；
 * - `osHome`：给 `prefix`（`$DSH_HOME` 在 OS home 内的相对前缀，`''` = 两权重合）时换算后判断 ——
 *   默认 `$DSH_HOME=~/.dsh` 下，`osHome` 声明 `.dsh/profiles` 物理上就是 `$DSH_HOME/profiles`；
 * - `absolute` 与无前缀的 osHome：无法静态换算，返回 false（由绝对路径禁区与运行时其他闸门负责）。
 */
export function isForbiddenDshHomeClaim(
  root: PluginDataRoot,
  relPath: string,
  prefix: string | null = null,
): boolean {
  if (root === 'dshHome') return isForbiddenDshHomeRel(relPath);
  if (root !== 'osHome' || prefix === null) return false;
  const norm = normalizeHomeRel(relPath);
  if (norm === null) return false;
  const mapped = dshHomeRelOfOsHomeRel(prefix, norm);
  if (mapped === null) return false;
  return mapped === '' || isForbiddenDshHomeRel(mapped);
}
/** 预留根清单的读取上限（超过即停并报码：目录可能被其它进程灌满，遍历成本不受控） */
export const RESERVED_ROOT_MAX_ENTRIES = 1000;

/**
 * 声明区域规模软上限（P2-11 / F4-16，由 `node scripts/bench-area-scale.mjs` 实测定值）：
 * 压测 parseDeclaredAreas + convergeOwners + parentDeductions + areasForSection：
 *   10 areas   → P50 0.08ms / P99 0.67ms
 *   50 areas   → P50 0.35ms / P99 0.93ms
 *   100 areas  → P50 0.65ms / P99 0.81ms
 *   200 areas  → P50 2.23ms / P99 2.33ms
 *   500 areas  → P50 17.83ms / P99 23.42ms
 *   1000 areas → P50 65.72ms / P99 68.89ms（越过 50ms 交互预算拐点）
 * 据此把单包上限设 100（P99 < 1ms）、跨包总上限设 500（P99 < 25ms），超限截断并告警。
 */
export const MAX_DECLARED_AREAS_PER_PACKAGE = 100;
export const MAX_TOTAL_DECLARED_AREAS = 500;
/** 嵌套 `children` 的最大深度（顶层区域为 1，防止恶意深层嵌套） */
export const MAX_DECLARED_NESTING_DEPTH = 5;

export function reservedRootSources(packageNames: readonly string[]): PluginDataSource[] {
  const out: PluginDataSource[] = [];
  const seen = new Set<string>();
  for (const name of packageNames) {
    if (typeof name !== 'string' || !isNpmPackageName(name)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    const base = 'plugin-data/' + name;
    out.push({
      id: 'reserved:' + name,
      packages: [name],
      evidence: 'fixture',
      areas: [
        { root: 'dshHome', relPath: base, role: 'config', excludeRel: ['assets', 'cache'] },
        { root: 'dshHome', relPath: base + '/assets', role: 'assets' },
        { root: 'dshHome', relPath: base + '/cache', role: 'cache' },
      ],
    });
  }
  return out;
}

/** npm 包名（含 scope）的保守形状：全小写；不含 `/` 以外的路径分隔符；拒绝 `.`/`..` 段 */
function isNpmPackageName(name: string): boolean {
  if (name.includes('..') || name.includes('\\')) return false;
  return /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(name);
}

/** 自述声明里被丢弃的一条区域（path 仅用于报告，可能是非字符串的原值） */
export interface PluginDataDroppedArea {
  readonly path: string;
  /**
   * not-an-object：条目不是对象；reserved-prefix：path 以 dshHome 保留前缀 `@$` 开头；
   * invalid-path：路径形状非法；invalid-id：声明了 id 但形状非法；
   * duplicate-id：同一来源内 id 重复（保留先出现的）；
   * invalid-children：`children` 不是非空数组；
   * max-depth-exceeded：`children` 嵌套深度超过 MAX_DECLARED_NESTING_DEPTH；
   * child-excluded-by-parent：父级静态字面 `exclude` 直接覆盖了子区域 `path`；
   * id-required：`allowOutsideHome: true` 却没有最终身份；
   * invalid-root：v2 的 root 不是 osHome / dshHome；
   * reserved-dsh-path：dshHome 根的 path 认领了 $DSH_HOME 禁认领路径
   */
  readonly reason:
    | 'not-an-object'
    | 'reserved-prefix'
    | 'invalid-path'
    | 'invalid-id'
    | 'duplicate-id'
    | 'invalid-children'
    | 'max-depth-exceeded'
    | 'child-excluded-by-parent'
    | 'id-required'
    | 'invalid-root'
    | 'reserved-dsh-path'
    | 'unsupported-protocol-version'
    | 'invalid-data-dirs';
}

/**
 * 声明条目合法的 14 个契约字段名（`P1-10` 未知键差集；与 `docs/contracts/plugin-data-declaration.md` 同口径）。
 * `root` 只在协议 v2+ 合法；`consistency` 只在协议 v3 合法；旧版本里出现按未知键告警并忽略。
 */
