/**
 * import-file-reselection：导入文件选择的纯逻辑单测（node --test，无 DOM）。
 *
 * 覆盖验收：
 *  - import-reselect-works：选文件 A → 取消选择 → 换选文件 B → 最终提交的是 B；
 *  - 选择/换选时清空 input value → 同一文件再次选择也会触发 onChange；
 *  - 未选文件（关闭对话框）保持原选择；取消选择回 idle。
 *
 * 与 src/client/sync/sync-view.test.ts 同模式：被测对象是 import-file-select.ts
 * 的无副作用纯函数；「选 A → 取消 → 换选 B → 提交 B」的接线用 RunStore +
 * ImportWizard + mock api 模拟组件驱动的真实流程（纯逻辑可测，无需浏览器）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { RunStore } from '../run-store.ts'
import type { ConfigManagerApi, UploadResponse } from '../api.ts'
import type { RunState } from '../../core/run-registry.ts'
import type { ImportWizard } from '../../ui/import-wizard.ts'
import { makeAnalysis, makeImportResult, makePlan } from '../../ui/test-helpers.ts'
import {
  applyPickedFile,
  browseLabelKey,
  cancelSelection,
  clampUploadPercent,
  consumePickedFile,
  fileSelectModel,
  isAbortError,
  pickDroppedFile,
  shouldRenderSelect,
  uploadTaskView,
  type FileSelectModel,
} from './import-file-select.ts'

/* ------------------------------------------------------------- fixtures */

function makeApi(overrides: Partial<ConfigManagerApi> = {}): ConfigManagerApi {
  const base = {
    exportPassword: null,
    status: async () => { throw new Error('not implemented') },
    export: async () => { throw new Error('not implemented') },
    download: async () => { throw new Error('not implemented') },
    upload: async () => { throw new Error('not implemented') },
    analyzeImport: async () => { throw new Error('not implemented') },
    createImportPlan: async () => { throw new Error('not implemented') },
    executeImportPlan: async () => { throw new Error('not implemented') },
    progress: async () => { throw new Error('not implemented') },
    runs: async () => [] as RunState[],
  }
  return { ...base, ...overrides } as ConfigManagerApi
}

/**
 * 模拟 ImportWizardView 中 onPickFile 对一次文件选择的驱动流程
 * （含 onChange 入口的 consumePickedFile 与选中状态的 applyPickedFile）：
 * 清空 input → 上传 → selectZip → 镜像回 store → 复位 uploading。
 * 返回更新后的选择模型（busy 已回落 false）。
 */
async function pickFile(
  store: RunStore,
  wizard: ImportWizard,
  api: ConfigManagerApi,
  model: FileSelectModel,
  file: File,
  input: { value: string } | null,
): Promise<FileSelectModel> {
  const picked = consumePickedFile(file, input)
  if (picked === undefined) return model
  const next = applyPickedFile(model, picked)
  store.patch({ import: { selectedFileName: next.selectedName, uploading: next.busy, error: null } })
  try {
    const uploaded: UploadResponse = await api.upload(picked)
    await wizard.selectZip(uploaded.zipPath)
    store.syncWizard()
  } catch (err) {
    store.patch({ import: { error: err instanceof Error ? err.message : String(err) } })
    store.syncWizard()
  } finally {
    store.patch({ import: { uploading: false } })
  }
  return { selectedName: next.selectedName, busy: false }
}

const zip = (name: string): File => new File(['x'], name, { type: 'application/zip' })

/* ------------------------------------------- 核心修复：input value 恒清空 */

test('import-file-select: 选择文件后恒清空 input value（同一文件再次选择也会触发 onChange）', () => {
  const input = { value: 'C:\\fakepath\\a.zip' }
  const file = zip('a.zip')
  const picked = consumePickedFile(file, input)
  assert.equal(picked, file, '返回选中的文件')
  assert.equal(input.value, '', '选择后 input value 清空')
  // 同文件再次选择（模拟第二次 onChange）：不依赖 value，仍返回文件
  const again = consumePickedFile(file, input)
  assert.equal(again, file, '同一文件可再次触发选择')
})

test('import-file-select: 用户关闭文件对话框（无文件）→ 不返回文件，value 仍清空', () => {
  const input = { value: 'C:\\fakepath\\a.zip' }
  assert.equal(consumePickedFile(undefined, input), undefined)
  assert.equal(input.value, '', '对话框取消后 value 也清空')
})

/* ------------------------------------------------- 选择/换选/取消状态机 */

test('import-file-select: fileSelectModel 由 store 的 selectedFileName/uploading 推导', () => {
  assert.deepEqual(fileSelectModel(null, false), { selectedName: null, busy: false })
  assert.deepEqual(fileSelectModel('a.zip', true), { selectedName: 'a.zip', busy: true })
})

test('import-file-select: 换选文件 B 替换 A（提交的永远是最新选中的文件）', () => {
  let model: FileSelectModel = applyPickedFile(fileSelectModel(null, false), zip('a.zip'))
  assert.equal(model.selectedName, 'a.zip')
  assert.equal(model.busy, true, '选中后进入 busy（上传/分析）')
  model = applyPickedFile(model, zip('b.zip'))
  assert.equal(model.selectedName, 'b.zip', 'B 替换 A')
  // 未选文件（对话框取消）保持原选择
  model = applyPickedFile(model, undefined)
  assert.equal(model.selectedName, 'b.zip', '无文件时不改变选择')
})

test('import-file-select: 取消选择回 idle（可重新选择）', () => {
  assert.deepEqual(cancelSelection({ selectedName: 'a.zip', busy: true }), { selectedName: null, busy: false })
})

test('import-file-select: 浏览按钮文案随选择状态切换（重新选择 / 选择 ZIP 文件）', () => {
  assert.equal(browseLabelKey(false), 'import.select.browse')
  assert.equal(browseLabelKey(true), 'import.select.reselect')
})

/* ----------------- 回归：整体加密容器必须先渲染解锁页，而不是停在选择页 */

test('import-file-select: 普通阶段渲染 select 页（shouldRenderSelect=true）', () => {
  // step=='select' 且未进入解密容器阶段 → 正常渲染文件选择页
  assert.equal(shouldRenderSelect('select', 'preview'), true)
})

test('import-decrypt-archive-render: 上传加密容器后必须渲染解锁页而非 select 页', async () => {
  // 复现 bug：上传 DCA1 整体加密容器 → 设置 phase='decrypt-archive'，但 step 仍为 'select'
  // （未 selectZip）。此前组件的 `if (step === 'select')` 先命中，用户停在文件选择页
  // 看不到密码输入界面 → shouldRenderSelect 必须为 false，让位给解锁页。
  const api = makeApi({
    upload: async (file: File): Promise<UploadResponse> =>
      ({ zipPath: `/tmp/${file.name}`, name: file.name, sizeBytes: file.size, containerType: 'encrypted' }),
  })
  const store = new RunStore({ storage: null })
  const uploads: UploadResponse = await api.upload(zip('encrypted.zip'))
  assert.equal(uploads.containerType, 'encrypted')

  // 上传加密容器后的 store 状态：containerEncrypted=true、phase='decrypt-archive'、step 仍 'select'
  store.patch({
    import: {
      containerEncrypted: true,
      archiveUnlocked: false,
      zipPath: uploads.zipPath,
      phase: 'decrypt-archive',
      selectedFileName: 'encrypted.zip',
    },
  })
  const imp = store.getSnapshot().import
  assert.equal(imp.step, 'select', '加密容器上传后 step 仍为 select（未 selectZip）')
  assert.equal(imp.phase, 'decrypt-archive')
  // 渲染判定核心：此时必须让位给解锁页，选择页不得渲染
  assert.equal(shouldRenderSelect(imp.step, imp.phase), false, '加密容器阶段不渲染文件选择页')
  // 对照：普通 ZIP 阶段则照常渲染选择页
  assert.equal(shouldRenderSelect('select', 'preview'), true)
})

test('import-decrypt-archive-render: 解锁后 step 前进到 analyzing/compatibility 时不得再渲染选择页（shouldRenderSelect 回归）', () => {
  // 复现 bug：shouldRenderSelect 原实现 `!(step==='select' && phase==='decrypt-archive')`
  // 对任何非 'select' 的 step 恒返回 true —— 解锁成功后 step 已变为 analyzing/compatibility，
  // 组件却被劫持回文件选择页，「点击解锁并继续」看起来毫无反应。
  // 修正后（step==='select' && phase!=='decrypt-archive'）必须返回 false。
  assert.equal(shouldRenderSelect('analyzing', 'decrypt-archive'), false, '解锁分析中不渲染选择页')
  assert.equal(shouldRenderSelect('compatibility', 'decrypt-archive'), false, '解锁后兼容页不渲染选择页')
  assert.equal(shouldRenderSelect('preview', 'decrypt-archive'), false, '解锁后预览不渲染选择页')
  // 未经解锁的普通流程：非 select 阶段同样不得渲染选择页
  assert.equal(shouldRenderSelect('analyzing', 'preview'), false, '普通分析中不渲染选择页')
  assert.equal(shouldRenderSelect('compatibility', 'preview'), false, '普通兼容页不渲染选择页')
})

/* --------------------------- 接线验收：选 A → 取消 → 换选 B → 提交的是 B */

test('import-reselect-works: 选 A → 取消选择 → 换选 B → 提交的是 B', async () => {
  const executedZip: string[] = []
  const api = makeApi({
    upload: async (file: File): Promise<UploadResponse> =>
      ({ zipPath: `/tmp/${file.name}`, name: file.name, sizeBytes: file.size, containerType: 'zip' }),
    analyzeImport: async (zipPath: string) => {
      assert.equal(zipPath, '/tmp/b.zip', '换选后只分析最新文件 B')
      return makeAnalysis()
    },
    createImportPlan: async (zipPath: string) => {
      assert.equal(zipPath, '/tmp/b.zip', '预览/执行计划基于最新文件 B')
      return makePlan()
    },
    executeImportPlan: async (zipPath: string) => {
      executedZip.push(zipPath)
      return { ...makeImportResult(), runId: 'run-1' }
    },
  })
  const store = new RunStore({ storage: null })
  const wizard = store.importWizard(api)
  const input = { value: '' }

  // 选 A
  let model: FileSelectModel = fileSelectModel(null, false)
  input.value = 'C:\\fakepath\\a.zip'
  model = await pickFile(store, wizard, api, model, zip('a.zip'), input)
  assert.equal(input.value, '', '选择 A 后 input 清空')
  assert.equal(store.getSnapshot().import.selectedFileName, 'a.zip')
  assert.equal(wizard.snapshot().zipPath, '/tmp/a.zip')

  // 取消选择 → 回 idle
  model = cancelSelection(model)
  store.patch({ import: { selectedFileName: model.selectedName, uploading: model.busy, error: null } })
  assert.equal(store.getSnapshot().import.selectedFileName, null, '取消后无已选文件')

  // 换选 B（同一 input 再次选择）
  model = await pickFile(store, wizard, api, model, zip('b.zip'), input)
  assert.equal(store.getSnapshot().import.selectedFileName, 'b.zip')
  assert.equal(wizard.snapshot().zipPath, '/tmp/b.zip', '控制器持有最新文件 B')

  // 提交 → 执行的是 B
  await wizard.confirmCompatibility()
  await wizard.execute({ confirm: true })
  assert.deepEqual(executedZip, ['/tmp/b.zip'], '提交的是 B 而非 A')
})

test('import-reselect-works: 取消后重新选择同一文件也生效（input value 已清空）', async () => {
  const uploaded: string[] = []
  const executedZip: string[] = []
  const api = makeApi({
    upload: async (file: File): Promise<UploadResponse> => {
      uploaded.push(file.name)
      return { zipPath: `/tmp/${file.name}`, name: file.name, sizeBytes: file.size, containerType: 'zip' }
    },
    analyzeImport: async () => makeAnalysis(),
    createImportPlan: async (zipPath: string) => {
      assert.equal(zipPath, '/tmp/a.zip')
      return makePlan()
    },
    executeImportPlan: async (zipPath: string) => {
      executedZip.push(zipPath)
      return { ...makeImportResult(), runId: 'run-1' }
    },
  })
  const store = new RunStore({ storage: null })
  const wizard = store.importWizard(api)
  const input = { value: '' }

  let model: FileSelectModel = fileSelectModel(null, false)
  input.value = 'C:\\fakepath\\a.zip'
  model = await pickFile(store, wizard, api, model, zip('a.zip'), input)
  model = cancelSelection(model)
  store.patch({ import: { selectedFileName: null, uploading: false, error: null } })

  // 同一文件 a.zip 再次选择 → onChange 仍触发（value 已清空）→ 上传再次发生
  model = await pickFile(store, wizard, api, model, zip('a.zip'), input)
  assert.deepEqual(uploaded, ['a.zip', 'a.zip'], '同一文件可被再次选择并上传')
  assert.equal(store.getSnapshot().import.selectedFileName, 'a.zip')

  await wizard.confirmCompatibility()
  await wizard.execute({ confirm: true })
  assert.deepEqual(executedZip, ['/tmp/a.zip'], '再次提交的是 a.zip')
})

/* ---------------- issue #55：宿主路径的一键导入必须先解锁加密容器 ---------------- */

/**
 * 备份文件列表里的「导入」把宿主 exports 路径直接交给向导 —— 这条路径没有上传那一步的
 * 形态探测，此前会把 DCA1 加密容器当 ZIP 分析，用户看到「不是合法的 ZIP 文件
 * （缺少中央目录结束记录）」。下面钉住两侧：`containerType` 的传递（瞬态请求字段）
 * 与「加密 → 进解锁阶段、明文 → 行为不变」的状态语义。
 */
test('issue#55：产物库的一键导入请求携带容器形态，且仍是消费即清空的一次性瞬态', () => {
  const store = new RunStore({ storage: null })
  store.patch({
    library: {
      pendingZip: {
        zipPath: '/home/.dsh/dsh-config-manager/exports/dsh-config-enc.zip',
        name: 'dsh-config-enc.zip',
        containerType: 'encrypted',
      },
    },
  })
  const req = store.getSnapshot().library.pendingZip
  assert.equal(req?.containerType, 'encrypted', '容器形态随瞬态请求一起交给向导（决定是否先进解锁阶段）')
  // 旧宿主（列表不回 containerType）→ undefined，必须等同于「明文路径」而不是被当成加密
  store.patch({ library: { pendingZip: { zipPath: '/exports/plain.zip', name: 'plain.zip' } } })
  assert.equal(store.getSnapshot().library.pendingZip?.containerType, undefined, '缺字段 = 明文路径（旧宿主）')
})

test('issue#55：加密备份的一键导入状态必须是「停在解密阶段、未解锁前不分析」', () => {
  const store = new RunStore({ storage: null })
  const wizard = store.importWizard(makeApi())
  const encryptedPath = '/home/.dsh/dsh-config-manager/exports/dsh-config-enc.zip'

  // 与控制器中的加密分支逐字同源（controller 属 React hook 层，纯逻辑在此可测）
  wizard.setArchiveEncrypted(true, encryptedPath)
  store.patch({
    import: { containerEncrypted: true, archiveUnlocked: false, zipPath: encryptedPath, phase: 'decrypt-archive' },
  })
  store.syncWizard()

  const imp = store.getSnapshot().import
  assert.equal(imp.containerEncrypted, true, '加密容器必须标记为整体加密')
  assert.equal(imp.archiveUnlocked, false, '未解锁不得分析')
  assert.equal(imp.phase, 'decrypt-archive', '流程停在解锁阶段（渲染解锁页而不是选择页）')
  assert.equal(shouldRenderSelect(imp.step, imp.phase), false, '加密阶段让位给解锁页')
})

test('issue#55：明文备份不得被拖进解密阶段（缺字段一律按明文处理）', () => {
  const store = new RunStore({ storage: null })
  store.patch({ import: { containerEncrypted: false, archiveUnlocked: false, zipPath: '/exports/plain.zip' } })
  const imp = store.getSnapshot().import
  assert.equal(imp.containerEncrypted, false)
  assert.notEqual(imp.phase, 'decrypt-archive', '明文备份不进解锁阶段')
})

/* ---------------- 拖放选择 + 上传任务行视图模型（scaleX 进度条） ---------------- */

test('import-file-select: clampUploadPercent 边界与异常值归一到 0..100 整数', () => {
  assert.equal(clampUploadPercent(-10), 0)
  assert.equal(clampUploadPercent(0), 0)
  assert.equal(clampUploadPercent(42.6), 43)
  assert.equal(clampUploadPercent(100), 100)
  assert.equal(clampUploadPercent(150), 100)
  assert.equal(clampUploadPercent(Number.NaN), 0)
  assert.equal(clampUploadPercent(Number.POSITIVE_INFINITY), 0)
})

test('import-file-select: uploadTaskView 四态推导与 scaleX 同源', () => {
  assert.deepEqual(
    uploadTaskView({ selectedName: null, uploading: false, percent: 50, done: false, hasError: false }),
    { status: 'idle', fileName: null, percent: 0, scaleX: 0 },
  )
  assert.deepEqual(
    uploadTaskView({ selectedName: 'backup.zip', uploading: true, percent: 65, done: false, hasError: false }),
    { status: 'uploading', fileName: 'backup.zip', percent: 65, scaleX: 0.65 },
  )
  assert.deepEqual(
    uploadTaskView({ selectedName: 'backup.zip', uploading: true, percent: 80, done: true, hasError: false }),
    { status: 'done', fileName: 'backup.zip', percent: 100, scaleX: 1 },
  )
  assert.deepEqual(
    uploadTaskView({ selectedName: 'backup.zip', uploading: false, percent: 40, done: false, hasError: true }),
    { status: 'error', fileName: 'backup.zip', percent: 40, scaleX: 0.4 },
  )
})

test('import-file-select: pickDroppedFile 优先取 .zip 文件，无匹配回落首项', () => {
  assert.equal(pickDroppedFile(null), undefined)
  assert.equal(pickDroppedFile([]), undefined)
  const txt = new File(['hi'], 'notes.txt', { type: 'text/plain' })
  const archive = new File(['pk'], 'dsh-config-2026.ZIP', { type: 'application/octet-stream' })
  assert.equal(pickDroppedFile([txt, archive]), archive, '多文件拖入时优先选中 .zip（大小写不敏感）')
  const mimeZip = new File(['pk'], 'bundle.bin', { type: 'application/zip' })
  assert.equal(pickDroppedFile([txt, mimeZip]), mimeZip, '按 MIME 类型识别 ZIP')
  assert.equal(pickDroppedFile([txt]), txt, '无 .zip 时回落首项以便宿主给出明确错误')
})

test('import-file-select: isAbortError 仅匹配 name === AbortError', () => {
  const abortErr = new Error('aborted')
  abortErr.name = 'AbortError'
  assert.equal(isAbortError(abortErr), true)
  assert.equal(isAbortError(new Error('network')), false)
  assert.equal(isAbortError('AbortError'), false)
})
