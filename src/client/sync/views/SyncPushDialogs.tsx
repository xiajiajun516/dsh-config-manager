/**
 * 推送的两个弹窗：**只读预览**（「将推送什么」→ 确认后才真正上传）与**结果报告**。
 *
 * 从 `SyncPanel` 搬出来（2026-12-09，主文件顶到体量棘轮）：
 * 两段都是纯展示 + 三个回调，跟通道状态没有耦合 —— 壳层只传「已经投影好的视图」。
 *
 * 口径保持原样（搬移不改行为）：
 *  - 预览弹窗 `wide`：分区逐行 + force 勾选 + 「取消 / 确认推送」；
 *  - `forcePush` 仍由壳层持有（它与 agent 侧的 `force` 是同一个开关，只是给了等价入口，issue 140）；
 *  - 结果弹窗的 `cardStyle` 宽度 640 / `85vh` 与正文 `70vh` 是**既有值**，原样搬。
 */
import type { TranslateNS } from '../../client-types.ts'
import type { SectionId } from '../../../schema/types.ts'
import type { UiT } from '../../../ui/i18n/i18n.ts'
import type { SyncPushPreviewView, SyncPushReport } from '../api/sync-api.ts'
import type { PushReportView } from '../store/sync-view.ts'
import { pushPreviewBlocked } from '../store/sync-view.ts'
import { Banner, Button, Checkbox } from '../../common/primitives/ui.tsx'
import { Modal } from '../../common/primitives/Modal.tsx'
import { redact } from '../../../security/redaction.ts'
import { PushPreviewCard } from '../cards/PushPreviewCard.tsx'
import { PushReportSections } from './PushReportSections.tsx'
import css from '../../config-manager.module.css'

export interface SyncPushDialogsProps {
  t: TranslateNS<'config-manager-sync'>
  uiT: UiT
  /** 分区可读名（不渲染裸 `SectionId`） */
  sectionName: (id: SectionId) => string
  /** 预览数据（`null` = 还没取到） */
  preview: SyncPushPreviewView | null
  previewOpen: boolean
  /** 「就算内容没变也新建快照」：壳层持有（点开与 agent 侧的 force 同一个开关） */
  forcePush: boolean
  /** 推送在飞（`state.busy === 'push'`）：预览弹窗所有可点项都据此禁用 */
  busy: boolean
  pushReport: SyncPushReport | null
  /** 已投影的结果视图（`pushReportView` 的产物；`null` = 不显示结果弹窗） */
  reportView: PushReportView | null
  /** 远端最新快照（预览卡说「最新那份是什么时候、哪台机器」；没有就是 `null`） */
  latestSnapshot?: { readonly createdAt: string; readonly deviceName?: string } | null
  onClosePreview: () => void
  onForceChange: (next: boolean) => void
  onConfirmPush: () => void
  onCloseReport: () => void
}

/** 推送预览 + 结果。 */
export function SyncPushDialogs({
  t,
  uiT,
  sectionName,
  preview,
  previewOpen,
  forcePush,
  busy,
  pushReport,
  reportView,
  latestSnapshot,
  onClosePreview,
  onForceChange,
  onConfirmPush,
  onCloseReport,
}: SyncPushDialogsProps) {
  return (
    <>
      {/* P0-②：push 前只读预览（不写远端，只展示「将推送什么」；Radix Modal） */}
      <Modal
        open={previewOpen}
        onClose={onClosePreview}
        title={t('syncflow.pushPreviewTitle')}

        busy={busy}
        className={css.dialogSync}>
        <Modal.Header
          title={t('syncflow.pushPreviewTitle')}
          closeLabel={t('common.close')}
          onClose={onClosePreview}
          closeDisabled={busy}
        />
        <Modal.Body scroll>
          <PushPreviewCard preview={preview} t={t} uiT={uiT} sectionName={sectionName} latestSnapshot={latestSnapshot} />
          {/* issue 140：内容没变时缺省不新建快照（远端不再堆重复快照）。要「就算一样也新建」
              必须显式勾选 —— 与 agent 侧的 force 是同一个开关，只是给了等价入口。 */}
          <Checkbox
            checked={forcePush}
            onChange={onForceChange}
            disabled={busy}
            label={t('syncflow.pushForce')}
          />
        </Modal.Body>
        <Modal.Footer>
          <Button variant="ghost" disabled={busy} onClick={onClosePreview}>
            {t('syncflow.cancel')}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={busy || pushPreviewBlocked(preview, forcePush)}
            onClick={onConfirmPush}
          >
            {t('syncflow.pushConfirm')}
          </Button>
        </Modal.Footer>
      </Modal>

      {/* 推送结果（Radix Modal）：宽度 / 高度是既有值，原样保留 */}
      <Modal
        open={pushReport !== null && reportView !== null}
        onClose={onCloseReport}
        title={t('push.title')}
        cardStyle={{ width: 'min(640px, 100%)', maxHeight: '85vh' }}
        className={css.dialogSync}>
        <Modal.Header title={t('push.title')} closeLabel={t('common.close')} onClose={onCloseReport} />
        <Modal.Body scroll style={{ maxHeight: '70vh' }}>
          {reportView !== null && (<>
            <Banner kind={reportView.kind === 'ok' ? 'ok' : reportView.kind === 'skipped' ? 'info' : 'error'}>
              {reportView.headline}
            </Banner>
            {reportView.sections.length > 0 && (
              <PushReportSections sections={reportView.sections} counts={reportView.counts}
                sectionName={(id) => sectionName(id as SectionId)} label={t('sections.title')} />
            )}
            {reportView.warnings.length > 0 && (
              <div>
                <span className={css.fieldLabel}>{t('warnings.title')}</span>
                <ul className={css.warnList}>
                  {reportView.warnings.map((w, i) => <li key={i}>{redact(w)}</li>)}
                </ul>
              </div>
            )}
          </>)}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="primary" onClick={onCloseReport}>{t('common.close')}</Button>
        </Modal.Footer>
      </Modal>
    </>
  )
}
