# style-diff · environment-page / env-cleanup

- 设计稿：`.tmp/design/environment-page/env-cleanup.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\env-cleanup.html`（视口 562×664）
- 映射表：`style-map.json` 342 条组件 / 本屏参与 20 条
- 稿声明状态：confirm / done（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」65 行**（样式 59 / 尺寸 6），折叠成 **65 条待改声明** · 缺 3 · 多 0 · 文案 1 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 清理确认弹层 | 19 |
| 弹层取消按钮 | 13 |
| 弹层正文·会删什么 | 12 |
| 弹层动作行 | 11 |
| 弹层头行 | 5 |
| 弹层标题 | 5 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 弹层动作行 | font-size | 13px | 14px | 1 | `.p-dialog-acts` |
| 弹层动作行 | line-height | 19.5px | 21px | 1 | `.p-dialog-acts` |
| 弹层动作行 | padding-top | 0px | 10px | 1 | `.p-dialog-acts` |
| 弹层动作行 | padding-right | 0px | 16px | 1 | `.p-dialog-acts` |
| 弹层动作行 | padding-bottom | 0px | 14px | 1 | `.p-dialog-acts` |
| 弹层动作行 | padding-left | 0px | 16px | 1 | `.p-dialog-acts` |
| 弹层动作行 | border-top-width | 0px | 1px | 1 | `.p-dialog-acts` |
| 弹层动作行 | border-top-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.1) | 1 | `.p-dialog-acts` |
| 弹层动作行 | flex-wrap | nowrap | wrap | 1 | `.p-dialog-acts` |
| 弹层动作行 | width | 430px | 482px | 1 | `.p-dialog-acts` |
| 弹层动作行 | height | 24px | 28px | 1 | `.p-dialog-acts` |
| 弹层取消按钮 | font-size | 12.5px | 12px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层取消按钮 | line-height | 18.75px | 15px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层取消按钮 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层取消按钮 | border-top-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层取消按钮 | border-right-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层取消按钮 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层取消按钮 | border-left-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层取消按钮 | border-top-left-radius | 12px | 8px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层取消按钮 | border-top-right-radius | 12px | 8px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层取消按钮 | border-bottom-right-radius | 12px | 8px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层取消按钮 | border-bottom-left-radius | 12px | 8px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层取消按钮 | width | 47px | 46px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层取消按钮 | height | 24px | 28px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 弹层头行 | font-size | 13px | 14px | 1 | `.p-dialog .ev-card-head` |
| 弹层头行 | line-height | 19.5px | 21px | 1 | `.p-dialog .ev-card-head` |
| 弹层头行 | padding-top | 0px | 12px | 1 | `.p-dialog .ev-card-head` |
| 弹层头行 | padding-right | 0px | 14px | 1 | `.p-dialog .ev-card-head` |
| 弹层头行 | padding-left | 0px | 14px | 1 | `.p-dialog .ev-card-head` |
| 弹层正文·会删什么 | font-size | 13px | 12.5px | 1 | `.p-dialog .p-du` |
| 弹层正文·会删什么 | line-height | 19.5px | 21px | 1 | `.p-dialog .p-du` |
| 弹层正文·会删什么 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.p-dialog .p-du` |
| 弹层正文·会删什么 | padding-top | 6px | 0px | 1 | `.p-dialog .p-du` |
| 弹层正文·会删什么 | padding-bottom | 6px | 0px | 1 | `.p-dialog .p-du` |
| 弹层正文·会删什么 | row-gap | 8px | normal | 1 | `.p-dialog .p-du` |
| 弹层正文·会删什么 | column-gap | 8px | normal | 1 | `.p-dialog .p-du` |
| 弹层正文·会删什么 | border-bottom-width | 1px | 0px | 1 | `.p-dialog .p-du` |
| 弹层正文·会删什么 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 1 | `.p-dialog .p-du` |
| 弹层正文·会删什么 | display | flex | block | 1 | `.p-dialog .p-du` |
| 弹层正文·会删什么 | align-items | center | normal | 1 | `.p-dialog .p-du` |
| 弹层正文·会删什么 | white-space | normal | pre-line | 1 | `.p-dialog .p-du` |
| 清理确认弹层 | font-size | 13px | 14px | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | line-height | 19.5px | 21px | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | padding-top | 14px | 0px | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | padding-right | 16px | 0px | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | padding-bottom | 14px | 0px | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | padding-left | 16px | 0px | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | border-top-width | 1px | 0px | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | border-right-width | 1px | 0px | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | border-bottom-width | 1px | 0px | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | border-left-width | 1px | 0px | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | box-shadow | none | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | display | block | flex | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | flex-direction | row | column | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | width | 430px | 514px | 1 | `.ev-card.p-dialog` |
| 清理确认弹层 | height | 231.25px | 165px | 1 | `.ev-card.p-dialog` |
| 弹层标题 | font-size | 12px | 13px | 1 | `.p-dialog .ev-label` |
| 弹层标题 | font-weight | 700 | 500 | 1 | `.p-dialog .ev-label` |
| 弹层标题 | line-height | 18px | 21px | 1 | `.p-dialog .ev-label` |
| 弹层标题 | letter-spacing | 0.24px | normal | 1 | `.p-dialog .ev-label` |
| 弹层标题 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 1 | `.p-dialog .ev-label` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 弹层标题 | 清理临时与缓存 | 清理磁盘占用 | 1 | `.p-dialog .ev-label` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.p-dialog .p-du` | `[data-cm-dialog] [class*="confirmMessage"]` | 3 | 1 | 缺 |
| `.p-dialog .ev-hint` | `[data-cm-dialog] [class*="confirmDescription"]` | 1 个 | 0 个 | 缺 |
| `.p-dialog-acts .ev-btn[data-variant="danger"]` | `[data-cm-dialog] [class*="dialogFooter"] button[class*="dangerButton"]` | 1 个 | 0 个 | 缺 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- cf.desc: 实现侧 0 命中 [data-cm-dialog] [class*="confirmDescription"] —— 要么元素缺失，要么选择器要改
- cf.btnDanger: 实现侧 0 命中 [data-cm-dialog] [class*="dialogFooter"] button[class*="dangerButton"] —— 要么元素缺失，要么选择器要改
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