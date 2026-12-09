# style-diff · sync-page / sync-confirm

- 设计稿：`.tmp/design/sync-page/sync-confirm.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\sync-confirm.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 12 条
- 稿声明状态：decide:待确认 / running:导入中 / result:已导入（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」42 行**（样式 42 / 尺寸 0），折叠成 **26 条待改声明** · 缺 2 · 多 1 · 文案 4 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 状态徽章 | 27 |
| 页头行 | 8 |
| 页标题 | 7 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 状态徽章 | font-weight | 500 | 400 | 3 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | padding-right | 0px | 6px | 3 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | padding-left | 0px | 6px | 3 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | border-top-left-radius | 0px | 5px | 3 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | border-top-right-radius | 0px | 5px | 3 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | border-bottom-right-radius | 0px | 5px | 3 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | border-bottom-left-radius | 0px | 5px | 3 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | color | rgb(91, 96, 104) | rgb(21, 122, 70) | 2 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | background-color | rgb(0, 0, 0 / 0) | rgb(21, 122, 70 / 0.1) | 2 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | color | rgb(91, 96, 104) | rgb(143, 84, 6) | 1 | `[data-slot="main"] .sy-ch-badge[1]` |
| 状态徽章 | background-color | rgb(0, 0, 0 / 0) | rgb(143, 84, 6 / 0.1) | 1 | `[data-slot="main"] .sy-ch-badge[1]` |
| 页头行 | padding-right | 0px | 12px | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | padding-left | 0px | 12px | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | row-gap | 12px | 8px | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | column-gap | 12px | 8px | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | border-bottom-width | 0px | 1px | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | border-bottom-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | align-items | flow-start | center | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | justify-content | space-between | normal | 1 | `[data-slot="main"] .sy-head` |
| 页标题 | font-size | 18px | 13px | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | font-weight | 600 | 700 | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | line-height | 27px | 21px | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | letter-spacing | -0.18px | normal | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | white-space | normal | nowrap | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | text-overflow | clip | ellipsis | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | overflow | visible | hidden | 1 | `[data-slot="main"] .sy-title` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 页标题 | 确认差异 | 从远端合并到本机 | 1 | `[data-slot="main"] .sy-title` |
| 状态徽章 | 3 项 | 兼容性：优秀 | 1 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | 4 项 | 需人工决策 | 1 | `[data-slot="main"] .sy-ch-badge[1]` |
| 状态徽章 | 2 项 | 采用远端 8/9 | 1 | `[data-slot="main"] .sy-ch-badge[2]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-meta` | `[class*="sectionSubtitle"]` | 1 个 | 0 个 | 缺 |
| `[data-slot="main"] .sy-file` | `[class*="mono"]` | 5 个 | 0 个 | 缺 |
| `[data-slot="main"] .sy-ch-badge` | `[class*="badge"]` | 3 | 5 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- sync-meta: 实现侧 0 命中 [class*="sectionSubtitle"] —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card [data-slot="main"] .sy-card（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-hint [data-slot="main"] .sy-hint（映射表要改）
- sync-file: 实现侧 0 命中 [class*="mono"] —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）