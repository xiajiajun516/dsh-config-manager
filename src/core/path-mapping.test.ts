/**
 * 路径前缀映射应用口径（`applyPathMapping`）单测。
 *
 * 守的是「有序、单趟、段边界」三条语义：映射按声明序**链式**生效（不是首条命中即停），
 * 反斜杠先归一成斜杠，未命中或与原文等价一律返回 `null`（调用方据此不改写）。
 * 期望值全部是字面量，不由被测实现反向构造。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { applyPathMapping, type PathMappingRule } from './path-mapping.ts';

test('path-mapping: 规则按声明序链式应用且反斜杠归一', () => {
  const chain: PathMappingRule[] = [
    { oldPrefix: '/a', newPrefix: '/x' },
    { oldPrefix: '/x', newPrefix: '/y' },
  ];
  assert.equal(applyPathMapping('/a/b', chain), '/y/b', '按声明序链式应用');

  const reversed: PathMappingRule[] = [
    { oldPrefix: '/x', newPrefix: '/y' },
    { oldPrefix: '/a', newPrefix: '/x' },
  ];
  assert.equal(applyPathMapping('/a/b', reversed), '/x/b', '颠倒声明序 → 结果不同（钉住「有序」）');

  // 反斜杠先归一成斜杠，再按段边界命中（'a\b' 归一为 'a/b'）
  assert.equal(applyPathMapping('a\\b', [{ oldPrefix: 'a', newPrefix: 'z' }]), 'z/b');

  assert.equal(applyPathMapping('/a/b', []), null, '无规则 → null');
  assert.equal(applyPathMapping('/a/b', [{ oldPrefix: '/a', newPrefix: '/a' }]), null, '映射前后等价 → null');
  assert.equal(applyPathMapping('/c/d', [{ oldPrefix: '/a', newPrefix: '/x' }]), null, '未命中 → null');
  assert.equal(applyPathMapping('/a', [{ oldPrefix: '/a', newPrefix: '/x' }]), '/x', '整串命中也要改写');
});

test('path-mapping: 部分段命中不算映射', () => {
  // 段边界：'/app/x' 的字符串前缀是 '/a'，但 '/a' 不是一个完整段 → 不改写。
  // 段边界判定本体在 src/utils/paths.ts（另有 src/utils/paths.test.ts:60-61 覆盖该行为），
  // 本用例从 applyPathMapping 出口钉住它，防止上游把段边界判成 startsWith。
  assert.equal(
    applyPathMapping('/app/x', [{ oldPrefix: '/a', newPrefix: '/z' }]),
    null,
    '部分段命中不算映射',
  );
});
