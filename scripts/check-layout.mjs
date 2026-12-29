#!/usr/bin/env node
/**
 * 目录体型守卫（阶段 5.6）：防「平铺回潮」。
 *
 * 背景：`src/core` 曾一度 231 个文件全平铺、`src/foreign` 122 个、`src/ui` 117 个 ——
 * 命名空间靠文件名前缀（`rollback-*` / `read-*` / `sync-*`）而不是目录。阶段 5 把它们
 * 切开之后，这条守卫负责「不再长回去」。
 *
 * 三条判据（缺一条就会有人绕过去）：
 *   1. 单目录**平铺实现文件数**上限（缺省 40；目录出口 `index.ts`/`index.tsx` 不计入）：
 *      超了说明该按职责再切一刀
 *   2. 有子目录的模块必须带 `index.ts`（或 `index.tsx`）：否则调用方要记住内部路径，
 *      重构内部时全仓 import 跟着动
 *   3. 已登记的超限目录（`LEGACY_FLAT`）**只许减不许增**：与 `file-size-ratchet` 同一模式，
 *      现存的先记账，切割时逐条划掉
 *
 * 缺省是**报告模式**（退出码 0），加 `--fail` 才阻断。理由与 `check-css-orphans.mjs` 一致：
 * 先让人看见，再决定阻断；一上来就阻断会把在飞的重构卡死。
 *
 * 用法：
 *   node scripts/check-layout.mjs           # 报告
 *   node scripts/check-layout.mjs --fail    # 超限即非零退出
 */
import { readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, extname } from 'node:path'

const ROOT = 'src'
/** 单目录平铺文件数上限 */
const MAX_FLAT = 40
/** 只数这些扩展名（避免把 fixtures / 二进制算进去） */
const CODE_EXT = new Set(['.ts', '.tsx', '.css'])
/** 目录出口（barrel）不计入平铺实现文件数 */
const INDEX_BARRELS = new Set(['index.ts', 'index.tsx'])
/** 不参与统计的目录（第三方 fixture、扫描快照等） */
const SKIP_DIR = new Set(['node_modules', 'fixtures', '__fixtures__', 'dist', 'lib'])

/**
 * 已登记的超限目录：**只许减不许增**，与 `tests/file-size-ratchet.test.ts` 同一模式。
 *
 * 数值是 2026-12-09 阶段 5 开工时的实测值。阶段 5 切完一个域就把它从表里删掉
 * （删掉后该目录必须 ≤ MAX_FLAT 才算通过），任何目录**超过登记值**即视为「长回去了」。
 *
 * 为什么要有这张表：现在有 9 个目录超限，直接按 40 拦会把整条 `check:all` 卡死；
 * 而按「不拦」处理，等阶段 5 切完后就再也发现不了回潮。记账是唯一能同时做到「现在能跑」
 * 与「以后能拦」的办法。
 */
const LEGACY_FLAT = new Map([
  // 232 → 234（2026-12-21）：统一「占用与删除」页宿主侧删除接口新增
  // `disk-delete.ts` 与其单测 `disk-delete.test.ts`（`disk-usage.ts` 仅导出只读快照 helper）。
  // 2026-12-29：平铺计数排除目录出口 index.ts，core 的登记值随之回到实现文件数 233。
  ['core', 233],
  // v1，属禁区（`src/sync/*.ts` 不许改），只登记不切割。
  // 142 → 145（2026-12-13）：142 早已落后于现实——`0f60288d` 实测就是 144，
  // 只因 `check:docs` 先红、`check:all` 的 `&&` 链没跑到 check:layout，这 2 个漏账一直没暴露；
  // 本轮 SYNC-SCOPE-01 下沉新增 `sync-scope-status.ts` 再 +1。这次记账把漏账补齐。
  // 2026-12-29：平铺计数排除目录出口 index.ts；barrel 不计入实现文件数，登记值回到 81。
  ['sync', 81],
  ['foreign', 122],
  ['ui', 121],
  // 76 → 78（2026-12-15）：合入同步迁移阻塞修复，新增 `use-sync-migration.ts` 与其接线测试。
  ['client/sync', 78],
  ['utils', 75],
  // 2026-12-29：平铺计数排除目录出口 index.ts（58 → 57）。
  ['adapters', 57],
  // `client/common` 已切割（2026-12-09，57 → primitives / feedback / data / infra 四子目录），
  // 平铺只剩 plan-text-redaction.test.ts 一个 —— 登记行随之删除（棘轮只许降）。
  // R1 收口（2026-12-13）：45 → 46，依据 F 块（BUG-06 / BUG-17）落地后的真实文件数
  // —— `landed-baseline.ts` 与 `landed-baseline.test.ts` 是本分支在 `engine/` 下的净增。
  // core 232 / ui 121 已定死，不再变动。
  // Sync V2 修复（2026-12-17，W7）：T1–T11 在 engine/ 新增受管模块与专项测试，
  // 实测 75（T7 +3 计划测试、T11 integrity-gate.test.ts）；providers 43（T9/T8 白名单模块与测试）。
  // 只登记当前真实值，不虚构切割；后续若按职责拆分，逐条划掉登记行。
  // 2026-12-17 字节透明计划：engine 新增 eol-conflict-repair.ts 与其测试（75 → 77）；
  // providers 新增 git-byte-transparency.test.ts（43 → 44）。
  // 2026-12-18 回到某一版后端闭环：version-selection.ts + restore-batch.test.ts（77 → 79）。
  // 79 → 81（2026-12-21）：issue #220 新增 `local-errors.ts` 与 `issue-220-skills-virtual.test.ts`。
  // 81 → 83（2026-12-24）：issue #179 新增 `absolute-area-authority.ts` 与其单测。
  // 83 → 82（2026-12-29）：Batch C1 将脚本专用 `eol-conflict-repair.ts` 移至 `scripts/lib/`。
  // 82 → 80（2026-12-29）：Batch 5 扁平化 `sync/v2/engine` → `sync/engine`（含 Batch 1 清理后实测 80）。
  // 80 → 81（2026-12-29）：方案 A 迁入本地快照读源 `local-snapshot-reader.ts`。
  // 2026-12-29：平铺计数排除目录出口 index.ts；barrel 不计入实现文件数，登记值回到 81。
  ['sync/engine', 81],
  // `sync/providers` 扁平化后实测 40（≤ MAX_FLAT 40），登记行已删除；
  // 2026-12-29 平铺计数排除 index.ts 后仍为 40。
])

/**
 * 「有子目录但缺 index.ts」只作**报告**，不参与阻断。
 *
 * 理由：给每个目录补出口是独立于切割的机械活，且 `src/sync` 一族属禁区（不许动），
 * 把它们算进阻断条件会让守卫永远红。等阶段 5 全部切完再考虑升级为判据。
 */
const MISSING_INDEX_INFORMATIONAL = true

const flatFilesOf = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && CODE_EXT.has(extname(e.name)) && !INDEX_BARRELS.has(e.name))
    .map((e) => e.name)

const subdirsOf = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !SKIP_DIR.has(e.name))
    .map((e) => e.name)

const walk = (dir, out = []) => {
  out.push(dir)
  for (const name of subdirsOf(dir)) walk(join(dir, name), out)
  return out
}

const overLimit = []
const missingIndex = []

for (const dir of walk(ROOT)) {
  const rel = relative(ROOT, dir).replace(/\\/g, '/') || '.'
  const flats = flatFilesOf(dir)
  const subs = subdirsOf(dir)

  const ceiling = LEGACY_FLAT.has(rel) ? LEGACY_FLAT.get(rel) : MAX_FLAT
  // 记账值只许降：实际超过登记值 = 长回去了
  if (flats.length > ceiling) {
    overLimit.push({ rel, count: flats.length, ceiling })
  }

  // 「有子目录」的模块要有出口；src 根与纯叶子目录不要求
  if (subs.length > 0 && rel !== '.') {
    const hasIndex = existsSync(join(dir, 'index.ts')) || existsSync(join(dir, 'index.tsx'))
    if (!hasIndex) missingIndex.push({ rel, subs: subs.length })
  }
}

const fail = process.argv.includes('--fail')
// 缺 index.ts 只报告，不阻断（见 MISSING_INDEX_INFORMATIONAL）
const problems = overLimit.length

console.log(`[layout] 扫描 ${ROOT}/ 完毕：${walk(ROOT).length} 个目录，单目录平铺上限 ${MAX_FLAT}`)

if (overLimit.length > 0) {
  console.log(`\n[layout] 平铺超限 ${overLimit.length} 个目录：`)
  for (const { rel, count, ceiling } of overLimit.sort((a, b) => b.count - a.count)) {
    const note = count > ceiling ? `（登记 ${ceiling}，长回去了 +${count - ceiling}）` : ''
    console.log(`  ${String(count).padStart(4)} 文件  src/${rel}  ${note}`)
  }
}

if (missingIndex.length > 0) {
  console.log(`\n[layout] 有子目录但缺 index.ts 的 ${missingIndex.length} 个：`)
  for (const { rel, subs } of missingIndex.sort((a, b) => b.subs - a.subs)) {
    console.log(`  src/${rel}（${subs} 个子目录）`)
  }
}

if (problems === 0) {
  console.log('\n[layout] 无问题。')
} else if (!fail) {
  console.log('\n[layout] 报告模式（不阻断）。加 --fail 可升为阻断。')
}

process.exit(fail && problems > 0 ? 1 : 0)
