/**
 * 工作副本锁单测（src/utils/workdir-lock.ts；sync 与 market 共用）。
 *
 * 背景（真机 incident 2026-10-23）：自动同步与 GUI 只读路由（/sync/snapshots-list 等）
 * 各自驱动同一个 sync/work，两个 `git pull --ff-only` 并发把 FETCH_HEAD 写成多行 for-merge，
 * pull 自己 fatal → intent journal 判「不可证明」→ durable SAFE MODE。
 * 这组测试锁住互斥、跨「进程」（用预先存在的锁文件模拟另一个持有者）、陈旧回收与异常释放。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_WORKDIR_LOCK_STALE_MS,
  WorkdirLockError,
  pruneDeadWorkdirLocksOnce,
  readWorkdirLockHolder,
  resetWorkdirLockChainsForTest,
  withWorkdirLock,
  workdirLockHolderAlive,
  workdirLockPath,
} from './workdir-lock.ts';

async function makeDir(t: test.TestContext): Promise<string> {
  resetWorkdirLockChainsForTest();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-wlock-'));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rm(workdirLockPath(dir), { force: true });
  });
  return dir;
}

const fastSleep = async (): Promise<void> => { await new Promise((r) => setTimeout(r, 1)); };

/**
 * 确定性屏障：让「N 段并发」真的同时在临界区里，而不是靠睡眠时长猜重叠。
 *
 * 为什么必须换掉睡眠（2026-12 实测）：靠 `setTimeout(15)` 制造重叠时，机器负载一高两段就没重叠，
 * `maxActive === 2` 偶红（单跑 12/12 绿、全量偶红）—— 红的是调度，不是被测语义。
 * 屏障把「重叠」从概率事件变成**必然事件**：每个任务先报到「我已进入临界区」，再挂住等开闸；
 * 主测试等到 N 个都报到（`allArrived`）之后才断言，此刻没有任何一方退出，计数必然到顶。
 *
 * 反向保护：如果被测语义其实是「串行」，第二个任务永远进不来、`allArrived` 永不达成 ——
 * 所以等它时带死线，宁可**明确失败**（报出被破坏的性质）也绝不让整个测试挂死。
 */
function makeBarrier(count: number): {
  readonly allArrived: Promise<void>;
  enter(): Promise<void>;
  open(): void;
} {
  let arrived = 0;
  let resolveAllArrived!: () => void;
  const allArrived = new Promise<void>((resolve) => { resolveAllArrived = resolve; });
  let releaseAll!: () => void;
  const released = new Promise<void>((resolve) => { releaseAll = resolve; });
  return {
    allArrived,
    async enter(): Promise<void> {
      arrived += 1;
      if (arrived >= count) resolveAllArrived();
      await released;
    },
    open(): void {
      releaseAll();
    },
  };
}

/** 给屏障等待加死线：语义被破坏时明确失败，而不是把整个测试文件挂到 CI 超时。 */
async function withinDeadline<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

test('同一工作副本：并发调用串行执行（永不重叠）', async (t) => {
  // 这条**不装 barrier**：断言方向是「绝不重叠」，睡眠只是给临界区一点宽度。负载高导致没重叠时
  // maxActive 只会停在 1（本来就要 1）—— 最坏是这条用例变弱，不会变红；反过来真重入会立刻抬高计数。
  const dir = await makeDir(t);
  let active = 0;
  let maxActive = 0;
  const run = (): Promise<string> => withWorkdirLock(dir, async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 10));
    active -= 1;
    return 'ok';
  });
  const results = await Promise.all([run(), run(), run()]);
  assert.deepEqual(results, ['ok', 'ok', 'ok']);
  assert.equal(maxActive, 1, '同一工作副本的临界区绝不能并发');
});

test('不同工作副本：互不阻塞（锁按目录隔离）', async (t) => {
  const a = await makeDir(t);
  const b = await makeDir(t);
  // 不放宽断言，只去掉对时序的依赖：两个任务都进入临界区（barrier 达成）才断言 maxActive。
  // barrier 达成后两者都还挂在里面 ⇒ maxActive 必然是 2；若锁按目录隔离被破坏，第二个任务
  // 根本进不来（allArrived 永不达成），由死线明确报错，而不是随机红或挂死。
  const gate = makeBarrier(2);
  let active = 0;
  let maxActive = 0;
  const run = (dir: string): Promise<void> => withWorkdirLock(dir, async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await gate.enter();
    active -= 1;
  });
  const both = Promise.all([run(a), run(b)]);
  await withinDeadline(gate.allArrived, 5_000, '不同 workDir 的两段临界区没能同时进入：锁不再按目录隔离');
  assert.equal(maxActive, 2, '不同工作副本必须能并行（barrier 达成时两者都在临界区）');
  gate.open();
  await both;
  assert.equal(active, 0, '开闸后两段都必须退出（不留悬挂任务）');
});

test('等锁超时：别人持有锁且未过期 → 抛 WorkdirLockError（而不是无限等待）', async (t) => {
  const dir = await makeDir(t);
  // 模拟另一个**仍然存活**的进程持有锁（mtime 新鲜、pid 存在 ⇒ 两条回收路径都不该触发）。
  // 必须用真实存活 pid：死 pid 的锁现在会立即回收（见下一条用例），不再进入等待。
  await fs.writeFile(workdirLockPath(dir), JSON.stringify({ pid: process.pid, token: 'other-process' }));
  await assert.rejects(
    withWorkdirLock(dir, async () => 'never', { timeoutMs: 30, sleep: fastSleep }),
    (err: unknown) => {
      assert.ok(err instanceof WorkdirLockError, '必须是可识别的等锁超时');
      assert.equal(err.workDir, dir);
      return true;
    },
  );
  // 别人的锁不得被等待方删掉
  await fs.access(workdirLockPath(dir));
});

test('holder pid 已死：立即回收锁，不等 staleMs（DSH 重启/崩溃现场，2026-10-27）', async (t) => {
  const dir = await makeDir(t);
  const lockPath = workdirLockPath(dir);
  // 取一个必然不存在的 pid，并先证明判定本身是对的，免得把环境差异伪装成通过
  const deadPid = 4_000_000;
  assert.equal(workdirLockHolderAlive(deadPid), false, '前提：该 pid 必须不存在（否则本用例无意义）');
  await fs.writeFile(lockPath, JSON.stringify({ pid: deadPid, token: 'dead-holder' }));
  const t0 = Date.now();
  assert.equal(await withWorkdirLock(dir, async () => 'ok'), 'ok');
  assert.ok(Date.now() - t0 < 500, '死 holder 的锁必须立即回收，绝不能等到 staleMs（15 分钟）');
  await assert.rejects(fs.access(lockPath), '释放后锁文件必须消失');
});

test('陈旧锁回收：holder 仍存活但锁文件超过 stale 阈值 → 自动接管', async (t) => {
  const dir = await makeDir(t);
  const lockPath = workdirLockPath(dir);
  // pid 存活 ⇒ pid 路径不回收，只能走 mtime 兜底（覆盖 holder 卡死、永远不释放 finally 的情形）
  await fs.writeFile(lockPath, JSON.stringify({ pid: process.pid, token: 'hung-holder' }));
  const stale = new Date(Date.now() - DEFAULT_WORKDIR_LOCK_STALE_MS - 60_000);
  await fs.utimes(lockPath, stale, stale);
  assert.equal(await withWorkdirLock(dir, async () => 'ok'), 'ok');
  await assert.rejects(fs.access(lockPath), '释放后锁文件必须消失');
});

test('读不出的 holder 一律退回 mtime 规则：新鲜锁仍须等待，不得盲抢', async (t) => {
  const dir = await makeDir(t);
  const lockPath = workdirLockPath(dir);
  await fs.writeFile(lockPath, 'not-json'); // 半写入/旧格式：判不了 holder 是否存活
  await assert.rejects(
    withWorkdirLock(dir, async () => 'never', { timeoutMs: 30, sleep: fastSleep }),
    (err: unknown) => err instanceof WorkdirLockError,
  );
  await fs.access(lockPath);
});

test('链上排队也计入超时：排在长任务后面的调用按时失败，且绝不执行 fn', async (t) => {
  const dir = await makeDir(t);
  const slow = withWorkdirLock(dir, async () => {
    await new Promise((r) => setTimeout(r, 400));
    return 'slow';
  });
  let quickRan = false;
  const t0 = Date.now();
  await assert.rejects(
    withWorkdirLock(dir, async () => { quickRan = true; return 'quick'; }, { timeoutMs: 60 }),
    (err: unknown) => err instanceof WorkdirLockError,
  );
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 350, '排队到上限就必须失败，不能等前一个长任务跑完（实测 ' + String(elapsed) + 'ms）');
  assert.equal(quickRan, false, '已超时放弃的调用绝不允许随后仍去驱动工作副本');
  assert.equal(await slow, 'slow');
});

test('fn 自身耗时不算等锁超时：拿到锁后跑多久都由调用方决定（审计 P12-1 回归）', async (t) => {
  // 旧实现把 timeoutMs race 在整条链上：inspectWorkDir（lockTimeoutMs=1500 的只读自检）里的真实
  // git 调用一超过 1.5 s 就被判「正被另一个同步任务占用」，文案撒谎、且隔离复跑必红。
  // 新语义：timeoutMs 只约束「拿到锁」，拿到之后 fn 的耗时与锁无关。
  const dir = await makeDir(t);
  const t0 = Date.now();
  const result = await withWorkdirLock(dir, async () => {
    await new Promise((r) => setTimeout(r, 800));
    return 'slow-ok';
  }, { timeoutMs: 200 });
  const elapsed = Date.now() - t0;
  assert.equal(result, 'slow-ok', 'fn 超过 timeoutMs 仍必须返回结果，而不是伪造等锁冲突');
  assert.ok(elapsed >= 700, '确实跑满了 fn 的耗时（实测 ' + String(elapsed) + 'ms）');
});

test('审计 P12-6（死线只约束等锁）：无竞争 + fn 睡 800ms + timeoutMs 200ms ⇒ 成功返回', async (t) => {
  // 审计条目：旧实现把 timeoutMs race 在**整条链**上（含 fn），于是一把没人竞争的锁 + 一个
  // 合法慢任务（超过 timeoutMs）也会被判成「正被另一个任务占用」。这里钉住新语义：
  //   timeoutMs 只是「等锁预算」，拿到锁之后 fn 跑多久由调用方决定。
  const dir = await makeDir(t);
  const lockPath = workdirLockPath(dir);
  // 预热（只为消除环境噪声，不放宽任何断言）：withWorkdirLock 的**第一次**取锁会顺带触发
  // 「一次性 tmpdir 清扫」——它读整个 %TEMP% 并逐条 stat，跟本次取锁抢 libuv 线程池；本机实测能把
  // 无竞争的首次取锁拖到 125ms。先把这两件一次性的事做掉，量的才是被测语义。
  // 取锁预算 200ms：正常无竞争取锁 <5ms，留 40 倍余量；全量并行时 libuv 线程池/调度会把偶发抖动
  // 放大到几十毫秒，40ms 的死线曾因此在全量里必红（单跑恒绿）。fn 睡 800ms 仍是死线的 4 倍，
  // 「fn 耗时不进等锁预算」这条语义不受参数放宽影响。
  await pruneDeadWorkdirLocksOnce();
  assert.equal(await withWorkdirLock(dir, async () => 'warm', { timeoutMs: 5_000 }), 'warm');
  // 前提：确实没有竞争（无锁文件），否则本用例证明不了「无竞争 + 慢 fn」这一格
  await assert.rejects(fs.access(lockPath), '前提：开始时不存在锁文件');

  /**
   * 旧语义的最小复刻（P12-1 修复前的形状）：把死线与「等锁 + 执行」整体 race。
   * 它只用同一对参数在内存里跑一遍，用来证明下面这条断言对旧实现**会红**，而不是空断言。
   */
  const legacyRaceWholeChain = async <T>(run: () => Promise<T>, timeoutMs: number): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new WorkdirLockError(dir, timeoutMs)), timeoutMs);
    });
    try {
      return await Promise.race([run(), deadline]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
  await assert.rejects(
    legacyRaceWholeChain(async () => {
      await new Promise((r) => setTimeout(r, 800));
      return 'slow-ok';
    }, 200),
    (err: unknown) => err instanceof WorkdirLockError,
    '旧语义（fn 计入预算）在同一对参数下必须失败 —— 否则本用例对它没有约束力',
  );

  // 现实现：同一对参数（800ms fn / 200ms timeoutMs），无竞争 ⇒ 必须成功返回 fn 的结果
  const t0 = Date.now();
  const result = await withWorkdirLock(dir, async () => {
    await new Promise((r) => setTimeout(r, 800));
    return 'slow-ok';
  }, { timeoutMs: 200 });
  const elapsed = Date.now() - t0;

  assert.equal(result, 'slow-ok', 'fn 慢于 timeoutMs 也必须拿到结果，不得伪造等锁冲突');
  assert.ok(elapsed >= 700, '确实跑满了 fn 的耗时（实测 ' + String(elapsed) + 'ms）');
  assert.ok(elapsed < 3_000, '不得额外空等到别的上限（实测 ' + String(elapsed) + 'ms）');
  // 收尾照旧：成功返回后锁必须释放，后续调用能立刻拿到
  await assert.rejects(fs.access(lockPath), '成功路径同样要释放锁');
  assert.equal(await withWorkdirLock(dir, async () => 'next', { timeoutMs: 200 }), 'next');
});

test('异常也释放锁：fn 抛错后下一次仍能拿到锁（不会把后续同步永久卡死）', async (t) => {
  const dir = await makeDir(t);
  await assert.rejects(withWorkdirLock(dir, async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await withWorkdirLock(dir, async () => 'ok'), 'ok');
});

test('一次性清扫：holder 已死的残留锁被删，活锁与读不出的锁一律保留', async (t) => {
  const dir = await makeDir(t); // 顺便重置一次性清扫标记
  const suffix = String(Date.now()) + String(Math.random()).slice(2, 8);
  const deadPath = path.join(os.tmpdir(), 'dshcm-workdir-' + suffix + 'a.lock');
  const alivePath = path.join(os.tmpdir(), 'dshcm-workdir-' + suffix + 'b.lock');
  const opaquePath = path.join(os.tmpdir(), 'dshcm-workdir-' + suffix + 'c.lock');
  // pid 复用陷阱：pid 现在还活着，但它声明的工作目录早已不存在、锁也过了 staleMs
  const reusedPath = path.join(os.tmpdir(), 'dshcm-workdir-' + suffix + 'd.lock');
  const goneDir = path.join(os.tmpdir(), 'dshcm-gone-' + suffix);
  await fs.writeFile(deadPath, JSON.stringify({ pid: 4_000_000, token: 'dead', workDir: dir }));
  await fs.writeFile(alivePath, JSON.stringify({ pid: process.pid, token: 'alive', workDir: dir }));
  await fs.writeFile(opaquePath, 'not-json');
  await fs.writeFile(reusedPath, JSON.stringify({ pid: process.pid, token: 'reused', workDir: goneDir }));
  const old = new Date(Date.now() - DEFAULT_WORKDIR_LOCK_STALE_MS - 60_000);
  await fs.utimes(reusedPath, old, old);
  t.after(async () => {
    await Promise.all([deadPath, alivePath, opaquePath, reusedPath].map((f) => fs.rm(f, { force: true })));
  });

  await pruneDeadWorkdirLocksOnce();

  await assert.rejects(fs.access(deadPath), 'holder 已死的残留锁必须被清掉');
  await fs.access(alivePath); // 活锁 + 工作目录还在 ⇒ 动不得
  await fs.access(opaquePath); // 读不出 holder ⇒ 保守保留
  await assert.rejects(fs.access(reusedPath), '工作目录已消失且过了 staleMs ⇒ pid 复用造成的僵尸锁应清掉');
});

test('锁按绝对路径归一：同一目录的不同写法共享一把锁', async (t) => {
  // 同「同一工作副本」用例：断言是「绝不重叠」（maxActive === 1），睡眠只提供宽度，
  // 不重叠不会造成红（只会变弱），所以这里不需要 barrier。
  const dir = await makeDir(t);
  let active = 0;
  let maxActive = 0;
  const run = (workDir: string): Promise<void> => withWorkdirLock(workDir, async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 10));
    active -= 1;
  });
  const dotted = path.join(dir, '.', 'nested', '..');
  await Promise.all([run(dir), run(dotted)]);
  assert.equal(maxActive, 1, 'path.resolve 后同一目录必须共用一把锁');
});

/* ------------------------------------------------ SYNC-LOCK-08 A：锁文件带身份 */

test('A1 锁文件写入后可读回身份三字段（scopeDir / op / startedAt）', async (t) => {
  const dir = await makeDir(t);
  const workDir = path.join(dir, 'work');
  const seen = await withWorkdirLock(workDir, async () => readWorkdirLockHolder(workDir), { owner: { op: 'push' } });
  assert.ok(seen !== null, '持锁期间必须能读到 holder');
  assert.equal(seen.pid, process.pid);
  assert.equal(seen.workDir, workDir);
  assert.equal(seen.scopeDir, path.dirname(path.resolve(workDir)), 'scopeDir 由 workDir 父目录推导');
  assert.equal(seen.op, 'push');
  assert.equal(seen.readOnly, false, '未声明 readOnly 的写锁按 false 处理');
  assert.ok(seen.startedAt !== null && Number.isFinite(Date.parse(seen.startedAt)), 'startedAt 必须是可解析的 ISO');
});

test('A1b readOnly 身份落盘：只读持锁可被识别，旧格式缺字段按 false', async (t) => {
  const dir = await makeDir(t);
  const workDir = path.join(dir, 'work');
  const seen = await withWorkdirLock(workDir, async () => readWorkdirLockHolder(workDir), {
    owner: { op: 'inspect', readOnly: true },
  });
  assert.equal(seen?.op, 'inspect');
  assert.equal(seen?.readOnly, true, '只读持锁必须能被状态接口认出来');

  const legacy = path.join(dir, 'legacy-work');
  await fs.writeFile(workdirLockPath(legacy), JSON.stringify({ pid: 2 ** 22 + 9, workDir: legacy, op: 'push' }));
  const holder = await readWorkdirLockHolder(legacy);
  assert.equal(holder?.readOnly, false, '旧锁没有 readOnly 字段 ⇒ 保守按写锁处理');
});

test('A2 旧格式锁（只有 pid + workDir）：缺字段读成 null，且不影响接手', async (t) => {
  const dir = await makeDir(t);
  const lockPath = workdirLockPath(dir);
  const deadPid = 2 ** 22 + 7; // 必然不存在的 pid
  await fs.writeFile(lockPath, JSON.stringify({ pid: deadPid, workDir: dir }));
  const holder = await readWorkdirLockHolder(dir);
  assert.ok(holder !== null);
  assert.equal(holder.pid, deadPid);
  assert.equal(holder.workDir, dir);
  // 缺字段是 null，不是判死的理由
  assert.equal(holder.scopeDir, null);
  assert.equal(holder.op, null);
  assert.equal(holder.startedAt, null);
  // 旧格式照样能正常接手（pid 已死 ⇒ 立即回收）
  assert.equal(await withWorkdirLock(dir, async () => 'ok', { owner: { op: 'pull' } }), 'ok');
});

test('A3 readWorkdirLockHolder 只读：不取锁、不改 mtime、不产生新文件', async (t) => {
  const dir = await makeDir(t);
  const lockPath = workdirLockPath(dir);
  // 无锁时：查询不得建出锁文件
  assert.equal(await readWorkdirLockHolder(dir), null);
  assert.equal(await fs.stat(lockPath).then(() => true, () => false), false, '只读查询不得建锁文件');
  // 有锁时：连调两次结果一致，且 mtime 不变
  await withWorkdirLock(dir, async () => {
    const before = (await fs.stat(lockPath)).mtimeMs;
    const a = await readWorkdirLockHolder(dir);
    const b = await readWorkdirLockHolder(dir);
    const after = (await fs.stat(lockPath)).mtimeMs;
    assert.deepEqual(a, b, '连调两次结果必须一致');
    assert.equal(after, before, '只读查询不得改 mtime');
  }, { owner: { op: 'fetch' } });
});

test('A4 等锁超时：WorkdirLockError.holder 带上「谁在占」（锁可读时）', async (t) => {
  const dir = await makeDir(t);
  const lockPath = workdirLockPath(dir);
  await fs.writeFile(lockPath, JSON.stringify({
    pid: process.pid,
    workDir: dir,
    scopeDir: path.dirname(path.resolve(dir)),
    op: 'push',
    startedAt: new Date(Date.now() - 5_000).toISOString(),
    token: 'other-instance',
  }));
  let caught: unknown;
  await withWorkdirLock(dir, async () => 'never', { timeoutMs: 30, sleep: fastSleep }).catch((e: unknown) => { caught = e; });
  assert.ok(caught instanceof WorkdirLockError, '必须是 WorkdirLockError（code=workdir-busy）');
  assert.equal(caught.code, 'workdir-busy');
  assert.ok(caught.holder !== null, '锁可读时必须带上 holder');
  assert.equal(caught.holder.op, 'push');
  assert.equal(caught.holder.pid, process.pid);
  assert.ok(caught.waitedMs >= 0, '要能报「等了多久」');
});

test('A5 新字段不得让抢锁提前：holder 存活 + 未过 stale → 仍然等', async (t) => {
  const dir = await makeDir(t);
  const lockPath = workdirLockPath(dir);
  await fs.writeFile(lockPath, JSON.stringify({
    pid: process.pid, // 自己（存活）
    workDir: dir,
    scopeDir: path.dirname(path.resolve(dir)),
    op: 'push',
    startedAt: new Date().toISOString(),
    token: 'other-instance',
  }));
  let caught: unknown;
  await withWorkdirLock(dir, async () => 'never', { timeoutMs: 40, sleep: fastSleep }).catch((e: unknown) => { caught = e; });
  assert.ok(caught instanceof WorkdirLockError, '身份字段不得被当成「可以抢」的证据');
  assert.equal(await fs.stat(lockPath).then(() => true, () => false), true, '锁没被抢走');
});
