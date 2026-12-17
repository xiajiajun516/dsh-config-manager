/**
 * B-12(a)：固定 pin 逻辑树视图（`openRemoteCommitTreeView`）。
 *
 * 全部使用 mkdtemp 创建的真实裸远端、真实 v2 workdir、真实 `GitProvider` 与真实
 * `composeProviderStack`（明文 / chunking / 加密+分块），不触碰任何真实用户仓库。
 * 固定视图必须只读 pin 指向的 committed-tree：不读工作树/HEAD、不移动 defaultPin、
 * 不写 lastPostWritePin/batchPin、不启动写或推送；失败不折成 ok([])。
 */
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { GitProvider, GIT_V2_DEFAULT_BRANCH } from './git-provider.ts';
import type { GitProviderOptions, RemoteCommitTreeViewProvider } from './git-provider.ts';
import type { ProviderReadPin } from '../repair-contracts.ts';
import { isSyncTransportError } from '../../transport.ts';
import { composeProviderStack } from '../security/provider-stack.ts';
import {
  CHANNEL_PASSWORD_KEY_ID,
  createPasswordSnapshotCipher,
} from '../security/encrypted-provider.ts';
import { resetWorkdirLockChainsForTest } from '../../../utils/workdir-lock.ts';

const textEnc = (text: string): Uint8Array => new TextEncoder().encode(text);

// CI 运行器无全局 git 身份：所有 plumbing 子进程显式带测试身份（含 commit-tree）。
const GIT_TEST_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
}

function gitAsync(args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, env: GIT_TEST_ENV },
      (err, stdout, stderr) => {
        if (err !== null) {
          reject(new Error(`git ${args.join(' ')} failed: ${String(stderr)}`));
          return;
        }
        resolve({ stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

function gitStdout(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: GIT_TEST_ENV,
  }).trim();
}

function gitBuffer(args: string[], cwd: string): Buffer {
  return execFileSync('git', args, {
    cwd,
    maxBuffer: 32 * 1024 * 1024,
    env: GIT_TEST_ENV,
  }) as Buffer;
}

function gitInput(args: string[], cwd: string, input: Buffer): string {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: GIT_TEST_ENV,
  }).trim();
}

async function makeEnv(prefix: string): Promise<{ root: string; bare: string; workdir: string }> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const bare = join(root, 'remote.git');
  const workdir = join(root, 'sync', 'v2', 'work');
  await gitAsync(['init', '--bare', '-q', bare], root);
  return { root, bare, workdir };
}

async function seedFiles(bare: string, branch: string, files: Record<string, string | Buffer>): Promise<string> {
  const seed = await mkdtemp(join(tmpdir(), 'dsh-b12-seed-'));
  try {
    await gitAsync(['init', '-q', '-b', branch], seed);
    await gitAsync(['config', 'user.email', 't@t'], seed);
    await gitAsync(['config', 'user.name', 't'], seed);
    for (const [rel, body] of Object.entries(files)) {
      const abs = join(seed, ...rel.split('/'));
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, body);
    }
    await gitAsync(['add', '-A'], seed);
    await gitAsync(['commit', '-q', '-m', 'seed'], seed);
    await gitAsync(['push', '-q', bare, `HEAD:refs/heads/${branch}`], seed);
    return (await gitAsync(['rev-parse', 'HEAD'], seed)).stdout.trim();
  } finally {
    await rm(seed, { recursive: true, force: true });
  }
}

async function advanceRemote(
  bare: string,
  branch: string,
  mutate: (dir: string) => Promise<void>,
): Promise<string> {
  const seed = await mkdtemp(join(tmpdir(), 'dsh-b12-advance-'));
  try {
    await gitAsync(['clone', '-q', '-b', branch, bare, seed], tmpdir());
    await gitAsync(['config', 'user.email', 't@t'], seed);
    await gitAsync(['config', 'user.name', 't'], seed);
    await mutate(seed);
    await gitAsync(['add', '-A'], seed);
    await gitAsync(['commit', '-q', '-m', 'advance'], seed);
    await gitAsync(['push', '-q', 'origin', `HEAD:refs/heads/${branch}`], seed);
    return (await gitAsync(['rev-parse', 'HEAD'], seed)).stdout.trim();
  } finally {
    await rm(seed, { recursive: true, force: true });
  }
}

function gitProvider(workdir: string, bare: string, extra: Partial<GitProviderOptions> = {}): GitProvider {
  return new GitProvider({
    workdir,
    repoUrl: bare,
    branch: GIT_V2_DEFAULT_BRANCH,
    isolatedBranch: true,
    id: 'git:b12-pinned-tree',
    ...extra,
  });
}

function pinOidOf(pin: ProviderReadPin | undefined): string {
  assert.ok(pin !== undefined, 'pin must be established');
  assert.equal(pin.kind, 'git-commit');
  if (pin.kind !== 'git-commit') throw new Error('expected git-commit pin');
  return pin.oid;
}

function remoteTree(bare: string, branch: string): string[] {
  return gitStdout(['--git-dir', bare, 'ls-tree', '-r', '--name-only', branch], tmpdir())
    .split('\n').filter(Boolean).sort();
}

function remoteCommitCount(bare: string, branch: string): string {
  return gitStdout(['--git-dir', bare, 'rev-list', '--count', branch], tmpdir());
}

function workdirHead(workdir: string): string {
  return gitStdout(['rev-parse', 'HEAD'], workdir);
}

function payloadWithMarker(length: number, marker: string): Uint8Array {
  const head = textEnc(`{"note":"${marker}","pad":`);
  const out = new Uint8Array(length);
  out.set(head.subarray(0, Math.min(head.length, length)), 0);
  for (let i = head.length; i < length; i += 1) out[i] = (i * 13 + 7) & 0xff;
  return out;
}

function makeCorruptObjectsRootCommit(bare: string, branch: string): string {
  // objects/evil 是 symlink(120000)：listDetailed 必须判 corrupt，不得当普通对象或空列表。
  const evilBlob = gitInput(['--git-dir', bare, 'hash-object', '-w', '--stdin'], tmpdir(), Buffer.from('target'));
  const inner = gitInput(
    ['--git-dir', bare, 'mktree', '-z'],
    tmpdir(),
    Buffer.concat([Buffer.from(`120000 blob ${evilBlob}\t`, 'ascii'), Buffer.from('evil\0')]),
  );
  const outer = gitInput(
    ['--git-dir', bare, 'mktree', '-z'],
    tmpdir(),
    Buffer.concat([Buffer.from(`040000 tree ${inner}\tobjects\0`, 'ascii')]),
  );
  const commit = gitInput(
    ['--git-dir', bare, 'commit-tree', outer, '-m', 'corrupt objects root'],
    tmpdir(),
    Buffer.alloc(0),
  );
  gitStdout(['--git-dir', bare, 'update-ref', `refs/heads/${branch}`, commit], tmpdir());
  return commit;
}

function makeEmptyObjectsRootCommit(bare: string, branch: string): string {
  // objectsRoot 存在但是空树：固定 pin 视图必须报 missing，不得返回 ok([]) 假阴性。
  const inner = gitInput(['--git-dir', bare, 'mktree', '-z'], tmpdir(), Buffer.alloc(0));
  const outer = gitInput(
    ['--git-dir', bare, 'mktree', '-z'],
    tmpdir(),
    Buffer.concat([Buffer.from(`040000 tree ${inner}\tobjects\0`, 'ascii')]),
  );
  const commit = gitInput(
    ['--git-dir', bare, 'commit-tree', outer, '-m', 'empty objects tree'],
    tmpdir(),
    Buffer.alloc(0),
  );
  gitStdout(['--git-dir', bare, 'update-ref', `refs/heads/${branch}`, commit], tmpdir());
  return commit;
}

async function viewHookOf(
  provider: object,
): Promise<RemoteCommitTreeViewProvider> {
  const hook = provider as Partial<RemoteCommitTreeViewProvider>;
  assert.equal(typeof hook.openRemoteCommitTreeView, 'function', '固定 pin 树视图钩子必须存在');
  return hook as RemoteCommitTreeViewProvider;
}

/* ------------------------------------------------------------------ */
/* 明文：固定 pin 视图只读该 pin 的 committed-tree                     */
/* ------------------------------------------------------------------ */

test('B-12(a) 明文：固定 pin 列表/读取只来自该 pin；远端与工作区再变仍读旧 pin；显式 pin 可用；defaultPin 不动', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-b12-plain-');
  try {
    const seed1 = await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/manifest.json': '{"v":1}',
      'objects/a.json': 'A-old',
    });
    const provider = gitProvider(workdir, bare);
    await provider.connect();
    const pin1 = provider.defaultReadPin;
    assert.equal(pinOidOf(pin1), seed1, 'connect 后 defaultPin 必须是第一个远端提交');

    const view1 = await provider.openRemoteCommitTreeView();
    assert.equal(view1.kind, 'pinned');
    assert.deepEqual(view1.pin, { kind: 'git-commit', oid: seed1 });
    assert.deepEqual((await view1.list()).map((o) => o.key), ['a.json', 'manifest.json']);
    assert.deepEqual(Buffer.from(await view1.read({ key: 'a.json' })), Buffer.from('A-old'));
    assert.deepEqual(Buffer.from(await view1.read('manifest.json')), Buffer.from('{"v":1}'));
    await assert.rejects(
      () => view1.read('b.json'),
      (err: unknown) => isSyncTransportError(err) && err.kind === 'notfound',
      '旧 pin 树里不存在的 key 必须 notfound，不得从别处读',
    );
    assert.deepEqual(provider.defaultReadPin, pin1, 'open/list/read 视图不得移动 defaultPin');

    // 远端推进到第二个提交，同时把工作树弄脏（未追踪/改写/删除）
    const seed2 = await advanceRemote(bare, GIT_V2_DEFAULT_BRANCH, async (dir) => {
      await writeFile(join(dir, 'objects', 'a.json'), 'A-new');
      await writeFile(join(dir, 'objects', 'b.json'), 'B-new');
    });
    assert.notEqual(seed2, seed1);
    await writeFile(join(workdir, 'objects', 'ghost.json'), 'ghost');
    await writeFile(join(workdir, 'objects', 'a.json'), 'EVIL-WORKTREE');
    const headBefore = workdirHead(workdir);
    const commitsBefore = remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH);

    assert.deepEqual(
      (await view1.list()).map((o) => o.key),
      ['a.json', 'manifest.json'],
      '远端/工作区变化后固定视图列表必须仍来自旧 pin',
    );
    assert.deepEqual(
      Buffer.from(await view1.read('a.json')),
      Buffer.from('A-old'),
      '固定视图必须读过旧 pin 字节，不能读工作树 EVIL-WORKTREE 或新远端 A-new',
    );
    await assert.rejects(
      () => view1.read('b.json'),
      (err: unknown) => isSyncTransportError(err) && err.kind === 'notfound',
    );
    assert.deepEqual(provider.defaultReadPin, pin1, '固定视图读取不得移动 defaultPin');
    assert.equal(workdirHead(workdir), headBefore, '视图操作不得移动工作树 HEAD / 产生本地提交');
    assert.equal(remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH), commitsBefore, '视图操作不得写远端');
    assert.equal(await readFile(join(workdir, 'objects', 'ghost.json'), 'utf8'), 'ghost');
    assert.equal(await readFile(join(workdir, 'objects', 'a.json'), 'utf8'), 'EVIL-WORKTREE');

    // 显式 pin：即使 defaultPin 推进，也能按传入 pin 固定旧树
    const explicitOld = await provider.openRemoteCommitTreeView(pin1);
    const pin2 = await provider.openRemotePin();
    assert.deepEqual(pin2, { kind: 'git-commit', oid: seed2 });
    assert.deepEqual(provider.defaultReadPin, pin2);
    assert.deepEqual(Buffer.from(await view1.read('a.json')), Buffer.from('A-old'));
    assert.deepEqual((await explicitOld.list()).map((o) => o.key), ['a.json', 'manifest.json']);
    assert.deepEqual(Buffer.from(await explicitOld.read('a.json')), Buffer.from('A-old'));

    // 新视图跟随新默认 pin，看到第二个提交的树
    const view2 = await provider.openRemoteCommitTreeView();
    assert.deepEqual(view2.pin, { kind: 'git-commit', oid: seed2 });
    assert.deepEqual((await view2.list()).map((o) => o.key), ['a.json', 'b.json', 'manifest.json']);
    assert.deepEqual(Buffer.from(await view2.read('a.json')), Buffer.from('A-new'));
    assert.deepEqual(Buffer.from(await view2.read('b.json')), Buffer.from('B-new'));
    assert.deepEqual(provider.defaultReadPin, pin2, '新视图操作也不得移动当前 defaultPin');

    // 显式传入旧 pin（defaultPin 已是新 pin）仍读旧树
    const explicitOld2 = await provider.openRemoteCommitTreeView(pin1);
    assert.deepEqual(Buffer.from(await explicitOld2.read('a.json')), Buffer.from('A-old'));
    assert.deepEqual(provider.defaultReadPin, pin2);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* 分块（真实 stack）                                                  */
/* ------------------------------------------------------------------ */

test('B-12(a) 分块真实 stack：固定 pin list 返回逻辑对象键、read 返回明文原字节、chunks 不泄露、defaultPin 不动', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-b12-chunk-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const raw = gitProvider(workdir, bare);
    await raw.connect();
    const stack = composeProviderStack(raw, { chunking: { chunkSizeBytes: 64 } });
    const hook = await viewHookOf(stack.provider);

    const big = payloadWithMarker(300, 'chunk-payload');
    const small = textEnc('{"small":true}');
    await stack.provider.write('big.json', big);
    await stack.provider.write('small.json', small);

    // 写入不移动 defaultPin；显式 openRemotePin 得到包含写入的新固定 pin
    const oldPin = raw.defaultReadPin;
    const pin = await raw.openRemotePin();
    assert.notDeepEqual(pin, oldPin);
    const pinBefore = raw.defaultReadPin;
    assert.deepEqual(pinBefore, pin);

    const view = await hook.openRemoteCommitTreeView!(pin);
    assert.equal(view.kind, 'pinned');
    assert.deepEqual(view.pin, pin);
    const keys = (await view.list()).map((o) => o.key);
    assert.deepEqual(keys, ['big.json', 'manifest.json', 'small.json']);
    assert.ok(keys.every((k) => !k.startsWith('chunks/')), '物理 chunks 不得作为逻辑对象暴露');
    assert.deepEqual(Buffer.from(await view.read('big.json')), Buffer.from(big));
    assert.deepEqual(Buffer.from(await view.read({ key: 'small.json' })), Buffer.from(small));
    const detailed = await view.listDetailed();
    assert.equal(detailed.kind, 'ok');
    if (detailed.kind === 'ok') {
      assert.deepEqual(detailed.objects.map((o) => o.key), keys);
      assert.ok(detailed.objects.every((o) => o.hash === undefined), '列表不得编造逻辑身份哈希');
    }
    const physicalTree = remoteTree(bare, GIT_V2_DEFAULT_BRANCH);
    assert.ok(
      physicalTree.some((p) => p.startsWith('objects/chunks/')),
      '大对象必须真的写入物理 chunks/*（证明 list 过滤的是真实分块）',
    );
    assert.deepEqual(raw.defaultReadPin, pinBefore, '视图 list/read 不得移动 defaultPin');

    // 之后远端再变化（再写一个对象 → 新提交），固定视图仍读旧 pin 快照且看不到新对象
    await stack.provider.write('later.json', textEnc('{"later":true}'));
    assert.deepEqual((await view.list()).map((o) => o.key), ['big.json', 'manifest.json', 'small.json']);
    assert.deepEqual(Buffer.from(await view.read('big.json')), Buffer.from(big));
    await assert.rejects(
      () => view.read('later.json'),
      (err: unknown) => isSyncTransportError(err) && err.kind === 'notfound',
    );
    assert.deepEqual(raw.defaultReadPin, pinBefore, '后续写与视图读取都不得移动 defaultPin');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* 加密+分块（真实 stack）                                             */
/* ------------------------------------------------------------------ */

test('B-12(a) 加密+分块真实 stack：固定 pin 视图返回逻辑明文域、远端物理对象不泄露明文、defaultPin 不动', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-b12-enc-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const cipher = createPasswordSnapshotCipher('b12-stack-pass', 'git:b12-pinned-tree');
    const raw = gitProvider(workdir, bare);
    await raw.connect();
    const stack = composeProviderStack(raw, {
      encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
      chunking: { chunkSizeBytes: 64 },
    });
    const hook = await viewHookOf(stack.provider);

    const marker = 'b12-plaintext-secret-marker';
    const big = payloadWithMarker(320, marker);
    const small = textEnc(JSON.stringify({ marker }));
    assert.ok(big.byteLength > 64, '夹具必须大于 chunkSize 以真正分块');
    await stack.provider.write('big.json', big);
    await stack.provider.write('small.json', small);

    // 远端物理对象：存在 chunks/*，且任意 blob 都不含明文 marker（密文 + 密文块）
    const physicalTree = remoteTree(bare, GIT_V2_DEFAULT_BRANCH);
    assert.ok(physicalTree.some((p) => p.startsWith('objects/chunks/')), '大对象必须真的写入物理 chunks');
    for (const path of physicalTree) {
      const blob = gitBuffer(['--git-dir', bare, 'cat-file', 'blob', `${GIT_V2_DEFAULT_BRANCH}:${path}`], tmpdir());
      assert.equal(blob.includes(Buffer.from(marker)), false, `远端物理对象不得泄露明文：${path}`);
    }

    const oldPin = raw.defaultReadPin;
    const pin = await raw.openRemotePin();
    assert.notDeepEqual(pin, oldPin);
    const pinBefore = raw.defaultReadPin;
    const commitsBefore = remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH);

    const view = await hook.openRemoteCommitTreeView!();
    assert.equal(view.kind, 'pinned');
    assert.deepEqual(view.pin, pin);
    const keys = (await view.list()).map((o) => o.key);
    assert.deepEqual(keys, ['big.json', 'manifest.json', 'small.json']);
    assert.ok(keys.every((k) => !k.startsWith('chunks/')), '物理 chunks 不得作为逻辑对象暴露');
    assert.deepEqual(Buffer.from(await view.read('big.json')), Buffer.from(big), 'read 必须返回逻辑明文原字节');
    assert.deepEqual(Buffer.from(await view.read({ key: 'small.json' })), Buffer.from(small));
    assert.deepEqual(raw.defaultReadPin, pinBefore, '视图 list/read 不得移动 defaultPin');
    assert.equal(remoteCommitCount(bare, GIT_V2_DEFAULT_BRANCH), commitsBefore, '视图操作不得写远端');

    // 之后远端再变化（新对象 → 新提交），固定视图仍读旧 pin 快照
    await stack.provider.write('later.json', textEnc(JSON.stringify({ marker: 'later' })));
    assert.deepEqual((await view.list()).map((o) => o.key), ['big.json', 'manifest.json', 'small.json']);
    assert.deepEqual(Buffer.from(await view.read('big.json')), Buffer.from(big));
    await assert.rejects(
      () => view.read('later.json'),
      (err: unknown) => isSyncTransportError(err) && err.kind === 'notfound',
    );
    assert.deepEqual(raw.defaultReadPin, pinBefore);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* 逻辑域根级空 / 分块与解密错误传播（#W135 M1）                        */
/* ------------------------------------------------------------------ */

test('B-12(a) M1：根级仅物理 chunks 时 chunking 与加密+分块真实 stack 都归一 missing，子前缀仍 ok([])', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-b12-chunks-only-');
  try {
    // 远端提交仅含 objects/chunks/... 物理对象，没有任何逻辑对象
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/chunks/domain-x/0123456789abcdef0123456789abcdef': 'opaque-chunk-bytes',
    });
    const raw = gitProvider(workdir, bare);
    await raw.connect();
    const pinBefore = raw.defaultReadPin;

    // raw 明文视图仍如实列出物理对象（分块过滤属于 stack 逻辑域职责）
    const rawView = await raw.openRemoteCommitTreeView();
    assert.equal((await rawView.listDetailed()).kind, 'ok');
    assert.deepEqual(
      (await rawView.list()).map((o) => o.key),
      ['chunks/domain-x/0123456789abcdef0123456789abcdef'],
    );

    // chunking stack：chunks/* 被过滤后逻辑对象为空 → 根级归一 missing，list 抛 object-list-missing
    const chunkStack = composeProviderStack(raw, { chunking: { chunkSizeBytes: 64 } });
    const chunkHook = await viewHookOf(chunkStack.provider);
    const chunkView = await chunkHook.openRemoteCommitTreeView!();
    assert.equal((await chunkView.listDetailed()).kind, 'missing');
    await assert.rejects(
      () => chunkView.list(),
      (err: unknown) => isSyncTransportError(err) && err.code === 'object-list-missing',
      '根级只有物理 chunks 时 list 必须抛 object-list-missing，不得返回 []',
    );
    // 子前缀无对象保持 ok([])（钉住“仅根级归一”）
    const chunkSub = await chunkView.listDetailed('does-not-exist/');
    assert.equal(chunkSub.kind, 'ok');
    if (chunkSub.kind === 'ok') assert.deepEqual(chunkSub.objects, []);
    assert.deepEqual(await chunkView.list('does-not-exist/'), []);
    // 非法前缀不得被误判为根级 missing（沿用 normalizeListPrefix 口径 → corrupt）
    assert.equal((await chunkView.listDetailed('../escape')).kind, 'corrupt');

    // 加密+chunking stack：同样根级 missing / list 抛错，不返回 ok([]) / []
    const cipher = createPasswordSnapshotCipher('b12-chunks-only-pass', 'git:b12-pinned-tree');
    const encStack = composeProviderStack(raw, {
      encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
      chunking: { chunkSizeBytes: 64 },
    });
    const encHook = await viewHookOf(encStack.provider);
    const encView = await encHook.openRemoteCommitTreeView!();
    assert.equal((await encView.listDetailed()).kind, 'missing');
    await assert.rejects(
      () => encView.list(),
      (err: unknown) => isSyncTransportError(err) && err.code === 'object-list-missing',
    );
    const encSub = await encView.listDetailed('does-not-exist/');
    assert.equal(encSub.kind, 'ok');
    if (encSub.kind === 'ok') assert.deepEqual(encSub.objects, []);
    assert.equal((await encView.listDetailed('../escape')).kind, 'corrupt');
    assert.deepEqual(raw.defaultReadPin, pinBefore);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B-12(a) 固定 pin 分块视图：被篡改的物理 chunk 读取时明确报 chunk-corrupt，不返回空', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-b12-chunk-tamper-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const raw = gitProvider(workdir, bare);
    await raw.connect();
    const stack = composeProviderStack(raw, { chunking: { chunkSizeBytes: 64 } });
    const big = payloadWithMarker(260, 'tamper-target');
    await stack.provider.write('big.json', big);

    const chunkPath = remoteTree(bare, GIT_V2_DEFAULT_BRANCH).find((p) => p.startsWith('objects/chunks/'));
    if (chunkPath === undefined) throw new Error('fixture must contain a physical chunk');
    await advanceRemote(bare, GIT_V2_DEFAULT_BRANCH, async (dir) => {
      const abs = join(dir, ...chunkPath.split('/'));
      const existing = await readFile(abs);
      const tampered = Buffer.from(existing);
      tampered.writeUInt8((tampered.readUInt8(0) ^ 0xff) & 0xff, 0);
      await writeFile(abs, tampered);
    });

    const pin = await raw.openRemotePin();
    const hook = await viewHookOf(stack.provider);
    const view = await hook.openRemoteCommitTreeView!(pin);
    assert.ok((await view.list()).some((o) => o.key === 'big.json'), '逻辑对象键仍可见');
    await assert.rejects(
      () => view.read('big.json'),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.code, 'chunk-corrupt');
        return true;
      },
      '被篡改的 chunk 必须显式报 chunk-corrupt，绝不返回空/伪明文',
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B-12(a) 固定 pin 加密+分块视图：错密钥读取明确 auth-failed，不返回空', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-b12-wrong-key-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const rightCipher = createPasswordSnapshotCipher('b12-right-pass', 'git:b12-pinned-tree');
    const raw = gitProvider(workdir, bare);
    await raw.connect();
    const rightStack = composeProviderStack(raw, {
      encryption: { cipher: rightCipher, keyId: CHANNEL_PASSWORD_KEY_ID },
      chunking: { chunkSizeBytes: 64 },
    });
    await rightStack.provider.write('big.json', payloadWithMarker(260, 'wrong-key-payload'));
    const pin = await raw.openRemotePin();

    const wrongCipher = createPasswordSnapshotCipher('b12-wrong-pass', 'git:b12-pinned-tree');
    const wrongStack = composeProviderStack(raw, {
      encryption: { cipher: wrongCipher, keyId: CHANNEL_PASSWORD_KEY_ID },
      chunking: { chunkSizeBytes: 64 },
    });
    const hook = await viewHookOf(wrongStack.provider);
    const view = await hook.openRemoteCommitTreeView!(pin);
    assert.deepEqual((await view.list()).map((o) => o.key), ['big.json', 'manifest.json']);
    await assert.rejects(
      () => view.read('big.json'),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal((err as { code?: unknown }).code, 'auth-failed');
        return true;
      },
      '错密钥读取必须显式报解密错误，绝不返回空/伪明文',
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* 缺 pin / 空树 / 对象根 missing / 损坏 / 读取失败                     */
/* ------------------------------------------------------------------ */

test('B-12(a) 缺 pin 与不可用 pin：明确 remote-pin-unavailable，不伪造空树', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-b12-nopin-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const provider = gitProvider(workdir, bare);
    // 未 connect/openRemotePin：没有固定 pin
    await assert.rejects(
      () => provider.openRemoteCommitTreeView(),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.code, 'remote-pin-unavailable');
        return true;
      },
    );
    const stack = composeProviderStack(provider, { chunking: true });
    const hook = await viewHookOf(stack.provider);
    await assert.rejects(
      () => hook.openRemoteCommitTreeView!(),
      (err: unknown) => isSyncTransportError(err) && err.code === 'remote-pin-unavailable',
      '真实 stack 在无 pin 时同样必须显式 unavailable',
    );

    // 有默认 pin，但显式传入的 pin 提交对象不在本地对象库（未 fetch）→ 明确 unavailable
    await provider.connect();
    await assert.rejects(
      () => provider.openRemoteCommitTreeView({ kind: 'git-commit', oid: '0'.repeat(40) }),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.code, 'remote-pin-unavailable');
        return true;
      },
    );
    assert.ok(provider.defaultReadPin !== undefined, '失败的视图打开不得清除既有 defaultPin');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B-12(a) 空树 / 对象根 missing：三态 missing + list 抛 object-list-missing，绝不 ok([])', async () => {
  // 1) 远端提交存在但没有 objectsRoot
  const first = await makeEnv('dsh-b12-missing-root-');
  try {
    await seedFiles(first.bare, GIT_V2_DEFAULT_BRANCH, { 'README.md': 'no objects root here' });
    const provider = gitProvider(first.workdir, first.bare);
    await provider.connect();
    const pinBefore = provider.defaultReadPin;
    const view = await provider.openRemoteCommitTreeView();
    const detailed = await view.listDetailed();
    assert.equal(detailed.kind, 'missing', '对象根不存在必须是 missing，不是 ok([])');
    await assert.rejects(
      () => view.list(),
      (err: unknown) => isSyncTransportError(err) && err.code === 'object-list-missing',
    );
    const stack = composeProviderStack(provider, { chunking: true });
    const hook = await viewHookOf(stack.provider);
    const stackView = await hook.openRemoteCommitTreeView!();
    assert.equal((await stackView.listDetailed()).kind, 'missing');
    await assert.rejects(
      () => stackView.list(),
      (err: unknown) => isSyncTransportError(err) && err.code === 'object-list-missing',
    );
    assert.deepEqual(provider.defaultReadPin, pinBefore);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(first.root, { recursive: true, force: true });
  }

  // 2) 空远端：connect 建立合成空 tree commit pin，固定视图同样报 missing（不得伪造空列表）
  const second = await makeEnv('dsh-b12-empty-tree-');
  try {
    const provider = gitProvider(second.workdir, second.bare);
    await provider.connect();
    assert.ok(provider.defaultReadPin !== undefined);
    const view = await provider.openRemoteCommitTreeView();
    assert.equal((await view.listDetailed()).kind, 'missing');
    await assert.rejects(
      () => view.list(),
      (err: unknown) => isSyncTransportError(err) && err.code === 'object-list-missing',
    );
    await assert.rejects(
      () => view.read('manifest.json'),
      (err: unknown) => isSyncTransportError(err) && err.kind === 'notfound',
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(second.root, { recursive: true, force: true });
  }

  // 3) objectsRoot 指向空树（root 存在但没有任何对象）：同样报 missing，不得返回 ok([])
  const third = await makeEnv('dsh-b12-empty-objects-tree-');
  try {
    const emptyObjectsCommit = makeEmptyObjectsRootCommit(third.bare, GIT_V2_DEFAULT_BRANCH);
    const provider = gitProvider(third.workdir, third.bare);
    await provider.connect();
    assert.equal(pinOidOf(provider.defaultReadPin), emptyObjectsCommit);
    const view = await provider.openRemoteCommitTreeView();
    assert.equal((await view.listDetailed()).kind, 'missing', '根级空树不得返回 ok([])');
    await assert.rejects(
      () => view.list(),
      (err: unknown) => isSyncTransportError(err) && err.code === 'object-list-missing',
    );
    const stack = composeProviderStack(provider, { chunking: true });
    const hook = await viewHookOf(stack.provider);
    const stackView = await hook.openRemoteCommitTreeView!();
    assert.equal((await stackView.listDetailed()).kind, 'missing');
    await assert.rejects(
      () => stackView.list(),
      (err: unknown) => isSyncTransportError(err) && err.code === 'object-list-missing',
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(third.root, { recursive: true, force: true });
  }
});

test('B-12(a) 对象根损坏：三态 corrupt + list 抛 object-list-corrupt；读取缺失 key 报 notfound', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-b12-corrupt-');
  try {
    const corruptCommit = makeCorruptObjectsRootCommit(bare, GIT_V2_DEFAULT_BRANCH);
    const provider = gitProvider(workdir, bare);
    await provider.connect();
    assert.equal(pinOidOf(provider.defaultReadPin), corruptCommit);
    const view = await provider.openRemoteCommitTreeView();
    const detailed = await view.listDetailed();
    assert.equal(detailed.kind, 'corrupt', '含 symlink 的对象根必须判 corrupt，不得当空或普通对象');
    if (detailed.kind === 'corrupt') assert.equal(detailed.reason, 'unsupported-entry-type');
    await assert.rejects(
      () => view.list(),
      (err: unknown) => isSyncTransportError(err) && err.code === 'object-list-corrupt',
    );
    await assert.rejects(
      () => provider.openRemoteCommitTreeView().then((v) => v.read('manifest.json')),
      (err: unknown) => isSyncTransportError(err) && err.kind === 'notfound',
    );

    // 真实 stack（加密+分块）同样不得把 corrupt 折成空列表
    const cipher = createPasswordSnapshotCipher('b12-corrupt-pass', 'git:b12-pinned-tree');
    const stack = composeProviderStack(provider, {
      encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
      chunking: { chunkSizeBytes: 64 },
    });
    const hook = await viewHookOf(stack.provider);
    const stackView = await hook.openRemoteCommitTreeView!();
    assert.equal((await stackView.listDetailed()).kind, 'corrupt');
    await assert.rejects(
      () => stackView.list(),
      (err: unknown) => isSyncTransportError(err) && err.code === 'object-list-corrupt',
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});
