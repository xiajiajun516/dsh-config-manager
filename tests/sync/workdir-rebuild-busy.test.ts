/**
 * SYNC-BUSY-03：`syncWorkDir.rebuild` 撞锁不许当成功。
 *
 * 背景（已核事实）：`inspectWorkDir` 在 SYNC-LOCK-08 B 之后**撞锁不抛**，改回一份带 `busy` 的 facts
 * （`src/sync/workdir/v2-workdir.ts` 的 `busyWorkDirFacts`），并且同一次把 `exists:false / match:false`
 * 一起给出。`syncWorkDir.rebuild` 重建成功后直接 `return await transport.inspectWorkDir()`，
 * 于是「重建完成、但收尾自检撞锁」会得到一个**看起来正常**的 facts：调用方（路由）回 200 `ok:true`，
 * 界面说「重建好了」，而实际上一条 git 命令都没读成。
 *
 * 为什么这个测试不直接调 `rebuild`：
 *   `rebuild` 是 `src/index.ts` 的 `apply()` 闭包里一个箭头函数，没有导出接缝；为了让它可调而在入口
 *   导出新符号，会把「插件入口」变成测试专用 API。本仓对入口文件的既有做法是**读源码判文本**
 *   （`tests/home-load-availability.test.ts:100-104` 就是这么钉 `src/index.ts` 的），因此本文件分两段：
 *   ①**行为**段用真锁复现「撞锁 → 假成功 facts」这个前提（改前改后都成立，它是问题的地基）；
 *   ②**结构**段钉住 `rebuild` 块必须有 busy 判空 + 抛可判别错误（改前红、改后绿）。
 *
 * 为什么选 B（抛错）而不是 A（返回 busy 标记）：唯一调用方 `src/routes/sync.ts` 拿到返回值后只做
 * `writeJson(200, { ok:true, mode, workDir:{facts: rebuilt} })`，客户端 `workdirReset` 也没有 busy 分支 ——
 * A 的标记会被原样吞掉、照样报成功；B 走的是两侧**已经存在**的 catch（路由 → `writeSyncRouteError` 500、
 * 客户端 → 错误 toast），改动更小且真的能拦住「说成成功」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { V2GitWorkDir } from '../../src/sync/workdir/v2-workdir.ts'
import { withWorkdirLock } from '../../src/utils/workdir-lock.ts'

/**
 * 持锁时长必须**超过**自检的等锁上限：`INSPECT_WORKDIR_LOCK_TIMEOUT_MS = 1500`
 * （`src/sync/workdir/v2-workdir.ts`）。留 1 秒余量，避免 CI 抖动把「等锁超时」抖成「锁刚好释放」。
 */
const HOLD_MS = 2_600

/** 等锁真正建成后再去自检，避免「锁还没写出来就被自己抢到」的竞态。 */
const HOLD_READY_TIMEOUT_MS = 2_000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}

async function waitUntil(check: () => boolean, timeoutMs: number): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitUntil timed out: 外部锁没有在预期时间内建起来')
    await sleep(20)
  }
}

/** 从 `src/index.ts` 切出 `syncWorkDir.rebuild` 的委托（属性名到该行行尾）。 */
function rebuildBlockOf(source: string): string {
  const match = /\r?\n[ \t]+rebuild: \(/.exec(source)
  assert.notEqual(match, null, 'src/index.ts 里必须仍然存在 syncWorkDir.rebuild')
  const start = match!.index
  const tail = source.indexOf('rebuildWorkdirChecked(', start)
  assert.notEqual(tail, -1, 'rebuild 必须委托给 rebuildWorkdirChecked（判定已下沉到 sync/workdir/rebuild-guard.ts）')
  const end = source.indexOf('\n', tail)
  assert.notEqual(end, -1, 'rebuild 委托行必须以换行收尾')
  return source.slice(start, end)
}

test('前提（复现问题）：外部持锁时 inspectWorkDir 不抛，回一份「看起来正常」的 facts', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-sync-busy-03-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })

  const transport = new V2GitWorkDir({
    repoUrl: 'https://example.invalid/dshcm-sync-busy-03.git',
    workDir: dir,
    credentials: { getToken: async () => '' },
  })

  let holding = false
  const holderDone = withWorkdirLock(dir, async () => {
    holding = true
    await sleep(HOLD_MS)
  })
  await waitUntil(() => holding, HOLD_READY_TIMEOUT_MS)

  const facts = await transport.inspectWorkDir()
  await holderDone

  assert.notEqual(facts.busy, undefined, '撞锁必须给出 busy（忙是状态，不是异常）')
  assert.equal(facts.exists, false, 'busy 时 exists 恒为 false —— 直接把它当返回值就等于说「没建 / 建好了」')
  assert.equal(facts.match, false, 'busy 时 match 也为 false，同样不可信')
  assert.ok((facts.busy?.waitedMs ?? 0) >= 1_000, `busy.waitedMs 要如实反映等锁时长，实际 ${String(facts.busy?.waitedMs)}`)
  assert.equal(facts.busy?.pid, process.pid, 'holder 就是本次进程')
})

test('结构：判定在 workdir/rebuild-guard，宿主入口只留一行委托', async () => {
  // 判定逻辑的新家（SYNC-BUSY-03 下沉）：busy → 抛可判别错误。
  const guard = await readFile(new URL('../../src/sync/workdir/rebuild-guard.ts', import.meta.url), 'utf8')
  assert.match(guard, /facts\.busy === undefined/, '必须先判 facts.busy：它是「这次自检什么都没读到」的唯一证据')
  assert.match(guard, /kind: 'conflict'/, '分类要与 v1 写路径同口径（busy = 可重试的冲突，不是故障）')
  assert.match(guard, /retryable: true/, '忙是瞬时的：必须可重试')
  assert.match(guard, /code: 'workdir-busy'/, '必须带机器码，供上层识别（客户端 isWorkdirBusyError 认它）')
  assert.match(guard, /t\('sync\.git\.workdirBusy'/, '文案身份必须是既有那条 busy 文案，不许另造一句')

  // 宿主入口只许委托：判定不许抄回来（index.ts 卡在 3782 行棘轮上限，只许降）。
  const source = await readFile(new URL('../../src/index.ts', import.meta.url), 'utf8')
  const block = rebuildBlockOf(source)
  assert.match(block, /rebuildWorkdirChecked\(/, 'index 的 rebuild 必须调用守卫')
  assert.doesNotMatch(block, /facts\.busy/, '判定不许抄回宿主入口')
  assert.doesNotMatch(block, /transport\.inspectWorkDir\(\)/, 'index 不许自己调自检并直接当返回值')
})
