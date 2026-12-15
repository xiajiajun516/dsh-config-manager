/**
 * 路由组：导入/导出流水线的传输与运行阶段（download / upload / decrypt-archive / execute / execute-skip / progress / runs）。
 *
 * W1（host-entry#F-02/#F-03）：路由只在这里声明一次 —— endpoint({ path, methods }, handler) 的
 * path/methods 就是唯一声明处；围栏、方法判定与顶层异常处理由 src/routes/kit.ts 在注册点统一提供。
 */

import { endpoint, requireJsonObject, readJsonBody, writeJson, queryParam } from './kit.ts'
import { engineMsg } from './messages.ts'
import type { WebRoute } from './kit.ts'
import type { RoutesEnv } from './context.ts'
import type { RunState } from '../core/run-registry.ts'
import { isBackgroundAutosyncRun } from '../core/run-registry.ts'
import type { ImportPlan } from '../core/types.ts'
import { DEFAULT_ROLLBACK_ON_ERROR } from '../core/import-defaults.ts'
// 导出 / 导入互斥（计划 §3g / §3k.2）：判定在 core，这里只决定 HTTP 形状（409 + 机器码）。
import {
  EXPORT_IMPORT_BUSY_CODE, exportImportBusyMessage, tryAcquireExportLock,
} from '../core/export-import-lock.ts'
import { decryptErrorText, isControlledPath, tryDecryptCredentials, writeRequestBodyToFile } from './route-support.ts'
import { resolveSessionFormatDisposition, sessionFormatAbortResponse } from './session-format.ts'
import { BUNDLE_MAX_BYTES, BUNDLE_ZIP_LIMITS } from '../utils/zip.ts'
import { ENCRYPTED_CONTAINER_CODE, SecurityError, decryptArchive, isArchiveBlob, readContainerKind, verifyEncryptedBlob } from '../security/index.ts'
import { redact } from '../security/redaction.ts'
import { atomicWriteFile } from '../utils/atomic-write.ts'
import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'

/**
 * Cap on raw upload bodies (staged to the controlled tmp dir). 原先在 index.ts，随路由一起迁入本组。
 *
 * 与整包上限同一个常量（2 GiB，`utils/zip.ts` 的 `BUNDLE_MAX_BYTES`）：上传的是本插件自己的
 * 备份包，放宽一侧就会「导出成功、传不回来」。写入是流式的（`writeRequestBodyToFile`：
 * createWriteStream + 计数超限即 destroy），**不整读入内存**，所以 2 GiB 只受磁盘与时长约束。
 */
const MAX_UPLOAD_BYTES = BUNDLE_MAX_BYTES

/** /decrypt-archive 写出的明文备份副本名前缀（全仓唯一创建点 = 本文件的 decrypt-archive 分支）。 */
const DECRYPTED_PLAINTEXT_PREFIX = 'decrypted-'

/**
 * 该路径是否是 /decrypt-archive 解出的**明文备份副本**（e2e-F2「用完即清」的对象）。
 *
 * 判据 = 落在受控 tmpDir 内 + basename 以 `decrypted-` 开头（该前缀全仓只有本文件使用）。
 * 不依赖进程内台账：宿主重启后接续导入的明文同样应被清掉；暂存上传（upload-…）与市场暂存
 * （market-… 与 publish-…）不是「明文副本」语义，由 tmpDir 的保留期清理兜底，不在本函数范围。
 */
export function isDecryptedPlaintextArtifact(zipPath: string, tmpDir: string): boolean {
  const rel = relative(tmpDir, zipPath)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return false
  return basename(zipPath).startsWith(DECRYPTED_PLAINTEXT_PREFIX)
}

export function importRoutes(env: RoutesEnv): WebRoute[] {
  const {
    bootSafetyAudit,
    cancelDecisionTimeoutMs,
    host,
    makeImporter,
    msg,
    roots,
    runAbortControllers,
    runCancels,
    runs,
    syncDir,
    tmpDir,
    tryAppendHistory,
    withMutationGate,
  } = env
  return [
    // ------------------------------------------------------------ download
    endpoint({ path: '/api/dsh-config-manager/download', methods: ['GET'] }, async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const p = queryParam(url, 'path')
      if (p === undefined || p === '') {
        writeJson(res, 400, { error: engineMsg('route.error.queryParamRequired', { param: 'path' }) })
        return
      }
      const target = resolve(p)
      if (!isControlledPath(target, roots)) {
        writeJson(res, 403, { error: engineMsg('route.error.pathOutsideStaging') })
        return
      }
      let stat
      try {
        stat = await fs.stat(target)
      } catch {
        writeJson(res, 404, { error: engineMsg('route.error.fileNotFound') })
        return
      }
      if (!stat.isFile()) {
        writeJson(res, 400, { error: engineMsg('route.error.notAFile') })
        return
      }
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(stat.size),
        'content-disposition': `attachment; filename="${basename(target).replace(/"/g, '')}"`,
        'referrer-policy': 'no-referrer',
      })
      await new Promise<void>((resolvePromise, reject) => {
        const source = createReadStream(target)
        source.on('error', reject)
        res.on('error', reject)
        source.pipe(res)
        source.on('end', resolvePromise)
      })
    }),
    // -------------------------------------------------------------- upload
    endpoint({ path: '/api/dsh-config-manager/upload', methods: ['POST'] }, async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const name = queryParam(url, 'name') ?? 'backup.zip'
      const declared = Number(req.headers['content-length'])
      if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
        writeJson(res, 413, { error: engineMsg('route.error.uploadTooLarge') })
        return
      }
      const tmp = join(tmpDir, `upload-${randomBytes(6).toString('hex')}.zip`)
      try {
        const sizeBytes = await writeRequestBodyToFile(req, tmp, MAX_UPLOAD_BYTES)
        // 探测上传文件是否为整体加密备份容器（DCA1 magic）：加密容器不能直接当作 ZIP 解析，
        // UI 据此插入「解锁加密备份」阶段（decrypt-archive），解出明文 ZIP 后再走导入。
        // 只读前 4 字节判形态（此前为看这 4 个字节把整份备份 readFile 进内存）
        const containerType: 'zip' | 'encrypted' = await readContainerKind(tmp)
        writeJson(res, 200, { zipPath: tmp, name, sizeBytes, containerType })
      } catch (error) {
        await fs.rm(tmp, { force: true }).catch(() => undefined)
        if (!res.headersSent) {
          writeJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
        } else {
          res.destroy()
        }
      }
    }),
    // ------------------------------------------------------ decrypt-archive
    // 整体加密备份容器的解锁（只读，零写入到任何配置）：用备份密码解密上传的加密容器，
    // 得到明文 ZIP 写入受控临时目录并返回新 zipPath，供 analyze/plan/execute 引用。
    // 导出时容器密码与内部 secrets.enc 密码同源（同一 password 派生两层加密），
    // 因此顺带在明文 ZIP 上解出内部凭据覆盖清单（refs，非值）一并返回——
    // 导入全程只需输入这一次密码，无需第二个密码校验页面。
    // 密码仅内存随请求体传入，绝不落盘/落日志；解出的明文 ZIP 亦为临时文件，导入结束后清理。
    endpoint({ path: '/api/dsh-config-manager/decrypt-archive', methods: ['POST'] }, async (req, res) => {
      const body = await requireJsonObject(req)
      const encryptedPath = typeof body?.['zipPath'] === 'string' ? body['zipPath'] : ''
      if (encryptedPath === '' || !isControlledPath(encryptedPath, roots)) {
        writeJson(res, 400, { error: engineMsg('route.error.stagedBackupPathRequired') })
        return
      }
      const password =
        typeof body?.['password'] === 'string' && body['password'] !== '' ? body['password'] : undefined
      if (password === undefined) {
        writeJson(res, 400, { error: msg('import.encryptedPasswordRequired') })
        return
      }
      let plainZipPath: string | null = null
      try {
        const container = await fs.readFile(encryptedPath)
        if (!isArchiveBlob(container)) {
          writeJson(res, 400, { error: msg('import.notEncryptedContainer') })
          return
        }
        // 校验密码（只读）+ 取真实解密参数
        const verified = await verifyEncryptedBlob(container, password)
        if (!verified.valid) {
          writeJson(res, 400, { error: msg('import.notEncryptedContainer') })
          return
        }
        if (!verified.ok || verified.info === null || verified.kdf === null) {
          writeJson(res, 400, { error: decryptErrorText(new SecurityError('BAD_PASSWORD', engineMsg('route.decryptAuthFailed')), msg) })
          return
        }
        // 解密得到明文 ZIP（Security-sensitive transient：随机独占名 + 0600 + 先权限后写，用后即删）
        const plain = await decryptArchive(container, verified.info, verified.kdf, password)
        plainZipPath = join(tmpDir, `decrypted-${randomBytes(6).toString('hex')}.zip`)
        await atomicWriteFile(plainZipPath, plain, { mode: 0o600, symlink: 'reject' })
        // 顺带解出内部凭据覆盖清单（同一密码；旧版 DSC1-only 备份无 secrets.enc → 空）
        let refs: string[] = []
        try {
          const decrypted = await tryDecryptCredentials(plainZipPath, password)
          if (decrypted !== undefined) refs = [...decrypted.keys()]
        } catch {
          // 内部凭据解密失败不影响容器解锁结果（密码已通过容器 GCM 认证）
        }
        writeJson(res, 200, { zipPath: plainZipPath, refs })
      } catch (error) {
        if (plainZipPath !== null) await fs.rm(plainZipPath, { force: true }).catch(() => undefined)
        writeJson(res, 400, { error: decryptErrorText(error, msg) })
      }
    }),
    // ------------------------------------------------------------- execute
    endpoint({ path: '/api/dsh-config-manager/execute', methods: ['POST'] }, withMutationGate('import-apply', async (req, res, lockCtx, journalCtx) => {
      const body = await readJsonBody(req)
      const zipPath = typeof body?.['zipPath'] === 'string' ? body['zipPath'] : ''
      if (zipPath === '' || !isControlledPath(zipPath, roots)) {
        writeJson(res, 400, { error: engineMsg('route.error.stagedBackupPathRequired') })
        return
      }
      // 防御纵深（issue #55）：整体加密容器必须先经 /decrypt-archive 解锁。
      // 到这一步说明调用方跳过了形态探测 —— 给可判别的错误码，而不是让 ZIP 解析器
      // 报「缺少中央目录结束记录」把用户引向「备份损坏」的误解。
      if ((await readContainerKind(zipPath)) === 'encrypted') {
        writeJson(res, 400, { error: msg('import.encryptedContainerNeedsUnlock'), code: ENCRYPTED_CONTAINER_CODE })
        return
      }
      const plan = body?.['plan'] as ImportPlan | undefined
      if (plan === undefined || typeof plan !== 'object' || !Array.isArray(plan['items'])) {
        writeJson(res, 400, { error: engineMsg('route.error.importPlanRequired') })
        return
      }
      const opts = (body?.['opts'] ?? {}) as Record<string, unknown>
      // T1：abort 处置的**执行前**守卫（零写入）。客户端可能绕过 /plan 直接提交计划，
      // 或计划是「先按 skip 生成、执行前又被改成 abort」—— 这里再判一次，保证 abort
      // 语义在真正落盘的那一步仍然成立（判据与 /plan、界面共用同一份纯函数）。
      const disposition = await resolveSessionFormatDisposition(syncDir, opts['sessionFormatDisposition'])
      const blocked = sessionFormatAbortResponse(plan, disposition, msg)
      if (blocked !== null) {
        writeJson(res, 409, blocked)
        return
      }
      // 加密备份的解密密码（仅内存，来自导入向导 decrypt 阶段；绝不落盘/落日志）。
      // core 层强制：加密备份必须成功解密后才允许执行（import.encryptedPasswordRequired）。
      const decryptPassword =
        typeof opts['decryptPassword'] === 'string' && opts['decryptPassword'] !== ''
          ? opts['decryptPassword']
          : undefined
      // m1：执行开始注册 run（同 kind 已有进行中任务 → 409 拒绝，防止重复导入）
      // 导出 / 导入互斥（计划 §3g / §3k.2）：判定在 core，HTTP 形状在这里。取锁必须在
      // runs.register **之前** —— 否则导出持锁期这里会先登记一个 run 再 409，
      // /progress 就留一个永不 finish 的幽灵 running 导入。
      const importLock = tryAcquireExportLock('import')
      if (!importLock.ok) {
        writeJson(res, 409, { error: exportImportBusyMessage(msg, 'import'), code: EXPORT_IMPORT_BUSY_CODE })
        return
      }
      let run: RunState
      try {
        run = runs.register('import')
      } catch (error) {
        importLock.release()
        writeJson(res, 409, { error: error instanceof Error ? error.message : String(error) })
        return
      }
      const runId = run.runId
      // 用户「跳过当前插件」通道：登记本 run 的当前项中止控制器（/execute/skip abort 它）
      const abortController = new AbortController()
      runAbortControllers.set(runId, abortController)
      // 运行中心「终止」通道：run 级中止信号（/runs/cancel abort 它）+ 用户选择回传面
      // （/runs/cancel/decision settle 它）。decided 保证「用户选择」与「等待超时」只有一方生效。
      const cancelEntry: { signal: AbortController; settle: (d: 'rollback' | 'keep') => void; decided: boolean } = {
        signal: new AbortController(),
        settle: () => { /* 由下方覆盖：先登记再赋值，避免 settle 引用未初始化 */ },
        decided: false,
      }
      let settleCancel: ((d: 'rollback' | 'keep') => void) | null = null
      const cancelDecision = new Promise<'rollback' | 'keep'>((resolveFn) => { settleCancel = resolveFn })
      cancelEntry.settle = (decision) => {
        if (cancelEntry.decided) return
        cancelEntry.decided = true
        settleCancel?.(decision)
      }
      runCancels.set(runId, cancelEntry)
      try {
        let decryptedCredentials: Map<string, string> | undefined
        try {
          decryptedCredentials = await tryDecryptCredentials(zipPath, decryptPassword)
        } catch (error) {
          // 解密失败（密码错误/篡改）：转用户可读错误，不落 run 账（未开始执行）
          throw new Error(decryptErrorText(error, msg))
        }
        const result = await makeImporter(BUNDLE_ZIP_LIMITS).executeImportPlan(zipPath, plan, {
          confirm: opts['confirm'] === true,
          secretInputs:
            opts['secretInputs'] !== null && typeof opts['secretInputs'] === 'object'
              ? opts['secretInputs'] as Record<string, string>
              : {},
          // IE-02：调用方没写就落全仓同一缺省，别在这里另立一份 true/false
          rollbackOnError:
            typeof opts['rollbackOnError'] === 'boolean' ? opts['rollbackOnError'] : DEFAULT_ROLLBACK_ON_ERROR,
          decryptedCredentials,
          // Phase 4 生产 snapshot 接线：deferred journal 绑定的 ctx 透传给引擎，
          // 使快照创建后立即 bindSnapshot（SNAPSHOT_CREATED）→ markApplying（APPLYING）再执行。
          snapshotBinding: journalCtx,
          // 运行中心：安全点取消 + 用户决策（引擎只在计划项边界读 cancelSignal）
          cancelSignal: cancelEntry.signal.signal,
          onCancelDecision: async () => {
            runs.setPendingDecision(runId, 'cancel')
            runs.appendLog(runId, msg('import.cancelAwaitingDecision'))
            // 超时兜底：用户迟迟不选不能让 run 永久停在安全点（安全侧默认 = 回滚）
            const timer = setTimeout(() => {
              if (cancelEntry.decided) return
              cancelEntry.decided = true
              runs.appendLog(runId, msg('import.cancelDecisionTimeout'))
              settleCancel?.('rollback')
            }, cancelDecisionTimeoutMs)
            try {
              return await cancelDecision
            } finally {
              clearTimeout(timer)
              runs.setPendingDecision(runId, null)
            }
          },
          bootSafetyAudit,
          // m1 埋点：每开始一个计划项实时更新 run 状态（detail=当前执行项，
          // 供 UI 显示「正在安装插件 X」/ 判定跳过按钮；/progress 轮询可见）
          onItemStart: (info) => {
            runs.update(runId, {
              section: info.adapter,
              item: info.index,
              itemTotal: info.total,
              detail: info.detail,
            })
          },
          // m1 埋点：每完成一个计划项实时更新 run 状态（/progress 轮询可见）
          onItem: (info) => {
            runs.update(runId, {
              section: info.adapter,
              item: info.index,
              itemTotal: info.total,
              detail: info.detail ?? info.adapter,
            })
          },
          // 执行日志：逐计划项操作 + 子进程命令行。宿主侧先 redact 再落账，
          // 保证 RunState.log 恒为非敏感（/progress 轮询回传浏览器）。
          onLog: (line) => {
            runs.appendLog(runId, redact(line))
          },
        })
        // 结束写结果：导入结果落账（供 /progress 查询与刷新恢复）
        runs.finish(runId, result)
        // e2e-F2：明文备份副本「用完即清」—— 导入**成功**后立刻删掉 /decrypt-archive 解出的明文 ZIP
        //（AGENTS.md 与 decrypt-archive 注释都写「用完即清」，此前成功路径没有任何删除点）。
        // 失败/取消保留：用户可能用同一个 zipPath 重试；从未执行的残留由 tmpDir 的 24h 保留期清理兜底。
        if (result.ok && isDecryptedPlaintextArtifact(zipPath, tmpDir)) {
          await fs.rm(zipPath, { force: true }).catch(() => undefined)
        }
        // Phase 6：迁移历史（best-effort）。sections 从导入计划的 items[].adapter 去重派生。
        const importSections = Array.from(
          new Set(plan.items.map((i) => (i as { adapter?: string }).adapter).filter((s): s is string => typeof s === 'string' && s !== '')),
        )
        const historyError = await tryAppendHistory({
          kind: 'import',
          result: result.ok ? 'success' : 'failed',
          sections: importSections,
          operationId: journalCtx?.operationId,
          snapshotId: result.snapshotId ?? undefined,
          runId,
          source: 'api',
          summary: engineMsg('route.importHistorySummary', { sections: importSections.join(', ') || engineMsg('route.importNoSections'), count: result.executed.length }),
          error: result.ok ? undefined : engineMsg('route.importIncomplete'),
        })
        writeJson(res, 200, historyError === undefined ? { ...result, runId } : { ...result, runId, historyWriteError: historyError })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        runs.fail(runId, message)
        host.log.error('导入执行失败', { error: message })
        writeJson(res, 400, { error: message, runId })
      } finally {
        runAbortControllers.delete(runId)
        runCancels.delete(runId)
        // 互斥锁无条件释放（成功 / 失败 / 抛错同一条路径）：漏一次就把导出永久锁死。
        importLock.release()
      }
    // tracked:false —— 本入口自己登记 `import` run（带进度/日志/终止），gate 不再另登记一张 `operation` 卡片。
    }, { deferredSnapshot: true, tracked: false })),
    // ------------------------------------------------------------ progress
    // m1：查询单个 run 的实时状态（轮询 / 刷新恢复用；runId 不可猜，走 loopback-only 守卫）
    endpoint({ path: '/api/dsh-config-manager/progress', methods: ['GET'] }, async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const runId = queryParam(url, 'runId')
      if (runId === undefined || runId === '') {
        writeJson(res, 400, { error: engineMsg('route.error.queryParamRequired', { param: 'runId' }) })
        return
      }
      const state = runs.get(runId)
      if (state === undefined) {
        writeJson(res, 404, { error: msg('run.notFound', { runId }) })
        return
      }
      writeJson(res, 200, state)
    }),
    // ----------------------------------------------------------------- runs
    // m1：列出 run（刷新恢复时重新订阅进度用）。
    // scope=recent 供「运行中心」一次拿全 running + 刚结束的 run（终态受保留期约束，非持久审计）。
    endpoint({ path: '/api/dsh-config-manager/runs', methods: ['GET'] }, async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const scope = queryParam(url, 'scope')
      // 空转的自动同步轮次（upToDate）与「本地改动即时同步」触发的轮次都不进运行中心：
      // 前者 60s 一次轮询，后者每存一次配置就跑一轮 —— 每轮一张「已完成」卡片与迁移历史同属噪音；
      // running / 真干活的定时轮次照常列出（判据见 core/run-registry.ts 的 isBackgroundAutosyncRun）。
      writeJson(res, 200, scope === 'recent'
        ? runs.listRecent(50).filter((run) => !isBackgroundAutosyncRun(run))
        : runs.listActive().filter((run) => !isBackgroundAutosyncRun(run)))
    }),
    // ------------------------------------------------------- runs/cancel
    // 运行中心「终止」：只在**计划项边界**生效的协作式取消（abort run 级信号）。
    // 故意**不经 withMutationGate**：调用时 /execute 正持 GLOBAL 环境锁，走 gate 必然 423
    // mutation-locked（与 /execute/skip 同一处置）。决策由 /runs/cancel/decision 回传。
    endpoint({ path: '/api/dsh-config-manager/runs/cancel', methods: ['POST'] }, async (req, res) => {
      const body = await readJsonBody(req)
      const runId = typeof body?.['runId'] === 'string' ? body['runId'] : ''
      if (runId === '') {
        writeJson(res, 400, { error: engineMsg('route.error.runIdRequired') })
        return
      }
      const entry = runCancels.get(runId)
      if (entry === undefined) {
        // 区分「没有这个 run」与「这个 run 不支持协作式取消」——后者是能力边界，不是 404
        writeJson(res, runs.get(runId) === undefined ? 404 : 409, {
          error: runs.get(runId) === undefined
            ? engineMsg('route.error.runNotFound')
            : msg('runs.cancelUnsupported'),
        })
        return
      }
      entry.signal.abort()
      // 顺手 abort「当前计划项」：run 级取消只在**项边界**生效，而插件安装可以跑几十分钟 ——
      // 不 kill 当前项，用户就得干等它装完才轮得到决策框。per-item signal 只对会起子进程的项
      // 有意义（插件安装 → killTree 整棵进程树），其余项忽略它（无害 no-op）。
      runAbortControllers.get(runId)?.abort()
      // 记录请求时刻：界面据此显示「已等待 X 分钟」，让用户能判断「在装插件」还是「卡死了」。
      runs.requestCancel(runId)
      runs.appendLog(runId, msg('runs.cancelWaitingSafePoint'))
      writeJson(res, 200, { requested: true })
    }),
    // 用户选择：回滚 / 保留已应用项（安全点上的引擎正在等这个回答；超时由 /execute 侧兜底）
    endpoint({ path: '/api/dsh-config-manager/runs/cancel/decision', methods: ['POST'] }, async (req, res) => {
      const body = await readJsonBody(req)
      const runId = typeof body?.['runId'] === 'string' ? body['runId'] : ''
      const raw = body?.['decision']
      const decision = raw === 'rollback' || raw === 'keep' ? raw : null
      if (runId === '' || decision === null) {
        writeJson(res, 400, { error: engineMsg('route.error.cancelDecisionRequired') })
        return
      }
      const entry = runCancels.get(runId)
      if (entry === undefined) {
        writeJson(res, 404, { error: engineMsg('route.error.notAwaitingDecision') })
        return
      }
      // 诚实回报「这一票算不算数」：等待超时后引擎已按安全侧默认（回滚）继续，
      // 此时晚到的选择不能再改变结果 —— accepted:false 让 UI 如实告诉用户，而不是假装成功。
      const accepted = !entry.decided
      entry.settle(decision)
      writeJson(res, 200, { accepted, decision })
    }),
    // -------------------------------------------------- execute/skip
    // 用户跳过当前计划项（导入中，目前仅插件安装）：abort 当前项的中止控制器 → 引擎
    // 捕获 ImportUserSkippedError 记为 user-skipped，导入继续执行其余项。
    endpoint({ path: '/api/dsh-config-manager/execute/skip', methods: ['POST'] }, async (req, res) => {
      const body = await readJsonBody(req)
      const runId = typeof body?.['runId'] === 'string' ? body['runId'] : ''
      if (runId === '') {
        writeJson(res, 400, { error: engineMsg('route.error.runIdRequired') })
        return
      }
      const controller = runAbortControllers.get(runId)
      if (controller === undefined) {
        writeJson(res, 404, { error: engineMsg('route.error.runningImportNotFound') })
        return
      }
      controller.abort()
      writeJson(res, 200, { skipped: true })
    }),
  ]
}
