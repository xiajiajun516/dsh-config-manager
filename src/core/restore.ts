/**
 * 离线恢复引擎（M2，criterion m2-restore-restores；设计 §8 / 规范 §27）。
 *
 * 与 rollback.ts 的区别：rollback 是导入失败时的自动补偿（在线，经 HostContext
 * 调 DSH 服务）；本模块是用户主动的「恢复到导入前状态」——纯离线，零 DSH 运行时
 * 依赖（仅 node 内置 + 本项目零依赖工具），直接操作文件系统与官方 dsh plugin CLI：
 *
 *  1. 宿主整文件还原：hostFileBackups（settings.yaml / settings.json / 用户层与
 *     profile 层 cordis.patch.yml）的 blob 写回 $DSH_HOME；快照时不存在、现已出现
 *     的文件删除（restore = 还原到快照那一刻的状态，含移除导入期间新增激活行）；
 *  2. pre-restore 双保险：任何覆盖/删除前，把当前文件复制到
 *     <snapshotDir>/pre-restore/<attemptDir>/（每次执行一个目录，可人工反悔，重跑不覆盖）；
 *  3. 插件撤销：beforePlugins（导入前基线）与当前已装对比 → 导入期间新增的插件
 *     走官方 `dsh plugin --profile <p> remove <pkg>`（runDshPlugin 通道，零新子进程代码）；
 *  4. file 类条目补偿：skills/agentPresets/agentInstructions/pluginFiles/sessions 原文件 blob 写回 /
 *     快照时不存在则删除（与 rollback.ts 语义一致）；
 *  5. credentials：DSH 不回读值 → existed=true 只生成 manualHint，绝不自动改写。
 *
 * settingsNamespace / patchLine 条目由宿主整文件还原覆盖（settings.yaml /
 * cordis.patch.yml）；workspaceRecord 离线无法经 DSH storages 恢复 → 如实提示。
 * 旧快照（无 beforePlugins / hostFileBackups）兼容：缺基线的部分只提示不动作。
 */
import { engineMsg } from './messages-core-domain.ts';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  normalizeDshVersion, normalizeOriginProfile, resolveFileTarget, sectionFileRoot, verifySnapshot,
} from './backup.ts';
import { isForbiddenAbsolutePath, splitRootRef, storedAbsoluteToOsPath } from './plugin-data-registry.ts';
import { isPatchLayerRel } from './patch-layers.ts';
import { expectedSessionRefs, sweepGhostSessions } from './ghost-sweep.ts';
import { zhMsg } from './messages.ts';
import type { MsgFunc } from './messages.ts';
import {
  classifyDshPluginFailure, readInstalled, readInstalledVersion, resolveProfileDir, runDshPlugin,
} from './plugin-cli.ts';
import {
  collectRestoreWalEntries, createRestoreWal, isExternalPluginKind, restoreActionStepId, restoreWalHandlesFromSteps,
} from './restore-wal.ts';
import type { RestoreJournalPort, RestoreWalHandle, RestoreWalSettleStatus } from './restore-wal.ts';

/** 续跑提示：交给 restore()/executeRestorePlan 的两件事（别的都不许自己推断）。 */
export interface RestoreResumeHint {
  /** 已证明「磁盘就是执行后状态」的 step id —— 本轮不重做、也不重新预登记。 */
  skipStepIds: ReadonlySet<string>;
  /** 崩溃那次 journal 里已有的 step（续跑时用来复原句柄：执行完的动作仍要 settle 成 done/attention）。 */
  steps: Readonly<Record<string, { beforeFp: string | null }>>;
}
import { parseJsonSafe } from '../utils/json.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { exportImportBusyMessage, tryAcquireExportLock } from './export-import-lock.ts';
import { isPathInside } from '../utils/paths.ts';
import { isSyncConfigHomeRel } from './sync-config-guard.ts';
import { checkAncestorSymlinks, createTargetSafetyChecker, nearestExistingRealpath } from '../utils/target-safety.ts';
import { atomicCopyFile, atomicWriteFile } from '../utils/atomic-write.ts';
import { assertNotAborted, isIoControlError, withIoTimeout } from '../utils/io-control.ts';
import type { SectionId } from '../schema/types.ts';
import type { HostContext, Snapshot, SnapshotEntry, SnapshotStatus } from './types.ts';

/* ---------------------------------------------------------------- 类型 */

export type RestoreActionKind =
  | 'hostFileRestore'   // 宿主整文件 blob → 写回 $DSH_HOME
  | 'hostFileRemove'    // 快照时不存在、现已出现的宿主文件 → 删除
  | 'pluginRemove'      // 导入期间新增插件 → dsh plugin remove
  | 'pluginInstall'     // 跟远端删插件的反向：快照记录了删过、本机现在缺 → dsh plugin add 装回
  | 'fileRestore'       // file 类条目 blob → 写回原路径
  | 'fileRemove'        // file 类条目快照时不存在 → 删除导入写入的文件
  | 'credentialHint'    // 凭据值不可回读 → 人工补录提示（无自动动作）
  | 'skip';             // 无需动作 / 离线无法处理 / 旧快照缺基线

export interface RestoreAction {
  kind: RestoreActionKind;
  /** 人类可读描述 */
  description: string;
  /** 目标：相对 $DSH_HOME 的 relPath（hostFile/file 类）、相对 osHome 的 relPath、或 `//<绝对路径>` 或插件名 */
  target?: string;
  /** 目标所在的根（缺省 = `'dshHome'`；仅 `pluginData`/`pluginAssets` 的非 `$DSH_HOME` 条目会标 `'osHome'` 或 `'absolute'`） */
  targetRoot?: 'dshHome' | 'osHome' | 'absolute';
  /** hostFileRestore/fileRestore：快照内 blob 相对路径（相对 snapshotDir） */
  blobPath?: string;
  /** pluginRemove / pluginInstall：插件包名 */
  pluginName?: string;
  /** pluginInstall：重装目标（name@version；版本未知时就是裸包名） */
  pluginTarget?: string;
  /** credentialHint：人工提示文本 */
  manualHint?: string;
  /** 附加说明（旧快照缺基线 / 离线无法恢复等） */
  detail?: string;
  /** 该动作是否对应 settings 主文件（settingsPath 解析出的文件） */
  isSettings?: boolean;
  /** P1-8：快照记录的权限位（可选；缺省不强制覆写 mode） */
  mode?: number;
  /** P1-8：快照记录的修改时间 ms（可选；写盘后尽力 utimes 还原） */
  mtimeMs?: number;
}

export interface RestorePlan {
  snapshotId: string;
  createdAt: string;
  sourceZip: string;
  actions: RestoreAction[];
  summary: {
    hostFileRestores: number;
    hostFileRemoves: number;
    pluginRemoves: number;
    pluginInstalls: number;
    fileRestores: number;
    fileRemoves: number;
    credentialHints: number;
    skips: number;
  };
  /** beforePlugins 基线是否可用（undefined=旧快照无基线 → 不计划任何插件卸载） */
  pluginBaselineConfirmed: boolean;
  /**
   * 快照记录的来源 DSH 版本（F-4；**可选**：旧快照没有该字段是常态，此时为 undefined）。
   * 只承载事实，判定与展示在调用方（UI/CLI）；恢复绝不因它而拒绝。
   */
  snapshotDshVersion?: string;
  /**
   * 本机当前 DSH 版本（F-4；**可选**：无法判定时不猜，保持 undefined 且不产出版本告警）。
   * 来源优先级：调用方注入的 `RestoreOptions.currentDshVersion`（宿主权威，桌面端取 installAnchor）
   * → profile 依赖树里实际落盘的 `@deepseek-ai/dsh` 版本（离线 best-effort）。
   */
  currentDshVersion?: string;
}

export interface RestoreOptions {
  /** 快照目录 <snapshotsDir>/<id>/（含 snapshot.json 与 blobs/） */
  snapshotDir: string;
  /** $DSH_HOME（默认 ~/.dsh） */
  homeDir: string;
  /** 系统主目录（默认 os.homedir()；用于还原 pluginData / pluginAssets 的 osHome 与 absolute 根条目） */
  osHomeDir?: string;
  /** 管理的 DSH profile 名（插件卸载走 profiles/<profile>） */
  profile: string;
  /** 覆盖 settings 文件路径（默认探测 $DSH_HOME/settings.yaml → settings.json） */
  settingsPath?: string;
  /**
   * 本机当前 DSH 版本（F-4；**可选**）。宿主知道权威版本（`HostContext.dshVersion`，桌面端是
   * `profileContext.installAnchor` 那份运行时）时应当注入 —— 它优先于离线 best-effort 的
   * profile 依赖树探测。判定只在「与快照记录的值都已知且不同」时产出一条**可见告警动作**，
   * 绝不拒绝恢复（兼容性口径是「打分 + 原因」，不是门禁）。
   */
  currentDshVersion?: string;
  /** 注入式插件卸载器（测试用；缺省走 runDshPlugin 官方通道） */
  pluginUninstaller?: (
    name: string, profileDir: string, profile: string,
  ) => Promise<{ ok: boolean; message?: string }>;
  /**
   * 注入式插件重装器（issue #132 undo；测试用）。缺省走官方 `dsh plugin add <name>@<version>`。
   * 只用于「快照记录过跟删、本机现在缺失」的插件；未记录过的插件绝不重装。
   */
  pluginInstaller?: (
    name: string, target: string, profileDir: string, profile: string,
  ) => Promise<{ ok: boolean; message?: string }>;
  /** 每项动作执行回调（宿主路由埋点：更新 RunRegistry 进度；index/1-based、total=计划动作数、
   * detail=动作描述。dry-run/planRestore 不触发） */
  onAction?: (info: { index: number; total: number; detail: string }) => void;
  /** 消息翻译器（缺省 zh；宿主按 DSH 应用语言注入） */
  msg?: MsgFunc;
  /**
   * Phase 4 统一恢复校验：快照根目录（<snapshotsDir>，<snapshotDir> 的直接父级）。
   *
   * F4-01：planRestore 顶端**无条件**调用 validateSnapshotForRestore。缺省从
   * `path.dirname(path.resolve(snapshotDir))` 推导（不依赖调用方传参）；
   * 显式传入仍优先 —— 宿主把配置的快照根注进来时，跨盘 / 别名布局按注入值走。
   *
   * CORRUPT/INVALID/UNSAFE_PATH/WRONG_ENVIRONMENT 拒绝计划；LEGACY_REQUIRES_CONFIRMATION
   * 沿用既有放行口径（旧快照无 manifest，完整性无从校验，见 snapshotEntries 注释）。
   */
  snapshotsRoot?: string;
  /** Phase 4 恢复校验时校验环境指纹（不匹配 → WRONG_ENVIRONMENT；缺省不校验）。 */
  environmentFingerprint?: string;
  /**
   * Phase 4 恢复确认策略：缺省允许 LEGACY 显式恢复。若调用方要求「非 operation-bound 一律拒绝」，
   * 可传 'requireOperationBound'。
   */
  requireOperationBound?: boolean;
  /**
   * P1-4：**区域级 staging + 写后哈希复核**（缺省 `false` = 逐字节保持旧行为）。
   *
   * 打开后，动盘动作按「区域」分组（区域的判据 = 目标相对路径的第一段，如 `profiles` / `skills` /
   * `cordis.patch.yml`），每组先把 blob 落进 `snapshotDir/staging/<runId>/<area>/` 并**写后复核**
   * sha256；全部通过才进提交阶段，提交后再复核目标内容。
   *
   * 为什么缺省关：staging 会让磁盘占用临时翻倍（每个待恢复文件同时存在「快照 blob + staging 副本」），
   * 小盘机器上「恢复」变成「先把空间用光」比不恢复更坏。观察无回归后再开。
   */
  stagedWrite?: boolean;
  /**
   * 逐动作 WAL（崩溃后可判进度）：传入 journal 上下文（host 的 JournalRunContext 结构上兼容）后，
   * 恢复会在**首个写之前**把全部动盘动作登记为 planned（带 beforeFp），执行完逐项更新 done/attention
   * （带 afterFp）。崩溃后 reconcile 因此能证明「哪些还原了、哪些没动」，而不是整笔不透明。
   * 不传 = 只记 operation intent（旧行为，绝不假装有进度）。
   */
  journal?: RestoreJournalPort;
  /**
   * 续跑提示（crash 后再点一次恢复）：只由 core/restore-resume.ts 的严格判定产出。
   *  - `skipStepIds`：已证明「磁盘就是执行后状态」的动作 —— 本轮不执行、不重登记；
   *  - `steps`：崩溃那次 journal 里已有的 step（执行完的动作仍要 settle 成 done/attention）。
   * 传了它就必须配 journal（否则没有可 settle 的对象）；**绝不重新 preRegister**：
   * 那会把已完成动作的 beforeFp 覆盖成「执行后内容」，崩溃证据全丢。
   */
  resume?: RestoreResumeHint;
  /** P2-7 / F4-11：可选取消信号与单个恢复动作 I/O 超时 ms（缺省不生效） */
  signal?: AbortSignal;
  ioTimeoutMs?: number;
}

/**
 * P1-5：一次恢复的**机读计划**（`<snapshotDir>/restore-plan.json`）。
 *
 * 只记「碰了哪个目标、原来在哪份反悔副本里、写后的内容哈希」——**绝不记文件内容**
 * （敏感目标不落明文）。反向执行只依赖反悔副本，不重读快照 blob。
 *
 * 落点放在快照根而不是 `pre-restore/` 里：后者有「只放 attempt 目录」的既有不变量
 * （restore.test.ts R-03 / crash-injection A-3 都钉着它）。
 */
export interface RestorePlanEntry {
  /** 目标（相对 homeDir / osHomeDir，或 `//<绝对路径>`） */
  target: string;
  /** 目标所在的根（缺省 = `'dshHome'`） */
  targetRoot?: 'dshHome' | 'osHome' | 'absolute';
  /** 当时的动作种类（原始命令用；反向执行不按 kind 分支，只按 preCopy 有无决定） */
  kind: string;
  /** 反悔副本（相对 snapshotDir）；`null` = 本次执行前该目标**不存在**，反向执行应删掉它 */
  preCopy: string | null;
  /** 写后内容 sha256（诊断；不含内容本体；非 staged 模式可能缺省） */
  afterSha?: string;
  /** P1-8：执行前目标文件权限位（仅目标已存在且可读时记录，供 revertRestore 一并还原） */
  priorMode?: number;
  /** P1-8：执行前目标文件修改时间 ms */
  priorMtimeMs?: number;
}

export interface RestorePlanFile {
  version: 1;
  snapshotId: string;
  startedAt: string;
  entries: RestorePlanEntry[];
}

export interface RestoreRevertReport {
  /** 已反向执行的目标（相对 homeDir） */
  restored: string[];
  failed: { item: string; reason: string }[];
}

export interface RestoreReport {
  snapshotId: string;
  /** 已还原/已删除的目标（相对 $DSH_HOME） */
  restored: string[];
  /** 已卸载的插件名 */
  removedPlugins: string[];
  /** 已按 undo 记录装回的插件目标（name@version；issue #132） */
  installedPlugins: string[];
  /** 需人工处理的提示（凭据补录等） */
  manualHints: string[];
  /** 失败清单 */
  failed: { item: string; reason: string }[];
  /** 跳过项（无动作 / 离线无法处理） */
  skipped: string[];
  /**
   * 本次执行真正写入的 pre-restore 反悔副本目录（`<snapshotDir>/pre-restore/<attemptDir>/`）。
   * 每次 restore() 新建一个 attempt 目录（D5）⇒ 崩溃后重跑**不会覆盖**上一次的反悔副本；
   * 没有任何文件需要备份时缺省（不建空目录）。
   */
  preRestoreDir?: string;
  /**
   * 幽灵会话（F5 失效归档清理）：快照记录的 sessions 分区会话在磁盘 sessions 目录
   * 已无任何文件（备份有记录、磁盘无文件）。DSH 官方无归档会话 API，降级本地校验，
   * 仅供报告、需人工在 DSH 确认清理；无会话分区/无幽灵时为缺省或空数组。
   */
  ghostSessions?: string[];
}

export interface SnapshotMeta {
  id: string;
  createdAt: string;
  sourceZip: string;
  status?: SnapshotStatus;
  entryCount: number;
  hostFileBackupCount: number;
  beforePluginCount: number;
  /**
   * 来源档案（originProfile）：拍这份快照的进程所属 profile 名。
   * 旧快照 / 宿主不暴露 profile 时缺省 —— 界面按「未标注」展示，绝不写 'unknown' 占位。
   */
  originProfile?: string;
  /** 置顶标记（P1-⑧）：置顶快照不参与自动保留清理（最多保留 N 个时的淘汰豁免） */
  pinned?: boolean;
}

/* ------------------------------------------------------------ 工具 */

/** 快照目录内读取 snapshot.json（深度保护解析） */
async function loadSnapshot(snapshotDir: string, msg: MsgFunc): Promise<Snapshot> {
  const parsed = parseJsonSafe(await fs.readFile(path.join(snapshotDir, 'snapshot.json'), 'utf8'));
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(msg('restore.snapshotInvalid', { dir: snapshotDir }));
  }
  return parsed as Snapshot;
}

/**
 * `snapshot.entries` 兜底（审计 P3-3）：旧 / 截断 / 手改的 snapshot.json 可能整段缺 entries
 * （或写成非数组），直接 `for…of` 会抛裸 TypeError（`snapshot.entries is not iterable`）。
 *
 * 为什么按空集合而不是拒绝：快照可信度已在计划期按 verdict 过门（CORRUPT/INVALID 拒绝、
 * LEGACY 放行），字段缺失属旧快照常态；同文件 `hostFileBackups ?? []` / `pluginRemovals ?? []`
 * / `expectedSessionRefs(entries ?? [])` 都是这个口径 —— 旧快照诚实跳过，绝不把「字段缺失」
 * 升级成类型错误。
 */
function snapshotEntries(snapshot: Snapshot): SnapshotEntry[] {
  return Array.isArray(snapshot.entries) ? snapshot.entries : [];
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/*
 * 越界防御只有一份实现：`src/utils/paths.ts` 的 `isPathInside`。
 * 这里曾自带 `isWithinHome`（`abs.startsWith(root + sep)`），`verify-recovery.ts` 又逐字复制了一份 ——
 * 四份同义守卫分散在四个模块，其中三份用 `rel.startsWith('..')` 判越界，
 * 会把名字真叫 `..foo` 的兄弟目录误判成逃逸（`path.relative('/a/b','/a/b/..foo') === '..foo'`）。
 */

/** homeDir 内绝对路径（越界抛错） */
export function homeAbs(homeDir: string, relPath: string, msg: MsgFunc): string {
  const abs = path.resolve(homeDir, relPath);
  if (!isPathInside(abs, homeDir)) throw new Error(msg('restore.pathEscape', { path: relPath }));
  return abs;
}

/**
 * home 相对目标 → 绝对路径（越界/非法给 null 而不是抛错）。
 * 供逐动作 WAL 与续跑判定用：这两处都只需要「能不能拿到绝对路径」这一个事实，
 * 判定失败由调用方决定是跳过该动作还是拒绝整笔。
 */
export function resolveRestoreTargetAbs(homeDir: string, target: string): string | null {
  try {
    return homeAbs(homeDir, target, zhMsg);
  } catch {
    return null;
  }
}

/** 快照目录内 blob 绝对路径（防 snapshot.json 里伪造 ../ 越界读） */
export function blobAbs(snapshotDir: string, blobPath: string, msg: MsgFunc): string {
  const abs = path.resolve(snapshotDir, blobPath);
  if (!isPathInside(abs, snapshotDir)) throw new Error(msg('restore.blobPathEscape', { path: blobPath }));
  return abs;
}

/** 绝对路径 → 相对 $DSH_HOME（跨平台归一为 / 分隔；越界返回空串） */
function toRelPath(homeDir: string, abs: string): string {
  if (!isPathInside(abs, homeDir)) return '';
  return path.relative(homeDir, abs).split(path.sep).join('/');
}

/** 计划里会真正落盘 / 删文件的动作（skip / pluginRemove / credentialHint 不碰目标路径） */
const WRITE_TARGET_KINDS: ReadonlySet<RestoreActionKind> = new Set<RestoreActionKind>([
  'hostFileRestore', 'hostFileRemove', 'fileRestore', 'fileRemove',
]);

/** 解析恢复动作的绝对目标路径与真实路径围栏根（支持 dshHome / osHome / absolute 三根）。 */
function resolveActionTarget(
  target: string,
  targetRoot: RestoreAction['targetRoot'],
  homeDir: string,
  osHomeDir: string,
  msg: MsgFunc,
): { abs: string; fenceRoot: string } {
  if (targetRoot === 'osHome') {
    return { abs: homeAbs(osHomeDir, target, msg), fenceRoot: osHomeDir };
  }
  if (targetRoot === 'absolute') {
    const parsed = splitRootRef(target);
    const osPath = parsed?.root === 'absolute' ? storedAbsoluteToOsPath(parsed.rel) : null;
    if (osPath === null) throw new Error(msg('restore.pathEscape', { path: target }));
    const abs = path.resolve(osPath);
    if (isForbiddenAbsolutePath(abs, osHomeDir)) throw new Error(msg('restore.pathEscape', { path: target }));
    return { abs, fenceRoot: path.dirname(abs) };
  }
  return { abs: homeAbs(homeDir, target, msg), fenceRoot: homeDir };
}

/**
 * 计划期目标侧总闸：任一目标不安全就抛错（整笔拒绝）。
 * 字符串越界的目标在计划期已降级为 `skip`（不会走到这里），此处只补真实路径这一层。
 */
function assertPlanTargetsSafe(actions: RestoreAction[], homeDir: string, osHomeDir: string, msg: MsgFunc): void {
  const checkers = new Map<string, (absTarget: string) => string | null>();
  for (const a of actions) {
    if (a.target === undefined || !WRITE_TARGET_KINDS.has(a.kind)) continue;
    const { abs, fenceRoot } = resolveActionTarget(a.target, a.targetRoot, homeDir, osHomeDir, msg);
    let check = checkers.get(fenceRoot);
    if (check === undefined) {
      check = createTargetSafetyChecker(fenceRoot);
      checkers.set(fenceRoot, check);
    }
    const unsafe = check(abs);
    if (unsafe !== null) {
      // 复用既有「路径越界」语义与错误码：planRestore 顶层抛出 ⇒ restore() 一个字节都没写。
      throw new Error(msg('restore.pathEscape', { path: a.target }));
    }
    if (a.targetRoot === 'absolute') {
      // P0-01：absolute 目标的 fenceRoot 为 path.dirname(abs)，必须额外核验所有祖先段的
      // lstat（防符号链接/junction 穿透）与最近存在祖先的 realpath 禁区校验。
      if (checkAncestorSymlinks(abs) !== null) {
        throw new Error(msg('restore.pathEscape', { path: a.target }));
      }
      const nearestReal = nearestExistingRealpath(abs);
      if (nearestReal === null || isForbiddenAbsolutePath(nearestReal, osHomeDir)) {
        throw new Error(msg('restore.pathEscape', { path: a.target }));
      }
    }
  }
}

/** file 类条目的目标绝对路径（复用 backup.ts 的基准目录规则） */
function resolveFileAbs(homeDir: string, osHomeDir: string, adapter: SectionId, ref: string): string {
  return resolveFileTarget({ homeDir, osHomeDir } as unknown as HostContext, adapter, ref);
}

/** settings 文件 relPath：settingsPath 覆盖优先，否则探测 settings.yaml → settings.json */
async function resolveSettingsRelPath(homeDir: string, settingsPath?: string): Promise<string | undefined> {
  if (settingsPath !== undefined && settingsPath !== '') {
    const rel = toRelPath(homeDir, path.resolve(homeDir, settingsPath));
    return rel === '' ? undefined : rel;
  }
  for (const cand of ['settings.yaml', 'settings.json']) {
    if (await fileExists(path.join(homeDir, cand))) return cand;
  }
  return undefined;
}

/** pre-restore attempt 目录名：本地时间 yyyyMMdd-HHmmss-SSS */
function preRestoreStamp(now: Date = new Date()): string {
  const p2 = (n: number): string => String(n).padStart(2, '0');
  return `${String(now.getFullYear())}${p2(now.getMonth() + 1)}${p2(now.getDate())}-`
    + `${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}-`
    + String(now.getMilliseconds()).padStart(3, '0');
}

/**
 * 新建本次执行的 pre-restore 目录（D5）：`<snapshotDir>/pre-restore/<attemptDir>/`。
 *
 * 为什么必须分目录：备份名原来是「seq + relPath」、seq 每次都从 1 重数 ⇒ 崩溃后重跑会把
 * 第一次的「恢复前原文」覆盖成「第一次恢复后的内容」= 反悔副本静默丢失。
 * 同名（同一毫秒内重复调用 / 时钟回拨）时追加 `-1`/`-2`…：靠 `mkdir` 的 EEXIST 判定，
 * **不 pre-stat**（先查后建在并发下会撞车）。
 */
export async function createPreRestoreAttemptDir(preRoot: string): Promise<string> {
  await fs.mkdir(preRoot, { recursive: true });
  const stamp = preRestoreStamp();
  for (let i = 0; ; i += 1) {
    const candidate = path.join(preRoot, i === 0 ? stamp : `${stamp}-${i}`);
    try {
      await fs.mkdir(candidate);
      return candidate;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
}

/**
 * 把当前文件复制到 <snapshotDir>/pre-restore/<attemptDir>/（双保险，命名含序号防碰撞）。
 *
 * `symlink:'reject'`（1b · P0-A 收尾）：目标名虽然是本进程刚生成的序号文件，但 pre-restore 目录
 * 是**唯一还会被写入的快照侧目录**，「预先埋一个同名 symlink」是现实攻击面 —— 缺省 `follow`
 * 会把内容写进链接指向的外部文件，而界面上的反悔副本看起来「已落盘」。
 * 源侧 `absPath` 不在此判据里（要读穿的正是它）：`resolveTarget` 只解析**目的端**。
 */
async function copyToPreRestore(preDir: string, absPath: string, label: string, seq: number): Promise<string> {
  const safe = label.replace(/[\\/:*?"<>|]/g, '_');
  await fs.mkdir(preDir, { recursive: true });
  const dest = path.join(preDir, `${String(seq).padStart(4, '0')}-${safe}`);
  await atomicCopyFile(absPath, dest, { symlink: 'reject' });
  // 返回反悔副本落点：P1-4 的区域级回退要用它把「本次已写成的文件」还原回去。
  return dest;
}

/** 默认插件卸载器：官方 dsh plugin remove 通道 + 失败分类诊断 */
async function defaultPluginUninstaller(
  name: string, profileDir: string, profile: string, msg: MsgFunc,
): Promise<{ ok: boolean; message?: string }> {
  const result = await runDshPlugin(profileDir, profile, ['remove', name]);
  if (result.exitCode === 0) return { ok: true };
  const output = `${result.stderr}\n${result.stdout}`.trim();
  const failure = classifyDshPluginFailure(output);
  if (failure !== null) {
    return { ok: false, message: msg('restore.uninstallFailedCode', { name, code: failure.code, message: failure.message }) };
  }
  const tail = output.split('\n').slice(-8).join('\n') || msg('restore.noOutput');
  return { ok: false, message: msg('restore.uninstallFailedExit', { name, code: String(result.exitCode), tail }) };
}

/**
 * 默认插件重装器（issue #132 undo）：官方 dsh plugin add 通道 + 失败分类诊断。
 *
 * 与卸载器同口径：非 0 退出先归类（已知失败码给准确文案），否则回落到退出码 + 输出尾部。
 * 绝不在这里做版本回退/猜测 —— target 就是快照里记下的 `name@version`。
 */
async function defaultPluginInstaller(
  name: string, target: string, profileDir: string, profile: string, msg: MsgFunc,
): Promise<{ ok: boolean; message?: string }> {
  const result = await runDshPlugin(profileDir, profile, ['add', target]);
  if (result.exitCode === 0) return { ok: true };
  const output = `${result.stderr}\n${result.stdout}`.trim();
  const failure = classifyDshPluginFailure(output);
  if (failure !== null) {
    return { ok: false, message: msg('restore.installFailedCode', { name, code: failure.code, message: failure.message }) };
  }
  const tail = output.split('\n').slice(-8).join('\n') || msg('restore.noOutput');
  return { ok: false, message: msg('restore.installFailedExit', { name, code: String(result.exitCode), tail }) };
}

/* -------------------------------------------------- 统一恢复校验（Phase 4 F8/F9/F25） */

/**
 * 快照恢复前可信校验的 verdict（统一供 Host API / ModelTools / CLI / sync rollback 消费）。
 *
 * - TRUSTED_OPERATION_SNAPSHOT：READY + manifest 完整 + blob hash 匹配 + 有 op/env/owner binding。
 *   可授权自动/推荐回滚。
 * - TRUSTED_MANUAL_LOCAL：READY + 完整校验通过，但无 Phase4 binding（如用户手动/pinned 快照）。
 *   可显式手动恢复，不可作 Phase3 自动 recovery 证据。
 * - LEGACY_REQUIRES_CONFIRMATION：旧快照（无 manifest / 无 readiness）。结构/路径校验通过即可显式确认恢复，
 *   绝不可自动恢复。
 * - INVALID / CORRUPT / UNSAFE_PATH / WRONG_ENVIRONMENT：拒绝。
 */
export type RestoreSnapshotVerdict =
  | 'TRUSTED_OPERATION_SNAPSHOT'
  | 'TRUSTED_MANUAL_LOCAL'
  | 'LEGACY_REQUIRES_CONFIRMATION'
  | 'WRONG_ENVIRONMENT'
  | 'CORRUPT'
  | 'INVALID'
  | 'UNSAFE_PATH';

export interface RestoreSnapshotValidation {
  verdict: RestoreSnapshotVerdict;
  reason?: string;
}

/** 递归检查快照目录内关键文件非 symlink（F25：拒绝 symlink 化 metadata/blob 写穿）。 */
async function assertNoSnapshotSymlink(dir: string, rel: string): Promise<string | null> {
  const p = path.join(dir, rel);
  if (!isPathInside(p, dir)) return engineMsg('core.restore.pathEscaped', { rel });
  try {
    const st = await fs.lstat(p);
    if (st.isSymbolicLink()) return engineMsg('core.restore.symlinkCriticalFile', { rel });
    return null;
  } catch {
    // 缺失由 verify/logic 处理（此处不判缺失）
    return null;
  }
}

/**
 * 统一恢复前校验（供 planRestore 顶端对所有 restore 类型强制调用）：
 * 1. isValidSnapshotId（语法）
 * 2. snapshot.json + manifest 存在、id 匹配（结构）
 * 3. verifySnapshot（磁盘重读：metadataHash + blob hashes + 路径安全）→ CORRUPT
 * 4. symlink 检查（snapshot.json / manifest / blobs）→ UNSAFE_PATH
 * 5. readiness + provenance：
 *    - 无 binding 字段（旧快照）→ LEGACY_REQUIRES_CONFIRMATION
 *    - 有 manifest/READY 但无 op binding → TRUSTED_MANUAL_LOCAL
 *    - 有 READY + manifest + op/env/owner binding → TRUSTED_OPERATION_SNAPSHOT
 * 绝不把「不可证明」当成 trusted。
 */
export async function validateSnapshotForRestore(
  snapshotDir: string,
  snapshotsRoot: string,
  env?: { environmentFingerprint?: string },
): Promise<RestoreSnapshotValidation> {
  const id = path.basename(snapshotDir);
  if (!isValidSnapshotId(id)) return { verdict: 'INVALID', reason: engineMsg('core.restore.invalidSnapshotId') };

  // 目录边界：snapshotDir 必须紧邻 snapshotsRoot 下的一层
  const rel = path.relative(snapshotsRoot, snapshotDir).split(path.sep).join('/');
  if (rel === '' || rel.includes('/') || !isPathInside(snapshotDir, snapshotsRoot)) {
    return { verdict: 'INVALID', reason: engineMsg('core.restore.snapshotDirOutOfBounds') };
  }

  // 关键文件 symlink 检查（F25）
  for (const f of ['snapshot.json', 'manifest.json']) {
    const s = await assertNoSnapshotSymlink(snapshotDir, f);
    if (s !== null) return { verdict: 'UNSAFE_PATH', reason: s };
  }

  // F25（Review C 强化）：快照目录本身 / blobs 目录若为 (junction) symlink → 拒绝。
  // 真实 Windows junction（目录 reparse point）在 lstat 下 isSymbolicLink===true，但 readdir
  // 只列出【外部目标目录】的普通文件（isSymbolicLink=false）——仅查 blob 子项会漏 junction 逃逸
  // （外部内容经 junction 伪装成本快照 blobs，restore 读侧 fs.readFile 会跟随到外部读取面）。
  const selfDirGuard = await assertNoSnapshotSymlink(snapshotDir, '.');
  if (selfDirGuard !== null) return { verdict: 'UNSAFE_PATH', reason: selfDirGuard };
  const blobsDirGuard = await assertNoSnapshotSymlink(snapshotDir, 'blobs');
  if (blobsDirGuard !== null) return { verdict: 'UNSAFE_PATH', reason: blobsDirGuard };

  // F25（Review C）：blob 目录内任何实体若为 symlink → 拒绝（文档声称覆盖 blobs，须与实现一致）。
  // blob symlink 指向外部文件，restore 读侧 fs.readFile 会跟随；即使内容 hash 恰好匹配，也属越界读取面，拒绝更安全。
  const blobsDir = path.join(snapshotDir, 'blobs');
  const blobEntries = await fs.readdir(blobsDir, { withFileTypes: true }).catch(() => [] as Array<{ name: string; isSymbolicLink(): boolean }>);
  for (const be of blobEntries) {
    if (be.isSymbolicLink()) {
      return { verdict: 'UNSAFE_PATH', reason: engineMsg('core.restore.blobSymlink', { name: be.name }) };
    }
  }

  // 旧快照检测：无 manifest.json 且 snapshot.json 无 readiness → LEGACY（结构/路径校验已在上面通过，
  // verifySnapshot 需要 manifest → 旧快照不能走完整 verify，需显式确认后仅做基本一致校验）。
  const manifestExists = await fs.access(path.join(snapshotDir, 'manifest.json')).then(() => true).catch(() => false);
  let snapshot: Snapshot | null = null;
  try {
    snapshot = parseJsonSafe(await fs.readFile(path.join(snapshotDir, 'snapshot.json'), 'utf8')) as Snapshot;
  } catch {
    /* verifySnapshot 已报缺失 */
  }
  if (snapshot === null || typeof snapshot !== 'object') return { verdict: 'CORRUPT', reason: engineMsg('core.restore.snapshotJsonUnparsable') };
  if (!manifestExists && snapshot.readiness === undefined) {
    return { verdict: 'LEGACY_REQUIRES_CONFIRMATION', reason: engineMsg('core.restore.legacyNeedsConfirm') };
  }

  // 结构 + 完整性（磁盘重读，不信任内存）
  const v = await verifySnapshot(snapshotsRoot, id);
  if (!v.ok) return { verdict: 'CORRUPT', reason: v.reason };

  // 环境绑定（WRONG_ENVIRONMENT）
  if (env?.environmentFingerprint && snapshot.readiness === 'READY' && snapshot.environmentFingerprint
    && snapshot.environmentFingerprint !== env.environmentFingerprint) {
    return { verdict: 'WRONG_ENVIRONMENT', reason: engineMsg('core.restore.envFingerprintMismatch') };
  }

  // provenance 分类
  const hasBinding = snapshot.operationId !== undefined || snapshot.environmentFingerprint !== undefined || snapshot.ownerInstanceId !== undefined;
  if (snapshot.readiness === undefined) {
    return { verdict: 'LEGACY_REQUIRES_CONFIRMATION', reason: engineMsg('core.restore.legacyNoReadiness') };
  }
  if (!hasBinding) {
    return { verdict: 'TRUSTED_MANUAL_LOCAL', reason: engineMsg('core.restore.trustedManualLocal') };
  }
  return { verdict: 'TRUSTED_OPERATION_SNAPSHOT', reason: engineMsg('core.restore.trustedOperationSnapshot') };
}


/**
 * 本机 DSH 版本探测用的包名（F-4；离线 best-effort 来源 = profile 依赖树里实际落盘的这份）。
 *
 * 为什么可以离线读它：它是 DSH 自己在 `profiles/<p>/node_modules` 下安装的那份运行时，
 * 「装了什么版本」与「跑的是什么版本」在普通档案里同源（桌面端例外 —— 那份在 app.asar 内，
 * 所以宿主注入的 `currentDshVersion`（installAnchor）优先，见 `resolveDshVersion`）。
 * 读不到一律 null：**不猜版本**，也就不产出「版本不同」的告警。
 */
const DSH_PACKAGE_NAME = '@deepseek-ai/dsh';

/**
 * 生成恢复动作计划（dry-run 预览的唯一入口；零写入）：
 * 读快照 + 探测当前文件/已装插件状态，输出按执行顺序排列的动作清单。
 *
 * F-4：快照记录的来源 DSH 版本与本机版本都已知且**不同**时，末尾追加一条可见告警动作（kind='skip'）
 * 并在 `snapshotDshVersion` / `currentDshVersion` 回传两侧事实；绝不因此拒绝恢复。
 */
export async function planRestore(opts: RestoreOptions): Promise<RestorePlan> {
  const { snapshotDir, homeDir, profile } = opts;
  const osHomeDir = opts.osHomeDir !== undefined && opts.osHomeDir !== '' ? opts.osHomeDir : os.homedir();
  const msg = opts.msg ?? zhMsg;
  // Phase 4 统一恢复校验（F4-01）：**缺省即校验**，不再依赖调用方传 snapshotsRoot。
  // 根从 snapshotDir 推导；两侧一律先 resolve 到同一坐标系 —— 含 `..` 的相对写法不 resolve 会把
  // 根指到兄弟目录，`validateSnapshotForRestore` 的「紧邻下一层」判定随之误拒（restore-integrity-gate
  // 的 IG-03 钉住这条）。显式传入仍优先（宿主注入配置根 / 跨盘别名布局）。
  const snapshotsRoot = opts.snapshotsRoot ?? path.dirname(path.resolve(snapshotDir));
  {
    const val = await validateSnapshotForRestore(snapshotDir, snapshotsRoot, {
      environmentFingerprint: opts.environmentFingerprint,
    });
    const reject = ['INVALID', 'CORRUPT', 'UNSAFE_PATH', 'WRONG_ENVIRONMENT'].includes(val.verdict);
    const rejectNotTrusted = opts.requireOperationBound === true
      && val.verdict !== 'TRUSTED_OPERATION_SNAPSHOT';
    if (reject || rejectNotTrusted) {
      throw new Error(msg('restore.snapshotUntrusted', { verdict: val.verdict, reason: val.reason ?? '' }));
    }
  }
  const snapshot = await loadSnapshot(snapshotDir, msg);
  const settingsRel = await resolveSettingsRelPath(homeDir, opts.settingsPath);
  const actions: RestoreAction[] = [];

  // 1) 宿主整文件还原（hostFileBackups）
  const hostBackups = snapshot.hostFileBackups ?? [];
  for (const backup of hostBackups) {
    let abs: string;
    try {
      abs = homeAbs(homeDir, backup.relPath, msg);
    } catch {
      actions.push({
        kind: 'skip',
        description: msg('restore.hostSkipEscape', { path: backup.relPath }),
        target: backup.relPath,
        detail: msg('restore.hostSkipEscapeDetail'),
      });
      continue;
    }
    if (isSyncConfigHomeRel(backup.relPath)) {
      actions.push({
        kind: 'skip',
        description: msg('restore.sec01Blocked', { path: backup.relPath }),
        target: backup.relPath,
      });
      continue;
    }
    const currentExists = await fileExists(abs);
    if (backup.existed) {
      if (backup.blobPath === '') {
        // unreadable = 拍快照时文件存在但读不出来：本次**只跳过并如实说明**，绝不因为
        // 「快照里没有字节」就把它当成「当时不存在」（那会在恢复时删掉用户真实的文件）。
        actions.push({
          kind: 'skip',
          description: msg(backup.unreadable === true ? 'restore.hostUnreadable' : 'restore.hostNoBlobInfo', { path: backup.relPath }),
          target: backup.relPath,
        });
        continue;
      }
      if (!(await fileExists(blobAbs(snapshotDir, backup.blobPath, msg)))) {
        actions.push({
          kind: 'skip',
          description: msg('restore.hostBlobMissing', { path: backup.relPath }),
          target: backup.relPath,
        });
        continue;
      }
      actions.push({
        kind: 'hostFileRestore',
        description: msg('restore.hostRestore', { path: backup.relPath }),
        target: backup.relPath,
        blobPath: backup.blobPath,
        isSettings: backup.relPath === settingsRel,
        detail: currentExists ? msg('restore.backupBeforeWrite') : msg('restore.writeDirect'),
        ...(backup.mode !== undefined ? { mode: backup.mode } : {}),
        ...(backup.mtimeMs !== undefined ? { mtimeMs: backup.mtimeMs } : {}),
      });
    } else if (currentExists) {
      actions.push({
        kind: 'hostFileRemove',
        description: msg('restore.hostRemove', { path: backup.relPath }),
        target: backup.relPath,
        isSettings: backup.relPath === settingsRel,
        detail: msg('restore.backupBeforeRemove'),
      });
    } else {
      actions.push({
        kind: 'skip',
        description: msg('restore.hostSkipAbsent', { path: backup.relPath }),
        target: backup.relPath,
      });
    }
  }

  // settings 覆盖提示：settingsPath 指定的文件未被快照登记 → 无法整文件还原
  if (settingsRel !== undefined && !hostBackups.some((b) => b.relPath === settingsRel)) {
    actions.push({
      kind: 'skip',
      description: msg('restore.settingsNotBacked', { path: settingsRel }),
      isSettings: true,
      detail: msg('restore.settingsNotBackedDetail'),
    });
  }

  // 2) 插件撤销：beforePlugins 基线 vs 当前已装 → 导入期间新增
  const profileDir = resolveProfileDir(homeDir, profile);
  const baseline = snapshot.beforePlugins;
  if (baseline === undefined) {
    actions.push({
      kind: 'skip',
      description: msg('restore.noBaseline'),
      detail: msg('restore.noBaselineDetail'),
    });
  } else {
    const beforeNames = new Set(baseline.map((p) => p.name));
    const added = Object.keys(readInstalled(profileDir)).filter((name) => !beforeNames.has(name));
    for (const name of added) {
      actions.push({
        kind: 'pluginRemove',
        description: msg('restore.pluginRemove', { name }),
        target: name,
        pluginName: name,
        detail: baseline.length === 0 ? msg('restore.pluginRemoveEmptyBaseline') : undefined,
      });
    }
    if (added.length === 0) {
      actions.push({
        kind: 'skip',
        description: msg('restore.noAddedPlugins'),
      });
    }
  }

  // 2') 插件重装（issue #132 跟远端删插件的反向）：只认快照里**明确记录过**的跟删项。
  //     为什么不按 beforePlugins 反推「缺了就是被删了」：手动卸载/换包也会让基线里的名字消失，
  //     那种情况下重装是替用户改主意。记录过的才装回；现在已存在的直接跳过。
  const recordedRemovals = snapshot.pluginRemovals ?? [];
  if (recordedRemovals.length > 0) {
    const installed = readInstalled(profileDir);
    for (const removal of recordedRemovals) {
      if (Object.hasOwn(installed, removal.name)) {
        actions.push({
          kind: 'skip',
          description: msg('restore.pluginInstallAlreadyPresent', { name: removal.name }),
        });
        continue;
      }
      actions.push({
        kind: 'pluginInstall',
        description: msg('restore.pluginInstall', { name: removal.name, version: removal.version }),
        target: removal.name,
        pluginName: removal.name,
        pluginTarget: removal.target,
      });
    }
  }

  // 3) file 类条目补偿 + credentials 提示（聚合计数供报告）
  let namespaceCount = 0;
  let patchLineCount = 0;
  let workspaceCount = 0;
  let credentialAbsentCount = 0;
  for (const entry of snapshotEntries(snapshot)) {
    switch (entry.kind) {
      case 'file': {
        let rel = '';
        let targetRoot: RestoreAction['targetRoot'];
        let abs = '';
        if (sectionFileRoot(entry.adapter) === 'osHome') {
          const parsed = splitRootRef(entry.ref);
          if (parsed?.root === 'dshHome') {
            rel = toRelPath(homeDir, resolveFileAbs(homeDir, osHomeDir, entry.adapter, entry.ref));
            if (rel !== '') abs = homeAbs(homeDir, rel, msg);
          } else if (parsed?.root === 'absolute') {
            const osPath = storedAbsoluteToOsPath(parsed.rel);
            if (osPath !== null) {
              const resolvedAbs = path.resolve(osPath);
              if (!isForbiddenAbsolutePath(resolvedAbs, osHomeDir)) {
                rel = '//' + parsed.rel;
                targetRoot = 'absolute';
                abs = resolvedAbs;
              }
            }
          } else {
            rel = toRelPath(osHomeDir, resolveFileAbs(homeDir, osHomeDir, entry.adapter, entry.ref));
            if (rel !== '') {
              targetRoot = 'osHome';
              abs = homeAbs(osHomeDir, rel, msg);
            }
          }
        } else {
          rel = toRelPath(homeDir, resolveFileAbs(homeDir, osHomeDir, entry.adapter, entry.ref));
          if (rel !== '') abs = homeAbs(homeDir, rel, msg);
        }
        if (rel === '') {
          actions.push({
            kind: 'skip',
            description: msg('restore.fileSkipEscape', { adapter: entry.adapter, ref: entry.ref }),
            target: entry.ref,
          });
          continue;
        }
        if (targetRoot === undefined && isSyncConfigHomeRel(rel)) {
          actions.push({
            kind: 'skip',
            description: msg('restore.sec01Blocked', { path: rel }),
            target: rel,
          });
          continue;
        }
        const currentExists = await fileExists(abs);
        if (entry.existed && entry.copiedTo) {
          if (!(await fileExists(blobAbs(snapshotDir, entry.copiedTo, msg)))) {
            actions.push({
              kind: 'skip',
              description: msg('restore.fileBlobMissing', { path: rel }),
              target: rel,
            });
            continue;
          }
          actions.push({
            kind: 'fileRestore',
            description: msg('restore.fileRestore', { path: rel, adapter: entry.adapter }),
            target: rel,
            ...(targetRoot !== undefined ? { targetRoot } : {}),
            blobPath: entry.copiedTo,
            detail: currentExists ? msg('restore.backupBeforeWrite') : msg('restore.writeDirect'),
            ...(entry.mode !== undefined ? { mode: entry.mode } : {}),
            ...(entry.mtimeMs !== undefined ? { mtimeMs: entry.mtimeMs } : {}),
          });
        } else if (!entry.existed) {
          if (currentExists) {
            actions.push({
              kind: 'fileRemove',
              description: msg('restore.fileRemove', { path: rel, adapter: entry.adapter }),
              target: rel,
              ...(targetRoot !== undefined ? { targetRoot } : {}),
              detail: msg('restore.backupBeforeRemove'),
            });
          } else {
            actions.push({
              kind: 'skip',
              description: msg('restore.fileSkipAbsent', { path: rel }),
              target: rel,
            });
          }
        } else {
          actions.push({
            kind: 'skip',
            description: msg('restore.fileNoBlobInfo', { path: rel }),
            target: rel,
          });
        }
        break;
      }
      case 'credential':
        if (entry.existed) {
          actions.push({
            kind: 'credentialHint',
            description: msg('restore.credentialHint', { ref: entry.ref }),
            target: entry.ref,
            manualHint: msg('restore.credentialManualHint', { ref: entry.ref }),
          });
        } else {
          credentialAbsentCount += 1;
        }
        break;
      case 'settingsNamespace':
        namespaceCount += 1;
        break;
      case 'patchLine':
        patchLineCount += 1;
        break;
      case 'workspaceRecord':
        workspaceCount += 1;
        break;
      default:
        break;
    }
  }

  // 聚合提示：整文件还原覆盖不了的条目如实说明
  const settingsBacked = hostBackups.some((b) => b.relPath === 'settings.yaml' || b.relPath === 'settings.json');
  // issue #71：patch 行可能落在任一层 —— 只要**任一层**有整文件备份，patchLine 条目就能整文件还原
  const patchBacked = hostBackups.some((b) => isPatchLayerRel(b.relPath) && b.existed);
  if (namespaceCount > 0 && !settingsBacked) {
    actions.push({
      kind: 'skip',
      description: msg('restore.nsAggregate', { count: String(namespaceCount) }),
      detail: msg('restore.nsAggregateDetail'),
    });
  }
  if (patchLineCount > 0 && !patchBacked) {
    actions.push({
      kind: 'skip',
      description: msg('restore.patchAggregate', { count: String(patchLineCount) }),
      detail: msg('restore.patchAggregateDetail'),
    });
  }
  if (workspaceCount > 0) {
    actions.push({
      kind: 'skip',
      description: msg('restore.workspaceAggregate', { count: String(workspaceCount) }),
      detail: msg('restore.workspaceAggregateDetail'),
    });
  }
  if (credentialAbsentCount > 0) {
    actions.push({
      kind: 'skip',
      description: msg('restore.credentialAbsentAggregate', { count: String(credentialAbsentCount) }),
    });
  }

  // F-4：快照来源 DSH 版本 vs 本机当前版本 —— **只在两侧都已知且不同**时给一条可见告警。
  // 三条不得放宽：① 旧快照缺 dshVersion 是常态，绝不因此产生任何告警或拒绝；
  // ② 判不出本机版本时不猜（不产生告警）；③ 只告警、**绝不拒绝恢复**（兼容性口径是「打分 + 原因」）。
  const snapshotDshVersion = normalizeDshVersion(snapshot.dshVersion);
  const currentDshVersion = normalizeDshVersion(opts.currentDshVersion)
    ?? normalizeDshVersion(readInstalledVersion(profileDir, DSH_PACKAGE_NAME));
  if (
    snapshotDshVersion !== undefined
    && currentDshVersion !== undefined
    && snapshotDshVersion !== currentDshVersion
  ) {
    // 追加在**末尾**：既有动作的下标不位移（`snapshot-diff` 按 actions 下标回填变更状态）。
    // kind='skip' 在本计划里就是「不产生写入、只作说明」的信息行（与 noBaseline / settingsNotBacked 同款），
    // 因此既有 UI 无需改动即可把它显示出来（绝不静默）。
    actions.push({
      kind: 'skip',
      description: msg('restore.versionMismatch', { snapshot: snapshotDshVersion, current: currentDshVersion }),
      detail: msg('restore.versionMismatchDetail', { snapshot: snapshotDshVersion, current: currentDshVersion }),
    });
  }

  // D4：目标侧真实路径总闸（junction / 目录 symlink / 目标自身是 symlink）——
  // 任一目标不安全 ⇒ 整笔拒绝（抛错，零写入），绝不逐项跳过。
  assertPlanTargetsSafe(actions, homeDir, osHomeDir, msg);

  return {
    snapshotId: snapshot.id,
    createdAt: snapshot.createdAt,
    sourceZip: snapshot.sourceZip,
    actions,
    summary: summarizeActions(actions),
    pluginBaselineConfirmed: baseline !== undefined,
    ...(snapshotDshVersion !== undefined ? { snapshotDshVersion } : {}),
    ...(currentDshVersion !== undefined ? { currentDshVersion } : {}),
  };
}

function summarizeActions(actions: RestoreAction[]): RestorePlan['summary'] {
  const summary: RestorePlan['summary'] = {
    hostFileRestores: 0, hostFileRemoves: 0, pluginRemoves: 0, pluginInstalls: 0,
    fileRestores: 0, fileRemoves: 0, credentialHints: 0, skips: 0,
  };
  for (const a of actions) {
    switch (a.kind) {
      case 'hostFileRestore': summary.hostFileRestores += 1; break;
      case 'hostFileRemove': summary.hostFileRemoves += 1; break;
      case 'pluginRemove': summary.pluginRemoves += 1; break;
      case 'pluginInstall': summary.pluginInstalls += 1; break;
      case 'fileRestore': summary.fileRestores += 1; break;
      case 'fileRemove': summary.fileRemoves += 1; break;
      case 'credentialHint': summary.credentialHints += 1; break;
      case 'skip': summary.skips += 1; break;
    }
  }
  return summary;
}

/* ------------------------------------------------------------ restore */

/* ---- P1-4 区域级 staging（缺省关；判据与理由见 RestoreOptions.stagedWrite） ---- */

/** 动盘动作的区域键：目标相对路径第一段（`profiles/web/x` → `profiles`；`cordis.patch.yml` → 自身）。 */
function restoreAreaOf(action: RestoreAction): string {
  const first = (action.target ?? '').split('/')[0] ?? '';
  return first === '' ? '.' : first;
}

interface StagedAction {
  area: string;
  /** staging 副本绝对路径（仅还原类有；删除类没有载荷） */
  file?: string;
  /** 期望内容 sha256（写后复核 + 提交后复核共用同一个值） */
  sha?: string;
  /** 该区域 staging 失败 ⇒ 提交阶段这一区域的每个动盘动作都不得写 */
  failed: boolean;
}

/**
 * 逐区域把 blob 落进 staging 并**写后复核** sha256。
 *
 * 区域是失败的隔离单位：某区域 staging 失败只让该区域的动作停在 attention，其余区域照常；
 * 记 `failedAreas` 而不是逐动作重试 —— 同一区域内的文件共享父目录与写入前提，一次失败后再写
 * 相邻文件只会造出「区域内的混合态」，正是 P1-4 要消灭的东西。
 */
async function stageRestoreActions(
  actions: RestoreAction[], snapshotDir: string, msg: MsgFunc,
): Promise<{ byAction: Map<RestoreAction, StagedAction>; root: string }> {
  const root = path.join(snapshotDir, 'staging', `run-${Date.now().toString(36)}-${String(process.pid)}`);
  const byAction = new Map<RestoreAction, StagedAction>();
  const failedAreas = new Set<string>();
  let n = 0;
  for (const action of actions) {
    if (action.target === undefined || !WRITE_TARGET_KINDS.has(action.kind)) continue;
    const area = restoreAreaOf(action);
    if (failedAreas.has(area)) {
      byAction.set(action, { area, failed: true });
      continue;
    }
    if (action.kind === 'hostFileRemove' || action.kind === 'fileRemove') {
      byAction.set(action, { area, failed: false });
      continue;
    }
    if (action.blobPath === undefined || action.blobPath === '') {
      byAction.set(action, { area, failed: true });
      failedAreas.add(area);
      continue;
    }
    try {
      const body = await fs.readFile(blobAbs(snapshotDir, action.blobPath, msg));
      const sha = sha256Hex(body);
      n += 1;
      const dir = path.join(root, `${String(n).padStart(4, '0')}-${area.replace(/[\\/:*?"<>|]/g, '_')}`);
      await fs.mkdir(dir, { recursive: true });
      const staged = path.join(dir, 'payload');
      await fs.writeFile(staged, body);
      // 写后复核：staging 副本本身必须与 blob 逐字节一致，否则提交的就不是快照里的内容。
      if (sha256Hex(await fs.readFile(staged)) !== sha) {
        byAction.set(action, { area, failed: true });
        failedAreas.add(area);
        continue;
      }
      byAction.set(action, { area, file: staged, sha, failed: false });
    } catch {
      byAction.set(action, { area, failed: true });
      failedAreas.add(area);
    }
  }
  return { byAction, root };
}

/** 区域级回退：把该区域**本次已写成**的目标逐个还原（有反悔副本就拷回，本次新建的就删掉）。
 *  返回被回退的绝对目标清单 —— 调用方据此把它们从 `report.restored` 里剔除（回退过的不能算已还原）。 */
async function rollbackStagedArea(
  ledger: Map<string, Array<{ abs: string; preCopy: string | null }>>,
  area: string,
): Promise<string[]> {
  const entries = ledger.get(area);
  if (entries === undefined) return [];
  ledger.delete(area);
  const rolledBack: string[] = [];
  for (const entry of entries.slice().reverse()) {
    try {
      if (entry.preCopy !== null) await atomicCopyFile(entry.preCopy, entry.abs, { symlink: 'reject' });
      else await fs.rm(entry.abs, { force: true });
      rolledBack.push(entry.abs);
    } catch {
      // 单个还原项失败不阻断其余项：区域回退是尽力而为，失败面由报告与 WAL 诚实呈现。
    }
  }
  return rolledBack;
}

/**
 * 执行恢复：按计划顺序 整文件还原 → 插件卸载 → file 补偿，
 * 覆盖/删除前全部先复制到 <snapshotDir>/pre-restore/<attemptDir>/（双保险，每次执行一个新目录），
 * 逐项 try/catch（单项失败不拖垮其余），输出诚实报告。
 */
export async function restore(opts: RestoreOptions): Promise<RestoreReport> {
  // P1-7：恢复与导出 / 导入共用同一把单互斥（判据与理由见 export-import-lock.ts 顶部）。
  // 冲突一律 busy、不排队：排队的恢复会挂在一次可能几分钟的导出后面，HTTP 层先超时，
  // 用户看到的是「超时」而不是「导出正在进行」—— 那比拒绝更难懂。
  const msg = opts.msg ?? zhMsg;
  const lock = tryAcquireExportLock('restore');
  if (!lock.ok) throw new Error(exportImportBusyMessage(msg, 'restore'));
  try {
    return await restoreLocked(opts);
  } finally {
    // 抛错路径同样要放：否则一次失败恢复会把导出永久锁死（本模块的单互斥没有超时回收）。
    lock.release();
  }
}

/** 恢复执行体（持锁后调用）。语义与加锁前的 `restore()` 逐字一致，拆出来只为让锁的边界一目了然。 */
async function restoreLocked(opts: RestoreOptions): Promise<RestoreReport> {
  const plan = await planRestore(opts);
  const { snapshotDir, homeDir, profile } = opts;
  const osHomeDir = opts.osHomeDir !== undefined && opts.osHomeDir !== '' ? opts.osHomeDir : os.homedir();
  const msg = opts.msg ?? zhMsg;
  const preRoot = path.join(snapshotDir, 'pre-restore');
  const profileDir = resolveProfileDir(homeDir, profile);
  const uninstaller = opts.pluginUninstaller
    ?? ((name: string, dir: string, prof: string) => defaultPluginUninstaller(name, dir, prof, msg));
  const installer = opts.pluginInstaller
    ?? ((name: string, target: string, dir: string, prof: string) => defaultPluginInstaller(name, target, dir, prof, msg));

  const report: RestoreReport = {
    snapshotId: plan.snapshotId,
    restored: [],
    removedPlugins: [],
    installedPlugins: [],
    manualHints: [],
    failed: [],
    skipped: [],
  };

  // D5：反悔副本按「本次执行」分目录（pre-restore/<attemptDir>/），惰性创建 ——
  // 计划全是 skip 的恢复不会建空目录（dry-run 连 restore() 都不调，同样零写入）。
  let preDir: string | undefined;
  const preDirOf = async (): Promise<string> => {
    if (preDir === undefined) {
      preDir = await createPreRestoreAttemptDir(preRoot);
      report.preRestoreDir = preDir;
    }
    return preDir;
  };

  // 逐动作 WAL（可判进度，见 restore-wal.ts）：绑定可信快照 → 推进 APPLYING → **首个写之前**
  // 预登记**全部**动盘动作（planned + beforeFp）。预登记而不是边做边记：reconcile 只看 journal 里
  // 存在的 step，只登记「已执行」的那些会把「崩在第 2 步」误判成「全部完成」。
  const wal = createRestoreWal(opts.journal);
  const walByAction = new Map<RestoreAction, RestoreWalHandle | undefined>();
  const resume = opts.resume;
  if (wal !== null) {
    const { mutating, entries } = collectRestoreWalEntries(plan.actions, (a) => walAbsOf(a));
    if (resume === undefined) {
      const bindSnapshot = opts.journal?.bindSnapshot;
      if (bindSnapshot !== undefined) await bindSnapshot(plan.snapshotId);
      const markApplying = opts.journal?.markApplying;
      if (markApplying !== undefined) await markApplying();
      const handles = await wal.preRegister(entries);
      mutating.forEach((a, i) => { walByAction.set(a, handles[i]); });
    } else {
      // 续跑：只复原句柄，**绝不重新 preRegister**（见 RestoreOptions.resume 注释）。
      const handles = restoreWalHandlesFromSteps(entries, resume.steps);
      mutating.forEach((a, i) => { walByAction.set(a, handles[i]); });
    }
  }
  /** 文件类动作的绝对目标（reconcile 直接拿它读盘算指纹）；插件卸载/越界目标 → null（不可指纹）。 */
  function walAbsOf(action: RestoreAction): string | null {
    if (isExternalPluginKind(action.kind) || action.target === undefined) return null;
    try {
      return resolveActionTarget(action.target, action.targetRoot, homeDir, osHomeDir, msg).abs;
    } catch {
      return null;
    }
  }

  let seq = 0;
  // P1-4：staging 缺省关（`opts.stagedWrite !== true` ⇒ staged 为 null，下面的提交路径与非 staged
  // 逐字一致，旧行为不受影响）。打开时先整批 staged + 写后复核，再逐区域提交。
  const staged = opts.stagedWrite === true ? await stageRestoreActions(plan.actions, snapshotDir, msg) : null;
  /** 区域 → 本次已写成的目标（失败回退用；只在 staged 模式记账）。 */
  const areaLedger = new Map<string, Array<{ abs: string; preCopy: string | null }>>();
  /** P1-5：本次恢复的机读计划条目（只记路径与哈希，绝不记内容）。 */
  const runEntries: RestorePlanEntry[] = [];

  /** P1-8：尽力读取目标文件元数据（用于记入 revert 计划）；读不到不阻塞恢复 */
  async function readFileMetaSafe(absPath: string): Promise<{ mode?: number; mtimeMs?: number }> {
    try {
      const st = await fs.stat(absPath);
      if (!st.isFile()) return {};
      return { mode: st.mode & 0o7777, mtimeMs: st.mtimeMs };
    } catch {
      return {};
    }
  }

  /** P1-8：写盘后尽力还原修改时间（毫秒时间戳）；失败不阻断已成功的字节还原 */
  async function applyMtimeSafe(absPath: string, mtimeMs: number | undefined): Promise<void> {
    if (mtimeMs === undefined || !Number.isFinite(mtimeMs)) return;
    try {
      const d = new Date(mtimeMs);
      await fs.utimes(absPath, d, d);
    } catch {
      // 文件系统不支持 / 权限受限时降级跳过，不破坏主数据还原
    }
  }

  /** 还原类动作的提交（staged 时源是 staging 副本并复核内容；非 staged 时源仍是 blob，逐字旧行为）。 */
  async function commitRestoreFile(action: RestoreAction, stagedInfo: StagedAction | undefined): Promise<void> {
    const { abs } = resolveActionTarget(action.target!, action.targetRoot, homeDir, osHomeDir, msg);
    const existsBefore = await fileExists(abs);
    const priorMeta = existsBefore ? await readFileMetaSafe(abs) : {};
    const preCopy = existsBefore
      ? await copyToPreRestore(await preDirOf(), abs, action.target!, ++seq)
      : null;
    const source = stagedInfo?.file ?? blobAbs(snapshotDir, action.blobPath!, msg);
    await atomicCopyFile(source, abs, {
      symlink: 'reject',
      ...(action.mode !== undefined ? { mode: action.mode } : {}),
    });
    // 先记账再复核：复核失败时文件**已经写坏**，回退必须把这一份也算进去。
    if (stagedInfo !== undefined) {
      const list = areaLedger.get(stagedInfo.area) ?? [];
      list.push({ abs, preCopy });
      areaLedger.set(stagedInfo.area, list);
    }
    if (stagedInfo?.sha !== undefined && sha256Hex(await fs.readFile(abs)) !== stagedInfo.sha) {
      throw new Error(msg('restore.writeVerifyMismatch', { path: action.target! }));
    }
    await applyMtimeSafe(abs, action.mtimeMs);
    runEntries.push({
      target: action.target!,
      ...(action.targetRoot !== undefined ? { targetRoot: action.targetRoot } : {}),
      kind: action.kind,
      preCopy: preCopy === null ? null : path.relative(snapshotDir, preCopy),
      ...(stagedInfo?.sha !== undefined ? { afterSha: stagedInfo.sha } : {}),
      ...(priorMeta.mode !== undefined ? { priorMode: priorMeta.mode } : {}),
      ...(priorMeta.mtimeMs !== undefined ? { priorMtimeMs: priorMeta.mtimeMs } : {}),
    });
    report.restored.push(action.target!);
  }

  /** 删除类动作的提交（staged 模式下同样进区域账本，失败时按账本还原）。 */
  async function commitRemoveTarget(action: RestoreAction, stagedInfo: StagedAction | undefined): Promise<void> {
    const { abs } = resolveActionTarget(action.target!, action.targetRoot, homeDir, osHomeDir, msg);
    let preCopy: string | null = null;
    if (await fileExists(abs)) {
      const priorMeta = await readFileMetaSafe(abs);
      preCopy = await copyToPreRestore(await preDirOf(), abs, action.target!, ++seq);
      await fs.rm(abs, { force: true });
      if (stagedInfo !== undefined) {
        const list = areaLedger.get(stagedInfo.area) ?? [];
        list.push({ abs, preCopy });
        areaLedger.set(stagedInfo.area, list);
      }
      runEntries.push({
        target: action.target!,
        ...(action.targetRoot !== undefined ? { targetRoot: action.targetRoot } : {}),
        kind: action.kind,
        preCopy: path.relative(snapshotDir, preCopy),
        ...(priorMeta.mode !== undefined ? { priorMode: priorMeta.mode } : {}),
        ...(priorMeta.mtimeMs !== undefined ? { priorMtimeMs: priorMeta.mtimeMs } : {}),
      });
    }
    report.restored.push(action.target!);
  }

  const total = plan.actions.length;
  // P1-6：执行期复查目标（按根分别持有一份 checker，与计划期 assertPlanTargetsSafe 同口径）。
  const execTargetCheckers = new Map<string, (absTarget: string) => string | null>();
  const execTargetSafetyOf = (fenceRoot: string): ((absTarget: string) => string | null) => {
    let checker = execTargetCheckers.get(fenceRoot);
    if (checker === undefined) {
      checker = createTargetSafetyChecker(fenceRoot);
      execTargetCheckers.set(fenceRoot, checker);
    }
    return checker;
  };
  let actionIndex = 0;
  let ioControlFailure: Error | null = null;
  try {
    for (const action of plan.actions) {
      assertNotAborted(opts.signal, `restore:${action.target ?? action.description}`);
      actionIndex += 1;
      opts.onAction?.({ index: actionIndex, total, detail: action.description });
      if (resume !== undefined && resume.skipStepIds.has(restoreActionStepId(action, walAbsOf(action)))) {
        // 已证明上次就写成了这个动作的终态 —— 重做只会再覆盖一次（对删除类还会误删用户新放回的文件）。
        report.skipped.push(msg('restore.resumedSkip', { description: action.description }));
        continue;
      }
      const walHandle = walByAction.get(action);
      let settleStatus: RestoreWalSettleStatus = 'done';
      let settleMessage: string | null = null;
      // 在 try 之外声明：catch 里的区域回退要按它取区域键（try 内 const 在 catch 里不可见）。
      const stagedInfo = staged?.byAction.get(action);
      try {
        // P1-6 执行期复查：就在写之前判（onAction 回调之后 ⇒ 覆盖「计划已出、尚未写」的整个窗口）。
        // 不安全 ⇒ 抛进下面的 catch：进 report.failed + WAL 记 attention，绝不冒充成功。
        if (action.target !== undefined && WRITE_TARGET_KINDS.has(action.kind)) {
          const { abs, fenceRoot } = resolveActionTarget(action.target, action.targetRoot, homeDir, osHomeDir, msg);
          const unsafeAtExec = execTargetSafetyOf(fenceRoot)(abs);
          if (unsafeAtExec !== null) {
            throw new Error(msg('restore.targetUnsafeAtExec', { path: action.target, code: unsafeAtExec }));
          }
        }
        // P1-4：该动作所属区域 staging 失败 ⇒ 一个字节都不写（不是逐项重试）。
        if (stagedInfo?.failed === true) {
          throw new Error(msg('restore.stageFailed', { path: action.target ?? action.description }));
        }
        const opLabel = `restore:${action.target ?? action.pluginName ?? action.kind}`;
        switch (action.kind) {
          case 'hostFileRestore':
          case 'fileRestore': {
            // 流式拷贝（t46）：源 → 目标经 copyFile，**不经内存中转**（大 blob 会与快照载荷叠加成双份驻留）。
            // 源：staged 模式是已复核的 staging 副本；非 staged 模式是快照 blob（旧行为逐字不变）。
            // `symlink:'reject'` 只挡目标自身是链接那一半；中间目录与「计划后替换」由 P1-6 的执行期复查负责。
            await withIoTimeout(commitRestoreFile(action, stagedInfo), opts.ioTimeoutMs, opLabel, opts.signal);
            break;
          }
          case 'hostFileRemove':
          case 'fileRemove': {
            await withIoTimeout(commitRemoveTarget(action, stagedInfo), opts.ioTimeoutMs, opLabel, opts.signal);
            break;
          }
          case 'pluginRemove': {
            const result = await withIoTimeout(uninstaller(action.pluginName!, profileDir, profile), opts.ioTimeoutMs, opLabel, opts.signal);
            if (result.ok) {
              report.removedPlugins.push(action.pluginName!);
            } else {
              const reason = result.message ?? msg('restore.pluginRemoveFailed');
              report.failed.push({ item: `plugin:${action.pluginName}`, reason });
              // 外部副作用没做成 → 记 attention（绝不记 done：reconcile 对 external step 本就保守）
              settleStatus = 'attention';
              settleMessage = reason;
            }
            break;
          }
          case 'pluginInstall': {
            const target = action.pluginTarget ?? action.pluginName!;
            const result = await withIoTimeout(installer(action.pluginName!, target, profileDir, profile), opts.ioTimeoutMs, opLabel, opts.signal);
            if (result.ok) {
              report.installedPlugins.push(target);
            } else {
              const reason = result.message ?? msg('restore.pluginInstallFailed');
              report.failed.push({ item: `plugin:${action.pluginName}`, reason });
              // 同卸载分支：外部副作用没做成 → attention（绝不记 done）
              settleStatus = 'attention';
              settleMessage = reason;
            }
            break;
          }
          case 'credentialHint':
            report.manualHints.push(action.manualHint ?? action.description);
            break;
          case 'skip':
            report.skipped.push(action.description);
            break;
          default:
            report.skipped.push(msg('restore.unknownAction', { kind: String(action.kind), description: action.description }));
        }
      } catch (err) {
        if (isIoControlError(err)) ioControlFailure = err;
        const reason = err instanceof Error ? err.message : String(err);
        report.failed.push({ item: action.target ?? action.pluginName ?? action.description, reason });
        settleStatus = 'attention';
        settleMessage = reason;
        // P1-4：staged 模式下该动作失败 ⇒ **整个区域**整体回退（已写成的按账本还原，新建的删掉），
        // 不留「同一区域里一半新一半旧」的混合态；其余区域继续执行。
        if (staged !== null && stagedInfo !== undefined) {
          const rolledBack = await rollbackStagedArea(areaLedger, stagedInfo.area);
          if (rolledBack.length > 0) {
            // 回退过的目标不能再算「已还原」—— 报告要说真话（否则用户以为区域内文件都回去了）。
            const gone = new Set(rolledBack.map((abs) => path.resolve(abs)));
            report.restored = report.restored.filter((rel) => !gone.has(path.resolve(homeDir, rel)));
          }
        }
      }
      // WAL 终态与导入引擎同口径：持久化失败向上抛（fail-closed），绝不静默丢进度。
      if (wal !== null && walHandle !== undefined) await wal.settle(walHandle, settleStatus, settleMessage);
      if (ioControlFailure !== null) throw ioControlFailure;
    }

    // F5 幽灵会话校验（file 类会话条目写回后）：快照记录的会话清单 vs 磁盘 sessions 目录
    // 实际文件，报告失效归档（备份有记录、磁盘无文件）。DSH 无归档会话 API，仅报告不
    // 自动清理；校验失败不拖垮已完成的恢复动作，如实记入 failed。
    try {
      const ghostSessions = await sweepRestoredSessions(snapshotDir, homeDir, msg);
      report.ghostSessions = ghostSessions;
      if (ghostSessions.length > 0) {
        report.skipped.push(
          msg('restore.ghostSweepSummary', { count: String(ghostSessions.length), keys: ghostSessions.join(', ') }),
        );
      }
    } catch (err) {
      report.failed.push({ item: 'ghost-sweep', reason: err instanceof Error ? err.message : String(err) });
    }

    // P1-5：把本次恢复的机读计划落盘（供 revertRestore 一键反向执行）。写在 staging 清理之前 ——
    // plan 只引用反悔副本，不依赖 staging。失败不阻断恢复本身（计划缺失只会让「一键回退」退回手工）。
    if (runEntries.length > 0) {
      const planPath = path.join(snapshotDir, 'restore-plan.json');
      try {
        const planFile: RestorePlanFile = {
          version: 1,
          snapshotId: plan.snapshotId,
          startedAt: new Date().toISOString(),
          entries: runEntries,
        };
        await atomicWriteFile(planPath, JSON.stringify(planFile, null, 2));
      } catch (err) {
        report.failed.push({ item: 'revert-plan', reason: err instanceof Error ? err.message : String(err) });
      }
    }
  } finally {
    // P1-4：staging 副本用完即清（**绝不留在快照目录里**：它按定义是整份载荷的副本，留着等于
    // 让快照无声变大；清理失败只告警，不影响已经写成的恢复结果）。
    if (staged !== null) {
      try {
        await fs.rm(staged.root, { recursive: true, force: true });
        // 顺手收掉空的 `<snapshotDir>/staging`（rmdir 只吃空目录：并发另一次恢复在用同名父目录时自然失败）。
        await fs.rmdir(path.dirname(staged.root));
      } catch {
        // 父目录非空（并发 run）不是错误；staging 副本本身已删。
      }
    }
  }

  return report;
}

/* ------------------------------------------------------------ 幽灵会话（F5） */

/**
 * 磁盘 sessions 目录实际相对路径清单（相对 <homeDir>/sessions；**只有 ENOENT** 视为空）。
 * 用 node fs 递归列举（离线引擎不依赖 HostContext），分隔符由 sessionKeyOf 归一。
 *
 * 「读不到」≠「没有」（AGENTS.md 文件类分区条；同 listSnapshots 的 EACCES/ENOTDIR 处理）：
 * EACCES / EPERM / ENOTDIR（sessions 被普通文件占住）若也降级成空集合，幽灵判定会把快照里
 * **每一个**期望会话都报成「备份有记录、磁盘无文件，需人工清理」（审计 P3-4）。
 * 故只在 ENOENT（确实没有会话分区）时返回空；其余错误原样上抛，由调用方记入 failed
 * —— 报告成「未知」，绝不断言磁盘上没有这些会话。
 */
async function listSessionEntries(homeDir: string): Promise<string[]> {
  const base = path.join(homeDir, 'sessions');
  try {
    return await fs.readdir(base, { recursive: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

/**
 * 幽灵会话本地校验（F5 降级方案）：
 * 快照记录的 sessions 分区 file 条目（existed=true，恢复后应存在）与磁盘
 * <homeDir>/sessions 实际条目对比，返回「备份有记录、磁盘无文件」的失效会话键。
 * DSH 官方无归档会话 API（core/types.ts 未暴露 archivedSessionIds/unarchive），
 * 故不清理 DSH 归档列表，仅报告供人工确认。
 */
async function sweepRestoredSessions(snapshotDir: string, homeDir: string, msg: MsgFunc): Promise<string[]> {
  const snapshot = await loadSnapshot(snapshotDir, msg);
  const expected = expectedSessionRefs(snapshotEntries(snapshot));
  if (expected.length === 0) return [];
  return sweepGhostSessions(expected, await listSessionEntries(homeDir));
}

/* ------------------------------------------------------------ listSnapshots */

/**
 * 扫描快照根目录下每个子目录的 snapshot.json，返回按 createdAt 倒序的元信息。
 * 目录缺失/条目损坏自动跳过（不阻断其他快照）。
 *
 * **「读不到」与「没有」必须分清**（验收 F2）：目录不存在（ENOENT）→ 空列表是正确结论；
 * EACCES / EPERM / ENOTDIR（路径被普通文件占住）等一律不算「没有快照」，
 * 经可选 out.unreadable 回传由调用方如实展示（默认不传 → 与改造前返回值一致）。
 */
export async function listSnapshots(
  dir: string,
  out?: { unreadable?: string },
): Promise<SnapshotMeta[]> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    // 「读不到」≠「没有」（验收 F2）：只有 ENOENT 才叫「目录确实不存在」；
    // 其余（EACCES / EPERM / ENOTDIR…）经 out.unreadable 回传，由调用方如实展示。
    const code = (error as { code?: string }).code;
    if (code !== 'ENOENT' && out !== undefined) {
      out.unreadable = engineMsg('core.restore.snapshotDirUnreadable', { code: String(code ?? 'unknown'), dir });
    }
    return [];
  }
  const metas: SnapshotMeta[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const parsed = parseJsonSafe(await fs.readFile(path.join(dir, entry.name, 'snapshot.json'), 'utf8'));
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const snapshot = parsed as Snapshot;
      if (typeof snapshot.id !== 'string' || snapshot.id === '') continue;
      // 来源档案：旧快照没有该字段是常态 → 缺省（不写占位值，列表照常可读）。
      const originProfile = normalizeOriginProfile(snapshot.originProfile);
      metas.push({
        id: snapshot.id,
        createdAt: snapshot.createdAt,
        sourceZip: snapshot.sourceZip,
        status: snapshot.status,
        entryCount: snapshot.entries?.length ?? 0,
        hostFileBackupCount: snapshot.hostFileBackups?.length ?? 0,
        beforePluginCount: snapshot.beforePlugins?.length ?? 0,
        ...(originProfile !== undefined ? { originProfile } : {}),
        pinned: snapshot.pinned === true,
      });
    } catch {
      // 损坏 / 非快照目录：跳过
    }
  }
  metas.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  return metas;
}

/* ------------------------------------------------------------ 快照管理（P1-⑧） */

/** 快照 id 安全校验（防路径穿越）：字母数字 + - _ .，长度 1-80。 */
export function isValidSnapshotId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(id);
}

/** 删除单个快照（手动删除；P1-⑧）。只接受合法 id（防穿越），目标是快照根下的 <id>/ 目录。
 *  不存在视为成功（幂等）。返回是否实际删除。 */
export async function deleteSnapshot(snapshotsDir: string, id: string): Promise<boolean> {
  if (!isValidSnapshotId(id)) {
    throw new Error(engineMsg('core.restore.illegalSnapshotId', { id: JSON.stringify(id) }));
  }
  const target = path.join(snapshotsDir, id);
  if (!target.startsWith(path.resolve(snapshotsDir) + path.sep)) {
    throw new Error(engineMsg('core.restore.snapshotPathEscaped', { id }));
  }
  try {
    await fs.stat(target);
  } catch {
    return false; // 不存在 → 幂等成功
  }
  await fs.rm(target, { recursive: true, force: true });
  return true;
}

/** 切换置顶状态（P1-⑧）：置顶快照豁免自动保留清理。重写 <dir>/<id>/snapshot.json 的 pinned 字段。
 *  只接受合法 id；快照不存在抛错。 */
export async function setSnapshotPinned(snapshotsDir: string, id: string, pinned: boolean): Promise<boolean> {
  if (!isValidSnapshotId(id)) {
    throw new Error(engineMsg('core.restore.illegalSnapshotId', { id: JSON.stringify(id) }));
  }
  const file = path.join(snapshotsDir, id, 'snapshot.json');
  const resolvedRoot = path.resolve(snapshotsDir) + path.sep;
  if (!file.startsWith(resolvedRoot)) {
    throw new Error(engineMsg('core.restore.snapshotPathEscaped', { id }));
  }
  const snapshot = parseJsonSafe(await fs.readFile(file, 'utf8')) as Snapshot;
  snapshot.pinned = pinned;
  await atomicWriteFile(file, JSON.stringify(snapshot, null, 2));
  return pinned;
}

/* ------------------------------------------------------------ P1-5 反向执行 */

/**
 * 误恢复一键回退（P1-5）：按 `<snapshotDir>/restore-plan.json` **反向**执行上一次恢复。
 *
 * 三条边界：
 *  1. 只依赖反悔副本（`pre-restore/<attempt>/NNNN-*`），**不重读快照 blob** —— 快照可能已被
 *     后续清理或改写，能证明「原来是什么」的只有当时那几份副本；
 *  2. `preCopy === null` 表示「本次执行前目标不存在」⇒ 反向执行就是删掉它（不是拷回空内容）；
 *  3. 目标仍走 `homeAbs` 字符串围栏 + `atomicCopyFile(...,{symlink:'reject'})`：计划文件本身
 *     是可被手改的本地文件，不得成为写穿 home 的入口。
 *
 * 与 `restore()` 共用同一把单互斥（P1-7）：回退同样是写盘，不能与导出/恢复并发。
 */
export async function revertRestore(opts: {
  snapshotDir: string;
  homeDir: string;
  osHomeDir?: string;
  /** 保留字段：与 RestoreOptions 同形，反向执行本身不需要 profile。 */
  profile?: string;
  msg?: MsgFunc;
}): Promise<RestoreRevertReport> {
  const msg = opts.msg ?? zhMsg;
  const osHomeDir = opts.osHomeDir !== undefined && opts.osHomeDir !== '' ? opts.osHomeDir : os.homedir();
  const planPath = path.join(opts.snapshotDir, 'restore-plan.json');
  const report: RestoreRevertReport = { restored: [], failed: [] };

  let raw: string;
  try {
    raw = await fs.readFile(planPath, 'utf8');
  } catch {
    throw new Error(msg('restore.snapshotInvalid', { dir: planPath }));
  }
  const parsed = parseJsonSafe(raw) as RestorePlanFile | null;
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.entries)) {
    throw new Error(msg('restore.snapshotInvalid', { dir: planPath }));
  }

  const lock = tryAcquireExportLock('restore');
  if (!lock.ok) throw new Error(exportImportBusyMessage(msg, 'restore'));
  try {
    // 逆序：同一目标被多次触碰时，恢复到**最早那次**之前的状态。
    for (const entry of parsed.entries.slice().reverse()) {
      try {
        const { abs } = resolveActionTarget(entry.target, entry.targetRoot, opts.homeDir, osHomeDir, msg);
        if (entry.preCopy === null) {
          await fs.rm(abs, { force: true });
        } else {
          const src = path.resolve(opts.snapshotDir, entry.preCopy);
          if (!isPathInside(src, opts.snapshotDir)) {
            throw new Error(msg('restore.pathEscape', { path: entry.preCopy }));
          }
          await atomicCopyFile(src, abs, {
            symlink: 'reject',
            ...(entry.priorMode !== undefined ? { mode: entry.priorMode } : {}),
          });
          if (entry.priorMtimeMs !== undefined && Number.isFinite(entry.priorMtimeMs)) {
            try {
              const d = new Date(entry.priorMtimeMs);
              await fs.utimes(abs, d, d);
            } catch {
              // best-effort：mtime 还原失败不破坏已恢复的文件内容
            }
          }
        }
        report.restored.push(entry.target);
      } catch (err) {
        report.failed.push({ item: entry.target, reason: err instanceof Error ? err.message : String(err) });
      }
    }
  } finally {
    lock.release();
  }
  return report;
}
