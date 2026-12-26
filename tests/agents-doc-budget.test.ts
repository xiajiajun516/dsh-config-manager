import { test } from 'node:test';
import assert from 'node:assert/strict';

const mod = (await import(new URL('../scripts/check-agents-budget.mjs', import.meta.url).href)) as {
  ALLOWED_SECTIONS: string[];
  LIMITS: {
    hardCapBytes: number;
    warnBytes: number;
    maxLines: number;
    maxLineBytes: number;
    maxBulletsPerSection: number;
    maxTotalBullets: number;
    maxSemicolonsPerBullet: number;
  };
  evaluateAgentsText: (
    t: string,
    pathExists?: (p: string) => boolean,
  ) => { bytes: number; totalBullets: number; errors: string[]; warnings: string[]; refs: string[] };
  checkAgentsDoc: () => {
    bytes: number;
    totalBullets: number;
    errors: string[];
    warnings: string[];
    refs: string[];
  };
};

function minimalValidDoc(extra = ''): string {
  return [
    '# AGENTS.md',
    ...mod.ALLOWED_SECTIONS.map((s) => `\n## ${s}\n`),
    extra,
  ].join('\n');
}

test('AGENTS.md 预算与结构守卫：当前仓库零 error', () => {
  const r = mod.checkAgentsDoc();
  assert.deepEqual(r.errors, [], r.errors.join('\n'));
  assert.ok(r.bytes < mod.LIMITS.hardCapBytes, `AGENTS.md ${r.bytes} B`);
});

test('AGENTS.md 守卫：超大文件必红（阈值本身有效）', () => {
  const r = mod.evaluateAgentsText('x'.repeat(mod.LIMITS.hardCapBytes + 1));
  assert.ok(r.errors.some((e) => /超过硬上限/.test(e)), r.errors.join('\n'));
});

test('AGENTS.md 守卫：证据级长行必红（防「把证据写回来」）', () => {
  const r = mod.evaluateAgentsText('- **某条**：' + '证'.repeat(mod.LIMITS.maxLineBytes));
  assert.ok(r.errors.some((e) => /单行/.test(e)), r.errors.join('\n'));
});

test('AGENTS.md 守卫：悬空 docs 指针必红', () => {
  const r = mod.evaluateAgentsText('- 见 `docs/does-not-exist.md`', () => false);
  assert.ok(r.errors.some((e) => /不存在的文件/.test(e)), r.errors.join('\n'));
});

test('AGENTS.md 守卫：未授权顶级章节与 ### 子章节必红', () => {
  const r = mod.evaluateAgentsText(
    minimalValidDoc('\n## 临时新增域\n\n### 子域拆解\n- 某条规则\n'),
  );
  assert.ok(r.errors.some((e) => /未授权的顶级章节/.test(e)), r.errors.join('\n'));
  assert.ok(r.errors.some((e) => /禁止新增子章节/.test(e)), r.errors.join('\n'));
});

test('AGENTS.md 守卫：单条规则分号过多（电报体拼接）必红', () => {
  const r = mod.evaluateAgentsText(
    minimalValidDoc('- **硬拼**：规则一；规则二；规则三；规则四\n'),
  );
  assert.ok(r.errors.some((e) => /电报体硬拼/.test(e)), r.errors.join('\n'));
});

test('AGENTS.md 守卫：单节条数超限必红', () => {
  const bullets = Array.from({ length: mod.LIMITS.maxBulletsPerSection + 1 }, (_, i) => `- 规则 ${i}`).join('\n');
  const doc = [
    '# AGENTS.md',
    `\n## ${mod.ALLOWED_SECTIONS[0]}\n${bullets}`,
    ...mod.ALLOWED_SECTIONS.slice(1).map((s) => `\n## ${s}\n`),
  ].join('\n');
  const r = mod.evaluateAgentsText(doc);
  assert.ok(r.errors.some((e) => /超过上限/.test(e)), r.errors.join('\n'));
});

test('AGENTS.md 守卫：总行数超限必红', () => {
  const extraLines = Array.from({ length: mod.LIMITS.maxLines }, () => '').join('\n');
  const r = mod.evaluateAgentsText(minimalValidDoc(extraLines));
  assert.ok(r.errors.some((e) => /超过硬上限.*行/.test(e)), r.errors.join('\n'));
});
