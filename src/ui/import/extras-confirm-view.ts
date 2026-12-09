/**
 * 导出侧「一次勾选 = 授权一整棵顶层目录」的判定（计划 §3j / RT16-6）—— 纯函数，零 IO。
 *
 * 为什么需要：`extras` 分区的单元是 **home 顶层条目**，一个目录单元就是它底下的整棵树。
 * 用户在内容选择器里勾一下复选框，等于把这一整棵目录（可能上万文件 / 上百 MB）写进备份包里。
 * 适配器只在**能判定**时挂 `needsConfirm:{fileCount,sizeBytes}`（`adapters/extras/extras.ts` 的
 * `EXTRAS_UNIT_CONFIRM` 阈值：>200 文件 或 >50 MiB），**弹不弹窗是视图层的事**（S8/S9，
 * `ExportUnit` 的字段注释里写死了这条分工）。因此判定落在这里，组件只负责装配 ConfirmDialog。
 *
 * 口径（与选择模型的勾选语义同一份）：
 *  - 选中 = 分区在 `selection.sections` 里 **且** 单元 id 不在 `selection.excluded` 里；
 *  - 只看 prev → next 之间**新变成选中**的单元 —— 已经勾着的整树单元不该在后续每次点击里
 *    反复弹窗（用户改别的分区时也不打扰）；
 *  - 没有 `needsConfirm` 的单元一律不弹（小目录一次勾选就是一次勾选，别把确认做成噪音）。
 */
import type { SectionId } from '../../schema/types.ts'
import type { Selection, SelectionSection } from '../selection/selection-model.ts'

/** 一个「需要一次性授权整棵树」的单元（弹窗按它列清单） */
export interface ExtrasConfirmUnit {
  section: SectionId
  unitId: string
  /** 单元名（宿主原样下发；组件渲染前仍要过 redact()） */
  label: string
  /** 这棵树里的文件数（来自 `needsConfirm`，不是单元的成员数近似值） */
  fileCount: number
  sizeBytes: number
}

/** 一次勾选引发的确认请求（空 = 不需要确认） */
export interface ExtrasConfirmPrompt {
  units: ExtrasConfirmUnit[]
  /** 合计文件数（弹窗正文的「N 个文件」） */
  fileCount: number
  /** 合计体积（弹窗正文的「M 字节」） */
  sizeBytes: number
}

/** 单元在当前选择里是否被选中（分区放行 + 未被排除）。 */
function unitSelected(selection: Selection, section: SectionId, unitId: string): boolean {
  return selection.sections.includes(section) && !selection.excluded.includes(unitId)
}

/**
 * 把「新勾选的整树单元」从 prev/next 两个选择上算出来。
 *
 * 返回 `null` = 这次变更不需要确认。`sections` 必须先于选择状态传入（单元与分区的对应关系
 * 只在分区模型里），组件不得自己反查。
 */
export function newlyConfirmedUnits(
  sections: readonly SelectionSection[],
  prev: Selection,
  next: Selection,
): ExtrasConfirmPrompt | null {
  const units: ExtrasConfirmUnit[] = []
  for (const section of sections) {
    for (const unit of section.units) {
      const needsConfirm = unit.needsConfirm
      if (needsConfirm === undefined) continue
      const was = unitSelected(prev, section.section, unit.id)
      const is = unitSelected(next, section.section, unit.id)
      if (was || !is) continue
      units.push({
        section: section.section,
        unitId: unit.id,
        label: unit.label,
        fileCount: needsConfirm.fileCount,
        sizeBytes: needsConfirm.sizeBytes,
      })
    }
  }
  if (units.length === 0) return null
  return {
    units,
    fileCount: units.reduce((sum, u) => sum + u.fileCount, 0),
    sizeBytes: units.reduce((sum, u) => sum + u.sizeBytes, 0),
  }
}

/**
 * 单元徽章的判定：`needsConfirm` 存在 ⇒ 这一行的勾选**不等于**「一个条目」，
 * 界面必须就地说明「整棵树 / N 文件 / M 字节」，不能等用户点了才在弹窗里第一次看到事实。
 */
export function confirmBadgeOf(unit: { needsConfirm?: { fileCount: number; sizeBytes: number } }): { fileCount: number; sizeBytes: number } | null {
  const needsConfirm = unit.needsConfirm
  return needsConfirm === undefined ? null : { fileCount: needsConfirm.fileCount, sizeBytes: needsConfirm.sizeBytes }
}

/**
 * 取消这次勾选（弹窗被取消时把选择退回去）。
 *
 * 为什么不用「传回 prev」：用户在弹窗打开期间可能已经改动过别的分区（选择器是受控组件，
 * 但一次弹窗只拦一次 onChange），整份回退会把那段无关改动一起抹掉。这里只把**本次要授权的
 * 那些单元 id** 重新排除，其余保持 next —— 语义是「这棵树不勾了」，不是「撤销刚才所有操作」。
 */
export function revertConfirmedSelection(next: Selection, prompt: ExtrasConfirmPrompt): Selection {
  const excluded = new Set(next.excluded)
  for (const unit of prompt.units) {
    // 分区本身若在本次被整块勾上，退回去就是把单元放进 excluded（分区留勾选，单元不勾）
    if (next.sections.includes(unit.section)) excluded.add(unit.unitId)
  }
  return { sections: [...next.sections], excluded: [...excluded] }
}
