# 任务清单 — 缩短运行中页/状态栏的任务结束残留

- [x] T1 写失败测试：`runs-center-view.test.ts` 新增 `runsPollIntervalMs` 档位用例；`runs-center-guard.test.ts` 新增两处接线守卫
  - 接口：Consumes `RunState[] | null`；Produces `runsPollIntervalMs`（500/1500）
  - 阻塞：无
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T2 实现纯函数并接入 `RunsCenter.tsx` 与 `ConfigManagerSection.tsx`
  - 接口：Consumes `runsPollIntervalMs`；Produces 活动态 500ms / 空闲 1500ms 轮询
  - 阻塞：T1
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T3 构建并用 Web 真机探针复测残留时长；同步 CHANGELOG 与审计清单
  - 接口：Consumes T2 产物；Produces 探针前后对比、变更记录
  - 阻塞：T2
  - 步骤：基线检查 → 修改 → 复验
- [x] T4 验证：`npm run typecheck`、相关测试、`npm run build`、`bundle-selfcontained`、`npm run check:all`、`npm test`；写 walkthrough
  - 接口：Consumes T1–T3；Produces 验证证据与 AC 判定
  - 阻塞：T3
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
