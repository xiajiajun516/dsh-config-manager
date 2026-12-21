# Walkthrough — 统一「占用与删除」页宿主侧按区整块删除接口

> 状态：done

## 1 改动

- `src/core/disk-usage.ts`：新增并导出只读 `snapshotDiskUsageTree`（字节/文件数口径与 `walkDirectory` 一致，不跟随符号链接；额外给出根形态与确定性状态摘要）；`scanDiskUsage` 新增可选 `locksFilter`（仅 apply 复扫排除当前持有者锁文件时传入，GET/旧清理不传）。未改 `walkDirectory`/`scanDiskUsage` 默认行为。
- `src/core/disk-delete.ts`（新增）：14 区白名单常量与目录映射（`DISK_USAGE_AREAS` + `legacy-checkpoints` → `LEGACY_DATA_DIRS`）；`previewDiskDelete` / `applyDiskDelete` / `parseDiskDeletePlanId` / `normalizeDiskDeleteAreas` / `removeDiskTreeContents`；自描述 `sha256:<areasCsv>:<hash>` planId；锁内重算比对、根安全校验（symlink/junction、非目录、realpath 越界）、逐区失败不回滚、locks 恒拒、transactions active/SAFE MODE 保护、运行态与 OS 错误码映射。
- `src/routes/backup.ts`：新增 `POST /api/dsh-config-manager/disk-usage/delete`（preview 不过写门；apply 走 `withMutationGate('disk-usage-delete', ..., { journaled: false })`，成功后用 `diskUsageReportOf(..., { locksFilter })` 复扫并 `diskUsageCacheOf(env).seed`，复扫排除本次持有者锁文件使 report 与释放后盘面一致）；新增运行态探测 helper（`currentOperationRunId()` 排除自身 run；`syncV2Run` 存在须有可调用 `isRunning`、`syncV2Engine` 须有 `listTasks` 且返回数组，缺失/非数组/抛错一律 fail-closed → sync 项 `write-failed`；仅在选中 `sync` 时探测）。旧 `/disk-usage/cleanup` 未改。
- `src/routes/index.ts`、`src/routes/kit.ts`、`src/index.ts`（仅注释计数散文）与 `tests/route/route-fence.test.ts`、`tests/route/route-parity.test.ts`（快照 + 计数 98→99 / 91→92，`src/index.ts` 保留 7 条不动）。
- `scripts/check-layout.mjs`：`src/core` 平铺登记 232 → 234（本次新增 `disk-delete.ts` 与其单测）。
- 测试：`src/core/disk-delete.test.ts`（新增 15 例）、`tests/route/disk-usage-delete-routes.test.ts`（新增 11 例，含真实 `EnvironmentLockManager` 取锁/释放与 planId 过滤、apply 报告锁文件排除、sync 探测 fail-closed）。
- 文档：新增 `docs/contracts/disk-delete-api-v1.md`；更新 `docs/contracts/README.md`、`docs/architecture/backup-restore.md`、`docs/architecture/recovery-rules.md`（旧 checkpoints 不读不自动清理、仅用户显式通道可删）、`docs/architecture/recovery.md`、`docs/evidence/recovery-console.md`；重生成 `docs/audits/agent-context-inventory.generated.md`（含本次新增契约与并行队文档变化）。
- 未改：`src/client/**`、`src/ui/**`、`src/sync/v2/**`、`src/routes/sync-v2.ts`、`CHANGELOG.md`、其他队计划、`.archify/`、`~/.dsh/AGENTS.md`；未 commit/push/暂存。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 先红证据 | `node --test src/core/disk-delete.test.ts tests/route/disk-usage-delete-routes.test.ts` | 改实现前：`pass 0 / fail 9`（core 模块不存在、路由缺失） |
| 相关测试总集 | `node --test src/core/disk-delete.test.ts tests/route/disk-usage-delete-routes.test.ts tests/route/route-fence.test.ts tests/route/route-parity.test.ts src/core/disk-usage.test.ts tests/route/disk-usage-routes.test.ts src/routes/env-scan-cache.test.ts tests/route/w4-small-writes-lock.test.ts` | **64 tests / 64 pass / 0 fail / exit 0**（返工后新增 3 例：安全根检查优先级、真实锁下 apply report 排除锁文件、sync 探测 fail-closed） |
| 类型检查 | `npm run typecheck` | **exit 0**（并行界面队曾有的未使用导入报错后来已消失） |
| 架构检查 | `npm run arch:check`；`npm run arch:unused` | depcruise 0 violations（903 modules）；knip exit 0（既有未用导出清单为 baseline，无本次新文件项） |
| 文档守卫 | `npm run docs:lint`；`node scripts/check-doc-paths.mjs`；`node scripts/check-doc-versions.mjs`；`node scripts/check-agents-budget.mjs`；`node scripts/check-prose-duplication.mjs`；`npm run check:docs` | markdownlint 247 文件 0 issues；doc-paths missing=0；versions 0 不一致；agents budget OK；prose OK；`node scripts/check-plans.mjs` 46 目录仅 1 error（并行界面队计划 `2026-12-21-unified-space-delete-ui`：task 已全勾但 walkthrough 非 done）；本队计划/`docs/audits/agent-context-inventory.generated.md` 均通过（119 文件） |
| 其他阶段 | `npm run check:shape`；`npm run check:css` | exit 0（repo-shape OK；css 守卫通过） |
| 布局守卫 | `npm run check:layout` | **exit 0**（`src/core` 234 登记；并行界面队 `src/ui` 登记也已由该队同步为 123） |
| 全量门 | `npm run check:all` | **exit 1（并行阻塞）**：停在 `check:docs` → `check-plans`，唯一错误为并行界面队计划 `2026-12-21-unified-space-delete-ui` 的 walkthrough 状态（其 task 已无未完成项但状态仍为进行中）；此前 `check:shape`、`check:architecture`（depcruise + knip）、`check:docs` 内 markdownlint/doc-paths/versions/budget/prose 均通过，`typecheck` 单独 exit 0 |
| 锁与暂存区 | `git remote -v`；`git diff --cached --name-only` | origin 仍为 `https://github.com/xiajiajun516/dsh-config-manager.git`；暂存区为空（未暂存/提交） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 路由 400 校验零写入/不进写门；preview 只读（文件字节/mtime 不变）且 14 区 bytes/fileCount 与 `scanDiskUsage` 逐项相等；planId 重复一致、区集合变化即变 |
| AC2 | PASS | 路由测试断言写门 op=`disk-usage-delete`、opts=`{journaled:false}`；preview 后盘面变化/伪造 planId → 409 `{error:"plan-changed"}` 零删除；成功回 fresh report（排除本次持有者锁文件）且普通 GET 命中 seed 后新值（真实锁管理器测试验证 release 后 locks 0） |
| AC3 | PASS | 14 区映射单测；apply 删空 13 区 + legacy 内容并保留空根（report 0 B/unreadable=false）；`sync-profiles/**` 与 `dataDir` 外文件仍存在；缺失根不创建；`backup-schedule.json` 随 `sync` 删除 |
| AC4 | PASS | 区根 symlink/junction → `unsafe-target` 零删除；父级 junction 使 realpath 越出 `dataDir` → `unsafe-target` 外部哨兵保留；区内 junction 只删链接本身，外部哨兵文件仍在 |
| AC5 | PASS | 注入失败单测：exports `write-failed`、tmp `locked`（带 partial freedBytes 3）、snapshots 仍删除；成功项不回滚，合计 freedBytes=16 |
| AC6 | PASS | 路由运行态测试：仅本次 operation run 正常删除；其它活跃 run → 全部 `operation-running`（根不安全项优先 `unsafe-target`，有单测）；sync queued/isRunning → 仅 sync `operation-running`；引擎缺失/任务列表非数组/run host 缺 `isRunning` → sync `write-failed`（未选 sync 不受影响）；locks 恒 `operation-running` 零删除；transactions active journal / SAFE MODE 标记 → `operation-running` 零删除；真实锁管理器测试验证取锁文件不影响计划且锁正常释放 |
| AC7 | PASS（有并行阻塞记录） | 旧 cleanup/disk-usage 回归全绿；路由计数 99/92 与散文守卫通过；契约/文档守卫（markdownlint/doc-paths/versions/budget/prose/inventory）通过；`check:all` 唯一剩余阻塞为并行界面队计划 `2026-12-21-unified-space-delete-ui` 的 walkthrough 状态行（非本任务文件） |

## 4 决策 / 偏差（Ruling）

- Ruling: `planId` 采用自描述格式 `sha256:<canonicalAreasCsv>:<hash>`（而非仅 `sha256:<hash>`） — apply 请求只带 `planId`，自描述才能在无服务端状态的情况下重算所选区集合与盘面指纹 — 代价是 planId 较长，但接口对客户端仍是不透明字符串。
- Ruling: `locks` 整区在 apply 中恒返回 `failed/operation-running`、零删除 — apply 自身必须持有 `environment.lock` + heartbeat，整块删除会破坏跨进程互斥与自身 release；不硬删、不静默跳过，冲突显式回传 — 代价是界面不能在本页删掉锁目录，残留锁仍需既有回收通道处理。
- Ruling: preview 后区根被替换为链接按 `plan-changed` 409 零删除；预览时区根已不安全（计划匹配）才由安全检查回 `unsafe-target` — 满足「锁内按当前盘面重算比对」优先，同时确保两种路径都零删除 — 代价是前端遇到该场景需提示计划已变并刷新。
- Ruling: `transactions/active` 中任何非 `.dshcm.*.tmp` 原子写临时文件的条目都保守视为未决（`operation-running`） — 宁可拒绝也不删掉未收敛恢复证据 — 代价是 active 目录残留未知文件时需人工清理后才能删该区。
- Ruling: `scripts/check-layout.mjs` 仅登记 `src/core` 232→234；未改 `src/ui` 登记（属界面队范围，由并行队同步） — 守卫只对本次文件负责，不替别队改基线。
- Ruling: 检查顺序固定为「安全根检查 → locks → 其它活跃 run → sync 探测 → transactions 守卫 → 缺失根 no-op → 删除」并在契约写明 `unsafe-target` 优先于 `operation-running` — 保持安全校验最先拦截、避免为优先级调整引入分支缠绕 — 代价是调用方需按契约理解同区多项冲突时返回的码。
- Ruling: apply 的 report 复扫传入 `locksFilter` 排除当前持有者锁文件（复用 `ownLockArtifactFilter`）而不是把扫描/缓存移到写门外 — 写门释放后再扫描需要改门结构且存在请求返回早于扫描的窗口；过滤方案复用既有规则且契约/缓存一次到位 — 代价是 `scanDiskUsage` 多一个仅 apply 使用的可选参数，已有 GET/清理路径不传即保持原行为。
- Ruling: sync 运行态探测改为缺引擎/缺方法/非数组/缺 `isRunning` 一律抛错（仅选中 `sync` 时触发）→ `write-failed` — 半装配 env 不得误删同步数据 — 代价是测试/手工装配 env 需提供健康 sync 端口（本队 route harness 默认注入，专属用例显式缺失/异常）。

## 5 未验证 / 遗留

- `node scripts/check-plans.mjs` / `npm run check:docs` / `npm run check:all` 当前被并行界面队计划 `2026-12-21-unified-space-delete-ui` 拦截（task.md 已全部勾选但 walkthrough.md 状态仍未改 done/stalled/abandoned）；需该队更新状态行后重跑全量门，本队全部交付文件与守卫已通过。
- 未做真实宿主进程内 `withMutationGate` 的端到端点击验证；已用真实 `EnvironmentLockManager` + `runWithMutationLock` 验证取锁/释放、planId 过滤与 apply report 锁文件排除，用 stub gate 验证 `withMutationGate` 调用签名与 `journaled:false` 传递。
- `rollback-points` 与 `sync` 删后的引擎内存态风险、自动留点并发窗口已在契约/计划记录，未改引擎文件；如需更强一致需后续在对应域增加停用或缓存失效接口。
- `CHANGELOG.md` 按派工留给界面队统一写；本任务未改。
