/**
 * Q15（计划期阻断）回归：`analyzeImport` / `createImportPlan` 必须在**生成计划时**就跑目标路径围栏，
 * 越界项就地标 `kind='Error'` / `severity='error'`；执行侧照 SEC-05 的先例「该项记 failed、不写目标」，
 * 包内其余项继续（A′，判据见 `docs/plans/2026-12-05-p0-remediation/p0-remediation-phase1b-dispatch.md` §0.4 / 台账 §12.2）。
 *
 * 为什么必须用**真实临时目录 + 真实 junction**：围栏直读真实磁盘（`fssync.lstatSync` /
 * `realpathSync.native`），MemFs 里根本没有链接这回事 —— 在假 home 上它恒走放行分支，
 * 加用例等于加一条永绿断言（台账 B10）。第二重证据只看 MemFs 里有没有被写出：
 * 越界项若真被写，`ctx.fs` 会留下条目，那个在桩环境里无法伪造。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Importer } from './importer.ts';
import { createAdapters } from '../adapters/index.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { writeZip } from '../utils/zip.ts';
import { buildManifest } from '../schema/manifest.ts';
import { buildChecksums } from '../utils/hashing.ts';
import { SECTION_IDS, SECTION_FILE_PREFIXES, SECTION_JSON_PATHS } from '../schema/config.ts';
import type { SectionId } from '../schema/types.ts';
import type { HostContext } from './types.ts';

const SETTINGS = JSON.stringify({
  version: 1,
  namespaces: { llm: { value: { model: 'deepseek-chat' }, revision: 1, secrets: [] } },
});
const DECISIONS = { strategy: 'merge' as const, resolutions: {}, pathMappings: [] };
/** skills 分区在 ZIP 内的真实前缀（custom/skills/），从注册表派生，不写死布局。 */
const SKILL_ENTRY = SECTION_FILE_PREFIXES['skills']! + 'demo/SKILL.md';
/** 该条目落盘后的 home-relative 路径（`FILE_BASES.skills = 'skills'`）。 */
const SKILL_HOME_REL = 'skills/demo/SKILL.md';

/** 造包：settings + skills，条目**全量登记**校验表（避免 SEC-05 混进本用例的判据）。 */
async function buildBundle(root: string): Promise<string> {
  const flags: Record<string, boolean> = {};
  for (const sid of SECTION_IDS) flags[sid] = false;
  flags['settings'] = true;
  flags['skills'] = true;
  const manifest = buildManifest({
    exporterVersion: '0.1.0',
    dshVersion: '0.1.54',
    platform: 'win32',
    arch: 'x64',
    sections: flags as Record<SectionId, boolean>,
    containsSecrets: false,
    encrypted: false,
    encryption: null,
  });
  const contentEntries = [
    { name: SECTION_JSON_PATHS['settings']!, data: Buffer.from(SETTINGS, 'utf8') },
    { name: SKILL_ENTRY, data: Buffer.from('# demo skill', 'utf8') },
  ];
  const entries = [
    ...contentEntries,
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest), 'utf8') },
    {
      name: 'integrity/checksums.json',
      data: Buffer.from(JSON.stringify(buildChecksums(contentEntries)), 'utf8'),
    },
  ];
  const zipPath = path.join(root, 'bundle.zip');
  await writeZip(zipPath, entries);
  return zipPath;
}

function mkCtx(homeDir: string): HostContext {
  return makeContext('linux', homeDir);
}

function mkImporter(ctx: HostContext): Importer {
  return new Importer({ ctx, adapters: createAdapters({ namespaces: ['llm'] }), snapshotStore: new MemSnapshotStore() });
}

/** 真临时目录：home/ 与 outside/ 分开，home 由真实磁盘承载（围栏读的就是它）。 */
async function mkHome(): Promise<{ tmp: string; home: string; outside: string }> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-q15-'));
  const home = path.join(tmp, 'home');
  const outside = path.join(tmp, 'outside');
  await fs.mkdir(home, { recursive: true });
  await fs.mkdir(outside, { recursive: true });
  return { tmp, home, outside };
}

test('Q15/① 对照：目标落在 home 内 → 计划项照常 Create（不误杀）', async (t) => {
  const { tmp, home } = await mkHome();
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const zipPath = await buildBundle(tmp);
  const importer = mkImporter(mkCtx(home));
  const plan = await importer.createImportPlan(zipPath, DECISIONS);
  const item = plan.items.find((i) => i.adapter === 'skills' && i.target?.ref === 'demo/SKILL.md');
  assert.ok(item, 'skills 分区应有逐文件计划项');
  assert.equal(item!.kind, 'Create', 'home 内的目标不得被围栏拦下');
  assert.equal(item!.severity, 'info');
});

test('Q15/② home 内目录是 junction（指向 home 外）→ 计划期即标 Error，执行记 failed、零写入', async (t) => {
  const { tmp, home, outside } = await mkHome();
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const zipPath = await buildBundle(tmp);
  // 真实链接：home/skills → tmp/outside（Windows 用 junction，POSIX 用目录 symlink）。
  await fs.symlink(outside, path.join(home, 'skills'), process.platform === 'win32' ? 'junction' : 'dir');

  const ctx = mkCtx(home);
  const importer = mkImporter(ctx);
  const analysis = await importer.analyzeImport(zipPath);
  assert.equal(analysis.valid, true, '越界项只拦自己：不得把整包判死（A′ 语义）');

  const plan = await importer.createImportPlan(zipPath, DECISIONS);
  const item = plan.items.find((i) => i.adapter === 'skills' && i.target?.ref === 'demo/SKILL.md');
  assert.ok(item, '被阻断的条目仍要出现在计划里（用户能看到为什么没导）');
  assert.equal(item!.kind, 'Error', '计划期就必须是 Error —— 不能等到写入期才发现越界');
  assert.equal(item!.severity, 'error');
  assert.match(String(item!.detail ?? ''), /^target-fence:/, 'detail 必须带可分类码，实际: ' + String(item!.detail));
  assert.ok(
    String(item!.description).includes(SKILL_HOME_REL),
    'description 必须点名目标路径，实际: ' + String(item!.description),
  );
  assert.ok(
    plan.items.some((i) => i.adapter === 'settings' && i.kind !== 'Error'),
    '非文件分区的其余项不得被连带阻断',
  );

  const result = await importer.executeImportPlan(zipPath, plan, { confirm: true });
  assert.equal(result.executed.find((e) => e.itemId === item!.id)?.status, 'failed', '被拦项执行结果必须是 failed');
  assert.equal(await ctx.fs.exists(SKILL_HOME_REL), false, '越界条目绝不能被写进目标');
});
