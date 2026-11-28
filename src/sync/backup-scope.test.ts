/**
 * A9 + A19（计划 `docs/plans/2026-11-28-sync-attachments.md` §6）：附件功能的「范围外零改动」
 * 可执行判据 —— 附件只随**远程同步**走，导出/备份/定时备份一概不带，选择面零新增。
 *
 * 为什么不用 `git diff HEAD --stat`：checkpoint 提交之后 HEAD 已经含整套附件功能，
 * 那个命令恒绿，证明不了「范围外没被改」，只能证明「工作区干净」。所以把三件事钉成测试：
 *
 *  A9-① 导出侧：`Exporter.export({ only: ['sessions'] })` 的 `report.included` 与
 *        `manifest.sections` 都不含 `attachments`，导出的 ZIP 里也没有 `attachments/` 条目 ——
 *        附件不许靠「导出顺手带上」混进备份包。
 *  A9-② 定时备份侧：`BackupScheduler.runOnce()` 产出的 `sections` 不含 `attachments`。
 *        前置条件故意做强：adapter 已挂载（`includeSessions: true`）且磁盘上真有一个被会话引用
 *        的附件对象 —— 只要有人把 `attachments` 的 `defaultIncluded` 翻成 true、或在备份导出
 *        路径上接了「带伴随分区」，这条立刻变红。
 *  A19    选择面零新增：`src/sync/sync-selection.ts` 里不得出现 `attachments`（判据同
 *         `test "$(grep -c attachments src/sync/sync-selection.ts)" = "0"`；`grep -c` 零命中
 *         退出码是 1，所以不能写成 `! grep`）。
 *  守卫   `src/index.ts` 不得再内联 `OPT_IN_SYNC_SECTIONS.includes` 的目录构造 —— T1 报告点名的
 *        漂移风险：两份实现并存时改一处、另一处不动，测试与真机就会走不同口径。
 *
 * 本文件只读源码与临时目录，不改任何被测实现。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';

import { createAdapters } from '../adapters/index.ts';
import { resetAttachmentsScanCache } from '../adapters/attachments.ts';
import { makeContext } from '../adapters/test-helpers.ts';
import { Exporter } from '../core/exporter.ts';
import { zhMsg } from '../core/messages.ts';
import { RunRegistry } from '../core/run-registry.ts';
import { nullLogger } from '../utils/logger.ts';
import { BackupScheduler } from './backup-scheduler.ts';
import type { BackupScheduleConfig } from './backup-schedule-config.ts';

const NS = ['general', 'theme'];
const HEX_A = 'a'.repeat(64);
const ID_A = `sha256:${HEX_A}`;
const UNIT = '--proj--/session-a';
const LOG_REL = `sessions/${UNIT}/session.jsonl.zstd`;
const OBJ_HOME = `attachments/v1/${HEX_A}`;
const ATTACH_BYTES = Buffer.from('attachment-A-bytes', 'utf8');

/** 会话日志：一行引用该附件（附件白名单的判据就是 `"attachmentId":"sha256:<hex>"`）。 */
function logBytes(ids: readonly string[]): Uint8Array {
  const text = ids.map((id, i) => JSON.stringify({ type: 'user', index: i, data: { attachmentId: id } })).join('\n');
  return zstdCompressSync(Buffer.from(text, 'utf8'));
}

/** 在内存宿主上铺一份「会话 + 被引用附件」的真实盘面（导出/备份两侧共用）。 */
async function seedReferencedAttachment(ctx: ReturnType<typeof makeContext>, mtime: number): Promise<void> {
  await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
  ctx.fs.setMtime(LOG_REL, mtime);
  await ctx.fs.writeFile(OBJ_HOME, ATTACH_BYTES);
}

/** ZIP 里附件分区的条目路径前缀；ZIP 本地头里的名字不压缩，按字节找即可，零依赖。 */
const ATTACHMENT_ENTRY_PREFIX = Buffer.from('attachments/v1/', 'utf8');

test('A9-①：导出只勾 sessions 时，报告/manifest/ZIP 三处都没有 attachments', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-backup-scope-'));
  // 引用面缓存是进程级单例：同相对路径的 home 必须靠 mtime 区分，开测先清空。
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\scope');
    await seedReferencedAttachment(ctx, 1000);
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });

    const exporter = new Exporter({ ctx, adapters, encryption: null, exporterVersion: '0.14.0', msg: zhMsg });
    const out = await exporter.export({ includeSecrets: false, only: ['sessions'], outPath: path.join(tmp, 'sessions-only.zip') });

    const included = out.report.included.map((entry) => entry.section);
    assert.ok(included.includes('sessions'), '前置：sessions 必须真的入包，否则「不含附件」是空话：' + included.join(','));
    assert.equal(included.includes('attachments'), false, 'report.included 不得出现 attachments：' + included.join(','));
    assert.equal(out.manifest.sections['attachments'], false, 'manifest 不得把 attachments 标成已导出');
    assert.equal(out.manifest.sections['sessions'], true, '前置：manifest 必须真的记了 sessions');

    const zipBytes = await fs.readFile(out.zipPath);
    assert.equal(zipBytes.includes(ATTACHMENT_ENTRY_PREFIX), false, 'ZIP 里不得出现 attachments/ 条目（报告说没有，包里也必须没有）');
    assert.ok(zipBytes.byteLength > 0, 'ZIP 真的落盘');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A9-②：定时备份 runOnce 产出的 sections 不含 attachments（即便 adapter 已挂载且对象在盘上）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-backup-scope-'));
  resetAttachmentsScanCache();
  try {
    const runs = new RunRegistry();
    let config: BackupScheduleConfig = { enabled: true, interval: '24h', startupMinIntervalMs: 3600000, consecutiveFailures: 0 };
    const ctx = makeContext('win32', path.join(tmp, 'home'));
    ctx.settings.ns.set('general', { value: { theme: 'dark', language: 'zh-CN' }, revision: 3, secrets: [] });
    ctx.settings.ns.set('theme', { value: { mode: 'dark' }, revision: 1, secrets: [] });
    await seedReferencedAttachment(ctx, 3000);
    // 关键前置：attachments **已挂载**（T4/T6 之后它在真机列表里就存在），定时备份照样不许带它。
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    assert.ok(adapters.some((a) => a.id === 'attachments'), '前置：attachments adapter 必须已挂载，否则这条断言不咬人');

    const scheduler = new BackupScheduler({
      syncDir: path.join(tmp, 'sync'),
      exportsDir: path.join(tmp, 'exports'),
      host: ctx,
      adapters,
      runs,
      msg: zhMsg,
      exporterVersion: '0.14.0',
      now: () => new Date(1_000_000_000_000),
      readConfig: async () => config,
      writeConfig: async (next) => { config = next; },
      log: nullLogger(),
    });

    const result = await scheduler.runOnce();
    assert.equal(result.status, 'success', '定时备份必须真的跑成功：' + (result.error ?? ''));
    const sections = result.sections ?? [];
    assert.ok(sections.includes('settings'), '前置：确实产出了分区清单：' + sections.join(','));
    assert.equal(sections.includes('attachments'), false, '定时备份的 sections 不得出现 attachments：' + sections.join(','));
    assert.equal(sections.includes('sessions'), false, '定时备份仍不带会话（附件是会话的伴随分区，带会话才可能带附件）');

    const zipBytes = await fs.readFile(path.join(tmp, 'exports', result.zip as string));
    assert.equal(zipBytes.includes(ATTACHMENT_ENTRY_PREFIX), false, '定时备份的 ZIP 里不得出现 attachments/ 条目');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------ 源码级守卫 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** 读仓库内源码并折 LF（EOL 由根 .gitattributes 钉死，守卫必须在读取入口归一）。 */
function readSource(relPath: string): string {
  return readFileSync(path.join(repoRoot, relPath), 'utf8').split('\r\n').join('\n').split('\r').join('\n');
}

/** `grep -c` 语义：命中**行数**（不是出现次数）。 */
function matchingLines(source: string, needle: string): string[] {
  return source.split('\n').filter((line) => line.includes(needle));
}

test('A19：选择面零新增 —— sync-selection.ts 不含 attachments', () => {
  const hits = matchingLines(readSource('src/sync/sync-selection.ts'), 'attachments');
  assert.deepEqual(
    hits,
    [],
    'sync-selection.ts 出现 attachments ⇒ 附件进了用户可勾选面（判据：test "$(grep -c attachments src/sync/sync-selection.ts)" = "0"）',
  );
});

test('守卫：目录构造只有一份 —— src/index.ts 不得再内联 OPT_IN_SYNC_SECTIONS.includes', () => {
  const source = readSource('src/index.ts');
  assert.deepEqual(
    matchingLines(source, 'OPT_IN_SYNC_SECTIONS.includes'),
    [],
    '同步分区目录的口径只许留在 src/schema/section-catalog.ts；src/index.ts 再出现即两份实现并存（T1 点名的漂移风险）',
  );
  assert.deepEqual(
    matchingLines(source, 'autoSyncEligible: isAutoSyncEligible(a.id)'),
    [],
    '抽取前的内联 map 不得复活（否则字段会随两份实现各自演化）',
  );
  assert.equal(
    matchingLines(source, 'buildSyncSectionCatalog(adapters)').length,
    1,
    'src/index.ts 必须恰好调用一次 buildSyncSectionCatalog(adapters)（调用消失 ⇒ 目录为空、UI 勾选列表整块消失）',
  );
});
