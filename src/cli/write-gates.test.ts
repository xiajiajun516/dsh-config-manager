/**
 * SAFE MODE 三分判定的单测（S2）：判据收成 `classifySafeMode` 一处，三处消费方只保留各自的文案。
 *
 * 钉住的语义：
 *  - **五态实测**：`no-roots` / `clear` / `blocked` / `unknown` / 混合根（按根序首个非 clear 生效）。
 *    blocked 用 journal 自己的 `writeSafeMode(true)` 造，unknown 用「标记被目录占位（EISDIR）」与
 *    「transactions 被占成普通文件」两种真实布局造 —— 不是手搓 JSON，也不是只看测试名。
 *  - **三条逐字文案断言**（index 双语拒绝文案 / actions 重装结果 / 本文件所在的 `checkWriteGates` reason）：
 *    判定收窄不许改用户能看到的任何一个字。
 *  - **分类器只回 root**：marker 路径必须仍由各调用点 `safeModeMarkerPath(root)` 现算
 *    （`tests/cli/backup-verify.test.ts` 的 P0-11-07 源码守卫与这里的断言共同钉住它）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { checkWriteGates, classifySafeMode } from './write-gates.ts'
import { checkSafeModeBlocked } from './index.ts'
import { runDshReinstall, type RescuePaths } from './actions.ts'
import { JournalStore, SAFE_MODE_MARKER, TRANSACTIONS_DIR } from '../core/journal.ts'
import { safeModeMarkerPath } from '../core/phase3-host.ts'

async function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-safe-mode-'))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

/** blocked 根：走 journal 自己的写入口（与真实激活同一条落盘路径，不是手搓 JSON）。 */
async function seedBlockedRoot(root: string): Promise<void> {
  const store = new JournalStore({ transactionsDir: path.join(root, TRANSACTIONS_DIR) })
  await store.writeSafeMode(true)
}

/** unknown 根（手法一，同 P0-11-05）：标记被同名目录占位 → readFileSync 抛 EISDIR → 读不出。 */
async function seedUnknownMarkerDir(root: string): Promise<void> {
  await fs.mkdir(path.join(root, TRANSACTIONS_DIR, SAFE_MODE_MARKER), { recursive: true })
}

/** unknown 根（手法二，同 P0-11-08）：transactions 被占成普通文件 → 祖先不是目录 → 布局不可判定。 */
async function seedUnknownTransactionsFile(root: string): Promise<void> {
  await fs.mkdir(root, { recursive: true })
  await fs.writeFile(path.join(root, TRANSACTIONS_DIR), 'not a directory\n')
}

/** 救急台路径事实：SAFE MODE 门只看 `controlRoots`，其余字段给同目录下的占位值。 */
function rescuePathsFor(tmp: string, controlRoot: string): RescuePaths {
  return {
    homeDir: path.join(tmp, 'home'),
    dataDir: controlRoot,
    snapshotsDir: path.join(controlRoot, 'snapshots'),
    exportsDir: path.join(controlRoot, 'exports'),
    locksDir: path.join(controlRoot, 'locks'),
    controlRoots: [controlRoot],
    profile: 'default',
  }
}

test('classifySafeMode: 空根 → no-roots', () => {
  assert.deepEqual(classifySafeMode([]), { state: 'no-roots' })
})

test('classifySafeMode: 干净 tmp → clear（三种「确实不存在」都不得误拒）', async () => {
  await withTmp(async (tmp) => {
    const existing = path.join(tmp, 'existing-root')
    await fs.mkdir(existing, { recursive: true })
    assert.deepEqual(classifySafeMode([existing]), { state: 'clear' }, '根存在但 transactions 不存在 = clear')
    const missing = path.join(tmp, 'missing-root')
    assert.deepEqual(classifySafeMode([missing]), { state: 'clear' }, '根完全不存在 = clear')
    assert.deepEqual(classifySafeMode([existing, missing]), { state: 'clear' }, '多个干净根仍 clear')
  })
})

test('classifySafeMode: 标记存在 → blocked 且带 root（只回 root，不回 marker 字符串）', async () => {
  await withTmp(async (tmp) => {
    const root = path.join(tmp, 'blocked-root')
    await seedBlockedRoot(root)
    const out = classifySafeMode([root])
    assert.deepEqual(out, { state: 'blocked', root })
    assert.equal(JSON.stringify(out).includes(safeModeMarkerPath(root)), false,
      '分类器不得返回拼好的 marker 路径（路径只能由调用点 safeModeMarkerPath(root) 现算）')
  })
})

test('classifySafeMode: transactions 是普通文件 → unknown 且带 root（标记读不出同样是 unknown）', async () => {
  await withTmp(async (tmp) => {
    const brokenLayout = path.join(tmp, 'broken-layout')
    await seedUnknownTransactionsFile(brokenLayout)
    assert.deepEqual(classifySafeMode([brokenLayout]), { state: 'unknown', root: brokenLayout })
    const unreadableMarker = path.join(tmp, 'unreadable-marker')
    await seedUnknownMarkerDir(unreadableMarker)
    assert.deepEqual(classifySafeMode([unreadableMarker]), { state: 'unknown', root: unreadableMarker })
  })
})

test('classifySafeMode: 混合根取首个非 clear（[unknown, blocked] → unknown 且 root === unknownRoot）', async () => {
  await withTmp(async (tmp) => {
    // 命名刻意让 blocked 的路径字典序更小：证明判定按**数组根序**，不是路径排序
    const unknownRoot = path.join(tmp, 'z-unknown-first')
    const blockedRoot = path.join(tmp, 'a-blocked-second')
    await seedUnknownMarkerDir(unknownRoot)
    await seedBlockedRoot(blockedRoot)

    const mixed = classifySafeMode([unknownRoot, blockedRoot])
    assert.deepEqual(mixed, { state: 'unknown', root: unknownRoot })
    assert.ok(mixed.state === 'unknown' && mixed.root === unknownRoot,
      '混合根必须报 unknownRoot（不是 blockedRoot，更不是把两个拼起来）')

    // clear 根垫在前面不得吞掉后面的非 clear
    const cleanRoot = path.join(tmp, 'clean-root')
    await fs.mkdir(cleanRoot, { recursive: true })
    assert.deepEqual(classifySafeMode([cleanRoot, unknownRoot, blockedRoot]), { state: 'unknown', root: unknownRoot })

    // 根序反过来：blocked 先出现就判 blocked —— 与改前 index/actions 的 for 循环逐字一致（首个非 clear 生效）
    assert.deepEqual(classifySafeMode([blockedRoot, unknownRoot]), { state: 'blocked', root: blockedRoot })
  })
})

test('惰性：首个非 clear 之后不再触碰后续根（脏根不崩、死根不挂）', async () => {
  await withTmp(async (tmp) => {
    const blockedRoot = path.join(tmp, 'blocked-root')
    await seedBlockedRoot(blockedRoot)
    // 脏根（undefined / null / 数字 / 对象同理）：改前的循环命中 blocked 就 return，永远不会读到它。
    // 一旦有人改回「一次 readSafeMode(controlRoots)」（内部是 map，判定前先算 safeModeMarkerPath ⇒ path.join），
    // 这里会抛 TypeError: The "path" argument must be of type string —— 这条断言就是惰性的可观测形态。
    assert.deepEqual(
      classifySafeMode([blockedRoot, undefined as unknown as string]),
      { state: 'blocked', root: blockedRoot },
      '首个非 clear 之后不得再触碰后续根（脏根必须摸不到）',
    )

    // 反向：clear 之后**确实**会继续摸下一个根（证明上面的「不抛」不是靠 try/catch 吞错换来的）。
    // 改前也抛（它的 for 循环会把第二个根读到），所以这是等价而非放宽。
    const cleanRoot = path.join(tmp, 'clean-root')
    await fs.mkdir(cleanRoot, { recursive: true })
    assert.throws(
      () => classifySafeMode([cleanRoot, undefined as unknown as string]),
      TypeError,
      'clear 之后的根仍必须被读到（改前同）',
    )
  })
})

test('文案逐字：index 的 checkSafeModeBlocked 三条拒绝文案不许变', async () => {
  await withTmp(async (tmp) => {
    const blockedRoot = path.join(tmp, 'blocked-root')
    await seedBlockedRoot(blockedRoot)
    assert.equal(
      checkSafeModeBlocked([blockedRoot]),
      `存在未恢复的配置 transaction（SAFE MODE 激活，标记：${safeModeMarkerPath(blockedRoot)}）。destructive 操作被阻断：请先用恢复流程处理（GUI 恢复 / 显式 recover）后再重试。`,
    )
    assert.equal(
      checkSafeModeBlocked([]),
      '无法确定插件数据目录（控制面根），出于安全考虑拒绝执行 / cannot determine the plugin data root; refusing to run',
    )
    const unknownRoot = path.join(tmp, 'unknown-root')
    await seedUnknownMarkerDir(unknownRoot)
    assert.equal(
      checkSafeModeBlocked([unknownRoot]),
      `无法读取 SAFE MODE 标记（${safeModeMarkerPath(unknownRoot)}）或无法判定其状态，无法确认是否安全，已拒绝执行 / cannot read or determine the SAFE MODE marker; refusing to run.`,
    )
    const cleanRoot = path.join(tmp, 'clean-root')
    await fs.mkdir(cleanRoot, { recursive: true })
    assert.equal(checkSafeModeBlocked([cleanRoot]), null, 'clean 根仍然放行（不误伤正常 restore/reinstall）')
  })
})

test('文案逐字：actions 的 runDshReinstall 三条 SAFE MODE 拒绝文案不许变（且一条命令都不执行）', async () => {
  await withTmp(async (tmp) => {
    let execCalls = 0
    const exec = async (): Promise<string> => {
      execCalls += 1
      throw new Error('SAFE MODE 门必须在此之前拒绝：不得执行任何命令')
    }
    const blockedRoot = path.join(tmp, 'blocked-root')
    await seedBlockedRoot(blockedRoot)
    const blocked = await runDshReinstall(rescuePathsFor(tmp, blockedRoot), ['program'], '0.1.0', exec)
    assert.equal(blocked.ok, false)
    assert.equal(blocked.code, 'safe-mode')
    assert.equal(blocked.message, 'SAFE MODE 已激活（存在未结案的配置 transaction）：先处理恢复事项再重装。')
    assert.equal(blocked.executed, undefined, '拒绝时不得有任何已执行步骤')

    const unknownRoot = path.join(tmp, 'unknown-root')
    await seedUnknownMarkerDir(unknownRoot)
    const unknown = await runDshReinstall(rescuePathsFor(tmp, unknownRoot), ['program'], '0.1.0', exec)
    assert.equal(unknown.ok, false)
    assert.equal(unknown.code, 'safe-mode')
    assert.equal(unknown.message, 'SAFE MODE 标记无法判定（按最保守口径处理）：先人工核对标记文件。')

    // 空根的文案是**单语**版（与 index 的双语版不同句式），改前没有任何断言钉住它；
    // 本轮把分支条件从 `controlRoots.length === 0` 换成 `safe.state === 'no-roots'`，必须逐字钉住。
    const noRoots = await runDshReinstall({ ...rescuePathsFor(tmp, unknownRoot), controlRoots: [] }, ['program'], '0.1.0', exec)
    assert.equal(noRoots.ok, false)
    assert.equal(noRoots.code, 'safe-mode')
    assert.equal(noRoots.message, '无法确定插件数据目录（控制面根），出于安全考虑拒绝执行。')
    assert.equal(noRoots.executed, undefined, '空根拒绝时同样不得有任何已执行步骤')

    assert.equal(execCalls, 0, '三条拒绝路径合计一条命令都不许执行')
  })
})

test('文案逐字：write-gates 的 checkWriteGates SAFE MODE 拒因不许变', async () => {
  await withTmp(async (tmp) => {
    const blockedRoot = path.join(tmp, 'blocked-root')
    await seedBlockedRoot(blockedRoot)
    const blocked = await checkWriteGates([blockedRoot])
    assert.equal(blocked.ok, false)
    if (blocked.ok) return
    assert.equal(blocked.code, 'safe-mode')
    assert.equal(
      blocked.reason,
      'SAFE MODE 已激活（存在未结案的配置 transaction）：先处理恢复事项再改磁盘。标记：' + safeModeMarkerPath(blockedRoot),
    )

    const unknownRoot = path.join(tmp, 'unknown-root')
    await seedUnknownMarkerDir(unknownRoot)
    const unknown = await checkWriteGates([unknownRoot])
    assert.equal(unknown.ok, false)
    if (unknown.ok) return
    assert.equal(unknown.code, 'safe-mode')
    assert.equal(
      unknown.reason,
      'SAFE MODE 标记无法判定（按最保守口径处理）：先人工核对标记文件。路径：' + safeModeMarkerPath(unknownRoot),
    )
  })
})
