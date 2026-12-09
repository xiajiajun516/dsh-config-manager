# style-diff · market-chat / chat-rollback-preview

- 设计稿：`.tmp/design/market-chat/chat-rollback-preview.html`（视口 1280x800，槽位 1000x628，内容区 952×580）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\chat-rollback-preview.html`（视口 952×580）
- 映射表：`style-map.json` 400 条组件 / 本屏参与 20 条
- 稿声明状态：preview:预览 / nopoint:无点可回 / running:回退中 / failed:失败 / result:已回退
- 稿的 data-state：`nopoint`（门控块 5 个 / 可见 1 个；可用态：[failed,nopoint,preview,result,running]）

**「改」44 行**（样式 42 / 尺寸 2），折叠成 **44 条待改声明** · 缺 0 · 多 0 · 文案 0 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 回退预览·卡片 | 14 |
| 回退预览·正文 | 7 |
| 回退预览·头行 | 6 |
| 回退预览·页脚 | 6 |
| 回退预览·遮罩 | 5 |
| 回退预览·标题 | 3 |
| 回退预览·关闭 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 回退预览·正文 | font-size | 14px | 12.5px | 1 | `[data-slot="main"] .sy-dialog-body` |
| 回退预览·正文 | line-height | 21px | normal | 1 | `[data-slot="main"] .sy-dialog-body` |
| 回退预览·正文 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-dialog-body` |
| 回退预览·正文 | padding-top | 0px | 8px | 1 | `[data-slot="main"] .sy-dialog-body` |
| 回退预览·正文 | row-gap | 10px | normal | 1 | `[data-slot="main"] .sy-dialog-body` |
| 回退预览·正文 | column-gap | 10px | normal | 1 | `[data-slot="main"] .sy-dialog-body` |
| 回退预览·正文 | display | grid | block | 1 | `[data-slot="main"] .sy-dialog-body` |
| 回退预览·卡片 | font-size | 14px | 16px | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | line-height | 21px | normal | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | border-top-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | border-right-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | border-bottom-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | border-left-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | overflow | hidden | visible | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | width | 560px | 720px | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·卡片 | height | 173.75px | 189px | 1 | `[data-slot="main"] .sy-dialog` |
| 回退预览·关闭 | font-size | 14px | 13px | 1 | `[data-slot="main"] .sy-icon-btn` |
| 回退预览·关闭 | line-height | 21px | 16.25px | 1 | `[data-slot="main"] .sy-icon-btn` |
| 回退预览·关闭 | color | rgb(129, 133, 140) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-icon-btn` |
| 回退预览·页脚 | font-size | 14px | 16px | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 回退预览·页脚 | line-height | 21px | normal | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 回退预览·页脚 | padding-top | 12px | 10px | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 回退预览·页脚 | padding-bottom | 12px | 14px | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 回退预览·页脚 | align-items | normal | center | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 回退预览·页脚 | flex-wrap | nowrap | wrap | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 回退预览·头行 | font-size | 14px | 16px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 回退预览·头行 | line-height | 21px | normal | 1 | `[data-slot="main"] .sy-dialog-head` |
| 回退预览·头行 | padding-top | 14px | 12px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 回退预览·头行 | padding-right | 16px | 14px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 回退预览·头行 | padding-bottom | 10px | 0px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 回退预览·头行 | padding-left | 16px | 14px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 回退预览·遮罩 | font-size | 14px | 16px | 1 | `[data-slot="main"] .sy-veil` |
| 回退预览·遮罩 | line-height | 21px | normal | 1 | `[data-slot="main"] .sy-veil` |
| 回退预览·遮罩 | display | block | flex | 1 | `[data-slot="main"] .sy-veil` |
| 回退预览·遮罩 | align-items | normal | center | 1 | `[data-slot="main"] .sy-veil` |
| 回退预览·遮罩 | justify-content | normal | center | 1 | `[data-slot="main"] .sy-veil` |
| 回退预览·标题 | font-size | 15px | 13px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 回退预览·标题 | font-weight | 600 | 500 | 1 | `[data-slot="main"] .sy-dialog-title` |
| 回退预览·标题 | line-height | 22.5px | normal | 1 | `[data-slot="main"] .sy-dialog-title` |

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
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：cr.hint [data-slot="main"] .sy-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：cr.ghost [data-slot="main"] .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)（映射表要改）