# 把架构区的一次性计划类文档迁入 docs/plans

**Goal:** 整理 `docs/`：把 `docs/architecture/` 里属于「有起止的过程记录」的计划、评审、台账、派工方案、迁移计划与一次性交接清单迁入 `docs/plans/` 下的历史计划目录，并同步活跃文档、脚本、测试与引用。

## 0 已核实事实

| # | 事实 |
|---|---|
| 1 | `docs/architecture/` 中有 5 份计划类文档：`p0-remediation-plan.md`、`p0-remediation-plan-review.md`、`p0-remediation-ledger.md`、`p0-remediation-phase1b-dispatch.md`、`data-dirs-v3-migration-plan.md`；均创建于 2026-12-05，前四份同属 P0 整改 |
| 2 | `docs/architecture/client-dependencies.md` 头部明确「一次性交接输入，不是当前规范（2026-10 复核）……不要在这里新增内容」，但文件仍留在当前实现分区 |
| 3 | `scripts/repo-shape.mjs` 的 `ARCHIVE_LIKE_BASELINE` 正登记上述 5 份存量文件；`docs/architecture/README.md` 还保留这些行以及已不存在的 `architecture-invariants-audit.md`（在 docs/audits）与 `p0-remediation-preflight-2026-12-05.md` 两行 |
| 4 | 引用分布在 `docs/index.md`、`docs/architecture/README.md`、`docs/architecture/client-ui-rules.md`、`docs/contributing/doc-quality.md`、`src/` 注释、`tests/` 注释、`scripts/repo-shape.mjs`、`tests/repo-shape-guards.test.ts`、几份旧计划与审计快照中 |
| 5 | `docs/audits/`、`docs/evidence/`、`docs/contracts/`、`docs/known-issues/` 的文档属于审计快照 / 规则证据 / 对外契约 / 活台账，不按计划迁移；历史归档 `docs/archive/` 正文不改写 |

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 迁移 6 份文件：4 份 P0 文档进 `docs/plans/2026-12-05-p0-remediation/`（保留原文件名）；`data-dirs-v3-migration-plan.md` 进 `docs/plans/2026-12-05-data-dirs-v3-migration/`；`client-dependencies.md` 进 `docs/plans/2026-11-08-client-dependencies/` | 目录日期取各自创建日；保留原文件名可避免历史文档内部交叉引用失真，历史目录不强制补齐三件套 |
| 2 | 不动这些文档的技术结论，只迁移文件并修正指向它们的路径引用 | 迁移不属于改写历史；结论与证据原样保留 |
| 3 | `scripts/repo-shape.mjs` 把 `ARCHIVE_LIKE_BASELINE` 清空（存量已全部迁出），错误提示改为「计划/派工/交接类进 docs/plans/，审计类进 docs/audits/」；同步更新 `tests/repo-shape-guards.test.ts` | 棘轮只减不增；防止以后再往当前实现分区放计划类文档 |
| 4 | `docs/architecture/README.md` 删除迁移走的 6 行与两条已过时行（`architecture-invariants-audit.md`、`p0-remediation-preflight-2026-12-05.md`）；`docs/index.md`、`client-ui-rules.md`、`doc-quality.md` 更新指针 | 当前实现分区回到「现在的形状」；路径守卫与两跳索引继续绿 |
| 5 | 历史审计快照（`docs/audits/`）与 `docs/archive/` 的旧路径引用不改；旧计划文档中的引用只做必要路径修正 | 冻结/快照区不回改；避免把历史记录当成活文档 |
| 6 | 不移动 `docs/audits/`、`docs/evidence/`、`docs/contracts/`、`docs/known-issues/` 与 `docs/agents/` 下文档 | 它们分别是审计快照、规则证据、对外契约、活台账、协作流程，各有既定守卫与归属 |

## 2 改动面

- 迁移 6 份文档到 `docs/plans/` 下三个历史目录（`git mv`）。
- 更新路径引用：`docs/architecture/README.md`、`docs/architecture/client-ui-rules.md`、`docs/index.md`、`docs/contributing/doc-quality.md`、`docs/plans/README.md`、迁移文档内部路径、`src/` 注释、`tests/` 与 `scripts/repo-shape.mjs`、旧计划中的必要路径。
- 重新生成 `docs/audits/agent-context-inventory.generated.md`。
- 文档面：`docs/architecture/README.md`、`docs/architecture/client-ui-rules.md`、`docs/index.md`、`docs/contributing/doc-quality.md`、`docs/plans/README.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 6 份文档已从 `docs/architecture/` 迁到 `docs/plans/` 对应日期目录，原文件不再存在于 architecture；`check-plans` 通过 |
| AC2 | `docs/architecture/README.md` 不再列出迁移文档与两条过时行；`docs/index.md`、`client-ui-rules.md`、`doc-quality.md`、`docs/plans/README.md` 引用已更新且 `check-doc-paths` missing=0 |
| AC3 | `repo-shape` 的 `ARCHIVE_LIKE_BASELINE` 清空、提示与测试更新；`tests/repo-shape-guards.test.ts` 通过 |
| AC4 | 迁移后活跃文档无失效路径；`src/` / `tests/` 注释中的旧路径更新到新位置；agent-context inventory 重生成且 `--check` 通过 |
| AC5 | 相关单测（check-plans / check-skills / repo-shape-guards）与 `npm run check:all` 通过；`walkthrough.md` 写清证据并提交 |

## 4 非目标

- 不把 `docs/audits/`、`docs/evidence/`、`docs/contracts/`、`docs/known-issues/` 的文档迁入 `docs/plans/`。
- 不改写 `docs/archive/` 或 `docs/audits/` 历史快照中的旧路径引用。
- 不补齐历史计划的三件套文件、不归档现有计划、不改动 P0 之外的产品代码。
