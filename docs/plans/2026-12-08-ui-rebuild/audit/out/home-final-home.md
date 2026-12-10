# style-diff · home-page / home

- 设计稿：`.tmp/design/home-page/home.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\home.html`（视口 562×664）
- 映射表：`style-map.json` 408 条组件 / 本屏参与 32 条
- 稿声明状态：default:有备份有活动 / never:定时已开启但从未运行 / synctimeout:同步读取超时 / conflict:同步被拒（冲突） / loading:首屏骨架 / empty:首用空态 / loadfail:读取失败 / access:访问方式被拒 / schedule:定时备份弹窗
- 稿的 data-state：`default`（门控块 9 个 / 可见 1 个；可用态：[access,conflict,default,empty,loadfail,loading,never,schedule,synctimeout]）

**「改」544 行**（样式 530 / 尺寸 14），折叠成 **131 条待改声明** · 缺 0 · 多 0 · 文案 11 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 活动行 | 116 |
| 活动结果列 | 60 |
| 活动时间 | 48 |
| 活动详情 | 48 |
| 活动详情文本 | 48 |
| 状态段 | 40 |
| 活动动作 | 36 |
| 活动结果（ok） | 33 |
| 工具条次按钮 | 30 |
| 活动卡 | 15 |
| 卡容器 | 13 |
| 状态段附注 | 12 |
| 状态条 | 10 |
| 工具条主按钮 | 10 |
| 活动表头 | 6 |
| 页面容器 | 5 |
| 健康徽章 | 5 |
| 活动卡头 | 4 |
| 活动卡标题 | 3 |
| 工具条 | 1 |
| 活动行容器 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 活动结果列 | font-size | 12.5px | 12px | 12 | `.hm-badge[0]` |
| 活动结果列 | line-height | 18.75px | 18px | 12 | `.hm-badge[0]` |
| 活动结果列 | row-gap | 4px | normal | 12 | `.hm-badge[0]` |
| 活动结果列 | column-gap | 4px | normal | 12 | `.hm-badge[0]` |
| 活动结果列 | white-space | nowrap | normal | 12 | `.hm-badge[0]` |
| 活动动作 | font-size | 12.5px | 11px | 12 | `.hm-kind[0]` |
| 活动动作 | line-height | 18.75px | 16.5px | 12 | `.hm-kind[0]` |
| 活动动作 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 12 | `.hm-kind[0]` |
| 活动行 | font-size | 12.5px | 12px | 12 | `.hm-row[0]` |
| 活动行 | line-height | 18.75px | 18px | 12 | `.hm-row[0]` |
| 活动行 | padding-top | 7px | 10px | 12 | `.hm-row[0]` |
| 活动行 | padding-right | 14px | 10px | 12 | `.hm-row[0]` |
| 活动行 | padding-bottom | 7px | 10px | 12 | `.hm-row[0]` |
| 活动行 | padding-left | 14px | 10px | 12 | `.hm-row[0]` |
| 活动详情 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 12 | `.hm-sum[0]` |
| 活动详情 | font-size | 12.5px | 11px | 12 | `.hm-sum[0]` |
| 活动详情 | line-height | 18.75px | 16.5px | 12 | `.hm-sum[0]` |
| 活动详情 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 12 | `.hm-sum[0]` |
| 活动详情文本 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 12 | `.hm-sum > span[0]` |
| 活动详情文本 | font-size | 12.5px | 11px | 12 | `.hm-sum > span[0]` |
| 活动详情文本 | line-height | 18.75px | 16.5px | 12 | `.hm-sum > span[0]` |
| 活动详情文本 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 12 | `.hm-sum > span[0]` |
| 活动时间 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | ui-monospace,sfmono-regular,menlo,consolas,monospace | 12 | `.hm-time[0]` |
| 活动时间 | font-size | 12px | 11px | 12 | `.hm-time[0]` |
| 活动时间 | line-height | 18px | 16.5px | 12 | `.hm-time[0]` |
| 活动时间 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 12 | `.hm-time[0]` |
| 活动结果（ok） | font-size | 12px | 11px | 11 | `.hm-ok[0]` |
| 活动结果（ok） | line-height | 18px | 16.5px | 11 | `.hm-ok[0]` |
| 活动结果（ok） | color | rgb(21, 122, 70) | rgb(129, 133, 140) | 11 | `.hm-ok[0]` |
| 活动行 | border-bottom-width | 0px | 1px | 11 | `.hm-row[0]` |
| 活动行 | border-bottom-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.1) | 11 | `.hm-row[0]` |
| 活动行 | border-top-width | 1px | 0px | 11 | `.hm-row[1]` |
| 活动行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 11 | `.hm-row[1]` |
| 状态段 | font-size | 12px | 11px | 4 | `.hm-seg[0]` |
| 状态段 | line-height | 18px | 21px | 4 | `.hm-seg[0]` |
| 状态段 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 4 | `.hm-seg[0]` |
| 状态段 | padding-top | 0px | 4px | 4 | `.hm-seg[0]` |
| 状态段 | padding-right | 7px | 8px | 4 | `.hm-seg[0]` |
| 状态段 | padding-bottom | 0px | 4px | 4 | `.hm-seg[0]` |
| 状态段 | padding-left | 7px | 8px | 4 | `.hm-seg[0]` |
| 状态段 | row-gap | 5px | 6px | 4 | `.hm-seg[0]` |
| 状态段 | column-gap | 5px | 6px | 4 | `.hm-seg[0]` |
| 状态段 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 4 | `.hm-seg[0]` |
| 状态段附注 | font-size | 12px | 11px | 4 | `.hm-seg-dim[0]` |
| 状态段附注 | line-height | 18px | 21px | 4 | `.hm-seg-dim[0]` |
| 状态段附注 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 4 | `.hm-seg-dim[0]` |
| 工具条次按钮 | font-size | 13px | 12px | 3 | `.hm-tools .sy-btn:not(.sy-btn-primary)[0]` |
| 工具条次按钮 | line-height | 13px | 15px | 3 | `.hm-tools .sy-btn:not(.sy-btn-primary)[0]` |
| 工具条次按钮 | padding-right | 14px | 10px | 3 | `.hm-tools .sy-btn:not(.sy-btn-primary)[0]` |
| 工具条次按钮 | padding-left | 14px | 10px | 3 | `.hm-tools .sy-btn:not(.sy-btn-primary)[0]` |
| 工具条次按钮 | border-top-left-radius | 12px | 8px | 3 | `.hm-tools .sy-btn:not(.sy-btn-primary)[0]` |
| 工具条次按钮 | border-top-right-radius | 12px | 8px | 3 | `.hm-tools .sy-btn:not(.sy-btn-primary)[0]` |
| 工具条次按钮 | border-bottom-right-radius | 12px | 8px | 3 | `.hm-tools .sy-btn:not(.sy-btn-primary)[0]` |
| 工具条次按钮 | border-bottom-left-radius | 12px | 8px | 3 | `.hm-tools .sy-btn:not(.sy-btn-primary)[0]` |
| 工具条次按钮 | height | 32px | 28px | 3 | `.hm-tools .sy-btn:not(.sy-btn-primary)[0]` |
| 活动卡 | padding-top | 0px | 12px | 1 | `.hm-card` |
| 活动卡 | padding-right | 0px | 12px | 1 | `.hm-card` |
| 活动卡 | padding-bottom | 0px | 12px | 1 | `.hm-card` |
| 活动卡 | padding-left | 0px | 12px | 1 | `.hm-card` |
| 活动卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-card` |
| 活动卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-card` |
| 活动卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-card` |
| 活动卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-card` |
| 活动卡 | border-top-left-radius | 16px | 12px | 1 | `.hm-card` |
| 活动卡 | border-top-right-radius | 16px | 12px | 1 | `.hm-card` |
| 活动卡 | border-bottom-right-radius | 16px | 12px | 1 | `.hm-card` |
| 活动卡 | border-bottom-left-radius | 16px | 12px | 1 | `.hm-card` |
| 活动卡 | overflow | hidden | visible | 1 | `.hm-card` |
| 活动卡 | width | 560px | 536px | 1 | `.hm-card` |
| 活动卡 | height | 465.625px | 506px | 1 | `.hm-card` |
| 活动卡头 | padding-top | 12px | 0px | 1 | `.hm-card-head` |
| 活动卡头 | padding-right | 14px | 0px | 1 | `.hm-card-head` |
| 活动卡头 | padding-bottom | 8px | 0px | 1 | `.hm-card-head` |
| 活动卡头 | padding-left | 14px | 0px | 1 | `.hm-card-head` |
| 活动卡标题 | font-size | 12.5px | 11px | 1 | `.hm-card-title` |
| 活动卡标题 | line-height | 18.75px | 21px | 1 | `.hm-card-title` |
| 活动卡标题 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `.hm-card-title` |
| 健康徽章 | line-height | 18px | 21px | 1 | `.hm-health` |
| 健康徽章 | padding-top | 0px | 4px | 1 | `.hm-health` |
| 健康徽章 | padding-bottom | 0px | 4px | 1 | `.hm-health` |
| 健康徽章 | row-gap | 5px | 6px | 1 | `.hm-health` |
| 健康徽章 | column-gap | 5px | 6px | 1 | `.hm-health` |
| 页面容器 | padding-top | 12px | 0px | 1 | `.hm-page` |
| 页面容器 | padding-bottom | 12px | 0px | 1 | `.hm-page` |
| 页面容器 | row-gap | 12px | 10px | 1 | `.hm-page` |
| 页面容器 | column-gap | 12px | 10px | 1 | `.hm-page` |
| 页面容器 | height | 640px | 664px | 1 | `.hm-page` |
| 活动行容器 | overflow | hidden | auto | 1 | `.hm-rows` |
| 状态条 | row-gap | normal | 6px | 1 | `.hm-strip` |
| 状态条 | column-gap | normal | 0px | 1 | `.hm-strip` |
| 状态条 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-strip` |
| 状态条 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-strip` |
| 状态条 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-strip` |
| 状态条 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-strip` |
| 状态条 | flex-wrap | nowrap | wrap | 1 | `.hm-strip` |
| 状态条 | overflow | hidden | visible | 1 | `.hm-strip` |
| 状态条 | width | 562px | 560px | 1 | `.hm-strip` |
| 状态条 | height | 30px | 64px | 1 | `.hm-strip` |
| 活动表头 | font-size | 12.5px | 12px | 1 | `.hm-head` |
| 活动表头 | line-height | 15.625px | 15px | 1 | `.hm-head` |
| 活动表头 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `.hm-head` |
| 活动表头 | padding-right | 14px | 10px | 1 | `.hm-head` |
| 活动表头 | padding-left | 14px | 10px | 1 | `.hm-head` |
| 活动表头 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-head` |
| 工具条次按钮 | width | 100.594px | 84.8594px | 1 | `.hm-tools .sy-btn:not(.sy-btn-primary)[0]` |
| 工具条次按钮 | width | 78px | 64px | 1 | `.hm-tools .sy-btn:not(.sy-btn-primary)[1]` |
| 工具条次按钮 | width | 157.969px | 137.812px | 1 | `.hm-tools .sy-btn:not(.sy-btn-primary)[2]` |
| 工具条主按钮 | font-size | 13px | 12px | 1 | `.hm-tools .sy-btn-primary` |
| 工具条主按钮 | line-height | 13px | 15px | 1 | `.hm-tools .sy-btn-primary` |
| 工具条主按钮 | padding-right | 14px | 10px | 1 | `.hm-tools .sy-btn-primary` |
| 工具条主按钮 | padding-left | 14px | 10px | 1 | `.hm-tools .sy-btn-primary` |
| 工具条主按钮 | border-top-left-radius | 12px | 8px | 1 | `.hm-tools .sy-btn-primary` |
| 工具条主按钮 | border-top-right-radius | 12px | 8px | 1 | `.hm-tools .sy-btn-primary` |
| 工具条主按钮 | border-bottom-right-radius | 12px | 8px | 1 | `.hm-tools .sy-btn-primary` |
| 工具条主按钮 | border-bottom-left-radius | 12px | 8px | 1 | `.hm-tools .sy-btn-primary` |
| 工具条主按钮 | width | 104px | 88px | 1 | `.hm-tools .sy-btn-primary` |
| 工具条主按钮 | height | 32px | 28px | 1 | `.hm-tools .sy-btn-primary` |
| 工具条 | height | 32px | 28px | 1 | `.hm-tools` |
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

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 状态段附注 | · 昨天 | · 23 小时前 | 1 | `.hm-seg-dim[1]` |
| 状态段附注 | · 今天 03:00 | · 18 小时前 | 1 | `.hm-seg-dim[2]` |
| 活动时间 | 昨天 21:10 | 1 天前 | 1 | `.hm-time[1]` |
| 活动时间 | 上周 | 1 天前 | 2 | `.hm-time[7]` |
| 活动时间 | 2 周前 | 2 天前 | 2 | `.hm-time[9]` |
| 活动时间 | 3 周前 | 3 天前 | 1 | `.hm-time[11]` |
| 活动动作 | 导出 | 其他操作 | 1 | `.hm-kind[7]` |
| 活动详情文本 | dsh-config-manager-2026-12-07-2130.zip | dsh-config-manage…6-12-07-2130.zip | 1 | `.hm-sum > span[0]` |
| 活动详情文本 | dsh-config-manager-2026-11-22-1040.zip | dsh-config-manage…6-11-22-1040.zip | 1 | `.hm-sum > span[10]` |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-head [data-slot="main"] .sy-head（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-title [data-slot="main"] .sy-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-meta [data-slot="main"] .sy-meta（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert-warn（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-alert-soft [data-slot="main"] .sy-alert:not(.sy-alert-warn)（映射表要改）