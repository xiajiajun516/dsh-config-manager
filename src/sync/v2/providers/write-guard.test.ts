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
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
import { defaultGitExec } from '../../git/git-transport.ts';
import type { GitExecFn } from '../../git/git-transport.ts';
import { GIT_V2_DEFAULT_BRANCH, GitProvider } from './git-provider.ts';
import { resetWorkdirLockChainsForTest } from '../../../utils/workdir-lock.ts';
import {
  BATCH_POST_WRITE_DEFERRED_NOTICE,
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

/* ------------------------------------------------------------------ */
/* T1 B-09：真实 GitProvider 的 writeGuarded / removeGuarded 集成      */
/* ------------------------------------------------------------------ */

const textEnc = (text: string): Uint8Array => new TextEncoder().encode(text);

function gitText(args: readonly string[], cwd: string): string {
  return execFileSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' },
  }).trim();
}

async function makeGitEnv(prefix: string): Promise<{ root: string; bare: string; workdir: string }> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const bare = join(root, 'remote.git');
  const workdir = join(root, 'sync', 'v2', 'work');
  gitText(['init', '--bare', '-q', bare], root);
  return { root, bare, workdir };
}

async function seedGitRemote(
  bare: string,
  branch: string,
  files: Record<string, string>,
): Promise<string> {
  const seed = await mkdtemp(join(tmpdir(), 'dsh-wg-seed-'));
  try {
    gitText(['init', '-q', '-b', branch], seed);
    gitText(['config', 'user.email', 't@t'], seed);
    gitText(['config', 'user.name', 't'], seed);
    for (const [rel, body] of Object.entries(files)) {
      const abs = join(seed, ...rel.split('/'));
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, body);
    }
    gitText(['add', '-A'], seed);
    gitText(['commit', '-q', '-m', 'seed'], seed);
    gitText(['push', '-q', bare, `HEAD:refs/heads/${branch}`], seed);
    return gitText(['rev-parse', 'HEAD'], seed);
  } finally {
    await rm(seed, { recursive: true, force: true });
  }
}

function remoteTree(bare: string, branch: string): string[] {
  return gitText(['--git-dir', bare, 'ls-tree', '-r', '--name-only', branch], tmpdir())
    .split('\n').filter(Boolean).sort();
}

function remoteBlob(bare: string, branch: string, path: string): string {
  return gitText(['--git-dir', bare, 'cat-file', 'blob', `${branch}:${path}`], tmpdir());
}

function remoteCommitCount(bare: string, branch: string): string {
  return gitText(['--git-dir', bare, 'rev-list', '--count', branch], tmpdir());
}

function gitProviderFor(workdir: string, bare: string, extra: Record<string, unknown> = {}): GitProvider {
  return new GitProvider({
    workdir,
    repoUrl: bare,
    branch: GIT_V2_DEFAULT_BRANCH,
    isolatedBranch: true,
    id: 'git:write-guard-real',
    ...extra,
  });
}

function isConflictError(err: unknown): boolean {
  return isSyncTransportError(err) && err.kind === 'conflict';
}

test('B-09 真实 Git：writeGuarded 单写成功用本次推送提交复核，不移动 defaultPin，远端 tree 最终一致', async () => {
  const { root, bare, workdir } = await makeGitEnv('dsh-wg-single-');
  try {
    await seedGitRemote(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const provider = gitProviderFor(workdir, bare);
    await provider.connect();
    const oldPin = provider.defaultReadPin;
    assert.ok(oldPin !== undefined && oldPin.kind === 'git-commit');

    const result = await writeGuarded(provider, 'a.json', textEnc('{"a":1}'), { kind: 'absent' });
    assert.equal(result.guard, 'recheck');
    assert.equal(result.degraded, true);
    assert.equal(result.postWriteVerification, 'immediate');
    assert.equal(result.notice, DEGRADED_WRITE_NOTICE);
    assert.deepEqual(provider.defaultReadPin, oldPin, 'writeGuarded 结束后 defaultPin 不得移动');

    assert.deepEqual(remoteTree(bare, GIT_V2_DEFAULT_BRANCH), ['objects/a.json', 'objects/manifest.json']);
    assert.equal(remoteBlob(bare, GIT_V2_DEFAULT_BRANCH, 'objects/a.json'), '{"a":1}');
    assert.equal(remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH), '2');

    const newPin = await provider.openRemotePin();
    assert.notDeepEqual(newPin, oldPin);
    const listed = await provider.listDetailed('');
    assert.equal(listed.kind, 'ok');
    if (listed.kind === 'ok') assert.deepEqual(listed.objects.map((o) => o.key), ['a.json', 'manifest.json']);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B-09 真实 Git：writeGuarded 单写失败（期望不符 / 写后复核发现未落地）零远端变化且报 conflict', async () => {
  const { root, bare, workdir } = await makeGitEnv('dsh-wg-single-fail-');
  try {
    await seedGitRemote(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    let skipCommit = false;
    const exec: GitExecFn = async (cmd, args, opts) => {
      if (skipCommit && args.includes('commit')) return { stdout: '', stderr: '', code: 0 };
      return await defaultGitExec(cmd, args, opts);
    };
    const provider = gitProviderFor(workdir, bare, { exec });
    await provider.connect();
    const oldPin = provider.defaultReadPin;
    assert.ok(oldPin !== undefined);

    // 写前期望不符：根本不写
    await assert.rejects(
      () => writeGuarded(provider, 'a.json', textEnc('{"a":1}'), {
        kind: 'hash',
        hash: hashBytes(textEnc('{"other":1}')),
      }),
      isConflictError,
    );
    assert.deepEqual(remoteTree(bare, GIT_V2_DEFAULT_BRANCH), ['objects/manifest.json']);
    assert.equal(remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH), '1');
    assert.deepEqual(provider.defaultReadPin, oldPin);

    // 写后复核：commit 被模拟跳过 ⇒ 新“验证 pin”树里没有该对象 ⇒ conflict，不得谎报成功
    skipCommit = true;
    await assert.rejects(
      () => writeGuarded(provider, 'b.json', textEnc('{"b":1}'), { kind: 'absent' }),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.kind, 'conflict');
        assert.match(err.message, /post-write verification/);
        return true;
      },
    );
    assert.deepEqual(remoteTree(bare, GIT_V2_DEFAULT_BRANCH), ['objects/manifest.json']);
    assert.equal(remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH), '1');
    assert.deepEqual(provider.defaultReadPin, oldPin);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B-09 真实 Git：批写 writeGuarded 延迟复核到 flush/push，flush 后远端 tree 含全部写入且删除生效', async () => {
  const { root, bare, workdir } = await makeGitEnv('dsh-wg-batch-');
  try {
    await seedGitRemote(bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/manifest.json': '{"v":1}',
      'objects/obsolete.json': 'old',
    });
    const provider = gitProviderFor(workdir, bare);
    await provider.connect();
    const oldPin = provider.defaultReadPin;
    assert.ok(oldPin !== undefined && oldPin.kind === 'git-commit');

    await provider.beginBatch();
    const w1 = await writeGuarded(provider, 'a.json', textEnc('{"a":1}'), { kind: 'absent' });
    assert.equal(w1.guard, 'recheck');
    assert.equal(w1.postWriteVerification, 'deferred-to-batch-flush');
    assert.match(w1.notice ?? '', /deferred/);
    assert.ok((w1.notice ?? '').includes(BATCH_POST_WRITE_DEFERRED_NOTICE));
    const w2 = await writeGuarded(provider, 'b.json', textEnc('{"b":2}'), { kind: 'absent' });
    assert.equal(w2.postWriteVerification, 'deferred-to-batch-flush');
    const del = await removeGuarded(provider, 'obsolete.json', {
      kind: 'hash',
      hash: hashBytes(textEnc('old')),
    });
    assert.equal(del.guard, 'recheck');
    assert.equal(del.postWriteVerification, 'deferred-to-batch-flush');
    assert.match(del.notice ?? '', /deferred/);

    // flush 前远端完全未动
    assert.deepEqual(remoteTree(bare, GIT_V2_DEFAULT_BRANCH), [
      'objects/manifest.json',
      'objects/obsolete.json',
    ]);
    assert.equal(remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH), '1');
    assert.deepEqual(provider.defaultReadPin, oldPin);

    await provider.flushBatch('guarded batch');
    assert.deepEqual(provider.defaultReadPin, oldPin, 'flush 后 defaultPin 也不移动');
    assert.deepEqual(remoteTree(bare, GIT_V2_DEFAULT_BRANCH), [
      'objects/a.json',
      'objects/b.json',
      'objects/manifest.json',
    ]);
    assert.equal(remoteBlob(bare, GIT_V2_DEFAULT_BRANCH, 'objects/a.json'), '{"a":1}');
    assert.equal(remoteBlob(bare, GIT_V2_DEFAULT_BRANCH, 'objects/b.json'), '{"b":2}');
    assert.equal(remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH), '2', '批内写入/删除必须合并为 1 次 commit');

    const newPin = await provider.openRemotePin();
    assert.notDeepEqual(newPin, oldPin);
    const listed = await provider.listDetailed('');
    assert.equal(listed.kind, 'ok');
    if (listed.kind === 'ok') assert.deepEqual(listed.objects.map((o) => o.key), ['a.json', 'b.json', 'manifest.json']);
    await assert.rejects(() => provider.read({ key: 'obsolete.json' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B-09 真实 Git：批写 flush 的复核失败报 conflict（不静默跳过、远端未被伪成功）', async () => {
  const { root, bare, workdir } = await makeGitEnv('dsh-wg-batch-fail-');
  try {
    await seedGitRemote(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    let skipCommit = false;
    const exec: GitExecFn = async (cmd, args, opts) => {
      if (skipCommit && args.includes('commit')) return { stdout: '', stderr: '', code: 0 };
      return await defaultGitExec(cmd, args, opts);
    };
    const provider = gitProviderFor(workdir, bare, { exec });
    await provider.connect();
    const oldPin = provider.defaultReadPin;
    assert.ok(oldPin !== undefined);

    await provider.beginBatch();
    const staged = await writeGuarded(provider, 'c.json', textEnc('{"c":3}'), { kind: 'absent' });
    assert.equal(staged.postWriteVerification, 'deferred-to-batch-flush');
    skipCommit = true;
    await assert.rejects(
      () => provider.flushBatch('broken batch'),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.kind, 'conflict');
        assert.match(err.message, /post-batch verification/);
        return true;
      },
    );
    assert.deepEqual(provider.defaultReadPin, oldPin);
    assert.deepEqual(remoteTree(bare, GIT_V2_DEFAULT_BRANCH), ['objects/manifest.json']);
    assert.equal(remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH), '1');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B-09 真实 Git：removeGuarded 单删成功以本次删除后提交复核不存在，失败则零删除', async () => {
  const { root, bare, workdir } = await makeGitEnv('dsh-wg-remove-');
  try {
    await seedGitRemote(bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/manifest.json': '{"v":1}',
      'objects/old.json': 'old',
    });
    const provider = gitProviderFor(workdir, bare);
    await provider.connect();
    const oldPin = provider.defaultReadPin;
    assert.ok(oldPin !== undefined && oldPin.kind === 'git-commit');

    // 期望不符：拒绝删除，旧对象仍在
    await assert.rejects(
      () => removeGuarded(provider, 'old.json', {
        kind: 'hash',
        hash: hashBytes(textEnc('not-old')),
      }),
      isConflictError,
    );
    assert.equal(remoteBlob(bare, GIT_V2_DEFAULT_BRANCH, 'objects/old.json'), 'old');
    assert.equal(remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH), '1');

    const ok = await removeGuarded(provider, 'old.json', {
      kind: 'hash',
      hash: hashBytes(textEnc('old')),
    });
    assert.equal(ok.guard, 'recheck');
    assert.equal(ok.degraded, true);
    assert.equal(ok.postWriteVerification, 'immediate');
    assert.match(ok.notice ?? '', /conditional delete/);
    assert.deepEqual(provider.defaultReadPin, oldPin, 'removeGuarded 不移动 defaultPin');

    assert.deepEqual(remoteTree(bare, GIT_V2_DEFAULT_BRANCH), ['objects/manifest.json']);
    assert.equal(remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH), '2');
    const newPin = await provider.openRemotePin();
    assert.notDeepEqual(newPin, oldPin);
    await assert.rejects(() => provider.read({ key: 'old.json' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});
