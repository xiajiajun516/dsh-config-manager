# Walkthrough — 任务面板改为内容互换

> 状态：done

## 1 改动

- `src/client/styles/base/shell.css`：`.taskPanel` 去掉 `background: var(--cm-surface-2)`；新增
  `.shellContent:has(> .taskPanel[data-state='open']) > .shellMain { visibility: hidden; }`；
  `[data-state='closed']` 改为 `pointer-events: none; visibility: hidden; animation: none;`；
  删除 `taskPanelOut` keyframes 与引用；保留 `taskPanelIn` 入场与 reduced-motion 块。
- `src/client/css-token-guard.test.ts`：新增 `token-08` 及其负向自检（任务面板无背景、打开态隐藏底页、关闭态立即隐藏）。
- `src/client/css-motion-guard.test.ts`：t13-5 的退场必查列表移除 `taskPanelOut`。
- `src/client/shell/TaskShell.tsx`：仅同步 `closing` / `onCloseEnd` / 兜底时长注释（无行为改动）。
- 文档：`DESIGN.md`、`docs/ui/primitives-and-shell.md` 更新任务面板透明 + 藏底页 + 内容互换口径；
  `CHANGELOG.md` 的 `## [Unreleased]` 修复条目「插件背景跟随宿主底色」合并写入并更新英文；
  重新生成 `docs/audits/agent-context-inventory.generated.md`。
- 未改 `--cm-surface-2`（卡片/弹窗/状态栏仍 layer-2）、未改 `TaskShell` 挂载与 run-store 状态机。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 回归守卫（先红后绿） | `node --test src/client/css-token-guard.test.ts src/client/css-motion-guard.test.ts` | 加测后 `token-08` FAIL（taskPanel 仍铺背景、缺隐藏规则等 4 条）；实现后 21/21 PASS |
| 守卫组合 | `node --test src/client/css-structure-guard.test.ts src/client/css-token-guard.test.ts src/client/css-scale-guard.test.ts src/client/css-layout-only-guard.test.ts src/client/css-motion-guard.test.ts` | 41/41 PASS |
| 类型检查 | `npm run typecheck` | PASS |
| 构建 | `$env:TEMP=(Resolve-Path .tmp/buildtmp).Path; npm run build` | PASS（`lib/client.js` 609.97 kB） |
| 构建产物选择器核对 | node 读取 `lib/client.js` | PASS：编译为 `.H87Y1q_shellContent:has(>.H87Y1q_taskPanel[data-state=open])>.H87Y1q_shellMain{visibility:hidden}`，`.taskPanel` 规则无 background，`taskPanelOut` 不存在 |
| 产物自检 | `node --test src/client/bundle-selfcontained.test.ts` | 1/1 PASS |
| 全量门禁 | `npm run check:all` | PASS（先用 `node scripts/audit-agent-context.mjs` 同步审计文件后重跑通过） |
| 全量测试 | `npm test` | 9330 tests：9326 pass、0 fail、4 skipped（约 356s） |
| 真实渲染夹具 | `node .tmp/visual-task-panel-check.mjs`（Playwright + Chromium，载入 DSH 主题 CSS 与插件 bundled CSS） | 见下表与截图 |

**视觉夹具结果**（`docs/plans/2026-12-17-task-panel-content-swap/` 未存放图片，截图在 `.tmp/`）：

| 场景 | `.taskPanel` 计算样式 | `.shellMain` visibility | 备注 |
|---|---|---|---|
| 打开，宿主底 `#151517`（`open-base`） | `background: rgba(0,0,0,0)`，visible，`animationName: taskPanelIn` | hidden | 截图 `.tmp/visual-task-open-base.png`：面板空白区与宿主同色，无 `#2c2c2e` 自铺底 |
| 打开，宿主底换 `#2c2c2e`（`open-layer2`） | 同上 | hidden | 截图 `.tmp/visual-task-open-layer2.png`：证明透出的是宿主色，不是写死颜色 |
| 关闭（`closed-base`） | `background: rgba(0,0,0,0)`，hidden，`animationName: none` | visible | 截图 `.tmp/visual-task-closed-base.png`：底页立即还原、面板立即消失 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `token-08` 通过；编译产物 `.taskPanel` 规则无 `background` |
| AC2 | PASS | Chromium 计算样式：打开态 `.shellMain` hidden，关闭态 visible；`token-08` |
| AC3 | PASS（夹具）/ 未在 DS Bot 进程内实测 | 两种宿主底色下 `.taskPanel` 背景均为 `rgba(0,0,0,0)`，截图与宿主同色 |
| AC4 | PASS | 关闭态 `visibility:hidden` + `animation:none`、底页立即可见；打开态 `animationName: taskPanelIn`；reduced-motion 块保留 `animation:none` |
| AC5 | PASS | `typecheck`、守卫、`build`、`bundle-selfcontained`、`check:all`、`npm test` 均通过 |

## 4 决策 / 偏差（ruling）

- `Ruling: 关闭态写 animation: none — 让 220ms 快速重开时 taskPanelIn 能重播，同时不播退场动画 — 若不给 closed 覆盖 animation，快速重开时浏览器不会重播入场`（`token-08` 接受 `none`、拒绝其他动画）。
- 用户 2026-12-17 已确认采用“透明 + 藏底页 + 内容互换动画”方案后再动手。

## 5 未验证 / 遗留

- 未在 DS Bot 桌面进程内做插件热重载截图；夹具载入当前 DSH 安装的 `base.css`/`design-platform.css` 与插件 bundled CSS 在 Chromium 真实渲染。插件需使用新 `lib/` 重载/重启后生效。
- 卡片/弹窗/状态栏仍使用 `--cm-surface-2`（`#2c2c2e` 层次），不在本次范围。
