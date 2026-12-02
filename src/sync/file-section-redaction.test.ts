/**
 * #165：同步通道的文件类分区必须与导出侧**同一套凭据判定**，且「本地有改动」与上行载荷**同一份字节**。
 *
 * 钉死的三件事（issue #165 的验收线）：
 *  ① 文件类分区含明文 token 时，上行载荷里不含原 token、被脱敏；`oauth.json` / `credentials*` 被默认排除；
 *     报告（`pushSections` 的 warnings）如实列出**路径 + 原因码**，且告警文本里绝不出现值；
 *  ② 基线 hash 与上行字节同源（`recordBaseline` 记的就是 `pushSections` 产出的那一份），
 *     因此连续两轮 `hasLocalSectionChanges` 第二轮是 `false` —— 脱敏不会制造「永久脏」；
 *  ③ 用**未脱敏**的原始字节算 hash 会判「有改动」⇒ 反证 ② 不是空转（去掉修复后这两条就自相矛盾）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { SectionExporter } from './section-export.ts';
import { recordBaseline } from './baseline-record.ts';
import type { RecordBaselineEnv } from './baseline-record.ts';
import { hashSection, loadSyncState } from './sync-state.ts';
import { createSnapshotFs } from './fs.ts';
import { hasLocalSectionChanges } from './local-changes.ts';
import { createSecretScanner } from '../security/secret-scanner.ts';
import { defaultSecretScanner } from '../core/exporter.ts';
import { makeContext } from '../adapters/test-helpers.ts';
import { zhMsg } from '../core/messages.ts';
import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../core/types.ts';
import type { FileEntry, FilesSection, SectionData, SectionId } from '../schema/types.ts';
import { sha256Hex } from '../utils/hashing.ts';

const NOW = '2026-12-02T20:00:00.000Z';

/** 明文凭据（值形状命中：`sk-` 前缀；字段名命中：accessToken） */
const API_KEY = 'sk-live-sync-4b1c9d7e2a';
const OAUTH_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.sync-oauth-access-token.payload';
const REFRESH_TOKEN = 'rt_sync_refresh_9d2c4b1a7e';
const PLACEHOLDER = '<REDACTED:REENTER>';
/** 值形状命中（厂商前缀 ghp_）；用于「不可判」档位的默认拒绝用例 */
const GHP_TOKEN = 'ghp_abcdefghijklmnopqrstuvwxyz012345';

const bytesOf = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'));

function fileEntry(relativePath: string, body: string): FileEntry {
  const data = bytesOf(body);
  return { relativePath, data, contentHash: sha256Hex(data) };
}

/** 文件类分区适配器（`skills`）：`export()` 返回给定 files，与真实适配器的文件类产物同形状。 */
function fileAdapter(id: SectionId, files: FileEntry[]): ConfigAdapter {
  const adapter = {
    id,
    export: async (_ctx: HostContext, _opts: ExportOptions): Promise<ExportSection> => ({
      sectionId: id,
      data: { version: 1, files } as FilesSection as SectionData,
      counts: { files: files.length },
      warnings: [],
    }),
  };
  return adapter as unknown as ConfigAdapter;
}

type Params = Record<string, string | number>;

/** 文案桩：把 key 与占位符原样展开，便于断言「只出现路径与原因码，不出现值」。 */
const msgWithParams = (key: string, params?: Params): string => (params === undefined ? key : `${key}${JSON.stringify(params)}`);

const scannerWithText = (): ReturnType<typeof createSecretScanner> => createSecretScanner();

function exporterFor(ctx: HostContext, adapters: readonly ConfigAdapter[]): SectionExporter {
  return new SectionExporter({ ctx, adapters, scanner: scannerWithText(), cache: null, msg: msgWithParams });
}

function filesOf(data: SectionData | undefined): FileEntry[] {
  return (data as FilesSection | undefined)?.files ?? [];
}

function textOf(entry: FileEntry | undefined): string {
  assert.ok(entry !== undefined, '文件条目必须存在');
  return Buffer.from(entry.data).toString('utf8');
}

function envFor(stateDir: string, snapshotsDir: string): RecordBaselineEnv {
  return {
    fsx: createSnapshotFs(),
    stateDir,
    localSnapshotsDir: snapshotsDir,
    dshVersion: '0.0.0-test',
    platform: 'linux',
    transport: { type: 'webdav', ref: 'test' },
    now: () => new Date(NOW),
    msg: zhMsg,
  };
}

test('#165 ①：文件类分区上行载荷脱敏 + 默认排除，报告只列路径与原因码', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\carol');
  const adapter = fileAdapter('skills', [
    fileEntry('configs/plugin.json', `{\n  "accessToken": "${API_KEY}",\n  "note": "keep-me"\n}\n`),
    fileEntry('.system/x/oauth.json', `{"accessToken":"${OAUTH_TOKEN}","refreshToken":"${REFRESH_TOKEN}"}`),
    fileEntry('credentials-backup.yaml', `token: ${API_KEY}\n`),
    fileEntry('notes/run.md', `use ${API_KEY} to call the API\n`),
  ]);
  const exporter = exporterFor(ctx, [adapter]);

  const { sections, warnings, fileSectionRedactions } = await exporter.pushSections([adapter], { includeSecrets: false });
  const skills = sections.skills as FilesSection | undefined;
  assert.ok(skills !== undefined, '文件类分区必须仍在载荷里');

  const packed = filesOf(skills);
  assert.deepEqual(
    packed.map((f) => f.relativePath),
    ['configs/plugin.json'],
    'oauth.json / credentials-backup.yaml / 不可脱敏文本（.md）都不得入包：' + JSON.stringify(packed.map((f) => f.relativePath)),
  );

  const plugin = textOf(packed[0]);
  assert.equal(plugin.includes(OAUTH_TOKEN), false, '载荷里不得留原 token');
  assert.ok(plugin.includes(PLACEHOLDER), '命中的值必须换成占位符');
  assert.ok(plugin.includes('keep-me'), '同文件里的非敏感字段必须原样保留');

  // 整个载荷（所有文件字节）都不得出现任何原始凭据值
  const allBytes = packed.map((f) => Buffer.from(f.data).toString('utf8')).join('\n');
  for (const secret of [OAUTH_TOKEN, REFRESH_TOKEN, API_KEY]) {
    assert.equal(allBytes.includes(secret), false, `载荷不得包含原值 ${secret}`);
  }

  const joined = warnings.join('\n');
  assert.ok(joined.includes('sync.fileSectionSecretRedacted') && joined.includes('configs/plugin.json'),
    '被脱敏文件必须进报告（路径）：' + joined);
  assert.ok(joined.includes('sync.fileSectionSecretExcluded') && joined.includes('.system/x/oauth.json')
    && joined.includes('oauth-token-file'), 'oauth.json 必须按默认排除规则出现在报告里（含原因码）: ' + joined);
  assert.ok(joined.includes('credentials-backup.yaml') && joined.includes('credentials-file'),
    'credentials*.yaml 必须按默认排除规则出现在报告里: ' + joined);
  assert.ok(joined.includes('notes/run.md') && joined.includes('unsupported-file-type'),
    '不可脱敏文本命中后必须整文件排除，并给出原因码: ' + joined);
  for (const secret of [OAUTH_TOKEN, REFRESH_TOKEN, API_KEY]) {
    assert.equal(joined.includes(secret), false, '报告绝不含值');
  }

  // issue #165 ③：清单随 manifest 上行（文件类分区载荷是字节，塞不进 redactedPaths）—— 只路径/动作/原因码。
  const byPath = new Map(fileSectionRedactions.map((r) => [r.path, r]));
  for (const [rel, action, reason] of [
    ['configs/plugin.json', 'redacted', ''],
    ['.system/x/oauth.json', 'excluded', 'oauth-token-file'],
    ['credentials-backup.yaml', 'excluded', 'credentials-file'],
    ['notes/run.md', 'excluded', 'unsupported-file-type'],
  ] as const) {
    const record = byPath.get(rel);
    assert.ok(record !== undefined, `清单必须含 ${rel}: ` + JSON.stringify(fileSectionRedactions));
    assert.equal(record.section, 'skills');
    assert.equal(record.action, action, `${rel} 的动作应为 ${action}`);
    assert.equal(record.reason ?? '', reason, `${rel} 的原因码应为 ${reason}`);
  }
  const manifestText = JSON.stringify(fileSectionRedactions);
  for (const secret of [OAUTH_TOKEN, REFRESH_TOKEN, API_KEY]) {
    assert.equal(manifestText.includes(secret), false, 'manifest 清单绝不含值（只路径）');
  }
});

test('#165 ②③：基线 hash 与上行字节同源 —— 连续两轮判定收敛，且未脱敏字节会判「有改动」', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-redact-'));
  const stateDir = path.join(tmp, 'state');
  const snapshotsDir = path.join(tmp, 'snapshots');
  try {
    const ctx = makeContext('win32', 'C:\\Users\\carol');
    const files = [
      fileEntry('configs/plugin.json', `{"accessToken":"${OAUTH_TOKEN}","note":"keep-me"}`),
      fileEntry('.system/x/oauth.json', `{"accessToken":"${OAUTH_TOKEN}"}`),
    ];
    const adapter = fileAdapter('skills', files);
    const exporter = exporterFor(ctx, [adapter]);

    // 第一轮：push 产出载荷 → 基线按**同一份字节**落盘（与 sync-engine push 成功后的调用同形）
    const first = await exporter.pushSections([adapter], { includeSecrets: false });
    const payload = first.sections as Partial<Record<SectionId, SectionData>>;
    await recordBaseline({ snapshotId: 'snap-1', sections: payload, env: envFor(stateDir, snapshotsDir), opts: { writeAncestor: false } });

    const state = await loadSyncState(stateDir, createSnapshotFs(), zhMsg);
    assert.equal(state.sections.skills?.hash, hashSection(payload.skills as SectionData),
      '基线记的必须是**载荷字节**的 hash（同源），而不是未脱敏的原始导出');

    // 第二轮：同一盘面 ⇒ 没有改动（脱敏不会制造永久脏）
    assert.equal(await hasLocalSectionChanges({ state, adapters: [adapter], ctx, scanner: scannerWithText() }), false,
      '第二轮必须收敛为「无改动」；为 true 说明比对用的字节 ≠ 上行字节');

    // 反证：若拿未脱敏的原始导出算 hash，就会与基线不等 ⇒ 恒判「有改动」（这正是修复前的行为）
    const rawData = { version: 1, files } as FilesSection as SectionData;
    assert.notEqual(hashSection(rawData), state.sections.skills?.hash,
      '未脱敏字节与基线必须不同 —— 否则这条用例证明不了任何事');

    // 真正的本地改动仍要能识别
    const changed = fileAdapter('skills', [
      fileEntry('configs/plugin.json', `{"accessToken":"${OAUTH_TOKEN}","note":"keep-me-v2"}`),
      fileEntry('.system/x/oauth.json', `{"accessToken":"${OAUTH_TOKEN}"}`),
    ]);
    assert.equal(await hasLocalSectionChanges({ state, adapters: [changed], ctx, scanner: scannerWithText() }), true,
      '非敏感字段改了仍必须判「有改动」');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('#165 ②：merge / 落地后重导（localSections、appliedSections）取的是同一份脱敏字节', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\carol');
  const adapter = fileAdapter('skills', [fileEntry('configs/plugin.json', `{"apiKey":"${API_KEY}"}`)]);
  const exporter = exporterFor(ctx, [adapter]);

  const pushed = (await exporter.pushSections([adapter], { includeSecrets: false })).sections.skills as SectionData;
  const local = (await exporter.localSections(new Set<SectionId>(['skills']))).sections.skills as SectionData;
  const applied = (await exporter.appliedSections(['skills']))?.skills as SectionData | undefined;

  assert.equal(hashSection(pushed), hashSection(local), 'merge 本地侧必须与 push 载荷同字节');
  assert.ok(applied !== undefined, '落地后重导必须成功');
  assert.equal(hashSection(pushed), hashSection(applied), '落地后重导（基线来源）必须与 push 载荷同字节');
  assert.equal(Buffer.from(filesOf(pushed)[0]!.data).toString('utf8').includes(API_KEY), false, '三个入口都必须脱敏');
});

test('#165 ②：includeSecrets（随后整体加密）时不额外脱敏，值保留', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\carol');
  const adapter = fileAdapter('skills', [fileEntry('configs/plugin.json', `{"apiKey":"${API_KEY}"}`)]);
  const exporter = exporterFor(ctx, [adapter]);

  const { sections } = await exporter.pushSections([adapter], { includeSecrets: true });
  const text = Buffer.from(filesOf(sections.skills as SectionData)[0]!.data).toString('utf8');
  assert.ok(text.includes(API_KEY), '加密通道不在这里脱敏（整体加密由上层负责）');
});

test('#165 接线：SyncEngine 必须拿到强化 scanner（源码级守卫 —— 缺它就是 defaultSecretScanner）', async () => {
  const source = await fs.readFile(path.resolve(import.meta.dirname, '..', 'index.ts'), 'utf8');
  const start = source.indexOf('new SyncEngine({');
  assert.ok(start > 0, 'src/index.ts 里必须有 new SyncEngine({ 构造点');
  const block = source.slice(start, start + 2000);
  assert.match(
    block,
    /scanner:\s*deps\.scanner/,
    'SyncEngine 构造必须传 scanner：不传会落回没有 scanText 的 defaultSecretScanner，'
    + '文件类分区要么静默不扫描、要么按「不可判」整文件排除 —— 都不是线上想要的档位',
  );
});

test('#165 档位：defaultSecretScanner（无 scanText）也不放行凭据：json 脱敏、md 整文件排除、干净文件照旧上行', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\carol');
  const adapter = fileAdapter('skills', [
    fileEntry('configs/plugin.json', `{"apiKey":"${GHP_TOKEN}"}`),
    fileEntry('docs/README.md', `token: ${GHP_TOKEN}\n`),
    fileEntry('docs/clean.md', '# 没有凭据的说明\n'),
  ]);
  const exporter = new SectionExporter({ ctx, adapters: [adapter], scanner: defaultSecretScanner(), cache: null, msg: msgWithParams });
  const { sections, fileSectionRedactions } = await exporter.pushSections([adapter], { includeSecrets: false });
  const packed = filesOf(sections.skills as SectionData);
  const allBytes = packed.map((f) => Buffer.from(f.data).toString('utf8')).join('\n');
  assert.equal(allBytes.includes(GHP_TOKEN), false, '默认档位也不得把明文 token 带出去');
  // 干净文件必须照旧上行：默认拒绝 ≠ 默认丢弃（否则默认导出路径会把所有文本文件都丢掉）
  assert.ok(packed.some((f) => f.relativePath === 'docs/clean.md'), '干净文本文件仍然入包');
  // .json 命中 → 脱敏后保留（可改写类型）；.md 命中 → 整文件排除（不可改写类型）
  assert.deepEqual(
    fileSectionRedactions.map((r) => [r.path, r.action, r.reason ?? '']),
    [
      ['configs/plugin.json', 'redacted', ''],
      ['docs/README.md', 'excluded', 'unsupported-file-type'],
    ],
    '清单必须逐条说明怎么处理的',
  );
  const json = packed.find((f) => f.relativePath === 'configs/plugin.json');
  assert.ok(json !== undefined, '不可判档位下 .json 仍要脱敏入包');
  assert.equal(Buffer.from(json!.data).toString('utf8').includes(GHP_TOKEN), false, '落包字节不得含原值');
});
