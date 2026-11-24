/**
 * 宿主侧 `AuditFs` 实现：把「体检端口」接到真实文件系统（只读、一层、绝不跟随链接）。
 *
 * 为什么单独一层：`src/core/coverage-audit.ts` 的 `AuditFs` 是**冻结签名**（S2），它要的是
 * 「列一层目录 + 取 size/mtime」两件事，且 `kind` 必须按 `lstat` 判定。宿主能力
 * `host.fs`（`FileSystemFacade`）只有 `readFile` / `listRecursive`（**递归且跟随 junction**）/
 * `statSize?` / `mtimeMs?` —— 没有单层 readdir、没有 lstat、没有 dirent kind。用它实现不出来：
 * 递归列举既没法按层控预算，也会顺着 junction 出 home。
 *
 * 因此这里直接用 `node:fs/promises`（与 `src/core/path-browse.ts` 同一个先例：只读、一层、
 * 枚举后交给上层裁剪），并把 **root 锁死在调用方给的 home**：`rel` 一律拼在 root 下，
 * 解析后越界即抛错（`AuditFs` 的契约是「只报相对路径」，实现侧必须自己保证它出不去）。
 *
 * 语义边界：
 *  - `readdir`：`withFileTypes` 的 Dirent 判 kind。Windows junction 与符号链接在 libuv 里
 *    同属 reparse point（`FILE_ATTRIBUTE_REPARSE_POINT`），`isSymbolicLink()` 为 true ——
 *    一律报 `'symlink'`，引擎据此**不下钻**（计划 RT18-2）；
 *  - `stat`：用 `lstat`，永不跟随。万一有链接漏到这一层（例如 Windows 上某种 reparse point
 *    被报成 dir），拿到的是链接自身的 size/mtime，而不是目标的；
 *  - 抛错**如实上抛**（引擎把目录级的失败记成 `skipped/unreadable`、根失败直接 throw）：
 *    绝不把「读不出来」伪造成空目录 —— 空目录会让缺口看起来「不存在」。
 */
import { lstat, readdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'

import type { AuditFs } from '../core/coverage-audit.ts'

/**
 * 把 home 相对的 `rel` 解析成绝对路径，并断言它没有越出 root。
 *
 * 为什么不用字符串前缀比较：`C:\home` 与 `C:\home2` 的前缀关系会让「越界」漏过去；`relative()`
 * 先归一化再比，Windows 的 `..` / 盘符 / 8.3 别名都由它处理。
 */
function resolveInRoot(root: string, rel: string): string {
  const target = rel === '' ? root : resolve(root, rel)
  const back = relative(root, target)
  if (back === '' || (!back.startsWith('..') && !isAbsolute(back))) return target
  throw new Error('audit path escapes home root: ' + rel)
}

/** 造一个以 `homeDir` 为根的只读 `AuditFs`（每次请求一个，不持有状态）。 */
export function createHostAuditFs(homeDir: string): AuditFs {
  const root = resolve(homeDir)
  return {
    async readdir(rel) {
      const dirents = await readdir(resolveInRoot(root, rel), { withFileTypes: true })
      return dirents.map((dirent) => ({
        name: dirent.name,
        // 顺序不能换：链接优先（junction 在 Windows 上也可能 isDirectory() 为 true 的
        // 某些形态），判错就会让引擎顺着链接走出去。
        kind: dirent.isSymbolicLink() ? 'symlink' as const : dirent.isDirectory() ? 'dir' as const : 'file' as const,
      }))
    },
    async stat(rel) {
      const stats = await lstat(resolveInRoot(root, rel))
      return { sizeBytes: stats.size, mtimeMs: stats.mtimeMs }
    },
  }
}
