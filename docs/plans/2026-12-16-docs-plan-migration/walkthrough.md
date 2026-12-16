# Walkthrough — 架构区计划类文档迁入 docs/plans

> 状态：done

## 1 改动

按「有起止的过程记录」这一口径，把 `docs/architecture/` 中不再属于「当前实现」的 6 份文档迁入 `docs/plans/` 对应日期的历史计划目录（保留原文件名，正文结论不变）：

- `p0-remediation-plan.md`、`p0-remediation-plan-review.md`、`p0-remediation-ledger.md`、`p0-remediation-phase1b-dispatch.md` → `docs/plans/2026-12-05-p0-remediation/`
- `data-dirs-v3-migration-plan.md` → `docs/plans/2026-12-05-data-dirs-v3-migration/data-dirs-v3-migration-plan.md`
- `client-dependencies.md`（头部已标「一次性交接输入，不是当前规范」）→ `docs/plans/2026-11-08-client-dependencies/client-dependencies.md`

同步更新：

- 活跃文档引用：`docs/architecture/README.md`（删去迁移行及两条过时的 `architecture-invariants-audit.md`、`p0-remediation-preflight-2026-12-05.md` 行，加一条归属提示）、`docs/architecture/client-ui-rules.md`、`docs/index.md`、`docs/contributing/doc-quality.md`、`AGENTS.md`、`docs/plans/README.md`（追加 2026-12-16 迁移映射）、迁移文档内部的跨文档路径与两份旧计划中的指针。
- `scripts/repo-shape.mjs`：`ARCHIVE_LIKE_BASELINE` 清空（5 份存量已迁出），模式补 `plan\.md$`，错误提示改为计划/派工/交接类进 `docs/plans/`、审计类进 `docs/audits/`；`tests/repo-shape-guards.test.ts` 同步断言。
- `src/` 与 `tests/` 注释中的旧文档路径更新到新位置。
- 重新生成 `docs/audits/agent-context-inventory.generated.md`（109 文件，doc/plan 迁移后移出盘点）。

未迁移（按各自归属保留）：`docs/audits/` 审计快照、`docs/evidence/` 规则证据、`docs/contracts/` 对外契约、`docs/known-issues/` 活台账、`docs/agents/` 协作流程；`docs/archive/` 与 `docs/audits/` 历史快照中的旧路径引用按只读原则未回改。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 路径与索引守卫 | `node scripts/check-doc-paths.mjs` | PASS：scanned=52，missing=0；partitions=8/8，unlisted=0 |
| 计划守卫 | `node scripts/check-plans.mjs` | PASS：`plans: 16 个计划目录（archive 0）；OK` |
| AGENTS 预算 | `node scripts/check-agents-budget.mjs` | PASS：`7572 B / 12288 B；条数 26 / 36；指针 30 条；OK` |
| prose 防复述 | `node scripts/check-prose-duplication.mjs` | PASS |
| 相关单测 | `node --test tests/repo-shape-guards.test.ts tests/check-plans.test.ts` | PASS：21 tests / 21 pass / 0 fail |
| 旧路径残留扫描 | `git grep -n "docs/architecture/p0-remediation"` 等三条旧路径检索（排除 `docs/plans`、`docs/audits`、`docs/archive`） | 0 命中 |
| 全量门 | `npm run check:all` | 首次因本轮计划文档 1 处 MD009 尾随空格失败；修复后复跑 **PASS，exit 0** |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 6 份文档已 `git mv` 到 `docs/plans/` 三个日期目录；`docs/architecture/` 中已无这些文件；`check-plans` 16 个目录通过 |
| AC2 | PASS | `docs/architecture/README.md` 已删迁移行与过时行；`docs/index.md`、`client-ui-rules.md`、`doc-quality.md`、`docs/plans/README.md` 引用已更新；`check-doc-paths` missing=0 |
| AC3 | PASS | `ARCHIVE_LIKE_BASELINE = []`、模式与提示已更新；`tests/repo-shape-guards.test.ts` 通过 |
| AC4 | PASS | 活跃文档 / `src/` / `tests/` / `scripts/` 无旧路径引用；inventory 109 文件，`--check` 随 `check:all` 通过 |
| AC5 | PASS | 相关单测 21/21、`check:all` 通过；walkthrough 已写并提交 |

## 4 未验证 / 遗留

- 未跑全量 `npm test`（本轮为文档迁移、路径引用、注释与守卫测试改动；已跑相关单测、类型检查与 `check:all`）。
- `docs/plans/` 下三个迁移目录按历史目录处理（日期早于 2026-12-15），未补造三件套；如需归档再单独处理。
- `docs/audits/` 与 `docs/archive/` 历史快照中仍保留少量旧路径文字（只读快照，按约定不回改）。
