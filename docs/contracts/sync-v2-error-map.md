# 宿主错误应答 → 客户端可判别形状（sync-v2-error-map）

- 适用插件版本：`dsh-config-manager@0.15.0`（与 `package.json` 的 `version` 一致）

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
  readonly reasonKey: string | null // 客户端字典键：原因
  readonly hintKey: string | null   // 客户端字典键：出口指引
  readonly retryable: boolean       // 「用户手动重试」是否有意义
}
```

`describeHostError(input?)` **不抛异常**：任何输入（空、乱、恶意 getter、循环引用）都有返回值。

## 3. `kind` 全集

| kind | 含义 | 典型来源 |
|---|---|---|
| `lock` | 写入门家族：环境锁被占 / SAFE MODE / 残留锁 / 锁不可用 / 未收敛事务 | 423 + 已知 code |
| `auth` | 需要身份或权限 | 401 / 403 |
| `not-found` | 目标不存在 | 404 |
| `conflict` | 状态冲突，需裁决或重取 | 409 |
| `client` | 其余 4xx（参数不合法等） | 400 / 418 / … |
| `server` | 服务端失败 | 5xx |
| `timeout` | 传输层超时（含主动中止） | `TimeoutError` / `ETIMEDOUT` / `ABORT_ERR` |
| `network` | 其余传输层失败 | 断连 / DNS / 证书 |
| `unknown` | **判不出来**：空 body、非 JSON、形状不符、2xx 陌生形状、未知 code | — |

`unknown` 是一等公民，不是兜底垃圾场：它明确表示「不要据此猜处置」。

## 4. `bodyKind` 全集

| bodyKind | 判据 |
|---|---|
| `empty` | `undefined` / `null` / 空串 / 全空白 |
| `html` | trim 后以 `<!doctype html` 或 `<html` 开头 |
| `text` | 字符串且 JSON 解析失败、且不是 HTML |
| `json-object` | 对象，或能解析成对象的字符串 |
| `json-other` | 数组、`null` 字面量、数字等非对象 JSON |

`bodyKind` 与 `kind` 正交：前者是证据形态，后者是语义结论。

## 5. 错误码表（423 家族）

| code | kind | reasonKey | hintKey | retryable |
|---|---|---|---|---|
| `mutation-locked` | `lock` | `history.autosyncReasonMutationLocked` | `error.mutationLockedHint` | true |
| `mutation-safe-mode` | `lock` | `history.autosyncReasonSafeMode` | `error.mutationLockedHint` | false |
| `mutation-lock-stale` | `lock` | `history.autosyncReasonLockStale` | `error.mutationLockedHint` | false |
| `mutation-lock-unavailable` | `lock` | `history.autosyncReasonLockUnavailable` | `error.mutationLockedHint` | true |
| `transaction-recovery-required` | `lock` | `null`（用 `serverMessage`） | `error.transactionRecoveryHint` | false |

- 四个 `reasonKey` 复用 `src/client/sync/history-model.ts` 已在用的键，不新造字典；`hintKey` 复用 `src/ui/i18n.ts`。
- 未列出的 code **一律 `unknown`**，`code` / `serverMessage` 原文保留，不套用锁家族文案。
- 锁分类 → 机器码的映射在 `src/routes/sync-v2-error-map.ts` 的 `lockCodeOf()`，与 `src/utils/env-lock.ts` 的 `lockSkipToken()` 逐值一致（由 SYNC-LOCK-17 钉住）。

### `retryable` 的口径

`retryable` 回答的是「**用户手动重试**有没有意义」，不是「要不要自动补偿」。

`src/sync/autosync-backoff.ts` 的 `isTransientLockSkipReason()` 只认 `mutation-locked`——那是**自动**退避调度的判据，避免对「不可用 / 残留」空转。两者不是同一问题，不许互相替代：

- `mutation-lock-unavailable` 文案本身写着「稍后重试」，所以手动重试有意义（true），但它不排自动补偿（false）。
- `mutation-safe-mode` / `mutation-lock-stale` 手动重试也无意义（false）：入口在「事故恢复」。

## 6. 判定顺序（不变量，改动即破坏客户端分流）

1. 有 `transportError` → `timeout` / `network`，`httpStatus` 保留但 `code` 恒 `null`（没有应答可读时不许从 body 取业务码）。
2. 非 2xx（或状态码缺失）+ 宿主错误包有非空 `code` → 按 code 精确分类；未知 code → `unknown` 且保留原文。
3. 其余 → 按状态码大类兜底，**但 423 必须留白为 `unknown`**。

第 3 步的 423 例外是硬规则：状态码单独不能证明「是被锁挡的」。反代 / 网关的 423 错误页与宿主写入门是两回事，误判成 `lock` 会把用户引向「等一会」而不是「去处理」。

## 7. 客户端必须保留的字段

失败应答**至少**要保留这七项，缺一项就必然丢失可诊断性：

`kind`、`httpStatus`、`code`、`serverMessage`、`bodyKind`、`reasonKey`、`hintKey`。

具体约束：

- `code` 与 `serverMessage` 必须**逐字保留宿主原文**。宿主已按锁分类本地化过文案，客户端再猜一遍只会更差。
- `code` 未知时也要留：它是升级宿主 / 提 issue 时唯一的线索。
- `snippet` 只用于诊断，**不得直接渲染给用户**（它含原始结构、可能带路径；虽已脱敏但不保证全净）。
- 不得把 `HostErrorView` 压成一个字符串再往上抛——那正是当前 bug 的形态。

## 8. 禁止的压平行为

1. 把四值锁码合并成一个（例如统一写 `mutation-locked`）。
2. 用状态码 423 反推「被锁挡」。
3. 把 HTML / 纯文本兜底页说成业务拒绝（「另一个写操作在跑」是最坏的一种误判）。
4. 吞掉未知 code，或把它塞进锁家族套用别人家的文案键。
5. 在 2xx 上按 `code` 分流（2xx 带 `{error, code}` 是陌生形状）。
6. 用 `reasonKey` 覆盖 `serverMessage`：前者是客户端字典键，后者是宿主按分类本地化的真相。

## 9. 接线卡

| 位置 | 动作 |
|---|---|
| `src/routes/kit.ts` 的 `writeMutationError()` | 把写死的 `'mutation-locked'` 换成 `lockCodeOf(error.reason)`（一行）；`op/reason/detail` 仍只进 `log.warn` |
| `src/client/sync/sync-api.ts` 的 `syncV2Answer()` / `hostRejectionOf()` | 改调 `describeHostError({ httpStatus, body })`，据 `kind` / `retryable` 分流 |
| `src/sync/autosync-backoff.ts` 的 `isTransientLockSkipReason()` | 保持现状；与本模块 `retryable` 是**两个问题**，不要合并 |

两处接线都不在本契约的改动范围内（共享文件各有写者），本模块只提供纯函数与表。

## 10. NOT VERIFIED

| 项 | 为什么未验证 | 怎么继续验 |
|---|---|---|
| 423 出口真的逐值下发 | `src/routes/kit.ts` 属共享文件，本轮只读未改 | 接线后跑 `tests/route/kit-mutation-error.test.ts`，补一例断言 SAFE MODE → `mutation-safe-mode`；再真机点「从远端合并到本机」看 toast 是否说清 SAFE MODE |
| 客户端已按 `kind` 分流 | `src/client/sync/sync-api.ts` 属他人改动区 | 接线后把 S-42 / S-43 改为经 `describeHostError`，并补「423 + HTML → 不判 lock」一例 |
| 端到端 toast 文案 | 上面两处都未接线，链路仍是旧的 | 两处接线完成后，真机跑一次 SAFE MODE 下的同步合并，确认提示指向「事故恢复」而非「稍后重试」 |
| `npm run arch:unused` 干净 | 该命令在本轮改动**之前**就 exit 1（既有未使用导出/文件），非本模块引入 | 接线后重跑，确认输出里不出现 `sync-v2-error-map` |

已由单测钉住的部分：21 例，覆盖 423 四值逐值、未收敛事务、423 + HTML、423 + 纯文本、2xx 陌生形状、2xx 带 code、未知 code、状态码大类、缺 code 只有 message、空 body 三态、超时、断连、字符串化 JSON、片段截断与三形态脱敏、与 `lockSkipToken` 的一致性、描述符穷举、纯函数性。
