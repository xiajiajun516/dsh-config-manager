/**
 * 远端对象观测（Sync 2.0 · Wave 7）。
 *
 * 为什么需要它：v1 只知道分区级 `lastRemoteSections`，全仓没有一处能回答
 * 「远端现在有哪些对象、清单是否可信」。ADV-15 的根因正是这件事**没有可表达的结果类型**，
 * 只能靠抛异常 —— 于是「解不开密文清单」被折叠成「看起来像没有清单」，进而重建、进而覆盖。
 *
 * 本模块把观测固定成**三态数据**（`ok` / `corrupt` / `missing` + 原因码），并守住三条边界：
 * 1. 只有网络 / 超时 / 限流这类**可重试**故障才以原错误 `throw`；401/403（auth/permission）、
 *    协议类等**不可重试的结构化错误**按 §3.8 抛 `SyncObservationError`（不得折成 corrupt）；
 * 2. 远端没有清单 = `missing` + `not-found`；有清单但解不开 = `corrupt` + `unparsable`；
 *    有清单但是密文、密钥解不开 = `corrupt` + `sealed-unreadable` —— 这一档就是 ADV-15；
 * 3. 对象清单与清单可得性**解耦**：密文清单解不开时，`objects` 仍然是可信的真实清单
 *    （密文对象的 hash 由密文字节算，不依赖明文）。
 *
 * 与冻结契约的关系：`RemoteObservation` / `RemoteObserver` 的形状由功能队长逐字定死
 * （Wave 7 派活），本文件不增删字段；`CapabilityAwareObserver` 是**附加**接口，不改变前两者的形状。
 *
 * 依赖方向：只 import `../contracts.ts`（纯类型）、`../model/manifest.ts`（三态读取）、
 * `./listing.ts`（三态列表结论）与 v1 `transport.ts`（错误分类 / 超时口径）。
 */
import type {
  ManifestV2,
  ObjectPath,
  ProviderCapability,
  RemoteObjectRef,
  SealedBlob,
  SyncProvider,
} from '../contracts.ts';
import { readManifestV2 } from '../model/manifest.ts';
import type { ObjectListOutcome } from './listing.ts';
import {
  DEFAULT_SYNC_TIMEOUT_MS,
  SyncObservationError,
  SyncTransportError,
  isRetryableTransportError,
  isSyncTransportError,
  toObservationError,
} from '../../transport.ts';
import { isSealedBlobError } from '../security/errors.ts';

/* ------------------------------------------------------------ 冻结契约（Wave 7） */

export type RemoteObservationStatus = 'ok' | 'corrupt' | 'missing';

/** 三态的稳定原因码；`ok` 时不存在。 */
export type RemoteObservationReason =
  | 'not-found'
  | 'unparsable'
  | 'sealed-unreadable'
  | 'unsupported'
  | 'v1-remote-active';

export interface RemoteObservation {
  readonly status: RemoteObservationStatus;
  /** `ok` 时必填 */
  readonly manifest?: ManifestV2;
  /** `ok` 时必填（远端实际对象清单） */
  readonly objects?: readonly RemoteObjectRef[];
  readonly reason?: RemoteObservationReason;
}

export interface RemoteObserver {
  observe(): Promise<RemoteObservation>;
}

/** 附加接口：同一批次还要如实交代能力位（不改上面两个冻结形状）。 */
export interface CapabilityAwareObserver extends RemoteObserver {
  capabilities(): ProviderCapability[];
}

/* ------------------------------------------------------------ 常量 */

/**
 * 远端清单对象的缺省键（相对观测根，POSIX）。
 *
 * 为什么是根下的 `manifest.json`：v2 的远端布局还没定案，而观测必须先能跑；
 * 接线层可以用 `manifestKey` 覆盖成任何布局，二者不冲突。
 */
export const SYNC_V2_MANIFEST_KEY = 'manifest.json' as const;

/** S3 / WebDAV 远端不可变历史清单归档前缀（Phase 5B：不进逻辑对象清单与 diff）。 */
export const SYNC_V2_HISTORY_MANIFESTS_PREFIX = 'history/manifests/' as const;

/** `observe` 自身超时的错误码（映射到 `kind: 'timeout'`，即可重试）。 */
export const OBSERVE_TIMEOUT_CODE = 'observe-timeout' as const;

/* ------------------------------------------------------------ 观测源 */

/**
 * 观测所需的最小远端面。
 *
 * `listDetailed` 是 WS-C 给每个 provider 加的三态列表（ok / missing / corrupt）；
 * `read` 用冻结契约的签名，`{ key }` 就够（其余字段是可选的辅助信息）。
 */
export interface ObserveSource {
  readonly id: string;
  listDetailed(prefix: string): Promise<ObjectListOutcome>;
  read(ref: RemoteObjectRef): Promise<Uint8Array>;
}

export interface ObserveOptions {
  readonly source: ObserveSource;
  /** 观测根下的清单键，缺省 `SYNC_V2_MANIFEST_KEY` */
  readonly manifestKey?: ObjectPath;
  /** 对象前缀（相对观测根），缺省空串 = 观测根全部对象 */
  readonly objectsPrefix?: string;
  /** 能力位；缺 `list` / `read` 时不假装能观测 */
  readonly capabilities?: readonly ProviderCapability[];
  /** 密文清单解密（Keyring / SnapshotCipher 注入）；缺省视为「没有解密能力」 */
  readonly openSealed?: (blob: SealedBlob) => Promise<Uint8Array>;
  /**
   * 可选交叉探测：当 v2 远端无清单且无对象时，检查同通道 v1 路径是否存在活跃快照。
   * 返回 `true` 时 reason 落 `v1-remote-active`，避免把正在用 v1 的远端误判成全新空仓。
   */
  readonly hasActiveV1Remote?: () => Promise<boolean>;
  /** 单次远端调用的上限，缺省 `DEFAULT_SYNC_TIMEOUT_MS` */
  readonly timeoutMs?: number;
}

/* ------------------------------------------------------------ 能力位 */

/**
 * 从 provider 的真实能力集派生出「观测能力位」。
 *
 * 只暴露观测真正依赖的位（`list` / `read`）加上功能队长要求如实交代的
 * `conditional-write` / `object-version`；`write` / `delete` 与观测无关，故意不列。
 * 派生而不是手写，是为了让「provider 声明了什么」与「观测报了什么」不可能不一致。
 */
export function observerCapabilitiesOf(provider: Pick<SyncProvider, 'capabilities'>): ProviderCapability[] {
  const caps: ProviderCapability[] = [];
  if (provider.capabilities.has('list')) caps.push('list');
  if (provider.capabilities.has('read')) caps.push('read');
  if (provider.capabilities.has('conditional-write')) caps.push('conditional-write');
  if (provider.capabilities.has('object-version')) caps.push('object-version');
  return caps;
}

/* ------------------------------------------------------------ 密文识别 */

/**
 * 识别「这份字节是密文清单」。
 *
 * 只做形状判定，不碰密钥也不解 base64：真正的解密交给注入的 `openSealed`。
 * 判定失败一律返回 `undefined`（让上层按「明文清单」去解析，从而得到 `unparsable`），
 * 这样 `dcm-sync-sealed` 的**版本演进**不会把旧密文误判成「根本没有密文」。
 */
export function detectSealedBlob(bytes: Uint8Array): SealedBlob | undefined {
  if (bytes.byteLength === 0) return undefined;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
  if (!text.includes('dcm-sync-sealed')) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const record = parsed as Record<string, unknown>;
  if (record['format'] !== 'dcm-sync-sealed') return undefined;
  if (record['formatVersion'] !== 1) return undefined;
  const keyId = record['keyId'];
  const keyVersion = record['keyVersion'];
  const nonce = record['nonce'];
  const ciphertext = record['ciphertext'];
  if (typeof keyId !== 'string' || keyId === '') return undefined;
  if (typeof keyVersion !== 'number' || !Number.isSafeInteger(keyVersion) || keyVersion < 1) return undefined;
  if (typeof nonce !== 'string' || nonce === '') return undefined;
  if (typeof ciphertext !== 'string' || ciphertext === '') return undefined;
  const blob: SealedBlob = {
    format: 'dcm-sync-sealed',
    formatVersion: 1,
    keyId,
    keyVersion,
    nonce,
    ciphertext,
  };
  const aad = record['aad'];
  if (typeof aad === 'string') blob.aad = aad;
  return blob;
}

/* ------------------------------------------------------------ 观测实现 */

/** 给一次远端调用加硬上限；超时按可重试故障抛出（不是三态）。 */
function withDeadline<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) return work;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new SyncTransportError(`remote observation timed out: ${label} after ${ms}ms`, {
          kind: 'timeout',
          retryable: true,
          code: OBSERVE_TIMEOUT_CODE,
        }),
      );
    }, ms);
    // 定时器不该让进程多活一秒（测试里尤其明显）。
    (timer as { unref?: () => void }).unref?.();
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function withObjects(
  observation: RemoteObservation,
  objects: readonly RemoteObjectRef[] | undefined,
): RemoteObservation {
  return objects === undefined ? observation : { ...observation, objects };
}

/**
 * 非可重试故障 → 三态或结构化错误。
 *
 * S-11 / §3.8：只有「载荷确实读不懂/缺能力」才收口成 `corrupt`；401/403（auth/permission）、
 * 协议类（ADR-007 的 provider 内部码）、配置类等结构化错误必须原样上抛，否则下游只会看到
 * 一个假的 `corrupt/unparsable`，认证问题永远得不到正确处置。可重试故障（network/timeout/
 * server）保持原错误上抛，`retryable` 属性不变。
 *
 * 注意：抛出的 `SyncObservationError` 不挂原始错误为 `cause` —— 底层 message 可能夹带 token/路径，
 * 只保留 §3.8 的 kind/code/retryable。
 */
function converge(error: unknown, objects: readonly RemoteObjectRef[] | undefined): RemoteObservation {
  // 密封层解不开（错密钥 / 密文被改）是真实的「读不出」，不是传输层分类问题。
  if (isSealedBlobError(error)) {
    return withObjects({ status: 'corrupt', reason: 'sealed-unreadable' }, objects);
  }
  if (isSyncTransportError(error)) {
    const observation = toObservationError(error);
    // ADR-007：协议类错误（含 T9 的 xml-entity-invalid / base64-invalid / webdav-path-rejected /
    // chunk-pointer-invalid）恒为 protocol + 不可重试，优先于 retryable/其它 kind 判定。
    if (observation.kind === 'protocol') {
      // 能力边界：目录/清单本身可读，只是通道没有该能力 —— 沿用既有 corrupt/unsupported 三态。
      if (error.code === 'provider-unsupported') {
        return withObjects({ status: 'corrupt', reason: 'unsupported' }, objects);
      }
      throw new SyncObservationError(observation, error.status === undefined ? {} : { status: error.status });
    }
    // 可重试故障（network/timeout/server）保持原错误上抛，`retryable` 属性不变。
    if (isRetryableTransportError(error)) throw error;
    if (observation.kind === 'corrupt') {
      return withObjects({ status: 'corrupt', reason: 'unparsable' }, objects);
    }
    throw new SyncObservationError(observation, error.status === undefined ? {} : { status: error.status });
  }
  // 非 SyncTransportError 的未知错误：保持既有口径（载荷读不懂 ⇒ corrupt/unparsable），
  // 这类错误不是本层能判定为 auth/network 的结构化故障。
  return withObjects({ status: 'corrupt', reason: 'unparsable' }, objects);
}

/** 一次观测：三态收口，远端故障不逃逸成异常（除非可重试）。 */
export async function observeRemote(options: ObserveOptions): Promise<RemoteObservation> {
  const capabilitySet = new Set<ProviderCapability>(options.capabilities ?? ['list', 'read']);
  const manifestKey = options.manifestKey ?? SYNC_V2_MANIFEST_KEY;
  const prefix = options.objectsPrefix ?? '';
  const deadline = options.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;

  // 列不出来就不要假装观测过：`list` 缺失是能力事实，不是「远端为空」。
  if (!capabilitySet.has('list')) return { status: 'corrupt', reason: 'unsupported' };

  let objects: readonly RemoteObjectRef[] | undefined;
  let listingMissing = false;
  try {
    const listing = await withDeadline(options.source.listDetailed(prefix), deadline, 'list');
    if (listing.kind === 'corrupt') return { status: 'corrupt', reason: 'unparsable' };
    listingMissing = listing.kind === 'missing';
    // `missing` 与 `ok([])` 都是「确知为空」，差别只在清单那边 —— 对象清单同样可信。
    // 排除主清单与 `history/manifests/` 历史归档清单，绝不把它们当成用户同步对象。
    objects = listing.kind === 'ok'
      ? listing.objects.filter((ref) => ref.key !== manifestKey && !ref.key.startsWith(SYNC_V2_HISTORY_MANIFESTS_PREFIX))
      : [];
  } catch (error) {
    return converge(error, undefined);
  }

  // 没有 `read` 就永远拿不到清单：仍是 corrupt，但对象清单照给（它来自 `list`，可信）。
  if (!capabilitySet.has('read')) return withObjects({ status: 'corrupt', reason: 'unsupported' }, objects);

  async function resolveMissingReason(): Promise<RemoteObservationReason> {
    if ((objects ?? []).length === 0 && options.hasActiveV1Remote !== undefined) {
      try {
        const active = await withDeadline(options.hasActiveV1Remote(), deadline, 'probe-v1-active');
        if (active) return 'v1-remote-active';
      } catch {
        // 辅助探测失败不阻断观测，回落标准 not-found
      }
    }
    return 'not-found';
  }

  let raw: Uint8Array;
  try {
    raw = await withDeadline(options.source.read({ key: manifestKey }), deadline, 'read-manifest');
  } catch (error) {
    if (isSyncTransportError(error) && error.kind === 'notfound') {
      return withObjects({ status: 'missing', reason: await resolveMissingReason() }, objects);
    }
    return converge(error, objects);
  }

  const sealed = detectSealedBlob(raw);
  let plaintext: Uint8Array = raw;
  if (sealed !== undefined) {
    if (options.openSealed === undefined) {
      // ADV-15 那一档：清单在、是密文、但没有解密能力 —— 这是数据，不是异常。
      return withObjects({ status: 'corrupt', reason: 'sealed-unreadable' }, objects);
    }
    try {
      plaintext = await withDeadline(options.openSealed(sealed), deadline, 'open-sealed');
    } catch {
      // 解密失败（错密钥 / 认证不过 / 版本不认识）同样只是「清单读不出」，对象清单不受影响。
      return withObjects({ status: 'corrupt', reason: 'sealed-unreadable' }, objects);
    }
  }

  const parsed = readManifestV2(plaintext);
  if (parsed.kind === 'ok') {
    // 矛盾观测（集合列表说缺失、清单却能读出）绝不能返回 `ok + objects: []`：
    // 那会让差异把本机对象全判成 local-only。证据互相冲突时按 corrupt 兜底。
    if (listingMissing) {
      return withObjects({ status: 'corrupt', reason: 'unparsable' }, objects);
    }
    // P1-01：各通道 listDetailed() 仅返回元数据（不读每个对象正文算 sha256），
    // 当远端 manifest.json 已通过校验时，用 manifest.objects[key].hash 补全缺省 hash，
    // 否则 diff-source 会把全部已同步对象判成 unknown、dashboard 计数恒为 0。
    const enriched: RemoteObjectRef[] = (objects ?? []).map((ref) => {
      if (ref.hash !== undefined) return ref;
      const declared = parsed.manifest.objects[ref.key]?.hash;
      return declared === undefined ? ref : { ...ref, hash: declared };
    });
    return { status: 'ok', manifest: parsed.manifest, objects: enriched };
  }
  if (parsed.kind === 'missing') {
    return withObjects({ status: 'missing', reason: await resolveMissingReason() }, objects);
  }
  return withObjects({ status: 'corrupt', reason: 'unparsable' }, objects);
}
