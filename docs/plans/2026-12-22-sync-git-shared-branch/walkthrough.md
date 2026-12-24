# Walkthrough — Git 通道 Sync v2 单分支共存与旧分支迁移（阶段 1）

> 状态：done

## 1 改动

- **T1 `git.branch` 与 schema v5**：`src/sync/sync-config.ts` 新增 `GitConfig.branch?`、`normalizeGitBranch()`、`SYNC_CONFIG_SCHEMA_VERSION=5`、支持版本 `1–5`，v1/v2 git 解析显式搬运 branch（非法持久化值按未设置丢弃）；`src/routes/route-support.ts` 的 `parseSyncBody` 接受 flat `branch` 并在非法时抛 `sync.git.branchInvalid`（不回显裸值）；`src/routes/sync.ts` 的 `/sync/status` 回显 `branch`；`src/core/messages.ts` 追加 zh/en 文案键。
- **T2 自动分支解析**：新增 `src/sync/v2/namespace/git.ts` 的 `resolveGitV2Namespace()`：显式 `git.branch` → 默认分支（`ls-remote --symref` 或唯一 head）已有 `<objectsRoot>/manifest.json` → 本机 identity 旧分支 / `dsh-sync-v2` 含 v2 对象 → 默认分支；空远端取本地默认分支；无 HEAD symref 多 head 又无旧 v2 报 `git-default-branch-unknown`；探测失败向上抛错不猜。探测 fetch 用临时 ref + `--filter=blob:none --depth=1`，失败回落全量 fetch，结束清理临时 ref。
- **T3 单分支共存**：`src/sync/v2/providers/git-provider.ts` 自动模式调用解析器，`host-diff.ts` 不再传 `dsh-sync-v2` 而是传 `config.git.branch`（未配置时由 provider 自动解析）；非空远端按解析结果 fetch+checkout 目标分支并保留 v1 全树，空远端才建初始分支；`probeRemoteTip` 支持自动分支（自动解析一律在临时仓库进行，不碰同步 workdir 的 refs/HEAD）；`git-connect-errors.test.ts` 等旧断言按新语义更新；`decrypt-only.test.ts` / `integrity-gate.test.ts` 的真实 Git 用例改为读取实际写入分支而不是写死 `dsh-sync-v2`。
- **T4 并发恢复与分叉自愈**：`git-provider.ts` 的 `push()` 捕获 `git-non-fast-forward` 后 fetch 远端：远端只改 `objectsRoot` 之外（v1 并发）时合并并重试一次；远端改了 `objectsRoot` 或重试仍失败时 managed workdir `reset --hard` 到远端 pin + `clean -fd -- objectsRoot` 并抛原错误，非 managed 不清理；`reconcileToPinLocked` 对 managed 分叉自愈并发 `diverged` notice；`GitWorkdirNotice` 新增 `diverged` / `non-fast-forward` reason；`rollbackObjectCommitLocked` 在 push 已自愈时跳过二次 reset。
- **T5 稀疏/部分克隆**：managed v2 workdir 初始化/拉取设置 `sparse-checkout init --cone` + `set --cone <objectsRoot>`，fetch 优先 `--filter=blob:none` 失败回落全量；工作树只落地 `objectsRoot`，HEAD 树保留 v1+v2 全树。
- **T6 入口接线**：`remote-timeline.ts` 的 `listGitV2Timeline` / `readGitV2ObjectBytes` 与宿主封装自动解析有效分支（探测失败退回 identity/当前 HEAD）；`v2-workdir.ts` 自动解析有效分支并修正 `ls-remote` 不被追加 `--no-progress`；`index.ts` 的 `makeV2GitWorkDir` 读取配置 branch；`host-diff.ts` git identity 纳入 configured branch；`probeRemoteTip` 走有效分支。
- **T7 命名空间 API 与迁移**：新增 `src/sync/v2/namespace/types.ts`、`api.ts`（`readSyncV2Namespace` / `previewSyncV2NamespaceMigration` / `applySyncV2NamespaceMigration`）；`routes/sync-v2.ts` 新增 `GET/POST /api/dsh-config-manager/sync/v2/namespace`（`migrate-preview` 只读、`migrate-apply` 过 `withMutationGate('sync-v2-namespace-migrate')`；plan-changed/migration-blocked/400 映射）；`SyncV2RunHost` 新增 `invalidateRuntime(reason)`，迁移成功后调用；`SYNC_V2_ROUTE_PATHS`、route-fence/parity 计数与相关注释同步为 15 条 / 100 条 / 93 条；conformance 增加 namespace 契约并允许客户端 `SYNC_V2_API` 为宿主路径子集（客户端接线归界面队）。
- **T8 v1 sparse 收窄**：`src/sync/git/git-transport.ts` 的 `syncDirs()` 去掉 `objects`（保留四目录与 subdir 前缀），`ADOPT_ROOT_ALLOW` 仍含 `objects`；测试更新 sparse 期望并新增「含 objects 远端 adopt 仍接受」用例。
- **T9 文档**：更新 `docs/architecture/sync-rules.md`、`docs/architecture/sync.md`（§16）、`docs/contracts/sync-v2-api-v1.md`（端点 11 与安全不变量）、`docs/contracts/sync-channel-v1.md`（§1.2 兼容门槛/`git.branch`）、`docs/known-issues/known-limits.md`（§40）、`docs/evidence/sync-channel.md`、`CHANGELOG.md`（Unreleased › Changed 中英双语）；按脚本重生成 `docs/audits/agent-context-inventory.generated.md`；`scripts/check-layout.mjs` 登记 `sync/v2/providers` 44→46。
- **首轮全量失败修复（T9 收尾）**：① `integrity-gate.test.ts` 与 `decrypt-only.test.ts` 的真实 Git 用例写死 `dsh-sync-v2`，改为读取实际写入的远端分支（安全断言未放宽）；② `src/index.ts` 行数越过 2669 棘轮 1 行，把 `makeV2GitWorkDir` 的 branch 读取压回单行并保持 `syncWorkDir.rebuild` 一行委托；③ `tests/sync/workdir-rebuild-busy.test.ts` 的 `rebuild: (` 结构守卫因多行 `async` 块失败，改回一行委托（`readFullSyncConfig(...).then((full) => rebuildWorkdirChecked(...))`）。
- **审查 FAIL 返工（B1/B2 与计划缺口）**：
  - B1：`resolveGitV2Namespace` 的自动探测（含 `--depth=1` manifest 检查）一律改在独立临时仓库执行——`GitProvider.resolveBranchLocked`、`remote-timeline.resolveTimelineBranch`、`V2GitWorkDir.resolveEffectiveBranchLocked` 均创建临时仓库并清理；`namespace/api.ts` 的 `withProbeDir` 对 GET/preview 始终用临时目录，不再复用共享/非 managed workdir；`computeMigration` 始终在临时仓库解析，apply 先比对 planId 后才创建 workdir，并在 fetch 后复核两分支 tip（变化即 `plan-changed`）。
  - B2：`/sync/v2/namespace` 的 GET/POST 非契约异常统一走既有 `failure(reasonFromError(error))` 信封（`safeFailureDetail` 不含原始 stderr/路径）；显式 `git.branch` 时视图/preview 不再依赖默认分支解析（返回 `branch-explicit` blocked）；自动模式无 HEAD symref 多 head 且无旧 v2 时 GET 返回 `mode:'unsupported', reason:'default-branch-unknown'`、preview 返回 `blocked/default-branch-unknown`。
  - 缺口：`host-diff` git `providerIdentity` 纳入本机有效分支（配置 branch → work-identity → 当前 HEAD → auto，不触网）；`parseSyncBody` 非字符串 `branch` 按非法 400 处理；`legacy.present` 仅在旧分支含 v2 manifest 时显示；`v2-workdir.test.ts` 补自动模式 rebuild 用例。
- **未改**：`src/client/**`、`src/ui/**`、`src/core/disk-*`、`src/adapters/**`、`.archify/`、全局 `~/.dsh/AGENTS.md`；未 commit/push/暂存。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| T1 先红/后绿 | `node --test src/sync/sync-config.test.ts src/index.sync.test.ts src/routes/sync.test.ts` | 修复前新增断言失败（缺 `normalizeGitBranch`/branch 字段/状态回显）；修复后 tests 89 / pass 89 / fail 0 / exit 0 |
| T2 先红/后绿 | `node --test src/sync/v2/namespace/git.test.ts` | 修复前模块缺失（fail 1）；修复后 tests 9 / pass 9 / fail 0（含「仅 dsh-sync-v2 且含 v2 对象 → legacy」）；与 api.test.ts 合并 12/12 pass，duration_ms 46966.53 |
| T3 provider | `node --test src/sync/v2/providers/git-shared-branch.test.ts`（T3 4 条） | tests 4 / pass 4 / fail 0，duration_ms 29524.74；既有 `git-provider.test.ts` 15/15 pass |
| T4 恢复 | `node --test src/sync/v2/providers/git-shared-branch-recovery.test.ts` | 修复前 4 条失败；修复后 tests 4 / pass 4 / fail 0，duration_ms 40205.27 |
| T5 稀疏 | `node --test --test-name-pattern "T5" src/sync/v2/providers/git-shared-branch.test.ts` | 修复前工作树落地 v1 文件；修复后 tests 2 / pass 2 / fail 0，duration_ms 16261.17 |
| T6 接线 | `node --test src/sync/v2/namespace/branch-wiring.test.ts` | tests 3 / pass 3 / fail 0，duration_ms 10529.22 |
| T7 API | `node --test src/sync/v2/namespace/api.test.ts` | tests 3 / pass 3 / fail 0，duration_ms 42356.11 |
| T7 路由 | `node --test --test-name-pattern "sync/v2/namespace" src/routes/sync-v2.test.ts` | tests 1 / pass 1 / fail 0，duration_ms 16745.69（写门 op 与 runtime 失效断言通过） |
| T7 conformance | `node --test tests/conformance/sync-v2-api.test.ts` | tests 5 / pass 5 / fail 0，duration_ms 18104.72 |
| T8 sparse/adopt | `node --test --test-name-pattern "issue #122：首次 clone\|阶段1 T8" src/sync/git/git-transport.test.ts` | tests 2 / pass 2 / fail 0，duration_ms 8152.29 |
| 路由围栏/计数 | `node --test tests/route/route-fence.test.ts tests/route/route-parity.test.ts` | tests 13 / pass 13 / fail 0，duration_ms 948.62 |
| 相关回归合集 | 19 个文件（sync-config、index.sync、routes sync、namespace 三个、git-shared-branch 两个、git-provider、git-connect-errors、git-workdir-recovery、host-diff、remote-timeline、remote-probe、v2-workdir、routes/sync-v2、conformance、route-fence、route-parity） | 首轮 190 tests / 188 pass / 2 fail（旧断言与新语义不符：route 计数、remote-probe 空 workdir 自动探测）；两处断言修正后各单文件复跑通过，最终由全量 `npm test` 覆盖通过（未再单独复跑该 19 文件合集） |
| typecheck | `npm run typecheck` | PASS（exit 0） |
| check:docs | `npm run check:docs` | 首次仅因 `docs/audits/agent-context-inventory.generated.md` 过期失败；按脚本 `node scripts/audit-agent-context.mjs` 重生成后复验通过（exit 0） |
| check:all | `npm run check:all` | 首次 `check:layout` 报 `src/sync/v2/providers` 46（登记 44，+2）；登记 44→46 后复跑 exit 0 |
| build | `TEMP=TMP=.tmp/buildtmp npm run build`（仅 build 覆盖 TEMP/TMP） | PASS（exit 0，2255ms） |
| client bundle 自检 | `node --test src/client/bundle-selfcontained.test.ts`（build 后） | tests 1 / pass 1 / fail 0，duration_ms 718.28 |
| 首轮全量失败修复验证 | `node --test src/sync/v2/engine/decrypt-only.test.ts src/sync/v2/engine/integrity-gate.test.ts tests/file-size-ratchet.test.ts tests/sync/workdir-rebuild-busy.test.ts` | tests 19 / pass 19 / fail 0，duration_ms 45599.12（真实 Git 用例改读实际分支；index.ts 行数压回上限内并保持 rebuild 一行委托） |
| B1/B2 返工回归 | `node --test src/sync/v2/namespace/git.test.ts src/sync/v2/namespace/api.test.ts src/sync/v2/namespace/branch-wiring.test.ts src/sync/v2/providers/git-shared-branch.test.ts src/sync/v2/providers/git-shared-branch-recovery.test.ts src/routes/sync-v2.test.ts src/index.sync.test.ts src/sync/workdir/v2-workdir.test.ts src/sync/v2/engine/host-diff.test.ts` | tests 128 / pass 128 / fail 0，duration_ms 75810.92（含 B1 多版本 timeline/旧字节恢复/无 shallow、非 managed 历史不变；B2 失败信封/显式分支多 head/自动 default-branch-unknown；决策 13 identity；自动 rebuild） |
| 其余相关回归 | `node --test src/sync/sync-config.test.ts src/routes/sync.test.ts tests/conformance/sync-v2-api.test.ts tests/route/route-fence.test.ts tests/route/route-parity.test.ts src/sync/v2/providers/git-provider.test.ts src/sync/v2/providers/git-connect-errors.test.ts src/sync/v2/timeline/remote-timeline.test.ts src/sync/v2/coordinator/remote-probe.test.ts src/sync/git/git-transport.test.ts src/sync/v2/engine/integrity-gate.test.ts src/sync/v2/engine/decrypt-only.test.ts tests/file-size-ratchet.test.ts tests/sync/workdir-rebuild-busy.test.ts` | tests 220 / pass 220 / fail 0，duration_ms 212759.79 |
| 全量测试（返工后最终） | `npm test`（系统 TEMP） | PASS：tests 9573 / pass 9569 / fail 0 / skipped 4，duration_ms 462888.12（约 462.9s），exit 0 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | T1 测试 89/89：branch round-trip、v4 可读、写盘 v5、空白不落字段、非法分支名 400 且不回显、`/sync/status` 回显 branch |
| AC2 | PASS | `namespace/git.test.ts` 8 条真实 bare 仓库矩阵：空远端、v1-only、默认有 v2、legacy、identity 优先、无 symref 多 head 报错、单 head、显式分支、探测失败；`remote-probe.test.ts` 5/5 |
| AC3 | PASS | `git-shared-branch.test.ts` T3：v1-only connect 成功选 main，push 后 main 同时有 snapshots/blobs 与 objects 且 v1 字节不变；#225 场景不再 branch-missing |
| AC4 | PASS | `namespace/api.test.ts` 3/3：legacy 视图、preview planId、apply 合入默认分支并保留旧分支、幂等 already-unified、plan-changed、显式 branch blocked、目标已有不同 v2 清单 blocked；路由测试确认写门 op 与 invalidateRuntime |
| AC5 | PASS | `git-shared-branch-recovery.test.ts` 5/5（含 B1：非 managed 自动探测失败后历史提交数不变、无 `.git/shallow`）：v1 并发 push 合并重试成功、v2 objectsRoot 并发不覆盖且 managed workdir 重置、非 managed 保持失败且不被改动、reconcile 分叉自愈并 notice；`git-connect-errors.test.ts` 9/9 按新语义通过 |
| AC6 | PASS | T5 2/2：managed workdir 工作树无 v1 snapshots/blobs、HEAD 树完整、push 保留 v1；filter 拒绝回落全量仍可读写推送；既有 git-provider 15/15 |
| AC7 | PASS | `branch-wiring.test.ts` 4/4：自动模式 3 个 v2 版本全部列出、旧版对象字节可恢复，timeline/GET 后 workdir 无 `.git/shallow` 且 `rev-list --count` 不变；显式/自动时间线、V2GitWorkDir 自动 inspect 通过；`git-shared-branch.test.ts` B1 用例确认 managed connect 后无 shallow、4 个提交历史不变；`host-diff.test.ts` 确认 providerIdentity 纳入 work-identity 有效分支；`remote-timeline`/`remote-probe` 回归通过 |
| AC8 | PASS | T8 2/2：clone sparse 面为 `snapshots snapshots-encrypted blobs latest`；adopt 接受含 objects 的远端；`git-transport.test.ts` 全文件见收尾回归 |
| AC9 | PASS | `routes/sync-v2.test.ts` 15 条 exact 路由对位，并覆盖探测失败走既有 failure 信封、不回显绝对路径/stderr；`api.test.ts` 覆盖显式 `git.branch` 多 head 无 symref 返回视图/preview blocked、自动模式返回 `default-branch-unknown`、陈旧 planId 不创建 workdir、旧分支无 v2 数据不显示 legacy；`route-fence`/`route-parity` 13/13（100 条 / 93 条）；conformance 5/5；客户端 `SYNC_V2_API` 未改，conformance 按客户端路径为宿主子集（UI 接线归界面队） |
| AC10 | PASS | 全量 `npm test`（系统 TEMP）exit 0，tests 9573 / pass 9569 / fail 0 / skipped 4，duration_ms 462888.12；typecheck exit 0；check:docs exit 0（重生成 inventory 后）；check:all exit 0；build exit 0（2403ms）；bundle 自检 1/1 pass；B1/B2 与其余相关回归 128+220 均通过；`git remote -v` 为 GitHub，staged 空，未 commit/push |

## 4 决策 / 偏差（Ruling）

- Ruling: `src/core/messages.ts` 追加 `sync.git.branchInvalid` 中英文案键 — 计划 §2 明确要求该错误消息键，属于必要联动 — 若用户要求文案集中由 UI 另管，可后续迁移，但当前路由错误消息需要该键。
- Ruling: `scripts/check-layout.mjs` 将 `sync/v2/providers` 44→46（阶段 1 新增两个测试文件）— 与仓库既有目录登记规则一致，否则 `check:all` 阻断 — 仅登记真实值，未改动其它目录。
- Ruling: conformance 的 `SYNC_V2_API` 与 `SYNC_V2_ROUTE_PATHS` 一一对应改为「客户端路径为宿主子集、宿主含 namespace」— 本轮禁止改 `src/client/**`，客户端接线由界面队完成；该断言仍能拦住宿主删路径或客户端指向不存在路径 — 界面队补 `namespace` 后可恢复严格一一对应。
- Ruling: `git-connect-errors.test.ts` 的 S-10 managed 分叉用例改为验证自愈（重置到远端 pin、丢弃未推本地提交、远端不变）— 计划 T4 决策 10 明确要求 managed 分叉自愈，旧断言与新语义冲突 — 非 managed 仍保持失败，已有独立用例覆盖。
- Ruling: 自动分支解析在无 HEAD symref 且多 head 时，仅在无旧 v2 分支可识别时抛 `git-default-branch-unknown`；有旧分支且含 v2 时仍选旧分支 — 与计划决策 3 的解析顺序一致。
- Ruling: 迁移成功但 `sync-config.json` 未改 branch（自动模式自然跟随；显式模式先 blocked）— 符合计划决策 15。
- Ruling: 自动分支探测（含 `--depth=1` manifest 检查）一律在独立临时仓库执行，`withProbeDir` 对 GET/preview 不复用共享 workdir — 修复审查 B1：共享/非 managed workdir 不得因探测变 shallow 或截断历史；代价是每次探测多一次临时 fetch。
- Ruling: 显式 `git.branch` 时视图/preview 不依赖默认分支解析（直接返回 `branch-explicit` blocked）— 修复审查 B2：多 head 无 symref 仓库上显式分支仍可用；自动模式该场景返回 `default-branch-unknown` 视图/blocked。
- Ruling: `host-diff` git identity 的有效分支从本机 work-identity / 当前 HEAD 读取（不触网）— 满足决策 13 且不把身份计算变成网络探针；迁移后 runtime 失效/重新 connect 更新 work-identity 会使旧句柄失效。
- Ruling: `legacy.present` 仅在旧分支确实含 `<objectsRoot>/manifest.json` 时显示 — 避免仅存在同名旧分支时界面误显示旧位置。
- Ruling: `migrate-apply` 先在临时仓库重算 planId 并比对，匹配后才创建 workdir 并复核两分支 tip — 陈旧 planId 零 workdir 副作用；fetch 后 tip 变化返回 `plan-changed`。

## 5 未验证 / 遗留

- 真实 GitHub/GitLab 保护分支、网络认证、巨大历史未在真实服务验证；仅用系统 TEMP 的真实 bare 仓库原型覆盖。
- WebDAV/S3 统一命名空间属阶段 2，本轮未实现；`/sync/v2/namespace` 对其返回 `unsupported`。
- 客户端 `SYNC_V2_API` / 同步页分支输入、命名空间卡片与迁移 UI 由界面队按计划 §6 另行实现；本轮只交付宿主契约。
- 旧 v1 ≤v0.13.0 的 adopt 限制与 schema v5 旧插件显示未配置已写入文档，未在旧版本真机复验。
- 迁移冲突时 `merge --abort` 后返回 `migration-blocked`（detail 为 `migration-blocked`，内部 reason `merge-conflict` 未单独透出）；如需界面区分具体阻塞原因，后续可在契约中扩展 detail。
