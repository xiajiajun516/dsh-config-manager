# style-diff · sync-page / sync-push-preview

- 设计稿：`.tmp/design/sync-page/sync-push-preview.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\sync-push-preview.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 25 条

**「改」152 行**（样式 144 / 尺寸 8），折叠成 **130 条待改声明** · 缺 0 · 多 4 · 文案 1 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 分区行 | 38 |
| 提示带 | 18 |
| 提示条 | 16 |
| 分区滚动区 | 13 |
| 灰色说明 | 12 |
| 推送预览弹窗 | 12 |
| 取消按钮 | 10 |
| 确认推送按钮 | 10 |
| 弹窗正文 | 6 |
| 强制推送勾选行 | 5 |
| 弹窗头行 | 4 |
| 弹窗底行 | 4 |
| 弹窗标题 | 3 |
| 关闭按钮 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 分区行 | font-size | 14px | 12.5px | 3 | `[data-slot="main"] .sy-item[0]` |
| 分区行 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 3 | `[data-slot="main"] .sy-item[0]` |
| 分区行 | padding-top | 7px | 0px | 3 | `[data-slot="main"] .sy-item[0]` |
| 分区行 | padding-right | 12px | 0px | 3 | `[data-slot="main"] .sy-item[0]` |
| 分区行 | padding-bottom | 7px | 0px | 3 | `[data-slot="main"] .sy-item[0]` |
| 分区行 | padding-left | 12px | 0px | 3 | `[data-slot="main"] .sy-item[0]` |
| 分区行 | row-gap | 10px | normal | 3 | `[data-slot="main"] .sy-item[0]` |
| 分区行 | column-gap | 10px | normal | 3 | `[data-slot="main"] .sy-item[0]` |
| 分区行 | display | flex | list-item | 3 | `[data-slot="main"] .sy-item[0]` |
| 分区行 | align-items | center | normal | 3 | `[data-slot="main"] .sy-item[0]` |
| 分区行 | border-top-width | 1px | 0px | 2 | `[data-slot="main"] .sy-item[1]` |
| 分区行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 2 | `[data-slot="main"] .sy-item[1]` |
| 提示带 | font-size | 13px | 12.5px | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | line-height | 19.5px | 21px | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | color | rgb(143, 84, 6) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | background-color | rgb(143, 84, 6 / 0.1) | rgb(65, 118, 230 / 0.1) | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | padding-top | 10px | 8px | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | padding-right | 14px | 12px | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | padding-bottom | 10px | 8px | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | padding-left | 14px | 12px | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | row-gap | 10px | 6px | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | border-top-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | border-right-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | border-bottom-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | border-left-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | border-top-color | rgb(143, 84, 6) | rgb(65, 118, 230 / 0.3) | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | border-right-color | rgb(143, 84, 6) | rgb(65, 118, 230 / 0.3) | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | border-bottom-color | rgb(143, 84, 6) | rgb(65, 118, 230 / 0.3) | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | border-left-color | rgb(143, 84, 6) | rgb(65, 118, 230 / 0.3) | 1 | `[data-slot="main"] .sy-alert` |
| 提示带 | flex-wrap | nowrap | wrap | 1 | `[data-slot="main"] .sy-alert` |
| 弹窗正文 | font-size | 14px | 12.5px | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | padding-top | 0px | 8px | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | row-gap | 12px | normal | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | column-gap | 12px | normal | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | display | grid | block | 1 | `[data-slot="main"] .sy-dialog-body` |
| 取消按钮 | font-size | 13px | 12px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn:not(.sy-btn-primary)` |
| 取消按钮 | line-height | 13px | 15px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn:not(.sy-btn-primary)` |
| 取消按钮 | padding-right | 14px | 10px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn:not(.sy-btn-primary)` |
| 取消按钮 | padding-left | 14px | 10px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn:not(.sy-btn-primary)` |
| 取消按钮 | border-top-left-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn:not(.sy-btn-primary)` |
| 取消按钮 | border-top-right-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn:not(.sy-btn-primary)` |
| 取消按钮 | border-bottom-right-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn:not(.sy-btn-primary)` |
| 取消按钮 | border-bottom-left-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn:not(.sy-btn-primary)` |
| 取消按钮 | width | 56px | 46px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn:not(.sy-btn-primary)` |
| 取消按钮 | height | 32px | 28px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn:not(.sy-btn-primary)` |
| 确认推送按钮 | font-size | 13px | 12px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn-primary` |
| 确认推送按钮 | line-height | 13px | 15px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn-primary` |
| 确认推送按钮 | padding-right | 14px | 10px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn-primary` |
| 确认推送按钮 | padding-left | 14px | 10px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn-primary` |
| 确认推送按钮 | border-top-left-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn-primary` |
| 确认推送按钮 | border-top-right-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn-primary` |
| 确认推送按钮 | border-bottom-right-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn-primary` |
| 确认推送按钮 | border-bottom-left-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn-primary` |
| 确认推送按钮 | width | 82px | 70px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn-primary` |
| 确认推送按钮 | height | 32px | 28px | 1 | `[data-slot="main"] .sy-dialog-foot .sy-btn-primary` |
| 关闭按钮 | color | rgb(129, 133, 140) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-icon-btn` |
| 推送预览弹窗 | border-top-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 推送预览弹窗 | border-right-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 推送预览弹窗 | border-bottom-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 推送预览弹窗 | border-left-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 推送预览弹窗 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 推送预览弹窗 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 推送预览弹窗 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 推送预览弹窗 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 推送预览弹窗 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 推送预览弹窗 | overflow | hidden | visible | 1 | `[data-slot="main"] .sy-dialog` |
| 推送预览弹窗 | width | 520px | 514px | 1 | `[data-slot="main"] .sy-dialog` |
| 推送预览弹窗 | height | 340.5px | 430px | 1 | `[data-slot="main"] .sy-dialog` |
| 强制推送勾选行 | font-size | 13px | 12.5px | 1 | `[data-slot="main"] .sy-field` |
| 强制推送勾选行 | line-height | 19.5px | 21px | 1 | `[data-slot="main"] .sy-field` |
| 强制推送勾选行 | row-gap | 10px | 6px | 1 | `[data-slot="main"] .sy-field` |
| 强制推送勾选行 | column-gap | 10px | 6px | 1 | `[data-slot="main"] .sy-field` |
| 强制推送勾选行 | align-items | center | flow-start | 1 | `[data-slot="main"] .sy-field` |
| 弹窗底行 | padding-top | 12px | 10px | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 弹窗底行 | padding-bottom | 12px | 14px | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 弹窗底行 | align-items | normal | center | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 弹窗底行 | flex-wrap | nowrap | wrap | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 弹窗头行 | padding-top | 14px | 12px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 弹窗头行 | padding-right | 16px | 14px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 弹窗头行 | padding-bottom | 10px | 0px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 弹窗头行 | padding-left | 16px | 14px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 灰色说明 | font-size | 12px | 11px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | line-height | 18px | 21px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | white-space | normal | nowrap | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | text-overflow | clip | ellipsis | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | overflow | visible | hidden | 1 | `[data-slot="main"] .sy-hint` |
| 分区行 | border-top-left-radius | 16px | 0px | 1 | `[data-slot="main"] .sy-item[0]` |
| 分区行 | border-top-right-radius | 16px | 0px | 1 | `[data-slot="main"] .sy-item[0]` |
| 分区行 | border-bottom-right-radius | 16px | 0px | 1 | `[data-slot="main"] .sy-item[2]` |
| 分区行 | border-bottom-left-radius | 16px | 0px | 1 | `[data-slot="main"] .sy-item[2]` |
| 分区滚动区 | font-size | 14px | 12.5px | 1 | `[data-slot="main"] .sy-list` |
| 分区滚动区 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-list` |
| 分区滚动区 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-list` |
| 分区滚动区 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-list` |
| 分区滚动区 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-list` |
| 分区滚动区 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-list` |
| 分区滚动区 | border-top-left-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-list` |
| 分区滚动区 | border-top-right-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-list` |
| 分区滚动区 | border-bottom-right-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-list` |
| 分区滚动区 | border-bottom-left-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-list` |
| 分区滚动区 | overflow | visible | auto | 1 | `[data-slot="main"] .sy-list` |
| 分区滚动区 | width | 484px | 454px | 1 | `[data-slot="main"] .sy-list` |
| 分区滚动区 | height | 102.5px | 88px | 1 | `[data-slot="main"] .sy-list` |
| 弹窗标题 | font-size | 15px | 13px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | font-weight | 600 | 500 | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | line-height | 22.5px | 21px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 提示条 | font-size | 13px | 12.5px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | line-height | 19.5px | 21px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | color | rgb(143, 84, 6) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | background-color | rgb(143, 84, 6 / 0.1) | rgb(65, 118, 230 / 0.1) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | padding-top | 10px | 8px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | padding-right | 14px | 12px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | padding-bottom | 10px | 8px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | padding-left | 14px | 12px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-top-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-right-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-bottom-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-left-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-top-color | rgb(143, 84, 6) | rgb(65, 118, 230 / 0.3) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-right-color | rgb(143, 84, 6) | rgb(65, 118, 230 / 0.3) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-bottom-color | rgb(143, 84, 6) | rgb(65, 118, 230 / 0.3) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-left-color | rgb(143, 84, 6) | rgb(65, 118, 230 / 0.3) | 1 | `[data-slot="main"] .sy-alert` |
| 灰色说明 | font-size | 12px | 11px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | line-height | 18px | 21px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | white-space | normal | nowrap | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | text-overflow | clip | ellipsis | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | overflow | visible | hidden | 1 | `[data-slot="main"] .sy-hint` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 弹窗标题 | 推送预览 | 确认推送 | 1 | `[data-slot="main"] .sy-dialog-title` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-alert` | `[class*="banner"]` | 1 | 2 | 多 |
| `[data-slot="main"] .sy-hint` | `[class*="hint"], [class*="Hint"]` | 1 | 3 | 多 |
| `[data-slot="main"] .sy-hint` | `[class*="hint"], [class*="Hint"]` | 1 | 3 | 多 |
| `[data-slot="main"] .sy-alert` | `[class*="banner"]` | 1 | 2 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-head [data-slot="main"] .sy-head（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-title [data-slot="main"] .sy-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-meta [data-slot="main"] .sy-meta（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card [data-slot="main"] .sy-card（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）