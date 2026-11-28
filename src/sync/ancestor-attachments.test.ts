/**
 * A12（计划 2026-11-28-sync-attachments §6，D6 祖先剥离）：attachment 是内容寻址伴随分区，
 * **没有祖先语义**（merge.ts 的 ⓠ 段固定传 `ancestor=undefined`）。因此写祖先副本时必须剥掉它：
 *
 * - 祖先目录里既不能有 `attachments/**` 散文件，也不能有 `attachments.blobs.json`；
 * - `manifest.sectionIds` 不含 attachments（否则读回那份目录会多出一个「看起来有祖先」的分区，
 *   而它恰好是最大的一个：几 GB 附件在本地再复制一份）；
 * - 但 `sync-state.sections.attachments.hash` **必须仍然写**（基线 hash 是本机改动的判据，
 *   被剥掉就会 classifyResidue 判 unlanded、hasLocalChanges 恒 true）；
 * - 唯一取值点 = `baseline-record.recordBaseline` ⇒ 调用方**显式传含附件的 `ancestorSections`**
 *   （`partial-conflict-push.buildConflictIsolatedSnapshot` 就会这么传）也必须被剥掉。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { recordBaseline } from './baseline-record.ts';
import type { RecordBaselineEnv } from './baseline-record.ts';
import { ENCRYPTED_ANCESTOR_FILE, loadAncestor } from './ancestor.ts';
import { buildConflictIsolatedSnapshot } from './partial-conflict-push.ts';
import { hashSection, loadSyncState } from './sync-state.ts';
import { createSnapshotFs } from './fs.ts';
import { decryptSectionsPayload } from './snapshot-crypto.ts';
import type { EncryptedSections } from './transport.ts';
import type { SyncSnapshot } from './transport.ts';
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';
import { zhMsg } from '../core/messages.ts';
import { sha256Hex } from '../utils/hashing.ts';

const NOW = '2026-11-28T10:00:00.000Z';

const bytesOf = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'));

/** 附件对象载荷（相对路径形态与附件适配器一致：内容哈希内嵌）。 */
function attachmentsPayload(bodies: string[]): FilesSection {
  return {
    version: 1,
    files: bodies.map((body) => {
      const data = bytesOf(body);
      return { relativePath: `v1/file-objects/${sha256Hex(data)}`, data, contentHash: sha256Hex(data) };
    }),
  };
}

function sessionsPayload(ids: string[]): FilesSection {
  return {
    version: 1,
    files: ids.map((id) => {
      const data = bytesOf(`log-of-${id}`);
      return { relativePath: `sessions/${id}/session.jsonl.zstd`, data, contentHash: sha256Hex(data) };
    }),
  };
}

const settingsPayload = (): SectionData =>
  ({ version: 1, namespaces: { general: { value: { theme: 'dark' }, revision: 1, secrets: [] } } }) as SectionData;

function envFor(stateDir: string, localSnapshotsDir: string): RecordBaselineEnv {
  return {
    fsx: createSnapshotFs(),
    stateDir,
    localSnapshotsDir,
    dshVersion: '0.0.0-test',
    platform: 'linux',
    transport: { type: 'webdav', ref: 'test' },
    now: () => new Date(NOW),
    msg: zhMsg,
  };
}

/** 递归列出目录下的相对路径（POSIX 分隔），用于证明祖先目录里没有 attachments 任何痕迹。 */
async function listRel(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(abs: string, rel: string): Promise<void> {
    for (const entry of await fs.readdir(abs, { withFileTypes: true })) {
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) await walk(path.join(abs, entry.name), childRel);
      else out.push(childRel);
    }
  }
  await walk(root, '');
  return out.sort();
}

async function readManifest(snapshotDir: string): Promise<{ manifest: { sectionIds: SectionId[]; encrypted?: boolean } }> {
  return JSON.parse(await fs.readFile(path.join(snapshotDir, 'manifest.json'), 'utf8')) as {
    manifest: { sectionIds: SectionId[]; encrypted?: boolean };
  };
}

test('A12：写祖先副本剥掉 attachments —— 目录里既无散文件也无 blobs.json，sectionIds 不含它', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ancestor-att-'));
  const snapshotsDir = path.join(tmp, 'snapshots');
  try {
    const attachments = attachmentsPayload(['att-bytes-1', 'att-bytes-2', 'att-bytes-3']);
    const sessions = sessionsPayload(['session-a']);
    await recordBaseline({
      snapshotId: 'snap-plain-1',
      sections: { settings: settingsPayload(), sessions, attachments },
      nowIso: NOW,
      opts: { writeAncestor: true },
      env: envFor(tmp, snapshotsDir),
    });

    const dir = path.join(snapshotsDir, 'snap-plain-1');
    const files = await listRel(dir);
    assert.deepEqual(
      files.filter((f) => f.startsWith('attachments/')),
      [],
      '祖先目录里不得出现 attachments/** 散文件（那是把最大分区在本地复制一份）',
    );
    assert.ok(!files.includes('attachments.blobs.json'), '祖先副本永不做内容寻址外置 ⇒ 也不得有 blobs.json');
    assert.ok(files.includes('manifest.json'));

    const { manifest } = await readManifest(dir);
    assert.ok(!manifest.sectionIds.includes('attachments'), 'manifest.sectionIds 必须不含 attachments');
    assert.deepEqual(manifest.sectionIds.sort(), ['sessions', 'settings'], '只剥 attachments，别的分区照写');
    assert.equal(manifest.encrypted, undefined, '明文分支不得带 encrypted 标记');

    // 祖先目录本身仍可正常读回（剥离没有破坏读路径），且读回来确实没有 attachments
    const loaded = await loadAncestor(snapshotsDir, 'snap-plain-1');
    const loadedSections = loaded.sections as Partial<Record<SectionId, SectionData>>;
    assert.equal(loadedSections.attachments, undefined);
    assert.equal(hashSection(loadedSections.sessions as SectionData), hashSection(sessions as SectionData));

    // 但基线 hash 必须照常落盘（本机改动判据 / classifyResidue 都靠它）
    const state = await loadSyncState(tmp);
    assert.notEqual(state.sections.attachments, undefined, 'sync-state 必须有 attachments 基线');
    assert.equal(state.sections.attachments!.hash, hashSection(attachments as SectionData));
    assert.equal(state.sections.sessions!.hash, hashSection(sessions as SectionData));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A12：加密祖先分支同样剥离 —— 单密文载荷解出来也没有 attachments', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ancestor-att-enc-'));
  const snapshotsDir = path.join(tmp, 'snapshots');
  const password = 'pw-ancestor-attachments';
  try {
    const attachments = attachmentsPayload(['encrypted-bytes-1']);
    await recordBaseline({
      snapshotId: 'snap-enc-1',
      sections: { settings: settingsPayload(), attachments },
      nowIso: NOW,
      opts: { writeAncestor: true, ancestorPassword: password },
      env: envFor(tmp, snapshotsDir),
    });

    const dir = path.join(snapshotsDir, 'snap-enc-1');
    const files = await listRel(dir);
    assert.deepEqual(files, ['manifest.json', ENCRYPTED_ANCESTOR_FILE].sort(), '加密祖先只有 manifest + 单密文载荷');

    const { manifest } = await readManifest(dir);
    assert.equal(manifest.encrypted, true);
    assert.ok(!manifest.sectionIds.includes('attachments'), '加密分支的 sectionIds 也不得含 attachments');

    const raw = JSON.parse(await fs.readFile(path.join(dir, ENCRYPTED_ANCESTOR_FILE), 'utf8')) as EncryptedSections;
    const plain = await decryptSectionsPayload(raw.encrypted, password);
    assert.equal(plain.attachments, undefined, '密文载荷里不得含 attachments（剥在加密之前）');
    assert.notEqual(plain.settings, undefined);

    const state = await loadSyncState(tmp);
    assert.equal(state.sections.attachments!.hash, hashSection(attachments as SectionData), '加密不影响基线 hash');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A12：调用方显式传含附件的 ancestorSections（partial-conflict-push 的实际形态）也被剥离', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ancestor-att-inject-'));
  const snapshotsDir = path.join(tmp, 'snapshots');
  try {
    const attachmentsOld = attachmentsPayload(['held-remote-attachment']);
    const sessions = sessionsPayload(['session-b']);

    // 造出 partial-conflict-push 的真实输出：祖先里带着「被扣下分区」的远端旧内容
    const stateBefore = await loadSyncState(tmp);
    const remoteSnap: SyncSnapshot & { sections: Record<string, SectionData> } = {
      id: 'remote-1',
      createdAt: NOW,
      manifest: {
        schemaVersion: 1,
        dshVersion: '0.0.0-test',
        platform: 'linux',
        sectionIds: ['mcp', 'attachments'] as SectionId[],
        containsSecrets: false,
      },
      sections: {
        mcp: { version: 1, servers: {} } as unknown as SectionData,
        attachments: attachmentsPayload(['remote-attachment']),
      },
    };
    const prevAncestor: SyncSnapshot & { sections: Record<string, SectionData> } = {
      id: 'ancestor-0',
      createdAt: NOW,
      manifest: remoteSnap.manifest,
      sections: { attachments: attachmentsOld },
    };
    const plan = buildConflictIsolatedSnapshot({
      held: ['mcp'] as SectionId[],
      plainSections: { sessions },
      stateBefore: { ...stateBefore, sections: { sessions: { hash: 'stale-hash', updatedAt: NOW } } },
      remoteSnap,
      prevAncestor,
    });
    assert.equal(plan.ok, true, '夹具必须真的产出 ancestorSections');
    assert.notEqual(plan.ok === true ? plan.ancestorSections.attachments : undefined, undefined, '夹具前提：ancestorSections 含 attachments');

    await recordBaseline({
      snapshotId: 'snap-injected',
      sections: { sessions },
      nowIso: NOW,
      opts: { writeAncestor: true, ancestorSections: plan.ok === true ? plan.ancestorSections : {} },
      env: envFor(tmp, snapshotsDir),
    });

    const dir = path.join(snapshotsDir, 'snap-injected');
    const files = await listRel(dir);
    assert.deepEqual(files.filter((f) => f.startsWith('attachments/')), []);
    assert.ok(!files.includes('attachments.blobs.json'));
    const { manifest } = await readManifest(dir);
    assert.deepEqual(manifest.sectionIds, ['sessions'], '注入路径也必须只写剥离后的分区表');

    const state = await loadSyncState(tmp);
    assert.equal(state.sections.attachments, undefined, '注入路径的基线只按未剥离的 sections 写 ⇒ 这里本就没有 attachments');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A12：祖先目录不含 attachments 后，下一轮 merge 读到的祖先里也没有它（读回不补默认值）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ancestor-att-roundtrip-'));
  const snapshotsDir = path.join(tmp, 'snapshots');
  try {
    const attachments = attachmentsPayload(['only-attachment']);
    await recordBaseline({
      snapshotId: 'snap-rt',
      sections: { attachments, sessions: sessionsPayload(['s']) },
      nowIso: NOW,
      opts: { writeAncestor: true },
      env: envFor(tmp, snapshotsDir),
    });
    const loaded = await loadAncestor(snapshotsDir, 'snap-rt');
    assert.ok(!Object.keys(loaded.sections).includes('attachments'));
    assert.equal(loaded.manifest.sectionIds.includes('attachments' as SectionId), false);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
