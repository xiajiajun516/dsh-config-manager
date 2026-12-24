# 任务清单 — 移除 v1 → v2 自动迁移

- [x] T1 @同步实现：删除 `src/sync/v2/migrate/**` 与 `/api/dsh-config-manager/sync/v2/migration` 路由、`SYNC_V2_ROUTE_PATHS` 条目；同步更新 `src/routes/sync-v2.test.ts`、`src/sync/v2/engine/route-param-bounds.test.ts`、`tests/route/route-parity.test.ts`（100→99）、`tests/route/route-fence.test.ts` 注释/快照；补 v1-only 远端首次 v2 推送回归（真实本地 bare 仓库）；保留 `/sync/v2/namespace` 迁移与 baseline reset。接口：Consumes 现有 v2 路由/快照；Produces 无 v1→v2 自动迁移端点。阻塞：无。进度：done（同步审查 PASS：删除范围/helper 迁移字节一致/路由 14/99/92/14/真实 bare 仓库首推通过；最终全量 9621/9617/0/4）。备注：`migrate/**` 中 `home-base.ts`、`manifest-build.ts`、`v1-snapshots.ts` 被 engine/state 生产代码引用，已迁至 `src/sync/v2/v1-compat/`（含单测与精简 `types.ts`）；其余迁移器 11 个源文件 + 2 个测试删除。
  - 步骤：基线检查 → 删除/更新实现与测试 → 相关回归 → 门禁。
- [x] T2 @界面实现：删除 `use-sync-migration.ts`、`sync-migration-blocked-wiring.test.ts`、`src/ui/sync-v2/migrate-view.ts` + test、`sync-api.ts` 三个迁移方法与类型、`routes.ts` migration 常量、`SyncPanel` 迁移阻塞横幅/重置接线、`use-sync-panel-controller.ts` hook、相关 locale 键/测试；确保页面挂载不再请求 `/sync/v2/migration`，不自动迁移/写配置；补相关模型/接线测试。接口：Consumes T1 移除后的路由/API；Produces 无迁移入口的同步页。阻塞：T1（可先删 UI 接线与 API 方法，类型/测试按 T1 并行）。进度：done（界面审查 PASS：相关 688/688；真实页面 15/15，挂载无 `/sync/v2/migration`、无自动 run/config POST）
  - 步骤：写/改失败测试 → 删除实现 → 相关测试/类型 → 门禁。
- [x] T3 @同步审查 + @界面审查：独立复核；读 diff、确认无残留引用、跑相关测试/typecheck/check:all/build/bundle/真实本地 bare 仓库回归；确认保留项（v1 状态、`/sync/v2/namespace` 迁移与 reset）未误删；FAIL 打回修复至 PASS。接口：Consumes T1/T2；Produces PASS/FAIL 与证据。阻塞：T1, T2。进度：done（同步审查 PASS：相关回归 123/123、真实 bare 仓库 v1-only 首推、最终全量 9621/9617/0/4；界面审查 PASS）
  - 步骤：读 diff → 跑验证 → 回归探针 → 结论。
