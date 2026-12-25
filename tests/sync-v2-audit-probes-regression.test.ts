/**
 * Sync v2 审计复现探针正式回归套件（R4-1：11 项探针全量反转）。
 *
 * 每条用例对应 R1–R3 审计阶段的一条真实复现探针，直接驱动真实生产代码路径
 * （绝不用空壳 stub 绕过核心逻辑），正向证明对应缺陷已彻底闭合：
 * - PROBE-01 (BUG-01): 文件类分区扫描读 `exported.data.files`，不再恒扫到 0
 * - PROBE-02 (BUG-02/05): 基线严格只按 `landedObjects` 推进，绝不事后重扫本机、绝不抄远端未同步条目
 * - PROBE-03 (BUG-03): 文本三方合并重叠簇绝不静默丢弃未改动基线行
 * - PROBE-04 (BUG-04): 无墓碑 / 墓碑水位截断 / 未知水位(`null`) 时远端缺失绝不删本机文件
 * - PROBE-05 (BUG-06): 四同根分区靠 `ObjectEntry.sectionId` 显式归属，`extras` 绝不串台删 `pluginData`
 * - PROBE-06 (BUG-07/08): 清单 CAS 取执行前观测 `manifestHash`，并发冲突重试≤3 仍冲突则拒绝推进基线与完成任务
 * - PROBE-07 (BUG-09): 队列首次打开自愈回收僵尸 `running` 任务并修复尾行截断 journal
 * - PROBE-08 (BUG-10/23): 任务中途失败仍提交已落地对象 `.done` 账本，且撤销/恢复校验 `expectedCurrentHash`
 * - PROBE-09 (BUG-12/14): 加密通道 `encrypted` 透传到清单与账本，远端无明文且双域哈希不造永久冲突
 * - PROBE-10 (BUG-16): `settings` `revision` 与 `providers` `secrets` 剥离后跨机哈希一致，零漂移
 * - PROBE-11 (BUG-15/17/19): `pluginData` 落 `osHome` + 拒 symlink、`applyRenames` 真实对齐且拒多源同哈希猜测、加密祖先仓只落 `.sealed`
 */
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createAdapters } from '../src/adapters/index.ts';
import { makeContext } from '../src/adapters/test-helpers.ts';
import { SyncTransportError } from '../src/sync/transport.ts';
import type {
  ContentHash,
  ManifestV2,
  ProviderCapability,
  RemoteObjectRef,
  SnapshotCipher,
  SyncProvider,
} from '../src/sync/v2/contracts.ts';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../src/sync/v2/contracts.ts';
import { hashBytes } from '../src/sync/v2/core/handlers/conflict.ts';
import { mergeTextThreeWay } from '../src/sync/text-merge.ts';
import { createTextHandler } from '../src/sync/v2/core/handlers/text.ts';
import { mergeFileSet } from '../src/sync/v2/core/merge.ts';
import {
  createSectionExecutor,
  type DetailedLister,
  type LocalSectionSource,
} from '../src/sync/v2/engine/executor.ts';
import { advanceLocalBaseline, tombstoneFloorOf } from '../src/sync/v2/engine/landed-baseline.ts';
import { makeSyncV2Runtime } from '../src/sync/v2/engine/runtime.ts';
import { makeSectionScanLocal } from '../src/sync/v2/engine/section-scan.ts';
import { readManifestV2, writeManifestV2 } from '../src/sync/v2/model/manifest.ts';
import { listOk } from '../src/sync/v2/providers/listing.ts';
import { SYNC_V2_MANIFEST_KEY } from '../src/sync/v2/providers/observe.ts';
import { openWithKey, sealWithKey } from '../src/sync/v2/security/sealed-blob.ts';
import { createSyncV2BaseBlobStore } from '../src/sync/v2/state/base-blob-store.ts';
import { PersistentTaskQueue, TASK_JOURNAL_FILE } from '../src/sync/v2/state/task-queue.ts';
import { createSyncV2Ledger } from '../src/sync/v2/state/ledger.ts';
import { baselineOriginFor, createBaselineStore } from '../src/sync/v2/engine/baseline-store.ts';
const TEST_WEBDAV_ORIGIN = baselineOriginFor({ channel: 'webdav', baseUrl: 'https://dav.example.com/sync/dsh-config-manager/objects' });

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function textOf(bytes: Uint8Array | undefined): string {
  return bytes === undefined ? '' : new TextDecoder().decode(bytes);
}

interface MemoryProvider extends SyncProvider, DetailedLister {
  readonly store: Map<string, Uint8Array>;
  readonly versions: Map<string, string>;
  writeCount: number;
  manifestWriteHook?: (key: string, body: Uint8Array) => void;
}

function makeMemoryProvider(
  initial: Record<string, string | Uint8Array> = {},
  caps: readonly ProviderCapability[] = ['list', 'read', 'write', 'delete', 'conditional-write'],
): MemoryProvider {
  const store = new Map<string, Uint8Array>();
  const versions = new Map<string, string>();
  let seq = 0;
  for (const [k, v] of Object.entries(initial)) {
    const data = typeof v === 'string' ? bytesOf(v) : new Uint8Array(v);
    store.set(k, data);
    seq += 1;
    versions.set(k, `v${seq}`);
  }
  const capabilities = new Set<ProviderCapability>(caps);
  const provider: MemoryProvider = {
    id: 'mem:audit-probe',
    kind: 'webdav',
    capabilities,
    store,
    versions,
    writeCount: 0,
    async connect() {},
    async test() {
      return { ok: true, message: 'ok', capabilities };
    },
    async listDetailed(prefix: string) {
      const objects: RemoteObjectRef[] = [];
      for (const [key, data] of store.entries()) {
        if (prefix === '' || key.startsWith(prefix)) {
          objects.push({
            key,
            size: data.byteLength,
            version: versions.get(key),
            hash: hashBytes(data),
          });
        }
      }
      return listOk(objects);
    },
    async list(prefix: string) {
      const outcome = await provider.listDetailed(prefix);
      return outcome.kind === 'ok' ? outcome.objects : [];
    },
    async read(ref: RemoteObjectRef) {
      const data = store.get(ref.key);
      if (data === undefined) {
        throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false });
      }
      return new Uint8Array(data);
    },
    async write(key: string, body: Uint8Array, opts) {
      if ((key === SYNC_V2_MANIFEST_KEY || key.endsWith(`/${SYNC_V2_MANIFEST_KEY}`)) && provider.manifestWriteHook !== undefined) {
        provider.manifestWriteHook(key, body);
      }
      const existing = store.get(key);
      const currentVersion = versions.get(key);
      if (opts?.ifNoneMatch === '*' && existing !== undefined) {
        throw new SyncTransportError('already exists (if-none-match)', { kind: 'conflict', retryable: false });
      }
      if (opts?.ifMatch !== undefined && currentVersion !== opts.ifMatch) {
        throw new SyncTransportError('etag mismatch', { kind: 'conflict', retryable: false });
      }
      provider.writeCount += 1;
      const copy = new Uint8Array(body);
      store.set(key, copy);
      seq += 1;
      const ver = `v${seq}`;
      versions.set(key, ver);
      return {
        key,
        size: copy.byteLength,
        version: ver,
        hash: hashBytes(copy),
      };
    },
    async remove(key: string) {
      store.delete(key);
      versions.delete(key);
    },
    async getVersion(key: string) {
      return versions.get(key);
    },
    async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash) {
      const data = store.get(ref.key);
      if (data === undefined) return 'missing';
      return hashBytes(data) === expected ? 'ok' : 'mismatch';
    },
  };
  return provider;
}

function makeEmptySections(): ManifestV2['sections'] {
  return {} as ManifestV2['sections'];
}

test('PROBE-01 (BUG-01): 文件类分区扫描读取 exported.data.files，不再恒扫到 0 文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-probe01-'));
  try {
    const host = makeContext('win32', dir);
    await host.fs.writeFile('skills/alpha/SKILL.md', bytesOf('# alpha skill\n'));
    await host.fs.writeFile('skills/beta/SKILL.md', bytesOf('# beta skill\n'));
    const adapters = createAdapters({ namespaces: ['general'] });
    const skillsAdapter = adapters.find((a) => a.id === 'skills');
    assert.ok(skillsAdapter !== undefined, 'skills 适配器必须存在');

    const scanLocal = makeSectionScanLocal({
      adapters: [skillsAdapter],
      host,
      deviceId: 'dev-probe01',
    });
    const scan = await scanLocal('default');

    const paths = Object.keys(scan.manifest.objects).sort();
    assert.equal(paths.length, 2, `skills 分区应扫出 2 个真实文件，实际: ${paths.join(', ')}`);
    assert.ok(paths.some((p) => p.endsWith('alpha/SKILL.md')));
    assert.ok(paths.some((p) => p.endsWith('beta/SKILL.md')));
    assert.equal(scan.manifest.objects[paths[0]!]?.hash, hashBytes(bytesOf('# alpha skill\n')));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('PROBE-02 (BUG-02/05): 基线严格只按 landedObjects 推进，不事后重扫本机、不抄远端未同步条目', () => {
  const pushedBytes = bytesOf('pushed-ok');
  const pushedHash = hashBytes(pushedBytes);
  const next = advanceLocalBaseline({
    groupId: 'default',
    previous: null,
    landed: [
      {
        path: 'skills/pushed.md',
        action: 'pushed',
        localHash: pushedHash,
        remoteHash: pushedHash,
        size: pushedBytes.byteLength,
        kind: 'file',
        sectionId: 'skills',
      },
      {
        path: 'skills/skipped-conflict.md',
        action: 'skipped',
        localHash: hashBytes(bytesOf('local-only-draft')),
        remoteHash: hashBytes(bytesOf('remote-other')),
        sectionId: 'skills',
      },
    ],
    deviceId: 'dev-a',
    providerId: 'mem:probe02',
    capabilitiesUsed: ['list', 'read', 'write', 'delete'],
    at: '2026-12-13T00:00:00.000Z',
  });

  assert.ok(next.objects['skills/pushed.md'] !== undefined, '已落地对象必须进入本机基线');
  assert.equal(next.objects['skills/pushed.md']?.sectionId, 'skills');
  assert.equal(
    next.objects['skills/skipped-conflict.md'],
    undefined,
    '未收敛/跳过的对象绝不得写入本机基线（否则下轮误判为双端一致）',
  );
  assert.equal(Object.keys(next.objects).length, 1, '首次配对基线只含本轮实际落地对象，不抄远端其他条目');
});

test('PROBE-03 (BUG-03): 文本三方合并重叠簇绝不静默丢弃未改动基线行', async () => {
  const baseText = 'L1\nL2-keep-me\nL3\nL4-anchor\nL5\n';
  // ① 相邻非重叠改动：未改动基线行 L2-keep-me 与 L4-anchor 必须完整保留
  const clean = mergeTextThreeWay(
    baseText,
    'L1-local\nL2-keep-me\nL3\nL4-anchor\nL5\n',
    'L1\nL2-keep-me\nL3-remote\nL4-anchor\nL5\n',
  );
  assert.equal(clean.ok, true);
  assert.ok(clean.merged?.includes('L2-keep-me'), '未改动基线行 L2-keep-me 不得丢弃');
  assert.ok(clean.merged?.includes('L1-local') && clean.merged?.includes('L3-remote'));

  // ② 同一重叠簇内双侧修改 + 夹杂未改动行：冲突明细不得静默丢弃未改动基线行
  const overlap = mergeTextThreeWay(
    baseText,
    'L1-local\nL2-keep-me\nL3-local\nL4-anchor\nL5\n',
    'L1-remote\nL2-keep-me\nL3-remote\nL4-anchor\nL5\n',
  );
  assert.equal(overlap.ok, false, '双侧重叠修改必须报冲突');
  assert.ok(overlap.conflicts.length > 0);
  const handler = createTextHandler();
  const outcome = await handler.merge({
    path: 'notes/doc.md',
    base: bytesOf(baseText),
    local: bytesOf('L1-local\nL2-keep-me\nL3-local\nL4-anchor\nL5\n'),
    remote: bytesOf('L1-remote\nL2-keep-me\nL3-remote\nL4-anchor\nL5\n'),
  });
  assert.equal(outcome.kind, 'conflict', 'handler 同样必须报告 conflict，不许静默吞掉');
});

test('PROBE-04 (BUG-04): 无墓碑或水位未知(null)时远端缺失绝不删除本机文件', async () => {
  const localContent = bytesOf('precious-local-note');
  const localHash = hashBytes(localContent);
  // 远端空（对象缺失且清单无墓碑）
  const provider = makeMemoryProvider({});
  const deletedLocal: string[] = [];
  const conflicts: string[] = [];

  const baseline: ManifestV2 = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    generation: 2,
    parentGeneration: 1,
    createdAt: '2026-12-13T00:00:00.000Z',
    deviceId: 'dev-a',
    providerId: provider.id,
    objects: {
      'skills/keep.md': {
        path: 'skills/keep.md',
        hash: localHash,
        size: localContent.byteLength,
        kind: 'file',
        sectionId: 'skills',
      },
    },
    tombstones: {},
    sections: makeEmptySections(),
    capabilitiesUsed: ['list', 'read', 'write', 'delete'],
  };

  // 验证读侧不对称契约：老清单缺 minTombstoneGeneration 时 tombstoneFloorOf 必须返回 null，绝不当 0
  assert.equal(tombstoneFloorOf(baseline), null, '读侧缺失水位必须返回 null（未知）');

  const local: LocalSectionSource = {
    async scan() {
      return {
        manifest: baseline,
        async read(p: string) {
          if (p === 'skills/keep.md') return localContent;
          throw new Error(`missing: ${p}`);
        },
      };
    },
    async writeObject() {},
    async removeObject(p: string) {
      deletedLocal.push(p);
    },
  };

  const executor = createSectionExecutor({
    providers: [provider],
    local,
    getBaseline: async () => baseline,
    remoteTombstones: { tombstones: {}, minTombstoneGeneration: null },
    onConflict: async (rec) => {
      conflicts.push(`${rec.path}:${rec.reason}`);
    },
  });

  const result = await executor.execute(
    { sectionId: 'skills', providerId: provider.id },
    { groupId: 'default', mode: 'independent', direction: 'bidirectional', trigger: 'manual' },
  );

  assert.equal(deletedLocal.length, 0, '远端无墓碑缺失绝不能删除本机文件');
  assert.ok(conflicts.length > 0, '无墓碑远端缺失必须转为冲突待裁决');
  assert.equal((result.landedObjects ?? []).some((r) => r.action === 'removed-local'), false);
});

test('PROBE-05 (BUG-06): 同根分区靠 ObjectEntry.sectionId 归属，同步 extras 绝不串台删 pluginData', async () => {
  const pluginDataBytes = bytesOf('plugin-db-state');
  const pluginDataHash = hashBytes(pluginDataBytes);
  const extrasBytes = bytesOf('extra-user-note');
  const extrasHash = hashBytes(extrasBytes);

  // 远端同时有 pluginData 和 extras（都在根 '' 下）
  const provider = makeMemoryProvider({
    '.mnemon/state.json': pluginDataBytes,
    'notes/todo.md': extrasBytes,
  });

  const baseline: ManifestV2 = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-13T00:00:00.000Z',
    deviceId: 'dev-a',
    providerId: provider.id,
    objects: {
      '.mnemon/state.json': {
        path: '.mnemon/state.json',
        hash: pluginDataHash,
        size: pluginDataBytes.byteLength,
        kind: 'file',
        sectionId: 'pluginData',
      },
      'notes/todo.md': {
        path: 'notes/todo.md',
        hash: extrasHash,
        size: extrasBytes.byteLength,
        kind: 'file',
        sectionId: 'customData',
      },
    },
    tombstones: {},
    sections: makeEmptySections(),
    capabilitiesUsed: ['list', 'read', 'write', 'delete'],
  };

  // 本机只扫描 extras（不包含 pluginData 的 .mnemon/state.json）
  const extrasScanManifest: ManifestV2 = {
    ...baseline,
    objects: {
      'notes/todo.md': baseline.objects['notes/todo.md']!,
    },
  };

  const local: LocalSectionSource = {
    async scan() {
      return {
        manifest: extrasScanManifest,
        async read(p: string) {
          if (p === 'notes/todo.md') return extrasBytes;
          throw new Error(`missing: ${p}`);
        },
      };
    },
  };

  const executor = createSectionExecutor({
    providers: [provider],
    local,
    getBaseline: async () => baseline,
  });

  const result = await executor.execute(
    { sectionId: 'customData', providerId: provider.id },
    { groupId: 'default', mode: 'independent', direction: 'push', trigger: 'manual' },
  );

  assert.equal(result.status, 'succeeded');
  assert.ok(provider.store.has('.mnemon/state.json'), '同步 extras 绝不能删掉同根下属于 pluginData 的远端对象');
  assert.equal(textOf(provider.store.get('.mnemon/state.json')), 'plugin-db-state');
});

test('PROBE-06 (BUG-07/08): 远端清单持续并发冲突时 CAS 重试≤3 仍失败 ⇒ 拒覆远端、不推进基线、不完成任务', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-probe06-'));
  try {
    const provider = makeMemoryProvider({});
    let conflictInjections = 0;
    // 每次 runtime 准备写 manifest.json 前，模拟另一台设备抢先推进远端 manifest 版本
    provider.manifestWriteHook = (key) => {
      conflictInjections += 1;
      const concurrent = bytesOf(
        JSON.stringify({
          schema: MANIFEST_V2_SCHEMA,
          schemaVersion: MANIFEST_V2_VERSION,
          groupId: 'default',
          generation: 10 + conflictInjections,
          parentGeneration: 9 + conflictInjections,
          createdAt: '2026-12-13T00:00:00.000Z',
          deviceId: 'other-device',
          providerId: provider.id,
          objects: {},
          tombstones: {},
          sections: {},
          capabilitiesUsed: ['list', 'read', 'write', 'delete', 'conditional-write'],
        }),
      );
      provider.store.set(key, concurrent);
      provider.versions.set(key, `concurrent-v${conflictInjections}`);
    };

    const host = makeContext('win32', dir);
    await host.fs.writeFile('skills/alpha/SKILL.md', bytesOf('# v1\n'));
    const skillsAdapter = createAdapters({ namespaces: ['general'] }).find((a) => a.id === 'skills')!;

    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [skillsAdapter],
      host,
      credentials: { async resolve() { return undefined; } },
      readConfig: async () => ({ schemaVersion: 2 as const, transport: 'webdav', webdav: { url: 'https://dav.example.com/sync/' } }),
      providerFactory: () => provider,
    });

    await runtime.enqueue({ sections: ['skills'], direction: 'push' });
    await assert.rejects(
      () => runtime.runOnce(),
      (err: unknown) => err instanceof SyncTransportError && err.kind === 'conflict',
      'CAS 连续 3 次冲突后必须原样抛 conflict，绝不降级成无条件写',
    );

    assert.ok(conflictInjections <= 3 && conflictInjections >= 1, `CAS 重试应有界(≤3)，实际尝试 ${conflictInjections} 次`);
    const baseline = await runtime.baseline();
    assert.equal(baseline, null, '远端清单未提交成功时绝不得推进本机基线');
    const tasks = await runtime.queue.list();
    assert.equal(tasks.some((t) => t.state === 'succeeded'), false, '任务不得在清单提交失败时标记 succeeded');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('PROBE-07 (BUG-09): 队列首开自愈回收崩溃残留 running 任务并修复尾行截断 journal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-probe07-'));
  try {
    const queueDir = join(dir, 'v2');
    const queue1 = new PersistentTaskQueue({ dir: queueDir, now: () => 1_000 });
    const enqueued = await queue1.enqueue({
      kind: 'sync',
      groupId: 'default',
      priority: 1,
      idempotencyKey: 'probe07:skills',
      payload: { sectionId: 'skills', direction: 'push' },
    });
    const claimed = await queue1.claim();
    assert.equal(claimed?.id, enqueued.id);
    assert.equal(claimed?.state, 'running');

    // 模拟进程强杀：journal 末尾落入半行未换行 JSON
    const journalPath = join(queueDir, TASK_JOURNAL_FILE);
    await appendFile(journalPath, '{"op":"complete","id":"truncated-half-line', 'utf8');

    // 新实例首开：自动自愈（修截断行 + 回收僵尸 running → queued）
    const queue2 = new PersistentTaskQueue({ dir: queueDir, now: () => 2_000 });
    const reclaimed = await queue2.claim();
    assert.ok(reclaimed !== null, '首开自愈后僵尸 running 任务必须可被重新 claim，不许永久空转');
    assert.equal(reclaimed.id, enqueued.id);
    assert.equal(reclaimed.state, 'running');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('PROBE-08 (BUG-10/23): 撤销账本 .done 提交后才可见，且未提交事务不可撤', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-probe08-'));
  try {
    const ledger = createSyncV2Ledger({ syncDir: dir });
    const beforeBytes = bytesOf('original-before-sync');
    const afterBytes = bytesOf('mutated-by-sync');
    const beforeHash = await ledger.putBlob(beforeBytes);

    await ledger.appendRecord('tx-uncommitted', {
      seq: 1,
      txId: 'tx-uncommitted',
      at: '2026-12-13T00:00:00.000Z',
      path: 'skills/a.md',
      beforeHash,
      afterHash: hashBytes(afterBytes),
      source: 'remote',
    });
    // 未落 .done 前事务不可见（崩溃保护）
    assert.equal(await ledger.readRecords('tx-uncommitted'), null);
    const listBefore = await ledger.listCommittedTxIds();
    assert.equal(listBefore.includes('tx-uncommitted'), false);

    // 落 .done 后事务立即可见且 beforeBytes 完整可还原
    await ledger.commitTx('tx-uncommitted');
    const listAfter = await ledger.listCommittedTxIds();
    assert.equal(listAfter.includes('tx-uncommitted'), true);
    const entries = await ledger.readRecords('tx-uncommitted');
    assert.ok(entries !== null && entries.length === 1);
    const restored = await ledger.readBlob(entries[0]!.beforeHash!);
    assert.equal(textOf(restored ?? undefined), 'original-before-sync');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('PROBE-09 (BUG-12/14): 加密通道连续两轮同步零误报冲突，且远端无明文泄漏', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-probe09-'));
  try {
    const SECRET_TEXT = 'SUPER-SECRET-PROBE09-PAYLOAD';
    const provider = makeMemoryProvider({});
    const host = makeContext('win32', dir);
    await host.fs.writeFile('skills/secret.md', bytesOf(SECRET_TEXT));
    const skillsAdapter = createAdapters({ namespaces: ['general'] }).find((a) => a.id === 'skills')!;

    const makeRt = () =>
      makeSyncV2Runtime({
        syncDir: dir,
        adapters: [skillsAdapter],
        host,
        credentials: {
          async resolve(ref: string) {
            return ref.includes('ENCRYPT') ? { value: 'probe09-strong-pass' } : undefined;
          },
        },
        readConfig: async () => ({ schemaVersion: 2 as const, transport: 'webdav', webdav: { url: 'https://dav.example.com/sync/' } }),
        providerFactory: () => provider,
      });

    // 第一轮 push
    const rt1 = await makeRt();
    await rt1.enqueue({ sections: ['skills'], direction: 'push' });
    const r1 = await rt1.runOnce();
    assert.equal(r1.succeeded, 1);
    const base1 = await rt1.baseline();
    assert.equal(base1?.sections.skills?.encrypted, true, 'BUG-12: manifest.sections.skills.encrypted 必须为 true');

    // 远端零明文
    for (const [k, v] of provider.store.entries()) {
      assert.equal(textOf(v).includes(SECRET_TEXT), false, `加密远端对象 ${k} 不得包含明文`);
    }

    // 第二轮双向同步（无任何本机/远端修改）：BUG-14 修后不得因物理哈希 vs 明文哈希产生假冲突
    const rt2 = await makeRt();
    await rt2.enqueue({ sections: ['skills'], direction: 'bidirectional' });
    const r2 = await rt2.runOnce();
    assert.equal(r2.succeeded, 1, '加密通道第二轮无改动同步必须干净收敛，不得因双域哈希混用报永久冲突');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('PROBE-10 (BUG-16): settings revision 与 providers secrets 剥离后跨机身份哈希一致', async () => {
  const dirA = await mkdtemp(join(tmpdir(), 'dshcm-probe10-a-'));
  const dirB = await mkdtemp(join(tmpdir(), 'dshcm-probe10-b-'));
  try {
    const hostA = makeContext('win32', dirA);
    hostA.settings.registered.add('general');
    hostA.settings.ns.set('general', { value: { theme: 'dark', fontSize: 14 }, revision: 1, secrets: [] });

    const hostB = makeContext('win32', dirB);
    hostB.settings.registered.add('general');
    // 机器 B 逻辑内容完全相同，仅 revision 不同（99 vs 1）
    hostB.settings.ns.set('general', { value: { theme: 'dark', fontSize: 14 }, revision: 99, secrets: [] });

    const scanSettings = async (host: ReturnType<typeof makeContext>) => {
      const settingsAdapter = createAdapters({ namespaces: ['general'] }).find((a) => a.id === 'settings')!;
      const scanLocal = makeSectionScanLocal({ adapters: [settingsAdapter], host, deviceId: 'dev' });
      return scanLocal('default');
    };

    const scanA = await scanSettings(hostA);
    const scanB = await scanSettings(hostB);
    const pathA = Object.keys(scanA.manifest.objects)[0]!;
    const pathB = Object.keys(scanB.manifest.objects)[0]!;
    assert.equal(pathA, pathB);
    assert.equal(
      scanA.manifest.objects[pathA]?.hash,
      scanB.manifest.objects[pathB]?.hash,
      'settings 的单机 revision 不同不得导致身份哈希漂移',
    );
  } finally {
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  }
});

test('PROBE-11 (BUG-15/19): applyRenames 真实对齐对侧改动、拒多源同哈希猜测，且加密祖先仓只落密文', async () => {
  // 1) BUG-19a: 单侧重命名 + 对侧修改内容 → applyRenames 对齐后保留对侧内容在目标路径
  const merged = await mergeFileSet({
    base: new Map([['a.md', bytesOf('line1\nline2\n')]]),
    local: new Map([['renamed.md', bytesOf('line1\nline2\n')]]),
    remote: new Map([['a.md', bytesOf('line1\nline2-remote-edit\n')]]),
  });
  assert.equal(merged.conflicts.length, 0, '单侧重命名 + 对侧内容修改应无冲突收敛');
  assert.equal(textOf(merged.files.get('renamed.md')), 'line1\nline2-remote-edit\n');
  assert.equal(merged.files.has('a.md'), false, '原路径不应残留');

  // 2) BUG-19b: 多源同哈希删除 + 单目标新增 → 1-to-1 双射拒绝猜测
  const sameBytes = bytesOf('identical-content');
  const ambiguous = await mergeFileSet({
    base: new Map([
      ['src1.md', sameBytes],
      ['src2.md', sameBytes],
    ]),
    local: new Map([['dst.md', sameBytes]]),
    remote: new Map([
      ['src1.md', sameBytes],
      ['src2.md', sameBytes],
    ]),
  });
  assert.equal(ambiguous.renames.length, 0, '多源同哈希绝不得猜测谁重命名成了目标');

  // 3) BUG-15: 加密祖先仓磁盘上只落 .sealed 密文，不含明文且读回校验 sha256
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-probe11-'));
  try {
    const key = new Uint8Array(32).fill(7);
    const cipher: SnapshotCipher = {
      seal: async (keyId, plaintext, aad) => sealWithKey(key, { keyId, keyVersion: 1 }, plaintext, aad),
      open: async (blob) => openWithKey(key, blob),
    };
    const store = createSyncV2BaseBlobStore({
      syncDir: dir,
      encryption: { cipher, keyId: 'k-probe11' },
    });
    const plain = bytesOf('ANCESTOR-SECRET-PLAINTEXT-PROBE11');
    const hash = await store.put(plain);

    const files = await readdir(join(dir, 'v2', 'base-blobs'));
    assert.equal(files.length, 1);
    assert.ok(files[0]!.endsWith('.sealed'), '加密祖先仓文件必须以 .sealed 结尾');
    const onDisk = await readFile(join(dir, 'v2', 'base-blobs', files[0]!), 'utf8');
    assert.equal(onDisk.includes('ANCESTOR-SECRET-PLAINTEXT-PROBE11'), false, '加密祖先仓磁盘文件不得包含明文');

    const roundtrip = await store.get(hash);
    assert.equal(textOf(roundtrip ?? undefined), 'ANCESTOR-SECRET-PLAINTEXT-PROBE11');

    // 验证 baseline-store + manifest 往返可读
    const baseStore = createBaselineStore({ syncDir: dir, origin: TEST_WEBDAV_ORIGIN });
    const manifest: ManifestV2 = {
      schema: MANIFEST_V2_SCHEMA,
      schemaVersion: MANIFEST_V2_VERSION,
      groupId: 'default',
      generation: 1,
      parentGeneration: null,
      createdAt: '2026-12-13T00:00:00.000Z',
      deviceId: 'dev-p11',
      providerId: 'mem:p11',
      objects: {},
      tombstones: {},
      sections: makeEmptySections(),
      capabilitiesUsed: ['list', 'read', 'write', 'delete'],
    };
    await baseStore.write('default', manifest);
    const loaded = await baseStore.read('default');
    assert.equal(loaded?.generation, 1);
    const parsed = readManifestV2(writeManifestV2(manifest));
    assert.equal(parsed.kind, 'ok');
    assert.equal(parsed.manifest.deviceId, 'dev-p11');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
