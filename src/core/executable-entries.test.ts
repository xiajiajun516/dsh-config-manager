/**
 * 可执行文件清单的映射与排序（导入分析页折叠块的数据面）。
 *
 * 钉住三件容易回退的判定：
 *  ① 分区归属**精确 JSON 优先于目录前缀**（`custom/prompts.json` 是 prompts，不是 skills）；
 *  ② 未登记前缀一律 `unknown`（`meta/custom-data/symlinks.json` 看着像 extras，但 extras 的前缀是 `custom-data/`）；
 *  ③ 排序 = `SECTION_IDS` 的 applyOrder + `unknown` 最后 + 组内路径字典序（界面按出现顺序分组）。
 */
import test from 'node:test';
import assert from 'node:assert/strict'
import {
  EXECUTABLE_EXTENSIONS,
  UNKNOWN_SECTION,
  executableEntriesFromAnalysis,
  executableEntriesOf,
  isExecutableArchivePath,
  sectionOfArchivePath,
} from './executable-entries.ts';
import { SECTION_FILE_PREFIXES, SECTION_IDS, SECTION_JSON_PATHS } from '../schema/section-registry.ts';
import type { SectionId } from '../schema/types.ts';

/** SECTION_IDS 里的下标（applyOrder 升序）；`unknown` 恒排在最后。 */
function rankOf(id: SectionId | typeof UNKNOWN_SECTION): number {
  return id === UNKNOWN_SECTION ? SECTION_IDS.length : SECTION_IDS.indexOf(id);
}

test('EXECUTABLE_EXTENSIONS 是唯一来源且覆盖 §19.6 的十个扩展名', () => {
  assert.deepEqual(
    [...EXECUTABLE_EXTENSIONS].sort(),
    ['.bat', '.bin', '.cmd', '.dll', '.dylib', '.exe', '.jar', '.ps1', '.sh', '.so'],
  );
  for (const ext of EXECUTABLE_EXTENSIONS) {
    assert.ok(ext.startsWith('.') && ext === ext.toLowerCase(), '扩展名必须小写且带点：' + ext);
  }
});

test('isExecutableArchivePath 只认最后一段文件名、大小写不敏感', () => {
  assert.equal(isExecutableArchivePath('plugin-files/node.exe'), true);
  assert.equal(isExecutableArchivePath('NODE.EXE'), true);
  assert.equal(isExecutableArchivePath('scripts/run.Sh'), true);
  assert.equal(isExecutableArchivePath('a/b/tool.ps1'), true);
  assert.equal(isExecutableArchivePath('readme.md'), false);
  assert.equal(isExecutableArchivePath('noext'), false);
  // 目录名里带扩展名不算：最后一段才是文件
  assert.equal(isExecutableArchivePath('dir.exe/file.txt'), false);
  assert.equal(isExecutableArchivePath('dir.exe/run.sh'), true);
});

test('sectionOfArchivePath：精确 JSON 文件优先（不被同名目录前缀抢走）', () => {
  // 反例一：prompts 的 JSON 路径在 custom/ 下，绝不能认成 skills（skills 的前缀是 custom/skills/）
  assert.equal(sectionOfArchivePath('custom/prompts.json'), 'prompts');
  // 反例二：plugins 分区只有一个 JSON 文件
  assert.equal(sectionOfArchivePath('plugins/plugins.json'), 'plugins');
  // 全表回环：每个 JSON 分区路径都必须认回它自己的分区
  for (const id of SECTION_IDS) {
    const jsonPath = SECTION_JSON_PATHS[id];
    if (jsonPath === undefined) continue;
    assert.equal(sectionOfArchivePath(jsonPath), id, jsonPath + ' 必须归属 ' + id);
  }
});

test('sectionOfArchivePath：最长目录前缀 + 未登记前缀 → unknown', () => {
  assert.equal(sectionOfArchivePath('plugin-files/x.exe'), 'pluginFiles');
  assert.equal(sectionOfArchivePath('custom-data/dsh-runtimes/node-v22/node.exe'), 'customData');
  assert.equal(sectionOfArchivePath('sessions/2026-11-28/abc.jsonl'), 'sessions');
  assert.equal(sectionOfArchivePath('custom/skills/foo/SKILL.md'), 'skills');
  assert.equal(sectionOfArchivePath('agents/presets/team.yaml'), 'agentPresets');
  assert.equal(sectionOfArchivePath('plugin-data/npm-pkg/state.bin'), 'pluginData');
  // 反例三：extras 的**载体**在 meta/ 下，没有分区认领它
  assert.equal(sectionOfArchivePath('meta/custom-data/symlinks.json'), UNKNOWN_SECTION);
  assert.equal(sectionOfArchivePath('totally-new-section/a.dll'), UNKNOWN_SECTION);
  // 文件类前缀全表回环（前缀自身即该分区的条目）
  for (const id of SECTION_IDS) {
    const prefix = SECTION_FILE_PREFIXES[id];
    if (prefix === undefined) continue;
    assert.equal(sectionOfArchivePath(prefix + 'entry.exe'), id, prefix + ' 必须归属 ' + id);
  }
});

test('sectionOfArchivePath：反斜杠与前导 ./ 归一后再判定', () => {
  assert.equal(sectionOfArchivePath('.\\plugin-files\\a.exe'), 'pluginFiles');
  assert.equal(sectionOfArchivePath('./config/settings.json'), 'settings');
  assert.equal(sectionOfArchivePath('custom-data\\a\\b\\node.exe'), 'customData');
});

test('sectionOfArchivePath：`..` 按段折叠，不把越界的可执行文件算进别的分区（H5）', () => {
  // 归档里合法、解压后落在 custom/skills-archive/x.sh —— 只剥 `./` 会误判成 skills
  assert.equal(sectionOfArchivePath('custom/skills/../skills-archive/x.sh'), UNKNOWN_SECTION);
  assert.equal(sectionOfArchivePath('config/tmp/../settings.json'), 'settings');
  assert.equal(sectionOfArchivePath('custom-data/a/../b/node.exe'), 'customData');
  // `..` 越根：保留原段（不折成合法分区名，那等于给越界条目编造归属）
  assert.equal(sectionOfArchivePath('../plugin-files/a.exe'), UNKNOWN_SECTION);
  assert.equal(sectionOfArchivePath('../../config/settings.json'), UNKNOWN_SECTION);
});

test('executableEntriesOf：过滤非可执行条目，按分区 applyOrder 排序、unknown 最后', () => {
  const entries = executableEntriesOf([
    'totally-new-section/a.dll', // unknown
    'sessions/2026-11-28/tool.exe',
    'plugin-files/node.exe',
    'config/settings.json', // 非可执行 → 丢弃
    'custom-data/dsh-runtimes/node.exe',
    'readme.md', // 非可执行 → 丢弃
    'plugin-files/aaa.exe',
  ]);
  assert.deepEqual(entries.map((e) => e.path), [
    // 已知分区按 applyOrder（pluginFiles < sessions < extras）
    'plugin-files/aaa.exe',
    'plugin-files/node.exe',
    'sessions/2026-11-28/tool.exe',
    'custom-data/dsh-runtimes/node.exe',
    'totally-new-section/a.dll',
  ]);
  assert.deepEqual(entries.map((e) => e.section), [
    'pluginFiles', 'pluginFiles', 'sessions', 'customData', UNKNOWN_SECTION,
  ]);
  // 判据自证：分区序列本身单调（rank 不下降），组内路径字典序
  for (let i = 1; i < entries.length; i += 1) {
    const prev = entries[i - 1];
    const cur = entries[i];
    assert.ok(prev !== undefined && cur !== undefined);
    assert.ok(rankOf(prev.section) <= rankOf(cur.section), '分区顺序必须按 applyOrder');
    if (prev.section === cur.section) assert.ok(prev.path <= cur.path, '分区内必须按路径升序');
  }
});

test('executableEntriesOf：空输入 → 空数组（界面据此不渲染整块）', () => {
  assert.deepEqual(executableEntriesOf([]), []);
  assert.deepEqual(executableEntriesOf(['readme.md', 'config/ui.json']), []);
});

test('executableEntriesFromAnalysis：缺失 / 非法载荷一律回退空数组（旧结果兼容）', () => {
  assert.deepEqual(executableEntriesFromAnalysis(undefined), []);
  assert.deepEqual(executableEntriesFromAnalysis(null), []);
  assert.deepEqual(executableEntriesFromAnalysis({}), []);
  assert.deepEqual(executableEntriesFromAnalysis({ executableEntries: 'nope' }), []);
  assert.deepEqual(executableEntriesFromAnalysis({ executableEntries: [] }), []);
  // 逐条校验：只有字符串路径留下；未知分区名的条目降级到 unknown，不整包丢弃
  assert.deepEqual(
    executableEntriesFromAnalysis({
      executableEntries: [
        { section: 'not-a-section', path: 'weird/a.exe' },
        { section: 'customData', path: 42 },
        null,
        { section: 'customData', path: 'custom-data/node.exe' },
        { section: 'pluginFiles', path: 'plugin-files/node.exe' },
      ],
    }),
    [
      { section: 'pluginFiles', path: 'plugin-files/node.exe' },
      { section: 'customData', path: 'custom-data/node.exe' },
      { section: UNKNOWN_SECTION, path: 'weird/a.exe' },
    ],
  );
});

test('executableEntriesOf：path 用折叠后的相对路径，越根条目不收录（B-03）', () => {
  // 原样回填会产出 `section=sessions path="custom-data/../sessions/x.sh"` 的幻影行：
  // 分区按折叠后算，路径却还是没折叠的原文，UI 里两半自相矛盾。
  assert.deepEqual(executableEntriesOf(['custom-data/../sessions/x.sh']), [
    { section: 'sessions', path: 'sessions/x.sh' },
  ]);
  // 折叠后仍越根（以 `..` 开头）⇒ 没有合法落点，不收录（与该条目在解包阶段被拒同口径）
  assert.deepEqual(
    executableEntriesOf(['../settings.json', '../settings.sh', 'a/../../b.sh']),
    [],
  );
});
