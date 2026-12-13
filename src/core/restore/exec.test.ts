import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { FileSystemFacade, HostContext } from '../types.ts';
import type { RestorePlan } from '../restore.ts';
import { executeRestorePlan, makeRestoreExecutor } from './exec.ts';

function memFs(): { fs: FileSystemFacade; files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const fs: FileSystemFacade = {
    async readFile(relPath) {
      const data = files.get(relPath);
      if (data === undefined) throw Object.assign(new Error(`ENOENT: ${relPath}`), { code: 'ENOENT' });
      return data;
    },
    async writeFile(relPath, data) {
      files.set(relPath, new Uint8Array(data));
    },
    async remove(relPath) {
      files.delete(relPath);
    },
    async exists(relPath) {
      return files.has(relPath);
    },
    async copy(from, to) {
      const data = files.get(from);
      if (data === undefined) throw Object.assign(new Error(`ENOENT: ${from}`), { code: 'ENOENT' });
      files.set(to, new Uint8Array(data));
    },
    async listRecursive() {
      return [...files.keys()];
    },
    async mkdir() {},
  };
  return { fs, files };
}

test('§34：pluginData（targetRoot=osHome）恢复到系统 home（homeFs），$DSH_HOME 零写入', async () => {
  const snapshotDir = await mkdtemp(join(tmpdir(), 'dcm-restore-oshome-'));
  try {
    await mkdir(join(snapshotDir, 'blobs'), { recursive: true });
    const payload = new TextEncoder().encode('mnemon-db-bytes');
    await writeFile(join(snapshotDir, 'blobs', 'mnemon.db'), payload);

    const dshMem = memFs();
    const osMem = memFs();
    const host = {
      homeDir: '/fake/dsh-home',
      osHomeDir: '/fake/os-home',
      fs: dshMem.fs,
      homeFs: osMem.fs,
      profile: 'web',
      msg: (k: string) => k,
    } as unknown as HostContext;

    const exec = makeRestoreExecutor(snapshotDir, host, 'web');
    assert.equal(exec.absPath?.('.mnemon/data.db', 'osHome'), join('/fake/os-home', '.mnemon/data.db'));
    assert.equal(exec.absPath?.('skills/a.md', 'dshHome'), join('/fake/dsh-home', 'skills/a.md'));

    const plan: RestorePlan = {
      snapshotId: 'snap-oshome',
      createdAt: '2026-12-13T00:00:00.000Z',
      sourceZip: '',
      actions: [
        {
          kind: 'fileRestore',
          description: 'restore pluginData',
          target: '.mnemon/data.db',
          targetRoot: 'osHome',
          blobPath: 'blobs/mnemon.db',
        },
      ],
      summary: {
        hostFileRestores: 0,
        hostFileRemoves: 0,
        pluginRemoves: 0,
        pluginInstalls: 0,
        fileRestores: 1,
        fileRemoves: 0,
        credentialHints: 0,
        skips: 0,
      },
      pluginBaselineConfirmed: false,
    };

    const report = await executeRestorePlan(plan, exec);
    assert.deepEqual(report.failed, []);
    assert.deepEqual(report.restored, ['.mnemon/data.db']);
    assert.deepEqual(osMem.files.get('.mnemon/data.db'), payload, 'osHome 分区必须写进系统 home（homeFs）');
    assert.equal(dshMem.files.size, 0, '$DSH_HOME 下必须零写入');
  } finally {
    await rm(snapshotDir, { recursive: true, force: true });
  }
});

test('§34：targetRoot=osHome 且缺少 homeFs 时 fail-closed 报错，绝不静默写进 $DSH_HOME', async () => {
  const snapshotDir = await mkdtemp(join(tmpdir(), 'dcm-restore-oshome-fail-'));
  try {
    await mkdir(join(snapshotDir, 'blobs'), { recursive: true });
    await writeFile(join(snapshotDir, 'blobs', 'x.bin'), new TextEncoder().encode('x'));

    const dshMem = memFs();
    const host = {
      homeDir: '/fake/dsh-home',
      fs: dshMem.fs,
      profile: 'web',
      msg: (k: string) => k,
    } as unknown as HostContext;

    const exec = makeRestoreExecutor(snapshotDir, host, 'web');
    const plan: RestorePlan = {
      snapshotId: 'snap-fail',
      createdAt: '2026-12-13T00:00:00.000Z',
      sourceZip: '',
      actions: [
        {
          kind: 'fileRestore',
          description: 'restore pluginData without homeFs',
          target: '.mnemon/data.db',
          targetRoot: 'osHome',
          blobPath: 'blobs/x.bin',
        },
      ],
      summary: {
        hostFileRestores: 0,
        hostFileRemoves: 0,
        pluginRemoves: 0,
        pluginInstalls: 0,
        fileRestores: 1,
        fileRemoves: 0,
        credentialHints: 0,
        skips: 0,
      },
      pluginBaselineConfirmed: false,
    };

    const report = await executeRestorePlan(plan, exec);
    assert.equal(report.failed.length, 1, '缺 homeFs 时必须失败');
    assert.equal(dshMem.files.size, 0, '绝不可静默降级写进 $DSH_HOME');
  } finally {
    await rm(snapshotDir, { recursive: true, force: true });
  }
});
