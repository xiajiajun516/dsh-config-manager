/**
 * 「我的配置」已上传列表 —— t49 物理拆分：从 MyConfigsView.tsx 的 renderList 段原样提取。
 * 条目投影（徽章 / 汇总）仍由容器用 my-configs-view.ts 的纯模型装配后传入，本文件只渲染；
 * 行操作一律回调上抛（更新 / 装回 / 删除确认 / 刷新）。
 *
 * 定稿裁决 2（2026-12-09）：行内只留 `更新` / `装回本地` / `⋯`，实心红「删除」收进 `⋯` 菜单。
 * 菜单的**集合与顺序**由 `row-menu.ts` 的 `marketRowMenuItems` 给出，点下去的**意图**由
 * `marketRowMenuIntent` 给出 —— 本文件只把三种意图分别接到三个不同的出口，不在这里另拼一份菜单：
 *   打开仓库 → 外链；查看收录 PR → 外链；删除 → 二次确认（真删在容器侧）。
 *
 * 某个动作在跑时，把它的触发器原地换成 `Spinner(动作名)`（同 `library/ArtifactRow.tsx` 的做法）：
 * 只留一个圈的话，用户看不出跑的是「删除」还是「装回本地」。
 */
import type { TranslateNS } from '../client-types.ts'
import type { MyItemEntry } from './my-configs-api.ts'
import type { ItemStatusBadge, MyInstallState, MyItemView, MyItemsSummary } from './my-configs-view.ts'
import { redact } from '../../security/redaction.ts'
import { Badge, Banner, Button, Card, Empty, Spinner } from '../common/primitives/ui.tsx'
import { MoreMenu } from '../common/primitives/MoreMenu.tsx'
import type { MoreMenuItem } from '../common/primitives/MoreMenu.tsx'
import { SkeletonRows } from '../common/feedback/Skeleton.tsx'
import { marketRowMenuIntent, marketRowMenuItems, marketRowMenuLabelKey } from './row-menu.ts'
import type { MarketRowMenuAction } from './row-menu.ts'
import css from '../config-manager.module.css'

/** 列表行（容器用 itemStatusFromHost + toMyItemView 装配） */
export interface MyConfigsListItemView {
  entry: MyItemEntry
  view: MyItemView
  badge: ItemStatusBadge
}

export interface MyConfigsListProps {
  /** 市场字典（与 MyConfigsView 同一个 t） */
  t: TranslateNS<'config-manager-market'>
  /** 已上传条目（受控；null = 尚未加载） */
  myItems: MyItemEntry[] | null
  /** 列表加载错误（已 redact；null = 无） */
  myItemsError: string | null
  /** 列表刷新中 */
  listLoading: boolean
  /** 条目投影行（含状态徽章） */
  itemViews: readonly MyConfigsListItemView[]
  /** 列表汇总（徽章计数） */
  summary: MyItemsSummary
  /** 装回本地状态（装回按钮的禁用判定 + 「本行正在下载」的 Spinner 判定） */
  install: MyInstallState | null
  /** 正在删除的条目 id（跨挂载：`in-flight` 载荷；行级 spinner + 防重复点击） */
  deletingId: string | null
  /** 刷新列表 */
  onRefresh: () => void
  /** 请求删除确认（受控：由容器上抛 MarketPanel） */
  onChangeDeleteConfirm: (id: string | null) => void
  /** 更新条目：预填表单向导 + 打开弹窗（容器按既有顺序执行） */
  onOpenUpdate: (entry: MyItemEntry) => void
  /** 装回本地：进入向导页（容器负责免责前置） */
  onOpenInstall: (entry: MyItemEntry) => void
}

export function MyConfigsList({
  t, myItems, myItemsError, listLoading, itemViews, summary, install, deletingId,
  onRefresh, onChangeDeleteConfirm, onOpenUpdate, onOpenInstall,
}: MyConfigsListProps) {
  return (
    /* 视觉稿 T-05：卡片自带一条列表头（h34、下边框），行贴在卡内（p0 0 12），不再用 Card 的 12px 内边距 */
    <Card className={css.marketMyListCard}>
      <div className={css.marketMyListHead}>
        <span className={css.groupLabel}>{t('myconfigs.list.title')}</span>
        {/* 撑开剩余空间：Badge 与刷新按钮成组贴右，刷新按钮为该行最右元素 */}
        <span className={css.statusSpacer} />
        {myItems !== null && (
          <Badge kind="info">
            {t('myconfigs.list.summary', {
              total: String(summary.total),
              listed: String(summary.listed),
              pending: String(summary.pendingPr),
              none: String(summary.notListed),
            })}
          </Badge>
        )}
        <Button loading={listLoading} onClick={() => { onRefresh() }}>
          {t('myconfigs.list.refresh')}
        </Button>
      </div>
      {myItemsError !== null && <Banner kind="error">{redact(myItemsError)}</Banner>}
      {listLoading && myItems === null && <SkeletonRows count={5} label={t('myconfigs.list.loading')} />}
      {!listLoading && myItems !== null && myItems.length === 0 && <Empty>{t('myconfigs.list.empty')}</Empty>}
      {/* 视觉稿 T-05：每行「名称+版本 / 动作」一行，徽章行在下方；行间 1px 分隔，列表限高内滚 */}
      {!listLoading && itemViews.length > 0 && (
        <div className={css.marketMyItemList}>
          {itemViews.map(({ entry, view, badge }) => {
            /** 菜单项：集合与顺序来自 row-menu.ts（能力缺失的项不出现，危险项前才有分隔线） */
            const menuItems: MoreMenuItem[] = []
            for (const item of marketRowMenuItems({
              openRepo: entry.repoUrl !== '',
              viewPr: badge.kind === 'warn' && (badge.prUrl ?? '') !== '',
              delete: true,
            })) {
              if (item.separatorBefore) menuItems.push({ kind: 'separator' })
              menuItems.push({ id: item.id, label: t(marketRowMenuLabelKey(item.id)), danger: item.danger })
            }
            /** 本行正在装回本地（下载中）：行内按钮换成「转圈 + 动作名」 */
            const downloading = install !== null && install.itemId === view.id
              && install.detail === null && install.error === null
            /** 本行正在删除：`⋯` 换成「转圈 + 动作名」（删除是菜单里唯一会跑的动作） */
            const deleting = deletingId === view.id
            return (
              <div key={view.id} className={css.marketMyItem}>
                <div className={css.marketMyItemTop}>
                  <div className={css.marketMyItemTitle}>
                    <span className={css.conflictId}>{view.name}</span>
                    {view.version !== '' && <Badge kind="info">{view.version}</Badge>}
                  </div>
                  <div className={css.marketMyItemActions}>
                    <Button onClick={() => { onOpenUpdate(entry) }}>{t('myconfigs.item.update')}</Button>
                    {downloading ? (
                      <Spinner label={t('myconfigs.item.install')} />
                    ) : (
                      <Button
                        disabled={install !== null && install.detail === null}
                        onClick={() => { onOpenInstall(entry) }}
                      >
                        {t('myconfigs.item.install')}
                      </Button>
                    )}
                    {/* `⋯`：打开仓库 / 查看收录 PR /（分隔线）删除。
                        deletingId 来自 `in-flight` 的载荷（跨挂载）：spinner 落在被删的那一行，
                        其余行在删除期间一并禁用（闸门在容器侧，点别的行也不会有第二份请求）。 */}
                    {deleting ? (
                      <Spinner label={t('market.delete')} />
                    ) : (
                      <MoreMenu
                        mode="command"
                        items={menuItems}
                        label={t('market.moreActions')}
                        disabled={deletingId !== null}
                        onSelect={(actionId) => {
                          // 三种意图各接一个出口（row-menu.ts 保证 kind 互不相同，这里穷举 switch）
                          const intent = marketRowMenuIntent(actionId as MarketRowMenuAction, view.id)
                          switch (intent.kind) {
                            case 'open-repo':
                              openExternal(entry.repoUrl)
                              return
                            case 'view-pr':
                              openExternal(badge.prUrl ?? '')
                              return
                            case 'confirm-delete':
                              onChangeDeleteConfirm(intent.itemId)
                              return
                          }
                        }}
                      />
                    )}
                  </div>
                </div>
                <div className={css.marketMyItemMeta}>
                  <Badge kind={badge.kind}>{badge.text}</Badge>
                  {view.stars !== undefined && (
                    <Badge kind="info">{t('list.stars', { count: String(view.stars) })}</Badge>
                  )}
                  {view.author !== '' && <Badge kind="info">{view.author}</Badge>}
                  {view.updatedAt !== '' && <Badge kind="info">{view.updatedAt}</Badge>}
                  {view.categories.map((c) => <Badge key={c} kind="info">{c}</Badge>)}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}

/**
 * 菜单项打开外链：与 `<Button href>` 走**同一条**浏览器路径（`<a target="_blank" rel="noreferrer">`）。
 *
 * 不用 `window.open`：宿主 webview 里它常被拦，且参数写错就漏 `noopener`（新页能拿到 `window.opener`）。
 * 菜单项是 `div role="menuitem"`，本身没有 href，只能程序化点一次同形状的 `<a>`。
 * 空串直接返回：能力判定（`entry.repoUrl !== ''`）已把该项挡在菜单外，这里是兜底。
 */
function openExternal(url: string): void {
  if (url === '') return
  const link = document.createElement('a')
  link.href = url
  link.target = '_blank'
  link.rel = 'noreferrer'
  document.body.appendChild(link)
  link.click()
  link.remove()
}
