/**
 * `SessionStoreFacade` 的宿主实现：会话列举 / 归位 / 父子关系 / 子会话 fork。
 *
 * 为什么单独成模块：这是 index.ts 里最大的一块门面（686 行），而它对外只有「端口 +
 * 惰取宿主服务」两件事 —— 服务一律经 `readService(ctx, name)` 读（绝不属性访问，见
 * 下面 fork 那段注释里的事故记录），因此宿主依赖可以收成一个 `ServiceGetter` 结构端口，
 * 本模块不 import 任何 DSH 运行时包（宿主依赖只经 `ServiceGetter` 端口进来）。搬出组合根是
 * 为了体量棘轮（宿主入口只留装配）；方法体与注释**一字未改**。
 *
 * 对外面：`src/index.ts` 仍 `export { DshSessionStoreFacade }`，既有调用方（含
 * `src/index.facade.test.ts`）的 import 路径不变 —— 拆分不改契约。
 *
 * 边界：只依赖 node 内置 + core/types + core/host-* + utils（无 DSH 运行时、无 client/ui）。
 */
import fs from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

import { readService, type ServiceGetter } from '../../core/host-service.ts'
import {
  ANCESTOR_LOOKUP_MAX_DEPTH, PARENT_RELATIONS_CACHE_TTL_MS, SESSION_STORE_PURPOSE_KEY,
  WORKSPACE_ATTACH_ATTEMPTS, WORKSPACE_ATTACH_DIAGNOSTIC_REL, WORKSPACE_ATTACH_FAILED_ERROR_CODE,
  WORKSPACE_ATTACH_RETRY_DELAY_MS,
  foldWorkspacePath, normalizeListedSession, recordHasMember, resolveWorkspacePath, sessionPersistenceShapeOf,
  workspaceAttachFailureChildId, workspaceAttachWarningOf, workspaceRecordIdOf,
  type AttachAttempt, type ListedSessionView, type ListedSessions, type SessionCwdLookup,
  type SessionForkController, type SessionListService,
  type SessionStorePurpose, type WorkspaceAttachFailure,
  type WorkspaceAttachOutcome, type WorkspaceRegistryLike,
} from '../../core/host-session-shapes.ts'
import { zhMsg, type MsgFunc } from '../../core/messages.ts'
import type { SessionMoveResult, SessionParentRelation, SessionRewriteResult, SessionStoreFacade } from '../../core/types.ts'
import { createLogger, type Logger } from '../../utils/logger.ts'
import { errorMessage, isRecord } from '../../utils/guards.ts'
import { isSameOrChild } from '../../utils/paths.ts'
import { PROJECT_KEY_RE, readLogCwdFromBytes, rewriteSessionLogDir } from '../../utils/session-log.ts'
import { createTtlAsyncCache } from '../../utils/ttl-cache.ts'
export class DshSessionStoreFacade implements SessionStoreFacade {
  private readonly ctx: ServiceGetter
  /** DSH 缺省会话根（配置改过时只影响快路径命中率，慢路径仍正确） */
  private readonly root: string
  /**
   * 插件数据根（`<DSH_HOME>/dsh-config-manager`）—— **只**用于归位失败的诊断落盘。
   * 权威状态仍在 DSH（工作区注册表 / 会话存储），这里绝不旁路写任何 DSH 数据。
   */
  private readonly dataDir: string
  /**
   * 父子关系的短 TTL 缓存（见 `PARENT_RELATIONS_CACHE_TTL_MS`；同 key 并发合并成一次列举）。
   * F-1 后**只缓存成功结果**：列举失败/形状识别失败会让 `parentRelations()` 抛错，
   * 而 ttl-cache 的语义是「失败不缓存」→ 下一次调用立刻重试（行为见 utils/ttl-cache.ts）。
   */
  private readonly parentRelationsCache = createTtlAsyncCache<Map<string, SessionParentRelation>>({
    ttlMs: PARENT_RELATIONS_CACHE_TTL_MS,
  })
  /**
   * 宿主日志（F-1）：会话存储的形状异常/列举异常必须**响亮**（绝不退化成空结果），
   * 缺省不注入时用一个只输出 warn/error 的本地记录器（测试构造三参即可，行为不变）。
   */
  private readonly log: Logger
  /** 文案翻译器（F-1 的形状异常诊断走字典，禁止硬编码用户可见字符串） */
  private readonly msgFunc: MsgFunc
  /**
   * 目录规范化（t10）：工作区归位第 ③ 档的**回落**比较用。
   *
   * 缺省 = `node:fs/promises` 的 `realpath`（与 DSH 的 `realpathNormalize` 同一套系统调用）；
   * 可注入是为了让「大小写/短名/分隔符不同」这条判定能被**确定性**单测覆盖（不依赖真实盘符/短名）。
   */
  private readonly realpath: (path: string) => Promise<string>

  constructor(ctx: ServiceGetter, homeDir: string, msg: MsgFunc = zhMsg, log?: Logger, realpath?: (path: string) => Promise<string>) {
    this.ctx = ctx
    this.root = join(homeDir, 'sessions')
    this.dataDir = join(homeDir, 'dsh-config-manager')
    this.log = log ?? createLogger({ level: 'warn' })
    this.msgFunc = msg
    this.realpath = realpath ?? (async (value: string): Promise<string> => await fs.realpath(value))
  }

  /**
   * 回退到稳定边界的**子会话**（S3：工作区 + 会话回滚）。
   *
   * 走 **DSH 自己的 fork 路径**：`ctx.get('sessionController').fork({ sessionId, atSeq })`
   * （宿主 `SessionController.fork` → `SessionCommandController.fork`；惰取服务，**绝不**属性访问
   * `ctx.sessionController` —— 未声明 inject 时属性访问会抛错并致宿主启动崩溃）。
   *
   * 为什么**必须**走它、而不能直接调底层 `SessionStore.fork`（真机 2026-10-12 定案）：
   *  · 官方路径用 `ctx.agents.create(...)` 建子会话 ⇒ 子会话有 agent、**会落盘**、id 是 uuid；
   *    它**会尝试**挂回工作区，但只按「成员/血缘」两档解析（见 `attachChildToParentWorkspace` 的
   *    事实锁定）——解析不到就**不归位**；
   *  · 底层 `SessionStore.fork` 只在内存 store 里造一条会话记录（id 还是进程内计数 `session-1`），
   *    没有 agent、没有持久化 ⇒ 用户回退后想继续对话时，宿主 `resolve → resume →
   *    sessionQuery.observeSession` 在磁盘上找不到它，界面直接报
   *    `resume failed for session "session-1": SessionPersistenceNotFoundError`（用户截图 2026-10-12）。
   *
   * 契约：**任何异常与任何形状不符都收成 `{ error }`**，调用方必须如实结构化降级
   * （`fork-failed` 等），绝不静默假装成功。
   *
   * **唯一的例外（t16）：官方 fork 的 attach 失败不算 fork 失败。** 那时 `SessionCommandController.fork`
   * 已经建好子会话（uuid + 落盘），只是 `workspace.attachSession` 抛了错 —— 它把整件事报成
   * `session/workspace-attach-failed`（细节带 childId）。旧实现把它整体收成 `{ error }` ⇒ 引擎报
   * fork-failed ⇒ 用户看到「回退失败」，而磁盘上却多出一条「未分组」的子会话。现在：
   * 从错误里**按 DSH 客户端同款字段**取回 childId（见 workspaceAttachFailureChildId），
   * 取到 ⇒ 不再报失败，改由 attachChildToParentWorkspace 兜底归位；取不到 ⇒ 保持现状报失败。
   *
   * 工作区归位：官方能解析到工作区时它已经写过（本方法只复核）；解析不到（官方缺同目录档）才由
   * attachChildToParentWorkspace 兜底写。**归位失败一定带具体理由**：日志留痕 + warning 串
   * 形如 `workspace-attach-failed:<reason>`（core 落成 `rollback.guidance.sessionNotAttached` 如实上屏）。
   */
  async forkSession(sessionId: string, boundarySeq: number): Promise<{ childSessionId: string; warning?: string } | { error: string }> {
    let childId: string | undefined
    try {
      const controller = readService<SessionForkController>(this.ctx, 'sessionController')
      const fork = controller?.fork
      if (typeof fork !== 'function') return { error: 'session-controller-unavailable' }
      const child = await fork.call(controller, { sessionId, atSeq: boundarySeq })
      const id = child !== null && typeof child === 'object' ? (child as { sessionId?: unknown }).sessionId : undefined
      if (typeof id !== 'string' || id === '') return { error: 'fork-returned-no-id' }
      childId = id
    } catch (error) {
      // t16：官方 fork 在 attach 失败时抛 session/workspace-attach-failed —— 子会话**已经建好**，
      // 只是没归位。把它整体报成 fork-failed 会让用户以为回退失败，而盘上多出一条「未分组」的子会话。
      // 字段名按 DSH 自己的客户端同款姿势取（见 workspaceAttachFailureChildId 的注释），**不猜**。
      const recovered = workspaceAttachFailureChildId(error)
      if (recovered === undefined) return { error: errorMessage(error) }
      this.log.warn(
        'rewind: fork reported ' + WORKSPACE_ATTACH_FAILED_ERROR_CODE + '; keeping child session ' + recovered
        + ' (the session was created, only the workspace attach failed)',
      )
      childId = recovered
    }
    // 工作区归位：官方已归位 → 只复核；官方没归位（或 attach 抛错被上面救回）→ 本兜底写；写后一律复核。
    //
    // 失败要重试（真机 2026-10-17）：fork 返回时子会话刚建好，DSH 侧的索引/持久化列举可能还没就绪，
    // 属**时序性**失败；三档判定与 attach 本身幂等，重试零副作用。不重试的代价是子会话永久停在
    // 侧栏「未分组」（用户 2026-10-11 起的反馈）。
    let outcome = await this.attachChildToParentWorkspace(sessionId, childId)
    for (let attempt = 1; attempt < WORKSPACE_ATTACH_ATTEMPTS && !outcome.ok; attempt += 1) {
      await new Promise<void>((resolve) => { setTimeout(resolve, WORKSPACE_ATTACH_RETRY_DELAY_MS) })
      outcome = await this.attachChildToParentWorkspace(sessionId, childId)
    }
    if (outcome.ok) {
      this.log.info(
        'rewind: child session filed into workspace: ' + childId + ' (' + outcome.reason + (outcome.workspaceId !== undefined ? ' ' + outcome.workspaceId : '') + ')',
      )
      return { childSessionId: childId }
    }
    // 归位失败**带具体理由**（绝不静默）：日志留痕 + warning 串交给调用方如实上屏。
    //
    // 桌面版 DSH 拿不到宿主 stdout ⇒ 只有理由码还不够排查「为什么进未分组」，故再落一行诊断。
    await this.recordAttachDiagnostic({ parentId: sessionId, childId, outcome })
    const warning = workspaceAttachWarningOf(outcome)
    return warning === undefined ? { childSessionId: childId } : { childSessionId: childId, warning }
  }

  /**
   * 把 fork 出来的子会话挂回**原会话所属工作区**（只读匹配 + 官方写 + 复核）。
   *
   * 三档判定，每一档都只相信 DSH 自己的成员语义（真正的成员判据是
   * “子会话 header 的 canonical cwd === 工作区 path”，`attachSession` 落盘前会再复核一次）：
   *  ① **直接命中**：某工作区的 `sessionIds` 含原会话 —— 与 DSH `forkWorkspace` 第一档同口径；
   *  ② **血缘**：原会话是子代理会话时，它的**祖先**才在某个工作区里 —— DSH `forkWorkspace`
   *     对 `origin === 'subagent'` 正是沿 `parentSession` 链上溯（有环保护 + 深度上限）；
   *  ③ **同目录**：子会话 header 的 cwd 与某工作区的 `path` 指向**同一个目录** —— 这正是 DSH 的成员判据本身。
   *     目录同一性**由 DSH 判定**：优先 `workspaceRegistry.resolveByPath(cwd)`（异步、按注册表同一套
   *     realpath 规范化、目录不存在直接在 realpath 阶段拒绝）；拿不到该方法才回落「双端 realpath +
   *     win32 大小写折叠」。**绝不**用未归一化的裸字符串比较 —— 真机 2026-10-12 的根因正是它：
   *     工作区 path 经 `realpathNormalize`、会话头 cwd 是原样字符串，Windows 上大小写 / 短名 / 分隔符任一
   *     不同即判不相等 ⇒ 三档全落空 ⇒ 子会话永久停在「未分组」，且失败被吞成布尔、一直不可见。
   *
   * **官方 fork 是否已自带归位（要求 D 的事实锁定，依据 DSH 源码）**：
   *  · `dsh-api-session-controller/lib/index.js` 的 `SessionCommandController.fork` 会先调
   *    `forkWorkspace(source.header)`（L802）再 `workspace.attachSession(childId)`（L829-836），
   *    attach 失败时抛 `session/workspace-attach-failed`（错误细节带 childId）；
   *  · 但 `forkWorkspace`（L1036-1045）**只有两档**：`sessionIds` 直接命中、`origin==='subagent'` 时沿
   *    祖先上溯 —— **没有同目录档**；两档都落空就返回 undefined ⇒ 官方**不归位**（本机现场：
   *    父会话不属于那 8 个工作区中的任何一个，于是每次回退都留下「未分组」的子会话）。
   *  结论：官方能解析到工作区时**它已经写了**，本兜底只补最后一道复核（`already-attached`）；
   *  官方解析不到（缺同目录档）才由本兜底的 ③ 档写 —— **不重复写、也不两处都写**。
   *
   * 任一档写失败（工作区目录已不存在 / cwd 对不上 / 形状不符）**只换下一档继续找**；三档都拿不到才返回带
   * **具体理由**的失败（调用方经 warning 通道如实上屏 + 日志留痕）—— **绝不猜、也绝不假装已归位**。
   */
  private async attachChildToParentWorkspace(parentId: string, childId: string): Promise<WorkspaceAttachOutcome> {
    try {
      const registry = readService<WorkspaceRegistryLike>(this.ctx, 'workspaceRegistry')
      if (registry === undefined) return { ok: false, reason: 'registry-unavailable' }
      const listed = this.registryRecordsOf(registry)
      if (!listed.ok) return listed.failure
      const records = listed.records

      // 要求 D：官方 fork 已归位（能按成员/血缘解析到工作区）⇒ 这里**只补最后一道复核**，绝不重复写。
      const already = this.workspaceRecordWithMember(records, childId)
      if (already !== undefined) {
        const workspaceId = workspaceRecordIdOf(already)
        return workspaceId === undefined ? { ok: true, reason: 'already-attached' } : { ok: true, reason: 'already-attached', workspaceId }
      }

      /** 找到工作区但写失败的第一条理由（比「没找到工作区」更可操作，优先回报）。 */
      let attachFailure: WorkspaceAttachFailure | undefined
      /** ③ 档「找不到同目录工作区 / 目录不存在 / 读不到 cwd」的理由。 */
      let cwdFailure: WorkspaceAttachFailure | undefined

      // ① 直接命中（DSH forkWorkspace 的第一档）
      const direct = this.workspaceRecordWithMember(records, parentId)
      if (direct !== undefined) {
        const attempt = await this.attachChildTo(direct, childId)
        if (attempt.ok) return await this.verifyChildAttached(registry, childId)
        attachFailure = attempt
      }
      // ② 血缘：子代理会话的祖先所属工作区（DSH forkWorkspace 对 subagent 的同款上溯）
      for (const ancestorId of this.ancestorSessionIds(parentId)) {
        const record = this.workspaceRecordWithMember(records, ancestorId)
        if (record === undefined) continue
        const attempt = await this.attachChildTo(record, childId)
        if (attempt.ok) return await this.verifyChildAttached(registry, childId)
        attachFailure ??= attempt
      }
      // ③ 同目录：cwd 与某工作区 path 指向同一目录（目录同一性由 DSH 判定，见方法注释）
      //
      // cwd 取**多源候选**（真机 2026-10-17）：旧实现只看子会话的活 header，拿不到就直接
      // `cwd-unavailable` ⇒ 三档全落空 ⇒ 子会话停在「未分组」。两条候选都来自 DSH 自己写下的 header，
      // 不是猜测：① 子会话（活 / 落盘 header）；② 父会话 —— DSH 的 fork 逐字继承父 cwd
      // （`SessionCommandController.fork`：`meta.cwd = source.header.cwd`，见 dsh-api-session-controller）。
      const candidates: { cwd: string; source: string }[] = []
      const missing: string[] = []
      const childLookup = await this.sessionCwdOf(childId)
      if (childLookup.ok) candidates.push({ cwd: childLookup.cwd, source: 'child:' + childLookup.source })
      else missing.push('child(' + childLookup.detail + ')')
      const parentLookup = await this.sessionCwdOf(parentId)
      if (parentLookup.ok) {
        // 与已入列候选同目录时不重复（同目录再 attach 一次只是白跑一次 list()）
        if (!candidates.some((c) => foldWorkspacePath(c.cwd) === foldWorkspacePath(parentLookup.cwd))) {
          candidates.push({ cwd: parentLookup.cwd, source: 'parent:' + parentLookup.source })
        }
      } else missing.push('parent(' + parentLookup.detail + ')')
      for (const candidate of candidates) {
        const resolution = await this.resolveWorkspaceByCwd(registry, records, candidate.cwd)
        if (resolution.records !== undefined && resolution.records.length > 0) {
          for (const record of resolution.records) {
            const attempt = await this.attachChildTo(record, childId)
            if (attempt.ok) return await this.verifyChildAttached(registry, childId)
            attachFailure ??= attempt
          }
        } else {
          // 目录不存在 / 不属于任何工作区：按候选来源标注，便于诊断区分「读到的是谁」
          const failure = resolution.failure
          if (failure !== undefined) {
            cwdFailure ??= { ok: false, reason: failure.reason, detail: candidate.source + ':' + (failure.detail ?? '') }
          }
        }
      }
      if (candidates.length === 0) cwdFailure = { ok: false, reason: 'cwd-unavailable', detail: missing.join(';') }
      return attachFailure ?? cwdFailure ?? { ok: false, reason: 'no-workspace-for-cwd' }
    } catch (error) {
      const detail = errorMessage(error)
      this.log.warn('rewind: workspace attach failed: ' + detail)
      return { ok: false, reason: 'unexpected-error', detail }
    }
  }

  /**
   * 读一次注册表列举：形状不符（没有 list / 返回非数组）与抛错**分开**报，绝不吞成一个 false。
   */
  private registryRecordsOf(
    registry: WorkspaceRegistryLike,
  ): { ok: true; records: readonly unknown[] } | { ok: false; failure: WorkspaceAttachFailure } {
    const list = registry.list
    if (typeof list !== 'function') return { ok: false, failure: { ok: false, reason: 'registry-list-unavailable', detail: 'list-not-a-function' } }
    let raw: unknown
    try {
      raw = list.call(registry)
    } catch (error) {
      return { ok: false, failure: { ok: false, reason: 'registry-list-failed', detail: errorMessage(error) } }
    }
    if (!Array.isArray(raw)) return { ok: false, failure: { ok: false, reason: 'registry-list-unavailable', detail: 'list-not-array' } }
    return { ok: true, records: raw }
  }

  /** 列举里第一个 `sessionIds` 含该会话的工作区记录（形状不符一律跳过，绝不猜）。 */
  private workspaceRecordWithMember(records: readonly unknown[], sessionId: string): Record<string, unknown> | undefined {
    for (const raw of records) {
      if (raw === null || typeof raw !== 'object') continue
      const record = raw as Record<string, unknown>
      if (recordHasMember(record, sessionId)) return record
    }
    return undefined
  }

  /**
   * 对一条工作区记录调官方 `attachSession(childId)`，并返回**具体理由**（绝不静默返回 false）。
   *
   * `attach` 必须 `.call(record, ...)` 保留 receiver（实体方法内部用 `this.host` / `this.record`）。
   * 两种失败**分开**：记录上根本没有 `attachSession`（形状不符，未发起任何写）vs 真的抛错（写被拒）。
   */
  private async attachChildTo(record: Record<string, unknown>, childId: string): Promise<AttachAttempt> {
    const attach = record['attachSession']
    if (typeof attach !== 'function') {
      const detail = 'workspace-record-has-no-attachSession'
      this.log.warn('rewind: workspace attach skipped for ' + childId + ': ' + detail)
      return { ok: false, reason: 'attach-session-missing', detail }
    }
    try {
      await (attach as (this: unknown, id: string) => Promise<void>).call(record, childId)
      return { ok: true }
    } catch (error) {
      const detail = errorMessage(error)
      this.log.warn('rewind: workspace attach rejected for ' + childId + ': ' + detail)
      return { ok: false, reason: 'attach-rejected', detail }
    }
  }

  /**
   * ③ 档：cwd 指向的**已注册工作区**记录（目录同一性由 DSH 判定，绝不裸字符串比较）。
   *
   * 优先 DSH 自己的 `resolveByPath(cwd)`：
   *  · 它按注册表同一套 realpath 规范化（Windows 大小写 / 短名 / 分隔符差异都能对上）；
   *  · **目录不存在时它在 realpath 阶段拒绝** —— 那正是「目录不存在」的判定，如实转成 `directory-missing`；
   *  · 目录存在但不属于任何工作区 → 返回 undefined（`no-workspace-for-cwd`）；
   *  · 返回的工作区实体自带 `attachSession`，直接用它（就是 DSH 判定的那一个目录，不需要再按字符串回查）。
   * 拿不到该方法（老宿主 / 形状不符）才回落 {@link resolveWorkspaceByCwdFallback}。
   */
  private async resolveWorkspaceByCwd(
    registry: WorkspaceRegistryLike,
    records: readonly unknown[],
    cwd: string,
  ): Promise<{ records: readonly Record<string, unknown>[]; failure?: undefined } | { records?: undefined; failure: WorkspaceAttachFailure }> {
    const resolveByPath = registry.resolveByPath
    if (typeof resolveByPath !== 'function') return await this.resolveWorkspaceByCwdFallback(registry, records, cwd)
    let resolved: unknown
    try {
      resolved = await resolveByPath.call(registry, cwd)
    } catch (error) {
      const detail = errorMessage(error)
      this.log.warn('rewind: resolveByPath rejected for ' + cwd + ': ' + detail)
      return { failure: { ok: false, reason: 'directory-missing', detail } }
    }
    if (resolved === undefined || resolved === null) return { failure: { ok: false, reason: 'no-workspace-for-cwd', detail: cwd } }
    if (typeof resolved !== 'object') {
      return { failure: { ok: false, reason: 'registry-list-unavailable', detail: 'resolveByPath-returned-non-object' } }
    }
    const entity = resolved as Record<string, unknown>
    if (typeof entity['attachSession'] !== 'function') {
      return { failure: { ok: false, reason: 'attach-session-missing', detail: 'resolveByPath-result-has-no-attachSession' } }
    }
    return { records: [entity] }
  }

  /**
   * ③ 档回落（`resolveByPath` 不可用）：**双端** realpath + win32 大小写折叠比较。
   *
   * 两侧都必须 realpath 过才比：cwd 侧失败 = 目录不存在（`directory-missing`）；工作区侧失败 =
   * 该工作区目录已不在（**跳过它**，不猜「像同一个」）。
   */
  private async resolveWorkspaceByCwdFallback(
    registry: WorkspaceRegistryLike,
    records: readonly unknown[],
    cwd: string,
  ): Promise<{ records: readonly Record<string, unknown>[]; failure?: undefined } | { records?: undefined; failure: WorkspaceAttachFailure }> {
    let cwdCanonical: string
    try {
      cwdCanonical = await this.realpath(cwd)
    } catch (error) {
      const detail = errorMessage(error)
      this.log.warn('rewind: realpath failed for ' + cwd + ': ' + detail)
      return { failure: { ok: false, reason: 'directory-missing', detail } }
    }
    const folded = foldWorkspacePath(cwdCanonical)
    const matches: Record<string, unknown>[] = []
    for (const raw of records) {
      if (raw === null || typeof raw !== 'object') continue
      const record = raw as Record<string, unknown>
      const resolved = resolveWorkspacePath(registry.environments, record)
      if (!('path' in resolved) || resolved.path === '') continue
      let candidate: string
      try {
        candidate = await this.realpath(resolved.path)
      } catch {
        continue
      }
      if (foldWorkspacePath(candidate) === folded) matches.push(record)
    }
    // 同一目录理论上只有一条记录（DSH 的 createCanonical 保证）；仍逐条返回，让调用方对失败的那条换下一条试。
    return matches.length === 0 ? { failure: { ok: false, reason: 'no-workspace-for-cwd', detail: cwd } } : { records: matches }
  }

  /**
   * 归位后的**复核**（要求 C）：`list()` 里该工作区的 `sessionIds` 是否真的包含子会话。
   *
   * 为什么必须复核：`sessionIds` 由 DSH 按 `sessionPath(id) === record.path` 过滤（dsh-workspace
   * 实体 getter），是「这个会话到底归没归位」的**最终判据**；attach 返回成功只代表那次写调用没抛错。
   * 复核不通过一律按失败处理并给出理由 —— **不许报成功**。
   */
  private async verifyChildAttached(registry: WorkspaceRegistryLike, childId: string): Promise<WorkspaceAttachOutcome> {
    const listed = this.registryRecordsOf(registry)
    if (!listed.ok) {
      const detail = listed.failure.reason + (listed.failure.detail !== undefined ? ':' + listed.failure.detail : '')
      this.log.warn('rewind: workspace attach verify could not list workspaces for ' + childId + ': ' + detail)
      return { ok: false, reason: 'verify-failed', detail }
    }
    const record = this.workspaceRecordWithMember(listed.records, childId)
    if (record === undefined) {
      const detail = 'child-not-in-any-workspace-sessionIds'
      this.log.warn('rewind: workspace attach verify failed for ' + childId + ': ' + detail)
      return { ok: false, reason: 'verify-failed', detail }
    }
    const workspaceId = workspaceRecordIdOf(record)
    return workspaceId === undefined ? { ok: true, reason: 'attached' } : { ok: true, reason: 'attached', workspaceId }
  }

  /**
   * 从**活的**会话存储沿 `parentSession` 上溯祖先 id（不含起点；有环保护与深度上限）。
   *
   * 读不到会话 / 读不到 header / 形状不符一律停在这一层返回已收集的祖先 —— 这是只读探测，
   * 宁少不猜（DSH 官方用 `sessionQuery.traceSession`；这里只依赖 `sessions.get(id).header`）。
   */
  private ancestorSessionIds(sessionId: string): string[] {
    const out: string[] = []
    const seen = new Set<string>([sessionId])
    let current = sessionId
    for (let depth = 0; depth < ANCESTOR_LOOKUP_MAX_DEPTH; depth += 1) {
      const header = this.liveSessionHeader(current)
      const parent = header?.['parentSession']
      if (typeof parent !== 'string' || parent === '' || seen.has(parent)) break
      seen.add(parent)
      out.push(parent)
      current = parent
    }
    return out
  }

  /**
   * 会话 cwd 的**多源**读取（活会话 → 宿主会话存储列举）。
   *
   * 为什么不能只读活会话（真机 2026-10-17 根因之一）：旧实现只看 `ctx.get('sessions').get(id)`，
   * 拿不到就整体放弃归位 ⇒ fork 出来的子会话停在侧栏「未分组」。而 DSH 自己的读法有**磁盘回落**
   * （`dsh-workspace` 的 `readSessionHeader`：活会话 → `sessionPersistence.list()` 的 header 缓存），
   * 本方法与该回落同源，绝不猜路径、绝不拿父会话目录以外的任何东西凑数。
   *
   * 失败时返回**具体细节**（哪个来源、为什么），由调用方拼进诊断；绝不静默成 undefined。
   */
  private async sessionCwdOf(sessionId: string): Promise<SessionCwdLookup> {
    const live = this.liveSessionHeader(sessionId)?.['cwd']
    if (typeof live === 'string' && live !== '') return { ok: true, cwd: live, source: 'live' }
    const store = readService<SessionListService>(this.ctx, 'sessionPersistence')
    if (store === undefined) return { ok: false, detail: 'no-live-cwd;session-persistence-unavailable' }
    const listed = await this.listSessionElements(store, 'rewindWorkspaceAttach')
    if (!listed.ok) return { ok: false, detail: 'no-live-cwd;' + listed.reason }
    const view = listed.items.find((item) => item.id === sessionId)
    if (view === undefined) return { ok: false, detail: 'no-live-cwd;not-in-stored-sessions' }
    const raw = isRecord(view.raw) ? view.raw['cwd'] : undefined
    if (typeof raw === 'string' && raw !== '') return { ok: true, cwd: raw, source: 'stored' }
    return { ok: false, detail: 'no-live-cwd;stored-header-has-no-cwd' }
  }

  /**
   * 归位失败的**诊断落盘**（一行 JSON，追加写）。
   *
   * 为什么需要：桌面版 DSH 的宿主 stdout 不落盘 ⇒ 用户界面上只有「未挂回原工作区」这句，
   * 具体理由（registry 拿不到 / attach 被拒 / cwd 读不到 / 复核不过）谁都看不到，
   * 「为什么会进未分组」于是长期不可排查。这里只记 id、理由码与路径来源，**不含任何凭据**。
   * 落盘失败绝不升级成回退失败（诊断是旁路，不是回退的一部分）。
   */
  private async recordAttachDiagnostic(entry: { parentId: string; childId: string; outcome: WorkspaceAttachFailure }): Promise<void> {
    try {
      const target = join(this.dataDir, WORKSPACE_ATTACH_DIAGNOSTIC_REL)
      await fs.mkdir(dirname(target), { recursive: true })
      await fs.appendFile(target, JSON.stringify({
        at: new Date().toISOString(),
        parentId: entry.parentId,
        childId: entry.childId,
        reason: entry.outcome.reason,
        ...(entry.outcome.detail !== undefined ? { detail: entry.outcome.detail } : {}),
      }) + '\n')
    } catch {
      // 诊断写不进去（只读盘 / 权限 / 配额）：静默 —— 回退本身的结论不受影响。
    }
  }

  /**
   * 活会话 header（`ctx.get('sessions').get(id).header`）。
   *
   * 形状不符（服务未挂载 / 会话不活）返回 undefined —— 与 DSH 的 `readSessionHeader` 第一优先
   * 同源（它也是先看活会话，再看落盘列举）；这里不做落盘回落，避免把「文件系统上的旧 header」
   * 当成「这次 fork 的孩子」。
   */
  private liveSessionHeader(sessionId: string): Record<string, unknown> | undefined {
    const service = readService<{ get?: (id: string) => unknown }>(this.ctx, 'sessions')
    const get = service?.get
    if (typeof get !== 'function') return undefined
    let session: unknown
    try {
      session = get.call(service, sessionId)
    } catch {
      return undefined
    }
    if (session === null || typeof session !== 'object') return undefined
    const header = (session as { header?: unknown }).header
    return header !== null && typeof header === 'object' ? header as Record<string, unknown> : undefined
  }

  /**
   * 按**相对会话根**的目录搬迁会话目录（issue #45 ④ 导入期归位）。
   *
   * 与 `moveSession` 同一套安全约束，区别只在「怎么找到目录」：这条**不依赖会话存储的解析接口** ——
   * 刚导入完、位置还与 header 不一致时，存储的 list/解析会抛错（DSH 的 corrupt session log），
   * 只有按路径搬这一条路可用。
   */
  async relocateDir(sessionDirRel: string, targetProjectKey: string): Promise<SessionMoveResult> {
    if (!PROJECT_KEY_RE.test(targetProjectKey)) return { moved: false, reason: 'unavailable' }
    const dir = this.sessionDirFromRel(sessionDirRel)
    if (dir === undefined) return { moved: false, reason: 'unavailable' }
    return await this.relocateDirAbsolute(dir, targetProjectKey)
  }

  /**
   * 按**路径**改写一个会话目录下全部 generation 的首帧 cwd（导入期跨机映射用，issue #45）。
   *
   * 与 rewriteCwd 的区别：这条不依赖会话存储的解析接口（导入刚写完时那里可能是坏的），只认路径。
   * 安全序列与在线改写完全一致（utils/session-log.ts 的 rewriteSessionLogDir）：只换第 1 帧、
   * 尾部逐字节流式拷贝、发布前自检、失败回滚其它 generation。
   */
  async rewriteLogDir(sessionDirRel: string, newCwd: string): Promise<SessionRewriteResult> {
    const dir = this.sessionDirFromRel(sessionDirRel)
    if (dir === undefined) return { ok: false, reason: 'unavailable' }
    // POSIX：目录内的内核锁文件存在 ⇒ 可能被其它进程持有（Windows 无锁文件，用命名信号量）
    if (process.platform !== 'win32' && await this.exists(join(dir, 'session.lock'))) {
      return { ok: false, reason: 'locked' }
    }
    return await rewriteSessionLogDir(dir, newCwd)
  }

  /** 相对会话根的目录 → 绝对目录（越界 / 含 .. / 空一律 undefined，绝不拼出会话根之外的路径）。 */
  private sessionDirFromRel(sessionDirRel: string): string | undefined {
    const rel = sessionDirRel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    if (rel === '' || rel.includes('..')) return undefined
    const dir = resolve(join(this.root, rel))
    return isSameOrChild(dir, resolve(this.root)) ? dir : undefined
  }

  /**
   * 只读：从会话日志**字节**里取出首帧 header 的 cwd（issue #45 ④ 导入期校验用）。
   * 解不出来（非 zstd / 首帧不完整 / 非单行 JSON / 无 cwd）→ undefined：调用方按「无法判定」处理，绝不猜。
   */
  readLogCwd(bytes: Uint8Array): string | undefined {
    return readLogCwdFromBytes(bytes)
  }

  /** 搬迁实现（绝对目录；目标段白名单 + 不覆盖 + 锁文件 + 搬后自检失败回滚）。 */
  private async relocateDirAbsolute(dir: string, targetProjectKey: string): Promise<SessionMoveResult> {
    // 目标段白名单：非法/越界一律不搬（绝不拼出根目录之外的路径）
    if (!PROJECT_KEY_RE.test(targetProjectKey)) return { moved: false, reason: 'unavailable' }
    const projectDir = dirname(dir)
    const root = dirname(projectDir)
    const fromProjectKey = basename(projectDir)
    if (fromProjectKey === targetProjectKey) return { moved: false, reason: 'already-there', from: dir }
    const target = join(root, targetProjectKey, basename(dir))
    if (await this.exists(target)) return { moved: false, reason: 'conflict', from: dir, to: target }
    // POSIX：目录内的内核锁文件存在 ⇒ 可能被其它进程持有（Windows 无锁文件，用命名信号量）
    if (process.platform !== 'win32' && await this.exists(join(dir, 'session.lock'))) {
      return { moved: false, reason: 'locked', from: dir, to: target }
    }
    try {
      await fs.mkdir(dirname(target), { recursive: true })
      await fs.rename(dir, target)
    } catch {
      return { moved: false, reason: 'unavailable', from: dir, to: target }
    }
    // 自检：目标存在且原目录已不在；不满足 → 回滚（尽力而为）并报不可用
    if (!(await this.exists(target)) || await this.exists(dir)) {
      try {
        await fs.rename(target, dir)
      } catch {
        // 回滚失败：报告不可用，由调用方展示（绝不谎报成功）
      }
      return { moved: false, reason: 'unavailable', from: dir, to: target }
    }
    return { moved: true, from: dir, to: target }
  }

  /**
   * 让工作区注册表重新索引某个会话的 header（改写后**必须**调用）。
   *
   * 为什么需要：注册表在启动时就把所有已存储会话的 header 缓存进内存，`attachSession`
   * 走的正是这份缓存 —— 改写磁盘后若不刷新，校验用的仍是旧 cwd（在目标机不解析）而必然失败。
   *
   * 实现依赖 DSH `WorkspaceRegistry` 的 `indexHeader`（d.ts 标为 private，运行时可调用）：
   * 这是本功能对 DSH 内部唯一的越界点，**刻意只用一个方法、且永不整体重建索引**
   * （整体重建 replaceHeaderIndex 会清空 sessionPaths，可能连带隐藏本进程的活跃会话）。
   * 不可用/失败 → 返回 false，由调用方如实标注「需重启 DSH 后再执行一次归位」。
   */
  async reindexSessionHeader(sessionId: string): Promise<boolean> {
    const registry = readService<{ indexHeader?: (header: unknown) => unknown }>(this.ctx, 'workspaceRegistry')
    // 会话存储服务：只用来取出该会话的最新 header（注册表内存里的那份可能已被改写作废）
    const store = readService<SessionListService>(this.ctx, 'sessionPersistence')
    if (registry === undefined || typeof registry.indexHeader !== 'function' || store === undefined) return false
    // F-1：按**形状**归一列举元素（handle / legacy 两种基线都认），不写死 element.header.id
    const listed = await this.listSessionElements(store, 'reindexSessionHeader')
    if (!listed.ok) {
      // T8（F-1 收尾）：失败原因必须**可观测** —— 只返回 false 时它与「注册表不可用」无法区分，
      // 排查只能看到「需重启 DSH 后再执行一次归位」，看不到「为什么」。
      this.log.warn(listed.detail)
      return false
    }
    const fresh = listed.items.find((item) => item.id === sessionId)
    if (fresh === undefined) return false
    try {
      // 必须回传**原样的 header 对象**（handle = element.header；legacy = 元素自身）
      await registry.indexHeader(fresh.raw)
      return true
    } catch (err) {
      this.log.warn(`会话 header 重新索引失败（${sessionId}）：${err instanceof Error ? err.message : String(err)}`)
      return false
    }
  }

  /**
   * 列举宿主会话存储并**把两种元素形状归一**（F-1 唯一入口）。
   *
   * 返回 `ok:false` 的两种情形必须被调用方**响亮处理**（记日志 + 抛错/明确失败返回）：
   *  - `unavailable`：服务或 `list()` 不可用（抛错 / 返回非数组）；
   *  - `shape-unknown`：有元素、但**一个都解析不出 id**（宿主形状既不是 handle 也不是 legacy）。
   * 这两种**绝不**降级成「本机没有会话 / 没有父子关系」的空结果 —— 那正是 F-1 的真机事故。
   * 元素**部分**认不出时保留已认出的并记一条警告（部分可用比全丢好，但必须可见）。
   */
  private async listSessionElements(
    store: SessionListService,
    purpose: SessionStorePurpose,
  ): Promise<ListedSessions> {
    // T8-F1：purpose 是内部枚举 → 先经字典键映射成人类可读用途，**绝不渲染裸枚举**；
    // 三条 detail/warn 一律走 this.msgFunc（本文件里唯一的用户可见文案出口），不硬编码中文。
    const purposeLabel = this.msgFunc(SESSION_STORE_PURPOSE_KEY[purpose])
    let elements: readonly unknown[]
    try {
      elements = await store.list()
    } catch (err) {
      return {
        ok: false,
        reason: 'unavailable',
        detail: this.msgFunc('host.sessionStoreListFailed', { purpose: purposeLabel, reason: errorMessage(err) }),
      }
    }
    if (!Array.isArray(elements)) {
      return {
        ok: false,
        reason: 'unavailable',
        detail: this.msgFunc('host.sessionStoreListNotArray', { purpose: purposeLabel }),
      }
    }
    const items: ListedSessionView[] = []
    let unresolved = 0
    for (const element of elements) {
      const view = normalizeListedSession(element)
      if (view === undefined) unresolved += 1
      else items.push(view)
    }
    if (items.length === 0 && elements.length > 0) {
      const detail = this.msgFunc('host.sessionStoreShapeUnknown', {
        shape: sessionPersistenceShapeOf(store),
        count: String(elements.length),
      })
      this.log.error(detail)
      return { ok: false, reason: 'shape-unknown', detail }
    }
    if (unresolved > 0) {
      this.log.warn(
        this.msgFunc('host.sessionStorePartialUnresolved', {
          count: String(unresolved),
          total: String(elements.length),
          purpose: purposeLabel,
        }),
      )
    }
    return { ok: true, items }
  }

  /**
   * 本机会话的父子关系（子会话 id → 父会话 id）。
   *
   * 实现走 DSH 会话存储的列举（与 `session/list` 同一数据源）：只取 header 的 `parentSession`，
   * 不解析任何日志字节 —— 让「导出父对话时连带子代理会话」不为此读一遍整棵会话树。
   * 字段名以磁盘 header 为准（`parentSession`，两种写法都认；DSH 的 RPC 投影才改名为 `parentSessionId`）。
   * 元素形状按 **API 形状探测**归一（handle 的 `element.header` 与 legacy 的平铺字段都认，F-1）。
   *
   * 失败语义（F-1，**不得放宽**）：
   *  - 服务**未接线** → 空 Map（确定性事实：宿主没有会话存储，不是读失败）；
   *  - 列举失败 / 元素形状一个都认不出 → **抛错**（带明确原因）。绝不返回空 Map ——
   *    空 Map 会进 5 s TTL 缓存，且让「本机一条父子关系都没有」与「读不出来」无法区分，
   *    「导出子代理会话连带父对话」就会再次静默失效。调用方各自有回退路径（见 `loadParentRelations`）。
   */
  async parentRelations(): Promise<Map<string, SessionParentRelation>> {
    return this.parentRelationsCache.resolve('local', () => this.loadParentRelations())
  }

  /** 真正列举一次 DSH 会话存储（语义见 `parentRelations()`；本方法不做缓存） */
  private async loadParentRelations(): Promise<Map<string, SessionParentRelation>> {
    const store = readService<SessionListService>(this.ctx, 'sessionPersistence')
    // 服务**未接线**（宿主不提供 sessionPersistence）→ 不猜，空 Map（与改造前一致，属确定性事实）
    if (store === undefined) return new Map<string, SessionParentRelation>()
    // F-1：形状归一（handle 的 element.header / legacy 的元素自身都认）
    const listed = await this.listSessionElements(store, 'parentRelations')
    if (!listed.ok) {
      // 读不到 / 形状认不出 → **响亮抛错**，绝不退化成「本机没有父子关系」的空 Map
      // （空 Map 既会被 5 s TTL 缓存放大，也让「导出少带父对话」没有任何提示）。
      // 调用方各自有回退路径：/export-preview 只是不标父链接（预览照常），
      // 会话体检退回 storages 缓存枚举。
      throw new Error(listed.detail)
    }
    const out = new Map<string, SessionParentRelation>()
    for (const item of listed.items) {
      if (item.parent === undefined) continue
      out.set(item.id, { parent: item.parent, subagent: item.origin === 'subagent' })
    }
    return out
  }

  private async exists(path: string): Promise<boolean> {
    try {
      await fs.access(path)
      return true
    } catch {
      return false
    }
  }
}
