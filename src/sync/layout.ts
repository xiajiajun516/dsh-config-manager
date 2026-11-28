/**
 * m-sync-transport：散文件目录布局。
 * 快照根目录 = manifest.json + 按 SECTION_JSON_PATHS 平铺的 JSON 分区
 *            + 按 SECTION_FILE_PREFIXES 的文件类分区目录（skills 等真实文件）。
 * 分区集合 / ZIP 路径表 / 文件类前缀一律来自 src/schema/section-registry.ts（唯一权威，不再抄写分区名；
 * t32 起本文件直接从注册表派生，不经 schema/config.ts 的中转再导出）。
 * 核心逻辑经 SnapshotFs 注入（默认 node:fs/promises）。
 */
import path from 'node:path';
import { engineMsg } from './messages.ts';
import { parseJsonSafe, stringifyJsonSafe } from '../utils/json.ts';
import { sha256Hex } from '../utils/hashing.ts';
import {
  filePrefixOf, jsonPathOf, SECTION_FILE_PREFIXES, SECTION_IDS, SECTION_JSON_PATHS,
} from '../schema/section-registry.ts';
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';
import { createSnapshotFs, joinFs } from './fs.ts';
import type { SnapshotFs } from './fs.ts';
import { BLOB_SECTIONS, isBlobRefsSection, isSafeRelPath, refsToSection, sectionToBlobRefs } from './blob-store.ts';
import type { BlobRefMismatchInfo, BlobSink } from './blob-store.ts';
import { CONTENT_ADDRESSED_SECTIONS } from './companion-sections.ts';
import { attachmentIdOfRelPath } from '../utils/attachment-refs.ts';
import { hashSection } from './sync-state.ts';
import type { SyncSnapshot } from './transport.ts';
import { isEncryptedSections } from './transport.ts';

export const SNAPSHOT_MANIFEST_FILE = 'manifest.json';

/**
 * 空文件类分区的 git 占位文件（git 不跟踪空目录）：
 * 上传方（GitTransport.upload）给 files 为空的文件类分区目录写入本占位文件，
 * 保证远端仓库保留该目录；读回时仅当「文件名 + 内容」同时匹配才过滤，
 * 避免吞掉用户真实同名文件。占位文件不参与 sectionHashes（基于传入数据计算）。
 * 注意：占位内容不得含换行 —— Windows core.autocrlf 会把 LF 转 CRLF，内容校验会失败。
 */
export const SNAPSHOT_KEEP_FILE = '.gitkeep';

/**
 * 内容寻址外置（P1-4）：文件类分区若走 blob 仓，快照目录里用本文件记录引用
 * （`<section>.blobs.json`），不再写 `<prefix>/**` 的字节。
 */
export const SNAPSHOT_BLOB_REFS_SUFFIX = '.blobs.json';
export function blobRefsFile(sid: SectionId): string {
  return `${sid}${SNAPSHOT_BLOB_REFS_SUFFIX}`;
}

/** 外置选项：**缺省不外置**（行为与改造前逐字节一致）；只有通道传了仓才启用。 */
export interface SnapshotBlobOptions {
  /** blob 仓（通道实现：git = 仓库内 blobs/ 目录；webdav = 远端集合） */
  blobs?: BlobSink;
  /** 允许外置的分区（缺省 BLOB_SECTIONS = sessions + attachments） */
  sections?: readonly SectionId[];
}
export const SNAPSHOT_KEEP_CONTENT = 'DSH Config Manager sync placeholder (keep empty section dir)';
const SNAPSHOT_KEEP_BYTES = new TextEncoder().encode(SNAPSHOT_KEEP_CONTENT);

function isKeepFile(rel: string, data: Uint8Array): boolean {
  if (rel !== SNAPSHOT_KEEP_FILE) return false;
  if (data.length !== SNAPSHOT_KEEP_BYTES.length) return false;
  for (let i = 0; i < data.length; i++) {
    if (data[i] !== SNAPSHOT_KEEP_BYTES[i]) return false;
  }
  return true;
}

/** 快照根目录下的 manifest.json 结构 */
export interface SnapshotDirManifest {
  id: string;
  createdAt: string; // ISO-8601 UTC
  manifest: SyncSnapshot['manifest'];
  /** 各分区内容 hash（写入时由 hashSection 计算） */
  sectionHashes: Partial<Record<SectionId, string>>;
}

/**
 * 布局支持的分区 = 有 JSON 载荷（jsonPathOf）或有文件类前缀（filePrefixOf）的分区；
 * secrets（payload.kind='none'，走独立加密容器）不在内。
 *
 * 从**注册表**派生（不再抄写分区名），且与历史表达式
 * `[...Object.keys(SECTION_JSON_PATHS), ...Object.keys(SECTION_FILE_PREFIXES)]` **逐项同序**
 * （JSON 分区在前、文件类在后，组内保持注册表 applyOrder）—— 键顺序是行为的一部分，
 * 派生式已按该顺序实测比对（t32）。成员判定（includes）本身与顺序无关，但保持一致以免误读。
 */
const LAYOUT_SECTION_IDS: readonly SectionId[] = [
  ...SECTION_IDS.filter((id) => jsonPathOf(id) !== null),
  ...SECTION_IDS.filter((id) => filePrefixOf(id) !== null),
];

/**
 * 文件相对路径安全检查：实现已下沉到 blob-store（读路径 `refsToSection` 也要用，放在这里
 * 会成环 —— 见 blob-store 的同名函数注释）。这里原样再导出，既有调用点与测试 import 不变。
 */
export { isSafeRelPath };

/**
 * 递归列出 dir 下的全部文件（相对 dir 的正斜杠路径，字典序）；目录不存在 → []。
 *
 * ADV-3：遇到**符号链接**一律硬失败（fail-closed）。`stat`/`readFile` 都跟随链接，被入侵的
 * 远端（git 通道 core.symlinks=true 时）可以放一个指向快照外文件的链接，把宿主文件读进内存
 * 快照、再经合并/上传流出。静默跳过不能接受——那就是内容缺失再次隐身。
 * 注入的 `SnapshotFs` 若没有 `isSymbolicLink`，此处无法防护（只能按旧行为继续）。
 *
 * R2-1：`dir` **自身**也要判一次链接。只判子项会漏掉整层——一个分区目录可以被换成指向
 * 另一个分区（或快照外目录）的 junction/目录链接，其下文件照样被读进本分区（分区串味）。
 * 根级别没有「条目名」可报，走专用根键 `sync.layoutSymlinkUnsupportedRoot`（只带 `prefix`），
 * 不编造绝对路径（跨机不可复现），也不渲染成「含有符号链接 .」那种分不清层级的文案。
 */
export async function listSnapshotFiles(
  fsx: SnapshotFs,
  dir: string,
  opts: { prefix?: string } = {},
): Promise<string[]> {
  if (fsx.isSymbolicLink !== undefined && (await fsx.isSymbolicLink(dir))) {
    // 根级别没有「条目名」可报：用根键，避免渲染成「里含有符号链接 .」读不出是哪一层（R2-1 复审 B）。
    throw new Error(
      engineMsg('sync.layoutSymlinkUnsupportedRoot', { prefix: opts.prefix ?? '' }),
    );
  }
  const out: string[] = [];
  const walk = async (abs: string, rel: string): Promise<void> => {
    const names = await fsx.readdir(abs);
    for (const name of names) {
      if (name === '' || name === '.' || name === '..') continue; // 防御异常/恶意 fs
      const childAbs = joinFs(abs, name);
      const childRel = rel === '' ? name : `${rel}/${name}`;
      if (fsx.isSymbolicLink !== undefined && (await fsx.isSymbolicLink(childAbs))) {
        throw new Error(
          engineMsg('sync.layoutSymlinkUnsupported', { prefix: opts.prefix ?? '', path: childRel }),
        );
      }
      if (await fsx.isDir(childAbs)) {
        await walk(childAbs, childRel);
      } else {
        out.push(childRel);
      }
    }
  };
  await walk(dir, '');
  return out.sort();
}

/**
 * R3-1：`p` 是否仍在 `root` 之内（真实路径包含判定，用于「中间层被换成链接」）。
 * 口径：`path.relative(root, p)` —— 空串 = 同一目录；`..` / `../x` 开头或本身是绝对路径 = 在外。
 * 用 path.relative 而不是字符串前缀：Windows 大小写不敏感、分隔符差异与 8.3 短名归一交给平台语义。
 */
function isRealPathInside(root: string, p: string): boolean {
  const rel = path.relative(root, p);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/**
 * 将快照写入散文件目录。
 * 非法输入（不支持的子分区 / 穿越路径）在任何写入发生前抛错，不留半成品目录。
 */
export async function writeSnapshotToDir(
  snapshot: SyncSnapshot,
  dir: string,
  fsx: SnapshotFs = createSnapshotFs(),
  opts: SnapshotBlobOptions = {},
): Promise<SnapshotDirManifest> {
  // 加密快照不写散文件目录（本地不落盘：密文/明文都不落；远端已存密文）
  if (isEncryptedSections(snapshot.sections)) {
    throw new Error(engineMsg('sync.layoutEncryptedDirUnsupported'));
  }
  // issue #38：凭据载荷只随加密快照的密文单文件布局传输。散文件布局无法承载它，
  // 静默丢弃 = 「勾了导出密钥却什么也没导」，因此这里显式拒绝（调用方本不该走到这里）。
  if (snapshot.credentials !== undefined) {
    throw new Error(engineMsg('sync.layoutCredentialsNeedEncryptedLayout'));
  }
  const sectionHashes: SnapshotDirManifest['sectionHashes'] = {};
  for (const [id, data] of Object.entries(snapshot.sections)) {
    const sid = id as SectionId;
    if (!LAYOUT_SECTION_IDS.includes(sid)) {
      throw new Error(engineMsg('sync.layoutSectionUnsupported', { section: sid }));
    }
    sectionHashes[sid] = hashSection(data as SectionData);
  }
  // 预校验全部文件相对路径（不合法 → 抛错且零写入）
  for (const [sid, data] of Object.entries(snapshot.sections)) {
    if (!(sid in SECTION_FILE_PREFIXES)) continue;
    for (const file of (data as FilesSection).files) {
      if (!isSafeRelPath(file.relativePath)) {
        throw new Error(engineMsg('sync.layoutFileRelPathInvalid', { path: file.relativePath, section: sid }));
      }
    }
  }

  await fsx.mkdir(dir);
  const manifest: SnapshotDirManifest = {
    id: snapshot.id,
    createdAt: snapshot.createdAt,
    manifest: snapshot.manifest,
    sectionHashes,
  };
  await fsx.writeFile(joinFs(dir, SNAPSHOT_MANIFEST_FILE), new TextEncoder().encode(stringifyJsonSafe(manifest, { space: 2 })));

  // JSON 分区：按 SECTION_JSON_PATHS 平铺
  for (const [sid, rel] of Object.entries(SECTION_JSON_PATHS)) {
    const data = snapshot.sections[sid as SectionId];
    if (data === undefined) continue;
    const abs = joinFs(dir, rel);
    await fsx.mkdir(path.dirname(abs));
    await fsx.writeFile(abs, new TextEncoder().encode(stringifyJsonSafe(data, { space: 2 })));
  }

  // 文件类分区：目录前缀 + 真实文件；走外置的分区只写引用文件（字节进 blob 仓）
  const blobSections = new Set<SectionId>(opts.sections ?? BLOB_SECTIONS);
  const blobs = opts.blobs;
  for (const [sid, prefix] of Object.entries(SECTION_FILE_PREFIXES)) {
    const data = snapshot.sections[sid as SectionId] as FilesSection | undefined;
    if (data === undefined) continue;
    if (blobs !== undefined && blobSections.has(sid as SectionId)) {
      // sectionHashes 仍按**明文分区**计算（上面已算完）——读回侧才能在不解包的情况下比较
      const refs = await sectionToBlobRefs(data, blobs);
      const refsAbs = joinFs(dir, blobRefsFile(sid as SectionId));
      await fsx.writeFile(refsAbs, new TextEncoder().encode(stringifyJsonSafe(refs, { space: 2 })));
      continue;
    }
    const baseAbs = joinFs(dir, prefix);
    await fsx.mkdir(baseAbs); // 空文件类分区也保留目录（读回可还原空 files）
    for (const file of data.files) {
      const abs = joinFs(baseAbs, file.relativePath);
      await fsx.mkdir(path.dirname(abs));
      await fsx.writeFile(abs, file.data);
    }
  }
  return manifest;
}

/**
 * 从散文件目录读回快照。
 * manifest 声明的分区必须可解析：JSON 分区文件缺失 / 文件分区目录缺失 → 抛错（不静默降级），
 * 但 opts.missingFileDir='empty' 时文件分区目录缺失降级为空分区
 * （git 通道专用：git 不跟踪空目录，目录缺失 = 空文件分区；提交原子性保证非空目录不会缺失）。
 * 读回时过滤 git 占位文件（SNAPSHOT_KEEP_FILE），使 files 与上传方数据一致。
 *
 * R2-1：快照根自身是链接 ⇒ 读的是**另一份快照**（或快照外的目录）。那种盘面每个分区的
 * 声明哈希与读回内容可能完全自洽（另一份快照本身合法），哈希校验救不了，只能链接硬失败。
 */
export async function readSnapshotFromDir(
  dir: string,
  fsx: SnapshotFs = createSnapshotFs(),
  opts: { missingFileDir?: 'throw' | 'empty' } & SnapshotBlobOptions = {},
): Promise<SyncSnapshot> {
  // R2-1：快照根自身是链接 ⇒ 读的是**另一份快照**（或快照外的目录）。
  // 形状 B（根路径的**祖先**是链接）不判：dir 来自我们自己的代码而非快照内容，且
  // macOS var→private/var、Windows 8.3/UNC 这类**合法**祖先链接会被误杀（restore 围栏同款教训）。
  if (fsx.isSymbolicLink !== undefined && (await fsx.isSymbolicLink(dir))) {
    // 根级别没有「条目名」可报：prefix 用 '.' 表示快照根本身（不编绝对路径）。
    throw new Error(engineMsg('sync.layoutSymlinkUnsupportedRoot', { prefix: '.' }));
  }
  const manifestAbs = joinFs(dir, SNAPSHOT_MANIFEST_FILE);
  if (!(await fsx.exists(manifestAbs))) {
    throw new Error(engineMsg('sync.layoutManifestMissing', { file: SNAPSHOT_MANIFEST_FILE, dir }));
  }
  const parsed = parseJsonSafe(Buffer.from(await fsx.readFile(manifestAbs)).toString('utf8'));
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(engineMsg('sync.layoutManifestNotObject'));
  }
  const m = parsed as Record<string, unknown>;
  if (typeof m['id'] !== 'string' || typeof m['createdAt'] !== 'string'
    || m['manifest'] === null || typeof m['manifest'] !== 'object'
    || m['sectionHashes'] === null || typeof m['sectionHashes'] !== 'object') {
    throw new Error(engineMsg('sync.layoutManifestMissingFields'));
  }
  const manifest = parsed as SnapshotDirManifest;

  /**
   * 读完一个文件类分区后校验 manifest 声明的哈希（P1-6）。
   * manifest 已声明该分区有内容 ⇒ 「目录缺失降级为空」/「外置引用被删成空」都不是可信事实，
   * 而是远端内容丢失（或外置引用文件被删）：必须硬失败，绝不把空分区当事实回写（二次内容丢失）。
   * declared === undefined（manifest 未声明该分区）⇒ 不校验，保持原行为。
   */
  const assertSectionHash = (sid: SectionId, loaded: FilesSection, prefix: string): void => {
    const declared = manifest.sectionHashes[sid];
    if (declared !== undefined && declared !== hashSection(loaded)) {
      throw new Error(engineMsg('sync.layoutFileSectionHashMismatch', { prefix, section: sid }));
    }
  };

  const sections: SyncSnapshot['sections'] = {};
  const declared = Object.keys(manifest.sectionHashes) as SectionId[];
  for (const sid of declared) {
    if (!LAYOUT_SECTION_IDS.includes(sid)) {
      throw new Error(engineMsg('sync.layoutManifestSectionUnsupported', { section: sid }));
    }
  }

  // JSON 分区
  for (const [sid, rel] of Object.entries(SECTION_JSON_PATHS)) {
    if (!(sid in manifest.sectionHashes)) continue;
    const abs = joinFs(dir, rel);
    if (!(await fsx.exists(abs))) {
      throw new Error(engineMsg('sync.layoutJsonSectionMissing', { path: rel, section: sid }));
    }
    sections[sid as SectionId] = parseJsonSafe(Buffer.from(await fsx.readFile(abs)).toString('utf8')) as SectionData;
  }

  // R3-1（形状 A）：分区目录可能经**中间层**离开快照——skills → custom/skills/，把 custom/
  // 换成 junction 后 listSnapshotFiles 的 lstat 只看最后一段，判不出链接，读回内容静默变成
  // 快照外文件（文件数非 0 也触发不了哈希校验）。口径：真实路径包含判定。
  // realPath 不可用 ⇒ 退回单段 isSymbolicLink 行为（向后兼容，不崩、不静默改变语义）。
  const rootReal = await fsx.realPath?.(dir);

  /**
   * 内容寻址分区（attachments）的**逐文件**校验（计划 D3）。
   *
   * 引用里的 `blobHash` 就是该文件的 `contentHash`（`sectionToBlobRefs` 写的就是它），所以
   * 「取回的字节 sha256 是否等于引用」在这个分区上等价于「逐文件 contentHash 比对」。
   *
   * 为什么必须在这里给错误码、不能只靠下游的 section 级 `assertSectionHash`（审计 RT-25）：
   * `refsToSection` 的自证**先于** `assertSectionHash` 执行，一旦逐文件不符它就抛错返回，
   * section 级检查根本到不了；若这里不换成 `sync.layoutAttachmentHashMismatch`，这个新错误码
   * 永远不会出现在任何真实路径上（= 死代码），而「某几个 blob 的字节被改」与「整个分区被删空」
   * 是两种不同的远端故障，用户侧必须能分开看。
   */
  const refsOptionsFor = (sid: SectionId) => (CONTENT_ADDRESSED_SECTIONS.has(sid)
    ? {
      mismatchError: (info: BlobRefMismatchInfo) => new Error(engineMsg('sync.layoutAttachmentHashMismatch', {
        section: sid,
        path: info.path,
        hash: info.hash,
        actual: info.actualHash,
        size: String(info.sizeBytes),
      })),
    }
    : {});

  // 文件类分区
  for (const [sid, prefix] of Object.entries(SECTION_FILE_PREFIXES)) {
    if (!(sid in manifest.sectionHashes)) continue;
    // 外置引用形态（P1-4）：从 blob 仓取回字节；仓缺失/引用损坏一律硬失败（绝不降级为空分区）
    const refsAbs = joinFs(dir, blobRefsFile(sid as SectionId));
    if (await fsx.exists(refsAbs)) {
      const parsedRefs = parseJsonSafe(Buffer.from(await fsx.readFile(refsAbs)).toString('utf8'));
      if (!isBlobRefsSection(parsedRefs)) {
        throw new Error(engineMsg('sync.layoutBlobRefsInvalid', { file: blobRefsFile(sid as SectionId) }));
      }
      if (opts.blobs === undefined) {
        throw new Error(engineMsg('sync.layoutBlobRefsNoSink', { section: sid }));
      }
      const loaded = await refsToSection(parsedRefs, opts.blobs, refsOptionsFor(sid as SectionId));
      assertSectionHash(sid as SectionId, loaded, prefix);
      sections[sid as SectionId] = loaded;
      continue;
    }
    const baseAbs = joinFs(dir, prefix);
    if (!(await fsx.isDir(baseAbs))) {
      if (opts.missingFileDir === 'empty') {
        // git 通道降级：目录缺失 = 空文件分区（git 不跟踪空目录，详见函数注释）
        // 但只有 manifest 未声明内容（或声明的就是空分区哈希）才允许降级 —— 否则是远端内容丢失
        const empty: FilesSection = { version: 1, files: [] };
        assertSectionHash(sid as SectionId, empty, prefix);
        sections[sid as SectionId] = empty;
        continue;
      }
      throw new Error(engineMsg('sync.layoutFileSectionDirMissing', { prefix, section: sid }));
    }
    // R3-1：分区目录的真实路径必须仍在快照根之内（中间层被换向 = 静默读到快照外内容）
    const secReal = await fsx.realPath?.(baseAbs);
    if (rootReal !== undefined && secReal !== undefined && !isRealPathInside(rootReal, secReal)) {
      throw new Error(engineMsg('sync.layoutSymlinkUnsupportedRoot', { prefix }));
    }
    const rels = await listSnapshotFiles(fsx, baseAbs, { prefix });
    const files: FilesSection['files'] = [];
    for (const rel of rels) {
      const data = await fsx.readFile(joinFs(baseAbs, rel));
      // 过滤 git 占位文件（名 + 内容同时匹配才过滤，避免吞用户真实同名文件）
      if (isKeepFile(rel, data)) continue;
      files.push({ relativePath: rel, data, contentHash: sha256Hex(data) });
    }
    const loaded: FilesSection = { version: 1, files };
    const declaredHash = manifest.sectionHashes[sid as SectionId];
    // ADV-4：**内联**（快照里没有 .blobs.json）读回同样必须自证 —— 此前只在「读回 0 个文件、
    // 声明非空」时比哈希，等长篡改（`AAAA` → `BBBB`）会被静默当成新内容读进来。可达面是
    // 祖先副本（ancestor.ts:99 的 readSnapshotFromDir）与引擎的本地散文件副本
    // （sync-engine.ts:1060）；远端三通道对 attachments 恒外置，走上面 refsToSection 那条。
    if (
      CONTENT_ADDRESSED_SECTIONS.has(sid as SectionId) &&
      declaredHash !== undefined &&
      declaredHash !== hashSection(loaded)
    ) {
      // 分区级不符已确证；能逐文件定位就报逐文件（RT-25 同款可区分性要求）：附件路径里必有一段
      // 64 位 hex（宿主布局 `v1/objects|file-objects|files/<2>/<sha>…`，见 attachmentIdOfRelPath），
      // 那段 hex 就是该对象的身份，与字节实算哈希不符即说明这个对象的字节被改写。
      // 局限（诚实标注）：路径不带 hex 的异形/历史载荷定位不到具体文件，退回 section 级码，
      // 不编造 path。
      for (const file of files) {
        const id = attachmentIdOfRelPath(file.relativePath);
        if (id === null) continue;
        const declaredHex = id.slice('sha256:'.length);
        const actual = sha256Hex(file.data);
        if (declaredHex !== actual) {
          // ADV-11：内联场景没有 blob 仓，不能复用外置那条文案（「外置 blob 与引用不一致」
          // 在这里是假陈述）—— 单开一条内联码，措辞只讲「路径里的 sha256 与字节不符」。
          throw new Error(engineMsg('sync.layoutAttachmentHashMismatchInline', {
            section: sid,
            path: file.relativePath,
            hash: declaredHex,
            actual,
            size: String(file.data.byteLength),
          }));
        }
      }
      throw new Error(engineMsg('sync.layoutFileSectionHashMismatch', { prefix, section: sid }));
    }
    // ADV-1：非内容寻址分区只在「读回 0 个文件、但声明哈希不是空分区哈希」这一种不一致上硬失败。
    // 文件数非 0 时**不做**逐字节比对：同步仓的 .gitattributes / core.autocrlf 不在本插件
    // 控制内，文本文件经 git 检出可能被改写 EOL，哈希必然不符，把合法快照判死会让所有
    // pull 失败（审计 AL-1）。而「0 条 + 声明非空」不可能由 EOL 改写解释，只可能是目录被
    // 删/被清空/readdir 被拒/写到一半中断留下的半成品快照。
    // （内容寻址分区（attachments）的逐文件判定在上一段，已把「有文件但字节被改」覆盖掉。）
    if (
      loaded.files.length === 0 &&
      declaredHash !== undefined &&
      declaredHash !== hashSection(loaded)
    ) {
      throw new Error(engineMsg('sync.layoutFileSectionHashMismatch', { prefix, section: sid }));
    }
    sections[sid as SectionId] = loaded;
  }

  return { id: manifest.id, createdAt: manifest.createdAt, manifest: manifest.manifest, sections };
}
