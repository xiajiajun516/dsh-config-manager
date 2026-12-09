# style-diff · environment-page / env-health

- 设计稿：`.tmp/design/environment-page/env-health.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\env-health.html`（视口 562×664）
- 映射表：`style-map.json` 150 条组件 / 本屏参与 13 条

**「改」102 行**（样式 92 / 尺寸 10），折叠成 **79 条待改声明** · 缺 6 · 多 3 · 文案 9 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 分段项（待定-seg） | 23 |
| 徽章 | 18 |
| 状态带 | 16 |
| 卡片标签 | 14 |
| 环境页根 | 10 |
| 分段项·选中 | 10 |
| 分段导航 | 8 |
| 分段导航行 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 卡片标签 | font-size | 12px | 11px | 4 | `.ev-label[0]` |
| 卡片标签 | line-height | 18px | 21px | 4 | `.ev-label[0]` |
| 卡片标签 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 4 | `.ev-label[0]` |
| 卡片标签 | white-space | normal | nowrap | 2 | `.ev-label[0]` |
| 分段项（待定-seg） | font-size | 12.5px | 12px | 2 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | line-height | 18.75px | 21px | 2 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | border-top-left-radius | 12px | 8px | 2 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | border-top-right-radius | 12px | 8px | 2 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | border-bottom-right-radius | 12px | 8px | 2 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | border-bottom-left-radius | 12px | 8px | 2 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | white-space | normal | nowrap | 2 | `.ev-seg-item[0]` |
| 徽章 | font-weight | 600 | 400 | 2 | `.ev-badge[0]` |
| 徽章 | line-height | 19.2px | 18px | 2 | `.ev-badge[0]` |
| 徽章 | border-top-left-radius | 8px | 5px | 2 | `.ev-badge[0]` |
| 徽章 | border-top-right-radius | 8px | 5px | 2 | `.ev-badge[0]` |
| 徽章 | border-bottom-right-radius | 8px | 5px | 2 | `.ev-badge[0]` |
| 徽章 | border-bottom-left-radius | 8px | 5px | 2 | `.ev-badge[0]` |
| 状态带 | font-size | 12.5px | 11px | 1 | `.p-band` |
| 状态带 | line-height | 18.75px | 21px | 1 | `.p-band` |
| 状态带 | color | rgb(21, 122, 70) | rgb(129, 133, 140) | 1 | `.p-band` |
| 状态带 | background-color | rgb(21, 122, 70 / 0.1) | rgb(255, 255, 255) | 1 | `.p-band` |
| 状态带 | row-gap | 8px | 6px | 1 | `.p-band` |
| 状态带 | column-gap | 8px | 6px | 1 | `.p-band` |
| 状态带 | border-top-color | rgb(21, 122, 70 / 0.35) | rgb(0, 0, 0 / 0.04) | 1 | `.p-band` |
| 状态带 | border-right-color | rgb(21, 122, 70 / 0.35) | rgb(0, 0, 0 / 0.04) | 1 | `.p-band` |
| 状态带 | border-bottom-color | rgb(21, 122, 70 / 0.35) | rgb(0, 0, 0 / 0.04) | 1 | `.p-band` |
| 状态带 | border-left-color | rgb(21, 122, 70 / 0.35) | rgb(0, 0, 0 / 0.04) | 1 | `.p-band` |
| 状态带 | border-top-left-radius | 8px | 12px | 1 | `.p-band` |
| 状态带 | border-top-right-radius | 8px | 12px | 1 | `.p-band` |
| 状态带 | border-bottom-right-radius | 8px | 12px | 1 | `.p-band` |
| 状态带 | border-bottom-left-radius | 8px | 12px | 1 | `.p-band` |
| 状态带 | width | 516px | 536px | 1 | `.p-band` |
| 状态带 | height | 18.75px | 21px | 1 | `.p-band` |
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
| 分段导航 | font-size | 13px | 14px | 1 | `.ev-seg` |
| 分段导航 | line-height | 19.5px | 21px | 1 | `.ev-seg` |
| 分段导航 | background-color | rgb(235, 238, 242) | rgb(38, 49, 72 / 0.06) | 1 | `.ev-seg` |
| 分段导航 | border-top-left-radius | 16px | 12px | 1 | `.ev-seg` |
| 分段导航 | border-top-right-radius | 16px | 12px | 1 | `.ev-seg` |
| 分段导航 | border-bottom-right-radius | 16px | 12px | 1 | `.ev-seg` |
| 分段导航 | border-bottom-left-radius | 16px | 12px | 1 | `.ev-seg` |
| 分段导航 | width | 139px | 126px | 1 | `.ev-seg` |
| 分段项（待定-seg） | font-weight | 600 | 500 | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | background-color | rgb(255, 255, 255) | rgb(0, 0, 0 / 0) | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | none | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | width | 45px | 44px | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 1 | `.ev-seg-item[1]` |
| 分段项（待定-seg） | background-color | rgb(0, 0, 0 / 0) | rgb(255, 255, 255) | 1 | `.ev-seg-item[1]` |
| 分段项（待定-seg） | box-shadow | none | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[1]` |
| 分段项（待定-seg） | width | 45px | 80px | 1 | `.ev-seg-item[1]` |
| 分段项·选中 | font-size | 12.5px | 12px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | font-weight | 600 | 500 | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | line-height | 18.75px | 21px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | border-top-left-radius | 12px | 8px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | border-top-right-radius | 12px | 8px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | border-bottom-right-radius | 12px | 8px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | border-bottom-left-radius | 12px | 8px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | white-space | normal | nowrap | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | width | 45px | 80px | 1 | `.ev-seg-item[data-active]` |
| 分段导航行 | font-size | 13px | 14px | 1 | `.p-views` |
| 分段导航行 | line-height | 19.5px | 21px | 1 | `.p-views` |
| 分段导航行 | flex-wrap | nowrap | wrap | 1 | `.p-views` |
| 徽章 | color | rgb(143, 84, 6) | rgb(21, 122, 70) | 1 | `.ev-badge[0]` |
| 徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(21, 122, 70 / 0.1) | 1 | `.ev-badge[0]` |
| 徽章 | width | 48px | 84px | 1 | `.ev-badge[0]` |
| 徽章 | color | rgb(21, 122, 70) | rgb(57, 103, 199) | 1 | `.ev-badge[1]` |
| 徽章 | background-color | rgb(21, 122, 70 / 0.1) | rgb(65, 118, 230 / 0.1) | 1 | `.ev-badge[1]` |
| 徽章 | width | 61.2656px | 91.5156px | 1 | `.ev-badge[1]` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 分段项（待定-seg） | 健康 | 档案 | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | 档案 | 维护与诊断 | 1 | `.ev-seg-item[1]` |
| 分段项·选中 | 健康 | 维护与诊断 | 1 | `.ev-seg-item[data-active]` |
| 卡片标签 | 布局归位 | 磁盘占用 | 1 | `.ev-label[0]` |
| 卡片标签 | 覆盖面体检 | 遗留数据 | 1 | `.ev-label[1]` |
| 卡片标签 | 会话体检 | 释放空间 | 1 | `.ev-label[2]` |
| 卡片标签 | 工作区 + 会话回滚 | 覆盖面体检 | 1 | `.ev-label[3]` |
| 徽章 | 部分覆盖 | 救援模式未开启 | 1 | `.ev-badge[0]` |
| 徽章 | 需处理 0 条 | 30 天 后自动回收 | 1 | `.ev-badge[1]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.ev-seg-item` | `[class*="segItem"]` | 3 | 2 | 缺 |
| `.p-metrics` | `[class*="metricGrid"]` | 1 个 | 0 个 | 缺 |
| `.p-metric-card` | `[class*="metricCard"]` | 4 个 | 0 个 | 缺 |
| `.p-metric-v` | `[class*="metricCard"] [class*="metricValue"]` | 4 个 | 0 个 | 缺 |
| `.p-metric-line` | `[class*="metricCard"] [class*="metricLine"]` | 9 个 | 0 个 | 缺 |
| `.p-enter` | `[class*="metricCard"] [class*="metricEnter"]` | 4 个 | 0 个 | 缺 |
| `.ev-body` | `[class*="viewBody"]` | 1 | 2 | 多 |
| `.ev-label` | `[class*="groupLabel"]` | 4 | 5 | 多 |
| `.ev-badge` | `[class*="badge"]` | 2 | 12 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- metric.grid: 实现侧 0 命中 [class*="metricGrid"] —— 要么元素缺失，要么选择器要改
- metric.card: 实现侧 0 命中 [class*="metricCard"] —— 要么元素缺失，要么选择器要改
- metric.value: 实现侧 0 命中 [class*="metricCard"] [class*="metricValue"] —— 要么元素缺失，要么选择器要改
- metric.line: 实现侧 0 命中 [class*="metricCard"] [class*="metricLine"] —— 要么元素缺失，要么选择器要改
- metric.enter: 实现侧 0 命中 [class*="metricCard"] [class*="metricEnter"] —— 要么元素缺失，要么选择器要改