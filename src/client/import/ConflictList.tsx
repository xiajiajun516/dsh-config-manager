/**
 * 冲突决策列表（规范 §11，绑 src/ui/sync/conflict-view.ts 的 ConflictCollector）。
 *
 * Workbench Rebuild（2026-09）：
 * - 每个冲突渲染为「选边卡片」：保留当前 / 使用备份 两个并排可点选块，
 *   选中侧高亮描边 + 淡底（radio 语义保留：label 包裹原生 input，键盘可操作）；
 * - 适配器标签（中性 Chip）+ 描述（路径等宽字体）组成卡片头；
 * - 配置更改明细（detail）不再用 <pre>（white-space:pre 不换行 → 长 JSON 横向溢出），
 *   改为切分后 prefix / current / imported 各自成行、长值自动换行（见 splitConflictDetail）；
 * - 批量决策按钮置于列表顶部工具行。
 *
 * 分组（2026-11-28，计划 §4-A4 / §1-D3/D5）：
 * - 列表此前是计划项顺序的平铺流：几十项里要自己找「这条属于哪个分区」，而需逐项确认的
 *   可执行面（脚本 / 启动配置 / 带 scripts 的插件清单）混在中间，既不显眼也没有自己的操作位。
 * - 现按分区聚合（定序见 `src/ui/sync/conflict-groups.ts`：applyOrder 分区 → unknown → danger 固定最后），
 *   组头 = 分区名 + 计数 + 折叠开关，**默认全部展开**；可执行面组标题「包含可执行文件」。
 * - 每个分区组头都带「本组全部保留当前配置 / 本组全部使用备份配置」两枚按钮，只作用于本组
 *   （`collector.resolveMany`，写出的仍是逐项决议）；顶部整批显式带 `{ includePerItem: true }`
 *   才覆盖危险项 —— 两档作用面文案各自带范围，避免读成同一个动作。危险组不再特判。
 * - 组头一行：折叠开关（标题 + 计数 + 未决数）在左，组内批量在右、不换行；标题超宽省略。
 *
 * 注意：不提供 "Review（稍后决定）" 选项——Review 会被收集器计为
 * unresolved，导致「下一步」永远禁用（死路）。要么决策，要么不进入本步。
 *
 * 安全（t6 评审 round-1 登记的 high 及其修正）：
 * - detail 由宿主按计划项拼接（settings/providers/mcp/workspaces 适配器），**可能携带未脱敏的
 *   本地明文配置值**（实测 MCP 的 env / headers 原样回传，如 env.MCP_TOKEN、headers.Authorization）；
 *   全仓没有 plan 级脱敏，因此本组件是最后一道闸门 —— description 与 detail 一律先过 `redact()`
 *   再渲染（detail 先整体脱敏、再 `splitConflictDetail` 切分，两者互不干扰）。
 * - 上方旧注释「冲突项不携带当前配置值」是被实测推翻的假设，勿据它去掉脱敏。
 * - 渲染点由 `src/client/common/plan-text-redaction.test.ts` 源码守卫**按渲染点**钉死（G-05 修正过期路径）。
 */
import { useState } from 'react'
import { ConflictCollector } from '../../ui/sync/conflict-view.ts'
import { groupConflictViews, pendingConflictCount } from '../../ui/sync/conflict-groups.ts'
import type { ConflictGroupKey } from '../../ui/sync/conflict-groups.ts'
import type { ItemResolution } from '../../core/types.ts'
import type { TranslateNS } from '../client-types.ts'
import { BOOT_CRITICAL_RELS } from '../../core/boot-paths.ts'
import { redact } from '../../security/redaction.ts'
import { Banner, Button, Chip } from '../common/primitives/ui.tsx'
import { Collapse } from '../common/primitives/Motion.tsx'
import { ExpandChevron } from '../common/primitives/Icon.tsx'
import { sectionLabel } from '../common/data/section-labels.ts'
import css from '../config-manager.module.css'

export interface ConflictListProps {
  collector: ConflictCollector
  t: TranslateNS<'config-manager'>
  /** 任意决策变化后通知父组件刷新（tick） */
  onChanged: () => void
}

const RESOLUTION_OPTIONS: { value: ItemResolution; key: string }[] = [
  { value: 'keepCurrent', key: 'import.conflicts.keepCurrent' },
  { value: 'useImported', key: 'import.conflicts.useImported' },
]

/** 明细里的固定英文标识（host 适配器拼装，不是用户可见文案，故不走 i18n 字典） */
const CURRENT_MARK = 'current='
const IMPORTED_MARK = ' imported='

/**
 * 把 host 下发的冲突明细切成「前缀 / current / imported」三段（纯展示切分）。
 *
 * detail 形如：
 *   `current={"a":"b"} imported={"c":"d"}`（settings/providers/mcp/workspaces 适配器）
 *   `行 12 current=… imported=…`（prompts 适配器，带行号前缀）
 * 也可能完全不含 `current=`（如 plugins 的本地化文案「当前 1.1 vs 导入 1.6」）。
 *
 * 刻意不放进 src/ui/sync/conflict-view.ts：这不是业务判定，只是渲染前把一行文本拆成
 * 三段、以便各自换行（原来用 <pre> 时 white-space:pre 不换行 → 横向滚动条），
 * 属纯展示层关切，跨端（node）复用无意义。
 *
 * 兜底：任何输入都不丢内容 —— 找不到 `current=` 时整段作为 current。
 */
function splitConflictDetail(detail: string): { prefix: string | null; current: string; imported: string | null } {
  const at = detail.indexOf(CURRENT_MARK)
  if (at < 0) return { prefix: null, current: detail, imported: null }
  const head = detail.slice(0, at).trim()
  const prefix = head === '' ? null : head
  const rest = detail.slice(at + CURRENT_MARK.length)
  const sep = rest.indexOf(IMPORTED_MARK)
  if (sep < 0) return { prefix, current: rest, imported: null }
  return {
    prefix,
    current: rest.slice(0, sep),
    imported: rest.slice(sep + IMPORTED_MARK.length),
  }
}

/** 批量决策全部冲突项（keepCurrent / useImported；下沉到 ConflictCollector.resolveAll 纯函数，
 *  组件只做装配 + tick/onChanged 通知；与逐项逻辑一致地更新 UI）。
 *
 *  `includePerItem: true` 让整批**也**覆盖需逐项确认的危险目标（用户 2026-11-28 拍板：危险目标
 *  自本日起恢复为可决策项，顶部「全部使用备份」在用户明确点击时一并写入，写出的仍是逐项决议
 *  `decidedBy:'item'`，不走 `strategy:'replace'` 的隐式放行）。 */
function resolveAll(
  collector: ConflictCollector,
  resolution: Extract<ItemResolution, 'keepCurrent' | 'useImported'>,
  setTick: (fn: (v: number) => number) => void,
  onChanged: () => void,
): void {
  collector.resolveAll(resolution, { includePerItem: true })
  setTick((v) => v + 1)
  onChanged()
}

/** 组内批量：只作用于给定 id（`ConflictCollector.resolveMany` 返回实际决策数，未知 id 忽略） */
function resolveGroup(
  collector: ConflictCollector,
  ids: readonly string[],
  resolution: Extract<ItemResolution, 'keepCurrent' | 'useImported'>,
  setTick: (fn: (v: number) => number) => void,
  onChanged: () => void,
): void {
  collector.resolveMany(ids, resolution)
  setTick((v) => v + 1)
  onChanged()
}

/** 组头显示名：danger / unknown 走专用字典键，其余分区走单一映射 `sectionLabel`（UI-08） */
function groupTitle(key: ConflictGroupKey, t: TranslateNS<'config-manager'>): string {
  if (key === 'danger') return t('import.conflicts.group.danger')
  if (key === 'unknown') return t('import.conflicts.group.unknown')
  return sectionLabel(key, t)
}

/** 冲突项决策列表（选边卡片） */
export function ConflictList({ collector, t, onChanged }: ConflictListProps) {
  const [tick, setTick] = useState(0)
  // 折叠态按分组键记录：**默认展开**（缺省 = 展开，只有显式收起才写入 true），所以新增分区
  // 不会因为漏配初值而默认收起。危险组同样可折叠——它固定最后，不该是不可动的特殊块。
  const [collapsed, setCollapsed] = useState<Partial<Record<ConflictGroupKey, boolean>>>({})
  const items = collector.viewItems()
  const unresolved = collector.unresolved().length
  const groups = groupConflictViews(items)

  return (
    <div className={css.conflictList}>
      {unresolved > 0 && <Banner kind="warn">{t('import.conflicts.unresolved', { count: String(unresolved) })}</Banner>}

      {/* 整批决策按钮（无冲突项时禁用；均为次操作——覆盖性决策不诱导，逐项选边为主）。
          同一行左对齐、不换行（设计稿 T-02c ④；用户 2026-11-14 明确要求）：两条整批决策是并列的
          同一档动作，横排成一组；折行会让第二条变成视觉上的次级项。
          作用面 = 全部冲突项（含危险目标），故禁用判据只看「有没有项」——旧 `batchEligible`
          判据会让「只剩危险项」时按钮灰掉，而危险项恰恰最需要这两个按钮。 */}
      <div className={css.conflictBulk}>
        <Button
          variant="ghost"
          size="sm"
          disabled={items.length === 0}
          onClick={() => { resolveAll(collector, 'keepCurrent', setTick, onChanged) }}
        >
          {t('import.conflicts.keepCurrentAll')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={items.length === 0}
          onClick={() => { resolveAll(collector, 'useImported', setTick, onChanged) }}
        >
          {t('import.conflicts.useImportedAll')}
        </Button>
      </div>

      {groups.map((group) => {
        const open = collapsed[group.key] !== true
        const bodyId = `conflict-group-${group.key}`
        // 组内未决数（口径 = collector.unresolved）：收起后仍要能看出这组还有几项没定 ——
        // 组头是本组唯一的常驻摘要（DESIGN.md §6「收起后仍读得懂的摘要」），逐项的行在折叠体里。
        const pending = pendingConflictCount(group.items)
        return (
          <section
            key={group.key}
            className={group.danger ? `${css.conflictGroup} ${css.conflictGroupDanger}` : css.conflictGroup}
          >
            <div className={css.conflictGroupHead}>
              <button
                type="button"
                className={css.conflictGroupToggle}
                aria-expanded={open}
                aria-controls={bodyId}
                onClick={() => { setCollapsed((prev) => ({ ...prev, [group.key]: open })) }}
              >
                <ExpandChevron open={open} size={14} />
                <span className={css.conflictGroupTitle}>{groupTitle(group.key, t)}</span>
                <span className={css.conflictGroupCount}>{group.items.length}</span>
                {pending > 0 && (
                  <span className={css.conflictGroupPending}>{t('import.conflicts.group.pending', { count: String(pending) })}</span>
                )}
              </button>
              {/* 组内批量：每个分区组都有，只作用于本组（危险组不再特判）。
                  按钮是折叠开关的兄弟节点 —— 放在 button 内部会让点击连带折叠。 */}
              <div className={css.conflictGroupBulk}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    resolveGroup(collector, group.items.map((v) => v.item.id), 'keepCurrent', setTick, onChanged)
                  }}
                >
                  {t('import.conflicts.group.keepCurrentAll')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    resolveGroup(collector, group.items.map((v) => v.item.id), 'useImported', setTick, onChanged)
                  }}
                >
                  {t('import.conflicts.group.useImportedAll')}
                </Button>
              </div>
            </div>
            <Collapse open={open} id={bodyId}>
              <div className={css.conflictGroupBody}>
                {group.items.map((view) => {
                  const item = view.item
                  /**
                   * 安全不变量（AGENTS.md UI 硬性规则 7 / DESIGN.md §7）：**展示文本渲染前必须过 redact()**。
                   * 冲突项的 description / detail 由宿主按计划项拼装，可能含**未脱敏的本地明文配置值**
                   * （实测：MCP 的 env / headers 会被原样回传，如 env.MCP_TOKEN、headers.Authorization；
                   * detail 由 settings/providers/mcp/workspaces 适配器拼接、analyzeImport 结果直接回传浏览器，
                   * 全仓没有 plan 级脱敏）—— UI 是最后一道闸门，这里必须自己兜住。
                   */
                  const safeDescription = redact(item.description)
                  // 先整体脱敏再切分：切分只依赖 `current=` / ` imported=` 字面标记，脱敏只替换值，互不干扰
                  const detail = item.detail !== undefined && item.detail !== ''
                    ? splitConflictDetail(redact(item.detail))
                    : null
                  // 启动关键：写它会改变下次启动行为（boot-critical 启动配置）。只在危险组里标。
                  const bootCritical = group.danger
                    && item.target?.ref !== undefined
                    && BOOT_CRITICAL_RELS.includes(item.target.ref)
                  return (
                    <div key={item.id} className={css.conflictItem}>
                      <div className={css.conflictHead}>
                        <Chip>{item.adapter}</Chip>
                        <span className={`${css.conflictId} ${css.mono}`} title={safeDescription}>{safeDescription}</span>
                        {item.severity === 'error' && <span className={css.severityError}>{t('import.conflicts.severityError')}</span>}
                        {bootCritical && <span className={css.conflictBoot}>{t('import.extras.danger.bootCritical')}</span>}
                      </div>
                      {detail !== null && (
                        <div className={css.conflictDetail}>
                          {detail.prefix !== null && <div className={css.conflictPrefix}>{detail.prefix}</div>}
                          <div className={css.conflictLine}>
                            <span className={css.conflictLineLabel}>{t('import.conflicts.detailCurrent')}</span>
                            <span className={css.conflictLineValue}>{detail.current}</span>
                          </div>
                          {detail.imported !== null && (
                            <div className={css.conflictLine}>
                              <span className={css.conflictLineLabel}>{t('import.conflicts.detailImported')}</span>
                              <span className={css.conflictLineValue}>{detail.imported}</span>
                            </div>
                          )}
                        </div>
                      )}
                      <div className={css.conflictChoices} role="radiogroup" aria-label={safeDescription}>
                        {RESOLUTION_OPTIONS.map((opt) => {
                          const selected = view.resolution === opt.value
                          return (
                            <label key={opt.value} className={css.choiceCard} data-selected={selected ? '' : undefined}>
                              <input
                                type="radio"
                                name={`conflict-${item.id}`}
                                checked={selected}
                                onChange={() => {
                                  collector.resolve(item.id, opt.value)
                                  setTick((v) => v + 1)
                                  onChanged()
                                }}
                              />
                              <span className={css.choiceTitle}>{t(opt.key as 'import.conflicts.keepCurrent' | 'import.conflicts.useImported')}</span>
                            </label>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            </Collapse>
          </section>
        )
      })}
      {items.length === 0 && <div className={css.empty}>{t('import.conflicts.empty')}</div>}
      {void tick}
    </div>
  )
}
