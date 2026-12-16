# Walkthrough — 吸收 mattpocock/skills 五项工程纪律

> 状态：done

## 1 改动

- `docs/agents/workflow.md`：
  - 修 bug 小节补 `diagnosing-bugs` 反馈回路纪律：先建 tight、red-capable 的命令（失败测试 / HTTP / CLI / Playwright / 回放 / harness）→ 复现并最小化 → 3–5 个可证伪假设 → 一次一变量插桩（`[DEBUG-xxxx]` 前缀，结束清理）→ 正确 seam 先写失败测试再修 → 重跑原始回路 → 输出脱敏；普通 bug 用 `systematic-debugging`，hard bug / 性能回归用 `diagnosing-bugs`。
  - §8 补两轴评审：固定基准点（`git diff --merge-base <base>`、commit 列表、untracked 文件），Standards（本仓规范 + Fowler 12 条异味 judgement call 基线，仓库规则优先、工具已强制的不重复）与 Spec（缺漏 / 部分实现 / scope creep / 实现错）分开报告不合并排名；两轴用两个独立评审 Bot / `delegate_work` 并行，缺 spec 明确写「无 spec」。
- `.dsh/skills/repo-self-update/SKILL.md`：description 改为只写触发条件；新增「写作自检（writing-for-agents）」——指针写触发分支、context load vs cognitive load、信息层级/渐进披露、步骤完成判据、leading word/正面表述、删 no-op 与重复、环境是事实源不复述。
- `.dsh/skills/plan-writing/SKILL.md`：步骤 6 自审加入测试质量项——先约定公开 seam、一次一个竖直切片、实现耦合 / 自证式断言 / mock drift / 水平切片四类反模式、预期值来自独立事实源、宽重构用 expand–contract。
- `docs/plans/_template/task.md` 与 `docs/plans/README.md`：新增 `阻塞：` 字段（`无` 或任务编号；大型 / 团队计划必填，团队计划 `check-plans` 校验）与竖直切片 / expand–contract 说明；任务模板补 `阻塞：` 行。
- `scripts/check-plans.mjs` + `tests/check-plans.test.ts`：团队任务块必须含缩进的 `阻塞：` 行（或 `Blocked by:`）；补单测（缺阻塞报错、`阻塞：无` 通过）。
- `AGENTS.md`：skill 加载规则补 `复杂 bug / 性能回归用 diagnosing-bugs`（行宽与预算通过）。
- 新增 `.github/PULL_REQUEST_TEMPLATE.md`：Summary / Evidence（Before/After）/ Spec-Plan / Merge Danger（Door / Blast Radius）。
- 重新生成 `docs/audits/agent-context-inventory.generated.md`（110 文件）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 计划守卫单测 | `node --test tests/check-plans.test.ts` | PASS：21 tests / 21 pass / 0 fail |
| 测试类型检查 | `npm run typecheck:tests` | PASS，exit 0 |
| 计划守卫 | `node scripts/check-plans.mjs` | PASS：`plans: 21 个计划目录（archive 0）；OK` |
| AGENTS 预算 | `node scripts/check-agents-budget.mjs` | PASS：`7658 B / 12288 B；条数 26 / 36；指针 30 条；OK` |
| 文档路径 | `node scripts/check-doc-paths.mjs` | PASS：missing=0、partition-unlisted=0 |
| skill / prose | `node scripts/check-skills.mjs`、`node scripts/check-prose-duplication.mjs` | PASS：5 个 skill OK；prose OK |
| 改动文档体例 | `npx markdownlint-cli2 --config config/markdownlint-cli2.jsonc --no-globs docs/agents/workflow.md docs/plans/README.md docs/plans/_template/task.md "docs/plans/2026-12-16-mattpocock-absorption/*.md"` | PASS：5 files 0 issues |
| 全量门 | `npm run check:all` | PASS，exit 0（含 docs 全链、agent-context inventory `--check`、shape/architecture/css/layout/typecheck） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | workflow 修 bug 小节含 red-capable 反馈回路、最小化、3–5 假设、插桩清理与脱敏，并点名 `diagnosing-bugs`；AGENTS 同步点名 |
| AC2 | PASS | workflow §8 含两轴评审、基准点、12 条异味 judgement call 基线、仓库规则优先、两轴分开报告与并行执行 |
| AC3 | PASS | `repo-self-update` skill 含写作自检与触发式 description；check-skills / check-prose 通过 |
| AC4 | PASS | `plan-writing` 步骤 6 含四类测试反模式、seam、竖直切片与 expand–contract；任务模板与 README 含 `阻塞：` 与竖直切片说明 |
| AC5 | PASS | `check-plans` 团队任务缺 `阻塞：` 报错，单测覆盖；`.github/PULL_REQUEST_TEMPLATE.md` 含 Summary / Evidence / Spec-Plan / Merge Danger |
| AC6 | PASS | 21 条单测、typecheck:tests、各守卫与 `npm run check:all` 全部通过；inventory 110 文件一致；walkthrough 已写并提交 |

## 4 未验证 / 遗留

- 未跑全量 `npm test`（本轮只改文档、skill、任务守卫与单测、PR 模板）。
- PR 模板尚未在真实 PR 上使用；本仓仍默认不 push，PR 只在用户明确要求时创建。
- 未引入 Matt 的 issue tracker setup、`wayfinder`、`implement-spec` 子代理流程、`GLOSSARY.md` / `docs/adr/` 目录。
