/**
 * 伴随分区派生（计划 2026-11-28-sync-attachments，D1 / D2）。
 *
 * 「内容寻址分区」（当前只有 attachments）没有独立勾选面：只有 sessions 入包时才随行，
 * 而且只带「本次真的入包的会话」引用到的对象。本模块只做两件**纯计算**：
 *
 *   ① `withCompanions(sectionIds)` —— sessions ⇒ attachments 的**唯一**派生入口。
 *      六处接入点（candidateAdapters / pushTargets / resolvePushTargets 允许集合 /
 *      applyMergePlan.baseIds / exportAppliedSections / merge() 本地侧）都必须经它：
 *      规则散开写，迟早出现「一处带、一处不带」，而两处口径一旦分叉就是「入包的会话」与
 *      「白名单的会话」再次不同源。
 *
 *   ② `attachmentWhitelist(sessionsSection)` —— 从**即将入包的** sessions 分区产物反推
 *      「哪些会话真的在包里」（单元 = `<projectKey>/<sessionDir>`）。它只反推会话单元；
 *      引用面交集（哪些附件被这些会话引用）留给 attachments 适配器自己算。
 *
 * 刻意不在这里做的事：
 *  - 不读盘、不碰 ctx、不导出 sessions。白名单的输入必须是**已经**入包的那一份产物 ——
 *    用另一套 opts 再导一次必然得到第二份字节（缓存键、limit、父链补全都可能不同）。
 *  - 不按 `pickLatestSessionUnits` 之类的预算反推：那份预算漏父链、也会带上被 2 GiB 闸门
 *    整单元剔除的会话；「实际入包」只能由导出产物本身证明。
 *
 * 零 node 依赖（只借 `adapters/units.ts` 的路径归一化），宿主两半都可 import。
 */
import { toPosixRel } from '../adapters/units.ts';
import type { FilesSection, SectionId } from '../schema/types.ts';

/**
 * 内容寻址分区：载荷的键就是内容本身（路径里嵌 sha256），因此合并语义是「按 relativePath
 * 逐文件并集」，**不参与三方合并、不传播删除**（计划 D6）。本任务只有 attachments。
 */
export const CONTENT_ADDRESSED_SECTIONS: ReadonlySet<SectionId> = new Set<SectionId>(['attachments']);

/**
 * 「伴随分区」：自身不参与用户勾选、不可单独关闭，只在另一分区入包时随行。
 * 当前只有 attachments ⇐ sessions（语义与 {@link CONTENT_ADDRESSED_SECTIONS} 不同：
 * 那个说「怎么合并」，这个说「谁带它来」）。
 */
const COMPANION_SECTIONS: ReadonlySet<SectionId> = new Set<SectionId>(['attachments']);

/** 该分区是否是伴随分区（不能单独勾选、不能单独关闭）。 */
export function isCompanionSection(id: SectionId): boolean {
  return COMPANION_SECTIONS.has(id);
}

/**
 * 把「计划携带的分区」补成「实际携带的分区」：入参含 `'sessions'` ⇒ 末尾追加 `'attachments'`。
 *
 * 规则（逐字钉住，六处接入点唯一入口）：
 *  - 返回**新数组**（永不返回入参本身），顺序 = 入参原顺序（不排序、不对入参去重）；
 *  - **当且仅当**入参含 `'sessions'` 时追加 `'attachments'`；入参已含则不重复追加；
 *  - 入参不含 sessions ⇒ 原样复制返回（附件不可单独携带，也不因「曾经勾过」而残留）。
 */
export function withCompanions(sectionIds: readonly SectionId[]): SectionId[] {
  const out = [...sectionIds];
  if (!out.includes('sessions')) return out;
  if (!out.includes('attachments')) out.push('attachments');
  return out;
}

/**
 * 会话单元 id = `<projectKey>/<sessionDir>`，与 `src/adapters/sessions.ts:415-418` 的
 * `unitIdOf` 同一规则：前两段是身份，其余（jsonl / 附件 / 索引）属于同一单元。
 *
 * 为什么不能取首段：那会把同一项目的所有会话捆成一个单元；也不能取全部段：那会把一次会话
 * 的文件拆散。规则只有一条，稍后由 T3 抽到 `src/adapters/session-units.ts` 共用。
 */
function sessionUnitIdOf(relativePath: string): string {
  const normalized = toPosixRel(relativePath);
  const parts = normalized.split('/');
  if (parts.length < 2) return normalized;
  return `${parts[0] ?? ''}/${parts[1] ?? ''}`;
}

/**
 * 附件白名单 = 即将入包的 sessions 分区里**实际存在的会话单元 id**（去重，按首次出现顺序）。
 *
 * 入参是 sessions 的 `SectionData` 导出产物，不是 snapshot：
 *  - 快照路径（pull / download / preview / merge 远端）：调用方先 `stripTombstonedSessionsInPlace`
 *    再取 `snapshot.sections.sessions` —— 这个函数**不**剥墓碑，忘了剥会多带一个单元；
 *  - 写入路径（push / settle / `exportAppliedSections` / `merge()` 本地侧）：直接传本机导出产物
 *    （本机日志里已无墓碑会话，语义等价）。
 *
 * 「最新 N 个」/ 父链补全 / 2 GiB 闸门剔除已经体现在这份产物里，这里不重算。
 *
 * 形状不合法（`{}`、`files` 缺失或非数组、条目缺 `relativePath`）一律当「没有会话」返回 `[]`，
 * 绝不抛：「白名单为空」是可解释的结果（少带对象），抛异常会把整轮同步变成硬失败。
 */
export function attachmentWhitelist(sessionsSection: FilesSection): string[] {
  const raw: unknown = sessionsSection;
  if (typeof raw !== 'object' || raw === null) return [];
  const files = (raw as { files?: unknown }).files;
  if (!Array.isArray(files)) return [];
  const units: string[] = [];
  const seen = new Set<string>();
  for (const entry of files as unknown[]) {
    const relativePath = (entry as { relativePath?: unknown } | null | undefined)?.relativePath;
    if (typeof relativePath !== 'string' || relativePath === '') continue;
    const unitId = sessionUnitIdOf(relativePath);
    if (unitId === '' || seen.has(unitId)) continue;
    seen.add(unitId);
    units.push(unitId);
  }
  return units;
}
