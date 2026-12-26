import { test } from 'node:test';
import assert from 'node:assert/strict';

const mod = (await import(new URL('../scripts/check-design-format.mjs', import.meta.url).href)) as {
  CANONICAL_SECTIONS: string[];
  YAML_REQUIRED_SECTIONS: Map<string, string>;
  LIMITS: { hardCapBytes: number; maxLines: number };
  evaluateDesignText: (t: string) => {
    bytes: number;
    lines: number;
    seenSections: string[];
    errors: string[];
  };
  checkDesignDoc: () => {
    bytes: number;
    lines: number;
    seenSections: string[];
    errors: string[];
  };
};

function minimalValidDesign(overrides: Partial<Record<string, string>> = {}): string {
  const defaults: Record<string, string> = {
    Overview: 'Embedded workbench.',
    Colors: '```yaml\ncolors:\n  primary: "var(--dsw-alias-state-business-primary)"\n```',
    Typography: '```yaml\ntypography:\n  base: "12.5px"\n```',
    Layout: '```yaml\nlayout:\n  canvas: "564px"\n```',
    Elevation: '```yaml\nelevation:\n  soft: "var(--dsw-elevation-soft)"\n```',
    Shapes: '```yaml\nshapes:\n  pill: "999px"\n```',
    Components: '- `Button`',
    "Do's and Don'ts": '- Do use tokens.',
  };
  const parts = ['# DESIGN.md'];
  for (const sec of mod.CANONICAL_SECTIONS) {
    parts.push(`\n## ${sec}\n\n${overrides[sec] ?? defaults[sec]}`);
  }
  return parts.join('\n');
}

test('DESIGN.md 格式守卫：当前仓库零 error', () => {
  const r = mod.checkDesignDoc();
  assert.deepEqual(r.errors, [], r.errors.join('\n'));
  assert.deepEqual(r.seenSections, mod.CANONICAL_SECTIONS);
  assert.ok(r.bytes < mod.LIMITS.hardCapBytes);
  assert.ok(r.lines <= mod.LIMITS.maxLines);
});

test('DESIGN.md 守卫：缺少章节或章节顺序错位必红', () => {
  const swapped = minimalValidDesign()
    .replace('## Colors', '## TEMP_TYPO')
    .replace('## Typography', '## Colors')
    .replace('## TEMP_TYPO', '## Typography');
  const r = mod.evaluateDesignText(swapped);
  assert.ok(r.errors.some((e) => /章节顺序错误/.test(e)), r.errors.join('\n'));

  const missing = minimalValidDesign().replace('## Shapes\n\n```yaml\nshapes:\n  pill: "999px"\n```', '');
  const r2 = mod.evaluateDesignText(missing);
  assert.ok(r2.errors.some((e) => /缺少必需章节「## Shapes」/.test(e)), r2.errors.join('\n'));
});

test('DESIGN.md 守卫：未授权顶级章节必红', () => {
  const extra = minimalValidDesign() + '\n\n## IA Architecture\n\n- leaked section\n';
  const r = mod.evaluateDesignText(extra);
  assert.ok(r.errors.some((e) => /未授权的顶级章节/.test(e)), r.errors.join('\n'));
});

test('DESIGN.md 守卫：Colors 章节硬编码十六进制色值必红', () => {
  const bad = minimalValidDesign({
    Colors: '```yaml\ncolors:\n  primary: "#3B82F6"\n```',
  });
  const r = mod.evaluateDesignText(bad);
  assert.ok(r.errors.some((e) => /禁止硬编码十六进制色值/.test(e)), r.errors.join('\n'));
});

test('DESIGN.md 守卫：token 章节缺 YAML 块或 YAML 语法非法必红', () => {
  const noYaml = minimalValidDesign({ Layout: 'Just prose, no yaml.' });
  const r1 = mod.evaluateDesignText(noYaml);
  assert.ok(r1.errors.some((e) => /必须包含至少一个 ```yaml/.test(e)), r1.errors.join('\n'));

  const badYaml = minimalValidDesign({
    Typography: '```yaml\ntypography:\n  bad: [unclosed\n```',
  });
  const r2 = mod.evaluateDesignText(badYaml);
  assert.ok(r2.errors.some((e) => /YAML 代码块解析失败/.test(e)), r2.errors.join('\n'));
});

test('DESIGN.md 守卫：超出体积或行数上限必红', () => {
  const tooManyLines = minimalValidDesign() + '\n'.repeat(mod.LIMITS.maxLines);
  const r = mod.evaluateDesignText(tooManyLines);
  assert.ok(r.errors.some((e) => /超过上限/.test(e)), r.errors.join('\n'));
});
