#!/usr/bin/env node
/**
 * 零依赖分片 Worker 测试运行器（仅使用 Node.js 内建模块 + node:test）。
 *
 * 动机：全量 `node --test` 默认为每个文件启动独立进程（899 次冷启 + 重复 ESM/TS 解析）。本脚本：
 *   1. 对存在进程全局副作用（process.env / process.exit / mock.module / mock.timers）的
 *      白名单文件保留 `--test-isolation=process` 独立进程；
 *   2. 其余测试按域亲和分组 + LPT 权重均衡分配到 W = min(availableParallelism, 16) 个
 *      常驻 worker，每个 worker 运行 `node --test --test-isolation=none` 复用模块图；
 *   3. 启用 `NODE_COMPILE_CACHE`（独立于 TEMP/TMP，绝不改动系统 TEMP 口径）；
 *   4. 透传单文件 / node --test 过滤参数（如 `npm test -- path/to/foo.test.ts`）。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIMINGS_FILE = process.env.DSH_TEST_TIMINGS_FILE || path.join(ROOT, '.tmp', 'test-timings.json');
const NO_FSYNC_PRELOAD_URL = pathToFileURL(path.join(ROOT, 'tests', 'helpers', 'register-no-fsync-io.mts')).href;

/** 单条测试慢用例告警阈值（ms）：超过即在汇总日志显性暴露，防止长尾悄悄回流。 */
export const SLOW_TEST_THRESHOLD_MS = 3_000;

/** 涉及真实 fsync 持久性契约、永不注入非 fsync 测试 IO 适配器的测试文件。 */
export const REAL_FSYNC_ALLOWLIST = new Set([
  'src/utils/atomic-write.test.ts',
  'src/utils/env-lock.test.ts',
]);

/** 必须独立进程隔离的测试文件（process.env / process.exit / mock.module / mock.timers）。 */
export const DEFAULT_ISOLATED_ALLOWLIST = new Set([
  'src/security/security.test.ts',
  'src/utils/env-lock.test.ts',
  'src/utils/proxy.test.ts',
  'src/utils/atomic-write.test.ts',
  'src/sync/v2/providers/git-workdir-recovery.test.ts',
  'src/client/run-store.test.ts',
  'src/sync/git/git-transport.test.ts',
  'tests/route/sync-status-budget.test.ts',
  'src/core/engine-locale.test.ts',
  // 以下 5 个文件使用根级 test.after(...) 覆写 globalThis.fetch / XMLHttpRequest，
  // 在 --test-isolation=none 下会泄漏到同分片后续文件。
  'src/client/common/infra/http.test.ts',
  'src/client/market/market-api.test.ts',
  'src/client/sync/sync-api.test.ts',
  'src/ui/i18n.test.ts',
  'tests/client/api-restore.test.ts',
  // 4/4 次跨分片运行中，含 autosync-scheduler.test.ts 的分片均在末尾挂起退出；单独隔离验证。
  'src/sync/autosync-scheduler.test.ts',
]);

/** 静态相对权重（用于 LPT 先放重文件，降低尾延迟；随 --profile 实测调优）。 */
export const DEFAULT_FILE_WEIGHTS = new Map([
  ['src/core/rollback-point.test.ts', 36],
  ['src/sync/sync-engine.test.ts', 16],
  ['src/core/rollback-ledger.test.ts', 24],
  ['src/adapters/sessions.test.ts', 28],
  ['src/core/backup-verify.test.ts', 14],
  ['src/sync/v2/engine/restore-batch.test.ts', 14],
  ['src/sync/v2/engine/executor.test.ts', 10],
  ['src/sync/v2/engine/remote-commit-tree-source.test.ts', 10],
  ['src/sync/v2/providers/git-pinned-tree-view.test.ts', 10],
  ['src/sync/v2/providers/write-guard.test.ts', 10],
  ['src/sync/v2/providers/git-committed-tree.test.ts', 10],
  ['src/sync/v2/providers/git-shared-branch.test.ts', 8],
  ['src/sync/v2/namespace/api.test.ts', 8],
  ['src/sync/v2/providers/git-shared-branch-recovery.test.ts', 8],
  ['src/sync/v2/providers/git-provider.test.ts', 8],
  ['src/sync/v2/providers/git-byte-transparency.test.ts', 8],
  ['tests/integration/sync-v2-golden-path.test.ts', 8],
  ['src/sync/v2/namespace/multi-channel.test.ts', 6],
  ['src/sync/workdir/v2-workdir.test.ts', 10],
  ['src/sync/v2/engine/decrypt-only.test.ts', 8],
  ['src/sync/v2/providers/git-connect-errors.test.ts', 6],
  ['src/sync/v2/engine/eol-conflict-repair.test.ts', 6],
  ['src/routes/sync-v2.test.ts', 8],
  ['src/sync/v2/namespace/git.test.ts', 5],
  ['src/sync/v2/providers/observe-git.test.ts', 5],
  ['tests/conformance/sync-v2-api.test.ts', 6],
  ['src/sync/v2/namespace/branch-wiring.test.ts', 5],
  ['src/sync/v2/engine/runtime.test.ts', 12],
  ['src/sync/v2/engine/integrity-gate.test.ts', 8],
  ['src/sync/v2/engine/conflict-state-machine.test.ts', 14],
  ['src/cli/web/web.test.ts', 8],
  ['src/sync/v2/state/task-queue.test.ts', 8],
  ['src/core/rollback-cross-session.test.ts', 8],
  ['src/core/session-stream.test.ts', 10],
  ['tests/route/consult-consistency.test.ts', 20],
  ['tests/conformance/git-real-contract.test.ts', 32],
  ['src/sync/v2/coordinator/queue-recovery-multiprocess.test.ts', 10],
  ['tests/sync-v2-dual-process-lock.test.ts', 10],
  ['tests/route/export-lock.test.ts', 8],
  ['tests/cli/backup-lock.test.ts', 8],
  ['src/sync/v2/state/queue-lock.test.ts', 6],
  ['src/core/phase4-crash-injection.test.ts', 8],
  // 隔离文件权重（仅用于统一队列 LPT 排序，让重隔离任务 t=0 优先启动）
  ['src/sync/v2/providers/git-workdir-recovery.test.ts', 24],
  ['src/utils/env-lock.test.ts', 20],
  ['src/sync/git/git-transport.test.ts', 18],
  ['src/security/security.test.ts', 12],
  ['src/utils/proxy.test.ts', 8],
  ['src/utils/atomic-write.test.ts', 7],
  ['tests/route/sync-status-budget.test.ts', 6],
  ['src/client/run-store.test.ts', 5],
  ['src/core/engine-locale.test.ts', 4],
]);

function toPosixRel(filePath) {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function parseArgs(argv) {
  let profile = false;
  // Windows 上 NODE_COMPILE_CACHE 实测反而拖慢模块加载（150 文件 +39%）并引发大量内核态争用，默认仅非 Windows 启用。
  let compileCache = process.platform !== 'win32';
  let workers = Math.min(os.availableParallelism(), 16);
  let shards = null;
  let childTimeoutMs = 180_000;
  let realFsync = false;
  const forwarded = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--profile') {
      profile = true;
    } else if (arg === '--compile-cache') {
      compileCache = true;
    } else if (arg === '--no-compile-cache') {
      compileCache = false;
    } else if (arg === '--real-fsync') {
      realFsync = true;
    } else if (arg.startsWith('--workers=')) {
      const n = Number(arg.slice('--workers='.length));
      if (Number.isInteger(n) && n >= 1) workers = Math.min(n, 64);
    } else if (arg === '--workers' && i + 1 < argv.length) {
      const n = Number(argv[++i]);
      if (Number.isInteger(n) && n >= 1) workers = Math.min(n, 64);
    } else if (arg.startsWith('--shards=')) {
      const n = Number(arg.slice('--shards='.length));
      if (Number.isInteger(n) && n >= 1) shards = Math.min(n, 128);
    } else if (arg === '--shards' && i + 1 < argv.length) {
      const n = Number(argv[++i]);
      if (Number.isInteger(n) && n >= 1) shards = Math.min(n, 128);
    } else if (arg.startsWith('--child-timeout-ms=')) {
      const n = Number(arg.slice('--child-timeout-ms='.length));
      if (Number.isInteger(n) && n >= 1000) childTimeoutMs = n;
    } else if (arg === '--child-timeout-ms' && i + 1 < argv.length) {
      const n = Number(argv[++i]);
      if (Number.isInteger(n) && n >= 1000) childTimeoutMs = n;
    } else {
      forwarded.push(arg);
    }
  }
  // 4 核 CI runner（如 windows-latest）若按 workers 分片，单分片会塞入约 223 个文件并易触发子进程超时与尾延迟失衡。
  const shardCount = shards ?? Math.max(workers, 16);
  return { profile, compileCache, workers, shards: shardCount, childTimeoutMs, realFsync, forwarded, passthrough: forwarded.length > 0 };
}

export function discoverTestFiles(root = ROOT, dirs = ['src', 'tests']) {
  const out = [];
  function walk(absDir) {
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'lib') continue;
      const abs = path.join(absDir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.name.endsWith('.test.ts')) out.push(toPosixRel(path.relative(root, abs)));
    }
  }
  for (const d of dirs) walk(path.join(root, d));
  out.sort();
  return out;
}

export function partitionFiles(files, allowlist = DEFAULT_ISOLATED_ALLOWLIST) {
  const isolated = [];
  const pooled = [];
  const normalizedAllow = new Set([...allowlist].map(toPosixRel));
  for (const raw of files) {
    const rel = toPosixRel(raw);
    if (normalizedAllow.has(rel)) isolated.push(rel);
    else pooled.push(rel);
  }
  isolated.sort();
  pooled.sort();
  return { isolated, pooled };
}

function domainKeyOf(rel) {
  const parts = toPosixRel(rel).split('/');
  if (parts.length >= 3) return `${parts[0]}/${parts[1]}/${parts[2]}`;
  if (parts.length >= 2) return `${parts[0]}/${parts[1]}`;
  return parts[0] ?? '';
}

/**
 * 域亲和 + LPT 均衡分片：
 *  - 先按权重降序放置重文件（weight >= 4），确保跨 worker 打散尾延迟；
 *  - 其余轻文件按域分组，优先塞入「当前已有该域且负载最轻」的 worker，减少重复 ESM 解析。
 */
export function buildShards(files, workerCount, weights = DEFAULT_FILE_WEIGHTS) {
  const count = Math.max(1, Math.min(workerCount, Math.max(1, files.length)));
  const shards = Array.from({ length: count }, () => []);
  const loads = new Array(count).fill(0);
  const shardDomains = Array.from({ length: count }, () => new Set());

  const heavy = [];
  const lightByDomain = new Map();

  for (const raw of files) {
    const rel = toPosixRel(raw);
    const w = weights.get(rel) ?? 1;
    if (w >= 4) {
      heavy.push({ rel, w });
    } else {
      const dom = domainKeyOf(rel);
      let list = lightByDomain.get(dom);
      if (!list) {
        list = [];
        lightByDomain.set(dom, list);
      }
      list.push({ rel, w });
    }
  }

  heavy.sort((a, b) => b.w - a.w || a.rel.localeCompare(b.rel));
  for (const item of heavy) {
    let best = 0;
    for (let i = 1; i < count; i++) {
      if (loads[i] < loads[best]) best = i;
    }
    shards[best].push(item.rel);
    loads[best] += item.w;
    shardDomains[best].add(domainKeyOf(item.rel));
  }

  const domainGroups = [...lightByDomain.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  for (const [dom, items] of domainGroups) {
    items.sort((a, b) => a.rel.localeCompare(b.rel));
    // Prefer the least-loaded shard overall; small groups stay together for module-graph reuse.
    const totalW = items.reduce((s, x) => s + x.w, 0);
    if (totalW <= 18) {
      let best = 0;
      for (let i = 1; i < count; i++) {
        if (loads[i] < loads[best]) best = i;
      }
      for (const item of items) shards[best].push(item.rel);
      loads[best] += totalW;
      shardDomains[best].add(dom);
    } else {
      for (const item of items) {
        let best = 0;
        for (let i = 1; i < count; i++) {
          const scoreI = loads[i] - (shardDomains[i].has(dom) ? 1.5 : 0);
          const scoreB = loads[best] - (shardDomains[best].has(dom) ? 1.5 : 0);
          if (scoreI < scoreB) best = i;
        }
        shards[best].push(item.rel);
        loads[best] += item.w;
        shardDomains[best].add(dom);
      }
    }
  }

  return shards.filter((s) => s.length > 0);
}

export function parseTapSummary(output) {
  const grab = (key) => {
    const re = new RegExp(`^[ℹ#]\\s+${key}\\s+([0-9.]+)\\s*$`, 'gm');
    let last = 0;
    let m;
    while ((m = re.exec(output)) !== null) last = Number(m[1]);
    return last;
  };
  return {
    tests: grab('tests'),
    suites: grab('suites'),
    pass: grab('pass'),
    fail: grab('fail'),
    cancelled: grab('cancelled'),
    skipped: grab('skipped'),
    todo: grab('todo'),
    durationMs: grab('duration_ms'),
  };
}

export function aggregateSummaries(summaries) {
  const total = { tests: 0, suites: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0, durationMs: 0 };
  for (const s of summaries) {
    total.tests += s.tests;
    total.suites += s.suites;
    total.pass += s.pass;
    total.fail += s.fail;
    total.cancelled += s.cancelled;
    total.skipped += s.skipped;
    total.todo += s.todo;
    if (s.durationMs > total.durationMs) total.durationMs = s.durationMs;
  }
  return total;
}

export function parseTopSlowTests(output, limit = 30) {
  const items = [];
  for (const line of output.split(/\r?\n/)) {
    const m = line.match(/^\s*[✔✖⊘]\s+(.*?)\s+\(([0-9.]+)ms\)\s*$/);
    if (m) items.push({ name: m[1], ms: Number(m[2]) });
  }
  items.sort((a, b) => b.ms - a.ms);
  return items.slice(0, limit);
}

/** 返回超过阈值（默认 3000ms）的慢用例列表，供 CI 日志显性暴露长尾回流。 */
export function findSlowTests(tests, thresholdMs = SLOW_TEST_THRESHOLD_MS) {
  return tests
    .filter((t) => typeof t.ms === 'number' && t.ms >= thresholdMs)
    .sort((a, b) => b.ms - a.ms);
}

function makeChildEnv(compileCache) {
  const env = { ...process.env };
  if (compileCache && !env.NODE_COMPILE_CACHE) {
    env.NODE_COMPILE_CACHE = path.join(os.tmpdir(), `dsh-cm-compile-cache-${process.versions.node}`);
  }
  return env;
}

function runNodeTestChild(args, env, label, timeoutMs = 180_000, useNoFsync = false) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const nodeArgs = useNoFsync
      ? ['--import', NO_FSYNC_PRELOAD_URL, '--test', '--test-reporter=spec', ...args]
      : ['--test', '--test-reporter=spec', ...args];
    const child = spawn(process.execPath, nodeArgs, {
      cwd: ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const outChunks = [];
    const errChunks = [];
    let settled = false;
    let timedOut = false;
    const timer = timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
          if (!settled) {
            settled = true;
            const out = Buffer.concat(outChunks).toString('utf8');
            const err = Buffer.concat(errChunks).toString('utf8');
            const tail = out.split(/\r?\n/).slice(-30).join('\n');
            resolve({
              label,
              code: 124,
              ms: Math.round(performance.now() - t0),
              stdout: out,
              stderr: `[TIMEOUT after ${timeoutMs}ms]\n--- stdout tail ---\n${tail}\n--- stderr ---\n${err}`,
            });
          }
        }, timeoutMs)
      : null;
    if (timer && typeof timer.unref === 'function') timer.unref();
    child.stdout.on('data', (c) => outChunks.push(c));
    child.stderr.on('data', (c) => errChunks.push(c));
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve({
        label,
        code: 1,
        ms: Math.round(performance.now() - t0),
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: `${Buffer.concat(errChunks).toString('utf8')}\n${String(err)}`,
      });
    });
    child.on('exit', (code) => {
      if (timer) clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve({
        label,
        code: timedOut ? 124 : (code ?? 1),
        ms: Math.round(performance.now() - t0),
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
      });
    });
  });
}

function extractFailureOutput(stdout, stderr) {
  const idx = stdout.indexOf('✖ failing tests:');
  if (idx >= 0) return `${stdout.slice(idx)}\n${stderr}`.trim();
  const lines = stdout.split(/\r?\n/).filter((l) => /^\s*✖/.test(l) || /AssertionError|Error:/.test(l));
  return [...lines.slice(-40), stderr].filter(Boolean).join('\n').trim();
}

export function estimateShardWeight(files, weights = DEFAULT_FILE_WEIGHTS) {
  let sum = 0;
  for (const raw of files) {
    sum += weights.get(toPosixRel(raw)) ?? 1;
  }
  return sum;
}

/**
 * 统一并发池：对所有隔离任务与分片任务施加同一个 `maxConcurrent` 上限，
 * 避免 Windows NTFS / Defender 在 `workers + isolated.length` 过订阅下产生严重争用。
 */
export async function runWithConcurrency(items, maxConcurrent, workerFn) {
  const limit = Math.max(1, Math.min(maxConcurrent, Math.max(1, items.length)));
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: limit }, async () => {
    for (;;) {
      const idx = next++;
      if (idx >= items.length) return;
      results[idx] = await workerFn(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

/** 从 `.tmp/test-timings.json` 读取上次各隔离文件实测耗时（仅用于 LPT 排序，不缓存结果）。 */
export function loadTimings(filePath = TIMINGS_FILE) {
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const clean = {};
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) clean[k] = v;
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveTimings(prev, recorded, filePath = TIMINGS_FILE) {
  try {
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, `${JSON.stringify({ ...prev, ...recorded }, null, 2)}\n`, 'utf8');
  } catch { /* 计时文件写入失败不影响测试结论 */ }
}

/** 将实测耗时（ms）合并进权重表（500ms ≈ 权重 1，未记录文件回落静态权重）。 */
export function mergeTimingWeights(baseWeights, recordedMs) {
  const merged = new Map(baseWeights);
  for (const [rawKey, ms] of Object.entries(recordedMs)) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) continue;
    const key = toPosixRel(rawKey);
    merged.set(key, Math.max(1, Math.round(ms / 500)));
  }
  return merged;
}

/** 构建统一 LPT 任务队列（按预估权重降序排列，重任务 t=0 先启动）。 */
export function buildJobPlan(isolated, shards, weights = DEFAULT_FILE_WEIGHTS) {
  const jobs = [];
  for (const raw of isolated) {
    const file = toPosixRel(raw);
    jobs.push({
      kind: 'isolated',
      label: `isolated:${file}`,
      weight: weights.get(file) ?? 2,
      files: [file],
    });
  }
  shards.forEach((files, idx) => {
    jobs.push({
      kind: 'shard',
      label: `shard-${idx + 1}(${files.length})`,
      weight: estimateShardWeight(files, weights),
      files,
    });
  });
  jobs.sort((a, b) => b.weight - a.weight || a.label.localeCompare(b.label));
  return jobs;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const env = makeChildEnv(opts.compileCache);

  if (opts.passthrough) {
    const touchesRealFsync = opts.forwarded.some((arg) => REAL_FSYNC_ALLOWLIST.has(toPosixRel(arg)));
    const useNoFsync = !opts.realFsync && !touchesRealFsync;
    const nodeArgs = useNoFsync
      ? ['--import', NO_FSYNC_PRELOAD_URL, '--test', ...opts.forwarded]
      : ['--test', ...opts.forwarded];
    const res = await new Promise((resolve) => {
      const child = spawn(process.execPath, nodeArgs, {
        cwd: ROOT,
        env,
        stdio: 'inherit',
      });
      child.on('exit', (code) => resolve(code ?? 1));
      child.on('error', () => resolve(1));
    });
    process.exit(res);
  }

  const start = performance.now();
  const prevTimings = loadTimings();
  const effectiveWeights = mergeTimingWeights(DEFAULT_FILE_WEIGHTS, prevTimings);
  const allFiles = discoverTestFiles(ROOT);
  const { isolated, pooled } = partitionFiles(allFiles);
  const shards = buildShards(pooled, opts.shards, effectiveWeights);
  const jobs = buildJobPlan(isolated, shards, effectiveWeights);

  const results = await runWithConcurrency(jobs, opts.workers, (job) => {
    if (job.kind === 'isolated') {
      const useNoFsync = !opts.realFsync && !REAL_FSYNC_ALLOWLIST.has(job.files[0]);
      return runNodeTestChild([job.files[0]], env, job.label, opts.childTimeoutMs, useNoFsync);
    }
    return runNodeTestChild(['--test-isolation=none', ...job.files], env, job.label, opts.childTimeoutMs, !opts.realFsync);
  });
  const wallMs = performance.now() - start;

  const summaries = [];
  const allTests = [];
  const recordedTimings = {};
  let failedChildren = 0;

  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const j = jobs[i];
    if (j.kind === 'isolated' && r.code === 0) {
      recordedTimings[j.files[0]] = r.ms;
    }
    const s = parseTapSummary(r.stdout);
    summaries.push(s);
    allTests.push(...parseTopSlowTests(r.stdout, opts.profile ? 40 : 10).map((t) => ({ ...t, source: r.label })));
    if (r.code !== 0 || s.fail > 0) {
      failedChildren++;
      console.error(`\n--- FAIL ${r.label} (exit=${r.code}, ${r.ms}ms) ---`);
      console.error(extractFailureOutput(r.stdout, r.stderr));
    }
  }

  const total = aggregateSummaries(summaries);
  total.durationMs = wallMs;
  allTests.sort((a, b) => b.ms - a.ms);

  if (failedChildren === 0 && total.fail === 0 && total.cancelled === 0) {
    saveTimings(prevTimings, recordedTimings);
  }

  if (opts.profile) {
    const shardResults = results
      .map((r, i) => ({ r, j: jobs[i] }))
      .filter((x) => x.j.kind === 'shard')
      .map((x) => x.r)
      .sort((a, b) => a.ms - b.ms);
    const isoResults = results
      .map((r, i) => ({ r, j: jobs[i] }))
      .filter((x) => x.j.kind === 'isolated')
      .map((x) => x.r)
      .sort((a, b) => b.ms - a.ms);
    const shardTimes = shardResults.map((r) => r.ms);
    console.log('\n=== PROFILE ===');
    console.log(
      `files=${allFiles.length} (pooled=${pooled.length} in ${shards.length} shards, isolated=${isolated.length}, workers=${opts.workers})`,
    );
    if (shardTimes.length > 0) {
      console.log(
        `shards ms: min=${shardTimes[0]} med=${shardTimes[Math.floor(shardTimes.length / 2)]} max=${shardTimes[shardTimes.length - 1]}`,
      );
      for (const r of shardResults.slice(-5).reverse()) {
        console.log(`  slow ${r.label}: ${r.ms}ms`);
      }
    }
    console.log('isolated files:');
    for (const r of isoResults) {
      console.log(`  ${r.label}: ${r.ms}ms`);
    }
    console.log('top 30 slowest tests:');
    for (const t of allTests.slice(0, 30)) {
      console.log(`  ${(t.ms / 1000).toFixed(2).padStart(6)}s  [${t.source}] ${t.name.slice(0, 100)}`);
    }
    console.log('===============\n');
  } else if (results.length > 0) {
    const topJobs = [...results]
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 5)
      .map((r) => `${r.label} ${(r.ms / 1000).toFixed(1)}s`)
      .join(' | ');
    console.log(`ℹ top5_jobs ${topJobs}`);
    if (allTests.length > 0) {
      const topTests = allTests
        .slice(0, 5)
        .map((t) => `${t.name.slice(0, 40)} ${(t.ms / 1000).toFixed(2)}s`)
        .join(' | ');
      console.log(`ℹ top5_tests ${topTests}`);
      const slow = findSlowTests(allTests);
      if (slow.length > 0) {
        console.log(
          `ℹ slow_tests_over_${SLOW_TEST_THRESHOLD_MS}ms count=${slow.length} ` +
            slow.slice(0, 10).map((t) => `[${t.source}] ${(t.ms / 1000).toFixed(2)}s`).join(' | '),
        );
      }
    }
  }

  console.log(`ℹ tests ${total.tests}`);
  console.log(`ℹ suites ${total.suites}`);
  console.log(`ℹ pass ${total.pass}`);
  console.log(`ℹ fail ${total.fail}`);
  console.log(`ℹ cancelled ${total.cancelled}`);
  console.log(`ℹ skipped ${total.skipped}`);
  console.log(`ℹ todo ${total.todo}`);
  console.log(`ℹ duration_ms ${total.durationMs.toFixed(4)}`);

  if (failedChildren > 0 || total.fail > 0 || total.cancelled > 0) {
    process.exit(1);
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
