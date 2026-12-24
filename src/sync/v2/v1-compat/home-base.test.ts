/**
 * `home-base.ts`：v1 文件类分区的 home 基准目录适配。
 *
 * 判据有两条，都是「漂移即红」：
 * 1. 注册表里每个**文件类**分区都必须解析出基准（与 `src/core/backup.ts` 的加载期自检同口径）；
 * 2. 每个**非文件类**分区必须返回 `undefined`（不是 null）——两者在 rescan 里是不同理由，
 *    混同会让「v2 没有对象形态」被误报成「home 基准未知」。
 *
 * 这里直接对 `FILE_BASES` 断言，不复述那张表：一旦有人改表忘了改适配层，这条测试先红。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILE_BASES } from '../../../core/backup.ts';
import { SECTION_IDS, isFileSection } from '../../../schema/config.ts';
import { defaultHomeBaseOf, resolveHomeBase } from './home-base.ts';

test('every file section resolves a base, and it equals FILE_BASES verbatim', () => {
  const fileSections = SECTION_IDS.filter((id) => isFileSection(id));
  assert.ok(fileSections.length > 0);
  for (const section of fileSections) {
    const resolved = resolveHomeBase(section);
    assert.notEqual(resolved, undefined, `file section ${section} must resolve a base`);
    assert.notEqual(resolved, null, `file section ${section} must not report unknown`);
    assert.equal(resolved, FILE_BASES[section], `base drift for ${section}`);
    assert.equal(typeof resolved, 'string');
  }
});

test('non-file sections resolve undefined (not null): different rescan reason', () => {
  const nonFile = SECTION_IDS.filter((id) => !isFileSection(id));
  assert.ok(nonFile.length > 0);
  for (const section of nonFile) {
    assert.equal(resolveHomeBase(section), undefined, `${section} must be undefined`);
    assert.equal(FILE_BASES[section], undefined);
  }
});

test('empty string base is preserved: it means home root, not "unknown"', () => {
  const homeRootSections = SECTION_IDS.filter((id) => isFileSection(id) && FILE_BASES[id] === '');
  assert.ok(homeRootSections.length > 0, 'expected at least one home-root file section');
  for (const section of homeRootSections) {
    assert.equal(resolveHomeBase(section), '');
  }
});

test('defaultHomeBaseOf returns a resolver with identical behaviour', () => {
  const resolver = defaultHomeBaseOf();
  for (const section of SECTION_IDS) {
    assert.equal(resolver(section), resolveHomeBase(section), `mismatch for ${section}`);
  }
});
