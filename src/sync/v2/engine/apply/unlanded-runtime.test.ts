/**
 * Sync v2 未落地台账的运行时接线测试（issue 178）。
 *
 * 用真运行时 + 失败观测证明：一轮失败后 `<syncDir>/v2/unlanded.json` 真的落下该分区与轮数，
 * 面板侧读到的「基线过期」证据不是空想。
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { HostContext } from '../../../../core/types.ts';
import type { SectionId } from '../../../../schema/types.ts';
import type {
  ContentHash,
  ManifestV2,
  ObjectEntry,
  ObjectPath,
  ProviderCapability,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../../contracts.ts';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../../contracts.ts';
import { hashBytes } from '../../core/handlers/conflict.ts';
import { SyncTransportError } from '../../../transport.ts';
import type { LocalSectionSource } from '../executor.ts';
import { makeSyncV2Runtime } from '../runtime.ts';
import { readV2UnlandedLedger } from '../../state/unlanded-store.ts';

const BODY = new TextEncoder().encode('{"a":1}');
const BODY_HASH: ContentHash = hashBytes(BODY);

function localSource(): LocalSectionSource {
  const entry: ObjectEntry = { path: 'settings/a.json', hash: BODY_HASH, size: BODY.byteLength, kind: 'file' };
  const manifest: ManifestV2 = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'local',
    providerId: 'local',
    deviceId: 'device-a',
    createdAt: '2026-12-04T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects: { [entry.path]: entry },
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read'],
  };
  return {
    async scan(_section: SectionId) {
      return {
        manifest,
        async read(path: ObjectPath): Promise<Uint8Array> {
          if (path !== entry.path) throw new Error(`unexpected path ${path}`);
          return BODY;
        },
      };
    },
  };
}

function stubProvider(): SyncProvider {
  const capabilities: ReadonlySet<ProviderCapability> = new Set(['list', 'read']);
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities,
    async connect() { return; },
    async test(): Promise<ProviderProbeResult> { return { ok: true, message: 'ok', capabilities }; },
    async list(_prefix: string): Promise<RemoteObjectRef[]> { return []; },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false });
    },
    async write(key: string): Promise<RemoteObjectRef> { return { key }; },
    async remove(): Promise<void> { return; },
    async getVersion(): Promise<string | undefined> { return undefined; },
    async checkIntegrity(): Promise<'ok'> { return 'ok'; },
  } as SyncProvider;
}

test('runtime writes v2/unlanded.json when a section fails to land (178)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-unlanded-runtime-'));
  try {
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => stubProvider(),
      observerFactory: () => ({
        capabilities: () => ['list', 'read'],
        observe: async () => {
          throw new SyncTransportError('provider request failed: ECONNRESET', { kind: 'network', retryable: true });
        },
      }),
      local: localSource(),
    });
    await runtime.enqueue({ sections: ['settings'] });
    const report = await runtime.runOnce();
    assert.equal(report.retried, 1, '可重试观测失败进入重试');
    assert.equal(report.succeeded, 0);

    const ledger = await readV2UnlandedLedger(dir);
    assert.equal(ledger.kind, 'ok', '一轮失败必须留下 v2 未落地台账');
    if (ledger.kind === 'ok') {
      assert.deepEqual(ledger.snapshot.unlandedSections, ['settings']);
      assert.deepEqual(ledger.snapshot.unlandedRounds, { settings: 1 });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
