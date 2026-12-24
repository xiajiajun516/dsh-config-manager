# Walkthrough — issue #226 v2 凭据承诺收口

> 状态：done

## 1 改动

- 通道能力单一事实源：`src/ui/sync-settings-view.ts` 新增 `syncChannelCarriesSecrets(channel)`，只有 `gist` 返回 true（其余 v2 通道与 undefined 均为 false）。
- 推送预览按实际能力：`src/ui/sync-overview.ts` 的 `v2PushPreviewFromDiff` 移除 `includeSecrets` 入参，`credentialsIncluded` 恒 false；`src/client/sync/use-sync-panel-controller.ts` 不再把通道开关传进去。
- 设置弹窗：`src/client/sync/SyncSettingsDialog.tsx` 传 `supportsIncludeSecrets={syncChannelCarriesSecrets(channel)}`；`src/client/sync/SyncSecuritySection.tsx` 条件渲染「导出密钥」开关，非支持通道直接不渲染、不加说明文案；`src/client/sync/sync-locales.ts` 修正 `section.description` / `mode.securityHint` 的凭据承诺。
- 文档：`README.zh-CN.md`、`README.md`、`docs/architecture/sync.md` §8、`CHANGELOG.md` Unreleased › Fixed 中英条目、`docs/audits/agent-context-inventory.generated.md`（audit 重生成）。
- 计划三件套：本目录。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 失败测试（红） | `node --test src/ui/sync-overview.test.ts src/ui/sync-settings-view.test.ts` | FAIL：P1 断言 `credentialsIncluded` actual undefined / expected false；sync-settings-view 因缺少 `syncChannelCarriesSecrets` 导出失败——先红 |
| 绿：纯逻辑与预览 | `node --test src/ui/sync-overview.test.ts src/ui/sync-settings-view.test.ts` | PASS 73/73 |
| 相关测试（含 i18n guard、客户端同步路径） | `node --test src/ui/sync-overview.test.ts src/ui/sync-settings-view.test.ts src/client/sync/SyncSettingsView.test.ts src/client/sync/sync-view.test.ts src/client/sync/sync-push-preview.test.ts src/client/sync/sync-push-preview-size.test.ts src/client/sync/sync-push-preserve-view.test.ts src/client/sync/remote-count.test.ts tests/i18n-hardcoded-guard.test.ts` | PASS 215/215 |
| typecheck | `npm run typecheck` | exit 0 |
| check:all | `npm run check:all` | 第一次因 `docs/audits/agent-context-inventory.generated.md` 过期（sync.md 字节/token 变化）exit 1；重跑 `node scripts/audit-agent-context.mjs` 后复跑 exit 0 |
| 规划守卫 | `node scripts/check-plans.mjs` | 59 个计划目录 OK |
| 全量测试 | `npm test` | PASS：9623 tests / 9619 pass / 0 fail / 4 skipped，exit 0，duration 482709ms |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `sync-settings-view.test.ts` 的「只有 Gist…」用例：gist true，git/webdav/s3/undefined false（先红后绿） |
| AC2 | PASS | `sync-overview.test.ts` P1 断言 `credentialsIncluded === false`；`v2PushPreviewFromDiff` 类型已无 `includeSecrets`，typecheck 通过 |
| AC3 | PASS | `SyncSettingsView.test.ts` 的 issue #226 守卫用例断言能力传参、条件渲染，且源码与字典都不含迁移提示文案；源码 diff（非 Gist 不渲染开关） |
| AC4 | PASS | README 中英、`docs/architecture/sync.md` §8 已改；界面无迁移提示文案残留，`check:all` 通过 |
| AC5 | PASS | typecheck exit 0、相关 215/215、check:all exit 0、全量 npm test 9623/9619/0/4（exit 0） |
| AC6 | PASS | check-plans 59 OK；CHANGELOG 条目中英成对；issue #226 已回结论评论 |

## 4 决策 / 偏差（Ruling）

- `Ruling: 非 Gist 通道只隐藏「导出密钥」开关，不显示迁移提示行 — 用户在 web profile 实测后明确要求移除界面上的该段文本、保持页面简洁 — 代价是设置页不再就地说明跨机迁移路径（README 与导出页仍有说明，需要时可恢复）。`

## 5 未验证 / 遗留

- 未做真实浏览器点击验证（无浏览器端到端；组件靠源码守卫与纯逻辑单测；本次改动由用户在 web profile 实测反馈驱动）。
- 未改 v2 引擎/路由与 `sync-selection.json` 的 `includeSecrets` 字段（按设计保留兼容）。
- #226 修复在独立分支 `fix/226-v2-secrets-capability`（提交 `e4112505`），已推送并开 PR #233；未进入 main 前不发版、不写死版本号。
