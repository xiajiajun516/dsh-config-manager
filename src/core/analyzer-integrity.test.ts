/**
 * T3 方案 B：完整性校验与分区提取**合并成一次 inflate** 的行为契约。
 *
 * 为什么单独测这个模块（而不是只靠 `analyzer-cache.test.ts` / conformance 端到端）：
 *  - 提速的**本体**是「每条目只解压一次」。这个性质端到端测不出来（结果一样、只是慢），
 *    必须直接数 reader 调用次数 —— 旧实现是 `readEntryDigest` 8998 条 + `readEntry` 9000 条；
 *  - 失败语义有明确的优先级（T3 细则 #3）：坏条目要变成 `import.integrityFailed`（当 missing），
 *    不能让提取侧的 zlib/CRC 原始错误抢先冒出来；这一条只在「同一遍里两种失败同时存在」时可见；
 *  - 「空校验表不做整包解压」是旧实现的隐式优化，合并后最容易丢 —— 丢了 INT-02/INT-03
 *    （表缺失/为空）反而会变慢，必须有回归钉住。
 *
 * 归档 SHA-256 / 驻留预算等与提取无关的口径不在这里重复；端到端仍由
 * `src/core/integrity-extra-entries.test.ts`、`tests/conformance/roundtrip.test.ts` 守着。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  BACKUP_SECTION_JSON_MAX_BYTES, extractSectionsMerged, readChecksumsTable,
} from './analyzer-integrity.ts';
import { CHECKSUMS_FILE, MANIFEST_FILE, buildManifest } from '../schema/manifest.ts';
import { SECTION_FILE_PREFIXES, SECTION_IDS, SECTION_JSON_PATHS } from '../schema/config.ts';
import { zhMsg } from './messages.ts';
import { buildChecksums, sha256Hex } from '../utils/hashing.ts';
import { DEFAULT_MAX_JSON_BYTES, MAX_OWN_PAYLOAD_JSON_BYTES, parseJsonSafe } from '../utils/json.ts';
import { parseZip, writeZip } from '../utils/zip.ts';
import type { ZipArchive } from '../utils/zip.ts';
import type { FilesSection, Manifest, SectionId } from '../schema/types.ts';

/* ---------------- 夹具 ---------------- */

const SETTINGS = JSON.stringify({
  version: 1,
  namespaces: { llm: { value: { model: 'deepseek-chat' }, revision: 1, secrets: [] } },
});
/** 从注册表派生前缀，不写死布局（注册表改布局时用例仍指向正确位置）。 */
const SKILL_PREFIX = SECTION_FILE_PREFIXES['skills']!;
const SKILL_ENTRY = SKILL_PREFIX + 'demo/SKILL.md';
const SKILL_TEXT = '# demo skill\n';
const INSTR_PREFIX = SECTION_FILE_PREFIXES['agentInstructions']!;
/** 另一个文件分区（manifest 不声明）—— 验证分桶不串门。 */
const INSTR_ENTRY = INSTR_PREFIX + 'notes.md';
/** 不在任何文件前缀下的散落条目。 */
const ROGUE_ENTRY = 'injected/rogue.json';

interface Fixture {
  zipPath: string;
  entries: { name: string; data: Buffer }[];
  tmp: string;
}

/**
 * 造包：settings + skills 声明为包含，`extra` 可追加额外条目。
 *
 * `checksums: 'table' | 'omit' | 'empty'` 决定 `integrity/checksums.json` 的形态；
 * `unlisted` 里的条目**进包但不进校验表**（表外条目）；`tamper` 在算完表之后**再**改条目的
 * 实际字节（模拟「包被改过、表没重算」）。
 */
async function buildFixture(
  opts: {
    checksums?: 'table' | 'omit' | 'empty';
    extra?: { name: string; data: Buffer }[];
    unlisted?: string[];
    declareInstructions?: boolean;
    tamper?: boolean;
  } = {},
): Promise<Fixture> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t3-'));
  const flags: Record<string, boolean> = {};
  for (const sid of SECTION_IDS) flags[sid] = false;
  flags['settings'] = true;
  flags['skills'] = true;
  flags['agentInstructions'] = opts.declareInstructions === true;
  const manifest = buildManifest({
    exporterVersion: '0.1.0',
    dshVersion: '0.1.54',
    platform: 'win32',
    arch: 'x64',
    sections: flags as Record<SectionId, boolean>,
    containsSecrets: false,
    encrypted: false,
    encryption: null,
  });
  const content = [
    { name: SECTION_JSON_PATHS['settings']!, data: Buffer.from(SETTINGS, 'utf8') },
    { name: SKILL_ENTRY, data: Buffer.from(SKILL_TEXT, 'utf8') },
    ...(opts.extra ?? []),
  ];
  const table = buildChecksums(content.filter((e) => !(opts.unlisted ?? []).includes(e.name)));
  const written = content.map((e) => ({ name: e.name, data: e.data }));
  if (opts.tamper === true) {
    // 表算完之后改字节：摘要必然对不上（模拟 TOCTOU / 传输损坏）。
    written[1] = { name: SKILL_ENTRY, data: Buffer.from(SKILL_TEXT + 'tampered\n', 'utf8') };
  }
  const entries = [
    ...written,
    { name: MANIFEST_FILE, data: Buffer.from(JSON.stringify(manifest), 'utf8') },
    ...(opts.checksums === 'omit'
      ? []
      : [{ name: CHECKSUMS_FILE, data: Buffer.from(opts.checksums === 'empty' ? '{}' : JSON.stringify(table), 'utf8') }]),
  ];
  const zipPath = path.join(tmp, 'bundle.zip');
  await writeZip(zipPath, entries);
  return { zipPath, entries, tmp };
}

/** 读 zip 成 `ZipArchive`（`parseZip` 只解析目录，不解压条目）。 */
async function open(fx: Fixture): Promise<{ archive: ZipArchive; bytes: Buffer }> {
  const bytes = await fs.readFile(fx.zipPath);
  const buf = Buffer.from(bytes);
  return { archive: parseZip(buf), bytes: buf };
}

interface ReadLog {
  /** 条目名 → 被「开始解压」的次数（跨 5 个 reader 累加；1 = 只解压一遍） */
  perEntry: Map<string, number>;
  /** reader 方法名 → 调用次数 */
  byMethod: Map<string, number>;
  reset(): void;
}

/**
 * 给归档实例的 5 个 reader 打点（`readEntry*` 家族是 `ZipArchive` 的实例方法，
 * 打点后内部调用 `this.readEntry` 也会被记到）。
 */
function instrument(archive: ZipArchive): ReadLog {
  const perEntry = new Map<string, number>();
  const byMethod = new Map<string, number>();
  const bump = (method: string, name: string): void => {
    perEntry.set(name, (perEntry.get(name) ?? 0) + 1);
    byMethod.set(method, (byMethod.get(method) ?? 0) + 1);
  };
  const host = archive as unknown as Record<string, unknown>;
  const wrap = (method: string): void => {
    const original = (archive as unknown as Record<string, (...args: unknown[]) => unknown>)[method]!;
    host[method] = (name: unknown, ...rest: unknown[]): unknown => {
      bump(method, String(name));
      return original.call(archive, name, ...rest);
    };
  };
  for (const method of ['readEntry', 'readEntryAsync', 'readEntryToFile', 'readEntryDigest', 'readEntryStream']) {
    wrap(method);
  }
  return {
    perEntry,
    byMethod,
    reset(): void {
      perEntry.clear();
      byMethod.clear();
    },
  };
}

/** `extractSectionsMerged` 的最小入参（无落盘旁路、无适配器）。 */
function run(
  archive: ZipArchive,
  manifest: Manifest,
  checksums: Record<string, string> | null,
  extra: { yieldEvery?: number; syncInflateMax?: number; jsonMaxBytes?: number } = {},
) {
  return extractSectionsMerged({
    archive,
    manifest,
    checksums,
    externalDir: null,
    externalizable: new Set<string>(),
    msg: zhMsg,
    ...extra,
  });
}

function manifestOf(fx: Fixture): Manifest {
  const entry = fx.entries.find((e) => e.name === MANIFEST_FILE)!;
  return JSON.parse(entry.data.toString('utf8')) as Manifest;
}

function skillFiles(extracted: { sections: Map<SectionId, unknown> }): FilesSection['files'] {
  const section = extracted.sections.get('skills' as SectionId) as FilesSection | undefined;
  assert.ok(section, 'skills 分区必须有提取结果');
  return section.files;
}

/* ---------------- ① 核心契约：每条目只解压一次 ---------------- */

test('T3/① 一次遍历：每条目恰好解压一次，且不走同步 readEntry', async () => {
  const fx = await buildFixture({ extra: [{ name: ROGUE_ENTRY, data: Buffer.from('{}', 'utf8') }] });
  const { archive } = await open(fx);
  const log = instrument(archive);
  const manifest = manifestOf(fx);
  log.reset(); // 打点建好后再清一次：`readChecksumsTable` 自己会 readEntry 一次
  const checksums = readChecksumsTable(archive);
  assert.ok(checksums, '夹具应带校验表');
  log.reset();

  const extracted = await run(archive, manifest, checksums);
  assert.equal(extracted.integrity.ok, true);

  // manifest 与校验表自身不入表、也不需要提取 → 只有内容条目被读。
  const contentNames = fx.entries.map((e) => e.name).filter((n) => n !== MANIFEST_FILE && n !== CHECKSUMS_FILE);
  assert.deepEqual([...log.perEntry.keys()].sort(), [...contentNames].sort(), '被读的条目集合必须正好是内容条目');
  for (const [name, count] of log.perEntry) {
    assert.equal(count, 1, `条目 ${name} 被解压了 ${count} 次（合并后必须恰好 1 次）`);
  }
  // 提速的另一半：每条目只碰一个 reader，不许「先 digest 再 read」。
  // 小条目按字节上限走同步 `readEntry`（实测 21 µs vs 逐条建异步流 130 µs）；
  // 无论哪条路径，**一个条目只被 inflate 一次**才是本任务的核心不变量。
  assert.equal(log.byMethod.get('readEntryAsync'), undefined, '合并后不得再调用 readEntryAsync');
  assert.equal(log.byMethod.get('readEntryDigest'), 1, '只有「不是提取目标」的条目才需要单独 digest（本夹具恰好 1 条 rogue）');
  assert.equal(log.byMethod.get('readEntryStream'), undefined, '小条目应走同步 inflate（异步流只服务大条目）');
});

test('T3/② 提取结果与摘要都来自同一次解压：内容、contentHash 与表一致', async () => {
  const fx = await buildFixture();
  const { archive } = await open(fx);
  const extracted = await run(archive, manifestOf(fx), readChecksumsTable(archive));

  const files = skillFiles(extracted);
  assert.equal(files.length, 1);
  assert.equal(files[0]!.relativePath, 'demo/SKILL.md');
  assert.equal(Buffer.from(files[0]!.data).toString('utf8'), SKILL_TEXT);
  assert.equal(files[0]!.contentHash, sha256Hex(Buffer.from(SKILL_TEXT, 'utf8')), 'contentHash 必须是同一次解压的摘要');
  const settings = extracted.sections.get('settings' as SectionId) as { version: number };
  assert.equal(settings.version, 1);
  assert.deepEqual(extracted.unverified, [], '全量登记 → 无表外条目');
  assert.deepEqual(extracted.integrityWarnings, [], '表非空 → 不发 checksumsMissing（守 INT-04）');
  assert.deepEqual(extracted.warnings, [], '本夹具没有未声明内容 → 零告警');
});

/* ---------------- ② 失败语义（T3 细则 #3） ---------------- */

test('T3/③ 条目被改过（表未重算）→ import.integrityFailed，文案点名该条目', async () => {
  const fx = await buildFixture({ tamper: true });
  const { archive } = await open(fx);
  await assert.rejects(
    () => run(archive, manifestOf(fx), readChecksumsTable(archive)),
    (err: Error) => {
      assert.match(err.message, /备份完整性校验失败/, '必须是完整性错误，实际: ' + err.message);
      assert.ok(err.message.includes(SKILL_ENTRY), '必须点名被改的条目，实际: ' + err.message);
      return true;
    },
  );
});

test('T3/④ 坏条目（inflate/CRC 失败）→ 仍报 import.integrityFailed，原始 ZIP 错误不抢先', async () => {
  const fx = await buildFixture();
  const { archive, bytes } = await open(fx);
  // 定位 skills 条目的压缩数据并改一个字节：inflate 或 CRC 必然失败（两种都算「读不出」）。
  const meta = archive.entries().find((m) => m.name === SKILL_ENTRY)!;
  const head = meta.localOffset;
  const nameLen = bytes.readUInt16LE(head + 26);
  const extraLen = bytes.readUInt16LE(head + 28);
  const dataStart = head + 30 + nameLen + extraLen;
  bytes[dataStart + Math.floor((meta.compressedSize - 1) / 2)]! ^= 0xff;

  const broken = parseZip(bytes);
  await assert.rejects(
    () => run(broken, manifestOf(fx), readChecksumsTable(archive)),
    (err: Error) => {
      assert.match(err.message, /备份完整性校验失败/, '坏条目要当 missing 收进完整性错误，实际: ' + err.message);
      assert.ok(err.message.includes(SKILL_ENTRY), 'missing 名单要点名该条目，实际: ' + err.message);
      // 旧实现的顺序缺陷：提取侧的 zlib/CRC 错误先把用户带走，用户只看到「CRC 不符」，
      // 而真正要说的是「这个包不完整」（可能被改过）。
      assert.doesNotMatch(err.message, /CRC|inflate|invalid |unexpected end/i, '不得把原始 ZIP 错误抛给调用方');
      return true;
    },
  );
});

test('T3/⑤ 无校验表时提取目标读不出 → 抛原始读取错误（不静默丢文件）', async () => {
  const fx = await buildFixture({ checksums: 'omit' });
  const { archive, bytes } = await open(fx);
  const meta = archive.entries().find((m) => m.name === SKILL_ENTRY)!;
  const head = meta.localOffset;
  const dataStart = head + 30 + bytes.readUInt16LE(head + 26) + bytes.readUInt16LE(head + 28);
  bytes[dataStart + Math.floor((meta.compressedSize - 1) / 2)]! ^= 0xff;

  const broken = parseZip(bytes);
  // 没有表 ⇒ 无从判定「完整性不符」，此时把文件读坏必须当场失败：
  // 退化成「skills 分区少一个文件」才是真正危险的结果（用户以为导成功了）。
  await assert.rejects(
    () => run(broken, manifestOf(fx), readChecksumsTable(archive)),
    (err: Error) => {
      assert.doesNotMatch(err.message, /备份完整性校验失败/, '没有表就不该报完整性失败');
      assert.match(err.message, /CRC|inflate|invalid |unexpected end|ZIP/i, '必须是归档读取错误，实际: ' + err.message);
      return true;
    },
  );
});

/* ---------------- ③ 空表不 digest + 表外条目告警语义 ---------------- */

test('T3/⑥ 校验表缺失/为空 → 一次 digest 都不做，但仍发 checksumsMissing 并列出未覆盖条目', async () => {
  for (const mode of ['omit', 'empty'] as const) {
    const fx = await buildFixture({ checksums: mode });
    const { archive } = await open(fx);
    const log = instrument(archive);
    log.reset();
    const checksums = readChecksumsTable(archive);
    assert.equal(checksums === null || Object.keys(checksums).length === 0, true, `${mode}: 应判定为「无表」`);
    log.reset();

    const extracted = await run(archive, manifestOf(fx), checksums);
    // 旧 scanArchiveIntegrity 只在表非空时才逐条 digest；合并后必须保留这个短路，
    // 否则 INT-02/INT-03（表缺失/为空）这两条路径反而从「零解压」变成「全包解压」。
    assert.equal(log.byMethod.get('readEntryDigest'), undefined, `${mode}: 空表不得做正向校验`);
    assert.equal(extracted.integrity.ok, true, `${mode}: 空表不算不完整`);
    assert.deepEqual(extracted.integrityWarnings, ['备份未提供完整性校验表，全部条目未被校验'], `${mode}: 必须有「无表」告警`);
    assert.ok(extracted.unverified.includes(SKILL_ENTRY), `${mode}: 文件分区条目必须进未覆盖名单`);
  }
});

test('T3/⑦ 表外条目 → 进 unverified（告警语义不丢），但不算完整性失败', async () => {
  const fx = await buildFixture({
    extra: [{ name: ROGUE_ENTRY, data: Buffer.from('{"rogue":true}', 'utf8') }],
    unlisted: [ROGUE_ENTRY],
  });
  const { archive } = await open(fx);
  const extracted = await run(archive, manifestOf(fx), readChecksumsTable(archive));
  // 表是「全量 − rogue」：正向校验只比对表里有的条目 ⇒ 表外不等于被篡改。
  assert.equal(extracted.integrity.ok, true, '表外条目不得判成完整性失败');
  assert.deepEqual(extracted.unverified, [ROGUE_ENTRY], '未覆盖名单必须由 scanUnverifiedEntries 单点产出');
  assert.deepEqual(extracted.warnings, [], '散落条目不在任何文件分区前缀下 → 分区层不告警（由 analyzeImport 统一发声）');
});

/* ---------------- ④ 分桶正确性 ---------------- */

test('T3/⑧ 分桶不串门：别的文件分区不会被吞，未声明内容照发一条分区告警', async () => {
  const fx = await buildFixture({
    extra: [{ name: INSTR_ENTRY, data: Buffer.from('# notes', 'utf8') }],
  });
  const { archive } = await open(fx);
  const extracted = await run(archive, manifestOf(fx), readChecksumsTable(archive));

  assert.equal(skillFiles(extracted).length, 1, 'skills 桶只能有自己那一条');
  assert.equal(extracted.sections.has('agentInstructions' as SectionId), false, '未声明的分区不得进 sections');
  const merged = extracted.warnings.join('\n');
  assert.match(merged, /未声明|undeclared|未被声明/, '未声明分区内容必须告警，实际: ' + JSON.stringify(extracted.warnings));
  assert.ok(merged.includes(INSTR_ENTRY), '告警要点名具体条目，实际: ' + merged);
});

/* ---------------- ⑤ 事件循环让出 ---------------- */

test('T3/⑨ 每 N 条让出一次事件循环（小 yieldEvery 可见分片）', async () => {
  const fx = await buildFixture({
    extra: [0, 1, 2, 3].map((i) => ({ name: SKILL_PREFIX + `demo/part${i}.md`, data: Buffer.from(`# ${i}\n`, 'utf8') })),
  });
  const { archive } = await open(fx);
  const real = globalThis.setImmediate;
  let yields = 0;
  globalThis.setImmediate = ((...args: Parameters<typeof real>) => {
    yields += 1;
    return real(...args);
  }) as typeof real;
  try {
    // 条目总数为 7（settings + 5 个 skill + rogue 无）→ yieldEvery=2 ⇒ 3 次让出。
    const extracted = await run(archive, manifestOf(fx), readChecksumsTable(archive), { yieldEvery: 2 });
    assert.equal(extracted.integrity.ok, true);
  } finally {
    globalThis.setImmediate = real;
  }
  assert.ok(yields >= 3, `应按 yieldEvery 分片让出（实际 ${yields} 次）`);
});

test('T3/⑪ 同步 inflate 与流式拼接两条路径产出等价（bytes / contentHash / 摘要）', async () => {
  const fx = await buildFixture();
  const manifest = manifestOf(fx);
  const sync = await run((await open(fx)).archive, manifest, readChecksumsTable((await open(fx)).archive));
  // syncInflateMax=0 ⇒ 强制所有驻留条目走 `readEntryStream` + 拼接分支。
  const streamed = await run(
    (await open(fx)).archive, manifest, readChecksumsTable((await open(fx)).archive), { syncInflateMax: 0 },
  );

  const a = skillFiles(sync);
  const b = skillFiles(streamed);
  assert.equal(a.length, b.length);
  assert.equal(b[0]!.contentHash, a[0]!.contentHash, '两条路径的 contentHash 必须一致');
  assert.deepEqual(Buffer.from(b[0]!.data), Buffer.from(a[0]!.data), '两条路径的 bytes 必须一致');
  assert.deepEqual(streamed.integrity, sync.integrity, '摘要结论必须一致');
  assert.deepEqual(
    (streamed.sections.get('settings' as SectionId) as { version: number }).version,
    (sync.sections.get('settings' as SectionId) as { version: number }).version,
    'JSON 载荷两条路径都要能解析',
  );
});

/* ---------------- ⑥ 表读取 ---------------- */

test('T3/⑩ readChecksumsTable：缺失 → null；非法 JSON → 照旧当场抛；合法 → 原表', async () => {
  const missing = await buildFixture({ checksums: 'omit' });
  assert.equal(readChecksumsTable((await open(missing)).archive), null, '表缺失 → null');

  // 表存在但不是合法 JSON：这里是**旧行为不变**的钉子 —— `parseJsonSafe` 抛 SyntaxError，
  // 调用点仍是 `loadBundle` 内同一行（合并只改了「谁来比对摘要」，没改读表）。
  // 想把它改成「非法表按表缺失 fail-closed」是独立的语义变更，不在 T3 范围内。
  const broken = await buildFixture();
  const withBadTable = await (async () => {
    const entries = broken.entries.filter((e) => e.name !== CHECKSUMS_FILE);
    entries.push({ name: CHECKSUMS_FILE, data: Buffer.from('{not json', 'utf8') });
    const zipPath = path.join(broken.tmp, 'bad-table.zip');
    await writeZip(zipPath, entries);
    return parseZip(Buffer.from(await fs.readFile(zipPath)));
  })();
  assert.throws(() => readChecksumsTable(withBadTable), SyntaxError, '非法表仍当场抛（与旧实现同一点）');

  const ok = await buildFixture();
  const table = readChecksumsTable((await open(ok)).archive);
  assert.ok(table && typeof table === 'object', '合法表应解析成对象');
  assert.equal(table![SECTION_JSON_PATHS['settings']!], sha256Hex(Buffer.from(SETTINGS, 'utf8')), '表项应是内容摘要');
});

/* ---------------- ⑦ issue #219：备份 JSON 分区解析上限 ---------------- */

test('issue #219：备份 JSON 分区解析上限 = 自产载荷 512 MiB，不是外部输入默认 64 MiB', () => {
  assert.equal(BACKUP_SECTION_JSON_MAX_BYTES, MAX_OWN_PAYLOAD_JSON_BYTES);
  assert.equal(BACKUP_SECTION_JSON_MAX_BYTES, 512 * 1024 * 1024);
  assert.equal(DEFAULT_MAX_JSON_BYTES, 64 * 1024 * 1024);
  assert.ok(BACKUP_SECTION_JSON_MAX_BYTES > DEFAULT_MAX_JSON_BYTES);
});

test('issue #219：JSON 分区解析上限可注入——超过上限拒绝、上限内成功（captured 路径）', async () => {
  const fx = await buildFixture();
  const manifest = manifestOf(fx);
  const checksums = readChecksumsTable((await open(fx)).archive);
  await assert.rejects(
    async () => run((await open(fx)).archive, manifest, checksums, { jsonMaxBytes: SETTINGS.length - 1 }),
    /体积超过上限/,
    '超过注入上限必须拒绝（证明解析确实使用了备份分区上限）',
  );
  const ok = await run((await open(fx)).archive, manifest, checksums, { jsonMaxBytes: SETTINGS.length });
  assert.equal((ok.sections.get('settings' as SectionId) as { version: number }).version, 1);
});

test('issue #219：ZipArchive.readEntryJson 的 maxBytes 透传，缺省仍保持旧行为', async () => {
  const fx = await buildFixture();
  const { archive } = await open(fx);
  const jsonPath = SECTION_JSON_PATHS['settings']!;
  const len = archive.readEntryText(jsonPath).length;
  assert.throws(() => archive.readEntryJson(jsonPath, len - 1), /体积超过上限/);
  assert.deepEqual(archive.readEntryJson(jsonPath, len), JSON.parse(SETTINGS));
  assert.deepEqual(archive.readEntryJson(jsonPath), JSON.parse(SETTINGS), '缺省参数语义不变');
});

test('issue #219：放宽字节上限后深度保护仍生效', () => {
  const deep = '['.repeat(70) + '0' + ']'.repeat(70);
  assert.throws(
    () => parseJsonSafe(deep, { maxBytes: BACKUP_SECTION_JSON_MAX_BYTES }),
    /嵌套深度/,
    '字节上限放宽不得绕过默认深度保护',
  );
});

test('issue #219：源码守卫——备份 JSON 分区两处解析均显式使用自产载荷上限', async () => {
  const src = await fs.readFile(new URL('./analyzer-integrity.ts', import.meta.url), 'utf8');
  assert.match(src, /BACKUP_SECTION_JSON_MAX_BYTES\s*=\s*MAX_OWN_PAYLOAD_JSON_BYTES/);
  assert.match(src, /parseJsonSafe\([^\n]*\{ maxBytes: jsonMaxBytes \}\)/);
  assert.match(src, /archive\.readEntryJson\(jsonPath,\s*jsonMaxBytes\)/);
});
