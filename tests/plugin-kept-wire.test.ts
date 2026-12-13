/**
 * issue #176：**应用结果**里的「保留的插件」数据链（`plugin-removal-apply.ts`）。
 *
 * 为什么要单独一条：这条票的 UI 与纯函数都有单测，断的恰恰是**中间那一跳** ——
 * 计划里的 `kept` 有没有被搬进应用结果。搬丢了，界面拿到空数组，整节静默消失，
 * 而所有既有单测仍然全绿。
 *
 * 判据只认两件事：
 *  1. `pluginRemovalKeptWire` 是预览与结果**共用**的唯一投影（版本缺一侧就不带）；
 *  2. `applyPluginRemovalStep` 在「没动 plugins 分区」时**不产生**保留项（不把无关轮次的原因塞进这次结果）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { applyPluginRemovalStep, pluginRemovalKeptWire } from '../src/sync/plugin-removal-apply.ts';
import type { PluginRemovalPlan } from '../src/sync/plugin-removals.ts';
import { zhMsg } from '../src/core/messages.ts';

function plan(extra: Partial<PluginRemovalPlan> = {}): PluginRemovalPlan {
  return { removals: [], conflicts: [], kept: [], ...extra };
}

test('#176 投影：没有计划 ⇒ 两个清单都空（不是「全都保留了」）', () => {
  assert.deepEqual(pluginRemovalKeptWire(undefined), { skipped: [], conflicts: [] });
});

test('#176 投影：5 类原因原样出线，版本两侧都有才带（缺一侧就不带，渲染侧不画箭头）', () => {
  const wire = pluginRemovalKeptWire(plan({
    kept: [
      { name: 'a', reason: 'self' },
      { name: 'b', reason: 'bundles-only' },
      { name: 'c', reason: 'not-installed' },
      { name: 'd', reason: 'switch-off' },
      { name: 'e', reason: 'still-in-remote' },
      { name: 'f', reason: 'switch-off', ancestorVersion: '1.2.0', localVersion: '1.3.0' },
      { name: 'g', reason: 'self', localVersion: '0.9.0' },
    ],
  }));
  assert.deepEqual(wire.skipped.map((k) => k.name), ['a', 'b', 'c', 'd', 'e', 'f', 'g'], '原序，不重排');
  assert.equal(wire.skipped[0]?.ancestorVersion, undefined);
  assert.deepEqual(
    { from: wire.skipped[5]?.ancestorVersion, to: wire.skipped[5]?.localVersion },
    { from: '1.2.0', to: '1.3.0' },
    '两侧都有 ⇒ 带方向',
  );
  assert.equal(wire.skipped[6]?.ancestorVersion, undefined, '只读到本机一侧 ⇒ 不编祖先版本');
});

test('#176 投影：版本改过的那条同时进 conflicts（名字 + 两侧版本），与 kept 同源', () => {
  const wire = pluginRemovalKeptWire(plan({
    conflicts: [{ name: 'p', reason: 'version-changed', ancestorVersion: '1.0.0', localVersion: '1.1.0' }],
  }));
  assert.deepEqual(wire.conflicts, [{ name: 'p', ancestorVersion: '1.0.0', localVersion: '1.1.0' }]);
});

async function runStep(args: {
  applied: boolean;
  enabled: boolean;
  plan: PluginRemovalPlan;
}): Promise<{ skipped: { name: string }[]; conflicts: unknown[] }> {
  const out = await applyPluginRemovalStep({
    appliedIds: args.applied ? ['plugins'] : ['settings'],
    plan: args.plan,
    enabled: args.enabled,
    uninstall: async () => undefined,
    msg: zhMsg,
  });
  return { skipped: out.skipped, conflicts: out.conflicts };
}

test('#176 应用结果：本轮没动 plugins 分区 ⇒ 不给保留项（不把无关轮次的原因塞进这次结果）', async () => {
  const out = await runStep({
    applied: false,
    enabled: true,
    plan: plan({ kept: [{ name: 'a', reason: 'self' }] }),
  });
  assert.deepEqual(out.skipped, []);
  assert.deepEqual(out.conflicts, []);
});

test('#176 应用结果：开关关着也要把「留给用户看的原因」带上（删不删是决定，看不看得见是另一件事）', async () => {
  const out = await runStep({
    applied: true,
    enabled: false,
    plan: plan({
      kept: [
        { name: 'a', reason: 'switch-off' },
        { name: 'b', reason: 'still-in-remote' },
      ],
      conflicts: [{ name: 'c', reason: 'version-changed', ancestorVersion: '1.0.0', localVersion: '2.0.0' }],
    }),
  });
  assert.deepEqual(out.skipped.map((k) => k.name), ['a', 'b']);
  assert.equal(out.conflicts.length, 1, '待裁决项与保留项同轮带出，界面不必二次请求');
});

test('#176 应用结果：长得像计划的空对象也不崩（缺字段按空清单）', async () => {
  const out = await runStep({ applied: true, enabled: true, plan: plan({ kept: [{ name: 'x', reason: 'self' }] }) });
  assert.deepEqual(out.skipped.map((k) => k.name), ['x']);
  assert.deepEqual(out.conflicts, []);
});
