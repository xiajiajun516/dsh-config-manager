/**
 * 长操作超时**两侧同值**的护栏（2026-11）。
 *
 * 为什么要逐值钉住：宿主侧 `ROUTE_TIMEOUT_MS`（route-support.ts）与客户端
 * `LONG_REQUEST_TIMEOUT_MS`（client/common/http.ts）是**两处独立字面量**。
 * 只要有一边先动，就会出现「界面报导出失败、宿主仍在写盘」的 ADV-2 时序：
 * 大包（数百 MiB / 分钟级）下这条错位是真能复现的。
 *
 * 断三件事：
 *  ① 两个常量数值相等；
 *  ② 客户端常量必须是「整分钟」表达（`n * 60 * 1000`），否则 `timeoutMessage()` 的
 *     `Math.round(ms / 60_000)` 会把 14.5 分钟说成 15 分钟，文案与真实时限不符；
 *  ③ 客户端注释仍指向宿主真实文件（防止注释再指向错误的 `src/index.ts`）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROUTE_TIMEOUT_MS } from '../src/routes/route-support.ts';
import { LONG_REQUEST_TIMEOUT_MS } from '../src/client/common/infra/http.ts';

const MINUTE = 60_000;
const repoRoot = path.resolve(import.meta.dirname, '..');

test('route-timeout: 宿主 ROUTE_TIMEOUT_MS 与客户端 LONG_REQUEST_TIMEOUT_MS 同值', () => {
  assert.equal(ROUTE_TIMEOUT_MS, LONG_REQUEST_TIMEOUT_MS);
  assert.equal(ROUTE_TIMEOUT_MS, 15 * MINUTE, '整包上限 2 GiB 后的兜底时限；改值必须两侧一起改');
});

test('route-timeout: 客户端常量是整分钟表达，超时文案插值不会与真实时限错位', () => {
  const client = fs.readFileSync(path.join(repoRoot, 'src/client/common/infra/http.ts'), 'utf8');
  assert.match(
    client,
    /export const LONG_REQUEST_TIMEOUT_MS = \d+ \* 60 \* 1000;/,
    '必须是 n * 60 * 1000：timeoutMessage() 用 Math.round(ms / 60_000) 拼文案',
  );
  const minutes = Number(/LONG_REQUEST_TIMEOUT_MS = (\d+) \* 60 \* 1000/.exec(client)?.[1]);
  assert.equal(minutes * MINUTE, ROUTE_TIMEOUT_MS);
});

test('route-timeout: 客户端注释指向宿主真实来源（route-support.ts），不再错指 src/index.ts', () => {
  const client = fs.readFileSync(path.join(repoRoot, 'src/client/common/infra/http.ts'), 'utf8');
  assert.match(client, /与宿主 `src\/routes\/route-support\.ts` 的 ROUTE_TIMEOUT_MS 对齐/);
  assert.doesNotMatch(client, /与宿主 `src\/index\.ts` 的 ROUTE_TIMEOUT_MS 对齐/);
  // 宿主侧：常量必须仍然是「分钟」表达，且文案由常量插值（改时限 → 文案自动跟着走）
  const host = fs.readFileSync(path.join(repoRoot, 'src/routes/route-support.ts'), 'utf8');
  assert.match(host, /export const ROUTE_TIMEOUT_MS = \d+ \* 60 \* 1000;/);
});
