/**
 * issue #168 回归：`manifest.fileSectionRedactions` 必须能从源机一路走到**目标机的报告行**。
 *
 * 症状（修复前）：下行之后目标机只看到「文件没了 / 空了」，与「源机本来就没有这个文件」字节级一样。
 * 唯一能区分两者的就是这份清单（只有路径 + 动作 + 原因码，绝不含值）。
 *
 * 本文件钉四段，缺一段症状就会复现：
 *  A. 纯函数（`file-section-redaction-report.ts`）：有清单逐条出行 / 缺清单未知不出行 / 坏值不崩不虚报；
 *  B. 三处投影（`transport.ts` `manifestSummaryFrom`、`apply-bundle.ts`、`baseline-record.ts`）不再抹掉它；
 *  C. land 出口（`SyncEngine.applyMergePlan` 的 warnings）真的出现这两行；
 *  D. 加密/旧快照那一路（manifest 里没有该字段）**不出行、不报错**，也绝不补写一份清单。
 *
 * 文案断言一律拿 `messages.ts` 既有键的渲染结果比对，不硬编码任何中英文。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { fileSectionRedactionState, reportFileSectionRedactions } from './file-section-redaction-report.ts';
import { manifestSummaryFrom, computeSnapshotMeta } from './transport.ts';
import type { ManifestSummary, SyncSnapshot, SyncSnapshotMeta, SyncTransport } from './transport.ts';
import { prepareApplyBundle } from './apply-bundle.ts';
import { recordBaseline } from './baseline-record.ts';
import { createSnapshotFs } from './fs.ts';
import { readSnapshotFromDir, SNAPSHOT_MANIFEST_FILE, writeSnapshotToDir } from './layout.ts';
import { SyncEngine } from './sync-engine.ts';
import { classifyMergePlan } from './risk.ts';
import { createAdapters } from '../adapters/index.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { Importer } from '../core/importer.ts';
import { zhMsg } from '../core/messages.ts';
import type { FileEntry, FilesSection, Manifest, SectionData, SectionId } from '../schema/types.ts';
import { sha256Hex } from '../utils/hashing.ts';

const NOW = '2026-12-13T00:00:00.000Z';

/** 源机的处理清单：一条文本级脱敏、一条整文件排除（形状同 `src/schema/types.ts:113`）。 */
const REDACTIONS = [
  { section: 'skills' as SectionId, path: 'configs/plugin.json', action: 'redacted' as const },
  {
    section: 'skills' as SectionId,
    path: 'secrets/oauth.json',
    action: 'excluded' as const,
    reason: 'oauth-token-file' as const,
  },
];

/** 两条既有文案键的期望渲染（`src/sync/messages.ts:133`/`:134`）。 */
const REDACTED_LINE = zhMsg('sync.fileSectionSecretRedacted', { section: 'skills', path: 'configs/plugin.json' });
const EXCLUDED_LINE = zhMsg('sync.fileSectionSecretExcluded', {
  section: 'skills',
  path: 'secrets/oauth.json',
  reason: 'oauth-token-file',
});

const own = (record: object, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key);
const bytesOf = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'));

function fileEntry(relativePath: string, body: string): FileEntry {
  const data = bytesOf(body);
  return { relativePath, data, contentHash: sha256Hex(data) };
}

const skillsSection = (files: FileEntry[]): FilesSection => ({ version: 1, files });

/* ---------------------------------------------------------------- A 纯函数 */

test('#168 A1 清单存在：按原序逐条出行（redacted / excluded 各一，复用既有文案键）', () => {
  const lines = reportFileSectionRedactions(REDACTIONS, zhMsg);
  assert.ok(lines !== undefined, '清单存在时必须是「已知」，不能返回 undefined');
  assert.deepEqual(lines, [REDACTED_LINE, EXCLUDED_LINE], '行序必须与源机清单一致，动作各走各的键');
  assert.equal(fileSectionRedactionState(REDACTIONS), 'recorded');
});

test('#168 A2 清单缺失 = 未知：不出行，也绝不当成「没脱敏过任何文件」', () => {
  for (const raw of [undefined, null, 'oops', 42, { path: 'a' }]) {
    assert.equal(fileSectionRedactionState(raw), 'unknown', `非数组形状必须落「未知」: ${String(raw)}`);
    assert.equal(
      reportFileSectionRedactions(raw, zhMsg),
      undefined,
      '未知必须返回 undefined（调用方据此不出行），不许返回空数组冒充「已知为空」',
    );
  }
  // 未知与「读到空清单」是两件事，行为上必须可分
  assert.equal(fileSectionRedactionState([]), 'empty');
  assert.deepEqual(reportFileSectionRedactions([], zhMsg), [], '读到空清单 = 已知，没有行但状态自证');
});

test('#168 A3 坏值不崩不虚报：缺 path / 动作不认识 / 非对象条目丢弃，其余照报', () => {
  const dirty = [
    ...REDACTIONS,
    { section: 'skills', path: '', action: 'redacted' }, // 空 path
    { section: 'skills', action: 'excluded' }, // 缺 path
    { section: 'skills', path: 'x.md', action: 'deleted' }, // 动作不认识
    { section: 'skills', path: 'y.md' }, // 缺动作
    { path: 'z.md', action: 'redacted' }, // 缺 section
    null,
    'string-entry',
  ];
  const lines = reportFileSectionRedactions(dirty, zhMsg);
  assert.deepEqual(lines, [REDACTED_LINE, EXCLUDED_LINE], '坏条目只丢自己，不能连累好条目，也不能编造动作');
});

test('#168 A4 excluded 缺原因码：用机器码占位 unknown，不伪造成具体原因', () => {
  const lines = reportFileSectionRedactions([{ section: 'skills', path: 'a.md', action: 'excluded' }], zhMsg);
  assert.deepEqual(
    lines,
    [zhMsg('sync.fileSectionSecretExcluded', { section: 'skills', path: 'a.md', reason: 'unknown' })],
    '缺原因码时如实说 unknown，不能挑一个像真的原因',
  );
});

/* ------------------------------------------------------- B 三处投影不抹字段 */

/** 整份导出 Manifest（`src/schema/types.ts` 的 Manifest；源机导出后交给同步通道的形状）。 */
function exportManifest(withRedactions: boolean): Manifest {
  return {
    schemaVersion: 1,
    exporter: { name: 'dsh-config-manager', version: '0.0.0-test' },
    source: { dshVersion: '1.2.3', platform: 'win32', arch: 'x64' },
    exportedAt: NOW,
    sections: { skills: true } as Record<SectionId, boolean>,
    security: { containsSecrets: false, encrypted: false, encryption: null },
    ...(withRedactions ? { fileSectionRedactions: REDACTIONS } : {}),
  };
}

test('#168 B1 manifestSummaryFrom：清单整块透传；源 manifest 没有该字段时投影也不写（= 未知）', () => {
  const summary = manifestSummaryFrom(exportManifest(true));
  assert.deepEqual(summary.fileSectionRedactions, REDACTIONS, '投影必须透传清单（此前这里是丢点之一）');

  const bare = manifestSummaryFrom(exportManifest(false));
  assert.equal(own(bare, 'fileSectionRedactions'), false, '源机没写 = 目标机读成未知，不许补空数组');
  assert.equal(fileSectionRedactionState(bare.fileSectionRedactions), 'unknown');
});

test('#168 B2 prepareApplyBundle：临时快照条件展开（有则带、无则不写）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  const base = {
    autoApply: [],
    baseIds: [] as SectionId[],
    pullAllowsWorkspaces: false,
    planEntries: [],
    remote: undefined,
    ancestor: undefined,
    adapter: undefined,
    ctx,
    snapshotId: 'bundle-168',
    createdAt: NOW,
    dshVersion: '1.2.3',
    platform: 'win32' as const,
    sourceHome: '',
  };
  const withList = await prepareApplyBundle({ ...base, fileSectionRedactions: REDACTIONS });
  assert.deepEqual(
    withList.tempSnapshot.manifest.fileSectionRedactions,
    REDACTIONS,
    '落地装配的临时快照必须带上源机清单',
  );

  const withoutList = await prepareApplyBundle(base);
  assert.equal(
    own(withoutList.tempSnapshot.manifest, 'fileSectionRedactions'),
    false,
    '没拿到清单时不许写字段（未知 ≠ 空清单）',
  );
});

/* --------------------------------------------------------- C 祖先副本不丢 */

async function readAncestorManifest(dir: string): Promise<Record<string, unknown>> {
  const parsed = JSON.parse(
    Buffer.from(await fs.readFile(path.join(dir, SNAPSHOT_MANIFEST_FILE))).toString('utf8'),
  ) as { manifest: Record<string, unknown> };
  return parsed.manifest;
}

const baselineSections = (): Partial<Record<SectionId, SectionData>> => ({
  skills: skillsSection([fileEntry('configs/plugin.json', '{"accessToken":"<REDACTED:REENTER>"}\n')]) as SectionData,
});

function baselineEnv(tmp: string, localSnapshotsDir: string) {
  return {
    fsx: createSnapshotFs(),
    stateDir: path.join(tmp, 'state'),
    localSnapshotsDir,
    dshVersion: '1.2.3',
    platform: 'win32' as const,
    transport: { type: 'memory', ref: 'test-168' },
    now: () => new Date(NOW),
    msg: zhMsg,
  };
}

test('#168 C1 recordBaseline：清单随本地祖先副本落盘；缺省不写；密文祖先副本拒写', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-168-baseline-'));
  try {
    // ① 带清单（目标机落地后写基线）→ 盘上必须有
    const withList = path.join(tmp, 'with-list');
    await recordBaseline({
      snapshotId: 'snap-with',
      sections: baselineSections(),
      nowIso: NOW,
      opts: { fileSectionRedactions: REDACTIONS },
      env: baselineEnv(tmp, withList),
    });
    assert.deepEqual(
      (await readAncestorManifest(path.join(withList, 'snap-with')))['fileSectionRedactions'],
      REDACTIONS,
      '祖先副本必须保住源机清单（此前是整份重建 manifest 把它抹掉）',
    );

    // ② 没传清单（旧快照 / 加密快照）→ 不许写字段
    const bare = path.join(tmp, 'bare');
    await recordBaseline({
      snapshotId: 'snap-bare',
      sections: baselineSections(),
      nowIso: NOW,
      env: baselineEnv(tmp, bare),
    });
    assert.equal(
      own(await readAncestorManifest(path.join(bare, 'snap-bare')), 'fileSectionRedactions'),
      false,
      '没拿到清单时祖先副本保持未知，不写空清单',
    );

    // ③ 密文祖先副本：即便调用方传了清单也拒写 —— manifest 是明文，列文件名本身等于泄露「哪些文件带凭据」
    const enc = path.join(tmp, 'enc');
    await recordBaseline({
      snapshotId: 'snap-enc',
      sections: baselineSections(),
      nowIso: NOW,
      opts: { ancestorPassword: 'pw-12345678', fileSectionRedactions: REDACTIONS },
      env: baselineEnv(tmp, enc),
    });
    assert.equal(
      own(await readAncestorManifest(path.join(enc, 'snap-enc')), 'fileSectionRedactions'),
      false,
      '密文祖先副本必须拒写清单（与 bundle-format-v1 契约同口径）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------- D land 出口 */

class MemTransport implements SyncTransport {
  readonly type = 'memory';
  snapshots = new Map<string, SyncSnapshot>();
  metas: SyncSnapshotMeta[] = [];
  async list(): Promise<SyncSnapshotMeta[]> {
    return [...this.metas].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }
  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    const meta = computeSnapshotMeta(snapshot);
    this.snapshots.set(snapshot.id, snapshot);
    this.metas.push(meta);
    return meta;
  }
  async download(id: string): Promise<SyncSnapshot> {
    const s = this.snapshots.get(id);
    if (s === undefined) throw new Error(`快照不存在: ${id}`);
    return s;
  }
  async delete(id: string): Promise<void> {
    this.snapshots.delete(id);
    this.metas = this.metas.filter((m) => m.id !== id);
  }
}

const NS = ['general', 'theme'];

function makeEngine(ctx: ReturnType<typeof makeContext>, transport: MemTransport, tmp: string): SyncEngine {
  const adapters = createAdapters({ namespaces: NS });
  const importer = new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() });
  return new SyncEngine({
    ctx,
    transport,
    stateDir: path.join(tmp, 'sync'),
    localSnapshotsDir: path.join(tmp, 'snapshots'),
    adapters,
    importer,
    now: () => new Date(NOW),
  });
}

/**
 * 远端快照（另一台机器推的）：settings 分区改动 + 可选的源机清单。
 * `redactions === undefined` 就是加密快照与旧快照在目标机眼里**完全一样**的形状：
 * manifest 里没有这个字段（加密侧为何不写见 `docs/contracts/bundle-format-v1.md`）。
 */
function remoteSnapshot(id: string, theme: string, manifest: ManifestSummary): SyncSnapshot {
  return {
    id,
    createdAt: NOW,
    manifest,
    sections: {
      settings: {
        version: 1,
        namespaces: { general: { value: { theme }, revision: 5, secrets: [] } },
      } as SectionData,
    },
  };
}

function remoteManifest(withRedactions: boolean, encrypted = false): ManifestSummary {
  return {
    schemaVersion: 1,
    dshVersion: '1.2.3',
    platform: 'win32',
    sectionIds: ['settings'],
    containsSecrets: false,
    transport: 'memory',
    ...(encrypted ? { encrypted: true } : {}),
    ...(withRedactions ? { fileSectionRedactions: REDACTIONS } : {}),
  };
}

/** 走真实链路：push 建基线 → 远端被另一台机器改 → merge → classify → applyMergePlan（真 Importer 写本机）。 */
async function landRemote(manifest: ManifestSummary): Promise<{
  warnings: string[];
  ok: boolean;
  ancestorManifest: Record<string, unknown> | undefined;
}> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-168-land-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    for (const n of NS) ctx.settings.registered.add(n);
    ctx.settings.ns.set('general', { value: { theme: 'dark' }, revision: 3, secrets: [] });
    const transport = new MemTransport();
    const engine = makeEngine(ctx, transport, tmp);

    await engine.push({ snapshotId: 'sync-base' });
    const remote = remoteSnapshot('sync-remote', 'light', manifest);
    transport.snapshots.set(remote.id, remote);
    transport.metas.push(computeSnapshotMeta(remote));

    const merge = await engine.merge();
    const apply = classifyMergePlan(merge, { firstSync: false });
    const report = await engine.applyMergePlan(apply);
    assert.equal(report.ok, true, '落地必须成功：' + JSON.stringify(report.warnings));

    // land 写的祖先副本目录名是本次合并快照的 id（`snapshotIdFn()` 生成），不是 push 那份 'sync-base'。
    // readdir 顺序不保证，所以按 id 选而不是取 dirs[0] —— 取错就会读到 push 的副本（那份本来就没有清单）。
    const dirs = (await fs.readdir(path.join(tmp, 'snapshots'))).filter((d) => d !== 'sync-base');
    assert.ok(dirs.length > 0, '落地必须写出祖先副本');
    const ancestor = await readSnapshotFromDir(path.join(tmp, 'snapshots', dirs[0]!)).then(
      (s) => s.manifest as unknown as Record<string, unknown>,
    );
    return { warnings: report.warnings, ok: report.ok, ancestorManifest: ancestor };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

test('#168 D1 明文快照下行：land 报告含「被脱敏」「未带出」各一行，祖先副本同时留存', async () => {
  const landed = await landRemote(remoteManifest(true));
  assert.equal(landed.ok, true);
  assert.ok(
    landed.warnings.includes(REDACTED_LINE),
    '落地报告必须有一行说明「源机该文件因携带凭据被脱敏」：' + JSON.stringify(landed.warnings),
  );
  assert.ok(
    landed.warnings.includes(EXCLUDED_LINE),
    '落地报告必须有一行说明「源机该文件未带出（含原因码）」：' + JSON.stringify(landed.warnings),
  );
  // 祖先副本（本机留下的下行快照）也要留着这份事实，供历史/三方合并解释
  assert.deepEqual(
    landed.ancestorManifest?.['fileSectionRedactions'],
    REDACTIONS,
    '落地写的祖先副本必须带清单：' + JSON.stringify(landed.ancestorManifest),
  );
});

test('#168 D2 清单缺失（旧快照形状）：不出行、不报错、不补写', async () => {
  const landed = await landRemote(remoteManifest(false));
  assert.equal(landed.ok, true, '没有清单不是错误，下行必须照常成功');
  const leaked = landed.warnings.filter((w) => w.includes('configs/plugin.json') || w.includes('secrets/oauth.json'));
  assert.deepEqual(leaked, [], '未知不出行：不许提清单里没有的路径，也不许把「未知」说成「没有」：' + JSON.stringify(landed.warnings));
  assert.equal(
    own(landed.ancestorManifest ?? {}, 'fileSectionRedactions'),
    false,
    '不知道就别写：祖先副本不许补一份空清单',
  );
});

test('#168 D3 加密快照下游：明文清单根本读不出来（无密码即拒），因此只可能落「未知」', async () => {
  // 加密快照的 manifest 里没有清单（生产端 `sync-engine.ts` 的 `!encrypted` 闸门；
  // 契约 `docs/contracts/bundle-format-v1.md:353` 也明令不写）。目标机在无密码时连载荷都读不出来，
  // 所以「猜源机脱敏了什么」在这里连数据源都不存在 —— 这才是「未知」该有的行为。
  await assert.rejects(
    () => landRemote(remoteManifest(false, true)),
    (err: unknown) =>
      err instanceof Error && err.message === zhMsg('sync.encryptedNeedsPassword', { id: 'sync-remote' }),
    '加密快照必须明确要求解密密码，不能静默降级成「没有脱敏」',
  );
});

/* ---------------------------------------------- E 布局层不再被误认为丢点 */

test('#168 E1 散文件布局整块透传：写盘/读回都不碰该字段（丢点不在 layout）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-168-layout-'));
  try {
    const snapshot: SyncSnapshot = {
      id: 'snap-layout',
      createdAt: NOW,
      manifest: remoteManifest(true),
      sections: { skills: skillsSection([fileEntry('a.md', '# a\n')]) as SectionData },
    };
    await writeSnapshotToDir(snapshot, dir);
    assert.deepEqual((await readAncestorManifest(dir))['fileSectionRedactions'], REDACTIONS);
    const back = (await readSnapshotFromDir(dir)).manifest as unknown as Record<string, unknown>;
    assert.deepEqual(back['fileSectionRedactions'], REDACTIONS, '读回侧字段必须还在');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
