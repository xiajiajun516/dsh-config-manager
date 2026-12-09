# style-diff · market-chat / market-dialogs

- 设计稿：`.tmp/design/market-chat/market-dialogs.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\market-dialogs.html`（视口 562×664）
- 映射表：`style-map.json` 391 条组件 / 本屏参与 20 条
- 稿声明状态：disclaimer-download:下载前免责 / disclaimer-install:装回本地前免责 / delete:删除确认 / delete-busy:删除中
- 稿的 data-state：`disclaimer-download`（门控块 4 个 / 可见 1 个；可用态：[delete,delete-busy,disclaimer-download,disclaimer-install]）

**「改」55 行**（样式 49 / 尺寸 6），折叠成 **55 条待改声明** · 缺 0 · 多 0 · 文案 0 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 弹窗·卡片 | 12 |
| 弹窗·主按钮 | 10 |
| 弹窗·次按钮 | 10 |
| 弹窗·正文 | 6 |
| 弹窗·头行 | 4 |
| 弹窗·页脚 | 4 |
| 弹窗·遮罩 | 3 |
| 弹窗·标题 | 3 |
| 弹窗·关闭按钮 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 弹窗·正文 | font-size | 14px | 12.5px | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗·正文 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗·正文 | padding-top | 0px | 8px | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗·正文 | row-gap | 10px | normal | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗·正文 | column-gap | 10px | normal | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗·正文 | display | grid | block | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗·卡片 | border-top-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗·卡片 | border-right-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗·卡片 | border-bottom-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗·卡片 | border-left-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗·卡片 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗·卡片 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗·卡片 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗·卡片 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗·卡片 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗·卡片 | overflow | hidden | visible | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗·卡片 | width | 420px | 514px | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗·卡片 | height | 216.5px | 211.5px | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗·关闭按钮 | font-size | 14px | 13px | 1 | `[data-slot="main"] .sy-icon-btn` |
| 弹窗·关闭按钮 | line-height | 21px | 16.25px | 1 | `[data-slot="main"] .sy-icon-btn` |
| 弹窗·关闭按钮 | color | rgb(129, 133, 140) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-icon-btn` |
| 弹窗·页脚 | padding-top | 12px | 10px | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 弹窗·页脚 | padding-bottom | 12px | 14px | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 弹窗·页脚 | align-items | normal | center | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 弹窗·页脚 | flex-wrap | nowrap | wrap | 1 | `[data-slot="main"] .sy-dialog-foot` |
| 弹窗·次按钮 | font-size | 13px | 12px | 1 | `[data-slot="main"] .sy-btn:not(.sy-btn-primary)` |
| 弹窗·次按钮 | line-height | 13px | 15px | 1 | `[data-slot="main"] .sy-btn:not(.sy-btn-primary)` |
| 弹窗·次按钮 | padding-right | 14px | 10px | 1 | `[data-slot="main"] .sy-btn:not(.sy-btn-primary)` |
| 弹窗·次按钮 | padding-left | 14px | 10px | 1 | `[data-slot="main"] .sy-btn:not(.sy-btn-primary)` |
| 弹窗·次按钮 | border-top-left-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-btn:not(.sy-btn-primary)` |
| 弹窗·次按钮 | border-top-right-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-btn:not(.sy-btn-primary)` |
| 弹窗·次按钮 | border-bottom-right-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-btn:not(.sy-btn-primary)` |
| 弹窗·次按钮 | border-bottom-left-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-btn:not(.sy-btn-primary)` |
| 弹窗·次按钮 | width | 56px | 46px | 1 | `[data-slot="main"] .sy-btn:not(.sy-btn-primary)` |
| 弹窗·次按钮 | height | 32px | 28px | 1 | `[data-slot="main"] .sy-btn:not(.sy-btn-primary)` |
| 弹窗·头行 | padding-top | 14px | 12px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 弹窗·头行 | padding-right | 16px | 14px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 弹窗·头行 | padding-bottom | 10px | 0px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 弹窗·头行 | padding-left | 16px | 14px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 弹窗·遮罩 | display | block | flex | 1 | `[data-slot="main"] .sy-veil` |
| 弹窗·遮罩 | align-items | normal | center | 1 | `[data-slot="main"] .sy-veil` |
| 弹窗·遮罩 | justify-content | normal | center | 1 | `[data-slot="main"] .sy-veil` |
| 弹窗·主按钮 | font-size | 13px | 12px | 1 | `[data-slot="main"] .sy-btn-primary` |
| 弹窗·主按钮 | line-height | 13px | 15px | 1 | `[data-slot="main"] .sy-btn-primary` |
| 弹窗·主按钮 | padding-right | 14px | 10px | 1 | `[data-slot="main"] .sy-btn-primary` |
| 弹窗·主按钮 | padding-left | 14px | 10px | 1 | `[data-slot="main"] .sy-btn-primary` |
| 弹窗·主按钮 | border-top-left-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-btn-primary` |
| 弹窗·主按钮 | border-top-right-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-btn-primary` |
| 弹窗·主按钮 | border-bottom-right-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-btn-primary` |
| 弹窗·主按钮 | border-bottom-left-radius | 12px | 8px | 1 | `[data-slot="main"] .sy-btn-primary` |
| 弹窗·主按钮 | width | 56px | 46px | 1 | `[data-slot="main"] .sy-btn-primary` |
| 弹窗·主按钮 | height | 32px | 28px | 1 | `[data-slot="main"] .sy-btn-primary` |
| 弹窗·标题 | font-size | 15px | 13px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗·标题 | font-weight | 600 | 500 | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗·标题 | line-height | 22.5px | 21px | 1 | `[data-slot="main"] .sy-dialog-title` |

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