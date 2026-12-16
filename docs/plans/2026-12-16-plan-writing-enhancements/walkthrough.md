# Walkthrough — 计划写作增强

> 状态：done

## 1 改动

- `docs/plans/_template/implementation_plan.md`：头部增加 `**依据：**` 行（需求 / spec 与适用规则指针，不复述约束）；新增 `## 4 边界 / 风险` 小节，原 `非目标` 顺延为 `## 5`。
- `docs/plans/_template/task.md`：增加写法说明（任务右尺寸、跨子系统拆计划、缩进接口 `Consumes / Produces`、TDD 步骤文本行、团队任务的 `@员工` / `进度` / 接口要求）。
- `docs/plans/README.md`：
  - §2 三件套说明补「依据」「边界 / 风险」与任务下的接口/步骤；
  - 新增「任务粒度与接口」小节：任务右尺寸、多子系统拆计划、接口必填口径、TDD 步骤示例（纯文档/配置任务用基线检查替代）；
  - §3 开工步骤补完稿自审；§5 校验补团队计划接口必填。
- `.dsh/skills/plan-writing/SKILL.md`：步骤改为「复述确认 → 查事实与依据 → 建目录（含 team.md）→ 填实现计划（含依据/边界风险）→ 填 task（接口/TDD 步骤/团队三要素）→ **完稿自审** → 实施 → 收尾 → 自检 → 归档」，输出格式同步。
- `scripts/check-plans.mjs`：团队计划（存在 `team.md`）每个任务块必须有缩进的 `接口：` 行且同时含 `Consumes` 与 `Produces`；缺接口或只写一半报错；非团队计划不强制。
- `tests/check-plans.test.ts`：更新团队任务夹具加入接口续行，并新增缺接口 / 缺 Consumes / 缺 Produces 用例（共 20 条）。
- 重新生成 `docs/audits/agent-context-inventory.generated.md`（基于 HEAD + 本轮 `plan-writing` skill 变更，109 文件，避免带入其他会话未提交文件的字节）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 计划守卫单测 | `node --test tests/check-plans.test.ts` | PASS：20 tests / 20 pass / 0 fail |
| 测试类型检查 | `npm run typecheck:tests` | PASS，exit 0 |
| 计划守卫 | `node scripts/check-plans.mjs` | PASS：`plans: 19 个计划目录（archive 0）；OK` |
| 文档路径 | `node scripts/check-doc-paths.mjs` | PASS：missing=0、partition-unlisted=0 |
| prose 防复述 | `node scripts/check-prose-duplication.mjs` | PASS：扫 11 份 / 10 条规则 OK |
| 改动文档体例 | `npx markdownlint-cli2 --config config/markdownlint-cli2.jsonc --no-globs docs/plans/README.md docs/plans/_template/implementation_plan.md docs/plans/_template/task.md docs/plans/2026-12-16-plan-writing-enhancements/*.md` | PASS：5 files 0 issues |
| 全量门 | `npm run check:all` | **FAIL（外部原因）**：卡在 `docs:lint`，报 `docs/plans/2026-12-16-github-issue-label-system/implementation_plan.md` 的 3 处 MD038（另一会话的未跟踪计划）；`node scripts/check-skills.mjs` 另报 `.dsh/skills/issue-intake-response` 未在 `docs/agents/workflow.md` 登记（另一会话的未跟踪 skill）。这些文件不是本轮产物，未改动、未提交 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 模板已含 `依据` 行与 `边界 / 风险` 小节；`_template/task.md` 含任务粒度、接口、TDD 步骤写法说明 |
| AC2 | PASS | `docs/plans/README.md` 写明任务粒度、多子系统拆分、接口（Consumes / Produces）、TDD 步骤与「不另起勾选项」口径 |
| AC3 | PASS | `plan-writing` skill 含「完稿自审」步骤与 7 项检查清单，模板/步骤/输出已同步 |
| AC4 | PASS | `check-plans` 团队接口校验与单测覆盖缺接口 / 缺 Consumes / 缺 Produces；非团队计划原有用例仍通过 |
| AC5 | NOT VERIFIED | 自测 20/20、`typecheck:tests`、`check-plans`、`check-doc-paths`、`check-prose`、scoped lint 均 PASS；inventory 按 HEAD + 本轮 skill 变更重生成；但 `npm run check:all` 被其他会话的未跟踪文件阻断，未能完整转绿 |

## 4 未验证 / 遗留

- 全量 `npm run check:all` 待其他会话的 `issue-intake-response` skill 登记到 workflow 并修复其计划文档 MD038 后再跑；`audit-agent-context --check` 在当前工作区也会因该未跟踪 skill 与 `docs/agents/triage-labels.md` 的并发改动而不一致（本轮 inventory 按 HEAD + 本轮 skill 变更生成，保证本轮提交自洽）。
- 未跑全量 `npm test`；未 push 远端。
