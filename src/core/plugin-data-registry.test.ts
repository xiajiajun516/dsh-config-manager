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
  cacheHolesOf, claimedDshHomeTopLevels, dshHomePrefixInOsHome, dshHomeRelOfOsHomeRel, encodeRootRef,
  isExcludedRel, isUnderCacheHole, isWithinAnyPrefix, normalizeHomeRel, parseDeclaredAreas,
  parseDeclaredDataDirs, relInArea, resolveDeclaredOverlaps, reservedRootSources, sectionOfRole, splitRootRef,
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
  // 本机实测的两个来源必须真有 measured 证据（其余是文档取证，不得美化）
  assert.equal(BUILTIN_PLUGIN_DATA_SOURCES.find((s) => s.id === 'mnemon')?.evidence, 'measured');
  assert.equal(BUILTIN_PLUGIN_DATA_SOURCES.find((s) => s.id === 'dsh-storages')?.evidence, 'measured');
});

test('root：旧内置来源逐条标 osHome，dshHome 来源逐条标 dshHome', () => {
  const legacy = new Set(['wallpaper-engine', 'mnemon', 'any-background', 'opencode2dsh']);
  for (const source of BUILTIN_PLUGIN_DATA_SOURCES) {
    for (const area of source.areas) {
      assert.ok(area.root === 'osHome' || area.root === 'dshHome', `${source.id}/${area.relPath}`);
      if (legacy.has(source.id)) assert.equal(area.root, 'osHome', `${source.id}/${area.relPath}`);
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
  const botConfig = bot?.areas.find((a) => a.role === 'config');
  assert.equal(botConfig?.root, 'dshHome');
  assert.equal(botConfig?.relPath, 'bot');
  // 只列 DS_BOT_HOME：该区域的根就是 $DSH_HOME，把 DSH_HOME 也列上会让真机（几乎都设了它）恒判覆盖并跳过
  assert.deepEqual(botConfig?.envOverrides, ['DS_BOT_HOME']);
  assert.deepEqual(botConfig?.excludeRel, ['logs', 'state.lock']);
  const botCache = bot?.areas.find((a) => a.role === 'cache');
  assert.equal(botCache?.root, 'dshHome');
  assert.equal(botCache?.relPath, 'bot/chat-index.sqlite');
});

test('角色 → 分区：config/memory 进 pluginData，assets 进 pluginAssets，cache 两个都不进', () => {
  assert.equal(sectionOfRole('config'), 'pluginData');
  // issue #163：记忆本身也进 pluginData（默认包含路径只放行 memory 区域）
  assert.equal(sectionOfRole('memory'), 'pluginData');
  assert.equal(sectionOfRole('assets'), 'pluginAssets');
  assert.equal(sectionOfRole('cache'), null);

  const config = areasForSection(BUILTIN_PLUGIN_DATA_SOURCES, 'pluginData').map((e) => e.area.relPath);
  const assets = areasForSection(BUILTIN_PLUGIN_DATA_SOURCES, 'pluginAssets').map((e) => e.area.relPath);
  assert.ok(config.includes('.dsh-wallpaper-engine'));
  assert.ok(config.includes('.mnemon/runtime'));
  assert.ok(!config.includes('.dsh-wallpaper-engine/uploads'), '大资产不得出现在配置分区');
  assert.ok(assets.includes('.dsh-wallpaper-engine/uploads'));
  assert.ok(config.includes('.mnemon/data'), 'memory 区域归 pluginData');
  assert.ok(config.includes('.mnemon/documents'), 'memory 区域归 pluginData');
  assert.ok(!assets.includes('.mnemon/data'), '记忆不是大资产，不得落 pluginAssets');
  assert.ok(assets.includes('.mnemon/skills'), 'mnemon 的技能台账（ledger.json）是用户资产');
  assert.ok(assets.includes('.dsh/.dsh-any-background-data'), '主题壁纸/视频/字体是用户资产，不是配置');
  assert.ok(!config.includes('.dsh/.dsh-any-background-data'));
  assert.ok(![...config, ...assets].includes('.dsh-wallpaper-engine/cache'), '缓存永不进任何分区');
});

test('issue #163 · mnemon 的记忆区域角色：data/documents = memory，runtime 仍是 config', () => {
  const areas = BUILTIN_PLUGIN_DATA_SOURCES.find((s) => s.id === 'mnemon')?.areas ?? [];
  const roleOf = (relPath: string): string | undefined => areas.find((a) => a.relPath === relPath)?.role;
  assert.equal(roleOf('.mnemon/data'), 'memory');
  assert.equal(roleOf('.mnemon/documents'), 'memory');
  assert.equal(roleOf('.mnemon/runtime'), 'config', '运行时状态可重建，不该跟着默认集走');

  // 其它插件不得借着这次改动被默认带走
  const wallpaper = BUILTIN_PLUGIN_DATA_SOURCES.find((s) => s.id === 'wallpaper-engine')?.areas ?? [];
  assert.ok(!wallpaper.some((a) => a.role === 'memory'), 'wallpaper 的设置与上传都不是记忆');
  const nonMemory = areasForSection(BUILTIN_PLUGIN_DATA_SOURCES, 'pluginData')
    .filter((e) => e.area.role !== 'memory')
    .map((e) => e.area.relPath);
  assert.ok(nonMemory.length > 0, '默认集必须存在「不默认带走」的区域，否则收窄规则形同虚设');
});

test('mnemon skills 与 any-background 临时文件的排除（含通配形态）', () => {
  const skills = BUILTIN_PLUGIN_DATA_SOURCES.find((s) => s.id === 'mnemon')
    ?.areas.find((a) => a.relPath === '.mnemon/skills');
  assert.ok(skills, '必须收录 .mnemon/skills');
  assert.ok(!isExcludedRel(skills, '.mnemon/skills/ledger.json'), '技能台账必须进包');
  assert.ok(isExcludedRel(skills, '.mnemon/skills/market/cache/official.json'), '市场清单缓存排除');

  const ab = BUILTIN_PLUGIN_DATA_SOURCES.find((s) => s.id === 'any-background')?.areas[0];
  assert.ok(ab, '必须内置 any-background');
  assert.equal(ab.role, 'assets');
  assert.ok(!isExcludedRel(ab, '.dsh/.dsh-any-background-data/theme-config.json'));
  assert.ok(!isExcludedRel(ab, '.dsh/.dsh-any-background-data/rotation/a.jpg'));
  assert.ok(isExcludedRel(ab, '.dsh/.dsh-any-background-data/wallpaper.upload.tmp'), '上传中途文件排除');
  assert.ok(isExcludedRel(ab, '.dsh/.dsh-any-background-data/video.download.tmp'), '下载中途文件排除');
  assert.ok(isExcludedRel(ab, '.dsh/.dsh-any-background-data/sub/f.wallpaper.upload.tmp'), '通配按 basename 也命中');
  assert.ok(!isExcludedRel(ab, '.dsh/.dsh-any-background-data/upload.tmp.bak'), '通配不吃后缀以外的内容');
});

test('最长前缀归属：uploads 下的文件归 uploads 区域，不是它祖先的配置区域', () => {
  const hit = areaOfPath(ALL, '.dsh-wallpaper-engine/uploads/a.mp4');
  assert.equal(hit?.area.relPath, '.dsh-wallpaper-engine/uploads');
  assert.equal(hit?.area.role, 'assets');

  // 配置分区视角：upload 路径被祖先区域的 excludeRel 挡住 → 判 null（导入侧据此拒绝写）
  const configOnly = areasForSection(BUILTIN_PLUGIN_DATA_SOURCES, 'pluginData');
  assert.equal(areaOfPath(configOnly, '.dsh-wallpaper-engine/uploads/a.mp4'), null);
  assert.equal(areaOfPath(configOnly, '.dsh-wallpaper-engine/config.json')?.area.relPath, '.dsh-wallpaper-engine');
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
        { root: 'osHome', relPath: '.dsh-wallpaper-engine/cache', role: 'cache' },
      ],
    },
  ];
  const holes = cacheHolesOf(sources);
  assert.deepEqual(holes, [
    { root: 'dshHome', rel: 'bot/chat-index.sqlite' },
    { root: 'dshHome', rel: 'storages/session_projcache' },
    { root: 'dshHome', rel: 'storages/session_projcache.json' },
    { root: 'osHome', rel: '.dsh-wallpaper-engine/cache' },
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
  assert.deepEqual(droppedOut.shadowed, [{ pkg: 'p', path: '.dsh/bot' }]);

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
  assert.deepEqual(mixedOut.shadowed, [{ pkg: 's', path: '.dsh/bot' }]);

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
  assert.equal(statics.includes('.dsh-any-background-data'), false, '静态清单只管 dshHome 区域');

  const mapped = claimedDshHomeTopLevels(undefined, '.dsh');
  assert.ok(
    mapped.includes('.dsh-any-background-data'),
    '$DSH_HOME 在 ~/.dsh 时 .dsh/.dsh-any-background-data 就是 .dsh-any-background-data：' + JSON.stringify(mapped),
  );
  assert.ok(mapped.includes('storages'), 'dshHome 区域照旧保留');

  const same = claimedDshHomeTopLevels(undefined, '');
  assert.ok(same.includes('.mnemon'), '两个根重合时 osHome 区域原样映射');
  assert.equal(BUILTIN_PLUGIN_DATA_SOURCES.some((s) => s.id === 'dsh-ops'), false,
    'dsh-ops 的 ~/.fastctx 是已移除组件的遗留态，2026-11-30 按 A 方案整条移除（见表头未收录说明）');
  assert.equal(claimedDshHomeTopLevels(undefined, null).includes('.dsh-any-background-data'), false, '未知前缀不换算');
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
  assert.deepEqual(area?.envOverrides, ['MY_DIR'], '空串等于「没设」，既不告警也不留');
  assert.deepEqual(area?.excludeRel, ['fine']);
  assert.deepEqual(parsed.warnings, [
    { path: '.x', field: 'include', value: 'a/' },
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

test('isWithinAnyPrefix：空清单=全部命中，前缀按整段边界，自身不算命中', () => {
  assert.equal(isWithinAnyPrefix('a/b/c.txt', []), true);
  assert.equal(isWithinAnyPrefix('a/b/c.txt', ['a']), true);
  assert.equal(isWithinAnyPrefix('a/b/c.txt', ['a/b']), true);
  assert.equal(isWithinAnyPrefix('ab/c.txt', ['a']), false, '不是整段前缀就不算');
  assert.equal(isWithinAnyPrefix('a', ['a/b']), false);
});
