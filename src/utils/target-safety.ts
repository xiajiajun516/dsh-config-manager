/**
 * 目标侧路径安全判定（从 `src/core/restore.ts` 搬出，Phase 1a，零行为变化）。
 *
 * 为什么单独成模块：判定函数此前与恢复引擎同文件、只能经 `planRestore` / `restore`
 * 间接测。1b 要把它接到导入写点与写入原语上，需要一个**无恢复侧依赖**的共用判定，
 * 否则 `utils/` 之外的写口各自再抄一份围栏（审查 A1 点名的环）。
 *
 * 依赖面刻意收窄：只 `node:fs` / `node:path` / `./paths.ts` 的 `isPathInside`。
 * **不得**引入任何 `../core/*`——那会让 `utils/` 反向依赖 `core/`。
 *
 * 来源与搬运范围（符号名 + 基线提交；**不写行号**——搬出后行号立即指向别处）：
 * `0ae2f80f` 的 `src/core/restore.ts` 中 `realpathOrNull` / `foldPathKey` /
 * `createTargetSafetyChecker` 是三个顶层声明，`projectedParentReal` 在其闭包内，四者逐字搬来。
 * 唯一允许的差异是 `createTargetSafetyChecker` 前的 `export` 前缀。
 * 源文件里描述这段围栏的段落标题、设计 JSDoc（判据三条 / 为什么 home 侧也 realpath /
 * 缓存策略）与 `realpathOrNull` 的行注释一并搬来，**源文件不复留**——描述已搬走代码的
 * 注释留在原地，会把读者引向错误的说明对象，比没有注释更坏。
 * 验收证据（逐字等价 / 注释完整 / 未接入）见 `docs/architecture/p0-remediation-ledger.md`。
 *
 * 行为承诺：不改判据、不改返回值、不收紧 `ENOTDIR`（`Q14` 未裁决）。
 */
import fssync from 'node:fs';
import path from 'node:path';

import { isPathInside } from './paths.ts';

/* ------------------------- 目标侧真实路径围栏（junction / symlink 防写穿，D4） */

/**
 * 目标侧路径安全：纯字符串围栏（`isPathInside`）挡不住两类逃逸 ——
 *  1. `$DSH_HOME` 内某个**目录**本身是链接（Windows junction / POSIX 目录 symlink）：
 *     字符串前缀成立，真实落点却在 home 之外；
 *  2. **目标文件本身是 symlink**：`atomicCopyFile` 缺省 `symlink:'follow'`
 *     （src/utils/atomic-write.ts:305）解析真实路径后改写 home 外的文件，而链接结构不变（肉眼无痕）。
 * 因此计划期对每个「会被写入 / 删除」的目标做一次 realpath 判定；任一目标不安全 ⇒
 * **整笔计划作废**（`planRestore` 抛错；`restore()` 是先规划后执行 ⇒ 零写入），
 * 绝不逐项降级为 skip —— 半套恢复比不恢复更难收拾。
 *
 * 判据三条：
 *  a. 目标存在且 `lstat().isSymbolicLink()` → 拒绝（含指向 home 内的链接：写它等于改写另一份文件）；
 *  b. 从 `dirname(目标)` 向上找第一个**存在**的祖先，`realpathSync.native` 解析；解析失败 → 拒绝；
 *  c. 真实落点必须仍在 `realpath(home)` 之内（`path.relative` 判定，Windows 折大小写比较）。
 *
 * 为什么 home 侧也 realpath：macOS `/var → /private/var`、Windows 8.3 短名 / 目录 junction 下
 * 恢复自己的 home 是**正常**场景 —— 只解析目标侧会把正常恢复误判成越界。
 *
 * 缓存：按「实际解析过的祖先目录」缓存真实路径（同一父目录只解析一次），
 * 不缓存不存在的中间层（它们的落点 = 存在祖先的真实路径 + 剩余段推导）。
 */

/** realpath，失败（不存在 / 无权限 / 不可解析）返回 null */
function realpathOrNull(p: string): string | null {
  try {
    return fssync.realpathSync.native(p);
  } catch {
    return null;
  }
}

/** 比较键：Windows 文件系统大小写不敏感 */
function foldPathKey(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

/* child 是否位于 root 之内（两侧都应是已解析的真实路径）→ `isPathInside`（共享实现，Windows 折大小写）。 */

/**
 * 生成「目标安全性」判定函数；返回 null = 安全，否则返回**机器码**（只作日志/诊断，
 * 用户可见文案仍走既有 `restore.pathEscape`，不新造自然语言）。
 */
export function createTargetSafetyChecker(homeDir: string): (absTarget: string) => string | null {
  const homeResolved = path.resolve(homeDir);
  const ancestorCache = new Map<string, string>();

  /** 父目录的真实落点：向上找第一个存在的祖先，再把不存在的剩余段拼回去 */
  const projectedParentReal = (parent: string): string | null => {
    const parts: string[] = [];
    let cur = parent;
    for (;;) {
      const cached = ancestorCache.get(foldPathKey(cur));
      if (cached !== undefined) return parts.length === 0 ? cached : path.join(cached, ...parts.reverse());
      const real = realpathOrNull(cur);
      if (real !== null) {
        ancestorCache.set(foldPathKey(cur), real);
        return parts.length === 0 ? real : path.join(real, ...parts.reverse());
      }
      const up = path.dirname(cur);
      if (up === cur) return null; // 上溯到根仍不可解析 ⇒ 保守拒绝
      parts.push(path.basename(cur));
      cur = up;
    }
  };

  /**
   * home 自身也可能**尚不存在**（全新机器 / 首次恢复）：同样走「最近存在祖先 + 剩余段」投影，
   * 而不是把未解析的字符串当基准。否则 rootReal 停在未解析坐标（macOS `/var → /private/var`、
   * Windows 8.3 短名 / junction），与已解析的 parentReal 基准不同 ⇒ 合法恢复被误判
   * `parent-escape`（R-07/R-08 在 macOS 与 GitHub Windows runner 上实测复现）。
   */
  const rootReal = projectedParentReal(homeResolved) ?? homeResolved;

  return (absTarget: string): string | null => {
    try {
      if (fssync.lstatSync(absTarget).isSymbolicLink()) return 'target-symlink';
    } catch (err) {
      // ENOTDIR 与 ENOENT 同义：路径上某一段是普通文件（POSIX 的 lstat 抛 ENOTDIR，
      // Windows 抛 ERROR_PATH_NOT_FOUND ⇒ ENOENT）。目标本身既不存在，也就不可能是链接
      // ⇒ 交给下面的父级投影判定；真越界仍会被 isPathInside 拒。
      // 判据 → docs/evidence/recovery-console.md；CI 三平台复现见 tests/core/restore.test.ts R-ghost-unreadable。
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') return 'target-unreadable';
    }
    const parentReal = projectedParentReal(path.dirname(absTarget));
    if (parentReal === null) return 'parent-unresolvable';
    if (!isPathInside(parentReal, rootReal)) return 'parent-escape';
    return null;
  };
}
