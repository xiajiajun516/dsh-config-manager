/**
 * autosync v2 触发器（WS-E）。
 *
 * 计划 §10 A4 要求"七种触发源各一条断言"，这里按 7 个来源逐条钉住，另外补三条边界：
 * 运行中不许并发、最小间隔从上一轮开始计、已有排定时的 tick 不许另起一轮。
 *
 * 全部用注入时钟：`Date.now()` 会让"最小间隔"这类规则不可复现，测出来的绿是假的。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_AUTOSYNC_CONFIG, createAutosyncController } from './autosync.ts';
import type { AutosyncConfig } from './autosync.ts';

interface Clock {
  now: () => number;
  set: (value: number) => void;
}

function makeClock(): Clock {
  let current = 0;
  return {
    now: () => current,
    set: (value: number) => {
      current = value;
    },
  };
}

function makeController(overrides: Partial<AutosyncConfig> = {}): { controller: ReturnType<typeof createAutosyncController>; clock: Clock } {
  const clock = makeClock();
  const config: AutosyncConfig = { ...DEFAULT_AUTOSYNC_CONFIG, ...overrides };
  const controller = createAutosyncController(config, { now: clock.now });
  return { controller, clock };
}

test('缺省配置：自动同步开、不暂停、5 分钟一轮', () => {
  assert.equal(DEFAULT_AUTOSYNC_CONFIG.enabled, true);
  assert.equal(DEFAULT_AUTOSYNC_CONFIG.paused, false);
  assert.equal(DEFAULT_AUTOSYNC_CONFIG.debounceMs, 2_000);
  assert.equal(DEFAULT_AUTOSYNC_CONFIG.minIntervalMs, 15_000);
  assert.equal(DEFAULT_AUTOSYNC_CONFIG.timerIntervalMs, 300_000);
});

test('触发源 1/7 manual：即使用户暂停或关闭自动同步也放行（人是最终裁决者）', () => {
  const { controller } = makeController({ enabled: false, paused: true });
  const decision = controller.notify('manual');
  assert.equal(decision.action, 'run');
  assert.equal(decision.source, 'manual');
});

test('触发源 2/7 timer：到点才跑，未到点只 drop', () => {
  const { controller, clock } = makeController({ timerIntervalMs: 1_000, minIntervalMs: 0 });
  clock.set(500);
  assert.equal(controller.tick().action, 'drop');
  clock.set(1_000);
  const decision = controller.tick();
  assert.equal(decision.action, 'run');
  assert.equal(decision.source, 'timer');
});

test('触发源 3/7 startup：一次进程只消费一次', () => {
  const { controller, clock } = makeController();
  assert.equal(controller.notify('startup').action, 'run');
  controller.beginRun('startup');
  controller.endRun();

  clock.set(60_000);
  const again = controller.notify('startup');
  assert.equal(again.action, 'drop');
  assert.match(again.reason, /already consumed/);
});

test('触发源 4/7 local-change：走防抖窗口，不逐字符推送', () => {
  const { controller, clock } = makeController({ debounceMs: 2_000 });
  const first = controller.notify('local-change');
  assert.equal(first.action, 'defer');
  assert.equal(first.runAt, 2_000);

  clock.set(1_500);
  const second = controller.notify('local-change');
  assert.equal(second.action, 'defer');
  assert.equal(second.runAt, 3_500, '尾部防抖：每次新变化重置窗口');

  clock.set(2_000);
  assert.equal(controller.tick().action, 'drop', '窗口已被后一次变化推后');

  clock.set(3_500);
  assert.equal(controller.tick().action, 'run');
});

test('触发源 5/7 remote-change：同样防抖，远端连续提交不触发连推', () => {
  const { controller, clock } = makeController({ debounceMs: 500 });
  assert.equal(controller.notify('remote-change').action, 'defer');
  clock.set(500);
  assert.equal(controller.tick().action, 'run');
});

test('触发源 6/7 network-recovery：立即补跑，不等下一个轮次', () => {
  const { controller } = makeController();
  const decision = controller.notify('network-recovery');
  assert.equal(decision.action, 'run');
});

test('触发源 7/7 resume：断点续跑立即执行', () => {
  const { controller } = makeController();
  assert.equal(controller.notify('resume').action, 'run');
});

test('自动同步关闭/暂停时，自动触发一律 drop，manual 仍可放行', () => {
  const { controller } = makeController({ enabled: false });
  const dropped = controller.notify('local-change');
  assert.equal(dropped.action, 'drop');
  assert.match(dropped.reason, /disabled/);
  assert.equal(controller.notify('manual').action, 'run');

  const paused = makeController({ paused: true });
  assert.equal(paused.controller.notify('remote-change').action, 'drop');
  assert.match(paused.controller.tick().reason, /paused/);
});

test('最小间隔从上一轮开始计：太快的补跑被推迟而不是丢弃', () => {
  const { controller, clock } = makeController({ minIntervalMs: 15_000 });
  controller.beginRun('timer');
  controller.endRun();

  clock.set(1_000);
  const decision = controller.notify('network-recovery');
  assert.equal(decision.action, 'defer');
  assert.equal(decision.runAt, 15_000);
  assert.match(decision.reason, /min-interval/);

  clock.set(15_000);
  assert.equal(controller.tick().action, 'run');
});

test('运行中到达的触发合并为一次，不并发跑两轮', () => {
  const { controller, clock } = makeController({ minIntervalMs: 0 });
  controller.beginRun('manual');
  clock.set(100);

  const merged = controller.notify('local-change');
  assert.equal(merged.action, 'defer');
  assert.equal(merged.runAt, 100);

  clock.set(100);
  assert.equal(controller.tick().action, 'defer', '还在跑就不能起第二轮');

  clock.set(200);
  controller.endRun();
  clock.set(300);
  const decision = controller.tick();
  assert.equal(decision.action, 'run');
  assert.equal(decision.source, 'local-change');
});

test('已有排定中的触发时，tick 不另起定时轮次（同一时刻只允许一个 run）', () => {
  const { controller, clock } = makeController({ debounceMs: 5_000, timerIntervalMs: 100, minIntervalMs: 0 });
  assert.equal(controller.notify('local-change').action, 'defer');
  clock.set(200);
  const decision = controller.tick();
  assert.equal(decision.action, 'drop');
  assert.match(decision.reason, /scheduled trigger pending/);
});

test('暂停期间到点的排队项被 drop 并清空，不残留', () => {
  const { controller, clock } = makeController({ debounceMs: 1_000 });
  assert.equal(controller.notify('local-change').action, 'defer');
  controller.setConfig({ paused: true });
  clock.set(1_000);

  const decision = controller.tick();
  assert.equal(decision.action, 'drop');
  assert.match(decision.reason, /paused/);
  assert.equal(controller.snapshot().pendingAt, null);
});

test('定时轮次可关闭（timerIntervalMs <= 0 时只响应事件）', () => {
  const { controller, clock } = makeController({ timerIntervalMs: 0 });
  clock.set(10_000_000);
  const decision = controller.tick();
  assert.equal(decision.action, 'drop');
  assert.match(decision.reason, /timer disabled/);
});

test('endRun 重置定时排程，不会因为上一轮耗时而立刻再跑', () => {
  const { controller, clock } = makeController({ timerIntervalMs: 1_000, minIntervalMs: 0 });
  controller.beginRun('timer');
  clock.set(9_000);
  controller.endRun();

  clock.set(9_500);
  assert.equal(controller.tick().action, 'drop');
  clock.set(10_000);
  assert.equal(controller.tick().action, 'run');
});

test('snapshot 如实反映运行态、上次运行与排队项', () => {
  const { controller, clock } = makeController({ debounceMs: 1_000, minIntervalMs: 0 });
  assert.deepEqual(controller.snapshot(), {
    running: false,
    lastRunAt: null,
    lastRunSource: null,
    pendingAt: null,
    pendingSource: null,
    startupConsumed: false,
  });

  controller.beginRun('manual');
  clock.set(500);
  controller.endRun();
  clock.set(600);
  controller.notify('local-change');

  const snapshot = controller.snapshot();
  assert.equal(snapshot.running, false);
  assert.equal(snapshot.lastRunAt, 0);
  assert.equal(snapshot.lastRunSource, 'manual');
  assert.equal(snapshot.pendingAt, 1_600);
  assert.equal(snapshot.pendingSource, 'local-change');
});
