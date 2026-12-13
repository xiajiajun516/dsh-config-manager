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
