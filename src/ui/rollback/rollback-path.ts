/**
 * rollback-point 展示模型的**路径格式化**（框架无关纯函数，**零 import**，node 可测）。
 *
 * 从 `src/ui/rollback/rollback-view.ts` 下沉（2026-12-08，file-size-ratchet 上限 1558）：这里只做字符串
 * 切分，不认识任何线协议类型，也不产出用户可见文案，因此可以独立成模块而不带回依赖。
 *
 * 两条口径（两个函数必须同一口径，测试里逐字对照）：
 *  · 尾分隔符一律剥掉（`src/a/` ⇒ 基名 `a`）；
 *  · 只在**最后一个**分隔符处切（Windows 盘符 `C:\\a\\b` ⇒ 目录 `C:\\a\\`），且 `\` 与 `/` 同等对待。
 */

/**
 * 文件行的**主标签** = 文件名（Cursor「Confirm Undo」式：一眼看是哪几个文件，而不是一屏绝对路径）。
 * 完整路径由组件放进 `title`（悬停可见），**信息一个都不丢**。
 */
export function rollbackPreviewFileLabel(filePath: string): string {
  const trimmed = filePath.replace(/[\\/]+$/, '')
  const at = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return at < 0 ? trimmed : trimmed.slice(at + 1)
}

/**
 * 文件行的**目录前缀**（弱化色那一段）+ 基名。
 *
 * 为什么必须有它（2026-10-12 用户截图实测）：只显示基名时 `.git/index` / `.git/HEAD` /
 * `.git/COMMIT_EDITMSG` 在屏幕上就是三个孤零零的英文单词，用户第一眼读不出「这是什么、在哪」；
 * 而完整路径又太长会把 ±行数推走。折中 = **目录弱化 + 基名主色 + 完整路径仍在 title**（信息不丢）。
 *
 * 语义（两边界都是刻意的）：
 *  · 路径里没有分隔符（`AGENTS.md` 也在根目录）⇒ `dir === ''` —— 调用方**不画**那一段，
 *    不会出现一颗孤零零的 `/`；
 *  · 尾分隔符一律剥掉（`src/a/` ⇒ dir `src`、base `a`），与 rollbackPreviewFileLabel 同一口径；
 *  · 只在**最后一个**分隔符处切（Windows 盘符 `C:\\a\\b` ⇒ dir `C:\\a`）。
 */
export interface RollbackPathParts {
  /** 目录（含尾随分隔符）；根目录文件是空串 */
  dir: string
  /** 基名 */
  base: string
}

export function splitRollbackPath(filePath: string): RollbackPathParts {
  const trimmed = filePath.replace(/[\\/]+$/, '')
  const at = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (at < 0) return { dir: '', base: trimmed }
  return { dir: trimmed.slice(0, at + 1), base: trimmed.slice(at + 1) }
}
