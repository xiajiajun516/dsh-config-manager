/**
 * 观测装配层测试（Wave 7）。
 *
 * 各通道的观测器共用 `observeRemote` 与 `detectSealedBlob`；这里单独钉住三件事：
 * 密文识别只认完整形状、能力位派生只报观测相关的位、缺 `list` 能力时不假装观测过。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { detectSealedBlob, observerCapabilitiesOf, observeRemote } from './observe.ts';
import type { ObjectListOutcome } from './listing.ts';
import { encodeText } from './http.ts';
import type { ProviderCapability } from '../contracts.ts';
import { SyncObservationError, SyncTransportError } from '../../transport.ts';

test('detectSealedBlob：完整形状才算密文，版本不认识就不算', () => {
  const good = {
    format: 'dcm-sync-sealed',
    formatVersion: 1,
    keyId: 'k1',
    keyVersion: 1,
    nonce: 'AAAAAAAAAAAAAAAA',
    ciphertext: 'AAAA',
  };
  assert.equal(detectSealedBlob(encodeText(JSON.stringify(good)))?.keyId, 'k1');

  const futureVersion = { ...good, formatVersion: 2 };
  assert.equal(detectSealedBlob(encodeText(JSON.stringify(futureVersion))), undefined);

  const noCiphertext = { ...good, ciphertext: '' };
  assert.equal(detectSealedBlob(encodeText(JSON.stringify(noCiphertext))), undefined);

  assert.equal(detectSealedBlob(encodeText('{"format":"dcm-sync-sealed"}')), undefined);
  assert.equal(detectSealedBlob(new Uint8Array()), undefined);
});

test('observerCapabilitiesOf：只报观测相关的位，按固定顺序', () => {
  const provider = {
    capabilities: new Set<ProviderCapability>(['write', 'delete', 'list', 'read', 'object-version']),
  };
  assert.deepEqual(observerCapabilitiesOf(provider), ['list', 'read', 'object-version']);

  const narrow = { capabilities: new Set<ProviderCapability>(['read']) };
  assert.deepEqual(observerCapabilitiesOf(narrow), ['read']);
});

test('缺 list 能力：直接 unsupported，一个远端调用都不发', async () => {
  const calls: string[] = [];
  const source = {
    id: 'fake:no-list',
    async listDetailed(): Promise<ObjectListOutcome> {
      calls.push('list');
      return { kind: 'ok', objects: [] };
    },
    async read(): Promise<Uint8Array> {
      calls.push('read');
      return new Uint8Array();
    },
  };
  const observation = await observeRemote({ source, capabilities: ['read'] });

  assert.deepEqual(observation, { status: 'corrupt', reason: 'unsupported' });
  assert.deepEqual(calls, [], 'no capability means no remote work');
});

test('Phase 1.2：v2 空仓但同通道存在 v1 活跃快照 ⇒ 返回 v1-remote-active 而非 not-found', async () => {
  const { SyncTransportError } = await import('../../transport.ts');
  const source = {
    id: 'fake:empty-v2',
    async listDetailed(): Promise<ObjectListOutcome> {
      return { kind: 'missing' };
    },
    async read(): Promise<Uint8Array> {
      throw new SyncTransportError('missing', { kind: 'notfound', retryable: false });
    },
  };

  const activeObs = await observeRemote({
    source,
    capabilities: ['list', 'read'],
    hasActiveV1Remote: async () => true,
  });
  assert.deepEqual(activeObs, { status: 'missing', reason: 'v1-remote-active', objects: [] });

  const fallbackObs = await observeRemote({
    source,
    capabilities: ['list', 'read'],
    hasActiveV1Remote: async () => {
      throw new Error('probe failed');
    },
  });
  assert.deepEqual(fallbackObs, { status: 'missing', reason: 'not-found', objects: [] });
});

test('S-11：观测 401/403 抛结构化 auth/permission 错误，不折成 corrupt/unparsable', async () => {
  const throwingSource = (error: unknown) => ({
    id: 'fake:auth-error',
    async listDetailed(): Promise<ObjectListOutcome> {
      throw error;
    },
    async read(): Promise<Uint8Array> {
      return new Uint8Array();
    },
  });
  for (const [status, expected] of [[401, 'auth'], [403, 'permission']] as const) {
    const error = new SyncTransportError(`http ${status}`, { kind: 'auth', retryable: false, status });
    await assert.rejects(
      () => observeRemote({ source: throwingSource(error), capabilities: ['list', 'read'] }),
      (thrown: unknown) => {
        assert.ok(thrown instanceof SyncObservationError);
        assert.equal(thrown.observation.kind, expected);
        assert.equal(thrown.observation.retryable, false);
        assert.equal(/corrupt|unparsable/i.test(thrown.message), false);
        return true;
      },
    );
  }
});

test('ADR-007：协议类观测错误保持 protocol + 不可重试', async () => {
  const error = new SyncTransportError('chunk pointer bad', {
    kind: 'protocol',
    retryable: false,
    code: 'chunk-pointer-invalid',
  });
  await assert.rejects(
    () =>
      observeRemote({
        source: {
          id: 'fake:protocol-error',
          async listDetailed(): Promise<ObjectListOutcome> {
            throw error;
          },
          async read(): Promise<Uint8Array> {
            return new Uint8Array();
          },
        },
        capabilities: ['list', 'read'],
      }),
    (thrown: unknown) => {
      assert.ok(thrown instanceof SyncObservationError);
      assert.equal(thrown.observation.kind, 'protocol');
      assert.equal(thrown.observation.code, 'chunk-pointer-invalid');
      assert.equal(thrown.observation.retryable, false);
      return true;
    },
  );
});

test('issue #213：列表说集合缺失、清单却能读出 → 矛盾观测 fail-closed 成 corrupt，不返回 ok+空对象', async () => {
  const manifest = JSON.stringify({
    schema: 'dsh-sync-manifest',
    schemaVersion: 2,
    groupId: 'group-golden',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-03T00:00:00.000Z',
    deviceId: 'device-a',
    providerId: 'webdav:http://dav.test/dsh/',
    objects: {},
    tombstones: {},
    sections: {},
    capabilitiesUsed: [],
  });
  const observation = await observeRemote({
    source: {
      id: 'fake:listing-missing-manifest-present',
      async listDetailed(): Promise<ObjectListOutcome> {
        return { kind: 'missing' };
      },
      async read(): Promise<Uint8Array> {
        return encodeText(manifest);
      },
    },
    capabilities: ['list', 'read'],
  });
  assert.equal(observation.status, 'corrupt');
  assert.equal(observation.manifest, undefined);
  assert.deepEqual(observation.objects, []);
});
