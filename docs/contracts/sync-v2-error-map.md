# 宿主错误应答 → 客户端可判别形状（sync-v2-error-map）

> 定位：对外数据格式与协议契约 ｜ 真源：src/schema/ 与 tests/conformance/ ｜ 最后核对：2026-12-27

- 适用插件版本：`dsh-config-manager@0.20.0`（与 `package.json` 的 `version` 一致）

本契约定义**一条失败应答该怎么被读懂**：输入是 HTTP 状态码 + 原始应答体（文本或对象）+ 可选传输层错误，输出是客户端可直接分流的稳定形状。

实现只有一份：`src/routes/sync-v2-error-map.ts`（纯函数、零 runtime 依赖）。本文件是它的可读副本；两者冲突以代码与 `tests/route/sync-v2-error-map.test.ts` 为准。

## 1. 为什么需要这份契约

用户实测报障：点「从远端合并到本机」，界面说 `HTTP 423：无效的 JSON 响应`。

真因一条链走完才看得见：

1. `POST /sync/v2/run` 过写入门（`src/routes/sync-v2.ts` 的 `withMutationGate('sync-v2-run')`）；
2. 门是**非阻塞取锁**，拿不到就抛 `EnvironmentLockUnavailableError`，其 `reason` 有五种分类；
3. 唯一映射点 `src/routes/kit.ts` 的 `writeMutationError()` 把它写成 `423 {error, code:'mutation-locked'}`——
   **`reason` 只进日志，分类在这里被拍平**；
4. 客户端只认「带布尔 `available` 的 body」，于是有原因、有机器码的应答被降级成「无效的 JSON 响应」。

第 3 步是真问题：分类能力（`src/utils/env-lock.ts` 的 `lockSkipToken()`）与客户端字典键都已存在，缺的只是保真转换。后果不是显示难看，而是**处置方向错**：SAFE MODE 被说成「另一个任务在跑，稍后重试」，用户重试一百次也不会好——它的出口在「事故恢复」。

现场证据（2026-12-12 实测，可作为判据基线）：历史日志 `mutation lock blocked: op=sync-v2-run reason=locked detail=owner op=autosync pid=1876 (heartbeat fresh)`；当场采样 `environment.lock` 的 `op` 是 `sync-push`、`pid` 7676，heartbeat 持续刷新，约 73s 后释放。也就是说这一类确实「等一会就好」，而 SAFE MODE / 残留锁不是。

## 2. 输入与输出

```ts
interface HostErrorInput {
  readonly httpStatus?: number      // 应答状态码；传输层失败时缺省
  readonly body?: unknown           // 原始文本 or 已解析对象
  readonly transportError?: unknown // fetch 抛出值
}

interface HostErrorView {
  readonly ok: false                // 恒为 false：它只描述失败
  readonly kind: HostErrorKind      // 语义分类，决定界面给什么处置
  readonly httpStatus: number | null
  readonly code: string | null      // 宿主 code 原文，未知也保留
  readonly serverMessage: string | null // 宿主 error 原文
  readonly bodyKind: BodyKind       // 证据形态
  readonly snippet: string | null   // 脱敏 + 截断的诊断片段
  readonly reasonKey: string | null // 客户端字典键：原因（per-code，已存在）
  readonly hintKey: string | null   // 客户端字典键：出口（per-code，已存在）
  readonly retryable: boolean       // 「用户手动重试」是否有意义
  readonly suggestedActionKey: string // 建议动作键（per-kind，待落地）
}
```

`describeHostError(input?)` **不抛异常**：任何输入（空、乱、恶意 getter、循环引用）都有返回值。

## 3. `kind` 全集

| kind | 含义 | 典型来源 |
|---|---|---|
| `retryable-now` | 锁被**活着的写操作**短暂占用，持有者释放后重试成功概率高 | `mutation-locked` |
| `blocked` | 被挡住且**等不会好**：残留锁 / SAFE MODE / 锁不可用 / 未收敛事务，以及任何未知 code | 其余 423 + 未知 code |
| `auth` | 需要身份或权限 | 401 / 403 |
| `not-found` | 目标不存在 | 404 |
| `conflict` | 状态冲突，需裁决或重取 | 409 |
| `client` | 其余 4xx（参数不合法等） | 400 / 418 / … |

| `server` | 服务端失败 | 5xx |
| `timeout` | 传输层超时（含主动中止） | `TimeoutError` / `ETIMEDOUT` / `ABORT_ERR` |
| `network` | 其余传输层失败 | 断连 / DNS / 证书 |
| `unknown` | **判不出来**：空 body、非 JSON、2xx 陌生形状、423 无业务包 | — |

`retryable-now` 与 `blocked` 是**互斥且穷尽**的两档锁结论：一条 423 应答要么「等一会就好」，要么「等也没用」。不存在第三档，也不许用 `unknown` 偷懒代替（`unknown` 只留给「连是不是业务拒绝都判不出来」的场景）。

## 4. `bodyKind` 全集

| bodyKind | 判据 |
|---|---|
| `empty` | `undefined` / `null` / 空串 / 全空白 |
| `html` | trim 后以 `<!doctype html` 或 `<html` 开头 |
| `text` | 字符串且 JSON 解析失败、且不是 HTML |
| `json-object` | 对象，或能解析成对象的字符串 |
| `json-other` | 数组、`null` 字面量、数字等非对象 JSON |

`bodyKind` 与 `kind` 正交：前者是证据形态，后者是语义结论。

## 5. 判据表

### 5.1 哪个 code 归哪一档

| 输入证据 | kind | 依据 |
|---|---|---|
| `code = mutation-locked` | `retryable-now` | `env-lock` 的 `reason=locked` 唯一表示「被**活着的**写操作持有」；写入门是非阻塞取锁，持有者释放即成功 |
| `code = mutation-safe-mode` | `blocked` | SAFE MODE 是**状态**不是时间问题，等多久都不会自解除 |
| `code = mutation-lock-stale` | `blocked` | 残留锁重试与重启都不自愈，只能显式回收 |
| `code = mutation-lock-unavailable` | `blocked` | 映射层**分不出**「瞬时 IO 抖动」与「权限彻底坏掉」，按 fail-closed 归 blocked |
| `code = transaction-recovery-required` | `blocked` | 需人工 reconcile，重试只会撞同一道门 |
| **任何其它 code** | `blocked` | **fail-closed 硬规则**，见 5.2 |
| 423 但无宿主错误包（HTML / 纯文本 / 空） | `unknown` | 反代 / 网关的 423 错误页不是宿主写入门；状态码单独不构成证据 |
| 2xx + 陌生形状（含无 `available`） | `unknown` | 不是业务拒绝 |
| 有 `transportError` | `timeout` / `network` | 没有应答可读 |
| 其它 4xx / 5xx 且无 `code` | `auth` / `not-found` / `conflict` / `client` / `server` | 状态码大类兜底 |

### 5.2 fail-closed 硬规则

**未知 `code` 一律归 `blocked`，绝不归 `retryable-now`。**

让用户等一个永远不会来的重试，比直接说「被挡住了」更糟：前者消耗的是「再点一次」的耐心，后者至少指向处置入口。这条由 `SYNC-LOCK-08` 与 `SYNC-LOCK-23` 钉住。

### 5.3 判据**不许**来自什么

分类只许用 `httpStatus` / `code` / body 字段三样。以下证据客户端在 423 处**根本拿不到**，也不许据此猜：

- 锁文件的 `age`、`heartbeat` 时间戳、持有者进程是否存活、持有者 `pid` / `op`；
- `serverMessage` 的文案内容（`SAFE MODE 已启用` 写在 `mutation-locked` 的 message 里也不改变档位——文案只展示，不参与分类）；
- 「最近一次是否刚重试过」之类的调用侧状态。

## 6. 错误码表（423 家族）

| code | kind | reasonKey | hintKey | retryable |
|---|---|---|---|---|
| `mutation-locked` | `retryable-now` | `history.autosyncReasonMutationLocked` | `error.mutationLockedHint` | true |
| `mutation-safe-mode` | `blocked` | `history.autosyncReasonSafeMode` | `error.mutationLockedHint` | false |
| `mutation-lock-stale` | `blocked` | `history.autosyncReasonLockStale` | `error.mutationLockedHint` | false |
| `mutation-lock-unavailable` | `blocked` | `history.autosyncReasonLockUnavailable` | `error.mutationLockedHint` | false |
| `transaction-recovery-required` | `blocked` | `null`（用 `serverMessage`） | `error.transactionRecoveryHint` | false |

- 四个 `reasonKey` 复用 `src/client/sync/history-model.ts` 已在用的键，不新造字典；`hintKey` 复用 `src/ui/i18n.ts`。
- 未列出的 code 按 5.2 归 `blocked`，`code` / `serverMessage` 原文保留，不套用锁家族文案键。
- 锁分类 → 机器码的映射在 `lockCodeOf()`，与 `src/utils/env-lock.ts` 的 `lockSkipToken()` 逐值一致（`SYNC-LOCK-17` 钉住）。

### 6.1 `retryable` 的口径

`retryable` 回答「**用户手动重试**有没有意义」，必须与 `kind` 一致：`retryable-now` ⇒ true，`blocked` ⇒ false（`SYNC-LOCK-21` 钉住）。

它**不是** `src/sync/autosync-backoff.ts` 的 `isTransientLockSkipReason()`——后者是**自动**退避调度判据（只认 `mutation-locked`，避免对不可用 / 残留空转）。两者不是同一问题，不许互相替代或合并。

## 7. `suggestedActionKey`

每个 `kind` 配一个建议动作键。10 个键**已落地**在 `src/client/sync/sync-locales.ts`（中英各一份），文案由「诊断条」收口；本契约只定义键名与语义，不持有文案。

| kind | suggestedActionKey |
|---|---|
| `retryable-now` | `sync.lock.retryHint` |
| `blocked` | `sync.lock.blockedHint` |
| `auth` | `sync.error.authHint` |
| `not-found` | `sync.error.notFoundHint` |
| `conflict` | `sync.error.conflictHint` |
| `client` | `sync.error.clientHint` |
| `server` | `sync.error.serverHint` |
| `timeout` | `sync.error.timeoutHint` |
| `network` | `sync.error.networkHint` |
| `unknown` | `sync.error.unknownHint` |

### 7.1 客户端取词顺序（契约）

`src/client/sync/sync-api.ts` 的 `hostActionText()` 按此顺序取，改动即改变用户看到的话：

1. `suggestedActionKey` —— **映射层的唯一意图来源**。前提：`syncT` 已注入 **且** 键确实在字典里。这条把「SAFE MODE」与「等一会就好」真的分成两句话。
2. 回退 `hintKey` 白名单 —— **过渡期的降级通道**：`SyncApi` 没拿到 sync 翻译器时（测试 / 未注入的装配点）仍给一句可用出口，而不是裸键或空串。
3. 都没有 → 只显示宿主给的 `serverMessage`。

**判据只认字典，不认渲染结果**：`makeUiT` 缺键会回退成键名本身（`ui/i18n.ts:1252`），而 `syncT` 缺键的回退策略不归我们控制（可能回退 en、可能回退键名、可能抛）。用「渲染出来像不像一个键」当判据，就是拿状态标签当数据 —— 中英文案哪天写成一样会静默误判。实现用 `Object.hasOwn(syncZh, key)`，由 `S-51` 钉住「不出现裸键 / 空串 / undefined」。

`syncT` 由 `src/client/index.ts` 注入（`ctx.locale.bind(SYNC_NS)`，`SYNC_NS = 'config-manager-sync'`）。不能用 `uiT` 顶替：它只读 `uiZh` / `uiEn`，取 sync 域键会回退成裸键。

与 `hintKey` 的分工：`hintKey` 是 **per-code** 的出口指引（已存在，粒度细）；`suggestedActionKey` 是 **per-kind** 的建议动作（粒度粗，用于按钮文案或徽标）。两者不互相替代。

## 8. 判定顺序（不变量，改动即破坏客户端分流）

1. 有 `transportError` → `timeout` / `network`，`code` 恒 `null`（没有应答可读时不许从 body 取业务码）。
2. 非 2xx（或状态码缺失）+ 宿主错误包有非空 `code` → 查描述符表；命中按表，未命中 → `blocked`（5.2）。
3. 其余 → 按状态码大类兜底，**但 423 必须留白为 `unknown`**。

第 3 步的 423 例外是硬规则：状态码单独不能证明「是被锁挡的」。反代 / 网关的 423 错误页与宿主写入门是两回事，误判成 `retryable-now` 会把用户引向「等一会」而不是「去处理」。

## 9. 客户端必须保留的字段

失败应答**至少**要保留这八项，缺一项就必然丢失可诊断性：

`kind`、`httpStatus`、`code`、`serverMessage`、`bodyKind`、`reasonKey`、`hintKey`、`suggestedActionKey`（外加 `retryable`）。

具体约束：

- `code` 与 `serverMessage` 必须**逐字保留宿主原文**。宿主已按锁分类本地化过文案，客户端再猜一遍只会更差。
- `code` 未知时也要留：它是升级宿主 / 提 issue 时唯一的线索。
- `snippet` 只用于诊断，**不得直接渲染给用户**（它含原始结构、可能带路径；虽已脱敏但不保证全净）。
- 不得把 `HostErrorView` 压成一个字符串再往上抛——那正是当前 bug 的形态。

### 9.1 `detail` 的判据（`describeUnreadableDetail`）

`detail` 会回浏览器，掺进绝对路径就等于泄露本机目录结构。判据顺序写死：

1. **有 `code`** → 只认码。形状合法则原样返回，形如路径 / 整句 → `null`，**不回退 message**
   （码本身就不干净时，message 只会更脏）。合法形状两支：
   - errno 大写：`EACCES` / `EPERM` / `ENOENT` / `ENOTDIR`
   - kebab 小写：`channel-unconfigured` / `diff-source-failed`
2. **没有 `code`**（含空串）→ 才走 message 形状门：先过 `redact()`，再依次过三关——
   单行（不含 `\r` / `\n`）、长度 ≤ 120 字符、按空白切 token 后**任一** token 命中下表即整条拒绝。

| 拒绝形状 | 例 | 为什么 |
|---|---|---|
| 以 `/` 或 `~` 开头 | `/home/u/.dsh/x` | POSIX 绝对路径 / 家目录 |
| 匹配 `^[A-Za-z]:[\\/]` | `C:\Users\me\a.json` | 盘符 |
| 含 `\` | `..\dsh\x` | Windows 路径分隔符 |
| 含 `..` | `../x` | 相对上跳 |
| 含 `=` | `open failed?a=1&token=b` | `--dsn=…` / `?token=…` 这类把参数塞进 message 的形态 |

**词内斜杠不算路径**：`I/O`、`sqlite: disk I/O error` 全部放行。路径的必现特征是 token 边界
（空白前）或盘符 / 反斜杠，不是斜杠本身——按「含 `/` 就拒」会把真实的安全 message 一起拦掉。
宁可丢 detail，也不带路径。

引擎合成的 `detail` 可以是冒号分隔的安全码链（如 `conflict-source-failed: resolve: restore-write-failed`）：
路由只保留开头连续通过同一形状门的段（最多 3 段），碰到路径或整句立即停止。客户端 `describeHostError`
的 `SAFE_DETAIL` 同步接受最多 4 段的冒号安全码链（每段为 ASCII 标识符、≤64 字符），含路径、整句或超长链
一律丢弃。客户端展示时须把已知失败码映射成本地化原因（`v2Conflict.reason.*` 等），不得把裸码直接当作
给用户看的文案。

## 10. 禁止的压平行为

1. 把四值锁码合并成一个（例如统一写 `mutation-locked`）。
2. 用状态码 423 反推「被锁挡」。
3. 把 HTML / 纯文本兜底页说成业务拒绝（「另一个写操作在跑」是最坏的一种误判）。
4. 吞掉未知 code，或把它塞进锁家族套用别人家的文案键。
5. **把未知 code 归进 `retryable-now`**（fail-closed 的底线）。
6. 在 2xx 上按 `code` 分流（2xx 带 `{error, code}` 是陌生形状）。
7. 用 `reasonKey` 覆盖 `serverMessage`：前者是客户端字典键，后者是宿主按分类本地化的真相。
8. 依据锁 age / heartbeat / 进程存活改变档位（客户端拿不到这些证据）。

## 11. 接线卡

| 位置 | 动作 | 状态 |
|---|---|---|
| `src/routes/kit.ts` 的 `writeMutationError()` | 写死的 `'mutation-locked'` 换成 `lockCodeOf(error.reason)`；`op/reason/detail` 仍只进 `log.warn` | **已接线**（SYNC-LOCK-02，`SYNC-LOCK-24/25` 钉住） |
| `src/client/sync/sync-api.ts` 的 `syncV2Answer()` / `hostRejectionError()` | 改调 `describeHostError({ httpStatus, body })`；`kind === 'unknown'` → 不判业务拒绝；出口指引按 §7.1 顺序取 | **已接线**（SYNC-LOCK-02/03，`S-48` / `S-50` / `S-51` / `S-52` 钉住） |
| `src/client/index.ts` 的 `new SyncApi(...)` | 注入 `syncT = ctx.locale.bind(SYNC_NS)`，让 `suggestedActionKey` 能按当前语言取 | **已接线**（SYNC-LOCK-03） |
| `src/client/sync/sync-locales.ts` | 10 个 `sync.lock.*` / `sync.error.*Hint` 键（中英各一份） | **已落地**（由「诊断条」收口） |
| `src/sync/autosync-backoff.ts` 的 `isTransientLockSkipReason()` | 保持现状；与本模块 `retryable` 是**两个问题**，不要合并 | 未动（本就不该动） |

自动重试**不在**本契约范围内（已裁定本轮不加：客户端拿不到锁 age，短退避必空转，长退避等于静默循环）。本模块只负责把「可立即再试」这件事**表达**出来。

**`previewDiff()` 已同口径**（SYNC-LOCK-04）：它同样注入 `syncT`，与其余 9 处一致。此前被 `sync-diff-wiring.test.ts` 的 `W-02` 源码正则钉住调用形状（`\(raw, this\.t\)` 把参数个数也钉死了），已把该正则放宽为 `\(raw, this\.t[,)]` —— 保留「两段分离、以 `raw, this.t` 起头调用」的原意，不再约束参数个数。

`retryable` 仍无消费者：要挂到 `ConfigManagerApiError`（`client/common/infra/http.ts`）才能被界面读到，而那个类没有该字段。不在客户端造死字段。

## 12. 验证状态

| 项 | 状态 | 依据 / 怎么继续验 |
|---|---|---|
| 423 出口逐值下发 | **已验证（单测）** | `SYNC-LOCK-24`（`reason=blocked` → `mutation-safe-mode`）、`SYNC-LOCK-25`（未知 reason → `mutation-lock-unavailable` 兜底） |
| 客户端经 `describeHostError` 解析 | **已验证（单测）** | `S-48`：423 + 字符串化 JSON body 仍解析出原因与出口（旧实现对 `typeof body !== 'object'` 会判成「无效的 JSON 响应」） |
| **两档在界面上真的分开** | **已验证（单测）** | `S-50`：注入 `syncT` 时 `mutation-locked` 与 `mutation-safe-mode` 的最终 message 不同，且各含自己建议的独有措辞（`马上就能过` / `不要干等重试`）；`S-52`：未知 code 同样走 `blocked` 建议 |
| 未注入时安全回退 | **已验证（单测）** | `S-51`：回退 `hintKey` 白名单，message 不含裸键 / `undefined` / 空串，仍带出口指引 |
| 既有行为未回退 | **已验证（单测）** | `S-42`（423 原因+出口）、`S-43`（未收敛事务）、`S-44`（HTML 兜底页）、`S-45`（空 body）、`S-46`（2xx 陌生 JSON）、`S-47`（`previewDiff` 走 request-failed）、`S-49`（纯文本 body） |
| 客户端 `sync/*` 全量 | **已验证** | 371 例全绿 |
| 产物自包含 | **已验证** | `npm run build` 后 `src/client/bundle-selfcontained.test.ts` pass |
| 架构门 | **已验证** | `check:architecture` 0 违规（830 modules / 5047 deps） |
| `suggestedActionKey` 键存在 | **已验证（单测）** | `S-50` / `S-52` 经 `syncT = (k) => syncZh[k]` 取到真实文案；若键缺失会退化成裸键被断言拦下 |
| `previewDiff` 路径的分档文案 | **已验证（单测）** | `S-53`：同一 423 下 `previewDiff` 的 `detail` 与 `runSyncV2` 的 message **逐字相同**，且不含裸键 / `undefined` / 空白 |
| 端到端真机 toast | **NOT VERIFIED** | 需真机：SAFE MODE 下点「从远端合并到本机」，确认提示指向「事故恢复」而非「稍后重试」 |

已由单测钉住：`tests/route/sync-v2-error-map.test.ts` 26 例（映射层 24 + 接线后 kit 出口 2）、`src/client/sync/sync-api.test.ts` 51 例（`S-42`–`S-53`）。

## 13. 引擎级机器码不在本映射

`observation-invalid`、`observation-expired`、`integrity-mismatch`、`integrity-missing`、`integrity-unverified` 等是 Sync V2 引擎/任务级机器码，只经统一信封的 `detail` 或任务错误暴露，不改变本文件定义的宿主 HTTP 错误 `kind` 分类；登记位置见 `docs/contracts/sync-v2-api-v1.md` §8 与 `docs/known-issues/known-limits.md` §36–§37。

## 14. 从某一版恢复对象与安全副本（2026-12-18）

| 场景 | 应答形状 |
|---|---|
| 所选版本清单外/不一致的 `(path,hash)` 或版本快照不存在 | 404 `not-found`；批量整批校验失败时零写入 |
| `snapshotId` / `token` / `planId` 形状非法、批量条目为空/重复/超 200 | 400 `invalid-request` |
| 安全副本退回时盘面已变化（`restore-copy-plan-changed`） | 409 `invalid-request` + `detail: "plan-changed"`（零写入） |
| 版本清单读不出 / 加密锁定 / 归属无法判定 / 副本损坏 | 503 `state-unreadable`（detail 只回安全机器码，不含路径/凭据/原文） |
