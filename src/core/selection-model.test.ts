/**
 * 数据身份（`V3-A-01`）与选择键映射的单测。
 *
 * 钉住四件事：
 *  ① 身份锚在**声明路径**上：`resolve` 把位置搬到别处时身份不变（派生身份也不例外）；
 *  ② 旧路径键进别名表，`remapSelection` 能把旧勾选接回新身份（勾选不丢）；
 *  ③ 认不出来的键进 `unmapped`，绝不静默当作「没勾过」；
 *  ④ 同一包里派生 id 撞名时确定性消歧（后到者退回整串路径形态）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildIdentityTable, derivedAreaId, identityOf, packageNamespaceOf,
} from './plugin-data-registry.ts';
import type { PluginDataArea, PluginDataSource } from './plugin-data-registry.ts';
import {
  mergeIdentityMigrationPreviews, previewIdentityMigration, previewSectionIdentityMigration, remapSelection,
} from './selection-model.ts';

function sourceOf(id: string, areas: PluginDataArea[], packages: string[] = [id]): PluginDataSource {
  return { id, packages, evidence: 'fixture', areas };
}

const declared = (id: string, areas: PluginDataArea[], pkg: string): PluginDataSource =>
  sourceOf(id, areas, [pkg]);

test('V3-A-01 身份锚在声明路径：resolve 搬家后派生身份不变', () => {
  const before: PluginDataArea = { root: 'osHome', relPath: '.p/data', role: 'config' };
  const after: PluginDataArea = {
    root: 'osHome', relPath: '.p/data-moved', role: 'config', declaredRelPath: '.p/data',
  };
  const source = declared('declared:dsh-p', [], 'dsh-p');
  assert.equal(identityOf(source, before).key, 'id:dsh-p/data');
  assert.equal(identityOf(source, after).key, 'id:dsh-p/data', '路径变了，身份不能跟着变');
  assert.equal(identityOf(source, after).derived, true);
});

test('V3-A-01 手写 id 优先：派生逻辑不覆盖作者意图', () => {
  const area: PluginDataArea = {
    root: 'osHome', relPath: '.p/new-home', role: 'config', declaredRelPath: '.p/old', declaredId: 'main',
  };
  const identity = identityOf(declared('declared:dsh-p', [], 'dsh-p'), area);
  assert.deepEqual(identity, { key: 'id:dsh-p/main', packageName: 'dsh-p', areaId: 'main', derived: false });
});

test('V3-A-01 命名空间：声明来源用包名，内置来源用来源 id（section 是共享的）', () => {
  assert.equal(packageNamespaceOf(declared('declared:x', [], '@scope/pkg')), '@scope/pkg');
  assert.equal(packageNamespaceOf(sourceOf('mnemon', [])), 'mnemon');
  const builtin = sourceOf('mnemon', []);
  assert.equal(identityOf(builtin, { root: 'osHome', relPath: '.mnemon/data', role: 'memory' }).key, 'id:mnemon/data');
});

test('V3-A-01 派生段：取末段并归一，非法字符不留在身份里', () => {
  assert.equal(derivedAreaId('.mnemon/data'), 'data');
  assert.equal(derivedAreaId('.dsh-wallpaper-engine'), 'dsh-wallpaper-engine');
  assert.equal(derivedAreaId('a/b/My Data!'), 'my-data');
  assert.equal(derivedAreaId('/'), 'root');
});

test('V3-A-01 别名表：声明路径与当前路径都登记，旧勾选按它们接回新身份', () => {
  const source = declared('declared:dsh-p', [], 'dsh-p');
  const table = buildIdentityTable([{
    ...source,
    areas: [{ root: 'osHome', relPath: '.p/data-moved', role: 'config', declaredRelPath: '.p/data' }],
  }]);
  const record = table.records[0];
  assert.deepEqual(record?.aliases, ['.p/data', '.p/data-moved']);
  assert.equal(table.byAlias.get('.p/data'), 'id:dsh-p/data');
  assert.equal(table.byAlias.get('.p/data-moved'), 'id:dsh-p/data');
});

test('V3-A-01 勾选不丢：旧路径键映射到新身份，认不出的进 unmapped', () => {
  const table = buildIdentityTable([{
    id: 'declared:dsh-p', packages: ['dsh-p'], evidence: 'fixture',
    areas: [{ root: 'osHome', relPath: '.p/data', role: 'config' }],
  }]);
  const remap = remapSelection(
    ['pluginData:.p/data', 'pluginData:.gone/area', 'notes'],
    table,
    'pluginData',
  );
  assert.deepEqual([...remap.effective], ['pluginData:id:dsh-p/data'], '旧勾选接回新身份');
  assert.deepEqual(remap.mapped, [{ from: 'pluginData:.p/data', to: 'pluginData:id:dsh-p/data' }]);
  assert.deepEqual(remap.unmapped, ['pluginData:.gone/area', 'notes'], '认不出的一律上报，不猜');
});

test('V3-A-01 已经用新身份勾过的项原样生效（重复迁移不改写用户选择）', () => {
  const table = buildIdentityTable([{
    id: 'declared:dsh-p', packages: ['dsh-p'], evidence: 'fixture',
    areas: [{ root: 'osHome', relPath: '.p/data', role: 'config' }],
  }]);
  const remap = remapSelection(['pluginData:id:dsh-p/data'], table, 'pluginData');
  assert.deepEqual([...remap.effective], ['pluginData:id:dsh-p/data']);
  assert.deepEqual(remap.mapped, []);
  assert.deepEqual(remap.unmapped, []);
});

test('V3-A-01 迁移预览：报告「将获新身份 / 将映射 / 无法映射」三个数', () => {
  const table = buildIdentityTable([{
    id: 'declared:dsh-p', packages: ['dsh-p'], evidence: 'fixture',
    areas: [
      { root: 'osHome', relPath: '.p/data', role: 'config' },
      { root: 'osHome', relPath: '.p/main', role: 'config', declaredId: 'main' },
    ],
  }]);
  const preview = previewIdentityMigration(table, ['pluginData:.p/data', 'pluginData:gone'], 'pluginData');
  assert.equal(preview.reidentified, 1, '只有派生身份算「将获新身份」');
  assert.equal(preview.mappedSelections, 1);
  assert.equal(preview.unmappedSelections, 1);
});

test('V3-A-01 撞名消歧：同一包两个区域派生出同一个末段时，后到者退回整串路径', () => {
  const table = buildIdentityTable([{
    id: 'declared:dsh-p', packages: ['dsh-p'], evidence: 'fixture',
    areas: [
      { root: 'osHome', relPath: '.p/x/data', role: 'config' },
      { root: 'osHome', relPath: '.p/y/data', role: 'config' },
    ],
  }]);
  const keys = table.records.map((r) => r.identity.key);
  assert.deepEqual(keys, ['id:dsh-p/data', 'id:dsh-p/p-y-data'], '确定性：不随机挑一个');
  assert.equal(table.collisions.length, 1);
});

test('P1-1b previewSectionIdentityMigration 按分区过滤（跨分区键不误算为 unmapped），merge 汇总多分区', () => {
  const table = buildIdentityTable([{
    id: 'declared:dsh-p', packages: ['dsh-p'], evidence: 'fixture',
    areas: [{ root: 'osHome', relPath: '.p/data', role: 'config' }],
  }]);
  // 只有其它分区的键 → 返回 undefined（不伪造迁移事实）
  assert.equal(
    previewSectionIdentityMigration(table, ['pluginAssets:.p/uploads', 'skills:a'], 'pluginData'),
    undefined,
  );
  // 混合键只计 pluginData 自己的
  const one = previewSectionIdentityMigration(
    table,
    ['pluginData:.p/data', 'pluginAssets:.p/uploads', 'skills:a'],
    'pluginData',
  );
  assert.deepEqual(one, { reidentified: 1, mappedSelections: 1, unmappedSelections: 0 });

  assert.equal(mergeIdentityMigrationPreviews([]), undefined);
  assert.equal(
    mergeIdentityMigrationPreviews([{ reidentified: 0, mappedSelections: 0, unmappedSelections: 0 }]),
    undefined,
  );
  assert.deepEqual(
    mergeIdentityMigrationPreviews([
      { reidentified: 1, mappedSelections: 2, unmappedSelections: 0 },
      { reidentified: 2, mappedSelections: 1, unmappedSelections: 1 },
    ]),
    { reidentified: 3, mappedSelections: 3, unmappedSelections: 1 },
  );
});
