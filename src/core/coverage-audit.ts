/**
 * 覆盖体检引擎（2026-11-24 extras 计划 §3k.1 **冻结签名**）。
 *
 * 职责：只靠 `readdir` / `stat` 把 home 的**结构**分到四桶（covered / skipped / unknown /
 * dynamic），并在预算三档（§3h：30 s / 200k / 8 层）任一触顶时提前收尾、把没扫到的目录列进
 * `totals.unscanned`。体检**绝不读字节**：`AuditFs` 里没有 readFile，`contentUnverified`
 * 因此恒为 true —— 「内容有没有变」只能由包内 checksums 或 `dcm audit --compare --deep` 回答。
 *
 * 冻结约束（改动即破坏 S2/S5/S6 的契约）：
 *  - `AuditFs` 只有 `readdir` / `stat` 两个方法 —— **没有 readFile**；
 *  - 时钟与条目计数从 `AuditClock` 注入（不是 `Date.now()`），预算触顶才能在单测里被构造；
 *  - `AuditLimits` 是调用方传入的预算，默认值见 `AUDIT_LIMITS`；
 *  - 报告形状由 `parseAuditReport()` 反读校验，本文件不产出任何用户可见文案（纯数据）。
 *
 * 计数口径（与 `AuditReport` 的字段注释对齐，读报告先读这三行）：
 *  - `entries` 一行 = 一条**实测路径**：文件/符号链接必有一条；目录只在「没有再下钻」时才有
 *    一行（结构性跳过 / 其他档案 / 读不出 / 深度或预算截断）。**正常展开的目录不记行**，
 *    它的归属由子项表达 —— 否则「未归属 N」会把目录本身也算成未归属文件。
 *  - `totals.entries` = `entries.length`，`buckets` 四值之和也等于它；
 *  - `totals.bytes` 只累加文件 `sizeBytes`（目录与符号链接不计）。
 */
import { SECTION_IDS } from '../schema/config.ts';
import { COVERAGE_ROOTS, PARTIALLY_COVERED_BY, classifyPath } from '../schema/coverage-map.ts';
import { isSensitiveHomeRel } from '../utils/paths.ts';
import type { AuditReport, AuditSectionCoverage } from '../schema/audit-report.ts';
import type { CoverageBucket, CoverageEntry, SkipCode } from '../schema/coverage-map.ts';
import type { SectionId } from '../schema/types.ts';

/** 只读目录遍历端口（**没有 readFile**：体检不读内容） */
export interface AuditFs {
  /**
   * 列一层子项。`kind` **必须按 `lstat` 判定**：符号链接与 Windows junction 一律报 `'symlink'`
   * （计划 RT18-2）。引擎绝不跟随链接，所以适配器不能拿 `stat` 的跟随结果当 kind。
   */
  readdir(rel: string): Promise<{ name: string; kind: 'file' | 'dir' | 'symlink' }[]>;
  stat(rel: string): Promise<{ sizeBytes: number; mtimeMs: number }>;
}

/** 可注入时钟（单测靠它把第 N 次调用推过 `maxMs`） */
export interface AuditClock {
  now(): number;
}

/** 预算三档（`maxDepth` 只决定是否继续下钻，不决定条目计数） */
export interface AuditLimits {
  maxMs: number;
  maxEntries: number;
  maxDepth: number;
}

/**
 * 体检默认预算（冻结值）。
 *
 * 取值依据：30 s 覆盖「用户点开诊断卡愿意等」的上限；20 万条覆盖当前实测 home 的 20 倍余量；
 * 深度 8 足以穿透 `sessions/<id>/subagents/...`，再深基本是构建产物或缓存。
 */
export const AUDIT_LIMITS: AuditLimits = { maxMs: 30_000, maxEntries: 200_000, maxDepth: 8 };

/** 体检结果缓存 TTL（计划 §3m D11）：同一份 home 在 60 s 内不重复 walk，放行 §3i 的 200ms 断言 */
export const COVERAGE_AUDIT_CACHE_TTL_MS = 60_000;

/** 四个分桶的初始计数（顺序固定，便于报告对账） */
export function emptyBuckets(): Record<CoverageBucket, number> {
  return { covered: 0, skipped: 0, unknown: 0, dynamic: 0 };
}

/** 每个分区的初始结论：一律 `covered: false`，绝不假装「已覆盖」 */
export function emptySections(): Record<SectionId, AuditSectionCoverage> {
  return Object.fromEntries(SECTION_IDS.map((id) => [id, { covered: false }])) as Record<SectionId, AuditSectionCoverage>;
}

/**
 * 被 **≥2 个分区**同时声明的静态根（目前是 `settings.yaml` 与 `cordis.patch.yml`）。
 *
 * 这类「共用载体」结构层只能判到文件：一个文件里只有本分区的 namespace / patch 行归自己，
 * 注释、未注册键、裸 `!!js` 都归不到任何分区。所以它们的条目记 `coverage: 'partial'`，
 * 下游不得据此宣称「已搬完」（计划 D3 / §3o RT16-4）。从 `COVERAGE_ROOTS` 现算，不手抄。
 */
const SHARED_CARRIER_ROOTS: ReadonlySet<string> = collectSharedCarrierRoots();

function collectSharedCarrierRoots(): Set<string> {
  const declaredBy = new Map<string, number>();
  for (const id of SECTION_IDS) {
    const spec = COVERAGE_ROOTS[id];
    if (!('roots' in spec)) continue;
    for (const root of spec.roots) declaredBy.set(root, (declaredBy.get(root) ?? 0) + 1);
  }
  return new Set([...declaredBy].filter(([, count]) => count > 1).map(([root]) => root));
}

/** 体检缓存：key 由调用方按 `coverageAuditCacheKey()` 生成，值是不可变报告 */
export interface CoverageAuditCache {
  get(key: string, now: number): AuditReport | null;
  set(key: string, report: AuditReport, now: number): void;
  clear(): void;
}

/**
 * 造一个 TTL 缓存（默认 60 s）。用闭包而非 class：`erasableSyntaxOnly` 下少一类语法噪音。
 *
 * 命中返回的是**同一份对象**（报告是只读数据，调用方不得原地改；否则会污染后续命中）。
 */
export function createCoverageAuditCache(ttlMs: number = COVERAGE_AUDIT_CACHE_TTL_MS): CoverageAuditCache {
  const store = new Map<string, { at: number; report: AuditReport }>();
  return {
    get(key, now) {
      const hit = store.get(key);
      if (hit === undefined) return null;
      if (now - hit.at >= ttlMs) {
        store.delete(key);
        return null;
      }
      return hit.report;
    },
    set(key, report, now) {
      store.set(key, { at: now, report });
    },
    clear() {
      store.clear();
    },
  };
}

const defaultCache: CoverageAuditCache = createCoverageAuditCache();

/**
 * 清空模块级缓存。
 *
 * 计划 D11 的三个失效点（导出完成后 / `executeImportPlan` 之后 / `/api/prefs` 写入之后）
 * 由 S4 调用；卸载目标 home 时 `homeDir` 已换，key 自然不撞。
 */
export function clearCoverageAuditCache(): void {
  defaultCache.clear();
}

/** `runCoverageAudit()` 的可选入参（缺省时行为与 S1 的空实现调用方完全兼容） */
export interface CoverageAuditOptions {
  /** 其他档案名：`profiles/<name>` 命中即记 `skipped/otherProfile` 并不下钻（空 = 全部按本档案扫） */
  otherProfiles: string[];
  /** 是否把 `sessions/` 也算进覆盖（false 时只记一行 `covered` + `coverage: 'partial'`） */
  includeSessions: boolean;
  /** 被体检 home 的绝对路径；只用于报告溯源与缓存 key，**绝不据此写盘**。缺省 → 不缓存 */
  homeDir?: string;
  /** 档案名（只进缓存 key：同一份 home 别的档案结论不同） */
  profile?: string;
  /** 自定义缓存实例；缺省用模块级缓存。传 `null` 表示本次既不读也不写缓存 */
  cache?: CoverageAuditCache | null;
}

/** 目录待展开项（BFS 队列元素） */
interface DirTask {
  rel: string;
  depth: number;
}

/** FNV-1a 32 位：只用于把顶层 mtime 摘要压成短 key（不参与任何内容判定） */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

/**
 * 顶层（home 根下一层）的 `name|kind|mtimeMs|sizeBytes` 摘要。
 *
 * 为什么用顶层而不是整树：算整树等于白扫一遍。顶层新增/删除/改名、`sessions/` 追加一个会话目录
 * 都会改 `sessions` 的 mtime，足以让缓存失效；符号链接不 stat（不跟随，避免跑出 home）。
 */
async function topLevelDigest(fs: AuditFs): Promise<string> {
  const rows: string[] = [];
  for (const item of await fs.readdir('')) {
    if (item.kind === 'symlink') {
      rows.push(`${item.name}|symlink`);
      continue;
    }
    try {
      const stat = await fs.stat(item.name);
      rows.push(`${item.name}|${item.kind}|${stat.mtimeMs}|${stat.sizeBytes}`);
    } catch {
      rows.push(`${item.name}|${item.kind}|unreadable`);
    }
  }
  rows.sort();
  return fnv1a(rows.join('\n'));
}

/**
 * 生成缓存 key。
 *
 * 计划 D11 只写了 `homeDir + profile + 顶层 mtime 摘要`，但结论同样依赖入参：`includeSessions`
 * 为 false 时 `sessions/**` 一条都不扫、`otherProfiles` 决定哪些 profile 被跳过、预算不同则
 * 截断点不同。少任一项都可能把「另一个问题的答案」当成命中，所以全部进 key。
 */
function coverageAuditCacheKey(
  opts: CoverageAuditOptions,
  limits: AuditLimits,
  digest: string,
): string {
  const profiles = [...opts.otherProfiles].sort().join(',');
  return [
    opts.homeDir ?? '',
    opts.profile ?? '',
    opts.includeSessions ? '1' : '0',
    `${limits.maxMs},${limits.maxEntries},${limits.maxDepth}`,
    profiles,
    digest,
  ].join('\u0000');
}

/** `profiles/<p>` / `<dir>/<name>`：POSIX 相对路径拼接（根目录 rel 为空串） */
function joinRel(rel: string, name: string): string {
  return rel === '' ? name : `${rel}/${name}`;
}

/** `candidates` 去空、去重、排序：报告要可重放，`unscanned` 顺序不能跟着文件系统抖动 */
function normalizeUnscanned(candidates: readonly string[]): string[] {
  return [...new Set(candidates.filter((rel) => rel !== ''))].sort();
}

/**
 * 跑一次覆盖体检。
 *
 * 语义要点：
 *  - 结构性跳过（`node_modules` / `.git` / `cache` / `logs` / `tmp` …）与敏感路径一律不下钻，
 *    各记一行；
 *  - `profiles/<其他档案>` 记 `skipped/otherProfile` 且不下钻，`profiles/<本档案>` 记 `dynamic`
 *    并继续扫（profile 内路径的归属要适配器才知道，结构层不猜）；
 *  - 符号链接只记 `skipped/symlink`，**不 stat 不跟随**（`recursive-walk` 的跟随语义属文件收集，
 *    体检不改它、也不复用它的跟随行为）；
 *  - 目录 `readdir` 失败记 `skipped/unreadable` 并继续，**根目录读不出直接抛出**（调用方映射
 *    `audit-unreadable`，不能拿一份空报告冒充「干净」）；
 *  - 预算触顶 ⇒ `partial: true` + `partialReason: 'budget'` + `totals.unscanned`。
 *
 * 时间预算的检查粒度是**每个目录**（每弹出一个待展开目录查一次 `clock.now()`），不是每个条目：
 * 单测要靠「第 N 次调用」构造触顶，逐条查会让序列不可读；而单个巨型目录的越界由 `maxEntries`
 * 兜住（`visited` 逐条自增，到上限立刻收尾）。结论一样是 `partial` + `unscanned`。
 */
export async function runCoverageAudit(
  fs: AuditFs,
  clock: AuditClock,
  limits: AuditLimits,
  opts: CoverageAuditOptions,
): Promise<AuditReport> {
  const digest = await topLevelDigest(fs);
  const cache = opts.cache === undefined ? (opts.homeDir === undefined || opts.homeDir === '' ? null : defaultCache) : opts.cache;
  const cacheKey = cache === null ? '' : coverageAuditCacheKey(opts, limits, digest);
  const startedAt = clock.now();
  if (cache !== null) {
    const hit = cache.get(cacheKey, startedAt);
    if (hit !== null) return hit;
  }

  const entries: CoverageEntry[] = [];
  const buckets = emptyBuckets();
  const sections = emptySections();
  const seen = new Set<string>();
  const partialSections = new Set<SectionId>();
  const unscanned: string[] = [];
  const queue: DirTask[] = [{ rel: '', depth: 0 }];
  let head = 0;
  let visited = 0;
  let bytes = 0;
  let partial = false;

  const record = (entry: CoverageEntry): void => {
    entries.push(entry);
    buckets[entry.bucket] += 1;
    if (entry.coverage === 'partial' && entry.sectionId !== undefined) partialSections.add(entry.sectionId);
  };

  /** 预算触顶的统一收尾：把「整片没扫到的目录」写进 unscanned（目录粒度，不逐条展开） */
  const stopForBudget = (extra: readonly string[]): void => {
    partial = true;
    const pending = queue.slice(head).map((task) => task.rel);
    unscanned.push(...extra, ...pending);
  };

  outer: while (head < queue.length) {
    const current = queue[head];
    if (current === undefined) break;
    head += 1;

    if (clock.now() - startedAt >= limits.maxMs) {
      stopForBudget([current.rel]);
      break;
    }

    if (current.rel !== '' && current.depth >= limits.maxDepth) {
      // 再往下就超过 `maxDepth`：这一层目录记为预算截断，它的子项整片进 unscanned
      partial = true;
      record({ relPath: current.rel, bucket: 'skipped', skipCode: 'budget', contentUnverified: true });
      unscanned.push(current.rel);
      continue;
    }

    let children: { name: string; kind: 'file' | 'dir' | 'symlink' }[];
    try {
      children = await fs.readdir(current.rel);
    } catch (error) {
      if (current.rel === '') throw error;
      record({ relPath: current.rel, bucket: 'skipped', skipCode: 'unreadable', contentUnverified: true });
      continue;
    }
    children.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));

    for (let index = 0; index < children.length; index += 1) {
      const child = children[index];
      if (child === undefined) continue;
      const rel = joinRel(current.rel, child.name);

      if (visited >= limits.maxEntries) {
        // 条目预算触顶：当前目录只扫了一半，把「当前目录（或根层剩余子项）」+ 队列一并列为未扫
        const rest = current.rel === '' ? children.slice(index).map((item) => joinRel('', item.name)) : [current.rel];
        stopForBudget(rest);
        break outer;
      }
      visited += 1;

      // 1) 敏感路径优先于一切归属判定：命中即整棵跳过，绝不下钻（也不 stat）
      if (isSensitiveHomeRel(rel)) {
        record({ relPath: rel, bucket: 'skipped', skipCode: 'sensitive', contentUnverified: true });
        continue;
      }

      // 2) 符号链接：只记一行，不 stat 不跟随（跟随是文件收集的事，不是体检的事）
      if (child.kind === 'symlink') {
        record({ relPath: rel, bucket: 'skipped', skipCode: 'symlink', contentUnverified: true });
        continue;
      }

      // 3) 结构归属（`profiles/<其他档案>` 的 otherProfile 就来自这里）
      const classified = classifyPath(rel, { otherProfiles: opts.otherProfiles });
      const skipCode: SkipCode | undefined = classified.skipCode;
      if (classified.bucket === 'skipped') {
        record({
          relPath: rel,
          bucket: 'skipped',
          ...(skipCode === undefined ? {} : { skipCode }),
          contentUnverified: true,
        });
        continue;
      }

      // 走到这里才算「静态根真的落在这份 home 里」：被跳过的路径不得让分区假装 covered
      seen.add(rel);

      if (child.kind === 'dir') {
        if (rel === 'sessions' && !opts.includeSessions) {
          // `includeSessions: false`：只留一行结论，不下钻（会话内容归会话导出，不归覆盖体检）
          record({
            relPath: rel,
            bucket: 'covered',
            sectionId: 'sessions',
            coverage: 'partial',
            contentUnverified: true,
          });
          continue;
        }
        queue.push({ rel, depth: current.depth + 1 });
        continue;
      }

      // 4) 文件：唯一需要 stat 的地方（只取 size + mtime，不读字节）
      let stat: { sizeBytes: number; mtimeMs: number };
      try {
        stat = await fs.stat(rel);
      } catch {
        record({ relPath: rel, bucket: 'skipped', skipCode: 'unreadable', contentUnverified: true });
        continue;
      }
      bytes += stat.sizeBytes;
      const sectionId = classified.sectionId;
      record({
        relPath: rel,
        bucket: classified.bucket,
        ...(sectionId === undefined ? {} : { sectionId }),
        sizeBytes: stat.sizeBytes,
        mtimeMs: stat.mtimeMs,
        ...(SHARED_CARRIER_ROOTS.has(rel) ? { coverage: 'partial' as const } : {}),
        contentUnverified: true,
      });
    }
  }

  // 分区结论：静态根「被看到过」才算 covered；声明了 partiallyCoveredBy 或载体被共用 ⇒ partialCoverage
  for (const id of SECTION_IDS) {
    const spec = COVERAGE_ROOTS[id];
    if (!('roots' in spec)) continue;
    const hit = spec.roots.some((root) => seen.has(root.endsWith('/') ? root.slice(0, -1) : root));
    if (!hit) continue;
    // 「部分覆盖」有两个来源：分区自述 shares 结构（`partiallyCoveredBy`），或者它声明的根是
    // 共用载体（`settings.yaml` 一个文件服务 settings/ui/providers 三个分区 ⇒ 谁都只能说部分）。
    const declaredPartial =
      PARTIALLY_COVERED_BY[id].length > 0 || spec.roots.some((root) => SHARED_CARRIER_ROOTS.has(root));
    sections[id] = declaredPartial || partialSections.has(id) ? { covered: true, partialCoverage: true } : { covered: true };
  }

  entries.sort((left, right) => (left.relPath < right.relPath ? -1 : left.relPath > right.relPath ? 1 : 0));

  const report: AuditReport = {
    schemaVersion: 1,
    createdAt: new Date(startedAt).toISOString(),
    home: opts.homeDir ?? '',
    partial,
    ...(partial ? { partialReason: 'budget' as const } : {}),
    totals: { entries: entries.length, bytes, unscanned: normalizeUnscanned(unscanned) },
    buckets,
    sections,
    entries,
  };

  if (cache !== null) cache.set(cacheKey, report, startedAt);
  return report;
}
