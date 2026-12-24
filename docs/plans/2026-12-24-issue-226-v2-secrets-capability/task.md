# 任务清单 — issue #226 v2 凭据承诺收口

- [x] T1 能力判定与预览徽标不再谎报：`src/ui/sync-settings-view.ts` 新增 `syncChannelCarriesSecrets`；`src/ui/sync-overview.ts` 的 `v2PushPreviewFromDiff` 去掉 `includeSecrets` 入参并恒返回 `credentialsIncluded: false`；`src/client/sync/use-sync-panel-controller.ts` 改用新签名；补 `src/ui/sync-settings-view.test.ts` 与 `src/ui/sync-overview.test.ts`（先红后绿）
  - 接口：Produces `syncChannelCarriesSecrets(channel: SyncChannelName | undefined): boolean`；`v2PushPreviewFromDiff(diff, selectedSections, { encrypted })`
  - 阻塞：无
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑相关测试通过
- [x] T2 设置弹窗按通道隐藏「导出密钥」并给迁移提示：`src/client/sync/SyncSettingsDialog.tsx` 传 `supportsIncludeSecrets={syncChannelCarriesSecrets(channel)}`；`src/client/sync/SyncSecuritySection.tsx` 条件渲染该行、false 时渲染 `mode.syncNoCredentialsHint`；`src/client/sync/sync-locales.ts` 补中英键；`src/client/sync/SyncSettingsView.test.ts` 加守卫
  - 阻塞：T1
- [x] T3 文档与变更记录：更新 `README.md`、`README.zh-CN.md`、`docs/architecture/sync.md`（§8）与 `CHANGELOG.md` 的 Unreleased › Fixed 中英条目
  - 阻塞：T1, T2
- [x] T4 验证与收尾：`npm run typecheck`、相关测试、`npm run check:all`、全量 `npm test`；提交（修复 + 台账）；写 walkthrough 验收；issue #226 回结论评论
  - 阻塞：T1, T2, T3
