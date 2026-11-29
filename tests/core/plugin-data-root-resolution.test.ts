/**
 * AU-2 回归：引擎侧必须与适配器共用同一份 ref 编解码。
 *
 * 事故形状（审计 AU-2）：`resolveFileTarget` 只按「系统 home 相对路径」拼，于是
 * `@$/storages/x.json` 被解析成 `<osHome>/@$/storages/x.json` —— 那个路径必然不存在：
 * 导入前快照记 `existed:false`（既有文件一个字节都没备份）、失败回滚去删不存在的路径
 * （真实文件留在导入后的新值上）、journal 指纹恒 null。
 *
 * 这里钉三件事：① 解析结果落在 `$DSH_HOME` 而不是系统 home；② 门面跟着 ref 的根走；
 * ③ 引擎的三个调用点用的是 `resolveFileTargetWithFs`（防回退成只按分区选门面）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';

import { resolveFileTarget, resolveFileTargetWithFs } from '../../src/core/backup.ts';
import { encodeRootRef } from '../../src/core/plugin-data-registry.ts';
import { makeContext, MemFs } from '../../src/adapters/test-helpers.ts';

const DSH_HOME = 'C:\\dsh-home';
const OS_HOME = 'C:\\Users\\alice';

function ctxWithBothHomes() {
  const ctx = makeContext('win32', DSH_HOME);
  ctx.osHomeDir = OS_HOME;
  ctx.homeFs = new MemFs(OS_HOME);
  return ctx;
}

test('AU-2：@$/ 前缀的 ref 解析到 $DSH_HOME，不是系统 home', () => {
  const ctx = ctxWithBothHomes();
  const ref = encodeRootRef('dshHome', 'storages/schedule.json');
  assert.notEqual(ref, null, '编码必须成功');
  if (ref === null) return;

  assert.equal(
    resolveFileTarget(ctx, 'pluginData', ref),
    path.join(DSH_HOME, 'storages', 'schedule.json'),
    '必须落在 $DSH_HOME 下（错误实现会拼出 <osHome>/@$/storages/…）',
  );
});

test('AU-2：门面跟着 ref 的根走（@$/ → ctx.fs，裸路径 → homeFs）', () => {
  const ctx = ctxWithBothHomes();

  const encoded = encodeRootRef('dshHome', 'storages/schedule.json');
  assert.notEqual(encoded, null);
  const dshHome = resolveFileTargetWithFs(ctx, 'pluginData', encoded ?? '');
  assert.equal(dshHome.fs, ctx.fs, '$DSH_HOME 内的条目走 ctx.fs');
  assert.equal(dshHome.rel, 'storages/schedule.json', 'rel 必须剥掉根前缀（剪空目录要用它）');

  const osHome = resolveFileTargetWithFs(ctx, 'pluginData', '.dsh-wallpaper-engine/config.json');
  assert.equal(osHome.fs, ctx.homeFs, '裸路径走系统 home 门面');
  assert.equal(osHome.abs, path.join(OS_HOME, '.dsh-wallpaper-engine', 'config.json'));
  assert.equal(osHome.rel, '.dsh-wallpaper-engine/config.json');
});

test('AU-2：非 osHome 根的分区不受影响', () => {
  const ctx = ctxWithBothHomes();
  const resolved = resolveFileTargetWithFs(ctx, 'skills', 'coding.md');
  assert.equal(resolved.abs, resolveFileTarget(ctx, 'skills', 'coding.md'));
  assert.equal(resolved.fs, ctx.fs);
  assert.equal(resolved.rel, 'coding.md');
});

test('AU-2：引擎三个调用点用的是 resolveFileTargetWithFs（防回退）', async () => {
  const read = (rel: string): Promise<string> => fsp.readFile(rel, 'utf8');

  const backup = await read('src/core/backup.ts');
  assert.match(backup, /export function resolveFileTargetWithFs\(/, 'helper 必须导出');
  assert.match(
    backup,
    /sectionFileRoot\(adapter\) === 'osHome' \? splitRootRef\(ref\) : null/,
    'helper 必须按 ref 的根选门面',
  );
  assert.match(
    backup,
    /const fileTarget = resolveFileTargetWithFs\(ctx, target\.adapter, target\.ref\);[\s\S]{0,200}const fsFacade = fileTarget\.fs;/,
    'engineSnapshotEntry 的通用 file 分支必须用 helper 取门面',
  );
  assert.match(
    backup,
    /lazyBlobSources\.push\(\{ blobPath: entry\.copiedTo, read: \(\) => fileTarget\.fs\.readFile\(fileTarget\.abs\) \}\)/,
    'createSnapshot 的惰性读取必须用 helper 的门面',
  );
  assert.match(
    backup,
    /if \(sectionFileRoot\(adapter\) === 'osHome'\) \{\n    const parsed = splitRootRef\(ref\);/,
    'resolveFileTarget 的 osHome 分支必须先解码',
  );

  const rollback = await read('src/core/rollback.ts');
  assert.match(rollback, /const fileTarget = resolveFileTargetWithFs\(ctx, entry\.adapter, entry\.ref\);/);
  assert.match(rollback, /await pruneCreatedDirs\(fsFacade, fileTarget\.rel, ctx\)/, '剪目录要用剥掉前缀的 rel');

  const analyzer = await read('src/core/analyzer.ts');
  assert.match(analyzer, /const resolved = resolveFileTargetWithFs\(ctx\.target, item\.adapter, ref\);/);
});
