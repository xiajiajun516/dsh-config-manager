# style-diff · market-chat / market-install

- 设计稿：`.tmp/design/market-chat/market-install.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\market-install.html`（视口 562×664）
- 映射表：`style-map.json` 391 条组件 / 本屏参与 28 条
- 稿声明状态：download:下载中 / downloadfail:下载失败 / same:五步对映
- 稿的 data-state：`download`（门控块 3 个 / 可见 1 个；可用态：[download,downloadfail,same]）

**「改」98 行**（样式 98 / 尺寸 0），折叠成 **71 条待改声明** · 缺 4 · 多 3 · 文案 6 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 复核·步骤序号 | 23 |
| 卡容器 | 15 |
| 复核·卡 | 15 |
| 复核·步骤名 | 11 |
| 复核·步骤 | 8 |
| 复核·步骤条 | 5 |
| 复核·页头块 | 5 |
| 页标题 | 4 |
| 复核·页标题 | 4 |
| 页副标题 | 3 |
| 复核·页副标题 | 3 |
| 复核·整页滚动区 | 2 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 复核·步骤 | row-gap | 6px | 4px | 4 | `[data-slot="main"] .hm-wire-step[0]` |
| 复核·步骤 | column-gap | 6px | 4px | 4 | `[data-slot="main"] .hm-wire-step[0]` |
| 复核·步骤序号 | font-size | 12px | 11px | 4 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | font-weight | 600 | 700 | 4 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | line-height | 18px | 21px | 4 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤名 | font-size | 12.5px | 11px | 4 | `[data-slot="main"] .hm-wire-t[0]` |
| 复核·步骤名 | line-height | 18.75px | 21px | 4 | `[data-slot="main"] .hm-wire-t[0]` |
| 复核·步骤序号 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 3 | `[data-slot="main"] .hm-wire-n[1]` |
| 复核·步骤序号 | background-color | rgb(0, 0, 0 / 0) | rgb(255, 255, 255) | 3 | `[data-slot="main"] .hm-wire-n[1]` |
| 复核·步骤名 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 3 | `[data-slot="main"] .hm-wire-t[1]` |
| 复核·卡 | padding-top | 0px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | padding-right | 0px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | padding-bottom | 0px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | padding-left | 0px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | border-top-left-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | border-top-right-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | border-bottom-right-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | border-bottom-left-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | display | flex | block | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | flex-direction | column | row | 1 | `[data-slot="main"] .sy-card` |
| 复核·卡 | overflow | hidden | visible | 1 | `[data-slot="main"] .sy-card` |
| 复核·页头块 | row-gap | 12px | normal | 1 | `[data-slot="main"] .sy-head` |
| 复核·页头块 | column-gap | 12px | normal | 1 | `[data-slot="main"] .sy-head` |
| 复核·页头块 | display | flex | block | 1 | `[data-slot="main"] .sy-head` |
| 复核·页头块 | align-items | flow-start | normal | 1 | `[data-slot="main"] .sy-head` |
| 复核·页头块 | justify-content | space-between | normal | 1 | `[data-slot="main"] .sy-head` |
| 复核·页副标题 | font-size | 13px | 11px | 1 | `[data-slot="main"] .sy-meta` |
| 复核·页副标题 | line-height | 19.5px | 21px | 1 | `[data-slot="main"] .sy-meta` |
| 复核·页副标题 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-meta` |
| 复核·整页滚动区 | padding-bottom | 2px | 0px | 1 | `[data-slot="main"] .mc-b` |
| 复核·整页滚动区 | overflow | hidden auto | visible | 1 | `[data-slot="main"] .mc-b` |
| 复核·步骤序号 | background-color | rgb(15, 17, 21) | rgb(61, 110, 213) | 1 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | border-top-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230) | 1 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | border-right-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230) | 1 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230) | 1 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | border-left-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230) | 1 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤条 | padding-top | 0px | 2px | 1 | `[data-slot="main"] .hm-wire-steps` |
| 复核·步骤条 | padding-bottom | 0px | 2px | 1 | `[data-slot="main"] .hm-wire-steps` |
| 复核·步骤条 | row-gap | 6px | normal | 1 | `[data-slot="main"] .hm-wire-steps` |
| 复核·步骤条 | column-gap | 6px | normal | 1 | `[data-slot="main"] .hm-wire-steps` |
| 复核·步骤条 | overflow | visible | auto | 1 | `[data-slot="main"] .hm-wire-steps` |
| 复核·页标题 | font-size | 18px | 13px | 1 | `[data-slot="main"] .sy-title` |
| 复核·页标题 | font-weight | 600 | 700 | 1 | `[data-slot="main"] .sy-title` |
| 复核·页标题 | line-height | 27px | 19.5px | 1 | `[data-slot="main"] .sy-title` |
| 复核·页标题 | letter-spacing | -0.18px | normal | 1 | `[data-slot="main"] .sy-title` |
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
| 卡容器 | display | flex | block | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | flex-direction | column | row | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | overflow | hidden | visible | 1 | `[data-slot="main"] .sy-card` |
| 页副标题 | font-size | 13px | 11px | 1 | `[data-slot="main"] .sy-meta` |
| 页副标题 | line-height | 19.5px | 21px | 1 | `[data-slot="main"] .sy-meta` |
| 页副标题 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-meta` |
| 页标题 | font-size | 18px | 13px | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | font-weight | 600 | 700 | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | line-height | 27px | 19.5px | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | letter-spacing | -0.18px | normal | 1 | `[data-slot="main"] .sy-title` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 页标题 | 装回本地 | 分析结果 | 1 | `[data-slot="main"] .sy-title` |
| 复核·步骤名 | 下载 | 预览 | 1 | `[data-slot="main"] .hm-wire-t[0]` |
| 复核·步骤名 | 预览 | 选择内容 | 1 | `[data-slot="main"] .hm-wire-t[1]` |
| 复核·步骤名 | 选择内容 | 确认 | 1 | `[data-slot="main"] .hm-wire-t[2]` |
| 复核·步骤名 | 冲突 | 结果 | 1 | `[data-slot="main"] .hm-wire-t[3]` |
| 复核·页标题 | 装回本地 | 分析结果 | 1 | `[data-slot="main"] .sy-title` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-head` | `[class*="headRow"], [class*="taskHead"]` | 1 个 | 0 个 | 缺 |
| `[data-slot="main"] .hm-wire-step` | `[class*="stepperStep"]` | 6 | 4 | 缺 |
| `[data-slot="main"] .hm-wire-n` | `[class*="stepperDot"]` | 6 | 4 | 缺 |
| `[data-slot="main"] .hm-wire-t` | `[class*="stepperLabel"]` | 6 | 4 | 缺 |
| `[data-slot="main"] .sy-title` | `h3[class*="sectionTitle"], [class*="taskTitle"]` | 1 | 2 | 多 |
| `[data-slot="main"] .sy-head` | `[class*="sectionTitleBlock"]` | 1 | 2 | 多 |
| `[data-slot="main"] .sy-title` | `h3[class*="sectionTitle"]` | 1 | 2 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- sync-head: 实现侧 0 命中 [class*="headRow"], [class*="taskHead"] —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：md.factGrid [data-slot="main"] .hm-rows（映射表要改）
- 映射表选择器在设计稿里 0 命中：md.factCell [data-slot="main"] .hm-comp-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：md.factLabel [data-slot="main"] .hm-comp-name（映射表要改）
- 映射表选择器在设计稿里 0 命中：md.factValue [data-slot="main"] .hm-comp-meta（映射表要改）
- 映射表选择器在设计稿里 0 命中：md.alert [data-slot="main"] .sy-alert（映射表要改）
- 映射表选择器在设计稿里 0 命中：md.actionRow [data-slot="main"] .hm-action-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：md.primary [data-slot="main"] .hm-action-row .sy-btn-primary（映射表要改）
- 映射表选择器在设计稿里 0 命中：md.ghost [data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)（映射表要改）