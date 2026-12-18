# 修复任务面板打开时底页折叠内容穿透

**Goal:** 任务面板打开期间，底页 `.shellMain` 的所有后代都彻底不可见（包括自带 `visibility: visible` 的展开态 Collapse），不再穿透到运行中面板里；关闭后底页正常淡入。

**依据：** 用户 2026-12-17 截图反馈（「同步页面的组件会穿透到活动页面中」）；前序计划 `docs/plans/2026-12-17-task-panel-content-swap/`、`docs/plans/2026-12-17-task-panel-close-return/`；适用规则 `docs/architecture/client-ui-rules.md`、`AGENTS.md`。

## 0 已核实事实

- 任务面板打开时走 `.shellContent:has(> .taskPanel[data-state='open']) > .shellMain { visibility: hidden; }`（`src/client/styles/base/shell.css`）。
- CSS `visibility: hidden` 会被后代显式 `visibility: visible` 覆盖：`.collapse[data-open] { visibility: visible; }`（`shell.css:386-392`）在同步频道卡的折叠体（`SyncChannelCard.tsx:194`）上处于展开态，导致该折叠体内容（「已是最新，无需同步」、按钮行、快照控件）单独可见，卡片本身与标题仍被隐藏——与用户截图一致。
- 同步页「最近同步操作 / 未裁决冲突」卡不在折叠体内，未在截图中出现；运行中面板本身来自 `RunsCenter`（TaskShell 的 runs 视图），非同步页组件。
- `Collapse` 是共享原语，其它页面（同步设置弹窗、导入确认等）也可能有展开态；该规则应覆盖整个 `.shellMain` 后代。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 新增后代规则 `.shellContent:has(> .taskPanel[data-state='open']) > .shellMain * { visibility: hidden; }` | 选择器特异性（含 :has 内两档）高于 `.collapse[data-open]`（两档），后代上的 visibility 无法再覆盖；不卸载、保留滚动位置与可访问性隐藏 |
| 2 | 保留父级 `.shellMain { visibility: hidden }` 与展开态的隐藏/恢复、关闭淡入逻辑 | 最小改动，只在隐藏期间追加后代压制 |
| 3 | 更新 `token-08` 守卫，要求后代规则存在并带负向自检；视觉夹具加入展开态 Collapse | 防止以后再次只藏一层而被后代 visibility 覆盖 |

## 2 改动面

- `src/client/styles/base/shell.css`：在打开态隐藏规则后追加 `.shellMain *` 规则与注释。
- `src/client/css-token-guard.test.ts`：`token-08` 增加后代规则断言与负向自检。
- `.tmp/visual-task-panel-check.mjs`（非仓库跟踪）：底页加入展开态 `.collapse[data-open]`，验证其 `visibility: hidden`，截图。
- 文档面：`DESIGN.md`、`docs/ui/primitives-and-shell.md` 的“藏底页”口径补“连后代一起压住”；`CHANGELOG.md` 的 Unreleased「插件背景跟随宿主底色」条目补充说明；重生成审计清单。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 守卫先红后绿：打开态隐藏规则必须覆盖 `.shellMain *` 且 `visibility: hidden` |
| AC2 | Chromium 夹具：任务打开态下，底页内展开态 `.collapse[data-open]` 的计算 `visibility` 为 `hidden`，其内容不可见；关闭态恢复 `visible` |
| AC3 | 关闭态底页淡入、打开态面板淡入、reduced-motion 行为不变；`npm run check:all` 与测试通过 |

## 4 边界 / 风险

- 规则只作用于 `.shellContent > .shellMain` 的子树，不影响任务面板、导航、弹窗 Portal（Modal/Select 在弹窗打开时不受影响；任务面板打开的流程里不打开弹窗）。
- 后代元素若未来用内联 `style="visibility: visible"` 或 `!important` 仍可能穿透；当前源码无此写法，守卫钉住本规则即可。
- 关闭动画期间需让选择器不再命中（`data-state='closed'`），后代规则同步失效，底页淡入照常。

## 5 非目标

- 不改 `Collapse` 组件本身的 visibility 机制。
- 不改任务面板底色/动画方案。
