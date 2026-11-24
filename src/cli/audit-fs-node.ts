/**
 * 体检端口 `AuditFs`（`src/core/coverage-audit.ts` 冻结接口）的 **node 侧实现**。
 *
 * 只用 `node:fs/promises` 的 `readdir(withFileTypes)` + `lstat`，因此：
 *  - **绝不跟随符号链接 / junction**：`kind` 一律按 dirent / `lstat` 判，链接报 `'symlink'`
 *    （引擎据此记 `skipped/symlink`，既不下钻也不 stat；「跟随链接收集文件」是
 *    `src/utils/recursive-walk.ts` 的语义，体检不复用它 —— 跟着链接跑出 home 会把别人的
 *    文件算进本机覆盖，计划 RT18-2）；
 *  - **读不出来就抛出，绝不当空目录**：`EACCES` / `EPERM` / `ENOTDIR` / `ENOENT` 原样抛出，
 *    由引擎分派（子目录失败 ⇒ `skipped/unreadable` 并继续；根失败 ⇒ 调用方映射
 *    `audit-unreadable` 并非 0 退出）。把读不到当 0 条目，等于给出一份「干净」的假结论。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';

import type { AuditFs } from '../core/coverage-audit.ts';

/** 目录项种类（与冻结接口 `AuditFs.readdir` 的返回一致） */
export interface AuditDirEntry {
  name: string;
  kind: 'file' | 'dir' | 'symlink';
}

/** 相对路径非法（不是体检自己产出的形状）：直接报错，不留「猜一段路径」的余地 */
export const AUDIT_INVALID_REL = 'audit-invalid-rel';

/** 把 POSIX 相对路径解析成绝对路径；`..` / 空段 / 反斜杠 / NUL 一律拒绝（端口只接受自己产出的 rel） */
function resolveRel(root: string, rel: string): string {
  if (rel === '') return root;
  const segments = rel.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..' || seg.includes('\\') || seg.includes('\0')) {
      throw new Error(`${AUDIT_INVALID_REL}: ${rel}`);
    }
  }
  return path.join(root, ...segments);
}

/**
 * 目录项种类判定。
 *
 * `readdir({ withFileTypes: true })` 在 Windows 上把 junction 与符号链接都报成
 * `isSymbolicLink()`；但「不是 file、不是 dir、也不是 link」的条目（socket / FIFO / 未知 reparse
 * point）仍可能出现 —— 对这类条目再 `lstat` 一次并按「链接优先」归类，绝不悄悄当成文件。
 */
async function kindOf(dirent: { name: string; isSymbolicLink(): boolean; isDirectory(): boolean; isFile(): boolean }, abs: string): Promise<'file' | 'dir' | 'symlink'> {
  if (dirent.isSymbolicLink()) return 'symlink';
  if (dirent.isDirectory()) return 'dir';
  if (dirent.isFile()) return 'file';
  const st = await fsp.lstat(abs);
  if (st.isSymbolicLink()) return 'symlink';
  return st.isDirectory() ? 'dir' : 'file';
}

/**
 * 造一个以 `root` 为体检根的 `AuditFs`。
 *
 * `root` 必须是**绝对路径**：体检根不参与「相对谁」的歧义，调用方（CLI）负责用
 * `path.resolve()` 定死它。
 */
export function createNodeAuditFs(root: string): AuditFs {
  if (!path.isAbsolute(root)) throw new Error(`${AUDIT_INVALID_REL}: audit root must be absolute: ${root}`);
  return {
    async readdir(rel: string): Promise<AuditDirEntry[]> {
      const abs = resolveRel(root, rel);
      const dirents = await fsp.readdir(abs, { withFileTypes: true });
      const rows: AuditDirEntry[] = [];
      for (const dirent of dirents) {
        rows.push({ name: dirent.name, kind: await kindOf(dirent, path.join(abs, dirent.name)) });
      }
      return rows;
    },
    async stat(rel: string): Promise<{ sizeBytes: number; mtimeMs: number }> {
      // 用 lstat 而不是 stat：即使某个名字在 readdir 之后被换成了链接，也不会跟出去。
      const st = await fsp.lstat(resolveRel(root, rel));
      return { sizeBytes: st.size, mtimeMs: st.mtimeMs };
    },
  };
}
