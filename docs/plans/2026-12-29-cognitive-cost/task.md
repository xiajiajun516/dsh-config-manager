# 任务清单 — 陌生工程师接手评估：命名、抽象与职责收口

- [ ] T1 清理 v1 快照级同步通道死代码：删 `createHostSyncTransport`、`GistTransport`、`WebDavTransport`、`GitTransport` 类及专属测试，共享 helper 抽到 `src/sync/git/git-exec.ts`，更新全部 import 与 barrel；`node --test` 相关用例与 `npm run typecheck` 通过
  - 步骤：先跑相关基线测试 → 删除/抽取 → 更新 import → 跑失败/通过 → 提交
  - 阻塞：无
- [ ] T2 解码内部代号与歧义命名：`core/sec01.ts` → `core/sync-config-guard.ts`（导出符号同步）、`core/rollback.ts` → `core/import-rollback.ts`、`core/messages-core.ts` → `core/messages-core-domain.ts`；全仓 import/测试/文档同步，`npm run typecheck` 通过
  - 步骤：基线 grep 计数 → 改名与符号替换 → 全仓复验零旧路径 → 提交
  - 阻塞：无
- [ ] T3 新建根 `GLOSSARY.md` 并登记进 `scripts/repo-shape.mjs` 的 `ROOT_ALLOWLIST`、`scripts/check-doc-paths.mjs` 的 `ROOT_FILES`，在 `docs/index.md` 与 `docs/agents/domain.md` 建立入口；`npm run check:shape` 与 `npm run check:docs` 通过
  - 步骤：基线检查 → 写词表 → 改守卫与索引 → 复验 → 提交
  - 阻塞：T2
- [ ] T4 补体量棘轮覆盖：`tests/file-size-ratchet.test.ts` 增加全仓 ≥1400 行非测试源文件必须登记扫描，补登记 18 个漏网文件；`node --test tests/file-size-ratchet.test.ts` 通过
  - 步骤：写失败扫描断言 → 跑失败 → 补登记 → 跑通过 → 提交
  - 阻塞：无
- [ ] T5 纠正首站文档：`DEVELOPERS.md` 架构/页面落位与 `docs/architecture/core.md` 的过时计数改为真源指针或实测值；`npm run check:docs` 通过
  - 步骤：基线检查 → 修改 → 复验 → 提交
  - 阻塞：T1, T2
- [ ] T6 收尾验证与 walkthrough：`npm run typecheck`、`npm run typecheck:tests`、相关 `node --test`、`npm run check:all`、`npm run build`、`npm test`；写 `walkthrough.md` 的 PASS/FAIL/NOT VERIFIED 与遗留项
  - 步骤：逐项跑验证 → 记录真实输出 → 判定 AC → 更新状态行
  - 阻塞：T1, T2, T3, T4, T5
