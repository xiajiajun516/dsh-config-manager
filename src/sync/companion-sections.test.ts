/**
 * T1 验收（计划 2026-11-28-sync-attachments，A5）：派生纯函数 + 同步分区目录抽取 + 不变量钉死。
 *
 * 三条不变量，任何一条变红都意味着「附件悄悄进了用户勾选面 / 或不再随会话走」：
 *  ① 同步分区目录（**真 adapter 列表**）里没有 attachments；
 *  ② `OPT_IN_SYNC_SECTION_IDS` / `AUTO_SYNC_OPT_IN_SECTIONS` / `OPT_IN_SYNC_SECTIONS` 都不含它
 *     （防以后有人把它加进可选同步表，把「写死随行」改成「用户可勾选」）；
 *  ③ attachments 的注册表声明仍是 `deviceSpecific` + `syncOptIn='off'`（①/② 的成因）。
 *
 * 目录断言必须用 `createAdapters()` 的真列表：旧实现是 `src/index.ts:2174-2176` 的函数内 const、
 * 无导出，注入夹具能凑绿却对真实列表零约束（计划 RT-52）。
 *
 * 本文件**不**断言 `resolvePushTargets` 的行为（那是 T2 的 A22）：T2 依赖 T1，写在这里会死锁。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createAdapters } from '../adapters/index.ts';
import { buildSyncSectionCatalog } from '../schema/section-catalog.ts';
import {
  AUTO_SYNC_OPT_IN_SECTION_IDS,
  OPT_IN_SYNC_SECTION_IDS,
  sectionMeta,
} from '../schema/section-registry.ts';
import type { FilesSection, SectionId } from '../schema/types.ts';
import { isAutoSyncEligible } from './auto-apply-sections.ts';
import {
  attachmentWhitelist,
  CONTENT_ADDRESSED_SECTIONS,
  isCompanionSection,
  withCompanions,
} from './companion-sections.ts';
import { riskTierOf } from './risk.ts';
import { AUTO_SYNC_OPT_IN_SECTIONS, OPT_IN_SYNC_SECTIONS } from './sync-selection.ts';

/* ---------------------------------------------------------------- 夹具 */

/** 造一份 sessions 导出产物（体积无关：白名单只认 relativePath）。 */
function filesSection(relativePaths: readonly string[]): FilesSection {
  return {
    version: 1,
    files: relativePaths.map((relativePath) => ({ relativePath, data: new Uint8Array(0), contentHash: '' })),
  };
}

/** 会话单元口径（测试侧独立实现，只用于造夹具/算期望值，不参与被测实现）。 */
function unitOf(relativePath: string): string {
  const parts = relativePath.replace(/\\/g, '/').split('/');
  return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : relativePath;
}

/* ---------------------------------------------------------------- ① 同步分区目录 */

test('A5-①：真 adapter 列表派生的同步目录不含 attachments', () => {
  // 缺省列表：sessions/attachments 适配器根本不挂载（includeSessions 缺省 false）
  const base = buildSyncSectionCatalog(createAdapters());
  assert.deepEqual(base.filter((e) => e.id === 'attachments'), [], '缺省列表不得出现 attachments');
  assert.deepEqual(base.filter((e) => e.id === 'sessions'), [], '缺省列表不挂 sessions');

  // 挂上 sessions + attachments 的**真**列表：attachments 仍是 deviceSpecific + syncOptIn='off' ⇒ 被过滤；
  // sessions 是可选项 ⇒ 必须留下（这一条同时证明过滤器不是「把所有非 portable 分区都丢掉」）
  const withSessions = buildSyncSectionCatalog(createAdapters({ includeSessions: true }));
  assert.deepEqual(withSessions.filter((e) => e.id === 'attachments'), [], 'attachments 永不进同步目录');
  assert.equal(withSessions.some((e) => e.id === 'sessions'), true, 'sessions 是显式可选同步分区，必须在目录里');
});

test('A5：目录条目与抽取前的表达式逐字段一致（集合 / 顺序 / 六个字段）', () => {
  const adapters = createAdapters({ includeSessions: true, selfDir: '' });
  const catalog = buildSyncSectionCatalog(adapters);

  // 集合与顺序 = 「portable ∪ 显式可选同步面」，按 adapter 顺序（口径冻结：这就是被搬过来的表达式）
  const expectedIds = adapters
    .filter((a) => a.portability === 'portable' || OPT_IN_SYNC_SECTIONS.includes(a.id))
    .map((a) => a.id);
  assert.deepEqual(catalog.map((e) => e.id), expectedIds);

  // 每个字段都能追回 adapter / 注册表（不许多一个键、不许换一个值）
  for (const entry of catalog) {
    const adapter = adapters.find((a) => a.id === entry.id);
    assert.ok(adapter, `${entry.id} 必须来自传进来的 adapter 列表`);
    assert.deepEqual(Object.keys(entry).sort(), [
      'autoSyncEligible',
      'defaultIncluded',
      'displayName',
      'id',
      'portability',
      'riskTier',
    ]);
    assert.equal(entry.displayName, adapter.displayName);
    assert.equal(entry.portability, adapter.portability);
    assert.equal(entry.defaultIncluded, adapter.defaultIncluded);
    assert.equal(entry.riskTier, riskTierOf(entry.id) ?? 'high');
    assert.equal(entry.autoSyncEligible, isAutoSyncEligible(entry.id));
  }

  // 纯函数：同一输入两次的结果互不共享对象（调用方可以随手改返回值）
  const again = buildSyncSectionCatalog(adapters);
  assert.notEqual(again, catalog);
  assert.notEqual(again[0], catalog[0]);
  assert.deepEqual(again, catalog);
});

/* ---------------------------------------------------------------- ② 可选同步表不变量 */

test('A5-②：三张可选同步表都不含 attachments，且注册表声明仍是「设备专属 + 不进同步」', () => {
  assert.equal(OPT_IN_SYNC_SECTION_IDS.includes('attachments'), false, '注册表派生视图不得含 attachments');
  assert.equal(AUTO_SYNC_OPT_IN_SECTION_IDS.includes('attachments'), false, '自动同步面（注册表）不得含 attachments');
  assert.equal(OPT_IN_SYNC_SECTIONS.includes('attachments'), false, 'sync-selection 视图不得含 attachments');
  assert.equal(AUTO_SYNC_OPT_IN_SECTIONS.includes('attachments'), false, 'sync-selection 自动同步视图不得含 attachments');
  assert.equal(AUTO_SYNC_OPT_IN_SECTIONS.length > 0, true, '自动同步表非空（防止断言退化成空表恒真）');

  // 成因（改这两条就等于把「写死随行」改成「用户可勾选」，必须同时改测试与计划）
  assert.equal(sectionMeta('attachments').portability, 'deviceSpecific');
  assert.equal(sectionMeta('attachments').syncOptIn, 'off');
  assert.equal(sectionMeta('attachments').defaultIncluded, false);

  // 派生要以 sessions 为触发条件 ⇒ sessions 必须仍在可选面内
  assert.equal(OPT_IN_SYNC_SECTION_IDS.includes('sessions'), true);
});

/* ---------------------------------------------------------------- withCompanions */

test('withCompanions：[]→[]、[sessions]→[sessions,attachments]、[settings]→[settings]', () => {
  assert.deepEqual(withCompanions([]), []);
  assert.deepEqual(withCompanions(['sessions']), ['sessions', 'attachments']);
  assert.deepEqual(withCompanions(['settings']), ['settings']);
});

test('withCompanions：已含 attachments 不重复追加，顺序 = 入参原顺序、附件恒在末尾', () => {
  assert.deepEqual(withCompanions(['sessions', 'attachments']), ['sessions', 'attachments']);
  assert.deepEqual(withCompanions(['attachments', 'sessions']), ['attachments', 'sessions']);
  assert.deepEqual(
    withCompanions(['settings', 'sessions', 'mcp']),
    ['settings', 'sessions', 'mcp', 'attachments'],
  );
  // 不含 sessions 时即使已有 attachments 也原样复制（附件不因「曾经勾过」而被顺带放行/删除）
  assert.deepEqual(withCompanions(['attachments', 'settings']), ['attachments', 'settings']);
});

test('withCompanions：恒返回新数组，且绝不就地修改入参', () => {
  const input: SectionId[] = ['sessions'];
  const out = withCompanions(input);
  assert.notEqual(out, input);
  assert.deepEqual(input, ['sessions'], '入参不得被就地追加 attachments');

  const empty: SectionId[] = [];
  const emptyOut = withCompanions(empty);
  assert.notEqual(emptyOut, empty);
  assert.deepEqual(empty, []);
});

/* ---------------------------------------------------------------- attachmentWhitelist */

test('attachmentWhitelist：从 sessions 导出产物反推会话单元（去重、按首次出现顺序）', () => {
  const section = filesSection([
    'proj-a/sess-1/log.jsonl',
    'proj-a/sess-1/attachments/pic.png',
    'proj-b/sess-2/log.jsonl',
    'proj-a/sess-1/index.json',
    'proj-b/sess-3/log.jsonl',
  ]);
  assert.deepEqual(attachmentWhitelist(section), ['proj-a/sess-1', 'proj-b/sess-2', 'proj-b/sess-3']);
});

test('attachmentWhitelist：路径归一（Windows 反斜杠）与单段路径同样按 unitIdOf 口径', () => {
  assert.deepEqual(attachmentWhitelist(filesSection(['proj\\sess\\log.jsonl'])), ['proj/sess']);
  assert.deepEqual(attachmentWhitelist(filesSection(['flat.jsonl'])), ['flat.jsonl']);
});

test('attachmentWhitelist：形状不合法一律返回 []，绝不抛', () => {
  assert.deepEqual(attachmentWhitelist({} as FilesSection), []);
  assert.deepEqual(attachmentWhitelist({ version: 1, files: null } as unknown as FilesSection), []);
  assert.deepEqual(attachmentWhitelist({ version: 1, files: [{}] } as unknown as FilesSection), []);
  assert.deepEqual(
    attachmentWhitelist({ version: 1, files: [{ relativePath: 42 }] } as unknown as FilesSection),
    [],
  );
  assert.deepEqual(attachmentWhitelist(filesSection([])), []);
});

test('attachmentWhitelist：同一盘面的两种入参（快照剥墓碑后 / 直接 sessions 导出）结果相同', () => {
  // 盘面：3 个会话，其中 sess-tomb 已被墓碑（快照路径会先 stripTombstonedSessionsInPlace）
  const onDisk = [
    'proj-a/sess-1/log.jsonl',
    'proj-a/sess-1/attachments/pic.png',
    'proj-b/sess-2/log.jsonl',
    'proj-b/sess-tomb/log.jsonl',
  ];
  const tombstoned = new Set(['proj-b/sess-tomb']);
  const live = onDisk.filter((rel) => !tombstoned.has(unitOf(rel)));

  const strippedSnapshot = filesSection(live);
  const directExport = filesSection(live);
  const fromSnapshot = attachmentWhitelist(strippedSnapshot);
  const fromExport = attachmentWhitelist(directExport);
  assert.deepEqual(fromSnapshot, fromExport, '两条路径必须给出同一份 actualSessionUnits');
  assert.deepEqual(fromExport, ['proj-a/sess-1', 'proj-b/sess-2']);

  // 反过来钉住「剥离是本函数的前置条件」：忘了剥墓碑会多出一个单元（不是本函数的职责，也不该被它吞掉）
  assert.equal(attachmentWhitelist(filesSection(onDisk)).includes('proj-b/sess-tomb'), true);
});

/* ---------------------------------------------------------------- 集合口径 */

test('CONTENT_ADDRESSED_SECTIONS / isCompanionSection：当前只认 attachments', () => {
  assert.equal(CONTENT_ADDRESSED_SECTIONS.has('attachments'), true);
  assert.equal(CONTENT_ADDRESSED_SECTIONS.has('sessions'), false, 'sessions 不是内容寻址分区');
  assert.equal(CONTENT_ADDRESSED_SECTIONS.has('settings'), false);

  assert.equal(isCompanionSection('attachments'), true);
  assert.equal(isCompanionSection('sessions'), false, 'sessions 是派生源，不是伴随分区');
  assert.equal(isCompanionSection('settings'), false);
});
