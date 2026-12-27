import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const mod = (await import(new URL('../scripts/check-prose-duplication.mjs', import.meta.url).href)) as {
  PROSE_TARGETS: string[];
  RULES: { id: string; pattern: RegExp; mechanism: string; why: string }[];
  scanText: (rel: string, text: string, rules?: typeof mod.RULES) => string[];
  checkProseDuplication: () => { errors: string[]; scanned: string[] };
  checkSectionRefs: (root: string) => string[];
  checkArchLineRefs: (root?: string, ceiling?: number) => { count: number; errors: string[] };
};

/** 临时仓库骨架：files 的 key 是仓库相对路径 */
function withFixture<T>(files: Record<string, string>, fn: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), 'dcm-prose-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = join(root, rel);
      mkdirSync(join(full, '..'), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('复述守卫：指令层文档当前零 error', () => {
  const r = mod.checkProseDuplication();
  assert.deepEqual(r.errors, [], r.errors.join('\n'));
  assert.ok(r.scanned.length >= 6, `扫到 ${r.scanned.length} 份`);
});

test('复述守卫：10 条规则都还活着（每条都能对样本开火，不是死规则）', () => {
  const samples: Record<string, string> = {
    'route-count': '宿主路由合计 93 条',
    'model-tool-count': '仅 src/core/model-tools.ts 的 9 个工具',
    'runtime-deps': '运行时依赖仅 `js-yaml`',
    'root-clean': '根目录只放对外文档',
    'persist-whitelist': '`run-store.ts` 的 `toPersistedState()` 显式白名单',
    'container-kind': '备份形态单一来源',
    'secret-case': '`bearer` 大小写不敏感',
    'ts-import-shape': '强制 `import type`',
    'client-no-node': '`src/client/**` 禁 import Node 模块',
    'route-kit': '宿主路由只经 `endpoint()`',
  };
  for (const rule of mod.RULES) {
    const sample = samples[rule.id];
    assert.ok(sample, `规则 ${rule.id} 缺样本：新增规则必须同时补样本，否则无法证明规则有效`);
    const errors = mod.scanText('AGENTS.md', sample);
    assert.ok(
      errors.some((e) => e.includes(rule.id)),
      `规则 ${rule.id} 没有命中样本「${sample}」`,
    );
  }
});

test('复述守卫：指针式写法不误伤（只写「见某测试」不算复述）', () => {
  const pointerLines = [
    '- **路由围栏**：判据见 `tests/route/route-fence.test.ts`。',
    '- **CSS token**：越界由 `css-token-guard.test.ts` 拦。',
    '- **同步冲突**：处置见 `docs/architecture/sync-rules.md`。',
  ].join('\n');
  assert.deepEqual(mod.scanText('AGENTS.md', pointerLines), []);
});

test('复述守卫：报错必须点名机制位置（否则读者只知道「不许写」，不知道去哪看）', () => {
  const errors = mod.scanText('AGENTS.md', '运行时依赖仅 `js-yaml`');
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /scripts\/repo-shape\.mjs/);
  assert.match(errors[0]!, /AGENTS\.md:1/);
});

test('章节指针守卫：指向不存在的 AGENTS.md 小节必红，并列出真实小节', () => {
  const errors = withFixture(
    {
      'AGENTS.md': '# AGENTS.md\n\n## 安全不变量\n',
      'docs/x.md': '判据在 AGENTS.md「架构与路由」节。\n',
    },
    (root) => mod.checkSectionRefs(root),
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /架构与路由/);
  assert.match(errors[0]!, /安全不变量/);
});

test('章节指针守卫：指向真实小节不报（当前仓库零漂移）', () => {
  const errors = withFixture(
    { 'AGENTS.md': '## 安全不变量\n', 'docs/x.md': '见 AGENTS.md「安全不变量」节。\n' },
    (root) => mod.checkSectionRefs(root),
  );
  assert.deepEqual(errors, []);
});

test('架构行号棘轮：活架构文档含 file:line 超上限即红，http 端口与 evidence 不误伤', () => {
  const fail = withFixture(
    {
      'docs/architecture/a.md': '见 `src/foo.ts:12` 和 `bar.mjs:99-102`。\n',
    },
    (root) => mod.checkArchLineRefs(root, 1),
  );
  assert.equal(fail.count, 2);
  assert.equal(fail.errors.length, 1);

  const ok = withFixture(
    {
      'docs/architecture/a.md': '访问 http://127.0.0.1:8080 ，版本 v1.2:3。\n',
      'docs/evidence/b.md': '快照证据 `src/foo.ts:12`。\n',
    },
    (root) => mod.checkArchLineRefs(root, 0),
  );
  assert.equal(ok.count, 0);
  assert.deepEqual(ok.errors, []);
});
