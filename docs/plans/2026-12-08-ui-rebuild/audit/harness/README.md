# 还原夹具（restore harness）

把**真实 React 组件 + 真实 `config-manager.module.css`** 渲染成一个静态页，尺寸与设计稿的 `main` 槽位一致，
用来跟 `.tmp/design/` 的 Mockup 做像素比与 computed style 比。

**它不是页面实现，也不是 Storybook。** 只服务还原比对：一屏一个 HTML，弹窗类屏按稿的相对坐标重放。

## 跑法

```powershell
node docs/plans/2026-12-08-ui-rebuild/audit/harness/build.mjs
# → 生成同目录 harness.js（已 gitignore）

# 打开（或交给 compare_design / style-diff 读）
docs/plans/2026-12-08-ui-rebuild/audit/harness/library.html
```

`build.mjs` 用项目已装的 `rolldown` + `lightningcss`：rolldown 1.x 不再打 CSS，所以每个 `.css`
在插件里编译成「注入 `<style>` + 导出 CSS Modules 类名」的虚拟 JS；`@deepseek-ai/*` 一律 external（宿主运行时提供）。

## 文件

| 文件 | 作用 |
| --- | --- |
| `build.mjs` | 打包器，输出 `harness.js` |
| `entry.tsx` | 夹具入口：渲染真组件，mock 三个 api，数据照稿写 |
| `library.html` | 产物库默认屏（槽位内容区 562×664，`compare_design` 按这个尺寸打开） |
| `restore.html` | 产物库「恢复计划」弹窗屏（底页 + 弹窗同渲） |
| `styles/tokens.css` | 设计变量（`--dsw-*`），从设计台同步 |
| `styles/dsh-shell.css` | 外壳变量基线（只取变量，不取结构） |
| `styles/sync-ui.css` | 共享组件变量（`--sy-*`） |

新增一屏：复制 `restore.html` → 改 `window.__SCREEN__` → 在 `entry.tsx` 的 `render()` 里加一个分支。

## 三个已解决的陷阱（别重解）

1. **时间冻结**：`entry.tsx` 把 `Date.now()` 钉到 `2026-12-07T23:30:00`（稿的基准时刻）。
   不冻结，「2 小时前」每天变一次，像素差跟着漂。
2. **弹窗坐标**：稿的弹窗居中于 1280 整窗，`compare_design` 用 562 宽的槽位视口 → 弹窗右移 70px。
   夹具在页面样式里按相对坐标重放（`margin-left:-49px; margin-top:-33px`），**不碰生产 CSS**。
3. **弹窗屏同时渲底页**：否则整屏比会把底页算成「缺失」。

## 第四件：宿主基线字号（2026-12-09 补）

稿的 `.dsh-app` 写 `font: 400 14px/1.5 var(--dsh-font)`（`dsh-shell.css:45`）。夹具没有外壳，
必须在 `#dsh-config-manager-root` 上补同一条 —— 否则所有**继承**字号/行高的元素都变成浏览器默认的
`16px / normal`，`style-diff` 会把「夹具缺基线」记成「组件没对齐」（实测一次多出 27 行假差异）。

## 数据来自稿，不来自真机

`entry.tsx` 里的快照 / 备份文件 / 远端快照 / 市场条目是**照稿逐条抄的**（含「2 小时前 · 1 204 条目 · 42 插件」）。
真机数据每天都在变（自动备份顶掉列表、徽章消失），那部分差异进了分子，百分比就不再是还原度 ——
这是上一任 2.4% 漂成 10.5% 的原因（见 `../restore-progress.md` §2）。

## 已知边界

- 只覆盖**默认状态**。稿把一屏 8 种状态写在同一个 DOM 里（`[data-for]` + `display:none`），
  夹具目前只渲一种；`filtered` / `empty` / `loading` / `expanded` / `menu` 等要有对应夹具页才能比。
- 夹具页样式只写「视口铺满 + 弹窗坐标」，**不写任何组件样式**；组件样式永远只来自 `module.css`。
