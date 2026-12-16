#!/usr/bin/env node
// 计划工作区守卫：docs/plans/ 的目录命名、三件套完备性与模板完整性。
// 规则唯一出处：docs/plans/README.md；挂在 check:docs → check:all。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PLAN_DIR = /^(\d{4}-\d{2}-\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*$/
export const PLAN_KIT = ['implementation_plan.md', 'task.md', 'walkthrough.md']
export const STRICT_SINCE = '2026-12-15'
export const ALLOWED_NON_PLAN = ['README.md', '_template', 'archive']
export const WALKTHROUGH_STATUS = /^>\s*状态：(进行中|done|stalled|abandoned)\s*$/m
export const DOC_SURFACE_LINE = /^[-*]\s*文档面[：:](.*)$/m
export const TEAM_FILE = 'team.md'

/** 解析 walkthrough 的状态行；缺失或非法返回 null。 */
export function parseWalkthroughStatus(text) {
  return WALKTHROUGH_STATUS.exec(text)?.[1] ?? null
}

/** 统计 task.md 的勾选完成数与总数。 */
export function parseTaskCounts(taskText) {
  let done = 0
  let total = 0
  for (const m of String(taskText).matchAll(/^\s*[-*]\s+\[([^\]])\]/gm)) {
    total += 1
    if (/[xX]/.test(m[1])) done += 1
  }
  return { done, total }
}

/** 取文档面行里反引号标注的 .md 路径；缺文档面行返回 null。 */
export function extractDocSurfaceRefs(planText) {
  const line = DOC_SURFACE_LINE.exec(String(planText))
  if (!line) return null
  return [...line[1].matchAll(/`([^`\n]+\.md)`/g)].map((m) => m[1].trim())
}

/** 校验文档面声明：新计划必须有 `- 文档面：…` 行，且行内点名的 .md 必须存在。 */
export function evaluateDocSurface(planText, fileExists = () => true) {
  const refs = extractDocSurfaceRefs(planText)
  if (refs === null) {
    return ['implementation_plan.md 缺文档面声明（写 `- 文档面：…`，没有就写「无」）']
  }
  const errors = []
  for (const ref of refs) {
    if (!fileExists(ref)) errors.push(`文档面引用的文档不存在：${ref}`)
  }
  return errors
}

function tableCells(line) {
  const trimmed = String(line).trim()
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return null
  return trimmed
    .slice(1, -1)
    .split('|')
    .map((c) => c.trim())
}

function cleanMemberCell(cell) {
  return String(cell).replace(/`/g, '').replace(/^\s*@\s*/, '').trim()
}

/** 解析 team.md 的成员表：表头须含 员工 / worktree / 工作范围，成员行每格非空且不重名。 */
export function parseTeamMembers(teamText) {
  const lines = String(teamText).replace(/\r\n/g, '\n').split('\n')
  const errors = []
  let headerIdx = -1
  let colEmployee = -1
  let colWorktree = -1
  let colScope = -1
  for (let i = 0; i < lines.length; i += 1) {
    const cells = tableCells(lines[i])
    if (!cells) continue
    const emp = cells.findIndex((c) => /员工/.test(c))
    const wt = cells.findIndex((c) => /worktree/i.test(c))
    const scope = cells.findIndex((c) => /工作范围/.test(c))
    if (emp !== -1 && wt !== -1 && scope !== -1) {
      headerIdx = i
      colEmployee = emp
      colWorktree = wt
      colScope = scope
      break
    }
  }
  if (headerIdx === -1) {
    return { members: [], errors: ['team.md 缺「员工 / worktree / 工作范围」表头的 Markdown 表格'] }
  }
  const members = []
  const names = new Set()
  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const cells = tableCells(lines[i])
    if (!cells) {
      if (lines[i].trim() === '') continue
      break
    }
    if (cells.every((c) => /^:?-{3,}:?$/.test(c))) continue
    const name = cleanMemberCell(cells[colEmployee] ?? '')
    const worktree = (cells[colWorktree] ?? '').trim()
    const scope = (cells[colScope] ?? '').trim()
    if (!name || !worktree || !scope) {
      errors.push(`team.md 成员行缺员工 / worktree / 工作范围：${lines[i].trim()}`)
      continue
    }
    if (!/[/\\]|branch|分支/i.test(worktree)) {
      errors.push(`team.md worktree 必须写清路径或分支：${lines[i].trim()}`)
    }
    if (names.has(name)) {
      errors.push(`team.md 员工重复：${name}`)
      continue
    }
    names.add(name)
    members.push({ name, worktree, scope })
  }
  if (members.length === 0 && errors.length === 0) {
    errors.push('team.md 缺成员行（至少一名员工）')
  }
  return { members, errors }
}

/** 团队计划（存在 team.md）校验：team 表合法，且 task.md 每条任务写 @员工 与 进度：…。 */
export function evaluateTeamPlan(files, { teamText = '', taskText = '' } = {}) {
  const errors = []
  if (!Array.isArray(files) || !files.includes(TEAM_FILE)) return errors
  const parsed = parseTeamMembers(teamText)
  errors.push(...parsed.errors)
  const names = new Set(parsed.members.map((m) => m.name))
  const lines = String(taskText).replace(/\r\n/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const taskMatch = /^(\s*)[-*]\s+\[([^\]])\]\s*(.*)$/.exec(lines[i])
    if (!taskMatch) continue
    const content = taskMatch[3].trim()
    const block = []
    for (let j = i + 1; j < lines.length; j += 1) {
      if (lines[j].trim() === '') break
      if (/^\s/.test(lines[j])) block.push(lines[j])
      else break
    }
    const mentioned = [
      ...content.matchAll(/@([^\s，,：:；;（()）【】\[\]`]+)/g),
    ].map((m) => m[1])
    if (mentioned.length === 0) {
      errors.push(`task.md 团队任务缺负责员工（写 @员工名）：${content.slice(0, 60)}`)
    } else if (names.size > 0) {
      const unknown = [...new Set(mentioned)].filter((n) => !names.has(n))
      if (unknown.length > 0) {
        errors.push(`task.md 任务负责员工不在 team.md：@${unknown.join('、@')}`)
      }
    }
    if (!/进度[：:]\s*\S/.test(content)) {
      errors.push(`task.md 团队任务缺可追踪进度（写 进度：…）：${content.slice(0, 60)}`)
    }
    const ifaceLine = block.find((line) => /^\s*[-*]?\s*接口[：:]/.test(line))
    if (!ifaceLine) {
      errors.push(
        `task.md 团队任务缺接口声明（缩进写 接口：Consumes …；Produces …）：${content.slice(0, 60)}`,
      )
    } else if (!/Consumes/i.test(ifaceLine) || !/Produces/i.test(ifaceLine)) {
      errors.push(`task.md 团队任务接口须同时写 Consumes 与 Produces：${ifaceLine.trim().slice(0, 80)}`)
    }
    const blockerLine = block.find((line) => /^\s*[-*]?\s*(?:阻塞|Blocked by)[：:]\s*\S/i.test(line))
    if (!blockerLine) {
      errors.push(`task.md 团队任务缺阻塞声明（缩进写 阻塞：无 或 阻塞：T1, T2）：${content.slice(0, 60)}`)
    }
  }
  return errors
}

/**
 * 纯函数：判定一个计划目录。
 * - 目录名必须 <YYYY-MM-DD>-<slug>；
 * - 带 team.md 的团队计划：team 表合法，task.md 每条任务写 @员工（须在 team.md）与 进度：…；
 * - 2026-12-15 起的新计划必须有 implementation_plan.md 与 task.md；
 * - 新计划的 implementation_plan.md 必须有文档面声明且点名的 .md 存在；
 * - task.md 没有未完成项（[ ] / [/]）时必须已有 walkthrough.md；
 * - 新计划写了 walkthrough.md 就必须有合法状态行；task 全部勾完后状态不能仍是「进行中」；
 * - 早于 STRICT_SINCE 的历史计划只校验目录名，不强制补齐。
 */
export function evaluatePlanDir(
  name,
  files,
  {
    taskText = '',
    walkthroughText = '',
    planText = '',
    teamText = '',
    docExists = () => true,
  } = {},
) {
  const errors = []
  const m = PLAN_DIR.exec(name)
  if (!m) {
    errors.push(`目录名必须为 <YYYY-MM-DD>-<slug>（小写短横线）：${name}`)
    return errors
  }
  errors.push(...evaluateTeamPlan(files, { teamText, taskText }))
  if (m[1] < STRICT_SINCE) return errors
  const fileSet = new Set(files)
  for (const required of ['implementation_plan.md', 'task.md']) {
    if (!fileSet.has(required)) {
      errors.push(`新计划缺 ${required}（模板见 docs/plans/_template/）`)
    }
  }
  if (fileSet.has('implementation_plan.md')) {
    errors.push(...evaluateDocSurface(planText, docExists))
  }
  const taskOpen = /^\s*[-*]\s+\[(?: |\/)\]/m.test(taskText)
  const hasWalkthrough = fileSet.has('walkthrough.md')
  if (fileSet.has('task.md') && !taskOpen && !hasWalkthrough) {
    errors.push('task.md 已无未完成项（[ ] / [/]），收尾必须补 walkthrough.md')
  }
  if (hasWalkthrough) {
    const status = parseWalkthroughStatus(walkthroughText)
    if (!status) {
      errors.push('walkthrough.md 缺状态行（首部写 `> 状态：进行中|done|stalled|abandoned`）')
    } else if (!taskOpen && status === '进行中') {
      errors.push('task.md 已无未完成项，walkthrough.md 状态必须改为 done/stalled/abandoned')
    }
  }
  return errors
}

/**
 * 纯函数：判定一个归档计划目录。
 * - 目录名必须 <YYYY-MM-DD>-<slug>；
 * - 2026-12-15 起的新计划归档时必须三件套齐全，且 walkthrough 状态为 done / stalled / abandoned；
 * - 早于 STRICT_SINCE 的历史归档只校验目录名。
 */
export function evaluateArchivedPlanDir(name, files, { walkthroughText = '' } = {}) {
  const errors = []
  const m = PLAN_DIR.exec(name)
  if (!m) return [`归档目录名必须为 <YYYY-MM-DD>-<slug>：${name}`]
  if (m[1] < STRICT_SINCE) return errors
  const fileSet = new Set(files)
  for (const required of PLAN_KIT) {
    if (!fileSet.has(required)) errors.push(`归档计划缺 ${required}`)
  }
  if (fileSet.has('walkthrough.md')) {
    const status = parseWalkthroughStatus(walkthroughText)
    if (!status) {
      errors.push('walkthrough.md 缺状态行（首部写 `> 状态：进行中|done|stalled|abandoned`）')
    } else if (status === '进行中') {
      errors.push('已归档计划的状态不能是「进行中」，必须是 done/stalled/abandoned')
    }
  }
  return errors
}

/** 扫描 docs/plans 目录树；root 为仓库根。 */
export function checkPlans(root = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
  const plansDir = join(root, 'docs/plans')
  const errors = []
  if (!existsSync(plansDir)) return { planDirs: 0, errors: ['缺少 docs/plans/ 目录'] }
  if (!existsSync(join(plansDir, 'README.md'))) errors.push('缺少 docs/plans/README.md')
  let planDirs = 0
  let archivedDirs = 0
  for (const entry of readdirSync(plansDir, { withFileTypes: true })) {
    if (entry.name === 'archive') {
      if (!entry.isDirectory()) {
        errors.push('docs/plans/archive 必须是目录')
        continue
      }
      const archiveDir = join(plansDir, 'archive')
      if (!existsSync(join(archiveDir, 'README.md'))) errors.push('缺少 docs/plans/archive/README.md')
      for (const sub of readdirSync(archiveDir, { withFileTypes: true })) {
        if (sub.name === 'README.md') continue
        if (!sub.isDirectory()) {
          errors.push(`docs/plans/archive/${sub.name}: 归档目录只允许 README.md 与 <YYYY-MM-DD>-<slug>/ 计划目录`)
          continue
        }
        archivedDirs += 1
        const dir = join(archiveDir, sub.name)
        const files = readdirSync(dir)
        const walkthroughText = files.includes('walkthrough.md')
          ? readFileSync(join(dir, 'walkthrough.md'), 'utf8')
          : ''
        for (const e of evaluateArchivedPlanDir(sub.name, files, { walkthroughText })) {
          errors.push(`docs/plans/archive/${sub.name}: ${e}`)
        }
      }
      continue
    }
    if (ALLOWED_NON_PLAN.includes(entry.name)) {
      if (entry.name === '_template') {
        if (!entry.isDirectory()) {
          errors.push('docs/plans/_template 必须是目录')
          continue
        }
        const files = readdirSync(join(plansDir, '_template'))
        for (const required of [...PLAN_KIT, TEAM_FILE]) {
          if (!files.includes(required)) errors.push(`docs/plans/_template/ 缺 ${required}`)
        }
      }
      continue
    }
    if (!entry.isDirectory()) {
      errors.push(`docs/plans/${entry.name}: 根目录只允许 README.md、_template/ 与 <YYYY-MM-DD>-<slug>/ 计划目录`)
      continue
    }
    planDirs += 1
    const dir = join(plansDir, entry.name)
    const files = readdirSync(dir)
    const taskText = files.includes('task.md') ? readFileSync(join(dir, 'task.md'), 'utf8') : ''
    const walkthroughText = files.includes('walkthrough.md')
      ? readFileSync(join(dir, 'walkthrough.md'), 'utf8')
      : ''
    const planText = files.includes('implementation_plan.md')
      ? readFileSync(join(dir, 'implementation_plan.md'), 'utf8')
      : ''
    const teamText = files.includes(TEAM_FILE) ? readFileSync(join(dir, TEAM_FILE), 'utf8') : ''
    for (const e of evaluatePlanDir(entry.name, files, {
      taskText,
      walkthroughText,
      planText,
      teamText,
      docExists: (rel) => existsSync(join(root, rel)),
    })) {
      errors.push(`docs/plans/${entry.name}: ${e}`)
    }
  }
  return { planDirs, archivedDirs, errors }
}

/** 列出活跃计划（不含 archive）的状态与 task 完成数；不写回任何文件。 */
export function listPlans(root = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
  const plansDir = join(root, 'docs/plans')
  if (!existsSync(plansDir)) return []
  const rows = []
  for (const entry of readdirSync(plansDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'archive' || entry.name === '_template') continue
    if (!PLAN_DIR.test(entry.name)) continue
    const dir = join(plansDir, entry.name)
    const files = readdirSync(dir)
    const taskText = files.includes('task.md') ? readFileSync(join(dir, 'task.md'), 'utf8') : ''
    const counts = parseTaskCounts(taskText)
    const strict = entry.name.slice(0, 10) >= STRICT_SINCE
    let status = strict ? '无 walkthrough' : '无记录'
    if (files.includes('walkthrough.md')) {
      status =
        parseWalkthroughStatus(readFileSync(join(dir, 'walkthrough.md'), 'utf8')) ??
        (strict ? '缺状态行' : '未标注')
    }
    rows.push({ name: entry.name, status, done: counts.done, total: counts.total })
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name))
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  if (process.argv.includes('--list')) {
    const rows = listPlans()
    console.log(`活跃计划（${rows.length}）：`)
    for (const r of rows) console.log(`  ${r.name}  ${r.status}  task ${r.done}/${r.total}`)
    process.exit(0)
  }
  const r = checkPlans()
  for (const e of r.errors) console.error('error ' + e)
  console.log(
    `plans: ${r.planDirs} 个计划目录（archive ${r.archivedDirs}）；` +
      (r.errors.length ? `${r.errors.length} error` : 'OK'),
  )
  process.exit(r.errors.length ? 1 : 0)
}
