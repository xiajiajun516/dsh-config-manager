/**
 * t42 物理拆分（从 SyncPanel.tsx 抽出的渲染段；同领域目录平铺）。
 *
 * 为什么它值得单独一个文件：这张卡有**四条**并列提示带（只读说明 / 首次基线 / 加密 /
 * 含凭据），issue #91 又补了第五条「引擎告警」、ADV-16 补了第六条「这次不进最新快照的分区」——
 * 留在主文件里只会把
 * `SyncSettingsView.test.ts` 的行数棘轮一节节往上抬（该棘轮的口径：新增行必须是
 * 确实无法下沉的装配；能抽就抽，而不是调上限）。
 *
 * 约定（与 AutosyncCard / WorkDirCard 一致）：只接收「渲染所需的数据」；
 * 渲染模型仍来自 `./sync-view.ts` 的 `pushPreviewView`（纯函数、node 单测覆盖），本文件零逻辑。
 */
import type { TranslateNS } from '../../client-types.ts'
import type { SyncPushPreviewView } from '../api/sync-api.ts'
import type { UiT } from '../../../ui/i18n/i18n.ts'
import type { SectionId } from '../../../schema/types.ts'
import { Banner, Card, Chip } from '../../common/primitives/ui.tsx'
import { pushPreviewItemTotal, pushPreviewView, pushRowStatusKey } from '../store/sync-view.ts'
import { remoteCountText, remoteCountTone } from '../store/remote-count.ts'
import { formatDateTime } from '../store/history-model.ts'
import css from '../../config-manager.module.css'

/** P0-②：push 预览内容（绑 src/ui/i18n/i18n.ts 的 UiT 文案；纯展示，无敏感字段）。 */
export function PushPreviewCard({ preview, t, uiT, sectionName, latestSnapshot }: {
  preview: SyncPushPreviewView | null
  t: TranslateNS<'config-manager-sync'>
  uiT: UiT
  sectionName: (id: SectionId) => string
  /**
   * 远端最新快照（SY-07，2026-12-09）：Mockup 要「远端已有一份更新的快照（2 小时前，来自工作台式机）」。
   * 本机没有「它比我新」的判据（基线只回布尔），所以只如实说「最新那份是什么时候、哪台机器」——
   * `deviceName` 缺失就不追加（旧快照不显示空占位）。
   */
  latestSnapshot?: { readonly createdAt: string; readonly deviceName?: string } | null
}) {
  const view = pushPreviewView(preview, uiT, { sectionName })
  if (view === null) return null
  if (view.error !== null) return <Banner kind="error">{view.error}</Banner>
  // 远端快照数那一行的文案/档位全由 remote-count.ts 决定（渲染处不写分档 if）
  const countText = remoteCountText(view.remoteSnapshotCount, t)
  // 本轮载荷的项数合计（沿用行不计：那不是本轮导出的字节）
  const itemTotal = pushPreviewItemTotal(view.rows)
  return (
    <div>
      <Banner kind="info">{view.headline}</Banner>
      {itemTotal > 0 && (
        <div className={css.hint}>{t('syncflow.pushPreviewTotal', { n: String(itemTotal) })}</div>
      )}
      {latestSnapshot !== undefined && latestSnapshot !== null && (
        <div className={css.hint}>
          {t('syncflow.pushPreviewLatestRemote', { time: formatDateTime(latestSnapshot.createdAt) })}
          {latestSnapshot.deviceName === undefined ? '' : ' · ' + latestSnapshot.deviceName}
        </div>
      )}
      {/* 显式窄化的后果（ADV-16 / 计划 §11.3）：这些分区这次不会进远端最新快照，历史快照仍在。
          语气是提示不是错误（推送照样进行），也不做二次确认 —— 文案由 sync-view.ts 出，渲染处不写 if */}
      {view.remoteDropHint !== '' && <Banner kind="info">{view.remoteDropHint}</Banner>}
      {/* 三档分开说（ADV2-B-2）：undefined = 远端快照数未知（引擎读不出远端时删了键），
          0 = 确知为空/首次推送，正数 = 有几份。heldReason 非空时引擎早退、根本没列远端
          （remoteSnapshotCount 恒 0）—— 那一档不当「首次基线」渲染 */}
      {view.heldReason === null && countText !== null && (
        <Banner kind={remoteCountTone(view.remoteSnapshotCount)}>{countText}</Banner>
      )}
      {view.encryptedHint !== '' && <Banner kind="warn">{view.encryptedHint}</Banner>}
      {view.credentialsHint !== '' && <Banner kind="warn">{view.credentialsHint}</Banner>}
      {/* 引擎告警（分区导出失败已跳过 / 本地源插件未打包 ⇒ 该分区不做「无变化」断言，issue #91）：
          如实上屏 —— 否则预览的分区数会静静地少，或者某个分区永远显示「有变化」而无解释 */}
      {view.hint !== '' && <Banner kind="warn">{view.hint}</Banner>}
      {/* 体积超阈值（单分区 > 100 MiB / 合计 > 500 MiB）只告警不阻断：大附件照推，用户自己决定要不要先清理。
          文案由 sync-view.ts 的 pushSizeWarnings 出，渲染处不写分档 if */}
      {view.sizeWarn.map((warn) => <Banner key={warn} kind="warn">{warn}</Banner>)}
      <Card className={`${css.card} ${css.pushPreviewCard}`}>
        <div className={css.groupLabel}>{t('syncflow.pushPreviewSections')}</div>
        <div className={css.planScroll}>
          <ul className={css.reportList}>
            {view.rows.map((row) => (
              <li key={row.section}>
                {/* 徽章分三态（沿用 / 有改动 / 无改动）：沿用不是「无改动」，来源必须能读出来 */}
                <Chip>{t(pushRowStatusKey(row))}</Chip>
                {' '}{sectionName(row.section)}
                {/* 计数与体积都是「本轮载荷」口径（ADV-15）：沿用行不是本轮导出的字节，
                    连 count 一起不渲染 —— 引擎给的那 0 是占位，写成「· 0」会被读成「这一行是空的」 */}
                {row.preserved !== true && <> · {row.count}{row.sizeText !== '' && <> · {row.sizeText}</>}</>}
              </li>
            ))}
          </ul>
        </div>
      </Card>
    </div>
  )
}
