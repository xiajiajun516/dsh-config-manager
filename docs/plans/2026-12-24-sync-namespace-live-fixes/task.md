# 任务清单 — 同步命名空间真机问题修复

- [x] T1 @同步实现：修复 `namespace/git.ts` 与 `namespace/api.ts` 的 Git 路径转义（`ls-tree -z`/`core.quotePath=false`），补中文/含空格子目录的真实 bare 仓库测试（`initialized` 在推送后为 true、旧分支识别、`targetHasOtherData` 不误判）。接口：Consumes 现有 namespace probe；Produces 原始路径比较。阻塞：无。进度：done（`branchHasV2Manifest`/`treeStats`/`targetHasOtherData` 全部 `-z` 按 NUL 解析；`tests/sync-v2-namespace-path.test.ts` 2/2 真实 bare 仓库通过）
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 相关回归。
- [x] T2 @界面实现：fresh 干净概览时抑制页面级自动同步失败横幅/failed 标题（保留自动同步卡事实）；成功推送后显式刷新 namespace 数据位置卡；补模型/组件测试。接口：Consumes `overview`/`autosync` 与 `namespace.refresh`；Produces 展示抑制与刷新链。阻塞：无（可与 T1 并行）。进度：done（`isFreshCleanOverview` 抑制、`namespaceTick`/`refreshNonce` 显式重读；界面审查 PASS：相关 688/688、真实页面探针 15/15）
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 相关回归。
- [x] T3 @同步审查 + @界面审查：独立复核；亲自跑相关测试、typecheck、check:all、build、bundle；真实 bare 仓库中文子目录场景复验；FAIL 打回修复至 PASS。接口：Consumes T1/T2；Produces PASS/FAIL 与证据。阻塞：T1, T2。进度：done（同步审查 T1 PASS、界面审查 T2/T3 PASS；最终全量 9663/9659/0/4，真实 bare 仓库中文/空格子目录通过）
  - 步骤：读 diff → 跑验证 → 真实探针 → 结论。
