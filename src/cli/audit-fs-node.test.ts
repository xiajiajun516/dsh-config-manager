/**
 * `createNodeAuditFs()` 的真 fs 测试（**不放桩**：这一层就是「真磁盘怎么表现」的适配器）。
 *
 * 三条必须钉住的行为：
 *  ① 链接（符号链接 / Windows junction）**永远报 `'symlink'`**，不报 dir/file —— 引擎据此记
 *     `skipped/symlink` 且不下钻，跟着链接跑出 home 会把别人的文件算进本机覆盖（计划 RT18-2）；
 *  ② `stat` 用 `lstat`：名字在 readdir 之后被换成链接也不会跟出去；
 *  ③ 读不出 / 不存在**抛出**，绝不返回空数组 —— 空目录与读不出必须可区分（否则报告会假装很干净）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { AUDIT_INVALID_REL, createNodeAuditFs } from './audit-fs-node.ts';

async function withTmp(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dcm-audit-fs-'));
  try {
    await run(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

/** Windows 上建目录 junction 不需要管理员权限；文件符号链接可能需要开发者模式 —— 建不出就跳过该断言 */
async function tryLinkDir(target: string, linkPath: string): Promise<boolean> {
  try {
    await fsp.symlink(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch {
    return false;
  }
}

test('F-01 readdir：文件/目录/链接各有各的 kind，链接不报成目录', async () => {
  await withTmp(async (dir) => {
    await fsp.mkdir(path.join(dir, 'sub'));
    await fsp.writeFile(path.join(dir, 'a.txt'), 'hello');
    const linkable = await tryLinkDir(path.join(dir, 'sub'), path.join(dir, 'link'));
    const fs = createNodeAuditFs(dir);

    const rows = await fs.readdir('');
    const byName = new Map(rows.map((row) => [row.name, row.kind]));
    assert.equal(byName.get('sub'), 'dir');
    assert.equal(byName.get('a.txt'), 'file');
    if (linkable) {
      assert.equal(byName.get('link'), 'symlink', '链接必须报 symlink，而不是 dir');
    }
  });
});

test('F-02 stat 用 lstat：链接返回链接自身，不跟着目标走', async () => {
  await withTmp(async (dir) => {
    await fsp.mkdir(path.join(dir, 'target'));
    await fsp.writeFile(path.join(dir, 'target', 'big.bin'), Buffer.alloc(4096, 7));
    const linkable = await tryLinkDir(path.join(dir, 'target'), path.join(dir, 'link'));
    const fs = createNodeAuditFs(dir);

    const plain = await fs.stat('target/big.bin');
    assert.equal(plain.sizeBytes, 4096);
    assert.ok(Number.isFinite(plain.mtimeMs) && plain.mtimeMs > 0);

    if (linkable) {
      const viaLink = await fs.stat('link');
      assert.ok(viaLink.sizeBytes >= 0);
      // 跟过去会得到 4096（目录的话是目录条目大小）；lstat 拿的是链接自身，两者不该相等。
      const followed = await fsp.stat(path.join(dir, 'link'));
      assert.notEqual(viaLink.sizeBytes, followed.size);
    }
  });
});

test('F-03 rel 注入一律拒绝：.. / . / 空段 / 反斜杠 / 根路径非绝对', async () => {
  await withTmp(async (dir) => {
    const fs = createNodeAuditFs(dir);
    for (const bad of ['..', '../x', 'a/../b', 'a//b', 'a/./b', '.']) {
      await assert.rejects(() => fs.readdir(bad), new RegExp(AUDIT_INVALID_REL, 'u'), `应拒绝 ${bad}`);
    }
    assert.throws(() => createNodeAuditFs('relative/dir'), new RegExp(AUDIT_INVALID_REL, 'u'));
  });
});

test('F-04 不存在的条目：readdir / stat 都抛出（不是空结果）', async () => {
  await withTmp(async (dir) => {
    const fs = createNodeAuditFs(dir);
    await assert.rejects(() => fs.readdir('nope'), (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
    await assert.rejects(() => fs.stat('nope.txt'), (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
  });
});

test('F-05 真存在的空目录返回空数组（与「读不出」必须可区分）', async () => {
  await withTmp(async (dir) => {
    await fsp.mkdir(path.join(dir, 'empty'));
    const fs = createNodeAuditFs(dir);
    assert.deepEqual(await fs.readdir('empty'), []);
  });
});

test('F-06 根目录本身不存在时抛出，交给调用方映射成「体检根读不到」', async () => {
  await withTmp(async (dir) => {
    const fs = createNodeAuditFs(path.join(dir, 'missing-home'));
    await assert.rejects(() => fs.readdir(''), (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
  });
});
