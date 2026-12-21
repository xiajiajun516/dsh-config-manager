/**
 * defaultGitExec 超时杀进程树的确定性分支测试（不依赖本机 taskkill/PowerShell 行为）。
 *
 * 通过 createDefaultGitExec 注入假 spawn / 假子进程 / 假进程组 kill / 短计时，
 * 覆盖 win32 与 POSIX 分支、taskkill 挂起/失败→PowerShell 兜底、双失败→直接子进程兜底、
 * helper 超时终止、杀树期间 child close 等待、settle 清理管道与句柄、正常路径不启 helper。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { spawn } from 'node:child_process'

import { DEFAULT_GIT_EXEC_TIMINGS, createDefaultGitExec } from './git-transport.ts'

class FakeStream extends EventEmitter {
  destroyed = false
  destroy(): void {
    this.destroyed = true
  }
}

class FakeChild extends EventEmitter {
  readonly pid: number
  readonly stdout: FakeStream | null
  readonly stderr: FakeStream | null
  readonly killCalls: Array<NodeJS.Signals | number | undefined> = []
  unrefCalls = 0

  constructor(pid: number, withPipes: boolean) {
    super()
    this.pid = pid
    this.stdout = withPipes ? new FakeStream() : null
    this.stderr = withPipes ? new FakeStream() : null
  }

  kill(signal?: NodeJS.Signals | number): boolean {
    this.killCalls.push(signal)
    return true
  }

  unref(): void {
    this.unrefCalls += 1
  }

  emitClose(code: number | null): void {
    this.emit('close', code)
  }

  emitExit(code: number | null): void {
    this.emit('exit', code)
  }

  emitError(error: Error): void {
    this.emit('error', error)
  }

  emitData(sink: 'out' | 'err', text: string): void {
    const stream = sink === 'out' ? this.stdout : this.stderr
    stream?.emit('data', Buffer.from(text, 'utf8'))
  }
}

interface SpawnRecord {
  readonly command: string
  readonly args: readonly string[]
  readonly options: Record<string, unknown>
  readonly child: FakeChild
}

interface Harness {
  readonly records: SpawnRecord[]
  readonly spawnFake: typeof spawn
  mainChild(): FakeChild
  helpers(command?: string): SpawnRecord[]
}

function makeHarness(platform: NodeJS.Platform, opts: { throwFor?: readonly string[] } = {}): Harness {
  const records: SpawnRecord[] = []
  let nextPid = 5000
  const throwFor = new Set(opts.throwFor ?? [])
  const fake = ((command: string, args: readonly string[], options?: Record<string, unknown>) => {
    if (throwFor.has(command)) throw new Error(`simulated spawn failure: ${command}`)
    const withPipes = Array.isArray(options?.['stdio'])
    const child = new FakeChild(nextPid, withPipes)
    nextPid += 1
    records.push({ command, args: [...args], options: options ?? {}, child })
    return child as unknown as ChildProcess
  }) as unknown as typeof spawn
  return {
    records,
    spawnFake: fake,
    mainChild: () => {
      const main = records.find((r) => Array.isArray(r.options['stdio']))
      assert.ok(main !== undefined, `main child not spawned (platform=${platform})`)
      return main.child
    },
    helpers: (command?: string) => records.filter((r) => !Array.isArray(r.options['stdio']) && (command === undefined || r.command === command)),
  }
}

async function waitFor(predicate: () => boolean, label: string, maxMs = 1500): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > maxMs) throw new Error(`waitFor timeout: ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

test('默认计时：宽限有界（< 4000ms）、taskkill 与兜底各有独立上限且兜底早于宽限到点', () => {
  assert.ok(DEFAULT_GIT_EXEC_TIMINGS.taskkillTimeoutMs > 0)
  assert.ok(DEFAULT_GIT_EXEC_TIMINGS.fallbackTimeoutMs > 0)
  assert.ok(DEFAULT_GIT_EXEC_TIMINGS.killGraceMs > DEFAULT_GIT_EXEC_TIMINGS.fallbackTimeoutMs)
  assert.ok(DEFAULT_GIT_EXEC_TIMINGS.killGraceMs < 4000)
})

test('正常命令：不启动任何 helper，返回原始输出/退出码，settle 释放管道与 child 句柄', { timeout: 5000 }, async () => {
  const h = makeHarness('win32')
  const exec = createDefaultGitExec({ platform: 'win32', spawn: h.spawnFake })
  const pending = exec('git', ['fetch', 'origin'], { timeoutMs: 50 })
  await waitFor(() => h.records.length === 1, 'main spawned')
  const main = h.mainChild()
  assert.equal(h.records[0]?.options['detached'], false, 'win32 主进程不 detached')
  main.emitData('out', 'hello')
  main.emitData('err', 'warn')
  main.emitClose(0)
  const result = await pending
  assert.deepEqual(result, { stdout: 'hello', stderr: 'warn', code: 0 })
  assert.equal(h.helpers().length, 0, '正常完成不得启动 taskkill/PowerShell')
  assert.deepEqual(main.killCalls, [])
  assert.equal(main.stdout?.destroyed, true, 'settle 销毁 stdout 管道')
  assert.equal(main.stderr?.destroyed, true, 'settle 销毁 stderr 管道')
  assert.ok(main.unrefCalls >= 1, 'settle 后 child 不阻塞事件循环')
})

test('POSIX 超时：SIGKILL 整个负 pid 进程组，不启动外部 helper，关闭后按超时错误收尾', { timeout: 5000 }, async () => {
  const h = makeHarness('linux')
  const groupKills: Array<{ pid: number; signal: NodeJS.Signals }> = []
  const exec = createDefaultGitExec({
    platform: 'linux',
    spawn: h.spawnFake,
    killProcessGroup: (pid, signal) => { groupKills.push({ pid, signal }) },
    timings: { killGraceMs: 200, taskkillTimeoutMs: 50, fallbackTimeoutMs: 50 },
  })
  const pending = exec('git', ['fetch'], { timeoutMs: 15 })
  await waitFor(() => h.records.length === 1, 'main spawned')
  const main = h.mainChild()
  assert.equal(h.records[0]?.options['detached'], true, 'POSIX 主进程独立进程组')
  await waitFor(() => groupKills.length === 1, 'group kill')
  assert.deepEqual(groupKills[0], { pid: -main.pid, signal: 'SIGKILL' })
  assert.equal(h.helpers().length, 0, 'POSIX 不启动 taskkill/PowerShell')
  main.emitClose(null)
  const result = await pending
  assert.equal(result.code, 1)
  assert.match(result.stderr, /timed out after 15ms/)
  assert.equal(main.stdout?.destroyed, true)
  assert.ok(main.unrefCalls >= 1)
})

test('POSIX 进程组 kill 抛错：回落直接 child.kill(SIGKILL) 且有界收尾', { timeout: 5000 }, async () => {
  const h = makeHarness('linux')
  const exec = createDefaultGitExec({
    platform: 'linux',
    spawn: h.spawnFake,
    killProcessGroup: () => { throw new Error('ESRCH') },
    timings: { killGraceMs: 120, taskkillTimeoutMs: 30, fallbackTimeoutMs: 30 },
  })
  const pending = exec('git', ['fetch'], { timeoutMs: 10 })
  await waitFor(() => h.records.length === 1, 'main spawned')
  const main = h.mainChild()
  await waitFor(() => main.killCalls.includes('SIGKILL'), 'direct child kill fallback')
  main.emitClose(null)
  const result = await pending
  assert.equal(result.code, 1)
  assert.match(result.stderr, /timed out after 10ms/)
  assert.equal(h.helpers().length, 0)
})

test('win32 超时：并行启动有界 taskkill 与 PowerShell Toolhelp32，taskkill 挂起时由 PowerShell 成功杀树后收尾', { timeout: 5000 }, async () => {
  const h = makeHarness('win32')
  const exec = createDefaultGitExec({
    platform: 'win32',
    spawn: h.spawnFake,
    timings: { taskkillTimeoutMs: 400, fallbackTimeoutMs: 400, killGraceMs: 400 },
  })
  const pending = exec('git', ['fetch', 'origin'], { timeoutMs: 15 })
  await waitFor(() => h.helpers().length === 2, 'both helpers spawned')
  const main = h.mainChild()
  const taskkill = h.helpers('taskkill')[0]
  const shell = h.helpers('powershell.exe')[0]
  assert.ok(taskkill !== undefined, '必须启动 taskkill')
  assert.ok(shell !== undefined, '必须启动 PowerShell 兜底')
  assert.deepEqual(taskkill.args, ['/pid', String(main.pid), '/T', '/F'])
  assert.equal(taskkill.options['windowsHide'], true)
  assert.equal(taskkill.options['stdio'], 'ignore')
  assert.ok(shell.args.includes('-NoProfile'))
  assert.ok(shell.args.includes('-NonInteractive'))
  assert.ok(shell.args.includes('-ExecutionPolicy'))
  assert.ok(shell.args.includes('Bypass'))
  const commandIdx = shell.args.indexOf('-Command')
  assert.ok(commandIdx >= 0)
  const script = shell.args[commandIdx + 1] ?? ''
  assert.match(script, /CreateToolhelp32Snapshot/)
  assert.ok(script.includes(`[uint32]${String(main.pid)}`), '脚本只插入数字 pid')
  assert.equal(script.includes('origin'), false, 'git 参数不得进入 PowerShell 脚本')
  assert.equal(shell.options['windowsHide'], true)
  assert.equal(shell.options['stdio'], 'ignore')

  let settled = false
  void pending.then(() => { settled = true })
  main.emitClose(null)
  await sleep(25)
  assert.equal(settled, false, '杀树序列结束前不得提前 settle（否则会取消仍在杀孙进程的 helper）')
  shell.child.emitExit(0)
  const result = await pending
  assert.equal(result.code, 1)
  assert.match(result.stderr, /timed out after 15ms/)
  await waitFor(() => taskkill.child.killCalls.includes('SIGKILL'), '挂起的 taskkill 被取消')
  assert.equal(taskkill.child.stdout, null)
  assert.ok(taskkill.child.unrefCalls >= 1)
  assert.ok(shell.child.unrefCalls >= 1)
  assert.equal(main.stdout?.destroyed, true)
  assert.ok(main.unrefCalls >= 1)
})

test('win32 taskkill 超时被终止后 PowerShell 兜底成功杀树并 settle', { timeout: 5000 }, async () => {
  const h = makeHarness('win32')
  const exec = createDefaultGitExec({
    platform: 'win32',
    spawn: h.spawnFake,
    timings: { taskkillTimeoutMs: 25, fallbackTimeoutMs: 400, killGraceMs: 400 },
  })
  const pending = exec('git', ['fetch'], { timeoutMs: 10 })
  await waitFor(() => h.helpers().length === 2, 'both helpers spawned')
  const main = h.mainChild()
  const taskkill = h.helpers('taskkill')[0]!
  const shell = h.helpers('powershell.exe')[0]!
  await waitFor(() => taskkill.child.killCalls.includes('SIGKILL'), 'taskkill 超时被终止')
  let settled = false
  void pending.then(() => { settled = true })
  await sleep(20)
  assert.equal(settled, false, 'taskkill 超时后仍等待 PowerShell 兜底结果')
  shell.child.emitExit(0)
  main.emitClose(1)
  const result = await pending
  assert.equal(result.code, 1)
  assert.match(result.stderr, /timed out after 10ms/)
  assert.equal(shell.child.killCalls.includes('SIGKILL'), false, '已成功的 PowerShell 不再被杀')
})

test('win32 taskkill 成功：取消仍在运行的 PowerShell helper，不等待其退出', { timeout: 5000 }, async () => {
  const h = makeHarness('win32')
  const exec = createDefaultGitExec({
    platform: 'win32',
    spawn: h.spawnFake,
    timings: { taskkillTimeoutMs: 400, fallbackTimeoutMs: 400, killGraceMs: 400 },
  })
  const pending = exec('git', ['fetch'], { timeoutMs: 10 })
  await waitFor(() => h.helpers().length === 2, 'both helpers spawned')
  const main = h.mainChild()
  const taskkill = h.helpers('taskkill')[0]!
  const shell = h.helpers('powershell.exe')[0]!
  main.emitClose(0)
  taskkill.child.emitExit(0)
  const result = await pending
  assert.equal(result.code, 1, '超时后即使子进程以 0 退出也按超时错误返回')
  assert.match(result.stderr, /timed out after 10ms/)
  await waitFor(() => shell.child.killCalls.includes('SIGKILL'), 'taskkill 成功后取消 PowerShell helper')
  assert.ok(shell.child.unrefCalls >= 1)
})

test('win32 两个 helper 都失败：直接 child.kill 兜底，宽限到点有界 settle 并释放句柄', { timeout: 5000 }, async () => {
  const h = makeHarness('win32')
  const exec = createDefaultGitExec({
    platform: 'win32',
    spawn: h.spawnFake,
    timings: { taskkillTimeoutMs: 30, fallbackTimeoutMs: 35, killGraceMs: 80 },
  })
  const started = Date.now()
  const pending = exec('git', ['fetch'], { timeoutMs: 10 })
  await waitFor(() => h.helpers().length === 2, 'both helpers spawned')
  const main = h.mainChild()
  const taskkill = h.helpers('taskkill')[0]!
  const shell = h.helpers('powershell.exe')[0]!
  taskkill.child.emitExit(1)
  shell.child.emitError(new Error('spawn powershell failed'))
  await waitFor(() => main.killCalls.includes('SIGKILL'), 'direct child kill fallback')
  const result = await pending
  const elapsed = Date.now() - started
  assert.equal(result.code, 1)
  assert.match(result.stderr, /timed out after 10ms/)
  assert.ok(elapsed < 1000, `宽限到点必须有界收尾（实际 ${String(elapsed)}ms）`)
  assert.equal(main.stdout?.destroyed, true)
  assert.equal(main.stderr?.destroyed, true)
  assert.ok(main.unrefCalls >= 1)
  assert.ok(taskkill.child.unrefCalls >= 1)
  assert.ok(shell.child.unrefCalls >= 1)
})

test('win32 helper spawn 同步抛错：仍直接 child.kill 兜底并宽限收尾', { timeout: 5000 }, async () => {
  const h = makeHarness('win32', { throwFor: ['taskkill', 'powershell.exe'] })
  const exec = createDefaultGitExec({
    platform: 'win32',
    spawn: h.spawnFake,
    timings: { taskkillTimeoutMs: 30, fallbackTimeoutMs: 35, killGraceMs: 70 },
  })
  const pending = exec('git', ['fetch'], { timeoutMs: 10 })
  await waitFor(() => h.records.length === 1, 'main spawned')
  const main = h.mainChild()
  await waitFor(() => main.killCalls.includes('SIGKILL'), 'direct child kill fallback')
  assert.equal(h.helpers().length, 0, 'helper spawn 失败不留下假 helper')
  const result = await pending
  assert.equal(result.code, 1)
  assert.match(result.stderr, /timed out after 10ms/)
  assert.equal(main.stdout?.destroyed, true)
  assert.ok(main.unrefCalls >= 1)
})
