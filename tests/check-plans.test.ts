// [plans] 守卫单测：直接跑 scripts/check-plans.mjs 的真实实现，覆盖命名、历史豁免、
// 新计划必填件、task 勾完后的 walkthrough 要求、状态行、文档面与归档校验。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const mod = (await import(new URL('../scripts/check-plans.mjs', import.meta.url).href)) as {
  checkPlans: (root?: string) => { planDirs: number; archivedDirs: number; errors: string[] }
  evaluatePlanDir: (
    name: string,
    files: string[],
    opts?: {
      taskText?: string
      walkthroughText?: string
      planText?: string
      teamText?: string
      docExists?: (rel: string) => boolean
    },
  ) => string[]
  evaluateArchivedPlanDir: (
    name: string,
    files: string[],
    opts?: { walkthroughText?: string },
  ) => string[]
  evaluateDocSurface: (planText: string, fileExists?: (rel: string) => boolean) => string[]
  parseTaskCounts: (taskText: string) => { done: number; total: number }
  listPlans: (root?: string) => { name: string; status: string; done: number; total: number }[]
}

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))
const SURFACE = '# p\n\n- 文档面：无\n'
const DONE_WALKTHROUGH = '> 状态：done\n'
const TEAM_OK =
  '# 团队分工\n\n| 员工 | worktree | 工作范围 |\n|---|---|---|\n| 甲 | `.worktrees/a`（分支 `feat/a`） | `src/client/` |\n| 乙 | `.worktrees/b` | `tests/` |\n'
const TEAM_TASKS_OK =
  '- [ ] T1 @甲：实现 X｜进度：未开始\n' +
  '  - 接口：Consumes 无；Produces `buildTeamReport()`\n' +
  '  - 阻塞：无\n' +
  '- [/] T2 @乙：补测试｜进度：已写 2 条，待跑\n' +
  '  - 接口：Consumes `buildTeamReport()`；Produces 无\n' +
  '  - 阻塞：T1\n'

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

test('历史计划只校验命名：缺三件套与文档面不报', () => {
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
  assert.deepEqual(
    mod.evaluatePlanDir('2026-12-15-new-work', files, {
      taskText: '- [ ] T1 待做\n- [/] T2 进行中\n',
      planText: SURFACE,
    }),
    [],
  )
})

test('新计划缺文档面行：报错', () => {
  const files = ['implementation_plan.md', 'task.md']
  const errors = mod.evaluatePlanDir('2026-12-15-new-work', files, {
    taskText: '- [ ] T1 待做\n',
    planText: '# 计划\n\n## 2 改动面\n\n- src/x.ts\n',
  })
  assert.equal(errors.length, 1)
  assert.match(errors[0] ?? '', /文档面/)
})

test('文档面点名的 .md 必须存在；写「无」通过', () => {
  assert.deepEqual(mod.evaluateDocSurface('- 文档面：无\n', () => false), [])
  const ok = mod.evaluateDocSurface('- 文档面：`docs/exists.md`、`AGENTS.md`\n', (rel) =>
    ['docs/exists.md', 'AGENTS.md'].includes(rel),
  )
  assert.deepEqual(ok, [])
  const bad = mod.evaluateDocSurface('- 文档面：`docs/missing.md`\n', () => false)
  assert.equal(bad.length, 1)
  assert.match(bad[0] ?? '', /docs\/missing\.md/)
  assert.ok(mod.evaluateDocSurface('# 无文档面\n', () => true).some((e) => e.includes('缺文档面')))
})

test('团队计划：team.md 合法且 task 每条有 @员工与 进度：… 时通过', () => {
  const files = ['implementation_plan.md', 'task.md', 'team.md']
  assert.deepEqual(
    mod.evaluatePlanDir('2026-12-15-team-work', files, {
      taskText: TEAM_TASKS_OK,
      planText: SURFACE,
      teamText: TEAM_OK,
    }),
    [],
  )
})

test('team.md：缺表头、缺成员行、空 worktree 或重复员工都报错', () => {
  const files = ['implementation_plan.md', 'task.md', 'team.md']
  const badTeams = [
    '# 团队\n\n没有表格\n',
    '# 团队\n\n| 员工 | worktree | 工作范围 |\n|---|---|---|\n',
    '# 团队\n\n| 员工 | worktree | 工作范围 |\n|---|---|---|\n| 甲 | `wt` |  |\n',
    '# 团队\n\n| 员工 | worktree | 工作范围 |\n|---|---|---|\n| 甲 | `a` | x |\n| 甲 | `b` | y |\n',
    '# 团队\n\n| 员工 | worktree | 工作范围 |\n|---|---|---|\n| 甲 | wt | x |\n',
  ]
  for (const teamText of badTeams) {
    const errors = mod.evaluatePlanDir('2026-12-15-team-work', files, {
      taskText: TEAM_TASKS_OK,
      planText: SURFACE,
      teamText,
    })
    assert.ok(errors.some((e) => e.includes('team.md')), teamText)
  }
  const bareWorktree = mod.evaluatePlanDir('2026-12-15-team-work', files, {
    taskText: TEAM_TASKS_OK,
    planText: SURFACE,
    teamText: '# 团队\n\n| 员工 | worktree | 工作范围 |\n|---|---|---|\n| 甲 | wt | x |\n',
  })
  assert.ok(bareWorktree.some((e) => e.includes('路径或分支')))
})

test('团队计划 task.md：缺负责人、缺进度、@ 未在 team.md 登记都报错', () => {
  const files = ['implementation_plan.md', 'task.md', 'team.md']
  const run = (taskText: string) =>
    mod.evaluatePlanDir('2026-12-15-team-work', files, {
      taskText,
      planText: SURFACE,
      teamText: TEAM_OK,
    })
  assert.ok(run('- [ ] T1 做 A｜进度：未开始\n').some((e) => e.includes('缺负责员工')))
  assert.ok(run('- [ ] T1 @甲：做 A\n').some((e) => e.includes('缺可追踪进度')))
  assert.ok(run('- [ ] T1 @甲：做 A｜进度：\n').some((e) => e.includes('缺可追踪进度')))
  assert.ok(run('- [ ] T1 @丙：做 A｜进度：未开始\n').some((e) => e.includes('不在 team.md')))
})

test('团队计划 task.md：缺接口或接口缺 Consumes / Produces 都报错', () => {
  const files = ['implementation_plan.md', 'task.md', 'team.md']
  const run = (taskText: string) =>
    mod.evaluatePlanDir('2026-12-15-team-work', files, {
      taskText,
      planText: SURFACE,
      teamText: TEAM_OK,
    })
  assert.ok(
    run('- [ ] T1 @甲：做 A｜进度：未开始\n').some((e) => e.includes('缺接口声明')),
  )
  assert.ok(
    run('- [ ] T1 @甲：做 A｜进度：未开始\n  - 接口：Consumes 上游\n').some((e) =>
      e.includes('Consumes 与 Produces'),
    ),
  )
  assert.ok(
    run('- [ ] T1 @甲：做 A｜进度：未开始\n  - 接口：Produces 下游\n').some((e) =>
      e.includes('Consumes 与 Produces'),
    ),
  )
  assert.deepEqual(
    run('- [ ] T1 @甲：做 A｜进度：未开始\n  - 接口：Consumes 无；Produces 无\n  - 阻塞：无\n'),
    [],
  )
})

test('团队计划 task.md：缺阻塞声明报错，有阻塞：无或任务编号通过', () => {
  const files = ['implementation_plan.md', 'task.md', 'team.md']
  const run = (taskText: string) =>
    mod.evaluatePlanDir('2026-12-15-team-work', files, {
      taskText,
      planText: SURFACE,
      teamText: TEAM_OK,
    })
  const withIface =
    '- [ ] T1 @甲：做 A｜进度：未开始\n  - 接口：Consumes 无；Produces 无\n'
  assert.ok(run(withIface).some((e) => e.includes('缺阻塞声明')))
  assert.deepEqual(run(withIface + '  - 阻塞：无\n'), [])
})

test('新计划 task 全部勾完但缺 walkthrough.md：报错', () => {
  const files = ['implementation_plan.md', 'task.md']
  const errors = mod.evaluatePlanDir('2026-12-15-new-work', files, {
    taskText: '- [x] T1 完成\n',
    planText: SURFACE,
  })
  assert.equal(errors.length, 1)
  assert.match(errors[0] ?? '', /walkthrough\.md/)
})

test('新计划任务全勾且已有 walkthrough.md：通过', () => {
  const files = ['implementation_plan.md', 'task.md', 'walkthrough.md']
  assert.deepEqual(
    mod.evaluatePlanDir('2026-12-15-new-work', files, {
      taskText: '- [x] T1 完成\n',
      planText: SURFACE,
      walkthroughText: DONE_WALKTHROUGH,
    }),
    [],
  )
})

test('新计划 walkthrough 缺状态行或状态非法：报错', () => {
  const files = ['implementation_plan.md', 'task.md', 'walkthrough.md']
  for (const walkthroughText of ['# walkthrough\n', '> 状态：finished\n', '状态：done\n']) {
    const errors = mod.evaluatePlanDir('2026-12-15-new-work', files, {
      taskText: '- [x] T1 完成\n',
      planText: SURFACE,
      walkthroughText,
    })
    assert.ok(errors.some((e) => e.includes('状态行')), walkthroughText)
  }
})

test('新计划 task 全勾但 walkthrough 状态仍为进行中：报错', () => {
  const files = ['implementation_plan.md', 'task.md', 'walkthrough.md']
  const errors = mod.evaluatePlanDir('2026-12-15-new-work', files, {
    taskText: '- [x] T1 完成\n',
    planText: SURFACE,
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
      planText: SURFACE,
      walkthroughText: '> 状态：进行中\n',
    }),
    [],
  )
})

test('归档计划：历史只校验命名，新计划要求三件套齐全与终态', () => {
  assert.deepEqual(mod.evaluateArchivedPlanDir('2026-12-14-old', []), [])
  assert.equal(mod.evaluateArchivedPlanDir('2026-12-15-arch', []).length, 3)
  const kit = ['implementation_plan.md', 'task.md', 'walkthrough.md']
  assert.deepEqual(
    mod.evaluateArchivedPlanDir('2026-12-15-arch', kit, { walkthroughText: DONE_WALKTHROUGH }),
    [],
  )
  const open = mod.evaluateArchivedPlanDir('2026-12-15-arch', kit, {
    walkthroughText: '> 状态：进行中\n',
  })
  assert.equal(open.length, 1)
  assert.match(open[0] ?? '', /不能是「进行中」/)
  const noStatus = mod.evaluateArchivedPlanDir('2026-12-15-arch', kit, {
    walkthroughText: '# w\n',
  })
  assert.ok(noStatus.some((e) => e.includes('状态行')))
  assert.match(mod.evaluateArchivedPlanDir('archive', []).join(''), /目录名/)
})

test('checkPlans：平铺文件、坏目录名、模板缺件、文档面与归档边界都被拦下', () => {
  const files = {
    'docs/plans/2026-12-15-good/implementation_plan.md': SURFACE,
    'docs/plans/2026-12-15-good/task.md': '- [ ] T1\n',
    'docs/plans/2026-12-15-done/implementation_plan.md': SURFACE,
    'docs/plans/2026-12-15-done/task.md': '- [x] T1\n',
    'docs/plans/2026-12-15-done/walkthrough.md': DONE_WALKTHROUGH,
    'docs/plans/2026-12-15-unfinished/implementation_plan.md': SURFACE,
    'docs/plans/2026-12-15-unfinished/task.md': '- [x] T1\n',
    'docs/plans/2026-12-15-baddoc/implementation_plan.md': '# p\n\n- 文档面：`docs/nope.md`\n',
    'docs/plans/2026-12-15-baddoc/task.md': '- [ ] T1\n',
    'docs/plans/2026-12-15-gooddoc/implementation_plan.md': '# p\n\n- 文档面：`docs/existing.md`\n',
    'docs/plans/2026-12-15-gooddoc/task.md': '- [ ] T1\n',
    'docs/existing.md': '# e\n',
    'docs/plans/2026-12-old/implementation_plan.md': '# p\n',
    'docs/plans/2026-12-15-flat.md': '# f\n',
    'docs/plans/_template/implementation_plan.md': '# t\n',
    'docs/plans/archive/README.md': '# archive\n',
    'docs/plans/archive/2026-12-15-arch-done/implementation_plan.md': '# p\n',
    'docs/plans/archive/2026-12-15-arch-done/task.md': '- [x] T1\n',
    'docs/plans/archive/2026-12-15-arch-done/walkthrough.md': DONE_WALKTHROUGH,
    'docs/plans/archive/2026-12-15-arch-open/implementation_plan.md': '# p\n',
    'docs/plans/archive/2026-12-15-arch-open/task.md': '- [x] T1\n',
    'docs/plans/archive/2026-12-15-arch-open/walkthrough.md': '> 状态：进行中\n',
    'docs/plans/archive/stray.txt': '# s\n',
  }
  withFixture(files, (root) => {
    const r = mod.checkPlans(root)
    assert.equal(r.planDirs, 6)
    assert.equal(r.archivedDirs, 2)
    assert.ok(r.errors.some((e) => e.includes('缺少 docs/plans/README.md')))
    assert.ok(r.errors.some((e) => e.includes('2026-12-old')))
    assert.ok(r.errors.some((e) => e.includes('2026-12-15-flat.md')))
    assert.ok(r.errors.some((e) => e.includes('_template/ 缺 task.md')))
    assert.ok(r.errors.some((e) => e.includes('_template/ 缺 walkthrough.md')))
    assert.ok(r.errors.some((e) => e.includes('_template/ 缺 team.md')))
    assert.ok(r.errors.some((e) => e.includes('文档面引用的文档不存在：docs/nope.md')))
    assert.ok(r.errors.some((e) => e.includes('2026-12-15-arch-open')))
    assert.ok(r.errors.some((e) => e.includes('archive/stray.txt')))
    assert.ok(!r.errors.some((e) => e.includes('2026-12-15-good')))
    assert.ok(!r.errors.some((e) => e.includes('2026-12-15-done')))
    assert.ok(!r.errors.some((e) => e.includes('2026-12-15-gooddoc')))
    assert.ok(!r.errors.some((e) => e.includes('archive/2026-12-15-arch-done')))
    assert.ok(r.errors.some((e) => e.includes('2026-12-15-unfinished')))
  })
})

test('checkPlans：团队计划读取 team.md 并校验 task 负责人/进度', () => {
  const files = {
    'docs/plans/README.md': '# plans\n',
    'docs/plans/2026-12-15-team-good/implementation_plan.md': SURFACE,
    'docs/plans/2026-12-15-team-good/task.md': TEAM_TASKS_OK,
    'docs/plans/2026-12-15-team-good/team.md': TEAM_OK,
    'docs/plans/2026-12-15-team-bad/implementation_plan.md': SURFACE,
    'docs/plans/2026-12-15-team-bad/task.md': '- [ ] T1 无负责人无进度\n',
    'docs/plans/2026-12-15-team-bad/team.md': TEAM_OK,
  }
  withFixture(files, (root) => {
    const r = mod.checkPlans(root)
    assert.ok(!r.errors.some((e) => e.includes('team-good')))
    assert.ok(r.errors.some((e) => e.includes('team-bad') && e.includes('缺负责员工')))
    assert.ok(r.errors.some((e) => e.includes('team-bad') && e.includes('缺可追踪进度')))
  })
})

test('真实仓库：docs/plans 通过守卫', () => {
  const r = mod.checkPlans(REPO_ROOT)
  assert.deepEqual(r.errors, [])
  assert.ok(r.planDirs >= 5)
})

test('parseTaskCounts 与 listPlans：任务计数、状态与排序', () => {
  assert.deepEqual(mod.parseTaskCounts('- [x] T1\n- [ ] T2\n- [/] T3\n- [X] T4\n'), { done: 2, total: 4 })
  const files = {
    'docs/plans/2026-12-15-b/implementation_plan.md': '# p\n\n- 文档面：无\n',
    'docs/plans/2026-12-15-b/task.md': '- [x] T1\n- [ ] T2\n',
    'docs/plans/2026-12-15-a/implementation_plan.md': '# p\n\n- 文档面：无\n',
    'docs/plans/2026-12-15-a/task.md': '- [x] T1\n',
    'docs/plans/2026-12-15-a/walkthrough.md': '> 状态：done\n',
    'docs/plans/2026-12-14-old/implementation_plan.md': '# o\n',
    'docs/plans/2026-12-14-old/task.md': '- [x] T1\n',
    'docs/plans/2026-12-14-old/walkthrough.md': '# old\n',
    'docs/plans/_template/implementation_plan.md': '# t\n',
    'docs/plans/archive/2026-12-14-old/implementation_plan.md': '# o\n',
  }
  withFixture(files, (root) => {
    const rows = mod.listPlans(root)
    assert.deepEqual(
      rows.map((r) => `${r.name}|${r.status}|${r.done}/${r.total}`),
      ['2026-12-14-old|未标注|1/1', '2026-12-15-a|done|1/1', '2026-12-15-b|无 walkthrough|1/2'],
    )
  })
})
