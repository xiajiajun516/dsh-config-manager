/**
 * sharedAgents 分区 adapter 单测（~/.agents/skills + ~/.agents/AGENTS.md）。
 *
 * 覆盖：
 *  - 只收集 ~/.agents/skills/** 与 ~/.agents/AGENTS.md（走 homeFs），排除 .skill-lock.json / .DS_Store / 凭据文件；
 *  - 单元粒度：skills/<name> 按技能目录成组（含 scripts/references 等附属文件），AGENTS.md 单独成单元；
 *  - 导入写回 ~/.agents（homeFs），幂等 Skip / 差异 Conflict / 越界路径 Error 拒绝；
 *  - 缺 homeFs（旧宿主）时显式告警/报错，绝不回落 $DSH_HOME；
 *  - 与同步目录/自动同步准入对接：syncOptIn='auto'、defaultIncluded=false、isAutoSyncEligible=true。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { SharedAgentsAdapter, isAllowedSharedAgentsRel } from './index.ts';
import { MemFs, makeContext, makeImportContext, sha256Hex } from '../test-helpers.ts';
import { createAdapters } from '../index.ts';
import { buildSyncSectionCatalog } from '../../schema/section-catalog.ts';
import { AUTO_SYNC_OPT_IN_SECTION_IDS, OPT_IN_SYNC_SECTION_IDS } from '../../schema/section-registry.ts';
import { resolveFileTarget, resolveFileTargetRel, resolveFileTargetWithFs } from '../../core/backup.ts';
import type { FileEntry, FilesSection } from '../../schema/types.ts';

const DSH_HOME = '/home/me/.dsh';
const OS_HOME = '/home/me';

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function fileEntry(relativePath: string, text: string): FileEntry {
  const data = bytes(text);
  return { relativePath, data, contentHash: sha256Hex(data) };
}

function makeDualRootContext() {
  const ctx = makeContext('darwin', DSH_HOME);
  ctx.osHomeDir = OS_HOME;
  ctx.homeFs = new MemFs(OS_HOME);
  return ctx;
}

test('isAllowedSharedAgentsRel：放行 ~/.agents 下所有普通文件，拒 OS 垃圾、目录穿越与敏感文件', () => {
  assert.equal(isAllowedSharedAgentsRel('AGENTS.md'), true);
  assert.equal(isAllowedSharedAgentsRel('.skill-lock.json'), true);
  assert.equal(isAllowedSharedAgentsRel('notes/foo.md'), true);
  assert.equal(isAllowedSharedAgentsRel('skills/demo/SKILL.md'), true);
  assert.equal(isAllowedSharedAgentsRel('skills/demo/scripts/run.sh'), true);
  assert.equal(isAllowedSharedAgentsRel('skills/flat.md'), true);

  assert.equal(isAllowedSharedAgentsRel('.DS_Store'), false);
  assert.equal(isAllowedSharedAgentsRel('skills/.DS_Store'), false);
  assert.equal(isAllowedSharedAgentsRel('skills/demo/.DS_Store'), false);
  assert.equal(isAllowedSharedAgentsRel('skills/demo/Thumbs.db'), false);
  assert.equal(isAllowedSharedAgentsRel('skills/demo/.env'), false);
  assert.equal(isAllowedSharedAgentsRel('skills/demo/id_rsa'), false);
  assert.equal(isAllowedSharedAgentsRel('../.ssh/id_ed25519'), false);
  assert.equal(isAllowedSharedAgentsRel('skills/'), false);
});

test('导出与预览：收集 ~/.agents/** 下全部普通文件，自动排除凭据、私钥、node_modules 与 OS 垃圾文件，绝不碰 $DSH_HOME', async () => {
  const ctx = makeDualRootContext();
  await ctx.homeFs!.writeFile('.agents/AGENTS.md', bytes('# Shared Global Instructions\n'));
  await ctx.homeFs!.writeFile('.agents/skills/my-skill/SKILL.md', bytes('---\nname: my-skill\ndescription: demo\n---\n\nbody'));
  await ctx.homeFs!.writeFile('.agents/skills/my-skill/scripts/helper.mjs', bytes('console.log(1)\n'));
  await ctx.homeFs!.writeFile('.agents/skills/my-skill/node_modules/pkg/index.js', bytes('module.exports = 1;\n'));
  await ctx.homeFs!.writeFile('.agents/skills/.DS_Store', bytes('junk'));
  await ctx.homeFs!.writeFile('.agents/skills/my-skill/Thumbs.db', bytes('junk'));
  await ctx.homeFs!.writeFile('.agents/desktop.ini', bytes('junk'));
  await ctx.homeFs!.writeFile('.agents/.skill-lock.json', bytes('{"version":1}'));
  await ctx.homeFs!.writeFile('.agents/.env', bytes('SECRET=1'));
  await ctx.homeFs!.writeFile('.agents/skills/my-skill/id_rsa', bytes('PRIVATE KEY'));
  await ctx.homeFs!.writeFile('.agents/skills/my-skill/cert.pem', bytes('CERT'));
  await ctx.homeFs!.writeFile('.agents/skills/my-skill/.credentials.yaml', bytes('token: secret'));
  await ctx.fs.writeFile('.agents/AGENTS.md', bytes('wrong root'));

  // 模拟真实 recursive-walk 跳过 node_modules 的行为
  ctx.homeFs!.listRecursiveDetailed = async (dir: string) => {
    const all = await ctx.homeFs!.listRecursive(dir);
    const paths = all.filter((p) => !p.split('/').includes('node_modules'));
    const depCount = all.length - paths.length;
    return {
      paths,
      skippedLinks: [],
      skippedDepDirs: depCount > 0 ? [{ path: '.agents/skills/my-skill/node_modules', files: depCount }] : [],
      followedLinks: 0,
      unreadableDirs: [],
    };
  };

  const adapter = new SharedAgentsAdapter();
  const preview = await adapter.preview(ctx, { includeSecrets: false });
  const exported = await adapter.export(ctx, { includeSecrets: false });

  const rels = exported.data.files.map((f) => f.relativePath).sort();
  assert.deepEqual(rels, [
    '.skill-lock.json',
    'AGENTS.md',
    'skills/my-skill/SKILL.md',
    'skills/my-skill/scripts/helper.mjs',
  ]);
  const unitIds = preview.items.map((u) => u.id).sort();
  assert.deepEqual(unitIds, [
    'sharedAgents:.skill-lock.json',
    'sharedAgents:AGENTS.md',
    'sharedAgents:skills/my-skill',
  ]);
  assert.equal(exported.data.files.find((f) => f.relativePath === 'AGENTS.md')?.data.toString(), bytes('# Shared Global Instructions\n').toString());
});

test('导入往返：写回目标机 ~/.agents（homeFs），重复导入判 Skip，差异判 Conflict，越界/敏感路径判 Error', async () => {
  const target = makeDualRootContext();
  const adapter = new SharedAgentsAdapter();
  const section: FilesSection = {
    version: 1,
    files: [
      fileEntry('AGENTS.md', '# Global\n'),
      fileEntry('.skill-lock.json', '{"version":1}'),
      fileEntry('skills/alpha/SKILL.md', '# Alpha\n'),
      fileEntry('skills/alpha/references/spec.md', '# Spec\n'),
      fileEntry('../outside.txt', 'escape'),
      fileEntry('skills/alpha/.env', 'SECRET=bad'),
    ],
  };

  const impCtx = makeImportContext(target, new Map([['sharedAgents', section]]));
  const plan = await adapter.analyzeImport(section, impCtx);

  const byId = new Map(plan.map((item) => [item.id, item]));
  assert.equal(byId.get('sharedAgents:../outside.txt')?.kind, 'Error');
  assert.equal(byId.get('sharedAgents:skills/alpha/.env')?.kind, 'Error');
  assert.equal(byId.get('sharedAgents:.skill-lock.json')?.kind, 'Create');
  assert.equal(byId.get('sharedAgents:AGENTS.md')?.kind, 'Create');
  assert.equal(byId.get('sharedAgents:skills/alpha/SKILL.md')?.kind, 'Create');
  assert.equal(byId.get('sharedAgents:skills/alpha/references/spec.md')?.kind, 'Create');

  for (const item of plan) {
    if (item.kind === 'Create') {
      const res = await adapter.applyItem(item, impCtx);
      assert.equal(res.ok, true, `applyItem failed for ${item.id}: ${res.message ?? ''}`);
    }
  }

  assert.equal(await target.homeFs!.exists('.agents/AGENTS.md'), true);
  assert.equal(await target.homeFs!.exists('.agents/.skill-lock.json'), true);
  assert.equal(await target.homeFs!.exists('.agents/skills/alpha/SKILL.md'), true);
  assert.equal(await target.homeFs!.exists('.agents/skills/alpha/references/spec.md'), true);
  assert.equal(await target.fs.exists('.agents/AGENTS.md'), false, '绝不能写进 $DSH_HOME');

  // 再次分析：全部已一致 → Skip（非法路径仍 Error）
  const second = await adapter.analyzeImport(section, impCtx);
  const secondById = new Map(second.map((item) => [item.id, item]));
  assert.equal(secondById.get('sharedAgents:AGENTS.md')?.kind, 'Skip');
  assert.equal(secondById.get('sharedAgents:.skill-lock.json')?.kind, 'Skip');
  assert.equal(secondById.get('sharedAgents:skills/alpha/SKILL.md')?.kind, 'Skip');
  assert.equal(secondById.get('sharedAgents:skills/alpha/references/spec.md')?.kind, 'Skip');

  // 改动本机文件 → Conflict
  await target.homeFs!.writeFile('.agents/AGENTS.md', bytes('# Local Modified\n'));
  const third = await adapter.analyzeImport(section, impCtx);
  assert.equal(third.find((i) => i.id === 'sharedAgents:AGENTS.md')?.kind, 'Conflict');
});

test('缺 homeFs 时显式报错/告警而非静默跳过：导出零文件+告警，导入全 Error，applyItem 明确失败且绝不读写 $DSH_HOME', async () => {
  const ctx = makeContext('darwin', DSH_HOME);
  ctx.homeFs = undefined;
  await ctx.fs.writeFile('.agents/AGENTS.md', bytes('should never be read from DSH_HOME'));
  const adapter = new SharedAgentsAdapter();

  const exported = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(exported.data.files.length, 0);
  assert.equal(exported.warnings.length, 1);

  const section: FilesSection = { version: 1, files: [fileEntry('AGENTS.md', '# X\n')] };
  const impCtx = makeImportContext(ctx, new Map([['sharedAgents', section]]));
  const plan = await adapter.analyzeImport(section, impCtx);
  assert.equal(plan.length, 1);
  assert.equal(plan[0]?.kind, 'Error');
  assert.equal(plan[0]?.severity, 'error');

  const applied = await adapter.applyItem(
    {
      id: 'sharedAgents:AGENTS.md',
      unitId: 'sharedAgents:AGENTS.md',
      kind: 'Create',
      adapter: 'sharedAgents',
      description: 'forced apply without homeFs',
      severity: 'info',
      target: { adapter: 'sharedAgents', ref: 'AGENTS.md' },
    },
    impCtx,
  );
  assert.equal(applied.ok, false, '缺 homeFs 时 applyItem 必须显式失败');
  assert.equal(
    new TextDecoder().decode(await ctx.fs.readFile('.agents/AGENTS.md')),
    'should never be read from DSH_HOME',
    '绝不能回落改写 $DSH_HOME',
  );
});

test('注册表、同步目录与快照路径解析一致：默认不勾、手动+自动同步可选、根在 osHome/.agents', () => {
  assert.equal(OPT_IN_SYNC_SECTION_IDS.includes('sharedAgents'), true);
  assert.equal(AUTO_SYNC_OPT_IN_SECTION_IDS.includes('sharedAgents'), true);

  const catalog = buildSyncSectionCatalog(createAdapters());
  const entry = catalog.find((s) => s.id === 'sharedAgents');
  assert.ok(entry !== undefined, 'sharedAgents 必须出现在同步分区目录中');
  assert.equal(entry.defaultIncluded, false);
  assert.equal(entry.autoSyncEligible, true);

  const ctx = makeDualRootContext();
  assert.equal(resolveFileTarget(ctx, 'sharedAgents', 'AGENTS.md'), path.join(OS_HOME, '.agents', 'AGENTS.md'));
  assert.equal(resolveFileTargetRel('sharedAgents', 'skills/a/SKILL.md'), '.agents/skills/a/SKILL.md');
  const resolved = resolveFileTargetWithFs(ctx, 'sharedAgents', 'skills/a/SKILL.md');
  assert.equal(resolved.fs, ctx.homeFs);
  assert.equal(resolved.rel, '.agents/skills/a/SKILL.md');
});
