/**
 * `FileSystemFacade` 的宿主实现（home 根围栏 + node:fs）。
 *
 * 为什么单独成模块：本类是 index.ts 里唯一「零 `@deepseek-ai/*`、零 `ctx`、单类自包含」的
 * 宿主门面 —— 它只做三件事：把相对路径钉在 home 里、把 node 的错误语义翻成端口语义、
 * 把大文件的元数据读取（stat / mtime）从 readFile 里省出来。搬出 `src/index.ts` 是为了
 * 体量棘轮（宿主入口只留装配）；方法体与注释**一字未改**，行为因此不变。
 *
 * 对外面：`src/index.ts` 仍 `export { DshFileSystemFacade } from './adapters/host/fs-facade.ts'`，
 * 既有调用方（含 tests/host 的 6 个用例文件）的 import 路径不变 —— 拆分不改契约。
 *
 * 边界：只依赖 node 内置 + core/types + utils（无 DSH 运行时、无 client/ui）；
 * `exists()` 的「读不到按存在处理」口径见方法内注释（t85 / t23）。
 */
import fs from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import { zhMsg, type MsgFunc } from '../../core/messages.ts'
import type { FileSystemFacade } from '../../core/types.ts'
import { atomicCopyFile, writeHostFile } from '../../utils/atomic-write.ts'
import { isENOENT } from '../../utils/guards.ts'
import { isSameOrChild } from '../../utils/paths.ts'
import { listRecursiveFollowingLinks, type RecursiveListing } from '../../utils/recursive-walk.ts'
import { removeTree } from '../../utils/remove-tree.ts'

export class DshFileSystemFacade implements FileSystemFacade {
  private readonly homeDir: string
  private readonly msg: MsgFunc

  constructor(homeDir: string, msg: MsgFunc = zhMsg) {
    this.homeDir = homeDir
    this.msg = msg
  }

  private abs(relPath: string): string {
    const target = resolve(isAbsolute(relPath) ? relPath : join(this.homeDir, relPath))
    if (!isSameOrChild(target, this.homeDir)) throw new Error(this.msg('host.fsPathEscape', { path: relPath }))
    return target
  }

  async readFile(relPath: string): Promise<Uint8Array> {
    return fs.readFile(this.abs(relPath))
  }

  async writeFile(relPath: string, data: Uint8Array, options?: { symlink?: 'follow' | 'reject' }): Promise<void> {
    await writeHostFile(this.abs(relPath), relPath, data, options)
  }

  async exists(relPath: string): Promise<boolean> {
    try {
      await fs.access(this.abs(relPath))
      return true
    } catch (err) {
      // t85 / t23 口径：**读不到 ≠ 没有**。只有 ENOENT 才是「按需创建、本来就没有」；
      // EACCES / EPERM / EBUSY / EMFILE / ENOTDIR… 一律**按「存在」处理**（返回 true）。
      //
      // 为什么选「按存在处理」而不是上抛：本方法是 FileSystemFacade 的**布尔端口**，全部消费点
      // 都按「exists() 恒返回布尔、不抛」来写（消费点清单见 t85 交付物），其中多处处于只读/预览
      // 路径（backup / market / sync-ancestor / plugin-files）—— 上抛会把「探测失败」变成这些调用点
      // 未预期的错误面；而 t23 立的规矩正是「判定『不存在』的探测自身失败时按『存在』处理」。
      // 保守方向也是安全方向：true ⇒ 调用方不创建 / 不删除 / 不剔除声明，绝不造成有损副作用。
      // ENOENT 必须仍为 false，否则会破坏「按需创建 / 本来就没有」的既有语义。
      return !isENOENT(err)
    }
  }

  async copy(from: string, to: string): Promise<void> {
    await atomicCopyFile(this.abs(from), this.abs(to))
  }

  /**
   * 递归删除（home 内，缺失目标视为成功）。**不用 fs.rm(recursive)**：目录里有悬空链接时它静默
   * 空转（报告写「已还原」而磁盘原样在）。removeTree 逐条删、只删链接本身、删不净就抛错。
   */
  async remove(relPath: string): Promise<void> {
    await removeTree(this.abs(relPath))
  }

  /** 仅路径列表（既有契约）：委托 listRecursiveDetailed，丢弃诊断。 */
  async listRecursive(dir: string): Promise<string[]> {
    return (await this.listRecursiveDetailed(dir)).paths
  }

  /**
   * 跟随 junction / 符号链接的遍历 + 被跳过链接清单（issue #37）。
   * 实现下沉到 utils/recursive-walk.ts（可用真实临时目录直接单测）。
   */
  async listRecursiveDetailed(dir: string, options?: { readonly followLinks?: boolean; readonly pruneDirs?: readonly string[] }): Promise<RecursiveListing> {
    return listRecursiveFollowingLinks(this.abs(dir), this.homeDir, options)
  }

  /**
   * 文件 mtime（毫秒；不存在 / 读不到 → null）。sessions 的「最新 N 个」依赖它：
   * 排序用「最新一份会话日志」的时间，而不是目录 mtime（增量写入时不可靠）。
   */
  async mtimeMs(relPath: string): Promise<number | null> {
    // 路径越界等安全错误必须向上抛（与其它方法一致）：被 catch 吞成 null 会让
    // 「越界 = 读不到时间」看起来像正常缺文件，掩盖真实问题（实测由测试钉住）。
    const target = this.abs(relPath)
    try {
      const st = await fs.stat(target)
      return st.mtimeMs
    } catch {
      return null
    }
  }

  async mkdir(dir: string): Promise<void> {
    await fs.mkdir(this.abs(dir), { recursive: true })
  }

  /**
   * 一次 stat 同时取「字节数 + mtime」（只读预览用；不存在 / 读不到 / 非普通文件 → null）。
   *
   * 为什么合并：`/export-preview` 对同一个文件既要体积（`statSize`）又要时间（`mtimeMs`，
   * sessions 的排序兜底）—— 分两次调用就是两次 `fs.stat`（实测会话树 983 个文件，第二趟是净开销）。
   * 与 `mtimeMs`/`statSize` 同一条安全约定：`this.abs()` 的越界错误向上抛。
   */
  async statInfo(relPath: string): Promise<{ size: number; mtimeMs: number } | null> {
    const target = this.abs(relPath)
    try {
      const st = await fs.stat(target)
      return st.isFile() ? { size: st.size, mtimeMs: st.mtimeMs } : null
    } catch {
      return null
    }
  }

  /**
   * 文件字节数（只读预览用；不存在 / 读不到 → null）。
   *
   * 与 mtimeMs 同一条安全约定：`this.abs()` 的越界错误向上抛（被 catch 吞成 null 会让
   * 「越界」看起来像「正常缺文件」）。非普通文件返回 null —— 交给调用方退回 readFile，
   * 由那条路径给出真实错误，而不是返回一个毫无意义的目录 size。
   *
   * 为什么需要它：`/export-preview` 只需要「N 个文件 / X MiB」，实测本机会话树 941 个文件
   * / 528 MB，走 readFile 取长度要 2.27 s、常驻内存 +306 MiB；stat 只取元数据。
   */
  async statSize(relPath: string): Promise<number | null> {
    const target = this.abs(relPath)
    try {
      const st = await fs.stat(target)
      return st.isFile() ? st.size : null
    } catch {
      return null
    }
  }

  /**
   * 绝对路径 realpath（issue #45 会话归位）。
   *
   * 与 DSH 的 realpathNormalize 同语义：只接受**已存在**的目录，解析符号链接 / `..` /
   * 结尾斜杠后返回规范化路径；不存在 / 非目录 / 权限不足 → null（**绝不**回退原字符串，
   * 否则「源机不存在的 cwd」会被误判成与某个工作区同一目录）。
   *
   * 注意：本方法走绝对路径，不受 home 目录边界限制——入参只可能来自会话 header 的 cwd
   * 与工作区记录的 path，都已是绝对路径；越界字符串由 realpath 自身失败兜底。
   */
  async realpathDir(absPath: string): Promise<string | null> {
    try {
      const target = await fs.realpath(resolve(absPath))
      const st = await fs.stat(target)
      return st.isDirectory() ? target : null
    } catch {
      return null
    }
  }

  /**
   * 目录体积上界（只读预览：本地源插件的 `link:` 目录）。
   *
   * 与 realpathDir 同族的「绝对路径」方法：入参只可能是本机插件 spec 推导出的绝对路径
   * （`link:` 常指向 $DSH_HOME 之外的桌面端 resources 目录），因此**不受 home 边界限制**。
   *
   * 约束（宁可低估，不可卡住预览）：
   *  - 不跟随符号链接 / junction：`readdir(withFileTypes)` 对链接目录的 isDirectory() 恒 false，
   *    按「既不是文件也不是目录」跳过，既不会绕圈也不会跑出该目录；
   *  - 跳过 node_modules：`npm pack` 自身也排除它，数进去只会把量级抬高一个数量级；
   *  - `maxEntries` 兜底（默认 20000）：超出即停并返回已累计值；
   *  - 不是目录 / 读不到 → null（调用方对这类目录退回「体积按 0」）。
   */
  async dirSizeBytes(absPath: string, opts: { maxEntries?: number } = {}): Promise<number | null> {
    const maxEntries = opts.maxEntries !== undefined && opts.maxEntries > 0 ? opts.maxEntries : 20000
    const readEntries = async (dir: string): Promise<Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>> => {
      try {
        return await fs.readdir(dir, { withFileTypes: true })
      } catch {
        return []
      }
    }
    try {
      const target = resolve(absPath)
      const st = await fs.stat(target)
      if (!st.isDirectory()) return null
      const stack: string[] = [target]
      let total = 0
      let counted = 0
      while (stack.length > 0) {
        const dir = stack.pop()
        if (dir === undefined) break
        for (const ent of await readEntries(dir)) {
          if (ent.name === 'node_modules') continue
          const full = join(dir, ent.name)
          if (ent.isDirectory()) {
            stack.push(full)
            continue
          }
          if (!ent.isFile()) continue
          if (counted >= maxEntries) return total
          counted += 1
          try {
            const fileStat = await fs.stat(full)
            if (fileStat.isFile()) total += fileStat.size
          } catch {
            // 单个文件读不到就跳过：预览要的是量级，不值得为它失败
          }
        }
      }
      return total
    } catch {
      return null
    }
  }

  /**
   * 建缺失目录（issue #45：导入工作区记录前把缺失的项目目录建出来）。
   *
   * 安全边界（路径来自备份 = 不可信输入）：
   *  - 必须是完全限定的绝对路径（相对路径拒绝 —— 会跟随进程 cwd）；
   *  - 任何 `..` 段一律拒绝（即便 resolve 会折叠，也说明来源可疑）；
   *  - 已存在的层级不动；返回**实际新建**的目录（由外到内）供报告展示；
   *  - 路径上出现同名文件（非目录）→ 抛错，由调用方按非致命警告处理（绝不静默）。
   */
  async ensureDir(absPath: string): Promise<string[]> {
    if (!isAbsolute(absPath)) throw new Error(this.msg('host.fsPathNotAbsolute', { path: absPath }))
    if (absPath.split(/[\\/]+/).includes('..')) throw new Error(this.msg('host.fsPathDotDot', { path: absPath }))
    const target = resolve(absPath)
    const missing: string[] = []
    let probe = target
    for (;;) {
      try {
        const st = await fs.stat(probe)
        if (!st.isDirectory()) throw new Error(this.msg('host.fsPathNotDirectory', { path: probe }))
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        missing.push(probe)
      }
      const parent = dirname(probe)
      if (parent === probe) break
      probe = parent
    }
    if (missing.length === 0) return []
    await fs.mkdir(target, { recursive: true })
    return missing.reverse()
  }
}
