import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { hashBytes } from '../core/handlers/conflict.ts';
import { createSyncV2Ledger, SyncV2LedgerError } from './ledger.ts';
import {
  DEFAULT_SYNC_V2_LEDGER_RETENTION_POLICY,
  type SyncV2LedgerRetentionPolicy,
} from './ledger-retention.ts';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const hashOf = (s: string): string => hashBytes(enc(s));
const policy = (over: Partial<SyncV2LedgerRetentionPolicy>): SyncV2LedgerRetentionPolicy => ({
  ...DEFAULT_SYNC_V2_LEDGER_RETENTION_POLICY,
  minBlobAgeMs: 0,
  ...over,
});

async function seedTx(
  ledger: ReturnType<typeof createSyncV2Ledger>,
  syncDir: string,
  txId: string,
  before: string | null,
  after: string | null,
  doneMtimeMs: number,
): Promise<void> {
  const beforeHash = before === null ? undefined : await ledger.putBlob(enc(before));
  const afterHash = after === null ? undefined : hashBytes(enc(after));
  await ledger.appendRecord(txId, {
    seq: 1,
    txId,
    at: new Date(doneMtimeMs).toISOString(),
    path: `skills/${txId}.md`,
    ...(beforeHash === undefined ? {} : { beforeHash }),
    ...(afterHash === undefined ? {} : { afterHash }),
    source: 'remote',
  });
  await ledger.commitTx(txId);
  const done = join(syncDir, 'v2', 'ledger', `${txId}.done`);
  const seconds = doneMtimeMs / 1000;
  await utimes(done, seconds, seconds);
}

async function withDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-ledger-retention-'));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function ledgerListing(syncDir: string): Promise<string[]> {
  const root = join(syncDir, 'v2', 'ledger');
  const out: string[] = [];
  const walk = async (dir: string, prefix: string): Promise<void> => {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return;
    }
    names.sort();
    for (const name of names) {
      const full = join(dir, name);
      const info = await stat(full);
      if (info.isDirectory()) {
        await walk(full, `${prefix}${name}/`);
      } else {
        out.push(`${prefix}${name}:${String(info.size)}:${String(Math.trunc(info.mtimeMs))}`);
      }
    }
  };
  await walk(root, '');
  return out;
}

test('retention: 超出事务条数时整条淘汰最旧事务，共享 blob 存活、独占 blob 回收', async () => {
  await withDir(async (dir) => {
    let clock = 10_000;
    const ledger = createSyncV2Ledger({ syncDir: dir, now: () => clock });
    await seedTx(ledger, dir, 'tx-a', 'shared-content', 'a2', 1_000);
    await seedTx(ledger, dir, 'tx-b', 'shared-content', 'b2', 2_000);
    await seedTx(ledger, dir, 'tx-c', 'c-before', 'c2', 3_000);
    const shared = hashOf('shared-content');
    const cBefore = hashOf('c-before');
    const aOnly = await ledger.putBlob(enc('a-only-old'));

    const plan = await ledger.planCleanup(policy({ maxTxCount: 2 }));
    assert.deepEqual([...plan.evictTxIds].sort(), ['tx-a']);
    assert.deepEqual([...plan.keepTxIds].sort(), ['tx-b', 'tx-c']);
    assert.equal(plan.removeBlobHashes.includes(shared), false, '被保留事务复用的 blob 不得删除');
    assert.equal(plan.removeBlobHashes.includes(aOnly), true, '只被淘汰事务引用的 blob 应回收');
    assert.equal(plan.removeBlobHashes.includes(cBefore), false);
    assert.equal(plan.overBudget, false);

    const report = await ledger.collectGarbage(policy({ maxTxCount: 2 }));
    assert.equal(report.evictedTxCount, 1);
    assert.equal(await ledger.readRecords('tx-a'), null);
    assert.equal((await ledger.readRecords('tx-b'))?.length, 1);
    assert.notEqual(await ledger.readBlob(shared), null);
    assert.equal(await ledger.readBlob(aOnly), null, '无主且过保护窗的 blob 应被回收');
    assert.notEqual(await ledger.readBlob(cBefore), null);
    assert.deepEqual(await ledger.listCommittedTxIds(), ['tx-c', 'tx-b']);
  });
});

test('retention: 最新一条事务单独超预算时仍保留并报 overBudget', async () => {
  await withDir(async (dir) => {
    const ledger = createSyncV2Ledger({ syncDir: dir, now: () => 10_000 });
    await seedTx(ledger, dir, 'tx-big', '0123456789012345678901234567890123456789', 'after', 1_000);
    const plan = await ledger.planCleanup(policy({ maxTxCount: 10, maxBytes: 10 }));
    assert.deepEqual(plan.keepTxIds, ['tx-big']);
    assert.deepEqual(plan.evictTxIds, []);
    assert.equal(plan.overBudget, true);
    assert.equal(plan.removeBlobHashes.length, 0);
    const report = await ledger.collectGarbage(policy({ maxTxCount: 10, maxBytes: 10 }));
    assert.equal(report.overBudget, true);
    assert.equal(report.evictedTxCount, 0);
    assert.notEqual(await ledger.readRecords('tx-big'), null);
  });
});

test('retention: 无主 blob 与崩溃临时文件只在保护窗之后回收', async () => {
  await withDir(async (dir) => {
    let clock = 20_000;
    const ledger = createSyncV2Ledger({ syncDir: dir, now: () => clock });
    const ghost = await ledger.putBlob(enc('ghost'));
    const ghostPath = join(dir, 'v2', 'ledger', 'blobs', ghost.slice('sha256:'.length));
    await utimes(ghostPath, 19_000 / 1000, 19_000 / 1000);
    const tmpRoot = join(dir, 'v2', 'ledger', '.dshcm.tx-a.done.1.abcd.tmp');
    const tmpBlob = join(dir, 'v2', 'ledger', 'blobs', '.dshcm.abc.1.abcd.tmp');
    await writeFile(tmpRoot, 'partial');
    await writeFile(tmpBlob, 'partial');
    await utimes(tmpRoot, 19_000 / 1000, 19_000 / 1000);
    await utimes(tmpBlob, 19_000 / 1000, 19_000 / 1000);

    const fresh = policy({ minBlobAgeMs: 3_000 });
    const young = await ledger.planCleanup(fresh);
    assert.equal(young.removeBlobHashes.includes(ghost), false, '保护窗内的 blob 不删');
    assert.equal(young.removeTmpFiles.length, 0, '保护窗内的临时文件不删');

    clock = 25_000;
    const old = await ledger.planCleanup(fresh);
    assert.equal(old.removeBlobHashes.includes(ghost), true);
    assert.deepEqual(old.removeTmpFiles.map((item) => item.name).sort(), [
      '.dshcm.abc.1.abcd.tmp',
      '.dshcm.tx-a.done.1.abcd.tmp',
    ]);
    await ledger.collectGarbage(fresh);
    assert.equal(await ledger.readBlob(ghost), null);
    await assert.rejects(() => stat(tmpRoot));
    await assert.rejects(() => stat(tmpBlob));
  });
});

test('retention: 清理未提交 jsonl、孤立 done 与空事务，忽略未知文件并保留水位', async () => {
  await withDir(async (dir) => {
    const ledger = createSyncV2Ledger({ syncDir: dir, now: () => 10_000 });
    await seedTx(ledger, dir, 'tx-live', 'live-before', 'live-after', 1_000);
    const root = join(dir, 'v2', 'ledger');
    const inflight = 'tx-inflight';
    const ghost = await ledger.putBlob(enc('inflight-before'));
    await writeFile(
      join(root, `${inflight}.jsonl`),
      `${JSON.stringify({
        seq: 1,
        txId: inflight,
        at: '2026-12-18T00:00:00.000Z',
        path: 'skills/inflight.md',
        beforeHash: ghost,
        afterHash: hashOf('inflight-after'),
        source: 'remote',
      })}\n`,
    );
    await writeFile(join(root, 'tx-orphan.done'), '');
    await writeFile(join(root, 'tx-empty.jsonl'), '');
    await writeFile(join(root, 'tx-empty.done'), '');
    await writeFile(join(root, 'notes.txt'), 'keep me');
    await writeFile(join(root, 'retention.json'), '{"schema":"something-else"}');

    const plan = await ledger.planCleanup(policy({ maxTxCount: 10 }));
    assert.deepEqual(plan.keepTxIds, ['tx-live']);
    assert.deepEqual(plan.removeUncommittedTxIds, [inflight]);
    assert.deepEqual(plan.removeOrphanDoneTxIds, ['tx-orphan']);
    assert.deepEqual(plan.removeEmptyTxIds, ['tx-empty']);
    assert.equal(plan.removeBlobHashes.includes(ghost), true);

    await ledger.collectGarbage(policy({ maxTxCount: 10 }));
    await assert.rejects(() => stat(join(root, `${inflight}.jsonl`)));
    await assert.rejects(() => stat(join(root, 'tx-orphan.done')));
    await assert.rejects(() => stat(join(root, 'tx-empty.jsonl')));
    await assert.rejects(() => stat(join(root, 'tx-empty.done')));
    assert.equal(await readFile(join(root, 'notes.txt'), 'utf8'), 'keep me');
    assert.notEqual(await ledger.readRecords('tx-live'), null);
    assert.equal(await ledger.readBlob(ghost), null, '无主 blob 在保护窗为零时应被回收');
  });
});

test('retention: 任一已提交事务记录读坏时本轮零删除并点名', async () => {
  await withDir(async (dir) => {
    const ledger = createSyncV2Ledger({ syncDir: dir, now: () => 10_000 });
    await seedTx(ledger, dir, 'tx-good', 'good-before', 'good-after', 1_000);
    const root = join(dir, 'v2', 'ledger');
    await writeFile(join(root, 'tx-bad.jsonl'), 'not-json\n{}\n');
    await writeFile(join(root, 'tx-bad.done'), '');
    const oldBlob = await ledger.putBlob(enc('old-unreferenced'));
    const oldPath = join(root, 'blobs', oldBlob.slice('sha256:'.length));
    await utimes(oldPath, 1_000 / 1000, 1_000 / 1000);
    await writeFile(join(root, 'tx-uncommitted.jsonl'), '');

    const before = await ledgerListing(dir);
    const plan = await ledger.planCleanup(policy({ maxTxCount: 1 }));
    assert.equal(plan.blocked, true);
    assert.deepEqual(plan.unreadableTxIds, ['tx-bad']);
    assert.deepEqual(plan.evictTxIds, []);
    assert.deepEqual(plan.removeBlobHashes, []);
    assert.deepEqual(plan.removeUncommittedTxIds, []);

    const report = await ledger.collectGarbage(policy({ maxTxCount: 1 }));
    assert.equal(report.blocked, true);
    assert.equal(report.freedBytes, 0);
    assert.deepEqual(await ledgerListing(dir), before, 'blocked 时盘面必须逐字不变');
  });
});

test('retention: planId 标识清理计划；盘面变化后旧 planId 回 plan-changed 且零写入', async () => {
  await withDir(async (dir) => {
    const ledger = createSyncV2Ledger({ syncDir: dir, now: () => 10_000 });
    await seedTx(ledger, dir, 'tx-1', 'one-before', 'one-after', 1_000);
    await seedTx(ledger, dir, 'tx-2', 'two-before', 'two-after', 2_000);
    const p = policy({ maxTxCount: 1 });
    const first = await ledger.planCleanup(p);
    const again = await ledger.planCleanup(p);
    assert.equal(again.planId, first.planId, '盘面不变时 planId 必须稳定');

    await assert.rejects(
      () => ledger.collectGarbage(p, { expectedPlanId: 'sha256:deadbeef' }),
      (err: unknown) => err instanceof SyncV2LedgerError && err.code === 'plan-changed',
    );
    assert.notEqual(await ledger.readRecords('tx-1'), null, 'plan-changed 不得删除任何东西');

    await seedTx(ledger, dir, 'tx-3', 'three-before', 'three-after', 3_000);
    const changed = await ledger.planCleanup(p);
    assert.notEqual(changed.planId, first.planId);
    await assert.rejects(
      () => ledger.collectGarbage(p, { expectedPlanId: first.planId }),
      (err: unknown) => err instanceof SyncV2LedgerError && err.code === 'plan-changed',
    );
    const applied = await ledger.collectGarbage(p, { expectedPlanId: changed.planId });
    assert.equal(applied.blocked, false);
    assert.equal(await ledger.readRecords('tx-1'), null);
    assert.equal(await ledger.readRecords('tx-2'), null);
    assert.notEqual(await ledger.readRecords('tx-3'), null);
  });
});

test('retention: 在删除序列的每个断点失败后重跑都收敛，且不误删保留事务的 blob', async () => {
  for (const cut of [1, 2, 3]) {
    await withDir(async (dir) => {
      const base = createSyncV2Ledger({ syncDir: dir, now: () => 10_000 });
      await seedTx(base, dir, 'tx-old', 'old-before', 'old-after', 1_000);
      await seedTx(base, dir, 'tx-new', 'new-before', 'new-after', 2_000);
      const p = policy({ maxTxCount: 1 });
      const oldBlobHash = hashOf('old-before');
      const newBlobHash = hashOf('new-before');
      const firstPlan = await base.planCleanup(p);
      assert.deepEqual(firstPlan.evictTxIds, ['tx-old']);

      let count = 0;
      const failing = createSyncV2Ledger({
        syncDir: dir,
        now: () => 10_000,
        removeFile: async (path) => {
          count += 1;
          if (count === cut) throw new Error(`injected cut at ${String(cut)}`);
          await rm(path, { force: true });
        },
      });
      await assert.rejects(() => failing.collectGarbage(p));

      const recovered = createSyncV2Ledger({ syncDir: dir, now: () => 10_000 });
      const report = await recovered.collectGarbage(p);
      assert.equal(report.blocked, false);
      assert.equal(await recovered.readRecords('tx-old'), null);
      assert.equal(await recovered.readBlob(oldBlobHash), null);
      assert.notEqual(await recovered.readRecords('tx-new'), null);
      assert.notEqual(await recovered.readBlob(newBlobHash), null, '保留事务的 blob 必须在每个断点后存活');
      await assert.rejects(() => stat(join(dir, 'v2', 'ledger', 'tx-old.done')));
      await assert.rejects(() => stat(join(dir, 'v2', 'ledger', 'tx-old.jsonl')));
    });
  }
});

test('retention: 可选年龄上限淘汰过旧事务但永远保留最新一条；inspectSpace 只读且统计准确', async () => {
  await withDir(async (dir) => {
    const ledger = createSyncV2Ledger({ syncDir: dir, now: () => 100_000 });
    await seedTx(ledger, dir, 'tx-old', 'old', 'old2', 1_000);
    await seedTx(ledger, dir, 'tx-new', 'new', 'new2', 99_000);
    const agePolicy = policy({ maxTxCount: 10, maxAgeMs: 10_000 });
    const plan = await ledger.planCleanup(agePolicy);
    assert.deepEqual(plan.keepTxIds, ['tx-new']);
    assert.deepEqual(plan.evictTxIds, ['tx-old']);

    const before = await ledgerListing(dir);
    const info = await ledger.inspectSpace(agePolicy);
    assert.deepEqual(await ledgerListing(dir), before, 'inspectSpace 不得写盘');
    assert.equal(info.committedTxCount, 2);
    assert.equal(info.blobCount, 2);
    assert.equal(info.overLimit, false);
    assert.equal(info.retention.evictedAny, false);
    assert.equal(info.oldestCommittedAtMs, 1_000);

    const report = await ledger.collectGarbage(agePolicy);
    assert.equal(report.evictedTxCount, 1);
    const watermarkRaw = JSON.parse(
      await readFile(join(dir, 'v2', 'ledger', 'retention.json'), 'utf8'),
    ) as { evictedTxCount: number; schema: string };
    assert.equal(watermarkRaw.schema, 'dcm-sync-ledger-retention-v1');
    assert.equal(watermarkRaw.evictedTxCount, 1);
    const after = await ledger.inspectSpace(agePolicy);
    assert.equal(after.retention.evictedAny, true);
    assert.equal(after.retention.evictedTxCount, 1);
    assert.equal(await ledger.readRecords('tx-new') !== null, true);

    // 最新一条即使比年龄上限还旧也不能被删成空账本
    const only = createSyncV2Ledger({ syncDir: dir, now: () => 1_000_000 });
    const keepOnly = await only.planCleanup(agePolicy);
    assert.deepEqual(keepOnly.keepTxIds, ['tx-new']);
    assert.deepEqual(keepOnly.evictTxIds, []);
  });
});
