# Walkthrough — 活动页显示运行中的同步与有意义的同步记录

> 状态：done

## 1 改动

- `src/core/run-registry.ts`：
  - 以 `isHiddenAutosyncRun(state)` 取代 `isBackgroundAutosyncRun`：非 autosync 不隐藏；`running` 不隐藏；终态用户发起触发词（`manual` / `enable-toggle` / `unlanded-retry`）保留；其余仅 `result.worked === true` 保留。移除旧的 `isIdleAutosyncRun` / `isLocalChangeAutosyncRun`。
  - 新增 `withOperationRunContext(runId, fn)`，复用现有 `operationRunStorage` ALS，让调度器把 `onProgress` 进度写进已登记的 autosync run。
- `src/sync/autosync-scheduler.ts`：
  - v2 分支把 `runV2AutosyncRound` 包进 `withOperationRunContext(runId)`，使 `index.ts` 的 `onProgress → updateCurrentOperation` 写入本轮 autosync run 的 `section / item / itemTotal / detail / log`。
  - `runV2AutosyncRound` 按本轮 outcome 计算 `worked`（真实 success 无 skipReason / partial / failed 为 true，upToDate 与 skipped 为 false）并随 `finishRun` 写入 `result.worked`。
- `src/routes/import.ts`：`/runs` 的 `recent` 与默认 active 两条 scope 共用 `!isHiddenAutosyncRun(run)`；同步更新注释。
- 测试：`src/core/run-registry-runs.test.ts`、`src/sync/v2/coordinator/v2-autosync-round.test.ts`、`src/sync/autosync-scheduler.test.ts`、`tests/host/run-cancel-api.test.ts`（H-05 守卫改用新判据并覆盖进度上下文离开后不串写）。
- 文档面：`CHANGELOG.md`（Unreleased Fixed 中英条目）、`docs/ui/primitives-and-shell.md`（运行中心自动同步可见口径）、`docs/evidence/sync-channel.md`（追加 2026-12-17 证据小节）；重新生成 `docs/audits/agent-context-inventory.generated.md`。
- 未改任务面板修复文件（`TaskShell.tsx` / `shell.css` / `overlays.css` 等属于同仓库在途计划 `2026-12-17-task-panel-content-swap` / `2026-12-17-task-panel-close-return`）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck`、`npm run typecheck:tests` | PASS |
| 定向测试 | `node --test src/core/run-registry-runs.test.ts src/sync/v2/coordinator/v2-autosync-round.test.ts tests/host/run-cancel-api.test.ts src/sync/autosync-scheduler.test.ts` | 121 pass / 0 fail（含跨 await 后进度仍写入当前轮、离开上下文不串写旧轮） |
| 全量测试 | `npm test` | 9333 tests：9329 pass、0 fail、4 skipped（duration 341884 ms） |
| 构建 | `$env:TEMP/TMP = .tmp/buildtmp; npm run build` | exit 0；`lib/client.js`、`lib/index.js` 等重建成功 |
| 产物自检 | `node --test src/client/bundle-selfcontained.test.ts` | 1/1 PASS |
| 编译产物核对 | node 读取 `lib/` | `withOperationRunContext` / `worked` / `isHiddenAutosyncRun` 均在构建产物中，旧 `isBackgroundAutosyncRun` 不再存在；`lib/client.js` 仍有 `shellContent:has` 隐藏规则 |
| 全量门禁 | `npm run check:all` | exit 0（arch / docs / css / layout / typecheck 全部通过；审计清单已同步） |
| 真机 DOM 探针 | `dsh --profile web --port 0 --no-open` + Playwright Chromium 打开临时实例；设置 → 备份与迁移 → 同步 → 命令面板「运行中」 | `.shellMain` 计算 `visibility: hidden`；`.taskPanel[data-state=open]` 计算 `visibility: visible`、覆盖区域 564×641；活动面板正文没有透出同步页内容（此前 `lib/` 旧构建同一操作会透出） |

**真机 DOM 探针原始结论摘要**：`content.cls=H87Y1q_shellContent`、`main.visibility=hidden`、`panel.visibility=visible`、`panelState=open`、`panelChildren=[MAIN.H87Y1q_shellMain#cm-page-panel, SECTION.H87Y1q_taskPanel#]`；`styles` 中的 `dsh-config-manager/config-manager.module.css` 含 `shellContent:has` 规则。

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `isHiddenAutosyncRun` 对 running 的后台触发（local-change / remote-poll / timer / startup）恒 false；v2 自动轮进度测试断言 running 时 `runs.listActive()` 含 autosync run 且 `isHiddenAutosyncRun` false；`/runs` 两条 scope 用同一判据 |
| AC2 | PASS | `活动页同步可见性…` 用例在跨 `setTimeout` 后断言 `section/item/itemTotal/detail/log` 写入本轮 run；`worked` 在 success（无 skipReason）为 true，upToDate/idle 为空，failed 保留 |
| AC3 | PASS | 核心判据测试覆盖终态隐藏/保留、manual/enable-toggle/unlanded-retry 空转仍保留、非 autosync 不隐藏、离开上下文不串写旧 run |
| AC4 | PASS（临时 DSH Web 实例实测）；桌面端进程待完整重启复验 | 最新构建在临时 DSH Web 实例打开活动面板时 `.shellMain` 为 `visibility: hidden`，底页不透出。桌面端宿主 PID 15332 进程自 21:03 启动、早于 21:21 的前端重建；需要完整退出并重开桌面端后才能加载新 `lib/`（本轮由用户重启后复验） |
| AC5 | PASS | typecheck、定向测试、全量 `npm test`、build、`bundle-selfcontained.test.ts`、`check:all` 均通过 |

## 4 决策 / 偏差（ruling）

- 用户 2026-12-17 选定口径：活动页运行中必显真实进度；结束后只保留手动 / 重试 / 真正有改动或失败的轮次 30 分钟，纯轮询不保留。
- `Ruling: 复用既有 operationRunStorage ALS 作为自动同步轮进度上下文 — 不另建进度协议，直接复用 updateCurrentOperation / appendCurrentOperationLog — 若未来 run-registry 的 ALS 语义变化需同步调度器包装`。
- `Ruling: 不改任务面板底页隐藏代码 — 现有工作区在途计划已完成（透明面板 + 打开态隐藏 .shellMain + 关闭态回场），本轮实测当前构建在 DSH Web 实例中 .shellMain 为 hidden — 重复改会与在途改动冲突；桌面端需完整重启加载新前端包`。

## 5 未验证 / 遗留

- 桌面端进程真实重启后活动页同步卡片与底页隐藏的最终目视复验留给用户（本轮启动的临时 Web 实例已实测底页隐藏；桌面端重启会加载同一 `lib/`）。
- v1 Gist 回退路径终态没有 `worked` 字段：后台终态仍按旧口径隐藏（运行中可见）；不是本轮目标。
- 活动页同步卡片复用既有 `runs.kind.autosync`（「自动同步」）文案与 `runStateProgress` 渲染，未新增专属标题或取消按钮；取消仍在同步页进行。
- 未提交其他会话在途的任务面板改动；本轮构建产物一并包含它们。
