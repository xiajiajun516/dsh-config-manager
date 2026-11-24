/**
 * 导出 / 导入互斥锁（计划 §3g / §3i / §3k.2）。
 *
 * 为什么值得单独一份用例：这把锁保护的是「导出读盘打包」与「导入写盘 + 快照」互不同时发生。
 * 真机上漏掉它的后果不是慢一点，而是导出一个**半写状态**的包 —— 包结构完整、manifest 自洽，
 * 事后无从分辨。锁的每一条语义都必须钉住：
 *  ① 冲突一律 `busy`（不排队，避免 HTTP 层先超时、以及「两个包哪个在前」不可判）；
 *  ② 严格单互斥：**同 kind 的第二次也 busy**（两个并发导出会争同一个输出名与临时路径）；
 *  ③ release 幂等且只放自己那把（finally + 显式调用重复执行不得放掉别人的锁）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { engineMsg } from './messages-core.ts';
import {
  EXPORT_IMPORT_BUSY_CODE,
  exportImportBusyMessage,
  exportImportLockHolder,
  isExportImportBusy,
  resetExportImportLockForTests,
  tryAcquireExportLock,
  withExportLock,
} from './export-import-lock.ts';

test('空闲时取锁成功，持锁期间第二次进入得到 busy（不排队）', async () => {
  resetExportImportLockForTests();
  assert.equal(exportImportLockHolder(), null);
  assert.equal(isExportImportBusy(), false);

  const first = tryAcquireExportLock('export');
  assert.equal(first.ok, true);
  assert.equal(exportImportLockHolder(), 'export');
  assert.equal(isExportImportBusy(), true);

  // 第二种行为：**不等待**、立即 busy，并如实回报持锁方（用户才知道该等谁）
  const second = tryAcquireExportLock('import');
  assert.deepEqual(second, { ok: false, code: 'busy', holder: 'export' });

  if (first.ok) first.release();
  assert.equal(exportImportLockHolder(), null, 'released 之后必须空闲');
});

test('严格单互斥：同 kind 的第二次也拒绝', async () => {
  resetExportImportLockForTests();
  const a = tryAcquireExportLock('export');
  const b = tryAcquireExportLock('export');
  assert.equal(a.ok, true);
  assert.deepEqual(b, { ok: false, code: 'busy', holder: 'export' });
  if (a.ok) a.release();
});

test('release 幂等：重复释放不得放掉别人刚取得的锁', () => {
  resetExportImportLockForTests();
  const first = tryAcquireExportLock('import');
  assert.equal(first.ok, true);
  if (!first.ok) return;
  first.release();
  first.release(); // finally + 显式调用重复执行
  const other = tryAcquireExportLock('export');
  assert.equal(other.ok, true, '别的锁必须还能取到');
  first.release(); // 迟到的释放不得清掉别人的锁
  assert.equal(exportImportLockHolder(), 'export');
  if (other.ok) other.release();
});

test('withExportLock：成功返回 value，冲突返回 busy，且异常路径也释放锁', async () => {
  resetExportImportLockForTests();
  const okResult = await withExportLock('export', async () => 42);
  assert.deepEqual(okResult, { ok: true, value: 42 });
  assert.equal(exportImportLockHolder(), null, '临界区结束必须释放');

  const held = tryAcquireExportLock('import');
  const busy = await withExportLock('export', async () => {
    throw new Error('不该被执行');
  });
  assert.deepEqual(busy, { ok: false, code: 'busy', holder: 'import' });
  if (held.ok) held.release();

  await assert.rejects(
    () => withExportLock('export', async () => { throw new Error('boom'); }),
    /boom/,
    '临界区抛错必须原样抛出（不吞成 busy）',
  );
  assert.equal(exportImportLockHolder(), null, '抛错后锁必须已释放');
});

test('冲突文案按持锁方说话（导入挡住导出 / 导出挡住导入 / 兜底）', () => {
  resetExportImportLockForTests();
  // 无锁：兜底措辞（路由层用它生成「另一项正在进行」）
  assert.equal(exportImportBusyMessage(engineMsg, 'export'), engineMsg('core.lock.busyGeneric', { kind: 'export' }));

  const importer = tryAcquireExportLock('import');
  const busyImport = exportImportBusyMessage(engineMsg, 'export');
  assert.equal(busyImport, engineMsg('core.lock.busyImport'));
  assert.match(busyImport, /导入/);
  if (importer.ok) importer.release();

  const exporter = tryAcquireExportLock('export');
  const busyExport = exportImportBusyMessage(engineMsg, 'import');
  assert.equal(busyExport, engineMsg('core.lock.busyExport'));
  assert.match(busyExport, /导出/);
  if (exporter.ok) exporter.release();
});

test('机器码只有一份：两侧宿主路由必须回同一个 code', () => {
  assert.equal(EXPORT_IMPORT_BUSY_CODE, 'export-import-busy');
});
