# Walkthrough — 计划工作流加固

> 状态：done

## 1 改动

- `scripts/check-plans.mjs` 新增文档面校验：新计划 `implementation_plan.md` 必须有 `- 文档面：…` 行；行内反引号点名的 `.md` 必须存在，写「无」可通过。
- `scripts/check-plans.mjs` 新增归档校验：允许 `docs/plans/archive/`（要求含 `README.md`）；归档目录只允许 `README.md` 与 `<YYYY-MM-DD>-<slug>/`；历史归档只校验命名，2026-12-15 起的归档计划必须三件套齐全且 `walkthrough.md` 状态为 `done` / `stalled` / `abandoned`。返回值与 CLI 输出增加 `archivedDirs` 计数。
- `tests/check-plans.test.ts` 增至 14 条用例，覆盖文档面缺失/引用不存在/写「无」、归档命名与完备性/状态终态，以及 `checkPlans` 对真实文件内容的读取。
- 规则同步：`docs/plans/README.md` 补 TDD/worktree 实施口径、归档流转与校验清单；新增 `docs/plans/archive/README.md`；项目 skill `plan-writing` 同步文档面与归档步骤。
- 给 `2026-12-15-plan-workflow-kit/implementation_plan.md` 补上文档面行，使其满足新机检；重新生成 `docs/audits/agent-context-inventory.generated.md`（skill 内容变化，111 文件）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 计划守卫 | `node scripts/check-plans.mjs` | PASS：`plans: 8 个计划目录（archive 0）；OK` |
| 计划守卫单测 | `node --test tests/check-plans.test.ts` | PASS：14 tests / 14 pass / 0 fail |
| 测试类型检查 | `npm run typecheck:tests` | PASS，exit 0 |
| 新文档体例 | `npx markdownlint-cli2 --config config/markdownlint-cli2.jsonc --no-globs docs/plans/README.md docs/plans/archive/README.md "docs/plans/_template/*.md" "docs/plans/2026-12-15-plan-workflow-hardening/*.md"` | PASS：0 issues |
| 全量门 | `npm run check:all` | PASS，exit 0（含 typecheck、docs 全链与 agent-context inventory 校验） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 文档面缺失/引用不存在用例与夹具校验均报错；写「无」通过；历史计划豁免用例通过 |
| AC2 | PASS | `docs/plans/archive/README.md` 存在；归档目录白名单、缺件、进行中状态与历史豁免均由单测覆盖 |
| AC3 | PASS | README、archive README、模板（已有文档面）与 skill 已同步；kit 计划补上文档面行 |
| AC4 | PASS | 14 条单测、`typecheck:tests`、`check-plans` 与 `check:all` 全部通过 |

## 4 未验证 / 遗留

- 没有实际移动任何现有计划到 `archive/`（归档是可选动作，本轮只用夹具验证了归档目录规则）。
- 未跑全量 `npm test`：本轮只改校验脚本、测试、skill 与计划文档，已跑相关单测、`typecheck:tests` 与 `check:all`。
- 未 push 远端。
