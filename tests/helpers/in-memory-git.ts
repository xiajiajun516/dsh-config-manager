/**
 * 高保真纯内存 Git plumbing + porcelain 引擎（仅测试使用，零子进程）。
 *
 * 设计目标：
 *  1. 使用真实 SHA-1 Git 对象格式（blob / tree / commit），OID、ls-tree -l -z 与
 *     cat-file blob 原始字节与真实 git.exe 逐字节一致（由 tests/conformance/git-real-contract.test.ts 钉死）。
 *  2. 作用域严格隔离在每次 `createInMemoryGitHub()` 实例内，并发测试间零全局状态污染。
 *  3. porcelain 命令（init / clone / checkout / reset / clean / add / status / merge / pull）
 *     与真实临时工作树目录双向同步，确保依赖磁盘文件的测试（work-identity.json、脏文件、.git）行为一致。
 *  4. 遵守 `GIT_INDEX_FILE` / `GIT_AUTHOR_*` / `GIT_COMMITTER_*` / `GIT_CONFIG_COUNT` 等环境变量。
 */
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GitExecFn, GitExecResult } from '../../src/sync/git/git-transport.ts';
import type { GitBytesExecFn, GitBytesOptions, GitBytesResult } from '../../src/sync/v2/providers/git-remote-view.ts';
import { createProvider } from '../../src/sync/v2/providers/provider-factory.ts';
import type { ProviderSpec } from '../../src/sync/v2/providers/provider-factory.ts';
import type { SyncProvider } from '../../src/sync/v2/contracts.ts';

interface GitBlobObj {
  readonly type: 'blob';
  readonly data: Buffer;
}

interface TreeEntry {
  readonly mode: string;
  readonly name: string;
  readonly nameBytes?: Buffer;
  readonly oid: string;
  readonly type: 'blob' | 'tree' | 'commit';
}

interface GitTreeObj {
  readonly type: 'tree';
  readonly entries: readonly TreeEntry[];
}

interface GitCommitObj {
  readonly type: 'commit';
  readonly tree: string;
  readonly parents: readonly string[];
  readonly author: string;
  readonly committer: string;
  readonly message: string;
}

type GitObj = GitBlobObj | GitTreeObj | GitCommitObj;

interface MemRepo {
  readonly dir: string;
  readonly bare: boolean;
  readonly objects: Map<string, GitObj>;
  readonly refs: Map<string, string>;
  head: { readonly kind: 'sym'; readonly target: string } | { readonly kind: 'oid'; readonly oid: string };
  readonly config: Map<string, string>;
  index: Map<string, { readonly mode: string; readonly oid: string }>;
  readonly altIndexes: Map<string, Map<string, { readonly mode: string; readonly oid: string }>>;
  mergeState: {
    readonly oid: string;
    readonly head: string;
    readonly theirs?: Map<string, { readonly mode: string; readonly oid: string }>;
    readonly conflicts?: string[];
  } | null;
  sparseCone: string[] | null;
}

const OID_RE = /^[0-9a-f]{40}$/i;

function normDir(dir: string): string {
  const resolved = path.resolve(dir).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function normRel(rel: string): string {
  return rel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');
}

function sha1Object(type: 'blob' | 'tree' | 'commit', body: Buffer): string {
  const header = Buffer.from(`${type} ${String(body.byteLength)}\0`, 'ascii');
  return crypto.createHash('sha1').update(header).update(body).digest('hex');
}

function treeSortKey(entry: Pick<TreeEntry, 'name' | 'nameBytes' | 'type'>): Buffer {
  const nb = entry.nameBytes ?? Buffer.from(entry.name, 'utf8');
  return entry.type === 'tree' ? Buffer.concat([nb, Buffer.from('/', 'ascii')]) : nb;
}

function sortTreeEntries(entries: readonly TreeEntry[]): TreeEntry[] {
  return [...entries].sort((a, b) => Buffer.compare(treeSortKey(a), treeSortKey(b)));
}

function serializeTree(entries: readonly TreeEntry[]): Buffer {
  const sorted = sortTreeEntries(entries);
  const parts: Buffer[] = [];
  for (const e of sorted) {
    const modePrefix = e.mode === '040000' ? '40000' : e.mode;
    const nb = e.nameBytes ?? Buffer.from(e.name, 'utf8');
    parts.push(Buffer.from(`${modePrefix} `, 'ascii'), nb, Buffer.from([0]));
    parts.push(Buffer.from(e.oid, 'hex'));
  }
  return Buffer.concat(parts);
}

function parseAuthorLine(name: string, email: string, tsSec = Math.floor(Date.now() / 1000)): string {
  return `${name} <${email}> ${String(tsSec)} +0000`;
}

function formatCommitBody(
  tree: string,
  parents: readonly string[],
  author: string,
  committer: string,
  message: string,
): Buffer {
  const lines = [`tree ${tree}`];
  for (const p of parents) lines.push(`parent ${p}`);
  lines.push(`author ${author}`);
  lines.push(`committer ${committer}`);
  const msg = message.endsWith('\n') ? message : `${message}\n`;
  return Buffer.from(`${lines.join('\n')}\n\n${msg}`, 'utf8');
}

function parseIsoFromSig(sig: string): string {
  const m = sig.match(/\s(\d+)\s+([+-]\d{4})$/);
  if (!m) return new Date(0).toISOString();
  const sec = Number(m[1]);
  return new Date(sec * 1000).toISOString();
}

function extractInlineConfig(args: readonly string[], env?: Record<string, string>): {
  readonly rest: string[];
  readonly overrides: Map<string, string>;
  readonly gitDirOverride?: string;
} {
  const overrides = new Map<string, string>();
  const rest: string[] = [];
  let gitDirOverride: string | undefined;
  if (env) {
    const count = Number(env['GIT_CONFIG_COUNT'] ?? '0');
    if (Number.isInteger(count) && count > 0) {
      for (let i = 0; i < count; i++) {
        const k = env[`GIT_CONFIG_KEY_${String(i)}`];
        const v = env[`GIT_CONFIG_VALUE_${String(i)}`];
        if (typeof k === 'string' && typeof v === 'string') overrides.set(k.toLowerCase(), v);
      }
    }
  }
  let i = 0;
  while (i < args.length) {
    const a = args[i]!;
    if (a === '-c' && i + 1 < args.length) {
      const kv = args[i + 1]!;
      const eq = kv.indexOf('=');
      if (eq > 0) overrides.set(kv.slice(0, eq).toLowerCase(), kv.slice(eq + 1));
      else overrides.set(kv.toLowerCase(), 'true');
      i += 2;
      continue;
    }
    if (a === '--git-dir' && i + 1 < args.length) {
      gitDirOverride = args[i + 1]!;
      i += 2;
      continue;
    }
    if (a.startsWith('--git-dir=')) {
      gitDirOverride = a.slice('--git-dir='.length);
      i += 1;
      continue;
    }
    if (a === '-C' && i + 1 < args.length) {
      i += 2;
      continue;
    }
    if (a === '--no-pager' || a === '--literal-pathspecs') {
      i += 1;
      continue;
    }
    break;
  }
  for (; i < args.length; i++) rest.push(args[i]!);
  return { rest, overrides, ...(gitDirOverride === undefined ? {} : { gitDirOverride }) };
}

function ensureDirSync(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function listWorktreeFiles(rootDir: string): string[] {
  if (!fs.existsSync(rootDir)) return [];
  const out: string[] = [];
  function walk(abs: string, relPrefix: string): void {
    const entries = fs.readdirSync(abs, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      const rel = relPrefix === '' ? entry.name : `${relPrefix}/${entry.name}`;
      const childAbs = path.join(abs, entry.name);
      if (entry.isDirectory()) walk(childAbs, rel);
      else if (entry.isFile() || entry.isSymbolicLink()) out.push(rel);
    }
  }
  walk(rootDir, '');
  out.sort();
  return out;
}

function clearWorktree(rootDir: string): void {
  if (!fs.existsSync(rootDir)) return;
  for (const entry of fs.readdirSync(rootDir)) {
    if (entry === '.git') continue;
    fs.rmSync(path.join(rootDir, entry), { recursive: true, force: true });
  }
}

function removeEmptyDirsUp(startDir: string, stopDir: string): void {
  let cur = path.resolve(startDir);
  const stop = path.resolve(stopDir);
  while (cur !== stop && cur.startsWith(stop)) {
    try {
      const entries = fs.readdirSync(cur);
      if (entries.length > 0) return;
      fs.rmdirSync(cur);
    } catch {
      return;
    }
    cur = path.dirname(cur);
  }
}

function ok(stdout = '', stderr = ''): GitExecResult {
  return { code: 0, stdout, stderr };
}

function fail(stderr: string, code = 1, stdout = ''): GitExecResult {
  return { code, stdout, stderr };
}

function okBytes(stdout: Buffer, stderr = ''): GitBytesResult {
  return { code: 0, stdout, stderr };
}

function failBytes(stderr: string, code = 1): GitBytesResult {
  return { code, stdout: Buffer.alloc(0), stderr };
}

export interface InMemoryGitHub {
  readonly exec: GitExecFn;
  readonly execBytes: GitBytesExecFn;
  seedRemote(bareDir: string, branch: string, files: Record<string, string | Buffer>, message?: string): string;
  initBare(bareDir: string): void;
  remoteTree(bareDir: string, branch: string): string[];
  remoteBlobBytes(bareDir: string, branch: string, relPath: string): Buffer;
  remoteBlob(bareDir: string, branch: string, relPath: string): string;
  commitIntoBare(
    bareDir: string,
    branch: string,
    updates: Record<string, string | Buffer | null>,
    message?: string,
  ): string;
  corruptObject(repoDir: string, oid: string, badData?: Buffer): void;
  hasRepo(dir: string): boolean;
  /** 仅测试排障或断言使用：返回该 repo 中所有 ref 快照。 */
  refsOf(dir: string): Record<string, string>;
  /** 供测试用例以同步辅助函数执行本地只读/测试 git 命令。 */
  gitSync(dir: string, args: readonly string[], input?: string | Buffer): string;
  gitSyncBytes(dir: string, args: readonly string[], input?: string | Buffer): Buffer;
}

export function createInMemoryGitHub(): InMemoryGitHub {
  const repos = new Map<string, MemRepo>();
  let commitTick = 1700000000;

  function makeRepo(dir: string, bare: boolean, defaultBranch = 'main'): MemRepo {
    const abs = path.resolve(dir);
    const repo: MemRepo = {
      dir: abs,
      bare,
      objects: new Map(),
      refs: new Map(),
      head: { kind: 'sym', target: `refs/heads/${defaultBranch}` },
      config: new Map([
        ['core.bare', bare ? 'true' : 'false'],
        ['core.autocrlf', 'false'],
        ['core.quotepath', 'false'],
      ]),
      index: new Map(),
      altIndexes: new Map(),
      mergeState: null,
      sparseCone: null,
    };
    repos.set(normDir(abs), repo);
    ensureDirSync(abs);
    if (bare) {
      ensureDirSync(path.join(abs, 'objects'));
      ensureDirSync(path.join(abs, 'refs', 'heads'));
      fs.writeFileSync(path.join(abs, 'HEAD'), `ref: refs/heads/${defaultBranch}\n`, 'utf8');
      fs.writeFileSync(path.join(abs, 'config'), '[core]\n\tbare = true\n', 'utf8');
    } else {
      ensureDirSync(path.join(abs, '.git', 'objects'));
      ensureDirSync(path.join(abs, '.git', 'refs', 'heads'));
      fs.writeFileSync(path.join(abs, '.git', 'HEAD'), `ref: refs/heads/${defaultBranch}\n`, 'utf8');
      fs.writeFileSync(path.join(abs, '.git', 'config'), '[core]\n\tbare = false\n', 'utf8');
    }
    return repo;
  }

  function syncHeadFile(repo: MemRepo): void {
    const headPath = repo.bare ? path.join(repo.dir, 'HEAD') : path.join(repo.dir, '.git', 'HEAD');
    try {
      ensureDirSync(path.dirname(headPath));
      const text = repo.head.kind === 'sym' ? `ref: ${repo.head.target}\n` : `${repo.head.oid}\n`;
      fs.writeFileSync(headPath, text, 'utf8');
    } catch {
      // Directory may have been removed or quarantined by test.
    }
  }

  function getRepo(dir: string): MemRepo | undefined {
    const key = normDir(dir);
    const repo = repos.get(key);
    if (!repo) return undefined;
    // Detect tests that deleted/renamed the directory or its `.git` folder on disk.
    const marker = repo.bare ? path.join(repo.dir, 'HEAD') : path.join(repo.dir, '.git');
    if (!fs.existsSync(marker)) {
      repos.delete(key);
      return undefined;
    }
    return repo;
  }

  function getGitDir(dir: string): string {
    const r = getRepo(dir);
    if (!r) return path.join(path.resolve(dir), '.git');
    return r.bare ? r.dir : path.join(r.dir, '.git');
  }

  function activeIndex(repo: MemRepo, env?: Record<string, string>): Map<string, { readonly mode: string; readonly oid: string }> {
    const idxFile = env?.['GIT_INDEX_FILE'];
    if (!idxFile) return repo.index;
    const key = normDir(path.isAbsolute(idxFile) ? idxFile : path.resolve(repo.dir, idxFile));
    let m = repo.altIndexes.get(key);
    if (!m) {
      m = new Map();
      repo.altIndexes.set(key, m);
    }
    return m;
  }

  function storeBlob(repo: MemRepo, data: Buffer): string {
    const oid = sha1Object('blob', data);
    if (!repo.objects.has(oid)) repo.objects.set(oid, { type: 'blob', data: Buffer.from(data) });
    return oid;
  }

  function storeTree(repo: MemRepo, entries: readonly TreeEntry[]): string {
    const sorted = sortTreeEntries(entries);
    const body = serializeTree(sorted);
    const oid = sha1Object('tree', body);
    if (!repo.objects.has(oid)) repo.objects.set(oid, { type: 'tree', entries: sorted });
    return oid;
  }

  function storeCommit(
    repo: MemRepo,
    tree: string,
    parents: readonly string[],
    author: string,
    committer: string,
    message: string,
  ): string {
    const body = formatCommitBody(tree, parents, author, committer, message);
    const oid = sha1Object('commit', body);
    if (!repo.objects.has(oid)) {
      repo.objects.set(oid, { type: 'commit', tree, parents: [...parents], author, committer, message });
    }
    return oid;
  }

  function copyReachableObjects(from: MemRepo, to: MemRepo, oid: string, visited = new Set<string>()): void {
    if (visited.has(oid)) return;
    visited.add(oid);
    const obj = from.objects.get(oid);
    if (!obj) return;
    if (!to.objects.has(oid)) to.objects.set(oid, obj);
    if (obj.type === 'commit') {
      copyReachableObjects(from, to, obj.tree, visited);
      for (const p of obj.parents) copyReachableObjects(from, to, p, visited);
    } else if (obj.type === 'tree') {
      for (const e of obj.entries) copyReachableObjects(from, to, e.oid, visited);
    }
  }

  function buildTreeFromFlat(
    repo: MemRepo,
    flat: Map<string, { readonly mode: string; readonly oid: string }>,
  ): string {
    interface DirNode {
      dirs: Map<string, DirNode>;
      files: TreeEntry[];
    }
    const root: DirNode = { dirs: new Map(), files: [] };
    for (const [relRaw, info] of flat.entries()) {
      const rel = normRel(relRaw);
      if (rel === '') continue;
      const parts = rel.split('/');
      let cur = root;
      for (let i = 0; i < parts.length - 1; i++) {
        const seg = parts[i]!;
        let next = cur.dirs.get(seg);
        if (!next) {
          next = { dirs: new Map(), files: [] };
          cur.dirs.set(seg, next);
        }
        cur = next;
      }
      cur.files.push({ mode: info.mode, name: parts[parts.length - 1]!, oid: info.oid, type: 'blob' });
    }
    function writeNode(node: DirNode): string {
      const entries: TreeEntry[] = [...node.files];
      for (const [dirName, child] of node.dirs.entries()) {
        const childOid = writeNode(child);
        entries.push({ mode: '040000', name: dirName, oid: childOid, type: 'tree' });
      }
      return storeTree(repo, entries);
    }
    return writeNode(root);
  }

  function flattenTree(
    repo: MemRepo,
    treeOid: string,
    prefix = '',
    out = new Map<string, { readonly mode: string; readonly oid: string }>(),
  ): Map<string, { readonly mode: string; readonly oid: string }> {
    const obj = repo.objects.get(treeOid);
    if (!obj || obj.type !== 'tree') return out;
    for (const e of obj.entries) {
      const rel = prefix === '' ? e.name : `${prefix}/${e.name}`;
      if (e.type === 'tree') {
        flattenTree(repo, e.oid, rel, out);
      } else {
        out.set(rel, { mode: e.mode, oid: e.oid });
      }
    }
    return out;
  }

  function headOid(repo: MemRepo): string | undefined {
    if (repo.head.kind === 'oid') return repo.head.oid;
    return repo.refs.get(repo.head.target);
  }

  function resolveRef(repo: MemRepo, rawSpec: string): string | undefined {
    const spec = rawSpec.trim();
    if (spec === '') return undefined;
    const caretIdx = spec.indexOf('^{');
    if (caretIdx > 0 && spec.endsWith('}')) {
      const base = resolveRef(repo, spec.slice(0, caretIdx));
      if (!base) return undefined;
      const obj = repo.objects.get(base);
      const want = spec.slice(caretIdx + 2, -1);
      if (want === 'commit') return obj?.type === 'commit' ? base : undefined;
      if (want === 'tree') {
        if (obj?.type === 'commit') return obj.tree;
        if (obj?.type === 'tree') return base;
        return undefined;
      }
      if (want === 'blob') return obj?.type === 'blob' ? base : undefined;
      return base;
    }
    const tildeIdx = spec.indexOf('~');
    const hatIdx = spec.indexOf('^');
    if (tildeIdx > 0 && (hatIdx < 0 || tildeIdx < hatIdx)) {
      const base = resolveRef(repo, spec.slice(0, tildeIdx));
      const n = spec.slice(tildeIdx + 1) === '' ? 1 : Number(spec.slice(tildeIdx + 1));
      if (!base || !Number.isInteger(n) || n < 0) return undefined;
      let cur: string | undefined = base;
      for (let i = 0; i < n; i++) {
        const obj: GitObj | undefined = cur ? repo.objects.get(cur) : undefined;
        cur = obj?.type === 'commit' ? obj.parents[0] : undefined;
      }
      return cur;
    }
    if (hatIdx > 0 && !spec.includes('^{')) {
      const base = resolveRef(repo, spec.slice(0, hatIdx));
      const n = spec.slice(hatIdx + 1) === '' ? 1 : Number(spec.slice(hatIdx + 1));
      if (!base || !Number.isInteger(n) || n < 0) return undefined;
      const obj = repo.objects.get(base);
      if (obj?.type !== 'commit') return undefined;
      return n === 0 ? base : obj.parents[n - 1];
    }
    const colonIdx = spec.indexOf(':');
    if (colonIdx > 0) {
      const base = resolveRef(repo, spec.slice(0, colonIdx));
      const subPath = normRel(spec.slice(colonIdx + 1));
      if (!base) return undefined;
      const treeOid = resolveTreeOid(repo, base);
      if (!treeOid) return undefined;
      return lookupEntryInTree(repo, treeOid, subPath)?.oid;
    }
    if (spec === 'HEAD') return headOid(repo);
    if (OID_RE.test(spec)) return spec.toLowerCase();
    if (spec.startsWith('refs/')) return repo.refs.get(spec);
    return (
      repo.refs.get(`refs/heads/${spec}`) ??
      repo.refs.get(`refs/tags/${spec}`) ??
      repo.refs.get(`refs/remotes/${spec}`) ??
      (spec.length >= 7 && /^[0-9a-f]+$/i.test(spec)
        ? [...repo.objects.keys()].find((k) => k.startsWith(spec.toLowerCase()))
        : undefined)
    );
  }

  function resolveTreeOid(repo: MemRepo, spec: string): string | undefined {
    const oid = resolveRef(repo, spec);
    if (!oid) return undefined;
    const obj = repo.objects.get(oid);
    if (obj?.type === 'commit') return obj.tree;
    if (obj?.type === 'tree') return oid;
    return undefined;
  }

  function lookupEntryInTree(repo: MemRepo, treeOid: string, relPath: string): TreeEntry | undefined {
    const clean = normRel(relPath);
    if (clean === '') return { mode: '040000', name: '', oid: treeOid, type: 'tree' };
    const parts = clean.split('/');
    let curOid = treeOid;
    for (let i = 0; i < parts.length; i++) {
      const obj = repo.objects.get(curOid);
      if (!obj || obj.type !== 'tree') return undefined;
      const entry = obj.entries.find((e) => e.name === parts[i]);
      if (!entry) return undefined;
      if (i === parts.length - 1) return entry;
      if (entry.type !== 'tree') return undefined;
      curOid = entry.oid;
    }
    return undefined;
  }

  function isAncestor(repo: MemRepo, ancOid: string, descOid: string): boolean {
    if (ancOid === descOid) return true;
    const visited = new Set<string>();
    const stack = [descOid];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur === ancOid) return true;
      if (visited.has(cur)) continue;
      visited.add(cur);
      const obj = repo.objects.get(cur);
      if (obj?.type === 'commit') {
        for (const p of obj.parents) stack.push(p);
      }
    }
    return false;
  }

  function collectAncestors(repo: MemRepo, oid: string): Set<string> {
    const set = new Set<string>();
    const stack = [oid];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (set.has(cur)) continue;
      set.add(cur);
      const obj = repo.objects.get(cur);
      if (obj?.type === 'commit') {
        for (const p of obj.parents) stack.push(p);
      }
    }
    return set;
  }

  function inSparseCone(repo: MemRepo, rel: string): boolean {
    if (repo.sparseCone === null) return true;
    if (!rel.includes('/')) return true;
    return repo.sparseCone.some((dir) => rel === dir || rel.startsWith(`${dir}/`));
  }

  function checkoutTreeToDisk(repo: MemRepo, treeOid: string): void {
    if (repo.bare) return;
    clearWorktree(repo.dir);
    const flat = flattenTree(repo, treeOid);
    repo.index = new Map(flat);
    for (const [rel, info] of flat.entries()) {
      if (!inSparseCone(repo, rel)) continue;
      const obj = repo.objects.get(info.oid);
      if (!obj || obj.type !== 'blob') continue;
      const abs = path.join(repo.dir, ...rel.split('/'));
      ensureDirSync(path.dirname(abs));
      fs.writeFileSync(abs, obj.data);
    }
  }

  function resolveRemoteRepo(repo: MemRepo, remoteOrUrl: string): MemRepo | { readonly err: string } {
    const url = repo.config.get(`remote.${remoteOrUrl}.url`) ?? remoteOrUrl;
    if (/^(https?|ssh|git):\/\//i.test(url) || /^[^/\\\s]+@[^/\\\s]+:/.test(url)) {
      return { err: `fatal: unable to access '${url}': could not resolve host` };
    }
    const targetDir = url.startsWith('file://')
      ? decodeURIComponent(url.replace(/^file:\/\/\/?/, process.platform === 'win32' ? '' : '/'))
      : path.isAbsolute(url)
        ? url
        : path.resolve(repo.dir, url);
    const remoteRepo = getRepo(targetDir);
    if (!remoteRepo) {
      return { err: `fatal: '${url}' does not appear to be a git repository` };
    }
    return remoteRepo;
  }

  function authorFromEnvAndConfig(
    repo: MemRepo,
    overrides: Map<string, string>,
    env: Record<string, string> | undefined,
    kind: 'author' | 'committer',
  ): string {
    const prefix = kind === 'author' ? 'GIT_AUTHOR_' : 'GIT_COMMITTER_';
    const name =
      env?.[`${prefix}NAME`] ??
      overrides.get('user.name') ??
      repo.config.get('user.name') ??
      'Test';
    const email =
      env?.[`${prefix}EMAIL`] ??
      overrides.get('user.email') ??
      repo.config.get('user.email') ??
      'test@local';
    commitTick += 1;
    return parseAuthorLine(name, email, commitTick);
  }

  function matchPathspecs(rel: string, pathspecs: readonly string[]): boolean {
    if (pathspecs.length === 0) return true;
    return pathspecs.some((raw) => {
      const p = normRel(raw);
      if (p === '' || p === '.') return true;
      return rel === p || rel.startsWith(`${p}/`);
    });
  }

  function computeStatus(repo: MemRepo, pathspecs: readonly string[]): string[] {
    const headId = headOid(repo);
    const headFlat = headId ? flattenTree(repo, resolveTreeOid(repo, headId) ?? '') : new Map<string, { mode: string; oid: string }>();
    const wtFiles = new Set(listWorktreeFiles(repo.dir));
    const allPaths = new Set<string>([...headFlat.keys(), ...repo.index.keys(), ...wtFiles]);
    const lines: string[] = [];
    for (const rel of [...allPaths].sort()) {
      if (!matchPathspecs(rel, pathspecs)) continue;
      const inHead = headFlat.get(rel);
      const inIdx = repo.index.get(rel);
      const onDisk = wtFiles.has(rel);
      if (!onDisk && !inSparseCone(repo, rel)) continue;
      let diskOid: string | undefined;
      if (onDisk) {
        try {
          const buf = fs.readFileSync(path.join(repo.dir, ...rel.split('/')));
          diskOid = sha1Object('blob', buf);
        } catch {
          diskOid = undefined;
        }
      }
      if (!inHead && !inIdx && onDisk) {
        lines.push(`?? ${rel}`);
        continue;
      }
      let x = ' ';
      let y = ' ';
      if (!inHead && inIdx) x = 'A';
      else if (inHead && !inIdx) x = 'D';
      else if (inHead && inIdx && inHead.oid !== inIdx.oid) x = 'M';

      if (inIdx && !onDisk) y = 'D';
      else if (inIdx && onDisk && diskOid !== inIdx.oid) y = 'M';

      if (x !== ' ' || y !== ' ') lines.push(`${x}${y} ${rel}`);
    }
    return lines;
  }

  function runLsTree(repo: MemRepo, args: readonly string[]): GitBytesResult {
    let recursive = false;
    let showSize = false;
    let nul = false;
    let nameOnly = false;
    const positional: string[] = [];
    const pathspecs: string[] = [];
    let afterDash = false;
    for (const a of args) {
      if (afterDash) {
        pathspecs.push(normRel(a));
      } else if (a === '--') {
        afterDash = true;
      } else if (a === '-r') {
        recursive = true;
      } else if (a === '-l' || a === '--long') {
        showSize = true;
      } else if (a === '-z') {
        nul = true;
      } else if (a === '--name-only') {
        nameOnly = true;
      } else if (a === '-t' || a === '--full-tree' || a === '--full-name' || a === '-d') {
        // accepted
      } else {
        positional.push(a);
      }
    }
    const spec = positional[0];
    if (!spec) return failBytes('usage: git ls-tree <tree-ish>');
    const treeOid = resolveTreeOid(repo, spec);
    if (!treeOid) return failBytes(`fatal: Not a valid object name ${spec}`);

    const results: Array<{ mode: string; type: 'blob' | 'tree' | 'commit'; oid: string; size: number | null; pathBytes: Buffer; path: string }> = [];
    function emitTree(tOid: string, prefixBytes: Buffer, prefix: string): void {
      const obj = repo.objects.get(tOid);
      if (!obj || obj.type !== 'tree') return;
      for (const e of obj.entries) {
        const nb = e.nameBytes ?? Buffer.from(e.name, 'utf8');
        const relBytes = prefixBytes.length === 0 ? nb : Buffer.concat([prefixBytes, Buffer.from('/'), nb]);
        const rel = prefix === '' ? e.name : `${prefix}/${e.name}`;
        if (e.type === 'tree' && recursive) {
          emitTree(e.oid, relBytes, rel);
          continue;
        }
        if (pathspecs.length > 0 && !pathspecs.some((ps) => ps === '' || rel === ps || rel.startsWith(`${ps}/`))) {
          if (e.type === 'tree' && pathspecs.some((ps) => ps.startsWith(`${rel}/`))) {
            emitTree(e.oid, relBytes, rel);
          }
          continue;
        }
        let size: number | null = null;
        if (showSize) {
          if (e.type === 'blob') {
            const b = repo.objects.get(e.oid);
            size = b && b.type === 'blob' ? b.data.byteLength : null;
          }
        }
        results.push({ mode: e.mode, type: e.type, oid: e.oid, size, pathBytes: relBytes, path: rel });
      }
    }
    emitTree(treeOid, Buffer.alloc(0), '');

    const sep = nul ? Buffer.from([0]) : Buffer.from('\n', 'ascii');
    const parts: Buffer[] = [];
    for (const r of results) {
      if (nameOnly) {
        parts.push(r.pathBytes, sep);
      } else if (showSize) {
        const sz = r.size === null ? '-' : String(r.size);
        parts.push(Buffer.from(`${r.mode} ${r.type} ${r.oid} ${sz.padStart(7, ' ')}\t`, 'ascii'), r.pathBytes, sep);
      } else {
        parts.push(Buffer.from(`${r.mode} ${r.type} ${r.oid}\t`, 'ascii'), r.pathBytes, sep);
      }
    }
    return okBytes(Buffer.concat(parts));
  }

  function runCatFile(repo: MemRepo, args: readonly string[]): GitBytesResult {
    const mode = args[0];
    if (mode === '-e') {
      const spec = args[1] ?? '';
      const oid = resolveRef(repo, spec);
      if (!oid || !repo.objects.has(oid)) return failBytes(`fatal: Not a valid object name ${spec}`, 128);
      return okBytes(Buffer.alloc(0));
    }
    if (mode === '-t') {
      const oid = resolveRef(repo, args[1] ?? '');
      const obj = oid ? repo.objects.get(oid) : undefined;
      if (!obj) return failBytes('fatal: Not a valid object name', 128);
      return okBytes(Buffer.from(`${obj.type}\n`, 'utf8'));
    }
    if (mode === '-s') {
      const oid = resolveRef(repo, args[1] ?? '');
      const obj = oid ? repo.objects.get(oid) : undefined;
      if (!obj || obj.type !== 'blob') return failBytes('fatal: Not a valid blob', 128);
      return okBytes(Buffer.from(`${String(obj.data.byteLength)}\n`, 'utf8'));
    }
    if (mode === 'blob') {
      const oid = resolveRef(repo, args[1] ?? '');
      const obj = oid ? repo.objects.get(oid) : undefined;
      if (!obj || obj.type !== 'blob') return failBytes(`fatal: git cat-file ${args[1] ?? ''}: bad file`, 128);
      return okBytes(Buffer.from(obj.data));
    }
    if (mode === 'commit') {
      const oid = resolveRef(repo, args[1] ?? '');
      const obj = oid ? repo.objects.get(oid) : undefined;
      if (!obj || obj.type !== 'commit') return failBytes('fatal: Not a valid commit', 128);
      return okBytes(formatCommitBody(obj.tree, obj.parents, obj.author, obj.committer, obj.message));
    }
    if (mode === '-p') {
      const oid = resolveRef(repo, args[1] ?? '');
      const obj = oid ? repo.objects.get(oid) : undefined;
      if (!obj) return failBytes('fatal: Not a valid object name', 128);
      if (obj.type === 'blob') return okBytes(Buffer.from(obj.data));
      if (obj.type === 'commit') return okBytes(formatCommitBody(obj.tree, obj.parents, obj.author, obj.committer, obj.message));
      return okBytes(Buffer.from(obj.entries.map((e) => `${e.mode} ${e.type} ${e.oid}\t${e.name}\n`).join(''), 'utf8'));
    }
    return failBytes(`unsupported cat-file args: ${args.join(' ')}`);
  }

  function execCore(
    cmd: string,
    rawArgs: readonly string[],
    opts: { readonly cwd?: string; readonly env?: Record<string, string>; readonly input?: string | Buffer },
  ): GitBytesResult {
    if (cmd !== 'git') return failBytes(`unexpected command: ${cmd}`);
    const cwd = path.resolve(opts.cwd ?? process.cwd());
    const { rest, overrides, gitDirOverride } = extractInlineConfig(rawArgs, opts.env);
    const sub = rest[0] ?? '';
    const args = rest.slice(1);
    const effectiveDir = gitDirOverride
      ? (path.isAbsolute(gitDirOverride) ? gitDirOverride : path.resolve(cwd, gitDirOverride))
      : cwd;

    if (sub === '--version') return okBytes(Buffer.from('git version 2.47.0.inmemory\n', 'utf8'));

    if (sub === 'init') {
      const bare = args.includes('--bare');
      let branch = 'main';
      let targetDir = cwd;
      for (let i = 0; i < args.length; i++) {
        const a = args[i]!;
        if ((a === '-b' || a === '--initial-branch') && i + 1 < args.length) {
          branch = args[++i]!;
        } else if (a.startsWith('--initial-branch=')) {
          branch = a.slice('--initial-branch='.length);
        } else if (!a.startsWith('-')) {
          targetDir = path.isAbsolute(a) ? a : path.resolve(cwd, a);
        }
      }
      const existing = getRepo(targetDir);
      if (!existing) {
        makeRepo(targetDir, bare, branch);
      }
      return okBytes(Buffer.from(''));
    }

    if (sub === 'clone') {
      let branch: string | undefined;
      let noCheckout = false;
      const pos: string[] = [];
      for (let i = 0; i < args.length; i++) {
        const a = args[i]!;
        if ((a === '-b' || a === '--branch') && i + 1 < args.length) branch = args[++i]!;
        else if (a === '--no-checkout' || a === '-n') noCheckout = true;
        else if (a === '--depth' && i + 1 < args.length) i++;
        else if (a.startsWith('-')) continue;
        else pos.push(a);
      }
      const url = pos[0];
      const dest = pos[1] ? (path.isAbsolute(pos[1]) ? pos[1] : path.resolve(cwd, pos[1])) : path.join(cwd, 'repo');
      if (!url) return failBytes('usage: git clone <repo> [<dir>]');
      const tmpDummy = { config: new Map<string, string>(), dir: cwd } as MemRepo;
      const src = resolveRemoteRepo(tmpDummy, url);
      if ('err' in src) return failBytes(src.err, 128);
      const cloneRepo = makeRepo(dest, false, branch ?? (src.head.kind === 'sym' ? src.head.target.replace(/^refs\/heads\//, '') : 'main'));
      cloneRepo.config.set('remote.origin.url', url);
      for (const [oid, obj] of src.objects) cloneRepo.objects.set(oid, obj);
      for (const [ref, oid] of src.refs) {
        if (ref.startsWith('refs/heads/')) {
          const b = ref.slice('refs/heads/'.length);
          cloneRepo.refs.set(`refs/remotes/origin/${b}`, oid);
        }
      }
      const pickBranch = branch ?? (src.head.kind === 'sym' ? src.head.target.replace(/^refs\/heads\//, '') : undefined);
      const targetOid = pickBranch ? src.refs.get(`refs/heads/${pickBranch}`) : undefined;
      if (pickBranch && targetOid) {
        cloneRepo.refs.set(`refs/heads/${pickBranch}`, targetOid);
        cloneRepo.head = { kind: 'sym', target: `refs/heads/${pickBranch}` };
        cloneRepo.config.set(`branch.${pickBranch}.remote`, 'origin');
        cloneRepo.config.set(`branch.${pickBranch}.merge`, `refs/heads/${pickBranch}`);
        syncHeadFile(cloneRepo);
        if (!noCheckout) {
          const tOid = resolveTreeOid(cloneRepo, targetOid);
          if (tOid) checkoutTreeToDisk(cloneRepo, tOid);
        }
      } else if (pickBranch && branch) {
        return failBytes(`fatal: Remote branch ${branch} not found in upstream origin`, 128);
      }
      return okBytes(Buffer.from(''));
    }

    if (sub === 'ls-remote') {
      const localRepo = getRepo(effectiveDir) ?? ({ config: new Map<string, string>(), dir: effectiveDir } as MemRepo);
      let exitCode = false;
      let headsOnly = false;
      let symref = false;
      const pos: string[] = [];
      for (const a of args) {
        if (a === '--exit-code') exitCode = true;
        else if (a === '--heads') headsOnly = true;
        else if (a === '--symref') symref = true;
        else if (a === '--refs' || a === '--tags' || a === '-q') continue;
        else if (!a.startsWith('-')) pos.push(a);
      }
      const target = pos[0] ?? 'origin';
      const patterns = pos.slice(1);
      const remoteRepo = resolveRemoteRepo(localRepo, target);
      if ('err' in remoteRepo) return failBytes(remoteRepo.err, 128);
      const rows: string[] = [];
      const wantHead = !headsOnly && (patterns.length === 0 || patterns.includes('HEAD'));
      if (wantHead) {
        const rHeadOid = headOid(remoteRepo);
        if (symref && remoteRepo.head.kind === 'sym' && rHeadOid !== undefined) {
          rows.push(`ref: ${remoteRepo.head.target}\tHEAD`);
        }
        if (rHeadOid !== undefined) {
          rows.push(`${rHeadOid}\tHEAD`);
        }
      }
      for (const [ref, oid] of [...remoteRepo.refs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (headsOnly && !ref.startsWith('refs/heads/')) continue;
        if (patterns.length > 0 && !patterns.some((p) => ref === p || ref === `refs/heads/${p}` || ref.endsWith(`/${p}`))) {
          continue;
        }
        rows.push(`${oid}\t${ref}`);
      }
      if (exitCode && rows.length === 0) return failBytes('', 2);
      return okBytes(Buffer.from(rows.join('\n') + (rows.length ? '\n' : ''), 'utf8'));
    }

    const repo = getRepo(effectiveDir) ?? (effectiveDir.endsWith('.git') ? getRepo(path.dirname(effectiveDir)) : undefined);
    if (!repo) {
      return failBytes('fatal: not a git repository (or any of the parent directories): .git', 128);
    }

    switch (sub) {
      case 'config': {
        const filtered = args.filter((a) => a !== '--local' && a !== '--global' && a !== '--system');
        if (filtered[0] === '--get' && filtered[1]) {
          const k = filtered[1].toLowerCase();
          const v = overrides.get(k) ?? repo.config.get(k);
          return v === undefined ? failBytes('', 1) : okBytes(Buffer.from(`${v}\n`, 'utf8'));
        }
        if (filtered[0] === '--unset' && filtered[1]) {
          repo.config.delete(filtered[1].toLowerCase());
          return okBytes(Buffer.alloc(0));
        }
        if (filtered[0] === '--list') {
          const lines = [...repo.config.entries()].map(([k, v]) => `${k}=${v}`);
          return okBytes(Buffer.from(lines.join('\n') + (lines.length ? '\n' : ''), 'utf8'));
        }
        if (filtered.length === 1 && filtered[0]) {
          const k = filtered[0].toLowerCase();
          const v = overrides.get(k) ?? repo.config.get(k);
          return v === undefined ? failBytes('', 1) : okBytes(Buffer.from(`${v}\n`, 'utf8'));
        }
        if (filtered.length >= 2 && filtered[0]) {
          repo.config.set(filtered[0].toLowerCase(), filtered[1]!);
          return okBytes(Buffer.alloc(0));
        }
        return failBytes('usage: git config ...');
      }

      case 'remote': {
        const action = args[0];
        const restArgs = args.slice(1).filter((a) => a !== '--');
        if (action === 'add' && restArgs[0] && restArgs[1]) {
          if (repo.config.has(`remote.${restArgs[0]}.url`)) {
            return failBytes(`error: remote ${restArgs[0]} already exists.`, 3);
          }
          repo.config.set(`remote.${restArgs[0]}.url`, restArgs[1]);
          return okBytes(Buffer.alloc(0));
        }
        if (action === 'get-url') {
          const isPush = restArgs.includes('--push');
          const name = restArgs.find((a) => a !== '--push' && a !== '--all');
          if (!name) return failBytes('usage: git remote get-url <name>');
          const val = (isPush ? repo.config.get(`remote.${name}.pushurl`) : undefined) ?? repo.config.get(`remote.${name}.url`);
          return val === undefined ? failBytes(`error: No such remote '${name}'`, 2) : okBytes(Buffer.from(`${val}\n`, 'utf8'));
        }
        if (action === 'set-url') {
          const isPush = restArgs.includes('--push');
          const pos = restArgs.filter((a) => a !== '--push');
          if (!pos[0] || !pos[1]) return failBytes('usage: git remote set-url [--push] <name> <url>');
          if (!repo.config.has(`remote.${pos[0]}.url`)) {
            return failBytes(`error: No such remote '${pos[0]}'`, 2);
          }
          repo.config.set(`remote.${pos[0]}.${isPush ? 'pushurl' : 'url'}`, pos[1]);
          return okBytes(Buffer.alloc(0));
        }
        if (action === 'remove' && restArgs[0]) {
          repo.config.delete(`remote.${restArgs[0]}.url`);
          repo.config.delete(`remote.${restArgs[0]}.pushurl`);
          return okBytes(Buffer.alloc(0));
        }
        const names = new Set<string>();
        for (const k of repo.config.keys()) {
          const m = k.match(/^remote\.([^.]+)\.url$/);
          if (m) names.add(m[1]!);
        }
        return okBytes(Buffer.from([...names].sort().join('\n') + (names.size ? '\n' : ''), 'utf8'));
      }

      case 'ls-remote': {
        return failBytes('unreachable');
      }

      case 'fetch': {
        const pos = args.filter((a) => a !== '--' && !a.startsWith('-'));
        const remoteName = pos[0] ?? 'origin';
        const refspecs = pos.slice(1);
        const remoteRepo = resolveRemoteRepo(repo, remoteName);
        if ('err' in remoteRepo) return failBytes(remoteRepo.err, 128);
        const isConfiguredRemote = repo.config.has(`remote.${remoteName}.url`);
        const copyAll = refspecs.length === 0;
        if (copyAll) {
          for (const [ref, oid] of remoteRepo.refs.entries()) {
            if (ref.startsWith('refs/heads/')) {
              copyReachableObjects(remoteRepo, repo, oid);
              if (isConfiguredRemote) {
                repo.refs.set(`refs/remotes/${remoteName}/${ref.slice('refs/heads/'.length)}`, oid);
              }
            }
          }
          return okBytes(Buffer.alloc(0));
        }
        for (const rawSpec of refspecs) {
          const force = rawSpec.startsWith('+');
          const spec = force ? rawSpec.slice(1) : rawSpec;
          const [srcPart, dstPart] = spec.split(':');
          const srcRef = srcPart!.startsWith('refs/') ? srcPart! : `refs/heads/${srcPart!}`;
          const oid = remoteRepo.refs.get(srcRef);
          if (!oid) return failBytes(`fatal: couldn't find remote ref ${srcPart!}`, 128);
          copyReachableObjects(remoteRepo, repo, oid);
          if (!dstPart && !isConfiguredRemote) {
            repo.refs.set('FETCH_HEAD', oid);
            continue;
          }
          const dstRef = dstPart
            ? dstPart.startsWith('refs/')
              ? dstPart
              : `refs/remotes/${remoteName}/${dstPart}`
            : `refs/remotes/${remoteName}/${srcRef.replace(/^refs\/heads\//, '')}`;
          const cur = repo.refs.get(dstRef);
          if (!force && cur && cur !== oid && !isAncestor(repo, cur, oid)) {
            return failBytes(`! [rejected] ${srcPart!} -> ${dstRef} (non-fast-forward)`, 1);
          }
          repo.refs.set(dstRef, oid);
        }
        return okBytes(Buffer.alloc(0));
      }

      case 'push': {
        const force = args.includes('--force') || args.includes('-f');
        const pos = args.filter((a) => a !== '--' && !a.startsWith('-'));
        const remoteName = pos[0] ?? 'origin';
        const remoteRepo = resolveRemoteRepo(repo, remoteName);
        if ('err' in remoteRepo) return failBytes(remoteRepo.err, 128);
        const rawSpec = pos[1];
        if (!rawSpec || rawSpec === 'HEAD') {
          if (repo.head.kind !== 'sym') return failBytes('fatal: You are not currently on a branch.', 128);
          const localOid = headOid(repo);
          if (!localOid) return failBytes('error: src refspec HEAD does not match any', 1);
          const dstRef = repo.head.target;
          const remoteOid = remoteRepo.refs.get(dstRef);
          if (!force && remoteOid && remoteOid !== localOid) {
            copyReachableObjects(remoteRepo, repo, remoteOid);
            if (!isAncestor(repo, remoteOid, localOid)) {
              return failBytes(`! [rejected] HEAD -> ${dstRef} (non-fast-forward)`, 1);
            }
          }
          copyReachableObjects(repo, remoteRepo, localOid);
          remoteRepo.refs.set(dstRef, localOid);
          if (repo.config.has(`remote.${remoteName}.url`)) {
            repo.refs.set(`refs/remotes/${remoteName}/${dstRef.replace(/^refs\/heads\//, '')}`, localOid);
          }
          return okBytes(Buffer.alloc(0));
        }
        const isForceSpec = force || rawSpec.startsWith('+');
        const spec = rawSpec.startsWith('+') ? rawSpec.slice(1) : rawSpec;
        const [srcPart, dstPart] = spec.split(':');
        if (srcPart === '' && dstPart) {
          const dstRef = dstPart.startsWith('refs/') ? dstPart : `refs/heads/${dstPart}`;
          remoteRepo.refs.delete(dstRef);
          return okBytes(Buffer.alloc(0));
        }
        const srcOid = resolveRef(repo, srcPart!);
        if (!srcOid) return failBytes(`error: src refspec ${srcPart!} does not match any`, 1);
        const resolvedDst = dstPart === undefined && srcPart === 'HEAD' && repo.head.kind === 'sym'
          ? repo.head.target
          : dstPart
            ? dstPart.startsWith('refs/')
              ? dstPart
              : `refs/heads/${dstPart}`
            : srcPart!.startsWith('refs/')
              ? srcPart!
              : `refs/heads/${srcPart!}`;
        const dstRef = resolvedDst;
        const remoteOid = remoteRepo.refs.get(dstRef);
        if (!isForceSpec && remoteOid && remoteOid !== srcOid) {
          copyReachableObjects(remoteRepo, repo, remoteOid);
          if (!isAncestor(repo, remoteOid, srcOid)) {
            return failBytes(`! [rejected] ${srcPart!} -> ${dstRef} (non-fast-forward)`, 1);
          }
        }
        copyReachableObjects(repo, remoteRepo, srcOid);
        remoteRepo.refs.set(dstRef, srcOid);
        if (repo.config.has(`remote.${remoteName}.url`) && dstRef.startsWith('refs/heads/')) {
          repo.refs.set(`refs/remotes/${remoteName}/${dstRef.slice('refs/heads/'.length)}`, srcOid);
        }
        return okBytes(Buffer.alloc(0));
      }

      case 'hash-object': {
        const write = args.includes('-w');
        const stdin = args.includes('--stdin');
        if (stdin) {
          const buf = Buffer.isBuffer(opts.input) ? opts.input : Buffer.from(opts.input ?? '', 'utf8');
          const oid = write ? storeBlob(repo, buf) : sha1Object('blob', buf);
          return okBytes(Buffer.from(`${oid}\n`, 'utf8'));
        }
        const dashIdx = args.indexOf('--');
        const fileArg = dashIdx >= 0 ? args[dashIdx + 1] : args.filter((a) => !a.startsWith('-'))[0];
        if (!fileArg) return failBytes('fatal: no file given');
        const abs = path.isAbsolute(fileArg) ? fileArg : path.resolve(repo.dir, fileArg);
        if (!fs.existsSync(abs)) return failBytes(`fatal: could not open '${fileArg}' for reading: No such file or directory`, 128);
        const buf = fs.readFileSync(abs);
        const oid = write ? storeBlob(repo, buf) : sha1Object('blob', buf);
        return okBytes(Buffer.from(`${oid}\n`, 'utf8'));
      }

      case 'cat-file':
        return runCatFile(repo, args);

      case 'show': {
        const spec = args.find((a) => !a.startsWith('-'));
        if (!spec) return failBytes('usage: git show <object>');
        return runCatFile(repo, ['-p', spec]);
      }

      case 'ls-tree':
        return runLsTree(repo, args);

      case 'mktree': {
        const nul = args.includes('-z');
        const rawBuf = Buffer.isBuffer(opts.input) ? opts.input : Buffer.from(opts.input ?? '', 'utf8');
        const entries: TreeEntry[] = [];
        if (nul) {
          let start = 0;
          while (start < rawBuf.length) {
            const end = rawBuf.indexOf(0, start);
            const rec = end < 0 ? rawBuf.subarray(start) : rawBuf.subarray(start, end);
            start = end < 0 ? rawBuf.length : end + 1;
            if (rec.length === 0) continue;
            const tab = rec.indexOf(9);
            if (tab < 0) continue;
            const meta = rec.subarray(0, tab).toString('ascii');
            const nameBytes = Buffer.from(rec.subarray(tab + 1));
            const m = meta.match(/^(\d+)\s+(blob|tree|commit)\s+([0-9a-f]{40})$/);
            if (m) {
              entries.push({
                mode: m[1]!,
                type: m[2] as 'blob' | 'tree' | 'commit',
                oid: m[3]!,
                name: nameBytes.toString('utf8'),
                nameBytes,
              });
            }
          }
        } else {
          for (const line of rawBuf.toString('utf8').split(/\r?\n/)) {
            if (line.trim() === '') continue;
            const m = line.match(/^(\d+)\s+(blob|tree|commit)\s+([0-9a-f]{40})\t(.+)$/);
            if (m) entries.push({ mode: m[1]!, type: m[2] as 'blob' | 'tree' | 'commit', oid: m[3]!, name: m[4]! });
          }
        }
        const oid = storeTree(repo, entries);
        return okBytes(Buffer.from(`${oid}\n`, 'utf8'));
      }

      case 'read-tree': {
        const idx = activeIndex(repo, opts.env);
        if (args.includes('--empty')) {
          idx.clear();
          return okBytes(Buffer.alloc(0));
        }
        const spec = args.find((a) => !a.startsWith('-'));
        if (!spec) return failBytes('usage: git read-tree <tree-ish>');
        const treeOid = resolveTreeOid(repo, spec);
        if (!treeOid) return failBytes(`fatal: failed to unpack tree object ${spec}`, 128);
        idx.clear();
        for (const [k, v] of flattenTree(repo, treeOid)) idx.set(k, v);
        return okBytes(Buffer.alloc(0));
      }

      case 'update-index': {
        const idx = activeIndex(repo, opts.env);
        if (args.includes('--cacheinfo')) {
          const ci = args.indexOf('--cacheinfo');
          const a1 = args[ci + 1] ?? '';
          if (a1.includes(',')) {
            const [mode, oid, ...pParts] = a1.split(',');
            idx.set(normRel(pParts.join(',')), { mode: mode!, oid: oid! });
          } else {
            const mode = a1;
            const oid = args[ci + 2]!;
            const p = normRel(args[ci + 3]!);
            idx.set(p, { mode, oid });
          }
          return okBytes(Buffer.alloc(0));
        }
        if (args.includes('--force-remove') || args.includes('--remove')) {
          const dashIdx = args.indexOf('--');
          const targets = dashIdx >= 0 ? args.slice(dashIdx + 1) : args.filter((a) => !a.startsWith('-'));
          for (const t of targets) idx.delete(normRel(t));
          return okBytes(Buffer.alloc(0));
        }
        return okBytes(Buffer.alloc(0));
      }

      case 'write-tree': {
        const idx = activeIndex(repo, opts.env);
        const oid = buildTreeFromFlat(repo, idx);
        return okBytes(Buffer.from(`${oid}\n`, 'utf8'));
      }

      case 'commit-tree': {
        const treeSpec = args[0];
        if (!treeSpec) return failBytes('usage: git commit-tree <tree>');
        const treeOid = resolveTreeOid(repo, treeSpec);
        if (!treeOid) return failBytes(`fatal: not a tree object ${treeSpec}`, 128);
        const parents: string[] = [];
        let message = Buffer.isBuffer(opts.input) ? opts.input.toString('utf8') : (opts.input ?? '');
        for (let i = 1; i < args.length; i++) {
          const a = args[i]!;
          if (a === '-p' && i + 1 < args.length) {
            const pOid = resolveRef(repo, args[++i]!);
            if (!pOid) return failBytes(`fatal: not a valid object name ${args[i]!}`, 128);
            parents.push(pOid);
          } else if (a === '-m' && i + 1 < args.length) {
            message = args[++i]!;
          } else if (a === '-F' && i + 1 < args.length) {
            const f = args[++i]!;
            const abs = path.isAbsolute(f) ? f : path.resolve(repo.dir, f);
            message = fs.readFileSync(abs, 'utf8');
          }
        }
        const author = authorFromEnvAndConfig(repo, overrides, opts.env, 'author');
        const committer = authorFromEnvAndConfig(repo, overrides, opts.env, 'committer');
        const oid = storeCommit(repo, treeOid, parents, author, committer, message);
        return okBytes(Buffer.from(`${oid}\n`, 'utf8'));
      }

      case 'update-ref': {
        if (args[0] === '-d' && args[1]) {
          if (args[1] === 'HEAD') {
            if (repo.head.kind === 'sym') repo.refs.delete(repo.head.target);
          } else {
            repo.refs.delete(args[1]);
          }
          syncHeadFile(repo);
          return okBytes(Buffer.alloc(0));
        }
        const ref = args[0];
        const newSpec = args[1];
        if (!ref || !newSpec) return failBytes('usage: git update-ref <ref> <newvalue>');
        const newOid = resolveRef(repo, newSpec);
        if (!newOid) return failBytes(`fatal: ${newSpec}: not a valid SHA1`, 128);
        if (ref === 'HEAD') {
          if (repo.head.kind === 'sym') repo.refs.set(repo.head.target, newOid);
          else repo.head = { kind: 'oid', oid: newOid };
        } else {
          repo.refs.set(ref, newOid);
        }
        syncHeadFile(repo);
        return okBytes(Buffer.alloc(0));
      }

      case 'symbolic-ref': {
        if (args[0] === 'HEAD' && args[1]) {
          repo.head = { kind: 'sym', target: args[1] };
          syncHeadFile(repo);
          return okBytes(Buffer.alloc(0));
        }
        if (args[0] === 'HEAD' || (args[0] === '--short' && args[1] === 'HEAD')) {
          if (repo.head.kind !== 'sym') return failBytes('fatal: ref HEAD is not a symbolic ref', 128);
          const out = args[0] === '--short' ? repo.head.target.replace(/^refs\/heads\//, '') : repo.head.target;
          return okBytes(Buffer.from(`${out}\n`, 'utf8'));
        }
        return failBytes('unsupported symbolic-ref');
      }

      case 'show-ref': {
        const verify = args.includes('--verify');
        const quiet = args.includes('--quiet') || args.includes('-q');
        const patterns = args.filter((a) => !a.startsWith('-'));
        const rows: string[] = [];
        for (const [ref, oid] of [...repo.refs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
          if (patterns.length > 0 && !patterns.some((p) => (verify ? ref === p : ref.endsWith(p) || ref === p))) continue;
          rows.push(`${oid} ${ref}`);
        }
        if (rows.length === 0) return failBytes('', verify ? 128 : 1);
        return okBytes(Buffer.from(quiet ? '' : `${rows.join('\n')}\n`, 'utf8'));
      }

      case 'for-each-ref': {
        const fmtArg = args.find((a) => a.startsWith('--format='));
        const prefix = args.find((a) => !a.startsWith('-')) ?? '';
        const fmt = fmtArg ? fmtArg.slice('--format='.length) : '%(objectname) %(refname)';
        const rows: string[] = [];
        for (const [ref, oid] of [...repo.refs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
          if (prefix && !ref.startsWith(prefix)) continue;
          rows.push(
            fmt
              .replace(/%\(objectname\)/g, oid)
              .replace(/%\(refname:short\)/g, ref.replace(/^refs\/(heads|tags|remotes)\//, ''))
              .replace(/%\(refname\)/g, ref),
          );
        }
        return okBytes(Buffer.from(rows.join('\n') + (rows.length ? '\n' : ''), 'utf8'));
      }

      case 'merge-base': {
        if (args[0] === '--is-ancestor') {
          const anc = resolveRef(repo, args[1] ?? '');
          const desc = resolveRef(repo, args[2] ?? '');
          if (!anc || !desc) return failBytes('fatal: Not a valid commit name', 128);
          return isAncestor(repo, anc, desc) ? okBytes(Buffer.alloc(0)) : failBytes('', 1);
        }
        const a = resolveRef(repo, args[0] ?? '');
        const b = resolveRef(repo, args[1] ?? '');
        if (!a || !b) return failBytes('', 1);
        const aAnc = collectAncestors(repo, a);
        const queue = [b];
        const seen = new Set<string>();
        while (queue.length > 0) {
          const cur = queue.shift()!;
          if (aAnc.has(cur)) return okBytes(Buffer.from(`${cur}\n`, 'utf8'));
          if (seen.has(cur)) continue;
          seen.add(cur);
          const obj = repo.objects.get(cur);
          if (obj?.type === 'commit') queue.push(...obj.parents);
        }
        return failBytes('', 1);
      }

      case 'rev-parse': {
        const abbrev = args.includes('--abbrev-ref');
        const quiet = args.includes('--quiet') || args.includes('-q');
        if (args.includes('--show-toplevel')) {
          return repo.bare ? failBytes('fatal: this operation must be run in a work tree', 128) : okBytes(Buffer.from(`${repo.dir.replace(/\\/g, '/')}\n`, 'utf8'));
        }
        if (args.includes('--git-dir')) {
          return okBytes(Buffer.from(`${getGitDir(repo.dir).replace(/\\/g, '/')}\n`, 'utf8'));
        }
        const gpIdx = args.indexOf('--git-path');
        if (gpIdx >= 0 && args[gpIdx + 1]) {
          const p = path.join(getGitDir(repo.dir), args[gpIdx + 1]!).replace(/\\/g, '/');
          return okBytes(Buffer.from(`${p}\n`, 'utf8'));
        }
        const specs = args.filter((a) => !a.startsWith('-'));
        const out: string[] = [];
        for (const s of specs) {
          if (abbrev && s === 'HEAD') {
            if (headOid(repo) === undefined) return failBytes(`fatal: ambiguous argument 'HEAD': unknown revision or path not in the working tree.`, 128);
            out.push(repo.head.kind === 'sym' ? repo.head.target.replace(/^refs\/heads\//, '') : 'HEAD');
            continue;
          }
          const oid = resolveRef(repo, s);
          if (!oid) return failBytes(quiet ? '' : `fatal: Needed a single revision (${s})`, 128);
          out.push(oid);
        }
        return okBytes(Buffer.from(out.join('\n') + (out.length ? '\n' : ''), 'utf8'));
      }

      case 'rev-list': {
        const countOnly = args.includes('--count');
        const showParents = args.includes('--parents');
        let limit = Infinity;
        const include = new Set<string>();
        const exclude = new Set<string>();
        let negate = false;
        for (let i = 0; i < args.length; i++) {
          const a = args[i]!;
          if (a === '--count' || a === '--topo-order' || a === '--date-order' || a === '--parents') continue;
          if (a === '--not') {
            negate = !negate;
            continue;
          }
          if (a === '-n' && i + 1 < args.length) {
            limit = Math.max(0, Number(args[++i]!));
            continue;
          }
          if (a.startsWith('-n') && a.length > 2) {
            limit = Math.max(0, Number(a.slice(2)));
            continue;
          }
          const targetSet = negate ? exclude : include;
          if (a === '--all') {
            for (const oid of repo.refs.values()) targetSet.add(oid);
            const h = headOid(repo);
            if (h) targetSet.add(h);
          } else if (a === '--remotes') {
            for (const [ref, oid] of repo.refs) if (ref.startsWith('refs/remotes/')) targetSet.add(oid);
          } else if (a.includes('..')) {
            const [left, right] = a.split('..');
            const lOid = resolveRef(repo, left!);
            const rOid = resolveRef(repo, right!);
            if (lOid) (negate ? include : exclude).add(lOid);
            if (rOid) targetSet.add(rOid);
          } else if (a.startsWith('^')) {
            const eOid = resolveRef(repo, a.slice(1));
            if (eOid) (negate ? include : exclude).add(eOid);
          } else if (!a.startsWith('-')) {
            const oid = resolveRef(repo, a);
            if (!oid) return failBytes(`fatal: bad revision '${a}'`, 128);
            targetSet.add(oid);
          }
        }
        const excluded = new Set<string>();
        for (const e of exclude) for (const a of collectAncestors(repo, e)) excluded.add(a);
        const result: string[] = [];
        const seen = new Set<string>();
        const stack = [...include];
        while (stack.length > 0 && result.length < limit) {
          const cur = stack.pop()!;
          if (seen.has(cur) || excluded.has(cur)) continue;
          seen.add(cur);
          const obj = repo.objects.get(cur);
          if (showParents && obj?.type === 'commit') {
            result.push([cur, ...obj.parents].join(' '));
          } else {
            result.push(cur);
          }
          if (obj?.type === 'commit') for (const p of obj.parents) stack.push(p);
        }
        return okBytes(Buffer.from(countOnly ? `${String(result.length)}\n` : result.join('\n') + (result.length ? '\n' : ''), 'utf8'));
      }

      case 'log': {
        let limit = Infinity;
        let fmt = '%H';
        const dashIdx = args.indexOf('--');
        const headArgs = dashIdx >= 0 ? args.slice(0, dashIdx) : args;
        const pathspecs = dashIdx >= 0 ? args.slice(dashIdx + 1).map(normRel) : [];
        let startRef: string | undefined;
        let excludeRef: string | undefined;
        let allRefs = false;
        let negate = false;
        const extraExcludeOids: string[] = [];
        for (let i = 0; i < headArgs.length; i++) {
          const a = headArgs[i]!;
          if (a === '--all') {
            allRefs = true;
          } else if (a === '--not') {
            negate = !negate;
          } else if (a === '--remotes') {
            if (negate) {
              for (const [ref, oid] of repo.refs) if (ref.startsWith('refs/remotes/')) extraExcludeOids.push(oid);
            }
          } else if (a.startsWith('-n')) {
            const raw = a.length > 2 ? a.slice(2) : headArgs[++i]!;
            limit = Math.max(0, Number(raw));
          } else if (a.startsWith('--max-count=')) {
            limit = Math.max(0, Number(a.slice('--max-count='.length)));
          } else if (a.startsWith('--format=') || a.startsWith('--pretty=format:')) {
            fmt = a.slice(a.indexOf('=') + 1).replace(/^format:/, '');
          } else if (a === '--oneline') {
            fmt = '%h %s';
          } else if (a.includes('..')) {
            const [l, r] = a.split('..');
            excludeRef = l;
            startRef = r;
          } else if (!a.startsWith('-')) {
            if (negate) {
              const oid = resolveRef(repo, a);
              if (oid) extraExcludeOids.push(oid);
            } else {
              startRef = a;
            }
          }
        }
        const seeds: string[] = [];
        if (allRefs) {
          for (const oid of repo.refs.values()) seeds.push(oid);
          const h = headOid(repo);
          if (h) seeds.push(h);
        } else {
          const startOid = startRef ? resolveRef(repo, startRef) : headOid(repo);
          if (startOid) seeds.push(startOid);
        }
        if (seeds.length === 0) return okBytes(Buffer.alloc(0));
        const excluded = excludeRef && resolveRef(repo, excludeRef)
          ? collectAncestors(repo, resolveRef(repo, excludeRef)!)
          : new Set<string>();
        for (const eOid of extraExcludeOids) {
          for (const anc of collectAncestors(repo, eOid)) excluded.add(anc);
        }
        const out: string[] = [];
        const visited = new Set<string>();
        const queue = [...seeds];
        while (queue.length > 0 && out.length < limit) {
          const oid = queue.shift()!;
          if (visited.has(oid) || excluded.has(oid)) continue;
          visited.add(oid);
          const obj = repo.objects.get(oid);
          if (!obj || obj.type !== 'commit') continue;
          if (pathspecs.length > 0) {
            const curTree = obj.tree;
            const parentObj = obj.parents[0] ? repo.objects.get(obj.parents[0]) : undefined;
            const parentTree = parentObj?.type === 'commit' ? parentObj.tree : undefined;
            const changed = pathspecs.some((ps) => {
              const curE = lookupEntryInTree(repo, curTree, ps);
              const parE = parentTree ? lookupEntryInTree(repo, parentTree, ps) : undefined;
              return curE?.oid !== parE?.oid;
            });
            if (!changed) {
              for (const p of obj.parents) queue.push(p);
              continue;
            }
          }
          const subject = obj.message.split(/\r?\n/)[0] ?? '';
          const iso = parseIsoFromSig(obj.author);
          out.push(
            fmt
              .replace(/%H/g, oid)
              .replace(/%h/g, oid.slice(0, 7))
              .replace(/%s/g, subject)
              .replace(/%aI/g, iso)
              .replace(/%ai/g, iso)
              .replace(/%an/g, obj.author.split(' <')[0] ?? ''),
          );
          for (const p of obj.parents) queue.push(p);
        }
        return okBytes(Buffer.from(out.join('\n') + (out.length ? '\n' : ''), 'utf8'));
      }

      case 'checkout': {
        const force = args.includes('-f') || args.includes('--force');
        if (args.includes('--theirs') || args.includes('--ours')) {
          const useTheirs = args.includes('--theirs');
          const dashIdx = args.indexOf('--');
          const targets = (dashIdx >= 0 ? args.slice(dashIdx + 1) : args.filter((a) => !a.startsWith('-'))).map(normRel);
          if (!repo.mergeState) return failBytes('error: path does not have our/their version', 1);
          const sourceMap = useTheirs
            ? repo.mergeState.theirs
            : flattenTree(repo, resolveTreeOid(repo, repo.mergeState.head) ?? '');
          if (!sourceMap) return failBytes('error: merge state missing', 1);
          for (const t of targets) {
            for (const [rel, info] of sourceMap) {
              if (rel === t || rel.startsWith(`${t}/`)) {
                const obj = repo.objects.get(info.oid);
                if (obj?.type === 'blob') {
                  const abs = path.join(repo.dir, ...rel.split('/'));
                  ensureDirSync(path.dirname(abs));
                  fs.writeFileSync(abs, obj.data);
                  repo.index.set(rel, info);
                }
              }
            }
          }
          return okBytes(Buffer.alloc(0));
        }
        if (args.includes('--orphan')) {
          const i = args.indexOf('--orphan');
          const b = args[i + 1];
          if (!b) return failBytes('usage: git checkout --orphan <branch>');
          repo.head = { kind: 'sym', target: `refs/heads/${b}` };
          syncHeadFile(repo);
          return okBytes(Buffer.alloc(0));
        }
        const bIdx = args.indexOf('-b');
        const BIdx = args.indexOf('-B');
        if (bIdx >= 0 || BIdx >= 0) {
          const isForceCreate = BIdx >= 0;
          const idxPos = isForceCreate ? BIdx : bIdx;
          const branchName = args[idxPos + 1];
          const startSpec = args[idxPos + 2];
          if (!branchName) return failBytes('usage: git checkout -b <branch>');
          if (!isForceCreate && repo.refs.has(`refs/heads/${branchName}`)) {
            return failBytes(`fatal: a branch named '${branchName}' already exists`, 128);
          }
          const targetOid = startSpec ? resolveRef(repo, startSpec) : headOid(repo);
          if (startSpec && !targetOid) return failBytes(`fatal: '${startSpec}' is not a commit`, 128);
          if (targetOid) repo.refs.set(`refs/heads/${branchName}`, targetOid);
          repo.head = { kind: 'sym', target: `refs/heads/${branchName}` };
          syncHeadFile(repo);
          if (targetOid) {
            const tOid = resolveTreeOid(repo, targetOid);
            if (tOid) checkoutTreeToDisk(repo, tOid);
          }
          return okBytes(Buffer.alloc(0));
        }
        const target = args.filter((a) => !a.startsWith('-'))[0];
        if (!target) return failBytes('usage: git checkout <branch>');
        if (!force && computeStatus(repo, []).some((l) => !l.startsWith('?? '))) {
          return failBytes('error: Your local changes to the following files would be overwritten by checkout', 1);
        }
        if (repo.refs.has(`refs/heads/${target}`)) {
          const oid = repo.refs.get(`refs/heads/${target}`)!;
          repo.head = { kind: 'sym', target: `refs/heads/${target}` };
          syncHeadFile(repo);
          const tOid = resolveTreeOid(repo, oid);
          if (tOid) checkoutTreeToDisk(repo, tOid);
          return okBytes(Buffer.alloc(0));
        }
        const oid = resolveRef(repo, target);
        if (!oid) return failBytes(`error: pathspec '${target}' did not match any file(s) known to git`, 1);
        repo.head = { kind: 'oid', oid };
        syncHeadFile(repo);
        const tOid = resolveTreeOid(repo, oid);
        if (tOid) checkoutTreeToDisk(repo, tOid);
        return okBytes(Buffer.alloc(0));
      }

      case 'branch': {
        if (args.includes('--show-current')) {
          return okBytes(Buffer.from(repo.head.kind === 'sym' ? `${repo.head.target.replace(/^refs\/heads\//, '')}\n` : '', 'utf8'));
        }
        const mIdx = args.indexOf('-M') >= 0 ? args.indexOf('-M') : args.indexOf('-m');
        if (mIdx >= 0 && args[mIdx + 1]) {
          const newName = args[mIdx + 1]!;
          const oldRef = repo.head.kind === 'sym' ? repo.head.target : undefined;
          const oid = oldRef ? repo.refs.get(oldRef) : headOid(repo);
          if (oldRef) repo.refs.delete(oldRef);
          if (oid) repo.refs.set(`refs/heads/${newName}`, oid);
          repo.head = { kind: 'sym', target: `refs/heads/${newName}` };
          syncHeadFile(repo);
          return okBytes(Buffer.alloc(0));
        }
        const lines: string[] = [];
        for (const ref of [...repo.refs.keys()].sort()) {
          if (ref.startsWith('refs/heads/')) {
            const name = ref.slice('refs/heads/'.length);
            const cur = repo.head.kind === 'sym' && repo.head.target === ref;
            lines.push(`${cur ? '* ' : '  '}${name}`);
          } else if (args.includes('-a') && ref.startsWith('refs/remotes/')) {
            lines.push(`  remotes/${ref.slice('refs/remotes/'.length)}`);
          }
        }
        return okBytes(Buffer.from(lines.join('\n') + (lines.length ? '\n' : ''), 'utf8'));
      }

      case 'reset': {
        const hard = args.includes('--hard');
        const targetSpec = args.find((a) => !a.startsWith('-')) ?? 'HEAD';
        const oid = resolveRef(repo, targetSpec);
        if (!oid) return failBytes(`fatal: ambiguous argument '${targetSpec}'`, 128);
        if (repo.head.kind === 'sym') repo.refs.set(repo.head.target, oid);
        else repo.head = { kind: 'oid', oid };
        repo.mergeState = null;
        syncHeadFile(repo);
        if (hard) {
          const tOid = resolveTreeOid(repo, oid);
          if (tOid) checkoutTreeToDisk(repo, tOid);
        }
        return okBytes(Buffer.alloc(0));
      }

      case 'clean': {
        const dashIdx = args.indexOf('--');
        const pathspecs = dashIdx >= 0 ? args.slice(dashIdx + 1).map(normRel) : [];
        const wtFiles = listWorktreeFiles(repo.dir);
        for (const rel of wtFiles) {
          if (!matchPathspecs(rel, pathspecs)) continue;
          if (!repo.index.has(rel)) {
            const abs = path.join(repo.dir, ...rel.split('/'));
            fs.rmSync(abs, { force: true });
            removeEmptyDirsUp(path.dirname(abs), repo.dir);
          }
        }
        return okBytes(Buffer.alloc(0));
      }

      case 'add': {
        const all = args.includes('-A') || args.includes('--all') || args.includes('.');
        const dashIdx = args.indexOf('--');
        const targets = dashIdx >= 0
          ? args.slice(dashIdx + 1).map(normRel)
          : args.filter((a) => !a.startsWith('-')).map(normRel);
        const wtFiles = new Set(listWorktreeFiles(repo.dir));
        if (all || targets.includes('.')) {
          for (const rel of [...repo.index.keys()]) {
            if (!wtFiles.has(rel)) repo.index.delete(rel);
          }
          for (const rel of wtFiles) {
            const data = fs.readFileSync(path.join(repo.dir, ...rel.split('/')));
            repo.index.set(rel, { mode: '100644', oid: storeBlob(repo, data) });
          }
          return okBytes(Buffer.alloc(0));
        }
        for (const t of targets) {
          for (const rel of wtFiles) {
            if (rel === t || rel.startsWith(`${t}/`)) {
              const data = fs.readFileSync(path.join(repo.dir, ...rel.split('/')));
              repo.index.set(rel, { mode: '100644', oid: storeBlob(repo, data) });
            }
          }
          for (const rel of [...repo.index.keys()]) {
            if ((rel === t || rel.startsWith(`${t}/`)) && !wtFiles.has(rel)) {
              repo.index.delete(rel);
            }
          }
        }
        return okBytes(Buffer.alloc(0));
      }

      case 'rm': {
        const dashIdx = args.indexOf('--');
        const targets = (dashIdx >= 0 ? args.slice(dashIdx + 1) : args.filter((a) => !a.startsWith('-'))).map(normRel);
        const cached = args.includes('--cached');
        for (const t of targets) {
          for (const rel of [...repo.index.keys()]) {
            if (t === '.' || t === '' || rel === t || rel.startsWith(`${t}/`)) {
              repo.index.delete(rel);
              if (!cached) {
                const abs = path.join(repo.dir, ...rel.split('/'));
                fs.rmSync(abs, { force: true });
                removeEmptyDirsUp(path.dirname(abs), repo.dir);
              }
            }
          }
        }
        return okBytes(Buffer.alloc(0));
      }

      case 'commit': {
        const allowEmpty = args.includes('--allow-empty');
        let message = '';
        const dashIdx = args.indexOf('--');
        const pathspecs = dashIdx >= 0 ? args.slice(dashIdx + 1).map(normRel) : [];
        const optArgs = dashIdx >= 0 ? args.slice(0, dashIdx) : args;
        for (let i = 0; i < optArgs.length; i++) {
          const a = optArgs[i]!;
          if (a === '-m' && i + 1 < optArgs.length) message = optArgs[++i]!;
          else if (a === '-F' && i + 1 < optArgs.length) {
            const f = optArgs[++i]!;
            message = fs.readFileSync(path.isAbsolute(f) ? f : path.resolve(repo.dir, f), 'utf8');
          }
        }
        const curHead = headOid(repo);
        const curTree = curHead ? resolveTreeOid(repo, curHead) : undefined;
        let commitIndex = repo.index;
        if (pathspecs.length > 0) {
          commitIndex = curTree ? flattenTree(repo, curTree) : new Map();
          for (const ps of pathspecs) {
            const abs = path.join(repo.dir, ...ps.split('/'));
            if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
              const data = fs.readFileSync(abs);
              const oid = storeBlob(repo, data);
              commitIndex.set(ps, { mode: '100644', oid });
              repo.index.set(ps, { mode: '100644', oid });
            } else {
              commitIndex.delete(ps);
              repo.index.delete(ps);
            }
          }
        }
        const treeOid = buildTreeFromFlat(repo, commitIndex);
        if (!allowEmpty && curTree !== undefined && curTree === treeOid && !repo.mergeState) {
          return failBytes('nothing to commit, working tree clean', 1);
        }
        const parents: string[] = [];
        if (curHead) parents.push(curHead);
        if (repo.mergeState && repo.mergeState.oid !== curHead) parents.push(repo.mergeState.oid);
        const author = authorFromEnvAndConfig(repo, overrides, opts.env, 'author');
        const committer = authorFromEnvAndConfig(repo, overrides, opts.env, 'committer');
        const defaultMsg = repo.mergeState ? `Merge commit '${repo.mergeState.oid.slice(0, 7)}'` : 'commit';
        const oid = storeCommit(repo, treeOid, parents, author, committer, message || defaultMsg);
        if (repo.head.kind === 'sym') repo.refs.set(repo.head.target, oid);
        else repo.head = { kind: 'oid', oid };
        repo.mergeState = null;
        syncHeadFile(repo);
        return okBytes(Buffer.from(`[commit ${oid.slice(0, 7)}] ${message}\n`, 'utf8'));
      }

      case 'merge': {
        if (args.includes('--abort')) {
          if (repo.mergeState) {
            const tOid = resolveTreeOid(repo, repo.mergeState.head);
            if (tOid) checkoutTreeToDisk(repo, tOid);
            repo.mergeState = null;
          }
          return okBytes(Buffer.alloc(0));
        }
        const ffOnly = args.includes('--ff-only');
        const noCommit = args.includes('--no-commit');
        const allowUnrelated = args.includes('--allow-unrelated-histories');
        const targetSpec = args.filter((a, i) => !a.startsWith('-') && args[i - 1] !== '-m')[0];
        if (!targetSpec) return failBytes('usage: git merge <commit>');
        const targetOid = resolveRef(repo, targetSpec);
        if (!targetOid) return failBytes(`merge: ${targetSpec} - not something we can merge`, 1);
        const curHead = headOid(repo);
        if (!curHead) {
          if (repo.head.kind === 'sym') repo.refs.set(repo.head.target, targetOid);
          else repo.head = { kind: 'oid', oid: targetOid };
          syncHeadFile(repo);
          const tOid = resolveTreeOid(repo, targetOid);
          if (tOid) checkoutTreeToDisk(repo, tOid);
          return okBytes(Buffer.alloc(0));
        }
        if (isAncestor(repo, targetOid, curHead)) {
          return okBytes(Buffer.from('Already up to date.\n', 'utf8'));
        }
        if (isAncestor(repo, curHead, targetOid)) {
          if (ffOnly) {
            const curFlat = flattenTree(repo, resolveTreeOid(repo, curHead) ?? '');
            const tgtFlat = flattenTree(repo, resolveTreeOid(repo, targetOid) ?? '');
            for (const [rel, tgtInfo] of tgtFlat) {
              const curInfo = curFlat.get(rel);
              if (curInfo && curInfo.oid !== tgtInfo.oid) {
                const abs = path.join(repo.dir, ...rel.split('/'));
                if (fs.existsSync(abs)) {
                  const diskOid = sha1Object('blob', fs.readFileSync(abs));
                  if (diskOid !== curInfo.oid) {
                    return failBytes(`error: Your local changes to the following files would be overwritten by merge:\n\t${rel}\nAborting`, 1);
                  }
                }
              }
            }
          }
          if (repo.head.kind === 'sym') repo.refs.set(repo.head.target, targetOid);
          else repo.head = { kind: 'oid', oid: targetOid };
          syncHeadFile(repo);
          const tOid = resolveTreeOid(repo, targetOid);
          if (tOid) checkoutTreeToDisk(repo, tOid);
          return okBytes(Buffer.from(`Fast-forward ${curHead.slice(0, 7)}..${targetOid.slice(0, 7)}\n`, 'utf8'));
        }
        if (ffOnly) {
          return failBytes('fatal: Not possible to fast-forward, aborting.', 128);
        }
        const curAnc = collectAncestors(repo, curHead);
        const tgtAnc = collectAncestors(repo, targetOid);
        let hasCommon = false;
        for (const a of curAnc) if (tgtAnc.has(a)) { hasCommon = true; break; }
        if (!hasCommon && !allowUnrelated) {
          return failBytes('fatal: refusing to merge unrelated histories', 128);
        }
        // Merge trees (prefer target on disjoint paths; conflict only if both differ from base or both present with different OIDs without base).
        const curFlat = flattenTree(repo, resolveTreeOid(repo, curHead)!);
        const tgtFlat = flattenTree(repo, resolveTreeOid(repo, targetOid)!);
        const merged = new Map(curFlat);
        const conflicts: string[] = [];
        for (const [rel, info] of tgtFlat) {
          const mine = merged.get(rel);
          if (mine && mine.oid !== info.oid) {
            conflicts.push(rel);
          } else {
            merged.set(rel, info);
          }
        }
        if (conflicts.length > 0) {
          repo.index = merged;
          for (const [rel, info] of merged) {
            if (!inSparseCone(repo, rel)) continue;
            const obj = repo.objects.get(info.oid);
            if (obj?.type === 'blob') {
              const abs = path.join(repo.dir, ...rel.split('/'));
              ensureDirSync(path.dirname(abs));
              fs.writeFileSync(abs, obj.data);
            }
          }
          repo.mergeState = { oid: targetOid, head: curHead, theirs: tgtFlat, conflicts };
          return failBytes(conflicts.map((c) => `CONFLICT (content): Merge conflict in ${c}`).join('\n'), 1);
        }
        repo.index = merged;
        for (const [rel, info] of merged) {
          const obj = repo.objects.get(info.oid);
          if (obj?.type === 'blob') {
            const abs = path.join(repo.dir, ...rel.split('/'));
            ensureDirSync(path.dirname(abs));
            fs.writeFileSync(abs, obj.data);
          }
        }
        if (noCommit) {
          repo.mergeState = { oid: targetOid, head: curHead };
          return okBytes(Buffer.from('Automatic merge went well; stopped before committing as requested\n', 'utf8'));
        }
        const mIdx = args.indexOf('-m');
        const msg = mIdx >= 0 && args[mIdx + 1] ? args[mIdx + 1]! : `Merge ${targetSpec}`;
        const treeOid = buildTreeFromFlat(repo, merged);
        const author = authorFromEnvAndConfig(repo, overrides, opts.env, 'author');
        const committer = authorFromEnvAndConfig(repo, overrides, opts.env, 'committer');
        const oid = storeCommit(repo, treeOid, [curHead, targetOid], author, committer, msg);
        if (repo.head.kind === 'sym') repo.refs.set(repo.head.target, oid);
        else repo.head = { kind: 'oid', oid };
        syncHeadFile(repo);
        return okBytes(Buffer.from(`Merge made (${oid.slice(0, 7)})\n`, 'utf8'));
      }

      case 'pull': {
        const pos = args.filter((a) => a !== '--' && !a.startsWith('-'));
        const remoteName = pos[0] ?? 'origin';
        const branchName = pos[1] ?? (repo.head.kind === 'sym' ? repo.head.target.replace(/^refs\/heads\//, '') : '');
        const fRes = execCore('git', ['fetch', remoteName, ...(branchName ? [branchName] : [])], opts);
        if (fRes.code !== 0) return fRes;
        if (branchName) {
          return execCore('git', ['merge', ...(args.includes('--ff-only') ? ['--ff-only'] : []), `refs/remotes/${remoteName}/${branchName}`], opts);
        }
        return okBytes(Buffer.alloc(0));
      }

      case 'status': {
        const dashIdx = args.indexOf('--');
        const pathspecs = dashIdx >= 0 ? args.slice(dashIdx + 1) : [];
        const lines = computeStatus(repo, pathspecs);
        const nul = args.includes('-z');
        return okBytes(Buffer.from(lines.join(nul ? '\0' : '\n') + (lines.length ? (nul ? '\0' : '\n') : ''), 'utf8'));
      }

      case 'diff': {
        const nameOnly = args.includes('--name-only');
        const cached = args.includes('--cached') || args.includes('--staged');
        const quiet = args.includes('--quiet');
        const unmergedOnly = args.some((a) => a === '--diff-filter=U');
        if (unmergedOnly) {
          const list = repo.mergeState?.conflicts ?? [];
          if (quiet) return list.length > 0 ? failBytes('', 1) : okBytes(Buffer.alloc(0));
          return okBytes(Buffer.from(list.join('\n') + (list.length ? '\n' : ''), 'utf8'));
        }
        if (cached) {
          const headId = headOid(repo);
          const headFlat = headId
            ? flattenTree(repo, resolveTreeOid(repo, headId) ?? '')
            : new Map<string, { mode: string; oid: string }>();
          const all = new Set([...headFlat.keys(), ...repo.index.keys()]);
          const changed: string[] = [];
          for (const rel of [...all].sort()) {
            if (headFlat.get(rel)?.oid !== repo.index.get(rel)?.oid) changed.push(rel);
          }
          if (quiet) return changed.length > 0 ? failBytes('', 1) : okBytes(Buffer.alloc(0));
          return okBytes(Buffer.from(changed.join('\n') + (changed.length ? '\n' : ''), 'utf8'));
        }
        const lines = computeStatus(repo, []);
        if (quiet) return lines.length > 0 ? failBytes('', 1) : okBytes(Buffer.alloc(0));
        if (nameOnly) {
          return okBytes(Buffer.from(lines.map((l) => l.slice(3)).join('\n') + (lines.length ? '\n' : ''), 'utf8'));
        }
        return okBytes(Buffer.from(lines.join('\n') + (lines.length ? '\n' : ''), 'utf8'));
      }

      case 'ls-files': {
        const showTag = args.includes('-t');
        const rows = [...repo.index.keys()]
          .sort()
          .map((rel) => {
            if (!showTag) return rel;
            return `${inSparseCone(repo, rel) ? 'H' : 'S'} ${rel}`;
          });
        return okBytes(Buffer.from(rows.join('\n') + (rows.length ? '\n' : ''), 'utf8'));
      }

      case 'sparse-checkout': {
        const action = args[0];
        if (action === 'disable') {
          repo.sparseCone = null;
          repo.config.delete('core.sparsecheckout');
          const h = headOid(repo);
          const t = h ? resolveTreeOid(repo, h) : undefined;
          if (t) checkoutTreeToDisk(repo, t);
          return okBytes(Buffer.alloc(0));
        }
        if (action === 'init') {
          repo.sparseCone = repo.sparseCone ?? [];
          repo.config.set('core.sparsecheckout', 'true');
          return okBytes(Buffer.alloc(0));
        }
        if (action === 'set') {
          const dirs = args.slice(1).filter((a) => !a.startsWith('-')).map(normRel).filter(Boolean);
          repo.sparseCone = dirs;
          repo.config.set('core.sparsecheckout', 'true');
          if (!repo.bare) {
            const scFile = path.join(repo.dir, '.git', 'info', 'sparse-checkout');
            ensureDirSync(path.dirname(scFile));
            const content = ['/*', '!/*/', ...dirs.map((d) => `/${d}/`)].join('\n') + '\n';
            fs.writeFileSync(scFile, content, 'utf8');
          }
          const h = headOid(repo);
          const t = h ? resolveTreeOid(repo, h) : undefined;
          if (t) checkoutTreeToDisk(repo, t);
          return okBytes(Buffer.alloc(0));
        }
        if (action === 'list') {
          const dirs = repo.sparseCone ?? [];
          return okBytes(Buffer.from(dirs.join('\n') + (dirs.length ? '\n' : ''), 'utf8'));
        }
        return okBytes(Buffer.alloc(0));
      }

      default:
        return failBytes(`in-memory-git: unsupported subcommand '${sub}' (args: ${args.join(' ')})`, 1);
    }
  }

  const exec: GitExecFn = async (cmd, args, opts) => {
    const res = execCore(cmd, args, opts);
    return res.code === 0
      ? ok(res.stdout.toString('utf8'), res.stderr)
      : fail(res.stderr, res.code, res.stdout.toString('utf8'));
  };

  const execBytes: GitBytesExecFn = async (workdir, args, opts?: GitBytesOptions) => {
    if (opts?.signal?.aborted) return failBytes('aborted', 130);
    return execCore('git', args, { cwd: workdir });
  };

  function commitIntoBare(
    bareDir: string,
    branch: string,
    updates: Record<string, string | Buffer | null>,
    message = 'seed',
  ): string {
    let repo = getRepo(bareDir);
    if (!repo) repo = makeRepo(bareDir, true, branch);
    const parent = repo.refs.get(`refs/heads/${branch}`);
    const flat = parent
      ? flattenTree(repo, resolveTreeOid(repo, parent)!)
      : new Map<string, { readonly mode: string; readonly oid: string }>();
    for (const [relRaw, body] of Object.entries(updates)) {
      const rel = normRel(relRaw);
      if (body === null) {
        flat.delete(rel);
      } else {
        const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
        flat.set(rel, { mode: '100644', oid: storeBlob(repo, buf) });
      }
    }
    const treeOid = buildTreeFromFlat(repo, flat);
    commitTick += 1;
    const sig = parseAuthorLine('Test', 'test@local', commitTick);
    const oid = storeCommit(repo, treeOid, parent ? [parent] : [], sig, sig, message);
    repo.refs.set(`refs/heads/${branch}`, oid);
    if (!repo.refs.has('refs/heads/main') && repo.head.kind === 'sym' && repo.head.target === `refs/heads/${branch}`) {
      syncHeadFile(repo);
    }
    return oid;
  }

  return {
    exec,
    execBytes,
    initBare(bareDir) {
      if (!getRepo(bareDir)) makeRepo(bareDir, true, 'main');
    },
    seedRemote(bareDir, branch, files, message = 'seed') {
      return commitIntoBare(bareDir, branch, files, message);
    },
    commitIntoBare,
    remoteTree(bareDir, branch) {
      const repo = getRepo(bareDir);
      if (!repo) return [];
      const oid = repo.refs.get(`refs/heads/${branch}`);
      if (!oid) return [];
      const tOid = resolveTreeOid(repo, oid);
      if (!tOid) return [];
      return [...flattenTree(repo, tOid).keys()].sort();
    },
    remoteBlobBytes(bareDir, branch, relPath) {
      const repo = getRepo(bareDir);
      if (!repo) throw new Error(`remote repo not found: ${bareDir}`);
      const oid = repo.refs.get(`refs/heads/${branch}`);
      if (!oid) throw new Error(`branch not found: ${branch}`);
      const tOid = resolveTreeOid(repo, oid);
      const entry = tOid ? lookupEntryInTree(repo, tOid, relPath) : undefined;
      if (!entry || entry.type !== 'blob') throw new Error(`blob not found: ${branch}:${relPath}`);
      const obj = repo.objects.get(entry.oid);
      if (!obj || obj.type !== 'blob') throw new Error(`blob object missing: ${entry.oid}`);
      return Buffer.from(obj.data);
    },
    remoteBlob(bareDir, branch, relPath) {
      return this.remoteBlobBytes(bareDir, branch, relPath).toString('utf8');
    },
    corruptObject(repoDir, oid, badData = Buffer.from('corrupt-bytes')) {
      const repo = getRepo(repoDir);
      if (!repo) throw new Error(`repo not found: ${repoDir}`);
      repo.objects.set(oid, { type: 'blob', data: Buffer.from(badData) });
    },
    hasRepo(dir) {
      return getRepo(dir) !== undefined;
    },
    refsOf(dir) {
      const repo = getRepo(dir);
      if (!repo) return {};
      return Object.fromEntries([...repo.refs.entries()].sort());
    },
    gitSync(dir, args, input) {
      const res = execCore('git', args, { cwd: dir, ...(input === undefined ? {} : { input }) });
      if (res.code !== 0) {
        throw new Error(`in-memory git ${args.join(' ')} failed (${String(res.code)}): ${res.stderr}`);
      }
      return res.stdout.toString('utf8').trim();
    },
    gitSyncBytes(dir, args, input) {
      const res = execCore('git', args, { cwd: dir, ...(input === undefined ? {} : { input }) });
      if (res.code !== 0) {
        throw new Error(`in-memory git ${args.join(' ')} failed (${String(res.code)}): ${res.stderr}`);
      }
      return res.stdout;
    },
  };
}

/**
 * 极速真实 git.exe 建仓（单进程 `git init --bare` + `git fast-import`），
 * 专供真实 git 契约测试与一致性对拍使用，避免反复 spawn add/commit。
 */
export function seedRealGitRemoteFast(
  bareDir: string,
  branch: string,
  files: Record<string, string | Buffer>,
  message = 'seed',
): string {
  fs.mkdirSync(bareDir, { recursive: true });
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@local',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@local',
  };
  if (!fs.existsSync(path.join(bareDir, 'HEAD'))) {
    execFileSync('git', ['init', '--bare', '-q', '-b', branch, bareDir], { env });
  }
  const chunks: Buffer[] = [];
  const msgBuf = Buffer.from(`${message}\n`, 'utf8');
  chunks.push(
    Buffer.from(
      `commit refs/heads/${branch}\n` +
        `committer Test <test@local> 1700000001 +0000\n` +
        `data ${String(msgBuf.byteLength)}\n`,
      'utf8',
    ),
  );
  chunks.push(msgBuf);
  chunks.push(Buffer.from('\n', 'utf8'));
  for (const [relRaw, body] of Object.entries(files).sort((a, b) => a[0].localeCompare(b[0]))) {
    const rel = normRel(relRaw);
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
    chunks.push(Buffer.from(`M 100644 inline ${rel}\ndata ${String(buf.byteLength)}\n`, 'utf8'));
    chunks.push(buf);
    chunks.push(Buffer.from('\n', 'utf8'));
  }
  chunks.push(Buffer.from('done\n', 'utf8'));
  execFileSync('git', ['fast-import', '--quiet'], { cwd: bareDir, input: Buffer.concat(chunks), env });
  return execFileSync('git', ['rev-parse', `refs/heads/${branch}`], { cwd: bareDir, encoding: 'utf8', env }).trim();
}

/** 创建带独立裸远端与 v2 工作副本路径的测试环境（零子进程）。 */
export function makeMemGitEnv(
  hub: InMemoryGitHub,
  prefix = 'dsh-memgit-',
): { root: string; bare: string; workdir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const bare = path.join(root, 'remote.git');
  const workdir = path.join(root, 'sync', 'v2', 'work');
  hub.initBare(bare);
  return { root, bare, workdir };
}

/** 构造注入 `InMemoryGitHub` 的 `providerFactory`（供 `createHostPinnedRemoteCommitTreeSource` 等工厂使用）。 */
export function memProviderFactory(hub: InMemoryGitHub): (spec: ProviderSpec) => SyncProvider {
  return (spec) => {
    if (spec.kind === 'git') {
      return createProvider({ ...spec, exec: hub.exec, execBytes: hub.execBytes });
    }
    return createProvider(spec);
  };
}

/** 内存版 `GitBlobReader`（供 `remote-timeline.ts` 使用，零子进程）。 */
export function memReadBlob(hub: InMemoryGitHub): (workDir: string, spec: string, timeoutMs: number) => Promise<Uint8Array | null> {
  return async (workDir, spec) => {
    const res = await hub.execBytes(workDir, ['cat-file', 'blob', spec]);
    return res.code === 0 ? new Uint8Array(res.stdout) : null;
  };
}

/** 内存版 `advanceRemote`：将远端分支检出至临时目录执行 `mutate`，再提交回裸仓（零子进程）。 */
export async function advanceMemRemote(
  hub: InMemoryGitHub,
  bare: string,
  branch: string,
  mutate: (dir: string) => Promise<void>,
  message = 'advance',
): Promise<string> {
  const seed = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem-adv-'));
  try {
    await hub.exec('git', ['clone', '-q', '-b', branch, bare, seed], { cwd: os.tmpdir() });
    await mutate(seed);
    hub.gitSync(seed, ['add', '-A']);
    hub.gitSync(seed, ['commit', '-q', '-m', message]);
    hub.gitSync(seed, ['push', '-q', 'origin', `HEAD:refs/heads/${branch}`]);
    return hub.gitSync(seed, ['rev-parse', 'HEAD']);
  } finally {
    fs.rmSync(seed, { recursive: true, force: true });
  }
}

/** 执行一次真实 `git` 原始字节命令（仅用于 `git-real-contract.test.ts`）。 */
export function runRealGitBytesAsync(workdir: string, args: readonly string[]): Promise<GitBytesResult> {
  return new Promise((resolve) => {
    const child = spawn('git', [...args], {
      cwd: workdir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' },
    });
    const out: Buffer[] = [];
    let err = '';
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => (err += c.toString('utf8')));
    child.on('close', (code) => resolve({ code: code ?? 1, stdout: Buffer.concat(out), stderr: err }));
    child.on('error', (e) => resolve({ code: 1, stdout: Buffer.alloc(0), stderr: String(e) }));
  });
}
