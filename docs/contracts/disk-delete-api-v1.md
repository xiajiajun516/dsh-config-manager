# 磁盘按区整块删除 API 契约（disk-delete-api-v1）

> 定位：对外数据格式与协议契约 ｜ 真源：src/schema/ 与 tests/conformance/ ｜ 最后核对：2026-12-27

- 适用插件版本：`dsh-config-manager@0.21.0`（与 `package.json` 的 `version` 一致）
- 路由：`POST /api/dsh-config-manager/disk-usage/delete`（同步单条 exact 路由，过 loopback/同源围栏与 POST 方法白名单）

本契约描述统一「占用与删除」页（环境 › 空间）的宿主侧按区删除接口。现有 `GET /api/dsh-config-manager/disk-usage` 与 `POST /api/dsh-config-manager/disk-usage/cleanup` 的语义、候选白名单与响应字段保持不变。

## 1. 请求与响应

### 1.1 只读预览

```json
POST /api/dsh-config-manager/disk-usage/delete
{ "action": "preview", "areas": ["tmp", "exports"] }
```

HTTP 200：

```json
{
  "ok": true,
  "planId": "sha256:tmp,exports:<64 位小写十六进制>",
  "totalBytes": 12345,
  "items": [{ "id": "tmp", "bytes": 12000, "fileCount": 10 }, { "id": "exports", "bytes": 345, "fileCount": 2 }]
}
```

- 只读零写入，**不过写门**。
- `areas` 必须是非空数组，元素只能是下文 14 个区 id；重复元素去重，输出与计划 `planId` 均按固定区顺序规范化。
- `items` 顺序与 14 区固定顺序一致；`bytes`/`fileCount` 与 `GET /disk-usage` 的 `report.areas[id]`（或 `report.legacy[id]`）同源：目录缺失/不可读按 0 计且不算写入。
- `totalBytes` = 本次 `items[*].bytes` 之和。

### 1.2 执行删除

```json
{ "action": "apply", "planId": "sha256:tmp,exports:<64 位小写十六进制>" }
```

HTTP 200（逐项失败也回 200，用 `items[*].status/errorCode` 表达）：

```json
{
  "ok": true,
  "freedBytes": 12300,
  "items": [
    { "id": "tmp", "status": "deleted", "freedBytes": 12000 },
    { "id": "locks", "status": "failed", "freedBytes": 0, "errorCode": "operation-running" }
  ],
  "report": { "…": "与 GET /disk-usage 的 report 同形（删除后 fresh 扫描）" }
}
```

- `apply` 经 `withMutationGate('disk-usage-delete', handler, { journaled: false })`：GLOBAL 环境锁 + SAFE MODE 门语义不变；被锁/Safe Mode 挡住时沿用写门现有的 423 语义（不进入 handler、零删除）。
- `journaled: false`：本次操作不往待删的 `<dataDir>/transactions` 写自己的 journal，避免删除 `transactions` 区时删掉自己收尾所需的 journal。运行中心仍登记本次 `operation` run。
- 锁内先按当前盘面重算计划并比对 `planId`：不符（含无法解析/未知区/伪造 planId）→ HTTP 409 `{ "error": "plan-changed" }`，零删除；`planId` 缺失、非字符串或空串 → HTTP 400。
- 比对通过后按 14 区固定顺序逐区删除：单区失败不中断其它区、已成功项不回滚。
- `items` 顺序同预览所选区顺序（固定区顺序）；`status` 仅 `"deleted" | "failed"`；失败项必须带 `errorCode`，成功项不带。
- `freedBytes`（顶层）= 各 `items[*].freedBytes` 之和；每项按实际成功删除的普通文件字节累计（目录/符号链接不计入，与体检字节口径一致；部分失败时保留已删字节）。
- `report` 为删除后重新扫描的 `DiskUsageReport`（形状与 `GET /disk-usage` 完全一致，包含 `legacy[]` 与 `backupRetention`），并已 seed 进宿主体检缓存，使紧接着的普通 `GET /disk-usage` 返回同一份新真相。

### 1.3 错误

| HTTP | 响应体 | 语义 |
|---|---|---|
| 400 | `{ "error": string }` | 非法 JSON / 顶层非对象 / 未知或缺失 action / preview 的 `areas` 非数组、为空或含未知区/非字符串 / apply 缺 `planId` 或为空串 |
| 403 | 既有围栏错误体 | 非回环或跨站来源（由 route kit 统一提供） |
| 405 | 既有方法错误体 | 非 POST（由 route kit 统一提供） |
| 409 | `{ "error": "plan-changed" }` | 盘面与 `planId` 不符或 `planId` 无法解析；零删除 |
| 423 | `{ "error", "code" }` | 写门被挡（SAFE MODE / 环境锁占用 / 残留锁 / 未收敛事务等，沿用现有 `writeMutationError` 映射） |
| 500 | `{ "error": string }` | 未预期内部错误（如预览/报告扫描抛错） |

### 1.4 `errorCode` 全集（apply 失败项）

| `errorCode` | 含义 |
|---|---|
| `operation-running` | 运行态冲突：除本次操作自身外的活跃 run、sync v2 运行/排队中任务或轮次、未决 active journal、SAFE MODE 标记非 clear、或 `locks` 区（见 §3.3） |
| `locked` | OS 删除失败且错误码属于占用/权限类：`EBUSY` / `EPERM` / `EACCES` / `ETXTBSY` |
| `unsafe-target` | 区根当前是符号链接/junction、不是目录，或 realpath 越出 `dataDir`；零删除该区 |
| `write-failed` | 其它 OS/IO 删除失败，或无法确认运行态/读取 active journal 状态（fail-closed）；可能已删部分内容，`freedBytes` 如实 |

## 2. 14 个区与目录映射

固定顺序（`items` 与 `planId` 规范化顺序同此）：
`exports | snapshots | sync | marketCache | marketWork | tmp | logs | bootState | migrationHistory | transactions | locks | vault | rollback-points | legacy-checkpoints`

前 13 个 id 与 `src/core/disk-usage.ts` 的 `DISK_USAGE_AREAS` 逐字一致；`legacy-checkpoints` 来自 `LEGACY_DATA_DIRS`（当前 `relPath = "checkpoints"`）。目录映射与 `GET /disk-usage` 同源（`diskUsageDirOf` / `LEGACY_DATA_DIRS`）：

| id | 物理根（`<dataDir>` 下） | 删除对象与影响 |
|---|---|---|
| `exports` | `exports` | 全部导出/定时备份 ZIP（含最新一份）及目录内其它内容；删后无备份可恢复 |
| `snapshots` | `snapshots` | 导入前快照/安全网全部内容；删后这些恢复点不可用 |
| `sync` | `sync` | 整棵 `<dataDir>/sync`（含 `backup-schedule.json`、同步配置/选择/历史/云配置、`v2/` 的账本/祖先缓存/base-blobs/baseline/tasks/locks/work、`work/`、`snapshots/`、`incoming/` 等）。**不删**兄弟目录 `sync-profiles/**`、`market/**` 或区外文件。删后定时备份配置回落默认；sync 引擎内存态（启动时播种的 selection 缓存、v2 队列/锁缓存等）不会被主动清空，重启或下次写操作按缺省重建/覆盖 |
| `marketCache` | `market/cache` | 市场索引/条目缓存（可重建） |
| `marketWork` | `market/work` | 市场 git 只读工作副本（可重建） |
| `tmp` | `tmp` | 临时暂存/上传/导入导出中间产物（可重建） |
| `logs` | `logs` | 插件日志目录全部内容 |
| `bootState` | `boot-state` | 崩溃归因/启动状态文件 |
| `migrationHistory` | `migration-history` | 迁移历史审计记录 |
| `transactions` | `transactions` | Phase3 journal 库全部内容（`active/`、`completed/`、`quarantine/`、`recovery-history/`、`safe-mode` 标记等）。有未决 active journal 或 SAFE MODE 标记非 clear 时拒绝（§3.4） |
| `locks` | `locks` | 本接口内**恒拒绝**（`operation-running`，零删除），见 §3.3 |
| `vault` | `vault` | 本机敏感文件明文镜像目录全部内容。**不动** DSH credentials 槽位与 `$DSH_HOME` 源文件；删后下次导出可重新镜像，跨机/误删恢复时 vault 缺失会提示重新填写凭据 |
| `rollback-points` | `rollback-points` | 回滚点台账/对象仓/缓存整库内容。删后已有回滚点全部不可用；见 §3.5 |
| `legacy-checkpoints` | `checkpoints` | 旧检查点库（插件已不再读取）全部内容；是用户显式删除通道，自动清理与 `/disk-usage/cleanup` 仍不触碰 |

删除后的目录形态：

- 已存在的真实目录区根保留（清空其内容），因此删除后 `GET /disk-usage` 对应项为 `sizeBytes=0,fileCount=0,unreadable=false`（`legacy` 行同理）。
- 原本不存在的区根不创建，保持缺失（体检仍按现有口径报 `unreadable=true`）。

## 3. 安全边界与特殊区

### 3.1 只删白名单、同源、不越界

- 只接受上表 14 个区 id；由服务端按白名单映射到物理目录，不接受任意路径。
- 删除内容前校验区根：必须是真实目录（`lstat` 非符号链接/junction），且 `realpath(root)` 严格位于 `realpath(dataDir)` 之内；否则该区 `unsafe-target`，零删除。
- 区内符号链接/junction 只删链接本身（`unlink`），绝不跟随到目标；递归删除用 `lstat` + `readdir` + `unlink`/`rmdir`，不使用整树 `rm -rf`。
- 区外兄弟目录（尤其 `sync-profiles/**`）与 `dataDir` 外路径不受影响。
- **检查顺序（优先级）**：逐区固定为 ① 区根安全校验（失败 → `unsafe-target`，**优先于**运行态与锁判定）② `locks` 恒拒（`operation-running`）③ 其它活跃 run（`operation-running`）④ `sync` 运行态探测（`operation-running`/`write-failed`）⑤ `transactions` 守卫（`operation-running`/`write-failed`）⑥ 缺失根 no-op ⑦ 执行删除。`unsafe-target` 优先于 `operation-running`；任意路径均为零删除或仅删除已通过检查的区。

### 3.2 `planId`

- 格式：`sha256:<按固定顺序去重后的 area id 逗号分隔>:<64 位小写十六进制>`（自描述，无服务端计划存储；跨请求/跨进程只要盘面未变即可重算一致）。
- 哈希输入：`{ schema: "dcm-disk-delete-state-v1", states: [{ id, bytes, fileCount, unreadable, rootKind, digest }] }` 的确定性 JSON。`digest` = 对该区根内条目（相对路径、类型、文件大小/`mtimeMs`）排序后哈希；任何选中区的文件新增/删除/大小/mtime/目录结构/根形态变化都会让旧 `planId` 失效。
- `locks` 例外处理：写门进入后必然在 `<dataDir>/locks` 创建当前持有者的 `environment.lock`、`environment.heartbeat.<instanceId>`（及心跳原子写临时文件）。apply 重算计划时把**当前持有者**的这些文件从 `locks` 状态中排除，并将 `locks` 根形态归一化为「锁残留状态」，使预览（无锁文件）与 apply（已取锁）在无其它残留变化时计划一致；其它残留文件仍参与摘要。若 `locks` 目录或残留被外部改动仍会 `plan-changed`。
- 区根形态（真实目录 / 缺失 / 符号链接 / 其它）属于状态指纹：预览后把区根替换成链接再 apply 会因盘面变化按 `plan-changed` 409 零删除；若预览时区根已是链接/越界（计划与当前盘面一致），apply 的安全检查再按 §3.1 返回该项 `unsafe-target` 零删除。

### 3.3 `locks` 恒拒绝

apply 自身正在写门内持有 `<dataDir>/locks/environment.lock` 与 heartbeat。整块清空该目录会销毁当前持有的锁、破坏跨进程互斥，并让本操作随后的 release 失败。因此本接口**不硬删、不静默跳过**：在区根安全校验通过的前提下，`locks` 项恒返回 `status:"failed", freedBytes:0, errorCode:"operation-running"`，目录内任何文件（含陈旧残留）都不动；若区根本身不安全则按 §3.1 优先返回 `unsafe-target`。需要处理残留锁请走既有事故恢复/显式 `recover-stale-lock` 通道。

### 3.4 `transactions` 保护

- 本次 apply 已用 `{ journaled: false }`，不会在 `transactions/` 写自己的 journal。
- 删除前同步读 durable SAFE MODE 标记（`transactions/safe-mode`，`readSafeModeMarkerSync`）：非 `clear`（blocked/unknown）→ `operation-running` 零删除。
- 扫描 `transactions/active/`：存在任何非临时条目（忽略 `.dshcm.*.tmp` 原子写半成品）或读取失败 → 分别 `operation-running` / `write-failed`，零删除该区。`completed/`、`quarantine/`、`recovery-history/` 随用户显式删除一并移除。

### 3.5 `rollback-points` / `sync` / 其它影响

- `rollback-points` 整库删除不经过回滚点引擎；宿主内长期持有的 `RollbackPointEngine` / 跟踪器/活动记录可能在内存里保留缓存引用，后续列表可能短时看到旧缓存，下一次捕获/刷新/重启按空库重建。会话事件触发的自动留点不在写门/run 登记内，若删除瞬间正在留点存在并发窗口（可能产生部分数据或留点失败）；自动留点缺省关闭，建议停用后删除。
- `sync` 整区删除后，配置回落默认、同步历史/云配置/账本/任务队列/工作副本全部丢失；已启动调度器的内存状态不会同步复位（同 §2 表）。
- 其它区按磁盘体检同一份目录清单整块清空，不触碰 DSH 凭据槽位、会话库、profile 目录或 `dataDir` 之外的任何路径。

## 4. 运行态与并发

- `apply` 在 GLOBAL 环境锁内串行执行；本次操作自身登记的 `operation` run 通过 `currentOperationRunId()` 排除，不作为「其它活跃 run」。
- 存在其它活跃 run（`runs.listActive()` 中 `runId !== 本次 run`）→ 除先被 `unsafe-target` 拒绝的项外，所有所选区逐项 `operation-running`，零删除。
- `sync` 区另查：`env.syncV2Run` 存在时必须有可调用的 `isRunning` 且返回真才判忙（存在但缺可调用 `isRunning` → 探针不可用）；`env.syncV2Engine` 必须存在且有 `listTasks`，其返回数组中存在 `state` 为 `queued` 或 `running` 的任务 → 仅 `sync` 项 `operation-running` 且不删 `sync`（其它区照常）。`syncV2Engine` 缺失、`listTasks` 缺失/抛错/返回非数组、`syncV2Run` 存在但缺可调用 `isRunning` → 仅 `sync` 项 `write-failed`（fail-closed）。仅当所选区包含 `sync` 时才执行该探测，未选 `sync` 不受影响。
- apply 回执的 `report` 复扫同样排除当前持有者的锁文件（复用 `locks` 计划摘要的过滤规则），使 `report.areas.locks` 与写门释放后的磁盘状态及下一次普通 `GET /disk-usage` 一致。
- OS 级失败逐区映射：`EBUSY`/`EPERM`/`EACCES`/`ETXTBSY` → `locked`；其余 → `write-failed`。单区失败停止该区并继续其余区；已成功删除项不回滚。
- 并发边界：写门只互斥本插件自己的写入口；外部进程直接改盘面或占用文件不在锁的约束内，按 `plan-changed` 或逐项 OS 失败如实返回，不假装成功。

## 5. 不变量

1. preview 永远零写入；apply 被 `plan-changed` 或写门拒绝时零删除。
2. 任何删除目标都来自 14 区白名单映射，且不超出 `dataDir` 内真实路径；链接目标绝不被删。
3. `locks` 当前持有者文件永不被本接口删除；`transactions` 未决 active journal 与 SAFE MODE 标记永不被本接口删除。
4. 单区失败不影响其它区继续执行，响应逐项如实报告。
5. 现有 `POST /disk-usage/cleanup` 行为与候选白名单不变。
