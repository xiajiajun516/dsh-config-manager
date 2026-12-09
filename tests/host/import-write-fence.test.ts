/**
 * 导入写盘围栏必测 T1–T4（P0 / INV-FS-008，1b 波 2 · W3）。
 *
 * 为什么必须新建在 `tests/host/` 而不是塞进现有 6 个 `mkdtemp` 文件（台账 §11.1、B10）：
 * 那 6 个文件的写目标全是 `makeContext` 造出来的 `MemFs`（内存 Map），围栏在它上面**恒放行**——
 * 加进去等于加一个永绿断言。本文件把 `ctx.target.fs` 换成**真实门面**（`DshFileSystemFacade`），
 * 并且只断言 **outside 目录的真实文件系统状态**：MemFs 里根本没有「outside」这个概念，
 * 所以这条证据在桩环境里伪造不出来（是「确实绕开了桩」的独立证据，不是同一件事的重复）。
 *
 * 四条用例的分工（方案 §2 / 台账 §11.2）：
 *  - T1 目录链接（junction）：计划期合法 `Create`，写入被拒、home 外零文件。
 *  - T2 目标文件本身是 symlink：**必须直调 `adapter.applyItem`** —— 引擎不为 `Conflict` 项调
 *    `applyItem`，走 `executeImportPlan` 会被「不写」挡成假绿。
 *  - T3 大条目裸 fs 分支（`mkdir` / `copyFile` / `rename`，不经 atomic primitive）：同样被拒。
 *  - T4 plan→apply 之间的**真 TOCTOU**：`analyzeImport` 得到合法 `Create` 之后、写入之前
 *    才把目录换成链接。基线上这一格是敞开的（计划期判过、写入时不复查）⇒ 新用例在基线上
 *    必须**实际写出 PWNED 内容**才算真红；禁止用 T2 的形态（预先存在的链接）冒充。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { DshFileSystemFacade } from '../../src/index.ts';
import { SYMLINK_REJECTED_CODE } from '../../src/utils/atomic-write.ts';
import { SkillsAdapter } from '../../src/adapters/skills.ts';
import { writeImportFile } from '../../src/adapters/files/file-collection.ts';
import { makeContext, makeImportContext } from '../../src/adapters/test-helpers.ts';
import { sha256Hex } from '../../src/utils/hashing.ts';
import type { FilesSection } from '../../src/schema/types.ts';
import type { HostContext, ImportContext, PlanItem } from '../../src/core/types.ts';

/** 目录链接的创建形态：win32 只能 junction；POSIX 用 'dir'。 */
const DIR_LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';

interface Fixture {
  readonly dir: string;
  readonly home: string;
  readonly outside: string;
  /** 造 ImportContext（真实门面已顶掉 MemFs）；sections 按分区 id 收 */
  makeCtx(sections: FilesSection, target?: HostContext): ImportContext;
  readonly adapter: SkillsAdapter;
}

async function withFixture(fn: (f: Fixture) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-import-fence-'));
  try {
    const home = path.join(dir, 'home');
    const outside = path.join(dir, 'outside');
    await fs.mkdir(home, { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    const makeCtx = (section: FilesSection, preset?: HostContext): ImportContext => {
      const target = preset ?? makeContext(process.platform, home, 'web');
      // 真实门面顶掉 MemFs：围栏直读真实磁盘，桩上测不到（台账 §11.3）。
      target.fs = new DshFileSystemFacade(home) as unknown as typeof target.fs;
      return makeImportContext(target, new Map<string, unknown>([['skills', section]]));
    };
    await fn({ dir, home, outside, makeCtx, adapter: new SkillsAdapter() });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** 每一条用例开头的看门断言：跑的不是真实门面 ⇒ 本用例零判别力，直接失败而不是静默通过。 */
function assertRealFacade(ctx: ImportContext): void {
  assert.ok(ctx.target.fs instanceof DshFileSystemFacade,
    '本用例必须跑真实门面：MemFs 下围栏恒放行，用例会变成永绿断言');
}

function sectionOf(files: ReadonlyArray<readonly [string, string]>): FilesSection {
  return {
    version: 1,
    files: files.map(([relativePath, text]) => {
      const data = new Uint8Array(Buffer.from(text, 'utf8'));
      return { relativePath, data, contentHash: sha256Hex(data) };
    }),
  };
}

function linkDir(target: string, linkPath: string): void {
  symlinkSync(target, linkPath, DIR_LINK_TYPE);
}

function itemOf(items: PlanItem[], id: string): PlanItem {
  const found = items.find((i) => i.id === id);
  assert.ok(found !== undefined, `必须有计划项 ${id}（实际: ${items.map((i) => i.id).join(', ')}）`);
  return found;
}

/**
 * 把 outside 侧的真实状态打出来（红证/绿证都用它，不参与断言）。
 *
 * 为什么必须有：台账 §11.2/§2.4 要求「基线上必须**实际写出 PWNED 内容**才算真红」——
 * 只报 `exists=false` 的断言失败无法区分「写穿了」与「用例没打进窗口」。
 */
function observe(label: string, p: string): void {
  if (!existsSync(p)) {
    console.log(`[OBSERVE] ${label} exists=false`);
    return;
  }
  try {
    console.log(`[OBSERVE] ${label} exists=true content=${JSON.stringify(readFileSync(p, 'utf8').slice(0, 64))}`);
  } catch {
    console.log(`[OBSERVE] ${label} exists=true (非文本文件)`);
  }
}

test('T1 目录链接：计划项是合法 Create，写入被拒、home 外零写入', async () => {
  await withFixture(async ({ home, outside, makeCtx, adapter }) => {
    const section = sectionOf([['a.md', 'PWNED-BY-IMPORT']]);
    // home/skills 本身是链接（junction / dir symlink）：字符串前缀成立、真实落点在 home 外。
    linkDir(outside, path.join(home, 'skills'));
    const ctx = makeCtx(section);
    assertRealFacade(ctx);

    const items = await adapter.analyzeImport(section, ctx);
    const item = itemOf(items, 'skills:a.md');
    // 计划期必须是合法 Create —— 若靠 Error 项跳过，测的是「计划期阻断」，不是写入期围栏。
    assert.equal(item.kind, 'Create', '计划期判定必须是合法 Create（否则本用例测错了对象）');

    const r = await adapter.applyItem(item, ctx);

    observe('T1 outside/a.md', path.join(outside, 'a.md'));
    assert.equal(existsSync(path.join(outside, 'a.md')), false,
      '链接指向的 home 外目录不得出现被写入的文件');
    assert.equal(r.ok, false, '越界目标必须被拒（写入期围栏）');
  });
});

test('T2 目标文件本身是 symlink：直调 applyItem 必须被拒，链接目标字节不变', async () => {
  await withFixture(async ({ home, outside, makeCtx, adapter }) => {
    const victim = path.join(outside, 'victim.txt');
    await fs.writeFile(victim, 'ORIGINAL', 'utf8');
    const skillsDir = path.join(home, 'skills');
    await fs.mkdir(skillsDir, { recursive: true });
    const link = path.join(skillsDir, 'b.md');
    symlinkSync(victim, link, 'file');

    const section = sectionOf([['b.md', 'REWRITTEN-VIA-LINK']]);
    const ctx = makeCtx(section);
    assertRealFacade(ctx);

    const items = await adapter.analyzeImport(section, ctx);
    const item = itemOf(items, 'skills:b.md');
    // 读盘顺链接读到 victim 内容（ORIGINAL ≠ 包内 hash）⇒ 计划项是 Conflict。
    // 引擎不为 Conflict 项调 applyItem ⇒ **必须直调**，否则「不写」会被当成绿。
    assert.equal(item.kind, 'Conflict', '前提：顺链接读出 ORIGINAL，计划项必须是 Conflict');

    const r = await adapter.applyItem(item, ctx);

    assert.equal(readFileSync(victim, 'utf8'), 'ORIGINAL', '链接目标的字节不得被改写');
    assert.ok(lstatSync(link).isSymbolicLink(), '链接结构必须保持不变（不得被替换成普通文件）');
    assert.equal(r.ok, false, '目标本身是链接时必须被拒');
  });
});

test('T3 大条目裸 fs 分支（mkdir/copyFile/rename）：同样被拒，home 外零文件', async () => {
  await withFixture(async ({ dir, home, outside, makeCtx, adapter }) => {
    // 大条目旁路：内容已落临时文件，基类走 mkdir + copyFile + rename（不经 atomic primitive、无 fsync、无策略）。
    const externalPath = path.join(dir, 'external-c.bin');
    await fs.writeFile(externalPath, 'PWNED-BIN', 'utf8');
    linkDir(outside, path.join(home, 'skills'));

    const section: FilesSection = {
      version: 1,
      files: [{ relativePath: 'c.bin', data: new Uint8Array(0), contentHash: sha256Hex(new Uint8Array(0)) }],
    };
    const ctx = makeCtx(section);
    assertRealFacade(ctx);
    const withExternal: ImportContext = {
      ...ctx,
      externalEntries: new Map([['c.bin', { path: externalPath, size: 9 }]]),
    };

    const items = await adapter.analyzeImport(section, withExternal);
    const item = itemOf(items, 'skills:c.bin');
    assert.equal(item.kind, 'Create', '前提：home/skills 是链接且目标不存在 ⇒ 合法 Create');

    const r = await adapter.applyItem(item, withExternal);

    observe('T3 outside/c.bin', path.join(outside, 'c.bin'));
    assert.equal(existsSync(path.join(outside, 'c.bin')), false,
      '裸 fs 分支同样不得把文件复制到链接指向的 home 外目录');
    assert.equal(r.ok, false, '裸 fs 分支必须被同一道围栏拒绝');
  });
});

test('T4 plan→apply 真 TOCTOU：计划期 Create 合法，写入前换成链接 ⇒ 写入被拒、home 外零新文件', async () => {
  await withFixture(async ({ home, outside, makeCtx, adapter }) => {
    // ① 真 home、真目录、无链接 —— 计划期看到的是一个完全正常的目标。
    const skillsDir = path.join(home, 'skills');
    await fs.mkdir(skillsDir, { recursive: true });

    const section = sectionOf([['a.md', 'PWNED-BY-TOCTOU']]);
    const ctx = makeCtx(section);
    assertRealFacade(ctx);

    const items = await adapter.analyzeImport(section, ctx);
    const item = itemOf(items, 'skills:a.md');
    // ② 计划项在计划期合法：这是「窗口确实存在」的证据，也是与 T2（预先存在的链接）的判别点。
    assert.equal(item.kind, 'Create', 'T4 的前提：计划期必须是合法 Create（不是 Conflict/Error）');
    assert.equal(existsSync(path.join(outside, 'a.md')), false, '前提：写入前 outside 必须为空');

    // ③ 计划生成之后、写入之前，把目标目录换成指向 home 外的链接（真 TOCTOU）。
    rmSync(skillsDir, { recursive: true, force: true });
    linkDir(outside, skillsDir);

    // ④ 再写：执行前复查必须发现目标已被换掉。
    const r = await adapter.applyItem(item, ctx);

    observe('T4 outside/a.md', path.join(outside, 'a.md'));
    assert.equal(existsSync(path.join(outside, 'a.md')), false,
      'TOCTOU 窗口内不得写穿（基线上这一格是敞开的：计划期判过、写入时不复查）');
    assert.equal(r.ok, false, '判定后目标被替换 ⇒ 写入必须被拒');
  });
});

/**
 * T5 是「N 失败 / M 已写」两个数的**数据来源**证明（方案 §0.5 的硬要求）。
 *
 * 报告聚合在引擎侧（`ExecutedItem.status` 的 `failed`/`done`，归 `计划期阻断`），本用例只证
 * 适配器层**逐项**给出了这两个数所需的信息，且一项被拒**不会**把同批其余项一起带走
 * （A′ 语义：该项 failed、其余照写）。光有两数而没有这一条，「其余照写」就只是口头承诺。
 */
test('T5 同一批里一项越界被拒、另一项照写：逐项结果可分别计数（N 失败 / M 已写）', async () => {
  await withFixture(async ({ home, outside, makeCtx, adapter }) => {
    const skillsDir = path.join(home, 'skills');
    await fs.mkdir(skillsDir, { recursive: true });
    // 只有子目录 evil 是链接：同批里既有越界项，也有完全正常的项。
    linkDir(outside, path.join(skillsDir, 'evil'));

    const section = sectionOf([
      ['good.md', 'GOOD-CONTENT'],
      ['evil/x.md', 'PWNED-MIXED'],
    ]);
    const ctx = makeCtx(section);
    assertRealFacade(ctx);

    const items = await adapter.analyzeImport(section, ctx);
    const good = itemOf(items, 'skills:good.md');
    const evil = itemOf(items, 'skills:evil/x.md');
    assert.equal(good.kind, 'Create');
    assert.equal(evil.kind, 'Create', '越界项在计划期同样是合法 Create（围栏管的是写入期）');

    const goodResult = await adapter.applyItem(good, ctx);
    const evilResult = await adapter.applyItem(evil, ctx);

    observe('T5 outside/x.md', path.join(outside, 'x.md'));
    observe('T5 home/skills/good.md', path.join(skillsDir, 'good.md'));

    assert.equal(evilResult.ok, false, '越界项必须被拒（失败计数 +1）');
    assert.equal(goodResult.ok, true, '同批的正常项必须照写（已写计数 +1，不得被连带回滚）');
    assert.equal(existsSync(path.join(outside, 'x.md')), false, '越界项仍然零写穿');
    assert.equal(readFileSync(path.join(skillsDir, 'good.md'), 'utf8'), 'GOOD-CONTENT', '正常项落盘内容正确');
  });
});

/**
 * T6 锁占用翻译必须**保留原始 errno `code`**（W2 建立的可分类能力不能在换写入口时丢掉）。
 *
 * 这里让桩只替换 `writeFile` 一个方法（读路径仍是真实门面，围栏照常跑），抛的是**真 errno 形状**
 * （`EPERM` + 系统调用文本），而不是伪造一个判定结果 —— 被测的是收口自己的 catch 分支：
 * 「文案改成能动作的人话」与「`code` 仍可分类」必须同时成立。
 *
 * 为什么覆盖不到真实句柄占用：win32 上要造一次真的 rename EPERM，需要一个进程长时间持有目标
 * 句柄（DSH 正在写会话日志那种），单测里既不稳定也不可重复。故此处只钉**翻译层的契约**。
 */
test('T6 锁占用：文案换成 busy 句，但原始 errno `code` 必须保留', async () => {
  await withFixture(async ({ home, makeCtx }) => {
    const ctx = makeCtx(sectionOf([]));
    const facade = ctx.target.fs as DshFileSystemFacade;
    assert.ok(facade instanceof DshFileSystemFacade, '前提：读路径仍是真实门面（围栏跑真磁盘）');
    const busy = Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    facade.writeFile = async () => {
      throw busy;
    };
    const relPath = 'skills/busy.md';
    const expectedMessage = ctx.msg('adapter.targetFileBusy', { path: relPath, reason: 'EPERM' });

    let thrown: unknown;
    try {
      await writeImportFile(ctx, { section: 'skills', root: home, target: relPath, data: new Uint8Array([1]) });
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown instanceof Error, '必须抛错，而不是静默成功');
    console.log(`[OBSERVE] T6 code=${JSON.stringify((thrown as { code?: string }).code)} message=${JSON.stringify(thrown.message)}`);
    assert.equal((thrown as { code?: string }).code, 'EPERM', '原始 errno 必须留在 code 上（调用方按 code 分类）');
    assert.equal(thrown.message, expectedMessage, '文案仍是 busy 那句人话（不得退回裸 errno）');
  });
});

test('W1-1 D14：DshFileSystemFacade.writeFile 支持 symlink:reject（目标为链接时拒绝且不写穿）', async () => {
  await withFixture(async ({ home, outside }) => {
    const victim = path.join(outside, 'victim.txt');
    await fs.writeFile(victim, 'SAFE-ORIGINAL', 'utf8');
    const skillsDir = path.join(home, 'skills');
    await fs.mkdir(skillsDir, { recursive: true });
    const link = path.join(skillsDir, 'link.txt');
    symlinkSync(victim, link, 'file');

    const facade = new DshFileSystemFacade(home);
    let thrown: unknown;
    try {
      await facade.writeFile(
        'skills/link.txt',
        new TextEncoder().encode('OVERWRITTEN'),
        { symlink: 'reject' },
      );
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown instanceof Error, '传 symlink:reject 时必须抛错拒绝');
    assert.equal((thrown as { code?: string }).code, SYMLINK_REJECTED_CODE, '错误码必须为 SYMLINK_REJECTED');
    assert.equal(readFileSync(victim, 'utf8'), 'SAFE-ORIGINAL', '外部目标文件不得被改写');
  });
});

test('W1-2 D14：writeImportFile 调 ctx.target.fs.writeFile 时透传 { symlink: reject }', async () => {
  await withFixture(async ({ home, makeCtx }) => {
    const skillsDir = path.join(home, 'skills');
    await fs.mkdir(skillsDir, { recursive: true });
    const ctx = makeCtx(sectionOf([]));
    const baseFs = ctx.target.fs;
    let seenOpts: unknown;
    ctx.target.fs = {
      ...baseFs,
      readFile: baseFs.readFile.bind(baseFs),
      writeFile: async (_relPath: string, _data: Uint8Array, opts?: unknown) => {
        seenOpts = opts;
      },
      exists: baseFs.exists.bind(baseFs),
      copy: baseFs.copy.bind(baseFs),
      remove: baseFs.remove.bind(baseFs),
      listRecursive: baseFs.listRecursive.bind(baseFs),
      mkdir: baseFs.mkdir.bind(baseFs),
    } as typeof ctx.target.fs;

    await writeImportFile(ctx, {
      section: 'skills',
      root: home,
      target: 'skills/ok.md',
      data: new TextEncoder().encode('ok'),
    });
    assert.deepEqual(seenOpts, { symlink: 'reject' }, '门面写盘必须把 symlink:reject 下沉给宿主原语');
  });
});
