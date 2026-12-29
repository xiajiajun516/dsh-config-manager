/**
 * m-git-channel：Git 私有仓库通道（SyncTransport 的 git 实现）。
 *
 * 设计：
 * - 明文快照以「散文件目录」提交到 git 仓库：工作副本 <workDir>/snapshots/<id>/ 即 t2 layout 布局
 *   （manifest.json + 平铺 JSON 分区 + 文件类分区目录），每次 sync 一次 commit + push；
 * - 加密快照（EncryptedSections 密文载荷，无法平铺为明文 JSON 分区）走「密文单文件」布局：
 *   整个快照 JSON 提交到 <workDir>/snapshots-encrypted/<id>.json（远端已存密文；
 *   本地工作副本即远端镜像，不产生额外明文审计副本）。
 * - 命令执行走 node:child_process spawn（数组参数无 shell 注入、无 maxBuffer 截断错误），
 *   超时**整棵进程树**一起 kill（issue #122：只 SIGTERM git.exe 会留下 git-remote-https /
 *   index-pack 孤儿继续下载）；始终使用系统 PATH 中的 git（固定命令 'git'），可注入 exec 便于测试。
 * - 认证：token 仅从注入的 credentials provider 读取（每次网络操作时 getToken()），
 *   经 git credential helper（store --file=<临时文件>）传给 git —— token 不进入 argv、
 *   不进入 repoUrl、不写入任何同步内容/commit message/日志；临时凭据文件用后即删。
 * - 私有仓库判定：checkIsPrivate() 先匿名 ls-remote（成功=公开），失败再用凭据探测
 *   （成功=私有），isPrivateHint 缓存最近结果供 UI 提示（私有仓库为推荐使用场景）。
 * - 契约：同 id 重复 upload = 覆盖（幂等友好：内容无变化时不产生 commit）；download 不存在抛错；
 *   delete 不存在视为成功。
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createSnapshotFs, joinFs } from '../fs.ts';
import type { SnapshotFs } from '../fs.ts';
import { readSnapshotFromDir, SNAPSHOT_BLOB_REFS_SUFFIX, SNAPSHOT_KEEP_CONTENT, SNAPSHOT_KEEP_FILE, SNAPSHOT_MANIFEST_FILE, writeSnapshotToDir } from '../layout.ts';
import type { SnapshotDirManifest } from '../layout.ts';
import { BLOB_SECTIONS, gcBlobs, referencedBlobHashes } from '../blob-store.ts';
import type { BlobSink } from '../blob-store.ts';
import { deserializeSnapshot, serializeSnapshot } from '../snapshot-json.ts';
import { classifyRepoUrl, isPrivateRepoHost, normalizeGitSubdir } from '../sync-config.ts';
import {
  classifyNetworkErrorText, computeSnapshotMeta, DEFAULT_SYNC_TIMEOUT_MS, isEncryptedSections,
  SyncTransportError, withSyncRetry,
} from '../transport.ts';
import { markLocalOnlyExternalFailure } from '../../core/external-failure.ts';
import type {
  SyncProbeResult, SyncRetryOptions, SyncSnapshot, SyncSnapshotMeta, SyncTransport, SyncTransportErrorOptions,
} from '../transport.ts';
import { parseJsonSafe } from '../../utils/json.ts';
import { atomicWriteFile } from '../../utils/atomic-write.ts';
import { quoteGitValue } from '../../utils/git-quote.ts';
import { clearDirContents, credentialHeaderEnv, credentialUsernameForRepoUrl, isEmptyDir, isCredentialExecFailure, NON_INTERACTIVE_GIT_ENV } from './credential-auth.ts';
import { SECTION_FILE_PREFIXES } from '../../schema/config.ts';
import type { FilesSection, SectionData, SectionId } from '../../schema/types.ts';
import { zhMsg } from '../../core/messages.ts';
import type { MsgFunc } from '../../core/messages.ts';
import { withWorkdirLock, WorkdirLockError, type WorkdirLockHolder } from '../../utils/workdir-lock.ts';
import { fastForwardFetchArgs, fastForwardMergeArgs, isMissingRemoteRefError, parseCurrentBranch } from '../../utils/git-fast-forward.ts';

/** git 命令执行结果（code ≠ 0 = git 命令失败/退出非零） */
export interface GitExecResult {
  stdout: string;
  stderr: string;
  code: number;
}

/** 可注入的 git 执行器（测试 mock 用）；默认实现 = child_process.spawn promise 封装（超时杀进程树） */
export type GitExecFn = (
  cmd: string,
  args: string[],
  opts: { cwd?: string; timeoutMs?: number; env?: Record<string, string> },
) => Promise<GitExecResult>;

/** 工作副本自检事实（issue #79）：origin 是否已跟随配置地址、有无未上行的本地提交。 */
export interface GitWorkDirFacts {
  /** 工作副本路径（本地路径，可回显） */
  path: string;
  /** `.git` 是否存在（false = 尚未 clone，或该目录不是 git 仓库） */
  exists: boolean;
  /** 当前 origin（读不出 → null） */
  origin: string | null;
  /** 单独配置的 push URL（未单独配置 → null） */
  pushUrl: string | null;
  /** fetch / push 地址是否都已跟随 repoUrl（读不出 origin → false） */
  match: boolean;
  /** 领先全部远端跟踪引用的本地提交数（读不出 → null） */
  ahead: number | null;
  /** 工作树是否有未提交改动（读不出 → null） */
  dirty: boolean | null;
  /**
   * 远端跟踪分支上的快照数（issue #104 建议 3）：`snapshots/` 与 `snapshots-encrypted/`
   * 下的直接子项数（目录，或加密通道的 <id>.json 文件）。它和 `ahead` 一起回答
   * 「本地领先 N 个提交、可远端从来没收到过快照吗」—— 那正是 issue #104 里
   * 远端两周一个字节都没收到、用户却以为在正常备份的现场。
   * 只有 detail 自检时给出；无远端跟踪分支 / 读不出 → null。
   */
  remoteSnapshots: number | null;
  /**
   * 未上行的本地提交清单（F-2，2026-12-11）：`ahead` 只说「有几个」，用户要签字的是「哪些」——
   * `reclone` 会**丢弃**这些提交，而 `recloneConfirmMessage` 只警告「会被丢弃」，不给内容。
   *
   * 口径（与 `ahead` 严格同源）：`HEAD` 可达、任何远端跟踪引用都不可达的提交，最多 5 条，
   * 只读本地对象库（`git log`，不发网络）。因此：
   *  - 只在 detail 自检、且 `ahead > 0` 时才跑那条命令（`ahead === 0` 时零调用，不白开进程）；
   *  - `ahead` 读不出 → null；`ahead > 0` 但 `git log` 失败 → null（读不出 ≠ 没有）；
   *  - `ahead === 0` → `[]`（确知为空）；非 detail 自检 → null（未查询，不是「没有」）。
   */
  commits: readonly GitWorkDirCommit[] | null;
  /**
   * 工作副本当前被谁占着（SYNC-LOCK-08 B）。**非 null 时上面的字段全部不可信** ——
   * 这次自检根本没拿到锁，一条 git 命令都没跑，`exists:false` 只代表「没读到」。
   *
   * 为什么把它做成字段而不是抛错：忙是**状态**不是故障。状态接口拿它说「另一个实例正在同步，
   * 档案 X、pid Y、已经干了 Z 秒」，比一句「git 命令失败」有用得多，也不会把首页拖成 503。
   */
  busy?: GitWorkDirBusy;
}

/** 工作副本 busy 的身份（只读自检遇到等锁超时时给出）。 */
export interface GitWorkDirBusy {
  readonly pid: number | null;
  /** 档案标识：`scopeDir` 末段，`.../sync` → `web`，`.../sync-profiles/<name>` → `<name>` */
  readonly profile: string | null;
  readonly op: string | null;
  /** 持锁开始时刻（毫秒时间戳）；旧格式锁文件读不出 → null */
  readonly startedAtMs: number | null;
  /** 本次自检等锁等了多久（毫秒） */
  readonly waitedMs: number;
  /** 持锁者只做只读工作（不是同步）；状态接口据此不报「同步中」等待态 */
  readonly readOnly?: boolean;
}

/** 一条未推提交：`sha` 是短 sha（`%h`），`subject` 是提交标题首行。 */
export interface GitWorkDirCommit {
  sha: string;
  subject: string;
}

/**
 * 工作副本自检结果的短 TTL 缓存（`inspectWorkDir`，2026-10-27）。
 *
 * 为什么需要：自检的每个字段都是一次 `git.exe` 进程启动，Windows 上每次 ~80 ms 固定开销
 * （实测 detail 版 7 条命令 = 585 ms，`GET /sync/status` 整体 730 ms）。它挂在状态接口上，
 * 首页 / 同步页 / 切页 / 轮询会在几秒内重复索取，而工作副本状态不会在 10 秒里反复变化。
 *
 * 为什么放模块级而不是实例字段：`makeGitTransport()` 每次请求都新建实例（src/index.ts:3313），
 * 实例级缓存等于没有缓存。
 *
 * 「完整事实」判定：`detail: true` 的结果是默认结果的超集 ⇒ 完整条目能满足任何请求，默认条目
 * 不能满足 detail 请求；写回时 detail 结果总是覆盖，默认结果只在还没有完整条目时写入 ——
 * 否则一次默认请求会把刚拿到的 ahead/dirty/remoteSnapshots 冲掉。
 *
 * 失效：`withWorkdir` 在除自检之外的每条路径收尾后都删掉本 key（写操作必然可能改变事实）。
 */
const INSPECT_FACTS_TTL_MS = 10_000;
const inspectFactsCache = new Map<string, { at: number; detail: boolean; facts: GitWorkDirFacts }>();

/**
 * 未推提交清单的最大条数（F-2，2026-12-11）。
 *
 * 为什么封顶 5 条：这张卡回答的是「`reclone` 会丢掉什么」，不是「我的全部历史」。
 * 超过 5 条时界面写「另有 N 个未列出」——比截断后假装完整更诚实，也不让一张卡被历史撑长。
 */
const WORKDIR_COMMIT_LIST_MAX = 5;

/** `git log` 的字段分隔符（U+001F）：提交标题里可能带空格，普通空格分隔会切错。 */
const COMMIT_FIELD_SEP = '\u001f';

/**
 * 只读自检等锁的上限（2026-10-27）。
 *
 * 为什么和写路径不同：写操作本来就该等（一次 push 十几秒是正常的），但自检挂在
 * `GET /sync/status` 上，同步任务持锁期间它等待是**纯损失** —— 界面要的只是「工作副本有没有跟随
 * 当前地址」，拿不到锁就如实报忙，让请求有界返回（再退一步还有 10 s 的接口预算兜底）。此前它沿用
 * 缺省的 300 s：一次自动同步持锁就能让同步页每次打开都白等 10 s（真机 2026-10-27）。
 */
const INSPECT_WORKDIR_LOCK_TIMEOUT_MS = 1_500;

/** 身份字段缺失时的占位（中英通用，不落任何一种语言的词）。 */
const UNKNOWN_FIELD = '—';

/** `scopeDir` 末段 → 档案标识：`.../sync` 是 web 档案，`.../sync-profiles/<name>` 就是 `<name>`。 */
function profileOfScopeDir(scopeDir: string | null): string | null {
  if (scopeDir === null) return null;
  const base = path.basename(scopeDir);
  return base === 'sync' ? 'web' : base;
}

/** 毫秒 → 人类可读时长（`420ms` / `3.2s` / `1m20s`）：超时文案要报「等了多久」，不是一句「超时」。 */
function formatDuration(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  if (clamped < 1_000) return `${String(clamped)}ms`;
  const seconds = clamped / 1_000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes)}m${String(Math.round(seconds - minutes * 60))}s`;
}

/** `sync.git.workdirBusy` 的占位实参：把「谁在占、占哪个档案、等了多久、对方干了多久」都填上。
 *  导出仅为单测（文案身份是 A 的验收点，必须能直接断言，不靠间接路径）。 */
export function busyMessageParams(workDir: string, err: WorkdirLockError): Record<string, string> {
  const holder: WorkdirLockHolder | null = err.holder;
  const startedAtMs = holder?.startedAt == null ? Number.NaN : Date.parse(holder.startedAt);
  const elapsedMs = Number.isNaN(startedAtMs) ? null : Date.now() - startedAtMs;
  return {
    dir: workDir,
    profile: profileOfScopeDir(holder?.scopeDir ?? null) ?? UNKNOWN_FIELD,
    pid: holder?.pid == null ? UNKNOWN_FIELD : String(holder.pid),
    op: holder?.op ?? UNKNOWN_FIELD,
    waited: formatDuration(err.waitedMs),
    elapsed: elapsedMs === null ? UNKNOWN_FIELD : formatDuration(elapsedMs),
  };
}

/** 等锁超时 → busy 形状的 facts（SYNC-LOCK-08 B）：忙是状态，不是故障。 */
function busyWorkDirFacts(workDir: string, err: WorkdirLockError): GitWorkDirFacts {
  const holder = err.holder;
  const startedAtMs = holder?.startedAt == null ? Number.NaN : Date.parse(holder.startedAt);
  return {
    path: workDir,
    // busy 时这些字段一条 git 命令都没跑过，一律取最保守值；界面必须优先看 `busy`。
    exists: false,
    origin: null,
    pushUrl: null,
    match: false,
    ahead: null,
    dirty: null,
    remoteSnapshots: null,
    commits: null,
    busy: {
      pid: holder?.pid ?? null,
      profile: profileOfScopeDir(holder?.scopeDir ?? null),
      op: holder?.op ?? null,
      startedAtMs: Number.isNaN(startedAtMs) ? null : startedAtMs,
      waitedMs: err.waitedMs,
      readOnly: holder?.readOnly === true,
    },
  };
}

/**
 * 工作副本布局身份的进程内缓存（key = workDir，值同 `readStoredSubdir()`，issue #131）。
 *
 * 为什么缓存：每次操作都要校验布局，而读一次 git 本地配置就是一次 git 子进程启动
 * （Windows 真机约 80 ms，正是 L-04 在削的那笔开销）。布局身份是**工作副本的属性**，
 * 只有本类写入（clone / adopt）与重建（reclone）会改它 —— 那三处显式更新缓存。
 */
const storedSubdirCache = new Map<string, string | null>();

function inspectFactsCacheKey(workDir: string, repoUrl: string, subdir: string): string {
  // 子目录前缀必须进 key：同一工作副本路径在不同前缀下的「远端快照数」是不同的答案（issue #131）。
  return workDir + '\u0000' + repoUrl + '\u0000' + subdir;
}

/** 清空自检缓存（测试隔离用；生产路径由 `withWorkdir` 逐 key 失效）。 */
export function clearInspectFactsCache(): void {
  inspectFactsCache.clear();
  storedSubdirCache.clear();
}

/** 凭据提供者：token 只从这里读取，绝不在任何地方持久化 */
export interface GitCredentialProvider {
  getToken(): Promise<string>;
}

export interface GitAuthor { name: string; email: string; }

export interface GitTransportOptions {
  /** 远端私有仓库地址（https/ssh/本地路径）；token 绝不拼入此 URL */
  repoUrl: string;
  /**
   * 仓库内子目录前缀（issue #131，可缺省）：快照布局落在 `<subdir>/snapshots`、
   * `<subdir>/snapshots-encrypted`、`<subdir>/blobs`；空串/缺省 = 仓库根（历史行为）。
   * 多工具共用同一个私有备份仓库时，每个工具各占一个子目录。
   */
  subdir?: string;
  /** 本地 git 工作副本目录（不存在则创建；已 clone 则复用） */
  workDir: string;
  /** token 提供者（http(s) 远端必填；本地/ssh 远端不会被调用） */
  credentials: GitCredentialProvider;
  /** 单条 git 命令超时 ms；缺省 = 两条通道共用的 DEFAULT_SYNC_TIMEOUT_MS（120000，只放宽不收紧） */
  timeoutMs?: number;
  /** 幂等读操作（list/download 的 clone/pull）的网络重试参数；缺省 attempts=3、250ms 起指数退避 */
  retry?: SyncRetryOptions;
  /** 注入 exec（测试 mock 用）；缺省 = spawn 封装（超时杀进程树） */
  exec?: GitExecFn;
  /** 提交作者（写入远端历史），默认 DSH Config Sync <sync@dsh.local> */
  author?: GitAuthor;
  /** credential 用户名（GitHub PAT 用 oauth2），默认 'oauth2' */
  credentialUsername?: string;
  /** 消息翻译器（缺省 zh） */
  msg?: MsgFunc;
}

/**
 * git 通道错误：继承统一错误基类（kind / retryable / status 分类对上层可见）。
 * 分类口径见 transport.ts 的 classifyNetworkErrorText / classifyHttpStatus。
 */
export class GitTransportError extends SyncTransportError {
  constructor(message: string, opts: SyncTransportErrorOptions = {}) {
    super(message, opts);
    this.name = 'GitTransportError';
  }
}

const SNAPSHOTS_REL = 'snapshots';
/** 加密快照的「密文单文件」目录：整个快照 JSON（含密文载荷）以 <id>.json 提交。
 *  加密快照不写散文件目录（密文无法平铺为明文 JSON 分区；远端已存密文）。 */
const SNAPSHOTS_ENCRYPTED_REL = 'snapshots-encrypted';
/**
 * 明文最新快照的**只读派生视图**（issue #141）：与 `snapshots/<id>/` 逐文件同布局，供人和 CI 直接读，
 * 不必先知道快照 id。（契约：docs/contracts/sync-channel-v1.md）
 *
 * 四条硬约束，改这里之前先读：
 *  - **只写不读**：list()/download()/合并/保留策略/冲突判定一律不把它当快照目录，也不依赖它的存在；
 *  - **必须与快照进同一个 commit**：push 之后再单独提交一次就多出一次远端写（正是报告者担心的并发窗口）；
 *  - 加密快照不写（密文没有明文镜像）—— 由引擎显式告警，绝不静默；
 *  - 保留策略剪旧不动它：它永远指向最新那份明文快照。
 */
const LATEST_REL = 'latest';
/**
 * 内容寻址 blob 仓在仓库内的相对目录（P1-4）。
 *
 * 为什么即使是 git 通道也要显式共享目录：git 本身按 blob 去重**存储**，但每个快照 commit
 * 仍要重写工作树里的整份会话文件（数十 MB × N）。把字节放进跨快照共享的 blobs/ 后，
 * 内容没变 = 文件路径已存在 = 一个字都不写、也不进本次 diff。
 */
const BLOBS_REL = 'blobs';
/** v2 对象级同步根（与 v1 快照共生于同一工作副本；纳入 adopt 白名单与 sparse 面避免 v1/v2 互斥）。 */
const OBJECTS_REL = 'objects';
/**
 * 同步仓库（git 通道）顶层**只可能出现**这五个条目。issue #104 的 `adopt` 模式拿它当安全判据：
 * 远端分支的顶层出现别的名字 = 这不是本插件的同步仓库，合并它等于把别人的仓库内容搬进工作副本。
 * `latest/` 只是承认「这是本插件写的派生视图」（issue #141），读取路径一律不碰它。
 * `objects/` 是 Sync v2 的对象根（P1-05），纳入后 v1 adopt 与 sparse clone 不再与 v2 冲突。
 *
 * 老版本客户端不知道 `latest/` ⇒ 只有在换仓库/远端历史重写时的 adopt 会 fail-closed 拒收
 * （docs/known-issues/known-limits.md 有记录）。
 */
const ADOPT_ROOT_ALLOW = new Set<string>([SNAPSHOTS_REL, SNAPSHOTS_ENCRYPTED_REL, BLOBS_REL, LATEST_REL, OBJECTS_REL]);
/**
 * 同步仓库只在这四个顶层目录里写内容 ⇒ partial clone 的 sparse-checkout 面与它同源（issue #122）。
 * 远端仓库比同步内容大几个数量级时（报告者现场：1.8 GB 仓库 / 6 MB 内容），全量 clone 与全量 fetch
 * 都要拉完整对象图，而工作副本真正需要的只有这四个目录。
 * `latest/` 虽是派生物，但它是同一 commit 里的产物：落在 cone 之外 `git add` 会直接拒收入库
 * （"outside of your sparse-checkout definition"），所以必须进 sparse 面。
 */
/* 具体的 sparse 面在 `syncDirs()` 里按子目录前缀派生（issue #131），基名与 ADOPT_ROOT_ALLOW 同源。 */
/**
 * 工作副本的**布局身份**键（git 本地配置，issue #131）：记录这份工作副本是按哪个子目录前缀建的。
 *
 * 为什么必须落盘：sparse-checkout 只在首次 clone 时生效 —— 前缀从「仓库根」改成 `DSH备份` 后，
 * 旧工作副本里根本没有 `DSH备份/` 这棵树，pull 会成功、list 会读空，用户看到的是
 * 「远端没有快照」（issue #104 那类最难自查的假象）。存成 git 本地配置而不是工作树里的文件：
 * 工作树文件会让 `status --porcelain` 恒 dirty，adopt 直接拒绝。
 */
const SUBDIR_CONFIG_KEY = 'dsh.syncSubdir';
/**
 * 标记值的版本前缀（issue #131）。为什么带前缀：读侧必须能区分「本插件写的」与「任何别的值」——
 * 值不匹配前缀一律按「读不出」处理（回落历史布局 = 仓库根），这样伪造/污染的配置不会凭空
 * 造出一条假的「布局已变」错误。空子目录写作 `1:`，仍是可判读的有效标记。
 */
const SUBDIR_MARKER_PREFIX = '1:';
/**
 * 走网络的 git 子命令：一律附加低速上限（issue #122）。
 *
 * 为什么必须显式设：git 的默认 http 低速门限极宽松，链路被限速/黑洞时一条 fetch 能安静地耗到
 * timeoutMs（120 s），再乘上重试次数 = 用户看到的就是「永久停在正在检查远端变更」。
 * 30 s 内平均速率低于 1 KB/s 即明确失败，交给既有分类器判 timeout（瞬时、可重试）。
 */
const NETWORK_SUBCOMMANDS = new Set<string>(['clone', 'fetch', 'push', 'ls-remote', 'pull']);
const LOW_SPEED_ARGS: readonly string[] = ['-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=30'];
/**
 * 协议护栏（SEC-12）：**所有** git 子进程恒带，与「这条命令走不走网络」无关。
 *
 * 为什么恒带而不是只给网络命令：危险的不只是远端协议本身 —— `ext::sh -c ...` / `file://`
 * 这类地址在 clone/fetch 之外还能经 `remote set-url`、配置重载等路径被触发，而本插件的 repoUrl
 * 来自用户可编辑的 sync-config.json 与可导入的配置包。把 `ext` 与 `file` 传输整体关掉，
 * 就等于「repoUrl 无论被改成什么，都只能走 http/https/ssh 三种真协议」。
 */
const PROTOCOL_GUARD_ARGS: readonly string[] = ['-c', 'protocol.ext.allow=never'];
/** 网络仓库额外禁 file 传输（本地目录仓库是显式支持的用法，不能一刀切禁掉）。 */
const FILE_PROTOCOL_GUARD_ARGS: readonly string[] = ['-c', 'protocol.file.allow=never'];
/** 报错/日志里回显的地址占位符：不带真实 repoUrl（脱敏由上层的 mask() 负责）。 */
const REPO_URL_PLACEHOLDER = '[REPO_URL]';
const DEFAULT_AUTHOR: GitAuthor = { name: 'DSH Config Sync', email: 'sync@dsh.local' };
const DEFAULT_CREDENTIAL_USERNAME = 'oauth2';
/** 快照 id 安全字符集：字母数字开头，仅 . _ -；防路径穿越与 commit message 注入 */
const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** git 对象 id（sha1 40 位 / sha256 64 位）—— ls-remote 输出与 rev-parse 结果共用同一判定 */
const SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
/** 老 git 不认新选项（partial clone 需 ≥2.19、cone sparse-checkout 需 ≥2.25）：据此回落全量 clone */
const UNSUPPORTED_GIT_OPTION_RE = /unknown option|unrecognized argument|unknown switch|is not a git command|unsupported/i;

/**
 * SSH 主机密钥校验失败（issue #79）：git 只回一句 `Host key verification failed`，
 * 用户拿不到任何可操作信息（要不要信任？怎么写 known_hosts？）。识别后换成可操作文案。
 */
const SSH_HOST_KEY_RE = /host key verification failed|remote host identification has changed|no matching host key/i;
/**
 * 工作副本与远端不是同一条历史（issue #79）：改成一个「另一个仓库」的地址后，
 * `pull --ff-only` 会以 refusing to merge unrelated histories / Not possible to fast-forward 失败。
 * 这类失败与网络无关，必须给「改回地址或重建工作副本」的出口，而不是只丢一句原始 stderr。
 */
const DIVERGED_HISTORY_RE = /refusing to merge unrelated histories|unrelated histories|not possible to fast-forward/i;

/**
 * 超时/溢出杀树之后等 stdio 关闭的宽限上限：到点强制 settle（issue #122）。
 *
 * 从 5000ms 收到 2500ms：Windows 上 taskkill 曾出现无界挂起（实测 5.2s 才靠旧宽限收尾且子进程仍存活），
 * 有界收尾必须稳定落在测试/上层判据 4000ms 以内；杀树失败时仍由本定时器如实收尾。
 */
const EXEC_KILL_GRACE_MS = 2_500;
/** Windows：taskkill 尝试的等待上限（挂起/失败即由 PowerShell 兜底接管） */
const EXEC_TASKKILL_TIMEOUT_MS = 1_500;
/** Windows：PowerShell Toolhelp32 兜底杀树的等待上限 */
const EXEC_FALLBACK_KILL_TIMEOUT_MS = 1_800;
/** 单条命令累计输出上限（与旧 execFile maxBuffer 同口径，超限即 kill） */
const EXEC_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

export interface GitExecTimings {
  /** 超时/溢出杀树后等待 stdio 关闭的宽限上限（ms） */
  readonly killGraceMs: number;
  /** Windows：taskkill 有界尝试上限（ms） */
  readonly taskkillTimeoutMs: number;
  /** Windows：PowerShell Toolhelp32 兜底杀树上限（ms） */
  readonly fallbackTimeoutMs: number;
}

export const DEFAULT_GIT_EXEC_TIMINGS: GitExecTimings = Object.freeze({
  killGraceMs: EXEC_KILL_GRACE_MS,
  taskkillTimeoutMs: EXEC_TASKKILL_TIMEOUT_MS,
  fallbackTimeoutMs: EXEC_FALLBACK_KILL_TIMEOUT_MS,
});

/** `createDefaultGitExec` 的可注入依赖（测试用；生产缺省走本机 spawn / process.kill / 默认计时）。 */
export interface GitExecDeps {
  readonly platform?: NodeJS.Platform;
  readonly spawn?: typeof spawn;
  /** POSIX 进程组 kill（缺省 `process.kill(pid, signal)`；测试注入记录调用） */
  readonly killProcessGroup?: (pid: number, signal: NodeJS.Signals) => void;
  readonly timings?: Partial<GitExecTimings>;
}

/**
 * Windows 兜底杀树脚本（PowerShell + 内联 C# Toolhelp32）：
 * 只依赖 kernel32 的 CreateToolhelp32Snapshot / Process32FirstW / Process32NextW（本机实测
 * taskkill/tasklist/WMI 会挂起，不依赖它们），按 `th32ParentProcessID` 枚举整棵子孙树，
 * 按深度倒序（后代先、根最后）逐个 `Process.Kill()`，避免根先死时提前触发 close 竞态。
 * 脚本内只插入数字 pid，不接受任何外部/不可信文本。
 */
function windowsTreeKillScript(pid: number): string {
  const csharp = [
    'using System;',
    'using System.Collections.Generic;',
    'using System.Diagnostics;',
    'using System.Runtime.InteropServices;',
    '',
    'public static class DshTreeKill {',
    '  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]',
    '  public struct ProcessEntry {',
    '    public uint dwSize;',
    '    public uint cntUsage;',
    '    public uint th32ProcessID;',
    '    public IntPtr th32DefaultHeapID;',
    '    public uint th32ModuleID;',
    '    public uint cntThreads;',
    '    public uint th32ParentProcessID;',
    '    public int pcPriClassBase;',
    '    public uint dwFlags;',
    '    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]',
    '    public string szExeFile;',
    '  }',
    '  [DllImport("kernel32.dll", SetLastError = true)]',
    '  private static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);',
    '  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]',
    '  private static extern bool Process32FirstW(IntPtr hSnapshot, ref ProcessEntry lppe);',
    '  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]',
    '  private static extern bool Process32NextW(IntPtr hSnapshot, ref ProcessEntry lppe);',
    '  [DllImport("kernel32.dll", SetLastError = true)]',
    '  private static extern bool CloseHandle(IntPtr hObject);',
    '  public static int KillTree(uint rootPid) {',
    '    IntPtr snapshot = CreateToolhelp32Snapshot(0x00000002, 0);',
    '    if (snapshot == new IntPtr(-1)) throw new InvalidOperationException("CreateToolhelp32Snapshot failed");',
    '    try {',
    '      List<ProcessEntry> entries = new List<ProcessEntry>();',
    '      ProcessEntry entry = new ProcessEntry();',
    '      entry.dwSize = (uint)Marshal.SizeOf(typeof(ProcessEntry));',
    '      if (Process32FirstW(snapshot, ref entry)) {',
    '        do { entries.Add(entry); } while (Process32NextW(snapshot, ref entry));',
    '      }',
    '      Dictionary<uint, List<uint>> children = new Dictionary<uint, List<uint>>();',
    '      foreach (ProcessEntry item in entries) {',
    '        List<uint> list;',
    '        if (!children.TryGetValue(item.th32ParentProcessID, out list)) {',
    '          list = new List<uint>();',
    '          children[item.th32ParentProcessID] = list;',
    '        }',
    '        list.Add(item.th32ProcessID);',
    '      }',
    '      List<uint> order = new List<uint>();',
    '      Stack<uint> stack = new Stack<uint>();',
    '      HashSet<uint> seen = new HashSet<uint>();',
    '      stack.Push(rootPid);',
    '      while (stack.Count > 0) {',
    '        uint current = stack.Pop();',
    '        if (!seen.Add(current)) continue;',
    '        order.Add(current);',
    '        List<uint> kids;',
    '        if (children.TryGetValue(current, out kids)) {',
    '          foreach (uint kid in kids) {',
    '            if (!seen.Contains(kid)) stack.Push(kid);',
    '          }',
    '        }',
    '      }',
    '      order.Reverse();',
    '      int killed = 0;',
    '      foreach (uint targetPid in order) {',
    '        try {',
    '          Process.GetProcessById((int)targetPid).Kill();',
    '          killed += 1;',
    '        } catch {',
    '        }',
    '      }',
    '      return killed;',
    '    } finally {',
    '      CloseHandle(snapshot);',
    '    }',
    '  }',
    '}',
  ].join('\n');
  return [
    "$ErrorActionPreference = 'Stop'",
    '$source = @"',
    csharp,
    '"@',
    'Add-Type -TypeDefinition $source -Language CSharp',
    `[DshTreeKill]::KillTree([uint32]${String(pid)})`,
  ].join('\n');
}

/**
 * 默认 git 执行器工厂：spawn + **进程树** kill（issue #122）。
 *
 * 为什么不再用 execFile：它的 timeout 只对 git.exe 自己发 SIGTERM，而真正在下包的是 git.exe 的子进程
 * （git-remote-https / git index-pack）。父进程被杀、孙进程继续写 tmp_pack_*，管道不关闭 ⇒ execFile 的
 * promise 连超时错误都可能不返回 ⇒ 上层「正在检查远端变更...」永久挂起，下一轮重试再起一份，最终 N 份
 * 并发下载同一个 pack。
 *
 * 超时/溢出杀树策略：
 * - POSIX：detached 起独立进程组，对**整组**发 SIGKILL，失败回落直接 child.kill；
 * - Windows：并行启动两个**有界** helper —— 原生 `taskkill /pid <pid> /T /F`（上限 1500ms）与
 *   PowerShell Toolhelp32 兜底（上限 1800ms）。taskkill 在本机会挂起/高负载变慢，任一 helper exit 0
 *   即成功并终止另一个；两者都失败/超时/无法启动 ⇒ 直接 `child.kill('SIGKILL')` 兜底；
 * - 杀树序列期间的 child `close` 只记录退出码，等序列结束（或宽限到点）再 settle，避免提前取消仍在
 *   杀孙进程的 helper；
 * - `settle` 清理全部定时器/helper/子进程管道与句柄（`destroy()` + `unref()`），保证有界收尾且不把
 *   调用方 Node 进程挂住。
 *
 * `defaultGitExec` 保留原 `GitExecFn` 签名；`createDefaultGitExec` 仅供测试注入假过程与短计时。
 */
export function createDefaultGitExec(deps: GitExecDeps = {}): GitExecFn {
  const platform = deps.platform ?? process.platform;
  const isWin = platform === 'win32';
  const spawnFn = deps.spawn ?? spawn;
  const killProcessGroup = deps.killProcessGroup ?? ((pid: number, signal: NodeJS.Signals): void => {
    process.kill(pid, signal);
  });
  const timings: GitExecTimings = { ...DEFAULT_GIT_EXEC_TIMINGS, ...deps.timings };

  return async (cmd, args, opts) => await new Promise<GitExecResult>((resolve) => {
    // issue #120 / #261：所有 git 子进程默认禁交互与 GCM；credential helper 失败时再追加认证头 env 重试。
    const env = opts.env === undefined
      ? { ...process.env, ...NON_INTERACTIVE_GIT_ENV }
      : { ...process.env, ...NON_INTERACTIVE_GIT_ENV, ...opts.env };
    let stdout = '';
    let stderr = '';
    let bytes = 0;
    let settled = false;
    let timedOut = false;
    let overflow = false;
    let timer: NodeJS.Timeout | null = null;
    let graceTimer: NodeJS.Timeout | null = null;
    let child: ChildProcess | null = null;

    interface TreeHelperHandle { cancel(): void }
    const treeHelpers = new Set<TreeHelperHandle>();
    let killActive = false;
    let closeDuringKill: { code: number | null } | null = null;

    const cancelAllTreeHelpers = (): void => {
      for (const handle of [...treeHelpers]) handle.cancel();
      treeHelpers.clear();
    };

    const settle = (code: number): void => {
      if (settled) return;
      settled = true;
      killActive = false;
      if (timer !== null) { clearTimeout(timer); timer = null; }
      if (graceTimer !== null) { clearTimeout(graceTimer); graceTimer = null; }
      cancelAllTreeHelpers();
      if (child !== null) {
        // 广播管道关闭前先主动销毁并 unref：超时后若仍有逃逸子进程握着管道，调用方进程也能退出。
        try { child.stdout?.destroy(); } catch { /* 已关闭 */ }
        try { child.stderr?.destroy(); } catch { /* 已关闭 */ }
        try { child.unref(); } catch { /* 已退出 */ }
      }
      const exitCode = timedOut && code === 0 ? 1 : code;
      let text = stderr;
      if (exitCode !== 0) {
        if (overflow && !/exceed/i.test(text)) text = `${text}\noutput exceeded ${String(EXEC_MAX_OUTPUT_BYTES)} bytes`;
        if (text.trim() === '') text = `git ${args[0] ?? ''} exited with code ${String(exitCode)}`;
        // 超时在 git 的 stderr 里常常是空的：补一句可判定的文字，让 transport.ts 的统一分类器
        // 把它识别成 timeout（瞬时、可重试），而不是 unknown。
        if (timedOut && !/timed out|timeout/i.test(text)) {
          text = `git command timed out after ${String(opts.timeoutMs ?? 0)}ms: ${text}`;
        }
      }
      resolve({ stdout, stderr: text, code: exitCode });
    };

    const finalizeKillIfClosed = (): void => {
      if (settled || killActive || closeDuringKill === null) return;
      const code = closeDuringKill.code;
      settle(typeof code === 'number' ? code : 1);
    };

    const runTreeHelper = (
      command: string,
      helperArgs: readonly string[],
      timeoutMs: number,
      onDone: (ok: boolean) => void,
    ): void => {
      let proc: ChildProcess;
      try {
        proc = spawnFn(command, helperArgs, { windowsHide: true, stdio: 'ignore' });
      } catch {
        if (!settled) onDone(false);
        return;
      }
      let finished = false;
      let helperTimer: NodeJS.Timeout | null = null;
      const handle: TreeHelperHandle = {
        cancel: (): void => {
          if (finished) return;
          finished = true;
          if (helperTimer !== null) { clearTimeout(helperTimer); helperTimer = null; }
          treeHelpers.delete(handle);
          try { proc.kill('SIGKILL'); } catch { /* 已退出 */ }
          try { proc.unref(); } catch { /* ignore */ }
        },
      };
      treeHelpers.add(handle);
      const finish = (ok: boolean): void => {
        if (finished) return;
        finished = true;
        if (helperTimer !== null) { clearTimeout(helperTimer); helperTimer = null; }
        treeHelpers.delete(handle);
        if (!settled) onDone(ok);
      };
      try { proc.unref(); } catch { /* ignore */ }
      proc.on('error', () => finish(false));
      proc.on('exit', (code) => finish(code === 0));
      helperTimer = setTimeout(() => {
        helperTimer = null;
        // helper 自身挂起：先终止它（不让 taskkill/PowerShell 残余进程拖住收尾），再判失败
        try { proc.kill('SIGKILL'); } catch { /* 已退出 */ }
        finish(false);
      }, Math.max(1, timeoutMs));
    };

    const beginTreeKill = (): void => {
      if (settled || killActive) return;
      const pid = child?.pid;
      if (pid === undefined) return;
      if (graceTimer === null) {
        graceTimer = setTimeout(() => { graceTimer = null; settle(1); }, timings.killGraceMs);
      }
      if (!isWin) {
        try {
          killProcessGroup(-pid, 'SIGKILL'); // 负 pid = 整个进程组（detached 起的子进程是组长）
        } catch {
          try { child?.kill('SIGKILL'); } catch { /* 已退出 */ }
        }
        return;
      }
      killActive = true;
      closeDuringKill = null;
      let pendingBranches = 2;
      let sequenceDone = false;
      const finishSequence = (ok: boolean): void => {
        if (sequenceDone || settled) return;
        if (ok) {
          sequenceDone = true;
          killActive = false;
          cancelAllTreeHelpers();
          finalizeKillIfClosed();
          return;
        }
        pendingBranches -= 1;
        if (pendingBranches > 0) return;
        sequenceDone = true;
        killActive = false;
        cancelAllTreeHelpers();
        // 两个 helper 都失败/超时/无法启动：至少把直接子进程强杀（孙进程由宽限定时器有界收尾）
        try { child?.kill('SIGKILL'); } catch { /* 已退出 */ }
        finalizeKillIfClosed();
      };
      runTreeHelper('taskkill', ['/pid', String(pid), '/T', '/F'], timings.taskkillTimeoutMs, (ok) => finishSequence(ok));
      runTreeHelper(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', windowsTreeKillScript(pid)],
        timings.fallbackTimeoutMs,
        (ok) => finishSequence(ok),
      );
    };

    try {
      child = spawnFn(cmd, args, {
        ...(opts.cwd === undefined ? {} : { cwd: opts.cwd }),
        ...(env === undefined ? {} : { env }),
        windowsHide: true,
        // POSIX：独立进程组，超时才可能连孙进程一起杀；Windows 用 taskkill /T + Toolhelp32 兜底
        detached: !isWin,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ stdout: '', stderr: err instanceof Error ? err.message : String(err), code: 1 });
      return;
    }

    const collect = (sink: 'out' | 'err') => (chunk: Buffer): void => {
      bytes += chunk.length;
      if (bytes > EXEC_MAX_OUTPUT_BYTES) {
        if (!overflow) {
          overflow = true;
          beginTreeKill();
        }
        return;
      }
      if (sink === 'out') stdout += chunk.toString('utf8');
      else stderr += chunk.toString('utf8');
    };
    child.stdout?.on('data', collect('out'));
    child.stderr?.on('data', collect('err'));
    child.on('error', (err) => {
      stderr = stderr === '' ? err.message : stderr;
      settle(1);
    });
    child.on('close', (code) => {
      if (settled) return;
      if (killActive) {
        // 杀树序列进行中：先记录退出码，等 helper 完整杀完子孙树或宽限到点再 settle。
        closeDuringKill = { code };
        return;
      }
      settle(typeof code === 'number' ? code : 1);
    });

    if (opts.timeoutMs !== undefined) {
      timer = setTimeout(() => {
        timer = null;
        timedOut = true;
        beginTreeKill();
        // 宽限定时器已在 beginTreeKill 内启动（含溢出路径）；到点强制 settle。
      }, Math.max(1, opts.timeoutMs));
    }
  });
}

/** 默认 git 执行器（`createDefaultGitExec()` 的生产实例；签名/行为兼容旧调用方）。 */
export const defaultGitExec: GitExecFn = createDefaultGitExec();

/** 实现 SyncTransport 的 git 通道。所有操作前 ensureRepo() 保证工作副本就绪，网络命令带凭据。 */
export class GitTransport implements SyncTransport {
  readonly type = 'git';

  private readonly o: GitTransportOptions & {
    gitBin: string;
    timeoutMs: number;
    retry: SyncRetryOptions;
    author: GitAuthor;
    credentialUsername: string;
    exec: GitExecFn;
  };
  private repoReady = false;
  /** 该工作副本是否 partial clone（remote.origin.promisor）；null = 尚未判定（issue #122） */
  private partialClone: boolean | null = null;
  /**
   * 工作副本锁的可重入深度：list/upload/download/delete 都会经 ensureRepo → reconcileOrigin，
   * rebuildWorkDir → adoptRemoteHistory 也各自嵌套；外层入口持锁，内层直接跑。
   */
  private workdirLockDepth = 0;
  private privateHint: boolean | null = null;
  /**
   * 最近一次 list() 里**读不出/解析失败**的密文快照文件与原因（issue #59）。
   *
   * 为什么不能只 console 或只吞掉：这份「跳过」正是用户看到的「推送成功但远端列表为空」
   * 的唯一线索。列表接口把它如实回传，让状态自洽（绝不静默失败）。
   */
  private readErrors: { file: string; reason: string }[] = [];
  /** 存量工作副本的 sparse cone 是否已确认包含 latest/（issue #141；只补一次，不每次同步都重设） */
  private sparseConeCoversLatest = false;
  private readonly msg: MsgFunc;
  /** repoUrl 是否为网络地址（本地目录仓库 == false）：决定要不要额外禁 file 传输（SEC-12）。 */
  private readonly networkRepo: boolean;
  /** 仓库内子目录前缀（'' = 仓库根）：快照布局、sparse 面与 adopt 判据都从它派生（issue #131）。 */
  private readonly subdir: string;

  constructor(options: GitTransportOptions) {
    if (typeof options.repoUrl !== 'string' || options.repoUrl.length === 0) {
      throw new GitTransportError(zhMsg('sync.git.repoUrlRequired'));
    }
    if (typeof options.workDir !== 'string' || options.workDir.length === 0) {
      throw new GitTransportError(zhMsg('sync.git.workDirRequired'));
    }
    if (options.credentials === null || typeof options.credentials !== 'object'
      || typeof options.credentials.getToken !== 'function') {
      throw new GitTransportError(zhMsg('sync.git.credentialsRequired'));
    }
    this.msg = options.msg ?? zhMsg;
    // SEC-12：repoUrl 来自用户可编辑配置与可导入配置包 —— 构造期就收成「只能是真网络地址或本地目录」，
    // 环回/私网/链路本地一律拒（把家目录配置推到 localhost 上的抓取器是最省事的外泄方式）。
    // **已知行为变更**：局域网 NAS / 内网 git 服务器作为同步目标此后会被拒绝（见 sync-config.ts
    // 的 isPrivateRepoHost 注释里的取舍说明），这是有意的安全收紧，不是回归。
    // 地址本体不回显进错误（占位符代替），脱敏仍由 mask() 兜底。
    const repoShape = classifyRepoUrl(options.repoUrl);
    if (repoShape === null || (repoShape.kind !== 'local' && isPrivateRepoHost(repoShape.host))) {
      throw new GitTransportError(this.msg('sync.git.repoUrlInvalid', { url: REPO_URL_PLACEHOLDER }));
    }
    this.networkRepo = repoShape.kind !== 'local';
    // issue #131：子目录前缀在构造期就收窄（与 repoUrl 同一条纪律：非法值绝不进 git 子进程）。
    const subdirCheck = normalizeGitSubdir(options.subdir ?? '');
    if (!subdirCheck.ok) {
      throw new GitTransportError(this.msg('sync.git.subdirInvalid', { subdir: String(options.subdir ?? '') }));
    }
    this.subdir = subdirCheck.value;
    this.o = {
      repoUrl: options.repoUrl,
      workDir: options.workDir,
      credentials: options.credentials,
      gitBin: 'git',
      timeoutMs: options.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS,
      retry: options.retry ?? {},
      exec: options.exec ?? defaultGitExec,
      author: options.author ?? DEFAULT_AUTHOR,
      credentialUsername: options.credentialUsername ?? credentialUsernameForRepoUrl(options.repoUrl, DEFAULT_CREDENTIAL_USERNAME),
    };
  }

  /** 最近一次 checkIsPrivate() 的结果；null = 尚未检查 */
  get isPrivateHint(): boolean | null {
    return this.privateHint;
  }

  /** 最近一次列表里读不出来的远端快照（含原因）；供上层如实呈现，绝不静默 */
  get unreadableSnapshots(): readonly { file: string; reason: string }[] {
    return this.readErrors;
  }

  /** 列出远端已有快照（按 createdAt 升序）。读取工作副本 snapshots/（明文散文件）
   *  与 snapshots-encrypted/（密文单文件）两个目录（先 pull 同步远端）。 */
  async list(): Promise<SyncSnapshotMeta[]> {
    // 工作副本锁：与自动同步的 push / 另一个 DSH 实例的 list 串行（并发 pull 会撞坏 FETCH_HEAD）
    return this.withWorkdir(() => this.listLocked());
  }

  /** list 的实体；**调用方必须已持有工作副本锁** */
  private async listLocked(): Promise<SyncSnapshotMeta[]> {
    await this.ensureRepo();
    // 幂等读：网络故障（连接重置/超时/DNS）允许一次有限重试；工作副本无写副作用
    await this.pullFromRemote({ retryable: true });
    const fsx = createSnapshotFs();
    this.readErrors = [];
    const metas: SyncSnapshotMeta[] = [];
    // 明文散文件目录
    const snapsAbs = this.snapshotsDir();
    const names = await fsx.readdir(snapsAbs);
    for (const name of names) {
      if (name === '' || name === '.' || name === '..') continue;
      const dirAbs = joinFs(snapsAbs, name);
      if (!(await fsx.isDir(dirAbs))) continue;
      const m = await this.readDirManifest(dirAbs);
      if (m === null) continue; // 损坏/不完整 → 跳过（防御工作副本污染，不静默失败整体 list）
      metas.push({
        id: m.id,
        createdAt: m.createdAt,
        sections: m.sectionHashes,
        manifest: m.manifest,
      });
    }
    // 密文单文件目录（snapshots-encrypted/<id>.json）：整体 JSON 快照
    const encAbs = this.encryptedSnapshotsDir();
    const encNames = await fsx.readdir(encAbs);
    for (const name of encNames) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -'.json'.length);
      if (id === '' || id === '.' || id === '..' || id.includes('/') || id.includes('\\')) continue;
      const snap = await this.readEncryptedSnapshotFile(joinFs(encAbs, name));
      if (snap === null) continue; // 损坏/解析失败 → 跳过
      metas.push({ id: snap.id, createdAt: snap.createdAt, sections: {}, manifest: snap.manifest });
    }
    metas.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
    return metas;
  }

  /**
   * 上传快照：写散文件目录（明文）或密文单文件（加密）→ add → commit → push；
   * 同 id 覆盖；内容无变化时幂等（不产生 commit）。
   * 双形态互斥：同 id 从一种形态切到另一种时先清掉旧形态残留，保证工作副本/远端布局自洽。
   */
  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    return this.withWorkdir(() => this.uploadLocked(snapshot));
  }

  /** upload 的实体；**调用方必须已持有工作副本锁** */
  private async uploadLocked(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    this.assertSafeId(snapshot.id);
    await this.ensureRepo();
    await this.pullFromRemote();
    const fsx = createSnapshotFs();
    const encrypted = isEncryptedSections(snapshot.sections);
    // 覆盖判定：任一种旧形态（散文件目录 / 密文单文件）已存在 → update
    const existed = await fsx.exists(this.snapshotDir(snapshot.id))
      || await fsx.exists(this.encryptedSnapshotFile(snapshot.id));
    let rel: string;
    if (encrypted) {
      // 密文单文件：整个快照 JSON（sections 为 EncryptedSections，纯字符串 JSON 安全）
      const file = this.encryptedSnapshotFile(snapshot.id);
      await fsx.remove(file); // 覆盖语义：先删旧文件
      await fsx.mkdir(this.encryptedSnapshotsDir());
      await fsx.writeFile(file, new TextEncoder().encode(serializeSnapshot(snapshot)));
      // 同 id 旧散文件目录残留 → 一并清理（形态切换不残留）
      await fsx.remove(this.snapshotDir(snapshot.id));
      rel = `${this.relDir(SNAPSHOTS_ENCRYPTED_REL)}/${snapshot.id}.json`;
    } else {
      const dir = this.snapshotDir(snapshot.id);
      if (await fsx.exists(dir)) await fsx.remove(dir); // 覆盖语义：先清旧目录，避免残留旧文件
      // P1-4：会话等大分区改为内容寻址外置（写进共享 blobs/，快照只留引用）
      await writeSnapshotToDir(snapshot, dir, fsx, { blobs: this.blobSink(fsx), sections: BLOB_SECTIONS });
      // git 不跟踪空目录：为空文件类分区目录写占位文件，保证远端保留目录
      // （否则空分区（如未安装 skills）上传后目录在远端丢失，B 机全新 clone 下载即失败）。
      await this.writeEmptyFileSectionPlaceholders(dir, snapshot, fsx);
      // 同 id 旧密文单文件残留 → 一并清理（形态切换不残留）
      await fsx.remove(this.encryptedSnapshotFile(snapshot.id));
      rel = `${this.relDir(SNAPSHOTS_REL)}/${snapshot.id}`;
    }
    // issue #141：`latest/` 派生视图与快照**进同一个 commit**（绝不在 push 之后补交一次）。
    // 加密快照不写（没有明文镜像，引擎侧显式告警）；远端已有更新视图时保持不动（不变量：永远指最新）。
    const latestRel = !encrypted && await this.writeLatestMirror(snapshot, fsx) ? this.relDir(LATEST_REL) : null;
    // blob 仓与快照同一次提交：引用文件与它引用的字节绝不跨 commit 分离
    const hasBlobs = await fsx.exists(this.blobsDir());
    const addPaths = [rel];
    if (hasBlobs) addPaths.push(this.relDir(BLOBS_REL));
    if (latestRel !== null) addPaths.push(latestRel);
    await this.runGit(['add', '--', ...addPaths]);
    const diff = await this.runGit(['diff', '--cached', '--quiet'], { allowNonZero: true });
    if (diff.code !== 0) {
      const verb = existed ? 'update' : 'add';
      await this.runGit(['commit', '-m', `sync: ${verb} snapshot ${snapshot.id}`]);
      await this.runGit(['push', '-u', 'origin', 'HEAD'], { withCredential: true, requirePushToken: true });
    }
    return computeSnapshotMeta(snapshot);
  }

  /**
   * 空文件类分区的 git 占位文件（git 不跟踪空目录）：
   * 占位文件不参与 manifest.sectionHashes（基于传入数据计算）；读回时按名+内容过滤。
   */
  private async writeEmptyFileSectionPlaceholders(dir: string, snapshot: SyncSnapshot, fsx: SnapshotFs): Promise<void> {
    const plain = snapshot.sections as Partial<Record<SectionId, SectionData>>;
    const blobSections = new Set<string>(BLOB_SECTIONS);
    for (const [sid, prefix] of Object.entries(SECTION_FILE_PREFIXES)) {
      // 外置分区不写 <prefix>/ 目录（引用文件已在 writeSnapshotToDir 里写好），无需占位文件
      if (blobSections.has(sid)) continue;
      const data = plain[sid as SectionId] as FilesSection | undefined;
      if (data === undefined || data.files.length > 0) continue;
      // joinFs 只接受两个参数，占位路径拼进 prefix 一起传
      await fsx.writeFile(joinFs(dir, `${prefix}${SNAPSHOT_KEEP_FILE}`), new TextEncoder().encode(SNAPSHOT_KEEP_CONTENT));
    }
  }

  /**
   * 写 `latest/` 派生视图（issue #141）：与 `snapshots/<id>/` 逐文件同布局，manifest 里保留**真实快照 id**
   * （反向识别用）。返回本轮是否真的重建 —— false = 远端已有更新的视图，保持不动。
   *
   * 为什么按整份快照重写而不是拷目录：布局只有 layout.ts 一处权威，重写不会漏掉新增/删除的分区与占位文件；
   * 外置分区只写引用文件（字节在共享 blobs/ 里按内容寻址，不重复落盘、不重复上传）。
   */
  private async writeLatestMirror(snapshot: SyncSnapshot, fsx: SnapshotFs): Promise<boolean> {
    const dir = this.latestDir();
    const existing = await this.readDirManifest(dir);
    // 不变量：latest/ 永远指向最新那份 —— out-of-order 上传（例如补齐更旧的快照）绝不把它回退成旧的
    if (existing !== null && existing.createdAt > snapshot.createdAt) return false;
    // 存量工作副本的 sparse 面是旧版本建的（不含 latest/）⇒ 必须在写文件**之前**补齐 cone，否则 add 拒收
    await this.ensureSparseConeCoversLatest();
    await fsx.remove(dir); // 覆盖语义：先清旧视图，避免残留已下线的分区文件
    await writeSnapshotToDir(snapshot, dir, fsx, { blobs: this.blobSink(fsx), sections: BLOB_SECTIONS });
    await this.writeEmptyFileSectionPlaceholders(dir, snapshot, fsx);
    return true;
  }

  /**
   * 存量工作副本的 sparse-checkout 面是**旧版本**建的（不含 `latest/`）：cone 之外的路径 `git add` 会
   * 拒绝入索引（"outside of your sparse-checkout definition"）⇒ 派生视图永远推不上去。
   * 首次写 latest/ 前把 cone 补齐一次（克隆时 syncDirs() 已含它，新副本不会走到这里）。
   *
   * 非 sparse 副本（老 git 回落全量 clone）无需处理；读不出配置一律按「无需处理」走，绝不因优化失败。
   */
  private async ensureSparseConeCoversLatest(): Promise<void> {
    if (this.sparseConeCoversLatest) return;
    const flag = await this.runGit(['config', '--get', 'core.sparseCheckout'], { allowNonZero: true });
    if (flag.code !== 0 || flag.stdout.trim() !== 'true') {
      this.sparseConeCoversLatest = true;
      return;
    }
    const latestLine = `/${this.relDir(LATEST_REL)}/`;
    const gitPath = await this.runGit(['rev-parse', '--git-path', 'info/sparse-checkout'], { allowNonZero: true });
    const relPath = gitPath.code === 0 ? gitPath.stdout.trim() : '';
    const abs = relPath === '' ? '' : path.isAbsolute(relPath) ? relPath : path.join(this.o.workDir, relPath);
    const content = abs === '' ? '' : await fs.readFile(abs, 'utf8').catch(() => '');
    if (content.split(/\r?\n/).some((line) => line.trim() === latestLine)) {
      this.sparseConeCoversLatest = true;
      return;
    }
    const res = await this.runGit(['sparse-checkout', 'set', '--cone', ...this.syncDirs()], { allowNonZero: true });
    this.sparseConeCoversLatest = res.code === 0;
  }

  /** 下载快照完整载荷。明文 → 读回散文件目录；加密 → 读回密文单文件。不存在的 id 必须抛错（契约）。 */
  async download(id: string): Promise<SyncSnapshot> {
    return this.withWorkdir(() => this.downloadLocked(id));
  }

  /** download 的实体；**调用方必须已持有工作副本锁** */
  private async downloadLocked(id: string): Promise<SyncSnapshot> {
    this.assertSafeId(id);
    await this.ensureRepo();
    // 幂等读：网络故障允许一次有限重试（只读远端/工作副本，无写副作用）
    await this.pullFromRemote({ retryable: true });
    const fsx = createSnapshotFs();
    // 优先散文件目录（明文布局）；其次密文单文件（加密布局）
    // missingFileDir='empty'：git 不跟踪空目录 → 目录缺失 = 空文件分区（非损坏；
    // 提交原子性保证非空目录不会缺失），兼容旧版插件上传的无占位快照
    if (await fsx.isDir(this.snapshotDir(id))) {
      return readSnapshotFromDir(this.snapshotDir(id), fsx, {
        missingFileDir: 'empty',
        // P1-4：外置分区从 blobs/ 取回字节（缺 blob → 硬失败，绝不降级成空分区）
        blobs: this.blobSink(fsx),
      });
    }
    const encFile = this.encryptedSnapshotFile(id);
    if (await fsx.exists(encFile)) {
      const raw = Buffer.from(await fsx.readFile(encFile)).toString('utf8');
      try {
        return deserializeSnapshot(raw);
      } catch (err) {
        throw new GitTransportError(this.msg('sync.git.snapshotCorrupt', {
          id, dir: encFile, err: this.mask(String((err as Error)?.message ?? ''), null),
        }));
      }
    }
    throw new GitTransportError(this.msg('sync.git.snapshotMissing', { id, dir: this.snapshotDir(id) }));
  }

  /** 删除远端快照（明文散文件目录或密文单文件；不存在视为成功，契约）。 */
  async delete(id: string): Promise<void> {
    return this.withWorkdir(() => this.deleteLocked(id));
  }

  /** delete 的实体；**调用方必须已持有工作副本锁** */
  private async deleteLocked(id: string): Promise<void> {
    this.assertSafeId(id);
    await this.ensureRepo();
    await this.pullFromRemote();
    const fsx = createSnapshotFs();
    const plainDir = this.snapshotDir(id);
    const encFile = this.encryptedSnapshotFile(id);
    const plainExists = await fsx.exists(plainDir);
    const encExists = await fsx.exists(encFile);
    if (!plainExists && !encExists) return; // 不存在视为成功
    let rel: string;
    if (plainExists) {
      await fsx.remove(plainDir);
      rel = `${this.relDir(SNAPSHOTS_REL)}/${id}`;
    } else {
      await fsx.remove(encFile);
      rel = `${this.relDir(SNAPSHOTS_ENCRYPTED_REL)}/${id}.json`;
    }
    // 不变量：latest/ 绝不指向不存在的快照 —— 删掉的正是它镜像的那份时，同一 commit 里一并移除视图
    // （保留策略永远保住刚 push 的那份，正常裁剪走不到这里；这是用户显式删最新快照的兜底）。
    const mirror = await this.readDirManifest(this.latestDir());
    const dropLatest = mirror !== null && mirror.id === id;
    if (dropLatest) await fsx.remove(this.latestDir());
    await this.runGit(dropLatest ? ['add', '-A', '--', rel, this.relDir(LATEST_REL)] : ['add', '-A', '--', rel]);
    const diff = await this.runGit(['diff', '--cached', '--quiet'], { allowNonZero: true });
    if (diff.code !== 0) {
      await this.runGit(['commit', '-m', `sync: delete snapshot ${id}`]);
      await this.runGit(['push', '-u', 'origin', 'HEAD'], { withCredential: true, requirePushToken: true });
    }
    // P1-4：快照被裁掉后回收无人引用的 blob（best-effort，失败不影响删除结果）
    await this.gcBlobStore(fsx).catch(() => undefined);
  }

  /**
   * 私有仓库可见性探测（结果缓存于 isPrivateHint）：
   * 匿名 ls-remote 成功 → 公开；匿名失败 + 凭据探测成功 → 私有；两者都失败 → 抛错。
   * UI 层可用 isPrivateHint 提示「私有仓库推荐」；公开仓库也可用（内容需自行评估）。
   */
  async checkIsPrivate(): Promise<boolean> {
    if (this.privateHint !== null) return this.privateHint;
    const anon = await this.runGit(['ls-remote', '--', this.o.repoUrl], { allowNonZero: true, cwd: undefined });
    if (anon.code === 0) {
      this.privateHint = false;
      return false;
    }
    const authed = await this.runGit(['ls-remote', '--', this.o.repoUrl], { allowNonZero: true, cwd: undefined, withCredential: true });
    if (authed.code === 0) {
      this.privateHint = true;
      return true;
    }
    throw new GitTransportError(this.msg('sync.git.repoUnreachable', { url: this.mask(this.o.repoUrl, null) }));
  }

  /**
   * 连通性探针（cloud-sync 借鉴项 ②）：只读自检「远端可达 + 凭据可用」。
   *
   * 为什么复用 ls-remote：它不需要工作副本、不写任何本地状态，而且正是 clone/fetch 之前的那一步 ——
   * 远端不可达 / 令牌失效 / SSH 主机密钥不信任都会在这里显式失败（checkIsPrivate 抛可操作文案），
   * 因此结论与随后真正同步时的成败**同源**。
   * 刻意**不**统计远端快照数：那要先 fetch 工作副本（对本地有写入），超出「只读自检」的范围 ——
   * 宁可不报，也不报一个会误导的 0。
   */
  async probe(): Promise<SyncProbeResult> {
    await this.checkIsPrivate();
    // issue #115：ls-remote 只证明「能读」。写权限是**另一项**授权（细粒度 PAT 的 Contents: Read and write、
    // SSH 部署密钥的 Allow write access），而传输层没有 REST 通道去查它 —— 宁可明说「写权限未验证」，
    // 也不给一句「连接正常」让用户以为推送必然成功（真正暴露问题的地方是他的第一次推送）。
    return { message: this.msg('sync.git.probeOk'), hint: this.msg('sync.git.probeReadOnlyHint') };
  }

  /* ---------------- 内部实现 ---------------- */

  /**
   * 在「工作副本锁」下执行 fn（同一 sync/work 的 git 操作串行化；跨进程同理）。
   *
   * 为什么：并发驱动同一个工作副本会让 `git pull --ff-only` 在 FETCH_HEAD 里留下多行 for-merge
   * 记录，随后每个 pull 都以 `fatal: Cannot fast-forward to multiple branches.` 失败 ——
   * 该失败在自动同步里落在 intent journal 内 ⇒ durable SAFE MODE（真机 incident，2026-10-23）。
   * 并发 add/commit 还会撞 index.lock。锁的实现与理由见 ../../utils/workdir-lock.ts。
   *
   * 可重入：内层（ensureRepo/pullFromRemote/adoptRemoteHistory 等）不重复取锁。
   */
  private async withWorkdir<T>(fn: () => Promise<T>, opts: { readonly?: boolean; lockTimeoutMs?: number; propagateBusy?: boolean } = {}): Promise<T> {
    try {
      if (this.workdirLockDepth > 0) {
        this.workdirLockDepth += 1;
        try {
          return await fn();
        } finally {
          this.workdirLockDepth -= 1;
        }
      }
      try {
        // 只读自检传短上限：它挂在状态接口上，等不起一次同步（见 INSPECT_WORKDIR_LOCK_TIMEOUT_MS）；
        // 写路径不传，沿用缺省的 300 s。
        return await withWorkdirLock(this.o.workDir, async () => {
          this.workdirLockDepth += 1;
          try {
            return await fn();
          } finally {
            this.workdirLockDepth -= 1;
          }
        }, {
          ...(opts.lockTimeoutMs === undefined ? {} : { timeoutMs: opts.lockTimeoutMs }),
          owner: opts.readonly === true
            ? { op: 'inspect', readOnly: true }
            : { op: 'v1-sync' },
        });
      } catch (err) {
        // 等锁超时 = 别人正在同步（另一个 DSH 实例 / 另一个同步任务），不是通道故障：
        // 给可操作文案并标记 retryable，别让它伪装成「git 命令失败」。
        if (err instanceof WorkdirLockError) {
          // 只读自检要的是「状态」不是「错误」：原样交回去，由调用方转成 busy 结果（SYNC-LOCK-08 B）。
          if (opts.propagateBusy === true) throw err;
          throw new GitTransportError(
            this.msg('sync.git.workdirBusy', busyMessageParams(this.o.workDir, err)),
            { kind: 'conflict', retryable: true },
          );
        }
        throw err;
      }
    } finally {
      // 除纯只读自检外，任何操作都可能改变工作副本状态（push 改 ahead、fetch 改远端引用、
      // 重建删目录、失败也可能已留下 commit）→ 收尾即丢弃自检缓存，绝不让「写后读」看到旧事实。
      if (opts.readonly !== true) inspectFactsCache.delete(inspectFactsCacheKey(this.o.workDir, this.o.repoUrl, this.subdir));
    }
  }

  private async ensureRepo(): Promise<void> {
    if (this.repoReady) return;
    const fsx = createSnapshotFs();
    await fsx.mkdir(this.o.workDir); // 不存在则创建
    if (await fsx.exists(path.join(this.o.workDir, '.git'))) {
      // issue #79：已有工作副本时**也必须**让 origin 跟随 repoUrl。
      // 此前这里直接 `repoReady = true; return`，repoUrl 只在首次 clone 时被使用 ——
      // 于是「改仓库地址」对已存在的工作副本完全无效：pull/push 全走旧 origin，
      // 而失败面表现为旧地址的网络超时（真机：局域网地址 → Tailscale 地址后同步长期失败），
      // 用户会误判成网络/凭据问题。
      await this.reconcileOrigin();
      // issue #131：布局身份（子目录前缀）与当前配置不一致 ⇒ 明确报「需重建」，绝不照常同步
      await this.assertLayoutMatches();
      // 真机 issue：仓库级提交身份此前**只在首次 clone 时**写过（见本方法末尾），已有 .git 的分支
      // 直接 return —— 换机器/换工作副本/用户清过本地配置之后，每次 commit 都以 exit 128 失败
      // （"unable to auto-detect email address"），交易停在 NEEDS_ATTENTION，用户只看到
      // 「备份已跳过：环境锁被占用」。这里在每次进入工作副本时 best-effort 补齐身份。
      await this.ensureCommitIdentity();
      this.repoReady = true;
      return;
    }
    const gitDir = path.join(this.o.workDir, '.git');
    const entries = await fsx.readdir(this.o.workDir);
    if (entries.length > 0) {
      throw new GitTransportError(
        this.msg('sync.git.workDirNotRepo', { dir: this.o.workDir }),
        { kind: 'protocol', retryable: false },
      );
    }
    // 首次 clone 也是网络操作，且失败时工作副本仍为空（幂等）→ 允许有限指数退避重试；
    // 每次尝试前重查 .git：上一次尝试其实建出了仓库就视为成功，避免「目录非空」误判。
    await withSyncRetry(async () => {
      if (await fsx.exists(gitDir)) return;
      await this.cloneIntoWorkDir();
    }, this.o.retry);
    // 仓库级提交身份（写入远端历史，可经 author 选项覆盖；不改全局配置）
    await this.runGit(['config', 'user.name', this.o.author.name]);
    await this.runGit(['config', 'user.email', this.o.author.email]);
    // 记录布局身份（issue #131）：此后前缀再变，assertLayoutMatches 能把它判出来
    await this.writeLayoutMarker();
    this.repoReady = true;
  }

  /**
   * 补写工作副本的提交身份（best-effort；只补**缺失**的键，绝不覆盖用户自己配的值）。
   *
   * 为什么需要：git 的提交身份是「仓库级 or 全局」二选一，本插件只写仓库级（不改用户全局配置）。
   * 一旦这个工作副本被别人重建、被 relink、或在没配全局身份的机器上首次同步，仓库级键就没了 ——
   * 之后每次 commit 都 exit 128，而错误面在用户那里只剩一句「备份已跳过」。
   *
   * 纪律：探测（git config --get）失败 → 当作「不知道」而不写（不拿猜测覆盖用户配置）；
   * 写入失败 → 静默放过（不是同步失败）。真缺身份时下一条 commit 仍会以 kind='config'
   * 的可操作文案失败，并且**不再升级 SAFE MODE**（见 raiseGitFailure 的 localOnly 标记）。
   */
  private async ensureCommitIdentity(): Promise<void> {
    const isMissing = async (key: string): Promise<boolean> => {
      try {
        const r = await this.runGit(['config', '--get', key], { allowNonZero: true });
        return r.code !== 0 || r.stdout.trim() === '';
      } catch {
        return false;
      }
    };
    try {
      if (await isMissing('user.name')) await this.runGit(['config', 'user.name', this.o.author.name]);
      if (await isMissing('user.email')) await this.runGit(['config', 'user.email', this.o.author.email]);
    } catch {
      /* best-effort：写入失败留给后续 commit 以 config 分类暴露，不在这里阻断同步 */
    }
  }

  /**
   * 工作副本是按哪个子目录前缀建的（issue #131）：读 git 本地配置 `dsh.syncSubdir`。
   * null = 键不存在 ⇒ 本功能上线前建的工作副本，布局 = 仓库根（历史行为）。
   */
  private async readStoredSubdir(): Promise<string | null> {
    const cached = storedSubdirCache.get(this.o.workDir);
    if (cached !== undefined) return cached;
    try {
      const r = await this.runGit(['config', '--get', SUBDIR_CONFIG_KEY], { allowNonZero: true });
      const raw = r.code === 0 ? r.stdout.trim() : '';
      // 键不存在 / 前缀不符（不是本插件写的标记，或被人改坏）⇒ 不知道，按历史布局处理
      const value = raw.startsWith(SUBDIR_MARKER_PREFIX) ? raw.slice(SUBDIR_MARKER_PREFIX.length) : null;
      storedSubdirCache.set(this.o.workDir, value);
      return value;
    } catch {
      return null; // 读不出 = 不知道，按历史布局处理（不拿猜测阻断同步；失败不进缓存，下次再读）
    }
  }

  /** 写入布局身份标记（issue #131）：git 本地配置 + 同步更新进程内缓存。 */
  private async writeLayoutMarker(): Promise<void> {
    await this.runGit(['config', SUBDIR_CONFIG_KEY, SUBDIR_MARKER_PREFIX + this.subdir]);
    storedSubdirCache.set(this.o.workDir, this.subdir);
  }

  /**
   * 布局身份校验（issue #131）：工作副本建好时的前缀必须与当前配置一致。
   *
   * 为什么必须显式报错而不是「照常同步」：sparse-checkout 只在首次 clone 生效 —— 前缀换了以后，
   * 旧工作副本里根本没有 `<新前缀>/` 这棵树，pull 成功、list 读空，用户看到的是
   * 「远端没有快照」。这条错误把出口指回既有的「重建工作副本（重新克隆）」。
   */
  private async assertLayoutMatches(): Promise<void> {
    const stored = (await this.readStoredSubdir()) ?? '';
    if (stored === this.subdir) return;
    const label = (prefix: string): string => (prefix === '' ? this.msg('sync.git.subdirRoot') : prefix);
    throw new GitTransportError(
      this.msg('sync.git.subdirChanged', { stored: label(stored), expected: label(this.subdir) }),
      { kind: 'protocol', retryable: false },
    );
  }

  /**
   * 首次 clone（issue #122）：partial clone + sparse-checkout，只落地同步内容。
   *
   * 为什么：同步仓库可能比同步内容大几个数量级（报告者现场 1.8 GB 仓库 / 6 MB 内容）。此前 `git clone`
   * 全量落地，之后每次 fetch 还要拉完整对象图 ⇒ 一次「检查远端变更」就下几百 MB。
   * `--filter=blob:none` 只取 commit+tree，`--no-checkout` 先不落地任何文件，
   * `sparse-checkout set --cone <三个目录>` 之后 checkout 只 materialize 这三个目录的 blob。
   *
   * 老 git 不认这些选项（unknown option）时回落全量 clone —— 行为与修复前完全一致，绝不因优化失败。
   */
  private async cloneIntoWorkDir(): Promise<void> {
    const cwd = this.o.workDir;
    this.partialClone = null; // reclone 后重新判定（配置可能变）
    const filteredArgs = ['clone', '--filter=blob:none', '--no-checkout', '--', this.o.repoUrl, '.'];
    const filtered = await this.runGit(filteredArgs, { cwd, withCredential: true, allowNonZero: true });
    if (filtered.code !== 0) {
      if (!UNSUPPORTED_GIT_OPTION_RE.test(filtered.stderr + ' ' + filtered.stdout)) {
        // 真实失败（网络 / 鉴权 / 超时）：沿用既有分类与文案（含 issue #120 的凭据通道判定）
        this.raiseGitFailure(filteredArgs, filtered, await this.readTokenOnce(), false);
      }
      // 老 git：回落全量 clone（全量 clone 自带 checkout）
      await clearDirContents(cwd);
      await this.runGit(['clone', '--', this.o.repoUrl, '.'], { cwd, withCredential: true });
      return;
    }
    const branch = await this.currentBranch();
    const head = await this.runGit(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowNonZero: true });
    if (head.code !== 0) return; // 空仓库：没有可 checkout 的树，后续 push 会建分支
    const target = branch === '' ? 'HEAD' : branch;
    // issue #131：sparse 面跟着子目录前缀走 —— 共用仓库里其它工具的目录绝不被 materialize
    const sparse = await this.runGit(['sparse-checkout', 'set', '--cone', ...this.syncDirs()], { allowNonZero: true });
    if (sparse.code !== 0) {
      // 老 git 没有 cone 模式：宁可全量落地（修复前行为），也不留下一个空工作树
      await this.runGit(['checkout', target], { allowNonZero: true });
      return;
    }
    // checkout 失败必须可见（空工作树会让上层以为「远端没有快照」）
    await this.runGit(['checkout', target]);
  }

  /**
   * 该工作副本是不是 partial clone（`remote.origin.promisor=true`）。
   *
   * 只有 partial clone 才能给 fetch 加 `--filter=blob:none`：对普通全量副本加过滤会让后续 checkout
   * 拿到缺失的 blob。存量副本（1.8 GB 那种）因此只受益于 ls-remote 短路与 `--no-tags`，不会被改坏。
   */
  private async isPartialClone(): Promise<boolean> {
    if (this.partialClone !== null) return this.partialClone;
    const res = await this.runGit(['config', '--get', 'remote.origin.promisor'], { allowNonZero: true });
    this.partialClone = res.code === 0 && res.stdout.trim() === 'true';
    return this.partialClone;
  }

  /** 拉取姿态：partial clone 保持 blob 过滤；同步仓库不需要 tag（issue #122） */
  private async fetchOptionFlags(): Promise<string[]> {
    const flags: string[] = [];
    if (await this.isPartialClone()) flags.push('--filter=blob:none');
    flags.push('--no-tags');
    return flags;
  }

  /** 远端分支当前的 sha（ls-remote 只取一行 refs）；读不到 → null（短路是优化，失败一律回落正常 fetch） */
  private async lsRemoteBranchSha(branch: string): Promise<string | null> {
    const res = await this.runGit(
      ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`],
      { withCredential: true, allowNonZero: true },
    );
    if (res.code !== 0) return null;
    for (const line of res.stdout.split('\n')) {
      const [sha, ref] = line.trim().split('\t');
      if (ref === `refs/heads/${branch}` && sha !== undefined && SHA_RE.test(sha)) return sha;
    }
    return null;
  }

  /** 解析引用指向的 sha；读不到 / 不是 sha → null */
  private async revParseSha(ref: string): Promise<string | null> {
    const res = await this.runGit(['rev-parse', '--verify', '--quiet', ref], { allowNonZero: true });
    if (res.code !== 0) return null;
    const sha = res.stdout.trim();
    return SHA_RE.test(sha) ? sha : null;
  }

  /**
   * 让工作副本的 origin 与配置的 repoUrl 保持一致（issue #79）。
   *
   * 幂等：地址已一致时**一条写命令都不发**（只读 get-url）。三条边界：
   *  - 读不出 origin（无该 remote）→ `remote add origin`，否则 `push -u origin` 永远失败；
   *  - 读得出但为空串 → 视为「读不到」，**不改写**（不拿不确定的读取结果去覆盖用户的仓库配置）；
   *  - push URL 可被单独配置（`git remote set-url --push`）→ 不一致时一并跟随，否则推送仍走旧地址。
   */
  private async reconcileOrigin(): Promise<void> {
    const current = await this.runGit(['remote', 'get-url', 'origin'], { allowNonZero: true });
    const origin = current.code === 0 ? current.stdout.trim() : '';
    if (current.code !== 0) {
      await this.runGit(['remote', 'add', 'origin', '--', this.o.repoUrl]);
    } else if (origin !== '' && origin !== this.o.repoUrl) {
      await this.runGit(['remote', 'set-url', 'origin', '--', this.o.repoUrl]);
      this.partialClone = null; // 换了远端 ⇒ promisor 判定失效（issue #122）
    }
    const push = await this.runGit(['remote', 'get-url', '--push', 'origin'], { allowNonZero: true });
    const pushUrl = push.code === 0 ? push.stdout.trim() : '';
    if (pushUrl !== '' && pushUrl !== this.o.repoUrl) {
      await this.runGit(['remote', 'set-url', '--push', 'origin', '--', this.o.repoUrl]);
    }
  }

  /**
   * ssh 远端的主机提示（issue #79 主机密钥错误文案用）；非 ssh 或解析不出 → 空串。
   * 只回传 host[:port]（不含用户名与仓库路径），地址由调用方经 mask() 处理。
   */
  private sshHostHint(): string {
    const url = this.o.repoUrl;
    if (/^ssh:\/\//i.test(url)) {
      try {
        const u = new URL(url);
        return u.port === '' ? u.hostname : `${u.hostname}:${u.port}`;
      } catch {
        return '';
      }
    }
    // scp 形态：git@host:path（可带端口需用 ssh:// 形态，这里只取主机）
    const scp = /^[^@/]+@([^:/]+)(?::(\d+))?:/.exec(url);
    if (scp === null) return '';
    const host = scp[1] ?? '';
    const port = scp[2];
    return port === undefined ? host : `${host}:${port}`;
  }

  /**
   * 工作副本自检（issue #79，只读）：origin / push URL 是否已跟随 repoUrl。
   *
   * **默认只做 2 条本地只读命令**（get-url ×2，毫秒级）——它挂在 `GET /sync/status` 上，
   * 每次打开面板都会跑；`rev-list`/`status` 在大工作副本（会话 blob 上千文件）上会明显变慢，
   * 因此放进 `detail: true`（供「重建工作副本」前评估数据量等场景显式索取）。
   */
  async inspectWorkDir(opts: { detail?: boolean } = {}): Promise<GitWorkDirFacts> {
    const key = inspectFactsCacheKey(this.o.workDir, this.o.repoUrl, this.subdir);
    const detail = opts.detail === true;
    const hit = inspectFactsCache.get(key);
    // 命中即返回：不必排队等锁，也不必再 spawn 一条 git（这是首页/切页/轮询的常态路径）。
    // 返回浅拷贝 —— 缓存条目绝不外泄给调用方修改。
    if (hit !== undefined && Date.now() - hit.at < INSPECT_FACTS_TTL_MS && (hit.detail || !detail)) {
      return { ...hit.facts };
    }
    // 只读命令也要排队：与并发的 fetch/checkout 交错会让 status/rev-list 读到半更新状态。
    // 但排队必须有界（短上限）：拿不到锁就报「工作副本忙」，绝不把状态接口拖进 300 s 的等待。
    //
    // SYNC-LOCK-08 B：拿不到锁**不再抛错** —— 忙是状态。`propagateBusy` 让锁错误原样冒上来，
    // 在这里转成 `busy` 形状的 facts（含 holder 身份），状态接口据此说「谁在占」，而不是 503。
    let facts: GitWorkDirFacts;
    try {
      facts = await this.withWorkdir(() => this.inspectWorkDirLocked(opts), {
        readonly: true,
        lockTimeoutMs: INSPECT_WORKDIR_LOCK_TIMEOUT_MS,
        propagateBusy: true,
      });
    } catch (err) {
      if (err instanceof WorkdirLockError) return busyWorkDirFacts(this.o.workDir, err);
      throw err;
    }
    const prev = inspectFactsCache.get(key);
    if (detail || prev === undefined || !prev.detail) {
      inspectFactsCache.set(key, { at: Date.now(), detail, facts });
    }
    return { ...facts };
  }

  private async inspectWorkDirLocked(opts: { detail?: boolean } = {}): Promise<GitWorkDirFacts> {
    const fsx = createSnapshotFs();
    if (!(await fsx.exists(path.join(this.o.workDir, '.git')))) {
      return { path: this.o.workDir, exists: false, origin: null, pushUrl: null, match: false, ahead: null, dirty: null, remoteSnapshots: null, commits: null };
    }
    const originRes = await this.runGit(['remote', 'get-url', 'origin'], { allowNonZero: true });
    const origin = originRes.code === 0 ? originRes.stdout.trim() : '';
    const pushRes = await this.runGit(['remote', 'get-url', '--push', 'origin'], { allowNonZero: true });
    const pushRaw = pushRes.code === 0 ? pushRes.stdout.trim() : '';
    let ahead: number | null = null;
    let dirty: boolean | null = null;
    let remoteSnapshots: number | null = null;
    let commits: GitWorkDirCommit[] | null = null;
    if (opts.detail === true) {
      // 未上行的本地提交：HEAD 可达、但任何远端跟踪引用都不可达的提交数（无 upstream 也能算）
      const aheadRes = await this.runGit(['rev-list', '--count', 'HEAD', '--not', '--remotes'], { allowNonZero: true });
      const parsed = aheadRes.code === 0 ? Number.parseInt(aheadRes.stdout.trim(), 10) : Number.NaN;
      ahead = Number.isFinite(parsed) ? parsed : null;
      // F-2（2026-12-11）：条数不够 —— `reclone` 丢的是「哪些」，所以真要丢的时候得列出来。
      // ahead === 0 ⇒ 确知为空（[]，不跑命令）；ahead 读不出 ⇒ null（不猜）；只有 ahead > 0 才发这条只读 git log。
      if (ahead === 0) commits = [];
      else if (ahead !== null) commits = await this.readAheadCommits();
      const statusRes = await this.runGit(['status', '--porcelain'], { allowNonZero: true });
      dirty = statusRes.code === 0 ? statusRes.stdout.trim() !== '' : null;
      // issue #104 建议 3：远端分支上到底有几个快照。只读 refs/remotes/origin/<branch>
      // （上次 fetch / push 的结果），不发网络请求 —— 两条本地只读命令。
      // 注意不能写 `ls-tree origin/<branch> -- snapshots`：带 pathspec 时它只回显目录条目
      // 本身（`snapshots`），数出来永远是 1。必须用 `<ref>:<dir>` 取该树的直接子项。
      const branchRes = await this.runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { allowNonZero: true });
      const branch = branchRes.code === 0 ? branchRes.stdout.trim() : '';
      if (branch !== '' && branch !== 'HEAD') {
        const countTree = async (treeish: string): Promise<number | null> => {
          const treeRes = await this.runGit(['ls-tree', '--name-only', treeish], { allowNonZero: true });
          if (treeRes.code !== 0) return null;
          return treeRes.stdout
            .split('\n')
            .map((line) => line.trim())
            // 每个快照是一级子项；`.gitkeep` 只是占位，不是快照
            .filter((line) => line !== '' && !line.endsWith(SNAPSHOT_KEEP_FILE)).length;
        };
        const plain = await countTree(`origin/${branch}:${this.relDir(SNAPSHOTS_REL)}`);
        const encrypted = await countTree(`origin/${branch}:${this.relDir(SNAPSHOTS_ENCRYPTED_REL)}`);
        // 两个目录都不存在 = 远端分支根本没有快照布局（0）；分支/引用读不出 = null（不猜）
        remoteSnapshots = plain === null && encrypted === null ? 0 : (plain ?? 0) + (encrypted ?? 0);
      }
    }
    return {
      path: this.o.workDir,
      exists: true,
      // RV1-F8：这两个字段会进 GET /sync/status 的响应 → 剥掉可能存在的 userinfo token
      origin: origin === '' ? null : this.bareUrl(origin),
      pushUrl: pushRaw === '' ? null : this.bareUrl(pushRaw),
      // 读不出 origin（null）→ 不算 match（状态接口据此提示「工作副本地址未知」）
      match: origin === this.o.repoUrl && (pushRaw === '' || pushRaw === this.o.repoUrl),
      ahead,
      dirty,
      remoteSnapshots,
      commits,
    };
  }

  /**
   * 未上行提交的清单（F-2）：`HEAD` 可达、任何远端跟踪引用都不可达的前 N 条。
   *
   * 为什么与 `ahead` 用同一组 `--not --remotes` 参数：两处口径必须能相互解释 —— 清单长度 ≤ ahead，
   * 清单被截断时界面写「另有 N 个未列出」，N 就是 `ahead - 清单长度`。判据不同源会出现
   * 「说有 2 个没推、列出 3 个」这种自相矛盾的卡片。
   *
   * 只读本地对象库：不发网络、不 fetch、不改任何引用。读失败返回 null（读不出 ≠ 没有）。
   */
  private async readAheadCommits(): Promise<GitWorkDirCommit[] | null> {
    const res = await this.runGit(
      ['log', `-n${String(WORKDIR_COMMIT_LIST_MAX)}`, `--format=%h${COMMIT_FIELD_SEP}%s`, 'HEAD', '--not', '--remotes'],
      { allowNonZero: true },
    );
    if (res.code !== 0) return null;
    const rows: GitWorkDirCommit[] = [];
    for (const line of res.stdout.split('\n')) {
      const trimmed = line.replace(/\r$/, '');
      if (trimmed === '') continue;
      const at = trimmed.indexOf(COMMIT_FIELD_SEP);
      // 形状对不上就当这一行没解析出来（不把半行塞进清单，也不因此判整次读不出）
      if (at <= 0) continue;
      const sha = trimmed.slice(0, at).trim();
      const subject = trimmed.slice(at + 1).trim();
      if (sha === '') continue;
      rows.push({ sha, subject });
    }
    return rows;
  }

  /**
   * 重建工作副本（issue #79 / #104 的自救入口）：
   *  - `relink`：只把 origin / push URL 重新指向 repoUrl（**非破坏性**：不碰工作树与本地提交）；
   *  - `adopt`：把远端分支**合并进**现有工作副本（issue #104：换成另一个仓库、或远端历史被重写后，
   *    两条历史不相交，`pull --ff-only` 永远失败；这里合并后本地提交一条都不丢，可 revert）；
   *  - `reclone`：删除工作副本目录后重新 clone（**丢弃未上行的本地提交**；调用方必须先让用户确认）。
   *
   * 安全边界：`reclone` 只在目录**确实是 git 工作副本**（有 .git）时才删；目录非空且无 .git
   * 一律拒绝（与 ensureRepo 同一句 workDirNotRepo）—— 绝不删来路不明的目录。
   */
  async rebuildWorkDir(mode: 'relink' | 'adopt' | 'reclone'): Promise<void> {
    return this.withWorkdir(() => this.rebuildWorkDirLocked(mode));
  }

  private async rebuildWorkDirLocked(mode: 'relink' | 'adopt' | 'reclone'): Promise<void> {
    this.repoReady = false;
    if (mode === 'relink') {
      await this.ensureRepo(); // .git 存在 → reconcileOrigin
      return;
    }
    const fsx = createSnapshotFs();
    await fsx.mkdir(this.o.workDir);
    if (!(await fsx.exists(path.join(this.o.workDir, '.git')))) {
      const entries = await fsx.readdir(this.o.workDir);
      if (entries.length > 0) {
        throw new GitTransportError(
          this.msg('sync.git.workDirNotRepo', { dir: this.o.workDir }),
          { kind: 'protocol', retryable: false },
        );
      }
      await this.ensureRepo(); // 空目录 → 直接 clone
      return;
    }
    if (mode === 'adopt') {
      // 已有工作副本但历史与远端不相交：合并远端历史，不删任何本地提交
      await this.adoptRemoteHistory();
      return;
    }
    await fs.rm(this.o.workDir, { recursive: true, force: true });
    storedSubdirCache.delete(this.o.workDir); // 旧副本连同它的布局身份一起没了
    await this.ensureRepo();
  }

  /**
   * 采纳远端历史（issue #104）：把远端分支合并进现有工作副本，解开「换了仓库 / 远端历史被重写」
   * 之后 `pull --ff-only` 的死结（真机形态：`+ 8e87c0c...dc69fc7 main (forced update)` 后
   * `fatal: Not possible to fast-forward, aborting.`）。
   *
   * 为什么 merge 而不是 issue 里建议的 `rebase --root --onto`：
   *  - rebase 会**改写本地提交**（sha 全变），出问题时无法 revert，中途失败还留下 detached HEAD
   *    与 .git/rebase-merge 目录，状态比失败前更难收拾；
   *  - merge 只多一个 merge commit，`git revert -m 1` 可原路退回，冲突时 `merge --abort`
   *    能干净回到起点（真机裸仓验证：冲突 abort 后无 MERGE_HEAD、工作树零改动）。
   *
   * 三条安全边界（宁可不做，也不把别人的仓库合进来）：
   *  ① 工作树必须干净 —— 有未提交改动时合并会把用户改动卡在冲突里；
   *  ② 远端分支顶层只允许快照布局（snapshots / snapshots-encrypted / blobs）—— 否则这是个
   *     「另有用途的仓库」，合并等于把它整个搬进工作副本；
   *  ③ 远端必须存在同名分支 —— 远端是空仓库（没有任何分支）时视为没什么可采纳，正常返回
   *     （后续 push 会自己建分支）；有分支但名字对不上则拒绝猜，把远端分支名列出来。
   */
  private async adoptRemoteHistory(): Promise<void> {
    // ① 未提交改动：不替用户丢改动
    const statusRes = await this.runGit(['status', '--porcelain'], { allowNonZero: true });
    if (statusRes.code !== 0) {
      throw new GitTransportError(
        this.msg('sync.git.cmdFailed', {
          args: 'status --porcelain',
          code: String(statusRes.code),
          err: this.mask(statusRes.stderr, await this.readTokenOnce()),
        }),
        { kind: 'unknown', retryable: true },
      );
    }
    if (statusRes.stdout.trim() !== '') {
      throw new GitTransportError(
        this.msg('sync.git.adoptDirty', { dir: this.o.workDir }),
        { kind: 'protocol', retryable: false },
      );
    }
    await this.reconcileOrigin();
    // issue #131：采纳远端历史也不许跨布局 —— 前缀变了要先重建工作副本
    await this.assertLayoutMatches();
    const branchRes = await this.runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { allowNonZero: true });
    const branch = branchRes.code === 0 ? branchRes.stdout.trim() : '';
    if (branch === '' || branch === 'HEAD') {
      // detached HEAD：没有分支可挂比 upstream，合并也不会被 push 走 → 拒绝并说明
      throw new GitTransportError(
        this.msg('sync.git.adoptDetached', { dir: this.o.workDir }),
        { kind: 'protocol', retryable: false },
      );
    }
    // fetch 是网络操作（幂等读）→ 允许有限指数退避重试
    await withSyncRetry(async () => {
      await this.runGit(['fetch', ...(await this.fetchOptionFlags()), 'origin'], { withCredential: true });
    }, this.o.retry);
    const remoteRef = `refs/remotes/origin/${branch}`;
    const refRes = await this.runGit(['rev-parse', '--verify', '--quiet', remoteRef], { allowNonZero: true });
    if (refRes.code !== 0) {
      // 远端没有同名分支：用 ls-remote 区分「远端是空仓库」与「分支名不同」
      const headsRes = await this.runGit(['ls-remote', '--heads', 'origin'], { withCredential: true, allowNonZero: true });
      const heads = (headsRes.code === 0 ? headsRes.stdout : '')
        .split('\n')
        .map((line) => line.trim().split('\t')[1] ?? '')
        .filter((ref) => ref.startsWith('refs/heads/'))
        .map((ref) => ref.slice('refs/heads/'.length));
      if (heads.length === 0) {
        this.repoReady = true; // 空仓库：没有可采纳的历史，后续 push 会建分支
        return;
      }
      throw new GitTransportError(
        this.msg('sync.git.adoptNoRemoteBranch', { branch, heads: heads.slice(0, 3).join(', ') }),
        { kind: 'protocol', retryable: false },
      );
    }
    // ② 同步布局只能是那三个目录。配了子目录前缀时校验的是 <subdir>/ **子树**（issue #131）：
    // 共用仓库里其它工具的目录在仓库根，那不是本插件的同步内容，也不该被判成「污染」。
    const treeish = this.subdir === '' ? `origin/${branch}` : `origin/${branch}:${this.subdir}`;
    const treeRes = await this.runGit(['ls-tree', '--name-only', treeish], { allowNonZero: true });
    // 子树不存在 = 远端还没有该前缀的同步内容（首次 push 会建它），不是错误；
    // 仓库根读不出来才是真异常（引用在上面已验过存在）。
    if (treeRes.code !== 0 && this.subdir === '') {
      throw new GitTransportError(
        this.msg('sync.git.cmdFailed', {
          args: `ls-tree --name-only origin/${branch}`,
          code: String(treeRes.code),
          err: this.mask(treeRes.stderr, await this.readTokenOnce()),
        }),
        { kind: 'unknown', retryable: true },
      );
    }
    const unknownEntries = (treeRes.code === 0 ? treeRes.stdout : '')
      .split('\n')
      .map((name) => name.trim().replace(/\/$/, ''))
      .filter((name) => name !== '' && !ADOPT_ROOT_ALLOW.has(name));
    if (unknownEntries.length > 0) {
      throw new GitTransportError(
        this.msg('sync.git.adoptNotSyncRepo', { entries: unknownEntries.slice(0, 3).join(', ') }),
        { kind: 'protocol', retryable: false },
      );
    }
    // ③ 合并（不改写任何本地提交）；冲突则 abort 回起点再报错。
    // latest/ 是派生视图（issue #141）：两条历史各有一份内容不同的 latest/ 时是 add/add 冲突，
    // 但它不该挡住换仓库 —— 派生层以远端为准继续合并，其它任何路径冲突仍整笔 abort。
    const mergeRes = await this.runGit(['merge', '--allow-unrelated-histories', '--no-edit', `origin/${branch}`], { allowNonZero: true });
    if (mergeRes.code !== 0) {
      const resolved = await this.resolveLatestOnlyMergeConflict();
      const committed = resolved ? await this.runGit(['commit', '--no-edit'], { allowNonZero: true }) : null;
      if (committed === null || committed.code !== 0) {
        await this.runGit(['merge', '--abort'], { allowNonZero: true });
        throw new GitTransportError(
          this.msg('sync.git.adoptMergeConflict', { branch }),
          { kind: 'conflict', retryable: false },
        );
      }
    }
    // 让后续 pull --ff-only 有 upstream 可用（忽略失败：分支可能已被删/重命名）
    await this.runGit(['branch', '--set-upstream-to', `origin/${branch}`, branch], { allowNonZero: true });
    await this.writeLayoutMarker();
    this.repoReady = true;
  }

  /**
   * adopt 合并冲突里只放行 latest/（issue #141）：派生视图两侧内容不同不算真冲突 ——
   * 以远端的版本收敛（合并方向 origin/<branch> 即 theirs），其它路径一律不放行。
   * 返回 false 表示冲突面不止 latest/，调用方必须 abort。
   */
  private async resolveLatestOnlyMergeConflict(): Promise<boolean> {
    const unmerged = await this.runGit(['diff', '--name-only', '--diff-filter=U'], { allowNonZero: true });
    if (unmerged.code !== 0) return false;
    const paths = unmerged.stdout.split('\n').map((line) => line.trim()).filter((line) => line !== '');
    const latestRel = this.relDir(LATEST_REL);
    const inLatest = (rel: string): boolean => rel === latestRel || rel.startsWith(`${latestRel}/`);
    if (paths.length === 0 || !paths.every(inLatest)) return false;
    for (const rel of paths) {
      const takeTheirs = await this.runGit(['checkout', '--theirs', '--', rel], { allowNonZero: true });
      // modify/delete 冲突：theirs 里没有这个文件 = 远端已不再有视图，按删除收敛
      if (takeTheirs.code !== 0) await this.runGit(['rm', '-f', '--', rel], { allowNonZero: true });
      else await this.runGit(['add', '--', rel], { allowNonZero: true });
    }
    return true;
  }

  /**
   * pull --ff-only 同步远端；无本地提交（全新仓库）或无 upstream 时静默跳过。
   * opts.retryable=true（仅 list / download 等**幂等读**路径传）：瞬时网络故障走有限指数退避重试。
   * 写路径（upload / delete）不传 → 一次即止（push 有远端副作用，重试可能造成重复写入）。
   */
  private async pullFromRemote(opts: { retryable?: boolean } = {}): Promise<void> {
    const head = await this.runGit(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowNonZero: true });
    if (head.code !== 0) return; // 无本地提交 → 无可 pull
    const attempt = async (): Promise<void> => {
      const branch = await this.currentBranch();
      if (branch === '') return; // detached HEAD：没有 upstream 概念（与原「no tracking information」同姿态跳过）
      // issue #122：稳态（远端没变）时**连 fetch 都不发**。一次 ls-remote 只回一行 refs（~1 KB），
      // 而 fetch 即使没有新内容也要协商 refs、且远端仓库远大于同步内容时要遍历完整对象图
      // （报告者现场：1.8 GB 仓库 / 6 MB 内容 ⇒ 一次「检查远端变更」卡死）。
      // 跳过条件必须两个同时成立：远端 sha == 本地远端跟踪引用（没有新对象可拉）**且** HEAD == 该 sha
      // （本地已合并）。只比 refs 就跳过 merge 会漏掉「上次 fetch 成功、merge 没跑完」的副本 ——
      // 那种副本没有新对象可拉，但必须继续本地 merge。
      // **不再用 `git pull --ff-only`**：它是「fetch 写 FETCH_HEAD + 读 FETCH_HEAD 合并」的两步动作，
      // 并发驱动同一个工作副本时 FETCH_HEAD 会留下多行 for-merge 记录，随后每个 pull 都以
      // `fatal: Cannot fast-forward to multiple branches.` 失败（本机 5 并发实测全败），
      // 而这条失败落在自动同步的 intent journal 里 ⇒ durable SAFE MODE。
      // 显式 refspec fetch + 显式远端跟踪分支 merge 完全不读 FETCH_HEAD（同样 5 并发实测全成功），
      // 语义与 ff-only pull 一致：能快进就快进，不能快进就报「历史分叉」。
      // 参数与判定在 utils/git-fast-forward.ts（market 侧共用同一份实现）。
      const remoteSha = await this.lsRemoteBranchSha(branch);
      const localSha = await this.revParseSha(`refs/remotes/origin/${branch}`);
      if (remoteSha !== null && remoteSha === localSha) {
        if (await this.revParseSha('HEAD') === remoteSha) return; // 已是最新：零 fetch、零 merge
      } else {
        const fetched = await this.runGit(fastForwardFetchArgs(branch, await this.fetchOptionFlags()), { withCredential: true, allowNonZero: true });
        if (fetched.code !== 0) {
          const combined = fetched.stderr + ' ' + fetched.stdout;
          // 远端还没有这个分支（全新空仓库 / 分支被改名）→ 与「无 upstream」一样静默跳过
          if (isMissingRemoteRefError(combined)) return;
          await this.throwPullFailure(combined, fetched.stderr);
        }
      }
      const merged = await this.runGit(fastForwardMergeArgs(branch), { allowNonZero: true });
      if (merged.code === 0) return;
      await this.throwPullFailure(merged.stderr + ' ' + merged.stdout, merged.stderr);
    };
    if (opts.retryable === true) await withSyncRetry(attempt, this.o.retry);
    else await attempt();
  }

  /** 当前分支名；detached HEAD 返回 ''（此时不存在 upstream 语义）。 */
  private async currentBranch(): Promise<string> {
    const res = await this.runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { allowNonZero: true });
    return res.code === 0 ? parseCurrentBranch(res.stdout) : '';
  }

  /**
   * 把 fetch / merge 的失败归一成可操作错误（与旧 pull 的归类逐条对齐）：
   * 主机密钥 → 教用户怎么信任主机；历史分叉 → 给「改回地址 / 重建工作副本」出口；其余交给统一分类器。
   */
  private async throwPullFailure(combined: string, rawStderr: string): Promise<never> {
    // issue #79：这两类失败与网络无关，必须给「改回地址 / 重建工作副本」的出口
    if (SSH_HOST_KEY_RE.test(combined)) {
      throw new GitTransportError(this.hostKeyMessage(), { kind: 'auth', retryable: false });
    }
    if (DIVERGED_HISTORY_RE.test(combined)) {
      throw new GitTransportError(this.msg('sync.git.historyDiverged', { dir: this.o.workDir }), { kind: 'conflict', retryable: false });
    }
    throw new GitTransportError(
      this.msg('sync.git.pullFailed', { err: this.mask(rawStderr, await this.readTokenOnce()) }),
      classifyNetworkErrorText(combined),
    );
  }

  /**
   * 执行 git 命令；withCredential=true 时注入 credential helper（token 不进 argv），失败时错误消息脱敏。
   *
   * opts.requirePushToken：这条命令是**推送**，http(s) 远端必须有令牌 —— 在发起 git 之前就给出可操作错误。
   * 为什么必须预检（真机）：公开仓库的 fetch 可以匿名完成（**拉取成功**），而 push 必须认证 —— 没配令牌时
   * 用户拿到的是 git 的 exit 128「Invalid username or token」，既分不清「没配令牌」还是「令牌失效」，
   * 还会在本地留下一个已提交却推不上去的快照。
   */
  private async runGit(
    args: string[],
    opts: { cwd?: string; withCredential?: boolean; allowNonZero?: boolean; requirePushToken?: boolean } = {},
  ): Promise<GitExecResult> {
    const cwd = opts.cwd === undefined ? this.o.workDir : opts.cwd;
    // 网络子命令一律带低速上限：真卡住在 30 s 内明确失败，而不是耗满 timeoutMs（issue #122）
    const networkArgs = NETWORK_SUBCOMMANDS.has(args[0] ?? '') ? [...LOW_SPEED_ARGS] : [];
    // SEC-12：协议护栏恒带（见 PROTOCOL_GUARD_ARGS）；网络仓库再额外禁 file 传输。
    const guardArgs = this.networkRepo
      ? [...PROTOCOL_GUARD_ARGS, ...FILE_PROTOCOL_GUARD_ARGS]
      : [...PROTOCOL_GUARD_ARGS];
    let extra: string[] = [];
    let token: string | null = null;
    let cleanup: (() => Promise<void>) | null = null;
    if (opts.withCredential === true || opts.requirePushToken === true) {
      const cred = await this.buildCredentialArgs();
      extra = cred.extraArgs;
      token = cred.token;
      cleanup = cred.cleanup;
    }
    // 推送预检：http(s) 远端 + 空令牌 = 注定失败的 push（拉取仍可匿名进行）
    if (opts.requirePushToken === true && /^https?:\/\//i.test(this.o.repoUrl) && (token ?? '') === '') {
      if (cleanup) await cleanup();
      throw new GitTransportError(this.msg('sync.git.pushTokenRequired'), { kind: 'auth', retryable: false });
    }
    // issue #120：只有「命令开跑前目录是空的」才敢在重试前清空 —— clone 失败可能留下半成品，
    // 而目录里原本就有别的内容时宁可放弃重试，也绝不删用户文件。
    const cloneTargetWasEmpty = args[0] === 'clone' ? await isEmptyDir(cwd) : false;
    try {
      let result = await this.o.exec(this.o.gitBin, [...extra, ...guardArgs, ...networkArgs, ...args], { cwd, timeoutMs: this.o.timeoutMs });
      // issue #120：credential helper 必须经 shell 执行（值里不含空格也一样，git 统一拼成
      // `sh -c 'git <helper> ...'`），而 Android 上 git 二进制的 GIT_SHELL_PATH 指向 App 沙箱里
      // 不存在的 Termux sh；`core.askpass` 又要 exec 权限（Android 10+ 对 targetSdk ≥ 29 禁执行应用
      // 目录里的文件）。两条路都走不通时，改用 env 注入 HTTP 认证头重试一次（不需要 shell）。
      if (result.code !== 0 && token !== null && token !== ''
        && isCredentialExecFailure(result.stderr + ' ' + result.stdout)) {
        const headerEnv = credentialHeaderEnv(this.o.repoUrl, this.o.credentialUsername, token);
        if (Object.keys(headerEnv).length > 0 && (args[0] !== 'clone' || cloneTargetWasEmpty)) {
          if (args[0] === 'clone') await clearDirContents(cwd);
          result = await this.o.exec(this.o.gitBin, [...guardArgs, ...networkArgs, ...args], { cwd, timeoutMs: this.o.timeoutMs, env: headerEnv });
        }
      }
      if (result.code !== 0 && !opts.allowNonZero) {
        this.raiseGitFailure(args, result, token, opts.requirePushToken === true);
      }
      return result;
    } catch (err) {
      if (err instanceof GitTransportError) throw err;
      // 注入的 exec 实现可能直接抛错（默认实现只返回非零 code）——同样归一为带分类的传输层错误
      const detail = err instanceof Error ? err.message : String(err);
      const classified = classifyNetworkErrorText(detail);
      const failure = new GitTransportError(
        // argv 里含 repoUrl 原文（clone/ls-remote/remote set-url -- <url>）→ 必须经 mask 才进文案
        classified.kind === 'config'
          ? this.msg('sync.git.identityMissing', { err: this.mask(detail, token) })
          : this.msg('sync.git.cmdFailed', { args: this.mask(args.join(' '), token), code: 'exec', err: this.mask(detail, token) }),
        { ...classified, cause: err },
      );
      // 与 raiseGitFailure 同口径：本机身份缺失不升级全局阻断（localOnly 标记）
      throw classified.kind === 'config' ? markLocalOnlyExternalFailure(failure, 'git-identity') : failure;
    } finally {
      if (cleanup) await cleanup();
    }
  }

  /**
   * 把「git 退出非零」归一成可操作错误（runGit 与 clone 回落共用同一套文案与分类）。
   * token 只用于脱敏，绝不进 message。
   */
  private raiseGitFailure(args: string[], result: GitExecResult, token: string | null, requirePushToken: boolean): never {
    const combined = result.stderr + ' ' + result.stdout;
    // 统一分类（超时 / 网络 / 鉴权 / 5xx…）：上层可据 kind / retryable 分流，不必解析 message
    const classified = classifyNetworkErrorText(combined);
    // issue #79：SSH 主机密钥校验失败 → 换成「怎么信任该主机」的可操作说明（绝不自动信任）
    if (SSH_HOST_KEY_RE.test(combined)) {
      throw new GitTransportError(this.hostKeyMessage(), { kind: 'auth', retryable: false });
    }
    // 本机提交身份缺失（kind='config'）：与网络/远端/令牌无关，本机一步配置就能修好。
    // 文案点名 git config，并打 localOnly 标记 —— phase3 据此不升 durable SAFE MODE
    // （真机 issue：一个缺 user.email 的 commit 把插件变成「全部写入 423」）。
    if (classified.kind === 'config') {
      throw markLocalOnlyExternalFailure(
        new GitTransportError(
          this.msg('sync.git.identityMissing', { err: this.mask(result.stderr, token) }),
          classified,
        ),
        'git-identity',
      );
    }
    // 推送 + 鉴权失败：git 原文只说「认证失败」——换成能照做的说明（令牌失效 / 无写权限 / 远端禁用了密码推送）
    // issue #115：clone 的鉴权失败原文（remote: Write access to repository not granted / 403）读不出「缺哪种权限」，
    // 换成点名 Contents: Read and write 的说明 —— 否则用户只会以为令牌坏了（细粒度 PAT 常只勾了 Administration）
    // issue #120：helper 根本没能执行时，「请确认令牌有效」是错误指引（令牌可能是好的）——
    // 这类失败必须点名平台原因，排在 push/clone 的鉴权文案之前。
    const credentialBlocked = isCredentialExecFailure(combined);
    const message = credentialBlocked
      ? this.msg('sync.git.credentialHelperBlocked', { err: this.mask(result.stderr, token) })
      : requirePushToken && classified.kind === 'auth'
        ? this.msg('sync.git.pushAuthFailed', { err: this.mask(result.stderr, token) })
        : args[0] === 'clone' && classified.kind === 'auth'
          ? this.msg('sync.git.cloneAuthFailed', { err: this.mask(result.stderr, token) })
          : this.msg('sync.git.cmdFailed', { args: this.mask(args.join(' '), token), code: String(result.code), err: this.mask(result.stderr, token) });
    // 归类同样不能交给原文：`cannot exec ...: No such file or directory` 里的 ENOENT 会被判成
    // notfound（「仓库不存在」），而真实原因是凭据通道不可用 → 钉成 auth（非瞬时、别重试）。
    throw new GitTransportError(message, credentialBlocked ? { kind: 'auth', retryable: false } : classified);
  }

  /**
   * 为网络命令构造 credential helper 参数：
   * 仅 http(s) 远端需要 token；本地路径 / ssh 走 git 原生认证（密钥），不调用 provider。
   * token 写入 os.tmpdir() 下临时 store 文件（权限 0600），命令后立即删除 —— 永不落工作副本/远端。
   */
  private async buildCredentialArgs(): Promise<{ extraArgs: string[]; token: string; cleanup: () => Promise<void> }> {
    if (!/^https?:\/\//i.test(this.o.repoUrl)) {
      return { extraArgs: [], token: '', cleanup: async () => {} };
    }
    const token = await this.o.credentials.getToken();
    // 空令牌绝不写进 credential 文件（真机形态）：`https://oauth2:@host` 会被 git 当作「有凭据、口令为空」
    // 提交，远端回的是「Invalid username or token / Password authentication is not supported」——
    // 这条消息指向「令牌不对」，而真实原因是「本机根本没配令牌」。空令牌一律退回匿名（公开仓库照常可读）。
    if (token === '') return { extraArgs: [], token, cleanup: async () => {} };
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-git-cred-'));
    const credFile = path.join(tmpDir, 'credential');
    const host = this.repoHost();
    const fileArg = quoteGitValue(credFile.replace(/\\/g, '/'));
    await atomicWriteFile(credFile, `https://${this.o.credentialUsername}:${token}@${host}\n`, { mode: 0o600, symlink: 'reject' });
    return {
      // issue #103：**必须**把用户名也钉进 git 参数。git credential store 用 URL 里的 username
      // 作为查找键；store 文件写的是本插件自己的用户名（默认 oauth2），但 git 会先读全局
      // `.gitconfig` 里的 `credential.<url>.username`（Git Credential Manager / gh CLI 都会写这一行），
      // 用那个用户名去查 store —— 键对不上就查不到口令，无 tty 时退化成
      // `fatal: could not read Password for 'https://<全局用户名>@host'`。
      // 钉住 username 后查找键与 store 文件里的值同源（都来自 credentialUsername）。
      extraArgs: [
        '-c', 'credential.helper=',
        '-c', `credential.helper=store --file=${fileArg}`,
        '-c', `credential.username=${this.o.credentialUsername}`,
      ],
      token,
      cleanup: async () => { await fs.rm(tmpDir, { recursive: true, force: true }); },
    };
  }

  /** 从 repoUrl 提取 credential 匹配用的 host[:port] */
  private repoHost(): string {
    try {
      const u = new URL(this.o.repoUrl);
      return u.port ? `${u.hostname}:${u.port}` : u.hostname;
    } catch {
      // RV1-F8：回显一律占位符 —— repoUrl 可能带 userinfo token，错误消息会进日志/响应/issue 截图
      throw new GitTransportError(this.msg('sync.git.repoUrlInvalid', { url: REPO_URL_PLACEHOLDER }));
    }
  }

  /** 读取一次 token（错误消息脱敏用）；非 http(s) 场景返回空 */
  private async readTokenOnce(): Promise<string | null> {
    if (!/^https?:\/\//i.test(this.o.repoUrl)) return null;
    try { return await this.o.credentials.getToken(); } catch { return null; }
  }

  /**
   * 回传体里的地址（工作副本自检的 origin / pushUrl）脱敏：只剥「凭据段」，其余原样保留。
   *
   * 为什么不整串换占位符：状态面板要显示「工作副本现在指向哪个远端」，用户靠 host/path 判断是否
   * 已跟随配置。为什么不一律剥 userinfo：`ssh://git@host` 里的 `git` 是 ssh 登录名（标准写法），
   * 剥掉会让用户认不出自己的远端 —— 与 validateRepoUrl 的口径保持一致（只有 password 位是凭据）。
   */
  private bareUrl(url: string): string {
    try {
      const parsed = new URL(url);
      const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
      const keepSshUser = scheme === 'ssh' && parsed.password === '';
      const dirty = parsed.password !== '' || (parsed.username !== '' && !keepSshUser);
      if (!dirty) return url;
      parsed.username = '';
      parsed.password = '';
      return parsed.toString();
    } catch {
      // 解析不了（scp 式 `git@host:path` 或本机路径）：`git@` 是登录名不是凭据，原样返回
      return url;
    }
  }

  /** 错误/日志脱敏：token（原文与 URL 编码两种形态）与 repoUrl 一律替换 */
  private mask(text: string, token: string | null): string {
    let out = text.split(this.o.repoUrl).join('[REPO_URL]');
    if (token && token.length >= 4) {
      out = out.split(token).join('[REDACTED]').split(encodeURIComponent(token)).join('[REDACTED]');
    }
    return out;
  }

  /**
   * SSH 主机密钥失败的**可操作**文案（issue #79）。有 host 提示时带上 host[:port]；
   * 解析不出主机（异常地址）走无主机变体，绝不把解析失败的地址硬塞进文案。
   */
  private hostKeyMessage(): string {
    const host = this.sshHostHint();
    return host === ''
      ? this.msg('sync.git.hostKeyUnverifiedNoHost')
      : this.msg('sync.git.hostKeyUnverified', { host });
  }

  /** 子目录前缀下的同步布局相对路径（'' 前缀 = 历史布局，逐字不变）。 */
  private relDir(base: string): string {
    return this.subdir === '' ? base : `${this.subdir}/${base}`;
  }

  /**
   * 四个同步根目录（带前缀，含只读派生视图 latest/）：sparse 面、add 路径、adopt 判据都从这里取 ——
   * 任何一处漏加前缀都会让「写入 A、读取 B」（issue #131 的失败面）。
   */
  private syncDirs(): string[] {
    return [this.relDir(SNAPSHOTS_REL), this.relDir(SNAPSHOTS_ENCRYPTED_REL), this.relDir(BLOBS_REL), this.relDir(LATEST_REL)];
  }

  private blobsDir(): string {
    return path.join(this.o.workDir, this.relDir(BLOBS_REL));
  }

  /**
   * git 通道的 blob 仓实现：工作树内 `blobs/<sha256>`（跨快照共享、按内容寻址）。
   * put 幂等（已存在即跳过）—— 这正是「未变会话不再重传/重写」的落点。
   */
  private blobSink(fsx: SnapshotFs): BlobSink {
    const base = this.blobsDir();
    return {
      put: async (hash, bytes) => {
        const abs = joinFs(base, hash);
        if (await fsx.exists(abs)) return;
        await fsx.mkdir(base);
        await fsx.writeFile(abs, bytes);
      },
      get: async (hash) => {
        const abs = joinFs(base, hash);
        if (!(await fsx.exists(abs))) return null;
        return fsx.readFile(abs);
      },
      delete: async (hash) => {
        await fsx.remove(joinFs(base, hash));
      },
      list: async () => {
        const names = await fsx.readdir(base);
        const out: { hash: string; mtimeMs: number }[] = [];
        for (const name of names) {
          if (name === '' || name === '.' || name === '..') continue;
          const abs = joinFs(base, name);
          if (await fsx.isDir(abs)) continue;
          try {
            out.push({ hash: name, mtimeMs: (await fs.stat(abs)).mtimeMs });
          } catch {
            /* 列不到时间 → 视为「刚写入」（保守不删） */
            out.push({ hash: name, mtimeMs: Date.now() });
          }
        }
        return out;
      },
    };
  }

  /**
   * blob 仓 GC（P1-4）：扫描**仍存在**的快照目录里的 <section>.blobs.json，删除无人引用且
   * 超过保护窗口的 blob。任何引用文件读不出来 → **本轮直接放弃**（宁可留垃圾，不可删在用的）。
   * best-effort：失败不影响调用方（删除快照本身已成功）。
   */
  private async gcBlobStore(fsx: SnapshotFs): Promise<void> {
    if (!(await fsx.exists(this.blobsDir()))) return;
    const referenced = new Set<string>();
    let readable = true;
    for (const name of await fsx.readdir(this.snapshotsDir())) {
      const dir = joinFs(this.snapshotsDir(), name);
      if (!(await fsx.isDir(dir))) continue;
      for (const file of await fsx.readdir(dir)) {
        if (!file.endsWith(SNAPSHOT_BLOB_REFS_SUFFIX)) continue;
        try {
          const parsed = parseJsonSafe(Buffer.from(await fsx.readFile(joinFs(dir, file))).toString('utf8'));
          for (const hash of referencedBlobHashes(parsed)) referenced.add(hash);
        } catch {
          readable = false;
        }
      }
    }
    if (!readable) return;
    const deleted = await gcBlobs({ sink: this.blobSink(fsx), referenced, nowMs: Date.now() });
    if (deleted.length === 0) return;
    await this.runGit(['add', '-A', '--', this.relDir(BLOBS_REL)]);
    const diff = await this.runGit(['diff', '--cached', '--quiet'], { allowNonZero: true });
    if (diff.code === 0) return;
    await this.runGit(['commit', '-m', `sync: gc ${deleted.length} blob(s)`]);
    await this.runGit(['push', '-u', 'origin', 'HEAD'], { withCredential: true });
  }

  private assertSafeId(id: string): void {
    if (typeof id !== 'string' || !SAFE_ID_RE.test(id)) {
      throw new GitTransportError(this.msg('sync.git.invalidSnapshotId', { id: JSON.stringify(id) }));
    }
  }

  private snapshotDir(id: string): string {
    return joinFs(this.snapshotsDir(), id);
  }

  private snapshotsDir(): string {
    return joinFs(this.o.workDir, this.relDir(SNAPSHOTS_REL));
  }

  /** 明文最新快照的只读派生视图目录（<workDir>/latest/；配了前缀则在 <subdir>/latest/） */
  private latestDir(): string {
    return joinFs(this.o.workDir, this.relDir(LATEST_REL));
  }

  /** 加密快照密文单文件目录（<workDir>/snapshots-encrypted/；配了前缀则在 <subdir>/ 下） */
  private encryptedSnapshotsDir(): string {
    return joinFs(this.o.workDir, this.relDir(SNAPSHOTS_ENCRYPTED_REL));
  }

  /** 加密快照密文单文件路径（<id>.json） */
  private encryptedSnapshotFile(id: string): string {
    return joinFs(this.encryptedSnapshotsDir(), `${id}.json`);
  }

  /**
   * 读密文单文件快照（解析失败 → null，调用方跳过，不静默失败整体 list）。
   *
   * issue #59：解析失败**必须留下原因**。此前 catch 把一切吞掉，`list()` 再静默 `continue`，
   * 于是「push 报成功 + 远端列表为空 + download 报损坏」这种自相矛盾状态用户无从自查。
   * 现在把原因记进 `readErrors`，由路由层回传（列表里同时给出 currentSnapshotId 的语境）。
   */
  private async readEncryptedSnapshotFile(file: string): Promise<SyncSnapshot | null> {
    try {
      const raw = Buffer.from(await createSnapshotFs().readFile(file)).toString('utf8');
      return deserializeSnapshot(raw);
    } catch (err) {
      this.readErrors.push({ file, reason: this.mask(String((err as Error)?.message ?? err), null) });
      return null;
    }
  }

  /** 读快照目录 manifest.json（结构不合法 → null，调用方跳过） */
  private async readDirManifest(dir: string): Promise<SnapshotDirManifest | null> {
    const fsx: SnapshotFs = createSnapshotFs();
    try {
      const abs = joinFs(dir, SNAPSHOT_MANIFEST_FILE);
      if (!(await fsx.exists(abs))) return null;
      const raw = Buffer.from(await fsx.readFile(abs)).toString('utf8');
      const parsed = parseJsonSafe(raw);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const m = parsed as Record<string, unknown>;
      if (typeof m['id'] !== 'string' || typeof m['createdAt'] !== 'string'
        || m['manifest'] === null || typeof m['manifest'] !== 'object'
        || m['sectionHashes'] === null || typeof m['sectionHashes'] !== 'object') {
        return null;
      }
      return parsed as SnapshotDirManifest;
    } catch {
      return null;
    }
  }
}
