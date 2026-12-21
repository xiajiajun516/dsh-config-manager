# 统一「占用与删除」页宿主侧按区整块删除接口（implementation plan）

**Goal:** 新增 `POST /api/dsh-config-manager/disk-usage/delete`：只读 `preview` 给出计划与 `planId`，`apply` 在 GLOBAL 写门内重算比对后按固定顺序整块删除 14 个白名单区的全部内容，逐项返回结果与删除后的最新体检报告；旧 `/disk-usage/cleanup` 行为不变。

**依据：** 备份队长派工（2026-12-21，Timeline tree=tree-4025cbacd044c053 / tasks=host-delete）；用户已批准 `.tmp/unified-space-mockups/README.md` 及六条交互口径；适用规则 `AGENTS.md`、`docs/architecture/recovery-rules.md`、`docs/architecture/recovery.md`、`docs/agents/workflow.md`、`docs/plans/README.md`。

## 0 已核实事实

- 现有 `backupRoutes`（`src/routes/backup.ts`）：`GET /disk-usage` 只读、走 `diskUsageCacheOf`；`POST /disk-usage/cleanup` 经 `withMutationGate('disk-usage-cleanup')`，候选白名单只有 `tmp` 与 `expired-exports`。`diskUsageDirsOf` 推导的 13 区目录 + `src/core/disk-usage.ts` 的 `LEGACY_DATA_DIRS`（`legacy-checkpoints` = `dataDir/checkpoints`）构成删除区的唯一目录映射来源。
- `src/core/disk-usage.ts` 的 `walkDirectory` 不跟随符号链接/junction，根缺失或非目录标 `unreadable=true`，文件只按 `lstat().isFile()` 计入字节/文件数；`scanDiskUsage` 并行扫描 `DISK_USAGE_AREAS`（13 区）并单独报告 `legacy[]`。
- `src/index.ts` 的 `withMutationGate(op, handler, opts)`：`runTrackedMutation` 在 GLOBAL 环境锁内登记 `operation` run（`currentOperationRunId()` 可取到本次 runId）；默认 `journaled: true` 会调 `host.phase3Recovery.runJournaled` 在 `<dataDir>/transactions` 写本次 journal（成功后移 completed）；`journaled: false` 跳过 journal 但仍登记 run 与持锁。handler 第三参为 `lockCtx`（含 `token.instanceId`）。
- 环境锁文件正是 `<dataDir>/locks/environment.lock` + `environment.heartbeat.<instanceId>`（`src/utils/env-lock.ts`）。持有期间 `startHeartbeat()` 定时写 heartbeat，写入走临时文件再 rename；apply 一旦进入写门就必然在该目录制造并持有自己的锁文件。
- `src/core/journal.ts`：`transactions/active/<uuid>.json` 是未收敛 journal；`transactions/safe-mode` 是 durable SAFE MODE 标记（`readSafeModeMarkerSync(dataDir)` 三态）；SAFE MODE 阻断/残留环境锁在写门处已经以 423 拒绝，正常到不了 handler。
- `src/hosts`/sync：`syncRootDir = <dataDir>/sync`，`sync-profiles/<p>` 是 `<dataDir>` 下的兄弟目录（`src/sync/sync-scope.ts`）；`sync` 区包含 `backup-schedule.json`、`sync-config.json`、`sync-selection.json`、`v2/`（ledger/base-blobs/baseline/tasks/locks/work 等）。`env.syncV2Engine?.listTasks()` 返回带 `state` 的任务（`queued`/`running` 等）；`env.syncV2Run?.isRunning?.()` 表示 v2 轮次是否在跑（`src/routes/sync-v2.ts` 结构化端口，`RoutesEnv` 尚未声明 `syncV2Run` 类型，可按结构读取，无需改 `context.ts`）。
- `src/core/run-registry.ts`：`runs.listActive()` 含本次 `operation` run，需要用 `currentOperationRunId()` 排除自己。
- 回滚点库 = `<dataDir>/rollback-points`；引擎实例在宿主启动时创建并长期持有（`src/index.ts` `rollbackEngine`），`RollbackPointEngine` 使用内存台账快照缓存、每次新建 ledger 写链；`RollbackLedger` 无跨请求长期锁。`rollback-points` 目录当前只报告不自动清理。
- 文件级 vault = `<dataDir>/vault`（敏感文件本机明文镜像，`src/security/vault.ts`）；DSH 凭据槽位独立的 credentials 服务，不在该目录。
- 路由计数：当前声明 98 条（`src/index.ts` 保留 7 条 + `buildRoutes()` 91 条）；`tests/route/route-fence.test.ts` 与 `tests/route/route-parity.test.ts` 以及 `src/routes/index.ts`/`src/routes/kit.ts` 的计数散文均需同步到 99 / 92。`src/index.ts` 的 7 条不动。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 新增 `src/core/disk-delete.ts`（预览/指纹/安全删除/运行态守卫），`src/routes/backup.ts` 只加一条路由并复用 `diskUsageReportOf`/`diskUsageCacheOf` | 删除逻辑独立可测；目录映射复用 `diskUsageDirOf`/`LEGACY_DATA_DIRS`，与体检同源 |
| 2 | 在 `src/core/disk-usage.ts` 新增并导出只读 `snapshotDiskUsageTree(root, options?)`（返回字节/文件数/unreadable/根形态/状态摘要），不改变 `walkDirectory`/`scanDiskUsage` 行为 | 删除字节口径与体检完全一致；摘要绑定路径、类型、文件大小与 mtime，跨请求可重算 |
| 3 | `planId = sha256:<canonicalAreasCsv>:<sha256Hex>`，哈希输入绑定 schema、区集合与逐区当前状态（根形态/字节/文件数/摘要；`locks` 使用过滤掉本次持有者锁文件后的「残留状态」） | apply 只带 `planId`，自描述格式无需服务端状态即可确定性重算；所选区或任一区盘面变化即失效；`locks` 取锁不会把有效计划误判为变更 |
| 4 | 区集合非空、去重并按 14 区固定顺序规范化；空数组/未知区/非法 action/非法 JSON/缺 planId → 400；非空 planId 但无法解析或与当前盘面不符 → 409 `{error:"plan-changed"}` 且零删除 | 遵守写操作三段式与既有错误形状 |
| 5 | `apply` 走 `withMutationGate('disk-usage-delete', handler, { journaled: false })`；预览不过写门 | 避免本次操作在待删的 `transactions/` 里写自己的 journal 后又删掉它破坏收尾；GLOBAL 锁 + SAFE MODE 门语义不变 |
| 6 | 删除只清空**已存在**区根目录内的全部内容并保留空根；根不存在保持不存在（report 仍 unreadable，不创建目录）；区根是符号链接/junction、非目录或 realpath 越出 `dataDir` → `unsafe-target` 零删除；区内链接只删链接本身不跟目标 | 删后 report 为 0 B / unreadable=false；与体检/界面「已删除」一致；不越界 |
| 7 | `locks` 整区在 apply 中恒返回 `status:"failed", errorCode:"operation-running", freedBytes:0` 且零删除 | apply 自身必须持有 `environment.lock` + heartbeat，整块删除会破坏跨进程互斥与自己后续 release；无法同时满足「整行全删」与锁协议，按派工要求如实回传冲突而非硬做/静默跳过 |
| 8 | `transactions` 删除前检查 durable SAFE MODE 标记非 clear、`transactions/active` 存在非临时文件或目录不可读 → 该项失败 `operation-running`（读取失败按 `write-failed`）；其余区域已成功的不回滚 | 不删除未决 journal / SAFE MODE 标记，避免破坏恢复证据；逐项失败不中断其它区 |
| 9 | 其它活跃 run（`runs.listActive()` 排除 `currentOperationRunId()` 的本次 run）→ 所有所选区逐项 `operation-running`；`sync` 另检 `syncV2Run.isRunning()` 与 `syncV2Engine.listTasks()` 的 `queued`/`running`，命中仅 `sync` 失败 `operation-running`；探测抛错仅 `sync` 失败 `write-failed` | 写门已串行化写操作；仍对不持锁的读/后台运行与 sync 队列保守拒绝，且不误伤本次操作自己的 run |
| 10 | 逐区删除递归 `lstat` + `readdir`，不做 `rm -rf` 整树；文件计入释放字节，目录/链接计 0；单区失败按错误码映射 `EBUSY/EPERM/EACCES → locked`，其余 → `write-failed`，停止该区继续下一区 | 不跟符号链接、逐项可报错、部分失败语义明确 |
| 11 | apply 后路由用 `diskUsageReportOf(env)` 重新扫描并 `diskUsageCacheOf(env).seed(report)`；`freedBytes` 为各成功/部分成功项实际删除字节之和 | 回执与紧接着的 GET 一致，不让旧缓存盖回 |
| 12 | 新增契约 `docs/contracts/disk-delete-api-v1.md` 并在 `docs/contracts/README.md` 登记；更新 `docs/architecture/backup-restore.md`、`recovery-rules.md`（旧 checkpoints 不读不自动清理、新增用户显式删除通道）、`recovery.md`/`docs/evidence/recovery-console.md` 要点；`CHANGELOG.md` 留给界面队 | 对外形状可照实现；领域文档与实现一致 |

## 2 改动面

- `src/core/disk-usage.ts`：导出 `snapshotDiskUsageTree`（只读，新增，不改旧行为）。
- `src/core/disk-delete.ts`（新增）：14 区常量、目录映射、列表面/摘要、`previewDiskDelete`、`applyDiskDelete`、安全删除与运行态检查。
- `src/core/disk-delete.test.ts`（新增）：核心单元/集成测试（真实临时目录 + 链接/越界/部分失败注入）。
- `src/routes/backup.ts`：新增 `POST /api/dsh-config-manager/disk-usage/delete`，调用 core 与现有报告/缓存函数。
- `tests/route/disk-usage-delete-routes.test.ts`（新增）：路由契约、写门 op/`journaled:false`、运行态/缓存/旧清理回归。
- `tests/route/route-fence.test.ts`、`tests/route/route-parity.test.ts`：计数与快照 98→99、91→92。
- `src/routes/index.ts`、`src/routes/kit.ts`：计数散文同步（若守卫扫描到）。
- 文档面：`docs/contracts/disk-delete-api-v1.md`（新增）、`docs/contracts/README.md`、`docs/architecture/backup-restore.md`、`docs/architecture/recovery-rules.md`、`docs/architecture/recovery.md`、`docs/evidence/recovery-console.md`、`docs/plans/2026-12-21-unified-space-delete-host/` 三件套。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 未知/非法 action、未知 area、空 areas、缺 planId、非法 JSON → 400 且零写入；preview 只读零写入（文件字节/mtime 不变），items 的 bytes/fileCount 与 `GET /disk-usage`（或 legacy 行）一致，planId 确定性可重算且绑定区集合与盘面 |
| AC2 | apply 走 `withMutationGate('disk-usage-delete', ..., { journaled:false })`；preview 后改动任一选中区盘面再 apply → 409 `{error:"plan-changed"}` 且零删除；有效计划按固定顺序删除；成功后返回逐项结果 + fresh report，缓存已 seed（下一次普通 GET 为新数字） |
| AC3 | 14 区目录映射逐一正确；`sync` 只删 `<dataDir>/sync`（含 `backup-schedule.json` 等），`sync-profiles/**` 与区外文件不动；删除后已存在区根保留为空目录（report 0 B/unreadable=false），缺失根不创建 |
| AC4 | 区根为 symlink/junction 或被替换为链接/越出 `dataDir` → `unsafe-target` 零删除；区内链接只删链接本身，外部哨兵文件仍在 |
| AC5 | 部分失败不中断其它区、已成功项不回滚、失败项含 `status:"failed"` + `errorCode` + 如实 `freedBytes`；覆盖 `locked` 与 `write-failed` 映射 |
| AC6 | 其它活跃 run（排除本次 run 自己）→ 逐项 `operation-running`；sync v2 运行中任务/队列 → `sync` 项 `operation-running` 且其它区不受累；探测异常 fail-closed；`locks` 恒 `operation-running` 零删除；`transactions` 有未决 active journal/SAFE MODE 标记 → `operation-running` |
| AC7 | 旧 `/disk-usage/cleanup` 及已有测试行为不变；路由计数 98→99 / 91→92 及散文同步；`node scripts/check-plans.mjs`、相关 node 测试、`npm run typecheck`、`npm run check:all`（若被并行队半成品阻塞则记录原文）真实运行；契约文档过 `check-doc-versions`/`check-doc-paths` 等守卫 |

## 4 边界 / 风险

- 删除期间非插件外部进程仍可能写入 `sync`/`logs` 等目录：写门只约束本插件各写入口，外部改动会导致部分删除或失败，按逐项错误如实返回，不假装成功。
- 删除 `sync` 后引擎/内存态仍有已播种的同步选择缓存、v2 队列/锁缓存等；不回写默认配置，重启或下次写操作按缺省重建；不修改 sync 队文件。已在契约写明影响。
- 删除 `transactions` 不删除已完成的审计历史前会检查 active 与 SAFE MODE；历史审计随用户确认一并删除属预期。
- 删除 `rollback-points` 时若自动留点正在进行（非 run 登记路径）存在并发窗口；写门只串行其它写路由，不控制会话事件触发的留点；删除后引擎内存态短时可能持有旧快照缓存，下次捕获会重建目录。风险写入契约/计划，不改回滚点引擎。
- Windows 上文件被外部句柄占用时映射 `locked`；日志/链接等删除失败逐项如实返回。
- 预览与执行之间 `locks` 自身的取锁变化已通过排除当前持有者锁文件、`locks` 恒失败处理，不影响其它区计划；若预览后 `locks` 出现其它残留变化仍按 plan-changed 处理。
- 本任务不改 `src/client/**`、`src/ui/**`、`src/sync/v2/**`、`src/routes/sync-v2.ts`、`CHANGELOG.md`、其他队计划、`.archify/`、`~/.dsh/AGENTS.md`；不 commit/push/暂存。

## 5 非目标

- 不实现同步队负责的 `/sync/v2/ledger` wipe（`sync` 区整块删除已包含其目录但走本接口独立路径）。
- 不改界面页、文案、i18n、mockup；不改 `CHANGELOG.md`。
- 不新增 CLI/救急台入口、不改认证/写门语义、不改数据库 schema/同步协议。
- 不迁移/清理历史遗留 `checkpoints/` 之外的目录，不提供任意路径删除。
