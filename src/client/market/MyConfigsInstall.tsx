/**
 * 「我的配置」装回本地向导页 —— t49 物理拆分：从 MyConfigsView.tsx 的 renderInstall 段
 * 原样提取。页面外壳（标题 + 返回按钮 + viewBody）留在容器里，本文件只渲染
 * 「下载中 / 下载失败 / 详情审阅」这一块，并复用市场侧同一个 MarketImportReview。
 * 状态与提交仍在容器：本文件只读 install / installRef 并回调 patchInstall。
 *
 * M-5 定稿（2026-12-09）：与 M-2 **共用同一套五步**（稿只画一次），所以供应链警示与徽章行
 * 不再在页头重复 —— 它们已经在 `MarketImportReview` 的预览步里。本文件只剩三种前置形态：
 * 下载中（骨架 + 一句「落地后进同一套五步」）、下载失败（结论 + 零写入 + 返回 / 重试）、
 * 详情审阅（直接交给 MarketImportReview）。
 */
import type { TranslateNS } from '../client-types.ts'
import type { ConfigManagerApi } from '../api.ts'
import type { UiT } from '../../ui/i18n/i18n.ts'
import type { MyInstallState } from './my-configs-view.ts'
import type { Selection } from '../../ui/selection/selection-model.ts'
import { redact } from '../../security/redaction.ts'
import { Button } from '../common/primitives/ui.tsx'
import { Skeleton } from '../common/feedback/Skeleton.tsx'
import { marketDetailView } from './market-view.ts'
import { MarketImportReview } from './MarketImportReview.tsx'
import css from '../config-manager.module.css'

export interface MyConfigsInstallProps {
  /** 装回本地全量状态（非 null：容器已保证 installOpen 且 install 存在时才渲染） */
  install: MyInstallState
  /** 最近一次 install 全量（取 zipPath 用；与容器同一个 ref，避免闭包过期） */
  installRef: { current: MyInstallState | null }
  /** 编辑中的分区勾选（由容器经 ui/overview/my-configs-view.ts 的 myPickerSelection 装配） */
  pickerSelection: Selection | null
  /** 详情展示用的仓库 URL（容器经 myEntryRepoUrl 兜底目标仓库） */
  repoUrl: string
  /** 主 ConfigManagerApi（executeImportPlan 等） */
  importApi: ConfigManagerApi
  /** 市场字典（与 MyConfigsView 同一个 t） */
  t: TranslateNS<'config-manager-market'>
  /** config-manager 字典（级联树 / 分区名 / 冲突决策；与 MarketPanel 同一份） */
  cmT: TranslateNS<'config-manager'>
  /** 展示层翻译器（marketDetailView 用；= meApi.t） */
  uiT: UiT
  /** 装回本地状态局部提交（容器实现：写 ref → setState → 镜像切片上抛） */
  patchInstall: (patch: Partial<MyInstallState>) => void
  /** 返回「我的配置」列表（下载失败态的出口；容器 = closeInstall） */
  onBack?: () => void
  /** 重试下载（下载失败态；容器用最近一次装回的条目重走 runDownload） */
  onRetry?: () => void
}

export function MyConfigsInstall({
  install, installRef, pickerSelection, repoUrl, importApi, t, cmT, uiT, patchInstall, onBack, onRetry,
}: MyConfigsInstallProps) {
  const { detail } = install
  const detailView = detail !== null ? marketDetailView(detail, detail.repo ?? repoUrl, true, uiT) : null
  return (
    <>
      {/* 下载中（稿 download 态）：骨架 + 一句「落地后进同一套五步」。
          install.error 作失败标记守卫：失败时 detail 恒为 null，不守卫会一直显示骨架。 */}
      {detail === null && install.error === null && (
        <>
          <Skeleton count={3} label={t('list.loading')} />
          <span className={css.hint}>{t('myconfigs.install.landing')}</span>
        </>
      )}
      {/* 下载失败（稿 downloadfail 态）：结论 + 零写入说明 + 返回我的配置 / 重试 */}
      {detail === null && install.error !== null && (
        <>
          <div className={css.statRow}>
            <span className={css.warnText}>{t('myconfigs.install.failedBanner', { message: redact(install.error) })}</span>
          </div>
          <span className={css.hint}>{t('myconfigs.install.zeroWrite')}</span>
          <div className={css.actionRow}>
            {onBack !== undefined && <Button onClick={onBack}>{t('detail.back')}</Button>}
            <span className={css.statusSpacer} />
            {onRetry !== undefined && (
              <Button variant="primary" disabled={install.importing} onClick={onRetry}>{t('common.retry')}</Button>
            )}
          </div>
        </>
      )}
      {/* 详情审阅：与「浏览条目详情」共用同一个组件（R4d）—— 五步只画一次（稿 same 态）。
          装回本地是自己的条目 ⇒ 不传 `source`，预览步因此只有「安装内容」卡（没有「非官方审核」那层）。 */}
      {detail !== null && detailView !== null && detailView.canImport && pickerSelection !== null && (
        <MarketImportReview
          importApi={importApi}
          t={t}
          cmT={cmT}
          zipPath={detail.zipPath}
          plan={detail.plan}
          selection={pickerSelection}
          onSelectionChange={(next) => {
            const zipPath = installRef.current?.detail?.zipPath
            if (zipPath === undefined) return
            patchInstall({ selectionState: { zipPath, selection: next } })
          }}
          resolutions={install.conflictResolutions}
          onResolutionsChange={(next) => { patchInstall({ conflictResolutions: next }) }}
          onPlanChange={(plan) => {
            const cur = installRef.current
            if (cur === null || cur.detail === null) return
            patchInstall({ detail: { ...cur.detail, plan } })
          }}
          importing={install.importing}
          onImportingChange={(value) => { patchInstall({ importing: value }) }}
          result={install.importResult}
          onResultChange={(result) => { patchInstall({ importResult: result }) }}
          onErrorChange={(message) => { patchInstall({ error: message }) }}
          itemName={detail.name}
          onBack={onBack}
        />
      )}
      {/* R-07：装回本地导入结果已由全局 Toast 送达（原 importResult Banner 移除） */}
    </>
  )
}
