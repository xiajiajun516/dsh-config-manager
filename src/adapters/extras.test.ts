/**
 * extras（附加文件）分区 adapter 单测 —— 2026-11-24 extras 计划 D3 / D9 / §3o / §3h。
 *
 * 钉住的八件事：
 *  ① 收集面 = 未被其它分区归属的 home 顶层条目；`profiles/**` 永不产单元；
 *  ② 包内相对路径是**裸 home 相对路径**（前缀 `extras/` 由注册表 `filePrefix` 拼，不在 adapter 里）；
 *  ③ 字节原样（不属于脱敏/改写路径）；
 *  ④ `createAdapters()` 里排在**末位**（attachments/sessions 之后）—— 计划 D9 的扫描顺序就是数组顺序；
 *  ⑤ **不跟随 junction / 符号链接**（§3o RT18-2）：链接只进 `extras/symlinks.json`，内容一个字节不带走；
 *  ⑥ 预算（§3h）：> 100 MiB 单文件、超长路径进 `extrasSkipped`，且该字段能过 `validateManifest`；
 *  ⑦ 包内元数据不是单元（导出有条目、无单元；导入不写回目标机）；
 *  ⑧ 超大单元带 `needsConfirm` 标记（RT16-6），adapter 自己**不弹窗**。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { ExtrasAdapter, isExtrasMemberRel, EXTRAS_BUDGET, EXTRAS_LINKS_REL, EXTRAS_UNIT_CONFIRM } from './extras.ts';
import type { ExtrasDirEntry, ExtrasIoPort } from './extras.ts';
import { createAdapters } from './index.ts';
import { makeContext, makeImportContext, sha256Hex } from './test-helpers.ts';
import type { MockHostContext } from './test-helpers.ts';
import { validateManifest } from '../schema/manifest.ts';
import type { FilesSection, Manifest, ManifestExtrasSkipped } from '../schema/types.ts';

const HOME = '/home/me';

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * 内存版遍历端口：由「文件路径清单 + 链接表 + 不可读目录表」现算目录树。
 *
 * 用独立 IO 而不是 ctx.fs，是因为本分区的语义就是「**不跟随**链接」—— 口号靠 `ctx.fs`
 * （它会跟随）根本表达不出来；真实 junction 在 CI 上还未必建得出来。
 */
function makeIo(spec: {
  files?: string[];
  links?: Record<string, string>;
  unreadable?: string[];
}): ExtrasIoPort & { readdirCalls: string[] } {
  const files = spec.files ?? [];
  const links = spec.links ?? {};
  const unreadable = new Set(spec.unreadable ?? []);
  const children = new Map<string, Map<string, ExtrasDirEntry['kind']>>();
  const addChild = (parent: string, name: string, kind: ExtrasDirEntry['kind']): void => {
    let bucket = children.get(parent);
    if (bucket === undefined) {
      bucket = new Map();
      children.set(parent, bucket);
    }
    bucket.set(name, kind);
  };
  const register = (rel: string, kind: ExtrasDirEntry['kind']): void => {
    const segs = rel.split('/');
    let parent = '';
    for (let i = 0; i < segs.length - 1; i += 1) {
      addChild(parent, segs[i]!, 'dir');
      parent = parent === '' ? segs[i]! : `${parent}/${segs[i]!}`;
    }
    addChild(parent, segs.at(-1)!, kind);
  };
  for (const file of files) register(file, 'file');
  for (const link of Object.keys(links)) register(link, 'link');
  const readdirCalls: string[] = [];
  const relOf = (absPath: string): string => {
    const norm = absPath.replaceAll('\\', '/');
    if (norm === HOME) return '';
    return norm.startsWith(HOME + '/') ? norm.slice(HOME.length + 1) : norm;
  };
  return {
    readdirCalls,
    async readdir(absPath: string): Promise<ExtrasDirEntry[]> {
      const rel = relOf(absPath);
      readdirCalls.push(rel);
      if (unreadable.has(rel)) throw new Error(`EACCES: ${rel}`);
      const bucket = children.get(rel) ?? new Map<string, ExtrasDirEntry['kind']>();
      return [...bucket.entries()].map(([name, kind]) => ({ name, kind }));
    },
    async readlink(absPath: string): Promise<string> {
      const rel = relOf(absPath);
      const target = links[rel];
      if (target === undefined) throw new Error(`EINVAL: ${rel}`);
      return target;
    },
  };
}

/** 建上下文（内容写进 MemFs，供 readFile / statSize 使用）+ 注入同一棵树的遍历端口 */
async function makeExtras(
  files: Record<string, string | Uint8Array>,
  spec: { links?: Record<string, string>; unreadable?: string[]; extraFilePaths?: string[] } = {},
): Promise<{ ctx: MockHostContext; adapter: ExtrasAdapter; io: ReturnType<typeof makeIo> }> {
  const ctx = makeContext('win32', HOME);
  for (const [rel, body] of Object.entries(files)) {
    await ctx.fs.writeFile(rel, typeof body === 'string' ? bytes(body) : body);
  }
  const io = makeIo({
    files: [...Object.keys(files), ...(spec.extraFilePaths ?? [])],
    links: spec.links,
    unreadable: spec.unreadable,
  });
  return { ctx, adapter: new ExtrasAdapter(io), io };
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
  // 载体的**包内**路径是 `meta/extras/symlinks.json`（不在 `extras/` 下），所以用户 home 里的
  // 顶层同名文件是**普通单元**，必须照常收集 —— 按 basename 排除会把它悄悄吞掉（§3b）。
  for (const rel of ['symlinks.json', 'excluded.json']) {
    assert.equal(isExtrasMemberRel(rel), true, `${rel} 是用户文件，不是载体`);
  }
});

test('导出：裸 home 相对路径 + 字节原样，其它分区与 profiles 不进载荷', async () => {
  const { ctx, adapter } = await makeExtras({
    'notes.txt': 'hello extras',
    'myapp/config.json': '{"a":1}',
    'sessions/s1.jsonl': '{"session":1}',
    'skills/a/SKILL.md': '---\nname: a\n---\n',
    'profiles/default/AGENTS.md': 'profile',
    '.env': 'TOKEN=secret',
  });

  assert.equal(adapter.baseDir, '', 'baseDir 必须是 home 根（写成 extras 会静默落到 $DSH_HOME/extras/）');
  assert.equal(adapter.defaultIncluded, false);
  assert.equal(adapter.portability, 'deviceSpecific');

  const out = await adapter.export(ctx, { includeSecrets: false });
  const section = out.data as FilesSection;
  const paths = section.files.map((f) => f.relativePath).sort();
  assert.deepEqual(
    paths,
    ['myapp/config.json', 'notes.txt'],
    '只收未归属条目，且不带包内 extras/ 前缀；包内元数据不进 files',
  );
  assert.deepEqual(
    (out.metaFiles ?? []).map((f) => f.relativePath).sort(),
    [EXTRAS_LINKS_REL, 'excluded.json'].sort(),
    '包内元数据走 metaFiles（不是用户文件）',
  );
  const note = section.files.find((f) => f.relativePath === 'notes.txt');
  assert.ok(note !== undefined);
  assert.equal(new TextDecoder().decode(note!.data), 'hello extras', '字节必须原样（不脱敏/不改写）');
  assert.equal(note!.contentHash, sha256Hex(note!.data));
});

test('定向枚举：别的分区顶层子树**根本不会被走**（不是走完再过滤）', async () => {
  const { ctx, adapter, io } = await makeExtras(
    { 'notes.txt': 'n', 'sessions/s1.jsonl': 's', 'skills/a/SKILL.md': 'k', 'profiles/p/x.md': 'x', 'myapp/a.txt': 'a' },
  );
  await adapter.export(ctx, { includeSecrets: false });
  for (const visited of io.readdirCalls) {
    assert.equal(visited.startsWith('sessions'), false, `不应进入 sessions 子树：${visited}`);
    assert.equal(visited.startsWith('skills'), false, `不应进入 skills 子树：${visited}`);
    assert.equal(visited.startsWith('profiles'), false, `不应进入 profiles 子树：${visited}`);
  }
  assert.ok(io.readdirCalls.includes('myapp'), '入选子树必须真的被走');
});

test('单元：id 形如 extras:<顶层条目>，profiles 与已归属顶层不产单元，元数据不产单元', async () => {
  const { ctx, adapter } = await makeExtras({
    'notes.txt': 'n',
    'myapp/a.txt': 'a',
    'myapp/b.txt': 'b',
    'myapp/c/d.txt': 'd',
    'sessions/s1.jsonl': 's',
    'profiles/default/AGENTS.md': 'p',
  });

  const exported = await adapter.export(ctx, { includeSecrets: false });
  const units = adapter.listUnits(exported);
  const ids = units.map((u) => u.id).sort();
  assert.deepEqual(ids, ['extras:myapp', 'extras:notes.txt']);
  assert.equal(units.find((u) => u.id === 'extras:myapp')?.fileCount, 3);
});

test('includeItems 白名单：只导出被选中的顶层单元', async () => {
  const { ctx, adapter } = await makeExtras({ 'notes.txt': 'n', 'myapp/a.txt': 'a' });
  const out = await adapter.export(ctx, {
    includeSecrets: false,
    includeItems: { extras: ['extras:myapp'] },
  });
  const paths = (out.data as FilesSection).files
    .map((f) => f.relativePath)
    .filter((rel) => rel !== EXTRAS_LINKS_REL && rel !== 'excluded.json');
  assert.deepEqual(paths, ['myapp/a.txt']);
});

test('链接：junction 不被跟随，链接只进 extras/symlinks.json（包内无 extras/<link>/ 内容）', async () => {
  const linkTarget = 'C:\\real-target';
  const { ctx, adapter } = await makeExtras(
    { 'notes.txt': 'n', 'real/inner.txt': 'inner' },
    { links: { 'zz-junction-link': linkTarget } },
  );
  const out = await adapter.export(ctx, { includeSecrets: false });
  const section = out.data as FilesSection;
  const paths = section.files.map((f) => f.relativePath);
  assert.equal(paths.includes('zz-junction-link/inner.txt'), false, '绝不能把 junction 复制成真实目录');
  assert.equal(paths.includes('zz-junction-link'), false, '链接本身也不作为文件带走');
  // 结构载体往返
  const linksFile = (out.metaFiles ?? []).find((f) => f.relativePath === EXTRAS_LINKS_REL);
  assert.ok(linksFile !== undefined, '导出条目里必须有 extras/symlinks.json');
  const parsed = JSON.parse(new TextDecoder().decode(linksFile!.data)) as {
    schemaVersion: number;
    links: { path: string; target: string }[];
  };
  assert.equal(parsed.schemaVersion, 1);
  assert.deepEqual(parsed.links, [{ path: 'zz-junction-link', target: linkTarget }], '链接结构必须带 target');
  // 该载体不是单元，也不混进用户文件
  assert.equal(adapter.listUnits(out).some((u) => u.id.includes('symlinks')), false);
  assert.equal(section.files.some((f) => f.relativePath === EXTRAS_LINKS_REL), false, '载体不是用户文件');
  // followed 恒 0（精确值，不是上界）；跳过项带原因码
  const warnings = out.warnings.join('\n');
  assert.equal(/链接内容.*跟随/.test(warnings), false);
});

test('预算：> 100 MiB 单文件进 extrasSkipped，含该字段的 manifest 过 validateManifest', async () => {
  const { ctx, adapter } = await makeExtras(
    { 'huge.bin': 'x', 'notes.txt': 'n' },
    { extraFilePaths: ['huge.bin'] },
  );
  const realStatSize = ctx.fs.statSize.bind(ctx.fs);
  ctx.fs.statSize = async (rel: string) => (rel === 'huge.bin' ? EXTRAS_BUDGET.maxSingleBytes + 1 : realStatSize(rel));

  const out = await adapter.export(ctx, { includeSecrets: false });
  const skipped = out.extrasSkipped ?? [];
  assert.equal(skipped.length, 1, '超限项必须进 extrasSkipped');
  assert.deepEqual(skipped[0], { path: 'huge.bin', bytes: EXTRAS_BUDGET.maxSingleBytes + 1, reason: 'single-too-large' });
  const names = (out.data as FilesSection).files.map((f) => f.relativePath);
  assert.equal(names.includes('huge.bin'), false, '超限文件不得进包');

  const manifest: Manifest = {
    ...JSON.parse(JSON.stringify({
      schemaVersion: 1,
      exporter: { name: 'test', version: '0.0.0' },
      source: { dshVersion: '0.1.0', platform: 'win32', arch: 'x64' },
      exportedAt: new Date(0).toISOString(),
      sections: {},
      security: { containsSecrets: false, encrypted: false, encryption: null },
    })),
    extrasSkipped: skipped,
  };
  const issues = validateManifest(manifest);
  assert.deepEqual(issues.filter((i) => i.severity === 'error'), [], '含 extrasSkipped 的 manifest 必须校验通过');
});

test('预算：长路径按 homeDir+1+rel 判 too-long', async () => {
  // 每段都合法（≤ 255 字符、无尾点/尾空格/保留名），合起来超 Win32 MAX_PATH —— 这正是 S13 的
  // 路径规则管不到的那一层：段级规则放行，整条绝对路径却写不出来。
  const long = `${'a'.repeat(200)}/${'b'.repeat(200)}`;
  const { ctx, adapter } = await makeExtras({ [long]: 'x' });
  const out = await adapter.export(ctx, { includeSecrets: false });
  const skipped = out.extrasSkipped ?? [];
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0]?.reason, 'too-long');
  assert.equal(skipped[0]?.path, long);
});

test('单元授权粒度：> 200 文件的单元带 needsConfirm（adapter 不弹窗）', async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < EXTRAS_UNIT_CONFIRM.maxFiles + 1; i += 1) files[`big/f${i}.txt`] = 'x';
  const { ctx, adapter } = await makeExtras(files);
  const out = await adapter.export(ctx, { includeSecrets: false });
  const unit = adapter.listUnits(out).find((u) => u.id === 'extras:big');
  assert.ok(unit !== undefined);
  assert.equal(unit!.needsConfirm?.fileCount, EXTRAS_UNIT_CONFIRM.maxFiles + 1);
  const small = adapter.listUnits(out).find((u) => u.id !== 'extras:big');
  assert.equal(small, undefined, '本夹具只有一个大单元');
});

test('导入：写回 home 根本身（不落到 extras/ 子目录），包内元数据不写回', async () => {
  const target = makeContext('win32', HOME);
  const adapter = new ExtrasAdapter();
  const data = bytes('imported bytes');
  // 顶层用户自己的 symlinks.json 是**普通用户文件**（计划 §3b 的核心断言）
  const userLinks = bytes('{"mine":true}');
  const section: FilesSection = {
    version: 1,
    files: [
      { relativePath: 'notes.txt', data, contentHash: sha256Hex(data) },
      { relativePath: EXTRAS_LINKS_REL, data: userLinks, contentHash: sha256Hex(userLinks) },
    ],
  };
  const ctx = makeImportContext(target, new Map([['extras', section]]));
  const plan = await adapter.analyzeImport(section, ctx);
  const item = plan.find((i) => i.unitId === 'extras:notes.txt');
  assert.ok(item !== undefined, '导入项必须挂在 extras:<顶层> 单元上');
  assert.equal(item!.kind, 'Create');
  assert.ok(plan.some((i) => i.target?.ref === EXTRAS_LINKS_REL), '同名顶层用户文件必须照常进计划');
  await adapter.applyItem(item!, ctx);
  assert.equal(new TextDecoder().decode(await target.fs.readFile('notes.txt')), 'imported bytes');
  assert.equal(await target.fs.exists('extras/notes.txt'), false, '绝不能写成 $DSH_HOME/extras/notes.txt');
  // 载体（metaFiles）不是 files，因此从不出现在计划项里 —— 目标机不会凭空多出 extras/symlinks.json
  assert.equal(await target.fs.exists('extras/symlinks.json'), false);
  assert.equal(await target.fs.exists('extras'), false, '不得建出 extras/ 子目录');
});

test('createAdapters：extras 排在末位（attachments 之后）', () => {
  const adapters = createAdapters({ includeSessions: true, selfDir: 'dsh-config-manager' });
  assert.equal(adapters.at(-1)?.id, 'extras', '计划 D9：extras 必须在数组末位（扫描顺序即数组顺序）');
  const ids = adapters.map((a) => a.id);
  assert.ok(ids.indexOf('attachments') < ids.indexOf('extras'));
  assert.ok(ids.indexOf('sessions') < ids.indexOf('attachments'));
});

test('未归属但不可读的目录：如实记一条，不静默当空', async () => {
  const { ctx, adapter } = await makeExtras({ 'ok/a.txt': 'a', 'bad/x.txt': 'x' }, { unreadable: ['bad'] });
  const out = await adapter.export(ctx, { includeSecrets: false });
  const section = out.data as FilesSection;
  assert.deepEqual(
    section.files.map((f) => f.relativePath),
    ['ok/a.txt'],
  );
  assert.ok(out.warnings.some((w) => w.includes('bad')), '读不到的目录必须出现在告警里');
});

// 供将来的类型级断言使用（避免 `ManifestExtrasSkipped` 仅作类型导入时被摇掉）
export type { ManifestExtrasSkipped };
