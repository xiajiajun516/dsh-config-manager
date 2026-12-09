# 还原策略：从「看图猜」改成「算出来」（2026-12-09）

> 前任「还原队长」4.5 小时只交出 1 屏可达标（数字还不可复现）。
> 本文替换逐屏磨的做法。接手人按这里的三步走，不要回到「一屏一磨」。

## 0 为什么换方法（前车之鉴，别重犯）

| # | 失误 | 后果 |
| --- | --- | --- |
| 1 | 先做屏、后做测量基建 | 测量链不通时所有百分比都不可信 |
| 2 | 把「1 屏 2.4%」当进度 | 那个数靠数据恰好对得上，换个时刻就是 10.5% |
| 3 | 用 `compare_design` 的差异率驱动修改 | 它只说「差 18.7%」，不说改哪一行 CSS → 每屏都变成看拼图猜 |
| 4 | 把 44 屏当 44 次独立劳动 | 实际是同一批组件的 44 次组装 |

**根因是第 3 条。** 本文的三步就是为了消掉它。

## 1 稿与实现的真实关系（已实测）

| 项 | 设计稿 | 实现 |
| --- | --- | --- |
| 样式载体 | `dsh-shell.css` + `sync-ui.css` + `library-ui.css` + 内联 `<style>` | 只 `src/client/config-manager.module.css`（CSS Modules） |
| 类名 | `lb-dlg` / `lb-name` / `lb-row` … | `artifactRow` / `artifactDialog` / `artifactName` … |
| 数据 | 硬编码 9 条（2026-12-07 那批） | 从 API 取，随真机变化 |

**类名不同但描述同一个东西。** 所以映射是可行的，逐行复制 HTML/CSS 是不可行的（架构硬规则：禁第三方 css、禁内联 style、样式只进一个 module.css）。

## 2 第一步：造 `style-diff` 工具（本步产出的工具本身也是交付物）

目标：**输出「该改哪条 CSS 声明」的清单**，替代「看拼图猜」。

做法：
1. 用 `@playwright/test`（项目已装）双开：
   - 稿：`file:///.../.tmp/design/<空间>/<屏>.html`，视口 1280×800
   - 实现：`.tmp/restore-harness/<屏>.html`（harness 已存在，见 §5）
2. 两边都按「选择器 → computed style」抽取，属性白名单至少包含：
   `font-size` `font-weight` `line-height` `letter-spacing` `color` `background-color`
   `padding-*` `margin-*` `gap` `width` `height` `border-radius` `border-*` `opacity` `box-shadow`
3. 按**映射表**（§3）配对，逐属性比，容差 0（颜色比 `rgb()` 数值，浮点比到 0.1px）
4. 输出 Markdown 表 + 机器可读 JSON：

```
| 选择器 | 属性 | 稿 | 实现 | 动作 |
| .artifactRow | padding | 4px 0 | 6px 0 | 改 |
| .artifactName | font-size | 14px | 13px | 改 |
| .artifactDot | width | 7px | 7px | ✓ |
```

**验收标准**：拿 `library` 首页跑一次，输出里至少 20 条「改」行，且每条都能人为验证为真（抽 5 条用 devtools 核对）。

⚠️ 这一步**不改任何生产 CSS**，只产出工具与清单。

## 3 第二步：建 44 屏共用的映射表

`docs/plans/2026-12-08-ui-rebuild/restore-class-map.md`：

| 稿选择器 | 实现选择器 | 屏/组件 |
| --- | --- | --- |
| `.lb-row` | `.artifactRow` | 产物库行（四源共用） |
| `.lb-name` | `.artifactName` | 同上 |
| `.lb-dlg` | `[data-cm-dialog]` / `.dialogLibrary` | 弹窗类屏 |
| … | … | … |

要求：
- 按**组件**组织，不按屏。同一个组件在 44 屏里出现，只登记一次。
- 一屏里稿有而实现没有的元素 → 标 `缺`，进待办（这是真差异，要建元素）
- 实现有而稿没有的 → 标 `多`，判断是否该删

## 4 第三步：按组件批量对齐，最后才逐屏验收

**顺序不许反。**

1. **组件批量对齐**：拿 §2 的清单，按组件聚合。改一个组件的 CSS，44 屏同时受益。
   - 优先改出现次数最多的：行、卡片、对话框、按钮、徽章、搜索框
   - 每改一个组件跑一次 `style-diff` 确认收敛（改的属性能从「改」变「✓」）
2. **按屏装配**：组件对齐后，剩下的差异应该只剩「这屏独有的结构」（缺元素、顺序不对、状态没实现）
3. **逐屏 `compare_design` 验收**：到这一步数字应该已经在门内。若某屏仍在 10% 外，说明它有独有结构，单独处理

## 5 已有的 harness（不要重建）

`.tmp/restore-harness/`：

| 文件 | 作用 |
| --- | --- |
| `build.mjs` | rolldown + lightningcss 打包，`.css` 编译成「注入 style + 导出 classes」，输出 IIFE，`file://` 直载 |
| `entry.tsx` | 渲染真组件（`LibraryPanel` / `RestorePlanView` / `Modal`）+ 真 `module.css`，mock 三个 api |
| `library.html` | 单屏页：槽位内容区 562×664；弹窗按稿的相对坐标重放（`margin-left:-49px`） |
| `frame.html` / `harness.js` | 外壳 / 1.7MB 产物 |
| `tokens.css` `dsh-shell.css` `sync-ui.css` | 依赖样式 |

已解决的三个陷阱（继承，别重解）：
1. **时间冻结**：`entry.tsx:17-26` 把 `Date.now()` 固定到 `2026-12-07T23:30:00`（稿的基准时刻）
2. **弹窗坐标偏移**：稿的弹窗居中于 1280 整窗，compare 用槽位视口会右移 70px，按相对坐标重放
3. **弹窗屏同时渲染底页**，否则整屏比会把底页算成缺失

**跑法**：`node .tmp/restore-harness/build.mjs` → 打开 `library.html`。
**第一批任务包含：把这套东西迁进仓库**（建议 `docs/plans/2026-12-08-ui-rebuild/audit/harness/`），`.tmp` 随时会被清。

## 6 硬规矩

| 项 | 要求 |
| --- | --- |
| 验收门 | `compare_design` 差异 **< 10%**（`audit/shot-spec.mjs` 的 `MAX_DIFF_PIXEL_RATIO = 0.1`） |
| 设计目录 | `.tmp/design/**` **只读**，一个字都不许改 |
| 写 CSS | `src/client/config-manager.module.css` **单写者制**（9034 行 / 上限 9115，余量 81 行） |
| 提交 | 每步一次提交，带 pathspec；提交后 `git show --stat` 核对只有自己的文件 |
| 动手前 | `git status --porcelain`，别人未提交的文件一律跳过并记进跳过清单 |
| 工具归属 | 每建一个可复用工具，**当轮进仓库 + 写进文档**，不许留在 `.tmp` |
| 不许 | 拿「能进屏、零报错、有渲染分支」当还原完成；估百分比；伪造接近度 |

## 7 报告口径

每完成一步报一次：Changed（提交 sha + 工具路径 / 映射表条目数 / 组件改动数）/ Validation（`style-diff` 收敛情况 + `compare_design` 数字）/ 跳过清单 / PASS-FAIL-NOT VERIFIED。

关键指标：**「改」行数从多少降到多少**。这个数字比屏数更能说明进展。
