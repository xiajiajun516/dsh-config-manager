// [plans] 守卫单测：直接跑 scripts/check-plans.mjs 的真实实现，覆盖命名、历史豁免、
// 新计划必填件、task 勾完后的 walkthrough 要求与模板完整性。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const mod = (await import(new URL('../scripts/check-plans.mjs', import.meta.url).href)) as {
  checkPlans: (root?: string) => { planDirs: number; errors: string[] }
  evaluatePlanDir: (
    name: string,
    files: string[],
    opts?: { taskText?: string; walkthroughText?: string },
  ) => string[]
}

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))

function withFixture<T>(files: Record<string, string>, fn: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), 'dcm-check-plans-'))
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = join(root, rel)
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, content, 'utf8')
    }
    return fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('历史计划只校验命名：缺三件套不报', () => {
  assert.deepEqual(mod.evaluatePlanDir('2026-12-14-old-work', []), [])
  assert.deepEqual(mod.evaluatePlanDir('2026-12-07-plugin-data-sync', ['walkthrough.md']), [])
})

test('坏目录名报错：缺少短横线 slug、大写字母或日期格式不对', () => {
  for (const name of ['2026-12-old', '2026-12-15-Demo', 'not-a-plan', '2026-12-15-']) {
    const errors = mod.evaluatePlanDir(name, [])
    assert.equal(errors.length, 1, name)
    assert.match(errors[0] ?? '', /<YYYY-MM-DD>-<slug>/)
  }
})

test('新计划缺 implementation_plan.md 与 task.md 各报一条', () => {
  const errors = mod.evaluatePlanDir('2026-12-15-new-work', [])
  assert.equal(errors.length, 2)
  assert.ok(errors.some((e) => e.includes('implementation_plan.md')))
  assert.ok(errors.some((e) => e.includes('task.md')))
})

test('新计划有 plan+task 且 task 仍有未完成项：允许暂缺 walkthrough', () => {
  const files = ['implementation_plan.md', 'task.md']
  assert.deepEqual(mod.evaluatePlanDir('2026-12-15-new-work', files, { taskText: '- [ ] T1 待做\n- [/] T2 进行中\n' }), [])
})

test('新计划 task 全部勾完但缺 walkthrough.md：报错', () => {
  const files = ['implementation_plan.md', 'task.md']
  const errors = mod.evaluatePlanDir('2026-12-15-new-work', files, { taskText: '- [x] T1 完成\n' })
  assert.equal(errors.length, 1)
  assert.match(errors[0] ?? '', /walkthrough\.md/)
})

test('新计划任务全勾且已有 walkthrough.md：通过', () => {
  const files = ['implementation_plan.md', 'task.md', 'walkthrough.md']
  assert.deepEqual(
    mod.evaluatePlanDir('2026-12-15-new-work', files, {
      taskText: '- [x] T1 完成\n',
      walkthroughText: '> 状态：done\n',
    }),
    [],
  )
})

test('新计划 walkthrough 缺状态行或状态非法：报错', () => {
  const files = ['implementation_plan.md', 'task.md', 'walkthrough.md']
  for (const walkthroughText of ['# walkthrough\n', '> 状态：finished\n', '状态：done\n']) {
    const errors = mod.evaluatePlanDir('2026-12-15-new-work', files, {
      taskText: '- [x] T1 完成\n',
      walkthroughText,
    })
    assert.ok(errors.some((e) => e.includes('状态行')), walkthroughText)
  }
})

test('新计划 task 全勾但 walkthrough 状态仍为进行中：报错', () => {
  const files = ['implementation_plan.md', 'task.md', 'walkthrough.md']
  const errors = mod.evaluatePlanDir('2026-12-15-new-work', files, {
    taskText: '- [x] T1 完成\n',
    walkthroughText: '> 状态：进行中\n',
  })
  assert.equal(errors.length, 1)
  assert.match(errors[0] ?? '', /done\/stalled\/abandoned/)
})

test('新计划 task 仍有未完成项且 walkthrough 状态进行中：通过', () => {
  const files = ['implementation_plan.md', 'task.md', 'walkthrough.md']
  assert.deepEqual(
    mod.evaluatePlanDir('2026-12-15-new-work', files, {
      taskText: '- [ ] T1 待做\n',
      walkthroughText: '> 状态：进行中\n',
    }),
    [],
  )
})

test('checkPlans：平铺文件、坏目录名、模板缺件与缺 README 都被拦下', () => {
  const files = {
    'docs/plans/2026-12-15-good/implementation_plan.md': '# p\n',
    'docs/plans/2026-12-15-good/task.md': '- [ ] T1\n',
    'docs/plans/2026-12-15-done/implementation_plan.md': '# p\n',
    'docs/plans/2026-12-15-done/task.md': '- [x] T1\n',
    'docs/plans/2026-12-15-done/walkthrough.md': '> 状态：done\n',
    'docs/plans/2026-12-15-unfinished/implementation_plan.md': '# p\n',
    'docs/plans/2026-12-15-unfinished/task.md': '- [x] T1\n',
    'docs/plans/2026-12-old/implementation_plan.md': '# p\n',
    'docs/plans/2026-12-15-flat.md': '# f\n',
    'docs/plans/_template/implementation_plan.md': '# t\n',
  }
  withFixture(files, (root) => {
    const r = mod.checkPlans(root)
    assert.equal(r.planDirs, 4)
    assert.ok(r.errors.some((e) => e.includes('缺少 docs/plans/README.md')))
    assert.ok(r.errors.some((e) => e.includes('2026-12-old')))
    assert.ok(r.errors.some((e) => e.includes('2026-12-15-flat.md')))
    assert.ok(r.errors.some((e) => e.includes('_template/ 缺 task.md')))
    assert.ok(r.errors.some((e) => e.includes('_template/ 缺 walkthrough.md')))
    assert.ok(!r.errors.some((e) => e.includes('2026-12-15-good')))
    assert.ok(!r.errors.some((e) => e.includes('2026-12-15-done')))
    assert.ok(r.errors.some((e) => e.includes('2026-12-15-unfinished')))
  })
})

test('真实仓库：docs/plans 通过守卫', () => {
  const r = mod.checkPlans(REPO_ROOT)
  assert.deepEqual(r.errors, [])
  assert.ok(r.planDirs >= 5)
})
