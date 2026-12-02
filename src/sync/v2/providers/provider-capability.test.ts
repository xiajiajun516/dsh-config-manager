/**
 * 能力诚实性测试（WS-C）。
 *
 * 这一组测试守的是判据而不是实现细节：provider 声明的每一条 `ProviderCapability`
 * 都必须能在真实方法里找到对应行为；声明之外的通道**一律**不得静默成功
 * （§6.2「能力集里没有的项，方法必须返回 unsupported / 抛 SyncTransportError，
 * 不得静默成功」，R-06 的假成功窗口正是从这里漏出去的）。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { ProviderCapability, SyncProvider } from '../contracts.ts';
import { isSyncTransportError } from '../../transport.ts';
import { createProvider } from './provider-factory.ts';
import type { ProviderSpec } from './provider-factory.ts';
import type { ProviderHttpFn, ProviderHttpResponse } from './http.ts';

/** 永不返回响应的桩（未声明能力的用例本就不该发出请求）。 */
const forbiddenHttp: ProviderHttpFn = async () => {
  throw new Error('未声明能力的方法不应发出网络请求');
};

/** 极简 404 桩。 */
const notFoundHttp: ProviderHttpFn = async (req) => ({
  status: 404,
  headers: {},
  body: new Uint8Array(),
  url: req.url,
});

/** 构造期公共注入。 */
function base(options: { request?: ProviderHttpFn } = {}): { request: ProviderHttpFn } {
  return { request: options.request ?? forbiddenHttp };
}

/** 能力集 → 排序后的数组（比较不受插入顺序影响）。 */
function capsOf(provider: SyncProvider): string[] {
  return [...provider.capabilities].sort();
}

/** 断言抛出的错误带指定 code。 */
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(promise, (err: unknown) => {
    assert.ok(isSyncTransportError(err), `期望 SyncTransportError，实际：${String(err)}`);
    assert.equal(err.code, code, `错误码不符：${String(err.code)}`);
    return true;
  });
}

test('六个通道的能力声明与实现真相一致', () => {
  const workdir = mkdtempSync(join(tmpdir(), 'ws-c-caps-'));
  try {
    const git = createProvider({ kind: 'git', workdir, exec: async () => ({ stdout: '', stderr: '', code: 0 }) });
    const webdav = createProvider({ kind: 'webdav', baseUrl: 'http://127.0.0.1:1/dav/', ...base() });
    const s3 = createProvider({
      kind: 's3',
      provider: 's3',
      bucket: 'bucket-a',
      region: 'us-east-1',
      accessKeyId: 'AK',
      credentials: { getSecretAccessKey: async () => 'SK' },
      ...base({ request: notFoundHttp }),
    });
    const gist = createProvider({
      kind: 'gist',
      gistId: 'abc123',
      credentials: { getToken: async () => 'token' },
      ...base({ request: notFoundHttp }),
    });
    const github = createProvider({
      kind: 'github-rest',
      owner: 'o',
      repo: 'r',
      credentials: { getToken: async () => 'token' },
      ...base({ request: notFoundHttp }),
    });
    const rest = createProvider({ kind: 'rest', baseUrl: 'http://127.0.0.1:1/objects', ...base() });

    assert.deepEqual(capsOf(git), ['delete', 'list', 'object-version', 'read', 'write']);
    assert.deepEqual(capsOf(webdav), [
      'conditional-write',
      'delete',
      'list',
      'object-version',
      'read',
      'write',
    ]);
    // S3（AWS 方言）etag 条件写真实存在，故声明
    assert.deepEqual(capsOf(s3), [
      'conditional-write',
      'delete',
      'list',
      'object-version',
      'read',
      'write',
    ]);
    // gist 没有对象级版本、也不做条件写：只声明 4 项
    assert.deepEqual(capsOf(gist), ['delete', 'list', 'read', 'write']);
    // Contents API 的 blob sha 就是对象级版本 ⇒ 可诚实声明 conditional-write
    assert.deepEqual(capsOf(github), [
      'conditional-write',
      'delete',
      'list',
      'object-version',
      'read',
      'write',
    ]);
    // 没配 listUrl / 未开启条件写的 REST：只有最小 4 项
    assert.deepEqual(capsOf(rest), ['delete', 'object-version', 'read', 'write']);
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});

test('所有通道都不声明未实现的原子批量 / 范围读 / 断点续传 / 加密', () => {
  const workdir = mkdtempSync(join(tmpdir(), 'ws-c-caps2-'));
  const unimplemented: ProviderCapability[] = ['atomic-batch', 'range-read', 'resumable', 'encryption'];
  try {
    const specs: ProviderSpec[] = [
      { kind: 'git', workdir, exec: async () => ({ stdout: '', stderr: '', code: 0 }) },
      { kind: 'webdav', baseUrl: 'http://127.0.0.1:1/dav/', ...base() },
      {
        kind: 's3',
        provider: 's3',
        bucket: 'bucket-a',
        region: 'us-east-1',
        accessKeyId: 'AK',
        credentials: { getSecretAccessKey: async () => 'SK' },
        ...base({ request: notFoundHttp }),
      },
      {
        kind: 'gist',
        gistId: 'abc123',
        credentials: { getToken: async () => 'token' },
        ...base({ request: notFoundHttp }),
      },
      {
        kind: 'github-rest',
        owner: 'o',
        repo: 'r',
        credentials: { getToken: async () => 'token' },
        ...base({ request: notFoundHttp }),
      },
      { kind: 'rest', baseUrl: 'http://127.0.0.1:1/objects', ...base() },
    ];
    for (const spec of specs) {
      const provider = createProvider(spec);
      for (const capability of unimplemented) {
        assert.equal(
          provider.capabilities.has(capability),
          false,
          `${provider.kind} 不应声明 ${capability}`,
        );
      }
    }
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});

test('未声明 conditional-write 的通道收到 ifMatch 时明确拒绝，不静默成功', async () => {
  const workdir = mkdtempSync(join(tmpdir(), 'ws-c-caps3-'));
  try {
    const git = createProvider({
      kind: 'git',
      workdir,
      exec: async () => ({ stdout: '', stderr: '', code: 0 }),
    });
    // git 的 CAS 只在分支 ref 级，不是对象级 ⇒ 删除不接条件，直接报能力边界
    await expectCode(git.remove('a.txt', { ifMatch: 'deadbeef' }), 'provider-unsupported');

    const gist = createProvider({
      kind: 'gist',
      gistId: 'abc123',
      credentials: { getToken: async () => 'token' },
      ...base({ request: notFoundHttp }),
    });
    await expectCode(gist.remove('a.txt', { ifMatch: 'v1' }), 'provider-unsupported');
    // gist 没有对象级版本：如实返回 undefined，而不是拿 updated_at 冒充
    await gist.connect();
    assert.equal(await gist.getVersion('a.txt'), undefined);

    // REST 未配置 listUrl ⇒ 没有 list 能力，必须报 unsupported 而不是返回空数组
    const rest = createProvider({ kind: 'rest', baseUrl: 'http://127.0.0.1:1/objects', ...base() });
    await expectCode(rest.list(''), 'provider-unsupported');
    // 同一通道收到条件删也必须拒绝（删除不可逆）
    await expectCode(rest.remove('a.txt', { ifMatch: 'v1' }), 'provider-unsupported');
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});

test('REST 声明 conditional-write 时条件头才真正下发', async () => {
  const seen: Array<Record<string, string>> = [];
  const request: ProviderHttpFn = async (req): Promise<ProviderHttpResponse> => {
    seen.push({ ...(req.headers ?? {}) });
    return { status: 200, headers: { ETag: 'v2' }, body: new Uint8Array(), url: req.url };
  };
  const rest = createProvider({
    kind: 'rest',
    baseUrl: 'http://127.0.0.1:1/objects',
    listUrl: 'http://127.0.0.1:1/objects.json',
    conditionalWrite: true,
    request,
  });
  assert.ok(rest.capabilities.has('conditional-write'));
  const ref = await rest.write('a.txt', new TextEncoder().encode('hi'), { ifMatch: 'v1' });
  assert.equal(ref.version, 'v2');
  const headers = seen[0] ?? {};
  assert.equal(headers['if-match'], '"v1"', 'If-Match 必须按 entity-tag 语法回填引号');
});
