# 清理 `knip` 未用导出与冗余再导出（implementation plan）

**Goal:** 基于 `npm run arch:unused`（`knip --config config/knip.json`）基线清单，分两类精准清理全仓与本轮拆解新增的无第二调用方导出（`0` 外部引用导出 + 冗余 barrel 再导出），在不破坏任何 `src/`、`tests/` 与公共入口契约的前提下显著压低 `knip` 告警数。

**依据：** 用户指令（开展 `knip` 未用导出清理）；`AGENTS.md`；`config/knip.json`；`tests/file-size-ratchet.test.ts`（不涨行数）。

## 0 已核实事实

- **基线状态**：worktree `d:\Projects\personal\dsh-config-manager-split-giant-files`，分支 `refactor/split-giant-files`，Batch 4（`f0af2f2a`）已提交。
- **`npm run arch:unused` 基线统计**（`knip` 输出共 188 项 `Unused exports` + 135 项 `Unused exported types` = 323 项）：
  - **全仓零外部引用（`src/` 与 `tests/` 均无外部引用）**：67 项（集中在 `src/client/common/primitives/Icon.tsx` 7 项、`src/sync/v2/providers/errors.ts` 4 项、`src/sync/v2/providers/listing.ts` 3 项，以及 `core/`、`foreign/`、`sync/`、`utils/`、`client/` 等单文件 1–2 项）。
  - **仅被 `tests/` 引用的导出**：6 项（因 `config/knip.json` 的 `project` 仅含 `src/**` 而未扫 `tests/`，不可删）。
  - **冗余 barrel 再导出（250 项中有外部引用，但实际从未经由该 barrel 导入，或仅是同文件内部使用）**：集中在 `src/profiles/index.ts`（50）、`src/adapters/index.ts`（42）、`src/sync/v2/engine/assemble.ts`（31）、`src/client/run-store/index.ts`（18）、`src/client/run-store.ts`（16）、`src/host/index.ts`（14）。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | **保留 6 项「仅测试引用」导出与公共入口契约** | `knip` 配置未扫 `tests/`，删掉会直接打断单测 |
| 2 | **对 67 项全仓零外部引用导出优先去 `export`（文件内自用保留，无用死代码不误删动态/契约符号）** | 最小变更面、零行为风险，且不触碰 `src/sync/*.ts` v1 禁区的语义逻辑 |
| 3 | **清理本轮拆解目录（`src/host/index.ts`、`src/client/run-store/index.ts`）与高冗余 barrel（`src/profiles/index.ts`、`src/adapters/index.ts`、`src/sync/v2/engine/assemble.ts`）中确实无人经由该入口导入的再导出** | 一次消除 90%+ 的 `knip` 告警噪音，同时保持直接路径导入与测试零破坏 |

## 2 改动面

- `src/host/index.ts`、`src/client/run-store/index.ts`、`src/client/run-store.ts`：移除无人经由其导入的冗余 re-export（保留 `PanelId` 与所有真实被外部导入的符号）。
- `src/profiles/index.ts`、`src/adapters/index.ts`、`src/sync/v2/engine/assemble.ts`：经全仓 `src/` + `tests/` 导入路径核验后，移除未被经由该入口导入的冗余再导出。
- 67 项零外部引用导出所属文件（`src/client/common/primitives/Icon.tsx`、`src/sync/v2/providers/{errors,listing,write-guard}.ts`、`src/foreign/*.ts`、`src/core/*.ts` 等）：逐文件核验无源码守卫/动态引用后移除多余 `export` 关键字。
- 文档面：更新 `docs/plans/2026-12-27-cleanup-knip-unused-exports/walkthrough.md` 与 `node scripts/audit-agent-context.mjs`（若目录不变通常无变化）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `npm run arch:unused` 告警总数大幅下降（目标从 323 项降至 `≤ 20` 项，仅保留受 `tests/` 引用的必要导出） |
| AC2 | `npm run check:all`（0 违规）与 `npm run typecheck:tests` 全绿 |
| AC3 | `node --test tests/file-size-ratchet.test.ts`、受影响模块测试及 `npm run bundle` + `src/client/bundle-selfcontained.test.ts` 全绿 |

## 4 边界 / 风险

- **源码级文本守卫风险**：部分测试会用正则读取源码里的 `export ...` 字样（如 `tests/file-size-ratchet.test.ts`、`src/core/incident-wiring.test.ts`、`src/client/library/*.test.ts`、`src/core/plugin-data*.test.ts`）；去掉 `export` 前须核验是否被测试正则匹配。
- **`src/sync/*.ts` v1 禁区**：对 `src/sync/review-queue.ts`、`src/sync/session-tombstones.ts`、`src/sync/merge.ts`、`src/sync/preserve-remote.ts`、`src/sync/autosync-config.ts` 等只做无副作用的去 `export` 核查，不改任何逻辑。

## 5 非目标

- 不修改 `config/knip.json` 规则阈值（保持 `"exports": "warn"`，不靠改配置掩盖问题）。
- 本批次不拆解 `src/sync/sync-engine.ts`（2214 行）。
