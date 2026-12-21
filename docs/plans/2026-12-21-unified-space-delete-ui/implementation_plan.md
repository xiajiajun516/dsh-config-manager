# 统一「占用与删除」页前端（implementation plan）

**Goal:** 按已批准的 `.tmp/unified-space-mockups/`，把「备份与迁移 › 环境 › 空间」重构为单卡「占用与删除」页，并接入并行中的磁盘区删除与同步账本 wipe 接口。

**依据：** 已批准 mockup（`.tmp/unified-space-mockups/README.md`、`shots/`、`app.js`）；界面队长派工口径（单卡/15 行/勾选/确认/部分失败/未统计/空态）；仓库规则 `AGENTS.md`、`docs/architecture/client-ui-rules.md`、`DESIGN.md`、`docs/plans/README.md`。

## 0 已核实事实

- `EnvironmentSpaceView.tsx` 当前挂 `<DiskUsageCard fillViewport>`，后者 `fillViewport` 分支返回 `.envSpaceBody`；`SyncLedgerSpaceCard.tsx` 为独立第三张卡（旧布局守卫 `space-layout-guard.test.ts` 钉住）。
- `DiskUsageCard.tsx` 的非 `fillViewport` 路径仍被 `files-layout.test.ts`、`disk-usage-card-legacy.test.ts`、`use-recovery-write.test.ts`、`disk-usage-view.test.ts` 及 `coverage-audit-card.test.ts` 的挂载断言引用；`EnvironmentSpaceView` 必须继续包含 `<DiskUsageCard api={api}` 才能保留这些既有守卫的行为口径。
- `GET /api/dsh-config-manager/disk-usage` 返回 `DiskUsageReport`（13 个 `areas` + `legacy` 可选）；`GET /api/dsh-config-manager/sync/v2/ledger` 返回 `SyncV2Result<SyncV2LedgerSpaceStats>`；`SyncLedgerSpaceCard` 目前只负责旧 `preview/apply` cleanup（保留兼容）。
- 宿主新接口契约（并行队待落地）：`POST /api/dsh-config-manager/disk-usage/delete`（`{action:'preview', areas}` / `{action:'apply', planId}`，`DiskDeleteAreaId` 恰为 13 个 disk area + `legacy-checkpoints`）与 `POST /api/dsh-config-manager/sync/v2/ledger` 的 `wipe-preview` / `wipe-apply`。
- 现有 `ConfigManagerApi`（`src/client/api.ts`）与 `SyncApi`（`src/client/sync/sync-api.ts`）尚无上述客户端方法；路由常量唯一来源为 `src/client/common/infra/routes.ts`。
- `tests/i18n-hardcoded-guard.test.ts` / `src/ui/i18n.test.ts` / `css-*.test.ts` 约束：TSX 不硬编码中文、新增文案 zh/en 成对入 `src/ui/i18n.ts`、颜色只消费 `--cm-*`、间距/字号/圆角只用既有档位。
- 现有旧守卫 `src/client/environment/space-layout-guard.test.ts` 与 `sync-ledger-wiring.test.ts` 需按新单卡结构改写；`DiskUsageCard` 非 `fillViewport` 旧行为保留。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 新增纯视图模型 `src/ui/environment/space-delete-view.ts`，所有行模型/勾选合计/弹窗模型/执行计划/结果汇总/错误码映射为无 React 纯函数并单测 | 本仓无 DOM 测试环境；把判定与文案键收敛到 node 可测层，组件只装配 |
| 2 | 新增 `SpaceUsageCard.tsx`（单卡页面）与 `SpaceDeleteDialog.tsx`（基于 `Modal` 的自定义确认弹窗，保留取消初始焦点/Esc/遮罩约定与固定知晓行） | 危险确认需要「正文列表可内滚 + 固定知晓行 + 固定底栏」，`ConfirmDialog` 的 `children` 会随正文滚动，无法满足固定知晓行；共享 `Modal` 的 `aria-modal` 缺失与通用焦点还原不在本任务范围（2026-12-21 审查登记为遗留，待规划队长另立统一修复） |
| 3 | `DiskUsageCard` 保留非 `fillViewport` 实现（旧守卫与可能的下钻用途不变）；`fillViewport` 分支委托 `SpaceUsageCard`，`EnvironmentSpaceView` 只挂一个 `DiskUsageCard` | 不破坏无关旧用途与既有守卫，同时页面只有单卡 `.spaceCard` |
| 4 | 旧 `SyncLedgerSpaceCard.tsx` 删除；旧 `previewSyncV2LedgerCleanup/applySyncV2LedgerCleanup` 保留在 API 层供旧用途/测试 | 新页统一用 wipe 接口与磁盘删除接口；旧清理语义不在本页出现 |
| 5 | 页面文案新增 `spaceDelete.*`（zh/en 成对追加，复用 `diskUsage.area.*` 标签/说明与 `diskUsage.files`、`diskUsage.clean.now`、`commonCancel`、`commonRetry`），账本行复用 `syncT` 的 `ledgerSpace.*` 键 | 满足既有指纹只许追加；复用现有命名空间 |
| 6 | 确认弹窗 {预计释放} 使用 preview 返回的 `totalBytes` 之和（仅勾 `sync` 时跳过 ledger wipe-preview，不重复计入）；底栏实时按行勾选去重计算 | 符合批准口径：底栏按所选行现算，确认框以 preview 为准且不重复 |
| 7 | 部分失败保留失败项勾选与行内 `未删除：<原因>`，成功项按返回 `report` 更新并取消勾选；`sync` 失败时同选账本行标失败；整请求失败保留勾选并刷新 | 按批准的部分失败/重试口径，不伪造成功 |
| 8 | **环境锁 `locks` 是唯一不可删例外**：行保持可见并显示真实占用，但 `disabled`/`undeletable` 恒真，行内原因 `spaceDelete.meta.locksUndeletable`（zh「运行中保护锁，不能删除」），且选择、确认、preview/apply 计划、结果汇总全部排除它 | 用户 2026-12-21 裁定接受宿主接口的 `locks` 例外（apply 时必须持有 `<dataDir>/locks/environment.lock` 与心跳，整块删除会破坏跨进程互斥）；其余 13 区与账本行照常可勾选 |
| 9 | **独立审查 FAIL 返工（2026-12-21）**：确认框取消/关闭不改任何状态（`notice`/失败原因清理移到 apply 真正开始）；取消勾选失败行经纯函数 `spaceDeleteDismissFailure` 重算/清空 warn 横幅；弹窗自行在打开前捕获触发元素并在关闭后还原到它（成功删除后按钮禁用时兜底聚焦卡片区域），不改共享 `Modal.tsx`；0 B 账本行追加「无可删除数据」；快捷选择后滚到首个选中行 | 审查问题 1/2 必须修复，3 条轻微项顺带对齐批准口径；不扩大范围到共享弹窗原语（影响全仓） |

## 2 改动面

- `src/ui/environment/space-delete-view.ts`、`src/ui/environment/space-delete-view.test.ts`：新增纯模型与单测（放 `ui/environment/`，避免 `src/ui` 平铺文件超过布局守卫登记上限）。
- `src/ui/i18n.ts`：追加 `spaceDelete.*` zh/en 键。
- `src/client/common/infra/routes.ts`：新增 `CONFIG_MANAGER_API.diskUsageDelete`。
- `src/client/api.ts`：新增 `previewDiskUsageDelete` / `applyDiskUsageDelete`。
- `src/client/sync/sync-api.ts`：新增 `previewSyncV2LedgerWipe` / `applySyncV2LedgerWipe`（沿用 `syncV2Answer` / `SyncV2Result`）。
- `src/client/environment/SpaceUsageCard.tsx`、`SpaceDeleteDialog.tsx`：新单卡与弹窗组件。
- `src/client/environment/EnvironmentSpaceView.tsx`：只挂 `<DiskUsageCard api={api} fillViewport syncApi={syncApi} syncT={syncT} />`。
- `src/client/recovery/DiskUsageCard.tsx`：新增可选 `syncApi/syncT`，`fillViewport` 分支委托 `SpaceUsageCard`，非 `fillViewport` 旧实现不变。
- `src/client/environment/SyncLedgerSpaceCard.tsx`：删除（旧两卡结构）。
- `src/client/styles/pages/environment.css`：移除旧空间卡规则，新增 `.space*` 单卡/列表/滚动条/弹窗规则；`home.css` / `view-spacing.css` 非必要不改。
- 守卫/测试：更新 `src/client/environment/space-layout-guard.test.ts`、`sync-ledger-wiring.test.ts`；必要时仅更新 `coverage-audit-card.test.ts` 的挂载断言（仍保留「空间子视图挂载磁盘占用入口」的意图）。
- 文档面：`CHANGELOG.md` 的 `## [Unreleased]` 追加**唯一一条**中英双语「环境 › 空间」统一入口条目；本计划三件套。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 页面只渲染一张 `.spaceCard` 占满 `.pageContent`；无 `.envSpaceBody` / `.envCleanupCard` / 旧第三张卡；`.spaceCard` 自身不撑出 `.shellMain`（不整页滚动）。 |
| AC2 | 固定卡头（标题 `占用与删除` + 合计 `size + files` + 快捷 `勾选可重建缓存` + 刷新）、可滚动 15 行列表（13 disk areas + 遗留 checkpoints + 合并账本行）、固定底栏（`已选 N 项 · 预计释放 X` + `立即清理`）。 |
| AC3 | 行标签 4 档（不可恢复/运行态/可重建/遗留 · 不计入合计）与行排序/说明/后果与 mockup 一致；未统计/0 B 行禁用；未统计不计合计并给 info 条；空态/全 0 给 info 条；加载骨架/失败重试。 |
| AC4 | 默认全不勾；快捷只选/取消 `tmp`/`marketCache`/`marketWork` 可勾项；无全选所有数据；`sync` 与账本同选时逐项列出、预计释放只计一次；仅勾账本走 wipe-preview，勾 `sync` 时只走磁盘 preview/apply。 |
| AC5 | 普通确认（仅可重建）与危险确认（含不可恢复/运行态）标题/正文/按钮/知晓勾选与 mockup 一致；危险确认未勾知晓按钮禁用；焦点在取消、Esc/遮罩可关；取消/关闭不改任何状态（勾选、失败原因、横幅、列表）；关闭后焦点还原到触发按钮（不可用时兜底到卡片区域）。 |
| AC6 | preview 失败/不可用 → toast/banner + 刷新、保留勾选、不进确认框；apply 成功项变 0 B/已删除并取消勾选、失败项保留勾选+行内原因+顶部 warn；整请求失败保留勾选并刷新；已删除后成功后刷新 ledger 与必要的磁盘统计。 |
| AC7 | 文案不硬编码中文，新键 zh/en 成对；CSS 只消费 `--cm-*` 且通过 `check:css`；新增/更新守卫覆盖单卡结构与路由/API 接线。 |
| AC8 | `npm run typecheck`、`npm run check:css`、相关 node 测试、`npm run build` + `bundle-selfcontained.test.ts` 通过；`npm run check:all` 若被并行宿主队阻塞则如实记录。真机（隔离 `dsh --profile web --port 0 --no-open` + Playwright）在 901×784 与 900×620 覆盖关键状态并给出截图/测量；宿主未就绪则用 mock 并标注。 |
| AC9 | `locks` 行即使有字节（如真实 182 B / 3 文件）也不可勾选、行内显示 `运行中保护锁，不能删除`；模拟选择/快捷/确认/sync+账本编排均不会把它放进 preview/apply 的 `areas` 或确认项，其余 13 区与账本行照常。 |
| AC10 | 审查返工：部分失败→重试确认框→取消后横幅/行内原因/勾选/底栏逐项不变；取消/Esc/✕/遮罩关闭后焦点回到「立即清理」；确认完成后按钮已禁用时焦点兜底到卡片区域；取消勾选失败行同步清掉原因与横幅；空态 0 B 账本行显示「无可删除数据」且不溢出；快捷勾选后首个选中行（临时暂存）滚入列表视野。 |

## 4 边界 / 风险

- 并行宿主接口可能尚未落地：UI 先按契约写客户端方法与 mock 可注入测试；`check:all` 的 client-route-parity / typecheck 可能被阻塞，如实记录待集成。
- 真机验证若宿主接口未就绪，必须用 `page.route` mock 并在回传标注「mock 数据」；真实只读 `GET /disk-usage` / `GET /sync/v2/ledger` 优先。
- `locks` 为唯一不可删例外：行常禁用并给可见原因，不进入任何 preview/apply 请求；其余运行态项删除由宿主拒绝时 UI 只呈现 `errorCode`，未知码需脱敏并显示通用失败+码。
- 删除操作有真实破坏性：任何真机交互验证不得发 apply 到真实数据；apply 路径只用 mock 或预览/取消。
- 同工作区并行队可能同时修改宿主/同步文件；只动允许的 UI 范围，不改他人文件、不 commit/push/暂存。

## 5 非目标

- 不改宿主路由、核心删除/扫描实现、`src/sync/v2/**`、`src/routes/sync-v2.ts`、账本/磁盘清理协议实现。
- 不改 `DiskUsageCard` 非 `fillViewport` 的旧卡行为、旧 `/disk-usage/cleanup` 行为与旧 `preview/apply` cleanup 方法。
- 不做其他页面重构/文档审计/全量发布流程。
