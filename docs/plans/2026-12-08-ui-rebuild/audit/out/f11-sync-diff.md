# style-diff · sync-page / sync-diff

- 设计稿：`.tmp/design/sync-page/sync-diff.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\sync-diff.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 12 条

**「改」88 行**（样式 88 / 尺寸 0），折叠成 **34 条待改声明** · 缺 1 · 多 1 · 文案 10 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 状态徽章 | 45 |
| 等宽路径 | 30 |
| 页面栅格 | 5 |
| 页头行 | 5 |
| 页副标题 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 状态徽章 | font-weight | 500 | 400 | 5 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | padding-right | 0px | 6px | 5 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | padding-left | 0px | 6px | 5 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | border-top-left-radius | 0px | 5px | 5 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | border-top-right-radius | 0px | 5px | 5 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | border-bottom-right-radius | 0px | 5px | 5 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | border-bottom-left-radius | 0px | 5px | 5 | `[data-slot="main"] .sy-ch-badge[0]` |
| 等宽路径 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 5 | `[data-slot="main"] .sy-file[0]` |
| 等宽路径 | line-height | 18.75px | 21px | 5 | `[data-slot="main"] .sy-file[0]` |
| 等宽路径 | text-overflow | ellipsis | clip | 5 | `[data-slot="main"] .sy-file[0]` |
| 等宽路径 | overflow | hidden | visible | 5 | `[data-slot="main"] .sy-file[0]` |
| 状态徽章 | color | rgb(91, 96, 104) | rgb(21, 122, 70) | 3 | `[data-slot="main"] .sy-ch-badge[1]` |
| 状态徽章 | background-color | rgb(0, 0, 0 / 0) | rgb(21, 122, 70 / 0.1) | 3 | `[data-slot="main"] .sy-ch-badge[1]` |
| 等宽路径 | font-size | 12.5px | 12px | 3 | `[data-slot="main"] .sy-file[0]` |
| 等宽路径 | font-weight | 400 | 600 | 3 | `[data-slot="main"] .sy-file[0]` |
| 等宽路径 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 2 | `[data-slot="main"] .sy-file[3]` |
| 等宽路径 | white-space | nowrap | normal | 2 | `[data-slot="main"] .sy-file[3]` |
| 状态徽章 | color | rgb(91, 96, 104) | rgb(143, 84, 6) | 1 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | background-color | rgb(0, 0, 0 / 0) | rgb(143, 84, 6 / 0.1) | 1 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | color | rgb(91, 96, 104) | rgb(57, 103, 199) | 1 | `[data-slot="main"] .sy-ch-badge[4]` |
| 状态徽章 | background-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230 / 0.1) | 1 | `[data-slot="main"] .sy-ch-badge[4]` |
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

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 页标题 | 差异预览 | 远程同步 | 1 | `[data-slot="main"] .sy-title` |
| 状态徽章 | 1 | 12 个待推 | 1 | `[data-slot="main"] .sy-ch-badge[0]` |
| 状态徽章 | 1 | 已配置 | 1 | `[data-slot="main"] .sy-ch-badge[1]` |
| 状态徽章 | 1 | 凭据已配置 | 1 | `[data-slot="main"] .sy-ch-badge[2]` |
| 状态徽章 | 9 | 自动同步已启用 | 1 | `[data-slot="main"] .sy-ch-badge[3]` |
| 状态徽章 | 1 | 未加密 | 1 | `[data-slot="main"] .sy-ch-badge[4]` |
| 等宽路径 | config/settings.json | https://github.com/you/dsh-config.git | 1 | `[data-slot="main"] .sy-file[0]` |
| 等宽路径 | sessions/2026-12-03-1532.jsonl | D:\DSH\sync\dsh-config | 1 | `[data-slot="main"] .sy-file[1]` |
| 等宽路径 | plugins/wallpaper-engine/theme.json | https://github.com/you/dsh-config.git | 1 | `[data-slot="main"] .sy-file[2]` |
| 等宽路径 | plugins/better-sidebar/config.json | sessions/2026-12-03-1532.jsonl | 1 | `[data-slot="main"] .sy-file[4]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-file` | `[class*="mono"]` | 6 | 5 | 缺 |
| `[data-slot="main"] .sy-ch-badge` | `[class*="badge"]` | 5 | 8 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card [data-slot="main"] .sy-card（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-hint [data-slot="main"] .sy-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）