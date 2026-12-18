# 任务面板改为内容互换：去自铺底色、隐藏底页

**Goal:** `.taskPanel` 不再自铺 `--cm-surface-2` 底色；打开时隐藏底下的 `.shellMain` 让宿主底色直接透出，关闭时立即还原底页并取消旧的淡出退场，动效改为与页签切换一致的“内容互换”。

**依据：** 用户 2026-12-17 会话结论（任务面板自己铺 `#2c2c2e`，与透明根透出的宿主底差一档；用户选定“透明 + 藏底页 + 内容互换动画”）；适用规则 `docs/architecture/client-ui-rules.md`、`DESIGN.md`、`AGENTS.md`。

## 0 已核实事实

- `.section` 已无背景声明（`src/client/styles/base/tokens.css:3-23`），根节点透明，透出宿主设置面板底色。
- `.taskPanel` 仍有 `background: var(--cm-surface-2)`（`src/client/styles/base/shell.css:438`），`--cm-surface-2` = `var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base))`（`tokens.css:53`），暗色 `#2c2c2e`；用户截图采样：导航区约 `#151517`（宿主底色），面板区 `#2c2c2e`。
- `.taskPanel` 以 `position:absolute; inset:0` 覆盖 `.shellContent`，底下的 `.shellMain` 保持挂载（`src/client/shell/TaskShell.tsx` 头注释、`src/client/ConfigManagerSection.tsx` 渲染结构）。
- 现有开合动画：`taskPanelIn` 入场（`shell.css:439`），关闭走 `[data-state='closed']` 的 `taskPanelOut` 150ms（`shell.css:442-445`）；`src/client/css-motion-guard.test.ts` 的 t13-5 强制要求 `taskPanelOut` 存在；`src/client/css-token-guard.test.ts` 的 token-07 钉 `.section` 无背景与 `--cm-surface-2` 跟随 layer-2。
- DS Bot 设置页把插件放进 `.bt-settings-scroll > .bt-dsh-section`（`shell.css:411-424`），那里真实底色由宿主的容器决定，插件无法假设是哪一个变量；透明 + 隐藏底页在 DSH / DS Bot 都透出真实宿主底色。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | `.taskPanel` 去掉背景声明，由宿主底色透出 | 用户要求页面整体统一透视；不再猜宿主用哪个变量 |
| 2 | 任务打开时 `.shellMain` 用 `visibility:hidden` 隐藏，关闭态立即恢复 | 底页仍在 DOM 中保留滚动/展开态；只隐藏避免透出下层内容；`visibility` 不丢滚动位置且不可聚焦 |
| 3 | 隐藏规则只匹配 `.taskPanel[data-state='open']` | 关闭（`data-state='closed'`）即恢复底页，退出中不可见的面板不再遮挡 |
| 4 | 移除 `taskPanelOut` 退场动画，`[data-state='closed']` 立即 `visibility:hidden`，保留 220ms 兜底卸载 | 透明面板淡出会与底页叠字；透明 + 藏底页下进出都是“内容互换”，进入保留现有 `taskPanelIn` |
| 5 | 保留 `--cm-surface-2 = layer-2` 供卡片/弹窗/状态栏使用 | 本次只动任务面板大底，小表面继续做分层 |
| 6 | 更新动效守卫：`taskPanelOut` 移出退场必查列表，新增任务面板透明/藏底页守卫 | 旧守卫会阻止合法移除退场动画；新行为需要回归守护 |

## 2 改动面

- `src/client/styles/base/shell.css`：`.taskPanel` 去 `background`；`.taskPanel[data-state='closed']` 改 `visibility:hidden` 并去掉退场动画；新增 `.shellContent:has(> .taskPanel[data-state='open']) > .shellMain { visibility: hidden; }`；删除 `@keyframes taskPanelOut`；同步注释；reduced-motion 块同步。
- `src/client/css-token-guard.test.ts`、`src/client/css-motion-guard.test.ts`：新增/调整守卫与负向自检。
- 文档面：`DESIGN.md`（任务层面板与动效口径）、`docs/ui/primitives-and-shell.md`（taskPanel 不透明 → 透明 + 藏底页/内容互换）、`CHANGELOG.md` 的 `## [Unreleased]` 修复条目（先加载 `changelog-writing`）。
- 不改 `TaskShell.tsx` / `ConfigManagerSection.tsx` 的挂载与状态逻辑。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `.taskPanel` 规则不再声明 `background` / `background-color` |
| AC2 | 任务打开（`data-state='open'`）时 `.shellMain` 计算样式为 `visibility: hidden`；关闭态可见 |
| AC3 | 真实渲染中打开态任务面板像素与宿主底色一致，不出现 `#2c2c2e` 自铺底（透明透出宿主底） |
| AC4 | 关闭任务立即显示底页且无空底/叠字；打开仍保留 `taskPanelIn` 入场，reduced-motion 下无动画 |
| AC5 | `npm run typecheck`、相关测试、`npm run build`、`bundle-selfcontained`、`npm run check:all` 通过 |

## 4 边界 / 风险

- `visibility: hidden` 不丢滚动位置；底层元素不可聚焦。
- 切换 origin 页签或 `exitingTask` 220ms 内重复打开，只看 `data-state` 属性选择器，无额外 JS 定时状态。
- 进入首帧 `opacity:0` 会看到宿主空底，与切页签一致，属用户确认的“内容互换”取舍。
- 卡片/弹窗的 `--cm-surface-2` 不变，不受影响。

## 5 非目标

- 不改 `--cm-surface-2` 与卡片/弹窗/状态栏底色。
- 不改 `TaskShell` 挂载策略、focus 管理、run-store 状态机。
- 不改宿主主题 token。
