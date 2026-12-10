# style-diff · home-page / import

- 设计稿：`.tmp/design/home-page/import.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\import.html`（视口 562×664）
- 映射表：`style-map.json` 408 条组件 / 本屏参与 19 条
- 稿声明状态：select:选择文件 / analyze:分析结果 / decide:预览与决策 / confirm:确认 / running:执行 / done:完成
- 稿的 data-state：`select`（门控块 6 个 / 可见 1 个；可用态：[analyze,confirm,decide,done,running,select]）

**「改」90 行**（样式 88 / 尺寸 2），折叠成 **43 条待改声明** · 缺 2 · 多 0 · 文案 0 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 导入·步骤序号 | 33 |
| 导入·步骤名 | 17 |
| 导入·步骤 | 12 |
| 导入·拖放区 | 10 |
| 导入·标题块 | 5 |
| 导入·步骤条 | 5 |
| 导入·标题 | 4 |
| 页标题 | 4 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 导入·步骤 | row-gap | 6px | 4px | 6 | `.hm-wire-step[0]` |
| 导入·步骤 | column-gap | 6px | 4px | 6 | `.hm-wire-step[0]` |
| 导入·步骤序号 | font-size | 12px | 11px | 6 | `.hm-wire-n[0]` |
| 导入·步骤序号 | font-weight | 600 | 700 | 6 | `.hm-wire-n[0]` |
| 导入·步骤序号 | line-height | 18px | 21px | 6 | `.hm-wire-n[0]` |
| 导入·步骤名 | font-size | 12.5px | 11px | 6 | `.hm-wire-t[0]` |
| 导入·步骤名 | line-height | 18.75px | 21px | 6 | `.hm-wire-t[0]` |
| 导入·步骤序号 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 5 | `.hm-wire-n[1]` |
| 导入·步骤序号 | background-color | rgb(0, 0, 0 / 0) | rgb(255, 255, 255) | 5 | `.hm-wire-n[1]` |
| 导入·步骤名 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 5 | `.hm-wire-t[1]` |
| 导入·拖放区 | padding-top | 32px | 24px | 1 | `.hm-drop` |
| 导入·拖放区 | padding-bottom | 32px | 24px | 1 | `.hm-drop` |
| 导入·拖放区 | row-gap | 8px | 10px | 1 | `.hm-drop` |
| 导入·拖放区 | column-gap | 8px | 10px | 1 | `.hm-drop` |
| 导入·拖放区 | border-top-left-radius | 16px | 12px | 1 | `.hm-drop` |
| 导入·拖放区 | border-top-right-radius | 16px | 12px | 1 | `.hm-drop` |
| 导入·拖放区 | border-bottom-right-radius | 16px | 12px | 1 | `.hm-drop` |
| 导入·拖放区 | border-bottom-left-radius | 16px | 12px | 1 | `.hm-drop` |
| 导入·拖放区 | width | 528px | 562px | 1 | `.hm-drop` |
| 导入·拖放区 | height | 32px | 110px | 1 | `.hm-drop` |
| 导入·标题块 | row-gap | 12px | normal | 1 | `.sy-head` |
| 导入·标题块 | column-gap | 12px | normal | 1 | `.sy-head` |
| 导入·标题块 | display | flex | block | 1 | `.sy-head` |
| 导入·标题块 | align-items | flow-start | normal | 1 | `.sy-head` |
| 导入·标题块 | justify-content | space-between | normal | 1 | `.sy-head` |
| 导入·步骤序号 | background-color | rgb(15, 17, 21) | rgb(61, 110, 213) | 1 | `.hm-wire-n[0]` |
| 导入·步骤序号 | border-top-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230) | 1 | `.hm-wire-n[0]` |
| 导入·步骤序号 | border-right-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230) | 1 | `.hm-wire-n[0]` |
| 导入·步骤序号 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230) | 1 | `.hm-wire-n[0]` |
| 导入·步骤序号 | border-left-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230) | 1 | `.hm-wire-n[0]` |
| 导入·步骤条 | padding-top | 0px | 2px | 1 | `.hm-wire-steps` |
| 导入·步骤条 | padding-bottom | 0px | 2px | 1 | `.hm-wire-steps` |
| 导入·步骤条 | row-gap | 6px | normal | 1 | `.hm-wire-steps` |
| 导入·步骤条 | column-gap | 6px | normal | 1 | `.hm-wire-steps` |
| 导入·步骤条 | overflow | visible | auto | 1 | `.hm-wire-steps` |
| 导入·标题 | font-size | 18px | 13px | 1 | `.sy-title` |
| 导入·标题 | font-weight | 600 | 700 | 1 | `.sy-title` |
| 导入·标题 | line-height | 27px | 19.5px | 1 | `.sy-title` |
| 导入·标题 | letter-spacing | -0.18px | normal | 1 | `.sy-title` |
| 页标题 | font-size | 18px | 13px | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | font-weight | 600 | 700 | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | line-height | 27px | 19.5px | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | letter-spacing | -0.18px | normal | 1 | `[data-slot="main"] .sy-title` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-head` | `[class*="headRow"], [class*="taskHead"]` | 1 个 | 0 个 | 缺 |
| `[data-slot="main"] .sy-meta` | `[class*="sectionSubtitle"]` | 1 个 | 0 个 | 缺 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- sync-head: 实现侧 0 命中 [class*="headRow"], [class*="taskHead"] —— 要么元素缺失，要么选择器要改
- sync-meta: 实现侧 0 命中 [class*="sectionSubtitle"] —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert-warn（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card [data-slot="main"] .sy-card（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-alert-soft [data-slot="main"] .sy-alert:not(.sy-alert-warn)（映射表要改）