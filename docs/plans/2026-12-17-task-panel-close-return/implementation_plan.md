# 关闭任务面板时底页淡入回场

**Goal:** 任务面板关闭时面板立即消失，底下的 `.shellMain` 随即以“淡入 + 左向轻滑”回场，和打开时面板的 `taskPanelIn` 对称；保持面板透明、底页仅在任务打开期间隐藏。

**依据：** 用户 2026-12-17 在会话里从三个动画方案中选定第 3 条（“关闭时底页淡入回来”）；前序计划 `docs/plans/2026-12-17-task-panel-content-swap/` 已完成透明面板与藏底页。适用规则 `docs/architecture/client-ui-rules.md`、`DESIGN.md`、`AGENTS.md`。

## 0 已核实事实

- `src/client/styles/base/shell.css`：`.taskPanel` 无背景；打开态隐藏底页 `.shellContent:has(> .taskPanel[data-state='open']) > .shellMain { visibility: hidden; }`；关闭态 `.taskPanel[data-state='closed']` 立即 `visibility: hidden` + `animation: none`，底页随即可见但没有入场动画。
- `src/client/ConfigManagerSection.tsx`：关闭时 `exitingTask` 让 `TaskShell` 在 `closing=true`（`data-state='closed'`）下多留 `TASK_CLOSE_FALLBACK_MS=220ms` 供兜底卸载；这段时间可用于底页入场动画。
- 已有 `pageEnterBackward` 关键帧（`from { opacity: 0; transform: translateX(-14px); }`，180ms `--cm-motion-ease-out`），用于页签向左方向回切；`--cm-motion-base` = 180ms、`--cm-motion-ease-out` 均为现有 token。
- reduced-motion 块（`shell.css:496-502`）目前只关 `.taskPanel`、`.taskPanel[data-state='closed']`、`.taskBodyEnter` 的动画，需要把新的底页回场规则加入。
- 前序守卫 `token-08` 钉着任务面板无背景、打开态隐藏底页、关闭态立即隐藏；`css-motion-guard` 的 t13-5 已移除 `taskPanelOut`。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 关闭态底页入场复用 `pageEnterBackward`（opacity + translateX(-14px)，180ms `--cm-motion-ease-out`） | 与页签切换动画同一语言；面板从右进、底页从左回，方向自然 |
| 2 | 只用 CSS 选择器 `.shellContent:has(> .taskPanel[data-state='closed']) > .shellMain`，不改 React 状态与 `TaskShell` 卸载定时器 | 退出窗口由现有 `data-state='closed'` 天然标出，零 JS 改动 |
| 3 | 底页入场只在关闭态存在期间播一次；面板一挂载回打开态即隐藏底页、重播 `taskPanelIn` | 快速重开不会残留底页动画 |
| 4 | reduced-motion 块加入新规则，关闭动画直接关掉 | 与既有动效降级一致 |

## 2 改动面

- `src/client/styles/base/shell.css`：新增关闭态底页回场规则（放在打开态隐藏规则之后）；reduced-motion 块补对应选择器；更新注释。
- `src/client/css-token-guard.test.ts`：新增 `token-09`（先写失败）锁关闭态底页入场动画与 reduced-motion 禁用，带负向自检。
- 文档面：`DESIGN.md`、`docs/ui/primitives-and-shell.md` 的关闭动画口径；`CHANGELOG.md` 的 Unreleased「插件背景跟随宿主底色」条目补“关闭后底页淡入还原”；重新生成 `docs/audits/agent-context-inventory.generated.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `data-state='closed'` 存在时 `.shellMain` 计算 `animationName` 为 `pageEnterBackward`，180ms `--cm-motion-ease-out` |
| AC2 | 打开态仍隐藏 `.shellMain`、面板 `taskPanelIn`；关闭态任务面板 `visibility:hidden`、`animation:none`，底页可见 |
| AC3 | reduced-motion 下底页无动画且可用（visibility 正常） |
| AC4 | `npm run typecheck`、守卫测试、`npm run build`、`bundle-selfcontained`、`npm run check:all`、`npm test` 全过；Chromium 真实渲染截图复核关闭后底页可见 |

## 4 边界 / 风险

- 任务开着时直接切导航页签：新页面 `.pagePad` 本身已有方向入场，`.shellMain` 回场动画会叠加（约 180ms，幅度相加但视觉短暂）；不改变功能，记录为已知轻微叠加。
- `exitingTask` 220ms 后才卸载，底页动画 180ms 先结束，卸载不会截断动画。
- 极快的“关闭→立即重开”：进入打开态后隐藏规则命中、回场规则消失，面板重播 `taskPanelIn`。
- 仅改 CSS 与守卫，不影响端口、状态机、卡片/弹窗底色。

## 5 非目标

- 不做左右推（方案 1）或交叉淡化（方案 2）。
- 不改任务面板 `taskPanelIn` 入场、不改 `--cm-surface-2`。
- 不引入运行时读取宿主底色或 View Transitions。
