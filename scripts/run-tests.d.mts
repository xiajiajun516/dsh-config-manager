export interface ParsedArgs {
  profile: boolean;
  compileCache: boolean;
  workers: number;
  shards: number;
  childTimeoutMs: number;
  realFsync: boolean;
  forwarded: string[];
  passthrough: boolean;
}

export interface TestJobDescriptor {
  kind: 'isolated' | 'shard';
  label: string;
  weight: number;
  files: string[];
}

export interface TapSummary {
  tests: number;
  suites: number;
  pass: number;
  fail: number;
  cancelled: number;
  skipped: number;
  todo: number;
  durationMs: number;
}

export interface SlowTestEntry {
  name: string;
  ms: number;
}

export const DEFAULT_ISOLATED_ALLOWLIST: ReadonlySet<string>;
export const REAL_FSYNC_ALLOWLIST: ReadonlySet<string>;
export const DEFAULT_FILE_WEIGHTS: ReadonlyMap<string, number>;
export function parseArgs(argv: string[]): ParsedArgs;
export function discoverTestFiles(root?: string, dirs?: string[]): string[];
export function partitionFiles(
  files: string[],
  allowlist?: ReadonlySet<string>,
): { isolated: string[]; pooled: string[] };
export function buildShards(
  files: string[],
  workerCount: number,
  weights?: ReadonlyMap<string, number>,
): string[][];
export function estimateShardWeight(
  files: string[],
  weights?: ReadonlyMap<string, number>,
): number;
export function runWithConcurrency<T, R>(
  items: T[],
  maxConcurrent: number,
  workerFn: (item: T, index: number) => Promise<R>,
): Promise<R[]>;
export function loadTimings(filePath?: string): Record<string, number>;
export function saveTimings(
  prev: Record<string, number>,
  recorded: Record<string, number>,
  filePath?: string,
): void;
export function mergeTimingWeights(
  baseWeights: ReadonlyMap<string, number>,
  recordedMs: Record<string, number>,
): Map<string, number>;
export function buildJobPlan(
  isolated: string[],
  shards: string[][],
  weights?: ReadonlyMap<string, number>,
): TestJobDescriptor[];
export function parseTapSummary(output: string): TapSummary;
export function aggregateSummaries(summaries: TapSummary[]): TapSummary;
export function parseTopSlowTests(output: string, limit?: number): SlowTestEntry[];
