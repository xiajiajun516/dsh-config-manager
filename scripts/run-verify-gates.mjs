#!/usr/bin/env node
/**
 * 零依赖并发静态门禁运行器（仅使用 Node.js 内建模块）。
 *
 * 动机：`.github/actions/verify/action.yml` 此前将 18 个互不依赖的静态检查与构建步骤
 * 严格串行执行；在 4 vCPU CI runner 上每个单线程 Node/tsc 步骤只吃 1 核，且：
 *   - `npm run check:css` 重复跑了 `npm test` 已执行过的 5 个守卫测试；
 *   - `npm pack` 触发 `scripts.prepare`（`npm run build`），在 `Build` 之后白白二次全量构建。
 *
 * 本脚本只做两件事：
 *   1. 按依赖链并发调度独立门禁（`build` → `bundle-selfcontained` → `pack` 串行成链，
 *      其余独立门禁并行）；
 *   2. 逐门禁打印原始 `duration_ms` 与完整失败日志，任一门禁非零退出即返回 exit 1。
 *
 * 不变量：零跳过、零重试、零允许失败；`VERIFY_GATES` 为唯一清单源，由
 * `tests/ci-workflow-contract.test.ts` 锁定，防止与旧阶梯发生漂移。
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 静态门禁清单（唯一事实源）。
 * - `after`: 可选前置门禁 id；保证严格顺序（例如 `bundle-selfcontained` 等 `build` 完成）。
 * - `weight`: 调度优先级（越高越先启动，降低 LPT 尾延迟）。
 * - `commands`: 顺序执行的命令数组（把 8 个 <150ms 的文档小脚本合入同一槽位，减少冷启竞争）。
 */
export const VERIFY_GATES = Object.freeze([
  Object.freeze({
    id: 'build',
    cost: 'heavy',
    weight: 9,
    commands: Object.freeze(['npm run build']),
  }),
  Object.freeze({
    id: 'bundle-selfcontained',
    cost: 'light',
    after: 'build',
    weight: 8,
    commands: Object.freeze(['node --test src/client/bundle-selfcontained.test.ts']),
  }),
  Object.freeze({
    id: 'pack',
    cost: 'heavy',
    after: 'bundle-selfcontained',
    weight: 7,
    commands: Object.freeze(['npm pack --ignore-scripts --pack-destination ./dist']),
  }),
  Object.freeze({
    id: 'check:architecture',
    cost: 'heavy',
    weight: 10,
    commands: Object.freeze(['npm run check:architecture']),
  }),
  Object.freeze({
    id: 'typecheck',
    cost: 'heavy',
    weight: 8,
    commands: Object.freeze(['npm run typecheck']),
  }),
  Object.freeze({
    id: 'typecheck:tests',
    cost: 'heavy',
    weight: 7,
    commands: Object.freeze(['npm run typecheck:tests']),
  }),
  Object.freeze({
    id: 'docs:lint',
    cost: 'light',
    weight: 5,
    commands: Object.freeze(['npm run docs:lint']),
  }),
  Object.freeze({
    id: 'doc-guards',
    cost: 'light',
    weight: 4,
    commands: Object.freeze([
      'node scripts/check-agents-budget.mjs',
      'node scripts/check-design-format.mjs',
      'node scripts/check-doc-paths.mjs',
      'node scripts/check-plans.mjs',
      'node scripts/check-skills.mjs',
      'node scripts/check-doc-versions.mjs',
      'npm run check:prose',
      'node scripts/audit-agent-context.mjs --check',
    ]),
  }),
  Object.freeze({
    id: 'check:shape',
    cost: 'light',
    weight: 2,
    commands: Object.freeze(['npm run check:shape']),
  }),
  Object.freeze({
    id: 'check-css-orphans',
    cost: 'light',
    weight: 2,
    commands: Object.freeze(['node scripts/check-css-orphans.mjs']),
  }),
  Object.freeze({
    id: 'check:layout',
    cost: 'light',
    weight: 2,
    commands: Object.freeze(['npm run check:layout']),
  }),
]);

function runCommand(command, cwd) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const child = spawn(command, {
      cwd,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    const outChunks = [];
    const errChunks = [];
    child.stdout.on('data', (c) => outChunks.push(c));
    child.stderr.on('data', (c) => errChunks.push(c));
    child.on('error', (err) => {
      resolve({
        command,
        code: 1,
        ms: Math.round(performance.now() - t0),
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: `${Buffer.concat(errChunks).toString('utf8')}\n${String(err)}`,
      });
    });
    child.on('exit', (code) => {
      resolve({
        command,
        code: code ?? 1,
        ms: Math.round(performance.now() - t0),
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
      });
    });
  });
}

async function runGate(gate, cwd) {
  const t0 = performance.now();
  const outputs = [];
  if (gate.id === 'pack') {
    mkdirSync(path.join(cwd, 'dist'), { recursive: true });
  }
  for (const command of gate.commands) {
    const res = await runCommand(command, cwd);
    outputs.push(res);
    if (res.code !== 0) {
      return {
        id: gate.id,
        code: res.code,
        ms: Math.round(performance.now() - t0),
        failedCommand: command,
        outputs,
      };
    }
  }
  return {
    id: gate.id,
    code: 0,
    ms: Math.round(performance.now() - t0),
    failedCommand: null,
    outputs,
  };
}

export function parseConcurrency(argv = process.argv.slice(2)) {
  // tsc v7 已是多线程原生二进制；4 vCPU CI runner 上开 4 并发会让 typecheck/typecheck:tests/build/
  // check:architecture 严重互抢 CPU/内存（实测 ubuntu build 5.0s→15.1s、windows build→21.9s）。
  // maxHeavy 在 <=4 核收敛到 2、高核本机保持 6；light 小脚本允许额外填槽（避免干等重任务）。
  const cores = os.availableParallelism();
  let maxHeavy = cores <= 4 ? Math.max(1, Math.min(cores, 2)) : Math.min(cores, 6);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--concurrency=')) {
      const n = Number(arg.slice('--concurrency='.length));
      if (Number.isInteger(n) && n >= 1) maxHeavy = Math.min(n, 16);
    } else if (arg === '--concurrency' && i + 1 < argv.length) {
      const n = Number(argv[++i]);
      if (Number.isInteger(n) && n >= 1) maxHeavy = Math.min(n, 16);
    }
  }
  return { maxHeavy, maxTotal: Math.max(maxHeavy, Math.min(cores, 4)) };
}

async function main() {
  const { maxHeavy, maxTotal } = parseConcurrency();
  const wallStart = performance.now();

  const pending = new Map(VERIFY_GATES.map((g) => [g.id, g]));
  const done = new Map();
  const running = new Map();
  const results = [];

  await new Promise((resolveAll) => {
    const pump = () => {
      while (running.size < maxTotal) {
        const runningHeavy = [...running.values()].filter((g) => g.cost !== 'light').length;
        const ready = [...pending.values()]
          .filter((g) => {
            if (g.after && !done.has(g.after)) return false;
            if (g.cost !== 'light' && runningHeavy >= maxHeavy) return false;
            return true;
          })
          .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));
        if (ready.length === 0) break;

        const gate = ready[0];
        pending.delete(gate.id);

        // 前置门禁失败时立即标记级联跳过（不掩盖根因失败，整体仍 exit 1）。
        if (gate.after && done.get(gate.after)?.code !== 0) {
          const skipped = {
            id: gate.id,
            code: -1,
            ms: 0,
            failedCommand: `skipped (dependency ${gate.after} failed)`,
            outputs: [],
          };
          done.set(gate.id, skipped);
          results.push(skipped);
          continue;
        }

        running.set(gate.id, gate);
        runGate(gate, ROOT).then((res) => {
          running.delete(gate.id);
          done.set(gate.id, res);
          results.push(res);
          const tag = res.code === 0 ? 'PASS' : 'FAIL';
          console.log(`[verify-gates] ${tag} ${res.id.padEnd(22)} ${String(res.ms).padStart(6)} ms`);
          if (pending.size === 0 && running.size === 0) resolveAll();
          else pump();
        });
      }
      if (pending.size === 0 && running.size === 0) resolveAll();
    };
    pump();
  });

  const wallMs = Math.round(performance.now() - wallStart);
  const failed = results.filter((r) => r.code !== 0);
  console.log(`[verify-gates] total wall_ms=${wallMs} (maxHeavy=${maxHeavy}, maxTotal=${maxTotal}, gates=${VERIFY_GATES.length}, failed=${failed.length})`);

  for (const r of failed) {
    if (r.code === -1) {
      console.error(`\n--- SKIP ${r.id}: ${r.failedCommand} ---`);
      continue;
    }
    console.error(`\n--- FAIL ${r.id} (exit=${r.code}, cmd=${r.failedCommand}) ---`);
    const last = r.outputs[r.outputs.length - 1];
    if (last?.stdout) console.error(last.stdout.trimEnd());
    if (last?.stderr) console.error(last.stderr.trimEnd());
  }

  if (failed.length > 0) process.exit(1);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
