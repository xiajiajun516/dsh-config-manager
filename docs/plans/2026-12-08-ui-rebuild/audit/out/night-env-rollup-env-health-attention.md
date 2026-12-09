# style-diff · environment-page / env-health-attention

- 设计稿：`.tmp/design/environment-page/env-health-attention.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\env-health-attention.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 27 条

**「改」164 行**（样式 150 / 尺寸 14），折叠成 **75 条待改声明** · 缺 7 · 多 1 · 文案 8 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 卡片 | 50 |
| 指标卡（实现缺） | 48 |
| 指标卡·进入（实现缺） | 12 |
| 环境页根 | 10 |
| 分段项（待定-seg） | 10 |
| 指标卡·说明行（实现缺） | 10 |
| 卡片标签 | 9 |
| 分段项·选中 | 4 |
| 分段导航行 | 3 |
| 分段导航 | 3 |
| 指标卡·主数字（实现缺） | 3 |
| 指标卡网格（实现缺） | 2 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 指标卡·说明行（实现缺） | line-height | 20px | 18.75px | 5 | `.p-metric-line[0]` |
| 指标卡·说明行（实现缺） | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 5 | `.p-metric-line[0]` |
| 卡片 | font-size | 13px | 14px | 3 | `.ev-card[0]` |
| 卡片 | line-height | 19.5px | 21px | 3 | `.ev-card[0]` |
| 卡片 | padding-top | 14px | 12px | 3 | `.ev-card[0]` |
| 卡片 | padding-right | 16px | 12px | 3 | `.ev-card[0]` |
| 卡片 | padding-bottom | 14px | 12px | 3 | `.ev-card[0]` |
| 卡片 | padding-left | 16px | 12px | 3 | `.ev-card[0]` |
| 卡片 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `.ev-card[0]` |
| 卡片 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `.ev-card[0]` |
| 卡片 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `.ev-card[0]` |
| 卡片 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `.ev-card[0]` |
| 卡片 | border-top-left-radius | 16px | 12px | 3 | `.ev-card[0]` |
| 卡片 | border-top-right-radius | 16px | 12px | 3 | `.ev-card[0]` |
| 卡片 | border-bottom-right-radius | 16px | 12px | 3 | `.ev-card[0]` |
| 卡片 | border-bottom-left-radius | 16px | 12px | 3 | `.ev-card[0]` |
| 卡片标签 | font-size | 12px | 11px | 3 | `.ev-label[0]` |
| 卡片标签 | line-height | 18px | 21px | 3 | `.ev-label[0]` |
| 卡片标签 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 3 | `.ev-label[0]` |
| 分段项（待定-seg） | line-height | 18.75px | 21px | 3 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | white-space | normal | nowrap | 3 | `.ev-seg-item[0]` |
| 指标卡（实现缺） | font-size | 13px | 14px | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | line-height | 19.5px | 21px | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | padding-top | 14px | 12px | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | padding-right | 16px | 12px | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | padding-bottom | 14px | 12px | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | padding-left | 16px | 12px | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | border-top-left-radius | 16px | 12px | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | border-top-right-radius | 16px | 12px | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | border-bottom-right-radius | 16px | 12px | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | border-bottom-left-radius | 16px | 12px | 3 | `.p-metric-card[0]` |
| 指标卡（实现缺） | width | 231px | 275px | 3 | `.p-metric-card[0]` |
| 指标卡·进入（实现缺） | font-size | 12px | 12.5px | 3 | `.p-enter[0]` |
| 指标卡·进入（实现缺） | line-height | 18px | 21px | 3 | `.p-enter[0]` |
| 指标卡·进入（实现缺） | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 3 | `.p-enter[0]` |
| 指标卡·进入（实现缺） | white-space | nowrap | normal | 3 | `.p-enter[0]` |
| 指标卡·主数字（实现缺） | line-height | 27px | 21px | 3 | `.p-metric-v[0]` |
| 卡片 | width | 231px | 275px | 2 | `.ev-card[1]` |
| 分段项（待定-seg） | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 2 | `.ev-seg-item[1]` |
| 指标卡（实现缺） | height | 119px | 150.5px | 2 | `.p-metric-card[0]` |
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
| 卡片 | display | block | flex | 1 | `.ev-card[0]` |
| 卡片 | flex-direction | row | column | 1 | `.ev-card[0]` |
| 卡片 | width | 508px | 275px | 1 | `.ev-card[0]` |
| 卡片 | height | 131px | 150.5px | 1 | `.ev-card[0]` |
| 卡片 | height | 119px | 150.5px | 1 | `.ev-card[1]` |
| 卡片 | height | 119px | 169.25px | 1 | `.ev-card[2]` |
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
| 指标卡（实现缺） | height | 119px | 169.25px | 1 | `.p-metric-card[2]` |
| 指标卡网格（实现缺） | font-size | 13px | 14px | 1 | `.p-metrics` |
| 指标卡网格（实现缺） | line-height | 19.5px | 21px | 1 | `.p-metrics` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 卡片标签 | 覆盖面体检 | 会话体检 | 1 | `.ev-label[1]` |
| 卡片标签 | 会话体检 | 工作区 + 会话回滚 | 1 | `.ev-label[2]` |
| 指标卡·主数字（实现缺） | 待归位 2 条 | 待归位 1 条 | 1 | `.p-metric-v[0]` |
| 指标卡·主数字（实现缺） | 1,284 | 128 条 | 1 | `.p-metric-v[1]` |
| 指标卡·主数字（实现缺） | 需处理 3 条 | 24 个点 | 1 | `.p-metric-v[2]` |
| 指标卡·说明行（实现缺） | 需隔离 1 · 待选定 1 | 需隔离 2 · 待选定 1 | 1 | `.p-metric-line[0]` |
| 指标卡·说明行（实现缺） | 结构已校验 128 条 · 深度校验 96 条 | 深度校验 96 条 · 未深校验 32 条 | 1 | `.p-metric-line[3]` |
| 指标卡·说明行（实现缺） | 6 个会话 · 台账 38.2 MB · 上限 每会话 20 / 全局 50 | 4 个会话 · 台账 38.2 MB | 1 | `.p-metric-line[4]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.ev-card` | `[class*="card"]:not([class*="diskUsageCard"]):not([class*="activityCard"]):not([class*="coverageCard"])` | 5 | 3 | 缺 |
| `.ev-card-head` | `[class*="groupHeader"]` | 4 个 | 0 个 | 缺 |
| `.ev-label` | `[class*="groupLabel"]` | 4 | 3 | 缺 |
| `.p-band` | `[class*="statusLine"]` | 1 个 | 0 个 | 缺 |
| `.p-metric-card` | `[class*="metricCard"]` | 4 | 3 | 缺 |
| `.p-metric-v` | `[class*="metricCard"] [class*="metricValue"]` | 4 | 3 | 缺 |
| `.p-enter` | `[class*="metricCard"] [class*="metricEnter"]` | 4 | 3 | 缺 |
| `.p-metric-line` | `[class*="metricCard"] [class*="metricLine"]` | 5 | 6 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- env.cardHead: 实现侧 0 命中 [class*="groupHeader"] —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：row.badge .ev-badge（映射表要改）
- band.status: 实现侧 0 命中 [class*="statusLine"] —— 要么元素缺失，要么选择器要改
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