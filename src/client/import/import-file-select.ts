/**
 * 导入文件选择（select 步骤）的纯渲染/流转模型（import-file-reselection）。
 *
 * 修复的 bug：导入向导选择文件后无法取消/换选 —— 没有入口，且文件 input 的
 * value 未清空（同一文件再次选择不触发 onChange）。
 *
 * 与 src/client/sync/sync-view.ts 同模式：无副作用纯函数，node --test 直接测，
 * React 组件只做装配与 DOM 副作用（input value 的读写经 consumePickedFile
 * 收敛，传入真实 e.target 即可）。换选不变式：每次 onChange 都以最新选中的
 * 文件为准 —— 提交的永远是最新选中的文件。
 */
import type { ConfigManagerKey } from '../locales.ts'

/** select 步骤的展示/流转模型。 */
export interface FileSelectModel {
  /** 已选备份文件名（null = 尚未选择） */
  selectedName: string | null
  /** 上传/分析进行中（浏览按钮禁用；仍可取消） */
  busy: boolean
}

/** 由 store 状态推导 select 步骤的展示模型（selectedFileName + uploading）。 */
export function fileSelectModel(selectedName: string | null, busy: boolean): FileSelectModel {
  return { selectedName, busy }
}

/**
 * 处理文件选择（input onChange 入口）：
 * - **恒清空 input 的 value** —— 同一文件再次选择也会触发 onChange（同文件换选）；
 * - 返回选中的文件；用户关闭文件对话框（无文件）返回 undefined。
 * input 以最小接口 `{ value: string }` 传入，纯逻辑可测；React 侧传真实 e.target。
 */
export function consumePickedFile(file: File | undefined, input: { value: string } | null): File | undefined {
  if (input !== null) input.value = ''
  return file
}

/**
 * 选中/换选后的状态：以新文件替换旧选择（提交的永远是最新选中的文件）；
 * 未选文件（对话框取消）保持原状态不变。
 */
export function applyPickedFile(current: FileSelectModel, file: File | undefined): FileSelectModel {
  if (file === undefined) return current
  return { selectedName: file.name, busy: true }
}

/** 取消选择：清空选择与忙碌态（回 idle；UI 同时清空 input value 保证同文件可重选）。 */
export function cancelSelection(current: FileSelectModel): FileSelectModel {
  return { selectedName: null, busy: false }
}

/** 浏览按钮文案键：已选文件 → 重新选择；否则 → 选择 ZIP 文件。 */
export function browseLabelKey(hasSelection: boolean): ConfigManagerKey {
  return hasSelection ? 'import.select.reselect' : 'import.select.browse'
}

/** 上传任务行状态：idle 未选文件 / uploading 上传中 / done 已完成 / error 失败。 */
export type UploadTaskStatus = 'idle' | 'uploading' | 'done' | 'error'

/** 上传卡下方固定任务行的纯视图模型（百分比与 scaleX 同源）。 */
export interface UploadTaskView {
  status: UploadTaskStatus
  fileName: string | null
  /** 0..100 整数百分比 */
  percent: number
  /** 0..1 归一化比例，直接驱动 CSS transform: scaleX(...) */
  scaleX: number
}

/** 将原始进度归一到 0..100 整数（NaN / 非有限值安全回落 0）。 */
export function clampUploadPercent(raw: number): number {
  if (!Number.isFinite(raw)) return 0
  return Math.min(100, Math.max(0, Math.round(raw)))
}

/** 推导上传任务行视图模型（idle / uploading / done / error 四态互斥）。 */
export function uploadTaskView(input: {
  selectedName: string | null
  uploading: boolean
  percent: number
  done: boolean
  hasError: boolean
}): UploadTaskView {
  const { selectedName, uploading, percent, done, hasError } = input
  if (selectedName === null) {
    return { status: 'idle', fileName: null, percent: 0, scaleX: 0 }
  }
  const clamped = clampUploadPercent(percent)
  if (hasError) {
    return { status: 'error', fileName: selectedName, percent: clamped, scaleX: clamped / 100 }
  }
  if (done) {
    return { status: 'done', fileName: selectedName, percent: 100, scaleX: 1 }
  }
  if (uploading) {
    return { status: 'uploading', fileName: selectedName, percent: clamped, scaleX: clamped / 100 }
  }
  return { status: 'done', fileName: selectedName, percent: clamped > 0 ? clamped : 100, scaleX: clamped > 0 ? clamped / 100 : 1 }
}

/**
 * 从拖放的 FileList 中选取备份文件：
 * 优先取首个 `.zip` / `application/zip` 文件；若无匹配则回落首项，由宿主校验给出明确错误。
 */
export function pickDroppedFile(files: ArrayLike<File> | null | undefined): File | undefined {
  if (files === null || files === undefined || files.length === 0) return undefined
  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    if (file === undefined) continue
    if (file.name.toLowerCase().endsWith('.zip') || file.type === 'application/zip' || file.type === 'application/x-zip-compressed') {
      return file
    }
  }
  return files[0]
}

/** 判断异常是否为主动取消（AbortError）。 */
export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

/**
 * select 步骤是否应渲染文件选择页。
 *
 * decrypt-archive（解锁整体加密容器）阶段发生时，step 仍可能是 'select'
 * （上传后尚未 selectZip），此时渲染必须让位给解锁页而非文件选择页——
 * 否则用户停在「已选择文件 + 取消/重新选择」页面，看不到密码输入界面，
 * 无法继续导入加密快照（import-decrypt-archive-render 回归）。
 *
 * 入参用 string 而非 ui 类型，避免本纯函数模块引入跨层类型依赖（可 node --test 直测）。
 */
export function shouldRenderSelect(step: string, phase: string): boolean {
  return step === 'select' && phase !== 'decrypt-archive'
}
