# style-diff · three-pages / home-recent-runs

- 设计稿：`.tmp/design/three-pages/home-recent-runs.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\home-recent-runs.html`（视口 562×664）
- 映射表：`style-map.json` 342 条组件 / 本屏参与 21 条

**「改」269 行**（样式 269 / 尺寸 0），折叠成 **57 条待改声明** · 缺 1 · 多 0 · 文案 5 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 最近活动·行 | 96 |
| 最近活动·时间 | 40 |
| 最近活动·详情 | 40 |
| 最近活动·动作 | 30 |
| 最近活动·结果 | 30 |
| 卡容器 | 13 |
| 最近活动·卡 | 13 |
| 最近活动·卡头 | 4 |
| 最近活动·标题 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 最近活动·结果 | font-size | 12.5px | 12px | 10 | `[data-slot="main"] .hm-badge[0]` |
| 最近活动·结果 | line-height | 18.75px | 18px | 10 | `[data-slot="main"] .hm-badge[0]` |
| 最近活动·结果 | white-space | nowrap | normal | 10 | `[data-slot="main"] .hm-badge[0]` |
| 最近活动·动作 | font-size | 12.5px | 11px | 10 | `[data-slot="main"] .hm-kind[0]` |
| 最近活动·动作 | line-height | 18.75px | 16.5px | 10 | `[data-slot="main"] .hm-kind[0]` |
| 最近活动·动作 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 10 | `[data-slot="main"] .hm-kind[0]` |
| 最近活动·行 | font-size | 12.5px | 12px | 10 | `[data-slot="main"] .hm-row[0]` |
| 最近活动·行 | line-height | 18.75px | 18px | 10 | `[data-slot="main"] .hm-row[0]` |
| 最近活动·行 | padding-top | 7px | 10px | 10 | `[data-slot="main"] .hm-row[0]` |
| 最近活动·行 | padding-right | 14px | 10px | 10 | `[data-slot="main"] .hm-row[0]` |
| 最近活动·行 | padding-bottom | 7px | 10px | 10 | `[data-slot="main"] .hm-row[0]` |
| 最近活动·行 | padding-left | 14px | 10px | 10 | `[data-slot="main"] .hm-row[0]` |
| 最近活动·详情 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 10 | `[data-slot="main"] .hm-sum[0]` |
| 最近活动·详情 | font-size | 12.5px | 11px | 10 | `[data-slot="main"] .hm-sum[0]` |
| 最近活动·详情 | line-height | 18.75px | 16.5px | 10 | `[data-slot="main"] .hm-sum[0]` |
| 最近活动·详情 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 10 | `[data-slot="main"] .hm-sum[0]` |
| 最近活动·时间 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | ui-monospace,sfmono-regular,menlo,consolas,monospace | 10 | `[data-slot="main"] .hm-time[0]` |
| 最近活动·时间 | font-size | 12px | 11px | 10 | `[data-slot="main"] .hm-time[0]` |
| 最近活动·时间 | line-height | 18px | 16.5px | 10 | `[data-slot="main"] .hm-time[0]` |
| 最近活动·时间 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 10 | `[data-slot="main"] .hm-time[0]` |
| 最近活动·行 | border-bottom-width | 0px | 1px | 9 | `[data-slot="main"] .hm-row[0]` |
| 最近活动·行 | border-bottom-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.1) | 9 | `[data-slot="main"] .hm-row[0]` |
| 最近活动·行 | border-top-width | 1px | 0px | 9 | `[data-slot="main"] .hm-row[1]` |
| 最近活动·行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 9 | `[data-slot="main"] .hm-row[1]` |
| 卡容器 | padding-top | 0px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | padding-right | 0px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | padding-bottom | 0px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | padding-left | 0px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-top-left-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-top-right-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-bottom-right-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-bottom-left-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | overflow | hidden | visible | 1 | `[data-slot="main"] .sy-card` |
| 最近活动·卡 | padding-top | 0px | 12px | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡 | padding-right | 0px | 12px | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡 | padding-bottom | 0px | 12px | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡 | padding-left | 0px | 12px | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡 | border-top-left-radius | 16px | 12px | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡 | border-top-right-radius | 16px | 12px | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡 | border-bottom-right-radius | 16px | 12px | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡 | border-bottom-left-radius | 16px | 12px | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡 | overflow | hidden | visible | 1 | `[data-slot="main"] .hm-card` |
| 最近活动·卡头 | padding-top | 12px | 0px | 1 | `[data-slot="main"] .hm-card-head` |
| 最近活动·卡头 | padding-right | 14px | 0px | 1 | `[data-slot="main"] .hm-card-head` |
| 最近活动·卡头 | padding-bottom | 8px | 0px | 1 | `[data-slot="main"] .hm-card-head` |
| 最近活动·卡头 | padding-left | 14px | 0px | 1 | `[data-slot="main"] .hm-card-head` |
| 最近活动·标题 | font-size | 12.5px | 11px | 1 | `[data-slot="main"] .hm-card-title` |
| 最近活动·标题 | line-height | 18.75px | 21px | 1 | `[data-slot="main"] .hm-card-title` |
| 最近活动·标题 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .hm-card-title` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 最近活动·时间 | 昨天 21:10 | 1 天前 | 1 | `[data-slot="main"] .hm-time[1]` |
| 最近活动·时间 | 上周 | 1 天前 | 1 | `[data-slot="main"] .hm-time[7]` |
| 最近活动·时间 | 2 周前 | 2 天前 | 1 | `[data-slot="main"] .hm-time[8]` |
| 最近活动·时间 | 3 周前 | 3 天前 | 1 | `[data-slot="main"] .hm-time[9]` |
| 最近活动·动作 | 导出 | 其他操作 | 1 | `[data-slot="main"] .hm-kind[7]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .hm-card-act` | `[class*="activityHeader"] button[class*="ghostButton"]` | 1 个 | 0 个 | 缺 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-head [data-slot="main"] .sy-head（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-title [data-slot="main"] .sy-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-meta [data-slot="main"] .sy-meta（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-hint [data-slot="main"] .sy-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）
- tp.rSeeAll: 实现侧 0 命中 [class*="activityHeader"] button[class*="ghostButton"] —— 要么元素缺失，要么选择器要改