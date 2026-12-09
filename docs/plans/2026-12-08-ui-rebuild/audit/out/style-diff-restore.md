# style-diff · library-page / restore

- 设计稿：`.tmp/design/library-page/library-restore.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\restore.html`（视口 562×664）
- 映射表：`style-map.json` 39 条组件 / 本屏参与 13 条
- 稿声明状态：plan:计划分组 / diff:逐行对照 / report:执行报告（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」316 行**（样式 303 / 尺寸 13），折叠成 **126 条待改声明** · 缺 5 · 多 3 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 计划统计徽章 | 103 |
| 行内 +/- | 95 |
| 分组头 | 45 |
| 行内路径 | 21 |
| 分组名 | 20 |
| 弹窗 | 12 |
| 弹窗标题 | 11 |
| 弹窗正文 | 4 |
| 计划统计行 | 4 |
| 弹窗头 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 行内路径 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 7 | `.lb-prow-path[0]` |
| 行内路径 | font-size | 12.5px | 12px | 7 | `.lb-prow-path[0]` |
| 行内路径 | line-height | 18.75px | 21px | 7 | `.lb-prow-path[0]` |
| 分组头 | line-height | 18.75px | 21px | 5 | `.lb-group-head[0]` |
| 分组头 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 5 | `.lb-group-head[0]` |
| 分组头 | padding-top | 8px | 0px | 5 | `.lb-group-head[0]` |
| 分组头 | padding-right | 12px | 10px | 5 | `.lb-group-head[0]` |
| 分组头 | padding-bottom | 8px | 0px | 5 | `.lb-group-head[0]` |
| 分组头 | padding-left | 12px | 10px | 5 | `.lb-group-head[0]` |
| 分组头 | row-gap | 6px | 8px | 5 | `.lb-group-head[0]` |
| 分组头 | column-gap | 6px | 8px | 5 | `.lb-group-head[0]` |
| 分组头 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 | `.lb-group-head[0]` |
| 行内 +/- | font-size | 12.5px | 12px | 5 | `.lb-prow-stat[0]` |
| 行内 +/- | line-height | 18.75px | 18px | 5 | `.lb-prow-stat[0]` |
| 行内 +/- | padding-right | 0px | 6px | 5 | `.lb-prow-stat[0]` |
| 行内 +/- | padding-left | 0px | 6px | 5 | `.lb-prow-stat[0]` |
| 行内 +/- | border-top-width | 0px | 1px | 5 | `.lb-prow-stat[0]` |
| 行内 +/- | border-right-width | 0px | 1px | 5 | `.lb-prow-stat[0]` |
| 行内 +/- | border-bottom-width | 0px | 1px | 5 | `.lb-prow-stat[0]` |
| 行内 +/- | border-left-width | 0px | 1px | 5 | `.lb-prow-stat[0]` |
| 行内 +/- | border-top-left-radius | 0px | 4px | 5 | `.lb-prow-stat[0]` |
| 行内 +/- | border-top-right-radius | 0px | 4px | 5 | `.lb-prow-stat[0]` |
| 行内 +/- | border-bottom-right-radius | 0px | 4px | 5 | `.lb-prow-stat[0]` |
| 行内 +/- | border-bottom-left-radius | 0px | 4px | 5 | `.lb-prow-stat[0]` |
| 行内 +/- | white-space | normal | nowrap | 5 | `.lb-prow-stat[0]` |
| 计划统计徽章 | line-height | 17px | 18px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | padding-top | 1px | 0px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | padding-right | 7px | 6px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | padding-bottom | 1px | 0px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | padding-left | 7px | 6px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | border-top-width | 0px | 1px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | border-right-width | 0px | 1px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | border-bottom-width | 0px | 1px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | border-left-width | 0px | 1px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | border-top-left-radius | 6px | 4px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | border-top-right-radius | 6px | 4px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | border-bottom-right-radius | 6px | 4px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | border-bottom-left-radius | 6px | 4px | 5 | `.lb-stat[0]` |
| 计划统计徽章 | height | 17px | 18px | 5 | `.lb-stat[0]` |
| 分组名 | font-size | 12.5px | 11px | 4 | `.lb-group-name[0]` |
| 分组名 | font-weight | 500 | 700 | 4 | `.lb-group-name[0]` |
| 分组名 | line-height | 18.75px | 21px | 4 | `.lb-group-name[0]` |
| 分组名 | letter-spacing | normal | 0.22px | 4 | `.lb-group-name[0]` |
| 分组名 | color | rgb(74, 79, 87) | rgb(129, 133, 140) | 4 | `.lb-group-name[0]` |
| 行内 +/- | color | rgb(91, 96, 104) | rgb(57, 103, 199) | 2 | `.lb-prow-stat[0]` |
| 行内 +/- | background-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230 / 0.1) | 2 | `.lb-prow-stat[0]` |
| 行内 +/- | border-top-color | rgb(91, 96, 104) | rgb(57, 103, 199 / 0.15) | 2 | `.lb-prow-stat[0]` |
| 行内 +/- | border-right-color | rgb(91, 96, 104) | rgb(57, 103, 199 / 0.15) | 2 | `.lb-prow-stat[0]` |
| 行内 +/- | border-bottom-color | rgb(91, 96, 104) | rgb(57, 103, 199 / 0.15) | 2 | `.lb-prow-stat[0]` |
| 行内 +/- | border-left-color | rgb(91, 96, 104) | rgb(57, 103, 199 / 0.15) | 2 | `.lb-prow-stat[0]` |
| 行内 +/- | color | rgb(91, 96, 104) | rgb(143, 84, 6) | 2 | `.lb-prow-stat[2]` |
| 行内 +/- | background-color | rgb(0, 0, 0 / 0) | rgb(143, 84, 6 / 0.1) | 2 | `.lb-prow-stat[2]` |
| 行内 +/- | border-top-color | rgb(91, 96, 104) | rgb(143, 84, 6 / 0.15) | 2 | `.lb-prow-stat[2]` |
| 行内 +/- | border-right-color | rgb(91, 96, 104) | rgb(143, 84, 6 / 0.15) | 2 | `.lb-prow-stat[2]` |
| 行内 +/- | border-bottom-color | rgb(91, 96, 104) | rgb(143, 84, 6 / 0.15) | 2 | `.lb-prow-stat[2]` |
| 行内 +/- | border-left-color | rgb(91, 96, 104) | rgb(143, 84, 6 / 0.15) | 2 | `.lb-prow-stat[2]` |
| 计划统计徽章 | width | 33.7656px | 57.7656px | 2 | `.lb-stat[1]` |
| 弹窗正文 | font-size | 14px | 12.5px | 1 | `.sy-dialog-body` |
| 弹窗正文 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.sy-dialog-body` |
| 弹窗正文 | row-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗正文 | column-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗头 | width | 478px | 474px | 1 | `.sy-dialog-head` |
| 弹窗 | border-top-width | 1px | 0px | 1 | `.lb-dlg` |
| 弹窗 | border-right-width | 1px | 0px | 1 | `.lb-dlg` |
| 弹窗 | border-bottom-width | 1px | 0px | 1 | `.lb-dlg` |
| 弹窗 | border-left-width | 1px | 0px | 1 | `.lb-dlg` |
| 弹窗 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.lb-dlg` |
| 弹窗 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.lb-dlg` |
| 弹窗 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.lb-dlg` |
| 弹窗 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.lb-dlg` |
| 弹窗 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px | 1 | `.lb-dlg` |
| 弹窗 | overflow | hidden | visible | 1 | `.lb-dlg` |
| 弹窗 | width | 520px | 514px | 1 | `.lb-dlg` |
| 弹窗 | height | 691.5px | 530px | 1 | `.lb-dlg` |
| 弹窗标题 | font-size | 15px | 14px | 1 | `.sy-dialog-title` |
| 弹窗标题 | font-weight | 600 | 400 | 1 | `.sy-dialog-title` |
| 弹窗标题 | line-height | 22.5px | 21px | 1 | `.sy-dialog-title` |
| 弹窗标题 | padding-top | 0px | 16px | 1 | `.sy-dialog-title` |
| 弹窗标题 | padding-right | 0px | 20px | 1 | `.sy-dialog-title` |
| 弹窗标题 | padding-bottom | 0px | 10px | 1 | `.sy-dialog-title` |
| 弹窗标题 | padding-left | 0px | 20px | 1 | `.sy-dialog-title` |
| 弹窗标题 | row-gap | normal | 8px | 1 | `.sy-dialog-title` |
| 弹窗标题 | column-gap | normal | 8px | 1 | `.sy-dialog-title` |
| 弹窗标题 | display | block | flex | 1 | `.sy-dialog-title` |
| 弹窗标题 | align-items | normal | center | 1 | `.sy-dialog-title` |
| 行内 +/- | color | rgb(91, 96, 104) | rgb(192, 19, 19) | 1 | `.lb-prow-stat[1]` |
| 行内 +/- | background-color | rgb(0, 0, 0 / 0) | rgb(236, 19, 19 / 0.1) | 1 | `.lb-prow-stat[1]` |
| 行内 +/- | border-top-color | rgb(91, 96, 104) | rgb(192, 19, 19 / 0.15) | 1 | `.lb-prow-stat[1]` |
| 行内 +/- | border-right-color | rgb(91, 96, 104) | rgb(192, 19, 19 / 0.15) | 1 | `.lb-prow-stat[1]` |
| 行内 +/- | border-bottom-color | rgb(91, 96, 104) | rgb(192, 19, 19 / 0.15) | 1 | `.lb-prow-stat[1]` |
| 行内 +/- | border-left-color | rgb(91, 96, 104) | rgb(192, 19, 19 / 0.15) | 1 | `.lb-prow-stat[1]` |
| 计划统计徽章 | color | rgb(42, 93, 158) | rgb(57, 103, 199) | 1 | `.lb-stat[0]` |
| 计划统计徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(65, 118, 230 / 0.1) | 1 | `.lb-stat[0]` |
| 计划统计徽章 | border-top-color | rgb(42, 93, 158) | rgb(57, 103, 199 / 0.15) | 1 | `.lb-stat[0]` |
| 计划统计徽章 | border-right-color | rgb(42, 93, 158) | rgb(57, 103, 199 / 0.15) | 1 | `.lb-stat[0]` |
| 计划统计徽章 | border-bottom-color | rgb(42, 93, 158) | rgb(57, 103, 199 / 0.15) | 1 | `.lb-stat[0]` |
| 计划统计徽章 | border-left-color | rgb(42, 93, 158) | rgb(57, 103, 199 / 0.15) | 1 | `.lb-stat[0]` |
| 计划统计徽章 | width | 52.2344px | 64.2344px | 1 | `.lb-stat[0]` |
| 计划统计徽章 | color | rgb(21, 122, 70) | rgb(192, 19, 19) | 1 | `.lb-stat[1]` |
| 计划统计徽章 | background-color | rgb(21, 122, 70 / 0.1) | rgb(236, 19, 19 / 0.1) | 1 | `.lb-stat[1]` |
| 计划统计徽章 | border-top-color | rgb(21, 122, 70) | rgb(192, 19, 19 / 0.15) | 1 | `.lb-stat[1]` |
| 计划统计徽章 | border-right-color | rgb(21, 122, 70) | rgb(192, 19, 19 / 0.15) | 1 | `.lb-stat[1]` |
| 计划统计徽章 | border-bottom-color | rgb(21, 122, 70) | rgb(192, 19, 19 / 0.15) | 1 | `.lb-stat[1]` |
| 计划统计徽章 | border-left-color | rgb(21, 122, 70) | rgb(192, 19, 19 / 0.15) | 1 | `.lb-stat[1]` |
| 计划统计徽章 | color | rgb(173, 33, 25) | rgb(143, 84, 6) | 1 | `.lb-stat[2]` |
| 计划统计徽章 | background-color | rgb(173, 33, 25 / 0.08) | rgb(143, 84, 6 / 0.1) | 1 | `.lb-stat[2]` |
| 计划统计徽章 | border-top-color | rgb(173, 33, 25) | rgb(143, 84, 6 / 0.15) | 1 | `.lb-stat[2]` |
| 计划统计徽章 | border-right-color | rgb(173, 33, 25) | rgb(143, 84, 6 / 0.15) | 1 | `.lb-stat[2]` |
| 计划统计徽章 | border-bottom-color | rgb(173, 33, 25) | rgb(143, 84, 6 / 0.15) | 1 | `.lb-stat[2]` |
| 计划统计徽章 | border-left-color | rgb(173, 33, 25) | rgb(143, 84, 6 / 0.15) | 1 | `.lb-stat[2]` |
| 计划统计徽章 | border-top-color | rgb(143, 84, 6) | rgb(143, 84, 6 / 0.15) | 1 | `.lb-stat[3]` |
| 计划统计徽章 | border-right-color | rgb(143, 84, 6) | rgb(143, 84, 6 / 0.15) | 1 | `.lb-stat[3]` |
| 计划统计徽章 | border-bottom-color | rgb(143, 84, 6) | rgb(143, 84, 6 / 0.15) | 1 | `.lb-stat[3]` |
| 计划统计徽章 | border-left-color | rgb(143, 84, 6) | rgb(143, 84, 6 / 0.15) | 1 | `.lb-stat[3]` |
| 计划统计徽章 | width | 57.7656px | 69.7656px | 1 | `.lb-stat[3]` |
| 计划统计徽章 | color | rgb(143, 84, 6) | rgb(57, 103, 199) | 1 | `.lb-stat[4]` |
| 计划统计徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(65, 118, 230 / 0.1) | 1 | `.lb-stat[4]` |
| 计划统计徽章 | border-top-color | rgb(143, 84, 6) | rgb(57, 103, 199 / 0.15) | 1 | `.lb-stat[4]` |
| 计划统计徽章 | border-right-color | rgb(143, 84, 6) | rgb(57, 103, 199 / 0.15) | 1 | `.lb-stat[4]` |
| 计划统计徽章 | border-bottom-color | rgb(143, 84, 6) | rgb(57, 103, 199 / 0.15) | 1 | `.lb-stat[4]` |
| 计划统计徽章 | border-left-color | rgb(143, 84, 6) | rgb(57, 103, 199 / 0.15) | 1 | `.lb-stat[4]` |
| 计划统计徽章 | width | 45.7656px | 58.7031px | 1 | `.lb-stat[4]` |
| 计划统计行 | font-size | 14px | 12.5px | 1 | `.lb-stats` |
| 计划统计行 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.lb-stats` |
| 计划统计行 | row-gap | 6px | 8px | 1 | `.lb-stats` |
| 计划统计行 | column-gap | 6px | 8px | 1 | `.lb-stats` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.sy-dialog-foot` | `[data-cm-dialog] [class*="dialogFooter"]` | 1 个 | 0 个 | 缺 |
| `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` | `[data-cm-dialog] [class*="dialogFooter"] button[class*="ghostButton"]` | 1 个 | 0 个 | 缺 |
| `.lb-stat` | `[data-cm-dialog] [class*="restorePlanStatBadge"]` | 13 | 5 | 缺 |
| `.lb-group-name` | `[data-cm-dialog] [class*="groupLabel"]` | 5 | 4 | 缺 |
| `.lb-prow-stat` | `[data-cm-dialog] [class*="restorePlanStat"]` | 7 | 5 | 缺 |
| `.sy-dialog-head` | `[data-cm-dialog] [class*="dialogHead"], [data-cm-dialog] [class*="dialogHeader"]` | 1 | 2 | 多 |
| `.sy-dialog-title` | `[data-cm-dialog] [class*="dialogHeader"]` | 1 | 2 | 多 |
| `.lb-prow-path` | `[data-cm-dialog] [class*="restorePlanPath"]` | 7 | 18 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- dlg.foot: 实现侧 0 命中 [data-cm-dialog] [class*="dialogFooter"] —— 要么元素缺失，要么选择器要改
- dlg.footBtn: 实现侧 0 命中 [data-cm-dialog] [class*="dialogFooter"] button[class*="ghostButton"] —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：dlg.footPrimary .sy-dialog-foot .sy-btn-primary（映射表要改）