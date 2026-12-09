/**
 * 未生效项投影（`toIneffectiveItems`）与 B-01 回归的交界。
 *
 * `ok:true + warning:true` 在 `analyzer.applyOne` 里的含义是「目标未按备份写入，或只写了
 * 一部分」。patch 行的三类备注必须按落盘事实分档：`downgraded`（门面改写为覆盖行）与
 * `cleared`（逐项确认后清空密钥）都**已写成功**，只有 `kept`（保留本机明文）算只写了一部分。
 *
 * 上一轮把三类并成 `warning:true`，于是「已应用」的 patch 项被投影进 `ineffective`，
 * 同步页 Badge 显示「N 项未生效」、结果页把它们挪进 problems、市场复核 `okCount` 少算。
 * 本文件从**真实适配器**取 `ApplyResult`，再用 `applyOne` 的同序口径（warning 先判）投影，
 * 钉住「已写成功的项不得进未生效清单」。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { toIneffectiveItems } from './analyzer-ineffective.ts';
import type { ApplyResult, ExecutedItem, PlanItem } from './types.ts';
import { PluginsAdapter } from '../adapters/plugin/plugins.ts';
import { makeContext, makeImportContext } from '../adapters/test-helpers.ts';
import type { PluginsSection } from '../schema/types.ts';

/**
 * `analyzer.applyOne` 的状态口径（warning 先判，再 ok）。
 *
 * 与实现同序：这里镜像的是**一行判定**，不是为了替代它；适配器侧的真回归由上一条断言
 * （`warning` 不为 true）拦住，本函数只负责把结果送进投影。
 */
function statusOf(result: ApplyResult): ExecutedItem['status'] {
  return result.warning === true ? 'warning' : result.ok ? 'ok' : 'failed';
}

/** 一条 patch 计划项（Update/Conflict 语义：已存在的行按导入值改写）。 */
function patchItem(lineId: string, conflict?: PlanItem['conflict']): PlanItem {
  return {
    id: `patch:${lineId}`,
    kind: 'Conflict',
    adapter: 'plugins',
    description: '更新 patch 行',
    severity: 'warning',
    target: { adapter: 'plugins', ref: lineId },
    ...(conflict === undefined ? {} : { conflict }),
  };
}

/** 脱敏后的 plugins 载荷：行内被剥空的叶子 + 该行的剥空路径声明。 */
function redactedSection(lineId: string, raw: Record<string, unknown>, redactedPaths?: string[]): PluginsSection {
  const line: PluginsSection['patch'][number] = { file: 'cordis.patch.yml', lineId, raw };
  if (redactedPaths !== undefined) line.redactedPaths = redactedPaths;
  return { version: 1, plugins: [], patch: [line] };
}

test('B-01 downgraded 的 patch 项：status=ok，且不在 ineffective 里', async () => {
  const dst = makeContext('linux', '/home/bob', 'web');
  dst.patchFile.lines.set('line-a', { lineId: 'line-a', raw: { id: 'line-a', config: { baseURL: 'https://old.example' } } });
  // 门面把本次 insert 降级成覆盖行 —— 写盘本身是成功的
  dst.patchFile.downgrade = ['line-a'];
  const data = redactedSection('line-a', { id: 'line-a', config: { baseURL: 'https://new.example' } });
  const applied = await new PluginsAdapter().applyItem(patchItem('line-a'), makeImportContext(dst, new Map([['plugins', data]])));

  assert.equal(applied.ok, true);
  assert.notEqual(applied.warning, true, '已写成功 ⇒ 适配器不得置 warning');
  // 分析器：applyOne 产出 status=ok ⇒ 该项不属于「未生效」
  assert.deepEqual(toIneffectiveItems([{ itemId: 'patch:line-a', status: statusOf(applied) }], new Map()), []);
});

test('B-01 kept 的 patch 项：status=warning，进 ineffective 且带行 id 与字段路径', async () => {
  const dst = makeContext('linux', '/home/bob', 'web');
  dst.patchFile.lines.set('line-a', { lineId: 'line-a', raw: { id: 'line-a', config: { apiKey: 'sk-LOCAL-KEPT' } } });
  const data = redactedSection('line-a', { id: 'line-a', config: { apiKey: '' } }, ['raw.config.apiKey']);
  // 未逐项确认 ⇒ 守卫保留本机明文：只写了一部分，仍属「未生效」
  const applied = await new PluginsAdapter().applyItem(patchItem('line-a'), makeImportContext(dst, new Map([['plugins', data]])));

  assert.equal(applied.warning, true);
  const ineffective = toIneffectiveItems([{ itemId: 'patch:line-a', status: statusOf(applied), message: applied.message }], new Map());
  assert.equal(ineffective.length, 1, '只写了一部分的行必须出现在未生效清单里');
  assert.equal(ineffective[0]?.itemId, 'patch:line-a');
  // 已知展示瑕疵（本轮不动）：adapter 取自 itemId 前缀，`patch:L1` 显示成 `patch`
  assert.equal(ineffective[0]?.adapter, 'patch');
  assert.ok(!String(ineffective[0]?.message).includes('sk-LOCAL-KEPT'), '未生效项不得带本机密钥值');
});
