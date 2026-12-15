// [skills] 守卫单测：直接跑 scripts/check-skills.mjs 的真实实现，覆盖 frontmatter、
// 目录名与 name 一致性、description/正文非空与仓库扫描。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const mod = (await import(new URL('../scripts/check-skills.mjs', import.meta.url).href)) as {
  checkSkills: (root?: string) => { skills: number; errors: string[] }
  evaluateSkill: (name: string, text: string) => string[]
  parseSkillFrontmatter: (text: string) => { name?: string; description?: string; body?: string; error?: string }
}

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))

function withFixture<T>(files: Record<string, string>, fn: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), 'dcm-check-skills-'))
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

test('合规 skill：单行与折叠 description 都通过', () => {
  const single = '---\nname: good-skill\ndescription: 当用户要测试 skill 时使用。\n---\n\n# Good\n\n## 步骤\n\n1. 做点事。\n'
  assert.deepEqual(mod.evaluateSkill('good-skill', single), [])
  const folded = '---\nname: good-skill\ndescription: >\n  第一行描述\n  第二行描述\n---\n\n# Good\n'
  const parsed = mod.parseSkillFrontmatter(folded)
  assert.equal(parsed.description, '第一行描述 第二行描述')
  assert.deepEqual(mod.evaluateSkill('good-skill', folded), [])
})

test('name 与目录名不一致、缺 description、缺正文、frontmatter 未闭合都报错', () => {
  const mismatch = mod.evaluateSkill('good-skill', '---\nname: other\ndescription: 触发。\n---\n\n# Good\n')
  assert.ok(mismatch.some((e) => e.includes('name 必须等于目录名')))
  const noDesc = mod.evaluateSkill('good-skill', '---\nname: good-skill\n---\n\n# Good\n')
  assert.ok(noDesc.some((e) => e.includes('缺 description')))
  const noBody = mod.evaluateSkill('good-skill', '---\nname: good-skill\ndescription: 触发。\n---\n')
  assert.ok(noBody.some((e) => e.includes('正文为空')))
  const unclosed = mod.evaluateSkill('good-skill', '---\nname: good-skill\ndescription: 触发。\n')
  assert.ok(unclosed.some((e) => e.includes('未闭合')))
})

test('目录名必须是 kebab-case', () => {
  const errors = mod.evaluateSkill('Bad_Name', '---\nname: Bad_Name\ndescription: 触发。\n---\n\n# B\n')
  assert.ok(errors.some((e) => e.includes('kebab-case')))
})

test('checkSkills：缺 SKILL.md、根目录杂文件、坏目录名被拦，合规 skill 不受影响', () => {
  const valid = '---\nname: good\ndescription: 触发。\n---\n\n# Good\n'
  const files = {
    '.dsh/skills/good/SKILL.md': valid,
    '.dsh/skills/unlisted/SKILL.md': '---\nname: unlisted\ndescription: 触发。\n---\n\n# U\n',
    '.dsh/skills/noskill/README.md': '# no skill\n',
    '.dsh/skills/BadName/SKILL.md': '---\nname: BadName\ndescription: 触发。\n---\n\n# B\n',
    '.dsh/skills/stray.txt': 'x\n',
    'docs/agents/workflow.md': '# workflow\n\n| `good`（`.dsh/skills/good/SKILL.md`） | x |\n',
  }
  withFixture(files, (root) => {
    const r = mod.checkSkills(root)
    assert.equal(r.skills, 4)
    assert.ok(r.errors.some((e) => e.includes('noskill') && e.includes('缺 SKILL.md')))
    assert.ok(r.errors.some((e) => e.includes('BadName') && e.includes('kebab-case')))
    assert.ok(r.errors.some((e) => e.includes('stray.txt')))
    assert.ok(r.errors.some((e) => e.includes('unlisted') && e.includes('未在 docs/agents/workflow.md §4 登记')))
    assert.ok(!r.errors.some((e) => e.includes('/good')))
  })
})

test('checkSkills：缺 workflow.md 索引文件时报错', () => {
  const files = {
    '.dsh/skills/good/SKILL.md': '---\nname: good\ndescription: 触发。\n---\n\n# Good\n',
  }
  withFixture(files, (root) => {
    const r = mod.checkSkills(root)
    assert.ok(r.errors.some((e) => e.includes('缺少 docs/agents/workflow.md')))
  })
})

test('真实仓库：.dsh/skills 全部通过守卫', () => {
  const r = mod.checkSkills(REPO_ROOT)
  assert.deepEqual(r.errors, [])
  assert.ok(r.skills >= 3)
})
