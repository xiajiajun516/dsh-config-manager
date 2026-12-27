/**
 * T11：`createAutosyncController` 的最终处置 = 删除（不接入）。
 *
 * 理由：v2 的生产调度唯一入口是宿主 `AutoSyncScheduler` → `makeHostV2AutosyncRunner`
 * （`index.ts` 注入 `createSyncV2RunHost` 的 `autoRoundHost`）；持久化节流/退避/开关都在
 * 既有调度器里。`coordinator/autosync.ts` 从未被任何生产代码引用，单独接入会造出第二套
 * 内存态调度真相。这里用源码级断言守住「引用清零、不留零调用假安全面」。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = resolve(fileURLToPath(import.meta.url), '..')
const REPO_ROOT = resolve(HERE, '../../../..')

async function listSourceFiles(dir: string, out: string[] = []): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      await listSourceFiles(full, out)
    } else if (entry.isFile() && /\.(?:ts|tsx|mts|cts)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

test('T11 删除处置：autosync.ts 及其专属测试已删除，createAutosyncController 引用/导出清零', async () => {
  assert.equal(
    existsSync(join(REPO_ROOT, 'src/sync/v2/coordinator/autosync.ts')),
    false,
    'coordinator/autosync.ts 已删除，不得留下零调用模块',
  )
  assert.equal(
    existsSync(join(REPO_ROOT, 'src/sync/v2/coordinator/autosync.test.ts')),
    false,
    'autosync.test.ts 必须随实现一起删除',
  )

  const files = await listSourceFiles(join(REPO_ROOT, 'src'))
  const needle = 'createAutosyncController'
  const hits: string[] = []
  const BATCH = 64
  for (let i = 0; i < files.length; i += BATCH) {
    const chunk = files.slice(i, i + BATCH)
    const texts = await Promise.all(chunk.map((file) => readFile(file, 'utf8')))
    for (let j = 0; j < chunk.length; j += 1) {
      const file = chunk[j]!
      if (file.endsWith('autosync-controller-wiring.test.ts')) continue
      if (texts[j]!.includes(needle)) hits.push(file.slice(REPO_ROOT.length + 1))
    }
  }
  assert.deepEqual(hits, [], `删除后不得再有任何引用/导出：${hits.join(', ')}`)
})

test('T11 保留路径：v2 自动同步仍只有 makeHostV2AutosyncRunner 这一条生产接线', async () => {
  const hostSource = `${await readFile(join(REPO_ROOT, 'src/index.ts'), 'utf8')}\n${await readFile(join(REPO_ROOT, 'src/host/autosync-wiring.ts'), 'utf8')}`
  assert.match(hostSource, /makeHostV2AutosyncRunner\(/, '生产 host 必须继续经 makeHostV2AutosyncRunner 接线自动轮')
  assert.match(hostSource, /createSyncV2RunHost\(/, '生产 host 必须继续经 createSyncV2RunHost 装配唯一运行时入口')

  const assembleSource = await readFile(join(REPO_ROOT, 'src/sync/v2/engine/assemble.ts'), 'utf8')
  assert.match(
    assembleSource,
    /export \{ makeHostV2AutosyncRunner \} from '\.\.\/coordinator\/host-autosync\.ts';?/,
    'assemble.ts 继续只转出生产自动同步桥',
  )

  const hostAutosyncSource = await readFile(
    join(REPO_ROOT, 'src/sync/v2/coordinator/host-autosync.ts'),
    'utf8',
  )
  assert.match(hostAutosyncSource, /export function makeHostV2AutosyncRunner\(/, '唯一生产自动轮执行器必须仍在 host-autosync')
})
