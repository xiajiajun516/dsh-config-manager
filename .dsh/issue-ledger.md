<!-- repo: xiajiajun516/dsh-config-manager —— 本文件的 gh 命令统一带 --repo 这段 -->
# Issue 回复队列

> 只记**还欠一条回复**的 issue；回完就删行 —— 历史在 issue 评论与 `git log -p -- .dsh/issue-ledger.md`。
> 处理状态在 issue 标签上（词汇见 `docs/agents/triage-labels.md`），本文件只记两个状态；用法见 skill `issue-intake-response`。

| issue | 症状 | 状态 | 修复提交 | 更新 |
|---|---|---|---|---|
| 239 | `dsh.dataDirs` 协议外迁至独立仓库并收紧插件相对路径校验 | awaiting-release | 0ff1cd25 | 2026-12-26 |
| 241 | 同步 2.0 拉取 `plugins` 分区遇到 `Warning` 项失败及桌面端内置补丁层漏读 | awaiting-release | 56f50ac7 | 2026-12-26 |
| 242 | `settings` 分区 `value` 为 `undefined` 的命名空间导出缺键导致永久未落地 | awaiting-release | bffed304 | 2026-12-26 |

## 环境页 backlog（非 GitHub issue，待立项）

> 来源 = `docs/evidence/environment-ui-wiring.md` §8。用户已裁：39 条全收 backlog、本轮不修；此处只记 3 条 P0，其余 36 条留在该证据文档。
> 与上方队列的差别：这些**没有 issue 号**，欠的不是 reporter 回复，是一次立项。

| 编号 | 症状 | 证据 | 状态 | 登记 |
|---|---|---|---|---|
| env-P07 | 当前档案在环境页永远删不掉：路由前置拒绝在跑实例，而当前档案行不渲染停止按钮 ⇒ 无路可走 | `src/routes/profiles.ts:214` + `src/client/environment/EnvironmentPanel.tsx:468` | **已修**：路由只拦「别的实例」（`8762d0c3`）+ 后果文案与二次确认（`f4a8dafe`） | 2026-12-08 |
| env-I11 | 写盘互斥只在同 key 生效：12 个 `WRITE_KEY` 共用单槽、`withRecoveryWrite` 无在飞检查 ⇒ 跨 key 可并发两写 | `src/client/recovery/use-recovery-write.ts:15-31,51-58` + `src/client/run-store.ts:1904-1916` | **已修**：族级互斥（`9f928448`），槽位逻辑下沉（`e0a9dcc1`）；硬验收 `disk-cleanup` 与 `lock-recover` 互不阻塞 | 2026-12-08 |
| env-D04 | 覆盖面体检「对账模式」整套死码：端点显式 501、`buildCompareView` 与九条中英文案齐备、客户端零入口 | `src/routes/audit.ts:255-258` + `coverage-audit-view.ts:612` + `CoverageAuditCard.tsx`（无 import） | backlog（P0）——**不是接线活**：服务端 501，缺「和谁对账」的产品定义 | 2026-12-08 |

## 收尾队欠账（等待外部依赖，非本队可推进）

> 写法约定：状态只写「等待外部依赖」或「可开工」。**不写「已在修」**——没人推的时候那三个字最骗人。

> 2026-12-13 结清：下面两条的「外部依赖」（他人未提交的 `M` 文件）已随各自作者提交而解除，且两条都已消失——
> `typecheck:tests` 6 条随 `plugin-data-areas-manifest.test.ts` 的提交转绿（`check:all` 的 typecheck 为 0）；
> 死键 `adapter.pluginDataOwnerConvergeable` 已由作者删除（`grep` 0 命中）。本区暂空，表格一并清掉。
