/**
 * 受保护写入 / 降级路径测试（R-06）。
 *
 * R-06 的病灶是「条件写方言差异留下假成功窗口」：通道做不到 CAS 却表现得像做到了。
 * 这里用内存版 provider 把三条边界钉死：
 *   1. 声明了 `conditional-write` 且拿得到版本令牌 ⇒ 必须真带 `ifMatch`；
 *   2. 没声明 ⇒ 必须走「单写者 + 写后复核」，并且 notice 必须承认不防并发；
 *   3. 任何一条路径上「远端被改过」都要变成 conflict，不能变成成功。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  ContentHash,
  IntegrityVerdict,
  ProviderCapability,
  ProviderKind,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { isSyncTransportError, SyncTransportError } from '../../transport.ts';
import {
  DEGRADED_WRITE_MODE,
  DEGRADED_WRITE_NOTICE,
  removeGuarded,
  resolveMirrorWriteStrategy,
  writeGuarded,
} from './write-guard.ts';

/** 内存对象条目。 */
interface MemoryEntry {
  bytes: Uint8Array;
  version: string;
}

/** 内存 provider：可配置能力集、是否回版本、写后是否被第三方改。 */
interface MemoryProvider extends SyncProvider {
  readonly store: Map<string, MemoryEntry>;
  /** 记录每次 write 收到的条件参数（用于断言「真带 ifMatch」）。 */
  readonly writeOpts: Array<{ ifMatch?: string; ifNoneMatch?: string } | undefined>;
  /** 写入后是否模拟「第三方又改了一次」（用来自证写后复核有效）。 */
  collideOnWrite: boolean;
  /** 删除后是否模拟「其实没删掉」。 */
  ignoreDelete: boolean;
}

/** 构造内存 provider。 */
function memoryProvider(options: {
  capabilities: ProviderCapability[];
  returnVersion?: boolean;
}): MemoryProvider {
  const store = new Map<string, MemoryEntry>();
  const writeOpts: Array<{ ifMatch?: string; ifNoneMatch?: string } | undefined> = [];
  let counter = 0;
  const provider: MemoryProvider = {
    id: 'memory:test',
    kind: 'rest' as ProviderKind,
    capabilities: new Set<ProviderCapability>(options.capabilities),
    store,
    writeOpts,
    collideOnWrite: false,
    ignoreDelete: false,
    async connect(): Promise<void> {},
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'memory', capabilities: provider.capabilities };
    },
    async list(): Promise<RemoteObjectRef[]> {
      return [...store.keys()].map((key) => ({ key }));
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const entry = store.get(ref.key);
      if (entry === undefined) {
        throw new SyncTransportError(`对象不存在：${ref.key}`, { kind: 'notfound', retryable: false });
      }
      return entry.bytes;
    },
    async write(key, body, opts): Promise<RemoteObjectRef> {
      writeOpts.push(opts);
      counter += 1;
      const current = store.get(key);
      if (opts?.ifNoneMatch === '*' && current !== undefined) {
        throw new SyncTransportError('已存在', { kind: 'conflict', retryable: false, status: 412 });
      }
      if (opts?.ifMatch !== undefined && current?.version !== opts.ifMatch) {
        throw new SyncTransportError('版本不符', { kind: 'conflict', retryable: false, status: 412 });
      }
      const version = `v${counter}`;
      store.set(key, { bytes: body, version });
      if (provider.collideOnWrite) {
        // 模拟第三方在复核之前又写了一次（版本与内容都变）
        counter += 1;
        store.set(key, { bytes: new TextEncoder().encode('intruder'), version: `v${counter}` });
      }
      const ref: RemoteObjectRef = { key, size: body.byteLength };
      if (options.returnVersion !== false) ref.version = version;
      return ref;
    },
    async remove(key, opts): Promise<void> {
      if (provider.ignoreDelete) return;
      const current = store.get(key);
      if (current === undefined) return;
      if (opts?.ifMatch !== undefined && current.version !== opts.ifMatch) {
        throw new SyncTransportError('版本不符', { kind: 'conflict', retryable: false, status: 412 });
      }
      store.delete(key);
    },
    async getVersion(key): Promise<string | undefined> {
      if (options.returnVersion === false) return undefined;
      return store.get(key)?.version;
    },
    async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict> {
      const entry = store.get(ref.key);
      if (entry === undefined) return 'missing';
      return hashBytes(entry.bytes) === expected ? 'ok' : 'mismatch';
    },
  };
  return provider;
}

/** 断言是带 code 的冲突错误。 */
function isConflict(err: unknown): boolean {
  return isSyncTransportError(err) && err.kind === 'conflict';
}

test('策略判定只看能力集：有 conditional-write 才允许 CAS', () => {
  assert.deepEqual(resolveMirrorWriteStrategy(new Set(['conditional-write'])), {
    kind: 'conditional',
    capability: 'conditional-write',
    notice: null,
  });
  const degraded = resolveMirrorWriteStrategy(new Set(['list', 'read', 'write']));
  assert.equal(degraded.kind, 'degraded');
  assert.equal(degraded.mode, DEGRADED_WRITE_MODE);
  assert.equal(degraded.notice, DEGRADED_WRITE_NOTICE);
});

test('条件写路径真的带 ifMatch，且不提示降级', async () => {
  const provider = memoryProvider({ capabilities: ['read', 'write', 'conditional-write', 'object-version'] });
  const body = new TextEncoder().encode('payload');
  await provider.write('a.json', new TextEncoder().encode('old'));
  const expected: ContentHash = hashBytes(new TextEncoder().encode('old'));

  const result = await writeGuarded(provider, 'a.json', body, { kind: 'hash', hash: expected });
  assert.equal(result.guard, 'conditional');
  assert.equal(result.degraded, false);
  assert.equal(result.notice, undefined);
  assert.equal(provider.writeOpts.at(-1)?.ifMatch, 'v1', '必须用读到的版本令牌做 CAS');
  assert.equal(await provider.read({ key: 'a.json' }).then((b) => new TextDecoder().decode(b)), 'payload');
});

test('远端内容与期望不符时拒绝写入（不覆盖别人）', async () => {
  const provider = memoryProvider({ capabilities: ['read', 'write', 'conditional-write'] });
  await provider.write('a.json', new TextEncoder().encode('other'));
  const stale: ContentHash = hashBytes(new TextEncoder().encode('mine'));

  await assert.rejects(
    () => writeGuarded(provider, 'a.json', new TextEncoder().encode('mine'), { kind: 'hash', hash: stale }),
    isConflict,
  );
  assert.equal(provider.writeOpts.length, 1, '只应有测试自身的那一次写入，受保护写入必须放弃');
});

test('expected=absent 时对已存在对象拒绝，对不存在对象用 ifNoneMatch', async () => {
  const provider = memoryProvider({ capabilities: ['read', 'write', 'conditional-write'] });
  await provider.write('taken.json', new TextEncoder().encode('x'));
  await assert.rejects(
    () => writeGuarded(provider, 'taken.json', new TextEncoder().encode('y'), { kind: 'absent' }),
    isConflict,
  );

  const fresh = await writeGuarded(provider, 'free.json', new TextEncoder().encode('y'), { kind: 'absent' });
  assert.equal(fresh.guard, 'conditional');
  assert.equal(provider.writeOpts.at(-1)?.ifNoneMatch, '*');
});

test('R-06 降级路径：没有 conditional-write 时如实降级并给出不防并发的提示', async () => {
  const provider = memoryProvider({ capabilities: ['read', 'write'] });
  const result = await writeGuarded(provider, 'a.json', new TextEncoder().encode('x'), { kind: 'absent' });
  assert.equal(result.guard, 'recheck');
  assert.equal(result.degraded, true);
  assert.equal(result.notice, DEGRADED_WRITE_NOTICE);
  assert.match(result.notice ?? '', /concurrent/iu, '提示必须承认并发无法防止');
});

test('R-06 降级路径：写后复核发现被改 ⇒ conflict，不能报成功', async () => {
  const provider = memoryProvider({ capabilities: ['read', 'write'] });
  provider.collideOnWrite = true;
  await assert.rejects(
    () => writeGuarded(provider, 'a.json', new TextEncoder().encode('x'), { kind: 'absent' }),
    isConflict,
  );
});

test('声明了 conditional-write 但拿不到版本令牌时降级并说明原因', async () => {
  const provider = memoryProvider({
    capabilities: ['read', 'write', 'conditional-write', 'object-version'],
    returnVersion: false,
  });
  await provider.write('a.json', new TextEncoder().encode('old'));
  const result = await writeGuarded(provider, 'a.json', new TextEncoder().encode('new'), {
    kind: 'hash',
    hash: hashBytes(new TextEncoder().encode('old')),
  });
  assert.equal(result.guard, 'recheck');
  assert.equal(result.degraded, true);
  assert.match(result.notice ?? '', /version token/u);
});

test('删除同样受保护：降级删除后若对象仍在 ⇒ conflict', async () => {
  const provider = memoryProvider({ capabilities: ['read', 'delete'] });
  provider.ignoreDelete = true;
  await provider.write('a.json', new TextEncoder().encode('x'));
  await assert.rejects(
    () =>
      removeGuarded(provider, 'a.json', {
        kind: 'hash',
        hash: hashBytes(new TextEncoder().encode('x')),
      }),
    isConflict,
  );
});

test('条件删走 ifMatch；内容不符时拒绝删除', async () => {
  const provider = memoryProvider({ capabilities: ['read', 'delete', 'conditional-write', 'object-version'] });
  await provider.write('a.json', new TextEncoder().encode('x'));
  await assert.rejects(
    () =>
      removeGuarded(provider, 'a.json', {
        kind: 'hash',
        hash: hashBytes(new TextEncoder().encode('different')),
      }),
    isConflict,
  );
  const ok = await removeGuarded(provider, 'a.json', {
    kind: 'hash',
    hash: hashBytes(new TextEncoder().encode('x')),
  });
  assert.equal(ok.guard, 'conditional');
  assert.equal(provider.store.has('a.json'), false);
});

test('BUG-22：read 与 getVersion 之间远端被并发改写 ⇒ writeGuarded 必须报 conflict，绝不拿新版本覆盖别人', async () => {
  const base = memoryProvider({ capabilities: ['read', 'write', 'conditional-write', 'object-version'] });
  const oldBytes = new TextEncoder().encode('old');
  const intruderBytes = new TextEncoder().encode('intruder-wrote-between-read-and-version');
  await base.write('a.json', oldBytes);
  const expected = hashBytes(oldBytes);

  let injected = false;
  const racingProvider: SyncProvider = {
    ...base,
    async read(ref) {
      const bytes = await base.read(ref);
      // 模拟并发窗口：read 返回旧内容后、getVersion 之前，他机把远端改成 intruderBytes + 新 version
      if (!injected && ref.key === 'a.json') {
        injected = true;
        await base.write('a.json', intruderBytes);
      }
      return bytes;
    },
  };

  await assert.rejects(
    () => writeGuarded(racingProvider, 'a.json', new TextEncoder().encode('mine'), { kind: 'hash', hash: expected }),
    isConflict,
    'read 与 getVersion 之间远端已推进，必须报 conflict 而非用新 version 覆写',
  );
  assert.equal(
    new TextDecoder().decode(base.store.get('a.json')?.bytes),
    'intruder-wrote-between-read-and-version',
    '他机写入绝不可被覆盖',
  );
});

test('BUG-22：read 与 getVersion 之间远端被并发改写 ⇒ removeGuarded 必须报 conflict，绝不误删他机新版本', async () => {
  const base = memoryProvider({ capabilities: ['read', 'write', 'delete', 'conditional-write', 'object-version'] });
  const oldBytes = new TextEncoder().encode('old');
  const intruderBytes = new TextEncoder().encode('intruder-new');
  await base.write('a.json', oldBytes);
  const expected = hashBytes(oldBytes);

  let injected = false;
  const racingProvider: SyncProvider = {
    ...base,
    async read(ref) {
      const bytes = await base.read(ref);
      if (!injected && ref.key === 'a.json') {
        injected = true;
        await base.write('a.json', intruderBytes);
      }
      return bytes;
    },
  };

  await assert.rejects(
    () => removeGuarded(racingProvider, 'a.json', { kind: 'hash', hash: expected }),
    isConflict,
    'read 与 getVersion 之间远端已推进，必须报 conflict 而非删除新版本',
  );
  assert.equal(
    new TextDecoder().decode(base.store.get('a.json')?.bytes),
    'intruder-new',
    '他机新版本绝不可被删除',
  );
});

test('SYNC-FAST-01 创建去冗余预读：列举已证明不存在 ⇒ 条件写通道零 GET，只发一次 ifNoneMatch', async () => {
  const provider = memoryProvider({ capabilities: ['read', 'write', 'delete', 'list', 'conditional-write', 'object-version'] })
  let reads = 0
  const baseRead = provider.read.bind(provider)
  provider.read = async (ref) => {
    reads += 1
    return baseRead(ref)
  }
  const result = await writeGuarded(provider, 'a.json', new TextEncoder().encode('A'), { kind: 'absent-listed' })
  assert.equal(reads, 0, '同一轮列举已证明不存在，再 GET 一次拿不到任何新信息')
  assert.equal(provider.writeOpts.length, 1, '只允许一次写往返')
  assert.equal(provider.writeOpts[0]?.ifNoneMatch, '*', '断言仍由服务端的 If-None-Match 执行')
  assert.equal(result.guard, 'conditional')
  assert.equal(result.degraded, false)
})

test('SYNC-FAST-02 absent-listed 只对条件写通道生效：无条件写通道仍必须写前核对', async () => {
  const provider = memoryProvider({ capabilities: ['read', 'write', 'delete', 'list'] })
  let reads = 0
  const baseRead = provider.read.bind(provider)
  provider.read = async (ref) => {
    reads += 1
    return baseRead(ref)
  }
  const result = await writeGuarded(provider, 'a.json', new TextEncoder().encode('A'), { kind: 'absent-listed' })
  assert.equal(reads >= 1, true, '没有服务端断言时，客户端预读是唯一的「写前核对」')
  assert.equal(result.degraded, true)
  assert.match(result.notice ?? '', /concurrent/iu)
})

test('SYNC-FAST-03 更新去三次往返：列举给了内容身份 + 版本 ⇒ 一次 ifMatch 写，零读出', async () => {
  const provider = memoryProvider({ capabilities: ['read', 'write', 'delete', 'list', 'conditional-write', 'object-version'] })
  await provider.write('a.json', new TextEncoder().encode('A'))
  const listedVersion = provider.store.get('a.json')!.version
  const listedHash = hashBytes(provider.store.get('a.json')!.bytes)
  let reads = 0
  let versions = 0
  const baseRead = provider.read.bind(provider)
  provider.read = async (ref) => {
    reads += 1
    return baseRead(ref)
  }
  const baseVersion = provider.getVersion.bind(provider)
  provider.getVersion = async (key) => {
    versions += 1
    return baseVersion(key)
  }
  const result = await writeGuarded(provider, 'a.json', new TextEncoder().encode('A2'), {
    kind: 'version-pinned',
    version: listedVersion,
    hash: listedHash,
  })
  assert.equal(reads, 0, '不再「读全文自己算 hash」——那一层与 If-Match 等价但要多两次往返')
  assert.equal(versions, 0, '不再「读前取版本 → 读后复核版本」')
  assert.equal(provider.writeOpts.at(-1)?.ifMatch, listedVersion, 'CAS 断言用的是列举给的那一版')
  assert.equal(result.guard, 'conditional')
})

test('SYNC-FAST-04 版本已过期时不覆盖：ifMatch 不符必须 conflict（省往返不等于放松断言）', async () => {
  const provider = memoryProvider({ capabilities: ['read', 'write', 'delete', 'list', 'conditional-write', 'object-version'] })
  await provider.write('a.json', new TextEncoder().encode('A'))
  const stale = provider.store.get('a.json')!.version
  await provider.write('a.json', new TextEncoder().encode('B'))
  await assert.rejects(
    () => writeGuarded(provider, 'a.json', new TextEncoder().encode('C'), { kind: 'version-pinned', version: stale, hash: hashBytes(new TextEncoder().encode('B')) }),
    (err: unknown) => err instanceof SyncTransportError && err.kind === 'conflict',
    '他机推进过 ⇒ 412 ⇒ conflict，绝不覆盖',
  )
  assert.equal(new TextDecoder().decode(provider.store.get('a.json')!.bytes), 'B', '他机那份必须原样保留')
})
