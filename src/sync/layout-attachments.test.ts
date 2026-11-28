/**
 * A8（计划 2026-11-28-sync-attachments §6）：attachments 走内容寻址外置 + 读回**逐文件**校验。
 *
 * 判据（D3）：
 *  - `BLOB_SECTIONS` 含 `attachments`（非加密快照外置；加密快照由各通道 externalize 的加密短路挡住）；
 *  - 3 个对象往返后逐文件 `contentHash` 与原始相同，且 hash 自证 sha256；
 *  - 读回侧逐文件比对失败 ⇒ 新错误码 `sync.layoutAttachmentHashMismatch`，**不能**退化成
 *    section 级的 `sync.layoutFileSectionHashMismatch`（审计 RT-25：新码必须是活代码）；
 *  - 外置引用在但没给 blob 仓 ⇒ 既有 `sync.layoutBlobRefsNoSink`（新守卫不得遮蔽老错误）；
 *  - 读回不传 `sections` 时 `sections.attachments` 仍存在（读回按 manifest 声明，不看调用方的白名单）；
 *  - 删掉 1 个 blob ⇒ 硬失败（绝不降级成空分区）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BLOB_SECTIONS } from './blob-store.ts';
import type { BlobSink } from './blob-store.ts';
import { SNAPSHOT_MANIFEST_FILE, blobRefsFile, readSnapshotFromDir, writeSnapshotToDir } from './layout.ts';
import { createSnapshotFs } from './fs.ts';
import { hashSection } from './sync-state.ts';
import { engineMsg, setEngineLocale } from '../core/engine-locale.ts';
import { sha256Hex } from '../utils/hashing.ts';
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';
import type { SyncSnapshot } from './transport.ts';

type PlainSnapshot = SyncSnapshot & { sections: Record<string, SectionData> };

/** 内存 blob 仓（键 = 内容哈希；put 幂等）。 */
class MemBlobSink implements BlobSink {
  readonly blobs = new Map<string, Uint8Array>();
  async put(hash: string, bytes: Uint8Array): Promise<void> {
    if (!this.blobs.has(hash)) this.blobs.set(hash, new Uint8Array(bytes));
  }
  async get(hash: string): Promise<Uint8Array | null> {
    const v = this.blobs.get(hash);
    return v === undefined ? null : new Uint8Array(v);
  }
  async delete(hash: string): Promise<void> { this.blobs.delete(hash); }
  async list(): Promise<{ hash: string; mtimeMs: number }[]> {
    return [...this.blobs.keys()].map((hash) => ({ hash, mtimeMs: 0 }));
  }
}

const bytesOf = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'));

/** 附件对象的真实相对路径形态：`v1/file-objects/<sha256>`（附件适配器两种形态之一）。 */
const objectPath = (data: Uint8Array): string => `v1/file-objects/${sha256Hex(data)}`;

/** 3 个附件对象的字节（路径由内容哈希派生，与附件适配器同口径）。 */
const THREE: string[] = ['image-bytes-1', 'pdf-bytes-2', 'audio-bytes-3'];

function attachmentsSection(bodies: string[] = THREE): FilesSection {
  return {
    version: 1,
    files: bodies.map((body) => {
      const data = bytesOf(body);
      return { relativePath: objectPath(data), data, contentHash: sha256Hex(data) };
    }),
  };
}

function attachmentsSnapshot(): PlainSnapshot {
  return {
    id: 'snap-att-001',
    createdAt: '2026-11-28T12:00:00.000Z',
    manifest: {
      schemaVersion: 1,
      dshVersion: '1.2.3',
      platform: 'win32',
      sectionIds: ['attachments'] satisfies SectionId[],
      containsSecrets: false,
    },
    sections: { attachments: attachmentsSection() },
  };
}

async function tmpDir(tag: string): Promise<string> {
  return await fs.mkdtemp(path.join(os.tmpdir(), `dsh-sync-${tag}-`));
}

type RawManifest = { sectionHashes: Record<string, string> };

async function readRawManifest(dir: string): Promise<RawManifest> {
  return JSON.parse(await fs.readFile(path.join(dir, SNAPSHOT_MANIFEST_FILE), 'utf8')) as RawManifest;
}

/** 外置引用文件的形状（只取本组用例关心的字段）。 */
type RawRefs = { version: 1; blobRefs: { relativePath: string; blobHash: string; sizeBytes: number }[] };

async function readRefs(dir: string): Promise<RawRefs> {
  return JSON.parse(await fs.readFile(path.join(dir, blobRefsFile('attachments')), 'utf8')) as RawRefs;
}

test('A8：BLOB_SECTIONS 含 attachments（且既有 sessions 外置未被顶掉）', () => {
  assert.ok(BLOB_SECTIONS.includes('attachments'), 'attachments 必须走内容寻址外置');
  assert.ok(BLOB_SECTIONS.includes('sessions'), 'sessions 的外置收益不得被这条改动取消');
});

test('A8：3 文件外置往返，逐文件 contentHash 相同；目录只留引用；读回不传 sections 仍在', async () => {
  const tmp = await tmpDir('layout-att-roundtrip');
  try {
    const fsx = createSnapshotFs();
    const sink = new MemBlobSink();
    const snap = attachmentsSnapshot();
    await writeSnapshotToDir(snap, tmp, fsx, { blobs: sink, sections: BLOB_SECTIONS });

    assert.equal(await fsx.exists(path.join(tmp, blobRefsFile('attachments'))), true, '必须写 attachments.blobs.json');
    assert.equal(await fsx.exists(path.join(tmp, 'attachments')), false, '外置分区不建附件目录（字节只在 blob 仓）');
    assert.equal(sink.blobs.size, 3, '3 个对象进 blob 仓');
    const refs = await readRefs(tmp);
    assert.equal(refs.blobRefs.length, 3);
    for (const ref of refs.blobRefs) {
      assert.equal(ref.blobHash, ref.relativePath.slice('v1/file-objects/'.length), '引用哈希 = 路径内嵌的内容哈希');
    }

    // 故意不传 sections：读回只按 manifest 声明（调用方白名单不参与读回）
    const back = await readSnapshotFromDir(tmp, fsx, { blobs: sink });
    const got = (back.sections as Record<string, SectionData>)['attachments'] as FilesSection | undefined;
    assert.notEqual(got, undefined, '读回不传 sections 时 sections.attachments 仍必须存在');
    assert.equal(got!.files.length, 3);

    const orig = (snap.sections as Record<string, SectionData>)['attachments'] as FilesSection;
    for (const file of orig.files) {
      const round = got!.files.find((f) => f.relativePath === file.relativePath);
      assert.notEqual(round, undefined, `逐文件都在：${file.relativePath}`);
      assert.equal(round!.contentHash, file.contentHash, '逐文件 contentHash 必须与原始相同');
      assert.equal(round!.contentHash, sha256Hex(round!.data), 'contentHash 必须自证 sha256');
      assert.deepEqual(Buffer.from(round!.data), Buffer.from(file.data), '字节必须逐字往返');
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A8：改写 sectionHashes 到篡改后内容，再篡改 1 个 blob 字节 ⇒ 逐文件校验报 sync.layoutAttachmentHashMismatch', async () => {
  const tmp = await tmpDir('layout-att-hashmismatch');
  try {
    const fsx = createSnapshotFs();
    const sink = new MemBlobSink();
    await writeSnapshotToDir(attachmentsSnapshot(), tmp, fsx, { blobs: sink, sections: BLOB_SECTIONS });
    const refs = await readRefs(tmp);
    const target = refs.blobRefs[1]!;

    // 远端 blob 被改掉 1 个字节（长度不变 ⇒ 只有 sha256 能发现）
    const tampered = new Uint8Array(sink.blobs.get(target.blobHash)!);
    tampered[0] = tampered[0]! ^ 0xff;
    sink.blobs.set(target.blobHash, tampered);

    // RT-25：把 manifest 的 sectionHashes 改成**篡改后内容**的哈希 —— section 级
    // assertSectionHash 这时会通过，能报错的只剩逐文件校验（否则无法证明新码不是死代码）。
    const tamperedSection: FilesSection = {
      version: 1,
      files: refs.blobRefs.map((ref) => ({
        relativePath: ref.relativePath,
        data: new Uint8Array(sink.blobs.get(ref.blobHash)!),
        contentHash: ref.blobHash,
      })),
    };
    const raw = await readRawManifest(tmp);
    raw.sectionHashes['attachments'] = hashSection(tamperedSection);
    await fs.writeFile(path.join(tmp, SNAPSHOT_MANIFEST_FILE), JSON.stringify(raw, null, 2), 'utf8');

    setEngineLocale('zh');
    const expected = engineMsg('sync.layoutAttachmentHashMismatch', {
      section: 'attachments',
      path: target.relativePath,
      hash: target.blobHash,
      actual: sha256Hex(tampered),
      size: String(tampered.byteLength),
    });
    let seen = '';
    await assert.rejects(
      () => readSnapshotFromDir(tmp, createSnapshotFs(), { blobs: sink }),
      (err: unknown) => {
        seen = (err as Error).message;
        return true;
      },
    );
    assert.equal(seen, expected, '错误必须是分区专属的逐文件错误码（字面量 + 四个参数都落位）');
    assert.notEqual(
      seen,
      engineMsg('sync.layoutFileSectionHashMismatch', { prefix: 'attachments/', section: 'attachments' }),
      '负向控制：不得退化成 section 级错误（sectionHashes 已按篡改后内容重算 ⇒ 它必然通过）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A8：外置引用在但没有 blob 仓 ⇒ 仍是 sync.layoutBlobRefsNoSink（新守卫不遮蔽老错误）', async () => {
  const tmp = await tmpDir('layout-att-nosink');
  try {
    const fsx = createSnapshotFs();
    const sink = new MemBlobSink();
    await writeSnapshotToDir(attachmentsSnapshot(), tmp, fsx, { blobs: sink, sections: BLOB_SECTIONS });
    setEngineLocale('zh');
    await assert.rejects(
      () => readSnapshotFromDir(tmp, fsx),
      /快照的 attachments 分区是内容寻址外置形态，但当前通道未提供 blob 仓/,
      '没给 sink ⇒ 硬失败（绝不降级为空分区）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A8：删掉 1 个 blob ⇒ 读回硬失败（不会静默丢掉那个附件）', async () => {
  const tmp = await tmpDir('layout-att-blobmissing');
  try {
    const fsx = createSnapshotFs();
    const sink = new MemBlobSink();
    await writeSnapshotToDir(attachmentsSnapshot(), tmp, fsx, { blobs: sink, sections: BLOB_SECTIONS });
    const refs = await readRefs(tmp);
    sink.blobs.delete(refs.blobRefs[0]!.blobHash);
    setEngineLocale('zh');
    await assert.rejects(
      () => readSnapshotFromDir(tmp, fsx, { blobs: sink }),
      /blob 缺失/,
      '缺 1 个对象 ⇒ 硬失败（读成 2 个文件等于静默丢数据）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A8：三个错误码在 layout.ts 源码里都是活字面量（且 zh/en 目录都有）', async () => {
  const here = import.meta.dirname ?? path.dirname(fileURLToPath(import.meta.url));
  const src = await fs.readFile(path.join(here, 'layout.ts'), 'utf8');
  for (const code of ['sync.layoutAttachmentHashMismatch', 'sync.layoutAttachmentHashMismatchInline', 'sync.layoutBlobRefsNoSink']) {
    assert.match(src, new RegExp(`engineMsg\\('${code.replace(/\./g, '\\.')}'`), `${code} 必须是 layout.ts 里真实抛出的字面量`);
  }
  const params = { section: 'attachments', path: 'v1/file-objects/aa', hash: 'aa', actual: 'bb', size: '3' };
  setEngineLocale('zh');
  const zh = engineMsg('sync.layoutAttachmentHashMismatch', params);
  assert.match(zh, /逐文件 contentHash 校验不符/, 'zh 文案必须说明是逐文件校验');
  assert.equal(zh.includes('{'), false, 'zh 占位符必须全部落位');
  // ADV-11：内联那条是独立增量，zh 必须讲「路径里的 sha256」（它没有 blob 仓可提）
  const inlineZh = engineMsg('sync.layoutAttachmentHashMismatchInline', params);
  assert.match(inlineZh, /路径内声明的 sha256/, '内联 zh 文案必须把判据说清（路径内声明的 sha256 与字节不符）');
  assert.equal(inlineZh.includes('{'), false, '内联 zh 占位符必须全部落位');
  setEngineLocale('en');
  const en = engineMsg('sync.layoutAttachmentHashMismatch', params);
  assert.equal(/[\u4E00-\u9FFF]/u.test(en), false, 'en 不得含 CJK');
  assert.equal(en.includes('{'), false, 'en 占位符必须全部落位');
  const inlineEn = engineMsg('sync.layoutAttachmentHashMismatchInline', params);
  assert.equal(/[\u4E00-\u9FFF]/u.test(inlineEn), false, '内联 en 不得含 CJK');
  assert.equal(inlineEn.includes('{'), false, '内联 en 占位符必须全部落位');
  setEngineLocale('zh');
});

test('A8（ADV-4）：内联读回（无 .blobs.json）等长篡改 1 个对象 ⇒ 逐文件校验硬失败', async () => {
  const dir = await tmpDir('layout-att-inline-tamper');
  try {
    const fsx = createSnapshotFs();
    // 不传 blobs ⇒ 内联写文件；祖先副本与引擎的本地散文件副本走的正是这条（远端三通道恒外置）
    await writeSnapshotToDir(attachmentsSnapshot(), dir, fsx);
    assert.equal(
      await fsx.exists(path.join(dir, blobRefsFile('attachments'))),
      false,
      '内联形态不该出现引用文件（否则测的是外置那条路）',
    );

    const orig = bytesOf('image-bytes-1');
    const tampered = bytesOf('image-bytes-X'); // 与 orig 等长
    assert.equal(tampered.length, orig.length, '必须等长：长度一变分区哈希也会变，逐文件判定就被掩盖了');
    await fs.writeFile(path.join(dir, 'attachments', objectPath(orig)), tampered);

    await assert.rejects(
      () => readSnapshotFromDir(dir, fsx),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(
          err.message,
          engineMsg('sync.layoutAttachmentHashMismatchInline', {
            section: 'attachments',
            path: objectPath(orig),
            hash: sha256Hex(orig),
            actual: sha256Hex(tampered),
            size: String(tampered.length),
          }),
          '内联读回必须逐文件定位（路径内嵌的 sha 就是这个对象的身份），且走内联专属文案',
        );
        return true;
      },
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('A8（ADV-11）：内联与外置各用一条文案 —— 内联口径不得出现 blob/外置仓字样', () => {
  const params = {
    section: 'attachments',
    path: objectPath(bytesOf('image-bytes-1')),
    hash: sha256Hex(bytesOf('image-bytes-1')),
    actual: sha256Hex(bytesOf('image-bytes-X')),
    size: '13',
  };
  const external = engineMsg('sync.layoutAttachmentHashMismatch', params);
  const inline = engineMsg('sync.layoutAttachmentHashMismatchInline', params);

  // 两条码都真在目录里（缺键时 engineMsg 回退成键名，这条会先红）
  assert.notEqual(external, 'sync.layoutAttachmentHashMismatch');
  assert.notEqual(inline, 'sync.layoutAttachmentHashMismatchInline');
  assert.notEqual(inline, external, '内联不得复用外置文案：内联快照里根本没有外置仓可谈');

  // 逐条可证：外置那条讲「外置 blob / 引用」，内联这条不许提这两个概念
  assert.match(external, /blob|外置/);
  assert.doesNotMatch(inline, /blob|外置|Blob|external/i);
  assert.match(inline, /sha256/);
  // 占位符全部落位（不留 {xxx}）
  assert.doesNotMatch(inline, /\{[a-z]+\}/);
  assert.match(inline, new RegExp(params.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('A8（ADV-5）：.blobs.json 里 relativePath 穿越 ⇒ 读回 fail-closed（专用码，不落到损坏码）', async () => {
  const dir = await tmpDir('layout-att-ref-traversal');
  try {
    const fsx = createSnapshotFs();
    const sink = new MemBlobSink();
    await writeSnapshotToDir(attachmentsSnapshot(), dir, fsx, { blobs: sink, sections: BLOB_SECTIONS });
    const refs = await readRefs(dir);
    const victim = refs.blobRefs[0]!;
    // 只改路径、不动 blobHash/sizeBytes ⇒ 引用与字节仍然自洽（哈希自证会通过），
    // 唯一能拦下它的就是路径检查；这正是不做路径校验时字典外写到 baseDir 之外的形态。
    const poisoned: RawRefs = {
      version: 1,
      blobRefs: [{ ...victim, relativePath: '../etc/passwd' }, ...refs.blobRefs.slice(1)],
    };
    await fs.writeFile(path.join(dir, blobRefsFile('attachments')), JSON.stringify(poisoned, null, 2));

    await assert.rejects(
      () => readSnapshotFromDir(dir, fsx, { blobs: sink }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(
          err.message,
          engineMsg('sync.blobRefPathUnsafe', { path: '../etc/passwd', hash: victim.blobHash }),
          '穿越路径必须报专用码（说成 blob 损坏会把排查方向带偏）',
        );
        return true;
      },
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('A8（AUD-S2）：写侧 contentHash 与字节不符 ⇒ 写入即硬失败，零 blob 零引用文件', async () => {
  const dir = await tmpDir('layout-att-write-hash');
  try {
    const fsx = createSnapshotFs();
    const sink = new MemBlobSink();
    const data = bytesOf('real-bytes');
    const declared = 'deadbeef'.repeat(8);
    const snap: PlainSnapshot = {
      ...attachmentsSnapshot(),
      sections: {
        attachments: {
          version: 1,
          files: [{ relativePath: objectPath(data), data, contentHash: declared }],
        },
      },
    };
    await assert.rejects(
      () => writeSnapshotToDir(snap, dir, fsx, { blobs: sink, sections: BLOB_SECTIONS }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        // 逐字比对：错误必须是新码，且带齐 path/hash/actual 三个要素
        assert.equal(
          err.message,
          engineMsg('sync.blobContentHashMismatch', {
            path: objectPath(data),
            hash: declared,
            actual: sha256Hex(data),
          }),
          'contentHash 与字节不符必须在写入前失败（错键会让读回必然自证失败）',
        );
        return true;
      },
    );
    assert.equal(sink.blobs.size, 0, '校验在 put 之前 ⇒ 畸形容器里一个 blob 都不该有');
    assert.equal(await fsx.exists(path.join(dir, blobRefsFile('attachments'))), false, '零引用文件：失败不得留半份外置描述');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
