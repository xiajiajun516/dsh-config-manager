# issue #226：Sync v2 凭据承诺收口（implementation plan）

**Goal:** 让 Git / WebDAV / S3 的同步 2.0 通道不再承诺「导出密钥」：隐藏无效开关、按实际能力渲染推送预览徽标、修正文档；Gist（v1）保持现有能力。

**依据：** issue #226（已核实代码见 §0）；适用规则见 `AGENTS.md`、`docs/architecture/sync-rules.md`、`docs/architecture/client-ui-rules.md`；用户 2026-12-24 确认推荐组合：1A（v2 不搬运凭据）/ 2A（非 Gist 隐藏开关）/ 3A（跨机迁移走加密备份导出导入）/ 4（记录未来 v2 凭据约束）/ 5（本轮范围与独立分支）。

## 0 已核实事实

- 非 Gist 通道的手动推送走 v2（`src/client/sync/use-sync-panel-controller.ts:852-861`），Gist 仍走 v1 `api.push`（`:881`）。
- v2 导出点恒 `includeSecrets: false`（`src/sync/v2/engine/executor.ts:1838`、`local-object-index.ts:131/256`、`host-restore.ts:326/361/682`、`json-apply.ts:71`、`section-scan.ts:70-71`）；v2 没有凭据载荷槽位，也没有恢复侧凭据迁移项。
- 推送预览 `v2PushPreviewFromDiff` 直接取 `credentialsIncluded: options.includeSecrets`（`src/ui/sync-overview.ts:294-299`），调用处传 `chCurrent.includeSecrets`（controller `:812-815`）。
- 「导出密钥」开关对所有通道渲染（`src/client/sync/SyncSecuritySection.tsx:65-72`），提示文案承诺「随同步写回本机凭据」（`src/client/sync/sync-locales.ts:316-317`）；README 中英两版仍描述 v1 行为（README.zh-CN `:64`、`:378`；README `:63`、`:380`）。
- v1 凭据是独立加密载荷 `snapshot.credentials`（`src/sync/sync-engine.ts:769-789`），不进任何分区。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | v2 通道（git / webdav / s3）不搬运凭据；只有 Gist（v1 快照）保留「导出密钥」 | 用户选 1A；v2 对象/版本模型没有凭据槽位，且凭据不可回滚、进版本历史删不掉 |
| 2 | 非 Gist 通道隐藏「导出密钥」开关，不显示说明文案（保持设置页简洁） | 用户选 2A；不留无效开关；web profile 实测后用户要求移除迁移提示行（见 walkthrough Ruling） |
| 3 | 推送预览 `v2PushPreviewFromDiff` 去掉 `includeSecrets` 入参，恒 `credentialsIncluded: false` | 徽标按引擎能力渲染，不再被配置写错 |
| 4 | `sync-selection.json` 的 `includeSecrets` 字段与校验保持不动 | 兼容 Gist 与旧配置，不做 schema 迁移 |
| 5 | 跨机迁移凭据的推荐路径是导出页「加密备份 + 导出密钥」→ 另一台导入；Gist v1 可继续随同步迁移 | 用户选 3A；现成能力，零新开发 |
| 6 | 不在本 issue 实现 v2 凭据；未来若做须满足：不进版本历史/归档、不参与自动同步、恢复逐条确认、覆盖写 | 用户确认第 4 条约束，避免返修 |

## 2 改动面

- `src/ui/sync-settings-view.ts`：新增 `syncChannelCarriesSecrets(channel)` 能力判定（仅 gist 为 true）。
- `src/ui/sync-settings-view.test.ts`：新增能力判定单测。
- `src/ui/sync-overview.ts`：`v2PushPreviewFromDiff` 移除 `includeSecrets` 入参，`credentialsIncluded` 恒 false。
- `src/ui/sync-overview.test.ts`：更新调用并断言 `credentialsIncluded: false`。
- `src/client/sync/use-sync-panel-controller.ts`：调用 `v2PushPreviewFromDiff` 不再传 `includeSecrets`。
- `src/client/sync/SyncSettingsDialog.tsx`：向安全段传 `supportsIncludeSecrets={syncChannelCarriesSecrets(channel)}`。
- `src/client/sync/SyncSecuritySection.tsx`：按 `supportsIncludeSecrets` 条件渲染「导出密钥」行；false 时不渲染该行，也不加说明文案。
- `src/client/sync/sync-locales.ts`：修正 `section.description` / `mode.securityHint` 的凭据承诺（不含迁移提示键）。
- `src/client/sync/SyncSettingsView.test.ts`：钉住安全段条件渲染、dialog 能力传参、控制器不再用配置值伪造徽标。
- `README.md`、`README.zh-CN.md`：凭据同步描述按通道区分（v2 不含凭据；Gist v1 与加密备份/导入）。
- `CHANGELOG.md`：`## [Unreleased]` › Fixed 增加 #226 中英条目。
- 文档面：`docs/architecture/sync.md`（§8 已知限制补「v2 不搬运凭据」）、`README.md` / `README.zh-CN.md`（同上）；计划三件套在本目录。
- `.dsh/issue-ledger.md`：登记 #226 `awaiting-release`（修复提交 sha 随修复提交后写入）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `syncChannelCarriesSecrets` 仅对 gist 返回 true；git / webdav / s3 / undefined 返回 false；有单测且先红后绿 |
| AC2 | `v2PushPreviewFromDiff` 类型不再接受 `includeSecrets`，返回 `credentialsIncluded: false`；通道配置即使存有 `includeSecrets: true` 也不会显示含凭据 |
| AC3 | 非 Gist 通道的设置弹窗不渲染「导出密钥」开关，也不显示额外说明文案；Gist 仍渲染开关 |
| AC4 | README 中英与 `docs/architecture/sync.md` 不再承诺 v2 通道搬运凭据；界面无迁移提示文案残留 |
| AC5 | `npm run typecheck`、相关测试、`npm run check:all` 通过；全量 `npm test` 0 fail |
| AC6 | 计划三件套 `check-plans` 通过；CHANGELOG 条目中英配平；issue #226 已回结论评论 |

## 4 边界 / 风险

- 弹窗的 `channel` 为 undefined（类型上是可选）时按不支持处理，不渲染「导出密钥」；宿主实际总是传当前通道。
- 旧配置中非 Gist 通道的 `includeSecrets: true` 保留不清理，预览与引擎都不再使用它。
- 只隐藏 UI 开关与修正预览/文档，不改 `/sync/v1`、Gist 行为与 v2 引擎/路由。
- 新文案走 i18n 字典键，避免 i18n hardcoded guard 计数漂移。

## 5 非目标

- 不实现 v2 凭据载荷、不给 `/sync/v2/run` 增加 `includeSecrets` 入参、不改 v2 引擎与路由。
- 不删除 `sync-selection.json` 的 `includeSecrets` 字段，不改 schema 迁移。
- 不取消 Gist v1 的「导出密钥」；不新建独立「凭据迁移包」功能（Move 3，另开 issue 评估）。
