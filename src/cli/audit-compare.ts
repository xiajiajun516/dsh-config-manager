/**
 * 两份 `report/audit.json` 的对比（计划 §3d / D6）—— **纯函数、零 I/O、零 node 依赖**。
 *
 * 四桶（计划的 `missing`/`resized` 在这里统一成 `removed`/`changed`，见 `docs` 报告）：
 *  - `added`：只在右侧报告里出现的路径（右机多出来的）；
 *  - `removed`：只在左侧报告里出现的路径（左机有、右机没有）；
 *  - `changed`：两侧都有，且差异**可证** —— 结构字段（bucket / sectionId / skipCode / coverage）
 *    不同，或文件尺寸不同，或两侧摘要都比过且不相等；
 *  - `unchanged`：两侧都有且没有可证差异；
 *  - `unknowns`：内容判不了的条目，逐条点名（`no-hash` = 同尺寸但没有摘要，`no-size` = 缺尺寸）。
 *
 * 三条口径（为什么这么判）：
 *  ① **`mtime` 不参与判定**：跨机核对时解压不会还原 mtime、`atomic-write` 也不还原，
 *     拿它当判据会把每台机器都报成 `changed`（计划 §3o RT18-1 同一结论）；
 *  ② **同尺寸需要摘要**：体检不读字节（`contentUnverified` 恒 true），所以「尺寸相同 ⇒ 内容相同」
 *     不成立。只有两侧都有摘要（`--deep` 导出的侧车）时才判 `changed`，否则进 `unknowns`
 *     并明确写「无摘要，无法判内容」（计划 §3h / RT15-2：绝不冒充 changed）；
 *  ③ **尺寸不同即可证**：这是观察得到的事实，不必等摘要 —— 它归 `changed`，摘要只补「同尺寸」这一档。
 */
import type { AuditReport } from '../schema/audit-report.ts';
import type { CoverageBucket, CoverageEntry, SkipCode } from '../schema/coverage-map.ts';
import type { SectionId } from '../schema/types.ts';

/** 对比行里对某一侧的摘要（不回指原报告对象，避免调用方误改） */
export interface CompareRow {
  relPath: string;
  bucket: CoverageBucket;
  sectionId?: SectionId;
  skipCode?: SkipCode;
  coverage?: 'full' | 'partial';
  sizeBytes?: number;
  /** 该侧是否提供了内容摘要（决定这一行能不能进 `changed` 的 content 档） */
  hasHash: boolean;
}

/** 差异原因（顺序 = 输出顺序；`size` / `content` 是内容档，其余是结构档） */
export type CompareChangeReason = 'bucket' | 'section' | 'skip' | 'coverage' | 'size' | 'content';

/** 一条「变了」的明细 */
export interface CompareChangedRow {
  relPath: string;
  reasons: CompareChangeReason[];
  left: CompareRow;
  right: CompareRow;
}

/** 一条「内容判不了」的明细 */
export interface CompareUnknownRow {
  relPath: string;
  code: 'no-hash' | 'no-size';
  note: string;
}

/** 四桶 + 未知明细（`counts` 供机器读，行本身供人读） */
export interface AuditCompareResult {
  added: CompareRow[];
  removed: CompareRow[];
  changed: CompareChangedRow[];
  unchanged: string[];
  unknowns: CompareUnknownRow[];
  counts: { added: number; removed: number; changed: number; unchanged: number; unknown: number };
  /** 两侧摘要的可用条数：0 表示这份对比完全没有内容判定力（`changed` 只能靠尺寸与结构） */
  hashes: { left: number; right: number };
}

/** 摘要表（`relPath` → 小写十六进制摘要）；缺键或空串都按「这一侧没摘要」处理 */
export type AuditHashMap = Readonly<Record<string, string>>;

/** 对比入参里的可选项（摘要只能由 `--deep` 或包内 checksums 提供） */
export interface CompareOptions {
  leftHashes?: AuditHashMap | undefined;
  rightHashes?: AuditHashMap | undefined;
}

const REASON_ORDER: readonly CompareChangeReason[] = ['bucket', 'section', 'skip', 'coverage', 'size', 'content'];

function hashOf(map: AuditHashMap | undefined, relPath: string): string | undefined {
  if (map === undefined) return undefined;
  const value = map[relPath];
  if (typeof value !== 'string') return undefined;
  const norm = value.trim().toLowerCase();
  return norm === '' ? undefined : norm;
}

function rowOf(entry: CoverageEntry, hasHash: boolean): CompareRow {
  const row: CompareRow = { relPath: entry.relPath, bucket: entry.bucket, hasHash };
  if (entry.sectionId !== undefined) row.sectionId = entry.sectionId;
  if (entry.skipCode !== undefined) row.skipCode = entry.skipCode;
  if (entry.coverage !== undefined) row.coverage = entry.coverage;
  if (entry.sizeBytes !== undefined) row.sizeBytes = entry.sizeBytes;
  return row;
}

function byRelPath(left: { relPath: string }, right: { relPath: string }): number {
  return left.relPath < right.relPath ? -1 : left.relPath > right.relPath ? 1 : 0;
}

/**
 * 对比两份体检报告。
 *
 * `left` = 基线（较早的机器 / 较早的报告），`right` = 现状。`added` 因此是「右有左无」，
 * 与 `git diff` 的直觉一致（新出现的路径）。
 */
export function compareAuditReports(left: AuditReport, right: AuditReport, options: CompareOptions = {}): AuditCompareResult {
  const leftHashes = options.leftHashes;
  const rightHashes = options.rightHashes;
  const leftByPath = new Map<string, CoverageEntry>();
  for (const entry of left.entries) leftByPath.set(entry.relPath, entry);
  const rightByPath = new Map<string, CoverageEntry>();
  for (const entry of right.entries) rightByPath.set(entry.relPath, entry);

  const added: CompareRow[] = [];
  const removed: CompareRow[] = [];
  const changed: CompareChangedRow[] = [];
  const unchanged: string[] = [];
  const unknowns: CompareUnknownRow[] = [];
  let leftHashCount = 0;
  let rightHashCount = 0;

  // 只统计「两侧都出现过」的摘要：单侧摘要对判定没有意义，但计数要如实反映两侧可用量。
  for (const entry of left.entries) if (hashOf(leftHashes, entry.relPath) !== undefined) leftHashCount += 1;
  for (const entry of right.entries) if (hashOf(rightHashes, entry.relPath) !== undefined) rightHashCount += 1;

  for (const [relPath, rightEntry] of rightByPath) {
    const leftEntry = leftByPath.get(relPath);
    if (leftEntry === undefined) {
      added.push(rowOf(rightEntry, hashOf(rightHashes, relPath) !== undefined));
      continue;
    }
    const leftHash = hashOf(leftHashes, relPath);
    const rightHash = hashOf(rightHashes, relPath);
    const leftRow = rowOf(leftEntry, leftHash !== undefined);
    const rightRow = rowOf(rightEntry, rightHash !== undefined);

    const reasons = new Set<CompareChangeReason>();
    if (leftEntry.bucket !== rightEntry.bucket) reasons.add('bucket');
    if (leftEntry.sectionId !== rightEntry.sectionId) reasons.add('section');
    if (leftEntry.skipCode !== rightEntry.skipCode) reasons.add('skip');
    if (leftEntry.coverage !== rightEntry.coverage) reasons.add('coverage');

    // 内容档：只在「这一行是文件」时才有意义（目录 / 结构行 / 跳过行没有尺寸可比）。
    // 判据是「有尺寸或有摘要」而不是 bucket —— 未归属分区的真实文件同样要能判内容。
    const leftSize = leftEntry.sizeBytes;
    const rightSize = rightEntry.sizeBytes;
    const isFile = leftSize !== undefined || rightSize !== undefined || leftHash !== undefined || rightHash !== undefined;
    if (leftHash !== undefined && rightHash !== undefined) {
      if (leftHash !== rightHash) reasons.add('content');
    } else if (isFile) {
      if (leftSize !== undefined && rightSize !== undefined) {
        // 尺寸不同 = 字节不同（可证）；尺寸相同又没有摘要 = 判不了，进「未知」而不是冒充 changed。
        if (leftSize !== rightSize) reasons.add('size');
        else {
          unknowns.push({
            relPath,
            code: 'no-hash',
            note: '同尺寸但两侧都没有内容摘要（--deep 未开启或未导出侧车），无法判内容',
          });
        }
      } else if (leftSize !== undefined || rightSize !== undefined) {
        unknowns.push({ relPath, code: 'no-size', note: '至少一侧缺尺寸（结构行或读不出），无法比内容' });
      }
    }

    if (reasons.size === 0) {
      unchanged.push(relPath);
      continue;
    }
    const ordered = REASON_ORDER.filter((reason) => reasons.has(reason));
    changed.push({ relPath, reasons: ordered, left: leftRow, right: rightRow });
  }

  for (const [relPath, leftEntry] of leftByPath) {
    if (rightByPath.has(relPath)) continue;
    removed.push(rowOf(leftEntry, hashOf(leftHashes, relPath) !== undefined));
  }

  added.sort(byRelPath);
  removed.sort(byRelPath);
  changed.sort(byRelPath);
  unchanged.sort();
  unknowns.sort(byRelPath);

  return {
    added,
    removed,
    changed,
    unchanged,
    unknowns,
    counts: {
      added: added.length,
      removed: removed.length,
      changed: changed.length,
      unchanged: unchanged.length,
      unknown: unknowns.length,
    },
    hashes: { left: leftHashCount, right: rightHashCount },
  };
}
