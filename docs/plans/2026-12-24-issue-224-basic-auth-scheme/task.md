# 任务清单 — issue #224 Gitee 认证头大小写

- [x] T1 写失败测试：新增 `src/sync/git/credential-auth.test.ts`（完整前缀/base64/双作用域/空值边界），并把 3 处既有断言改为 `Authorization: Basic`｜验证：旧实现下新增与更新断言失败
  - 接口：Consumes `credentialHeaderEnv(repoUrl, username, token)`；Produces 回归测试
  - 阻塞：无
  - 步骤：写失败测试 → 跑失败并记录
- [x] T2 最小实现：`src/sync/git/credential-auth.ts` 认证头改为 `Authorization: Basic`，同步文件头注释示例｜验证：`credential-auth.test.ts` 与三份相关测试全绿
  - 接口：Consumes `credentialHeaderEnv` 现有签名；Produces 规范大小写认证头 env
  - 阻塞：T1
  - 步骤：最小实现 → 跑相关测试
- [x] T3 更新 `CHANGELOG.md` Unreleased › Fixed 双语 #224 条目；补 plan 三件套并在验证后写 `walkthrough.md`｜验证：`node scripts/check-plans.mjs`、`node scripts/audit-agent-context.mjs` 无漂移
  - 接口：Consumes 修复行为；Produces 用户可见变更记录与计划证据
  - 阻塞：T2
  - 步骤：修改文档 → 跑计划/盘点守卫
- [x] T4 验证收尾：相关测试、`npm run typecheck`、`npm run check:all`、全量 `npm test`（系统 TEMP），记录真实输出与 git 状态｜验证：walkthrough 状态 done、AC 逐条 PASS
  - 接口：Consumes 全部改动；Produces `walkthrough.md` 证据
  - 阻塞：T3
  - 步骤：跑验证 → 记录证据 → 写 walkthrough
