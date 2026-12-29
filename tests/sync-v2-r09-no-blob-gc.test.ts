/**
 * R-09 在 v2 的处置守卫：**v2 不做 blob GC**。
 *
 * 为什么需要这条测试（判据来源 → `docs/evidence/sync-v2-audit-engine.md` §3 R-09）：
 * v1 的 `gcBlobStore` 只枚举 `snapshots/` 下能读到的 `.blobs.json` 并把结果当**全部**引用集；
 * 「目录不存在」不会被判成「不可读」，只是「不贡献引用」⇒ 里面对应的 blob 会被判无人引用、
 * 超过 10 分钟保护窗口即删。丢的是**仍被引用但本地未物化**的 blob（sparse / 部分物化场景）。
 *
 * v2 的根治口径是把引用集搬进 `ManifestV2.objects`（`src/sync/contracts.ts:61`），
 * 让它不依赖本地工作副本；GC 本身**没有实现**，因此触发路径不存在。
 *
 * 这条守卫的真实用途不是「证明现在没 GC」，而是**拦住后来的人悄悄加回 GC**：
 * 一旦 `src/sync/**` 出现 GC 入口，本测试失败，强制先解决
 * 「目录不存在 ≠ 无引用」这件事并更新 R-09 的证据与用例，而不是把 v1 的坑搬进 v2。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const V2_ROOT = join(import.meta.dirname, '..', 'src', 'sync');
/** 共享传输层目录（git/s3/webdav/gist）不属于对象级引擎，其自身 gcBlobStore 历史方法不在此守卫面内。 */
const LEGACY_TRANSPORT_DIRS = new Set(['git', 's3', 'webdav', 'gist']);

/** v1 的 GC 入口名 + 常见的「按引用集删对象」命名，任一出现即视为 v2 引入了 GC。 */
const GC_ENTRY_PATTERN = /\b(gcBlobStore|gcBlob|gcObjects|deleteBlob|deleteObject|pruneBlob|sweepBlob)\s*\(/;

function listSources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (dir === V2_ROOT && entry.isDirectory() && LEGACY_TRANSPORT_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listSources(full));
      continue;
    }
    if (!entry.name.endsWith('.ts')) continue;
    // 测试文件允许提到 gcBlobStore（例如断言「没有它」），不参与判定。
    if (entry.name.endsWith('.test.ts')) continue;
    out.push(full);
  }
  return out;
}

/** 命中 GC 入口的源码行；返回 `文件:行号` 便于直接跳转。 */
function findGcEntryPoints(): string[] {
  const hits: string[] = [];
  for (const file of listSources(V2_ROOT)) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (GC_ENTRY_PATTERN.test(lines[i] ?? '')) {
        hits.push(`${file}:${i + 1}: ${(lines[i] ?? '').trim()}`);
      }
    }
  }
  return hits;
}

test('R-09 v2 不含 blob GC 入口：引入即失败，先解决「目录不存在 ≠ 无引用」', () => {
  const hits = findGcEntryPoints();
  assert.deepEqual(
    hits,
    [],
    `src/sync/** 出现了 blob GC 入口。R-09 的根因是「引用集只来自本地能读到的目录」，`
      + `加 GC 之前必须先证明引用集完整（ManifestV2.objects），并补一条 R-09 的删除面用例：\n${hits.join('\n')}`,
  );
});

test('R-09 引用集来自 ManifestV2.objects，不依赖本地工作副本', () => {
  const contracts = readFileSync(join(V2_ROOT, 'contracts.ts'), 'utf8');
  // 引用集必须是清单的一等字段，而不是「扫目录扫出来的副作用」。
  assert.match(
    contracts,
    /objects:\s*Record<ObjectPath,\s*ObjectEntry>/,
    'ManifestV2.objects 缺失或改了形状 ⇒ R-09 的「引用集不依赖本地副本」失去载体',
  );
});

test('守卫自检：检测函数能命中真实的 GC 调用形态', () => {
  // 防「守卫写空」：如果正则写坏，上面两条会永远通过。
  assert.equal(GC_ENTRY_PATTERN.test('  await gcBlobStore({ sink, referenced, nowMs });'), true);
  assert.equal(GC_ENTRY_PATTERN.test('function pruneBlob(id) {'), true);
  assert.equal(GC_ENTRY_PATTERN.test('  const gcBlobStoreRef = deps.gcBlobStore;'), false, '只取引用、不调用不算入口');
});
