/**
 * 覆盖体检引擎（2026-11-24 extras 计划 §3k.1 **冻结签名**）。
 *
 * 本文件在 S1 只落地「接口 + 空实现」：S2 才实现四桶遍历、预算三档、TTL 缓存与
 * 「零字节读」断言。空实现**故意**返回一份 `partial: true` 的骨架而不是全零全绿：
 * 全零会被下游当成「这条 home 里没有任何未覆盖文件」，那是**伪造结论**；`partial` 才诚实。
 *
 * 冻结约束（改动即破坏 S2/S5/S6 的契约）：
 *  - `AuditFs` 只有 `readdir` / `stat` 两个方法 —— **没有 readFile**：体检绝不读字节，
 *    `contentUnverified` 因此恒为 true；
 *  - 时钟与条目计数从 `AuditClock` 注入（不是 `Date.now()`），预算触顶才能在单测里被构造；
 *  - `AuditLimits` 是调用方传入的预算，默认值见 `AUDIT_LIMITS`。
 */
import { SECTION_IDS } from '../schema/config.ts';
import type { AuditReport, AuditSectionCoverage } from '../schema/audit-report.ts';
import type { CoverageBucket, CoverageEntry } from '../schema/coverage-map.ts';
import type { SectionId } from '../schema/types.ts';

/** 只读目录遍历端口（**没有 readFile**：体检不读内容） */
export interface AuditFs {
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

/** 四个分桶的初始计数（顺序固定，便于报告对账） */
export function emptyBuckets(): Record<CoverageBucket, number> {
  return { covered: 0, skipped: 0, unknown: 0, dynamic: 0 };
}

/** 每个分区的初始结论：一律 `covered: false`，绝不假装「已覆盖」 */
export function emptySections(): Record<SectionId, AuditSectionCoverage> {
  return Object.fromEntries(SECTION_IDS.map((id) => [id, { covered: false }])) as Record<SectionId, AuditSectionCoverage>;
}

/**
 * 跑一次覆盖体检（**S1：接口 + 空实现**；S2 补齐遍历、预算与缓存）。
 *
 * 返回值永远形状合法（可被 `parseAuditReport()` 读回），但 `partial: true` 表示
 * 「这次没有扫完 / 还没有扫描器」——调用方不得据此给出「全覆盖」结论。
 */
export async function runCoverageAudit(
  _fs: AuditFs,
  _clock: AuditClock,
  _limits: AuditLimits,
  _opts: { otherProfiles: string[]; includeSessions: boolean },
): Promise<AuditReport> {
  const entries: CoverageEntry[] = [];
  return {
    schemaVersion: 1,
    createdAt: new Date(0).toISOString(),
    home: '',
    partial: true,
    totals: { entries: 0, bytes: 0, unscanned: [] },
    buckets: emptyBuckets(),
    sections: emptySections(),
    entries,
  };
}
