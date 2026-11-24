/**
 * 覆盖体检报告（`report/audit.json`）的类型与**纯解析器**（2026-11-24 extras 计划 §3k.1 冻结）。
 *
 * 为什么解析器也放在 schema 层：它是**跨端共用的契约检查** —— 导出侧（S2 的 `runCoverageAudit`）、
 * 包内 `report/audit.json`（S3 写入）、`dcm audit --compare`（S6）与 `POST /coverage-audit`（S5）
 * 必须对「什么算一份合法报告」只有一份实现。读取端永远不信任包内文件（ZIP 视为不可信）：
 * 解析失败只返回 `{ ok: false, code: 'audit-invalid' }`，不抛异常、不回显原文。
 *
 * 分层：本文件只依赖 schema 内模块与 `src/utils`，**不 import `src/core/**`**。
 */
import { parseJsonSafe } from '../utils/json.ts';
import { SECTION_IDS } from './section-registry.ts';
import type { CoverageBucket, CoverageEntry, SkipCode } from './coverage-map.ts';
import type { SectionId } from './types.ts';

/** 一份分区覆盖结论 */
export interface AuditSectionCoverage {
  covered: boolean;
  /** 该分区只被部分覆盖（如 `storages/` 只有一个文件归 workspaces） */
  partialCoverage?: boolean;
}

/** 覆盖体检报告（`report/audit.json`；冻结签名见计划 §3k.1） */
export interface AuditReport {
  schemaVersion: 1;
  /** ISO-8601 UTC */
  createdAt: string;
  /** 被体检的 home 绝对路径（溯源；导入端绝不据此写盘） */
  home: string;
  /** 是否因预算触顶提前收尾 */
  partial: boolean;
  partialReason?: 'budget';
  totals: {
    entries: number;
    bytes: number;
    /** 因预算触顶**整片**没扫到的相对路径（不逐条展开，避免报告撑爆） */
    unscanned: string[];
  };
  buckets: Record<CoverageBucket, number>;
  /** 每个分区的结论：`Record<SectionId>` ⇒ 新增分区不补一行即 tsc 报错 */
  sections: Record<SectionId, AuditSectionCoverage>;
  entries: CoverageEntry[];
}

export type ParseAuditReportResult =
  | { ok: true; report: AuditReport }
  | { ok: false; code: 'audit-invalid' };

const BUCKETS: readonly CoverageBucket[] = ['covered', 'skipped', 'unknown', 'dynamic'];

const SKIP_CODES: readonly SkipCode[] = [
  'sensitive', 'too-large', 'budget', 'unreadable', 'symlink', 'nodeModules', 'otherProfile',
  'cache', 'log', 'tmp', 'dotGit', 'envOverride', 'sameContent',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function hasOnlyKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(record).every((key) => allowed.includes(key));
}

function parseEntry(value: unknown): CoverageEntry | null {
  if (!isRecord(value)) return null;
  const relPath = value['relPath'];
  const bucket = value['bucket'];
  if (typeof relPath !== 'string' || relPath === '') return null;
  if (typeof bucket !== 'string' || !(BUCKETS as readonly string[]).includes(bucket)) return null;
  const entry: CoverageEntry = { relPath, bucket: bucket as CoverageBucket };

  const sectionId = value['sectionId'];
  if (sectionId !== undefined) {
    if (typeof sectionId !== 'string' || !(SECTION_IDS as readonly string[]).includes(sectionId)) return null;
    entry.sectionId = sectionId as SectionId;
  }
  const skipCode = value['skipCode'];
  if (skipCode !== undefined) {
    if (typeof skipCode !== 'string' || !(SKIP_CODES as readonly string[]).includes(skipCode)) return null;
    entry.skipCode = skipCode as SkipCode;
  }
  const sizeBytes = value['sizeBytes'];
  if (sizeBytes !== undefined) {
    if (!isNonNegativeInt(sizeBytes)) return null;
    entry.sizeBytes = sizeBytes;
  }
  const mtimeMs = value['mtimeMs'];
  if (mtimeMs !== undefined) {
    if (typeof mtimeMs !== 'number' || !Number.isFinite(mtimeMs) || mtimeMs < 0) return null;
    entry.mtimeMs = mtimeMs;
  }
  const coverage = value['coverage'];
  if (coverage !== undefined) {
    if (coverage !== 'full' && coverage !== 'partial') return null;
    entry.coverage = coverage;
  }
  const contentUnverified = value['contentUnverified'];
  if (contentUnverified !== undefined) {
    if (typeof contentUnverified !== 'boolean') return null;
    entry.contentUnverified = contentUnverified;
  }
  // 未知字段直接拒绝：报告是对账依据，静默忽略等于让两份报告「看起来相同」。
  if (!hasOnlyKeys(value, [
    'relPath', 'bucket', 'sectionId', 'skipCode', 'sizeBytes', 'mtimeMs', 'coverage', 'contentUnverified',
  ])) return null;
  return entry;
}

/**
 * 解析并校验一份 `report/audit.json`。
 *
 * 只做形状校验（不解释数值、不比较两份报告）：任何一处不符都只返回 `audit-invalid`。
 * 调用方（S6 `--compare` / S5 端点）负责把 code 映射成用户可见文案。
 */
export function parseAuditReport(text: string): ParseAuditReportResult {
  if (typeof text !== 'string' || text.trim() === '') return { ok: false, code: 'audit-invalid' };
  let parsed: unknown;
  try {
    parsed = parseJsonSafe(text);
  } catch {
    // 坏 JSON 与形状不符同码：读取端只需要「这份报告不可用」，不区分细节（也不回显原文）。
    return { ok: false, code: 'audit-invalid' };
  }
  if (!isRecord(parsed)) return { ok: false, code: 'audit-invalid' };

  if (parsed['schemaVersion'] !== 1) return { ok: false, code: 'audit-invalid' };

  const createdAt = parsed['createdAt'];
  if (typeof createdAt !== 'string' || createdAt === '' || Number.isNaN(Date.parse(createdAt))) {
    return { ok: false, code: 'audit-invalid' };
  }
  if (typeof parsed['home'] !== 'string') return { ok: false, code: 'audit-invalid' };
  if (typeof parsed['partial'] !== 'boolean') return { ok: false, code: 'audit-invalid' };
  const partialReason = parsed['partialReason'];
  if (partialReason !== undefined && partialReason !== 'budget') return { ok: false, code: 'audit-invalid' };

  const totals = parsed['totals'];
  if (!isRecord(totals)) return { ok: false, code: 'audit-invalid' };
  if (!isNonNegativeInt(totals['entries']) || !isNonNegativeInt(totals['bytes'])) return { ok: false, code: 'audit-invalid' };
  const unscanned = totals['unscanned'];
  if (!Array.isArray(unscanned) || !unscanned.every((v) => typeof v === 'string')) return { ok: false, code: 'audit-invalid' };

  const buckets = parsed['buckets'];
  if (!isRecord(buckets)) return { ok: false, code: 'audit-invalid' };
  if (!hasOnlyKeys(buckets, BUCKETS)) return { ok: false, code: 'audit-invalid' };
  for (const bucket of BUCKETS) {
    if (!isNonNegativeInt(buckets[bucket])) return { ok: false, code: 'audit-invalid' };
  }

  const sections = parsed['sections'];
  if (!isRecord(sections)) return { ok: false, code: 'audit-invalid' };
  // 每个分区都必须有结论（缺一行 = 报告与当前分区集合不一致 ⇒ 不可对账），未知分区同理。
  if (!hasOnlyKeys(sections, SECTION_IDS)) return { ok: false, code: 'audit-invalid' };
  for (const id of SECTION_IDS) {
    const row = sections[id];
    if (!isRecord(row)) return { ok: false, code: 'audit-invalid' };
    if (typeof row['covered'] !== 'boolean') return { ok: false, code: 'audit-invalid' };
    if (row['partialCoverage'] !== undefined && typeof row['partialCoverage'] !== 'boolean') {
      return { ok: false, code: 'audit-invalid' };
    }
  }

  const rawEntries = parsed['entries'];
  if (!Array.isArray(rawEntries)) return { ok: false, code: 'audit-invalid' };
  const entries: CoverageEntry[] = [];
  for (const raw of rawEntries) {
    const entry = parseEntry(raw);
    if (entry === null) return { ok: false, code: 'audit-invalid' };
    entries.push(entry);
  }

  const report: AuditReport = {
    schemaVersion: 1,
    createdAt,
    home: parsed['home'],
    partial: parsed['partial'],
    ...(partialReason === undefined ? {} : { partialReason }),
    totals: {
      entries: totals['entries'],
      bytes: totals['bytes'],
      unscanned: [...unscanned],
    },
    buckets: {
      covered: buckets['covered'] as number,
      skipped: buckets['skipped'] as number,
      unknown: buckets['unknown'] as number,
      dynamic: buckets['dynamic'] as number,
    },
    sections: Object.fromEntries(
      SECTION_IDS.map((id) => {
        const row = sections[id] as Record<string, unknown>;
        const coverage: AuditSectionCoverage = { covered: row['covered'] as boolean };
        if (row['partialCoverage'] !== undefined) coverage.partialCoverage = row['partialCoverage'] as boolean;
        return [id, coverage];
      }),
    ) as Record<SectionId, AuditSectionCoverage>,
    entries,
  };
  return { ok: true, report };
}
