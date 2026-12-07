<!-- repo: xiajiajun516/dsh-config-manager —— 本文件的 gh 命令统一带 --repo 这段 -->
# Issue 回复队列

> 只记**还欠一条回复**的 issue；回完就删行 —— 历史在 issue 评论与 `git log -p -- .dsh/issue-ledger.md`。
> 处理状态在 issue 标签上（词汇见 `docs/agents/triage-labels.md`），本文件只记两个状态；用法见 skill `issue-intake-response`。

| issue | 症状 | 状态 | 修复提交 | 更新 |
|---|---|---|---|---|
| 158 | 未落地守卫缺出口：force 不免除、状态位借 conflict、加密通道盲区 | awaiting-release | d155547a | 2026-11-30 |
| 164 | 文件类分区只 warning 不脱敏，ZIP 内含可用 OAuth token | awaiting-release | 54559bf5 | 2026-12-02 |
| 163 | 记忆数据默认不随自动备份导出（memory role 缺失） | awaiting-release | 58434b60 | 2026-12-02 |
| 162 | boot-state 恒 ok:false，空原因误给 restore-last-good | awaiting-release | 76c46310 | 2026-12-02 |
| 165 | 同步通道文件类分区仍上游明文（与 164 同根因另一半） | awaiting-release | e87552ee | 2026-12-02 |
| 166 | ADV-15：加密远端清单不可见时 push 未整轮拒绝（预先存在红） | awaiting-release | 842d7218 | 2026-12-02 |
| 169 | 自动同步 push 纯传输失败每次新造 NEEDS_ATTENTION 事故并在重启后升 SAFE MODE；未阻断时横幅误报「配置修改已被保护」 | awaiting-release | pending | 2026-12-06 |

## 环境页 backlog（非 GitHub issue，待立项）

> 来源 = `docs/evidence/environment-ui-wiring.md` §8。用户已裁：39 条全收 backlog、本轮不修；此处只记 3 条 P0，其余 36 条留在该证据文档。
> 与上方队列的差别：这些**没有 issue 号**，欠的不是 reporter 回复，是一次立项。

| 编号 | 症状 | 证据 | 状态 | 登记 |
|---|---|---|---|---|
| env-P07 | 当前档案在环境页永远删不掉：路由前置拒绝在跑实例，而当前档案行不渲染停止按钮 ⇒ 无路可走 | `src/routes/profiles.ts:214` + `src/client/environment/EnvironmentPanel.tsx:468` | backlog（P0） | 2026-12-08 |
| env-I11 | 写盘互斥只在同 key 生效：12 个 `WRITE_KEY` 共用单槽、`withRecoveryWrite` 无在飞检查 ⇒ 跨 key 可并发两写 | `src/client/recovery/use-recovery-write.ts:15-31,51-58` + `src/client/run-store.ts:1904-1916` | backlog（P0） | 2026-12-08 |
| env-D04 | 覆盖面体检「对账模式」整套死码：端点显式 501、`buildCompareView` 与九条中英文案齐备、客户端零入口 | `src/routes/audit.ts:255-258` + `coverage-audit-view.ts:612` + `CoverageAuditCard.tsx`（无 import） | backlog（P0） | 2026-12-08 |
