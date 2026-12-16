// [branch-name] PR 源分支命名门禁单测：纯函数、豁免与 CLI 行为。
// 规则唯一出处 docs/contributing/pr-workflow.md §2；CI 连线在 tests/ci-workflow-contract.test.ts 断言。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const mod = (await import(new URL('../scripts/check-branch-name.mjs', import.meta.url).href)) as {
  BRANCH_TYPES: readonly string[]
  LEGACY_EXEMPT: readonly string[]
  branchNameError: (name: unknown) => string | null
}

const CLI = fileURLToPath(new URL('../scripts/check-branch-name.mjs', import.meta.url))

function runCli(args: string[], branchEnv?: string): { status: number | null; stdout: string; stderr: string } {
  const env: NodeJS.ProcessEnv = { ...process.env }
  delete env.BRANCH_NAME
  if (branchEnv !== undefined) env.BRANCH_NAME = branchEnv
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr }
}

test('合法的 <type>/<topic> 分支全部放行', () => {
  const valid = [
    // 每个允许的 type 至少一例
    'feat/sync-plugin-data-selection',
    'fix/sync-push-race',
    'chore/branch-name-guard',
    'refactor/sink-index',
    'perf/sync-diff-cache',
    'docs/branch-name-guard',
    'test/ci-contract',
    // 历史真实命名
    'fix/dsh-0.3-compat',
    'fix/issue71-patch-layers',
    'fix/92-user-content-factory',
    // 边界字符
    'feat/a_b.c-1',
    'feat/1-2',
  ]
  for (const name of valid) {
    assert.equal(mod.branchNameError(name), null, `${name} 应通过`)
  }
})

test('不合规分支被拒且报错含规则、示例与文档指针', () => {
  const invalid = [
    '',
    '   ',
    'main',
    'fix',
    'fix/',
    'hotfix/sync',
    'Feat/sync',
    'feat/Foo',
    'feat/foo bar',
    'feat/foo/bar',
    'feat/.hidden',
    'feat/-x',
    'feat/中文',
    'feat/foo@bar',
    'refs/heads/feat/x',
    'dependabot',
    'dependabot/',
  ]
  for (const name of invalid) {
    const err = mod.branchNameError(name)
    assert.ok(err, `${JSON.stringify(name)} 应被拒`)
  }
  const message = mod.branchNameError('hotfix/sync')
  assert.ok(message)
  assert.match(message, /<type>\/<topic>/, '报错要点明期望格式')
  assert.match(message, /feat\/sync-plugin-data-selection/, '报错要给示例')
  assert.match(message, /feat\|fix\|chore\|refactor\|perf\|docs\|test/, '报错要列出允许的 type')
  assert.match(message, /docs\/contributing\/pr-workflow\.md/, '报错要指向规则出处')
})

test('依赖机器人与存量豁免精确放行，不放宽近似名字', () => {
  assert.equal(mod.branchNameError('dependabot/npm_and_yarn/tsdown-0.23.7'), null)
  assert.equal(mod.branchNameError('dependabot/github_actions/actions/setup-node-7.2.0'), null)
  assert.deepEqual([...mod.LEGACY_EXEMPT].sort(), ['dsh-a2569207-17a6', 'fix-sync-v2-conflict'])
  for (const name of mod.LEGACY_EXEMPT) {
    assert.equal(mod.branchNameError(name), null, `${name} 是存量豁免`)
  }
  assert.ok(mod.branchNameError('fix-sync-v2-conflict-2'), '存量豁免只精确匹配，不做前缀放行')
  assert.ok(mod.branchNameError('dsh-anything-else'), 'dsh-* 不是通配豁免')
})

test('CLI：参数与 BRANCH_NAME 环境变量均可，非法与缺省均非零退出', () => {
  const okArg = runCli(['feat/sync-plugin-data-selection'])
  assert.equal(okArg.status, 0)
  assert.match(okArg.stdout, /feat\/sync-plugin-data-selection/)

  const okEnv = runCli([], 'fix/sync-push-race')
  assert.equal(okEnv.status, 0)

  assert.equal(runCli(['feat/from-arg'], 'BAD ENV').status, 0, '参数优先于环境变量')
  const badArg = runCli(['hotfix/sync'], 'feat/valid-env')
  assert.equal(badArg.status, 1, '参数非法时环境变量不能救场')
  assert.match(badArg.stderr, /不合规/)

  const missing = runCli([])
  assert.equal(missing.status, 1, '既无参数也无环境变量时必须失败，不静默通过')
  assert.match(missing.stderr, /分支名/)
})
