# Sync 2.0 数据面与执行 API 契约（sync-v2-api-v1）

- 适用插件版本：`dsh-config-manager@0.15.0`（与 `package.json` 的 `version` 一致）

## 1. 统一信封与状态码

所有 `/api/dsh-config-manager/sync/v2/*` 端点均返回 `SyncV2Result<T>` 判别联合：

- 成功：`HTTP 200` + `{ "available": true, "data": T, "state"?: SyncV2StateProbe }`
- 不可用 / 拒绝：`{ "available": false, "reason": SyncV2UnavailableReason, "detail"?: string, "state"?: SyncV2StateProbe }`

| `reason` | HTTP 状态 | 语义 |
| --- | --- | --- |
| `invalid-request` | 400 | 请求参数非法（`detail` 为 ASCII 机器码/说明） |
| `not-found` | 404 | 任务、冲突路径、版本或已提交事务不存在 |
| `engine-not-implemented` | 501 | 宿主未接入引擎或运行入口 |
| `state-unreadable` | 503 | 状态损坏、缺少数据源能力（`capability-missing`）或安全门拒绝 |
| `timeout` | 503 | 有界读取超时（可重试） |

## 2. 九条端点契约

| # | 方法与路径 | 写门 | 请求体 / 查询 | 响应 `data` |
| --- | --- | --- | --- | --- |
| 1 | `GET /api/dsh-config-manager/sync/v2/tasks` | 否 | `?state=queued\|running\|succeeded\|failed\|dead\|cancelled` | `SyncV2TaskRow[]` |
| 1b | `POST /api/dsh-config-manager/sync/v2/tasks` | 否（控制动作） | `{ "action": "cancel"\|"pause"\|"resume", "id": string }` | `{ "id": string, "action": string }` |
| 2 | `GET /api/dsh-config-manager/sync/v2/dashboard` | 否 | — | `SyncV2DashboardView`（五计数 + `total`） |
| 3 | `POST /api/dsh-config-manager/sync/v2/diff` | 否 | `{ "groupId"?: string \| null }` | `SyncV2DiffView`（六类差异含 `unknown`） |
| 4 | `GET /api/dsh-config-manager/sync/v2/devices` | 否 | — | `SyncV2DevicesView` |
| 5 | `POST /api/dsh-config-manager/sync/v2/restore` | 是 | `{ "path": ObjectPath, "hash": ContentHash }` | `SyncV2RestoreResult`（含 `safetyCopy`） |
| 6 | `POST /api/dsh-config-manager/sync/v2/conflict` | 否 | `{ "path": ObjectPath }` | `SyncV2ConflictView`（`ancestor`/`local`/`remote` 三侧） |
| 7 | `POST /api/dsh-config-manager/sync/v2/undo` | `list`/`preview` 否 / `apply` 是 | `{ "action"?: "list"\|"preview"\|"apply", "txId"?: string, "planId"?: string, "limit"?: number }` | `list` 返回最近已提交事务摘要 `{ txs }`；`preview` 返回带 `planId` 的 `SyncV2UndoView`（缺 `.done` 报 404）；`apply` 锁内校验 `planId` 后返回 `SyncV2UndoApplyResult`（盘面变更返 409 `plan-changed`） |
| 8 | `POST /api/dsh-config-manager/sync/v2/run` | 是 | `{ "action": "enqueue"\|"run", "sections": SectionId[], "direction"?: "pull"\|"push"\|"bidirectional", "maxTasks"?: number }` | `{ "enqueued": string[], "busy": boolean, "report": SyncV2RunReportView \| null }` |
| 9 | `GET /api/dsh-config-manager/sync/v2/snapshot-objects` | 否 | `?snapshotId=<dirName>` | `SyncV2SnapshotObjects`（含文件类与明文 JSON 分区对象） |

## 3. 安全与持久化不变量

- **写路径互斥**：`/restore`、`/run` 与 `/undo`（`action: "apply"`）均经过宿主 `withMutationGate`。
- **控制动作不过写门**：`POST /tasks` 的 `cancel` / `pause` / `resume` 只改任务队列账本（runner 写同一份账本也不经门），不写用户配置；而 `/run` 在整个一轮期间持着 GLOBAL 环境锁、门取锁非阻塞 —— 过门的取消会被它要取消的那一轮挡成 423。`cancel` 还会先无阻塞中止在飞轮次。
- **撤销账本硬顺序**：`<syncDir>/v2/ledger/blobs/<hex>` 先写字节 → `<txId>.jsonl` 追加记录 → `<txId>.done` 标记完成；缺 `.done` 整事务不可见（404）。
- **对象级冲突持久化**：`<syncDir>/v2/conflicts.json` 记录未裁决冲突的三侧摘要，对象收敛成功后自动清除。
- **可执行契约副本**：见 `tests/conformance/sync-v2-api.test.ts`。
