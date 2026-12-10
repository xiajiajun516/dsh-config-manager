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
