/**
 * sync-selection 测试：sync-selection.json 读写往返、缺省值、损坏 JSON 回退缺省、
 * 非字符串 sections 过滤、effectiveSections（高级模式 → 勾选分区；其余 → undefined）、
 * 按通道独立（git/webdav 互不干扰）、v1（顶层单通道）迁移为 git。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  AUTO_SYNC_OPT_IN_SECTIONS, defaultSyncSelection, effectiveSections, normalizePluginDataInclude,
  normalizeSessionsInclude, normalizeSessionsLimit, OPT_IN_SYNC_SECTIONS, PLUGIN_DATA_UNIT_PREFIX,
  readSyncSelection, seedPluginDataIncludeFromBackup, writeSyncSelection,
  readAllSyncSelections, readAllSyncSelectionsSync, DEFAULT_SYNC_SESSIONS_LIMIT, SYNC_SELECTION_FILE, SYNC_SELECTION_SCHEMA_VERSION,
} from './sync-selection.ts';
import { OPT_IN_SYNC_SECTION_IDS } from '../schema/section-registry.ts';
import type { SectionId } from '../schema/types.ts';

test('writeSyncSelection + readSyncSelection：advanced 模式写入 → 读回字段一致（git 通道）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-rt-'));
  try {
    await writeSyncSelection(dir, 'git', { schemaVersion: SYNC_SELECTION_SCHEMA_VERSION, mode: 'advanced', sections: ['settings', 'skills'], sessionsLimit: 5, sessionsInclude: [], encrypt: true, includeSecrets: true, deletePlugins: false, installPlugins: true });
    const sel = await readSyncSelection(dir, 'git');
    assert.equal(sel.mode, 'advanced');
    assert.deepEqual(sel.sections, ['settings', 'skills']);
    assert.equal(sel.encrypt, true);
    assert.equal(sel.includeSecrets, true);
    // 原始文件校验（v2 按通道）
    const raw = JSON.parse(await fs.readFile(path.join(dir, SYNC_SELECTION_FILE), 'utf8'));
    assert.equal(raw.schemaVersion, SYNC_SELECTION_SCHEMA_VERSION);
    assert.equal(raw.channels.git.mode, 'advanced');
    assert.deepEqual(raw.channels.git.sections, ['settings', 'skills']);
    assert.equal(raw.channels.webdav.mode, 'default', '未配置的 webdav 通道落盘为缺省');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('readSyncSelection：文件不存在 → 返回缺省（default 模式 + 空 sections）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-default-'));
  try {
    const sel = await readSyncSelection(dir, 'git');
    assert.equal(sel.mode, 'default');
    assert.deepEqual(sel.sections, []);
    const webdav = await readSyncSelection(dir, 'webdav');
    assert.equal(webdav.mode, 'default');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('readSyncSelection：损坏 JSON → 回退缺省', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-corrupt-'));
  try {
    await fs.writeFile(path.join(dir, SYNC_SELECTION_FILE), '{not-json', 'utf8');
    const sel = await readSyncSelection(dir, 'git');
    assert.equal(sel.mode, 'default');
    assert.deepEqual(sel.sections, []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('readSyncSelection：不支持的 schemaVersion → 回退缺省', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-schema-'));
  try {
    await fs.writeFile(
      path.join(dir, SYNC_SELECTION_FILE),
      JSON.stringify({ schemaVersion: 99, mode: 'advanced', sections: ['settings'] }),
      'utf8',
    );
    const sel = await readSyncSelection(dir, 'git');
    assert.equal(sel.mode, 'default');
    assert.deepEqual(sel.sections, []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('readSyncSelection：非法 mode / 非字符串 sections 元素 → 过滤回退', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-filter-'));
  try {
    await fs.writeFile(
      path.join(dir, SYNC_SELECTION_FILE),
      JSON.stringify({ schemaVersion: 1, mode: 'bogus', sections: ['settings', 42, '', 'skills'] }),
      'utf8',
    );
    const sel = await readSyncSelection(dir, 'git');
    assert.equal(sel.mode, 'default', '非法 mode 回退 default');
    assert.deepEqual(sel.sections, ['settings', 'skills'], '非字符串/空串元素被过滤');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('effectiveSections：advanced + 非空 → 勾选分区；default / advanced 空勾选 → undefined（全量）', () => {
  assert.deepEqual(
    effectiveSections({ schemaVersion: SYNC_SELECTION_SCHEMA_VERSION, mode: 'advanced', sections: ['settings', 'skills'], sessionsLimit: 5, sessionsInclude: [], encrypt: false, includeSecrets: false, deletePlugins: false, installPlugins: true }),
    ['settings', 'skills'],
  );
  assert.equal(effectiveSections(defaultSyncSelection()), undefined, 'default 模式 = 全量推荐分区');
  assert.equal(
    effectiveSections({ schemaVersion: SYNC_SELECTION_SCHEMA_VERSION, mode: 'advanced', sections: [], sessionsLimit: 5, sessionsInclude: [], encrypt: false, includeSecrets: false, deletePlugins: false, installPlugins: true }),
    undefined,
    'advanced 但未勾选 → 回退全量（避免自动同步卡死）',
  );
});

test('readSyncSelection：includeSecrets 但未 encrypt（持久化被篡改）→ 强制关闭导出密钥', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-safe-'));
  try {
    await fs.writeFile(
      path.join(dir, SYNC_SELECTION_FILE),
      JSON.stringify({ schemaVersion: 1, mode: 'advanced', sections: ['settings'], encrypt: false, includeSecrets: true }),
      'utf8',
    );
    const sel = await readSyncSelection(dir, 'git');
    assert.equal(sel.encrypt, false);
    assert.equal(sel.includeSecrets, false, '密钥未加密时强制关闭（安全兜底）');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('按通道独立：写 webdav 不影响 git，反之亦然', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-perchannel-'));
  try {
    await writeSyncSelection(dir, 'git', { schemaVersion: SYNC_SELECTION_SCHEMA_VERSION, mode: 'default', sections: [], sessionsLimit: 5, sessionsInclude: [], encrypt: false, includeSecrets: false, deletePlugins: false, installPlugins: true });
    await writeSyncSelection(dir, 'webdav', { schemaVersion: SYNC_SELECTION_SCHEMA_VERSION, mode: 'advanced', sections: ['settings', 'skills'], sessionsLimit: 5, sessionsInclude: [], encrypt: true, includeSecrets: true, deletePlugins: false, installPlugins: true });
    const git = await readSyncSelection(dir, 'git');
    assert.equal(git.mode, 'default', 'git 通道保持 default');
    const webdav = await readSyncSelection(dir, 'webdav');
    assert.equal(webdav.mode, 'advanced');
    assert.deepEqual(webdav.sections, ['settings', 'skills']);
    assert.equal(webdav.encrypt, true);
    // 全量读取视图
    const all = await readAllSyncSelections(dir);
    assert.equal(all.git.mode, 'default');
    assert.equal(all.webdav.mode, 'advanced');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('v1 迁移：顶层单通道字段 → git 通道（webdav 缺省）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-v1-'));
  try {
    await fs.writeFile(
      path.join(dir, SYNC_SELECTION_FILE),
      JSON.stringify({ schemaVersion: 1, mode: 'advanced', sections: ['settings'], encrypt: true }),
      'utf8',
    );
    const git = await readSyncSelection(dir, 'git');
    assert.equal(git.mode, 'advanced', 'v1 mode 迁移到 git 通道');
    assert.deepEqual(git.sections, ['settings']);
    assert.equal(git.encrypt, true);
    const webdav = await readSyncSelection(dir, 'webdav');
    assert.equal(webdav.mode, 'default', 'webdav 通道回退缺省');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

/* ---------------- C6：同步读取（apply 期种入缓存） ---------------- */

test('C6：readAllSyncSelectionsSync 与异步读取逐字段一致（v2 / v1 / 损坏 / 缺失）', async () => {
  const cases: [string, string][] = [
    ['v2', JSON.stringify({
      schemaVersion: 2,
      channels: {
        git: { mode: 'advanced', sections: ['settings', 'mcp'], sessionsLimit: 3, sessionsInclude: ['s-1'], encrypt: true, includeSecrets: true },
        webdav: { mode: 'default' },
      },
    })],
    ['v1', JSON.stringify({ schemaVersion: 1, mode: 'advanced', sections: ['skills'], encrypt: true })],
    ['损坏', '{ not json'],
    ['不支持 schema', JSON.stringify({ schemaVersion: 99, channels: {} })],
  ];
  for (const [label, raw] of cases) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-sync-'));
    try {
      await fs.writeFile(path.join(dir, SYNC_SELECTION_FILE), raw, 'utf8');
      const synced = readAllSyncSelectionsSync(dir);
      const awaited = await readAllSyncSelections(dir);
      assert.deepEqual(synced, awaited, `${label}: 同步/异步必须是同一份解析结果`);
      assert.deepEqual(effectiveSections(synced.git), effectiveSections(awaited.git), `${label}: 生效范围必须一致`);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }
  // 文件不存在：同步版也回缺省（不抛错、不返回 undefined）
  const empty = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-sync-none-'));
  try {
    assert.deepEqual(readAllSyncSelectionsSync(empty), await readAllSyncSelections(empty), '缺失文件两侧都回缺省');
    assert.equal(effectiveSections(readAllSyncSelectionsSync(empty).git), undefined, '缺省 = 全部 portable');
  } finally { await fs.rm(empty, { recursive: true, force: true }); }
});

test('C6 接线守卫：apply() 必须同步种入 selectionCache（异步 fire-and-forget 会留启动窗口）', async () => {
  const indexSrc = await fs.readFile(path.join(import.meta.dirname, '..', 'index.ts'), 'utf8');
  const cacheSrc = await fs.readFile(path.join(import.meta.dirname, '..', 'host', 'sync-selection-cache.ts'), 'utf8');
  assert.match(indexSrc, /createSyncSelectionCache\(syncDir,/, 'apply() 必须同步装配 selectionCache');
  assert.match(cacheSrc, /const seededSelections = readAllSyncSelectionsSync\(syncDir\)/, 'createSyncSelectionCache 必须同步读取分区选择');
  assert.match(cacheSrc, /for \(const channel of SYNC_CHANNELS\) selectionCache\[channel\] = seededSelections\[channel\]/, '同步结果必须种进全部通道');
  assert.doesNotMatch(`${indexSrc}\n${cacheSrc}`, /void readAllSyncSelections\(syncDir\)\.then\(/, '不得再用 fire-and-forget 异步种入（窗口内引擎会兜底 defaultSyncSelection）');
});

test('C6 守卫：路由组只能在请求处理函数内构造同步引擎（装配期构造会冻结分区选择）', async () => {
  // 用缩进链判「最近的更外层块」：处理函数体缩进 > endpoint( 行 > 工厂函数行。
  // 装配期构造（挂在 export function xxxRoutes(env) 直接体内）会让引擎拿到建路由那一刻的勾选，
  // 之后保存分区选择也不生效 —— 这正是 C6 的形状，只是发生在装配期而不是启动期。
  const dir = path.join(import.meta.dirname, '..', 'routes');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const offenders: string[] = [];
  let calls = 0;
  for (const file of files) {
    const lines = (await fs.readFile(path.join(dir, file), 'utf8')).split('\n');
    lines.forEach((line, i) => {
      if (!/\bmakeSyncEngine\(/.test(line)) return;
      calls++;
      let limit = line.length - line.trimStart().length;
      for (let j = i - 1; j >= 0; j--) {
        const text = lines[j] ?? '';
        const trimmed = text.trim();
        if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
        const indent = text.length - text.trimStart().length;
        if (indent >= limit) continue;
        if (/\bendpoint\(/.test(text)) return;
        if (indent === 0) {
          offenders.push(file + ':' + (i + 1));
          return;
        }
        limit = indent;
      }
      offenders.push(file + ':' + (i + 1) + '(未找到 endpoint 边界)');
    });
  }
  assert.deepEqual(offenders, [], '同步引擎必须在 endpoint 处理函数内构造: ' + offenders.join(', '));
  assert.equal(calls, 0, 'v1 makeSyncEngine 已从路由组彻底移除: ' + calls);
});

/* ---------------- sessions（可选分区）与「最新 N 个」上限 ---------------- */

test('sessionsLimit: 缺省 5、写盘读回一致、非法值回退缺省、超大钳制', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-sessions-'));
  try {
    assert.equal(DEFAULT_SYNC_SESSIONS_LIMIT, 5);
    const fresh = await readSyncSelection(dir, 'git');
    assert.equal(fresh.sessionsLimit, DEFAULT_SYNC_SESSIONS_LIMIT, '无文件 → 缺省 5');

    await writeSyncSelection(dir, 'git', {
      schemaVersion: SYNC_SELECTION_SCHEMA_VERSION, mode: 'advanced',
      sections: ['settings', 'sessions'], sessionsLimit: 3, sessionsInclude: [], encrypt: false, includeSecrets: false, deletePlugins: false, installPlugins: true,
    });
    const sel = await readSyncSelection(dir, 'git');
    assert.equal(sel.sessionsLimit, 3, '写盘读回一致');
    assert.deepEqual(sel.sections, ['settings', 'sessions'], 'sessions 属于可勾选的可选分区');

    for (const bad of [-1, 1.5, 'lots', null]) {
      await fs.writeFile(
        path.join(dir, SYNC_SELECTION_FILE),
        JSON.stringify({ schemaVersion: 2, channels: { git: { mode: 'advanced', sections: [], sessionsLimit: bad, encrypt: false, includeSecrets: false } } }),
        'utf8',
      );
      const parsed = await readSyncSelection(dir, 'git');
      assert.equal(parsed.sessionsLimit, DEFAULT_SYNC_SESSIONS_LIMIT, '非法 sessionsLimit 必须回退缺省');
    }

    await fs.writeFile(
      path.join(dir, SYNC_SELECTION_FILE),
      JSON.stringify({ schemaVersion: 2, channels: { git: { sessionsLimit: 999999 } } }),
      'utf8',
    );
    assert.equal((await readSyncSelection(dir, 'git')).sessionsLimit, 10000, '超大值钳制');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('sessionsInclude: 缺省空数组、写盘读回一致、非法条目被丢弃（P0-3 逐会话点名）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-include-'));
  try {
    const fresh = await readSyncSelection(dir, 'git');
    assert.deepEqual(fresh.sessionsInclude, [], '无文件 → 空（= 「最新 N 个」模式）');

    const picks = ['sessions:--p--/a', 'sessions:--p--/b'];
    await writeSyncSelection(dir, 'git', {
      schemaVersion: SYNC_SELECTION_SCHEMA_VERSION, mode: 'advanced',
      sections: ['sessions'], sessionsLimit: 5, sessionsInclude: picks, encrypt: false, includeSecrets: false, deletePlugins: false, installPlugins: true,
    });
    assert.deepEqual((await readSyncSelection(dir, 'git')).sessionsInclude, picks, '写盘读回一致');

    // 被篡改/损坏的持久化文件：非数组 → []；元素非字符串/空串 → 丢弃；重复 → 去重保序
    await fs.writeFile(
      path.join(dir, SYNC_SELECTION_FILE),
      JSON.stringify({ schemaVersion: 2, channels: { git: { sessionsInclude: ['a', 7, '', 'a', null, 'b'] } } }),
      'utf8',
    );
    assert.deepEqual((await readSyncSelection(dir, 'git')).sessionsInclude, ['a', 'b']);
    await fs.writeFile(
      path.join(dir, SYNC_SELECTION_FILE),
      JSON.stringify({ schemaVersion: 2, channels: { git: { sessionsInclude: 'a' } } }),
      'utf8',
    );
    assert.deepEqual((await readSyncSelection(dir, 'git')).sessionsInclude, [], '非数组 → 空');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('normalizeSessionsInclude: 只收非空字符串（去重保序、上限 5000）', () => {
  assert.deepEqual(normalizeSessionsInclude(undefined), []);
  assert.deepEqual(normalizeSessionsInclude('x'), []);
  assert.deepEqual(normalizeSessionsInclude(['a', 'a', '', 'b', 3]), ['a', 'b']);
  assert.equal(normalizeSessionsInclude(Array.from({ length: 6000 }, (_, i) => 'u' + String(i))).length, 5000, '上限钳制');
});

test('normalizeSessionsLimit: 只有非负整数被接受', () => {
  assert.equal(normalizeSessionsLimit(0), 0, '0 = 勾选但不带会话');
  assert.equal(normalizeSessionsLimit(3), 3);
  assert.equal(normalizeSessionsLimit(-1), DEFAULT_SYNC_SESSIONS_LIMIT);
  assert.equal(normalizeSessionsLimit(1.5), DEFAULT_SYNC_SESSIONS_LIMIT);
  assert.equal(normalizeSessionsLimit('5'), DEFAULT_SYNC_SESSIONS_LIMIT);
  assert.equal(normalizeSessionsLimit(undefined), DEFAULT_SYNC_SESSIONS_LIMIT);
  assert.equal(normalizeSessionsLimit(999999), 10000);
});

test('deletePlugins: 缺省关、写盘读回一致、旧文件缺字段 = 关、落盘白名单不漏字段（issue #132）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-del-plugins-'));
  try {
    assert.equal(defaultSyncSelection().deletePlugins, false, '破坏性开关缺省必须关');
    // 文件不存在 ⇒ 缺省（关）
    assert.equal((await readSyncSelection(dir, 'git')).deletePlugins, false);
    // 开 → 读回 true（含落盘白名单：漏写会静默丢字段，P0-3 教训）
    await writeSyncSelection(dir, 'git', { ...defaultSyncSelection(), deletePlugins: true });
    assert.equal((await readSyncSelection(dir, 'git')).deletePlugins, true);
    const raw = JSON.parse(await fs.readFile(path.join(dir, SYNC_SELECTION_FILE), 'utf8'));
    assert.equal(raw.channels.git.deletePlugins, true);
    // 旧文件（无该字段）⇒ 关：升级不得自己把破坏性开关打开
    const legacy = JSON.parse(await fs.readFile(path.join(dir, SYNC_SELECTION_FILE), 'utf8'));
    delete legacy.channels.git.deletePlugins;
    await fs.writeFile(path.join(dir, SYNC_SELECTION_FILE), JSON.stringify(legacy), 'utf8');
    assert.equal((await readSyncSelection(dir, 'git')).deletePlugins, false);
    // 关回去也要落盘（重新保存表单 = 明确关掉）
    await writeSyncSelection(dir, 'git', { ...defaultSyncSelection(), deletePlugins: false, installPlugins: true });
    assert.equal((await readSyncSelection(dir, 'git')).deletePlugins, false);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('install-plugins-default-on: 恢复时安装/升级插件缺省开（与 deletePlugins 方向相反）', () => {
  assert.equal(defaultSyncSelection().installPlugins, true, '装插件是改造前的既有行为，缺省必须开');
  assert.equal(defaultSyncSelection().deletePlugins, false, '同一份缺省里两个开关方向必须相反');
});

test('install-plugins-roundtrip: 写盘 → 读回一致，与 deletePlugins 各归各位、互不影响', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-inst-plugins-'));
  try {
    // 缺省组合：装开、删关
    await writeSyncSelection(dir, 'git', { ...defaultSyncSelection(), installPlugins: true, deletePlugins: false });
    let sel = await readSyncSelection(dir, 'git');
    assert.equal(sel.installPlugins, true);
    assert.equal(sel.deletePlugins, false);
    // 反过来：装关、删开 —— 任一方向的写入都不得串到另一条
    await writeSyncSelection(dir, 'git', { ...defaultSyncSelection(), installPlugins: false, deletePlugins: true });
    sel = await readSyncSelection(dir, 'git');
    assert.equal(sel.installPlugins, false, '关掉的安装开关必须读回 false（不得被 deletePlugins=true 带成 true）');
    assert.equal(sel.deletePlugins, true);
    // 落盘白名单必须显式写它（漏写 = 重启后静默恢复成「装插件」）
    const raw = JSON.parse(await fs.readFile(path.join(dir, SYNC_SELECTION_FILE), 'utf8'));
    assert.equal(raw.channels.git.installPlugins, false);
    assert.equal(raw.channels.git.deletePlugins, true);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('install-plugins-legacy-file: 旧文件缺字段 ⇒ installPlugins=true，同一文件里的 deletePlugins 仍为 false', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-inst-legacy-'));
  try {
    // 造一份「本版本之前」的选择文件：两个插件开关字段都不存在
    const legacy = {
      schemaVersion: SYNC_SELECTION_SCHEMA_VERSION,
      channels: {
        git: {
          mode: 'advanced', sections: ['settings'], sessionsLimit: 5, sessionsInclude: [],
          encrypt: false, includeSecrets: false,
        },
      },
    };
    await fs.writeFile(path.join(dir, SYNC_SELECTION_FILE), JSON.stringify(legacy), 'utf8');
    const sel = await readSyncSelection(dir, 'git');
    assert.equal(sel.installPlugins, true, '缺字段 = 旧文件 = 开（改造前恢复就尽力装/升级插件）');
    assert.equal(sel.deletePlugins, false, '同一份旧文件里的删除开关仍是关 —— 两个方向的回落必须在同一用例里钉住');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('OPT_IN_SYNC_SECTIONS: 只含需要用户显式勾选的可选分区，凭据类分区永不入选', () => {
  // 单一事实源 = 分区注册表（issue #78：此前是本文件手写的 ['sessions']，与注册表字段两份字面量、零护栏）
  assert.deepEqual([...OPT_IN_SYNC_SECTIONS], ['mcp', 'workspaces', 'sessions', 'pluginData', 'pluginAssets', 'sharedAgents', 'customData']);
  assert.deepEqual([...OPT_IN_SYNC_SECTIONS], [...OPT_IN_SYNC_SECTION_IDS], '必须与注册表派生视图逐项一致');
  for (const forbidden of ['credentialsStatus', 'secrets', 'settings'] as const) {
    assert.ok(!OPT_IN_SYNC_SECTIONS.includes(forbidden), '可选分区白名单不得含 ' + forbidden);
  }
});

test('AUTO_SYNC_OPT_IN_SECTIONS: 自动同步只放行 auto 档 —— mcp / sharedAgents 在、sessions 不在（会话绝不悄悄上下行）', () => {
  assert.deepEqual([...AUTO_SYNC_OPT_IN_SECTIONS], ['mcp', 'sharedAgents']);
  assert.ok(!AUTO_SYNC_OPT_IN_SECTIONS.includes('sessions' as SectionId), 'sessions 只允许手动 push/pull');
  assert.ok(OPT_IN_SYNC_SECTIONS.includes('mcp' as SectionId), 'mcp 必须是可选分区（默认错过通道）');
  assert.ok(OPT_IN_SYNC_SECTIONS.includes('sharedAgents' as SectionId), 'sharedAgents 必须是可选分区');
});

// ── pluginData：手工可选档 + 自己一份区域白名单 ──────────────────────────────

test('pluginData / pluginAssets：进手工可选档、绝不进自动同步档（自动同步不带插件数据与资产）', () => {
  assert.ok(OPT_IN_SYNC_SECTIONS.includes('pluginData' as SectionId), 'pluginData 必须可由用户显式勾选');
  assert.ok(!AUTO_SYNC_OPT_IN_SECTIONS.includes('pluginData' as SectionId), '自动同步绝不带插件数据');
  assert.ok(OPT_IN_SYNC_SECTIONS.includes('pluginAssets' as SectionId), 'pluginAssets 必须可由用户显式勾选');
  assert.ok(!AUTO_SYNC_OPT_IN_SECTIONS.includes('pluginAssets' as SectionId), '自动同步绝不带插件资产');
  // 与 sessions 同档：都是「内容/设备相关，只跟随手动 push/pull」
  assert.equal(OPT_IN_SYNC_SECTIONS.includes('sessions' as SectionId), true);
});

test('normalizePluginDataInclude：只收 pluginData:<relPath> 键形，裸 relPath 一律丢弃并去重', () => {
  assert.equal(PLUGIN_DATA_UNIT_PREFIX, 'pluginData:');
  assert.deepEqual(
    normalizePluginDataInclude(['pluginData:.a/data', '.bare/path', 'pluginData:', 'pluginData:.a/data', 42, null, 'pluginData:id:dsh/main']),
    ['pluginData:.a/data', 'pluginData:id:dsh/main'],
  );
  assert.deepEqual(normalizePluginDataInclude(undefined), []);
  assert.deepEqual(normalizePluginDataInclude('pluginData:.a/data'), []);
});

test('pluginDataInclude：未播种时缺省 undefined，落盘不写该键（区分「没播种」与「用户清空」）', async () => {
  assert.equal(defaultSyncSelection().pluginDataInclude, undefined, '缺省 = 尚未播种，绝不能是 []');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-pd-absent-'));
  try {
    await writeSyncSelection(dir, 'git', defaultSyncSelection());
    const raw = JSON.parse(await fs.readFile(path.join(dir, SYNC_SELECTION_FILE), 'utf8'));
    assert.equal('pluginDataInclude' in raw.channels.git, false, 'undefined 绝不能写成 []（否则首启复制永不发生）');
    assert.equal((await readSyncSelection(dir, 'git')).pluginDataInclude, undefined);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('pluginDataInclude：写入 → 读回逐项一致，且空数组可原样落盘', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-selection-pd-rt-'));
  try {
    const sel = { ...defaultSyncSelection(), pluginDataInclude: ['pluginData:.a/data', 'pluginData:id:dsh/main'] };
    await writeSyncSelection(dir, 'git', sel);
    assert.deepEqual((await readSyncSelection(dir, 'git')).pluginDataInclude, ['pluginData:.a/data', 'pluginData:id:dsh/main']);
    const raw = JSON.parse(await fs.readFile(path.join(dir, SYNC_SELECTION_FILE), 'utf8'));
    assert.deepEqual(raw.channels.git.pluginDataInclude, ['pluginData:.a/data', 'pluginData:id:dsh/main']);

    // 用户显式清空：[] 必须落盘并被读回成 []（不是 undefined）
    await writeSyncSelection(dir, 'git', { ...sel, pluginDataInclude: [] });
    assert.deepEqual((await readSyncSelection(dir, 'git')).pluginDataInclude, []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('seedPluginDataIncludeFromBackup：首启从备份复制一次，之后改备份不再影响同步侧', () => {
  const fresh = defaultSyncSelection();
  const seeded = seedPluginDataIncludeFromBackup(fresh, ['pluginData:.a/data', '.bad']);
  assert.deepEqual(seeded.pluginDataInclude, ['pluginData:.a/data'], '只复制合法键形');
  assert.equal(fresh.pluginDataInclude, undefined, '不得就地改写入参');

  // 已播种（含用户清空成 []）→ 一律原样返回：备份后来加了区域也不会复活
  const cleared = { ...fresh, pluginDataInclude: [] as string[] };
  assert.deepEqual(seedPluginDataIncludeFromBackup(cleared, ['pluginData:.a/data']).pluginDataInclude, []);
  const pinned = { ...fresh, pluginDataInclude: ['pluginData:.a/data'] };
  assert.deepEqual(seedPluginDataIncludeFromBackup(pinned, ['pluginData:.b/other']).pluginDataInclude, ['pluginData:.a/data']);

  // 备份没有 pluginData 白名单（undefined / 空）→ 播种成空数组（= 已初始化但什么都不带）
  assert.deepEqual(seedPluginDataIncludeFromBackup(fresh, undefined).pluginDataInclude, []);
});
