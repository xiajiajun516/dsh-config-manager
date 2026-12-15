#!/usr/bin/env node
// 项目级 skill 守卫：.dsh/skills/<name>/SKILL.md 的目录名、frontmatter 与正文。
// 规则来源：docs/agents/workflow.md §3；挂在 check:docs → check:all 与 CI 共享阶梯。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SKILL_DIR_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** 解析 skill 的简单 YAML frontmatter（name、单行或 > / | 折叠的 description）与正文。 */
export function parseSkillFrontmatter(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n')
  if (lines[0] !== '---') return { error: '首行必须是 ---（frontmatter 起始）' }
  const end = lines.indexOf('---', 1)
  if (end === -1) return { error: 'frontmatter 未闭合（缺结束 ---）' }
  const fm = lines.slice(1, end)
  let name = ''
  let description = ''
  for (let i = 0; i < fm.length; i += 1) {
    const nm = /^name:\s*(.*)$/.exec(fm[i])
    if (nm) {
      name = nm[1].trim().replace(/^['"]|['"]$/g, '')
      continue
    }
    const dm = /^description:\s*(.*)$/.exec(fm[i])
    if (dm) {
      const first = dm[1].trim()
      if (/^[>|][-+]?$/.test(first)) {
        const parts = []
        for (let j = i + 1; j < fm.length && /^\s+\S/.test(fm[j]); j += 1) parts.push(fm[j].trim())
        description = parts.join(' ').trim()
      } else {
        description = first.replace(/^['"]|['"]$/g, '').trim()
      }
    }
  }
  const body = lines.slice(end + 1).join('\n').trim()
  return { name, description, body }
}

/** 纯函数：判定一个 skill（name 必须等于所在目录名，kebab-case）。 */
export function evaluateSkill(name, text) {
  const errors = []
  if (!SKILL_DIR_NAME.test(name)) errors.push(`目录名必须小写短横线（kebab-case）：${name}`)
  const parsed = parseSkillFrontmatter(text)
  if (parsed.error) {
    errors.push(parsed.error)
    return errors
  }
  if (parsed.name !== name) {
    errors.push(`frontmatter name 必须等于目录名：name=${JSON.stringify(parsed.name)}，目录=${name}`)
  }
  if (!parsed.description) errors.push('frontmatter 缺 description（写做什么 + 什么时候用）')
  if (!parsed.body) errors.push('正文为空（需要可执行步骤）')
  return errors
}

/** 扫描 .dsh/skills 下所有项目 skill；root 为仓库根。 */
export function checkSkills(root = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
  const skillsDir = join(root, '.dsh/skills')
  const errors = []
  if (!existsSync(skillsDir)) return { skills: 0, errors: ['缺少 .dsh/skills 目录'] }
  const indexFile = join(root, 'docs/agents/workflow.md')
  const indexText = existsSync(indexFile) ? readFileSync(indexFile, 'utf8') : null
  if (indexText === null) errors.push('缺少 docs/agents/workflow.md（项目 skill 索引）')
  let skills = 0
  for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    if (!entry.isDirectory()) {
      errors.push(`.dsh/skills/${entry.name}: 根目录只允许 skill 目录（.dsh/skills/<name>/SKILL.md）`)
      continue
    }
    skills += 1
    if (!SKILL_DIR_NAME.test(entry.name)) {
      errors.push(`.dsh/skills/${entry.name}: 目录名必须小写短横线（kebab-case）`)
      continue
    }
    const skillFile = join(skillsDir, entry.name, 'SKILL.md')
    if (!existsSync(skillFile)) {
      errors.push(`.dsh/skills/${entry.name}: 缺 SKILL.md`)
      continue
    }
    if (indexText !== null && !indexText.includes(`.dsh/skills/${entry.name}/SKILL.md`)) {
      errors.push(
        `.dsh/skills/${entry.name}: 未在 docs/agents/workflow.md §4 登记（写 \`.dsh/skills/${entry.name}/SKILL.md\`）`,
      )
    }
    for (const e of evaluateSkill(entry.name, readFileSync(skillFile, 'utf8'))) {
      errors.push(`.dsh/skills/${entry.name}: ${e}`)
    }
  }
  return { skills, errors }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  const r = checkSkills()
  for (const e of r.errors) console.error('error ' + e)
  console.log(`skills: ${r.skills} 个项目 skill；` + (r.errors.length ? `${r.errors.length} error` : 'OK'))
  process.exit(r.errors.length ? 1 : 0)
}
