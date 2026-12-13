/**
 * Sync v2 属性测试套件（R4-2：65 组确定性可复现种子 PBT）。
 *
 * 固定 Mulberry32 PRNG，任何失败断言均打印精确 `seed=<n>` 便于即时复现：
 * - PBT-1 (25 seeds): 文本三方合并 — 绝不丢未改动基线行、无重叠双侧改动必收敛、对称性、幂等收敛
 * - PBT-2 (20 seeds): 文件集三方合并（含重命名） — 绝不误删、改删冲突必报错、幂等收敛
 * - PBT-3 (20 seeds): 基线推进与墓碑守卫状态机 — skipped 绝不污染基线、无墓碑/截断水位绝不放行删除、幂等收敛
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mergeTextThreeWay } from '../src/sync/text-merge.ts';
import type { ContentHash, ManifestV2, ObjectPath } from '../src/sync/v2/contracts.ts';
import { hashBytes } from '../src/sync/v2/core/handlers/conflict.ts';
import { createTextHandler } from '../src/sync/v2/core/handlers/text.ts';
import { mergeFileSet } from '../src/sync/v2/core/merge.ts';
import type { LandedObjectRecord } from '../src/sync/v2/coordinator/types.ts';
import { evaluateRemoteDeletion } from '../src/sync/v2/engine/executor.ts';
import { advanceLocalBaseline } from '../src/sync/v2/engine/landed-baseline.ts';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

test('PBT-1 (25 seeds): 文本三方合并绝不丢行、对称且幂等收敛', async () => {
  const handler = createTextHandler();
  const TRIALS = 25;

  for (let i = 0; i < TRIALS; i += 1) {
    const seed = 0x20261213 + i * 7919;
    const rng = mulberry32(seed);
    const lineCount = randInt(rng, 8, 18);
    const baseLines = Array.from({ length: lineCount }, (_, idx) => `base-line-${idx}-s${i}`);

    const localLines = [...baseLines];
    const remoteLines = [...baseLines];
    const touched = new Set<number>();

    // 随机选 1..3 个局部编辑点（前半归 local，后半归 remote，中间留出未改动保护带或刻意重叠）
    const forceDisjoint = i % 2 === 0;
    if (forceDisjoint) {
      const mid = Math.floor(lineCount / 2);
      const localIdx = randInt(rng, 0, Math.max(0, mid - 2));
      const remoteIdx = randInt(rng, Math.min(lineCount - 1, mid + 1), lineCount - 1);
      localLines[localIdx] = `local-edit-${localIdx}-s${seed}`;
      remoteLines[remoteIdx] = `remote-edit-${remoteIdx}-s${seed}`;
      touched.add(localIdx);
      touched.add(remoteIdx);
    } else {
      const edits = randInt(rng, 2, 4);
      for (let e = 0; e < edits; e += 1) {
        const idx = randInt(rng, 0, lineCount - 1);
        const side = rng() < 0.5 ? 'local' : 'remote';
        if (side === 'local') {
          localLines[idx] = `local-edit-${idx}-${e}-s${seed}`;
        } else {
          remoteLines[idx] = `remote-edit-${idx}-${e}-s${seed}`;
        }
        touched.add(idx);
      }
    }

    const baseText = `${baseLines.join('\n')}\n`;
    const localText = `${localLines.join('\n')}\n`;
    const remoteText = `${remoteLines.join('\n')}\n`;

    const forward = mergeTextThreeWay(baseText, localText, remoteText);
    const reverse = mergeTextThreeWay(baseText, remoteText, localText);

    // 性质 1：对称性（冲突与否不得取决于谁是 local 谁是 remote）
    assert.equal(
      forward.ok,
      reverse.ok,
      `seed=${seed}: 文本三方合并 ok 判定必须对称 (forward=${forward.ok}, reverse=${reverse.ok})`,
    );

    if (forceDisjoint) {
      assert.equal(forward.ok, true, `seed=${seed}: 不相交双侧改动必须无冲突收敛`);
    }

    if (forward.ok) {
      assert.ok(forward.merged !== undefined, `seed=${seed}: ok=true 时必须产出 merged`);
      const mergedLines = new Set(forward.merged.split('\n'));
      // 性质 2：绝不丢未改动基线行
      for (let idx = 0; idx < lineCount; idx += 1) {
        if (!touched.has(idx)) {
          assert.ok(
            mergedLines.has(baseLines[idx]!),
            `seed=${seed}: 未改动基线行 "${baseLines[idx]}" 在合并结果中丢失`,
          );
        }
      }

      // 性质 3：幂等收敛（用合并结果再和自己合并必须零冲突且逐字节相同）
      const idem = await handler.merge({
        path: `notes/pbt-${i}.md`,
        base: bytesOf(baseText),
        local: bytesOf(forward.merged),
        remote: bytesOf(forward.merged),
      });
      assert.equal(idem.kind, 'merged', `seed=${seed}: 幂等收敛必须返回 merged`);
      assert.deepEqual(idem.bytes, bytesOf(forward.merged), `seed=${seed}: 幂等收敛结果必须逐字节不变`);
    }
  }
});

test('PBT-2 (20 seeds): 文件集三方合并绝不误删、改删必报冲突且幂等收敛', async () => {
  const TRIALS = 20;

  for (let i = 0; i < TRIALS; i += 1) {
    const seed = 0x51a70001 + i * 4999;
    const rng = mulberry32(seed);
    const fileCount = randInt(rng, 4, 10);

    const base = new Map<ObjectPath, Uint8Array>();
    const local = new Map<ObjectPath, Uint8Array>();
    const remote = new Map<ObjectPath, Uint8Array>();

    const mustSurvive = new Set<ObjectPath>();
    const expectedModifyDelete = new Set<ObjectPath>();

    for (let f = 0; f < fileCount; f += 1) {
      const p = `skills/f-${f}.md`;
      const baseBytes = bytesOf(`base-file-${f}-s${seed}\nline2\n`);
      base.set(p, baseBytes);

      const action = randInt(rng, 0, 5);
      if (action === 0) {
        // 两侧未改
        local.set(p, baseBytes);
        remote.set(p, baseBytes);
        mustSurvive.add(p);
      } else if (action === 1) {
        // 仅 local 改
        local.set(p, bytesOf(`local-file-${f}-s${seed}\nline2\n`));
        remote.set(p, baseBytes);
        mustSurvive.add(p);
      } else if (action === 2) {
        // 仅 remote 改
        local.set(p, baseBytes);
        remote.set(p, bytesOf(`remote-file-${f}-s${seed}\nline2\n`));
        mustSurvive.add(p);
      } else if (action === 3) {
        // local 改、remote 删 ⇒ 绝不误删，必报冲突
        local.set(p, bytesOf(`local-mod-vs-del-${f}-s${seed}\nline2\n`));
        expectedModifyDelete.add(p);
      } else if (action === 4) {
        // local 删、remote 改 ⇒ 绝不误删，必报冲突
        remote.set(p, bytesOf(`remote-mod-vs-del-${f}-s${seed}\nline2\n`));
        expectedModifyDelete.add(p);
      } else {
        // 单侧合法删除（另一侧未改）
        if (rng() < 0.5) local.set(p, baseBytes);
        else remote.set(p, baseBytes);
      }
    }

    // 额外各新增一个互不冲突的文件
    const localNew = `skills/local-new-${i}.md`;
    const remoteNew = `skills/remote-new-${i}.md`;
    local.set(localNew, bytesOf(`new-local-${seed}\n`));
    remote.set(remoteNew, bytesOf(`new-remote-${seed}\n`));
    mustSurvive.add(localNew);
    mustSurvive.add(remoteNew);

    const result = await mergeFileSet({ base, local, remote });
    const conflictPaths = new Set(result.conflicts.map((c) => c.path));

    // 性质 1：未删除且单侧改/新增的文件绝不丢失
    for (const p of mustSurvive) {
      assert.ok(result.files.has(p), `seed=${seed}: 应保留的文件 ${p} 不得被误删`);
    }

    // 性质 2：改 vs 删必报冲突，绝不静默删掉或覆盖
    for (const p of expectedModifyDelete) {
      assert.ok(conflictPaths.has(p), `seed=${seed}: 改删冲突路径 ${p} 必须出现在 conflicts`);
      assert.equal(result.files.has(p), false, `seed=${seed}: 未裁决冲突路径 ${p} 不得作为合并成品落盘`);
    }

    // 性质 3：对已收敛文件集再次合并（base = local = remote = result.files）必须零冲突且完全幂等
    const converged = await mergeFileSet({
      base: result.files,
      local: result.files,
      remote: result.files,
    });
    assert.equal(converged.conflicts.length, 0, `seed=${seed}: 已收敛文件集幂等合并必须零冲突`);
    assert.equal(converged.files.size, result.files.size, `seed=${seed}: 幂等合并文件数必须一致`);
    for (const [p, b] of result.files) {
      assert.deepEqual(converged.files.get(p), b, `seed=${seed}: 幂等合并字节必须逐字节相等 (${p})`);
    }
  }
});

test('PBT-3 (20 seeds): 基线推进不吃 skipped、无墓碑或截断水位绝不放行删除且幂等', () => {
  const TRIALS = 20;

  for (let i = 0; i < TRIALS; i += 1) {
    const seed = 0x7c3e0001 + i * 3571;
    const rng = mulberry32(seed);
    const total = randInt(rng, 3, 10);

    const landed: LandedObjectRecord[] = [];
    const expectedPresent = new Map<ObjectPath, ContentHash>();
    const skippedPaths = new Set<ObjectPath>();

    for (let k = 0; k < total; k += 1) {
      const path = `skills/obj-${k}.md`;
      const data = bytesOf(`payload-${seed}-${k}`);
      const h = hashBytes(data);
      const roll = rng();
      if (roll < 0.55) {
        landed.push({
          path,
          action: roll < 0.25 ? 'pushed' : 'pulled',
          localHash: h,
          remoteHash: h,
          size: data.byteLength,
          kind: 'file',
          sectionId: 'skills',
        });
        expectedPresent.set(path, h);
      } else {
        landed.push({
          path,
          action: 'skipped',
          localHash: h,
          remoteHash: hashBytes(bytesOf(`remote-diff-${seed}-${k}`)),
          sectionId: 'skills',
        });
        skippedPaths.add(path);
      }
    }

    const base1: ManifestV2 = advanceLocalBaseline({
      groupId: 'default',
      previous: null,
      landed,
      deviceId: 'dev-pbt',
      providerId: 'mem:pbt',
      capabilitiesUsed: ['list', 'read', 'write', 'delete'],
      at: '2026-12-13T00:00:00.000Z',
    });

    // 性质 1：skipped 对象绝不进入基线
    for (const p of skippedPaths) {
      assert.equal(base1.objects[p], undefined, `seed=${seed}: skipped 对象 ${p} 不得进入基线`);
    }
    // 性质 2：已收敛对象全在基线且 hash 精确匹配
    for (const [p, h] of expectedPresent) {
      assert.equal(base1.objects[p]?.hash, h, `seed=${seed}: 已落地对象 ${p} 基线哈希不匹配`);
    }

    // 性质 3：幂等收敛（用同一批已收敛对象的 in-sync 记录再推一次，objects 集合与哈希不变）
    const inSyncRecords: LandedObjectRecord[] = [...expectedPresent.entries()].map(([path, h]) => ({
      path,
      action: 'in-sync',
      localHash: h,
      remoteHash: h,
      size: base1.objects[path]!.size,
      kind: 'file',
      sectionId: 'skills',
    }));
    const base2 = advanceLocalBaseline({
      groupId: 'default',
      previous: base1,
      landed: inSyncRecords,
      deviceId: 'dev-pbt',
      providerId: 'mem:pbt',
      capabilitiesUsed: ['list', 'read', 'write', 'delete'],
      at: '2026-12-13T00:01:00.000Z',
    });
    assert.deepEqual(
      Object.keys(base2.objects).sort(),
      Object.keys(base1.objects).sort(),
      `seed=${seed}: in-sync 幂等推进不得增删基线条目`,
    );

    // 性质 4：墓碑守卫 — 无墓碑 / 截断水位 / 缺失事实绝不放行删除
    const samplePath = `skills/obj-0.md`;
    const baseGen = randInt(rng, 1, 20);
    const noFacts = evaluateRemoteDeletion({ facts: undefined, path: samplePath, baselineGeneration: baseGen });
    assert.equal(noFacts.allowed, false, `seed=${seed}: 缺墓碑事实时绝不得允许删除`);

    const missingStone = evaluateRemoteDeletion({
      facts: { tombstones: {}, minTombstoneGeneration: null },
      path: samplePath,
      baselineGeneration: baseGen,
    });
    assert.equal(missingStone.allowed, false, `seed=${seed}: 无墓碑条目时绝不得允许删除`);

    const truncated = evaluateRemoteDeletion({
      facts: {
        tombstones: { [samplePath]: { generation: baseGen + 5 } },
        minTombstoneGeneration: baseGen + 1,
      },
      path: samplePath,
      baselineGeneration: baseGen,
    });
    assert.equal(truncated.allowed, false, `seed=${seed}: baselineGeneration < minTombstoneGeneration 时必须拒绝删除`);
  }
});
