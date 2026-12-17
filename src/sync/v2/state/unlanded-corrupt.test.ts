/**
 * T10 / S-23：损坏 `unlanded.json` 不得被当空台账重写覆盖。
 *
 * 三种损坏（非法 JSON、schema 错、字段类型错）下：
 * - `recordRound` 抛带码 `SyncV2UnlandedStoreError('unlanded-corrupt')`，可诊断；
 * - 原文件字节逐字节保留，目录里不产生任何重建/临时残留；
 * - 只读路径仍报 `{kind:'corrupt'}`（绝不伪装成 missing 或新鲜空表）；
 * - 即使调用方（runtime 现有 `.catch(() => undefined)`）吞掉异常，损坏文件仍原样留在盘上，
 *   下一次读取依旧可诊断为 corrupt —— 错误不会因为被捕获就静默消失；
 * - 正常写入/跨实例回放不回归。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  SyncV2UnlandedStoreError,
  V2_UNLANDED_FILE,
  V2_UNLANDED_SCHEMA,
  createV2UnlandedStore,
  readV2UnlandedLedger,
} from './unlanded-store.ts';

async function withDir(run: (syncDir: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-cm-unlanded-corrupt-'));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

interface CorruptFixture {
  readonly name: string;
  readonly bytes: Buffer;
  readonly reasonFragment: string;
}

const CORRUPT_FIXTURES: readonly CorruptFixture[] = [
  {
    name: '非法 JSON（含原始非 UTF-8 字节）',
    bytes: Buffer.concat([
      Buffer.from('{ "schema": "dcm-sync-v2-unlanded-v1", "unlandedSections": [\n  broken\n'),
      Buffer.from([0xff, 0xfe, 0x00]),
      Buffer.from('\n'),
    ]),
    reasonFragment: 'not valid JSON',
  },
  {
    name: 'schema 错',
    bytes: Buffer.from(`${JSON.stringify({
      schema: 'dcm-sync-v2-unlanded-v999',
      updatedAt: 7,
      unlandedSections: ['plugins'],
      unlandedRounds: { plugins: 2 },
    })}\n`),
    reasonFragment: 'unexpected schema',
  },
  {
    name: '字段类型错：unlandedSections 不是数组',
    bytes: Buffer.from(`${JSON.stringify({
      schema: V2_UNLANDED_SCHEMA,
      updatedAt: 7,
      unlandedSections: 'plugins',
      unlandedRounds: { plugins: 2 },
    })}\n`),
    reasonFragment: 'unlandedSections must be an array',
  },
  {
    name: '字段类型错：unlandedRounds 的值不是正整数',
    bytes: Buffer.from(`${JSON.stringify({
      schema: V2_UNLANDED_SCHEMA,
      updatedAt: 7,
      unlandedSections: ['plugins'],
      unlandedRounds: { plugins: '2' },
    })}\n`),
    reasonFragment: 'unlandedRounds["plugins"] must be a positive integer',
  },
  {
    name: '字段类型错：updatedAt 不是数字',
    bytes: Buffer.from(`${JSON.stringify({
      schema: V2_UNLANDED_SCHEMA,
      updatedAt: 'yesterday',
      unlandedSections: ['plugins'],
      unlandedRounds: { plugins: 2 },
    })}\n`),
    reasonFragment: 'updatedAt must be a finite number',
  },
];

for (const fixture of CORRUPT_FIXTURES) {
  test(`S-23 损坏 unlanded.json（${fixture.name}）：recordRound 抛带码错误且原字节保留`, async () => {
    await withDir(async (syncDir) => {
      const v2Dir = join(syncDir, 'v2');
      const filePath = join(v2Dir, V2_UNLANDED_FILE);
      await mkdir(v2Dir, { recursive: true });
      await writeFile(filePath, fixture.bytes);

      const store = createV2UnlandedStore({ syncDir, now: () => 123 });
      await assert.rejects(
        () => store.recordRound([{ sectionId: 'plugins', landed: false }]),
        (error: unknown) => {
          assert.ok(error instanceof SyncV2UnlandedStoreError, '必须抛带码的台账损坏错误');
          assert.equal(error.code, 'unlanded-corrupt');
          assert.equal(error.filePath, filePath, '错误必须指出损坏文件路径');
          assert.match(error.message, /^sync-v2-unlanded:unlanded-corrupt: /);
          assert.ok(error.message.includes(fixture.reasonFragment), `诊断需含原因：${error.message}`);
          assert.ok(error.message.includes('preserved'), '诊断需说明原文件被保留');
          return true;
        },
      );

      // 原文件字节一个都不能变，目录里也不能冒出重建文件/临时残留。
      assert.deepEqual(await readFile(filePath), fixture.bytes, '损坏原文件必须逐字节保留');
      assert.deepEqual(await readdir(v2Dir), [V2_UNLANDED_FILE], '不得产生新文件或临时文件');
      assert.deepEqual(await readV2UnlandedLedger(syncDir), { kind: 'corrupt' });
      assert.deepEqual(await store.read(), { kind: 'corrupt' });
    });
  });
}

test('S-23 调用方吞错（模拟 runtime 现有 catch）后损坏文件仍在、读取仍可诊断，不静默消失', async () => {
  await withDir(async (syncDir) => {
    const v2Dir = join(syncDir, 'v2');
    const filePath = join(v2Dir, V2_UNLANDED_FILE);
    await mkdir(v2Dir, { recursive: true });
    const bytes = Buffer.from('{ definitely not json');
    await writeFile(filePath, bytes);

    const store = createV2UnlandedStore({ syncDir, now: () => 5 });
    await store.recordRound([{ sectionId: 'settings', landed: false }]).catch(() => undefined);

    assert.deepEqual(await readFile(filePath), bytes, '被捕获的异常不得导致损坏文件被空台账覆盖');
    assert.deepEqual(await readV2UnlandedLedger(syncDir), { kind: 'corrupt' });
    // 新实例（重启视角）同样看到 corrupt，而不是「干净空台账」。
    const reopened = createV2UnlandedStore({ syncDir });
    assert.deepEqual(await reopened.read(), { kind: 'corrupt' });
    await assert.rejects(
      () => reopened.recordRound([{ sectionId: 'settings', landed: false }]),
      (error: unknown) => error instanceof SyncV2UnlandedStoreError && error.code === 'unlanded-corrupt',
    );
    assert.deepEqual(await readFile(filePath), bytes);
  });
});

test('正常 unlanded 写入/读取/跨实例回放不回归（损坏修复不影响正常路径）', async () => {
  await withDir(async (syncDir) => {
    let clock = 100;
    const first = createV2UnlandedStore({ syncDir, now: () => clock });
    const a = await first.recordRound([{ sectionId: 'workspaces', landed: false }]);
    assert.deepEqual(a.unlandedSections, ['workspaces']);
    assert.deepEqual(a.unlandedRounds, { workspaces: 1 });
    assert.equal(a.updatedAt, 100);

    clock = 200;
    const second = createV2UnlandedStore({ syncDir, now: () => clock });
    const b = await second.recordRound([{ sectionId: 'workspaces', landed: false }]);
    assert.deepEqual(b.unlandedRounds, { workspaces: 2 }, '新实例必须从落盘文件续算');
    assert.equal(b.updatedAt, 200);

    const read = await readV2UnlandedLedger(syncDir);
    assert.equal(read.kind, 'ok');
    if (read.kind === 'ok') {
      assert.deepEqual(read.snapshot.unlandedRounds, { workspaces: 2 });
      assert.equal(read.snapshot.updatedAt, 200);
    }

    const cleared = await second.recordRound([{ sectionId: 'workspaces', landed: true }]);
    assert.deepEqual(cleared.unlandedSections, []);
    assert.deepEqual(cleared.unlandedRounds, {});

    const v2Dir = join(syncDir, 'v2');
    const entries = await readdir(v2Dir);
    assert.deepEqual(entries.filter((name) => name.endsWith('.tmp')), [], '原子写不得遗留临时文件');
  });
});
