# 同步页：未裁决冲突工作台与可撤销账本（implementation plan）

**Goal:** 同步页不再平铺 1604 行未裁决冲突，改为摘要入口 + 可搜索/分组/批量裁决的工作台子视图；「最近同步操作」改为「可撤销的同步操作」账本卡（最多 5 条、来源计数、代表路径、行内动作与前后差异）并配可搜索/筛选的全量子视图；全部复用现有页面组件与数据面，撤销与裁决的安全前置不变。

**依据：** 用户 2026-12-17/18 会话确认的范围与取舍（账本 5 条上限、代表路径按父目录去重、来源计数、行内展开逐路径动作与 before→after 差异、全量搜索/筛选、不做撤销多选、冲突批量先预览再确认）；真实页面参考图在 `.tmp/design/sync-page/sync-real-01..08.html` 与 `.tmp/design/real-ui/shots/`（仅作参考，不是契约）；适用规则指针：根 `AGENTS.md`、`docs/architecture/client-ui-rules.md`、`docs/architecture/sync-rules.md`、`docs/plans/README.md`、`docs/contracts/sync-v2-api-v1.md`、`DESIGN.md`。

## 0 已核实事实

- 同步页由 `src/client/sync/SyncPanel.tsx` 装配：渠道卡之后依次是 `SyncConflictResolveCard` 与 `SyncRecentUndoCard`，底部是 `SyncDialogsHost`；没有「同步 tab 内子视图」的状态。
- `SyncConflictResolveCard` 把 `api.listSyncV2Conflicts()` 返回的每一项全部渲染成 `RowList` 行，只有路径 + 原始 `reason` 枚举 + 按 hash 存在性决定的按钮；`SyncRecentUndoCard` 固定请求 `listSyncV2UndoTxs(8)`，每条只显示时间、对象数与最多 2 条路径（`src/ui/sync-v2/undo-view.ts` 的 `summarizeUndoTxPaths`）。
- 独立 web 实例 2026-12-17 实测：真实列表返回 1604 条冲突，全部 `delete-vs-modify`；第一条 `localHash: null`、`remoteHash` 与 `ancestorHash` 非空；`conflict` 的 `preview` 返回 `sidesWithText: []`、`lineDiffReady: false`、三侧 `text: null`。因此这 1604 条目前只能显示「对比内容不可用 · 仅显示摘要」+ 三侧 hash，不能承诺内容 diff。
- 同一真实页面里「同步概览」的「冲突」是 diff 分类计数（当前 0），与下面未裁决的 1604 是两套口径；本计划不改概览四格。
- 账本事实：`ChangeRecord` 只有 `{seq, txId, at, path, beforeHash?, afterHash?, source}`，没有分区；`source` 实际由执行器产生 `remote` / `merge` / `delete`（`local` 仅类型/旧测试存在）；加密分区直接跳过记账（`runtime.ts` 的 `activeLocalChange`）。事务在 `.done` 写入后可见；列表当前 `listCommittedTxIds()` 按 `.done` mtime 倒序，`defaultListUndoTxs` 把 limit 夹到 1–50，路由也只接受 1–50，没有 cursor/搜索/筛选；账本没有清理保留上限。
- 撤销安全性：`planUndo` 产出带 `planId` 的 `UndoPlan`；`applyUndo` 在锁内重算并比对 `planId`，再按 `expectedCurrentHash` 逐个恢复/删除；撤销只改本机，不改远端与共同基线。`SyncUndoDialog` 的预览→确认→回执三段式必须保留。
- 冲突裁决成本：`createSyncV2ConflictResolver.resolve` 会重读冲突、算 `planId`、核对本机 `LocalObjectIndex`、在有远端观察时每个路径调一次 `hostDiff.observe(null)`，最后 `conflictStore.setPending` 每次读入并整份写回 `conflicts.json`。把 1604 条在客户端逐条调用会变成 1604 次远端观察 + 1604 次整文件写，不可接受。
- 冲突存储 `StoredConflictRecordV2` 已有可选 `sectionId`，但 `conflictResolver.list()` 投影为 `SyncV2ConflictSummary` 时丢掉了它。
- 可复用组件已存在：`SectionCard`、`Card`、`RowList`、`Button`、`Badge`、`Banner`、`Checkbox`、`SearchInput`、`Select`、`PageHeader`、`Toolbar`、`Empty`、`Modal`、`SyncConflictDetail`（`SyncV2ConflictView` 可经纯适配转成其 `ConflictPreviewInput`）。`src/utils/line-diff.ts` 已有有界的 `diffLines` / `looksBinary`；`src/security/redaction.ts` 有 `redact`。
- 契约与测试：`docs/contracts/sync-v2-api-v1.md` 记录了 `/undo`、`/conflict` 的对外形状；`tests/conformance/sync-v2-api.test.ts` 校验 11 条路径与关键信封；`src/routes/sync-v2.test.ts`、`src/sync/v2/engine/assemble.test.ts`、`state/ledger.test.ts`、`state/conflict-resolution.test.ts`、`state/conflict-store.test.ts`、`client/sync/sync-api.test.ts` 是现有回归面。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 真实组件优先：用 `SectionCard` / `PageHeader` / `Toolbar` / `SearchInput` / `Select` / `Checkbox` / `RowList` / `Button` / `Badge` / `Banner` / `SyncConflictDetail` 搭两个卡片与两个子视图；mockup 只作布局参考，不复制其 CSS；新增布局类落在同步页样式分片并走 CSS 守卫 | 用户明确说设计稿只作参考、要用现有组件；避免第二套视觉体系 |
| 2 | 两个全量子视图是同步 tab 内的本地子视图（`main` / `conflicts` / `undo-all`），由 `SyncPanel` 持有；用 `PageHeader` 的返回按钮回主视图；顶部四个 tab 不变，不加 URL 路由 | 现有插件没有子路由；顶部 tab 是唯一导航；返回后主视图重新拉状态即可刷新 |
| 3 | 冲突卡片：0 条不渲染；1–5 条保留卡片内逐行处理（人话类型标签 + 当前可用动作）；>5 条只渲染摘要（数量、类型汇总、涉及分区、示例路径、主按钮「处理 N 项冲突」→ 工作台）；只统计 `state === 'open'`（缺 `state` 视为 open），`resolved-pending` 不算未裁决 | 大量冲突不再撑出 1604 行；少量冲突不强迫跳页；已裁决待落地的记录不重复处理 |
| 4 | 冲突工作台：客户端对已加载列表做路径搜索、类型/分区筛选、按派生类型分组；每行有复选框、单行可用动作、展开证据；证据先懒加载 `getSyncV2Conflict(path)`，再用纯适配器喂给现有 `SyncConflictDetail` | 列表最大 1604 条，客户端过滤足够；复用已有三方预览与「对比内容不可用」降级，不编造冲突 diff |
| 5 | 批量冲突裁决新增 `resolve-batch`（`choice` 只允许 `keep-local` / `use-remote`，明确不含 `delete`）：一批一次远端观察快照、一次冲突库读写；每个 item 带自己的 `planId`；逐项返回 applied / failed；store 在锁内重查每个 `planId`；单批上限 2000，UI 对更大选择按 2000 分块串行并显示进度 | 1604 条逐条调用的观察与整文件写成本不可接受；逐项 planId 加锁内重查保住「旧确认不能套新盘面」；批量删除有不可逆风险，留给逐条 danger 按钮 |
| 6 | 账本摘要扩展为 `{txId, at, sectionId, objectCount, sourceCounts, paths}`：`paths` 改由共享纯函数选出代表路径（排序后按父目录去重各取 1 条、最多 2 条，不足 2 条从剩余路径补足）；`sourceCounts` 按同事务内每个路径**最后一条记录的 source** 计数（计数之和等于 `objectCount`），值域含 `local`/`remote`/`merge`/`delete`；账本新记录写入可选 `sectionId`，旧记录缺省为 `null` | 来源计数必须与文件数自洽；按最后写入归类与逐路径动作一致；旧记录不能丢，只能降级为未归属分区 |
| 7 | 账本列表接口改为 cursor 分页 + 服务端筛选（`query`、`source`、`sectionId`、`since`），按 `.done` mtime 倒序 + txId 稳定序；返回 `{txs, nextCursor}`，不返回总数；卡片取 `limit=5`，全量每页 20，`nextCursor` 非空才显示「查看全部/加载更多」 | 现有 1–50 无分页且接口不知道分区/来源；不返回总数避免为分页再全量扫描 |
| 8 | 新增只读 `undo` 动作 `detail` 与 `diff`：`detail` 复用 `collapseByPath` / `decideUndoPath` 的既有判定给出逐路径「当时动作 + 当前撤销判定」，不返回字节；`diff` 只接受该事务记录过的路径，读 before/after 两侧内容并用 `diffLines` 生成有界行级差异；缺失侧按新增/删除表达；二进制、读不到 after、超限返回 `available:false` + 机器可读原因；文本在宿主出口过 `redact`，客户端渲染再过一次 | 撤销确认保持不变；详情必须与 `planUndo` 同一套判定；after 字节可能不在本机，必须诚实降级；diff 是内容出口，不能把原文写进日志/错误 |
| 9 | 撤销 UI：卡片最多 5 条 + 行内展开（逐路径动作、跳过原因、惰性 diff）；「查看全部」仅在有下一页时出现；全量页用 `Toolbar` + `SearchInput` + `Select` 做搜索/来源/分区/时间筛选 + 加载更多；不做多选/批量撤销；撤销仍打开现有 `SyncUndoDialog` | 用户确认的范围；撤销必须逐条带 `planId`，批量语义未定义 |
| 10 | 冲突列表的 `sectionId` 从存储记录投影到 `SyncV2ConflictSummary`（可选）；旧记录缺省归入「未归属分区」，不按路径猜；冲突类型与可用动作抽成共享纯函数并翻译成中文/英文，不再显示 `delete-vs-modify` 原始枚举 | 存储已有权威 `sectionId`；路径归属对共享根有歧义；用户明确要分类可读 |
| 11 | 批量冲突成功后，工作台用同一份列表里 `state === 'resolved-pending'` 的数量显示一条「已裁决 N 项，等待下一轮同步落地」；不把 pending 当未裁决行继续处理 | 1604 条批量后不能让用户误以为已经同步完成；状态已有数据，不必新接口 |
| 12 | 概览四格的「冲突」计数不在本轮改；契约文档、conformance、known-limits、CHANGELOG 同轮更新 | 概览数与未裁决数是产品口径问题，另定；对外 API 形状变了就必须同轮对齐 |

## 2 改动面

- 契约/类型：`src/sync/v2/contracts.ts`（`ChangeRecord` 增可选 `sectionId`，抽出共享 `ChangeSource`）；`src/sync/v2/view-types.ts`（`SyncV2ConflictSummary.sectionId`、账本分页/摘要/详情/差异/批量类型）。
- 账本后端：`src/sync/v2/engine/executor.ts`（`LocalObjectChangeEvent` 与各 `onLocalChange` 携带 `sectionId`）；`src/sync/v2/engine/runtime.ts`（写记录带分区）；`src/sync/v2/state/ledger.ts`（记录校验 + `.done` 条目时间戳查询）；`src/sync/v2/engine/assemble.ts`（`defaultListUndoTxs` 分页/筛选/摘要聚合）；`src/sync/v2/engine/sources.ts`（详情事实与差异读取，复用既有判定）；`src/sync/v2/engine/port.ts`（新 engine 方法）。
- 冲突后端：`src/sync/v2/state/conflict-store.ts`（批量 pending 写入，共用单条 pending 的 supersede 逻辑，锁内一次读写）；`src/sync/v2/state/conflict-resolution.ts`（列表投影 `sectionId`、`resolveMany`、单次远端观察快照）；`src/sync/v2/engine/assemble.ts`（观察器改为可复用快照）；`src/sync/v2/engine/port.ts`（`resolveConflicts`）。
- 路由与客户端 API：`src/routes/sync-v2.ts`（`/undo` 的 `detail`/`diff` 与分页筛选参数；`/conflict` 的 `resolve-batch`、列表 `sectionId`；写门、校验、读超时）；`src/client/sync/sync-api.ts`（类型化方法）。
- 共享纯逻辑：`src/sync/v2/view-types.ts`（代表路径、账本记录聚合、来源计数、动作与 cursor 纯函数；引擎层不得反向 import `src/ui/**`）；`src/ui/sync-v2/undo-view.ts`（保留既有展示映射）；`src/ui/sync-v2/conflict-view.ts`（新：类型派生、可用动作、open 过滤、分组、摘要、v2 冲突视图 → `ConflictPreviewInput` 适配）。
- 客户端 UI：`src/client/sync/v2/SyncRecentUndoCard.tsx`（改为账本摘要卡）；`src/client/sync/v2/SyncConflictResolveCard.tsx`（摘要/少量行两态 + 工作台入口）；新 `src/client/sync/v2/SyncUndoListPage.tsx`、`SyncUndoDetail.tsx`、`SyncConflictWorkbench.tsx`；`src/client/sync/v2/SyncUndoDialog.tsx`（保留现有流程，必要时加打开入口占位，不新增第二套确认）；`src/client/sync/SyncPanel.tsx`（子视图状态、返回、淡出；`SyncDialogsHost` 常驻）；`src/client/sync/sync-locales.ts`（zh/en 文案，含批量/详情/筛选/空态）。
- 样式：`src/client/styles/pages/backups.css`（同步页样式分片；只加现有原语无法表达的行内详情/差异行等必要布局，token-only，遵守结构和行数守卫；不复制 mock CSS）。
- 测试：新增/更新 `src/ui/sync-v2/undo-view.test.ts`、`src/ui/sync-v2/conflict-view.test.ts`、`src/sync/v2/state/ledger.test.ts`、`src/sync/v2/state/conflict-store.test.ts`、`src/sync/v2/state/conflict-resolution.test.ts`、`src/sync/v2/engine/sources.test.ts`、`src/sync/v2/engine/assemble.test.ts`、`src/routes/sync-v2.test.ts`、`src/client/sync/sync-api.test.ts`、`src/client/sync/sync-conflict-wiring.test.ts`、`tests/conformance/sync-v2-api.test.ts`。
- 文档面：`CHANGELOG.md` 的 `## [Unreleased]`；`docs/contracts/sync-v2-api-v1.md`（undo/conflict 请求响应表与写门）；`docs/known-issues/known-limits.md` §29/§31（名称、接口动作、界面状态）；`docs/evidence/sync-channel.md`、`docs/evidence/sync-ui-wiring.md`（本轮实测证据与控件→端点对照）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 同步页冲突卡片在 0 条时不渲染、1–5 条时仍可逐行处理（显示人话类型与当前可用动作）、>5 条时只渲染摘要与「处理 N 项冲突」入口；1604 条场景页面不再渲染 1604 行；只统计 open（缺 state 按 open），resolved-pending 不出现为未裁决行 |
| AC2 | 冲突工作台有路径搜索、类型/分区筛选、按类型分组、逐行复选框与可用动作、展开证据；证据用现有 `getSyncV2Conflict` + `SyncConflictDetail`，真实 1604 条在 text 全空时显示「对比内容不可用 · 仅显示摘要」+ 三侧 hash，不伪造 diff；返回同步后顶部/卡片刷新 |
| AC3 | 批量裁决：选择后只出现所有选中项都支持的 `keep-local` / `use-remote`（不含 delete）；确认前有预览；一次 `resolve-batch` 至多一次远端观察、一次冲突库写入；逐项校验失败不影响其他项且结果如实列出；锁内重查 stale planId；超过 2000 项由 UI 分块串行；`resolved-pending` 数量以「等待下一轮同步落地」提示 |
| AC4 | 账本摘要/列表：卡片请求 5 条并按 `.done` 倒序；每条含分区（旧记录为空）、唯一文件数、来源计数（合计等于文件数）、最多 2 条代表路径；`nextCursor` 非空才出现「查看全部」；全量页可搜索/按来源/分区/时间筛选并加载更多，不显示总数，不做多选 |
| AC5 | 账本 `detail` 返回逐路径当时动作、来源与当前撤销判定（与 `planUndo` 一致，包含 skipped 原因）；`diff` 只对事务内路径返回 before→after（创建/删除用空侧表达），二进制/缺 after/超限返回 unavailable 原因；不存在路径或非本 tx 路径不读内容；文本出口与渲染双重脱敏 |
| AC6 | 卡片与全量页的「撤销」都仍调用现有 `SyncUndoDialog` 的三段式（预览 planId→确认→结果）；不提供多选/批量撤销；重新展开/返回主视图后列表与状态刷新 |
| AC7 | 契约文档与 `tests/conformance/sync-v2-api.test.ts` 覆盖新字段/动作；`npm run typecheck`、相关单测、`npm test`、`npm run build`、`bundle-selfcontained.test.ts`、`npm run check:all` 通过；真实只读烟测不清掉用户的 1604 条冲突 |
| AC8 | `CHANGELOG.md` Unreleased、`docs/contracts/sync-v2-api-v1.md`、`docs/known-issues/known-limits.md` §29/§31 与两份证据文档已按实际实现更新；中文/英文新增文案齐全且 i18n 守卫通过 |

## 4 边界 / 风险

- 真实冲突预览的 `text` 为空；冲突工作台必须复用现有降级，不得为了「看起来有证据」自造文案或去读未授权的文件内容。
- 批量裁决不是 1604 次单条调用的包装：要测试「一次 batch 只调一次远端观察、一次 store 写」；若观察返回 `undetermined`，整批失败且不写入；写锁内逐项重查 planId，失败项不写；不得在真实用户数据上跑 resolve 验证。
- 账本无保留上限且有上千事务时，带筛选/搜索的列表要读更多记录；用 cursor 只扫描到当前页，路由沿用数据面超时，超时如实失败不截断。全部时间不显示总数。
- 旧账本记录没有 `sectionId`；它们可读、可撤销，但只能归入「未归属分区」，分区筛选不会误把它们放进某个分区。
- after 内容可能已被后续改动覆盖或只存在远端；二进制/过大/缺内容只能返回不可用；差异行数用 `diffLines` 的既有上限，不能把大文件整段塞进响应或 DOM。
- diff 是配置内容出口：宿主出口与客户端渲染都要 `redact`，错误/日志/不可用原因不携带原文或路径凭据；只接受本事务记录过的路径，避免变成任意 blob 读取器。
- 同步概览的「冲突」仍按 diff 分类计算，与未裁决 1604 的口径不同；本轮保留，避免把两个产品口径混成一次静默改动。
- 冲突批量 `delete` 不可用；逐条 `delete` 仍是 danger 按钮且保留现有确认/写门。resolved-pending 不被计为未裁决，下一轮同步重新观察才会收敛或重开。
- `SyncPanel.tsx` 有体量棘轮：子视图/列表/工作台拆新文件，主文件只保留子视图切换与回调；视觉使用现有原语，新增 CSS 受样式守卫约束。
- 客户端与宿主同包发布；契约新增字段对旧缓存客户端向后兼容（新增可选字段/新 action），旧 `limit` 仍按原范围接受并映射到分页大小。

## 5 非目标

- 不改渠道卡、同步概览四格、设置弹窗、顶栏四个 tab 或任何顶层路由。
- 不做撤销多选/批量、跨事务撤销、远端撤销、账本清理/保留策略；不撤销加密分区。
- 不为冲突新增原文存储或内容 diff 能力；不做自动裁决/自动采用远端；不做批量删除。
- 不迁移旧账本记录补写 `sectionId`，只为新记录写入；旧记录降级显示。
- 不把 1604 条冲突迁移/清理，不在测试或真机烟测中实际裁决用户现有冲突。
- 不虚拟化长列表（本轮先按加载到的记录渲染，限高内滚）；如后续冲突规模继续增长另行立项。
