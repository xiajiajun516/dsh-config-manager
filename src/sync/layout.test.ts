/**
 * m-sync-transport：散文件目录布局测试。
 * - writeSnapshotToDir / readSnapshotFromDir 往返（JSON 分区平铺 + 文件类分区目录）
 * - manifest.json 内容正确性
 * - 安全：路径穿越拒绝、不支持分区拒绝、缺 manifest 拒绝、缺文件拒绝
 * - 注入验证：内存 SnapshotFs 驱动同一逻辑
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { blobRefsFile, readSnapshotFromDir, writeSnapshotToDir, SNAPSHOT_KEEP_CONTENT, SNAPSHOT_KEEP_FILE, SNAPSHOT_MANIFEST_FILE, isSafeRelPath, listSnapshotFiles } from './layout.ts';
import { BLOB_SECTIONS } from './blob-store.ts';
import type { BlobSink } from './blob-store.ts';
import { createSnapshotFs } from './fs.ts';
import { hashSection } from './sync-state.ts';
import type { SnapshotFs } from './fs.ts';
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';
import type { SyncSnapshot } from './transport.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { engineMsg, setEngineLocale } from '../core/engine-locale.ts';

/** 测试用「明文快照」类型：sections 恒为普通分区 Record（layout 测试不涉及加密载荷）。 */
type PlainSnapshot = SyncSnapshot & { sections: Record<string, SectionData> };

function sampleSnapshot(): PlainSnapshot {
  return {
    id: 'snap-001',
    createdAt: '2026-08-16T12:00:00.000Z',
    manifest: {
      schemaVersion: 1,
      dshVersion: '1.2.3',
      platform: 'win32',
      sectionIds: ['settings', 'providers', 'skills', 'pluginFiles'],
      containsSecrets: false,
    },
    sections: {
      settings: { version: 1, namespaces: { general: { value: { theme: 'dark' }, revision: 1, secrets: [] } } },
      providers: { version: 1, providers: { deepseek: { route: '/v1' } } },
      skills: {
        version: 1,
        files: [
          { relativePath: 'coding.md', data: new TextEncoder().encode('# Coding\n'), contentHash: 'x' },
          { relativePath: 'nested/tool.md', data: new TextEncoder().encode('# Tool\n'), contentHash: 'y' },
        ],
      },
      pluginFiles: { version: 1, files: [{ relativePath: 'dsh-ssh/main.js', data: new TextEncoder().encode('module.exports = 1\n'), contentHash: 'z' }] },
    },
  };
}

function assertBytesEqual(actual: Uint8Array, expected: Uint8Array, msg?: string) {
  assert.equal(Buffer.from(actual).equals(Buffer.from(expected)), true, msg ?? `字节不一致: ${Buffer.from(expected).toString('utf8')}`);
}

test('isSafeRelPath: 拒绝穿越/绝对路径/反斜杠，接受常规相对路径', () => {
  assert.equal(isSafeRelPath('a/b/c.md'), true);
  assert.equal(isSafeRelPath('编码.md'), true);
  assert.equal(isSafeRelPath('../evil.md'), false);
  assert.equal(isSafeRelPath('a/../../evil.md'), false);
  assert.equal(isSafeRelPath('/abs/path.md'), false);
  assert.equal(isSafeRelPath('C:\\evil.md'), false);
  assert.equal(isSafeRelPath('a\\b.md'), false);
  assert.equal(isSafeRelPath(''), false);
  assert.equal(isSafeRelPath('.'), false);
});

test('writeSnapshotToDir + readSnapshotFromDir: 完整往返（JSON 平铺 + 文件目录）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-'));
  try {
    const snap = sampleSnapshot();
    const manifest = await writeSnapshotToDir(snap, tmp);

    // 布局：manifest.json + config/settings.json + ai/providers.json + custom/skills/… + plugin-files/…
    assert.equal(manifest.id, snap.id);
    assert.ok((await fs.stat(path.join(tmp, SNAPSHOT_MANIFEST_FILE))).isFile());
    assert.ok((await fs.stat(path.join(tmp, 'config', 'settings.json'))).isFile());
    assert.ok((await fs.stat(path.join(tmp, 'ai', 'providers.json'))).isFile());
    assert.equal((await fs.readFile(path.join(tmp, 'custom', 'skills', 'coding.md'), 'utf8')), '# Coding\n');
    assert.equal((await fs.readFile(path.join(tmp, 'custom', 'skills', 'nested', 'tool.md'), 'utf8')), '# Tool\n');
    assert.equal((await fs.readFile(path.join(tmp, 'plugin-files', 'dsh-ssh', 'main.js'), 'utf8')), 'module.exports = 1\n');

    const back = (await readSnapshotFromDir(tmp)) as unknown as PlainSnapshot;
    assert.equal(back.id, snap.id);
    assert.equal(back.createdAt, snap.createdAt);
    assert.deepEqual(back.manifest, snap.manifest);
    assert.deepEqual(back.sections['settings'], snap.sections['settings']);
    assert.deepEqual(back.sections['providers'], snap.sections['providers']);
    const skills = back.sections['skills'] as { files: { relativePath: string; data: Uint8Array; contentHash: string }[] };
    const skillsOrig = snap.sections['skills'] as { files: { relativePath: string; data: Uint8Array; contentHash: string }[] };
    assert.equal(skills.files.length, 2);
    assert.deepEqual(skills.files.map((f) => f.relativePath).sort(), ['coding.md', 'nested/tool.md']);
    assertBytesEqual(skills.files.find((f) => f.relativePath === 'coding.md')!.data, skillsOrig.files[0]!.data);
    // 读回内容 hash 与写入时 manifest 记录一致（完整性自洽）
    assert.equal(hashSection(back.sections['skills']!), manifest.sectionHashes['skills']);
    assert.equal(hashSection(back.sections['settings']!), manifest.sectionHashes['settings']);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('writeSnapshotToDir: manifest.sectionHashes 覆盖全部包含分区', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-hash-'));
  try {
    const snap = sampleSnapshot();
    const manifest = await writeSnapshotToDir(snap, tmp);
    assert.deepEqual(Object.keys(manifest.sectionHashes).sort(), ['pluginFiles', 'providers', 'settings', 'skills']);
    for (const [id, data] of Object.entries(snap.sections)) {
      assert.equal(manifest.sectionHashes[id as SectionId], hashSection(data));
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('writeSnapshotToDir: 空文件类分区也保留（目录存在 → 读回含空 files）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-empty-'));
  try {
    const snap = sampleSnapshot();
    snap.sections['skills'] = { version: 1, files: [] };
    await writeSnapshotToDir(snap, tmp);
    const back = (await readSnapshotFromDir(tmp)) as unknown as PlainSnapshot;
    assert.deepEqual(back.sections['skills'], { version: 1, files: [] });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('writeSnapshotToDir: 拒绝路径穿越的文件相对路径', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-evil-'));
  try {
    const snap = sampleSnapshot();
    snap.sections['skills'] = { version: 1, files: [{ relativePath: '../../evil.md', data: new TextEncoder().encode('x'), contentHash: '' }] };
    await assert.rejects(() => writeSnapshotToDir(snap, tmp), /非法路径|relativePath|路径/);
    // 绝对路径同样拒绝
    snap.sections['skills'] = { version: 1, files: [{ relativePath: 'C:\\evil.md', data: new TextEncoder().encode('x'), contentHash: '' }] };
    await assert.rejects(() => writeSnapshotToDir(snap, tmp));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('writeSnapshotToDir: 拒绝布局不支持的子分区（如 secrets）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-nosec-'));
  try {
    const snap = sampleSnapshot();
    (snap.sections as Record<string, unknown>)['secrets'] = { version: 1, values: [] };
    await assert.rejects(() => writeSnapshotToDir(snap, tmp), /不支持|secrets|布局/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 目录缺 manifest.json → 拒绝', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-nomani-'));
  try {
    await assert.rejects(() => readSnapshotFromDir(tmp), /manifest/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: manifest 声明了分区但文件缺失 → 拒绝（不静默降级）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-missing-'));
  try {
    await writeSnapshotToDir(sampleSnapshot(), tmp);
    await fs.rm(path.join(tmp, 'config', 'settings.json'));
    await assert.rejects(() => readSnapshotFromDir(tmp), /settings/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 过滤 git 占位文件（名+内容匹配），保留真实同名文件', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-keep-'));
  try {
    await writeSnapshotToDir(sampleSnapshot(), tmp);
    // 模拟 GitTransport.upload 的空分区占位：custom/skills/.gitkeep（占位内容）
    await fs.writeFile(path.join(tmp, 'custom', 'skills', SNAPSHOT_KEEP_FILE), SNAPSHOT_KEEP_CONTENT, 'utf8');
    // 真实同名文件（非占位内容）不得被吞：plugin-files/.gitkeep
    await fs.writeFile(path.join(tmp, 'plugin-files', SNAPSHOT_KEEP_FILE), 'real user file\n', 'utf8');

    const back = (await readSnapshotFromDir(tmp)) as unknown as PlainSnapshot;
    const skills = back.sections['skills'] as { files: { relativePath: string; data: Uint8Array }[] };
    assert.deepEqual(skills.files.map((f) => f.relativePath), ['coding.md', 'nested/tool.md'], '占位文件应从 files 中过滤');
    const pluginFiles = back.sections['pluginFiles'] as { files: { relativePath: string; data: Uint8Array }[] };
    assert.deepEqual(pluginFiles.files.map((f) => f.relativePath), [SNAPSHOT_KEEP_FILE, 'dsh-ssh/main.js'], '真实 .gitkeep（非占位内容）应保留');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: missingFileDir=empty → 文件分区目录缺失降级为空分区；默认仍抛错', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-empty-dir-'));
  try {
    const snap = sampleSnapshot();
    snap.sections['skills'] = { version: 1, files: [] };
    await writeSnapshotToDir(snap, tmp);
    // 模拟 git 远端：空目录未被跟踪 → 目录不存在（manifest 仍声明 skills）
    await fs.rm(path.join(tmp, 'custom', 'skills'), { recursive: true, force: true });

    // 默认（throw）：目录缺失 → 抛错（不静默降级）
    await assert.rejects(() => readSnapshotFromDir(tmp), /快照缺少文件分区目录 custom\/skills\/（skills）/);
    // git 通道语义（empty）：目录缺失 = 空文件分区
    const back = (await readSnapshotFromDir(tmp, createSnapshotFs(), { missingFileDir: 'empty' })) as unknown as PlainSnapshot;
    assert.deepEqual(back.sections['skills'], { version: 1, files: [] });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('注入验证：内存 SnapshotFs 驱动同一往返逻辑', async () => {
  const mem: Map<string, Uint8Array> = new Map();
  const snap = sampleSnapshot();
  const memFs: SnapshotFs = {
    async readFile(p) {
      const v = mem.get(p);
      if (!v) throw new Error(`ENOENT: ${p}`);
      return v;
    },
    async writeFile(p, d) { mem.set(p, new Uint8Array(d)); },
    async mkdir(p) { mem.set(p + '/.dir', new Uint8Array()); }, // 目录哨兵
    async readdir(p) {
      const prefix = p.endsWith('/') ? p : p + '/';
      const out = new Set<string>();
      for (const k of mem.keys()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (rest === '' || rest === '.dir') continue;
        out.add(rest.split('/')[0]!);
      }
      return [...out];
    },
    async isDir(p) {
      if (mem.has(p + '/.dir')) return true;
      for (const k of mem.keys()) if (k.startsWith(p + '/')) return true;
      return false;
    },
    async exists(p) { return mem.has(p) || mem.has(p + '/.dir'); },
    async remove(p) {
      const prefix = p.endsWith('/') ? p : p + '/';
      for (const k of [...mem.keys()]) if (k === p || k.startsWith(prefix)) mem.delete(k);
    },
  };
  const manifest = await writeSnapshotToDir(snap, 'snap/001', memFs);
  const back = await readSnapshotFromDir('snap/001', memFs);
  assert.equal(back.id, snap.id);
  const backPlain = back.sections as Partial<Record<SectionId, SectionData>>;
  const snapPlain = snap.sections as Partial<Record<SectionId, SectionData>>;
  assert.deepEqual(backPlain['settings'], snapPlain['settings']);
  const skills = backPlain['skills'] as { files: { relativePath: string; data: Uint8Array; contentHash: string }[] };
  assert.equal(skills.files.length, 2);
  assert.equal(hashSection(backPlain['skills']!), manifest.sectionHashes['skills']);
});

test('createSnapshotFs: 默认 node:fs 适配器可用（真实临时目录）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-adapter-'));
  try {
    const fsx = createSnapshotFs();
    await fsx.mkdir(path.join(tmp, 'a/b'));
    await fsx.writeFile(path.join(tmp, 'a/b/x.md'), new TextEncoder().encode('hi'));
    assert.equal(await fsx.exists(path.join(tmp, 'a/b/x.md')), true);
    assert.equal(await fsx.isDir(path.join(tmp, 'a/b')), true);
    assert.deepEqual(await fsx.readdir(path.join(tmp, 'a')), ['b']);
    assert.equal(new TextDecoder().decode(await fsx.readFile(path.join(tmp, 'a/b/x.md'))), 'hi');
    assert.deepEqual(await listSnapshotFiles(fsx, path.join(tmp, 'a')), ['b/x.md']);
    await fsx.remove(path.join(tmp, 'a'));
    assert.equal(await fsx.exists(path.join(tmp, 'a')), false);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------- P1-6：manifest 声明哈希 vs 读回内容（远端目录/外置引用被删 = 硬失败） ---------- */

/** 内存 blob 仓：本组用例只关心「引用在、字节在/不在」。 */
class LayoutMemBlobSink implements BlobSink {
  readonly blobs = new Map<string, Uint8Array>();
  async put(hash: string, bytes: Uint8Array): Promise<void> {
    if (!this.blobs.has(hash)) this.blobs.set(hash, new Uint8Array(bytes));
  }
  async get(hash: string): Promise<Uint8Array | null> {
    const v = this.blobs.get(hash);
    return v === undefined ? null : new Uint8Array(v);
  }
  async delete(hash: string): Promise<void> { this.blobs.delete(hash); }
  async list(): Promise<{ hash: string; mtimeMs: number }[]> {
    return [...this.blobs.keys()].map((hash) => ({ hash, mtimeMs: 0 }));
  }
}

function filesSectionOf(entries: [string, string][]): FilesSection {
  return {
    version: 1,
    files: entries.map(([relativePath, text]) => {
      const data = new Uint8Array(Buffer.from(text, 'utf8'));
      return { relativePath, data, contentHash: sha256Hex(data) };
    }),
  };
}

function sessionsSnapshot(): PlainSnapshot {
  return {
    id: 'snap-blob-001',
    createdAt: '2026-08-16T12:00:00.000Z',
    manifest: {
      schemaVersion: 1,
      dshVersion: '1.2.3',
      platform: 'win32',
      sectionIds: ['sessions'],
      containsSecrets: false,
    },
    sections: { sessions: filesSectionOf([['--p--/s1/session.jsonl.zstd', 'SESSION-BYTES']]) },
  };
}

test('readSnapshotFromDir: 声明有内容但文件分区目录缺失 → missingFileDir=empty 也硬失败（不再降级为空分区）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-hashmiss-'));
  try {
    await writeSnapshotToDir(sampleSnapshot(), tmp); // skills 含 2 个真实文件
    await fs.rm(path.join(tmp, 'custom', 'skills'), { recursive: true, force: true });
    await assert.rejects(
      () => readSnapshotFromDir(tmp, createSnapshotFs(), { missingFileDir: 'empty' }),
      /快照声明文件分区 custom\/skills\/（skills）有内容/,
      '目录被删且声明有内容 ⇒ 硬失败（否则空分区会被 merge/push 当事实回写）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 外置引用在但调用方未提供 blob 仓 → 仍抛 layoutBlobRefsNoSink（原错误不被新守卫遮蔽）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-noblobs-'));
  try {
    const fsx = createSnapshotFs();
    const sink = new LayoutMemBlobSink();
    await writeSnapshotToDir(sessionsSnapshot(), tmp, fsx, { blobs: sink, sections: BLOB_SECTIONS });
    assert.equal(await fsx.exists(path.join(tmp, blobRefsFile('sessions'))), true, '必须写外置引用文件');
    assert.equal(await fsx.exists(path.join(tmp, 'sessions')), false, '外置分区不建目录');
    await assert.rejects(
      () => readSnapshotFromDir(tmp, fsx),
      /快照的 sessions 分区是内容寻址外置形态/,
      '没有 sink ⇒ 硬失败（绝不降级为空分区）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 引用文件被清成空 blobRefs 但 manifest 声明非空哈希 → 硬失败', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-emptyrefs-'));
  try {
    const fsx = createSnapshotFs();
    const sink = new LayoutMemBlobSink();
    await writeSnapshotToDir(sessionsSnapshot(), tmp, fsx, { blobs: sink, sections: BLOB_SECTIONS });
    // 远端外置引用被清空（内容没了、引用文件还在）：读侧不得当成「用户把 sessions 清空了」
    await fs.writeFile(
      path.join(tmp, blobRefsFile('sessions')),
      JSON.stringify({ version: 1, blobRefs: [] }, null, 2),
      'utf8',
    );
    await assert.rejects(
      () => readSnapshotFromDir(tmp, fsx, { blobs: sink }),
      /快照声明文件分区 sessions\/（sessions）有内容/,
      '空 refs + 非空声明哈希 ⇒ 硬失败（空引用不会被静默当成空分区）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 默认模式目录缺失 → 仍抛 layoutFileSectionDirMissing（负向控制，行为未被合并）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-dirmissing-'));
  try {
    await writeSnapshotToDir(sampleSnapshot(), tmp);
    await fs.rm(path.join(tmp, 'custom', 'skills'), { recursive: true, force: true });
    await assert.rejects(
      () => readSnapshotFromDir(tmp),
      /快照缺少文件分区目录 custom\/skills\/（skills）/,
      '默认（throw）模式语义不变',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('目录：sync.layoutFileSectionHashMismatch zh 逐字、en 不含 CJK、{prefix}/{section} 均落位', () => {
  const cjk = /[\u2E80-\u2EFF\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF01-\uFF60\uFFE0-\uFFE6]/u;
  setEngineLocale('zh');
  try {
    assert.equal(
      engineMsg('sync.layoutFileSectionHashMismatch', { prefix: 'custom/skills/', section: 'skills' }),
      '快照声明文件分区 custom/skills/（skills）有内容，但读成空分区或读回内容与声明的 sectionHashes 不符（疑似远端目录或外置引用被删）',
      'zh 必须逐字，且参数落位',
    );
    setEngineLocale('en');
    const enMsg = engineMsg('sync.layoutFileSectionHashMismatch', { prefix: 'custom/skills/', section: 'skills' });
    assert.equal(cjk.test(enMsg), false, 'en 不得含 CJK');
    assert.match(enMsg, /custom\/skills\//, '{prefix} 必须落位');
    assert.match(enMsg, /skills/, '{section} 必须落位');
  } finally {
    setEngineLocale('zh');
  }
});

/* ---------- ADV-1：正常目录分支也要校验（半成品/被删/被清空的快照不得读成成功） ---------- */

const HASH_MISMATCH_SKILLS_ZH = /快照声明文件分区 custom\/skills\/（skills）有内容/;

/**
 * Windows 路径比较：`joinFs` 产出正斜杠、`path.join` 产出反斜杠。
 * 不归一就逐字比会让「有没有读过某路径」的断言恒真（AL-7 假绿）。
 */
function normPath(p: string): string {
  return p.replace(/\\/g, '/');
}

test('readSnapshotFromDir: 主分支目录存在但被清空 + 声明非空 → 硬失败（ADV-1）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-emptydir-'));
  try {
    await writeSnapshotToDir(sampleSnapshot(), tmp); // skills 含真实文件 ⇒ manifest 声明了非空哈希
    const dir = path.join(tmp, 'custom', 'skills');
    await fs.rm(dir, { recursive: true, force: true });
    await fs.mkdir(dir, { recursive: true }); // 目录在、内容没了（被清空 / 写到一半中断）
    await assert.rejects(
      () => readSnapshotFromDir(tmp, createSnapshotFs()),
      HASH_MISMATCH_SKILLS_ZH,
      '读回 0 条而声明非空 ⇒ 硬失败（默认模式也不得读成成功）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 主分支 1 个文件且与声明哈希相符 → 正常返回（正向，不误杀）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-onefile-'));
  try {
    const snap: PlainSnapshot = {
      id: 'snap-one-file',
      createdAt: '2026-08-16T12:00:00.000Z',
      manifest: {
        schemaVersion: 1,
        dshVersion: '1.2.3',
        platform: 'win32',
        sectionIds: ['skills'],
        containsSecrets: false,
      },
      sections: { skills: filesSectionOf([['keep.md', 'ONLY-FILE']]) },
    };
    const manifest = await writeSnapshotToDir(snap, tmp);
    const back = (await readSnapshotFromDir(tmp)) as unknown as PlainSnapshot;
    const skills = back.sections['skills'] as FilesSection;
    assert.equal(skills.files.length, 1, '正常快照不得被判死');
    assert.equal(skills.files[0]!.relativePath, 'keep.md');
    assert.equal(Buffer.from(skills.files[0]!.data).toString('utf8'), 'ONLY-FILE');
    assert.equal(hashSection(skills), manifest.sectionHashes['skills'], '读回哈希 == 声明哈希');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 主分支文件被逐个删光、目录仍在 → 硬失败（ADV-1）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-filesgone-'));
  try {
    await writeSnapshotToDir(sampleSnapshot(), tmp);
    const dir = path.join(tmp, 'custom', 'skills');
    for (const name of await fs.readdir(dir)) {
      await fs.rm(path.join(dir, name), { recursive: true, force: true });
    }
    assert.deepEqual(await fs.readdir(dir), [], '目录还在、文件全没了');
    await assert.rejects(
      () => readSnapshotFromDir(tmp, createSnapshotFs()),
      HASH_MISMATCH_SKILLS_ZH,
      '0 条 ≠ 声明非空 ⇒ 硬失败（被删的文件不许隐身）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------- ADV-3：分区里的符号链接必须 fail-closed（不许把快照外文件读进载荷） ---------- */

test('readSnapshotFromDir: 分区内符号链接 → 硬失败且绝不读取链接目标（ADV-3 桩判定，无需链接权限）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-symlink-stub-'));
  try {
    const real = createSnapshotFs();
    await writeSnapshotToDir(sampleSnapshot(), tmp, real);
    // 盘上放一份「链接目标」字节：判定为链接后必须一次都不读它
    const linkAbs = path.join(tmp, 'custom', 'skills', 'outside-link.md');
    await fs.writeFile(linkAbs, 'TOP-SECRET-OUTSIDE', 'utf8');
    const reads: string[] = [];
    const stub: SnapshotFs = {
      readFile: async (p) => {
        reads.push(p);
        return real.readFile(p);
      },
      writeFile: (p, d) => real.writeFile(p, d),
      mkdir: (p) => real.mkdir(p),
      readdir: (p) => real.readdir(p),
      isDir: (p) => real.isDir(p),
      exists: (p) => real.exists(p),
      remove: (p) => real.remove(p),
      isSymbolicLink: async (p) => normPath(p) === normPath(linkAbs), // 注入：该路径是符号链接
    };
    await assert.rejects(
      () => readSnapshotFromDir(tmp, stub),
      /快照文件分区 custom\/skills\/ 里含有符号链接 outside-link\.md/,
      '链接必须硬失败（静默跳过 = 内容缺失再次隐身）',
    );
    assert.equal(
      reads.some((p) => normPath(p) === normPath(linkAbs)),
      false,
      '链接目标绝不能进分区载荷',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 符号链接「目录」→ 硬失败且不 walk 进去（链接判定必须先于 isDir）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-symlink-dir-'));
  try {
    const real = createSnapshotFs();
    await writeSnapshotToDir(sampleSnapshot(), tmp, real);
    // 目录形状的条目：先按真目录造内容，再让桩把它判成链接（真链接目录在 Windows 需额外权限）
    const dirAbs = path.join(tmp, 'custom', 'skills', 'linked-dir');
    await fs.mkdir(dirAbs, { recursive: true });
    await fs.writeFile(path.join(dirAbs, 'deep.md'), 'OUTSIDE-DIR-BYTES', 'utf8');
    const reads: string[] = [];
    // AL-8：只观测 readFile 看不见「walk 进去」——walk 只 readdir 收名字，字节是之后才读的。
    const dirs: string[] = [];
    const stub: SnapshotFs = {
      readFile: async (p) => {
        reads.push(p);
        return real.readFile(p);
      },
      writeFile: (p, d) => real.writeFile(p, d),
      mkdir: (p) => real.mkdir(p),
      readdir: async (p) => {
        dirs.push(p);
        return real.readdir(p);
      },
      isDir: (p) => real.isDir(p),
      exists: (p) => real.exists(p),
      remove: (p) => real.remove(p),
      isSymbolicLink: async (p) => normPath(p) === normPath(dirAbs),
    };
    await assert.rejects(
      () => readSnapshotFromDir(tmp, stub),
      /快照文件分区 custom\/skills\/ 里含有符号链接 linked-dir/,
      '链接目录同样硬失败（不跟随、不展开）',
    );
    assert.equal(
      reads.some((p) => normPath(p).startsWith(`${normPath(dirAbs)}/`)),
      false,
      '链接目录下的文件一个都不能读（判定必须先于 isDir，否则先 walk 进去就把快照外内容读进来了）',
    );
    assert.equal(
      dirs.some((p) => {
        const n = normPath(p);
        return n === normPath(dirAbs) || n.startsWith(`${normPath(dirAbs)}/`);
      }),
      false,
      '链接目录（及其下任何子目录）从未被枚举过：判定必须先于 isDir，否则 walk 已 readdir 进去',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 分区只剩 .gitkeep 占位、声明非空 → 硬失败（占位不算内容）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-keeponly-'));
  try {
    await writeSnapshotToDir(sampleSnapshot(), tmp);
    const dir = path.join(tmp, 'custom', 'skills');
    for (const name of await fs.readdir(dir)) {
      await fs.rm(path.join(dir, name), { recursive: true, force: true });
    }
    // git 通道的真实盘面：内容没了、只剩占位文件（会被 isKeepFile 过滤成 0 条）
    await fs.writeFile(path.join(dir, SNAPSHOT_KEEP_FILE), SNAPSHOT_KEEP_CONTENT, 'utf8');
    await assert.rejects(
      () => readSnapshotFromDir(tmp, createSnapshotFs()),
      HASH_MISMATCH_SKILLS_ZH,
      '占位被过滤后剩 0 条 ⇒ 仍要与声明哈希比（占位不是内容）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('目录：sync.layoutSymlinkUnsupported zh 逐字、en 不含 CJK、{prefix}/{path} 均落位', () => {
  const cjk = /[\u2E80-\u2EFF\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF01-\uFF60\uFFE0-\uFFE6]/u;
  setEngineLocale('zh');
  try {
    assert.equal(
      engineMsg('sync.layoutSymlinkUnsupported', { prefix: 'custom/skills/', path: 'link.md' }),
      '快照文件分区 custom/skills/ 里含有符号链接 link.md：链接可能指向快照之外的文件，拒绝把它读进同步载荷',
      'zh 必须逐字，且参数落位',
    );
    setEngineLocale('en');
    const enMsg = engineMsg('sync.layoutSymlinkUnsupported', { prefix: 'custom/skills/', path: 'link.md' });
    assert.equal(cjk.test(enMsg), false, 'en 不得含 CJK');
    assert.match(enMsg, /custom\/skills\//, '{prefix} 必须落位');
    assert.match(enMsg, /link\.md/, '{path} 必须落位');
  } finally {
    setEngineLocale('zh');
  }
});

test('readSnapshotFromDir: 真实符号链接 → 硬失败（需 symlink 权限；无权限时打印原因并跳过断言）', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-symlink-real-'));
  const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-outside-'));
  try {
    await writeSnapshotToDir(sampleSnapshot(), tmp);
    const secret = path.join(outsideDir, 'outside.txt');
    await fs.writeFile(secret, 'TOP-SECRET-OUTSIDE', 'utf8');
    const linkAbs = path.join(tmp, 'custom', 'skills', 'link.md');
    try {
      await fs.symlink(secret, linkAbs, 'file');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? String(err);
      t.diagnostic(`跳过真链接断言：创建符号链接被拒（${code}）；桩用例已覆盖判定逻辑，真链接需开发者模式/管理员权限`);
      return;
    }
    await assert.rejects(
      () => readSnapshotFromDir(tmp, createSnapshotFs()),
      /快照文件分区 custom\/skills\/ 里含有符号链接 link\.md/,
      '真链接同样 fail-closed',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rm(outsideDir, { recursive: true, force: true });
  }
});

/* ---------- R2-1：链接判定必须覆盖「目录自身」（分区根 + 快照根）；只判子项会整层串味 ---------- */

/** 一套委托真实 fs 的桩（各用例只覆写自己关心的方法，避免用 spread 掩盖漏实现）。 */
function delegatingFs(real: SnapshotFs, readFile?: (p: string) => Promise<Uint8Array>): SnapshotFs {
  const base: SnapshotFs = {
    readFile: readFile ?? ((p) => real.readFile(p)),
    writeFile: (p, d) => real.writeFile(p, d),
    mkdir: (p) => real.mkdir(p),
    readdir: (p) => real.readdir(p),
    isDir: (p) => real.isDir(p),
    exists: (p) => real.exists(p),
    remove: (p) => real.remove(p),
  };
  // 可选能力按「真实实现有才委托」搬运：缺省即测试「能力缺失时的降级」（R3-1）
  const realPath = real.realPath;
  if (realPath !== undefined) base.realPath = (p) => realPath(p);
  return base;
}

test('readSnapshotFromDir: 分区根是链接 → 硬失败，且绝不读链接目标内容（R2-1 桩判定）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-sectionrootlink-'));
  try {
    const real = createSnapshotFs();
    await writeSnapshotToDir(sampleSnapshot(), tmp, real);
    // 目标目录故意不落在任何分区前缀下 ⇒ 对它的 readFile 只可能来自 custom/skills 的链接遍历。
    // 形状同对抗复现：sessions/ 换成指向 self/ 的 junction 后，读到的是另一分区的内容。
    const linkedTargetAbs = path.join(tmp, 'linked-target');
    const crossAbs = path.join(linkedTargetAbs, 'inside.txt');
    await fs.mkdir(linkedTargetAbs, { recursive: true });
    await fs.writeFile(crossAbs, 'CROSS-SECTION-SECRET', 'utf8');
    const skillsDirAbs = path.join(tmp, 'custom', 'skills');
    const reads: string[] = [];
    const stub: SnapshotFs = {
      ...delegatingFs(real, async (p) => {
        reads.push(p);
        return real.readFile(p);
      }),
      isSymbolicLink: async (p) => normPath(p) === normPath(skillsDirAbs), // 注入：整个分区根是链接
    };
    await assert.rejects(
      () => readSnapshotFromDir(tmp, stub),
      (err: unknown) => {
        assert.equal(
          (err as Error).message,
          '快照根目录 custom/skills/ 是链接（符号链接/junction）：可能指向另一份快照，拒绝读取',
          '分区根是链接 ⇒ 根键逐字命中、prefix 落位；不再渲染成「含有符号链接 .」那种分不清层级的文案',
        );
        return true;
      },
    );
    assert.equal(
      reads.some((p) => normPath(p) === normPath(crossAbs)),
      false,
      '链接目标（另一分区/快照外）的内容绝不能读进本分区',
    );
    assert.equal(
      reads.some((p) => normPath(p).startsWith(`${normPath(skillsDirAbs)}/`)),
      false,
      '判定必须在 walk 之前：分区根下一个文件都不许读',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 快照根是链接 → 硬失败，且 manifest 与任何分区都不读（R2-1 桩判定）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-snaprootlink-'));
  const other = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-snaprootother-'));
  try {
    const real = createSnapshotFs();
    await writeSnapshotToDir(sampleSnapshot(), tmp, real);
    // 另一份**合法**快照：每个分区的声明哈希与读回内容自洽 ⇒ 哈希校验救不了，只能靠 lstat。
    await writeSnapshotToDir(sampleSnapshot(), other, real);
    const reads: string[] = [];
    const stub: SnapshotFs = {
      ...delegatingFs(real, async (p) => {
        reads.push(p);
        return real.readFile(p);
      }),
      isSymbolicLink: async (p) => normPath(p) === normPath(tmp), // 注入：快照根是链接
    };
    await assert.rejects(
      () => readSnapshotFromDir(tmp, stub),
      (err: unknown) => {
        assert.equal(
          (err as Error).message,
          '快照根目录 . 是链接（符号链接/junction）：可能指向另一份快照，拒绝读取',
          '快照根是链接 ⇒ 根键逐字命中（prefix 用 "." 表示根本身），不再渲染成「含有符号链接 .」',
        );
        return true;
      },
    );
    assert.deepEqual(reads, [], '快照根不可信 ⇒ 一个字节都不许读（分区也不可能被返回）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rm(other, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 正常快照根 + 正常分区根 → 照常读回（R2-1 正向控制，不误杀）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-rootok-'));
  try {
    const real = createSnapshotFs();
    const manifest = await writeSnapshotToDir(sampleSnapshot(), tmp, real);
    const stub: SnapshotFs = {
      ...delegatingFs(real),
      isSymbolicLink: async (p) => (await fs.lstat(p)).isSymbolicLink(), // 真实答案：两处判定都是 false
    };
    const back = (await readSnapshotFromDir(tmp, stub)) as unknown as PlainSnapshot;
    const skills = back.sections['skills'] as FilesSection;
    assert.notEqual(skills.files.length, 0, '正常分区根不得被判死（误杀会让所有 pull 失败）');
    assert.equal(hashSection(skills), manifest.sectionHashes['skills'], '读回哈希 == 声明哈希');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 桩 fs 无 isSymbolicLink 能力 → 不抛、照旧读（R2-1 显式已知降级）', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-nosymlinkcap-'));
  const skillsDirAbs = path.join(tmp, 'custom', 'skills');
  try {
    const real = createSnapshotFs();
    const manifest = await writeSnapshotToDir(sampleSnapshot(), tmp, real);
    // 盘面造成「分区根是 junction → 另一个含单文件的目录」
    const targetAbs = path.join(tmp, 'alt-skills');
    await fs.mkdir(targetAbs, { recursive: true });
    await fs.writeFile(path.join(targetAbs, 'MARKER.md'), 'FROM-JUNCTION-TARGET', 'utf8');
    await fs.rm(skillsDirAbs, { recursive: true, force: true });
    try {
      await fs.symlink(targetAbs, skillsDirAbs, 'junction');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? String(err);
      t.diagnostic(`跳过 junction 构造（${code}）：无能力时的降级断言仍成立（不抛、照读）`);
      await fs.mkdir(skillsDirAbs, { recursive: true });
      await fs.writeFile(path.join(skillsDirAbs, 'MARKER.md'), 'FROM-JUNCTION-TARGET', 'utf8');
    }
    // 故意不含 isSymbolicLink（realPath 仍委托：链接目标 alt-skills 在快照根内，包含判定放行）
    const noCapability: SnapshotFs = delegatingFs(real);
    const back = (await readSnapshotFromDir(tmp, noCapability)) as unknown as PlainSnapshot;    const skills = back.sections['skills'] as FilesSection;
    assert.deepEqual(
      skills.files.map((f) => f.relativePath),
      ['MARKER.md'],
      '缺能力 ⇒ 照旧读（链接在的话就是跟随链接）',
    );
    assert.notEqual(
      hashSection(skills),
      manifest.sectionHashes['skills'],
      '已知降级可观察：内容与声明不符也不拦（有能力的 fs 已被上面用例拦死）',
    );
  } finally {
    try {
      await fs.unlink(skillsDirAbs); // junction 只摘链接，不进目标目录
    } catch {
      // 不是链接（回退分支）或已被移除：交给下面的整树清理
    }
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------- R3-1：中间层链接（真实路径包含判定）与根键文案 ---------- */

/** 只摘目录链接（不进入目标）；不存在或不是链接时静默跳过。 */
async function removeLinkOnly(p: string): Promise<void> {
  try {
    await fs.unlink(p);
  } catch {
    // 不是链接或已不存在：清理由调用方的整树 rm 负责
  }
}

test('目录：sync.layoutSymlinkUnsupportedRoot zh 逐字（分区根/快照根两层）、en 不含 CJK、无 {path}', () => {
  const cjk = /[\u2E80-\u2EFF\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF01-\uFF60\uFFE0-\uFFE6]/u;
  setEngineLocale('zh');
  try {
    assert.equal(
      engineMsg('sync.layoutSymlinkUnsupportedRoot', { prefix: 'custom/skills/' }),
      '快照根目录 custom/skills/ 是链接（符号链接/junction）：可能指向另一份快照，拒绝读取',
      '分区根层：prefix 落位，不出现「含有符号链接 .」这种分不清层级的文案',
    );
    assert.equal(
      engineMsg('sync.layoutSymlinkUnsupportedRoot', { prefix: '.' }),
      '快照根目录 . 是链接（符号链接/junction）：可能指向另一份快照，拒绝读取',
      '快照根层：prefix 用 "." 表示根本身',
    );
  } finally {
    setEngineLocale('en');
  }
  try {
    const enMsg = engineMsg('sync.layoutSymlinkUnsupportedRoot', { prefix: 'custom/skills/' });
    assert.match(enMsg, /custom\/skills\//, 'en 亦落位 prefix');
    assert.equal(cjk.test(enMsg), false, 'en 值不得含 CJK');
    assert.equal(enMsg.includes('{'), false, '所有参数都已替换（本键无 {path}）');
  } finally {
    setEngineLocale('zh');
  }
});

test('readSnapshotFromDir: 中间层目录被换成 junction（custom/ → 快照外）→ 根键硬失败，且不读快照外内容（R3-1 形状 A）', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-midlink-'));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-midlink-out-'));
  const customAbs = path.join(tmp, 'custom');
  try {
    const real = createSnapshotFs();
    await writeSnapshotToDir(sampleSnapshot(), tmp, real);
    // 快照外目录伪装成 custom：只放 skills/leak.txt。声明是 2 个文件 ⇒ 若被读进来就是 1 条非 0，
    // ADV-1 的「0 条 + 声明非空」窄口守卫拦不住 ⇒ 只有真实路径包含判定能拦（形状 A 的本质）。
    await fs.mkdir(path.join(outside, 'skills'), { recursive: true });
    await fs.writeFile(path.join(outside, 'skills', 'leak.txt'), 'TOP-SECRET-OUTSIDE', 'utf8');
    await fs.rm(customAbs, { recursive: true, force: true });
    try {
      await fs.symlink(outside, customAbs, 'junction');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? String(err);
      t.diagnostic(`跳过 junction 构造（${code}）：本机不支持目录链接，形状 A 断言未验证`);
      return;
    }
    const reads: string[] = [];
    const stub: SnapshotFs = {
      ...delegatingFs(real, async (p) => {
        reads.push(p);
        return real.readFile(p);
      }),
    };
    await assert.rejects(
      () => readSnapshotFromDir(tmp, stub),
      (err: unknown) => {
        assert.equal(
          (err as Error).message,
          '快照根目录 custom/skills/ 是链接（符号链接/junction）：可能指向另一份快照，拒绝读取',
          '中间层换向 ⇒ 根键逐字命中、prefix 落位（单段 lstat 判不出，只有真实路径包含判定能抓）',
        );
        return true;
      },
    );
    assert.equal(
      reads.some((p) => normPath(p).includes('/custom/')),
      false,
      '换向的分区一个字节都不许读（判定必须在 walk / readFile 之前）',
    );
    assert.equal(
      reads.some((p) => normPath(p).endsWith('/leak.txt')),
      false,
      '快照外内容绝不能进分区载荷',
    );
  } finally {
    await removeLinkOnly(customAbs);
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: custom/ 是普通目录 → 照常读回且哈希相符（R3-1 正向控制，不许误杀）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-midlinkok-'));
  try {
    const manifest = await writeSnapshotToDir(sampleSnapshot(), tmp, createSnapshotFs());
    const back = (await readSnapshotFromDir(tmp, createSnapshotFs())) as unknown as PlainSnapshot;
    const skills = back.sections['skills'] as FilesSection;
    assert.equal(skills.files.length, 2, '普通目录照旧读全');
    assert.equal(hashSection(skills), manifest.sectionHashes['skills'], '读回哈希 == 声明哈希（包含判定不得误杀）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 桩 fs 无 realPath 能力 → 退回单段判定，中间层换向不抛（R3-1 显式已知降级）', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-norealpath-'));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-norealpath-out-'));
  const customAbs = path.join(tmp, 'custom');
  try {
    const real = createSnapshotFs();
    const manifest = await writeSnapshotToDir(sampleSnapshot(), tmp, real);
    await fs.mkdir(path.join(outside, 'skills'), { recursive: true });
    await fs.writeFile(path.join(outside, 'skills', 'leak.txt'), 'TOP-SECRET-OUTSIDE', 'utf8');
    await fs.rm(customAbs, { recursive: true, force: true });
    try {
      await fs.symlink(outside, customAbs, 'junction');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? String(err);
      t.diagnostic(`跳过 junction 构造（${code}）：降级断言未验证`);
      return;
    }
    const isLink = real.isSymbolicLink;
    // 旧形状桩：只有 R3-1 之前的成员（无 realPath）⇒ 必须退回单段 isSymbolicLink 行为
    const noRealPath: SnapshotFs = {
      readFile: (p) => real.readFile(p),
      writeFile: (p, d) => real.writeFile(p, d),
      mkdir: (p) => real.mkdir(p),
      readdir: (p) => real.readdir(p),
      isDir: (p) => real.isDir(p),
      exists: (p) => real.exists(p),
      remove: (p) => real.remove(p),
      isSymbolicLink: async (p) => (isLink === undefined ? false : isLink(p)),
    };
    const back = (await readSnapshotFromDir(tmp, noRealPath)) as unknown as PlainSnapshot;
    const skills = back.sections['skills'] as FilesSection;
    assert.deepEqual(
      skills.files.map((f) => f.relativePath),
      ['leak.txt'],
      '已知降级可观察：无 realPath ⇒ 中间层换向不可见，读到的就是快照外文件',
    );
    assert.deepEqual(
      skills.files.map((f) => Buffer.from(f.data).toString('utf8')),
      ['TOP-SECRET-OUTSIDE'],
      '降级下确实读进快照外字节（有能力时上面用例已拦死）',
    );
    assert.notEqual(
      hashSection(skills),
      manifest.sectionHashes['skills'],
      '已知降级：文件数非 0 ⇒ ADV-1 窄口守卫也不拦（EOL 改写误杀顾虑的代价）',
    );
  } finally {
    await removeLinkOnly(customAbs);
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 真实 junction 作为快照根 → 根键硬失败（真实链接，非桩）', async (t) => {
  const host = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-realroot-'));
  const snap = path.join(host, 'snap');
  const linkRoot = path.join(host, 'snap-link');
  try {
    await fs.mkdir(snap, { recursive: true });
    await writeSnapshotToDir(sampleSnapshot(), snap, createSnapshotFs());
    try {
      await fs.symlink(snap, linkRoot, 'junction');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? String(err);
      t.diagnostic(`跳过真实 junction 构造（${code}）：本机不支持目录链接，快照根链接断言未验证`);
      return;
    }
    await assert.rejects(
      () => readSnapshotFromDir(linkRoot, createSnapshotFs()),
      (err: unknown) => {
        assert.equal(
          (err as Error).message,
          '快照根目录 . 是链接（符号链接/junction）：可能指向另一份快照，拒绝读取',
          '真实 junction 快照根 ⇒ 根键逐字命中（不靠桩）',
        );
        return true;
      },
    );
  } finally {
    await removeLinkOnly(linkRoot);
    await fs.rm(host, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 真实 junction 作为分区根（custom/skills → 快照外）→ 根键硬失败', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-realsecroot-'));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-realsecroot-out-'));
  const skillsAbs = path.join(tmp, 'custom', 'skills');
  try {
    await writeSnapshotToDir(sampleSnapshot(), tmp, createSnapshotFs());
    await fs.writeFile(path.join(outside, 'inside.txt'), 'CROSS-SECTION-SECRET', 'utf8');
    await fs.rm(skillsAbs, { recursive: true, force: true });
    try {
      await fs.symlink(outside, skillsAbs, 'junction');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? String(err);
      t.diagnostic(`跳过真实 junction 构造（${code}）：分区根链接断言未验证`);
      return;
    }
    await assert.rejects(
      () => readSnapshotFromDir(tmp, createSnapshotFs()),
      (err: unknown) => {
        assert.equal(
          (err as Error).message,
          '快照根目录 custom/skills/ 是链接（符号链接/junction）：可能指向另一份快照，拒绝读取',
          '真实分区根 junction ⇒ 根键 + 分区前缀（不靠桩）',
        );
        return true;
      },
    );
  } finally {
    await removeLinkOnly(skillsAbs);
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});

test('readSnapshotFromDir: 分区内部子目录仍是 junction → 子项判定照旧硬失败（R3-1 不回退既有防护）', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-subdir-'));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-layout-subdir-out-'));
  const subAbs = path.join(tmp, 'custom', 'skills', 'sub');
  try {
    await writeSnapshotToDir(sampleSnapshot(), tmp, createSnapshotFs());
    await fs.writeFile(path.join(outside, 'deep.txt'), 'OUTSIDE-SUBDIR-BYTES', 'utf8');
    try {
      await fs.symlink(outside, subAbs, 'junction');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? String(err);
      t.diagnostic(`跳过 junction 构造（${code}）：子目录链接断言未验证`);
      return;
    }
    await assert.rejects(
      () => readSnapshotFromDir(tmp, createSnapshotFs()),
      (err: unknown) => {
        assert.equal(
          (err as Error).message,
          '快照文件分区 custom/skills/ 里含有符号链接 sub：链接可能指向快照之外的文件，拒绝把它读进同步载荷',
          '分区内部子目录是链接 ⇒ 仍走子项键（根包含判定不替代子项判定）',
        );
        return true;
      },
    );
  } finally {
    await removeLinkOnly(subAbs);
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});
