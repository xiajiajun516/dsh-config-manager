# style-diff · library-page / delete

- 设计稿：`.tmp/design/library-page/library-delete.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\delete.html`（视口 562×664）
- 映射表：`style-map.json` 68 条组件 / 本屏参与 10 条
- 稿声明状态：file:删备份文件 / remote:删远端快照（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」64 行**（样式 55 / 尺寸 9），折叠成 **64 条待改声明** · 缺 2 · 多 0 · 文案 1 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 弹窗危险按钮 | 16 |
| 弹窗 | 12 |
| 弹窗底栏按钮 | 10 |
| 弹窗正文 | 8 |
| 弹窗底栏 | 6 |
| 弹窗头 | 5 |
| 删除·正文 | 4 |
| 弹窗标题 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 删除·正文 | font-size | 12px | 12.5px | 1 | `.lb-page .sy-hint` |
| 删除·正文 | line-height | 18px | 21px | 1 | `.lb-page .sy-hint` |
| 删除·正文 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 1 | `.lb-page .sy-hint` |
| 删除·正文 | white-space | normal | pre-line | 1 | `.lb-page .sy-hint` |
| 弹窗正文 | font-size | 14px | 12.5px | 1 | `.sy-dialog-body` |
| 弹窗正文 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.sy-dialog-body` |
| 弹窗正文 | padding-top | 0px | 8px | 1 | `.sy-dialog-body` |
| 弹窗正文 | padding-right | 20px | 16px | 1 | `.sy-dialog-body` |
| 弹窗正文 | padding-bottom | 16px | 12px | 1 | `.sy-dialog-body` |
| 弹窗正文 | padding-left | 20px | 16px | 1 | `.sy-dialog-body` |
| 弹窗正文 | row-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗正文 | column-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗底栏 | padding-top | 12px | 10px | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | padding-bottom | 12px | 14px | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | align-items | normal | center | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | flex-wrap | nowrap | wrap | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | width | 386px | 482px | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | height | 32px | 28px | 1 | `.sy-dialog-foot` |
| 弹窗底栏按钮 | font-size | 13px | 12px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | line-height | 13px | 15px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | padding-right | 14px | 10px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | padding-left | 14px | 10px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | border-top-left-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | border-top-right-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | border-bottom-right-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | border-bottom-left-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | width | 56px | 46px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | height | 32px | 28px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗危险按钮 | font-size | 13px | 12px | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | line-height | 13px | 15px | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | color | rgb(255, 255, 255) | rgb(192, 19, 19) | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | background-color | rgb(173, 33, 25) | rgb(0, 0, 0 / 0) | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | padding-right | 14px | 10px | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | padding-left | 14px | 10px | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | border-top-color | rgb(0, 0, 0 / 0) | rgb(236, 19, 19 / 0.45) | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | border-right-color | rgb(0, 0, 0 / 0) | rgb(236, 19, 19 / 0.45) | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(236, 19, 19 / 0.45) | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | border-left-color | rgb(0, 0, 0 / 0) | rgb(236, 19, 19 / 0.45) | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | border-top-left-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | border-top-right-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | border-bottom-right-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | border-bottom-left-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | width | 56px | 46px | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗危险按钮 | height | 32px | 28px | 1 | `.sy-dialog-foot .sy-btn-danger` |
| 弹窗头 | padding-top | 16px | 12px | 1 | `.sy-dialog-head` |
| 弹窗头 | padding-right | 20px | 14px | 1 | `.sy-dialog-head` |
| 弹窗头 | padding-bottom | 10px | 0px | 1 | `.sy-dialog-head` |
| 弹窗头 | padding-left | 20px | 14px | 1 | `.sy-dialog-head` |
| 弹窗头 | width | 378px | 486px | 1 | `.sy-dialog-head` |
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
| 弹窗 | width | 420px | 514px | 1 | `.lb-dlg` |
| 弹窗 | height | 183.75px | 144px | 1 | `.lb-dlg` |
| 弹窗标题 | font-size | 15px | 13px | 1 | `.sy-dialog-title` |
| 弹窗标题 | font-weight | 600 | 500 | 1 | `.sy-dialog-title` |
| 弹窗标题 | line-height | 22.5px | 21px | 1 | `.sy-dialog-title` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 删除·正文 | 确认删除这份备份文件？删除后不可恢复。 | 确认删除备份文件「dsh-config-2026-12-07-2130.zip」 | 1 | `.lb-page .sy-hint` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.lb-page .sy-hint` | `[data-cm-dialog] [class*="confirmMessage"]` | 2 | 1 | 缺 |
| `.lb-mono` | `[data-cm-dialog] [class*="confirmMessage"] [class*="mono"]` | 1 个 | 0 个 | 缺 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：dlg.footPrimary .sy-dialog-foot .sy-btn-primary（映射表要改）
- delete.file: 实现侧 0 命中 [data-cm-dialog] [class*="confirmMessage"] [class*="mono"] —— 要么元素缺失，要么选择器要改