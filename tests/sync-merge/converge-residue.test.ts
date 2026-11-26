/**
 * adversarial-2 / A-1..A-6：apply 崩溃残留（`applyingSections`）的收敛。
 *
 * 六条缺陷各自的判据（每条一个测试，名字含固定 substring，供变异自查锚定）：
 *  A-1 `converge-runs-on-merge-path`：残留只在 push/preview 收敛过 —— pull/merge 零告警、状态不收敛；
 *  A-2 `converge-drops-already-landed`：已真正落地的分区被永久扣死（无解除路径）；
 *  A-3 `converge-no-lost-pending-merge`：整份盲写抹掉并发写者的 `pendingMerge`；
 *  A-4 `converge-preview-no-write`：preview 写盘，违反「零写入」契约；
 *  A-5 `converge-write-failure-structured`：写盘失败裸抛 EPERM，绕过结构化失败契约；
 *  A-6 `converge-all-held-preview-warnings`：全扣下分支丢掉崩溃成因。
 *
 * 用真实 SyncEngine / 真实 state 文件；断言看**盘面原文**，不看被测方自述。
 */
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  createDevice,
  makeRoot,
  readStateJson,
  readStateText,
  seedRemote,
  makeSnapshot,
  setNamespace,
  settingsSection,
} from './helpers.ts';
import type { Device } from './helpers.ts';
import { convergeApplyingResidue } from '../../src/sync/apply-accounting.ts';
import { createSnapshotFs } from '../../src/sync/fs.ts';
import type { SnapshotFs } from '../../src/sync/fs.ts';
import { engineMsg } from '../../src/sync/messages.ts';
import { loadSyncState } from '../../src/sync/sync-state.ts';
import type { SyncState } from '../../src/sync/sync-state.ts';

/** 崩溃残留告警的「成因前缀」文案（三分支共用同一句首，判据就落在这句上）。 */
const INTERRUPTED = '上次同步应用中途中断';

/** 往盘上的 sync-state.json 打补丁（模拟「上一轮 apply 崩在记账之前」的残留）。 */
async function patchState(device: Device, patch: Record<string, unknown>): Promise<void> {
  const current = (await readStateJson(device)) ?? {
    schemaVersion: 3,
    lastSyncAt: '',
    sections: {},
    lastSnapshotId: '',
    ancestorId: '',
  };
  await fs.writeFile(
    path.join(device.stateDir, 'sync-state.json'),
    JSON.stringify({ ...current, ...patch }, null, 2),
  );
}

test('converge-runs-on-merge-path: 崩溃残留必须被 merge()/pull() 看见（告警 + 状态收敛），不只在 push 路径（A-1）', async () => {
  const root = await makeRoot('converge-merge-path');
  try {
    const device = await createDevice(root, 'a');
    seedRemote(device.transport, makeSnapshot('r1', { settings: settingsSection({ general: { theme: 'light' } }) }));
    await patchState(device, { applyingSections: ['settings'] });

    const plan = await device.engine.merge();
    assert.equal(
      (plan.warnings ?? []).some((w) => w.includes(INTERRUPTED)),
      true,
      'merge() 必须把崩溃残留的成因带进报告（否则「只 pull/只合并」这条默认路径永远零告警）：' + JSON.stringify(plan.warnings),
    );
    assert.deepEqual(
      (await readStateJson(device))?.applyingSections,
      ['settings'],
      'merge/preview 是零写入入口 ⇒ 判定只在内存，残留仍留在盘上（真写留给 pull/push/apply）',
    );

    const pulled = await device.engine.pull();
    assert.equal(
      typeof pulled.message === 'string' && pulled.message.includes(INTERRUPTED),
      true,
      'pull() 报告必须带同一条成因（SyncPullReport 只有 message 一个通道）：' + JSON.stringify(pulled.message),
    );

    const after = await loadSyncState(device.stateDir);
    assert.equal(after.applyingSections, undefined, 'pull() 是真实写盘入口 ⇒ 收敛后必须清掉 applyingSections');
    assert.deepEqual(after.unlandedSections, ['settings'], '没有基线可比 ⇒ fail-closed 转未落地');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('converge-drops-already-landed: 残留分区本机 = 基线 ⇒ 直接丢弃并解除扣下，随后能真上传（A-2）', async () => {
  const root = await makeRoot('converge-dropped');
  try {
    const device = await createDevice(root, 'a');
    const first = await device.engine.push({ sections: ['settings'], skipSections: [] });
    assert.equal(first.ok, true, '第一次 push 建立基线：' + JSON.stringify(first.warnings));
    const baseline = await loadSyncState(device.stateDir);
    assert.equal(typeof baseline.sections.settings?.hash, 'string', '基线里必须有 settings 的 hash');

    // 崩溃残留：标记还在，但本机内容从没被改过（= 基线）
    await patchState(device, { applyingSections: ['settings'] });
    const second = await device.engine.push({ sections: ['settings'], skipSections: [] });
    assert.equal(second.ok, true);
    assert.notEqual(
      second.skipped,
      'all-unlanded',
      '本机已与基线一致 ⇒ 残留已真正落地，不得再当未落地永久扣下（修前：连推都 all-unlanded/totalUploads 0）',
    );
    const mid = await loadSyncState(device.stateDir);
    assert.equal(mid.applyingSections, undefined, '收敛后标记必须清掉');
    assert.equal(mid.unlandedSections, undefined, '已落地的残留不该转成未落地（否则永远没人解除）');

    // 解除扣下之后，真正的本地改动必须能上行
    setNamespace(device, 'general', { theme: 'dark' }, 7);
    const uploadsBefore = device.transport.count('upload');
    const third = await device.engine.push({ sections: ['settings'], skipSections: [] });
    assert.equal(third.ok, true, '扣下解除后 push 必须成功：' + JSON.stringify(third.warnings));
    assert.notEqual(third.snapshotId, '', '扣下解除后必须真的产出快照');
    assert.deepEqual(third.sections, ['settings'], '真上传的分区清单里必须包含 settings');
    assert.equal(device.transport.count('upload'), uploadsBefore + 1, '必须真的发生一次远端上传');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('converge-no-lost-pending-merge: 收敛只改自己那两个键，绝不抹掉并发写者刚落盘的 pendingMerge（A-3）', async () => {
  const root = await makeRoot('converge-no-lost');
  try {
    const device = await createDevice(root, 'a');
    const statePath = path.join(device.stateDir, 'sync-state.json');
    // 盘面：另一写者已经落下 pendingMerge + 基线 + lastSnapshotId，且本轮留有崩溃残留
    await fs.writeFile(statePath, JSON.stringify({
      schemaVersion: 3,
      lastSyncAt: '2026-09-01T00:00:00.000Z',
      sections: { settings: { hash: 'stale-baseline-hash', updatedAt: '2026-09-01T00:00:00.000Z' } },
      lastSnapshotId: 's1',
      ancestorId: 'anc-1',
      pendingMerge: { remoteSnapshotId: 'r2', sections: ['plugins', 'sessions'], since: '2026-09-01T00:00:00.000Z' },
      applyingSections: ['settings'],
    }, null, 2));

    // 旧实现喂给 save 的就是这份「收敛前的读」：它不含 pendingMerge ⇒ 整份写回即丢更新
    const stale: SyncState = {
      schemaVersion: 3,
      lastSyncAt: '2026-09-01T00:00:00.000Z',
      sections: {},
      lastSnapshotId: 's1',
      ancestorId: 'anc-1',
      applyingSections: ['settings'],
    };
    const out = await convergeApplyingResidue(
      { stateDir: device.stateDir, fsx: createSnapshotFs(), msg: engineMsg },
      async () => stale,
      { exportApplied: async () => ({ settings: settingsSection({ general: { theme: 'local-only' } }) }) },
    );
    assert.equal(out.writeFailed, undefined, '正常写盘不该走降级：' + JSON.stringify(out.warning));

    const after = JSON.parse(await fs.readFile(statePath, 'utf8')) as Record<string, unknown>;
    assert.deepEqual(
      after.pendingMerge,
      { remoteSnapshotId: 'r2', sections: ['plugins', 'sessions'], since: '2026-09-01T00:00:00.000Z' },
      '写前必须重读盘面：pendingMerge 被整份盲写抹掉会让另一写者的合并计划凭空消失（PROBE-A-8-LOST-UPDATE）',
    );
    assert.equal(after.lastSnapshotId, 's1', 'lastSnapshotId 必须原样带走');
    assert.deepEqual(
      after.sections,
      { settings: { hash: 'stale-baseline-hash', updatedAt: '2026-09-01T00:00:00.000Z' } },
      'sections 基线必须原样带走',
    );
    assert.equal(after.applyingSections, undefined, '只清 applyingSections');
    assert.deepEqual(after.unlandedSections, ['settings'], '证明不了已落地 ⇒ 转未落地（fail-closed）');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('converge-preview-no-write: previewPush 只判定不落盘（盘面字节不变、残留仍在）（A-4）', async () => {
  const root = await makeRoot('converge-preview');
  try {
    const device = await createDevice(root, 'a');
    await patchState(device, { applyingSections: ['settings'] });
    const before = await readStateText(device);
    assert.notEqual(before, null, '前置：状态文件必须已存在');

    const preview = await device.engine.previewPush();
    assert.equal(typeof preview.ok, 'boolean', '预览必须是结构化返回');
    assert.equal(
      typeof preview.message === 'string' && preview.message.includes(INTERRUPTED),
      true,
      '预览仍要如实说明「将会收敛」的成因：' + JSON.stringify(preview.message),
    );

    assert.equal(await readStateText(device), before, '预览之后盘面字节必须逐字不变（零写入契约）');
    assert.deepEqual((await readStateJson(device))?.applyingSections, ['settings'], '残留仍留在盘上，等真写入口收敛');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('converge-write-failure-structured: 状态写盘失败时 preview/push 都不裸抛，降级成结构化告警（A-5）', async () => {
  const root = await makeRoot('converge-write-fail');
  try {
    const device = await createDevice(root, 'a');
    await patchState(device, { applyingSections: ['settings'] });

    const base = createSnapshotFs();
    /** 只让 sync-state.json 的写入失败（真机等价物：文件被占用 / EPERM 的 rename）。 */
    const denying: SnapshotFs = {
      readFile: (p) => base.readFile(p),
      mkdir: (p) => base.mkdir(p),
      readdir: (p) => base.readdir(p),
      isDir: (p) => base.isDir(p),
      exists: (p) => base.exists(p),
      remove: (p) => base.remove(p),
      writeFile: async (p, data) => {
        if (p.endsWith('sync-state.json')) {
          const err = new Error('EPERM: operation not permitted, rename') as NodeJS.ErrnoException;
          err.code = 'EPERM';
          throw err;
        }
        await base.writeFile(p, data);
      },
    };
    const engine = device.makeEngine({ fsx: denying, sections: ['settings'] });

    // 预览走 dryRun ⇒ 根本不写盘（A-4），这里只钉「结构化、不抛」这一半契约
    const preview = await engine.previewPush();
    assert.equal(typeof preview.ok, 'boolean', '写盘失败不得把预览变成裸异常');
    assert.equal(
      typeof preview.message === 'string' && preview.message.includes(INTERRUPTED),
      true,
      '预览必须如实带出崩溃成因：' + JSON.stringify(preview.message),
    );

    const pushed = await engine.push({ sections: ['settings'], skipSections: [] });
    assert.equal(pushed.ok, true, '写盘失败仍是结构化报告：' + JSON.stringify(pushed.warnings));
    assert.equal(pushed.skipped, 'all-unlanded', '判定在内存生效 ⇒ 半落地分区仍被扣下');
    assert.equal(
      pushed.warnings.some((w) => w.includes(engineMsg('sync.stateWriteFailed'))),
      true,
      'push 报告必须带同一条写盘失败告警：' + JSON.stringify(pushed.warnings),
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('converge-all-held-preview-warnings: 全扣下时 preview 的 message 里也要有崩溃成因（A-6）', async () => {
  const root = await makeRoot('converge-all-held');
  try {
    const device = await createDevice(root, 'a');
    await patchState(device, { applyingSections: ['settings'] });
    // 只同步 settings ⇒ 残留一扣就全扣下，走的正是「丢掉 warnings」的那条分支
    const engine = device.makeEngine({ sections: ['settings'] });

    const preview = await engine.previewPush();
    assert.equal(preview.ok, true);
    assert.equal(preview.sections.length, 0, '前置：本轮确实全扣下');
    assert.equal(
      preview.skipped === 'all-unlanded' || preview.skipped === 'all-conflicted',
      true,
      '全扣下的 skipped 必须交代是哪一类：' + JSON.stringify(preview.skipped),
    );
    assert.equal(
      (preview.message ?? '').includes(INTERRUPTED),
      true,
      '全扣下也要说清「为什么推不上去」（修前：hasWarningsField:false 且 message 里没有成因）',
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
