/**
 * #168 **诊断探针**（只证丢点，不断言修复后的行为）。
 *
 * 要回答的问题：目标机为什么看不见 `manifest.fileSectionRedactions`？
 * 是散文件布局丢了、加密布局本来就没有、还是下游从来没人读？
 *
 * 六个探针各钉一跳，任一失败只说明「该跳的结论变了」，不是功能回归：
 *  ① 散文件布局：layout.ts `writeSnapshotToDir` → `readSnapshotFromDir` 是否保留该字段（结论：保留）；
 *  ② 加密单文件布局：snapshot-json.ts `serializeSnapshot` → `deserializeSnapshot`（结论：保留）；
 *  ③ 同步通道契约：`ManifestSummary`（transport.ts:11-48）里根本没有这个字段；
 *  ④ 生产闸门：单次 push 上传的明文快照带清单、加密快照不带 —— 而加密通道**同样做了脱敏**；
 *  ⑤ **本地副本丢点**：push 写好的散文件副本被 `recordBaseline` 用重建的 manifest 覆盖（清单 + 设备身份一起没）；
 *  ⑥ 目标机下行：`SyncEngine.pull` 的差异报告里没有任何一条能说明「这个文件被剥空了」。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { readSnapshotFromDir, SNAPSHOT_MANIFEST_FILE, writeSnapshotToDir } from '../src/sync/layout.ts';
import { deserializeSnapshot, serializeSnapshot } from '../src/sync/snapshot-json.ts';
import { computeSnapshotMeta, manifestSummaryFrom } from '../src/sync/transport.ts';
import type { ManifestSummary, SyncSnapshot, SyncSnapshotMeta, SyncTransport } from '../src/sync/transport.ts';
import { decryptSectionsPayload } from '../src/sync/snapshot-crypto.ts';
import { recordBaseline } from '../src/sync/baseline-record.ts';
import { createSnapshotFs } from '../src/sync/fs.ts';
import { SyncEngine } from '../src/sync/sync-engine.ts';
import { createAdapters } from '../src/adapters/index.ts';
import { makeContext, MemSnapshotStore } from '../src/adapters/test-helpers.ts';
import { Importer } from '../src/core/importer.ts';
import { zhMsg } from '../src/core/messages.ts';
import type { FileEntry, FilesSection, Manifest, SectionData, SectionId } from '../src/schema/types.ts';
import { sha256Hex } from '../src/utils/hashing.ts';

const NOW = '2026-12-13T00:00:00.000Z';
/** 形状命中：`sk-` 前缀 → 文本可脱敏；`.md` 不可脱敏 → 整文件排除 */
const API_KEY = 'sk-diag-168-4b1c9d7e2a';
const PLACEHOLDER = '<REDACTED:REENTER>';

const bytesOf = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'));

function fileEntry(relativePath: string, body: string): FileEntry {
  const data = bytesOf(body);
  return { relativePath, data, contentHash: sha256Hex(data) };
}

function filesSection(files: FileEntry[]): FilesSection {
  return { version: 1, files };
}

/** 一条清单记录（`src/schema/types.ts:113` 的 FileSectionSecretManifestEntry） */
const REDACTIONS = [
  { section: 'skills' as SectionId, path: 'configs/plugin.json', action: 'redacted' as const },
  { section: 'skills' as SectionId, path: '.system/x/oauth.json', action: 'excluded' as const, reason: 'oauth-token-file' as const },
];

/**
 * 同步通道里的快照 manifest 是 `ManifestSummary` 形状（transport.ts:11），
 * 但生产端用展开语法额外挂了 `fileSectionRedactions`（sync-engine.ts:984）。
 * 探针按同一形状手工构造，等价于 push 写出来的 manifest。
 */
function syncManifest(): SyncSnapshot['manifest'] {
  return {
    schemaVersion: 1,
    dshVersion: '1.2.3',
    platform: 'win32',
    sectionIds: ['skills'],
    containsSecrets: false,
    transport: 'git',
    sourceHome: 'C:\\Users\\src',
    deviceId: 'device-src',
    deviceName: 'src-machine',
    fileSectionRedactions: REDACTIONS,
  } as unknown as SyncSnapshot['manifest'];
}

/** 整份导出 Manifest（`src/schema/types.ts:135`），用来验证 `manifestSummaryFrom` 的投影。 */
function exportManifest(): Manifest {
  return {
    schemaVersion: 1,
    exporter: { name: 'dsh-config-manager', version: '0.0.0-test' },
    source: { dshVersion: '1.2.3', platform: 'win32', arch: 'x64' },
    exportedAt: NOW,
    sections: { skills: true } as Record<SectionId, boolean>,
    security: { containsSecrets: false, encrypted: false, encryption: null },
    fileSectionRedactions: REDACTIONS,
  };
}

function own(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

async function readDirManifest(dir: string): Promise<Record<string, unknown>> {
  const parsed = JSON.parse(
    Buffer.from(await fs.readFile(path.join(dir, SNAPSHOT_MANIFEST_FILE))).toString('utf8'),
  ) as { manifest: Record<string, unknown> };
  return parsed.manifest;
}

/* ------------------------------------------------------------------ ① */

test('#168 ① 散文件布局：layout 整块透传，字段在写盘与读回**都不丢**', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-168-layout-'));
  try {
    const snapshot: SyncSnapshot = {
      id: 'snap-layout',
      createdAt: NOW,
      manifest: syncManifest(),
      sections: { skills: filesSection([fileEntry('a.md', '# a\n')]) as SectionData },
    };

    await writeSnapshotToDir(snapshot, dir);

    // 盘上真值：manifest.json 里字段确实写进去了（layout.ts:190-196 直接放 snapshot.manifest）
    const onDisk = await readDirManifest(dir);
    assert.deepEqual(onDisk['fileSectionRedactions'], REDACTIONS, '写盘侧必须原样落盘');

    // 读回：layout.ts:424 `manifest: manifest.manifest` —— 仍是整块透传
    const back = await readSnapshotFromDir(dir);
    const backManifest = back.manifest as unknown as Record<string, unknown>;
    assert.ok(own(backManifest, 'fileSectionRedactions'), '读回侧字段必须还在（证明 layout 不是丢点）');
    assert.deepEqual(backManifest['fileSectionRedactions'], REDACTIONS);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ ② */

test('#168 ② 加密单文件布局：序列化/反序列化整块透传，字段也不丢', () => {
  const snapshot: SyncSnapshot = {
    id: 'snap-enc',
    createdAt: NOW,
    manifest: syncManifest(),
    sections: { skills: filesSection([fileEntry('a.md', '# a\n')]) as SectionData },
  };

  const raw = serializeSnapshot(snapshot);
  assert.ok(raw.includes('fileSectionRedactions'), '序列化产物里必须带着它（snapshot-json.ts:101-105 透传 manifest）');

  // git/webdav/s3/gist 的加密单文件布局都走这一条（各自 download 里调 deserializeSnapshot）
  const back = deserializeSnapshot(raw);
  const backManifest = back.manifest as unknown as Record<string, unknown>;
  assert.ok(own(backManifest, 'fileSectionRedactions'), '反序列化后字段必须还在（证明已写出的清单不会被读路径吃掉）');
  assert.deepEqual(backManifest['fileSectionRedactions'], REDACTIONS);
});

/* ------------------------------------------------------------------ ③ */

test('#168 ③ 契约投影：ManifestSummary 没有声明这个字段，manifestSummaryFrom 只挑 6 个键', () => {
  // @ts-expect-error ManifestSummary 没有 fileSectionRedactions —— 这行是刻意留的类型守卫：
  // 一旦有人把它补进契约，typecheck 会在这里失败，提醒把这条诊断一起更新。
  type Declared = ManifestSummary['fileSectionRedactions'];
  const probe = undefined as unknown as Declared;
  assert.equal(probe, undefined);

  const summary = manifestSummaryFrom(exportManifest());
  assert.equal(own(summary, 'fileSectionRedactions'), false, '摘要投影丢字段（transport.ts:411-421）');
  assert.deepEqual(summary.sectionIds, ['skills']);
});

/* ------------------------------------------------------------------ ④ */

/** 内存传输（与 sync-engine.test.ts 的同名桩一致） */
class MemSyncTransport implements SyncTransport {
  readonly type = 'memory';
  snapshots = new Map<string, SyncSnapshot>();
  metas: SyncSnapshotMeta[] = [];
  calls: string[] = [];
  async list(): Promise<SyncSnapshotMeta[]> {
    this.calls.push('list');
    return [...this.metas].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }
  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    this.calls.push('upload');
    this.snapshots.set(snapshot.id, snapshot);
    const meta = computeSnapshotMeta(snapshot);
    this.metas.push(meta);
    return meta;
  }
  async download(id: string): Promise<SyncSnapshot> {
    this.calls.push('download');
    const s = this.snapshots.get(id);
    if (s === undefined) throw new Error(`快照不存在: ${id}`);
    return s;
  }
  async delete(id: string): Promise<void> {
    this.calls.push('delete');
    this.snapshots.delete(id);
    this.metas = this.metas.filter((m) => m.id !== id);
  }
}

const NS = ['general', 'theme'];

function makeEngine(opts: {
  ctx: ReturnType<typeof makeContext>;
  transport: MemSyncTransport;
  stateDir: string;
  localSnapshotsDir?: string;
}): SyncEngine {
  const adapters = createAdapters({ namespaces: NS });
  const importer = new Importer({ ctx: opts.ctx, adapters, snapshotStore: new MemSnapshotStore() });
  return new SyncEngine({
    ctx: opts.ctx,
    transport: opts.transport,
    stateDir: opts.stateDir,
    ...(opts.localSnapshotsDir === undefined ? {} : { localSnapshotsDir: opts.localSnapshotsDir }),
    adapters,
    importer,
    now: () => new Date(NOW),
  } as ConstructorParameters<typeof SyncEngine>[0]);
}

/** 源机：skills 下放一个可脱敏的 json + 一个不可脱敏的 md（后者会整文件排除） */
async function seedLeakySkills(ctx: ReturnType<typeof makeContext>): Promise<void> {
  await ctx.fs.writeFile('skills/configs/plugin.json', Buffer.from(`{\n  "accessToken": "${API_KEY}"\n}\n`, 'utf8'));
  await ctx.fs.writeFile('skills/notes/run.md', Buffer.from(`use ${API_KEY} to call the API\n`, 'utf8'));
}

function skillsFiles(sections: Partial<Record<SectionId, SectionData>>): FileEntry[] {
  return (sections['skills'] as FilesSection | undefined)?.files ?? [];
}

test('#168 ④ 生产闸门：明文 push 带清单，加密 push 不写清单 —— 但加密通道同样脱敏了', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-168-push-'));
  try {
    // ——— 明文 ———
    const plainCtx = makeContext('win32', 'C:\\Users\\alice');
    await seedLeakySkills(plainCtx);
    const plainTransport = new MemSyncTransport();
    const plainLocal = path.join(tmp, 'plain-snapshots');
    const plainEngine = makeEngine({
      ctx: plainCtx,
      transport: plainTransport,
      stateDir: path.join(tmp, 'plain-state'),
      localSnapshotsDir: plainLocal,
    });

    const plainReport = await plainEngine.push({ snapshotId: 'snap-plain' });
    assert.equal(plainReport.ok, true, '明文 push 必须成功：' + JSON.stringify(plainReport.warnings));

    const plainUploaded = plainTransport.snapshots.get('snap-plain')!;
    const plainManifest = plainUploaded.manifest as unknown as Record<string, unknown>;
    const plainRedactions = plainManifest['fileSectionRedactions'] as { path: string; action: string }[] | undefined;
    assert.ok(Array.isArray(plainRedactions), '上传的明文快照必须带清单（sync-engine.ts:984 的 !encrypted 分支）');
    assert.deepEqual(
      plainRedactions.map((r) => `${r.action}:${r.path}`).sort(),
      ['excluded:notes/run.md', 'redacted:configs/plugin.json'],
      '清单必须逐条记下被脱敏 / 被排除的路径：' + JSON.stringify(plainRedactions),
    );

    // 远端散文件布局能原样落这份清单：uploaded 快照 ⊃ 字段（上面刚证）+ layout 不丢（探针①）
    assert.equal(plainUploaded.manifest.containsSecrets, false, '脱敏后 containsSecrets=false（凭据没带走）');

    // ——— 加密 ———
    const encCtx = makeContext('win32', 'C:\\Users\\bob');
    await seedLeakySkills(encCtx);
    const encTransport = new MemSyncTransport();
    const encEngine = makeEngine({ ctx: encCtx, transport: encTransport, stateDir: path.join(tmp, 'enc-state') });

    const encReport = await encEngine.push({ snapshotId: 'snap-enc', encrypt: true, password: 'pw-12345678' });
    assert.equal(encReport.ok, true, '加密 push 必须成功：' + JSON.stringify(encReport.warnings));

    const encUploaded = encTransport.snapshots.get('snap-enc')!;
    assert.equal(encUploaded.manifest.encrypted, true, '加密快照必须打标');

    // 关键：加密通道**确实**做了脱敏（解密后原值已换成占位符、md 被排除），
    // 所以清单缺失不是「没有发生处理」，而是被 sync-engine.ts:984 的 !encrypted 闸门挡掉了。
    const encPayload = encUploaded.sections as { encrypted: Parameters<typeof decryptSectionsPayload>[0] };
    const decrypted = (await decryptSectionsPayload(encPayload.encrypted, 'pw-12345678')) as Partial<Record<SectionId, SectionData>>;
    const decryptedFiles = skillsFiles(decrypted);
    const kept = decryptedFiles.find((f) => f.relativePath === 'configs/plugin.json');
    assert.ok(kept !== undefined, '解密后 plugin.json 仍在包内（被脱敏而非排除）');
    const keptText = Buffer.from(kept.data).toString('utf8');
    assert.equal(keptText.includes(API_KEY), false, '加密通道同样清掉了原值');
    assert.ok(keptText.includes(PLACEHOLDER), '原文换成了占位符');
    assert.equal(decryptedFiles.some((f) => f.relativePath === 'notes/run.md'), false, '加密通道同样排除了不可脱敏的 md');

    const encManifest = encUploaded.manifest as unknown as Record<string, unknown>;
    assert.equal(own(encManifest, 'fileSectionRedactions'), false, '加密快照的 manifest 里没有清单（#168 症状之一，刻意不写）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ ⑤ */

test('#168 ⑤ 丢点：push 写好的本地副本被 recordBaseline 重建 manifest 覆盖，清单连同设备身份一起没', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-168-baseline-'));
  try {
    const localDir = path.join(tmp, 'snapshots');
    const stateDir = path.join(tmp, 'state');
    const baselineSections: Partial<Record<SectionId, SectionData>> = {
      skills: filesSection([fileEntry('configs/plugin.json', `{"accessToken":"${PLACEHOLDER}"}\n`)]) as SectionData,
    };
    const snapshot: SyncSnapshot = {
      id: 'snap-base',
      createdAt: NOW,
      manifest: syncManifest(),
      sections: baselineSections,
    };

    // ① 先按 push 的做法落本地散文件副本（sync-engine.ts:992-993）
    await writeSnapshotToDir(snapshot, path.join(localDir, snapshot.id), createSnapshotFs());
    const afterPush = await readDirManifest(path.join(localDir, snapshot.id));
    assert.ok(own(afterPush, 'fileSectionRedactions'), 'push 自己写出来的副本是带清单的');

    // ② 紧接着（push 尾部必走的）基线落盘：baseline-record.ts:120-136 会用**重建的 manifest** 重写同一目录
    await recordBaseline({
      snapshotId: snapshot.id,
      sections: baselineSections,
      nowIso: NOW,
      env: {
        fsx: createSnapshotFs(),
        stateDir,
        localSnapshotsDir: localDir,
        dshVersion: '1.2.3',
        platform: 'win32',
        transport: { type: 'memory', ref: 'diag' },
        now: () => new Date(NOW),
        msg: zhMsg,
      },
    });

    const afterBaseline = await readDirManifest(path.join(localDir, snapshot.id));
    // 丢点就在这里：manifest 是**手搓的新对象**（只有 6 个键），不是原样透传
    assert.equal(own(afterBaseline, 'fileSectionRedactions'), false, '本地副本的清单被覆盖掉了（丢点）');
    assert.equal(own(afterBaseline, 'deviceId'), false, '连设备身份也一起丢了 → 证明是整块重建，不是选择性剥字段');
    assert.equal(own(afterBaseline, 'sourceHome'), false, 'sourceHome 同样丢（整块重建的旁证）');
    assert.deepEqual(
      Object.keys(afterBaseline).sort(),
      ['containsSecrets', 'dshVersion', 'platform', 'schemaVersion', 'sectionIds', 'transport'],
      '重建后的 manifest 只剩 baseline-record.ts:121-130 手写的 6 个键',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ ⑥ */

test('#168 ⑥ 目标机下行：pull 的差异报告没有任何一条能解释「文件被剥空了」', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-168-pull-'));
  try {
    // 远端：源机推上去的明文快照（带清单；containsSecrets=false 才是真实形态）
    const remote: SyncSnapshot = {
      id: 'remote-168',
      createdAt: NOW,
      manifest: syncManifest(),
      sections: {
        // 源机上 notes/run.md 已被整文件排除 → 目标机只看到 plugin.json 这一份
        skills: filesSection([fileEntry('configs/plugin.json', `{\n  "accessToken": "${PLACEHOLDER}"\n}\n`)]) as SectionData,
      },
    };
    const transport = new MemSyncTransport();
    transport.snapshots.set('remote-168', remote);
    transport.metas.push(computeSnapshotMeta(remote));

    const ctx = makeContext('win32', 'C:\\Users\\carol');
    for (const n of NS) ctx.settings.registered.add(n);
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.pull({ snapshotId: 'remote-168' } as Parameters<SyncEngine['pull']>[0]);
    assert.equal(report.ok, true, '下行必须成功：' + JSON.stringify(report.message ?? ''));

    // 报告结构里没有任何 redaction 字段（sync-report-types.ts:56-65 只有 changes/needsReview/message）
    const redactionKeys = Object.keys(report).filter((k) => /redact|secret|credential/i.test(k));
    assert.deepEqual(redactionKeys, [], '报告顶层没有承载清单的字段：' + JSON.stringify(Object.keys(report)));

    // 报告内容里也没有被排除的那条路径 —— 目标机无从解释「为什么少了 notes/run.md」
    const rendered = JSON.stringify(report);
    assert.equal(rendered.includes('notes/run.md'), false, '当前下行报告不提及源机被排除的文件');
    assert.equal(rendered.toLowerCase().includes('redact'), false, '当前下行报告没有任何脱敏说明');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
