# Sync v2 基线归属修复（implementation plan）

**Goal:** 让 v2 baseline 只对创建它的远端目标生效；档案拆分遗留的无主基线不再误用或误拦；同一目标的 R-01 保护保持；纯 v1 远端可经显式确认后安全开始 v2。

**依据：** 用户 2026-12-23 需求（第一性原理口径：baseline 归属远端目标、无主不猜、显式重置、远端零改动）；`AGENTS.md`、`docs/architecture/sync-rules.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/architecture/sync.md`。时间目标：任务开始后 20 分钟内交付。

## 0 已核实事实

- `src/sync/v2/engine/baseline-store.ts`：`dcm-sync-baseline-v1` 只存 `schema/groupId/savedAt/manifest`，无远端身份；文件为 `<syncDir>/v2/baseline/<groupId>.json`；`read(groupId)` 只按 group 查找。
- `src/sync/v2/engine/port.ts` `gatedPreview()` 用 baseline + 当前远端观测过 `evaluateRemoteSafety()`；远端 missing 且 baseline 对象数 >0 时抛 `remote-vanished`（R-01）。`src/routes/sync-v2.ts` 把非白名单错误映射为 `state-unreadable`，客户端 `src/client/sync/v2/v2-labels.ts` 不认识该 detail，显示「本机同步状态读不出来（未识别的读取失败：remote-vanished）」。
- `src/sync/sync-scope.ts`：`web` 是默认档案，使用历史根 `<dataDir>/sync`；`desktop` 使用 `<dataDir>/sync-profiles/desktop`。档案拆分前 desktop 与 web 共用历史根，旧 desktop 写入的 `v2/baseline/default.json` 留在原处，现在会被 web 读取；baseline 本身无归属标记。
- 现场（2026-12-23）：远端 `sync-test` 的 `main` 只有 v1 `dsh备份/latest`、`dsh备份/snapshots`，没有 `dsh备份/objects/manifest.json`；本机 web 作用域存在旧 v2 baseline，推送预览因此 R-01 拒绝。
- `src/sync/v2/engine/runtime.ts` 与 `host-diff.ts` 已有 provider/位置身份串（kind + endpoint/prefix + 加密模式），但未用于 baseline；runtime/diff/eol/version-catalog 均按 group 读写 baseline。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | baseline schema 升 v2，增加 `origin`：由 channel + 解析后的远端位置稳定指纹（Git：规范化仓库地址 + 生效分支 + objectsRoot；WebDAV：解析后的 baseUrl + 集合；S3：endpoint/bucket/prefix）计算，不含凭据；按 `(groupId, origin)` 存取，不覆盖其他 origin 的 baseline | baseline 是「与某远端达成过一致」的证词，必须绑定远端身份；切换仓库/分支/子目录/通道不能继承或覆盖 |
| 2 | 无 origin 的 v1 baseline 视为 unowned：不用于当前 origin 的 diff/R-01；不自动删除、不自动绑定。远端无 v2 清单时返回独立结构化失败 `baseline-unowned`（不落 `state-unreadable`）；远端已有 v2 清单时不阻塞，按无 baseline 两方差异继续 | 无主基线无法证明归属，猜归属会误拦 v1-only 目标或漏掉同目标被清空；显式处置才安全 |
| 3 | 提供显式重置：`POST /sync/v2/namespace` 新增 `baseline-reset-preview` / `baseline-reset-apply`（`channel` 缺省活动通道；planId 绑定当前 origin、旧 baseline 文件身份与「远端无 v2 清单」）；preview 返回 `{channel,status:'ready'\|'blocked',blockedReason?,planId?}`（blockedReason：`no-legacy-baseline`/`remote-has-v2`/`baseline-corrupt`）；apply 在写门 `sync-v2-baseline-reset` 内重算，旧文件改名归档到 `v2/baseline/archive/`（不删除），远端零改动，成功后 `invalidateRuntime('baseline-reset')`；apply 的盘面/文件变化一律 409 `invalid-request` detail `plan-changed` | 让「只有 v1 的远端开始 v2」有安全出口；保留旧文件与 base-blobs，同目标远端被清空时仍走 R-01 而不自动重置 |
| 4 | 同 origin 下远端 v2 清单 missing 且 baseline 非空仍按 R-01 `remote-vanished` 拒绝；新 baseline 只在成功同步后写入 | 保持原有安全不变量，不因修归属而放宽 |
| 5 | 界面配合：`/sync/v2/diff` 的 `baseline-unowned` 显示明确说明与「重新开始（仅重置本机旧基线，远端不动）」；`remote-vanished` 独立文案；数据位置卡对 `unified` 且 `initialized=false` 显示「统一 · 尚无 v2 数据」；view 增 `initialized:boolean` 与 `baseline:'matched'\|'none'\|'unowned'`（仅 `initialized=false && baseline='unowned'` 时提供重置入口） | 用户需看懂真实状态并安全恢复；沿用现有组件，不新造视觉系统 |

## 2 改动面

- `src/sync/v2/engine/baseline-store.ts`：schema v2、origin、按 (group, origin) 存取、unowned 识别、归档、GC 保留所有 baseline/archive 引用。
- `src/sync/v2/engine/{runtime.ts,local-diff-deps.ts,host-diff.ts,diff-source.ts,eol-conflict-repair.ts,version-catalog.ts,port.ts}` 及相关类型：解析并传入当前 origin；只读取当前 origin 的 baseline；unowned 的远端清单缺失走独立错误。
- `src/sync/v2/namespace/{api.ts,types.ts}`、`src/routes/sync-v2.ts`：namespace view 增加 `initialized`（远端 v2 清单是否存在）与 `baseline`（`matched`/`none`/`unowned`）；`/sync/v2/diff` 失败 reason 新增 `baseline-unowned`（加入 `SYNC_V2_UNAVAILABLE_REASONS` 与 error-map 文档，不落 `state-unreadable`）；新增 baseline-reset preview/apply 动作；写门与 runtime 失效。
- `src/client/sync/**`：`baseline-unowned` / `remote-vanished` 文案与重置确认流程；数据位置卡未初始化提示；客户端 API 与测试。
- 文档面：`docs/contracts/sync-v2-api-v1.md`、`docs/architecture/sync.md`、`docs/evidence/sync-channel.md`、`CHANGELOG.md`（Unreleased 中英）、`docs/audits/agent-context-inventory.generated.md`（按脚本重生成）、本计划三件套。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 新 baseline 带 origin 且按 (group, origin) 存取；换仓库/分支/子目录/通道后不继承其他 origin 的 baseline；切回原 origin 仍能读到；同 origin 远端清单 missing + baseline 非空仍 R-01 拒绝 |
| AC2 | 无 origin 的旧 baseline 不参与当前 origin 的 diff/R-01，不自动删除；远端无 v2 清单时 `/sync/v2/diff` 返回独立 `baseline-unowned`（不再显示为「本机状态读不出」），远端有 v2 清单时按无 baseline 继续两方差异；GET namespace view 的 `initialized`/`baseline` 如实反映 |
| AC3 | baseline-reset preview 只读；apply 在写门内重算，planId 不符 409 `plan-changed`；仅在旧 unowned baseline 存在且远端无 v2 清单时允许；成功后旧文件归档保留、远端零写入、runtime 失效；纯 v1 远端随后首次推送在 `dsh备份/objects/` 写入 v2 清单且 v1 的 `latest/`、`snapshots/` 不变 |
| AC4 | 界面在 `baseline-unowned` 显示说明并可走 preview→确认→apply（`initialized=false && baseline='unowned'` 时提供入口）；`remote-vanished` 不再显示为「本机同步状态读不出来」；数据位置卡对无 v2 清单的 unified 目标显示「统一 · 尚无 v2 数据」；不泄漏路径/凭据/被拒 URL |
| AC5 | 新增行为/边界测试覆盖；`npm run typecheck`、`check:all`、`check-plans`、build、bundle 自检通过；同步审查与界面审查独立复核 PASS；文档/CHANGELOG 同步；工作区未 commit/push/暂存 |

## 4 边界 / 风险

- 旧 baseline 文件缺失 origin 时无法证明归属；不得用时间戳/文件名猜测归属。
- baseline 损坏仍按 `baseline-corrupt` 上抛，不降级成无 baseline；unowned 与 corrupt 必须可区分。
- GC 必须把归档/其他 origin 的 baseline 引用纳入保留集合，避免清理 base-blobs 后旧历史不可读。
- 远端 v2 清单存在但与 unowned baseline 不同的场景不自动绑定，按无 baseline 两方差异处理；不得自动覆盖远端。
- 真实远端 Git/WebDAV/S3 服务不可用；以真实本地 bare Git 仓库（v1-only 远端）与假 provider 覆盖。
- 20 分钟时限下优先保证 AC1–AC3 与 AC5 的核心验证；若全量测试耗时超过时限，先交相关回归与独立审查结论并如实标注全量未完成，不得谎报。

## 5 非目标

- 不自动把 unowned baseline 绑定到当前 origin，也不自动删除旧 baseline。
- 不迁移档案拆分前遗留的其他 v2 共享状态（workdir、ledger、conflicts、base-blobs 等）——另做只读审计；本轮只保证 baseline 归属与安全处置。
- 不改变 v1 同步、远端数据、其他通道/页面行为；不重做界面视觉。
