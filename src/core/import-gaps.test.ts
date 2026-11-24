/**
 * 导入缺口清单（计划 D5 / §3b / §3e / §3q）。
 *
 * 这份用例守的是「清单只翻译、不重新判定」这条纪律：适配器已经定过性（kind / severity），
 * 这里必须逐条搬进三组，且判定依据全部来自参数 —— 一旦有人开始在这里 `readdir` 或再判一次
 * 「危险目标」，就会出现第三份判定表，界面与执行随之漂移。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildImportGaps, flattenGaps, isEmptyGaps, renderGapLines,
  type ImportGapsInput,
} from './import-gaps.ts';
import type { PlanItem, PlanItemKind } from './types.ts';
import type { SectionId } from '../schema/types.ts';

function item(partial: Partial<PlanItem> & { kind: PlanItemKind; id: string; adapter?: SectionId }): PlanItem {
  return {
    ...partial,
    adapter: partial.adapter ?? 'extras',
    description: partial.description ?? `描述 ${partial.id}`,
    severity: partial.severity ?? 'info',
  } as PlanItem;
}

const extrasFile = (id: string, ref: string, kind: PlanItemKind, extra: Partial<PlanItem> = {}): PlanItem =>
  item({ id, kind, adapter: 'extras', target: { adapter: 'extras', ref }, ...extra });

test('needsRestart：插件安装、MCP 写入、启动关键文件的 raw 写各一条', () => {
  const gaps = buildImportGaps({
    items: [
      item({ id: 'plugins:foo', kind: 'Install', adapter: 'plugins', label: 'foo' }),
      item({ id: 'mcp:server-1', kind: 'Update', adapter: 'mcp', label: 'server-1' }),
      extrasFile('extras:cordis.patch.yml', 'cordis.patch.yml', 'Conflict', { severity: 'error' }),
    ],
  });
  const codes = gaps.needsRestart.map((g) => g.code);
  assert.deepEqual(codes.sort(), ['mcp-restart', 'plugin-install', 'raw-write']);
  const raw = gaps.needsRestart.find((g) => g.code === 'raw-write');
  assert.equal(raw?.path, 'cordis.patch.yml');
  assert.equal(raw?.sectionId, 'extras');
});

test('needsManual：结构覆盖不足、可执行面、凭据、外部依赖、profile 内文件', () => {
  const gaps = buildImportGaps({
    items: [
      // 启动关键文件：结构化通道覆盖不到 → partial-coverage（不是 executable-surface）
      extrasFile('extras:settings.yaml', 'settings.yaml', 'Conflict', { severity: 'error' }),
      // 其它危险目标（.env 的 NODE_OPTIONS / .bat 等）→ executable-surface
      extrasFile('extras:.env', '.env', 'Conflict', { severity: 'error' }),
      item({ id: 'secret:github', kind: 'MissingSecret', adapter: 'credentialsStatus', target: { adapter: 'credentialsStatus', ref: 'github', file: 'github' } }),
      item({ id: 'plugins:bar', kind: 'MissingDependency', adapter: 'plugins', missingDependency: 'ffmpeg' }),
      extrasFile('extras:profiles/web/x.yml', 'profiles/web/x.yml', 'Create'),
    ],
  });
  const byCode = new Map(gaps.needsManual.map((g) => [g.code, g]));
  assert.deepEqual([...byCode.keys()].sort(), ['credentials', 'executable-surface', 'external-dependency', 'partial-coverage', 'profile-manual']);
  assert.equal(byCode.get('partial-coverage')?.path, 'settings.yaml');
  assert.equal(byCode.get('profile-manual')?.path, 'profiles/web/x.yml');
});

test('target 带 file/ref 缺失时不得抛错：缺什么清单本身不能成为崩溃点', () => {
  // 回归：`item.target?.ref.startsWith(...)` 在 `target` 存在而 `ref` 缺失时抛 TypeError。
  // 类型上 `SnapshotTarget.ref` 是必填，所以这里要断言的是**运行期**形状 —— 计划项由解析出的
  // 计划 JSON 构造，`ref` 缺失的项照样会流进来（结构不可写类最常见），取值必须兜住缺省。
  const broken = {
    id: 'extras:broken', kind: 'Error', adapter: 'extras', severity: 'error',
    description: '危险', target: { adapter: 'extras' },
  } as unknown as PlanItem;
  const gaps = buildImportGaps({ items: [broken] });
  assert.equal(gaps.needsManual.some((g) => g.code === 'profile-manual'), false, '无 ref 时不应判成 profile 内文件');
});

test('skipped：敏感剔除以 skipCode:sensitive 进表，目标机已存在带体积与 mtime', () => {
  const gaps = buildImportGaps({
    items: [
      // 敏感判定只有一份实现（`isSensitiveFileName`）：`.credentials.yaml` 整文件即秘密
      item({ id: 'extras:.credentials.yaml', kind: 'Error', adapter: 'extras', severity: 'error', target: { adapter: 'extras', ref: '.credentials.yaml' }, description: '危险' }),
      // 结构上不可写但不是敏感文件（非法名 / 越界）→ unwritable，沿用适配器给的描述
      item({ id: 'extras:a/../b', kind: 'Error', adapter: 'extras', severity: 'error', target: { adapter: 'extras', ref: 'a/../b' }, description: '路径越界' }),
      extrasFile('extras:notes/a.md', 'notes/a.md', 'Conflict', { severity: 'warning' }),
    ],
    targetFacts: new Map([['notes/a.md', { sizeBytes: 1234, mtimeMs: Date.UTC(2026, 10, 24, 12, 0, 0) }]]),
  });
  const sensitive = gaps.skipped.find((g) => g.code === 'sensitive');
  assert.equal(sensitive?.skipCode, 'sensitive');
  assert.equal(sensitive?.path, '.credentials.yaml');
  assert.equal(sensitive?.severity, 'error');

  const unwritable = gaps.skipped.find((g) => g.code === 'unwritable');
  assert.equal(unwritable?.path, 'a/../b');
  assert.equal(unwritable?.text, '路径越界', '非敏感的不可写项沿用适配器已渲染的描述，不另造一套');

  const existing = gaps.skipped.find((g) => g.code === 'existing-target');
  assert.match(existing?.text ?? '', /notes\/a\.md/);
  assert.match(existing?.text ?? '', /1234/, '有体积事实时文案必须带体积（计划 §3b）');
  assert.match(existing?.text ?? '', /2026-11-24T12:00:00\.000Z/, '体积事实里的 mtime 必须是可核对的时间戳');
});

test('skipped：预算（计数型 + 逐条）与链接结构（读不出 ≠ 没有链接）', () => {
  const budget = buildImportGaps({
    items: [],
    manifestSkipped: [{ code: 'too-many-entries', count: 7 }],
    extrasSkipped: [{ path: 'huge.bin', bytes: 104857601, reason: 'single-too-large' }],
  });
  assert.equal(budget.skipped.find((g) => g.code === 'budget')?.count, 7);
  assert.equal(budget.skipped.find((g) => g.code === 'extras-skipped')?.path, 'huge.bin');

  const unreadable = buildImportGaps({ items: [], symlinks: null });
  assert.equal(unreadable.skipped.length, 1);
  assert.equal(unreadable.skipped[0]?.code, 'unreadable-symlinks');
  assert.equal(unreadable.skipped[0]?.severity, 'warning');

  const links = buildImportGaps({
    items: [],
    symlinks: { schemaVersion: 1, links: [
      { path: 'notes-link', target: 'notes' },
      { path: 'evil-link', target: '../../etc' },
    ] },
  });
  const symlinks = links.skipped.filter((g) => g.code === 'symlink');
  assert.equal(symlinks.length, 2);
  assert.ok(symlinks.every((g) => g.skipCode === 'symlink'));
  assert.equal(symlinks.find((g) => g.path === 'evil-link')?.severity, 'warning', '越界链接必须更显眼');

  // 没有载体（旧包）不产缺口 —— 与「有但读不出」严格区分
  assert.equal(buildImportGaps({ items: [] }).skipped.length, 0);
});

test('三组顺序与渲染：重启 → 手工 → 跳过；renderGapLines 逐条等于 text', () => {
  const gaps = buildImportGaps({
    items: [
      item({ id: 'plugins:foo', kind: 'Install', adapter: 'plugins', label: 'foo' }),
      item({ id: 'secret:gh', kind: 'MissingSecret', adapter: 'credentialsStatus' }),
      extrasFile('extras:a.md', 'a.md', 'Conflict', { severity: 'warning' }),
    ],
  });
  const flat = flattenGaps(gaps);
  assert.deepEqual(flat.map((g) => g.kind), ['needsRestart', 'needsManual', 'skipped']);
  assert.deepEqual(renderGapLines(gaps), flat.map((g) => g.text));
  assert.equal(isEmptyGaps(gaps), false);
});

test('纯函数：不修改入参，同输入两次结果逐字相同', () => {
  const items = [
    item({ id: 'plugins:foo', kind: 'Install', adapter: 'plugins', label: 'foo' }),
    extrasFile('extras:b.md', 'b.md', 'Conflict', { severity: 'warning' }),
  ];
  const snapshotBefore = JSON.stringify(items);
  const input: ImportGapsInput = {
    items,
    manifestSkipped: [{ code: 'x', count: 2 }],
    symlinks: { links: [{ path: 'l', target: 'b' }] },
  };
  const first = buildImportGaps(input);
  const second = buildImportGaps(input);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(items), snapshotBefore, '入参必须零改动（含 target 对象）');
});

test('空输入：三组全空，isEmptyGaps 为真', () => {
  const gaps = buildImportGaps({ items: [] });
  assert.deepEqual(gaps, { needsRestart: [], needsManual: [], skipped: [] });
  assert.equal(isEmptyGaps(gaps), true);
  assert.deepEqual(renderGapLines(gaps), []);
});
