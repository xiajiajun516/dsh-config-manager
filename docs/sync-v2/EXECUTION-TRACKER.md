# Sync V2 修复执行追踪（Execution Tracker）

> 唯一状态管理者：总控 Agent。其他 Agent 只在交付报告中报告状态，由总控 Agent 写入本文件。
> 首次建立：2026-12-16（Europe/Rome）｜基线 commit：`6006b6b3ccf6169843279dac8ccbd8be4a0d0d99`｜集成分支：`integration/sync-v2-repair`
> 设计依据：[SYNC-V2-REPAIR-PLAN-ROUND2.md](./SYNC-V2-REPAIR-PLAN-ROUND2.md)（任务拆分 §4、DAG/矩阵 §5、测试矩阵 §6、发布门槛 §8）；问题清单来源：[SYNC-V2-REPAIR-PLAN-ROUND1.md](./SYNC-V2-REPAIR-PLAN-ROUND1.md)。
> 基线事实与既有失败：[SYNC-V2-EXECUTION-BASELINE.md](./SYNC-V2-EXECUTION-BASELINE.md)。

## 0. 状态与更新规则

状态**只能**取下列值：

| 状态 | 含义 |
|---|---|
| `PENDING` | 尚未开始 |
| `IN_PROGRESS` | 正在执行 |
| `BLOCKED` | 被阻塞（阻塞原因必须写明） |
| `READY_FOR_REVIEW` | 专项 Agent 已交付，等待 Architecture Reviewer / QA 审核 |
| `FIXED` | 已完成审核并合入集成分支的任务范围；独立最终验收尚未全部通过 |
| `VERIFIED` | 独立验收通过：QA 按 §6 断言最终事实，Architecture Reviewer 无阻断意见，证据已登记 |
| `DEFERRED` | 明确延期；必须有用户书面接受、理由、负责人、缓解与后续日期，不得伪装为已修复 |

规则：

1. 只有总控 Agent 修改本文件；多个 Agent 不各自维护项目状态。
2. 专项 Agent 不得自行宣布 `VERIFIED`；交付报告状态只用 `READY_FOR_REVIEW` / `BLOCKED` / `NEEDS_ARCHITECTURE_REVIEW`。
3. 任务 `PR` 列：专项分支先由总控审核后在本地合入集成分支；需要远端 PR 时目标分支固定为 `integration/sync-v2-repair`。当前尚未推送/创建任何项目 PR（`—`）。
4. 共享文档（`docs/**`、`CHANGELOG.md`）只由总控/合并执行者落位，专项 Agent 不得编辑；每次新增或修改 `docs/` 文档后须在集成分支运行 `node scripts/audit-agent-context.mjs` 更新生成物并随同提交。
5. 只有全部前置任务合入集成分支后，下游任务才从其最新集成分支创建自己的工作树。

## 1. 任务追踪（T0～T11，含 T4A/T4B）

| 任务 | 名称 | 负责人 Agent | 前置依赖 | 工作树（`.agents/worktrees/`） | 分支 | 状态 | PR | 验收证据 / 阻塞 |
|---|---|---|---|---|---|---|---|
| T0 | 接口冻结与契约基线 | Sync-T0契约 | — | `sync-v2-t0-contracts` | `sync-v2/t0-contracts` | `BLOCKED` | — | 已交付 `655007e9`（仅 2 新文件；5/5 测试、typecheck、typecheck:tests、arch:check 通过）；Agent 状态 `NEEDS_ARCHITECTURE_REVIEW`；阻塞项见 B-06，等待 `Sync架构评审`（#W71）与 `Sync验收`（#W72）独立审核 |
| T1 | Git committed-tree 真值 | Sync-T1Git（待 W1 创建） | T0 | `sync-v2-t1-git-pin`（待创建） | `sync-v2/t1-git-pin` | `PENDING` | — | S-03/S-08/S-10；受管测试待转正 |
| T2 | LocalObjectIndex / VersionCatalog / 路径围栏 | Sync-T2索引（待 W1 创建） | T0 | `sync-v2-t2-local-index`（待创建） | `sync-v2/t2-local-index` | `PENDING` | — | S-02/S-28/H1 |
| T3 | 冲突裁决 durable intent 状态机 | Sync-T3冲突（待 W2 创建） | T2、T0 | `sync-v2-t3-conflict`（待创建） | `sync-v2/t3-conflict` | `PENDING` | — | S-01/S-17/S-24/H4 |
| T4A | 最小锁协议（GLOBAL 注入、队列锁、ALS） | Sync-T4A锁（待 W2 创建） | T2、T0 | `sync-v2-t4a-lock`（待创建） | `sync-v2/t4a-lock` | `PENDING` | — | S-04(最小锁)/S-05/S-09(重置) |
| T4B | 完整 RunCoordinator（统一调度/取消/恢复） | Sync-T4B协调（待 W3 创建） | T3、T4A | `sync-v2-t4b-coordinator`（待创建） | `sync-v2/t4b-coordinator` | `PENDING` | — | S-04/S-05/S-09/S-13/S-16 取消侧 |
| T5 | Runtime / 任务生命周期 / RemoteMutationSet | Sync-T5生命周期（待 W4 创建） | T3、T4B | `sync-v2-t5-lifecycle`（待创建） | `sync-v2/t5-lifecycle` | `PENDING` | — | S-07/S-14/S-15/S-16/S-18 |
| T6 | 加密能力判定、凭据指纹、观测错误分类 | Sync-T6加密（待 W5 创建） | T5、T4B | `sync-v2-t6-encryption`（待创建） | `sync-v2/t6-encryption` | `PENDING` | — | S-06/S-11/H3 |
| T7 | Diff 观测句柄、缓存上界、路由卫生 | Sync-T7Diff（待 W6 创建） | T5、T6 | `sync-v2-t7-diff`（待创建） | `sync-v2/t7-diff` | `PENDING` | — | S-29/S-30/S-31/H2 |
| T8 | GitHub REST provider correctness（保持未接入） | Sync-T8GitHub（待 W1 创建） | T0 | `sync-v2-t8-github-rest`（待创建） | `sync-v2/t8-github-rest` | `PENDING` | — | S-12/S-19 |
| T9 | Provider 边界加固 | Sync-T9加固（待 W1 创建） | T0 | `sync-v2-t9-provider-hardening`（待创建） | `sync-v2/t9-provider-hardening` | `PENDING` | — | S-20/S-21/S-22/S-26/S-27 |
| T10 | State-store 损坏语义与队列顺序 | Sync-T10状态（待 W5 创建） | T5 | `sync-v2-t10-state-store`（待创建） | `sync-v2/t10-state-store` | `PENDING` | — | S-23/S-25 |
| T11 | 完整性门与自动同步安全 API 接线（或删除） | Sync-T11完整性（待 W6 创建） | T5、T6、T7 | `sync-v2-t11-integrity`（待创建） | `sync-v2/t11-integrity` | `PENDING` | — | S-32 |

## 2. 问题 ID 台账（S-01～S-32）

| ID | 级别 | 问题摘要 | 任务 | 状态 | 关闭证据（受管测试 → 最终事实） | 阻塞 |
|---|---|---|---|---|---|---|
| S-01 | P1 | 冲突裁决未落地：keep-local/delete 只清记录/删本机，下轮复现 | T3 | `PENDING` | `conflict-state-machine.test.ts`、`conflict-multi-device.test.ts`：三种 choice 下本机/远端/manifest/baseline/冲突库一致；失败轮零额外写 | — |
| S-02 | P1 | restore 只查任意 ledger blob hash 存在，无 (path,hash) 归属与路径围栏 | T2 | `PENDING` | `restore-path-fence.test.ts`：任意 hash 不能写非法/保留路径；合法版本恢复字节 sha256 精确 | — |
| S-03 | P1 | Git 读面读共享工作树/HEAD，未提交残留进入真值 | T1 | `PENDING` | `git-committed-tree.test.ts`：list/read/getVersion/checkIntegrity 只认固定 pin；真实 git tree 与列表一致 | — |
| S-04 | P1 | v2 自动轮不取 GLOBAL mutation lock | T4A、T4B | `PENDING` | `autosync-v2-lock.test.ts`、`queue-recovery-multiprocess.test.ts`：自动轮持锁；两进程仅一写者；锁失败侧零写盘 | — |
| S-05 | P1 | 队列装配无锁；首次 GET `/tasks` 回收在无 GLOBAL 下进行 | T4A | `PENDING` | `queue-bootstrap-lock.test.ts`：仅持 GLOBAL 才回收；锁忙时 queue 字节不变 | — |
| S-06 | P2 | 仅 DECRYPT 槽被判为无密码；凭据指纹只含布尔值 | T6 | `PENDING` | `decrypt-only.test.ts`：pull 成功本机字节正确；push/bidirectional 被拒零写入 | — |
| S-07 | P2 | 无变化双向轮仍写 manifest、generation+1，Git 产生空提交 | T5 | `PENDING` | `noop-round.test.ts`：远端/manifest/generation/baseline/Git 提交数全不变 | — |
| S-08 | P2 | Git 读面 list/read/getVersion/checkIntegrity 无工作副本锁 | T1 | `PENDING` | `git-committed-tree.test.ts` 锁用例：锁忙等待或 `workdir-busy`，无 torn read | — |
| S-09 | P2 | `invalidateLoaded()` 不重置 `recoverySettled`，重载后不回收 | T4A、T4B | `PENDING` | `queue-bootstrap-lock.test.ts`、`queue-recovery-multiprocess.test.ts`：重载后可回收；存活轮不被回收 | — |
| S-10 | P2 | `connect` 吞 fetch/merge 失败；换 `repoUrl` 复用旧工作树历史 | T1 | `PENDING` | `git-connect-errors.test.ts`：失败明确抛出；仅空仓初始化；换 URL 后旧树不可见 | — |
| S-11 | P2 | 观测错误把非可重试错误统一折成 corrupt，401/403 auth 丢失 | T6 | `PENDING` | `observation-error-map.test.ts`：401/403 保留 auth/permission，不显示 corrupt | — |
| S-12 | P2 | GitHub REST 列举只取直接子项、漏子目录并报 `ok([])` | T8 | `PENDING` | `github-rest-list.test.ts`：多级树完整；截断/失败报 corrupt 不报空 | — |
| S-13 | P2 | cancel 不校验目标任务，无条件 abort 当前轮 | T4B | `PENDING` | `cancel-scope.test.ts`：不存在 id 404 且当前轮成功；仅取消目标任务 | — |
| S-14 | P2 | 幂等键过粗、合并改动 running payload、手动意图被退避/暂停吞 | T5 | `PENDING` | `enqueue-merge.test.ts`：手动意图执行；running 不改；同键合并一条；队列与磁盘一致 | — |
| S-15 | P2 | v2 自动轮绕过 scheduler 历史/重试/partial 计数收尾 | T5 | `PENDING` | `v2-autosync-round.test.ts`：history/nextAttemptAt/consecutiveFailures/lastRunStatus 与 v1 口径一致 | — |
| S-16 | P2 | deferred 收尾异常中断并覆盖原始错误，残留 running | T5 | `PENDING` | `finalize-isolation.test.ts`：清理抛错不影响其它任务，原错误为主错误，无残留 running | — |
| S-17 | P3 | 双方都不存在分支未调用 onPathConverged，冲突记录永不清除 | T3 | `PENDING` | `conflict-convergence.test.ts`：最终 conflict store 移除该 path，无多余写 | — |
| S-18 | P3 | 分区摘要收尾用写前缓存，pull/merge 后与最终对象不一致 | T5 | `PENDING` | `section-digest-projection.test.ts`：最终 manifest.sections 摘要等于按最终文件重算 | — |
| S-19 | P3 | GitHub REST remove 把损坏/非对象元数据当不存在，假成功 | T8 | `PENDING` | `github-rest-remove.test.ts`：损坏/非对象抛协议错误且无 DELETE；404 幂等成功 | — |
| S-20 | P3 | XML 数字实体越界抛裸 RangeError | T9 | `PENDING` | `xml.test.ts` 用例：越界码点抛结构化解析错误，合法实体不变 | — |
| S-21 | P3 | WebDAV keyOfHref 未拒绝 `.`/`..`/含 `/` 的段，可逃出基地址 | T9 | `PENDING` | `webdav-provider.test.ts`：恶意 href 被拒，无请求发往逃逸 URL | — |
| S-22 | P3 | chunked domainSegment 截断前 64 字符致长 id 域碰撞 | T9 | `PENDING` | `chunked-provider.test.ts`：仅前缀不同的长 id 生成不同稳定域键；旧数据可读 | — |
| S-23 | P3 | `unlanded-store` 把 corrupt 当空台账重写，覆盖损坏内容 | T10 | `PENDING` | `unlanded-corrupt.test.ts`：损坏原字节保留、抛错可诊断，不被覆盖 | — |
| S-24 | P3 | keep-local 只校验旧记录 localHash，不读当前本机状态 | T3 | `PENDING` | `conflict-state-machine.test.ts`：检测后本机变更时拒绝/supersede，不覆盖旧裁决 | — |
| S-25 | P3 | 队列 `writeSnapshot` 成功后清 journal 失败，报错但状态已生效 | T10 | `PENDING` | `queue-snapshot-journal.test.ts`：各失败点重启后任务集与终态不丢不重，错误语义与盘面一致 | — |
| S-26 | P3 | Gist 宽容 base64 解码，非法字符被忽略 | T9 | `PENDING` | `gist-provider.test.ts`：非法 base64 报错；合法内容字节精确；无部分写入 | — |
| S-27 | P3 | HTTP 跨域重定向可转发 REST `extraHeaders` 敏感头 | T9 | `PENDING` | `http.test.ts`/`rest-provider.test.ts`：跨域目标请求头无敏感头；同源合法鉴权保留 | — |
| S-28 | P3 | 首启 `readScanScope` 只读扫描时直接写 selection 文件 | T2 | `PENDING` | `read-only-no-seed.test.ts`：GET /diff、/dashboard、只读扫描前后目录树与 mtime 不变 | — |
| S-29 | P3 | diff 按 groupId 缓存并发串台且 `lastByGroup` 无界 | T7 | `PENDING` | `diff-handle-isolation.test.ts`：并发 A/B 不串台；安全门与 preview 同 handle；句柄有界/过期被拒 | — |
| S-30 | P3 | `/snapshot-objects` detail 直接透传绝对路径/内部错误文本 | T7 | `PENDING` | `snapshot-detail-redaction.test.ts`：响应全文不含临时目录绝对路径与内部错误原文 | — |
| S-31 | P3 | `/versions`/`/run` 参数解析无上界，sections 重复/空值处理不严 | T7 | `PENDING` | `route-param-bounds.test.ts`：非法/越界返回 4xx 标准信封；合法值不回归 | — |
| S-32 | P3 | 完整性门零生产调用，`createAutosyncController` 仅测试调用 | T11 | `PENDING` | `integrity-gate.test.ts`、`autosync-controller-wiring.test.ts`：失败注入零远端/baseline 变化；生产路径确实调用 gate | — |

## 3. 假设台账（H1～H4）

| 假设 | 起始结论 | 任务 | 状态 | 验收证据（受管测试 → 最终事实） | 阻塞 |
|---|---|---|---|---|---|
| H1 写前条件使用受选择收窄的实时扫描，未选对象被当不存在 | 已确认问题 | T2 | `PENDING` | `restore-path-fence.test.ts` / 相关用例：未选 pluginData 现存文件 precondition 看到真实 hash；撤销进 `moved-on`；文件字节不变 | — |
| H2 并发 `/diff` 的 observe/preview 按 groupId 缓存串台 | 已确认问题 | T7 | `PENDING` | `diff-handle-isolation.test.ts`：B 最终 preview 集合只含 B 的观测；A/B 不串台 | — |
| H3 host-run 凭据指纹不含密码值，同槽位改密不重建 runtime | 已确认问题 | T6 | `PENDING` | `password-change-rebuild.test.ts`：同槽位 A→B 重建；新密码可解/可加；无→有/有→无重建；指纹不落盘/日志 | — |
| H4 冲突裁决与当前本机状态间存在 check-then-write TOCTOU 窗口 | 有条件确认（存在并发写者） | T2、T3、T4A | `PENDING` | `restore-path-fence.test.ts` + `conflict-partial-crash.test.ts` + 跨进程锁测试：GLOBAL 内并发写者被拒/阻塞；最终文件为 restore 后字节；外部编辑器场景失败回滚不谎报成功 | — |

## 4. 阶段与波次门禁

| 波次 | 任务 | 状态 | 进入条件 | 退出条件 / 验收门 |
|---|---|---|---|---|
| W0 | T0（串行） | `IN_PROGRESS` | 基线与团队规划完成 | `repair-contracts.ts` 与测试合入集成；Architecture Reviewer 审核通过（T0 冻结清单 §3 无偏离）；QA 独立验证类型/常量测试与 `npm run typecheck` |
| W1 | T1 ∥ T2 ∥ T8 ∥ T9 | `PENDING` | T0 审核通过并合入集成 | 四任务各自允许清单内实现与受管测试全绿；合并顺序 T1 → T2 → T8 → T9；每合并一个跑该任务测试与 typecheck |
| W2 | T3 ∥ T4A | `PENDING` | T2 已合入集成 | T3 冲突状态机/部分成功/多设备测试全绿；T4A 锁/队列/两进程互斥测试全绿；两任务文件集互斥（若交集则串行 T3 → T4A） |
| W3 | T4B（串行） | `PENDING` | T3、T4A 已合入 | 取消范围/提交边界/跨进程恢复测试全绿；重跑 T3 冲突与 T4A 锁回归 |
| W4 | T5（串行） | `PENDING` | T3、T4B 已合入 | 无变化轮零写、摘要投影、幂等 settle、手动意图、v2 自动轮收尾测试全绿；重跑冲突/取消回归 |
| W5 | T6 ∥ T10 | `PENDING` | T5 已合入 | T6 加密判定/凭据指纹/观测错误（S-06/S-11/H3）与 T10 损坏/队列顺序（S-23/S-25）全绿；合并顺序 T6 → T10 |
| W6 | T7 ∥ T11 | `PENDING` | W5 全部合入 | T7 diff 句柄/缓存/参数/脱敏（S-29/S-30/S-31/H2）与 T11 完整性门/控制器接线（S-32）全绿；合并顺序 T7 → T11；若 T11 需改 port 类型则降级为先 T7 后 T11 |
| W7 | 最终集成验收 | `PENDING` | W6 全部合入 | 全量回归、文档/CHANGELOG、发布门槛 §8 逐项打勾；DEFERRED 均有用户书面接受；不满足门槛不建议发布 |

## 5. 阻塞与风险登记

| 编号 | 描述 | 关联 | 状态 | 处置 / 负责人 |
|---|---|---|---|---|
| B-01 | 外部在途 PR #209（`index.ts`、`host-diff.ts`、`sync-scope*`）与 #208（`executor.ts`、`host-restore.ts`、`routes/sync-v2.ts`、`providers/errors.ts` 等）未合入 `main`，与本工程文件重叠 | T2/T3/T4A/T6/T7 及最终合并 | `PENDING` | 集成分支不包含它们，不触碰其分支；合并/去留涉及主分支协调，届时请用户决定；详见基线 §2.3、§6 |
| B-02 | `check:all` 基线失败于 `audit-agent-context --check`（生成物过期） | 集成分支文档门禁 | `PENDING` | 集成分支每次改 docs 后重新生成并提交 `docs/audits/agent-context-inventory.generated.md`；不夹带无关文档修改；合并执行者最终重跑 |
| B-03 | 当前 Windows 环境 `npm test` 有 7 条 `EPERM symlink` 失败（基线既有，与 Sync V2 无关） | 全量回归结论 | `PENDING` | 基线记录为环境限制；不伪造通过；需要符号链接的用例在具备权限环境复核，报告如实标注 |
| B-04 | 32 项独立审计报告缺失，复现测试只在被忽略的 `.tmp` | 全部 S-ID/H-ID 验收 | `PENDING` | 各任务转正为受管测试；QA 独立验收；W7 前补齐 32 项问题台账（提交/测试/延期结论） |
| B-05 | 主工作区当前分支 `fix/conflict-clear-error-precision` 与 `main` 同 commit，但属用户当前分支 | 全部任务 | `PENDING` | 所有工程工作在独立工作树执行；不切/不改主工作区分支 |
| B-06 | T0 契约冻结与计划约束冲突：§3 引用 7 个不在允许 import 三文件（`contracts.ts`/`view-types.ts`/`utils/env-lock.ts`）中的既有类型，T0 采用定义处纯 `import type`；`RemoteObservation` 仓库有两处同名定义；`§2.3` 的路径解析类型、`§2.6` 的 `PersistedSyncTask` 扩展字段未在 §3 冻结；`deriveRemoteMutationSet` 为 `declare function` | T0、T2、T4B、T5、T7 | `IN_PROGRESS` | 已提交 `Sync架构评审` 独立裁决 A–F（#W71），`Sync验收` 独立复核（#W72）；未裁决前不合入、不启动 W1；如需改冻结契约且属重大架构选择则交用户裁决 |

## 6. 检查点记录

| 日期时间（Europe/Rome） | 阶段 | 已完成 | 验证结果 | 遗留 / 下一步 |
|---|---|---|---|---|
| 2026-12-16 | 第一阶段：仓库基线调查 | 确认 HEAD/main/origin/main/审计基线同为 `6006b6b3`；清点 4 个既有工作树与 2 个外部在途 PR；确认 6 条验证命令存在并跑基线；定位设计文档与未受管复现测试 | `typecheck` 0；`typecheck:tests` 0；`arch:check` 0；`smoke` 12/12；`check:all` 1（既有生成物过期）；`npm test` 1（7 条 EPERM symlink） | 基线文档已产出；待 T0 |
| 2026-12-16 | 第二阶段：项目管理结构 | 新建 `integration/sync-v2-repair` 与工作树 `sync-v2-integration`；复制两轮计划进 `docs/sync-v2/`；建立基线/追踪/注册表三份文档 | 文档待提交前跑文档校验；基线结论见基线文档 | 下一步：创建 T0 工作树与专项 Agent |
| 2026-12-16 | 第三阶段：团队与 T0 启动 | 创建持久成员 Sync架构评审、Sync验收、Sync-T0契约；创建 T0 工作树 `sync-v2-t0-contracts`；向 Sync-T0契约 委派 T0 | T0 交付后登记实际测试结果与提交 | T0 交付后交 Architecture Reviewer + QA 审核；**T0 审核通过前不启动 W1** |
| 2026-12-16 | T0 交付与审核启动 | `Sync-T0契约` 交付提交 `655007e9`（仅 `repair-contracts.ts` + `repair-contracts.test.ts`；自报 5/5 test、typecheck、typecheck:tests、arch:check 通过）；交付状态 `NEEDS_ARCHITECTURE_REVIEW`；已登记 B-06 并委派独立审核 | 总控初查 Git 事实：`ae6e255c..655007e9` 仅 2 个新增文件，工作区干净；测试结论待 QA 复跑 | `Sync架构评审`（#W71）裁决 A–F 与 `Sync验收`（#W72）独立验收进行中；结果回来后更新 T0/合入/启动 W1 决定 |
