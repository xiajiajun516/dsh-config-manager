import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  COVERAGE_LANDING,
  COVERAGE_ROOTS,
  EXTRAS_EXCLUDED_TOP_LEVEL,
  EXTRAS_META_BASENAMES,
  PARTIALLY_COVERED_BY,
  PACKAGE_META_PREFIX,
  classifyPath,
  hasStaticRoots,
  isExtrasEligibleTopLevel,
} from './coverage-map.ts';
import { SECTION_IDS } from './section-registry.ts';
import type { SectionId } from './types.ts';

const NO_OTHER_PROFILES = { otherProfiles: [] as string[] };

test('覆盖地图：每个分区都有一行（Record<SectionId> 的运行时对账）', () => {
  assert.deepEqual(Object.keys(COVERAGE_ROOTS).sort(), [...SECTION_IDS].sort());
  assert.deepEqual(Object.keys(COVERAGE_LANDING).sort(), [...SECTION_IDS].sort());
  assert.deepEqual(Object.keys(PARTIALLY_COVERED_BY).sort(), [...SECTION_IDS].sort());
  for (const id of SECTION_IDS) {
    const spec = COVERAGE_ROOTS[id];
    if ('roots' in spec) {
      assert.ok(spec.roots.length > 0, `${id} 声明了静态根却给空数组（应用 dynamic 表达）`);
      for (const root of spec.roots) {
        assert.ok(!root.startsWith('/'), `${id} 的根必须是 home 相对路径：${root}`);
        assert.ok(!root.includes('\\'), `${id} 的根必须是 POSIX：${root}`);
      }
    } else {
      assert.ok(spec.dynamic.length > 0, `${id} 的 dynamic 标签不能为空`);
    }
    assert.ok(hasStaticRoots(id) === ('roots' in spec), `${id} hasStaticRoots 与声明不符`);
  }
});

test('覆盖地图：新增分区漏一行会编译期报错（这里用「键集合恰好等于 SECTION_IDS」兜运行期）', () => {
  const extras: SectionId = 'extras';
  assert.ok(Object.hasOwn(COVERAGE_ROOTS, extras));
  assert.deepEqual(COVERAGE_ROOTS[extras], { dynamic: 'unowned-top-level' });
});

test('分类：静态根命中的路径归属对应分区', () => {
  const cases: { rel: string; section: SectionId }[] = [
    { rel: 'settings.yaml', section: 'settings' },
    { rel: 'sessions/abc/0001.jsonl', section: 'sessions' },
    { rel: 'attachments/sha256/ab/cd', section: 'attachments' },
    { rel: 'skills/pdf/tools/run.ts', section: 'skills' },
    { rel: 'AGENTS.md', section: 'agentInstructions' },
    { rel: 'storages/workspace.json', section: 'workspaces' },
    { rel: 'sync/sync-config.json', section: 'self' },
    { rel: 'cordis.patch.yml', section: 'plugins' },
  ];
  for (const c of cases) {
    const res = classifyPath(c.rel, NO_OTHER_PROFILES);
    assert.equal(res.bucket, 'covered', c.rel);
    assert.equal(res.sectionId, c.section, c.rel);
  }
});

test('分类：`.env` 与无人认领的顶层文件 → unknown（不判敏感，归属与内容策略分家）', () => {
  assert.deepEqual(classifyPath('.env', NO_OTHER_PROFILES), { bucket: 'unknown' });
  assert.deepEqual(classifyPath('.env.local', NO_OTHER_PROFILES), { bucket: 'unknown' });
  assert.deepEqual(classifyPath('my-notes.md', NO_OTHER_PROFILES), { bucket: 'unknown' });
  assert.deepEqual(classifyPath('weird/dir/file.bin', NO_OTHER_PROFILES), { bucket: 'unknown' });
});

test('分类：别的 profile → skipped/otherProfile；本 profile 内 → dynamic', () => {
  const opts = { otherProfiles: ['work', 'test'] };
  assert.deepEqual(classifyPath('profiles/work/cordis.patch.yml', opts), { bucket: 'skipped', skipCode: 'otherProfile' });
  assert.deepEqual(classifyPath('profiles/test/skills/x/SKILL.md', opts), { bucket: 'skipped', skipCode: 'otherProfile' });
  assert.deepEqual(classifyPath('profiles/default/cordis.patch.yml', opts), { bucket: 'dynamic' });
});

test('分类：结构性跳过（node_modules / .git / cache / log / tmp）', () => {
  const cases: [string, string][] = [
    ['skills/x/node_modules/left-pad/index.js', 'nodeModules'],
    ['.git/objects/pack/x.pack', 'dotGit'],
    ['cache/http/abc', 'cache'],
    ['market/cache/index.json', 'cache'],
    ['logs/2026-11-24.log', 'log'],
    ['tmp/build/out.bin', 'tmp'],
  ];
  for (const [rel, code] of cases) {
    assert.deepEqual(classifyPath(rel, NO_OTHER_PROFILES), { bucket: 'skipped', skipCode: code }, rel);
  }
});

test('分类：归一化（反斜杠 / ./ / 重复斜杠 / 尾部斜杠 / 空）', () => {
  assert.equal(classifyPath('./sessions//a/', NO_OTHER_PROFILES).sectionId, 'sessions');
  assert.equal(classifyPath('sessions\\a\\b', NO_OTHER_PROFILES).sectionId, 'sessions');
  assert.deepEqual(classifyPath('', NO_OTHER_PROFILES), { bucket: 'unknown' });
  assert.deepEqual(classifyPath('.', NO_OTHER_PROFILES), { bucket: 'unknown' });
});

test('extras：排除表由静态根派生（profiles / 其它分区顶层 / 结构性噪声）', () => {
  for (const seg of ['profiles', 'sessions', 'skills', 'storages', 'settings.yaml', 'sync', 'attachments', 'node_modules', '.git']) {
    assert.ok(EXTRAS_EXCLUDED_TOP_LEVEL.includes(seg), `应排除 ${seg}`);
  }
  for (const seg of ['my-dir', 'tools', 'docs', 'not-owned.txt']) {
    assert.ok(isExtrasEligibleTopLevel(seg), `应允许 ${seg}`);
  }
  assert.deepEqual(EXTRAS_META_BASENAMES, ['symlinks.json', 'excluded.json']);
  // 载体在包内是 `meta/extras/symlinks.json`（不在 `extras/` 下），所以顶层同名文件是**用户文件**，
  // 必须允许收集 —— 按 basename 排除会把它悄悄吞掉（§3b「同名用户文件不得被遮蔽」）。
  assert.equal(isExtrasEligibleTopLevel('symlinks.json'), true);
  assert.equal(isExtrasEligibleTopLevel('excluded.json'), true);
  assert.equal(PACKAGE_META_PREFIX, 'meta/');
  assert.equal(isExtrasEligibleTopLevel(''), false);
});

test('partial 声明：extras 与共享目录的分区互相声明，别的分区不得凭空认领', () => {
  assert.ok(PARTIALLY_COVERED_BY['extras'].includes('workspaces'));
  assert.ok(PARTIALLY_COVERED_BY['plugins'].includes('mcp'));
  assert.ok(!PARTIALLY_COVERED_BY['skills'].includes('extras'));
  for (const id of SECTION_IDS) {
    assert.ok(!PARTIALLY_COVERED_BY[id].includes(id), `${id} 不能把自己列进 partiallyCoveredBy`);
  }
});

test('分层：coverage-map 不 import src/core/**（类型层铁律）', () => {
  const source = readFileSync(new URL('./coverage-map.ts', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1] ?? '');
  for (const spec of imports) {
    assert.ok(!spec.startsWith('../core/'), `coverage-map 不得 import core：${spec}`);
    assert.ok(!spec.startsWith('node:'), `coverage-map 不得 import node 内建：${spec}`);
  }
});

test('A 方案 · 认领顶层段：与 pluginData 内置来源一致，且刻意不进 extras 排除表', async () => {
  const { CLAIMED_DSH_HOME_TOP_LEVELS, EXTRAS_EXCLUDED_TOP_LEVEL } = await import('./coverage-map.ts');
  const { claimedDshHomeTopLevels } = await import('../core/plugin-data-registry.ts');
  assert.deepEqual([...CLAIMED_DSH_HOME_TOP_LEVELS].slice().sort(), claimedDshHomeTopLevels());
  for (const top of CLAIMED_DSH_HOME_TOP_LEVELS) {
    if (top === 'plugin-data' || top === 'bot') {
      assert.equal(EXTRAS_EXCLUDED_TOP_LEVEL.includes(top), false, `${top} 必须留给 extras 报让位`);
    }
  }
});
