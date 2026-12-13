/**
 * 差异预览的**展示层**（无状态）。
 *
 * 为什么单独成文件：`sync-v2-views.test.ts` 的 `view-01` 禁止视图自持状态 —— 本文件同口径
 * 只收 props（筛选值、数据、回调），状态一律留在装配层（`SyncDiffDialog`）。这样「按类筛选」
 * 这件事只有一个事实源，也让它可被源码断言钉住。
 *
 * 六类里的 `unknown` 是唯一会骗人的一类：它**必须**以自己的组出现，并在有内容时出那条提示。
 * 一旦它被折进「无差异」或别的类，用户就会把「读不了」读成「没变化」——同步域里这是会推错东西的。
 */
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Empty, Segmented, StatusDot } from '../common/primitives/ui.tsx'
import css from '../config-manager.module.css'
import type { SyncKey } from './sync-locales.ts'
import type { SyncV2DiffClass, SyncV2DiffView } from '../../ui/sync-v2/read-models.ts'
import {
  diffEmpty,
  diffGroups,
  diffUnknownCount,
  splitDiffPath,
  visibleDiffFilterItems,
  type SyncDiffFilter,
} from '../../ui/sync-diff.ts'

export interface SyncDiffViewProps {
  /** 数据面答案的可读那一支（`available:false` 由装配层交给 `SyncV2UnavailableNote`，不进这里）。 */
  view: SyncV2DiffView
  /** 当前筛选（装配层持有）。 */
  filter: SyncDiffFilter
  /** 切筛选。 */
  onFilter: (next: SyncDiffFilter) => void
  /** 点击冲突路径查看对象级三侧摘要（可选；未传时不渲染按钮）。 */
  onInspectConflict?: (path: string) => void
  t: TranslateNS<'config-manager-sync'>
}

/** 六个类别的字典键（键名与类名不同形，故显式给出，不用字符串拼接）。 */
const CLASS_LABEL_KEYS: Record<SyncV2DiffClass, SyncKey> = {
  'local-only': 'syncflow.diffClass.localOnly',
  'remote-only': 'syncflow.diffClass.remoteOnly',
  both: 'syncflow.diffClass.both',
  new: 'syncflow.diffClass.new',
  conflict: 'syncflow.diffClass.conflict',
  unknown: 'syncflow.diffClass.unknown',
}

/** 筛选值的字典键（`all` 之外复用类别键）。 */
function filterLabelKey(filter: SyncDiffFilter): SyncKey {
  return filter === 'all' ? 'syncflow.diffClass.all' : CLASS_LABEL_KEYS[filter]
}

/** 类别 → 徽章色调（`unknown` 用 warn：它是「判不了」，不是「没问题」）。 */
function classTone(cls: SyncV2DiffClass): 'info' | 'warn' | 'error' | 'ok' {
  switch (cls) {
    case 'conflict': return 'error'
    case 'unknown': return 'warn'
    case 'both': return 'ok'
    case 'new': return 'info'
    default: return 'info'
  }
}

/** 差异预览主体：统计行 + 六类筛选 + 按类分组 + 两种空态。 */
export function SyncDiffView({ view, filter, onFilter, onInspectConflict, t }: SyncDiffViewProps) {
  const empty = diffEmpty(view, filter)
  const groups = diffGroups(view, filter)
  const unknownCount = diffUnknownCount(view)
  return (
    <>
      <div className={css.diffSummaryBar}>
        <Badge kind="info">{t('syncflow.diffTotal', { n: String(view.total) })}</Badge>
        <span className={css.categoryDesc}>{t('syncflow.diffReadOnly')}</span>
      </div>
      {/* 只渲染计数非 0 的类（AGENTS §2：不改变决定的界面元素一律删）；
          `all` 恒在。计数为 0 的类，引擎有生产者时它自己会出现 */}
      <div className={css.diffFilterBar}>
        <Segmented
          items={visibleDiffFilterItems(view).map((item) => ({
            id: item.id,
            label: t(filterLabelKey(item.id)),
            count: item.count,
          }))}
          active={filter}
          onChange={(id) => { if (id !== filter) onFilter(id as SyncDiffFilter) }}
          ariaLabel={t('syncflow.diffFilterLabel')}
        />
      </div>
      {/* 「无法判定」必须显式说出来：它不等于「没有差异」。0 条时不出，免得占版面 */}
      {unknownCount === 0 ? null : (
        <Banner kind="warn">{t('syncflow.diffUnknownHint', { n: String(unknownCount) })}</Banner>
      )}
      {empty !== null ? (
        <Empty>{empty === 'no-diff' ? t('syncflow.diffNoEntry') : t('syncflow.diffFilterEmpty')}</Empty>
      ) : (
        <div className={css.diffGroupList}>
          {groups.map((group) => {
            const tone = classTone(group.cls)
            return (
              <section key={group.cls} className={css.diffGroupCard} data-tone={tone}>
                <div className={css.diffGroupHead}>
                  <StatusDot kind={tone} />
                  <span className={css.diffGroupTitle}>{t(CLASS_LABEL_KEYS[group.cls])}</span>
                  <Badge kind={tone}>{String(group.entries.length)}</Badge>
                </div>
                <ul className={css.diffEntryList}>
                  {group.entries.map((entry) => {
                    const { dir, name } = splitDiffPath(entry.path)
                    return (
                      <li key={entry.path} className={css.diffEntryRow}>
                        {/* 对象路径是硬事实，等宽显示；不做脱敏以外的任何改写（路径本身不含凭据值） */}
                        <span className={css.diffEntryPath} title={entry.path}>
                          {dir !== '' ? <span className={css.diffEntryDir}>{dir}</span> : null}
                          <span className={css.diffEntryName}>{name}</span>
                        </span>
                        {group.cls === 'conflict' && onInspectConflict !== undefined ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className={css.diffEntryAction}
                            onClick={() => { onInspectConflict(entry.path) }}
                          >
                            {t('syncflow.conflictObjectLevel')}
                          </Button>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>
      )}
    </>
  )
}
