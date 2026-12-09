# style-diff · library-page / delete

- 设计稿：`.tmp/design/library-page/library-delete.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\delete.html`（视口 562×664）
- 映射表：`style-map.json` 68 条组件 / 本屏参与 10 条
- 稿声明状态：file:删备份文件 / remote:删远端快照（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」44 行**（样式 36 / 尺寸 8），折叠成 **44 条待改声明** · 缺 0 · 多 0 · 文案 0 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 弹窗危险按钮 | 16 |
| 弹窗底栏按钮 | 10 |
| 删除·正文 | 7 |
| 弹窗底栏 | 4 |
| 弹窗 | 2 |
| 弹窗正文 | 2 |
| 删除·文件名 | 2 |
| 弹窗头 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 删除·文件名 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 1 | `.lb-mono` |
| 删除·文件名 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.lb-mono` |
| 删除·正文 | font-size | 12px | 14px | 1 | `.lb-page .sy-hint[0]` |
| 删除·正文 | line-height | 18px | 21px | 1 | `.lb-page .sy-hint[0]` |
| 删除·正文 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 1 | `.lb-page .sy-hint[0]` |
| 删除·正文 | white-space | normal | pre-line | 1 | `.lb-page .sy-hint[0]` |
| 删除·正文 | font-size | 12px | 11px | 1 | `.lb-page .sy-hint[1]` |
| 删除·正文 | line-height | 18px | 16.5px | 1 | `.lb-page .sy-hint[1]` |
| 删除·正文 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `.lb-page .sy-hint[1]` |
| 弹窗正文 | row-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗正文 | column-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗底栏 | align-items | normal | center | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | flex-wrap | nowrap | wrap | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | width | 386px | 388px | 1 | `.sy-dialog-foot` |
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
| 弹窗头 | width | 378px | 380px | 1 | `.sy-dialog-head` |
| 弹窗 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | color(srgb 0.0588235 0.0666667 0.0823529 / 0.28) 0px 24px 64px 0px | 1 | `.lb-dlg` |
| 弹窗 | height | 183.75px | 197.25px | 1 | `.lb-dlg` |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：dlg.footPrimary .sy-dialog-foot .sy-btn-primary（映射表要改）