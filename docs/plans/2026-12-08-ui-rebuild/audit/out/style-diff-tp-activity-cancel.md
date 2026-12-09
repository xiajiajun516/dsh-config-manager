# style-diff · three-pages / activity-cancel

- 设计稿：`.tmp/design/three-pages/activity-cancel.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\activity-cancel.html`（视口 562×664）
- 映射表：`style-map.json` 342 条组件 / 本屏参与 20 条
- 稿声明状态：live:有任务在跑（弹窗打开）（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」112 行**（样式 109 / 尺寸 3），折叠成 **65 条待改声明** · 缺 0 · 多 8 · 文案 7 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 运行中·危险按钮 | 31 |
| 运行中·任务卡 | 26 |
| 运行中·卡头 | 14 |
| 运行中·进度条 | 12 |
| 运行中·时间 | 8 |
| 运行中·进度说明 | 8 |
| 运行中·结果计数 | 7 |
| 运行中·卡标题 | 6 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 运行中·任务卡 | padding-top | 0px | 12px | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·任务卡 | padding-right | 0px | 12px | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·任务卡 | padding-bottom | 0px | 12px | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·任务卡 | padding-left | 0px | 12px | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·任务卡 | row-gap | normal | 8px | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·任务卡 | column-gap | normal | 8px | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·任务卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·任务卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·任务卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·任务卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·任务卡 | display | block | flex | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·任务卡 | flex-direction | row | column | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·任务卡 | overflow | hidden | visible | 2 | `[data-slot="main"] .tp-card[0]` |
| 运行中·卡头 | padding-top | 11px | 0px | 2 | `[data-slot="main"] .tp-chead[0]` |
| 运行中·卡头 | padding-right | 14px | 0px | 2 | `[data-slot="main"] .tp-chead[0]` |
| 运行中·卡头 | padding-bottom | 9px | 0px | 2 | `[data-slot="main"] .tp-chead[0]` |
| 运行中·卡头 | padding-left | 14px | 0px | 2 | `[data-slot="main"] .tp-chead[0]` |
| 运行中·卡头 | row-gap | 8px | 6px | 2 | `[data-slot="main"] .tp-chead[0]` |
| 运行中·卡头 | column-gap | 8px | 6px | 2 | `[data-slot="main"] .tp-chead[0]` |
| 运行中·卡头 | flex-wrap | nowrap | wrap | 2 | `[data-slot="main"] .tp-chead[0]` |
| 运行中·卡标题 | font-size | 13px | 12.5px | 2 | `[data-slot="main"] .tp-ctitle[0]` |
| 运行中·卡标题 | line-height | 19.5px | 21px | 2 | `[data-slot="main"] .tp-ctitle[0]` |
| 运行中·卡标题 | white-space | nowrap | normal | 2 | `[data-slot="main"] .tp-ctitle[0]` |
| 运行中·危险按钮 | color | rgb(255, 255, 255) | rgb(192, 19, 19) | 2 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | background-color | rgb(173, 33, 25) | rgb(0, 0, 0 / 0) | 2 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | border-top-color | rgb(0, 0, 0 / 0) | rgb(236, 19, 19 / 0.45) | 2 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | border-right-color | rgb(0, 0, 0 / 0) | rgb(236, 19, 19 / 0.45) | 2 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(236, 19, 19 / 0.45) | 2 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | border-left-color | rgb(0, 0, 0 / 0) | rgb(236, 19, 19 / 0.45) | 2 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | border-top-left-radius | 12px | 8px | 2 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | border-top-right-radius | 12px | 8px | 2 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | border-bottom-right-radius | 12px | 8px | 2 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | border-bottom-left-radius | 12px | 8px | 2 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·进度条 | background-color | rgb(235, 238, 242) | rgb(65, 118, 230) | 2 | `[data-slot="main"] .tp-progress[0]` |
| 运行中·进度条 | border-top-left-radius | 2px | 4px | 2 | `[data-slot="main"] .tp-progress[0]` |
| 运行中·进度条 | border-top-right-radius | 2px | 4px | 2 | `[data-slot="main"] .tp-progress[0]` |
| 运行中·进度条 | border-bottom-right-radius | 2px | 4px | 2 | `[data-slot="main"] .tp-progress[0]` |
| 运行中·进度条 | border-bottom-left-radius | 2px | 4px | 2 | `[data-slot="main"] .tp-progress[0]` |
| 运行中·进度条 | overflow | hidden | visible | 2 | `[data-slot="main"] .tp-progress[0]` |
| 运行中·进度说明 | font-size | 12.5px | 11px | 2 | `[data-slot="main"] .tp-pmeta[0]` |
| 运行中·进度说明 | line-height | 18.75px | 21px | 2 | `[data-slot="main"] .tp-pmeta[0]` |
| 运行中·进度说明 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 2 | `[data-slot="main"] .tp-pmeta[0]` |
| 运行中·进度说明 | white-space | nowrap | normal | 2 | `[data-slot="main"] .tp-pmeta[0]` |
| 运行中·时间 | font-size | 12px | 11px | 2 | `[data-slot="main"] .tp-time[0]` |
| 运行中·时间 | line-height | 18px | 21px | 2 | `[data-slot="main"] .tp-time[0]` |
| 运行中·时间 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 2 | `[data-slot="main"] .tp-time[0]` |
| 运行中·时间 | white-space | normal | nowrap | 2 | `[data-slot="main"] .tp-time[0]` |
| 运行中·结果计数 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | ui-monospace,sfmono-regular,menlo,consolas,monospace | 1 | `[data-slot="main"] .tp-counts` |
| 运行中·结果计数 | font-size | 12.5px | 11px | 1 | `[data-slot="main"] .tp-counts` |
| 运行中·结果计数 | line-height | 18.75px | 21px | 1 | `[data-slot="main"] .tp-counts` |
| 运行中·结果计数 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .tp-counts` |
| 运行中·结果计数 | white-space | nowrap | normal | 1 | `[data-slot="main"] .tp-counts` |
| 运行中·结果计数 | text-overflow | ellipsis | clip | 1 | `[data-slot="main"] .tp-counts` |
| 运行中·结果计数 | overflow | hidden | visible | 1 | `[data-slot="main"] .tp-counts` |
| 运行中·危险按钮 | font-size | 12px | 11px | 1 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | line-height | 12px | 13.75px | 1 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | padding-right | 9px | 8px | 1 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | padding-left | 9px | 8px | 1 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | width | 44px | 73px | 1 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | font-size | 13px | 11px | 1 | `[data-slot="main"] .tp-btn-danger[1]` |
| 运行中·危险按钮 | line-height | 13px | 13.75px | 1 | `[data-slot="main"] .tp-btn-danger[1]` |
| 运行中·危险按钮 | padding-right | 14px | 8px | 1 | `[data-slot="main"] .tp-btn-danger[1]` |
| 运行中·危险按钮 | padding-left | 14px | 8px | 1 | `[data-slot="main"] .tp-btn-danger[1]` |
| 运行中·危险按钮 | width | 82px | 48.9531px | 1 | `[data-slot="main"] .tp-btn-danger[1]` |
| 运行中·危险按钮 | height | 32px | 24px | 1 | `[data-slot="main"] .tp-btn-danger[1]` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 运行中·卡标题 | 导入 | 环境锁 | 1 | `[data-slot="main"] .tp-ctitle[0]` |
| 运行中·卡标题 | 恢复快照 | 导出 | 1 | `[data-slot="main"] .tp-ctitle[1]` |
| 运行中·时间 | 1 分钟前 | 刚刚 | 1 | `[data-slot="main"] .tp-time[0]` |
| 运行中·时间 | 12 分钟前 | 刚刚 | 1 | `[data-slot="main"] .tp-time[1]` |
| 运行中·结果计数 | 已应用 27 项 · 剩余 8 项 | 成功 0 · 警告 0 · 失败 0 · 跳过 0 | 1 | `[data-slot="main"] .tp-counts` |
| 运行中·危险按钮 | 终止 | 回收残留锁 | 1 | `[data-slot="main"] .tp-btn-danger[0]` |
| 运行中·危险按钮 | 确认终止 | 终止… | 1 | `[data-slot="main"] .tp-btn-danger[1]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .tp-card` | `[class*="runsCenter"] [class*="card"]` | 2 | 4 | 多 |
| `[data-slot="main"] .tp-chead` | `[class*="runsCardHead"]` | 2 | 4 | 多 |
| `[data-slot="main"] .tp-ctitle` | `[class*="runsCardTitle"]` | 2 | 4 | 多 |
| `[data-slot="main"] .tp-time` | `[class*="runsCardTime"]` | 2 | 3 | 多 |
| `[data-slot="main"] .tp-progress` | `[class*="progressBar"]` | 2 | 3 | 多 |
| `[data-slot="main"] .tp-pmeta` | `[class*="progressMeta"]` | 2 | 3 | 多 |
| `[data-slot="main"] .tp-counts` | `[class*="runsCounts"]` | 1 | 3 | 多 |
| `[data-slot="main"] .tp-btn-danger` | `button[class*="dangerButton"]` | 2 | 3 | 多 |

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