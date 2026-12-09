/**
 * A 组必测：7 处导入写点**确实经过** `writeImportFile`（P0 / INV-FS-008，验收项「8 处统一指到它」）。
 *
 * 判别手法（与 `import-write-fence.test.ts` 的 T1 同源，扩展到每个适配器）：
 * 把**目标所在的目录段**做成指向 home 外的 junction / 目录链接，然后调用适配器的写入口。
 *  - 已接线 ⇒ `writeImportFile` 的写入期围栏判 `parent-escape` 拒绝 ⇒ 适配器报失败 / 记缺省日志，
 *    且 home 外**零字节**；
 *  - 未接线（基线 `git show 46e98f51:src/adapters/xxx.ts`，写点直接 `ctx.target.fs.writeFile`）⇒
 *    门面只做字符串前缀检查（路径在 home 内），顺链接写到 home 外 ⇒ 该断言失败。
 *
 * 为什么不靠「ref 里塞 `../`」：盘面上 `ref` 的越界多半在**计划期**就被挡（`isPathSafe` /
 * `pathRuleViolations`），测到的会是「计划期阻断」而不是「写入期收口」。目录链接是唯一能
 * 让「计划期完全合法、写入时才越界」的形态，也正是要测的那一格。
 *
 * 每条用例的「基线可红性」写在各自注释里（基线来源 = 46e98f51 的该适配器文件）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { DshFileSystemFacade } from '../../src/index.ts';
import { Exporter } from '../../src/core/exporter.ts';
import { Importer } from '../../src/core/importer.ts';
import { createAdapters } from '../../src/adapters/index.ts';
import { ExtrasAdapter } from '../../src/adapters/extras/extras.ts';
import { McpAdapter } from '../../src/adapters/mcp/mcp.ts';
import { PluginFilesAdapter } from '../../src/adapters/plugin/plugin-files.ts';
import { PluginsAdapter } from '../../src/adapters/plugin/plugins.ts';
import {
  makeContext, makeImportContext, MemSnapshotStore, type MockHostContext,
} from '../../src/adapters/test-helpers.ts';
import { sha256Hex } from '../../src/utils/hashing.ts';
import type { FilesSection } from '../../src/schema/types.ts';
import type { ApplyResult, ImportContext, PlanItem } from '../../src/core/types.ts';

const DIR_LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';

interface Fixture {
  readonly home: string;
  readonly outside: string;
  readonly target: MockHostContext;
  /** 把 home 内某目录段做成指向 outside 的链接（父目录不存在时按需建） */
  link(relDir: string): void;
}

async function withRealHome(fn: (f: Fixture) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-wiring-'));
  try {
    const home = path.join(dir, 'home');
    const outside = path.join(dir, 'outside');
    await fs.mkdir(home, { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    const target = makeContext(process.platform, home, 'web');
    // 真实门面：MemFs 没有「home 外」这个概念，链接穿不过去（测不到任何东西）。
    target.fs = new DshFileSystemFacade(home) as unknown as typeof target.fs;
    const link = (relDir: string): void => {
      const abs = path.join(home, relDir);
      mkdirSync(path.dirname(abs), { recursive: true });
      symlinkSync(outside, abs, DIR_LINK_TYPE);
    };
    await fn({ home, outside, target, link });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function filesSection(files: ReadonlyArray<readonly [string, string]>): FilesSection {
  return {
    version: 1,
    files: files.map(([relativePath, text]) => {
      const data = new Uint8Array(Buffer.from(text, 'utf8'));
      return { relativePath, data, contentHash: sha256Hex(data) };
    }),
  };
}

function importCtx(target: MockHostContext, sections: ReadonlyMap<string, unknown>, onLog?: (line: string) => void): ImportContext {
  return makeImportContext(target, sections as Map<string, unknown>, onLog === undefined ? {} : { onLog });
}

/** 写入口是否「拒绝」：既有抛错形态（mcp）也有 {ok:false} 形态（其余），统一用这个判。 */
async function outcomeOf(fn: () => Promise<ApplyResult>): Promise<{ ok: boolean; error?: unknown }> {
  try {
    const r = await fn();
    return { ok: r.ok };
  } catch (error) {
    return { ok: false, error };
  }
}

/* ------------------------------------------------------------------ extras */

test('A1 extras 写点（extras.ts:934）经 writeImportFile：父目录是链接 ⇒ 拒绝、home 外零字节', async () => {
  // 基线（46e98f51:src/adapters/extras.ts）此处是 `ctx.target.fs.writeFile(resolvedRel, imported)`：
  // 字符串前缀在 home 内 ⇒ 顺链接写穿到 outside/x.md 并返回 ok:true ⇒ 本用例两条断言都失败。
  await withRealHome(async ({ outside, target, link }) => {
    const section = filesSection([['d/x.md', 'PWNED-EXTRAS']]);
    link('d');
    const ctx = importCtx(target, new Map([['extras', section]]));
    const item: PlanItem = {
      id: 'extras:d/x.md', adapter: 'extras', kind: 'Create',
      target: { adapter: 'extras', ref: 'd/x.md' },
    } as PlanItem;

    const r = await new ExtrasAdapter().applyItem(item, ctx);

    assert.equal(r.ok, false, '父目录是链接时写入必须被拒（说明该写点走了围栏）');
    assert.equal(existsSync(path.join(outside, 'x.md')), false, 'home 外不得出现被写入的文件');
  });
});

test('A1b extras 正常路径：同一条写点仍然 {ok:true} 且内容正确（排除「一律拒绝」的假绿）', async () => {
  await withRealHome(async ({ home, target }) => {
    const section = filesSection([['d/x.md', 'GOOD-EXTRAS']]);
    const ctx = importCtx(target, new Map([['extras', section]]));
    const item: PlanItem = {
      id: 'extras:d/x.md', adapter: 'extras', kind: 'Create',
      target: { adapter: 'extras', ref: 'd/x.md' },
    } as PlanItem;

    const r = await new ExtrasAdapter().applyItem(item, ctx);

    assert.equal(r.ok, true, '正常目标必须写成功');
    assert.equal(readFileSync(path.join(home, 'd/x.md'), 'utf8'), 'GOOD-EXTRAS');
  });
});

/* ----------------------------------------------------------- pluginFiles */

test('A2 pluginFiles 写点（plugin-files.ts:166）经 writeImportFile：父目录是链接 ⇒ 拒绝、零写穿', async () => {
  // 基线（46e98f51:src/adapters/plugin-files.ts）是 `ctx.target.fs.writeFile(ref, file.data)` ⇒ 写穿。
  await withRealHome(async ({ outside, target, link }) => {
    const section = filesSection([['cfg/x.json', 'PWNED-PLUGINFILE']]);
    link('cfg');
    const ctx = importCtx(target, new Map([['pluginFiles', section]]));
    const item: PlanItem = {
      id: 'pluginFile:cfg/x.json', adapter: 'pluginFiles', kind: 'Create',
      target: { adapter: 'pluginFiles', ref: 'cfg/x.json' },
    } as PlanItem;

    // 该适配器的 applyItem 不吞异常（拦下由引擎统一记 failed）⇒ 「拒绝」表现为抛错，用 outcomeOf 归一。
    const outcome = await outcomeOf(() => new PluginFilesAdapter().applyItem(item, ctx));

    assert.equal(outcome.ok, false, '父目录是链接时写入必须被拒');
    assert.equal(existsSync(path.join(outside, 'x.json')), false, 'home 外不得出现被写入的文件');
  });
});

test('A2b pluginFiles 正常路径：{ok:true} 且内容正确', async () => {
  await withRealHome(async ({ home, target }) => {
    const section = filesSection([['cfg/x.json', '{"a":1}']]);
    const ctx = importCtx(target, new Map([['pluginFiles', section]]));
    const item: PlanItem = {
      id: 'pluginFile:cfg/x.json', adapter: 'pluginFiles', kind: 'Create',
      target: { adapter: 'pluginFiles', ref: 'cfg/x.json' },
    } as PlanItem;

    const r = await new PluginFilesAdapter().applyItem(item, ctx);

    assert.equal(r.ok, true);
    assert.equal(readFileSync(path.join(home, 'cfg/x.json'), 'utf8'), '{"a":1}');
  });
});

/* ------------------------------------------------------------------- mcp */

test('A3 mcp 连接器写点（mcp.ts:536）经 writeImportFile：目标目录是链接 ⇒ 抛错拒绝、零写穿', async () => {
  // 基线（46e98f51:src/adapters/mcp.ts）是 `ctx.target.fs.writeFile(MCP_CONNECTOR_STORE_REL, …)`
  // 且**没有 try/catch** ⇒ 基线返回 ok:true 并写穿到 outside；接线后围栏抛错冒泡出 applyItem。
  await withRealHome(async ({ outside, target, link }) => {
    const entry = {
      key: 'conn-1', connectorId: 'c-1', kind: 'manual', name: 'demo',
      serverName: 'demo', transport: 'stdio', command: 'npx', enabled: true,
    };
    const section = {
      version: 1,
      servers: [],
      connectors: {
        format: 'mcp-connector-export', version: 1,
        exportedAt: '2026-01-01T00:00:00.000Z',
        connections: [entry],
        oauthConnections: [],
      },
    };
    link('storages');
    const ctx = importCtx(target, new Map([['mcp', section]]));
    const item: PlanItem = {
      id: 'mcp-connector:conn-1', adapter: 'mcp', kind: 'Create',
      target: { adapter: 'mcp', ref: 'storages/mcp_connector.json' },
    } as PlanItem;

    const outcome = await outcomeOf(() => new McpAdapter().applyItem(item, ctx));

    assert.equal(outcome.ok, false, '目标目录是链接时写入必须被拒');
    assert.equal(existsSync(path.join(outside, 'mcp_connector.json')), false, 'home 外不得出现连接库文件');
  });
});

/* --------------------------------------------------------------- plugins */

function pluginsSection(overrides: Record<string, unknown> = {}): unknown {
  return { version: 1, plugins: [], patch: [], ...overrides };
}

test('A4 plugins 本地 tarball 写点（plugins.ts:116）经 writeImportFile：写失败被如实记日志、零写穿', async () => {
  // 该写点的失败**不阻断安装**（1183-1186 吞错并 onLog），所以判据是「日志出现解包失败」而非 ok:false。
  // 基线（46e98f51:src/adapters/plugins.ts）直接用 `ctx.target.fs.writeFile` ⇒ 顺链接写穿、无该日志。
  await withRealHome(async ({ outside, target, link }) => {
    const logs: string[] = [];
    const section = pluginsSection({
      plugins: [{ name: 'demo-local', version: '1.0.0' }],
      localTarballs: [{
        packageName: 'demo-local', version: '1.0.0',
        relativePath: 'local-plugins/demo-local.tgz',
        base64: Buffer.from('TGZ-BYTES').toString('base64'),
      }],
    });
    link('dsh-config-manager/local-plugins');
    const ctx = importCtx(target, new Map([['plugins', section]]), (line) => logs.push(line));
    const item: PlanItem = {
      id: 'plugin:demo-local', adapter: 'plugins', kind: 'Create',
      target: { adapter: 'plugins', ref: 'demo-local' },
    } as PlanItem;

    await new PluginsAdapter().applyItem(item, ctx);

    assert.equal(existsSync(path.join(outside, 'demo-local.tgz')), false, 'home 外不得出现解包出的 tgz');
    assert.ok(logs.some((l) => l.includes('demo-local')), `必须记下解包失败（实际日志: ${logs.join(' | ')}）`);
  });
});

test('A5 plugins bundle 声明写点（plugins.ts:800）经 writeImportFile：profile 目录是链接 ⇒ 写失败可见、零写穿', async () => {
  // 基线：`ctx.target.fs.writeFile(rel, …)` 顺链接写到 outside/web/package.json 并返回 ok:true。
  await withRealHome(async ({ outside, target, link }) => {
    mkdirSync(path.join(outside, 'web'), { recursive: true });
    writeFileSync(path.join(outside, 'web', 'package.json'), JSON.stringify({ dsh: { profile: { bundles: [] } } }));
    link('profiles');
    const section = pluginsSection({ plugins: [{ name: 'host-bundle', bundlesOnly: true }] });
    const ctx = importCtx(target, new Map([['plugins', section]]));
    const item: PlanItem = {
      id: 'plugin:host-bundle', adapter: 'plugins', kind: 'Create',
      target: { adapter: 'plugins', ref: 'host-bundle' },
    } as PlanItem;

    const r = await new PluginsAdapter().applyItem(item, ctx);
    const written = readFileSync(path.join(outside, 'web', 'package.json'), 'utf8');

    assert.equal(r.ok, false, 'profile 目录是链接时声明写入必须失败');
    assert.ok(!written.includes('host-bundle'), 'home 外的 package.json 不得被追加声明');
  });
});

test('A6 plugins patch 文件写点（plugins.ts:1081）经 writeImportFile：profile 目录是链接 ⇒ 拒绝、零写穿', async () => {
  // 基线：`ctx.target.fs.writeFile(${PNPM_PROFILE_DIR(profile)}/${rel}, …)` 顺链接写穿，返回 ok:true。
  await withRealHome(async ({ outside, target, link }) => {
    link('profiles');
    const section = pluginsSection({
      patchFiles: [{ relativePath: 'patches/x.patch', base64: Buffer.from('diff --git a/x b/x\n').toString('base64') }],
    });
    const ctx = importCtx(target, new Map([['plugins', section]]));
    const item: PlanItem = {
      id: 'plugins:patch:patches/x.patch', adapter: 'plugins', kind: 'Create',
      // 前缀是硬契约：`plugins.ts:1070` 只认 `patchFile:` 开头的 ref，缺了它会提前返回
      // `missingTargetRef` —— 那样测到的是「ref 形状」而不是「写点收口」（基线会假绿）。
      target: { adapter: 'plugins', ref: 'patchFile:patches/x.patch' },
    } as PlanItem;

    const r = await new PluginsAdapter().applyItem(item, ctx);

    assert.equal(r.ok, false, 'profile 目录是链接时 patch 写入必须被拒');
    assert.equal(existsSync(path.join(outside, 'web/patches/x.patch')), false, 'home 外不得出现 patch 文件');
  });
});

test('A7 plugins pnpm-workspace 写点（plugins.ts:1138）经 writeImportFile：profile 目录是链接 ⇒ 拒绝、零写穿', async () => {
  // 基线：`ctx.target.fs.writeFile(wsRel, …)` 顺链接写穿，返回 ok:true。
  await withRealHome(async ({ outside, target, link }) => {
    link('profiles');
    const section = pluginsSection({ pnpmWorkspace: 'allowBuilds:\n  ssh2: true\n' });
    const ctx = importCtx(target, new Map([['plugins', section]]));
    const item: PlanItem = {
      id: 'plugins:pnpm-workspace', adapter: 'plugins', kind: 'Create',
      target: { adapter: 'plugins', ref: 'pnpm-workspace' },
    } as PlanItem;

    const r = await new PluginsAdapter().applyItem(item, ctx);

    assert.equal(r.ok, false, 'profile 目录是链接时 workspace 写入必须被拒');
    assert.equal(existsSync(path.join(outside, 'web/pnpm-workspace.yaml')), false, 'home 外不得出现 workspace 文件');
  });
});

/* ------------------------------------------- B 组：端到端（走真引擎） */

test('B executeImportPlan 端到端：plan→apply 之间目标被换成链接 ⇒ 该项 failed、其余照写、报告两数', async () => {
  // 为什么必须走引擎而不是直调 applyItem（T4 已覆盖直调）：只有引擎才会**逐项记账**并把
  // 「N 失败 / M 已写」渲染进 warnings。直调只能证明适配器返回了什么，证明不了用户能读出结论。
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-wiring-e2e-'));
  try {
    const srcHome = path.join(dir, 'src');
    const home = path.join(dir, 'home');
    const outside = path.join(dir, 'outside');
    await fs.mkdir(srcHome, { recursive: true });
    await fs.mkdir(home, { recursive: true });
    await fs.mkdir(outside, { recursive: true });

    // —— 源：一条会越界的文件 + 一条完全正常的文件（同批里必须有「照写」的那一项）——
    const src = makeContext(process.platform, srcHome, 'web');
    await src.fs.writeFile('skills/a.md', new TextEncoder().encode('PWNED-TOCTOU'));
    await src.fs.writeFile('.agent-presets/work/agent.cordis.yml', new TextEncoder().encode('services:\n  - name: work\n'));

    const adapters = createAdapters({ namespaces: ['general'] });
    const zipPath = path.join(dir, 'e2e.zip');
    await new Exporter({ ctx: src, adapters, exporterVersion: '0.1.0' })
      .export({ includeSecrets: false, outPath: zipPath });

    // —— 目标：真实门面 + 真实 home（链接必须真的能穿）——
    const dst = makeContext(process.platform, home, 'web');
    dst.fs = new DshFileSystemFacade(home) as unknown as typeof dst.fs;
    const importer = new Importer({ ctx: dst, adapters, snapshotStore: new MemSnapshotStore() });

    const plan = await importer.createImportPlan(zipPath, { strategy: 'merge', resolutions: {}, pathMappings: [] });
    // ① 计划期：skills 目录此刻还是正常目录 ⇒ 合法 Create（「窗口确实存在」的证据）
    const skillItem = plan.items.find((i) => i.id === 'skills:a.md');
    assert.ok(skillItem !== undefined, '计划里必须有 skills:a.md');
    assert.equal(skillItem.kind, 'Create', '计划期必须是合法 Create（否则测的是计划期阻断）');

    // ② 计划生成之后、写入之前，把目标目录换成指向 home 外的链接
    const skillsDir = path.join(home, 'skills');
    mkdirSync(skillsDir, { recursive: true });
    rmSync(skillsDir, { recursive: true, force: true });
    symlinkSync(outside, skillsDir, DIR_LINK_TYPE);

    // ③ 真引擎执行。rollbackOnError=false：本用例要看「其余照写」，整笔回滚会把那一半也抹掉。
    const r = await importer.executeImportPlan(zipPath, plan, { confirm: true, rollbackOnError: false });

    const executed = r.executed.find((e) => e.itemId === 'skills:a.md');
    assert.equal(executed?.status, 'failed', '写入期围栏拒绝 ⇒ 该项在 executed 里记 failed');
    assert.equal(existsSync(path.join(outside, 'a.md')), false, 'TOCTOU 窗口内不得写穿');

    const okItems = r.executed.filter((e) => e.status === 'ok');
    assert.ok(okItems.length >= 1, '同批其余项必须照写（不得被这一条连带回滚）');
    assert.ok(
      okItems.some((e) => e.itemId.startsWith('agentPresets:')),
      `正常项应当包含 agentPresets（实际 ok: ${okItems.map((e) => e.itemId).join(', ')}）`,
    );

    const failedCount = r.executed.filter((e) => e.status === 'failed').length;
    const written = okItems.length;
    assert.ok(
      r.warnings.some((w) => w.includes(`${failedCount} 项失败`) && w.includes(`${written} 项已写入`)),
      `报告必须能读出「N 失败 / M 已写」两数（实际 warnings: ${r.warnings.join(' | ')}）`,
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
