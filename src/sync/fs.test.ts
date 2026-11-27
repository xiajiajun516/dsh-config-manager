/**
 * fs 适配器 errno 收窄（ADV-2）：只有「不存在」才允许变成否定回答。
 *
 * 旧实现 `catch { return [] }` / `catch { return false }` 全吞，于是 EACCES/EPERM/EBUSY/EIO
 * 被伪装成「目录为空」/「文件不存在」——读快照时就成了「用户把该分区清空了」，随后
 * merge/push 拿空分区当事实回写。这里用注入的 impl 证明收窄边界，不依赖真实权限。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSnapshotFs } from './fs.ts';
import type { NodeFsLike } from './fs.ts';

function errnoError(code: string): NodeJS.ErrnoException {
  const err = new Error(`${code}: injected for test`) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

/** 每个方法都抛同一 errno 的 impl（只测收窄语义，不碰真实文件系统）。 */
function throwingFs(code: string): NodeFsLike {
  const boom = async (): Promise<never> => {
    throw errnoError(code);
  };
  return {
    readFile: boom,
    writeFile: boom,
    mkdir: boom,
    readdir: boom,
    stat: boom,
    lstat: boom,
    access: boom,
    rm: boom,
  } as unknown as NodeFsLike;
}

test('createSnapshotFs: ENOENT → 否定回答（readdir []、isDir/exists/isSymbolicLink false）', async () => {
  const fsx = createSnapshotFs(throwingFs('ENOENT'));
  assert.deepEqual(await fsx.readdir('x'), [], '目录不存在 → 空清单（既有语义不变）');
  assert.equal(await fsx.isDir('x'), false, '路径不存在 → 不是目录');
  assert.equal(await fsx.exists('x'), false, '路径不存在 → false');
  assert.equal(await fsx.isSymbolicLink!('x'), false, '路径不存在 → 不是链接');
  await assert.rejects(() => fsx.readFile('x'), /ENOENT/, 'readFile 不吞错（从未吞过，钉住）');
});

test('createSnapshotFs: ENOTDIR → isDir false，其余上抛（存在但是文件 ≠ 不存在）', async () => {
  const fsx = createSnapshotFs(throwingFs('ENOTDIR'));
  assert.equal(await fsx.isDir('file/child'), false, '路径中段是文件 ⇒ 不是目录');
  await assert.rejects(() => fsx.exists('file/child'), /ENOTDIR/, 'exists 只吞 ENOENT');
  await assert.rejects(() => fsx.readdir('file/child'), /ENOTDIR/, 'readdir 只吞 ENOENT');
});

test('createSnapshotFs: EACCES/EPERM/EBUSY/EIO 原样上抛（权限问题不许伪装成内容为空）', async () => {
  for (const code of ['EACCES', 'EPERM', 'EBUSY', 'EIO']) {
    const fsx = createSnapshotFs(throwingFs(code));
    await assert.rejects(
      () => fsx.readdir('denied'),
      (err: NodeJS.ErrnoException) => err.code === code,
      `readdir 必须抛出原 errno ${code}`,
    );
    await assert.rejects(
      () => fsx.isDir('denied'),
      (err: NodeJS.ErrnoException) => err.code === code,
      `isDir 必须抛出原 errno ${code}`,
    );
    await assert.rejects(
      () => fsx.exists('denied'),
      (err: NodeJS.ErrnoException) => err.code === code,
      `exists 必须抛出原 errno ${code}`,
    );
    await assert.rejects(
      () => fsx.isSymbolicLink!('denied'),
      (err: NodeJS.ErrnoException) => err.code === code,
      `isSymbolicLink 必须抛出原 errno ${code}`,
    );
  }
});
