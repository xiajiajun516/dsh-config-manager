#!/usr/bin/env node
// 计划工作区守卫：docs/plans/ 的目录命名、三件套完备性与模板完整性。
// 规则唯一出处：docs/plans/README.md；挂在 check:docs → check:all。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PLAN_DIR = /^(\d{4}-\d{2}-\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*$/
export const PLAN_KIT = ['implementation_plan.md', 'task.md', 'walkthrough.md']
export const STRICT_SINCE = '2026-12-15'
export const ALLOWED_NON_PLAN = ['README.md', '_template']

/**
 * 纯函数：判定一个计划目录。
 * - 目录名必须 <YYYY-MM-DD>-<slug>；
 * - 2026-12-15 起的新计划必须有 implementation_plan.md 与 task.md；
 * - task.md 没有未完成项（[ ] / [/]）时必须已有 walkthrough.md；
 * - 早于 STRICT_SINCE 的历史计划只校验目录名，不强制补齐。
 */
export function evaluatePlanDir(name, files, { taskText = '' } = {}) {
  const errors = []
  const m = PLAN_DIR.exec(name)
  if (!m) {
    errors.push(`目录名必须为 <YYYY-MM-DD>-<slug>（小写短横线）：${name}`)
    return errors
  }
  if (m[1] < STRICT_SINCE) return errors
  const fileSet = new Set(files)
  for (const required of ['implementation_plan.md', 'task.md']) {
    if (!fileSet.has(required)) {
      errors.push(`新计划缺 ${required}（模板见 docs/plans/_template/）`)
    }
  }
  const taskOpen = /^\s*[-*]\s+\[(?: |\/)\]/m.test(taskText)
  if (fileSet.has('task.md') && !taskOpen && !fileSet.has('walkthrough.md')) {
    errors.push('task.md 已无未完成项（[ ] / [/]），收尾必须补 walkthrough.md')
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
  for (const entry of readdirSync(plansDir, { withFileTypes: true })) {
    if (ALLOWED_NON_PLAN.includes(entry.name)) {
      if (entry.name === '_template') {
        if (!entry.isDirectory()) {
          errors.push('docs/plans/_template 必须是目录')
          continue
        }
        const files = readdirSync(join(plansDir, '_template'))
        for (const required of PLAN_KIT) {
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
    for (const e of evaluatePlanDir(entry.name, files, { taskText })) {
      errors.push(`docs/plans/${entry.name}: ${e}`)
    }
  }
  return { planDirs, errors }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  const r = checkPlans()
  for (const e of r.errors) console.error('error ' + e)
  console.log(`plans: ${r.planDirs} 个计划目录；` + (r.errors.length ? `${r.errors.length} error` : 'OK'))
  process.exit(r.errors.length ? 1 : 0)
}
