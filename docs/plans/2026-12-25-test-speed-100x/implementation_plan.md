# 全量测试 100 倍提速（implementation plan）

**Goal:** 将 `dsh-config-manager` 全量 `npm test` 墙钟耗时从 Windows 16 核实测基线 `659.14s`（899 文件、9,622 用例）压降至 `≤ 6.6s`（或以分桶基准实测证明不可压缩的诚实物理下限），同时维持用例数 `≥ 9,622`、`fail = 0`、`skipped ≤ 4` 与全套门禁 0 违规。

**依据：** 用户确认的 `be-delusional` 升级目标（2026-12-25）；规则见 `AGENTS.md`、`docs/plans/README.md`、`docs/evidence/git-and-release.md`（`TEMP`/`TMP` 口径）、`scripts/repo-shape.mjs` 与 `scripts/check-layout.mjs`。

## 0 已核实事实

- 基线：`HEAD 26cbac9a`（主工作区存在未提交改动 `M AGENTS.md`、`?? .archify/`，本计划在独立 worktree `.tmp/wt-test-speed-100x` 分支 `perf/test-speed-100x` 隔离实施）。
- 环境：Windows 16 逻辑核、Node `v24.13.0`。
- 全量 `npm test` 基线（日志 `%TEMP%\dcm_test_baseline.log`）：`899` 个测试文件（`src/` 741 + `tests/` 158）、`9,622` 条用例（`9,617 pass / 1 fail / 4 skipped`，失败项为 `src/sync/v2/providers/git-committed-tree.test.ts:716` 的 Windows `EBUSY: rmdir` 竞态）、墙钟 `659.14s`（`duration_ms: 658300.66`）。
- 耗时集中度：逐用例耗时之和 `6,720.3s`；Top 26 文件占 `82.4%`（其中 25 个为真实 `git.exe` 测试，单次 `git --version` 空载 `126ms`、`git init` `151–180ms`）；Top 45 文件占 `90.3%`；Top 100 文件占 `95.2%`；其余 797 文件合计 `323.9s`。
- 进程隔离对照：20 个 UI 测试文件在 `--test-isolation=process` 下 `1,985ms`，`--test-isolation=none` 下 `641ms`；160 个测试文件按 16 Worker 分片 + `NODE_COMPILE_CACHE` 中位耗时从 `2,241ms` 降至 `1,134ms`。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 保留 `node:test` + `node:assert`，新增零依赖 `scripts/run-tests.mjs` 做按核分片 Worker 池 + 域名亲和 + LPT 调度 + `NODE_COMPILE_CACHE` | 遵守 `scripts/repo-shape.mjs` 禁引第三方测试框架红线；消除 899 次进程冷启与重复 ESM 模块解析 |
| 2 | 仅对有进程全局副作用（`process.env`/`process.exit`）或 `mock.module`/`mock.timers` 的文件保留进程隔离白名单 | 保证隔离语义不退化，同时让其余 ~891 文件共享模块图 |
| 3 | 在 `tests/helpers/in-memory-git.ts` 构建纯内存 Git plumbing 引擎（真实 SHA-1 blob/tree/commit/refs + 工作树磁盘同步），并仅给 `GitProvider`/相关 helper 增加可选 `exec`/`execBytes` 注入缝 | 消除 25+ 测试文件中成千上万次真实 `git.exe` 子进程启动，不改 v1 `src/sync/*.ts` 生产代码，且不触碰 `LEGACY_FLAT` 目录 |
| 4 | 新增 `tests/conformance/git-real-contract.test.ts` 用真实 `git.exe`（`git fast-import` 极速建仓）校验 `InMemoryGit` 字节级一致性与真实链路 E2E | 防止 mock drift，保持真实 Git 契约端到端验证 |
| 5 | 针对剩余非 Git 热点按 profile 数据做最小无损优化（并发写盘、可配置短周期定时器/锁参数、必要的有界 KDF 派生缓存） | 严格禁止删减、skip 或弱化任何断言，只消除测试基础设施冗余等待 |

## 2 改动面

- `scripts/run-tests.mjs` & `package.json`：按核分片 Worker 池运行器（含 `--profile` 与单文件/参数透传）。
- `tests/run-tests-runner.test.ts`：运行器分片、白名单分离与汇总逻辑单测。
- `src/sync/v2/providers/git-remote-view.ts`、`src/sync/v2/providers/git-provider.ts` 及直接调用 `defaultGitExec`/`runGitBytes` 的 v2 helper：仅补可选 `exec`/`execBytes` 注入参数（默认保持原实现）。
- `tests/helpers/in-memory-git.ts`：高保真内存 Git plumbing 引擎与夹具构造器。
- `tests/conformance/git-real-contract.test.ts`：真实 `git.exe` 一致性与端到端契约测试。
- 25+ 个重度 Git 测试文件与 profile Top 非 Git 热点测试文件：迁移至内存 Git 引擎 / 消除冗余等待，保留全部用例与断言。
- 文档面：本计划三件套（`docs/plans/2026-12-25-test-speed-100x/`）及收尾时视情况更新 `CHANGELOG.md` `## [Unreleased]`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 全量 `npm test` 墙钟耗时 `≤ 6.6s`（或通过三桶微基准原始数据证明已逼近不可压缩的物理下限，并较 `659.14s` 实现数量级跃迁） |
| AC2 | 全量 `npm test` 总用例数 `≥ 9,622`、`fail = 0`、`skipped ≤ 4`，所有 899 个既有测试文件均被真实执行（含新增测试文件） |
| AC3 | `tests/conformance/git-real-contract.test.ts` 以真实 `git.exe` 验证 `InMemoryGit` 一致性与真实 provider/transport/workdir 链路全部通过 |
| AC4 | `npm run typecheck`、`npm run typecheck:tests`、`npm run check:all` 0 违规，`npm run build`（仓库内 TEMP）后系统 TEMP 下 `node --test src/client/bundle-selfcontained.test.ts` 通过 |
| AC5 | 交付连续 3 次全量 `npm test` 原始墙钟耗时与中位数、三桶物理下限拆解数据、Top 10 剩余最慢用例明细与 `git diff --stat` |
| AC6 | 改动严格隔离在 `.tmp/wt-test-speed-100x`（分支 `perf/test-speed-100x`），未改动主工作区且未提前合入 `main` |

## 4 边界 / 风险

- `src/**/*.test.ts` 反向引用 `tests/helpers/in-memory-git.ts` 需同时通过 `tsconfig.json`、`config/tsconfig.tests.json`、`config/tsconfig.build.json`（排除 `*.test.ts`）与 `depcruise`/`knip`。
- `--test-isolation=none` 下若发现模块级全局可变状态互相污染，优先清理测试自身的 teardown；确属全局状态的加入隔离白名单并记录理由。
- `tests/file-size-ratchet.test.ts` 对生产文件体积有棘轮上限，`git-provider.ts` 等修改必须极简且通过该守卫。
- Windows `TEMP` 规则：全量测试必须走系统无连字符 `TEMP`，仅 `npm run build` 使用 `<worktree>\.tmp\buildtmp`。

## 5 非目标

- 不删减、不 skip、不合并削弱任何既有测试或断言。
- 不修改 v1 `src/sync/*.ts` 生产代码，不降低生产 `scrypt N=16384` 参数，不引入任何环境变量安全绕过。
- 不在用户审阅批准前合入 `main` 或推送远端。
