# Walkthrough — 清理 `knip` 未用导出与冗余再导出

> 状态：done

## 1 改动

- **清理本轮拆解入口冗余再导出**：
  - `src/host/index.ts`（移除 14 项无人经由其导入的再导出，降至 0 未用导出）。
  - `src/client/run-store/index.ts` 与 `src/client/run-store.ts`（移除 17 / 15 项无人经由其导入的再导出，保留 `PersistedRecoveryState` 等测试依赖项）。
- **清理高频 barrel 冗余再导出**（经 `src/` + `tests/` 全仓引用核验，保留全部测试依赖符号）：
  - `src/profiles/index.ts`（移除 23 项）、`src/adapters/index.ts`（移除 9 项）、`src/sync/v2/engine/assemble.ts`（移除 11 项）。
- **清理全仓零外部引用死导出**（排除 `src/sync/*.ts` v1 禁区与 `src/adapters/self.ts` 编译期穷举守卫）：
  - 清理 `src/client/run-store/slices.ts`（`toRecoveryStoreSlice`）、`src/client/common/primitives/Icon.tsx`（7 项未用图标别名）、`src/foreign/*.ts`（未使用 `*Source` 单例与辅助）、`src/sync/v2/**`、`src/core/**`、`src/cli/actions.ts`、`src/market/types.ts`、`src/schema/config.ts`、`src/ui/session-inventory-view.ts`、`src/utils/*` 等 40 余文件中的死导出及级联未用 import。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| `knip` 未用导出 | `npm run arch:unused` | `Unused exports` 从 188 降至 105（剩余主要为仅被 `tests/` 引用的导出） |
| 全量门禁 | `npm run check:all` | PASS（0 违规：`check:shape`、`arch:check` 997 模块、`check:docs`、`check:css`、`check:layout`、`typecheck`） |
| 测试类型检查 | `npm run typecheck:tests` | PASS（0 错） |
| 客户端打包与核心/棘轮测试 | `npm run bundle` + `node --test tests/file-size-ratchet.test.ts src/host/host.test.ts src/client/run-store.test.ts src/client/bundle-selfcontained.test.ts src/core/smoke.test.ts` | PASS（78/78 通过） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PARTIAL（已解释） | `Unused exports` 从 188 降至 105；剩余 105 项经核验主要为 `tests/` 引用的 barrel 导出（因 `config/knip.json` 的 `project` 仅含 `src/**` 而被报告），按非目标不改 `knip.json` 且不破坏测试 |
| AC2 | PASS | `npm run check:all` 与 `npm run typecheck:tests` 0 违规通过 |
| AC3 | PASS | `npm run bundle` 与 78 项核心/棘轮/宿主/客户端自包含测试全过 |

## 4 决策 / 偏差（Ruling）

- `Ruling`: 保留 `src/sync/review-queue.ts`、`src/sync/session-tombstones.ts` 与 `src/adapters/self.ts`（`SchedulerRunStateKeysExhaustive`）原有导出 — 前两项属 `src/sync/*.ts` v1 禁区，后者为编译期穷举守卫，去 `export` 会触发 `TS6196`。
- `Ruling`: 保留仅被 `tests/` 引用的约 100 项 barrel 再导出 — `config/knip.json` 未将 `tests/` 纳入 `project`，删除会导致测试编译失败。

## 5 未验证 / 遗留

- `src/sync/sync-engine.ts`（2214 行）仍保留在 `tests/file-size-ratchet.test.ts` 的 `CEILINGS` 中（属 `src/sync/` v1 域，留待后续决定是否拆批）。
