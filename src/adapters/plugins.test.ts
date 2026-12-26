/**
 * plugins adapter 测试：插件清单 + 用户 patch 行导出、
 * 已装同版本 Skip / 未装 Install / patch 行 Create，applyItem（install → needsRestart；patch 写回）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BUNDLE_DECLARE_CATEGORY, PluginsAdapter } from './plugins.ts';
import { projectApplyReport } from '../sync/plugin-removals.ts';
import { engineMsg, setEngineLocale } from '../core/engine-locale.ts';
import { McpAdapter } from './mcp.ts';
import { makeContext, makeImportContext, MemSnapshotStore } from './test-helpers.ts';
import { PLUGIN_PROFILE_MANIFEST_REF } from '../core/backup.ts';
import { Importer } from '../core/importer.ts';
import { buildSnapshotZip } from '../sync/snapshot-zip.ts';
import type { PluginsSection } from '../schema/types.ts';
import type { PlanItem } from '../core/types.ts';
import type { SyncSnapshot } from '../sync/transport.ts';

test('issue #35：patch 文件随分区迁移；目标缺失的 patchedDependencies 声明导入时剔除', async () => {
  const ws = [
    'allowBuilds:',
    '  ssh2: true',
    'patchedDependencies:',
    '  dsh-approval-gate: patches/dsh-approval-gate.patch',
    '  dsh-whale-galgame: patches/dsh-whale-galgame.patch',
    '',
  ].join('\n');
  const src = makeContext('win32', 'C:\\Users\\alice', 'web');
  await src.fs.writeFile('profiles/web/pnpm-workspace.yaml', new TextEncoder().encode(ws));
  await src.fs.writeFile('profiles/web/patches/dsh-approval-gate.patch', new TextEncoder().encode('diff --git a/x b/x\n'));
  // 源机缺第二个 patch 文件 → 导出必须告警（此前静默只搬声明）

  const adapter = new PluginsAdapter();
  const out = await adapter.export(src, { includeSecrets: false });
  assert.deepEqual(out.data.patchFiles?.map((p) => p.relativePath), ['patches/dsh-approval-gate.patch']);
  assert.ok(out.warnings.some((w) => w.includes('dsh-whale-galgame')), `源机缺 patch 文件必须告警: ${out.warnings.join(' | ')}`);

  // 目标机全新：只有携带了文件的那条声明能被满足
  const dst = makeContext('linux', '/home/bob', 'web');
  const items = await adapter.analyzeImport(out.data, makeImportContext(dst, new Map([['plugins', out.data]])));
  const wsItem = items.find((i) => i.id === 'plugins:pnpm-workspace');
  assert.equal(wsItem?.kind, 'Create');
  assert.ok(wsItem?.detail?.includes('dsh-whale-galgame'), '剔除必须在计划项里说清');
  assert.ok(
    items.some((i) => i.id === 'plugins:pnpm-workspace-dropped' && i.kind === 'Warning'),
    '剔除必须是可见的信息项（不静默改配置语义）',
  );

  // patch 文件必须成为计划项（进导入前快照 → 可回滚；且用户可见）
  const patchItems = items.filter((i) => i.id.startsWith('plugins:patch:'));
  assert.equal(patchItems.length, 1, `每个携带的 patch 文件都应有计划项: ${items.map((i) => i.id).join(',')}`);
  assert.equal(patchItems[0]?.id, 'plugins:patch:patches/dsh-approval-gate.patch');
  assert.equal(patchItems[0]?.kind, 'Create');
  assert.deepEqual(patchItems[0]?.target, { adapter: 'plugins', ref: 'patchFile:patches/dsh-approval-gate.patch' });
  // 顺序不变量：patch 文件必须先于 pnpm-workspace.yaml（否则会留下「声明在、文件未到」的窗口，
  // 中途中断后目标机 pnpm 从此拒绝一切 add），两者都必须先于插件安装项。
  const order = items.map((i) => i.id);
  assert.ok(
    order.indexOf(patchItems[0]!.id) < order.indexOf('plugins:pnpm-workspace'),
    `patch 文件项必须先于 pnpm-workspace 项: ${order.join(' → ')}`,
  );
  const firstInstall = order.findIndex((id) => id.startsWith('plugin:'));
  if (firstInstall >= 0) {
    assert.ok(
      order.indexOf('plugins:pnpm-workspace') < firstInstall,
      `pnpm-workspace 项必须先于插件安装项: ${order.join(' → ')}`,
    );
  }

  // 按计划顺序执行：先 patch 文件项，再 pnpm-workspace 项
  const patchApply = await adapter.applyItem(patchItems[0]!, makeImportContext(dst, new Map([['plugins', out.data]])));
  assert.equal(patchApply.ok, true);
  assert.equal(
    new TextDecoder().decode(dst.fs.files.get('/home/bob/profiles/web/patches/dsh-approval-gate.patch')!),
    'diff --git a/x b/x\n',
    'patch 文件必须与声明同进同出（落到 profile 的 patches/ 目录）',
  );
  const r = await adapter.applyItem(wsItem!, makeImportContext(dst, new Map([['plugins', out.data]])));
  assert.equal(r.ok, true);
  const writtenWs = new TextDecoder().decode(dst.fs.files.get('/home/bob/profiles/web/pnpm-workspace.yaml')!);
  assert.ok(writtenWs.includes('dsh-approval-gate: patches/dsh-approval-gate.patch'), '可满足的声明必须保留');
  assert.ok(!writtenWs.includes('dsh-whale-galgame'), '不可满足的声明绝不能写入（否则目标机 pnpm 拒绝一切安装）');
  assert.ok(writtenWs.includes('allowBuilds:'), '其余配置不受影响');

  // 内容一致 → Skip（幂等，不重复写）
  const again = await adapter.analyzeImport(out.data, makeImportContext(dst, new Map([['plugins', out.data]])));
  assert.equal(again.find((i) => i.id.startsWith('plugins:patch:'))?.kind, 'Skip');
  // 内容不同 → Conflict（不静默覆盖目标机已有的 patch）
  await dst.fs.writeFile('profiles/web/patches/dsh-approval-gate.patch', new TextEncoder().encode('different\n'));
  const conflicted = await adapter.analyzeImport(out.data, makeImportContext(dst, new Map([['plugins', out.data]])));
  assert.equal(conflicted.find((i) => i.id.startsWith('plugins:patch:'))?.kind, 'Conflict');

  // 目标机本来就有该 patch 文件 → 声明保留（不误删用户环境里已就位的补丁）
  const dst2 = makeContext('linux', '/home/bob2', 'web');
  await dst2.fs.writeFile('profiles/web/patches/dsh-whale-galgame.patch', new TextEncoder().encode('existing\n'));
  const items2 = await adapter.analyzeImport(out.data, makeImportContext(dst2, new Map([['plugins', out.data]])));
  assert.equal(items2.some((i) => i.id === 'plugins:pnpm-workspace-dropped'), false, '文件已存在 → 无需剔除');
  const wsItem2 = items2.find((i) => i.id === 'plugins:pnpm-workspace');
  const r2 = await adapter.applyItem(wsItem2!, makeImportContext(dst2, new Map([['plugins', out.data]])));
  assert.equal(r2.ok, true);
  const written2 = new TextDecoder().decode(dst2.fs.files.get('/home/bob2/profiles/web/pnpm-workspace.yaml')!);
  assert.ok(written2.includes('dsh-whale-galgame: patches/dsh-whale-galgame.patch'), '已存在的 patch 文件对应声明必须保留');
});

test('issue #35：用户否决 patch 覆盖时，pnpm-workspace 项不得越权替它落盘（也不得留下悬空声明）', async () => {
  const ws = [
    'patchedDependencies:',
    '  mine: patches/mine.patch',
    '',
  ].join('\n');
  const src = makeContext('win32', 'C:\\Users\\alice', 'web');
  await src.fs.writeFile('profiles/web/pnpm-workspace.yaml', new TextEncoder().encode(ws));
  await src.fs.writeFile('profiles/web/patches/mine.patch', new TextEncoder().encode('BACKUP VERSION\n'));
  const adapter = new PluginsAdapter();
  const out = await adapter.export(src, { includeSecrets: false });

  // 场景 A：目标机已有**不同**的 patch 文件 → 计划项是 Conflict；
  // 用户 keepCurrent（不应用该项）→ 文件必须保持原样，且声明仍然成立（文件在，pnpm 能读）。
  const dst = makeContext('linux', '/home/bob', 'web');
  await dst.fs.writeFile('profiles/web/patches/mine.patch', new TextEncoder().encode('LOCAL VERSION\n'));
  const items = await adapter.analyzeImport(out.data, makeImportContext(dst, new Map([['plugins', out.data]])));
  const patchItem = items.find((i) => i.id.startsWith('plugins:patch:'));
  assert.equal(patchItem?.kind, 'Conflict');
  const wsItem = items.find((i) => i.id === 'plugins:pnpm-workspace');
  assert.ok(wsItem !== undefined, '配置内容不同 → 仍应有 pnpm-workspace 项');
  const r = await adapter.applyItem(wsItem!, makeImportContext(dst, new Map([['plugins', out.data]])));
  assert.equal(r.ok, true);
  assert.equal(
    new TextDecoder().decode(dst.fs.files.get('/home/bob/profiles/web/patches/mine.patch')!),
    'LOCAL VERSION\n',
    '配置项绝不能覆盖用户已否决（keepCurrent）的 patch 文件',
  );
  const written = new TextDecoder().decode(dst.fs.files.get('/home/bob/profiles/web/pnpm-workspace.yaml')!);
  assert.ok(written.includes('mine: patches/mine.patch'), '文件仍在 → 声明必须保留（否则白丢用户的补丁配置）');

  // 场景 B：目标机没有该文件、且 patch 项未被应用（用户跳过 / 被墓碑过滤）→
  // 声明必须被剔除，绝不留下「声明在、文件不在」的致命组合。
  const dst2 = makeContext('linux', '/home/bob2', 'web');
  const items2 = await adapter.analyzeImport(out.data, makeImportContext(dst2, new Map([['plugins', out.data]])));
  const wsItem2 = items2.find((i) => i.id === 'plugins:pnpm-workspace');
  const r2 = await adapter.applyItem(wsItem2!, makeImportContext(dst2, new Map([['plugins', out.data]])));
  assert.equal(r2.ok, true);
  const written2 = new TextDecoder().decode(dst2.fs.files.get('/home/bob2/profiles/web/pnpm-workspace.yaml')!);
  assert.ok(!written2.includes('patchedDependencies'), `悬空声明必须剔除: ${JSON.stringify(written2)}`);
  assert.equal(dst2.fs.files.has('/home/bob2/profiles/web/patches/mine.patch'), false, '配置项不得越权写 patch 文件');
});

test('plugins: 导出剔除插件自身（默认 dsh-config-manager，可配置）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  ctx.plugins.installed.set('dsh-config-manager', { name: 'dsh-config-manager', version: '0.1.28', enabled: true });
  ctx.plugins.installed.set('@linxin666/dsh-ssh', { name: '@linxin666/dsh-ssh', version: '0.1.12', enabled: true });
  ctx.plugins.installed.set('dsh-memory-evolve', { name: 'dsh-memory-evolve', version: '1.0.0', enabled: true });

  // 默认 selfName = dsh-config-manager → 从导出清单剔除
  const adapter = new PluginsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(out.data.plugins.length, 2, '自身应被剔除');
  assert.ok(!out.data.plugins.some((p) => p.name === 'dsh-config-manager'), '导出清单不应包含自身');
  assert.ok(out.data.plugins.some((p) => p.name === '@linxin666/dsh-ssh'));
  assert.ok(out.data.plugins.some((p) => p.name === 'dsh-memory-evolve'));

  // 空 selfName 表示不过滤（保留全部）
  const adapterAll = new PluginsAdapter('');
  const outAll = await adapterAll.export(ctx, { includeSecrets: false });
  assert.equal(outAll.data.plugins.length, 3, 'selfName="" 不过滤');

  // 可配置成任意包名（如 scope 化安装名）
  const adapterScoped = new PluginsAdapter('@scope/dsh-config-manager');
  const outScoped = await adapterScoped.export(ctx, { includeSecrets: false });
  assert.equal(outScoped.data.plugins.length, 3, '不同包名不匹配 → 不过滤');
});

test('plugins: 导出清单与 patch 行', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  ctx.plugins.installed.set('@linxin666/dsh-ssh', { name: '@linxin666/dsh-ssh', version: '0.1.12', enabled: true, isBundle: true, inBundles: ['@linxin666/dsh-web-ui-all'] });
  ctx.plugins.installed.set('dsh-memory-evolve', { name: 'dsh-memory-evolve', version: '1.0.0', enabled: true, spec: 'github:csyangwen/dsh-memory-evolve' });
  ctx.plugins.installed.set('@deepseek-ai/dsh-base', { name: '@deepseek-ai/dsh-base', version: '0.1.0-rc.6', enabled: true });
  ctx.patchFile.lines.set('skill-badge', { lineId: 'skill-badge', raw: { id: 'skill-badge', disabled: true } });

  const adapter = new PluginsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(out.data.version, 1);
  assert.equal(out.data.plugins.length, 3);
  assert.equal(out.data.patch.length, 1);
  assert.equal(out.data.patch[0]?.lineId, 'skill-badge');
  const ssh = out.data.plugins.find((p) => p.name === '@linxin666/dsh-ssh');
  assert.equal(ssh?.isBundle, true);
  assert.deepEqual(ssh?.inBundles, ['@linxin666/dsh-web-ui-all']);
  // 非 registry spec 必须随导出保留（导入时按此重装）
  const mem = out.data.plugins.find((p) => p.name === 'dsh-memory-evolve');
  assert.equal(mem?.spec, 'github:csyangwen/dsh-memory-evolve');
  assert.equal(out.data.pnpmWorkspace, null, '目标无 pnpm-workspace.yaml → null');

  const v = await adapter.validate(out.data);
  assert.equal(v.valid, true);
});

test('issue #71: plugins 导出同时收集两层 patch 行（此前只读 home 层）', async () => {
  const PROFILE_REL = 'profiles/tauri/cordis.patch.yml';
  const src = makeContext('win32', 'C:\\Users\\alice', 'tauri');
  src.patchFile.lines.set('typert-gateway', { lineId: 'typert-gateway', raw: { id: 'typert-gateway', disabled: false } });
  // 真机形态：禁用行（mnemon-strategy-*）写在 profile 层，home 层另有插件配置行
  src.patchFile.bucket(PROFILE_REL).set('mnemon-strategy-a', {
    lineId: 'mnemon-strategy-a',
    raw: { id: 'mnemon-strategy-a', name: '@mnemon/strategy-a', disabled: true },
  });
  const adapter = new PluginsAdapter();
  const out = await adapter.export(src, { includeSecrets: false });
  assert.equal(out.data.patch.length, 2, '真机的行在 profile 层，只读 home 层会漏掉');
  assert.equal(out.data.patch.find((p) => p.lineId === 'mnemon-strategy-a')?.file, PROFILE_REL, '每行必须记住来源层');
  assert.equal(out.data.patch.find((p) => p.lineId === 'typert-gateway')?.file, 'cordis.patch.yml');

  // 导入写回原层：目标机没有该行 → Create，落在**目标机当前 profile 层**
  const dst = makeContext('linux', '/home/bob', 'web');
  const sections = new Map([['plugins', out.data]]);
  const items = await adapter.analyzeImport(out.data, makeImportContext(dst, sections));
  const created = items.find((i) => i.id === 'patch:mnemon-strategy-a');
  assert.equal(created?.kind, 'Create');
  const r = await adapter.applyItem(created!, makeImportContext(dst, sections));
  assert.equal(r.ok, true);
  assert.equal(dst.patchFile.bucket('profiles/web/cordis.patch.yml').has('mnemon-strategy-a'), true, '写回目标机的 profile 层');
  assert.equal(dst.patchFile.lines.has('mnemon-strategy-a'), false, '不得搬到 home 层');
});

/**
 * C8（2026-11）：`cordis.patch.yml` 是一本清单，plugins 导出曾整本带走 —— 没勾「MCP 连接器」时
 * dsh-mcp-client 行（command/args/env + 本机 cwd）照样上远端。用户选定语义：只带非 MCP 行，
 * MCP 行由 mcp 分区负责（勾了才走）。判定必须与 mcp 适配器同口径，否则两边漂。
 */
test('C8: 未勾选 MCP 时 plugins 载荷不带 MCP patch 行；勾了仍由 mcp 分区带走', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice', 'web');
  src.patchFile.lines.set('skill-badge', { lineId: 'skill-badge', raw: { id: 'skill-badge', disabled: true } });
  // 真机形态：MCP 行由 DSH 的 MCP 工具写进 profile 层，config 里带本机 cwd
  src.patchFile.bucket('profiles/web/cordis.patch.yml').set('mcp-citra', {
    lineId: 'mcp-citra',
    raw: {
      id: 'mcp-citra',
      name: 'dsh-mcp-client',
      config: { serverName: 'citra', command: 'npx', args: ['-y', '@sylphx/citra'], cwd: 'C:\\Users\\alice\\proj' },
    },
  });
  // 块形态混排：只剔 MCP 条目，绝不整块丢（否则连带丢掉同块里的用户行）
  src.patchFile.lines.set('mixed', {
    lineId: 'mixed',
    raw: {
      insert: [
        { id: 'mcp-mixed', name: 'dsh-mcp-client', config: { serverName: 'mixed', command: 'node' } },
        { id: 'plain-row', name: '@x/y', disabled: true },
      ],
    },
  });

  const pluginsOut = await new PluginsAdapter().export(src, { includeSecrets: false });
  const ids = pluginsOut.data.patch.map((p) => p.lineId);
  assert.ok(!ids.includes('mcp-citra'), 'MCP 行不得进 plugins 载荷: ' + ids.join(','));
  assert.ok(ids.includes('skill-badge'), '非 MCP 行必须保留: ' + ids.join(','));
  const mixed = pluginsOut.data.patch.find((p) => p.lineId === 'mixed');
  const keptInsert = (mixed?.raw as { insert: { id: string }[] }).insert.map((e) => e.id);
  assert.deepEqual(keptInsert, ['plain-row'], '块里只剔 MCP 条目，其余原样保留');
  const payload = JSON.stringify(pluginsOut.data);
  assert.ok(!payload.includes('serverName'), 'MCP 服务器定义不得出现在 plugins 载荷里');
  assert.ok(!payload.includes('alice'), '本机 cwd 不得出现在 plugins 载荷里');

  // 勾了 mcp：同样的行仍由 mcp 分区带走（剔的是重复来源，不是数据）
  const mcpOut = await new McpAdapter().export(src, { includeSecrets: false });
  assert.deepEqual(
    mcpOut.data.servers.map((s) => s.serverName).sort(), ['citra', 'mixed'],
    'mcp 分区仍完整导出这些服务器: ' + mcpOut.data.servers.map((s) => s.serverName).join(','),
  );
});

test('plugins: 导出携带 pnpm-workspace.yaml；analyze 目标无文件 → Create', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice', 'web');
  await src.fs.writeFile('profiles/web/pnpm-workspace.yaml', new TextEncoder().encode('allowBuilds:\n  ssh2: true\n'));
  const adapter = new PluginsAdapter();
  const out = await adapter.export(src, { includeSecrets: false });
  assert.equal(out.data.pnpmWorkspace, 'allowBuilds:\n  ssh2: true\n');

  // 目标机没有该文件 → Create；有相同内容 → Skip；有不同内容 → Update
  const dst = makeContext('linux', '/home/bob', 'web');
  const items = await adapter.analyzeImport(out.data, makeImportContext(dst, new Map([['plugins', out.data]])));
  const wsItem = items.find((i) => i.id === 'plugins:pnpm-workspace');
  assert.equal(wsItem?.kind, 'Create');
  assert.deepEqual(wsItem?.target, { adapter: 'plugins', ref: 'pnpm-workspace.yaml' });
  assert.equal(items[0]?.id, 'plugins:pnpm-workspace', 'pnpm-workspace 项必须先于插件安装项');

  // applyItem 写入目标 fs
  const r = await adapter.applyItem(wsItem!, makeImportContext(dst, new Map([['plugins', out.data]])));
  assert.equal(r.ok, true);
  assert.equal(r.needsRestart, true);
  const written = new TextDecoder().decode(dst.fs.files.get('/home/bob/profiles/web/pnpm-workspace.yaml')!);
  assert.equal(written, 'allowBuilds:\n  ssh2: true\n');

  // 内容一致 → Skip；不同 → Update
  const same = await adapter.analyzeImport(out.data, makeImportContext(dst, new Map([['plugins', out.data]])));
  assert.equal(same.some((i) => i.id === 'plugins:pnpm-workspace'), false, '内容一致 → 不生成项');
  const other = makeContext('linux', '/home/bob', 'web');
  await other.fs.writeFile('profiles/web/pnpm-workspace.yaml', new TextEncoder().encode('nodeLinker: isolated\n'));
  const diff = await adapter.analyzeImport(out.data, makeImportContext(other, new Map([['plugins', out.data]])));
  const diffItem = diff.find((i) => i.id === 'plugins:pnpm-workspace');
  assert.equal(diffItem?.kind, 'Update');
});

test('plugins: 已装同版本 Skip / 未装 Install / 版本不同 Conflict / patch Create', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.plugins.installed.set('pkg-a', { name: 'pkg-a', version: '1.0.0', enabled: true });
  src.plugins.installed.set('pkg-b', { name: 'pkg-b', version: '2.0.0', enabled: true });
  src.patchFile.lines.set('my-line', { lineId: 'my-line', raw: { id: 'my-line', name: 'pkg-c', config: { x: 1 } } });
  const adapter = new PluginsAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const sections = new Map([['plugins', exported.data]]);

  const dst = makeContext('linux', '/home/bob');
  dst.plugins.installed.set('pkg-a', { name: 'pkg-a', version: '1.0.0', enabled: true }); // 同版本
  dst.plugins.installed.set('pkg-b', { name: 'pkg-b', version: '1.5.0', enabled: true }); // 不同版本
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  const byId = new Map(items.map((i) => [i.id, i]));
  assert.equal(byId.get('plugin:pkg-a')?.kind, 'Skip');
  assert.equal(byId.get('plugin:pkg-b')?.kind, 'Conflict');
  assert.equal(byId.get('patch:my-line')?.kind, 'Create');
  assert.equal(byId.get('patch:my-line')?.target?.ref, 'my-line');

  // patch 行写入（Create）
  const r = await adapter.applyItem(byId.get('patch:my-line')!, makeImportContext(dst, sections));
  assert.equal(r.ok, true);
  assert.equal(r.needsRestart, true);
  assert.deepEqual(dst.patchFile.lines.get('my-line')?.raw, { id: 'my-line', name: 'pkg-c', config: { x: 1 } });
});

test('plugins: applyItem Install → needsRestart（官方机制，不打包二进制）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.plugins.installed.set('need-install', { name: 'need-install', version: '3.0.0', enabled: true });
  const adapter = new PluginsAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const sections = new Map([['plugins', exported.data]]);

  const dst = makeContext('linux', '/home/bob');
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  const installItem = items.find((i) => i.id === 'plugin:need-install');
  assert.equal(installItem?.kind, 'Install');
  assert.equal(installItem?.target, undefined, 'Install 项不做快照（不可回滚，如实报告）');
  const r = await adapter.applyItem(installItem!, makeImportContext(dst, sections));
  assert.equal(r.ok, true);
  assert.equal(r.needsRestart, true);
  assert.ok(dst.plugins.installed.has('need-install'), '经 installPlugin 门面写入');
});

test('plugins: 安装目标按 pluginInstallTarget 推导 —— github: 原样、registry 精确版本（issue #101）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.plugins.installed.set('dsh-memory-evolve', { name: 'dsh-memory-evolve', version: '1.0.0', enabled: true, spec: 'github:csyangwen/dsh-memory-evolve' });
  src.plugins.installed.set('dshmarket', { name: 'dshmarket', version: '1.0.3', enabled: true, spec: '^1.0.3' });
  const adapter = new PluginsAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const sections = new Map([['plugins', exported.data]]);

  const dst = makeContext('linux', '/home/bob');
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  await adapter.applyItem(items.find((i) => i.id === 'plugin:dsh-memory-evolve')!, makeImportContext(dst, sections));
  assert.equal(dst.plugins.lastSpec, 'github:csyangwen/dsh-memory-evolve', 'github: spec 必须原样传给安装通道');

  await adapter.applyItem(items.find((i) => i.id === 'plugin:dshmarket')!, makeImportContext(dst, sections));
  assert.equal(dst.plugins.lastSpec, 'dshmarket@1.0.3', '备份里有具体版本 → 精确安装（裸包名会被目标机既有 spec 挡住，issue #101）');
});

test('plugins: 安装失败 → 非致命 warning（§34.17，不触发整体回滚）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.plugins.installed.set('broken-pkg', { name: 'broken-pkg', version: '3.0.0', enabled: true });
  const adapter = new PluginsAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const sections = new Map([['plugins', exported.data]]);

  // 显式指定 profile：缺省会回退到 `resolveProcessProfileName()`（读 DSH_PROFILE），
  // 在桌面端会话里那是 'desktop' → 断言随运行环境漂移（实测踩过）。
  const dst = makeContext('linux', '/home/bob', 'web');
  dst.plugins.failInstall = true; // 模拟 npm ERESOLVE / 网络不可达
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  const installItem = items.find((i) => i.id === 'plugin:broken-pkg');
  assert.equal(installItem?.kind, 'Install');
  const r = await adapter.applyItem(installItem!, makeImportContext(dst, sections));
  assert.equal(r.ok, false);
  assert.equal(r.warning, true, '安装失败必须记为 warning（不计入失败、不触发回滚）');
  assert.match(r.message ?? '', /ERESOLVE/);
  assert.match(r.message ?? '', /dsh plugin --profile web add broken-pkg/, '失败报告必须给可复制的手动安装命令');
  assert.ok(!dst.plugins.installed.has('broken-pkg'), '安装失败不得假装已写入');
});

/**
 * issue #154：未生效项必须能分辨「配置已恢复、插件环境没恢复」——
 * 于是失败结果自带 `category`，报告侧再补**真分区** `sectionId`（插件项的 `adapter` 是展示串
 * `'plugin'`，真分区是 `'plugins'`；绝不由 itemId 前缀猜）。
 */
test('plugins: ineffective-category —— 安装/升级失败进未生效项且带真分区（issue #154）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.plugins.installed.set('broken-pkg', { name: 'broken-pkg', version: '3.0.0', enabled: true });
  src.plugins.installed.set('pkg-b', { name: 'pkg-b', version: '2.0.0', enabled: true });
  const exporter = new PluginsAdapter();
  const exported = await exporter.export(src, { includeSecrets: false });
  const sections = new Map([['plugins', exported.data]]);

  const dst = makeContext('linux', '/home/bob', 'web');
  dst.plugins.installed.set('pkg-b', { name: 'pkg-b', version: '1.5.0', enabled: true });
  dst.plugins.failInstall = true; // 模拟 npm ERESOLVE / 网络不可达
  const dstCtx = makeImportContext(dst, sections);

  // ① 适配器层：失败结果自己带类别（analyzer 只透传，不替它猜）
  const items = await exporter.analyzeImport(exported.data, dstCtx);
  const installItem = items.find((i) => i.id === 'plugin:broken-pkg');
  assert.equal(installItem?.kind, 'Install');
  const installResult = await exporter.applyItem(installItem!, dstCtx);
  assert.equal(installResult.warning, true, '前提：安装失败是非致命 warning');
  assert.equal(installResult.category, 'plugin-install', '安装失败 → plugin-install');

  const conflict = items.find((i) => i.id === 'plugin:pkg-b');
  assert.equal(conflict?.kind, 'Conflict');
  const updateItem: PlanItem = { ...conflict!, kind: 'Update', conflict: { itemId: conflict!.id, resolution: 'useImported' } };
  const updateResult = await exporter.applyItem(updateItem, dstCtx);
  assert.equal(updateResult.warning, true, '前提：升级失败同样是非致命 warning');
  assert.equal(updateResult.category, 'plugin-update', '升级失败 → plugin-update');

  // ② Importer 层：真正落成 ImportIneffectiveItem 时，类别透传、分区取自**执行中的适配器**
  const snapshot: SyncSnapshot = {
    id: 'issue-154-snapshot',
    createdAt: '2026-11-25T00:00:00.000Z',
    manifest: {
      schemaVersion: 1,
      dshVersion: '1.2.3',
      platform: 'win32',
      sectionIds: ['plugins'],
      containsSecrets: false,
    },
    sections: { plugins: exported.data },
  };
  const zipPath = await buildSnapshotZip({
    snapshot,
    portableIds: new Set(['plugins']),
    exporterVersion: 'test',
    stillEncryptedMessage: 'snapshot still encrypted',
  });
  try {
    const importer = new Importer({ ctx: dst, adapters: [new PluginsAdapter()], snapshotStore: new MemSnapshotStore() });
    await importer.analyzeImport(zipPath);
    const plan = await importer.createImportPlan(zipPath, {
      strategy: 'merge',
      // 分区级裁决把版本冲突翻成 Update —— 与合并落地路径（planMergeApply 第二趟）同形
      resolutions: { 'plugin:pkg-b': 'useImported' },
      pathMappings: [],
    });
    const result = await importer.executeImportPlan(zipPath, plan, {
      confirm: true,
      rollbackOnError: true,
      secretInputs: undefined,
      decryptedCredentials: undefined,
      snapshotBinding: undefined,
    });
    assert.equal(result.ok, true, '插件失败不得让整轮导入失败: ' + result.warnings.join(' | '));
    const ineffective = result.ineffective ?? [];
    assert.equal(ineffective.length, 2, '两项失败必须各进一条未生效项: ' + JSON.stringify(ineffective));
    const installFailure = ineffective.find((i) => i.itemId === 'plugin:broken-pkg');
    assert.equal(installFailure?.category, 'plugin-install');
    assert.equal(installFailure?.sectionId, 'plugins', '真分区是 plugins，不是展示串 plugin');
    assert.equal(installFailure?.adapter, 'plugin', 'adapter 仍是展示用前缀（两者语义不同，不得混用）');
    const updateFailure = ineffective.find((i) => i.itemId === 'plugin:pkg-b');
    assert.equal(updateFailure?.category, 'plugin-update');
    assert.equal(updateFailure?.sectionId, 'plugins');
  } finally {
    await fs.rm(path.dirname(zipPath), { recursive: true, force: true });
  }
});

test('plugins: 版本冲突 useImported → Update 走安装通道，失败同样为 warning', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.plugins.installed.set('pkg-b', { name: 'pkg-b', version: '2.0.0', enabled: true });
  const adapter = new PluginsAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const sections = new Map([['plugins', exported.data]]);

  const dst = makeContext('linux', '/home/bob');
  dst.plugins.installed.set('pkg-b', { name: 'pkg-b', version: '1.5.0', enabled: true });
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  const conflict = items.find((i) => i.id === 'plugin:pkg-b');
  assert.equal(conflict?.kind, 'Conflict');
  // 模拟 analyzer 在 createImportPlan 中对 useImported 的解析结果
  const updateItem: PlanItem = { ...conflict!, kind: 'Update', conflict: { itemId: conflict!.id, resolution: 'useImported' } };

  const rOk = await adapter.applyItem(updateItem, makeImportContext(dst, sections));
  assert.equal(rOk.ok, true, 'Update 应走安装通道，而不是报缺少 target.ref');
  assert.equal(rOk.needsRestart, true);

  dst.plugins.failInstall = true;
  const rFail = await adapter.applyItem(updateItem, makeImportContext(dst, sections));
  assert.equal(rFail.ok, false);
  assert.equal(rFail.warning, true, '更新失败同样为非致命 warning');
});
test('plugins: 安装后回读版本与备份不一致 → warning + 可复制的精确安装命令（issue #101）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.plugins.installed.set('pkg-b', { name: 'pkg-b', version: '2.0.0', enabled: true });
  const adapter = new PluginsAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const sections = new Map([['plugins', exported.data]]);

  const dst = makeContext('linux', '/home/bob', 'web');
  dst.plugins.installed.set('pkg-b', { name: 'pkg-b', version: '1.5.0', enabled: true });
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  const conflict = items.find((i) => i.id === 'plugin:pkg-b');
  assert.equal(conflict?.kind, 'Conflict');
  const updateItem: PlanItem = { ...conflict!, kind: 'Update', conflict: { itemId: conflict!.id, resolution: 'useImported' } };

  // 子进程退出 0，但 pnpm 尊重了目标机既有 spec、什么都没换（真机空转形态）
  dst.plugins.install = async (): Promise<{ needsRestart: boolean; installedVersion?: string | null }> => ({
    needsRestart: true,
    installedVersion: '1.5.0',
  });
  const stale = await adapter.applyItem(updateItem, makeImportContext(dst, sections));
  assert.equal(stale.ok, false, '版本没落地就不能报 done');
  assert.equal(stale.warning, true, '非致命：其余配置已导入');
  assert.match(stale.message ?? '', /1\.5\.0/, '必须写出实际装成的版本');
  assert.match(stale.message ?? '', /2\.0\.0/, '必须写出备份记录的版本');
  assert.match(stale.message ?? '', /dsh plugin --profile web add pkg-b@2\.0\.0/, '给可复制的手动精确安装命令');

  // 同一个计划项在版本真的落地时应判成功并写明版本
  dst.plugins.install = async (): Promise<{ needsRestart: boolean; installedVersion?: string | null }> => ({
    needsRestart: true,
    installedVersion: '2.0.0',
  });
  const done = await adapter.applyItem(updateItem, makeImportContext(dst, sections));
  assert.equal(done.ok, true);
  assert.match(done.message ?? '', /2\.0\.0/, '成功文案必须带实际版本，便于用户核对');
});

/* ---------------- preview：只读预览不得触发任何本地源打包（总览慢的根因） ---------------- */

test('plugins: preview 不调用打包钩子，但条目/白名单/告警与 export 同口径', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice', 'web');
  src.plugins.installed.set('plain-pkg', { name: 'plain-pkg', version: '1.2.3', enabled: true });
  src.plugins.installed.set('local-pkg', { name: 'local-pkg', version: '0.1.0', enabled: true, spec: 'link:../local-pkg' });
  src.plugins.installed.set('dsh-config-manager', { name: 'dsh-config-manager', version: '9.9.9', enabled: true });
  src.patchFile.lines.set('line-a', { lineId: 'line-a', raw: { id: 'plain-pkg', disabled: true } });
  await src.fs.writeFile('profiles/web/pnpm-workspace.yaml', new TextEncoder().encode([
    'allowBuilds:',
    '  ssh2: true',
    'patchedDependencies:',
    '  foo: patches/foo.patch',
    '',
  ].join('\n')));
  await src.fs.writeFile('profiles/web/patches/foo.patch', new TextEncoder().encode('diff --git a/x b/x\n'));

  let hookCalls = 0;
  const packedSpec = 'file:local-plugins/local-pkg-0.1.0.tgz';
  const adapter = new PluginsAdapter('dsh-config-manager', async () => {
    hookCalls += 1;
    return {
      packed: [{
        packageName: 'local-pkg',
        version: '0.1.0',
        relativePath: 'local-plugins/local-pkg-0.1.0.tgz',
        rewrittenSpec: packedSpec,
        data: new Uint8Array(2048),
      }],
      rewritten: { 'local-pkg': packedSpec },
      warnings: [],
      oversize: [],
    };
  });

  const previewed = await adapter.preview(src, { includeSecrets: false });
  assert.equal(hookCalls, 0, 'preview 必须跳过 localPack（真机 12 个本地源插件 = 12 s）');

  const exported = await adapter.export(src, { includeSecrets: false });
  assert.equal(hookCalls, 1, 'export 仍然打包（导入端靠 tarball 迁移本地源插件）');

  // 同口径：patch 行、pnpm-workspace、patch 文件逐字相同
  assert.deepEqual(previewed.section.data.patch, exported.data.patch);
  // 清单只差「本地源 spec 的可移植化改写」——预览没有 tarball，不能假装已改写；
  // 其余字段（包名/版本/启用态/bundle 归属）必须逐字相同
  assert.deepEqual(
    previewed.section.data.plugins.map((p) => ({ ...p, spec: p.spec === 'link:../local-pkg' ? packedSpec : p.spec })),
    exported.data.plugins,
    '预览清单与导出清单只允许在本地源 spec 上不同',
  );
  assert.equal(previewed.section.data.pnpmWorkspace, exported.data.pnpmWorkspace);
  assert.deepEqual(previewed.section.data.patchFiles, exported.data.patchFiles);
  assert.equal(previewed.section.data.localTarballs, undefined, '预览不携带 tarball 字节');
  assert.equal(previewed.section.counts.plugins, 2);
  assert.equal(previewed.section.counts.patchLines, 1);
  assert.equal(previewed.section.counts.patchFiles, 1);
  assert.equal(previewed.section.warnings.length, 0);
  assert.equal(previewed.section.sectionId, 'plugins');

  // 预览对本地源（link:）插件不做任何打包，但单元语义必须与导出产物一致：
  // 导出产物里该插件带 tarball ⇒ fileCount: 1；预览没有字节 ⇒ 体积 0，同样 fileCount: 1
  const previewLocal = previewed.items.find((u) => u.id === 'plugin:local-pkg');
  assert.equal(previewLocal?.sizeBytes, 0, 'MemFs 未实现 dirSizeBytes ⇒ 目录体积未知按 0（宿主不支持时的旧行为）');
  assert.equal(previewLocal?.fileCount, 1, 'link: 插件导出时必然携带一个 tarball ⇒ 预览也要标成文件单元');
  const exportedLocal = adapter.listUnits(exported).find((u) => u.id === 'plugin:local-pkg');
  assert.equal(exportedLocal?.fileCount, 1);

  // items 与 listUnits(预览产物) 恒等：用户按预览勾选 = 导出真的带什么
  assert.deepEqual(previewed.items, adapter.listUnits(previewed.section));

  // 体积口径 = 该分区载荷的 UTF-8 字节数（与 /export-preview 对 JSON 分区现算的口径一致）
  assert.equal(previewed.sizeBytes, new TextEncoder().encode(JSON.stringify(previewed.section.data)).length);
});

test('plugins: preview 零 spawn 量本地源体积（file: 走 stat、link: 走目录度量）', async () => {
  // 体积度量链走 resolveLocalPluginPath → 宿主 path.resolve：win32 形状的 home 在 POSIX 宿主上会被
  // 解析到 cwd 之下（mock 的 home 相对 key 失配 ⇒ statSize 读不到 ⇒ 体积 0）。按宿主平台选 home 形状，
  // 断言在 windows / linux / macOS 三端一致。
  const onWindows = process.platform === 'win32';
  const src = makeContext(onWindows ? 'win32' : 'linux', onWindows ? 'C:\\Users\\alice' : '/home/alice', 'web');
  // file: 相对路径以 profile 目录为基准（resolveLocalPluginPath 的契约）
  await src.fs.writeFile('profiles/web/pkgs/local.tgz', new Uint8Array(4096));
  src.plugins.installed.set('file-pkg', {
    name: 'file-pkg', version: '1.0.0', enabled: true, spec: 'file:pkgs/local.tgz',
  });
  src.plugins.installed.set('link-pkg', {
    name: 'link-pkg', version: '1.0.0', enabled: true, spec: 'link:../outside/link-pkg',
  });
  src.plugins.installed.set('registry-pkg', {
    name: 'registry-pkg', version: '1.0.0', enabled: true, spec: '^1.2.3',
  });
  // 宿主门面提供目录度量：link: 是 npm pack 的输入目录，量级比 pack 产物大（gzip），但零 spawn
  const measured: string[] = [];
  src.fs.dirSizeBytes = async (absPath: string) => {
    measured.push(absPath);
    return absPath.endsWith('link-pkg') ? 24_576 : null;
  };

  const adapter = new PluginsAdapter('dsh-config-manager', undefined);
  const previewed = await adapter.preview(src, { includeSecrets: false });
  const byId = new Map(previewed.items.map((u) => [u.id, u]));
  assert.equal(byId.get('plugin:file-pkg')?.sizeBytes, 4096, 'file: 源按 stat 得到的字节数');
  assert.equal(byId.get('plugin:file-pkg')?.fileCount, 1, '有本地源体积 = 随包携带一个文件');
  assert.equal(byId.get('plugin:link-pkg')?.sizeBytes, 24_576, 'link: 源按宿主门面的目录度量（绝对路径）');
  assert.equal(byId.get('plugin:link-pkg')?.fileCount, 1, 'link: 仍需打包迁移 ⇒ 与导出产物一样是「携带一个文件」的单元');
  assert.equal(measured.length, 1, '只量本地源目录，不碰 registry 包');
  assert.ok(measured[0]?.endsWith('link-pkg'), '绝对路径由 spec 推导（resolveLocalPluginPath）');
  assert.equal(byId.get('plugin:registry-pkg')?.sizeBytes, 0);
  assert.equal(byId.get('plugin:registry-pkg')?.fileCount, undefined, 'registry 包不带文件');
});

test('plugins: preview 的目录度量不可用/抛错时体积按 0，绝不因此失败', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice', 'web');
  src.plugins.installed.set('link-pkg', {
    name: 'link-pkg', version: '1.0.0', enabled: true, spec: 'link:../outside/link-pkg',
  });

  // 宿主门面存在但越界抛错（真机：link: 目录在 $DSH_HOME 之外时 home 相对方法会抛 fsPathEscape）
  src.fs.dirSizeBytes = async () => {
    throw new Error('host.fsPathEscape');
  };
  const adapter = new PluginsAdapter('dsh-config-manager', undefined);
  const failed = await adapter.preview(src, { includeSecrets: false });
  assert.equal(
    failed.items.find((u) => u.id === 'plugin:link-pkg')?.sizeBytes,
    0,
    '度量抛错 ⇒ 体积按 0，但仍算「随包携带一个文件」',
  );
  assert.equal(failed.items.find((u) => u.id === 'plugin:link-pkg')?.fileCount, 1);
  assert.equal(failed.section.warnings.length, 0, '体积只是展示数字，不得变成分区告警');
});

test('plugins: preview 的条目级白名单与 export 一致（含原子组全或无）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice', 'web');
  src.plugins.installed.set('pkg-a', { name: 'pkg-a', version: '1.0.0', enabled: true });
  src.plugins.installed.set('pkg-b', { name: 'pkg-b', version: '1.0.0', enabled: true });
  src.patchFile.lines.set('line-a', { lineId: 'line-a', raw: { id: 'pkg-a', disabled: true } });
  await src.fs.writeFile('profiles/web/pnpm-workspace.yaml', new TextEncoder().encode([
    'allowBuilds:',
    '  ssh2: true',
    'patchedDependencies:',
    '  foo: patches/foo.patch',
    '',
  ].join('\n')));
  await src.fs.writeFile('profiles/web/patches/foo.patch', new TextEncoder().encode('diff --git a/x b/x\n'));

  const adapter = new PluginsAdapter('dsh-config-manager', undefined);
  const only = ['plugin:pkg-a', 'plugins:pnpm-workspace', 'plugins:patch:patches/foo.patch'];
  // 注：白名单只影响「保留哪些单元」，不影响预览是否打包 —— preview 永远不打包
  const previewed = await adapter.preview(src, { includeSecrets: false, includeItems: { plugins: only } });
  const exported = await adapter.export(src, { includeSecrets: false, includeItems: { plugins: only } });
  assert.deepEqual(previewed.section.data, exported.data);
  assert.deepEqual(previewed.items, adapter.listUnits(previewed.section));

  // 取消 pnpm-workspace 时 patch 文件一并剔除（全或无），预览同样不产出半套
  const dropped = await adapter.preview(src, {
    includeSecrets: false,
    includeItems: { plugins: ['plugin:pkg-a', 'plugins:patch:patches/foo.patch'] },
  });
  assert.equal(dropped.section.data.pnpmWorkspace, null);
  assert.equal(dropped.section.data.patchFiles, undefined);
});

/* ---------------- issue #219：导出预览计入本地插件 tarball 的 base64 JSON 载荷 ---------------- */

test('issue #219：preview 的 sizeBytes 计入本地源 tarball 载荷（与真实导出 JSON 同量级，仍零打包）', async () => {
  const onWindows = process.platform === 'win32';
  const src = makeContext(onWindows ? 'win32' : 'linux', onWindows ? 'C:\\Users\\alice' : '/home/alice', 'web');
  await src.fs.writeFile('profiles/web/pkgs/local.tgz', new Uint8Array(4096));
  src.plugins.installed.set('file-pkg', {
    name: 'file-pkg', version: '1.0.0', enabled: true, spec: 'file:pkgs/local.tgz',
  });
  src.plugins.installed.set('link-pkg', {
    name: 'link-pkg', version: '1.0.0', enabled: true, spec: 'link:../outside/link-pkg',
  });
  src.plugins.installed.set('registry-pkg', {
    name: 'registry-pkg', version: '1.0.0', enabled: true, spec: '^1.2.3',
  });
  src.fs.dirSizeBytes = async (absPath: string) => (absPath.endsWith('link-pkg') ? 24_576 : null);
  let hookCalls = 0;
  const adapter = new PluginsAdapter('dsh-config-manager', async () => {
    hookCalls += 1;
    return {
      packed: [
        {
          packageName: 'file-pkg', version: '1.0.0',
          relativePath: 'local-plugins/file-pkg-1.0.0.tgz',
          rewrittenSpec: 'file:local-plugins/file-pkg-1.0.0.tgz',
          data: new Uint8Array(4096),
        },
        {
          packageName: 'link-pkg', version: '1.0.0',
          relativePath: 'local-plugins/link-pkg-1.0.0.tgz',
          rewrittenSpec: 'file:local-plugins/link-pkg-1.0.0.tgz',
          data: new Uint8Array(24_576),
        },
      ],
      rewritten: {
        'file-pkg': 'file:local-plugins/file-pkg-1.0.0.tgz',
        'link-pkg': 'file:local-plugins/link-pkg-1.0.0.tgz',
      },
      warnings: [],
      oversize: [],
    };
  });

  const previewed = await adapter.preview(src, { includeSecrets: false });
  assert.equal(hookCalls, 0, 'preview 仍零打包（不调用 localPack）');
  const base = new TextEncoder().encode(JSON.stringify(previewed.section.data)).length;
  const base64Sum = Math.ceil(4096 / 3) * 4 + Math.ceil(24_576 / 3) * 4;
  const extra = previewed.sizeBytes - base;
  assert.ok(extra >= base64Sum, `sizeBytes 必须计入 base64 展开后的 tarball 体积（extra=${extra}, base64=${base64Sum}）`);
  assert.ok(extra < base64Sum + 1024, '只加元数据余量，不把 registry 插件或其它字段算进来');
  // 单元体积保持原测量口径（不是 base64 后的大小）
  assert.equal(previewed.items.find((u) => u.id === 'plugin:file-pkg')?.sizeBytes, 4096);
  assert.equal(previewed.items.find((u) => u.id === 'plugin:link-pkg')?.sizeBytes, 24_576);
  assert.equal(previewed.items.find((u) => u.id === 'plugin:registry-pkg')?.sizeBytes, 0);
  assert.deepEqual(previewed.items, adapter.listUnits(previewed.section), 'items 与 listUnits 仍恒等');
  assert.equal(previewed.section.data.localTarballs, undefined, '预览仍不携带 tarball 字节');

  const exported = await adapter.export(src, { includeSecrets: false });
  assert.equal(hookCalls, 1, '真实导出仍然调用 localPack');
  const exportedJsonBytes = new TextEncoder().encode(JSON.stringify(exported.data)).length;
  const relativeGap = Math.abs(previewed.sizeBytes - exportedJsonBytes) / exportedJsonBytes;
  assert.ok(
    relativeGap < 0.01,
    `预览估算应与真实导出 JSON 载荷同量级（preview=${previewed.sizeBytes}, export=${exportedJsonBytes}, gap=${relativeGap}）`,
  );
  assert.equal(exported.data.localTarballs?.length, 2, '导出格式不变：localTarballs 仍随 plugins JSON 携带');
});

test('issue #219：预览的 tarball 载荷估算只计 includeItems 存活的本地插件', async () => {
  const onWindows = process.platform === 'win32';
  const src = makeContext(onWindows ? 'win32' : 'linux', onWindows ? 'C:\\Users\\alice' : '/home/alice', 'web');
  await src.fs.writeFile('profiles/web/pkgs/local.tgz', new Uint8Array(4096));
  src.plugins.installed.set('file-pkg', {
    name: 'file-pkg', version: '1.0.0', enabled: true, spec: 'file:pkgs/local.tgz',
  });
  src.plugins.installed.set('link-pkg', {
    name: 'link-pkg', version: '1.0.0', enabled: true, spec: 'link:../outside/link-pkg',
  });
  const dirMeasureCalls: string[] = [];
  src.fs.dirSizeBytes = async (absPath: string) => {
    dirMeasureCalls.push(absPath);
    return 24_576;
  };
  const adapter = new PluginsAdapter('dsh-config-manager', undefined);

  const onlyFile = await adapter.preview(src, {
    includeSecrets: false,
    includeItems: { plugins: ['plugin:file-pkg'] },
  });
  assert.deepEqual(onlyFile.section.data.plugins?.map((p) => p.name), ['file-pkg']);
  assert.equal(dirMeasureCalls.length, 0, '被过滤掉的 link 插件连度量都不做');
  const baseOnly = new TextEncoder().encode(JSON.stringify(onlyFile.section.data)).length;
  const fileBase64 = Math.ceil(4096 / 3) * 4;
  const extraOnly = onlyFile.sizeBytes - baseOnly;
  assert.ok(extraOnly >= fileBase64, '存活本地插件仍计入载荷估算');
  assert.ok(extraOnly < fileBase64 + 512, '未存活的 link 插件不得计入');

  const both = await adapter.preview(src, { includeSecrets: false });
  const baseBoth = new TextEncoder().encode(JSON.stringify(both.section.data)).length;
  const extraBoth = both.sizeBytes - baseBoth;
  assert.ok(
    extraBoth >= fileBase64 + Math.ceil(24_576 / 3) * 4,
    '未过滤时两个本地插件的 base64 体积都计入',
  );
  assert.ok(extraBoth > extraOnly + Math.ceil(24_576 / 3) * 4 - 1);
});

test('issue #219：file: 指向目录的本地插件回退 dirSizeBytes，预览估算与真实导出同量级', async () => {
  const onWindows = process.platform === 'win32';
  const src = makeContext(onWindows ? 'win32' : 'linux', onWindows ? 'C:\\Users\\alice' : '/home/alice', 'web');
  await src.fs.writeFile('profiles/web/pkgs/local.tgz', new Uint8Array(4096));
  src.plugins.installed.set('file-tarball-pkg', {
    name: 'file-tarball-pkg', version: '1.0.0', enabled: true, spec: 'file:pkgs/local.tgz',
  });
  src.plugins.installed.set('file-dir-pkg', {
    name: 'file-dir-pkg', version: '1.0.0', enabled: true, spec: 'file:../outside/file-dir-pkg',
  });
  src.plugins.installed.set('link-pkg', {
    name: 'link-pkg', version: '1.0.0', enabled: true, spec: 'link:../outside/link-pkg',
  });
  const dirMeasured: string[] = [];
  src.fs.dirSizeBytes = async (absPath: string) => {
    dirMeasured.push(absPath);
    if (absPath.endsWith('file-dir-pkg')) return 12_000;
    if (absPath.endsWith('link-pkg')) return 24_576;
    return null;
  };
  let hookCalls = 0;
  const packedSizes: Record<string, number> = {
    'file-tarball-pkg': 4096,
    'file-dir-pkg': 12_000,
    'link-pkg': 24_576,
  };
  const adapter = new PluginsAdapter('dsh-config-manager', async () => {
    hookCalls += 1;
    return {
      packed: Object.keys(packedSizes).map((name) => ({
        packageName: name,
        version: '1.0.0',
        relativePath: `local-plugins/${name}-1.0.0.tgz`,
        rewrittenSpec: `file:local-plugins/${name}-1.0.0.tgz`,
        data: new Uint8Array(packedSizes[name]!),
      })),
      rewritten: Object.fromEntries(Object.keys(packedSizes).map((name) => [name, `file:local-plugins/${name}-1.0.0.tgz`])),
      warnings: [],
      oversize: [],
    };
  });

  const previewed = await adapter.preview(src, { includeSecrets: false });
  assert.equal(hookCalls, 0, '预览仍零打包（file: 目录也不调用 localPack）');
  assert.equal(
    previewed.items.find((u) => u.id === 'plugin:file-dir-pkg')?.sizeBytes,
    12_000,
    'file: 目录回退目录度量后，items 与 link: 目录同口径（目录上界）',
  );
  assert.equal(previewed.items.find((u) => u.id === 'plugin:file-tarball-pkg')?.sizeBytes, 4096);
  assert.equal(previewed.items.find((u) => u.id === 'plugin:link-pkg')?.sizeBytes, 24_576);
  assert.ok(
    !dirMeasured.some((p) => p.endsWith('file-tarball-pkg') || p.endsWith('local.tgz')),
    'file: tarball 已有 statSize，不得无谓调用 dirSizeBytes',
  );
  assert.equal(dirMeasured.filter((p) => p.endsWith('file-dir-pkg')).length, 1, 'file: 目录回退调用一次目录度量');

  const base = new TextEncoder().encode(JSON.stringify(previewed.section.data)).length;
  const base64Sum = [4096, 12_000, 24_576]
    .map((n) => Math.ceil(n / 3) * 4)
    .reduce((a, b) => a + b, 0);
  const extra = previewed.sizeBytes - base;
  assert.ok(extra >= base64Sum, `sizeBytes 应包含 file: 目录的 base64 估算（extra=${extra}, base64=${base64Sum}）`);
  assert.ok(extra < base64Sum + 2048, '只含元数据余量');

  const exported = await adapter.export(src, { includeSecrets: false });
  assert.equal(hookCalls, 1);
  const exportedJsonBytes = new TextEncoder().encode(JSON.stringify(exported.data)).length;
  const relativeGap = Math.abs(previewed.sizeBytes - exportedJsonBytes) / exportedJsonBytes;
  assert.ok(
    relativeGap < 0.01,
    `file: 目录形态预览也应与真实导出同量级（preview=${previewed.sizeBytes}, export=${exportedJsonBytes}, gap=${relativeGap}）`,
  );
});

test('issue #219：file: 目录的目录度量不可用/抛错时按 0，不失败、无告警、不打包', async () => {
  for (const mode of ['missing', 'throws'] as const) {
    const onWindows = process.platform === 'win32';
    const src = makeContext(onWindows ? 'win32' : 'linux', onWindows ? 'C:\\Users\\alice' : '/home/alice', 'web');
    src.plugins.installed.set('file-dir-pkg', {
      name: 'file-dir-pkg', version: '1.0.0', enabled: true, spec: 'file:../outside/file-dir-pkg',
    });
    if (mode === 'missing') {
      Object.defineProperty(src.fs, 'dirSizeBytes', { value: undefined, configurable: true });
    } else {
      src.fs.dirSizeBytes = async () => {
        throw new Error('host.fsPathEscape');
      };
    }
    let hookCalls = 0;
    const adapter = new PluginsAdapter('dsh-config-manager', async () => {
      hookCalls += 1;
      return { packed: [], rewritten: {}, warnings: [], oversize: [] };
    });
    const previewed = await adapter.preview(src, { includeSecrets: false });
    assert.equal(hookCalls, 0, `${mode}: preview 不调用 localPack`);
    assert.equal(previewed.section.warnings.length, 0, `${mode}: 体积度量失败不得产生告警`);
    const item = previewed.items.find((u) => u.id === 'plugin:file-dir-pkg');
    assert.equal(item?.sizeBytes, 0, `${mode}: 度量不可用按 0`);
    assert.equal(item?.fileCount, 1, `${mode}: 仍算随包携带一个 tarball`);
    const base = new TextEncoder().encode(JSON.stringify(previewed.section.data)).length;
    assert.equal(previewed.sizeBytes, base, `${mode}: 不伪造体积`);
  }
});


/* ---------------- ui-F3（t23 回归）：plugins.validate 的条目级形状校验 ---------------- */

test('ui-F3：plugins 载荷里的 plugins[] / patch[] 条目必须是对象（否则 analyzeImport 抛内部 TypeError）', async () => {
  const adapter = new PluginsAdapter('dsh-config-manager');
  assert.equal((await adapter.validate({ version: 1, plugins: [], patch: [] })).valid, true);
  assert.equal((await adapter.validate({ version: 1, plugins: [null], patch: [] } as never)).valid, false);
  assert.equal((await adapter.validate({ version: 1, plugins: [{ name: 42 }], patch: [] } as never)).valid, false);
  assert.equal((await adapter.validate({ version: 1, plugins: [], patch: [null] } as never)).valid, false);
});

test('t81 / t23 口径：patch 文件存在性探测读失败（非 ENOENT）必须上抛，不得当作「不存在」而剔除声明', async () => {
  // 与 issue #35 用例同构：两条声明，源机只带第一条的 patch 文件 ⇒ 第二条会在**目标侧**走存在性探测
  // （若声明已被 patchFiles 满足，探测根本不会被调用，测不到本口径）。
  const ws = [
    'allowBuilds:',
    '  ssh2: true',
    'patchedDependencies:',
    '  dsh-approval-gate: patches/dsh-approval-gate.patch',
    '  dsh-not-carried: patches/dsh-not-carried.patch',
    '',
  ].join('\n');
  const src = makeContext('win32', 'C:\\Users\\alice', 'web');
  await src.fs.writeFile('profiles/web/pnpm-workspace.yaml', new TextEncoder().encode(ws));
  await src.fs.writeFile('profiles/web/patches/dsh-approval-gate.patch', new TextEncoder().encode('diff --git a/x b/x\n'));
  const adapter = new PluginsAdapter();
  const out = await adapter.export(src, { includeSecrets: false });

  // ① 探测读失败（EACCES）→ 必须上抛（fail-closed）；不得静默当「不存在」。
  const dst = makeContext('linux', '/home/bob', 'web');
  const ctx = makeImportContext(dst, new Map([['plugins', out.data]]));
  ctx.target.fs.exists = async () => {
    const e = new Error('EACCES: permission denied, access') as Error & { code?: string };
    e.code = 'EACCES';
    throw e;
  };
  await assert.rejects(() => adapter.analyzeImport(out.data, ctx), /EACCES|permission/);

  // ② 对照：真不存在（ENOENT）仍按既有语义「没有」→ 不抛、声明被剔除且可见（既有行为不变）。
  const dst2 = makeContext('linux', '/home/bob', 'web');
  const ctx2 = makeImportContext(dst2, new Map([['plugins', out.data]]));
  ctx2.target.fs.exists = async () => {
    const e = new Error('ENOENT: no such file or directory') as Error & { code?: string };
    e.code = 'ENOENT';
    throw e;
  };
  const items = await ctx2 === undefined ? [] : await adapter.analyzeImport(out.data, ctx2);
  assert.ok(
    items.some((i) => i.id === 'plugins:pnpm-workspace-dropped' && i.kind === 'Warning'),
    'ENOENT 仍应视为「不存在」（保留既有剔除语义与可见告警）',
  );
});

/**
 * issue #95：`@deepseek-ai/*` 的实验层在 DSH 里只写进 dsh.profile.bundles（包由 DSH 自己的
 * 安装位置解析，profile 的 dependencies / node_modules 里都没有它）。导入端把它当 registry 包去
 * `dsh plugin add`，会把 npm `dist-tags.latest` 的副本装进 profile —— 真机故障：
 * host 0.2.1-rc.2 + 包 0.2.1-alpha.2 的隔离组契约对不上 → `session-controller` 一直 pending
 * → 新建会话报 service-unavailable。
 * 正确行为：只把名字声明进目标机的 dsh.profile.bundles，绝不走安装通道。
 */
test('issue #95：host 自带的 bundle 层只声明 bundles，不装 npm 包', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice', 'web');
  src.plugins.installed.set('@deepseek-ai/dsh-experimental-session-search', {
    name: '@deepseek-ai/dsh-experimental-session-search',
    version: '',
    enabled: true,
    isBundle: true,
    inBundles: ['@deepseek-ai/dsh-experimental-session-search'],
    bundlesOnly: true,
  });
  src.plugins.installed.set('dshmarket', { name: 'dshmarket', version: '1.0.3', enabled: true, spec: '^1.0.3' });

  const adapter = new PluginsAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const layerName = '@deepseek-ai/dsh-experimental-session-search';
  assert.equal(
    exported.data.plugins.find((p) => p.name === layerName)?.bundlesOnly,
    true,
    '导出必须带上 bundlesOnly 标记',
  );
  assert.equal(
    exported.data.plugins.find((p) => p.name === 'dshmarket')?.bundlesOnly,
    undefined,
    '普通依赖不得带该标记（旧备份字节形态不变）',
  );

  const dst = makeContext('linux', '/home/bob', 'web');
  const pkgRel = 'profiles/web/package.json';
  await dst.fs.writeFile(pkgRel, new TextEncoder().encode(`${JSON.stringify({
    name: 'dsh-profile-web',
    private: true,
    dependencies: {},
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } },
  }, null, 2)}\n`));
  const sections = new Map([['plugins', exported.data]]);

  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  const item = items.find((i) => i.id === `plugin:${layerName}`);
  assert.equal(item?.kind, 'Create', '缺声明 → Create（绝不是 Install）');
  assert.deepEqual(
    item?.target,
    { adapter: 'plugins', ref: PLUGIN_PROFILE_MANIFEST_REF },
    '写入目标必须进导入前快照（回滚能撤掉这次声明）',
  );
  assert.equal(items.find((i) => i.id === 'plugin:dshmarket')?.kind, 'Install', '普通依赖照旧走安装通道');

  const r = await adapter.applyItem(item!, makeImportContext(dst, sections));
  assert.equal(r.ok, true);
  const written = JSON.parse(new TextDecoder().decode(dst.fs.files.get('/home/bob/profiles/web/package.json')!)) as {
    dependencies: Record<string, string>;
    dsh: { profile: { bundles: string[] } };
  };
  assert.deepEqual(
    written.dsh.profile.bundles,
    ['@deepseek-ai/dsh-base', layerName],
    '只追加一层，原声明保序',
  );
  assert.deepEqual(written.dependencies, {}, '不得凭空写依赖行');
  assert.equal(dst.plugins.installed.has(layerName), false, '绝不调用 npm 安装通道');

  // 幂等：再分析一次 → Skip（不重复写、不重复报 Create）
  const again = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  assert.equal(again.find((i) => i.id === item!.id)?.kind, 'Skip');
});

test('issue #95：旧备份（没有 bundlesOnly 字段）按形状识别，绝不误伤普通依赖', async () => {
  const adapter = new PluginsAdapter();
  const layerName = '@deepseek-ai/dsh-experimental-auto-review';
  const data: PluginsSection = {
    version: 1,
    plugins: [
      { name: layerName, version: '', isBundle: true, inBundles: [layerName], enabled: true },
      { name: 'broken-dep', version: '', spec: '^2.0.0', isBundle: false, inBundles: [], enabled: true },
    ],
    patch: [],
  };
  const dst = makeContext('linux', '/home/bob', 'web');
  await dst.fs.writeFile(
    'profiles/web/package.json',
    new TextEncoder().encode(`${JSON.stringify({ name: 'dsh-profile-web', dsh: { profile: { bundles: [] } } }, null, 2)}\n`),
  );
  const sections = new Map([['plugins', data]]);
  const items = await adapter.analyzeImport(data, makeImportContext(dst, sections));
  assert.equal(
    items.find((i) => i.id === `plugin:${layerName}`)?.kind,
    'Create',
    '无 spec 且无已装版本 = host 自带层 → 只声明',
  );
  assert.equal(
    items.find((i) => i.id === 'plugin:broken-dep')?.kind,
    'Install',
    '有依赖声明 → 照旧安装（哪怕本机没装全，也绝不静默跳过）',
  );

  // 应用后：名字进了 bundles，且没有为该层调用安装通道
  const r = await adapter.applyItem(
    items.find((i) => i.id === `plugin:${layerName}`)!,
    makeImportContext(dst, sections),
  );
  assert.equal(r.ok, true);
  assert.equal(dst.plugins.installed.has(layerName), false);
  const written = JSON.parse(new TextDecoder().decode(dst.fs.files.get('/home/bob/profiles/web/package.json')!)) as {
    dsh: { profile: { bundles: string[] } };
  };
  assert.deepEqual(written.dsh.profile.bundles, [layerName]);
});

test('issue #95：目标清单缺失 / JSON 坏 / 形态不符 → 只告警，绝不重建清单', async () => {
  const adapter = new PluginsAdapter();
  const data: PluginsSection = {
    version: 1,
    plugins: [{ name: 'host-layer', version: '', isBundle: true, inBundles: ['host-layer'], enabled: true, bundlesOnly: true }],
    patch: [],
  };
  // ① 目标机没有 package.json
  const a = makeContext('linux', '/home/a', 'web');
  const sectionsA = new Map([['plugins', data]]);
  const itemsA = await adapter.analyzeImport(data, makeImportContext(a, sectionsA));
  assert.equal(itemsA[0]?.kind, 'Warning', '没有清单 → 告警（不是 Install，也不是静默跳过）');
  assert.match(itemsA[0]?.description ?? '', /package\.json/);
  const applyA = await adapter.applyItem(itemsA[0]!, makeImportContext(a, sectionsA));
  assert.equal(applyA.ok, false);
  assert.equal(applyA.warning, true, '声明不了只记非致命 warning（§34.17）');
  assert.equal(await a.fs.exists('profiles/web/package.json'), false, '绝不凭空造一份清单');

  // ② JSON 坏：原文必须逐字不动
  const b = makeContext('linux', '/home/b', 'web');
  await b.fs.writeFile('profiles/web/package.json', new TextEncoder().encode('{'));
  const sectionsB = new Map([['plugins', data]]);
  const itemsB = await adapter.analyzeImport(data, makeImportContext(b, sectionsB));
  assert.equal(itemsB[0]?.kind, 'Warning');
  assert.match(itemsB[0]?.description ?? '', /JSON|形态/);
  const applyB = await adapter.applyItem(itemsB[0]!, makeImportContext(b, sectionsB));
  assert.equal(applyB.ok, false);
  assert.equal(
    new TextDecoder().decode(b.fs.files.get('/home/b/profiles/web/package.json')!),
    '{',
    '坏清单绝不被覆写',
  );

  // ③ dsh.profile.bundles 不是字符串数组
  const c = makeContext('linux', '/home/c', 'web');
  await c.fs.writeFile(
    'profiles/web/package.json',
    new TextEncoder().encode(JSON.stringify({ dsh: { profile: { bundles: 'x' } } })),
  );
  const sectionsC = new Map([['plugins', data]]);
  const itemsC = await adapter.analyzeImport(data, makeImportContext(c, sectionsC));
  assert.equal(itemsC[0]?.kind, 'Warning');
  assert.match(itemsC[0]?.description ?? '', /形态/);
});

test('plugins: bundle-declare-category —— 宿主层声明失败单独成档，汇总句按它补一句（issue #154 / AUD-S2-4）', async () => {
  const adapter = new PluginsAdapter();
  const data: PluginsSection = {
    version: 1,
    plugins: [{ name: 'host-layer', version: '', isBundle: true, inBundles: ['host-layer'], enabled: true, bundlesOnly: true }],
    patch: [],
  };
  // ① 清单缺失 → 失败结果必须带类别（四处失败分支共用同一个常量）
  const dst = makeContext('linux', '/home/bob', 'web');
  const sections = new Map([['plugins', data]]);
  const items = await adapter.analyzeImport(data, makeImportContext(dst, sections));
  const applied = await adapter.applyItem(items[0]!, makeImportContext(dst, sections));
  assert.equal(applied.ok, false);
  assert.equal(applied.warning, true);
  assert.equal(applied.category, BUNDLE_DECLARE_CATEGORY, '声明失败必须带 bundle-declare 类别');
  // 清单读不出（JSON 坏）走另一条分支，类别一致
  const bad = makeContext('linux', '/home/carol', 'web');
  await bad.fs.writeFile('profiles/web/package.json', new TextEncoder().encode('{'));
  const itemsBad = await adapter.analyzeImport(data, makeImportContext(bad, sections));
  const appliedBad = await adapter.applyItem(itemsBad[0]!, makeImportContext(bad, sections));
  assert.equal(appliedBad.ok, false);
  assert.equal(appliedBad.category, BUNDLE_DECLARE_CATEGORY);

  // ② 汇总句：三个插件分句之外按实际条数补「另有 N 个 bundle 声明未生效」；为 0 时该分句不出现
  setEngineLocale('zh');
  const withBundle = projectApplyReport({
    items: [],
    ineffective: [
      { itemId: 'plugin:a', adapter: 'plugin', category: 'plugin-install', sectionId: 'plugins' },
      { itemId: 'plugin:host-layer', adapter: 'plugin', category: BUNDLE_DECLARE_CATEGORY, sectionId: 'plugins' },
    ],
    msg: engineMsg,
  });
  assert.equal(withBundle.ineffective.length, 2, '未生效项必须两项都在（类别只影响汇总句，不影响逐项）');
  assert.equal(withBundle.warnings.length, 1);
  assert.match(withBundle.warnings[0]!, /1 个安装失败/);
  assert.match(withBundle.warnings[0]!, /另有 1 个 bundle 声明未生效/, '第四档必须单独成句，句子里的数字才能与未生效项对上');
  const withoutBundle = projectApplyReport({
    items: [],
    ineffective: [{ itemId: 'plugin:a', adapter: 'plugin', category: 'plugin-install', sectionId: 'plugins' }],
    msg: engineMsg,
  });
  assert.equal(withoutBundle.warnings.length, 1);
  assert.doesNotMatch(withoutBundle.warnings[0]!, /bundle 声明/, '为 0 时该分句整句不出现');
});

/* ---------------- ④ 可移植性净化：机器相关 pnpm 路径不随快照搬家 ---------------- */

const MACHINE_WS = [
  'storeDir: D:/pnpm-store',
  'cacheDir: D:/pnpm-cache',
  'nodeLinker: hoisted',
  'allowBuilds:',
  '  ssh2: true',
  '',
].join('\n');
/** 剥离机器路径键之后应当逐字剩下的内容 */
const PORTABLE_WS = ['nodeLinker: hoisted', 'allowBuilds:', '  ssh2: true', ''].join('\n');

test('④ 可移植性：导出剥离机器相关 pnpm 路径键（其余逐字不变），且剥离可见', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice', 'web');
  await src.fs.writeFile('profiles/web/pnpm-workspace.yaml', new TextEncoder().encode(MACHINE_WS));
  const adapter = new PluginsAdapter();
  const out = await adapter.export(src, { includeSecrets: false });
  assert.equal(out.data.pnpmWorkspace, PORTABLE_WS, '机器路径键整行剥离，其余内容逐字不变');
  assert.ok(
    out.warnings.some((w) => w.includes('storeDir') && w.includes('cacheDir')),
    `剥离必须走既有告警通道（不静默改写）: ${out.warnings.join(' | ')}`,
  );

  // 目标机全新（没有本机设置可保留）→ Create，且回填的文本里没有导出机路径
  const dst = makeContext('linux', '/home/bob', 'web');
  const sections = new Map([['plugins', out.data]]);
  const items = await adapter.analyzeImport(out.data, makeImportContext(dst, sections));
  const wsItem = items.find((i) => i.id === 'plugins:pnpm-workspace');
  assert.equal(wsItem?.kind, 'Create');
  const applied = await adapter.applyItem(wsItem!, makeImportContext(dst, sections));
  assert.equal(applied.ok, true);
  const written = new TextDecoder().decode(dst.fs.files.get('/home/bob/profiles/web/pnpm-workspace.yaml')!);
  assert.equal(written, PORTABLE_WS);
  assert.equal(written.includes('D:/pnpm-store'), false, '回填不得写入导出机路径');
});

test('④ 可移植性：老载荷仍带导出机路径 → 写回侧再剥一次；本机自己的设置保留、导出机路径不落地', async () => {
  // 老版本备份（收集侧还没有净化）里带着来源机的路径键
  const data: PluginsSection = {
    version: 1,
    plugins: [],
    patch: [],
    pnpmWorkspace: 'storeDir: /home/alice/pnpm-store\ncacheDir: /home/alice/.cache/pnpm\nnodeLinker: hoisted\n',
  };
  const adapter = new PluginsAdapter();
  const dst = makeContext('linux', '/home/bob', 'web');
  await dst.fs.writeFile(
    'profiles/web/pnpm-workspace.yaml',
    new TextEncoder().encode('storeDir: /home/bob/pnpm-store\nnodeLinker: isolated\n'),
  );
  const sections = new Map([['plugins', data]]);
  const items = await adapter.analyzeImport(data, makeImportContext(dst, sections));
  const wsItem = items.find((i) => i.id === 'plugins:pnpm-workspace');
  assert.equal(wsItem?.kind, 'Update');
  assert.ok(wsItem?.detail?.includes('已剥离'), `剥离必须走既有可见通道（detail）: ${wsItem?.detail}`);
  assert.ok(wsItem?.detail?.includes('storeDir'), '保留本机设置也要说清');
  const applied = await adapter.applyItem(wsItem!, makeImportContext(dst, sections));
  assert.equal(applied.ok, true);
  const written = new TextDecoder().decode(dst.fs.files.get('/home/bob/profiles/web/pnpm-workspace.yaml')!);
  assert.equal(written, 'nodeLinker: hoisted\nstoreDir: /home/bob/pnpm-store\n');
  assert.equal(written.includes('/home/alice'), false, '导出机的机器路径绝不落地');
  assert.equal(written.includes('cacheDir'), false, '导出机独有的键不得带到本机');
  assert.ok(applied.message?.includes('storeDir'), `写入结果也要说出来: ${applied.message}`);
});

test('④ 可移植性：只差机器路径行（本机设置接回后与现文本同义）→ 不生成计划项、零写入', async () => {
  const dst = makeContext('linux', '/home/bob', 'web');
  await dst.fs.writeFile(
    'profiles/web/pnpm-workspace.yaml',
    new TextEncoder().encode('nodeLinker: hoisted\nstoreDir: /home/bob/pnpm-store\n'),
  );
  const data: PluginsSection = {
    version: 1,
    plugins: [],
    patch: [],
    pnpmWorkspace: 'storeDir: /home/alice/pnpm-store\nnodeLinker: hoisted\n',
  };
  const adapter = new PluginsAdapter();
  const items = await adapter.analyzeImport(data, makeImportContext(dst, new Map([['plugins', data]])));
  assert.equal(
    items.some((i) => i.id === 'plugins:pnpm-workspace'),
    false,
    '语义一致 ⇒ 不打扰用户、也不产生无意义的改写',
  );
});

test('④ 可移植性：载荷剥完只剩空内容（来源机配置全是机器路径）→ 不产出空文件项', async () => {
  const dst = makeContext('linux', '/home/bob', 'web');
  const data: PluginsSection = { version: 1, plugins: [], patch: [], pnpmWorkspace: 'storeDir: /home/alice/pnpm-store\n' };
  const adapter = new PluginsAdapter();
  const items = await adapter.analyzeImport(data, makeImportContext(dst, new Map([['plugins', data]])));
  assert.equal(items.some((i) => i.id === 'plugins:pnpm-workspace'), false, '没有可移植内容 ⇒ 不写空文件');
  assert.equal(await dst.fs.exists('profiles/web/pnpm-workspace.yaml'), false, '零写入');
});

test('④ 可移植性：CRLF 的 pnpm-workspace.yaml 剥离后仍是 CRLF（无 EOL 漂移）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice', 'web');
  await src.fs.writeFile(
    'profiles/web/pnpm-workspace.yaml',
    new TextEncoder().encode('storeDir: D:/pnpm-store\r\nnodeLinker: hoisted\r\n'),
  );
  const out = await new PluginsAdapter().export(src, { includeSecrets: false });
  assert.equal(out.data.pnpmWorkspace, 'nodeLinker: hoisted\r\n');
});

test('④ 可移植性：本机 pnpm-workspace.yaml 存在但读不出来 → 显式失败且零写入（不静默丢本机设置）', async () => {
  const dst = makeContext('linux', '/home/bob', 'web');
  const local = 'storeDir: /home/bob/pnpm-store\n';
  await dst.fs.writeFile('profiles/web/pnpm-workspace.yaml', new TextEncoder().encode(local));
  const data: PluginsSection = { version: 1, plugins: [], patch: [], pnpmWorkspace: 'nodeLinker: hoisted\n' };
  const adapter = new PluginsAdapter();
  const ctx = makeImportContext(dst, new Map([['plugins', data]]));
  ctx.target.fs.exists = async () => true;
  ctx.target.fs.readFile = async () => {
    const e = new Error('EACCES: permission denied') as Error & { code?: string };
    e.code = 'EACCES';
    throw e;
  };
  const item: PlanItem = {
    id: 'plugins:pnpm-workspace',
    kind: 'Update',
    adapter: 'plugins',
    description: 'x',
    severity: 'info',
    target: { adapter: 'plugins', ref: 'pnpm-workspace.yaml' },
  };
  const applied = await adapter.applyItem(item, ctx);
  assert.equal(applied.ok, false);
  assert.equal(applied.warning, true);
  assert.ok(applied.message?.includes('EACCES'), `失败原因要如实回报: ${applied.message}`);
  assert.equal(
    new TextDecoder().decode(dst.fs.files.get('/home/bob/profiles/web/pnpm-workspace.yaml')!),
    local,
    '读不到就不写：本机文件逐字不动',
  );
});

test('#137 plugins: patch 行键名会被 DSH 读端改判 → 计划项降级为 Error（不写、不整笔回滚）', async () => {
  const adapter = new PluginsAdapter();
  const data = {
    version: 1,
    plugins: [],
    patch: [
      { lineId: 'nums', file: 'cordis.patch.yml', raw: { id: 'nums', name: 'pkg-a', config: { '007': 1 } } },
      { lineId: 'empty', file: 'cordis.patch.yml', raw: { id: 'empty', name: 'pkg-a', config: { '': 1 } } },
      { lineId: 'ok', file: 'cordis.patch.yml', raw: { id: 'ok', name: 'pkg-a', config: { mode: 'x' } } },
    ],
  } as unknown as PluginsSection;
  const dst = makeContext('linux', '/home/bob');
  const sections = new Map([['plugins', data]]);
  const items = await adapter.analyzeImport(data, makeImportContext(dst, sections));
  const byId = new Map(items.map((i) => [i.id, i]));

  assert.equal(byId.get('patch:nums')?.kind, 'Error');
  assert.match(byId.get('patch:nums')!.description, /007/);
  assert.equal(byId.get('patch:empty')?.kind, 'Error');
  assert.match(byId.get('patch:empty')!.description, /解析失败/);
  assert.equal(byId.get('patch:ok')?.kind, 'Create', '正常键名照旧 Create');
  assert.equal(byId.get('patch:nums')?.target, undefined, '被拦的项没有写入面，不该认领 target');
});

/* ---------------- issue #136：patch 行剥空守卫（A）与载荷归属路径（C） ---------------- */

/** 造一份「脱敏后」的 plugins 载荷：行内被剥空的叶子 + 该行的剥空路径声明。 */
function redactedSection(lineId: string, raw: Record<string, unknown>, redactedPaths?: string[]): PluginsSection {
  const line: PluginsSection['patch'][number] = { file: 'cordis.patch.yml', lineId, raw };
  if (redactedPaths !== undefined) line.redactedPaths = redactedPaths;
  return { version: 1, plugins: [], patch: [line] };
}

function patchItem(lineId: string, extra: Partial<PlanItem> = {}): PlanItem {
  return {
    id: `patch:${lineId}`,
    kind: 'Conflict',
    adapter: 'plugins',
    description: 'x',
    severity: 'warning',
    target: { adapter: 'plugins', ref: lineId },
    ...extra,
  };
}

test('#136/C annotateRedactions：命中路径按行归属，未命中行不带字段、不改行原文', () => {
  const section: PluginsSection = {
    version: 1,
    plugins: [],
    patch: [
      { file: 'cordis.patch.yml', lineId: 'a', raw: { id: 'a', config: { apiKey: '' } } },
      { file: 'cordis.patch.yml', lineId: 'b', raw: { id: 'b', config: { baseURL: 'https://x' } } },
    ],
  };
  const annotated = new PluginsAdapter().annotateRedactions(section, [
    { path: 'patch[0].raw.config.apiKey', field: 'apiKey' },
    // 同一行的第二条命中：去重后仍是一条（Set）
    { path: 'patch[0].raw.config.apiKey', field: 'apiKey' },
    { path: 'patch[0].raw.config.headers', field: 'headers' },
    // 分区级/行外命中（不是行内路径）必须被忽略，不能瞎归属
    { path: 'plugins[0].spec', field: 'spec' },
  ]) as PluginsSection;

  assert.deepEqual(annotated.patch[0]?.redactedPaths, ['raw.config.apiKey', 'raw.config.headers']);
  assert.deepEqual(annotated.patch[0]?.raw, { id: 'a', config: { apiKey: '' } }, '归属只加字段，不改行原文');
  assert.equal('redactedPaths' in (annotated.patch[1] ?? {}), false, '未命中的行不得带 redactedPaths');
  // 原对象不被就地改写（纯函数）
  assert.equal('redactedPaths' in (section.patch[0] ?? {}), false);
});

test('#136/A 守卫：远端被剥空 + 本机非空 → 保留本机值、其余字段照常写入、warning 只报行 id 与路径', async () => {
  const localSecret = 'sk-LOCAL-PLAINTEXT-136';
  const dst = makeContext('linux', '/home/bob', 'web');
  dst.patchFile.lines.set('line-a', {
    lineId: 'line-a',
    raw: { id: 'line-a', config: { apiKey: localSecret, baseURL: 'https://old.example' } },
  });
  const data = redactedSection('line-a', { id: 'line-a', config: { apiKey: '', baseURL: 'https://new.example' } }, ['raw.config.apiKey']);
  const adapter = new PluginsAdapter();
  const applied = await adapter.applyItem(patchItem('line-a'), makeImportContext(dst, new Map([['plugins', data]])));

  assert.equal(applied.ok, true);
  assert.equal(applied.warning, true, '静默保留不允许：必须有可见 warning');
  assert.ok(applied.message?.includes('patch:line-a'), `告警应带 patch 行 id: ${applied.message}`);
  assert.ok(applied.message?.includes('raw.config.apiKey'), `告警应带字段路径: ${applied.message}`);
  assert.ok(!applied.message?.includes(localSecret), '告警绝不能带本机值（值本身是密钥）');

  const written = dst.patchFile.lines.get('line-a')?.raw as { config: { apiKey: string; baseURL: string } };
  assert.equal(written.config.apiKey, localSecret, '被剥空的叶子保留本机明文');
  assert.equal(written.config.baseURL, 'https://new.example', '同一行的其余（非剥空）字段照常写入');
});

test('#136/A 守卫：远端真实非空新值照常写入（不回归）', async () => {
  const remoteSecret = 'sk-REMOTE-REAL-136';
  const dst = makeContext('linux', '/home/bob', 'web');
  dst.patchFile.lines.set('line-a', {
    lineId: 'line-a',
    raw: { id: 'line-a', config: { apiKey: 'sk-LOCAL-OLD-136' } },
  });
  const data = redactedSection('line-a', { id: 'line-a', config: { apiKey: remoteSecret } }, ['raw.config.apiKey']);
  const applied = await new PluginsAdapter().applyItem(patchItem('line-a'), makeImportContext(dst, new Map([['plugins', data]])));

  assert.equal(applied.ok, true);
  assert.notEqual(applied.warning, true, '真实新值不该触发守卫告警');
  assert.equal(
    (dst.patchFile.lines.get('line-a')?.raw as { config: { apiKey: string } }).config.apiKey,
    remoteSecret,
    '远端真实非空新值必须照常写入',
  );
});

test('#136/A 守卫：分区级裁决（decidedBy: section）不算逐行确认 —— 剥空叶子保留本机、其余改动照常落地', async () => {
  const localSecret = 'sk-LOCAL-SECTION-136';
  const dst = makeContext('linux', '/home/bob', 'web');
  dst.patchFile.lines.set('imagegen', {
    lineId: 'imagegen',
    raw: {
      id: 'imagegen',
      config: { channels: [{ model: 'gpt-image-1', promptApiKey: localSecret }] },
      disabled: false,
    },
  });
  const data = redactedSection('imagegen', {
    id: 'imagegen',
    config: { channels: [{ model: 'gpt-image-2', promptApiKey: '' }] },
    disabled: true,
  }, ['raw.config.channels[0].promptApiKey']);
  // 合并落地路径：planMergeApply 第二趟把分区级裁决注入成 useImported，来源标 section
  const sectionDecided = patchItem('imagegen', {
    kind: 'Update',
    conflict: { itemId: 'patch:imagegen', resolution: 'useImported', decidedBy: 'section' },
  });

  const applied = await new PluginsAdapter().applyItem(
    sectionDecided,
    makeImportContext(dst, new Map([['plugins', data]])),
  );

  assert.equal(applied.ok, true, '分区级裁决仍要整行写下去，只是剥空叶子除外');
  assert.equal(applied.warning, true, '分区级裁决保留本机值时必须有可见 warning');
  assert.ok(applied.message?.includes('patch:imagegen'), `告警应带 patch 行 id: ${applied.message}`);
  assert.ok(
    applied.message?.includes('raw.config.channels[0].promptApiKey'),
    `告警应带字段路径: ${applied.message}`,
  );
  assert.ok(!applied.message?.includes(localSecret), '告警绝不能带本机值');

  const written = dst.patchFile.lines.get('imagegen')?.raw as {
    config: { channels: { model: string; promptApiKey: string }[] };
    disabled: boolean;
  };
  assert.equal(written.config.channels[0]?.promptApiKey, localSecret, '分区级裁决不得清空被剥空叶子');
  assert.equal(written.config.channels[0]?.model, 'gpt-image-2', '远端其余改动照常落地');
  assert.equal(written.disabled, true, '同行的非剥空字段照常写入');
});

test('#136/A 守卫：显式逐行确认（decidedBy: item）才允许真的写空，且确认事实进报告', async () => {
  const dst = makeContext('linux', '/home/bob', 'web');
  dst.patchFile.lines.set('line-a', {
    lineId: 'line-a',
    raw: { id: 'line-a', config: { apiKey: 'sk-LOCAL-PLAINTEXT-136' } },
  });
  const data = redactedSection('line-a', { id: 'line-a', config: { apiKey: '' } }, ['raw.config.apiKey']);
  const confirmed = patchItem('line-a', {
    kind: 'Update',
    conflict: { itemId: 'patch:line-a', resolution: 'useImported', decidedBy: 'item' },
  });
  const applied = await new PluginsAdapter().applyItem(confirmed, makeImportContext(dst, new Map([['plugins', data]])));

  assert.equal(applied.ok, true);
  // B-01：清空是本行显式确认后的**已写成功**结果，只报备注，不置 warning（否则会被算成「未生效」）
  assert.notEqual(applied.warning, true, '写空已按确认落地，不算「未生效」');
  assert.ok(applied.message?.includes('raw.config.apiKey'), `确认事实仍要进报告: ${applied.message}`);
  assert.equal(
    (dst.patchFile.lines.get('line-a')?.raw as { config: { apiKey: string } }).config.apiKey,
    '',
    '显式逐行确认后才允许清空',
  );
});

test('#136/A 守卫：旧载荷（无 redactedPaths）走保守分支 —— 导入空串 + 本机非空即保留并告警', async () => {
  const localSecret = 'sk-LOCAL-LEGACY-136';
  const dst = makeContext('linux', '/home/bob', 'web');
  dst.patchFile.lines.set('line-legacy', {
    lineId: 'line-legacy',
    raw: { id: 'line-legacy', config: { apiKey: localSecret }, disabled: false },
  });
  const data = redactedSection('line-legacy', { id: 'line-legacy', config: { apiKey: '' }, disabled: true });
  assert.equal('redactedPaths' in (data.patch[0] ?? {}), false, '夹具必须是不带该字段的旧载荷');

  const applied = await new PluginsAdapter().applyItem(patchItem('line-legacy'), makeImportContext(dst, new Map([['plugins', data]])));

  assert.equal(applied.ok, true);
  assert.equal(applied.warning, true, '旧载荷更要告警：它无法区分剥空与真空');
  const written = dst.patchFile.lines.get('line-legacy')?.raw as { config: { apiKey: string }; disabled: boolean };
  assert.equal(written.config.apiKey, localSecret, '旧载荷绝不假定空值等于用户主动清空');
  assert.equal(written.disabled, true, '非空叶子仍按远端写入');
});

test('#136/A 守卫：Create（本机没有该行）不拦 —— 新行原样写入，不产生告警', async () => {
  const dst = makeContext('linux', '/home/bob', 'web');
  const data = redactedSection('line-new', { id: 'line-new', config: { apiKey: '' } }, ['raw.config.apiKey']);
  const applied = await new PluginsAdapter().applyItem(
    patchItem('line-new', { kind: 'Create' }),
    makeImportContext(dst, new Map([['plugins', data]])),
  );

  assert.equal(applied.ok, true);
  assert.notEqual(applied.warning, true);
  assert.deepEqual(dst.patchFile.lines.get('line-new')?.raw, { id: 'line-new', config: { apiKey: '' } });
});

test('#136/A 守卫：来源缺省（未标注 decidedBy）按未确认处理 —— 不得清空本机明文', async () => {
  // 翻转成白名单后的关键性质：未来新增的注入路径如果忘了标来源，只会「少清空」，不会误清空。
  const localSecret = 'sk-LOCAL-UNLABELED-136';
  const dst = makeContext('linux', '/home/bob', 'web');
  dst.patchFile.lines.set('line-a', {
    lineId: 'line-a',
    raw: { id: 'line-a', config: { apiKey: localSecret } },
  });
  const data = redactedSection('line-a', { id: 'line-a', config: { apiKey: '' } }, ['raw.config.apiKey']);
  const unlabeled = patchItem('line-a', {
    kind: 'Update',
    conflict: { itemId: 'patch:line-a', resolution: 'useImported' },
  });
  const applied = await new PluginsAdapter().applyItem(unlabeled, makeImportContext(dst, new Map([['plugins', data]])));

  assert.equal(applied.ok, true);
  assert.equal(applied.warning, true, '保留本机值必须可见（否则用户以为清空成功）');
  assert.equal(
    (dst.patchFile.lines.get('line-a')?.raw as { config: { apiKey: string } }).config.apiKey,
    localSecret,
    '没标明裁决来源的 useImported 不算人的逐行确认',
  );
});

test('#136/A 守卫：本机 patch 层读不出来 → 该行拒绝写（不按「本机没有这一行」放行）', async () => {
  const dst = makeContext('linux', '/home/bob', 'web');
  const localSecret = 'sk-LOCAL-UNREADABLE-136';
  dst.patchFile.lines.set('line-a', {
    lineId: 'line-a',
    raw: { id: 'line-a', config: { apiKey: localSecret } },
  });
  const data = redactedSection('line-a', { id: 'line-a', config: { apiKey: '' } }, ['raw.config.apiKey']);
  const ctx = makeImportContext(dst, new Map([['plugins', data]]));
  // 层读失败在 readEffectivePatchLines 里被收进 failures（不抛错）—— 覆盖读取端口模拟真实失败
  ctx.target.patchFile.readPatchLines = async () => {
    throw new Error('EACCES: permission denied');
  };

  const applied = await new PluginsAdapter().applyItem(patchItem('line-a'), ctx);

  assert.equal(applied.ok, false, '读不出本机现值 = 无法证明确实安全，不能写');
  assert.equal(applied.warning, true, '非致命：一行读不出来不得拖垮其余分区');
  assert.ok(applied.message?.includes('patch:line-a'), `提示要指向具体行: ${applied.message}`);
  assert.ok(applied.message?.includes('EACCES'), `提示要带失败原因: ${applied.message}`);
  assert.equal(
    (dst.patchFile.lines.get('line-a')?.raw as { config: { apiKey: string } }).config.apiKey,
    localSecret,
    '零写入：本机明文逐字不动',
  );
});

test('#136/C validate：redactedPaths 空数组合法（＝无剥空位置，守卫走保守分支），非数组/空串元素被拦', async () => {
  const adapter = new PluginsAdapter();
  // 空数组不得拦下整包导入：它只是「本行没有剥空位置」，等价于字段缺省。
  const empty = await adapter.validate(
    { version: 1, plugins: [], patch: [{ file: 'x.yml', lineId: 'a', raw: {}, redactedPaths: [] }] } as PluginsSection,
  );
  assert.equal(empty.valid, true, `空数组应放行: ${JSON.stringify(empty.issues)}`);

  const notArray = await adapter.validate(
    { version: 1, plugins: [], patch: [{ file: 'x.yml', lineId: 'a', raw: {}, redactedPaths: 'raw.config.apiKey' }] } as unknown as PluginsSection,
  );
  assert.equal(notArray.valid, false);
  assert.ok(notArray.issues.some((i) => i.path === 'patch[0].redactedPaths' && i.severity === 'error'));

  const blank = await adapter.validate(
    { version: 1, plugins: [], patch: [{ file: 'x.yml', lineId: 'a', raw: {}, redactedPaths: [''] }] } as PluginsSection,
  );
  assert.equal(blank.valid, false);
  assert.ok(blank.issues.some((i) => i.path === 'patch[0].redactedPaths[0]' && i.severity === 'error'));

  const okSection = await adapter.validate(
    { version: 1, plugins: [], patch: [{ file: 'x.yml', lineId: 'a', raw: {}, redactedPaths: ['raw.config.apiKey'] }] } as PluginsSection,
  );
  assert.equal(okSection.valid, true, `合法形状应通过: ${JSON.stringify(okSection.issues)}`);
});

/* ------------------- issue #144：跨层判据（bundle 层已提供 ⇒ 只能覆盖，不再新增） ------------------- */

const BUNDLE_LAYER = 'bundles:demo-bundle/cordis.patch.yml';

test('issue #144：bundle 层已提供该 id ⇒ patch 计划项是 Update（覆盖），不是 Create（新增）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.patchFile.lines.set('remote-ssh', {
    lineId: 'remote-ssh',
    raw: { id: 'remote-ssh', name: '@zhangfengshun/dsh-remote-ssh', config: { host: 'example' } },
  });
  const adapter = new PluginsAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const sections = new Map([['plugins', exported.data]]);

  const dst = makeContext('linux', '/home/bob');
  dst.patchFile.chain = {
    sources: [{ file: BUNDLE_LAYER, doc: [{ insert: [{ id: 'remote-ssh', name: '@zhangfengshun/dsh-remote-ssh' }] }] }],
    failures: [],
  };
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  const item = items.find((i) => i.id === 'patch:remote-ssh');
  assert.equal(item?.kind, 'Update', '已由 bundle 层提供 → 只能写覆盖行（写成 insert 就是重复条目）');
  assert.equal(item?.target?.ref, 'remote-ssh');
  assert.ok(String(item?.detail).includes(BUNDLE_LAYER), `detail 要说清是哪一层提供的: ${item?.detail}`);

  const r = await adapter.applyItem(item!, makeImportContext(dst, sections));
  assert.equal(r.ok, true);
  assert.equal(dst.patchFile.actions.at(-1)?.action, 'update', '落盘动作必须是 update（insert = 第二条新增）');
});

test('issue #144：链上没人提供该 id ⇒ 计划项仍是 Create（新增语义不变）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.patchFile.lines.set('brand-new', { lineId: 'brand-new', raw: { id: 'brand-new', name: 'pkg-new' } });
  const adapter = new PluginsAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const sections = new Map([['plugins', exported.data]]);

  const dst = makeContext('linux', '/home/bob');
  dst.patchFile.chain = { sources: [{ file: BUNDLE_LAYER, doc: [{ insert: [{ id: 'other', name: 'pkg-other' }] }] }], failures: [] };
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  const item = items.find((i) => i.id === 'patch:brand-new');
  assert.equal(item?.kind, 'Create');

  const r = await adapter.applyItem(item!, makeImportContext(dst, sections));
  assert.equal(r.ok, true);
  assert.equal(dst.patchFile.actions.at(-1)?.action, 'insert');
});

test('#144 门面降级 + 密钥保留必须并列报（早退会让安全告警静默消失）', async () => {
  const localSecret = 'sk-LOCAL-COMBINED-144'
  const dst = makeContext('linux', '/home/bob', 'web')
  dst.patchFile.lines.set('line-a', {
    lineId: 'line-a',
    raw: { id: 'line-a', config: { apiKey: localSecret, baseURL: 'https://old.example' } },
  })
  // 门面发现该 id 已被别的层提供：本次 insert 只能降级成覆盖行
  dst.patchFile.downgrade = ['line-a']
  const data = redactedSection('line-a', { id: 'line-a', config: { apiKey: '', baseURL: 'https://new.example' } }, ['raw.config.apiKey'])
  const applied = await new PluginsAdapter().applyItem(patchItem('line-a'), makeImportContext(dst, new Map([['plugins', data]])))

  assert.equal(applied.ok, true)
  assert.equal(applied.warning, true)
  assert.ok(applied.message?.includes('覆盖行'), `必须报出降级事实: ${applied.message}`)
  assert.ok(applied.message?.includes('raw.config.apiKey'), `密钥保留告警不得被降级早退吞掉: ${applied.message}`)
  assert.ok(!applied.message?.includes(localSecret), '告警不得带本机密钥值')
})

test('#144 存量重复 insert：本层与别的层都以 insert 提供同 id ⇒ 计划项是 Warning，不是「无变化」', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice')
  src.patchFile.lines.set('remote-ssh', {
    lineId: 'remote-ssh',
    raw: { id: 'remote-ssh', name: '@zhangfengshun/dsh-remote-ssh', config: { host: 'example' } },
  })
  const adapter = new PluginsAdapter()
  const exported = await adapter.export(src, { includeSecrets: false })
  const sections = new Map([['plugins', exported.data]])

  const dst = makeContext('linux', '/home/bob')
  // 0.9.0 写坏的样子：target 层与 bundle 层都是 insert，内容**完全相同**
  dst.patchFile.lines.set('remote-ssh', {
    lineId: 'remote-ssh',
    raw: { id: 'remote-ssh', name: '@zhangfengshun/dsh-remote-ssh' },
  })
  const insertDoc = [{ insert: [{ id: 'remote-ssh', name: '@zhangfengshun/dsh-remote-ssh' }] }]
  dst.patchFile.chain = {
    // 真机的链包含本层（profile 层）自己：本层与 bundle 层**都是 insert** 才是坏状态
    sources: [
      { file: BUNDLE_LAYER, doc: insertDoc },
      { file: 'cordis.patch.yml', doc: insertDoc },
      { file: 'profiles/web/cordis.patch.yml', doc: insertDoc },
    ],
    failures: [],
  }
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections))
  const item = items.find((i) => i.id === 'patch:remote-ssh')
  assert.equal(item?.kind, 'Warning', '两条新增本身就是要修的东西，不能报「无变化」让人以为没事')
  assert.ok(String(item?.detail).includes(BUNDLE_LAYER), `detail 要指出另一条 insert 来自哪层: ${item?.detail}`)
})

test('#144 链有读不出来的层 ⇒ 计划里有 patch-chain:partial 告警（判据缺口必须可见）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice')
  src.patchFile.lines.set('remote-ssh', { lineId: 'remote-ssh', raw: { id: 'remote-ssh' } })
  const adapter = new PluginsAdapter()
  const exported = await adapter.export(src, { includeSecrets: false })
  const sections = new Map([['plugins', exported.data]])

  const dst = makeContext('linux', '/home/bob')
  dst.patchFile.chain = { sources: [], failures: [{ file: 'bundles:missing-bundle', reason: 'package not installed in this profile' }] }
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections))
  const partial = items.find((i) => i.id === 'patch-chain:partial')
  assert.equal(partial?.kind, 'Warning')
  assert.ok(String(partial?.description).includes('missing-bundle'), '要说清哪层读不出来')
})


/* ---------------- B-01 回归：三类 patch 备注按「是否真写全」分档 ---------------- */

/**
 * `ok:true + warning:true` 在分析器里的含义是「目标未按备份写入，或只写了一部分」
 * （`src/core/analyzer.ts` 的 `applyOne`）。三类备注的落盘事实并不相同：
 *  - `downgraded`：门面把 insert 改写成顶层覆盖行 → **已写成功**，只是形状变了；
 *  - `cleared`：逐项确认后清掉密钥字段 → **已写成功**（用户要的就是这个结果）；
 *  - `kept`：密钥字段保留本机明文 → **只写了一部分**，这一行没按备份写全。
 *
 * 上一轮把三类并成 `warning:true`，于是「已应用」被同步页 Badge、结果页 problems、
 * 市场复核 okCount 统统算成「未生效」。这里逐档钉死，防止下一次「多报一句」把语义并回去。
 */
test('B-01 downgraded（已改写成覆盖行）⇒ ok:true，不带 warning', async () => {
  const dst = makeContext('linux', '/home/bob', 'web')
  dst.patchFile.lines.set('line-a', {
    lineId: 'line-a',
    raw: { id: 'line-a', config: { baseURL: 'https://old.example' } },
  })
  // 门面发现该 id 已被别的层提供：本次写入只能降级成覆盖行
  dst.patchFile.downgrade = ['line-a']
  const data = redactedSection('line-a', { id: 'line-a', config: { baseURL: 'https://new.example' } })
  const applied = await new PluginsAdapter().applyItem(patchItem('line-a'), makeImportContext(dst, new Map([['plugins', data]])))

  assert.equal(applied.ok, true)
  assert.notEqual(applied.warning, true, '降级只是形状变了：写成功就不许报「未生效」')
  assert.equal(applied.needsRestart, true)
  assert.match(String(applied.message), /覆盖行/, `备注仍必须报出来: ${applied.message}`)
  assert.equal(dst.patchFile.actions.at(-1)?.lineId, 'line-a', '前提：这次确实写了本机 patch 层')
})

test('B-01 cleared（逐项确认后清掉密钥字段）⇒ ok:true，不带 warning', async () => {
  const localSecret = 'sk-LOCAL-CLEARED'
  const dst = makeContext('linux', '/home/bob', 'web')
  dst.patchFile.lines.set('line-a', {
    lineId: 'line-a',
    raw: { id: 'line-a', config: { apiKey: localSecret } },
  })
  const data = redactedSection('line-a', { id: 'line-a', config: { apiKey: '' } }, ['raw.config.apiKey'])
  const applied = await new PluginsAdapter().applyItem(
    // 逐项确认（decidedBy:'item'）才允许清空本机明文
    patchItem('line-a', { conflict: { itemId: 'patch:line-a', resolution: 'useImported', decidedBy: 'item' } }),
    makeImportContext(dst, new Map([['plugins', data]])),
  )

  assert.equal(applied.ok, true)
  assert.notEqual(applied.warning, true, '清空是用户逐项确认的结果：写成功就不许报「未生效」')
  assert.match(String(applied.message), /已按备份写入/, `备注仍必须报出来: ${applied.message}`)
  assert.match(String(applied.message), /raw\.config\.apiKey/)
  assert.ok(!String(applied.message).includes(localSecret), '备注不得带本机密钥值')
})

test('B-01 kept（密钥字段保留本机明文）⇒ ok:true 且 warning:true（只写了一部分）', async () => {
  const localSecret = 'sk-LOCAL-KEPT'
  const dst = makeContext('linux', '/home/bob', 'web')
  dst.patchFile.lines.set('line-a', {
    lineId: 'line-a',
    raw: { id: 'line-a', config: { apiKey: localSecret } },
  })
  const data = redactedSection('line-a', { id: 'line-a', config: { apiKey: '' } }, ['raw.config.apiKey'])
  // 未逐项确认 ⇒ 守卫保留本机明文：这一行没按备份写全，必须仍算「未生效」
  const applied = await new PluginsAdapter().applyItem(patchItem('line-a'), makeImportContext(dst, new Map([['plugins', data]])))

  assert.equal(applied.ok, true)
  assert.equal(applied.warning, true, '保留本机明文 = 只写了一部分，必须仍是 warning')
  assert.equal(applied.needsRestart, true)
  assert.match(String(applied.message), /保留本机原有内容/, `必须报出保留事实: ${applied.message}`)
  assert.ok(!String(applied.message).includes(localSecret), '告警不得带本机密钥值')
})

test('clearLocal：plugins 卸载已装插件（自身除外）、移除非 MCP patch 行与 pnpm-workspace，保留 MCP 行', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice', 'web');
  ctx.plugins.installed.set('alpha', { name: 'alpha', version: '1.0.0', enabled: true });
  ctx.plugins.installed.set('dsh-config-manager', { name: 'dsh-config-manager', version: '0.15.0', enabled: true });
  ctx.patchFile.lines.set('plugin-line', {
    lineId: 'plugin-line',
    raw: { id: 'plugin-line', name: '@deepseek-ai/dsh-web', config: { a: 1 } },
  });
  ctx.patchFile.lines.set('mcp-line', {
    lineId: 'mcp-line',
    raw: { id: 'mcp-line', name: '@deepseek-ai/dsh-mcp-client', config: { serverName: 'fs', command: 'npx', transport: 'stdio' } },
  });
  await ctx.fs.writeFile('profiles/web/pnpm-workspace.yaml', new TextEncoder().encode('allowBuilds:\n  x: true\n'));

  const res = await new PluginsAdapter().clearLocal!(ctx);
  assert.equal(res.needsRestart, true);
  assert.equal(ctx.plugins.installed.has('alpha'), false);
  assert.equal(ctx.plugins.installed.has('dsh-config-manager'), true, '插件自身不得被卸载');
  assert.equal(ctx.patchFile.lines.has('plugin-line'), false);
  assert.equal(ctx.patchFile.lines.has('mcp-line'), true, '纯 MCP 行归 mcp 分区，不得被本分区删掉');
  assert.equal(await ctx.fs.exists('profiles/web/pnpm-workspace.yaml'), false);

  // 卸载失败必须先停：不能「插件还在、patch 配置先被抹掉」
  const failing = makeContext('win32', 'C:\\Users\\alice', 'web');
  failing.plugins.installed.set('alpha', { name: 'alpha', version: '1.0.0', enabled: true });
  failing.plugins.failUninstall = true;
  failing.patchFile.lines.set('keep-line', {
    lineId: 'keep-line',
    raw: { id: 'keep-line', name: '@deepseek-ai/dsh-web', config: { a: 1 } },
  });
  await assert.rejects(() => new PluginsAdapter().clearLocal!(failing), /plugin uninstall failed/);
  assert.equal(failing.patchFile.lines.has('keep-line'), true);
})

test('issue #241：patch 链读不完整时，本机没有的 patch 行按覆盖行计划（绝不写第二条 insert）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.plugins.installed.set('pkg-a', { name: 'pkg-a', version: '1.0.0', enabled: true });
  src.patchFile.lines.set('my-line', { lineId: 'my-line', raw: { id: 'my-line', name: 'pkg-c', config: { x: 1 } } });
  const adapter = new PluginsAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const sections = new Map([['plugins', exported.data]]);

  // 链读不完整：有一层（桌面端 asar 里的 bundle）读不出来
  const dst = makeContext('linux', '/home/bob');
  dst.patchFile.chain = {
    sources: [],
    failures: [{ file: 'bundles:@deepseek-ai/dsh-base', reason: 'package not installed in this profile' }],
  };
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  const byId = new Map(items.map((i) => [i.id, i]));
  assert.equal(
    byId.get('patch:my-line')?.kind, 'Update',
    '链不全时不能把「未知」当「确知没有」→ 不能判 Create（会写成第二条 insert）',
  );
  assert.ok(
    items.some((i) => i.id === 'patch-chain:partial' && i.kind === 'Warning'),
    '缺口本身仍然必须可见（告警项）',
  );

  // 走 applyItem → 写成顶层覆盖行（action=update），而不是 insert
  const r = await adapter.applyItem(byId.get('patch:my-line')!, makeImportContext(dst, sections));
  assert.equal(r.ok, true);
  assert.deepEqual(
    dst.patchFile.actions.filter((a) => a.lineId === 'my-line').map((a) => a.action), ['update'],
    '必须是覆盖行 update，不能是 insert',
  );

  // 链可信（零失败层）时，真正的新 id 仍判 Create（happy path 不退化）
  const dst2 = makeContext('linux', '/home/bob2');
  dst2.patchFile.chain = { sources: [], failures: [] };
  const items2 = await adapter.analyzeImport(exported.data, makeImportContext(dst2, sections));
  assert.equal(items2.find((i) => i.id === 'patch:my-line')?.kind, 'Create');
})
