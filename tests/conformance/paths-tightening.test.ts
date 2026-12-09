/**
 * extras 计划 S13 conformance：**同一 bundle 在路径收紧前后导出/导入等价**。
 *
 * 口径（§3o RT18-6）：严格规则只对新分区 `extras` 生效，既有分区的收集/导入路径必须逐字节不变。
 * 本文件不重跑历史二进制，而是用三条可复现判据把等价性钉死：
 *  ① **既有分区条目全通过严格规则**：把注册表里每个分区的逻辑条目名（JSON 的 `zipPath`、
 *     文件类的 `filePrefix`）拿去跑 `pathRuleViolations`，必须为空 —— 收紧不会新增任何一次拒绝，
 *     因此既有导出/导入结果不可能因收紧而变化；
 *  ② **extras 导出→导入字节等价**：合法条目原样往返，不脱敏、不改写；
 *  ③ **只有 extras 收紧**：命中严格规则的条目在 extras 里计划阶段即 `kind:'Error'`，
 *     而同一路径在缺省语义下仍然合法（证明没有全局改语义）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { isPathSafe, pathRuleViolations } from '../../src/utils/paths.ts';
import { SECTION_FILE_PREFIXES, SECTION_IDS, SECTION_JSON_PATHS, sectionMeta } from '../../src/schema/section-registry.ts';
import { ExtrasAdapter } from '../../src/adapters/extras/extras.ts';
import { makeContext, makeImportContext, memFsExtrasIo, sha256Hex } from '../../src/adapters/test-helpers.ts';
import type { FilesSection } from '../../src/schema/types.ts';
import type { MemFs } from '../../src/adapters/test-helpers.ts';

const HOME = '/home/me';

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** 典型既有分区条目名（与真实导出同名；每个文件类分区再来一条嵌套形态） */
const SAMPLE_RELS: Record<string, string[]> = {
  skills: ['SKILL.md', 'my-skill/SKILL.md', 'my-skill/scripts/run.sh'],
  agentPresets: ['default.json', 'work.json'],
  agentInstructions: ['AGENTS.md'],
  pluginFiles: ['dsh-ssh.json', 'pet.json'],
  sessions: ['session-abc/0.jsonl', 'session-abc/meta.json'],
  attachments: ['sha256/ab/abcdef.bin'],
  self: ['ui-prefs.json', 'sync/webdav.json'],
  pluginData: ['pkg-a/config.json'],
  pluginAssets: ['pkg-a/assets/logo.png'],
};

test('conformance：既有分区条目在收紧后仍然全部合法（收紧不新增任何拒绝 = 导出/导入等价）', () => {
  const covered = new Set<string>();
  for (const id of SECTION_IDS) {
    const meta = sectionMeta(id);
    if (meta.payload.kind === 'files') {
      const prefix = SECTION_FILE_PREFIXES[id] ?? '';
      covered.add(id);
      for (const rel of SAMPLE_RELS[id] ?? ['probe.txt']) {
        const entry = `${prefix}${rel}`;
        assert.deepEqual(pathRuleViolations(entry), [], `${id} 的条目不得被收紧拒绝：${entry}`);
        // 缺省语义（历史）与严格语义对既有条目给出同一结论
        assert.equal(isPathSafe(entry), true, `${entry} 缺省语义合法`);
        assert.equal(isPathSafe(entry, { strict: true }), true, `${entry} 严格语义同样合法`);
      }
    } else if (meta.payload.kind === 'none') {
      // 无载荷分区（secrets 的凭据只走独立载荷）：没有落盘条目，收紧与它无关
      assert.equal(SECTION_FILE_PREFIXES[id], undefined);
    } else {
      const zipPath = SECTION_JSON_PATHS[id];
      assert.equal(typeof zipPath, 'string', `${id} 是 JSON 分区，必有 zipPath`);
      assert.deepEqual(pathRuleViolations(zipPath!), [], `${id} 的 zipPath 不得被收紧拒绝`);
      assert.equal(isPathSafe(zipPath!, { strict: true }), true);
    }
  }
  // 覆盖率自检：文件类分区样本表不得漏项（漏了就等于没验）
  for (const id of Object.keys(SAMPLE_RELS)) assert.ok(covered.has(id), `样本表多出未登记分区：${id}`);
  assert.ok(covered.has('extras'), 'extras 自身也是文件类分区');
});

test('conformance：extras 合法条目导出→导入字节等价（原样，不脱敏/不改写）', async () => {
  const ctx = makeContext('win32', HOME);
  const payloads: Record<string, string> = {
    'notes.txt': 'plain notes\nline2\n',
    'myapp/config.json': '{"a":1,"b":[2,3]}',
    'myapp/nested/deep.bin': 'binary-ish \u0000\u0001 content',
  };
  for (const [rel, text] of Object.entries(payloads)) await ctx.fs.writeFile(rel, bytes(text));
  // 这些属于其它分区 / 敏感形态 / 严格规则拒绝的条目：一个都不许进 extras
  await ctx.fs.writeFile('sessions/s1.jsonl', bytes('{"id":"s1"}'));
  await ctx.fs.writeFile('skills/a/SKILL.md', bytes('---\nname: a\n---\n'));
  await ctx.fs.writeFile('.env', bytes('TOKEN=x'));
  await ctx.fs.writeFile('con.txt', bytes('reserved'));
  await ctx.fs.writeFile('trailing.', bytes('dot'));
  await ctx.fs.writeFile('has:ads', bytes('ads'));

  const adapter = new ExtrasAdapter(memFsExtrasIo(ctx.fs as MemFs));
  const exported = await adapter.export(ctx, { includeSecrets: false });
  const section = exported.data as FilesSection;
  assert.deepEqual(section.files.map((f) => f.relativePath).sort(), Object.keys(payloads).sort());

  // 导出字节与源字节逐字节相等
  for (const file of section.files) {
    const source = await ctx.fs.readFile(file.relativePath);
    assert.deepEqual(file.data, source, `${file.relativePath} 必须逐字节原样`);
    assert.equal(file.contentHash, sha256Hex(source));
  }

  // 导入回一台空机器：字节相等、落点是 home 根
  const target = makeContext('win32', HOME);
  const importCtx = makeImportContext(target, new Map([['extras', section]]));
  const plan = await adapter.analyzeImport(section, importCtx);
  assert.equal(plan.filter((i) => i.kind === 'Error').length, 0, '合法条目不得被判 Error');
  for (const item of plan) await adapter.applyItem(item, importCtx);
  for (const [rel, text] of Object.entries(payloads)) {
    assert.equal(new TextDecoder().decode(await target.fs.readFile(rel)), text, `${rel} 往返字节不等`);
    assert.equal(await target.fs.exists(`extras/${rel}`), false, `${rel} 不得落到 $DSH_HOME/extras/ 下`);
  }
});

test('conformance：收紧只对 extras 生效 —— 同一路径在缺省语义下仍合法，在 extras 计划阶段即 Error', async () => {
  for (const rel of ['con.txt', 'trailing.', 'has:ads', 'PROGRA~1']) {
    assert.equal(isPathSafe(rel), true, `缺省语义（既有分区）必须保持合法：${rel}`);
    assert.equal(isPathSafe(rel, { strict: true }), false, `严格语义必须拒绝：${rel}`);
  }

  const data = bytes('x');
  const section: FilesSection = {
    version: 1,
    files: [
      { relativePath: 'notes.txt', data, contentHash: sha256Hex(data) },
      { relativePath: 'con.txt', data, contentHash: sha256Hex(data) },
      { relativePath: 'PROGRA~1', data, contentHash: sha256Hex(data) },
    ],
  };
  const target = makeContext('win32', HOME);
  const adapter = new ExtrasAdapter();
  const plan = await adapter.analyzeImport(section, makeImportContext(target, new Map([['extras', section]])));
  const byId = new Map(plan.map((item) => [item.id, item]));
  assert.equal(byId.get('extras:notes.txt')?.kind, 'Create');
  for (const bad of ['extras:con.txt', 'extras:PROGRA~1']) {
    const item = byId.get(bad);
    assert.equal(item?.kind, 'Error', `${bad} 必须是不可执行的 Error（§3p.1 结构上写不了）`);
    assert.equal(item?.severity, 'error');
    assert.equal(item?.target, undefined, 'Error 项不得带可执行 target');
    assert.match(item?.description ?? '', /路径禁止规则/);
  }
  // 纵深防御：绕开计划直接执行也不写盘
  const forced = await adapter.applyItem(
    { id: 'extras:con.txt', unitId: 'extras:con.txt', kind: 'Create', adapter: 'extras', description: '', severity: 'info', target: { adapter: 'extras', ref: 'con.txt' } },
    makeImportContext(target, new Map([['extras', section]])),
  );
  assert.equal(forced.ok, false);
  assert.equal(await target.fs.exists('con.txt'), false);
});
