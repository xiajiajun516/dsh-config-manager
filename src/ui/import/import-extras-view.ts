/**
 * 导入预览页的三分法视图（计划 §3p.1）—— 纯函数，零 IO。
 *
 * 三分法（适配器已经定过性，**这里不重新判**，只翻译成界面事实）：
 *  ① `kind:'Error'`：结构上不可写（撞 key / 越 home / 非法名 / 超长 / 链接出界）或敏感文件
 *     （私钥 / 凭据）。适配器在 `analyzeImport` 里已把它们标成 Error，执行侧也永不放行 ——
 *     界面上它们只能**被看见**，不提供任何可写入的开关。
 *  ② 危险目标（写了会改启动行为 / 会被执行）：`kind:'Conflict'` + `severity:'error'`，**可决策** ——
 *     决策页把它们单独成组（`conflict-groups.ts` 的 `danger` 组，标题「包含可执行文件」）放在最后，
 *     行内逐项选「保留当前 / 使用备份」；组内与顶部的批量按钮都由**用户显式点击**才写成逐项
 *     resolution（`decidedBy:'item'`），不靠 `strategy:'replace'` 隐式放行。本模块不参与这一类，
 *     只由适配器定性 + `ConflictList` 渲染。
 *  ③ 其余冲突：目标机已有内容，可批量决策 —— 不在本模块的职责内（`ConflictList` 已覆盖）。
 *
 * 旧计划兼容（2026-11-28）：上一版（2026-11-27）把危险目标降级成 `Update` + `warning` 并写进
 * 持久化状态；本模块**不反向升级**（认不出、也不该猜「当初是不是危险目标」）。那批项留在计划里当
 * 普通覆盖项，但写侧现在只认逐项 `useImported`（`adapters/extras/extras.ts` 的 `overwriteRequested`），
 * 因此它们会得到「未获逐项确认，本次未写入」而不是被静默覆盖 —— 重新生成一次计划即可拿到可决策项。
 *
 * 为什么分组判定放这里：组件只装配；「哪些项永不写」是可单测的判定，且必须与
 * `src/core/import-gaps.ts` 的分组逐条一致（`import-extras-view.test.ts` 用 parity 断言钉住
 * `(kind, code)` 序列）。
 */
import type { ImportPlan, PlanItem } from '../../core/types.ts'
import type { SectionId } from '../../schema/types.ts'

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
