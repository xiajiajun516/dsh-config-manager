import { isSensitiveFileName } from '../../core/backup-plan.ts';
import { type IdentityTable, type PluginDataSource } from '../../core/plugin-data-registry.ts';
import { isSensitiveHomeRel } from '../../utils/paths.ts';
import type { ManifestArea } from '../../schema/types.ts';
import {
  EXTRA_SENSITIVE_BASENAMES,
  type BundleAreaJudgement, type BundleAreasReview,
} from './types.ts';

export function judgeBundleAreas(
  areas: readonly ManifestArea[] | undefined,
  local: IdentityTable,
  section: string,
): BundleAreasReview {
  if (!Array.isArray(areas) || areas.length === 0) {
    return { legacy: true, matched: [], anomalies: [] };
  }
  const matched: BundleAreaJudgement[] = [];
  const anomalies: BundleAreaJudgement[] = [];
  for (const area of areas) {
    if (area === null || typeof area !== 'object') continue;
    if (area.section !== section) continue;
    if (typeof area.identity !== 'string' || typeof area.pkg !== 'string') continue;
    if (local.byIdentity.has(area.identity)) {
      matched.push({ area, verdict: 'matched' });
      continue;
    }
    const sameArea = [...local.records].some((record) =>
      record.identity.packageName === area.pkg && record.identity.areaId === area.areaId);
    const samePkg = [...local.records].some((record) => record.identity.packageName === area.pkg);
    anomalies.push({
      area,
      verdict: sameArea || samePkg ? 'declaration-changed' : 'unknown-package',
    });
  }
  return { legacy: false, matched, anomalies };
}

/**
 * 自述声明来源的包名（内置来源返回 null）。
 *
 * 单元 id 里必须有它：`pluginData` 是**所有插件共享**的 section，只写 `id: "<areaId>"` 时，
 * 两个插件都声明 `id: "runtime"` 会算出同一个单元 id —— 勾选一处的「runtime」会同时管到
 * 另一处插件的数据。内置来源不进这个命名空间，id 形状保持原样。
 */
export function declaredPackageOf(source: PluginDataSource): string | null {
  if (!source.id.startsWith('declared:')) return null;
  const first = source.packages[0];
  return first === undefined ? null : first;
}

/** 声明来源缓存的 TTL（毫秒）：一次导出/导入/执行里会多次解析，逐次读 15+ 个 package.json 是净开销 */

/** 单条告警里最多列出的路径数（其余折叠为计数，避免把报告撑爆） */
/** 声明类逐条告警展示上限（与 MAX_DECLARED_WARNINGS=20 对齐；超出时不静默截断，统一出 +N 汇总） */

/** 报告里回显的声明原值上限（声明方可以塞超长字符串，截断而不是原样铺满报告） */
const MAX_REPORT_VALUE_CHARS = 80;

export function clipReportValue(value: string): string {
  return value.length > MAX_REPORT_VALUE_CHARS
    ? value.slice(0, MAX_REPORT_VALUE_CHARS) + '…'
    : value;
}

const SQLITE_DB_EXT_RE = /\.(?:sqlite|sqlite3|db)$/i;
const SQLITE_WAL_SIDECAR_RE = /\.(?:sqlite|sqlite3|db)-(?:wal|shm)$/i;

export function isSqliteDbRel(relPath: string): boolean {
  return SQLITE_DB_EXT_RE.test(relPath);
}

export function isSqliteWalSidecarRel(relPath: string): boolean {
  return SQLITE_WAL_SIDECAR_RE.test(relPath);
}


export function isSensitiveRef(rel: string): boolean {
  if (isSensitiveHomeRel(rel) || isSensitiveFileName(rel)) return true;
  const base = rel.slice(rel.lastIndexOf('/') + 1).toLowerCase();
  return EXTRA_SENSITIVE_BASENAMES.includes(base);
}

export function codeOf(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' && code !== '' ? code : err.message;
  }
  return String(err);
}
