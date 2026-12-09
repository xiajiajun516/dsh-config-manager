# style-diff · environment-page / env-repair-layout

- 设计稿：`.tmp/design/environment-page/env-repair-layout.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\env-repair-layout.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 30 条

**「改」83 行**（样式 77 / 尺寸 6），折叠成 **60 条待改声明** · 缺 8 · 多 4 · 文案 7 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 徽章 | 34 |
| 环境页根 | 10 |
| 分段项（待定-seg） | 10 |
| 卡片标签 | 7 |
| 分段项·选中 | 4 |
| 子页标题 | 4 |
| 分段导航行 | 3 |
| 分段导航 | 3 |
| 提示句 | 3 |
| 回滚卡·摘要行 | 3 |
| 子页头（修复/布局归位/会话体检/回滚点） | 2 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 徽章 | font-weight | 600 | 400 | 4 | `.ev-badge[0]` |
| 徽章 | border-top-left-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 徽章 | border-top-right-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 徽章 | border-bottom-right-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 徽章 | border-bottom-left-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 分段项（待定-seg） | line-height | 18.75px | 21px | 3 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | white-space | normal | nowrap | 3 | `.ev-seg-item[0]` |
| 卡片标签 | font-size | 12px | 11px | 2 | `.ev-label[0]` |
| 卡片标签 | line-height | 18px | 21px | 2 | `.ev-label[0]` |
| 卡片标签 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 2 | `.ev-label[0]` |
| 分段项（待定-seg） | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 2 | `.ev-seg-item[1]` |
| 环境页根 | font-size | 13px | 14px | 1 | `.ev-body` |
| 环境页根 | line-height | 19.5px | 21px | 1 | `.ev-body` |
| 环境页根 | padding-right | 10px | 0px | 1 | `.ev-body` |
| 环境页根 | padding-bottom | 10px | 0px | 1 | `.ev-body` |
| 环境页根 | padding-left | 10px | 0px | 1 | `.ev-body` |
| 环境页根 | row-gap | 12px | 10px | 1 | `.ev-body` |
| 环境页根 | column-gap | 12px | 10px | 1 | `.ev-body` |
| 环境页根 | overflow | auto | visible | 1 | `.ev-body` |
| 环境页根 | width | 542px | 562px | 1 | `.ev-body` |
| 环境页根 | height | 572px | 664px | 1 | `.ev-body` |
| 卡片标签 | white-space | normal | nowrap | 1 | `.ev-label[0]` |
| 分段导航 | font-size | 13px | 14px | 1 | `.ev-seg` |
| 分段导航 | line-height | 19.5px | 21px | 1 | `.ev-seg` |
| 分段导航 | background-color | rgb(235, 238, 242) | rgb(38, 49, 72 / 0.06) | 1 | `.ev-seg` |
| 分段项（待定-seg） | font-weight | 600 | 500 | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[0]` |
| 分段项·选中 | font-weight | 600 | 500 | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | line-height | 18.75px | 21px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | white-space | normal | nowrap | 1 | `.ev-seg-item[data-active]` |
| 分段导航行 | font-size | 13px | 14px | 1 | `.p-views` |
| 分段导航行 | line-height | 19.5px | 21px | 1 | `.p-views` |
| 分段导航行 | flex-wrap | nowrap | wrap | 1 | `.p-views` |
| 提示句 | font-size | 12px | 11px | 1 | `.ev-hint` |
| 提示句 | line-height | 18px | 16.5px | 1 | `.ev-hint` |
| 提示句 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `.ev-hint` |
| 回滚卡·摘要行 | font-weight | 400 | 600 | 1 | `.ev-card .ev-meta` |
| 回滚卡·摘要行 | line-height | 18px | 21px | 1 | `.ev-card .ev-meta` |
| 回滚卡·摘要行 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 1 | `.ev-card .ev-meta` |
| 徽章 | color | rgb(143, 84, 6) | rgb(21, 122, 70) | 1 | `.ev-badge[0]` |
| 徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(21, 122, 70 / 0.1) | 1 | `.ev-badge[0]` |
| 徽章 | width | 83.4375px | 84px | 1 | `.ev-badge[0]` |
| 徽章 | color | rgb(21, 122, 70) | rgb(143, 84, 6) | 1 | `.ev-badge[1]` |
| 徽章 | background-color | rgb(21, 122, 70 / 0.1) | rgb(143, 84, 6 / 0.1) | 1 | `.ev-badge[1]` |
| 徽章 | width | 36px | 48px | 1 | `.ev-badge[1]` |
| 徽章 | color | rgb(143, 84, 6) | rgb(57, 103, 199) | 1 | `.ev-badge[2]` |
| 徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(65, 118, 230 / 0.1) | 1 | `.ev-badge[2]` |
| 徽章 | width | 83.4375px | 48px | 1 | `.ev-badge[2]` |
| 徽章 | color | rgb(91, 96, 104) | rgb(143, 84, 6) | 1 | `.ev-badge[3]` |
| 徽章 | background-color | rgb(0, 0, 0 / 0) | rgb(143, 84, 6 / 0.1) | 1 | `.ev-badge[3]` |
| 徽章 | padding-right | 2px | 6px | 1 | `.ev-badge[3]` |
| 徽章 | padding-left | 2px | 6px | 1 | `.ev-badge[3]` |
| 徽章 | width | 93.5px | 144px | 1 | `.ev-badge[3]` |
| 子页头（修复/布局归位/会话体检/回滚点） | font-size | 13px | 14px | 1 | `.p-repairhead` |
| 子页头（修复/布局归位/会话体检/回滚点） | line-height | 19.5px | 21px | 1 | `.p-repairhead` |
| 子页标题 | font-size | 15px | 14px | 1 | `.p-repairhead h1` |
| 子页标题 | font-weight | 600 | 400 | 1 | `.p-repairhead h1` |
| 子页标题 | line-height | 22.5px | 21px | 1 | `.p-repairhead h1` |
| 子页标题 | letter-spacing | -0.15px | normal | 1 | `.p-repairhead h1` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 卡片标签 | 重复 id：请选定保留哪一份 | 覆盖面体检 | 1 | `.ev-label[0]` |
| 卡片标签 | 布局归位计划（只读，尚未改动任何文件） | 条目 | 1 | `.ev-label[1]` |
| 徽章 | 还有 1 个未选定 | 救援模式未开启 | 1 | `.ev-badge[0]` |
| 徽章 | 已选定 | 部分覆盖 | 1 | `.ev-badge[1]` |
| 徽章 | 还有 1 个未选定 | 扫描只读 | 1 | `.ev-badge[2]` |
| 徽章 | 只读预览 · 零写入 | 磁盘已开启，本进程未生效 | 1 | `.ev-badge[3]` |
| 提示句 | 选中的那一份本轮不动；其余副本移入隔离目录。 | 停用依赖校验，仅在插件自身无法启动时使用 | 1 | `.ev-hint` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.ev-badge` | `[class*="badge"]` | 6 | 4 | 缺 |
| `.p-keep` | `[class*="choiceCard"]` | 2 个 | 0 个 | 缺 |
| `.p-keep-head` | `[class*="choiceTitle"]` | 2 个 | 0 个 | 缺 |
| `.p-radio` | `[class*="conflictChoices"] button` | 4 个 | 0 个 | 缺 |
| `.p-plan` | `[class*="shRow"]:not([class*="shRowId"]):not([class*="shRowMeta"]):not([class*="shRowTop"])` | 3 个 | 0 个 | 缺 |
| `.p-plan-id` | `[class*="shRowId"]` | 3 个 | 0 个 | 缺 |
| `.p-plan .ev-meta` | `[class*="shRowMeta"]` | 1 个 | 0 个 | 缺 |
| `.ev-card .ev-meta` | `[class*="rollbackSummary"]` | 3 | 1 | 缺 |
| `.ev-body` | `[class*="viewBody"]` | 1 | 2 | 多 |
| `.ev-hint` | `[class*="hint"], [class*="Hint"]` | 1 | 3 | 多 |
| `.p-repairhead` | `[class*="sectionTitleRow"]` | 1 | 2 | 多 |
| `.p-repairhead h1` | `[class*="sectionTitle"]` | 1 | 6 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-head [data-slot="main"] .sy-head（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-title [data-slot="main"] .sy-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-meta [data-slot="main"] .sy-meta（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card [data-slot="main"] .sy-card（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-hint [data-slot="main"] .sy-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：inc.btnGhost .p-dialog-acts .ev-btn[data-variant="ghost"]（映射表要改）
- lay.keep: 实现侧 0 命中 [class*="choiceCard"] —— 要么元素缺失，要么选择器要改
- lay.keepHead: 实现侧 0 命中 [class*="choiceTitle"] —— 要么元素缺失，要么选择器要改
- lay.radio: 实现侧 0 命中 [class*="conflictChoices"] button —— 要么元素缺失，要么选择器要改
- lay.plan: 实现侧 0 命中 [class*="shRow"]:not([class*="shRowId"]):not([class*="shRowMeta"]):not([class*="shRowTop"]) —— 要么元素缺失，要么选择器要改
- lay.planId: 实现侧 0 命中 [class*="shRowId"] —— 要么元素缺失，要么选择器要改
- lay.meta: 实现侧 0 命中 [class*="shRowMeta"] —— 要么元素缺失，要么选择器要改