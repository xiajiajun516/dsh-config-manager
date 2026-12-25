import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts';
import type { ContentHash, ManifestV2 } from '../contracts.ts';
import { writeManifestV2 } from '../model/manifest.ts';
import { listGitV2Timeline, listHostRemoteV2Timeline, readGitV2ObjectBytes } from '../timeline/remote-timeline.ts';
import { V2GitWorkDir } from '../../workdir/v2-workdir.ts';
import type { SyncConfig } from '../../sync-config.ts';
import type { HostCredentialPort } from '../engine/host-diff.ts';
import { readSyncV2Namespace as rawReadSyncV2Namespace } from './api.ts';
import { createInMemoryGitHub, memProviderFactory, memReadBlob } from '../../../../tests/helpers/in-memory-git.ts';

const memGit = createInMemoryGitHub();
const memFactory = memProviderFactory(memGit);
const readBlob = memReadBlob(memGit);
const readSyncV2Namespace = (opts: Parameters<typeof rawReadSyncV2Namespace>[0]) =>
  rawReadSyncV2Namespace({ exec: memGit.exec, providerFactory: memFactory, ...opts });

function git(cwd: string, args: string[]): string {
  return memGit.gitSync(cwd, args);
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const hash = async (bytes: Uint8Array): Promise<ContentHash> => {
  const { createHash } = await import('node:crypto');
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
};

async function makeManifest(generation = 1, bodyText = '{"ok":true}\n'): Promise<ManifestV2> {
  const body = enc(bodyText);
  const h = await hash(body);
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    generation,
    parentGeneration: generation > 1 ? generation - 1 : null,
    createdAt: `2026-12-22T00:00:0${String(generation)}.000Z`,
    deviceId: 'dev-test',
    providerId: 'git:test',
    objects: { 'skills/a.md': { path: 'skills/a.md', hash: h, size: body.byteLength, kind: 'file' } },
    tombstones: {},
    sections: { skills: { hash: h, objectCount: 1, encrypted: false } } as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write'],
  };
}

async function makeRepo(root: string): Promise<{ bare: string; seed: string; work: string; manifestBytes: Uint8Array }> {
  const bare = path.join(root, 'remote.git');
  const seed = path.join(root, 'seed');
  const work = path.join(root, 'v2', 'work');
  git(root, ['init', '--bare', bare]);
  git(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  git(root, ['init', '-b', 'main', seed]);
  git(seed, ['config', 'user.name', 'T']);
  git(seed, ['config', 'user.email', 't@e']);
  git(seed, ['remote', 'add', 'origin', bare]);
  const manifest = await makeManifest();
  const manifestBytes = writeManifestV2(manifest);
  await fs.mkdir(path.join(seed, 'snapshots'), { recursive: true });
  await fs.writeFile(path.join(seed, 'snapshots', 'v1.json'), '{"v1":true}\n');
  await fs.mkdir(path.join(seed, 'objects', 'skills'), { recursive: true });
  await fs.writeFile(path.join(seed, 'objects', 'manifest.json'), manifestBytes);
  await fs.writeFile(path.join(seed, 'objects', 'skills', 'a.md'), '{"ok":true}\n');
  git(seed, ['add', '.']);
  git(seed, ['commit', '-m', 'main with v2 objects']);
  git(seed, ['push', 'origin', 'main']);
  return { bare, seed, work, manifestBytes };
}

const credentials: HostCredentialPort = {
  resolve: async () => undefined,
} as unknown as HostCredentialPort;

test('T6：时间线按显式 branch 读统一分支，不受 v1 提交污染', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-t6-timeline-'));
  try {
    const { bare, seed, work } = await makeRepo(root);
    git(seed, ['commit', '--allow-empty', '-m', 'v1 only change']);
    git(seed, ['push', 'origin', 'main']);
    git(root, ['clone', bare, work]);
    git(work, ['fetch', 'origin', 'main']);
    const cfg: SyncConfig = {
      schemaVersion: 2, transport: 'git',
      git: { repoUrl: bare, branch: 'main' },
    };
    const versions = await listGitV2Timeline({ workDir: work, branch: 'main', repoUrl: bare, fetchRemote: true, exec: memGit.exec, readBlob });
    assert.equal(versions.length, 1, '空提交（v1 路径）不应产生 v2 时间线版本');
    const host = await listHostRemoteV2Timeline({
      syncDir: root,
      credentials,
      gitWorkdir: work,
      readConfig: async () => cfg,
      exec: memGit.exec,
      readBlob,
    });
    assert.equal(host.kind, 'ok');
    if (host.kind === 'ok') assert.equal(host.versions.length, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T6：自动分支（无显式 branch）时间线解析默认分支并读取统一布局', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-t6-auto-'));
  try {
    const { bare, work } = await makeRepo(root);
    git(root, ['clone', bare, work]);
    const versions = await listGitV2Timeline({ workDir: work, repoUrl: bare, fetchRemote: true, exec: memGit.exec, readBlob });
    assert.equal(versions.length, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T6：V2GitWorkDir 自动解析有效分支做 inspect（统一分支远端对象计数）', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-t6-workdir-'));
  try {
    const { bare, work } = await makeRepo(root);
    git(root, ['clone', bare, work]);
    const ctrl = new V2GitWorkDir({ workDir: work, repoUrl: bare, exec: memGit.exec });
    const facts = await ctrl.inspectWorkDir({ detail: true });
    assert.equal(facts.remoteSnapshots, 2, '应沿解析出的 main 分支统计 objects/ 下对象');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('B1：自动模式 3 个 v2 版本全部可列、旧版字节可恢复；timeline/GET 不把 workdir 变 shallow', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-b1-timeline-'));
  try {
    const { bare, seed, work } = await makeRepo(root);
    for (const [generation, body] of [[2, 'body-2\n'], [3, 'body-3\n']] as const) {
      const manifestBytes = writeManifestV2(await makeManifest(generation, body));
      await fs.writeFile(path.join(seed, 'objects', 'manifest.json'), manifestBytes);
      await fs.writeFile(path.join(seed, 'objects', 'skills', 'a.md'), body);
      git(seed, ['add', '.']);
      git(seed, ['commit', '-m', `generation ${generation}`]);
      git(seed, ['push', 'origin', 'main']);
    }
    git(root, ['clone', bare, work]);
    const countBefore = git(work, ['rev-list', '--count', 'HEAD']);
    const versions = await listGitV2Timeline({ workDir: work, repoUrl: bare, fetchRemote: true, exec: memGit.exec, readBlob });
    assert.equal(versions.length, 3, '自动模式必须列出全部 3 个版本（不得被 shallow 截断成 1 个）');
    const oldBytes = await readGitV2ObjectBytes({
      workDir: work, repoUrl: bare, objectPath: 'skills/a.md',
      expectedHash: await hash(enc('{"ok":true}\n')),
      exec: memGit.exec, readBlob,
    });
    assert.ok(oldBytes !== null, '旧版本对象字节必须可恢复');
    assert.equal(Buffer.from(oldBytes).toString(), '{"ok":true}\n');
    assert.equal(git(work, ['rev-list', '--count', 'HEAD']), countBefore, '时间线探测不得改变历史');
    await assert.rejects(fs.stat(path.join(work, '.git', 'shallow')), 'timeline 自动探测不得留下 shallow');

    const view = (await readSyncV2Namespace({
      syncDir: root, workdir: work,
      config: { schemaVersion: 2, transport: 'git', git: { repoUrl: bare } },
    })).views[0]!;
    assert.equal(view.active?.branch, 'main');
    assert.equal(git(work, ['rev-list', '--count', 'HEAD']), countBefore, 'GET namespace 不得改变历史');
    await assert.rejects(fs.stat(path.join(work, '.git', 'shallow')), 'GET namespace 自动探测不得留下 shallow');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
