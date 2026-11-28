# 加载态审计（2026-11-28，T1）

## 0. 背景与判定线

`src/client/ConfigManagerSection.tsx:606` 以 `key={panel}` 挂载每个页面，切页 = 卸载整棵页面、
切回来 = 全新挂载。凡是活在组件 `useState` 里的"请求进行中"标记，切页即消失；而请求本身在宿主侧照跑 ——
用户看到的是"还没点"，再点一次就是第二份重活（导入的 `/plan` 真机实测 104 秒，470 MB 备份 / 9231 条目）。

判定线（与计划 §0 D4 一致）：

- **持久化**：宿主写操作，或长请求（> 5 s），且**离页后仍在跑**；
- **不持久化**：首屏 GET、弹窗内 loading、行内确认/短写、复制与 Toast、纯 UI 开关；
- 只看"离页后在途"这一件事 —— 结果的可见性另有通道（全局 Toast / `run-store` 运行记录 /
  再次挂载时的列表重拉），不拿"结果要不要可见"当持久化理由。

落地方式：`src/client/in-flight.ts`（模块级注册表 + `useSyncExternalStore`，token 集合并发策略，
**不进 sessionStorage**：刷新后没有可重连的请求句柄，存 `true` 只会留下永远转圈的按钮）。

结论先行：**8 处需要跨挂载保留（7 个 key），已全部接上 `in-flight`**；其余 16 个标志按判定线不持久化，理由逐项列出。
`sync` 页整体排除（另一会话在改）。

## 1. 已持久化（接 `in-flight`）

| 页面 | 文件:行（读取） | 标志 | 为什么离页仍在跑 | key |
| --- | --- | --- | --- | --- |
| 导入向导（兼容性页"下一步"） | `src/client/import/use-import-wizard-controller.ts:189` | `planning` | `/plan` 全量 adapter 比对，实测 104 s；宿主侧继续跑，前端卸载不影响 | `import.plan` |
| 导入向导（加密容器解锁） | `src/client/import/use-import-wizard-controller.ts:157` | `unlocking` | 解密整包 + 立刻 `selectZip` 分析，几十秒量级 | `import.unlock` |
| 导入向导（迁移前咨询） | `src/client/import/use-import-wizard-controller.ts:164` | `consultLoading` | 读快照内容打分，数十秒；只读但同样长 | `import.consult` |
| 导入面板（外部来源产包） | `src/client/import/ForeignImportView.tsx:125` | `importing` | `POST /foreign-import` 是**宿主写**（拷外部 agent 目录 + 落 ZIP，`src/routes/foreign.ts:171-182`），无 AbortController ⇒ 离页继续跑，`onReady` 到达后仍会把向导接上 | `import.foreign` |
| 首页 | `src/client/home/HomePanel.tsx:186` | `backupRunning` | `POST /backup-run` 宿主写，备份几秒到几十秒；本文件 `:272-276` 早就记过"用户点完很可能已切页" | `home.backup` |
| 首页定时备份卡 | `src/client/home/BackupScheduleCard.tsx:79` | `running` | 同一个 `/backup-run`，同一份耗时 | `schedule.backup` |
| 市场（我的配置，删除） | `src/client/market/MyConfigsView.tsx:145` | `deletingId`（= `useFlightDetail`） | `POST /me/delete` 是**宿主写**（删本地索引与文件、已收录时开下架 PR）；离页后仍跑完，回来能对同一条目再点一次删除 | `market.delete`（载荷 = 条目 id） |
| （同上，两处入口共用宿主 RunRegistry 防重） | — | — | — | — |

接线要点（每条都必须满足，测试锁在 `src/client/import/use-import-wizard-controller.test.ts:160` 起的用例里）：

1. 防重入读**同一份 store**：`if (isInFlight(key)) return`（`use-import-wizard-controller.ts:442`、
   `:522`、`HomePanel.tsx:286`、`BackupScheduleCard.tsx:165`、`ForeignImportView.tsx:194`、
   `MyConfigsView.tsx:580`）——
   不再用 `planningRef` 这类本地副本（两份真相迟早对不上，已删）。
2. `beginFlight` 的 `end()` **一律无条件**放在 `finally`：`use-import-wizard-controller.ts:411`（consult，
   `.finally` 在 `:425`）、`:447`（plan，`finally` 在 `:478-480`）、`:528`（unlock，`finally` 在 `:576-578`）、
   `HomePanel.tsx:287`、`BackupScheduleCard.tsx:166`、`ForeignImportView.tsx:195`、`MyConfigsView.tsx:603`。
   原来 `HomePanel`/`BackupScheduleCard` 把收尾夹在 `aliveRef`/`mountedRef` 里 —— 离页那次不放手，
   等于按钮永远转圈，这正是必须一并修掉的地方。
3. 结果通知不看挂载态：备份成功/失败走全局 Toast（`BackupScheduleCard.tsx:172-181`）。
4. **保持本地**的非请求态：`previewStage`（预览子页）、`sessionFormatBlocked`（`/plan` 被 409 拒的
   门禁态，刷新后按当前选择重新请求即可）—— 见 `use-import-wizard-controller.ts:166-186` 的注释。

## 2. 不持久化（逐项）

### 2.1 首屏 GET / 列表重拉（重挂载即自愈）

| 页面 | 文件:行 | 标志 | 为什么不需要 |
| --- | --- | --- | --- |
| 首页 | `src/client/home/HomePanel.tsx:167` | `loading` | 首屏三条快请求的骨架；重挂载重跑，丢的只是"上一次的骨架" |
| 市场（我的配置） | `src/client/market/MyConfigsView.tsx:118` | `statusLoading` | `/me/status` 短读；重挂载重跑 |
| 市场（我的配置） | `src/client/market/MyConfigsView.tsx:125` | `listLoading` | 已上传列表短读；重挂载重跑 |
| 恢复（覆盖率体检） | `src/client/recovery/CoverageAuditCard.tsx:62` | `loading` | 挂载即 `load(0)`（`:122-129`），卸载按 `aliveRef`+`seqRef` 主动丢弃结果 —— 设计上就是"回来重扫一遍"；只读、无写入，重复扫描无副作用 |
| 恢复（回滚点卡） | `src/client/recovery/RollbackCard.tsx:168` | `refreshing` | 列表重拉（短读），重挂载本来就重拉 |
| 恢复（回滚点预览） | `src/client/recovery/RollbackCard.tsx:134` | `previewLoading` | 弹窗内的一次性预览请求 |

### 2.2 弹窗内 loading（离页 = 关弹窗，回来是新的会话）

| 页面 | 文件:行 | 标志 | 为什么不需要 |
| --- | --- | --- | --- |
| 恢复（会话体检） | `src/client/recovery/SessionHealthCard.tsx:49` | `loading` | 只在该卡片的弹窗打开时发（`:74-83`），`open=false` 即不发；回来重开即重扫 |
| 恢复（不完整副本） | `src/client/recovery/IncompleteCopiesSection.tsx:38/39` | `pending`/`busy` | 行内确认（`pending` 就是确认条）+ 删除档案目录；破坏性动作必须逐次确认，离页丢的只是视觉忙态，重挂载由父级 `/recovery/status` 重拉显示真实结果；宿主 `mutation-lock` 拒绝并发写 |
| 恢复（不完整副本） | `src/client/recovery/IncompleteCopiesSection.tsx:42` | `unlocking` | 解除 SAFE MODE，一次短写；结果由父级状态重拉可见 |
| 产物库（恢复执行） | `src/client/library/LibraryActions.tsx:135` | `running` | 该标志只服务执行恢复，且**只在确认弹窗内**（`:488-523` `busy`/`closeDisabled`/`loading` 全在 Modal 里）；宿主 `RunRegistry` 才是防重权威（`:178` 注释），运行记录进 RunsCenter |
| 产物库（远端拉取） | `src/client/library/LibraryActions.tsx:134`（`pull`） | `pull.phase` | 阻塞式 Modal（`:436-481`），遮罩 + focus trap 挡住页面其余部分 |
| 产物库（行内动作） | `src/client/library/LibraryActions.tsx:145-147` | `reportPending` | 行内 pending 一律上抛壳层（`ArtifactRowView.pending`），本组件**不自存**忙态（`:141-143` 注释：自存就是上一个 bug 的成因）；每个动作都是短往返 |
| 产物库（查看） | `src/client/library/LibraryActions.tsx:139` | `inspect.loading` | 弹窗内只读分析 |
| 环境（档案详情） | `src/client/environment/EnvironmentPanel.tsx:135` | `detailLoading` | 详情弹窗内的按需 GET（`:739` `Modal busy={detailLoading}`），AGENTS 定的"按需 detail + 短 TTL 缓存" |
| 关于（更新检查） | `src/client/about/AboutPanel.tsx:53` | `updateChecking` | 只读探测 + 明确离线文案 + 可重试；有界超时，回来重跑 |
| 关于（发行说明） | `src/client/about/ReleaseNotesDialog.tsx:91/92` | `loading`/`loadingMore` | 弹窗内分页 GET |
| 聊天（回滚审查） | `src/client/chat/RollbackReviewDialog.tsx:145` | `busy` | 弹窗内的回滚写入；弹窗关闭即放弃这次交互，副作用与结果由回滚点台账 / RunsCenter 承载，重开后读的是宿主真实状态 |
| 市场（我的配置向导） | `src/client/market/MyConfigsWizard.tsx:58` | `relisting` | 只驱动结果卡上"重新收录"按钮；整个向导在 Modal 里（`:88-91` `busy={wizard.running || wizard.validating}`），失败走全局 Toast + 收录状态轮询 |
| 运行中心 | `src/client/common/RunsCenter.tsx:76` | `busyId` | 跳过一个导入单元的短写；RunsCenter 自己就是进度源（列表轮询），跳过后行状态自己会变 |
| 运行中心 | `src/client/common/RunsCenter.tsx:203` | `lockBusy` | 锁恢复的短写，结果由 `/runs` 的 `lock` 字段回读 |

### 2.3 已在 `run-store`（真正的可恢复状态，别重复登记）

| 页面 | 文件:行 | 标志 | 为什么不需要 `in-flight` |
| --- | --- | --- | --- |
| 导出 | `src/client/export/ExportView.tsx:98` | `downloading` | 导出 run 本体与 `downloaded` 标记都在 `run-store`（`:76` `useSyncExternalStore`），刷新也能恢复；这里只镜像"最后一次落 ZIP 到浏览器"，离页后 `runStore.patch({export:{downloaded:true}})` 照样写进 store，回来就能看到已完成 |
| 市场（装回） | `src/client/market/MyConfigsView.tsx:140` | `install` | `restoreMyInstall()` 从 `run-store` 切片恢复（`:140`），每次变更 `commitInstall` 回写（`:249-259`）；装回向导整块在弹窗里，状态不在组件内 |
| 导入向导驱动 | `src/client/import/use-import-wizard-controller.ts:103` | `state` | 向导/计划/冲突决策本来就在 `run-store`（sessionStorage 白名单），这里不是加载态 |

## 3. 补录候选（本轮之后仍剩 1 项）

判定线会命中、但不在本计划 §0 A1 的六个 key 里 —— 接之前需要先定 key 与"重复提交"的宿主语义：

1. ~~`src/client/market/MyConfigsView.tsx` `deletingId`~~ —— **本轮已接**（key `market.delete`，载荷 = 条目 id）：
   删除已上传条目是宿主写（删本地索引与文件、已收录时开下架 PR），离页后仍会在宿主侧跑完，原先回来能对同一条目
   再点一次删除。重入闸门与行级 spinner 的跨挂载保留都交给 `in-flight`。宿主侧同 id 重复删除的**幂等性本轮未单独
   核验**，闸门是唯一防线（要再收紧得在路由里加"删除中"判定）。
2. `src/client/recovery/CoverageAuditCard.tsx:62` `loading` —— 大档案上覆盖率体检可能超过 5 s，当前靠"回来重扫"自愈；
   若出现"重复扫描拖慢宿主"的真机反馈，再升级成 `in-flight`（key 建议 `recovery.audit`）。

## 4. 排除项

- **`sync` 页整体排除**：`src/client/sync/**`（含 `SyncPanel`/`SyncSettingsView`/`AutoSyncCard` 等）由另一会话在改，
  本轮不读判定、不动代码；等那条线落地后按同一判定线补审计。
- 复制/toast（`CopyButton`、`toast-store`）与纯 UI 开关（面板展开、picker 打开）不在审计面内 —— 它们没有请求在途。

## 5. 回归口径（不靠读代码判断，靠手动切页验证）

对 7 个 key 逐个做同一套动作：**触发 → 立刻切到另一页 → 等 2 s → 切回**，期望：

1. 按钮仍显示 loading 且 `disabled`/`aria-busy`（`Button loading` 自带），文案不变；
2. **带闸门的写操作**（`/plan`、`/backup-run`、`/foreign-import`、`/me/delete`）切回后再点一次**不会**
   发出第二份请求（`isInFlight` 闸门）；
3. 请求结束后按钮恢复可点（`finally` 里无条件 `end()`）；
4. 刷新页面（F5）后按钮**不再**显示进行中（`in-flight` 不进 sessionStorage）。

第 2 条只对上面那四个端点成立，**不能套到全部 key 上**：`import.consult`（迁移前咨询）是**只读**咨询，
重挂载**按设计**自动重发 —— 那个 `useEffect` 的依赖是 `[step, imp.zipPath, api]`，切回来就是一次全新
挂载，本来就该重新咨询一遍（`use-import-wizard-controller.ts:408-427`）。它也**刻意不加重入闸门**：
旧请求的 `.then` 在卸载后被 `cancelled` 丢掉，新挂载若因闸门而不发请求，就永远拿不到报告——界面会
停在"咨询中"骨架，直到旧请求结束（而结果不会送到新页面）。所以这一条的期望是「切回后自动重发一次、
结果照常出现」，不是"不发第二份"。

第 2 条最容易被"看起来没问题"掩盖：真机用 DevTools Network 面板确认 `/plan`、`/backup-run`、
`/foreign-import`、`/me/delete` 各只出现一次。
