/**
 * git 通道字节透明回归（2026-12-17-git-byte-transparent-sync T1）。
 *
 * 真实 git 仓库，强制 `core.autocrlf=true` 且 `.gitattributes` 声明 text：
 * 同步写入的字节必须原样进 blob，不能经过工作树过滤器。
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import test from 'node:test';
import type { GitExecFn } from '../../git/git-transport.ts';
import { resetWorkdirLockChainsForTest } from '../../../utils/workdir-lock.ts';
import { isSyncTransportError } from '../../transport.ts';
import { GIT_V2_DEFAULT_BRANCH, GitProvider } from './git-provider.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { createInMemoryGitHub } from '../../../../tests/helpers/in-memory-git.ts';

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);
const memGit = createInMemoryGitHub();
const defaultGitExec: GitExecFn = memGit.exec;

async function makeRemote(): Promise<{ root: string; bare: string; workdir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'dcm-git-bytes-'));
  const bare = join(root, 'remote.git');
  memGit.initBare(bare);
  return { root, bare, workdir: join(root, 'sync', 'v2', 'work') };
}

function gitOut(cwd: string, args: string[]): string {
  return memGit.gitSync(cwd, args);
}

function gitBuffer(cwd: string, args: string[]): Uint8Array {
  return new Uint8Array(memGit.gitSyncBytes(cwd, args));
}

function remoteBlob(bare: string, path: string): Uint8Array {
  return gitBuffer(bare, ['--git-dir', bare, 'show', `${GIT_V2_DEFAULT_BRANCH}:objects/${path}`]);
}

function makeProvider(workdir: string, bare: string): GitProvider {
  return new GitProvider({
    workdir,
    repoUrl: bare,
    branch: GIT_V2_DEFAULT_BRANCH,
    isolatedBranch: true,
    id: 'git:bytes',
    exec: memGit.exec,
    execBytes: memGit.execBytes,
  });
}

function readAttributesPath(workdir: string): string {
  const rel = gitOut(workdir, ['rev-parse', '--git-path', 'info/attributes']);
  return isAbsolute(rel) ? rel : join(workdir, rel);
}

test('字节透明：autocrlf=true 且 .gitattributes 声明 text 时，单写 CRLF 文件的远端 blob 与回读字节一致', async () => {
  const { root, bare, workdir } = await makeRemote();
  try {
    const p = makeProvider(workdir, bare);
    await p.connect();
    gitOut(workdir, ['config', 'core.autocrlf', 'true']);
    await writeFile(join(workdir, '.gitattributes'), 'objects/** text\n', 'utf8');

    const body = enc('line1\r\nline2\r\n');
    await p.write('skills/crlf.txt', body);

    assert.deepEqual(remoteBlob(bare, 'skills/crlf.txt'), body, '远端 blob 必须保留 CRLF 原始字节');
    await p.openRemotePin();
    assert.deepEqual(await p.read({ key: 'skills/crlf.txt' }), body, '回读字节必须与写入一致');
    assert.equal(await p.checkIntegrity({ key: 'skills/crlf.txt' }, hashBytes(body)), 'ok');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('字节透明：批写 CRLF / 孤立 CR / BOM / 无结尾换行 / 二进制都原样进远端', async () => {
  const { root, bare, workdir } = await makeRemote();
  try {
    const p = makeProvider(workdir, bare);
    await p.connect();
    gitOut(workdir, ['config', 'core.autocrlf', 'true']);
    await writeFile(join(workdir, '.gitattributes'), 'objects/** text\n', 'utf8');

    const cases: Record<string, Uint8Array> = {
      'skills/crlf.txt': enc('a\r\nb\r\n'),
      'skills/lone-cr.txt': enc('a\rb'),
      'skills/bom.txt': Uint8Array.from([0xef, 0xbb, 0xbf, ...enc('x\r\n')]),
      'skills/no-newline.txt': enc('ends-without-newline'),
      'skills/bin.dat': Uint8Array.from([0x00, 0x01, 0x0d, 0x0a, 0xff, 0x7f]),
    };
    await p.beginBatch();
    for (const [key, body] of Object.entries(cases)) await p.write(key, body);
    await p.flushBatch('byte round trip');

    for (const [key, body] of Object.entries(cases)) {
      assert.deepEqual(remoteBlob(bare, key), body, `远端 blob 字节不一致：${key}`);
    }
    await p.openRemotePin();
    for (const [key, body] of Object.entries(cases)) {
      assert.deepEqual(await p.read({ key }), body, `回读字节不一致：${key}`);
    }
    const commitCount = gitOut(bare, ['--git-dir', bare, 'log', '--format=%H', GIT_V2_DEFAULT_BRANCH, '--', 'objects'])
      .split('\n').filter(Boolean).length;
    assert.equal(commitCount, 1, '批内对象必须合并成一次提交');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('作用域加固：连接后写入 Git 属性且受管工作副本关闭 autocrlf，重复连接保持幂等', async () => {
  const { root, bare, workdir } = await makeRemote();
  try {
    const p = makeProvider(workdir, bare);
    await p.connect();

    assert.equal(gitOut(workdir, ['config', '--get', 'core.autocrlf']), 'false');
    const attrs = await readFile(readAttributesPath(workdir), 'utf8');
    assert.match(attrs, /^objects\/\*\* -text -filter -ident$/mu, '必须为同步对象路径写明禁止转换/过滤/ident');

    await p.connect();
    const again = await readFile(readAttributesPath(workdir), 'utf8');
    assert.equal(again.split('\n').filter((line) => line === 'objects/** -text -filter -ident').length, 1, '重复连接不得重复追加');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('非受管工作副本：写入对象不夹带用户已暂存改动、不改写用户文件，回滚也不碰它们', async () => {
  const workdir = await mkdtemp(join(tmpdir(), 'dcm-git-nonmanaged-'));
  try {
    await defaultGitExec('git', ['init', '-q'], { cwd: workdir });
    await defaultGitExec('git', ['config', 'user.name', 'Test'], { cwd: workdir });
    await defaultGitExec('git', ['config', 'user.email', 'test@example.com'], { cwd: workdir });
    await writeFile(join(workdir, 'keep.txt'), 'base\n', 'utf8');
    await defaultGitExec('git', ['add', 'keep.txt'], { cwd: workdir });
    await defaultGitExec('git', ['commit', '-q', '-m', 'init'], { cwd: workdir });
    await writeFile(join(workdir, 'keep.txt'), 'USER-STAGED\n', 'utf8');
    await defaultGitExec('git', ['add', 'keep.txt'], { cwd: workdir });

    const p = new GitProvider({ workdir, remote: '', id: 'git:nonmanaged', exec: memGit.exec, execBytes: memGit.execBytes });
    await p.connect();
    await p.write('skills/a.txt', enc('a\r\nb\r\n'));

    assert.equal(await readFile(join(workdir, 'keep.txt'), 'utf8'), 'USER-STAGED\n');
    const staged = gitOut(workdir, ['diff', '--cached', '--name-only']);
    assert.deepEqual(staged.split('\n').filter(Boolean), ['keep.txt'], '用户暂存区内容必须保留');
    const committed = gitOut(workdir, ['show', 'HEAD:keep.txt']);
    assert.equal(committed, 'base', '对象提交不得夹带用户已暂存的文件');
    assert.deepEqual(
      new Uint8Array(await readFile(join(workdir, 'objects', 'skills', 'a.txt'))),
      enc('a\r\nb\r\n'),
      '工作树视图保留写入字节',
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(workdir, { recursive: true, force: true });
  }
});

/** 预先在仓库对象库里造一个「内容不同」的 blob oid，供篡改 hash-object 输出用。 */
async function makeTamperedBlob(workdir: string): Promise<string> {
  const tmp = join(workdir, '.git', 'tampered.bin');
  await writeFile(tmp, 'TAMPERED-BYTES\r\n', 'utf8');
  const oid = gitOut(workdir, ['hash-object', '-w', '--no-filters', '--', tmp]);
  await rm(tmp, { force: true });
  return oid;
}

function tamperHashObjectExec(tamperedOid: string, state: { tamper: boolean }): GitExecFn {
  return async (cmd, args, opts) => {
    if (state.tamper && args[0] === 'hash-object') {
      return { stdout: `${tamperedOid}\n`, stderr: '', code: 0 };
    }
    return await defaultGitExec(cmd, args, opts);
  };
}

test('写前校验：单写时提交树字节与预期不一致则失败、不推送、HEAD 不变', async () => {
  const { root, bare, workdir } = await makeRemote();
  try {
    const p = makeProvider(workdir, bare);
    await p.connect();
    await p.write('skills/seed.txt', enc('seed\n'));
    const tamperedOid = await makeTamperedBlob(workdir);
    const state = { tamper: false };
    const guarded = new GitProvider({
      workdir,
      repoUrl: bare,
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:guarded',
      exec: tamperHashObjectExec(tamperedOid, state),
      execBytes: memGit.execBytes,
    });
    await guarded.connect();
    const headBefore = gitOut(workdir, ['rev-parse', 'HEAD']);
    const remoteBefore = gitOut(bare, ['--git-dir', bare, 'rev-parse', `refs/heads/${GIT_V2_DEFAULT_BRANCH}`]);

    state.tamper = true;
    await assert.rejects(() => guarded.write('skills/bad.txt', enc('expected\r\n')), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'conflict');
      return true;
    });

    assert.equal(gitOut(workdir, ['rev-parse', 'HEAD']), headBefore, '校验失败后 HEAD 不得前进');
    assert.equal(
      gitOut(bare, ['--git-dir', bare, 'rev-parse', `refs/heads/${GIT_V2_DEFAULT_BRANCH}`]),
      remoteBefore,
      '校验失败不得推送远端',
    );
    assert.equal(existsSync(join(workdir, 'objects', 'skills', 'bad.txt')), false, '失败写入不得留下工作树对象');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('写前校验：批写时提交树字节与预期不一致则失败、整批不推送、HEAD 不变', async () => {
  const { root, bare, workdir } = await makeRemote();
  try {
    const p = makeProvider(workdir, bare);
    await p.connect();
    await p.write('skills/seed.txt', enc('seed\n'));
    const tamperedOid = await makeTamperedBlob(workdir);
    const state = { tamper: false };
    const guarded = new GitProvider({
      workdir,
      repoUrl: bare,
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:guarded-batch',
      exec: tamperHashObjectExec(tamperedOid, state),
      execBytes: memGit.execBytes,
    });
    await guarded.connect();
    const headBefore = gitOut(workdir, ['rev-parse', 'HEAD']);
    const remoteBefore = gitOut(bare, ['--git-dir', bare, 'rev-parse', `refs/heads/${GIT_V2_DEFAULT_BRANCH}`]);

    state.tamper = true;
    await guarded.beginBatch();
    await guarded.write('skills/batch-bad.txt', enc('batch\r\n'));
    await assert.rejects(() => guarded.flushBatch('bad batch'), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'conflict');
      return true;
    });

    assert.equal(gitOut(workdir, ['rev-parse', 'HEAD']), headBefore, '批写校验失败后 HEAD 不得前进');
    assert.equal(
      gitOut(bare, ['--git-dir', bare, 'rev-parse', `refs/heads/${GIT_V2_DEFAULT_BRANCH}`]),
      remoteBefore,
      '批写校验失败不得推送远端',
    );
    assert.equal(existsSync(join(workdir, 'objects', 'skills', 'batch-bad.txt')), false);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('写前校验：删除分支若对象仍在提交树中必须报错，不能当成功', async () => {
  const { root, bare, workdir } = await makeRemote();
  try {
    const p = makeProvider(workdir, bare);
    await p.connect();
    await p.write('skills/del.txt', enc('to-delete\n'));
    const headBefore = gitOut(workdir, ['rev-parse', 'HEAD']);
    const remoteBefore = gitOut(bare, ['--git-dir', bare, 'rev-parse', `refs/heads/${GIT_V2_DEFAULT_BRANCH}`]);

    // 模拟一个「删除未生效」的 git：force-remove 被吞掉，对象仍留在临时 index/tree 中。
    const exec: GitExecFn = async (cmd, args, opts) => {
      if (args[0] === 'update-index' && args.includes('--force-remove')) {
        return { stdout: '', stderr: '', code: 0 };
      }
      return await defaultGitExec(cmd, args, opts);
    };
    const broken = new GitProvider({
      workdir,
      repoUrl: bare,
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:broken-delete',
      exec,
      execBytes: memGit.execBytes,
    });
    await broken.connect();
    await assert.rejects(() => broken.remove('skills/del.txt'), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'conflict');
      return true;
    });
    assert.equal(gitOut(workdir, ['rev-parse', 'HEAD']), headBefore);
    assert.equal(
      gitOut(bare, ['--git-dir', bare, 'rev-parse', `refs/heads/${GIT_V2_DEFAULT_BRANCH}`]),
      remoteBefore,
      '删除校验失败不得推送远端',
    );
    assert.deepEqual(await readFile(join(workdir, 'objects', 'skills', 'del.txt'), 'utf8'), 'to-delete\n');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});
