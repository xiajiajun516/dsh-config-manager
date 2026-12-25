/**
 * git provider 测试（WS-C）。
 *
 * 用**真实 git 仓库**跑，不打桩 git 命令：`defaultGitExec` 本来就有超时与进程树 kill，
 * 用假执行器反而测不到「落盘 → add → commit → 版本」这条真实链路。
 *
 * 钉三件事：
 *   1. 能力如实：git 的 CAS 在分支 ref 级，不是对象级 ⇒ 不声明 conditional-write；
 *   2. R-03 三态 list：对象根不存在 = missing、子目录不存在 = ok([])、根是个文件 = corrupt；
 *   3. 版本是真的：`getVersion` 返回固定 pin tree 中该路径的 blob oid（40 位 sha），
 *      与 `write` 返回的版本一致（写不移动 defaultPin，需重新 openRemotePin）。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isSyncTransportError } from '../../transport.ts';
import { defaultGitExec } from '../../git/git-transport.ts';
import { GIT_V2_DEFAULT_BRANCH, GitProvider } from './git-provider.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { classifyError } from '../coordinator/errors.ts';
import { resetWorkdirLockChainsForTest, workdirLockPath } from '../../../utils/workdir-lock.ts';

/** 建一个空的 git 工作副本。 */
async function makeRepo(): Promise<string> {
  const workdir = await mkdtemp(join(tmpdir(), 'dsh-v2-git-'));
  await defaultGitExec('git', ['init', '-q'], { cwd: workdir });
  await defaultGitExec('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'], {
    cwd: workdir,
  });
  return workdir;
}

function provider(workdir: string): GitProvider {
  return new GitProvider({ workdir, remote: '', id: 'git:test' });
}

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

function headOid(cwd: string): string {
  try {
    return execFileSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

test('能力如实：声明 5 项、不声明 conditional-write，条件删除被拒', async () => {
  const workdir = await makeRepo();
  try {
    const p = provider(workdir);
    assert.deepEqual([...p.capabilities].sort(), ['delete', 'list', 'object-version', 'read', 'write']);
    await assert.rejects(p.remove('objects/a.json', { ifMatch: 'v1' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'protocol');
      assert.equal(err.code, 'provider-unsupported');
      return true;
    });
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test('R-03 三态 list：对象根不存在 = missing；前缀子目录不存在 = ok([])（确知为空）', async () => {
  const workdir = await makeRepo();
  try {
    const p = provider(workdir);
    await p.connect();
    const outcome = await p.listDetailed('');
    assert.equal(outcome.kind, 'missing');
    await assert.rejects(p.list(''), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'object-list-missing');
      return true;
    });

    await p.write('objects/a.json', enc('{"a":1}'));
    await p.openRemotePin();
    const empty = await p.listDetailed('nonexistent-prefix/');
    assert.equal(empty.kind, 'ok', '根在、子目录不在 = 确知为空，不是 missing');
    if (empty.kind === 'ok') assert.deepEqual(empty.objects, []);
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test('R-03 三态 list：对象根是个文件 = corrupt，绝不报成空', async () => {
  const workdir = await makeRepo();
  try {
    // pin 的 committed tree 里 `objects` 是 blob（不是未提交工作树文件）。
    await writeFile(join(workdir, 'objects'), 'not a directory');
    await defaultGitExec('git', ['add', '--', 'objects'], { cwd: workdir });
    await defaultGitExec('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'bad-root'], { cwd: workdir });
    const p = provider(workdir);
    await p.connect();
    const outcome = await p.listDetailed('');
    assert.equal(outcome.kind, 'corrupt');
    if (outcome.kind === 'corrupt') assert.equal(outcome.reason, 'objects-root-not-directory');
    await assert.rejects(p.list(''), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'object-list-corrupt');
      return true;
    });
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test('写入 → 提交 → 版本：返回 40 位 sha，getVersion 一致，read 往返一致', async () => {
  const workdir = await makeRepo();
  try {
    const p = provider(workdir);
    await p.connect();
    const body = enc('{"manifest":true}');
    const ref = await p.write('objects/manifest.json', body);
    assert.equal(ref.key, 'objects/manifest.json');
    assert.equal(ref.size, body.byteLength);
    assert.match(ref.version ?? '', /^[0-9a-f]{40}$/u, '版本必须是真实对象 sha');

    await p.openRemotePin();
    assert.equal(await p.getVersion('objects/manifest.json'), ref.version);
    assert.deepEqual(await p.read(ref), body);

    const listed = await p.listDetailed('');
    assert.equal(listed.kind, 'ok');
    if (listed.kind === 'ok') {
      assert.deepEqual(listed.objects.map((o) => o.key), ['objects/manifest.json']);
      assert.equal(listed.objects[0]?.size, body.byteLength);
    }

    assert.equal(await p.checkIntegrity(ref, hashBytes(body)), 'ok');
    assert.equal(await p.checkIntegrity(ref, hashBytes(enc('other'))), 'mismatch');
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test('删除幂等：不存在的 key 直接返回；存在则提交删除后不再出现在列表', async () => {
  const workdir = await makeRepo();
  try {
    const p = provider(workdir);
    await p.connect();
    await p.remove('objects/never-existed.json');
    await p.write('objects/a.json', enc('x'));
    await p.openRemotePin();
    assert.deepEqual((await p.listDetailed('')).kind, 'ok');
    await p.remove('objects/a.json');
    await p.openRemotePin();
    const listed = await p.listDetailed('');
    // 空目录不进 git tree：删掉最后一个对象后 pin 树里的对象根不存在 → missing（不再是 ok([])）
    assert.equal(listed.kind, 'missing');
    await assert.rejects(p.list(''), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'object-list-missing');
      return true;
    });
    assert.equal(await p.getVersion('objects/a.json'), undefined);
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test('自检与取消：test() 在真仓库返回 ok；已取消的 signal 立刻失败', async () => {
  const workdir = await makeRepo();
  try {
    const p = provider(workdir);
    const probe = await p.test();
    assert.equal(probe.ok, true);

    const controller = new AbortController();
    controller.abort();
    p.setSignal(controller.signal);
    await assert.rejects(p.list(''), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'provider-aborted');
      return true;
    });
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

/* -------------------------------------------------- SYNC-BUSY-02：等锁超时不许落 permanent */

/** 写一把「活进程持有」的新鲜锁，让 provider 的短超时立刻失败。 */
async function holdLockForTest(workdir: string): Promise<string> {
  const lockPath = workdirLockPath(workdir);
  await writeFile(lockPath, JSON.stringify({ pid: process.pid, workDir: workdir }));
  return lockPath;
}

test('SYNC-BUSY-02-01 锁超时 → 可重试 + code=workdir-busy（classifyError 判 transient，不是 permanent）', async () => {
  const workdir = await mkdtemp(join(tmpdir(), 'dsh-v2-busy-'));
  let lockPath = '';
  try {
    lockPath = await holdLockForTest(workdir);
    // timeoutMs 压到 30ms：等待语义不变，只是别让单测等满 120s。
    const p = new GitProvider({ workdir, remote: '', id: 'git:test', timeoutMs: 30 });
    const error = await p.connect().then(() => null, (e: unknown) => e);

    assert.ok(error !== null, '持锁时必须失败，不能悄悄跑起来');
    assert.ok(isSyncTransportError(error), '必须转成 v2 传输层错误，而不是裸抛 WorkdirLockError');
    assert.equal(error.code, 'workdir-busy', 'code 必须保留：客户端 isWorkdirBusyError 与 /diff detail 靠它');
    assert.equal(error.kind, 'timeout', '映射到既有档位 timeout（不新造 kind）');
    assert.equal(error.retryable, true);
    assert.match(error.message, /workdir-busy/, 'message 也写明：/diff 折错误时可能只留 message');

    const failure = classifyError(error);
    assert.equal(failure.class, 'transient', '等锁超时是可重试的时间问题，不是配置错误');
    assert.equal(failure.retryable, true, '必须给 /run 重试机会');
    assert.notEqual(failure.class, 'permanent', '绝不能被归成永久失败');
  } finally {
    if (lockPath !== '') await rm(lockPath, { force: true });
    resetWorkdirLockChainsForTest();
    await rm(workdir, { recursive: true, force: true });
  }
});

test('SYNC-BUSY-02-02 非锁错误原样抛：不许把所有失败都说成可重试', async () => {
  const workdir = await mkdtemp(join(tmpdir(), 'dsh-v2-busy-'));
  try {
    // 假 exec 第一条 git 命令就抛普通错误：withLock 只拦 WorkdirLockError，其余必须原样上行。
    const p = new GitProvider({
      workdir,
      remote: '',
      id: 'git:test',
      exec: async () => { throw new Error('boom-not-a-lock'); },
    });
    const error = await p.connect().then(() => null, (e: unknown) => e);
    assert.ok(error !== null);
    assert.equal((error as { code?: unknown }).code, undefined, '不许被包成 workdir-busy');
    assert.match(String((error as Error).message), /boom-not-a-lock/);
    // 对照：同一条普通错误仍按既有分类走（不因为本卡把未知错误洗成可重试）。
    assert.equal(classifyError(error).class, 'permanent', '未知错误照旧 permanent');
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test('Phase 1.1：isolatedBranch 创建孤立分支 dsh-sync-v2，不污染原 v1 分支根目录', async () => {
  const { execFileSync } = await import('node:child_process');
  const { writeFile } = await import('node:fs/promises');
  const { GIT_V2_DEFAULT_BRANCH } = await import('./git-provider.ts');
  const workdir = await mkdtemp(join(tmpdir(), 'dsh-v2-isolated-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: workdir, stdio: 'ignore' });
    await writeFile(join(workdir, 'v1-snapshot.txt'), 'v1-data', 'utf8');
    execFileSync('git', ['add', 'v1-snapshot.txt'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'v1 commit'], { cwd: workdir, stdio: 'ignore' });

    const p = new GitProvider({
      workdir,
      remote: '',
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:isolated',
    });
    await p.connect();
    await p.write('manifest.json', new TextEncoder().encode('{"ok":true}'));

    const currentBranch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: workdir, encoding: 'utf8' }).trim();
    assert.equal(currentBranch, GIT_V2_DEFAULT_BRANCH);

    const v2Files = execFileSync('git', ['ls-tree', '-r', '--name-only', GIT_V2_DEFAULT_BRANCH], { cwd: workdir, encoding: 'utf8' })
      .trim().split('\n').filter(Boolean);
    assert.deepEqual(v2Files, ['objects/manifest.json'], 'v2 孤立分支只含 objects/，不携带 v1 分支文件');

    const mainFiles = execFileSync('git', ['ls-tree', '-r', '--name-only', 'main'], { cwd: workdir, encoding: 'utf8' })
      .trim().split('\n').filter(Boolean);
    assert.deepEqual(mainFiles, ['v1-snapshot.txt'], 'v1 main 分支完全未被 objects/ 污染');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(workdir, { recursive: true, force: true });
  }
});

test('BUG-26：git push 失败时回滚未推送的本地提交，防止工作副本残留脏对象', async () => {
  const { execFileSync } = await import('node:child_process');
  const root = await mkdtemp(join(tmpdir(), 'dcm-git-push-fail-'));
  const bare = join(root, 'remote.git');
  const workdir = join(root, 'work');
  try {
    execFileSync('git', ['init', '--bare', '-q', bare], { stdio: 'ignore' });
    await (await import('node:fs/promises')).mkdir(workdir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['remote', 'add', 'origin', bare], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['push', '-q', '-u', 'origin', 'main'], { cwd: workdir, stdio: 'ignore' });

    const p = new GitProvider({ workdir, remote: 'origin', branch: 'main', id: 'git:push-fail' });
    await p.connect();
    const headBefore = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workdir, encoding: 'utf8' }).trim();
    // connect 成功后再破坏远端：push 必然失败（错误不得被当成成功）
    await rm(bare, { recursive: true, force: true });

    await assert.rejects(() => p.write('settings/a.json', new TextEncoder().encode('{"a":1}')));

    const headAfter = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workdir, encoding: 'utf8' }).trim();
    assert.equal(headAfter, headBefore, 'push 失败后 HEAD 必须回滚到 push 前');
    assert.equal(
      execFileSync('git', ['status', '--porcelain'], { cwd: workdir, encoding: 'utf8' }).trim(),
      '',
      'push 失败后工作副本必须干净',
    );
    await assert.rejects(() => p.read({ key: 'settings/a.json' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('v2 独立工作副本不存在时：传 repoUrl 自动 init、同步 origin(--push) 并切换孤立分支', async () => {
  const { execFileSync } = await import('node:child_process');
  const root = await mkdtemp(join(tmpdir(), 'dcm-git-v2-bootstrap-'));
  const bare1 = join(root, 'remote1.git');
  const bare2 = join(root, 'remote2.git');
  const workdir = join(root, 'v2', 'work');
  try {
    execFileSync('git', ['init', '--bare', bare1], { stdio: 'ignore' });
    execFileSync('git', ['init', '--bare', bare2], { stdio: 'ignore' });

    const p1 = new GitProvider({
      workdir,
      repoUrl: bare1,
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:bootstrap-1',
    });
    await p1.connect();

    const listed = await p1.listDetailed('');
    assert.equal(listed.kind, 'missing', '空远端首次观测应为 missing，而非 diff-source-failed');
    assert.equal(
      execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: workdir, encoding: 'utf8' }).trim(),
      bare1,
    );
    assert.equal(
      execFileSync('git', ['remote', 'get-url', '--push', 'origin'], { cwd: workdir, encoding: 'utf8' }).trim(),
      bare1,
    );

    // 更换 repoUrl 后再次 connect：origin 与 --push 必须同步跟随
    const p2 = new GitProvider({
      workdir,
      repoUrl: bare2,
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:bootstrap-2',
    });
    await p2.connect();
    assert.equal(
      execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: workdir, encoding: 'utf8' }).trim(),
      bare2,
    );
    assert.equal(
      execFileSync('git', ['remote', 'get-url', '--push', 'origin'], { cwd: workdir, encoding: 'utf8' }).trim(),
      bare2,
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('HTTP(S) 远端网络命令经 GIT_CONFIG_COUNT 注入认证头，token 不进 argv 且错误文案脱敏', async () => {
  const workdir = await mkdtemp(join(tmpdir(), 'dcm-git-v2-auth-'));
  const calls: Array<{ args: string[]; env: Record<string, string> | undefined }> = [];
  const secretToken = 'ghp_super_secret_token_987654321';
  try {
    const remoteOid = 'a'.repeat(40);
    const p = new GitProvider({
      workdir,
      repoUrl: 'https://github.com/acme/private-sync.git',
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      credentials: { getToken: async () => secretToken },
      exec: async (_cmd, args, opts) => {
        calls.push({ args: [...args], env: opts?.env });
        if (args.includes('rev-parse') && args.includes('--show-toplevel')) {
          // workdir 本身就是仓库根：返回带正斜杠的路径，顺带覆盖分隔符归一。
          return { stdout: `${workdir.replace(/\\/g, '/')}\n`, stderr: '', code: 0 };
        }
        if (args.includes('get-url')) {
          return { stdout: 'https://github.com/acme/private-sync.git\n', stderr: '', code: 0 };
        }
        if (args.includes('ls-remote')) {
          return { stdout: `${remoteOid}\trefs/heads/${GIT_V2_DEFAULT_BRANCH}\n`, stderr: '', code: 0 };
        }
        if (args.includes('fetch')) {
          return { stdout: '', stderr: `fatal: Authentication failed for https://oauth2:${secretToken}@github.com/acme/private-sync.git`, code: 128 };
        }
        return { stdout: '', stderr: '', code: 0 };
      },
    });
    const error = await p.connect().then(() => null, (e: unknown) => e);
    assert.ok(error !== null, 'fetch 认证失败必须抛出，不得被 tryGit 吞掉');
    assert.ok(isSyncTransportError(error));
    assert.equal(error.kind, 'auth');
    assert.equal(error.retryable, false);
    assert.equal(error.message.includes(secretToken), false, '错误文案不得包含 token');
    assert.equal(error.message.includes(encodeURIComponent(secretToken)), false);

    const fetchCall = calls.find((c) => c.args.includes('fetch'));
    assert.ok(fetchCall !== undefined, 'connect 必须触发一次 fetch');
    assert.equal(fetchCall.args.join(' ').includes(secretToken), false, 'token 绝不能出现在 argv');
    const envValues = Object.values(fetchCall.env ?? {});
    assert.ok(
      envValues.some((v) => v.startsWith('Authorization: Basic ')),
      'HTTP(S) 网络命令必须通过 GIT_CONFIG_COUNT 注入 Basic 认证头',
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(workdir, { recursive: true, force: true });
  }
});

/* -------------------------------------------------- 回归：子目录 workdir 不得误改父仓 origin */

/** 规范化目录路径（用于断言 rev-parse --show-toplevel 与 workdir 是同一目录）。 */
async function canonicalDir(dir: string): Promise<string> {
  const resolved = await realpath(dir);
  const normalized = resolved.replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/**
 * 夹具：系统临时目录里的父仓库（自带独立 origin）+ 独立测试 bare 远端。
 * 父仓 origin 与 provider 的目标远端不同，才能证明 provider 没有改写父仓 remote。
 */
async function makeNestedFixture(prefix: string): Promise<{
  root: string;
  parent: string;
  bare: string;
  parentOrigin: string;
  parentHead: string;
  parentConfig: Buffer;
}> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const bare = join(root, 'test-remote.git');
  const parent = join(root, 'parent-repo');
  const parentOrigin = 'https://example.invalid/parent-origin.git';
  try {
    execFileSync('git', ['init', '--bare', '-q', bare], { stdio: 'ignore' });
    await mkdir(parent, { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: parent, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'parent@example.com'], { cwd: parent, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Parent'], { cwd: parent, stdio: 'ignore' });
    execFileSync('git', ['remote', 'add', 'origin', parentOrigin], { cwd: parent, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'parent init'], { cwd: parent, stdio: 'ignore' });
    const parentHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: parent, encoding: 'utf8' }).trim();
    const parentConfig = await readFile(join(parent, '.git', 'config'));
    return { root, parent, bare, parentOrigin, parentHead, parentConfig };
  } catch (err) {
    await rm(root, { recursive: true, force: true });
    throw err;
  }
}

test('回归：workdir 位于已有父仓工作树内（非托管）→ 独立 init、父仓 origin/config 逐字节不变、只推自己的远端', async () => {
  const { root, parent, bare, parentOrigin, parentHead, parentConfig } =
    await makeNestedFixture('dcm-git-nested-plain-');
  const workdir = join(parent, 'nested', 'work');
  try {
    await mkdir(workdir, { recursive: true });
    const p = new GitProvider({
      workdir,
      repoUrl: bare,
      branch: 'main',
      id: 'git:nested-nonmanaged',
    });
    const error = await p.connect().then(() => null, (e: unknown) => e);

    assert.deepEqual(
      await readFile(join(parent, '.git', 'config')),
      parentConfig,
      'connect 不得改写父仓 .git/config（包括 origin fetch/push URL）',
    );
    assert.equal(
      execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: parent, encoding: 'utf8' }).trim(),
      parentOrigin,
    );
    assert.equal(
      execFileSync('git', ['remote', 'get-url', '--push', 'origin'], { cwd: parent, encoding: 'utf8' }).trim(),
      parentOrigin,
    );
    assert.equal(
      error,
      null,
      `connect 必须成功：${error instanceof Error ? error.message : String(error)}`,
    );
    assert.equal(existsSync(join(workdir, '.git')), true, 'workdir 必须被初始化为独立仓库');
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: workdir, encoding: 'utf8' }).trim();
    assert.equal(await canonicalDir(top), await canonicalDir(workdir), 'workdir 的仓库根必须就是 workdir 自己');
    assert.equal(
      execFileSync('git', ['rev-parse', 'HEAD'], { cwd: parent, encoding: 'utf8' }).trim(),
      parentHead,
      '父仓 HEAD 不得被 provider 提交推进',
    );

    await p.write('skills/a.md', enc('alpha'));
    const remoteFiles = execFileSync(
      'git',
      ['--git-dir', bare, 'ls-tree', '-r', '--name-only', 'main'],
      { cwd: root, encoding: 'utf8' },
    ).trim().split('\n').filter(Boolean);
    assert.deepEqual(remoteFiles, ['objects/skills/a.md'], '写入只推送到 provider 自己的远端');
    assert.equal(existsSync(join(parent, 'objects')), false, '父仓工作树不得出现 objects/');
    assert.deepEqual(
      await readFile(join(parent, '.git', 'config')),
      parentConfig,
      '写入后父仓 config 仍逐字节不变',
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('回归：托管 v2 workdir（<parent>/sync/v2/work）位于已有父仓工作树内 → 独立 init、父仓 origin/config 逐字节不变', async () => {
  const { root, parent, bare, parentOrigin, parentHead, parentConfig } =
    await makeNestedFixture('dcm-git-nested-managed-');
  const workdir = join(parent, 'sync', 'v2', 'work');
  try {
    const p = new GitProvider({
      workdir,
      repoUrl: bare,
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:nested-managed',
    });
    const error = await p.connect().then(() => null, (e: unknown) => e);

    assert.deepEqual(
      await readFile(join(parent, '.git', 'config')),
      parentConfig,
      'connect 不得改写父仓 .git/config（包括 origin fetch/push URL）',
    );
    assert.equal(
      execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: parent, encoding: 'utf8' }).trim(),
      parentOrigin,
    );
    assert.equal(
      execFileSync('git', ['remote', 'get-url', '--push', 'origin'], { cwd: parent, encoding: 'utf8' }).trim(),
      parentOrigin,
    );
    assert.equal(
      error,
      null,
      `connect 必须成功：${error instanceof Error ? error.message : String(error)}`,
    );
    assert.equal(existsSync(join(workdir, '.git')), true, 'workdir 必须被初始化为独立仓库');
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: workdir, encoding: 'utf8' }).trim();
    assert.equal(await canonicalDir(top), await canonicalDir(workdir), 'workdir 的仓库根必须就是 workdir 自己');
    assert.equal(
      execFileSync('git', ['rev-parse', 'HEAD'], { cwd: parent, encoding: 'utf8' }).trim(),
      parentHead,
      '父仓 HEAD 不得被 provider 提交推进',
    );
    assert.equal(
      execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: workdir, encoding: 'utf8' }).trim(),
      bare,
      'provider 自己的 origin 必须跟随测试目标远端',
    );
    assert.equal(p.defaultReadPin?.kind, 'git-commit', '空远端 pin 必须正常建立');

    await p.write('skills/a.md', enc('alpha'));
    const remoteFiles = execFileSync(
      'git',
      ['--git-dir', bare, 'ls-tree', '-r', '--name-only', GIT_V2_DEFAULT_BRANCH],
      { cwd: root, encoding: 'utf8' },
    ).trim().split('\n').filter(Boolean);
    assert.deepEqual(remoteFiles, ['objects/skills/a.md'], '写入只推送到 provider 自己的远端');
    assert.equal(existsSync(join(parent, 'objects')), false, '父仓工作树不得出现 objects/');
    assert.deepEqual(
      await readFile(join(parent, '.git', 'config')),
      parentConfig,
      '写入后父仓 config 仍逐字节不变',
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('批处理写入：多对象 write/remove 合并为单次 commit + 单次 push 到远端，失败时整批回滚', async () => {
  const { execFileSync } = await import('node:child_process');
  const root = await mkdtemp(join(tmpdir(), 'dcm-git-v2-batch-'));
  const bare = join(root, 'remote.git');
  const bareBroken = join(root, 'broken.git');
  const workdir = join(root, 'v2', 'work');
  try {
    execFileSync('git', ['init', '--bare', bare], { stdio: 'ignore' });
    execFileSync('git', ['init', '--bare', bareBroken], { stdio: 'ignore' });
    const p = new GitProvider({
      workdir,
      repoUrl: bare,
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:batch',
    });
    await p.connect();

    await p.beginBatch();
    await p.write('skills/a.md', enc('alpha'));
    await p.write('skills/b.md', enc('beta'));
    await p.write('manifest.json', enc('{"v":1}'));
    await p.flushBatch('initial batch');

    const objectCommits = execFileSync(
      'git',
      ['log', '--format=%H', GIT_V2_DEFAULT_BRANCH, '--', 'objects'],
      { cwd: bare, encoding: 'utf8' },
    ).trim().split('\n').filter(Boolean);
    assert.equal(objectCommits.length, 1, '3 个对象必须合并为 1 次 commit 推送到远端');

    const remoteFiles = execFileSync(
      'git',
      ['ls-tree', '-r', '--name-only', GIT_V2_DEFAULT_BRANCH],
      { cwd: bare, encoding: 'utf8' },
    ).trim().split('\n').filter(Boolean).sort();
    assert.deepEqual(remoteFiles, ['objects/manifest.json', 'objects/skills/a.md', 'objects/skills/b.md']);

    // 批处理推送失败（connect 后远端不可达）→ 必须回滚到批前 HEAD 且清理未追踪对象
    const broken = new GitProvider({
      workdir,
      repoUrl: bareBroken,
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:batch-fail',
    });
    await broken.connect();
    const headBefore = headOid(workdir);
    await rm(bareBroken, { recursive: true, force: true });
    await broken.beginBatch();
    await broken.write('skills/c.md', enc('gamma'));
    await assert.rejects(() => broken.flushBatch('broken batch'));

    const headAfter = headOid(workdir);
    assert.equal(headAfter, headBefore, '批推送失败后 HEAD 必须回到批前提交');
    await assert.rejects(() => broken.read({ key: 'skills/c.md' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });
    assert.equal(existsSync(join(workdir, 'objects', 'skills', 'c.md')), false, '批回滚后新增对象文件必须被清理');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});
