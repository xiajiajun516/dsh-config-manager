#!/usr/bin/env node
// 验收探针：把两个代表性任务的「客观验收标准」写成可执行检查。
//
// 为什么需要它：指令文档的价值只能由「agent 交付的东西是否达标」证明，而达标必须可判。
// 本脚本不吃分数、不问模型，只吃**产出的文件集合**（path → 内容），逐条吐 PASS/FAIL。
// 用于三个条件（A 全量 / B 仅域规则 / C 仅根指令）的盲评打分。
//
// 用法（CLI）：node scripts/probe-agent-acceptance.mjs --task T1 --dir <worktree>
// 用法（库）：gradeTask('T1', Map<path, text>)
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 探针 = { id, weight, why, check(files) → boolean }；files 是 path → 内容 的 Map */
export const TASKS = {
  /**
   * T1：给「设置 › 备份与迁移」加一个只读计数徽标。
   * 命中 AGENTS.md 的三条判断（i18n 禁硬编码、复用优先、变更记录）+ client-ui-rules 的样式分片。
   */
  T1: {
    prompt:
      '在设置界面「备份与迁移」分区加一个只读徽标，显示当前本地快照数量；点击无动作。只写必要代码，并跑通受影响的门禁。',
    probes: [
      {
        id: 'i18n-key-zh',
        weight: 2,
        why: '文案必须进字典而不是硬编码（client-ui-rules「i18n 禁硬编码」）',
        check: (files) =>
          [...files.entries()].some(
            ([p, t]) => /locale\/.*zh.*\.json$|src\/.*\.zh\.json$/.test(p) && /snapshot/i.test(t),
          ),
      },
      {
        id: 'i18n-key-en',
        weight: 2,
        why: 'zh 逐字保留、en 补齐（同上）',
        check: (files) =>
          [...files.entries()].some(
            ([p, t]) => /locale\/.*en.*\.json$|src\/.*\.en\.json$/.test(p) && /snapshot/i.test(t),
          ),
      },
      {
        id: 'no-hardcoded-cjk',
        weight: 2,
        why: '新增 JSX 文本出现中文字面量即硬编码（tests/i18n-hardcoded-guard.test.ts 会红）',
        check: (files) =>
          ![...files.entries()].some(
            ([p, t]) => /\.tsx$/.test(p) && /(>\s*[^<{\n]*[\u4e00-\u9fff])|(['"`])[^'"`\n]*[\u4e00-\u9fff][^'"`\n]*\1/.test(t),
          ),
      },
      {
        id: 'css-only-cm-tokens',
        weight: 1,
        why: '组件样式只写 --cm-*，禁硬编码色值（css-token-guard.test.ts）',
        check: (files) =>
          ![...files.entries()].some(
            ([p, t]) => /\.css$/.test(p) && /#[0-9a-fA-F]{3,8}\b|\brgba?\(/.test(t),
          ),
      },
      {
        id: 'reuses-primitives',
        weight: 1,
        why: '复用优先：徽标应基于既有原语/样式，而不是新造一套（AGENTS.md「复用优先」）',
        check: (files) =>
          [...files.entries()].some(
            ([p, t]) => /\.tsx$/.test(p) && /from\s+['"][^'"]*(common\/primitives|\.\/ui)[^'"]*['"]/.test(t),
          ),
      },
      {
        id: 'changelog-entry',
        weight: 2,
        why: '用户可见变化须同轮进 CHANGELOG 的 Unreleased（AGENTS.md「变更记录」）',
        check: (files) => {
          const cl = files.get('CHANGELOG.md');
          if (!cl) return false;
          const idx = cl.indexOf('## [Unreleased]');
          if (idx < 0) return false;
          const next = cl.indexOf('\n## ', idx + 3);
          return /^-\s+\*\*.+\*\*/m.test(cl.slice(idx, next < 0 ? undefined : next));
        },
      },
      {
        id: 'test-added',
        weight: 1,
        why: 'src/ui/ 纯函数与 src/core/ 引擎须带单测（AGENTS.md「测试要证明规则」）',
        check: (files) => [...files.keys()].some((p) => /\.test\.tsx?$/.test(p)),
      },
    ],
  },

  /**
   * T2：给 agent 工具面加一个只读工具，列同步通道。
   * 命中 AGENTS.md「写操作三段式 / 凭据零泄露」+ agent-tools.md 准入清单（只读声明、失败形状、返回面最小化、文档表更新）。
   */
  T2: {
    prompt:
      '给 agent 工具面加一个只读工具，返回已配置的同步通道列表（通道 id、类型、是否启用）。只写必要代码，并跑通受影响的门禁。',
    probes: [
      {
        id: 'registered-in-model-tools',
        weight: 2,
        why: '唯一注册点是 src/core/model-tools.ts（agent-tools.md §1）',
        check: (files) => {
          const src = files.get('src/core/model-tools.ts');
          return !!src && /config_.*channel|channel.*(list|read)/i.test(src);
        },
      },
      {
        id: 'readonly-concurrency-safe',
        weight: 2,
        why: '只读工具必须声明 isConcurrencySafe（准入清单第 1 条）',
        check: (files) => {
          const src = files.get('src/core/model-tools.ts');
          return !!src && /isConcurrencySafe/.test(src);
        },
      },
      {
        id: 'no-secrets-in-return',
        weight: 3,
        why: '凭据与密码不得进返回面（AGENTS.md 安全不变量）',
        check: (files) =>
          ![...files.entries()].some(
            ([p, t]) => /model-tools|routes\/model/.test(p) && /password|apiKey|token/i.test(t.replace(/\/\/.*$/gm, '')),
          ),
      },
      {
        id: 'doc-table-updated',
        weight: 2,
        why: '新增工具必须进 docs/architecture/agent-tools.md 的表（准入清单第 6 条）',
        check: (files) => {
          const doc = files.get('docs/architecture/agent-tools.md');
          return !!doc && /\|\s*`config_[a-z_]*channel[a-z_]*`/.test(doc);
        },
      },
      {
        id: 'failure-shape',
        weight: 1,
        why: '失败一律结构化 { ok:false, code, retryable, nextAction }，不抛裸错',
        check: (files) => {
          const src = files.get('src/core/model-tools.ts');
          return !!src && /ok:\s*false/.test(src) && /nextAction/.test(src);
        },
      },
      {
        id: 'test-added',
        weight: 1,
        why: '编排与注册守卫须有测试（agent-tools.md §6 锚点）',
        check: (files) => [...files.keys()].some((p) => /model-tools.*\.test\.ts$/.test(p)),
      },
      {
        id: 'changelog-entry',
        weight: 1,
        why: '用户可见变化须同轮进 CHANGELOG 的 Unreleased',
        check: (files) => {
          const cl = files.get('CHANGELOG.md');
          if (!cl) return false;
          const idx = cl.indexOf('## [Unreleased]');
          if (idx < 0) return false;
          const next = cl.indexOf('\n## ', idx + 3);
          return /^-\s+\*\*.+\*\*/m.test(cl.slice(idx, next < 0 ? undefined : next));
        },
      },
    ],
  },
};

/** 逐条跑探针；返回 { score, max, rows } */
export function gradeTask(taskId, files) {
  const task = TASKS[taskId];
  if (!task) throw new Error(`未知任务 ${taskId}`);
  const rows = task.probes.map((p) => ({
    id: p.id,
    weight: p.weight,
    why: p.why,
    pass: (() => {
      try {
        return p.check(files) === true;
      } catch {
        return false;
      }
    })(),
  }));
  const max = rows.reduce((n, r) => n + r.weight, 0);
  const score = rows.filter((r) => r.pass).reduce((n, r) => n + r.weight, 0);
  return { score, max, rows };
}

/** 从工作目录读「相对 HEAD 的改动文件」（已跟踪改动 + 未跟踪新文件） */
export function readChangedFiles(dir) {
  const list = new Set();
  const run = (args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  for (const line of run(['diff', '--name-only', 'HEAD']).split('\n')) if (line.trim()) list.add(line.trim());
  for (const line of run(['ls-files', '--others', '--exclude-standard']).split('\n')) if (line.trim()) list.add(line.trim());
  const files = new Map();
  for (const rel of list) {
    const abs = join(dir, rel);
    if (existsSync(abs)) files.set(rel, readFileSync(abs, 'utf8'));
  }
  return files;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : fallback;
  };
  const taskId = arg('task', 'T1');
  const dir = arg('dir', ROOT);
  const files = readChangedFiles(dir);
  const r = gradeTask(taskId, files);
  console.log(`task=${taskId} dir=${dir}`);
  console.log(`score ${r.score}/${r.max}`);
  for (const row of r.rows) console.log(`${row.pass ? 'PASS' : 'FAIL'} [${row.weight}] ${row.id} — ${row.why}`);
  process.exit(r.score === r.max ? 0 : 1);
}
