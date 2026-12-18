# 任务清单 — 回到某一版：客户端后台化与入口收敛

- [x] T1 弹窗后台化与逐对象口径文案：
  - 接口：Consumes 后端 `POST /sync/v2/restore-batch`、`api.restoreBatch`；Produces 三步弹窗、确认即关闭并重置、完成 toast、新入口文案
  - 阻塞：无
  - 步骤：先写「确认后只发一次 batch、状态重置、无 running/result 节点」的失败测试 → 跑失败 → 改弹窗/视图/模型/字典与 api → 跑通过 → 提交
  - 竖直切片：`SyncRestoreDialog.tsx`、`SyncRestoreViews.tsx`、`src/ui/sync-restore.ts`、`sync-api.ts`、`sync-locales.ts`、相关测试
  - 验证：`node --test src/client/sync/sync-restore-wiring.test.ts src/ui/sync-restore.test.ts src/client/common/feedback/progress-indicator-guard.test.ts src/client/sync/sync-api.test.ts`

- [x] T2 恢复副本界面：
  - 接口：Consumes `GET/POST /sync/v2/restore-copies`；Produces 弹窗内「恢复副本」入口 + `RestoreCopiesBody` 列表与退回动作
  - 阻塞：T1
  - 步骤：先写列表/空态/退回 planId 文案的失败测试 → 跑失败 → 实现 API、视图、入口与字典 → 跑通 → 提交
  - 竖直切片：`SyncRestoreDialog.tsx`、`SyncRestoreViews.tsx`、`sync-api.ts`、`sync-locales.ts`、`runs-view.ts`/`shell.ts` 的 `sync-v2-restore-copy` 标签、测试
  - 验证：`node --test src/client/sync/sync-restore-wiring.test.ts src/client/sync/sync-api.test.ts`

- [x] T3 首开时间线只读与手动刷新联网：
  - 接口：Consumes `api.v2Versions({ fetch })`；Produces `loadSnapshots(..., announce)` 按 `announce` 决定 `fetch`
  - 阻塞：无
  - 步骤：先写首开不带 `fetch=1`、手动刷新带 `fetch=1` 的请求形状测试 → 跑失败 → 改 controller → 跑通 → 提交
  - 竖直切片：`use-sync-panel-controller.ts`、`SyncPanel.tsx` 调用点、`sync-restore-wiring.test.ts` 断言
  - 验证：`node --test src/client/sync/sync-restore-wiring.test.ts`

- [x] T4 构建、真机视觉验收与文档收尾：
  - 接口：Consumes 无；Produces 构建产物、截图证据（或未验证原因）、文档与变更记录
  - 阻塞：T1, T2, T3
  - 步骤：`npm run build` → 起 DSH Web 实例/加载新 lib → Playwright 真实渲染三步弹窗与副本列表并截图 → 更新文档与 `CHANGELOG.md` → 全量校验
  - 竖直切片：`CHANGELOG.md`、`docs/evidence/sync-ui-wiring.md`、`docs/known-issues/known-limits.md`、`docs/contracts/sync-v2-api-v1.md`
  - 验证：`node scripts/check-plans.mjs`、`npm run typecheck`、相关测试、`npm run build`、`node --test src/client/bundle-selfcontained.test.ts`、`npm run check:all`
