/**
 * issue #178：基线（祖先）过旧时「跟随远端删除」静默失效 —— 判定层（纯函数、零 I/O）。
 *
 * 事故形态：远端删掉了某个插件，本机的「跟随远端删除」只对**基线里那一版**的条目生效。若某个分区
 * 的基线因为连续未落地一直没被推进（记账见 `unlanded.ts`，恒扣见 `push-skip.ts`），基线就停在更早
 * 的那一版 —— 远端那次删除落在基线之后，本机既不删也不提示。用户看到的是「两边都说同步成功，
 * 插件却还在」。
 *
 * 这一层只回答一个问题：**这一轮还能不能信「跟随删除」**。判据只有一条 —— 存在分区在最近若干轮里
 * **连续未落地**，且连续轮数 ≥ `BASELINE_STALE_MIN_ROUNDS`。
 *
 * 三条纪律：
 *  1. **只判不修**：不提供「重建基线」入口（重建会丢本机插件）。本模块只产出事实，不动盘面。
 *  2. **不猜**：「读不到」与「没问题」是两件事。轮次不足以证明干净时输出 `undefined`，绝不回落成
 *     `false` —— 回落等于把未知冒充成「本轮跟随删除可信」，正是本票要消灭的那种静默。
 *  3. **口径只此一份**：阈值与连续性算法都在这里，引擎与面板不许各自再数一遍。
 *
 * 为什么单独成模块：`sync-engine.ts` 已顶在体量棘轮上限，而这段判定与 IO、与引擎状态都无关
 * （参照 `unlanded.ts` / `pending-merge.ts` 的分层理由）。
 */
import type { SectionId } from '../../schema/types.ts';

/**
 * 归一化 unlanded 清单：只留非空字符串、去重、排序。
 *
 * 从 `src/sync/unlanded.ts` 搬来（SYNC-BUSY-04）：判定层必须与记账层认同一份口径，否则人工编辑过的
 * `sync-state.json` 会让两边数出不同的轮数。**纯函数**：不读盘、不写盘。
 * `unlanded.ts` 改为从这里 re-export，单一真相仍在一处。
 */
export function normalizeUnlandedSections(raw: unknown): SectionId[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string' || item === '') continue;
    out.add(item);
  }
  return [...out].sort() as SectionId[];
}

/**
 * 过期阈值：某分区**连续未落地轮数 ≥ 2** 才算基线过期。
 *
 * 为什么不是 1：单独一轮未落地是正常重试路径（写失败 / 插件装不上，下一轮就会重来），把它报成
 * 「基线过期」只是噪声；连续两轮则说明这个分区**根本没在往前推**，基线必然停在旧版本上。
 */
export const BASELINE_STALE_MIN_ROUNDS = 2;

/**
 * 一轮的未落地观测 = `sync-state.json` 某一轮的样子。
 *
 * **本地结构类型**而不是 `Pick<SyncState, …>`（SYNC-BUSY-04）：本模块必须能进浏览器包，
 * 不允许 import `sync-state.ts`（那会拖进写盘链）。结构上与 `SyncState` 的那一部分等价，
 * 调用方把 `loadSyncState()` 的返回值直接传进来仍然成立。
 */
export interface UnlandedRound {
  readonly unlandedSections?: readonly SectionId[];
}

/** 判定输入。 */
export interface BaselineStalenessInput {
  /** 当前盘面（`loadSyncState()` 的读取结果）。`undefined` / `null` = 读不到。 */
  readonly state?: UnlandedRound | null | undefined;
  /**
   * 逐轮观测，**按时间升序**（末尾 = 最近一轮）。
   *
   * 提供且非空 ⇒ 只按它判定（`state` 不参与，避免两处口径打架）；末尾一项必须就是最近一轮。
   * `undefined` / `null` / 空数组 = 没有历史轮次可看。
   */
  readonly rounds?: readonly UnlandedRound[] | null | undefined;
}

/** 过期分区及其连续未落地轮数。 */
export interface StaleSection {
  readonly id: SectionId;
  /** 从最近一轮往前数的连续未落地轮数（≥ 阈值） */
  readonly rounds: number;
}

/**
 * 判定的可观测摘要（**全部是事实**，不含人话文案）。
 *
 * 为什么不在这里拼句子：文案由面板侧的字典键决定（含 zh/en 两套），判定层只负责给出
 * `stale` / 分区 / 轮数 / 阈值这几件可核对的事实，避免同一句话在两层各写一遍。
 */
export interface BaselineStalenessSummary {
  readonly status: 'stale' | 'fresh' | 'unknown';
  /** 参与判定的轮数（0 = 一轮都没有，判定即未知） */
  readonly rounds: number;
  /** 本次判定使用的阈值（回传便于界面/日志说清「≥ N 轮才算过期」） */
  readonly threshold: number;
  /** 观测到的最大尾部连续未落地轮数（含未达阈值的；最近一轮干净 = 0） */
  readonly maxRounds: number;
}

/** 判定结果。 */
export interface BaselineStaleness {
  /**
   * `true` = 基线过期（本轮「跟随远端删除」不可信）；
   * `false` = 已证明没过期；
   * `undefined` = **未知**（读不到输入 / 轮次不足以证明干净）—— 绝不当作「没问题」。
   */
  readonly stale: boolean | undefined;
  /** 达到阈值的分区，按轮数降序、id 升序（顺序稳定，便于测试与台账比对）。 */
  readonly sections: readonly StaleSection[];
  readonly summary: BaselineStalenessSummary;
}

/**
 * 判定基线是否过期。
 *
 * 纯函数：不读盘、不写盘、不改入参。
 */
export function evaluateBaselineStaleness(input: BaselineStalenessInput): BaselineStaleness {
  const rounds = collectRounds(input);
  if (rounds.length === 0) return decide('unknown', [], 0, 0);
  const trailing = trailingUnlandedRounds(rounds);
  const sections = [...trailing.entries()]
    .filter(([, count]) => count >= BASELINE_STALE_MIN_ROUNDS)
    .map(([id, count]): StaleSection => ({ id, rounds: count }))
    .sort((a, b) => (a.rounds !== b.rounds ? b.rounds - a.rounds : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const maxRounds = trailing.size === 0 ? 0 : Math.max(...trailing.values());
  if (sections.length > 0) return decide('stale', sections, maxRounds, rounds.length);
  // 没到阈值：只有在「窗口够长」或「最近一轮就干净」时才算证明。否则是**未知** ——
  // 窗口比阈值短且里面有未落地分区时，无法区分「这是第一轮」与「历史上还有，只是没观测到」。
  const proven = maxRounds === 0 || rounds.length >= BASELINE_STALE_MIN_ROUNDS;
  return decide(proven ? 'fresh' : 'unknown', [], maxRounds, rounds.length);
}

/**
 * 整理出参与判定的轮次（每轮 = 已归一化的分区清单）。
 *
 * 归一化复用 `unlanded.ts` 的 `normalizeUnlandedSections`（去空、去重、排序）：判定和记账必须
 * 认同一份口径，否则人工编辑过的 `sync-state.json` 会让两边数出不同的轮数。
 */
function collectRounds(input: BaselineStalenessInput): SectionId[][] {
  const list = input.rounds;
  if (Array.isArray(list) && list.length > 0) {
    return list.map((round) => normalizeUnlandedSections(round.unlandedSections));
  }
  if (input.state !== undefined && input.state !== null) {
    return [normalizeUnlandedSections(input.state.unlandedSections)];
  }
  return [];
}

/**
 * 每个分区**从最近一轮往前**连续未落地的轮数。
 *
 * 只统计「最近一轮就在里面」的分区：中间断一轮，该分区的计数就定稿并在候选里出局（后面再出现也
 * 不复活）。少了这条，历史上零散出现过的分区会被累加成一个假的连续段，反而把噪声报成过期。
 */
function trailingUnlandedRounds(rounds: readonly SectionId[][]): Map<SectionId, number> {
  const result = new Map<SectionId, number>();
  const live = new Set<SectionId>(rounds[rounds.length - 1] ?? []);
  for (const id of live) result.set(id, 1);
  for (let i = rounds.length - 2; i >= 0; i--) {
    const ids = new Set<SectionId>(rounds[i] ?? []);
    for (const id of [...live]) {
      if (ids.has(id)) result.set(id, (result.get(id) ?? 0) + 1);
      else live.delete(id);
    }
  }
  return result;
}

/** 统一出口：保证三档的 summary 字段形状一致（少一个字段就会让调用方各写一套 fallback）。 */
function decide(
  status: BaselineStalenessSummary['status'],
  sections: readonly StaleSection[],
  maxRounds: number,
  roundCount: number,
): BaselineStaleness {
  return {
    stale: status === 'stale' ? true : status === 'fresh' ? false : undefined,
    sections,
    summary: { status, rounds: roundCount, threshold: BASELINE_STALE_MIN_ROUNDS, maxRounds },
  };
}
