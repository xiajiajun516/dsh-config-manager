# 任务清单 — git provider 子目录 workdir 误改父仓 origin 的修复

- [x] T1 在 `src/sync/v2/providers/git-provider.test.ts` 新增嵌套 workdir 回归测试（非托管 `parent/child` 与托管 `parent/sync/v2/work`）并在未修代码上跑出失败｜验证：两用例失败，且日志显示父仓 `.git/config` 被改写/父仓 origin 变成测试 bare 路径
  - 接口：Consumes `GitProvider.connect/write` 与真实 git；Produces 先红失败证据
  - 阻塞：无
  - 步骤：写失败测试 → 跑失败并记录关键输出
- [x] T2 修复 `src/sync/v2/providers/git-provider.ts` 的 workdir 已初始化判据并更新认证头测试打桩｜验证：T1 两用例与 `git-provider.test.ts` 全部通过
  - 接口：Consumes `git rev-parse --show-toplevel`、`fs.realpath`；Produces `isWorkdirRepoRootLocked` 供 `establishPinLocked` 与 `managedGitHealthyLocked` 共用
  - 阻塞：T1
  - 步骤：最小实现 → 跑通过 → `git-provider.test.ts` 全绿
- [x] T3 相关测试与全量验证并记录证据｜验证：`npm run typecheck`、`git-provider.test.ts`、`remote-commit-tree-source.test.ts`、`git-transport.test.ts`、conformance、`npm run check:all`、`npm run build`（TEMP/TMP=.tmp/buildtmp）、全量 `npm test`（系统 TEMP）通过
  - 接口：Consumes 全部改动；Produces 验证证据
  - 阻塞：T2
  - 步骤：基线检查 → 分步跑验证 → 记录命令与结果
- [x] T4 写 `walkthrough.md` 收尾并核对 AC/工作区状态｜验证：`node scripts/check-plans.mjs` 通过、状态行 `done`、`git remote -v` 正确、`git status --short` 无暂存改动
  - 接口：Consumes T1-T3 证据；Produces 验收结论
  - 阻塞：T3
  - 步骤：写 walkthrough → 跑 check-plans → 核对 remote/status
