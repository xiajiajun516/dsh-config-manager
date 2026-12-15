# Walkthrough — 计划工作流后续完善

> 状态：done

## 1 改动

- 新增项目级 skill `.dsh/skills/plan-writing/SKILL.md`：触发语放在 frontmatter 描述中，正文只给步骤；规则仍以 `docs/plans/README.md` 为唯一出处。DSH 已自动发现该 skill（会话技能清单出现 `plan-writing`）。
- `scripts/audit-agent-context.mjs` 改为自动发现 `.dsh/skills/*/SKILL.md`，不再硬编码 `changelog-writing`；重新生成 inventory（111 文件）。
- `scripts/check-plans.mjs` 增加 walkthrough 状态机检：新计划写了 `walkthrough.md` 就必须有 `> 状态：进行中|done|stalled|abandoned`；`task.md` 全勾后不能仍是「进行中」。历史计划仍豁免。`tests/check-plans.test.ts` 增至 11 条用例。
- `docs/plans/_template/implementation_plan.md` 增加「文档面」字段；`docs/plans/README.md` 同步 skill 入口、状态行与机检口径。
- `.github/actions/verify/action.yml` 在 Doc path guard 之后加入 Plan kit guard（`node scripts/check-plans.mjs`），同步 `ci.yml` 与 action 的步骤说明；`ci.yml` 与 `publish.yml` 共用该 composite action。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 计划守卫 | `node scripts/check-plans.mjs` | PASS：`plans: 7 个计划目录；OK` |
| 计划守卫单测 | `node --test tests/check-plans.test.ts` | PASS：11 tests / 11 pass / 0 fail |
| 测试类型检查 | `npm run typecheck:tests` | PASS，exit 0 |
| agent 上下文盘点 | `node scripts/audit-agent-context.mjs --check` | PASS：111 文件一致 |
| 新文档体例 | `npx markdownlint-cli2 --config config/markdownlint-cli2.jsonc --no-globs ...`（计划规则/模板/本轮计划） | PASS：0 issues |
| 全量门 | `npm run check:all` | PASS，exit 0（含 typecheck、docs 全链与 agent-context inventory 校验） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 新 skill 已被 DSH 发现；inventory 111 文件且 `--check` 通过 |
| AC2 | PASS | 11 条单测覆盖缺状态行、非法状态、task 全勾但仍进行中、进行中允许与历史豁免 |
| AC3 | PASS | 模板含文档面；README 写明 skill 与状态机检 |
| AC4 | PASS | `action.yml` 含 Plan kit guard 步骤；`ci.yml` 与 `publish.yml` 均调用该 action（远端 Actions 本次未实际触发） |
| AC5 | PASS | `check:all`、`typecheck:tests`、相关单测均通过 |

## 4 未验证 / 遗留

- 未跑全量 `npm test`：本轮只改 skill、脚本、测试与 CI 配置，已跑相关单测、`typecheck:tests` 与 `check:all`。
- 远端 GitHub Actions 未实际触发（未 push）。
- 未做历史计划归档迁移、未引入本地 Git hook。
