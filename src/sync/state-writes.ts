/**
 * sync-state.json 的**定向写入**（ADV-2 / A-3）：读最新盘面 → 只覆盖点名的那几个键 → 写回。
 *
 * 为什么需要：`saveSyncState` 是整份盲写。谁若「先 load 一份旧状态、改完再整份 save」，就会把别的
 * 写者在这期间落盘的键（`pendingMerge` / `sections` / `lastSyncAt` / `lastSnapshotId` …）一起抹掉
 * （对抗实测 PROBE-A-8-LOST-UPDATE：待裁决记录与未落地清单被整份覆盖；PROBE-B-3 同族）。
 *
 * 三道纪律：
 *  1. **写前重读**：`mutate` 拿到的是**链内刚读回来**的状态，只回传本写者负责的键；其余键一律从
 *     这份重读结果原样带走 —— 不是「记忆里的那份」；
 *  2. **`sections` 是条目级增量**（`SectionEntryPatch`）：写入侧与 `latest.sections` 合并，
 *     调用方**拿不到**整份替换的入口（类型上就写不出「拿陈旧快照覆盖基线表」）;
 *  3. **进程内串行**：同一进程的 state 写入排成一条 promise 链，两笔定向写不会交叠。
 *     **不做跨进程文件锁**（跨进程互斥属于 #157，本文件不冒充跨进程保证）；**不走这条链的写者**
 *     （`sync-state.ts` 的 `resolveDeviceIdentity` 首写 deviceId）仍然是与链并发的盲写，见报告遗留项。
 */
import { loadSyncState, saveSyncState } from './sync-state.ts';
import type { PendingMerge, SectionHashes, SyncSectionState, SyncState } from './sync-state.ts';
import type { SnapshotFs } from './fs.ts';
import type { MsgFunc } from '../core/messages.ts';
import type { SectionId } from '../schema/types.ts';

/** 只碰状态文件的依赖（与 `apply-accounting.ts` 的 `StateStoreDeps` 同形）。 */
export interface StateWriteDeps {
  stateDir: string
  fsx: SnapshotFs
  msg: MsgFunc
}

/**
 * 基线 hash 表的**条目级增量**：只 upsert 点名的分区键，未点名的键由链内 `latest.sections` 带走。
 *
 * 这不是 `SyncState['sections']` 的别名，故意的：类型上不给「整份表替换」的形状，
 * 调用方就不可能把手里那份陈旧快照写回去（要抹掉别人的分区键，只能显式点出那些键）。
 */
export type SectionEntryPatch = Readonly<Partial<Record<SectionId, SyncSectionState>>>

/**
 * 定向更新**只允许**改这些键；其余键（schemaVersion / deviceId / deviceName）由重读结果原样带走。
 *
 * 键集 = 「三个曾经盲写的写者实际需要写的全部字段」的并集，逐键标注谁在写：
 * 每一行都对应至少一处真实写入，不放任何当前没人写的键（`deviceId` / `deviceName` 归
 * `resolveDeviceIdentity`，本文件不收 —— 收进来就等于允许两条写者抢同一字段）。
 */
export interface MutableStateKeys {
  /** `apply-accounting.ts`：`markApplyingSections` / `clearApplyingSections` / `convergeApplyingResidue` */
  applyingSections?: SectionId[] | undefined
  /** `unlanded.ts`：`recordUnlandedAfterApply`；`apply-accounting.ts`：`convergeApplyingResidue` 的未落地侧 */
  unlandedSections?: SectionId[] | undefined
  /**
   * issue #178：`apply-accounting.ts` 的 `nextUnlandedRounds`（本轮仍未落地 ⇒ +1、干净落地 ⇒
   * `undefined` 删键）。**只此一个写者** —— 轮数是「连续未落地」的唯一证据，多一个写者就会
   * 出现两条互相覆盖的计数。
   */
  unlandedRounds?: Partial<Record<SectionId, number>> | undefined
  /** `pending-merge.ts`：`writeMergeBaseline` / `recordPendingMerge`（undefined = 清空）；`baseline-record.ts` 的 `opts.pendingMerge` */
  pendingMerge?: PendingMerge | undefined
  /** `baseline-record.ts`（本轮分区的基线 hash）/ `baseline-heal.ts`（被收养快照自带的 hash）—— 条目级增量 */
  sections?: SectionEntryPatch
  /** `pending-merge.ts` 的 `advanceRemoteId`；`baseline-record.ts` 每次记基线 */
  lastSyncAt?: string
  /** `pending-merge.ts` 的 `advanceRemoteId`；`baseline-record.ts`；`baseline-heal.ts`（收养孤儿头） */
  lastSnapshotId?: string
  /** `baseline-record.ts`（无本地副本时写 `''`）/ `baseline-heal.ts`（本机真有该副本才指过去） */
  ancestorId?: string
  /** `baseline-record.ts` / `baseline-heal.ts`：通道身份 */
  transport?: { type: string; ref: string }
  /** `baseline-record.ts`（G-44 远端观测，指针变了却拿不到观测 ⇒ 删除）/ `baseline-heal.ts`（被收养快照自身观测） */
  lastRemoteSections?: SectionHashes | undefined
  /** P1-5：`baseline-record.ts` 只在调用方明确提供时覆盖 */
  sessionUnits?: string[]
  /** P1-5：`baseline-record.ts` 只在调用方明确提供时覆盖 */
  deletedSessions?: string[]
}

/**
 * 允许「写 undefined 即删键」的键（`Object.hasOwn` 命中才生效：缺席 ≠ 清空）。
 *
 * 只有可选字段能删；`sections` 不在此列 —— 它是增量，删整表既没有语义也没有入口。
 */
const DELETABLE_KEYS = ['applyingSections', 'unlandedSections', 'unlandedRounds', 'pendingMerge', 'lastRemoteSections'] as const

/** 键序无关的规范化 JSON（只用于「这次改动是否真的改了值」的判等，不做 hash）。 */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of Object.keys(obj).sort()) {
      if (obj[key] === undefined) continue; // 与 JSON.stringify 同口径：undefined 成员不落盘
      parts.push(`${JSON.stringify(key)}:${stableJson(obj[key])}`);
    }
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * 落盘的**键序**（唯一一份）。为什么需要：`loadSyncState` 是按固定顺序重建对象的，而「先有
 * transport 再记 lastRemoteSections」这类历史写入顺序会让同一份值在盘上出现两种键序 —— 读侧
 * 无差别，却让「失败时基线逐字节不变」这类断言变成纯噪音。走本文件的写者一律按这份顺序序列化，
 * 于是 `load → save` 成为不动点（幂等），值与历史无关。
 */
const KEY_ORDER = [
  'schemaVersion', 'lastSyncAt', 'sessionUnits', 'deletedSessions', 'sections', 'ancestorId',
  'lastSnapshotId', 'deviceId', 'deviceName', 'pendingMerge', 'unlandedSections', 'unlandedRounds', 'applyingSections',
  'lastRemoteSections', 'transport',
] as const satisfies readonly (keyof SyncState)[];

/** 按 `KEY_ORDER` 重排（清单外的未来字段按名字稳定追加，一个都不丢）。 */
function orderedState(state: SyncState): SyncState {
  const out: Partial<SyncState> = {};
  const placed = new Set<string>();
  const copy = <K extends keyof SyncState>(key: K): void => {
    const value = state[key];
    if (value === undefined) return;
    out[key] = value;
    placed.add(key as string);
  };
  for (const key of KEY_ORDER) copy(key);
  for (const key of Object.keys(state).sort() as (keyof SyncState)[]) {
    if (!placed.has(key as string)) copy(key);
  }
  return out as SyncState;
}

/** 进程内写链（模块级）：前一笔失败不阻断后一笔，错误只传播给各自的调用方。 */
let queue: Promise<unknown> = Promise.resolve();

/** 把一次 state 写排进进程内串行链，返回这一次自己的结果。 */
export function serializeStateWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.then(() => undefined, () => undefined);
  return run;
}

/**
 * 读最新盘面 → `mutate` 只回传允许改的键 → 写回整份。
 *
 * 返回写回后的状态；写盘失败**照常抛错**（降级成 warning 是调用方的决定 —— 见
 * `convergeApplyingResidue` 的 A-5 分支，那里必须保住「结构化返回」）。
 * `undefined` = 删键（仅 `DELETABLE_KEYS`）：`saveSyncState` 的 `withoutEmptyLists` 再把空数组
 * 当空集省略，盘上一种形状。
 */
export async function updateSyncStateKeys(
  deps: StateWriteDeps,
  mutate: (latest: SyncState) => Promise<MutableStateKeys> | MutableStateKeys,
): Promise<SyncState> {
  return serializeStateWrite(async () => {
    const latest = await loadSyncState(deps.stateDir, deps.fsx, deps.msg);
    const patch = await mutate(latest);
    // 空 patch = mutate 明确表示「盘面已经是这个样子」：不写盘（R-1 用它保住既有语义 ——
    // `recordUnlandedAfterApply` 在清单没变时必须逐字节不动那份文件）。
    if (Object.keys(patch).length === 0) return latest;
    const { sections: sectionEntries, ...scalars } = patch;
    const next: SyncState = { ...latest, ...scalars };
    // 只在 mutate **真的点名**了这个键时按 undefined 删键：缺席 ≠ 清空（否则一次「只摘 applying」
    // 的定向更新会把刚记下的 unlandedSections 顺手删掉 —— 等价于把记账吞了）。
    for (const key of DELETABLE_KEYS) {
      if (Object.hasOwn(scalars, key) && scalars[key] === undefined) delete next[key];
    }
    // 基线 hash 表**只做条目级 upsert**：latest 里没被本轮点名的分区键原样留下
    // （调用方的 sections 是「本轮观测」，不是「整份基线现状」）。
    if (sectionEntries !== undefined) next.sections = { ...latest.sections, ...sectionEntries };
    // 值没变就不写盘：一次「其实什么都没改」的定向写若落盘，会把文件里无关的键序（历史写入顺序）
    // 整体重排 —— 对读侧无意义，却让「失败时基线逐字节不变」这类断言变成噪音，还平白多开一次
    // 半写窗口。判等用键序无关的规范化 JSON（`sections` 里各分区的 key 顺序同样不影响语义）。
    if (stableJson(next) === stableJson(latest)) return latest;
    await saveSyncState(deps.stateDir, orderedState(next), deps.fsx);
    return next;
  });
}
