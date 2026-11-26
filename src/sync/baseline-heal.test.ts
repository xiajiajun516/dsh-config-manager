/**
 * R-1（同族）：`adoptOwnRemoteHead` 的写盘必须**定向**（链内重读 + 只覆盖自己那四个键）。
 *
 * 原缺陷：整份 load→save 盲写。它与并发的待裁决/未落地记账交错时，后落的那笔把前一笔整份盖掉
 * （待裁决丢失 = 冲突分区下一轮直接上行）。修法：`updateSyncStateKeys`。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { adoptOwnRemoteHead } from './baseline-heal.ts';
import { recordPendingMerge } from './pending-merge.ts';
import { loadSyncState, saveSyncState } from './sync-state.ts';
import { createSnapshotFs, joinFs } from './fs.ts';
import type { SnapshotFs } from './fs.ts';
import type { SyncSnapshotMeta } from './transport.ts';
import type { SectionId } from '../schema/types.ts';
import { zhMsg } from '../core/messages.ts';

const NOW = '2026-11-25T02:00:00.000Z';
const SELF = 'dev-self';

function metaOf(id: string, sections: Partial<Record<SectionId, string>>, deviceId = SELF): SyncSnapshotMeta {
  return {
    id,
    createdAt: NOW,
    sections,
    manifest: {
      schemaVersion: 3,
      dshVersion: '0.0.0-test',
      platform: 'linux',
      sectionIds: Object.keys(sections) as SectionId[],
      containsSecrets: false,
      deviceId,
    },
  };
}

/** 只拦「第一次 sync-state.json 写入」的闸门 fs。 */
function gatedStateFs(gate: Promise<void>, onReach: () => void): SnapshotFs {
  const real = createSnapshotFs();
  let armed = true;
  return {
    ...real,
    async writeFile(p, data) {
      if (armed && /sync-state\.json$/.test(p)) {
        armed = false;
        onReach();
        await gate;
      }
      await real.writeFile(p, data);
    },
  };
}

test('baseline-heal-writes-are-targeted: 与记 pendingMerge 交错，收养结果与待裁决都在', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-heal-targeted-'));
  try {
    // 盘面：本机身份已存在（否则 resolveDeviceIdentity 会自己写一次 deviceId，与本例无关）
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...seeded,
      deviceId: SELF,
      deviceName: 'self-host',
      ancestorId: 'anc-old',
      lastSnapshotId: 'snap-old',
      lastSyncAt: '2026-11-24T00:00:00.000Z',
      sections: { plugins: { hash: 'hash-plugins', updatedAt: '2026-11-24T00:00:00.000Z' } },
    });

    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reachedGate: () => void = () => {};
    const reached = new Promise<void>((resolve) => {
      reachedGate = resolve;
    });
    const deps = { stateDir: tmp, fsx: gatedStateFs(gate, reachedGate), msg: zhMsg };
    const warnings: string[] = [];

    // 链 A：收养「本机自己推上去、基线没跟上」的远端头
    const healing = adoptOwnRemoteHead({
      stateDir: tmp,
      fsx: deps.fsx,
      metas: [metaOf('snap-remote', { mcp: 'hash-mcp' })],
      remoteId: 'snap-remote',
      base: 'snap-old',
      transport: { type: 'webdav', ref: 'heal' },
      hostname: 'self-host',
      msg: zhMsg,
      warnings,
    });
    await reached;

    // 链 B：并发的冲突记账。固定实现里排在 A 之后；盲写实现里先落盘，再被 A 的旧快照整份盖掉。
    const earning = recordPendingMerge(deps, 'snap-r1', ['sessions'] as SectionId[], NOW);
    const deadline = Date.now() + 200;
    while (Date.now() < deadline) {
      if ((await loadSyncState(tmp)).pendingMerge !== undefined) break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    release();
    const [adopted, pending] = await Promise.all([healing, earning]);

    assert.equal(adopted, 'snap-remote', '判据成立 ⇒ 收养成功');
    assert.equal(warnings.length, 1, '收养必须有且只有一条说明（没有本地副本 → NoAncestor 变体）');
    // recordPendingMerge 是纯状态写，与收养的返回值无关；这里只确认它写成功
    assert.deepEqual(pending?.sections, ['sessions']);

    const after = await loadSyncState(tmp);
    assert.equal(after.lastSnapshotId, 'snap-remote', 'A 的远端指针必须落盘');
    assert.equal(after.sections['mcp']?.hash, 'hash-mcp', 'A 收养的分区基线必须在');
    assert.equal(after.sections['plugins']?.hash, 'hash-plugins', 'A 没观测到的分区基线必须原样留下');
    assert.equal(after.lastRemoteSections?.['mcp'], 'hash-mcp', '远端观测取自被收养快照自身');
    assert.equal(after.transport?.ref, 'heal', '通道身份跟随本次通道');
    assert.equal(after.ancestorId, 'anc-old', '本机没有该副本 ⇒ 祖先目录名保持原值（不许写成不存在的目录）');
    assert.deepEqual(after.pendingMerge?.sections, ['sessions'], 'B 的待裁决不许被收养整份覆盖（盲写会丢）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('baseline-heal-clears-remote-observation-on-encrypted-head: 空观测删键、真有副本才指祖先', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-heal-encrypted-'));
  try {
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...seeded,
      deviceId: SELF,
      lastSnapshotId: 'snap-old',
      lastRemoteSections: { plugins: 'hash-plugins' },
      ancestorId: 'anc-old',
      sections: { plugins: { hash: 'hash-plugins', updatedAt: '2026-11-24T00:00:00.000Z' } },
    });
    // 本机确实持有该快照的祖先副本目录 ⇒ ancestorId 必须指过去
    const localSnapshotsDir = joinFs(tmp, 'snapshots');
    await fs.mkdir(joinFs(localSnapshotsDir, 'snap-remote'), { recursive: true });

    const warnings: string[] = [];
    const adopted = await adoptOwnRemoteHead({
      stateDir: tmp,
      fsx: createSnapshotFs(),
      localSnapshotsDir,
      // 加密快照 ⇒ sections 为空对象：远端观测必须删键（判定回落 id 比较）
      metas: [metaOf('snap-remote', {})],
      remoteId: 'snap-remote',
      base: 'snap-old',
      transport: { type: 'git', ref: 'origin' },
      hostname: 'self-host',
      msg: zhMsg,
      warnings,
    });

    assert.equal(adopted, 'snap-remote');
    const after = await loadSyncState(tmp);
    assert.equal(after.lastSnapshotId, 'snap-remote');
    assert.equal(after.lastRemoteSections, undefined, '空观测必须删键，绝不沿用上一份观测冒充现状');
    assert.equal(after.ancestorId, 'snap-remote', '本机真有该副本 ⇒ 祖先指向它');
    assert.equal(after.sections['plugins']?.hash, 'hash-plugins', '空 sections 不得抹掉既有基线表');
    assert.equal(after.transport?.type, 'git');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
