/**
 * R-1（同族）：`recordBaseline` 的基线 hash 表写盘必须**定向**（链内重读 + 条目级 upsert）。
 *
 * 原缺陷：整份 load→save 盲写。两股写者交错时后落的那笔把前一笔的 `sections` 条目整片抹掉，
 * 抹掉的分区下一轮就退化成「无基线」⇒ 整分区重算 / 无谓冲突。
 * 修法：`updateSyncStateKeys`（进程内串行 + 写前重读 + `SectionEntryPatch` 只 upsert 本轮观测到的键）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { recordBaseline } from './baseline-record.ts';
import { loadSyncState, saveSyncState } from './sync-state.ts';
import { createSnapshotFs } from './fs.ts';
import type { SnapshotFs } from './fs.ts';
import type { RecordBaselineEnv } from './baseline-record.ts';
import type { SectionData, SectionId } from '../schema/types.ts';
import { zhMsg } from '../core/messages.ts';

const NOW = '2026-11-25T01:00:00.000Z';

/** 最小的文件类分区载荷（hashSection 只看 relativePath + 内容字节，contentHash 不参与）。 */
function filesSection(name: string): SectionData {
  return { version: 1, files: [{ relativePath: name, data: new TextEncoder().encode(name), contentHash: '' }] };
}

function envFor(stateDir: string, fsx: SnapshotFs): RecordBaselineEnv {
  return {
    fsx,
    stateDir,
    dshVersion: '0.0.0-test',
    platform: 'linux',
    transport: { type: 'webdav', ref: 'test' },
    now: () => new Date(NOW),
    msg: zhMsg,
  };
}

/** 只拦「第一次 sync-state.json 写入」的闸门 fs（其余操作原样转给真实 fs）。 */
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

test('baseline-record-merges-sections: 调用方的陈旧 sections 快照不得抹掉别人的分区键', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-baseline-merge-'));
  try {
    // 盘面现状：另一个分区（plugins）的基线已经存在，两份调用方快照里都**没有**它
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...seeded,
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
    const env = envFor(tmp, gatedStateFs(gate, reachedGate));

    // 写者 A：本轮观测 mcp（快照里只有 mcp）。它的落盘会被闸门钉住。
    const writerA = recordBaseline({
      snapshotId: 'snap-a',
      sections: { mcp: filesSection('mcp') },
      env,
      nowIso: NOW,
    });
    await reached;

    // 写者 B：并发观测 sessions（同一份陈旧盘面里也没有别人刚写的 mcp）。
    // 固定实现里 B 排在 A 之后 ⇒ 读到 A 写完的 mcp 再 upsert；盲写实现里 B 先写、A 后写，
    // A 手里那份旧盘面会把 B 的 sessions 条目整片盖掉。
    const writerB = recordBaseline({
      snapshotId: 'snap-b',
      sections: { sessions: filesSection('sessions') },
      env,
      nowIso: NOW,
    });
    // 盲写变异体在这里先落盘（固定实现等不到 ⇒ 到点放行）
    const deadline = Date.now() + 200;
    while (Date.now() < deadline) {
      if ((await loadSyncState(tmp)).sections['sessions'] !== undefined) break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    release();
    await Promise.all([writerA, writerB]);

    const after = await loadSyncState(tmp);
    assert.equal(after.sections['plugins']?.hash, 'hash-plugins', '没人碰过的分区基线必须原样留下');
    assert.equal(typeof after.sections['mcp']?.hash, 'string', 'A 观测到的 mcp 基线必须落盘');
    assert.equal(typeof after.sections['sessions']?.hash, 'string', 'B 观测到的 sessions 基线必须落盘（盲写会丢这个键）');
    assert.equal(after.lastSyncAt, NOW, '远端指针/时间同样是我们负责的键');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('baseline-record-keeps-untouched-section-baselines: 只 upsert 本轮观测到的分区', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-baseline-upsert-'));
  try {
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...seeded,
      sections: {
        plugins: { hash: 'hash-plugins', updatedAt: '2026-11-20T00:00:00.000Z' },
        ui: { hash: 'hash-ui', updatedAt: '2026-11-20T00:00:00.000Z' },
      },
      // 这些键不归 recordBaseline 管，必须被原样带走
      applyingSections: ['settings'] as SectionId[],
      unlandedSections: ['skills'] as SectionId[],
      pendingMerge: { remoteSnapshotId: 'snap-old', sections: ['mcp'] as SectionId[], since: '2026-11-19T00:00:00.000Z' },
    });

    await recordBaseline({
      snapshotId: 'snap-c',
      sections: { mcp: filesSection('mcp') },
      env: envFor(tmp, createSnapshotFs()),
      nowIso: NOW,
    });

    const after = await loadSyncState(tmp);
    assert.equal(after.sections['plugins']?.hash, 'hash-plugins', '本轮没观测到的分区基线必须留下');
    assert.equal(after.sections['ui']?.hash, 'hash-ui', '同上（整表替换会把它抹掉）');
    assert.equal(typeof after.sections['mcp']?.hash, 'string', '本轮观测到的分区必须 upsert');
    assert.deepEqual(after.applyingSections, ['settings'], '别人的键不许被基线写入带走');
    assert.deepEqual(after.unlandedSections, ['skills'], '同上');
    assert.deepEqual(after.pendingMerge?.sections, ['mcp'], '待裁决也不归它管（只有在显式给出时才覆盖）');
    assert.equal(after.lastSnapshotId, 'snap-c');
    assert.equal(after.lastSyncAt, NOW);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
