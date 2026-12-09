# style-diff · library-page / restore

- 设计稿：`.tmp/design/library-page/library-restore.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\restore.html`（视口 562×664）
- 映射表：`style-map.json` 68 条组件 / 本屏参与 13 条
- 稿声明状态：plan:计划分组 / diff:逐行对照 / report:执行报告（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」98 行**（样式 96 / 尺寸 2），折叠成 **25 条待改声明** · 缺 5 · 多 1 · 文案 7 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 分组头 | 50 |
| 行内路径 | 21 |
| 分组名 | 20 |
| 弹窗 | 2 |
| 弹窗正文 | 2 |
| 计划统计行 | 2 |
| 弹窗头 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 行内路径 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 7 | `.lb-prow-path[0]` |
| 行内路径 | font-size | 12.5px | 12px | 7 | `.lb-prow-path[0]` |
| 行内路径 | line-height | 18.75px | 21px | 7 | `.lb-prow-path[0]` |
| 分组头 | font-size | 12.5px | 14px | 5 | `.lb-group-head[0]` |
| 分组头 | line-height | 18.75px | 21px | 5 | `.lb-group-head[0]` |
| 分组头 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 5 | `.lb-group-head[0]` |
| 分组头 | padding-top | 8px | 0px | 5 | `.lb-group-head[0]` |
| 分组头 | padding-right | 12px | 10px | 5 | `.lb-group-head[0]` |
| 分组头 | padding-bottom | 8px | 0px | 5 | `.lb-group-head[0]` |
| 分组头 | padding-left | 12px | 10px | 5 | `.lb-group-head[0]` |
| 分组头 | row-gap | 6px | 8px | 5 | `.lb-group-head[0]` |
| 分组头 | column-gap | 6px | 8px | 5 | `.lb-group-head[0]` |
| 分组头 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 | `.lb-group-head[0]` |
| 分组名 | font-size | 12.5px | 11px | 4 | `.lb-group-name[0]` |
| 分组名 | font-weight | 500 | 700 | 4 | `.lb-group-name[0]` |
| 分组名 | line-height | 18.75px | 21px | 4 | `.lb-group-name[0]` |
| 分组名 | letter-spacing | normal | 0.22px | 4 | `.lb-group-name[0]` |
| 分组名 | color | rgb(74, 79, 87) | rgb(129, 133, 140) | 4 | `.lb-group-name[0]` |
| 弹窗正文 | row-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗正文 | column-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗头 | width | 478px | 480px | 1 | `.sy-dialog-head` |
| 弹窗 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | color(srgb 0.0588235 0.0666667 0.0823529 / 0.28) 0px 24px 64px 0px | 1 | `.lb-dlg` |
| 弹窗 | height | 691.5px | 530px | 1 | `.lb-dlg` |
| 计划统计行 | row-gap | 6px | 8px | 1 | `.lb-stats` |
| 计划统计行 | column-gap | 6px | 8px | 1 | `.lb-stats` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 分组名 | 变更 | 将被还原 | 1 | `.lb-group-name[0]` |
| 分组名 | 删除 | 将被删除 | 1 | `.lb-group-name[1]` |
| 分组名 | 插件 | 卸载插件 | 1 | `.lb-group-name[2]` |
| 分组名 | 需人工 | 需人工处理 | 1 | `.lb-group-name[3]` |
| 行内路径 | plugins/legacy-bridge/manifest.json | misc/file-4.json | 1 | `.lb-prow-path[4]` |
| 行内路径 | @old/legacy-bridge | misc/file-5.json | 1 | `.lb-prow-path[5]` |
| 行内路径 | mcp/servers.json | misc/file-6.json | 1 | `.lb-prow-path[6]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.sy-dialog-foot` | `[data-cm-dialog] [class*="dialogFooter"]` | 1 个 | 0 个 | 缺 |
| `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` | `[data-cm-dialog] [class*="dialogFooter"] button[class*="ghostButton"]` | 1 个 | 0 个 | 缺 |
| `.lb-stat` | `[data-cm-dialog] [class*="restorePlanStatBadge"]` | 13 个 | 0 个 | 缺 |
| `.lb-group-name` | `[data-cm-dialog] [class*="groupLabel"]` | 5 | 4 | 缺 |
| `.lb-prow-stat` | `[data-cm-dialog] [class*="restorePlanStat"]` | 7 个 | 0 个 | 缺 |
| `.lb-prow-path` | `[data-cm-dialog] [class*="restorePlanPath"]` | 7 | 18 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- dlg.foot: 实现侧 0 命中 [data-cm-dialog] [class*="dialogFooter"] —— 要么元素缺失，要么选择器要改
- dlg.footBtn: 实现侧 0 命中 [data-cm-dialog] [class*="dialogFooter"] button[class*="ghostButton"] —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：dlg.footPrimary .sy-dialog-foot .sy-btn-primary（映射表要改）
- plan.statBadge: 实现侧 0 命中 [data-cm-dialog] [class*="restorePlanStatBadge"] —— 要么元素缺失，要么选择器要改
- plan.stat: 实现侧 0 命中 [data-cm-dialog] [class*="restorePlanStat"] —— 要么元素缺失，要么选择器要改