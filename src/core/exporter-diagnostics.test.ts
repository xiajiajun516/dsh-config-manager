/**
 * P2-1 / F1-15：Exporter 报告聚合结构化机器码 diagnostics（空则省略该键）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Exporter } from './exporter.ts';
import { PluginDataAdapter } from '../adapters/plugin/plugin-data.ts';
import { makeContext } from '../adapters/test-helpers.ts';
import type { ConfigAdapter, HostContext } from './types.ts';

async function withTmp(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-exp-diag-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('P2-1 Exporter：有 diagnostics 的分区会合入 ExportReport.diagnostics 并补齐 section', async () => {
  await withTmp(async (tmp) => {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    ctx.osHomeDir = ctx.homeDir;
    ctx.homeFs = ctx.fs;
    await ctx.fs.writeFile('profiles/web/package.json', Buffer.from('{"dependencies":{"p":"1.0.0"}}'));
    await ctx.fs.writeFile(
      'profiles/web/node_modules/p/package.json',
      Buffer.from(JSON.stringify({ name: 'p', dsh: { dataDirs: [{ path: '/bad-abs' }] } })),
    );
    const adapter = new PluginDataAdapter('pluginData', { sources: [], env: {} });
    const out = await new Exporter({ ctx: ctx as HostContext, adapters: [adapter] }).export({
      includeSecrets: false,
      only: ['pluginData'],
      outPath: path.join(tmp, 'out.zip'),
    });
    const diag = out.report.diagnostics?.find((d) => d.code === 'declaration.invalid-path');
    assert.ok(diag !== undefined, '导出报告应聚合 pluginData 诊断');
    assert.equal(diag.section, 'pluginData');
    assert.equal(diag.detail?.['plugin'], 'p');
  });
});

test('P2-1 Exporter：无 diagnostics 时 report 不写 diagnostics 键（旧报告零多余字段）', async () => {
  await withTmp(async (tmp) => {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    const cleanAdapter: ConfigAdapter = {
      id: 'settings',
      displayName: 'Settings',
      defaultIncluded: true,
      portability: 'portable',
      async export() {
        return { sectionId: 'settings', data: { ok: true }, counts: { items: 1 }, warnings: [] };
      },
      async validate() { return { valid: true, issues: [] }; },
      async analyzeImport() { return []; },
      async applyItem() { return { ok: true }; },
    };
    const out = await new Exporter({ ctx: ctx as HostContext, adapters: [cleanAdapter] }).export({
      includeSecrets: false,
      outPath: path.join(tmp, 'clean.zip'),
    });
    assert.equal('diagnostics' in out.report, false, '空诊断不得写入 report.diagnostics');
  });
});
