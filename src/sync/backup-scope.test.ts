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
 *        只钉 `src/index.ts` 挡不住「第三个文件用别的写法重建同一并集」（审计 AUD-U4 指出），
 *        所以另加两条全仓判据：① src 下全部 .ts（排除 *.test.ts、*.d.ts、src/client/**）
 *        里**同一处表达式**同时含两侧条件（最小间距 ≤ `UNION_WINDOW` 字符）的文件必须只有
 *        `src/schema/section-catalog.ts` 一个 —— 判「表达式」而不是判「文本」，所以先剥注释
 *        （审计 AUD-U8：注释里抄一段并集不该红）；② catalog 的取值必须逐项等于真实 adapter 列表上的
 *        「portable ∪ 显式可选项」并集 —— 换个写法蒙过 ① 也改不动出厂口径。
 *
 * 本文件只读源码与临时目录，不改任何被测实现。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';

import { createAdapters } from '../adapters/index.ts';
import { resetAttachmentsScanCache } from '../adapters/attachments/attachments.ts';
import { makeContext } from '../adapters/test-helpers.ts';
import { Exporter } from '../core/exporter.ts';
import { zhMsg } from '../core/messages.ts';
import { RunRegistry } from '../core/run-registry.ts';
import { nullLogger } from '../utils/logger.ts';
import { BackupScheduler } from './backup-scheduler.ts';
import type { BackupScheduleConfig } from './backup-schedule-config.ts';
import { buildSyncSectionCatalog } from '../schema/section-catalog.ts';
import { OPT_IN_SYNC_SECTIONS } from './sync-selection.ts';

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

/* ---------------- 全仓判据：目录口径只有一份（审计 AUD-U4） ---------------- */

/**
 * 「同一处表达式」的字符窗口。实测：`src/schema/section-catalog.ts` 两侧条件相距 30 字符；
 * 光比字符距离不够：`src/schema/section-registry.ts` 的 `PORTABLE_SECTION_IDS`（`:513`）与
 * `OPT_IN_SYNC_SECTION_IDS`（`:522`）剥掉注释后只隔一百多字符，但它们是**两个不同的派生集合**，
 * 没有任何一处把两者并起来 —— 纯距离会把它误判成「第二份实现」。所以判据收紧成
 * 「同一处**表达式**」：两侧条件之间不跨语句边界，或先落两个标识符再用 `||` 并起来。
 */
const UNION_WINDOW = 200;
/** 左侧条件：可同步判定。 */
const PORTABLE_NEEDLE = "portability === 'portable'";
/** 右侧条件：显式可选项集合（连 `_IDS` 变体一起认，换个标识符不算逃逸）。 */
const OPT_IN_NEEDLES = ['OPT_IN_SYNC_SECTIONS', 'OPT_IN_SYNC_SECTION_IDS'] as const;
/** 唯一允许重建该并集的文件。 */
const CATALOG_SOURCE = 'src/schema/section-catalog.ts';

/** 某根针脚在源码里的全部出现位置。 */
function occurrences(haystack: string, needle: string): number[] {
  const found: number[] = [];
  let at = haystack.indexOf(needle);
  while (at >= 0) {
    found.push(at);
    at = haystack.indexOf(needle, at + 1);
  }
  return found;
}

/**
 * 注释剥除（审计 AUD-U8）：先去掉注释再数两侧条件，否则有人在文档注释里抄一句并集也会红，
 * 与文件头宣称的「同一处**表达式**」不符。
 *
 * 只剥「行首 / 空白之后」开头的注释，所以 `https://…` 这种「冒号 + 双斜线」不会被误剥；
 * 反过来，字符串里恰好含「空格 + 双斜线」的行会被截到双斜线之前 —— 那是宁可**漏报**的方向
 * （真写的重建表达式一定落在代码里，不会被截掉），不制造误报。
 */
const BLOCK_COMMENT = /(^|[ \t])\/\*[\s\S]*?\*\//gm;
const LINE_COMMENT = /(^|[ \t])\/\/[^\n]*/gm;

/** 去掉块注释与行注释（块注释先剥，行注释才不会把已剥内容再当代码看）。 */
function stripComments(source: string): string {
  return source.replace(BLOCK_COMMENT, '$1').replace(LINE_COMMENT, '$1');
}

/** 语句边界：两侧条件之间出现这些字符，就不再算「同一处表达式」。 */
const STATEMENT_BOUNDARY = /[;{}]/;

/** 两侧条件是否落在同一处表达式里（中间不跨语句边界）。 */
function sameExpression(code: string, left: number, right: number): boolean {
  const lo = Math.min(left, right);
  const hi = Math.max(left, right);
  return !STATEMENT_BOUNDARY.test(code.slice(lo + 1, hi));
}

/** 把标识符名转成可安全嵌进正则的形式（`$` 在正则里是锚点）。 */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `||` 两侧的标识符对：把判定拆成两个名字再并起来也认（`isPortable(a) || isOptIn(a)`）。 */
const OR_PAIR = /([A-Za-z_$][\w$]*)\s*(?:\([^()]*\))?\s*\|\|\s*([A-Za-z_$][\w$]*)/g;

/** 标识符的定义片段（`const`/`let`/`var`/`function` 起，到第一个分号为止）；找不到 ⇒ `null`。 */
function definitionOf(code: string, name: string): string | null {
  const pattern = new RegExp(`(?:const|let|var|function)\\s+${escapeRegExp(name)}\\b[\\s\\S]{0,400}?;`);
  const found = pattern.exec(code);
  return found === null ? null : found[0];
}

/** 该文件有没有用 `||` 把「portable 判定」与「显式可选项判定」并成一条规则。 */
function unionsViaIdentifiers(code: string): boolean {
  const hasPortable = (text: string): boolean => text.includes(PORTABLE_NEEDLE);
  const hasOptIn = (text: string): boolean => OPT_IN_NEEDLES.some((needle) => text.includes(needle));
  for (const match of code.matchAll(OR_PAIR)) {
    const [, leftName, rightName] = match;
    if (leftName === undefined || rightName === undefined) continue;
    const left = definitionOf(code, leftName);
    const right = definitionOf(code, rightName);
    if (left === null || right === null) continue;
    if ((hasPortable(left) && hasOptIn(right)) || (hasOptIn(left) && hasPortable(right))) return true;
  }
  return false;
}

/**
 * 该文件是否在同一处表达式里重建了「portable ∪ 显式可选项」并集。注释先剥掉（审计 AUD-U8），
 * 剩下两种形态都算：①一处（可跨行）的 `portable || optIn`；②先落两个标识符，再用 `||` 并起来。
 */
function rebuildsUnion(source: string): boolean {
  const code = stripComments(source);
  const portable = occurrences(code, PORTABLE_NEEDLE);
  const optIn = OPT_IN_NEEDLES.flatMap((needle) => occurrences(code, needle));
  for (const left of portable) {
    for (const right of optIn) {
      if (Math.abs(left - right) <= UNION_WINDOW && sameExpression(code, left, right)) return true;
    }
  }
  return unionsViaIdentifiers(code);
}

/**
 * 扫 src 下全部 .ts（排除 *.test.ts、*.d.ts、src/client/**），返回「在同一处表达式里重建了
 * 「portable ∪ 显式可选项」并集」的文件。返回空数组 = 扫过但没找到任何并集（连合规实现都没有）。
 */
function scanUnionRebuilders(): string[] {
  const rebuilt: string[] = [];
  const walk = (dir: string, rel: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      const childRel = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || childRel === 'src/client') continue;
        walk(abs, childRel);
        continue;
      }
      if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts') || entry.name.endsWith('.d.ts')) continue;
      if (rebuildsUnion(readSource(childRel))) rebuilt.push(childRel);
    }
  };
  walk(path.join(repoRoot, 'src'), 'src');
  return rebuilt.sort();
}

test('A19：选择面零新增 —— sync-selection.ts 不含 attachments', () => {
  const hits = matchingLines(readSource('src/sync/sync-selection.ts'), 'attachments');
  assert.deepEqual(
    hits,
    [],
    'sync-selection.ts 出现 attachments ⇒ 附件进了用户可勾选面（判据：test "$(grep -c attachments src/sync/sync-selection.ts)" = "0"）',
  );
});

test('守卫：目录口径只有一份 —— src/index.ts 不得内联，全仓也只许一个文件重建它', () => {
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

  // 全仓：第三个文件用别的写法重建同一并集，也会把「两份实现并存」带回来（审计 AUD-U4）
  const rebuilt = scanUnionRebuilders();
  assert.deepEqual(
    rebuilt,
    [CATALOG_SOURCE],
    '全仓只许一个文件在同一处表达式里重建「portable ∪ 显式可选项」并集，实测命中 ' +
      `${rebuilt.length} 个：${rebuilt.join(', ') || '(无)'}（判据：src/**/*.ts 排除 *.test.ts / *.d.ts / src/client/**，` +
      `两侧条件落在同一处表达式：中间不跨语句边界（间距 ≤ ${UNION_WINDOW} 字符），或先落两个标识符再用 || 并起来）`,
  );
});

test('守卫：catalog 的取值 = 真实 adapter 列表上的并集（换个写法也改不动出厂口径）', () => {
  const adapters = createAdapters({ namespaces: NS, includeSessions: true });
  // 参考口径就地重算（本文件是 *.test.ts，不参与上面的源码扫描，不会变成「第二份实现」）
  const expected = adapters
    .filter((a) => a.portability === 'portable' || OPT_IN_SYNC_SECTIONS.includes(a.id))
    .map((a) => a.id)
    .sort();
  const actual = buildSyncSectionCatalog(adapters)
    .map((entry) => entry.id)
    .sort();
  assert.deepEqual(
    actual,
    expected,
    'catalog 的分区集合必须逐项等于「portable ∪ 显式可选项」并集（并集公式一变，这里先红）',
  );
});
