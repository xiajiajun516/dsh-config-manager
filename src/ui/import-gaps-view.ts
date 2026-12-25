/**
 * 导入结果页的缺口清单视图（计划 §3b / §3j）—— 纯函数，零 IO、零 node 模块。
 *
 * 为什么客户端要自己算一遍：`src/core/import-gaps.ts` 的 `buildImportGaps()` 是本仓**唯一**
 * 缺口判定，但它拉 `core/backup-plan.ts`（`node:fs/promises` / `node:path`）→ **不能进 client
 * bundle**（`src/client/**` 不得 import node 模块，`bundle-selfcontained.test.ts` 钉住）。
 * 而结果页必须把「哪些要重启、哪些要人来、哪些没进盘」逐条摆出来（缺口存在时**不得**显示
 * 「全部完成，无需额外处理」）。
 *
 * 因此这里只做「**客户端可见事实**的翻译」：输入是计划项（`plan.items`），规则逐条对位
 * `buildImportGaps` 的 1–6 步，**不重新判**「危险目标 / 敏感文件」的定性（那是适配器与
 * `utils/paths.ts` 的结论，计划项带来的 `kind` / `severity` 就是它的输出）。
 * `import-gaps-view.test.ts` 用 parity 断言把两边的 `(kind, code)` 序列钉在一起 ——
 * 任何一侧改口径，另一侧的红灯会先亮。
 *
 * 客户端拿不到的三类输入（`manifest.skipped` 计数、`extrasSkipped` 逐条、包内链接载体
 * `meta/extras/symlinks.json`、目标机现状 `targetFacts`）不在这里编造：包内链接与预算缺口
 * 由宿主在分析阶段就渲染进 `analysis.warnings`（`core/extras-import-hooks.ts` 的
 * `extrasGapLines`），本模块不重复也不猜。
 */
import { isBootCriticalRel, isRawRestartRel } from '../core/boot-paths.ts'
import type { ImportGapCode, ImportGapKind } from '../core/import-gaps.ts'
import type { UiTextKey } from './i18n.ts'
import type { ImportPlan, PlanItem } from '../core/types.ts'
import type { SectionId } from '../schema/types.ts'

/** 一条缺口（**码 + 路径**；文案由组件按码取字典渲染，禁在此拼中文） */
export interface ImportGapViewItem {
  kind: ImportGapKind
  code: ImportGapCode
  severity: 'info' | 'warning' | 'error'
  /** 涉及的 home 相对路径（能定位时才有） */
  path?: string
  /** 来自哪个计划项（界面「点缺口 → 定位到计划项」） */
  itemId?: string
  sectionId?: SectionId
  /** 计数型缺口的条数 */
  count?: number
}

export interface ImportGapsView {
  needsRestart: ImportGapViewItem[]
  needsManual: ImportGapViewItem[]
  skipped: ImportGapViewItem[]
}

/** 与 `core/import-gaps.ts` 的 `NEEDS_INSTALL_PREFIX` 同值。 */
const NEEDS_INSTALL_PREFIX = 'plugins/'

/**
 * 与 `core/import-gaps.ts` 的 `grantsWrite()` 同口径：**只有逐项认过 `useImported`
 * （`decidedBy:'item'`）才算写许可**。`strategy:'replace'` 产出的 `Update` 不带 `conflict`，
 * 写侧（`adapters/extras.ts` 的 `overwriteRequested`）会拒写 —— 结果页不能替它宣布「已写入」。
 */
function grantsWrite(item: PlanItem): boolean {
  return item.conflict?.resolution === 'useImported' && item.conflict?.decidedBy === 'item'
}

function severityRank(severity: ImportGapViewItem['severity']): number {
  return severity === 'error' ? 0 : severity === 'warning' ? 1 : 2
}

/** 与 core 同口径的稳定排序：同组内 error → warning → info，再按路径。 */
function sortGroup(items: ImportGapViewItem[]): ImportGapViewItem[] {
  return items.sort((a, b) => {
    const bySeverity = severityRank(a.severity) - severityRank(b.severity)
    if (bySeverity !== 0) return bySeverity
    return (a.path ?? a.itemId ?? '').localeCompare(b.path ?? b.itemId ?? '')
  })
}

/**
 * 客户端侧的敏感判定：只认适配器**已经判过**的那一类（customData 的 Error 项带 `target.ref`）。
 * 不复制 `isSensitiveFileName` 的文件名表 —— 那是 `core/backup-plan.ts` 的单一来源，
 * 客户端拿不到、也不该有第二份。非 customData 的 Error 项按「结构不可写」入桶（两桶同属 skipped）。
 */
function isSensitiveError(item: PlanItem): boolean {
  if (item.adapter !== 'customData') return false
  const ref = item.target?.ref
  return ref !== undefined && ref !== ''
}

/** 构建结果页缺口清单（客户端可见事实）。 */
export function buildImportGapsView(input: { items: readonly PlanItem[] }): ImportGapsView {
  const needsRestart: ImportGapViewItem[] = []
  const needsManual: ImportGapViewItem[] = []
  const skipped: ImportGapViewItem[] = []

  for (const item of input.items) {
    const ref = item.target?.ref
    const isCustomData = item.adapter === 'customData'

    // 1) 结构上不可写（§3p.1 第一类）：只展示，永不可写。
    // 口径与 core 一致：只有 `extras` 的 Error 项在这里能自证（结构问题 vs 敏感文件由适配器
    // 产出的 target 形状区分）；其余分区的 Error 项**不产缺口** —— 它们是否属「敏感剔除」
    // 只有宿主的 `isSensitiveFileName()`（core/backup-plan.ts，含 node 依赖）能判，
    // 那份结论已经在 `analysis.warnings` 里，客户端不猜第二遍。
    if (item.kind === 'Error') {
      if (!isCustomData) continue
      const sensitive = isSensitiveError(item)
      skipped.push({
        kind: 'skipped',
        code: sensitive ? 'sensitive' : 'unwritable',
        severity: 'error',
        ...(ref !== undefined && ref !== '' ? { path: ref } : {}),
        itemId: item.id,
        sectionId: item.adapter,
      })
      continue
    }

    // 2) 可执行面 / 启动关键（§3p.1 第二类）：与 core 的 2a/2b 同口径 ——
    //    只有**真的会写**的项才报 raw-write / partial-coverage；没写的项报一条人工项。
    if (isCustomData && ref !== undefined) {
      const dangerousConflict = item.kind === 'Conflict' && item.severity === 'error'
      const bootCritical = isBootCriticalRel(ref)
      const bootWriting = bootCritical && (item.kind === 'Create' || item.kind === 'Update')
      if (dangerousConflict || bootWriting) {
        if (item.kind === 'Create' || grantsWrite(item)) {
          if (bootCritical) {
            needsRestart.push({
              kind: 'needsRestart', code: 'raw-write', severity: 'warning',
              path: ref, itemId: item.id, sectionId: item.adapter,
            })
          }
          if (isRawRestartRel(ref)) {
            needsManual.push({
              kind: 'needsManual', code: 'partial-coverage', severity: 'error',
              path: ref, itemId: item.id, sectionId: item.adapter,
            })
          }
        } else {
          needsManual.push({
            kind: 'needsManual', code: 'executable-surface', severity: 'error',
            path: ref, itemId: item.id, sectionId: item.adapter,
          })
        }
        continue
      }
    }

    // 3) 普通冲突：目标机已有内容且未覆盖。
    if (isCustomData && item.kind === 'Conflict' && ref !== undefined) {
      skipped.push({
        kind: 'skipped', code: 'existing-target', severity: 'info',
        path: ref, itemId: item.id, sectionId: item.adapter,
      })
      continue
    }

    // 4) 内容复制了、但插件仍需重新安装。
    if (isCustomData && (item.kind === 'Create' || item.kind === 'Update') && ref !== undefined
      && ref.startsWith(NEEDS_INSTALL_PREFIX)) {
      needsRestart.push({
        kind: 'needsRestart', code: 'needs-install', severity: 'warning',
        path: ref, itemId: item.id, sectionId: item.adapter,
      })
      continue
    }

    // 5) 非文件类：插件安装 / MCP / 凭据 / 外部依赖。
    if (item.kind === 'Install') {
      needsRestart.push({
        kind: 'needsRestart', code: 'plugin-install', severity: 'warning',
        itemId: item.id, sectionId: item.adapter,
      })
      continue
    }
    if (item.adapter === 'mcp' && item.kind !== 'Skip' && item.kind !== 'Warning') {
      needsRestart.push({
        kind: 'needsRestart', code: 'mcp-restart', severity: 'info',
        itemId: item.id, sectionId: item.adapter,
      })
      continue
    }
    if (item.kind === 'MissingSecret') {
      needsManual.push({
        kind: 'needsManual', code: 'credentials', severity: 'warning',
        itemId: item.id, sectionId: item.adapter,
      })
      continue
    }
    if (item.kind === 'MissingDependency') {
      needsManual.push({
        kind: 'needsManual', code: 'external-dependency', severity: 'warning',
        itemId: item.id, sectionId: item.adapter,
      })
      continue
    }
    // 5b) 第三方插件数据的目标位置读不出（计划 §3.4 三格表第三格）：与 core 的
    //     `buildImportGaps` 同一条判据 —— 只认 pluginData/pluginAssets 的 `Skip` 且必须有
    //     `target.ref`；非该分区或缺 `ref` 的形状不产缺口（后者没有可显示的路径）。
    if ((item.adapter === 'pluginData' || item.adapter === 'pluginAssets')
      && item.kind === 'Skip' && ref !== undefined && ref !== '') {
      skipped.push({
        kind: 'skipped', code: 'target-unreadable', severity: 'warning',
        path: ref, itemId: item.id, sectionId: item.adapter,
      })
      continue
    }
    // 6) profile 内文件：随包走但不随迁移生效。
    const profileRel = item.target?.file?.startsWith('profiles/') === true
      ? item.target.file
      : (item.target?.ref?.startsWith('profiles/') === true ? item.target.ref : undefined)
    if (profileRel !== undefined) {
      needsManual.push({
        kind: 'needsManual', code: 'profile-manual', severity: 'info',
        path: profileRel, itemId: item.id, sectionId: item.adapter,
      })
    }
  }

  return {
    needsRestart: sortGroup(needsRestart),
    needsManual: sortGroup(needsManual),
    skipped: sortGroup(skipped),
  }
}

/** 三组是否全空（调用方据此决定面板渲染与「全部完成」文案） */
export function isEmptyGapsView(gaps: ImportGapsView): boolean {
  return gaps.needsRestart.length === 0 && gaps.needsManual.length === 0 && gaps.skipped.length === 0
}

/** 展平：重启 → 手工 → 跳过（即用户处理顺序） */
export function flattenGapsView(gaps: ImportGapsView): ImportGapViewItem[] {
  return [...gaps.needsRestart, ...gaps.needsManual, ...gaps.skipped]
}

/** 结果页用：从计划里算缺口（`plan` 为 null 时给空视图）。 */
export function importGapsViewOf(plan: ImportPlan | null | undefined): ImportGapsView {
  if (plan === null || plan === undefined) return { needsRestart: [], needsManual: [], skipped: [] }
  return buildImportGapsView({ items: plan.items })
}

/**
 * 去掉已由别处（收尾清单 `NextStepsCard`）逐条展示过的码 —— 同一件事在结果页只出现一次
 * （AGENTS.md §2「界面只留能改变用户决定的信息」）。
 *
 * 只去 `plugin-install` / `mcp-restart`：`importNextSteps()` 的 `restartRequiredItems()` 对这两个码
 * 是**同源且必然覆盖**的（`kind==='Install'` / `adapter==='mcp'` 非 Skip/Warning），它还会带上
 * 计划项描述。`credentials` 不去重：缺口说的是「计划里有凭据项」，收尾清单说的是「宿主回报
 * 这些值确实为空」，两者不是同一个事实。
 */
export function omitGapCodes(
  gaps: ImportGapsView,
  codes: readonly ImportGapCode[],
): ImportGapsView {
  const drop = new Set<string>(codes)
  const filter = (items: ImportGapViewItem[]): ImportGapViewItem[] => items.filter((i) => !drop.has(i.code))
  return {
    needsRestart: filter(gaps.needsRestart),
    needsManual: filter(gaps.needsManual),
    skipped: filter(gaps.skipped),
  }
}

/** 收尾清单（`importNextSteps`）已逐条展示的码 —— 结果页面板不再重复。 */
const COVERED_BY_NEXT_STEPS: readonly ImportGapCode[] = ['plugin-install', 'mcp-restart']

/** 结果页面板要展示的缺口（已去掉收尾清单覆盖的码）。 */
export function outstandingGapsView(plan: ImportPlan | null | undefined): ImportGapsView {
  return omitGapCodes(importGapsViewOf(plan), COVERED_BY_NEXT_STEPS)
}

/** 「成功且零告警」是否允许出现（计划 §3j：有缺口就不许说全部完成）。 */
export function hasOutstandingGaps(plan: ImportPlan | null | undefined): boolean {
  return !isEmptyGapsView(outstandingGapsView(plan))
}

/**
 * 缺口码 → 文案键（**唯一映射**；组件不得自己拼码）。
 * 既有 4 个复用 `importGaps.*`（existing-target / needs-install / partial-coverage / budget），
 * 其余按码一键，全部在 `src/ui/i18n.ts` 的 `uiZh`。
 */
const GAP_CODE_KEYS: Record<ImportGapCode, UiTextKey> = {
  'plugin-install': 'importGaps.code.pluginInstall',
  'mcp-restart': 'importGaps.code.mcpRestart',
  'raw-write': 'importGaps.code.rawWrite',
  'needs-install': 'importGaps.needsInstall',
  'partial-coverage': 'importGaps.partialCoverage',
  credentials: 'importGaps.code.credentials',
  'external-dependency': 'importGaps.code.externalDependency',
  'profile-manual': 'importGaps.code.profileManual',
  'executable-surface': 'importGaps.code.executableSurface',
  budget: 'importGaps.limitExceeded',
  'custom-data-skipped': 'importGaps.code.customDataSkipped',
  sensitive: 'importGaps.code.sensitive',
  symlink: 'importGaps.code.symlink',
  'existing-target': 'importGaps.existingTarget',
  'unreadable-symlinks': 'importGaps.code.unreadableSymlinks',
  unwritable: 'importGaps.code.unwritable',
  'write-denied': 'importGaps.code.writeDenied',
  'target-unreadable': 'importGaps.code.targetUnreadable',
}

/** 缺口码的文案键（穷尽 18 个码，新增码会在此编译失败）。 */
export function gapCodeTextKey(code: ImportGapCode): UiTextKey {
  return GAP_CODE_KEYS[code]
}

/** 分组标题的文案键。 */
export function gapKindTextKey(kind: ImportGapKind): UiTextKey {
  return kind === 'needsRestart'
    ? 'importGaps.group.needsRestart'
    : kind === 'needsManual'
      ? 'importGaps.group.needsManual'
      : 'importGaps.group.skipped'
}
