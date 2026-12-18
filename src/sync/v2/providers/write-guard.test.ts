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
import { isProviderConflict } from './errors.ts';
import { defaultGitExec } from '../../git/git-transport.ts';
import type { GitExecFn } from '../../git/git-transport.ts';
import { GIT_V2_DEFAULT_BRANCH, GitProvider } from './git-provider.ts';
import { resetWorkdirLockChainsForTest } from '../../../utils/workdir-lock.ts';
import { composeProviderStack } from '../security/provider-stack.ts';
import { CHANNEL_PASSWORD_KEY_ID, createPasswordSnapshotCipher } from '../security/encrypted-provider.ts';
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

async function pushThirdPartyCommit(
  bare: string,
  branch: string,
  files: Record<string, string>,
): Promise<void> {
  const third = await mkdtemp(join(tmpdir(), 'dsh-wg-third-'));
  try {
    gitText(['clone', '-q', '--branch', branch, bare, third], tmpdir());
    gitText(['config', 'user.email', 't@t'], third);
    gitText(['config', 'user.name', 't'], third);
    for (const [rel, body] of Object.entries(files)) {
      const abs = join(third, ...rel.split('/'));
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, body);
    }
    gitText(['add', '-A'], third);
    gitText(['commit', '-q', '-m', 'third party edit'], third);
    gitText(['push', '-q', 'origin', `HEAD:refs/heads/${branch}`], third);
  } finally {
    await rm(third, { recursive: true, force: true });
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
    let tamperBlobOid = '';
    let skipCommit = false;
    const exec: GitExecFn = async (cmd, args, opts) => {
      if (skipCommit && args[0] === 'hash-object' && tamperBlobOid !== '') {
        return { stdout: `${tamperBlobOid}\n`, stderr: '', code: 0 };
      }
      return await defaultGitExec(cmd, args, opts);
    };
    const provider = gitProviderFor(workdir, bare, { exec });
    await provider.connect();
    const oldPin = provider.defaultReadPin;
    assert.ok(oldPin !== undefined);
    assert.equal(oldPin.kind, 'git-commit');
    if (oldPin.kind === 'git-commit') {
      tamperBlobOid = execFileSync('git', ['rev-parse', `${oldPin.oid}:objects/manifest.json`], {
        cwd: workdir,
        encoding: 'utf8',
      }).trim();
    }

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

    // 写前校验：hash-object 被模拟成已存在 blob ⇒ 提交树字节与预期不符 ⇒ conflict，不得谎报成功
    skipCommit = true;
    await assert.rejects(
      () => writeGuarded(provider, 'b.json', textEnc('{"b":1}'), { kind: 'absent' }),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.kind, 'conflict');
        assert.match(err.message, /pre-write verification/);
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
    let tamperBlobOid = '';
    let skipCommit = false;
    const exec: GitExecFn = async (cmd, args, opts) => {
      if (skipCommit && args[0] === 'hash-object' && tamperBlobOid !== '') {
        return { stdout: `${tamperBlobOid}\n`, stderr: '', code: 0 };
      }
      return await defaultGitExec(cmd, args, opts);
    };
    const provider = gitProviderFor(workdir, bare, { exec });
    await provider.connect();
    const oldPin = provider.defaultReadPin;
    assert.ok(oldPin !== undefined);
    assert.equal(oldPin.kind, 'git-commit');
    if (oldPin.kind === 'git-commit') {
      tamperBlobOid = execFileSync('git', ['rev-parse', `${oldPin.oid}:objects/manifest.json`], {
        cwd: workdir,
        encoding: 'utf8',
      }).trim();
    }

    await provider.beginBatch();
    const staged = await writeGuarded(provider, 'c.json', textEnc('{"c":3}'), { kind: 'absent' });
    assert.equal(staged.postWriteVerification, 'deferred-to-batch-flush');
    skipCommit = true;
    await assert.rejects(
      () => provider.flushBatch('broken batch'),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.kind, 'conflict');
        assert.match(err.message, /pre-write verification/);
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

/* ------------------------------------------------------------------ */
/* ADR-010：真实生产装配 composeProviderStack 路径（#W91 B-09）        */
/* ------------------------------------------------------------------ */

test('B-09 真实 provider stack（chunking:true）：单写成功/失败、批写+flush、批删均经本栈固定 pin 复核，defaultPin 不动', async () => {
  const { root, bare, workdir } = await makeGitEnv('dsh-wg-stack-');
  try {
    await seedGitRemote(bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/manifest.json': '{"v":1}',
      'objects/obsolete.json': 'old',
    });
    let tamperBlobOid = '';
    let skipCommit = false;
    const exec: GitExecFn = async (cmd, args, opts) => {
      if (skipCommit && args[0] === 'hash-object' && tamperBlobOid !== '') {
        return { stdout: `${tamperBlobOid}\n`, stderr: '', code: 0 };
      }
      return await defaultGitExec(cmd, args, opts);
    };
    const raw = gitProviderFor(workdir, bare, { exec });
    await raw.connect();
    const oldPin = raw.defaultReadPin;
    assert.ok(oldPin !== undefined && oldPin.kind === 'git-commit');
    if (oldPin.kind === 'git-commit') {
      tamperBlobOid = execFileSync('git', ['rev-parse', `${oldPin.oid}:objects/manifest.json`], {
        cwd: workdir,
        encoding: 'utf8',
      }).trim();
    }

    const stack = composeProviderStack(raw, { chunking: true });
    const hook = stack.provider as unknown as { openWritePostVerify?: unknown };
    assert.equal(typeof hook.openWritePostVerify, 'function', 'stack 必须转发写后验证钩子');

    // 单写成功：写后复核用本次推送提交，不移动 defaultPin
    const single = await writeGuarded(stack.provider, 'a.json', textEnc('{"a":1}'), { kind: 'absent' });
    assert.equal(single.guard, 'recheck');
    assert.equal(single.postWriteVerification, 'immediate');
    assert.deepEqual(raw.defaultReadPin, oldPin, '单写后 defaultPin 不得移动');
    assert.deepEqual(remoteTree(bare, GIT_V2_DEFAULT_BRANCH), [
      'objects/a.json',
      'objects/manifest.json',
      'objects/obsolete.json',
    ]);
    assert.equal(remoteBlob(bare, GIT_V2_DEFAULT_BRANCH, 'objects/a.json'), '{"a":1}');

    // 批写 + 批删：批内返回 deferred，flush 时对本次推送提交逐项核验
    await raw.beginBatch();
    const w1 = await writeGuarded(stack.provider, 'b.json', textEnc('{"b":2}'), { kind: 'absent' });
    assert.equal(w1.postWriteVerification, 'deferred-to-batch-flush');
    const w2 = await writeGuarded(stack.provider, 'b2.json', textEnc('{"b":22}'), { kind: 'absent' });
    assert.equal(w2.postWriteVerification, 'deferred-to-batch-flush');
    const del = await removeGuarded(stack.provider, 'obsolete.json', {
      kind: 'hash',
      hash: hashBytes(textEnc('old')),
    });
    assert.equal(del.postWriteVerification, 'deferred-to-batch-flush');
    assert.match(del.notice ?? '', /deferred/);

    // flush 前远端不动
    assert.deepEqual(remoteTree(bare, GIT_V2_DEFAULT_BRANCH), [
      'objects/a.json',
      'objects/manifest.json',
      'objects/obsolete.json',
    ]);
    assert.deepEqual(raw.defaultReadPin, oldPin);

    await raw.flushBatch('stack guarded batch');
    assert.deepEqual(raw.defaultReadPin, oldPin, 'flush 后 defaultPin 也不移动');
    assert.deepEqual(remoteTree(bare, GIT_V2_DEFAULT_BRANCH), [
      'objects/a.json',
      'objects/b.json',
      'objects/b2.json',
      'objects/manifest.json',
    ]);
    assert.equal(remoteBlob(bare, GIT_V2_DEFAULT_BRANCH, 'objects/b.json'), '{"b":2}');
    assert.equal(remoteBlob(bare, GIT_V2_DEFAULT_BRANCH, 'objects/b2.json'), '{"b":22}');

    const newPin = await raw.openRemotePin();
    assert.notDeepEqual(newPin, oldPin);
    const listed = await stack.provider.listDetailed('');
    assert.equal(listed.kind, 'ok');
    if (listed.kind === 'ok') {
      assert.deepEqual(listed.objects.map((o) => o.key), ['a.json', 'b.json', 'b2.json', 'manifest.json']);
    }

    // 单写失败（放在最后）：提交树字节被模拟成与预期不符 ⇒ 写前校验 conflict，零远端变化。
    const pinBeforeFailedWrite = raw.defaultReadPin;
    skipCommit = true;
    await assert.rejects(
      () => writeGuarded(stack.provider, 'fail.json', textEnc('{"fail":1}'), { kind: 'absent' }),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.kind, 'conflict');
        assert.match(err.message, /pre-write verification/);
        return true;
      },
    );
    skipCommit = false;
    assert.deepEqual(remoteTree(bare, GIT_V2_DEFAULT_BRANCH), [
      'objects/a.json',
      'objects/b.json',
      'objects/b2.json',
      'objects/manifest.json',
    ]);
    assert.deepEqual(raw.defaultReadPin, pinBeforeFailedWrite);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B-09 真实 provider stack（加密+分块）：pinned 视图返回逻辑明文域字节，单写与批写+flush 均复核通过', async () => {
  const { root, bare, workdir } = await makeGitEnv('dsh-wg-stack-enc-');
  try {
    await seedGitRemote(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const cipher = createPasswordSnapshotCipher('stack-wg-pass', 'git:write-guard-real');
    const raw = gitProviderFor(workdir, bare);
    await raw.connect();
    const oldPin = raw.defaultReadPin;
    assert.ok(oldPin !== undefined && oldPin.kind === 'git-commit');
    const stack = composeProviderStack(raw, {
      encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
      chunking: { chunkSizeBytes: 64 },
    });

    const payload = (seed: number): Uint8Array => {
      const out = new Uint8Array(220);
      for (let i = 0; i < out.length; i += 1) out[i] = (i * seed + 17) & 0xff;
      return out;
    };
    // 明文里放一段可检索文案，便于断言远端物理对象不是明文
    const singleBody = new TextEncoder().encode(
      JSON.stringify({ note: 'plaintext-logical-domain', bytes: [...payload(3)] }),
    );
    const batchBody = new TextEncoder().encode(
      JSON.stringify({ note: 'batch-plaintext-domain', bytes: [...payload(5)] }),
    );
    assert.ok(singleBody.byteLength > 64 && batchBody.byteLength > 64, '夹具必须大于 chunkSize 以真正分块');

    const single = await writeGuarded(stack.provider, 'big.json', singleBody, { kind: 'absent' });
    assert.equal(single.guard, 'recheck');
    assert.equal(single.postWriteVerification, 'immediate');
    assert.deepEqual(raw.defaultReadPin, oldPin, '单写后 defaultPin 不得移动');
    const pointerText = remoteBlob(bare, GIT_V2_DEFAULT_BRANCH, 'objects/big.json');
    assert.notEqual(pointerText, new TextDecoder().decode(singleBody), '远端不得是明文');
    assert.equal(pointerText.includes('plaintext-logical-domain'), false, '远端物理对象不得泄露明文');
    const chunksAfterSingle = remoteTree(bare, GIT_V2_DEFAULT_BRANCH).filter((p) => p.startsWith('objects/chunks/'));
    assert.ok(chunksAfterSingle.length > 0, '大对象必须真的写入 chunks/*');

    await raw.beginBatch();
    const staged = await writeGuarded(stack.provider, 'batch.json', batchBody, { kind: 'absent' });
    assert.equal(staged.postWriteVerification, 'deferred-to-batch-flush');
    await raw.flushBatch('encrypted stack batch');
    assert.deepEqual(raw.defaultReadPin, oldPin, '批写 flush 后 defaultPin 不得移动');
    assert.equal(
      remoteBlob(bare, GIT_V2_DEFAULT_BRANCH, 'objects/batch.json').includes('batch-plaintext-domain'),
      false,
      '批量大对象远端也不得是明文',
    );

    const pin = await raw.openRemotePin();
    assert.notDeepEqual(pin, oldPin);
    assert.deepEqual(await stack.provider.read({ key: 'big.json' }), singleBody);
    assert.deepEqual(await stack.provider.read({ key: 'batch.json' }), batchBody);
    const listed = await stack.provider.listDetailed('');
    assert.equal(listed.kind, 'ok');
    if (listed.kind === 'ok') {
      assert.deepEqual(listed.objects.map((o) => o.key), ['batch.json', 'big.json', 'manifest.json']);
    }
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B-09 真实 provider stack：push 成功但复核读取缺失/内容不符都报 conflict，不谎报成功', async () => {
  for (const mode of ['missing', 'mismatch'] as const) {
    const { root, bare, workdir } = await makeGitEnv(`dsh-wg-stack-postpush-${mode}-`);
    try {
      const seedHead = await seedGitRemote(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
      let armed = false;
      const exec: GitExecFn = async (cmd, args, opts) => {
        const res = await defaultGitExec(cmd, args, opts);
        if (armed && res.code === 0 && args.includes('push')) {
          // push 已经成功落到远端；在复核读取前篡改本地 HEAD，模拟「推送成功但复核读不到/读不对」。
          if (mode === 'missing') {
            await defaultGitExec(cmd, ['reset', '--hard', seedHead], { ...opts, cwd: workdir });
          } else {
            await writeFile(join(workdir, 'objects', 'd.json'), 'tampered-after-push');
            await defaultGitExec(
              cmd,
              ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'tamper', '--', 'objects/d.json'],
              { ...opts, cwd: workdir },
            );
          }
        }
        return res;
      };
      const raw = gitProviderFor(workdir, bare, { exec });
      await raw.connect();
      const oldPin = raw.defaultReadPin;
      assert.ok(oldPin !== undefined);
      const stack = composeProviderStack(raw, { chunking: true });

      await raw.beginBatch();
      const staged = await writeGuarded(stack.provider, 'd.json', textEnc('{"d":4}'), { kind: 'absent' });
      assert.equal(staged.postWriteVerification, 'deferred-to-batch-flush');
      armed = true;
      await assert.rejects(
        () => raw.flushBatch(`push success then verify ${mode}`),
        (err: unknown) => {
          assert.ok(isSyncTransportError(err));
          assert.equal(err.kind, 'conflict');
          assert.match(err.message, /post-batch verification/);
          if (mode === 'missing') assert.match(err.message, /found no object/);
          else assert.match(err.message, /hash mismatch/);
          return true;
        },
      );
      // 远端确实已推进（push 成功），且本地/栈的 defaultPin 未被移动；失败以 conflict 呈现而非假成功。
      assert.deepEqual(remoteTree(bare, GIT_V2_DEFAULT_BRANCH), ['objects/d.json', 'objects/manifest.json']);
      assert.equal(remoteBlob(bare, GIT_V2_DEFAULT_BRANCH, 'objects/d.json'), '{"d":4}');
      assert.equal(remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH), '2');
      assert.deepEqual(raw.defaultReadPin, oldPin);
    } finally {
      resetWorkdirLockChainsForTest();
      await rm(root, { recursive: true, force: true });
    }
  }
});

test('B-09 边角：remove 的 worktree ENOENT 幂等分支不得用旧 defaultPin 覆盖更新的验证 pin', async () => {
  const { root, bare, workdir } = await makeGitEnv('dsh-wg-remove-enoent-');
  try {
    await seedGitRemote(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const raw = gitProviderFor(workdir, bare);
    await raw.connect();
    const oldPin = raw.defaultReadPin;
    assert.ok(oldPin !== undefined);

    const written = await writeGuarded(raw, 'a.json', textEnc('{"a":1}'), { kind: 'absent' });
    assert.equal(written.postWriteVerification, 'immediate');
    // 对不存在于工作副本的 key 做幂等删除：不应把验证 pin 回退到旧 defaultPin。
    await raw.remove('missing.json');
    const view = await raw.openWritePostVerify();
    assert.equal(view.kind, 'pinned');
    if (view.kind === 'pinned') {
      assert.deepEqual(await view.read({ key: 'a.json' }), textEnc('{"a":1}'));
      await assert.rejects(
        () => view.read({ key: 'missing.json' }),
        (err: unknown) => isSyncTransportError(err) && err.kind === 'notfound',
      );
    }
    assert.deepEqual(raw.defaultReadPin, oldPin, 'defaultPin 始终不动');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B-09 边角：默认 pin 陈旧时写前预检显式 fetch 新鲜固定 pin（幂等重放成功 / 分叉推失败报 provider conflict）', async () => {
  const { root, bare, workdir } = await makeGitEnv('dsh-wg-stale-pin-');
  try {
    await seedGitRemote(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const raw = gitProviderFor(workdir, bare);
    await raw.connect();
    const oldPin = raw.defaultReadPin;
    assert.ok(oldPin !== undefined && oldPin.kind === 'git-commit');

    const bodyA = textEnc('{"a":1}');
    const first = await writeGuarded(raw, 'a.json', bodyA, { kind: 'absent' });
    assert.equal(first.postWriteVerification, 'immediate');
    assert.deepEqual(raw.defaultReadPin, oldPin, 'writeGuarded 本身不移动 defaultPin');

    const remoteAfterFirst = gitText(
      ['--git-dir', bare, 'rev-parse', GIT_V2_DEFAULT_BRANCH],
      tmpdir(),
    );
    assert.notEqual(remoteAfterFirst, oldPin.oid, '远端已推进，默认 pin 仍是旧提交');
    // 默认 pin（旧提交）里没有 a.json；远端最新提交已有。预检冲突时显式 fetch 新鲜 pin 再判，
    // 幂等重放应成功而不是误报冲突。
    const pinBeforeReplay = raw.defaultReadPin;
    const replay = await writeGuarded(raw, 'a.json', bodyA, {
      kind: 'hash',
      hash: hashBytes(bodyA),
    });
    assert.equal(replay.guard, 'recheck');
    assert.deepEqual(
      raw.defaultReadPin,
      pinBeforeReplay,
      'fresh-pin 预检与写后均不得移动 defaultPin（仍绑定旧提交）',
    );
    assert.deepEqual(raw.defaultReadPin, oldPin);
    assert.equal(remoteBlob(bare, GIT_V2_DEFAULT_BRANCH, 'objects/a.json'), '{"a":1}');

    // 显式推进到当前远端提交后，第三方再推进同一对象；此时默认 pin 上的期望匹配，
    // 写会走到 push 非快进 → 必须以 provider conflict 呈现，且远端保持第三方的 B 不被覆盖。
    const pinBeforeThirdParty = await raw.openRemotePin();
    assert.equal(
      (pinBeforeThirdParty as { readonly oid?: string }).oid,
      gitText(['--git-dir', bare, 'rev-parse', GIT_V2_DEFAULT_BRANCH], tmpdir()),
    );
    assert.deepEqual(raw.defaultReadPin, pinBeforeThirdParty);
    await pushThirdPartyCommit(bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/a.json': '{"a":"third-party"}',
    });
    await assert.rejects(
      () => writeGuarded(raw, 'a.json', bodyA, { kind: 'hash', hash: hashBytes(bodyA) }),
      (err: unknown) => {
        assert.equal(isProviderConflict(err), true, 'push 非快进必须以 provider conflict 呈现');
        return true;
      },
    );
    assert.equal(remoteBlob(bare, GIT_V2_DEFAULT_BRANCH, 'objects/a.json'), '{"a":"third-party"}');
    assert.deepEqual(raw.defaultReadPin, pinBeforeThirdParty, 'push 冲突失败后 defaultPin 仍不变');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B-09 边角：openRemotePin 成功后清理旧 lastPostWritePin，写后复核使用新默认 pin 而非更旧提交', async () => {
  const { root, bare, workdir } = await makeGitEnv('dsh-wg-openpin-clear-');
  try {
    await seedGitRemote(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const raw = gitProviderFor(workdir, bare);
    await raw.connect();
    const oldPin = raw.defaultReadPin;
    assert.ok(oldPin !== undefined);

    const bodyA = textEnc('{"a":1}');
    const written = await writeGuarded(raw, 'a.json', bodyA, { kind: 'absent' });
    assert.equal(written.postWriteVerification, 'immediate');
    assert.deepEqual(raw.defaultReadPin, oldPin, '写后 defaultPin 未动，验证 pin 是本次提交');

    // 第三方推进同一对象；openRemotePin 显式推进默认 pin 后，旧 lastPostWritePin 必须被清理，
    // 否则写后复核会误读更旧的本地提交（A）而非新默认 pin 的远端事实（B）。
    await pushThirdPartyCommit(bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/a.json': '{"a":"third-party"}',
    });
    const newPin = await raw.openRemotePin();
    assert.notDeepEqual(newPin, oldPin);
    assert.deepEqual(raw.defaultReadPin, newPin);
    assert.equal(
      (newPin as { readonly oid?: string }).oid,
      gitText(['--git-dir', bare, 'rev-parse', GIT_V2_DEFAULT_BRANCH], tmpdir()),
    );

    const view = await raw.openWritePostVerify();
    assert.equal(view.kind, 'pinned');
    if (view.kind === 'pinned') {
      assert.deepEqual(
        await view.read({ key: 'a.json' }),
        textEnc('{"a":"third-party"}'),
        'openRemotePin 后写后复核必须跟随新默认 pin，不能读过期的 lastPostWritePin',
      );
    }
    assert.deepEqual(raw.defaultReadPin, newPin);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});
