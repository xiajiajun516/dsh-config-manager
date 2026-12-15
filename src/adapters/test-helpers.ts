/**
 * 适配器测试基础设施（仿 src/core/smoke.test.ts 的内存 mock 门面）。
 * 仅供 src/adapters/*.test.ts 使用，不参与生产构建语义。
 */
import { normalizePath } from '../utils/paths.ts';
import { createLogger, type Logger } from '../utils/logger.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { zhMsg } from '../core/messages.ts';
import type { ExtrasDirEntry, ExtrasIoPort } from './extras.ts';
import { USER_PATCH_FILE } from '../core/patch-layers.ts';
import type { PatchChainRead } from '../core/patch-chain.ts';
import type {
  CredentialsFacade, FileSystemFacade, HostContext, ImportContext, NamespaceInfo,
  PatchFileFacade, PluginInfo, PluginsFacade, SettingsFacade, Snapshot,
  SnapshotStore, WorkspaceFacade,
} from '../core/types.ts';
import type { Manifest, SectionId, WorkspaceRecord } from '../schema/types.ts';

export class MemFs implements FileSystemFacade {
  files = new Map<string, Uint8Array>();
  /** 可选（issue #37）：详细的链接遍历。测试按需注入；缺省走 listRecursive 回退路径。 */
  listRecursiveDetailed?: FileSystemFacade['listRecursiveDetailed'];
  /** 可选（issue #45）：建缺失目录能力。测试按需注入；缺省维持「宿主不支持该能力」的旧行为。 */
  ensureDir?: FileSystemFacade['ensureDir'];
  /** 可选（issue #45）：绝对路径 realpath。测试按需注入；缺省维持「宿主不支持」的旧行为。 */
  realpathDir?: FileSystemFacade['realpathDir'];
  /** 可选（只读预览）：目录体积上界。测试按需注入；缺省维持「宿主不支持」的旧行为（`link:` 体积按 0）。 */
  dirSizeBytes?: FileSystemFacade['dirSizeBytes'];
  /** 可选：宿主只提供 `statInfo`（没有 `mtimeMs`）时的「体积 + 时间」探测。测试按需注入。 */
  statInfo?: FileSystemFacade['statInfo'];
  readonly homeDir: string;
  constructor(homeDir: string) {
    this.homeDir = homeDir;
  }
  private key(p: string): string {
    return normalizePath(p.startsWith(this.homeDir) ? p : `${this.homeDir}/${p}`);
  }
  async readFile(relPath: string): Promise<Uint8Array> {
    const v = this.files.get(this.key(relPath));
    // 与真实门面一致：缺失必须是 **ENOENT**（带 code），不是裸 Error ——
    // 生产侧按 errno 区分「不存在」（可 Create）与「读不出」（必须拒绝覆盖）。
    if (v === undefined) throw Object.assign(new Error(`ENOENT: ${relPath}`), { code: 'ENOENT' });
    return v;
  }
  async writeFile(relPath: string, data: Uint8Array, _options?: { symlink?: 'follow' | 'reject' }): Promise<void> {
    this.files.set(this.key(relPath), data);
  }
  async exists(relPath: string): Promise<boolean> {
    const key = this.key(relPath);
    if (this.files.has(key)) return true;
    // 与真实门面一致：**目录**只要含有文件就算存在。
    // 反例驱动：会话比对按目录探测「本机是否已有该会话」（sessions.localSessionDir），
    // 只认精确文件键会把「同名会话就在本机」误判成 new。
    const prefix = `${key}/`;
    for (const candidate of this.files.keys()) {
      if (candidate.startsWith(prefix)) return true;
    }
    return false;
  }
  async copy(from: string, to: string): Promise<void> {
    const v = this.files.get(this.key(from));
    if (v === undefined) throw new Error(`ENOENT: ${from}`);
    this.files.set(this.key(to), v);
  }
  async remove(relPath: string): Promise<void> {
    this.files.delete(this.key(relPath));
  }
  /**
   * 测试用 mtime 表（key 与 files 同一规则）。**未登记的文件返回 null**，
   * 与真实门面「读不到时间」同语义 —— 让「把未知当最旧」这类缺陷在测试里必然暴露。
   */
  linkTargets = new Map<string, string>();
  mtimes = new Map<string, number>();
  /** 测试助手：登记某文件的 mtime（null = 恢复为「读不到」） */
  setMtime(relPath: string, ms: number | null): void {
    if (ms === null) this.mtimes.delete(this.key(relPath));
    else this.mtimes.set(this.key(relPath), ms);
  }
  async mtimeMs(relPath: string): Promise<number | null> {
    return this.mtimes.get(this.key(relPath)) ?? null;
  }
  /**
   * 文件字节数（只读预览用）。
   *
   * 语义与真实门面一致：**读不到 → null**（不返回 0）—— 0 会让字节闸门少算，
   * 让预览把本该剔除的单元也列出来，与真实导出分叉。
   */
  async statSize(relPath: string): Promise<number | null> {
    const v = this.files.get(this.key(relPath));
    return v === undefined ? null : v.byteLength;
  }
  async listRecursive(dir: string): Promise<string[]> {
    const base = normalizePath(this.homeDir);
    const prefix = normalizePath(dir) === '' ? base : `${base}/${normalizePath(dir)}`;
    const out: string[] = [];
    for (const k of this.files.keys()) {
      if (k === prefix || k.startsWith(prefix + '/')) {
        out.push(k.slice(base.length).replace(/^[\\/]+/, ''));
      }
    }
    return out.sort();
  }
  async mkdir(): Promise<void> { /* 内存实现无需建目录 */ }
}

/** ns.set 时自动注册（有值即视为对应插件已激活；对齐真实 dsh-settings 的注册语义） */
class AutoRegisterMap extends Map<string, { value: unknown; base?: unknown; revision: number; applies?: string[]; secrets: { path: string[]; set: boolean }[] }> {
  private readonly registered: Set<string>;
  constructor(registered: Set<string>) {
    super();
    this.registered = registered;
  }
  override set(key: string, value: { value: unknown; base?: unknown; revision: number; applies?: string[]; secrets: { path: string[]; set: boolean }[] }): this {
    this.registered.add(key);
    return super.set(key, value);
  }
}

export class MemSettings implements SettingsFacade {
  /** 已注册命名空间（对齐真实 dsh-settings：插件激活时注册；未注册的 describe/replace 抛错） */
  registered = new Set<string>();
  /**
   * 可选（宿主能力探测）：**默认不提供** ⇒ 既有测试继续覆盖「逐名 describe」回退路径；
   * 需要验证快路径的测试自行挂上（真实宿主 DshSettingsFacade 始终提供）。
   */
  describeAll?: SettingsFacade['describeAll'];
  /** 有值的命名空间自动视为已注册 */
  ns = new AutoRegisterMap(this.registered);
  async describe(namespace: string, _opts?: { redactSecrets?: boolean }): Promise<NamespaceInfo> {
    if (!this.registered.has(namespace)) throw new Error(`settings namespace "${namespace}" is not registered`);
    const rec = this.ns.get(namespace);
    return {
      value: rec?.value,
      base: rec?.base,
      revision: rec?.revision ?? 0,
      applies: rec?.applies,
      secrets: rec?.secrets ?? [],
    };
  }
  async replace(namespace: string, value: unknown, expectedRevision?: number): Promise<void> {
    if (!this.registered.has(namespace)) throw new Error(`settings namespace "${namespace}" is not registered`);
    const rec = this.ns.get(namespace);
    if (expectedRevision !== undefined && rec && rec.revision !== expectedRevision) {
      throw new Error(`SETTINGS_CONFLICT: ${namespace} revision ${rec.revision} !== ${expectedRevision}`);
    }
    this.ns.set(namespace, {
      value, revision: (rec?.revision ?? 0) + 1, secrets: rec?.secrets ?? [], base: rec?.base, applies: rec?.applies,
    });
  }
  async update?(namespace: string, patch: unknown, expectedRevision?: number): Promise<void> {
    if (!this.registered.has(namespace)) throw new Error(`settings namespace "${namespace}" is not registered`);
    const rec = this.ns.get(namespace);
    if (expectedRevision !== undefined && rec && rec.revision !== expectedRevision) {
      throw new Error(`SETTINGS_CONFLICT: ${namespace} revision ${rec.revision} !== ${expectedRevision}`);
    }
    const merged = { ...(rec?.value as Record<string, unknown> | undefined), ...(patch as Record<string, unknown>) };
    this.ns.set(namespace, { value: merged, revision: (rec?.revision ?? 0) + 1, secrets: rec?.secrets ?? [] });
  }
}

export class MemCredentials implements CredentialsFacade {
  values = new Map<string, string>();
  async describe(ref: string): Promise<{ configured: boolean; source?: string; writable?: boolean }> {
    const v = this.values.get(ref);
    return { configured: v !== undefined, source: v !== undefined ? 'file' : 'env', writable: true };
  }
  async set(ref: string, value: string): Promise<void> { this.values.set(ref, value); }
  async unset(ref: string): Promise<void> { this.values.delete(ref); }
}

export class MemPlugins implements PluginsFacade {
  installed = new Map<string, PluginInfo>();
  /** 测试钩子：install 抛错（模拟 npm ERESOLVE / 网络失败） */
  failInstall = false;
  /** 测试钩子：记录最近一次 install 收到的 spec（验证非 registry spec 透传） */
  lastSpec: string | undefined;
  async listInstalled(): Promise<PluginInfo[]> {
    return [...this.installed.values()];
  }
  async install(pkg: string, spec?: string): Promise<{ needsRestart: boolean }> {
    if (this.failInstall) throw new Error(`npm error code ERESOLVE: could not resolve ${pkg}`);
    if (this.installed.has(pkg)) return { needsRestart: false };
    this.lastSpec = spec;
    this.installed.set(pkg, { name: pkg, version: '1.0.0', enabled: true, spec });
    return { needsRestart: true };
  }
  /** 测试钩子：卸载失败（模拟 desktop 保留档案被 CLI 拒绝） */
  failUninstall = false;
  /** 最近一次 uninstall 收到的包名（验证只删该删的那个） */
  lastUninstalled: string | undefined;
  async uninstall(pkg: string): Promise<{ needsRestart: boolean }> {
    if (this.failUninstall) throw new Error(`profile "desktop" is managed exclusively by the Electron application`);
    this.lastUninstalled = pkg;
    this.installed.delete(pkg);
    return { needsRestart: true };
  }
}

export class MemWorkspace implements WorkspaceFacade {
  records = new Map<string, WorkspaceRecord>();
  /** 可选（issue #45）：测试按需注入的会话登记钩子；缺省维持「宿主不支持该能力」的旧行为。 */
  attachSession?: WorkspaceFacade['attachSession'];
  /** 可选（P2）：归档集读取 / 归档动作 / 显示顺序；缺省 = 宿主不支持（老宿主行为）。 */
  listArchivedSessionIds?: WorkspaceFacade['listArchivedSessionIds'];
  archiveSession?: WorkspaceFacade['archiveSession'];
  reorderWorkspaces?: WorkspaceFacade['reorderWorkspaces'];
  /** 可选（P2-pin）：置顶集读取 / 置顶动作；缺省 = 宿主不支持（旧宿主行为）。 */
  listPinnedSessionIds?: WorkspaceFacade['listPinnedSessionIds'];
  pinSession?: WorkspaceFacade['pinSession'];
  async listRecords(): Promise<WorkspaceRecord[]> { return [...this.records.values()]; }
  async writeRecord(r: WorkspaceRecord): Promise<void> { this.records.set(r.id, r); }
  async removeRecord(id: string): Promise<void> { this.records.delete(id); }
}

/**
 * 内存 patch 门面，**按层分桶**（issue #71）。
 *
 * `lines` 仍是**用户（home）层**的桶 —— 绝大多数既有测试只关心「一行进、一行出」，
 * 直接操作 `lines` 即可，语义与改造前完全一致。其它层（profile 层）走 `byFile`：
 * 缺省空桶，因此「读两层」的调用方在旧测试里读到的 profile 层就是空的，不会污染断言。
 *
 * 分层用 `byFile(rel)` 显式取桶，避免测试里手写路径字符串。
 */
export class MemPatch implements PatchFileFacade {
  /** 用户（home）层桶：`cordis.patch.yml`。 */
  lines = new Map<string, { lineId: string; raw: unknown }>();
  /** 其它层桶：层路径 → 行表（profile 层等）。 */
  byFile = new Map<string, Map<string, { lineId: string; raw: unknown }>>();

  /** 取（必要时建）某一层的桶；用户层恒为 `lines`（与旧测试兼容）。 */
  bucket(file: string): Map<string, { lineId: string; raw: unknown }> {
    if (file === USER_PATCH_FILE) return this.lines;
    let bucket = this.byFile.get(file);
    if (bucket === undefined) {
      bucket = new Map<string, { lineId: string; raw: unknown }>();
      this.byFile.set(file, bucket);
    }
    return bucket;
  }

  async readPatchLines(file: string): Promise<{ lineId: string; raw: unknown }[]> {
    if (file === USER_PATCH_FILE) return [...this.lines.values()];
    const bucket = this.byFile.get(file);
    return bucket === undefined ? [] : [...bucket.values()];
  }

  /** issue #144：生效 patch 链（bundle 层 + profile 层 + home 层）。默认空链 = 判据不加强。 */
  chain: PatchChainRead | null = null;
  /** 记录每次写入的动作，供「已存在的 id 必须走 update」这类断言使用。 */
  actions: { file: string; lineId: string; action: 'insert' | 'update' | 'remove' }[] = [];
  /** 注入「门面把 insert 降级成覆盖行」的结果（issue #144 兜底路径），默认不降级。 */
  downgrade: string[] = [];

  async readPatchChain(): Promise<PatchChainRead> {
    return this.chain ?? { sources: [], failures: [] };
  }

  async applyPatchChanges(
    file: string,
    changes: { lineId: string; raw: unknown; action: 'insert' | 'update' | 'remove' }[],
  ): Promise<{ downgraded: string[] }> {
    const bucket = this.bucket(file);
    for (const c of changes) {
      this.actions.push({ file, lineId: c.lineId, action: c.action });
      if (c.action === 'remove') bucket.delete(c.lineId);
      else bucket.set(c.lineId, { lineId: c.lineId, raw: c.raw });
    }
    return { downgraded: this.downgrade };
  }
}

export class MemSnapshotStore implements SnapshotStore {
  snapshots = new Map<string, Snapshot>();
  blobs = new Map<string, Uint8Array>();
  async save(snapshot: Snapshot, blobs: Map<string, Uint8Array> = new Map()): Promise<string> {
    this.snapshots.set(snapshot.id, snapshot);
    for (const [k, v] of blobs) this.blobs.set(`${snapshot.id}/${k}`, v);
    return snapshot.id;
  }
  async load(id: string): Promise<Snapshot> {
    const s = this.snapshots.get(id);
    if (!s) throw new Error(`snapshot not found: ${id}`);
    return s;
  }
  async readBlob(id: string, blobPath: string): Promise<Uint8Array> {
    const v = this.blobs.get(`${id}/${blobPath}`);
    if (!v) throw new Error(`blob not found: ${id}/${blobPath}`);
    return v;
  }
  async updateStatus(id: string, status: Snapshot['status']): Promise<void> {
    const s = this.snapshots.get(id);
    if (!s) throw new Error(`snapshot not found: ${id}`);
    s.status = status;
  }
}

export class MockHostContext implements HostContext {
  platform: string;
  arch = 'x64';
  homeDir: string;
  dshVersion = '0.1.0-rc.6';
  log: Logger;
  profile?: string;
  settings = new MemSettings();
  credentials = new MemCredentials();
  plugins = new MemPlugins();
  workspace = new MemWorkspace();
  patchFile = new MemPatch();
  fs: MemFs;
  /** 可选（issue #45）：会话存储端口；测试按需注入（缺省 = 宿主未提供该能力）。 */
  sessions?: HostContext['sessions'];
  /** 可选（issue #71）：技能服务端口；测试按需注入（缺省 = 退回纯目录扫描）。 */
  skills?: HostContext['skills'];
  /**
   * 可选（第三方插件数据）：系统 home 与它的文件门面。缺省 undefined = **旧宿主形态**
   * （pluginData / pluginAssets 不收集也不写入，如实报码）；需要它们的测试自行注入，
   * 或用 withOsHome() 把系统 home 指向本夹具自己的根。
   */
  osHomeDir?: string;
  homeFs?: HostContext['homeFs'];

  /** 测试助手：把「系统 home」指向本上下文的根（两分区在本夹具里即可直接用） */
  withOsHome(): this {
    this.osHomeDir = this.homeDir;
    this.homeFs = this.fs;
    return this;
  }
  constructor(platform: string, homeDir: string, profile?: string) {
    this.platform = platform;
    this.homeDir = homeDir;
    this.profile = profile;
    this.fs = new MemFs(homeDir);
    this.log = createLogger({ level: 'error', sink: () => {} });
  }
}

export function makeContext(platform: string, homeDir: string, profile?: string): MockHostContext {
  return new MockHostContext(platform, homeDir, profile);
}

/**
 * 把内存夹具的门面包装成 extras 的遍历端口（`ExtrasIoPort`）。
 *
 * 为什么需要：`FileSystemFacade` 只有 `listRecursive*`，而它**跟随 junction** —— 正是 extras
 * 明令禁止的语义（§3o RT18-2），所以 extras 自带 lstat 即停的端口；生产实现是 node:fs，测试
 * 必须注入内存实现，否则 `new ExtrasAdapter()` 会去读真实磁盘上并不存在的 `/home/me`。
 */
export function memFsExtrasIo(fs: MemFs): ExtrasIoPort {
  const base = normalizePath(fs.homeDir);
  const relOf = (abs: string): string => {
    const full = normalizePath(abs);
    if (full === base) return '';
    return full.startsWith(`${base}/`) ? full.slice(base.length + 1) : full;
  };
  const children = (abs: string): ExtrasDirEntry[] => {
    const dir = relOf(abs);
    const prefix = dir === '' ? '' : `${dir}/`;
    const byName = new Map<string, ExtrasDirEntry['kind']>();
    for (const key of fs.files.keys()) {
      if (!key.startsWith(`${base}/${prefix}`)) continue;
      const rest = key.slice(`${base}/${prefix}`.length);
      const [name, ...tail] = rest.split('/');
      if (name === undefined || name === '') continue;
      const kind = tail.length > 0 ? 'dir' : 'file';
      const prev = byName.get(name);
      if (prev !== 'dir') byName.set(name, kind);
    }
    for (const linkPath of fs.linkTargets.keys()) {
      const full = normalizePath(linkPath);
      if (!full.startsWith(`${base}/${prefix}`)) continue;
      const rest = full.slice(`${base}/${prefix}`.length);
      if (!rest.includes('/')) byName.set(rest, 'link');
    }
    return [...byName.entries()].map(([name, kind]) => ({ name, kind }));
  };
  return {
    async readdir(absPath: string): Promise<ExtrasDirEntry[]> {
      const dir = relOf(absPath);
      const prefix = dir === '' ? `${base}/` : `${base}/${dir}/`;
      const exists = dir === '' || [...fs.files.keys(), ...fs.linkTargets.keys()].some((k) => k.startsWith(prefix));
      if (!exists) throw new Error(`ENOENT: ${absPath}`);
      return children(absPath);
    },
    async readlink(absPath: string): Promise<string> {
      const found = fs.linkTargets.get(normalizePath(absPath));
      if (found === undefined) throw new Error(`EINVAL: ${absPath}`);
      return found;
    },
  };
}

/** 构造最小合法 manifest（adapter 单测用；真实 manifest 由 exporter 生成） */
export function makeManifest(platform = 'win32'): Manifest {
  return {
    schemaVersion: 1,
    exporter: { name: 'dsh-config-manager-test', version: '0.0.0' },
    source: { dshVersion: '0.1.0-rc.6', platform: platform as Manifest['source']['platform'], arch: 'x64' },
    exportedAt: new Date('2026-08-14T12:00:00.000Z').toISOString(),
    sections: {
      settings: false, ui: false, providers: false, plugins: false, mcp: false, prompts: false,
      skills: false, agentPresets: false, agentInstructions: false, workspaces: false, pluginFiles: false,
      credentialsStatus: false, secrets: false, sessions: false, self: false,
      pluginData: false, pluginAssets: false, attachments: false, extras: false, sharedAgents: false,
    },
    security: { containsSecrets: false, encrypted: false, encryption: null },
  };
}

/** 构造 ImportContext（adapter 单测用；sections 键运行时即 SectionId 字符串） */
export function makeImportContext(
  target: HostContext,
  sections: ReadonlyMap<string, unknown>,
  overrides: Partial<ImportContext> = {},
): ImportContext {
  return {
    manifest: makeManifest(target.platform),
    targetPlatform: target.platform,
    target,
    sections: sections as Map<SectionId, unknown>,
    pathMappings: [],
    resolutions: {},
    secretInputs: {},
    log: target.log,
    msg: zhMsg,
    ...overrides,
  };
}

export { sha256Hex };
