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
 *  1. 先把反斜杠归一成 `/`（Windows 盘上 relativePath 可能是 `a\\b\\c`）；
 *  2. 段数 ≥ 2 → 取前两段；否则**原样返回归一化后的整串**（浅路径不是会话目录，但也不抛错：
 *     调用方按单元 id 聚合时它自成一个单元）。
 *
 * 只给「单个路径」与「路径清单」两级，**不提供「分区数据 → 单元列表」的包装**：形状守卫必须
 * 留在调用侧（`sync/companion-sections.ts` 的 `attachmentWhitelist` 逐条判
 * `typeof relativePath === 'string'`）。远端/旧包的载荷不可信，共享模块按类型契约直接读
 * `file.relativePath` 会把「不可信数据」变成「崩溃点」。
 *
 * 三处同名/近名实现，勿混用：
 *  - `core/session-select.ts` 的 `sessionUnitIdOf`：段数 < 2 或存在空段 → `null`，判「这段
 *    路径算不算一个会话目录」（用于丢噪声文件）；
 *  - `sync/session-tombstones.ts` 的 `sessionUnitIdOfPath` / `sessionUnitIdsOfSection`：
 *    带 `sessions:` 前缀、< 2 段**丢弃**、还要求载荷 `version === 1`，用于墓碑对账；
 *  - 本模块：恒返回字符串、**不带**分区前缀、浅路径保留，用于聚合与附件白名单。
 */
import { toPosixRel } from '../units.ts';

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
 * 入参是纯字符串清单（`string[]`），形状守卫由调用方做完再交进来 —— 生产侧唯一消费者是
 * `src/sync/companion-sections.ts` 的 `attachmentWhitelist`（它逐条判 `typeof ... === 'string'`）。
 * 输入可以是真实盘面清单（导出侧）也可以是包里声明的路径（导入/白名单侧）：每个文件都必须归到
 * 某个单元，因此这里不做「是不是会话日志」的过滤 —— 那是 `core/session-select.ts` 的职责。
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
