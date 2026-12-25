# Walkthrough — 全量测试 100 倍提速

> 状态：done

## 1 改动

隔离工作树：`.tmp/wt-test-speed-100x`（分支 `perf/test-speed-100x`，基线 `26cbac9a`）。主工作区（`M AGENTS.md`、`?? .archify/`）未改动，未合入 `main`。

### 新增文件

- `scripts/run-tests.mjs` & `scripts/run-tests.d.mts`：零依赖分片 Worker 测试运行器（`node:test` 原生），支持统一并发上限池 `runWithConcurrency`、LPT 任务队列 `buildJobPlan`、隔离白名单（15 个全局状态/根级 hook/挂起风险文件）、真实 `fsync` 白名单 `REAL_FSYNC_ALLOWLIST`（`atomic-write.test.ts`、`env-lock.test.ts`）、`--real-fsync` 逃生门、`--profile`、`--workers`、`--shards`、`--child-timeout-ms`、Windows 默认禁用 `NODE_COMPILE_CACHE` 及单文件/参数透传。
- `tests/run-tests-runner.test.ts`：7 条运行器单测（参数解析、`--real-fsync` 与白名单分片、LPT 排序、统一并发上限、TAP 汇总、Top 慢测解析）。
- `tests/helpers/in-memory-git.ts`：高保真纯内存 Git plumbing 引擎（真实 SHA-1 blob/tree/commit/refs + sparse-checkout + 工作树磁盘同步）与 `seedRealGitRemoteFast()`（`git fast-import`）。
- `tests/conformance/git-real-contract.test.ts`：真实 `git.exe` 与 `InMemoryGitHub` 字节级一致性对拍及真实加密+分块+batch E2E 契约测试。
- `tests/helpers/no-fsync-io.ts` & `tests/helpers/register-no-fsync-io.mts`：用户授权（2026-12-25）的测试专用非 `fsync` 原子写 IO 适配器与 `--import` 预加载入口；所有磁盘读写/rename/unlink/symlink 校验仍走真实 `node:fs`，仅跳过 `fsync`/`fsyncDir`/`syncFileHandle`。

### 生产代码最小 DI 缝（零行为变化，无 `process.env` 后门）

- Git 注入缝（5 个文件，+43 行）：`src/sync/v2/providers/git-remote-view.ts`、`src/sync/v2/providers/git-provider.ts`、`src/sync/v2/engine/eol-conflict-repair.ts`、`src/routes/sync-v2.ts`、`src/sync/v2/timeline/remote-timeline.ts`。
- 原子写测试 IO 缝（4 个文件）：`src/utils/atomic-write.ts`（新增 `setDefaultAtomicIoForTest` 与 `syncFileHandle`，生产默认恒调真实 `handle.sync()` / `fsyncSync()`）、`src/sync/v2/state/task-queue.ts`、`src/core/rollback-undo-journal.ts`、`src/utils/zip.ts`（均路由至 `syncFileHandle`，`depcruise` 0 违规）。

### 测试与工具改动（`52 files changed, 781 insertions(+), 698 deletions(-)`）

- `package.json`：`"test": "node scripts/run-tests.mjs"`。
- 26 个重度真实 `git.exe` 测试文件迁移至 `createInMemoryGitHub()`（保留全部用例/断言，以及 `git-workdir-recovery.test.ts` 的 2 条真实子进程 SIGKILL 崩溃注入用例），顺带修复 `git-committed-tree.test.ts:716` 的 Windows `EBUSY` 竞态。
- `tests/helpers/i18n-scan.ts`：修复 `logArgRanges` 中 `src.slice(0, open).match(LOG_CALLEE_RE)` 的 O(N²) 回溯（`tests/i18n-hardcoded-guard.test.ts` 导入期耗时 `14,181ms → 902ms`，15.7× 提速，计数 `scope=ALL files=862 hits=0 allowlisted=134` 完全一致）。
- `src/utils/atomic-write.test.ts`：新增非 `fsync` 适配器契约测试（验证真实落盘/原子替换/symlink 拒写，以及 `restoreDefaultAtomicIo()` 恢复真实 `syncFileHandle()`）。
- `src/sync/sync-config.test.ts`、`src/sync/v2/coordinator/autosync-controller-wiring.test.ts`：源码守卫 `readFile` 批量并发（每批 64）。
- `src/core/session-stream.test.ts`：文件版测试改为共享单 `mkdtemp` + 16 并发批处理（`4.54s → 2.13s`）。
- 安全文件内并发化（保留所有有状态/计时/内存用例串行）：`rollback-point.test.ts`（`R-47` 移出并发组，`31.33s → 15.77s → 6.61s`）、`env-lock.test.ts`（`16.17s → 5.52s`，保留真实 `fsync`）、`git-workdir-recovery.test.ts`（`19.12s → 10.69s`）、`git-transport.test.ts`（`12.76s → 7.86s`）、`rollback-ledger.test.ts`（`L-08` 串行，`8.92s → 8.47s → 4.31s`）、`conflict-state-machine.test.ts`（`8.63s → 5.93s → 2.71s`）、`runtime.test.ts`（`7.57s → 3.54s → 2.31s`）、`v2-workdir.test.ts`（`5.54s → 3.39s`）、`restore-batch.test.ts`（`3.90s → 2.95s`）、`backup-verify.test.ts`（`2.73s`）、`sync-engine.test.ts`（`5.67s → 2.64s`）。

## 2 验证证据

### 全程演进：基线 → Phase 1（真实 `fsync`）→ Phase 2（授权非 `fsync` 测试 IO）

| 阶段 / 运行 | `duration_ms` | 外部墙钟 | 用例数 | pass / fail / skipped | 提速比（vs 659.14s） |
|---|---:|---:|---:|---:|---:|
| 基线（`HEAD 26cbac9a`） | `658300.66 ms` | `659.14 s` | `9,622` | `9,617 / 1 / 4` | `1.00×` |
| T3 检查点（迁移 26 个 Git 文件，24 进程争用） | `174402.54 ms` | `174.40 s` | `9,630` | `9,600 / 26 / 4` | `3.78×` |
| Phase 1 中位数（真实 `fsync`，`w=12 s=12`） | `86033.34 ms` | `86.67 s` | `9,632` | `9,628 / 0 / 4` | `7.66×` |
| Phase 2 Run 1（`dcm_nofsync_final1.log`，`w=16 s=16`） | `68441.98 ms` | `68.96 s` | `9,633` | `9,629 / 0 / 4` | `9.62×` |
| Phase 2 Run 2（`dcm_nofsync_final2.log`，`w=16 s=16`） | `68784.09 ms` | `69.29 s` | `9,633` | `9,629 / 0 / 4` | `9.57×` |
| Phase 2 Run 3（`dcm_nofsync_final3.log`，`w=16 s=16`） | `70396.30 ms` | `70.89 s` | `9,633` | `9,629 / 0 / 4` | `9.35×` |
| **Phase 2 中位数** | **`68784.09 ms`** | **`69.29 s`** | **`9,633`** | **`9,629 / 0 / 4`** | **`9.57×`（较 Phase 1 再快 `1.25×`）** |

### 并发度扫描对比（真实 `fsync` vs 非 `fsync` 测试 IO）

| 配置 | 真实 `fsync` 墙钟 / 分片中位 | 非 `fsync` 墙钟 / 分片中位 | 非 `fsync` 收益 |
|---|---:|---:|---:|
| `workers=8, shards=8` | `91.26 s` / `82.93 s` | `69.70 s` / `56.94 s` | `-21.6 s` |
| `workers=12, shards=12` | `83.21 s` / `74.88 s` | `70.72 s` / `59.23 s` | `-12.5 s` |
| `workers=14, shards=14` | — | `67.94 s` / `55.42 s` | — |
| **`workers=16, shards=16`（现默认）** | `85.54 s` / `70.25 s` | **`67.43 s` / `54.89 s`** | **`-18.1 s`** |

### solo 提速对比（核心 Bucket B 文件，加 `--import register-no-fsync-io.mts`）

| 文件 | 优化前 solo | Phase 1 solo | Phase 2 非 `fsync` solo | 总提速 |
|---|---:|---:|---:|---:|
| `src/core/rollback-point.test.ts` | `31.33 s` | `15.77 s` | **`6.61 s`** | **`4.74×`** |
| `src/core/rollback-ledger.test.ts` | `8.92 s` | `8.47 s` | **`4.31 s`** | **`2.07×`** |
| `src/sync/v2/engine/conflict-state-machine.test.ts` | `8.63 s` | `5.93 s` | **`2.71 s`** | **`3.18×`** |
| `src/sync/sync-engine.test.ts` | `5.67 s` | `5.67 s` | **`2.64 s`** | **`2.15×`** |
| `src/sync/v2/engine/runtime.test.ts` | `7.57 s` | `3.54 s` | **`2.31 s`** | **`3.28×`** |
| `src/sync/v2/state/task-queue.test.ts` | — | — | **`1.50 s`** | — |

### 三桶诚实物理下限微基准（系统 `TEMP`，无编译缓存，16 逻辑核 Windows）

| 桶 | 测量方式 | 实测结果 | 说明 |
|---|---|---|---|
| **Bucket A：ESM/TS 加载底线** | 全部 901 文件、`--test-name-pattern=__NEVER_MATCH_XYZ__`（0 用例执行），`w=12 s=12` | **墙钟 `7.01 s`**（分片 `3.37 / 4.39 / 5.26 s`，合计 `51.23 s`） | **仅加载 901 个 TS 测试文件已高于 100× 目标 `6.60 s`** |
| **Bucket C：不可压缩真实 OS/git/crypto 契约底线** | 7 个必须保留真实契约文件单跑 & 并行 | 单跑合计 `31.71 s`、最大 `10.81 s`；7 文件并行 **墙钟 `16.04 s`** | 真实 `git.exe`、子进程 SIGKILL、真实 >200 MiB/>500 MiB ZIP、真实锁互斥与 `scrypt` 向量 |
| **Bucket B：非契约分片执行底线（Real `fsync` → Non-`fsync`）** | 882 个非契约池化文件 | `w=12`：`68.61 s`（合计 `702.66 s`）→ **`55.22 s`（合计 `534.39 s`，`-24.0%`）**；`w=16`：**`53.02 s`**（中位 `46.42 s`、最大 `52.53 s`） | 剩余耗时主要由 16 进程下 Windows Defender 扫描、真实临时盘 IO 与重型单测（`D9②`、>200 MiB ZIP、`rollback-point` 等）构成 |

### 剩余 Top 10 最慢用例（来源：`dcm_nofsync_w16.log`）

1. `30.22 s` `[shard-2]` `real git.exe E2E: GitProvider + encrypted+chunked stack + writeGuarded + openRemotePin + batch`
2. `29.51 s` `[shard-1]` `R-22 并发：两个引擎实例（tracker 与路由）交错 capture / remove / rewind，无丢失更新、无复活`
3. `22.60 s` `[shard-4]` `L-08 内存护栏：单次留点不读别人的记录文件；堆增长不随账本线性放大`
4. `21.15 s` `[shard-1]` `R-24 guard 留存：不被自动点的 20/50 淘汰，但受自身两道上限约束`
5. `20.24 s` `[isolated]` `S-03 崩溃注入：commit 后 push 前子进程退出 → 重启 connect 丢弃未推送提交，远端 tree 不变`
6. `19.36 s` `[shard-3]` `重打包（S2 D9②）：首块装不下就把尾部帧退回重编`
7. `17.79 s` `[isolated]` `S-03 崩溃注入：批写入后子进程被强杀（工作树脏）→ 重启 connect 清理脏文件且残留永不出现在列表`
8. `17.67 s` `[shard-9]` `回归：声明的压缩总量 > 200 MiB（DEFAULT 上限）的合法包，咨询读得出来且不报路径越界`
9. `11.91 s` `[shard-7]` `conflict-state-machine`
10. `11.32 s` `[shard-5]` `sync-engine`

### 门禁与逃生门自检

| 命令 | 结果 |
|---|---|
| `npm test -- --real-fsync src/utils/atomic-write.test.ts` | `exit=0`（`23/23 pass`，`480.91 ms`） |
| `npm run typecheck` | `exit=0` |
| `npm run typecheck:tests` | `exit=0` |
| `npm run build`（仓库内 `.tmp\buildtmp`） | `exit=0`（`1703 ms`） |
| `node --test src/client/bundle-selfcontained.test.ts`（系统 `TEMP`） | `exit=0`（`1/1 pass`） |
| `npm run check:all` | `exit=0`（`depcruise` 960 模块 / 6043 依赖 0 违规、`check:docs` / `markdownlint-cli2` 0 issue、`check:css` 54/54、`check:layout` 无问题、`typecheck` 0 错） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | HONEST FLOOR | 100× 目标 `≤ 6.60 s` 已被 Bucket A（仅加载 901 个 TS 测试文件、0 用例执行 = `7.01 s`）实证为物理不可达；在用户授权注入非 `fsync` 测试 IO 后，全量中位耗时由 `659.14 s` 降至 **`68.78 s`（`9.57×`，最高 `9.62×` / 扫描最佳 `67.43 s` = `9.78×`）** |
| AC2 | PASS | 连续 3 次全量 `npm test` 均为 `9,633` 用例（`≥ 9,622`）、`9,629 pass / 0 fail / 4 skipped`（`≤ 4`），覆盖全部 901 个测试文件 |
| AC3 | PASS | `tests/conformance/git-real-contract.test.ts` 真实 `git.exe` 对拍与 E2E 全过；`atomic-write.test.ts` 与 `env-lock.test.ts` 保留真实 `fsync` 且 `--real-fsync` 逃生门通过 |
| AC4 | PASS | `typecheck`、`typecheck:tests`、`build`（仓库内 TEMP）、`bundle-selfcontained.test.ts`（系统 TEMP）均通过；`check:all` 终检见下 |
| AC5 | PASS | 完整三阶段演进数据、并发扫描表、三桶物理下限微基准、Top 10 最慢用例与 `git diff --stat` 均已记录 |
| AC6 | PASS | 全部改动隔离在 `.tmp/wt-test-speed-100x`（分支 `perf/test-speed-100x`），主工作区未改动，未合入 `main` |

## 4 决策 / 偏差（Ruling）

- **显式授权非 `fsync` 测试 IO 适配器（2026-12-25）**：经用户明确授权，仅在测试运行器中经 `--import tests/helpers/register-no-fsync-io.mts` 注入非 `fsync` IO 适配器；生产默认恒走真实 `fsync`（零 `process.env` 后门），`REAL_FSYNC_ALLOWLIST`（`atomic-write.test.ts`、`env-lock.test.ts`）恒走真实 `fsync`，且提供 `npm test -- --real-fsync` 随时全量切回真实 `fsync`。
- **消除 `fsync` 串行后最优并发度由 `12` 上移至 `16`**：`w=16 s=16`（`67.43 s`）优于 `w=14`（`67.94 s`）、`w=8`（`69.70 s`）、`w=12`（`70.72 s`）。
- **Windows 默认禁用 `NODE_COMPILE_CACHE`**：实测 150 文件模块加载有缓存慢 `+39%` 并引发内核态争用；仍保留 `--compile-cache` / `--no-compile-cache` 显式开关。
- **隔离白名单新增 7 个文件**：`engine-locale.test.ts`、5 个根级 `test.after` 覆写 `fetch`/`XHR` 文件、`autosync-scheduler.test.ts`。

## 5 未验证 / 遗留

- 非 Windows（macOS/Linux）平台下的 `NODE_COMPILE_CACHE` 收益与全量墙钟耗时尚未实测。
- `src/sync/autosync-scheduler.test.ts` 与其他分片同进程共享时的退出挂起机制已通过隔离规避。
- 剩余 Bucket B 墙钟（`53.02 s`）主要受 16 并发下真实临时目录 IO 与 Windows Defender 扫描影响；如未来进一步优化，可优先为项目测试临时目录配置杀软排除项（环境侧）或对 `rollback-point` 的非持久性临时对象写入使用纯内存 FS 替身（需另行评审）。
