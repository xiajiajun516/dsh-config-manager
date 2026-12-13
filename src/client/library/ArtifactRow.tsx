/**
 * 产物行（UI v2 §6.2）—— 四源共用的唯一行结构。
 *
 * 三层必须分离，这是 DESIGN.md「可点列表行 + 行内按钮」通则的落地：
 *  ① `li.artifactRow`：整行响应**鼠标**点击展开，**不加 role/tabIndex**
 *     （`role="button"` 里再套 `button` 非法，且与全局焦点环规则打架）；
 *  ② `button.artifactExpand`：**键盘与读屏的唯一入口**（aria-expanded + aria-controls +
 *     morphicons 的 ExpandChevron —— 折叠展开是形变层的合法用途）；
 *  ③ `div.artifactActions`：行内动作**全部 stopPropagation**，否则「想展开却删了」（§6.5）。
 *
 * 主操作**永远只有一个**（§6.5：降低误点），其余进 ⋯ 菜单；删除恒 danger。
 * 加密行的主操作文案换成「解锁后导入」—— 动作仍是 import，解锁只是它的第一个阶段。
 */
import { useId } from 'react'
import {
  ARTIFACT_BADGE_LABEL_KEY, ARTIFACT_CAPABILITY_LABEL_KEY, ARTIFACT_KIND_LABEL_KEY,
  type ArtifactBadge, type ArtifactCapability, type ArtifactRow,
} from '../../ui/artifact-view.ts'
import type { UiT } from '../../ui/i18n.ts'
import type { TranslateNS } from '../client-types.ts'
import { midEllipsis } from '../../ui/mid-ellipsis.ts'
import { relTime } from '../../ui/overview-view.ts'
import { Badge, Button, Chip, Spinner } from '../common/primitives/ui.tsx'
import { ExpandChevron, type IconName } from '../common/primitives/Icon.tsx'
import { MoreMenu, type MoreMenuItem } from '../common/primitives/MoreMenu.tsx'
import { ArtifactDetail } from './ArtifactDetail.tsx'
import css from '../config-manager.module.css'

/** 徽章 → Badge 四态（§6.2：当前基线 ok / 加密 warn / 读不到 error；置顶已随 D3 移除） */
const BADGE_KIND: Record<ArtifactBadge, 'info' | 'ok' | 'warn' | 'error'> = {
  'current': 'ok',
  'encrypted': 'warn',
  'unreadable': 'error',
}

/** 产物能力 → 下拉菜单图标（全部取自 Icon.tsx 统一词表） */
const CAPABILITY_ICON: Record<ArtifactCapability, IconName> = {
  restore: 'snapshot',
  import: 'import',
  pull: 'sync',
  install: 'ok',
  inspect: 'view',
  download: 'download',
  consult: 'message',
  delete: 'delete',
}

/**
 * 行内动作的**进行中态**：哪一行的哪个动作正在跑。
 * 生产者 = LibraryActions（动作实现处），持有者 = 壳层，消费者 = LibraryPanel → ArtifactRowView。
 * 三处共用这一个类型，避免各写一份结构而漂移（此前正是「写了 busy 却没人读」）。
 */
export interface ArtifactPendingAction {
  /** 行的稳定键（ArtifactRow.key） */
  key: string
  capability: ArtifactCapability
}

export interface ArtifactRowViewProps {
  row: ArtifactRow
  t: TranslateNS<'config-manager'>
  uiT: UiT
  /** ISO → 展示时间（主标识是时间时也用它） */
  formatTime: (iso: string) => string
  expanded: boolean
  onToggle: () => void
  onAction: (capability: ArtifactCapability, row: ArtifactRow) => void
  /**
   * 该行**正在进行中的那个动作**（DESIGN.md §8.11「行内动作 pending」/ UI-25）。
   * null = 空闲。有值时就地给可见反馈并禁用其余入口（防连点）。
   *
   * 为什么不是 boolean：走 ⋯ 菜单的动作在跑时，触发器已被换成「转圈 + 该动作文案」，
   * 否则用户只看到「更多」位置上冒出个圈，根本不知道跑的是刚点的那条。
   */
  pending?: ArtifactCapability | null
  /**
   * cloud-sync 借鉴项 ⑥：该行远端快照的**推送方设备**文案（如「由 <设备名> 推送」）。
   * 只有快照 manifest 真的带 deviceName 时才由调用方给出 —— 缺省 undefined 表示**不渲染**
   * （旧快照没有该字段，绝不显示空串或占位）。
   */
  deviceLabel?: string | undefined
  /**
   * 来源档案徽章（本机快照专用）：这份快照是哪个 DSH profile 拍的。
   *
   * 只有 `SnapshotMeta.originProfile` 真的存在时调用方才给值 —— 缺省 undefined 表示**不渲染**
   * （旧快照没有来源，绝不显示空档案名或「未标注」徽章）。`hint` 只在「与当前档案不同」时给，
   * 徽章本体只写档案名，差异语不重复表达。
   */
  originBadge?: { label: string; kind: 'info' | 'warn' } | undefined
}

export function ArtifactRowView({
  row, t, uiT, formatTime, expanded, onToggle, onAction, pending = null, deviceLabel, originBadge,
}: ArtifactRowViewProps) {
  const detailId = useId()
  const primary = row.capabilities[0]
  const rest = row.capabilities.slice(1)
  const encrypted = row.badges.includes('encrypted')
  /**
   * 三态：空闲 / 主操作在跑 / 某个 ⋯ 动作在跑。
   * 主操作在跑 → 按钮自己 loading（Button 原语给图标），⋯ 整块禁用；
   * ⋯ 动作在跑 → ⋯ 触发器换成「转圈 + 该动作文案」，主操作禁用。
   * 两条路的共同点：**同一时刻只允许一个动作**（此前这里完全没有反馈，可以连点）。
   */
  const pendingPrimary = primary !== undefined && pending === primary
  const pendingRest = rest.find((capability) => capability === pending)
  const name = row.title.kind === 'text' ? row.title.value : formatTime(row.title.iso)
  /**
   * 相对时间（2026-12-08 定案：**并入元数据行首项**，不再单开一列 ——
   * 用户反馈「时间文本与右边太生硬」）。
   *
   * 只给「标题是文本」的行补（备份文件 / 市场条目）：快照与远端快照的标题**就是**时间，
   * 再补一次等于同一行说两遍时间。算不出来（`at` 缺失 / 超过 7 天）→ 整段不出现，
   * 绝不写「未知」占位。
   */
  const relative = row.title.kind === 'text' && row.at !== null ? relTimeLabel(row.at, t) : null
  /** 加密徽章的可访问说明（「导入前需解锁」= 安全类文案，必须可见可读，不能只靠颜色） */
  const encryptedHint = t('backupFiles.encryptedHint')

  return (
    <li className={css.artifactRow} data-expanded={expanded ? '' : undefined}>
      {/* 时间线左列（2026-12-08 用户定案）：竖轴由 ::before 画，轴点按来源上色。
          纯装饰 —— 来源已由标题行的 Chip 表达，所以整列 aria-hidden（读屏不念第二遍）。
          竖轴同时**取代了行间分隔线**（分隔线由竖轴承担，行不再画 border-bottom）。 */}
      <div className={css.artifactAxis} aria-hidden="true">
        <span className={css.artifactDot} data-kind={row.kind} />
      </div>
      <div className={css.artifactBody}>
        <div className={css.artifactRowHead} onClick={onToggle}>
        <div className={css.artifactMain}>
          <div className={css.artifactTitle}>
            {/* 来源标签上标题行（定案 B）：来源已由此表达，再放一个 kind 图标属重复表达 */}
            <Chip>{uiT(ARTIFACT_KIND_LABEL_KEY[row.kind])}</Chip>
            {/* 文件名走等宽栈 + 中段省略（DESIGN.md:93 / §9-5）：尾部才是区分信息
                （同一分钟导出的两份备份只差尾部时间戳），尾部截断会让两行看起来一样。 */}
            <span
              className={row.title.kind === 'text' ? `${css.artifactName} ${css.mono}` : css.artifactName}
              title={name}
            >
              {row.title.kind === 'text' ? midEllipsis(name) : name}
            </span>
            {/* 展开开关挪到名称之后、淡显（定案：hover / 展开时才亮）：
                键盘与读屏的唯一入口仍是这颗 button（整行点击只服务鼠标）。 */}
            <button
              type="button"
              className={css.artifactExpand}
              aria-expanded={expanded}
              aria-controls={detailId}
              aria-label={t('library.expand', { name })}
              onClick={(event) => { event.stopPropagation(); onToggle() }}
            >
              <ExpandChevron open={expanded} />
            </button>
          </div>
          {/* 元数据是**自由序列**而不是表格列：某一段没有（如快照没有体积）就整段不出现，
              绝不补一个「—」占位 —— 这里没有对齐问题，占位只会变成噪音（§3 第三条） */}
          <div className={css.artifactMeta}>
            {[...(relative === null ? [] : [relative]), ...row.meta, ...(deviceLabel === undefined ? [] : [deviceLabel])].join(' · ')}
          </div>
        </div>
        {(row.badges.length > 0 || originBadge !== undefined) && (
          <div className={css.artifactBadges}>
            {row.badges.map((badge) => (
              <Badge key={badge} kind={BADGE_KIND[badge]} title={badge === 'encrypted' ? encryptedHint : undefined}>
                {uiT(ARTIFACT_BADGE_LABEL_KEY[badge])}
              </Badge>
            ))}
            {/* 来源档案排在状态徽章之后：先读「这行现在是什么状态」，再读「它来自哪个档案」 */}
            {originBadge !== undefined && (
              <Badge kind={originBadge.kind}>{originBadge.label}</Badge>
            )}
          </div>
        )}
        <div className={css.artifactActions} onClick={(event) => { event.stopPropagation() }}>
          {pendingRest !== undefined ? (
            /* 走下拉菜单的动作在跑：菜单已收起，把入口原地换成「转圈 + 该动作文案」，
               同时阻止同行的主操作与其余菜单项连点。 */
            <Spinner label={actionLabel(pendingRest, encrypted, uiT)} />
          ) : primary !== undefined && rest.length > 0 ? (
            <MoreMenu
              mode="split"
              primary={{
                label: actionLabel(primary, encrypted, uiT),
                onClick: () => { onAction(primary, row) },
                loading: pendingPrimary,
                disabled: pending !== null && !pendingPrimary,
                danger: primary === 'delete',
              }}
              items={buildArtifactMenuItems(rest, encrypted, uiT)}
              onSelect={(id) => { onAction(id as ArtifactCapability, row) }}
              label={t('library.moreActions')}
              disabled={pending !== null}
            />
          ) : primary !== undefined ? (
            <Button
              size="sm"
              // 单动作行（如市场条目仅「安装」）：常态 ghost，悬停/展开时由 .rowPrimary 升到 primary。
              variant={primary === 'delete' ? 'danger' : 'ghost'}
              className={primary === 'delete' ? undefined : css.rowPrimary}
              // 进行中图标由 Button 原语按 loading 自动渲染（DESIGN §14.11：不要手写 Spinner）
              loading={pendingPrimary}
              disabled={pending !== null && !pendingPrimary}
              onClick={() => { onAction(primary, row) }}
            >
              {actionLabel(primary, encrypted, uiT)}
            </Button>
          ) : null}
        </div>
      </div>
      {/* **始终挂载**：展开/收回由 data-expanded 驱动 CSS 过渡。
          条件渲染会让「收回」没有收尾帧（节点先没了），动画根本播不出来。
          aria-hidden 让读屏在收起时不念到它；内容不可聚焦，所以不必加 inert。 */}
        <div className={css.artifactDetailWrap} id={detailId} aria-hidden={!expanded}>
          <div className={css.artifactDetailInner}>
            <ArtifactDetail row={row} formatTime={formatTime} />
          </div>
        </div>
      </div>
    </li>
  )
}

/** 加密行的主操作文案换成「解锁后导入」——动作仍是 import */
function actionLabel(capability: ArtifactCapability, encrypted: boolean, uiT: UiT): string {
  if (capability === 'import' && encrypted) return uiT('library.cap.unlockImport')
  return uiT(ARTIFACT_CAPABILITY_LABEL_KEY[capability])
}

/**
 * 产物行下拉菜单项构造：常规操作在前，删除等破坏性操作置于分隔线下方并标红。
 * 分隔线仅在「同时存在常规项与危险项」时插入，避免孤立分隔线。
 */
export function buildArtifactMenuItems(
  rest: readonly ArtifactCapability[],
  encrypted: boolean,
  uiT: UiT,
): MoreMenuItem[] {
  const regular = rest.filter((capability) => capability !== 'delete')
  const destructive = rest.filter((capability) => capability === 'delete')
  const items: MoreMenuItem[] = regular.map((capability) => ({
    id: capability,
    label: actionLabel(capability, encrypted, uiT),
    icon: CAPABILITY_ICON[capability],
  }))
  if (regular.length > 0 && destructive.length > 0) {
    items.push({ kind: 'separator' })
  }
  for (const capability of destructive) {
    items.push({
      id: capability,
      label: actionLabel(capability, encrypted, uiT),
      icon: CAPABILITY_ICON[capability],
      danger: true,
    })
  }
  return items
}

/**
 * ISO → 相对时间文案（「2 小时前」）；超过 7 天或时间读不出来 → null（整段不渲染）。
 *
 * 复用 `src/ui/overview-view.ts` 的 `relTime`（首页状态条同一个实现）——不在这里
 * 再写一份阈值，否则「几天算几天前」会出现两个口径。
 */
function relTimeLabel(iso: string, t: TranslateNS<'config-manager'>): string | null {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  const rt = relTime(Date.now(), ms)
  if (rt === null) return null
  if (rt.unit === 'now') return t('overview.time.now')
  if (rt.unit === 'min') return t('overview.time.min', { n: rt.n })
  if (rt.unit === 'hour') return t('overview.time.hour', { n: rt.n })
  return t('overview.time.day', { n: rt.n })
}
