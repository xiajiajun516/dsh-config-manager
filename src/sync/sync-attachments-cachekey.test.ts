/**
 * A21（计划 `docs/plans/2026-11-28-sync-attachments.md` D1-⑦ / D2）：`RoundExportCache` 的键必须覆盖
 * **全部** `includeItems` 切片，而不是只有 `includeItems[adapter.id]`。
 *
 * 缺陷形态（真机后果）：`attachments` 的白名单放在 `includeItems.sessions` 里，它自己既没有切片项也
 * 不在 `includeItems` 里出现。旧键 `limit:items` 因此让「整库导出」与「按会话白名单导出」共用同一个
 * 键 —— 先跑的那次结果被后一次错误复用，表现为**漏附件**（先整库、后白名单 ⇒ 仍带全量）或
 * **带上孤儿对象**（先白名单、后整库 ⇒ 仍只有那一条）。两种顺序都在本文件里钉死。
 *
 * 三条断言：
 *  ① 同一缓存内两种选项各导一次、结果不同、`export` 调用 2 次（没有撞键复用）；
 *  ② 反向顺序同样（键不是靠「先来后到」偶然分开的）；
 *  ③ `invalidate(['attachments'])` 之后同一选项必须**重新导出**（前缀匹配没被键形状改动破坏）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { RoundExportCache } from './round-export-cache.ts';
import { makeContext } from '../adapters/test-helpers.ts';
import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../core/types.ts';
import type { FilesSection } from '../schema/types.ts';

/** 会话白名单（单元 id 形状 = `<projectKey>/<sessionId>`）。 */
const WHITELIST = ['--proj--/session-a'];

function makeFiles(count: number): FilesSection {
  return {
    version: 1,
    files: Array.from({ length: count }, (_, i) => ({
      relativePath: `attachments/v1/${String(i).padStart(64, '0')}`,
      data: new Uint8Array([i]),
      contentHash: `hash-${i}`,
    })),
  };
}

/**
 * 假 attachments 适配器：产物宽度直接由 `includeItems.sessions` 决定 ——
 * 键缺省（= 整库）⇒ 2 条；给了白名单 ⇒ 白名单长度。这样「键是否撞车」在产物上就能看出来。
 */
function makeAttachments(calls: { count: number }): ConfigAdapter<FilesSection> {
  // 只实现导出面：ConfigAdapter 的三件套（analyzeImport/applyItem/validate）与缓存键无关。
  const stub = {
    id: 'attachments',
    displayName: 'Attachments',
    defaultIncluded: false,
    portability: 'deviceSpecific',
    async export(_ctx: HostContext, options: ExportOptions): Promise<ExportSection<FilesSection>> {
      calls.count += 1;
      const whitelist = options.includeItems?.['sessions'];
      const files = makeFiles(whitelist === undefined ? 2 : whitelist.length);
      return { sectionId: 'attachments', data: files, counts: { files: files.files.length }, warnings: [] };
    },
  };
  return stub as unknown as ConfigAdapter<FilesSection>;
}

function filesOf(section: ExportSection<unknown>): number {
  return ((section.data as FilesSection) ?? { version: 1, files: [] }).files.length;
}

test('A21：同一缓存内「整库」与「会话白名单」不共用键（先整库、后白名单）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  const calls = { count: 0 };
  const adapter = makeAttachments(calls);
  const cache = new RoundExportCache();

  const whole = await cache.getOrExport(adapter, ctx, { includeSecrets: false });
  const scoped = await cache.getOrExport(adapter, ctx, {
    includeSecrets: false,
    includeItems: { sessions: WHITELIST },
  });

  assert.equal(filesOf(whole), 2, '键缺省 = 整库导出');
  assert.equal(filesOf(scoped), 1, '带白名单必须重新导出，不得复用整库结果');
  assert.equal(calls.count, 2, '两次导出参数不同 ⇒ 两次真导出，缓存没有撞键');
});

test('A21：反向顺序同样不共用键（先白名单、后整库）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  const calls = { count: 0 };
  const adapter = makeAttachments(calls);
  const cache = new RoundExportCache();

  const scoped = await cache.getOrExport(adapter, ctx, {
    includeSecrets: false,
    includeItems: { sessions: WHITELIST },
  });
  const whole = await cache.getOrExport(adapter, ctx, { includeSecrets: false });

  assert.equal(filesOf(scoped), 1);
  assert.equal(filesOf(whole), 2, '后跑的整库导出不得复用白名单结果（否则漏附件）');
  assert.equal(calls.count, 2);
});

test('A21：invalidate([attachments]) 之后同一选项必须重新导出', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  const calls = { count: 0 };
  const adapter = makeAttachments(calls);
  const cache = new RoundExportCache();
  const opts: ExportOptions = { includeSecrets: false, includeItems: { sessions: WHITELIST } };

  await cache.getOrExport(adapter, ctx, opts);
  assert.equal(calls.count, 1);
  await cache.getOrExport(adapter, ctx, opts);
  assert.equal(calls.count, 1, '同选项第二次命中缓存');

  cache.invalidate(['attachments']);
  await cache.getOrExport(adapter, ctx, opts);
  assert.equal(calls.count, 2, '失效后重新导出（键首段仍以 `${id}\\u0001` 开头，前缀匹配没被破坏）');
});

test('A21：includeItems 的其它切片与 sessions.limit 都进键（D1-⑦ 形状）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  const calls = { count: 0 };
  const adapter = makeAttachments(calls);
  const cache = new RoundExportCache();

  // 同一白名单 + 不同 limit ⇒ 必须分开（limit 是 D1-⑦ 的 `|<limit>` 段）
  await cache.getOrExport(adapter, ctx, { includeSecrets: false, includeItems: { sessions: WHITELIST } });
  await cache.getOrExport(adapter, ctx, {
    includeSecrets: false,
    includeItems: { sessions: WHITELIST },
    sessions: { limit: 20 },
  });
  assert.equal(calls.count, 2, 'limit 不同 ⇒ 不同键');

  // 空数组白名单 ≠ 键缺省（D2 三分语义：空数组 = 一个都不带，缺省 = 全量）
  await cache.getOrExport(adapter, ctx, { includeSecrets: false, includeItems: { sessions: [] } });
  assert.equal(calls.count, 3, '空数组与键缺省必须分开计键');
});
