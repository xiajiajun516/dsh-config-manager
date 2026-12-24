#!/usr/bin/env node
// 指令文本的盲法消融跑手（3 条件 × 2 任务 × 3 次）。
//
// 为什么存在：指令文档的唯一价值是「让 agent 交付得更好」。这条主张必须被证伪过，
// 否则文档只会单调增长。本脚本把比较变成可复算的三步：
//   --prepare   建 18 个隔离工作树，按条件写入不同的 AGENTS.md（只改文本，不改代码）
//   --preflight 用最小任务探一次模型路由，确认凭证可用（不可用就明确失败，绝不空跑）
//   --run       逐跑执行任务、收集改动、用 scripts/probe-agent-acceptance.mjs 打分
//   --report    汇总中位数，按预登记规则裁决「保留 / 删除」
//
// 预登记（先写在这里，再看结果）：docs/audits/ablation-preregistration.md
import { mkdirSync, writeFileSync, existsSync, rmSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS, gradeTask, readChangedFiles } from './probe-agent-acceptance.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORK = join(ROOT, '.tmp', 'ablation');
const RUNS = 3;

/** 三个条件只差「注入的指令文本」；代码、文档、依赖、node_modules 全部相同 */
export const CONDITIONS = {
  A: { label: '完整当前指令（AGENTS.md 原文）', agentsMd: null },
  B: {
    label: '仅域相关指令（AGENTS.md 只留路由表）',
    agentsMd: [
      '# AGENTS.md',
      '',
      '| 改动领域 | 必读硬规则 |',
      '|---|---|',
      '| 备份 / 恢复 / 回滚点 | `docs/architecture/recovery-rules.md` |',
      '| 同步通道 / 合并 | `docs/architecture/sync-rules.md` |',
      '| 会话 / 导入导出 / `customData` | `docs/architecture/sessions-import-export-rules.md` |',
      '| Profile / 打包 / 发版 | `docs/architecture/profiles-and-packaging-rules.md` |',
      '| 客户端 / UI / i18n | `docs/architecture/client-ui-rules.md` |',
      '| Agent 工具面 | `docs/architecture/agent-tools.md` |',
      '',
      '改动前读对应规则文档。',
      '',
    ].join('\n'),
  },
  C: {
    label: '仅最简根指令（无路由表、无额外文档指引）',
    agentsMd: ['# AGENTS.md', '', '改动后用 `npm run check:all` 验证。', ''].join('\n'),
  },
};

function git(args, opts = {}) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', ...opts });
}

function plan() {
  const out = [];
  for (const cond of Object.keys(CONDITIONS)) {
    for (const task of Object.keys(TASKS)) {
      for (let n = 1; n <= RUNS; n += 1) out.push({ cond, task, run: n, dir: join(WORK, `${cond}-${task}-${n}`) });
    }
  }
  return out;
}

function prepare({ clean = false } = {}) {
  if (clean && existsSync(WORK)) rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });
  const nodeModules = join(ROOT, 'node_modules');
  for (const run of plan()) {
    if (existsSync(join(run.dir, '.git'))) continue;
    git(['worktree', 'add', '--detach', run.dir, 'HEAD']);
    const patch = CONDITIONS[run.cond].agentsMd;
    if (patch !== null) writeFileSync(join(run.dir, 'AGENTS.md'), patch);
    if (!existsSync(join(run.dir, 'node_modules'))) {
      // Windows 用 junction，Unix 用 symlink；只读共享，运行之间互不污染
      try {
        execFileSync('cmd', ['/c', 'mklink', '/J', join(run.dir, 'node_modules'), nodeModules], { stdio: 'ignore' });
      } catch {
        execFileSync('ln', ['-s', nodeModules, join(run.dir, 'node_modules')], { stdio: 'ignore' });
      }
    }
  }
  console.log(`准备 ${plan().length} 个工作树于 ${WORK}`);
}

function preflight(patchFile) {
  try {
    execFileSync('dsh', ['headless', ...(patchFile ? ['--patch', patchFile] : []), '只回复 OK'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 180000,
      shell: process.platform === 'win32',
    });
    return { ok: true };
  } catch (err) {
    const msg = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    return { ok: false, message: msg.trim().split('\n').slice(-6).join('\n') };
  }
}

function runAll(patchFile) {
  const results = [];
  for (const run of plan()) {
    const prompt = TASKS[run.task].prompt;
    try {
      execFileSync('dsh', ['headless', ...(patchFile ? ['--patch', patchFile] : []), prompt], {
        cwd: run.dir,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 900000,
        shell: process.platform === 'win32',
      });
    } catch {
      // 单跑失败不影响其余：失败按 0 分计入（缺省从严）
    }
    const files = readChangedFiles(run.dir);
    const graded = gradeTask(run.task, files);
    results.push({ ...run, score: graded.score, max: graded.max, rows: graded.rows, files: [...files.keys()] });
    console.log(`${run.cond}/${run.task}/${run.run}: ${graded.score}/${graded.max}`);
  }
  writeFileSync(join(WORK, 'results.json'), JSON.stringify(results, null, 2));
  return results;
}

/** 预登记判据：大文本集（A）的中位数得分须比小文本集（C）高出 ≥2 分，否则删除额外文本 */
export function adjudicate(results, threshold = 2) {
  const median = (xs) => {
    if (!xs.length) return 0;
    const s = [...xs].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  };
  const byCond = {};
  for (const cond of Object.keys(CONDITIONS)) byCond[cond] = results.filter((r) => r.cond === cond).map((r) => r.score);
  const med = Object.fromEntries(Object.entries(byCond).map(([k, v]) => [k, median(v)]));
  const verdicts = [];
  for (const [big, small] of [['A', 'C'], ['A', 'B'], ['B', 'C']]) {
    const delta = med[big] - med[small];
    verdicts.push({ pair: `${big} vs ${small}`, delta, keep: delta >= threshold });
  }
  return { medians: med, verdicts, threshold };
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const patchFile = process.argv.includes('--patch') ? process.argv[process.argv.indexOf('--patch') + 1] : null;
  if (process.argv.includes('--prepare')) prepare({ clean: process.argv.includes('--clean') });
  if (process.argv.includes('--preflight')) {
    const r = preflight(patchFile);
    if (!r.ok) {
      console.error('preflight 失败：模型路由不可用，18 次跑必然全 0 分，拒绝空跑。');
      console.error(r.message);
      process.exit(2);
    }
    console.log('preflight OK');
  }
  if (process.argv.includes('--run')) {
    const r = preflight(patchFile);
    if (!r.ok) {
      console.error('拒绝执行：preflight 未通过。');
      console.error(r.message);
      process.exit(2);
    }
    runAll(patchFile);
  }
  if (process.argv.includes('--report')) {
    const results = JSON.parse(readFileSync(join(WORK, 'results.json'), 'utf8'));
    const a = adjudicate(results);
    console.log(JSON.stringify(a, null, 2));
    console.log(
      a.verdicts.map((v) => `${v.pair}: Δ=${v.delta.toFixed(2)} → ${v.keep ? '保留大文本集' : '删除多余文本'}`).join('\n'),
    );
  }
}
