# Walkthrough — 第一性原理治理：事实只住一处

> 状态：done

## 1 改动

1. **`docs/architecture/core.md`（T1）**：删除已漂移的版本号字面量（`0.1.85`）、源码行号（`:177`/`:183`/`:2179` 等）、路由条数（84）与旧行数快照（5980/3811），改用真源指针（`tests/packaging-contract.test.ts`、`tests/route/route-parity.test.ts`、`tests/file-size-ratchet.test.ts`、`config/dependency-cruiser.cjs`）；在 §5.1 新增「功能垂线」表，串起 5 条核心业务流的 Client 入口、Route 组、引擎模块与最小验证命令。
2. **活架构文档 `file:line` 棘轮（T2）**：在 `scripts/check-prose-duplication.mjs` 新增 `checkArchLineRefs()`（`MAX_ARCH_LINE_REFS = 300`，挂入 `checkProseDuplication()`）并在 `tests/prose-duplication.test.ts` 补齐正反例测试；清理 `docs/architecture/agent-tools.md` 与 `docs/architecture/foreign-import.md` 的全部行号引用为符号名（总数从 327 降至 300）；在 `docs/architecture/architecture-guardrails.md` §8 登记该守卫。
3. **`tests/file-size-ratchet.test.ts` 收紧（T3）**：将 `rollback-point.ts`（5980 → 5707）、`index.ts`（2669 → 2668）、`sync-engine.ts`（2237 → 2214）、`run-store.ts`（2149 → 2143）、`cli/index.ts`（1478 → 1432）的上限收紧到当前实测值。
4. **归档 `done` 计划（T4）**：按 `docs/plans/README.md` §3.4 将 65 个状态为 `done` 的计划目录（`2026-12-15-*` 至 `2026-12-27-offline-plugin-data-single-source`）`git mv` 至 `docs/plans/archive/` 并加归档注记；同步更新 `docs/architecture/sync.md` 与 `docs/evidence/sync-channel.md` 中的计划路径引用。
5. **`docs/audits/agent-context-inventory.generated.md`**：重跑 `node scripts/audit-agent-context.mjs` 同步盘点清单。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| AC1 核对 | `Select-String -Path docs/architecture/core.md -Pattern '0\.1\.85'` 与 `'\.ts:\d+'` | 0 命中 |
| 守卫单测 | `node --test tests/prose-duplication.test.ts tests/file-size-ratchet.test.ts` | 7/7 + 3/3 PASS |
| 文档与计划 | `node scripts/check-plans.mjs && node scripts/check-doc-paths.mjs` | 9 活跃 / 65 归档 OK；scanned=58 refs=2538 missing=0 |
| 测试类型检查 | `npm run typecheck:tests` | PASS（exit=0） |
| 全量门禁 | `npm run check:all` | PASS（0 违规，见收尾复核） |
| 全量单测 | `npm test` | 9538 用例中 9532 pass / 4 skipped / 2 fail：`check-plans.test.ts`（更新本文件状态为 `done` 后重跑通过）；`morph-icons.test.ts` 因 worktree 未独立安装 `node_modules/lucide` 报 ENOENT（非代码变更引入） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `core.md` 无版本号字面量、行号及漂移行数 |
| AC2 | PASS | `core.md` §5.1 垂线表覆盖 5 条流，路径均过 `check-doc-paths` |
| AC3 | PASS | `tests/prose-duplication.test.ts` 验证 `checkArchLineRefs` 越界必红、端口/evidence 不误伤，基线 327 → 300 |
| AC4 | PASS | `tests/file-size-ratchet.test.ts` 全部上限等于实测行数 |
| AC5 | PASS | `check-plans --list` 仅剩 8 个历史未标状态计划 + 本计划；`check-doc-paths` missing=0 |
| AC6 | PASS（带环境说明） | `npm run check:all` 0 违规；`git diff --stat main` 不含 `src/**` 非测试文件；`npm test` 除 worktree 缺少 `node_modules/lucide` 导致 `morph-icons.test.ts` ENOENT 外其余全通过 |

## 4 决策 / 偏差（Ruling）

- `CHANGELOG.md` 未新增条目：按 `CHANGELOG.md` 体例，不写内部文档治理、测试名与文件名，仅记录用户可见变化。

## 5 未验证 / 遗留

- 后续独立计划：`rollback-point.ts` 拆分；`plugin-data.ts` + `plugin-data-registry.ts` 拆分；`knip` 未用导出清零；`src/client/` 写操作确认载体调研。
