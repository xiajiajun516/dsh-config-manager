/**
 * issue #178：基线过期判定（`src/sync/baseline-staleness.ts`）的边界。
 *
 * 这层值得单独钉住的不是「算没算对」，而是三个容易悄悄回退的决定：
 *  - 阈值：**1 轮不报、2 轮报**（1 轮是正常重试路径，报成过期只是噪声）；
 *  - 未知：读不到输入 / 轮次不足以证明干净时必须给 `undefined`，**不许回落成 `false`**
 *    （回落 = 把「不知道」说成「本轮跟随删除可信」）；
 *  - 连续性：中间断一轮就定稿出局，不许把历史上零散出现过分区累加成一个假的连续段。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BASELINE_STALE_MIN_ROUNDS,
  evaluateBaselineStaleness,
} from './baseline-staleness.ts';
import type { UnlandedRound } from './baseline-staleness.ts';
import type { SectionId } from '../schema/types.ts';

/** 一轮观测：`undefined` = 该轮没有任何未落地分区（干净一轮）。 */
function round(...sections: SectionId[]): UnlandedRound {
  return sections.length === 0 ? {} : { unlandedSections: sections };
}

test('基线过期-阈值：1 轮未落地不报（也无权说「新鲜」），2 轮才报', () => {
  assert.equal(BASELINE_STALE_MIN_ROUNDS, 2, '阈值必须是具名常量 2，判据按它算');

  // 1 轮有未落地：低于阈值 ⇒ 不报 true；但窗口比阈值短，证明不了干净 ⇒ 未知（不是 false）
  const one = evaluateBaselineStaleness({ rounds: [round('plugins' as SectionId)] });
  assert.notEqual(one.stale, true, '1 轮不许报过期');
  assert.equal(one.stale, undefined, '窗口不足阈值时只能是「未知」，不许冒充新鲜');
  assert.deepEqual(one.sections, [], '未达阈值的分区不进过期清单');
  assert.equal(one.summary.status, 'unknown');
  assert.equal(one.summary.rounds, 1);
  assert.equal(one.summary.maxRounds, 1);

  // 2 轮连续未落地：过期
  const two = evaluateBaselineStaleness({
    rounds: [round('plugins' as SectionId), round('plugins' as SectionId)],
  });
  assert.equal(two.stale, true);
  assert.deepEqual(two.sections, [{ id: 'plugins', rounds: 2 }]);
  assert.equal(two.summary.status, 'stale');
  assert.equal(two.summary.threshold, BASELINE_STALE_MIN_ROUNDS);
  assert.equal(two.summary.maxRounds, 2);
});

test('基线过期-读不到：state 与 rounds 都缺席 ⇒ undefined（绝不当成「没问题」）', () => {
  const none = evaluateBaselineStaleness({});
  assert.equal(none.stale, undefined);
  assert.deepEqual(none.sections, []);
  assert.equal(none.summary.status, 'unknown');
  assert.equal(none.summary.rounds, 0);

  // 显式 null / 空数组同样是「读不到」，与「干净」严格区分
  assert.equal(evaluateBaselineStaleness({ state: null, rounds: null }).stale, undefined);
  const empty = evaluateBaselineStaleness({ rounds: [] });
  assert.equal(empty.stale, undefined, '空轮次清单 = 没有观测，不是「一轮干净」');
  assert.equal(empty.summary.status, 'unknown');
});

test('基线过期-干净：最近一轮没有未落地分区 ⇒ false（这是唯一可以判「新鲜」的形态）', () => {
  const clean = evaluateBaselineStaleness({ state: round() });
  assert.equal(clean.stale, false, '只有一轮但完全干净：事实本身足够，不许含糊成未知');
  assert.deepEqual(clean.sections, []);
  assert.equal(clean.summary.status, 'fresh');
  assert.equal(clean.summary.maxRounds, 0);

  // 历史里有过未落地、但最近一轮已经干净 ⇒ 不是过期
  const healed = evaluateBaselineStaleness({
    rounds: [round('plugins' as SectionId), round('plugins' as SectionId), round()],
  });
  assert.equal(healed.stale, false);
  assert.deepEqual(healed.sections, []);
});

test('基线过期-多分区：各自轮数分别列出，轮数降序 / id 升序稳定', () => {
  const result = evaluateBaselineStaleness({
    rounds: [
      round('plugins' as SectionId, 'settings' as SectionId),
      round('plugins' as SectionId, 'settings' as SectionId, 'mcp' as SectionId),
      round('plugins' as SectionId, 'settings' as SectionId, 'mcp' as SectionId),
    ],
  });
  assert.equal(result.stale, true);
  assert.deepEqual(result.sections, [
    { id: 'plugins', rounds: 3 },
    { id: 'settings', rounds: 3 },
    { id: 'mcp', rounds: 2 },
  ]);
  assert.equal(result.summary.rounds, 3);
  assert.equal(result.summary.maxRounds, 3);
});

test('基线过期-连续性：中间断一轮就定稿出局（不把零散记录累加成假的连续段）', () => {
  // plugins：出现在最早一轮与最近两轮，但中间缺一轮 ⇒ 尾部连续只有 2 轮（不是 4 轮）
  const broken = evaluateBaselineStaleness({
    rounds: [
      round('plugins' as SectionId),
      round('settings' as SectionId),
      round('plugins' as SectionId),
      round('plugins' as SectionId),
    ],
  });
  assert.equal(broken.stale, true);
  assert.deepEqual(broken.sections, [{ id: 'plugins', rounds: 2 }], '断点之前的记录不许接上');

  // settings：只在较早两轮出现 ⇒ 最近一轮没有它 ⇒ 不进候选，窗口够长 ⇒ 新鲜
  const onlyEarlier = evaluateBaselineStaleness({
    rounds: [round('settings' as SectionId), round('settings' as SectionId), round()],
  });
  assert.equal(onlyEarlier.stale, false);
  assert.deepEqual(onlyEarlier.sections, [], '不是「尾部连续」的分区一律不算过期');

  // 尾部连续 1 轮、窗口够长 ⇒ 能判新鲜（对比上面「窗口不足阈值」的未知）
  const oneTail = evaluateBaselineStaleness({
    rounds: [round(), round('plugins' as SectionId)],
  });
  assert.equal(oneTail.stale, false, '窗口 ≥ 阈值时，尾部 1 轮不足以过期 ⇒ 可以判新鲜');
  assert.equal(oneTail.summary.maxRounds, 1);
});

test('基线过期-口径唯一：给了 rounds 就只按 rounds 判，state 不参与', () => {
  // state 说「有未落地」，但轮次窗口显示最近一轮干净 ⇒ 以轮次为准判新鲜
  const byRounds = evaluateBaselineStaleness({
    state: round('plugins' as SectionId),
    rounds: [round(), round()],
  });
  assert.equal(byRounds.stale, false, '两处口径不许打架：rounds 是唯一判据');
  assert.equal(byRounds.summary.rounds, 2);

  // 反向：state 干净但轮次显示连续未落地 ⇒ 仍判过期（轮次才是连续性的事实源）
  const staleByRounds = evaluateBaselineStaleness({
    state: round(),
    rounds: [round('plugins' as SectionId), round('plugins' as SectionId)],
  });
  assert.equal(staleByRounds.stale, true);
  assert.deepEqual(staleByRounds.sections, [{ id: 'plugins', rounds: 2 }]);
});

test('基线过期-脏输入：空串 / 重复 / 非字符串不许虚增轮数', () => {
  const dirty = evaluateBaselineStaleness({
    rounds: [
      { unlandedSections: ['plugins', 'plugins', '', 42, null] as unknown as SectionId[] },
      { unlandedSections: ['plugins'] as SectionId[] },
    ],
  });
  assert.equal(dirty.stale, true);
  assert.deepEqual(dirty.sections, [{ id: 'plugins', rounds: 2 }], '去重后仍是 2 轮，不因脏值变成 3 轮');
  assert.equal(dirty.summary.maxRounds, 2);
});
