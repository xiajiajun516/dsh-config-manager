/**
 * 测试专用非 fsync 原子写 IO 适配器（用户授权，2026-12-25）。
 *
 * 所有磁盘读写、mkdir、lstat/stat/realpath、rename、unlink、copyFile、chmod 与
 * symlink 校验仍走真实 `node:fs` / `node:fs/promises`；仅跳过 `handle.sync()` /
 * `fsyncFd()` / `fsyncDir()` / `syncFileHandle()`，消除 Windows NTFS 每次写盘的
 * `FlushFileBuffers` 串行开销（单次实测 ~4.66ms）。
 *
 * 生产代码默认始终执行真实 fsync；涉及 fsync 持久性契约的测试（`atomic-write.test.ts`、
 * `env-lock.test.ts`）保留在 `REAL_FSYNC_ALLOWLIST` 中，永不注入本适配器。
 */
import fssync from 'node:fs';
import fs from 'node:fs/promises';
import {
  setDefaultAtomicIoForTest,
  type AtomicHandle,
  type AtomicIo,
  type AtomicIoSync,
} from '../../src/utils/atomic-write.ts';
import { isENOENT } from '../../src/utils/guards.ts';

function wrapNoFsyncHandle(handle: AtomicHandle): AtomicHandle {
  return {
    writeFile: (data) => handle.writeFile(data),
    sync: async () => { /* test non-fsync adapter: real disk write/rename kept */ },
    close: () => handle.close(),
  };
}

export interface NoFsyncAtomicIo {
  io: AtomicIo;
  syncIo: AtomicIoSync;
  syncHandle: (handle: { sync(): Promise<void> }) => Promise<void>;
}

export function createNoFsyncAtomicIo(): NoFsyncAtomicIo {
  const io: AtomicIo = {
    async mkdir(d, o) { await fs.mkdir(d, o); },
    async lstat(p) {
      try { return await fs.lstat(p); } catch (e) { if (isENOENT(e)) return null; throw e; }
    },
    async stat(p) {
      try { return await fs.stat(p); } catch (e) { if (isENOENT(e)) return null; throw e; }
    },
    async realpath(p) { return fs.realpath(p); },
    async open(p, f, m) {
      const h = await fs.open(p, f as 'wx', m);
      return wrapNoFsyncHandle(h as unknown as AtomicHandle);
    },
    async rename(a, b) { return fs.rename(a, b); },
    async unlink(p) { return fs.unlink(p); },
    async copyFile(a, b) { return fs.copyFile(a, b); },
    async chmod(p, mode) { return fs.chmod(p, mode); },
    async fsyncDir() { /* test non-fsync adapter */ },
    async sleep(ms) { await new Promise((r) => setTimeout(r, ms)); },
  };

  const syncIo: AtomicIoSync = {
    mkdir(d, o) { fssync.mkdirSync(d, o); },
    lstat(p) {
      try { return fssync.lstatSync(p); } catch (e) { if (isENOENT(e)) return null; throw e; }
    },
    realpath(p) { return fssync.realpathSync(p); },
    open(p, f, m) { return fssync.openSync(p, f as 'wx', m); },
    writeFd(fd, buf) { fssync.writeSync(fd, buf, 0, buf.byteLength, 0); },
    fsyncFd() { /* test non-fsync adapter */ },
    closeFd(fd) { fssync.closeSync(fd); },
    rename(a, b) { fssync.renameSync(a, b); },
    unlink(p) { fssync.unlinkSync(p); },
    fsyncDir() { /* test non-fsync adapter */ },
  };

  const syncHandle = async (_handle: { sync(): Promise<void> }): Promise<void> => {
    /* test non-fsync adapter */
  };

  return { io, syncIo, syncHandle };
}

export function installNoFsyncAtomicIo(): void {
  setDefaultAtomicIoForTest(createNoFsyncAtomicIo());
}

export function restoreDefaultAtomicIo(): void {
  setDefaultAtomicIoForTest(null);
}
