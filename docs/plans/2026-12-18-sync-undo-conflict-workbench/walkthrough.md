# Walkthrough — 同步页：未裁决冲突工作台与可撤销账本

> 状态：done

## 1 改动

### 后端与契约

- `src/sync/v2/contracts.ts`：`ChangeSource`；`ChangeRecord` 新增可选 `sectionId`。
- `src/sync/v2/engine/executor.ts` / `runtime.ts` / `state/ledger.ts`：本地对象变更事件携带 `sectionId`，账本记录解析并回写；`ledger` 新增 `listCommittedTxEntries()`。
- `src/sync/v2/view-types.ts`：账本摘要新增 `sectionId`、来源计数与代表路径；新增 `SyncV2UndoListPage` / `SyncV2UndoDetail` / `SyncV2UndoDiff` / `SyncV2UndoRecordSummary` 与 `SyncV2ConflictBatch*` 类型；共享纯函数 `selectRepresentativePaths`、`summarizeUndoRecords`、`undoSourceCounts`、`undoActionOf`、cursor 编解码；冲突批量上限 `SYNC_V2_CONFLICT_BATCH_MAX_ITEMS = 2000`。
- `src/sync/v2/engine/assemble.ts`：`defaultListUndoTxs(request)` 改为按 `.done` mtime + txId 的 cursor 分页，支持 query/source/sectionId/since；一次 `observeConflictRemoteSnapshot` 供整批使用。
- `src/sync/v2/engine/port.ts` / `sources.ts`：新增 `undoDetail`、`undoDiff`、`resolveConflicts`；detail 复用既有撤销判定，diff 复用 `readObjectBytes` + `diffLines`，返回文本经 `redact`，二进制/缺内容/超限返回不可用原因。
- `src/sync/v2/state/conflict-store.ts` / `conflict-resolution.ts`：`setPendingMany` 一次读、一次写；`resolveMany` 逐项复核 record/planId/choice/本机/远端快照，失效项只进 `failed`；远端 undetermined 整批零写入。
- `src/routes/sync-v2.ts`：`/undo` 支持 `list|detail|diff|preview|apply`；`/conflict` 支持 `resolve-batch`（写门内，1–2000 项，去重校验，不允许 delete）。

### 客户端 API 与 UI

- `src/client/sync/sync-api.ts`：`listSyncV2UndoTxs` 改为接受分页/筛选请求并返回 `{ txs, nextCursor }`；新增 `getSyncV2UndoDetail`、`getSyncV2UndoDiff`、`resolveSyncV2ConflictBatch`。
- `src/client/sync/v2/SyncConflictResolveCard.tsx`：只统计 open；1–5 条逐行 + 打开工作台，>5 条摘要 + 「处理 N 项冲突」。
- `src/client/sync/v2/SyncConflictWorkbench.tsx`、`conflict-labels.ts`：路径搜索、类型/分区筛选、按类型分组、逐行证据（复用现有 `SyncConflictDetail`）、复选框、批量条（所有选中项共有的 keep-local/use-remote）、确认弹窗、按 2000 分块串行、失败项保留。
- `src/client/sync/v2/SyncRecentUndoCard.tsx`：请求最近 5 条；仅在 `nextCursor` 非空时给「查看全部」。
- `src/client/sync/v2/SyncUndoListPage.tsx`、`SyncUndoRow.tsx`、`SyncUndoDetail.tsx`、`undo-labels.ts`：全量页搜索/来源/分区/时间筛选与加载更多；行内逐路径动作、来源、撤销判定与按需 diff；不提供多选/批量撤销；撤销仍走 `SyncUndoDialog` 三段式。
- `src/client/sync/v2/SyncSubviews.tsx`：冲突工作台/账本全量两个子视图的宿主；`SyncPanel.tsx` 只保留 `main | conflicts | undo-all` 切换。
- `src/client/common/primitives/ui.tsx`：`Checkbox` 支持 `ariaLabel`。
- `src/client/sync/sync-locales.ts` 与 `src/client/styles/pages/backups.css`：中英词条与 token-only 样式。
- `src/ui/sync-v2/conflict-view.ts`：冲突类型派生、可用动作、open 过滤、类型分组/摘要、v2 视图 → `ConflictPreviewInput` 适配。

### 测试与文档

- 新增 `src/sync/v2/view-types.undo.test.ts`、`src/ui/sync-v2/conflict-view.test.ts`、`tests/sync/v2-undo-list-detail.test.ts`、`src/sync/v2/state/conflict-resolution-batch.test.ts`。
- 扩展 `src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`、`src/sync/v2/engine/route-param-bounds.test.ts`、`src/client/sync/sync-api.test.ts`。
- 更新 `CHANGELOG.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/known-issues/known-limits.md` §29/§31、`docs/evidence/sync-channel.md`、`docs/evidence/sync-ui-wiring.md` 与 `docs/audits/agent-context-inventory.generated.md`。

### 与计划的偏差

- 共享纯逻辑落在 `src/sync/v2/view-types.ts`，而不是 `src/ui/sync-v2/undo-view.ts`；引擎不能反向依赖 `src/ui/**`。`undo-view.ts` 保留既有显示映射。
- 为守住 `SyncPanel.tsx` 主文件行数棘轮（三个视图文件合计 ≤1610），新增 `src/client/sync/v2/SyncSubviews.tsx`，`SyncPanel.tsx` 只做子视图切换；合计 1603 行。
- 新增账本测试原拟放在 `src/sync/v2/engine/undo-list-detail.test.ts`，因 `engine` 目录已达 78 文件（登记 77）触发 layout 棘轮，最终放在 `tests/sync/v2-undo-list-detail.test.ts`。
- 未实现多选/批量撤销、批量 delete、内容级冲突 diff 伪造，与计划一致。

## 2 验证证据

- `npm run typecheck`：通过（多次，含最终改动后）。
- 定向测试：`view-types.undo`、`conflict-view`、`v2-undo-list-detail`、`conflict-resolution-batch`、`routes/sync-v2`、`ledger`、`conflict-resolution`、`sources`、`assemble`、`sync-api`、`tests/conformance/sync-v2-api` 合计 **175 pass**；移动测试后 `tests/sync/v2-undo-list-detail.test.ts` 单独 **2 pass**。
- `node --test src/client/sync/SyncSettingsView.test.ts`：**27 pass**（行数棘轮修复后；合计 1603 行 ≤ 1610）。
- 全量 `npm test`（修复行数棘轮后的最终运行）：**9373 tests / 9369 pass / 0 fail / 4 skipped**（exit 0）。首次全量曾因 `SyncPanel` 视图文件合计 1628 > 1610 失败 1 条，后续通过抽出 `SyncSubviews.tsx` 修复并重跑。
- `npm run build`：通过（tsdown，生成 `lib/client.js`）。
- `node --test src/client/bundle-selfcontained.test.ts`：**1 pass**（注：bundle 内出现 `node:https` 是测试工具给出的既有提示，不是失败）。
- `npm run check:all`：**通过（exit 0）**；含 shape、dependency-cruiser、knip（仅输出存量未使用导出报告，不阻断）、markdownlint、doc-paths、plans、skills、doc-versions、AGENTS 预算、prose、agent-context inventory、CSS/i18n 守卫（54 pass）、layout 与 typecheck。
- 真实 UI（独立 web 实例，只读；隔离端口 58189）：真实数据当时冲突数 0、账本为空，因此用只读 mock 验证：冲突摘要卡（7 open + 1 resolved-pending，显示「7 项待处理」「本机已删除，远端有修改」「处理 7 项冲突」）、工作台（搜索/筛选、待裁决提示、全选框、行复选框、批量条「已选 2 项 · 采用远端 2 项」、证据展开「对比内容不可用」）以及账本 5 条摘要、`查看全部`、全量页筛选、行内展开、路径 diff 均可渲染；浏览器控制台 errors 均为 `[]`。未对真实数据执行 resolve/apply。
- 真实 UI 验证使用的构建早于最后一次 `SyncSubviews.tsx` 抽取；该抽取后已重新构建并通过 typecheck、bundle 自检与 `check:all`，未再重跑浏览器冒烟。

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `SyncConflictResolveCard` 只统计 open；0 条不渲染、1–5 行、>5 摘要+入口；mock 7 行验证工作台入口与摘要；`conflict-view.test.ts` 覆盖 open 过滤与分组。 |
| AC2 | PASS | 工作台搜索/类型/分区筛选、分组、逐行动作与复选框、`getSyncV2Conflict` + `SyncConflictDetail` 证据；真实数据原文为空时仅显示摘要/哈希；mock 验证证据展开；返回后回调刷新。 |
| AC3 | PASS | 批量条只取共有 keep-local/use-remote（不含 delete）；确认弹窗；`resolve-batch` 单次远端快照 + 单次库写；逐项失败保留；锁内复核 planId；UI 2000 分块；`conflict-resolution-batch.test.ts` 与路由测试覆盖。 |
| AC4 | PASS | 卡片请求 `limit:5`，`nextCursor` 才显示「查看全部」；摘要含分区/对象数/来源计数/代表路径；全量页搜索/来源/分区/时间筛选与加载更多；无总数、无多选；`view-types.undo.test.ts` 与路由测试覆盖。 |
| AC5 | PASS | `detail` 逐路径动作/来源/撤销判定；`diff` 仅事务内路径，创建/删除空侧、二进制/缺内容/超限返回不可用原因、出口与渲染双重脱敏；非本 tx 路径不读内容（404）；测试覆盖。 |
| AC6 | PASS | 卡片与全量页「撤销」均打开现有 `SyncUndoDialog` 三段式；无多选/批量撤销；撤销/裁决后触发刷新；mock 展开与返回验证。 |
| AC7 | PASS | 契约文档与 conformance 已更新；typecheck、定向测试、全量测试、build、bundle 自检、check:all 全部通过；真实只读烟测未清掉用户冲突。 |
| AC8 | PASS | CHANGELOG、契约、known-limits §29/§31、两份证据文档已更新；中英词条齐全，i18n 守卫（含硬编码扫描与 en 零 CJK）通过。 |

## 4 决策 / 偏差（Ruling）

- 设计稿仅作参考，使用现有页面组件与样式；未照搬 mock CSS。
- 可直接算的共享逻辑放 `src/sync/v2/view-types.ts`（引擎层不得 import `src/ui/**`）；`conflict-view.ts` 承载冲突展示派生与三元组适配。
- 行数棘轮：以新文件 `SyncSubviews.tsx` 承接子视图，而不是上调上限。
- layout 棘轮：把新增测试移出 `src/sync/v2/engine` 到 `tests/sync/`，并同步更新文档路径。
- `agent-context-inventory.generated.md` 是生成物，在文档改动后用 `node scripts/audit-agent-context.mjs` 刷新。

## 5 未验证 / 遗留

- 真实同步页「同步概览」的冲突计数（diff 分类口径）与未裁决冲突数（对象级）术语相同、数字不同；按计划 §5 非目标未处理。
- 真实冲突预览接口对当时的 1604 条返回原文为空，工作台只能显示摘要与哈希；内容级 diff 需要先补齐冲突三侧文本获取能力（并评估数据保留/脱敏），另行立项。
- 真实 UI 浏览器验证早于最后的 `SyncSubviews.tsx` 抽取 / 再构建；结构抽取已由 typecheck、全量测试、bundle 自检与 check:all 覆盖，未再次启动浏览器做最终构建的截图烟测。
- 真实用户数据上的批量裁决/撤销仍未执行（有意为之：只读验证）；写路径由单元测试、路由测试与 conformance 覆盖。
- 工作树中还有其他人未提交的改动，本轮未执行 commit。

## 6 后续微调：撤销账本行动作区与详情宽度（2026-12-18）

- 把账本行改为专用 `UndoList`（`SyncUndoRow.tsx`，复用 `rowList`/`rowListItem` 外观）：行头右上固定「撤销」+ 展开/收起箭头按钮，展开/收起不再改变按钮位置；详情面板放到行头下方、横跨整行；差异长行可横向滚动。
- 新增 `undo.expand` / `undo.collapse` 中英文案；箭头按钮带 `aria-expanded`。
- 真实构建 + 只读 mock 实测：展开前后撤销按钮 `x=904, y=606.8` 不变，展开按钮位于其右侧 `x=948` 且同一水平线；详情滚动区 479px（行头内宽 481px、面板 1px 边框）；全量子视图同样通过；控制台 errors `[]`。
- 后续按用户要求恢复整行点击：`UndoRow` 整行点击展开/收起，动作区与详情内阻止冒泡，箭头按钮保留为键盘/读屏入口（`aria-expanded` + `aria-controls`）；详情接入既有 `Collapse`（`grid-template-rows 0fr⇄1fr`、0.18s、内容 60ms 淡入，reduced-motion 关闭过渡）。实测行高 76 → 174.5（采样中）→ 175.5，展开按钮/撤销按钮位置不变，详情内路径按钮不误收外层。
- 撤销弹窗计划清单补内边距：`diffScroll` 叠加既有 `planScrollPadded`（实测 `4px 8px`），「将恢复的对象」与路径不再贴边框。
- 用户要求临时冲突演示：无真实冲突时显示演示入口，进入 `conflicts-demo` 子视图；当时的临时演示文件提供 8 条 open + 1 条 pending 演示数据与本地三方证据，演示裁决只改内存列表（pending/批量结果可见），不调用 conflict 接口、不写真实冲突库。实测进入演示后 conflict 请求数 0，批量「采用远端 2 项」确认后「已提交 2 项」、pending 变 3 项；控制台 errors `[]`。该临时入口、演示文件与 `conflicts-demo` 子视图已于 2026-12-18 用户验收后移除。
- 冲突工作台行按同一交互收口：`RowList` 新增可选 `below`（全宽次级内容 + 顶部对齐行头），证据面板移到行头下方、横跨整行；行内动作（采用远端 / 收起证据）固定在右上；`SyncConflictEvidence` 按行加载，接入 `Collapse` 动画（0.18s、内容淡入、首次展开才挂载、收起保留内容）；证据外层 `conflictDetail` 去掉边框/内边距，只保留内层 `diffScroll` 边框。实测动作坐标不变、证据 505px（行宽 525px）、外层 0px / 内层 1px 边框、行高 40 → 287.8（采样中）→ 292.3；控制台 errors `[]`。
- 工具栏支持 `searchFirst`（搜索左、筛选右）；冲突工作台与账本全量页都使用该布局。实测工作台搜索框 `x=494`、类型 `x=771`、分区 `x=887`；控制台 errors `[]`。
