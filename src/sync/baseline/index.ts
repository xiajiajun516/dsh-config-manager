/**
 * 基线健康度的出口（`src/sync/baseline/` 的唯一入口）。
 *
 * 为什么收进子目录：`check-layout` 的棘轮对 `src/sync` 平铺文件数只许降不许增
 * （`scripts/check-layout.mjs` 的 `LEGACY_FLAT` 里 `sync: 142`，且注释写明本目录「只登记不切割」
 * —— 不动既有平铺文件，只给新模块一个归属）。
 *
 * 纯函数、零 I/O：判定要能脱离引擎与盘面单独测（issue #178）。
 */
export {
  BASELINE_STALE_MIN_ROUNDS,
  evaluateBaselineStaleness,
  type BaselineStaleness,
  type BaselineStalenessInput,
  type BaselineStalenessSummary,
  type StaleSection,
  type UnlandedRound,
} from './staleness.ts'
