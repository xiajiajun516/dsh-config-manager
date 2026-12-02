/**
 * provider 工厂 + 降级路径测试（WS-C）。
 *
 * 这里专门钉 R-06 的**降级路径**：当通道没声明 `conditional-write` 时，
 * 协调层不得假设「写就安全了」，必须切到 write-guard 的「单写者 + 版本复核」并如实提示。
 * 这条测试就是替 §11.2 D-6/B1「所有写路径必带 expectedCurrentHash 或 ifMatch」兜底。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { isSyncTransportError } from '../../transport.ts';
import type { ProviderKind } from '../contracts.ts';
import {
  capabilityDiff,
  createProvider,
  createProviderRequiring,
  isProviderKind,
  PROVIDER_KINDS,
} from './provider-factory.ts';
import type { ProviderSpec } from './provider-factory.ts';
import { DEGRADED_WRITE_MODE, resolveMirrorWriteStrategy } from './write-guard.ts';

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

/** 六个通道各一份最小可用 spec（不触网：工厂只构造，不发请求）。 */
function specFor(kind: ProviderKind): ProviderSpec {
  switch (kind) {
    case 'git':
      return { kind: 'git', workdir: 'D:/tmp/work-repo', remote: '' };
    case 'webdav':
      return { kind: 'webdav', baseUrl: 'https://dav.example.com/dsh/' };
    case 's3':
      return {
        kind: 's3',
        provider: 's3',
        bucket: 'bucket-a',
        region: 'us-east-1',
        endpoint: 'https://s3.example.com',
        accessKeyId: 'AKIAEXAMPLE',
        credentials: { getSecretAccessKey: async () => 'secret' },
      };
    case 'gist':
      return { kind: 'gist', gistId: 'abcdef123456', credentials: { getToken: async () => 'ghp_example' } };
    case 'github-rest':
      return {
        kind: 'github-rest',
        owner: 'o',
        repo: 'r',
        credentials: { getToken: async () => 'ghp_example' },
      };
    case 'rest':
      return { kind: 'rest', baseUrl: 'https://rest.example.com/objects', listUrl: 'https://rest.example.com/list' };
  }
}

test('每个 kind 都能构造，且 kind 回填正确、能力集非空', () => {
  for (const kind of PROVIDER_KINDS) {
    const provider = createProvider(specFor(kind));
    assert.equal(provider.kind, kind);
    assert.ok(provider.capabilities.size > 0, `${kind} 必须至少声明一种能力`);
    assert.equal(provider.capabilities.has('list'), true, `${kind} 都必须能列出对象（三态）`);
  }
});

test('REST 通道的能力随配置变化：没配 listUrl 就不声明 list，绝不虚报', () => {
  const noList = createProvider({ kind: 'rest', baseUrl: 'https://rest.example.com/objects' });
  assert.equal(noList.capabilities.has('list'), false);
  assert.deepEqual([...noList.capabilities].sort(), ['delete', 'object-version', 'read', 'write']);

  const withList = createProvider({
    kind: 'rest',
    baseUrl: 'https://rest.example.com/objects',
    listUrl: 'https://rest.example.com/list',
  });
  assert.equal(withList.capabilities.has('list'), true);
});

test('工厂不注入能力：构造出来的能力集与各 provider 自述完全一致', () => {
  const gist = createProvider({ kind: 'gist', gistId: 'abcdef123456', credentials: { getToken: async () => 't' } });
  assert.equal(gist.capabilities.has('conditional-write'), false, 'gist 没有对象级条件写');
  assert.equal(gist.capabilities.has('object-version'), false);

  const s3Oss = createProvider({
    kind: 's3',
    provider: 'oss',
    bucket: 'bucket-b',
    region: 'oss-cn-hangzhou',
    accessKeyId: 'AKIAEXAMPLE',
    credentials: { getSecretAccessKey: async () => 'secret' },
  });
  assert.equal(s3Oss.capabilities.has('conditional-write'), false, 'OSS 方言只有 forbid-overwrite');

  const git = createProvider({ kind: 'git', workdir: 'D:/tmp/work-repo', remote: '' });
  assert.equal(git.capabilities.has('conditional-write'), false, 'git 的 CAS 在 ref 级，不在对象级');
});

test('能力差集如实：缺项进 missing，不做「差不多能用」替换', () => {
  const gist = createProvider({ kind: 'gist', gistId: 'abcdef123456', credentials: { getToken: async () => 't' } });
  const diff = capabilityDiff(gist, ['list', 'read', 'conditional-write', 'object-version']);
  assert.deepEqual(diff.satisfied, ['list', 'read']);
  assert.deepEqual(diff.missing, ['conditional-write', 'object-version']);
});

test('R-06 降级路径：缺 conditional-write 时切单写者 + 版本复核，并不自称已保护并发', () => {
  const gist = createProvider({ kind: 'gist', gistId: 'abcdef123456', credentials: { getToken: async () => 't' } });
  const strategy = resolveMirrorWriteStrategy(gist.capabilities);
  assert.equal(strategy.kind, 'degraded');
  if (strategy.kind !== 'degraded') return;
  assert.equal(strategy.mode, DEGRADED_WRITE_MODE);
  assert.match(strategy.notice, /concurrent/iu, '提示必须明说并发保护的真实边界');
  assert.match(strategy.notice, /afterwards/u, '必须承认只能事后发现，不能自称阻止覆盖');

  const webdav = createProvider({ kind: 'webdav', baseUrl: 'https://dav.example.com/dsh/' });
  assert.equal(resolveMirrorWriteStrategy(webdav.capabilities).kind, 'conditional');
});

test('createProviderRequiring 在缺能力时抛 provider-unsupported；未知 kind 抛配置错', async () => {
  assert.throws(
    () =>
      createProviderRequiring(
        { kind: 'gist', gistId: 'abcdef123456', credentials: { getToken: async () => 't' } },
        ['conditional-write'],
      ),
    (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'provider-unsupported');
      assert.equal(err.kind, 'config');
      return true;
    },
  );

  assert.throws(
    () => createProvider({ kind: 'ftp' } as unknown as ProviderSpec),
    (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'provider-kind-unknown');
      return true;
    },
  );

  assert.equal(isProviderKind('github-rest'), true);
  assert.equal(isProviderKind('ftp'), false);
  void enc;
});
