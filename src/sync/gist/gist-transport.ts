/**
 * m-gist-channel：GitHub Gist 通道（SyncTransport 的 gist 实现）。
 *
 * 为什么单独一条通道：GitHub Gist 的 REST API 只靠一个 token 就能读写远端口袋仓库
 * （竞品 \`@dickpy/dsh-cloud-sync\` 的 \`type:'gist'\` 走 token + gistId 同一族），
 * 对「本机没有 git 二进制 / 只有一个 GitHub 账号」的用户是成本最低的远端。
 *
 * 远端布局（gist 是**扁平文件**命名空间，故用文件名前缀隔离）：
 *   <filePrefix>-index.json   —— 索引（SyncSnapshotMeta 数组）
 *   <filePrefix>-<id>.json    —— 单个快照的完整载荷（SyncSnapshot 序列化）
 * 缺省 filePrefix = \`dsh-sync\`（改前缀 = 同一 gist 里换一套互不干扰的同步数据）。
 *
 * 设计：
 * - list：GET /gists/{id} → 取索引文件内容（内容被 GitHub 截断时回落 raw_url）→ 按 createdAt 升序；
 * - upload：GET 当前 gist → 快照级跳过（同 id 且 sections hash 全等 → 零 PATCH）→
 *   一次 PATCH 同时写快照文件与索引（索引最后落盘：快照成功才更新索引）→
 *   **写后复核**（重新 GET 索引：本次条目在、读前条目未丢；被别人改过则整轮重做，最多 3 轮）；
 * - download：从 gist 载荷取文件内容；\`truncated: true\` 时回落 \`raw_url\`（跨源跳转剥离 Authorization）；
 * - delete：PATCH 里把快照文件置 null（GitHub 的删除语义）+ 写回合并后的索引；
 * - 认证：\`Authorization: Bearer <token>\`（token 只从注入的 \`credentials.getToken()\` 读取，
 *   绝不进日志 / 不进错误消息 / 不落盘；raw 下载不带 token —— gh 的 raw 地址本身不可猜且跨源）。
 *
 * **不做 blob 外置**（与 S3/WebDAV 通道的差别，刻意为之）：gist 一次 GET 就把**全部文件内容**
 * 吐回来、单文件内容超限会被截断、且文件数有上限 —— 把会话逐文件外置到 gist 会同时撞上这三条；
 * 本通道定位是「配置类分区的低门槛远端」。会话这类大分区请走 git / webdav / s3 通道。
 *
 * **附件分区（attachments）物理装不下**（计划 2026-11-28 §4 D3）：一份快照就是一个 JSON 文件，
 * 解析上限 512 MiB、二进制还要按 base64 再放大 33% ⇒ `upload()` 在**任何远端读写之前**拒绝，
 * 机器码 `GIST_ATTACHMENTS_UNSUPPORTED_CODE`、文案键 `sync.gistAttachmentsUnsupported`。
 * **不静默裁剪**：裁掉附件继续推 = 远端多一份「看起来成功、实际缺东西」的快照。
 */
import { requestOnce } from '../../utils/proxy.ts';
import type { RawResponse } from '../../utils/proxy.ts';
import { parseJsonSafe } from '../../utils/json.ts';
import type { MsgFunc } from '../../core/msg-types.ts';
import { deserializeSnapshot, serializeSnapshot } from '../snapshot-json.ts';
import {
  classifyHttpStatus, classifyNetworkErrorText, computeSnapshotMeta, DEFAULT_SYNC_TIMEOUT_MS,
  isEncryptedSections, sectionsEqual, SyncTransportError, withSyncRetry,
} from '../transport.ts';
import type {
  SyncProbeResult, SyncRetryOptions, SyncSnapshot, SyncSnapshotMeta, SyncTransport, SyncTransportErrorOptions,
} from '../transport.ts';
import { engineMsg } from '../messages.ts';
import { gistMsg } from './messages.ts';
import { composeMsg } from '../s3/messages.ts';

/** 快照 id 安全字符集：字母数字开头，仅 . _ -；防文件名注入 */
const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** 保留 id（与索引文件名冲突） */
const RESERVED_IDS = new Set(['index']);
/** 缺省 GitHub API 根 */
export const GIST_DEFAULT_API_BASE_URL = 'https://api.github.com';
/** 缺省文件前缀 */
export const GIST_DEFAULT_FILE_PREFIX = 'dsh-sync';
/** GitHub API 版本（显式固定，避免随 GitHub 默认值漂移） */
const GITHUB_API_VERSION = '2022-11-28';
/** 错误消息里截取的响应体最大长度 */
const ERR_BODY_MAX = 500;
/** 跟随的重定向上限（gist raw 地址可能 302 到 CDN 直链） */
const MAX_REDIRECTS = 3;
/** 写后复核失败（索引被并发改动）时，整轮「读-合并-写」的最大尝试次数 */
const MAX_INDEX_WRITE_ATTEMPTS = 3;
/** 缺省的重做间隔 ms（测试注入 0，禁止真实等待拖慢测试） */
const DEFAULT_INDEX_CONFLICT_RETRY_DELAY_MS = 200;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const REDACTED = '[REDACTED]';

/**
 * 含附件推送的稳定**机器码**（计划 2026-11-28 §4 D3）。
 *
 * 为什么是「能力边界」而不是「故障」：gist 的远端布局是**扁平单文件**（每份快照 = 一整个
 * JSON 文件，见文首「不做 blob 外置」），装不下附件分区 —— 与凭据错、网络断这类可修复的
 * 故障不同，它换一次配置就好（改走 git / webdav / s3）。上层（路由 / UI）据此按中性提示
 * 渲染，而不是提示「重试」。同族先例 = `PROBE_UNSUPPORTED_CODE`（`../transport.ts`）。
 *
 * 用户文案键 = `sync.gistAttachmentsUnsupported`（落在 `src/sync/messages.ts`，engineMsg 口径）。
 */
export const GIST_ATTACHMENTS_UNSUPPORTED_CODE = 'attachments-unsupported';

/**
 * 该快照是否**声明**了附件分区（计划 2026-11-28 §4 D3 / D5）。
 *
 * 两处都看，缺一不可：
 * - 明文快照：判据是 `sections.attachments` 是否存在；
 * - 加密快照：`sections` 整份是密文（`EncryptedSections`），但 `manifest.sectionIds` 是**明文
 *   分区清单**（`SyncEngine.push` 由明文 sections 的键派生，加密也保留）⇒ 密文也判得出来。
 *
 * 宁可把「清单里有、实际是空分区」的载荷也挡在写前：gist 上多写一份**装不下的**快照，
 * 用户拿到的是一份读不回来的远端历史，比一次明确的拒绝糟得多（D3 明令禁止静默裁剪）。
 */
function declaresAttachments(snapshot: SyncSnapshot): boolean {
  if (snapshot.manifest.sectionIds.includes('attachments')) return true;
  return !isEncryptedSections(snapshot.sections) && snapshot.sections.attachments !== undefined;
}

/**
 * **gist 通道不做条件写**（issue #110，2026-10 实测）：`PATCH /gists/{id}` 对**任何**条件请求头
 * 都直接回 400 —— `Conditional request headers are not allowed in unsafe requests unless supported
 * by the endpoint`，与 ETag 强弱无关（同一请求去掉 If-Match 即 200）。故本通道的 PATCH 一律不带
 * `If-Match`，也**没有**写前并发保护；要并发保护请用 git / webdav / s3 通道（那里的索引写是条件写）。
 *
 * 没有条件头不等于放任覆盖：upload 在 PATCH 之后**重新 GET 索引复核**（见 upload 注释）。
 * 复核能抓住「我们写完之后又被别人整体覆盖」，抓不住「别人在我们读取与 PATCH 之间写入」
 * —— 那些条目我们压根没读到，任何无条件写都不可能发现；这条残余限制是通道本身决定的。
 */

/** 请求选项：headers / body / 覆盖默认超时（ms；0 = 不超时） */
export interface GistRequestOptions {
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

/** 请求响应最小形状（兼容 fetch Response 的 status/ok/text()；headers 供重定向读 location） */
export interface GistResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly headers?: Record<string, string>;
  text(): Promise<string>;
}

/** 可注入的请求函数（测试 mock 用）；method/url/options */
export type GistRequestFn = (
  method: string,
  url: string,
  options?: GistRequestOptions,
) => Promise<GistResponse>;

/** 凭据提供者：token 只从这里读取，绝不落盘/进日志/回传 */
export interface GistCredentialProvider {
  getToken(): Promise<string>;
}

export interface GistTransportOptions {
  /** 目标 gist id（十六进制串；由用户在 GitHub 上新建一个（私密）gist 后填入） */
  gistId: string;
  /** token 提供者（GitHub PAT / OAuth token，需 gist scope） */
  credentials: GistCredentialProvider;
  /** GitHub API 根；缺省 https://api.github.com（GitHub Enterprise 可改） */
  apiBaseUrl?: string;
  /** gist 内文件名前缀；缺省 dsh-sync */
  filePrefix?: string;
  /** 可注入请求（测试 mock 用）；缺省 = 经 utils/proxy 的出站请求（代理感知） */
  request?: GistRequestFn;
  /** 单请求超时 ms；缺省 = 两条既有通道共用的 DEFAULT_SYNC_TIMEOUT_MS（120000）；0 = 不超时 */
  timeoutMs?: number;
  /** 幂等读操作（list/download）的网络重试参数；写操作（upload/delete）不使用 */
  retry?: SyncRetryOptions;
  /**
   * 写后复核发现「索引被并发改动」时的重做间隔 ms；缺省 200，0 = 不等待（测试用）。
   * 只影响 upload 的重做节奏，不改变任何条件的请求头（gist 端点拒绝条件头）。
   */
  indexConflictRetryDelayMs?: number;
  /** 消息翻译器（缺省 zh；见 ./messages.ts） */
  msg?: MsgFunc;
}

/** Gist 通道错误：继承统一错误基类（kind / retryable / status 对上层可见）。 */
export class GistTransportError extends SyncTransportError {
  constructor(message: string, opts: SyncTransportErrorOptions = {}) {
    super(message, opts);
    this.name = 'GistTransportError';
  }
}

/** GitHub gist 载荷里的单文件条目 */
interface GistFileEntry {
  filename?: string;
  raw_url?: string;
  size?: number;
  truncated?: boolean;
  content?: string;
}

/** 缺省请求实现：经 utils/proxy 的出站请求（代理感知，零全局副作用），**不跟随重定向**。 */
const defaultRequest: GistRequestFn = async (method, url, options = {}) => {
  const headers: Record<string, string> = {
    'User-Agent': 'DSH-Config-Manager (Gist Client)',
    ...(options.headers ?? {}),
  };
  const timeoutMs = options.timeoutMs ?? 0;
  let res: RawResponse;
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

/** Gist id 形状（GitHub 为十六进制串） */
const GIST_ID_RE = /^[0-9a-f]{5,64}$/i;

/** 实现 SyncTransport 的 GitHub Gist 通道。 */
export class GistTransport implements SyncTransport {
  readonly type = 'gist';

  private readonly o: {
    gistId: string;
    credentials: GistCredentialProvider;
    apiBaseUrl: string;
    filePrefix: string;
    request: GistRequestFn;
    timeoutMs: number;
    retry: SyncRetryOptions;
    indexConflictRetryDelayMs: number;
    msg: MsgFunc;
  };

  constructor(options: GistTransportOptions) {
    // t90（同 t79 口径）：宿主 msg 是 **core 目录**的翻译器，`sync.gist.*` 键只在本地目录里
    //（core 命中 0）⇒ 直接用会显示裸键名。composeMsg = 宿主优先 → 本地目录兜底 → 两边都没有才回退键名。
    const msg = composeMsg(options.msg, gistMsg);
    const gistId = typeof options.gistId === 'string' ? options.gistId.trim() : '';
    if (gistId === '') throw new GistTransportError(msg('sync.gist.gistIdRequired'));
    if (!GIST_ID_RE.test(gistId)) throw new GistTransportError(msg('sync.gist.gistIdInvalid', { id: gistId }));
    if (options.credentials === null || typeof options.credentials !== 'object'
      || typeof options.credentials.getToken !== 'function') {
      throw new GistTransportError(msg('sync.gist.tokenRequired'));
    }
    const apiBaseUrl = (options.apiBaseUrl ?? GIST_DEFAULT_API_BASE_URL).trim().replace(/\/+$/, '');
    let parsedBase: URL;
    try {
      parsedBase = new URL(apiBaseUrl);
    } catch {
      throw new GistTransportError(msg('sync.gist.apiBaseUrlInvalid', { url: apiBaseUrl }));
    }
    if ((parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:')
      || parsedBase.username !== '' || parsedBase.password !== '') {
      throw new GistTransportError(msg('sync.gist.apiBaseUrlInvalid', { url: apiBaseUrl }));
    }
    const filePrefix = (options.filePrefix ?? GIST_DEFAULT_FILE_PREFIX).trim().replace(/^\/+/, '').replace(/\/+$/, '');
    if (filePrefix === '' || filePrefix.includes('/') || filePrefix.includes('..')) {
      throw new GistTransportError(msg('sync.gist.filePrefixInvalid', { prefix: filePrefix }));
    }
    this.o = {
      gistId,
      credentials: options.credentials,
      apiBaseUrl,
      filePrefix,
      request: options.request ?? defaultRequest,
      timeoutMs: options.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS,
      retry: options.retry ?? {},
      indexConflictRetryDelayMs: options.indexConflictRetryDelayMs ?? DEFAULT_INDEX_CONFLICT_RETRY_DELAY_MS,
      msg,
    };
  }

  /** gist 里的文件名（非密；供 UI/排障显示） */
  get indexFileName(): string {
    return this.o.filePrefix + '-index.json';
  }

  /** 列出远端已有快照（按 createdAt 升序）；索引文件缺失视为空 gist。 */
  async list(): Promise<SyncSnapshotMeta[]> {
    return await withSyncRetry(async () => {
      const token = await this.tokenOnce();
      const files = await this.readGistFiles(token);
      const raw = await this.readFileText(files, this.indexFileName, token);
      if (raw === null) return [];
      return this.parseIndex(raw, this.gistUrl(), token);
    }, this.o.retry);
  }

  /**
   * 含附件 ⇒ 在**写任何远端内容之前**拒绝（计划 2026-11-28 §4 D3）。
   *
   * 为什么不「把附件裁掉继续推」（D3 明令禁止静默裁剪）：gist 一份快照就是一个 JSON 文件
   * （二进制按 base64 再放大 33%），带附件的载荷要么超单文件/解析上限，要么被 GitHub 截断成
   * 半份 —— 两种都会在远端留下「看起来成功、实际缺东西」的快照。同步的成功必须能被读回证明，
   * 所以这里直接失败：零远端请求、零 PATCH、不写半截索引。
   *
   * 文案解析是三层：宿主 msg（认得就用）→ **sync 域目录**（键在这里，engineMsg 口径）→
   * gist 本地目录。中间那层必须显式给：构造期组的是「宿主 → gist 本地目录」，而这个键只在
   * sync 域目录里，宿主没注入 msg 时会回落成裸键名 —— 可这条错误**必须**在报告里显示成人话
   * （路由 `writeSyncRouteError` 把 message 原样放进响应体）。
   *
   * kind='client'：请求本身（把装不下的载荷推给 gist）不成立，重试无意义；
   * retryable=false 与「网络抖一下」显式分开，避免调度器把能力边界当瞬时故障反复重试。
   */
  private assertAttachmentsSupported(snapshot: SyncSnapshot): void {
    if (!declaresAttachments(snapshot)) return;
    const text = composeMsg(this.o.msg, engineMsg)('sync.gistAttachmentsUnsupported');
    throw new GistTransportError(text, {
      kind: 'client',
      code: GIST_ATTACHMENTS_UNSUPPORTED_CODE,
      retryable: false,
    });
  }

  /**
   * 上传快照（同 id 覆盖，幂等友好）；内容未变时零 PATCH 直接返回远端 meta。
   *
   * 本通道没有条件写（文首 issue #110），所以用**写后复核**顶住最危险的一类覆盖：
   * PATCH 之后重新 GET 索引并核对 ① 本次条目在且分区 hash 全等；② 读前已有的条目
   * （除本次 id 外）一个都没消失。任一条不成立 = 索引在写入窗口里被别人改过 ⇒ 重新读
   * 最新索引、重新合并、再写，最多 3 轮；仍不成立则抛 `sync.gist.indexConflict`，
   * **绝不静默把别人的条目吞掉**。
   *
   * 残余限制（通道物理决定，不是疏忽）：别人在「我们读取」与「我们 PATCH」之间写入的
   * 条目我们没读到，无条件写无法发现，只能被我们这次整体覆盖 —— 要堵这个窗口请用
   * git / webdav / s3（索引写是条件写）。
   */
  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    // 能力边界先判（计划 2026-11-28 §4 D3）：gist 的扁平单文件布局装不下附件分区。
    // 顺序刻意排在 id 校验与 token 读取之前 —— 装不下的载荷不该走到任何写入准备，
    // 失败点越靠前，「零远端写入 / 零部分提交」越能被测试与审计直接观测。
    this.assertAttachmentsSupported(snapshot);
    this.assertSafeId(snapshot.id);
    const token = await this.tokenOnce();
    const meta = computeSnapshotMeta(snapshot);
    for (let attempt = 1; attempt <= MAX_INDEX_WRITE_ATTEMPTS; attempt += 1) {
      const { files } = await this.readGist(token);
      const idxRaw = await this.readFileText(files, this.indexFileName, token);
      const idxBefore = idxRaw === null ? [] : this.parseIndex(idxRaw, this.gistUrl(), token);
      const existing = idxBefore.find((m) => m.id === snapshot.id);
      if (existing !== undefined && sectionsEqual(existing, meta)) return existing;

      const merged = idxBefore.filter((m) => m.id !== snapshot.id);
      merged.push(meta);
      merged.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
      // 一次 PATCH 写两个文件：快照先、索引后（索引是「有哪些快照」的权威视图）
      const body = JSON.stringify({
        files: {
          [this.snapshotFileName(snapshot.id)]: { content: serializeSnapshot(snapshot) },
          [this.indexFileName]: { content: JSON.stringify(merged) },
        },
      });
      const res = await this.send('PATCH', this.gistUrl(), token, { body });
      if (!res.ok) {
        throw new GistTransportError(
          await this.failText('PATCH', this.gistUrl(), res, token),
          this.classify(res.status, await this.safeText(res)),
        );
      }
      if (await this.verifyIndexLanded(token, { mineId: meta.id, mineMeta: meta, before: idxBefore })) return meta;
      if (attempt === MAX_INDEX_WRITE_ATTEMPTS) break;
      await this.waitIndexConflictRetry();
    }
    throw new GistTransportError(
      this.o.msg('sync.gist.indexConflict', { attempts: String(MAX_INDEX_WRITE_ATTEMPTS) }),
      { kind: 'conflict', code: 'index-conflict' },
    );
  }

  /**
   * 写后复核（upload / delete 共用的唯一实现）：重新读索引，确认本次写入按预期落盘。
   * - 上传（`mineMeta`）：(a) 本次 id 的条目在场；非加密快照还要求 sections hash 全等
   *   （加密快照 sections 为空，密文无法与明文 hash 比较 ⇒ 只认「在场」，与 `sectionsEqual`
   *   的既有口径一致）；
   * - 删除（`expectedAbsent`）：(a) 本次 id 既不在索引里、载荷文件也已不存在；
   * - 两者共同：(b) 传入的读前既有条目（除本次 id 外）一个都不能少 —— 少一个就是被别人整体覆盖了。
   */
  private async verifyIndexLanded(
    token: string,
    args: {
      mineId: string;
      /** 上传才传：用于比对分区 hash。 */
      mineMeta?: SyncSnapshotMeta;
      /** 删除语义：要求目标 id 不在索引、载荷文件也已删除。 */
      expectedAbsent?: boolean;
      /** 读前看到的既有条目（删除侧跨轮累积，比对的是操作开始前那份）。 */
      before: SyncSnapshotMeta[];
    },
  ): Promise<boolean> {
    const { files } = await this.readGist(token);
    const raw = await this.readFileText(files, this.indexFileName, token);
    const idxAfter = raw === null ? [] : this.parseIndex(raw, this.gistUrl(), token);
    const mine = idxAfter.find((m) => m.id === args.mineId);
    if (args.expectedAbsent === true) {
      if (mine !== undefined) return false;
      // 载荷还在（null 没落盘 / 被别人改回来）同样视为删除没生效
      if (files[this.snapshotFileName(args.mineId)] !== undefined) return false;
    } else {
      if (mine === undefined) return false;
      const comparable = args.mineMeta !== undefined && Object.keys(args.mineMeta.sections).length > 0;
      if (comparable && !sectionsEqual(mine, args.mineMeta as SyncSnapshotMeta)) return false;
    }
    const present = new Set(idxAfter.map((m) => m.id));
    for (const before of args.before) {
      if (before.id !== args.mineId && !present.has(before.id)) return false;
    }
    return true;
  }

  /** 索引冲突重试间隔（0 = 不等待；测试注入 0 以避免真实 sleep 拖慢用例）。 */
  private async waitIndexConflictRetry(): Promise<void> {
    if (this.o.indexConflictRetryDelayMs <= 0) return;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, this.o.indexConflictRetryDelayMs);
    });
  }

  /** 下载快照完整载荷；不存在的 id 必须抛错（契约）。 */
  async download(id: string): Promise<SyncSnapshot> {
    this.assertSafeId(id);
    return await withSyncRetry(async () => {
      const token = await this.tokenOnce();
      const files = await this.readGistFiles(token);
      const fileName = this.snapshotFileName(id);
      const entry = files[fileName];
      if (entry === undefined) {
        throw new GistTransportError(
          this.o.msg('sync.gist.fileMissing', { file: fileName }),
          { kind: 'notfound', retryable: false, status: 404 },
        );
      }
      const raw = await this.readFileText(files, fileName, token);
      if (raw === null) {
        throw new GistTransportError(
          this.o.msg('sync.gist.fileMissing', { file: fileName }),
          { kind: 'notfound', retryable: false, status: 404 },
        );
      }
      return this.parseSnapshot(raw, id);
    }, this.o.retry);
  }

  /**
   * 删除远端快照（不存在视为成功）：PATCH 置 null + 写回摘除后的索引。
   *
   * 与 upload 同源的防护：本通道没有条件写（文首 issue #110），所以写后同样复核 ——
   * ① 目标 id 已从索引消失且载荷文件已删除；② 读前见过的其它条目一个都没少。
   * 任一条不成立 ⇒ 重新读最新索引、重新合并、再写，最多 `MAX_INDEX_WRITE_ATTEMPTS` 轮；
   * 仍不成立抛 `sync.gist.indexConflict`，**绝不静默把别人的条目吞掉**。
   *
   * 与 upload 的差异只有一处：「本来就没这条」时零 PATCH 幂等成功；但如果本轮已经复核失败过，
   * 就不再走幂等早退 —— 否则目标恰好已被覆盖删掉时，会用「无事可做」掩盖上一轮丢条目的问题。
   */
  async delete(id: string): Promise<void> {
    this.assertSafeId(id);
    const token = await this.tokenOnce();
    // 跨轮累积「读前见过」的条目：复核要比对操作开始前那份索引，而不是每轮重读后的索引
    const known = new Map<string, SyncSnapshotMeta>();
    let conflicted = false;
    for (let attempt = 1; attempt <= MAX_INDEX_WRITE_ATTEMPTS; attempt += 1) {
      const { files } = await this.readGist(token);
      const idxRaw = await this.readFileText(files, this.indexFileName, token);
      const idxBefore = idxRaw === null ? [] : this.parseIndex(idxRaw, this.gistUrl(), token);
      for (const meta of idxBefore) if (!known.has(meta.id)) known.set(meta.id, meta);
      const fileName = this.snapshotFileName(id);
      const existed = files[fileName] !== undefined;
      const listed = idxBefore.some((m) => m.id === id);
      if (!existed && !listed && !conflicted) return; // 文件与索引都没有 → 静默成功，不发 PATCH
      const remaining = idxBefore.filter((m) => m.id !== id);
      // 重做时目标载荷可能已被删掉 ⇒ 只写索引，不再置 null（对已不存在的文件置 null 是多余写入）
      const body = JSON.stringify({
        files: {
          ...(existed ? { [fileName]: null } : {}),
          [this.indexFileName]: { content: JSON.stringify(remaining) },
        },
      });
      const res = await this.send('PATCH', this.gistUrl(), token, { body });
      if (!res.ok) {
        throw new GistTransportError(
          await this.failText('PATCH', this.gistUrl(), res, token),
          this.classify(res.status, await this.safeText(res)),
        );
      }
      if (await this.verifyIndexLanded(token, { mineId: id, expectedAbsent: true, before: [...known.values()] })) return;
      conflicted = true;
      if (attempt === MAX_INDEX_WRITE_ATTEMPTS) break;
      await this.waitIndexConflictRetry();
    }
    throw new GistTransportError(
      this.o.msg('sync.gist.indexConflict', { attempts: String(MAX_INDEX_WRITE_ATTEMPTS) }),
      { kind: 'conflict', code: 'index-conflict' },
    );
  }

  /* ---------------- 内部实现 ---------------- */

  /**
   * 连通性探针（cloud-sync 借鉴项 ②③）：令牌有效性（GET /user）→ gist 可读 → 快照数 →
   * 归属提示（gist 里已有不属于本前缀的文件时给出 warning 级 hint，绝不自动删别人的文件）。
   * 只读：不打任何 PATCH。
   */
  async probe(): Promise<SyncProbeResult> {
    const token = await this.tokenOnce();
    const userUrl = this.o.apiBaseUrl + '/user';
    const me = await this.send('GET', userUrl, token);
    if (me.status === 401 || me.status === 403) {
      const body = await this.safeText(me);
      throw new GistTransportError(await this.failText('GET', userUrl, me, token, body), this.classify(me.status, body));
    }
    if (!me.ok) {
      const body = await this.safeText(me);
      throw new GistTransportError(await this.failText('GET', userUrl, me, token, body), this.classify(me.status, body));
    }
    const { files } = await this.readGist(token);
    const idxRaw = await this.readFileText(files, this.indexFileName, token);
    const count = idxRaw === null ? 0 : this.parseIndex(idxRaw, this.gistUrl(), token).length;
    const prefix = this.o.filePrefix + '-';
    const foreign = Object.keys(files).filter((name) => !name.startsWith(prefix)).length;
    return {
      message: this.o.msg('sync.gist.probeOk', { count: String(count) }),
      snapshotCount: count,
      ...(foreign > 0
        ? { hint: this.o.msg('sync.gist.probeForeignContent', { count: String(foreign), prefix: this.o.filePrefix }) }
        : {}),
    };
  }

  private assertSafeId(id: string): void {
    if (typeof id !== 'string' || !SAFE_ID_RE.test(id) || RESERVED_IDS.has(id)) {
      throw new GistTransportError(this.o.msg('sync.gist.invalidSnapshotId', { id: JSON.stringify(id) }));
    }
  }

  private gistUrl(): string {
    return this.o.apiBaseUrl + '/gists/' + this.o.gistId;
  }

  private snapshotFileName(id: string): string {
    return this.o.filePrefix + '-' + id + '.json';
  }

  /** 读取一次 token（失败 → 空串：请求按未认证失败，原因如实带回） */
  private async tokenOnce(): Promise<string> {
    try {
      return await this.o.credentials.getToken();
    } catch {
      return '';
    }
  }

  /** 发送一次请求（注入 GitHub 认证头）；网络错误/超时归一 */
  private async send(
    method: string,
    url: string,
    token: string,
    opts: { body?: string; raw?: boolean; headers?: Record<string, string> } = {},
  ): Promise<GistResponse> {
    const headers: Record<string, string> = opts.raw === true
      ? { accept: 'application/vnd.github.raw', 'User-Agent': 'DSH-Config-Manager (Gist Client)' }
      : {
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'X-GitHub-Api-Version': GITHUB_API_VERSION,
        ...(token !== '' ? { authorization: 'Bearer ' + token } : {}),
        // 附加请求头（本通道当前不注入条件头：gist 端点拒绝任何条件请求头，见文首说明）
        ...(opts.headers ?? {}),
      };
    try {
      return await this.o.request(method, url, {
        headers,
        ...(opts.body !== undefined ? { body: opts.body } : {}),
        timeoutMs: this.o.timeoutMs,
      });
    } catch (err) {
      if (this.isTimeout(err)) {
        throw new GistTransportError(
          this.o.msg('sync.gist.timeout', { method, url, timeout: String(this.o.timeoutMs) }),
          { kind: 'timeout', retryable: true, cause: err },
        );
      }
      const rawMsg = err instanceof Error
        ? (err.cause ? err.message + ' (' + String((err.cause as Error).message ?? err.cause) + ')' : err.message)
        : String(err);
      throw new GistTransportError(
        this.o.msg('sync.gist.requestError', { method, url, err: this.mask(rawMsg, token) }),
        { ...classifyNetworkErrorText(rawMsg), cause: err },
      );
    }
  }

  /** 读 gist（含全部文件条目）；404 → 明确「gist 不存在或无权访问」 */
  private async readGistFiles(token: string): Promise<Record<string, GistFileEntry>> {
    return (await this.readGist(token)).files;
  }

  /**
   * 读 gist 全量文件。响应 ETag **不用**：gist 的 PATCH 端点不接受任何条件请求头（issue #110 实测），
   * 读到强/弱 ETag 都无处可用，故这里不再解析。
   */
  private async readGist(token: string): Promise<{ files: Record<string, GistFileEntry> }> {
    const url = this.gistUrl();
    const res = await this.send('GET', url, token);
    if (res.status === 404) {
      throw new GistTransportError(
        this.o.msg('sync.gist.gistMissing', { id: this.o.gistId, status: '404' }),
        { kind: 'notfound', retryable: false, status: 404 },
      );
    }
    if (!res.ok) {
      const body = await this.safeText(res);
      throw new GistTransportError(await this.failText('GET', url, res, token, body), this.classify(res.status, body));
    }
    let parsed: unknown;
    try {
      parsed = parseJsonSafe(await res.text());
    } catch (err) {
      throw new GistTransportError(
        this.o.msg('sync.gist.indexInvalid', { url, err: this.mask(String((err as Error)?.message ?? ''), token) }),
        { kind: 'protocol', retryable: false },
      );
    }
    const files = (parsed as { files?: unknown } | null)?.files;
    if (files === null || typeof files !== 'object' || Array.isArray(files)) {
      throw new GistTransportError(
        this.o.msg('sync.gist.indexInvalid', { url, err: 'files missing' }),
        { kind: 'protocol', retryable: false },
      );
    }
    return { files: files as Record<string, GistFileEntry> };
  }

  /**
   * 取某个文件的内容：gist 载荷里直接有就用它；被 GitHub 截断（\`truncated\`）或内容缺失时
   * 回落 \`raw_url\` 重新下载（跨源跳转剥离 Authorization —— gh 的 raw 地址本身不可猜）。
   * 文件不存在 → null（调用方按各自语义处理）。
   */
  private async readFileText(
    files: Record<string, GistFileEntry>,
    fileName: string,
    token: string,
  ): Promise<string | null> {
    const entry = files[fileName];
    if (entry === undefined) return null;
    if (entry.truncated !== true && typeof entry.content === 'string') return entry.content;
    const rawUrl = typeof entry.raw_url === 'string' && entry.raw_url !== '' ? entry.raw_url : '';
    if (rawUrl === '') {
      throw new GistTransportError(
        this.o.msg('sync.gist.contentTruncated', { file: fileName, err: 'raw_url missing' }),
        { kind: 'protocol', retryable: false },
      );
    }
    return await this.fetchRaw(rawUrl, fileName, token);
  }

  /** 下载 raw 内容（最多跟随 MAX_REDIRECTS 跳；raw 请求不带 token） */
  private async fetchRaw(rawUrl: string, fileName: string, token: string): Promise<string> {
    let url = rawUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const res = await this.send('GET', url, '', { raw: true });
      if (REDIRECT_STATUSES.has(res.status)) {
        const location = res.headers?.['location'];
        if (typeof location === 'string' && location !== '') {
          try {
            url = new URL(location, url).toString();
            continue;
          } catch {
            /* Location 非法 → 当作最终响应处理 */
          }
        }
      }
      if (!res.ok) {
        throw new GistTransportError(
          this.o.msg('sync.gist.rawFetchFailed', { url, status: String(res.status) }),
          { ...classifyHttpStatus(res.status), status: res.status },
        );
      }
      return await res.text();
    }
    throw new GistTransportError(
      this.o.msg('sync.gist.tooManyRedirects', { url: rawUrl, n: String(MAX_REDIRECTS) }),
      { kind: 'protocol', retryable: false },
    );
  }

  private parseIndex(raw: string, url: string, token: string): SyncSnapshotMeta[] {
    let parsed: unknown;
    try {
      parsed = parseJsonSafe(raw);
    } catch (err) {
      throw new GistTransportError(
        this.o.msg('sync.gist.indexInvalid', { url, err: this.mask(String((err as Error)?.message ?? ''), token) }),
        { kind: 'protocol', retryable: false },
      );
    }
    if (!Array.isArray(parsed)) {
      throw new GistTransportError(
        this.o.msg('sync.gist.indexInvalid', { url, err: 'not an array' }),
        { kind: 'protocol', retryable: false },
      );
    }
    const valid = (m: unknown): m is SyncSnapshotMeta =>
      typeof m === 'object' && m !== null
      && typeof (m as SyncSnapshotMeta).id === 'string'
      && typeof (m as SyncSnapshotMeta).createdAt === 'string'
      && typeof (m as SyncSnapshotMeta).manifest === 'object' && (m as SyncSnapshotMeta).manifest !== null
      && typeof (m as SyncSnapshotMeta).sections === 'object' && (m as SyncSnapshotMeta).sections !== null;
    if (!parsed.every(valid)) {
      throw new GistTransportError(
        this.o.msg('sync.gist.indexInvalid', { url, err: 'invalid entry' }),
        { kind: 'protocol', retryable: false },
      );
    }
    const metas = parsed as SyncSnapshotMeta[];
    metas.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
    return metas;
  }

  private parseSnapshot(raw: string, id: string): SyncSnapshot {
    try {
      return deserializeSnapshot(raw);
    } catch (err) {
      throw new GistTransportError(
        this.o.msg('sync.gist.snapshotInvalid', { id, err: this.mask(String((err as Error)?.message ?? ''), '') }),
        { kind: 'protocol', retryable: false },
      );
    }
  }

  /** HTTP 状态 + 响应体 → 错误分类（GitHub 的限流是 403 + rate limit 文案 → 当可重试的 server 故障） */
  private classify(status: number, body: string): SyncTransportErrorOptions {
    if (status === 403 && /rate limit|secondary rate/i.test(body)) {
      return { kind: 'server', retryable: true, status };
    }
    return classifyHttpStatus(status);
  }

  /** 读响应体（失败 → 空串；不因读体失败而丢掉真正的 HTTP 状态原因） */
  private async safeText(res: GistResponse): Promise<string> {
    try {
      return (await res.text()).slice(0, ERR_BODY_MAX);
    } catch {
      return '';
    }
  }

  private async failText(
    method: string,
    url: string,
    res: GistResponse,
    token: string,
    prefetched?: string,
  ): Promise<string> {
    const body = prefetched ?? await this.safeText(res);
    return this.o.msg('sync.gist.requestFailed', {
      method,
      url,
      status: String(res.status),
      err: this.mask(body, token),
    });
  }

  private isTimeout(err: unknown): boolean {
    const name = (err as Error | undefined)?.name ?? '';
    if (name === 'TimeoutError') return true;
    if (name === 'AbortError') return true;
    if (typeof DOMException !== 'undefined' && err instanceof DOMException && name === 'AbortError') return true;
    return false;
  }

  /** 错误消息脱敏：token（原文与 URL 编码形态）一律替换 */
  private mask(text: string, token: string): string {
    if (!token) return text;
    let out = text.split(token).join(REDACTED);
    out = out.split(encodeURIComponent(token)).join(REDACTED);
    return out;
  }
}
