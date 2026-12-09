/**
 * extras 导入钩子（写入门禁 / 拒写结果 / 缺口清单）单测。
 *
 * 守的是三条既有不变量：
 *  - 非 extras 的导入逐字节不变（三条收窄条件全假时零告警、零行）；
 *  - 「哪些项会落盘」只有 `backup.planItemWritesTarget` 一份判定，本模块只叠加 adapter 过滤；
 *  - 救援激活期 extras 一律拒写，且拒写**不是失败**（warning，不触发回滚）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { enterRescueMode } from './boot-rescue.ts';
import { planItemWritesTarget } from './backup.ts';
import {
  EXTRAS_SYMLINKS_REL,
  extrasGapLines,
  extrasWriteGate,
  extrasWritePlanned,
  refusalOutcome,
} from './extras-import-hooks.ts';
import { makeMsg } from './messages.ts';
import type { Manifest } from '../schema/types.ts';
import type { ImportPlan, PlanItem, PlanItemKind } from './types.ts';

/* ---------------------------------------------------------------- 夹具 */

const msg = makeMsg('zh');

/** 真实临时 home（测试结束删除） */
function tmpHome(t: test.TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcm-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

/** 计划项：缺省 = extras 分区的一条 info 项 */
function planItem(partial: Partial<PlanItem> & { id: string; kind: PlanItemKind }): PlanItem {
  return {
    adapter: partial.adapter ?? 'extras',
    description: `描述 ${partial.id}`,
    severity: partial.severity ?? 'info',
    ...partial,
  };
}

/** extras 里一条「真的会落盘」的项（kind=Create → planItemWritesTarget 为 true） */
const writableExtrasItem = (): PlanItem => planItem({
  id: 'extras:notes.txt',
  kind: 'Create',
  target: { adapter: 'extras', ref: 'notes.txt' },
});

function emptyPlan(items: PlanItem[] = []): ImportPlan {
  return {
    items,
    globalStrategy: 'merge',
    pathMappings: [],
    missingSecrets: [],
    needsRestart: false,
    estimatedActions: {} as ImportPlan['estimatedActions'],
  };
}

/** 包内只读事实的最小桩：`has` 决定收窄条件，`readEntry` 只在真读时被调用 */
function archiveOf(entries: Readonly<Record<string, string>>): {
  has(name: string): boolean;
  readEntry(name: string): Uint8Array;
} {
  return {
    has: (name) => Object.hasOwn(entries, name),
    readEntry: (name) => {
      const text = entries[name];
      if (text === undefined) throw new Error(`fixture: 包里没有 ${name}`);
      return new TextEncoder().encode(text);
    },
  };
}

/** 记录型 log 桩 */
function logSpy(): { log: { warn(message: string, meta?: unknown): void }; messages: string[] } {
  const messages: string[] = [];
  return {
    messages,
    log: {
      warn: (message) => {
        messages.push(message);
      },
    },
  };
}

/**
 * 造一个真实的救援激活态。
 *
 * 自带 fixture（不 import `boot-rescue.test.ts`：那会把它的全部 test 重复注册进本文件）。
 * `rescueMount` 是 `RescueEnterOptions` 的必填字段。
 */
async function activateRescue(homeDir: string): Promise<void> {
  const entered = await enterRescueMode({
    homeDir,
    profile: 'web',
    rescueMount: {
      packageName: 'dsh-config-manager',
      row: { id: 'config-manager', name: 'dsh-config-manager' },
    },
  });
  assert.equal(entered.ok, true, 'fixture 前提：救援模式必须真的进入');
}

/* ---------------------------------------------------------------- 缺口清单 */

test('extras: 无 extras 时返回空数组且不告警', () => {
  const { log, messages } = logSpy();
  const lines = extrasGapLines({
    plan: emptyPlan(),
    // 三条收窄条件全假：无 extras 项、manifest.extrasSkipped 缺省、包里没有链接载体
    manifest: {} as Manifest,
    archive: archiveOf({}),
    msg,
    log,
  });

  assert.deepEqual(lines, []);
  assert.equal(messages.length, 0, '非 extras 导入不得新增告警');
});

test('extras: 只有 extrasSkipped 也出告警（逐条 path/bytes/reason）', () => {
  const { log, messages } = logSpy();
  const lines = extrasGapLines({
    plan: emptyPlan(), // 没有任何 extras 计划项
    manifest: {
      extrasSkipped: [{ path: '/home/u/notes.txt', bytes: 4096, reason: 'overlong' }],
    } as Manifest,
    archive: archiveOf({}), // 包里也没有链接载体：唯一线索就是 extrasSkipped
    msg,
    log,
  });

  // 「包没带走」不只由计划项体现：只有 extrasSkipped 时也必须有且仅有一行。
  // 期望串按实现真实结构拼（容器 `因预算 / 超长未随包带走：{path}（{bytes} 字节，原因 {reason}）`，
  // bytes 由实现转成字符串），逐字比对才能同时钉住「恰好 1 行」与「三个字段都在」。
  assert.deepEqual(
    lines,
    [msg('core.gaps.skipped.extras', { path: '/home/u/notes.txt', bytes: '4096', reason: 'overlong' })],
    '只有 extrasSkipped 也必须出告警，且恰好一行',
  );
  assert.equal(messages.length, 0, '这是信息性缺口，不是 warn');
});

test('extras: symlinks 载体损坏 → 两条 warn 且按 null 继续', () => {
  const { log, messages } = logSpy();
  const broken = '{ not json';
  // 期望的第二条 warn 来自 JSON.parse 的错误文本本身（不写死 Node 版本相关的字面量）
  let parseErrorText = '';
  try {
    JSON.parse(broken);
  } catch (err) {
    parseErrorText = err instanceof Error ? err.message : String(err);
  }

  let lines: string[] = [];
  assert.doesNotThrow(() => {
    lines = extrasGapLines({
      plan: emptyPlan(),
      manifest: {} as Manifest,
      archive: archiveOf({ [EXTRAS_SYMLINKS_REL]: broken }),
      msg,
      log,
    });
  });

  assert.equal(messages.length, 2, '两条 warn：文案 + 解析错误');
  assert.deepEqual(messages, [msg('core.gaps.skipped.unreadableSymlinks'), parseErrorText]);
  assert.equal(lines.length, 1);
  assert.ok(lines[0]?.includes('链接结构未知'), `读不出必须如实说未知，实际：${lines[0] ?? ''}`);
  assert.ok(lines[0]?.includes(msg('core.gaps.skipped.unreadableSymlinks')));
});

/* ---------------------------------------------------------------- 写入门禁 */

test('extras: willWrite 由计划项决定（无 extras / 有可写项）', (t) => {
  const homeDir = tmpHome(t);

  // 无写入项 → 短路，不进入救援判定（计划 A2-3）。本用例只钉返回值，不声称是否读盘
  const none = extrasWriteGate([], { homeDir: path.join(homeDir, 'does-not-exist') });
  assert.deepEqual(none, { willWrite: false, rescueRefuses: false });

  // 干净 home（无救援状态）：有可写项 → 会写、不拒写
  const some = extrasWriteGate([writableExtrasItem()], { homeDir });
  assert.deepEqual(some, { willWrite: true, rescueRefuses: false });
});

test('extras: 救援激活时 rescueRefuses 为 true', async (t) => {
  const homeDir = tmpHome(t);
  await activateRescue(homeDir);

  const gate = extrasWriteGate([writableExtrasItem()], { homeDir });
  assert.deepEqual(gate, { willWrite: true, rescueRefuses: true });

  // 短路契约：救援激活 home 上没有可写项 → rescueRefuses 必须为 false。
  // （一旦有人把 `willWrite &&` 删掉，这里立刻变红：否则全量拒写会连带报告出假的「救援拒写」。）
  assert.deepEqual(
    extrasWriteGate([], { homeDir }),
    { willWrite: false, rescueRefuses: false },
    '无写入项时短路，不得因救援激活而 rescueRefuses=true',
  );
});

/* ---------------------------------------------------------------- 拒写结果 */

test('extras: 拒写记为 warning 且不触发回滚', () => {
  const calls: { key: string; params?: unknown }[] = [];
  const msgSpy: typeof msg = (key, params) => {
    calls.push({ key, params });
    return `«${key}»`;
  };
  const item = writableExtrasItem();

  const out = refusalOutcome(msgSpy, item);

  assert.deepEqual(calls, [{ key: 'core.import.extrasRefusedRescue', params: { path: 'notes.txt' } }]);
  assert.equal(out.executed.itemId, item.id);
  assert.equal(out.executed.status, 'warning', 'warning 才不进 anyFailed、不触发回滚');
  assert.equal(out.needsRestart, false);
  assert.equal(out.executed.message, `«core.import.extrasRefusedRescue»`);
  assert.equal(out.warning, out.executed.message);
});

/* ---------------------------------------------------------------- 落盘判据 */

/**
 * kind 矩阵的判据本体在 `backup.planItemWritesTarget()`；同一口径已被
 * `src/adapters/files/file-collection.test.ts:460,486,498,519` 与 `src/core/session-verdict-plan.test.ts:101` 钉过。
 * 本用例只守 extras 视角的调用契约（计划 A2-6 要求），不是唯一判据所在。
 */
test('extras: 计划项是否落盘只看 planItemWritesTarget', () => {
  const base = writableExtrasItem();
  assert.equal(planItemWritesTarget(base), true, 'Create → 会写');

  for (const kind of ['Skip', 'Warning', 'MissingDependency', 'Error'] as const) {
    assert.equal(planItemWritesTarget({ ...base, kind }), false, `${kind} → 不写`);
  }

  // Conflict 只有显式采纳才写；review / keepCurrent / 未决策一律不写
  const conflictItem = { ...base, kind: 'Conflict' as const };
  for (const resolution of ['keepCurrent', 'review'] as const) {
    assert.equal(
      planItemWritesTarget({ ...conflictItem, conflict: { itemId: base.id, resolution } }),
      false,
      `Conflict/${resolution} → 不写`,
    );
  }
  assert.equal(
    planItemWritesTarget({ ...conflictItem, conflict: { itemId: base.id, resolution: 'useImported' } }),
    true,
    'Conflict/useImported → 写',
  );

  // adapter 过滤在 extrasWritePlanned（planItemWritesTarget 是快照范围判据，不看分区）
  const pluginItem = planItem({ id: 'plugins:foo', kind: 'Create', adapter: 'plugins' });
  assert.equal(extrasWritePlanned([pluginItem]), false, 'adapter 非 extras → 不算 extras 写入');
  assert.equal(extrasWriteGate([pluginItem], { homeDir: 'unused' }).willWrite, false);

  // MissingSecret：唯一带外部判据的分支
  const secretItem = planItem({
    id: 'secret:github',
    kind: 'MissingSecret',
    adapter: 'credentialsStatus',
    target: { adapter: 'credentialsStatus', ref: 'github', file: 'github' },
  });
  assert.equal(planItemWritesTarget(secretItem), true, 'exec 缺省 → 保守视为会写');

  const asked: string[] = [];
  assert.equal(
    planItemWritesTarget(secretItem, {
      secretValueAvailable: (ref) => {
        asked.push(ref);
        return false;
      },
    }),
    false,
    '无可用秘密值 → 跳过，不写',
  );
  assert.deepEqual(asked, ['github'], '外部判据收到的是去掉 secret: 前缀的 ref');
});
