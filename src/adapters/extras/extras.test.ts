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

import { ExtrasAdapter, isExtrasMemberRel, isExtrasSensitiveRel, EXTRAS_BUDGET, EXTRAS_LINKS_REL, EXTRAS_UNIT_CONFIRM } from './extras.ts';
import type { ExtrasDirEntry, ExtrasIoPort } from './extras.ts';
import { createAdapters } from '../index.ts';
import { makeContext, makeImportContext, sha256Hex } from '../test-helpers.ts';
import type { MemFs, MockHostContext } from '../test-helpers.ts';
import { normalizePath } from '../../utils/paths.ts';
import { validateManifest } from '../../schema/manifest.ts';
import type { FilesSection, Manifest, ManifestExtrasSkipped } from '../../schema/types.ts';
import type { ApplyResult, PlanItem } from '../../core/types.ts';
import { engineMsg } from '../../core/messages-core.ts';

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

test('isExtrasMemberRel：只放行未归属顶层条目，结构性目录一律排除', () => {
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
  // 凭据 / 私钥形态：**能被枚举（否则清单里看不见），但收集内核一律跳过并记 `sensitive`**。
  // 判据分两层是刻意的 —— `isExtrasMemberRel` 管「能不能进包」，`isExtrasSensitiveRel` 管
  // 「允许搬但内容绝不出门」，后者要能产出可见的跳过条目（S11 EX-10：`notes/id.pem` 曾静默进包）。
  for (const rel of ['.env', '.env.local', 'credentials.json', 'secrets.yaml', 'auth.json']) {
    assert.equal(isExtrasSensitiveRel(rel), true, `${rel} 是敏感形态`);
  }
  for (const rel of ['notes/id.pem', 'certs/server.key', 'store/client.p12', 'keys/app.keystore']) {
    assert.equal(isExtrasSensitiveRel(rel), true, `${rel} 是嵌套私钥/证书形态`);
    assert.equal(isExtrasMemberRel(rel), true, `${rel} 仍应被枚举（跳过原因要可见）`);
  }
  for (const rel of ['notes.txt', 'myapp/config.json']) {
    assert.equal(isExtrasSensitiveRel(rel), false, `${rel} 不是敏感形态`);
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

/* =====================================================================================
 * 写侧（S4 / 计划 §3p.1 三分法 + §3e + §3f）
 *
 * 三分法必须能在计划里被**区分**，因为三个分支的下游行为完全不同：
 *   - 结构上不可写 → `kind:'Error'`：永不写、不进批量确认（`resolveAll` 只收 Conflict）；
 *   - 可写但危险   → 本机没有 = baseline `Create`（照常写）；本机已有不同内容 = `Conflict'+severity:'error'`
 *                    且**不发** `conflict`：缺省不写（回 `core.extras.needsConfirm`），只有逐项
 *                    `useImported`（decidedBy:'item'）才写；全局 `strategy:'replace'` 的 Update 不算许可；
 *   - 普通冲突     → `kind:'Conflict'+severity:'warning'`：可批量、按 skipExisting。
 * ===================================================================================== */

/** 从 extras 分区包出一份 `FilesSection`（写侧用例共用） */
function filesSection(entries: readonly { rel: string; text: string }[]): FilesSection {
  return {
    version: 1,
    files: entries.map(({ rel, text }) => {
      const data = bytes(text);
      return { relativePath: rel, data, contentHash: sha256Hex(data) };
    }),
  };
}

function itemFor(rel: string, extra: Partial<PlanItem> = {}): PlanItem {
  return {
    id: `extras:${rel}`,
    kind: 'Conflict',
    adapter: 'extras',
    description: rel,
    severity: 'warning',
    target: { adapter: 'extras', ref: rel },
    ...extra,
  } as PlanItem;
}

test('三分法 ①结构上不可写：非法路径 / 大小写撞 key 都是 Error（永不成写目标）', async () => {
  const target = makeContext('win32', HOME);
  const adapter = new ExtrasAdapter();
  const section = filesSection([
    { rel: 'a/../b.txt', text: 'escape' },
    { rel: 'Foo.json', text: 'one' },
    { rel: 'foo.json', text: 'two' },
  ]);
  const ctx = makeImportContext(target, new Map([['extras', section]]));
  const plan = await adapter.analyzeImport(section, ctx);

  const escaping = plan.find((i) => i.target?.ref === 'a/../b.txt' || i.description.includes('a/../b.txt'));
  assert.ok(escaping !== undefined, '越界路径必须仍然出现在计划里（用户要看见它被拒）');
  assert.equal(escaping!.kind, 'Error');
  assert.equal(escaping!.severity, 'error');
  assert.equal(escaping!.target, undefined, 'Error 项不得带写目标（否则执行器会试着写）');

  const collisions = plan.filter((i) => i.description.includes('大小写') || i.description.includes('case'));
  assert.equal(collisions.length, 2, '撞 key 的**两个**条目都要标出来（只标一个会让另一个静默胜出）');
  assert.ok(collisions.every((i) => i.kind === 'Error' && i.target === undefined));
});

test('三分法 ②可写但危险：本机没有就是 Create（照常写）；本机已有不同内容才升为需要选边的 Conflict/error', async () => {
  const target = makeContext('win32', HOME);
  const adapter = new ExtrasAdapter();
  const files = [
    // `.env.local` 命中 extrasRiskReason 的 env 一类（**不是** isSensitiveFileName 的精确 `.env`）
    { rel: '.env.local', text: 'NODE_OPTIONS=--require ./evil.js\n' },
    { rel: '.npmrc', text: '//registry/:_authToken=x\n' },
    { rel: 'cordis.patch.yml', text: '- id: x\n' },
    { rel: 'plugins/foo/package.json', text: '{"name":"foo","scripts":{"postinstall":"node x.js"}}' },
    { rel: 'plugins/bar/package.json', text: '{"name":"bar"}' },
    { rel: 'run.cmd', text: 'echo hi\n' },
  ];
  const section = filesSection(files);
  const dangerous = ['.env.local', '.npmrc', 'cordis.patch.yml', 'plugins/foo/package.json', 'run.cmd'];

  // ① 本机没有 ⇒ 没有第二条边可选：保持基线的 Create（缺省即写），不制造「先确认才写」的空动作
  //    （2026-11-28 计划 §1-D1：危险目标只在**会覆盖已有文件**时才需要逐项许可）
  const emptyCtx = makeImportContext(target, new Map([['extras', section]]));
  const emptyPlan = await adapter.analyzeImport(section, emptyCtx);
  for (const rel of dangerous) {
    const item = emptyPlan.find((i) => i.target?.ref === rel);
    assert.equal(item?.kind, 'Create', `${rel}：本机没有就不该变成 Conflict`);
    assert.equal(item?.severity, 'info');
    assert.equal(item?.conflict, undefined);
  }
  const created = await adapter.applyItem(emptyPlan.find((i) => i.target?.ref === 'run.cmd')!, emptyCtx);
  assert.equal(created.ok, true, 'Create 的危险目标无需决策即可写入（没有可选的边）');
  assert.equal(await target.fs.exists('run.cmd'), true);

  // ② 本机已有且内容不同 ⇒ Conflict + severity:'error'，描述点名「影响启动或会被执行」
  const occupied = makeContext('win32', HOME);
  for (const { rel } of files) await occupied.fs.writeFile(rel, bytes('local\n'));
  const ctx = makeImportContext(occupied, new Map([['extras', section]]));
  const plan = await adapter.analyzeImport(section, ctx);
  for (const rel of dangerous) {
    const item = plan.find((i) => i.target?.ref === rel);
    assert.equal(item?.kind, 'Conflict', `${rel}：覆盖本机已存在的危险文件必须让人选边`);
    assert.equal(item?.severity, 'error', `${rel}：占 severity:'error'（顶部整批需显式 includePerItem 才覆盖）`);
    assert.equal(item?.description, ctx.msg('core.extras.dangerousTarget', { path: rel }), `${rel}：文案必须点名是哪份文件`);
    assert.deepEqual(item?.target, { adapter: 'extras', ref: rel });
    assert.equal(item?.conflict, undefined, `${rel}：计划阶段不带决议，等用户选`);
  }

  // 没有 scripts 的插件清单只是普通文件：误判成危险会让「装个纯插件」变成需要逐项确认
  const plain = plan.find((i) => i.target?.ref === 'plugins/bar/package.json');
  assert.equal(plain?.severity, 'warning', '普通冲突不进危险组，也不占 error 位');
});

test('危险目标写侧闸门：未逐项 useImported 一律不写（全局 replace 产出的 Update 也不算许可）', async () => {
  const target = makeContext('win32', HOME);
  const adapter = new ExtrasAdapter();
  const importedText: Record<string, string> = {
    'run.cmd': 'echo imported\n',
    'cordis.patch.yml': '- id: imported\n',
  };
  const section = filesSection(Object.entries(importedText).map(([rel, text]) => ({ rel, text })));
  for (const rel of Object.keys(importedText)) await target.fs.writeFile(rel, bytes('local\n'));
  const ctx = makeImportContext(target, new Map([['extras', section]]));
  const plan = await adapter.analyzeImport(section, ctx);
  assert.deepEqual(plan.map((i) => i.severity), ['error', 'error'], '前置：两项都必须是要选边的危险目标');

  for (const rel of Object.keys(importedText)) {
    // ① 计划原样（conflict 未定）⇒ 不写，回「未逐项确认」而不是假装成功
    const undecided = await adapter.applyItem(itemFor(rel, { severity: 'error' }), ctx);
    assert.equal(undecided.ok, true);
    assert.equal(undecided.warning, true);
    assert.equal(undecided.message, ctx.msg('core.extras.needsConfirm', { path: rel }));
    assert.equal(new TextDecoder().decode(await target.fs.readFile(rel)), 'local\n', `${rel}：未确认不得改动`);

    // ② 全局 strategy:'replace' 产出的 Update（core/conflict-decisions.ts：无 conflict 对象）
    //    过去被 overwriteRequested 的 `kind === 'Update'` 分支放行 ⇒ 静默写掉 boot-critical 文件
    const replaced = await adapter.applyItem(itemFor(rel, { kind: 'Update', severity: 'info' }), ctx);
    assert.equal(replaced.ok, true);
    assert.equal(replaced.message, ctx.msg('core.extras.needsConfirm', { path: rel }));
    assert.equal(new TextDecoder().decode(await target.fs.readFile(rel)), 'local\n', `${rel}：replace 不得隐式放行`);

    // ③ 逐项 useImported（decidedBy:'item'）才写
    const confirmed = await adapter.applyItem(itemFor(rel, {
      kind: 'Update',
      conflict: { itemId: `extras:${rel}`, resolution: 'useImported', decidedBy: 'item' },
    }), ctx);
    assert.equal(confirmed.ok, true);
    assert.equal(confirmed.warning, undefined);
    assert.equal(new TextDecoder().decode(await target.fs.readFile(rel)), importedText[rel]);
  }
});

test('敏感文件优先级：精确 `.env` / 私钥连二次确认的机会都不给（Error，不是 Conflict）', async () => {
  const target = makeContext('win32', HOME);
  const adapter = new ExtrasAdapter();
  const section = filesSection([
    { rel: '.env', text: 'A=1\n' },
    { rel: 'keys/server.pem', text: '-----BEGIN-----\n' },
  ]);
  const ctx = makeImportContext(target, new Map([['extras', section]]));
  const plan = await adapter.analyzeImport(section, ctx);

  for (const rel of ['.env', 'keys/server.pem']) {
    const item = plan.find((i) => i.target?.ref === rel);
    assert.equal(item?.kind, 'Error', `${rel}：敏感文件永不可写，不能出现「确认后可写」的入口`);
    assert.equal(item?.severity, 'error');
    assert.equal(item?.conflict, undefined);
    // 写侧独立再判一次：即便调用方硬造一个 useImported 的裁决，也写不进去
    const forced = await adapter.applyItem(itemFor(rel, {
      kind: 'Update',
      conflict: { itemId: `extras:${rel}`, resolution: 'useImported', decidedBy: 'item' },
    }), ctx);
    assert.equal(forced.ok, false, `${rel}：写侧必须独立拒绝（不能只靠计划侧定性）`);
    assert.equal(await target.fs.exists(rel), false);
  }
});

test('三分法 ③普通条目：Create 且 target 是裸 home 相对路径（不带 extras: 前缀）', async () => {
  const target = makeContext('win32', HOME);
  const adapter = new ExtrasAdapter();
  const section = filesSection([{ rel: 'notes/a.md', text: 'hello' }]);
  const ctx = makeImportContext(target, new Map([['extras', section]]));
  const plan = await adapter.analyzeImport(section, ctx);

  const item = plan.find((i) => i.target?.ref === 'notes/a.md');
  assert.ok(item !== undefined);
  assert.equal(item!.kind, 'Create');
  assert.equal(item!.severity, 'info');
  // 逐字 deepEqual：`backup.ts` 用 path.join(homeDir, FILE_BASES[adapter] ?? '', ref)，
  // FILE_BASES.extras === '' ⇒ ref 必须是**裸** home 相对路径。带 `extras:` 前缀就会写到
  // $DSH_HOME/extras:notes/a.md 去（而且 exists() 也查错地方）。
  assert.deepEqual(item!.target, { adapter: 'extras', ref: 'notes/a.md' });
  assert.equal(item!.target!.ref.includes('extras:'), false, 'target.ref 不得带 adapter 前缀');
  assert.equal(item!.id, 'extras:notes/a.md', 'id 带前缀（与其它分区一致），但 target.ref 不带');
});

test('已存在且未决议：缺省 skip（不覆盖用户文件），覆盖写入必须走 useImported', async () => {
  const target = makeContext('win32', HOME);
  const adapter = new ExtrasAdapter();
  const section = filesSection([{ rel: 'notes.txt', text: 'imported' }]);
  await target.fs.writeFile('notes.txt', bytes('local'));
  const ctx = makeImportContext(target, new Map([['extras', section]]));

  // 基类已经给出 Conflict（内容不同），写侧再守一道：缺省不覆盖
  const plan = await adapter.analyzeImport(section, ctx);
  const conflict = plan.find((i) => i.target?.ref === 'notes.txt');
  assert.equal(conflict?.kind, 'Conflict');
  const skipped = await adapter.applyItem(itemFor('notes.txt'), ctx);
  assert.equal(skipped.ok, true);
  assert.equal(skipped.warning, true);
  assert.equal(skipped.message, ctx.msg('core.extras.existingSkipped', { path: 'notes.txt' }));
  assert.equal(new TextDecoder().decode(await target.fs.readFile('notes.txt')), 'local', '缺省不覆盖既有文件');

  // 同内容：无需写，但要如实说「一样」（不是 silently skip）
  await target.fs.writeFile('same.txt', bytes('imported'));
  const sameSection = filesSection([{ rel: 'same.txt', text: 'imported' }]);
  const sameCtx = makeImportContext(target, new Map([['extras', sameSection]]));
  const same = await adapter.applyItem(itemFor('same.txt'), sameCtx);
  assert.equal(same.ok, true);
  assert.equal(same.message, sameCtx.msg('core.extras.sameContent', { path: 'same.txt' }));

  // 逐项确认后才写
  const confirmed = await adapter.applyItem(itemFor('notes.txt', {
    kind: 'Update',
    conflict: { itemId: 'extras:notes.txt', resolution: 'useImported', decidedBy: 'item' },
  }), ctx);
  assert.equal(confirmed.ok, true);
  assert.equal(new TextDecoder().decode(await target.fs.readFile('notes.txt')), 'imported');
});

test('写失败：errno 归一后如实失败（绝不静默成功），未知错误也有条可读文案', async () => {
  const files = (): FilesSection => filesSection([{ rel: 'notes.txt', text: 'x' }]);

  const run = async (thrown: unknown): Promise<ApplyResult> => {
    const target = makeContext('win32', HOME);
    const adapter = new ExtrasAdapter();
    const section = files();
    const ctx = makeImportContext(target, new Map([['extras', section]]));
    // 故障注入只在门面上：写侧只经 ctx.fs.writeFile，没有第二条写路径可绕
    target.fs.writeFile = async () => { throw thrown; };
    return adapter.applyItem(itemFor('notes.txt'), ctx);
  };

  const denied = await run(Object.assign(new Error('denied'), { code: 'EACCES' }));
  assert.equal(denied.ok, false, 'EACCES 绝不当成功');
  assert.equal(denied.message, engineMsg('core.extras.writeDenied', { path: 'notes.txt', code: 'EACCES' }));

  // 门面错误形状不统一：只有 message 里带码的也要认出来（双保险）
  const fromMessage = await run(new Error('EROFS: read-only file system'));
  assert.equal(fromMessage.ok, false);
  assert.equal(fromMessage.message, engineMsg('core.extras.writeDenied', { path: 'notes.txt', code: 'EROFS' }));

  // 其它已知码：带码上报，仍然是失败
  const noSpace = await run(Object.assign(new Error('x'), { code: 'ENOSPC' }));
  assert.equal(noSpace.ok, false);

  // 判不出码：独立文案，不是「成功」也不是「未知」被吞掉
  const unknown = await run(new Error('boom'));
  assert.equal(unknown.ok, false);
  assert.equal(unknown.message, engineMsg('core.extras.writeFailedUnknown', { path: 'notes.txt' }));
});

test('启动关键文件（settings.yaml / cordis.patch.yml）写成功必须报 needsRestart（raw 写绕过 revision 通道）', async () => {
  const target = makeContext('win32', HOME);
  const adapter = new ExtrasAdapter();
  const section = filesSection([{ rel: 'settings.yaml', text: 'a: 1\n' }]);
  const ctx = makeImportContext(target, new Map([['extras', section]]));
  const confirmed = itemFor('settings.yaml', {
    kind: 'Update',
    conflict: { itemId: 'extras:settings.yaml', resolution: 'useImported', decidedBy: 'item' },
  });
  const result = await adapter.applyItem(confirmed, ctx);
  assert.equal(result.ok, true);
  assert.equal(result.needsRestart, true, '原样写启动关键文件后必须重启才生效');
  assert.equal(new TextDecoder().decode(await target.fs.readFile('settings.yaml')), 'a: 1\n');
});

test('预览记忆：TTL 内重复 preview 不再走盘，export 前主动清空（不拿旧体积下预算）', async () => {
  const { ctx, adapter, io } = await makeExtras({ 'notes.txt': 'hello' });
  const first = await adapter.preview(ctx, { includeSecrets: false });
  const callsAfterFirst = io.readdirCalls.length;
  assert.ok(callsAfterFirst > 0);

  // 第二次：记忆命中 ⇒ 零 readdir（本机 56,863 个文件，这一下省掉整棵树）
  const second = await adapter.preview(ctx, { includeSecrets: false });
  assert.equal(io.readdirCalls.length, callsAfterFirst, 'TTL 内不应再遍历 home');
  assert.deepEqual(second.items, first.items);

  // 勾选面变了 ⇒ 键变 ⇒ 必须重算（否则窄集合的结果会被复用给宽集合）
  await adapter.preview(ctx, { includeSecrets: false, includeItems: { extras: ['extras:notes.txt'] } });
  assert.ok(io.readdirCalls.length > callsAfterFirst, 'includeItems 指纹进入记忆键');

  // export 必须现算并清空记忆：预算是「这次要写盘」的账，不能踩上一次的缓存
  const before = io.readdirCalls.length;
  await adapter.export(ctx, { includeSecrets: false });
  assert.ok(io.readdirCalls.length > before, 'export 一律现算');
  const afterExport = io.readdirCalls.length;
  await adapter.preview(ctx, { includeSecrets: false });
  assert.ok(io.readdirCalls.length > afterExport, 'export 已清空记忆，下一次 preview 重新遍历');
});

test('预览记忆：超 TTL 自动失效（不把过期体积一直当现值）', async () => {
  const { ctx, adapter, io } = await makeExtras({ 'notes.txt': 'hello' });
  const clock = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    await adapter.preview(ctx, { includeSecrets: false });
    const calls = io.readdirCalls.length;
    // TTL = 30 s（见 EXTRAS_PREVIEW_MEMO_MS 注释：3 s 时用户「切页再回来」基本必然过期）
    now += 30_001;
    await adapter.preview(ctx, { includeSecrets: false });
    assert.ok(io.readdirCalls.length > calls, '超过 TTL 必须重算');
  } finally {
    Date.now = clock;
  }
});

/* ------------------------------------- H1/H2：大小写折叠 + 写侧只认逐项决议（2026-11-28） */

/**
 * 把 MemFs 包成 Windows/macOS 的「大小写不敏感」语义（H1 回归必需）。
 *
 * 为什么需要：`MemFs` 是精确字符串键（大小写敏感），而 NTFS/APFS 上 `Settings.JSON` 与
 * `settings.json` 是**同一个文件**（写入沿用已有名字，`readdir` 的名字也不变）。不模拟这一点，
 * `extras/Settings.JSON` 用例在测试里会退化成「目标不存在 ⇒ Create」，根本走不到危险目标闸门 ——
 * 那正是 H1 得以潜伏的原因。
 */
function makeCaseInsensitive(fs: MemFs): void {
  const resolve = (p: string): string => {
    const key = normalizePath(p.startsWith(fs.homeDir) ? p : `${fs.homeDir}/${p}`);
    if (fs.files.has(key)) return key;
    const lower = key.toLowerCase();
    for (const candidate of fs.files.keys()) {
      if (candidate.toLowerCase() === lower) return candidate;
    }
    return key;
  };
  const readFile = fs.readFile.bind(fs);
  const writeFile = fs.writeFile.bind(fs);
  fs.readFile = async (p: string) => readFile(resolve(p));
  fs.writeFile = async (p: string, data: Uint8Array) => writeFile(resolve(p), data);
  fs.exists = async (p: string) => {
    const key = resolve(p);
    if (fs.files.has(key)) return true;
    const prefix = `${key}/`.toLowerCase();
    return [...fs.files.keys()].some((candidate) => candidate.toLowerCase().startsWith(prefix));
  };
}

test('H1 大小写变体不得绕过危险目标识别：extras/Settings.JSON 覆盖本机 settings.json 必须逐项确认', async () => {
  const target = makeContext('win32', HOME);
  makeCaseInsensitive(target.fs);
  const adapter = new ExtrasAdapter();
  const section = filesSection([{ rel: 'Settings.JSON', text: '{"imported":true}\n' }]);
  await target.fs.writeFile('settings.json', bytes('{"local":true}\n'));
  const ctx = makeImportContext(target, new Map([['extras', section]]));

  const plan = await adapter.analyzeImport(section, ctx);
  const item = plan.find((i) => i.target?.ref === 'Settings.JSON');
  assert.ok(item !== undefined, '前置：包内条目必须参与比对');
  assert.equal(item!.kind, 'Conflict', '本机已有同义文件 ⇒ 必须让人选边');
  assert.equal(item!.severity, 'error', '折叠后是启动关键文件，占 error 位（H1：此前被判成普通 warning）');
  assert.equal(item!.description, ctx.msg('core.extras.dangerousTarget', { path: 'Settings.JSON' }));
  assert.equal(item!.conflict, undefined, '计划阶段不带决议');

  // 未逐项决议 ⇒ 盘面一个字节都不动，且如实回「未获确认」（不是 ok 的假成功）
  const undecided = await adapter.applyItem(item!, ctx);
  assert.equal(undecided.ok, true);
  assert.equal(undecided.warning, true);
  assert.equal(undecided.message, ctx.msg('core.extras.needsConfirm', { path: 'Settings.JSON' }));
  assert.equal(new TextDecoder().decode(await target.fs.readFile('settings.json')), '{"local":true}\n');
  assert.equal(await target.fs.exists('Settings.JSON'), true, '折叠后仍是同一份文件');

  // 逐项 useImported（decidedBy:'item'）才写；needsRestart 同样按折叠口径判定
  const confirmed = await adapter.applyItem(itemFor('Settings.JSON', {
    kind: 'Update',
    conflict: { itemId: 'extras:Settings.JSON', resolution: 'useImported', decidedBy: 'item' },
  }), ctx);
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.warning, undefined);
  assert.equal(confirmed.needsRestart, true, 'settings.json 属裸写三件套 ⇒ 需重启');
  assert.equal(new TextDecoder().decode(await target.fs.readFile('settings.json')), '{"imported":true}\n');
  assert.equal(await target.fs.exists('Settings.JSON'), true, '写入沿用已有文件名（NTFS 语义）');
});

test('H2 写侧只认逐项决议：decidedBy:section 的 useImported 不写，逐项的才写', async () => {
  const target = makeContext('win32', HOME);
  makeCaseInsensitive(target.fs);
  const adapter = new ExtrasAdapter();
  const section = filesSection([{ rel: 'settings.json', text: '{"imported":true}\n' }]);
  await target.fs.writeFile('settings.json', bytes('{"local":true}\n'));
  const ctx = makeImportContext(target, new Map([['extras', section]]));

  // 分区级决议（同步侧的 decidedBy:'section'）：plugins 侧一直不放行，extras 侧此前放行 ⇒ 与 H1 叠加即静默覆盖
  const sectionLevel = await adapter.applyItem(itemFor('settings.json', {
    kind: 'Update',
    conflict: { itemId: 'extras:settings.json', resolution: 'useImported', decidedBy: 'section' },
  }), ctx);
  assert.equal(sectionLevel.ok, true);
  assert.equal(sectionLevel.warning, true);
  assert.equal(sectionLevel.message, ctx.msg('core.extras.needsConfirm', { path: 'settings.json' }));
  assert.equal(new TextDecoder().decode(await target.fs.readFile('settings.json')), '{"local":true}\n', '分区级决议不得写盘');

  const itemLevel = await adapter.applyItem(itemFor('settings.json', {
    kind: 'Update',
    conflict: { itemId: 'extras:settings.json', resolution: 'useImported', decidedBy: 'item' },
  }), ctx);
  assert.equal(itemLevel.ok, true);
  assert.equal(itemLevel.warning, undefined);
  assert.equal(new TextDecoder().decode(await target.fs.readFile('settings.json')), '{"imported":true}\n');
});

test('A 方案 · extras 让位：已是 pluginData 认领的顶层条目不再收录，但要留一条可见告警', async () => {
  const { ctx, adapter } = await makeExtras({
    'notes.txt': 'keep',
    'bot/state.json': '{"bots":[]}',
    'plugin-data/pkg/a.json': '{}',
  });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['notes.txt']);
  assert.ok(
    out.warnings.some((w) => w.includes('认领')),
    `让位必须留痕，实际：${JSON.stringify(out.warnings)}`,
  );
});
