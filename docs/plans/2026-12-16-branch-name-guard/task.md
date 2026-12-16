# 任务清单 — PR 分支命名门禁

- [x] T1 校验脚本与单测：新增 `scripts/check-branch-name.mjs`（导出 `branchNameError` + CLI）与 `tests/check-branch-name.test.ts`，覆盖合法/非法/豁免/存量/边界/报错文案｜验证：`node --test tests/check-branch-name.test.ts` 通过
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T2 CI 连线：在 `.github/workflows/ci.yml` 新增 `Branch name guard` 步骤（仅 `pull_request`，传 `BRANCH_NAME: ${{ github.head_ref }}`，位于 Setup Node.js 之后、共享 action 之前）；在 `tests/check-branch-name.test.ts` 加连线断言，`tests/ci-workflow-contract.test.ts` 保持绿｜验证：`node --test tests/ci-workflow-contract.test.ts tests/check-branch-name.test.ts`
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T3 文档落点：`docs/contributing/pr-workflow.md` §2 加分支名门（规则 + 脚本指针 + 存量豁免说明）、§6 自检补一条；`.dsh/skills/pr-submit/SKILL.md` 第 2 步补指针；按需重生成 `docs/audits/agent-context-inventory.generated.md`｜验证：`node scripts/check-plans.mjs`、`node scripts/check-doc-paths.mjs`、`npm run check:prose`、`node scripts/audit-agent-context.mjs --check`
  - 步骤：基线检查 → 修改 → 复验
- [x] T4 收尾验证：跑 `npm run typecheck`、`npm run typecheck:tests`、`npm run check:all`；填 `walkthrough.md` 并逐条判 AC｜验证：`npm run check:all` exit 0
  - 步骤：基线检查 → 修改 → 复验
