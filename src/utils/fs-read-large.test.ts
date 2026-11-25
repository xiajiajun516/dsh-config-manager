/**
 * `readFileChunked`：分块读取的字节必须与 `fs.readFile` 完全一致；
 * 读期间文件变大/变小（stat 与首次读之间的竞争）也要给出一致语义。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { readFileChunked } from './fs-read-large.ts';

async function tempFile(bytes: Buffer): Promise<{ file: string; dir: string }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-read-large-'));
  const file = path.join(dir, 'payload.bin');
  await fs.writeFile(file, bytes);
  return { file, dir };
}

test('readFileChunked：小块读取与 readFile 逐字节相同', async () => {
  const data = randomBytes(300_000);
  const { file, dir } = await tempFile(data);
  try {
    const chunked = await readFileChunked(file, { chunkBytes: 4096 });
    assert.equal(chunked.equals(data), true);
    assert.equal(chunked.length, data.length);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('readFileChunked：块大于文件 / 空文件 / 缺省块大小', async () => {
  const small = randomBytes(123);
  const { file, dir } = await tempFile(small);
  const emptyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-read-large-empty-'));
  try {
    assert.equal((await readFileChunked(file, { chunkBytes: 1 << 20 })).equals(small), true);
    assert.equal((await readFileChunked(file)).equals(small), true);
    const empty = path.join(emptyDir, 'empty.bin');
    await fs.writeFile(empty, Buffer.alloc(0));
    assert.equal((await readFileChunked(empty)).length, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rm(emptyDir, { recursive: true, force: true });
  }
});

test('readFileChunked：读期间文件变大 ⇒ 继续读到 EOF（不丢尾巴）', async () => {
  const head = randomBytes(1024);
  const tail = randomBytes(512);
  const { file, dir } = await tempFile(head);
  try {
    const read = await readFileChunked(file, {
      chunkBytes: 256,
      afterStat: async () => { await fs.appendFile(file, tail); },
    });
    assert.equal(read.equals(Buffer.concat([head, tail])), true);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('readFileChunked：读期间文件变小 ⇒ 按实读长度裁剪（不泄露尾部内存）', async () => {
  const data = randomBytes(4096);
  const { file, dir } = await tempFile(data);
  try {
    const read = await readFileChunked(file, {
      chunkBytes: 256,
      afterStat: async () => { await fs.truncate(file, 1000); },
    });
    assert.equal(read.length, 1000);
    assert.equal(read.equals(data.subarray(0, 1000)), true);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('readFileChunked：不存在的文件抛 ENOENT（与 readFile 同语义）', async () => {
  await assert.rejects(readFileChunked(path.join(os.tmpdir(), 'dcm-read-large-missing.bin')), (err: NodeJS.ErrnoException) => err.code === 'ENOENT');
});
