#!/usr/bin/env node
// PR 源分支命名门禁：规则与豁免说明见 docs/contributing/pr-workflow.md §2。
// 用法：node scripts/check-branch-name.mjs <branch>
//   或：BRANCH_NAME=<branch> node scripts/check-branch-name.mjs
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** 允许的分支 type（与 PR 标题 / 提交信息的 type 同风格，不含 scope）。 */
export const BRANCH_TYPES = ['feat', 'fix', 'chore', 'refactor', 'perf', 'docs', 'test']

/**
 * 存量不合规且仍开放的 PR 分支；对应 PR 关闭或合并后请删除条目（临时债）。
 * 2026-12-17：#208/#209 已并入 #217 并关闭，豁免清空。
 */
export const LEGACY_EXEMPT = []

const AUTOMATION_EXEMPT = /^dependabot\/.+$/
const TOPIC = /^[a-z0-9][a-z0-9._-]*$/
const RULE_HINT =
  `<type>/<topic>，type ∈ ${BRANCH_TYPES.join('|')}，` +
  'topic 须以小写字母或数字开头，且只含小写字母、数字、. _ -' +
  '（示例 feat/sync-plugin-data-selection）'

/** 返回不合规原因；合规（含豁免）返回 null。纯函数，无副作用。 */
export function branchNameError(name) {
  if (typeof name !== 'string' || name.trim() === '') {
    return `缺少分支名：PR 源分支名须为 ${RULE_HINT}；命令行请传入分支名，或设置环境变量 BRANCH_NAME`
  }
  if (AUTOMATION_EXEMPT.test(name) || LEGACY_EXEMPT.includes(name)) return null
  const slash = name.indexOf('/')
  const type = slash === -1 ? name : name.slice(0, slash)
  const topic = slash === -1 ? '' : name.slice(slash + 1)
  if (BRANCH_TYPES.includes(type) && TOPIC.test(topic)) return null
  return (
    `分支名 "${name}" 不合规：须为 ${RULE_HINT}。` +
    'dependabot/** 与 LEGACY_EXEMPT 里的存量分支豁免；' +
    '规则见 docs/contributing/pr-workflow.md §2'
  )
}

function main(argv) {
  const name = argv[2] ?? process.env.BRANCH_NAME ?? ''
  const err = branchNameError(name)
  if (err) {
    console.error(`[branch-name] ${err}`)
    process.exitCode = 1
    return
  }
  console.log(`[branch-name] OK: ${name}`)
}

const invokedDirectly =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (invokedDirectly) main(process.argv)
