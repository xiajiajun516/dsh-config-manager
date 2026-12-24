# Walkthrough — 统一同步命名空间 · 界面迁移入口

> 状态：done
>
> 复核：待界面审查独立复核（未 PASS 前不视为最终交付）。

## 1 改动

- 新增纯逻辑 `src/ui/sync-namespace/model.ts` + `src/ui/sync-namespace/model.test.ts`：`parseSyncNamespaceViews`（兼容旧单 view / `{views:[…]}` / map / array；按 Git → WebDAV → S3 → Gist 排序去重；未知 mode 落 `error`；`channel-unconfigured` 过滤）、`namespaceRowModel`（徽标/位置/分支 chip/提示/迁移动作）、`namespaceBlockedText`（机器码 → 完整/精简文案，未知码兜底）、`namespaceCountsText`（null 未知、0 为有效值）、`namespaceMigrationErrorKind`/`namespaceErrorDetail`、`validateGitBranchInput`（与后端 `normalizeGitBranch` 同规则）。放子目录以避开 `src/ui` 平铺棘轮（121，只许降），不修改共享 `scripts/check-layout.mjs`。
- 新增纯逻辑 `src/ui/sync-namespace/flow.ts` + `flow.test.ts`（审查 FAIL 返工，2026-12-23）：迁移弹窗流程 reducer `reduceSyncNamespaceMigrate`（phase：`confirm`/`applying`/`rechecking`/`refreshing`/`blocked`；状态含 `checkingChannel`/`applyingChannel`/`dialog`），选择器 `flowCanConfirm`/`flowCanClose`/`flowIsBusy`/`flowBusyTextKey`；覆盖 409 `plan-changed` 重检、409 `migration-blocked` 刷新、重检失败、关闭后清理与迟到事件忽略。
- 新增 `src/client/sync/namespace/SyncNamespaceCard.tsx`：同步页「数据位置」卡（在 `SyncPanel.tsx` 中位于 `SyncPageTop` 之后、`SyncChannelSection` 之前）。`enabled===false` 不渲染；加载骨架 / 读取失败 + 重试 / 无已配置通道不渲染；`views.map` 逐行：短通道名（Git/WebDAV/S3/Gist，固定 52px 列）、位置摘要（ellipsis + title）、Git 自动/已指定 chip（仅统一态）、状态徽标（统一/旧位置/不支持/读取失败）、短提示（旧数据不会自动删除 / blocked 精简原因 / 残留在旧位置的 v2 数据 / 不支持 / 读取失败）、行 title 放完整提示/原因、自己的迁移按钮（`migrate` 可点/loading；`blocked` 禁用 + title；不支持/读取失败/统一无按钮）。不标「当前/活动」。
- 新增 `src/client/sync/namespace/use-sync-namespace.ts`：状态装配层（迁移流程委托给 `flow.ts` reducer）。已配置时首屏读取；`saveTick` 变化 / 页面刷新上升沿（有在途刷新时跳过重复请求）/ 迁移后重读；`startMigrate(channel)` 捕获触发元素 → `migrate-preview(channel)` → `already-unified`（toast info + 刷新）、`blocked`（toast error 不弹确认框）、`ready` 进确认弹窗；`confirmMigrate()` 只在 `flowCanConfirm`（`confirm` 态 + ready preview）时调用 `migrate-apply(preview.planId, channel)`：成功 toast + 关闭弹窗 + 刷新 namespace 与 status/概览；`409 plan-changed` 进入 `rechecking`（旧 `preview=null` 作废、不可确认、状态行「正在重新检查…」）并自动重新 preview：成功 → `recheck-ready` 带新 preview/新 planId 回 `confirm` + warn 提示；blocked → `recheck-blocked`；失败 → `recheck-failed`（`blocked` 错误态、`preview=null`、只留关闭）并刷新；`409 migration-blocked` → `refreshing`（不可确认、状态行「正在检查…」）→ 刷新后 `refresh-blocked` 按该行 blocked 原因显示「迁移未完成：…」只留关闭；其他失败 `apply-other-failed` 保留当前 preview 可重试（错误 redact）；`closeDialog` 在 `applying` 禁闭，在 `rechecking`/`refreshing` 允许并递增 `opSeqRef` 操作令牌（迟到响应被丢弃、`applyingChannel`/`checkingChannel` 立即清空，不残留 busy）；关闭弹窗不改任何行状态。
- 新增 `src/client/sync/namespace/SyncNamespaceDialog.tsx`：基于共享 `Modal` 的确认/执行/重检/刷新/blocked 弹窗（复用 `confirmStack`/`confirmMessage`/`ghostButton` 类）。标题按通道（`迁移到默认分支？` / `迁移到新位置？` / blocked 时 `迁移未完成`）；正文含引导、`dl` 四行（通道全名 / 旧位置 / 统一位置 / 内容：`N 个对象 · X MB`，null 走未知文案；重检中/重检失败 `preview=null` 时不显示旧数字）、可选 warn/error 提示条、进行中 `role="status"` 状态行（`正在迁移…` / `正在重新检查…` / `正在检查…`）、三条注意；底栏 `取消 / 开始迁移`：确认按钮可访问名恒为「开始迁移」，`applying`/`rechecking`/`refreshing` 时 `loading` + 禁用（`disabled={!canConfirm}`），`applying` 时取消/✕/Esc/遮罩禁用，`rechecking`/`refreshing` 允许取消/关闭；blocked 只留 `关闭`。打开前捕获触发元素（`focusTo`）与兜底目标 `[data-ns-card]`（`tabIndex=-1`），关闭后经 rAF 还原；触发按钮随刷新消失/禁用时退到数据位置卡。
- 修改 `src/client/sync/SyncPanel.tsx`：在错误横幅之后、`SyncChannelSection` 之前挂载 `<SyncNamespaceCard api t enabled=configured reloadKey=saveTick refreshSignal=loading||pageTop.refreshing onAfterMigrate=loadStatus+pageTop.reload />`。
- 修改 `src/client/sync/namespace/sync-form-snapshot.ts`（新文件，从 controller 抽出 `formOfSyncUiState` 并在 controller re-export 原名字）：让装配层行数棘轮（1625）保持有余量；`formOfSyncUiState` 透传 `gitBranch`。
- 修改 `src/client/common/infra/routes.ts`：`SYNC_V2_API.namespace`。
- 修改 `src/client/sync/sync-api.ts`：`SyncStatusResponse.branch`、`configIssues?: readonly SyncConfigIssueView[]`（本地 type-only 镜像 `{ code; channel; message }`，兼容旧宿主缺省；不 import 后端 node 模块）、`SyncPushPayload.branch`；新增 `getSyncV2Namespace()`、`previewSyncV2NamespaceMigration(channel?)`、`applySyncV2NamespaceMigration(planId, channel?)`（`syncV2Answer` + `SYNC_OPTS`，不传 channel 时不带该字段）。
- 修改 `src/ui/sync-namespace/model.ts`：新增 `NamespaceCardStatusLike` 与 `namespaceCardEnabled(status)`（`configured===true` 或 `configIssues` 非空数组 → 启用；只读 length，不消费 `message`）；`SyncPanel.tsx` 用 `namespaceCardEnabled(state.statusInfo)` 作为 `<SyncNamespaceCard enabled=…>`，保证单通道被 SEC-01 拒绝（`configured:false` + `configIssues:[…]`）时仍读取 namespace 并渲染 `config-invalid` 行。
- 修改 `src/ui/sync-settings-view.ts` + `src/ui/sync-settings-view.test.ts`：`SyncFormSnapshot.gitBranch`；`SyncPushBody.branch`；`channelAuthBody` 的 `includeBranch`（仅 `buildSyncConfigBody` 传 true，push/pull 体不带 branch）；`buildSyncConfigBody` 在 git 分支非法时返回 null（阻止自动保存发送必然 400 的请求，不伪造保存成功）；re-export `validateGitBranchInput`。
- 修改 `src/client/sync/ChannelConfigDialog.tsx`：`ChannelFormPatch.gitBranch`；仅 git 分支（`仓库内子目录` 之后、`认证 token` 之前）渲染「仓库分支（可选）」输入（placeholder `留空 = 自动（推荐）`）；已保存分支回显；`validateGitBranchInput` 判定非法时同一位置把提示行替换为 `role="alert"` 的红色内联错误（`aria-invalid` + `aria-describedby`），不跳动；WebDAV/S3/Gist 分支不渲染该字段。
- 修改 `src/client/sync/config-dirty.ts`、`config-clear-guard.ts`、`src/client/run-store.ts`、`src/client/run-store.test.ts`、`src/client/sync/use-sync-panel-controller.ts`、`src/client/library/use-library-actions.ts`：`gitBranch` 进入 `StatusFormFields`/`StatusFormSource`/`formPatchFromStatus`（回填 `status.branch ?? ''`，参与 dirty 保护）、断开 git 清空清单、`SyncStoreSlice` 持久化与 `toSyncStoreSlice`（P0-9 放行键集合显式加入 `gitBranch`）、`initFromStore` 兼容缺省、`formOfSyncUiState`、库页远端载荷表单快照。
- 修改 `src/client/styles/base/shell.css`：新增 `.ns*` 样式（`.nsCardWrap`/`.nsCard`/`.nsHead`/`.nsRow` 等 21 类），颜色只用 `--cm-*`（旧位置/残留左描边 `--cm-warn`、错误 `--cm-error`，文本用 `--cm-warn-label`/`--cm-error-label`），间距/字号走既有档位；`.nsCardWrap:focus { outline: none }` 仅用于程序化兜底焦点；由于 `shell.css` 在 `surfaces.css` 之前导入，`.nsCard` 用 `.nsCardWrap .nsCard` 覆盖 `.card` 的 padding/margin。
- 修改 `src/client/sync/sync-locales.ts`：新增 `config.gitBranch*` 4 键与 `syncV2.namespace.*` 约 60 键（zh/en 成对；复用既有 `common.cancel`/`common.close`/`common.retry`/`channel.*` 标签）；返工新增 `syncV2.namespace.error.configInvalid`、`syncV2.namespace.error.configInvalidTitle`、`syncV2.namespace.rechecking`。
- 测试：`src/ui/sync-namespace/model.test.ts`（14 项 NS-01…NS-14，含 `config-invalid`/`probe-failed`/未知码映射与解析保留）、`src/ui/sync-namespace/flow.test.ts`（8 项 FLOW-01…FLOW-08，可执行行为测试）、`src/client/sync/namespace/sync-namespace-wiring.test.ts`（9 项 NSW-01…NSW-09）、`sync-api.test.ts` 新增 NS-API-1…3、`sync-settings-view.test.ts` 新增 Git 分支 2 项、`config-dirty.test.ts` D-7/D-8 更新 + D-9、`config-clear-guard.test.ts` C-7 更新、`sync-locales.test.ts` 新增命名空间键断言。
- 文档：`docs/plans/2026-12-23-sync-namespace-ui/` 三件套；`CHANGELOG.md` `## [Unreleased]` › `🆕 新增 · Added` 追加唯一一条中英双语 UI 条目（保留同步队已有条目，未动他人行）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 先红后绿 | `node --test src/ui/sync-namespace/model.test.ts`（实现前） | 模块不存在 → exit 1（1 fail）；实现后 **13/13 PASS** |
| 相关 node 测试（第二轮返工后） | `node --test` 全部 `src/client/sync/**/*.test.ts` + `src/ui/sync-namespace/*.test.ts`（model + flow）+ `src/ui/sync-*.test.ts` + `src/client/run-store.test.ts` | **647/647 PASS**，0 fail，0 skipped，duration_ms 7290.14 |
| 新行为测试（第二轮返工后） | `node --test src/ui/sync-namespace/flow.test.ts src/ui/sync-namespace/model.test.ts src/client/sync/namespace/sync-namespace-wiring.test.ts` | **33/33 PASS**（flow 8 + model 15 + 接线 10），duration_ms 772.54 |
| 类型检查 | `npm run typecheck` | exit 0 |
| 计划校验 | `node scripts/check-plans.mjs` | `plans: 55 个计划目录（archive 0）；OK`，exit 0 |
| CSS/i18n 守卫 | `npm run check:css` | exit 0（CSS 结构/token/scale/layout-only + i18n 硬编码守卫；css-orphans 报告模式） |
| 总门禁 | `npm run check:all` | exit 0（shape / architecture / docs / css / layout / typecheck；`[layout] 无问题`） |
| 构建 | `npm run build`（`TEMP=TMP=.tmp/buildtmp`） | exit 0（`lib/client.d.ts 647.08 kB`，Build complete 15813ms） |
| 产物自检 | `node --test src/client/bundle-selfcontained.test.ts` | **1/1 PASS** |
| 全量测试（首轮） | `npm test`（系统 TEMP，后台） | exit 1：tests 9624 / pass 9617 / fail 3 / skipped 4，duration_ms 435175.61；3 个失败均已定位并在下方修复/复跑（见 §2.1） |
| 全量测试（返工后） | `npm test`（系统 TEMP，后台） | **exit 0**：tests **9634** / pass **9630** / fail **0** / skipped **4**，duration_ms **481898.55**（约 8 分 2 秒） |
| 全量测试（第二轮返工后） | `npm test`（系统 TEMP，后台） | **exit 0**：tests **9636** / pass **9632** / fail **0** / skipped **4**，duration_ms **443477.83**（约 7 分 23 秒） |

### 2.1 全量 `npm test`

- 命令：`npm test`（系统 TEMP，未传 `.tmp/buildtmp`）→ exit 1，tests **9624** / pass **9617** / fail **3** / skipped **4**，duration_ms **435175.61**（约 7 分 15 秒）。
- 3 个失败逐项定位与处理（都不是放松断言，而是补齐显式清单/消费单一事实源/修正自身文档）：
  1. `src/client/run-store.test.ts`「P0-9: 持久化字段清单显式化（键集合断言 —— 新增字段必须显式放行）」——本轮给持久化 sync 切片新增 `gitBranch`，该用例的键集合断言要求显式放行；已把 `gitBranch` 加入该断言期望（与 `toPersistedState` 放行清单一致），并在 `config-clear-guard` 清空清单同步。
  2. `src/sync/sync-config.test.ts`「t32 源码守卫：地面代码里通道数组只有一处声明」——`src/ui/sync-namespace/model.ts` 曾重复声明 `['git','webdav','s3','gist']`；已改为运行时 import 唯一事实源 `SYNC_CHANNELS`（`src/utils/shared-constants.ts`），删除两处镜像数组。
  3. `tests/check-plans.test.ts`「真实仓库：docs/plans 通过守卫」——全量测试启动时本计划 walkthrough 状态行仍带附加文字（非规范 `> 状态：done`），测试运行期间已修正；现 `node scripts/check-plans.mjs` 输出 `plans: 55 个计划目录（archive 0）；OK`。
- 复跑：`node --test src/client/run-store.test.ts src/sync/sync-config.test.ts tests/check-plans.test.ts src/ui/sync-namespace/model.test.ts` → **140/140 PASS**（exit 0，duration_ms 1858.55）。按仓库「每轮全量最多跑一次」口径，修复后未再次启动全量；`check:all`（exit 0）、`build`（exit 0，`lib/client.d.ts 645.88 kB`）与 `bundle-selfcontained.test.ts`（1/1）已在修复后重跑。

### 2.2 真实页面验收（隔离 DSH 实例 + 仓库 Playwright Chromium 1255）

- 环境：`node .tmp/integration-harness/seed.mjs --run-id ns-ui-verify` + `launch.mjs`（一次性临时 `DSH_HOME`，`DSH_HOME` 只传子进程；当前 `lib/` 构建产物；不触碰真实 `%USERPROFILE%\.dsh` 与用户窗口）。导航：账号菜单 → 设置 → 备份与迁移 → 同步；关掉全新 home 的一次性宿主/插件提示。
- 网络：`/sync/v2/namespace`、`/sync/config` 用 `page.route` mock（分别驱动单 view / 多通道 `{views:[…]}`、preview/apply 回执、配置保存回执）；`/sync/status` 在真实响应上覆写 `configured/repoUrl/branch/transport` 以让通道卡与分支回显就绪；其余接口走真实隔离实例。**未向真实远端/真实数据发任何迁移或保存写请求。**
- 脚本 `.tmp/ns-ui-verify/verify.mjs` → 日志 `.tmp/ns-ui-verify/verify.log`、报告 `.tmp/ns-ui-verify/report.json`：**22/22 PASS**，`pageerror=0`。
  - 单通道旧单 view 响应：只渲染 Git 一行，「统一 / 自动 / 分支 main · objects/ / 无按钮」；900×620 下卡高 `50.5px`，无横向溢出。页面 `shellMain` 在 mock 的已配置状态下有滚动（`522/413`；把数据位置卡隐藏后基线仍 `462/413`，因既有「差异读不出」告警横幅与通道卡等页面内容），非本卡造成。
  - 多通道 `{views:[…]}`：按 `git,webdav,s3,gist` 四行渲染；Git 旧位置 `warn` + `旧数据不会自动删除` + `迁移到默认分支`；WebDAV 旧位置 `路径 dsh-config-manager/v2` + `迁移到新位置`；S3 blocked 禁用按钮 + 精简原因 + title 完整原因「目标位置已有其他数据，无法自动迁移。」；Gist 不支持、无按钮；901×784 卡高 `215px`、四行完整在卡内、无横向溢出（页面滚动 `689/577`，隐藏卡后 `577/577`，滚动由四行 legacy 卡新增内容引起；900×620 `687/413`）。**与 mockup 的偏差：900×620 多通道态会产生整页滚动**（mockup 三通道收起的场景未复刻；按用户「大体结构一致、用现有组件」口径接受，不隐藏行/不压高度）。
  - Git 迁移确认弹窗（mock preview/apply）：标题 `迁移到默认分支？`；通道 `Git 私有仓库`、旧位置 `分支 dsh-sync-v2 · objects/`、统一位置 `分支 main · objects/`、内容 `134 个对象 · 8.4 MB`；三条注意；`取消` + `开始迁移`；初始焦点在 `取消`（弹窗内）。
  - 点击 `开始迁移` → apply 返回 `409 state-unreadable / migration-blocked` → 刷新后按命名空间 blocked 码显示弹窗标题 `迁移未完成`、错误条 `迁移未完成：目标位置已有其他数据，无法自动迁移。`、底栏仅 `关闭`；关闭后弹窗消失且焦点回到 Git 行/数据位置卡。
  - WebDAV 确认弹窗：`WebDAV 服务器`、`路径 dsh-config-manager/v2` → `路径 dsh-config-manager/objects`、`187 个对象 · 6.0 MB`。
  - 点击 `开始迁移` → apply 返回 `409 invalid-request / plan-changed` → 自动再次 `migrate-preview {action,channel:'webdav'}`，弹窗原地显示提示条 `状态已变化，已重新检查迁移信息，请确认最新内容。`，数字更新为 `236 个对象 · 8.5 MB`；再次点击 `开始迁移` 使用新 `planId=sha256:wd-2` → 成功：弹窗关闭、toast `已迁移到新位置…`、WebDAV 行变 `统一` 且按钮消失、`namespaceGets=6 / statusGets=7`（非乐观改写）；成功后 `activeElement` 为数据位置卡容器（`tag=DIV, inCard=true`，触发按钮已随刷新消失，兜底生效）。
  - Git 配置弹窗（真实 `ChannelConfigDialog`）：仓库分支字段位于「仓库内子目录」之后、「认证 token」之前；初始回显 `release`；placeholder `留空 = 自动（推荐）`；提示行 `留空自动使用远端默认分支；已有 v2 数据在旧分支时自动沿用；修改不会搬动已有数据。`；输入 `feature..branch` 后提示行替换为 `role=alert` 的红色内联错误（同位置），900ms 内无 `POST /sync/config`；改为带首尾空格的 `release2` 后 600ms 防抖自动保存，请求体 `{transport:'git', repoUrl:'…', branch:'release2'}`；清空后请求体不含 `branch`。
  - 截图（绝对路径目录 `D:\Projects\personal\dsh-config-manager\.tmp\ns-ui-verify\shots\`）：`single-901x784.png`、`single-900x620.png`、`multi-901x784.png`、`multi-900x620.png`、`git-confirm-901x784.png`、`git-blocked-901x784.png`、`webdav-plan-changed-901x784.png`、`webdav-migrated-901x784.png`、`git-branch-explicit.png`、`git-branch-invalid.png`、`git-branch-auto.png`（配置弹窗三张为 900×620 视口）。
- 隔离实例已 `cleanup.mjs`：停止进程、移除指向仓库的 Junction、删除 `run/ns-ui-verify`；仓库 `src/index.ts` 完好，临时 run 目录不存在。

### 2.3 界面审查 FAIL 返工（竞态修复 + `config-invalid` 映射）

- 审查 FAIL 结论（界面审查，2026-12-23）：① 409 `plan-changed` 后自动重新 preview 期间弹窗仍允许用旧 `planId` 再次提交；② 重检期间关闭弹窗后 `applyingChannel` 永不清空，卡片/行永久 busy；③ `blocked` 后的 `load(true)` 刷新期间同样会残留 busy；④ 重检失败（`fresh===null`）仍残留旧 preview 与可用的「开始迁移」；⑤ 同步队多通道 B1 新契约 `mode:'error'` + `reason:'config-invalid'` 需界面映射。
- 修法：把迁移弹窗流程下沉为纯 reducer `src/ui/sync-namespace/flow.ts`，显式 phase：
  - `confirm`（可确认/可关闭）→ `applying`（apply 在途，`flowCanClose=false`）；`apply-plan-changed` → `rechecking`（**`preview:null`** 旧 preview 立即作废、notice=planChanged、`applyingChannel` 保留、`flowCanConfirm=false`、状态行「正在重新检查…」）；`apply-blocked` → `refreshing`（`preview` 保留、`flowCanConfirm=false`、状态行「正在检查…」）；`apply-other-failed` → 回 `confirm`（保留当前 preview 可重试、清 `applyingChannel`、redact 后错误提示）；`recheck-ready` → `confirm`（新 preview/新 planId、通知 warn、清 `applyingChannel`）；`recheck-blocked` → `blocked`；`recheck-failed` → `blocked` 且 `preview:null`（不可确认，只留关闭）；`refresh-blocked` → `blocked` + 错误条 + 清 `applyingChannel`；`close-dialog` 在 `applying` 之外允许并整体复位。
  - `use-sync-namespace.ts`：`confirmMigrate` 只在 `flowCanConfirm(dialog)`（`confirm` 态 + ready preview）调用 `migrate-apply(preview.planId, channel)`；`closeDialog` 先判 `flowCanClose`，允许时 `opSeqRef.current += 1` 作废在途操作令牌再 `close-dialog`，所有后续 `await` 结果经 `tokenAlive(token)` 丢弃（迟到 preview/blocked 刷新不复活弹窗、不残留 busy）；`previewOnce` 返回 `{ok, preview} | {ok:false, reason}`，重检失败时把原因 redact 后进弹窗 `previewFailed` 错误态并刷新数据位置；`load` 在 `enabled=false`/组件卸载时同样复位迁移状态；`finishUnified` 的 `load(true)` 与页面刷新上升沿用 `loadInFlightRef` 去重（实测成功后 namespace `getsDelta=1`，原为 2）；`useEffect` 在 `migrate.dialog` 变 null 时把焦点交回数据位置卡（`pendingFallbackFocusRef`）。
  - `SyncNamespaceDialog.tsx`：确认按钮可访问名恒为「开始迁移」，`applying`/`rechecking`/`refreshing` 时 `disabled={!canConfirm}` + `loading`（spinner）；进行中状态行 `role="status"` 显示 `正在迁移…` / `正在重新检查…` / `正在检查…`（`flowBusyTextKey`）；`applying` 时取消/✕/Esc/遮罩禁闭；`rechecking`/`refreshing` 允许取消/关闭并走上述清理；`blocked` 只留关闭；重检中/失败时 `preview=null`，不显示旧数字；`focusTo`/`focusFallback` 由 hook 捕获传入。
  - `model.ts`：`mode:'error'` 且 `reason==='config-invalid'` → 行内精简提示 `配置无法读取，请检查通道配置`，`title` 为完整说明 `已配置的通道配置无法读取或未通过校验，请到通道配置检查地址等字段后重试。`；`probe-failed`/未知码仍走通用 `读取失败，无法确认数据位置。`；`parseSyncNamespaceViews` 保留 `config-invalid` 行、只过滤 `channel-unconfigured`；不渲染裸机器码。
  - 文案：`sync-locales.ts` 新增 `syncV2.namespace.error.configInvalid`、`syncV2.namespace.error.configInvalidTitle`、`syncV2.namespace.rechecking`（zh/en 成对）；契约 `docs/contracts/sync-v2-api-v1.md` 已由同步队更新为 `mode:'error'` + `reason:'config-invalid'`（已核对与界面映射一致）。
- 可执行行为测试（`src/ui/sync-namespace/flow.test.ts`，FLOW-01…FLOW-08）：
  - FLOW-01 preview 中不可确认；`confirm` → `applying` 不可重复确认/不可关闭；
  - FLOW-02 `apply-plan-changed` → `rechecking` 且 `preview=null`、`flowCanConfirm=false`，重复 `confirm` 事件被忽略（旧 planId 不可能提交）；`recheck-ready` 后持有新 planId 才能 `confirm`；
  - FLOW-03 重检中 `close-dialog` → idle（`applyingChannel/checkingChannel/dialog` 全清空），迟到的 `recheck-ready`/`recheck-blocked`/`recheck-failed`/`refresh-blocked`/`apply-other-failed` 全部被忽略；
  - FLOW-04 重检失败 → `blocked` + `preview:null`，不可确认、只留关闭；FLOW-05 重检返回 blocked → `blocked` 态；
  - FLOW-06 `apply-blocked` → `refreshing` 不可确认、busy 保留；`refresh-blocked` → `blocked` 并清 `applyingChannel`；刷新中关闭 → idle 且迟到 `refresh-blocked` 被忽略；
  - FLOW-07 普通失败保留当前 preview 可重试并清 `applyingChannel`；FLOW-08 中止清 checking、`done` 复位、错序事件返回原状态。
- 真机探针复验（同一隔离实例方式，mock sync 路由；实例已清理）：
  - 审查 `probe-race.mjs` 原文件复制到 `.tmp/ns-ui-verify/probe-race.mjs`（仅替换运行目录/输出目录，未改审查原件）→ **exit 0**：重检延迟 3s 期间点取消后 `migDlg=0`、两行按钮 `disabled=false`、`retryPreview=1`、`applies` 仅首次 `{planId:'sha256:wd-1'}`（没有旧 planId 二次提交）、`errs=[]`。
  - 自写 `.tmp/ns-ui-verify/probe-race-fix.mjs` → **14/14 PASS**：RACE-A1 重检中状态行「正在重新检查…」+ 确认按钮禁用手动派发也不提交；A2 无旧 planId apply；A3/A4 取消可用、弹窗关闭、busy 立即清空；A5 迟到 preview 不复活弹窗/不复发 busy；A6/A7 可重新 preview 并拿到新 planId；A8 用新 `planId=sha256:wd-3` 成功；B1/B2 重检失败进「迁移未完成」错误态（无旧数字/无开始迁移）且关闭后不 busy；C1–C3 `migration-blocked` 刷新中显示「正在检查…」、取消后清理 busy、迟到 blocked 结果不复活弹窗。
  - `.tmp/ns-ui-verify/verify.mjs` 重跑 → **22/22 PASS**（原有归因/迁移/分支表单检查全部保持）。
  - 审查 `probe-success.mjs` 复制运行：`error` 失败仍显示 `***REDACTED***` 且弹窗保留；取消后焦点在 WebDAV 行；成功后行变统一、toast、焦点在数据位置卡；**`getsDelta=1`**（返工前 2），`statusDelta=2`（`loadStatus` 既有调用链，未在本次去重，非阻断）。
  - 审查 `probe.mjs` 主探针复制运行（33 项）：**32/33 PASS**——NS-08、NS-08b（`startDisabled=true`、无旧 planId apply）、NS-08c（重检中取消可用、行按钮恢复、retryPreview≈1）均通过；唯一 NS-08d「记录」项失败原因是探针在第三次 preview（mock 延迟 3s）尚在途、没有迁移弹窗时按了 `Escape`，把宿主设置弹窗关闭导致 `rows=[]`/`getsDelta=0`，属探针时序假设而非界面缺陷（本任务 `probe-race-fix` A5/A6 已覆盖迟到结果与重试）。
  - 截图目录 `D:\Projects\personal\dsh-config-manager\.tmp\ns-ui-verify\shots\` 新增 `race-rechecking-901x784.png`；`probe-race` 覆盖 `r-race-cancel-clean.png`（在 `.tmp/ns-ui-verify/shots/`）。

### 2.4 返工后全量 `npm test`

- 命令：`npm test`（系统 TEMP，后台；未传 `.tmp/buildtmp`）→ **exit 0**，tests **9634** / pass **9630** / fail **0** / skipped **4**，duration_ms **481898.55**（约 8 分 2 秒；日志 `.tmp/ns-full-test2.log`）。
- 上一轮（本轮修改前）全量曾出现 3 个失败（`run-store.test` P0-9 持久化键集合、`sync-config.test` t32 通道数组单源、`check-plans.test` 计划状态行时机），均已在 §2.1 修复并复跑；本轮返工后的全量 0 失败，未出现审查提到的 `git-committed-tree` EBUSY（本轮该文件包含在通过数内）。
- 返工后重新确认门禁：`npm run typecheck` exit 0；`node scripts/check-plans.mjs` OK（55 计划）；`npm run check:css` exit 0；`npm run check:all` exit 0（含 `[layout] 无问题`、docs lint）；`npm run build`（`TEMP=TMP=.tmp/buildtmp`）exit 0（`lib/client.d.ts 646.22 kB`）；`node --test src/client/bundle-selfcontained.test.ts` 1/1 PASS。

### 2.5 界面审查第二轮 FAIL 返工（单通道 `config-invalid` 整卡静默）

- 审查第二轮结论：前次竞态阻断已修复通过；新增阻断——单通道配置被 SEC-01 拒绝时 `/sync/status` 返回 `configured:false` + `configIssues:[{code:'repo-url-invalid', channel:'git', message:'…https://127.0.0.1/private.git'}]`，而 `SyncPanel` 用 `enabled={state.statusInfo?.configured === true}`、`SyncNamespaceCard` 在 `!enabled` 时直接返回 null、`useSyncNamespace` 在 `!enabled` 时不请求 namespace → 数据位置卡整卡不渲染，用户仍看不到失败行（加 Gist 使 `configured:true` 后才显示）。
- 根因：启用判定只看 `configured === true`；`SyncStatusResponse` 未声明宿主已返回的 `configIssues`；`configIssues` 在 `src/client/**` 无消费方；`readFullSyncConfig` 对被拒 git 配置丢弃 `git` 后无其它通道时返回 null → `configured:false`。
- 修法（只改界面侧，不改后端）：
  1. `sync-api.ts`：`SyncStatusResponse.configIssues?: readonly SyncConfigIssueView[]` + `SyncConfigIssueView { readonly code: string; readonly channel: string; readonly message: string }`（本地镜像，type-only，兼容旧宿主缺省）。
  2. `src/ui/sync-namespace/model.ts`：`namespaceCardEnabled(status)` —— `configured === true` 或 `Array.isArray(status.configIssues) && status.configIssues.length > 0` 即启用；`null/undefined/空数组/非数组/非 true` 不启用；**只读长度，不消费 `configIssues[].message`**（可能含被拒 URL/路径）。
  3. `SyncPanel.tsx`：`<SyncNamespaceCard … enabled={namespaceCardEnabled(state.statusInfo)} …>`（替换 `state.statusInfo?.configured === true`）。启用后 hook 正常 `GET /sync/v2/namespace` → `config-invalid` 行按既有 `mode:'error'` 映射显示「读取失败 / 配置无法读取，请检查通道配置」+ 完整 title、无迁移按钮；其它行照常；页面不渲染 `configIssues[].message` 所以不泄漏 URL/路径/凭据。
- 新增测试：`model.test.ts` NS-15（`configured:false + configIssues:[…]` 启用；`[]`/缺省/`null`/`undefined`/非数组不启用；`configured:true` 启用；脏数组只影响是否非空）；`sync-namespace-wiring.test.ts` NSW-10（`SyncConfigIssueView`/`configIssues` 类型在 `sync-api.ts`；`SyncPanel` 使用 `namespaceCardEnabled` 且不再用 `configured === true` 门禁；`model.ts`/Card/Dialog 不消费 `message`/`configIssues` 文本；`config-invalid` 专属文案与 zh/en 成对）；NS-14 保持（`config-invalid` 保留解析、`probe-failed`/unknown 通用兜底）。`model`+`flow`+接线 守卫 33/33 PASS。
- 真实后端 + 真实页面复验（一次性隔离 `DSH_HOME` 临时实例 `ns-invalid-verify`，临时写入 `home/dsh-config-manager/sync/sync-config.json` = `{schemaVersion:5,transport:'git',git:{repoUrl:'https://127.0.0.1/private.git'}}`；**没有路由 mock**；不触碰真实 `.dsh`；结束已 cleanup）：
  - 脚本 `.tmp/ns-ui-verify/probe-config-invalid.mjs` → `.tmp/ns-ui-verify/probe-config-invalid.log` / `config-invalid-report.json`：**9/9 PASS**。
  - 真实 `GET /sync/status?detail=0`：`configured:false`、`configIssuesCount:1`、`code:'repo-url-invalid'`、`channel:'git'`、`message` 含 `127.0.0.1`（宿主既有行为，界面未渲染）。
  - 真实 `GET /sync/v2/namespace`：`{available:true,data:{views:[{channel:'git',mode:'error',reason:'config-invalid',active:null,target:null,configuredBranch:null,legacy:null}]}}`。
  - 真实页面（无 mock）：`[data-ns-card]` 数量 1；`[data-ns-channel="git"]` 存在，`mode=error`，文本 `Git 未知 读取失败 配置无法读取，请检查通道配置`，title `已配置的通道配置无法读取或未通过校验，请到通道配置检查地址等字段后重试。`，无按钮；`document.body.innerText` 不含 `127.0.0.1`/`private.git`；`pageerror=0`。截图 `D:\Projects\personal\dsh-config-manager\.tmp\ns-ui-verify\shots\config-invalid-git-only-901x784.png`。
  - 再加 Gist（临时 `sync-cloud-config.json`）：`configured:true`；页面两行——Git 仍为 config-invalid 无按钮、Gist 为「不支持 / 当前通道无需迁移」，仍无 URL 泄漏；截图 `config-invalid-git-plus-gist-901x784.png`。
  - 显式 `POST /sync/v2/namespace {action:'migrate-preview', channel:'git'}` → 400 `{available:false, reason:'invalid-request', detail:'channel-unconfigured'}`（与同步队契约一致，显式错误不静默）。
- 回归：在本轮最新构建上重跑 `verify.mjs`（复制适配到当前隔离实例，仅换运行目录）→ **22/22 PASS**；`probe-race-fix.mjs` 复制改写运行目录 → **14/14 PASS**（前次竞态修复未回退）。

### 2.6 第二轮返工后全量 `npm test`

- 命令：`npm test`（系统 TEMP，后台）→ **exit 0**，tests **9636** / pass **9632** / fail **0** / skipped **4**，duration_ms **443477.83**（约 7 分 23 秒；日志 `.tmp/ns-full-test3.log`）。本轮新增 NS-15 与 NSW-10 后总数由 9634 增至 9636；未出现 `git-committed-tree` EBUSY。
- 第二轮返工后门禁重跑：`npm run typecheck` exit 0；`node scripts/check-plans.mjs` OK（55 计划）；`npm run check:css` exit 0；`npm run check:all` exit 0（`[layout] 无问题`、docs lint 0 issues）；`npm run build`（`TEMP=TMP=.tmp/buildtmp`）exit 0（`lib/client.d.ts 647.08 kB`）；`node --test src/client/bundle-selfcontained.test.ts` 1/1 PASS；相关测试 **647/647**，`flow+model+接线` **33/33**。

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | NSW-03/04：`SyncPanel` 中 `SyncPageTop < SyncNamespaceCard < SyncChannelSection`；`enabled=false` 不渲染、`views=[]` 不渲染；浏览器单/多通道行与顺序（Git/WebDAV/S3/Gist）；不标当前/活动 |
| AC2 | PASS（真实后端多通道待集成） | NS-06…NS-09、NS-14、NS-15、NSW-10（徽标/位置/chip/提示/动作/blocked 两档/unknown；`config-invalid` 专属提示、`probe-failed`/未知码通用读取失败、`config-invalid` 行保留；单通道 `configured:false`+`configIssues` 仍启用渲染）；NSW-04；浏览器多通道四行、S3 禁用 + title、Gist 无按钮；真实后端隔离实例单通道 `config-invalid` + Gist 复验 9/9（无 URL 泄漏、无按钮、行可见）；`mode:'error'` 行无按钮且不影响其它行 |
| AC3 | PASS（真实后端多通道待集成） | NS-01…NS-05（旧单 view / `{views:[…]}` / map / array / 未知 mode / unconfigured 过滤 / 空不崩）；NSW-04 加载/错误/重试/空态守卫；浏览器旧单 view 与 mock 多通道 `{views:[…]}` 均正确；真实后端 `{views}` 单通道 `config-invalid` 正常渲染 |
| AC4 | PASS（写回执为 mock） | 浏览器：preview→确认→apply、blocked-apply 只留关闭、plan-changed 自动重检并更新数字、成功 toast + 刷新；**竞态**：FLOW-01…FLOW-08 + RACE-A1…A8/B1–B2/C1–C3（重检中不可用旧 planId 提交、取消后无残留 busy、迟到结果忽略、重检失败不可再提交、blocked 刷新期关闭清理）；`already-unified` 由 NS 测试 + NSW-06 守卫覆盖（未单独走浏览器） |
| AC5 | PASS | 浏览器：初始焦点在取消、阻塞态关闭后焦点回到行/卡、成功后焦点退回数据位置卡（兜底）、重检/刷新期间可取消并清理；Esc/遮罩/✕ 由共享 `Modal` 提供、applying 禁闭在 NSW-05 守卫 |
| AC6 | PASS（WebDAV/S3/Gist 不显示为源码守卫） | 浏览器：回显/placeholder/提示/非法内联错误且不发保存/合法保存带 trim branch/清空不落字段；NSW-07 钉住仅 git 块含字段、子目录后 token 前、错误与提示同位置切换；NSW-08 钉住全链路；WebDAV/S3/Gist 表单源码无 `gitBranch` |
| AC7 | PASS | typecheck exit 0；check-plans OK；check:css exit 0；check:all exit 0；相关 645/645；build exit 0 + bundle 1/1；CHANGELOG 唯一双语条目；i18n 键成对 |
| AC8 | PASS | 隔离实例浏览器 `verify.mjs` 22/22、`probe-race-fix.mjs` 14/14、真实后端 `probe-config-invalid.mjs` 9/9（`config-invalid` 单通道 + Gist、无 mock 状态/命名空间）、审查 `probe-race.mjs` 通过、审查 `probe.mjs` 32/33（NS-08d 探针时序假设）；真实远端迁移与真实多通道 provider 未执行，用 mock 回执与单测覆盖并如实标注 |

## 4 决策 / 偏差（Ruling）

- Ruling：新增文件放 `src/ui/sync-namespace/` 与 `src/client/sync/namespace/` 子目录，而不是平铺 —— `src/ui` 平铺棘轮 121 只许降、`src/client/sync` 棘轮 78 只许降（`scripts/check-layout.mjs` 是共享文件，本轮不改）；移入子目录后 `check-layout` 回到「无问题」，未放宽任何守卫。
- Ruling：`formOfSyncUiState` 从 `use-sync-panel-controller.ts` 抽到 `namespace/sync-form-snapshot.ts` 并在 controller 原样 re-export —— controller 装配层行数棘轮 1625 只许降（基线已 1625），抽取后联合行数 1610，新增的 `gitBranch` 透传与 `SyncNamespaceCard` 接线才放得下；既有导入方路径不变。
- Ruling：数据位置卡自包含 `useSyncNamespace`，`SyncPanel` 只多传 1 行 props —— 相比把状态放进 controller，更少行数、更少耦合；页面刷新用 `refreshSignal` 上升沿重读一次，避免 `loading` 变化引发重复请求。
- Ruling：非法分支名在 `buildSyncConfigBody` 返回 null 阻止自动保存 —— 与后端 `normalizeGitBranch` 同规则的内联错误先拦截，不发送必然 400 的请求、不闪「保存失败」toast；改正后自动保存自然恢复；push 体不带 `branch`（仅保存配置写）。
- Ruling：迁移弹窗直接用 `Modal` 原语重写（非 `ConfirmDialog`）—— 需要 blocked 态只留关闭、可插提示条与四行 `dl`、成功后触发按钮消失时焦点退回数据位置卡；沿用既有 `confirmStack`/`confirmMessage`/`ghostButton` 类与 Modal 的初始焦点/busy/关闭约定，不改共享 `Modal.tsx`。
- Ruling：`shell.css` 中 `.nsCard` 用 `.nsCardWrap .nsCard` 覆盖 `.card` 的 padding/margin —— `shell.css` 早于 `surfaces.css` 导入，同特异性会被 `.card` 覆盖（实测首版卡片被撑到 68.5px 且有双份 margin）；覆盖后单行卡 50.5px。
- Ruling（审查 FAIL 返工）：在 `rechecking` / `refreshing` 期间**允许**取消/关闭，而不是禁闭到请求结束 —— `closeDialog` 递增操作令牌并清空 busy，所有迟到响应被丢弃；`applying` 仍禁闭。这样用户不会被困在慢重检里，也不会残留 busy；`flow.test` FLOW-03/06 与真机 `probe-race`/RACE-A4/A5/C2/C3 验证。
- Ruling（审查 FAIL 返工）：确认按钮可访问名保持「开始迁移」，进行中文案放 `role=status` 状态行（`正在迁移…`/`正在重新检查…`/`正在检查…`）+ 按钮 `loading` spinner + 禁用 —— 比把按钮文字改成「正在重新检查…」更不破坏既有按钮名/自动化可访问性，也避免用户误以为可操作；审查原 `probe.mjs` 的 NS-08b/08c 因此恢复通过。
- Ruling（审查 FAIL 返工）：重检失败进入 `blocked` 错误态（`preview:null`、只留关闭、显示 `无法准备迁移：<redact 后原因>`）并刷新数据位置，而不是关闭弹窗只留 toast —— 用户能看到失败原因，且旧 preview 不可再提交。
- Ruling：重检（`plan-changed`）期间把旧 preview 置 null（不显示旧数字）直到新 preview 返回 —— 从数据上根除「用旧 planId 重试」的可能，弹窗只显示提示条与状态行。
- 偏差：多通道 4 行 card 高 215px、在 900×620 会推动页面滚动（mockup 为收起的通道卡 + 更矮行）；按用户「大体结构一致、使用现有组件、不必 100% 对齐 mockup」接受；单通道 50.5px 紧凑。
- 偏差：不支持行（Gist）位置显示「未知」（无 active 位置），提示「当前通道无需迁移，数据位置保持不变。」；mockup 用「不支持 · 当前通道无需迁移」。状态徽标与提示分两处呈现，信息等价。

## 5 未验证 / 遗留

- **后端多通道 API 仍在并行返工/合入**：同步队已更新契约 `docs/contracts/sync-v2-api-v1.md` 为 `{views:[…]}` 新形状并新增 `mode:'error'` / `reason:'config-invalid'`（界面已映射并在真实隔离实例验证单通道 config-invalid）；真实多通道 provider 探测（真实 Git/WebDAV/S3）尚未联调，仍以路由 mock + 后端测试覆盖，待同步队最终合入后补验。
- **真实迁移未执行**：浏览器中的 `migrate-preview`/`migrate-apply`/`sync/config` 均为路由 mock，未连接真实 GitHub/WebDAV/S3 远端，未在真实仓库执行迁移写操作；后端迁移语义由同步队阶段 1/2 测试覆盖。
- `already-unified` 的 preview/apply 提示与刷新仅由 NSW-06 守卫 + 纯函数单测覆盖，未在浏览器单独走一遍。
- WebDAV/S3/Gist 配置弹窗「无仓库分支字段」由源码守卫（NSW-07）+ 单测覆盖，未在浏览器逐个打开验证（浏览器只实测 Git 表单）。
- 多通道 900×620 页面整体滚动（非卡内裁切；卡内四行全部可见）与 mockup「一屏放下」不同，属已知偏差。
- 独立审查记录：初审 FAIL（迁移竞态）→ 返工后复审确认竞态已修复，但第二轮 FAIL 发现单通道 `config-invalid` 整卡静默（`configured:false` + `configIssues` 非空被启用门禁挡掉）；本轮已修（`namespaceCardEnabled` + `configIssues` 类型 + NS-15/NSW-10 + 真实后端复验 9/9），待界面审查再次复核；复核通过前不视为最终交付。
- 未 commit / push / 暂存；未修改后端（`src/sync/**`、`src/routes/**`、`src/core/**`、`src/index.ts`）、其他队文件、`.archify/`、`.tmp/design/**` 或全局 `~/.dsh/AGENTS.md`。
