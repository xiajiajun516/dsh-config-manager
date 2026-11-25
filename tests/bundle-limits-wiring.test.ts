/**
 * 整包上限 2 GiB 的**注入点护栏**（2026-11）。
 *
 * 为什么需要源码级守卫：这条扩容的正确性完全取决于「四类读写点都换成 BUNDLE_ZIP_LIMITS、
 * 而外部来源仍守 DEFAULT」——两者都是**常量选择**，不是行为分支，单测很容易在某一侧漏掉。
 * 改动前最容易漏的是 `maxCompressedBytes`（200 MiB）：2 GiB 包压后约 1 GiB，导出成功但导入必拒。
 *
 * 覆盖：
 *  ① 备份包四个注入点都真的传了 BUNDLE_ZIP_LIMITS；
 *  ② 市场包 / 外部来源 / 恢复包 / 审计这些**非本插件备份包**的读取点仍不传（⇒ DEFAULT）；
 *  ③ DEFAULT_ZIP_SAFETY_LIMITS 仍是 500 / 200 / 100 MiB（不得被顺手放宽）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { BUNDLE_MAX_BYTES, BUNDLE_MAX_COMPRESSED_BYTES, BUNDLE_MAX_TOTAL_BYTES, BUNDLE_ZIP_LIMITS, DEFAULT_ZIP_SAFETY_LIMITS } from '../src/utils/zip.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(repoRoot, rel), 'utf8');
}

const MIB = 1024 * 1024;

/* ---------------- ③ DEFAULT 不动 ---------------- */

test('bundle-limits: DEFAULT_ZIP_SAFETY_LIMITS 仍是 500 / 200 / 100 MiB（外部来源限额不得被顺手放宽）', () => {
  assert.equal(DEFAULT_ZIP_SAFETY_LIMITS.maxTotalBytes, 500 * MIB);
  assert.equal(DEFAULT_ZIP_SAFETY_LIMITS.maxCompressedBytes, 200 * MIB);
  assert.equal(DEFAULT_ZIP_SAFETY_LIMITS.maxSingleBytes, 100 * MIB);
  assert.equal(DEFAULT_ZIP_SAFETY_LIMITS.maxEntries, 10_000);
  assert.equal(DEFAULT_ZIP_SAFETY_LIMITS.maxRatio, 200);
  // BUNDLE 只放大三个体积上限，条目数与压缩比仍取 DEFAULT
  const merged = { ...DEFAULT_ZIP_SAFETY_LIMITS, ...BUNDLE_ZIP_LIMITS };
  assert.equal(BUNDLE_MAX_BYTES, 2 * 1024 * MIB);
  assert.equal(merged.maxTotalBytes, BUNDLE_MAX_TOTAL_BYTES);
  assert.equal(BUNDLE_MAX_TOTAL_BYTES, 2 * 1024 * MIB + 64 * MIB, '解压累计留 64 MiB 余量（2 GiB 包还要装 manifest/checksums）');
  assert.equal(merged.maxCompressedBytes, BUNDLE_MAX_COMPRESSED_BYTES);
  assert.equal(BUNDLE_MAX_COMPRESSED_BYTES, 2 * 1024 * MIB + 64 * MIB, '压缩闸留 64 MiB 膨胀余量（2 GiB 随机包实测 +656 209 B）');
  assert.deepEqual(Object.keys(BUNDLE_ZIP_LIMITS).sort(), ['maxCompressedBytes', 'maxSingleBytes', 'maxTotalBytes']);
  assert.equal(merged.maxSingleBytes, 2 * 1024 * MIB);
  assert.equal(merged.maxEntries, 10_000);
  assert.equal(merged.maxRatio, 200);
});

/* ---------------- ① 四个注入点 ---------------- */

test('bundle-limits: 注入点 ①Analyzer/Importer —— 备份包两个入口都带 BUNDLE_ZIP_LIMITS，其余调用点不带', () => {
  const index = read('src/index.ts');
  const calls = (index.match(/makeImporter\((?:BUNDLE_ZIP_LIMITS)?\)/g) ?? []).sort();
  assert.deepEqual(
    calls,
    ['makeImporter()', 'makeImporter(BUNDLE_ZIP_LIMITS)', 'makeImporter(BUNDLE_ZIP_LIMITS)'],
    '备份包的 analyze / plan 必须传限额；同步引擎（importer: makeImporter()）不得传，否则外部来源被放宽到 2 GiB',
  );
  // consult / market 的 dry-run 在各自文件里裸调（不带限额）——外部来源必须守 DEFAULT
  for (const rel of ['src/routes/consult.ts', 'src/routes/market.ts']) {
    assert.match(read(rel), /const importer = makeImporter\(\)/, rel + ' 的 dry-run 必须裸调 makeImporter()（⇒ DEFAULT 限额）');
  }
  // limits 必须真的进到 Importer 构造（否则传了也没用）
  assert.match(index, /new Importer\(\{[\s\S]{0,400}?\blimits,/, 'makeImporter 必须把 limits 透传给 Importer');
  assert.match(index, /import \{[^}]*BUNDLE_ZIP_LIMITS[^}]*\} from '\.\/utils\/zip\.ts'/, 'index.ts 必须从单一来源取常量');
});

test('bundle-limits: 注入点 ②Exporter —— extras 预算复核用 BUNDLE 限额，否则 2 GiB 包的 extras 会被整块剔掉', () => {
  const exporter = read('src/core/exporter.ts');
  assert.match(exporter, /planZipWrite\(entries, this\.bundleLimits,/, '计划阶段必须按本包读侧限额度量');
  assert.match(exporter, /this\.bundleLimits = opts\.bundleLimits \?\? BUNDLE_ZIP_LIMITS;/, '缺省必须是 BUNDLE_ZIP_LIMITS');
  assert.doesNotMatch(exporter, /planZipWrite\(entries, \{\},/, '空对象 = DEFAULT（500/200/100 MiB），会把大包 extras 误剔');
});

test('bundle-limits: 注入点 ③tryDecryptCredentials —— 只解自己的加密备份，读限额必须是 BUNDLE', () => {
  const support = read('src/routes/route-support.ts');
  assert.match(support, /parseZip\(raw, BUNDLE_ZIP_LIMITS\)/, '解密凭据的读路径必须按 2 GiB 读');
  assert.doesNotMatch(support, /parseZip\(raw\)/, '裸 parseZip(raw) = DEFAULT，2 GiB 包会在这一步被拒');
});

test('bundle-limits: 注入点 ④CLI 审计 —— 解锁/列表加密备份也按 BUNDLE 读', () => {
  const cli = read('src/cli/actions.ts');
  assert.match(cli, /parseZip\(plain, BUNDLE_ZIP_LIMITS\)/, 'CLI 必须与 GUI 同口径（否则「GUI 导出、CLI 打不开」）');
  assert.doesNotMatch(cli, /parseZip\(plain\)/);
});

/* ---------------- ② 非备份包路径仍守 DEFAULT ---------------- */

test('bundle-limits 反证：市场包 / 外部来源 / 恢复校验 / 远端快照 的读取点都**不传** BUNDLE 限额', () => {
  // 市场包：自述解析与安全检查各一处
  for (const rel of ['src/market/prepare.ts', 'src/market/security.ts']) {
    const src = read(rel);
    assert.match(src, /createHardenedZipParser\(\)/, rel + ' 应使用无默认限额的加固解析器（⇒ DEFAULT）');
    assert.doesNotMatch(src, /BUNDLE_ZIP_LIMITS|BUNDLE_MAX_BYTES/, rel + ' 市场包不得使用备份包限额');
  }
  // 恢复包 / 备份校验
  const verify = read('src/core/backup-verify.ts');
  assert.doesNotMatch(verify, /BUNDLE_ZIP_LIMITS|BUNDLE_MAX_BYTES/, '恢复/校验路径必须继续守 DEFAULT');
  // 外部来源（foreign）与 consult 分析
  const consult = read('src/core/consult-source.ts');
  assert.doesNotMatch(consult, /BUNDLE_ZIP_LIMITS|BUNDLE_MAX_BYTES/, 'consult 分析外部来源必须守 DEFAULT');
  for (const rel of ['src/routes/consult.ts', 'src/routes/market.ts']) {
    const src = read(rel);
    assert.doesNotMatch(src, /makeImporter\(BUNDLE_ZIP_LIMITS\)/, rel + ' 的 dry-run 不得走 2 GiB 限额');
  }
  // 同步引擎（:2454 的 importer）同样不传
  const index = read('src/index.ts');
  assert.match(index, /importer: makeImporter\(\),/, '同步引擎的 Importer 必须保持 DEFAULT');
});

/* ---------------- ④ 网关与 agent 工具面也必须走 BUNDLE ---------------- */

test('bundle-limits: HTTP 执行端点与 agent 工具面都传 BUNDLE_ZIP_LIMITS（改成 DEFAULT 必须红）', () => {
  const importRoute = read('src/routes/import.ts');
  assert.match(importRoute, /makeImporter\(BUNDLE_ZIP_LIMITS\)\.executeImportPlan\(/, '执行端点必须按 2 GiB 读包');
  assert.doesNotMatch(importRoute, /makeImporter\(\)\.executeImportPlan\(/, '执行端点不得退回复用 DEFAULT');

  const modelTools = read('src/core/model-tools.ts');
  const agentCalls = modelTools.match(/deps\.makeImporter\?\.\(([^)]*)\)/g) ?? [];
  assert.deepEqual(agentCalls, ['deps.makeImporter?.(BUNDLE_ZIP_LIMITS)', 'deps.makeImporter?.(BUNDLE_ZIP_LIMITS)'],
    'agent 的 import_plan / import_apply 必须按 2 GiB 读自家备份包（config_backup 写的就是它）');
  const deps = read('src/routes/model-tools-deps.ts');
  assert.match(deps, /makeImporter: \(limits\?: ZipSafetyLimits\) => Importer/, 'deps 类型必须透传 limits');
});

test('bundle-limits: extras 预算刻意保持 DEFAULT（第三方插件数据不随整包上限放大）', async () => {
  const { EXTRAS_BUDGET } = await import('../src/adapters/extras.ts');
  assert.equal(EXTRAS_BUDGET.maxSingleBytes, DEFAULT_ZIP_SAFETY_LIMITS.maxSingleBytes);
  assert.equal(EXTRAS_BUDGET.maxTotalBytes, DEFAULT_ZIP_SAFETY_LIMITS.maxTotalBytes);
  assert.equal(EXTRAS_BUDGET.maxEntries, DEFAULT_ZIP_SAFETY_LIMITS.maxEntries);
  assert.equal(EXTRAS_BUDGET.maxRatio, DEFAULT_ZIP_SAFETY_LIMITS.maxRatio);
  assert.notEqual(EXTRAS_BUDGET.maxTotalBytes, BUNDLE_ZIP_LIMITS.maxTotalBytes, 'extras 不得跟着放大到 2 GiB');
});
