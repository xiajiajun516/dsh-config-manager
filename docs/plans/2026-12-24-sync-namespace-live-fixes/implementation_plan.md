# 同步命名空间真机问题修复（implementation plan）

**Goal:** 修复真机使用中暴露的两个问题：中文子目录下远端 v2 清单探测恒为 false（数据位置卡一直显示「尚无 v2 数据」）；手动同步成功后页面级失败横幅仍显示上一轮自动同步失败。

**依据：** 用户 2026-12-24 真机反馈；`docs/architecture/sync-rules.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/architecture/client-ui-rules.md`。

## 0 已核实事实

- `src/sync/v2/namespace/git.ts:85` `branchHasV2Manifest` 用 `git ls-tree -r --name-only` 默认 `core.quotePath=true`；对 `dsh备份/objects/manifest.json` 实测输出 `"dsh\345\244\207\344\273\275/objects/manifest.json"`，与原始路径比较恒为 false → `initialized` 恒为 false，且旧分支检测/`targetHasOtherData`（`api.ts:430`）同类受影响。
- `src/client/sync/use-sync-diff.ts:195-215`：页面级 `alerts`/`headline` 取 `autosyncByChannel[channel].lastRunStatus/lastRunMessage`；手动推送成功只更新同步结果与概览，不更新自动同步的 lastRun 状态，故旧的 `sync-v2 failed: N failed` 横幅会持续显示，即使当前 fresh diff 已是「已是最新」。
- 问题 3 的 `.dsh-data-dirs-probe/...` 路径对应仓库测试夹具 `tests/fixtures/dsh-data-dirs-probe`；`.tmp/web-config.yml` 显示它曾在 `C:\Users\yzbtdmz1\.dsh\profiles\web\cordis.patch.yml` 中挂载。运行中心的「配置写操作」是宿主通用运行类型，正在应用该夹具的 pluginData（9/9 文件），不是本次 baseline 修复引入的功能。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 所有读取 Git 路径名的 `ls-tree` 统一用 `-z`（或 `-c core.quotePath=false`）解析原始路径，覆盖 `namespace/git.ts` 与 `namespace/api.ts`；补非 ASCII/含空格子目录的真实 bare 仓库测试 | 不能依赖 Git 默认 C 转义输出；否则中文目录下 `initialized`、旧分支识别、迁移前置判断全部错误 |
| 2 | 页面级失败横幅/标题只在当前 fresh diff 不是「干净且已是最新」时展示自动同步失败；当 `overview` 为 fresh ready 且 `total===0 && pending===0` 时抑制页面级 `同步失败` 横幅与 `failed` 标题；自动同步卡片仍保留其最近一轮失败事实 | 手动同步成功后旧自动同步失败不应再被当作当前同步结论；保留自动同步卡的事实记录 |
| 3 | 数据位置卡在成功推送/拉取后显式重读 namespace（不依赖可能丢失的 refreshSignal 上升沿或在途跳过）；补组件/模型测试 | 修复中文路径后还需确保页面无需手动刷新即可更新 `initialized` |
| 4 | 问题 3 不做代码改动；测试夹具留在用户 web profile 属宿主状态，建议用户卸载，不自动修改用户 profile | 避免越权改用户数据；`dsh-data-dirs-probe` 不是产品插件 |

## 2 改动面

- `src/sync/v2/namespace/git.ts`：`branchHasV2Manifest` 的 `ls-tree` 改 `-z` 解析；`src/sync/v2/namespace/api.ts`：`targetHasOtherData`（及审阅 `treeStats`）同类路径处理；`tests/sync-v2-baseline-origin.test.ts` 或 `namespace/api.test.ts` 增加中文/含空格子目录真实 bare 仓库用例。
- `src/client/sync/use-sync-diff.ts`（或 `src/ui/sync-overview.ts` 纯函数）与相关测试；`SyncPanel`/`use-sync-namespace` 成功推送后刷新链与测试。
- 文档面：`CHANGELOG.md` Unreleased、`docs/evidence/sync-channel.md`（如补证据）、`docs/plans/2026-12-24-sync-namespace-live-fixes/walkthrough.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 子目录为中文/含空格时，推送后 `GET /sync/v2/namespace` 的 `initialized` 为 true；旧分支 v2 清单识别、`targetHasOtherData` 对中文子目录不误判；真实 bare 仓库测试覆盖 |
| AC2 | fresh diff 干净（total=0、pending=0）时，旧的自动同步失败不再显示页面级「同步失败」横幅或 failed 标题；diff 不可用/有 pending/stale 时仍显示；自动同步卡片仍显示其最近一轮失败事实；测试覆盖 |
| AC3 | 手动推送成功后数据位置卡自动重读 namespace 并显示「已初始化」，无需手动刷新；测试覆盖 |
| AC4 | 相关测试、typecheck、check:all、build、bundle 自检通过；同步审查/界面审查独立 PASS；未 commit/push/暂存 |

## 4 边界 / 风险

- `ls-tree -z` 输出以 NUL 分隔，需处理末尾空段；路径含换行/空格/中文均按原始字节比较。
- 页面级失败抑制不能掩盖真实失败：overview unavailable/stale/pending 时保留失败展示。
- 刷新链要防竞态：成功后的 namespace 重读不得覆盖更新一轮的数据，也不得在卸载后 setState。
- 问题 3 的夹具清理不在本轮自动执行；用户如需可从 web profile 卸载 `dsh-data-dirs-probe`。

## 5 非目标

- 不改自动同步调度器/`sync-autosync.json` 的语义；不自动清除自动同步历史。
- 不自动卸载或修改用户 profile 中的 `dsh-data-dirs-probe` 测试夹具。
- 不重构整个同步页。
