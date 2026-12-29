/**
 * 导入补偿引擎（`rollback.ts`）的目录回收用例（计划 §3o RT17-4）。
 *
 * 为什么要这一份：回滚此前只删**文件**，「导入新建的 `notes/` 目录」在回滚后变成空壳留在盘上。
 * 修法必须同时满足两条相反的要求，缺一条就是回归：
 *  ① 本次写入自己造出来的空父目录**要**剪掉（否则用户看到凭空出现的空目录）；
 *  ② 已有目录**一个都不能动**（否则「本来就有、恰好只装了这一个导入文件」的用户目录会被回滚吃掉）。
 *
 * 夹具：`MemFs`（`../adapters/test-helpers.ts`）没有目录概念（`exists` 只看文件前缀、`remove`
 * 只删精确键），因此这里用 `DirFs` 补一张显式目录表 + 「谁被删了」的记录 —— 断言必须能区分
 * 「目录被删掉」与「目录从一开始就不存在」。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeContext } from '../adapters/test-helpers.ts';
import { MemFs } from '../adapters/test-helpers.ts';
import { normalizePath } from '../utils/paths.ts';
import {
  createdDirNotes, noteCreatedDirs, resetCreatedDirNotes, rollback,
} from './import-rollback.ts';
import type { HostContext, Snapshot, SnapshotEntry, SnapshotStore } from './types.ts';

const HOME = 'C:/home/.dsh';

/** 带显式目录表的 MemFs：目录能存在（哪怕空）、能按名删除，且记录被删过哪些。 */
class DirFs extends MemFs {
  /** 存在的目录（home 相对、`/` 分隔） */
  dirs = new Set<string>();
  /** 被 `remove()` 删掉的目录（按调用顺序；断言「剪了没」只认这张表） */
  removedDirs: string[] = [];

  /**
   * 真实门面自己解析绝对路径；内存夹具是「按 home 前缀拼 key」，而 `path.join` 在 Windows 上
   * 把 `/` 折成 `\`，前缀比较就会失败（⇒ 所有动作被当成不存在的路径静默跳过）。
   * 因此这里先归一分隔符再进夹具 —— 与真实门面同语义，也避免用平台相关的路径字面量写测试。
   */
  private fx(p: string): string {
    return normalizePath(p);
  }

  private relOf(p: string): string {
    const full = this.fx(p);
    const base = normalizePath(this.homeDir);
    if (full === base) return '';
    return full.startsWith(`${base}/`) ? full.slice(base.length + 1) : full;
  }

  mkdirSync(rel: string): void {
    const norm = this.relOf(rel);
    if (norm !== '') this.dirs.add(norm);
  }

  override async readFile(p: string): Promise<Uint8Array> {
    return super.readFile(this.fx(p));
  }

  override async writeFile(p: string, data: Uint8Array): Promise<void> {
    return super.writeFile(this.fx(p), data);
  }

  override async exists(p: string): Promise<boolean> {
    if (this.dirs.has(this.relOf(p))) return true;
    return super.exists(this.fx(p));
  }

  override async remove(p: string): Promise<void> {
    const rel = this.relOf(p);
    if (this.dirs.delete(rel)) {
      this.removedDirs.push(rel);
      return;
    }
    await super.remove(this.fx(p));
  }

  override async listRecursive(dir: string): Promise<string[]> {
    return super.listRecursive(this.fx(dir));
  }
}

function makeCtx(): { ctx: HostContext; fs: DirFs } {
  const mock = makeContext('win32', HOME, 'web');
  const fs = new DirFs(HOME);
  mock.fs = fs;
  mock.withOsHome();
  return { ctx: mock, fs };
}

function fileEntry(ref: string, existed: boolean, copiedTo?: string): SnapshotEntry {
  return {
    kind: 'file',
    adapter: 'customData',
    ref,
    before: existed ? { contentHash: 'deadbeef' } : null,
    existed,
    ...(copiedTo === undefined ? {} : { copiedTo, snapshotId: 'snap-1' }),
  } as SnapshotEntry;
}

function makeSnapshot(entries: SnapshotEntry[]): Snapshot {
  return {
    id: 'snap-1',
    createdAt: '2026-11-24T00:00:00.000Z',
    sourceZip: 'C:/home/.dsh/exports/x.zip',
    entries,
  } as Snapshot;
}

/** 最小 blob store：只实现回滚真正会用的 readBlob。 */
function makeStore(blobs: Record<string, Uint8Array>): SnapshotStore {
  return {
    readBlob: async (_snapshotId: string, copiedTo: string) => {
      const data = blobs[copiedTo];
      if (data === undefined) throw new Error(`blob not found: ${copiedTo}`);
      return data;
    },
  } as unknown as SnapshotStore;
}

test('回滚：删掉本次写入的文件后，本次创建的空父目录一并剪掉（不残留空壳）', async () => {
  resetCreatedDirNotes();
  const { ctx, fs } = makeCtx();
  // 导入写入 notes/a.md：写前 notes/ 不存在 → 写侧登记
  await fs.writeFile('notes/a.md', new Uint8Array([1]));
  fs.mkdirSync('notes');
  noteCreatedDirs(['notes']);
  assert.deepEqual(createdDirNotes(), ['notes']);

  const report = await rollback({ ctx, snapshot: makeSnapshot([fileEntry('notes/a.md', false)]) });

  assert.equal(report.full, true, '回滚必须报完成');
  assert.deepEqual(report.failed, []);
  await assert.rejects(() => fs.readFile('notes/a.md'), '导入写入的文件必须删掉');
  assert.deepEqual(fs.removedDirs, ['notes'], '本次创建且已空的目录必须删掉');
  assert.equal(fs.dirs.has('notes'), false);
  assert.deepEqual(createdDirNotes(), [], '剪掉的目录要从登记表里消掉（幂等）');
});

test('回滚：已有目录（写前就存在、未登记）绝不动', async () => {
  resetCreatedDirNotes();
  const { ctx, fs } = makeCtx();
  fs.mkdirSync('notes'); // 用户手建的目录
  await fs.writeFile('notes/a.md', new Uint8Array([1]));
  // 写侧探测到 notes/ 已存在 → 不登记
  assert.deepEqual(createdDirNotes(), []);

  const report = await rollback({ ctx, snapshot: makeSnapshot([fileEntry('notes/a.md', false)]) });

  assert.equal(report.full, true);
  assert.deepEqual(fs.removedDirs, [], '没登记过的目录一个都不能删');
  assert.equal(fs.dirs.has('notes'), true, '用户目录必须还在');
});

test('回滚：登记过但目录里还有别的文件 → 不删（先证明为空才剪）', async () => {
  resetCreatedDirNotes();
  const { ctx, fs } = makeCtx();
  await fs.writeFile('notes/a.md', new Uint8Array([1]));
  await fs.writeFile('notes/keep.txt', new Uint8Array([2]));
  fs.mkdirSync('notes');
  noteCreatedDirs(['notes']);

  // 只回滚 a.md（本次导入写的那个）；keep.txt 是别的东西
  const report = await rollback({ ctx, snapshot: makeSnapshot([fileEntry('notes/a.md', false)]) });

  assert.equal(report.full, true);
  await assert.rejects(() => fs.readFile('notes/a.md'));
  assert.deepEqual(fs.removedDirs, [], '目录非空时不得删除（宿主 remove 是递归的）');
  assert.equal(fs.dirs.has('notes'), true);
});

test('回滚：多层新建目录由深到浅逐级剪掉（a/b/c 全空则全删）', async () => {
  resetCreatedDirNotes();
  const { ctx, fs } = makeCtx();
  await fs.writeFile('a/b/c.md', new Uint8Array([1]));
  fs.mkdirSync('a');
  fs.mkdirSync('a/b');
  noteCreatedDirs(['a', 'a/b']);

  const report = await rollback({ ctx, snapshot: makeSnapshot([fileEntry('a/b/c.md', false)]) });

  assert.equal(report.full, true);
  assert.deepEqual(fs.removedDirs, ['a/b', 'a'], '必须先剪最深的一层，再剪它的父目录');
  assert.equal(fs.dirs.size, 0);
});

test('回滚：覆盖写入（existed=true）写回原字节，且不剪目录', async () => {
  resetCreatedDirNotes();
  const { ctx, fs } = makeCtx();
  fs.mkdirSync('notes');
  await fs.writeFile('notes/a.md', new Uint8Array([9, 9])); // 导入后的内容
  noteCreatedDirs(['notes']); // 即便被误登记也不该剪：这条路径没有删除动作

  const original = new Uint8Array([1, 2, 3]);
  const report = await rollback({
    ctx,
    snapshot: makeSnapshot([fileEntry('notes/a.md', true, 'blobs/one')]),
    store: makeStore({ 'blobs/one': original }),
  });

  assert.equal(report.full, true);
  assert.deepEqual([...(await fs.readFile('notes/a.md'))], [1, 2, 3], '必须写回导入前的字节');
  assert.deepEqual(fs.removedDirs, []);
  assert.equal(fs.dirs.has('notes'), true);
});

test('回滚：保留前缀（profiles/ 等）即使本次创建也不剪，只留 warn', async () => {
  resetCreatedDirNotes();
  const warns: string[] = [];
  const mock = makeContext('win32', HOME, 'web');
  const fs = new DirFs(HOME);
  mock.fs = fs;
  mock.withOsHome();
  mock.log = { ...mock.log, warn: (m: string) => { warns.push(m); } } as never;
  const ctx: HostContext = mock;
  await fs.writeFile('profiles/web/agent.yml', new Uint8Array([1]));
  fs.mkdirSync('profiles');
  fs.mkdirSync('profiles/web');
  noteCreatedDirs(['profiles', 'profiles/web']);

  const report = await rollback({ ctx, snapshot: makeSnapshot([fileEntry('profiles/web/agent.yml', false)]) });

  assert.equal(report.full, true);
  assert.deepEqual(fs.removedDirs, [], '保留前缀的目录归属不在本引擎');
  assert.equal(warns.length, 1, '跳过必须留痕，不许静默');
});
