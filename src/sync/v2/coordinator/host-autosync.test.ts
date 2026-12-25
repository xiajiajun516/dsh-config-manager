/**
 * Phase 3：Sync v2 自动同步执行桥与 AutoSyncScheduler 集成单测。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { RunRegistry } from '../../../core/run-registry.ts';
import { AutoSyncScheduler, STARTUP_TRIGGER_DELAY_MS } from '../../autosync-scheduler.ts';
import type { AutosyncConfig } from '../../autosync-config.ts';
import { EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts';
import { makeHostV2AutosyncRunner, selectAutoSyncV2Sections } from './host-autosync.ts';

test('sync-rules #1：selectAutoSyncV2Sections 严格剥离手动专属与禁用分区', () => {
  const filtered = selectAutoSyncV2Sections([
    'settings',
    'skills',
    'mcp',
    'sessions',
    'workspaces',
    'pluginData',
    'pluginAssets',
    'attachments',
    'customData',
    'secrets',
  ]);
  assert.deepEqual(filtered, ['settings', 'skills', 'mcp']);
});

test('makeHostV2AutosyncRunner：非 Gist 通道以 trigger=timer / direction=bidirectional 驱动 v2', async () => {
  const calls: Array<{ sections: readonly string[]; trigger?: string; direction?: string }> = [];
  const runner = makeHostV2AutosyncRunner({
    syncDir: '/tmp/unused',
    readConfig: async () => ({
      schemaVersion: 2,
      transport: 'git',
      git: { repoUrl: 'https://github.com/acme/sync.git' },
    }),
    selectedSections: () => ['settings', 'sessions', 'mcp'],
    runHost: {
      async enqueue(intent) {
        calls.push({ sections: intent.sections, trigger: intent.trigger, direction: intent.direction });
        return [];
      },
      async runOnce() {
        return {
          kind: 'ran',
          report: { claimed: 2, succeeded: 2, failed: 0, retried: 0, stopped: 'idle' },
        };
      },
    },
  });

  const ok = await runner('git', { reason: 'timer' });
  assert.equal(ok.status, 'success');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    sections: ['settings', 'mcp'],
    trigger: 'timer',
    direction: 'bidirectional',
  });

  const gist = await runner('gist', { reason: 'timer' });
  assert.equal(gist.status, 'skipped');
  assert.equal(gist.skipReason, 'v2-unsupported');
});

test('AutoSyncScheduler 注入 runV2Round 后：v2 基线存在不自抑、非 Gist 走 v2、SAFE MODE 仍拦截', async () => {
  const syncDir = await mkdtemp(join(tmpdir(), 'dcm-autosync-v2-'));
  try {
    await mkdir(join(syncDir, 'v2', 'baseline'), { recursive: true });
    await writeFile(join(syncDir, 'v2', 'baseline', 'default.json'), '{}', 'utf8');

    let cfg: AutosyncConfig = {
      enabled: true,
      interval: '30m',
      startupMinIntervalMs: 300_000,
      consecutiveFailures: 2,
      lastRunSkipReason: 'conflict',
      lastRunSkipCount: 4,
    };
    let v1Called = 0;
    let v2Called = 0;
    let blocked = false;
    let timersCreated = 0;
    const timers: Array<{ fn: () => void; ms: number }> = [];

    const scheduler = new AutoSyncScheduler({
      syncDir,
      host: { log: { level: 'info', debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined } },
      makeSyncEngine: () => {
        v1Called += 1;
        throw new Error('v1 engine must not be called for git when runV2Round is injected');
      },
      msg: (key) => key,
      runs: new RunRegistry(),
      // 只让 git 通道参与启动轮，避免 webdav 启动轮与手动 runOnce 穿插造成时序噪声。
      readConfig: async (channel) => (channel === 'git' ? cfg : { ...cfg, enabled: false }),
      writeConfig: async (_ch, next) => { cfg = next; },
      isBlocked: () => blocked,
      setTimer: (fn, ms) => {
        timersCreated += 1;
        timers.push({ fn, ms });
        return {} as ReturnType<typeof setTimeout>;
      },
      clearTimer: () => undefined,
      runV2Round: async () => {
        v2Called += 1;
        return { status: 'success' };
      },
    });

    scheduler.start();
    const startupTimer = timers.find((t) => t.ms === STARTUP_TRIGGER_DELAY_MS);
    assert.ok(startupTimer !== undefined, 'issue #227：启动轮延迟 2 分钟触发');
    startupTimer.fn();
    const waitUntil = async (predicate: () => boolean, message: string): Promise<void> => {
      const deadline = Date.now() + 5000;
      while (!predicate() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
      assert.ok(predicate(), message);
    };
    await waitUntil(() => timersCreated >= 1, '启动后应排定时器');
    // start() 会异步触发 startupRuns；等它完整收尾（含 v2 统一 scheduler 收尾写历史/配置），
    // 否则随后的手动 runOnce 会与启动轮竞争并得到 skipped/running（负载下的时序竞态）。
    await waitUntil(
      () => v2Called >= 1 && (scheduler as unknown as { running?: boolean }).running !== true,
      '启动轮（startupRuns）应在手动 runOnce 之前完成',
    );
    assert.ok(timersCreated >= 1, '注入 runV2Round 后存在 v2 基线时调度器必须正常启动排定时器');

    const beforeManual = v2Called;
    const res = await scheduler.runOnce('git', { reason: 'unlanded-retry' });
    assert.equal(res.status, 'success');
    assert.equal(v2Called, beforeManual + 1);
    assert.equal(v1Called, 0);
    assert.equal(cfg.consecutiveFailures, 0, '成功后连续失败计数归零');
    assert.equal(cfg.lastRunSkipReason, undefined, 'v2 轮次成功必须清掉 v1 遗留的跳过原因');
    assert.equal(cfg.lastRunSkipCount, undefined, 'v2 轮次不产生 conflict 计数，旧计数不得继续展示');

    blocked = true;
    const beforeBlocked = v2Called;
    const blockedRes = await scheduler.runOnce('git', { reason: 'timer' });
    assert.equal(blockedRes.status, 'skipped');
    assert.equal(blockedRes.skipReason, 'safe-mode');
    assert.equal(v2Called, beforeBlocked, 'SAFE MODE 阻断时不得调用 runV2Round');

    scheduler.stop();
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('T4A：GLOBAL 忙（EnvironmentLockUnavailableError）映射 skipped/mutation-locked，不记失败', async () => {
  const runner = makeHostV2AutosyncRunner({
    syncDir: '/tmp/unused',
    readConfig: async () => ({
      schemaVersion: 2,
      transport: 'git',
      git: { repoUrl: 'https://github.com/acme/sync.git' },
    }),
    selectedSections: () => ['settings'],
    runHost: {
      async enqueue() {
        return [];
      },
      async runOnce() {
        throw new EnvironmentLockUnavailableError('sync-v2-run', 'locked');
      },
    },
  });
  const outcome = await runner('git', { reason: 'timer' });
  assert.deepEqual(outcome, { status: 'skipped', skipReason: 'mutation-locked', idle: true });
});

test('B-17/B-18 交接：并发自动轮调用在 host-autosync 侧串行化，不依赖单个 staged 槽', async () => {
  const events: string[] = [];
  let active = 0;
  let maxActive = 0;
  let staged: { readonly sections: readonly string[] } | null = null;
  const observedSections: Array<readonly string[]> = [];
  const runner = makeHostV2AutosyncRunner({
    syncDir: '/tmp/unused',
    readConfig: async () => ({
      schemaVersion: 2,
      transport: 'git',
      git: { repoUrl: 'https://github.com/acme/sync.git' },
    }),
    selectedSections: () => ['settings'],
    runHost: {
      async enqueue(intent) {
        active += 1;
        maxActive = Math.max(maxActive, active);
        events.push('enqueue');
        staged = { sections: intent.sections };
        await new Promise((resolve) => setTimeout(resolve, 5));
        return [];
      },
      async runOnce() {
        events.push('runOnce');
        if (staged === null) throw new Error('staged intent was overwritten by a concurrent round');
        observedSections.push(staged.sections);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        return {
          kind: 'ran',
          report: { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle' },
        };
      },
    },
  });
  const [first, second] = await Promise.all([
    runner('git', { reason: 'timer' }),
    runner('git', { reason: 'local-change' }),
  ]);
  assert.equal(first.status, 'success');
  assert.equal(second.status, 'success');
  assert.equal(maxActive, 1, '同一时刻至多一轮 enqueue→runOnce 在飞');
  assert.deepEqual(events, ['enqueue', 'runOnce', 'enqueue', 'runOnce'], '两调用协议配对不交错');
  assert.deepEqual(observedSections, [['settings'], ['settings']]);
});
