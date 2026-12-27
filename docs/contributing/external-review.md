# 外部 PR 审核索引（external-review）

> 定位：文档维护、版本与协作规范 ｜ 真源：scripts/ 与 .github/ ｜ 最后核对：2026-12-27
>
> **定位**：维护者内部审核索引（对外透明可读，不作为外部贡献者前置阅读要求）。
> 本文**不复述**任何架构规则正文，仅提供风险分类、权威文档指针与评审分流；具体设计约束以右侧指向的权威文档为准。

## 1. 风险分类与必查索引

| 风险等级 | 涉及目录 / 特性 | 必查项目 | 权威文档指针 | 额外验证 / 审批要求 |
|---|---|---|---|---|
| **高（数据与安全）** | `src/security/`、导出加密、凭据槽位、日志脱敏 | 零默认导出凭据、密钥内存生命周期、ZIP 防护、错误脱敏 | [backup-restore.md](../architecture/backup-restore.md)、[SECURITY.md](../../SECURITY.md) | 完整安全单测 + **必须维护者批准** |
| **高（持久化与恢复）** | `src/core/`（导出/导入/恢复/回滚点）、文件原子写 | Dry-run 零写入、先快照后写入、WAL/回滚补偿、原子写工具复用 | [backup-restore.md](../architecture/backup-restore.md)、[recovery.md](../architecture/recovery.md)、[recovery-rules.md](../architecture/recovery-rules.md) | 对应模块回归 + 异常恢复用例 + **必须维护者批准** |
| **高（同步与冲突）** | `src/sync/`、Git/WebDAV/S3/Gist 传输、自动同步 | 双基线合并、无祖先不猜测覆盖、状态机表驱动 | [sync.md](../architecture/sync.md)、[sync-rules.md](../architecture/sync-rules.md) | 内存 Git 替身测试；改 S3/OSS 需跑 `npm run oss:check` + **必须维护者批准** |
| **中高（契约与路由）** | `src/schema/`、`src/routes/`、`src/adapters/`、插件数据目录 | 分区三处对齐、路由走 `kit.ts` `endpoint()`、向后兼容判定 | [core.md](../architecture/core.md)、[docs/contracts/](../contracts/README.md) | `tests/route/` 与 `tests/conformance/` + **必须维护者批准** |
| **中（客户端与跨平台）** | `src/client/`、`src/ui/`、`process.platform` 分支 | 逻辑沉淀在 `src/ui/`、禁跨端复制、client bundle 自包含 | [client-ui.md](../architecture/client-ui.md)、[DESIGN.md](../../DESIGN.md) | `npm run build` + `bundle-selfcontained.test.ts` + `check:css` + 双平台 CI 绿灯 |
| **低** | 文档、`README*`、既有范围单测补充 | 符合唯一归属、无失效路径、未夹带无关改动 | [doc-maintenance.md](./doc-maintenance.md) | `npm run check:all` |

## 2. 架构讨论与阻塞红线

涉及以下变更的外部 PR，若事前未在 Issue / Discussions 对齐方案，**先暂停合入并转入方案确认**：

- 修改 `docs/contracts/` 对外格式、`SECTION_IDS`、HTTP 路由表或 CLI 对外参数/输出。
- 修改 `src/routes/kit.ts` 访问围栏、`scripts/repo-shape.mjs` 依赖白名单或 `config/dependency-cruiser.cjs` 分层规则。
- 跨模块大重构或拆分核心大文件（评审裁决口径见 [core.md](../architecture/core.md) §7）。

## 3. 设计不合理但代码已完成 PR 的处置

1. **先定性，不纠缠细节**：直接点明其与 [core.md](../architecture/core.md) §7（优先序 / 抽象准入）或安全不变量的具体冲突，不做无意义的逐行风格挑刺。
2. **给出最小挽救路径**：若核心意图成立，明确指出需要调整的层级或可复用的现有模块，由作者修改或维护者接手重构后合入。
3. **礼貌关闭与归档**：若与项目安全红线或产品边界冲突，说明理由并感谢贡献后关闭；属功能范围外时按 [issue-tracker.md](../agents/issue-tracker.md) 记录至 `docs/out-of-scope/`。

## 4. 合并与发版收口

- 外部 PR 不要求自带版本号变更；`CHANGELOG.md` 的 `## [Unreleased]` 条目可由维护者在合并前或发版收口时协助补齐。
- 关联 Issue 使用 `Refs #N`，合并后按 [pr-workflow.md](./pr-workflow.md) 与 [versioning.md](./versioning.md) 推进 `awaiting-release` → 发版 → `fixed`。
