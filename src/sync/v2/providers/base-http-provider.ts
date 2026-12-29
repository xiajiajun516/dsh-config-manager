/**
 * HTTP 类 provider 的公共骨架（webdav / s3 / gist / github-rest / rest）。
 *
 * 只放三件事，多一点都不放：
 *   1. 能力集的**冻结副本**（构造后不再可变，避免运行期偷偷加能力）；
 *   2. 取消通道（冻结契约的 9 个方法没有 signal 参数，故由实例持有，协调层用 `setSignal` 绑定）；
 *   3. 统一请求出口（注入 `ProviderHttpFn`，测试可完全脱离网络）。
 *
 * 刻意不做的东西：不做重试（重试策略归协调层，`isRetryableProviderFailure` 已给判据）、
 * 不做缓存（对象级语义的缓存失效点太多，v2 先不引入）。
 */
import type {
  ContentHash,
  IntegrityVerdict,
  ProviderCapability,
  ProviderKind,
  RemoteObjectRef,
} from '../contracts.ts';
import { DEFAULT_SYNC_TIMEOUT_MS, isSyncTransportError } from '../../transport.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { objectListCorrupt, objectListMissing } from './errors.ts';
import { defaultProviderHttp } from './http.ts';
import type { ProviderHttpFn, ProviderHttpResponse } from './http.ts';
import type { ObjectListOutcome } from './listing.ts';

/** HTTP provider 的构造期公共选项。 */
export interface BaseHttpProviderOptions {
  /** provider 实例标识（错误文案与日志用；一个协调会话内唯一即可） */
  id: string;
  /** 注入请求实现（缺省走 requestOnce） */
  request?: ProviderHttpFn;
  /** 单次请求超时（毫秒）；缺省沿用 v1 的 120s 口径 */
  timeoutMs?: number;
  /** 初始取消信号 */
  signal?: AbortSignal;
}

/** HTTP provider 抽象基类。 */
export abstract class BaseHttpProvider {
  readonly id: string;
  readonly capabilities: ReadonlySet<ProviderCapability>;

  /** 子类必须给出具体通道类型。 */
  abstract readonly kind: ProviderKind;

  protected readonly http: ProviderHttpFn;
  protected readonly timeoutMs: number;
  private signal: AbortSignal | undefined;

  constructor(
    capabilities: readonly ProviderCapability[],
    options: BaseHttpProviderOptions,
  ) {
    this.id = options.id;
    this.capabilities = new Set<ProviderCapability>(capabilities);
    this.http = options.request ?? defaultProviderHttp;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
    this.signal = options.signal;
  }

  /** 子类实现：带缺失/损坏分类的对象列举与单对象读取。 */
  abstract listDetailed(prefix: string): Promise<ObjectListOutcome>;
  abstract read(ref: RemoteObjectRef): Promise<Uint8Array>;

  async list(prefix: string): Promise<RemoteObjectRef[]> {
    const outcome = await this.listDetailed(prefix);
    if (outcome.kind === 'ok') return outcome.objects;
    if (outcome.kind === 'missing') throw objectListMissing(this.id, prefix);
    throw objectListCorrupt(this.id, prefix, `${outcome.reason}: ${outcome.detail}`);
  }

  async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict> {
    if (!this.capabilities.has('read')) return 'unsupported';
    let bytes: Uint8Array;
    try {
      bytes = await this.read(ref);
    } catch (err) {
      if (isSyncTransportError(err) && err.kind === 'notfound') return 'missing';
      throw err;
    }
    return hashBytes(bytes) === expected ? 'ok' : 'mismatch';
  }

  /**
   * 绑定 / 解绑取消信号。
   *
   * 为什么不放在方法参数上：§6.2 的 9 个方法签名已冻结，加参数就是改契约。
   * 协调层在开始一轮同步时 `setSignal(controller.signal)`，结束 `setSignal(undefined)`。
   */
  setSignal(signal: AbortSignal | undefined): void {
    this.signal = signal;
  }

  /** 当前取消信号（子类拼请求时透传）。 */
  protected get activeSignal(): AbortSignal | undefined {
    return this.signal;
  }

  /** 统一请求出口：默认超时 + 当前取消信号。 */
  protected async req(
    method: string,
    url: string,
    init: {
      headers?: Record<string, string>;
      body?: Uint8Array;
      timeoutMs?: number;
      signal?: AbortSignal;
    } = {},
  ): Promise<ProviderHttpResponse> {
    const signal = init.signal ?? this.signal;
    const request: Parameters<ProviderHttpFn>[0] = {
      method,
      url,
      timeoutMs: init.timeoutMs ?? this.timeoutMs,
    };
    if (init.headers !== undefined) request.headers = init.headers;
    if (init.body !== undefined) request.body = init.body;
    if (signal !== undefined) request.signal = signal;
    return this.http(request);
  }
}
