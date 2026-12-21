# Walkthrough — 统一「占用与删除」页前端

> 状态：done

## 1 改动

- 新增纯视图模型 `src/ui/environment/space-delete-view.ts` 与 `src/ui/environment/space-delete-view.test.ts`：15 行模型（13 disk area + 遗留 checkpoints + 合并账本行）、体积降序、合计口径、未统计/0 B/已删除/失败行状态、勾选去重（`sync` + 账本只计一次）、快捷只选可重建、普通/危险确认模型、preview/apply 计划、结果汇总（同步失败连坐账本行）、错误码/请求错误/同步不可用映射。放 `ui/environment/` 避免 `src/ui` 平铺文件超过布局守卫上限。
- **2026-12-21 追加裁定**：环境锁 `locks` 是唯一不可删例外——行保持可见并显示真实占用，但 `disabled/undeletable` 恒真，行内可见原因 `spaceDelete.meta.locksUndeletable`（zh「运行中保护锁，不能删除」/ en `Runtime guard lock; cannot be deleted`）；选择、快捷、确认、`planSpaceDelete`、`resolveSpaceDeleteOutcome` 全部排除 `locks`，组件点击/复选框禁用并带 `title` 原因。
- `src/client/common/infra/routes.ts`：新增 `CONFIG_MANAGER_API.diskUsageDelete`（`/api/dsh-config-manager/disk-usage/delete`）。
- `src/client/api.ts`：新增 `previewDiskUsageDelete` / `applyDiskUsageDelete`；保留旧 `getDiskUsage` / `cleanupDiskUsage`。
- `src/client/sync/sync-api.ts`：新增 `previewSyncV2LedgerWipe` / `applySyncV2LedgerWipe`（沿用 `syncV2Answer` / `SYNC_V2_API.ledger`）；保留旧 cleanup 方法。
- `src/client/environment/EnvironmentSpaceView.tsx`：只挂一个 `<DiskUsageCard api={api} fillViewport syncApi={syncApi} syncT={syncT} />`。
- `src/client/recovery/DiskUsageCard.tsx`：`fillViewport` 分支委托 `SpaceUsageCard`；非 `fillViewport` 旧实现（固定高度/卡内清理/遗留渲染/写门）保留不动。
- 新增 `src/client/environment/SpaceUsageCard.tsx`：单卡「占用与删除」——固定头部（标题/合计/快捷/刷新）、提示/错误区、可滚动 15 行列表、固定底栏、确认弹窗；接入两个读接口与四个预览/执行接口，按 `sync` 与账本叠加规则编排。
- 新增 `src/client/environment/SpaceDeleteDialog.tsx`：基于 `Modal` 原语的确认弹窗；取消初始焦点、Esc/遮罩关闭、busy 禁闭、可滚正文、固定知晓行、危险确认必勾。
- 删除 `src/client/environment/SyncLedgerSpaceCard.tsx`（旧第三张卡与旧 cleanup 路径不再被空间页使用；旧 cleanup API 仍在客户端 API 层保留）。
- `src/client/styles/pages/environment.css`：移除旧 `.envSpaceCard/.envCleanupCard/.envCleanupSection/.envCleanupDivider`，新增 `.space*` 单卡/滚动列表/底栏/自绘滚动条/弹窗规则。
- `src/ui/i18n.ts`：追加 `spaceDelete.*` zh/en 成对文案（复用 `diskUsage.area.*` 标签/说明、`diskUsage.files`、`diskUsage.clean.now`、`commonCancel`、`commonRetry` 及 `syncT` 账本键）。
- 守卫/测试：重写 `src/client/environment/space-layout-guard.test.ts`、`src/client/environment/sync-ledger-wiring.test.ts`；新增 `src/client/environment/space-delete-wiring.test.ts`。
- `CHANGELOG.md`：`## [Unreleased]` 的 `### 🆕 新增 · Added` 下唯一一条中英双语条目（已补「环境锁运行中保护，不可删除」例外措辞，未新增第二条）。
- **2026-12-21 独立审查 FAIL 返工**：
  - `SpaceUsageCard.tsx`：`startPreview` 不再清 `notice`/失败原因（只在 `confirmDelete` 真正开始 apply 时清），取消/关闭/预览失败不再丢上一轮失败提示；取消勾选失败行改走新纯函数 `spaceDeleteDismissFailure`，同步移除行内原因并按剩余失败项重算/清空 warn 横幅（记录 `failureSummary` 供横幅复用删除成果）；0 B 合并账本行的 `meta` 追加 `· 无可删除数据`；快捷「勾选可重建缓存」后用 rAF 仅在 `.spaceList` 内滚动到首个被选中行（`tmp`）；`Card` 加 `tabIndex={-1}` 作为成功删除后触发按钮禁用时的兜底焦点目标；`startPreview` 在按钮被 preview 禁用前记录触发元素（`dialogReturnFocusRef`）。
  - `SpaceDeleteDialog.tsx`：打开边沿捕获 `returnFocusTo`（缺省取 `document.activeElement`），关闭后在 `requestAnimationFrame` 里还原到触发元素；apply 执行中（`busy`）按钮暂时禁用则等执行结束，成功后按钮仍禁用则兜底聚焦卡片区域；用户已把焦点移到别处时不抢焦点。**未改共享 `Modal.tsx`**；其 `aria-modal` 缺失登记为遗留。
  - `space-delete-view.ts`：新增 `spaceDeleteDismissFailure` 纯函数；0 B 账本行 meta 追加 `spaceDelete.meta.noData`（zh「无可删除数据」/ en `Nothing to delete`，复用现有键）。
  - `environment.css`：`.spaceCard:focus { outline: none; }`（仅程序化兜底焦点目标，不进 Tab 序列）。
  - 测试：`space-delete-view.test.ts` 新增 SD-13、更新 SD-05/SD-11；`space-delete-wiring.test.ts` 新增 SDW-09/10/11。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` | PASS |
| 相关 node 测试 | `node --test`（SD 13 + 接线 11 + 布局 6 + `files-layout`/`disk-usage-card-legacy`/`use-recovery-write`/`coverage-audit-card`/`coverage-audit-view`/`disk-usage-view`/`ledger-space-view`/`i18n`/`sync-api` 共 13 文件） | PASS，**183/183**，0 失败（审查返工后新增 SD-13、SDW-09/10/11 全绿） |
| CSS/i18n 守卫 | `npm run check:css` | PASS（54 项 CSS 守卫 + 17 项 i18n 硬编码守卫，0 命中） |
| 计划文档守卫 | `node scripts/check-plans.mjs` | PASS（46 个计划目录 OK） |
| 总门禁 | `npm run check:all` | PASS（exit 0，0 违规；含 check:layout / architecture / docs / css / typecheck） |
| 构建 | `npm run build`（`TEMP=TMP=.tmp/buildtmp`） | PASS |
| 产物自检 | `node --test src/client/bundle-selfcontained.test.ts` | PASS（1/1） |
| 仓库远程 | `git remote -v` | origin 仍为 `https://github.com/xiajiajun516/dsh-config-manager.git` |

### 真机渲染（隔离 `dsh --profile web --port 0 --no-open` + 仓库 Playwright Chromium 1255；非真实删除）

- 状态截图（901×784 与 900×620 两档，全部生成）：`D:\Projects\personal\dsh-config-manager\.tmp\unified-space-verify\shots\`
  - `default-901x784.png` / `default-900x620.png`
  - `cache-selected-*`、`cache-confirm-*`（普通确认：`清理可重建缓存？`）
  - `irreversible-selected-*`、`danger-confirm-unchecked-*`（`永久删除所选` 禁用）、`danger-confirm-checked-*`（勾知晓后启用）
  - `executing-*`（按钮 `正在删除…`、行禁用）、`success-*`（Toast `已删除 2 项，释放 133.4 KB`）
  - `partial-failure-*`、`unmeasured-*`、`empty-*`、`loading-*`、`load-error-*`
- 测量摘要（`.tmp/unified-space-verify/report.json`）：
  - 901×784：卡片 `527×483`；列表 `386/742`（默认，内滚）、滚动条占宽 `10px`；底栏 `insideCard=true`；整页滚动 `false`（`shellMain 577/577`）；15 行。normal 弹窗 `420×282.3`（body 179/179）、danger 弹窗 `420×388.8`（body 246/246，ack 未勾→确认禁用，勾后启用）；未统计/空态列表 `341/742`；加载 `386/386`；部分失败 `323/759`。
  - 900×620：卡片 `535×325`；列表 `228/742`（默认，内滚）、滚动条 `10px`；底栏 `insideCard=true`；整页滚动 `false`（`shellMain 413/413`）；15 行；加载 `228/372`；部分失败 `165/759`。
  - 全状态 `rowMetaOverflow` 为空（无行 meta 截断）。
- 编排专项（同脚本 mock 写回执，未触真实盘）：
  - 仅勾账本：`diskPreview=false`、`ledgerPreview=true`、磁盘 areas 不含 `ledger-space`。
  - 同勾 `sync` + 账本 + `tmp`：磁盘 preview `areas=["sync","tmp"]`、无 `wipe-preview`；确认框逐项列 3 行、合计 `563.1 MB`（只计一次）；执行仅 `disk-apply`（`ledgerApply=false`）；成功后 3 行均 0 B/已删除。
  - 仅勾账本并执行：只调 `wipe-preview` + `wipe-apply`，无磁盘 delete preview/apply；成功后账本行 `0 B` 已删除，并触发磁盘 refresh（`sync` 行联动刷新）。
  - 部分失败：成功项 `临时暂存`/`备份文件` → `0 B` 已删除且取消勾选；`同步配置与工作副本` 保留勾选 `563.0 MB` + 行内 `未删除：有同步任务正在运行，稍后重试` + 顶部 warn 条（文案 `已删除 2 项（释放 11.2 MB）；1 项未删除：有同步任务正在运行，稍后重试。未删除项已保留勾选。`）；底栏 `已选 1 项 · 预计释放 563.0 MB 含不可恢复项`。
  - 整请求失败（mock 409 `plan-changed`）：顶部错误提示 `磁盘内容已变化，请重新核对`、保留勾选（`selectedRows=1`、`临时暂存` 仍勾选）、触发 disk/ledger 刷新。
- 真实接口只读冒烟（`.tmp/real-api-smoke.log`，无路由拦截）：
  - `GET /disk-usage` → 200 `ok:true`，13 areas，legacy `legacy-checkpoints` unreadable（真实机器值）。
  - `GET /sync/v2/ledger` → 200 `available:true`，totalBytes `3,298,910`。
  - `POST /disk-usage/delete { action:'preview', areas:['tmp','legacy-checkpoints'] }` → 200 `ok:true`、`planId` 前缀 `sha256:tmp,legac…`、items 2 项（只读）。
  - `POST /sync/v2/ledger { action:'wipe-preview' }` → 200 `available:true`、`planId` 前缀 `sha256:036529fcc…`、totalBytes `3,298,910`（只读）。
  - 真实 UI（无 mock）：901×784 卡片 `527×483`；列表 `323/742`（因真实 `legacy-checkpoints` 未统计 info 条换行占高）、滚动条 `10px`、底栏 `insideCard=true`、`shellMain 577/577`、`pageScroll=false`、15 行；900×620 卡片 `535×325`、列表 `165/742`、`shellMain 413/413`、`pageScroll=false`。截图：`real-default-901x784.png`、`real-default-900x620.png`。
- 说明：状态截图/写入路径使用 Playwright 路由 mock 数据（不向真实磁盘发送任何 apply）；真实只读 API 与真实数据渲染单独冒烟通过；页面 `pageErrors` 全为 none（仅宿主账户状态 403 日志与 mock 500/409 的预期网络 error）。
- **`locks` 例外真机复核**：
  - mock 数据（`.tmp/locks-exception-verify.log`，报告 `locks=182 B/3 文件`）：`环境锁` 行 `disabled=true`、`data-disabled="true"`、`checked=false`、`data-selected="false"`、`meta="运行中保护锁，不能删除 · 跨进程写保护锁 · 3 个文件"`、`title="运行中保护锁，不能删除"`；强制点击复选框后仍 `checked=false`、footer `已选 0 项`；随后选 `sync`+`tmp`，preview 请求 `areas=["sync","tmp"]`（不含 `locks`），确认框 2 项不含「环境锁」，无任何 apply（`applyRequests=0`）。
  - 真实数据 UI（`.tmp/real-api-smoke-locks.log`，无 mock）：真实 `环境锁` 行 `583 B` / 5 文件，`meta="运行中保护锁，不能删除 · 跨进程写保护锁 · 5 个文件"`、`disabled=true`；其余行照常可操作，`pageErrors` none。
  - 截图：`D:\Projects\personal\dsh-config-manager\.tmp\locks-exception-verify\locks-disabled-901x784.png`。

### 独立审查返工复验（2026-12-21，最终构建，隔离实例 + 仓库 Playwright Chromium 1255，mock 数据）

- 探针 `.tmp/ui-fix-round/probe-fix.mjs` → `.tmp/ui-fix-round/probe-fix.log` / `probe-fix.json`：**20/20 PASS**。
  - 部分失败→重试确认框→取消：取消前后 `banners`/`errors`/`selected`/`checked`/`footer` 逐项相同（warn 条 `未能删除以下 1 项…未删除项已保留勾选。`、行内 `未删除：有同步任务正在运行，稍后重试`、`checked=1`、底栏 `已选 1 项 · 预计释放 11.1 MB 含不可恢复项` 全部保留）；取消后 `activeElement` 为底栏「立即清理」按钮。
  - 取消勾选失败行后：`banners=[]`、`errors=[]`、`checked=0`、底栏 `已选 0 项 · 预计释放 0 B`，无「已保留勾选」残留。
  - 焦点还原：取消 / Esc / 右上 ✕ / 遮罩点击 4 条路径关闭后 `activeElement` 均为底栏「立即清理」按钮；正常确认并成功删除（trigger 因无勾选而禁用）后焦点兜底到卡片区域（`isCard=true`）。
  - 快捷勾选滚动：901×784 `scrollTop=159`、900×620 `scrollTop=317`，`临时暂存` 行均完整落在列表可视区；无整页滚动。
  - 同选 `sync` + 可重建缓存：preview `areas=["sync","marketCache","tmp"]`（不含 `locks`）；环境锁行 `disabled=true`、`checked=false`、`title="运行中保护锁，不能删除"`；全部 mock POST 请求体均不含 `locks`。
  - 空态 0 B 账本行：`meta` 以 `· 无可删除数据` 结尾且禁用；meta `clientWidth/scrollWidth` 901×784 为 `429/429`、900×620 为 `437/437`（未溢出）。
  - 截图目录：`D:\Projects\personal\dsh-config-manager\.tmp\ui-fix-round\shots\`（`partial-cancel-901x784.png`、`partial-unchecked-901x784.png`、`after-confirm-focus-card-901x784.png`、`quick-select-scrolled-901x784.png`、`quick-select-scrolled-900x620.png`、`danger-no-locks-900x620.png`、`empty-ledger-901x784.png`、`empty-ledger-900x620.png`）；`pageerror=0`。
- 审查原 a11y 探针复跑 `.tmp/ui-fix-round/probe-a11y.mjs` → `.tmp/ui-fix-round/probe-a11y.log`（真实数据，只打开/取消弹窗）：取消后 +60ms/+200ms/+500ms/+1000ms/+2000ms 焦点均为 `BUTTON 立即清理`；Esc 与右上 ✕ 关闭后同样为 `BUTTON 立即清理`。
- 审查原 `probe2.mjs` 复跑 `.tmp/ui-fix-round/probe2.log`：**8/8 PASS**（加载两档、部分失败取消状态不变、锁行禁用与快捷选中）。

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 单卡 `.spaceCard` 守卫 + 真机 `pageScroll=false`、`shellMain` 等高、无旧第三卡/旧 CSS |
| AC2 | PASS | 真机 15 行、固定头尾、`list` 内部滚动、`insideCard=true`、默认/cache 选中测量 |
| AC3 | PASS | SD-01/02/03/04/05 单测 + 真机未统计/空态/加载/错误/0 B 行截图与测量 |
| AC4 | PASS | SD-06/08 单测 + 真机 cache-selected/override 编排（仅账本、sync+账本、合计只计一次） |
| AC5 | PASS | SD-07 + 真机 normal/danger 弹窗测量、ack 禁用→启用、Esc/取消路径（Modal 原语） |
| AC6 | PASS | 真机执行中/成功/部分失败/整请求失败 + SD-09/10 映射测试；写入全部 mock，不真实删除 |
| AC7 | PASS | `check:css` exit 0、i18n 硬编码 0 命中、新守卫 7+6+2 项全绿、`rowMetaOverflow=[]` |
| AC8 | PASS | `typecheck`/`check:all`/`build`/`bundle-selfcontained` 通过；真机 901×784 与 900×620 全状态截图与测量；宿主接口已落地，只读预览真实通过；apply 仅用 mock 验证 |
| AC9 | PASS | SD-12/SDW-08 + mock 与真实 UI 真机复核：`locks` 有字节也禁用并显示原因；preview `areas`/确认项/结果均排除 `locks`，强制点击不选中 |
| AC10 | PASS（待界面审查复验） | SD-13/SDW-09/10/11 + 探针 20/20：取消不改状态、焦点还原（取消/Esc/✕/遮罩→立即清理；确认完成→兜底卡片）、取消勾选失败行清横幅、0 B 账本行原因可见不溢出、快捷选中滚入视野 |

## 4 决策 / 偏差（Ruling）

- Ruling: 纯模型放 `src/ui/environment/` 而计划初稿写 `src/ui/` — 因为 `check:layout` 的 `src/ui` 平铺上限已登记 121 且只许降，新增 2 个平铺文件会触发布局守卫；不修改共享的 `scripts/check-layout.mjs`。
- Ruling: 危险确认弹窗直接用 `Modal` 原语重写 `SpaceDeleteDialog` 而非 `ConfirmDialog` — 批准 mockup 要求知晓行固定在正文之外（不随列表滚动），`ConfirmDialog.children` 会随 `Modal.Body` 滚动；沿用同一套焦点/关闭/busy 约定与按钮次序。
- Ruling: **已由 2026-12-21 独立审查轻微项修正**——0 B 合并账本行改为在 `meta` 末尾追加 `· 无可删除数据`（复用 `spaceDelete.meta.noData`，zh/en 成对），与磁盘 0 B 行口径一致；实测 901×784 `meta` 宽 `429/429`、900×620 `437/437` 不溢出。此前「保持原 meta」口径作废。
- Ruling: 真实 UI 带未统计 info 条时列表高度 323px（mockup unmeasured 341） — 真实未统计文案在 527px 宽度下换行为两行；仍满足卡片内滚、底栏固定、整页不滚动，不裁剪信息。
- Ruling: 环境锁 `locks` 改为唯一不可删例外（用户 2026-12-21 接受宿主接口约束）— 宿主 apply 时必须持有 `<dataDir>/locks/environment.lock` 与心跳，整块删锁会破坏跨进程互斥并使写门无法释放，故该行禁用并给可见原因，不进入任何 preview/apply；原 `spaceDelete.consequence.locks` / `spaceDelete.reason.locked` 键按 i18n 规则保留不删，新增 `spaceDelete.meta.locksUndeletable` 作为行内禁用原因。
- 说明：执行中/预览中同时禁用行复选框、快捷、刷新与主按钮；旧 `DiskUsageCard` 非 fillViewport 路径保留给已有守卫/下钻用途。

## 5 未验证 / 遗留

- **全量 `npm test`（非本任务 brief 必需）尝试记录**：并行队改动同在工作区时启动过一次后台全量；日志出现与本 UI 路径无关的失败（`src/core/rollback-point.test.ts` 135s 超时、`issue #122：超时 kill 整棵进程树…`），并在 15:03 后长时间无进展，已终止。独立审查也尝试过全量（系统 TEMP）：运行约 7 分钟后日志停在非 UI 的 `src/sync/git/git-transport.test.ts` 用例，约 25 分钟无输出后终止，未能定位挂起用例，**不做全量全绿声明**。全量套件留待集成阶段统一复核。
- **真实 apply（磁盘删除 / 账本 wipe）未在真机执行**：为避免破坏真实数据，apply 只通过路由 mock 验证回执/部分失败/409/编排；真实只读 GET 与 preview（磁盘 + 账本 wipe-preview）已在真机实例验证通过。真实 apply 端到端由规划队长/集成阶段另行补验（或由独立审查在隔离临时 profile 上验证）。
- **独立审查记录**：2026-12-21 界面审查给出 FAIL——2 个必须修复（① 部分失败后重试→确认框→取消清掉失败原因与 warn 横幅；② 弹窗关闭后焦点落 `<body>`）与 3 个轻微项（0 B 账本行无删除理由、快捷选中不滚动、失败行取消勾选残留横幅）；本轮已全部修复并补 SD-13/SDW-09/10/11 与真机探针，**待界面审查复验**；复验通过前不宣布完成。
- **共享 `Modal` 既有行为（本轮未改）**：Radix 1.3.4 不输出 `aria-modal`（依赖 `aria-hidden` 兄弟与 focus trap 隔离），且无 `Dialog.Trigger` 导致通用弹窗关闭后焦点还原不到触发元素；本轮只在 `SpaceDeleteDialog` 内兜底，未改 `src/client/common/primitives/Modal.tsx`（影响全仓弹窗，超出本任务范围）。登记给规划队长另立统一修复。
- 测试辅助脚本在 `.tmp/`（忽略目录），未提交；截图路径见上。
