# Sync 2.0 数据面：错误传播与超时边界审计（SYNC-DATA-*）

> **审计对象 = 工作区当前快照，不是 HEAD `08e00938`。**
> 本机上 `HEAD` 确为 `08e00938`，但工作树有大量未提交改动。本文全部 `file:line` 取自**工作区当前文件内容**（含他人未提交改动）。
> 相对 HEAD 有改动的在范围内文件：`src/sync/v2/engine/diff-source.ts`、`runner.ts`、`runtime.ts`、`src/routes/sync-v2.ts`、`src/client/sync/sync-api.ts`（另含对应测试与 `src/client/sync/*.tsx`）。
> 相对 HEAD **逐字未变**的在范围内文件：`port.ts`、`executor.ts`、`sources.ts`、`local-readers.ts`。凡引用这四份的行号，换回 HEAD 也成立；引用前五份的行号**只对工作区快照成立**。
> 方法：纯静态只读 + 既有单测文本比对。**未起服务、未跑任何写盘测试**（`e2e-diff.test.ts`、`tests/conformance/*` 一律未跑），因此本文不含任何运行时观测。
> 证据强度三档：`已读源码`（能指到行，且无运行期分支依赖）/ `需运行时日志`（源码上有多个可能出口，需真机日志定胜负）/ `UNVERIFIED`（静态不可证，不外推）。

## 1 结论速览

数据面有**两种**应答形状：`SyncV2Result` 信封（`{available,…}`）与**非**信封（`{error, code?}`）。后者共 **6 个来源、12 条触发条件**（§2）。客户端只有一处形状判据（`syncV2Answer`，`src/client/sync/sync-api.ts:1066`），它把「非信封」分成三档处置，**其中两档会丢原因码**（§6）。

最该先看的三条：

| 编号 | 一句话 | 严重度 |
| --- | --- | --- |
| SYNC-DATA-05 | 通道未配置（`channel-unconfigured`）在 `/run` 上被压成 `503 state-unreadable`，toast 原样打出裸机器码 `v2 未执行：state-unreadable` —— 真因不在界面上 | 高 |
| SYNC-DATA-06 | 同一失败有两个信封：`/diff` 的 120 s 宿主预算与 `observe` 的 120 s 预算**相等**，谁先超时决定用户看到 `timeout`（可重试）还是 `state-unreadable`（不可重试） | 高 |
| SYNC-DATA-01 | 引擎抛的**可重试**超时（`kind:'timeout'`）经 `wrapSourceError` 后一律变 `state-unreadable`；界面文案是「本机同步状态读不出来（文件损坏或权限不足）」，与网络超时无关 | 高 |

## 2 非 `SyncV2Result` 应答：全部出口

信封唯一的两个写出口是 `available()` / `unavailable()`（`src/ui/sync-v2/availability.ts:97`、`:102`）。下列路径**绕过**它们。

### 2.1 来源与触发条件

| 编号 | 写出位置 | 触发条件 | 响应体 | 客户端当前显示 | 强度 |
| --- | --- | --- | --- | --- | --- |
| SYNC-DATA-A1 | `src/routes/kit.ts:309` | 请求不是回环（且宿主未委托信任面时直接拒） | `401/403 {error, code}` | 有 `error` 字符串 → 走「宿主结构化拒绝」→ 抛 `ConfigManagerApiError(message, status, code)`；`code` 不在 `HOST_REJECTION_HINTS`（`sync-api.ts:1016`）故**无出口指引**，只显示 `forbidden: loopback-only` 一类原文 | 已读源码 |
| SYNC-DATA-A2 | `src/routes/kit.ts:313` | 方法不在 `methods` 白名单（如 `POST /dashboard`） | `405 {error}`（**无** `code`） | `code` 为空 ⇒ 在 `previewDiff` 走 **shape-mismatch**（`sync-api.ts:1195-1199` 要求 `code !== undefined` 才认作 request-failed）；其它端点抛错交调用方 toast | 已读源码 |
| SYNC-DATA-A3 | `src/routes/kit.ts:316-326` → `writeRouteError`(`:115`) | handler 抛 `RouteError`：主体是 **`requireJsonObject` 的 400**（`kit.ts:189-195`） | `400 {error:'invalid JSON body'}` | 同 A2：`/diff`、`/conflict`、`/undo`、`/restore`、`/run`、`POST /tasks` 的坏请求体一律无 `code` ⇒ 前三条显示「宿主回的不是差异数据 / 不是数据面信封」，**把「请求体写坏」误报成「宿主版本或代理问题」** | 已读源码 |
| SYNC-DATA-A4 | 同上 | handler 抛非 `RouteError`（含 `res` 已写完后 gate 收尾抛错，见 A6） | `500 {error}` | 同 A2 | 已读源码 |
| SYNC-DATA-A5 | `src/index.ts:2285` → `src/routes/kit.ts:144-156` | 写入门被挡：`EnvironmentLockUnavailableError`（`src/utils/env-lock.ts:303`）或 `TransactionRecoveryRequiredError` | `423 {error, code:'mutation-locked'\|'transaction-recovery-required'}` | 见 §3 逐跳 | 已读源码 |
| SYNC-DATA-A6 | `src/routes/kit.ts:100-107` | handler 内已 `writeJson` 成功，随后 gate 的 `runJournaled` 收尾（`src/index.ts:2269-2277`）抛错 → `writeMutationError` 再写一次 | 第二次 `res.writeHead` 抛 `ERR_HTTP_HEADERS_SENT`（**`writeJson` 没有 `headersSent` 守卫**；同类守卫只存在于 `errorRenderer` 分支 `kit.ts:320-323`，而本组路由都没传 `errorRenderer`）→ 异常穿出 `endpoint` 的 catch → 落到 webserver 兜底（`kit.ts:6` 头注释记的「空体 400」） | 连接层错误 / 空体，客户端 `runAnswer` 判「应答不是 JSON」→ `error.httpInvalidJson`（`http.ts:371`） | 需运行时日志 |

### 2.2 逐端点落点（工作区快照）

| 端点 | 非信封出口 | 具体行 | 说明 |
| --- | --- | --- | --- |
| `GET/POST /tasks` | A3（仅 POST）、A5 不适用、A1/A2/A4 | `requireJsonObject` 在 `sync-v2.ts:468`，**在写门外**且不在 try 内 | POST 的三个控制动作刻意不过写门（`sync-v2.ts:456-467` 的 P1-11 注释），因此**唯一**的 423 风险在这条端点上不存在 |
| `GET /dashboard` | A1/A2/A4 | `:495-504` | 无请求体 ⇒ 无 A3 |
| `POST /diff` | A1/A2/A3/A4 | `:512`（`requireJsonObject`，无 try） | 见 A3：坏体变 shape-mismatch |
| `GET /devices` | A1/A2/A4 | `:531-540` | — |
| `POST /restore` | A1/A2/A3/**A5**/A6 | 门 `:549`；`requireJsonObject` `:550`；`writeJson` `:565` | 写路径：调用引擎时 `timeoutMs:null`（`:562`），理由见 `:544-546`（写超时只放弃等待、引擎仍在写） |
| `POST /conflict` | A1/A2/A3/A4 | `:571` | — |
| `POST /undo` | A1/A2/A3/A4 | `:590` | — |
| `POST /run` | A1/A2/A3/**A5**/A6 | `probeOrFail` `:618`；门 `:621`；`requireJsonObject` `:622`；`501` 在门内写 `:673-677`；catch `:707-710` | 宿主未接线时 **501 信封是在持有环境锁的情况下写的**（`journaled:false`，`:711`） |
| `GET /snapshot-objects` | A1/A2/A4 | `:730-761` | 参数与八种失败码都走信封（`:733-735`、`:751-756`） |

## 3 423 两个码：从 gate 到客户端的七跳

| 跳 | 位置 | 实际发生的事 |
| --- | --- | --- |
| 1 | `src/utils/env-lock.ts:303` / `src/core/phase3-host.ts` | `runWithMutationLock` 取锁失败 → 抛 `EnvironmentLockUnavailableError(op, reason, detail)`；或事务未收敛 → 抛 `TransactionRecoveryRequiredError` |
| 2 | `src/index.ts:2266` | gate 在 `isBlocked: () => host.safeModeIsBlocked?.()` 也参与判定 ⇒ SAFE MODE 与「锁被占」共用同一异常类型 |
| 3 | `src/index.ts:2282-2287` | `writeMutationError` 命中 → 写 423；**未命中必须 rethrow**（注释明写：救急台 `errorRenderer` 依赖这条抛出） |
| 4 | `src/routes/kit.ts:144-156` | 唯一映射点：`423 {error, code}`。`op/reason/detail` 只进 `host.log.warn`，**不上行** |
| 5 | `src/client/common/infra/http.ts:354-381` | `runAnswer`：非 2xx **不抛**，status + body 原样交回 |
| 6 | `src/client/sync/sync-api.ts:1066-1075` | `syncV2Answer`：无 `available` 布尔 ⇒ `status>=400` 且有 `error` 字符串 ⇒ `hostRejectionError`（`:1044-1049`）：`message + hint`，**`code` 保留在 `ConfigManagerApiError.code`** |
| 7 | 各调用点 | 分叉，见下 |

第 7 跳的三种命运：

- **保留原因码（最好）**：`previewDiff`（`sync-api.ts:1195-1198`）—— `status>=400 && code!==undefined` ⇒ `{stage:'request-failed', detail}`，弹窗显示「请求阶段失败」+ 原文（`SyncDiffDialog.tsx:105-110`）。
- **丢码、保文案**：`runSyncV2`（`:1280`）抛给 `runV2SyncAndClassify`（`src/client/sync/sync-entry.ts:182`，**不 catch**）→ `use-sync-panel-controller.ts:683-685`（push）与 `:859-861`（pull）各 catch 一次，统一落成 `toast.syncV2Unavailable`（`sync-locales.ts:478`：`v2 未执行：{reason}`）。423 的 `code` 与 `mutationLockedHint` / `transactionRecoveryHint`（`src/ui/i18n.ts:105-106`）**就在这里被丢掉**——用户只看到「另一个写操作正在执行…」那句原文拼进通用句式，界面无法据此引导到「环境」页。
- **彻底压成通用失败**：`restoreObject`（`:1226`）→ `runRestoreSerially`（`src/ui/sync-restore.ts:166-188`）的 catch 把任何异常记成 `{kind:'failed', reason:'request-failed', detail:message}` ⇒ 423 与 ECONNRESET 在结果页上是**同一个 reason**，只有 detail 文字不同。

**有没有「catch 后重写成通用错误」的分支？有，四处**：`sync-entry.ts:182` 上游两处 catch（push/pull）、`ui/sync-restore.ts:176-183`（逐项）、`use-sync-progress.ts:101-103`（进度轮询，`catch` 后直接清空进度）。前三处保留了文字、丢了机器码；第四处连文字都丢。

### 3.1 引擎侧有没有「前置拦截或改写 423」？（问题 2 的直接答案）

**当前：没有。423 原样冒到路由层，且根本不在引擎内产生。** 三条事实：

1. **引擎不取锁**。`/restore` 的门由路由持有（`sync-v2.ts:549`），注入给 `assemble` 的 `withMutationGate` 来自 `makeHostRestoreVersion`，是**恒等 passthrough**：`src/sync/v2/engine/host-restore.ts:176` `async (_operation, run) => await run()`（文件头 `:6-11` 写明「锁由路由层持有，本层只执行，不 acquire」）。因此 `sources.ts:691` 那一次 `withMutationGate('sync-v2-restore-version', …)` 不会产生 423。
2. **`/run` 的宿主入口不碰锁**。`createSyncV2RunHost`（`host-run.ts:75-159`）全文无锁相关代码，只有 `running` 布尔做并发防重；423 只可能来自路由门（`sync-v2.ts:621`）。
3. **但改写入口已经存在，只是被 passthrough 关着**：`runDataPlane` 的 catch（`sync-v2.ts:339-342`）把除 `SyncV2NotFoundError` 外的**任何**异常压成 `state-unreadable`。注入点 `SyncV2AssembleOptions.withMutationGate`（`assemble.ts:80`）是公开可选成员 —— 一旦有人把**真** gate 注入 `assemble`（而不是 `host-restore` 的 passthrough），引擎内抛出的 423 家族会在 `sync-v2.ts:341` 被改写成 `503 state-unreadable`，`code` 只能残留在 `detail` 里。**这是「前置改写」的唯一入口，属结构风险，当前不可达。**（强度：已读源码）

`/run` 自己的 catch（`sync-v2.ts:707-710`）不会二次改写 423：门的 423 在 `index.ts:2285` 就 `return` 了，进不到 handler 的 catch。

## 4 超时：`withTimeout` 到底罩住了谁

`withTimeout` 全仓唯一实现在 `src/routes/route-support.ts:147-157`（`Promise.race` + 清 timer；**不取消底层 promise**）。`src/sync/v2/engine/**` 里 **`withTimeout` 命中数为 0**（只有 `executor.ts:333` 的 `kind:'timeout'` 字面量，那是取消的误标，见 §5-E4）。

### 4.1 已覆盖（路由层，7 处）

| 调用 | 预算 | 位置 | 超时消息 → `reason` |
| --- | --- | --- | --- |
| `probeState`（两次 `stat`，一个预算） | 2 000 ms | `sync-v2.ts:277-284` | `sync-v2-state-probe-timeout` → `timeout` |
| `/tasks` GET、`/dashboard`、`/devices`、`/conflict`、`/undo` | 30 000 ms | `:448`、`:498`、`:534`、`:577`、`:596` | `sync-v2-data-read-timeout` → `timeout` |
| `/diff` | 120 000 ms | `:522-526` | `sync-v2-provider-read-timeout` → `timeout` |
| `/snapshot-objects` | 30 000 ms | `:738-746` | `sync-v2-data-read-timeout` → `timeout` |

识别方式只有一条：`reasonFromError`（`:294-297`）用**消息全等**比三条常量（`:126-128`、`:130`）。⇒ 任何其它来源的超时（含引擎、provider、`node` 层 `ETIMEDOUT`）都不可能被判成 `timeout`。

### 4.2 未覆盖

| 未覆盖项 | 位置 | 后果 |
| --- | --- | --- |
| `/run` 整条（`enqueue` + `runOnce`） | `:683-694`，**无** `withTimeout` | 只有客户端 15 min 预算（`sync-api.ts:1008` → `LONG_REQUEST_TIMEOUT_MS`，`infra/http.ts:51`）。客户端弃等后宿主仍在跑一轮——正是 `sync-v2.ts:544-546` 与 `route-support.ts:138-141` 记的 ADV-2 同型竞态 |
| `/tasks` POST（控制动作） | `:482-490`，`timeoutMs:null` | 同上（`cancelTask` 卡住时无上界） |
| `/restore` 写 | `:561-564`，`timeoutMs:null` | 刻意如此（写不能半途弃等） |
| 引擎内部：`local-readers.ts` 全部 `readdir`/`readFile`、`ledger`、`baseline-store`、`task-queue` | 全文件 | 无自带预算；只能靠路由 30 s 兜。`/devices`、`/dashboard` 在慢盘/Junction 上会撞 30 s ⇒ `timeout` 信封（可重试），但丢的是「是哪个文件卡住」 |
| `executor.ts` 对象循环 | `:330-588` | 逐对象无预算；断网时单对象卡到 provider 自己的超时（git 120 s、http `DEFAULT_SYNC_TIMEOUT_MS=120_000`，`src/sync/transport.ts:301`）才退 |
| `diff-source.ts` 的 `Promise.all` 三路并发 | `:261-265` | 三路各自无预算（`scanLocal` 无、`observeRemote` 有 observe deadline、`baseline.read` 无）；慢在 `scanLocal` 时 `observe` 早已返回也白等 |

### 4.3 两个预算相等造成的同因双信封（SYNC-DATA-06）

`/diff` 宿主预算 `PROVIDER_READ_TIMEOUT_MS = 120_000`（`sync-v2.ts:123`），observe 自身 deadline 缺省也是 `DEFAULT_SYNC_TIMEOUT_MS = 120_000`（`providers/observe.ts:221` ← `transport.ts:301`）。

同一根因（远端 120 s 无响应）落在两条路上：

- observe 先超 → `SyncTransportError{kind:'timeout'}` → `port.ts:262` `wrapSourceError(...,'diff-source-failed')` → 路由 `reasonFromError` 判不出 ⇒ **`503 state-unreadable`**，文案「本机同步状态读不出来（文件损坏或权限不足）」。
- 路由 `withTimeout` 先超 → **`503 timeout`**，文案「读取超时：本机繁忙，或状态文件被其他进程占着」。

两者差一个「可重试」语义（契约 `docs/contracts/sync-v2-api-v1.md` §1 把 `timeout` 定为可重试、`state-unreadable` 定为「状态损坏／门拒绝」）。谁先赢 = 竞态 → 结论强度 `需运行时日志`。

## 5 引擎侧：哪条错误在到达路由前就被换了脸

| 编号 | 位置 | 被压平的东西 | 用户可见后果 | 强度 |
| --- | --- | --- | --- | --- |
| SYNC-DATA-E1 | `src/sync/v2/engine/port.ts:228-231` | `wrapSourceError` 把**除** `SyncV2EngineError` / `SyncV2NotFoundError` 外的一切异常重写成 `diff-source-failed` 等码；原 `kind:'timeout'` / `retryable` 不进 message | 见 SYNC-DATA-01：可重试超时变不可重试 `state-unreadable` | 已读源码 |
| SYNC-DATA-E2 | `port.ts:217-226` `mapQueueError` | 队列的 `task-not-found` → `SyncV2NotFoundError`（404）；`queue-corrupt` / 其它 → `queue-failed`。**`cancelTask` 的「任务已是终态」也走 404 或 `queue-failed`**，语义不同却都非 200 | 取消已完成任务 → 界面说「找不到这条记录」 | 已读源码 |
| SYNC-DATA-E3 | `port.ts:301-309` `countFailedTasks` | 队列 `list()` 失败只影响 `failedTasks` 一格的计数；`dashboardCounts` 其它四格来自 `gatedPreview` | dashboard 任一格失败 = **整条** 503（`assertCount` 只是形状校验，不兜错）—— 精确说：这里不吞错，但会把「只失败一格」放大成「五格全无」 | 已读源码 |
| SYNC-DATA-E4 | `executor.ts:331-337` | 用户取消被标成 `SyncTransportError{kind:'timeout', code:'provider-aborted'}` | 若这条错误走到 `classifyError`（`coordinator/errors.ts:158`），会被判 `transient`（可重试）⇒ 取消被记成「稍后重试」。`runner.ts:299-302 / 311-313` 用 `isAborted` 提前拦住，只在「信号已翻真」时有效 ⇒ 竞态窗口存在 | 需运行时日志 |
| SYNC-DATA-E5 | `runner.ts:287-315` | `runSync` 抛出的任何错误 → `record(task, toTaskError(classifyError(error)))`（`:314`），**只进任务账本**；`runPending` 照常返回 `{failed:1}` | 路由侧只看到 `report.failed`，`/run` 仍回 `200 available:true`。`channel-unconfigured` / `encrypted-channel-unsupported` / `remote-observer-unavailable` 这些**配置级**错误全部走这条路 | 已读源码 |
| SYNC-DATA-E6 | `sync-entry.ts:154-168`（客户端） | `errorKindsOf` 只取 `row.error.kind`，**丢弃 `row.error.message`**（该字段确实在行里：`src/ui/sync-v2/read-models.ts:166`） | 与 E5 合起来 ⇒ 用户只看到「v2 同步失败：0 成功 / 1 失败」，真因（未配置通道）永远不出现 | 已读源码 |
| SYNC-DATA-E7 | `assemble.ts:145-148` | `defaultReadChangeRecords` 把 `ledger.readRecords(txId)` 的 `null` 变成 `[]` ⇒ `buildUndoPlan` 返回 `null`（`sources.ts:414`）⇒ `port.ts:441` 抛 `NotFoundError` | 「账本读不出」与「这个事务不存在」合成同一条 `404 not-found`。契约 §3 只承诺「缺 `.done` ⇒ 404」，**没承诺「读坏 ⇒ 404」** | 已读源码 |
| SYNC-DATA-E8 | `runtime.ts:505-526` | `makeLazySyncV2Groups` 的 `initialised ??= makeSyncV2Runtime(options)`（`:516`）**失败不重置**（对比 `host-run.ts:106-113` 明确重置） | 装配期失败（未配置通道）被永久缓存 ⇒ 同一进程内配好通道后仍一直失败，必须重启。**当前无路由可达**（`engine.runSync` 没有端点，`src/index.ts:2757` 只用于 `syncV2Engine`），但接线即成缺陷 | 已读源码 |
| SYNC-DATA-E9 | `local-readers.ts:189-196` | `identityOnce ??=` 同样缓存 rejected promise；`:255-258` 的 `void identity().then(...)` **无 `.catch`** | `sync-state.json` 读坏一次 ⇒ `/devices`、`/dashboard` 在本次进程内永久 `state-unreadable`；且该 `void` 分支一旦 reject 就是未处理拒绝 | 已读源码（粘滞）/ 需运行时日志（未处理拒绝是否真被触发） |
| SYNC-DATA-E10 | `executor.ts:698-715`、`:747-750` | 回滚失败被吞两次：`adapter.applyItem(...).catch(() => undefined)`、`finalizeApply(...).catch(() => undefined)`、外层 `catch {}` 无日志 | 原错误照旧上抛，但「回滚也没成功 ⇒ 本机可能处于半写状态」这条**永不出现在任何出口** | 已读源码 |
| SYNC-DATA-E11 | `assemble.ts:53` `engines` 单例 + `runtime.ts` 独立实例 | `syncV2Engine`（`index.ts:2757`）与 `syncV2Run`（`:2758`）各建一套 runtime（两个 `makeSyncV2Runtime` / `makeLazySyncV2Groups`），只有队列按 `syncDir` 共用（`queue-registry.ts`） | 同一时刻 `/devices` 的观测与 `/run` 的观测来自两套 observer/基线实例；错误也是一半一半。不是本文主诉，但与「错误口径唯一」直接相关 | 已读源码 |
| SYNC-DATA-E12 | `port.ts:206-208` `describeError`、`kit.ts:93-95` `errorMessage` | 两处都是 `error instanceof Error ? error.message : String(error)`：把异常**降维成字符串**，`code` / `kind` / `retryable` / `errno` 全部消失。`wrapSourceError`（`port.ts:230`）再把它塞进 `sync-v2-engine:<code>: <字符串>`，之后谁都拿不回原结构 | 路由只能把整个字符串当 `detail` 交出去；客户端无法按码分支。**唯一正面反例**：`sync-v2.ts:245-248` 的 `runFailureDetail` 先读 `error.code` 再退回 `errorMessage` —— 这条口径应推广，而不是只用在 `/run` 的一个 catch 里 | 已读源码 |

## 6 客户端：形状判据只有一条，所以只剩三档

`syncV2Answer`（`sync-api.ts:1066-1075`）的判据 = `typeof body.available === 'boolean'`。所以：

1. 是信封 → 原样返回，`available:false` 是**正常答案**（`v2-labels.ts:102-109` 映射五个人话 + `unknown` 兜底）。
2. 非信封 + `status>=400` + 有 `error` 字符串 → 结构化拒绝（保留 `code`）。
3. 其余（含 2xx 的陌生 JSON、网关兜底页）→ `error.httpInvalidJson`「HTTP {status}: 无效的 JSON 响应」。

由此产生的客户端侧压平：

| 编号 | 位置 | 现象 | 强度 |
| --- | --- | --- | --- |
| SYNC-DATA-C1 | `sync-api.ts:1195-1198` | `previewDiff` 只有 `code !== undefined` 才认 request-failed；**A2/A3 这两类真实成因（405 / 坏请求体）没有 code ⇒ 显示「宿主回的不是差异数据，通常是宿主版本或代理的问题」**（`sync-locales.ts:685`）。这正是把「客户端把体写坏了」指向「宿主/代理」的误导 | 已读源码 |
| SYNC-DATA-C2 | `src/ui/sync-restore.ts:176-183` | 423 与网络错误在恢复结果页同为 `request-failed`；`code` 不进 `RestoreItemOutcome` | 已读源码 |
| SYNC-DATA-C3 | `src/client/sync/use-sync-progress.ts:101-103` | 进度轮询的任何异常 → `setState({progress:null})`，进度条静默消失；同一状态若来自 `available:false`（`:97-100`）也是同一处理 | 已读源码 |
| SYNC-DATA-C4 | `sync-entry.ts:213-215` | `unavailable` 分支把**裸机器码**塞进 toast：`v2 未执行：state-unreadable`（模板 `sync-locales.ts:478`）。`v2-labels.ts:112` 的 `unavailableReasonKey` 有映射能力，但这条路没用它 | 已读源码 |
| SYNC-DATA-C5 | `use-sync-progress.ts:115-126` + `use-sync-panel-controller.ts:945-947` | 取消失败现已上报（`toast.syncCancelFailed` + 细节），**这是良性的**——记录在此是为了标明「P1-11 的静默吞错已修，别当成现存缺陷」 | 已读源码 |

## 7 需要真机日志才能定的四件事（UNVERIFIED，不外推）

| 编号 | 待定事实 | 需要什么证据 |
| --- | --- | --- |
| SYNC-DATA-U1 | A6（写完再写 → `ERR_HTTP_HEADERS_SENT`）在真实宿主里到底是「连接被断」还是「空体 400」 | 宿主 `host.log` + 客户端 `ConfigManagerApiError.status` 实测值（现有单测都是 `withMutationGate: (_op, h) => h` 桩，无法覆盖 gate 收尾抛错） |
| SYNC-DATA-U2 | SYNC-DATA-06 的竞态实际由谁赢（观察日志里 `sync-v2-provider-read-timeout` 与 `diff-source-failed` 的出现比例） | 一次真实弱网 `/diff` 的宿主日志 + 客户端 detail |
| SYNC-DATA-U3 | E4 的 `provider-aborted` 是否真会以 `retryable:true` 落进账本（取决于取消时刻 `signal.aborted` 是否已翻真） | 真机「取消大分区」的任务 `error.kind/retryable` 快照 |
| SYNC-DATA-U4 | E9 的未处理拒绝是否真的能让进程退出（Node 版本相关） | 真机 stdout/stderr 与进程存活时间 |

另：`/run`、`/restore` 在无宿主预算的情况下跑到 15 min 客户端弃等之后宿主侧究竟停在哪一步 —— 静态只能说「不会停」，停在哪属 `UNVERIFIED`。

## 8 给锁口径的输入：客户端必须识别的错误形状

> **参考件、非契约。** 当前契约有两份：`docs/contracts/sync-v2-api-v1.md`（信封与状态码）与 `docs/contracts/sync-v2-error-map.md`（失败应答 → 客户端可判别形状，`SYNC-LOCK-01`，commit `1c9fec8c`）。本节是本文的**派生产物**，供「锁口径」起草形状判据与接线时取用；与那两份冲突时以契约为准。
> 已与 `sync-v2-error-map.md` 的三条硬规则对齐：423 在缺 `code` 时必须留白为 `unknown`（§6 第 3 步）、不得用状态码反推「被锁挡」（§8 第 2 条）、未知 `code` 保留原文（§5 末条）。本文的差异只在**范围**：那一份定义「怎么读失败应答」，本文补「哪些应答压根不是信封、以及原因码在哪一跳被丢掉」。
> 判据列（`httpStatus` / `是否 JSON` / `code` / `message`）都在工作区快照上逐行核过。

| # | 场景 | 谁写出 | httpStatus | 是 JSON | body 关键字段 | `code` | `message` 内容 | 客户端当前落点 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F1 | 写门被占 / SAFE MODE / 残留锁 | `kit.ts:147` | **423** | 是 | `{error, code}` | `mutation-locked` | 宿主本地化人话（不含 op/reason/detail） | `hostRejectionError`：码保留、附 `error.mutationLockedHint`；push/pull 路径丢码（§3 第 7 跳） |
| F2 | 事务未收敛 | `kit.ts:152` | **423** | 是 | `{error, code}` | `transaction-recovery-required` | 事故恢复指引 | 同上，附 `error.transactionRecoveryHint` |
| F3 | 锁分类四值中的另外三个 | **宿主尚未下发** | 423（预期） | 是 | `{error, code}` | `mutation-safe-mode` / `mutation-lock-stale` / `mutation-lock-unavailable` | — | 客户端**已建映射**（`sync-api.ts:1019-1021`）、**已能产生**（`env-lock.ts:1607` `lockSkipToken`），但热路径的 423 上行恒为 `mutation-locked` ⇒ **口径缺口在宿主侧，不在客户端** |
| F4 | 参数非法 | `sync-v2.ts:357-360` 等 | 400 / 404 / 501 / 503 | 是 | **信封** `{available:false, reason, detail?, state?}` | 无（用 `reason`） | `reason` ∈ 契约五码 | 正常答案，`v2-labels.ts:102-109` 映射人话 |
| F5 | 请求体不是 JSON 对象 | `kit.ts:193` → `writeRouteError` | **400** | 是 | `{error}` | **无** | `invalid JSON body` | 非信封。按 `error-map` 落 `kind:'client'`（可分流、不可细分）；`/diff` 仍显示「宿主回的不是差异数据」（C1）。**建议补 `code`**（如 `body-invalid`）——这是契约外的输入建议，不是契约要求 |
| F6 | 方法不在白名单 | `kit.ts:313` | **405** | 是 | `{error}` | **无** | `method not allowed: <METHOD>` | 同 F5 |
| F7 | 访问面拒绝 | `kit.ts:309` | **401 / 403** | 是 | `{error, code}` | `loopback-only` 家族（`core/access-mode.ts`） | 人话 | 码保留但无 hint（不在 `HOST_REJECTION_HINTS`） |
| F8 | 宿主未接线 | `sync-v2.ts:332`、`:674` | **501** | 是 | **信封** `engine-not-implemented` | 无 | `detail` = ASCII 碎片 | `not-wired`（`toast.syncV2NotWired`） |
| F9 | 读不出 / 超时 | `sync-v2.ts:294-297` | **503** | 是 | **信封** `state-unreadable` / `timeout` | 无 | `detail` = 异常原文 | 人话；但引擎超时也被归到 `state-unreadable`（SYNC-DATA-01） |
| F10 | 写完再写（窄口） | `kit.ts:100-107` | **不可靠** | 可能否 | 可能空体 | — | — | `error.httpInvalidJson` 或连接层错误 —— **UNVERIFIED**（§7-U1） |
| F11 | 反代/网关兜底页 | 非本插件 | 任意 | **否** | 无 | — | — | 404 → `error.apiPathMissed`；其余 → `error.httpInvalidJson`（`http.ts:367-371`） |

由该表推出的三条判据建议（供锁口径取舍，非契约条文）：

1. **信封判据要加第二条**：`available` 布尔之外，把「非 2xx 且 `code` 属锁家族（F1–F3）」升格为一等结果，把 `code` 带到 UI；现在 `runSyncV2` 的 423 在 push/pull 两处 catch 被压成 `toast.syncV2Unavailable`，F1/F2 的出口指引永远到不了用户眼前。
2. **`reason` 做闭集校验**：只认 `SYNC_V2_UNAVAILABLE_REASONS` 五码，闭集外落 `unknown`；现在 `sync-entry.ts:213-215` 把裸码直出成「v2 未执行：state-unreadable」。
3. **`detail` 定形状** `<code>: <自由文本>`，客户端只按前缀分支：`reasonFromError` 现在用**消息全等**比三条常量（`sync-v2.ts:294`），所以引擎/provider 超时全落 `state-unreadable`。

## 附录：取证与复核

| 用途 | 命令 | 真实退出码 |
| --- | --- | --- |
| 基线确认 | `git rev-parse --short HEAD`（`08e00938`）、`git status --porcelain` | 0 |
| 改动范围确认 | `git status --porcelain -- src/sync/v2 src/routes/sync-v2.ts src/client/sync docs/evidence`、`git diff --stat -- src/sync/v2/engine src/routes/sync-v2.ts src/client/sync/sync-api.ts` | 0 |
| 逐行取证 | `read` / `grep`（只读，无子进程） | 0 |
| 交付后快照 | `node "$env:USERPROFILE\.dsh\scripts\git-checkpoint.mjs" snapshot "SYNC-DATA-01 交付后补快照（改前快照未取，见汇报）"` → `refs/agent-checkpoints/20261212-234534-SYNC-DATA-01` | 0 |
| 只对本文件的 markdownlint | `npm run docs:lint` 输出中筛本文件名 | 0 命中 |
| 文档路径与索引 | `node scripts/check-doc-paths.mjs` | 1（`missing=0`；`partition-unlisted=3`：本文件 + 他人 `sync-workdir-diagnostics.md` + `sync-v2-error-map.md`，索引行归队长） |
| 契约一致性复核 | `read docs/contracts/sync-v2-error-map.md`（`SYNC-LOCK-01`，commit `1c9fec8c`） | 0（F1–F3 与 §5 码表、§6 判定顺序一致） |

**取证缺口（如实记）**：任务书要求的「改前快照」未取 —— 收到派工前本文已写完并提交（`ac9c52f8`），补的是交付后快照。若需「动手之前」的状态，用该 ref 的前一个受管提交 `08e00938` 即可，未跟踪文件无法回溯，只能以 `ad6775c64daaf` 为准。
