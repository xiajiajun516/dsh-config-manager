# 架构地图（dsh-config-manager）

> 定位：本域架构与不变量说明 ｜ 真源：src/ 与对应单测 ｜ 最后核对：2026-12-27

本文件回答：**这个仓库由哪些层组成、依赖朝哪个方向、一条典型请求/任务如何穿过它们、哪些结构性事实会绊住改动**。
不回答：某个模块的业务细节（→ 同目录的 `backup-restore.md` / `sync.md` / `recovery.md` / `foreign-import.md`）、UI 视觉决策（→ `DESIGN.md`）、对外数据契约（→ `docs/contracts/`）、
单条规则的证据（→ `docs/evidence/`）、架构裁决口径与历史取舍（→ 本文 §9）。

> 证据口径：本文所有路径与数字都在当前工作区用代码/测试核对过；行号会随改动漂移，**改代码后请改对应行号或删掉行号**。

---

## 1. 运行形态：一个包，两个面

| 面 | 入口 | 运行环境 | 职责 |
|---|---|---|---|
| host（插件宿主侧） | `src/index.ts` | Node / Cordis | 注册插件、装配依赖、声明 HTTP 路由（清单与计数唯一事实源：`tests/route/route-parity.test.ts`）、跑引擎 |
| web（浏览器侧） | `src/client/index.ts` | 浏览器沙箱 | 注册 locale 字典与 `settings.section` 面板，经 HTTP 调 host |

- host 侧 Cordis 插件名 `config-manager`（`src/index.ts` 的 `export const name`），`inject` 声明为 `['settings','credentials']`；可选服务一律 `ctx.get()` 惰取。
- `src/index.ts` 的 `export const PLUGIN_VERSION` 与 `package.json`、`package-lock.json` 的版本一致由 `tests/packaging-contract.test.ts` 的 `V-1` 钉住。
- 打包产物：`main=./lib/index.js`、`bin dcm/dsh-config-manager=./lib/cli/index.js`，外加 client bundle；`lib/` `dist/` 均不入库。

## 2. 分层与依赖方向（一部分有守卫）

```text
client/ ──► ui/, core/, schema/                            （React 壳；禁 node:、禁裸 fetch）
ui/     ──► core/, utils/, security/, schema/            （纯逻辑，可测）
routes/ ──► core/, adapters/, security/, sync/, ...      （薄壳：解析请求 → 调引擎 → 写 JSON）
adapters/► core/, security/, utils/                      （一个分区一个 adapter）
core/   ──► node, 自身, schema/, utils/, security/, migrations/, js-yaml   （引擎，不认识 React/node:http）
security/► node crypto, utils/                           （ZIP/加密/扫描，无业务知识）
schema/ ──► 无运行时依赖（纯类型 + 常量）
```

其中一部分是**可执行断言**、其余靠评审：`.dependency-cruiser.cjs` 扫描依赖图，禁止 `core` 依赖 React/client、
`migrations` 依赖 `core`、`ui` 依赖 react、`client` 依赖 node 内置模块（规则 `client-no-node`）。
`@deepseek-ai/*` 不止限 `src/index.ts` 与 `src/client/`：`routes/route-support.ts` → `@deepseek-ai/dsh-credentials` 在 `config/dependency-cruiser.cjs` 显式放行，
另有 `KNOWN_VIOLATIONS` 白名单（`core/model-tools.ts` → `@deepseek-ai/cordis`、`@deepseek-ai/dsh-tools`、`../sync/sync-engine.ts`、
`../sync/sync-config.ts`；`market/view.ts` → `../ui/i18n.ts`），新增放行必须写进规则里并写理由。
`client/` 对 `ui/`、`core/` 的值 import **没有**自动拦截，靠评审守住「业务逻辑在 `src/ui/`」这条线。
改分层前先跑 `npm run arch:check`；想放宽分层必须同时改 `.dependency-cruiser.cjs` 的对应规则，并把理由与代价写进 §9。

## 3. 路由层：一个入口、三道统一护栏

- 路由源分两处：`src/index.ts` 保留窗口/生命周期守卫钉住的核心路由，`src/routes/*.ts` 按域拆出其余路由；全量路由清单与分布由 `tests/route/route-fence.test.ts` 与 `tests/route/route-parity.test.ts` 双向钉住（后者逐条比对快照，少一条/改方法都会红）。
- 装配：`src/routes/index.ts` 的 `buildRoutes(env)` 聚合各域组文件（一个域一个文件；组文件清单即 `src/routes/` 下声明 `endpoint()` 的模块）；依赖经 `makeRouteEnv()` 显式传入（类型从实现推断，见 `src/routes/context.ts`）。
- **唯一声明入口 `src/routes/kit.ts`**：`endpoint({path,methods}, handler)` 在注册点统一包装 ① 访问面围栏（回环直接放行；其余委托宿主信任面，被拒 → 401/403 + 机器码，宿主信任校验服务暂不可用 → 503 + `host-trust-unavailable`，见 `src/routes/request-trust.ts`）
  ② 方法白名单（→ 405）③ 顶层 try/catch（→ 统一 JSON 错误，`writeRouteError`）。`registerRoutes()` 对未经 kit 的裸路由直接抛错。
- **认证边界就是这道围栏**：回环请求不做凭据校验；回环之外的 Host/bind 地址、Origin 同源与 dsh web 会话 cookie 全部交给宿主 `connection.admit`（DSH 0.3.0+，优先；`{peer}` 放行 / `{rejection:401|403|503}` 拒绝）；旧宿主回退 `connection.requestRejection`；两者都没有（老宿主 / 独立 CLI）退回严格回环。401=`browser-session`、403=`untrusted-authority` 是访问方式码；503 + `host-trust-unavailable` 是宿主校验服务暂不可用（可重试，不属于访问方式错误）。DSH 的 cookie 拒绝只挂在 `kind:'prefix', path:'/api'` 的 RPC 承载路由上，而 exact 表先命中
  ⇒ 本机任意非浏览器进程无 token 即可调用全部宿主路由。经代理/隧道暴露时必须在这里补认证。
- 请求体上限 4 MiB（`readJsonBody`），上传类走独立流式写盘。

## 4. 领域模块与职责边界

| 目录 | 职责 | 边界（不该做什么） | 代表文件 |
|---|---|---|---|
| `src/core/` | 备份/快照/导入/恢复/回滚点/分析器等引擎 | 不碰 HTTP、不碰 React | `core/exporter.ts`、`core/restore.ts`、`core/rollback-point.ts` |
| `src/adapters/` | 一个配置分区一个 adapter；`createAdapters()` 组装 | 不决定「导出什么策略」，只做分区读写 | `adapters/index.ts`、`adapters/file-collection.ts` |
| `src/security/` | 加密、ZIP 安全、脱敏、完整性、容器形态 | 不理解业务语义 | `security/encryption.ts`、`security/zip-security.ts`、`security/container-kind.ts` |
| `src/sync/` | 同步引擎、四传输、自动同步、三方合并 | 不直接改浏览器状态 | `sync/sync-engine.ts`、`sync/autosync-scheduler.ts` |
| `src/foreign/` | 外部 Agent（Claude Code 等）数据读写与迁移 | 不写本仓 `$DSH_HOME` 之外的自由路径 | `foreign/session-source.ts` |
| `src/profiles/` | 隔离实例：复制、重链接、启动 | 不猜「看着像残留就删」 | `profiles/dsh-profile-manager.ts` |
| `src/migrations/` | 数据版本迁移（被 core 调用，反向禁用） | 不 import core | `migrations/` |
| `src/market/` | 市场条目与安装/自更新路径 | 不自动安装 | `market/` |
| `src/schema/` | 分区 ID、manifest 类型与版本 | 无运行时依赖 | `schema/section-registry.ts`、`schema/types.ts` |
| `src/utils/` | 零依赖工具（原子写、递归走查、守卫、patch yaml、bundle 扫描） | 不依赖 core/ui/client，否则会把耦合引回中枢 | `utils/atomic-write.ts`、`utils/recursive-walk.ts`、`utils/guards.ts`、`utils/shared-constants.ts` |
| `src/client/` | React 壳、页面、状态中枢、api 客户端 | 不 import `node:`，不裸 fetch | `client/run-store.ts`、`client/common/primitives/ui.tsx` |
| `src/ui/` | 与 React 无关的纯逻辑（i18n、视图模型、比较） | 不 import react | `ui/i18n.ts` |
| `src/cli/` | `dcm` 命令（检查/修复/救急台） | 写入必须过与救急台相同的写入门 | `cli/index.ts`、`cli/actions.ts` |

adapter 全量（`createAdapters()`）：settings、ui、providers、plugins、mcp、prompts、skills、agentPresets、agentInstructions、
workspaces、credentialsStatus、pluginFiles、pluginData、pluginAssets、self，外加按需挂载的 sessions。
分区清单以 `src/schema/section-registry.ts` 的 `SECTION_IDS`（17 项）为单一事实源。

## 5. 五条关键数据流（逐步细节在模块文档）

下表只留每条流的**判据**（错一条就出事的那种），完整展开见右侧模块文档：

| 流 | 入口 | 判据 | 细节 |
|---|---|---|---|
| 备份导出 | `POST /export` | 与只读预览同口径（共用 `FileCollectionAdapter.collect()`）；明文临时 ZIP 在 `finally` 必删；定时备份复用同一 `Exporter`，恒 `includeSecrets:false`、不加密 | `docs/architecture/backup-restore.md` |
| 导入应用 | `/upload` → `/decrypt-archive` → `/analyze` → `/plan` → `/execute` | 唯一会改用户数据的链路：过 mutation gate → 强制先建快照（路由只传 `snapshotBinding`，`createSnapshot` 在 `core/analyzer.ts`）→ `executeImportPlan()` 失败走 `core/rollback.ts` 补偿；`/upload` ≤256 MiB | `docs/architecture/backup-restore.md` |
| 恢复 | `POST /restore` | `dryRun=true` 只 `planRestore()` 零写入；`planFingerprint` 不一致即 409 `plan-changed`；首个写之前落 journal（`core/restore-wal.ts`，删除类用 `ABSENT_FINGERPRINT` 哨兵）；只在逐项可证时续跑（`core/restore-resume.ts` 的 `judgeRestoreResume`），否则 423 `transaction-recovery-required`；三个入口只续自己的 operationType（GUI `restore` / CLI `cli-restore` / model `model-restore`） | `docs/architecture/recovery.md`、`docs/architecture/backup-restore.md` |
| 同步 | `SyncEngine` + `Git/WebDav/S3/Gist` 四传输 + `AutoSyncScheduler` | merge 用 `state.ancestorId` 祖先副本 + 分区 hash 双基线，**无祖先不猜**；条件写能力四传输各不相同（git 非快进 / webdav 412 / s3 分方言：If-\* 或 OSS 的 forbid-overwrite / gist 明确不做） | `docs/architecture/sync.md` |
| 对话回退 | `turn/start` 留点 | 两态（工作区 + 会话）、台账一条一写、载荷内容寻址；回退 = fork + 归档原会话 + 归位 cwd，**不是**就地截断（运行中的 DSH 不重读磁盘） | `docs/architecture/recovery.md` |

`/analyze`、`/plan`、`/execute` 三处对未解锁容器一律 400 `encrypted-container`（同一常量、同一文案键）。

### 5.1 功能垂线（10 秒定位入口、引擎与最小验证）

| 业务域 | Client 入口 | Route 组 | 核心引擎 / 适配器 | 最小验证命令 |
|---|---|---|---|---|
| 备份导出 | `src/client/export/ExportView.tsx` | `src/routes/backup.ts` | `src/core/exporter.ts` | `node --test src/core/backup.test.ts` |
| 导入应用 | `src/client/import/ImportWizardView.tsx` | `src/routes/import.ts` | `src/core/analyzer.ts`、`src/core/import-planning.ts` | `node --test src/core/analyzer-integrity.test.ts` |
| 恢复 | `src/client/recovery/RecoveryPanel.tsx` | `src/routes/recovery.ts` | `src/core/restore.ts`、`src/core/restore-wal.ts` | `node --test src/routes/recovery.test.ts` |
| 同步 | `src/client/sync/SyncPanel.tsx` | `src/routes/sync-v2.ts`、`src/routes/sync.ts` | `src/sync/sync-engine.ts`、`src/sync/v2/engine/executor.ts` | `node --test src/routes/sync-v2.test.ts` |
| 对话回退 | `src/client/chat/RollbackReviewDialog.tsx`、`src/client/recovery/RecoveryPanel.tsx` | `src/routes/recovery.ts` | `src/core/rollback-point.ts`、`src/core/rollback-ledger.ts` | `node --test src/core/rollback-point.test.ts` |

## 6. 结构性事实（改动的成本来源）

1. **入口与路由组之间只走单向依赖**（环已拆）：共享工具（凭据 ref、restore/plan 装配、autosync 视图、超时与写文件助手）在
   `src/routes/route-support.ts`，9 个组文件（consult/import/market/me/prefs/profiles/recovery/snapshots/sync）只依赖它 + `src/routes/kit.ts`；
   `src/index.ts` 单向 import `buildRoutes()`，经 `makeRouteEnv()` 注入 `pluginVersion`/`starPromptRepoUrl`。加字段要同步改 `src/index.ts` 的
   `RouteEnvInferred`（手写字面类型）。**新增共享工具就放 route-support，别让组文件回指组合根**；守卫 `tests/route/route-support-cycle.test.ts`，
   修复史与验证方式 → `docs/known-issues/tech-debt.md` #1。
2. **巨型文件**：当前受控巨型文件清单与实测上限以 `tests/file-size-ratchet.test.ts`（`CEILINGS` 与 `DEMOTED`）为唯一真源（含 `src/core/rollback-point.ts`、`src/index.ts`、`src/sync/sync-engine.ts` 等；`src/client/run-store.ts` 已拆入 `src/client/run-store/` 并纳入 `DEMOTED` 防回涨；另有超过 1400 行的新大文件如 `src/adapters/plugin-data.ts`、`src/core/plugin-data-registry.ts` 待后续纳入并拆解）。体量让「改一处要读多少」和 merge 冲突成本线性上升；
   拆分前必须先有对应回归测试，`tests/file-size-ratchet.test.ts` 只许下调上限（上调要在文件头写理由并同步 tech-debt）。
3. **耦合中枢**（入度最高的模块，改动影响面最大）：`src/schema/types.ts`、`src/core/types.ts`、`src/client/client-types.ts`、`src/security/redaction.ts`、
   `src/foreign/types.ts`、`src/client/common/primitives/ui.tsx`、`src/utils/guards.ts`、`src/ui/i18n.ts`。改这些文件的代价不在实现，而在**必须全仓验证**。
4. **双面共享靠零依赖模块**：client 不能碰 `node:`，所以常量/机器码放在 `src/utils/shared-constants.ts`（例如 `ENCRYPTED_CONTAINER_CODE`），
   需要跨端共享时**唯一合法去处**就是这类零依赖文件。
5. **分区口径单一来源**：`src/schema/section-registry.ts`（`SECTION_IDS`）→ `src/adapters/index.ts`（装配）→ `src/core/backup.ts` 的 `resolveFileTarget`（落盘位置）。
   新增分区要同时动这三处 + manifest schema + `docs/contracts/`。

## 7. 架构裁决口径（什么时候加一层、什么时候拆）

本仓库不缺「该做什么」的硬判据（路由只经 kit、分层落位、跨端隔离、验证顺序），缺的是「什么时候该加一层、什么时候该拆或合并」的裁决口径。两种相反的错误都会发生：

- **过度设计**：只有一个实现、今天没有第二个调用方的接口；只做转发的一层（wrapper / adapter / manager / provider）；单个操作多层委托；单取值配置项与扩展点；为一次性场景写的通用框架。
- **过度简化**：一个模块承担互不相关职责；业务规则散落到调用点；为少文件删掉真实边界；模块级可变状态代替显式入参。本项目的高发形态是为了绕开「`src/client/**` 不得 import node 模块」而把逻辑复制进 client。

两者在评审里的难度不对称：过度设计的 diff 更大更显眼；过度简化的 diff 更小、测试照样过，更容易放行。所以这条口径要写成优先序，不能只靠手感。

### 7.1 优先序

冲突时按此顺序：**行为正确与不回归 → 改动局部性 → 边界清晰（单向、无环）→ 间接成本（每层自证）→ 文件与模块数量（最后，通常无关）**。

高内聚、低耦合不是最大化目标：两侧真的一起变，耦合是对的；只是碰巧放一起，耦合是错的。不同时独立变化的地方不加 seam；会独立变化的地方不拆 seam。

### 7.2 抽象准入：五问，任一为否即不建

前提是问题真实。说不出今天的 bug 类、被重复的规则、或「改一次动 N 处」的场景，就没有可抽象的东西。

1. **复用**：今天至少两个真实调用点？（「以后可能有」不算）
2. **变化**：多个实现独立演化，或第二个消费方已存在？
3. **边界**：隔离真的不稳定的外部依赖（网络、宿主 API、文件系统、子进程、第三方格式）？
4. **归属**：已有模块负责？有就扩展它，不加平级模块。
5. **成本**：间接层小于它消掉的重复或耦合？写出改动前后的调用跳数。

一个实现配一个接口、无第二消费方 = 知识重复，不是抽象。点名消费方，点不出就不建。

### 7.3 平台强制边界：允许例外，但必须点名

Cordis fiber 注入（client `ctx.slots.inject`、host `ctx.get()`）、`src/ui/types.ts` 的 port 契约（`ConfigManagerApi` / `SyncApi` / `MarketApi`）、`src/client/**` 跨端隔离、路由只经 kit 的 `endpoint()` + `registerRoutes()`。

这些是平台契约，不按「必要抽象」重新评估。改动说明里不点名属于哪一条的，视为过度设计。

### 7.4 改动纪律

1. **先读再改**：找到调用方、测试、公共面；没读过的代码不重构。
2. **不越界**：只修被要求修的；顺手发现的清理另开一次改动，或列为 out-of-scope。
3. **只合并这次改动能证明的**：任务已碰到碎片化路径时，才在该路径上识别「无调用方的抽象」与「永远一起变的碎片」并合并。「放一起更好看」不是证据。
4. **保公共契约**：public = 仓库外消费，或 `docs/contracts/` 已文档化且被别的代码依赖。单实现、无外部消费方的接口不算 public（正在编辑该文件时可内联）。
5. **不做大范围重写**：超出任务 blast radius 就拆开，或说明更小的改法为何不够。

### 7.5 提案六字段

重构、拆分、合并、加层的提案必须写全：**现状**（带文件或模块引用）、**问题**（具体实例）、**方案**（增量与依赖方向）、**被否决的替代方案**（至少「什么都不做」与「更小的改法」）、**成本**（移动文件 / 调用点 / review 面 / 回滚路径）、**验证**（怎么确认行为没变）。

「问题」填不出具体实例，提案即撤回。

### 7.6 这条口径自己的取舍

- **一律不加抽象**：否。四条平台强制边界砍掉会破坏宿主契约与可测性。
- **以最小耦合为最高目标**：否。会把一起变化的代码拆开，改一次要动多处，与「改动局部性」直接冲突。
- **单独立一份决策文档**：否。裁决标准写不出可验证断言，主题又与本文（分层现状）同源 ⇒ 并入本节。原 docs/adr/ 目录已于 2026-12-02 退役，历史编号与详细背景见 git 历史。
- **状态机防退化（禁散落 `if-else`）**：显式状态机（如 `src/sync/v2/contracts.ts` `LEGAL_TRANSITIONS` + `src/sync/v2/core/fsm.ts`）必须保持表驱动或 `Readonly<Record<State, ...>>` 穷举约束，禁止拆成散落的 `if-else` 补丁；基础能力索引见 `docs/architecture/capability-map.yaml`。
- **在 `AGENTS.md` 另起小节**：否。预算上限 28 KiB，且本文件规则要求「只补一行 + 指针，不另起小节」。

## 8. 读完之后

本文只负责「代码现在是什么样」。下一份读哪份由 `docs/index.md` 总索引决定（模块行为、外部来源导入、客户端规范、决策、已知债、对外契约、证据各有落点）；
视觉决策 → `DESIGN.md`；每条硬规则的证据 → `docs/evidence/`；规则本身 → `AGENTS.md`。

最后核对：2026-10-28（当日 HEAD；迁移到 `docs/architecture/` 时逐条复核行号与守卫断言），核对方式 = 读 `.dependency-cruiser.cjs` / `tests/file-size-ratchet.test.ts` / `tests/route/route-*.test.ts` 与源码 grep。
