/**
 * autosync-config 测试：sync-autosync.json 读写往返、缺省值、损坏 JSON 回退缺省、
 * 按通道独立（git/webdav 互不干扰）、v1（顶层单通道）迁移为 git、原子写。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  readAutosyncConfig, writeAutosyncConfig, readAllAutosyncConfigs, AUTOSYNC_CONFIG_FILE,
  AUTOSYNC_CONFIG_SCHEMA_VERSION, DEFAULT_AUTOSYNC_INTERVAL,
  DEFAULT_STARTUP_MIN_INTERVAL_MS, lastRunFailureMessage, clearLastRunResult, shouldRunOnEnable,
  defaultAutosyncConfig, type AutosyncConfig,
} from './autosync-config.ts';

test('writeAutosyncConfig + readAutosyncConfig：写入 → 读回字段一致（git 通道）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-rt-'));
  try {
    await writeAutosyncConfig(dir, 'git', {
      enabled: true,
      interval: '15m',
      startupMinIntervalMs: 300000,
      consecutiveFailures: 2,
      lastRunAt: '2026-08-16T12:00:00.000Z',
      lastSuccessAt: '2026-08-16T11:30:00.000Z',
      lastRunStatus: 'skipped',
      lastRunMessage: '有冲突项，跳过',
      lastRunHistoryId: 'hist-1',
    });
    const cfg = await readAutosyncConfig(dir, 'git');
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.interval, '15m');
    assert.equal(cfg.startupMinIntervalMs, 300000);
    assert.equal(cfg.consecutiveFailures, 2);
    assert.equal(cfg.lastRunAt, '2026-08-16T12:00:00.000Z');
    assert.equal(cfg.lastSuccessAt, '2026-08-16T11:30:00.000Z');
    assert.equal(cfg.lastRunStatus, 'skipped');
    assert.equal(cfg.lastRunMessage, '有冲突项，跳过');
    assert.equal(cfg.lastRunHistoryId, 'hist-1');
    // 原始文件校验（v2 按通道）
    const raw = JSON.parse(await fs.readFile(path.join(dir, AUTOSYNC_CONFIG_FILE), 'utf8'));
    assert.equal(raw.schemaVersion, AUTOSYNC_CONFIG_SCHEMA_VERSION);
    assert.equal(raw.channels.git.enabled, true);
    assert.equal(raw.channels.git.interval, '15m');
    assert.equal(raw.channels.webdav.enabled, false, '未配置的 webdav 通道落盘为缺省');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('readAutosyncConfig：文件不存在 → 返回缺省值（两个通道都缺省）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-default-'));
  try {
    const cfg = await readAutosyncConfig(dir, 'git');
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.interval, DEFAULT_AUTOSYNC_INTERVAL);
    assert.equal(cfg.startupMinIntervalMs, DEFAULT_STARTUP_MIN_INTERVAL_MS);
    assert.equal(cfg.consecutiveFailures, 0);
    assert.equal(cfg.lastRunAt, undefined);
    assert.equal(cfg.lastRunStatus, undefined);
    const webdav = await readAutosyncConfig(dir, 'webdav');
    assert.equal(webdav.enabled, false);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('readAutosyncConfig：损坏 JSON → 回退缺省', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-corrupt-'));
  try {
    await fs.writeFile(path.join(dir, AUTOSYNC_CONFIG_FILE), '{not-json', 'utf8');
    const cfg = await readAutosyncConfig(dir, 'git');
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.interval, DEFAULT_AUTOSYNC_INTERVAL);
    assert.equal(cfg.startupMinIntervalMs, DEFAULT_STARTUP_MIN_INTERVAL_MS);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('readAutosyncConfig：不支持的 schemaVersion → 回退缺省', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-badver-'));
  try {
    await fs.writeFile(path.join(dir, AUTOSYNC_CONFIG_FILE),
      JSON.stringify({ schemaVersion: 99, enabled: true }), 'utf8');
    const cfg = await readAutosyncConfig(dir, 'git');
    assert.equal(cfg.enabled, false);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('writeAutosyncConfig：原子写（自动创建目录）', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-mkdir-'));
  try {
    const dir = path.join(base, 'nested', 'sync');
    await writeAutosyncConfig(dir, 'git', { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 });
    const cfg = await readAutosyncConfig(dir, 'git');
    assert.ok(cfg);
    assert.equal(cfg.enabled, true);
    // 确认没有残留临时文件
    const files = await fs.readdir(dir);
    assert.ok(files.length >= 1, '应有配置文件');
    assert.ok(!files.some((f) => f.includes('.tmp')), '不应残留 .tmp 临时文件');
  } finally { await fs.rm(base, { recursive: true, force: true }); }
});

test('按通道独立：写 webdav 不影响 git，反之亦然', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-perchannel-'));
  try {
    await writeAutosyncConfig(dir, 'git', { enabled: true, interval: '5m', startupMinIntervalMs: 300000, consecutiveFailures: 0 });
    await writeAutosyncConfig(dir, 'webdav', { enabled: true, interval: '24h', startupMinIntervalMs: 300000, consecutiveFailures: 3, lastRunAt: '2026-08-16T12:00:00.000Z', lastRunStatus: 'failed' });
    // git 通道保持首次写入的值
    const git = await readAutosyncConfig(dir, 'git');
    assert.equal(git.enabled, true);
    assert.equal(git.interval, '5m');
    assert.equal(git.consecutiveFailures, 0);
    // webdav 通道独立
    const webdav = await readAutosyncConfig(dir, 'webdav');
    assert.equal(webdav.enabled, true);
    assert.equal(webdav.interval, '24h');
    assert.equal(webdav.consecutiveFailures, 3);
    assert.equal(webdav.lastRunStatus, 'failed');
    // 全量读取视图
    const all = await readAllAutosyncConfigs(dir);
    assert.equal(all.git.interval, '5m');
    assert.equal(all.webdav.interval, '24h');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('v1 迁移：顶层单通道字段 → git 通道（webdav 缺省）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-v1-'));
  try {
    await fs.writeFile(
      path.join(dir, AUTOSYNC_CONFIG_FILE),
      JSON.stringify({ schemaVersion: 1, enabled: true, interval: '60m', consecutiveFailures: 1, lastRunAt: '2026-08-15T08:00:00.000Z' }),
      'utf8',
    );
    const git = await readAutosyncConfig(dir, 'git');
    assert.equal(git.enabled, true, 'v1 enabled 迁移到 git 通道');
    assert.equal(git.interval, '60m');
    assert.equal(git.consecutiveFailures, 1);
    assert.equal(git.lastRunAt, '2026-08-15T08:00:00.000Z');
    const webdav = await readAutosyncConfig(dir, 'webdav');
    assert.equal(webdav.enabled, false, 'webdav 通道回退缺省');
    // 缺 schemaVersion 的旧文件同样视为 v1
    await fs.writeFile(
      path.join(dir, AUTOSYNC_CONFIG_FILE),
      JSON.stringify({ enabled: true, interval: '12h' }),
      'utf8',
    );
    const git2 = await readAutosyncConfig(dir, 'git');
    assert.equal(git2.enabled, true);
    assert.equal(git2.interval, '12h');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
/* ------------------------------------------------- issue #105：旧运行结果不得被当成结论 */

test('lastRunFailureMessage：只有「失败轮」才回传错误原文（failed，或 partial 且已记账失败）', () => {
  // failed + 有原文 → 原样回传
  assert.equal(
    lastRunFailureMessage({ lastRunStatus: 'failed', lastRunMessage: 'git pull 失败: 认证失败', consecutiveFailures: 1 }),
    'git pull 失败: 认证失败',
  );
  // 其余状态一律 undefined —— 这正是「卡片挂着十天前旧错误」的根因。
  // 注意 partial 用计数 0：**等外部变化**的 partial 不算失败轮（算失败的 partial 由下面的专测覆盖）。
  for (const status of ['success', 'skipped', 'partial'] as const) {
    assert.equal(
      lastRunFailureMessage({ lastRunStatus: status, lastRunMessage: '上一轮认证失败', consecutiveFailures: 0 }),
      undefined,
      `${status}（非失败轮）不得回传上一轮的旧错误`,
    );
  }
  // 空串 / 缺字段 / 从未运行 → 都不得渲染
  assert.equal(lastRunFailureMessage({ lastRunStatus: 'failed', lastRunMessage: '', consecutiveFailures: 2 }), undefined);
  assert.equal(lastRunFailureMessage({ lastRunStatus: 'failed', consecutiveFailures: 2 }), undefined);
  assert.equal(lastRunFailureMessage({ consecutiveFailures: 0 }), undefined);
});

test('clearLastRunResult：配置变更清空上一轮结论，但保留「上次跑过什么」（issue #105）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-clear-'));
  try {
    await writeAutosyncConfig(dir, 'git', {
      enabled: true,
      interval: '15m',
      startupMinIntervalMs: 300000,
      consecutiveFailures: 4,
      lastRunAt: '2026-08-17T10:00:00.000Z',
      lastRunStatus: 'failed',
      lastRunMessage: '认证失败',
      lastRunSkipReason: 'conflict',
      lastRunSkipCount: 2,
      lastRunHistoryId: 'hist-9',
    });
    const cleared = clearLastRunResult(await readAutosyncConfig(dir, 'git'));
    assert.equal(cleared.lastRunMessage, undefined);
    assert.equal(cleared.lastRunSkipReason, undefined);
    assert.equal(cleared.lastRunSkipCount, undefined);
    // 配置与「上次运行事实」必须保留：改间隔不等于抹掉历史
    assert.equal(cleared.enabled, true);
    assert.equal(cleared.interval, '15m');
    assert.equal(cleared.lastRunAt, '2026-08-17T10:00:00.000Z');
    assert.equal(cleared.lastRunStatus, 'failed');
    assert.equal(cleared.consecutiveFailures, 4);
    // 落盘后旧结论真的不在文件里（不是只在内存里清掉）
    await writeAutosyncConfig(dir, 'git', cleared);
    const raw = JSON.parse(await fs.readFile(path.join(dir, AUTOSYNC_CONFIG_FILE), 'utf8'));
    assert.equal(raw.channels.git.lastRunMessage, undefined);
    assert.equal(raw.channels.git.lastRunSkipReason, undefined);
    assert.equal(raw.channels.git.lastRunSkipCount, undefined);
    assert.equal(raw.channels.git.lastRunStatus, 'failed');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('issue #105 建议 4：shouldRunOnEnable —— 只有「关→开」且已过启动冷却才立刻跑一轮', () => {
  const now = Date.parse('2026-10-21T21:00:00.000Z');
  const base = { enabled: true, lastRunAt: '2026-10-01T10:00:00.000Z', startupMinIntervalMs: 300_000 };
  // 关 → 开，上次运行是十天前：立刻跑
  assert.equal(shouldRunOnEnable({ enabled: false }, base, now), true);
  // 本来就开着（只是改间隔/阈值）：不跑
  assert.equal(shouldRunOnEnable({ enabled: true }, base, now), false);
  // 这次是关掉：不跑
  assert.equal(shouldRunOnEnable({ enabled: false }, { ...base, enabled: false }, now), false);
  // 刚跑过（冷却窗口内）：不跑，避免连点把通道打爆
  assert.equal(shouldRunOnEnable({ enabled: false }, { ...base, lastRunAt: '2026-10-21T20:58:00.000Z' }, now), false);
  // 从未跑过 / 时间读不出：当作「很久没跑」→ 跑
  assert.equal(shouldRunOnEnable({ enabled: false }, { ...base, lastRunAt: undefined }, now), true);
  assert.equal(shouldRunOnEnable({ enabled: false }, { ...base, lastRunAt: 'garbage' }, now), true);
});

test('Group B(c): 缺少 lastSuccessAt 的旧 v1/v2 sync-autosync.json 读入不报错且回退 undefined', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-legacy-'));
  try {
    // v2 旧格式：只有 lastRunAt，无 lastSuccessAt
    await fs.writeFile(
      path.join(dir, AUTOSYNC_CONFIG_FILE),
      JSON.stringify({
        schemaVersion: 2,
        channels: {
          git: { enabled: true, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0, lastRunAt: '2026-11-10T10:00:00.000Z', lastRunStatus: 'success' },
          webdav: { enabled: false, interval: '30m', startupMinIntervalMs: 300000, consecutiveFailures: 0 },
        },
      }),
      'utf8',
    );
    const git = await readAutosyncConfig(dir, 'git');
    assert.equal(git.enabled, true);
    assert.equal(git.lastRunAt, '2026-11-10T10:00:00.000Z');
    assert.equal(git.lastSuccessAt, undefined);
    assert.equal(git.lastSyncAt, undefined);
    assert.equal(git.lastCheckStatus, undefined);

    // P0-2：lastSyncAt 与 lastCheckStatus 读写往返
    await writeAutosyncConfig(dir, 'git', {
      ...git,
      lastRunAt: '2026-11-10T10:05:00.000Z',
      lastCheckStatus: 'upToDate',
      lastSyncAt: '2026-11-10T10:00:00.000Z',
    });
    const roundtrip = await readAutosyncConfig(dir, 'git');
    assert.equal(roundtrip.lastRunAt, '2026-11-10T10:05:00.000Z');
    assert.equal(roundtrip.lastCheckStatus, 'upToDate');
    assert.equal(roundtrip.lastSyncAt, '2026-11-10T10:00:00.000Z');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

// ── 自动应用分区白名单 / 失败回滚开关（S0 契约层）────────────────────────────────
// 这一组守住两条高危契约：
//   ① `[]`（一个都不自动）与「键不存在」（按 autoApplyTier 分流）必须可区分，空数组不许被吞成 undefined；
//   ② 盘面写坏（形状非法 / null）只能 fail-closed 成 `[]`，绝不退回 tier —— 否则「本想收紧」的手写
//      配置会被反过来放宽成缺省 medium（plugins / mcp 反被自动落盘）。

/** 落一份 v2 盘面（测试辅助：直接写文件以模拟手改 / 旧版本留下的坏值）。 */
async function writeRawChannels(dir: string, git: AutosyncConfig | Record<string, unknown>): Promise<void> {
  await fs.writeFile(
    path.join(dir, AUTOSYNC_CONFIG_FILE),
    JSON.stringify({
      schemaVersion: AUTOSYNC_CONFIG_SCHEMA_VERSION,
      channels: { git, webdav: defaultAutosyncConfig() },
    }),
    'utf8',
  );
}

async function readRawGit(dir: string): Promise<Record<string, unknown>> {
  const raw = JSON.parse(await fs.readFile(path.join(dir, AUTOSYNC_CONFIG_FILE), 'utf8')) as {
    channels: Record<string, Record<string, unknown>>;
  };
  return raw.channels['git'] ?? {};
}

test('autoApplySections：写 [] → 盘面留 "autoApplySections": [] → 读回 []（不被吞成 undefined）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-wl-empty-'));
  try {
    await writeAutosyncConfig(dir, 'git', { ...defaultAutosyncConfig(), autoApplySections: [] });
    const text = await fs.readFile(path.join(dir, AUTOSYNC_CONFIG_FILE), 'utf8');
    assert.ok(text.includes('"autoApplySections": []'), `盘面必须写出空数组字面量，实际盘面：\n${text}`);
    const cfg = await readAutosyncConfig(dir, 'git');
    assert.deepEqual(cfg.autoApplySections, [], '空数组是「一个都不自动」的显式表态，读回不得是 undefined');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('autoApplySections：写 [\'plugins\'] → 读回 [\'plugins\']（逐条点名往返）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-wl-one-'));
  try {
    await writeAutosyncConfig(dir, 'git', { ...defaultAutosyncConfig(), autoApplySections: ['plugins'] });
    const raw = await readRawGit(dir);
    assert.deepEqual(raw['autoApplySections'], ['plugins']);
    const cfg = await readAutosyncConfig(dir, 'git');
    assert.deepEqual(cfg.autoApplySections, ['plugins']);
    // 名字被点名 ≠ 等级被放宽：autoApplyTier 仍按缺省落盘，旧客户端读到的语义不变
    assert.equal(cfg.autoApplyTier, 'medium');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('rollbackOnError：false 必须落盘并读回 false；未设置时盘面写缺省 true', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-rollback-'));
  try {
    await writeAutosyncConfig(dir, 'git', { ...defaultAutosyncConfig(), rollbackOnError: false });
    assert.equal((await readRawGit(dir))['rollbackOnError'], false, 'false 不许被 ?? true 抹掉');
    assert.equal((await readAutosyncConfig(dir, 'git')).rollbackOnError, false);

    // 未设置 → 盘面恒写 true（缺省 = 既有行为），读回也是 true，消费侧不必再猜
    await writeAutosyncConfig(dir, 'git', defaultAutosyncConfig());
    assert.equal((await readRawGit(dir))['rollbackOnError'], true, '缺省必须落 true');
    assert.equal((await readAutosyncConfig(dir, 'git')).rollbackOnError, true);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('F-1 回归：盘面 autoApplySections 形状非法（"settings"）→ 读回 []，且再写回仍是 []', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-wl-bad-'));
  try {
    // 用户本想收紧（"settings" 是个字符串），若退回 tier 缺省 medium，plugins / mcp 反而会被自动落盘
    await writeRawChannels(dir, { ...defaultAutosyncConfig(), autoApplySections: 'settings' });
    const cfg = await readAutosyncConfig(dir, 'git');
    assert.equal(cfg.autoApplyTier, 'medium', '前提：盘面 tier 仍是 medium —— 正因如此，退回 tier 才会放宽');
    assert.deepEqual(cfg.autoApplySections, [], '键存在而形状非法 ⇒ fail-closed 成「一个都不自动」');

    // 再写回一次：收敛后的 [] 必须留在盘面上（不会又被丢掉变回「没设置过」）
    await writeAutosyncConfig(dir, 'git', cfg);
    const raw = await readRawGit(dir);
    assert.deepEqual(raw['autoApplySections'], []);
    assert.deepEqual((await readAutosyncConfig(dir, 'git')).autoApplySections, []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('F-1 回归：盘面 autoApplySections 为 null（JSON 合法值）→ 读回 []', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-wl-null-'));
  try {
    await writeRawChannels(dir, { ...defaultAutosyncConfig(), autoApplySections: null });
    const cfg = await readAutosyncConfig(dir, 'git');
    assert.deepEqual(cfg.autoApplySections, [], 'null 是「键存在但非法」，与键不存在是两种语义');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('autoApplySections：键不存在 ⇒ undefined（旧配置仍按 autoApplyTier 分流，兼容语义不许改）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-autosync-wl-absent-'));
  try {
    await writeRawChannels(dir, defaultAutosyncConfig());
    const cfg = await readAutosyncConfig(dir, 'git');
    assert.equal(cfg.autoApplySections, undefined, '从没表过态 ⇒ 不得凭空造出 []');
    assert.equal(cfg.autoApplyTier, 'medium');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('lastRunFailureMessage：partial + consecutiveFailures>0 ⇒ 回传本轮失败原因（关掉回滚后失败信息不许消失）', () => {
  // 现场：rollbackOnError=false ⇒ 有分区没落地 ⇒ 调度器记 partial 并 +1；若此处只认 'failed'，
  // 用户看到「部分落地」却拿不到任何原因，重试也无从下手。
  const message = lastRunFailureMessage({
    lastRunStatus: 'partial', lastRunMessage: 'plugins: boom', consecutiveFailures: 2,
  });
  assert.equal(message, 'plugins: boom');
});

test('lastRunFailureMessage：partial + consecutiveFailures=0 ⇒ undefined（等外部变化的轮次不算失败轮）', () => {
  // 计数为 0 的 partial 是「远端有新东西 / 待裁决」这类正常轮次：不打扰用户，沿用改造前行为。
  const message = lastRunFailureMessage({
    lastRunStatus: 'partial', lastRunMessage: 'settings: waiting', consecutiveFailures: 0,
  });
  assert.equal(message, undefined);
});

test('lastRunFailureMessage：success 带陈旧计数也不回传文案（放宽判据不得变成「什么都显示」）', () => {
  // 成功轮 + 尚未清零的计数（理论上不该出现）也必须闭嘴：判据钉在状态上，不钉在计数上。
  const message = lastRunFailureMessage({
    lastRunStatus: 'success', lastRunMessage: 'ten days ago', consecutiveFailures: 3,
  });
  assert.equal(message, undefined);
});
