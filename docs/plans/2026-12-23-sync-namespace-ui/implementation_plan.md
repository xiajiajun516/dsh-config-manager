# 统一同步命名空间 · 界面迁移入口（implementation plan）

**Goal:** 在同步页「同步概览」与通道卡之间加入「数据位置」卡（单通道紧凑单行 / 多通道按 Git → WebDAV → S3 → Gist 分行、每行自己的状态与迁移入口），支持 `migrate-preview → 确认 → migrate-apply` 迁移流程，并给 Git 通道配置弹窗增加「仓库分支（可选）」字段。

**依据：** 界面队长派工（用户已确认开始实现、不要求 100% 对齐 mockup、使用页面现有组件）；`docs/plans/2026-12-22-sync-git-shared-branch/implementation_plan.md` §6 与 `docs/plans/2026-12-22-sync-cloud-unified-namespace/implementation_plan.md` §6 的 UI 契约；`.tmp/design/sync-namespace/README.md` 与 `.tmp/unified-namespace-mockups/README.md`（只作结构参照）；`AGENTS.md`、`docs/architecture/client-ui-rules.md`、`DESIGN.md`、`docs/contracts/sync-v2-api-v1.md` 端点 11。

## 0 已核实事实

- 客户端目前没有 namespace API/组件：`SYNC_V2_API` 无 `namespace`；`sync-api.ts` 无 namespace 方法；`SyncPanel.tsx` 为 `SyncPageTop → 迁移/忙/错误横幅 → SyncChannelSection → 其它卡 → SyncDialogsHost`，数据位置卡放 `SyncPageTop` 与 `SyncChannelSection` 之间。
- 后端当前 `GET /sync/v2/namespace`（`src/routes/sync-v2.ts:1821`）经 `readSyncV2Namespace` 返回**单个** `SyncV2NamespaceView` 信封 `available(view)`；同步队后续会改成 `{ views: [...] }`。客户端必须两种都解析；`POST` 当前只接受 `migrate-preview` / `migrate-apply` 且无 `channel`，客户端按对齐后的最终契约带 `channel`（当前单通道后端会忽略或等价于活动通道）。
- 错误 detail 机器码：`channel-unsupported`、`channel-unconfigured`、`branch-explicit`、`default-branch-unknown`、`target-has-different-v2`、`target-has-other-data`、`legacy-missing`、`already-unified`；`plan-changed`（409 `invalid-request`）、`migration-blocked`（409 `state-unreadable`）。
- Git 分支校验以后端 `src/sync/sync-config.ts:973` `normalizeGitBranch` 为准（trim；空 = 自动；≤200；不以 `-` 开头、不为 `@`；无空白/控制字符/`..`/`@{`/`~^:?*[\\`；每段非空、非 `.`/`..`、不以 `.` 开头、不以 `.` 或 `.lock` 结尾；不以 `/` 或 `.` 结尾）。
- `GET /sync/status` 已返回 flat `branch`（`src/routes/sync.ts:299`）；`POST /sync/config` 的 git 体已接受 `branch`（`src/routes/route-support.ts:817`），非法返回 400。`ChannelConfigDialog` 是自动保存（`onFormChange` → 600ms 防抖 `saveConfig` → `saveTick` 闪「已保存」）。
- 现有可复用原语/工具：`Card`/`Banner`/`Badge`/`Button`/`Spinner`、`Modal`、`SyncApi` 的 `syncV2Answer`/`SyncV2Result`/`SyncV2UnavailableError`、`toast`、`redact`、`formatBytes`；`.formError`/`.hint`/`.confirmStack`/`.confirmMessage`/`.ghostButton` 等既有类；不新增组件库/视觉体系。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 纯逻辑放 `src/ui/sync-namespace/model.ts`：`parseSyncNamespaceViews`（兼容单 view / `{views: []}` / `{views: map}` / array，按通道排序、过滤 `channel-unconfigured`、未知 mode 落 `error` 不崩）、行展示模型、blocked 机器码映射、迁移错误归类、计数格式、分支校验 `validateGitBranchInput`（与后端 `normalizeGitBranch` 同规则）。放子目录是因为 `src/ui` 平铺棘轮已锁定 121（只许降），不修改共享 `scripts/check-layout.mjs`；测试同目录 `model.test.ts` | 本仓无 DOM 测试环境；判定与文案键在 node 可测层，组件只装配；不破坏既有平铺守卫 |
| 2 | 同步页新增 `src/client/sync/namespace/SyncNamespaceCard.tsx`（数据位置卡，自包含 `use-sync-namespace.ts` 状态机）、`SyncNamespaceDialog.tsx`（基于 `Modal` 的迁移确认/执行/plan-changed/blocked 弹窗，带关闭后焦点还原兜底）；`src/client/sync/namespace/` 子目录同样用于避开 `src/client/sync` 平铺棘轮（78，只许降）。`sync-form-snapshot.ts` 也落此目录，使 controller 行数棘轮（1625）内有余量 | 不新造壳：沿用 `Modal` 与既有 CSS 类；共享 `Modal` 无通用焦点还原，本弹窗内兜底（与 `SpaceDeleteDialog` 同做法）；不改共享布局棘轮 |
| 3 | 数据位置卡在 `configured !== true` 时不渲染；`configured === true` 时展示加载骨架、读取失败（含重试）或通道行；多通道同卡内按 `SYNC_CHANNEL_ORDER` 分行，未配置通道不显示；不标「当前/活动」 | 用户方案 1：所有已配置通道都显示各自位置/状态/迁移入口，不只显示活动通道 |
| 4 | Git 表单新增字段 `gitBranch`（表单/状态/存储/脏字段/回填/清空/保存体 `branch` 全链路）；空白不落字段；非法分支名内联红色错误替换提示行，并阻止自动保存发送非法值（`buildSyncConfigBody` 返回 null），等待用户改正；push 体不带 `branch` | 与后端校验一致；不伪造保存成功；不改 push 请求语义 |
| 5 | `useSyncNamespace` 在 controller 中挂载：首屏（已配置时）、`saveTick` 变化（配置保存成功）、迁移成功/已统一、页面刷新时重新读取 namespace；迁移成功后同时 `loadStatus()` + `pageTop.reload()` | 刷新与既有页面节奏一致，不乐观改写状态 |
| 6 | 文案入 `src/client/sync/sync-locales.ts` zh/en 成对（`config.gitBranch*`、`syncV2.namespace.*`），组件只用 `t()`；错误文本经 `redact()` | i18n 守卫与既有命名空间 |
| 7 | 新增样式类 `.ns*` 追加到 `src/client/styles/base/shell.css`（不新增 CSS 文件），颜色只用 `--cm-*`，间距/字号走既有档位 | CSS 分片结构守卫与 `check:css` |
| 8 | **独立审查 FAIL 返工（2026-12-23）**：迁移弹窗流程下沉纯 reducer `src/ui/sync-namespace/flow.ts`（`confirm`/`applying`/`rechecking`/`refreshing`/`blocked`）；`rechecking` 时旧 preview 作废（`preview:null`）、`flowCanConfirm` 为假（旧 planId 不可提交），`refreshing` 等 blocked 刷新；重检失败进 `blocked`（`preview:null`，只留关闭）；`rechecking`/`refreshing` 可关闭但 `closeDialog` 递增操作令牌，迟到响应被丢弃并清空 busy；`SyncNamespaceDialog` 确认按钮保持「开始迁移」可访问名（loading + 禁用）并用 `role=status` 状态行显示进行中文案；`mode:'error'` + `reason:'config-invalid'` 映射专属文案 | 审查 FAIL：409 `plan-changed` 自动重检期间可重发旧 planId，且关闭后 `applyingChannel` 永久残留；blocked 刷新同理；重检失败保留旧 preview。行为测试（FLOW-01…FLOW-08）+ 探针复验 |
| 9 | **独立审查第二轮 FAIL 返工（2026-12-23）**：`SyncStatusResponse` 补本地镜像类型 `configIssues?: readonly SyncConfigIssueView[]`；新增纯函数 `namespaceCardEnabled(status)`（`configured===true` 或 `configIssues` 非空）；`SyncPanel` 用该函数作为数据位置卡启用判定（不再只用 `configured===true`）；只读 `configIssues.length`，**不渲染 `configIssues[].message`**（可能含被拒 URL/路径），行内容仍来自 namespace 的 `config-invalid` 映射 | 审查第二轮 FAIL：单通道被 SEC-01 拒绝时 `/sync/status` 为 `configured:false`+`configIssues:[…]`，而卡片只在 `configured===true` 时读取/渲染 → 整卡静默，违反「已配置但读取/校验失败的通道不得静默」；测试 NS-15、NSW-10 + 真实隔离实例复验 |

## 2 改动面

- 新增 `src/ui/sync-namespace/model.ts`、`src/ui/sync-namespace/model.test.ts`。
- 新增 `src/client/sync/namespace/SyncNamespaceCard.tsx`、`sync-namespace/SyncNamespaceDialog.tsx`、`sync-namespace/use-sync-namespace.ts`、`sync-namespace/sync-form-snapshot.ts`、`sync-namespace/sync-namespace-wiring.test.ts`。
- 修改 `src/client/common/infra/routes.ts`（`SYNC_V2_API.namespace`）、`src/client/sync/sync-api.ts`（`branch` 字段 + `getSyncV2Namespace`/`previewSyncV2NamespaceMigration`/`applySyncV2NamespaceMigration`）。
- 修改 `src/ui/sync-settings-view.ts` 与测试（`gitBranch` 快照/组装/校验/回填）。
- 修改 `src/client/sync/config-dirty.ts`、`config-clear-guard.ts`、`use-sync-panel-controller.ts`、`SyncPanel.tsx`、`ChannelConfigDialog.tsx`、`SyncDialogsHost.tsx`（如需要）、`src/client/run-store.ts`、`src/client/library/use-library-actions.ts`（表单快照字段）。
- 修改 `src/client/sync/sync-locales.ts` 与 `sync-locales.test.ts`（zh/en 新键）。
- 修改 `src/client/styles/base/shell.css`（`.ns*` 样式）。
- 文档面：`CHANGELOG.md` 的 `## [Unreleased]` 追加唯一一条中英双语 UI 条目（保留同步队已有条目）；本计划三件套。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 数据位置卡位于「同步概览」与通道卡之间：单通道紧凑单行、多通道同卡内按 Git → WebDAV → S3 → Gist 分行；未配置通道不显示、无已配置通道整卡不渲染；不标「当前/活动」 |
| AC2 | 每行显示短通道名、位置摘要（Git `分支 <name> · objects/`；WebDAV `路径 …`；S3 `前缀 …`，按 `kind/label/path` 通用渲染且不含凭据）、状态徽标（统一/旧位置/不支持/读取失败）、短提示（旧数据不会自动删除 / blocked 精简原因 / 残留 / 不支持 / 读取失败）与自己的迁移入口；`legacy.canMigrate === false` 时禁用按钮并把完整原因放 `title`；`mode:'error'` 行无按钮且其他行照常 |
| AC3 | 加载骨架 / 读取失败 + 重试 / 空不崩；失败不伪装成未配置或统一；旧单 view 响应仍按单通道展示；`{views:[…]}` 多通道响应正确解析 |
| AC4 | 迁移流程：`migrate-preview(channel)` → 确认弹窗（按通道标题、通道全名、`from → to`、对象数/字节 null 显示未知、三条注意、取消/开始迁移）→ `migrate-apply(planId, channel)`；执行中弹窗 busy + 按钮「正在迁移…」；成功关闭弹窗 + 带通道名 toast + 刷新 namespace/status；`already-unified` 提示并刷新；preview blocked 不弹确认框；apply blocked 只留「关闭」；409 `plan-changed` 自动重新 preview 并显示「状态已变化…」、用新 planId；其他失败红字经 `redact()` 且不关成成功态 |
| AC5 | 弹窗焦点：初始焦点取消按钮、Esc/遮罩可关（busy 时禁闭）、关闭/取消后焦点回到触发按钮（按钮已消失时兜底到数据位置卡）；取消不改任何状态 |
| AC6 | Git 配置弹窗：仅 git 表单在子目录之后、token 之前显示「仓库分支（可选）」+ placeholder「留空 = 自动（推荐）」+ 提示行；已保存分支回显；清空自动（不落字段）；非法分支名内联红色错误替换提示行（同位置不跳动）且不发送保存请求；WebDAV/S3/Gist 不显示该字段；其他字段自动保存行为不回归 |
| AC7 | zh/en 文案键成对、无硬编码中文；i18n/CSS/布局守卫通过；`npm run typecheck`、`node scripts/check-plans.mjs`、`npm run check:css`、`npm run check:all`、`npm run build` + `bundle-selfcontained.test.ts`、相关 node 测试通过 |
| AC8 | 真实页面渲染（隔离 DSH 实例 + Playwright）：单通道/多通道卡、Git 分支输入/非法错误、迁移确认弹窗结构可验证；无法真实迁移到远端的部分用 API stub / 纯函数测试覆盖并如实说明 |

## 4 边界 / 风险

- 后端多通道 API 尚未合入：真实 `GET /sync/v2/namespace` 当前只返回单 view；客户端按最终契约实现并兼容旧响应，真实真机验证以 mock 路由 + 真实单 view 响应为主，多通道与 `channel` 参数的真实后端行为待同步队落地后集成复验。
- 迁移写操作有真实破坏性：真机验证不向真实数据发 `migrate-apply`；写回执用路由 mock。
- 当前工作区有同步队阶段 1+2 未提交改动，不能碰其文件；只改本任务允许的客户端/UI/i18n/样式/测试/计划/CHANGELOG。
- 共享 `Modal` 无通用焦点还原与 `aria-modal`（既有遗留）：本弹窗内兜底焦点，不改共享 `Modal.tsx`。

## 5 非目标

- 不改 `src/sync/**`、`src/routes/**`、`src/core/**`、`src/index.ts` 等后端；不改 `.tmp/design/**` 画布；不改同步队计划/证据/契约；
- 不新增后端字段/接口，不伪造多通道数据；
- 不重构同步页其它卡片/弹窗。
