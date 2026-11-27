/**
 * 导入预览页的三分法视图（计划 §3p.1）—— 纯函数，零 IO。
 *
 * 三分法（适配器已经定过性，**这里不重新判**，只翻译成界面事实）：
 *  ① `kind:'Error'`：结构上不可写（撞 key / 越 home / 非法名 / 超长 / 链接出界）或敏感文件
 *     （私钥 / 凭据）。适配器在 `analyzeImport` 里已把它们标成 Error，执行侧也永不放行 ——
 *     界面上它们只能**被看见**，不提供任何可写入的开关。
 *  ② （历史兜底）`kind:'Conflict'` + `severity:'error'`：可写但危险（`BOOT_CRITICAL_RELS`、`cordis.patch.yml`、
 *     `.env*`、`.npmrc`、私钥、含 scripts 的插件清单、可执行脚本）。缺省**跳过**，改成写入必须
 *     逐项在 ConfirmDialog 里确认（`r17-view` 的批量面已由 `ConflictCollector.batchEligible` 排除）。
 *     **2026-11-27 起宿主不再产出这类项**：`src/adapters/extras.ts` 的 plan 侧把危险目标降级成
 *     `Update`/`Create` + `severity:'warning'`，写侧也没有第二道确认门。本模块的 `dangerConflicts()`
 *     因此在正常流程里恒为空；保留判定只为让升级前生成、仍留在持久化状态里的旧计划按原样逐项确认，
 *     不静默放行。新代码不要依赖它来拦危险目标。
 *  ③ 其余冲突：目标机已有内容，可批量决策 —— 不在本模块的职责内（`ConflictList` 已覆盖）。
 *
 * 为什么分组判定放这里：组件只装配；「哪些项永不写 / 哪些必须逐项确认」是可单测的判定，
 * 且必须与 `src/core/import-gaps.ts` 的分组逐条一致（`import-extras-view.test.ts` 用 parity
 * 断言钉住 `(kind, code)` 序列）。
 */
import { BOOT_CRITICAL_RELS } from '../core/boot-paths.ts'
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
   ② 危险冲突（Conflict + severity:'error'）—— 缺省跳过、逐项确认
   ---------------------------------------------------------------------------------- */

/** 一个危险目标（缺省不写；改成写入需在 ConfirmDialog 里逐项采纳） */
export interface DangerConflictView {
  itemId: string
  section: SectionId
  /** 目标 home 相对路径（危险目标的判据就落在这条路径上） */
  path: string
  /** 宿主已本地化的原因文本（渲染前过 `redact()`） */
  description: string
  /**
   * 是否启动关键文件（`BOOT_CRITICAL_RELS`：settings / cordis.patch / 凭据）。
   * 弹窗文案据此分开说：「按原样写入、重启后生效」vs「下次启动或安装时会被执行」。
   */
  bootCritical: boolean
}

/** 计划里的危险目标（缺省跳过面）。 */
export function dangerConflicts(plan: ImportPlan | null | undefined): DangerConflictView[] {
  if (plan === null || plan === undefined) return []
  const out: DangerConflictView[] = []
  for (const item of plan.items) {
    if (item.kind !== 'Conflict' || item.severity !== 'error') continue
    const ref = item.target?.ref
    if (ref === undefined || ref === '') continue
    out.push({
      itemId: item.id,
      section: item.adapter,
      path: ref,
      description: item.description,
      bootCritical: BOOT_CRITICAL_RELS.includes(ref),
    })
  }
  return out
}

/**
 * 危险目标的缺省决策（**跳过**）。
 *
 * 为什么要显式落一条 `keepCurrent` 而不是「留空」：冲突页的「下一步」以 `hasUnresolved`
 * 为闸门，留空 = 用户必须为每个危险项点一下才知道它被跳过了；而计划 §3p.1 的口径是
 * 「缺省不写」（用户什么都不做 = 安全的那一边）。显式跳过同时让选择器 footer 的
 * 「将变更 N 项」与真正写入的项一致。
 */
export function defaultDangerResolutions(plan: ImportPlan | null | undefined): Record<string, 'keepCurrent'> {
  const out: Record<string, 'keepCurrent'> = {}
  for (const view of dangerConflicts(plan)) out[view.itemId] = 'keepCurrent'
  return out
}

/** 待确认的采纳（用户已选「使用备份」但还没在弹窗里放行的危险项）。 */
export function pendingDangerAdoptions(
  views: readonly DangerConflictView[],
  resolutionOf: (itemId: string) => string | null,
  confirmed: ReadonlySet<string>,
): DangerConflictView[] {
  return views.filter((v) => resolutionOf(v.itemId) === 'useImported' && !confirmed.has(v.itemId))
}

/** 弹窗里逐条采纳的结果：勾上的保留写入、没勾的退回跳过（计划 §3j 的行内 Checkbox）。 */
export interface DangerAdoption {
  itemId: string
  checked: boolean
}

export interface DangerAdoptionOutcome {
  /** 放行的危险项（检测过的写入面） */
  adopted: string[]
  /** 退回跳过的危险项 */
  reverted: string[]
}

/** 把弹窗里的勾选结果切成「放行 / 退回」两组（纯函数，组件据此调 `collector.resolve`）。 */
export function resolveDangerAdoptions(adoptions: readonly DangerAdoption[]): DangerAdoptionOutcome {
  const adopted: string[] = []
  const reverted: string[] = []
  for (const a of adoptions) (a.checked ? adopted : reverted).push(a.itemId)
  return { adopted, reverted }
}
