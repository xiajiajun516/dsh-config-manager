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
    adapter: partial.adapter ?? 'customData',
    description: partial.description ?? `描述 ${partial.id}`,
    severity: partial.severity ?? 'info',
  } as PlanItem;
}

const extrasFile = (id: string, ref: string, kind: PlanItemKind, extra: Partial<PlanItem> = {}): PlanItem =>
  item({ id, kind, adapter: 'customData', target: { adapter: 'customData', ref }, ...extra });

test('needsRestart：插件安装、MCP 写入、启动关键文件的逐项裸写各一条', () => {
  const gaps = buildImportGaps({
    items: [
      item({ id: 'plugins:foo', kind: 'Install', adapter: 'plugins', label: 'foo' }),
      item({ id: 'mcp:server-1', kind: 'Update', adapter: 'mcp', label: 'server-1' }),
      // 逐项 useImported（decidedBy:'item'）才是真会写；没有决议的 Update 不报重启（见下一条用例）
      extrasFile('extras:cordis.patch.yml', 'cordis.patch.yml', 'Update', {
        severity: 'info',
        conflict: { itemId: 'extras:cordis.patch.yml', resolution: 'useImported', decidedBy: 'item' },
      }),
    ],
  });
  const codes = gaps.needsRestart.map((g) => g.code);
  assert.deepEqual(codes.sort(), ['mcp-restart', 'plugin-install', 'raw-write']);
  const raw = gaps.needsRestart.find((g) => g.code === 'raw-write');
  assert.equal(raw?.path, 'cordis.patch.yml');
  assert.equal(raw?.sectionId, 'customData');
});

test('needsManual：结构覆盖不足、凭据、外部依赖、profile 内文件', () => {
  const gaps = buildImportGaps({
    items: [
      // 启动关键文件：逐项确认后按原样写 ⇒ 结构化通道覆盖不到 → partial-coverage
      extrasFile('extras:settings.yaml', 'settings.yaml', 'Update', {
        severity: 'info',
        conflict: { itemId: 'extras:settings.yaml', resolution: 'useImported', decidedBy: 'item' },
      }),
      // 旧计划里被降级成 Update/warning 的危险目标：不由缺口清单二次定性
      extrasFile('extras:.env.local', '.env.local', 'Update', { severity: 'warning' }),
      item({ id: 'secret:github', kind: 'MissingSecret', adapter: 'credentialsStatus', target: { adapter: 'credentialsStatus', ref: 'github', file: 'github' } }),
      item({ id: 'plugins:bar', kind: 'MissingDependency', adapter: 'plugins', missingDependency: 'ffmpeg' }),
      extrasFile('extras:profiles/web/x.yml', 'profiles/web/x.yml', 'Create'),
    ],
  });
  const byCode = new Map(gaps.needsManual.map((g) => [g.code, g]));
  assert.deepEqual([...byCode.keys()].sort(), ['credentials', 'external-dependency', 'partial-coverage', 'profile-manual']);
  assert.equal(byCode.get('partial-coverage')?.path, 'settings.yaml');
  assert.equal(byCode.get('profile-manual')?.path, 'profiles/web/x.yml');
});

test('needsManual：危险目标的冲突项进「需逐条定」；未获逐项确认的一律不报 raw-write/partial-coverage', () => {
  // 2026-11-28 H3：适配器对危险目标**没写**时回 `{ok:true, warning:true}`。缺口清单不能替它
  // 宣布「已按原样写入 / 需重启」——那是用户可见的假话。这里判「真会写」只看计划项：
  // Create（本机没有 ⇒ 照常写）或 `conflict:{resolution:'useImported', decidedBy:'item'}`。
  const gaps = buildImportGaps({
    items: [
      extrasFile('extras:run.sh', 'run.sh', 'Conflict', { severity: 'error' }),
      extrasFile('extras:cordis.patch.yml', 'cordis.patch.yml', 'Conflict', { severity: 'error' }),
      // replace 产出的 Update 不带 conflict ⇒ 同样「不会写」
      extrasFile('extras:settings.yaml', 'settings.yaml', 'Update', { severity: 'info' }),
    ],
  });
  const manual = new Map(gaps.needsManual.map((g) => [g.path, g]));
  assert.equal(manual.get('run.sh')?.code, 'executable-surface');
  assert.equal(manual.get('run.sh')?.severity, 'error');
  assert.match(manual.get('run.sh')?.text ?? '', /run\.sh/, '文案必须点名是哪份文件');
  assert.equal(manual.get('cordis.patch.yml')?.code, 'executable-surface');
  assert.match(manual.get('cordis.patch.yml')?.text ?? '', /未写入/, '必须说清没写，而不是「按原样写入」');
  assert.equal(manual.get('settings.yaml')?.code, 'executable-surface');
  assert.match(manual.get('settings.yaml')?.text ?? '', /未写入/);
  assert.equal(gaps.needsRestart.length, 0, '没写就不该宣布需重启');
  assert.equal(gaps.skipped.length, 0, '可决策项不是「目标已存在所以跳过」');
});

test('needsManual：逐项 useImported 之后才出现 raw-write + partial-coverage（H3 正例）', () => {
  const gaps = buildImportGaps({
    items: [
      extrasFile('extras:cordis.patch.yml', 'cordis.patch.yml', 'Update', {
        severity: 'info',
        conflict: { itemId: 'extras:cordis.patch.yml', resolution: 'useImported', decidedBy: 'item' },
      }),
      // 分区级决议不算许可（与写侧 overwriteRequested 同口径）
      extrasFile('extras:settings.yaml', 'settings.yaml', 'Update', {
        severity: 'info',
        conflict: { itemId: 'extras:settings.yaml', resolution: 'useImported', decidedBy: 'section' },
      }),
    ],
  });
  assert.deepEqual(gaps.needsRestart.map((g) => [g.code, g.path]), [['raw-write', 'cordis.patch.yml']]);
  assert.deepEqual(gaps.needsManual.map((g) => [g.code, g.path]), [
    ['partial-coverage', 'cordis.patch.yml'],
    // 分区级决议 = 不会写 ⇒ 与 replace 的 Update 同路：只报「需逐项选择」，不报部分覆盖
    ['executable-surface', 'settings.yaml'],
  ]);
});

test('target 带 file/ref 缺失时不得抛错：缺什么清单本身不能成为崩溃点', () => {
  // 回归：`item.target?.ref.startsWith(...)` 在 `target` 存在而 `ref` 缺失时抛 TypeError。
  // 类型上 `SnapshotTarget.ref` 是必填，所以这里要断言的是**运行期**形状 —— 计划项由解析出的
  // 计划 JSON 构造，`ref` 缺失的项照样会流进来（结构不可写类最常见），取值必须兜住缺省。
  const broken = {
    id: 'extras:broken', kind: 'Error', adapter: 'customData', severity: 'error',
    description: '危险', target: { adapter: 'customData' },
  } as unknown as PlanItem;
  const gaps = buildImportGaps({ items: [broken] });
  assert.equal(gaps.needsManual.some((g) => g.code === 'profile-manual'), false, '无 ref 时不应判成 profile 内文件');
});

test('skipped：敏感剔除以 skipCode:sensitive 进表，目标机已存在带体积与 mtime', () => {
  const gaps = buildImportGaps({
    items: [
      // 敏感判定只有一份实现（`isSensitiveFileName`）：`.credentials.yaml` 整文件即秘密
      item({ id: 'extras:.credentials.yaml', kind: 'Error', adapter: 'customData', severity: 'error', target: { adapter: 'customData', ref: '.credentials.yaml' }, description: '危险' }),
      // 结构上不可写但不是敏感文件（非法名 / 越界）→ unwritable，沿用适配器给的描述
      item({ id: 'extras:a/../b', kind: 'Error', adapter: 'customData', severity: 'error', target: { adapter: 'customData', ref: 'a/../b' }, description: '路径越界' }),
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
    customDataSkipped: [{ path: 'huge.bin', bytes: 104857601, reason: 'single-too-large' }],
  });
  assert.equal(budget.skipped.find((g) => g.code === 'budget')?.count, 7);
  assert.equal(budget.skipped.find((g) => g.code === 'custom-data-skipped')?.path, 'huge.bin');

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

test('target-unreadable：pluginData/pluginAssets 的 Skip 出缺口，其余 Skip 与缺 ref 的 Skip 不出（§3.4 三格表）', () => {
  const gaps = buildImportGaps({
    // 用 stub msg 钉住字典键（真实字典是否已注册与本用例无关）
    msg: (key) => key,
    items: [
      item({
        id: 'pluginData:db', kind: 'Skip', adapter: 'pluginData', severity: 'warning',
        target: { adapter: 'pluginData', ref: 'dshHome/plugin-data/db.json' },
      }),
      item({
        id: 'pluginAssets:img', kind: 'Skip', adapter: 'pluginAssets', severity: 'warning',
        target: { adapter: 'pluginAssets', ref: 'osHome/plugin-assets/img.bin' },
      }),
      // 非 pluginData/pluginAssets 的 Skip（mcp 的计划期跳过）不产缺口
      item({ id: 'mcp:bar', kind: 'Skip', adapter: 'mcp', target: { adapter: 'mcp', ref: 'mcp/bar' } }),
      // 该分区但计划项没带 target：没有可显示的路径，报出去只是指不到任何地方的告警
      item({ id: 'pluginData:noref', kind: 'Skip', adapter: 'pluginData', severity: 'warning' }),
      // 带 target 但没有 ref（旧形状）：同样不产缺口
      item({ id: 'pluginData:emptyref', kind: 'Skip', adapter: 'pluginData', target: { adapter: 'pluginData', ref: '' } }),
    ],
  });

  const flat = flattenGaps(gaps);
  assert.deepEqual(flat.map((g) => g.itemId), ['pluginData:db', 'pluginAssets:img'], '只有带 ref 的 pluginData/pluginAssets Skip');
  for (const gap of flat) {
    assert.equal(gap.kind, 'skipped');
    assert.equal(gap.code, 'target-unreadable');
    assert.equal(gap.severity, 'warning', '可读性未知不是错误：该分区其余照写');
    assert.equal(gap.text, 'core.gaps.skipped.targetUnreadable', '文案走字典，不在引擎里拼中文');
    assert.equal(gap.sectionId, gap.itemId?.startsWith('pluginData:') === true ? 'pluginData' : 'pluginAssets');
  }
  assert.equal(flat[0]?.path, 'dshHome/plugin-data/db.json', 'path 就用 ref（缺口要能指回目标）');
  assert.equal(flat[1]?.path, 'osHome/plugin-assets/img.bin');
  assert.equal(flat.some((g) => g.itemId === 'mcp:bar'), false, 'mcp 的 Skip 仍走原路径（不产缺口）');
});
