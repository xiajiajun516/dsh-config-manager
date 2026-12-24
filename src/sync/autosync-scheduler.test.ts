/**
 * AutoSyncScheduler 测试：interval 换算、shouldTriggerStartupRun 阈值、
 * enabled=false 不执行、连续失败通知、冲突跳过。
 *
 * 采用真实 RunRegistry + 注入 readConfig/writeConfig/readSyncConfigFn/readHistoryFn/
 * appendHistoryFn/makeSyncEngine/now，全程不触碰真实网络与真实定时器。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  AutoSyncScheduler, intervalToMs, shouldTriggerStartupRun, buildAutoApplyPlan,
  resolveConflictPushPolicy,
} from './autosync-scheduler.ts';
import { computeNextRetryIso } from './autosync-backoff.ts';
import { RunRegistry, isHiddenAutosyncRun } from '../core/run-registry.ts';
import { nullLogger, createLogger } from '../utils/logger.ts';
import type { LogSink } from '../utils/logger.ts';
import type { MutationLockPort, MutationLockToken } from '../utils/env-lock.ts';
import type { AutosyncConfig } from './autosync-config.ts';
import type { AutosyncHistoryEntry } from './sync-history.ts';
import type { MergePlan, MergeSectionResult } from './merge.ts';
import type { SyncSnapshotMeta } from './transport.ts';
import type { SectionId } from '../schema/types.ts';
import { SyncEngine } from './sync-engine.ts';
import { createAdapters } from '../adapters/index.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { Importer } from '../core/importer.ts';
import { computeSnapshotMeta } from './transport.ts';
import type { SyncSnapshot, SyncTransport } from './transport.ts';
import type { SyncConfig, SyncTransportType } from './sync-config.ts';
import { SYNC_CONFIG_FILE } from './sync-config.ts';
import { SYNC_CHANNELS } from './sync-config.ts';
import { syncIsConfigured } from './autosync-scheduler.ts';
import { SECTION_IDS } from '../schema/section-registry.ts';
import { autoApplyCandidates } from './auto-apply-sections.ts';

/** issue #227：启动触发延迟时长（与实现口径一致：2 分钟内部常量）。 */
const STARTUP_DELAY_MS = 2 * 60 * 1000;

test('intervalToMs: 间隔换算正确', () => {
  assert.equal(intervalToMs('5m'), 5 * 60 * 1000);
  assert.equal(intervalToMs('15m'), 15 * 60 * 1000);
  assert.equal(intervalToMs('30m'), 30 * 60 * 1000);
  assert.equal(intervalToMs('60m'), 60 * 60 * 1000);
  assert.equal(intervalToMs('6h'), 6 * 60 * 60 * 1000);
  assert.equal(intervalToMs('12h'), 12 * 60 * 60 * 1000);
  assert.equal(intervalToMs('24h'), 24 * 60 * 60 * 1000);
});

test('shouldTriggerStartupRun: 阈值判断', () => {
  const threshold = 5 * 60 * 1000;
  const now = 1_000_000_000_000;
  assert.equal(shouldTriggerStartupRun(new Date(now - 60 * 1000).toISOString(), threshold, now), false);
  assert.equal(shouldTriggerStartupRun(new Date(now - 6 * 60 * 1000).toISOString(), threshold, now), true);
  assert.equal(shouldTriggerStartupRun(undefined, threshold, now), true);
  assert.equal(shouldTriggerStartupRun(new Date(now - threshold).toISOString(), threshold, now), true);
  assert.equal(shouldTriggerStartupRun(new Date(now - threshold - 1).toISOString(), threshold, now), true);
  assert.equal(shouldTriggerStartupRun(new Date(now - threshold + 1).toISOString(), threshold, now), false);
});

/** 构造一个可控 scheduler：注入全部 fs/engine 依赖，验证 runOnce 行为。 */
function makeScheduler(opts: {
  cfg: AutosyncConfig;
  engine: Partial<SyncEngine>;
  history: AutosyncHistoryEntry[];
  syncCfg?: SyncConfig | null;
  /** issue #31：注入锁端口以覆盖「被锁挡下」的路径（缺省 = 无锁环境） */
  mutationLock?: MutationLockPort;
  /** issue #31：捕获日志行（断言 stale 指引确实写给用户） */
  logSink?: LogSink;
  /** 2026-11-07 事故护栏：注入检测结论（缺省走真实检测，需要真引擎） */
  detectRemoteNew?: (engine: SyncEngine, listed?: readonly SyncSnapshotMeta[]) => Promise<boolean>;
  detectLocalChange?: (engine: SyncEngine) => Promise<boolean>;
  /** issue #146 F9：磁盘上仍在等裁决的分区（缺省空 ⇒ 判定只看本轮冲突，且不碰真实 sync-state）。 */
  pendingMerge?: readonly SectionId[];
  /** issue #155：磁盘上「上一轮没落地」的分区（缺省空 ⇒ 不碰真实 sync-state）。 */
  unlanded?: readonly SectionId[];
}) {
  const runs = new RunRegistry();
  const entries: AutosyncHistoryEntry[] = [...opts.history];
  let config = opts.cfg;
  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp',
    host: { log: opts.logSink !== undefined ? createLogger({ level: 'debug', sink: opts.logSink }) : nullLogger() },
    makeSyncEngine: () => opts.engine as SyncEngine,
    msg: (k: string) => k,
    runs,
    now: () => new Date(1_000_000_000_000),
    readConfig: async (_channel: SyncTransportType) => config,
    writeConfig: async (_channel: SyncTransportType, c: AutosyncConfig) => { config = c; },
    readSyncConfigFn: async (_channel: SyncTransportType) => opts.syncCfg !== undefined ? opts.syncCfg : ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } }),
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: entries, updatedAt: '' }),
    appendHistoryFn: async (e) => { entries.push(e); },
    ...(opts.mutationLock !== undefined ? { mutationLock: opts.mutationLock } : {}),
    ...(opts.detectRemoteNew !== undefined ? { detectRemoteNew: opts.detectRemoteNew } : {}),
    ...(opts.detectLocalChange !== undefined ? { detectLocalChange: opts.detectLocalChange } : {}),
    readPendingMerge: async () => opts.pendingMerge ?? [],
    readUnlandedSections: async () => opts.unlanded ?? [],
    // 测试不用真实定时器：不调 start()
  });
  return { scheduler, runs, getConfig: () => config, getEntries: () => entries };
}

/** issue #31：模拟 acquire 被判 stale 的锁端口（真实 manager 在残留锁下返回同一状态）。 */
function staleLockPort(detail = 'owner pid=24140 确证不存在 (heartbeat expired)'): MutationLockPort {
  return {
    acquire: async () => ({ state: 'STALE_LOCK_DETECTED', token: null, detail }),
    validate: (tok: unknown): tok is MutationLockToken => false,
    release: async () => undefined,
  };
}

function mergeResult(id: string, decision: MergeSectionResult['decision']): MergeSectionResult {
  return { id: id as never, decision, conflicts: [], merged: {} as never };
}

function makeMergePlan(ids: Array<[string, MergeSectionResult['decision']]>): MergePlan {
  return { sections: ids.map(([id, decision]) => mergeResult(id, decision)) };
}

test('runOnce: enabled=false → skipped(disabled)，不写历史', async () => {
  const cfg: AutosyncConfig = { enabled: false, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine: {}, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'skipped');
  assert.equal(result.skipReason, 'disabled');
  assert.equal(getEntries().length, 0, 'disabled 不写历史');
  assert.equal(getConfig().consecutiveFailures, 0);
});

test('runOnce: 未配置的云端点通道（s3/gist）→ skipped(unconfigured)，不抛错、不构造引擎（安静跳过）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  let engineBuilt = false;
  for (const channel of ['s3', 'gist'] as const) {
    const scheduler = new AutoSyncScheduler({
      syncDir: '/tmp',
      host: { log: nullLogger() },
      makeSyncEngine: () => { engineBuilt = true; return {} as SyncEngine },
      msg: (k: string) => k,
      runs: new RunRegistry(),
      now: () => new Date(1_000_000_000_000),
      readConfig: async () => cfg,
      writeConfig: async () => {},
      // 云端点通道未配置：host 的 readSyncConfigFor 返回 null（配置住在 sync-cloud-config.json）
      readSyncConfigFn: async () => null,
      readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
      appendHistoryFn: async () => {},
    });
    const result = await scheduler.runOnce(channel);
    assert.equal(result.status, 'skipped', channel + '：未配置必须安静跳过而不是报错');
    assert.equal(result.skipReason, 'unconfigured');
  }
  assert.equal(engineBuilt, false, '未配置通道绝不构造同步引擎（不空转、不抛错）');
});

test('syncIsConfigured：云端点通道按必填字段判定（缺项 = 未配置）；git/webdav 口径不变', () => {
  assert.equal(syncIsConfigured(null), false);
  // s3：桶 + AccessKey ID 必填
  assert.equal(syncIsConfigured({
    schemaVersion: 2, transport: 's3',
    s3: { provider: 's3', endpoint: '', region: '', bucket: '', accessKeyId: '' },
  }), false);
  assert.equal(syncIsConfigured({
    schemaVersion: 2, transport: 's3',
    s3: { provider: 'oss', endpoint: 'https://oss-cn-hangzhou.aliyuncs.com', region: 'cn-hangzhou', bucket: 'b', accessKeyId: 'k' },
  }), true);
  // gist：gistId 必填
  assert.equal(syncIsConfigured({ schemaVersion: 2, transport: 'gist', gist: { gistId: '' } }), false);
  assert.equal(syncIsConfigured({ schemaVersion: 2, transport: 'gist', gist: { gistId: 'aa5a315d61ae9438b18d' } }), true);
});

// ---------- issue #31：被锁挡下必须留痕（历史 + 指引），不能静默 ----------

test('runOnce: 残留锁挡住 → skipped(mutation-locked) 且**写历史**（issue #31：此前连历史都不写）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const { scheduler, getEntries, getConfig } = makeScheduler({
    cfg, engine: {}, history: [], mutationLock: staleLockPort(),
  });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'skipped');
  // 分档（lockSkipToken）：注入的是 STALE_LOCK_DETECTED → 残留锁 token，客户端据此给「去事故恢复回收」
  assert.equal(result.skipReason, 'mutation-lock-stale');
  const entries = getEntries();
  assert.equal(entries.length, 1, '被锁挡下必须留一条历史（否则用户只看得到「自动同步不再更新」）');
  assert.equal(entries[0]!.status, 'skipped');
  assert.equal(entries[0]!.skipReason, 'mutation-lock-stale');
  assert.equal(entries[0]!.transport, 'git');
  assert.equal(getConfig().consecutiveFailures, 0, '被锁挡下不计入连续失败');
});
/**
 * 真机 bug 回归护栏（2026-09）：被锁挡下的两条早退路径必须**收敛 run 账**。
 *
 * 现场证据：sync-history 记下 `skipped / mutation-locked @19:30:45.104`，同刻注册的 run 25 分钟后
 * 仍 updatedAt == createdAt → 运行中心「自动同步一直在加载」，且此后每次 autosync 都
 * register → RunConflictError → 后台同步静默停摆。
 */
test('runOnce: 被锁挡下（stale）不得泄漏 running run —— 否则后台同步永久停摆', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const { scheduler, runs } = makeScheduler({ cfg, engine: {}, history: [], mutationLock: staleLockPort() });
  await scheduler.runOnce('git');
  assert.deepEqual(runs.listActive(), [], '被锁挡下后不得留下 running run（泄漏会挡住后续每一次 autosync）');
  // 反向控制：泄漏时这个断言必须变红（run 仍在 running）
  const again = await scheduler.runOnce('git');
  assert.equal(again.skipReason, 'mutation-lock-stale', '第二次仍是被锁挡下（残留锁），而不是 conflict');
});

test('runOnce: acquire 抛错（锁目录 IO）同样不得泄漏 running run', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const throwingPort = {
    acquire: async () => { throw new Error('lock dir IO error') },
    validate: () => false,
    release: async () => {},
  } as unknown as Parameters<typeof makeScheduler>[0]['mutationLock'];
  const { scheduler, runs } = makeScheduler({ cfg, engine: {}, history: [], mutationLock: throwingPort });
  await scheduler.runOnce('git');
  assert.deepEqual(runs.listActive(), [], 'acquire 抛错的路径同样必须收敛 run 账');
});

test('runOnce: 残留锁挡住 → 日志给出与 423 同源的 stale 指引（重试/重启无效 + 回收方式）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const lines: Array<{ level: string; message: string }> = [];
  const { scheduler } = makeScheduler({
    cfg, engine: {}, history: [], mutationLock: staleLockPort(),
    logSink: (level, message) => { lines.push({ level, message }); },
  });
  await scheduler.runOnce('git');
  const staleLine = lines.find((l) => l.message.includes('自动同步已跳过'));
  assert.ok(staleLine !== undefined, `应有跳过日志: ${JSON.stringify(lines)}`);
  assert.match(staleLine!.message, /残留/);
  assert.match(staleLine!.message, /recover-stale-lock/, '必须给出可执行的回收方式');
  assert.equal(staleLine!.message.includes('24140'), false, 'owner pid 属内部诊断，不得进用户文案');
});

test('issue #31 D：acquire 本身抛错（锁目录 IO）同样必须写历史，不得静默跳过', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  // 端口「已配置但 acquire 抛错」：模拟锁目录 IO/权限故障
  const throwingPort = {
    acquire: async () => { throw new Error('lock dir IO error') },
    validate: () => false,
    release: async () => {},
  } as unknown as Parameters<typeof makeScheduler>[0]['mutationLock'];
  const { scheduler, getEntries, getConfig } = makeScheduler({
    cfg, engine: {}, history: [], mutationLock: throwingPort,
  });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'skipped');
  // 分档（lockSkipToken）：acquire 抛错 = 锁不可用，既不是「被另一任务占用」也不是「残留锁」——
  // 此前三种都落成 'mutation-locked'，界面只能写「被占用或残留」，真机 locks 为空时把排查方向带偏。
  assert.equal(result.skipReason, 'mutation-lock-unavailable');
  assert.equal(getEntries().length, 1, 'acquire 抛错也是「被挡」，同样要留历史');
  assert.equal(getEntries()[0]!.skipReason, 'mutation-lock-unavailable');
  assert.equal(getConfig().consecutiveFailures, 0, '不计入连续失败');
});

test('runOnce: 历史记录携带触发通道（transport=调用通道 git/webdav）', async () => {  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  // 两端无变化 → upToDate 成功历史（走 appendHistory）
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => false,
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  await scheduler.runOnce('git');
  let entries = getEntries();
  assert.ok(entries.some((e) => e.transport === 'git' && e.skipReason === 'upToDate'), `git 通道历史应带 transport=git: ${JSON.stringify(entries)}`);
  await scheduler.runOnce('webdav');
  entries = getEntries();
  assert.ok(entries.some((e) => e.transport === 'webdav' && e.skipReason === 'upToDate'), 'webdav 通道历史应带 transport=webdav');
  // 全部历史条目都应携带 channel
  for (const e of entries) assert.ok(e.transport === 'git' || e.transport === 'webdav', `历史必须带 transport: ${JSON.stringify(e)}`);
});

test('runOnce: 缺省远端检测复用本轮列表（一轮至多一次远端 list，不再白跑一次网络往返）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const metas: SyncSnapshotMeta[] = [{
    id: 'sync-001',
    createdAt: '2026-08-16T12:00:00.000Z',
    sections: {},
    manifest: {
      schemaVersion: 3, dshVersion: '0.0.0', platform: 'win32',
      sectionIds: [], containsSecrets: false, encrypted: false,
    },
  }];
  let listCalls = 0;
  let seenListed: unknown = 'not-called';
  const engine = {
    listSnapshots: async () => { listCalls += 1; return metas; },
    hasNewRemoteSnapshot: async (listed?: unknown) => { seenListed = listed; return false; },
    hasLocalChanges: async () => false,
  };
  const { scheduler } = makeScheduler({ cfg, engine, history: [] });
  await scheduler.runOnce('git');
  assert.equal(listCalls, 1, '查加密快照已 list 过一次 → 检测必须复用，不得再 list');
  assert.equal(seenListed, metas, '本轮列表要按引用原样透传给检测');
});

test('runOnce: 列表拿不到（网络失败）时检测回退自己 list，行为与改造前一致', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  let detectCalls = 0;
  let seenListed: unknown = 'not-called';
  const engine = {
    listSnapshots: async () => { throw new Error('network down'); },
    hasNewRemoteSnapshot: async (listed?: unknown) => { detectCalls += 1; seenListed = listed; return false; },
    hasLocalChanges: async () => false,
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(detectCalls, 1, '列表失败不阻断检测');
  assert.equal(seenListed, undefined, '没有可用列表 → 传 undefined，让引擎自己 list');
  assert.equal(result.status, 'success');
  assert.equal(result.skipReason, 'upToDate');
  assert.equal(getEntries().length, 1);
});

test('runOnce: 未配置仓库 → skipped(unconfigured)，写历史但不计失败', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp',
    host: { log: nullLogger() },
    makeSyncEngine: () => ({} as SyncEngine),
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(1_000_000_000_000),
    readConfig: async () => cfg,
    writeConfig: async () => {},
    readSyncConfigFn: async () => null,
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
  });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'skipped');
  assert.equal(result.skipReason, 'unconfigured');
  assert.equal(result.consecutiveFailures, 0, '未配置不累计失败');
});

test('runOnce: webdav 已配置（webdav.url 非空）→ 不判 unconfigured，正常走 merge（按通道判定）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const engine = {
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'skip']]),
    hasLocalChanges: async () => false,
  };
  const syncCfg: SyncConfig = { schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/remote.php/dav/files/u' } };
  const { scheduler } = makeScheduler({ cfg, engine, history: [], syncCfg });
  const result = await scheduler.runOnce('webdav');
  assert.equal(result.status, 'success', 'webdav 已配置应进入合并流程');
  assert.equal(result.skipReason, 'unchanged', '空变更 → pull/unchanged');
});

test('runOnce: webdav 未配置（webdav.url 缺）→ skipped(unconfigured)，不计失败', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 1 };
  const syncCfg: SyncConfig = { schemaVersion: 2, transport: 'webdav', webdav: { url: '' } };
  const { scheduler, getConfig } = makeScheduler({ cfg, engine: {}, history: [], syncCfg });
  const result = await scheduler.runOnce('webdav');
  assert.equal(result.status, 'skipped');
  assert.equal(result.skipReason, 'unconfigured');
  // issue #79：连续失败计数只统计「真的失败」——未配置属跳过，必须归零（此前保持 1，
  // 面板于是长期显示「连续失败 N 次」，把用户引向网络排查）
  assert.equal(result.consecutiveFailures, 0, '未配置不算失败 → 计数归零');
  assert.equal(getConfig().consecutiveFailures, 0);
});

test('syncIsConfigured: git 看 git.repoUrl、webdav 看 webdav.url；null 未配置', () => {
  assert.equal(syncIsConfigured({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } }), true);
  assert.equal(syncIsConfigured({ schemaVersion: 2, transport: 'git', git: { repoUrl: '' } }), false, 'git 缺 repoUrl → 未配置');
  assert.equal(syncIsConfigured({ schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com' } }), true);
  assert.equal(syncIsConfigured({ schemaVersion: 2, transport: 'webdav', webdav: { url: '' } }), false, 'webdav 缺 url → 未配置');
  assert.equal(syncIsConfigured(null), false);
});

test('runOnce: merge 抛错 → failed，连续失败计数 +1', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 2 };
  const engine = { merge: async () => { throw new Error('network down'); } };
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'failed');
  assert.equal(result.consecutiveFailures, 3, '连续失败 2→3');
  assert.equal(getConfig().consecutiveFailures, 3);
  assert.ok(getEntries().some((e) => e.status === 'failed'), '写入失败历史');
});

test('SYN-05：缺省策略 = ask —— 冲突只挡下行，绝不 force 覆盖远端（首轮同样强制 ask）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 1 };
  const applyCalls: string[] = [];
  const pushCalls: Array<{ force?: boolean } | undefined> = [];
  const engine = {
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'conflict']]),
    applyMergePlan: async () => {
      applyCalls.push('apply');
      return { ok: true, applied: [] as never[], restoreId: 'r1', rolledBack: false, review: [], warnings: [] };
    },
    push: async (opts?: { force?: boolean }) => {
      pushCalls.push(opts);
      return { ok: true, snapshotId: 'snap-up', sections: [] as never, warnings: [] };
    },
  };
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'partial', '上行成功 + 下行待裁决 → partial');
  assert.equal(result.skipReason, 'conflict', '缺省绝不宣称「本机已覆盖远端」');
  assert.deepEqual(result.conflictedSections, ['settings']);
  assert.equal(result.pushedSnapshotId, 'snap-up', '本机快照仍有上行出口（issue #79 主诉）');
  assert.equal(applyCalls.length, 0, '冲突绝不写本机配置');
  assert.equal(pushCalls.length, 1, '纯上行不被冲突连坐');
  assert.equal(pushCalls[0]?.force, undefined, '缺省 ask 一律不得带 force（绝不覆盖远端最新）');
  assert.equal(result.forced, undefined, '缺省就是 ask：不算「用户选择被推翻」，不标 forced');
  assert.equal(result.consecutiveFailures, 0, '冲突跳过不是失败 → 计数归零');
  assert.equal(getConfig().lastRunSkipReason, 'conflict', '跳过原因落到状态（界面按码取字典）');
  assert.equal(getConfig().lastRunSkipCount, 1);
  assert.ok(getEntries().some((e) => e.status === 'partial' && e.skipReason === 'conflict'), '写入 partial 历史');

  assert.ok(getEntries().some((e) => e.pushedSnapshotId === 'snap-up'), '历史带上行快照 id');
});

test('SYN-05：显式 local + 首轮 → 降级 ask 且 forced=true（历史留痕）', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    conflictPolicy: 'local',
  };
  const pushCalls: Array<{ force?: boolean } | undefined> = [];
  const engine = {
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'conflict']]),
    push: async (opts?: { force?: boolean }) => {
      pushCalls.push(opts);
      return { ok: true, snapshotId: 'snap-up', sections: [] as never, warnings: [] };
    },
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(pushCalls[0]?.force, undefined, '首轮 = 高危时刻：显式 local 也不得 force');
  assert.equal(result.skipReason, 'conflict');
  assert.equal(result.forced, true, '用户选过 local 但被降级 → 必须标 forced');
  const forcedEntries = getEntries().filter(
    (e) => (e as AutosyncHistoryEntry & { forced?: boolean }).forced === true,
  );
  assert.equal(forcedEntries.length, 1, '历史同步留痕（界面能说清「这次没按你的设置走」）');
});

test('SYN-05：远端有新快照（非首轮）+ 显式 local → 仍强制 ask，不覆盖远端最新', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    conflictPolicy: 'local', lastRunAt: '2026-11-01T10:00:00.000Z',
  };
  const pushCalls: Array<{ force?: boolean } | undefined> = [];
  const engine = {
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'conflict']]),
    push: async (opts?: { force?: boolean }) => {
      pushCalls.push(opts);
      return { ok: true, snapshotId: 'snap-up', sections: [] as never, warnings: [] };
    },
  };
  const { scheduler } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(pushCalls[0]?.force, undefined, '远端有新快照 = 高危时刻，即使用户选过 local 也不得 force');
  assert.equal(result.skipReason, 'conflict');
  assert.equal(result.forced, true, '强制降级必须可见');
});

test('SYN-05：非首轮 + 远端无新快照 + 显式 local → 尊重用户选择（force 语义保留）', () => {
  // 冲突只可能随「远端有新快照」出现，因此调度层实际上不会走到 force；
  // 这条断言钉住判定函数本身：显式 local 且非高危时刻 → force 仍为 true（策略没被单方面删除）。
  const decision = resolveConflictPushPolicy({
    configuredPolicy: 'local', firstRun: false, remoteNew: false, conflicted: 1,
  });
  assert.equal(decision.policy, 'local');
  assert.equal(decision.force, true);
  assert.equal(decision.forcedAsk, false);
});

test('SYN-05（#146 F9）：显式 local 且本轮无新冲突，但磁盘上还有待裁决 → 照样 force', () => {
  const decision = resolveConflictPushPolicy({
    configuredPolicy: 'local', firstRun: false, remoteNew: false, conflicted: 0, held: 3,
  });
  assert.equal(decision.force, true, 'local 是长期决定：存量待裁决不能永远等一个不会再来的「本轮冲突」');
  assert.equal(decision.forcedAsk, false);
});

test('SYN-05（#146 F9）：存量待裁决也过不了「首轮 / 远端有新快照」两道高危闸', () => {
  for (const args of [
    { firstRun: true, remoteNew: false },
    { firstRun: false, remoteNew: true },
  ]) {
    const decision = resolveConflictPushPolicy({
      configuredPolicy: 'local', conflicted: 0, held: 3, ...args,
    });
    assert.equal(decision.force, false, '高危时刻绝不因存量就覆盖远端最新');
    assert.equal(decision.forcedAsk, true, '降级必须留痕');
  }
});

test('SYN-05（#146 F9）：ask 策略不因存量待裁决而 force（只有显式 local 才覆盖远端）', () => {
  const decision = resolveConflictPushPolicy({
    configuredPolicy: 'ask', firstRun: false, remoteNew: false, conflicted: 0, held: 3,
  });
  assert.equal(decision.force, false);
  assert.equal(decision.forcedAsk, false);
});

test('SYN-05（#146 F9）：显式 local + 只剩磁盘存量 → 真的推上去，并逐条记「本机已覆盖远端」', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    conflictPolicy: 'local', lastRunAt: '2026-11-01T10:00:00.000Z',
  };
  const pushCalls: Array<{ force?: boolean; skipSections?: readonly SectionId[] } | undefined> = [];
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => true,
    push: async (opts?: { force?: boolean; skipSections?: readonly SectionId[] }) => {
      pushCalls.push(opts);
      return { ok: true, snapshotId: 'snap-up', sections: ['plugins' as SectionId], warnings: [] };
    },
  };
  const { scheduler, getEntries, getConfig } = makeScheduler({
    cfg, engine, history: [], pendingMerge: ['plugins'],
  });
  const result = await scheduler.runOnce('git');
  assert.equal(pushCalls.length, 1, '存量待裁决不能把这一轮变成「什么都不做」');
  assert.equal(pushCalls[0]?.force, true, '用户的 local 必须真的消解存量');
  assert.deepEqual(pushCalls[0]?.skipSections, [], 'force = 整段覆盖：不再扣任何分区');
  assert.equal(result.status, 'partial', '覆盖了远端就不能报成干净的成功');
  assert.equal(result.skipReason, 'conflict-kept-local');
  assert.deepEqual(result.conflictedSections, ['plugins'], '台账必须点名被「本机优先」消解的分区');
  assert.equal(getConfig().lastRunSkipReason, 'conflict-kept-local');
  assert.ok(
    getEntries().some((e) => e.skipReason === 'conflict-kept-local' && e.status === 'partial'),
    '历史同样留痕（界面按码取字典）',
  );
});

test('issue #79 + conflictPolicy=ask：冲突只挡下行，绝不强推覆盖远端（partial + skipped 码 conflict）', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 1,
    conflictPolicy: 'ask',
  };
  const applyCalls: string[] = [];
  const pushCalls: Array<{ force?: boolean } | undefined> = [];
  const engine = {
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'conflict']]),
    applyMergePlan: async () => {
      applyCalls.push('apply');
      return { ok: true, applied: [] as never[], restoreId: 'r1', rolledBack: false, review: [], warnings: [] };
    },
    push: async (opts?: { force?: boolean }) => {
      pushCalls.push(opts);
      return { ok: true, snapshotId: 'snap-up', sections: [] as never, warnings: [] };
    },
  };
  const { scheduler, getConfig } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'partial');
  assert.equal(result.skipReason, 'conflict', 'ask 策略保留「待裁决」语义');
  assert.equal(pushCalls[0]?.force, undefined, 'ask 策略绝不 force 覆盖远端');
  assert.equal(applyCalls.length, 0, '冲突绝不写本机配置');
  assert.equal(getConfig().lastRunSkipReason, 'conflict');
});

test('issue #79：冲突且本机无改动（非 startup）→ skipped(conflict) 且不带 push', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const pushCalls: string[] = [];
  const engine = {
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'conflict']]),
    push: async () => { pushCalls.push('push'); return { ok: true, snapshotId: 'x', sections: [] as never, warnings: [] }; },
  };
  const { scheduler, getConfig } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'skipped');
  assert.equal(result.skipReason, 'conflict');
  assert.equal(pushCalls.length, 0, '本地无改动不上传');
  assert.equal(getConfig().lastRunMessage ?? '', '', '本轮跳过不得残留上一轮的错误文案');
  assert.equal(getConfig().lastRunSkipReason, 'conflict');
});

test('issue #79：本轮成功必须清掉上一轮的错误文案与跳过码（陈旧信息不再挂面板）', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 2,
    lastRunMessage: 'git pull 失败: ssh: connect to host 192.168.10.x port 2222: Connection timed out',
    lastRunSkipReason: 'mutation-locked',
    lastRunSkipCount: 7,
  };
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => true,
    push: async () => ({ ok: true, snapshotId: 'snap-clean', sections: [] as never, warnings: [] }),
  };
  const { scheduler, getConfig } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'success');
  const saved = getConfig();
  assert.equal(saved.lastRunMessage, '', '成功即清空旧错误文案');
  assert.equal(saved.lastRunSkipReason, undefined, '成功即清空旧跳过码');
  assert.equal(saved.lastRunSkipCount, undefined);
  assert.equal(saved.consecutiveFailures, 0, '成功归零连续失败');
});

test('push 被远端推进检测拒绝（conflict）→ skipped(conflict) 而非 failed；不累加连续失败、历史留下引擎说明', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 2 };
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => true,
    push: async () => ({
      ok: false, snapshotId: '', sections: [] as never, warnings: [],
      conflict: true,
      message: '远端最新快照 sync-other 与本地基线 sync-base 不一致：本次推送未执行',
    }),
  };
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'skipped', '有冲突待处理 ≠ 同步坏了');
  assert.equal(result.skipReason, 'conflict');
  assert.equal(result.consecutiveFailures, 0, '冲突跳过不计失败（否则会误发「连续失败」通知）');
  assert.ok((result.error ?? '').includes('sync-other'), '必须把引擎的说明带给用户: ' + (result.error ?? ''));
  assert.equal(getConfig().lastRunStatus, 'skipped');
  assert.equal(getConfig().lastRunSkipReason, 'conflict');
  assert.ok(
    getEntries().some((e) => e.status === 'skipped' && e.skipReason === 'conflict' && (e.error ?? '').includes('sync-other')),
    '历史里必须能看出「有远端冲突待合并」',
  );
});

test('0.4.1 自愈：push 收养了本机残留基线（adoptedBase）→ success + 跳过码 baseline-adopted（面板能看见基线自己动过）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 3 };
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => true,
    push: async () => ({
      ok: true, snapshotId: 'snap-healed', sections: [] as never,
      warnings: ['远端最新快照 sync-001 是本机上次推送的：已收养为基线'],
      adoptedBase: 'sync-001',
    }),
  };
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'success', '收养后照常推送 = 成功，不是跳过也不是失败');
  assert.equal(result.skipReason, 'baseline-adopted', '要有独立跳过码，否则既有的「跳过」看不出为什么');
  assert.equal(result.consecutiveFailures, 0, '自愈成功即归零连续失败');
  assert.equal(getConfig().lastRunSkipReason, 'baseline-adopted');
  assert.ok(
    getEntries().some((e) => e.status === 'success' && e.skipReason === 'baseline-adopted'),
    '历史必须留痕：不然用户看到基线跳变却查不到原因',
  );
});

test('runOnce: 无冲突且无变化 → success(pull,unchanged)，不上传（本地也无改动）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const engine = {
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'skip']]),
    hasLocalChanges: async () => false,
  };
  const { scheduler } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'success');
  assert.equal(result.direction, 'pull');
  assert.equal(result.skipReason, 'unchanged');
});

test('runOnce: 完整双向 → 无冲突合并写本地 + push', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const applyCalls: string[] = [];
  const engine = {
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async () => { applyCalls.push('apply'); return { ok: true, applied: ['settings'], restoreId: 'r1', rolledBack: false, review: [], warnings: [] }; },
    push: async () => ({ ok: true, snapshotId: 'snap-push', sections: ['settings'] as never, warnings: [] }),
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'success');
  assert.equal(result.direction, 'both');
  assert.deepEqual(result.appliedSections, ['settings']);
  assert.equal(result.pushedSnapshotId, 'snap-push');
  assert.equal(applyCalls.length, 1);
  assert.ok(getEntries().some((e) => e.status === 'success' && e.direction === 'both'), '写入双向成功历史');
});

test('#146（follow-up）：引擎回 skipped:all-conflicted → 台账不得记成「上传·成功」', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const heldPush = async (): Promise<Partial<import('./sync-engine.ts').SyncPushReport>> => ({
    ok: true, snapshotId: '', sections: [] as never,
    skipped: 'all-conflicted',
    warnings: ['待裁决冲突未处理：plugins'],
    message: '待裁决冲突未处理：plugins',
  });
  // ① 下行有落地、上行一个分区都没推 → partial，原因写 all-conflicted，引擎告警必须上屏
  const engine1 = {
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async () => ({ ok: true, applied: ['settings'], restoreId: 'r1', rolledBack: false, review: [], warnings: [] }),
    push: heldPush as never,
  };
  const a = makeScheduler({ cfg, engine: engine1, history: [] });
  const partial = await a.scheduler.runOnce('git');
  assert.equal(partial.status, 'partial', '被扣下不是成功：用户会从 success 得出「两端一样了」');
  assert.equal(partial.skipReason, 'all-conflicted');
  assert.equal(partial.pushedSnapshotId, undefined, '没推任何东西就不许带快照 id');
  assert.ok((partial.warnings ?? []).includes('待裁决冲突未处理：plugins'), '扣下说明必须进结果（绝不静默少推）');
  const entry1 = a.getEntries().at(-1);
  assert.equal(entry1?.skipReason, 'all-conflicted', '历史条目同样要带原因，界面才说得清');
  assert.ok((entry1?.warnings ?? []).length > 0, '历史条目也要留告警');

  // ② 下行也没落地（applied 为空）→ 「成功但跳过」，与失败的区分必须保留
  const engine2 = {
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async () => ({ ok: true, applied: [], restoreId: 'r1', rolledBack: false, review: [], warnings: [] }),
    push: heldPush as never,
  };
  const b = makeScheduler({ cfg, engine: engine2, history: [] });
  const skipped = await b.scheduler.runOnce('git');
  assert.equal(skipped.status, 'skipped', '一个分区都没上行 = 成功但跳过（不是 failed，也不是 success）');
  assert.equal(skipped.skipReason, 'all-conflicted');
});
test('runOnce: startup 变体（本地无改动）→ 只做 pull 合并，不上传', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const pushCalls: string[] = [];
  const engine = {
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async () => ({ ok: true, applied: ['settings'], restoreId: 'r1', rolledBack: false, review: [], warnings: [] }),
    push: async () => { pushCalls.push('push'); return { ok: true, snapshotId: 'x', sections: [] as never, warnings: [] }; },
  };
  const { scheduler } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git', { startup: true });
  assert.equal(result.direction, 'pull', '本地无改动时不上传');
  assert.equal(pushCalls.length, 0, '本地无改动不调用 push');
});

test('Group B(a): remote-poll upToDate 只刷 lastRunAt 不刷 lastSuccessAt；重启仍跑启动轮', async () => {
  const MIN = 60_000;
  let nowMs = Date.parse('2026-11-18T12:00:00.000Z');
  let gitCfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 5 * MIN, consecutiveFailures: 0, realtime: false,
    lastSuccessAt: new Date(nowMs - 10 * MIN).toISOString(),
  };
  let mergeCount = 0;
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => { mergeCount += 1; return makeMergePlan([]); },
  };
  const s1 = new AutoSyncScheduler({
    syncDir: '/tmp/b-a1',
    host: { log: nullLogger() },
    makeSyncEngine: () => engine as unknown as SyncEngine,
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(nowMs),
    readConfig: async (ch) => (ch === 'git' ? gitCfg : { enabled: false, interval: '30m', startupMinIntervalMs: 5 * MIN, consecutiveFailures: 0, realtime: false }),
    writeConfig: async (ch, c) => { if (ch === 'git') gitCfg = c; },
    readSyncConfigFn: async () => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } }),
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
  });
  const emptyPoll = await s1.runOnce('git', { reason: 'remote-poll' });
  assert.equal(emptyPoll.skipReason, 'upToDate');
  assert.equal(gitCfg.lastRunAt, new Date(nowMs).toISOString(), 'lastRunAt 必须记录上次检查时间');
  assert.equal(gitCfg.lastSuccessAt, new Date(nowMs - 10 * MIN).toISOString(), 'upToDate 空轮不得刷新 lastSuccessAt');

  // 1 分钟后重启宿主（远低于 5 分钟 startupMinIntervalMs，但距 lastSuccessAt 已超 11 分钟）
  nowMs += 60_000;
  let startupRan = false;
  const startupTimers: Array<{ fn: () => void; ms: number }> = [];
  const s2 = new AutoSyncScheduler({
    syncDir: '/tmp/b-a2',
    host: { log: nullLogger() },
    makeSyncEngine: () => ({
      hasNewRemoteSnapshot: async () => { startupRan = true; return false; },
      hasLocalChanges: async () => false,
      merge: async (): Promise<MergePlan> => { mergeCount += 1; return makeMergePlan([]); },
    }) as unknown as SyncEngine,
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(nowMs),
    readConfig: async (ch) => (ch === 'git' ? gitCfg : { enabled: false, interval: '30m', startupMinIntervalMs: 5 * MIN, consecutiveFailures: 0, realtime: false }),
    writeConfig: async (ch, c) => { if (ch === 'git') gitCfg = c; },
    readSyncConfigFn: async () => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } }),
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
    setTimer: (fn, ms) => {
      startupTimers.push({ fn, ms });
      return startupTimers.length as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: () => {},
  });
  s2.start();
  const startupTimer = startupTimers.find((t) => t.ms === STARTUP_DELAY_MS);
  assert.ok(startupTimer !== undefined, 'issue #227：重启后的启动轮延迟 2 分钟触发');
  startupTimer.fn();
  await new Promise((r) => setTimeout(r, 20));
  s2.stop();
  assert.equal(startupRan, true, '空轮后 1 分钟重启必须仍执行启动检查（按 lastSuccessAt 节流）');
  assert.equal(mergeCount, 0);
});

test('Group B(b): 启动轮 localDirty 时真的 push，且遇冲突仍受 SYN-05 降级 ask（绝不隐式 force）', async () => {
  // 1) 无冲突：启动轮应合并远端后立即上行离线本地改动，并刷新 lastSuccessAt
  const cfgClean: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const pushCalls1: Array<{ force?: boolean } | undefined> = [];
  const engine1 = {
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async () => ({ ok: true, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false, review: [], warnings: [] }),
    push: async (opts?: { force?: boolean }) => {
      pushCalls1.push(opts);
      return { ok: true, snapshotId: 'snap-startup-up', sections: ['settings', 'skills'] as never, warnings: [] };
    },
  };
  const h1 = makeScheduler({ cfg: cfgClean, engine: engine1, history: [] });
  const r1 = await h1.scheduler.runOnce('git', { startup: true, reason: 'startup' });
  assert.equal(r1.status, 'success');
  assert.equal(r1.direction, 'both');
  assert.equal(r1.pushedSnapshotId, 'snap-startup-up');
  assert.equal(pushCalls1.length, 1, '启动轮离线改动必须触发 push');
  assert.equal(pushCalls1[0]?.force, undefined, '绝不隐式 force');
  assert.ok(h1.getConfig().lastSuccessAt, '真实同步成功后必须记录 lastSuccessAt');

  // 2) 冲突 + 显式 local：启动轮仍强制降级 ask（SYN-05 forcedAsk）
  const cfgLocal: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    conflictPolicy: 'local', lastSuccessAt: '2026-11-01T10:00:00.000Z',
  };
  const pushCalls2: Array<{ force?: boolean } | undefined> = [];
  const engine2 = {
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'conflict']]),
    push: async (opts?: { force?: boolean }) => {
      pushCalls2.push(opts);
      return { ok: false, snapshotId: '', sections: [] as never, warnings: [], conflict: true, message: '远端已推进' };
    },
  };
  const h2 = makeScheduler({ cfg: cfgLocal, engine: engine2, history: [] });
  const r2 = await h2.scheduler.runOnce('git', { startup: true, reason: 'startup' });
  assert.equal(pushCalls2.length, 1);
  assert.equal(pushCalls2[0]?.force, undefined, '启动轮遇冲突+remoteNew 时绝不绕过 SYN-05');
  assert.equal(r2.forced, true, '必须记录 forced=true');
  assert.equal(r2.skipReason, 'conflict');
  assert.equal(h2.getConfig().lastSuccessAt, '2026-11-01T10:00:00.000Z', '冲突跳过不得刷新 lastSuccessAt');
});

test('runOnce: 连续两次执行不再 skip(conflict)（run 完成收尾）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const engine = {
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async () => ({ ok: true, applied: ['settings'], restoreId: 'r1', rolledBack: false, review: [], warnings: [] }),
    push: async () => ({ ok: true, snapshotId: 's1', sections: ['settings'] as never, warnings: [] }),
  };
  const { scheduler, runs } = makeScheduler({ cfg, engine, history: [] });
  const first = await scheduler.runOnce('git');
  assert.equal(first.status, 'success', '首次执行成功');
  assert.equal(runs.listActive().filter((r) => r.kind === 'autosync').length, 0, '执行后 registry 无滞留 autosync running 记录');
  const second = await scheduler.runOnce('git');
  assert.equal(second.status, 'success', '第二次执行不再被同 kind 注册冲突拦截');
  assert.equal(second.direction, 'both');
  assert.equal(runs.listActive().filter((r) => r.kind === 'autosync').length, 0);
});

test('runOnce: 远端无新快照且本地无改动 → success(upToDate)，不 merge 不 push', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const mergeCalls: string[] = [];
  const pushCalls: string[] = [];
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => false,
    merge: async () => { mergeCalls.push('merge'); return makeMergePlan([]); },
    push: async () => { pushCalls.push('push'); return { ok: true, snapshotId: 's', sections: [] as never, warnings: [] }; },
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'success');
  assert.equal(result.direction, 'none');
  assert.equal(result.skipReason, 'upToDate');
  assert.equal(mergeCalls.length, 0, '远端无新生不拉取');
  assert.equal(pushCalls.length, 0, '本地无改动不上传');
  assert.ok(getEntries().some((e) => e.skipReason === 'upToDate'), '写入 upToDate 历史');
});

test('runOnce: 远端无新快照但本地有改动 → 只 push 不拉取（direction=push）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const mergeCalls: string[] = [];
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => true,
    merge: async () => { mergeCalls.push('merge'); return makeMergePlan([]); },
    push: async () => ({ ok: true, snapshotId: 'snap-local', sections: ['settings'] as never, warnings: [] }),
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'success');
  assert.equal(result.direction, 'push', '远端无新生只上传本地改动');
  assert.equal(result.pushedSnapshotId, 'snap-local');
  assert.equal(mergeCalls.length, 0, '远端无新生不执行 merge/拉取');
  assert.ok(getEntries().some((e) => e.status === 'success' && e.direction === 'push'), '写入 push 历史');
});

test('runOnce: 远端有新快照但本地无改动 → 只 pull 合并，不 push', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const pushCalls: string[] = [];
  const engine = {
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async () => ({ ok: true, applied: ['settings'], restoreId: 'r1', rolledBack: false, review: [], warnings: [] }),
    push: async () => { pushCalls.push('push'); return { ok: true, snapshotId: 'x', sections: [] as never, warnings: [] }; },
  };
  const { scheduler } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'success');
  assert.equal(result.direction, 'pull', '本地无改动不上传，只拉取合并');
  assert.deepEqual(result.appliedSections, ['settings']);
  assert.equal(pushCalls.length, 0, '本地无改动不 push');
});

// ---------- issue #136：下行扣下叶级冲突 → 终态绝不 success，且事实进结果与历史 ----------

test('runOnce(#136)：叶级冲突被扣下 + 推送成功 → partial(conflict)，其余分区照常应用', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const engine = {
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: true,
      applied: ['settings'] as never,
      restoreId: 'r1',
      rolledBack: false,
      review: [{
        id: 'patch:line-a', sectionId: 'plugins' as never, kind: 'key' as const,
        description: 'patch 行 line-a 与本机不同（叶级冲突）',
      }],
      warnings: ['有 1 个叶级冲突未裁决（分区：plugins）：这些项保持本机原值、未写入，其余内容已应用'],
    }),
    push: async () => ({ ok: true, snapshotId: 'snap-136', sections: ['settings'] as never, warnings: [] }),
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  assert.notEqual(result.status, 'success', '#136：下行扣下了叶级冲突，终态绝不能写成「成功且零告警」');
  assert.equal(result.status, 'partial');
  assert.equal(result.skipReason, 'conflict', '跳过码要说明是冲突待处理，而不是 normal');
  assert.deepEqual(result.appliedSections, ['settings'], '其余分区照常应用');
  assert.deepEqual(result.heldSections, ['plugins'], '被扣下的分区必须单独可见');
  assert.ok(result.conflictedSections?.includes('plugins'), '待处理分区里也要列出它（面板据此提示）');
  assert.equal(result.warnings?.length, 1, '告警必须透传到结果');
  assert.ok(result.warnings?.[0]?.includes('叶级冲突'), `告警要说清扣下原因: ${result.warnings?.[0]}`);

  const entry = getEntries().find((e) => e.status === 'partial');
  assert.ok(entry, '历史必须留 partial（否则重启后查不到这轮为什么不算成功）');
  assert.deepEqual(entry?.heldSections, ['plugins']);
  assert.equal(entry?.warnings?.length, 1);
  assert.equal(entry?.skipReason, 'conflict');
});

test('runOnce(#136)：纯下行（不上传）扣下叶级冲突 → partial(conflict)，不报 success', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const engine = {
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: true,
      applied: ['settings'] as never,
      restoreId: 'r1',
      rolledBack: false,
      review: [{
        id: 'patch:line-a', sectionId: 'plugins' as never, kind: 'key' as const,
        description: 'patch 行 line-a 与本机不同（叶级冲突）',
      }],
      warnings: ['有 1 个叶级冲突未裁决（分区：plugins）：这些项保持本机原值、未写入，其余内容已应用'],
    }),
    push: async () => { throw new Error('本地无改动 + startup 变体不应上传'); },
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git', { startup: true });

  assert.equal(result.status, 'partial', '纯下行同样不得写成 success');
  assert.equal(result.direction, 'pull');
  assert.equal(result.skipReason, 'conflict');
  assert.deepEqual(result.heldSections, ['plugins']);
  assert.deepEqual(result.appliedSections, ['settings']);
  assert.ok(getEntries().some((e) => e.status === 'partial' && e.direction === 'pull'), '历史留 partial');
});

test('runOnce(#136)：只有下行告警、没有叶级冲突 → partial(warning)，不冒充 conflict', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const engine = {
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: true,
      applied: ['settings'] as never,
      restoreId: 'r1',
      rolledBack: false,
      // 无 review 项 ⇒ 没有被扣下的叶级冲突；只有一条与冲突无关的下行告警
      review: [],
      warnings: ['插件 foo 安装失败：registry 不可达（其余内容已应用）'],
    }),
    push: async () => ({ ok: true, snapshotId: 'snap-warn', sections: ['settings'] as never, warnings: [] }),
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  assert.equal(result.status, 'partial', '下行有内容没落地，终态不能写 success');
  assert.equal(result.skipReason, 'warning', '告警不是冲突，不得借用 conflict 跳过码');
  assert.equal(result.conflictedSections, undefined, '没有叶级冲突就不得虚增待处理分区');
  assert.equal(result.heldSections, undefined);
  assert.equal(result.warnings?.length, 1, '告警本身仍要透传到结果');

  const entry = getEntries().find((e) => e.status === 'partial');
  assert.equal(entry?.skipReason, 'warning', '历史同样记 warning（重启后仍能看懂）');
  assert.equal(entry?.conflictedSections, undefined);
});

// ---------- 需求 2（S2）：rollbackOnError=false → 部分落地不中断，失败分区扣下、其余照常上行 ----------

test('S2-T1: rollbackOnError=false + 部分落地 → partial，其余分区照常 push，失败信息进 result 与历史', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 1,
    rollbackOnError: false,
  };
  const pushCalls: string[] = [];
  const applyOpts: Array<{ rollbackOnError?: boolean } | undefined> = [];
  const engine = {
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async (_plan: unknown, opts?: { rollbackOnError?: boolean }) => {
      applyOpts.push(opts);
      return {
        ok: false, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false,
        review: [], warnings: ['boom'],
        unlandedSections: ['plugins'] as never,
      };
    },
    push: async () => {
      pushCalls.push('push');
      return { ok: true, snapshotId: 'snap-partial', sections: ['settings'] as never, warnings: [] };
    },
  };
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  assert.equal(applyOpts[0]?.rollbackOnError, false, 'rollbackOnError 必须透传到引擎（false = 分区级部分落地）');
  assert.equal(result.status, 'partial', '部分落地是失败信号，不得写 success');
  assert.equal(result.consecutiveFailures, 2, '连续失败计数必须递增（cfg 1 → 2）');
  assert.equal(result.error, 'boom', '失败信息必须进结果（UI 据此显示原因）');
  assert.deepEqual(result.appliedSections, ['settings'], '干净落地的分区照常上报');
  assert.equal(pushCalls.length, 1, '部分落地不中断：上行必须真的发生');
  assert.equal(result.pushedSnapshotId, 'snap-partial');
  assert.equal(getConfig().consecutiveFailures, 2, '落盘配置同样递增');
  assert.equal(getConfig().lastRunStatus, 'partial');
  assert.equal(getConfig().lastRunMessage, 'boom');
  assert.equal(getEntries().length, 1, '全轮只允许一条历史（partial 不额外写一条失败记录）');
  assert.equal(getEntries()[0]?.status, 'partial');
  assert.equal(getEntries()[0]?.error, 'boom');
  assert.equal(getEntries()[0]?.failureCountAtRun, 2);
});

test('S2-T2: 一个分区都没落地 → 仍按 failed 收尾，绝不 push', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 1,
    rollbackOnError: false,
  };
  const pushCalls: string[] = [];
  const engine = {
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: false, applied: [] as never, restoreId: 'r1', rolledBack: false,
      review: [], warnings: ['boom'],
      unlandedSections: ['plugins'] as never,
    }),
    push: async () => {
      pushCalls.push('push');
      return { ok: true, snapshotId: 'x', sections: [] as never, warnings: [] };
    },
  };
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  assert.equal(result.status, 'failed', '零分区落地 = 什么都没写，不能报成功并上行');
  assert.equal(result.consecutiveFailures, 2);
  assert.equal(result.error, 'boom');
  assert.equal(pushCalls.length, 0, '下行全失败时不得上行');
  assert.equal(getConfig().consecutiveFailures, 2);
  assert.equal(getEntries().length, 1, '仍只写一条 failed 历史');
  assert.equal(getEntries()[0]?.status, 'failed');
  assert.equal(getEntries()[0]?.failureCountAtRun, 2);
});

test('S2-T3: 缺省 rollbackOnError（undefined）→ 与改造前逐字一致：failed + 整体回滚 + 不 push', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
  };
  const pushCalls: string[] = [];
  const applyOpts: Array<{ rollbackOnError?: boolean } | undefined> = [];
  const engine = {
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async (_plan: unknown, opts?: { rollbackOnError?: boolean }) => {
      applyOpts.push(opts);
      return { ok: false, applied: [] as never, restoreId: 'r1', rolledBack: true, review: [], warnings: ['boom'] };
    },
    push: async () => {
      pushCalls.push('push');
      return { ok: true, snapshotId: 'x', sections: [] as never, warnings: [] };
    },
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  assert.equal(applyOpts[0]?.rollbackOnError, true, '缺省必须显式传 true = 整体回滚（旧行为）');
  assert.equal(result.status, 'failed');
  assert.equal(result.consecutiveFailures, 1);
  assert.equal(result.error, 'boom');
  assert.equal(pushCalls.length, 0, '整体回滚后绝不 push');
  assert.equal(getEntries().length, 1);
  assert.equal(getEntries()[0]?.status, 'failed');
  assert.equal(getEntries()[0]?.failureCountAtRun, 1);
});

test('S2-T4: cfg.autoApplySections 白名单透传给 classifyMergePlan（名单外分区进 review，不写本地）', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    autoApplySections: ['settings'],
  };
  const appliedIds: string[][] = [];
  const engine = {
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async (plan: { autoApply: Array<{ id: string }> }) => {
      appliedIds.push(plan.autoApply.map((s) => s.id));
      return { ok: true, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false, review: [], warnings: [] };
    },
    push: async () => ({ ok: true, snapshotId: 'snap-whitelist', sections: ['settings'] as never, warnings: [] }),
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  await scheduler.runOnce('git');

  assert.deepEqual(appliedIds[0], ['settings'], '白名单只放行 settings；plugins 必须进 review 而不是自动写本地');
  const entry = getEntries().at(-1);
  assert.ok(entry?.conflictedSections?.includes('plugins'), '名单外分区要作为待确认项可见');
});

test('S2-T5: partial 后 push 撞上远端推进 → 仍为 partial、计数递增、两条原因都在（绝不退成 skipped）', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 1,
    realtime: false, rollbackOnError: false,
  };
  const engine = {
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: false, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false,
      review: [], warnings: ['boom'], unlandedSections: ['plugins'] as never,
    }),
    push: async () => ({
      ok: false, conflict: true, message: 'remote moved', snapshotId: '', sections: [] as never, warnings: [],
    }),
  };
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  assert.notEqual(result.status, 'skipped', '有分区写失败时不得把这一轮报成 skipped');
  assert.equal(result.status, 'partial');
  assert.equal(result.consecutiveFailures, 2, 'push 冲突不得把 apply 失败的计数归零');
  assert.equal(result.error, 'boom; remote moved', '两条原因都要留下（apply 写失败在前，引擎冲突说明在后）');
  assert.equal(getEntries().length, 1);
  const entry = getEntries()[0];
  assert.equal(entry?.status, 'partial');
  assert.equal(entry?.error, 'boom; remote moved');
  assert.equal(entry?.failureCountAtRun, 2);
  assert.equal(getConfig().consecutiveFailures, 2, '落盘计数同样递增（退避与通知据此触发）');
  assert.equal(getConfig().lastRunStatus, 'partial');
  // AS2-1：写失败不是待裁决冲突 —— 跳因必须是 unlanded，且不计入「待确认分区」计数。
  assert.equal(result.skipReason, 'unlanded', '跳因不得落 conflict：写失败的分区没有待裁决项');
  assert.equal(getConfig().lastRunSkipReason, 'unlanded', '落盘跳因同口径');
  assert.equal(getConfig().lastRunSkipCount, undefined, 'unlanded 不是冲突，不得写待确认计数');
  assert.equal(result.conflictedSections, undefined, '未落地分区不得进待处理分区');
  assert.ok(
    (result.warnings ?? []).includes('sync.autosyncUnlandedHeld'),
    '必须说清被扣下的是哪些分区: ' + JSON.stringify(result.warnings),
  );
  assert.ok(
    (entry?.warnings ?? []).includes('sync.autosyncUnlandedHeld'),
    '历史条目同口径',
  );
  assert.equal(
    getConfig().lastRunNextRetryAt,
    computeNextRetryIso(1_000_000_000_000, 30 * 60_000, 2),
    'CF=2 的退避时间必须算出来（partial 也进退避）',
  );
});

test('S2-T6: 纯硬失败只带 ineffective 行级原因 → applyError 取 sectionId + message，不退化成通用常量', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    rollbackOnError: false,
  };
  const engine = {
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: false, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false,
      review: [], warnings: [], unlandedSections: ['plugins'] as never,
      ineffective: [{ itemId: 'plugins:install:demo', adapter: 'plugins', sectionId: 'plugins', message: 'boom' }] as never,
    }),
    push: async () => ({ ok: true, snapshotId: 'snap-ineffective', sections: ['settings'] as never, warnings: [] }),
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  assert.equal(result.status, 'partial');
  assert.equal(result.error, 'plugins: boom', '失败原因必须带分区与原始 message，不能是通用常量');
  assert.equal(getEntries()[0]?.error, 'plugins: boom', '历史里同样能看到分区级原因');
  assert.equal(getEntries()[0]?.status, 'partial');
});

test('S2-T7: 无本地改动 + 部分落地 → pull-only 收尾仍是 partial，失败信息进历史且不上行', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    realtime: false, rollbackOnError: false,
  };
  const pushCalls: string[] = [];
  const engine = {
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: false, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false,
      review: [], warnings: [], unlandedSections: ['plugins'] as never,
      ineffective: [{ itemId: 'plugins:install:demo', adapter: 'plugins', sectionId: 'plugins', message: 'boom' }] as never,
    }),
    push: async () => {
      pushCalls.push('push');
      return { ok: true, snapshotId: 'x', sections: [] as never, warnings: [] };
    },
  };
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  assert.equal(result.status, 'partial', '有分区写失败时 pull-only 收尾不得写 success');
  assert.equal(result.consecutiveFailures, 1);
  assert.equal(result.error, 'plugins: boom');
  assert.equal(getConfig().lastRunStatus, 'partial');
  assert.equal(getEntries().length, 1, '全轮只写一条历史');
  assert.equal(getEntries()[0]?.status, 'partial');
  assert.ok(getEntries()[0]?.error, '历史必须带失败原因');
  assert.equal(pushCalls.length, 0, '本地无改动时不上行');
});

test('S2-T8: pull-only 的 partial 同步排退避（lastRunNextRetryAt = computeNextRetryIso(now, 基准, 1)）', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    realtime: false, rollbackOnError: false,
  };
  const engine = {
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: false, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false,
      review: [], warnings: ['boom'], unlandedSections: ['plugins'] as never,
    }),
    push: async () => ({ ok: true, snapshotId: 'x', sections: [] as never, warnings: [] }),
  };
  const { scheduler, getConfig } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  assert.equal(result.status, 'partial');
  // makeScheduler 的 now 固定为 1_000_000_000_000；realtime:false ⇒ 基准 = interval(30m)。
  const expected = computeNextRetryIso(1_000_000_000_000, 30 * 60_000, 1);
  assert.equal(getConfig().lastRunNextRetryAt, expected, 'partial 也必须写退避时间（否则按正常间隔无限重跑）');
});

test('S2-T9: partial 后 push 成功 → 未落地分区不上行、跳因落 unlanded、历史一条、退避照排', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 1,
    realtime: false, rollbackOnError: false,
  };
  const pushCalls: Array<{ skipSections?: readonly SectionId[] }> = [];
  const engine = {
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: false, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false,
      review: [], warnings: [], unlandedSections: ['plugins'] as never,
      ineffective: [{ itemId: 'plugins:install:demo', adapter: 'plugins', sectionId: 'plugins', message: 'boom' }] as never,
    }),
    push: async (opts?: { skipSections?: readonly SectionId[] }) => {
      pushCalls.push(opts ?? {});
      return { ok: true, snapshotId: 'snap-partial', sections: ['settings'] as never, warnings: [] };
    },
  };
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  assert.equal(result.status, 'partial', '有分区写失败时上行成功也不得报 success');
  assert.equal(result.skipReason, 'unlanded', '跳因必须是 unlanded（写失败不是待裁决冲突）');
  assert.equal(result.consecutiveFailures, 2);
  assert.equal(result.error, 'plugins: boom');
  assert.deepEqual(result.appliedSections, ['settings'], '只有干净落地的分区进 appliedSections');
  assert.equal(pushCalls.length, 1, '其余分区照常上行（push 必须真被调用）');
  assert.deepEqual(
    pushCalls[0]?.skipSections, ['plugins'],
    '未落地分区必须由调度器自己再扣一道（AS2-7 第二道锁）',
  );
  assert.equal(getEntries().length, 1, '全轮只写一条历史');
  assert.equal(getEntries()[0]?.status, 'partial');
  assert.equal(getEntries()[0]?.skipReason, 'unlanded');
  assert.equal(getEntries()[0]?.failureCountAtRun, 2);
  assert.equal(getConfig().lastRunStatus, 'partial');
  assert.equal(getConfig().lastRunSkipReason, 'unlanded');
  assert.equal(getConfig().lastRunSkipCount, undefined);
  assert.equal(
    getConfig().lastRunNextRetryAt,
    computeNextRetryIso(1_000_000_000_000, 30 * 60_000, 2),
    'partial + push 成功同样要排退避',
  );
});

test('S2-T10: 多项失败原因有长度上限，超出时整项丢弃（绝不切半个项）并标出项数（AS2-4）', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    rollbackOnError: false,
  };
  const long = (i: number): string => `boom-${i}-${'x'.repeat(180)}`;
  const engine = {
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: false, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false,
      review: [], warnings: [], unlandedSections: ['plugins'] as never,
      ineffective: Array.from({ length: 12 }, (_, i) => ({
        itemId: `plugins:install:demo-${i}`, adapter: 'plugins', sectionId: 'plugins', message: long(i),
      })) as never,
    }),
    push: async () => ({ ok: true, snapshotId: 'snap-bounded', sections: ['settings'] as never, warnings: [] }),
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  const error = result.error ?? '';
  assert.equal(result.status, 'partial');
  assert.ok(error.length > 0, '错误串不得为空');
  assert.ok(error.length <= 800, `错误串上限含标记（实测 ${error.length} 字符）`);
  assert.match(error, /\(\+\d+\)$/, '截断后必须标出未能完整保留的项数: ' + error.slice(-24));
  assert.ok(error.startsWith('plugins: boom-0-'), '整项保留：首个原因必须完整在场');
  assert.equal(getEntries()[0]?.error, error, '历史里同一份有界错误串');
});

test('S2-FS1a: 单条原因自身超 800 → 保留前缀而不是退化成裸标记（FS-1）', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    rollbackOnError: false,
  };
  // 插件适配器失败常带 npm/子进程 stderr，单条越 800 并不罕见。
  const giant = `boom ${'y'.repeat(1900)}`;
  const engine = {
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: false, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false,
      review: [], warnings: [], unlandedSections: ['plugins'] as never,
      ineffective: [{ itemId: 'plugins:install:demo', adapter: 'plugins', sectionId: 'plugins', message: giant }] as never,
    }),
    push: async () => ({ ok: true, snapshotId: 'snap-giant', sections: ['settings'] as never, warnings: [] }),
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  const error = result.error ?? '';
  assert.equal(result.status, 'partial');
  assert.ok(error.length <= 800, `上限含标记（实测 ${error.length} 字符）`);
  assert.ok(error.startsWith('plugins: boom yyy'), '首项超长必须保留原因前缀: ' + error.slice(0, 24));
  assert.ok(error.length > 700, '不能只留几个字符就收工: ' + error.length);
  assert.match(error, /\(\+1\)$/, '只有这一项且它未完整保留');
  assert.equal(getEntries()[0]?.error, error);
});

test('S2-FS1b: emoji 原因按码点截断，绝不产生孤立代理对（FS-1）', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    rollbackOnError: false,
  };
  // 每个 emoji 占 2 个 UTF-16 单元：600 个 = 1200 单元，必然触发截断。
  const giant = `🎉${'🔥'.repeat(600)}`;
  const engine = {
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: false, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false,
      review: [], warnings: [], unlandedSections: ['plugins'] as never,
      ineffective: [{ itemId: 'plugins:install:demo', adapter: 'plugins', sectionId: 'plugins', message: giant }] as never,
    }),
    push: async () => ({ ok: true, snapshotId: 'snap-emoji', sections: ['settings'] as never, warnings: [] }),
  };
  const { scheduler } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  const error = result.error ?? '';
  assert.equal(result.status, 'partial');
  assert.ok(error.length <= 800, `上限含标记（实测 ${error.length} 字符）`);
  // 先剔除合法的代理对，若仍剩下代理单元即为孤立代理对（截断切坏了）。
  const stripped = error.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '');
  assert.equal(/[\uD800-\uDFFF]/.test(stripped), false, '不得出现孤立代理对');
  assert.ok(error.includes('🎉'), '首个 emoji 必须完整保留');
  assert.match(error, /\(\+1\)$/);
});

test('S2-T11: 契约外形状 ok:true + unlandedSections → 不得按 success 上行（AS2-5 防御不变式）', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    realtime: false, rollbackOnError: false,
  };
  const pushCalls: Array<{ skipSections?: readonly SectionId[] }> = [];
  const engine = {
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    // 引擎当前不会产出该形状（unlanded 只随 ok:false 出现）；契约漂移时必须按失败信号处理。
    applyMergePlan: async () => ({
      ok: true, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false,
      review: [], warnings: [], unlandedSections: ['plugins'] as never,
    }),
    push: async (opts?: { skipSections?: readonly SectionId[] }) => {
      pushCalls.push(opts ?? {});
      return { ok: true, snapshotId: 'snap-contract', sections: ['settings'] as never, warnings: [] };
    },
  };
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  assert.equal(result.status, 'partial', 'ok:true 但带 unlandedSections 不得报 success');
  assert.equal(result.skipReason, 'unlanded');
  assert.ok(result.consecutiveFailures > 0, '该形状必须算失败信号（计数递增）');
  assert.deepEqual(pushCalls[0]?.skipSections, ['plugins'], '未落地分区同样要扣下');
  assert.equal(getEntries().length, 1);
  assert.equal(getConfig().lastRunStatus, 'partial');
});

test('start(): 定时器触发后自动重排下一次（周期性后台同步）', async () => {
  // realtime:false 关掉「远端轮询定时器」，本用例只测 interval 兜底排期与重排（每个通道 1 个定时器）。
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: false };
  const pending: Array<{ fn: () => void; ms: number }> = [];
  let timerSeq = 0;
  const engine = {
    merge: async (): Promise<MergePlan> => makeMergePlan([]),
  };
  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp',
    host: { log: nullLogger() },
    makeSyncEngine: () => engine as SyncEngine,
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(1_000_000_000_000),
    readConfig: async (channel: SyncTransportType) => channel === 'git' ? cfg : { ...cfg, enabled: false },
    writeConfig: async () => {},
    readSyncConfigFn: async (_channel: SyncTransportType) => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } }),
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
    setTimer: (fn, ms) => { pending.push({ fn, ms }); timerSeq += 1; return String(timerSeq) as unknown as ReturnType<typeof setTimeout>; },
    clearTimer: () => {},
  });
  scheduler.start();
  // start() → refreshTimers 异步读配置后排入 channel interval 定时器；启动触发另排 2 分钟延迟定时器
  await new Promise((resolve) => setTimeout(resolve, 0));
  const intervalTimers = () => pending.filter((t) => t.ms === 30 * 60 * 1000).map((t) => t.fn);
  assert.equal(intervalTimers().length, 1, '启动后已排入首个 interval 定时器');
  assert.equal(pending.filter((t) => t.ms === STARTUP_DELAY_MS).length, 1, '启动触发延迟定时器单独排一个');
  // 触发一次定时回调：应执行 runOnce 并在结束后重新排定下一次
  const firstTimer = intervalTimers()[0];
  assert.ok(firstTimer, '首个定时器句柄存在');
  firstTimer();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(intervalTimers().length >= 2, '一轮执行后重新排入下一次定时器（循环调度）');
  scheduler.stop();
  // stop 后触发已排定时器不再重排
  const countAfterStop = intervalTimers().length;
  const lastTimer = intervalTimers()[countAfterStop - 1];
  assert.ok(lastTimer, '停止前最后一次排期的定时器存在');
  lastTimer();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(intervalTimers().length, countAfterStop, 'stop 后不再排期');
});

/** issue #227 夹具：只开 git 通道，记录全部注入定时器与启动轮是否被调用。 */
function makeDelayedStartupHarness(cfg: AutosyncConfig) {
  const timers: Array<{ fn: () => void; ms: number; id: number; cleared: boolean }> = [];
  let seq = 0;
  const calls = { remoteChecks: 0 };
  const engine = {
    hasNewRemoteSnapshot: async () => { calls.remoteChecks += 1; return false; },
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([]),
  };
  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp/issue-227',
    host: { log: nullLogger() },
    makeSyncEngine: () => engine as unknown as SyncEngine,
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(1_000_000_000_000),
    readConfig: async (channel: SyncTransportType) => (channel === 'git' ? cfg : { ...cfg, enabled: false }),
    writeConfig: async () => {},
    readSyncConfigFn: async () => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } }),
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
    setTimer: (fn, ms) => {
      seq += 1;
      timers.push({ fn, ms, id: seq, cleared: false });
      return seq as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (timer) => {
      const rec = timers.find((x) => x.id === Number(timer));
      if (rec !== undefined) rec.cleared = true;
    },
  });
  return { scheduler, timers, calls };
}

test('issue #227：start() 的启动同步延迟 2 分钟，激活期不跑启动轮；到点后执行', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: false };
  const { scheduler, timers, calls } = makeDelayedStartupHarness(cfg);
  scheduler.start();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls.remoteChecks, 0, '激活期不得立刻跑启动同步');
  const startupTimers = timers.filter((t) => t.ms === STARTUP_DELAY_MS);
  assert.equal(startupTimers.length, 1, 'start() 应只排一个 2 分钟的启动触发定时器');
  startupTimers[0]!.fn();
  const deadline = Date.now() + 5000;
  while (calls.remoteChecks === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(calls.remoteChecks >= 1, '到点后执行启动轮（hasNewRemoteSnapshot 被调用）');
  scheduler.stop();
});

test('issue #227：stop() 取消未触发的启动同步定时器，迟到回调也不执行', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: false };
  const { scheduler, timers, calls } = makeDelayedStartupHarness(cfg);
  scheduler.start();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const startup = timers.find((t) => t.ms === STARTUP_DELAY_MS);
  assert.ok(startup, '启动触发定时器应已排上');
  scheduler.stop();
  assert.equal(startup!.cleared, true, 'stop() 必须清掉未触发的启动定时器');
  startup!.fn();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls.remoteChecks, 0, 'stop 后迟到回调不得执行启动轮');
});

test('issue #227：启动同步触发时重读配置，延迟期间关闭通道则跳过', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: false };
  const { scheduler, timers, calls } = makeDelayedStartupHarness(cfg);
  scheduler.start();
  await new Promise((resolve) => setTimeout(resolve, 10));
  cfg.enabled = false;
  const startup = timers.find((t) => t.ms === STARTUP_DELAY_MS);
  assert.ok(startup, '启动触发定时器应已排上');
  startup!.fn();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls.remoteChecks, 0, '触发时 enabled=false 应跳过启动轮');
  scheduler.stop();
});

test('buildAutoApplyPlan: 把非 skip 非 conflict 项归入 autoApply', () => {
  const plan = makeMergePlan([
    ['settings', 'useRemote'],
    ['providers', 'keepLocal'],
    ['plugins', 'skip'],
    ['mcp', 'conflict'],
  ]);
  const apply = buildAutoApplyPlan(plan);
  assert.deepEqual(apply.autoApply.map((s) => s.id), ['settings', 'providers']);
  assert.deepEqual(apply.review.map((s) => s.id), ['mcp']);
  assert.deepEqual(apply.skipped.map((s) => s.id), ['plugins']);
});

test('runOnce: 远端最新快照为加密 → 跳过 + 历史 skipReason=encrypted（不 merge 不 push）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const mergeCalls: string[] = [];
  const pushCalls: string[] = [];
  const engine = {
    listSnapshots: async () => [
      {
        id: 'remote-enc', createdAt: '2026-08-16T12:00:00.000Z', sections: {},
        manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings' as SectionId], containsSecrets: true, encrypted: true },
      },
    ],
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => true,
    merge: async () => { mergeCalls.push('merge'); return makeMergePlan([]); },
    push: async () => { pushCalls.push('push'); return { ok: true, snapshotId: 'x', sections: [] as never, warnings: [] }; },
  };
  const { scheduler, getEntries, getConfig } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'skipped', '加密快照 → 跳过');
  assert.equal(result.skipReason, 'encrypted');
  assert.equal(mergeCalls.length, 0, '加密快照不拉取合并');
  assert.equal(pushCalls.length, 0, '加密快照不上传');
  assert.ok(getEntries().some((e) => e.skipReason === 'encrypted'), '写入 encrypted 跳过历史');
  assert.equal(getConfig().lastRunStatus, 'skipped', 'autosync 状态记录为 skipped');
});

test('runOnce: 远端最新快照为普通 → 加密检测不触发（listSnapshots 正常路径不受影响）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const engine = {
    listSnapshots: async () => [
      {
        id: 'remote-plain', createdAt: '2026-08-16T12:00:00.000Z', sections: {},
        manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings' as SectionId], containsSecrets: false },
      },
    ],
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([]),
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'success', '普通快照照常执行');
  assert.equal(result.skipReason, 'upToDate');
  assert.ok(!getEntries().some((e) => e.skipReason === 'encrypted'), '普通快照不产生 encrypted 跳过历史');
});

test('双通道：git/webdav 同时 enabled → 各自独立排期；runOnce 写各自通道配置', async () => {
  // realtime:false → 只有 interval 兜底定时器（realtime 时每通道还会多一个远端轮询定时器）。
  const gitCfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: false };
  const webdavCfg: AutosyncConfig = { enabled: true, interval: '5m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: false };
  // 全通道配置由唯一枚举派生（新增通道不得手写漏项）；其余通道保持默认关闭
  const configs = {} as Record<SyncTransportType, AutosyncConfig>;
  for (const ch of SYNC_CHANNELS) {
    configs[ch] = { enabled: false, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: false };
  }
  configs.git = gitCfg;
  configs.webdav = webdavCfg;
  const pending: Array<{ fn: () => void; ms: number }> = [];
  let timerSeq = 0;
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([]),
  };
  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp',
    host: { log: nullLogger() },
    makeSyncEngine: () => engine as SyncEngine,
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(1_000_000_000_000),
    readConfig: async (channel: SyncTransportType) => configs[channel],
    writeConfig: async (channel: SyncTransportType, c: AutosyncConfig) => { configs[channel] = c; },
    readSyncConfigFn: async (channel: SyncTransportType) => channel === 'webdav'
      ? ({ schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dav' } } as SyncConfig)
      : ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } } as SyncConfig),
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
    setTimer: (fn, ms) => { pending.push({ fn, ms }); timerSeq += 1; return String(timerSeq) as unknown as ReturnType<typeof setTimeout>; },
    clearTimer: () => {},
  });
  scheduler.start();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const intervalTimers = () => pending.filter((t) => t.ms !== STARTUP_DELAY_MS);
  assert.equal(intervalTimers().length, 2, '两个 enabled 通道各自排期（不含启动延迟定时器）');
  assert.equal(pending.filter((t) => t.ms === STARTUP_DELAY_MS).length, 1, '启动触发延迟定时器只排一个');
  scheduler.stop();
  // 停止后不再重排
  const countAfterStop = intervalTimers().length;
  const lastTimer = intervalTimers()[countAfterStop - 1]?.fn;
  assert.ok(lastTimer, '停止前最后一次排期的定时器存在');
  lastTimer();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(intervalTimers().length, countAfterStop, 'stop 后不再排期');
  // runOnce 按通道独立：只跑 webdav 时 git 配置不受影响
  const gitBefore = { ...configs.git };
  const result = await scheduler.runOnce('webdav');
  assert.equal(result.status, 'success', 'webdav 通道照常执行');
  assert.deepEqual(configs.git, gitBefore, 'git 通道配置未被 webdav 运行改变');
  assert.equal(configs.webdav.lastCheckStatus, 'upToDate', 'webdav 通道记录本次检查状态为 upToDate');
  assert.ok(configs.webdav.lastRunAt, 'webdav 通道写入自己的检查时间');
  assert.equal(configs.webdav.lastRunStatus, undefined, 'upToDate 空轮不得写入真实同步结论');
});
test('审计 P5-2：一条通道到点只重排它自己，不得连带清掉另一条通道的定时器', async () => {
  const configs = {} as Record<SyncTransportType, AutosyncConfig>;
  for (const ch of SYNC_CHANNELS) {
    configs[ch] = { enabled: false, interval: '30m', startupMinIntervalMs: 300_000, consecutiveFailures: 0, realtime: false };
  }
  configs.git = { enabled: true, interval: '30m', startupMinIntervalMs: 300_000, consecutiveFailures: 0, realtime: false };
  configs.webdav = { enabled: true, interval: '5m', startupMinIntervalMs: 300_000, consecutiveFailures: 0, realtime: false };

  // setTimer 记录 (通道, 句柄) 的归属：调度器只把句柄交回来，我们用自增 id 反查是哪个通道的
  const armed = new Map<string, () => void>();
  const cleared: string[] = [];
  let seq = 0;
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([]),
  };
  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp',
    host: { log: nullLogger() },
    makeSyncEngine: () => engine as SyncEngine,
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(1_000_000_000_000),
    readConfig: async (channel: SyncTransportType) => configs[channel],
    writeConfig: async (channel: SyncTransportType, c: AutosyncConfig) => { configs[channel] = c; },
    readSyncConfigFn: async (channel: SyncTransportType) => channel === 'webdav'
      ? ({ schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dav' } } as SyncConfig)
      : ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } } as SyncConfig),
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
    setTimer: (fn, ms) => {
      seq += 1;
      const id = `t${seq}`;
      // 启动触发延迟定时器单独计时，不混入按通道归属的 armed 表
      if (ms !== STARTUP_DELAY_MS) armed.set(id, fn);
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (timer) => { cleared.push(String(timer)); armed.delete(String(timer)); },
  });
  scheduler.start();
  await new Promise((resolve) => setTimeout(resolve, 0));

  const ids = [...armed.keys()];
  assert.equal(ids.length, 2, `两个通道各排一个定时器，实际 ${ids.join(',')}`);
  const [first, second] = ids as [string, string];
  cleared.length = 0;

  // 只点火**一个**通道的定时器（先排的那个 = SYNC_CHANNELS 里靠前的 git）
  const fire = armed.get(first);
  assert.ok(fire !== undefined);
  fire();
  await new Promise((resolve) => setTimeout(resolve, 0));

  // 关键判据：另一条通道的句柄既不能被清、也不能被覆盖（清掉又不重排 = 该通道从此停摆）
  assert.ok(!cleared.includes(second), `另一条通道的句柄被清了：${JSON.stringify(cleared)}`);
  assert.ok(armed.has(second), '另一条通道的定时器必须仍然在跑（不得被连带清掉后不重排）');
  scheduler.stop();
});

/* ---------------- t32：通道枚举唯一来源 ---------------- */

test('t32：排期覆盖 SYNC_CHANNELS 的每个通道（长度取自枚举，不硬编码 2；此前同一数组写两遍）', async () => {
  const seen: SyncTransportType[] = [];
  const pending: Array<{ fn: () => void; ms: number }> = [];
  let timerSeq = 0;
  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp',
    host: { log: nullLogger() },
    makeSyncEngine: () => ({}) as SyncEngine,
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(1_000_000_000_000),
    readConfig: async (channel: SyncTransportType) => {
      seen.push(channel);
      // realtime:false → 每个通道只排一个 interval 定时器，断言直接对应「通道数」。
      return { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: false };
    },
    writeConfig: async () => {},
    readSyncConfigFn: async () => null,
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
    setTimer: (fn, ms) => { pending.push({ fn, ms }); timerSeq += 1; return String(timerSeq) as unknown as ReturnType<typeof setTimeout>; },
    clearTimer: () => {},
  });
  scheduler.start();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual([...new Set(seen)].sort(), [...SYNC_CHANNELS].sort(), '每个通道都被 refreshTimers 请求过配置');
  const intervalTimers = pending.filter((t) => t.ms !== STARTUP_DELAY_MS);
  assert.equal(intervalTimers.length, SYNC_CHANNELS.length, '排期数 = 枚举长度（不得硬编码 2）');
  assert.equal(pending.filter((t) => t.ms === STARTUP_DELAY_MS).length, 1, '启动触发延迟定时器只排一个');
  scheduler.stop();
});

/* ---------------- m-autosync-realtime：即时通道（本地改动监听 + 远端轮询） ---------------- */

interface RealtimeHarness {
  scheduler: AutoSyncScheduler;
  timers: Array<() => void>;
  /** issue #227：显式触发 2 分钟启动定时器 */
  fireStartup: () => void;
  /** 模拟监听器发现本地改动 */
  fireLocalChange: (changed?: readonly string[]) => void;
  /** 监听器生命周期（started/stopped/suspended/resumed 计数） */
  watcher: { started: boolean; stopped: boolean; suspended: number; resumed: number };
  engineCalls: { merge: number; push: number };
  /** 推进夹具时钟（间隔下限的判定依赖真实时间流逝） */
  advance: (ms: number) => void;
}

function makeRealtimeScheduler(cfg: AutosyncConfig, opts: { minTriggerGapMs?: number } = {}): RealtimeHarness {
  const timers: Array<() => void> = [];
  const startupTimers: Array<() => void> = [];
  const watcher = { started: false, stopped: false, suspended: 0, resumed: 0 };
  const engineCalls = { merge: 0, push: 0 };
  let flush: ((changed: readonly string[]) => void) | null = null;
  let clockMs = 1_000_000_000_000;
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => { engineCalls.merge += 1; return makeMergePlan([]); },
    push: async () => {
      engineCalls.push += 1;
      return { ok: true, snapshotId: 'snap-' + engineCalls.push, sections: [] as never, warnings: [] };
    },
  };
  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp',
    host: { log: nullLogger() },
    makeSyncEngine: () => engine as unknown as SyncEngine,
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(clockMs),
    // 只有 git 通道开启：其余通道回退 enabled:false，否则 refreshTimers 会给四个通道都排定时器
    readConfig: async (channel) => (channel === 'git' ? cfg : { ...cfg, enabled: false }),
    writeConfig: async () => {},
    readSyncConfigFn: async () => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } }),
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
    setTimer: (fn, ms) => {
      if (ms === STARTUP_DELAY_MS) {
        startupTimers.push(fn);
        return 'startup' as unknown as ReturnType<typeof setTimeout>;
      }
      timers.push(fn);
      return timers.length as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (timer) => {
      if (String(timer) === 'startup') startupTimers.length = 0;
    },
    homeDir: '/home/u/.dsh',
    minTriggerGapMs: opts.minTriggerGapMs ?? 3000,
    makeWatcher: (wopts) => {
      flush = wopts.onFlush;
      return {
        start: () => { watcher.started = true; },
        stop: () => { watcher.stopped = true; },
        setTargets: () => {},
        suspend: () => { watcher.suspended += 1; },
        resume: () => { watcher.resumed += 1; },
        isStarted: () => watcher.started,
        attachmentCount: () => 1,
        flushNow: () => {},
      } as never;
    },
  });
  return {
    scheduler, timers, watcher, engineCalls,
    fireStartup: () => {
      const fn = startupTimers.shift();
      assert.ok(fn !== undefined, '启动触发延迟定时器未排上');
      fn();
    },
    advance: (ms: number) => { clockMs += ms; },
    fireLocalChange: (changed = ['settings.yaml']) => {
      assert.ok(flush !== null, '监听器尚未创建（start() 未跑或 realtime 关闭）');
      flush!(changed);
    },
  };
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * 等启动触发那一轮真正跑完再发本地改动。
 * startupRuns 先逐个通道 await readConfig 才进入 runOnce（此时 lastRunAtMs 才被写入）；
 * CI 负载高时两个 tick 不够，本地改动会抢在启动轮之前触发 → 直接跑成新一轮而不是排 gap 延迟定时器。
 */
const waitForStartupRound = async (h: RealtimeHarness): Promise<void> => {
  h.fireStartup();
  for (let i = 0; i < 500; i += 1) {
    await tick();
    if (h.engineCalls.push >= 1 && Reflect.get(h.scheduler, 'running') !== true) return;
  }
  assert.fail('启动触发轮在等待预算内未结束');
};

test('realtime：本地改动 → 立刻触发一轮（不等 interval），runOnce 期间挂起监听、结束后恢复', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '24h', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  // gap 归零：本用例只测「监听回调 → 立刻跑一轮」，间隔合并另有用例
  const h = makeRealtimeScheduler(cfg, { minTriggerGapMs: 0 });
  h.scheduler.start();
  await waitForStartupRound(h);
  assert.equal(h.watcher.started, true, '开启实时同步必须挂上本地改动监听');
  const pushesBefore = h.engineCalls.push;
  const suspendedBefore = h.watcher.suspended;
  const resumedBefore = h.watcher.resumed;
  h.fireLocalChange();
  await tick();
  await tick();
  assert.equal(h.engineCalls.push, pushesBefore + 1, '本地一改就上行（不必等 24h 兜底定时器）');
  assert.equal(h.watcher.suspended, suspendedBefore + 1, '同步自家写入必须被挂起，否则自激');
  assert.equal(h.watcher.resumed, resumedBefore + 1, '收尾必须恢复监听');
  h.scheduler.stop();
  assert.equal(h.watcher.stopped, true, 'stop() 必须关掉监听');
});

test('realtime：间隔下限（minTriggerGapMs）内的第二次触发排成延迟触发，不丢改动', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '24h', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const h = makeRealtimeScheduler(cfg, { minTriggerGapMs: 3000 });
  h.scheduler.start();
  await waitForStartupRound(h);
  const before = h.timers.length;
  const pushesBefore = h.engineCalls.push;
  h.fireLocalChange(['settings.yaml']);
  await tick();
  assert.equal(h.engineCalls.push, pushesBefore, '距上轮不足 gap 时不得立刻再跑（避免连续保存打满远端）');
  assert.equal(h.timers.length, before + 1, 'gap 内触发必须排一个延迟定时器（绝不丢用户改动）');
  // 同一通道再来一次：复用同一枚定时器（合并成一轮），不得堆积
  h.fireLocalChange(['skills']);
  await tick();
  assert.equal(h.timers.length, before + 1, '同一通道 gap 内只保留一枚定时器（连续保存合并成一轮）');
  const gapTimer = h.timers[h.timers.length - 1];
  assert.ok(gapTimer !== undefined);
  h.advance(3000); // 真实时间里这 3 秒是自然流逝的；夹具时钟被钉死，必须手动推进
  gapTimer();
  await tick();
  await tick();
  assert.equal(h.engineCalls.push, pushesBefore + 1, '延迟触发到点后必须补跑（两处改动合成一轮）');
  h.scheduler.stop();
});

test('realtime=false：不挂监听、不排远端轮询定时器（退回纯 interval 兜底）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: false };
  const h = makeRealtimeScheduler(cfg);
  h.scheduler.start();
  await tick();
  assert.equal(h.watcher.started, false, 'realtime 关闭时不得挂监听');
  assert.equal(h.timers.length, 1, '只排 interval 兜底定时器（无远端轮询）');
  h.scheduler.stop();
});

test('realtime：远端轮询定时器按 remoteCheckMs 排期，到点触发一轮后立刻重排', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '24h', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    remoteCheckMs: 60_000,
  };
  const h = makeRealtimeScheduler(cfg);
  h.scheduler.start();
  await tick();
  // interval 兜底 1 个 + 远端轮询 1 个
  assert.equal(h.timers.length, 2, '每通道排 interval + 远端轮询两枚定时器');
  const poll = h.timers[1];
  assert.ok(poll !== undefined);
  poll();
  await tick();
  await tick();
  assert.ok(h.timers.length >= 3, '轮询到点后必须立刻重排下一次');
  h.scheduler.stop();
});

/* ---------------- 运行期多通道触发：逐通道补跑（不得互相覆盖） ---------------- */

test('运行期多通道触发：每个通道各自补跑（单槽实现会让后到的通道吃掉先到的）', async () => {
  const configs = {} as Record<SyncTransportType, AutosyncConfig>;
  for (const ch of SYNC_CHANNELS) {
    configs[ch] = { enabled: false, interval: '24h', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: false };
  }
  configs.git = { enabled: true, interval: '5m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: false };
  configs.webdav = { enabled: true, interval: '5m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: false };

  // 第一轮卡在 push 里（模拟真实网络耗时），此时才到达其它触发
  let releaseGate: () => void = () => {};
  const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
  const startedChannels: SyncTransportType[] = [];
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => ({ schemaVersion: 1, sections: [] } as unknown as MergePlan),
    push: async () => { await gate; return { ok: true, snapshotId: 'snap', sections: [], warnings: [] }; },
  };
  let timerSeq = 0;
  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp',
    host: { log: nullLogger() },
    makeSyncEngine: (cfg: SyncConfig) => {
      startedChannels.push(cfg.transport);
      return engine as unknown as SyncEngine;
    },
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(1_000_000_000_000),
    readConfig: async (channel: SyncTransportType) => configs[channel],
    writeConfig: async (channel: SyncTransportType, c: AutosyncConfig) => { configs[channel] = c; },
    readSyncConfigFn: async (channel: SyncTransportType) => channel === 'webdav'
      ? ({ schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dav' } } as SyncConfig)
      : ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } } as SyncConfig),
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
    setTimer: () => String(timerSeq++) as unknown as ReturnType<typeof setTimeout>,
    clearTimer: () => {},
    minTriggerGapMs: 0,
  });

  // 不 start()：排除启动触发的干扰，直接手工开一轮
  const first = scheduler.runOnce('git');
  await tick();
  await tick();
  assert.deepEqual(startedChannels, ['git'] as SyncTransportType[], '第一轮已经在跑（卡在 gated push）');

  scheduler.trigger('webdav', 'remote-poll');
  scheduler.trigger('git', 'local-change');
  releaseGate();
  await first;
  for (let i = 0; i < 20 && startedChannels.length < 3; i += 1) await tick();

  assert.ok(startedChannels.includes('webdav'), 'git 运行期间到达的 webdav 触发必须补跑（单槽时代会被 git 的触发覆盖而永久丢失）');
  assert.equal(startedChannels.filter((c) => c === 'git').length >= 2, true, 'git 自己的运行期触发同样要补跑');
  // stop() 必须清空待补跑队列
  scheduler.stop();
  await tick();
});


/* ---------------- SEC-03 读侧可见性：被白名单拒绝的 repoUrl ≠ 「真的没配」 ---------------- */

/**
 * 审计 SEC-01/02/03：已落盘的 repoUrl 过不了白名单就会被 readFullSyncConfig 丢掉。
 * 丢掉本身是对的（绝不把可疑地址交给凭据注入与 git 子进程），但自动同步若只说
 * 'unconfigured'，用户看到的是「你没配」，实际是「你配过、被拒了」—— 永远查不出原因。
 * 所以未配置分支必须带上成因字段（配置跳过 + 历史各一份），且真没配时不产生幻影成因。
 */

test('SEC-03：已存 repoUrl 被白名单拒绝 → skipped(unconfigured) 但带 configIssue（结果 + 历史）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-config-issue-'));
  try {
    await fs.writeFile(
      path.join(dir, SYNC_CONFIG_FILE),
      JSON.stringify({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://192.168.1.10/owner/repo.git' } }),
      'utf8',
    );
    const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
    const entries: AutosyncHistoryEntry[] = [];
    // 故意不注入 readSyncConfigFn：走缺省 readSyncConfigFor(syncDir, channel, issues)，钉住真实接线
    const scheduler = new AutoSyncScheduler({
      syncDir: dir,
      host: { log: nullLogger() },
      makeSyncEngine: () => { throw new Error('被拒地址绝不构造同步引擎'); },
      msg: (k: string) => k,
      runs: new RunRegistry(),
      now: () => new Date(1_000_000_000_000),
      readConfig: async () => cfg,
      writeConfig: async () => {},
      readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: entries, updatedAt: '' }),
      appendHistoryFn: async (e) => { entries.push(e); },
    });
    const result = await scheduler.runOnce('git');
    assert.equal(result.status, 'skipped');
    assert.equal(result.skipReason, 'unconfigured', '机读 token 保持稳定（客户端本地化不破）');
    assert.ok(
      (result.configIssue ?? '').includes('192.168.1.10'),
      '结果必须说明「地址被拒」，实际: ' + JSON.stringify(result),
    );
    assert.equal(entries.length, 1, '仍然写一条跳过历史');
    const entry = entries[0] as AutosyncHistoryEntry & { configIssue?: string };
    assert.equal(entry.skipReason, 'unconfigured');
    assert.ok(
      (entry.configIssue ?? '').includes('192.168.1.10'),
      '历史同一字段（界面按字段有无渲染「被拒」而不是「未配置」）: ' + JSON.stringify(entry),
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('SEC-03：真的没配 → 不带 configIssue（不产生幻影告警）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine: {}, history: [], syncCfg: null });
  const result = await scheduler.runOnce('git');
  assert.equal(result.skipReason, 'unconfigured');
  assert.equal(result.configIssue, undefined, '空配置不是「被拒」，不许造一条假成因');
  const entry = getEntries()[0] as AutosyncHistoryEntry & { configIssue?: string } | undefined;
  assert.equal(entry?.configIssue, undefined);
});

/* ---------------- 端到端：勾选 mcp 后「仅连接器存储改动」必须真的上行 ---------------- */

/**
 * 修复前必失败（复现）：自动同步只放行 'auto' 档可选分区（当前 = mcp，src/index.ts:2796-2810），
 * 而 hasLocalChanges 只比 portable ⇒ 用户勾了 mcp 后「只改连接器存储」被判成无改动 ⇒
 * Phase C 不 push（autosync-scheduler.ts:800-819），改动永不单独上行。
 *
 * 这里用**真实 SyncEngine + 真实调度器**跑完整一轮（不做 hasLocalChanges 的 mock）：
 * 1) 仅改 storages/mcp_connector.json → 必须真的上传一轮，且新载荷带新 args；
 * 2) 紧接着无改动再跑一轮 → upToDate，且**不得**再多一次上传（判定字节 == 载荷字节，不空推）。
 */
class E2eTransport implements SyncTransport {
  readonly type = 'memory';
  snapshots: SyncSnapshot[] = [];
  calls: string[] = [];
  async list(): Promise<SyncSnapshotMeta[]> {
    this.calls.push('list');
    return this.snapshots.map((s) => computeSnapshotMeta(s));
  }
  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    this.calls.push('upload');
    this.snapshots.push(snapshot);
    return computeSnapshotMeta(snapshot);
  }
  async download(id: string): Promise<SyncSnapshot> {
    const found = this.snapshots.find((s) => s.id === id);
    if (found === undefined) throw new Error('快照不存在: ' + id);
    return found;
  }
  async delete(id: string): Promise<void> {
    this.calls.push('delete');
    this.snapshots = this.snapshots.filter((s) => s.id !== id);
  }
}

/** 连接器存储形态取自 core/mcp-connector-store.ts:361-378（tables.connections 表，按 key 索引）。 */
function writeConnectorStore(ctx: ReturnType<typeof makeContext>, args: string[]): void {
  const store = {
    tables: {
      connections: {
        citra: {
          key: 'citra', connectorId: 'citra', kind: 'manual', name: 'Citra',
          serverName: 'citra', transport: 'stdio', command: 'npx', args, enabled: true,
        },
      },
    },
  };
  void ctx.fs.writeFile('storages/mcp_connector.json', new TextEncoder().encode(JSON.stringify(store)));
}

test('端到端：勾选 mcp 后仅改连接器存储 → 自动同步一轮真的上传；无改动的一轮不空推', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-mcp-e2e-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    ctx.settings.ns.set('general', { value: { theme: 'dark' }, revision: 1, secrets: [] });
    writeConnectorStore(ctx, ['-y', '@sylphx/citra']);

    const adapters = createAdapters({ namespaces: ['general'] });
    const transport = new E2eTransport();
    const engine = new SyncEngine({
      ctx,
      transport,
      stateDir: tmp,
      adapters,
      importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
      now: () => new Date('2026-11-06T12:00:00.000Z'),
      optInSections: ['mcp'],
    } as ConstructorParameters<typeof SyncEngine>[0]);

    // 基线：先推一轮（此时 mcp 已被放行并记入 sync-state 基线）
    await engine.push({});
    const uploadsAfterBaseline = transport.calls.filter((c) => c === 'upload').length;
    assert.equal(uploadsAfterBaseline, 1, '基线轮只上传一次');

    // 只改连接器存储：portable 分区（settings）与 patch 行一律不动
    writeConnectorStore(ctx, ['-y', '@sylphx/citra@2']);

    const cfg: AutosyncConfig = {
      enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: true,
    };
    const scheduler = new AutoSyncScheduler({
      syncDir: tmp,
      host: { log: nullLogger() },
      makeSyncEngine: () => engine,
      msg: (k: string) => k,
      runs: new RunRegistry(),
      now: () => new Date(1_000_000_000_000),
      readConfig: async (_channel: SyncTransportType) => cfg,
      writeConfig: async () => {},
      readSyncConfigFn: async (_channel: SyncTransportType) =>
        ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } }) as SyncConfig,
      readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
      appendHistoryFn: async () => {},
      setTimer: () => 0 as unknown as ReturnType<typeof setTimeout>,
      clearTimer: () => {},
      minTriggerGapMs: 0,
    });

    const pushed = await scheduler.runOnce('git');
    assert.equal(pushed.status, 'success', '仅改 mcp 的自动同步轮必须成功: ' + JSON.stringify(pushed));
    const uploadsAfterChange = transport.calls.filter((c) => c === 'upload').length;
    assert.equal(uploadsAfterChange, 2, '仅改 mcp 也必须真的上传一轮（修复前这里是 1 = 静默丢失）');
    const latest = transport.snapshots[transport.snapshots.length - 1]!;
    assert.ok(
      JSON.stringify(latest.sections).includes('@sylphx/citra@2'),
      '新快照必须带改后的连接器 args',
    );

    // 无改动的一轮：判定字节与载荷同源 ⇒ upToDate，绝不再上传（否则每轮轮询都空推一次）
    const idle = await scheduler.runOnce('git');
    assert.equal(idle.skipReason, 'upToDate', '无改动 → upToDate: ' + JSON.stringify(idle));
    assert.equal(
      transport.calls.filter((c) => c === 'upload').length, 2,
      '无改动不得产生空推（判定集合必须与载荷同一份字节）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

// ---------- 2026-11-07 真机事故：稳态一轮不得占 GLOBAL mutation 锁 ----------
// 现场（实测）：autosync 每 60s 触发一轮，每轮在 GLOBAL 锁内为本地源插件跑 npm pack（单个 210MB 插件 44.7s），
// 锁几乎全程被占 → 用户删除档案/导入配置恒 423「另一个任务正在运行」。
// 现在只读检测放在锁外：稳态（两端无变化）直接收工，不 acquire。
test('runOnce: 稳态（两端无变化）不取环境锁；有活干才取（2026-11-07 档案删除 423 护栏）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const engine = { listSnapshots: async () => [] } as unknown as Partial<SyncEngine>;

  // 锁端口：LOCKED（真机上「另一任务正在跑」的形态）。稳态里它绝不该被调用。
  let acquireCalls = 0;
  const lockedPort: MutationLockPort = {
    acquire: async () => {
      acquireCalls += 1;
      return { state: 'LOCKED', token: null, detail: 'injected: another task' };
    },
    validate: (tok: unknown): tok is MutationLockToken => false,
    release: async () => undefined,
  };

  const steady = makeScheduler({
    cfg, engine, history: [], mutationLock: lockedPort,
    detectRemoteNew: async () => false,
    detectLocalChange: async () => false,
  });
  const idle = await steady.scheduler.runOnce('git');
  assert.equal(idle.status, 'success');
  assert.equal(idle.skipReason, 'upToDate');
  assert.equal(acquireCalls, 0, '稳态一轮不得占用写锁（否则用户 destructive 操作被 423 挡住）');

  // 反向控制：真有活干时才取锁 —— 取不到就按「被占用」跳过（此时 acquire 必须被调用到）
  const busy = makeScheduler({
    cfg, engine, history: [], mutationLock: lockedPort,
    detectRemoteNew: async () => false,
    detectLocalChange: async () => true,
  });
  const blocked = await busy.scheduler.runOnce('git');
  assert.equal(acquireCalls, 1, '有活干才取锁（且只取一次）');
  assert.equal(blocked.status, 'skipped');
  assert.equal(blocked.skipReason, 'mutation-locked');
});

/**
 * 2026-11-09（CPU 优化）：远端轮询轮不得跑本地全量导出。
 *
 * 现场：realtime 开着时每 60s 一轮 remote-poll，而每轮预检都会导出所有分区 —— plugins 分区要为每个
 * 本机源插件跑一次 npm pack（真机单插件 44.7s/轮）。轮询只需要回答「远端有没有新快照」，
 * 本地改动由 realtime 监听（local-change）与 30 分钟兜底 interval 负责。
 */
test('runOnce: reason=remote-poll 且远端无新快照 → 跳过本地导出（不白跑 npm pack）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  let localCalls = 0;
  const { scheduler, runs } = makeScheduler({
    cfg,
    engine: { listSnapshots: async () => [] } as never,
    history: [],
    detectRemoteNew: async () => false,
    detectLocalChange: async () => { localCalls += 1; return false; },
  });

  const result = await scheduler.runOnce('git', { reason: 'remote-poll' });
  assert.equal(result.skipReason, 'upToDate');
  assert.equal(localCalls, 0, '远端轮询轮不得触发本地全量导出');

  const [only] = runs.listRecent(50);
  assert.ok(only !== undefined);
  assert.equal(isHiddenAutosyncRun(only), true, '后台空转轮跑完后终态隐藏');
  assert.equal(
    (only.result as { trigger?: string }).trigger,
    'remote-poll',
    '触发来源必须写进 result.trigger（运行中心据此区分即时同步轮与轮询轮）',
  );
});

test('runOnce: 非远端轮询触发仍要跑本地检测（不能把优化扩成「永不检查本地」）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  let localCalls = 0;
  const { scheduler, runs } = makeScheduler({
    cfg,
    engine: { listSnapshots: async () => [] } as never,
    history: [],
    detectRemoteNew: async () => false,
    detectLocalChange: async () => { localCalls += 1; return false; },
  });

  const result = await scheduler.runOnce('git', { reason: 'local-change' });
  assert.equal(result.skipReason, 'upToDate');
  assert.equal(localCalls, 1, '本地改动触发必须真的比对一次');
  const [only] = runs.listRecent(50);
  assert.equal(isHiddenAutosyncRun(only!), true);
});

test('runOnce: 真有改动时不带 idle（卡片必须留下，它解释刚才发生了什么）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const { scheduler, runs } = makeScheduler({
    cfg,
    engine: { listSnapshots: async () => [] } as never,
    history: [],
    detectRemoteNew: async () => false,
    detectLocalChange: async () => true,
  });
  await scheduler.runOnce('git', { reason: 'local-change' }).catch(() => undefined);
  const recent = runs.listRecent(50);
  assert.ok(recent.length > 0, '有活干必然留下 run 记录');
  assert.equal((recent[0]!.result as { idle?: unknown }).idle, undefined, '有改动的轮次不得打 idle 标记');
  assert.equal(
    (recent[0]!.result as { trigger?: string }).trigger,
    'local-change',
    'reason 必须落到 result.trigger 上',
  );
  // v1 回退路径没有 worked 字段：终态后台轮仍按隐藏口径（运行中会显示；v2 真改动的终态由 worked 保留）
  assert.equal(isHiddenAutosyncRun(recent[0]!), true, 'v1 后台轮终态仍隐藏');
});


/**
 * 审计 P5-1 回归：慢通道的 interval 定时器不得被其它通道的运行重置。
 *
 * 修复前 scheduleIntervalTimers() 先清掉**所有**通道的定时器再统一重排：webdav 5m 每跑一轮
 * 就把 git 30m 的定时器换成新的，30m 永远等不到（纯定时器模式下慢通道永久饥饿）。
 * 断言口径：git 的 30m 定时器句柄必须**同一个 id 一直存活**，不被三次 webdav 触发重建。
 */
test('P5-1 回归：一个通道到点只重排自己，另一通道的定时器不被清除', async () => {
  const MIN = 60_000;
  const configs = new Map<SyncTransportType, AutosyncConfig>();
  for (const ch of SYNC_CHANNELS) {
    configs.set(ch, { enabled: false, interval: '30m', startupMinIntervalMs: 0, consecutiveFailures: 0, realtime: false });
  }
  configs.set('git', { enabled: true, interval: '30m', startupMinIntervalMs: 0, consecutiveFailures: 0, realtime: false });
  configs.set('webdav', { enabled: true, interval: '5m', startupMinIntervalMs: 0, consecutiveFailures: 0, realtime: false });

  type TimerRec = { id: number; fn: () => void; ms: number; cleared: boolean };
  const timers: TimerRec[] = [];
  let seq = 0;
  let clock = 1_000_000_000_000;
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => false,
    merge: async () => ({ planId: 'p', upserts: [], deletes: [], conflicts: [], entries: [] }),
  };
  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp/p5-1',
    host: { log: nullLogger() },
    makeSyncEngine: () => engine as unknown as SyncEngine,
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(clock),
    readConfig: async (ch: SyncTransportType) => configs.get(ch) as AutosyncConfig,
    writeConfig: async (ch: SyncTransportType, c: AutosyncConfig) => { configs.set(ch, c); },
    readSyncConfigFn: async (ch: SyncTransportType) => (ch === 'webdav'
      ? { schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dav' } }
      : { schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } }) as SyncConfig,
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
    setTimer: (fn: () => void, ms: number) => {
      seq += 1;
      timers.push({ id: seq, fn, ms, cleared: false });
      return seq as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (t: ReturnType<typeof setTimeout>) => {
      const rec = timers.find((x) => x.id === Number(t));
      if (rec !== undefined) rec.cleared = true;
    },
    minTriggerGapMs: 0,
  });
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 40; i += 1) await new Promise((r) => setImmediate(r));
  };
  scheduler.start();
  await flush();
  try {
    const gitTimer = timers.find((t) => !t.cleared && t.ms === 30 * MIN);
    assert.ok(gitTimer, 'git 的 30m interval 定时器应已排上');
    const gitTimerId = gitTimer.id;

    for (let round = 1; round <= 3; round += 1) {
      clock += 5 * MIN;
      const webdavTimer = timers.find((t) => !t.cleared && t.ms === 5 * MIN);
      assert.ok(webdavTimer, '第 ' + String(round) + ' 轮应有 webdav 的 5m 定时器');
      webdavTimer.cleared = true;
      webdavTimer.fn();
      await flush();
      const stillGit = timers.find((t) => t.id === gitTimerId);
      assert.equal(stillGit?.cleared, false, '第 ' + String(round) + ' 轮 webdav 到点后 git 的 30m 定时器不得被清除/重建');
    }
  } finally {
    scheduler.stop();
  }
});

/* ============ 2026-11-14 真机事故：待裁决无入口 + 每分钟一条历史（P0 / P1 / P2） ============ */

/** 真·取锁成功的锁端口：覆盖「预检 → 取锁 → 锁内重跑检测」这条真机路径。 */
function freeLockPort(): MutationLockPort {
  const token: MutationLockToken = { tokenId: 'tok-1', managerId: 'mgr-1', instanceId: 'inst-1', acquiredAt: 1_000_000_000_000 };
  return {
    acquire: async () => ({ state: 'ACQUIRED', token, detail: 'op=autosync' }),
    validate: (t: unknown): t is MutationLockToken => t === token,
    release: async () => undefined,
  };
}

/**
 * P0 回归：锁内重跑检测必须与预检同口径（localCheck）。
 *
 * 现场：remote-poll 每 60s 一轮，预检已按 localCheck:false 跳过本地导出（plugins 分区的 npm pack，
 * 实测单插件 44.7s/轮）；取锁后锁内重跑漏传该开关 → 预检省下的开销整轮还回去，而且它能证明
 * 「每 60s 真的在跑一次全量导出」。
 */
test('P0 回归：reason=remote-poll + 取到锁 → 锁内重跑也不得再跑本地全量导出', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  let localCalls = 0;
  const engine = {
    listSnapshots: async () => [],
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'skip']]),
  };
  const { scheduler } = makeScheduler({
    cfg,
    engine: engine as unknown as SyncEngine,
    history: [],
    mutationLock: freeLockPort(),
    detectRemoteNew: async () => true,
    detectLocalChange: async () => { localCalls += 1; return false; },
  });

  const result = await scheduler.runOnce('git', { reason: 'remote-poll' });
  assert.equal(localCalls, 0, '远端轮询轮在锁内也不得导出本地分区（P0 回归：锁内重跑漏传 localCheck）');
  assert.equal(result.status, 'success');
});

test('P0 反向控制：其它触发原因取到锁后，预检与锁内各检测一次本地改动（不能被优化成「只查一次」）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  let localCalls = 0;
  const engine = {
    listSnapshots: async () => [],
    push: async () => ({ ok: true, snapshotId: 'snap-x', sections: [] as never, warnings: [] }),
  };
  const { scheduler } = makeScheduler({
    cfg,
    engine: engine as unknown as SyncEngine,
    history: [],
    mutationLock: freeLockPort(),
    detectRemoteNew: async () => false,
    detectLocalChange: async () => { localCalls += 1; return true; },
  });

  const result = await scheduler.runOnce('git', { reason: 'local-change' });
  assert.equal(result.status, 'success');
  assert.equal(localCalls, 2, '预检一次 + 锁内重跑一次（同一口径，不因优化少查）');
});

/**
 * P1 回归：连续轮询撞上**同一个**结论时只记一条历史。
 *
 * 现场：sync-history 上限 200 条，其中 196 条是间隔精确 60s 的同一句 partial|conflict ——
 * 用户真正关心的「上次真实推进是什么时候」被自己的重复结论挤出记录。
 * 去重只针对「没有推进、结论逐字相同」的轮次：状态仍要刷新（lastRunAt / 计数照旧），
 * 否则会从「刷屏」变成「安静地卡住」。
 */
test('P1 回归：连续三轮撞同一冲突 → 历史只留一条，但 run 状态照旧刷新', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  let message = '远端最新快照 sync-remote 与本地基线 sync-base 不一致：本次推送未执行';
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => true,
    push: async () => ({ ok: false, snapshotId: '', sections: [] as never, warnings: [], conflict: true, message }),
  };
  const { scheduler, getEntries, getConfig } = makeScheduler({ cfg, engine, history: [] });

  const first = await scheduler.runOnce('git');
  const second = await scheduler.runOnce('git');
  const third = await scheduler.runOnce('git');

  for (const r of [first, second, third]) {
    assert.equal(r.skipReason, 'conflict');
    assert.equal(r.consecutiveFailures, 0, '冲突不是失败');
  }
  assert.equal(getEntries().length, 1, '同一结论连续三轮只记一条（真机现场是 196 条同一句）');
  assert.equal(getEntries()[0]!.status, 'skipped');
  assert.equal(getConfig().lastRunSkipReason, 'conflict', '状态仍然是活的：界面能说出为什么没同步');
  assert.equal(getConfig().lastRunStatus, 'skipped');

  // 结论变化 = 新事实：必须留新记录（换个远端快照就不是同一件事了）
  message = '远端最新快照 sync-newer 与本地基线 sync-base 不一致：本次推送未执行';
  await scheduler.runOnce('git');
  assert.equal(getEntries().length, 2, '冲突对象变了必须再记一条');
});

test('P1 回归：成功 / 失败轮照旧逐条记录（去重只吃掉重复的同一结论）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  let fail = false;
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => true,
    push: async () => (fail
      ? { ok: false, snapshotId: '', sections: [] as never, warnings: [], message: 'git push 失败: Connection timed out' }
      : { ok: true, snapshotId: 'snap-ok', sections: [] as never, warnings: [] }),
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });

  await scheduler.runOnce('git');
  await scheduler.runOnce('git');
  assert.equal(getEntries().length, 2, '两次成功各自是推进，必须都留痕');

  fail = true;
  await scheduler.runOnce('git');
  await scheduler.runOnce('git');
  assert.equal(getEntries().length, 4, '失败必须逐条可见（不合并、不吞）');
  assert.deepEqual(getEntries().slice(2).map((e) => e.status), ['failed', 'failed']);
});

/**
 * P2 回归：冲突分区必须落成**持久**的待裁决记录。
 *
 * 修复前：autosync 检测到下行冲突就 return，从不写 pendingMerge（只有人工合并写回路径会写），
 * 于是首页只有一枚「待裁决」徽章、同步页没有可打开的裁决对象 —— 用户既看不到入口，也不知道
 * 等的是哪几个分区。
 */
test('P2 回归：push 被远端推进挡下 → 冲突分区落进待裁决（recordPendingMerge）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const recorded: string[][] = [];
  const engine = {
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => true,
    merge: async (): Promise<MergePlan> => makeMergePlan([['plugins', 'conflict']]),
    push: async () => ({
      ok: false, snapshotId: '', sections: [] as never, warnings: [], conflict: true,
      message: '远端最新快照 sync-remote 与本地基线 sync-base 不一致：本次推送未执行',
    }),
    recordPendingMerge: async (sections: readonly string[]) => { recorded.push([...sections]); return null; },
  };
  const { scheduler } = makeScheduler({
    cfg, engine: engine as unknown as SyncEngine, history: [],
    detectRemoteNew: async () => true,
    detectLocalChange: async () => true,
  });

  const result = await scheduler.runOnce('git');
  assert.equal(result.skipReason, 'conflict');
  assert.deepEqual(result.conflictedSections, ['plugins']);
  assert.deepEqual(recorded, [['plugins']], '冲突分区必须落成待裁决对象，否则首页徽章没有去处');
});

test('P2 回归：本机无改动的下行冲突（skipped）同样要落待裁决', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const recorded: string[][] = [];
  const engine = {
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'conflict'], ['plugins', 'conflict']]),
    recordPendingMerge: async (sections: readonly string[]) => { recorded.push([...sections]); return null; },
  };
  const { scheduler } = makeScheduler({
    cfg, engine: engine as unknown as SyncEngine, history: [],
    detectRemoteNew: async () => true,
    detectLocalChange: async () => false,
  });

  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'skipped');
  assert.equal(result.skipReason, 'conflict');
  assert.deepEqual(recorded, [['settings', 'plugins']]);
});

test('P2 反向控制：干净的成功轮不写待裁决（不能凭空挂一条「等你裁决」）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const recorded: string[][] = [];
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => true,
    push: async () => ({ ok: true, snapshotId: 'snap-clean', sections: [] as never, warnings: [] }),
    recordPendingMerge: async (sections: readonly string[]) => { recorded.push([...sections]); return null; },
  };
  const { scheduler } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.equal(result.status, 'success');
  assert.deepEqual(recorded, []);
});

test('Group C(a): autoApplyTier=low 纯下行扣下中风险分区 → pendingMerge 落盘 + partial(conflict) + 历史 conflictedSections 含该分区', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    autoApplyTier: 'low',
  };
  const recorded: string[][] = [];
  const applied: string[][] = [];
  const engine = {
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async (plan: { autoApply: MergeSectionResult[] }) => {
      const ids = plan.autoApply.map((s) => s.id);
      applied.push(ids);
      return { ok: true, applied: ids, restoreId: 'r1', rolledBack: false, review: [], warnings: [] };
    },
    push: async () => { throw new Error('纯下行轮不应 push'); },
    recordPendingMerge: async (sections: readonly string[]) => { recorded.push([...sections]); return null; },
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine: engine as unknown as SyncEngine, history: [] });
  const result = await scheduler.runOnce('git');
  assert.deepEqual(applied, [['settings']]);
  assert.equal(result.status, 'partial', 'deferredSections 非空时纯下行轮绝不能报 success');
  assert.equal(result.skipReason, 'conflict');
  assert.deepEqual(result.conflictedSections, ['plugins']);
  assert.deepEqual(recorded, [['plugins']], '纯下行扣下的 deferredSections 必须写入 pendingMerge');
  const hist = getEntries().find((e) => e.status === 'partial');
  assert.deepEqual(hist?.conflictedSections, ['plugins']);
  assert.equal(hist?.skipReason, 'conflict');
});

test('Group C(b): 启动轮纯下行扣下叶级冲突（heldLeafSections）→ pendingMerge 必有记录', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  const recorded: string[][] = [];
  const engine = {
    hasNewRemoteSnapshot: async () => true,
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: true,
      applied: ['settings'] as never,
      restoreId: 'r1',
      rolledBack: false,
      review: [{ id: 'patch:line-a', sectionId: 'plugins' as never, kind: 'key' as const, description: '叶级冲突' }],
      warnings: ['有 1 个叶级冲突未裁决（分区：plugins）'],
    }),
    recordPendingMerge: async (sections: readonly string[]) => { recorded.push([...sections]); return null; },
  };
  const { scheduler } = makeScheduler({ cfg, engine: engine as unknown as SyncEngine, history: [] });
  const result = await scheduler.runOnce('git', { startup: true, reason: 'startup' });
  assert.equal(result.status, 'partial');
  assert.equal(result.skipReason, 'conflict');
  assert.deepEqual(recorded, [['plugins']], '启动轮扣下的叶级冲突必须进 pendingMerge');
});

test('Group D（P0-2）：upToDate 空轮不洗白 failed 状态与连续失败计数；3 连败告警照常触发；真实成功后才清零', async () => {
  let nowMs = Date.parse('2026-11-18T10:00:00.000Z');
  const warnings: string[] = [];
  let shouldFail = true;
  let dirty = true;
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: true,
  };
  let saved = cfg;
  const engine = {
    hasNewRemoteSnapshot: async () => false,
    hasLocalChanges: async () => dirty,
    push: async () => {
      if (shouldFail) throw new Error('502 Bad Gateway');
      return { ok: true, snapshotId: 'snap-ok', sections: [] as never, warnings: [] };
    },
  };
  const logger = {
    level: 'info' as const,
    debug: () => {},
    info: () => {},
    warn: (m: string) => { warnings.push(m); },
    error: () => {},
  };
  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp',
    host: { log: logger },
    makeSyncEngine: () => engine as unknown as SyncEngine,
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(nowMs),
    readConfig: async () => saved,
    writeConfig: async (_ch, c) => { saved = c; },
    readSyncConfigFn: async () => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'git@github.com:foo/bar.git' } }),
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
  });

  // 第 1 次真实失败（T0）
  const r1 = await scheduler.runOnce('git', { reason: 'local-change' });
  assert.equal(r1.status, 'failed');
  assert.equal(saved.lastRunStatus, 'failed');
  assert.equal(saved.consecutiveFailures, 1);
  assert.equal(saved.lastRunMessage, '502 Bad Gateway');
  assert.equal(saved.lastSyncAt, '2026-11-18T10:00:00.000Z');

  // 第 1 次 remote-poll 空轮（T0 + 5m）：localCheck=false → upToDate
  nowMs += 5 * 60_000;
  const poll1 = await scheduler.runOnce('git', { reason: 'remote-poll' });
  assert.equal(poll1.skipReason, 'upToDate');
  assert.equal(poll1.consecutiveFailures, 1);
  assert.equal(saved.lastRunAt, '2026-11-18T10:05:00.000Z', '检查时间刷新');
  assert.equal(saved.lastCheckStatus, 'upToDate');
  assert.equal(saved.lastSyncAt, '2026-11-18T10:00:00.000Z', '真实结论时间保持失败那一刻');
  assert.equal(saved.lastRunStatus, 'failed', 'upToDate 空轮不得洗白 failed');
  assert.equal(saved.lastRunMessage, '502 Bad Gateway', '错误原文必须保留');
  assert.equal(saved.consecutiveFailures, 1, '连续失败计数不得归零');

  // 第 2 次失败（T0 + 10m）+ 第 2 次 remote-poll（T0 + 15m）
  nowMs += 5 * 60_000;
  await scheduler.runOnce('git', { reason: 'local-change' });
  assert.equal(saved.consecutiveFailures, 2);
  nowMs += 5 * 60_000;
  await scheduler.runOnce('git', { reason: 'remote-poll' });
  assert.equal(saved.consecutiveFailures, 2);
  assert.equal(saved.lastRunStatus, 'failed');
  assert.equal(warnings.length, 0, '2 连败尚未达告警阈值');

  // 第 3 次失败（T0 + 20m）→ 跨过空轮后仍顺利累计到 3 并触发告警
  nowMs += 5 * 60_000;
  await scheduler.runOnce('git', { reason: 'local-change' });
  assert.equal(saved.consecutiveFailures, 3);
  assert.ok(warnings.some((w) => w.includes('连续失败 3 次')), '跨空轮 3 连败必须触发告警: ' + JSON.stringify(warnings));

  // 第 4 次：网络恢复且真实 push 成功（T0 + 25m）→ 清零失败计数、恢复 success
  nowMs += 5 * 60_000;
  shouldFail = false;
  dirty = true;
  const okRun = await scheduler.runOnce('git', { reason: 'local-change' });
  assert.equal(okRun.status, 'success');
  assert.equal(okRun.consecutiveFailures, 0);
  assert.equal(saved.lastRunStatus, 'success');
  assert.equal(saved.consecutiveFailures, 0);
  assert.equal(saved.lastRunMessage, '');
  assert.equal(saved.lastSyncAt, '2026-11-18T10:25:00.000Z');
  assert.equal(saved.lastSuccessAt, '2026-11-18T10:25:00.000Z');
});

test('I 项：单轮自动同步（远端有新快照 + 本地有改动）复用本地导出，未改动分区最多 export 一次且写盘分区按需失效', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-round-cache-'));
  try {
    const devA = makeContext('win32', 'C:\\Users\\alice');
    devA.settings.ns.set('general', { value: { theme: 'light' }, revision: 1, secrets: [] });
    await devA.fs.writeFile('AGENTS.md', new TextEncoder().encode('# base rules\n'));
    // devB 初始注册同 namespace（供 settings importer 写入）但取不同值，拉取 initPlan 后建立同一祖先基线
    const devB = makeContext('win32', 'C:\\Users\\alice');
    devB.settings.ns.set('general', { value: { theme: 'init' }, revision: 0, secrets: [] });

    const adaptersA = createAdapters({ namespaces: ['general'] });
    const adaptersB = createAdapters({ namespaces: ['general'] });
    const transport = new E2eTransport();
    const stateB = path.join(tmp, 'state-b');
    await fs.mkdir(stateB, { recursive: true });

    const engineA = new SyncEngine({
      ctx: devA,
      transport,
      stateDir: path.join(tmp, 'state-a'),
      adapters: adaptersA,
      sections: ['settings', 'agentInstructions', 'plugins'],
      importer: new Importer({ ctx: devA, adapters: adaptersA, snapshotStore: new MemSnapshotStore() }),
      now: () => new Date('2026-11-18T12:00:00.000Z'),
    });
    await engineA.push({ force: true });

    // 计数包装 adaptersB 各个 adapter.export（直接覆写实例属性，保留适配器类原型方法供 Importer 使用）
    const exportCounts = new Map<string, number>();
    for (const adapter of adaptersB) {
      const origExport = adapter.export.bind(adapter);
      adapter.export = async (...args: Parameters<typeof adapter.export>) => {
        exportCounts.set(adapter.id, (exportCounts.get(adapter.id) ?? 0) + 1);
        return origExport(...args);
      };
    }

    const engineB = new SyncEngine({
      ctx: devB,
      transport,
      stateDir: stateB,
      localSnapshotsDir: path.join(tmp, 'local-snaps-b'),
      adapters: adaptersB,
      sections: ['settings', 'agentInstructions', 'plugins'],
      importer: new Importer({ ctx: devB, adapters: adaptersB, snapshotStore: new MemSnapshotStore() }),
      now: () => new Date('2026-11-18T12:05:00.000Z'),
    });
    // devB 先拉一次并以 useRemote 建好同一起点基线
    const initPlan = await engineB.merge();
    const initReport = await engineB.applyMergeResolutions(
      initPlan.sections
        .filter((s) => s.decision === 'conflict')
        .map((s) => ({ id: s.id, action: 'useRemote' as const })),
    );
    assert.equal(initReport.ok, true, 'initReport: ' + JSON.stringify(initReport));
    assert.deepEqual(initReport.pendingConflicts, [], 'init pending: ' + JSON.stringify(initReport));

    // devA 改 settings 并推送远端新快照；devB 本机只改 agentInstructions；plugins 两端均未写 →
    // 触发「远端有新 + 本地有改」一轮完整双向同步
    devA.settings.ns.set('general', { value: { theme: 'dark' }, revision: 2, secrets: [] });
    await engineA.push({ force: true });
    await devB.fs.writeFile('AGENTS.md', new TextEncoder().encode('# local updated rules\n'));

    exportCounts.clear();
    let cfg: AutosyncConfig = {
      enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0, realtime: true,
    };
    const scheduler = new AutoSyncScheduler({
      syncDir: stateB,
      host: { log: nullLogger() },
      makeSyncEngine: () => engineB,
      msg: (k: string) => k,
      runs: new RunRegistry(),
      now: () => new Date('2026-11-18T12:10:00.000Z'),
      readConfig: async (_channel: SyncTransportType) => cfg,
      writeConfig: async (_channel: SyncTransportType, next: AutosyncConfig) => { cfg = next; },
      readSyncConfigFn: async (_channel: SyncTransportType) =>
        ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://example.com/repo.git' } }) as SyncConfig,
      readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
      appendHistoryFn: async () => {},
      setTimer: () => 0 as unknown as ReturnType<typeof setTimeout>,
      clearTimer: () => {},
      minTriggerGapMs: 0,
    });

    const res = await scheduler.runOnce('git', { reason: 'local-change' });
    assert.equal(res.direction, 'both', 'unexpected direction: ' + JSON.stringify(res));
    assert.ok(Boolean(res.pushedSnapshotId), '本地改动必须推上远端: ' + JSON.stringify(res));
    assert.equal((devB.settings.ns.get('general')?.value as { theme?: string } | undefined)?.theme, 'dark', '远端 settings 改动必须正常写盘');
    assert.equal(
      exportCounts.get('plugins'),
      1,
      `未被 applyMergePlan 写入的 plugins 整轮（hasLocalChanges + merge + push）只允许 export 1 次，实测=${exportCounts.get('plugins')}`,
    );
    assert.equal(
      exportCounts.get('settings'),
      3,
      `被 applyMergePlan 写入的 settings 仅在写入前 1 次 + exportAppliedSections 1 次 + 失效后 push 1 次，实测=${exportCounts.get('settings')}`,
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('J 项：连续失败按指数退避拉长定时器与 lastRunNextRetryAt（1h 封顶），恢复成功后清零退避', async () => {
  let nowMs = Date.parse('2026-11-18T12:00:00.000Z');
  let shouldFail = true;
  let pushCalls = 0;
  const scheduledDelays: number[] = [];
  const timerCallbacks: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];

  let cfg: AutosyncConfig = {
    enabled: true,
    interval: '30m',
    startupMinIntervalMs: 300_000,
    consecutiveFailures: 0,
    realtime: true,
    remoteCheckMs: 5 * 60_000,
    // 跳过启动轮以便精确观察定时器和失败退避演变
    lastSuccessAt: '2026-11-18T11:59:00.000Z',
  };
  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp',
    host: { log: nullLogger() },
    makeSyncEngine: () => ({
      listSnapshots: async () => [],
      hasNewRemoteSnapshot: async () => false,
      hasLocalChanges: async () => true,
      async push() {
        pushCalls += 1;
        if (shouldFail) throw new Error('connect ETIMEDOUT');
        return { ok: true, snapshotId: 'snap-recovered', sections: ['settings'], warnings: [] };
      },
    } as unknown as SyncEngine),
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date(nowMs),
    readConfig: async () => cfg,
    writeConfig: async (_ch, next) => { cfg = next; },
    readSyncConfigFn: async () => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://example.com/repo.git' } }) as SyncConfig,
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
    setTimer: (fn, ms) => {
      const entry = { fn, ms, cleared: false };
      timerCallbacks.push(entry);
      scheduledDelays.push(ms);
      return entry as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (handle) => {
      (handle as unknown as { cleared: boolean }).cleared = true;
    },
    minTriggerGapMs: 0,
  });

  scheduler.start();
  await tick();
  await tick();
  assert.ok(scheduledDelays.includes(5 * 60_000), '初始 remote-poll 为 5m: ' + JSON.stringify(scheduledDelays));

  // 第 1 次失败（T0）→ 5m * 2 = 10m
  await scheduler.runOnce('git', { reason: 'local-change' });
  await tick();
  assert.equal(cfg.consecutiveFailures, 1);
  assert.equal(cfg.lastRunNextRetryAt, new Date(nowMs + 10 * 60_000).toISOString());
  const activePollDelay1 = timerCallbacks.filter((t) => !t.cleared).map((t) => t.ms);
  assert.ok(activePollDelay1.includes(10 * 60_000), '1 连败后定时器重排为 10m: ' + JSON.stringify(activePollDelay1));

  // 退避窗口内 trigger('remote-poll') 必须被节流，而 manual 照常执行
  const beforePollCalls = pushCalls;
  nowMs += 5 * 60_000;
  scheduler.trigger('git', 'remote-poll');
  await tick();
  assert.equal(pushCalls, beforePollCalls, '退避期内不得再跑 remote-poll 形成失败风暴');

  // 推进到第 1 次退避窗口之后再败 3 次：20m → 40m → 60m（1h 封顶）
  nowMs += 6 * 60_000; // T0 + 11m
  await scheduler.runOnce('git', { reason: 'manual' });
  assert.equal(cfg.consecutiveFailures, 2);
  assert.equal(cfg.lastRunNextRetryAt, new Date(nowMs + 20 * 60_000).toISOString());

  nowMs += 25 * 60_000;
  await scheduler.runOnce('git', { reason: 'manual' });
  assert.equal(cfg.consecutiveFailures, 3);
  assert.equal(cfg.lastRunNextRetryAt, new Date(nowMs + 40 * 60_000).toISOString());

  nowMs += 45 * 60_000;
  await scheduler.runOnce('git', { reason: 'manual' });
  assert.equal(cfg.consecutiveFailures, 4);
  assert.equal(cfg.lastRunNextRetryAt, new Date(nowMs + 60 * 60_000).toISOString(), '连续失败 >=4 次退避封顶 1h');

  // 恢复成功后必须清除退避时间，定时恢复为 5m
  shouldFail = false;
  nowMs += 65 * 60_000;
  const recovered = await scheduler.runOnce('git', { reason: 'manual' });
  assert.equal(recovered.status, 'success');
  assert.equal(cfg.consecutiveFailures, 0);
  assert.equal(cfg.lastRunNextRetryAt, undefined);
  scheduler.stop();
});

test('J 项：local-change 撞短暂 mutation-locked 时安排补偿重试并丢不掉脏标志；stale 残留锁不空转', async () => {
  let lockState: 'LOCKED' | 'ACQUIRED' | 'STALE_LOCK_DETECTED' = 'LOCKED';
  let localDirty = true;
  let pushCalls = 0;
  const retryTimers: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];

  let cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300_000, consecutiveFailures: 0, realtime: true,
  };
  const lockPort = {
    async acquire() {
      if (lockState === 'ACQUIRED') {
        return { state: 'ACQUIRED' as const, token: { ownershipPath: '/tmp/lock', instanceId: 'i1', acquiredAt: 1 } };
      }
      if (lockState === 'STALE_LOCK_DETECTED') {
        return { state: 'STALE_LOCK_DETECTED' as const, token: null };
      }
      return { state: 'LOCKED' as const, token: null };
    },
    async release() {},
    validate() { return true; },
  } as unknown as import('../utils/env-lock.ts').MutationLockPort;

  const scheduler = new AutoSyncScheduler({
    syncDir: '/tmp',
    host: { log: nullLogger() },
    mutationLock: lockPort,
    makeSyncEngine: () => ({
      listSnapshots: async () => [],
      hasNewRemoteSnapshot: async () => false,
      hasLocalChanges: async () => localDirty,
      async push() {
        pushCalls += 1;
        localDirty = false;
        return { ok: true, snapshotId: 'snap-after-lock', sections: ['settings'], warnings: [] };
      },
    } as unknown as SyncEngine),
    msg: (k: string) => k,
    runs: new RunRegistry(),
    now: () => new Date('2026-11-18T12:00:00.000Z'),
    readConfig: async () => cfg,
    writeConfig: async (_ch, next) => { cfg = next; },
    readSyncConfigFn: async () => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://example.com/repo.git' } }) as SyncConfig,
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
    setTimer: (fn, ms) => {
      const rec = { fn, ms, cleared: false };
      retryTimers.push(rec);
      return rec as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (h) => {
      (h as unknown as { cleared: boolean }).cleared = true;
    },
    minTriggerGapMs: 0,
    lockRetryDelayMs: 1200,
  });

  // 1) local-change 撞短暂活跃锁 → skipped(mutation-locked) 且排队 1200ms 补偿重试
  const lockedRes = await scheduler.runOnce('git', { reason: 'local-change' });
  assert.equal(lockedRes.skipReason, 'mutation-locked');
  assert.equal(pushCalls, 0);
  const firstRetry = retryTimers.find((t) => !t.cleared);
  assert.ok(firstRetry !== undefined && firstRetry.ms === 1200, '撞活跃锁后必须排 1200ms 补偿定时器');

  // 2) 若远端轮询先到期，也因待补推标志自动升级查本地；此时锁释放 → 一举推上远端并清空补偿标记
  lockState = 'ACQUIRED';
  await scheduler.runOnce('git', { reason: 'remote-poll' });
  assert.equal(pushCalls, 1, 'pendingDirty 存在时即使 remote-poll 也要检查并补推本地改动');
  assert.equal(retryTimers.every((t) => t.cleared), true, '成功推送后残留锁重试定时器必须清理');

  // 3) stale 残留锁不会空转排补偿定时器
  retryTimers.length = 0;
  localDirty = true;
  lockState = 'STALE_LOCK_DETECTED';
  const staleRes = await scheduler.runOnce('git', { reason: 'local-change' });
  assert.equal(staleRes.skipReason, 'mutation-lock-stale');
  assert.equal(retryTimers.length, 0, 'stale 残留锁不能自愈，绝不空转重试');
  scheduler.stop();
});



test('unlanded-skip-reason: 只因「上一轮没落地」被扣下 ⇒ 跳因自己一档，绝不记成 all-conflicted', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };

  // ① 整轮只因为 unlanded 被扣下：引擎回 skipped:'all-unlanded'，下行也没落地 → skipped + all-unlanded
  const allUnlandedPush = async (): Promise<Partial<import('./sync-engine.ts').SyncPushReport>> => ({
    ok: true, snapshotId: '', sections: [] as never,
    skipped: 'all-unlanded',
    warnings: ['没有可推送的分区：plugins 上一轮未完整落地'],
    message: '没有可推送的分区：plugins 上一轮未完整落地',
  });
  const engine1 = {
    merge: async (): Promise<MergePlan> => makeMergePlan([['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: true, applied: [], restoreId: 'r1', rolledBack: false, review: [], warnings: [],
      ineffective: [{ itemId: 'plugin:@acme/x', adapter: 'plugin', category: 'plugin-install', sectionId: 'plugins' as SectionId }],
    }),
    push: allUnlandedPush as never,
  };
  const a = makeScheduler({ cfg, engine: engine1, history: [], unlanded: ['plugins'] });
  const allHeld = await a.scheduler.runOnce('git');
  assert.equal(allHeld.status, 'skipped', '一个分区都没上行 = 成功但跳过');
  assert.equal(allHeld.skipReason, 'all-unlanded', '必须有自己一档，用户才知道要等干净落地');
  assert.notEqual(allHeld.skipReason, 'all-conflicted', '不得复用 all-conflicted：那些分区没有待裁决');
  assert.equal(allHeld.conflictedSections, undefined, '不得把 unlanded 报成待裁决分区');
  const entryAll = a.getEntries().at(-1);
  assert.equal(entryAll?.skipReason, 'all-unlanded', '历史条目同口径');
  assert.ok((allHeld.warnings ?? []).length > 0, '扣下说明必须上屏');

  // ② 其它分区照推、只有 unlanded 被扣：partial + skipReason:'unlanded' + 专用文案键
  const engine2 = {
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: true, applied: ['settings'], restoreId: 'r1', rolledBack: false, review: [], warnings: [],
      ineffective: [{ itemId: 'plugin:@acme/x', adapter: 'plugin', category: 'plugin-install', sectionId: 'plugins' as SectionId }],
    }),
    push: async () => ({ ok: true, snapshotId: 'snap-1', sections: ['settings'] as never, warnings: [] }),
  };
  const b = makeScheduler({ cfg, engine: engine2, history: [], unlanded: ['plugins'] });
  const partial = await b.scheduler.runOnce('git');
  assert.equal(partial.status, 'partial', '没全做完不得报 success: ' + JSON.stringify({ error: partial.error, warnings: partial.warnings }));
  assert.equal(partial.skipReason, 'unlanded', '不是 conflict、不是 warning，是 unlanded');
  assert.notEqual(partial.skipReason, 'all-conflicted');
  assert.ok(
    (partial.warnings ?? []).includes('sync.autosyncUnlandedHeld'),
    '必须用专用文案键说清「为什么这个分区没上行」: ' + JSON.stringify(partial.warnings),
  );
  assert.equal(partial.conflictedSections, undefined, 'unlanded 不得出现在待处理分区里');
  assert.ok(
    b.getEntries().some((e) => e.skipReason === 'unlanded' && e.status === 'partial'),
    '历史条目也要带 unlanded 跳因',
  );

  // ③ 纯下行（无本地改动可推）同样要反映 unlanded，并带自己的跳因与文案键
  const engine3 = {
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: true, applied: ['settings'], restoreId: 'r1', rolledBack: false, review: [], warnings: [],
      ineffective: [{ itemId: 'plugin:@acme/x', adapter: 'plugin', category: 'plugin-install', sectionId: 'plugins' as SectionId }],
    }),
    push: async () => { throw new Error('纯下行不得 push'); },
  };
  const c = makeScheduler({ cfg, engine: engine3, history: [], unlanded: ['plugins'] });
  const pullOnly = await c.scheduler.runOnce('git');
  assert.equal(pullOnly.direction, 'pull');
  assert.equal(pullOnly.status, 'partial', '下行有未落地 ⇒ partial（degraded 必须显式含 unlanded）');
  assert.equal(pullOnly.skipReason, 'unlanded', '跳因不得复用 conflict / warning');
  assert.ok(
    (pullOnly.warnings ?? []).includes('sync.autosyncUnlandedHeld'),
    '纯下行也要说清未落地: ' + JSON.stringify(pullOnly.warnings),
  );
});

test('unlanded-dropped-skip-reason: 未落地守卫拒绝是「按设计扣下」，不得记成冲突或通道失败（issue #158）', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  // 引擎侧只回一件事：这轮被未落地守卫拒了（`skipped` 单开一档、`conflict` 不置位 —— 两条都是 #158 的契约）。
  const guardReport = async (): Promise<Partial<import('./sync-engine.ts').SyncPushReport>> => ({
    ok: true, snapshotId: '', sections: [] as never,
    skipped: 'unlanded-dropped',
    message: '本轮推送未执行：plugins 上一轮未完整落地，而远端已有这些分区的新版本',
  });

  // ① 零落地 ⇒ skipped + 自己的跳因；连续失败计数不涨、不发通知（不是同步通道坏了）。
  let notified = 0;
  const engine1 = {
    merge: async (): Promise<MergePlan> => makeMergePlan([['plugins', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: true, applied: [], restoreId: 'r1', rolledBack: false, review: [], warnings: [],
      ineffective: [{ itemId: 'plugin:@acme/x', adapter: 'plugin', category: 'plugin-install', sectionId: 'plugins' as SectionId }],
    }),
    push: guardReport as never,
    consecutiveFailures: () => notified++,
  };
  const a = makeScheduler({ cfg, engine: engine1, history: [], unlanded: ['plugins'] });
  const held = await a.scheduler.runOnce('git');
  assert.equal(held.status, 'skipped', '一个分区都没写也没上行 = 成功但跳过');
  assert.equal(held.skipReason, 'unlanded-dropped', '必须自己一档：#158 的拒绝既不是冲突也不是故障');
  assert.notEqual(held.skipReason, 'conflict');
  assert.equal(held.conflictedSections, undefined, '不得把未落地分区报成待裁决（用户会去找一个点不出东西的入口）');
  assert.equal(held.consecutiveFailures, 0, '按设计扣下不累计连续失败');
  assert.equal(a.getConfig().consecutiveFailures, 0);
  assert.ok(
    (held.warnings ?? []).includes('sync.autosyncUnlandedHeld'),
    '必须带上「哪些分区仍未落地」的说明：' + JSON.stringify(held.warnings),
  );
  const entryHeld = a.getEntries().at(-1);
  assert.equal(entryHeld?.skipReason, 'unlanded-dropped', '台账同码（界面据它渲染原因，不渲染裸码）');
  assert.equal(entryHeld?.status, 'skipped');

  // ② Phase B 已部分落地 ⇒ partial（不是 skipped，也不是 failed）；跳因与台账同样单开一档。
  const engine2 = {
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote']]),
    applyMergePlan: async () => ({
      ok: true, applied: ['settings' as SectionId], restoreId: 'r1', rolledBack: false, review: [], warnings: [],
      ineffective: [{ itemId: 'plugin:@acme/x', adapter: 'plugin', category: 'plugin-install', sectionId: 'plugins' as SectionId }],
    }),
    push: guardReport as never,
  };
  const b = makeScheduler({ cfg, engine: engine2, history: [], unlanded: ['plugins'] });
  const partial = await b.scheduler.runOnce('git');
  assert.equal(partial.status, 'partial', '写下去了一部分却被上行守卫挡下：' + JSON.stringify({ error: partial.error, warnings: partial.warnings }));
  assert.equal(partial.skipReason, 'unlanded-dropped');
  assert.deepEqual(partial.appliedSections, ['settings']);
  assert.equal(partial.conflictedSections, undefined);
  assert.equal(partial.consecutiveFailures, 0);
  assert.ok(
    b.getEntries().some((e) => e.skipReason === 'unlanded-dropped' && e.status === 'partial'),
    '台账必须同时留下 partial 与这档跳因',
  );
  assert.equal(notified, 0, '不得因这条拒绝发「连接失败」类通知');
});


// ───────────────────────── 计划 §11 对抗场景（仓库级） ─────────────────────────

test('X-1 · 空值白名单 autoApplySections=[] ⇒ 零本地写入、零上行、不累计失败', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    autoApplySections: [],
  };
  let applyCalls = 0;
  let pushCalls = 0;
  const engine = {
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async () => {
      applyCalls++;
      return { ok: true, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false, review: [], warnings: [] };
    },
    push: async () => {
      pushCalls++;
      return { ok: true, snapshotId: 'snap-x1', sections: [] as never, warnings: [] };
    },
    recordPendingMerge: async () => null,
  };
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const result = await scheduler.runOnce('git');

  // 零应用 + 零失败 ⇒ skipped（不是 partial）：本轮什么都没写、也没失败，
  // 报 partial 会让「按策略扣下」看起来像写坏了。跳因保持 'conflict'（review 里确实都是待人工确认）。
  assert.equal(result.status, 'skipped');
  assert.equal(result.skipReason, 'conflict');
  // 白名单为空 ⇒ 没有任何分区可自动应用 ⇒ 引擎写路径一次都不许被调（零本地写入、基线不变）。
  assert.equal(applyCalls, 0);
  assert.equal(pushCalls, 0);
  assert.deepEqual(result.appliedSections, []);
  assert.deepEqual(result.conflictedSections, ['settings', 'plugins']);
  // 不是 failed：连续失败计数不增（cfg 原本就是 0）。
  assert.equal(result.consecutiveFailures, 0);
  assert.equal(getConfig().consecutiveFailures, 0);
  assert.equal(getConfig().lastRunStatus, 'skipped');
  // 全轮只写一条历史。
  const entries = getEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.status, 'skipped');
  assert.equal(entries[0]?.skipReason, 'conflict');
  assert.equal(entries[0]?.failureCountAtRun, 0);
  assert.deepEqual(entries[0]?.appliedSections, []);
});

test('X-2 · 满值白名单 ≡ autoApplyTier=medium（白名单优先于 tier）', async () => {
  const allCandidates = autoApplyCandidates(SECTION_IDS).map((c) => c.id);
  assert.equal(allCandidates.length, 11, '候选面本身变了就得重估这条等价性');
  const planIds = allCandidates.map((id) => [id, 'useRemote'] as [string, MergeSectionResult['decision']]);
  const capture = async (tier?: AutosyncConfig['autoApplyTier']) => {
    const cfg: AutosyncConfig = {
      enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
      autoApplySections: [...allCandidates],
      ...(tier !== undefined ? { autoApplyTier: tier } : {}),
    };
    let seen: { auto: string[]; review: string[] } = { auto: [], review: [] };
    const engine = {
      hasLocalChanges: async () => false,
      merge: async (): Promise<MergePlan> => makeMergePlan(planIds),
      applyMergePlan: async (plan: unknown) => {
        const p = plan as { autoApply: Array<{ id: string }>; review: Array<{ id: string }> };
        seen = { auto: p.autoApply.map((s) => s.id), review: p.review.map((s) => s.id) };
        return { ok: true, applied: p.autoApply.map((s) => s.id) as never, restoreId: 'r1', rolledBack: false, review: [], warnings: [] };
      },
      push: async () => ({ ok: true, snapshotId: 'snap-x2', sections: [] as never, warnings: [] }),
    };
    const { scheduler } = makeScheduler({ cfg, engine, history: [] });
    await scheduler.runOnce('git');
    return seen;
  };
  const dflt = await capture(undefined);
  const medium = await capture('medium');
  // 满值白名单 ⇒ 候选全部进 autoApply，review 为空（与 tier 无关）。
  assert.deepEqual([...dflt.auto].sort(), [...allCandidates].sort());
  assert.deepEqual(dflt.review, []);
  // 白名单优先于 tier：缺省 tier 与显式 medium 必须逐项相同。
  assert.deepEqual([...dflt.auto].sort(), [...medium.auto].sort());
  assert.deepEqual([...dflt.review].sort(), [...medium.review].sort());
});

test('X-7 · 并发重入 ⇒ 只跑一轮，第二次 skipped 且零副作用', async () => {
  const cfg: AutosyncConfig = { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 };
  let release: () => void = () => {};
  const gate = new Promise<void>((res) => { release = res; });
  let mergeCalls = 0;
  let applyCalls = 0;
  let pushCalls = 0;
  const engine = {
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => {
      mergeCalls++;
      await gate;
      return makeMergePlan([['settings', 'useRemote']]);
    },
    applyMergePlan: async () => {
      applyCalls++;
      return { ok: true, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false, review: [], warnings: [] };
    },
    push: async () => {
      pushCalls++;
      return { ok: true, snapshotId: 'snap-x7', sections: [] as never, warnings: [] };
    },
  };
  const { scheduler, getEntries } = makeScheduler({ cfg, engine, history: [] });
  const first = scheduler.runOnce('git');
  const second = await scheduler.runOnce('git');
  assert.equal(getEntries().length, 0, '第二轮不得写历史（此时第一轮还没结束）');
  release();
  const firstResult = await first;

  assert.equal(firstResult.status, 'success');
  assert.deepEqual(firstResult.appliedSections, ['settings']);
  // 「判 + 置位」在 runOnce 的同一同步段、任何 await 之前 ⇒ 并发调用直接被挡成 running，
  // 不进 runOnceInternal，因此也不会生成一个不写历史的悬空 historyId。
  assert.equal(second.status, 'skipped');
  assert.equal(second.direction, 'none');
  assert.equal(second.skipReason, 'running');
  assert.equal(second.historyId, '');
  assert.equal(second.consecutiveFailures, 0);
  // 第二轮一个引擎写路径都没进：不 merge（mergeCalls 仍是 1）、不 apply、不 push。
  assert.equal(mergeCalls, 1);
  assert.equal(applyCalls, 1);
  assert.equal(pushCalls, 0);
  // 整轮只有第一轮那一条历史。
  const entries = getEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.status, 'success');
});

test('X-8 · apply 期间改写盘上配置 ⇒ 本轮按旧值、下一轮按新值（每轮开头重读）', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    autoApplySections: ['settings'],
  };
  const plans: Array<{ auto: string[]; review: string[] }> = [];
  let getCfg: () => AutosyncConfig = () => cfg;
  const engine = {
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']]),
    applyMergePlan: async (plan: unknown) => {
      const p = plan as { autoApply: Array<{ id: string }>; review: Array<{ id: string }> };
      plans.push({ auto: p.autoApply.map((s) => s.id), review: p.review.map((s) => s.id) });
      if (plans.length === 1) getCfg().autoApplySections = ['plugins']; // apply 执行期间盘上配置被外部改写
      return { ok: true, applied: p.autoApply.map((s) => s.id) as never, restoreId: 'r1', rolledBack: false, review: [], warnings: [] };
    },
    push: async () => ({ ok: true, snapshotId: 'snap-x8', sections: [] as never, warnings: [] }),
  };
  const made = makeScheduler({ cfg, engine, history: [] });
  getCfg = made.getConfig;
  const r1 = await made.scheduler.runOnce('git');
  const r2 = await made.scheduler.runOnce('git');

  // 本轮用的是开跑那一刻读到的配置（['settings']），改写只影响下一轮。
  assert.deepEqual(plans[0]?.auto, ['settings']);
  assert.deepEqual(plans[0]?.review, ['plugins']);
  assert.deepEqual(r1.appliedSections, ['settings']);
  assert.deepEqual(plans[1]?.auto, ['plugins']);
  assert.deepEqual(plans[1]?.review, ['settings']);
  assert.deepEqual(r2.appliedSections, ['plugins']);
  assert.deepEqual(made.getConfig().autoApplySections, ['plugins']);
});

test('X-17 · 开关回切：partial 后拨回整体回滚 ⇒ failed，unlanded 不被清空、不上行', async () => {
  const cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0,
    rollbackOnError: false,
  };
  const applyOpts: Array<{ rollbackOnError?: boolean } | undefined> = [];
  let pushCalls = 0;
  let round = 1;
  const engine = {
    hasLocalChanges: async () => false,
    merge: async (): Promise<MergePlan> => (round === 3
      ? makeMergePlan([['settings', 'useRemote']])
      : makeMergePlan([['settings', 'useRemote'], ['plugins', 'useRemote']])),
    applyMergePlan: async (_plan: unknown, opts?: { rollbackOnError?: boolean }) => {
      applyOpts.push(opts);
      if (round === 1) {
        return { ok: false, applied: ['settings'] as never, restoreId: 'r1', rolledBack: false, review: [], warnings: ['boom'], unlandedSections: ['plugins'] as never };
      }
      if (round === 2) {
        return { ok: false, applied: [] as never, restoreId: 'r2', rolledBack: true, review: [], warnings: ['boom2'] };
      }
      return { ok: true, applied: ['settings'] as never, restoreId: 'r3', rolledBack: false, review: [], warnings: [] };
    },
    push: async () => {
      pushCalls++;
      return { ok: true, snapshotId: 'snap-x17', sections: [] as never, warnings: [] };
    },
    recordPendingMerge: async () => null,
  };
  const unlandedStore: SectionId[] = ['plugins']; // 盘上「未落地」状态：调度器只读，清理归引擎
  const { scheduler, getConfig, getEntries } = makeScheduler({ cfg, engine, history: [], unlanded: unlandedStore });
  const r1 = await scheduler.runOnce('git');
  round = 2;
  getConfig().rollbackOnError = true; // 外部把「失败时整体回滚」拨回开启
  const r2 = await scheduler.runOnce('git');
  round = 3;
  const r3 = await scheduler.runOnce('git');

  // 第一轮：partial，只有 settings 落地，plugins 记未落地。
  // （也钉住「zeroApply 判据没把有应用的轮次顺手改成 skipped」：applied 非空 ⇒ 仍 partial。）
  assert.equal(r1.status, 'partial');
  assert.deepEqual(r1.appliedSections, ['settings']);
  assert.equal(applyOpts[0]?.rollbackOnError, false);
  // 拨回后：整体回滚语义恢复（rolledBack:true ⇒ applied 为空、状态 failed），且不上行。
  assert.equal(applyOpts[1]?.rollbackOnError, true);
  assert.equal(r2.status, 'failed');
  assert.equal(r2.error, 'boom2');
  assert.equal(r2.consecutiveFailures, 2);
  assert.equal(pushCalls, 0);
  // unlanded 不被开关回切清空：第三轮仍然读到 ['plugins']，且跳因是 unlanded、不是 conflict。
  assert.deepEqual(unlandedStore, ['plugins']);
  assert.equal(r3.status, 'partial');
  assert.equal(r3.skipReason, 'unlanded');
  assert.deepEqual(r3.warnings, ['sync.autosyncUnlandedHeld']);
  assert.deepEqual(r3.appliedSections, ['settings']);
  assert.deepEqual(getEntries().map((e) => e.status), ['partial', 'failed', 'partial']);
  assert.equal(getConfig().lastRunStatus, 'partial');
  assert.equal(getConfig().lastRunSkipReason, 'unlanded');
});
