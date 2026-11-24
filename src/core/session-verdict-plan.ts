/**
 * P3 的落点：把逐条比对结论标到**具体计划项**上（键空间对齐见 import-planning 的 sessionUnitLookup）。
 *
 * 为什么独立于 session-analyze：那是「分析期」（读包、解码、算差异），这里是「计划期」
 * （只读 planItems、只写展示字段），职责不同、测试面也不同。
 *
 * 标记基本上是纯附加字段：不改 kind、不拦执行 —— 它只回答「这条导入会覆盖掉本机多少新内容」，
 * 决策仍归用户（本插件的导入是「以包为准」，没有只追加模式）。
 *
 * **唯一的例外（D6）**：会话日志在导出侧会被重打包（首帧逐字节原样、其余帧合并成大帧），包内字节
 * 因此与本机不同，但事件逐条一致。这时文件哈希判等必然判「冲突」，用户会看到一条实际什么都不写的
 * 冲突项。判据 = 比对结论 `identical` + 计划项是 sessions 的 Conflict + 两侧都没有单边领先的事件条数
 * （包比本机多 / 本机比包多都是 0）→ 改判 `Skip`（不写入任何内容），并把描述换成「本机已一致」。
 * 三重守卫缺一不可：单边领先说明内容确实不同，`Error`（保留命名空间等）与其它分区不得被这条规则碰到。
 * 改动只发生在展示层与「要不要执行」上：`sessionVerdict` 标记保留，用户仍看得见比对结论。
 */
import { sessionUnitLookup } from './import-planning.ts';
import type { MsgFunc } from './msg-types.ts';
import type { PlanItem, SessionCompareRow } from './types.ts';

/** 返回被改判成 Skip 的条数（供调用方/测试核对，不参与任何计数口径）。 */
export function markSessionVerdicts(
  planItems: readonly PlanItem[],
  rows: readonly SessionCompareRow[],
  msg: MsgFunc,
): number {
  if (rows.length === 0) return 0;
  const byUnit = new Map(rows.map((row) => [row.unitId, row]));
  let identicalSkipped = 0;
  for (const item of planItems) {
    const row = sessionUnitLookup(byUnit, item.unitId ?? item.id);
    if (row === undefined) continue;
    item.sessionVerdict = {
      verdict: row.verdict,
      packEvents: row.packEvents,
      localEvents: row.localEvents,
      ...(row.localAheadBy === undefined ? {} : { localAheadBy: row.localAheadBy }),
      ...(row.packAheadBy === undefined ? {} : { packAheadBy: row.packAheadBy }),
    };
    // D6 改判：重打包过的会话日志「字节不同、事件一致」⇒ 这条不会写入任何内容
    if (
      row.verdict === 'identical'
      && item.kind === 'Conflict'
      && item.adapter === 'sessions'
      && (row.packAheadBy ?? 0) === 0
      && (row.localAheadBy ?? 0) === 0
    ) {
      item.kind = 'Skip';
      item.target = undefined;
      item.severity = 'info';
      item.formatUnsupported = undefined;
      item.description = msg('import.sessionIdentical');
      identicalSkipped += 1;
    }
    // 只降显示级别，绝不复原已被阻断的项：SEC-05 在 analyzeBundle 期已把表外条目设成
    // severity:'error' + kind:'Error'，无条件覆盖会把「为什么不导」的红色警示降成普通警告。
    if ((row.verdict === 'localAhead' || row.verdict === 'diverged') && item.kind !== 'Error') {
      item.severity = 'warning';
    }
  }
  return identicalSkipped;
}
