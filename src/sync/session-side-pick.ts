/**
 * 「会话分区整侧落地」的损失量化。
 *
 * 背景（审计 F2 / M4）：`sessions` 是文件类分区，逐文件三方合并只在「同一份日志双侧都改」
 * 时才有意义 —— zstd 日志被判 binary，明文日志判 both-modified，两种情况都拿不到 merged，
 * 于是 `mergeSectionTriple` 把整个分区判成 conflict，用户只能选 `useRemote` 或 `keepLocal`，
 * 落地时**整侧取**。另一侧在这次同步里新增的消息就此消失，而报告只写「已按远端落地 /
 * 已保留本机」—— 丢了多少条、丢了哪个会话，一个字都没有。
 *
 * 这个模块只做一件事：整侧落地之后，算出「另一侧有多少事件没进最终字节」并交给报告。
 * 它不参与决策、不改字节、不写盘 —— 决策面已经定型（conflict → 用户选侧），这里补的是
 * **可见性**：让「静默丢消息」变成「明说丢了 N 条」。
 *
 * 口径与导入侧的逐条比对（`src/core/session-compare.ts`）一致：一行 = 一个事件，首帧
 * （header）也计入；两侧只在公共前缀之后开始算「多出来的条数」。
 */
import { compareEventStreams } from '../core/session-compare.ts';
import type { MsgFunc } from '../core/msg-types.ts';
import { iterateCanonicalLines } from '../core/session-stream.ts';
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';

export interface SessionSidePick {
  /** 最终落地的哪一侧（另一侧的内容被丢弃） */
  kept: 'remote' | 'local';
  /** 有内容被丢弃的会话单元数 */
  units: number;
  /** 被丢弃的事件条数（含首帧；解不出的日志计 0，绝不猜） */
  discardedEvents: number;
  /** 首个有丢弃的单元（报告里指名用；无丢弃时为空串） */
  sample: string;
}

/** 会话单元 = 相对路径前两段（`<projectKey>/<sessionId>/<file>`）。 */
function unitOf(relativePath: string): string {
  return relativePath
    .replace(/\\/g, '/')
    .split('/')
    .slice(0, 2)
    .join('/');
}

function byPath(section: FilesSection | undefined): Map<string, Uint8Array> {
  const map = new Map<string, Uint8Array>();
  for (const file of section?.files ?? []) {
    if (typeof file.relativePath !== 'string' || file.relativePath === '') continue;
    map.set(file.relativePath.replace(/\\/g, '/'), file.data);
  }
  return map;
}

/**
 * 算出「整侧落地」丢掉了另一侧的多少内容。
 *
 * `kept` 必须与真正落地的决策一致（`useRemote` → 'remote'，`keepLocal` → 'local'）：
 * 报错侧等于报错损失，比不报更坏。
 *
 * 只统计**双侧都有该文件**且内容不同的日志。只在丢弃侧存在的日志不计：那是删除传播
 * （`useRemote` 跟着远端删掉本机文件），不是「整侧取」造成的覆盖，混在一起会让报告把
 * 删除说成覆盖。
 */
export function summarizeSessionSidePick(
  kept: 'remote' | 'local',
  local: FilesSection | undefined,
  remote: FilesSection | undefined,
): SessionSidePick {
  const localFiles = byPath(local);
  const remoteFiles = byPath(remote);
  const discarded = kept === 'remote' ? localFiles : remoteFiles;
  const winner = kept === 'remote' ? remoteFiles : localFiles;
  const units = new Set<string>();
  let discardedEvents = 0;
  let sample = '';

  for (const [relativePath, bytes] of discarded) {
    const winnerBytes = winner.get(relativePath);
    if (winnerBytes === undefined) continue;
    let lost = 0;
    try {
      const winnerLines = [...iterateCanonicalLines(winnerBytes)];
      const discardedLines = [...iterateCanonicalLines(bytes)];
      // 最终落盘的是 winner：丢掉的条数 = discarded 比 winner 多出来的那部分。
      // compareEventStreams(pack, local) 里 packAheadBy 归第一个参数 —— 谁放在 pack 位
      // 谁就是「多出来」的一方。
      const diff = kept === 'remote'
        ? compareEventStreams(winnerLines, discardedLines)
        : compareEventStreams(discardedLines, winnerLines);
      lost = kept === 'remote' ? diff.localAheadBy : diff.packAheadBy;
    } catch {
      // 任一侧解不出（容器损坏 / 缺 zstd 能力）：至少如实说「这些单元内容不同」，条数不编
      units.add(unitOf(relativePath));
      if (sample === '') sample = unitOf(relativePath);
      continue;
    }
    if (lost > 0) {
      discardedEvents += lost;
      units.add(unitOf(relativePath));
      if (sample === '') sample = unitOf(relativePath);
    }
  }

  return { kept, units: units.size, discardedEvents, sample };
}

/**
 * 从真正落地的计划项里读出「会话分区取了哪一侧」；没取侧（跳过 / 待裁决 / 三方合并成功）
 * 返回 null。用落地结果反推而不是在决策循环里记变量：两者一旦不同步，报告就会指错侧。
 */
export function sessionSideOf(
  applied: readonly { id: SectionId; decision: string }[],
): 'remote' | 'local' | null {
  const sessionRow = applied.find((row) => row.id === 'sessions');
  if (sessionRow === undefined) return null;
  if (sessionRow.decision === 'useRemote') return 'remote';
  if (sessionRow.decision === 'keepLocal') return 'local';
  return null;
}

/**
 * 整侧落地的损失告警：没有丢弃就返回 null（不制造噪声），有丢弃就把条数与单元名说出来。
 * 取不到两侧载荷（例如 lastMergeInputs 已失效）时不猜 —— 报不了就不报，绝不编数字。
 */
export function sessionSidePickNote(
  kept: 'remote' | 'local' | null,
  local: SectionData | undefined,
  remote: SectionData | undefined,
  msg: MsgFunc,
): string | null {
  if (kept === null) return null;
  const asFiles = (data: SectionData | undefined): FilesSection | undefined => {
    if (data === undefined || data === null || typeof data !== 'object') return undefined;
    return Array.isArray((data as FilesSection).files) ? (data as FilesSection) : undefined;
  };
  const localSessions = asFiles(local);
  const remoteSessions = asFiles(remote);
  if (localSessions === undefined || remoteSessions === undefined) return null;
  const pick = summarizeSessionSidePick(kept, localSessions, remoteSessions);
  if (pick.units === 0 && pick.discardedEvents === 0) return null;
  return msg('sync.sessionsSidePickDiscard', {
    kept,
    units: String(pick.units),
    discardedEvents: String(pick.discardedEvents),
    sample: pick.sample,
  });
}
