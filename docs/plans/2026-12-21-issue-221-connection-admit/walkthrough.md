# Walkthrough — issue #221 request-trust 兼容 connection.admit

> 状态：done

## 1 改动

- `src/core/access-mode.ts`：新增导出常量 `HOST_TRUST_UNAVAILABLE_CODE = 'host-trust-unavailable'`（不加入 `AccessModeCode` / `ACCESS_MODE_CODES` / `isAccessModeCode`）。
- `src/routes/kit.ts`：把 `RequestRejection.status` 从 `401 | 403` 扩为 `401 | 403 | 503` 并补齐该接口 JSDoc（503/`host-trust-unavailable` 说明）；未改 `writeJsonError` 形状、围栏顺序或其它行（文件头 99/92 计数注释为此前遗留、保留不动）。
- `src/routes/request-trust.ts`：
  - `HostConnectionLike` 增加 `admit?: (request: unknown) => unknown`；
  - 双栈：先读 `candidate.admit`；是函数 → 只走 `admit`（`admitFn.call(candidate, request)` 保留 `this`、传原 `IncomingMessage`，且**不读取** `requestRejection` 属性）；`admit` 非函数才在独立 try 内读取 `candidate.requestRejection`，是函数走旧路径（`undefined` 放行、401→browser-session、其它非 undefined→untrusted-authority）；读属性抛错（脱敏 warn）/两者都不是函数 / connection 非对象 / 读服务抛错 → `LOOPBACK_ONLY`；
  - `admit` 返回值严格校验：`{peer}`（无 rejection，peer 必须是非 null 非数组 object）→ 放行；`{rejection:401|403|503}` → 对应 `RequestRejection`（503 = `{status:503,message:'service unavailable: host-trust-unavailable',code:'host-trust-unavailable'}`）；非对象/数组/thenable/两者皆有或皆无/`peer` 为 false·0·字符串·null·undefined·数组/未知 rejection（含字符串 `'503'`、`418`、非整数）→ 记一条固定文案 warn 并 `LOOPBACK_ONLY` 403；`admit` 抛错 → 记 warn 并 `LOOPBACK_ONLY`；
  - 所有 warn 的异常文本经 `redact(describe(error))`，畸形返回值 warn 不打印返回值或请求对象（不泄密）。
- 测试：
  - `tests/route/request-trust.test.ts`：新增 11 条（admit 401/403/503/peer 映射、原 request 与 this、双栈优先级且旧方法不调用、抛错/畸形/未知 rejection fail-closed + warn 不泄密、旧路径非 401 行为保留、connection 非对象/无方法 fail-closed、端点级 401/403/503 形状与 handler 不执行/peer 放行、回环不调用 admit、安装器仅 admit 新宿主；审查加固：peer 对象形状校验、admit 优先时不读取 requestRejection getter / admit 非函数才读取旧属性且 getter 抛错脱敏 fail-closed）；原 issue #126 全部用例保留通过；
  - `src/core/access-mode.test.ts`：新增 1 条（`HOST_TRUST_UNAVAILABLE_CODE` 值、不属于三码、`isAccessModeCode` 为 false）；原三码断言保留。
- 文档：`docs/architecture/core.md`、`docs/known-issues/known-limits.md` 的 requestRejection 专述改为 `admit` 优先/旧回退/401·403·503；`CHANGELOG.md` `## [Unreleased]` › `### 🐛 修复 · Fixed` 在 #220 条目后追加 #221 一条双语（保留统一页/#219/#220 既有条目）。
- 未改：`src/client/**`（`client/common/infra/access-mode.ts` 无需改动：503 不在三码且 status≠403，客户端不会误报访问方式错误）、`src/ui/**`、`src/index.ts`、`src/routes/*` 其它文件、并行队文件、`docs/audits/agent-context-inventory.generated.md`、`.archify/`；未 commit/push/暂存。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 先红证据（实现前） | `node --test tests/route/request-trust.test.ts src/core/access-mode.test.ts` | 新用例失败：admit 场景仍走旧逻辑返回 `LOOPBACK_ONLY` 403（如「只有 admit 时 peer 放行」期望 `undefined` 实际 `{status:403,code:'loopback-only'}`；「两者都有时优先 admit」实际走了旧 `requestRejection`；「畸形返回」warnings 0 !== 1；端点 admit 401 期望 401 实际 403）；`access-mode` 新常量尚未导出导致加载失败 |
| 加固先红证据 | `node --test tests/route/request-trust.test.ts`（收紧前） | 2 条新用例红：`{peer:false}` 期望 403 实际 `undefined`（误放行）；`admit` 放行 + `requestRejection` 抛错 getter 期望 `undefined` 实际因读取旧属性抛错返回 403 `loopback-only` |
| 修复后相关测试 | `node --test tests/route/request-trust.test.ts src/core/access-mode.test.ts src/routes/kit.test.ts tests/route/route-fence.test.ts tests/route/route-parity.test.ts` | **42 tests / 42 pass / 0 fail / exit 0** |
| 类型检查 | `npm run typecheck` | **exit 0** |
| 架构检查 | `npm run arch:check` | **0 violations（903 modules / 5776 dependencies，exit 0）** |
| 文档守卫（单项） | `npm run docs:lint`；`node scripts/check-doc-paths.mjs`；`node scripts/check-doc-versions.mjs`；`node scripts/check-agents-budget.mjs`；`node scripts/check-prose-duplication.mjs`；`npm run check:layout` | markdownlint 0 issues（含修掉计划表格内未转义竖线的 MD056）；doc-paths missing=0；versions 0 不一致；agents budget OK；prose OK；layout exit 0 |
| 计划守卫 | `node scripts/check-plans.mjs` | 50 个计划目录（archive 0）；OK，exit 0 |
| `npm run check:docs` / `npm run check:all` | 同命令 | 最终停在 `docs/audits/agent-context-inventory.generated.md 与磁盘不一致`（按派工不手动编辑/不重生成，集成阶段统一处理）；其余前置阶段见运行记录 |
| 未跑全量测试 | — | 按派工留集成阶段统一跑 `npm test` |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | admit-only 测试覆盖 `{peer}`（须非 null 非数组对象：`{}`/`{id}`/`{scopes}` 放行，false/0/字符串/数组/数字/null/undefined 全部 malformed warn+`LOOPBACK_ONLY`）→undefined、401/403/503 精确状态/码/文案（503：`503` + `host-trust-unavailable` + `service unavailable: host-trust-unavailable`）；原 request 与 this 保持；抛错/畸形（null/字符串/数字/数组/`{}`/peer+rejection 并存/418/`'503'`/401.5/Promise/thenable）全部 warn+`LOOPBACK_ONLY` 且 warn 不含秘密 headers；installer 仅 admit 新宿主放行 |
| AC2 | PASS | 旧 `requestRejection` 原有 401/403/undefined/抛错/this/installer/重载测试全部保留通过；新增非 401 非 undefined（418、字符串、null）仍映射 untrusted-authority；两者都有时 admit 优先、旧方法调用计数为 0 且连 `requestRejection` 属性都不读取；admit 非函数（undefined/123）才读取旧方法并回退，旧属性 getter 抛错 → 脱敏 warn + `LOOPBACK_ONLY`；connection 原始值/数组/无方法 → `LOOPBACK_ONLY`；读 service 抛错原有测试通过 |
| AC3 | PASS | 端点级测试：admit rejection 401/403/503 输出 `{error, code}` 精确 JSON（503 code=host-trust-unavailable）且 handler 不执行；peer 放行时 handler 执行 200；回环请求 admit 调用计数 0 |
| AC4 | PASS | `HOST_TRUST_UNAVAILABLE_CODE` 值断言且 `isAccessModeCode` 为 false、不等于三码；`RequestRejection.status` 类型含 503 且 `writeJsonError` 输出不变；`typecheck` 与 `arch:check` 通过（无 `@deepseek-ai/*` import/循环） |
| AC5 | PASS（inventory 待集成） | 文档（core/known-limits/CHANGELOG）已更新、既有他队条目保留；计划三件套状态 done、task 5/5、check-plans 通过；`check:docs`/`check:all` 仅被派工禁止手动重生成的 inventory 过期阻断 |

## 4 决策 / 偏差（Ruling）

- Ruling: 新增独立常量 `HOST_TRUST_UNAVAILABLE_CODE` 但**不**加入 `AccessModeCode` / `isAccessModeCode` — 503 是宿主校验服务暂不可用（可重试），若混入访问方式码会让客户端误报「访问方式不支持」；客户端 `isAccessModeError` 无需改动。
- Ruling: `admit` 返回 Promise/thenable 视为畸形 fail-closed（不 await） — 宿主类型为同步返回；异步结果不能在围栏里等待，等待会让请求卡住或引入不一致状态。
- Ruling: warn 的异常文本统一过 `redact(describe(error))`，畸形返回值只记固定文案不打印返回值/请求 — 避免异常或畸形对象夹带 cookie/authorization 泄漏到日志；既有旧测试匹配普通文本仍通过。
- Ruling: `kit.ts` 只改 `RequestRejection.status` 联合类型与 `RequestRejection` JSDoc（补 503 说明），保留文件头既有 99/92 计数注释与其它行不动 — 该文件已有并行队/本队早先未提交注释，按范围最小改。
- Ruling（加固）: `peer` 收紧为「非 null、非数组的 object」；`admit` 优先时完全不读取 `requestRejection` 属性，仅 `admit` 非函数时在独立 try 中读取旧属性 — 符合用户「非预期形状 fail-closed」口径，并避免未来宿主对已移除方法用抛错 getter 时误伤可用 `admit`。
- Ruling: 未改 `src/client/common/infra/access-mode.ts` — 503 码不在三码、status≠403，客户端按普通请求失败展示；无需先 ask_back 改 client。

## 5 未验证 / 遗留

- 未在真实 DSH 0.3.0 宿主上做局域网 HTTP 端到端验证（本机宿主类型/旧宿主测试 + fake connection 覆盖）；集成阶段可在 0.3.0 真机复验。
- `docs/audits/agent-context-inventory.generated.md` 待集成阶段重生成；全量 `npm test` 留集成阶段。
- `docs/architecture/core.md` 中与本任务无关的历史路由计数（7/77/84）未动，非本任务范围。
