# Walkthrough — 补齐工作流文档与自更新 skill 机制

> 状态：done

## 1 改动

- 新增 `docs/agents/workflow.md`：六步开发流程（复述确认 → 查事实 → 写计划 → 隔离 TDD 实施 → 质量门 → 收尾归档）、自更新协议（`docs/**`、`docs/agents/**`、`.dsh/skills/**`、`AGENTS.md`、`DESIGN.md`、`docs/plans/**` 的维护范围、触发条件与约束）、项目 skill 维护规则与当前 skill 表。
- 新增项目 skill `.dsh/skills/repo-self-update/SKILL.md`（对齐 OpsFlow 的 `agent-first-repo` 角色）：先判该不该加 → 选落点 → 查重 → 写改 → 自检 → 回复说明；DSH 已自动发现（技能清单出现 `repo-self-update`）。
- 新增 `scripts/check-skills.mjs` 与 `tests/check-skills.test.ts`（5 条用例）：校验 `.dsh/skills/*/SKILL.md` 的存在、frontmatter 闭合、`name` 等于目录名、`description` 与正文非空、目录名 kebab-case、根目录杂文件。
- 接线：`package.json` 增加 `check:skills` 并挂入 `check:docs` 链；`.github/actions/verify/action.yml` 增加 Project skill guard 步骤，`ci.yml` 注释同步。
- 文档入口同步：`AGENTS.md` 路由表新增 workflow 行；`docs/agents/README.md` 增加 workflow 表项并修正过时的 `## Agent skills` 不变量；`docs/index.md` 30 秒表更新；`docs/contributing/doc-maintenance.md` §7.1 补 skill 守卫；`docs/plans/README.md` 指向 workflow。重新生成 `docs/audits/agent-context-inventory.generated.md`（113 文件）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| skill 守卫 | `node scripts/check-skills.mjs` | PASS：`skills: 3 个项目 skill；OK` |
| 计划守卫 | `node scripts/check-plans.mjs` | PASS：`plans: 9 个计划目录（archive 0）；OK` |
| 相关单测 | `node --test tests/check-skills.test.ts tests/check-plans.test.ts` | PASS：19 tests / 19 pass / 0 fail |
| 测试类型检查 | `npm run typecheck:tests` | PASS，exit 0 |
| 新文档体例 | `npx markdownlint-cli2 --config config/markdownlint-cli2.jsonc --no-globs`（workflow / agents README / index / doc-maintenance / plans README / 本次计划） | PASS：7 files 0 issues |
| 文档路径与索引 | `node scripts/check-doc-paths.mjs` | PASS：missing=0、unlisted=0 |
| 全量门 | `npm run check:all` | PASS，exit 0（含 docs:lint、check-plans、check-skills、prose、agent-context inventory 校验与 typecheck） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `docs/agents/workflow.md` 存在并在 `docs/agents/README.md` 登记；六步流程、自更新协议、skill 维护规则与当前 skill 表齐全 |
| AC2 | PASS | `.dsh/skills/repo-self-update/SKILL.md` 存在且通过 `check-skills`；会话技能清单已自动出现 |
| AC3 | PASS | `check-skills` 的 5 条单测覆盖缺 SKILL.md、坏 frontmatter、name 不一致、缺 description/正文、坏目录名与根目录杂文件；已挂进 `check:docs` 与 CI action |
| AC4 | PASS | `AGENTS.md` 路由表、`docs/agents/README.md`、`docs/index.md`、`doc-maintenance.md`、`docs/plans/README.md` 已同步；inventory 113 文件且 `--check` 通过 |
| AC5 | PASS | 19 条相关单测、`typecheck:tests`、`check-plans`、`check-skills` 与 `check:all` 全部通过 |

## 4 未验证 / 遗留

- 未跑全量 `npm test`：本轮只改文档、skill、校验脚本、测试与 CI 配置，已跑相关单测、`typecheck:tests` 与 `check:all`。
- 远端 GitHub Actions 未实际触发（未 push）。
- 未引入 Git hook；自更新协议的执行仍依赖 agent 按 `repo-self-update` skill 与 CI 守卫落实。
