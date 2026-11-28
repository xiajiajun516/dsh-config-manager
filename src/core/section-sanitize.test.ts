/**
 * 分区载荷脱敏唯一入口（`sanitizeSectionData`）单测。
 *
 * 守的是「同一分区数据的五个出口必须逐字相同」这条不变量：脱敏后的载荷必须原样交给
 * 归属标注钩子（同引用），钩子的返回值才是最终载荷，`hits` 一路同引用不被重造。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { sanitizeSectionData, type SectionScanner } from './section-sanitize.ts';
import type { SensitiveHit } from './types.ts';

const HITS: SensitiveHit[] = [
  { path: 'patch[0].raw.apiKey', field: 'apiKey' },
  { path: 'patch[1].raw.token', field: 'token' },
];

const SANITIZED: unknown = { patch: [{ raw: { apiKey: '***' } }, { raw: { token: '***' } }] };

test('sanitize: adapter 收到 sanitized 且 this 绑定正确', () => {
  const input = { patch: [{ raw: { apiKey: 'sk-live-xxx', token: 't' } }] };
  const annotated: unknown = { ...(SANITIZED as Record<string, unknown>), annotated: true };
  const seen: { self: unknown; data: unknown; hits: unknown }[] = [];

  const adapter = {
    annotateRedactions(sanitized: unknown, hits: SensitiveHit[]): unknown {
      seen.push({ self: this, data: sanitized, hits });
      return annotated;
    },
  };
  let scannedInput: unknown;
  const scanner: SectionScanner = {
    scanAndRedact(value) {
      scannedInput = value;
      return { sanitized: SANITIZED, hits: HITS };
    },
  };

  const out = sanitizeSectionData(adapter, scanner, input);

  assert.equal(scannedInput, input, '扫描器必须收到调用方原样传入的数据');
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.self, adapter, 'this 必须绑定到 adapter（钩子要读自己的配置）');
  assert.equal(seen[0]?.data, SANITIZED, '钩子收到的必须是扫描器产出的 sanitized（同引用）');
  assert.equal(seen[0]?.hits, HITS, '钩子收到的必须是扫描器产出的 hits（同引用）');
  assert.equal(out.sanitized, annotated, '最终载荷 = 钩子返回值');
  assert.equal(out.hits, HITS, '返回的 hits 与扫描结果同引用');
});

test('sanitize: 无 annotateRedactions 时原样透传', () => {
  let scans = 0;
  const scanner: SectionScanner = {
    scanAndRedact: () => {
      scans++;
      return { sanitized: SANITIZED, hits: HITS };
    },
  };

  // ① 整个分区没有适配器
  const viaUndefinedAdapter = sanitizeSectionData(undefined, scanner, {});
  assert.equal(viaUndefinedAdapter.sanitized, SANITIZED);
  assert.equal(viaUndefinedAdapter.hits, HITS);

  // ② 适配器存在但没实现钩子（属性显式为 undefined）：没有可调用的函数，
  //    调用即 TypeError —— 走完不抛就证明零调用
  const adapterWithoutHook = { annotateRedactions: undefined };
  const viaMissingHook = sanitizeSectionData(adapterWithoutHook, scanner, {});
  assert.equal(viaMissingHook.sanitized, SANITIZED);
  assert.equal(viaMissingHook.hits, HITS);

  assert.equal(scans, 2, '每次调用只扫描一次，透传不额外扫描');
});
