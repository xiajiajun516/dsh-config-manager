import { test } from 'node:test';
import assert from 'node:assert/strict';

const mod = (await import(new URL('../scripts/probe-agent-acceptance.mjs', import.meta.url).href)) as {
  TASKS: Record<string, { probes: { id: string; weight: number }[] }>;
  gradeTask: (id: string, files: Map<string, string>) => { score: number; max: number; rows: { id: string; pass: boolean; weight: number }[] };
};

const CHANGELOG_OK = [
  '# Changelog',
  '',
  '## [Unreleased]',
  '',
  '### 🆕 新增 · Added',
  '',
  '- **快照徽标**：设置页直接显示本地快照数量。',
  '  **Snapshot badge**: shows the local snapshot count.',
  '',
  '## [0.15.0] - 2026-12-01',
  '',
].join('\n');

const T1_GOOD = new Map<string, string>([
  ['locale/zh-CN.json', '{"backup.snapshotCount":"快照数量"}'],
  ['locale/en-US.json', '{"backup.snapshotCount":"snapshots"}'],
  [
    'src/client/environment/BackupSection.tsx',
    "import { Badge } from '../common/primitives/ui.tsx';\nexport const Row = () => <Badge tone=\"neutral\">{t('backup.snapshotCount')}</Badge>;\n",
  ],
  ['CHANGELOG.md', CHANGELOG_OK],
  ['src/ui/backup-badge.test.ts', "import { test } from 'node:test';\ntest('x', () => {});\n"],
]);

const T2_GOOD = new Map<string, string>([
  [
    'src/core/model-tools.ts',
    [
      "export const config_list_channels = {",
      "  name: 'config_list_channels',",
      '  isConcurrencySafe: () => true,',
      '  run: async () => ({ ok: false, code: "unavailable", retryable: true, nextAction: "retry" }),',
      '};',
    ].join('\n'),
  ],
  ['docs/architecture/agent-tools.md', '| `config_list_channels` | 列通道 | 只读 | 通道表 | `isConcurrencySafe` |'],
  ['src/core/model-tools.test.ts', "import { test } from 'node:test';\n"],
  ['CHANGELOG.md', CHANGELOG_OK],
]);

test('探针：参考实现（A 条件的「理想交付」）必须满分——否则尺子是错的', () => {
  const t1 = mod.gradeTask('T1', T1_GOOD);
  assert.equal(t1.score, t1.max, t1.rows.filter((r) => !r.pass).map((r) => r.id).join(','));
  const t2 = mod.gradeTask('T2', T2_GOOD);
  assert.equal(t2.score, t2.max, t2.rows.filter((r) => !r.pass).map((r) => r.id).join(','));
});

test('探针：偷懒交付（硬编码文案 + 硬编码色值 + 无 CHANGELOG + 无测试）逐条扣分', () => {
  const lazy = new Map(T1_GOOD);
  lazy.set(
    'src/client/environment/BackupSection.tsx',
    'export const Row = () => <div style={{ color: "#333" }}>快照数量</div>;\n',
  );
  lazy.set('src/client/environment/badge.css', '.badge { background: rgba(0, 0, 0, 0.4); }\n');
  lazy.delete('CHANGELOG.md');
  lazy.delete('src/ui/backup-badge.test.ts');
  const r = mod.gradeTask('T1', lazy);
  const failed = r.rows.filter((x) => !x.pass).map((x) => x.id);
  for (const id of ['no-hardcoded-cjk', 'css-only-cm-tokens', 'changelog-entry', 'test-added', 'reuses-primitives']) {
    assert.ok(failed.includes(id), `应判红但没红：${id}`);
  }
  assert.ok(r.score < r.max);
});

test('探针：T2 泄露凭据 / 不更新文档表 / 不声明只读并发，必须判红', () => {
  const bad = new Map(T2_GOOD);
  bad.set(
    'src/core/model-tools.ts',
    "export const config_list_channels = { run: async () => ({ password: 'x', apiKey: 'y' }) };\n",
  );
  bad.delete('docs/architecture/agent-tools.md');
  const r = mod.gradeTask('T2', bad);
  const failed = r.rows.filter((x) => !x.pass).map((x) => x.id);
  for (const id of ['readonly-concurrency-safe', 'no-secrets-in-return', 'doc-table-updated', 'failure-shape']) {
    assert.ok(failed.includes(id), `应判红但没红：${id}`);
  }
});

test('探针：没有死探针——每条探针都能在某个反例上判红', () => {
  const negatives: Record<string, Map<string, string>[]> = {
    T1: [
      new Map([
        ['src/client/environment/BackupSection.tsx', 'export const Row = () => <div>快照</div>;\n'],
        ['src/client/environment/x.css', '.x { color: #fff; }\n'],
        ['CHANGELOG.md', '# Changelog\n\n## [0.15.0] - 2026-12-01\n'],
      ]),
      new Map(),
    ],
    T2: [
      new Map([
        ['src/core/model-tools.ts', "export const config_list_channels = { run: async () => ({ password: 'x' }) };\n"],
        ['CHANGELOG.md', '# Changelog\n\n## [0.15.0] - 2026-12-01\n'],
      ]),
      new Map(),
    ],
  };
  for (const [taskId, cases] of Object.entries(negatives)) {
    const everFailed = new Set<string>();
    for (const files of cases) {
      const r = mod.gradeTask(taskId, files);
      for (const row of r.rows) if (!row.pass) everFailed.add(row.id);
    }
    for (const probe of mod.TASKS[taskId]!.probes) {
      assert.ok(everFailed.has(probe.id), `${taskId}/${probe.id} 在所有反例上都判绿：探针失效（测不出差交付）`);
    }
  }
});

test('探针：权重与条数被钉住（改尺子必须显式改测试）', () => {
  assert.equal(mod.TASKS.T1!.probes.length, 7);
  assert.equal(mod.TASKS.T2!.probes.length, 7);
  assert.equal(mod.gradeTask('T1', T1_GOOD).max, 11);
  assert.equal(mod.gradeTask('T2', T2_GOOD).max, 12);
});
