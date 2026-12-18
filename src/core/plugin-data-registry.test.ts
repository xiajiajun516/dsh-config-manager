/**
 * pluginData / pluginAssets 来源注册表的纯函数单测（零 I/O）。
 *
 * 这里钉的是「收录口径」的六条硬性质：
 *  ① 区域归属（角色 → 分区）、内置来源的取证标签，以及每个区域的 root 必须显式且正确；
 *  ② 最长前缀归属（root 必须相等）—— 大资产不能被短前缀的配置区域吞掉，双 root 同名不能串根；
 *  ③ 排除与安全（cache 不进包；非法 home 相对路径一律拒绝；洞按完整路径段命中）；
 *  ④ root 感知的身份编码/解码互逆，非法形状不剥前缀猜根；
 *  ⑤ 同一物理目录只有一个来源（内置可收集区域 shadow 声明；内置 cache 不 shadow）；
 *  ⑥ 自述声明（dsh.dataDirs）逐区域解析（单条坏声明不作废整包）与旧包装的整条语义。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BUILTIN_PLUGIN_DATA_SOURCES, areaBackup, areaKey, areaOfPath, areaSection, areasForSection,
  cacheHolesOf, claimedDshHomeTopLevels, convergeOwners, dshHomePrefixInOsHome, dshHomeRelOfOsHomeRel,
  encodeRootRef, ownerCoverage,
  isDeductedRel, isExcludedByDeclaration, isExcludedRel, isForbiddenAbsolutePath, isUnderCacheHole,
  isWithinAnyPrefix, MAX_DECLARED_AREAS_PER_PACKAGE, MAX_TOTAL_DECLARED_AREAS,
  normalizeAreaLabel, normalizeHomeRel, ownerOfRef, parseDeclaredAreas,
  parseDeclaredDataDirs, relInArea, resolveAreaLabel, resolveAreaPosition, resolveDeclaredOverlaps, reservedRootSources, sectionOfRole, splitRootRef,
} from './plugin-data-registry.ts';
import type { PluginDataArea, PluginDataSource } from './plugin-data-registry.ts';

/** 区域条目（与 adapter 的 PluginDataEntry 同形；core 测试不反向依赖 adapters 层） */
type AreaEntry = { source: PluginDataSource; area: PluginDataArea };

/** 测试用来源（evidence 固定 fixture，避免把测试数据伪装成实测/文档取证） */
function sourceOf(id: string, areas: PluginDataArea[], packages: string[] = [id]): PluginDataSource {
  return { id, packages, evidence: 'fixture', areas };
}

const ALL: AreaEntry[] = [];
for (const source of BUILTIN_PLUGIN_DATA_SOURCES) {
  for (const area of source.areas) ALL.push({ source, area });
}

test('全局唯一来源：id 不重复，且每个来源都如实标注取证强度', () => {
  const ids = BUILTIN_PLUGIN_DATA_SOURCES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of BUILTIN_PLUGIN_DATA_SOURCES) {
    assert.ok(['measured', 'fixture', 'documented'].includes(s.evidence), s.id);
    assert.ok(s.areas.length > 0, s.id);
  }
  // 本机实测的来源必须真有 measured 证据（其余是文档取证，不得美化）
  assert.equal(BUILTIN_PLUGIN_DATA_SOURCES.find((s) => s.id === 'dsh-storages')?.evidence, 'measured');
});

test('已移出内置来源：mnemon / wallpaper-engine / any-background / opencode2dsh 不再由内置表收录', () => {
  const ids = BUILTIN_PLUGIN_DATA_SOURCES.map((s) => s.id);
  for (const removed of ['mnemon', 'wallpaper-engine', 'any-background', 'opencode2dsh']) {
    assert.equal(ids.includes(removed), false, `${removed} 不得再出现在 BUILTIN_PLUGIN_DATA_SOURCES`);
  }
  const builtinAreas = [...areasForSection(BUILTIN_PLUGIN_DATA_SOURCES, 'pluginData'), ...areasForSection(BUILTIN_PLUGIN_DATA_SOURCES, 'pluginAssets')]
    .map((e) => e.area.relPath);
  for (const rel of builtinAreas) {
    assert.equal(rel.startsWith('.mnemon'), false, rel);
    assert.equal(rel.startsWith('.dsh-wallpaper-engine'), false, rel);
    assert.equal(rel.startsWith('.dsh/.dsh-any-background-data'), false, rel);
    assert.equal(rel.startsWith('.opencode2dsh'), false, rel);
  }
});

test('root：osHome 来源逐条标 osHome，dshHome 来源逐条标 dshHome', () => {
  for (const source of BUILTIN_PLUGIN_DATA_SOURCES) {
    for (const area of source.areas) {
      assert.ok(area.root === 'osHome' || area.root === 'dshHome', `${source.id}/${area.relPath}`);
    }
  }

  const storages = BUILTIN_PLUGIN_DATA_SOURCES.find((s) => s.id === 'dsh-storages');
  assert.ok(storages, '必须内置 DSH 自身 storages 来源');
  assert.ok(storages?.areas.every((a) => a.root === 'dshHome'), 'storages 在 $DSH_HOME 下');
  assert.deepEqual(storages?.areas.map((a) => [a.relPath, a.role]), [
    ['storages/schedule.json', 'config'],
    ['storages/dsh_prompt.json', 'config'],
    ['storages/deep-ptc-project-cards.json', 'config'],
    ['storages/session_projcache.json', 'cache'],
    ['storages/session_projcache', 'cache'],
  ]);

  const bot = BUILTIN_PLUGIN_DATA_SOURCES.find((s) => s.id === 'ds-bot');
  assert.ok(bot, '必须内置 ds-bot 来源');
  assert.deepEqual(bot?.packages, ['ds-bot']);
  assert.equal(bot?.evidence, 'documented');
  assert.ok(bot?.areas.every((a) => a.root === 'dshHome'), 'ds-bot 团队数据都在 $DSH_HOME 下');
  // 只列 DS_BOT_HOME：该区域的根就是 $DSH_HOME，把 DSH_HOME 也列上会让真机（几乎都设了它）恒判覆盖并跳过
  for (const area of bot?.areas.filter((a) => a.role === 'config') ?? []) {
    assert.deepEqual(area.envOverrides, ['DS_BOT_HOME'], `${area.relPath} 只受 DS_BOT_HOME 覆盖`);
  }
  const botCache = bot?.areas.find((a) => a.role === 'cache');
  assert.equal(botCache?.root, 'dshHome');
  assert.equal(botCache?.relPath, 'bot/chat-index.sqlite');
});

test('ds-bot 内置来源按 STORAGE_MANIFEST 拆成独立区域，只声明持久团队数据', () => {
  const bot = BUILTIN_PLUGIN_DATA_SOURCES.find((s) => s.id === 'ds-bot');
  assert.ok(bot, '必须内置 ds-bot 来源');
  const configAreas = bot.areas.filter((a) => a.role === 'config');
  assert.deepEqual(configAreas.map((a) => a.relPath), [
    'bot/state.json',
    'bot/script-schedules.json',
    'bot/segment-notes',
    'bot/coordination.sqlite',
    'bot/ledger',
    'bot/memory',
    'bot/plugin-data',
    'bot/browser-profiles',
    'bot/browser-downloads',
    'bot/learning',
    'bot/im',
    'bot/btw',
    'bot/side',
    'bot/avatars',
    'bot/backgrounds',
    'bot/handoff-results',
    'bot/reports',
    'bot/task-reports',
    'bot/group-lines',
    'bot/group-logs',
  ]);
  // 每个区域有自己的显示名字典键（内置区域必须走 zh/en 字典，不写中文字面量）
  const labelKeys = configAreas.map((a) => a.labelKey);
  assert.ok(labelKeys.every((k) => typeof k === 'string' && k.startsWith('pluginAreaLabel.')));
  assert.equal(new Set(labelKeys).size, labelKeys.length, '不同区域不得共用显示名键');

  // 目录区域内部继续按清单排除可重建子项/浏览器 cookies
  const memory = configAreas.find((a) => a.relPath === 'bot/memory');
  assert.ok(memory);
  assert.deepEqual(memory.excludeRel, ['reviewed.json']);
  assert.equal(isExcludedRel(memory, 'bot/memory/reviewed.json'), true, '记忆评审游标可重建');
  assert.equal(isExcludedRel(memory, 'bot/memory/journal.jsonl'), false);
  const browser = configAreas.find((a) => a.relPath === 'bot/browser-profiles');
  assert.ok(browser);
  assert.deepEqual(browser.excludeRel, ['*/cookies.json']);
  assert.equal(isExcludedRel(browser, 'bot/browser-profiles/b1/cookies.json'), true, '浏览器 cookies 不收录');
  assert.equal(isExcludedRel(browser, 'bot/browser-profiles/b1/prefs.json'), false);

  const entries = configAreas.map((area) => ({ source: bot, area }));
  const excluded = [
    '.env',
    'api-tokens.json',
    'api-uploads/file.bin',
    'browser-profiles/b1/cookies.json',
    'chat-index.sqlite',
    'chat-index.sqlite-wal',
    'chat-map/x',
    'chat-tails/b1.json',
    'connectors/x/grok/auth.json',
    'inflight.json',
    'logs/run.log',
    'mcp.json',
    'memory/reviewed.json',
    'ocr.json',
    'phone.json',
    'plugin-catalog-cache.json',
    'plugin-kill-list.json',
    'secret-files/x',
    'secret-refs/x',
    'secrets.json',
    'secrets.lock',
    'state.lock',
    'state.json.123.abc.tmp',
    'telemetry.json',
    'transfer-wal/x',
    'ui-plugin-consent.json',
    'update.json',
    'usage.sqlite',
    'usage.sqlite-shm',
    'workspace/notes.md',
    'xai-plan.json',
  ];
  for (const rel of excluded) {
    assert.equal(areaOfPath(entries, 'dshHome', `bot/${rel}`), null, `必须不声明 bot/${rel}`);
  }

  const kept = [
    'state.json',
    'script-schedules.json',
    'memory/journal.jsonl',
    'memory/pending.json',
    'ledger/group.jsonl',
    'coordination.sqlite',
    'im/channel.json',
    'learning/state.json',
    'plugin-data/pkg/data.json',
    'browser-profiles/b1/prefs.json',
    'browser-downloads/file.bin',
    'avatars/a.png',
    'backgrounds/b.png',
    'segment-notes/a.md',
    'btw/a.json',
    'side/a.json',
    'handoff-results/a.bin',
    'reports/a.md',
    'task-reports/a.md',
    'group-lines/a.jsonl',
    'group-logs/a.jsonl',
  ];
  for (const rel of kept) {
    assert.ok(areaOfPath(entries, 'dshHome', `bot/${rel}`) !== null, `必须声明 bot/${rel}`);
  }
});

test('角色 → 分区：config 进 pluginData，assets 进 pluginAssets，cache 两个都不进', () => {
  assert.equal(sectionOfRole('config'), 'pluginData');
  assert.equal(sectionOfRole('assets'), 'pluginAssets');
  assert.equal(sectionOfRole('cache'), null);

  const config = areasForSection(BUILTIN_PLUGIN_DATA_SOURCES, 'pluginData').map((e) => e.area.relPath);
  const assets = areasForSection(BUILTIN_PLUGIN_DATA_SOURCES, 'pluginAssets').map((e) => e.area.relPath);
  assert.ok(config.includes('storages/schedule.json'), 'storages 配置归 pluginData');
  assert.ok(config.includes('bot/state.json'), 'ds-bot 团队状态归 pluginData');
  assert.ok(config.includes('bot/memory'), 'ds-bot 记忆归 pluginData');
  assert.ok(!config.includes('storages/session_projcache'), 'cache 不进任何分区');
  assert.deepEqual(assets, [], '内置来源已无 assets 区域（第三方插件资产改由 dsh.dataDirs 声明）');
});

test('夹具 mnemon skills 与注入来源临时文件的排除（含通配形态）', () => {
  const skills = sourceOf('fixture-mnemon', [{
    root: 'osHome', relPath: '.mnemon/skills', role: 'assets', excludeRel: ['market'],
  }]).areas[0];
  assert.ok(skills);
  assert.equal(skills.role, 'assets');
  assert.ok(!isExcludedRel(skills, '.mnemon/skills/ledger.json'), '技能台账必须进包');
  assert.ok(isExcludedRel(skills, '.mnemon/skills/market/cache/official.json'), '市场清单缓存排除');

  const ab = sourceOf('fixture-any-background', [{
    root: 'osHome', relPath: '.dsh/.dsh-any-background-data', role: 'assets',
    excludeRel: ['*.upload.tmp', '*.download.tmp'],
  }]).areas[0];
  assert.ok(ab);
  assert.equal(ab.role, 'assets');
  assert.ok(!isExcludedRel(ab, '.dsh/.dsh-any-background-data/theme-config.json'));
  assert.ok(!isExcludedRel(ab, '.dsh/.dsh-any-background-data/rotation/a.jpg'));
  assert.ok(isExcludedRel(ab, '.dsh/.dsh-any-background-data/wallpaper.upload.tmp'), '上传中途文件排除');
  assert.ok(isExcludedRel(ab, '.dsh/.dsh-any-background-data/video.download.tmp'), '下载中途文件排除');
  assert.ok(isExcludedRel(ab, '.dsh/.dsh-any-background-data/sub/f.wallpaper.upload.tmp'), '通配按 basename 也命中');
  assert.ok(!isExcludedRel(ab, '.dsh/.dsh-any-background-data/upload.tmp.bak'), '通配不吃后缀以外的内容');
});

test('最长前缀归属：子区域下的文件归子区域，不是它祖先的配置区域', () => {
  const fixture = sourceOf('fixture-nested', [
    { root: 'osHome', relPath: '.fixture', role: 'config', excludeRel: ['uploads', 'cache'] },
    { root: 'osHome', relPath: '.fixture/uploads', role: 'assets' },
    { root: 'osHome', relPath: '.fixture/cache', role: 'cache' },
  ]);
  const entries: AreaEntry[] = fixture.areas.map((area) => ({ source: fixture, area }));
  const hit = areaOfPath(entries, '.fixture/uploads/a.mp4');
  assert.equal(hit?.area.relPath, '.fixture/uploads');
  assert.equal(hit?.area.role, 'assets');

  // 配置分区视角：upload 路径被祖先区域的 excludeRel 挡住 → 判 null（导入侧据此拒绝写）
  const configOnly = areasForSection([fixture], 'pluginData');
  assert.equal(areaOfPath(configOnly, '.fixture/uploads/a.mp4'), null);
  assert.equal(areaOfPath(configOnly, '.fixture/config.json')?.area.relPath, '.fixture');
});

test('双 root 同名：同名 relPath 在 osHome 与 dshHome 是两个不同区域', () => {
  const osSource = sourceOf('os-source', [{ root: 'osHome', relPath: 'bot', role: 'config' }]);
  const dshSource = sourceOf('dsh-source', [{ root: 'dshHome', relPath: 'bot', role: 'config' }]);
  const entries: AreaEntry[] = [
    { source: osSource, area: osSource.areas[0]! },
    { source: dshSource, area: dshSource.areas[0]! },
  ];

  const osHit = areaOfPath(entries, 'osHome', 'bot');
  const dshHit = areaOfPath(entries, 'dshHome', 'bot');
  assert.equal(osHit?.source.id, 'os-source');
  assert.equal(dshHit?.source.id, 'dsh-source');
  assert.notEqual(osHit?.area, dshHit?.area, '同名 relPath 不得指向同一个区域对象');

  const unitIds = [osHit!, dshHit!].map((e) => `pluginData:${areaKey(e.area.root, e.area.relPath)}`);
  assert.deepEqual(unitIds, ['pluginData:bot', 'pluginData:@$bot']);
  assert.equal(new Set(unitIds).size, 2, '双 root 同名必须在单元 id 上仍然唯一');

  // 两参旧签名等价于 root='osHome'
  assert.equal(areaOfPath(entries, 'bot')?.source.id, 'os-source');

  // 最长前缀与 root 同时生效
  const nested = sourceOf('nested', [{ root: 'dshHome', relPath: 'bot/nested', role: 'config' }]);
  const withNested: AreaEntry[] = [...entries, { source: nested, area: nested.areas[0]! }];
  assert.equal(areaOfPath(withNested, 'dshHome', 'bot/nested/x')?.area.relPath, 'bot/nested');
  assert.equal(areaOfPath(withNested, 'osHome', 'bot/nested/x')?.area.relPath, 'bot');
});

test('身份：areaKey / encodeRootRef / splitRootRef 同一 (root, rel) 往返不变', () => {
  assert.equal(areaKey('osHome', 'bot'), 'bot');
  assert.equal(areaKey('dshHome', 'bot'), '@$bot');
  assert.equal(areaKey('dshHome', 'bot/chat-index.sqlite'), '@$bot/chat-index.sqlite');
  assert.equal(areaKey('osHome', '/abs'), null);
  assert.equal(areaKey('dshHome', 'a/../b'), null);

  const cases = [
    ['osHome', 'bot', 'bot'],
    ['osHome', '.dsh/bot', '.dsh/bot'],
    ['dshHome', 'bot', '@$/bot'],
    ['dshHome', 'storages/schedule.json', '@$/storages/schedule.json'],
  ] as const;
  for (const [root, rel, ref] of cases) {
    assert.equal(encodeRootRef(root, rel), ref);
    const decoded = splitRootRef(ref);
    assert.deepEqual(decoded, { root, rel });
    assert.equal(encodeRootRef(decoded!.root, decoded!.rel), ref, '编码/解码必须互逆');
  }

  // `@$` 是 dshHome 保留前缀：不是 `@$/rel` 的 `@$xxx` 一律 null，绝不回退成 osHome 路径
  assert.equal(splitRootRef('@$foo'), null);
  assert.equal(splitRootRef('@$bot'), null);
  assert.equal(splitRootRef('@$$x'), null);

  // 非法形状一律 null：不剥前缀猜根
  for (const bad of ['@$', '@$/', '@$/../x', '@$\\bot', '@$//x', '/abs', 'a/../b', 'a/', '', null, 42]) {
    assert.equal(splitRootRef(bad), null, JSON.stringify(bad));
  }
});

test('空间换算：dshHomePrefixInOsHome 只认同一目录边界，缺失参数返回 null', () => {
  assert.equal(dshHomePrefixInOsHome('C:/Users/x', 'C:/Users/x/.dsh'), '.dsh');
  assert.equal(dshHomePrefixInOsHome('C:\\Users\\x\\', 'C:\\Users\\x\\.dsh'), '.dsh', '反斜杠与尾斜杠归一');
  assert.equal(dshHomePrefixInOsHome('C:/Users/X', 'c:/users/x/.dsh'), '.dsh', 'Windows 形态大小写不敏感');
  assert.equal(dshHomePrefixInOsHome('C:/Users/x', 'C:/Users/x'), '', '两个根重合是合法空前缀');
  assert.equal(dshHomePrefixInOsHome('C:/Users/x', 'D:/dsh/.dsh'), null, 'OS home 之外');
  assert.equal(dshHomePrefixInOsHome('C:/Users/x', 'C:/Users/x2/.dsh'), null, '目录边界不是字符串前缀');
  assert.equal(dshHomePrefixInOsHome(undefined, 'C:/Users/x/.dsh'), null);
  assert.equal(dshHomePrefixInOsHome('C:/Users/x', ''), null);
});

test('空间换算：dshHomeRelOfOsHomeRel 按段边界剥前缀', () => {
  assert.equal(dshHomeRelOfOsHomeRel('.dsh', '.dsh/bot'), 'bot');
  assert.equal(dshHomeRelOfOsHomeRel('.dsh', '.dshx/bot'), null, '段边界：.dshx 不是 .dsh');
  assert.equal(dshHomeRelOfOsHomeRel('.dsh', '.dsh'), '');
  assert.equal(dshHomeRelOfOsHomeRel('.dsh', 'bot'), null);
  assert.equal(dshHomeRelOfOsHomeRel(null, '.dsh/bot'), null);
  assert.equal(dshHomeRelOfOsHomeRel('', 'bot'), 'bot', '空前缀 = 两个根重合');
  assert.equal(dshHomeRelOfOsHomeRel('.dsh', '/abs'), null);
});

test('挖洞：只收 cache 区域，命中按完整路径段且 root 必须相等', () => {
  const sources: PluginDataSource[] = [
    {
      id: 'ds-bot',
      packages: ['ds-bot'],
      evidence: 'documented',
      areas: [
        { root: 'dshHome', relPath: 'bot', role: 'config' },
        { root: 'dshHome', relPath: 'bot/chat-index.sqlite', role: 'cache' },
      ],
    },
    {
      id: 'storages',
      packages: [],
      evidence: 'measured',
      areas: [
        { root: 'dshHome', relPath: 'storages/session_projcache', role: 'cache' },
        { root: 'dshHome', relPath: 'storages/session_projcache.json', role: 'cache' },
        { root: 'osHome', relPath: '.fixture/cache', role: 'cache' },
      ],
    },
  ];
  const holes = cacheHolesOf(sources);
  assert.deepEqual(holes, [
    { root: 'dshHome', rel: 'bot/chat-index.sqlite' },
    { root: 'dshHome', rel: 'storages/session_projcache' },
    { root: 'dshHome', rel: 'storages/session_projcache.json' },
    { root: 'osHome', rel: '.fixture/cache' },
  ]);

  assert.equal(isUnderCacheHole('dshHome', 'bot/chat-index.sqlite', holes), true);
  assert.equal(isUnderCacheHole('dshHome', 'bot/chat-index.sqlite.bak', holes), false, '不是字符串前缀');
  assert.equal(isUnderCacheHole('dshHome', 'botx/chat-index.sqlite', holes), false, '段边界');
  assert.equal(isUnderCacheHole('dshHome', 'bot', holes), false, '祖先不命中子路径洞');
  assert.equal(isUnderCacheHole('osHome', 'bot/chat-index.sqlite', holes), false, 'root 必须相等');
  assert.equal(isUnderCacheHole('dshHome', 'storages/session_projcache/a.json', holes), true, '目录洞含整棵子树');
});

test('重叠消解：内置可收集区域 shadow 声明；内置 cache 不 shadow', () => {
  const botSource: PluginDataSource = {
    id: 'ds-bot',
    packages: ['ds-bot'],
    evidence: 'documented',
    areas: [
      { root: 'dshHome', relPath: 'bot', role: 'config', envOverrides: ['DSH_HOME'] },
      { root: 'dshHome', relPath: 'bot/chat-index.sqlite', role: 'cache' },
    ],
  };

  const declaredBot = sourceOf('declared:p', [{ root: 'osHome', relPath: '.dsh/bot', role: 'config' }], ['p']);
  const droppedOut = resolveDeclaredOverlaps([botSource], [declaredBot], '.dsh');
  assert.deepEqual(droppedOut.kept, []);
  assert.deepEqual(droppedOut.dropped.map((s) => s.id), ['declared:p']);
  assert.deepEqual(droppedOut.shadowed, [{
    pkg: 'p',
    path: '.dsh/bot',
    root: 'osHome',
    shadowedBy: { sourceId: 'ds-bot', root: 'dshHome', relPath: 'bot' },
  }]);

  // 内置 cache（storages/session_projcache）不挡同路径声明：cache 只是「知道但不带」
  const storages = BUILTIN_PLUGIN_DATA_SOURCES.find((s) => s.id === 'dsh-storages')!;
  const declaredCache = sourceOf('declared:q', [
    { root: 'osHome', relPath: '.dsh/storages/session_projcache', role: 'config' },
  ], ['q']);
  const cacheOut = resolveDeclaredOverlaps([storages], [declaredCache], '.dsh');
  assert.equal(cacheOut.kept.length, 1);
  assert.equal(cacheOut.kept[0]?.areas[0]?.relPath, '.dsh/storages/session_projcache');
  assert.deepEqual(cacheOut.dropped, []);
  assert.deepEqual(cacheOut.shadowed, []);

  // 段边界：.dshx/bot 不在 .dsh/bot 之下
  const declaredNear = sourceOf('declared:r', [{ root: 'osHome', relPath: '.dshx/bot', role: 'config' }]);
  assert.equal(resolveDeclaredOverlaps([botSource], [declaredNear], '.dsh').kept.length, 1);

  // 只有部分区域被覆盖：来源保留，仅剥掉命中区域
  const mixed = sourceOf('declared:s', [
    { root: 'osHome', relPath: '.dsh/bot', role: 'config' },
    { root: 'osHome', relPath: '.dsh/other', role: 'config' },
  ], ['s']);
  const mixedOut = resolveDeclaredOverlaps([botSource], [mixed], '.dsh');
  assert.equal(mixedOut.kept.length, 1);
  assert.deepEqual(mixedOut.kept[0]?.areas.map((a) => a.relPath), ['.dsh/other']);
  assert.deepEqual(mixedOut.shadowed, [{
    pkg: 's',
    path: '.dsh/bot',
    root: 'osHome',
    shadowedBy: { sourceId: 'ds-bot', root: 'dshHome', relPath: 'bot' },
  }]);

  // prefix 未知（null）时不做跨根换算：.dsh/bot 与 dshHome 的 bot 无法证明是同一目录
  assert.equal(resolveDeclaredOverlaps([botSource], [declaredBot], null).kept.length, 1);
});

test('C 预留根：合法包名生成三段区域，非法包名丢弃', () => {
  const sources = reservedRootSources(['dsh-foo', '@scope/bar', 'dsh-foo']);
  assert.equal(sources.length, 2, '同名包按首次出现去重');
  const first = sources[0];
  assert.equal(first?.id, 'reserved:dsh-foo');
  assert.deepEqual(first?.packages, ['dsh-foo']);
  assert.equal(first?.evidence, 'fixture');
  assert.deepEqual(first?.areas.map((a) => [a.root, a.relPath, a.role]), [
    ['dshHome', 'plugin-data/dsh-foo', 'config'],
    ['dshHome', 'plugin-data/dsh-foo/assets', 'assets'],
    ['dshHome', 'plugin-data/dsh-foo/cache', 'cache'],
  ]);
  assert.deepEqual(first?.areas[0]?.excludeRel, ['assets', 'cache']);
  assert.equal(sectionOfRole(first!.areas[2]!.role), null, 'cache 区域不属于任何分区（section 归属 null）');
  assert.equal(sources[1]?.areas[0]?.relPath, 'plugin-data/@scope/bar');

  for (const bad of ['', 'Bad', 'UPPER/x', '@scope/', '@scope//x', '../x', 'a\\b', 'a..b', '@Scope/x']) {
    assert.deepEqual(reservedRootSources([bad]), [], bad);
  }
});

test('relInArea / isExcludedRel：文件区域精确匹配，目录区域前缀匹配', () => {
  const fileArea: PluginDataArea = { root: 'osHome', relPath: '.x/state.json', role: 'config' };
  assert.equal(relInArea(fileArea, '.x/state.json'), true);
  assert.equal(relInArea(fileArea, '.x/state.json.bak'), false);

  const dirArea: PluginDataArea = { root: 'osHome', relPath: '.x', role: 'config', excludeRel: ['cache'] };
  assert.equal(relInArea(dirArea, '.x/a/b'), true);
  assert.equal(isExcludedRel(dirArea, '.x/cache'), true);
  assert.equal(isExcludedRel(dirArea, '.x/cache/deep/b'), true);
  assert.equal(isExcludedRel(dirArea, '.x/cacheX'), false, '前缀必须是完整路径段');
  assert.equal(isExcludedRel(dirArea, '.x/a'), false);
});

test('normalizeHomeRel：拒绝一切可能越界的写法，反斜杠归一为 POSIX', () => {
  assert.equal(normalizeHomeRel('.a/b'), '.a/b');
  assert.equal(normalizeHomeRel('.a\\b'), '.a/b');
  assert.equal(normalizeHomeRel('  .a/b  '), '.a/b');

  for (const bad of ['', '  ', '/abs/x', 'C:/x', 'a/../b', '..', './a', 'a/', 'a//b', 'a/\u0000b', 42, null, undefined]) {
    assert.equal(normalizeHomeRel(bad), null, JSON.stringify(bad));
  }
});

test('normalizeHomeRel：`~` 段一律拒绝，`~foo` 这类合法目录名不误伤', () => {
  // 写 `~/.x` 的声明意图是家目录，而本函数拼出来的是 `<home>/~/.x`：静默收错位置，故判非法。
  for (const bad of ['~', '~/.my-plugin', '.x/~/y', '~/.a/b']) {
    assert.equal(normalizeHomeRel(bad), null, JSON.stringify(bad));
  }
  assert.equal(normalizeHomeRel('~backup'), '~backup');
  assert.equal(normalizeHomeRel('a/~b/c'), 'a/~b/c');
});

test('parseDeclaredAreas：`~` 路径整条丢弃（reason invalid-path），同插件其它声明不受影响', () => {
  const parsed = parseDeclaredAreas('dsh-fake', {
    dsh: { dataDirs: [
      { path: '~/.my-plugin' },
      { path: '.fake', role: 'config' },
    ] },
  });
  assert.equal(parsed?.areas.length, 1, '只有合法那条进结果');
  assert.equal(parsed?.areas[0]?.relPath, '.fake');
  assert.deepEqual(parsed?.dropped.map((d) => d.reason), ['invalid-path']);
});

test('parseDeclaredAreas：单条非法只丢该条，合法区域照常保留（root 恒 osHome）', () => {
  const parsed = parseDeclaredAreas('dsh-fake', {
    dsh: { dataDirs: [
      { path: '.fake', role: 'config' },
      { path: '/abs' },
      { path: 'a/../b' },
      null,
      { path: '.fake/assets', role: 'assets', exclude: ['tmp', '/abs'] },
    ] },
  });
  assert.equal(parsed.areas.length, 2);
  assert.equal(parsed.source?.areas, parsed.areas, 'source.areas 与 areas 是同一份数据');
  assert.deepEqual(parsed.areas.map((a) => [a.root, a.relPath, a.role]), [
    ['osHome', '.fake', 'config'],
    ['osHome', '.fake/assets', 'assets'],
  ]);
  assert.deepEqual(parsed.areas[1]?.excludeRel, ['tmp'], '非法 exclude 项照旧过滤');
  assert.deepEqual(parsed.dropped, [
    { path: '/abs', reason: 'invalid-path' },
    { path: 'a/../b', reason: 'invalid-path' },
    { path: '(dataDirs[3])', reason: 'not-an-object' },
  ]);

  // 没有声明 ≠ 声明坏了
  const none = parseDeclaredAreas('p', { dsh: {} });
  assert.equal(none.source, null);
  assert.deepEqual(none.areas, []);
  assert.deepEqual(none.dropped, []);

  // 稀疏数组的空槽按「非对象」逐条丢弃，不得被 forEach 静默跳过（旧实现对空槽判 null）
  const sparse: unknown[] = [{ path: '.ok' }];
  sparse.length = 2;
  const sparseParsed = parseDeclaredAreas('p', { dsh: { dataDirs: sparse } });
  assert.equal(sparseParsed.areas.length, 1);
  assert.deepEqual(sparseParsed.dropped, [{ path: '(dataDirs[1])', reason: 'not-an-object' }]);
  assert.equal(parseDeclaredDataDirs('p', { dsh: { dataDirs: sparse } }), null);

  // `@$` 是 dshHome 保留前缀：声明里出现即整条丢弃（reason 单独一类），同源合法区域照常保留
  const reserved = parseDeclaredAreas('p', {
    dsh: { dataDirs: [{ path: '@$weird', role: 'config' }, { path: '.ok', role: 'config' }] },
  });
  assert.deepEqual(reserved.areas.map((a) => a.relPath), ['.ok']);
  assert.deepEqual(reserved.dropped, [{ path: '@$weird', reason: 'reserved-prefix' }]);
  assert.equal(
    parseDeclaredDataDirs('p', { dsh: { dataDirs: [{ path: '@$weird' }] } }),
    null,
    '保留前缀 → 整条丢弃',
  );
});

test('parseDeclaredDataDirs：合法声明解析成来源；任一区域非法整条丢弃（旧契约不变）', () => {
  const source = parseDeclaredDataDirs('dsh-fake', {
    dsh: { dataDirs: [
      { path: '.fake-plugin', role: 'config', env: ['FAKE_DATA_DIR'] },
      { path: '.fake-plugin/uploads', role: 'assets', exclude: ['tmp'] },
    ] },
  });
  assert.ok(source);
  assert.equal(source?.id, 'declared:dsh-fake');
  assert.deepEqual(source?.packages, ['dsh-fake']);
  assert.equal(source?.areas.length, 2);
  assert.deepEqual(source?.areas[0]?.envOverrides, ['FAKE_DATA_DIR']);
  assert.deepEqual(source?.areas[1]?.excludeRel, ['tmp']);
  assert.equal(source?.areas[1]?.role, 'assets');
  assert.ok(source?.areas.every((a) => a.root === 'osHome'));

  // 缺省角色 = config
  assert.equal(parseDeclaredDataDirs('p', { dsh: { dataDirs: [{ path: '.p' }] } })?.areas[0]?.role, 'config');

  // 整条丢弃的形态
  assert.equal(parseDeclaredDataDirs('p', null), null);
  assert.equal(parseDeclaredDataDirs('p', {}), null);
  assert.equal(parseDeclaredDataDirs('p', { dsh: {} }), null);
  assert.equal(parseDeclaredDataDirs('p', { dsh: { dataDirs: [] } }), null);
  assert.equal(parseDeclaredDataDirs('p', { dsh: { dataDirs: 'nope' } }), null);
  assert.equal(parseDeclaredDataDirs('p', { dsh: { dataDirs: [{ path: '/abs' }] } }), null, '绝对路径 → 整条丢弃');
  assert.equal(parseDeclaredDataDirs('p', { dsh: { dataDirs: [{ path: '.ok' }, { path: '../escape' }] } }), null, '任一非法 → 整条丢弃');

  // 与逐区域解析同源：全合法时包装结果 === 新函数的 source
  const okManifest = { dsh: { dataDirs: [{ path: '.ok' }] } };
  assert.deepEqual(parseDeclaredDataDirs('p', okManifest), parseDeclaredAreas('p', okManifest).source);
});

test('AU-4：claimedDshHomeTopLevels 按本机前缀把 osHome 区域换算进 dshHome 命名空间', () => {
  const statics = claimedDshHomeTopLevels();
  assert.ok(statics.includes('storages') && statics.includes('bot') && statics.includes('plugin-data'));
  assert.equal(statics.includes('.mnemon'), false, '静态清单只管 dshHome 区域');

  const mapped = claimedDshHomeTopLevels(undefined, '.dsh');
  assert.equal(mapped.includes('.mnemon'), false, '.mnemon 不在 .dsh 之下，不属于 dshHome 命名空间');
  const custom = sourceOf('fixture', [{ root: 'osHome', relPath: '.dsh/.foo/data', role: 'config' }]);
  const customMapped = claimedDshHomeTopLevels([custom], '.dsh');
  assert.ok(customMapped.includes('.foo'), '$DSH_HOME 在 ~/.dsh 时 .dsh/.foo/data 换算到 dshHome 的 .foo');
  assert.ok(mapped.includes('storages'), 'dshHome 区域照旧保留');

  const sameCustom = sourceOf('fixture-same', [{ root: 'osHome', relPath: '.foo/data', role: 'config' }]);
  const same = claimedDshHomeTopLevels([sameCustom], '');
  assert.ok(same.includes('.foo'), '两个根重合时 osHome 区域原样映射');
  assert.equal(claimedDshHomeTopLevels(undefined, '').includes('.mnemon'), false,
    'mnemon 已不在内置表，两个根重合时也不再凭空映射');
  assert.equal(BUILTIN_PLUGIN_DATA_SOURCES.some((s) => s.id === 'dsh-ops'), false,
    'dsh-ops 的 ~/.fastctx 是已移除组件的遗留态，2026-11-30 按 A 方案整条移除（见表头未收录说明）');
  assert.equal(BUILTIN_PLUGIN_DATA_SOURCES.some((s) => s.id === 'mnemon'), false,
    'mnemon 于 2026-12-18 移出内置来源，改由插件自述 dsh.dataDirs 提供');
  assert.equal(claimedDshHomeTopLevels([custom], null).includes('.foo'), false, '未知前缀不换算');
});

test('parseDeclaredAreas：label 是纯显示名 —— 坏形状只丢 label，绝不丢区域', () => {
  const parsed = parseDeclaredAreas('dsh-fake', {
    dsh: { dataDirs: [
      { path: '.fake', role: 'config', label: '  设置  ' },
      { path: '.fake/media', role: 'assets', label: '' },
      { path: '.fake/cache', role: 'cache', label: 'x'.repeat(41) },
      { path: '.fake/tmp', label: 'a\nb' },
      { path: '.fake/ok', label: 42 },
    ] },
  });
  assert.equal(parsed.areas.length, 5, 'label 非法不影响区域本身（只有 path 非法才丢）');
  assert.equal(parsed.areas[0]?.label, '设置', '两端空白裁掉');
  assert.equal(parsed.areas[1]?.label, undefined, '空串 = 没写');
  assert.equal(parsed.areas[2]?.label, undefined, '超过 40 字符按没写处理（不截断）');
  assert.equal(parsed.areas[3]?.label, undefined, '含换行等控制字符按没写处理');
  assert.equal(parsed.areas[4]?.label, undefined, '非字符串按没写处理');
  // 身份只有 root + relPath：label 不参与 key
  assert.deepEqual(parsed.areas.map((a) => a.relPath), ['.fake', '.fake/media', '.fake/cache', '.fake/tmp', '.fake/ok']);
});

test('内置来源：每个区域都有人话显示名（字典键，不把中文写进内核），且显示名不进身份', () => {
  for (const source of BUILTIN_PLUGIN_DATA_SOURCES) {
    const seen = new Map<string, string>();
    for (const area of source.areas) {
      const key = area.labelKey;
      assert.equal(typeof key, 'string', `${source.id} / ${area.relPath} 必须有显示名字典键`);
      assert.ok(key !== undefined && key.startsWith('pluginAreaLabel.'), `${source.id} 的显示名必须走字典（zh/en 各一份）`);
      assert.equal(area.label, undefined, '内置来源不得写中文字面量（i18n 守卫会拦）');
      const owner = seen.get(key ?? '');
      if (owner !== undefined) {
        // 同一份数据的两种载体（`x` 目录与 `x.json` 单文件）可以同名
        const related = owner.startsWith(area.relPath + '.') || area.relPath.startsWith(owner + '.');
        assert.ok(related, `${source.id}：不同区域不能共用同一个显示名（${key}）`);
      }
      seen.set(key ?? '', area.relPath);
    }
  }
  // 身份只认 root + relPath：显示名不进 id
  assert.equal(areaKey('osHome', '.x'), '.x');
  assert.equal(areaKey('dshHome', 'bot'), '@$bot');
});


test('parseDeclaredAreas：id / backup / include / required 各自的边界', () => {
  const parsed = parseDeclaredAreas('dsh-fake', {
    dsh: { dataDirs: [
      { path: '.a', id: 'alpha', role: 'cache' },
      { path: '.b', id: 'beta', backup: 'skip', include: ['sub', 'b.txt', '/abs'] },
      { path: '.c', id: 'beta' },
      { path: '.d', id: 'Bad Id' },
      { path: '.e', required: true, backup: 'yes' },
      { path: '.f', kind: 'nonsense', role: 'assets' },
    ] },
  });
  const byPath = (p: string) => parsed.areas.find((a) => a.relPath === p);
  const alpha = byPath('.a');
  assert.equal(alpha?.areaId, 'alpha');
  assert.equal(alpha?.role, 'cache');
  assert.equal(areaBackup(alpha!), 'skip', 'role=cache 的备份缺省是 skip');
  assert.equal(areaSection(alpha!), null, 'cache 不进任何分区');

  const beta = byPath('.b');
  assert.equal(beta?.backup, 'skip');
  assert.deepEqual(beta?.includeRel, ['sub', 'b.txt'], '非法 include 项照旧过滤');
  assert.equal(areaBackup(beta!), 'skip');
  assert.equal(areaSection(beta!), null, 'backup=skip 的区域不进任何分区');
  assert.equal(areaSection({ ...beta!, backup: 'take' }), 'pluginData');

  assert.deepEqual(parsed.dropped.map((d) => [d.path, d.reason]), [
    ['.c', 'duplicate-id'],
    ['.d', 'invalid-id'],
  ]);
  assert.equal(byPath('.e')?.required, true);
  assert.equal(byPath('.e')?.backup, undefined, 'backup 只认 skip');
  assert.equal(byPath('.f')?.role, 'assets', 'role 照旧生效');
  assert.equal(Object.hasOwn(byPath('.f') as object, 'kind'), false, 'kind 不是字段：写了也当未知字段忽略');
});

test('parseDeclaredAreas：include / exclude / env 里的非法项逐项进 warnings（区域照常保留）', () => {
  const parsed = parseDeclaredAreas('dsh-fake', {
    dsh: { dataDirs: [{
      path: '.x',
      include: ['ok/sub', 'a/'],
      env: ['MY_DIR', '', 42],
      exclude: ['cache/', '/abs', 'fine', '~/x'],
    }] },
  });
  const area = parsed.areas[0];
  assert.equal(parsed.areas.length, 1, '写错一项不丢区域');
  assert.deepEqual(area?.includeRel, ['ok/sub']);
  assert.deepEqual(area?.envOverrides, ['MY_DIR'], '空串与非字符串均应被过滤并告警');
  assert.deepEqual(area?.excludeRel, ['fine']);
  assert.deepEqual(parsed.warnings, [
    { path: '.x', field: 'include', value: 'a/' },
    { path: '.x', field: 'env', value: '' },
    { path: '.x', field: 'env', value: '42' },
    { path: '.x', field: 'exclude', value: 'cache/' },
    { path: '.x', field: 'exclude', value: '/abs' },
    { path: '.x', field: 'exclude', value: '~/x' },
  ], '顺序 = 区域里 include → env → exclude 的求值顺序');
});

test('parseDeclaredAreas：单项告警有上限（一条坏声明不该把报告撑到几千行）', () => {
  const parsed = parseDeclaredAreas('dsh-fake', {
    dsh: { dataDirs: [{ path: '.y', exclude: Array.from({ length: 30 }, (_, i) => `bad${i}/`) }] },
  });
  assert.equal(parsed.warnings.length, 20);
  assert.equal(parsed.areas.length, 1, '告警被截断，区域不受影响');
});

test('parseDeclaredAreas：children 按父相对解析路径，子身份派生成 <父id>/<相对段>', () => {
  const parsed = parseDeclaredAreas('pkg-a', {
    dsh: {
      dataDirs: [
        {
          path: '.pkg-a',
          id: 'main',
          children: [
            { path: 'media/assets', role: 'assets' },
            { path: 'cache', role: 'cache', id: 'cache' },
          ],
        },
      ],
    },
  });
  const byPath = new Map(parsed.areas.map((a) => [a.relPath, a]));
  assert.equal(parsed.dropped.length, 0);
  assert.equal(byPath.get('.pkg-a')?.areaId, 'main');
  assert.equal(byPath.get('.pkg-a')?.declaredId, 'main');
  // 多段相对段照样相对父：拼成完整 home 相对路径
  assert.equal(byPath.get('.pkg-a/media/assets')?.parentIndex, 0);
  assert.equal(byPath.get('.pkg-a/media/assets')?.areaId, 'main/media/assets');
  assert.equal(byPath.get('.pkg-a/media/assets')?.declaredId, undefined);
  // 自己写了 id 就用自己写的
  assert.equal(byPath.get('.pkg-a/cache')?.areaId, 'cache');

  // V3-D-01 父子扣除：同一个 ref 在**全部分区**里只能归一个区域。
  const sources: PluginDataSource[] = [
    { id: 'declared:pkg-a', packages: ['pkg-a'], evidence: 'fixture', areas: parsed.areas },
  ];
  const allAreas = ([...(['pluginData', 'pluginAssets'] as const)].flatMap(
    (section) => areasForSection(sources, section),
  ));
  const ownersOf = (ref: string): AreaEntry[] =>
    allAreas.filter((e) => relInArea(e.area, ref) && !isExcludedRel(e.area, ref));
  assert.equal(ownersOf('.pkg-a/media/assets/hero.png').length, 1, '子区文件只出现一次');
  assert.equal(ownersOf('.pkg-a/settings.json').length, 1, '父区域自己的文件照常收录');
  assert.equal(ownersOf('.pkg-a/cache/blob.bin').length, 0, '缓存子区不得跟着父区域进包');
});

test('parseDeclaredAreas：children 支持无父 id、skip/cache 容器、父 include 白名单与子独立策略，并拦截非法 children / 超深 / 父字面 exclude 冲突', () => {
  // 1. 无父 id + backup:skip / role:cache 容器均可合法挂 children
  const container = parseDeclaredAreas('pkg-container', {
    dsh: {
      dataDirs: [
        {
          path: '.pkg-c',
          backup: 'skip',
          children: [{ path: 'presets', role: 'config' }],
        },
        {
          path: '.pkg-cache-root',
          role: 'cache',
          children: [{ path: 'keep', role: 'assets' }],
        },
      ],
    },
  });
  assert.equal(container.dropped.length, 0);
  assert.deepEqual(
    container.areas.map((a) => a.relPath),
    ['.pkg-c', '.pkg-c/presets', '.pkg-cache-root', '.pkg-cache-root/keep'],
  );

  // 2. 非法 children / 父字面 exclude 冲突 / 超过 maxDepth=5 / 非法子 path
  const parsed = parseDeclaredAreas('pkg-b', {
    dsh: {
      dataDirs: [
        {
          path: '.pkg-b',
          exclude: ['uploads', '*.log'],
          children: [
            { path: 'uploads', role: 'assets' },
            { path: '../escape' },
            { path: 'ok', role: 'assets', children: [] },
            {
              path: 'l2',
              children: [{
                path: 'l3',
                children: [{
                  path: 'l4',
                  children: [{
                    path: 'l5',
                    children: [{ path: 'l6' }],
                  }],
                }],
              }],
            },
          ],
        },
      ],
    },
  });
  const reasons = parsed.dropped.map((d) => d.reason);
  assert.ok(reasons.includes('child-excluded-by-parent'), '父字面 exclude 直接覆盖子 path 必须拦截');
  assert.ok(reasons.includes('invalid-path'));
  assert.ok(reasons.includes('invalid-children'), '空 children 数组非法');
  assert.ok(reasons.includes('max-depth-exceeded'), '超过 5 层嵌套必须拦截');
  assert.ok(parsed.areas.some((a) => a.relPath === '.pkg-b/l2/l3/l4/l5'), '第 5 层仍合法');
  assert.equal(parsed.areas.some((a) => a.relPath.endsWith('/l6')), false, '第 6 层被拦截');
});

test('parseDeclaredAreas：resolve 只认 ~ 首段与顶层 key；allowOutsideHome 只认严格 true', () => {
  const parsed = parseDeclaredAreas('pkg-c', {
    dsh: {
      dataDirs: [
        { path: '.pkg-c', id: 'main', resolve: { from: '~/.pkg-c/config.json', key: 'dataPath' } },
        { path: '.pkg-c/bad', resolve: { from: '/abs/config.json', key: 'dataPath' } },
        { path: '.pkg-c/bad-key', resolve: { from: '.pkg-c/config.json', key: '  ' } },
        { path: '.pkg-c/flag', allowOutsideHome: 'yes' },
        { path: '.pkg-c/out', id: 'out', allowOutsideHome: true },
      ],
    },
  });
  const byPath = new Map(parsed.areas.map((a) => [a.relPath, a]));
  assert.deepEqual(byPath.get('.pkg-c')?.resolve, { from: '~/.pkg-c/config.json', key: 'dataPath' });
  assert.equal(byPath.get('.pkg-c/bad')?.resolve, undefined, '绝对路径的 from 非法，字段按缺省处理');
  assert.equal(byPath.get('.pkg-c/bad-key')?.resolve, undefined, '空 key 非法');
  assert.ok(parsed.warnings.some((w) => w.field === 'resolve' && w.path === '.pkg-c/bad'));
  assert.ok(parsed.warnings.some((w) => w.field === 'allowOutsideHome' && w.path === '.pkg-c/flag'));
  assert.equal(byPath.get('.pkg-c/flag')?.allowOutsideHome, undefined, '非布尔的开关按没写处理');
  assert.equal(byPath.get('.pkg-c/out')?.allowOutsideHome, true);
});

test('parseDeclaredAreas：allowOutsideHome 却没写 id 的区域整条丢弃（id-required）', () => {
  const parsed = parseDeclaredAreas('pkg-d', {
    dsh: {
      dataDirs: [
        { path: '.pkg-d', id: 'main' },
        { path: '.pkg-d/outside', allowOutsideHome: true },
      ],
    },
  });
  assert.equal(parsed.areas.length, 1);
  assert.deepEqual(parsed.dropped, [{ path: '.pkg-d/outside', reason: 'id-required' }]);
});

test('isExcludedRel：** 跨任意层，* 只跨一段（`diag/**` 同时命中 diag 自身）', () => {
  const area = {
    root: 'osHome' as const,
    relPath: '.p',
    role: 'config' as const,
    excludeRel: ['diag/**', '*.log'],
  };
  assert.equal(isExcludedRel(area, '.p/diag/a/b/c.txt'), true);
  assert.equal(isExcludedRel(area, '.p/diag/a'), true);
  assert.equal(isExcludedRel(area, '.p/diag'), true, '`diag/**` 的零段匹配 = 整棵排除');
  assert.equal(isExcludedRel(area, '.p/x/y/a.log'), true, '无 / 的模式按 basename 比');
  assert.equal(isExcludedRel(area, '.p/x/y/a.log.z'), false);
  assert.equal(isExcludedRel(area, '.p/other/diag/a'), false, '** 只从模式起点跨层，不漂移');
});

test('isWithinAnyPrefix：空清单=全部命中，前缀按整段边界，自身不算命中', () => {
  assert.equal(isWithinAnyPrefix('a/b/c.txt', []), true);
  assert.equal(isWithinAnyPrefix('a/b/c.txt', ['a']), true);
  assert.equal(isWithinAnyPrefix('a/b/c.txt', ['a/b']), true);
  assert.equal(isWithinAnyPrefix('ab/c.txt', ['a']), false, '不是整段前缀就不算');
  assert.equal(isWithinAnyPrefix('a', ['a/b']), false);
});

test('绝对根：`//` ref 编解码互逆、`areaKey` 与 ref 同形，非法形状不猜根', () => {
  assert.equal(encodeRootRef('absolute', 'D:/GameData/media'), '//D:/GameData/media');
  assert.equal(encodeRootRef('absolute', 'home/other/media'), '//home/other/media');
  assert.deepEqual(splitRootRef('//D:/GameData/media'), { root: 'absolute', rel: 'D:/GameData/media' });
  assert.deepEqual(splitRootRef('//home/other/media'), { root: 'absolute', rel: 'home/other/media' });
  assert.equal(areaKey('absolute', 'D:/GameData/media'), '//D:/GameData/media');
  // 只接受规范化形态：盘符小写、尾斜杠之类一律不接（同一个物理目录不能有两个身份）
  assert.equal(encodeRootRef('absolute', 'd:/x'), null);
  assert.equal(encodeRootRef('absolute', 'D:/x/'), null);
  // 拒绝：空、纯前缀、多余斜杠、盘根无段、点段、尾斜杠
  assert.equal(splitRootRef('//'), null);
  assert.equal(splitRootRef('///home/x'), null);
  assert.equal(splitRootRef('//D:/'), null);
  assert.equal(splitRootRef('//home/../x'), null);
  assert.equal(splitRootRef('//home/x/'), null);
  // 纯增量：单个 `/` 开头在此前就被拒，因此 `//` 不会与今天的合法 home 相对路径撞车
  assert.equal(splitRootRef('/home/x'), null);
});

test('主目录外绝对路径的禁区：系统目录与主目录重叠一律拒绝', () => {
  assert.equal(isForbiddenAbsolutePath('D:/Windows/System32'), true);
  assert.equal(isForbiddenAbsolutePath('D:/Program Files/app'), true);
  assert.equal(isForbiddenAbsolutePath('D:/ProgramData/x'), true);
  assert.equal(isForbiddenAbsolutePath('D:/Users/bob/Pictures'), true);
  assert.equal(isForbiddenAbsolutePath('/etc/passwd'), true);
  assert.equal(isForbiddenAbsolutePath('/home/other/media'), true);
  assert.equal(isForbiddenAbsolutePath('/usr/local/bin'), true);
  // 普通数据盘与用户自选目录放行
  assert.equal(isForbiddenAbsolutePath('D:/GameData/media'), false);
  assert.equal(isForbiddenAbsolutePath('E:/SteamLibrary/steamapps'), false);
  // 与主目录重叠：等于或作为祖先时拒绝（同盘才可能重叠）
  assert.equal(isForbiddenAbsolutePath('D:/Data', 'D:/Data'), true);
  assert.equal(isForbiddenAbsolutePath('D:/Data', 'D:/Data/sub'), true);
  assert.equal(isForbiddenAbsolutePath('D:/Other', 'D:/Data'), false);
  // 非法形态（不是绝对路径）一律视为禁区
  assert.equal(isForbiddenAbsolutePath('Data/media'), true);
});

test('`resolve` 落位：相对走主目录、主目录内绝对转 home 相对、越界要开关并过禁区', () => {
  const HOME = 'D:/Users/me';
  const areaWith = (dataDirs: unknown[]): PluginDataArea => {
    const parsed = parseDeclaredAreas('pkg', { name: 'pkg', dsh: { dataDirs } });
    assert.equal(parsed.dropped.length, 0, '样例声明本身必须合法');
    return parsed.areas[0]!;
  };
  const relative = areaWith([
    { path: 'cache-fallback', id: 'c', resolve: { from: 'cfg/config.json', key: 'cacheDir' } },
  ]);
  // 相对值：按主目录解析，根仍是 osHome
  assert.deepEqual(resolveAreaPosition(relative, 'cache', HOME), {
    root: 'osHome', relPath: 'cache', disposition: 'resolved',
  });
  // 主目录内的绝对路径：转成 home 相对，不产生第二种身份（也不需要 allowOutsideHome）
  assert.deepEqual(resolveAreaPosition(relative, 'D:/Users/me/.we/media', HOME), {
    root: 'osHome', relPath: '.we/media', disposition: 'resolved',
  });
  // 主目录外但没写开关：位置回落到声明的 path
  assert.deepEqual(resolveAreaPosition(relative, 'D:/GameData/media', HOME), {
    root: 'osHome', relPath: 'cache-fallback', disposition: 'not-allowed',
  });
  const outside = areaWith([
    { path: 'cache-fallback', id: 'c', allowOutsideHome: true, resolve: { from: 'cfg/config.json', key: 'cacheDir' } },
  ]);
  assert.deepEqual(resolveAreaPosition(outside, 'D:/GameData/media', HOME), {
    root: 'absolute', relPath: 'D:/GameData/media', disposition: 'resolved',
  });
  // 禁区优先于开关
  assert.deepEqual(resolveAreaPosition(outside, 'D:/Windows/System32', HOME), {
    root: 'osHome', relPath: 'cache-fallback', disposition: 'forbidden',
  });
  // 空值与非法值都属正常回落
  assert.equal(resolveAreaPosition(relative, '', HOME).disposition, 'fallback');
  assert.equal(resolveAreaPosition(relative, '../escape', HOME).disposition, 'fallback');
  assert.equal(resolveAreaPosition(relative, null, HOME).disposition, 'fallback');
});

test('V3-D-01 跨分区父子：子区文件只归子区，父区不再收录同一份字节', () => {
  const sources = [sourceOf('pkg-x', [
    { root: 'osHome', relPath: '.pkg-x', role: 'config', excludeRel: ['tmp'] },
    { root: 'osHome', relPath: '.pkg-x/assets', role: 'assets' },
  ])];
  const config = areasForSection(sources, 'pluginData');
  const assets = areasForSection(sources, 'pluginAssets');
  const all = [...config, ...assets];
  assert.equal(all.length, 2);
  // 跨分区：父在 pluginData、子在 pluginAssets，同一路径只能有一个 owner
  assert.equal(ownerOfRef('osHome', '.pkg-x/assets/hero.png', all)?.area.relPath, '.pkg-x/assets');
  assert.equal(ownerOfRef('osHome', '.pkg-x/settings.json', all)?.area.relPath, '.pkg-x');
  // 扣除项记在父区域上，作者写的 excludeRel 一字不动（声明台账比对读它）
  const parent = config[0]!.area;
  assert.deepEqual(parent.deductedRel, ['assets']);
  assert.deepEqual(parent.excludeRel, ['tmp']);
  assert.equal(isExcludedRel(parent, '.pkg-x/assets/hero.png'), true);
  assert.equal(isExcludedRel(parent, '.pkg-x/tmp/x.bin'), true, '手写排除照旧');
  assert.equal(isExcludedByDeclaration(parent, '.pkg-x/assets/hero.png'), false, '这不是作者写的排除');
  assert.equal(isDeductedRel(parent, '.pkg-x/assets/hero.png'), true);
});

test('V3-D-01 同长度重叠：同来源重复声明按后到者优先，两来源争同一路径即抛', () => {
  const one = sourceOf('pkg-y', [
    { root: 'osHome', relPath: '.pkg-y', role: 'config', label: 'first' },
    { root: 'osHome', relPath: '.pkg-y', role: 'config', label: 'second' },
  ]);
  const entries = one.areas.map((area) => ({ source: one, area }));
  assert.equal(ownerOfRef('osHome', '.pkg-y/a.json', entries)?.area.label, 'second', '后到者优先');

  // 两个来源都要同一条路径：不是能靠排序消解的重复，必须抛（不许静默挑一个）
  const a = sourceOf('pkg-a', [{ root: 'osHome', relPath: '.dup', role: 'config' }]);
  const b = sourceOf('pkg-b', [{ root: 'osHome', relPath: '.dup', role: 'config' }]);
  const both = [
    ...a.areas.map((area) => ({ source: a, area })),
    ...b.areas.map((area) => ({ source: b, area })),
  ];
  assert.throws(() => ownerOfRef('osHome', '.dup/x.json', both), /duplicate-owner/);
});

test('V3-D-01 / P0-1 父子扣除为 v1 固定语义：cache 与 backup:skip 子区域同样从父区扣除', () => {
  const sources = [sourceOf('pkg-z', [
    { root: 'osHome', relPath: '.pkg-z', role: 'config' },
    { root: 'osHome', relPath: '.pkg-z/assets', role: 'assets' },
    { root: 'osHome', relPath: '.pkg-z/cache', role: 'cache' },
    { root: 'osHome', relPath: '.pkg-z/logs', role: 'config', backup: 'skip' },
  ])];
  const config = areasForSection(sources, 'pluginData');
  assert.equal(config.length, 1);
  assert.equal(config[0]!.area.excludeRel, undefined, '不改写作者手写的 excludeRel');
  assert.deepEqual(config[0]!.area.deductedRel, ['assets', 'cache', 'logs']);
  assert.equal(isExcludedRel(config[0]!.area, '.pkg-z/assets/hero.png'), true);
  assert.equal(isExcludedRel(config[0]!.area, '.pkg-z/cache/thumb.bin'), true);
  assert.equal(isExcludedRel(config[0]!.area, '.pkg-z/logs/app.log'), true);
});

test('V3-D-01 扣除只沿同一 root：osHome 与 dshHome 同名路径互不扣除', () => {
  const sources = [sourceOf('pkg-r', [
    { root: 'osHome', relPath: '.pkg-r', role: 'config' },
    { root: 'dshHome', relPath: '.pkg-r', role: 'config' },
    { root: 'dshHome', relPath: '.pkg-r/assets', role: 'assets' },
  ])];
  const home = areasForSection(sources, 'pluginData');
  const osArea = home.find((e) => e.area.root === 'osHome');
  const dshArea = home.find((e) => e.area.root === 'dshHome');
  assert.equal(osArea?.area.excludeRel, undefined, 'osHome 的区域不该被 dshHome 的子区扣掉');
  assert.deepEqual(dshArea?.area.deductedRel, ['assets']);
});

test('P1-2 覆盖集三分组：内置 / 声明 / absolute 各自独立，cache 不产生覆盖', () => {
  const builtin = sourceOf('mnemon', [
    { root: 'osHome', relPath: '.mnemon/data', role: 'config' },
    { root: 'osHome', relPath: '.mnemon/cache', role: 'cache' },
  ]);
  const declared = sourceOf('declared:dsh-x', [
    { root: 'osHome', relPath: '.x/data', role: 'config' },
    { root: 'dshHome', relPath: 'storages/x.json', role: 'config' },
    { root: 'absolute', relPath: 'D:/GameData/x', role: 'assets' },
  ], ['dsh-x']);
  const cover = ownerCoverage([builtin, declared]);
  assert.deepEqual(cover.builtin.osHome, ['.mnemon/data'], 'cache 不算覆盖');
  assert.deepEqual(cover.builtin.dshHome, []);
  assert.deepEqual(cover.declared.osHome, ['.x/data']);
  assert.deepEqual(cover.declared.dshHome, ['storages/x.json']);
  assert.deepEqual(cover.absolute.absolute, ['D:/GameData/x'], '绝对路径独立成组，不混进 osHome');
});

test('P1-2 全来源收敛：内置优先，被盖的一方点名，绝不静默挑一个', () => {
  const builtin = sourceOf('mnemon', [{ root: 'osHome', relPath: '.mnemon/data', role: 'config' }]);
  const declared = sourceOf('declared:dsh-x', [{ root: 'osHome', relPath: '.mnemon/data', role: 'config' }], ['dsh-x']);
  const result = convergeOwners([builtin, declared]);
  assert.equal(result.drops.length, 1, '每一次丢都要有记录');
  const drop = result.drops[0]!;
  assert.equal(drop.class, 'declared');
  assert.equal(drop.claimedBy, 'mnemon', '报告必须点名胜出者');
  assert.deepEqual(drop.relPath, '.mnemon/data');
  assert.deepEqual(result.dropped.map((s) => s.id), ['declared:dsh-x'], '整条消失的来源要能列出来');
  assert.deepEqual(result.kept.map((s) => s.id), ['mnemon'], '内置优先级保留');
});

test('P1-2 收敛不动不重叠的来源，也只按 (root, relPath) 判重', () => {
  const a = sourceOf('declared:dsh-a', [{ root: 'osHome', relPath: '.a', role: 'config' }], ['dsh-a']);
  const b = sourceOf('declared:dsh-b', [
    { root: 'osHome', relPath: '.b', role: 'config' },
    { root: 'dshHome', relPath: '.a', role: 'config' },
  ], ['dsh-b']);
  const result = convergeOwners([a, b]);
  assert.deepEqual(result.drops, [], '同名不同 root 不是重复（两个物理目录）');
  assert.deepEqual(result.kept.map((s) => s.id), ['declared:dsh-a', 'declared:dsh-b']);
});

test('P1-10 声明读法统一：无效枚举/类型错回落缺省并进 warnings；未知键进差集且不丢区域', () => {
  const parsed = parseDeclaredAreas('pkg-p10', {
    dsh: {
      dataDirs: [
        {
          path: '.p10/bad-enum',
          role: 'bogus',
          backup: 'none',
          required: 'yes',
          label: '',
          exclude: 'cache',
          exculde: ['tmp'],
          extraKey: 1,
        },
        {
          path: '.p10/good',
          role: 'assets',
          backup: 'skip',
          id: 'good',
          children: undefined,
          include: ['sub'],
          exclude: ['tmp'],
          env: ['P10_DIR'],
          required: true,
          label: 'Good Area',
          resolve: { from: '~/.p10/cfg.json', key: 'dir' },
          allowOutsideHome: true,
        },
      ],
    },
  });
  assert.equal(parsed.areas.length, 2, '错值与未知键不丢区域');
  const bad = parsed.areas[0]!;
  assert.equal(bad.role, 'config', '无效 role 回落缺省 config');
  assert.equal(bad.backup, undefined, '无效 backup 回落缺省 take');
  assert.equal(bad.required, undefined, '非布尔 required 回落缺省 false');
  assert.equal(bad.label, undefined);

  const badWarnings = parsed.warnings.filter((w) => w.path === '.p10/bad-enum');
  assert.deepEqual(
    badWarnings.map((w) => [w.field, w.value]),
    [
      ['unknownKey', 'exculde'],
      ['unknownKey', 'extraKey'],
      ['role', 'bogus'],
      ['backup', 'none'],
      ['required', 'yes'],
      ['label', ''],
      ['exclude', 'cache'],
    ],
  );
  assert.deepEqual(
    parsed.warnings.filter((w) => w.path === '.p10/good'),
    [],
    '全部 12 个契约字段写法合法时零告警',
  );
});

test('P2-11/F4-16 区域规模上限：单包超 MAX_DECLARED_AREAS_PER_PACKAGE 截断并显式记 areasTruncated', () => {
  assert.equal(MAX_DECLARED_AREAS_PER_PACKAGE, 100);
  assert.equal(MAX_TOTAL_DECLARED_AREAS, 500);
  const dirs = Array.from({ length: 120 }, (_, i) => ({ path: `.cap/area-${i}` }));
  const parsed = parseDeclaredAreas('pkg-cap', { dsh: { dataDirs: dirs } });
  assert.equal(parsed.areas.length, MAX_DECLARED_AREAS_PER_PACKAGE);
  assert.equal(parsed.areasTruncated, 20, '超出的 20 个区域必须记入 areasTruncated');
});

test('label 多语言支持：接受单字符串与 DSH 语言键对象，按精确→主语言→en→zh→首项回退', () => {
  assert.equal(normalizeAreaLabel('主题'), '主题');
  assert.deepEqual(normalizeAreaLabel({ zh: '主题', en: 'Themes' }), { zh: '主题', en: 'Themes' });
  assert.equal(normalizeAreaLabel({}), undefined, '空对象非法');
  assert.equal(normalizeAreaLabel({ 'bad key': 'x' }), undefined, '非法语言键拒收');
  assert.equal(normalizeAreaLabel({ zh: '' }), undefined, '空文案拒收');

  const multi = { zh: '上传素材', en: 'Uploads', ja: 'アップロード' };
  assert.equal(resolveAreaLabel(multi, 'zh'), '上传素材');
  assert.equal(resolveAreaLabel(multi, 'zh-CN'), '上传素材', '主语言前缀回退');
  assert.equal(resolveAreaLabel(multi, 'en'), 'Uploads');
  assert.equal(resolveAreaLabel(multi, 'en-US'), 'Uploads');
  assert.equal(resolveAreaLabel(multi, 'ja'), 'アップロード');
  assert.equal(resolveAreaLabel(multi, 'fr'), 'Uploads', '未知语言优先回退 en');
  assert.equal(resolveAreaLabel({ 'zh-CN': '中文' }, 'zh'), '中文', 'zh 命中 zh-CN');
  assert.equal(resolveAreaLabel('Plain', 'en'), 'Plain');

  const parsed = parseDeclaredAreas('pkg-i18n', {
    dsh: {
      dataDirs: [
        { path: '.i18n', label: { zh: '配置', en: 'Config' } },
        { path: '.i18n-bad', label: { zh: '' } },
      ],
    },
  });
  assert.deepEqual(parsed.areas[0]?.label, { zh: '配置', en: 'Config' });
  assert.equal(parsed.areas[1]?.label, undefined);
  assert.ok(parsed.warnings.some((w) => w.path === '.i18n-bad' && w.field === 'label'));
});
