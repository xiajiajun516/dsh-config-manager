# Walkthrough — Sync 2.0 账本与祖先缓存整块删除（manual wipe）

> 状态：done

## 1 改动

- `src/sync/v2/space-maintenance.ts`：新增 `previewSyncV2LedgerWipe({ syncDir })` → `{ planId, totalBytes }` 与 `applySyncV2LedgerWipe({ syncDir, planId })` → `{ freedBytes }`；与保留策略 cleanup 完全独立，复用 `SyncV2SpaceCleanupError`（`plan-changed` / `cleanup-blocked`）。
  - 仅扫描/删除白名单根 `<syncDir>/v2/ledger` 与 `<syncDir>/v2/base-blobs` 的内容（保留空根目录）；先 `lstat(<syncDir>/v2)` 与两个根，再递归 `lstat` 全部条目：`v2` 或目标根为符号链接/非目录、目标内任一条目为符号链接/非普通文件、目录/条目不可读 ⇒ `cleanup-blocked`，整次零删除。
  - planId = `sha256:` + sha256(`{ schema:'dcm-sync-space-wipe-v1', roots:['base-blobs','ledger'], entries:[{root,path,kind,size,mtimeMs}] }` 排序 JSON)；与 cleanup planId（schema 不同）互不通用；`totalBytes` 为两目录内全部待删普通文件字节（含未识别文件；空目录不计字节）。
  - apply 在门内重新扫描比对 planId（不符 `plan-changed` 零删除）；逐项 `lstat` 复核后先 `unlink` 文件再按深度倒序 `rmdir` 空目录；不跟随符号链接、`freedBytes` 按实际删除文件字节累计。
- `src/sync/v2/view-types.ts`：新增 `SyncV2LedgerWipePreview { planId; totalBytes }` 与 `SyncV2LedgerWipeApplyResult { freedBytes }`。
- `src/routes/sync-v2.ts`：`/sync/v2/ledger` 新增 action `wipe-preview` / `wipe-apply`；action 校验文案更新（未知 action 400）；`wipe-preview` 只读经 `withTimeout`；`wipe-apply` 经 `withMutationGate('sync-v2-ledger-wipe', ...)`；`SyncV2SpaceCleanupError` 统一映射：`plan-changed` → 409 `unavailable('invalid-request', { detail:'plan-changed' })`、`cleanup-blocked` → 409 `unavailable('state-unreadable', { detail:'cleanup-blocked' })`；GET/preview/apply 旧字段与行为不变。
- `src/sync/v2/space-maintenance.test.ts`（新增）：8 条用例覆盖预览零写入与 totalBytes、真删与统计归零/其它文件字节不变、planId 变化/过期/跨模式、空/不存在幂等、符号链接目标与条目零删除、目标非目录阻塞、wipe 后 VersionCatalog/undo/restore 语义。
- `src/routes/sync-v2.test.ts`：新增 2 条 ledger wipe 路由用例（写门 op、400、跨模式 409、成功删除、阻塞映射）。
- `tests/conformance/sync-v2-api.test.ts`：新增 wipe-preview/wipe-apply conformance 用例。
- `docs/contracts/sync-v2-api-v1.md`：更新第 10 条端点契约与「账本整块删除（manual wipe）」安全不变量（含 planId 域、白名单、符号链接拒删、wipe 后语义）。
- `docs/audits/agent-context-inventory.generated.md`：按 `node scripts/audit-agent-context.mjs` 重新生成（契约文档字节数变化导致盘点过期；仅该文档对应行变化）。
- 未改 `CHANGELOG.md`（界面队统一写一条）、`src/client/**`、`src/ui/**`、`src/routes/backup.ts`、`src/core/disk-usage.ts`、路由 path/计数与 `SYNC_V2_ROUTE_PATHS`；未 commit/push/暂存。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 先红（单元测试模块） | `node --test src/sync/v2/space-maintenance.test.ts` | FAIL：`SyntaxError: The requested module './space-maintenance.ts' does not provide an export named 'applySyncV2LedgerWipe'`，tests 1 / fail 1 |
| 先红（路由） | `node --test --test-name-pattern "wipe" src/routes/sync-v2.test.ts` | FAIL：tests 2 / pass 0 / fail 2（旧 handler 对未知 action 返回 400） |
| 先红（conformance） | `node --test tests/conformance/sync-v2-api.test.ts` | FAIL：tests 4 / pass 3 / fail 1（新 wipe conformance 用例失败） |
| 单元/路由/conformance 单独复跑 | `node --test src/sync/v2/space-maintenance.test.ts`；`node --test --test-name-pattern "wipe" src/routes/sync-v2.test.ts`；`node --test tests/conformance/sync-v2-api.test.ts` | PASS：8/8；2/2；4/4 |
| 相关回归合集 | `node --test src/sync/v2/space-maintenance.test.ts src/routes/sync-v2.test.ts tests/conformance/sync-v2-api.test.ts src/sync/v2/engine/version-catalog.test.ts src/sync/v2/engine/host-restore.test.ts src/sync/v2/state/ledger.test.ts src/sync/v2/state/base-blob-store.test.ts` | PASS：tests 89 / pass 89 / fail 0，duration_ms 1364 |
| typecheck | `npm run typecheck` | PASS（exit 0） |
| 一道门 | `npm run check:all` | 首次 exit 1：仅 `docs/audits/agent-context-inventory.generated.md 与磁盘不一致`；执行 `node scripts/audit-agent-context.mjs` 后重跑 exit 0（shape/arch/docs/css/layout/typecheck 全过；plans 44 个 OK、markdownlint 0 issues） |
| build | `TEMP=TMP=.tmp/buildtmp npm run build` | PASS（exit 0，1.84s） |
| 收尾 remote | `git remote -v` | fetch/push 均为 `https://github.com/xiajiajun516/dsh-config-manager.git` |
| 收尾工作区 | `git status --short` | 仅本任务改动（见 §1；`?? .archify/` 为既有他人未跟踪目录，未触碰）；暂存区为空 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 8 条单元测试中 preview 用例断言 planId 形状、totalBytes 与手工累加一致、ledger/base-blobs 树快照前后一致（零写入）；路由用例断言 `wipe-preview` 200 `{planId,totalBytes}` 且不占写门；阻塞路径（符号链接/非目录）返回 409 `cleanup-blocked` 不冒充 0 |
| AC2 | PASS | 路由用例断言 `wipe-apply` 写门 op 序列 `['sync-v2-ledger-wipe', ...]`；跨模式/过期 planId 409 `invalid-request` detail `plan-changed` 且零删除；不安全目标 409 `state-unreadable` detail `cleanup-blocked` 零删除；缺 planId/未知 action 400 且不进写门 |
| AC3 | PASS | 单元/路由/conformance 均断言成功返回 `{freedBytes}` 等于待删字节、两目录 readdir 为空、GET/inspectSpace 统计 0；baseline/tasks/conflicts/restore-tx/diff cache/sync-state 字节不变；空/不存在目录 apply 返回 `{freedBytes:0}` 且幂等、不创建目录 |
| AC4 | PASS | 单元用例：目标为符号链接（junction）时另一目标也零删除、链接目标文件保留；目标内条目为符号链接时同目标正常文件与另一目标均保留；仅白名单两目录被扫描/删除 |
| AC5 | PASS | planId 随盘面新增变化；旧 planId/垃圾 planId 409 零删除；cleanup planId → wipe 与 wipe planId → cleanup 双向 409 `plan-changed` 零删除 |
| AC6 | PASS | 既有 `src/routes/sync-v2.test.ts` 全部用例（含 GET/preview/apply 回归）通过；conformance 原 3 条用例保持通过；89 项相关测试全绿 |
| AC7 | PASS | 单元用例：wipe 后 `VersionCatalog.resolve` 由 `proven` 变 `absent`、`engine.listUndoTxs` 清空、`ledger.listCommittedTxIds` 空/`readRecords` null、`host-restore.restoreVersion` 结构化拒绝（断言 `version-record-invalid`/`version-not-retained`） |
| AC8 | PASS | 契约文档已更新；先红后绿已记录；typecheck/check:all/build 通过；`git remote -v` 正确、暂存区为空；`check:all` 内 `check-plans` 通过（44 个计划目录 OK） |

## 4 决策 / 偏差（Ruling）

- Ruling: wipe 删除 ledger 全部内容（含 `retention.json`）且不写新水位 — 用户口径为整块删，删除后按现有「无账本/无 blobs」语义返回 `absent` / `version-record-invalid`；若保留水位则 ledger 目录不再为空且会伪造「曾按保留期淘汰」 — 若后续希望手工擦除后旧版本统一报 `version-not-retained`，需另立需求（可在擦除时保留/写入专用水位）。
- Ruling: 运行中心标签未在 `src/ui/runs-view.ts` 登记 `sync-v2-ledger-wipe` — 现有 `sync-v2-ledger-cleanup` 同样未登记（未知 op 走通用兜底标签），且 `src/ui/**` 属界面队/本任务禁改范围 — 若运行中心出现未本地化标题，由界面队按需补 key。
- Ruling: 重新生成 `docs/audits/agent-context-inventory.generated.md` — 修改 `docs/contracts/sync-v2-api-v1.md` 后 `check:all` 的 `audit-agent-context --check` 报盘点过期，按脚本提示重生成，仅契约文档对应统计行变化 — 若不生成则 `check:all` 失败。
- Ruling: `wipe-preview` 遇不安全/不可读目标返回 409 `state-unreadable` detail `cleanup-blocked`（而非 200 带 0 字节或 blocked 字段） — 与任务口径「不可读/引擎失败按现有 ledger 信封/状态码，不拿 0 冒充」及 apply 的阻塞映射保持一致 — 若 UI 期望 preview 始终 200，需要另行约定字段（当前契约与界面接口约定为 409 cleanup-blocked）。

## 5 未验证 / 遗留

- 校验通过后、删除过程中的 OS 级 I/O 失败（如某文件被占用/权限拒绝）未做故障注入测试：代码逐项删除，错误原样上抛（路由按 `state-unreadable`/失败信封返回，不返回 200 假成功）；此时可能已有部分文件被删，再次 `wipe-preview` → `wipe-apply` 可幂等清尾，契约已注明。校验类失败（plan-changed/blocked/符号链接/非目录）已验证零删除。
- 未做真实 GUI/真机 E2E：本任务只交付宿主接口与 conformance/路由/单元测试；界面队接入后由集成阶段联合真机验证（勾选 `sync` + 账本行编排、wipe 后页面刷新等）。
- 本次 `check:all`/build 运行期间工作区仅含本任务改动；并行队落地后需在集成阶段重跑门禁与全量测试。
- 按禁止项未 commit/push/建 PR；暂存区为空，改动留在工作区。
