# Walkthrough — Sync v2 基线归属修复

> 状态：done

## 1 改动

- **baseline schema v2 与 origin 指纹**：`src/sync/v2/engine/baseline-store.ts` 新增 `dcm-sync-baseline-v2`、`baselineOriginOf`/`baselineOriginFor`（Git：规范化 repoUrl + 生效分支 + objectsRoot；WebDAV：解析后 baseUrl；S3：endpoint/bucket/prefix；gist：gistId；只存哈希，不含凭据）、按 `(groupId, origin)` 的 `<groupId>.<originHash>.json` 存取、`readUnowned`（旧 v1 文件无 origin）、`baselineStatusOf(syncDir, origin)` 精确匹配（origin 文件存在→matched，否则旧 v1→unowned，否则 none）、`baselineOriginKey`/`originBaselinePath`/`legacyBaselinePath`；`collectBaselineKeepHashes` 扫描全部 origin 文件与 `archive/`。
- **origin-aware 消费**：`runtime.ts` 用 `baselineOriginFor` 绑定当前远端（Git 分支统一为「配置的 `git.branch` → 否则 `auto`」，与 work-identity 是否存在无关；WebDAV/S3 用解析后的实际位置）；`host-diff.ts` 的 diff source、`eol-conflict-repair.ts`（inspect/plan/apply 通过同一 `baselineOriginFor` 解析 `repoUrl`/`branch`/`objectsRoot`，读写当前 origin 文件；branch 取 sync-config 配置或 auto）均走 origin-aware store；`version-catalog.ts` 能读取 v2 origin 文件；Git repoUrl 经 `normalizeGitRepoUrl` 统一规范化（本机路径大小写/斜杠一致）。已删除 `baseline-compat`、空 repoUrl 替身及所有跨 origin 回退：无 origin 读取只读旧 v1 文件（不存在返回 null，不扫描其它 origin），origin 读取只读当前 origin 文件（不回退 v1/compat），无 origin 写入只写旧 v1 文件（不再产生可被 origin-aware 读取的兼容基线）。
- **B1 修复（origin 写入不碰旧无主基线）**：origin 定义的 `write()` 只写 `<groupId>.<originHash>.json`，绝不再改写 legacy `<group>.json`；旧 v1 文件字节保持原样，`collectBaselineKeepHashes` 继续保留其引用 hash，其它 origin 状态仍为 unowned。依赖旧镜像的既有测试已改为按 origin 读写。
- **B2 修复（unowned 执行门下沉）**：`runtime.ts` 的 `buildRequest` 在观测后、读取当前 origin baseline 时，若「当前 origin baseline 为 null + 远端缺失 v2 清单 + 本机存在旧 unowned baseline」则抛 `SyncTransportError`（code `baseline-unowned`、message `sync-v2:baseline-unowned: origin-unknown`），在任务执行前拒绝；`/sync/v2/run`、自动同步与直接 runtime 调用共用该门，零远端写入、不写 origin 基线、不动旧文件；reset 后 unowned 归档才允许推送。`/sync/v2/diff` 保留同判据的独立 failure 信封。
- **B3 修复（origin 分支跨会话稳定）**：所有入口的 Git origin 分支统一为「显式 `git.branch` → 否则 `auto`」，不再读取 work-identity/当前 HEAD 决定 origin；首轮无 identity 与后续有 identity 命中同一 origin 文件，不产生第二个 origin/冗余 changed 轮；namespace 的 `baseline` 与 runtime 一致。
- **unowned 与 R-01**：`/sync/v2/diff` 在「已配置通道 `baseline==='unowned'` 且 `initialized===false`」时返回标准 failure `{available:false, reason:'baseline-unowned', detail:'origin-unknown'}`（`SYNC_V2_UNAVAILABLE_REASONS` 正式加入 `baseline-unowned`，状态码 409）；unowned + 远端已有 v2 清单不拦截，按无 baseline 两方差异继续；同 origin 新 baseline 远端清单 missing 仍走 R-01 `remote-vanished`。
- **namespace view**：`SyncV2NamespaceView` 增加 `initialized: boolean` 与 `baseline: 'matched'|'none'|'unowned'`；Git 与 WebDAV/S3 分别按当前 origin 与远端 v2 清单存在性计算；unsupported/error 行 `initialized:false`。
- **reset API**：`src/sync/v2/namespace/{types.ts,api.ts}` 新增 `baseline-reset-preview`（只读返回 `{channel,status:'ready'|'blocked',blockedReason?,planId?}`；blockedReason：`no-legacy-baseline`/`remote-has-v2`/`baseline-corrupt`）与 `baseline-reset-apply`（planId 绑定 channel + 当前 origin + 旧 baseline 文件哈希 + 远端无 v2 清单；重算不符/盘面变化 `plan-changed`；仅对 ready 执行）；`routes/sync-v2.ts` 接入写门 `sync-v2-baseline-reset`，成功后把旧文件 rename 归档到 `v2/baseline/archive/`（不删除、不解析改写），远端零写入，并调用 `invalidateRuntime('baseline-reset')`。
- **界面配合（T4/AC4，界面队实现，界面审查 PASS）**：数据位置卡 `unified + initialized:false` 显示「统一 · 尚无 v2 数据」；仅 `unified + initialized:false + baseline==='unowned'` 显示旧基线提示与独立「重新开始…」流程（preview→确认→apply，blocked 只留关闭、409 自动重检且旧 planId 不再提交、取消清 busy、成功刷新）；`baseline-unowned` 与 `remote-vanished` 独立中英文文案；详见 `docs/plans/2026-12-23-sync-baseline-origin/ui-evidence.md`。
- **测试**：新增 `tests/sync-v2-baseline-origin.test.ts`（真实本地 bare 仓库）；`src/routes/sync-v2.test.ts` 新增 baseline 路由级用例；`src/ui/sync-v2/availability.ts` 增 `baseline-unowned`（界面队的 `v2-labels.ts`/`host-error.ts` 穷尽映射已对齐）。
- **文档**：`docs/contracts/sync-v2-api-v1.md` §12、`docs/architecture/sync.md` §19、`docs/evidence/sync-channel.md`、`CHANGELOG.md` Unreleased 中英条目（保留阶段 1/2 与界面队条目）、`docs/audits/agent-context-inventory.generated.md` 重生成。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 新增真实本地 bare 仓库测试 | `node --test tests/sync-v2-baseline-origin.test.ts` | tests 5 / pass 5 / fail 0，exit 0（origin 隔离/切回、unowned 判定、分支+objectsRoot origin 一致性、B1 origin 写入不改 legacy 且 GC 保留旧 hash、B3 work-identity 后 auto origin 仍 matched、v1-only reset preview→plan-changed→apply 归档/GC/远端零写入、`no-legacy-baseline`/`remote-has-v2`/`baseline-corrupt`） |
| 路由级 baseline 用例 | `node --test --test-name-pattern "baseline 归属" src/routes/sync-v2.test.ts` | tests 1 / pass 1 / fail 0，duration_ms 34706.51，exit 0（`/sync/v2/diff` 返回标准 failure `baseline-unowned`/`origin-unknown`；reset preview、陈旧 planId 409 plan-changed、写门 `sync-v2-baseline-reset` 两次、成功归档归档文件存在、`invalidateRuntime('baseline-reset')`、远端无 v2 清单、reset 后 view `baseline:none`） |
| baseline-store 既有测试 | `node --test src/sync/v2/engine/baseline-store.test.ts` | tests 7 / pass 7 / fail 0 |
| 既有 baseline 依赖回归（修复前红） | `node --test src/sync/v2/coordinator/coordinator-commit-cancel.test.ts src/sync/v2/engine/conflict-state-machine.test.ts src/sync/v2/engine/conflict-multi-device.test.ts src/sync/v2/engine/apply/unlanded-runtime.test.ts src/sync/v2/engine/version-catalog.test.ts src/sync/v2/engine/noop-round.test.ts src/sync/v2/engine/section-digest-projection.test.ts tests/sync-v2-redteam-fixes.test.ts` | 修复前 1 fail（`coordinator-commit-cancel` baseline 读取为 null）；修复无 origin 读取兼容后 `coordinator-commit-cancel.test.ts` 10/10，`conflict-partial-crash.test.ts` 5/5；相关回归见最终全量 |
| 多通道/API 回归 | `node --test src/sync/v2/namespace/multi-channel.test.ts src/sync/v2/namespace/api.test.ts` | tests 13 / pass 13 / fail 0，duration_ms 74331.58，exit 0 |
| eol + baseline-store | `node --test src/sync/v2/engine/baseline-store.test.ts src/sync/v2/engine/eol-conflict-repair.test.ts` | tests 11 / pass 11 / fail 0，duration_ms 44467.79，exit 0 |
| 界面审查证据（T4/AC4） | 见 `docs/plans/2026-12-23-sync-baseline-origin/ui-evidence.md` | 核心 8 文件 155/155、宽面 241/241、真实页面探针 13/13（pageerror=0）；界面审查 PASS（2 条非阻断建议） |
| typecheck | `npm run typecheck` | exit 0 |
| check-plans | `node scripts/check-plans.mjs` | OK（56 个计划目录），exit 0 |
| check:all | `npm run check:all` | exit 0（shape/arch/docs/css/layout/typecheck） |
| build | `TEMP=TMP=.tmp/buildtmp npm run build` | exit 0，Build complete in 9222ms（B1–B3 返工后复跑 1786ms，exit 0） |
| bundle 自检 | `node --test src/client/bundle-selfcontained.test.ts`（build 后） | exit 0，fail 0，duration_ms 1978.42（B1–B3 返工后复跑 706.15ms，exit 0） |
| 全量测试（第一次复跑） | `npm test`（系统 TEMP） | exit 1：tests 9654 / pass 9649 / fail 1 / skipped 4，duration_ms 554953.62。唯一失败为 `src/sync/v2/providers/git-committed-tree.test.ts` 的 S-08（临时目录清理时 Windows `EBUSY`，与 baseline 无关）；单文件复跑 2/2 pass，exit 0 |
| 全量测试（第二次复跑） | `npm test`（系统 TEMP） | **exit 0，tests 9654 / pass 9650 / fail 0 / skipped 4，duration_ms 568993.75（约 569.0s）**；随后在路由测试补充「unowned + 远端已有 v2 不返回 baseline-unowned」断言（单文件 1/1 pass），再跑一次全量确认最终测试集 |
| 全量测试（最终复跑） | `npm test`（系统 TEMP） | **exit 0，tests 9654 / pass 9650 / fail 0 / skipped 4，duration_ms 537168.04（约 537.2s）**（交审前移除 fallback/eol origin 修补前；本次最小修补后未重跑全量，相关回归 116/116 见上，全量由同步审查独立复跑） |
| 交审前最小修补回归 | `node --test`（baseline-store、eol-conflict-repair、tests/sync-v2-baseline-origin、crash-cuts、dual-process-lock、audit-probes、state-lock、coordinator-commit-cancel、conflict-multi-device/partial-crash/state-machine、runtime、version-catalog、unlanded-runtime、noop-round、section-digest-projection） | tests 116 / pass 116 / fail 0，duration_ms 54983.98，exit 0（移除 fallback 后；含 origin A 不被 origin B/无 origin 读取、eol 写读当前 origin、切回原 origin 可读、crash-cut4/recover） |
| 复审 FAIL 返工回归（B1–B3） | `node --test`（同上 16 文件，另含 B1 legacy 原样保留/GC、B2 runtime 执行门、B3 work-identity 后 auto origin 一致用例） | tests 118 / pass 118 / fail 0，duration_ms 54962.70，exit 0 |
| 路由/conformance/route 回归 | `node --test src/routes/sync-v2.test.ts tests/conformance/sync-v2-api.test.ts tests/route/route-fence.test.ts tests/route/route-parity.test.ts` | tests 72 / pass 72 / fail 0，duration_ms 45338.83，exit 0 |
| 多通道/云端/host-diff 回归 | `node --test src/sync/v2/namespace/{multi-channel,api,cloud-auth,branch-wiring}.test.ts src/sync/v2/engine/host-diff.test.ts` | tests 36 / pass 36 / fail 0，duration_ms 65721.19，exit 0 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS（B1/B3 返工后） | `tests/sync-v2-baseline-origin.test.ts`：origin 写入后 legacy 无主文件逐字节不变、GC 仍保留旧 hash、其它 origin 仍 unowned；按 `(group, origin)` 隔离、切回原 origin 仍读到、不同分支/objectsRoot 产生不同 origin；work-identity 建立后 auto origin 仍命中同一 baseline；repoUrl 经 `normalizeGitRepoUrl` 统一；runtime/host-diff/namespace/eol/reset 共用 `baselineOriginFor`；同 origin R-01 既有 `remote-vanished` 语义与测试保持；GC 扫描所有 origin 与 archive |
| AC2 | PASS（B1/B2/B3 返工后） | `readUnowned`/`baselineStatusOf` 精确区分 matched/none/unowned；旧 v1 不参与当前 origin 读取、**不被 origin 写入覆盖/删除**；`/sync/v2/diff` 在 unowned+未初始化返回标准 failure `baseline-unowned`/`origin-unknown`（409，非 state-unreadable）；runtime 执行门对 `/sync/v2/run`、自动同步与直接 runtime 统一拒绝 unowned+v1-only（零远端写入/零 origin baseline/旧文件不变），reset 后才允许推送；unowned+远端有 v2 不拦截（路由断言不返回 baseline-unowned）；损坏旧基线报 `baseline-corrupt` 而非 unowned；namespace view `initialized`/`baseline` 真实反映 |
| AC3 | PASS | reset preview 只读（真实 bare 仓库 ready/blocked 分支测试）；apply 写门内重算 planId，陈旧 planId 409 `plan-changed`；仅 unowned+远端无 v2 可执行；成功归档保留（archive 存在、内容一致）、GC 保留归档引用、远端零写入（bare `main` 无 `objects/manifest.json`）、`invalidateRuntime('baseline-reset')` 被调用（路由测试） |
| AC4 | PASS | 界面审查独立复核 PASS（`ui-evidence.md`）：未初始化徽标/旧基线入口/独立重置流程/`remote-vanished` 与 `baseline-unowned` 文案；核心 155/155、宽面 241/241、真实页面探针 13/13 |
| AC5 | PASS | 相关测试与真实 bare 仓库/路由测试通过；`typecheck`/`check-plans`/`check:all`/`build`/`bundle` 通过；最终全量 `npm test` exit 0（9656/9652/0/4，624.3s）；文档/CHANGELOG/审计盘点已更新；界面审查与同步审查最终复核均 PASS；工作区未 commit/push/暂存 |

## 4 决策 / 偏差（Ruling）

- Ruling: runtime/host-diff/namespace/eol/reset 统一用 `baselineOriginFor`；Git origin 的分支统一取「显式 `git.branch` → 否则 `auto`」（B3），不再用 work-identity/当前 HEAD 决定 origin；repoUrl 统一 `normalizeGitRepoUrl`；不存任何 URL/凭据明文，只存哈希。
- Ruling: 旧 v1 baseline 是 unowned，不作为当前 origin 的 fallback，且 origin 写入绝不触碰它；已删除 `v2/baseline-compat/`、空 repoUrl 替身与跨 origin 回退，无 origin 读写只作用于旧 v1 文件（不跨 origin），生产路径均显式传 origin；eol 通过同一 `baselineOriginFor` 解析当前 origin，version-catalog 读取 v2 origin 文件。
- Ruling（B3）：Git origin 的分支统一取「显式 `git.branch` → 否则 `auto`」，不再用 work-identity/当前 HEAD 参与 origin（避免首轮 `auto`→后续实际分支漂移）；repoUrl 统一 `normalizeGitRepoUrl` 规范化。
- Ruling（B2）：unowned 守卫放在 runtime `buildRequest`（任务执行前、观测后），diff 路由保留同一判据的 failure 信封；`/sync/v2/run` 与自动同步均经过该门。
- Ruling: `/sync/v2/diff` 的 `baseline-unowned` 走 `SYNC_V2_UNAVAILABLE_REASONS` 与标准 failure 信封（409，detail `origin-unknown`），界面队补 `v2-labels.ts`/`host-error.ts` 穷尽映射；不手写 JSON。
- Ruling: reset apply 只归档（rename）旧 baseline 文件，不删除、不改写、不触远端；planId 绑定 channel + origin + 旧文件哈希 + 远端无 v2 清单。

## 5 未验证 / 遗留

- 真实 WebDAV/S3/Git 远程服务上的多通道探测与 baseline 归属/重置未真机验证；由真实本地 bare Git 仓库、内存假 provider 与本地 Basic Auth 假服务覆盖。
- unowned + 远端已有 v2 清单的「两方差异继续」已由实现路径保证（runtime/diff 只读当前 origin，无 origin 基线即无 baseline 计算），未有独立真实 diff 的专门断言；路由拦截条件已避免误拦。
- 界面两条非阻断建议（`SyncBaselineResetDialog` 说明重复、`data-ns-reset` 未透传）留后续；真实后端下的重置页 end-to-end 由界面审查用路由 mock 覆盖。
- 无跨 origin fallback、无 `baseline-compat`、无空 repoUrl 替身；旧测试全部显式按 origin 读写（eol/conflict/coordinator/runtime/crash-cut 已更新）。
