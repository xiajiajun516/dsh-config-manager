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
| T0 | 接口冻结与契约基线 | Sync-T0契约 | — | `sync-v2-t0-contracts` | `sync-v2/t0-contracts` | `VERIFIED` | — | 交付 `655007e9` + `55b436ef`；架构评审 #W71 有条件通过（A–E = ADR-001..005；F 已修正为 `DeriveRemoteMutationSet` 类型别名并加运行时导出守卫）；QA #W74 `QA_ACCEPT_WITH_NOTES`（复验 F 与新增测试，非阻断测试补强备注已记录）；已合入集成 `1d2def86`，合并后 `node --test` 7/7、`typecheck`、`arch:check` 通过 |
| T1 | Git committed-tree 真值 | Sync-T1Git | T0（已合入 `1d2def86`） | `sync-v2-t1-git-pin` | `sync-v2/t1-git-pin` | `VERIFIED` | — | S-03/S-08/S-10；累计 `e19dfaf6` + `0dbaf5af` + `2b8684b4` + `5e478569`（相对基线 12 文件）；架构复审 #W102 **PASS**（152/152）、QA #W103 **QA_PASS_WITH_NOTES**（全量 8974/8945/8，仅 7 EPERM + lucide，无 T1 新增失败）；已合入集成 `f8e6d75e`，合并后 T1 相关 147/147、typecheck/typecheck:tests/arch:check 通过 |
| T2 | LocalObjectIndex / VersionCatalog / 路径围栏 | Sync-T2索引 | T0（已合入 `1d2def86`） | `sync-v2-t2-local-index` | `sync-v2/t2-local-index` | `VERIFIED` | — | S-02/S-28/H1；原提交 `5247b0d8` + 修订 `3271c446`（相对基线 20 文件）；架构复核 #W89 **PASS**；QA #W90 **QA_PASS_WITH_NOTES**（87/87 + 全量无 T2 新增失败）；已合入集成 `9d5d4b53`，合并后命中 10 文件测试 + `routes/sync-v2.test.ts` 共 125/125、typecheck/typecheck:tests/arch:check 通过；残余风险见 B-14、B-12（S-02 真实 pin 源接线关闭前不得标关闭） |
| T3 | 冲突裁决 durable intent 状态机 | Sync-T3冲突（已创建） | T2、T0 | `sync-v2-t3-conflict` | `sync-v2/t3-conflict` | `IN_PROGRESS` | — | S-01/S-17/S-24/H4；#W106 交付 `b4ea1e6b`（14 文件）；QA #W113 **QA_PASS_WITH_NOTES**（8 文件 86/86、Sync V2 全 936/936、全量 9065/9035/9 仅已知环境/时序项、独立 harness 通过；需修订后复验）；架构复审 #W112 **BLOCK**：冲突记录无 sectionId，`pluginData/pluginAssets/extras/pluginFiles` 共享根分区会误消费/删除/重开他区冲突；按 ADR-014 授权最小扩展 `repair-contracts.ts` 持久化 `sectionId` 由 #W116 修复并补跨 root 分区测试；`withLock` 装配为 T4B/T5 强制交接项（B-16） |
| T4A | 最小锁协议（GLOBAL 注入、队列锁、ALS） | Sync-T4A锁（已创建） | T2、T0 | `sync-v2-t4a-lock` | `sync-v2/t4a-lock` | `READY_FOR_REVIEW` | — | S-04(最小锁)/S-05/S-09(重置)；交付 `b82b8f6e` + M1 修订 `b9009606`（累计 17 文件；`task-queue.ts` 持锁后盘面变化重载/保留 deferred notice/新 running 不被陈旧 settled 跳过；新增 9 个回归用例；自报 8 文件+host-restore 79/79、回归 105/105、typecheck/typecheck:tests/arch:check 通过）；QA #W109 对旧提交 QA_PASS_WITH_NOTES；架构复审 #W114 / QA #W115 排队（待 T3 审核队列释放）；`host-restore.test.ts` A9 最小更新按 ADR-013 |
| T4B | 完整 RunCoordinator（统一调度/取消/恢复） | Sync-T4B协调（待 W3 创建） | T3、T4A | `sync-v2-t4b-coordinator`（待创建） | `sync-v2/t4b-coordinator` | `PENDING` | — | S-04/S-05/S-09/S-13/S-16 取消侧 |
| T5 | Runtime / 任务生命周期 / RemoteMutationSet | Sync-T5生命周期（待 W4 创建） | T3、T4B | `sync-v2-t5-lifecycle`（待创建） | `sync-v2/t5-lifecycle` | `PENDING` | — | S-07/S-14/S-15/S-16/S-18 |
| T6 | 加密能力判定、凭据指纹、观测错误分类 | Sync-T6加密（待 W5 创建） | T5、T4B | `sync-v2-t6-encryption`（待创建） | `sync-v2/t6-encryption` | `PENDING` | — | S-06/S-11/H3 |
| T7 | Diff 观测句柄、缓存上界、路由卫生 | Sync-T7Diff（待 W6 创建） | T5、T6 | `sync-v2-t7-diff`（待创建） | `sync-v2/t7-diff` | `PENDING` | — | S-29/S-30/S-31/H2 |
| T8 | GitHub REST provider correctness（保持未接入） | Sync-T8GitHub | T0（已合入 `1d2def86`） | `sync-v2-t8-github-rest` | `sync-v2/t8-github-rest` | `VERIFIED` | — | S-12/S-19；交付 `6c1572d2`（4 个白名单文件；未接入 runtime）；架构评审 #W79 **PASS**；QA #W80 **QA_PASS_WITH_NOTES**；已合入集成 `b4fc05ac`，合并后 20/20、typecheck/typecheck:tests/arch:check 通过；非阻断备注见 B-07 |
| T9 | Provider 边界加固 | Sync-T9加固 | T0（已合入 `1d2def86`） | `sync-v2-t9-provider-hardening` | `sync-v2/t9-provider-hardening` | `VERIFIED` | — | S-20/S-21/S-22/S-26/S-27；交付 `192fed76`（11 个白名单文件）；架构评审 #W81 **PASS**（错误码层级按 ADR-007）；QA #W82 **QA_PASS_WITH_NOTES**；已合入集成 `7f8a6245`，合并后 51/51、typecheck/typecheck:tests/arch:check 通过；备注见 B-10 |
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
| W0 | T0（串行） | `VERIFIED` | 基线与团队规划完成 | T0 已合入集成 `1d2def86`；架构评审 #W71 条件满足并经 QA #W74 独立复验（7/7 tests、typecheck、typecheck:tests、arch:check）；可进入 W1 |
| W1 | T1 ∥ T2 ∥ T8 ∥ T9 | `IN_PROGRESS` | T0 审核通过并合入集成 | 四任务均已合入集成（T1 `f8e6d75e` → T2 `9d5d4b53` → T8 `b4fc05ac` → T9 `7f8a6245`），逐个合并后重跑对应测试与 typecheck/typecheck:tests/arch:check 通过；W1 结束全量 `npm test` 9037 tests / 9008 pass / 8 fail（仅已知 7 EPERM symlink + lucide 环境项）/ 21 skipped，无 Sync V2 新增失败；W1 仍挂起于 B-12（真实固定 pin 的 remote-commit-tree `{path, ContentHash}` 源接线，S-02 完全验收前置），待 T3/T4A 合并后由 T5/后续接线关闭 |
| W2 | T3 ∥ T4A | `PENDING` | T2 已合入集成 | T3 冲突状态机/部分成功/多设备测试全绿；T4A 锁/队列/两进程互斥测试全绿；两任务文件集互斥（若交集则串行 T3 → T4A） |
| W3 | T4B（串行） | `PENDING` | T3、T4A 已合入 | 取消范围/提交边界/跨进程恢复测试全绿；重跑 T3 冲突与 T4A 锁回归 |
| W4 | T5（串行） | `PENDING` | T3、T4B 已合入 | 无变化轮零写、摘要投影、幂等 settle、手动意图、v2 自动轮收尾测试全绿；重跑冲突/取消回归 |
| W5 | T6 ∥ T10 | `PENDING` | T5 已合入 | T6 加密判定/凭据指纹/观测错误（S-06/S-11/H3）与 T10 损坏/队列顺序（S-23/S-25）全绿；合并顺序 T6 → T10 |
| W6 | T7 ∥ T11 | `PENDING` | W5 全部合入 | T7 diff 句柄/缓存/参数/脱敏（S-29/S-30/S-31/H2）与 T11 完整性门/控制器接线（S-32）全绿；合并顺序 T7 → T11；若 T11 需改 port 类型则降级为先 T7 后 T11 |
| W7 | 最终集成验收 | `PENDING` | W6 全部合入 | 全量回归、文档/CHANGELOG、发布门槛 §8 逐项打勾；DEFERRED 均有用户书面接受；不满足门槛不建议发布 |

## 5. 阻塞与风险登记

| 编号 | 描述 | 关联 | 状态 | 处置 / 负责人 |
|---|---|---|---|---|
| B-01 | 外部在途 PR #209（`index.ts`、`host-diff.ts`、`sync-scope*`）与 #208（`executor.ts`、`host-restore.ts`、`routes/sync-v2.ts`、`providers/errors.ts` 等）未合入 `main`，与本工程文件重叠 | 计划主体完成后的收尾阶段（W7 后）、最终合并/发布 | `PENDING` | 集成分支不包含它们，当前不触碰其分支；用户 2026-12-16 裁决：计划完成后统一审查两个远端 PR、解决与集成的冲突并分批提交相关 PR；后续 PR 若依赖远端 PR 先提交，须在 tracker/PR 描述显式标注依赖与批次顺序。详见基线 §2.3、§6 |
| B-02 | `check:all` 基线失败于 `audit-agent-context --check`（生成物过期） | 集成分支文档门禁 | `PENDING` | 集成分支每次改 docs 后重新生成并提交 `docs/audits/agent-context-inventory.generated.md`；不夹带无关文档修改；合并执行者最终重跑 |
| B-03 | 当前 Windows 环境 `npm test` 有 7 条 `EPERM symlink` 失败（基线既有，与 Sync V2 无关） | 全量回归结论 | `PENDING` | 基线记录为环境限制；不伪造通过；需要符号链接的用例在具备权限环境复核，报告如实标注 |
| B-04 | 32 项独立审计报告缺失，复现测试只在被忽略的 `.tmp` | 全部 S-ID/H-ID 验收 | `PENDING` | 各任务转正为受管测试；QA 独立验收；W7 前补齐 32 项问题台账（提交/测试/延期结论） |
| B-05 | 主工作区当前分支 `fix/conflict-clear-error-precision` 与 `main` 同 commit，但属用户当前分支 | 全部任务 | `PENDING` | 所有工程工作在独立工作树执行；不切/不改主工作区分支 |
| B-06 | T0 契约冻结与计划约束冲突：§3 引用 7 个不在允许 import 三文件（`contracts.ts`/`view-types.ts`/`utils/env-lock.ts`）中的既有类型；`RemoteObservation` 仓库有两处同名定义；`§2.3` 的路径解析类型、`§2.6` 的 `PersistedSyncTask` 扩展字段未在 §3 冻结；`deriveRemoteMutationSet` 为 `declare function` | T0、T2、T4B、T5、T7 | `FIXED` | 已按 ADR-001..006 裁决并记录；T0 F 修正 `55b436ef` 经 QA #W74 复验接受，T0 合并 `1d2def86`；后续任务按 ADR 约束执行 |
| B-07 | T8 已接受的非阻断限制与审查备注（#W79/#W80）：单目录>1000 条仅依赖 Contents API 403 message 识别 truncated（当前未接入 runtime，无生产影响；接入前须改用 Git Trees API 或其它可证明完整方式并补测）；remove 显式 `ifMatch:''` 未校验非空；部分二线错误分支/越界条目/目录环/分页或对象数上限缺测；同源 Link 仅校验 origin 未限定仓库/目录；分页续页瞬时错误被归为 corrupt、403 截断判定先于限流分类 | T8 后续加固、未来 github-rest 接入设计 | `PENDING` | 记录为接入前复核项与非阻断测试补强；T8 本身保持未接入；不阻断本次按序合并 |
| B-08 | T2 白名单冲突：`src/sync/v2/engine/scan-scope.test.ts`（不在 T2 允许清单）旧用例断言 `readScanScope` 首启写盘/播种（S-28 要求移除）；T2 未改该文件，导致该 1 条旧断言失败 | T2、W1 集成、全量回归 | `FIXED` | 架构 #W83 授权仅更新该测试；修订 `3271c446` 已改为只读不播种断言（同步前后 syncDir 树一致、无 sync-selection）并保留显式播种覆盖；QA #W90 独立复验 87/87 与全量；其它既有测试无因此失败 |
| B-09 | T1 回归：`write-guard.ts` 写后复核默认读面与固定 pin 冲突，使 Git 非批单写/批写/删除的生产写后路径失败（既有 `executor.test.ts` 仅暴露其一；非批新 key 报 post-write found no object、删除误报仍存在；批写复核读旧 pin 必失败；T5 白名单不含 write-guard 无法在后续修） | T1 合入门禁、write-guard、executor/runtime 批写、golden-path 集成 | `VERIFIED` | 架构 #W85 裁定必须现在修、不得带失败合入；总控授权 T1 最小白名单例外 `providers/write-guard.ts` + `write-guard.test.ts`（ADR-009）；QA #W86 对旧提交 QA_FAIL：全量失败含 T1 引入的 executor 1 条 + `tests/integration/sync-v2-golden-path.test.ts` 8 子用例（基线 9/9 通过）；#W88 修订 `0dbaf5af` 已交付（raw GitProvider 单写/单删验证 pin、批写期望延后到 flushBatch push 后核验、defaultPin 不动）；架构复审 #W91 **BLOCK**：`composeProviderStack` 的 stackProvider 未转发 `openWritePostVerify`，生产 runtime/executor 经 stack 的单写/批写仍报 `post-write verification found no object`（修复只在 raw provider 测试生效；需 stack 层 hooks 且加密/分块须同逻辑明文域）；已按 ADR-010 授权 `provider-stack.ts` + 测试例外；#W93 修订 `2b8684b4` 已交付（stack 钩子 + pre-verify/defaultPin 边角）；QA #W92 已取消；架构复审 #W94 **BLOCK**：stack 转发/写后验证通过，但 `openWritePreVerify` 在写前预检冲突时直接执行 `this.defaultPin = pin`（失败写也改 defaultPin），违反计划 §2.5 固定 pin 契约并破坏同轮固定读视图；总控按 ADR-011 授权仅 `tests/integration/sync-v2-golden-path.test.ts` S6 做显式 pin 最小适配；已派 #W99 移除 defaultPin 刷新、改测试断言 defaultPin 不变、处理 lastPostWritePin 陈旧；QA #W95 已取消；#W101 修订 `5e478569` 交付，架构复审 #W102 **PASS**（preverify 不改任何读 pin、openRemotePin 清理 lastPostWritePin、golden-path S6 最小适配、真实 stack 152/152）；QA #W103 **QA_PASS_WITH_NOTES**；T1 已合入集成 `f8e6d75e` |
| B-10 | T9 已接受的非阻断备注（#W81/#W82）：WebDAV 写路径在后段 key 非法时会先发一次 MKCOL 前缀请求再拒绝（仍在基地址下、无 PUT；建议 `write` 开头整体 `assertSafeWebDavKey`）；双重编码（`%252e%252e`）与裸反斜杠 href 被当作字面 key 接受但重编码后 URL 不逃出基地址（若验收要求拒绝须补规则与测试）；部分 HTTP/WebDAV 二线分支缺测；`remote-timeline.ts` 旧 `chunkKeyPrefix:'chunks/'` 调用未传 legacy 前缀属既有问题；provider 级错误码不进 error-map（ADR-007）；chunked 存量碰撞旧前缀需独立迁移 | T9 后续加固、T6/T11、文档迁移说明 | `PENDING` | 记录为合入后加固/迁移事项；T9 本身无阻断项；不阻断本次按序合入 |
| B-11 | T2 `@$/` 根解析缺陷（架构评审 #W83 阻断项）：pluginData 的 `@$/rel`（$DSH_HOME 根）与裸 rel（osHome 根）被混为同一 osHome 根；query 会把 `@$/storages/x` 误报 not-found，restore/remove 可能读写 `$DSH_HOME/@$/...` 字面路径或 `$DSH_HOME/.a/...` 并因写后校验读同错位置而“成功”；H1 测试因 homeDir===osHomeDir 未发现 | T2、S-02/H1 验收、T3/T4A/T5 后续使用 LocalObjectIndex | `FIXED` | 修订 `3271c446`：ObjectPathResolver 解析 root/diskRelativePath，LocalObjectIndex 按 root 选 homeDir/osHomeDir，host-restore 按同一解析选 fs/rel 且缺 homeFs 显式 restore-write-failed（不回退）；新增 homeDir≠osHomeDir 真实双根测试（读/恢复/删除/undo/precondition/回滚/错根诱饵/字面 @$ 不落盘）；架构 #W89 PASS、QA #W90 独立 harness 通过；双根语义已按 ADR-008 冻结给后续任务 |
| B-12 | T2 remote-commit-tree 生产缺口（架构评审 #W83）：生产装配未注入固定 pin 的真实 {path, ContentHash} 远程树源；当前无源时静默跳过，其它三源无匹配会返回 absent；T1 仅提供 git blob oid，缺内容哈希面；需显式 unavailable 语义 + 后续真实源接线 | T5 生命周期接线、T1/T2 内容哈希面、S-02 完全验收/W1 出口 | `IN_PROGRESS` | #W87 在装配处显式注入 unavailable 源（无其它证据时返回 undetermined，不折 absent）并测试；T1 提供显式 pin `read`+`hashBytes` 内容哈希面；总控裁决（ADR-012）：W2 可依 T2 已合入启动，真实 pinned remote-commit-tree 源由 T5 在 runtime/provider 生命周期接线中作为强制交接项完成（含生产装配注入与真实 stack/pin 测试），关闭前 S-02 不得标 VERIFIED、W1 出口保持挂起 |
| B-13 | T1 其余架构阻断项（#W85）：(a) 实例级 `lockDepth` 让同一 provider 并发调用绕过 workdir 锁，S-08 不满足；(b) 空远端 + 本地残留旧分支时首次写入把旧对象/历史带回远端（rev-list 2，旧对象出现在新树），S-10 不满足；(c) `reconcileToPinLocked` 的 head===undefined 对所有 workdir 执行 `reset --hard`，违反非专属目录只 fold/不 reset/clean 约束 | T1、S-08/S-10、非专属目录安全 | `FIXED` | #W88 修订 `0dbaf5af`：移除 lockDepth；空远端 managed 整目录隔离重建（首写独立根提交，rev-list=1）、非 managed 显式 `git-empty-remote-local-history`；非 managed 无 HEAD 显式 `git-workdir-not-isolated`、reset/clean 仅限 managedV2。架构 #W91 复核三项通过（锁/空远端/非 managed 边界）；残余（合成 pin gc、非 managed rollback/.git 残留、isolatedBranch checkout 顺序）登记 B-15 |
| B-14 | T2 已接受的非阻断残余（#W89/#W90）：裸路径命名空间歧义（`extras`/`pluginFiles` 的 `sectionFileRoot` 落在 `$DSH_HOME`，但对象路径为裸路径，解析器统一归 pluginData/osHome；`restoreVersion('notes/todo.md')` 会写 osHome；`POST /restore` 只有 (path,hash) 无 section 上下文）；无 homeFs/无 osHomeDir 组合的保守/注意事项；`fsForPath` 兼容面收窄（dshHome 固定 options.fs）；`restoreHost` 未传 targetRoot 的 WAL/report 路径歧义；自定义 `@$/` 区域与显式分区根物理重形路径的归属歧义 | 后续恢复 API/插件数据自定义区域设计、T3/T5 | `PENDING` | 记录为路径模型已知限制，当前内置区域与双根目标不受影响；若后续放开自定义区域/按 section 归属恢复需设计评审；T2 本身不阻断合入；真实固定 pin 远程源（B-12）仍为 S-02 关闭/W1 出口前置 |
| B-15 | T1 已接受的非阻断残余（#W85/#W91）：合成空树 pin 为无 ref commit，激进 `git gc --prune` 可能回收（当前仅记录，未加临时 ref）；非 managed 的 `rollbackUnpushedCommit`/`rollbackBatch` 仍沿用既有 `reset --hard`/`clean`；非 managed 目录尚无 `.git` 且有用户文件时会在报错前先 `git init` 留下 `.git`；`isolatedBranch:true` 非 managed 可能先 checkout 再 reconcile 失败；`writeGuarded` 写前 `assertExpectedCurrent` 仍读 defaultPin（T5 需保证同轮同 key 经 landed/显式 pin，不依赖旧 pre-write 视图） | T5/T7 后续接线、T1 后续加固 | `PENDING` | 记录为合入后/接入前加固项；T1 本轮不扩范围；T5/T7 必须显式传 ProviderReadPin、不得依赖可变 defaultPin；`write` 返回 blob oid 不透明 version 非 ContentHash；T2 remote 源内容哈希面待 B-12 收口 |
| B-16 | T3 已接受的非阻断残余（#W112/#W113）：`SyncV2ConflictResolverDeps.withLock` 已预留但 `assemble.ts` 未注入 `lockScope.runExclusive`，engine-level conflictStore 也未带 `writeLock`；HTTP 路由经 `withMutationGate` 持 GLOBAL 所以生产 POST 安全，但直接调用 `engine.resolveConflict` 缺少跨进程 GLOBAL 互斥（§2.4 要求统一在 `SyncV2LockScope.runExclusive('sync-v2-conflict-resolve')` 内）；另 `PendingConflictAction` 类型未被 T3 消费（执行器内联实现）、v2 解析可补 path/conflictId/recordedTriple 与 key/planId 一致性校验、`merged-delete` 不可达分支 evidence 未来若可达需修；`assemble.observeConflictRemote` 当前调用 `hostDiff.observe(null)`，T6/T7 改一次性 handle 时必须适配 | T4B/T5/T6/T7 强制交接 + T3 修复后复核 | `PENDING` | T4A 合入后，T4B 或 T5 必须把 T4A `lockScope.runExclusive` 注入 conflict resolver 的 `withLock` 并给相应 conflictStore 注入 `writeLock`（或统一经已持 GLOBAL 调用链），补“不走路由直接 resolve 仍持 GLOBAL 互斥”测试；未收口前不得宣称 engine.resolveConflict 全局锁安全；T7 适配 `observeConflictRemote` 禁止继续直接 `observe(null)` |

## 6. 检查点记录

| 日期时间（Europe/Rome） | 阶段 | 已完成 | 验证结果 | 遗留 / 下一步 |
|---|---|---|---|---|
| 2026-12-16 | 第一阶段：仓库基线调查 | 确认 HEAD/main/origin/main/审计基线同为 `6006b6b3`；清点 4 个既有工作树与 2 个外部在途 PR；确认 6 条验证命令存在并跑基线；定位设计文档与未受管复现测试 | `typecheck` 0；`typecheck:tests` 0；`arch:check` 0；`smoke` 12/12；`check:all` 1（既有生成物过期）；`npm test` 1（7 条 EPERM symlink） | 基线文档已产出；待 T0 |
| 2026-12-16 | 第二阶段：项目管理结构 | 新建 `integration/sync-v2-repair` 与工作树 `sync-v2-integration`；复制两轮计划进 `docs/sync-v2/`；建立基线/追踪/注册表三份文档 | 文档待提交前跑文档校验；基线结论见基线文档 | 下一步：创建 T0 工作树与专项 Agent |
| 2026-12-16 | 第三阶段：团队与 T0 启动 | 创建持久成员 Sync架构评审、Sync验收、Sync-T0契约；创建 T0 工作树 `sync-v2-t0-contracts`；向 Sync-T0契约 委派 T0 | T0 交付后登记实际测试结果与提交 | T0 交付后交 Architecture Reviewer + QA 审核；**T0 审核通过前不启动 W1** |
| 2026-12-16 | T0 交付与审核启动 | `Sync-T0契约` 交付提交 `655007e9`（仅 `repair-contracts.ts` + `repair-contracts.test.ts`；自报 5/5 test、typecheck、typecheck:tests、arch:check 通过）；交付状态 `NEEDS_ARCHITECTURE_REVIEW`；已登记 B-06 并委派独立审核 | 总控初查 Git 事实：`ae6e255c..655007e9` 仅 2 个新增文件，工作区干净；测试结论待 QA 复跑 | `Sync架构评审`（#W71）裁决 A–F 与 `Sync验收`（#W72）独立验收进行中；结果回来后更新 T0/合入/启动 W1 决定 |
| 2026-12-16 | T0 独立审核结果与修订 | `Sync验收` #W72：`QA_PASS_WITH_NOTES`（四条命令实跑通过；仅 2 文件、本地单提交；36 导出齐全；测试对 26 个导出与部分联合“恰好性”有盲点，建议补测）。`Sync架构评审` #W71：有条件通过（A–E 裁决记录为 ADR-001..005；F 必须将 `declare function` 改为 `DeriveRemoteMutationSet` 类型别名并加运行时导出守卫）；无需用户裁决。已向 `Sync-T0契约` 派发 #W73 执行 F + QA 补测 | 已记录 ADR 与判定；T0 暂不合入 | 等 #W73 交付 → `Sync验收` 复验 → 满足条件后合并 T0 至集成并启动 W1 |
| 2026-12-16 | T0 复验、验收与合入集成 | T0 修订 `55b436ef`（F 项 + 72 条形状断言 + ExactKinds + 运行时导出守卫）；`Sync验收` #W74 `QA_ACCEPT_WITH_NOTES`：F 项正确落地、7/7 测试、typecheck/typecheck:tests/arch:check 通过、仅 2 文件、变异测试证明断言有约束力；非阻断备注：部分接口/分支仍非全字段级精确断言（建议后续若再改 T0 测试可补）。总控合入 `integration/sync-v2-repair` 生成 merge commit `1d2def86`；合并后在本工作树复跑 `repair-contracts.test.ts` 7/7、typecheck、arch:check 通过 | T0 判定 `VERIFIED`，W0 门禁通过（条件：架构评审条件满足 + QA 独立复验 + 合并后测试通过） | 启动 W1：从最新集成创建 T1/T2/T8/T9 工作树与专项 Agent；未启动前 W1 仍 `PENDING` |
| 2026-12-16 | W1 启动 | 关闭 W0 文档提交 `707f3ab6`；从集成 `707f3ab6` 创建 T1/T2/T8/T9 四个工作树与分支；创建持久成员 `Sync-T1Git`、`Sync-T2索引`、`Sync-T8GitHub`、`Sync-T9加固`；分别委派 #W75、#W76、#W77、#W78 | 工作树均 HEAD=`707f3ab6`；四个任务并行（文件集互斥） | 等待四个任务交付 → 总控逐项初审 → Architecture Reviewer / QA 独立审核 → 按 T1→T2→T8→T9 合并；T2 合并后才启动 W2 |
| 2026-12-16 | T8 审核通过（待按序合并） | T8 交付 `6c1572d2`；`Sync架构评审` #W79 **PASS**（无必须修改项；已知限制接受为接入前复核风险）；`Sync验收` #W80 **QA_PASS_WITH_NOTES**（实跑 20/20 test、typecheck、typecheck:tests；独立 harness 复验 AUDIT-H1/H2、截断/损坏不返回 ok([])、损坏元数据零 DELETE；确认仍未接入 runtime） | 审核均通过；备注登记 B-07；T8 工作区干净，未推送 | 按计划固定合并顺序 T1→T2→T8→T9，T1/T2 尚未交付，暂不提前合入 T8；T9 审核 #W81/#W82 排队中；T1/T2 继续运行 |
| 2026-12-16 | T2 交付与白名单冲突 | T2 提交 `5247b0d8`（19 个白名单文件，S-02/S-28/H1）；交付状态 NEEDS_ARCHITECTURE_REVIEW；自报指定测试 72/72、回归 84/84、typecheck/typecheck:tests/arch:check 通过；复现白名单外 `scan-scope.test.ts` 旧首播用例失败（1 fail，旧断言与新 S-28 行为冲突，该文件不在 T2 白名单）。登记 B-08；委派架构评审 #W83、QA #W84 | 总控确认工作树干净、仅 19 文件、scan-scope 旧用例可复现失败 | 等 #W83 裁决白名单处理与 #W84 独立 QA；T2 暂不合入；T1 继续运行；T9 架构 #W81 PASS，待 #W82 QA |
| 2026-12-16 | T1 交付与已知回归 | T1 提交 `e19dfaf6`（7 个白名单文件；S-03/S-08/S-10）；交付 READY_FOR_REVIEW；自报指定 5 测试文件 44/44、typecheck/typecheck:tests/arch:check 通过；复现既有 `executor.test.ts` 25/26（写后复核走 defaultPin 看不到新对象）。登记 B-09；委派架构评审 #W85、QA #W86 | 总控确认工作树干净、仅 7 文件、指定 5 测试自报待 QA；executor 失败可复现 | 等 #W85 裁决 B-09 与空树 missing 语义 / #W86 独立验收；T1 暂不合入；T9 待 QA #W82、T2 待 #W83/#W84 |
| 2026-12-16 | T9 审核通过（待按序合并） | `Sync架构评审` #W81 **PASS**（S-20/S-21/S-22/S-26/S-27 落实；无必须修改项；三 provider 级内部码不进 error-map、后续 T6/T11 约束记录 ADR-007）；`Sync验收` #W82 **QA_PASS_WITH_NOTES**（实跑 6 文件 51/51、19 文件回归 151/151、typecheck/typecheck:tests/arch:check；独立 harness 复验 XML 实体/WebDAV 逃逸/chunked/严格 base64/重定向头剥离；范围仅 11 白名单文件） | 审核均通过；备注登记 B-10；T9 工作区干净未推送；与 T1/T8 文件零交集 | T9 已获准合并，按固定顺序 T1→T2→T8→T9 在 T1/T2/T8 合并后合入；T2 架构 #W83/QA #W84 与 T1 架构 #W85/QA #W86 进行/排队中 |
| 2026-12-16 | T2 架构评审结果（必须修改） | `Sync架构评审` #W83 对 `5247b0d8` 给出 PASS_WITH_REQUIRED_CHANGES：白名单/冻结面/S-28 播种入口通过；阻断缺陷 B-11 `@$/` 与 osHome 双根混用可写错位置并假成功；授权仅可更新 `scan-scope.test.ts`（B-08）；B-12 要求生产装配不得把未接入 remote 源静默当 absent（显式 unavailable 源），真实内容哈希源列为 W1 出口/S-02 前置。总控已取消失效的 T2 QA #W84，并派 `Sync-T2索引` #W87 追加提交执行修复（含双根真实测试与 scan-scope 更新） | 评审结论已记录；T2 置回 IN_PROGRESS，待 #W87 交付后重新排队 QA | 等 #W87 → QA 复验 → 按 T1→T2→T8→T9 合并；T1 架构 #W85 仍在进行/排队 |
| 2026-12-16 | T1 架构评审 BLOCK | `Sync架构评审` #W85 对 `e19dfaf6` 给出 **BLOCK**：B-09 write-guard/pin 生产写路径全断，必须现在修（总控已按架构裁决授权 write-guard 最小白名单例外，ADR-009）；另要求修 B-13 三项（lockDepth 绕过、空远端残留旧历史、非专属 reset 边界）；接受空树 missing 口径与 read pin 方向；T5/T7 显式 pin 与 T2 内容哈希面需收口。总控已派 `Sync-T1Git` #W88 修订 | 评审结论已记录；T1 置回 IN_PROGRESS，待 #W88 交付后复审/QA；旧 QA 不再适用 | 等 #W88 → 架构复审/QA → 再按序合并；T2 修订 #W87 同步进行中 |
| 2026-12-16 | T1 旧提交 QA_FAIL 与 T2 修订交付 | QA #W86 对旧提交 `e19dfaf6`：指定 5 文件 44/44、typecheck/typecheck:tests/arch:check 通过；但 full `npm test` 中 T1 引入 executor 1 条 + golden-path 8 条失败（基线对照通过），并独立复现空远端残留旧历史缺陷 → `QA_FAIL`（旧提交不再审核；#W88 已启动修订）。T2 #W87 交付 `3271c446`（12 文件修订，20 文件总范围）：双根解析/恢复、unavailable 远程源、scan-scope 更新；自报 87/87 + 92/92；派架构复核 #W89、QA #W90 | T1 仍 IN_PROGRESS（#W88）；T2 置 READY_FOR_REVIEW；T8/T9 保持 READY_FOR_REVIEW 待序合并 | 等 T2 #W89/#W90 与 T1 #W88 结果；按 T1→T2→T8→T9 合并；#W86 旧结果仅作为 T1 修复验证清单 |
| 2026-12-16 | T2 修订审核通过（待按序合并） | `Sync架构评审` #W89 **PASS**：B-11/B-12/B-08 落实，无新阻断；残余路径歧义等登记 B-14。`Sync验收` #W90 **QA_PASS_WITH_NOTES**：T2 9 文件 82/82、+scan-scope 87/87、typecheck/typecheck:tests/arch:check 通过；全量 8969 tests / 8939 pass / 9 fail（7 基线 EPERM symlink + lucide 环境 + R-48 时序项；无 T2 新增失败；executor/golden-path 通过）；独立临时双根 harness 全部通过 | T2 获准合入（B-08/B-11 FIXED；B-12 真实源、B-14 残余仍登记）；T2 工作区干净未推送 | 按固定顺序 T1→T2→T8→T9；T1 #W88 修订未交付前不合入 T2；T8/T9 继续待序；T2 合入后进入 W2（T3∥T4A，需从最新集成建工作树） |

## 7. 架构裁决记录（ADR）

| 编号 | 来源 | 裁决内容 | 对 T1～T11 的约束 |
|---|---|---|---|
| ADR-001（A：导入白名单） | #W71 | 允许 T0 对 §3 直接引用、且允许三文件未导出的既有类型，从定义所在模块做 `import type`；不得做任何运行时（值）导入或 re-export；`repair-contracts.ts` 运行时只允许三个常量数组。属计划内部勘误，无需用户裁决。 | §3 引用的既有类型（`SectionId`、`SyncTask`、`ManifestV2`、`MergeConflictReason`、`DeviceId`、`ContentHash`、`ObjectPath`、`SyncV2ConflictSummary`、`SyncV2ConflictResolveResult`、`MutationLockPort`/`MutationLockContext`、`RemoteObservation`、`LandedObjectRecord`、`RemoteTombstoneFacts`、`RunPendingReport`、`SyncV2RuntimeIntent`、`PersistentTaskQueue`）构成**传递冻结面**；修改其形状/改名/移动须回设计评审。 |
| ADR-002（B：RemoteObservation） | #W71 | `ObservationHandle.remote` 冻结为 `coordinator/safety-gate.ts` 的定义（`status` + `manifest` + 回调时 `manifestHash`）；`providers/observe.ts` 的富观测仅作 diff 内部投影输入。两类型都需要，不合并。 | T6/T11 不得改变 safety-gate 的 `RemoteObservation` 形状；T7 的 `handle.remote` 用冻结形状，diff 所需 `objects` 放有界句柄表内部状态，不扩冻结字段。T5 从 `handle.remote.manifestHash`（`status==='ok'`）取 CAS 期望值，缺失 fail-closed；计划写作 `ObservationHandle.manifestHash` 处按此澄清。 |
| ADR-003（C：§2.3 类型） | #W71 | `ObjectPathResolution`、`ObjectSectionId`、`resolveObjectPath`、`LocalObjectIndex.inspectSection` 属 T2 实现内部/扩展，T0 不必进 `repair-contracts`。 | T2 用冻结的 `LocalObjectObservation`、`LocalObjectIndex.query`、`VersionResolution`、`VersionCatalog` 与既有 `SectionId` 实现；T3/T5 若确需 `inspectSection` 等跨任务接口，按冻结契约变更回设计评审。 |
| ADR-004（D：PersistedSyncTask 扩展） | #W71 | 扩展字段所有权在 `state/task-queue.ts` 的 `PersistedSyncTask`，T0 不新增；`SyncTask.state` 六值不变。 | T4B 新增 `cancelRequestedAt?`；T5 仅在其幂等结算确需持久顺序时才加 `settleSeq?`；`supersededBy?` 无转移规则/消费者，任何任务不得顺手实现（建议计划删除或标注保留待评审）。 |
| ADR-005（E：未使用 import） | #W71 | §3 示例中的 `MutationLockToken` 未被任何 §3 声明使用，T0 省略该 import 正确，无需改动。 | 后续任务从 `utils/env-lock.ts` 自取所需 token 类型，不从 `repair-contracts.ts` 导入；不得为“对齐示例”制造未使用导入。 |
| ADR-006（F：deriveRemoteMutationSet） | #W71 | `export declare function` 会在类型层伪造运行时值导出（实际运行时不导出），不可接受。T0 必须改为 `export type DeriveRemoteMutationSet = (input: { groupId; sectionId; landed; observed; baseline }) => RemoteMutationSet;`（字段与 §3 原签名一致），并增加运行时导出守卫测试断言仅三个常量导出；属签名承载形态勘误，不改语义，无需用户裁决。 | T5 在 `src/sync/v2/engine/remote-mutation.ts` 导出运行时 `deriveRemoteMutationSet` 且签名满足 `DeriveRemoteMutationSet`；任何任务禁止从 `repair-contracts.ts` 以值导入该函数。 |
| ADR-007（T9 错误码层级与后续约束） | #W81 | T9 新增的 `xml-entity-invalid`、`base64-invalid`、`webdav-path-rejected` 是 provider 级内部错误码，不进 `docs/contracts/sync-v2-error-map.md`（该文档只登记宿主 HTTP 错误信封/锁码）；由总控在 T9 证据/迁移说明及 CHANGELOG 记录。 | T6 观测错误分类不得把 `protocol` 类的 `xml-entity-invalid`/`base64-invalid`/`webdav-path-rejected`/`chunk-pointer-invalid` 误归为可重试 `network`/`auth`；T11 完整性门不得改变 chunked 指针/域校验语义；后续改 `http.ts` 重定向必须保持“跨域白名单”fail-closed，禁止退回黑名单或把敏感头加回白名单；WebDAV 兼容性收窄与 chunked 存量碰撞迁移风险须在文档中如实保留。 |
| ADR-008（T2 根语义、白名单例外与远端源） | #W83 | (1) pluginData 的 ObjectPath 根必须解析：`@$/rel` 指向 `$DSH_HOME` 根，裸 `rel` 指向 osHome 根；查询/恢复/删除必须按同一解析结果选 fs 与解码后的磁盘路径，写后校验不得读同一错误位置；(2) 授权 T2 仅更新白名单外 `src/sync/v2/engine/scan-scope.test.ts` 至 S-28 新语义（保留显式播种验证，不删除断言）；(3) 生产装配在真实 remote-commit-tree 源接入前必须显式注入 unavailable 源，使无其它证据时返回 `undetermined`，不得静默当作 `absent`。 | T2 必须完成 B-11/B-08/B-12 后由 QA 复验再合入；后续 T3/T4A/T5 使用 LocalObjectIndex 必须依赖修复后的双根语义；真实 pinned 远程树 {path, ContentHash} 源（T1/T5 提供内容哈希面）为 S-02 完全验收与 W1 出口前置；未接线前 S-02 不得标 VERIFIED；`pluginFiles`/`extras` 无前缀 ObjectPath 歧义与 symlink/非常规文件策略按 #W83 记录为已知限制。 |
| ADR-009（T1 write-guard 写后复核与固定 pin） | #W85 | 架构评审判定 B-09 必须现在修，不得带失败合入或推给 T5（T5 白名单不含 write-guard）；总控授权 T1 最小白名单例外：在 T1 白名单外增加 `src/sync/v2/providers/write-guard.ts` 与 `write-guard.test.ts`。约束：不改冻结 SyncProvider 签名、不移动 defaultPin、不读共享工作树/HEAD 冒充远端；单写用本次写后得到的远端提交/验证 pin 复核；批写不得在旧轮次 pin 上复核，复核语义延后到 flush/push 成功后（或由 provider 提供待验证视图/钩子并在报告中明确），不得静默跳过；删除同样以写后远端真值复核不存在。 | T1 #W88 必须补真实 GitProvider 的 writeGuarded（单写/批写+flush/删除）测试并恢复 `executor.test.ts` 26/26（不得改该测试）；T5/T7 后续必须显式传 ProviderReadPin、不得依赖可变 defaultPin；T5 仍负责 exec 与轮次 pin 接线；T1 `write` 返回 blob oid 不透明 version，不是 ContentHash；T2 的 remote-commit-tree 内容哈希面仍需 T1/T5 补；空树 missing 语义已接受。 |
| ADR-010（T1 provider stack 写后验证例外） | #W91 | 生产 runtime 经 `composeProviderStack` 包装 provider；B-09 的 post-write 验证钩子必须在 stack 层暴露，且加密/分块经 stack 时必须保持与 write-guard body 相同的**逻辑明文哈希域**。总控授权 T1 额外最小白名单：`src/sync/v2/security/provider-stack.ts` 与 `src/sync/v2/security/provider-stack.test.ts`（保留 ADR-009 的 write-guard.ts/.test.ts）；暂不授权修改 chunked-provider.ts/encrypted-provider.ts（与已批 T9 分支重叠，若必须改先报告评审）。 | stackProvider 仅在 inner 支持钩子时暴露 `openWritePostVerify`：批写返回 deferred（由 GitProvider.flushBatch 在 push 后核验所有物理暂存写/删，批内不得读旧 pin）；非批单写/单删用本次验证 pin，在 stack 层以同参数加密/分块包装得到明文逻辑读取，不得直接转发原始物理字节、不得移动 defaultPin/读工作树/HEAD；必须补真实 stack 测试（`composeProviderStack(raw, {chunking:true})` 及至少一组加密+分块组合）并经 executor/runtime 真实链路与 golden-path/full test 验证；T5/T7 仍必须显式 pin，写前预检读 defaultPin 的交接约束保留。 |
| ADR-011（T1 defaultPin 固定与 golden-path S6 最小适配） | #W94 | `openWritePreVerify` 不得修改 defaultPin（计划 §2.5）：写前预检时显式 fetch 的新鲜 pin 只用于本次预检 pinned 视图；成功或失败的预检、单写/批写/flush/remove 均不得移动 defaultPin。golden-path S6 在 `writeGuarded` 后依赖 defaultPin 自动推进的旧断言不再适用；总控授权 T1 仅对该测试 S6 做最小适配（`writeGuarded` 后显式 `openRemotePin()` 或传显式 pin 再 `checkIntegrity`，并注明 T5/ObservationHandle 将管理轮次 pin），其余断言/测试不动。 | T1 #W99 必须移除 defaultPin 刷新、把 pre-verify 测试改为断言 defaultPin 前后不变、处理 openRemotePin 后 lastPostWritePin 陈旧；QA 验证 golden-path 9/9、全量无 T1 新增失败；T5/T7 后续必须以 ObservationHandle/显式 ProviderReadPin 管理轮次读视图，不得回调 defaultPin；若其它测试依赖自动推进须先报告评审。 |
| ADR-012（W1 四任务合入后的 B-12 处置与 W2 启动） | 总控（用户授权自主决策） | W1 的 T1/T2/T8/T9 已按固定顺序合入并通过各自合并后验证；W1 结束全量测试仅剩 7 条 Windows EPERM symlink + 1 条 lucide 环境项（9037/9008/8，无 Sync V2 新增失败）。但 B-12（真实固定 pin 的 remote-commit-tree `{path, ContentHash}` 源生产注入）仍未完成，按 ADR-008 S-02 不得标 VERIFIED、W1 出口保持挂起；鉴于 T2 已合入且 W2 依赖仅为 T2，按计划启动 W2（T3 ∥ T4A）。 | B-12 作为 T5 强制交接项：在 runtime/provider 栈/显式 ProviderReadPin 生命周期接线中实现真实 source（读取固定 pin tree、按逻辑明文域 `hashBytes` 得到 ContentHash、覆盖加密/分块 stack）、注入 `makeSyncV2Engine`/`makeHostRestoreVersion` 生产装配并补真实 stack/pin 测试；T5 交付报告必须单列 B-12 关闭证据，架构评审复核后 W1 才可改 VERIFIED；在此之前 S-02 保持未关闭。 |
| ADR-013（T4A 测试白名单例外） | #W108 | 授权 T4A 对白名单外 `src/sync/v2/engine/host-restore.test.ts` 做最小更新：仅把 A9 用例的锁注入改为 `lockScope` + `bindSyncV2LockContext`，保留 `acquireCalls === 1` 与最终恢复断言，不削弱覆盖；这是 `host-restore.withMutationGate` 由直通改为 fail-closed/scope 执行后的必要测试适配。其余白名单外测试不得修改。 | T4A 修订 #W111 必须保留该最小改动并确保未改其它断言；T4B 接入协调器时不得回退 fail-closed 语义；`SyncV2LockScope` 由 host-run/host-restore 以冻结类型导入，lock-scope 本地结构兼容实现无需改 T0 契约。 |
| ADR-014（T3 冲突归属 sectionId 最小契约扩展） | #W112 | 修正 #W112 阻断：`pluginData/pluginFiles/pluginAssets/extras` 共享 `base=''`，冲突记录无属主信息会导致非属主 root Section 误消费/删除/重开他区冲突。授权 T3 在白名单外对 `src/sync/v2/repair-contracts.ts` 做最小契约扩展：在 `StoredConflictRecordV2`（及执行器上报输入 `StoredConflictRecord`/兼容类型）增加可选 `sectionId?: SectionId`（`SectionId` 已 type-only 导入，属类型级向后兼容扩展，不改变既有字段/判别成员/运行时导出）；`StoredConflictRecord`/执行器记录时写入本任务 `item.sectionId`，冲突库持久化并在 `conflictId`/归属校验中使用；执行器过滤冲突评估集时必须只让属主 Section 消费/清理/重开/执行远端写删。 | T3 #W116 必须实现并补跨 root 分区测试：pluginData/pluginAssets 的 open/pending（delete/keep-local/use-remote）冲突，非属主 root Section（单独及同轮多 root）不得调用 provider/local 写删、不清记录、不 supersede；属主 Section 才执行并收敛。对缺少 `sectionId` 的旧记录：只允许在有明确归属证据（如带 sectionId 的对象条目/清单）时消费；共享根歧义路径必须 fail-closed，不得由任意 root Section 清理/重开/删远端（S-17 同理）；/conflict 响应兼容字段保留。T4B/T5 仍需完成 B-16 锁注入；修改 repair-contracts 后须跑 repair-contracts 测试与全量 typecheck/arch。 |
