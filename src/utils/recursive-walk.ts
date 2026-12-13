/**
 * 递归遍历（跟随 junction / 符号链接）—— 文件类分区（skills / agentPresets / sessions / pluginFiles）
 * 的收集内核（issue #37）。
 *
 * 背景：`fs.readdir(withFileTypes)` 对 **目录 junction / 符号链接** 返回的是
 * `isSymbolicLink() === true`、`isDirectory() === false`。此前调用方只处理
 * `isDirectory() / isFile()` 两个分支，于是链接目录及其**全部真实内容**被静默排除，
 * 备份照样报成功（issue #37：Windows 下 8 个链接目录约 12 MB 内容丢失，且无任何提示）。
 *
 * 本模块的语义：
 *  - **跟随**目录链接（内容进备份），并用 realpath 去重防环（自引用 / 重复链接 / 深度爆炸）；
 *  - 链接目标**越出 homeDir** 或**损坏**时跳过，但**记入 skippedLinks** —— 让「没进备份」
 *    变成备份报告里可见的一行，而不是无声缺失；
 *  - 产出与 `FileSystemFacade.listRecursive` 一致的 **homeDir 相对** 斜杠路径，且已排序。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Dirent } from 'node:fs';
import { isSameOrChild } from './paths.ts';
import { assertNotAborted, withIoTimeout } from './io-control.ts';

/** 遍历中跳过的链接（备份必须能说明「哪些内容没进来」） */
export interface SkippedLink {
  /** homeDir 相对路径（链接本身，不是目标） */
  path: string;
  /** loop=指向已遍历目录（自引用/重复）；outside-home=目标越出 homeDir；
   *  broken=断链；unreadable=目标既非文件也非目录（设备/FIFO 等）；too-deep=超过深度上限；
   *  link=**按分区策略不跟随**（extras：链接只进 `extras/symlinks.json`，内容不带走）；
   *  sensitive=**目标命中凭据/私钥判据**，内容不许进包（P0-4b：判据由消费方补，见 `followedFileLinks`） */
  reason: 'loop' | 'outside-home' | 'broken' | 'unreadable' | 'too-deep' | 'link' | 'sensitive';
  /**
   * 链接目标（`readlink` 原样）。
   *
   * 只有自带 walker 的分区（extras）会填：它需要把链接**结构**写进包内载体
   * （`extras/symlinks.json`），而理由码说明不了「指向哪里」。既有分区不填（缺省），
   * 它们的报告文案与行为逐字不变。
   */
  target?: string;
}

/**
 * 被整棵跳过的「运行时依赖目录」（任意深度的 `node_modules`，issue #76）。
 *
 * 为什么是硬规则：技能目录自带依赖时，`skills` 分区能被遍历出上万个条目，撞上导出侧的
 * 10 000 条目闸门 → **定时备份永久失败且用户无解**（定时备份与「立即备份」都没有分区范围，
 * `backup-schedule.json` 也没有排除项）。而 `plugins` 分区早就按 `npm pack` 的产物度量
 * （`core/local-plugin-pack.ts` 明写「node_modules 由 npm pack 自身排除」）、宿主的
 * `dirSizeBytes` 也显式跳过它 —— 同一个概念此前在通用递归里缺了同一排除项。
 *
 * 依赖树可由包内保留的 `package.json` / lock 重建，不属于用户配置，故不进备份；
 * 但**必须留痕**（见 RecursiveListing.skippedDepDirs），绝不静默。
 */
export const EXCLUDED_DEP_DIR_NAMES: readonly string[] = ['node_modules'];

/** 被跳过的运行时依赖目录（内容未进备份；必须在报告里可见） */
export interface SkippedDepDir {
  /** homeDir 相对路径（被跳过的目录本身） */
  path: string;
  /** 该目录下递归的普通文件数；null = 计数预算耗尽未统计（不猜，也不假装是 0） */
  files: number | null;
}

/** 被跟随的**文件链接**：内容由目标决定，名字却是链接名（P0-4b / F3-02）。 */
export interface FollowedFileLink {
  /** 链接自身的 homeDir 相对路径（斜杠分隔） */
  path: string;
  /** 链接目标的 homeDir 相对路径（已 realpath 归一；目标可能在 home 之外，此时为空串） */
  target: string;
}

export interface RecursiveListing {
  /** homeDir 相对、斜杠分隔、已排序的文件路径 */
  paths: string[];
  /** 被跳过的链接（含原因）；空 = 本次遍历无内容缺失 */
  skippedLinks: SkippedLink[];
  /** 因「可重建的运行时依赖」整棵跳过的目录（EXCLUDED_DEP_DIR_NAMES）；空 = 本次没有跳过 */
  skippedDepDirs: SkippedDepDir[];
  /** 成功跟随（内容已收集）的链接数；用于「链接结构不会被还原」的提示 */
  followedLinks: number;
  /** 读取失败的目录（ACL / 竞态删除等）——这些目录下的内容同样没进备份，必须留痕 */
  unreadableDirs: string[];
  /**
   * 被跟随的**文件链接**的「链接名 → 目标」映射（可选）。
   *
   * 为什么必须留：内容由目标决定，但进包的名字是链接名，于是「按名字判敏感」会整条漏掉
   * （`skills/keys/x` → `~/.dsh/.credentials.yaml` 的字节会以 `x` 的名字进包，实测确认）。
   * 判据不能下沉到这里：敏感表在 `core/backup-plan.ts`，utils 层不得反向依赖 core；所以由本模块
   * 只**如实记录目标**，敏感判定交给消费方（`adapters/file-collection.ts` 的 `dropSensitiveLinks`）。
   * 未实现该字段的宿主 / 旧 mock 视为「本次没有可复核的链接」。
   */
  followedFileLinks?: FollowedFileLink[];
}

/** 递归目录遍历可选中断与断点续扫参数（P2-7 / F4-12；缺省保持原有全量行为） */
export interface ListRecursiveOptions {
  readonly signal?: AbortSignal;
  readonly ioTimeoutMs?: number;
  /** 上次中断前最后处理到的 home 相对路径：仅包含严格大于该游标的新条目 */
  readonly resumeAfterRel?: string;
  /**
   * 是否跟随符号链接与目录 junction（缺省 `true`，保留 skills 等分区的既有行为）。
   * 设为 `false` 时（例如 `dsh.dataDirs` MVP 安全策略）：不跟随任何目录/文件符号链接与
   * Windows junction / 重解析点，遇到即记入 `skippedLinks`（reason: `'link'`）并安全跳过。
   */
  readonly followLinks?: boolean;
  /**
   * 扫描期剪枝的目录集合（homeDir 相对 POSIX 路径，如 `AppData/Roaming/MyPlugin/uploads`）。
   * 命中时直接跳过该目录，不进入 `readdir`（用于父区域跳过已划给子区域的所有权子树，避免重复 I/O）。
   */
  readonly pruneDirs?: readonly string[];
}

/** 深度上限：防御病态目录树 / realpath 去重失效时的栈爆炸 */
const MAX_DEPTH = 64;

/**
 * 依赖目录计数的**全局预算**（本次遍历合计；按**条目**扣，文件与目录都算）。
 *
 * 计数只走 readdir（不 stat、不读内容、不跟随链接），但病态树仍可能是成千上万次系统调用 ——
 * 超预算即停，未统计的目录记 `files: null`。宁可少一个数字，也不让「跳过一个目录」变成
 * 第二次全量遍历；按条目而非只按文件扣，是为了挡「上万层空目录」这种只要目录不要文件的树。
 */
const MAX_DEP_FILES_COUNTED = 100_000;

function normalizeSlashes(p: string): string {
  return p.split(path.sep).join('/');
}

async function realpathSafe(p: string): Promise<string | null> {
  try { return await fs.realpath(p) } catch { return null }
}

/** 该路径（跟随链接）是否目录；读不到 → false（按「不是依赖目录」处理，宁可多带不可误丢） */
async function statIsDir(p: string): Promise<boolean> {
  try { return (await fs.stat(p)).isDirectory() } catch { return false }
}

/**
 * 只数文件个数的有界递归（不 stat、不读内容、不跟随链接；预算按条目扣，见 MAX_DEP_FILES_COUNTED）。
 * @returns 完整计数；预算耗尽 → null（下界不冒充精确值）
 */
async function countFilesBounded(dir: string, budget: { left: number }): Promise<number | null> {
  let files = 0;
  const stack: string[] = [dir];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === undefined) break;
    let entries: Dirent[];
    try { entries = await fs.readdir(cur, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (budget.left <= 0) return null;
      budget.left -= 1;
      if (entry.isDirectory()) { stack.push(path.join(cur, entry.name)); continue }
      if (entry.isFile()) files += 1;
    }
  }
  return files;
}

/**
 * 遍历 baseDir 下的所有文件（跟随目录链接）。
 * @param baseDir 绝对路径；不在 homeDir 内则返回空清单（与既有语义一致）
 * @param homeDir 绝对路径；产出相对它，跟随边界也是它
 */
export async function listRecursiveFollowingLinks(
  baseDir: string,
  homeDir: string,
  options: ListRecursiveOptions = {},
): Promise<RecursiveListing> {
  const { signal, ioTimeoutMs, resumeAfterRel, followLinks = true, pruneDirs } = options;
  const pruneFold = process.platform === 'win32';
  const pruneSet = pruneDirs !== undefined && pruneDirs.length > 0
    ? new Set(pruneDirs.map((d) => {
      const norm = normalizeSlashes(d).replace(/^\/+|\/+$/g, '');
      return pruneFold ? norm.toLowerCase() : norm;
    }))
    : null;
  const isPrunedDir = (entryRel: string): boolean => {
    if (pruneSet === null) return false;
    return pruneSet.has(pruneFold ? entryRel.toLowerCase() : entryRel);
  };
  assertNotAborted(signal, 'recursive-walk', { paths: [], lastPath: resumeAfterRel });
  const base = path.resolve(baseDir);
  const home = path.resolve(homeDir);
  // 边界判定专用基准：realpath 展开 Windows 8.3 短名（`C:\Users\IUUUUU~1\…` → `C:\Users\iuuuuuuuu\…`）
  // 与 macOS 的 `/var` → `/private/var`，而 path.resolve 保留原拼写。两侧必须同为 realpath 形态，
  // 否则「home 内的目标」会被误判成越界 —— issue #37 的链接跟随在 windows/macos 全红即此因。
  // realpath 失败（路径不存在）时退回原拼写，保持「目录不存在视为空」的既有语义。
  const homeReal = (await realpathSafe(home)) ?? home;
  const paths: string[] = [];
  const skippedLinks: SkippedLink[] = [];
  const skippedDepDirs: SkippedDepDir[] = [];
  const depFileBudget = { left: MAX_DEP_FILES_COUNTED };
  const unreadableDirs: string[] = [];
  let followedLinks = 0;
  /** 被跟随的文件链接：链接名 → 目标（供消费方按目标复核敏感，见 RecursiveListing.followedFileLinks） */
  const followedFileLinks: FollowedFileLink[] = [];
  /** 已进入过的目录 realpath（防环 / 防同一目标被两条链接重复收集） */
  const visited = new Set<string>();

  /** 相对**调用方拼写**的 home：`entryRel` / 诊断文案的口径，跟着入参走（不改既有输出）。 */
  const rel = (abs: string): string => normalizeSlashes(path.relative(home, abs));
  /**
   * 相对 **realpath 形态**的 home：只给「链接目标」这种本身已是 realpath 的坐标用。
   *
   * 为什么必须分开：`target`（下方 `realpathSafe(abs)`）是长名/展开形态，而 `home` 是调用方拼写。
   * 两者形态不同（Windows 8.3 短名 `C:\Users\RUNNER~1\…`、macOS 未展开 `/var`、或经目录链接拼写）
   * ⇒ `path.relative` 剥不掉共同前缀，退化成 `../../../../../runneradmin/…` 链
   * （P0-4b ③ 在 GitHub windows-latest / macos-latest 上实测；本机长名 home 不复现）。
   * 这与 recovery-rules「围栏两侧须同一坐标系」同源，也与上方边界判定
   * `isSameOrChild(target, homeReal)` 用的是同一个基准。
   *
   * 反过来，`entryRel` **不能**改用它：`entryRel` 的相对基准必须是调用方传的 home，
   * 否则 home 经链接拼写时归档路径会变成 `../xxx/skills/…`（实测）。
   */
  const relReal = (abs: string): string => normalizeSlashes(path.relative(homeReal, abs));

  let lastPath = resumeAfterRel;
  const checkAbort = (): void => {
    if (signal?.aborted === true) {
      assertNotAborted(signal, 'recursive-walk', { paths: [...paths].sort(), lastPath });
    }
  };
  const shouldSkipByCursor = (entryRel: string, isDir: boolean): boolean => {
    if (resumeAfterRel === undefined || resumeAfterRel === '') return false;
    if (isDir) {
      // 若游标落在此目录内部（resumeAfterRel.startsWith(entryRel + '/')），必须继续进入
      if (resumeAfterRel === entryRel || resumeAfterRel.startsWith(entryRel + '/')) return false;
      return entryRel < resumeAfterRel;
    }
    return entryRel <= resumeAfterRel;
  };

  /** @returns 是否真的进入了该目录（false = 被边界/去重/IO 挡下） */
  const walk = async (dir: string, depth: number, viaLink: string | null): Promise<boolean> => {
    checkAbort();
    const real = await withIoTimeout(realpathSafe(dir), ioTimeoutMs, `realpath:${rel(dir)}`, signal);
    if (!isSameOrChild(real ?? path.resolve(dir), homeReal)) {
      if (depth > 0 || viaLink !== null) {
        skippedLinks.push({ path: viaLink ?? rel(dir), reason: 'outside-home' });
      }
      return false;
    }
    if (depth > MAX_DEPTH) {
      // 深度上限必须**可见**（cli-F2）：此前只对链接记 too-deep —— **普通目录**超深时整块内容
      // 被裁掉却既不在 skippedLinks 也不在 unreadableDirs 里，备份照样报成功（issue #37 同类症状）。
      skippedLinks.push({ path: viaLink ?? rel(dir), reason: 'too-deep' });
      return false;
    }
    // 去重只针对**链接**：链接目标已经进过（自引用 / 两条链接指向同一处）→ 跳过。
    // 普通目录永远遍历（否则「真实目录 + 指向它的链接」会有一边被静默吞掉）。
    if (viaLink !== null && real !== null && visited.has(real)) {
      skippedLinks.push({ path: viaLink, reason: 'loop' });
      return false;
    }
    if (real !== null) visited.add(real);
    let entries: Dirent[];
    try {
      // 排序：让「链接 vs 真实目录」的遍历顺序与去重结果可复现（readdir 顺序依 FS 而异）
      const listed = await withIoTimeout(
        fs.readdir(dir, { withFileTypes: true }),
        ioTimeoutMs,
        `readdir:${rel(dir)}`,
        signal,
      );
      entries = listed.sort((a, b) => a.name.localeCompare(b.name));
    } catch (err) {
      if (err instanceof Error && (err.name === 'IoTimeoutError' || err.name === 'IoAbortedError')) throw err;
      // 目录不可读（ACL / 竞态删除）：不中断整次遍历，但**必须留痕** ——
      // 静默吞掉同样会造成「备份成功但内容缺失」（issue #37 的同类症状）。
      // 根目录不存在（ENOENT）例外：调用方语义是「目录不存在视为空」，不告警。
      if (viaLink !== null) skippedLinks.push({ path: viaLink, reason: 'unreadable' });
      else if ((err as { code?: string } | null)?.code !== 'ENOENT') unreadableDirs.push(rel(dir));
      return false;
    }
    for (const entry of entries) {
      checkAbort();
      const abs = path.join(dir, entry.name);
      const entryRel = rel(abs);
      // issue #76：运行时依赖目录**整棵跳过**（任意深度）。内容不进备份，但必须留痕（见 SkippedDepDir）。
      // 链接形态也算（junction 指向的 node_modules 同样是依赖树）；判不出类型时按普通目录继续走。
      if (
        EXCLUDED_DEP_DIR_NAMES.includes(entry.name)
        && (entry.isDirectory() || (entry.isSymbolicLink() && (await statIsDir(abs))))
      ) {
        skippedDepDirs.push({
          path: entryRel,
          files: depFileBudget.left > 0 ? await countFilesBounded(abs, depFileBudget) : null,
        });
        continue;
      }
      if (entry.isDirectory()) {
        if (isPrunedDir(entryRel)) continue;
        if (shouldSkipByCursor(entryRel, true)) continue;
        await walk(abs, depth + 1, null);
      } else if (entry.isFile()) {
        if (shouldSkipByCursor(entryRel, false)) continue;
        paths.push(entryRel);
        lastPath = entryRel;
      } else if (entry.isSymbolicLink()) {
        if (!followLinks) {
          skippedLinks.push({ path: entryRel, reason: 'link' });
          continue;
        }
        // 目录 junction / 符号链接：跟随（issue #37 的核心修复）。
        // 注意：Dirent 对链接一律 isDirectory()===false，必须显式 stat 目标才知道类型。
        let st;
        try {
          st = await withIoTimeout(fs.stat(abs), ioTimeoutMs, `stat:${entryRel}`, signal); // 跟随链接
        } catch (err) {
          if (err instanceof Error && (err.name === 'IoTimeoutError' || err.name === 'IoAbortedError')) throw err;
          skippedLinks.push({ path: entryRel, reason: 'broken' });
          continue;
        }
        // 链接目标必须落在 homeDir 内——**文件链接同样如此**。
        // 只对目录链接做这个检查会漏掉「skills/link.md → ~/外部文件」：
        // 内容会被读进备份（T2-P3 实测就是这种文件链接，属真实越界读取）。
        const target = await withIoTimeout(realpathSafe(abs), ioTimeoutMs, `realpath:${entryRel}`, signal);
        if (target === null || !isSameOrChild(target, homeReal)) {
          skippedLinks.push({ path: entryRel, reason: 'outside-home' });
          continue;
        }
        if (st.isDirectory()) {
          if (shouldSkipByCursor(entryRel, true)) continue;
          if (await walk(abs, depth + 1, entryRel)) followedLinks += 1;
        } else if (st.isFile()) {
          if (shouldSkipByCursor(entryRel, false)) continue;
          paths.push(entryRel);
          lastPath = entryRel;
          followedLinks += 1;
          // 如实记录「链接名 → 目标」：内容由目标决定，但名字是链接名，只按名字判敏感会整条漏。
          // 敏感判定不在这里做（判据在 core，utils 不得反向依赖），见 RecursiveListing.followedFileLinks。
          followedFileLinks.push({ path: entryRel, target: relReal(target) });
        } else {
          skippedLinks.push({ path: entryRel, reason: 'unreadable' });
        }
      }
      // 其余类型（socket / FIFO / 设备）：与既有实现一致，静默忽略
    }
    return true;
  };

  if (!followLinks) {
    // 校验 baseDir 及其在 homeDir 内的所有祖先段：任一段是符号链接 / junction / 重解析点时安全跳过，
    // 绝不跟随进入（覆盖「区域根本身就是 junction/symlink」的场景）。
    if (!isSameOrChild(base, home)) {
      return { paths: [], skippedLinks, skippedDepDirs, followedLinks, unreadableDirs, followedFileLinks };
    }
    const relFromHome = normalizeSlashes(path.relative(home, base));
    if (relFromHome !== '' && relFromHome !== '.') {
      let cur = home;
      for (const seg of relFromHome.split('/')) {
        if (seg === '') continue;
        cur = path.join(cur, seg);
        try {
          const lst = await withIoTimeout(fs.lstat(cur), ioTimeoutMs, `lstat:${rel(cur)}`, signal);
          if (lst.isSymbolicLink()) {
            skippedLinks.push({ path: rel(cur), reason: 'link' });
            return { paths: [], skippedLinks, skippedDepDirs, followedLinks, unreadableDirs, followedFileLinks };
          }
        } catch (err) {
          if (err instanceof Error && (err.name === 'IoTimeoutError' || err.name === 'IoAbortedError')) throw err;
          if ((err as { code?: string } | null)?.code === 'ENOENT') {
            return { paths: [], skippedLinks, skippedDepDirs, followedLinks, unreadableDirs, followedFileLinks };
          }
          unreadableDirs.push(rel(cur));
          return { paths: [], skippedLinks, skippedDepDirs, followedLinks, unreadableDirs, followedFileLinks };
        }
      }
    }
  }

  await walk(base, 0, null);
  return { paths: paths.sort(), skippedLinks, skippedDepDirs, followedLinks, unreadableDirs, followedFileLinks };
}
