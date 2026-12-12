<!-- repo: xiajiajun516/dsh-config-manager —— 本文件的 gh 命令统一带 --repo 这段 -->
# Issue 回复队列

> 只记**还欠一条回复**的 issue；回完就删行 —— 历史在 issue 评论与 `git log -p -- .dsh/issue-ledger.md`。
> 处理状态在 issue 标签上（词汇见 `docs/agents/triage-labels.md`），本文件只记两个状态；用法见 skill `issue-intake-response`。

| issue | 症状 | 状态 | 修复提交 | 更新 |
|---|---|---|---|---|
| 164 | 文件类分区只 warning 不脱敏，ZIP 内含可用 OAuth token | awaiting-release | 54559bf5 | 2026-12-02 |
| 163 | 记忆数据默认不随自动备份导出（memory role 缺失） | awaiting-release | 58434b60 | 2026-12-02 |
| 162 | boot-state 恒 ok:false，空原因误给 restore-last-good | awaiting-release | 76c46310 | 2026-12-02 |
| 165 | 同步通道文件类分区仍上游明文（与 164 同根因另一半） | awaiting-release | e87552ee | 2026-12-02 |
| 166 | ADV-15：加密远端清单不可见时 push 未整轮拒绝（预先存在红） | awaiting-release | 842d7218 | 2026-12-02 |
| 169 | 自动同步 push 纯传输失败每次新造 NEEDS_ATTENTION 事故并在重启后升 SAFE MODE；未阻断时横幅误报「配置修改已被保护」 | **代码未修**（confirmed + ready-for-agent，已立项与 174 同族） | — | 2026-12-13 |
| 174 | 面板「立即备份」失败一次整库锁进 SAFE MODE（0.13.0 仍复现，与 #76 不同成因） | needs-triage → 已立项（与 169 同族，失败分档） | — | 2026-12-13 |
| 178 | 基线过旧时「跟随远端删除」静默失效 | needs-triage（欠分类回复） | — | 2026-12-13 |
| 180 | workspaces 分区三方合并丢 `archivedSessionIds` / `pinnedSessionIds` | needs-triage（欠分类回复） | — | 2026-12-13 |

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

| 项 | 症状 | 已查明的改法 | 状态 |
|---|---|---|---|
| `typecheck:tests` 剩 6 条 | 全在 `tests/core/plugin-data-areas-manifest.test.ts`（该文件自 12-06 起是他人未提交改动，`M`） | ① `dataAdapter.preview(ctx, …)` / `assetAdapter.preview(ctx, …)` → 加可选调用 `preview?.(…)`（`preview` 是适配器可选方法）；② `{ includeSecrets: false, defaultSelection: false }` 里的 `defaultSelection` 不是 `ExportOptions` 字段（它是 `src/ui/selection-model.ts` 的函数），删掉或改 `only` | **等待外部依赖**：等 plugin-data P2 线落地后再修 |
| 死键 `adapter.pluginDataOwnerConvergeable` | `src/adapters/messages.ts:60`（zh）/ `:167`（en），全仓零引用（除这两处定义）；en 版「off by default in this release」已不成立（开关随 `7b1fcb2e` 删除） | 删掉这两条键。**已核实不违反冻结指纹**：`src/core/engine-locale.test.ts` 不含该键（`grep` 0 命中），删后守卫仍 18/18 绿 | **等待外部依赖**：`messages.ts` 仍是他人未提交改动（`M`，mtime 停在 14:49），单独提交这两行会连带他的改动，必须等他提交后删 |

