/**
 * B-12(b)：`PinnedRemoteCommitTreeSource` 的真实实现 + 宿主装配工厂。
 *
 * 数据来源是 B-12(a) 暴露的固定 pin 逻辑树视图（`provider.openRemoteCommitTreeView(pin?)`）：
 * - 沿 provider 栈的逻辑明文域列 objectsRoot 下全部对象键（分块由栈层过滤、加密由栈层解密）；
 * - 逐对象按 key 读取逻辑明文字节，再用与写/读同一域的 `hashBytes` 求 `ContentHash`；
 * - 一次 `readTree()` 内固定同一 pin 视图：list 与所有 read 绝不换 pin、不读工作树/HEAD；
 * - 视图不可用 / 列表损坏 / 读失败一律映射 `unavailable`（绝不折成 `missing`/空树）；
 *   失败**不缓存**，下一次 readTree 可重试（不把一次不可用固化成永久不可用）；
 * - 可选显式 pin：给定时不调用 `openRemotePin`（pin 不变）；未给时每次 readTree 取当前远端
 *   pin（`openRemotePin`）并创建该 pin 的视图，视图存在期间 pin 冻结。
 *
 * 依赖说明：无钩子的 provider（或 B-12(a) 尚未合入的 provider 栈）不伪造能力，返回
 * `unavailable`，版本目录因此仍按 `undetermined` fail-closed。
 */
import { createProvider } from '../providers/provider-factory.ts';
import type { ProviderSpec } from '../providers/provider-factory.ts';
import { composeProviderStack } from '../security/provider-stack.ts';
import type { ProviderStackEncryption } from '../security/provider-stack.ts';
import type { ContentHash, ObjectPath, SyncProvider } from '../contracts.ts';
import type { ProviderReadPin } from '../repair-contracts.ts';
import type { PinnedRemoteCommitTreeSource } from './version-catalog.ts';
import type { SyncConfig } from '../../sync-config.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import {
  resolveHostChannelCipher,
  resolveHostChannelEncryption,
  resolveHostProviderSpec,
} from './host-diff.ts';
import type { HostCredentialPort } from './host-diff.ts';
import type { ObjectListOutcome } from '../providers/listing.ts';

export const PINNED_REMOTE_COMMIT_TREE_SOURCE_ID = 'remote-commit-tree';

/** 逻辑树视图的结构面（B-12(a) 的 `RemoteCommitTreeView`；duck-typed 以兼容未合入分支）。 */
export interface PinnedRemoteCommitTreeViewLike {
  readonly kind?: 'pinned';
  readonly pin?: { readonly kind: 'git-commit'; readonly oid: string };
  listDetailed(prefix?: string): Promise<ObjectListOutcome>;
  read(ref: { readonly key: string; readonly version?: string } | string): Promise<Uint8Array>;
}

export interface RemoteCommitTreeViewProviderLike {
  openRemoteCommitTreeView(pin?: ProviderReadPin): Promise<PinnedRemoteCommitTreeViewLike>;
}

interface PinSourceProvider {
  readonly defaultReadPin?: ProviderReadPin;
  openRemotePin?: () => Promise<ProviderReadPin>;
}

export interface PinnedRemoteCommitTreeSourceOptions {
  /** 已装配好（含加密/分块栈）的 provider；支持 `openRemoteCommitTreeView` 钩子才可用。 */
  readonly provider: SyncProvider;
  /** 读取/建立固定 pin 的底层 provider（缺省用 provider 自身；用于栈包装后取原始 pin 能力）。 */
  readonly rawProvider?: SyncProvider;
  /** 显式固定 pin；给定后不再调用 openRemotePin。 */
  readonly pin?: ProviderReadPin;
  readonly sourceId?: string;
}

type PinnedTreeOutcome = Awaited<ReturnType<PinnedRemoteCommitTreeSource['readTree']>>;

function reasonOf(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code !== '') return code;
    const kind = (error as { kind?: unknown }).kind;
    if (typeof kind === 'string' && kind !== '') return kind;
  }
  return 'remote-commit-tree-unavailable';
}

async function resolvePinForRead(
  provider: SyncProvider,
  rawProvider: SyncProvider,
  fixedPin: ProviderReadPin | undefined,
): Promise<ProviderReadPin | undefined> {
  if (fixedPin !== undefined) return fixedPin;
  const raw = rawProvider as SyncProvider & PinSourceProvider;
  if (typeof raw.openRemotePin === 'function') return await raw.openRemotePin();
  if (raw.defaultReadPin !== undefined) return raw.defaultReadPin;
  const direct = provider as SyncProvider & PinSourceProvider;
  if (typeof direct.openRemotePin === 'function') return await direct.openRemotePin();
  return direct.defaultReadPin;
}

async function listAndHashPinnedTree(options: {
  readonly provider: SyncProvider;
  readonly rawProvider: SyncProvider;
  readonly fixedPin?: ProviderReadPin;
}): Promise<PinnedTreeOutcome> {
  const opener = options.provider as Partial<RemoteCommitTreeViewProviderLike>;
  if (typeof opener.openRemoteCommitTreeView !== 'function') {
    return { kind: 'unavailable', reason: 'remote-commit-tree-view-unavailable' };
  }
  let pin: ProviderReadPin | undefined;
  try {
    pin = await resolvePinForRead(options.provider, options.rawProvider, options.fixedPin);
  } catch (error) {
    // 取 pin 失败（远端不可达 / pin 建立失败）按不可用上报，不把异常穿透给调用方。
    return { kind: 'unavailable', reason: reasonOf(error) };
  }
  let view: PinnedRemoteCommitTreeViewLike;
  try {
    view = pin === undefined
      ? await opener.openRemoteCommitTreeView()
      : await opener.openRemoteCommitTreeView(pin);
  } catch (error) {
    return { kind: 'unavailable', reason: reasonOf(error) };
  }

  let outcome: ObjectListOutcome;
  try {
    outcome = await view.listDetailed('');
  } catch (error) {
    return { kind: 'unavailable', reason: reasonOf(error) };
  }
  if (outcome.kind === 'missing') return { kind: 'missing' };
  if (outcome.kind !== 'ok') {
    return {
      kind: 'unavailable',
      reason: `object-list-corrupt:${outcome.reason || 'corrupt'}`,
    };
  }

  const entries: Array<{ readonly path: ObjectPath; readonly hash: ContentHash }> = [];
  for (const ref of outcome.objects) {
    try {
      const bytes = await view.read({ key: ref.key });
      entries.push({ path: ref.key as ObjectPath, hash: hashBytes(bytes) });
    } catch (error) {
      return { kind: 'unavailable', reason: reasonOf(error) };
    }
  }
  entries.sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
  return { kind: 'ok', entries };
}

/**
 * 用已经装配好的 provider（栈）构造固定 pin 远端提交树源。
 *
 * 每次 `readTree()` 重新打开一次视图并完成 list + 逐对象 read（同一 pin 冻结在该视图内）；
 * 任何不可用结果都不缓存，下一次调用可恢复。
 */
export function createPinnedRemoteCommitTreeSource(
  options: PinnedRemoteCommitTreeSourceOptions,
): PinnedRemoteCommitTreeSource {
  const rawProvider = options.rawProvider ?? options.provider;
  return {
    sourceId: options.sourceId ?? PINNED_REMOTE_COMMIT_TREE_SOURCE_ID,
    readTree: async () =>
      await listAndHashPinnedTree({
        provider: options.provider,
        rawProvider,
        ...(options.pin === undefined ? {} : { fixedPin: options.pin }),
      }),
  };
}

export interface HostPinnedRemoteCommitTreeSourceOptions {
  readonly syncDir: string;
  readonly credentials: HostCredentialPort;
  readonly gitWorkdir?: string;
  /** 与其它宿主装配一致的配置读取覆盖（测试注入）。 */
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>;
  readonly providerFactory?: (spec: ProviderSpec) => SyncProvider;
  readonly sourceId?: string;
  /** 显式固定 pin（缺省每次 readTree 新建当前远端 pin 视图）。 */
  readonly pin?: ProviderReadPin;
}

interface OpenedProvider {
  readonly provider: SyncProvider;
  readonly rawProvider: SyncProvider;
}

/**
 * 宿主生产装配工厂：按 `sync-config.json` + 凭据解析通道/provider 栈（与运行时同层序
 * `chunked → encrypted → inner`），把 `openRemoteCommitTreeView` 暴露在栈上的能力接到源。
 *
 * 通道未配置、凭据缺失、无固定 pin 视图钩子时一律返回 `unavailable`；**不**降级为明文
 * 读取加密通道、不读工作树/HEAD。
 */
export function createHostPinnedRemoteCommitTreeSource(
  options: HostPinnedRemoteCommitTreeSourceOptions,
): PinnedRemoteCommitTreeSource {
  const factory = options.providerFactory ?? createProvider;
  let opened: Promise<OpenedProvider | { readonly unavailable: string } | null> | undefined;

  const openProvider = async (): Promise<OpenedProvider | { readonly unavailable: string } | null> => {
    if (opened !== undefined) return await opened;
    const pending = (async (): Promise<OpenedProvider | { readonly unavailable: string } | null> => {
      const spec = await resolveHostProviderSpec({
        syncDir: options.syncDir,
        credentials: options.credentials,
        ...(options.gitWorkdir === undefined ? {} : { gitWorkdir: options.gitWorkdir }),
        ...(options.readConfig === undefined ? {} : { readConfig: options.readConfig }),
      });
      if (spec === null) return { unavailable: 'channel-unconfigured' };
      const encryptionDecision = await resolveHostChannelEncryption({
        syncDir: options.syncDir,
        credentials: options.credentials,
        ...(options.readConfig === undefined ? {} : { readConfig: options.readConfig }),
      });
      let encryption: ProviderStackEncryption | undefined;
      if (encryptionDecision.state === 'encrypted') {
        const cipher = await resolveHostChannelCipher({
          syncDir: options.syncDir,
          credentials: options.credentials,
          ...(options.readConfig === undefined ? {} : { readConfig: options.readConfig }),
        });
        if (cipher === null) return { unavailable: 'credential-missing' };
        encryption = { cipher: cipher.cipher, keyId: cipher.keyId };
      } else if (encryptionDecision.state === 'refused') {
        return { unavailable: encryptionDecision.code };
      }
      const rawProvider = factory(spec);
      const stack = composeProviderStack(rawProvider, {
        ...(encryption === undefined ? {} : { encryption }),
        chunking: true,
      });
      const provider = stack.provider;
      try {
        await provider.connect();
      } catch (error) {
        return { unavailable: reasonOf(error) };
      }
      return { provider, rawProvider };
    })();
    opened = pending;
    try {
      const result = await pending;
      // 配置/凭据不可用不固化（配置可能在运行期补齐）；只有成功打开的 provider 才缓存。
      if (result === null || 'unavailable' in result) {
        if (opened === pending) opened = undefined;
        return result;
      }
      return result;
    } catch (error) {
      if (opened === pending) opened = undefined;
      return { unavailable: reasonOf(error) };
    }
  };

  return {
    sourceId: options.sourceId ?? PINNED_REMOTE_COMMIT_TREE_SOURCE_ID,
    readTree: async () => {
      const current = await openProvider();
      if (current === null) return { kind: 'unavailable', reason: 'channel-unconfigured' };
      if ('unavailable' in current) return { kind: 'unavailable', reason: current.unavailable };
      return await listAndHashPinnedTree({
        provider: current.provider,
        rawProvider: current.rawProvider,
        ...(options.pin === undefined ? {} : { fixedPin: options.pin }),
      });
    },
  };
}
