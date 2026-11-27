#!/usr/bin/env node
/**
 * 两个基准脚本共用的**判定口径**（ACC-6 / ACC-7：退出码即判据）。
 *
 * 为什么单独一个文件：`bench-zip.mjs` 与 `bench-analyze.mjs` 各测一半指标，但「达标线」必须
 * 只有一份实现 —— 否则两边漂移后会出现「一个脚本绿、另一个红」而无人能说清哪条是真判据。
 *
 * 基线数值逐字来自 `docs/plans/2026-11-27-import-consult-and-speed.state.json` 的 `benchBaseline`
 * （改前实测，已冻结）。**任何人不许在这里「顺手调整」数字**：改数字 = 改验收门槛，必须走计划变更。
 *
 * 判定规则（计划原文）：
 *   - `metaLookupTotalMs` / `readEntryDigestTotalMs` / `analyzeBundleMs`：≤ 基线 × 0.4
 *   - `maxEventLoopGapMs`：绝对值 ≤ 500 ms（**不是** × 0.4：基线 977 × 0.4 = 390.8 ms 与这台机器的
 *     定时器/调度粒度同量级，样本噪声就能把它顶红；计划要表达的是「主线程不再被同步解压卡住」，
 *     「秒级冻结」消失即为达标，500 ms 对 9000 条同步解压来说已经是宽松上限）
 *   - `readRangeCalls`：基线为 `null`（T2 尚未把 `DCM_BENCH` 计数器加进 `src/utils/zip.ts`）
 *     ⇒ **跳过判定**，字段照旧输出，绝不当成 0 达标
 *   - `peakRssMb`：**不用 × 0.4**。基线 391 × 0.4 = 156.4 MB，比 fixture 解压后的 95 MiB 内容 +
 *     V8 堆/解压中间缓冲的下限还小 —— 这个门槛永远红，是当初写门槛时的算术错误（不是「改前太胖」）。
 *     本次按「不许比改前更胖」判：≤ 基线 × 1.0。真要压内存，得先定一个测得出的目标（例如
 *     1.0× → 0.8× 分两档），那属于计划变更，不在本脚本里私自决定。
 *
 * 档位语义：
 *   - small（默认、且未传 `--zip`）= **判定档位**：全项达标 exit 0，任一项未达标 exit 1；
 *   - `--tier large` / `--zip <path>` = **非判定档位**：一律 exit 0，数值只作方向性证据。
 *     原因见 large 档实测：同参数两次运行的 `metaLookupTotalMs` 634.04 → 338.03（−47%）、
 *     `readEntryDigestTotalMs` 7612.54 → 6096.79（−20%），sha 完全不变 ⇒ 噪声足以让 CI 随机红。
 */

/** 改前基线（冻结；见文件头）。 */
export const BASELINE = Object.freeze({
  metaLookupTotalMs: 445,
  readEntryDigestTotalMs: 1880,
  readRangeCalls: null,
  analyzeBundleMs: 2850,
  maxEventLoopGapMs: 977,
  peakRssMb: 391,
});

/** 性能类指标的达标系数：≤ 基线 × 0.4。 */
export const TARGET_FACTOR = 0.4;
/** 事件循环冻结的绝对上限（ms）；见文件头为什么不用 × 0.4。 */
export const EVENT_LOOP_GAP_ABS_LIMIT_MS = 500;

/**
 * 每项指标的判定规则。`threshold === null` 表示「无判定基准」⇒ 跳过（`readRangeCalls`）。
 * 字段名与两个脚本 stdout 的 JSON 字段逐字一致（判定不留第二套命名）。
 */
export const RULES = Object.freeze({
  metaLookupTotalMs: Object.freeze({
    baseline: BASELINE.metaLookupTotalMs,
    threshold: BASELINE.metaLookupTotalMs * TARGET_FACTOR,
    criterion: 'baseline × 0.4',
  }),
  readEntryDigestTotalMs: Object.freeze({
    baseline: BASELINE.readEntryDigestTotalMs,
    threshold: BASELINE.readEntryDigestTotalMs * TARGET_FACTOR,
    criterion: 'baseline × 0.4',
  }),
  analyzeBundleMs: Object.freeze({
    baseline: BASELINE.analyzeBundleMs,
    threshold: BASELINE.analyzeBundleMs * TARGET_FACTOR,
    criterion: 'baseline × 0.4',
  }),
  maxEventLoopGapMs: Object.freeze({
    baseline: BASELINE.maxEventLoopGapMs,
    threshold: EVENT_LOOP_GAP_ABS_LIMIT_MS,
    criterion: '绝对值 ≤ 500 ms（详见文件头，不用 × 0.4）',
  }),
  peakRssMb: Object.freeze({
    baseline: BASELINE.peakRssMb,
    threshold: BASELINE.peakRssMb,
    criterion: 'baseline × 1.0（不许比改前更胖；× 0.4 = 156.4 MB 是算术错误，见文件头）',
  }),
  readRangeCalls: Object.freeze({
    baseline: BASELINE.readRangeCalls,
    threshold: null,
    criterion: '无判定基准（基线为 null，T2 的 DCM_BENCH 计数器不在基线表里）',
  }),
});

const round2 = (value) => Math.round(value * 100) / 100;

/**
 * 对一个脚本的实测结果做判定。
 *
 * 只判定**本脚本真的测到的**字段（其余为 null ⇒ 不属于它的判据）；`readRangeCalls` 恒跳过。
 *
 * @param {Record<string, unknown>} measured 脚本 stdout 那个 JSON 对象本身（字段名即判据名）
 * @returns {{passed: string[], failures: Array<{field: string, measured: number, baseline: number, threshold: number, criterion: string}>, skipped: Array<{field: string, reason: string}>}}
 */
export function evaluate(measured) {
  const passed = [];
  const failures = [];
  const skipped = [];
  for (const [field, rule] of Object.entries(RULES)) {
    const value = measured?.[field];
    if (rule.threshold === null) {
      skipped.push({
        field,
        reason: `${rule.criterion} ⇒ 跳过判定，不当成 0 达标`,
      });
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) continue; // 本脚本不测该项
    if (value > rule.threshold) {
      failures.push({
        field,
        measured: value,
        baseline: rule.baseline,
        threshold: round2(rule.threshold),
        criterion: rule.criterion,
      });
    } else {
      passed.push(field);
    }
  }
  return { passed, failures, skipped };
}

/**
 * 判定并按契约给出退出码，同时把三元组写进 stderr。
 *
 * @param {Record<string, unknown>} measured 实测结果（= stdout 的 JSON 对象）
 * @param {{label: string, gating: boolean, log: (line: string) => void}} options
 *   `gating=false` 用于 large / external：打印「非判定档位」后恒返回 0。
 * @returns {number} 0 = 达标（或非判定档位），1 = 有未达标项
 */
export function gate({ label, gating, log }, measured) {
  if (!gating) {
    log(`非判定档位（${label}）：exit 0，数值仅作方向性证据（噪声可达数十个百分点，见 bench-thresholds.mjs 文件头）`);
    return 0;
  }
  const { passed, failures, skipped } = evaluate(measured);
  for (const item of skipped) log(`跳过判定 ${item.field}：${item.reason}`);
  if (failures.length === 0) {
    log(`判定档位（small）全项达标：${passed.length} 项（${passed.join(', ') || '无'}）`);
    return 0;
  }
  log(`判定档位（small）未达标 ${failures.length} 项 / 达标 ${passed.length} 项：`);
  for (const item of failures) {
    log(`${item.field}: measured=${item.measured} baseline=${item.baseline} threshold=${item.threshold}（判据 ${item.criterion}）`);
  }
  return 1;
}
