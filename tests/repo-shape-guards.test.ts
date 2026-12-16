import { test } from 'node:test';
import assert from 'node:assert/strict';

const shape = (await import(new URL('../scripts/repo-shape.mjs', import.meta.url).href)) as {
  ROOT_ALLOWLIST: string[];
  RUNTIME_DEP_ALLOWLIST: string[];
  ARCHIVE_LIKE_BASELINE: string[];
  evaluateRootEntries: (e: string[], a?: string[]) => string[];
  evaluateRuntimeDeps: (d?: Record<string, string>, a?: string[]) => string[];
  evaluateForbiddenTestDeps: (d?: Record<string, string>) => string[];
  evaluateTestImports: (rel: string, text: string) => string[];
  evaluateArchitecturePurity: (files: string[], baseline?: string[]) => string[];
  checkRepoShape: () => { errors: string[]; trackedRoot: string[] };
};

test('仓库形状守卫：当前仓库零 error（根条目 / 运行时依赖 / 测试框架 / 测试 import）', () => {
  const r = shape.checkRepoShape();
  assert.deepEqual(r.errors, [], r.errors.join('\n'));
});

test('根目录守卫：未登记条目必红，且报错点名「进 docs/」', () => {
  const errors = shape.evaluateRootEntries([...shape.ROOT_ALLOWLIST, 'notes.md']);
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /notes\.md/);
  assert.match(errors[0]!, /docs\//);
});

test('依赖红线守卫：新增运行时依赖必红（含 peer 之外的任何包）', () => {
  assert.deepEqual(shape.evaluateRuntimeDeps({ 'js-yaml': '^5' }), []);
  const errors = shape.evaluateRuntimeDeps({ 'js-yaml': '^5', zod: '^3' });
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /zod/);
});

test('测试零依赖守卫：引入 jest/vitest 等测试框架必红', () => {
  assert.deepEqual(shape.evaluateForbiddenTestDeps({ knip: '^6' }), []);
  const errors = shape.evaluateForbiddenTestDeps({ vitest: '^2' });
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /零依赖/);
});

test('架构分区纯度：计划/审计/派工/交接类稿进 docs/architecture/ 必红（存量基线已清空）', () => {
  const errors = shape.evaluateArchitecturePurity(['sync.md', 'p0-remediation-plan.md', 'new-audit-2027.md']);
  assert.equal(errors.length, 2, '存量已迁出，计划/审计类新文件必须报');
  assert.ok(errors.some((e) => e.includes('p0-remediation-plan.md') && e.includes('docs/plans/')));
  assert.ok(errors.some((e) => e.includes('new-audit-2027.md') && e.includes('docs/audits/')));
  assert.deepEqual(shape.ARCHIVE_LIKE_BASELINE, []);
  assert.deepEqual(shape.evaluateArchitecturePurity(['sync.md', 'core.md']), []);
});

test('测试 import 守卫：第三方断言库与缺 node:test 都必红', () => {
  assert.deepEqual(shape.evaluateTestImports('src/a.test.ts', "import { test } from 'node:test';\n"), []);
  const errors = shape.evaluateTestImports('src/a.test.ts', "import { expect } from 'vitest';\n");
  assert.equal(errors.length, 2, '既命中第三方库，也命中缺 node:test');
});
