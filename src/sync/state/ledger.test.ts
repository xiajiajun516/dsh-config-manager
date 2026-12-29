import assert from 'node:assert/strict';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { hashBytes } from '../core/handlers/conflict.ts';
import { createSyncV2Ledger, SyncV2LedgerError } from './ledger.ts';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

test('ledger: putBlob → appendRecord → commitTx → readRecords & readBlob 完整往返', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-ledger-'));
  try {
    const ledger = createSyncV2Ledger({ syncDir: dir });
    const oldBytes = enc('before-content');
    const newBytes = enc('after-content');
    const beforeHash = await ledger.putBlob(oldBytes);
    const afterHash = hashBytes(newBytes);

    await ledger.appendRecord('tx-001', {
      seq: 1,
      txId: 'tx-001',
      at: '2026-12-12T10:00:00.000Z',
      path: 'skills/a.md',
      beforeHash,
      afterHash,
      source: 'remote',
    });

    // 未写 .done 前整 tx 不返回（绝不做部分撤销）
    assert.equal(await ledger.readRecords('tx-001'), null);
    assert.deepEqual(await ledger.listCommittedTxIds(), []);

    await ledger.commitTx('tx-001');
    const records = await ledger.readRecords('tx-001');
    assert.ok(records !== null);
    assert.equal(records.length, 1);
    assert.equal(records[0]?.path, 'skills/a.md');
    assert.equal(records[0]?.beforeHash, beforeHash);
    assert.deepEqual(await ledger.listCommittedTxIds(), ['tx-001']);

    const readBack = await ledger.readBlob(beforeHash);
    assert.ok(readBack !== null);
    assert.equal(new TextDecoder().decode(readBack), 'before-content');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ledger: 尾行半截 JSON 丢弃；中间行坏 JSON 抛 ledger-corrupt', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-ledger-'));
  try {
    const ledger = createSyncV2Ledger({ syncDir: dir });
    const h1 = await ledger.putBlob(enc('v1'));
    const h2 = hashBytes(enc('v2'));
    await ledger.appendRecord('tx-trunc', {
      seq: 1,
      txId: 'tx-trunc',
      at: '2026-12-12T10:00:00.000Z',
      path: 'skills/a.md',
      beforeHash: h1,
      afterHash: h2,
      source: 'remote',
    });
    const jsonl = join(dir, 'v2', 'ledger', 'tx-trunc.jsonl');
    await appendFile(jsonl, '{"seq":2,"txId":"tx-trunc","at":"2026', 'utf8');
    await ledger.commitTx('tx-trunc');

    const ok = await ledger.readRecords('tx-trunc');
    assert.equal(ok?.length, 1, '尾行半截 JSON 必须被丢弃');

    await appendFile(jsonl, '\n{"seq":3,"txId":"tx-trunc","at":"2026-12-12T10:00:01.000Z","path":"skills/b.md","source":"remote"}\n', 'utf8');
    await assert.rejects(
      () => ledger.readRecords('tx-trunc'),
      (err: unknown) => err instanceof SyncV2LedgerError && err.code === 'ledger-corrupt',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ledger: blob 磁盘内容被篡改抛 ledger-blob-corrupt；非法 txId 抛 invalid-tx-id', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-ledger-'));
  try {
    const ledger = createSyncV2Ledger({ syncDir: dir });
    const hash = await ledger.putBlob(enc('original'));
    const blobPath = join(dir, 'v2', 'ledger', 'blobs', hash.slice('sha256:'.length));
    await writeFile(blobPath, enc('tampered'));

    await assert.rejects(
      () => ledger.readBlob(hash),
      (err: unknown) => err instanceof SyncV2LedgerError && err.code === 'ledger-blob-corrupt',
    );
    await assert.rejects(
      () => ledger.readRecords('../escape'),
      (err: unknown) => err instanceof SyncV2LedgerError && err.code === 'invalid-tx-id',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
