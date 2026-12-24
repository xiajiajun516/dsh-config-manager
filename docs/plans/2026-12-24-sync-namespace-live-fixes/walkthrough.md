# Walkthrough — 同步命名空间真机问题修复

> 状态：done

## 1 改动

- **T1（同步侧，中文路径修复）**：`src/sync/v2/namespace/git.ts` 的 `branchHasV2Manifest` 改为 `git ls-tree -r --name-only -z`，按 NUL 分段比较原始路径（不再受 `core.quotePath=true` 的 C 转义影响）；`src/sync/v2/namespace/api.ts` 的 `treeStats` 改为 `ls-tree -r -l -z` 按 NUL/首 tab 解析，`targetHasOtherData` 改为 `ls-tree --name-only -z` 按 NUL 取原始顶层名（不 trim）；namespace 内其余 `ls-tree` 已核对无遗漏（测试里的断言命令不在生产范围）。
- 新增 `tests/sync-v2-namespace-path.test.ts`：真实本地 bare 仓库，中文子目录 `dsh备份` 的 main v2 清单 → `initialized=true`；旧 `dsh-sync-v2` 分支含 `dsh备份/objects/manifest.json` → `mode:'legacy'`、`legacy.present=true`、`initialized=true`；含空格子目录 `dsh 备份` 的 main 顶层目录不被 `targetHasOtherData` 误判 → 迁移 preview `ready`，apply 后 `initialized=true`。
- 未改 `src/client/**`、`src/ui/**`（T2 由界面队负责）、`.archify/`、旧画布；未 commit/push/暂存。
- **T2/T3（界面侧，失败横幅与刷新）**：`src/ui/sync-overview.ts` 增加 `isFreshCleanOverview`，`use-sync-diff.ts` 在 fresh clean（total=0、pending=0、非 stale）时抑制页面级自动同步失败横幅与 failed 标题（unavailable/stale/pending 保留失败展示，自动同步卡事实不改）；`use-sync-namespace.ts` 增加 `refreshNonce`/`namespaceTick` 显式刷新，controller 在 v2 推送/拉取与 v1 推送成功后递增，成功同步后数据位置卡强制重读 namespace。证据详见 `ui-evidence.md`。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 先红（中文/空格子目录） | `node --test tests/sync-v2-namespace-path.test.ts`（实现前） | exit 1：`含空格子目录` 用例 preview 为 `blocked`（`'blocked' !== 'ready'`），中文 main 清单探测同样未识别 |
| T1 新测试（真实 bare 仓库） | `node --test tests/sync-v2-namespace-path.test.ts` | tests 2 / pass 2 / fail 0，duration_ms 25303.80，exit 0 |
| namespace 既有回归 | `node --test tests/sync-v2-baseline-origin.test.ts src/sync/v2/namespace/api.test.ts src/sync/v2/namespace/git.test.ts src/sync/v2/namespace/branch-wiring.test.ts src/sync/v2/namespace/multi-channel.test.ts` | tests 31 / pass 31 / fail 0，duration_ms 84763.88，exit 0 |
| typecheck | `npm run typecheck` | exit 0 |
| check-plans | `node scripts/check-plans.mjs` | OK（57 个计划目录），exit 0 |
| check:all | `npm run check:all` | exit 0（shape/arch/docs/css/layout/typecheck） |
| build | `TEMP=TMP=.tmp/buildtmp npm run build` | exit 0，Build complete in 2380ms |
| bundle 自检 | `node --test src/client/bundle-selfcontained.test.ts`（build 后） | exit 0，fail 0，duration_ms 775.15 |
| 界面审查（T2/T3） | 见 `ui-evidence.md` | 相关 49 文件 **688/688 pass**；真实页面探针 **15/15 PASS**（挂载无 `/sync/v2/migration`、无自动 run/config 写；clean 抑制失败横幅；推送成功后 namespace GET 5→7、行变已初始化） |
| 同步审查（T1） | 同步审查复核 | 中文/空格子目录真实 bare 仓库探针通过；相关回归通过；最终全量 `npm test` exit 0（**9663/9659/0/4**） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS（T1） | 真实 bare 仓库（`tests/sync-v2-namespace-path.test.ts`）：中文子目录 `dsh备份` 推送后 `initialized=true`；旧分支有 v2 清单识别为 `legacy`/`legacy.present=true`/`initialized=true`；含空格子目录 `dsh 备份` 的 `targetHasOtherData` 不误判，preview `ready`、apply 后 `initialized=true`；相关 namespace 回归 31/31 通过 |
| AC2 | PASS | `isFreshCleanOverview` 只在 fresh ready 且 total=0/pending=0 时抑制；stale/pending/unavailable/request-failed/shape-mismatch 保留失败展示；`sync-overview.test.ts` 与真实页面探针覆盖 |
| AC3 | PASS | 成功 v2 推送/拉取与 v1 推送后 `namespaceTick` 递增、数据位置卡重读 namespace；真实页面探针验证推送后 namespace GET 5→7、行从「统一 · 尚无 v2 数据」变为已初始化；旧响应缺字段安全兜底 |
| AC4 | PASS | 同步审查 T1 PASS、界面审查 T2/T3 PASS；相关测试、typecheck、check:all、check-plans、build、bundle 通过；最终全量 9663/9659/0/4；未 commit/push/暂存 |

## 4 决策 / 偏差（Ruling）

- Ruling（T1）：所有读取 Git 路径名的 `ls-tree` 统一用 `-z` 按 NUL 解析原始路径（`branchHasV2Manifest`/`treeStats`/`targetHasOtherData`），不依赖 `core.quotePath`；`targetHasOtherData` 不再对顶层名 trim（保留原始字节，空格/中文/换行安全）。

## 5 未验证 / 遗留

- 真实远程 Git 服务（GitHub/本地 bare 以外）未额外验证；中文/空格路径由本地真实 bare 仓库覆盖。
- 英文界面与 900×620 新状态布局未真机复测；自动同步卡仍保留最近一轮失败事实（页面级仅在 fresh clean 时抑制）。
