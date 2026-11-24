/**
 * extras（附加文件）分区 adapter 单测 —— 2026-11-24 extras 计划 D3 / D9。
 *
 * 钉住的四件事：
 *  ① 收集面 = 未被其它分区归属的 home 顶层条目；`profiles/**` 永不产单元；
 *  ② 包内相对路径是**裸 home 相对路径**（前缀 `extras/` 由注册表 `filePrefix` 拼，不在 adapter 里）；
 *  ③ 字节原样（不属于脱敏/改写路径）；
 *  ④ `createAdapters()` 里排在**末位**（attachments/sessions 之后）—— 计划 D9 的扫描顺序就是数组顺序。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { ExtrasAdapter, isExtrasMemberRel } from './extras.ts';
import { createAdapters } from './index.ts';
import { makeContext, makeImportContext, sha256Hex } from './test-helpers.ts';
import type { FilesSection } from '../schema/types.ts';

const HOME = '/home/me';

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

test('isExtrasMemberRel：只放行未归属顶层条目，凭据形态与结构性目录一律排除', () => {
  for (const rel of ['notes.txt', 'myapp/config.json', 'myapp/nested/deep.bin', 'README.md']) {
    assert.equal(isExtrasMemberRel(rel), true, `${rel} 应被收集`);
  }
  // 其它分区认领的顶层（静态根 + profiles）
  for (const rel of [
    'sessions/s1.jsonl', 'skills/a/SKILL.md', '.agent-presets/p.json', 'AGENTS.md',
    'settings.yaml', 'cordis.patch.yml', 'attachments/sha256/ab/x', 'profiles/default/AGENTS.md',
    'storages/workspace.json',
  ]) {
    assert.equal(isExtrasMemberRel(rel), false, `${rel} 不属于 extras`);
  }
  // 结构性噪声目录
  for (const rel of ['node_modules/pkg/index.js', '.git/config', 'cache/x', 'tmp/x', '.tmp/x']) {
    assert.equal(isExtrasMemberRel(rel), false, `${rel} 是结构性目录`);
  }
  // 凭据形态（绝不以「未归属」为由整包带走）
  for (const rel of ['.env', '.env.local', 'credentials.json', 'secrets.yaml', 'auth.json']) {
    assert.equal(isExtrasMemberRel(rel), false, `${rel} 是敏感形态`);
  }
  // 包内元数据文件名不是单元（S3 写入的 extras/symlinks.json 一类）
  assert.equal(isExtrasMemberRel('symlinks.json'), false);
});

test('导出：裸 home 相对路径 + 字节原样，其它分区与 profiles 不进载荷', async () => {
  const ctx = makeContext('win32', HOME);
  await ctx.fs.writeFile('notes.txt', bytes('hello extras'));
  await ctx.fs.writeFile('myapp/config.json', bytes('{"a":1}'));
  await ctx.fs.writeFile('sessions/s1.jsonl', bytes('{"session":1}'));
  await ctx.fs.writeFile('skills/a/SKILL.md', bytes('---\nname: a\n---\n'));
  await ctx.fs.writeFile('profiles/default/AGENTS.md', bytes('profile'));
  await ctx.fs.writeFile('.env', bytes('TOKEN=secret'));

  const adapter = new ExtrasAdapter();
  assert.equal(adapter.baseDir, '', 'baseDir 必须是 home 根（写成 extras 会静默落到 $DSH_HOME/extras/）');
  assert.equal(adapter.defaultIncluded, false);
  assert.equal(adapter.portability, 'deviceSpecific');

  const out = await adapter.export(ctx, { includeSecrets: false });
  const section = out.data as FilesSection;
  const paths = section.files.map((f) => f.relativePath).sort();
  assert.deepEqual(paths, ['myapp/config.json', 'notes.txt'], '只收未归属条目，且不带包内 extras/ 前缀');
  const note = section.files.find((f) => f.relativePath === 'notes.txt');
  assert.ok(note !== undefined);
  assert.equal(new TextDecoder().decode(note!.data), 'hello extras', '字节必须原样（不脱敏/不改写）');
  assert.equal(note!.contentHash, sha256Hex(note!.data));
});

test('单元：id 形如 extras:<顶层条目>，profiles 与已归属顶层不产单元', async () => {
  const ctx = makeContext('win32', HOME);
  await ctx.fs.writeFile('notes.txt', bytes('n'));
  await ctx.fs.writeFile('myapp/a.txt', bytes('a'));
  await ctx.fs.writeFile('myapp/b.txt', bytes('b'));
  await ctx.fs.writeFile('myapp/c/d.txt', bytes('d'));
  await ctx.fs.writeFile('sessions/s1.jsonl', bytes('s'));
  await ctx.fs.writeFile('profiles/default/AGENTS.md', bytes('p'));

  const adapter = new ExtrasAdapter();
  const exported = await adapter.export(ctx, { includeSecrets: false });
  const units = adapter.listUnits(exported);
  const ids = units.map((u) => u.id).sort();
  assert.deepEqual(ids, ['extras:myapp', 'extras:notes.txt']);
  assert.equal(units.find((u) => u.id === 'extras:myapp')?.fileCount, 3);
});

test('includeItems 白名单：只导出被选中的顶层单元', async () => {
  const ctx = makeContext('win32', HOME);
  await ctx.fs.writeFile('notes.txt', bytes('n'));
  await ctx.fs.writeFile('myapp/a.txt', bytes('a'));

  const out = await new ExtrasAdapter().export(ctx, {
    includeSecrets: false,
    includeItems: { extras: ['extras:myapp'] },
  });
  const paths = (out.data as FilesSection).files.map((f) => f.relativePath);
  assert.deepEqual(paths, ['myapp/a.txt']);
});

test('导入：写回 home 根本身（不落到 extras/ 子目录）', async () => {
  const source = makeContext('win32', HOME);
  const target = makeContext('win32', HOME);
  const adapter = new ExtrasAdapter();
  const data = bytes('imported bytes');
  const section: FilesSection = {
    version: 1,
    files: [{ relativePath: 'notes.txt', data, contentHash: sha256Hex(data) }],
  };
  const plan = await adapter.analyzeImport(section, makeImportContext(target, new Map([['extras', section]])));
  const item = plan.find((i) => i.unitId === 'extras:notes.txt');
  assert.ok(item !== undefined, '导入项必须挂在 extras:<顶层> 单元上');
  assert.equal(item!.kind, 'Create');
  await adapter.applyItem(item!, makeImportContext(target, new Map([['extras', section]])));
  assert.equal(new TextDecoder().decode(await target.fs.readFile('notes.txt')), 'imported bytes');
  assert.equal(await target.fs.exists('extras/notes.txt'), false, '绝不能写成 $DSH_HOME/extras/notes.txt');
  // source 只为构造已存在场景，不参与断言
  assert.equal(await source.fs.exists('notes.txt'), false);
});

test('createAdapters：extras 排在末位（attachments 之后）', () => {
  const adapters = createAdapters({ includeSessions: true, selfDir: 'dsh-config-manager' });
  assert.equal(adapters.at(-1)?.id, 'extras', '计划 D9：extras 必须在数组末位（扫描顺序即数组顺序）');
  const ids = adapters.map((a) => a.id);
  assert.ok(ids.indexOf('attachments') < ids.indexOf('extras'));
  assert.ok(ids.indexOf('sessions') < ids.indexOf('attachments'));
});
