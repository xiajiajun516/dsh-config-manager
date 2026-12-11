/**
 * 差异确认弹窗源码守卫（2026-11-30 需求：手动同步可取消整体回滚 + 导入失败点明配置项
 * + 与导入页同款向导 + 逐项确认按分区聚合）。
 *
 * 四个用户可见事实在运行期很难被单测覆盖（React 组件 + 弹窗生命周期），但它们的**接线**必须存在：
 *  1. 确认屏把 `rollbackOnError` 透传给 `api.applyItems`（否则服务端仍恒整体回滚）；
 *  2. 结果卡渲染 `result.failed` 明细（此前只显示一句「导入失败」，用户看不出哪个配置项失败）；
 *  3. 弹窗顶部有步骤条（与导入页同一原语与外壳类）；
 *  4. 逐项确认按分区聚合、可折叠、可整组批量（与导入决策页 `ConflictList` 同一套口径），
 *     并且**不再**有「迁移前检查」那一屏（2026-11-30 第二轮移除）。
 *
 * EOL 在读取入口折 LF（AGENTS.md：源码字面量守卫必须在读取入口折 LF；Windows 检出是 CRLF）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./SyncConfirmView.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('SCV-1 确认屏把 rollbackOnError 透传给 apply-items（服务端据此决定是否整体回滚）', () => {
  assert.ok(
    source.includes("api.applyItems({ syncSessionId, adoptions, sessionFormatDisposition: 'guide', rollbackOnError })"),
    'applyItems 调用必须带上 rollbackOnError（缺它则服务端永远整体回滚）',
  );
});

test('SCV-2 回滚开关绑定 props，缺省由 runStore 承载（组件不自己造状态）', () => {
  assert.ok(source.includes('checked={rollbackOnError}'), 'Checkbox 受控于 props.rollbackOnError');
  assert.ok(source.includes('onChange={onRollbackChange}'), '变更上抛到 runStore（跨刷新保留用户选择）');
  assert.ok(source.includes("label={t('syncflow.rollbackOnError')}"), '开关文案走字典');
});

test('SCV-3 结果卡渲染失败项明细（含引擎给的 message）', () => {
  assert.ok(source.includes('const failed = result.failed ?? []'), '读取 failed');
  assert.ok(source.includes("t('syncflow.importFailedItems')"), '失败项列表标题走字典');
  assert.ok(source.includes('failed.map((f) => {'), '逐条列出失败项');
});

test('SCV-4 部分落地（partial）不用「已整体回滚」的措辞', () => {
  assert.ok(source.includes('const keptLanded = result.partial === true'), 'partial 标记被读取');
  assert.ok(source.includes("t('syncflow.importKeptLanded'"), '关掉回滚后的失败单独一句：留住几个分区 / 几项未落地');
});

test('SCV-5 顶部步骤条（与导入向导同一原语与外壳类）', () => {
  assert.ok(source.includes('css.wizardStepperRow'), '复用导入向导的步骤条外壳类');
  assert.ok(source.includes('<Stepper'), '复用 common/ui 的 Stepper 原语');
  assert.ok(source.includes('syncConfirmStepperModel({ stage, phase })'), '步骤条模型来自 src/ui 纯函数');
});

test('SCV-6 逐项确认按分区聚合、可折叠、可整组批量（与导入决策页同一套口径）', () => {
  assert.ok(source.includes('groupSyncConfirmItems(displayItems)'), '分组来自 src/ui 纯函数');
  assert.ok(source.includes('groups.map((group) => {'), '按组渲染，不回到平铺计划项');
  assert.ok(source.includes("'syncflow.group.keepLocalAll')"), '组内「全部保留本机」走字典');
  assert.ok(source.includes("'syncflow.group.useRemoteAll')"), '组内「全部用远端」走字典');
  assert.ok(source.includes("'syncflow.groupPending'"), '组头显示组内未采纳数');
  assert.ok(source.includes('<Collapse'), '组体可折叠（与 ConflictList 同一个 Collapse 原语）');
  assert.ok(source.includes('<ExpandChevron'), '折叠箭头复用 ExpandChevron（不引第二套图标）');
});

test('SCV-7 迁移前检查整屏已移除（不再有 consult 屏 / ConsultCard / Skeleton）', () => {
  assert.ok(!source.includes("stage === 'consult'"), '不再有 consult 屏分支');
  assert.ok(!source.includes('ConsultCard'), '不再嵌入迁移前咨询卡');
  assert.ok(!source.includes('syncflow.consult'), '不再渲染 consult 文案键');
});

/* ---------------------------------------------------------------- 页面级承载（2026-11-30 第三轮） */

/**
 * 用户要求「完全移除面板的黑色背景和被限制的高度，就和导出页面一样」+「分区之间添加间距」。
 * 这两条落到代码上是三件事，全部用源码守卫钉住：
 *  - `SyncConfirmView` 不再被 Modal 包裹（黑底与 `maxHeight` 的来源），改用页面骨架 `viewBody` + `resultFooter`；
 *  - 分区容器的类从 `.confirmScroll`（限高 380px + 边框 + `bg-base` 底色，且**没有** `gap`）换成
 *    `.conflictList`（纵向 flex + 8px 间距、无边框无底色）—— 这正是「组与组没有间距」的根因；
 *  - 面板由 `TaskShell` 页面承载（`task.kind = 'sync-merge'`），与导出/导入同一外壳。
 */
test('SCV-8 确认页不再被弹窗包裹：页面骨架 + 底部固定操作栏', () => {
  assert.ok(!source.includes('<Modal'), '不得再渲染 Modal（黑底与 85vh 限高的来源）');
  assert.ok(!source.includes('maxHeight'), '不得给正文写死高度上限');
  assert.ok(source.includes('className={css.viewBody}'), '改用页面骨架 viewBody（与导出/导入同一套）');
  assert.ok(source.includes('`${css.actionRow} ${css.resultFooter}`'), '底部操作栏固定在面板底部');
});

test('SCV-9 分区组之间间距来自 conflictList（不再用带底色与限高的 confirmScroll）', () => {
  assert.ok(source.includes('className={css.conflictList}'), '分组容器换成 conflictList（flex + 8px gap）');
  assert.ok(!source.includes('css.confirmScroll'), '不再用 confirmScroll（限高 380px + 边框 + 深色底 + 无 gap）');
});

test('SCV-10 同步页只负责开会话与开面板，不再自己挂弹窗', () => {
  const panel = ['./SyncPanel.tsx', './SyncDialogsHost.tsx', './use-sync-panel-controller.ts']
  .map((rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')).join('\n').replace(/\r\n/g, '\n');
  assert.ok(
    panel.includes("runStore.patch({ task: { kind: 'sync-merge', origin: 'sync' } })"),
    '/sync/sync 成功后必须开 sync-merge 任务面板',
  );
  // 同步页还有 push 预览弹窗（640px），所以只钉差异确认那一份的 820px 卡体
  assert.ok(!panel.includes('min(820px'), '不得再留差异确认弹窗的 820px 卡体');
  assert.ok(!panel.includes("import { SyncConfirmView }"), '同步页不再直接渲染确认页（改由任务面板装配）');
});

test('SCV-11 任务面板是页面级装配（数据仍住 run-store，组件不持有流程状态）', () => {
  const task = readFileSync(new URL('./SyncMergeTask.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(task.includes('<SyncConfirmView'), '任务页装配既有确认页');
  assert.ok(task.includes('runStore.getSnapshot().sync'), '会话/决策/开关都从 sync 切片读');
  assert.ok(!/\buseState\(/.test(task), '不新增组件内流程状态（关页再回来决策不丢）');
  assert.ok(!task.includes('useState }') && !task.includes('useState,'), '连 useState 都不导入');
  assert.ok(task.includes('if (session === null) return null'), '会话已清时不渲染空页面');
});

test('SCV-12 冲突项渲染三方对比，但解决方式仍由勾选派生（不做逐项单选）', () => {
  const view = source;
  // 2026-12-05 用户要求恢复三方对比：整文件级冲突只看「修改」判不出该选哪边。
  // 信息回来了，选择方式不变——勾上=用远端，不勾=保留本机。
  // 2026-12-09（SY-11）：块体抽到 `SyncConflictDetail`（读不出时要说读不出），
  // 所以「三方容器 / 限高滚动 / 纯函数」这三条改到子组件里断言，页面侧只断言**用了它**。
  assert.ok(view.includes('<SyncConflictDetail'), '冲突项必须渲染三方对比（块体在 SyncConflictDetail）');
  const detail = readFileSync(new URL('./SyncConflictDetail.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(detail.includes('conflictDetail'), '冲突项必须渲染三方对比容器');
  assert.ok(detail.includes('diffScroll'), '三方对比放在既有限高滚动容器里');
  assert.ok(detail.includes('conflictPreviewSections'), '三侧内容由 ui/sync-conflict-preview 的纯函数给出');
  assert.ok(!view.includes('type="radio"'), '不得再有逐项单选（选择方式仍是勾选）');
  assert.ok(!view.includes('syncflow.conflictUse'), '单选的两个文案键不再被引用');
  assert.ok(!view.includes('syncflow.conflictUnresolved'), '「未解决」校验随单选一起移除（勾选即已解决）');
  // 服务端仍要 resolution：提交时按勾选派生，不读界面遗留状态
  assert.ok(
    view.includes("resolutions.set(it.itemId, adoptedMap.get(it.itemId) === true ? 'useRemote' : 'keepLocal')"),
    '冲突项的 resolution 必须由 adopted 派生（勾上=用远端，不勾=保留本机）',
  );
  assert.ok(view.includes("if (it.kind !== 'Conflict') continue"), '只对冲突项派生 resolution');
});
