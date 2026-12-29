/**
 * m-sync-transport：SyncTransport 抽象层。
 * 纯类型 + 纯 helper，零副作用、零 fs —— 传输通道实现（git 等）由后续波次提供。
 * 与核心引擎同原则：只依赖 src/schema/types.ts 的纯类型，不 import 任何 DSH 运行时包。
 */
import type { EncryptionInfo, FileSectionSecretManifestEntry, Manifest, SectionData, SectionId } from '../schema/types.ts';
import { markRetryableExternalFailure, NON_BLOCKING_EXTERNAL_REASONS } from '../core/external-failure.ts';
import { requestOnce } from '../utils/proxy.ts';
import { hashSection } from './sync-state.ts';

/** manifest 摘要：快照列表展示 / 变更判断所需的轻量来源信息 */
export interface ManifestSummary {
  schemaVersion: number;
  dshVersion: string;
  platform: string;
  /** 快照包含的分区（按 manifest.sections 中为 true 的键） */
  sectionIds: SectionId[];
  containsSecrets: boolean;
  /** 快照是否加密（sections 为 EncryptedSections 密文载荷）；缺省 false（旧快照兼容） */
  encrypted?: boolean;
  /** 产生该快照的同步通道（git / webdav；供同步历史展示触发来源；旧快照缺省 undefined） */
  transport?: string;
  /**
   * 导出机的 DSH home（$DSH_HOME；issue #45 跨机基础路径重定基）。
   *
   * 为什么同步通道必须透传它：从另一台机器拉取时，工作区 path 与会话日志首帧 cwd 里
   * 的**源机**前缀不会被改写成目标机 home → 会话落到目标机不存在的 cwd 下，而 DSH
   * 按 realpath(cwd) 判定工作区归属，用户看到的是「同步成功、对话一条都不显示」。
   * 导入向导早有这条重定基（analyzer.rebaseMapping），同步侧此前缺这一段。
   * 缺省 undefined = 旧快照 / 未记录（不猜，行为与改造前一致）。
   */
  sourceHome?: string;
  /**
   * P1-5：累积的**会话删除墓碑**（会话单元 id）。
   *
   * 随每份快照一起走：拉取侧据此把命中的会话从「将要导入的载荷」里剔除，
   * 使旧快照无法复活已删除的对话。缺省 = 旧快照（无墓碑信息，行为与改造前一致）。
   */
  deletedSessions?: string[];
  /**
   * 产生该快照的**设备身份**（同步历史展示「哪台机器推的」）。
   *
   * deviceId 是本机首次同步时生成并持久化在 `sync-state.json` 的随机 id（稳定标识，
   * 换主机名也不变）；deviceName 是人类可读名（缺省取主机名）。
   * 缺省 undefined = 旧快照 / 未记录（不猜，行为与改造前一致）。
   */
  deviceId?: string;
  deviceName?: string;
  /**
   * issue #168：源机在文件类分区里**被脱敏 / 被整文件排除**的凭据条目（只有路径 + 动作 + 原因码，绝不含值）。
   *
   * 为什么必须随快照走：目标机看到的是「文件没了 / 空了」，与「源机本来就没有这个文件」在字节上完全一样。
   * 只有这份清单能把两者分开 —— 它是**解释性事实**，不参与任何写盘决策。
   *
   * 缺省 undefined 有三种来源，语义一律是**未知**（绝不等于「没脱敏」）：
   * ① 旧快照（本字段出现前推的）；② 加密快照（契约明令不写：manifest 是明文，
   *    列出文件名本身就等于泄露「哪些文件带凭据」）；③ 读到的形状不认识。
   */
  fileSectionRedactions?: FileSectionSecretManifestEntry[];
}

/** 快照元信息：list() 条目 / upload() 返回值 */
export interface SyncSnapshotMeta {
  id: string;
  createdAt: string; // ISO-8601 UTC
  /** 各分区内容 hash（sectionId → hashSection 结果），用于变更检测。
   *  加密快照的 sections 为密文载荷，不参与明文 hash 比较 → 空对象。 */
  sections: Partial<Record<SectionId, string>>;
  manifest: ManifestSummary;
}

/** 加密快照的 sections 载荷：整个明文 sections 对象序列化后整体加密（AES-256-GCM）。 */
export interface EncryptedSections {
  encrypted: {
    /** 加密参数（salt/iv/authTag base64；与 security/encryption.ts 的 EncryptionInfo 对齐） */
    info: EncryptionInfo;
    /** base64：带 DSC1 头的密文（明文 = 序列化的 sections Record） */
    data: string;
  };
}

/**
 * 加密快照的凭据载荷（issue #38）：`$DSH_HOME/.credentials.yaml` 原文整体加密。
 *
 * 为什么不放进 sections：`credentialsStatus`/`secrets` 是结构性拒绝分区
 * （SyncEngine.FORBIDDEN_SECTIONS 断言），凭据值必须走 sections 之外的独立载荷。
 * 只在 `includeSecrets=true`（由引擎强制 `encrypt=true`）的快照上出现，
 * 因此**永远**与 sections 一样是密文，明文既不落盘也不进 manifest。
 */
export interface EncryptedCredentials {
  /** 加密参数（salt/iv/authTag base64；与 security/encryption.ts 的 EncryptionInfo 对齐） */
  info: EncryptionInfo;
  /** base64：带 DSC1 头的密文（明文 = .credentials.yaml 原文） */
  data: string;
}

/** 快照载荷：upload() 入参 / download() 返回 */
export interface SyncSnapshot {
  id: string;
  createdAt: string; // ISO-8601 UTC
  manifest: ManifestSummary;
  /** JSON 分区数据 + 文件类分区（FilesSection）；加密快照为 EncryptedSections 密文载荷 */
  sections: Partial<Record<SectionId, SectionData>> | EncryptedSections;
  /** 加密凭据载荷（仅 includeSecrets=true 的加密快照携带；缺省 = 不含任何凭据值） */
  credentials?: EncryptedCredentials;
}

/**
 * 远端快照传输通道契约。
 * 实现约定：同 id 重复 upload 视为覆盖（幂等友好）；download 对不存在的 id 必须抛错。
 */
/**
 * 连通性探针结果（issue：落地 cloud-sync 借鉴项 ②）。
 *
 * 探针是**只读、零副作用**的自检：验证凭据、目标容器可达、以及（webdav）目标目录
 * 是否存在。失败**必须抛 SyncTransportError**（带 kind/status），由调用方按统一错误面
 * 渲染 —— 本类型只描述成功时的自述信息。
 */
export interface SyncProbeResult {
  /** 人类可读的一句话结论（已本地化；可直接展示） */
  message: string;
  /** 可执行的下一步提示（如「region 应为 cn-hangzhou」）；无则省略 */
  hint?: string;
  /** 探测到的远端快照数量（读得到索引时给出；读不到则省略，绝不猜 0） */
  snapshotCount?: number;
  /** 本次探测顺带创建的目标目录层级（webdav 首连自建；无则为空数组） */
  createdCollections?: string[];
}

/**
 * 写出/删除路径的**条件写**失败判定（两条通道共用的唯一实现处）：
 *  - 412 Precondition Failed 恒算（If-Match / If-None-Match 的语义）；
 *  - 409 只在**本次确实带了条件写头**时才算 —— S3 兼容端点用 409 表达「对象已存在 / 冲突」，
 *    而 WebDAV 的 409（如 MKCOL 缺父目录）与无条件的 409 另有含义，绝不能吞成并发冲突。
 *
 * 判定通过后仍须按通道报文细分：OSS 的 409 还可能表示 FileImmutable（桶被保护），
 * 那必须如实报错而不是谎称「别的设备改过索引」（见 s3-transport 的 conditionalFailure）。
 */
export function isPreconditionFailedStatus(status: number, opts: { guarded?: boolean } = {}): boolean {
  if (status === 412) return true;
  return status === 409 && opts.guarded === true;
}

export interface SyncTransport {
  readonly type: string;
  /** 列出远端已有快照（按 createdAt 升序） */
  list(): Promise<SyncSnapshotMeta[]>;
  /** 上传快照，返回其元信息（含各分区 hash） */
  upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta>;
  /** 下载快照完整载荷 */
  download(id: string): Promise<SyncSnapshot>;
  /** 删除远端快照（不存在视为成功） */
  delete(id: string): Promise<void>;
  /**
   * 连通性探针（只读自检；可选实现 —— git 通道按 fast-forward 语义自证，不实现即视为不支持）。
   *
   * 约定：**不写任何快照数据**（webdav 允许幂等 MKCOL 补齐目标目录，这是唯一被允许的写副作用，
   * 因为「远端目录不存在」正是它要修的故障）；凭据/权限/容器问题一律抛 SyncTransportError。
   */
  probe?(): Promise<SyncProbeResult>;
}

/* ---------------- 统一错误面 / 重试 / 超时（两条通道共用，t24） ---------------- */

/** 传输层错误分类：上层（同步引擎 / 调度器 / 宿主）可按 kind / retryable 分流，不必解析 message。
 *  - network：连接层故障（DNS / 连接重置 / 网络不可达）—— 瞬时，可重试；
 *  - timeout：命令 / 请求超时 —— 瞬时，可重试；
 *  - server：5xx 与 429（限流）—— 瞬时，可重试；
 *  - auth：认证 / 授权失败 —— 重试无意义；
 *  - permission：已认证但权限不足（403 等）—— 重试无意义；与 auth 分开，便于上层给出不同处置；
 *  - notfound：远端实体不存在 —— 重试无意义；
 *  - conflict：并发 / 非快进 / 锁冲突 —— 需人工决策；
 *  - config：**本机配置缺失**（如 git 没配 user.name/user.email 导致 commit exit 128）——
 *    重试无意义、但**本机一步就能修好**，且不代表环境进入半写状态；上层据此收窄处置
 *    （标记为 localOnly，不升全局 SAFE MODE，见 core/external-failure.ts）；
 *  - client：其它 4xx（请求本身有问题）—— 重试无意义；
 *  - protocol：响应或载荷不符合契约（解析失败、目录缺 manifest、重定向超限）；
 *  - unknown：无法归类（宁可当不可重试）。 */
export type SyncTransportErrorKind =
  | 'network'
  | 'timeout'
  | 'server'
  | 'auth'
  | 'permission'
  | 'config'
  | 'notfound'
  | 'conflict'
  | 'client'
  | 'protocol'
  | 'unknown';

/** 默认可重试分类 = 瞬时网络故障；其余一律不重试（语义不明不冒险）。 */
const RETRYABLE_KINDS: readonly SyncTransportErrorKind[] = ['network', 'timeout', 'server'];

export interface SyncTransportErrorOptions {
  kind?: SyncTransportErrorKind;
  /** 显式覆盖由 kind 推导出的默认可重试性（一般不需要） */
  retryable?: boolean;
  /** HTTP 状态码（webdav 通道；git 通道无） */
  status?: number;
  cause?: unknown;
  /**
   * 稳定的**机器可判定**错误码（可选）。
   *
   * 为什么不用 message 判：文案会随语言与措辞变，路由/UI 需要的是「这是哪一种情况」。
   * 当前唯一使用点 = `probe-unsupported`（该通道没实现连通性自检 ⇒ 这是**能力边界**，不是故障，
   * 界面必须按中性提示渲染而不是红色「操作失败」）。
   */
  code?: string;
}

/**
 * 同步通道**统一错误基类**。GitTransportError / WebDavTransportError 都继承它，
 * 于是上层可以 `err instanceof SyncTransportError` 拿到 kind / retryable / status，
 * 而不是只能 `err instanceof Error ? err.message : String(err)` 读字符串。
 */
export class SyncTransportError extends Error {
  readonly kind: SyncTransportErrorKind;
  readonly retryable: boolean;
  readonly status: number | undefined;
  readonly code: string | undefined;

  constructor(message: string, opts: SyncTransportErrorOptions = {}) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = 'SyncTransportError';
    this.kind = opts.kind ?? 'unknown';
    this.retryable = opts.retryable ?? RETRYABLE_KINDS.includes(this.kind);
    this.status = opts.status;
    this.code = opts.code;
    // 明确属于网络/超时/5xx/401鉴权/本机配置类失败（或显式可重试且非未知）：
    // 不会造成本机磁盘半写态，打上外部可重试标记，防止 phase3 误升全局 durable SAFE MODE。
    if (NON_BLOCKING_EXTERNAL_REASONS.has(this.kind)) {
      markRetryableExternalFailure(this, this.kind);
    } else if (this.retryable && this.kind !== 'unknown') {
      markRetryableExternalFailure(this, 'network');
    }
  }
}

/** 是否为同步传输层错误（跨通道统一判定） */
export function isSyncTransportError(err: unknown): err is SyncTransportError {
  return err instanceof SyncTransportError;
}

/* ---------------- 观测错误结构化分类（§3.8 / ADR-007） ---------------- */

/**
 * §3.8 `ObservationError` 的传输层等价形状（成员与冻结契约 `repair-contracts.ts` 逐字一致）。
 *
 * 为什么不直接 import repair-contracts：该模块按 ADR-001 对 engine/runtime.ts 做 type-only 引用，
 * transport.ts 一旦反向引用就会形成运行时循环依赖图（arch:check no-circular）。这里保持结构兼容，
 * 调用方仍可把本类型赋给冻结的 `ObservationError`。
 */
export type ObservationErrorClass =
  | 'auth'
  | 'permission'
  | 'network'
  | 'timeout'
  | 'notfound'
  | 'corrupt'
  | 'protocol'
  | 'config'
  | 'unknown';

export interface ObservationError {
  readonly kind: ObservationErrorClass;
  readonly code: string;
  readonly retryable: boolean;
  readonly detail?: string;
}

/**
 * provider 级内部协议码（T9）：这些码是「载荷不符合契约」，不是鉴权失败，也不是可重试网络故障。
 * 按 ADR-007 必须原样保留为 `protocol` + 不可重试，绝不折成 `network` / `auth` / `corrupt`。
 */
export const OBSERVATION_PROTOCOL_CODES: readonly string[] = [
  'xml-entity-invalid',
  'base64-invalid',
  'webdav-path-rejected',
  'chunk-pointer-invalid',
] as const;

const OBSERVATION_PROTOCOL_CODE_SET: ReadonlySet<string> = new Set(OBSERVATION_PROTOCOL_CODES);
const SAFE_OBSERVATION_CODE = /^[a-z0-9][a-z0-9_-]*$/;

function safeObservationCode(value: string | undefined, fallback: string): string {
  return value !== undefined && value !== '' && SAFE_OBSERVATION_CODE.test(value) ? value : fallback;
}

const TRANSPORT_KIND_OF_OBSERVATION: Readonly<Record<ObservationErrorClass, SyncTransportErrorKind>> = {
  auth: 'auth',
  permission: 'permission',
  network: 'network',
  timeout: 'timeout',
  notfound: 'notfound',
  corrupt: 'protocol',
  protocol: 'protocol',
  config: 'config',
  unknown: 'unknown',
};

/**
 * 观测失败的结构化错误：`observation` 是 §3.8 的 `ObservationError`，`kind/status/retryable/code`
 * 同时保持 `SyncTransportError` 兼容面（调用方仍可用 `instanceof` 与既有分类字段）。
 *
 * 消息只含 `kind` 与安全 code，不拼接底层 message / 路径 / 凭据；也不挂 `cause`（底层错误可能夹带
 * token）。`permission` 没有对应 status 时补 403，使 `classifyError` 能落到 auth 类而不是 permanent。
 */
export class SyncObservationError extends SyncTransportError {
  readonly observation: ObservationError;

  constructor(
    observation: ObservationError,
    options: { readonly status?: number } = {},
  ) {
    const status = options.status ?? (observation.kind === 'permission' ? 403 : undefined);
    super(`remote observation failed: ${observation.kind} (${observation.code})`, {
      kind: TRANSPORT_KIND_OF_OBSERVATION[observation.kind],
      retryable: observation.retryable,
      ...(status === undefined ? {} : { status }),
      code: observation.code,
    });
    this.name = 'SyncObservationError';
    this.observation = observation;
    // 403 permission 与 401 auth 一样属于「外部凭据/权限」而非本机盘面损坏，别让 phase3 误升 SAFE MODE。
    if (observation.kind === 'permission') markRetryableExternalFailure(this, 'auth');
  }
}

export function isSyncObservationError(err: unknown): err is SyncObservationError {
  return err instanceof SyncObservationError;
}

/**
 * 任意错误 → §3.8 `ObservationError`（纯分类，不含原始 message/detail）。
 *
 * 顺序：ADR-007 协议码优先 → HTTP 401/403 → 传输 kind → 其它。`retryable` 保留原错误属性
 * （仅对可重试类别给 true），协议类与鉴权/权限类恒为 false。
 */
export function toObservationError(error: unknown): ObservationError {
  if (error instanceof SyncObservationError) return error.observation;
  const record = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : null;
  const codeRaw = record !== null && typeof record['code'] === 'string' ? record['code'] : undefined;
  const kindRaw = record !== null && typeof record['kind'] === 'string' ? record['kind'] : '';
  const kind = kindRaw.toLowerCase();
  const status = record !== null && typeof record['status'] === 'number' ? record['status'] : undefined;
  const retryableRaw = record !== null && typeof record['retryable'] === 'boolean' ? record['retryable'] : undefined;
  const message = record !== null && typeof record['message'] === 'string'
    ? record['message'].toLowerCase()
    : (typeof error === 'string' ? error.toLowerCase() : '');
  const codeText = codeRaw?.toLowerCase() ?? '';

  if (codeRaw !== undefined && OBSERVATION_PROTOCOL_CODE_SET.has(codeRaw)) {
    return { kind: 'protocol', code: codeRaw, retryable: false };
  }
  if (status === 401) {
    return { kind: 'auth', code: safeObservationCode(codeRaw, 'http-401'), retryable: false };
  }
  if (status === 403) {
    return { kind: 'permission', code: safeObservationCode(codeRaw, 'http-403'), retryable: false };
  }
  if (kind === 'auth') {
    const looksPermission = /forbidden|permission|insufficient|403/.test(message)
      || /forbidden|permission/.test(codeText);
    return looksPermission
      ? { kind: 'permission', code: safeObservationCode(codeRaw, 'permission-denied'), retryable: false }
      : { kind: 'auth', code: safeObservationCode(codeRaw, 'auth-failed'), retryable: false };
  }
  switch (kind) {
    case 'network':
      return { kind: 'network', code: safeObservationCode(codeRaw, 'network'), retryable: retryableRaw ?? true };
    case 'timeout':
      return { kind: 'timeout', code: safeObservationCode(codeRaw, 'timeout'), retryable: retryableRaw ?? true };
    case 'server':
      return { kind: 'network', code: safeObservationCode(codeRaw, 'server'), retryable: retryableRaw ?? true };
    case 'notfound':
      return { kind: 'notfound', code: safeObservationCode(codeRaw, 'notfound'), retryable: retryableRaw ?? false };
    case 'config':
      return { kind: 'config', code: safeObservationCode(codeRaw, 'config'), retryable: retryableRaw ?? false };
    case 'protocol':
      return { kind: 'protocol', code: safeObservationCode(codeRaw, 'protocol'), retryable: retryableRaw ?? false };
    case 'conflict':
    case 'client':
      // 观测读路径上的 4xx/条件失败不是可重试网络错误，也不该被说成 auth；保留为非重试协议类。
      return { kind: 'protocol', code: safeObservationCode(codeRaw, kind), retryable: false };
    default:
      break;
  }
  if (status !== undefined) {
    if (status === 404) return { kind: 'notfound', code: safeObservationCode(codeRaw, 'http-404'), retryable: false };
    if (status === 429 || status >= 500) {
      return { kind: 'network', code: safeObservationCode(codeRaw, `http-${status}`), retryable: true };
    }
    if (status >= 400) return { kind: 'protocol', code: safeObservationCode(codeRaw, `http-${status}`), retryable: false };
  }
  return { kind: 'unknown', code: safeObservationCode(codeRaw, 'unknown'), retryable: retryableRaw ?? false };
}

/** 该通道**不提供**连通性自检（能力边界，不是故障）：路由/UI 据此改用中性提示。 */
export const PROBE_UNSUPPORTED_CODE = 'probe-unsupported';

export function isProbeUnsupported(err: unknown): boolean {
  return err instanceof SyncTransportError && err.code === PROBE_UNSUPPORTED_CODE;
}

/** 是否值得重试：只有带可重试分类的传输层错误才重试；未知错误一律不重试。 */
export function isRetryableTransportError(err: unknown): boolean {
  return err instanceof SyncTransportError && err.retryable;
}

/** 有限次指数退避重试参数（两条通道共用；宿主可经 transport options.retry 覆盖） */
export interface SyncRetryOptions {
  /** 总尝试次数（含首次）；<= 1 视为不重试。缺省 3。 */
  attempts?: number;
  /** 首次退避（指数：base、2*base、4*base…）毫秒；缺省 250 */
  baseDelayMs?: number;
  /** 单次退避上限毫秒；缺省 2000 */
  maxDelayMs?: number;
  /** 可注入 sleep（测试用，避免真实等待） */
  sleep?: (ms: number) => Promise<void>;
  /** 每次重试前的观测回调（抛错不影响主流程） */
  onRetry?: (info: { attempt: number; delayMs: number; error: unknown }) => void;
}

/** 重试缺省值 */
export const DEFAULT_SYNC_RETRY: { attempts: number; baseDelayMs: number; maxDelayMs: number } = {
  attempts: 3,
  baseDelayMs: 250,
  maxDelayMs: 2000,
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 有限次指数退避重试。**调用约定：只包在幂等操作上**（读：list / download / GET）。
 *  - 只对 isRetryableTransportError 判定为可重试的错误重试；其它错误（含任何非传输层错误）立即上抛；
 *  - 重试耗尽 → 上抛**最后一次**的错误对象，kind / retryable 分类原样保留，供上层分流；
 *  - 写操作（upload / delete）**禁止**使用：webdav 的「PUT 快照 + PUT index」之间失败会留孤儿文件，
 *    git 的 push 有远端副作用。
 */
export async function withSyncRetry<T>(fn: () => Promise<T>, opts: SyncRetryOptions = {}): Promise<T> {
  const attempts = Math.max(1, Math.floor(opts.attempts ?? DEFAULT_SYNC_RETRY.attempts));
  const baseDelayMs = Math.max(0, opts.baseDelayMs ?? DEFAULT_SYNC_RETRY.baseDelayMs);
  const maxDelayMs = Math.max(baseDelayMs, opts.maxDelayMs ?? DEFAULT_SYNC_RETRY.maxDelayMs);
  const sleep = opts.sleep ?? defaultSleep;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= attempts || !isRetryableTransportError(err)) throw err;
      const delayMs = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      try {
        opts.onRetry?.({ attempt, delayMs, error: err });
      } catch {
        /* 观测回调不得影响主流程 */
      }
      await sleep(delayMs);
    }
  }
}

/**
 * 两条同步通道**共用的默认超时**（不再各自硬编码 60s / 120s）。
 * 取原两条通道中的较大者（webdav 120s）：统一只能放宽不能收紧，否则原本 120s 够大的快照上传会被判超时。
 * 需要不同值时由宿主经 transport 的 options.timeoutMs 注入。
 */
export const DEFAULT_SYNC_TIMEOUT_MS = 120_000;

/** HTTP 状态码 → 错误分类：429 / 5xx 可重试，401/403/404/409/423 与其它 4xx 不重试。 */
export function classifyHttpStatus(status: number): { kind: SyncTransportErrorKind; retryable: boolean; status: number } {
  if (status === 429) return { kind: 'server', retryable: true, status };
  if (status >= 500) return { kind: 'server', retryable: true, status };
  if (status === 401 || status === 403) return { kind: 'auth', retryable: false, status };
  if (status === 404) return { kind: 'notfound', retryable: false, status };
  if (status === 409 || status === 423) return { kind: 'conflict', retryable: false, status };
  return { kind: 'client', retryable: false, status };
}

/**
 * 网络层错误**文本** → 错误分类（git 的 stderr 与 webdav 的 request 异常共用同一口径）。
 * 判定顺序有讲究：git 会把真实原因包进 `unable to access ... :` 这类宽泛措辞，因此先判具体原因
 * （超时 / 连接层 / 5xx / 鉴权 / 404 / 冲突），最后才把宽泛包装词当作网络故障。
 */
export function classifyNetworkErrorText(text: string): { kind: SyncTransportErrorKind; retryable: boolean } {
  const t = text.toLowerCase();
  const has = (...needles: string[]): boolean => needles.some((n) => t.includes(n));
  // 状态码边界判定（不用转义序列，避免 \b 与数字粘连；等价于「前后非数字」）
  const status = (code: number): boolean => new RegExp('(^|[^0-9])' + String(code) + '([^0-9]|$)').test(t);
  if (has('etimedout', 'timed out', 'timeout', 'time out', 'socket hang up', 'operation was aborted')) {
    return { kind: 'timeout', retryable: true };
  }
  if (has('econnreset', 'econnrefused', 'eai_again', 'enotfound', 'enotreach', 'enetunreach', 'ehostunreach', 'network is unreachable',
    'connection reset', 'connection refused', 'connection closed', 'broken pipe', 'epipe',
    'resolve host', 'name or service not known', 'failed to connect', 'could not connect',
    'remote end hung up', 'early eof')) {
    return { kind: 'network', retryable: true };
  }
  if (status(429) || has('too many requests') || status(500) || status(502) || status(503) || status(504)
    || has('internal server error', 'bad gateway', 'service unavailable', 'gateway timeout')) {
    return { kind: 'server', retryable: true };
  }
  if (status(401) || status(403) || has('authentication failed', 'permission denied', 'access denied',
    'unauthorized', 'invalid credentials', 'bad credentials', 'token expired', 'could not read username', 'invalid username or password',
    // git/GitHub：口令不是有效令牌 —— 含「本机没配令牌、git 却提交了空口令」这条最常见的真机形态。
    // 远端文案分不清「令牌缺失」与「令牌失效」，两者都必须归 auth，上层才能给出可操作提示。
    'invalid username or token', 'password authentication is not supported',
    'support for password authentication was removed')) {
    return { kind: 'auth', retryable: false };
  }
  // 本机 git 身份缺失（真机 issue：commit exit 128 ⇒ 交易 NEEDS_ATTENTION ⇒ 误升 SAFE MODE）。
  // 放在 auth/notfound 之前：这类 stderr 里也可能带 'permission denied' 之外的宽泛词，
  // 但它与远端鉴权无关 —— 远端根本没被访问到，唯一修法是本机 git config。
  if (has('unable to auto-detect email address', 'empty ident name', 'tell me who you are',
    'author identity unknown', 'committer identity unknown', 'please configure your identity',
    'no name was given and auto-detection is disabled')) {
    return { kind: 'config', retryable: false };
  }
  if (status(404) || has('not found', 'does not exist', 'no such file')) {
    return { kind: 'notfound', retryable: false };
  }
  if (has('non-fast-forward', 'would be overwritten', 'already exists', 'rejected', 'conflict', 'locked')) {
    return { kind: 'conflict', retryable: false };
  }
  if (has('unable to access', 'could not read from remote')) {
    return { kind: 'network', retryable: true };
  }
  return { kind: 'unknown', retryable: false };
}

/** 由快照计算元信息：sections hash 记录 + manifest 摘要透传。
 *  加密快照（sections 为密文载荷）→ sections hash 记录为空（密文无法与本地明文比较）。 */
export function computeSnapshotMeta(snapshot: SyncSnapshot): SyncSnapshotMeta {
  const sections: SyncSnapshotMeta['sections'] = {};
  if (!isEncryptedSections(snapshot.sections)) {
    for (const [id, data] of Object.entries(snapshot.sections)) {
      sections[id as SectionId] = hashSection(data as SectionData);
    }
  }
  return { id: snapshot.id, createdAt: snapshot.createdAt, sections, manifest: snapshot.manifest };
}

/** 判定远端索引条目与本地快照「内容相同」（快照级跳过判定，供 webdav 通道增量上传用）：
 *  仅比较各分区内容 hash（sections 全等），不比较 createdAt / manifest 摘要
 *  （同 id 重复上传但内容未变 → 视为幂等覆盖，无需重新 PUT 载荷）。
 *  - 本地 sections 为空对象（加密快照：密文无法与远端明文 hash 比较）→ 返回 false，
 *    「无法比较」必须照常上传，绝不跳过；
 *  - 键集合与每个键的 hash 值全部相等 → true；否则 false。
 */
export function sectionsEqual(remote: SyncSnapshotMeta, local: SyncSnapshotMeta): boolean {
  const r = remote.sections;
  const l = local.sections;
  if (Object.keys(l).length === 0) return false; // 本地为空（加密快照）→ 无法比较
  if (Object.keys(r).length !== Object.keys(l).length) return false;
  for (const key of Object.keys(r)) {
    if (r[key as SectionId] !== l[key as SectionId]) return false;
  }
  return true;
}

/** 判定是否为加密凭据载荷（duck-typing：含 info 对象 + 非空 data 字符串）。 */
export function isEncryptedCredentials(v: unknown): v is EncryptedCredentials {
  if (v === null || typeof v !== 'object') return false;
  const c = v as { info?: unknown; data?: unknown };
  return typeof c.data === 'string' && c.data !== '' && c.info !== null && typeof c.info === 'object';
}

/** 判定 sections 是否为加密密文载荷（duck-typing：含 encrypted.info + encrypted.data 字符串）。 */
export function isEncryptedSections(sections: unknown): sections is EncryptedSections {
  if (sections === null || typeof sections !== 'object') return false;
  const enc = (sections as { encrypted?: unknown }).encrypted;
  if (enc === null || typeof enc !== 'object') return false;
  const e = enc as { info?: unknown; data?: unknown };
  return typeof e.data === 'string' && e.data !== '' && e.info !== null && typeof e.info === 'object';
}

/** 从导出 Manifest 提取摘要 */
export function manifestSummaryFrom(manifest: Manifest): ManifestSummary {
  return {
    schemaVersion: manifest.schemaVersion,
    dshVersion: manifest.source.dshVersion,
    platform: manifest.source.platform,
    sectionIds: Object.entries(manifest.sections)
      .filter(([, included]) => included)
      .map(([id]) => id) as SectionId[],
    containsSecrets: manifest.security.containsSecrets,
    ...(manifest.sourceHome !== undefined && manifest.sourceHome !== '' ? { sourceHome: manifest.sourceHome } : {}),
    // issue #168：整块透传（缺省不写 = 未知，旧快照/加密快照的形状不变）。投影是逐键手挑，
    // 漏掉哪一个键就等于在那个键上把源机的事实丢掉 —— 这就是本字段此前「目标机永远看不见」的成因。
    ...(manifest.fileSectionRedactions !== undefined
      ? { fileSectionRedactions: manifest.fileSectionRedactions }
      : {}),
  };
}

/** v1 HTTP 传输层（WebDAV / S3 / Gist）共用的单次请求适配器（代理感知、超时名归一 'TimeoutError'） */
export function createSyncRawRequest(
  userAgent: string,
  opts: { readonly stripContentLengthWhenEmptyBody?: boolean } = {},
): (
  method: string,
  url: string,
  options?: { headers?: Record<string, string>; body?: string; timeoutMs?: number },
) => Promise<{ status: number; ok: boolean; headers: Record<string, string>; text(): Promise<string> }> {
  return async (method, url, options = {}) => {
    const headers: Record<string, string> = {
      'User-Agent': userAgent,
      ...(options.headers ?? {}),
    };
    if (opts.stripContentLengthWhenEmptyBody && options.body === undefined) {
      delete headers['Content-Length'];
      delete headers['content-length'];
    }
    const timeoutMs = options.timeoutMs ?? 0;
    let res: Awaited<ReturnType<typeof requestOnce>>;
    try {
      res = await requestOnce({
        method,
        url,
        headers,
        ...(options.body !== undefined ? { body: options.body } : {}),
        ...(timeoutMs > 0 ? { timeoutMs } : {}),
      });
    } catch (err) {
      if (err instanceof Error && /timed out/i.test(err.message) && err.name !== 'TimeoutError') {
        const timeoutError = new Error(err.message);
        timeoutError.name = 'TimeoutError';
        throw timeoutError;
      }
      throw err;
    }
    const responseHeaders: Record<string, string> = {};
    res.headers.forEach((value, key) => { responseHeaders[key] = value });
    return {
      status: res.status,
      ok: res.status >= 200 && res.status < 300,
      headers: responseHeaders,
      text: async () => res.body.toString('utf8'),
    };
  };
}

/** 脱敏同步错误/日志文本中的令牌（含 URI 编码形态；短于 4 字符跳过以免误伤）。 */
export function maskSyncSecret(text: string, token: string): string {
  if (token.length < 4) return text;
  return text.split(token).join('[REDACTED]').split(encodeURIComponent(token)).join('[REDACTED]');
}
