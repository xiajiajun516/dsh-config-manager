/**
 * 环境页两条「假报 / 静默」缺陷的源码守卫（env-I08 / env-I12）。
 *
 * 为什么是源码级：本仓没有 DOM 测试设施（无 jsdom / 渲染器），而这两条缺陷**恰好只活在装配层**——
 * 判据写错（`ok` vs `removed`）和空 catch 都不会被 typecheck、纯函数单测或布局守卫抓到。
 * 口径与 `recovery-panel-layout.test.ts` 同源：把「界面对用户说了什么」钉成红灯。
 *
 * 判据：
 *  ① I08：回收结果必须同时看 `removed` —— `ok=true, removed=false` 时不得说「已回收」；
 *     拒绝时必须把宿主回传的 `reason` 带给用户（没有则退回既有拒绝文案）。
 *  ② I12：事故处置（crash / rescue）查询失败必须落可见错误并渲染横幅；失败时清空该块数据，
 *     绝不拿上一轮的旧值冒充「现在没有」；旧的空 catch 必须绝迹。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SRC = ['./RecoveryPanel.tsx', './use-recovery-panel.ts', './RecoveryDialogs.tsx']
  .map((rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')).join('\n');

test('env-I08：回收判据是 removed，不是 ok —— 不得把「未移除」说成已回收', () => {
  assert.match(SRC, /res\.ok && res\.removed === true/, '成功判据必须同时要求 ok 与 removed');
  assert.equal(
    /if \(res\.ok\) toast\.ok\(t\('recovery\.lock\.done'\)\)/.test(SRC),
    false,
    '只看 ok 就会在 ok=true/removed=false 时假报「已回收」（env-I08 回归点）',
  );
  assert.ok(SRC.includes('lockRefusalReason'), '拒绝时必须读宿主回传的 reason（不能只给一句笼统文案）');
  assert.match(SRC, /t\('recovery\.lock\.refused'\) \+ ' — ' \+ reason/, '有 reason 时必须把原因带给用户');
});

test('env-I12：事故处置读失败必须可见，且与「确实没有」不同形', () => {
  // 失败落可见状态 + 渲染横幅（带重试）
  assert.ok(SRC.includes('setIncidentError'), '失败必须落可见状态');
  assert.ok(
    SRC.includes('<ErrorBanner error={incidentError}'),
    '失败必须渲染 ErrorBanner（本地化标题 + 原因 + 建议动作 + 重试）',
  );
  // 读不到 ⇒ 清空该块数据，别让旧值冒充「现在没有」
  assert.ok(SRC.includes('setCrash(null)'), '崩溃归因读不到时必须清空旧值');
  assert.ok(SRC.includes('setRescue(null)'), '救援状态读不到时必须清空旧值（否则卡片仍说「未开启」）');
  // 旧的静默形态必须绝迹
  assert.equal(SRC.includes('归因不可用不影响恢复'), false, '空 catch 必须绝迹（env-I12 回归点）');
  assert.equal(/\.then\(setCrash, \(\) =>/.test(SRC), false, '不得再用「成功直传、失败空函数」的 then 形态');
  // 慢的旧失败不得覆盖新一轮结果
  assert.ok(SRC.includes('incidentGeneration'), '每一轮加载需要代次守卫（过期失败不得覆盖新成功）');
  // 救援卡仍只在读到数据时渲染：null（含读失败）⇒ 不出卡，绝不说「未开启」
  assert.ok(SRC.includes('{rescue !== null && ('), '救援卡必须只在真读到状态时渲染');
});

/* ------------------- env-D09：reason 由类型声明，不再靠 cast 硬读 ------------------- */

/**
 * 缺陷：宿主拒绝分支回传 `reason`，但 `RecoveryLockRecoverResult` 没声明它，批 5 只能用
 * `as RecoveryLockRecoverResult & { reason?: unknown }` 硬读 —— 契约漂移时不会有任何编译期提示。
 * 判据：类型里有 `reason?: string`，面板直接读 `res.reason`，交叉类型 cast 绝迹。
 */
test('env-D09：锁回收 reason 进类型，面板不再 cast 硬读', () => {
  const TYPES_SRC = readFileSync(new URL('../../ui/types.ts', import.meta.url), 'utf8');
  const lockResult = /export interface RecoveryLockRecoverResult \{[\s\S]*?\n\}/.exec(TYPES_SRC)?.[0] ?? '';
  assert.ok(lockResult !== '', '必须能找到 RecoveryLockRecoverResult 定义');
  assert.match(lockResult, /reason\?: string/, 'reason 必须由类型声明（可选：成功时缺省）');
  assert.equal(
    /as RecoveryLockRecoverResult & \{/.test(SRC),
    false,
    '不得再用交叉类型 cast 读 reason（env-D09 回归点）',
  );
  assert.ok(SRC.includes('res.reason'), '面板必须直接读类型声明的 reason');
});
