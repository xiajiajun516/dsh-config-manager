/**
 * Phase 1a：目标安全判定函数的独立单测。
 *
 * 被测实现原本是 `src/core/restore.ts:314-380` 的私有函数，没有自己的测试文件——
 * 只有经 `planRestore` / `restore` 的间接覆盖（`src/core/restore-target-symlink.test.ts`
 * 的 B-1..B-4）。这里直接钉住判定函数的**现状**：
 * 五个机器码 + home 自身不存在时的投影 + `ENOTDIR` 的现状放行。
 *
 * 判据三条（与恢复侧原文一致，不得在此重新定义）：
 *  a. 目标存在且 `lstat().isSymbolicLink()` → `target-symlink`（含指向 home 内的链接）；
 *  b. 从 `dirname(目标)` 向上找第一个**存在**的祖先 `realpath`；解析不出 → `parent-unresolvable`；
 *  c. 真实落点必须仍在 `realpath(home)` 之内，否则 `parent-escape`。
 *
 * 诚实口径（dispatch §7）：本文件在 1a 抽取之前的基线上是**存在性红**
 * （模块不存在 ⇒ import 直接失败），**不是判据红**。它证明「抽取后行为与抽取前一致」，
 * 不证明「该测试能捕获缺陷」——判据红证在 1b 的接入改动（越界写用例先在基线上红、接入后转绿）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fssync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createTargetSafetyChecker } from './target-safety.ts';

function workdir(t: test.TestContext): string {
  const dir = fssync.mkdtempSync(path.join(os.tmpdir(), 'dsh-cm-target-safety-'));
  t.after(() => fssync.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 目录链接：Windows 用 junction（无需特权），POSIX 用目录 symlink。失败返回 false。 */
async function linkDir(target: string, linkPath: string): Promise<boolean> {
  try {
    await fs.symlink(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch {
    return false;
  }
}

/** 文件 symlink：Windows 上非管理员 / 未开开发者模式会 EPERM。失败返回 false。 */
async function linkFile(target: string, linkPath: string): Promise<boolean> {
  try {
    await fs.symlink(target, linkPath, 'file');
    return true;
  } catch {
    return false;
  }
}

/** 取一次 lstat 的 errno（用于先证明「这一行确实抛了我们以为的码」）。 */
function lstatCode(p: string): string | undefined {
  try {
    fssync.lstatSync(p);
    return undefined;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code;
  }
}

test('C-1 home 内正常路径（目标不存在）：null（允许）', async (t) => {
  const root = workdir(t);
  const homeDir = path.join(root, 'home');
  await fs.mkdir(homeDir, { recursive: true });
  const check = createTargetSafetyChecker(homeDir);

  assert.equal(lstatCode(path.join(homeDir, 'settings.yaml')), 'ENOENT', '前置：目标确实不存在');
  assert.equal(check(path.join(homeDir, 'settings.yaml')), null);
  assert.equal(check(path.join(homeDir, 'sub', 'deep', 'x.yaml')), null, '多层不存在的中间目录同样允许');
});

test('C-2 目标自身是链接（目录 junction 指向 home 外）：target-symlink', async (t) => {
  const root = workdir(t);
  const homeDir = path.join(root, 'home');
  const outsideDir = path.join(root, 'outside');
  await fs.mkdir(homeDir, { recursive: true });
  await fs.mkdir(outsideDir, { recursive: true });
  const linkPath = path.join(homeDir, 'linked');
  if (!(await linkDir(outsideDir, linkPath))) {
    t.skip('本机无法创建目录链接（junction/symlink），跳过目标自身是链接的用例');
    return;
  }

  assert.equal(fssync.lstatSync(linkPath).isSymbolicLink(), true, '前置：lstat 判定为链接（junction 也算）');
  assert.equal(createTargetSafetyChecker(homeDir)(linkPath), 'target-symlink');
});

test('C-2b 目标 symlink 指向 home 内另一份文件：同样 target-symlink（写它 = 改写另一份文件）', async (t) => {
  const root = workdir(t);
  const homeDir = path.join(root, 'home');
  await fs.mkdir(homeDir, { recursive: true });
  const realFile = path.join(homeDir, 'real.yaml');
  await fs.writeFile(realFile, 'CURRENT-real', 'utf8');
  const linkPath = path.join(homeDir, 'alias.yaml');
  if (!(await linkFile(realFile, linkPath))) {
    t.skip('本机无法创建文件 symlink（Windows 需开发者模式/管理员），跳过 home 内链接用例');
    return;
  }

  assert.equal(createTargetSafetyChecker(homeDir)(linkPath), 'target-symlink');
});

test('C-3 lstat 抛非 ENOENT/ENOTDIR 的 errno：target-unreadable', async (t) => {
  const root = workdir(t);
  const homeDir = path.join(root, 'home');
  await fs.mkdir(homeDir, { recursive: true });
  // 超长整路径让真实文件系统回 ENAMETOOLONG（POSIX 与 Windows 同码），
  // 是「读不出」的确定性构造；EACCES 需要改 ACL 且本机实测 deny 无效（owner 覆盖），不可移植。
  const tooLong = path.join(homeDir, 'z'.repeat(40000));
  const code = lstatCode(tooLong);
  if (code === undefined || code === 'ENOENT' || code === 'ENOTDIR') {
    t.skip('本机对该超长路径未抛非 ENOENT/ENOTDIR 的 errno（实际: ' + String(code ?? 'no-error') + '），跳过 target-unreadable 分支');
    return;
  }
  assert.equal(createTargetSafetyChecker(homeDir)(tooLong), 'target-unreadable', 'errno=' + String(code));
});

test('C-4 lstat 抛 ENOTDIR（路径中某段是普通文件）：null —— 现状放行，待 Q14 裁决', async (t) => {
  const root = workdir(t);
  const homeDir = path.join(root, 'home');
  await fs.mkdir(homeDir, { recursive: true });
  const plain = path.join(homeDir, 'plain.txt');
  await fs.writeFile(plain, 'x', 'utf8');
  const target = path.join(plain, 'child.yaml');

  // 平台差异（源码 :368-370 注释）：POSIX 抛 ENOTDIR，Windows 抛 ERROR_PATH_NOT_FOUND ⇒ ENOENT。
  // 两者在判定函数里同义（都不进入 target-unreadable），目标本身不存在即不可能是链接。
  const code = lstatCode(target);
  assert.ok(code === 'ENOTDIR' || code === 'ENOENT', '前置：应为 ENOTDIR 或 ENOENT，实际: ' + String(code));
  assert.equal(
    createTargetSafetyChecker(homeDir)(target),
    null,
    'ENOTDIR 现状放行（restore.ts:373 原样搬）—— Q14 未裁决前不得收紧',
  );
});

test('C-5 父级上溯到根仍不可解析：parent-unresolvable', async (t) => {
  const root = workdir(t);
  const homeDir = path.join(root, 'home');
  await fs.mkdir(homeDir, { recursive: true });

  if (process.platform !== 'win32') {
    t.skip('POSIX 的 / 恒可 realpath，父链不可能「上溯到根仍不可解析」；本分支只在未挂载盘符下可达');
    return;
  }
  const free = 'QRSTUVWXYZ'.split('').map((l) => l + ':').find((d) => !fssync.existsSync(d + '\\'));
  if (free === undefined) {
    t.skip('本机无未挂载盘符（Q:–Z: 均存在），无法构造 parent-unresolvable');
    return;
  }

  const ghost = path.join(free + '\\', 'ghost', 'a.yaml');
  assert.ok(lstatCode(ghost) !== undefined, '前置：未挂载盘符上的 lstat 应抛错');
  assert.equal(createTargetSafetyChecker(homeDir)(ghost), 'parent-unresolvable');
  assert.equal(createTargetSafetyChecker(homeDir)(free + '\\'), 'parent-unresolvable', '盘符根本身也不可解析时同样拒绝');
});

test('C-6 父级真实落点在 home 外（home 内目录是链接）：parent-escape', async (t) => {
  const root = workdir(t);
  const homeDir = path.join(root, 'home');
  const outsideDir = path.join(root, 'outside');
  await fs.mkdir(homeDir, { recursive: true });
  await fs.mkdir(outsideDir, { recursive: true });
  if (!(await linkDir(outsideDir, path.join(homeDir, 'sub')))) {
    t.skip('本机无法创建目录链接（junction/symlink），跳过父级越界用例');
    return;
  }

  const target = path.join(homeDir, 'sub', 'notes.yaml');
  assert.equal(createTargetSafetyChecker(homeDir)(target), 'parent-escape', '字符串前缀成立但真实落点在 home 外');
});

test('C-7 home 自身不存在：走「最近存在祖先 + 剩余段」投影，合法目标仍返回 null', async (t) => {
  const root = workdir(t);
  const homeDir = path.join(root, 'ghost-home'); // 故意不创建
  const check = createTargetSafetyChecker(homeDir);

  assert.equal(fssync.existsSync(homeDir), false, '前置：home 确实不存在');
  assert.equal(check(path.join(homeDir, 'settings.yaml')), null, 'home 在投影坐标下，目标仍在 home 之内');
  assert.equal(check(path.join(homeDir, 'a', 'b', 'c.yaml')), null, '多层剩余段同样允许');

  // 投影是「相对 home」还是「相对未解析字符串」的分界：home 内的路径一律允许，
  // 一旦走出 home 就拒绝。下面这条证明 rootReal 用的是同一坐标系（不是拼错的字符串比较）。
  assert.equal(check(path.join(root, 'sibling', 'x.yaml')), 'parent-escape', 'home 之外仍拒绝');
});
