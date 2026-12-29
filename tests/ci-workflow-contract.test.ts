/**
 * CI 校验阶梯的**唯一性**护栏（tech-debt #17 的防复发门禁）。
 *
 * 背景：ci.yml（PR / 主干门禁）与 publish.yml（发版）原本各自维护同一套 run 步骤，
 * 新增一条检查要改两处，漏一处就出现「PR 有门禁、发版没有」或反向的漂移 —— 而漂移本身
 * **不会有任何报错**：只是某条流水线少跑一道闸，绿色依旧。现在阶梯只存在于
 * `.github/actions/verify/action.yml`，两条流水线各写一行 `uses: ./.github/actions/verify`。
 *
 * 本文件把「只此一份」钉死：
 *  1. 三个 workflow（ci.yml / ci-macos.yml / publish.yml）都必须经这个共享 action 校验，且都在 checkout 之后（本地 action 需要工作区）；
 *  2. 阶梯命令**不得**回流到任一 workflow 的 run 步骤（回流 = #17 复发，失败消息点名命令与位置）；
 *  3. action 必须是 composite，19 条 run 与下面的 `LADDER` **逐字相等**，每步都有 `shell: bash`，
 *     且不夹带 if / env / working-directory（带上就说明调用方语义混进了共享层）；
 *  4. publish.yml 仍保留它的 4 件发版专属事，且顺序仍是「Update npm → 阶梯 → Tag guard →
 *     Release notes guard → Publish」（Update npm 要早于 install，三个 guard 要早于 publish）；
 *  5. ci.yml 只跑 ubuntu + windows 硬门禁；macOS 观察项在独立的 ci-macos.yml（仅 schedule /
 *     workflow_dispatch，不再进入 PR / push 门禁）—— 它同样必须经共享 action 校验。
 *  6. ci.yml 有 PR 专属的源分支命名门禁（只跑 pull_request，传 `github.head_ref`），
 *     publish.yml 没有（发版没有 PR 源分支语义；门禁不进共享阶梯）。
 *
 * 变异验证（任一改动必须让本文件红灯）：把 `npm run typecheck` 复制回 ci.yml 的 run 步骤；
 * 删掉 action 里的 Package tarball；把 publish.yml 的 Tag guard 挪到 npm publish 之后。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';

const { VERIFY_GATES } = (await import(new URL('../scripts/run-verify-gates.mjs', import.meta.url).href)) as {
  VERIFY_GATES: ReadonlyArray<{ id: string; cost: string; after?: string; commands: readonly string[] }>;
};

const repoRoot = path.resolve(import.meta.dirname, '..');
const WORKFLOWS_DIR = path.join(repoRoot, '.github', 'workflows');
const ACTION_FILE = path.join(repoRoot, '.github', 'actions', 'verify', 'action.yml');
const SHARED_ACTION = './.github/actions/verify';

interface WorkflowStep {
  name?: string;
  uses?: string;
  run?: string;
  shell?: string;
  if?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
  'working-directory'?: string;
}

interface WorkflowJob {
  name?: string;
  'runs-on'?: string | string[];
  steps?: WorkflowStep[];
  strategy?: { matrix?: { include?: Array<{ os?: string; experimental?: boolean }> } };
}

interface WorkflowFile {
  on?: Record<string, unknown>;
  jobs?: Record<string, WorkflowJob>;
}

interface ActionMeta {
  runs?: { using?: string; steps?: WorkflowStep[] };
}

/** 共享 action 的顶层步骤（顺序 = 执行顺序，run 文本 = 逐字比对基准）。 */
const ACTION_STEPS: ReadonlyArray<{ step: string; run: string }> = [
  { step: 'Install dependencies', run: 'npm ci --legacy-peer-deps' },
  { step: 'Test', run: 'npm test' },
  { step: 'Verify static gates, build, bundle guard, and pack', run: 'node scripts/run-verify-gates.mjs' },
];

/**
 * 并发静态门禁的**唯一事实源**（与 `scripts/run-verify-gates.mjs` 的 `VERIFY_GATES` 逐字对齐）。
 * 注意：`check:css` 的 5 个测试文件已在 `npm test` 里跑过，故只留非重叠的 `check-css-orphans.mjs`；
 * `npm pack` 显式加 `--ignore-scripts` 跳过已在 `build` 跑过的 `scripts.prepare` 二次构建。
 */
const EXPECTED_GATE_COMMANDS: ReadonlyArray<{ id: string; after?: string; commands: readonly string[] }> = [
  { id: 'build', commands: ['npm run build'] },
  { id: 'bundle-selfcontained', after: 'build', commands: ['node --test src/client/bundle-selfcontained.test.ts'] },
  { id: 'pack', after: 'bundle-selfcontained', commands: ['npm pack --ignore-scripts --pack-destination ./dist'] },
  { id: 'check:architecture', commands: ['npm run check:architecture'] },
  { id: 'typecheck', commands: ['npm run typecheck'] },
  { id: 'typecheck:tests', commands: ['npm run typecheck:tests'] },
  { id: 'docs:lint', commands: ['npm run docs:lint'] },
  {
    id: 'doc-guards',
    commands: [
      'node scripts/check-agents-budget.mjs',
      'node scripts/check-design-format.mjs',
      'node scripts/check-doc-paths.mjs',
      'node scripts/check-plans.mjs',
      'node scripts/check-skills.mjs',
      'node scripts/check-doc-versions.mjs',
      'npm run check:prose',
      'node scripts/audit-agent-context.mjs --check',
    ],
  },
  { id: 'check:shape', commands: ['npm run check:shape'] },
  { id: 'check-css-orphans', commands: ['node scripts/check-css-orphans.mjs'] },
  { id: 'check:layout', commands: ['npm run check:layout'] },
];

/**
 * 回流探测用的**片段**（不是整条命令）：整条复制会被完整匹配漏掉，
 * 而 `npm run typecheck -- --watch` 这种改写应该照样算回流。
 */
const LADDER_TOKENS: readonly string[] = [
  'npm ci',
  'npm run typecheck',
  'npm test',
  'check:architecture',
  'check:shape',
  'npm run build',
  'bundle-selfcontained.test.ts',
  'check-agents-budget',
  'check-design-format',
  'docs:lint',
  'check-doc-paths',
  'check-plans',
  'check-skills',
  'check-doc-versions',
  'check:prose',
  'audit-agent-context',
  'check:css',
  'check-css-orphans',
  'check:layout',
  'npm pack',
  'run-verify-gates.mjs',
];

function loadYaml<T>(file: string): T {
  return yaml.load(readFileSync(file, 'utf8')) as T;
}

type WorkflowFileName = 'ci.yml' | 'ci-macos.yml' | 'publish.yml';

const VERIFY_WORKFLOWS: readonly WorkflowFileName[] = ['ci.yml', 'ci-macos.yml', 'publish.yml'];

function workflowPath(file: WorkflowFileName): string {
  return path.join(WORKFLOWS_DIR, file);
}

/** 取出唯一的 job（三个 workflow 都是单 job），附带 job 键名用于报错定位。 */
function soloJob(file: WorkflowFileName): { jobKey: string; job: WorkflowJob; steps: WorkflowStep[] } {
  const wf = loadYaml<WorkflowFile>(workflowPath(file));
  const entries = Object.entries(wf.jobs ?? {});
  assert.equal(entries.length, 1, `${file} 应只有一个 job（矩阵在同一 job 内跑），实际 ${entries.length} 个`);
  const only = entries[0];
  assert.ok(only, `${file} 的 jobs 为空`);
  const [jobKey, job] = only;
  const steps = job.steps ?? [];
  assert.ok(steps.length > 0, `${file}#${jobKey} 没有任何 steps`);
  return { jobKey, job, steps };
}

/** 按 name 子串定位步骤；返回 -1 表示不存在。 */
function indexOfStep(steps: WorkflowStep[], namePart: string): number {
  return steps.findIndex((s) => (s.name ?? '').includes(namePart));
}

test('C-1 三个 workflow 都经共享 action 校验，且都在 checkout 之后', () => {
  for (const file of VERIFY_WORKFLOWS) {
    const { jobKey, steps } = soloJob(file);
    const checkoutAt = indexOfStep(steps, 'Checkout');
    const verifyAt = steps.findIndex((s) => s.uses === SHARED_ACTION);
    assert.ok(verifyAt >= 0, `${file}#${jobKey} 必须有一个步骤 uses: ${SHARED_ACTION}`);
    assert.ok(checkoutAt >= 0, `${file}#${jobKey} 缺少 Checkout 步骤`);
    assert.ok(
      checkoutAt < verifyAt,
      `${file}#${jobKey} 的共享 action 必须在 Checkout 之后（本地 action 与工作区都靠 checkout 落到盘上）`,
    );
  }
});

test('C-2 阶梯命令不得回流到任一 workflow（#17 复发探测）', () => {
  const leaks: string[] = [];
  for (const file of VERIFY_WORKFLOWS) {
    const { jobKey, steps } = soloJob(file);
    for (const step of steps) {
      if (typeof step.run !== 'string') continue;
      for (const token of LADDER_TOKENS) {
        if (step.run.includes(token)) {
          leaks.push(`「${token}」回流到 ${file}#${jobKey}/${step.name ?? '(未命名 step)'}`);
        }
      }
    }
  }
  assert.deepEqual(
    leaks,
    [],
    `阶梯命令只允许出现在 .github/actions/verify/action.yml；发现回流：\n  ${leaks.join('\n  ')}`,
  );
});

test('C-3 共享 action 是 composite，3 条顶层步骤与 VERIFY_GATES 逐字相等且每步 shell: bash', () => {
  const meta = loadYaml<ActionMeta>(ACTION_FILE);
  const steps = meta.runs?.steps ?? [];
  assert.equal(meta.runs?.using, 'composite', 'action.yml 的 runs.using 必须是 composite');
  assert.deepEqual(
    steps.map((s) => s.run),
    ACTION_STEPS.map((l) => l.run),
    'action.yml 的 run 步骤必须与 ACTION_STEPS 逐字相等（顺序也一致）——ACTION_STEPS 是唯一事实源',
  );
  assert.deepEqual(
    steps.map((s) => s.name),
    ACTION_STEPS.map((l) => l.step),
    'action.yml 的步骤名必须与 ACTION_STEPS 对应（报错与 CI 日志靠名字对齐）',
  );
  assert.deepEqual(
    VERIFY_GATES.map((g) => ({
      id: g.id,
      ...(g.after ? { after: g.after } : {}),
      commands: [...g.commands],
    })),
    EXPECTED_GATE_COMMANDS.map((g) => ({
      id: g.id,
      ...(g.after ? { after: g.after } : {}),
      commands: [...g.commands],
    })),
    'scripts/run-verify-gates.mjs 的 VERIFY_GATES 必须与 EXPECTED_GATE_COMMANDS 逐字相等',
  );
  for (const [i, step] of steps.entries()) {
    assert.equal(
      step.shell,
      'bash',
      `action.yml 第 ${i + 1} 步「${step.name}」缺少 shell: bash（composite 的 run 步骤必须显式声明 shell）`,
    );
    for (const key of ['if', 'env', 'working-directory'] as const) {
      assert.equal(
        step[key],
        undefined,
        `action.yml 第 ${i + 1} 步「${step.name}」带了 ${key}：调用方语义不许混进共享阶梯`,
      );
    }
  }
});

test('C-4 publish.yml 仍保留 4 件发版专属事，且顺序不变', () => {
  const { jobKey, steps } = soloJob('publish.yml');
  const at = {
    updateNpm: indexOfStep(steps, 'Update npm to latest'),
    verify: steps.findIndex((s) => s.uses === SHARED_ACTION),
    tagGuard: indexOfStep(steps, 'Tag guard'),
    notesGuard: indexOfStep(steps, 'Release notes guard'),
    publish: indexOfStep(steps, 'Publish to npm'),
  };
  for (const [key, index] of Object.entries(at)) {
    assert.ok(index >= 0, `publish.yml#${jobKey} 缺少「${key}」步骤（发版专属步骤不许被搬进共享 action）`);
  }
  // npm trusted publishing 需要 npm >= 11.5.1，必须先升级再 install。
  assert.ok(at.updateNpm < at.verify, 'publish.yml 的 Update npm 必须在共享 action（含 npm ci）之前');
  // 两道 guard 与 publish 的相对顺序：npm 同版本不可重发，任何前置门禁掉了都会留下半成品。
  assert.ok(at.verify < at.tagGuard, 'publish.yml 的 Tag guard 必须在共享 action 之后');
  assert.ok(at.tagGuard < at.notesGuard, 'publish.yml 的 Release notes guard 必须在 Tag guard 之后');
  assert.ok(at.notesGuard < at.publish, 'publish.yml 的 Publish to npm 必须在两道 guard 之后');
});

test('C-5 ci.yml 只跑 ubuntu+windows 硬门禁 + cache: npm；macOS 在独立观察 workflow', () => {
  const { jobKey, job, steps } = soloJob('ci.yml');
  const include = job.strategy?.matrix?.include ?? [];
  const osList = include.map((row) => row.os);
  assert.deepEqual(
    osList,
    ['ubuntu-latest', 'windows-latest'],
    `ci.yml#${jobKey} 的平台矩阵变了：PR / 主干门禁只允许 ubuntu + windows（macOS 观察项在 ci-macos.yml）`,
  );
  assert.equal(
    include.some((row) => row.experimental === true),
    false,
    'ci.yml 不得再保留 experimental 条目（macOS 观察项已拆到 ci-macos.yml，不做「允许失败」）',
  );

  const setupAt = indexOfStep(steps, 'Setup Node.js');
  assert.ok(setupAt >= 0, `ci.yml#${jobKey} 缺少 Setup Node.js`);
  const setupStep = steps[setupAt];
  assert.ok(setupStep, `ci.yml#${jobKey} 的 Setup Node.js 步骤取不到`);
  assert.equal(setupStep.with?.cache, 'npm', 'ci.yml 的 setup-node 必须保留 cache: npm（调用方语义，不进 action）');

  const macos = soloJob('ci-macos.yml');
  assert.equal(macos.job['runs-on'], 'macos-latest', 'ci-macos.yml 必须只跑 macos-latest（单平台观察通道）');
  assert.equal(macos.job.strategy, undefined, 'ci-macos.yml 不需要平台矩阵');
  const triggers = Object.keys(loadYaml<WorkflowFile>(workflowPath('ci-macos.yml')).on ?? {}).sort();
  assert.deepEqual(
    triggers,
    ['schedule', 'workflow_dispatch'],
    'ci-macos.yml 只允许 schedule / workflow_dispatch 触发，不得进入 pull_request 或 push 门禁',
  );
});

test('C-6 ci.yml 有 PR 专属分支命名门禁，publish.yml 没有', () => {
  const { jobKey, steps } = soloJob('ci.yml');
  const guardAt = indexOfStep(steps, 'Branch name guard');
  assert.ok(guardAt >= 0, `ci.yml#${jobKey} 缺少 Branch name guard 步骤`);
  const guard = steps[guardAt];
  assert.ok(guard, 'ci.yml 的 Branch name guard 步骤取不到');
  assert.equal(guard.if, "github.event_name == 'pull_request'", '分支名门禁只能在 pull_request 上执行');
  assert.equal(guard.env?.BRANCH_NAME, '${{ github.head_ref }}', '分支名门禁必须检查 PR 源分支名');
  assert.equal(guard.run, 'node scripts/check-branch-name.mjs', '分支名门禁必须调用真实校验脚本');
  assert.equal(guard.shell, 'bash', '分支名门禁步骤必须显式声明 shell: bash');

  const setupAt = indexOfStep(steps, 'Setup Node.js');
  const verifyAt = steps.findIndex((s) => s.uses === SHARED_ACTION);
  assert.ok(setupAt >= 0, `ci.yml#${jobKey} 缺少 Setup Node.js`);
  assert.ok(verifyAt >= 0, `ci.yml#${jobKey} 缺少共享 action`);
  assert.ok(setupAt < guardAt, '分支名门禁必须在 Setup Node.js 之后（Node 24 就绪）');
  assert.ok(guardAt < verifyAt, '分支名门禁应在共享阶梯之前快速失败');

  const { jobKey: publishJobKey, steps: publishSteps } = soloJob('publish.yml');
  assert.equal(
    indexOfStep(publishSteps, 'Branch name guard'),
    -1,
    `publish.yml#${publishJobKey} 不应有 PR 专属的分支名门禁`,
  );
});

test('C-7 零重复执行契约：pack/publish 须带 --ignore-scripts，且门禁不得重跑 npm test 已覆盖测试', () => {
  const hasBuild = VERIFY_GATES.some((g) => g.commands.some((c) => c.includes('npm run build')));
  assert.ok(hasBuild, 'VERIFY_GATES 应包含 build 门禁');

  for (const gate of VERIFY_GATES) {
    for (const cmd of gate.commands) {
      assert.ok(
        !cmd.includes('check:css'),
        `门禁 ${gate.id} 不得调用 check:css（其 5 个测试已在 npm test 跑过）；只应跑 check-css-orphans.mjs`,
      );
      if (/\bnpm pack\b/.test(cmd)) {
        assert.ok(
          cmd.includes('--ignore-scripts'),
          `门禁 ${gate.id} 的 npm pack 必须带 --ignore-scripts，避免触发二次 scripts.prepare 构建`,
        );
      }
      if (/\bnode --test\b/.test(cmd)) {
        assert.ok(
          cmd.includes('src/client/bundle-selfcontained.test.ts'),
          `门禁 ${gate.id} 不得重复运行 npm test 已覆盖的测试命令：${cmd}`,
        );
      }
    }
  }

  const { steps: publishSteps } = soloJob('publish.yml');
  const publishStep = publishSteps.find((s) => (s.name ?? '').includes('Publish to npm'));
  assert.ok(
    publishStep?.run?.includes('--ignore-scripts'),
    'publish.yml 的 npm publish 必须带 --ignore-scripts（verify 阶段已构建并校验过 lib/）',
  );
});

test('C-8 资源画像契约：每个 VERIFY_GATES 条目必须显式声明 cost（heavy/light）', () => {
  for (const gate of VERIFY_GATES) {
    assert.ok(
      gate.cost === 'heavy' || gate.cost === 'light',
      `门禁 ${gate.id} 必须声明 cost: 'heavy' | 'light'（实际: ${String(gate.cost)}），避免新门禁引发 4 核争用`,
    );
  }
});
