/**
 * 会话单元 id 的**唯一实现**：`<projectKey>/<sessionDir>`（相对 sessions 根目录、POSIX 分隔）。
 *
 * 为什么单独成模块（同步附件的白名单要从「即将入包的 sessions 分区数据」反推会话单元）：
 *  - 导出选择器按单元勾选，单元 id 来自 `SessionsAdapter.unitIdOf`；
 *  - 附件白名单只能带「本次真正入包的会话」引用过的对象（计划 §3 D2），判断依据是 sessions
 *    分区里 `files[].relativePath` 的前两段。
 * 两处若各写一套规则，一旦分叉就会出现「包里有会话、白名单却少一个单元」这类静默缺附件，
 * 所以规则只留这一份，适配器与白名单都调它。
 *
 * 规则（与 `SessionsAdapter.unitIdOf` **逐字一致**，纯函数、零 I/O）：
 *  1. 先把反斜杠归一成 `/`（Windows 盘上 relativePath 可能是 `a\b\c`）；
 *  2. 段数 ≥ 2 → 取前两段；否则**原样返回归一化后的整串**（浅路径不是会话目录，但也不抛错：
 *     调用方按单元 id 聚合时它自成一个单元）。
 *
 * 注意与 `core/session-select.ts` 的 `sessionUnitIdOf` **不是**同一条规则，勿混用：那个函数的
 * 语义是「这段路径算不算一个会话目录」（段数不足或存在空段 → `null`，用于丢掉噪声文件）；
 * 本模块的语义是「这个文件归到哪个单元」（恒返回字符串，用于聚合与白名单）。会话数量筛选走前者，
 * 导出/附件白名单走后者。
 */
import { toPosixRel } from './units.ts';

/** 会话单元最少路径段数：`<projectKey>/<sessionDir>`（段数不足 = 浅路径，原样成单元）。 */
const SESSION_UNIT_SEGMENTS = 2;

/** 相对路径归一化为 POSIX（反斜杠 → 正斜杠）；与单元 id 规则共用同一份实现。 */
export function normalizeSessionRelPath(relPath: string): string {
  return toPosixRel(relPath);
}

/**
 * 单个文件相对路径 → 会话单元 id（`<projectKey>/<sessionDir>`）。
 *
 * 与 `SessionsAdapter.unitIdOf` 逐字同源（该方法现在只是转调本函数）；浅路径（段数 < 2，
 * 含空串）原样返回归一化后的整串，**不抛错**。
 */
export function sessionUnitIdOf(relPath: string): string {
  const normalized = normalizeSessionRelPath(relPath);
  const parts = normalized.split('/');
  return parts.length >= SESSION_UNIT_SEGMENTS ? `${parts[0]}/${parts[1]}` : normalized;
}

/**
 * 相对路径清单 → 会话单元 id 列表（**按首次出现顺序去重**）。
 *
 * 输入可以是真实盘面清单（导出侧）也可以是包里声明的路径（导入/白名单侧）：每个文件都必须
 * 归到某个单元，因此这里不做「是不是会话日志」的过滤 —— 那是 `core/session-select.ts` 的职责。
 */
export function sessionUnitIdsOf(relPaths: readonly string[]): string[] {
  const units: string[] = [];
  const seen = new Set<string>();
  for (const relPath of relPaths) {
    const unit = sessionUnitIdOf(relPath);
    if (seen.has(unit)) continue;
    seen.add(unit);
    units.push(unit);
  }
  return units;
}

/**
 * `FilesSection`（及任何 `{ files: [{ relativePath }] }` 形状）的最小结构要求。
 *
 * 只声明白名单真正读的字段：附件白名单的入参可能是快照里的分区数据（远端/旧包，不可信），
 * 不该为了拿路径而要求 `data` / `contentHash` 齐全。
 */
export interface SessionSectionPaths {
  readonly files?: readonly { readonly relativePath: string }[];
}

/**
 * 分区数据 → 会话单元 id 列表（同一个 `sessionUnitIdOf`，不另立规则）。
 *
 * 形状不符（没有 `files` 数组）→ 空数组，绝不抛错：远端载荷不可信，白名单侧按「零单元」处理，
 * 由调用方决定降级（计划 §3 D2 的「退回整库 + 告警」由上层做，不在这里猜）。
 */
export function sessionUnitIdsOfSection(section: SessionSectionPaths | null | undefined): string[] {
  const files = section?.files;
  if (!Array.isArray(files)) return [];
  return sessionUnitIdsOf(files.map((file) => file.relativePath));
}
