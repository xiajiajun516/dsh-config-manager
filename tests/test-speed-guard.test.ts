/**
 * 静态守卫：防止新增测试破坏池化隔离、意外拉起真实 git 子进程或绕过 fsync 测试接缝。
 *
 * 规则与判据唯一出处：docs/architecture/testing-rules.md。
 * 本文件不导出任何辅助函数，避免 knip 误报 unused export。
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ISOLATED_ALLOWLIST,
  REAL_FSYNC_ALLOWLIST,
  discoverTestFiles,
} from '../scripts/run-tests.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF_REL = 'tests/test-speed-guard.test.ts';

/** 确实需要调用真实 git.exe 的契约/恢复测试白名单。 */
const REAL_GIT_SPAWN_ALLOWLIST = new Set([
  'tests/conformance/git-real-contract.test.ts',
  'src/sync/v2/providers/git-workdir-recovery.test.ts',
  'src/sync/v2/engine/restore-batch.test.ts',
]);

/** 确实需要不注入 exec 构造真实 GitTransport/GitProvider 的测试白名单。 */
const REAL_GIT_CTOR_ALLOWLIST = new Set([
  'tests/sync/workdir-rebuild-busy.test.ts',
]);

const CHILD_PROCESS_IMPORT_RE = /from\s+['"](?:node:)?child_process['"]|require\(['"](?:node:)?child_process['"]\)/;
const RAW_GIT_SPAWN_RE = /(?:execFile|execFileSync|spawn|spawnSync)\s*\(\s*['"]git['"]|execSync\s*\(\s*['"`]git\b/;
const GIT_CTOR_RE = /\bnew\s+(?:GitProvider|GitTransport)\s*\(/;
const GIT_EXEC_INJECTED_RE = /\bexec\s*[:(,]|\bexec\s*\}/;
const ROOT_TEST_HOOK_RE = /^\s*test\.(?:before|after|beforeEach|afterEach)\s*\(/m;

const GLOBAL_MUTATORS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'resetMessageCatalogs()', pattern: /\bresetMessageCatalogs\s*\(/ },
  { label: 'mock.module()', pattern: /\bmock\.module\s*\(/ },
  { label: 'mock.timers.enable()', pattern: /\bmock\.timers\.enable\s*\(/ },
  { label: 'process.exit()', pattern: /\bprocess\.exit\s*\(/ },
  {
    label: 'globalThis.fetch/XMLHttpRequest 覆写',
    pattern: /\bglobalThis\.(?:fetch|XMLHttpRequest)\s*=/,
  },
  {
    label: 'setDefaultAtomicIoForTest()/restoreDefaultAtomicIo()',
    pattern: /\b(?:setDefaultAtomicIoForTest|restoreDefaultAtomicIo)\s*\(/,
  },
];

function scanTestSpeedViolations(
  relPath: string,
  source: string,
  isolatedAllowlist: ReadonlySet<string>,
): string[] {
  const violations: string[] = [];

  if (
    !REAL_GIT_SPAWN_ALLOWLIST.has(relPath) &&
    CHILD_PROCESS_IMPORT_RE.test(source) &&
    RAW_GIT_SPAWN_RE.test(source)
  ) {
    violations.push(
      `${relPath}: 检测到直接 spawn 真实 git 子进程。请改用 createInMemoryGitHub()（tests/helpers/in-memory-git.ts）；仅真实 git/OS 契约测试可附理由加入 REAL_GIT_SPAWN_ALLOWLIST。`,
    );
  }

  if (
    !REAL_GIT_CTOR_ALLOWLIST.has(relPath) &&
    GIT_CTOR_RE.test(source) &&
    !/in-memory-git/.test(source) &&
    !GIT_EXEC_INJECTED_RE.test(source)
  ) {
    violations.push(
      `${relPath}: 检测到未注入 exec 的 new GitProvider()/GitTransport()。请注入 exec（优先使用 tests/helpers/in-memory-git.ts 的 createInMemoryGitHub()），避免意外拉起真实 git.exe。`,
    );
  }

  if (!isolatedAllowlist.has(relPath) && ROOT_TEST_HOOK_RE.test(source)) {
    violations.push(
      `${relPath}: 检测到根级 test.(before|after|beforeEach|afterEach)() 钩子。在 --test-isolation=none 池化分片下会跨文件泄漏；请改用用例内 t.after(...)，或登记到 scripts/run-tests.mjs 的 DEFAULT_ISOLATED_ALLOWLIST。`,
    );
  }

  if (!isolatedAllowlist.has(relPath)) {
    for (const mutator of GLOBAL_MUTATORS) {
      if (mutator.pattern.test(source)) {
        violations.push(
          `${relPath}: 检测到未隔离的全局状态变更 ${mutator.label}。请将该文件登记到 scripts/run-tests.mjs 的 DEFAULT_ISOLATED_ALLOWLIST，或避免在池化测试里修改共享状态（池化测试严禁调用 restoreDefaultAtomicIo()）。`,
        );
      }
    }
  }

  return violations;
}

test('repo-wide test speed guard passes across all test files', () => {
  const files = discoverTestFiles(ROOT);
  const allViolations: string[] = [];

  for (const rel of files) {
    if (rel === SELF_REL) continue;
    const abs = path.join(ROOT, rel);
    const content = readFileSync(abs, 'utf8');
    allViolations.push(...scanTestSpeedViolations(rel, content, DEFAULT_ISOLATED_ALLOWLIST));
  }

  assert.equal(
    allViolations.length,
    0,
    `发现 ${allViolations.length} 处测试性能/隔离守卫违规：\n${allViolations.join('\n')}`,
  );
});

test('runner allowlists are consistent, exist on disk, and atomic-write has no process.env bypass', () => {
  for (const rel of REAL_FSYNC_ALLOWLIST) {
    assert.ok(
      DEFAULT_ISOLATED_ALLOWLIST.has(rel),
      `REAL_FSYNC_ALLOWLIST 中的 ${rel} 必须同时存在于 DEFAULT_ISOLATED_ALLOWLIST，防止真实 fsync 契约测试混入非 fsync 池化 worker。`,
    );
  }

  const allowlists: ReadonlyArray<[string, ReadonlySet<string>]> = [
    ['DEFAULT_ISOLATED_ALLOWLIST', DEFAULT_ISOLATED_ALLOWLIST],
    ['REAL_FSYNC_ALLOWLIST', REAL_FSYNC_ALLOWLIST],
    ['REAL_GIT_SPAWN_ALLOWLIST', REAL_GIT_SPAWN_ALLOWLIST],
    ['REAL_GIT_CTOR_ALLOWLIST', REAL_GIT_CTOR_ALLOWLIST],
  ];

  for (const [name, list] of allowlists) {
    for (const rel of list) {
      assert.ok(existsSync(path.join(ROOT, rel)), `${name} 中的文件不存在：${rel}`);
    }
  }

  const atomicWriteSource = readFileSync(path.join(ROOT, 'src/utils/atomic-write.ts'), 'utf8');
  assert.equal(
    /process\.env/.test(atomicWriteSource),
    false,
    'src/utils/atomic-write.ts 不得包含 process.env 后门（测试仅通过显式 DI 接缝注入非 fsync IO 适配器）。',
  );
});

test('rule 1 catches raw git spawns and allows createInMemoryGitHub', () => {
  const bad = `import { execFileSync } from 'node:child_process';\nexecFileSync('git', ['status']);`;
  const badExecSync = `import { execSync } from 'node:child_process';\nexecSync('git init');`;
  const good = `import { createInMemoryGitHub } from '../../tests/helpers/in-memory-git.ts';\nconst hub = createInMemoryGitHub();`;

  assert.equal(scanTestSpeedViolations('src/fake.test.ts', bad, new Set()).length, 1);
  assert.equal(scanTestSpeedViolations('src/fake.test.ts', badExecSync, new Set()).length, 1);
  assert.equal(scanTestSpeedViolations('src/fake.test.ts', good, new Set()).length, 0);
});

test('rule 2 catches bare GitProvider/GitTransport constructors and allows injected exec', () => {
  const bad = `const p = new GitProvider({ repoUrl: 'https://example.com/r.git', workDir: dir });`;
  const goodExec = `const p = new GitProvider({ repoUrl: 'https://example.com/r.git', workDir: dir, exec: hub.exec });`;
  const goodShorthand = `const p = new GitTransport({ repoUrl: 'https://example.com/r.git', workDir: dir, exec });`;

  assert.equal(scanTestSpeedViolations('src/fake.test.ts', bad, new Set()).length, 1);
  assert.equal(scanTestSpeedViolations('src/fake.test.ts', goodExec, new Set()).length, 0);
  assert.equal(scanTestSpeedViolations('src/fake.test.ts', goodShorthand, new Set()).length, 0);
});

test('rule 3 catches root test lifecycle hooks in pooled files and allows t.after, describe after, and isolated files', () => {
  const bad = `import test from 'node:test';\ntest.after(() => {});`;
  const badIndented = `import test from 'node:test';\n  test.beforeEach(() => {});`;
  const goodPerTest = `import test from 'node:test';\ntest('ok', (t) => {\n  t.after(() => {});\n});`;
  const goodDescribeAfter = `import { describe, after } from 'node:test';\ndescribe('suite', () => {\n  after(() => {});\n});`;

  assert.equal(scanTestSpeedViolations('src/fake.test.ts', bad, new Set()).length, 1);
  assert.equal(scanTestSpeedViolations('src/fake.test.ts', badIndented, new Set()).length, 1);
  assert.equal(scanTestSpeedViolations('src/fake.test.ts', goodPerTest, new Set()).length, 0);
  assert.equal(scanTestSpeedViolations('src/fake.test.ts', goodDescribeAfter, new Set()).length, 0);
  assert.equal(scanTestSpeedViolations('src/fake.test.ts', bad, new Set(['src/fake.test.ts'])).length, 0);
});

test('rule 4 catches unisolated global mutators and allows them in isolated files', () => {
  const samples = [
    `resetMessageCatalogs();`,
    `mock.module('./x.ts', { namedExports: {} });`,
    `mock.timers.enable({ apis: ['Date'] });`,
    `process.exit(1);`,
    `globalThis.fetch = async () => new Response('');`,
    `globalThis.XMLHttpRequest = FakeXHR;`,
    `restoreDefaultAtomicIo();`,
    `setDefaultAtomicIoForTest(io);`,
  ];

  for (const sample of samples) {
    assert.equal(
      scanTestSpeedViolations('src/fake.test.ts', sample, new Set()).length,
      1,
      `应拦截未隔离的全局变更：${sample}`,
    );
    assert.equal(
      scanTestSpeedViolations('src/fake.test.ts', sample, new Set(['src/fake.test.ts'])).length,
      0,
      `隔离白名单文件应放行：${sample}`,
    );
  }
});
