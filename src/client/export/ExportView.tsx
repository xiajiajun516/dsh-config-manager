/**
 * 导出页（Export —— Workbench Rebuild 2026-09，绑 src/ui/export-flow.ts 的 ExportFlow 控制器）。
 *
 * 布局（564px 画布，致密单列；UI-26：旧描述里的「快速/自定义模式分段」与「预览弹窗」都不存在了）：
 *   1. 工具栏：「选择要导出的内容」（ghost）+「开始导出」（primary）+ 一行模式提示
 *   2. 安全选项（分组标题）：加密备份 / 导出密钥 复选 +（加密时）密码双列内联
 *   3. 命名行（分组标题）：自定义文件名 + 备注 双列（各带常驻规则提示）
 *   4. 进度条 / 结果报告 + 自动下载提示
 *   5. 页尾「本次将导出」构成卡（Card.fillViewport + .compositionViewport 内滚；
 *      承担 DESIGN.md 的 Canvas 纪律，数字与选择器 footer 同源）
 *   6. 内容选择弹窗（Modal size="lg" + ContentPicker）：分区 → 最小可拆单元
 *
 * 业务能力：
 * - 默认勾选 = 推荐分区（ExportFlow.quickSelection()，可迁移、非设备专属），之后由内容选择器调整；
 * - 选择器按分区 / 逐条目调整（设备相关 / 敏感分区以内联徽章 + 页内警示标注）；
 * - 安全选项：加密备份（AES-256-GCM）与导出密钥两个独立选项；勾选导出密钥自动联动
 *   勾选加密（密钥绝不明文），取消加密一并取消导出密钥（includeSecrets ⇒ encrypt）；
 * - 自定义文件名（失焦自动补全 .zip；合法性校验与宿主一致）+ 备注；
 * - 内容清单经 export-preview 端点只读拉取（零写入；逐分区惰性缓存，页面挂载即按当前勾选预热）；
 * - 密码仅内存（api.exportPassword 随请求体传输，绝不落盘/入 sessionStorage）；
 * - 导出完成自动下载到浏览器「下载」目录（可再手动下载）。
 *
 * m2：全部 UI 状态由模块级 runStore 持有（切页/关面板不重建、刷新恢复），
 * 控制器实例（ExportFlow）由 store 缓存复用。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ChangeEvent } from 'react'
import { normalizeExportFileName } from '../../ui/export-flow.ts'
import {
  applySessionParentCoupling, applySessionWorkspaceCoupling, buildExportRequest, couplingInventorySections,
  pickerSummary, sameSelection,
  type Selection, type SelectionSection,
} from '../../ui/selection-model.ts'
import { formatBytes } from '../../ui/report.ts'
import {
  confirmBadgeOf,
  newlyConfirmedUnits,
  revertConfirmedSelection,
} from '../../ui/extras-confirm-view.ts'
import type { ExtrasConfirmPrompt } from '../../ui/extras-confirm-view.ts'
import type { SectionId } from '../../schema/types.ts'
import type { TranslateNS } from '../client-types.ts'
import { resolveFailedSections } from '../api.ts'
import type { ConfigManagerApi, ExportPreviewResponse } from '../api.ts'
import { runStore } from '../run-store.ts'
import { Banner, Button, Card, Checkbox, Chip } from '../common/primitives/ui.tsx'
import { ConfirmDialog } from '../common/primitives/ConfirmDialog.tsx'
import { ContentPicker } from '../common/data/ContentPicker.tsx'
import { SectionComposition } from './SectionComposition.tsx'
import { sectionLabel, sectionLabeler } from '../common/data/section-labels.ts'
import { Modal } from '../common/primitives/Modal.tsx'
import { PreviewIcon } from '../common/primitives/Icon.tsx'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { ProgressBar } from '../common/feedback/ProgressBar.tsx'
import { ReportView } from '../common/data/ReportView.tsx'
import { IdentityMigrationHint } from './IdentityMigrationHint.tsx'
import type { UiT } from '../../ui/i18n.ts'
import type { IdentityMigrationPreview } from '../../core/selection-model.ts'
import { toast } from '../common/feedback/toast-store.ts'
import { redact } from '../../security/redaction.ts'
import css from '../config-manager.module.css'

/**
 * 宿主/错误文本渲染前统一过 redact（AGENTS.md §UI 硬性规则 7；client-F4）。
 * 单列成一行：plan-text-redaction.test.ts 的「按渲染点」登记表需要一个唯一锚点。
 */
const redactErrorText = (err: unknown): string => redact(err instanceof Error ? err.message : String(err))

export interface ExportViewProps {
  api: ConfigManagerApi
  t: TranslateNS<'config-manager'>
  /**
   * P1-1b：勾选迁移预览用的展示层翻译器（`ui/i18n.ts` 的 UiT）。
   * 缺省时迁移提示整块不渲染（开关关着 / 旧宿主），导出页行为与改造前一致。
   */
  uiT?: UiT
  /**
   * P1-1b：`previewIdentityMigration` 的结果（身份迁移会映射多少勾选、多少映射不上）。
   * 缺省 = 没有迁移事实 ⇒ 不渲染任何提示。**开关关着时宿主不会给这个值。**
   */
  identityMigration?: IdentityMigrationPreview
}

/**
 * 导出页：Quick/Custom 切换 → 勾选/密码 → 执行 → 进度 → 报告 → 自动下载。
 */
export function ExportView({ api, t, uiT, identityMigration }: ExportViewProps) {
  // m2：状态统一来自模块级 store（sessionStorage 持久化；切页不重建）
  const state = useSyncExternalStore(runStore.subscribe, runStore.getSnapshot)
  const exp = state.export
  // 控制器实例由 store 缓存复用（切页 / 关面板不重建）
  const flow = runStore.exportFlow(api)

  const selection = exp.selection
  /** Phase 1：被排除的最小可拆单元 id（稀疏 —— 默认全选） */
  const excludedUnits = exp.excludedUnits
  const includeSecrets = exp.includeSecrets
  const encrypt = exp.encrypt
  /** P0-④：自定义导出文件名（.zip；空 = 宿主自动命名；仅表单非敏感字段） */
  const fileName = exp.fileName
  /** P0-④：导出备注（写入备份列表显示；非敏感） */
  const note = exp.note
  // 密码字段仅内存（store 的敏感字段，绝不序列化进 sessionStorage）
  const password = exp.password
  const passwordConfirm = exp.passwordConfirm
  const running = exp.running
  const progress = exp.progress
  const result = exp.result
  const error = exp.error
  /** 下载进行中（瞬态 UI） */
  const [downloading, setDownloading] = useState(false)
  /** 下载防重入 ref */
  const downloadingRef = useRef(false)
  /** Phase 1：内容选择器（分区 → 最小可拆单元）开关 */
  const [pickerOpen, setPickerOpen] = useState(false)
  /** 已取到的分区条目清单（按分区惰性缓存：打开选择器时不把 sessions 全量读一遍） */
  const [inv, setInv] = useState<Record<string, ExportPreviewResponse['sections'][number]>>({})
  /**
   * 正在读取清单的**分区**列表（逐分区记账，不是一个 boolean）。
   * 用途：用户勾一个新分区时立刻给出遮罩 + 加载动画 —— sessions 这类大分区要读很久，
   * 没有反馈会被当成卡死（用户实测反馈）。
   */
  const [invPending, setInvPending] = useState<SectionId[]>([])
  const invLoading = invPending.length > 0
  /**
   * 清单**读取失败**的分区（逐分区记账，不是一个数字）。
   * 用途（UI-07）：失败分区行内标注「读取失败 · 将整体导出」并抑制误导性的「已选 0/0」——
   * 引擎对清单缺失的分区按**整体导出**处理（见 src/ui/selection-model.ts 的 buildExportRequest），
   * 界面必须如实陈述这一点。
   */
  const [invFailed, setInvFailed] = useState<SectionId[]>([])
  /** 正在请求中的分区（防止同一分区被并发重复请求） */
  const invInFlight = useRef<Set<string>>(new Set())
  /**
   * 待确认的「整棵顶层目录」授权（计划 §3j / RT16-6）。
   *
   * 为什么在视图层拦：`extras` 的单元可能是**一整棵顶层目录**（适配器按 >200 文件 / >50 MiB
   * 挂 `needsConfirm`），一次勾选就等于把它们全部导出。适配器只给事实、不弹窗（见
   * `ExportUnit.needsConfirm` 的注释），弹窗属于视图层。这里保存「用户刚刚做出的那个选择」，
   * 确认后按原样落库，取消则只退回本次要授权的单元（不动同期别的勾选变化）。
   */
  const [pendingConfirm, setPendingConfirm] = useState<{ next: Selection; prompt: ExtrasConfirmPrompt } | null>(null)

  /** P1-1b：由 /export-preview 响应带回的勾选迁移预览（stableIdentity 未开或无事实时保持 undefined） */
  const [previewMigration, setPreviewMigration] = useState<IdentityMigrationPreview | undefined>(undefined)

  /** 拉取指定分区的条目清单（已取过的不重复请求）。 */
  const fetchInventory = async (sections: SectionId[]): Promise<void> => {
    const todo = sections.filter((s) => inv[s] === undefined && !invInFlight.current.has(s))
    if (todo.length === 0) return
    for (const s of todo) invInFlight.current.add(s)
    setInvPending((prev) => [...prev, ...todo.filter((s) => !prev.includes(s))])
    try {
      const persisted = runStore.getSnapshot().export.excludedUnits
      const result = await api.exportPreview(todo, persisted.length > 0 ? persisted : undefined)
      if (result.identityMigration !== undefined) setPreviewMigration(result.identityMigration)
      setInv((prev) => {
        const next = { ...prev }
        for (const s of result.sections) next[s.section] = s
        return next
      })
      /**
       * 失败分区（t7）：宿主给的**精确清单** `result.failedSections` 优先，缺失时回退到
       * 「请求了但没回来」的推断 —— 解析逻辑在 API 层（`resolveFailedSections`，node 可测），
       * 组件只调用；旧宿主没有该字段时行为与改造前完全一致。
       */
      const failedNow = resolveFailedSections(todo, result)
      setInvFailed((prev) => [...new Set([...prev.filter((s) => !todo.includes(s)), ...failedNow])])
    } catch {
      // 请求整体失败（宿主异常 / 网络中断 / 另一项操作正持锁）：本次在途分区全部计为读取失败
      // （UI-07 的复现路径）。**不在这里弹横幅** —— 失败由行内「读取失败 · 将整体导出」表达，
      // 弹窗顶部再压一条整段错误既盖住了分区树，又把「另一个操作正在跑」说成一次读取错误。
      setInvFailed((prev) => [...new Set([...prev.filter((s) => !todo.includes(s)), ...todo])])
    } finally {
      for (const s of todo) invInFlight.current.delete(s)
      setInvPending((prev) => prev.filter((s) => !todo.includes(s)))
    }
  }

  /**
   * UI-04：页面加载即按**当前勾选**读取清单 —— 主页面的「本次将导出」数据块必须与选择器
   * 合计**同源**（同一个 pickerSummary / 同一份 inv），否则两处数字会对不上。
   * 仍然是逐分区惰性请求：默认勾选里不含 sessions / pluginFiles 这类大分区，
   * 勾选它们时本来也要读（与打开选择器同一条路径，工具栏按钮同步显示 Spinner）。
   * 勾选变化由 applyPicker 负责触发，这里只在挂载时补第一次。
   */
  useEffect(() => {
    void fetchInventory(couplingInventorySections(runStore.getSnapshot().export.selection))
    // 只在挂载时取一次；后续勾选变化由 applyPicker 触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 打开选择器：先取「当前已勾选分区」的清单（预设分区的常见路径一次到位）。 */
  const openPicker = (): void => {
    if (running) return
    setPickerOpen(true)
      // 与 pickerValue 同一来源，保证「打开就看到的」=「会导出的」
    void fetchInventory(selection)
  }

  /** 选择模型的分区：目录全量 + 已取到的单元清单。
   *  portability / sensitive 来自分类目录 —— 选择器据此渲染「设备相关 / 敏感」徽章（UI-09）。
   *  `unitsUnread` 标记「这个分区的清单还没读过」：未勾选的分区因此也照常可展开，展开时才去读
   *  （2026-10-12 用户反馈：此前必须先勾上整个分区，才能展开与逐项挑选条目）。 */
  const pickerNodes: SelectionSection[] = flow.categories.map((c) => {
    const got = inv[c.id]
    return {
      section: c.id,
      count: got?.count ?? 0,
      sizeBytes: got?.sizeBytes ?? 0,
      units: got?.items ?? [],
      // 没取到清单（含读取失败）→ 未读：展开即触发一次读取（失败分区也因此有了重试入口）
      unitsUnread: got === undefined,
      portability: c.portability,
      sensitive: c.sensitive === true,
      // 分组标题（导出目录本已按 EXPORT_GROUPS 排好；选择器只在变化处插一行，不重排）
      group: c.group,
    }
  })
  /**
   * 选择器展示 / 导出的分区集合 = store 里的 `selection`（**唯一来源**）。
   *
   * 这里曾有一个 `mode === 'quick' ? quickSelection() : selection` 分支：只要停在快速模式，
   * 选择器就**无视**用户勾选 —— 点「全不选」后仍显示默认分区。模式与分支已整体删除：
   * 只有一条导出流程，勾选状态就是唯一事实。
   */
  const pickerValue: Selection = { sections: selection, excluded: excludedUnits }

  /**
   * 工作区清单**到货后补一次联动**（issue #45 用户真机复验：链式选择必须真的生效）。
   *
   * 为什么需要：清单是异步逐分区拉的。用户勾一个对话/勾上会话分区时，若工作区清单还没到，`sessionIds`
   * 无处可读，联动只能空转（对应工作区不会自动勾上），而用户的点击动作早已结束。于是在清单到货后按
   * 「勾了会话 → 带上拥有它的工作区」补一次；方向**固定为 sessions**：绝不因为补联动去悄悄取消用户勾的会话。
   * 幂等：结果等价就不写库，避免自激渲染。
   */
  useEffect(() => {
    if (inv['workspaces'] === undefined) return
    // 先补「父对话 ↔ 子代理会话」闭包（`parentSessionId` 随会话清单到货，旧构建留下的勾选也在这里被补齐），
    // 再补「会话 → 工作区」。两条都是**只增不减**的正向闭包：绝不取消用户勾过的会话。
    const withParents = applySessionParentCoupling(pickerValue, pickerNodes)
    const next = applySessionWorkspaceCoupling(withParents, pickerNodes, 'sessions')
    if (sameSelection(next, pickerValue)) return
    runStore.patch({ export: { selection: next.sections, excludedUnits: next.excluded } })
    void fetchInventory(couplingInventorySections(next.sections))
    // 依赖只取「清单」与「当前选择」；pickerNodes / pickerValue 每次渲染都是新对象，放进依赖会自激
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inv, selection, excludedUnits])

  /** 本次会导出什么（选择器 → 请求参数）。同时用作「没有任何内容」的守卫。 */
  const exportRequest = buildExportRequest(pickerValue, pickerNodes)
  const nothingSelected = exportRequest.only.length === 0

  /**
   * UI-04：页面底部的「本次将导出」数据块（消灭底部空洞 + 不打开弹窗也能核对）。
   * 合计口径与选择器 footer **同源**（同一个 pickerSummary）；构成行只列真正会导出的分区。
   */
  /**
   * 附件是**推导出来的**（A6：选择器里没有附件分区）：请求里只有被勾选对话引用到的那几个对象。
   * 合计与构成必须按同一份白名单算 —— 否则界面会拿整库 596 个 / 162 MB 去报一个只带 12 张图的导出。
   */
  const attachmentWhitelist = exportRequest.includeItems?.attachments
  const effectiveNodes: SelectionSection[] = attachmentWhitelist === undefined
    ? pickerNodes
    : pickerNodes.map((n) => (n.section === 'attachments'
      ? { ...n, units: n.units.filter((u) => attachmentWhitelist.includes(u.id)) }
      : n))
  const effectiveValue: Selection = exportRequest.only.includes('attachments')
    ? { sections: [...pickerValue.sections, 'attachments'], excluded: pickerValue.excluded }
    : pickerValue
  const composition = effectiveNodes.filter((n) => exportRequest.only.includes(n.section))
  const summary = pickerSummary(effectiveValue, effectiveNodes)
  /**
   * 逐分区的清单读取状态（F-03）：**未读到的分区绝不显示 0 条目 / 0 B**。
   * 引擎对清单缺失的分区按整体导出处理 —— 显示 0 与真实行为语义相反，
   * 合计也会严重低报（实测 only=[settings,sessions] 时 sizeBytes 只算了 settings 的 1000B）。
   */
  const compositionRows = composition.map((n) => {
    const state: 'ready' | 'loading' | 'failed' =
      inv[n.section] !== undefined ? 'ready' : (invFailed.includes(n.section) ? 'failed' : 'loading')
    return { section: n.section, count: n.count, sizeBytes: n.sizeBytes, state }
  })
  /** 未读到清单的分区数（> 0 时合计必须标注「不少于该值」） */
  const unreadCount = compositionRows.filter((r) => r.state !== 'ready').length

  /**
   * UI-09：勾选里是否含「设备相关」分区（sessions / pluginFiles / credentialsStatus）。
   * 走 ExportFlow.validateSelection（结构化结果），文案与分区名在展示层组装 ——
   * 纯逻辑层不再产出中文文案。非阻断：只提示「跨设备导入时可能不适用」。
   */
  const deviceSpecific = flow.validateSelection(selection).deviceSpecific
  const deviceNames = deviceSpecific.map((id) => sectionLabel(id, t)).join(t('common.listSeparator'))
  /** UI-09：设备相关分区的就地警示（非阻断）。**保持单行**（.noticeLine 截断 + title 全文）——
   *  高度确定才能让公告位不抖动（见 .noticeSlot 注释）。 */
  const deviceWarning = deviceSpecific.length > 0
    ? (
      <Banner kind="warn">
        <span className={css.noticeLine} title={`${t('export.selectionWarnings')} ${deviceNames}`}>
          {t('export.selectionWarnings')} {deviceNames}
        </span>
      </Banner>
    )
    : null

  /**
   * 公告位内容（页面与选择器弹窗共用同一个槽位）：
   * 只承载「设备相关」这一条非阻断警示。「未勾选」不再单独出 Banner ——
   * 它与「本次将导出」卡片里的空态是同一件事（同屏第二次说），
   * 且主按钮同时置灰（disabled={nothingSelected}），槽位高度由 .noticeSlot 固定。
   */
  const notice = deviceWarning

  /** 选择器变更：直接落库（不再有「切换模式」这一步）。 */
  const applyPicker = (next: Selection): void => {
    /**
     * 整棵顶层目录（`needsConfirm`）：先问一句再落库 —— 一次点击不该悄悄授权一整棵树。
     * 判据在 `src/ui/extras-confirm-view.ts`（纯函数、已单测）：只认**本次新变选中**的单元，
     * 已勾着的不会因为别处改动而反复弹窗。
     */
    const prompt = newlyConfirmedUnits(pickerNodes, pickerValue, next)
    if (prompt !== null) {
      setPendingConfirm({ next, prompt })
      return
    }
    commitPicker(next)
  }

  /** 真正落库（确认后的那一步，也是没有整树单元的常规路径）。 */
  const commitPicker = (next: Selection): void => {
    runStore.patch({ export: { selection: next.sections, excludedUnits: next.excluded } })
    // 新勾选的分区立即取清单，否则它只显示为「不可细分的整体开关」
    // 勾了会话就必须连带把工作区清单读出来（联动的数据源在它身上，没读到 = 联动空转）
    void fetchInventory(couplingInventorySections(next.sections))
  }

  const setIncludeSecrets = (next: boolean): void => {
    // 导出密钥联动加密：勾选导出密钥时默认同时选中加密（密钥绝不明文存储）
    runStore.patch({ export: { includeSecrets: next, encrypt: next ? true : exp.encrypt } })
  }
  const setEncrypt = (next: boolean): void => {
    // 取消加密时若仍勾选着导出密钥 → 一并取消（密钥必须以加密形式备份，安全底线）
    runStore.patch({ export: { encrypt: next, includeSecrets: next ? includeSecrets : false } })
  }
  const setPassword = (value: string): void => {
    runStore.patch({ export: { password: value } })
  }
  const setPasswordConfirm = (value: string): void => {
    runStore.patch({ export: { passwordConfirm: value } })
  }
  const setFileName = (value: string): void => {
    runStore.patch({ export: { fileName: value } })
  }
  const setNote = (value: string): void => {
    runStore.patch({ export: { note: value } })
  }

  const passwordInvalid =
    encrypt && (password === '' || password !== passwordConfirm)

  /** 自定义文件名合法性（P0-④）：留空合法（自动命名）；非空必须合法文件名。
   *  提交时经 normalizeExportFileName 自动补全 .zip（host 端 isValidExportFileName 仍兜底）。 */
  const trimmedName = fileName.trim()
  const baseName = trimmedName.replace(/\.zip$/i, '')
  const fileNameInvalid = trimmedName !== '' && !/^[A-Za-z0-9][A-Za-z0-9._ -]{0,127}$/.test(baseName)

  /** 执行导出（Quick 或 Custom）；成功后自动下载到浏览器「下载」目录 */
  const runExport = async (): Promise<void> => {
    if (passwordInvalid || fileNameInvalid) return
    runStore.patch({
      export: { running: true, error: null, result: null, downloaded: false, progress: null, runId: null },
    })
    // m3：请求进行期间经 /runs 发现 runId 并轮询 /progress（500ms）显示真实进度
    runStore.watchRunning('export', 500)
    try {
      // 加密密码随本次导出请求体传给 Host 半（仅内存）
      api.exportPassword = encrypt ? password : null
      // includeSecrets 只表示「导出密钥」；安全上密钥必须以加密形式备份，
      // UI 联动保证 includeSecrets ⇒ encrypt，这里再兜底一次
      // 只导出「至少勾选了一个单元」的分区（分区勾选但单元全取消 = 不导出），
      // 并对**部分勾选**的分区下发条目白名单。
      const run = await flow.run(exportRequest.only, {
        includeSecrets: includeSecrets && encrypt,
        // P0-④：自定义文件名（trim 后为空 = 自动命名；自动补全 .zip 后缀）+ 备注
        fileName: normalizeExportFileName(fileName),
        note: note.trim(),
        ...(exportRequest.includeItems !== undefined ? { includeItems: exportRequest.includeItems } : {}),
      })
      // ExportResponse 携带 runId（/progress 查询与刷新恢复用）；控制器类型不含，运行时对象有
      const runId = (run as { runId?: unknown }).runId
      runStore.patch({
        export: {
          result: run,
          runId: typeof runId === 'string' ? runId : null,
          progress: { stage: 'done', step: 1, total: 1 },
        },
      })
      {/* 导出完成即自动下载到浏览器「下载」目录 */}
      await download(run.zipPath)
      // 下载是静默的（不弹系统框），用户点完很可能已切走 → 用 Toast 送达回执
      toast.ok(t('export.saved', { name: run.report.file.name }))
    } catch (err) {
      runStore.patch({ export: { error: err instanceof Error ? err.message : String(err) } })
    } finally {
      runStore.stopRunWatch('export')
      runStore.patch({ export: { running: false } })
    }
  }

  /** 把导出的 ZIP 下载到浏览器（默认静默下载；防重入锁共享）。 */
  const download = async (zipPath: string): Promise<void> => {
    if (zipPath === '' || downloadingRef.current) return
    downloadingRef.current = true
    setDownloading(true)
    try {
      runStore.patch({ export: { error: null } })
      await api.download(zipPath)
      runStore.patch({ export: { downloaded: true } })
    } catch (err) {
      // 下载失败：同时用 Toast 送达（自动下载是静默的，用户可能已切走）
      const message = redactErrorText(err)
      runStore.patch({ export: { error: message } })
      toast.error(message)
    } finally {
      downloadingRef.current = false
      setDownloading(false)
    }
  }

  return (
    <div className={css.viewBody}>
      {/* 1. 工具栏：选择内容 + 执行（原来还有「快速/自定义导出」二选一，已移除：
          勾选状态就是唯一事实，不再有第二套流程） */}
      <div className={css.actionRow}>
        {/* 用户要求：两个按钮**左对齐**（原先用 .statusSpacer 推到了右侧），
            且**「开始导出」在前、「选择要导出的内容」在后**（主操作在左，选择内容在它右边）。 */}
        <Button
          variant="primary"
          loading={running}
          disabled={passwordInvalid || fileNameInvalid || nothingSelected}
          onClick={() => { void runExport() }}
        >
          {t('export.run')}
        </Button>
        {/* 不再 size="sm"（2026-11-01）：同一工具栏里 28px 与 24px 混排，右边缘参差、
            基线也对不齐（app-screens §8「同排控件同高」）。次要性由 ghost 承担，不由高度承担。 */}
        <Button loading={invLoading} disabled={running} title={t('picker.title')} onClick={openPicker}>
          {invLoading ? null : <PreviewIcon size={13} />} {t('picker.title')}
        </Button>
      </div>
      {/* 公告位 = **恒定高度**槽位（.noticeSlot）：出现/消失时不能改变内容流高度，
          否则垂直居中的选择器弹窗会跳（用户实测反馈）。 */}
      <div className={css.noticeSlot}>{notice}</div>
      {/* P1-1b：勾选迁移预览。放在执行之前 —— 用户要在这里决定「继续导出」还是先处理无法映射的勾选。
          uiT 缺省或没有迁移事实时组件自己返回 null（不占位、不改版式）。 */}
      {uiT !== undefined && (identityMigration ?? previewMigration) !== undefined && (
        <IdentityMigrationHint preview={identityMigration ?? previewMigration} t={uiT} />
      )}

      {/* 3. 安全选项：两个 Checkbox 各自的 label 已说明「做什么」，
          不再加分组标题（同屏多一层「安全选项」并不改变任何决定）。 */}
      <div className={css.optionsRow}>
        <Checkbox
          checked={encrypt}
          onChange={setEncrypt}
          label={<span className={css.categoryName} title={t('export.encryptHint')}>{t('export.encrypt')}</span>}
        />
        <Checkbox
          checked={includeSecrets}
          onChange={setIncludeSecrets}
          label={<span className={css.categoryName} title={t('export.includeSecretsHint')}>{t('export.includeSecrets')}</span>}
        />
        <span className={css.statusSpacer} />
      </div>
      {encrypt && (
        <div className={css.secretFields}>
          <label className={css.field}>
            <span className={css.fieldLabel}>{t('export.password')}</span>
            <input type="password" className={css.input} value={password} onChange={(e: ChangeEvent<HTMLInputElement>) => { setPassword(e.target.value) }} autoComplete="new-password" />
            {password === '' && <span className={css.formError}>{t('export.passwordRequired')}</span>}
          </label>
          <label className={css.field}>
            <span className={css.fieldLabel}>{t('export.passwordConfirm')}</span>
            <input type="password" className={css.input} value={passwordConfirm} onChange={(e: ChangeEvent<HTMLInputElement>) => { setPasswordConfirm(e.target.value) }} autoComplete="new-password" />
            {password !== '' && password !== passwordConfirm && <span className={css.formError}>{t('export.passwordMismatch')}</span>}
          </label>
        </div>
      )}

      {/* 4. 命名行：文件名 + 备注（双列）。两个 field 自带可见 label，
          分组标题「文件名与备注（可选）」只是把字段名再念一遍，已删除。 */}
      <div className={css.secretFields}>
        <div className={css.field}>
          <span className={css.fieldLabel} title={t('export.fileNameHint')}>
            {t('export.fileName')}
            {/* 输入规则挂在字段标签的 title 上（悬停可见）：非法时下面的 css.formError
                仍常驻重申字符规则（校验错误属 KEEP ①），规则不会因此不可见。 */}
          </span>
          <input aria-label={t('export.fileName')}
            type="text"
            className={css.input}
            value={fileName}
            placeholder="dsh-config-2026-08-24"
            onChange={(e: ChangeEvent<HTMLInputElement>) => { setFileName(e.target.value) }}
            onBlur={() => {
              // 失焦自动补全 .zip 后缀（空值保持空 = 宿主自动命名）
              if (fileName.trim() !== '') setFileName(normalizeExportFileName(fileName))
            }}
          />
          {/* KEEP ①：校验错误仍常驻（export.fileNameInvalid 本身就重申了允许的字符集），
              渲染与改前逐字一致；规则说明挂在字段标签的 title 上。 */}
          {fileNameInvalid && <span className={css.formError}>{t('export.fileNameInvalid')}</span>}
        </div>
        <div className={css.field}>
          <span className={css.fieldLabel}>
            {t('export.note')}
          </span>
          <input aria-label={t('export.note')}
            type="text"
            className={css.input}
            value={note}
            placeholder={t('export.notePlaceholder')}
            onChange={(e: ChangeEvent<HTMLInputElement>) => { setNote(e.target.value) }}
          />
        </div>
      </div>

      {/* Phase 1：内容选择弹窗（分区 → 最小可拆单元；选择即生效，合计实时更新） */}
      <Modal
        open={pickerOpen}
        onClose={() => { setPickerOpen(false) }}
        title={t('picker.title')}
        size="lg"
      >
        <Modal.Header
          title={t('picker.title')}
          closeLabel={t('common.close')}
          onClose={() => { setPickerOpen(false) }}
        />
        <Modal.Body scroll>
          {/* 固定高度容器（.pickerModalBody）：**弹窗几何不随任何内部内容变化**。
              上一版只把公告位做成恒高，仍然抖 —— 因为只要对话框高度由内容决定，
              任何一个内部元素（读取失败提示 / 合计文案换行 / 列表条目增减）
              变高变矮，垂直居中的对话框就会整体位移。逐个元素做恒高是打地鼠，
              这里改为把外层高度钉死，让「会变的内容」只吃内部弹性空间。 */}
          <div className={css.pickerModalBody}>
            <ContentPicker
              nodes={pickerNodes}
              value={pickerValue}
              onChange={applyPicker}
              t={t}
              sectionLabel={sectionLabeler(t)}
              loading={invLoading && Object.keys(inv).length === 0}
              busy={invLoading}
              pendingSections={invPending}
              failedSections={invFailed}
              /* 整棵顶层目录（`needsConfirm`）在行内先亮明事实：勾选前就要看得见「这不是一个文件」，
                 否则用户只能靠点下去后的弹窗才知道自己授权了多大一片（RT16-6）。 */
              unitBadge={(section, unitId) => {
                const unit = pickerNodes.find((n) => n.section === section)?.units.find((u) => u.id === unitId)
                const fact = unit === undefined ? null : confirmBadgeOf(unit)
                if (fact === null) return null
                return (
                  <Chip>
                    {t('export.needsConfirm.badge', {
                      files: String(fact.fileCount),
                      size: formatBytes(fact.sizeBytes),
                    })}
                  </Chip>
                )
              }}
              /* 未勾选的分区同样可展开：展开时按需读它的清单（惰性 —— 不预读 sessions 这类大分区）。
                 会话分区还要顺带把工作区清单读出来（勾选联动的数据源在它身上，见 couplingInventorySections）。 */
              onRequestUnits={(id) => { void fetchInventory(couplingInventorySections([id])) }}
              hideFooter
            />
            {/* 与页面共用同一个恒定高度公告位（原因见页面处注释） */}
            <div className={css.noticeSlot}>{notice}</div>
          </div>
        </Modal.Body>
        {/* UI-23：底部动作用 Modal.Footer（带分隔线的固定底栏）—— 原先是正文流里的按钮，
            会随内容滚动、条目多时被裁到折线以下。顶部关闭 X 并存是既有约定。 */}
        <Modal.Footer>
          <span className={css.hint}>
            {t(unreadCount > 0 ? 'export.compositionPartial' : 'picker.summary', {
              sections: String(summary.sections),
              units: String(summary.units),
              size: formatBytes(summary.sizeBytes),
            })}
          </span>
          <span className={css.statusSpacer} />
          <Button variant="primary" onClick={() => { setPickerOpen(false) }}>{t('common.done')}</Button>
        </Modal.Footer>
      </Modal>

      {/* 整棵顶层目录的授权确认（RT16-6：>200 文件 / >50 MiB 的单元不允许「一次点击悄悄放行」）。
          danger：这一步会把整棵目录的内容全部写进备份包；取消则只退回本次要授权的单元。 */}
      <ConfirmDialog
        open={pendingConfirm !== null}
        danger
        title={t('export.needsConfirm.title')}
        message={pendingConfirm === null
          ? ''
          : t('export.needsConfirm.message', {
            files: String(pendingConfirm.prompt.fileCount),
            size: formatBytes(pendingConfirm.prompt.sizeBytes),
            count: String(pendingConfirm.prompt.units.length),
            list: pendingConfirm.prompt.units
              .map((u) => t('export.needsConfirm.unitLine', {
                label: redact(u.label),
                files: String(u.fileCount),
                size: formatBytes(u.sizeBytes),
              }))
              .join('\n'),
          })}
        confirmLabel={t('export.needsConfirm.confirm')}
        cancelLabel={t('common.cancel')}
        closeLabel={t('common.close')}
        onCancel={() => {
          if (pendingConfirm === null) return
          // 取消 = 不授权这棵树，但保留用户同一次操作里别的勾选变化
          commitPicker(revertConfirmedSelection(pendingConfirm.next, pendingConfirm.prompt))
          setPendingConfirm(null)
        }}
        onConfirm={() => {
          if (pendingConfirm === null) return
          commitPicker(pendingConfirm.next)
          setPendingConfirm(null)
        }}
      />

      {running && <ProgressBar event={progress} active t={api.t} />}

      {error !== null && (
        <ErrorBanner error={error} onRetry={() => { void runExport() }} retrying={running} t={api.t} />
      )}

      {result !== null && !running && (
        <>
          <ReportView
            kind="export"
            exportReport={result.report}
            onDownload={() => { void download(result.zipPath) }}
            downloadBusy={downloading}
            t={api.t}
            // 分区清单显示名走 section-labels 单一映射（中文），不再显示 pluginFiles 这类适配器 id
            sectionLabel={sectionLabeler(t)}
          />
        </>
      )}

      {/* 最后一个数据块（UI-04 / DESIGN.md「Canvas 纪律」）：本次将导出的分区构成 + 合计。
          卡片以 .fillViewport 撑满剩余视口、清单在其内滚动，消除内容之下的整屏纯背景色空洞；
          数字与选择器 footer 同源（同一个 pickerSummary）。 */}
      {/* 该块**恒常渲染**（F-03/C 轮：nothingSelected 时不能整块消失，否则底部空洞回归 ——
          「无内容可导出」本身就是一条需要用户看到的状态，而不是留白）。 */}
      <Card className={css.fillViewport}>
        <div className={css.groupHeader}>
          <span className={css.groupLabel}>{t('export.compositionTitle')}</span>
          <span className={css.statusSpacer} />
          {compositionRows.length > 0 && (
            /* 有未读取分区时合计只报**下限**并显式标注（F-03）：宁可说「不少于」，也不虚报一个偏小的数 */
            unreadCount > 0
              ? (
                <span className={css.hint}>
                  {t('export.compositionPartial', {
                    sections: String(summary.sections),
                    units: String(summary.units),
                    size: formatBytes(summary.sizeBytes),
                  })}
                </span>
              )
              : (
                <span className={css.hint}>
                  {t('picker.summary', {
                    sections: String(summary.sections),
                    units: String(summary.units),
                    size: formatBytes(summary.sizeBytes),
                  })}
                </span>
              )
          )}
        </div>
        <div className={css.compositionViewport}>
          {compositionRows.length === 0
            ? <div className={css.hint}>{t('export.compositionEmpty')}</div>
            : (
              <SectionComposition
                sections={compositionRows}
                t={t}
                sectionLabel={sectionLabeler(t)}
              />
            )}
        </div>
      </Card>
    </div>
  )
}
