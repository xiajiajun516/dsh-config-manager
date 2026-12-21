# issue #221：request-trust 兼容宿主 `connection.admit`（双栈 + 503 映射）

**Goal:** 修复 GitHub issue #221（DSH 0.3.0 局域网访问内嵌面板 403）：`request-trust` 在 `connection.admit` 存在时优先走 `admit`，按 `{peer}` / `{rejection:401|403|503}` 映射为放行或对应拒绝（503 为新增 `host-trust-unavailable`）；`admit` 不存在时保留旧 `connection.requestRejection` 路径，两者都没有时继续严格回环 fail-closed；不改回环优先、旧宿主行为、导出/同步等其它领域。

**依据：** 规划队长派工（2026-12-21，Timeline tree=tree-acb5790468899e35 / tasks=issue-221）与用户确认的口径；适用规则 `AGENTS.md`、`docs/architecture/core.md`、`docs/known-issues/known-limits.md`、`docs/plans/README.md`。

## 0 已核实事实

- `src/routes/request-trust.ts` 当前只读 `connection.requestRejection`：`undefined` → 放行，`401` → `401 unauthorized: browser-session`，其它非 `undefined` → `403 forbidden: untrusted-authority`；`requestRejection` 抛错/缺失或读取 `connection` 抛错 → 记 warn 并退回 `LOOPBACK_ONLY`（`403 forbidden: loopback-only`，code `loopback-only`）。成员调用使用 `candidate.requestRejection(request)` 保留 `this`。
- `src/routes/kit.ts`：`RequestRejection.status` 当前类型 `401 | 403`；`endpoint()` 对非回环请求调 `delegatedTrust(req)`，拒绝时 `writeJsonError(res, rejection.status, rejection.message, rejection.code)`（`{error, code}` 形状，`writeJsonError` 接受任意数字 status）；回环请求在 `requestRejection()` 内先 `isLoopbackRequest` 放行，不调 resolver。文件头计数注释 99/92 为并行队既有未提交改动，须保留不动。
- `src/core/access-mode.ts`：三个访问方式码 `loopback-only` / `untrusted-authority` / `browser-session`，`isAccessModeCode` 只认这三个（`src/core/access-mode.test.ts` 有「不再多认第四个码」的守卫）；`src/client/common/infra/access-mode.ts` 按 `isAccessModeCode` 加旧文案兜底判定，新 503 码不在其中且 status=503 不会命中 `status===403 && /loopback-only/`，客户端无需改动即可按普通请求失败展示。
- 宿主类型（本机 `node_modules/@deepseek-ai/dsh-client-connection/lib/types/rpc.d.ts:100-104,163-186`）：`PeerAdmission = { peer: PeerScope } | { rejection: 401 | 403 | 503 }`；`HostConnectionHandle.admit(request: ConnectionTrustRequest): PeerAdmission` 同步返回；`ConnectionTrustRequest` 需要 `headers`/`method`/`url`/`socket`，`IncomingMessage` 具备这些成员可直传；`requestRejection` 在 DSH 0.3.0 已移除。
- `src/index.ts:2662` 已调用 `installHostRequestTrust(ctx, host.log)`，路由接线无需改动；`request-trust.ts` 现有 `TrustInstallContext`/`HostConnectionLike` 结构类型允许只增加 `admit?` 成员，不 import `@deepseek-ai/*`（架构守卫 `dsh-package-placement`）。
- 旧测试 `tests/route/request-trust.test.ts` 覆盖 `requestRejection` 缺失/401/403/undefined/抛错/this/端点围栏/回环不解 resolver/安装器重载；均须保留通过。`src/routes/kit.test.ts` 测 `requireJsonObject`/`writeJson`，无冲突。
- 文档提及 `requestRejection` 的活文档：`docs/architecture/core.md:47,49`、`docs/known-issues/known-limits.md:59`（历史审计/归档不改）。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 在 `src/core/access-mode.ts` 新增常量 `HOST_TRUST_UNAVAILABLE_CODE = 'host-trust-unavailable'`，**不**加入 `AccessModeCode`/`ACCESS_MODE_CODES`/`isAccessModeCode` | 503 是宿主校验服务暂不可用（可重试），不属于三种访问方式拒绝；客户端不会误报访问方式提示 |
| 2 | `src/routes/kit.ts` 仅把 `RequestRejection.status` 扩为 `401 \| 403 \| 503`（同步注释），不改 `writeJsonError` 形状与围栏顺序 | 503 经同一 `{error, code}` 出口；其它路由/计数改动不碰 |
| 3 | `request-trust.ts` 运行时先读 `candidate.admit`：是函数则只走 `admit`（不调用也不读取 `requestRejection` 属性）；`admit` 非函数才在独立 try 内读取 `candidate.requestRejection`，是函数走旧映射；都没有/读属性抛错 → `LOOPBACK_ONLY` | 双栈兼容；旧宿主/旧 DSH 不变；新宿主只走 `admit`，未来旧属性变抛错 getter 也不误伤可用 `admit` |
| 4 | `admit` 同步调用 `admitFn.call(candidate, request)`（保留 `this`，传原 `IncomingMessage`）；结果严格校验：非对象/数组/thenable/同时含 peer 与 rejection/两者皆无/`peer` 不是非 null 非数组 object → 记一条不泄密的 warn 并 `LOOPBACK_ONLY`；`{peer: object}` 无 rejection → 放行；`rejection` 只认数字 401/403/503（字符串/其它数字/未知值 → warn + `LOOPBACK_ONLY`） | 宿主返回畸形/抛错时 fail-closed；不把任意返回值当放行 |
| 5 | 503 映射：`{ status: 503, message: 'service unavailable: host-trust-unavailable', code: HOST_TRUST_UNAVAILABLE_CODE }` | 用户口径：HTTP 503、新机器码、英文 ASCII、可重试语义 |
| 6 | `admit` / `requestRejection` 抛错及读 `connection` 抛错的 warn 用 `redact(describe(error))`；畸形返回值 warn 为固定文案（不含请求 headers 或返回值内容） | 不泄漏 cookie/authorization/异常原文里的敏感值；沿用项目脱敏口径 |
| 7 | 旧 `requestRejection` 分支映射与告警文案保持原样（仅 `describe` 过 `redact`，普通文本不变）：`undefined`→放行、`401`→browser-session、其它非 `undefined`→untrusted-authority | 旧测试与旧宿主行为不回归 |
| 8 | 文档最小更新 `docs/architecture/core.md`、`docs/known-issues/known-limits.md` 的 `requestRejection` 专述为 `admit` 优先/旧回退/503；`CHANGELOG.md` Unreleased Fixed 追加一条双语；计划三件套落 `docs/plans/2026-12-21-issue-221-connection-admit/` | 行为文档与用户可见说明同轮；不改历史归档/审计与 inventory |

## 2 改动面

- `src/core/access-mode.ts`：新增 `HOST_TRUST_UNAVAILABLE_CODE` 常量（不加入访问方式码集合）。
- `src/routes/kit.ts`：`RequestRejection.status` 扩为 `401 | 403 | 503` 及注释（保留既有计数注释改动）。
- `src/routes/request-trust.ts`：`HostConnectionLike.admit?`；双栈 resolver；`admit` 返回值校验与 503 映射；`LOOPBACK_ONLY` 兜底；warn 脱敏与畸形固定文案。
- 测试：`tests/route/request-trust.test.ts`（扩展 `admit` 全矩阵、优先级、fail-closed、端点级 401/403/503、回环不调 resolver、warn 不泄密）；`src/core/access-mode.test.ts`（新增常量与「不属三码」断言）。
- 文档面：`docs/architecture/core.md`、`docs/known-issues/known-limits.md`、`CHANGELOG.md`、`docs/plans/2026-12-21-issue-221-connection-admit/` 三件套。
- 不改：`src/client/**`、`src/ui/**`、`src/index.ts`、`src/routes/*` 其它文件、统一页三队/并行未提交文件、`src/sync/v2/**`、`src/sync/git/**`、`src/adapters/skills.ts`、`src/core/analyzer*`、`src/adapters/plugins.ts`、`src/utils/zip.ts`、`src/core/consult-source.ts`、他队计划、`.archify/`、`docs/audits/agent-context-inventory.generated.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 只有 `admit` 时：`{peer:...}` 放行；`rejection` 401/403/503 精确映射状态/机器码/文案（503 为 `503` + `host-trust-unavailable` + `service unavailable: host-trust-unavailable`）；`admit` 收到原 request 且 `this` 保持；抛错/畸形（null、字符串、数组、`{}`、同时 peer+rejection、`{rejection:418}`、`{rejection:'503'}`、Promise/thenable）→ 记 warn 并 `LOOPBACK_ONLY` 403；warn 不含请求敏感值 |
| AC2 | 只有旧 `requestRejection` 时，既有 401→browser-session、其它非 undefined→untrusted-authority、undefined→放行、抛错→warn+LOOPBACK_ONLY 行为保留；两者都有时优先 `admit` 且旧方法不被调用；两者都无/connection 非对象/读服务抛错→`LOOPBACK_ONLY` |
| AC3 | `endpoint()` 级集成：非回环 401/403/503 响应形状为 `{error, code}` 且 503 body code=`host-trust-unavailable`；被拒时 handler 不执行；peer 放行时 handler 执行；回环请求不调用 resolver/admit |
| AC4 | `HOST_TRUST_UNAVAILABLE_CODE === 'host-trust-unavailable'` 且不在 `isAccessModeCode` 三码中；`access-mode.test.ts` 原断言保持；`RequestRejection.status` 含 503；无 `@deepseek-ai/*` import/架构违规 |
| AC5 | 文档与 CHANGELOG 同轮更新（保留他队条目）；计划三件套状态 done、AC 逐条 PASS、`node scripts/check-plans.mjs` 过；`npm run typecheck`、相关测试、`npm run arch:check`、文档单项守卫通过；`check:docs`/`check:all` 若被 inventory 过期或并行改动阻断则如实记录归属 |

## 4 边界 / 风险

- `admit` 返回 Promise/thenable 视为畸形 fail-closed：宿主类型是同步返回；异步挂起不能放行。
- 未知/畸形 `admit` 结果告警为固定短句、不打印返回值或请求；抛错告警用 `redact()` 处理异常文本，避免把异常里夹带的 cookie/authorization 等写入日志。
- 旧 `requestRejection` 的 `describe(error)` 原有测试要求包含普通异常文本（`browserAuth unavailable`/`context disposed`）；加 `redact` 对普通文本不改变，若异常文本含敏感字段形态会被掩码（更安全）。
- 不改 `src/client/common/infra/access-mode.ts`：503 码不在三码且状态非 403 loopback 文案，客户端按普通请求失败处理；无需客户端文案调整。
- 不手动编辑/重生成 `docs/audits/agent-context-inventory.generated.md`；全量 `npm test` 留集成阶段。

## 5 非目标

- 不修改 DSH 宿主、不 import `@deepseek-ai/*`、不提高最低 DSH 版本。
- 不改其它访问控制/认证/登录流程、不改客户端 UI 文案、不改路由数量与 `src/index.ts`。
- 不处理并行 #220/统一页/#219 文件，不提交/推送/暂存。
