# style-diff · sync-page / sync-banners

- 设计稿：`.tmp/design/sync-page/sync-banners.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\sync-banners.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 12 条

**「改」13 行**（样式 13 / 尺寸 0），折叠成 **13 条待改声明** · 缺 1 · 多 0 · 文案 0 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 页面栅格 | 5 |
| 页头行 | 5 |
| 页副标题 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 页头行 | row-gap | 12px | 8px | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | column-gap | 12px | 8px | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | align-items | flow-start | center | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | justify-content | space-between | normal | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | flex-wrap | nowrap | wrap | 1 | `[data-slot="main"] .sy-head` |
| 页副标题 | font-size | 13px | 11px | 1 | `[data-slot="main"] .sy-meta` |
| 页副标题 | line-height | 19.5px | 21px | 1 | `[data-slot="main"] .sy-meta` |
| 页副标题 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-meta` |
| 页面栅格 | padding-top | 10px | 0px | 1 | `[data-slot="main"] .sy` |
| 页面栅格 | row-gap | 12px | 10px | 1 | `[data-slot="main"] .sy` |
| 页面栅格 | column-gap | 12px | 10px | 1 | `[data-slot="main"] .sy` |
| 页面栅格 | display | grid | flex | 1 | `[data-slot="main"] .sy` |
| 页面栅格 | flex-direction | row | column | 1 | `[data-slot="main"] .sy` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-alert` | `[class*="banner"]` | 5 个 | 0 个 | 缺 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- sync-alert: 实现侧 0 命中 [class*="banner"] —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：sync-card [data-slot="main"] .sy-card（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-hint [data-slot="main"] .sy-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）