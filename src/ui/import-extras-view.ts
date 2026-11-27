/**
 * 导入预览页的三分法视图（计划 §3p.1）—— 纯函数，零 IO。
 *
 * 三分法（适配器已经定过性，**这里不重新判**，只翻译成界面事实）：
 *  ① `kind:'Error'`：结构上不可写（撞 key / 越 home / 非法名 / 超长 / 链接出界）或敏感文件
 *     （私钥 / 凭据）。适配器在 `analyzeImport` 里已把它们标成 Error，执行侧也永不放行 ——
 *     界面上它们只能**被看见**，不提供任何可写入的开关。
 *  ② （已移除）`kind:'Conflict'` + `severity:'error'` 的危险目标不再要求逐项确认：宿主 2026-11-27 起
 *     把它们降级成 `Create`/`Update` + `severity:'warning'`（`core.extras.dangerousTargetNotice`），写侧
 *     也没有第二道确认门。旧计划里残留的这类项由 `normalizeLegacyDangerItems()` 就地归一成覆盖项，
 *     冲突页不会再弹「逐项确认」。
 *  ③ 其余冲突：目标机已有内容，可批量决策 —— 不在本模块的职责内（`ConflictList` 已覆盖）。
 *
 * 为什么分组判定放这里：组件只装配；「哪些项永不写」「旧计划里的危险目标怎么归一」是可单测的
 * 判定，且必须与 `src/core/import-gaps.ts` 的分组逐条一致（`import-extras-view.test.ts` 用 parity
 * 断言钉住 `(kind, code)` 序列）。
 */
import type { ImportPlan, PlanItem } from '../core/types.ts'
import type { SectionId } from '../schema/types.ts'

/* ----------------------------------------------------------------------------------
   ① 只读项（kind:'Error'）
   ---------------------------------------------------------------------------------- */

/** 只读项的不可写原因（界面按码取字典，禁渲染裸枚举） */
export type ReadOnlyReason =
  /** 计划期就判定的结构问题（撞 key / 越界 / 非法名 / 超长 / 链接出界） */
  | 'unwritable'
  /** 整文件即秘密（私钥 / 凭据 / `.env`）—— 任何决议都不写 */
  | 'sensitive'

/** 一条「只展示、永不可写」的计划项 */
export interface ReadOnlyPlanItemView {
  itemId: string
  section: SectionId
  /** 目标 home 相对路径（结构问题可能没有 ref：那时界面只显示宿主给的原因文本） */
  path?: string
  reason: ReadOnlyReason
  /** 宿主已本地化的原因文本（组件渲染前仍要过 `redact()`） */
  description: string
}

/**
 * `extras` 的 Error 项分两类，判据来自**适配器的产出形状**，不重算规则：
 *  - 结构问题：`target` 缺省（路径本身不合法，`utils/paths.ts` 的围栏拒了它，没有可写的 ref）；
 *  - 敏感文件：`target.ref` 存在（路径合法、但整文件即秘密）。
 *
 * 非 `extras` 分区的 Error 项一律按「结构不可写」看待：它们同样永不进盘（执行侧拦），
 * 差别只在原因文案，而 `buildImportGaps` 对它们产的是同一个桶（`skipped`），分桶口径一致。
 */
function readOnlyReasonOf(item: PlanItem): ReadOnlyReason {
  if (item.adapter !== 'extras') return 'unwritable'
  const ref = item.target?.ref
  return ref !== undefined && ref !== '' ? 'sensitive' : 'unwritable'
}

/**
 * 只读项在界面上的那一行文本：有路径用路径，没有就退回宿主给的描述（结构问题没有 ref）。
 *
 * 单独成函数是为了让渲染点只有**一处** `redact()` 包装（源码守卫按渲染点登记，
 * 见 `src/client/common/plan-text-redaction.test.ts` 的 import-extras-readonly-text）。
 */
export function readOnlyItemText(item: ReadOnlyPlanItemView): string {
  return item.path === undefined ? item.description : item.path
}

/** 计划里「只展示、永不可写」的项（`kind:'Error'`；顺序保持计划顺序）。 */
export function readOnlyPlanItems(plan: ImportPlan | null | undefined): ReadOnlyPlanItemView[] {
  if (plan === null || plan === undefined) return []
  const out: ReadOnlyPlanItemView[] = []
  for (const item of plan.items) {
    if (item.kind !== 'Error') continue
    const ref = item.target?.ref
    out.push({
      itemId: item.id,
      section: item.adapter,
      ...(ref !== undefined && ref !== '' ? { path: ref } : {}),
      reason: readOnlyReasonOf(item),
      description: item.description,
    })
  }
  return out
}

/* ----------------------------------------------------------------------------------
   ② 旧计划的危险目标 —— 直接按覆盖处理，不再逐项确认
   ---------------------------------------------------------------------------------- */

/**
 * 把「升级前生成的计划」里 extras 的危险目标归一成普通覆盖项（纯函数，返回新对象，零 IO）。
 *
 * 2026-11-27 起宿主不再产出 `Conflict` + `severity:'error'` 的 extras 项：`src/adapters/extras.ts`
 * 已把危险目标降级成 `Create`/`Update` + `warning`，写侧也没有第二道确认门。但**旧计划**仍可能留在
 * 持久化状态里（刷新前拿到的 plan、上一版插件写进 run-store 的副本），那批项会让冲突页要求逐项确认。
 *
 * 归一规则：`adapter==='extras'` 且 `kind==='Conflict'` 且 `severity==='error'` →
 * `kind:'Update'`、`severity:'warning'`、`conflict: undefined` ⇒ 与宿主新口径一致：按备份内容覆盖。
 *
 * 敏感文件名（`kind:'Error'`）**不动**：那是「任何决议都不写」的只读项，不是危险目标。
 */
export function normalizeLegacyDangerItems(plan: ImportPlan): ImportPlan;
export function normalizeLegacyDangerItems(plan: null | undefined): null;
export function normalizeLegacyDangerItems(plan: ImportPlan | null | undefined): ImportPlan | null;
export function normalizeLegacyDangerItems(plan: ImportPlan | null | undefined): ImportPlan | null {
  if (plan === null || plan === undefined) return null
  let touched = false
  const items = plan.items.map((item) => {
    if (item.adapter !== 'extras') return item
    if (item.kind !== 'Conflict' || item.severity !== 'error') return item
    touched = true
    return { ...item, kind: 'Update' as const, severity: 'warning' as const, conflict: undefined }
  })
  return touched ? { ...plan, items } : plan
}
