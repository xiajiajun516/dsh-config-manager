#!/usr/bin/env node
/**
 * split-css-hunks — 从 HEAD 重建 `config-manager.module.css`，只保留本次要提交的改动。
 *
 * ## 为什么必须这么干（机制原因，不是流程偏好）
 *
 * `git commit <单个文件>` 提交的是**整个文件状态**，不是某几个 hunk。而本仓库的
 * `config-manager.module.css` 是多人共享的工作区：产物库组写时间线类、历史页组写组头类、
 * 同步页写在途的类 —— 它们都落在同一个文件里，且常常过不了守卫（上一轮实测：`scale-04`
 * 报 `z-index: 1`、`scale-05` 报 `margin: 2px 0 8px 20px`）。
 *
 * 所以「我改了三处、直接 add 整文件」= 把别人的半成品一起提交，且没有 authorship 记录。
 * 2026-12-09 的 `a5fc28d7` 就是这么把 12 个别人的文件带进我的提交的。
 *
 * 正确做法（本脚本）：以 **HEAD 版为基线**，逐条应用「我这一轮的改动」，
 * 写出一个只含我改动的工作区版本 → 提交 → 再从备份恢复别人的版本。
 *
 * ## 用法
 *
 *   node scripts/split-css-hunks.mjs --patches .tmp/my-patches.json
 *   node scripts/split-css-hunks.mjs --patches .tmp/my-patches.json --check   # 只验证命中，不写
 *   node scripts/split-css-hunks.mjs --patches .tmp/my-patches.json --restore .tmp/backup.css
 *
 * `--patches` 指向的 JSON：
 *
 *   {
 *     "patches": [
 *       { "name": "人话标签", "from": "HEAD 里的原文", "to": "替换成什么" }
 *     ]
 *   }
 *
 * 每条 patch 在基线里必须**恰好命中一次**：命中 0 次说明 HEAD 已经变了（别人先提交了），
 * 命中多次说明锚点选得太短 —— 两种情况都中止，不猜。
 *
 * ## 与「收编」的关系
 *
 * 别人写进 module.css 的类，是他们提交前的草稿形态。收编流程：
 *   ① 用本脚本以 HEAD 为基线写出「HEAD + 那几个类」的版本 → 提交（message 写明收编自谁）
 *   ② 从备份恢复他们原来的工作区版本（他们的改动仍在工作区，只是已有一份进了 HEAD）
 * 这样他们的工作不丢，HEAD 也不再是断的。
 */
import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TARGET = 'src/client/config-manager.module.css'
const TARGET_ABS = resolve(ROOT, TARGET)

const args = process.argv.slice(2)
const getArg = (flag) => {
  const i = args.indexOf(flag)
  return i === -1 ? undefined : args[i + 1]
}
const PATCH_FILE = getArg('--patches')
const CHECK_ONLY = args.includes('--check')
const RESTORE_FROM = getArg('--restore')

if (PATCH_FILE === undefined) {
  console.error('[split-css] 缺少 --patches <file.json>')
  process.exit(2)
}

/* ---------- 1. 取 HEAD 基线 ---------- */
let base
try {
  base = execSync(`git show HEAD:${TARGET}`, { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
} catch {
  console.error(`[split-css] 取不到 HEAD:${TARGET}（不是 git 仓库，或该文件在 HEAD 里不存在）`)
  process.exit(2)
}
const headLines = base.split('\n').length - 1 + (base.endsWith('\n') ? 0 : 1)

/* ---------- 2. 逐条应用 ---------- */
const spec = JSON.parse(readFileSync(resolve(ROOT, PATCH_FILE), 'utf8'))
const patches = spec.patches
if (!Array.isArray(patches) || patches.length === 0) {
  console.error('[split-css] patches 必须是非空数组')
  process.exit(2)
}

let out = base
const applied = []
for (const p of patches) {
  if (typeof p.name !== 'string' || typeof p.from !== 'string' || typeof p.to !== 'string') {
    console.error(`[split-css] patch 形状不对（要 name/from/to 三个字符串）：${JSON.stringify(p).slice(0, 120)}`)
    process.exit(2)
  }
  const hits = out.split(p.from).length - 1
  if (hits !== 1) {
    console.error(`[split-css] patch「${p.name}」在基线里命中 ${hits} 次（要求恰好 1 次）—— 中止，不猜`)
    if (hits === 0) console.error('  HEAD 可能已经包含这条改动（别人先提交了），先 `git show HEAD:' + TARGET + '` 核对')
    process.exit(1)
  }
  out = out.replace(p.from, p.to)
  applied.push(p.name)
}

const outLines = out.split('\n').length - 1 + (out.endsWith('\n') ? 0 : 1)
console.log(`[split-css] HEAD ${headLines} 行 → 重建 ${outLines} 行（差 ${outLines - headLines >= 0 ? '+' : ''}${outLines - headLines}）`)
console.log(`[split-css] 应用 ${applied.length} 条：${applied.join(' / ')}`)

/* ---------- 3. 写回（或只检查） ---------- */
if (CHECK_ONLY) {
  console.log('[split-css] --check：只验证命中，未写文件')
  process.exit(0)
}

writeFileSync(TARGET_ABS, out)
console.log(`[split-css] 已写入 ${TARGET}`)

/* ---------- 4. 可选：把某份备份还回工作区（提交之后用） ---------- */
if (RESTORE_FROM !== undefined) {
  const backupPath = resolve(ROOT, RESTORE_FROM)
  if (!existsSync(backupPath)) {
    console.error(`[split-css] --restore 目标不存在：${RESTORE_FROM}`)
    process.exit(2)
  }
  writeFileSync(TARGET_ABS, readFileSync(backupPath))
  console.log(`[split-css] 已从 ${RESTORE_FROM} 恢复工作区（别人的改动回到未提交状态，内容未变）`)
}
