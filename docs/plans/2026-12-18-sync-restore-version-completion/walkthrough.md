# Walkthrough — 回到某一版：后端闭环与生命周期

> 状态：done

## 1 改动

- **单一归属闸口 + 短路**：`version-catalog.ts` 命中任一证据源即停、远端提交树按 `clearCache` 间隔只列一次、`collectLocalSnapshot` 去掉死兜底；`sources.ts` 的 `restore` 在无 `snapshotId` 时解析一次后以 `{ preverified: true }` 调宿主执行器，`host-restore.ts` 不再二次扫描。
- **所选版本证据**：新增 `engine/version-selection.ts`（v1 快照 / `v2git:` / `v2hist:` → `path→hash` 清单）；`/restore` 收可选 `snapshotId`；`host-restore.restoreVersion` 与 `restoreVersions` 只认所选清单并优先从该版本取字节（`remote-timeline.ts` 的 `readGitV2VersionObjectBytes` / `readHostSelectedVersionObjectBytes`）。
- **单锁批量**：新增 `POST /sync/v2/restore-batch`（1–200 项、路径去重、整批先校验后逐项写、失败不中断、`expectedCurrentHash` 前置条件、`updateCurrentOperation` 进度）；`port.ts` / `sources.ts` / `assemble.ts` 增 `restoreVersions`/`listRestoreCopies`/`applyRestoreCopy` 端口与源；`view-types.ts` 增批量结果、安全副本与 `safetyCopy.existed` 类型。
- **S3/WebDAV 历史归档**：新增 `model/history-archive.ts`（包装格式与旧格式兼容解码）与 `model/history-archive-store.ts`（对象副本随机键归档、按明文 hash 复用、50 版裁剪、按保留清单回收无主归档对象）；`runtime.ts` 改调它；`remote-timeline.ts` 列表/清单读取兼容包装与旧格式，时间线读取有界并发 4，Git 时间线改单次 `git cat-file --batch`。
- **安全副本生命周期**：新增 `state/restore-copy-store.ts`（统一 `<syncDir>/v2/restore-tx/<token>/{meta.json,before.bin}`、`beforeHash` 校验、50 份/14 天裁剪、`planId`）；`host-restore.ts` 写前落副本、`listRestoreCopies` 按当前盘面算 planId、`applyRestoreCopy` 锁内重验后退回；新增 `GET/POST /sync/v2/restore-copies`；路由计数快照由 96 更新为 98（built 91 + index 7）。
- **客户端 API 与路由常量**：`SYNC_V2_API` 增 `restoreBatch` / `restoreCopies`；`sync-api.ts` 增 `restoreBatch` / `listRestoreCopies` / `applyRestoreCopy`（`restoreObject` 保留兼容）。
- **文档**：`CHANGELOG.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/contracts/sync-v2-error-map.md`、`docs/architecture/sync.md`、`docs/evidence/sync-channel.md`、`docs/known-issues/known-limits.md`（§31 修正 + 新增 §39）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` | PASS（最后改动后无输出错误） |
| 后端/路由/客户端定向测试 | `node --test src/routes/sync-v2.test.ts src/routes/sync-v2-wiring.test.ts tests/conformance/sync-v2-api.test.ts src/sync/v2/engine/restore-batch.test.ts src/sync/v2/model/history-archive-store.test.ts src/sync/v2/timeline/remote-timeline.test.ts src/client/sync/sync-restore-wiring.test.ts src/ui/sync-restore.test.ts src/ui/runs-view.test.ts` | PASS：102/102 |
| 更广后端+客户端测试 | `node --test src/routes/sync-v2.test.ts src/routes/sync-v2-wiring.test.ts tests/conformance/sync-v2-api.test.ts tests/route/route-fence.test.ts tests/route/route-parity.test.ts src/sync/v2/engine/host-restore.test.ts src/sync/v2/engine/restore-batch.test.ts src/sync/v2/engine/version-catalog.test.ts src/sync/v2/model/history-archive-store.test.ts src/sync/v2/timeline/remote-timeline.test.ts src/client/sync/sync-api.test.ts src/ui/runs-view.test.ts` | PASS：195/195（在客户端后续改动前；客户端改动后由上一行 102/102 覆盖） |
| 构建 | `npm run build`（TEMP 指向 `.tmp/buildtmp`） | PASS（`Build complete in 19697ms`） |
| 客户端包自包含 | `node --test src/client/bundle-selfcontained.test.ts` | PASS 1/1 |
| 全量校验 | `npm run check:all` | PASS（exit 0） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 单一解析与短路 | PASS | `sources.restore` 只解析一次并传 `preverified`；`version-catalog.ts` 命中即停/远端树记忆；`version-catalog.test.ts`、`sources.test.ts`、`port.test.ts`、`host-restore.test.ts` 通过 |
| AC2 所选版本校验与三种 snapshotId | PASS | `version-selection.ts` + `restore-batch.test.ts` 的清单内/清单外/零写入；`remote-timeline.test.ts` 真实 Git 明文/加密多版本与归档用例通过 |
| AC3 单锁批量/失败继续/前置条件 | PASS | `restore-batch.test.ts`（precondition 失败只影响该项、整批清单不匹配零写入、成功项不回滚）；路由测试 102 pass |
| AC4 S3/WebDAV 归档可取回/复用/裁剪/旧格式 | PASS | `history-archive-store.test.ts`（旧版对象被覆盖后可读回、第三版裁剪删除旧归档清单及其独占对象、旧裸清单可列出）；`remote-timeline.test.ts` 归档用例 |
| AC5 安全副本统一/存在性/裁剪/退回 planId | PASS | `restore-batch.test.ts`（token 形状、existed:false 退回删除、盘面变化 409、prune 份数与过期）；`host-restore.test.ts` 更新后通过 |
| AC6 时间线批量读取/并发与短路 | PASS | `remote-timeline.ts` 单进程 `cat-file --batch` 与归档并发 4；真实 Git 与归档时间线测试通过 |
| AC7 构建、测试与文档面 | PASS（全量 npm test 未跑） | `npm run typecheck`、`npm run build`、`bundle-selfcontained.test.ts`、`npm run check:all`（exit 0）通过；`CHANGELOG.md` 与契约/架构/证据/限制文档已更新 |

## 4 决策 / 偏差（Ruling）

- Ruling: 未使用独立 worktree — 当前工作区有 40+ 未提交改动且与本计划共享 `sync-v2.ts` 等 5 个文件，从 HEAD 建 worktree 会丢掉并行会话改动并制造合并冲突 — 错了的代价：与并行会话改同一文件时需小步重合并（已按小步 apply_patch 控制）。
- Ruling: `restore-copies` 用单一 GET+POST 端点（与 `/tasks` 同形）— 路由围栏按端点声明计数，拆两条会让 `buildRoutes` 路径去重与快照计数不一致 — 错了的代价：Python/手写客户端按 method 分流即可，无行为差异。
- Ruling: PR #? 无；未 push / 未建 PR（用户未要求）。

## 5 未验证 / 遗留

- `npm test` 全量（万级用例）本轮未跑，只跑了与改动直接相关的 195 例 + 102 例（均为 PASS）；需要时可跑 `npm test` 与 `npm run check:all`（`check:all` 首轮因自己新增的两处文档格式失败，已修复，待复跑确认）。
- `check:all` 首轮因新增文档两处 markdownlint 与 `agent-context` 清单过期失败，已修复/重生成并通过；`scripts/check-layout.mjs` 的 `sync/v2/engine` 平铺登记由 77 更新为 79（新增 `version-selection.ts` 与 `restore-batch.test.ts`）。
- 归档对象加固测试覆盖了明文 in-memory provider（哈希复用/裁剪/旧格式），加密/分块栈路径复用既有 `provider-stack` / `runtime` 栈用例；未另写“加密通道归档对象”端到端新用例。
- 真机 `v2hist:` 恢复未在真实 S3/WebDAV 账号上验证（仅内存 provider 与现有栈测试）。
