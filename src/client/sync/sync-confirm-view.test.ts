/**
 * 差异确认弹窗源码守卫（2026-11-30 需求：手动同步可取消整体回滚 + 导入失败点明配置项 + 与导入页同款向导）。
 *
 * 三个用户可见事实在运行期很难被单测覆盖（React 组件 + 弹窗生命周期），但它们的**接线**必须存在：
 *  1. 确认屏把 `rollbackOnError` 透传给 `api.applyItems`（否则服务端仍恒整体回滚）；
 *  2. 结果卡渲染 `result.failed` 明细（此前只显示一句「导入失败」，用户看不出哪个配置项失败）；
 *  3. 弹窗顶部有步骤条、咨询独立成屏（与导入页同一样式）。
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

test('SCV-5 顶部步骤条 + 咨询独立成屏（与导入向导同一原语与外壳类）', () => {
  assert.ok(source.includes('css.wizardStepperRow'), '复用导入向导的步骤条外壳类');
  assert.ok(source.includes('<Stepper'), '复用 common/ui 的 Stepper 原语');
  assert.ok(source.includes('syncConfirmStepperModel({ stage, phase })'), '步骤条模型来自 src/ui 纯函数');
  assert.ok(source.includes("stage === 'consult' && ("), '咨询是独立一屏');
  assert.ok(source.includes("t('syncflow.consultUnavailable')"), '拿不到报告时说明「可继续」，不挡路');
});
